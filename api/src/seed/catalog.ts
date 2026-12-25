import { createHash } from 'node:crypto';
import { categoryToPath, type Recipe } from '@recipes/shared';
import { z } from 'zod';
import type { TagsFile } from './tags.js';

/** data/catalog-state.json: which recipes an agent has read and tagged, and when. */
export const CatalogStateSchema = z.object({
  /** When every recipe was last up to date. Older than some `reviewedAt` = a pass was left half done. */
  lastCompletedAt: z.string().datetime().nullable(),
  recipes: z.record(
    z.string(),
    z.object({ reviewedAt: z.string().datetime(), fingerprint: z.string() }),
  ),
});
export type CatalogState = z.infer<typeof CatalogStateSchema>;

export interface Pending {
  path: string;
  reason: 'new' | 'edited' | 'tags differ' | 'gone';
}

export const recipePath = (r: Recipe): string => `${categoryToPath(r.category)}/${r.slug}`;

/** Changes when the text of the recipe does; its folder, picture and tags don't count. */
export function fingerprint(recipe: Recipe): string {
  const { category: _c, image: _i, tags: _t, ...text } = recipe;
  return createHash('sha256').update(JSON.stringify(text)).digest('hex').slice(0, 16);
}

/** The recipes that need work: `live` is what production has, `tags` is data/tags.json. */
export function findPending(live: Recipe[], tags: TagsFile, state: CatalogState): Pending[] {
  const pending: Pending[] = [];
  const paths = new Set(live.map(recipePath));
  for (const recipe of live) {
    const path = recipePath(recipe);
    const seen = state.recipes[path];
    if (!seen) pending.push({ path, reason: 'new' });
    else if (seen.fingerprint !== fingerprint(recipe)) pending.push({ path, reason: 'edited' });
    else if (tags[path]?.join() !== recipe.tags?.join())
      pending.push({ path, reason: 'tags differ' });
  }
  for (const path of new Set([...Object.keys(tags), ...Object.keys(state.recipes)]))
    if (!paths.has(path)) pending.push({ path, reason: 'gone' });
  return pending;
}

/** Record that `paths` were read and tagged. Throws unless their tags are saved in both places. */
export function markDone(
  live: Recipe[],
  tags: TagsFile,
  state: CatalogState,
  paths: string[],
  now: string,
): CatalogState {
  const recipes = { ...state.recipes };
  for (const path of paths) {
    const recipe = live.find((r) => recipePath(r) === path);
    if (!recipe) {
      if (tags[path]) throw new Error(`${path} is not in production but is in data/tags.json`);
      if (!recipes[path]) throw new Error(`Unknown recipe ${path}`);
      delete recipes[path];
      continue;
    }
    if (!tags[path]?.length) throw new Error(`${path} has no tags in data/tags.json`);
    if (tags[path].join() !== recipe.tags?.join())
      throw new Error(`${path}: production has other tags; run task tags:supabase -- --write`);
    recipes[path] = { reviewedAt: now, fingerprint: fingerprint(recipe) };
  }
  const sorted = Object.fromEntries(Object.entries(recipes).sort(([a], [b]) => (a < b ? -1 : 1)));
  const next = { ...state, recipes: sorted };
  return findPending(live, tags, next).length ? next : { ...next, lastCompletedAt: now };
}
