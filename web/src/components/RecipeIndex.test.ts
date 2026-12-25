import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { recipe } from '../fixtures';
import model from '../lib/search/model.json';
import RecipeIndex from './RecipeIndex.svelte';

const recipes = model.paths.map((path) => {
  const segments = path.split('/');
  const slug = segments.pop() ?? '';
  return recipe({ path, slug, category: segments, title: slug });
});
const links = () => screen.queryAllByTestId('index-link').map((a) => a.textContent);

describe('RecipeIndex', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('filters the tree while typing and restores it when cleared', async () => {
    render(RecipeIndex, { recipes });
    expect(links()).toHaveLength(recipes.length);
    const input = screen.getByTestId('search-input');
    await userEvent.type(input, 'meatloaf');
    expect(links()).toEqual(['meatloaf.html']);
    expect(screen.getByTestId('index-tree').textContent).toContain('└── dinner\n    └── quick\n');
    await userEvent.clear(input);
    expect(links()).toHaveLength(recipes.length);
  });

  it('leaves the tree alone below three letters', async () => {
    render(RecipeIndex, { recipes });
    await userEvent.type(screen.getByTestId('search-input'), 'me');
    expect(links()).toHaveLength(recipes.length);
  });

  it('says so when nothing matches', async () => {
    render(RecipeIndex, { recipes });
    await userEvent.type(screen.getByTestId('search-input'), 'zzzzzz');
    expect(screen.getByTestId('search-status')).toHaveTextContent('No recipes match “zzzzzz”');
    expect(screen.queryByTestId('index-tree')).toBeNull();
  });

  it('opens the best match on Enter', async () => {
    render(RecipeIndex, { recipes });
    await userEvent.type(screen.getByTestId('search-input'), 'meatloaf{Enter}');
    expect(window.location.pathname).toBe('/routes/dinner/quick/meatloaf');
  });
});
