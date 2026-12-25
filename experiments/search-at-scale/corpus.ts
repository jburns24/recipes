/** Catalogues of every size. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readSnapshot } from '../search-vs-library/frozen/scripts/search/files.js';
import { randomFrom } from '../search-vs-library/stats.js';

export const here = (file: string): string => fileURLToPath(new URL(file, import.meta.url));
export const site = readSnapshot().recipes;
export const siteTitles = site.map((r) => r.title);

/** `test` may only be read when scoring for real. */
export const readHalf = (half: 'train' | 'test'): string[] =>
  JSON.parse(readFileSync(here(`./.corpus/${half}.json`), 'utf8')) as string[];

/** Stands for a title in committed files: the titles carry no licence. */
export const hashOf = (title: string): string =>
  createHash('sha256').update(title).digest('hex').slice(0, 16);

export type Random = () => number;
export const pick = <T>(list: readonly T[], random: Random): T =>
  list[Math.floor(random() * list.length)]!;

/** `count` different items, in their original order. */
export function sample<T>(list: readonly T[], count: number, random: Random): T[] {
  const order = list.map((_, i) => i);
  const wanted = Math.min(count, order.length);
  for (let i = 0; i < wanted; i++) {
    const j = i + Math.floor(random() * (order.length - i));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const chosen = order.slice(0, wanted).sort((a, b) => a - b);
  return chosen.map((i) => list[i]!);
}

/** Add titles that join the start of one title to the end of another, up to `size`. */
export function grow(titles: string[], size: number, seed = 1): string[] {
  const random = randomFrom(seed);
  const all = new Set(titles);
  while (all.size < size) {
    const a = pick(titles, random).split(' ');
    const b = pick(titles, random).split(' ');
    const joined = [...a.slice(0, Math.ceil(a.length / 2)), ...b.slice(Math.ceil(b.length / 2))];
    all.add(joined.join(' '));
  }
  return [...all];
}

export const FULL = 13_305;
/** Both halves together, or with recombined titles in place of the test half. */
export const fullCatalogue = (real: boolean): string[] =>
  real ? [...readHalf('train'), ...readHalf('test')].sort() : grow(readHalf('train'), FULL);
