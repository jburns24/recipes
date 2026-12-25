/**
 * Hostile queries at 13,305 titles, and hostile titles. Notes what throws, what answers nonsense and
 * the slowest answer, against the protocol's 50 ms. Writes robustness.json.
 *
 * Usage: tsx robustness.ts [--real] [--only id,id]   (see cost.ts)
 */
import { fork } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { format } from 'prettier';
import {
  createFuseDefault,
  createFuseFirst,
  createFuseRetuned,
  createMiniDefault,
  createMiniFirst,
  createMiniRetuned,
  createV2,
  type Create,
} from './contenders.js';
import { FULL, fullCatalogue, here } from './corpus.js';

const LIMIT_MS = 50;
/** Give up on one query after this long. */
const TIMEOUT_MS = 15_000;
const REPEATS = 3;

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: { real: { type: 'boolean', default: false }, only: { type: 'string' } },
});

const contenders: Record<string, Create> = {
  v2: createV2,
  'mini-default': createMiniDefault,
  'mini-tuned-1': createMiniFirst,
  'mini-retuned': createMiniRetuned,
  'fuse-default': createFuseDefault,
  'fuse-tuned-1': createFuseFirst,
  'fuse-retuned': createFuseRetuned,
};

const PROTOTYPE = ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', 'length'];
const queries: Record<string, string> = {
  empty: '',
  whitespace: ' \t\n\u00a0\u3000 ',
  'one letter': 'a',
  'three letters': 'chi',
  'ordinary words': 'chicken soup with garlic and lemon',
  '20 ordinary words': 'chicken lemon garlic butter soup '.repeat(4),
  '1 MB, one word': 'a'.repeat(1 << 20),
  '1 MB, mixed letters': 'chickensoup'.repeat(95_326),
  '1 MB, spaces': ' '.repeat(1 << 20),
  '1 MB, words': 'chicken '.repeat(1 << 17),
  '5,000 different words': Array.from({ length: 5000 }, (_, i) => `w${i.toString(36)}rd`).join(' '),
  '5,000 food words': 'chicken soup lemon garlic butter '.repeat(1000),
  '1 MB, accents': 'e\u0301'.repeat(349_525),
  emoji: '🍕🍔 👩‍👩‍👧‍👦 🇮🇹 pizza🍕',
  CJK: '北京烤鸭 ラーメン 김치찌개',
  Cyrillic: 'борщ со сметаной',
  Arabic: 'كبسة الدجاج',
  Thai: 'ต้มยำกุ้ง',
  'lone surrogates': '\ud83c \udf55 chick\ud800en',
  'zero-width and controls': 'chi\u200bcken\u0000 \u202esoup',
  'regex characters': '.*+?^${}()|[]\\ (a+)+$ [z-a]',
  'Fuse operators': '^chicken | !soup \'pie$ =cake "beef',
  HTML: '<img src=x onerror=alert(1)> &amp; <script>',
  digits: '1234567890',
  ...Object.fromEntries(PROTOTYPE.map((name) => [name, name])),
};

const hostile = ['Constructor', '__proto__', 'toString', 'hasOwnProperty Pie', 'length'];
const catalogues: Record<string, { titles: string[]; ask: string[]; finds?: number }> = {
  'no titles': { titles: [], ask: ['chicken', 'chiken soup', ''] },
  'empty titles': { titles: ['', ' ', 'Meatloaf', ''], ask: ['chicken', 'meatloaf'], finds: 2 },
  'duplicate titles': {
    titles: ['Pie', 'Meatloaf', 'Meatloaf', 'Pie'],
    ask: ['meatloaf'],
    finds: 1,
  },
  'title "constructor"': { titles: ['Pie', ...hostile], ask: ['constructor'], finds: 1 },
  'title "__proto__"': { titles: ['Pie', ...hostile], ask: ['__proto__', 'proto'], finds: 2 },
  'title "toString"': { titles: ['Pie', ...hostile], ask: ['tostring'], finds: 3 },
  'title "hasOwnProperty"': { titles: ['Pie', ...hostile], ask: ['hasownproperty'], finds: 4 },
  'title "length"': { titles: ['Pie', ...hostile], ask: ['length'], finds: 5 },
  'other scripts': {
    titles: ['Борщ', '北京烤鸭', 'Meatloaf 🍖'],
    ask: ['борщ', 'meatloaf'],
    finds: 2,
  },
  'symbols only': { titles: ['!!!', '<b>&</b>', '\ud800', '(.*)+'], ask: ['meatloaf', '(.*)+'] },
  'title of 1 MB': {
    titles: ['Meatloaf', 'chicken '.repeat(1 << 17)],
    ask: ['meatloaf'],
    finds: 0,
  },
};

interface Check {
  /** Median of the repeats; null when it threw or took too long. */
  ms: number | null;
  hits: number;
  problem?: string;
}
type Task = { id: string; real: boolean; group: 'query' | 'titles'; name: string };

