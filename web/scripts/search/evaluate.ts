import type { SearchResult } from '../../src/lib/search/model.js';
import { REQUIRED, type Case, type Kind } from './cases.js';

export interface Score {
  total: number;
  /** The first result is right (or, for words in no title, nothing is shown). */
  best: number;
  /** Exactly the right recipes are listed. */
  exact: number;
}
export interface Report {
  scores: Map<Kind, Score>;
  /** Required cases that are not fully right. */
  failures: string[];
}

export function evaluate(cases: Case[], search: (query: string) => SearchResult): Report {
  const scores = new Map<Kind, Score>();
  const failures: string[] = [];
  for (const { query, kind, expected, best } of cases) {
    const { hits } = search(query);
    const top = hits[0];
    const exact = hits.length === expected.length && hits.every((i) => expected.includes(i));
    const right = expected.length ? top !== undefined && best.includes(top) : exact;
    const score = scores.get(kind) ?? { total: 0, best: 0, exact: 0 };
    score.total++;
    if (right) score.best++;
    if (exact) score.exact++;
    scores.set(kind, score);
    if (REQUIRED.includes(kind) && !(right && exact)) failures.push(query);
  }
  return { scores, failures };
}

export function formatReport({ scores, failures }: Report): string {
  const pct = (n: number, of: number): string => `${((100 * n) / of).toFixed(1)}%`.padStart(7);
  const rows = [...scores].map(
    ([kind, s]) =>
      `  ${kind.padEnd(11)}${String(s.total).padStart(6)} ${pct(s.best, s.total)}     ${pct(s.exact, s.total)}`,
  );
  return [
    '  queries     count    best match  exact list   (* = never seen in training)',
    ...rows,
    failures.length ? `  FAILED: ${failures.join(', ')}` : '  All required queries pass.',
  ].join('\n');
}
