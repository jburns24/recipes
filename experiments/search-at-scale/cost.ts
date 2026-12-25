/**
 * What each contender costs: bytes added to the page and, in Chromium, index build, time per query
 * and memory for 28 to 100,000 titles. Writes cost.json.
 *
 * Usage: tsx cost.ts [--real] [--only id,id]
 *   --real  13,305 real titles; without it, recombined training titles stand in for the test half
 *   --only  measure these and keep the other rows of cost.json
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, cpus } from 'node:os';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { format } from 'prettier';
import { quantile, randomFrom } from '../search-vs-library/stats.js';
import type { Search } from './contenders.js';
import { FULL, fullCatalogue, grow, here, readHalf, sample, site, siteTitles } from './corpus.js';
import { makeQueries } from './dev.js';
import { longEnough } from './text.js';

const { values: args } = parseArgs({
  options: { real: { type: 'boolean', default: false }, only: { type: 'string' } },
});

/** What the page imports for each contender. */
const V2 = `export { createSearch as create, isSearchable } from '../../web/src/lib/search/model.ts';`;
const from = (name: string): string => `export { ${name} as create } from './contenders.ts';`;
const ENTRIES: Record<string, string> = {
  v1: from('createV1'),
  v2: V2,
  'mini-default': from('createMiniDefault'),
  'mini-tuned-1': from('createMiniFirst'),
  'mini-retuned': from('createMiniRetuned'),
  'fuse-default': from('createFuseDefault'),
  'fuse-tuned-1': from('createFuseFirst'),
  'fuse-retuned': from('createFuseRetuned'),
};
const EMPTY = `export const create = () => () => ({ hits: [], guess: false });`;

/** Time to spend on one contender's queries at one size. Slow ones get fewer rounds and queries. */
const BUDGET_MS = 10_000;
const MAX_ROUNDS = 200;
const MIN_ROUNDS = 3;
const MIN_QUERIES = 60;
const freshPages = (titles: number): number => (titles > 50_000 ? 3 : titles > 5000 ? 7 : 15);

async function bundle(contents: string): Promise<string> {
  const { outputFiles } = await build({
    stdin: { contents, resolveDir: here('.'), loader: 'ts' },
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
const size = (code: string) => ({
  raw: Buffer.byteLength(code),
  gzip: gzipSync(code, { level: 9 }).length,
});

/** Real, misspelled and absent queries, typed letter by letter from the third letter on. */
function typing(titles: string[]): string[] {
  const inside = new Set(titles);
  const others = readHalf('train').filter((t) => !inside.has(t));
  const queries = makeQueries(titles, others.length ? others : titles, 5, 7);
  return queries.flatMap(({ query }) =>
    Array.from({ length: query.length }, (_, i) => query.slice(0, i + 1)).filter(longEnough),
  );
}

/** The parts of Playwright used here; it is preinstalled, not a dependency of this folder. */
interface Page {
  goto(url: string): Promise<unknown>;
  evaluate<A, R>(run: (arg: A) => R | Promise<R>, arg: A): Promise<R>;
}
interface Session {
  send(method: 'HeapProfiler.collectGarbage'): Promise<unknown>;
  send(method: 'Runtime.getHeapUsage'): Promise<{ usedSize: number; backingStorageSize?: number }>;
}
interface Route {
  fulfill(response: { headers: Record<string, string>; body: string }): Promise<void>;
}
interface Context {
  route(url: string, handler: (route: Route) => Promise<void>): Promise<void>;
  newPage(): Promise<Page>;
  newCDPSession(page: Page): Promise<Session>;
  close(): Promise<void>;
}
interface Browser {
  version(): string;
  close(): Promise<void>;
  newContext(): Promise<Context>;
}
const { chromium } = createRequire(import.meta.url)('playwright') as {
  chromium: { launch(): Promise<Browser> };
};

/** Runs inside the page, where these are kept between calls. */
interface PageState {
  titles: string[] | typeof site;
  create: (titles: PageState['titles']) => Search;
  search: Search;
}

/** A new page. The headers isolate it, which sharpens performance.now() from 100 to 5 us. */
async function withPage<T>(
  browser: Browser,
  input: { code: string; titles: PageState['titles'] },
  use: (page: Page, session: Session) => Promise<T>,
): Promise<T> {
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
    await page.evaluate(async ({ code, titles }) => {
      if (!crossOriginIsolated) throw new Error('The page clock is not sharp enough');
      const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      const { create } = (await import(url)) as Pick<PageState, 'create'>;
      Object.assign(globalThis, { titles, create });
    }, input);
    return await use(page, await context.newCDPSession(page));
  } finally {
    await context.close();
  }
}

const buildIndex = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const state = globalThis as unknown as PageState;
    const start = performance.now();
    state.search = state.create(state.titles);
    return performance.now() - start;
  }, null);

/** Bytes held by the page after garbage collection, typed arrays included. */
async function heap(session: Session): Promise<number> {
  await session.send('HeapProfiler.collectGarbage');
  await session.send('HeapProfiler.collectGarbage');
  const { usedSize, backingStorageSize = 0 } = await session.send('Runtime.getHeapUsage');
  return usedSize + backingStorageSize;
}

