import { expect, test } from '@playwright/test';
import { LINKS, sections } from '../../src/content/site';

test('header and hero link to the live demo', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Site' }).getByRole('link', { name: sections.header.demo })).toHaveAttribute('href', LINKS.demo);
  await expect(page.locator('#hero').getByRole('link', { name: sections.hero.demo })).toHaveAttribute('href', LINKS.demo);
});

test('on a phone the header keeps the brand whole and the hero links to the demo', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Site' }).getByRole('link', { name: sections.header.demo })).toBeHidden();
  await expect(page.locator('#hero').getByRole('link', { name: sections.hero.demo })).toBeVisible();
  const brand = page.locator('header').getByText(sections.brand, { exact: true });
  expect(await brand.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('the demo opens the start profile without calling an API', async ({ page }) => {
  const api: string[] = [];
  const errors: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname.startsWith('/api/')) api.push(r.url());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(LINKS.demo);
  await expect(page.getByRole('complementary', { name: 'Demo' })).toContainText('Demo with invented data');
  await expect(page).toHaveURL(/\/demo\/profiles\/[a-z0-9-]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  expect(api).toEqual([]);
  expect(errors).toEqual([]);
});

test('/demo without the trailing slash opens the demo too', async ({ page }) => {
  await page.goto('/demo');
  await expect(page.getByRole('complementary', { name: 'Demo' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
});

// Deep links need the vercel.json rewrite, which `astro preview` does not apply.
test('a deep link into the demo loads on refresh', async ({ page }) => {
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, 'needs a Vercel deployment (PLAYWRIGHT_BASE_URL)');
  await page.goto(`${LINKS.demo}profiles/frontend-platform/jobs`);
  await expect(page.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible();
});
