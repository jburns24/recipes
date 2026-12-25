/**
 * The contenders, each written the way the page would ship it: titles in, search function out. Every
 * factory stands alone so that cost.ts can bundle one without the others.
 */
import Fuse, { type Expression } from 'fuse.js';
import MiniSearch from 'minisearch';
import { createSearch as createV2Search } from '../../web/src/lib/search/model.js';
import frozenModel from '../search-vs-library/frozen/src/lib/search/model.json';
import {
  createSearch as createV1Search,
  isSearchable,
  searchRecipes,
  tokenize,
  type SearchModel,
  type SearchResult,
} from '../search-vs-library/frozen/src/lib/search/model.js';
import type { Recipe } from '../search-vs-library/data.js';
import { longEnough, words } from './text.js';

export type Search = (query: string) => SearchResult;
export type Create = (titles: string[]) => Search;

const NOTHING: SearchResult = { hits: [], guess: false };
const gated =
  (enough: (query: string) => boolean, search: Search): Search =>
  (query) =>
    enough(query) ? search(query) : NOTHING;

/** Experiment 1's model. It only knows the 28 recipes of the site, so it takes them as recipes. */
export const createV1 = (recipes: Recipe[]): Search => {
  const search = createV1Search(frozenModel as SearchModel);
  return gated(isSearchable, (query) => {
    const found = searchRecipes(search, frozenModel.paths, recipes, query);
    return { hits: found.recipes.map((r) => recipes.indexOf(r)), guess: found.guess };
  });
};

export const createV2: Create = createV2Search as unknown as Create;

export const createFuseDefault: Create = (titles) => {
  const fuse = new Fuse(titles);
  return gated(longEnough, (query) => ({
    hits: fuse.search(query).map((r) => r.refIndex),
    guess: false,
  }));
};

export const createMiniDefault: Create = (titles) => {
  const mini = new MiniSearch({ fields: ['title'] });
  mini.addAll(titles.map((title, id) => ({ id, title })));
  return gated(longEnough, (query) => ({
    hits: mini.search(query, { prefix: true, fuzzy: 0.2 }).map((r) => r.id as number),
    guess: false,
  }));
};