/**
 * Mean ms per query. Every round walks through all queries, because Fuse keeps the last query's work
 * and would otherwise be timed on its cache.
 */
const timeQueries = (page: Page, queries: string[], rounds: number): Promise<number[]> =>
  page.evaluate(
    ({ queries, rounds }) => {
      const { search } = globalThis as unknown as PageState;
      const total = queries.map(() => 0);
      for (let round = 0; round < rounds; round++) {
        queries.forEach((query, i) => {
          const start = performance.now();
          search(query);
          total[i]! += performance.now() - start;
        });
      }
      return total.map((ms) => ms / rounds);
    },
    { queries, rounds },
  );

const spread = (values: number[]) => {
  const sorted = values.toSorted((a, b) => a - b);
  return { median: quantile(sorted, 0.5), p95: quantile(sorted, 0.95), max: sorted.at(-1)! };
};
const thin = <T>(list: T[], count: number): T[] =>
  list.length <= count
    ? list
    : Array.from({ length: count }, (_, i) => list[Math.floor((i * list.length) / count)]!);
const round = (x: number): number => Number(x.toPrecision(4));

async function measure(browser: Browser, code: string, titles: string[], isV1: boolean) {
  const stream = typing(titles);
  const input = { code, titles: isV1 ? site : titles };
  const builds: number[] = [];
  for (let i = 1; i < freshPages(titles.length); i++) {
    builds.push(await withPage(browser, input, buildIndex));
  }
  return withPage(browser, input, async (page, session) => {
    const before = await heap(session);
    builds.push(await buildIndex(page));
    const indexBytes = (await heap(session)) - before;

    // One quick pass to warm up and to see how much the budget allows.
    const probe = thin(stream, MIN_QUERIES);
    const guess = spread(await timeQueries(page, probe, 1)).median;
    const affordable = BUDGET_MS / Math.max(guess, 0.001) / MIN_ROUNDS;
    const queries = thin(stream, Math.max(MIN_QUERIES, Math.floor(affordable)));
    const [first] = [await timeQueries(page, queries, 1)];
    const lap = first.reduce((a, b) => a + b, 0);
    const rounds = Math.round(Math.min(MAX_ROUNDS, Math.max(MIN_ROUNDS, BUDGET_MS / lap)));
    const times = spread(await timeQueries(page, queries, rounds));
    const created = spread(builds);
    return {
      buildMs: { median: round(created.median), max: round(created.max) },
      queryMs: { median: round(times.median), p95: round(times.p95), max: round(times.max) },
      heapBytes: { index: indexBytes, afterQueries: (await heap(session)) - before },
      queries: queries.length,
      rounds,
    };
  });
}

const full = fullCatalogue(args.real);
const catalogues: Record<string, string[]> = {
  28: siteTitles,
  1000: sample(readHalf('train'), 1000, randomFrom(2)),
  [FULL]: full,
  100000: grow(full, 100_000),
};

interface Row {
  bytes: { raw: number; gzip: number };
  sizes: Record<string, Awaited<ReturnType<typeof measure>>>;
}
const file = here('./cost.json');
const only = args.only?.split(',');
const previous =
  only && existsSync(file)
    ? (JSON.parse(readFileSync(file, 'utf8')) as { contenders: Record<string, Row> }).contenders
    : {};
const zero = size(await bundle(EMPTY));
const browser = await chromium.launch();
const contenders: Record<string, Row> = {};
for (const [id, entry] of Object.entries(ENTRIES)) {
  if (only && !only.includes(id)) {
    if (previous[id]) contenders[id] = previous[id];
    continue;
  }
  try {
    const code = await bundle(entry);
    const { raw, gzip } = size(code);
    const row: Row = { bytes: { raw: raw - zero.raw, gzip: gzip - zero.gzip }, sizes: {} };
    for (const [name, titles] of Object.entries(catalogues)) {
      if (id === 'v1' && name !== '28') continue;
      const m = await measure(browser, code, titles, id === 'v1');
      row.sizes[name] = m;
      console.log(
        `${id.padEnd(13)}${String(row.bytes.gzip).padStart(6)} B gzip ${name.padStart(7)} titles: build ${m.buildMs.median} ms, query ${m.queryMs.median} / p95 ${m.queryMs.p95} ms, index ${(m.heapBytes.index / 1e6).toFixed(2)} MB (${m.queries} queries x ${m.rounds})`,
      );
    }
    contenders[id] = row;
  } catch (error) {
    if (id !== 'v2') throw error;
    console.warn('v2 has not landed in web/ yet: skipped.');
  }
}
const result = {
  machine: {
    cores: availableParallelism(),
    cpu: cpus()[0]?.model ?? 'unknown',
    chromium: browser.version(),
  },
  method: {
    note: 'Bytes are on top of an empty module. Query times are per keystroke of queries typed letter by letter, and each is a mean over the rounds. Heap is after garbage collection, typed arrays included, titles excluded.',
    titlesAt13305: args.real ? 'real' : 'training titles plus recombined ones',
  },
  contenders,
};
await browser.close();
writeFileSync(file, await format(JSON.stringify(result), { parser: 'json', printWidth: 100 }));
