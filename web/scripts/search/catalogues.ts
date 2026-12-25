import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildCases, type Case } from './cases.js';
import { random, shuffle } from './random.js';

/** One set of weights has to work for all of these. Each size counts the same. */
export type Size = 'small' | 'medium' | 'large';
export interface Catalogue {
  size: Size;
  titles: string[];
  cases: Case[];
}

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), 'utf8');

/** Real titles without a licence: they may train the weights but are never committed or shipped. */
const corpus = JSON.parse(read('experiments/search-at-scale/.corpus/train.json')) as string[];
const site = (JSON.parse(read('data/recipes.json')) as { title: string }[]).map((r) => r.title);

const isHeldOut = (title: string): boolean =>
  createHash('sha256').update(`dev${title}`).digest()[0]! % 10 < 3;

/**
 * Catalogues from 19 to several thousand titles with queries for each. Training uses 70% of the
 * titles. The held-out set asks only for titles from the other 30%.
 */
export function buildCatalogues(set: 'train' | 'held out', seed: number): Catalogue[] {
  const heldOut = set === 'held out';
  const r = random(seed);
  const pool = corpus.filter((title) => isHeldOut(title) === heldOut);

  const sample = (size: Size, titles: number, count: number): Catalogue => {
    const mixed = shuffle(r, pool);
    const inside = mixed.slice(0, titles);
    const others = mixed.slice(titles, titles + 1500);
    const cases = buildCases(inside, { seed: seed + titles, count, others, heldOut });
    return { size, titles: inside, cases };
  };
  const home = (): Catalogue => {
    const others = shuffle(r, pool).slice(0, 1500);
    return {
      size: 'small',
      titles: site,
      cases: buildCases(site, { seed, count: 120, others, heldOut }),
    };
  };
  const large = (): Catalogue => {
    if (!heldOut) return sample('large', 4100, 140);
    // Held-out titles to ask for among the training titles, which only get in the way.
    const mixed = shuffle(r, pool);
    const askable = 1500;
    const titles = [...mixed.slice(0, askable), ...corpus.filter((title) => !isHeldOut(title))];
    const others = mixed.slice(askable);
    return {
      size: 'large',
      titles,
      cases: buildCases(titles, { seed, count: 140, others, askable, heldOut }),
    };
  };
  return [
    home(),
    ...Array.from({ length: 6 }, () => sample('small', 28, 40)),
    ...Array.from({ length: 2 }, () => sample('medium', 1000, 100)),
    large(),
  ];
}
