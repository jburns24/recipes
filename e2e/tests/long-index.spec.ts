import { expect, test } from '@playwright/test';

// Made-up recipes: 2,000 in 20 categories that all have the same two subfolders.
const recipes = Array.from({ length: 2000 }, (_, i) => {
  const n = String(i).padStart(4, '0');
  const category = [`category-${n.slice(0, 2)}`, i % 100 < 50 ? 'quick' : 'slow'];
  const title = i % 100 === 7 ? `Pickle ${n}` : `Dish ${n}`;
  const slug = title.toLowerCase().replace(' ', '-');
  return {
    slug,
    category,
    title,
    ingredients: [],
    instructions: [],
    path: `${category.join('/')}/${slug}`,
  };
});

test.beforeEach(async ({ page }) => {
  await page.route('**/api/recipes', (route) => route.fulfill({ json: recipes }));
  await page.goto('/');
  await expect(page.getByTestId('index-link').first()).toBeVisible();
});

test('a long index is added in parts and reaches the last recipe by scrolling', async ({
  page,
}) => {
  const links = page.getByTestId('index-link');
  expect(await links.count()).toBeLessThan(700);
  await expect(async () => {
    await page.keyboard.press('End');
    await expect(links).toHaveCount(recipes.length, { timeout: 100 });
  }).toPass();
  await page.keyboard.press('End');
  await expect(links.last()).toBeInViewport();
});

test('Tab keeps going past the lines that were there at first', async ({ page }) => {
  const links = page.getByTestId('index-link');
  const start = await links.count();
  await links.nth(start - 2).focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
  await expect(links.nth(start + 3)).toBeFocused();
});

test('filtering from far down the list shows the matches', async ({ page }) => {
  const links = page.getByTestId('index-link');
  const search = page.getByTestId('search-input');
  await search.focus();
  await page.mouse.wheel(0, 6000);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(5000);
  await page.keyboard.type('pickle');
  await expect(links).toHaveCount(20);
  await expect(search).toBeInViewport();
  await expect(links.first()).toBeInViewport();
});
