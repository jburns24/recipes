/**
 * Score every contender on the home turf, held-out synthetic and (if there is one) blind sets, and
 * test upkeep. Prints tables and writes results.json.
 *
 * Usage: tsx run.ts [--blind file] [--out file]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { format } from 'prettier';
import {
  createSearch,
  isSearchable,
  tokenize,
  type SearchResult,
} from '../../web/src/lib/search/model.js';
import { evaluate } from '../../web/scripts/search/evaluate.js';
import { readModel } from '../../web/scripts/search/files.js';
import { contenderIds, contenders, type ContenderId, type Search } from './contenders.js';
import { heldOutCases, here, homeCases, readBlind, recipes, type Recipe } from './data.js';
import { buildTuned, type TunedFuse, type TunedMini } from './library.js';
import { mcnemar, pairedBootstrap } from './stats.js';

const { values: args } = parseArgs({
  options: {
    blind: { type: 'string', default: here('./blind.json') },
    out: { type: 'string', default: here('./results.json') },
  },
});

interface Query {
  query: string;
  kind: string;
  expected: number[];
  best: number[];
}
interface Outcome extends SearchResult {
  /** The best match is right, or nothing is shown for a recipe that does not exist. */
  right: boolean;
  exact: boolean;
}

function judge({ expected, best }: Query, { hits, guess }: SearchResult): Outcome {
  const top = hits[0];
  const right = expected.length ? top !== undefined && best.includes(top) : !hits.length;
  const exact = hits.length === expected.length && hits.every((i) => expected.includes(i));
  return { hits, guess, right, exact };
}

/** Not in the protocol: the shipped model with its "closest match" guesses hidden. */
const DIAGNOSTIC = 'model-no-guess';
type RowId = ContenderId | typeof DIAGNOSTIC;
const searches = Object.fromEntries(
  contenderIds.map((id) => [id, contenders[id](recipes)]),
) as Record<RowId, Search>;
searches[DIAGNOSTIC] = (query) => {
  const result = searches.model(query);
  return result.guess ? { hits: [], guess: false } : result;
};
const rowIds: RowId[] = [...contenderIds, DIAGNOSTIC];

interface Tally {
  total: number;
  best: number;
  exact: number;
}
interface RowScore {
  overall: Tally;
  /** Every kind counts equally. */
  meanOfKinds: { best: number; exact: number };
  exists: Tally;
  absent: Tally;
  kinds: Record<string, Tally>;
}

function summarise(queries: Query[], outcomes: Outcome[]): RowScore {
  const tally = (keep: (q: Query) => boolean): Tally => {
    const kept = outcomes.filter((_, i) => keep(queries[i]!));
    return {
      total: kept.length,
      best: kept.filter((o) => o.right).length,
      exact: kept.filter((o) => o.exact).length,
    };
  };
  const names = [...new Set(queries.map((q) => q.kind))];
  const kinds = Object.fromEntries(names.map((k) => [k, tally((q) => q.kind === k)]));
  const mean = (measure: 'best' | 'exact'): number =>
    Object.values(kinds).reduce((sum, t) => sum + t[measure] / t.total, 0) / names.length;
  return {
    overall: tally(() => true),
    meanOfKinds: { best: mean('best'), exact: mean('exact') },
    exists: tally((q) => q.expected.length > 0),
    absent: tally((q) => !q.expected.length),
    kinds,
  };
}

type PerRow<T> = Record<RowId, T>;
const perRow = <T>(make: (id: RowId) => T): PerRow<T> =>
  Object.fromEntries(rowIds.map((id) => [id, make(id)])) as PerRow<T>;

function score(queries: Query[]) {
  const outcomes = perRow((id) => queries.map((q) => judge(q, searches[id](q.query))));
  return { outcomes, scores: perRow((id) => summarise(queries, outcomes[id])) };
}

const pct = (n: number, of: number): string => (of ? `${((100 * n) / of).toFixed(1)}%` : '-');

function printTable(title: string, scores: PerRow<RowScore>): void {
  const kinds = Object.keys(scores.model.kinds);
  const columns: [string, (s: RowScore) => string][] = [
    ['overall', (s) => pct(s.overall.best, s.overall.total)],
    ['mean/kind', (s) => pct(s.meanOfKinds.best, 1)],
    ['exists', (s) => pct(s.exists.best, s.exists.total)],
    ['absent', (s) => pct(s.absent.best, s.absent.total)],
    ['exact list', (s) => pct(s.overall.exact, s.overall.total)],
    ['exact mean', (s) => pct(s.meanOfKinds.exact, 1)],
    ...kinds.map((k): (typeof columns)[number] => [
      `${k} (${scores.model.kinds[k]!.total})`,
      (s) => pct(s.kinds[k]!.best, s.kinds[k]!.total),
    ]),
  ];
  console.log(`\n${title}: ${scores.model.overall.total} queries. Best match right, by column.`);
  console.log(['contender'.padEnd(16), ...columns.map(([name]) => name.padStart(11))].join(' '));
  for (const id of rowIds) {
    const cells = columns.map(([name, cell]) =>
      cell(scores[id]).padStart(Math.max(11, name.length)),
    );
    console.log([(id === DIAGNOSTIC ? `(${id})` : id).padEnd(16), ...cells].join(' '));
  }
  console.log(`(${DIAGNOSTIC}): extra diagnostic, not part of the protocol.`);
}

