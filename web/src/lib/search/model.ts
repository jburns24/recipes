import trained from './weights.json';

/**
 * Recipe search. A learned set of costs says how people misspell and shorten words: each word typed is
 * read as the catalogue words it is cheapest to have meant, and a title matches when every word
 * typed is found in it cheaply enough. The costs come from `task search:train` and know nothing about
 * which recipes exist, so any list of titles works as it is.
 */
export type Weights = Record<keyof typeof trained, number>;

export interface SearchResult {
  /** Indexes into the titles, best first. */
  hits: number[];
  /** True when the hits are only a low-confidence best guess. */
  guess: boolean;
}

/** Fewer letters than this is too little to search on. */
const MIN_LETTERS = 3;

// Limits against hostile input. Longer text is cut; real titles and queries stay below them.
const MAX_TEXT = 300;
const MAX_WORD = 24;
const MAX_QUERY_WORDS = 10;

/** More than any limit, and small enough to add up. */
const NEVER = 1e6;

const STOP_WORDS = ' and with aka the a of ';

/** Lowercase words of letters and digits in any script, without accents and filler words. */
export const tokenize = (text: string): string[] =>
  (
    text
      .slice(0, MAX_TEXT)
      .normalize('NFD')
      .toLowerCase()
      .replace(/[\u0300-\u036f'’]/g, '')
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  )
    .filter((word) => !STOP_WORDS.includes(` ${word} `))
    .map((word) => word.slice(0, MAX_WORD));

export const isSearchable = (query: string): boolean =>
  tokenize(query).join('').length >= MIN_LETTERS;

/** Neighbours in a row are 1 apart, and neighbours in the row below 10 or 11. */
const KEYBOARD = 'qwertyuiop.asdfghjkl..zxcvbnm';
const SOUND_ALIKE = 'ck cs sz gj fv td mn kq qc bp gh';
const isVowel = (letter: string): boolean => 'aeiouy'.includes(letter);

/** Cost of typing the letter `a` where `b` was meant. Digits are never slips. */
function substitute(a: string, b: string, { near, other }: Weights): number {
  if (a === b) return 0;
  if (a < 'a' || b < 'a') return NEVER;
  const gap = Math.abs(KEYBOARD.indexOf(a) - KEYBOARD.indexOf(b));
  return gap === 1 ||
    gap === 10 ||
    gap === 11 ||
    (isVowel(a) && isVowel(b)) ||
    SOUND_ALIKE.includes(a + b) ||
    SOUND_ALIKE.includes(b + a)
    ? near
    : other;
}

/** Every letter with the two before it; the first letter of a word follows a space. */
const triples = (word: string): string[] =>
  Array.from(word, (letter, i) => (word[i - 2] ?? '') + (word[i - 1] ?? ' ') + letter);

/** Title index to the cost of reading the words typed so far in that title. */
type Costs = Map<number, number>;

function offer(costs: Costs, title: number, cost: number): void {
  if (cost < (costs.get(title) ?? NEVER)) costs.set(title, cost);
}

export function createSearch(
  titles: string[],
  weights: Weights = trained,
): (query: string) => SearchResult {
  const words = titles.map(tokenize);
  const titlesWith = new Map<string, number[]>();
  words.forEach((title, t) => {
    for (const word of new Set(title)) {
      const list = titlesWith.get(word);
      if (list) list.push(t);
      else titlesWith.set(word, [t]);
    }
  });
  // Sorted, so that neighbours share their first letters and with them most of the work in `read`.
  const vocabulary = [...titlesWith.keys()].sort();
  const shared = Uint8Array.from(vocabulary, (word, v) => {
    const last = vocabulary[v - 1] ?? '';
    let n = 0;
    while (n < word.length && word[n] === last[n]) n++;
    return n;
  });
  const knownTriples = new Set(vocabulary.flatMap(triples));

  /** Row per letter of a catalogue word, column per letter typed: cheapest way to get there. */
  const table = new Int32Array((MAX_WORD + 1) ** 2);
  const row = MAX_WORD + 1;

  /** The highest cost at which a word typed on its own still counts as found. */
  const allowed = (typed: string): number =>
    Math.max(0, weights.base + weights.perLetter * (typed.length - 6));

  /** Titles with a word that `typed` may stand for, up to a cost of `limit`. */
  function read(typed: string, limit: number): Costs {
    const { miss, extra, double, swap, first, half, known, slip, rare, crowd, odd, split } =
      weights;
    const costs: Costs = new Map();
    const n = typed.length;

    // Letters in an order the catalogue never has suggest a slip; a word it does have does not.
    const correction =
      slip +
      (vocabulary.some((word) => word.startsWith(typed)) ? known : 0) -
      odd * triples(typed).filter((triple) => !knownTriples.has(triple)).length;
    const bound = Math.max(half, limit - correction);
    const shortest = n - bound / Math.min(double, extra);

    const extras = Int32Array.from({ length: n }, (_, i) =>
      typed[i] === typed[i - 1] ? double : extra,
    );
    extras.forEach((cost, i) => (table[i + 1] = table[i]! + cost));
    /** Per catalogue letter: the cost of each typed letter standing for it. */
    const changes = new Map<string, Int32Array>();

    /** Rows of the table that are right for the current word. */
    let rows = 0;
    /** Words sharing this many letters with the one before get no closer than it did. */
    let dead = row;
    let slips = NEVER;

    vocabulary.forEach((word, v) => {
      if (shared[v]! < dead) {
        rows = Math.min(rows, shared[v]!);
        dead = row;
        slips = NEVER;
        if (word.length < shortest) return;
        let before = changes.get(word[rows - 1]!);
        while (rows < word.length) {
          const letter = word[rows]!;
          let change = changes.get(letter);
          if (!change) {
            change = Int32Array.from({ length: n }, (_, i) =>
              substitute(typed[i]!, letter, weights),
            );
            changes.set(letter, change);
          }
          const up = rows * row;
          const here = up + row;
          let cost = table[up]! + miss;
          let least = (table[here] = cost);
          // Written out without Math.min because nearly all the time goes here.
          for (let i = 1; i <= n; i++) {
            cost += extras[i - 1]!;
            const missed = table[up + i]! + miss;
            if (missed < cost) cost = missed;
            const changed = table[up + i - 1]! + change[i - 1]!;
            if (changed < cost) cost = changed;
            // A change that costs nothing means the letters are the same.
            if (before && i > 1 && !before[i - 1] && !change[i - 2]) {
              cost = Math.min(cost, table[up - row + i - 2]! + swap);
            }
            table[here + i] = cost;
            if (cost < least) least = cost;
          }
          if (least > bound) {
            dead = rows + 1;
            break;
          }
          before = change;
          rows++;
        }
        for (let r = rows; r; r--) {
          slips = Math.min(slips, table[r * row + n]! + (r < word.length ? half : 0));
        }
      }
      if (slips > bound) return;
      const list = titlesWith.get(word)!;
      let cost = slips;
      if (!word.startsWith(typed)) {
        // clz32 is a whole-number logarithm: common words are likelier to be meant.
        cost += correction + (word[0] === typed[0] ? 0 : first);
        cost += (rare * (Math.clz32(list.length) - 30)) >> 2;
        cost -= (crowd * (Math.clz32(titles.length) - 22)) >> 2;
      }
      if (cost <= limit) for (const t of list) offer(costs, t, cost);
    });

    // "playdough" for "Play Dough"
    for (let i = 2; i < n - 1; i++) {
      const head = typed.slice(0, i);
      const tail = typed.slice(i);
      for (const t of titlesWith.get(head) ?? []) {
        if (words[t]!.some((word, at, title) => title[at - 1] === head && word.startsWith(tail))) {
          offer(costs, t, split);
        }
      }
    }
    return costs;
  }

  function find(typed: string[]): SearchResult {
    const { half, loose, joined, margin, sure } = weights;
    const nothing: Costs = new Map();
    let limit = 0;
    /** Costs up to the last word, and up to the one before it. */
    let total = nothing;
    let previous = nothing;
    typed.forEach((word, i) => {
      if (i && !total.size && !previous.size) return;
      const next: Costs = new Map();
      const add = (soFar: Costs, costs: Costs, isStart: boolean): void => {
        for (const [t, cost] of costs)
          offer(next, t, cost + (isStart ? 0 : (soFar.get(t) ?? NEVER)));
      };
      // Several words that fit the same title back each other up.
      add(total, read(word, allowed(word) + (typed.length > 1 ? loose : 0)), i === 0);
      if (i) {
        // "meat loaf" for "Meatloaf"
        const whole = (typed[i - 1]! + word).slice(0, MAX_WORD);
        add(previous, read(whole, allowed(whole) - joined), i === 1);
      }
      limit += allowed(word);
      previous = total;
      total = next;
    });

    let best = limit;
    for (const cost of total.values()) best = Math.min(best, cost);
    // Next to titles with the very words typed, corrections are noise.
    const perfect = half * typed.length;
    const cutoff = best > perfect ? Math.min(limit, best + margin) : perfect;
    // By cost, then titles that start with the query, then short titles, then catalogue order.
    const order = new Map<number, number>();
    for (const [t, cost] of total) {
      if (cost > cutoff) continue;
      const title = words[t]!;
      const isLeading = title[0]!.startsWith(typed[0]!.slice(0, MIN_LETTERS));
      order.set(t, cost * 64 + (isLeading ? 0 : 32) + Math.min(title.length, 31));
    }
    const hits = [...order.keys()].sort((a, b) => order.get(a)! - order.get(b)! || a - b);
    return { hits, guess: hits.length > 0 && best * 100 > sure * limit };
  }

  return (query) => {
    const typed = tokenize(query).slice(0, MAX_QUERY_WORDS);
    const result = find(typed);
    // "chicken wi" is probably on its way to "chicken with".
    const isFiller = typed.length > 1 && STOP_WORDS.includes(` ${typed.at(-1)}`);
    return isFiller && !result.hits.length ? find(typed.slice(0, -1)) : result;
  };
}
