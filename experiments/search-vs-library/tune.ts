/**
 * Grid search for the two tuned libraries, on the tuning kinds only (never the held-out kinds, never
 * the blind set). Writes tuned.json. The result does not depend on the number of cores.
 *
 * 1. Run every library setting on all short kinds plus one in six typos (the share the model's own
 *    trainer uses), and apply every score cap to its answers.
 * 2. Join every pair of settings on the same index as "first pass, else looser retry".
 * 3. Score the best FINALISTS again on the full tuning set and pick from those.
 */
import { fork } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { format } from 'prettier';
import { isSearchable } from '../../web/src/lib/search/model.js';
import type { Case } from '../../web/scripts/search/cases.js';
import { here, homeCases, recipes } from './data.js';
import {
  applyFilter,
  buildFuse,
  buildMini,
  type Filter,
  type FuseIndexConfig,
  type FusePassConfig,
  type MiniIndexConfig,
  type MiniPassConfig,
  type Pass,
  type Retry,
} from './library.js';

const TYPO_SAMPLE = 6;
const FINALISTS = 400;

type Library = 'fuse' | 'mini';
/** One library call setting; every filter in `filters` is applied to its answers. */
interface Job {
  library: Library;
  index: FuseIndexConfig | MiniIndexConfig;
  pass: FusePassConfig | MiniPassConfig;
  filters: Filter[];
  /** How many choices differ from the library's defaults; breaks ties. */
  complexity: number;
}

const cross = <A, B>(a: A[], b: B[]): (A & B)[] => a.flatMap((x) => b.map((y) => ({ ...x, ...y })));
const choices = <K extends string, V>(key: K, values: V[]): Record<K, V>[] =>
  values.map((v) => ({ [key]: v }) as Record<K, V>);
const count = (...flags: boolean[]): number => flags.filter(Boolean).length;

const FUSE_DEFAULTS = { threshold: 0.6, distance: 100, minMatchCharLength: 1 };
const LOCATIONS = [
  { ignoreLocation: false, distance: 20 },
  { ignoreLocation: false, distance: 100 },
  { ignoreLocation: false, distance: 1000 },
  { ignoreLocation: true, distance: 100 },
];

function fuseJobs(): Job[] {
  const jobs: Job[] = [];
  const add = (index: FuseIndexConfig, passes: FusePassConfig[], caps: number[] = []): void => {
    for (const pass of passes) {
      jobs.push({
        library: 'fuse',
        index,
        pass,
        filters: [{}, ...caps.filter((cap) => cap < pass.threshold).map((cap) => ({ cap }))],
        complexity: count(
          index.clean,
          index.first,
          index.first,
          index.unit === 'words',
          pass.mode !== 'whole',
          pass.mode === 'all' || pass.mode === 'and',
          pass.threshold !== FUSE_DEFAULTS.threshold,
          pass.distance !== FUSE_DEFAULTS.distance,
          pass.ignoreLocation,
          pass.ignoreFieldNorm,
          pass.minMatchCharLength !== FUSE_DEFAULTS.minMatchCharLength,
        ),
      });
    }
  };
  const mode = (...modes: FusePassConfig['mode'][]) => choices('mode', modes);
  const threshold = (...values: number[]) => choices('threshold', values);
  const min = (...values: number[]) => choices('minMatchCharLength', values);
  const norm = choices('ignoreFieldNorm', [false, true]);
  const anywhere = [{ ignoreLocation: true, distance: 100 }];
  const caps = [0.1, 0.2, 0.3, 0.4, 0.5];

  for (const clean of [false, true]) {
    const title: FuseIndexConfig = { unit: 'title', clean, first: false };
    // The query as one fuzzy pattern.
    const whole = cross(
      mode('whole'),
      cross(threshold(0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6), LOCATIONS),
    );
    add(title, cross(whole, cross(min(1, 2, 3), norm)), caps);
    // Token search; it always ignores the location.
    const token = cross(
      mode('any', 'all'),
      cross(threshold(0, 0.1, 0.2, 0.25, 0.3, 0.4), anywhere),
    );
    add(title, cross(token, cross(min(1, 2, 3), norm)), caps);
  }
  // One pattern per query word, over the title or over its separate words. With separate words and a
  // short distance, patterns are tied to the start of a word.
  const fine = threshold(0, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5);
  const near = [0, 3, 5, 10, 20].map((distance) => ({ ignoreLocation: false, distance }));
  for (const first of [false, true]) {
    const perWord = cross(mode('and', 'or'), fine);
    add(
      { unit: 'title', clean: true, first },
      cross(cross(perWord, LOCATIONS.slice(1)), cross(min(1, 3), norm.slice(0, 1))),
      caps.slice(0, 3),
    );
    add(
      { unit: 'words', clean: true, first },
      cross(cross(perWord, [...near, ...anywhere]), cross(min(1, 2, 3), norm.slice(0, 1))),
      caps.slice(0, 3),
    );
  }
  return jobs;
}

