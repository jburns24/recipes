/**
 * Keeps track of which production recipes have been read and tagged (skill: classify-recipes).
 *   status                      what changed since the last pass
 *   show <path...>              the recipes as text, to read before tagging
 *   done <path...>              record them as read and tagged, in data/catalog-state.json
 *   move <path> <new/category>  move a recipe to another folder (changes its web address)
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { categoryFromPath } from '@recipes/shared';
import {
  CatalogStateSchema,
  findPending,
  markDone,
  recipePath,
  type CatalogState,
} from '../src/seed/catalog.js';
import { readTags } from '../src/seed/tags.js';
import { createStore, defaultDataDir, RECIPES_TABLE } from '../src/store/index.js';
import { createSupabaseClient } from '../src/store/supabase-client.js';

const [command = 'status', ...args] = process.argv.slice(2);
const stateFile = path.join(defaultDataDir(), 'catalog-state.json');
const tagsFile = path.join(defaultDataDir(), 'tags.json');

async function readState(): Promise<CatalogState> {
  try {
    return CatalogStateSchema.parse(JSON.parse(await fs.readFile(stateFile, 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return { lastCompletedAt: null, recipes: {} };
  }
}
const saveState = (state: CatalogState) =>
  fs.writeFile(stateFile, `${JSON.stringify(state, null, 2)}\n`);

const live = await createStore({ ...process.env, STORE: 'supabase' }).list();
// Supabase returns at most 1000 rows; the rest would look deleted.
if (live.length >= 1000) throw new Error('1000 recipes or more: SupabaseStore.list needs paging');
const tags = await readTags();
let state = await readState();

if (command === 'status') {
  const folders = new Map<string, number>();
  const counts = new Map<string, number>();
  for (const r of live) {
    const folder = r.category.join('/');
    folders.set(folder, (folders.get(folder) ?? 0) + 1);
    for (const tag of r.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  const list = (m: Map<string, number>) =>
    [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([k, n]) => `${k} (${n})`);
  const pending = findPending(live, tags, state);
  console.log(`Last completed: ${state.lastCompletedAt ?? 'never'}`);
  console.log(`Recipes: ${live.length}, to do: ${pending.length}`);
  for (const p of pending) console.log(`  ${p.reason.padEnd(12)}${p.path}`);
  console.log(`Folders: ${list(folders).join(', ')}\nTags: ${list(counts).join(', ')}`);
} else if (command === 'show' && args.length) {
  for (const wanted of args) {
    const recipe = live.find((r) => recipePath(r) === wanted);
    if (!recipe) throw new Error(`No recipe ${wanted} in production`);
    console.log(JSON.stringify(recipe, null, 2));
  }
} else if (command === 'done' && args.length) {
  state = markDone(live, tags, state, args, new Date().toISOString());
  await saveState(state);
  console.log(`Recorded ${args.length}; to do: ${findPending(live, tags, state).length}`);
} else if (command === 'move' && args.length === 2) {
  const [from, folder] = args as [string, string];
  const recipe = live.find((r) => recipePath(r) === from);
  if (!recipe) throw new Error(`No recipe ${from} in production`);
  const category = categoryFromPath(folder);
  const to = recipePath({ ...recipe, category });
  if (live.some((r) => recipePath(r) === to)) throw new Error(`${to} already exists`);
  const client = createSupabaseClient(
    process.env['SUPABASE_URL']!,
    process.env['SUPABASE_SERVICE_ROLE_KEY']!,
  );
  const { data, error } = await client
    .from(RECIPES_TABLE)
    .update({ category })
    .eq('slug', recipe.slug)
    .eq('category', `{${recipe.category.join(',')}}`)
    .select('slug');
  if (error || data.length !== 1) throw new Error(`Move failed: ${error?.message ?? 'no row'}`);
  const text = await fs.readFile(tagsFile, 'utf8');
  await fs.writeFile(tagsFile, text.replace(`"${from}":`, `"${to}":`));
  const { [from]: seen, ...others } = state.recipes;
  if (seen) await saveState({ ...state, recipes: { ...others, [to]: seen } });
  console.log(`Moved ${from} to ${to}`);
} else {
  throw new Error('Usage: status | show <path...> | done <path...> | move <path> <new/category>');
}