/** The model against each other contender on the primary measure. */
function compare(outcomes: PerRow<Outcome[]>, keep: number[]) {
  const right = (id: RowId): boolean[] => keep.map((i) => outcomes[id][i]!.right);
  return Object.fromEntries(
    contenderIds
      .filter((id) => id !== 'model')
      .map((id) => {
        const interval = pairedBootstrap(right('model'), right(id));
        const { onlyA, onlyB, p } = mcnemar(right('model'), right(id));
        const verdict =
          interval.low > 0
            ? 'model better'
            : interval.high < 0
              ? `${id} better`
              : 'no clear difference';
        return [id, { ...interval, onlyModelRight: onlyA, onlyOtherRight: onlyB, p, verdict }];
      }),
  );
}

function printComparison(title: string, comparison: ReturnType<typeof compare>): void {
  console.log(`\n${title}: model minus other, share of queries with the right best match`);
  for (const [id, c] of Object.entries(comparison)) {
    const points = [c.difference, c.low, c.high].map((x) => (100 * x).toFixed(1).padStart(6));
    console.log(
      `${id.padEnd(16)}${points[0]} points  95% [${points[1]}, ${points[2]}]  McNemar p=${c.p.toPrecision(3)} (${c.onlyModelRight} vs ${c.onlyOtherRight})  ${c.verdict}`,
    );
  }
}

/** The harness must agree with `task search:validate`, and contenders.ts with tuned.json. */
function sanityChecks(home: PerRow<RowScore>, heldOut: PerRow<RowScore>): void {
  const official = evaluate([...homeCases, ...heldOutCases], createSearch(readModel()));
  const ours = { ...home.model.kinds, ...heldOut.model.kinds };
  // search:validate also scores queries below the page's three-letter minimum; the page (and so this
  // harness) shows nothing for those. They are the only difference allowed.
  const short = [...homeCases, ...heldOutCases].filter((c) => !isSearchable(c.query));
  for (const [kind, s] of official.scores) {
    const o = ours[kind];
    const gap = short.filter((c) => c.kind === kind).length;
    if (o?.total !== s.total || o.best !== s.best - gap || o.exact !== s.exact - gap) {
      throw new Error(`Model scores on "${kind}" differ from search:validate`);
    }
  }
  const tuned = JSON.parse(readFileSync(here('./tuned.json'), 'utf8')) as {
    fuse: { config: TunedFuse; meanBest: number };
    mini: { config: TunedMini; meanBest: number };
  };
  const titles = recipes.map((r) => r.title);
  for (const library of ['fuse', 'mini'] as const) {
    const id = `${library}-tuned` as const;
    const reference = buildTuned(library, titles, tuned[library].config);
    for (const { query } of [...homeCases, ...heldOutCases]) {
      if (!isSearchable(query)) continue;
      const [a, b] = [searches[id](query), reference(query)];
      if (a.hits.join() !== b.hits.join() || a.guess !== b.guess) {
        throw new Error(`${id} in contenders.ts does not match tuned.json on "${query}"`);
      }
    }
    if (Math.abs(home[id].meanOfKinds.best - tuned[library].meanBest) > 1e-6) {
      throw new Error(`${id} does not score what tune.ts recorded`);
    }
  }
  console.log(
    `Checks: model matches search:validate, apart from ${short.length} too short to search (${short.map((c) => c.query).join()}); tuned contenders match tuned.json.`,
  );
}

const NEW_RECIPES: Recipe[] = [
  { path: 'new/shakshuka-with-feta', title: 'Shakshuka with Feta' },
  { path: 'new/blueberry-muffins', title: 'Blueberry Muffins' },
  { path: 'new/tonkotsu-ramen', title: 'Tonkotsu Ramen' },
  { path: 'new/grilled-halloumi-skewers', title: 'Grilled Halloumi Skewers' },
  { path: 'new/peach-cobbler', title: 'Peach Cobbler' },
];

