/**
 * Retunes Fuse.js and MiniSearch for catalogues of 28, 1,000 and 5,000 titles at once, on training
 * titles and experiment 1's blind set only. Writes tuned.json.
 *
 * 1. Run every library setting on the `search` queries and note where it answers and is right.
 * 2. Beam search for ladders "first pass, else a looser one, ..." among settings on the same index.
 * 3. Run the FINALISTS, with every choice of filler words and first-word boost, on the `search` and
 *    `choose` queries, and keep the best. The `check` queries are only reported, by `run.ts --dev`.
 */
import { fork } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { format } from 'prettier';
import { here } from './corpus.js';
import { devSets, firstBlindSet, SEEDS, type DevSet } from './dev.js';
import {
  buildLadder,
  type Config,
  type FusePass,
  type Index,
  type MiniPass,
  type Pass,
} from './library.js';
import { longEnough } from './text.js';

const FINALISTS = 24;
const BEAM = 300;
const MAX_STEPS = 4;
/** A longer ladder must earn at least this much. */
const MIN_GAIN = 0.0005;

const BASE: Index = { stop: true, joined: false, edge: false, first: false };

function miniPasses(): MiniPass[] {
  const steps: MiniPass['fuzzy'][] = [
    0,
    0.25,
    0.3,
    [[4, 1]],
    [[5, 1]],
    [[6, 1]],
    ...[
      [4, 7],
      [4, 8],
      [5, 8],
      [5, 9],
      [6, 9],
      [6, 10],
    ].map(([one, two]): [number, number][] => [
      [one!, 1],
      [two!, 2],
    ]),
  ];
  const weights = [
    { fuzzy: 0.45, prefix: 0.375 },
    { fuzzy: 0.1, prefix: 0.9 },
  ];
  const caps = [0, 0.1, 0.2, 0.3, 0.45, 0.6, 0.8, 1];
  return steps.flatMap((fuzzy, i) =>
    weights.flatMap((w) =>
      caps.flatMap((cap): MiniPass[] => {
        const shared = { library: 'mini' as const, fuzzy, weights: w, ...(cap && { cap }) };
        const loose = i % 2 ? [] : [0.6, 0.75];
        return [
          { ...shared, combineWith: 'AND' },
          ...loose.map((cover): MiniPass => ({ ...shared, combineWith: 'OR', cover })),
        ];
      }),
    ),
  );
}

function fusePasses(): FusePass[] {
  const pass = (
    mode: FusePass['mode'],
    threshold: number,
    distance = 100,
    minMatchCharLength = 1,
    cap?: number,
  ): FusePass => ({
    library: 'fuse',
    mode,
    threshold,
    distance,
    minMatchCharLength,
    ...(cap !== undefined && { cap }),
  });
  return [
    pass('start', 0.6),
    ...[0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.5].flatMap((threshold) =>
      [3, 5, 10, 20].map((distance) => pass('and', threshold, distance)),
    ),
    ...[0.2, 0.25, 0.3, 0.4].map((threshold) => pass('and', threshold, 5, 2)),
    ...[0.3, 0.5].flatMap((threshold) =>
      [0.05, 0.1, 0.2].map((cap) => pass('or', threshold, 5, 2, cap)),
    ),
    ...[0.1, 0.2, 0.25, 0.3, 0.4].map((threshold) => pass('all', threshold)),
    ...[0.2, 0.3].map((threshold) => pass('any', threshold, 100, 2, 0.1)),
  ];
}

const jobSets = {
  search: (): DevSet[] => [firstBlindSet(), ...devSets(SEEDS.search)],
  choose: (): DevSet[] => [firstBlindSet(), ...devSets(SEEDS.search), ...devSets(SEEDS.choose)],
};
type SetName = keyof typeof jobSets;
const loaded = new Map<SetName, DevSet[]>();
function setsOf(name: SetName): DevSet[] {
  const sets = loaded.get(name) ?? jobSets[name]();
  loaded.set(name, sets);
  return sets;
}

/**
 * Weights that add up to 1: every catalogue size counts the same, then every set of that size, then
 * every kind in the set. Experiment 1's queries, written like the new blind ones, get half of size 28.
 */
function queryWeights(sets: DevSet[]): Float64Array {
  const sizes = Map.groupBy(sets, (s) => s.size);
  return Float64Array.from(
    sets.flatMap((set) => {
      const peers = sizes.get(set.size)!;
      // sets[0] is experiment 1's blind set.
      const share =
        set.size > 28 ? 1 / peers.length : set === sets[0] ? 0.5 : 0.5 / (peers.length - 1);
      const kinds = Map.groupBy(set.queries, (q) => q.kind);
      return set.queries.map(
        ({ kind }) => share / sizes.size / kinds.size / kinds.get(kind)!.length,
      );
    }),
  );
}

const SHOWN = 1; // something is listed
const RIGHT = 2; // the first result is right, or nothing is shown when nothing should be
const IN_FIVE = 4; // one of the first five is right, likewise

/** Verdict per query, over all sets in order. */
function verdicts(config: Config, set: SetName): Uint8Array {
  return Uint8Array.from(
    setsOf(set).flatMap(({ titles, queries }) => {
      const search = buildLadder(titles, config);
      return queries.map(({ query, best }) => {
        const hits = longEnough(query) ? search(query) : [];
        if (!hits.length) return best.size ? 0 : RIGHT | IN_FIVE;
        const inFive = hits.slice(0, 5).some((i) => best.has(i));
        return SHOWN | (best.has(hits[0]!) ? RIGHT : 0) | (inFive ? IN_FIVE : 0);
      });
    }),
  );
}

