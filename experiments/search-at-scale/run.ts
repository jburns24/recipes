/**
 * Scores every contender by the protocol and writes results.json. This is the only script that reads
 * the blind sets, and with them the test titles.
 *
 * Usage: tsx run.ts [--check | --dev]
 *   --check  only check that the blind sets are usable; scores nothing
 *   --dev    same steps on made-up queries over training titles; reads no blind set or test title
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { format } from 'prettier';
import { buildCatalogues } from '../../web/scripts/search/catalogues.js';
import { heldOutCases, homeCases, readBlind } from '../search-vs-library/data.js';
import { mcnemar, pairedBootstrap, randomFrom } from '../search-vs-library/stats.js';
import {
  createFuseDefault,
  createFuseFirst,
  createFuseRetuned,
  createMiniDefault,
  createMiniFirst,
  createMiniRetuned,
  createV1,
  createV2,
  type Search,
} from './contenders.js';
import { hashOf, here, readHalf, sample, site, siteTitles } from './corpus.js';
import { devSets, firstBlindSet, makeQueries, SEEDS } from './dev.js';
import { buildLadder, type Config } from './library.js';
import { acceptableIn, longEnough, words } from './text.js';

const { values: args } = parseArgs({
  options: { check: { type: 'boolean' }, dev: { type: 'boolean' } },
});

const libraries = {
  'mini-default': createMiniDefault,
  'mini-tuned-1': createMiniFirst,
  'mini-retuned': createMiniRetuned,
  'fuse-default': createFuseDefault,
  'fuse-tuned-1': createFuseFirst,
  'fuse-retuned': createFuseRetuned,
};
const onAnyCatalogue = { v2: createV2, ...libraries };

/** v2 may not have landed yet. */
function v2Works(): boolean {
  try {
    return createV2(['Meatloaf', 'Apple Pie'])('apple').hits[0] === 1;
  } catch {
    return false;
  }
}

interface Query {
  query: string;
  kind: string;
  /** Acceptable first results. */
  best: Set<number>;
  /** Every title that should be listed. */
  expected: Set<number>;
}
interface Outcome {
  /** First five results. */
  top: number[];
  guess: boolean;
  right: boolean;
  inFive: boolean;
  /** `right` when a labelled guess counts as nothing shown. */
  forgiven: boolean;
  exact: boolean;
}

function judge({ query, best, expected }: Query, search: Search): Outcome {
  // Below three letters nobody searches.
  const { hits, guess } = longEnough(query) ? search(query) : { hits: [], guess: false };
  const top = hits.slice(0, 5);
  const none = !hits.length;
  const right = best.size ? best.has(hits[0] ?? -1) : none;
  return {
    top,
    guess,
    right,
    inFive: best.size ? top.some((i) => best.has(i)) : none,
    forgiven: right || (!best.size && guess),
    exact: hits.length === expected.size && hits.every((i) => expected.has(i)),
  };
}

type Measure = 'right' | 'inFive' | 'forgiven' | 'exact';
const share = (outcomes: Outcome[], measure: Measure): number | null =>
  outcomes.length ? outcomes.filter((o) => o[measure]).length / outcomes.length : null;

function summarise(queries: Query[], outcomes: Outcome[]) {
  const where = (keep: (q: Query) => boolean): Outcome[] =>
    outcomes.filter((_, i) => keep(queries[i]!));
  const kinds = [...new Set(queries.map((q) => q.kind))].map((kind) => {
    const own = where((q) => q.kind === kind);
    return [kind, { count: own.length, right: share(own, 'right')! }] as const;
  });
  const exists = where((q) => q.best.size > 0);
  const absent = where((q) => !q.best.size);
  return {
    count: outcomes.length,
    right: share(outcomes, 'right'),
    inFive: share(outcomes, 'inFive'),
    forgiven: share(outcomes, 'forgiven'),
    exactList: share(outcomes, 'exact'),
    meanOfKinds: kinds.reduce((sum, [, k]) => sum + k.right, 0) / kinds.length,
    exists: {
      count: exists.length,
      right: share(exists, 'right'),
      inFive: share(exists, 'inFive'),
    },
    absent: { count: absent.length, right: share(absent, 'right') },
    kinds: Object.fromEntries(kinds),
  };
}

