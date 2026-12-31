// Smoke tests: the simulator boots from scenario.json, renders, and its deep links / scenario features work.
import { test, expect } from '@playwright/test';

// software WebGL on CI runners is slow: a smaller canvas keeps each frame cheap
test.use({ viewport: { width: 1024, height: 640 } });

const IGNORE = [/GL Driver Message/i, /GPU stall/i, /favicon/i];
function watchErrors(page) {
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !IGNORE.some(r => r.test(m.text()))) errs.push('console: ' + m.text()) });
  return errs;
}
async function ready(page) {
  await page.waitForFunction(() => window.RADR_EDIT && !document.getElementById('loading'), null, { timeout: 60_000 });
}

test('boots, renders and plays without errors', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('sim/');
  await ready(page);
  await expect(page.locator('#phaseList li')).toHaveCount(await page.evaluate(() => fetch('scenario.json').then(r => r.json()).then(d => d.phases.length)));
  const t0 = await page.evaluate(() => window.RADR_EDIT.state().t);
  await page.waitForTimeout(1500);
  const t1 = await page.evaluate(() => window.RADR_EDIT.state().t);
  expect(t1).toBeGreaterThan(t0); // playing
  // jump to the first, a middle and the last phase: the phase card follows
  const n = await page.locator('#phaseList li').count();
  for (const i of [...new Set([0, Math.floor(n / 2), n - 1])]) {
    await page.evaluate(i => window.RADR.jump(i, 0.5), i);
    await page.waitForTimeout(300);
    await expect(page.locator('#phStep')).toContainText(`단계 ${String(i).padStart(2, '0')}`);
  }
  expect(errs).toEqual([]);
});

test('deep links: phase, size, quiz mode', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('sim/?phase=4&size=large&mode=quiz&quiz=general');
  await ready(page);
  const s = await page.evaluate(() => window.RADR_EDIT.state());
  expect(s.size).toBe('large');
  await expect(page.locator('#qText')).not.toBeEmpty();
  // answer every question (first option) and reach the result modal
  for (let i = 0; i < 10; i++) {
    // each question has a 25 s limit: on a slow machine it may already have timed out (options disabled)
    await Promise.race([page.locator('#qOpts button:not([disabled])').first().click({ timeout: 20_000 }).catch(() => {}), page.locator('#qNext').waitFor()]);
    await page.locator('#qNext').click();
  }
  await expect(page.locator('#modalBox')).toContainText('평가 결과');
  expect(errs).toEqual([]);
});

test('a reordered and extended scenario (draft) runs', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('sim/');
  await ready(page);
  // build a modified scenario: swap two phases, add a new excavator + worker with actions
  await page.evaluate(async () => {
    const d = await fetch('scenario.json').then(r => r.json());
    const [a] = d.phases.splice(6, 1); d.phases.splice(5, 0, a); // compaction before backfill
    d.actors.push({ id: 'eq99', kind: 'equipment', name: '굴삭기 2호', short: '굴삭기2', model: { base: 'excavator', color: '#3366cc', scale: 1.1 }, park: { x: 50, z: 40, a: 90 } });
    d.actors.push({ id: 'crew99', kind: 'person', name: '안전요원', label: '안전요원', model: { base: 'person', color: '#00aaff' } });
    d.actors.push({ id: 'cone1', kind: 'prop', name: '라바콘', model: { base: 'cone' } });
    const p = d.phases.find(x => x.id === 'cut');
    p.actions.push({ actor: 'eq99', type: 'move', trip: [0, 1], keys: [{ u: 0.2, x: 'S+6', z: '-S-4' }, { u: 0.8, x: 'S+6', z: '-S-4' }] });
    p.actions.push({ actor: 'eq99', type: 'joint', joint: 'boom', from: 0.3, to: 0.7, keys: [[0, 30], [0.5, 60], [1, 30]] });
    p.actions.push({ actor: 'crew99', type: 'move', keys: [{ u: 0.1, x: '-S-3', z: 'S+3' }, { u: 0.9, x: 'S+3', z: 'S+3', ease: 'linear' }] });
    p.actions.push({ actor: 'crew99', type: 'pose', pose: 'point', from: 0.1, to: 0.9 });
    p.actions.push({ actor: 'cone1', type: 'move', keys: [{ u: 0, x: '-S-1', z: '-S-1' }, { u: 1, x: '-S-1', z: '-S-1' }] });
    localStorage.setItem('radr.draft', JSON.stringify(d));
  });
  await page.goto('sim/?draft');
  await ready(page);
  await expect(page.locator('#phaseList li').nth(5)).toContainText('다짐');
  const ok = await page.evaluate(() => { const i = [...document.querySelectorAll('#phaseList li')].findIndex(li => li.textContent.includes('포장 절단')); window.RADR_EDIT.seek(i, 0.5); return i });
  expect(ok).toBeGreaterThan(-1);
  await page.waitForTimeout(500);
  await expect(page.locator('.lbl', { hasText: '안전요원' })).toBeVisible();
  expect(errs).toEqual([]);
});

