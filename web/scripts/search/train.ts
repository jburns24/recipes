/**
 * Hill climb the smallest model that gets every required query right.
 *
 * For a given number of buckets, start with all weights at 0 and repeatedly set each weight to
 * whichever of -1, 0, 1, 2 lowers the loss most, giving failed queries more say after each round.
 * Many hash functions are tried. Buckets grow until a model passes; more buckets = more bytes.
 * Seeds are fixed, so the same snapshot always gives the same model.
 */
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  createSearch,
  features,
  packWeights,
  pairBitmap,
  rank,
  toBase64,
  tokenize,
  type SearchModel,
} from '../../src/lib/search/model.js';
import { buildCases, isHeldOut, REQUIRED, type Case, type Kind } from './cases.js';
import { evaluate, formatReport } from './evaluate.js';
import { MODEL_FILE, readSnapshot } from './files.js';

const VALUES = [-1, 0, 1, 2];
const THRESHOLD = 0.8;
const SHARPNESS = 0.9;
const ROUNDS = 9;
const BUCKET_STEP = 4;
const FIRST_BUCKETS = 32;
const MAX_BUCKETS = 512;
const JOBS = 4;
const TRIES_PER_JOB = 12;
/** Train on one in this many typos (they outnumber real words 50 to 1). */
const TYPO_SAMPLE = 6;
const IMPORTANCE: Partial<Record<Kind, number>> = {
  'first word': 20,
  'any word': 10,
  'two words': 5,
  '3 letters': 3,
  typo: 1,
  other: 2,
};

interface Candidate {
  failures: number;
  /** Trained-on typos whose top score is right; breaks ties. */
  typos: number;
  hash: SearchModel['hash'];
  weights: number[];
}

interface Row {
  case: Case;
  counts: [bucket: number, count: number][];
  size: number;
  cut: number;
  weight: number;
  scores: Int32Array;
  expected: boolean[];
  best: boolean[];
  sumAll: number;
  sumBest: number;
}

/** Loop-safe read of a typed array that is always in range here. */
const get = (a: Int32Array | Float64Array | Int8Array, i: number): number => a[i] as number;
const EXP = Float64Array.from({ length: 1001 }, (_, i) => Math.exp((i - 500) * SHARPNESS));
const exp = (score: number): number => get(EXP, score + 500);

function climb(
  cases: Case[],
  pairs: Uint8Array,
  n: number,
  buckets: number,
  hash: SearchModel['hash'],
): Candidate {
  const rows = cases.map((c): Row => {
    const { active, size } = features(tokenize(c.query), pairs, buckets, hash);
    const counts = new Map<number, number>();
    for (const f of active) counts.set(f, (counts.get(f) ?? 0) + 1);
    const recipes = Array.from({ length: n }, (_, i) => i);
    return {
      case: c,
      counts: [...counts],
      size,
      cut: Math.exp(-THRESHOLD * size * SHARPNESS),
      weight: IMPORTANCE[c.kind] ?? 1,
      scores: new Int32Array(n),
      expected: recipes.map((i) => c.expected.includes(i)),
      best: recipes.map((i) => c.best.includes(i)),
      sumAll: 0,
      sumBest: 0,
    };
  });
  const byBucket = Array.from({ length: buckets }, (): [Row, number][] => []);
  for (const row of rows) for (const [f, count] of row.counts) byBucket[f]?.push([row, count]);

  const refresh = (row: Row): void => {
    row.sumAll = row.sumBest = 0;
    for (let i = 0; i < n; i++) {
      const e = exp(get(row.scores, i));
      row.sumAll += e;
      if (row.best[i]) row.sumBest += e;
    }
  };
  rows.forEach(refresh);

  /** Loss change when a recipe's weight in one bucket moves by `step`. */
  const change = (touched: [Row, number][], i: number, step: number): number => {
    let total = 0;
    for (const [row, count] of touched) {
      const from = exp(get(row.scores, i));
      const to = exp(get(row.scores, i) + step * count);
      // Listed or not: logistic loss around the threshold.
      let delta = row.expected[i]
        ? Math.log((1 + 1 / (to * row.cut)) / (1 + 1 / (from * row.cut)))
        : Math.log((1 + to * row.cut) / (1 + from * row.cut));
      // Best match first: softmax loss over all recipes.
      if (row.case.best.length) {
        delta += Math.log((row.sumAll + to - from) / row.sumAll);
        if (row.best[i]) delta -= Math.log((row.sumBest + to - from) / row.sumBest);
      }
      total += delta * row.weight;
    }
    return total;
  };

  const weights = new Int8Array(buckets * n);
  let winner: Candidate | undefined;
  for (let round = 0; round < ROUNDS; round++) {
    for (let sweep = 0; sweep < (round ? 2 : 5); sweep++) {
      let moved = false;
      byBucket.forEach((touched, f) => {
        for (let i = 0; i < n; i++) {
          const old = get(weights, f * n + i);
          let value = old;
          let gain = -1e-6;
          for (const v of VALUES) {
            const delta = v === old ? 0 : change(touched, i, v - old);
            if (delta < gain) [gain, value] = [delta, v];
          }
          if (value === old) continue;
          moved = true;
          weights[f * n + i] = value;
          for (const [row, count] of touched) {
            row.scores[i] = get(row.scores, i) + (value - old) * count;
            refresh(row);
          }
        }
      });
      if (!moved) break;
    }

    let failures = 0;
    let typos = 0;
    for (const row of rows) {
      const { expected, best, kind } = row.case;
      if (kind === 'typo') {
        const top = rank(row.scores, row.size, { threshold: THRESHOLD, closest: 0 }).hits[0];
        if (top !== undefined && best.includes(top)) typos++;
      }
      if (!REQUIRED.includes(kind)) continue;
      const { hits } = rank(row.scores, row.size, { threshold: THRESHOLD, closest: Infinity });
      const exact = hits.length === expected.length && hits.every((i) => expected.includes(i));
      if (exact && best.includes(hits[0] ?? -1)) continue;
      failures++;
      row.weight *= 1.5;
    }
    if (
      !winner ||
      failures < winner.failures ||
      (failures === winner.failures && typos > winner.typos)
    ) {
      winner = { failures, typos, hash, weights: [...weights] };
    }
  }
  if (!winner) throw new Error('ROUNDS must be positive');
  return winner;
}

