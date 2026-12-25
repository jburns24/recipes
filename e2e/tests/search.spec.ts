import { expect, test } from '@playwright/test';

test('search filters the tree and opens the best match', async ({ page }) => {
  await page.goto('/');
  const links = page.getByTestId('index-link');
  await expect(links.first()).toBeVisible();
  const all = await links.count();

  await page.getByTestId('search-input').fill('chic');
  await expect(page.getByTestId('search-best')).toHaveText('Chicken and Broccoli with Dill Sauce');
  await expect(links).toHaveCount(4); // three by title, Tom Kha Gai by tag

  await page.getByTestId('search-input').fill('thai soups');
  await expect(links).toHaveText(['tom-kha-gai.html']);

  await page.getByTestId('search-input').fill('');
  await expect(links).toHaveCount(all);

  await page.getByTestId('search-input').fill('meatloaf');
  await expect(links).toHaveCount(1);
  await page.getByTestId('search-input').press('Enter');
  await expect(page).toHaveURL(/\/routes\/dinner\/quick\/meatloaf$/);
});
