import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildCases, type Case } from './cases.js';
import { pick, random, shuffle, type Random } from './random.js';

/** One set of weights has to work for all of these. Each size counts the same. */
export type Size = 'small' | 'medium' | 'large';
export interface Catalogue {
  size: Size;
  titles: string[];
  tags: string[][];
  cases: Case[];
}

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), 'utf8');

/** Real titles without a licence: they may train the weights but are never committed or shipped. */
const corpus = JSON.parse(read('experiments/search-at-scale/.corpus/train.json')) as string[];
const site = JSON.parse(read('data/recipes.json')) as { title: string; tags: string[] }[];

/** Common first. The titles come without tags, so they get made-up ones: only the words matter. */
const TAGS = `dinner main-course dessert side-dish quick chicken vegetable american snack breakfast
  soup italian beef baking salad mexican appetizer healthy lunch sweet pasta vegetarian asian summer
  holiday slow-cooker drink spicy pork thanksgiving comfort-food one-pan bread fruit chinese christmas
  party seafood thai chocolate sauce indian winter casserole grilling no-cook french brunch kids fish
  cookie fall stew greek potluck low-carb japanese cake make-ahead rice bean korean barbecue sandwich
  curry southern spring picnic cheese condiment cajun noodle stir-fry mediterranean freezer-friendly
  high-protein easter halloween vietnamese beverage marinade weeknight german smoothie leftovers candy
  moroccan roasted game-day pickled spanish air-fryer pastry birthday`.split(/\s+/);

/** Three to nine tags per title. */
function inventTags(r: Random, titles: string[], tags: string[]): string[][] {
  return titles.map(() => [
    ...new Set(
      Array.from({ length: 3 + Math.floor(r() * 7) }, () =>
        pick(r, tags.slice(0, Math.ceil(tags.length * r()) || 1)),
      ),
    ),
  ]);
}

const isHeldOut = (title: string): boolean =>
  createHash('sha256').update(`dev${title}`).digest()[0]! % 10 < 3;

/**
 * Catalogues from 19 to several thousand titles with queries for each. Training uses 70% of the
 * titles. The held-out set asks only for titles from the other 30%.
 */
export function buildCatalogues(set: 'train' | 'held out', seed: number): Catalogue[] {
  const heldOut = set === 'held out';
  const r = random(seed);
  /** The held-out set also has tags that are not trained on. */
  const allTags = TAGS.filter((_, i) => heldOut || i % 4 !== 3);
  const pool = corpus.filter((title) => isHeldOut(title) === heldOut);

  const sample = (size: Size, titles: number, count: number): Catalogue => {
    const mixed = shuffle(r, pool);
    const inside = mixed.slice(0, titles);
    const others = mixed.slice(titles, titles + 1500);
    const tags = inventTags(r, inside, allTags);
    const cases = buildCases(inside, {
      seed: seed + titles,
      count,
      others,
      tags,
      allTags,
      heldOut,
    });
    return { size, titles: inside, tags, cases };
  };
  const home = (): Catalogue => {
    const others = shuffle(r, pool).slice(0, 1500);
    const titles = site.map((r) => r.title);
    const tags = site.map((r) => r.tags);
    const cases = buildCases(titles, { seed, count: 120, others, tags, allTags, heldOut });
    return { size: 'small', titles, tags, cases };
  };
  const large = (): Catalogue => {
    if (!heldOut) return sample('large', 4100, 140);
    // Held-out titles to ask for among the training titles, which only get in the way.
    const mixed = shuffle(r, pool);
    const askable = 1500;
    const titles = [...mixed.slice(0, askable), ...corpus.filter((title) => !isHeldOut(title))];
    const others = mixed.slice(askable);
    const tags = inventTags(r, titles, allTags);
    const cases = buildCases(titles, { seed, count: 140, others, tags, allTags, askable, heldOut });
    return { size: 'large', titles, tags, cases };
  };
  return [
    home(),
    ...Array.from({ length: 6 }, () => sample('small', 28, 40)),
    ...Array.from({ length: 2 }, () => sample('medium', 1000, 100)),
    large(),
  ];
}
