// Fast check without a browser: node tests/validate.mjs [path/to/scenario.json]
// Fails (exit 1) on validation errors; prints warnings.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const core = createRequire(import.meta.url)(join(here, '..', 'docs', 'sim', 'scenario-core.js'));
const file = process.argv[2] || join(here, '..', 'docs', 'sim', 'scenario.json');
let data;
try { data = JSON.parse(readFileSync(file, 'utf8')) } catch (e) { console.error(`✗ ${file}: JSON을 읽을 수 없습니다 — ${e.message}`); process.exit(1) }
const issues = core.validate(data);
const errors = issues.filter(i => i.level === 'error'), warns = issues.filter(i => i.level === 'warn');
for (const i of warns) console.log(`⚠ ${i.where}: ${i.msg}`);
for (const i of errors) console.log(`✗ ${i.where}: ${i.msg}`);
if (core.format(data) !== readFileSync(file, 'utf8').replace(/\r\n/g, '\n')) console.log('ℹ 편집기 형식과 다르게 정렬되어 있습니다 (동작에는 영향 없음)');
// the landing page keeps its own copy of the phase list: warn when it drifts from the scenario
try {
  const landing = readFileSync(join(here, '..', 'landing', 'src', 'data.js'), 'utf8');
  const block = landing.slice(landing.indexOf('export const PHASES'), landing.indexOf('];', landing.indexOf('export const PHASES')));
  const titles = [...block.matchAll(/\{ title: '([^']+)'/g)].map(m => m[1]);
  const now = data.phases.map(p => p.title);
  if (titles.length && JSON.stringify(titles) !== JSON.stringify(now)) console.log(`⚠ 안내 페이지(landing/src/data.js)의 단계 목록이 시나리오와 다릅니다 — 안내 페이지를 고치고 다시 빌드하세요 (MAINTENANCE.md 참고)
   안내: ${titles.join(' / ')}
   현재: ${now.join(' / ')}`);
} catch (e) { }
console.log(`${data.phases.length}개 단계 · ${data.actors.length}개 장비·인력 · 퀴즈 ${(data.quiz?.general || []).length}+${(data.quiz?.english || []).length}문항 — 오류 ${errors.length}, 경고 ${warns.length}`);
process.exit(errors.length ? 1 : 0);
