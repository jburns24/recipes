/**
 * Record which recipes exist right now (path + title only) in snapshot.json.
 *   STORE=supabase  SUPABASE_URL + SUPABASE_ANON_KEY (publishable, enough: the table is publicly
 *                   readable) or SUPABASE_SERVICE_ROLE_KEY
 *   STORE=file      data/recipes.json
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createSupabaseFetch, RecipeSchema } from '@recipes/shared';
import { createClient } from '@supabase/supabase-js';
import { readSnapshot, SEED_FILE, SNAPSHOT_FILE, type Snapshot } from './files.js';

const Row = RecipeSchema.pick({ slug: true, category: true, title: true });

async function load(source: string): Promise<unknown> {
  if (source === 'file') return JSON.parse(readFileSync(SEED_FILE, 'utf8'));
  if (source !== 'supabase') throw new Error(`Unknown STORE "${source}"`);
  const url = process.env['SUPABASE_URL'];
  const key = process.env['SUPABASE_ANON_KEY'] || process.env['SUPABASE_SERVICE_ROLE_KEY'];
  if (!url || !key) {
    throw new Error('Set SUPABASE_URL and SUPABASE_ANON_KEY (or SUPABASE_SERVICE_ROLE_KEY)');
  }
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: createSupabaseFetch(key) },
  });
  const { data, error } = await client.from('recipes').select('slug, category, title');
  if (error) throw new Error(`Supabase read failed: ${error.message}`);
  return data;
}

const source = (process.env['STORE'] ?? 'supabase').toLowerCase();
const recipes = Row.array()
  .min(1)
  .parse(await load(source))
  .map((r) => ({ path: [...r.category, r.slug].join('/'), title: r.title }))
  .sort((a, b) => (a.path < b.path ? -1 : 1));

const takenAt = new Date().toISOString();
const sha256 = createHash('sha256').update(JSON.stringify(recipes)).digest('hex');
const previous = existsSync(SNAPSHOT_FILE) ? readSnapshot() : undefined;
const snapshot: Snapshot = {
  id: `${takenAt.slice(0, 10)}-${sha256.slice(0, 8)}`,
  takenAt,
  source,
  sha256,
  recipes,
};
writeFileSync(SNAPSHOT_FILE, `${JSON.stringify(snapshot, null, 2)}\n`);

const key = (r: { path: string; title: string }): string => `${r.path}  "${r.title}"`;
const before = new Set(previous?.recipes.map(key));
const now = new Set(recipes.map(key));
console.log(`Snapshot ${snapshot.id}: ${recipes.length} recipes from ${source}`);
for (const r of now) if (!before.has(r)) console.log(`  + ${r}`);
for (const r of before) if (!now.has(r)) console.log(`  - ${r}`);
if (previous?.sha256 === sha256) console.log('  No recipe names changed since the last snapshot.');
