/**
 * Configurable Fuse.js and MiniSearch wrappers: the space that tune.ts searches. The page would not
 * ship this. The winning settings are written out by hand in contenders.ts, and run.ts checks that
 * both give the same answers.
 */
import Fuse, { type Expression, type IFuseOptions } from 'fuse.js';
import MiniSearch, { type SearchOptions } from 'minisearch';
import { tokenize } from '../../web/src/lib/search/model.js';

/** Recipe index and library score, best first. */
export type Scored = [index: number, score: number][];
export type Pass = (query: string) => Scored;

/** What happens after the library answers. */
export interface Filter {
  /** Fuse: keep scores up to this (0 is perfect). MiniSearch: keep scores from this upwards. */
  cap?: number;
  /** MiniSearch: keep scores from this share of the top score upwards. */
  share?: number;
}

export interface FuseIndexConfig {
  /** Search the title as one string, or as a list of words (so `location` 0 means "word start"). */
  unit: 'title' | 'words';
  /** Clean titles and queries with the model's `tokenize`. */
  clean: boolean;
  /** Index the first word again, so titles starting with the query rank higher. */
  first: boolean;
}
export interface FusePassConfig {
  /**
   * whole: the query as one pattern. any/all: Fuse's token search. or/and: one pattern per query
   * word, joined with Fuse's logical operators.
   */
  mode: 'whole' | 'any' | 'all' | 'or' | 'and';
  threshold: number;
  distance: number;
  ignoreLocation: boolean;
  ignoreFieldNorm: boolean;
  minMatchCharLength: number;
}

export interface MiniIndexConfig {
  clean: boolean;
  /** Boost of an extra field with the first word of the title; 0 leaves the field out. */
  first: number;
  /** Also index every word's beginnings (3+ letters), so a half-typed word may contain a slip. */
  edge: boolean;
}
export interface MiniPassConfig {
  prefix: boolean;
  /** Share of the term length, or steps "length:edits" for a function of the length. */
  fuzzy: number | [length: number, edits: number][];
  maxFuzzy: number;
  combineWith: 'OR' | 'AND';
  weights: { fuzzy: number; prefix: number };
}

const EDGE = 3;
const first = (words: string[]): string => words[0] ?? '';

export function buildFuse(titles: string[], index: FuseIndexConfig, pass: FusePassConfig): Pass {
  const split = (text: string): string[] =>
    index.clean ? tokenize(text) : (text.toLowerCase().match(/[\p{L}\p{M}\p{N}_]+/gu) ?? []);
  const docs = titles.map((title) => {
    const words = split(title);
    const cleaned = index.clean ? words.join(' ') : title;
    return { text: index.unit === 'words' ? words : cleaned, first: first(words) };
  });
  const { mode, ...rest } = pass;
  const options: IFuseOptions<(typeof docs)[number]> = {
    ...rest,
    includeScore: true,
    keys: index.first ? ['text', 'first'] : ['text'],
  };
  if (mode === 'any' || mode === 'all') Object.assign(options, { useTokenSearch: true });
  if (mode === 'all') options.tokenMatch = 'all';
  const fuse = new Fuse(docs, options);
  return (query) => {
    const words = split(query);
    if (!words.length) return [];
    let ask: string | Expression = index.clean ? words.join(' ') : query;
    if (mode === 'or' || mode === 'and') {
      const parts = words.map((w): Expression =>
        index.first ? { $or: [{ text: w }, { first: w }] } : { text: w },
      );
      ask = mode === 'or' ? { $or: parts } : { $and: parts };
    }
    return fuse.search(ask).map((r) => [r.refIndex, r.score ?? 0]);
  };
}

/** MiniSearch takes a share or a whole number of edits per term. */
export function fuzzyOption(fuzzy: MiniPassConfig['fuzzy']): SearchOptions['fuzzy'] {
  if (typeof fuzzy === 'number') return fuzzy || false;
  return (term) => fuzzy.findLast(([length]) => term.length >= length)?.[1] ?? false;
}

export function buildMini(
  titles: string[],
  index: MiniIndexConfig,
  passes: MiniPassConfig[],
): Pass[] {
  const mini = new MiniSearch<{ id: number; title: string }>({
    fields: index.first ? ['title', 'first'] : ['title'],
    ...(index.clean && { tokenize }),
    ...(index.first && {
      extractField: (doc, field) => {
        if (field !== 'first') return (doc as unknown as Record<string, string>)[field] ?? '';
        return first(index.clean ? tokenize(doc.title) : doc.title.split(' '));
      },
    }),
    ...(index.edge && {
      processTerm: (term) =>
        Array.from({ length: Math.max(1, term.length - EDGE + 1) }, (_, i) =>
          term.toLowerCase().slice(0, term.length - i),
        ),
    }),
  });
  mini.addAll(titles.map((title, id) => ({ id, title })));
  return passes.map((pass) => {
    const options: SearchOptions = {
      ...pass,
      fuzzy: fuzzyOption(pass.fuzzy),
      ...(index.first && { boost: { first: index.first } }),
      ...(index.edge && { processTerm: (term) => term.toLowerCase() }),
    };
    return (query) => mini.search(query, options).map((r) => [r.id as number, r.score]);
  });
}

export function applyFilter(kind: 'fuse' | 'mini', hits: Scored, { cap, share }: Filter): Scored {
  const top = hits[0]?.[1] ?? 0;
  return hits.filter(([, score]) => {
    if (cap !== undefined && (kind === 'fuse' ? score > cap : score < cap)) return false;
    return share === undefined || score >= share * top;
  });
}

export type Retry = 'none' | 'top' | 'all';
export interface TunedConfig<I, P> {
  index: I;
  pass: P & Filter;
  /** Second, looser pass when the first finds nothing: show its best hit, or all of them. */
  retry: Retry;
  retryPass?: P & Filter;
}
export type TunedFuse = TunedConfig<FuseIndexConfig, FusePassConfig>;
export type TunedMini = TunedConfig<MiniIndexConfig, MiniPassConfig>;

/** Run a chosen configuration end to end. */
export function buildTuned(
  kind: 'fuse' | 'mini',
  titles: string[],
  config: TunedFuse | TunedMini,
): (query: string) => { hits: number[]; guess: boolean } {
  const passes = [config.pass, ...(config.retryPass ? [config.retryPass] : [])];
  const run = passes.map((pass): Pass => {
    const { cap, share, ...options } = pass;
    const search =
      kind === 'fuse'
        ? buildFuse(titles, config.index as FuseIndexConfig, options as FusePassConfig)
        : buildMini(titles, config.index as MiniIndexConfig, [options as MiniPassConfig])[0]!;
    return (query) =>
      applyFilter(kind, search(query), {
        ...(cap !== undefined && { cap }),
        ...(share !== undefined && { share }),
      });
  });
  return (query) => {
    const hits = run[0]!(query).map(([i]) => i);
    if (hits.length || !run[1]) return { hits, guess: false };
    const loose = run[1](query).map(([i]) => i);
    return { hits: config.retry === 'top' ? loose.slice(0, 1) : loose, guess: loose.length > 0 };
  };
}