function miniJobs(): Job[] {
  const indexes = cross(
    choices('clean', [false, true]),
    cross(choices('first', [0, 1, 3]), choices('edge', [false, true])),
  );
  const fuzzy: Pick<MiniPassConfig, 'fuzzy' | 'maxFuzzy'>[] = [
    { fuzzy: 0, maxFuzzy: 6 },
    ...[0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4].flatMap((share) =>
      [1, 2, 6].map((maxFuzzy) => ({ fuzzy: share, maxFuzzy })),
    ),
    ...(
      [
        [[3, 1]],
        [[4, 1]],
        [[5, 1]],
        [
          [4, 1],
          [7, 2],
        ],
        [
          [4, 1],
          [8, 2],
        ],
        [
          [5, 1],
          [8, 2],
        ],
        [
          [3, 1],
          [6, 2],
        ],
      ] as [number, number][][]
    ).map((steps) => ({ fuzzy: steps, maxFuzzy: 6 })),
  ];
  const passes = cross(
    cross(choices('prefix', [true, false]), fuzzy),
    cross(
      choices('combineWith', ['OR' as const, 'AND' as const]),
      choices('weights', [
        { fuzzy: 0.45, prefix: 0.375 },
        { fuzzy: 0.1, prefix: 0.9 },
      ]),
    ),
  );
  const filters: Filter[] = [
    {},
    ...choices('share', [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]),
    ...choices('cap', [1, 2, 3, 4]),
  ];
  return indexes.flatMap((index) =>
    passes.map((pass): Job => ({
      library: 'mini',
      index,
      pass,
      filters,
      complexity: count(
        index.clean,
        index.first > 0,
        index.first > 0,
        index.edge,
        index.edge,
        pass.prefix,
        pass.fuzzy !== 0,
        typeof pass.fuzzy !== 'number',
        pass.maxFuzzy !== 6,
        pass.combineWith === 'AND',
        pass.weights.prefix > 0.5,
      ),
    })),
  );
}

let typos = 0;
const sample = homeCases.filter((c) => c.kind !== 'typo' || typos++ % TYPO_SAMPLE === 0);
const caseSets = { sample, full: homeCases };
type CaseSet = keyof typeof caseSets;
const titles = recipes.map((r) => r.title);

const SHOWN = 1; // something is listed
const BEST = 2; // the first result is right
const EXACT = 4; // exactly the right list
const EXACT_TOP = 8; // the first result alone is exactly the right list

function judge({ expected, best }: Case, hits: number[]): number {
  if (!hits.length) return expected.length ? 0 : BEST | EXACT | EXACT_TOP;
  const top = hits[0]!;
  return (
    SHOWN |
    (best.includes(top) ? BEST : 0) |
    (hits.length === expected.length && hits.every((i) => expected.includes(i)) ? EXACT : 0) |
    (expected.length === 1 && expected[0] === top ? EXACT_TOP : 0)
  );
}

/** Verdict per filter and case. */
function verdicts(job: Job, cases: Case[]): Uint8Array[] {
  const search: Pass =
    job.library === 'fuse'
      ? buildFuse(titles, job.index as FuseIndexConfig, job.pass as FusePassConfig)
      : buildMini(titles, job.index as MiniIndexConfig, [job.pass as MiniPassConfig])[0]!;
  const out = job.filters.map(() => new Uint8Array(cases.length));
  cases.forEach((c, i) => {
    // The page does not search below three letters, so neither does anyone here.
    const hits = isSearchable(c.query) ? search(c.query) : [];
    job.filters.forEach((filter, f) => {
      out[f]![i] = judge(
        c,
        applyFilter(job.library, hits, filter).map(([index]) => index),
      );
    });
  });
  return out;
}

