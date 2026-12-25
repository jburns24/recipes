import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acceptableIn, longEnough, words } from './text.js';

test('words: accents, apostrophes, punctuation and digits', () => {
  assert.deepEqual(words("Mom's Crème-Brûlée (No. 7)"), ['moms', 'creme', 'brulee', 'no', '7']);
  assert.deepEqual(words(' \ud800 !? '), []);
});

test('the three-letter minimum ignores spaces and punctuation', () => {
  assert.equal(longEnough('p i'), false);
  assert.equal(longEnough('p-i-e'), true);
});

test('a title is acceptable when every intent word starts one of its words', () => {
  const acceptable = acceptableIn(['Chicken Pot Pie', 'Chicken Soup', 'Potato Soup']);
  assert.deepEqual([...acceptable(['chick'])], [0, 1]);
  assert.deepEqual([...acceptable(['soup', 'pot'])], [2]);
  assert.deepEqual([...acceptable(['chicken', 'pie'])], [0]);
  assert.deepEqual([...acceptable(['otato'])], []);
  assert.deepEqual([...acceptable([])], []);
});