test('machines lean with acceleration and sit on contact shadows', async ({ page }) => {
  await page.goto('sim/');
  await page.waitForFunction(() => window.RADR_EDIT && !document.getElementById('loading'), null, { timeout: 90_000 });
  const r = await page.evaluate(async () => {
    const E = RADR_EDIT; E.seek(2, 0.05); E.play(true); const out = [];
    for (let i = 0; i < 40; i++) { await new Promise(res => setTimeout(res, 100)); out.push(E.actorPose('loader')) }
    E.play(false); return out;
  });
  const maxPitch = Math.max(...r.map(q => Math.abs(q.pitch))), maxRoll = Math.max(...r.map(q => Math.abs(q.roll)));
  expect(maxPitch + maxRoll).toBeGreaterThan(0.002);   // the body moves on its suspension
  expect(maxPitch).toBeLessThan(0.035);                // but stays within about 2 degrees
  expect(maxRoll).toBeLessThan(0.035);
  expect(r.some(q => q.shadow)).toBe(true);
});

test('crawler tracks roll and front wheels steer while driving', async ({ page }) => {
  await page.goto('sim/');
  await page.waitForFunction(() => window.RADR_EDIT && !document.getElementById('loading'), null, { timeout: 90_000 });
  const r = await page.evaluate(async () => {
    const E = RADR_EDIT; E.seek(4, 0.0); E.speed(2); E.play(true); const out = [];
    for (let i = 0; i < 40; i++) { await new Promise(res => setTimeout(res, 100)); out.push([E.actorPose('excavator').track, E.actorPose('dump').steer]) }
    E.play(false); E.speed(1); return out;
  });
  expect(Math.max(...r.map(x => Math.abs(x[0])))).toBeGreaterThan(1);       // metres of chain rolled
  const steer = Math.max(...r.map(x => Math.abs(x[1])));
  expect(steer).toBeGreaterThan(0.02);
  expect(steer).toBeLessThanOrEqual(0.53);                                   // about 30 degrees lock
});

test('night operations: ?time=night lights the site and the button switches back', async ({ page }) => {
  const errs = watchErrors(page);
  await page.goto('sim/?time=night');
  await ready(page);
  await expect(page.locator('#tgT')).toHaveText('주간으로');
  await page.evaluate(() => { RADR_EDIT.seek(4, 0.4); RADR_EDIT.play(true) });
  await page.waitForTimeout(1500);
  await page.evaluate(() => RADR_EDIT.play(false));
  expect(errs).toEqual([]);
  // the button stores the choice and reloads in daytime
  await page.locator('#tgT').click();
  await page.waitForLoadState('load');
  await ready(page);
  await expect(page.locator('#tgT')).toHaveText('야간 작업');
});
