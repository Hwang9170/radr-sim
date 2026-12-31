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

test('validate: content checks warn with a place to jump to', () => {
  expect(C.validate(base)).toEqual([]);
  const b = copy();
  const ex = b.phases.find(p => p.id === 'excavate');
  ex.equip = ['excavator'];                                        // dump truck moves but is not listed
  const dump = ex.actions.find(a => a.actor === 'dump' && a.type === 'move');
  const exc = ex.actions.find(a => a.actor === 'excavator' && a.type === 'move');
  dump.keys.forEach(k => { k.x = exc.keys[1].x; k.z = exc.keys[1].z }); // parked on top of the excavator
  b.phases.find(p => p.id === 'concrete').equip.push('roller');    // listed but never moves
  const is = C.validate(b);
  expect(is.every(x => x.level === 'warn')).toBe(true);
  const find = re => is.find(x => re.test(x.msg));
  expect(find(/덤프트럭.*투입 장비 목록에 없습니다/).nav).toMatchObject({ tab: 'phases', phase: 'excavate' });
  const hit = find(/겹칩니다/);
  expect(hit.nav).toMatchObject({ tab: 'anim', phase: 'excavate' });
  expect(typeof hit.nav.u).toBe('number');
  expect(find(/진동롤러.*움직임이 없습니다/)).toBeTruthy();
  // errors carry a target too
  const c = copy(); c.quiz.general[2].o[1] = '';
  expect(C.validate(c).find(x => x.level === 'error').nav).toEqual({ tab: 'quiz', set: 'general', quiz: 2 });
});

test('autoRig: parts are linked by name, keeping the built-in joint names', () => {
  const r = C.autoRig(['Excavator', 'Upper_Body', 'Boom', 'Boom_Cylinder', 'Arm', 'Bucket', 'Bucket_Pin'], 'excavator');
  expect(r.found).toEqual(['swing', 'boom', 'arm', 'bucket']);
  expect(r.joints.boom.node).toBe('Boom');          // not the hydraulic cylinder
  expect(r.joints.swing.axis).toBe('y');
  const t = C.autoRig(['Truck', 'Dump_Body', 'Wheel_FL', 'Wheel_FL_Hub', 'Wheel_RR'], 'dump', { Wheel_FL_Hub: 'Wheel_FL' });
  expect(t.joints.bed.node).toBe('Dump_Body');
  expect(t.wheels).toEqual(['Wheel_FL', 'Wheel_RR']);
  expect(t.missing).toEqual(['load']);              // kept as an unlinked joint so old animations stay valid
  expect(C.autoRig(['굴삭기', '상부', '붐', '암', '버킷'], 'excavator').found.length).toBe(4);
  expect(C.guessBase(['Body', 'Drum', 'Wheel_L'])).toBe('roller');
  expect(C.guessBase(['Loader', 'Lift_Arm', 'Bucket'])).toBe('loader');
});