/** `a` against `b` on one measure, over the same queries. */
function compare(a: Outcome[], b: Outcome[], measure: Measure) {
  const [x, y] = [a.map((o) => o[measure]), b.map((o) => o[measure])];
  const interval = pairedBootstrap(x, y);
  const { onlyA, onlyB, p } = mcnemar(x, y);
  return {
    ...interval,
    onlyV2: onlyA,
    onlyOther: onlyB,
    p,
    clearlyBetter: interval.low > 0,
    // The protocol's rule: not clearly worse, and at most 2 points lower.
    atLeastLevel: interval.high >= 0 && interval.difference >= -0.02 - 1e-9,
  };
}

const pct = (x: number | null): string => (x === null ? '-' : (100 * x).toFixed(1)).padStart(6);

/** Score all contenders on one catalogue. `seen` marks queries that also occur in training data. */
function score(name: string, queries: Query[], searches: Record<string, Search>, seen: boolean[]) {
  const outcomes = Object.fromEntries(
    Object.entries(searches).map(([id, search]) => [id, queries.map((q) => judge(q, search))]),
  );
  const unseen = queries.flatMap((_, i) => (seen[i] ? [] : [i]));
  const only = <T>(list: T[]): T[] => unseen.map((i) => list[i]!);
  const scores = Object.fromEntries(
    Object.entries(outcomes).map(([id, list]) => [
      id,
      { ...summarise(queries, list), unseen: summarise(only(queries), only(list)) },
    ]),
  );
  const v2 = outcomes.v2;
  const v2Against = Object.fromEntries(
    Object.entries(outcomes)
      .filter(([id]) => v2 && id !== 'v2')
      .map(([id, other]) => [
        id,
        {
          right: compare(v2!, other, 'right'),
          inFive: compare(v2!, other, 'inFive'),
          forgiven: compare(v2!, other, 'forgiven'),
          unseen: unseen.length ? compare(only(v2!), only(other), 'right') : null,
        },
      ]),
  );

  const absent = queries.filter((q) => !q.best.size).length;
  console.log(`\n${name}: ${queries.length} queries, ${absent} absent, ${unseen.length} unseen`);
  console.log(
    `${''.padEnd(13)}  right in 5 exists absent forgiven kinds unseen | ${Object.keys(scores['mini-default']!.kinds).join(', ')}`,
  );
  for (const [id, s] of Object.entries(scores)) {
    const main = [s.right, s.inFive, s.exists.right, s.absent.right, s.forgiven, s.meanOfKinds];
    const kinds = Object.values(s.kinds).map((k) => pct(k.right));
    console.log(id.padEnd(13), ...[...main, s.unseen.right].map(pct), '|', ...kinds);
  }
  for (const [id, c] of Object.entries(v2Against)) {
    for (const [subset, r] of [
      ['all', c.right],
      ['unseen', c.unseen],
    ] as const) {
      if (!r) continue;
      const verdict = r.clearlyBetter ? 'clearly better' : r.atLeastLevel ? 'level' : 'worse';
      console.log(
        `v2 minus ${id.padEnd(13)}${subset.padEnd(7)}${pct(r.difference)} [${pct(r.low)}, ${pct(r.high)}]  p=${r.p.toPrecision(2)} (${r.onlyV2} vs ${r.onlyOther})  ${verdict}`,
      );
    }
  }
  return { outcomes, summary: { queries: queries.length, scores, v2Against } };
}

/** The queries that train.ts and validate.ts in web/scripts/search use, by their seeds there. */
const V2_SETS = [
  ['train', 1],
  ['held out', 777],
] as const;
const plain = (query: string): string => query.toLowerCase().trim();

