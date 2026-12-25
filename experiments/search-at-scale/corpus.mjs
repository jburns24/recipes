/**
 * Fetch about 13,000 real recipe titles for scale tests and split them in half: train.json for
 * building the model, test.json for scoring only. The titles were scraped from Epicurious and carry
 * no licence, so they stay in .corpus/ (gitignored) and must never be committed or shipped.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const REPO = 'https://github.com/josephrmartinez/recipe-dataset';
const COMMIT = 'c5a1e8dab69d46841d914be1f20cca6fbe4b6260';
const TITLES = 13305;
const dir = fileURLToPath(new URL('./.corpus/', import.meta.url));
const git = (...args) => execFileSync('git', ['-C', `${dir}repo`, ...args], { stdio: 'inherit' });

/** Rows of a CSV with quoted fields that may hold commas, quotes and line breaks. */
function parseCsv(text) {
  const rows = [[]];
  for (const [, quoted, plain, end] of text.matchAll(
    /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/g,
  )) {
    rows.at(-1).push(quoted?.replaceAll('""', '"') ?? plain);
    if (end !== ',') rows.push([]);
  }
  return rows;
}

if (!existsSync(`${dir}repo/13k-recipes.csv`)) {
  mkdirSync(`${dir}repo`, { recursive: true });
  git('init', '-q');
  git('fetch', '-q', '--depth', '1', REPO, COMMIT);
  git('checkout', '-q', 'FETCH_HEAD');
}
const [header, ...rows] = parseCsv(readFileSync(`${dir}repo/13k-recipes.csv`, 'utf8'));
const column = header.indexOf('Title');
const titles = [...new Set(rows.map((r) => r[column]?.trim()).filter(Boolean))].sort();
if (titles.length !== TITLES) throw new Error(`Expected ${TITLES} titles, got ${titles.length}`);

const inTest = (title) => createHash('sha256').update(title).digest()[0] % 2 === 1;
for (const [name, part] of [
  ['train', titles.filter((t) => !inTest(t))],
  ['test', titles.filter(inTest)],
]) {
  writeFileSync(`${dir}${name}.json`, JSON.stringify(part));
  console.log(`${name}.json: ${part.length} titles`);
}
