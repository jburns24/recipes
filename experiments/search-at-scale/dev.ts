/** Development queries from the training titles: realistic misspellings and foods that are absent. */
import { readFileSync } from 'node:fs';
import { randomFrom } from '../search-vs-library/stats.js';
import { here, pick, readHalf, sample, site, siteTitles, type Random } from './corpus.js';
import { acceptableIn, longEnough, words } from './text.js';

const neighbours: Record<string, string> = {
  ...{ a: 'qsz', b: 'vgn', c: 'xdv', d: 'sfecx', e: 'wrd', f: 'dgrv', g: 'fhtb', h: 'gjyn' },
  ...{ i: 'uok', j: 'hkum', k: 'jlim', l: 'kop', m: 'nk', n: 'bmh', o: 'ipl', p: 'ol', q: 'wa' },
  ...{ r: 'etf', s: 'adwx', t: 'ryg', u: 'yij', v: 'cbf', w: 'qes', x: 'zcs', y: 'tuh', z: 'xa' },
};
/** How people spell by ear. */
const BY_EAR: [RegExp, string[]][] = [
  [/ie/, ['ei']],
  [/ei/, ['ie']],
  [/ck/, ['k', 'c']],
  [/ph/, ['f']],
  [/ch/, ['sh', 'tch']],
  [/ea/, ['ee', 'e']],
  [/ee/, ['ea', 'e']],
  [/ou/, ['o', 'u']],
  [/oa/, ['o']],
  [/ai/, ['a', 'ay']],
  [/qu/, ['k', 'kw']],
  [/c(?=[aour])/, ['k']],
  [/c(?=[ei])/, ['s']],
  [/k/, ['c', 'ck']],
  [/s(?=[aeiou])/, ['z', 'c']],
  [/z/, ['s', 'zz']],
  [/y$/, ['ie', 'ey', 'i']],
  [/ie$/, ['y']],
  [/er/, ['ar', 'or', 'ir']],
  [/or/, ['er', 'ore']],
  [/gn/, ['ny', 'n']],
  [/(?<=.)h/, ['']],
  [/(?<=..)e$/, ['']],
  [/w/, ['wh', 'u']],
  [/(.)\1/, ['$1']],
];

/** One slip of the finger or of spelling. As in real typing it rarely hits the first letter. */
function slip(word: string, random: Random): string {
  if (random() < 0.45) {
    const fits = BY_EAR.filter(([from]) => from.test(word));
    if (fits.length) {
      const [from, to] = pick(fits, random);
      return word.replace(from, pick(to, random));
    }
  }
  const i = random() < 0.08 ? 0 : 1 + Math.floor(random() * (word.length - 1));
  const [head, at, tail] = [word.slice(0, i), word[i]!, word.slice(i + 1)];
  const roll = random();
  if (roll < 0.28) return head + tail;
  if (roll < 0.48) return tail ? head + tail[0]! + at + tail.slice(1) : head + at + at;
  if (roll < 0.68) return head + at + at + tail;
  if ('aeiou'.includes(at) && roll < 0.88) return head + pick([...'aeiou'], random) + tail;
  return head + pick([...(neighbours[at] ?? 'e')], random) + tail;
}

function misspell(word: string, slips: number, random: Random): string {
  for (;;) {
    let out = word;
    for (let i = 0; i < slips; i++) out = slip(out, random);
    if (out !== word && out.length > 2) return out;
  }
}

export interface Query {
  query: string;
  kind: string;
  /** Titles that are right as the first result; empty when nothing should be shown. */
  best: Set<number>;
  /** The correctly spelled words that were meant. */
  intent: string[];
}

const FILLER = new Set(
  'a an and the of with in on for to from or no de la le al au aux des du e y en into by'.split(
    ' ',
  ),
);
const NONSENSE = [
  ...'asdf qwerty zzzz jkl xkcd hjgfd jennifer laptop tuesday password guitar window'.split(' '),
  ...'printer invoice football airport umbrella dinosaur bicycle calendar dentist'.split(' '),
  ...'mortgage passport weather keyboard lkjh gfdsa wxyz kevin homework hospital'.split(' '),
  ...['football score', 'cheap flights', 'phone number', 'blah blah', 'qwer asd', 'login page'],
];

const ABSENT = ['absent-food', 'absent-typo', 'nonsense'];
export const KINDS = [
  ...['partial', 'words', 'typo-1', 'typo-2', 'typo-partial', 'joined'],
  ...ABSENT,
];

/**
 * Queries for `titles`, `perKind` of each kind. `others` supplies the foods that are not there. Two
 * kinds in three have an answer, about the share in experiment 1's blind set.
 */
