import { tokenize, tokenizeTags } from '../../src/lib/search/model.js';
import { has, type Case, type HabitKind } from './cases.js';
import type { Catalogue } from './catalogues.js';
import { pick, random, shuffle, type Random } from './random.js';
import { byEar, slip } from './typos.js';

const COUNT = 60;
/** A word in this many titles is common enough for another title to have it misspelled. */
const COMMON = 16;
const EXTRAS = ['# recipe', '# recipes', 'easy #', 'best #', 'homemade #', '# for dinner'].concat(
  'easy # recipe',
  'how to make #',
);

/**
 * Queries for how people use a search box, next to the misspellings in cases.ts. Not trained on:
 * rules handle these, and the weights hardly matter. Some titles with a misspelled word are added.
 */
export function buildHabits(catalogues: Catalogue[], seed: number): Catalogue[] {
  const r = random(seed);
  return catalogues.map(({ size, titles, tags, cases }) => {
    const missing = cases.filter((c) => c.kind === 'other food').map((c) => c.query);
    const odd = misspellings(r, titles);
    const all = [...titles, ...odd.map(({ typed }) => `${typed} Surprise`)];
    const words = all.map(tokenize);
    const tagWords = all.map((_, t) => tokenizeTags(tags[t] ?? []));
    const having = (meant: string[], withTags = true): number[] =>
      words.flatMap((title, t) =>
        meant.every((m) => has(title, withTags ? tagWords[t]! : [], m)) ? [t] : [],
      );
    const source = words.slice(0, Math.min(titles.length, 1500)).filter((w) => w.length > 1);
    const wordsOf = (): string[] => shuffle(r, pick(r, source)).slice(0, r() < 0.5 ? 1 : 2);
    const embellish = (query: string): string => pick(r, EXTRAS).replace('#', () => query);

    const habits = new Map<string, Case>();
    const add = (kind: HabitKind, query: string, expected: number[]): void => {
      if (query.length > 4) habits.set(query, { query, kind, expected });
    };
    for (let i = 0; i < COUNT; i++) {
      const meant = wordsOf();
      add('extra words', embellish(meant.join(' ')), having(meant));
      if (missing.length) add('extra words, other food', embellish(pick(r, missing)), []);
      const next = wordsOf();
      add('next word', `${next.join(' ')} ${pick(r, ['w', 'wi', 'wit', 'an'])}`, having(next));
    }
    for (const { typed, meant } of odd) {
      const expected = [...new Set([...having([typed], false), ...having([meant], false)])];
      add('misspelled title', typed, expected);
    }
    for (const c of habits.values()) {
      if (c.kind === 'next word' || c.kind === 'misspelled title') c.listed = c.expected;
    }
    return { size, titles: all, tags, cases: [...habits.values()] };
  });
}

/** Misspellings of common words that are not the start of another word. */
function misspellings(r: Random, titles: string[]): { typed: string; meant: string }[] {
  if (titles.length < 100) return [];
  const counts = new Map<string, number>();
  for (const word of titles.flatMap((title) => [...new Set(tokenize(title))])) {
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  const vocabulary = [...counts.keys()];
  const common = vocabulary.filter((w) => w.length > 5 && counts.get(w)! >= COMMON);
  return shuffle(r, common)
    .slice(0, 40)
    .map((meant) => ({ typed: r() < 0.5 ? byEar(r, meant) : slip(r, meant), meant }))
    .filter(({ typed }) => !vocabulary.some((w) => w.startsWith(typed)));
}
