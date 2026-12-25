import type { RecipeDto } from '../types';

/**
 * A tiny linear classifier over recipe titles: `buckets` hashed letter-pair features in, one score
 * per recipe out. Each weight is -1, 0, 1 or 2 and takes 2 bits. The weights live in model.json and
 * are produced by `task search:train`; it only knows the recipes in that dated snapshot.
 */
export interface SearchModel {
  snapshot: { id: string; takenAt: string; source: string; sha256: string };
  /** Recipe path per output, e.g. "dinner/quick/meatloaf". */
  paths: string[];
  buckets: number;
  /** Multipliers and offset of the feature hash. */
  hash: [number, number, number, number, number];
  /** Base64 bitmap of the neighbouring letter pairs that occur in the titles. */
  pairs: string;
  /** A recipe matches when its score is at least this share of the feature count. */
  threshold: number;
  /** With no match, the single best recipe is still offered from this share upwards. */
  closest: number;
  /** Base64 of the packed weights, row per bucket, 4 weights per byte. */
  weights: string;
}

export interface SearchResult {
  /** Matching output indexes, best first. */
  hits: number[];
  /** True when nothing passed the threshold and `hits` is only a best guess. */
  guess: boolean;
}

/** Fewer letters than this is too little to search on. */
export const MIN_LETTERS = 3;
/** Letters read per word: enough to tell "butter" from "butterbeer". */
const MAX_WORD = 8;
const STOP_WORDS = new Set(['and', 'with', 'aka', 'the', 'a', 'of']);

/** Lowercase a-z words, without accents, apostrophes and filler words. */
export function tokenize(text: string): string[] {
  return text
    .normalize('NFD')
    .toLowerCase()
    .replace(/[\u0300-\u036f'’]/g, '')
    .split(/[^a-z]+/)
    .filter((w) => w && !STOP_WORDS.has(w));
}

export const isSearchable = (query: string): boolean =>
  tokenize(query).join('').length >= MIN_LETTERS;

const PAIR_BYTES = Math.ceil((27 * 27) / 8);
const codesOf = (word: string): number[] =>
  [...word.slice(0, MAX_WORD)].map((ch) => ch.charCodeAt(0) - 96);

/** Bitmap of every neighbouring letter pair (with word start) in `words`. */
export function pairBitmap(words: string[]): Uint8Array {
  const bits = new Uint8Array(PAIR_BYTES);
  for (const word of words) {
    let prev = 0;
    for (const x of codesOf(word)) {
      const pair = prev * 27 + x;
      bits[pair >> 3] = (bits[pair >> 3] ?? 0) | (1 << (pair & 7));
      prev = x;
    }
  }
  return bits;
}

export interface Features {
  /** Buckets switched on, with repeats. */
  active: number[];
  /** Feature count including unknown pairs, which add no score but do raise the bar. */
  size: number;
}

/** Neighbouring letters (with word start) and letters one apart, hashed into buckets. */
export function features(
  words: string[],
  pairs: Uint8Array,
  buckets: number,
  [a, b, c, d, e]: SearchModel['hash'],
): Features {
  const active: number[] = [];
  let size = 0;
  for (const word of words) {
    const codes = codesOf(word);
    let previousKnown = true;
    codes.forEach((x, i) => {
      const prev = codes[i - 1] ?? 0;
      const pair = prev * 27 + x;
      const known = (((pairs[pair >> 3] ?? 0) >> (pair & 7)) & 1) === 1;
      size += i > 1 ? 2 : 1;
      if (known) active.push((prev * a + x * b + prev * x * c) % buckets);
      if (i > 1 && known && previousKnown) {
        active.push(((codes[i - 2] ?? 0) * d + x * b + e) % buckets);
      }
      previousKnown = known;
    });
  }
  return { active, size };
}

export const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
export const fromBase64 = (text: string): Uint8Array =>
  Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0));

export function packWeights(weights: ArrayLike<number>): string {
  const bytes = new Uint8Array(Math.ceil(weights.length / 4));
  for (let i = 0; i < weights.length; i++) {
    bytes[i >> 2] = (bytes[i >> 2] ?? 0) | (((weights[i] ?? 0) + 1) << ((i & 3) * 2));
  }
  return toBase64(bytes);
}

export function unpackWeights(packed: string, count: number): Int8Array {
  const bytes = fromBase64(packed);
  return Int8Array.from(
    { length: count },
    (_, i) => (((bytes[i >> 2] ?? 0) >> ((i & 3) * 2)) & 3) - 1,
  );
}

/** Turn raw scores into ranked hits. Shared by the app, the trainer and the validator. */
export function rank(
  scores: ArrayLike<number>,
  featureCount: number,
  { threshold, closest }: Pick<SearchModel, 'threshold' | 'closest'>,
): SearchResult {
  const at = (i: number): number => scores[i] ?? 0;
  const order = Array.from({ length: scores.length }, (_, i) => i).sort((x, y) => at(y) - at(x));
  const hits = order.filter((i) => featureCount > 0 && at(i) >= threshold * featureCount);
  if (hits.length) return { hits, guess: false };
  const best = order[0];
  const near = best !== undefined && featureCount > 0 && at(best) >= closest * featureCount;
  return { hits: near ? [best] : [], guess: near };
}

export function createSearch(model: SearchModel): (query: string) => SearchResult {
  const n = model.paths.length;
  const weights = unpackWeights(model.weights, model.buckets * n);
  const pairs = fromBase64(model.pairs);
  return (query) => {
    const { active, size } = features(tokenize(query), pairs, model.buckets, model.hash);
    const scores = new Int32Array(n);
    for (const f of active) {
      for (let i = 0; i < n; i++) scores[i] = (scores[i] ?? 0) + (weights[f * n + i] ?? 0);
    }
    return rank(scores, size, model);
  };
}

/** Map hits onto the recipes the API returned. Recipes gone since the snapshot are dropped. */
export function searchRecipes(
  search: (query: string) => SearchResult,
  paths: string[],
  recipes: RecipeDto[],
  query: string,
): { recipes: RecipeDto[]; guess: boolean } {
  const byPath = new Map(recipes.map((r) => [r.path, r]));
  const { hits, guess } = search(query);
  const found = hits.flatMap((i) => byPath.get(paths[i] ?? '') ?? []);
  return { recipes: found, guess: guess && found.length > 0 };
}