/** Spread configurations over worker processes; answers come back in order. */
async function runAll(configs: Config[], set: SetName): Promise<Uint8Array[]> {
  const results: Uint8Array[] = [];
  let next = 0;
  const worker = (): Promise<void> =>
    new Promise((resolve, reject) => {
      const child = fork(fileURLToPath(import.meta.url), ['worker'], { serialization: 'advanced' });
      const send = (): void => {
        if (next < configs.length) child.send({ id: next, config: configs[next++], set });
        else child.disconnect();
      };
      child.on('message', ({ id, out }: { id: number; out: Uint8Array }) => {
        results[id] = out;
        send();
      });
      child.on('error', reject);
      child.on('exit', (code) => (code ? reject(new Error(`worker exit ${code}`)) : resolve()));
      send();
    });
  await Promise.all(Array.from({ length: availableParallelism() }, worker));
  return results;
}

interface Ladder extends Config {
  flags: Uint8Array;
  right: number;
  inFive: number;
}
function score(config: Config, flags: Uint8Array, weights: Float64Array): Ladder {
  let [right, inFive] = [0, 0];
  flags.forEach((f, i) => {
    if (f & RIGHT) right += weights[i]!;
    if (f & IN_FIVE) inFive += weights[i]!;
  });
  return { ...config, flags, right, inFive };
}
/** Right at 1 first, then right in 5, then the shorter ladder. */
const order = (a: Ladder, b: Ladder): number =>
  Math.round((b.right - a.right) * 1e9) ||
  Math.round((b.inFive - a.inFive) * 1e9) ||
  a.ladder.length - b.ladder.length;

function distinct(ladders: Ladder[], keep: number): Ladder[] {
  const seen = new Set<string>();
  return ladders
    .sort(order)
    .filter(({ flags }) => {
      const key = Buffer.from(flags).toString('latin1');
      return !seen.has(key) && seen.add(key);
    })
    .slice(0, keep);
}

/** Grow ladders one pass at a time, keeping the BEAM best of each length. */
function climb(singles: Ladder[], weights: Float64Array): Ladder[] {
  const options = distinct([...singles], Infinity);
  const extended = (a: Ladder, b: Ladder): Ladder =>
    score(
      { index: a.index, ladder: [...a.ladder, ...b.ladder] },
      a.flags.map((f, i) => (f & SHOWN ? f : b.flags[i]!)),
      weights,
    );
  const all = [...options];
  let beam = options;
  for (let length = 2; length <= MAX_STEPS; length++) {
    const best = all.reduce((x, y) => Math.max(x, y.right), 0);
    let next: Ladder[] = [];
    for (const a of beam) {
      for (const b of options) {
        const c = extended(a, b);
        if (c.right > a.right + MIN_GAIN) next.push(c);
      }
      if (next.length > 20 * BEAM) next = distinct(next, BEAM);
    }
    beam = distinct(next, BEAM);
    all.push(...beam.filter((l) => l.right > best + MIN_GAIN));
  }
  return distinct(all, FINALISTS);
}

async function tune(passes: Pass[], indexes: Index[]) {
  const started = Date.now();
  const configs = indexes.flatMap((index) => passes.map((p): Config => ({ index, ladder: [p] })));
  const weights = queryWeights(setsOf('search'));
  const flags = await runAll(configs, 'search');
  const singles = configs.map((c, i) => score(c, flags[i]!, weights));
  const ladders = [...Map.groupBy(singles, (s) => s.index).values()].flatMap((s) =>
    climb(s, weights),
  );
  const finalists = distinct(ladders, FINALISTS).flatMap(({ index, ladder }) =>
    [true, false].flatMap((stop) =>
      [false, true].map((first): Config => ({ index: { ...index, stop, first }, ladder })),
    ),
  );
  const finalWeights = queryWeights(setsOf('choose'));
  const finalFlags = await runAll(finalists, 'choose');
  const rated = finalists.map((c, i) => score(c, finalFlags[i]!, finalWeights)).sort(order);
  const { index, ladder, right, inFive } = rated[0]!;
  const seconds = Math.round((Date.now() - started) / 1000);
  console.log(`${configs.length} settings, ${finalists.length} finalists, ${seconds} s`);
  for (const r of rated.slice(0, 6)) {
    console.log(
      r.right.toFixed(4),
      JSON.stringify(r.index),
      r.ladder.map((p) => JSON.stringify(p)),
    );
  }
  const digits = (x: number): number => Number(x.toFixed(6));
  return {
    config: { index, ladder },
    rightAtOne: digits(right),
    rightInFive: digits(inFive),
    tried: { settings: configs.length, finalists: finalists.length },
  };
}

if (process.argv[2] === 'worker') {
  process.on('message', ({ id, config, set }: { id: number; config: Config; set: SetName }) => {
    process.send?.({ id, out: verdicts(config, set) });
  });
} else {
  const only = process.argv[2];
  const joined = [false, true].map((j): Index => ({ ...BASE, joined: j }));
  const edged = joined.flatMap((index) => [index, { ...index, edge: true }]);
  const tuned = {
    note: 'Mean share right on development queries; every catalogue size and query kind counts equally.',
    queries: setsOf('choose').reduce((n, s) => n + s.queries.length, 0),
    mini: only === 'fuse' ? null : await tune(miniPasses(), edged),
    fuse: only === 'mini' ? null : await tune(fusePasses(), joined),
  };
  const text = await format(JSON.stringify(tuned), { parser: 'json', printWidth: 100 });
  if (only) console.log(text);
  else writeFileSync(here('./tuned.json'), text);
}