const better = (a: Candidate, b: Candidate): Candidate =>
  b.failures < a.failures || (b.failures === a.failures && b.typos > a.typos) ? b : a;

function search(titles: string[], buckets: number, job: number): Candidate {
  let seen = 0;
  const cases = buildCases(titles).filter(
    (c) => !isHeldOut(c.kind) && (c.kind !== 'typo' || seen++ % TYPO_SAMPLE === 0),
  );
  const pairs = pairBitmap(titles.flatMap(tokenize));
  let state = 1 + job * 7919 + buckets * 104_729;
  const random = (max: number): number => {
    state = (state * 48_271) % 2_147_483_647;
    return state % max;
  };
  const attempt = (): Candidate =>
    climb(cases, pairs, titles.length, buckets, [
      1 + random(63),
      1 + random(63),
      random(8),
      1 + random(63),
      random(buckets),
    ]);
  let winner = attempt();
  for (let i = 1; i < TRIES_PER_JOB; i++) winner = better(winner, attempt());
  return winner;
}

/**
 * Pick the "closest match" cut-off that best separates typos from unrelated words. Typos count
 * double: a wrong guess is labelled as a guess, while a missed typo is a failed search.
 */
function tuneClosest(model: SearchModel, cases: Case[]): number {
  let winner = { closest: THRESHOLD, value: -1 };
  for (let tenth = 0; tenth <= THRESHOLD * 20; tenth++) {
    const closest = tenth / 20;
    const { scores } = evaluate(cases, createSearch({ ...model, closest }));
    const share = (kind: Kind): number => {
      const s = scores.get(kind);
      return s ? s.best / s.total : 0;
    };
    const value = 2 * share('typo') + share('other');
    if (value > winner.value) winner = { closest, value };
  }
  return winner.closest;
}

async function main(): Promise<void> {
  const { recipes, ...snapshot } = readSnapshot();
  const titles = recipes.map((r) => r.title);
  const run = promisify(execFile);
  const self = fileURLToPath(import.meta.url);

  /** JOBS independent searches; the job split is fixed so results do not depend on the machine. */
  const trySize = async (buckets: number): Promise<Candidate> => {
    const results: Candidate[] = [];
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < JOBS) {
        const job = next++;
        const args = [...process.execArgv, self, String(buckets), String(job)];
        const { stdout } = await run(process.execPath, args, { maxBuffer: 1 << 26 });
        results[job] = JSON.parse(stdout) as Candidate;
      }
    };
    await Promise.all(Array.from({ length: Math.min(JOBS, availableParallelism()) }, worker));
    return results.reduce(better);
  };

  for (let buckets = FIRST_BUCKETS; buckets <= MAX_BUCKETS;) {
    const found = await trySize(buckets);
    const bytes = Math.ceil((buckets * titles.length) / 4) + pairBitmap([]).length;
    console.log(
      `${buckets} buckets, ${bytes} bytes with the pair bitmap: ${found.failures} required queries wrong`,
    );
    if (found.failures) {
      // Far off: take bigger steps.
      buckets += BUCKET_STEP * Math.min(8, 1 + Math.floor(found.failures / 8));
      continue;
    }
    const model: SearchModel = {
      snapshot,
      paths: recipes.map((r) => r.path),
      buckets,
      hash: found.hash,
      pairs: toBase64(pairBitmap(titles.flatMap(tokenize))),
      threshold: THRESHOLD,
      closest: THRESHOLD,
      weights: packWeights(found.weights),
    };
    const cases = buildCases(titles);
    model.closest = tuneClosest(model, cases);
    writeFileSync(MODEL_FILE, `${JSON.stringify(model, null, 2)}\n`);
    console.log(formatReport(evaluate(cases, createSearch(model))));
    return;
  }
  throw new Error(`No passing model up to ${MAX_BUCKETS} buckets`);
}

const [buckets, job] = process.argv.slice(2).map(Number);
if (buckets !== undefined && job !== undefined) {
  const titles = readSnapshot().recipes.map((r) => r.title);
  process.stdout.write(JSON.stringify(search(titles, buckets, job)));
} else {
  await main();
}
