import { test, expect } from '@playwright/test';

test.describe('Live Full-Stack Smoke E2E', () => {
  test.skip(!process.env.E2E_LIVE_API, 'Set E2E_LIVE_API=1 to run against live NestJS API');

  test('login -> dashboard -> settings -> projects -> portal', async ({ page }) => {
    const email = process.env.E2E_ADMIN_EMAIL;
    const password = process.env.E2E_ADMIN_PASSWORD;
    test.skip(!email || !password, 'Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run live smoke test');

    const pageErrors: Error[] = [];
    page.on('pageerror', (err) => pageErrors.push(err));

    await page.goto('/login', { waitUntil: 'networkidle' });
    await page.locator('input[type="email"]').fill(email!);
    await page.locator('input[type="password"]').fill(password!);
    await page.locator('button[type="submit"]').click();

    await page.waitForURL(/\/admin/);
    await expect(page.locator('h1').first()).toBeVisible();

    await page.goto('/admin/settings', { waitUntil: 'networkidle' });
    await expect(page.locator('h1').first()).toBeVisible();
    await expect(page.locator('textarea')).toBeVisible();

    await page.goto('/admin/projects', { waitUntil: 'networkidle' });
    await expect(page.locator('h1').first()).toBeVisible();

    await page.goto('/portal', { waitUntil: 'networkidle' });
    await expect(page.locator('h1').first()).toBeVisible();

    expect(pageErrors).toEqual([]);
  });
});
