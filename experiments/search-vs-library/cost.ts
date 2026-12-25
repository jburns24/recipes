/**
 * What each contender costs: bytes added to the page, set-up time and latency per query in Chromium,
 * and one retraining of the model. Writes cost.json. Never touches the committed model.
 */
import { execFile } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { format } from 'prettier';
import { isSearchable } from '../../web/src/lib/search/model.js';
import type { Create } from './contenders.js';
import { here, homeCases, recipes, type Recipe } from './data.js';
import { quantile } from './stats.js';

const QUERIES_PER_KIND = 60;
/** The page clock ticks every 5 us, so a query's time is the mean over this many separate runs. */
const ROUNDS = 400;
const WARM_UP_ROUNDS = 40;
const FRESH_PAGES = 40;

const ENTRIES: Record<string, string> = {
  empty: `export const create = () => () => ({ hits: [], guess: false });`,
  model: `export { createModel as create } from './contenders.ts';`,
  prefix: `export { createPrefix as create } from './contenders.ts';`,
  'fuse-default': `export { createFuseDefault as create } from './contenders.ts';`,
  'fuse-tuned': `export { createFuseTuned as create } from './contenders.ts';`,
  'mini-default': `export { createMiniDefault as create } from './contenders.ts';`,
  'mini-tuned': `export { createMiniTuned as create } from './contenders.ts';`,
};

async function bundle(contents: string, alias: Record<string, string> = {}): Promise<string> {
  const { outputFiles } = await build({
    stdin: { contents, resolveDir: here('.'), loader: 'ts' },
    alias,
    bundle: true,
    minify: true,
    treeShaking: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    legalComments: 'none',
    write: false,
  });
  return outputFiles[0]!.text;
}

/** The first queries of every tuning kind, spread evenly over the kind. */
function sampleQueries(): string[] {
  return [...Map.groupBy(homeCases, (c) => c.kind).values()].flatMap((all) => {
    const cases = all.filter((c) => isSearchable(c.query));
    const step = Math.max(1, cases.length / QUERIES_PER_KIND);
    return Array.from(
      { length: Math.min(cases.length, QUERIES_PER_KIND) },
      (_, i) => cases[Math.floor(i * step)]!.query,
    );
  });
}

const spread = (values: number[]): { median: number; p95: number } => {
  const sorted = [...values].sort((a, b) => a - b);
  return { median: quantile(sorted, 0.5), p95: quantile(sorted, 0.95) };
};

/** The parts of Playwright used here; it is preinstalled, not a dependency of this folder. */
interface Page {
  goto(url: string): Promise<unknown>;
  evaluate<A, R>(run: (arg: A) => R | Promise<R>, arg: A): Promise<R>;
}
interface Route {
  fulfill(response: { headers: Record<string, string>; body: string }): Promise<void>;
}
interface Browser {
  version(): string;
  close(): Promise<void>;
  newContext(): Promise<{
    route(url: string, handler: (route: Route) => Promise<void>): Promise<void>;
    newPage(): Promise<Page>;
    close(): Promise<void>;
  }>;
}
const { chromium } = createRequire(import.meta.url)('playwright') as {
  chromium: { launch(): Promise<Browser> };
};

/** A new page. The headers isolate it, which sharpens performance.now() from 100 to 5 us. */
async function withPage<T>(browser: Browser, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext();
  await context.route('**/*', (route) =>
    route.fulfill({
      headers: {
        'content-type': 'text/html',
        'cross-origin-opener-policy': 'same-origin',
        'cross-origin-embedder-policy': 'require-corp',
      },
      body: '<!doctype html><title>cost</title>',
    }),
  );
  const page = await context.newPage();
  await page.goto('http://localhost/');
  try {
    return await use(page);
  } finally {
    await context.close();
  }
}

interface PageInput {
  code: string;
  recipes: Recipe[];
  queries: string[];
  rounds: number;
  warmUp: number;
}

const setUp = (page: Page, input: PageInput) =>
  page.evaluate(async ({ code, recipes: list, queries }) => {
    if (!crossOriginIsolated) throw new Error('The page clock is not sharp enough');
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const start = performance.now();
    const { create } = (await import(url)) as { create: Create };
    const loaded = performance.now();
    const search = create(list);
    const ready = performance.now();
    search(queries[0]!);
    return { load: loaded - start, create: ready - loaded, first: performance.now() - ready };
  }, input);

/**
 * Mean time per query in us. Every round walks through all queries, because Fuse keeps the last
 * query's work and would otherwise be timed on its cache.
 */
