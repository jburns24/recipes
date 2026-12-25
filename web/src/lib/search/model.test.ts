import { describe, expect, it } from 'vitest';
import { recipe } from '../../fixtures';
import { buildCases } from '../../../scripts/search/cases';
import { evaluate } from '../../../scripts/search/evaluate';
import { readSnapshot } from '../../../scripts/search/files';
import model from './model.json';
import {
  createSearch,
  isSearchable,
  packWeights,
  searchRecipes,
  tokenize,
  unpackWeights,
  type SearchModel,
} from './model';

const search = createSearch(model as SearchModel);

describe('search model', () => {
  it('was trained on the committed snapshot', () => {
    expect(model.snapshot.sha256).toBe(readSnapshot().sha256);
  });

  it('gets every required query right', () => {
    const titles = readSnapshot().recipes.map((r) => r.title);
    expect(evaluate(buildCases(titles), search).failures).toEqual([]);
  });

  it('returns nothing for an empty query', () => {
    expect(search('')).toEqual({ hits: [], guess: false });
  });
});

describe('helpers', () => {
  it('round-trips packed weights', () => {
    const weights = [-1, 0, 1, 2, 2, -1, 0];
    expect([...unpackWeights(packWeights(weights), weights.length)]).toEqual(weights);
  });

  it('tokenizes titles', () => {
    expect(tokenize("Sym's Jalapeño & Sheet-Pan (AKA the Best)")).toEqual([
      'syms',
      'jalapeno',
      'sheet',
      'pan',
      'best',
    ]);
  });

  it('needs three letters', () => {
    expect(isSearchable('be')).toBe(false);
    expect(isSearchable('bee')).toBe(true);
  });

  it('drops recipes that no longer exist', () => {
    const live = recipe({ path: 'a/live' });
    const hits = () => ({ hits: [1, 0], guess: false });
    expect(searchRecipes(hits, ['a/live', 'a/gone'], [live], 'x').recipes).toEqual([live]);
  });
});