/** Recipes added after the build: the libraries index the longer list, the model stays as it is. */
function upkeep() {
  const list = [...recipes, ...NEW_RECIPES];
  return Object.fromEntries(
    contenderIds.map((id) => {
      const search = contenders[id](list);
      const checks = NEW_RECIPES.flatMap(({ title }, n) =>
        [tokenize(title)[0]!, title].map((query, i) => {
          const { hits, guess } = search(query);
          const target = recipes.length + n;
          return {
            query,
            by: i ? 'full title' : 'first word',
            found: hits.includes(target),
            first: hits[0] === target,
            hits: hits.map((h) => list[h]!.path),
            guess,
          };
        }),
      );
      const count = (by: string, key: 'found' | 'first'): number =>
        checks.filter((c) => c.by === by && c[key]).length;
      return [
        id,
        {
          of: NEW_RECIPES.length,
          foundByFirstWord: count('first word', 'found'),
          foundByFullTitle: count('full title', 'found'),
          bestMatchByFirstWord: count('first word', 'first'),
          bestMatchByFullTitle: count('full title', 'first'),
          checks,
        },
      ];
    }),
  );
}

function scoreBlind(file: string) {
  const cases = readBlind(file);
  if (!cases) return undefined;
  const at = (path: string): number => recipes.findIndex((r) => r.path === path);
  const queries = cases.map((c): Query => ({
    ...c,
    expected: c.expected.map(at),
    best: c.best.map(at),
  }));
  const { outcomes, scores } = score(queries);

  // Added sensitivity check, decided before scoring: queries that the model was trained on and the
  // libraries were tuned on, compared after `tokenize`, against all others.
  const clean = (query: string): string => tokenize(query).join(' ');
  const known = new Set(homeCases.map((c) => clean(c.query)));
  const isSeen = queries.map((q) => known.has(clean(q.query)));
  const everyone = queries.map((_, i) => i);
  const [seen, unseen] = [true, false].map((want) => everyone.filter((i) => isSeen[i] === want));
  const subset = (keep: number[]): PerRow<Tally> =>
    perRow(
      (id) =>
        summarise(
          keep.map((i) => queries[i]!),
          keep.map((i) => outcomes[id][i]!),
        ).overall,
    );

  return {
    scores,
    comparison: compare(outcomes, everyone),
    seenUnseen: {
      note: 'Added sensitivity check, decided before scoring; not in the protocol. Seen = the query, after tokenize, is one of the non-held-out queries of buildCases.',
      seen: subset(seen!),
      unseen: subset(unseen!),
      unseenComparison: unseen!.length ? compare(outcomes, unseen!) : null,
    },
    queries: cases.map((c, i) => ({
      ...c,
      seen: isSeen[i],
      outcomes: perRow((id) => {
        const { hits, guess, right, exact } = outcomes[id][i]!;
        return { hits: hits.map((h) => recipes[h]!.path), guess, right, exact };
      }),
    })),
  };
}

const home = score(homeCases).scores;
const heldOut = score(heldOutCases).scores;
sanityChecks(home, heldOut);
printTable('Home turf (tuning set)', home);
printTable('Held-out synthetic', heldOut);

const added = upkeep();
console.log(
  '\nUpkeep: 5 new recipes, no retrain. Found (as best match) by first word / full title',
);
for (const [id, u] of Object.entries(added)) {
  console.log(
    `${id.padEnd(16)}${u.foundByFirstWord} (${u.bestMatchByFirstWord}) / ${u.foundByFullTitle} (${u.bestMatchByFullTitle})`,
  );
}

const blind = scoreBlind(args.blind);
if (blind) {
  printTable('BLIND (primary)', blind.scores);
  printComparison('Primary comparison, blind set', blind.comparison);
  const { seen, unseen, unseenComparison } = blind.seenUnseen;
  console.log('\nAdded sensitivity check (decided before scoring): seen in training/tuning or not');
  for (const id of rowIds) {
    const cell = (t: Tally): string => `${t.best}/${t.total} ${pct(t.best, t.total)}`.padEnd(18);
    console.log(`${id.padEnd(16)}seen ${cell(seen[id])}unseen ${cell(unseen[id])}`);
  }
  if (unseenComparison) printComparison('Unseen blind queries only', unseenComparison);
} else {
  console.log('\nNo blind set yet: skipped.');
}

const results = {
  model: readModel().snapshot.id,
  diagnosticRows: { [DIAGNOSTIC]: 'Not in the protocol: the shipped model with guesses hidden.' },
  home,
  heldOut,
  upkeep: { added: NEW_RECIPES, contenders: added },
  blind: blind ?? null,
};
writeFileSync(args.out, await format(JSON.stringify(results), { parser: 'json', printWidth: 100 }));
