import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recipe } from '../fixtures';
import IndexTree from './IndexTree.svelte';

describe('IndexTree', () => {
  it('renders a monospace <pre> tree with a link per recipe', () => {
    render(IndexTree, {
      recipes: [
        recipe(),
        recipe({ slug: 'tom-kha-gai', path: 'dinner/quick/tom-kha-gai' }),
        recipe({ category: ['drinks'], slug: 'butter-beer', path: 'drinks/butter-beer' }),
      ],
    });
    const tree = screen.getByTestId('index-tree');
    expect(tree.tagName).toBe('PRE');
    expect(tree.textContent).toContain('.\n├── dinner\n│   └── quick\n');
    expect(tree.textContent).toContain('│       ├── meatloaf.html\n');
    expect(tree.textContent).toContain('└── drinks\n    └── butter-beer.html\n');
    const links = screen.getAllByTestId('index-link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/routes/dinner/quick/meatloaf',
      '/routes/dinner/quick/tom-kha-gai',
      '/routes/drinks/butter-beer',
    ]);
    expect(links[0]).toHaveTextContent('meatloaf.html');
  });

  it('renders folders that share a name in different categories', () => {
    render(IndexTree, {
      recipes: [
        recipe({ category: ['breakfast', 'quick'], slug: 'eggs', path: 'breakfast/quick/eggs' }),
        recipe({ category: ['dinner', 'quick'], slug: 'rice', path: 'dinner/quick/rice' }),
        recipe({ category: ['lunch', 'quick'], slug: 'wrap', path: 'lunch/quick/wrap' }),
      ],
    });
    expect(screen.getAllByTestId('index-link')).toHaveLength(3);
  });
});

describe('IndexTree with a long list', () => {
  const many = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      recipe({ category: ['dinner'], slug: `r${i}`, path: `dinner/r${i}` }),
    );
  const count = () => screen.getAllByTestId('index-link').length;

  /** Tells every active observer that the end of the list is near. */
  let scrollNearEnd: () => Promise<void>;
  function stubObserver() {
    const active = new Set<() => void>();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        private readonly fire: () => void;
        constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
          this.fire = () => callback([{ isIntersecting: true }]);
        }
        observe() {
          active.add(this.fire);
        }
        disconnect() {
          active.delete(this.fire);
        }
      },
    );
    scrollNearEnd = async () => {
      for (const fire of [...active]) fire();
      await tick();
    };
    return active;
  }
  afterEach(() => vi.unstubAllGlobals());

  it('adds lines near the end until all are shown, then stops watching', async () => {
    const active = stubObserver();
    render(IndexTree, { recipes: many(700) });
    expect(count()).toBe(299); // plus the "dinner" line
    await scrollNearEnd();
    expect(count()).toBe(599);
    expect(active.size).toBe(1);
    await scrollNearEnd();
    expect(count()).toBe(700);
    expect(active.size).toBe(0);
  });

  it('adds lines when the last link gets focus, so Tab can go on', async () => {
    stubObserver();
    render(IndexTree, { recipes: many(700) });
    const links = screen.getAllByTestId('index-link');
    links.at(-2)?.focus();
    await tick();
    expect(count()).toBe(299);
    await userEvent.tab();
    await userEvent.tab();
    expect(count()).toBe(599);
    expect(screen.getAllByTestId('index-link')[299]).toHaveFocus();
  });

  it('starts again from the top when the recipes change', async () => {
    stubObserver();
    const { rerender } = render(IndexTree, { recipes: many(700) });
    await scrollNearEnd();
    await rerender({ recipes: many(650) });
    expect(count()).toBe(299);
    await scrollNearEnd();
    expect(count()).toBe(599);
  });

  it('adds nothing to the page when the list is short', () => {
    const active = stubObserver();
    const { container } = render(IndexTree, { recipes: many(28) });
    expect(container.children).toHaveLength(1);
    expect(active.size).toBe(0);
  });

  it('shows everything where IntersectionObserver is missing', () => {
    render(IndexTree, { recipes: many(700) });
    expect(count()).toBe(700);
  });
});
