/**
 * Send one photo to the real upload model and print the recipe that comes back. Saves nothing.
 * Reads ANTHROPIC_API_KEY from .env or the environment (see `task extract:try`).
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { categoryToPath } from '@recipes/shared';
import { AnthropicExtractor, ExtractedRecipeSchema } from '../src/extract/extractor.js';
import { sniffImageType } from '../src/extract/image.js';
import { FileStore } from '../src/store/index.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
if (existsSync(`${root}.env`)) process.loadEnvFile(`${root}.env`);
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) throw new Error('Set ANTHROPIC_API_KEY in .env first');

const file = resolve(root, process.argv[2] ?? '.github/prompts/examples/mediterranean-salad.jpg');
const image = new Uint8Array(await readFile(file));
const mediaType = sniffImageType(image);
if (!mediaType) throw new Error(`${file} is not a jpeg, png, webp or gif`);

const recipes = await new FileStore(`${root}data`).list();
const started = Date.now();
const recipe = ExtractedRecipeSchema.parse(
  await AnthropicExtractor.fromApiKey(apiKey).extract({
    image,
    mediaType,
    filename: basename(file),
    existingCategories: [...new Set(recipes.map((r) => categoryToPath(r.category)))],
    existingTags: [...new Set(recipes.flatMap((r) => r.tags ?? []))],
  }),
);
console.log(JSON.stringify(recipe, null, 2));
console.log(
  `\nOK in ${((Date.now() - started) / 1000).toFixed(1)}s. Tags: ${recipe.tags?.join(', ')}`,
);
