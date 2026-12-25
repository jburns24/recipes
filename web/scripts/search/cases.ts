import { EXTRA_WORDS, singulars, tokenize, tokenizeTags } from '../../src/lib/search/model.js';
import { pick, random, shuffle, type Random } from './random.js';
import { byEar, slip } from './typos.js';

/** Queries for recipes that exist. */
export const PRESENT = [
  'word',
  'half word',
  'words',
  'joined or split',
  'one slip',
  'half word, slip',
  'two slips',
  'words, slips',
  'by ear',
  'tag',
  'tag, slip',
  'tags and words',
] as const;
/** Queries for recipes that do not. */
export const ABSENT = [
  'other food',
  'other food, slip',
  'other tag',
  'not together',
  'everyday word',
  'nonsense',
] as const;
/** Queries of habits.ts, which are checked but not trained on. */
export const HABITS = [
  'extra words',
  'extra words, other food',
  'next word',
  'misspelled title',
] as const;
export type HabitKind = (typeof HABITS)[number];
type TrainedKind = (typeof PRESENT)[number] | (typeof ABSENT)[number];
export type Kind = TrainedKind | HabitKind;

export interface Case {
  query: string;
  kind: Kind;
  /** Titles that have every word meant in the title or a tag. Empty for the ABSENT kinds. */
  expected: number[];
  /** Titles that all have to be listed for the answer to be right, not only a good first one. */
  listed?: number[];
}

const EVERYDAY =
  `laptop guitar window because tuesday password jennifer kevin monday football weather holiday london
  camera printer mortgage doctor umbrella insurance bicycle homework calendar january airplane battery
  bathroom blanket building business carpet children computer concert curtain december dentist driver
  elephant email engine exercise family february finger garage garden giraffe grandma hammer history
  hospital internet jacket journal keyboard ladder language library lottery machine manager michael
  mirror money morning movie music newspaper number office paper pencil phone picture pillow planet
  police present problem question radio robert saturday school science shoulder soccer station student
  summer sweater teacher telephone thursday ticket tomorrow traffic travel vacation video wednesday
  weekend winter zebra`.split(/\s+/);

export interface CaseOptions {
  seed: number;
  /** Queries per kind, as far as the titles allow. */
  count: number;
  /** Titles outside the catalogue, to take missing foods from. */
  others: string[];
  /** Tags of each title, and tags to take missing ones from. */
  tags: string[][];
  allTags: string[];
  /** Ask only for the first so many titles of the catalogue. */
  askable?: number;
  /** Which everyday words to use, so that the held-out set has its own. */
  heldOut: boolean;
}

/** Whether the title or a tag has a word starting with `typed`, or a tag is its singular. */
export const has = (title: string[], tags: string[], typed: string): boolean =>
  [...title, ...tags].some((word) => word.startsWith(typed)) ||
  singulars(typed).some((word) => tags.includes(word));

const cut = (r: Random, word: string): string =>
  word.slice(0, 3 + Math.floor(r() * Math.max(1, word.length - 3)));

