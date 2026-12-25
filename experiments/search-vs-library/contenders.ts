/**
 * The six contenders, each written the way the page would ship it: recipes in, search function out.
 * Every factory stands alone so that cost.ts can bundle one without the others. The tuned ones spell
 * out the settings that tune.ts wrote to tuned.json; run.ts fails if the two ever disagree.
 */
import Fuse, { type Expression } from 'fuse.js';
import MiniSearch from 'minisearch';
import modelJson from '../../web/src/lib/search/model.json';
import {
  createSearch,
  isSearchable,
  searchRecipes,
  tokenize,
  type SearchModel,
  type SearchResult,
} from '../../web/src/lib/search/model.js';
import type { RecipeDto } from '../../web/src/lib/types.js';
import type { Recipe } from './data.js';

export type Search = (query: string) => SearchResult;
export type Create = (recipes: Recipe[]) => Search;

const NOTHING: SearchResult = { hits: [], guess: false };
/** The page only searches from three letters. Same rule for everyone. */
const gated =
  (search: Search): Search =>
  (query) =>
    isSearchable(query) ? search(query) : NOTHING;

export const createModel: Create = (recipes) => {
  const search = createSearch(modelJson as SearchModel);
  // Only `path` is read, which every recipe has.
  const list = recipes as unknown as RecipeDto[];
  return gated((query) => {
    const found = searchRecipes(search, modelJson.paths, list, query);
    return { hits: found.recipes.map((r) => list.indexOf(r)), guess: found.guess };
  });
};

export const createPrefix: Create = (recipes) => {
  const titles = recipes.map((r) => tokenize(r.title));
  return gated((query) => {
    const words = tokenize(query);
    const hits = titles.flatMap((title, i) =>
      words.every((q) => title.some((w) => w.startsWith(q))) ? [i] : [],
    );
    return { hits, guess: false };
  });
};

export const createFuseDefault: Create = (recipes) => {
  const fuse = new Fuse(recipes, { keys: ['title'] });
  return gated((query) => ({ hits: fuse.search(query).map((r) => r.refIndex), guess: false }));
};

export const createMiniDefault: Create = (recipes) => {
  const mini = new MiniSearch({ fields: ['title'] });
  mini.addAll(recipes.map(({ title }, id) => ({ id, title })));
  return gated((query) => ({
    hits: mini.search(query, { prefix: true, fuzzy: 0.2 }).map((r) => r.id as number),
    guess: false,
  }));
};

/** Titles as word lists: with location 0 and a short distance, patterns stick to word starts. */
export const createFuseTuned: Create = (recipes) => {
  const docs = recipes.map(({ title }) => {
    const text = tokenize(title);
    return { text, first: text[0] ?? '' };
  });
  const keys = ['text', 'first'];
  const index = Fuse.createIndex(keys, docs);
  const strict = new Fuse(docs, { keys, threshold: 0.2, distance: 5 }, index);
  const loose = new Fuse(
    docs,
    { keys, threshold: 0.5, distance: 3, minMatchCharLength: 2, includeScore: true },
    index,
  );
  return gated((query) => {
    const words = tokenize(query).map((w): Expression => ({ $or: [{ text: w }, { first: w }] }));
    const hits = strict.search({ $and: words }).map((r) => r.refIndex);
    if (hits.length) return { hits, guess: false };
    const best = loose.search({ $or: words })[0];
    return best && (best.score ?? 1) <= 0.2 ? { hits: [best.refIndex], guess: true } : NOTHING;
  });
};

/** Indexes the beginnings of every word (3+ letters), so half-typed words may contain slips. */
export const createMiniTuned: Create = (recipes) => {
  const mini = new MiniSearch({
    fields: ['title', 'first'],
    tokenize,
    processTerm: (term) =>
      Array.from({ length: Math.max(1, term.length - 2) }, (_, i) =>
        term.slice(0, term.length - i),
      ),
    searchOptions: { processTerm: (term) => term, boost: { first: 3 } },
  });
  mini.addAll(recipes.map(({ title }, id) => ({ id, title, first: tokenize(title)[0] ?? '' })));
  const ids = (results: { id: number }[]): number[] => results.map((r) => r.id);
  return gated((query) => {
    const strict = mini.search(query, {
      combineWith: 'AND',
      fuzzy: ({ length }) => (length < 5 ? false : length < 8 ? 1 : 2),
    });
    if (strict.length) return { hits: ids(strict as { id: number }[]), guess: false };
    const loose = mini
      .search(query, { fuzzy: 0.3, weights: { fuzzy: 0.1, prefix: 0.9 } })
      .filter((r) => r.score >= 3);
    return { hits: ids(loose as { id: number }[]), guess: loose.length > 0 };
  });
};

export const contenders = {
  model: createModel,
  prefix: createPrefix,
  'fuse-default': createFuseDefault,
  'fuse-tuned': createFuseTuned,
  'mini-default': createMiniDefault,
  'mini-tuned': createMiniTuned,
} satisfies Record<string, Create>;
export type ContenderId = keyof typeof contenders;
/** PURE lets cost.ts drop this list, and with it the other contenders, from each bundle. */
export const contenderIds = /* @__PURE__ */ Object.keys(contenders) as ContenderId[];
