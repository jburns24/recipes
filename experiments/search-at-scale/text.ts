/** The protocol's word rule, used to judge results and by the retuned libraries. */
export const words = (text: string): string[] =>
  text
    .normalize('NFD')
    .toLowerCase()
    .replace(/[\p{M}'’‘ʼ`´]/gu, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Nobody searches on fewer than three letters or digits. */
export const longEnough = (query: string): boolean => words(query).join('').length >= 3;

/** Answers "which titles hold a word starting with each of these?" for one catalogue. */
export function acceptableIn(titles: string[]): (intent: string[]) => Set<number> {
  const split = titles.map(words);
  const known = new Map<string, Set<number>>();
  const starting = (start: string): Set<number> => {
    let found = known.get(start);
    if (!found) {
      found = new Set(split.flatMap((t, i) => (t.some((w) => w.startsWith(start)) ? [i] : [])));
      known.set(start, found);
    }
    return found;
  };
  return (intent) => {
    const [first, ...rest] = intent.flatMap(words).map(starting);
    return new Set([...(first ?? [])].filter((i) => rest.every((set) => set.has(i))));
  };
}
