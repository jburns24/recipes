import trained from './weights.json';

/**
 * Recipe search. A learned set of costs says how people misspell and shorten words: each word typed is
 * read as the catalogue words it is cheapest to have meant, and a recipe matches when every word
 * typed is found cheaply enough in its title or its tags. The costs come from `task search:train` and
 * know nothing about which recipes exist, so any list of titles and tags works as it is.
 */
export type Weights = Record<keyof typeof trained, number>;

export interface SearchResult {
  /** Indexes into the titles, best first. A word in a title beats the same word in a tag. */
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
/** Words that say nothing about a recipe. Tags have them only in names: "side-dish", "comfort-food". */
const GENERIC = ' recipe recipes food foods dish dishes meal meals idea ideas ';
/** Words about the search more than the food. They count in titles, but a title may lack them. */
export const EXTRA_WORDS =
  GENERIC + ' easy best quick simple homemade how to make for dinner lunch ';

/**
 * A title word that this many times fewer titles have than a similar one may be a variant of it, or
 * a misspelling: "Brocolli" next to a hundred titles with "Broccoli".
 */
const FAR_COMMONER = 8;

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
  const [from, to] = [KEYBOARD.indexOf(a), KEYBOARD.indexOf(b)];
  const gap = Math.abs(from - to);
  return (from >= 0 && to >= 0 && (gap === 1 || gap === 10 || gap === 11)) ||
    (isVowel(a) && isVowel(b)) ||
    SOUND_ALIKE.includes(a + b) ||
    SOUND_ALIKE.includes(b + a)
    ? near
    : other;
}

/** Every letter with the two before it; the first letter of a word follows a space. */
const triples = (word: string): string[] =>
  Array.from(word, (letter, i) => (word[i - 2] ?? '') + (word[i - 1] ?? ' ') + letter);

/** The words of tags that are worth finding: "american food" is not about comfort food alone. */
export const tokenizeTags = (tags: string[]): string[] =>
  tags.flatMap(tokenize).filter((word) => !GENERIC.includes(` ${word} `));

/** What a typed plural may be the plural of: tags are singular, and people search for "soups". */
export const singulars = (word: string): string[] =>
  word.length < 4 || !word.endsWith('s')
    ? []
    : [
        word.slice(0, -1),
        ...(word.endsWith('es') ? [word.slice(0, -2)] : []),
        ...(word.endsWith('ies') ? [`${word.slice(0, -3)}y`] : []),
      ];

/** Every word with the titles that have it. */
function indexWords(titles: string[][]): Map<string, number[]> {
  const index = new Map<string, number[]>();
  titles.forEach((words, t) => {
    for (const word of new Set(words)) {
      const list = index.get(word);
      if (list) list.push(t);
      else index.set(word, [t]);
    }
  });
  return index;
}

/** Title index to the cost of reading the words typed so far in that title. */
type Costs = Map<number, number>;

function offer(costs: Costs, title: number, cost: number): void {
  if (cost < (costs.get(title) ?? NEVER)) costs.set(title, cost);
}

