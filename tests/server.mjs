// Minimal static server for docs/ (used by tests and local preview): node tests/server.mjs [port]
// LOCAL_API=1 also serves the save API of the offline server (offline/server.ps1), so the maintenance
// tool runs in "local" mode: it saves to docs/sim/scenario.json and keeps docs/sim/history/.
// ROOT=<folder> serves another copy of docs/ (the tests use a temporary copy for saving).
import http from 'node:http';
import { readFile, writeFile, appendFile, mkdir, stat, rename } from 'node:fs/promises';
import { join, extname, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.ROOT || join(dirname(fileURLToPath(import.meta.url)), '..', 'docs');
const PORT = +(process.argv[2] || process.env.PORT || 4173);
const API = process.env.LOCAL_API === '1';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream' };

const body = req => new Promise((ok, no) => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => ok(Buffer.concat(c))); req.on('error', no) });
const json = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)) };
const stamp = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}` };
const HIST = join(ROOT, 'sim', 'history');
async function addHistory(text, message) {
  await mkdir(HIST, { recursive: true });
  let file = stamp() + '.json', n = 1;
  while (await stat(join(HIST, file)).catch(() => null)) file = `${stamp()}-${n++}.json`;
  await writeFile(join(HIST, file), text);
  await appendFile(join(HIST, 'log.jsonl'), JSON.stringify({ file, time: new Date().toISOString(), message }) + '\n');
  return file;
}
// test results live outside the served folder (like offline/results next to server.ps1)
const RESULTS = process.env.RESULTS || join(ROOT, '..', 'results');
async function api(req, res, p) {
  if (p === '/api/local') return json(res, 200, { ok: true, name: 'RADR 로컬 서버', canSave: true, host: 'test' });
  if (p === '/api/results' && req.method === 'POST') {
    const b = await body(req); if (b.length > 262144) return json(res, 413, { error: '너무 큽니다' });
    let d; try { d = JSON.parse(b.toString('utf8')) } catch { return json(res, 400, { error: 'JSON 형식이 아닙니다' }) }
    if (!d || !d.name || !d.set) return json(res, 400, { error: '이름과 평가 종류가 필요합니다' });
    await mkdir(RESULTS, { recursive: true });
    await appendFile(join(RESULTS, 'results.jsonl'), JSON.stringify({ received: new Date().toISOString(), ip: req.socket.remoteAddress, ...d }) + '\n');
    return json(res, 200, { ok: true });
  }
  if (p === '/api/results' && req.method === 'GET') {
    const t = await readFile(join(RESULTS, 'results.jsonl'), 'utf8').catch(() => '');
    return json(res, 200, t.split('\n').filter(Boolean).map(l => JSON.parse(l)));
  }
  if (p === '/api/results/archive' && req.method === 'POST') {
    const f = join(RESULTS, 'results.jsonl'); if (!(await stat(f).catch(() => null))) return json(res, 200, { ok: true, file: null });
    const name = `results-${stamp()}.jsonl`; await rename(f, join(RESULTS, name)); return json(res, 200, { ok: true, file: name });
  }
  if (p === '/api/history') {
    const t = await readFile(join(HIST, 'log.jsonl'), 'utf8').catch(() => '');
    return json(res, 200, t.split('\n').filter(Boolean).map(l => JSON.parse(l)).reverse());
  }
  if (p === '/api/scenario' && req.method === 'PUT') {
    const text = (await body(req)).toString('utf8'); let d;
    try { d = JSON.parse(text) } catch { return json(res, 400, { error: 'JSON 형식이 아닙니다' }) }
    if (!d.phases || !d.actors) return json(res, 400, { error: 'RADR 시나리오가 아닙니다' });
    const msg = req.headers['x-message'] ? decodeURIComponent(req.headers['x-message']) : '시나리오 수정 (유지보수 도구)';
    const sc = join(ROOT, 'sim', 'scenario.json');
    if (!(await stat(join(HIST, 'log.jsonl')).catch(() => null))) await addHistory(await readFile(sc, 'utf8'), '처음 버전 (첫 저장 전)');
    await writeFile(sc, text);
    return json(res, 200, { ok: true, file: await addHistory(text, msg) });
  }
  const m = p.match(/^\/api\/models\/([A-Za-z0-9._-]+\.(glb|gltf|bin))$/);
  if (m && req.method === 'PUT') { await mkdir(join(ROOT, 'sim', 'models'), { recursive: true }); await writeFile(join(ROOT, 'sim', 'models', m[1]), await body(req)); return json(res, 200, { ok: true }) }
  return json(res, 404, { error: '없는 기능입니다' });
}

http.createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (API && path.startsWith('/api/')) return await api(req, res, path);
    let p = normalize(path).replace(/^[^a-zA-Z0-9._-]+/, '');
    if (p.includes('..')) throw 0;
    let f = join(ROOT, p);
    if ((await stat(f).catch(() => null))?.isDirectory()) f = join(f, 'index.html');
    const data = await readFile(f);
    res.writeHead(200, { 'content-type': TYPES[extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  } catch { res.writeHead(404); res.end('not found'); }
}).listen(PORT, () => console.log(`serving ${ROOT} on http://localhost:${PORT}${API ? ' (with save API)' : ''}`));