interface SiteCase {
  query: string;
  kind: string;
  best: string[];
  expected: string[];
}
interface ScaleCase {
  query: string;
  kind: string;
  intent: string[];
  /** The title it was written for, or "sha256:" and the first 16 digits of its hash. */
  target: string | null;
}

function scoreSite(cases: SiteCase[], v2: boolean) {
  const at = (paths: string[]): Set<number> =>
    new Set(paths.map((path) => site.findIndex((r) => r.path === path)));
  const queries = cases.map((c): Query => ({ ...c, best: at(c.best), expected: at(c.expected) }));
  const known = new Set(
    [...firstBlindSet().queries, ...homeCases, ...heldOutCases].map((c) => plain(c.query)),
  );
  const searches: Record<string, Search> = { v1: createV1(site) };
  for (const [id, create] of Object.entries(onAnyCatalogue)) {
    if (id !== 'v2' || v2) searches[id] = create(siteTitles);
  }
  const seen = queries.map((q) => known.has(plain(q.query)));
  const { outcomes, summary } = score('Site, 28 recipes', queries, searches, seen);
  return {
    ...summary,
    outcomes: cases.map((c, i) => ({
      query: c.query,
      seen: seen[i],
      contenders: Object.fromEntries(
        Object.entries(outcomes).map(([id, list]) => {
          const { top, guess, right, inFive } = list[i]!;
          return [id, { top: top.map((t) => site[t]!.path), guess, right, inFive }];
        }),
      ),
    })),
  };
}

const nameOf = (target: string): string =>
  target.startsWith('sha256:') ? target.slice(7) : hashOf(target);

function catalogues(cases: ScaleCase[], test: string[], train: string[]) {
  const targets = new Set(cases.flatMap((c) => (c.target === null ? [] : [nameOf(c.target)])));
  const wanted = test.filter((t) => targets.has(hashOf(t)));
  const rest = test.filter((t) => !targets.has(hashOf(t)));
  const extra = sample(rest, 1000 - wanted.length, randomFrom(4));
  return {
    '1,000 titles': [...wanted, ...extra].sort(),
    'test titles': test,
    'all titles': [...train, ...test].sort(),
  };
}

function scoreScale(cases: ScaleCase[], test: string[], train: string[], v2: boolean) {
  const used = [
    ...[SEEDS.search, SEEDS.choose].flatMap(devSets).flatMap((s) => s.queries),
    ...V2_SETS.flatMap(([set, seed]) => buildCatalogues(set, seed)).flatMap((c) => c.cases),
  ];
  const known = new Set(used.map((c) => plain(c.query)));
  const seen = cases.map((c) => known.has(plain(c.query)));
  return Object.fromEntries(
    Object.entries(catalogues(cases, test, train)).map(([name, titles]) => {
      const acceptable = acceptableIn(titles);
      const queries = cases.map((c): Query => {
        const best = acceptable(c.intent);
        return { query: c.query, kind: c.kind, best, expected: best };
      });
      const searches = Object.fromEntries(
        Object.entries(onAnyCatalogue)
          .filter(([id]) => id !== 'v2' || v2)
          .map(([id, create]) => [id, create(titles)]),
      );
      const label = `${name} (${titles.length})`;
      const { outcomes, summary } = score(label, queries, searches, seen);
      // Titles carry no licence: name them by hash, and queries by their place in the blind set.
      const details = queries.map((q, i) => ({
        acceptable: q.best.size,
        seen: seen[i],
        contenders: Object.fromEntries(
          Object.entries(outcomes).map(([id, list]) => {
            const { top, guess, right, inFive } = list[i]!;
            return [id, { top: top.map((t) => hashOf(titles[t]!)), guess, right, inFive }];
          }),
        ),
      }));
      return [name, { titles: titles.length, ...summary, outcomes: details }];
    }),
  );
}

