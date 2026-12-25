/**
 * Write the tags in data/tags.json to the recipes in Supabase that have none, or other ones. Changes
 * nothing but the tags. Lists what it would do; pass --write to do it (see `task tags:supabase`).
 */
import { categoryFromPath } from '@recipes/shared';
import { createStore } from '../src/store/index.js';
import { readTags } from '../src/seed/tags.js';

const write = process.argv.includes('--write');
const store = createStore({ ...process.env, STORE: 'supabase' });
const tags = await readTags();

for (const [path, wanted] of Object.entries(tags)) {
  const slash = path.lastIndexOf('/');
  const recipe = await store.getByPath(
    categoryFromPath(path.slice(0, slash)),
    path.slice(slash + 1),
  );
  if (!recipe) console.log(`missing   ${path}`);
  else if (recipe.tags?.join() === wanted.join()) console.log(`unchanged ${path}`);
  else {
    if (write) await store.upsert({ ...recipe, tags: wanted });
    console.log(`${write ? 'tagged   ' : 'would tag'} ${path}: ${wanted.join(', ')}`);
  }
}
for (const r of await store.list()) {
  const path = `${r.category.join('/')}/${r.slug}`;
  if (!r.tags?.length && !tags[path]) console.log(`no tags   ${path}`);
}
