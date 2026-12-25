/** Small seeded generator (mulberry32), so intervals are the same on every run. */
export function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Value at share `p` of sorted numbers, interpolating between neighbours. */
export function quantile(sorted: number[], p: number): number {
  const at = (sorted.length - 1) * p;
  const low = sorted[Math.floor(at)] ?? NaN;
  const high = sorted[Math.ceil(at)] ?? NaN;
  return low + (high - low) * (at - Math.floor(at));
}

/** 95% percentile interval of the mean difference a - b, resampling queries in pairs. */
export function pairedBootstrap(
  a: boolean[],
  b: boolean[],
  resamples = 10_000,
  seed = 20_261_225,
): { difference: number; low: number; high: number } {
  if (a.length !== b.length || !a.length) throw new Error('Needs equally long, non-empty lists');
  const n = a.length;
  const diffs = a.map((x, i) => Number(x) - Number(b[i]));
  const random = randomFrom(seed);
  const means = Array.from({ length: resamples }, () => {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += diffs[Math.floor(random() * n)] ?? 0;
    return sum / n;
  }).sort((x, y) => x - y);
  return {
    difference: diffs.reduce((s, d) => s + d, 0) / n,
    low: quantile(means, 0.025),
    high: quantile(means, 0.975),
  };
}

/** Exact two-sided McNemar test: a fair coin over the queries that only one side gets right. */
export function mcnemar(a: boolean[], b: boolean[]): { onlyA: number; onlyB: number; p: number } {
  const onlyA = a.filter((x, i) => x && !b[i]).length;
  const onlyB = b.filter((x, i) => x && !a[i]).length;
  const n = onlyA + onlyB;
  // Sum in logs: 2^-n underflows for large n.
  let logTerm = -n * Math.LN2;
  let tail = 0;
  for (let k = 0; k <= Math.min(onlyA, onlyB); k++) {
    tail += Math.exp(logTerm);
    logTerm += Math.log((n - k) / (k + 1));
  }
  return { onlyA, onlyB, p: Math.min(1, 2 * tail) };
}
