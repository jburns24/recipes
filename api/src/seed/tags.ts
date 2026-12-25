import { promises as fs } from 'node:fs';
import path from 'node:path';
import { RecipeSchema, categoryToPath, type Recipe } from '@recipes/shared';
import { z } from 'zod';
import { defaultDataDir } from '../store/index.js';

const TagsFileSchema = z.record(z.string(), RecipeSchema.shape.tags.unwrap());
export type TagsFile = z.infer<typeof TagsFileSchema>;

/** data/tags.json: tags chosen by reading each recipe, by "category/path/slug". */
export async function readTags(): Promise<TagsFile> {
  const file = path.join(defaultDataDir(), 'tags.json');
  return TagsFileSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')));
}

export function withTags(recipe: Recipe, all: TagsFile): Recipe {
  const tags = all[`${categoryToPath(recipe.category)}/${recipe.slug}`];
  return tags ? { ...recipe, tags } : recipe;
}