/** Read the scale set and check it against the test titles. */
function readScale(file: string, test: string[]): ScaleCase[] {
  const cases = JSON.parse(readFileSync(file, 'utf8')) as ScaleCase[];
  const byHash = new Map(test.map((t, i) => [hashOf(t), i]));
  const acceptable = acceptableIn(test);
  const seen = new Set<string>();
  const problems = cases.flatMap(({ query, kind, intent, target }, i) => {
    const found: string[] = [];
    if (typeof query !== 'string' || typeof kind !== 'string') found.push('needs query and kind');
    if (seen.has(query)) found.push('duplicate query');
    seen.add(query);
    if (!Array.isArray(intent) || !intent.flatMap(words).length) found.push('needs intent words');
    else if (target === null) {
      if (acceptable(intent).size) found.push('has no target, but a test title is acceptable');
    } else {
      const at = byHash.get(nameOf(target));
      if (at === undefined) found.push('target is not a test title');
      else if (!acceptable(intent).has(at)) found.push('target does not match the intent');
    }
    return found.map((f) => `#${i} "${query}": ${f}`);
  });
  if (problems.length) console.warn(`${file}:\n${problems.join('\n')}`);
  const fatal = problems.filter((p) => /needs|duplicate|not a test title/.test(p));
  if (fatal.length) throw new Error(`${fatal.length} problems must be fixed before scoring`);
  return cases;
}

/** Stand-ins for the blind sets and the test titles, from training data. */
function standIns() {
  const train = readHalf('train');
  const test = sample(train, train.length / 2, randomFrom(SEEDS.check));
  const inTest = new Set(test);
  const others = train.filter((t) => !inTest.has(t));
  const paths = (best: Set<number>): string[] => [...best].map((i) => site[i]!.path);
  return {
    train: others,
    test,
    siteCases: makeQueries(siteTitles, train, 30, SEEDS.check).map((q) => ({
      ...q,
      best: paths(q.best),
      expected: paths(q.best),
    })),
    scaleCases: makeQueries(test, others, 45, SEEDS.check).map((q) => {
      const [first] = q.best;
      return { ...q, target: first === undefined ? null : `sha256:${hashOf(test[first]!)}` };
    }),
  };
}

function blindSets() {
  const [siteFile, scaleFile] = [here('./blind-site.json'), here('./blind-scale.json')];
  for (const file of [siteFile, scaleFile]) {
    if (!existsSync(file)) throw new Error(`${file} is missing; --dev runs without it`);
  }
  const test = readHalf('test');
  return {
    train: readHalf('train'),
    test,
    siteCases: readBlind(siteFile)!,
    scaleCases: readScale(scaleFile, test),
  };
}

/** The retuned contenders are written out by hand; they must answer as the settings in tuned.json. */
function checkTuned(): void {
  const tuned = JSON.parse(readFileSync(here('./tuned.json'), 'utf8')) as Record<
    'mini' | 'fuse',
    { config: Config }
  >;
  const sets = [firstBlindSet(), ...devSets(SEEDS.search).filter((s) => s.size < 5000)];
  for (const { titles, queries } of sets) {
    for (const library of ['mini', 'fuse'] as const) {
      const ours = libraries[`${library}-retuned`](titles);
      const reference = buildLadder(titles, tuned[library].config);
      for (const { query } of queries) {
        if (longEnough(query) && ours(query).hits.join() !== reference(query).join()) {
          throw new Error(`${library}-retuned does not match tuned.json on "${query}"`);
        }
      }
    }
  }
}

const { train, test, siteCases, scaleCases } = args.dev ? standIns() : blindSets();
if (args.check) {
  console.log(`Usable: ${siteCases.length} site and ${scaleCases.length} scale queries.`);
} else {
  checkTuned();
  const v2 = v2Works();
  if (!v2) console.warn('v2 has not landed in web/ yet: scored without it.');
  const results = {
    site: scoreSite(siteCases, v2),
    scale: scoreScale(scaleCases, test, train, v2),
  };
  // Development results stay out of git, next to the titles.
  const out = here(args.dev ? './.corpus/dev-results.json' : './results.json');
  writeFileSync(out, await format(JSON.stringify(results), { parser: 'json', printWidth: 100 }));
}