export function createSearch(
  titles: string[],
  weights: Weights = trained,
  /** Tags of each title, in the same order. */
  tags: (string[] | undefined)[] = [],
): (query: string) => SearchResult {
  const words = titles.map(tokenize);
  const tagWords = titles.map((_, t) => tokenizeTags(tags[t] ?? []));
  const titlesWith = indexWords(words);
  const taggedWith = indexWords(tagWords);
  // Sorted, so that neighbours share their first letters and with them most of the work in `read`.
  const vocabulary = [...new Set([...titlesWith.keys(), ...taggedWith.keys()])].sort();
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

  /** Cost of the best title that has every word typed, though maybe none of them finished. */
  const almost = weights.half + 1;

  /**
   * Weighted edit distance from `typed` to every catalogue word that it is at most `bound` from.
   * Longer words are compared by the part typed so far, plus `half`.
   */
  function compare(typed: string, bound: number, found: (word: string, slips: number) => void) {
    const { miss, extra, double, swap, half } = weights;
    const n = typed.length;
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
      if (slips <= bound) found(word, slips);
    });
  }

  /**
   * Titles and tags with a word that `typed` may stand for, up to a cost of `limit`. Up to a total of
   * `perfect`, a query has the very words of a title or its tags.
   */
  function read(typed: string, limit: number, perfect: number): Costs {
    const { first, half, known, slip, rare, crowd, odd, split, tag, near, other } = weights;
    const costs: Costs = new Map();
    const n = typed.length;

    let exact = 0;
    for (const word of vocabulary)
      if (word.startsWith(typed))
        exact += (titlesWith.get(word)?.length ?? 0) + (taggedWith.get(word)?.length ?? 0);
    // Letters in an order the catalogue never has suggest a slip; a word it does have does not.
    const correction =
      slip +
      (exact ? known : 0) -
      odd * triples(typed).filter((triple) => !knownTriples.has(triple)).length;
    // Variants differ by a detail inside the word. In six letters even one close letter mostly makes
    // another word ("batter", "butter"), so it takes longer ones.
    const detail = exact ? near - 1 + 8 * (n - 6) : 0;

    compare(typed, Math.max(half, detail, limit - correction), (word, slips) => {
      const isCorrected = !word.startsWith(typed);
      const add = (list: number[], isTag: boolean): void => {
        // Kinds of dish get mixed up: "mexican" is not "american" with a wrong start and another slip.
        if (isTag && word[0] !== typed[0] && slips > other + half) return;
        let cost = slips + (isTag ? 1 : 0);
        if (isCorrected) {
          // clz32 is a whole-number logarithm: common words are likelier to be meant.
          cost += correction + (word[0] === typed[0] ? 0 : first) + (isTag ? tag : 0);
          cost += (rare * (Math.clz32(list.length) - 30)) >> 2;
          cost -= (crowd * (Math.clz32(titles.length) - 22)) >> 2;
        }
        const isVariant =
          isCorrected &&
          !isTag &&
          slips <= detail &&
          list.length >= FAR_COMMONER * exact &&
          word[0] === typed[0] &&
          (word.at(-1) === typed[n - 1] || word.includes(typed.slice(-2)));
        if (isVariant) cost = almost;
        if (cost <= limit) for (const t of list) offer(costs, t, cost);
      };
      add(titlesWith.get(word) ?? [], false);
      add(taggedWith.get(word) ?? [], true);
    });

    for (const word of singulars(typed)) {
      for (const t of taggedWith.get(word) ?? []) offer(costs, t, 1);
      // Listed only when no title has the plural: "chips" is not about Chocolate Chip Scones.
      for (const t of titlesWith.get(word) ?? []) offer(costs, t, perfect + 1);
    }

    // "playdough" for "Play Dough"
    for (let i = 2; i < n - 1; i++) {
      const head = typed.slice(0, i);
      const tail = typed.slice(i);
      const follows = (word: string, at: number, all: string[]): boolean =>
        all[at - 1] === head && word.startsWith(tail);
      for (const t of titlesWith.get(head) ?? [])
        if (words[t]!.some(follows)) offer(costs, t, split);
      for (const t of taggedWith.get(head) ?? [])
        if (tagWords[t]!.some(follows)) offer(costs, t, split);
    }
    return costs;
  }

  const isTagged = (word: string): boolean =>
    [word, ...singulars(word)].some((w) => taggedWith.has(w));

  return (query) => {
    const { loose, joined, margin, sure } = weights;
    let typed = tokenize(query).slice(0, MAX_QUERY_WORDS);
    // Next to titles with the very words typed, corrections are noise.
    const perfect = almost * typed.length;

    /** What it costs a title to lack a word, for words that it may lack. */
    const optional = new Map<string, number>();
    const last = ` ${typed.at(-1)}`;
    for (const word of typed) {
      if (EXTRA_WORDS.includes(` ${word} `)) optional.set(word, perfect + margin);
    }
    // "chicken wi" is maybe on its way to "chicken with", and "chicken rec" to "chicken recipe".
    if (STOP_WORDS.includes(last)) optional.set(last.slice(1), almost);
    else if (EXTRA_WORDS.includes(last)) optional.set(last.slice(1), perfect + margin);
    if (optional.size === new Set(typed).size) {
      // "easy dinner" is about dinner, unless there are titles or tags with "easy".
      const about = typed.find(isTagged) ?? typed.find((word) => titlesWith.has(word));
      optional.delete(about ?? typed[0]!);
    }
    const needed = typed.filter((word) => !optional.has(word));
    typed = [...needed, ...typed.filter((word) => optional.has(word))];

    const nothing: Costs = new Map();
    let limit = 0;
    /** Costs up to the last word, and up to the one before it. */
    let total = nothing;
    let previous = nothing;
    typed.forEach((word, i) => {
      const lacking = optional.get(word);
      limit += lacking ?? allowed(word);
      if (i && !total.size && !previous.size) return;
      const next: Costs = new Map();
      const add = (soFar: Costs, costs: Costs, isStart: boolean): void => {
        for (const [t, cost] of costs)
          offer(next, t, cost + (isStart ? 0 : (soFar.get(t) ?? NEVER)));
      };
      // Several words that fit the same title back each other up.
      add(total, read(word, allowed(word) + (needed.length > 1 ? loose : 0), perfect), i === 0);
      if (i) {
        // "meat loaf" for "Meatloaf"
        const whole = (typed[i - 1]! + word).slice(0, MAX_WORD);
        add(previous, read(whole, allowed(whole) - joined, perfect), i === 1);
      }
      if (lacking) for (const [t, cost] of total) offer(next, t, cost + lacking);
      previous = total;
      total = next;
    });

    let best = limit;
    for (const cost of total.values()) best = Math.min(best, cost);
    const cutoff = best > perfect ? Math.min(limit, best + margin) : perfect;
    // By cost, then titles that start with the query, then short titles, then catalogue order.
    const order = new Map<number, number>();
    for (const [t, cost] of total) {
      if (cost > cutoff) continue;
      const title = words[t]!;
      const isLeading = (title[0] ?? '').startsWith(typed[0]!.slice(0, MIN_LETTERS));
      order.set(t, cost * 64 + (isLeading ? 0 : 32) + Math.min(title.length, 31));
    }
    const hits = [...order.keys()].sort((a, b) => order.get(a)! - order.get(b)! || a - b);
    return { hits, guess: hits.length > 0 && best * 100 > sure * limit };
  };
}