function check(
  create: () => ReturnType<Create>,
  ask: string[],
  count: number,
  finds?: number,
): Check {
  let hits: number[] = [];
  const times: number[] = [];
  try {
    const search = create();
    for (let i = 0; i < REPEATS; i++) {
      for (const query of ask) {
        const start = performance.now();
        ({ hits } = search(query));
        times.push(performance.now() - start);
      }
    }
  } catch (error) {
    return { ms: null, hits: 0, problem: `throws ${String(error).slice(0, 80)}` };
  }
  const ms = times.toSorted((a, b) => a - b)[Math.floor(times.length / 2)]!;
  const valid = hits.every((i) => Number.isInteger(i) && i >= 0 && i < count);
  const problem = !valid
    ? 'returns something that is not a title'
    : new Set(hits).size < hits.length
      ? 'lists a title twice'
      : finds !== undefined && hits[0] !== finds
        ? 'does not find the title first'
        : ms > LIMIT_MS
          ? `over ${LIMIT_MS} ms`
          : undefined;
  return { ms: Number(ms.toPrecision(3)), hits: hits.length, ...(problem && { problem }) };
}

function work(): void {
  let search: { key: string; run: ReturnType<Create> } | undefined;
  process.on('message', ({ id, real, group, name }: Task) => {
    if (group === 'titles') {
      const { titles, ask, finds } = catalogues[name]!;
      process.send?.(check(() => contenders[id]!(titles), ask, titles.length, finds));
      return;
    }
    if (search?.key !== id) {
      const run = contenders[id]!(fullCatalogue(real));
      // Warm up as a page in use would be.
      for (let i = 0; i < 20; i++) run(['chicken', 'chiken soup', 'lemon tart'][i % 3]!);
      search = { key: id, run };
    }
    const { run } = search;
    process.send?.(check(() => run, [queries[name]!], FULL));
  });
  process.send?.('ready');
}

async function runContender(id: string): Promise<Record<Task['group'], Record<string, Check>>> {
  const start = async () => {
    const child = fork(fileURLToPath(import.meta.url), ['worker']);
    await new Promise((resolve) => child.once('message', resolve));
    return child;
  };
  let child = await start();
  const out: Record<Task['group'], Record<string, Check>> = { query: {}, titles: {} };
  const tasks = [
    ...Object.keys(queries).map((name) => ['query', name] as const),
    ...Object.keys(catalogues).map((name) => ['titles', name] as const),
  ];
  for (const [group, name] of tasks) {
    const answer = await new Promise<Check | undefined>((resolve) => {
      const timer = setTimeout(() => resolve(undefined), TIMEOUT_MS * REPEATS);
      const done = (result?: Check): void => {
        clearTimeout(timer);
        child.removeAllListeners();
        resolve(result);
      };
      child.once('message', (result) => done(result as Check));
      child.once('exit', () => done({ ms: null, hits: 0, problem: 'crashes the process' }));
      child.send({ id, real: args.real, group, name } satisfies Task);
    });
    out[group][name] = answer ?? { ms: null, hits: 0, problem: `over ${TIMEOUT_MS / 1000} s` };
    if (!answer || answer.problem === 'crashes the process') {
      child.removeAllListeners();
      child.kill('SIGKILL');
      child = await start();
    }
  }
  child.kill();
  return out;
}

if (positionals[0] === 'worker') {
  work();
} else {
  const file = here('./robustness.json');
  type Results = Record<string, Awaited<ReturnType<typeof runContender>>>;
  const only = args.only?.split(',');
  const previous =
    only && existsSync(file)
      ? (JSON.parse(readFileSync(file, 'utf8')) as { contenders: Results }).contenders
      : {};
  const results: Results = {};
  for (const id of Object.keys(contenders)) {
    if (only && !only.includes(id)) {
      if (previous[id]) results[id] = previous[id];
      continue;
    }
    try {
      if (contenders[id]!(['Meatloaf', 'Apple Pie'])('apple').hits[0] !== 1) throw new Error('v2');
    } catch {
      console.warn(`${id} has not landed yet: skipped.`);
      continue;
    }
    const result = await runContender(id);
    results[id] = result;
    const all = [...Object.entries(result.query), ...Object.entries(result.titles)];
    const bad = all.filter(([, c]) => c.problem);
    const [slowest] = Object.entries(result.query).sort(
      ([, a], [, b]) => (b.ms ?? Infinity) - (a.ms ?? Infinity),
    );
    console.log(
      `\n${id}: ${bad.length} problems in ${all.length}; slowest: ${slowest![0]}, ${slowest![1].ms ?? slowest![1].problem} ms`,
    );
    for (const [name, c] of bad)
      console.log(`  ${name}: ${c.problem}${c.ms ? ` (${c.ms} ms)` : ''}`);
  }
  const text = JSON.stringify({
    limitMs: LIMIT_MS,
    titles: FULL,
    realTitles: args.real,
    contenders: results,
  });
  writeFileSync(file, await format(text, { parser: 'json', printWidth: 100 }));
}
