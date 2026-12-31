// Runs on an isolated network: nothing may be loaded from the internet, and the maintenance tool
// saves to the local server (offline/server.ps1; tests/server.mjs with LOCAL_API=1 implements the same API).
import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const live = !!process.env.BASE_URL;

// every request that leaves this machine is refused and recorded
async function airgap(page) {
  const external = [];
  await page.route('**/*', r => {
    const u = new URL(r.request().url());
    if (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.protocol === 'data:' || u.protocol === 'blob:') return r.continue();
    external.push(u.href); return r.abort();
  });
  return external;
}
const IGNORE = [/GL Driver Message/i, /GPU stall/i];
function watchErrors(page) {
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !IGNORE.some(r => r.test(m.text()))) errs.push('console: ' + m.text()) });
  return errs;
}

test.describe('isolated network', () => {
  test.skip(live, 'checks the local build only');

  test('landing page, simulator and editor load with no internet', async ({ page }) => {
    const external = await airgap(page); const errs = watchErrors(page);
    page.on('dialog', d => d.dismiss());
    await page.goto('./');
    await expect(page.locator('#maintain')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.fonts.check('16px "IBM Plex Sans KR"'))).toBe(true);
    await page.goto('sim/');
    await page.waitForFunction(() => window.RADR_EDIT && !document.getElementById('loading'), null, { timeout: 90_000 });
    await page.goto('editor/');
    await page.evaluate(() => localStorage.setItem('radr.editor.tour', 'true'));
    await page.reload();
    await page.waitForFunction(() => { const f = document.getElementById('preview'); return f.contentWindow.RADR_EDIT && !f.contentWindow.document.getElementById('loading') }, null, { timeout: 90_000 });
    // only the editor's GitHub lookup may try to leave (it falls back to the local copy)
    expect(external.filter(u => !u.startsWith('https://api.github.com/'))).toEqual([]);
    expect(errs.filter(e => !/api\.github\.com|ERR_FAILED|Failed to load resource/.test(e))).toEqual([]);
  });

  test.describe('maintenance tool on the local server', () => {
    test.describe.configure({ mode: 'serial' }); // one shared test server on a fixed port
    // LOCAL_BASE + LOCAL_ROOT: test an already running server instead (e.g. offline/server.ps1 on Windows)
    const ext = process.env.LOCAL_BASE;
    let srv, root = process.env.LOCAL_ROOT; const PORT = 4175, BASE = ext || `http://localhost:${PORT}/`;
    test.beforeAll(async () => {
      if (ext) return;
      root = mkdtempSync(join(tmpdir(), 'radr-'));
      cpSync(join(here, '..', 'docs'), root, { recursive: true });
      srv = spawn(process.execPath, [join(here, 'server.mjs'), String(PORT)], { env: { ...process.env, ROOT: root, LOCAL_API: '1', RESULTS: root + '-results' }, stdio: 'ignore' });
      for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + 'api/local')).ok) break } catch { } await new Promise(r => setTimeout(r, 100)) }
    });
    test.afterAll(() => { if (ext) return; srv?.kill(); try { rmSync(root, { recursive: true, force: true }); rmSync(root + '-results', { recursive: true, force: true }) } catch { } });

    test('edits are saved on the server, with history; no GitHub needed', async ({ page }) => {
      const external = await airgap(page); const errs = watchErrors(page);
      page.on('dialog', d => d.accept());
      await page.goto(BASE + 'editor/');
      await page.evaluate(() => { Object.keys(localStorage).filter(k => k.startsWith('radr.editor')).forEach(k => localStorage.removeItem(k)); localStorage.setItem('radr.editor.tour', 'true') });
      await page.reload();
      await page.waitForFunction(() => { const f = document.getElementById('preview'); return f.contentWindow.RADR_EDIT && !f.contentWindow.document.getElementById('loading') }, null, { timeout: 90_000 });
      await expect(page.locator('#status')).toContainText('로컬');
      await expect(page.locator('#bPublish')).toHaveText('저장');
      // edit a phase title and save it to the server
      await page.locator('#list .item').nth(3).click();
      await page.locator('#insp .f input').first().fill('포장 절단 (독립망 수정)');
      await page.click('#bPublish');
      await expect(page.locator('#insp h2')).toHaveText('서버에 저장');
      await page.locator('#insp .f input').first().fill('독립망 저장 시험');
      await page.getByRole('button', { name: '서버에 저장하기' }).click();
      await expect(page.locator('#log')).toContainText('저장 완료');
      const saved = JSON.parse(readFileSync(join(root, 'sim', 'scenario.json'), 'utf8'));
      expect(saved.phases[3].title).toBe('포장 절단 (독립망 수정)');
      // history: the original version plus this save, with the message
      const files = readdirSync(join(root, 'sim', 'history')).filter(f => f.endsWith('.json'));
      expect(files.length).toBe(2);
      await expect(page.locator('#insp .item')).toHaveCount(2);
      await expect(page.locator('#insp .item').first()).toContainText('독립망 저장 시험');
      // compare with the original version: the title change is listed
      await page.locator('#insp .item').nth(1).getByRole('button', { name: '비교' }).click();
      await expect(page.locator('#insp .diff')).toContainText('제목 수정');
      // the simulator served by the same server shows the saved title
      await page.goto(BASE + 'sim/');
      await expect(page.locator('#phaseList li').nth(3)).toContainText('독립망 수정');
      expect(external).toEqual([]);
      expect(errs).toEqual([]);
    });

    test('trainees submit quiz results; the instructor page lists them and exports CSV', async ({ page }) => {
      const external = await airgap(page); const errs = watchErrors(page);
      let popped = false; page.on('dialog', d => { popped = true; d.dismiss() });
      const NAME = '<img src=x onerror=alert(1)>홍길동';
      await page.goto(BASE + 'sim/?mode=quiz&quiz=english');
      await page.waitForFunction(() => window.RADR_EDIT && !document.getElementById('loading'), null, { timeout: 90_000 });
      await expect(page.locator('#qText')).not.toBeEmpty();
      for (let i = 0; i < 8; i++) {
        await Promise.race([page.locator('#qOpts button:not([disabled])').first().click({ timeout: 20_000 }).catch(() => {}), page.locator('#qNext').waitFor()]);
        await page.locator('#qNext').click();
      }
      await expect(page.locator('#modalBox')).toContainText('교관 PC로 결과 제출');
      await page.locator('#mSend').click();                       // a name is required
      await expect(page.locator('#mSent')).toBeHidden();
      await page.locator('#mName').fill(NAME);
      await page.locator('#mSend').click();
      await expect(page.locator('#mSent')).toContainText('제출했습니다');
      // instructor page
      await page.goto(BASE + 'results/');
      await expect(page.locator('#rows tr')).toHaveCount(1);
      await expect(page.locator('#rows tr td').nth(1)).toHaveText(NAME); // shown as text, never as HTML
      await expect(page.locator('#cN')).toHaveText('1');
      await expect(page.locator('#cats .bar')).toHaveCount(1);
      await page.locator('#rows tr').click();
      await expect(page.locator('#detail h2')).toContainText('영어 용어 퀴즈');
      const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#bCsv')]);
      const text = readFileSync(await dl.path(), 'utf8');
      expect(text.charCodeAt(0)).toBe(0xfeff);
      expect(text).toContain('이름,평가,점수');
      expect(text).toContain("'<img src=x".slice(1));
      expect(popped).toBe(false);
      expect(external).toEqual([]);
      expect(errs).toEqual([]);
    });
  });
});