export function buildCases(titles: string[], options: CaseOptions): Case[] {
  const { seed, count, others, tags, allTags, askable = titles.length, heldOut } = options;
  const r = random(seed);
  const words = titles.map(tokenize);
  const tagWords = tags.map(tokenizeTags);
  const vocabulary = [...new Set([...words, ...tagWords].flat())];
  const everyWord = [...new Set([...vocabulary, ...others.flatMap(tokenize)])];
  const isReal = (typed: string): boolean => everyWord.some((w) => w.startsWith(typed));
  const source = words.slice(0, askable).filter((title) => title.length);
  const everyday = EVERYDAY.filter((_, i) => (i % 3 === 0) === heldOut);
  // "Blondies" where there are "Blonde Brownies" has no clear right answer, so stems must differ.
  const missing = [...new Set(others.flatMap(tokenize))].filter(
    (w) =>
      w.length > 3 && !vocabulary.some((v) => v.startsWith(w.slice(0, Math.max(4, w.length - 2)))),
  );

  /** A word of a title, at least `letters` long. */
  const wordOf = (letters: number): string => {
    for (;;) {
      const word = pick(r, pick(r, source));
      if (word.length >= letters) return word;
    }
  };
  /** Two or three words of one title, mostly neighbours. */
  const wordsOf = (): string[] => {
    for (;;) {
      const title = pick(r, source);
      const n = 2 + Math.floor(r() * 2);
      if (title.length < n) continue;
      if (r() < 0.4) return shuffle(r, title).slice(0, n);
      const at = Math.floor(r() * (title.length - n + 1));
      return title.slice(at, at + n);
    }
  };
  /** A slip that is the start of another real word has no right answer, so try again. */
  const mistype = (word: string, slips = 1): string => {
    for (let tries = 0; tries < 30; tries++) {
      let typed = word;
      for (let k = 0; k < slips; k++) typed = slip(r, typed);
      if (!isReal(typed)) return typed;
    }
    return word;
  };
  const mishear = (word: string): string => {
    if (word.length < 4) return word;
    const heard = byEar(r, word);
    return word.length > 6 && r() < 0.5 ? byEar(r, heard) : heard;
  };

  type Query = [typed: string, meant: string[]];
  const typo = (word: string, slips?: number): Query => [mistype(word, slips), [word]];
  const tagOf = (): string => pick(r, pick(r, tagWords));
  const plural = (word: string): string => (r() < 0.4 && !word.endsWith('s') ? `${word}s` : word);
  const make: Record<TrainedKind, () => Query | undefined> = {
    word: () => {
      const word = wordOf(3);
      return [word, [word]];
    },
    'half word': () => {
      const word = cut(r, wordOf(4));
      return [word, [word]];
    },
    words: () => {
      const meant = wordsOf();
      if (r() < 0.4) meant.push(cut(r, meant.pop()!));
      return [meant.join(' '), meant];
    },
    'joined or split': () => {
      if (r() < 0.5) {
        const title = pick(r, source);
        const at = Math.floor(r() * (title.length - 1));
        const pair = title.slice(at, at + 2);
        const fits = pair.length === 2 && pair.every((w) => w.length > 2 && w.length < 8);
        return fits ? [pair.join(''), pair] : undefined;
      }
      const word = wordOf(7);
      const places = [...word].flatMap((_, i) =>
        i > 2 && i < word.length - 2 && (isReal(word.slice(0, i)) || isReal(word.slice(i)))
          ? [i]
          : [],
      );
      if (!places.length) return undefined;
      const at = pick(r, places);
      return [`${word.slice(0, at)} ${word.slice(at)}`, [word]];
    },
    'one slip': () => typo(wordOf(4)),
    'half word, slip': () => {
      const word = cut(r, wordOf(7));
      return word.length > 4 ? typo(word) : undefined;
    },
    'two slips': () => typo(wordOf(7), 2),
    'words, slips': () => {
      const meant = wordsOf();
      return [meant.map((w) => (w.length > 3 && r() < 0.6 ? mistype(w) : w)).join(' '), meant];
    },
    'by ear': () => {
      const meant = r() < 0.5 ? [wordOf(5)] : wordsOf();
      const typed = meant.map(mishear);
      return typed.length > 1 || !isReal(typed[0]!) ? [typed.join(' '), meant] : undefined;
    },
    tag: () => {
      const word = r() < 0.3 ? cut(r, tagOf()) : plural(tagOf());
      return [word, [word]];
    },
    'tag, slip': () => {
      const word = tagOf();
      return word.length > 3 ? typo(word) : undefined;
    },
    'tags and words': () => {
      const t = Math.floor(r() * source.length);
      const other = r() < 0.6 ? pick(r, source[t]!) : pick(r, tagWords[t]!);
      const meant = shuffle(r, [plural(pick(r, tagWords[t]!)), other]);
      if (meant.some((word) => EXTRA_WORDS.includes(` ${word} `))) return undefined;
      return [meant.join(' '), meant];
    },
    'other food': () => {
      const word = pick(r, missing);
      return [word, [word]];
    },
    'other food, slip': () => typo(pick(r, missing)),
    // "mexican" where the only cuisine is American
    'other tag': () => {
      const word = pick(r, tokenizeTags(allTags));
      return EXTRA_WORDS.includes(` ${word} `) ? undefined : [word, [word]];
    },
    'not together': () => {
      const meant = shuffle(r, [wordOf(3), r() < 0.5 ? pick(r, missing) : wordOf(4)]);
      // "easy casserole" may find any casserole.
      if (meant.some((word) => EXTRA_WORDS.includes(` ${word} `))) return undefined;
      return [meant.join(' '), meant];
    },
    'everyday word': () => {
      const word = pick(r, everyday);
      return [word, [word]];
    },
    nonsense: () => {
      const letters = Array.from({ length: 4 + Math.floor(r() * 4) }, () =>
        pick(r, [...(r() < 0.5 ? 'asdfghjkl' : 'qwertyuiopzxcvbnm')]),
      );
      const word = letters.join('');
      return isReal(word) ? undefined : [word, [word]];
    },
  };

  const cases = new Map<string, Case>();
  const isTypo = (kind: Kind): boolean => /slip|ear/.test(kind);
  for (const kind of [...PRESENT, ...ABSENT]) {
    const isPresent = PRESENT.some((k) => k === kind);
    for (let found = 0, tries = 0; found < count && tries < count * 5; tries++) {
      const [query, meant] = make[kind]() ?? ['', []];
      if (query.replaceAll(' ', '').length < 3 || cases.has(query)) continue;
      if (isTypo(kind) && query === meant.join(' ')) continue;
      const expected = words.flatMap((title, t) =>
        meant.every((m) => has(title, tagWords[t]!, m)) ? [t] : [],
      );
      if (isPresent !== expected.length > 0) continue;
      cases.set(query, { query, kind, expected });
      found++;
    }
  }
  return [...cases.values()];
}
