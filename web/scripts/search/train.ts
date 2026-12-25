/**
 * Hill climb the weights of the recipe search and write weights.json. Runs from the same start with
 * the same seed give the same weights on any machine; the cores only change how long it takes.
 */
import { fork } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import type { Weights } from '../../src/lib/search/model.js';
import { buildCatalogues } from './catalogues.js';
import { evaluate, fitness, merge, type Report } from './evaluate.js';
import { pick, random, shuffle } from './random.js';

type Name = keyof Weights;
const SEED = 1;
const FILE = fileURLToPath(new URL('../../src/lib/search/weights.json', import.meta.url));

/** Round numbers near what earlier runs found. A better start only makes the climb shorter. */
const START: Weights = {
  /** A wrong letter that is close: next key, both vowels, or a similar sound. Else `other`. */
  near: 20,
  other: 30,
  /** A letter left out, one too many, one typed twice, and two that changed places. */
  miss: 10,
  extra: 30,
  double: 20,
  swap: 15,
  /** The first letter is wrong, which is rare. */
  first: 5,
  /** The word is not finished. */
  half: 5,
  /** Correcting a word that the catalogue has, and correcting anything at all. */
  known: 20,
  slip: 20,
  /** Per halving of the number of titles with the word meant, and per doubling of all titles. */
  rare: 8,
  crowd: 8,
  /** Taken off per letter triple that no title has: it is likely a slip. */
  odd: 4,
  /** One word typed for two ("playdough"), and two typed for one ("meat loaf"). */
  split: 20,
  joined: 25,
  /** Correcting a word into one that only a tag has. */
  tag: 10,
  /** Highest cost of a word of six letters, more per further letter, and more next to other words. */
  base: 50,
  perLetter: 8,
  loose: 15,
  /** Titles this much dearer than the best one are still listed. */
  margin: 15,
  /** A result is called a guess above this percentage of the highest cost. Set after the climb. */
  sure: 80,
};
const NAMES = (Object.keys(START) as Name[]).filter((name) => name !== 'sure');
/** Random moves of several weights per round: some only help together. */
const JOINT_MOVES = 80;
/** Guesses should be right less often than this, or they do not deserve the label. */
const GUESS_RIGHT = 0.85;

type Evaluate = (weights: Weights) => Promise<Report>;

async function climb(run: Evaluate): Promise<Weights> {
  const r = random(SEED);
  let weights = START;
  let best = fitness(await run(weights));
  const tryChange = async (change: Partial<Weights>): Promise<boolean> => {
    const next = { ...weights, ...change };
    if (Object.values(next).some((value) => value < 0)) return false;
    const value = fitness(await run(next));
    if (value <= best + 1e-9) return false;
    [weights, best] = [next, value];
    return true;
  };

  for (let round = 0; ; round++) {
    const before = best;
    const size = round % 2 ? 1 : 2;
    for (const name of shuffle(r, NAMES)) {
      for (const step of [size, -size]) {
        let steps = 0;
        while (await tryChange({ [name]: weights[name] + step })) steps++;
        if (steps) break;
      }
    }
    for (let k = 0; k < JOINT_MOVES; k++) {
      const change: Partial<Weights> = {};
      for (const name of shuffle(r, NAMES).slice(0, 2 + (k % 3))) {
        change[name] = weights[name] + pick(r, [-3, -2, -1, 1, 2, 3]);
      }
      await tryChange(change);
    }
    console.log(`Round ${round + 1}: ${best.toFixed(5)} ${JSON.stringify(weights)}`);
    if (size === 1 && best === before) return weights;
  }
}

/** The lowest cut-off above which results are too often wrong to be shown as sure. */
async function chooseSure(run: Evaluate, weights: Weights): Promise<number> {
  for (let sure = 50; sure < 100; sure += 5) {
    const scores = Object.values(await run({ ...weights, sure })).flatMap((s) => Object.values(s));
    const sum = (key: 'guesses' | 'rightGuesses') => scores.reduce((n, s) => n + s[key], 0);
    if (sum('rightGuesses') < GUESS_RIGHT * sum('guesses')) return sure;
  }
  return 100;
}

async function main(): Promise<void> {
  const parts = availableParallelism();
  const workers = await Promise.all(
    Array.from({ length: parts }, async (_, part) => {
      const child = fork(fileURLToPath(import.meta.url), [String(part), String(parts)], {
        execArgv: process.execArgv,
      });
      child.on('exit', (code) => code && process.exit(code));
      await new Promise((ready) => child.once('message', ready));
      return child;
    }),
  );
  // One evaluation runs at a time, so the next message from a worker is always its answer.
  const run: Evaluate = async (weights) =>
    merge(
      await Promise.all(
        workers.map(
          (worker) =>
            new Promise<Report>((done) => {
              worker.once('message', (report) => done(report as Report));
              worker.send(weights);
            }),
        ),
      ),
    );
  const weights = await climb(run);
  weights.sure = await chooseSure(run, weights);
  writeFileSync(FILE, JSON.stringify(weights));
  workers.forEach((worker) => worker.disconnect());
}

const [part, parts] = process.argv.slice(2).map(Number);
if (part === undefined || parts === undefined) await main();
else {
  const catalogues = buildCatalogues('train', SEED).map((catalogue) => ({
    ...catalogue,
    cases: catalogue.cases.filter((_, i) => i % parts === part),
  }));
  process.on('message', (weights: Weights) => process.send!(evaluate(catalogues, weights)));
  process.send!('ready');
}
