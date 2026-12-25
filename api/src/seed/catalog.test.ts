import { describe, expect, it } from 'vitest';
import { soup, tea } from '../store/fixtures.js';
import { findPending, markDone, recipePath, type CatalogState } from './catalog.js';

const empty: CatalogState = { lastCompletedAt: null, recipes: {} };
const live = [
  { ...soup, tags: ['soup'] },
  { ...tea, tags: ['drink'] },
];
const [soupPath, teaPath] = live.map(recipePath) as [string, string];
const tags = { [soupPath]: ['soup'], [teaPath]: ['drink'] };
const T1 = '2026-01-01T00:00:00.000Z';
const T2 = '2026-01-02T00:00:00.000Z';
const done = markDone(live, tags, empty, [soupPath, teaPath], T1);

describe('catalog state', () => {
  it('lets the next agent pick up a half-finished pass', () => {
    const half = markDone(live, tags, empty, [soupPath], T1);
    expect(half.lastCompletedAt).toBeNull();
    expect(findPending(live, tags, half)).toEqual([{ path: teaPath, reason: 'new' }]);
    const all = markDone(live, tags, half, [teaPath], T2);
    expect(all.lastCompletedAt).toBe(T2);
    expect(all.recipes[soupPath]?.reviewedAt).toBe(T1);
    expect(findPending(live, tags, all)).toEqual([]);
  });

  it('notices edited, retagged and removed recipes, but not a new picture', () => {
    const [s, t] = live as [(typeof live)[0], (typeof live)[0]];
    const pending = (recipes: typeof live) => findPending(recipes, tags, done);
    expect(pending([{ ...s, title: 'Stew' }, t])).toEqual([{ path: soupPath, reason: 'edited' }]);
    expect(pending([{ ...s, tags: ['x'] }, t])).toEqual([
      { path: soupPath, reason: 'tags differ' },
    ]);
    expect(pending([s])).toEqual([{ path: teaPath, reason: 'gone' }]);
    expect(pending([{ ...s, image: 'new.jpg' }, t])).toEqual([]);
  });

  it('refuses to mark a recipe whose tags are missing or not in production', () => {
    expect(() => markDone(live, {}, empty, [soupPath], T1)).toThrow('no tags');
    expect(() => markDone(live, { [soupPath]: ['x'] }, empty, [soupPath], T1)).toThrow(
      'other tags',
    );
    expect(() => markDone(live, tags, empty, ['a/typo'], T1)).toThrow('Unknown recipe');
  });

  it('forgets a removed recipe once its tags are gone too', () => {
    const left = live.slice(0, 1);
    expect(() => markDone(left, tags, done, [teaPath], T2)).toThrow('not in production');
    const next = markDone(left, { [soupPath]: ['soup'] }, done, [teaPath], T2);
    expect(Object.keys(next.recipes)).toEqual([soupPath]);
    expect(next.lastCompletedAt).toBe(T2);
  });
});
