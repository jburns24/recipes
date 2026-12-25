import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { SearchModel } from '../../src/lib/search/model.js';

export interface Snapshot {
  id: string;
  takenAt: string;
  /** "supabase" or "file". Never the project URL. */
  source: string;
  sha256: string;
  recipes: { path: string; title: string }[];
}

const at = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
export const SNAPSHOT_FILE = at('./snapshot.json');
export const MODEL_FILE = at('../../src/lib/search/model.json');
export const SEED_FILE = at('../../../data/recipes.json');

export const readSnapshot = (): Snapshot =>
  JSON.parse(readFileSync(SNAPSHOT_FILE, 'utf8')) as Snapshot;
export const readModel = (): SearchModel =>
  JSON.parse(readFileSync(MODEL_FILE, 'utf8')) as SearchModel;
