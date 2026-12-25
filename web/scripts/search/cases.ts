import { tokenize } from '../../src/lib/search/model.js';

export type Kind =
  'first word' | 'any word' | 'two words' | '3 letters' | 'typo' | 'typo*' | 'other' | 'other*';

/** Real words from the titles. These must be 100% right; the rest is reported. */
export const REQUIRED: Kind[] = ['first word', 'any word', 'two words'];
/** Kinds ending in * are held out: the trainer never sees them. */
export const isHeldOut = (kind: Kind): boolean => kind.endsWith('*');

export interface Case {
  query: string;
  kind: Kind;
  /** Every recipe that should be listed. Empty for words that are not in any title. */
  expected: number[];
  /** Acceptable first results: titles starting with the query, else all of `expected`. */
  best: number[];
}

// Common food words, used to teach and test "no such recipe". Ones that match a title are skipped.
const OTHER_WORDS =
  `pizza taco burger lasagna sushi pasta curry ramen steak shrimp salmon tuna cookie brownie cake
  muffin waffle omelette soup stew risotto noodle burrito quesadilla enchilada hummus falafel gyro
  kebab tofu tempeh kimchi granola oatmeal yogurt smoothie coffee tea juice wine cocktail margarita
  mojito ravioli gnocchi pesto alfredo carbonara bolognese paella ceviche guacamole salsa nachos
  fajita tamale empanada dumpling wonton lobster crab scallop oyster duck lamb turkey ham pork ribs
  brisket gravy mashed potato rice quinoa lentil spinach kale zucchini eggplant squash pumpkin apple
  banana peach blueberry strawberry raspberry fudge truffle custard pudding tiramisu cannoli
  croissant bagel donut scone biscuit cornbread focaccia zebra window laptop guitar`.split(/\s+/);

const hash = (s: string): number =>
  [...s].reduce((h, c) => (h * 33 + c.charCodeAt(0)) % 1_000_003, 5381);
const holdOut = (s: string): boolean => hash(s) % 5 === 0;

/** Every one-letter slip after the first letter: drop, swap, double, replace. */
function typosOf(word: string): Set<string> {
  const out = new Set<string>();
  for (let i = 1; i < word.length; i++) {
    const [head, tail] = [word.slice(0, i), word.slice(i + 1)];
    out.add(head + tail);
    out.add(word.slice(0, i + 1) + word.slice(i));
    if (tail) out.add(head + tail[0] + word[i] + tail.slice(1));
    for (const c of 'abcdefghijklmnopqrstuvwxyz') out.add(head + c + tail);
  }
  return out;
}

export function buildCases(titles: string[]): Case[] {
  const words = titles.map(tokenize);
  const matches = (query: string[]): number[] =>
    words.flatMap((t, i) => (query.every((q) => t.some((w) => w.startsWith(q))) ? [i] : []));

  const cases = new Map<string, Case>();
  const add = (query: string, kind: Kind, meaning = query): void => {
    if (cases.has(query)) return;
    const terms = meaning.split(' ');
    const expected = kind.startsWith('other') ? [] : matches(terms);
    const leading = expected.filter((i) => words[i]?.[0]?.startsWith(terms[0] ?? ''));
    cases.set(query, { query, kind, expected, best: leading.length ? leading : expected });
  };

  for (const [first] of words) {
    if (!first) continue;
    add(first.slice(0, 4), 'first word');
    add(first, 'first word');
  }
  const vocabulary = [...new Set(words.flat())];
  for (const w of vocabulary) {
    for (let n = Math.min(4, w.length); n <= w.length; n++)
      if (n > 2) add(w.slice(0, n), 'any word');
  }
  for (const title of words) {
    if (title.length) add(title.join(' '), 'two words');
    title.slice(1).forEach((next, i) => {
      add(`${title[i]} ${next.slice(0, 4)}`, 'two words');
      add(`${title[i]} ${next}`, 'two words');
    });
  }
  for (const w of vocabulary) if (w.length > 3) add(w.slice(0, 3), '3 letters');

  // A slip that could come from two words with different answers has no right answer: skip it.
  const slips = new Map<string, string | null>();
  for (const w of vocabulary.filter((v) => v.length > 4)) {
    for (const typed of new Set([w, w.slice(0, 5)])) {
      for (const slip of typosOf(typed)) {
        if (matches([slip]).length) continue;
        const seen = slips.get(slip);
        const same = seen && matches([seen]).join() === matches([typed]).join();
        slips.set(slip, seen === undefined || same ? typed : null);
      }
    }
  }
  for (const [slip, typed] of slips) if (typed) add(slip, holdOut(slip) ? 'typo*' : 'typo', typed);

  for (const w of OTHER_WORDS) {
    for (const query of [w, w.slice(0, 4)]) {
      if (!matches([query]).length) add(query, holdOut(w) ? 'other*' : 'other');
    }
  }
  return [...cases.values()];
}
