import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mcnemar, pairedBootstrap, quantile } from './stats.js';

/** `onlyA` queries only a gets right, `onlyB` only b, `both` right for both. */
const pairs = (onlyA: number, onlyB: number, both = 0): [boolean[], boolean[]] => [
  [
    ...Array<boolean>(onlyA).fill(true),
    ...Array<boolean>(onlyB).fill(false),
    ...Array<boolean>(both).fill(true),
  ],
  [
    ...Array<boolean>(onlyA).fill(false),
    ...Array<boolean>(onlyB).fill(true),
    ...Array<boolean>(both).fill(true),
  ],
];
const near = (x: number, y: number, by = 1e-9): void =>
  assert.ok(Math.abs(x - y) <= by, `${x} is not within ${by} of ${y}`);

test('McNemar matches hand-computed binomial tails', () => {
  assert.deepEqual(mcnemar(...pairs(5, 0, 7)), {
    onlyA: 5,
    onlyB: 0,
    p: mcnemar(...pairs(0, 5)).p,
  });
  near(mcnemar(...pairs(5, 0)).p, 2 / 32);
  near(mcnemar(...pairs(1, 5)).p, (2 * (1 + 6)) / 64);
  near(mcnemar(...pairs(8, 2)).p, (2 * (1 + 10 + 45)) / 1024);
  assert.equal(mcnemar(...pairs(3, 3)).p, 1);
  assert.equal(mcnemar(...pairs(0, 0, 9)).p, 1);
});

test('quantile interpolates', () => {
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(quantile([1, 2, 3], 1), 3);
});

test('bootstrap: constant differences leave no spread', () => {
  assert.deepEqual(pairedBootstrap(...pairs(4, 0)), { difference: 1, low: 1, high: 1 });
  assert.deepEqual(pairedBootstrap(...pairs(0, 0, 4)), { difference: 0, low: 0, high: 0 });
});

test('bootstrap: one win in two queries resamples to 0, 0.5 or 1', () => {
  // Binomial(2, 1/2) / 2: a quarter of the resamples sit at each end, so the interval spans both.
  assert.deepEqual(pairedBootstrap(...pairs(1, 0, 1)), { difference: 0.5, low: 0, high: 1 });
});

test('bootstrap: large samples approach the normal interval, and repeat exactly', () => {
  const [a, b] = pairs(300, 100, 600);
  const result = pairedBootstrap(a, b);
  const half = 1.96 * Math.sqrt((0.4 - 0.2 ** 2) / 1000);
  near(result.difference, 0.2);
  near(result.low, 0.2 - half, 0.003);
  near(result.high, 0.2 + half, 0.003);
  assert.deepEqual(result, pairedBootstrap(a, b));
});