export function makeQueries(
  titles: string[],
  others: string[],
  perKind: number,
  seed: number,
): Query[] {
  const random = randomFrom(seed);
  const acceptable = acceptableIn(titles);
  /** One to three words of a title, mostly neighbours in order. */
  const phrase = (from: string[]): string[] => {
    const title = words(pick(from, random));
    const all = title.filter((w) => w.length > 2 && !FILLER.has(w) && !/\d/.test(w));
    const roll = random();
    const n = roll < 0.4 ? 1 : roll < 0.85 ? 2 : 3;
    const start = Math.floor(random() * Math.max(1, all.length - n + 1));
    const part = random() < 0.75 ? all.slice(start, start + n) : sample(all, n, random);
    return random() < 0.15 ? part.reverse() : part;
  };
  const spoil = (list: string[], slips: number): string[] => {
    const long = list.flatMap((w, i) => (w.length > 3 ? [i] : []));
    const both = slips > 1 && long.length > 1;
    const spoiled = sample(long, both ? 2 : 1, random);
    return list.map((w, i) => (spoiled.includes(i) ? misspell(w, both ? 1 : slips, random) : w));
  };
  const joined = (): [typed: string[], intent: string[]] => {
    const all = words(pick(titles, random));
    const i = Math.floor(random() * (all.length - 1));
    const [a, b] = [all[i] ?? '', all[i + 1] ?? ''];
    if (random() < 0.7)
      return a.length + b.length > 5 && !FILLER.has(a) && !FILLER.has(b)
        ? [[a + b], [a, b]]
        : [[], []];
    const long = all.find((w) => w.length > 7);
    if (!long) return [[], []];
    const at = 3 + Math.floor(random() * (long.length - 5));
    return [[long.slice(0, at), long.slice(at)], [long]];
  };

  /** Some people type the small words too; what they mean is the same. */
  const withFiller = (list: string[]): string[] =>
    list.length > 1 && random() < 0.15 ? list.toSpliced(1, 0, pick(['and', 'with'], random)) : list;

  const make = (kind: string): [typed: string[], intent: string[]] => {
    if (kind === 'joined') return joined();
    if (kind === 'nonsense') {
      const list = pick(NONSENSE, random).split(' ');
      return [list, list];
    }
    const list = phrase(kind.startsWith('absent') ? others : titles);
    if (kind === 'typo-1' || kind === 'absent-typo') return [spoil(list, 1), list];
    if (kind === 'typo-2') return [spoil(list, 2), list];
    if (kind === 'words' || kind === 'absent-food') return [list, list];
    // The rest are half-typed.
    const last = list.pop() ?? '';
    const share = 0.4 + 0.5 * random();
    if (kind === 'partial') {
      const short = last.slice(0, Math.max(3, Math.ceil(last.length * share)));
      return [
        [...list, short],
        [...list, short],
      ];
    }
    const short = last.slice(0, Math.max(5, Math.ceil(last.length * share)));
    return [
      [...list, short.length > 4 ? misspell(short, 1, random) : short],
      [...list, short],
    ];
  };

  const seen = new Set<string>();
  return KINDS.flatMap((kind) => {
    const out: Query[] = [];
    for (let tries = 0; out.length < perKind && tries < perKind * 200; tries++) {
      const [typed, intent] = make(kind);
      const query = (kind === 'joined' ? typed : withFiller(typed)).join(' ');
      if (!intent.length || seen.has(query) || !longEnough(query)) continue;
      if (kind.includes('typo') && typed.join() === intent.join()) continue;
      const best = acceptable(intent);
      if (ABSENT.includes(kind) === best.size > 0) continue;
      seen.add(query);
      out.push({ query, kind, best, intent });
    }
    return out;
  });
}

export interface DevSet {
  name: string;
  /** Each catalogue size counts equally in tuning. */
  size: number;
  titles: string[];
  queries: Query[];
}

/** The blind set of experiment 1, which has been seen and is now tuning data. */
export function firstBlindSet(): DevSet {
  const file = here('../search-vs-library/blind.json');
  const cases = JSON.parse(readFileSync(file, 'utf8')) as (Omit<Query, 'best'> & {
    best: string[];
  })[];
  const at = (path: string): number => site.findIndex((r) => r.path === path);
  const queries = cases.map((c) => ({ ...c, intent: [], best: new Set(c.best.map(at)) }));
  return { name: 'site, experiment 1 blind set', size: 28, titles: siteTitles, queries };
}

/** Development sets from the training titles. Another seed gives other catalogues and queries. */
export function devSets(seed: number): DevSet[] {
  const train = readHalf('train');
  const random = randomFrom(seed);
  const set = (size: number, perKind: number, n: number): DevSet => {
    const titles = sample(train, size, random);
    const inside = new Set(titles);
    const others = train.filter((t) => !inside.has(t));
    const queries = makeQueries(titles, others, perKind, seed * 100 + n);
    return { name: `${size} titles, ${seed}.${n}`, size, titles, queries };
  };
  const forSite = makeQueries(siteTitles, train, 20, seed * 100);
  return [
    { name: `site, generated, ${seed}`, size: 28, titles: siteTitles, queries: forSite },
    ...[1, 2, 3, 4].map((n) => set(28, 15, n)),
    ...[5, 6].map((n) => set(1000, 50, n)),
    set(5000, 80, 7),
  ];
}

/** Seeds of the sets that tune.ts searches on, chooses on, and only reports. */
export const SEEDS = { search: 1, choose: 2, check: 3 };
