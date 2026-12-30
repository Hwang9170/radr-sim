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

// ---- direct manipulation in the preview ----
async function selectMove(page, phase, actorName) {
  await page.click('#tabs [data-tab=anim]');
  await page.locator('#list select').selectOption(String(phase));
  const idx = await page.$$eval('#list .grp, #list .item.act', els => els.map(e => e.textContent));
  // the move action right after the actor's group header
  const items = page.locator('#list .grp, #list .item.act');
  const n = idx.findIndex(t => t.startsWith(actorName));
  await items.nth(n + 1).click();
}
const keyOf = (page, phase, actor, n) => page.evaluate(([p, a, n]) => window.RADR_EDITOR_DATA().phases[p].actions.find(x => x.actor === a && x.type === 'move').keys[n], [phase, actor, n]);

test('drag a route point in the preview, nudge with arrow keys', async ({ page }) => {
  const errs = watchErrors(page);
  await open(page);
  await selectMove(page, 4, '덤프트럭');
  await page.locator('#autoCam').uncheck(); // hold the camera still so the handle stays where we measured it
  await page.waitForTimeout(800);
  const fr = await page.locator('#preview').boundingBox();
  await page.waitForFunction(() => document.getElementById('preview').contentWindow.RADR_EDIT.handleScreen([0, 1]));
  const hp = await page.evaluate(() => document.getElementById('preview').contentWindow.RADR_EDIT.handleScreen([0, 1]));
  const before = await keyOf(page, 4, 'dump', 0);
  await page.mouse.move(fr.x + hp.x, fr.y + hp.y);
  await page.mouse.down();
  await page.mouse.move(fr.x + hp.x + 40, fr.y + hp.y + 30, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const after = await keyOf(page, 4, 'dump', 0);
  expect(JSON.stringify(after)).not.toBe(JSON.stringify(before));
  // the waiting point at the same spot (key 2) moved with it
  const k2 = await keyOf(page, 4, 'dump', 1);
  expect([k2.x, k2.z]).toEqual([after.x, after.z]);
  // arrow-key nudge moves the selected point by 0.1 m
  const v = k => page.evaluate(k => { const C = window.RADRCore; return C.evalExpr(k.x, C.craterVars('medium')) }, k);
  const x0 = await v(after);
  await page.locator('#tlInfo').click();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(200);
  expect(await v(await keyOf(page, 4, 'dump', 0))).toBeCloseTo(x0 + 0.1, 2);
  expect(errs).toEqual([]);
});

test('drag a cone from the palette onto the site', async ({ page }) => {
  const errs = watchErrors(page);
  await open(page);
  await page.click('#tabs [data-tab=anim]');
  await page.locator('#list select').selectOption('3');
  const tile = await page.locator('.tile[data-base=cone]').boundingBox();
  const fr = await page.locator('#preview').boundingBox();
  await page.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2);
  await page.mouse.down();
  await page.mouse.move(fr.x + fr.width * 0.5, fr.y + fr.height * 0.55, { steps: 12 });
  await page.mouse.up();
  const added = await page.evaluate(() => { const d = window.RADR_EDITOR_DATA(); const a = d.actors.at(-1); return { a, act: d.phases[3].actions.find(x => x.actor === a.id) } });
  expect(added.a.model.base).toBe('cone');
  expect(added.act.type).toBe('move');
  await expect(page.locator('#insp')).toContainText('이동 경로');
  expect(errs).toEqual([]);
});

test('generate a zigzag route, copy it to another phase', async ({ page }) => {
  await open(page);
  page.removeAllListeners('dialog'); page.on('dialog', d => d.accept()); // confirm replacing the existing points
  await selectMove(page, 6, '진동롤러');
  await page.locator('summary', { hasText: '경로 자동 만들기' }).click();
  await page.locator('#insp details .f input[type=number]').first().fill('5'); // rows
  await page.getByRole('button', { name: '경로 만들기' }).click();
  const keys = await page.evaluate(() => window.RADR_EDITOR_DATA().phases[6].actions.find(a => a.actor === 'roller' && a.type === 'move').keys);
  expect(keys.length).toBe(10);
  await page.getByRole('button', { name: '복사', exact: true }).click();
  await page.locator('#list select').selectOption('9');
  await page.getByRole('button', { name: /붙여넣기/ }).click();
  const pasted = await page.evaluate(() => window.RADR_EDITOR_DATA().phases[9].actions.filter(a => a.actor === 'roller').length);
  expect(pasted).toBe(1);
});
