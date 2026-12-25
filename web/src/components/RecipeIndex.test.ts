import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { recipe } from '../fixtures';
import RecipeIndex from './RecipeIndex.svelte';

const recipes = [
  ['breakfast', 'chocolate-chip-scones', 'Chocolate Chip Scones'],
  ['crafts', 'play-dough', 'Play Dough'],
  ['dinner/quick', 'chicken-and-broccoli', 'Chicken and Broccoli with Dill Sauce'],
  ['dinner/quick', 'meatloaf', "Sym's Meatloaf"],
].map(([category = '', slug = '', title = '']) =>
  recipe({ path: `${category}/${slug}`, slug, category: category.split('/'), title }),
);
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

  it('filters down to folders that share a name in different categories', async () => {
    // Only the filtered tree puts both "quick" folders last in their category.
    const pies = [
      ['dinner/quick', 'beef-pie', 'Beef Pie'],
      ['dinner/slow', 'stew', 'Stew'],
      ['lunch/quick', 'ham-pie', 'Ham Pie'],
      ['snacks', 'nut-pie', 'Nut Pie'],
    ].map(([category = '', slug = '', title = '']) =>
      recipe({ path: `${category}/${slug}`, slug, category: category.split('/'), title }),
    );
    render(RecipeIndex, { recipes: pies });
    await userEvent.type(screen.getByTestId('search-input'), 'pie');
    expect(links()).toEqual(['beef-pie.html', 'ham-pie.html', 'nut-pie.html']);
  });

  it('finds recipes by tag, and by folder when they have no tags', async () => {
    const tagged = recipe({ path: 'dinner/tom-kha', slug: 'tom-kha', title: 'Tom Kha Gai' });
    render(RecipeIndex, { recipes: [...recipes, { ...tagged, tags: ['thai', 'soup'] }] });
    const input = screen.getByTestId('search-input');
    await userEvent.type(input, 'soups');
    expect(links()).toEqual(['tom-kha.html']);
    await userEvent.clear(input);
    await userEvent.type(input, 'crafts');
    expect(links()).toEqual(['play-dough.html']);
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

  it('finds a recipe added after the page loaded', async () => {
    const { rerender } = render(RecipeIndex, { recipes });
    const input = screen.getByTestId('search-input');
    await userEvent.type(input, 'zucchini');
    expect(links()).toEqual([]);
    const added = recipe({ path: 'sides/zucchini', slug: 'zucchini', title: 'Fried Zucchini' });
    await rerender({ recipes: [...recipes, added] });
    expect(screen.getByTestId('search-best')).toHaveTextContent('Fried Zucchini');
  });

  it('opens the best match on Enter', async () => {
    render(RecipeIndex, { recipes });
    await userEvent.type(screen.getByTestId('search-input'), 'meatloaf{Enter}');
    expect(window.location.pathname).toBe('/routes/dinner/quick/meatloaf');
  });
});
