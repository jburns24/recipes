/**
 * Fuse.js and MiniSearch behind a configuration: the space that tune.ts searches. The page would not
 * ship this. The winners are written out by hand in contenders.ts, and run.ts checks that both give
 * the same answers.
 */
import Fuse, { type Expression } from 'fuse.js';
import MiniSearch, { type Query, type SearchOptions } from 'minisearch';
import { words } from './text.js';

/** How titles are indexed. */
export interface Index {
  /** Leave filler words out of titles and queries. */
  stop: boolean;
  /** Also index neighbouring words as one, and also try neighbouring query words as one. */
  joined: boolean;
  /** MiniSearch: index every word's beginnings, so that half-typed words may contain slips. */
  edge: boolean;
  /** Search the first word of a title once more, so titles starting with the query rank higher. */
  first: boolean;
}

/** One library call. A configuration is a ladder of these: the first with an answer wins. */
export interface MiniPass {
  library: 'mini';
  /** Edits allowed by term length, as [from length, edits], or a share of the length. */
  fuzzy: number | [number, number][];
  combineWith: 'AND' | 'OR';
  /** MiniSearch's weights of inexact matches. */
  weights: { fuzzy: number; prefix: number };
  /** Share of the query words a result must match. */
  cover?: number;
  /** Lowest score per query word, divided by log(1 + titles) so it holds for every catalogue size. */
  cap?: number;
}
export interface FusePass {
  library: 'fuse';
  /**
   * start: every query word starts a title word. and/or: one fuzzy pattern per query word.
   * all/any: Fuse's own token search over the whole title.
   */
  mode: 'start' | 'and' | 'or' | 'all' | 'any';
  threshold: number;
  distance: number;
  minMatchCharLength: number;
  /** Highest score kept (0 is perfect). */
  cap?: number;
}
export type Pass = MiniPass | FusePass;
export type Ranked = (query: string) => number[];

export const STOP = new Set(['a', 'an', 'and', 'the', 'of', 'with', 'in', 'on', 'for', 'to']);
const pairsOf = (list: string[]): string[] => list.slice(1).map((w, i) => list[i]! + w);

/** Words of a title or query; a query of filler words only keeps them. */
function reader({ stop }: Index): (text: string) => string[] {
  return (text) => {
    const all = words(text);
    const kept = stop ? all.filter((w) => !STOP.has(w)) : all;
    return kept.length ? kept : all;
  };
}

/** Long queries are tried as typed only: each spelling costs a search per word. */
const MAX_JOINED = 4;
/** The query as typed and, when joining, with each pair of neighbours written as one word. */
const spellings = (list: string[], { joined }: Index): string[][] => [
  list,
  ...(joined && list.length <= MAX_JOINED
    ? list.slice(1).map((w, i) => list.toSpliced(i, 2, list[i]! + w))
    : []),
];

const beginnings = (term: string): string[] =>
  Array.from({ length: Math.max(1, term.length - 2) }, (_, i) => term.slice(0, term.length - i));

/** Index the titles once; every pass on that index becomes a search. */
export function buildMini(titles: string[], index: Index): (pass: MiniPass) => Ranked {
  const read = reader(index);
  const fields = ['title', ...(index.joined ? ['joined'] : []), ...(index.first ? ['first'] : [])];
  const mini = new MiniSearch<{ id: number } & Record<string, unknown>>({
    fields,
    // Fields arrive as word lists already.
    tokenize: (text) => text.split(' '),
    processTerm: index.edge ? beginnings : (term) => term,
  });
  mini.addAll(
    titles.map((title, id) => {
      const list = read(title);
      return { id, title: list.join(' '), joined: pairsOf(list).join(' '), first: list[0] ?? '' };
    }),
  );
  const unit = Math.log(1 + titles.length);
  return ({ fuzzy, combineWith, weights, cover = 0, cap = 0 }) => {
    const options: SearchOptions = {
      prefix: !index.edge,
      fuzzy:
        typeof fuzzy === 'number'
          ? fuzzy || false
          : (term) => fuzzy.findLast(([length]) => term.length >= length)?.[1] ?? false,
      weights,
      processTerm: (term) => term,
    };
    return (query) => {
      const list = read(query);
      if (!list.length) return [];
      const ask: Query = {
        combineWith: 'OR',
        queries: spellings(list, index).map((s) => ({ combineWith, queries: s })),
      };
      const found = mini.search(ask, options);
      const kept = found.filter((r) => {
        if (r.score < cap * unit * list.length) return false;
        if (!cover) return true;
        const hit = new Set(r.queryTerms);
        const matched = list.filter(
          (w, i) => hit.has(w) || hit.has(w + list[i + 1]) || hit.has((list[i - 1] ?? '') + w),
        );
        return matched.length >= cover * list.length;
      });
      return kept.map((r) => r.id as number);
    };
  };
}

/** Titles as word lists: with location 0 and a short distance, patterns stick to word starts. */
export function buildFuse(titles: string[], index: Index): (pass: FusePass) => Ranked {
  const read = reader(index);
  const docs = titles.map((title) => {
    const list = read(title);
    return { words: list, text: list.join(' '), joined: pairsOf(list), first: list[0] ?? '' };
  });
  const keys = ['words', ...(index.joined ? ['joined'] : []), ...(index.first ? ['first'] : [])];
  const byWord = Fuse.createIndex(keys, docs);
  return ({ mode, cap, library: _, ...rest }) => {
    const token = mode === 'all' || mode === 'any';
    const fuse = token
      ? new Fuse(docs, {
          ...rest,
          keys: ['text'],
          includeScore: true,
          ignoreLocation: true,
          useTokenSearch: true,
          tokenMatch: mode,
        })
      : new Fuse(
          docs,
          { ...rest, keys, includeScore: true, useExtendedSearch: mode === 'start' },
          byWord,
        );
    const anywhere = (w: string): Expression => ({
      $or: keys.map((key) => ({ [key]: mode === 'start' ? `^${w}` : w })),
    });
    return (query) => {
      const list = read(query);
      if (!list.length) return [];
      const ask = token
        ? list.join(' ')
        : {
            $or: spellings(list, index).map((s): Expression =>
              mode === 'or' ? { $or: s.map(anywhere) } : { $and: s.map(anywhere) },
            ),
          };
      const found = fuse.search(ask);
      return (cap === undefined ? found : found.filter((r) => (r.score ?? 0) <= cap)).map(
        (r) => r.refIndex,
      );
    };
  };
}

export interface Config {
  index: Index;
  ladder: Pass[];
}

/** A tuned configuration end to end: the first pass with an answer wins. */
export function buildLadder(titles: string[], { index, ladder }: Config): Ranked {
  const mini = ladder.some((p) => p.library === 'mini') ? buildMini(titles, index) : undefined;
  const fuse = ladder.some((p) => p.library === 'fuse') ? buildFuse(titles, index) : undefined;
  const passes = ladder.map((p) => (p.library === 'mini' ? mini!(p) : fuse!(p)));
  return (query) => {
    for (const search of passes) {
      const hits = search(query);
      if (hits.length) return hits;
    }
    return [];
  };
}