/** Spread jobs over worker processes; answers come back in job order. */
async function runJobs(jobs: Job[], set: CaseSet): Promise<Uint8Array[][]> {
  const results: Uint8Array[][] = [];
  let next = 0;
  const worker = (): Promise<void> =>
    new Promise((resolve, reject) => {
      const child = fork(fileURLToPath(import.meta.url), ['worker'], { serialization: 'advanced' });
      const send = (): void => {
        if (next < jobs.length) child.send({ id: next, job: jobs[next++], set });
        else child.disconnect();
      };
      child.on('message', ({ id, out }: { id: number; out: Uint8Array[] }) => {
        results[id] = out;
        send();
      });
      child.on('error', reject);
      child.on('exit', (code) => (code ? reject(new Error(`worker exit ${code}`)) : resolve()));
      send();
    });
  await Promise.all(Array.from({ length: Math.min(jobs.length, availableParallelism()) }, worker));
  return results;
}

/** Weight per case so that every kind counts equally and all weights add up to 1. */
function kindWeights(cases: Case[]): Float64Array {
  const sizes = new Map<string, number>();
  for (const { kind } of cases) sizes.set(kind, (sizes.get(kind) ?? 0) + 1);
  return Float64Array.from(cases, (c) => 1 / (sizes.size * (sizes.get(c.kind) ?? 1)));
}

interface Variant {
  job: Job;
  filter: Filter;
  complexity: number;
  flags: Uint8Array;
}
interface Combo {
  pass: Variant;
  retry: Retry;
  retryPass?: Variant;
  best: number;
  exact: number;
  complexity: number;
}
const round = (x: number): number => Math.round(x * 1e9) / 1e9;
/** The protocol's order: best match, then exact list, then the simpler configuration. */
const order = (a: Combo, b: Combo): number =>
  b.best - a.best || b.exact - a.exact || a.complexity - b.complexity;

function total(flags: Uint8Array, bit: number, weights: Float64Array, only?: number[]): number {
  let sum = 0;
  if (only) for (const i of only) sum += flags[i]! & bit ? weights[i]! : 0;
  else for (let i = 0; i < flags.length; i++) sum += flags[i]! & bit ? weights[i]! : 0;
  return sum;
}

function combine(pass: Variant, retry: Retry, weights: Float64Array, loose?: Variant): Combo {
  const shown: number[] = [];
  const empty: number[] = [];
  pass.flags.forEach((f, i) => (f & SHOWN ? shown : empty).push(i));
  const second = loose ?? pass;
  return {
    pass,
    retry,
    ...(loose && { retryPass: loose }),
    best: round(
      total(pass.flags, BEST, weights, shown) + total(second.flags, BEST, weights, empty),
    ),
    exact: round(
      total(pass.flags, EXACT, weights, shown) +
        total(second.flags, retry === 'top' ? EXACT_TOP : EXACT, weights, empty),
    ),
    complexity: pass.complexity + (loose ? 2 + loose.complexity : 0),
  };
}

