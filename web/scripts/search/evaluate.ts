import { createSearch, type Weights } from '../../src/lib/search/model.js';
import { ABSENT, HABITS, PRESENT, type Kind } from './cases.js';
import type { Catalogue, Size } from './catalogues.js';

export interface Score {
  total: number;
  /** The first result is right or, when there is no such recipe, nothing is shown. */
  right: number;
  /** Exactly the right titles are listed. */
  exact: number;
  /** Results labelled as a guess, and how many of those are right. */
  guesses: number;
  rightGuesses: number;
}
export type Report = Partial<Record<Size, Partial<Record<Kind, Score>>>>;

const emptyScore = (): Score => ({ total: 0, right: 0, exact: 0, guesses: 0, rightGuesses: 0 });

export function evaluate(catalogues: Catalogue[], weights?: Weights): Report {
  const report: Report = {};
  for (const { size, titles, tags, cases } of catalogues) {
    const search = createSearch(titles, weights, tags);
    const scores = (report[size] ??= {});
    for (const { query, kind, expected, listed } of cases) {
      const { hits, guess } = search(query);
      const wanted = new Set(expected);
      const isFirstRight = wanted.size ? wanted.has(hits[0] ?? -1) : !hits.length;
      const isRight = isFirstRight && (listed ?? []).every((t) => hits.includes(t));
      const score = (scores[kind] ??= emptyScore());
      score.total++;
      if (isRight) score.right++;
      if (hits.length === wanted.size && hits.every((t) => wanted.has(t))) score.exact++;
      if (guess) score.guesses++;
      if (guess && isRight) score.rightGuesses++;
    }
  }
  return report;
}

export function merge(reports: Report[]): Report {
  const sum: Report = {};
  for (const report of reports) {
    for (const [size, scores] of Object.entries(report) as [Size, Report[Size]][]) {
      const into = (sum[size] ??= {});
      for (const [kind, score] of Object.entries(scores ?? {}) as [Kind, Score][]) {
        const all = (into[kind] ??= emptyScore());
        for (const key of Object.keys(score) as (keyof Score)[]) all[key] += score[key];
      }
    }
  }
  return sum;
}

/** Mean share over the kinds, so that a kind with few cases counts as much as the others. */
function share(
  scores: Report[Size],
  kinds: readonly Kind[],
  key: 'right' | 'exact' = 'right',
): number {
  const shares = kinds.flatMap((kind) => {
    const score = scores?.[kind];
    return score ? [score[key] / score.total] : [];
  });
  return shares.reduce((a, b) => a + b, 0) / Math.max(1, shares.length);
}

/** What training maximises: mostly the first result, and a little for listing just the right ones. */
export function fitness(report: Report): number {
  const values = Object.values(report).map(
    (scores) =>
      0.65 * share(scores, PRESENT) +
      0.35 * share(scores, ABSENT) +
      0.08 * share(scores, PRESENT, 'exact'),
  );
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function formatReport(report: Report): string {
  const percent = (part: number): string => (100 * part).toFixed(1).padStart(6);
  const sizes = Object.entries(report);
  const line = (label: string, cells: string[]): string =>
    [label.padEnd(25), ...cells.map((c) => c.padEnd(26))].join('').trimEnd();
  return [
    'Best match and exact list in %, then guesses and how many of them were right.',
    line(
      '',
      sizes.map(([size]) => size),
    ),
    ...[...PRESENT, ...ABSENT, ...HABITS].map((kind) =>
      line(
        kind,
        sizes.map(([, scores]) => {
          const s = scores[kind];
          if (!s) return '     -     -';
          const n = s.total;
          return `${percent(s.right / n)}${percent(s.exact / n)}  ${s.guesses}/${s.rightGuesses}`;
        }),
      ),
    ),
    line(
      'RECIPE EXISTS',
      sizes.map(([, scores]) => percent(share(scores, PRESENT))),
    ),
    line(
      'NO SUCH RECIPE',
      sizes.map(([, scores]) => percent(share(scores, ABSENT))),
    ),
    line(
      'SEARCH HABITS',
      sizes.map(([, scores]) => percent(share(scores, HABITS))),
    ),
  ].join('\n');
}
