// The maintenance editor loads, edits flow into the live preview, and validation guards publishing.
import { test, expect } from '@playwright/test';

const IGNORE = [/GL Driver Message/i, /GPU stall/i, /favicon/i, /status of 404/i, /api\.github\.com/i];
function watchErrors(page) {
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !IGNORE.some(r => r.test(m.text()))) errs.push('console: ' + m.text()) });
  return errs;
}
async function open(page) {
  page.on('dialog', d => d.dismiss()); // "continue draft?" -> start from the site version
  // keep tests offline from the GitHub API: the editor falls back to ../sim/scenario.json
  await page.route('https://api.github.com/**', r => r.fulfill({ status: 404, body: '{}' }));
  await page.goto('editor/');
  await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('radr.editor')).forEach(k => localStorage.removeItem(k)));
  await page.reload();
  await page.waitForFunction(() => { const f = document.getElementById('preview'); return f && f.contentWindow && f.contentWindow.RADR_EDIT && !f.contentWindow.document.getElementById('loading') }, null, { timeout: 60_000 });
}
const sim = page => page.frameLocator('#preview');

test('edit a phase title: preview updates, undo restores', async ({ page }) => {
  const errs = watchErrors(page);
  await open(page);
  await page.locator('#list .item').nth(3).click();
  const title = page.locator('#insp .f input').first();
  await title.fill('포장 절단 (수정)');
  await expect(sim(page).locator('#phaseList li').nth(3)).toContainText('포장 절단 (수정)');
  await expect(page.locator('#status')).toContainText('반영되지 않은');
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+z');
  await expect(sim(page).locator('#phaseList li').nth(3)).not.toContainText('(수정)');
  expect(errs).toEqual([]);
});

test('reorder phases with the arrow buttons', async ({ page }) => {
  await open(page);
  const first = await page.locator('#list .item').nth(5).locator('.t').textContent();
  await page.locator('#list .item').nth(5).hover();
  await page.locator('#list .item').nth(5).locator('button[title="위로"]').click();
  await expect(page.locator('#list .item').nth(4).locator('.t')).toHaveText(first);
  await expect(sim(page).locator('#phaseList li').nth(4)).toContainText(first);
});

test('add equipment, give it a route, it appears in the preview', async ({ page }) => {
  const errs = watchErrors(page);
  await open(page);
  await page.click('#tabs [data-tab=actors]');
  await page.getByRole('button', { name: '+ 장비' }).click();
  const id = await page.evaluate(() => window.RADR_EDITOR_DATA().actors.at(-1).id);
  await page.locator('#insp .f input').first().fill('테스트 굴삭기');
  // switch model to excavator
  await page.locator('#insp select').first().selectOption('excavator');
  await page.click('#tabs [data-tab=anim]');
  await page.locator('#list select').selectOption('3');
  await page.getByRole('button', { name: '+ 액션 추가' }).click();
  await page.locator('#insp select').first().selectOption(id);
  await page.getByRole('button', { name: /이동 경로/ }).click();
  await expect(page.locator('#insp table.keys tr')).toHaveCount(3); // header + 2 default keys
  // the preview reloads with the new model; wait until it knows the actor
  await page.waitForFunction(() => { const w = document.getElementById('preview').contentWindow; return w.RADR_EDIT && !w.document.getElementById('loading') && [...w.document.querySelectorAll('.lbl')].some(l => l.textContent === '새 장비') }, null, { timeout: 60_000 });
  expect(errs).toEqual([]);
});

test('quiz: blank answer is reported and blocks publishing', async ({ page }) => {
  await open(page);
  await page.click('#tabs [data-tab=quiz]');
  await page.getByRole('button', { name: '+ 문항 추가' }).click();
  await page.click('#tabs [data-tab=deploy]');
  await expect(page.locator('#list .issues')).toContainText('질문이 비어 있습니다');
  await expect(page.locator('#insp')).toContainText('반영할 수 없습니다');
});
