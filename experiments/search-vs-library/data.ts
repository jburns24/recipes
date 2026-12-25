import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildCases, isHeldOut, type Case } from '../../web/scripts/search/cases.js';
import { readSnapshot } from '../../web/scripts/search/files.js';

export const here = (file: string): string => fileURLToPath(new URL(file, import.meta.url));

export interface Recipe {
  path: string;
  title: string;
}
export const recipes: Recipe[] = readSnapshot().recipes;
const all: Case[] = buildCases(recipes.map((r) => r.title));
export const homeCases = all.filter((c) => !isHeldOut(c.kind));
export const heldOutCases = all.filter((c) => isHeldOut(c.kind));

export interface BlindCase {
  query: string;
  kind: string;
  best: string[];
  expected: string[];
  note?: string;
}

/** Read and check the blind set. Only run.ts calls this. Undefined when there is none yet. */
export function readBlind(file: string): BlindCase[] | undefined {
  if (!existsSync(file)) return undefined;
  const cases = JSON.parse(readFileSync(file, 'utf8')) as BlindCase[];
  const known = new Set(recipes.map((r) => r.path));
  const seen = new Set<string>();
  const problems = cases.flatMap(({ query, kind, best, expected }) => {
    const found: string[] = [];
    if (typeof query !== 'string' || typeof kind !== 'string') found.push('needs query and kind');
    if (seen.has(query)) found.push('duplicate query');
    seen.add(query);
    for (const p of [...best, ...expected]) if (!known.has(p)) found.push(`unknown path ${p}`);
    if (best.some((p) => !expected.includes(p))) found.push('best is not part of expected');
    if (!best.length !== !expected.length) found.push('best and expected must both be empty');
    return found.map((f) => `"${query}": ${f}`);
  });
  if (problems.length) throw new Error(`${file} is not usable:\n${problems.join('\n')}`);
  return cases;
}