/** Settings tuned on the 28 recipes in experiment 1, copied from there. */
export const createFuseFirst: Create = (titles) => {
  const docs = titles.map((title) => {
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
  return gated(isSearchable, (query) => {
    const words = tokenize(query).map((w): Expression => ({ $or: [{ text: w }, { first: w }] }));
    const hits = strict.search({ $and: words }).map((r) => r.refIndex);
    if (hits.length) return { hits, guess: false };
    const best = loose.search({ $or: words })[0];
    return best && (best.score ?? 1) <= 0.2 ? { hits: [best.refIndex], guess: true } : NOTHING;
  });
};

/** Settings tuned on the 28 recipes in experiment 1, copied from there. */
export const createMiniFirst: Create = (titles) => {
  const mini = new MiniSearch({
    fields: ['title', 'first'],
    tokenize,
    processTerm: (term) =>
      Array.from({ length: Math.max(1, term.length - 2) }, (_, i) =>
        term.slice(0, term.length - i),
      ),
    searchOptions: { processTerm: (term) => term, boost: { first: 3 } },
  });
  mini.addAll(titles.map((title, id) => ({ id, title, first: tokenize(title)[0] ?? '' })));
  const ids = (results: { id: unknown }[]): number[] => results.map((r) => r.id as number);
  return gated(isSearchable, (query) => {
    const strict = mini.search(query, {
      combineWith: 'AND',
      fuzzy: ({ length }) => (length < 5 ? false : length < 8 ? 1 : 2),
    });
    if (strict.length) return { hits: ids(strict), guess: false };
    const loose = mini
      .search(query, { fuzzy: 0.3, weights: { fuzzy: 0.1, prefix: 0.9 } })
      .filter((r) => r.score >= 3);
    return { hits: ids(loose), guess: loose.length > 0 };
  });
};

const FILLER = new Set(['a', 'an', 'and', 'the', 'of', 'with', 'in', 'on', 'for', 'to']);
/** Words that matter; long pasted text is cut off. */
const read = (text: string, most = Infinity): string[] => {
  const all = words(text).slice(0, most);
  const kept = all.filter((w) => !FILLER.has(w));
  return kept.length ? kept : all;
};
const MAX_LETTERS = 100;
const MAX_WORDS = 10;
/** The query as typed and, when it is short, with each pair of neighbours written as one word. */
const spellings = (list: string[]): string[][] => [
  list,
  ...(list.length > 4 ? [] : list.slice(1).map((w, i) => list.toSpliced(i, 2, list[i]! + w))),
];
const pairs = (list: string[]): string[] => list.slice(1).map((w, i) => list[i]! + w);

/**
 * Settings from tuned.json. The index holds the beginnings of every word (3+ letters), so half-typed
 * words may contain slips, and neighbouring words written as one. Score cut-offs grow with the
 * logarithm of the catalogue, as the scores do.
 */
export const createMiniRetuned: Create = (titles) => {
  const mini = new MiniSearch({
    fields: ['title', 'joined'],
    tokenize: (text) => text.split(' '),
    processTerm: (term) =>
      Array.from({ length: Math.max(1, term.length - 2) }, (_, i) =>
        term.slice(0, term.length - i),
      ),
    searchOptions: { processTerm: (term) => term },
  });
  mini.addAll(
    titles.map((title, id) => {
      const list = read(title);
      return { id, title: list.join(' '), joined: pairs(list).join(' ') };
    }),
  );
  const unit = Math.log(1 + titles.length);
  const light = { fuzzy: 0.1, prefix: 0.9 };
  const edits =
    (one: number, two: number) =>
    ({ length }: string): number | false =>
      length >= two ? 2 : length >= one && 1;
  const passes = [
    { combineWith: 'OR', fuzzy: edits(5, Infinity), weights: light, cap: 0 },
    { combineWith: 'AND', fuzzy: 0.25, weights: light, cap: 0.45 },
    { combineWith: 'AND', fuzzy: edits(5, 9), weights: { fuzzy: 0.45, prefix: 0.375 }, cap: 0.6 },
    { combineWith: 'AND', fuzzy: edits(5, 8), weights: light, cap: 0.3 },
  ] as const;
  return gated(longEnough, (query) => {
    const list = read(query.slice(0, MAX_LETTERS), MAX_WORDS);
    for (const { cap, combineWith, ...options } of passes) {
      const queries = spellings(list).map((s) => ({ combineWith, queries: s }));
      const hits = mini
        .search({ combineWith: 'OR', queries }, options)
        .map(({ id, score, queryTerms }) => {
          const hit = (w = ''): boolean => queryTerms.includes(w);
          const missed = list.filter(
            (w, i) => !hit(w) && !hit(w + list[i + 1]) && !hit((list[i - 1] ?? '') + w),
          );
          return { id: id as number, score, missed: missed.length };
        })
        // The first pass may miss one query word in four.
        .filter((r) => r.score >= cap * unit * list.length && r.missed <= list.length / 4);
      const [top] = hits;
      // Only the first pass has no cut-off; what the later ones find is labelled as a guess.
      if (top) return { hits: hits.map((r) => r.id), guess: cap > 0 || top.missed > 0 };
    }
    return NOTHING;
  });
};

/** Settings from tuned.json: strict, then the whole title with word parts anywhere, then looser. */
export const createFuseRetuned: Create = (titles) => {
  const docs = titles.map((title) => {
    const list = read(title);
    return { words: list, text: list.join(' ') };
  });
  const index = Fuse.createIndex(['words'], docs);
  // Titles are word lists: with location 0 and a short distance, patterns stick to word starts.
  const byWord = (threshold: number, distance: number) => {
    const fuse = new Fuse(docs, { keys: ['words'], threshold, distance }, index);
    return (list: string[]) => fuse.search({ $and: list.map((w) => ({ words: w })) });
  };
  const whole = new Fuse(docs, {
    keys: ['text'],
    threshold: 0.2,
    ignoreLocation: true,
    useTokenSearch: true,
    tokenMatch: 'all',
  });
  const passes = [
    byWord(0.2, 5),
    (list: string[]) => whole.search(list.join(' ')),
    byWord(0.3, 10),
  ];
  return gated(longEnough, (query) => {
    const list = read(query.slice(0, MAX_LETTERS), MAX_WORDS);
    for (const [i, pass] of passes.entries()) {
      const hits = pass(list).map((r) => r.refIndex);
      if (hits.length) return { hits, guess: i > 0 };
    }
    return NOTHING;
  });
};
