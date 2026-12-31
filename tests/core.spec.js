// Shared scenario module without a browser: change list used before publishing.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const C = createRequire(import.meta.url)('../docs/sim/scenario-core.js');
const base = JSON.parse(readFileSync(new URL('../docs/sim/scenario.json', import.meta.url), 'utf8'));
const copy = () => JSON.parse(JSON.stringify(base));

test('diff: identical scenarios have no changes', () => {
  expect(C.diff(base, copy())).toEqual([]);
  expect(C.diffSummary([])).toBe('');
});

test('diff: phases, actors, animation and quiz changes are described', () => {
  const b = copy();
  b.phases[2].title = '바뀐 제목';
  b.phases[3].actions[0].keys[0].u = 0.1;
  [b.phases[5], b.phases[6]] = [b.phases[6], b.phases[5]];
  b.phases.push({ id: 'extra', title: '추가 단계', actions: [], process: [] });
  b.actors[1].park.x += 3;
  b.quiz.general[0].q = '새로 쓴 질문';
  b.quiz.english.pop();
  const d = C.diff(base, b);
  const has = (kind, re) => d.some(x => x.kind === kind && re.test(x.where + ' ' + x.msg));
  expect(has('mod', /바뀐 제목.*제목 수정/)).toBe(true);
  expect(has('mod', /움직임 수정/)).toBe(true);
  expect(has('move', /순서/)).toBe(true);
  expect(has('add', /추가 단계/)).toBe(true);
  expect(has('mod', /대기 위치/)).toBe(true);
  expect(has('mod', /질문 수정/)).toBe(true);
  expect(has('del', /문항 삭제/)).toBe(true);
  const anim = d.find(x => /움직임 수정/.test(x.msg));
  expect(anim.nav).toMatchObject({ tab: 'anim', phase: base.phases[3].id, actor: base.phases[3].actions[0].actor });
  expect(C.diffSummary(d)).toMatch(/공정 순서 변경.*단계 3곳.*장비·인력 1개.*퀴즈 2문항 수정/);
});