const latency = (page: Page, input: PageInput) =>
  page.evaluate(async ({ code, recipes: list, queries, rounds, warmUp }) => {
    if (!crossOriginIsolated) throw new Error('The page clock is not sharp enough');
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const { create } = (await import(url)) as { create: Create };
    const search = create(list);
    const total = new Float64Array(queries.length);
    let shown = 0;
    for (let round = -warmUp; round < rounds; round++) {
      for (let i = 0; i < queries.length; i++) {
        const query = queries[i]!;
        const start = performance.now();
        const result = search(query);
        const time = performance.now() - start;
        shown += result.hits.length;
        if (round >= 0) total[i]! += time;
      }
    }
    // Cross-check with one clock reading around everything.
    const start = performance.now();
    for (let round = 0; round < rounds; round++) {
      for (const query of queries) shown += search(query).hits.length;
    }
    const block = ((performance.now() - start) * 1000) / (rounds * queries.length);
    return { perQuery: [...total].map((ms) => (ms * 1000) / rounds), block, shown };
  }, input);

/** One full run of the shipped trainer on a copy, so the committed model.json stays as it is. */
async function retrain() {
  const root = here('../..');
  const copy = mkdtempSync(join(tmpdir(), 'search-retrain-'));
  try {
    writeFileSync(join(copy, 'package.json'), '{ "type": "module" }');
    symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'));
    for (const dir of ['web/scripts/search', 'web/src/lib/search']) {
      cpSync(join(root, dir), join(copy, dir), { recursive: true });
    }
    const start = performance.now();
    await promisify(execFile)(
      process.execPath,
      ['--import', import.meta.resolve('tsx'), join(copy, 'web/scripts/search/train.ts')],
      { cwd: copy, maxBuffer: 1 << 26 },
    );
    const seconds = (performance.now() - start) / 1000;
    const read = (dir: string): string =>
      JSON.stringify(JSON.parse(readFileSync(join(dir, 'web/src/lib/search/model.json'), 'utf8')));
    return { seconds, sameModelAsCommitted: read(copy) === read(root) };
  } finally {
    rmSync(copy, { recursive: true });
  }
}

const queries = sampleQueries();
const browser = await chromium.launch();
const contenders: Record<string, object> = {};
const table: Record<string, Record<string, number>> = {};
const empty = await bundle(ENTRIES.empty!);
const size = (code: string) => ({
  raw: Buffer.byteLength(code),
  gzip: gzipSync(code, { level: 9 }).length,
});
const zero = size(empty);
const round = (x: number, digits = 2): number => Number(x.toFixed(digits));

for (const [id, entry] of Object.entries(ENTRIES)) {
  const code = await bundle(entry);
  const bytes = size(code);
  const input = { code, recipes, queries, rounds: ROUNDS, warmUp: WARM_UP_ROUNDS };
  const cold: Awaited<ReturnType<typeof setUp>>[] = [];
  for (let i = 0; i < FRESH_PAGES; i++) cold.push(await withPage(browser, (p) => setUp(p, input)));
  const { perQuery, block } = await withPage(browser, (p) => latency(p, input));
  const added = { raw: bytes.raw - zero.raw, gzip: bytes.gzip - zero.gzip };
  const ms = {
    load: spread(cold.map((c) => c.load)),
    create: spread(cold.map((c) => c.create)),
    firstQuery: spread(cold.map((c) => c.first)),
  };
  const us = spread(perQuery);
  contenders[id] = {
    bytes,
    addedBytes: added,
    setUpMs: ms,
    queryUs: { ...us, blockMean: block },
  };
  table[id] = {
    'added raw B': added.raw,
    'added gzip B': added.gzip,
    'load ms': round(ms.load.median),
    'create ms': round(ms.create.median, 3),
    'create p95': round(ms.create.p95, 3),
    'query us': round(us.median, 1),
    'query p95': round(us.p95, 1),
    'block mean us': round(block, 1),
  };
}
// Not a contender: Fuse's smaller build gives the default contender the same answers.
const basic = size(await bundle(ENTRIES['fuse-default']!, { 'fuse.js': 'fuse.js/basic' }));
const fuseBasic = { raw: basic.raw - zero.raw, gzip: basic.gzip - zero.gzip };
const version = browser.version();
await browser.close();

console.log(`Bytes are minified, on top of the empty entry (${zero.raw} raw, ${zero.gzip} gzip).`);
console.table(table);
console.log(
  `fuse-default on fuse.js/basic would add ${fuseBasic.raw} raw, ${fuseBasic.gzip} gzip.`,
);
const machine = { cores: availableParallelism(), cpu: cpus()[0]?.model ?? 'unknown' };
console.log(`Retraining once on ${machine.cores} cores (${machine.cpu})...`);
const training = await retrain();
console.log(
  `  ${training.seconds.toFixed(1)} s; same model as committed: ${training.sameModelAsCommitted}`,
);

const result = {
  machine: { ...machine, node: process.version, chromium: version },
  method: { queries: queries.length, rounds: ROUNDS, freshPages: FRESH_PAGES },
  emptyEntryBytes: zero,
  contenders,
  extraFuseDefaultOnBasicBuild: fuseBasic,
  retraining: training,
};
writeFileSync(
  here('./cost.json'),
  await format(JSON.stringify(result), { parser: 'json', printWidth: 100 }),
);
