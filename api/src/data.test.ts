import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RecipeSchema } from '@recipes/shared';
import { readTags, withTags } from './seed/tags.js';
import { defaultDataDir } from './store/index.js';

const recipes = RecipeSchema.array().parse(
  JSON.parse(readFileSync(`${defaultDataDir()}/recipes.json`, 'utf8')),
);

describe('data/recipes.json', () => {
  it('contains the migrated recipes (8 templated + 11 snapshots)', () => {
    expect(recipes).toHaveLength(19);
  });
  it('has unique (category, slug) pairs', () => {
    const keys = recipes.map((r) => `${r.category.join('/')}/${r.slug}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('has the tags of data/tags.json on every recipe', async () => {
    const tags = await readTags();
    for (const r of recipes) {
      expect(r.tags?.length, r.slug).toBeGreaterThan(2);
      expect(withTags(r, tags), r.slug).toEqual(r);
    }
  });
  it('has ingredients and instructions on every recipe', () => {
    for (const r of recipes) {
      expect(r.ingredients.length, r.slug).toBeGreaterThan(0);
      expect(r.instructions.length, r.slug).toBeGreaterThan(0);
    }
  });
  it('uses image keys of the form <category path>/<slug>.<ext>', () => {
    for (const r of recipes.filter((x) => x.image)) {
      expect(r.image, r.slug).toMatch(
        new RegExp(`^${r.category.join('/')}/${r.slug}\\.(jpg|png|webp|gif)$`),
      );
    }
  });
});
