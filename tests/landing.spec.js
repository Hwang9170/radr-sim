// The landing page shows the live scenario and the maintenance-system section.
import { test, expect } from '@playwright/test';

test('landing reads the live scenario and introduces the maintenance tools', async ({ page }) => {
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  // serve a modified scenario: one renamed phase must show up on the page
  await page.route('**/sim/scenario.json', async route => {
    const r = await route.fetch(); const d = await r.json(); d.phases[2].title = '파편 제거 (테스트)';
    await route.fulfill({ response: r, body: JSON.stringify(d) });
  });
  await page.goto('./');
  await expect(page.locator('#procedure .plist')).toContainText('파편 제거 (테스트)');
  await expect(page.locator('#maintain')).toContainText('유지보수 체계');
  await expect(page.locator('#maintain a', { hasText: '유지보수 도구 열기' })).toHaveAttribute('href', './editor/');
  expect(errs).toEqual([]);
});