/** Every single pass and every first pass + retry on the same index; the best `keep` of them. */
function search(variants: Variant[], weights: Float64Array, keep: number) {
  let tried = 0;
  let finalists: Combo[] = [];
  const offer = (combo: Combo): void => {
    tried++;
    const worst = finalists[keep - 1];
    if (worst && finalists.length >= keep * 2) finalists = finalists.sort(order).slice(0, keep);
    const cut = finalists.length >= keep ? finalists[keep - 1] : undefined;
    if (!cut || order(combo, cut) < 0) finalists.push(combo);
  };
  for (const group of Map.groupBy(variants, (v) => JSON.stringify(v.job.index)).values()) {
    // Settings with the same verdict on every case are one choice: keep the simplest.
    const unique = new Map<string, Variant>();
    for (const v of group) {
      const key = Buffer.from(v.flags).toString('latin1');
      const seen = unique.get(key);
      if (!seen || v.complexity < seen.complexity) unique.set(key, v);
    }
    const distinct = [...unique.values()];
    // Sorting first makes the cut in `offer` bite early.
    const rows = distinct.map((v) => ({ v, single: combine(v, 'none', weights) }));
    rows.forEach((r) => offer(r.single));
    for (const { v: pass } of rows) {
      const empty: number[] = [];
      pass.flags.forEach((f, i) => {
        if (!(f & SHOWN)) empty.push(i);
      });
      if (!empty.length) continue;
      const w = Float64Array.from(empty, (i) => weights[i]!);
      const base = total(pass.flags, BEST, weights) - total(pass.flags, BEST, weights, empty);
      const baseExact =
        total(pass.flags, EXACT, weights) - total(pass.flags, EXACT, weights, empty);
      for (const { v: loose } of rows) {
        if (loose === pass) continue;
        let best = base;
        let exact = baseExact;
        let exactTop = baseExact;
        for (let k = 0; k < empty.length; k++) {
          const f = loose.flags[empty[k]!]!;
          if (f & BEST) best += w[k]!;
          if (f & EXACT) exact += w[k]!;
          if (f & EXACT_TOP) exactTop += w[k]!;
        }
        const complexity = pass.complexity + loose.complexity + 2;
        const shared = { pass, retryPass: loose, best: round(best), complexity };
        offer({ ...shared, retry: 'top', exact: round(exactTop) });
        offer({ ...shared, retry: 'all', exact: round(exact) });
      }
    }
  }
  return { tried, finalists: finalists.sort(order).slice(0, keep) };
}

async function tune(library: Library, jobs: Job[]) {
  const started = Date.now();
  const coarse = await runJobs(jobs, 'sample');
  const variants = jobs.flatMap((job, j) =>
    job.filters.map((filter, f): Variant => ({
      job,
      filter,
      complexity: job.complexity + Object.keys(filter).length,
      flags: coarse[j]![f]!,
    })),
  );
  const { tried, finalists } = search(variants, kindWeights(sample), FINALISTS);

  const finalVariants = [
    ...new Set(finalists.flatMap((c) => (c.retryPass ? [c.pass, c.retryPass] : [c.pass]))),
  ];
  const rescored = await runJobs(
    finalVariants.map((v) => ({ ...v.job, filters: [v.filter] })),
    'full',
  );
  const full = new Map(finalVariants.map((v, i) => [v, { ...v, flags: rescored[i]![0]! }]));
  const weights = kindWeights(homeCases);
  const winner = finalists
    .map((c) => combine(full.get(c.pass)!, c.retry, weights, c.retryPass && full.get(c.retryPass)))
    .sort(order)[0]!;
  const config = {
    index: winner.pass.job.index,
    pass: { ...winner.pass.job.pass, ...winner.pass.filter },
    retry: winner.retry,
    ...(winner.retryPass && {
      retryPass: { ...winner.retryPass.job.pass, ...winner.retryPass.filter },
    }),
  };
  console.log(
    `${library}: ${jobs.length} library settings, ${variants.length} with score caps, ${tried} combinations, ${((Date.now() - started) / 1000).toFixed(0)} s`,
  );
  console.log(`  mean best ${winner.best}, mean exact ${winner.exact}`, JSON.stringify(config));
  return {
    config,
    meanBest: winner.best,
    meanExact: winner.exact,
    complexity: winner.complexity,
    tried: {
      librarySettings: jobs.length,
      withScoreCaps: variants.length,
      combinationsWithRetry: tried,
      rescoredOnFullSet: finalists.length,
    },
  };
}

if (process.argv[2] === 'worker') {
  process.on('message', ({ id, job, set }: { id: number; job: Job; set: CaseSet }) => {
    process.send?.({ id, out: verdicts(job, caseSets[set]) });
  });
} else {
  const tuned = {
    tuningQueries: { coarse: sample.length, full: homeCases.length },
    fuse: await tune('fuse', fuseJobs()),
    mini: await tune('mini', miniJobs()),
  };
  const text = await format(JSON.stringify(tuned), { parser: 'json', printWidth: 100 });
  writeFileSync(here('./tuned.json'), text);
}
