/* RADR 유지보수 도구 — edits docs/sim/scenario.json with a live preview and publishes it to GitHub.
   Data model and validation live in ../sim/scenario-core.js (shared with the simulator and the tests). */
'use strict';
const C = window.RADRCore;
const $ = s => document.querySelector(s);
const clone = o => JSON.parse(JSON.stringify(o));
const r3 = v => Math.round(v * 1000) / 1000;
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v) } catch (e) { return d } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch (e) { toast('브라우저 저장 공간에 저장하지 못했습니다', true) } },
  del(k) { try { localStorage.removeItem(k) } catch (e) { } }
};
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(9)) if (c !== null && c !== undefined && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
function toast(msg, bad) { const d = h('div', { class: 'toast' + (bad ? ' bad' : '') }, msg); $('#toasts').append(d); setTimeout(() => d.remove(), bad ? 6000 : 3200) }
const pad2 = i => String(i).padStart(2, '0');

// ---------------------------------------------------------------- state
const SITE = { owner: 'hwang9170', repo: 'radr-sim', branch: 'main', path: 'docs/sim/scenario.json' };
const st = {
  data: null, remoteStr: '', baseSha: null,
  tab: 'phases', phase: 0, actor: null, act: null, proc: null, key: null, quizSet: 'general', quiz: 0, quizCat: '', quizQ: '',
  undo: [], redo: [], lastUndo: 0, sim: null, resume: null, modelSig: '', posMode: store.get('radr.editor.posMode', 'edge'),
  gh: store.get('radr.editor.gh', { owner: SITE.owner, repo: SITE.repo, branch: SITE.branch, token: '', remember: false }),
  nodes: {}, nodeInfo: {}, history: null, cmp: null, local: null, gz: store.get('radr.editor.gz', 'translate'), gzT: null, snap: store.get('radr.editor.snap', 0), dragging: false
};
const D = () => st.data;
const curPhase = () => D().phases[st.phase];
const actorById = id => D().actors.find(a => a.id === id);

// ---------------------------------------------------------------- mutations, undo, draft
function mut(fn, structural) {
  const now = Date.now();
  if (now - st.lastUndo > 700) { st.undo.push(JSON.stringify(st.data)); if (st.undo.length > 200) st.undo.shift(); st.redo = [] }
  st.lastUndo = now;
  fn(st.data);
  afterChange(structural);
}
function afterChange(structural) {
  store.set('radr.editor.draft', st.data);
  pushPreview(); updateStatus();
  if (structural) renderAll(); else { renderList(); renderTimeline() }
}
function undo() { if (!st.undo.length) return; st.redo.push(JSON.stringify(st.data)); st.data = JSON.parse(st.undo.pop()); st.lastUndo = 0; fixSel(); afterChange(true); toast('되돌렸습니다') }
function redo() { if (!st.redo.length) return; st.undo.push(JSON.stringify(st.data)); st.data = JSON.parse(st.redo.pop()); st.lastUndo = 0; fixSel(); afterChange(true) }
function fixSel() {
  const d = D(); st.phase = Math.max(0, Math.min(st.phase, d.phases.length - 1));
  if (st.actor && !actorById(st.actor)) st.actor = null;
  const p = curPhase(); if (!p || st.act === null || !p.actions[st.act]) st.act = null; if (!p || st.proc === null || !p.process[st.proc]) st.proc = null;
  const ql = (d.quiz && d.quiz[st.quizSet]) || []; st.quiz = Math.max(0, Math.min(st.quiz, ql.length - 1));
}
function updateStatus() {
  const s = $('#status'); const same = C.format(st.data) === st.remoteStr;
  s.textContent = st.local ? (same ? '서버에 저장된 버전과 같음 · 로컬(독립망) 모드' : '편집 중 · 아직 서버에 저장하지 않은 변경이 있습니다 (임시 저장됨)')
    : same ? '사이트 버전과 같음' : '편집 중 · 아직 사이트에 반영되지 않은 변경이 있습니다 (자동 저장됨)';
  s.classList.toggle('dirty', !same);
  $('#bUndo').disabled = !st.undo.length; $('#bRedo').disabled = !st.redo.length;
}

// ---------------------------------------------------------------- live preview (same-origin iframe running the real simulator)
window.RADR_EDITOR_DATA = () => clone(st.data);
window.RADR_EDITOR_BLOBS = {};
const modelSig = d => JSON.stringify(d.actors.map(a => [a.id, a.kind, a.model]));
function loadFrame() { st.sim = null; st.modelSig = modelSig(st.data); $('#preview').src = '../sim/index.html?edit=1' }
$('#preview').addEventListener('load', () => {
  const w = $('#preview').contentWindow; let tries = 0;
  const tick = () => {
    if (w.RADR_EDIT) {
      st.sim = w.RADR_EDIT; st.sim.panels($('#simPanels').checked); st.sim.play(false); st.sim.autoCam($('#autoCam').checked);
      st.sim.onDbl(pos => { if (st.tab === 'anim' && addMoveKey(pos)) toast('지점을 추가했습니다'); else if (st.tab === 'actors') { const ac = actorById(st.actor); if (ac && ac.park) mut(d => { const A = d.actors.find(x => x.id === ac.id); A.park.x = pos.x; A.park.z = pos.z }, true) } });
      st.sim.onKey(e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { openFinder(); return true } return hotkey(e) || nudge(e) || rotateSel(e) });
      watchDrops(w);
      st.sim.onSelect(id => { if (st.tab === 'actors' || st.tab === 'anim') { st.actor = id; if (st.tab === 'actors') renderAll(); else renderList() } });
      const sz = document.querySelector('#sizeSeg .on'); if (sz && sz.dataset.s !== 'medium') st.sim.size(sz.dataset.s);
      if (st.resume) { st.sim.setTime(st.resume.t); st.resume = null } else st.sim.seek(st.phase, 0.02);
      refreshOverlay();
    } else if (tries++ < 300) setTimeout(tick, 100);
  };
  tick();
});
let ppTimer = 0;
function pushPreview() {
  clearTimeout(ppTimer);
  ppTimer = setTimeout(() => {
    if (!st.sim) return;
    const sig = modelSig(st.data);
    if (sig !== st.modelSig) { st.resume = st.sim.state(); loadFrame(); return }
    try { st.sim.apply(clone(st.data)); refreshOverlay() } catch (e) { console.error(e); toast('미리보기 오류: ' + e.message, true) }
  }, st.dragging ? 25 : 90);
}
function refreshOverlay() {
  if (!st.sim) return;
  const p = curPhase(); const a = st.act !== null && st.act !== 'new' && p ? p.actions[st.act] : null;
  if ((st.tab === 'anim' || st.tab === 'actors') && (a || st.actor)) st.sim.showPath(a ? a.actor : st.actor, st.tab === 'anim' ? st.phase : -1, a ? st.act : -1);
  else st.sim.showPath(null);
  if (st.sim.dragging && st.sim.dragging()) return;
  const v = vars(); const H = []; let cb = null;
  if (st.tab === 'anim' && a && a.type === 'move') {
    // points at the same spot (arrive, wait, leave) share one handle and move together
    (a.keys || []).forEach((k, n) => { try {
      const x = C.evalExpr(k.x, v), z = C.evalExpr(k.z, v), y = k.y !== undefined && k.y !== '' ? C.evalExpr(k.y, v) : 0;
      const same = H.find(q => Math.hypot(q.x - x, q.z - z) < 0.05 && Math.abs(q.y - y) < 0.05);
      if (same) { same.id.push(n); same.label = same.id.map(i => i + 1).join('·'); if (st.key === n) { same.sel = true; same.color = 0xf0b429 } }
      else H.push({ id: [n], x, z, y, label: String(n + 1), sel: st.key === n, color: st.key === n ? 0xf0b429 : 0x5cc8e0 });
    } catch (e) { } });
    cb = onKeyDrag;
  } else if (st.tab === 'actors') {
    const ac = actorById(st.actor);
    if (ac && ac.kind === 'equipment' && ac.park) { H.push({ id: 'park', x: ac.park.x, z: ac.park.z, label: '대기 위치', sel: true }); cb = onParkDrag }
  }
  const t = gizmoTarget(); st.gzT = t;
  const shown = t && t.kind !== 'scale' ? H.filter(q => !(t.kind === 'park' && q.id === 'park') && !(t.kind === 'key' && Array.isArray(q.id) && q.id.includes(st.key))) : H;
  st.sim.handles(shown, cb, { snap: st.snap });
  if (st.sim.gizmo) st.sim.gizmo(t ? { x: t.x, z: t.z, y: t.y, a: t.a, scale: t.scale, mode: t.mode, snap: st.snap } : null, onGizmo);
  updateGzBar();
}
// ---------------------------------------------------------------- gizmo, Blender style: G move · R rotate · S scale
// what the gizmo can edit: an equipment's parking spot (move/turn) and size, any model's size, or the selected route point (move/turn)
function gizmoTarget() {
  if (st.gz === 'off' || !st.sim) return null;
  const want = st.gz;
  if (st.tab === 'anim') {
    const p = curPhase(); const a = p && st.act !== null && st.act !== 'new' ? p.actions[st.act] : null;
    if (!a || a.type !== 'move' || st.key === null || !a.keys[st.key]) return null;
    const k = a.keys[st.key]; let x, z, y = 0; try { x = C.evalExpr(k.x, vars()); z = C.evalExpr(k.z, vars()); if (k.y !== undefined && k.y !== '') y = C.evalExpr(k.y, vars()) } catch (e) { return null }
    return { kind: 'key', modes: ['translate', 'rotate'], mode: want === 'rotate' ? 'rotate' : 'translate', x, z, y, a: k.a ?? 0 };
  }
  if (st.tab === 'actors') {
    const ac = actorById(st.actor); if (!ac) return null;
    const canScale = ac.model && ac.model.base !== 'person';
    if (ac.kind === 'equipment' && ac.park) return { kind: 'park', id: ac.id, modes: ['translate', 'rotate', 'scale'], mode: want, x: ac.park.x, z: ac.park.z, a: ac.park.a ?? 90, scale: ac.model.scale ?? 1 };
    const pose = st.sim.actorPose && st.sim.actorPose(ac.id);
    if (canScale && pose && pose.visible) return { kind: 'scale', id: ac.id, modes: ['scale'], mode: 'scale', x: pose.x, z: pose.z, a: pose.heading / Math.PI * 180, scale: ac.model.scale ?? 1 };
  }
  return null;
}
function onGizmo(v, phase) {
  const t = st.gzT; if (!t) return;
  if (phase === 'start') { st.dragging = true; return }
  const A = d => d.actors.find(x => x.id === t.id);
  // a new size rebuilds the model in the preview, so it is applied once on release
  if (t.mode === 'scale') { if (phase === 'end') mut(d => { A(d).model.scale = r3(Math.min(5, Math.max(0.2, v.scale))) }, true) }
  else mut(d => {
    if (t.kind === 'park') { const P = A(d).park; if (t.mode === 'translate') { P.x = r3(v.x); P.z = r3(v.z) } else P.a = v.a }
    else if (t.kind === 'key') { const K = d.phases[st.phase].actions[st.act].keys[st.key]; if (t.mode === 'translate') { K.x = fmtPos(v.x); K.z = fmtPos(v.z) } else K.a = v.a }
  });
  if (phase === 'end') { st.dragging = false; renderInspector(); renderTimeline(); refreshOverlay() }
}
const GZ_NAME = { translate: '이동', rotate: '회전', scale: '크기' };
function setGz(mode) {
  const t = gizmoTarget(); st.gz = mode; store.set('radr.editor.gz', mode);
  if (t && mode !== 'off' && !t.modes.includes(mode)) toast(`이 대상은 ${t.modes.map(m => GZ_NAME[m]).join('·')}만 바꿀 수 있습니다`);
  refreshOverlay();
}
function updateGzBar() {
  const t = st.gzT; document.querySelectorAll('#gzSeg button').forEach(b => { const m = b.dataset.m; b.classList.toggle('on', m === st.gz); b.disabled = m !== 'off' && !!t && !t.modes.includes(m) });
}
document.querySelectorAll('#gzSeg button').forEach(b => b.onclick = () => setGz(b.dataset.m));
// Blender-style keys (outside text fields): G R S switch the gizmo, Delete removes, Ctrl+D duplicates, F frames the selection
function hotkey(e) {
  const k = (e.key || '').toLowerCase();
  if (e.ctrlKey || e.metaKey) { if (k === 'd') { duplicateSel(); return true } return false }
  if (e.altKey || e.shiftKey) return false;
  if (k === 'g' || k === 'r' || k === 's') { setGz({ g: 'translate', r: 'rotate', s: 'scale' }[k]); return true }
  if (k === 'delete') { deleteSel(); return true }
  if (k === 'f') { const id = st.actor || (st.act !== null && curPhase() && curPhase().actions[st.act] ? curPhase().actions[st.act].actor : null); if (id && st.sim) st.sim.focus(id); return !!id }
  return false;
}
function deleteSel() {
  if (st.tab === 'anim') {
    const p = curPhase(); const a = p && st.act !== null && st.act !== 'new' ? p.actions[st.act] : null;
    if (a && a.type === 'move' && st.key !== null && a.keys.length > 2) { mut(d => d.phases[st.phase].actions[st.act].keys.splice(st.key, 1), true); st.key = Math.max(0, st.key - 1); renderAll(); toast('지점을 지웠습니다 (Ctrl+Z로 되돌리기)'); return }
    if (st.act !== null || st.proc !== null) { delSelected(); toast('지웠습니다 (Ctrl+Z로 되돌리기)') }
  } else if (st.tab === 'actors' && st.actor) delActor();
}
function duplicateSel() {
  if (st.tab === 'anim' && st.act !== null && st.act !== 'new') { dupAction(); toast('액션을 복제했습니다') }
  else if (st.tab === 'actors' && st.actor) { dupActor(); toast('복제했습니다') }
}
function dupActor() { const a = actorById(st.actor); if (!a) return; const c = clone(a); const ids = new Set(D().actors.map(x => x.id)); c.id = uniqueId(a.id + '_copy', ids); c.name = a.name + ' (복사본)'; if (c.park) c.park.x += 9; mut(d => d.actors.push(c), true); st.actor = c.id; renderAll() }
// dragging a handle in the preview (route key or parking spot)
function onKeyDrag(ids, x, z, phase) {
  if (phase === 'start') { st.dragging = true; if (!ids.includes(st.key)) st.key = ids[0]; return }
  mut(d => { ids.forEach(n => { const K = d.phases[st.phase].actions[st.act].keys[n]; K.x = fmtPos(x); K.z = fmtPos(z) }) });
  if (phase === 'end') { st.dragging = false; renderInspector(); renderTimeline(); refreshOverlay() }
}
function onParkDrag(id, x, z, phase) {
  if (phase === 'start') { st.dragging = true; return }
  mut(d => { const A = d.actors.find(a => a.id === st.actor); A.park.x = r3(x); A.park.z = r3(z) });
  if (phase === 'end') { st.dragging = false; renderInspector(); refreshOverlay() }
}
function addMoveKey(pos) {
  const p = curPhase(); const a = p && st.act !== null && st.act !== 'new' ? p.actions[st.act] : null;
  if (!a || a.type !== 'move') return false;
  const keys = a.keys || []; const s = simState();
  const u = s && s.phase === st.phase ? r3(s.u) : (keys.length ? Math.min(1, keys[keys.length - 1].u + 0.05) : 0.1);
  const prev = [...keys].reverse().find(k => k.u <= u) || keys[0];
  const nk = Object.assign({ u }, prev ? { x: prev.x, z: prev.z } : { x: 0, z: 0 }, pos ? { x: fmtPos(pos.x), z: fmtPos(pos.z) } : {});
  mut(d => { const A = d.phases[st.phase].actions[st.act]; const ks = A.keys = A.keys || []; ks.push(nk); ks.sort((x, y) => x.u - y.u) }, true);
  st.key = curPhase().actions[st.act].keys.indexOf(nk); renderAll(); return true;
}
// arrow keys nudge the selected point: 0.1 m, Shift 1 m, Alt 0.01 m (↑ = -z, away from the staging area)
function nudge(e) {
  if (!/^Arrow/.test(e.key) || e.ctrlKey) return false;
  const step = e.shiftKey ? 1 : e.altKey ? 0.01 : 0.1;
  const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, dz = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
  const p = curPhase(); const a = st.tab === 'anim' && p && st.act !== null && st.act !== 'new' ? p.actions[st.act] : null;
  const later = () => { clearTimeout(nudge.t); nudge.t = setTimeout(() => renderInspector(), 300) };
  if (a && a.type === 'move' && st.key !== null && a.keys[st.key]) {
    const v = vars(); const k = a.keys[st.key]; let x, z;
    try { x = C.evalExpr(k.x, v); z = C.evalExpr(k.z, v) } catch (er) { return false }
    mut(d => { const K = d.phases[st.phase].actions[st.act].keys[st.key]; K.x = fmtPos(x + dx); K.z = fmtPos(z + dz) }); later(); return true;
  }
  const ac = st.tab === 'actors' && actorById(st.actor);
  if (ac && ac.park) { mut(d => { const A = d.actors.find(x => x.id === ac.id); A.park.x = r3(A.park.x + dx); A.park.z = r3(A.park.z + dz) }); later(); return true }
  return false;
}
function seekPhaseU(i, u) { if (st.sim) st.sim.seek(i, Math.max(0, Math.min(0.9999, u))) }
function simState() { return st.sim ? st.sim.state() : null }
function pick() {
  if (!st.sim) return Promise.reject(new Error('미리보기가 아직 준비되지 않았습니다'));
  $('#pickBanner').hidden = false;
  return st.sim.pick().finally(() => { $('#pickBanner').hidden = true });
}
$('#pickCancel').onclick = () => { if (st.sim) st.sim.cancelPick(); $('#pickBanner').hidden = true };
$('#simPanels').onchange = e => st.sim && st.sim.panels(e.target.checked);
$('#autoCam').onchange = e => st.sim && st.sim.autoCam(e.target.checked);
$('#snap').checked = !!st.snap; $('#snap').onchange = e => { st.snap = e.target.checked ? 0.5 : 0; store.set('radr.editor.snap', st.snap); refreshOverlay() };
document.querySelectorAll('#sizeSeg button').forEach(b => b.onclick = () => { document.querySelectorAll('#sizeSeg button').forEach(x => x.classList.toggle('on', x === b)); if (st.sim) { st.sim.size(b.dataset.s); refreshOverlay() } renderInspector() });
document.querySelectorAll('#speedSeg button').forEach(b => b.onclick = () => { document.querySelectorAll('#speedSeg button').forEach(x => x.classList.toggle('on', x === b)); if (st.sim) st.sim.speed(+b.dataset.v) });

// ---------------------------------------------------------------- timeline under the preview
function phaseStarts() { const out = []; let t = 0; D().phases.forEach(p => { out.push(t); t += +p.dur || 0 }); return { starts: out, total: t } }
function renderTimeline() {
  const tr = $('#tlTrack'); tr.querySelectorAll('.seg,.tlKey,.tlWin').forEach(e => e.remove());
  const { starts, total } = phaseStarts(); if (!total) return;
  D().phases.forEach((p, i) => {
    const seg = h('div', { class: 'seg' + (i === st.phase && st.tab !== 'quiz' ? ' sel' : ''), style: `flex:${p.dur} 0 0`, title: `${p.title} · ${p.dur}초` }, h('span', {}, pad2(i) + ' ' + p.title));
    seg.append(durHandle(seg, i, total));
    tr.insertBefore(seg, $('#tlHead'));
  });
  // keyframe markers of the selected action / effect (drag sideways to retime)
  const p = curPhase(); if (!p || st.tab !== 'anim') return;
  const ps = starts[st.phase], pd = +p.dur;
  const X = u => ((ps + pd * u) / total * 100) + '%';
  const a = st.act !== null ? p.actions[st.act] : null, pr = st.proc !== null ? p.process[st.proc] : null;
  let marks = [];
  if (a && a.type === 'move') marks = (a.keys || []).map((k, n) => ({ u: k.u, n }));
  else if (a && a.type === 'joint') { const f = a.from ?? 0, t = a.to ?? 1, rep = a.repeat || 1; marks = (a.keys || []).map((k, n) => ({ u: f + (t - f) * k[0] / rep, n })) }
  else if (pr) marks = (pr.keys || []).map((k, n) => ({ u: k[0], n }));
  if (a && a.type !== 'move') tr.append(h('div', { class: 'tlWin', style: `left:${X(a.from ?? 0)};width:${(pd * ((a.to ?? 1) - (a.from ?? 0))) / total * 100}%` }));
  if (a && a.type === 'move' && a.trip) tr.append(h('div', { class: 'tlWin', style: `left:${X(a.trip[0])};width:${(pd * (a.trip[1] - a.trip[0])) / total * 100}%` }));
  marks.forEach(m => {
    const el = h('div', { class: 'tlKey' + (st.key === m.n ? ' on' : ''), style: `left:${X(m.u)}`, title: `키 ${m.n + 1}` });
    el.addEventListener('pointerdown', ev => {
      ev.stopPropagation(); el.setPointerCapture(ev.pointerId); st.key = m.n; renderInspector();
      const rect = tr.getBoundingClientRect();
      const move = e2 => {
        const tt = (e2.clientX - rect.left) / rect.width * total; let u = (tt - ps) / pd; u = Math.max(0, Math.min(1, u));
        mut(d => {
          const P = d.phases[st.phase];
          if (a && a.type === 'move') { const ks = P.actions[st.act].keys; const lo = m.n ? ks[m.n - 1].u : 0, hi = m.n < ks.length - 1 ? ks[m.n + 1].u : 1; ks[m.n].u = r3(Math.max(lo, Math.min(hi, u))) }
          else if (a && a.type === 'joint') { const A = P.actions[st.act]; const f = A.from ?? 0, t = A.to ?? 1, rep = A.repeat || 1; let c = (u - f) / (t - f) * rep; const ks = A.keys; const lo = m.n ? ks[m.n - 1][0] : 0, hi = m.n < ks.length - 1 ? ks[m.n + 1][0] : 1; ks[m.n][0] = r3(Math.max(lo, Math.min(hi, c))) }
          else if (pr) { const ks = P.process[st.proc].keys; const lo = m.n ? ks[m.n - 1][0] : 0, hi = m.n < ks.length - 1 ? ks[m.n + 1][0] : 1; ks[m.n][0] = r3(Math.max(lo, Math.min(hi, u))) }
        });
        seekPhaseU(st.phase, u);
      };
      const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); renderInspector() };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
    });
    tr.append(el);
  });
}
// right edge of each phase block: drag sideways to change how long the phase plays (0.5 s steps).
// The blocks are only restyled while dragging; the change is committed once on release.
function durHandle(seg, i, total) {
  const el = h('div', { class: 'durH', title: '끌어서 이 단계의 재생 길이 조절' });
  el.addEventListener('pointerdown', ev => {
    ev.stopPropagation(); ev.preventDefault(); el.setPointerCapture(ev.pointerId); el.classList.add('on');
    const w = $('#tlTrack').getBoundingClientRect().width, x0 = ev.clientX, d0 = +D().phases[i].dur; let nd = d0;
    const tip = h('div', { id: 'durTip' }); document.body.append(tip);
    const move = e2 => {
      nd = Math.max(2, Math.round((d0 + (e2.clientX - x0) / w * total) * 2) / 2);
      seg.style.flex = `${nd} 0 0`;
      tip.textContent = `${pad2(i)} 재생 길이 ${nd}초 (${nd >= d0 ? '+' : ''}${(nd - d0).toFixed(1)})`;
      tip.style.left = (e2.clientX + 12) + 'px'; tip.style.top = (e2.clientY - 30) + 'px';
    };
    const up = () => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); tip.remove();
      if (nd !== d0) { mut(d => { d.phases[i].dur = nd }); renderInspector(); toast(`「${D().phases[i].title}」 재생 길이 ${d0}초 → ${nd}초`) } else renderTimeline();
    };
    move(ev); el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  });
  return el;
}
{
  const tr = $('#tlTrack'); let drag = false;
  const seekAt = e => { const r = tr.getBoundingClientRect(); const { total } = phaseStarts(); if (st.sim) st.sim.setTime(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * total) };
  tr.addEventListener('pointerdown', e => { drag = true; tr.setPointerCapture(e.pointerId); if (st.sim) st.sim.play(false); seekAt(e) });
  tr.addEventListener('pointermove', e => { if (drag) seekAt(e) });
  tr.addEventListener('pointerup', () => { drag = false });
  $('#tlPlay').onclick = () => { const s = simState(); if (s) st.sim.play(!s.playing) };
  setInterval(() => {
    const s = simState(); if (!s) return; const { total } = phaseStarts();
    $('#tlHead').style.left = (s.t / (total || 1) * 100) + '%';
    if ($('#loopPh').checked && s.playing && s.phase !== st.phase && st.tab !== 'quiz') st.sim.seek(st.phase, 0), st.sim.play(true);
    $('#tlPlay').textContent = s.playing ? '❚❚' : '▶';
    const p = D().phases[s.phase];
    $('#tlInfo').textContent = `단계 ${pad2(s.phase)} · u ${s.u.toFixed(3)} · ${s.t.toFixed(1)}s`;
    $('#tlInfo').title = p ? p.title : '';
  }, 120);
}

// ---------------------------------------------------------------- small form widgets
function field(label, input, hint) { return h('div', { class: 'f' }, label ? h('label', {}, label) : null, input, hint ? h('div', { class: 'hint' }, hint) : null) }
function txt(get, set, o = {}) {
  const el = h(o.multi ? 'textarea' : 'input', { value: get() ?? '', placeholder: o.ph || '', class: o.mono ? 'mono' : '', rows: o.rows });
  el.addEventListener('input', () => set(el.value)); if (o.change) el.addEventListener('change', () => o.change(el.value)); return el;
}
function num(get, set, o = {}) {
  const el = h('input', { type: 'number', value: get() ?? '', step: o.step ?? 'any', min: o.min, max: o.max, placeholder: o.ph || '' });
  el.addEventListener('input', () => { if (el.value === '') { if (o.allowEmpty) set(undefined); return } const v = +el.value; if (isFinite(v)) set(v) });
  if (o.after) el.addEventListener('change', o.after); return el;
}
function slider(get, set, o = {}) {
  const min = o.min ?? 0, max = o.max ?? 1, step = o.step ?? 0.01;
  const r = h('input', { type: 'range', min, max, step, value: get() ?? min });
  const n = h('input', { type: 'number', min, max, step, value: get() ?? min });
  r.addEventListener('input', () => { n.value = r.value; set(+r.value) });
  n.addEventListener('input', () => { if (n.value === '' || !isFinite(+n.value)) return; r.value = n.value; set(+n.value) });
  if (o.after) { r.addEventListener('change', o.after); n.addEventListener('change', o.after) }
  return h('div', { class: 'sl' }, r, n);
}
function sel(get, set, opts, o = {}) {
  const el = h('select', {}, opts.map(([v, l]) => h('option', { value: v, selected: String(get() ?? '') === String(v) }, l)));
  el.addEventListener('change', () => set(el.value)); return el;
}
function chk(get, set, label) { const el = h('input', { type: 'checkbox', checked: !!get() }); el.addEventListener('change', () => set(el.checked)); return h('label', { class: 'chk' }, el, label) }
function colorIn(get, set) { const el = h('input', { type: 'color', value: get() || '#888888' }); el.addEventListener('input', () => set(el.value)); return el }
function vars() { const s = document.querySelector('#sizeSeg .on'); return C.craterVars(s ? s.dataset.s : 'medium', D().lane) }
function exprIn(get, set, o = {}) {
  const el = h('input', { value: get() ?? '', class: 'mono', placeholder: o.ph || '' });
  const calc = h('span', { class: 'calc' });
  const show = () => { const v = el.value.trim(); if (v === '') { calc.textContent = ''; el.classList.remove('bad'); return } try { const x = C.evalExpr(isFinite(+v) ? +v : v, vars()); calc.textContent = isFinite(+v) ? '' : '= ' + x.toFixed(2) + ' m'; el.classList.remove('bad'); el.title = '' } catch (e) { calc.textContent = '수식 오류'; el.classList.add('bad'); el.title = e.message } };
  el.addEventListener('input', () => { show(); const v = el.value.trim(); if (v === '') { if (o.allowEmpty) set(undefined); return } try { C.evalExpr(isFinite(+v) ? +v : v, vars()); set(isFinite(+v) ? +v : v) } catch (e) { } });
  show(); return h('div', {}, el, calc);
}
function winFields(get, set, labels) {
  // from/to as two sliders plus "now" buttons
  const nowBtn = which => h('button', { class: 'sm', title: '미리보기의 현재 시점으로', onclick: () => { const s = simState(); if (!s || s.phase !== st.phase) { toast('미리보기 시점을 이 단계 안으로 옮긴 뒤 누르세요'); return } const w = get(); w[which] = r3(s.u); if (w[0] >= w[1]) { toast('시작이 끝보다 앞서야 합니다', true); return } set(w); renderInspector() } }, '현재');
  return h('div', { class: 'grid2' },
    field(labels?.[0] || '시작 시점 (단계 안 0~1)', h('div', { class: 'row' }, slider(() => get()[0], v => { const w = get(); w[0] = v; set(w) }, {}), h('span', { class: 'fix' }, nowBtn(0)))),
    field(labels?.[1] || '끝 시점', h('div', { class: 'row' }, slider(() => get()[1], v => { const w = get(); w[1] = v; set(w) }, {}), h('span', { class: 'fix' }, nowBtn(1)))));
}
const opts = obj => Object.entries(obj);

// ---------------------------------------------------------------- render shell
function renderAll() { document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab)); renderList(); renderInspector(); renderTimeline(); refreshOverlay(); updateStatus() }
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => { st.tab = b.dataset.tab; st.key = null; if (st.tab === 'deploy') st.history = null; renderAll() });
function renderList() {
  const L = $('#list'), F = $('#listFoot'); const keepScroll = L.scrollTop; L.innerHTML = ''; F.innerHTML = '';
  ({ phases: listPhases, actors: listActors, anim: listAnim, quiz: listQuiz, deploy: listDeploy, help: listHelp })[st.tab](L, F);
  L.scrollTop = keepScroll;
}
function renderInspector() {
  const I = $('#insp'); const keep = $('#right').scrollTop; I.innerHTML = '';
  try { ({ phases: inspPhase, actors: inspActor, anim: inspAnim, quiz: inspQuiz, deploy: inspDeploy, help: inspHelp })[st.tab](I) } catch (e) { console.error(e); I.append(h('div', { class: 'note bad' }, '이 항목을 표시하지 못했습니다: ' + e.message)) }
  $('#right').scrollTop = keep;
}
// jump to something: { tab, phase (id), actor (id), act / proc (index in the phase), set + quiz }
function goTo(nav) {
  if (!nav) return;
  st.tab = nav.tab; st.key = null; st.act = null; st.proc = null;
  if (nav.phase !== undefined) { const i = D().phases.findIndex(p => p.id === nav.phase); if (i >= 0) st.phase = i }
  if (nav.actor) st.actor = nav.actor;
  const p = curPhase();
  if (nav.tab === 'anim' && p) {
    if (nav.proc !== undefined) st.proc = nav.proc;
    else if (nav.act !== undefined) st.act = nav.act;
    else if (nav.actor) { const k = p.actions.findIndex(a => a.actor === nav.actor); if (k >= 0) st.act = k }
  }
  if (nav.set) { st.quizSet = nav.set; st.quizCat = ''; st.quizQ = ''; st.quiz = nav.quiz || 0 }
  if (st.tab === 'deploy') st.history = null;
  fixSel();
  const a = st.act !== null && p ? p.actions[st.act] : null, pr = st.proc !== null && p ? p.process[st.proc] : null;
  if (st.tab !== 'quiz' && st.tab !== 'deploy') seekPhaseU(st.phase, nav.u !== undefined ? nav.u : a ? (a.type === 'move' ? (a.keys?.[0]?.u ?? 0) : (a.from ?? 0)) + 0.001 : pr ? (pr.keys?.[0]?.[0] ?? 0) : 0.02);
  renderAll();
}

// ---------------------------------------------------------------- what changed (vs the site, or vs an older version)
let roCache = { s: null, o: null };
function remoteObj() { if (roCache.s !== st.remoteStr) roCache = { s: st.remoteStr, o: st.remoteStr ? JSON.parse(st.remoteStr) : null }; return roCache.o }
function siteDiff() { const r = remoteObj(); return r ? C.diff(r, D()) : [] }
const DIFF_ICON = { add: '+', del: '−', mod: '✎', move: '↕' };
function diffList(list, max = 60) {
  const ul = h('ul', { class: 'diff' });
  list.slice(0, max).forEach(x => ul.append(h('li', { class: x.kind + (x.nav ? ' go' : ''), title: x.nav ? '눌러서 이 항목으로 이동' : '', onclick: x.nav ? () => goTo(x.nav) : null },
    h('i', {}, DIFF_ICON[x.kind] || '•'), h('b', {}, x.where), h('span', {}, x.msg))));
  if (list.length > max) ul.append(h('li', {}, h('span', {}, `… 외 ${list.length - max}개`)));
  return ul;
}

// ---------------------------------------------------------------- quick finder (Ctrl+K)
function finderIndex() {
  const d = D(), out = [];
  d.phases.forEach((p, i) => {
    const pl = `${pad2(i)} ${p.title}`;
    out.push({ ic: '단계', t: pl, m: p.en || '', s: [p.goal, (p.steps || []).join(' '), p.see, p.id].join(' '), nav: { tab: 'phases', phase: p.id } });
    (p.process || []).forEach((pr, k) => out.push({ ic: '효과', t: C.EFFECTS[pr.effect] || pr.effect, m: pl, s: pr.effect, nav: { tab: 'anim', phase: p.id, proc: k } }));
    (p.actions || []).forEach((a, k) => { const ac = actorById(a.actor); out.push({ ic: '동작', t: `${ac ? ac.name : a.actor} · ${C.ACTIONS[a.type] || a.type}`, m: `${pl} · ${actionSummary(a)}`, s: a.actor + ' ' + a.type, nav: { tab: 'anim', phase: p.id, act: k, actor: a.actor } }) });
  });
  d.actors.forEach(a => out.push({ ic: C.KINDS[a.kind] || '대상', t: a.name || a.id, m: a.en || '', s: [a.short, a.role, a.id, (a.specs || []).flat().join(' ')].join(' '), nav: { tab: 'actors', actor: a.id } }));
  Object.entries(d.quiz || {}).forEach(([set, list]) => (list || []).forEach((x, i) => out.push({ ic: '퀴즈', t: x.q || '(빈 질문)', m: `${set === 'general' ? '종합' : '영어'} ${i + 1}번 · ${x.c || ''}`, s: (x.o || []).join(' ') + ' ' + (x.ex || ''), nav: { tab: 'quiz', set, quiz: i } })));
  return out;
}
const finder = { idx: [], res: [], sel: 0 };
function openFinder() {
  if (!D()) return;
  finder.idx = finderIndex(); $('#finder').hidden = false; $('#fIn').value = ''; findRun(); $('#fIn').focus();
}
function closeFinder() { $('#finder').hidden = true }
function findRun() {
  const q = $('#fIn').value.trim().toLowerCase(), terms = q.split(/\s+/).filter(Boolean);
  const scored = [];
  // things themselves (phases, equipment) before what they do; whole-name matches first
  const rank = x => x.nav.tab === 'actors' || x.nav.tab === 'phases' ? 2 : x.nav.tab === 'quiz' ? 1 : 0;
  finder.idx.forEach(x => {
    const title = x.t.toLowerCase(), all = (x.t + ' ' + x.m + ' ' + x.s).toLowerCase();
    if (!terms.every(t => all.includes(t))) return;
    const name = title.replace(/^\d\d /, '');
    scored.push([terms.filter(t => title.includes(t)).length * 10 + (name === q ? 30 : name.endsWith(q) || name.startsWith(q) ? 8 : 0) + rank(x), x]);
  });
  finder.res = scored.sort((a, b) => b[0] - a[0]).slice(0, 60).map(r => r[1]); finder.sel = 0; findDraw();
}
function findDraw() {
  const R = $('#fRes'); R.innerHTML = '';
  finder.res.forEach((x, n) => R.append(h('div', { class: 'r' + (n === finder.sel ? ' on' : ''), onclick: () => findGo(n) }, h('span', { class: 'badge' }, x.ic), h('span', { class: 't' }, x.t), h('span', { class: 'm' }, x.m))));
  if (!finder.res.length) R.append(h('div', { class: 'empty' }, '찾는 항목이 없습니다'));
  const on = R.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' });
}
function findGo(n) { const x = finder.res[n]; if (!x) return; closeFinder(); goTo(x.nav) }
$('#fIn').addEventListener('input', findRun);
$('#fIn').addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); finder.sel = Math.max(0, Math.min(finder.res.length - 1, finder.sel + (e.key === 'ArrowDown' ? 1 : -1))); findDraw() }
  else if (e.key === 'Enter') { e.preventDefault(); findGo(finder.sel) }
  else if (e.key === 'Escape') { e.preventDefault(); closeFinder() }
});
$('#finder').addEventListener('pointerdown', e => { if (e.target.id === 'finder') closeFinder() });
$('#bFind').onclick = openFinder;

// ================================================================ 공정 순서 (phases)
function listPhases(L, F) {
  const ps = D().phases;
  ps.forEach((p, i) => {
    const it = h('div', { class: 'item' + (i === st.phase ? ' on' : ''), draggable: true, onclick: () => { st.phase = i; seekPhaseU(i, 0.02); renderAll() } },
      h('span', { class: 'n' }, pad2(i)), h('span', { class: 't' }, p.title || '(제목 없음)'), h('span', { class: 'm' }, `${p.real}분`),
      h('span', { class: 'mv' }, h('button', { title: '위로', onclick: e => { e.stopPropagation(); movePhase(i, i - 1) } }, '↑'), h('button', { title: '아래로', onclick: e => { e.stopPropagation(); movePhase(i, i + 1) } }, '↓')));
    it.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', i); it.classList.add('drag') });
    it.addEventListener('dragend', () => it.classList.remove('drag'));
    it.addEventListener('dragover', e => { e.preventDefault(); it.classList.add('over') });
    it.addEventListener('dragleave', () => it.classList.remove('over'));
    it.addEventListener('drop', e => { e.preventDefault(); it.classList.remove('over'); const from = +e.dataTransfer.getData('text/plain'); movePhase(from, i) });
    L.append(it);
  });
  L.append(h('p', { class: 'muted', style: 'font-size:12px;margin:10px 4px' }, '끌어서 놓거나 ↑↓로 순서를 바꿉니다. 각 단계의 장비 움직임은 단계와 함께 옮겨집니다.'));
  F.append(h('button', { onclick: addPhase }, '+ 단계 추가'), h('button', { onclick: dupPhase }, '복제'), h('button', { class: 'danger', onclick: delPhase }, '삭제'));
}
function movePhase(from, to) {
  const ps = D().phases; if (to < 0 || to >= ps.length || from === to) return;
  mut(d => { const [p] = d.phases.splice(from, 1); d.phases.splice(to, 0, p) }, true); st.phase = to; renderAll(); seekPhaseU(to, 0.02);
}
function uniqueId(base, taken) { let id = base, n = 2; while (taken.has(id)) id = base + '_' + n++; return id }
function addPhase() {
  const ids = new Set(D().phases.map(p => p.id)); const id = uniqueId('phase', ids);
  mut(d => d.phases.splice(st.phase + 1, 0, { id, title: '새 단계', en: '', real: 10, dur: 10, goal: '', steps: [], meter: { label: '진행', type: 'progress' }, equip: [], dust: false, process: [], actions: [] }), true);
  st.phase++; renderAll(); toast('새 단계를 추가했습니다. 오른쪽에서 이름과 길이를 정하고, 「애니메이션」 탭에서 움직임을 넣으세요.');
}
function dupPhase() {
  const p = curPhase(); const ids = new Set(D().phases.map(x => x.id)); const c = clone(p); c.id = uniqueId(p.id + '_copy', ids); c.title = p.title + ' (복사본)';
  mut(d => d.phases.splice(st.phase + 1, 0, c), true); st.phase++; renderAll();
}
function delPhase() {
  const p = curPhase(); if (D().phases.length <= 1) { toast('마지막 단계는 지울 수 없습니다', true); return }
  const refs = quizRefs(p.id);
  if (!confirm(`「${p.title}」 단계를 삭제할까요?\n이 단계의 애니메이션 ${p.actions.length}개와 공사 효과 ${p.process.length}개도 함께 삭제됩니다.${refs ? `\n이 단계를 가리키는 퀴즈 ${refs}문항의 연결이 해제됩니다.` : ''}\n(되돌리기로 복구할 수 있습니다)`)) return;
  mut(d => { d.phases.splice(st.phase, 1); unlinkQuiz(d, p.id) }, true); fixSel(); renderAll();
}
function quizRefs(id) { const q = D().quiz || {}; return [...(q.general || []), ...(q.english || [])].filter(x => x.ph === id || x.sc === id).length }
function unlinkQuiz(d, id, to) { const q = d.quiz || {}; [...(q.general || []), ...(q.english || [])].forEach(x => { if (x.ph === id) x.ph = to || ''; if (x.sc === id) { if (to) x.sc = to; else delete x.sc } }) }
function inspPhase(I) {
  const p = curPhase(); if (!p) { I.append(h('div', { class: 'empty' }, '단계가 없습니다')); return }
  const P = d => d.phases[st.phase];
  const eqs = D().actors.filter(a => a.kind === 'equipment');
  I.append(h('h2', {}, `단계 ${pad2(st.phase)} · ${p.title}`), h('p', { class: 'sub' }, '교육생이 보는 단계 설명과 시간을 정합니다. 움직임은 「애니메이션」 탭에서 편집합니다.'),
    field('제목', txt(() => p.title, v => mut(d => P(d).title = v))),
    field('영문 명칭', txt(() => p.en, v => mut(d => P(d).en = v))),
    h('div', { class: 'grid2' },
      field('실제 소요 시간 (분)', num(() => p.real, v => mut(d => P(d).real = v), { min: 0, step: 1 }), '화면의 「소요 45분」, T+ 시계에 쓰입니다'),
      field('시뮬레이션 길이 (초)', num(() => p.dur, v => { if (v > 0) mut(d => P(d).dur = v) }, { min: 1, step: 0.5, after: () => renderTimeline() }), '1배속에서 이 단계가 재생되는 시간. 움직임은 비율로 따라 늘어납니다')),
    field('목표 (한 줄 설명)', txt(() => p.goal, v => mut(d => P(d).goal = v), { multi: true, rows: 2 })),
    field('안내 페이지 설명 · 시뮬레이터에서 보이는 것', txt(() => p.see, v => mut(d => { if (v.trim()) P(d).see = v; else delete P(d).see }), { multi: true, rows: 2, ph: '예: 굴삭기가 붐·암·버킷을 움직여 퍼 담고, 덤프트럭 적재함이 차오릅니다.' }), '안내 페이지의 「11단계 절차」에 표시됩니다'),
    field('세부 절차 (한 줄에 하나씩)', txt(() => (p.steps || []).join('\n'), v => mut(d => P(d).steps = v.split('\n').map(s => s.trim()).filter(Boolean)), { multi: true, rows: 4 })),
    h('div', { class: 'grid2' },
      field('계기판 이름', txt(() => p.meter?.label, v => mut(d => { P(d).meter = P(d).meter || { type: 'progress' }; P(d).meter.label = v }))),
      field('계기판 표시', sel(() => p.meter?.type || 'progress', v => mut(d => { P(d).meter = P(d).meter || { label: '' }; P(d).meter.type = v }), opts(C.METERS)))),
    h('h3', {}, '투입 장비'),
    h('div', { class: 'grid2' }, eqs.map(a => chk(() => p.equip.includes(a.id), on => mut(d => { const e = P(d).equip; const i = e.indexOf(a.id); if (on && i < 0) e.push(a.id); if (!on && i >= 0) e.splice(i, 1) }), a.name))),
    h('div', { class: 'btns' }, h('button', { class: 'sm', onclick: () => { const used = [...new Set(p.actions.map(a => a.actor))].filter(id => actorById(id)?.kind === 'equipment'); mut(d => P(d).equip = used, true) } }, '애니메이션 기준으로 자동 채우기')),
    h('div', { class: 'hint muted', style: 'font-size:12px' }, '투입 장비는 브리핑 카드에 표시되고, 자동 카메라가 이 장비들을 따라갑니다.'),
    h('h3', {}, '화면 연출'),
    chk(() => p.dust, v => mut(d => P(d).dust = v), '현장 근처를 달리는 장비 뒤로 흙먼지 날리기'),
    h('div', { class: 'f', style: 'margin-top:10px' }, h('label', {}, '자동 카메라'),
      h('div', { class: 'row' }, h('span', {}, p.camera ? `고정: 중심 (${p.camera.x}, ${p.camera.z}) · 거리 ${p.camera.d} m` : '장비를 따라감 (기본)'),
        h('button', { class: 'fix sm', onclick: () => { if (!st.sim) return; const c = st.sim.camera(); mut(d => P(d).camera = c, true); toast('지금 미리보기의 카메라 위치를 이 단계에 고정했습니다') } }, '현재 화면으로 고정'),
        p.camera ? h('button', { class: 'fix sm', onclick: () => mut(d => delete P(d).camera, true) }, '해제') : null)),
    h('h3', {}, '고급'),
    field('단계 ID (영문)', txt(() => p.id, () => { }, { mono: true, change: v => { v = v.trim(); if (!/^[a-z][a-z0-9_]*$/.test(v)) { toast('ID는 영문 소문자로 시작하고 영문 소문자·숫자·_만 쓸 수 있습니다', true); renderInspector(); return } if (D().phases.some((x, i) => x.id === v && i !== st.phase)) { toast('이미 쓰는 ID입니다', true); renderInspector(); return } const old = p.id; mut(d => { P(d).id = v; unlinkQuiz(d, old, v) }, true) } }), '퀴즈가 단계를 가리킬 때 쓰는 이름입니다. 바꾸면 퀴즈 연결도 함께 바뀝니다.'),
    h('div', { class: 'btns' }, h('button', { onclick: () => { st.tab = 'anim'; renderAll() } }, `이 단계의 애니메이션 편집 → (${p.actions.length}개)`)));
}

// ================================================================ more tools: path patterns, clipboard, rotate
// Generated route keys use crater variables so they follow the crater size.
const PATTERNS = {
  zigzag: '왕복 패스 (다짐·청소처럼 줄 맞춰 오가기)',
  perimeter: '사각형 둘레 한 바퀴 (절단선 따라)',
  shuttle: '두 지점 왕복 (첫 지점 ↔ 마지막 지점)',
  hold: '한 자리에서 대기',
};
const num3 = v => +(+v).toFixed(3);
const off = (base, m) => m === 0 ? base : `${base}${m > 0 ? '+' : '-'}${Math.abs(m)}`;
function makePattern(kind, o, keys) {
  const u0 = o.u0, u1 = o.u1, out = [];
  if (kind === 'zigzag') {
    const n = Math.max(1, Math.round(o.n)); const span = u1 - u0; const turn = span / n * 0.18;
    for (let i = 0; i < n; i++) {
      const f = n === 1 ? 0 : -o.w + 2 * o.w * i / (n - 1); const z = f === 0 ? 0 : `${num3(f)}*S`;
      const a = u0 + span * i / n, b = u0 + span * (i + 1) / n - (i < n - 1 ? turn : 0);
      const [p, q] = (i % 2 === 0) !== !!o.flip ? [off('-S', -o.m), off('S', o.m)] : [off('S', o.m), off('-S', -o.m)];
      const pa = o.axis === 'z' ? { x: z, z: p } : { x: p, z }, pb = o.axis === 'z' ? { x: z, z: q } : { x: q, z };
      out.push(Object.assign({ u: num3(a) }, pa), Object.assign({ u: num3(b), ease: 'linear' }, pb, o.reverse && i % 2 ? { rev: true } : {}));
    }
  } else if (kind === 'perimeter') {
    const c = off('S', o.m), nc = off('-S', -o.m); const pts = [[nc, nc], [c, nc], [c, c], [nc, c], [nc, nc]];
    pts.forEach((p, i) => out.push(Object.assign({ u: num3(u0 + (u1 - u0) * i / 4), x: p[0], z: p[1] }, i ? { ease: 'linear' } : {})));
  } else if (kind === 'shuttle') {
    const A = keys[0] || { x: '-S-8', z: 0 }, B = keys[keys.length - 1] || { x: '-R', z: 0 }; const n = Math.max(1, Math.round(o.n));
    for (let i = 0; i <= 2 * n; i++) { const P = i % 2 ? B : A; out.push(Object.assign({ u: num3(u0 + (u1 - u0) * i / (2 * n)), x: P.x, z: P.z }, i && i % 2 === 0 && o.reverse ? { rev: true } : {})) }
  } else if (kind === 'hold') {
    const P = keys[0] || { x: 0, z: 0 }; out.push({ u: num3(u0), x: P.x, z: P.z }, { u: num3(u1), x: P.x, z: P.z });
  }
  return out;
}
function patternPanel(a, Aa) {
  const o = Object.assign({ kind: 'zigzag', n: 4, w: 0.6, m: 4, axis: 'x', u0: 0.1, u1: 0.9, reverse: false, flip: false }, store.get('radr.editor.pattern', {}));
  const save = () => store.set('radr.editor.pattern', o);
  const box = h('div', {});
  const draw = () => {
    box.innerHTML = '';
    box.append(field('모양', sel(() => o.kind, v => { o.kind = v; save(); draw() }, opts(PATTERNS))));
    if (o.kind === 'zigzag') box.append(h('div', { class: 'grid3' },
      field('줄 수', num(() => o.n, v => { o.n = v; save() }, { min: 1, step: 1 })),
      field('폭 (×S)', num(() => o.w, v => { o.w = v; save() }, { min: 0, step: 0.05 }), '1 = 절단선까지'),
      field('방향', sel(() => o.axis, v => { o.axis = v; save() }, [['x', '좌우로 오감'], ['z', '앞뒤로 오감']]))));
    if (o.kind === 'zigzag' || o.kind === 'perimeter') box.append(field('절단선에서 바깥 여유 (m)', num(() => o.m, v => { o.m = v; save() }, { step: 0.5 }), o.kind === 'perimeter' ? '0 = 절단선 위를 정확히 지남' : '장비가 크레이터를 지나 이만큼 더 나간 뒤 돌아옴'));
    if (o.kind === 'shuttle') box.append(field('왕복 횟수', num(() => o.n, v => { o.n = v; save() }, { min: 1, step: 1 })));
    box.append(h('div', { class: 'grid2' }, field('시작 시점', num(() => o.u0, v => { o.u0 = v; save() }, { min: 0, max: 1, step: 0.01 })), field('끝 시점', num(() => o.u1, v => { o.u1 = v; save() }, { min: 0, max: 1, step: 0.01 }))));
    if (o.kind === 'zigzag' || o.kind === 'shuttle') box.append(chk(() => o.reverse, v => { o.reverse = v; save() }, '돌아올 때는 후진으로 (돌지 않고)'));
    box.append(h('div', { class: 'btns' }, h('button', { class: 'pri sm', onclick: () => {
      if (!(o.u0 < o.u1)) { toast('시작 시점이 끝 시점보다 앞서야 합니다', true); return }
      if ((a.keys || []).length > 2 && !confirm(`지금 있는 지점 ${a.keys.length}개를 새 경로로 바꿀까요? (되돌리기 가능)`)) return;
      const ks = makePattern(o.kind, o, a.keys || []);
      mut(d => { const A = Aa(d); A.keys = ks; if (A.trip) A.trip = [Math.min(A.trip[0], Math.max(0, o.u0 - 0.06)), Math.max(A.trip[1], Math.min(1, o.u1 + 0.06))] }, true);
      st.key = 0; renderAll(); toast(`경로 ${ks.length}개 지점을 만들었습니다. 번호 점을 끌어 다듬으세요.`);
    } }, '경로 만들기')));
  };
  draw();
  return h('details', {}, h('summary', {}, '경로 자동 만들기 (왕복·둘레·대기)'), h('div', { class: 'note', style: 'margin-top:6px' }, box));
}

// clipboard for actions (kept in the browser so it works across phases and reloads)
function copyActions(list) { store.set('radr.editor.clip', list); toast(`액션 ${list.length}개를 복사했습니다. 다른 단계에서 「붙여넣기」를 누르세요.`); renderList() }
function pasteActions() {
  const list = store.get('radr.editor.clip', []); if (!list.length) { toast('복사한 액션이 없습니다'); return }
  const missing = list.filter(a => !actorById(a.actor)); if (missing.length) { toast('복사한 대상 중 지금 없는 장비·인력이 있어 그 액션은 건너뜁니다', true) }
  const ok = list.filter(a => actorById(a.actor));
  mut(d => { const P = d.phases[st.phase]; ok.forEach(a => { P.actions.push(clone(a)); const ac = d.actors.find(x => x.id === a.actor); if (ac && ac.kind === 'equipment' && !P.equip.includes(a.actor)) P.equip.push(a.actor) }) }, true);
  st.act = curPhase().actions.length - 1; st.proc = null; st.key = null; renderAll(); toast(`액션 ${ok.length}개를 붙여넣었습니다`);
}
// [ and ] turn the selected parking spot or the selected route point's stop heading by 15°
function rotateSel(e) {
  if (e.key !== '[' && e.key !== ']') return false; const d15 = e.key === ']' ? 15 : -15; const norm = a => ((Math.round(a) % 360) + 540) % 360 - 180;
  const p = curPhase(); const a = st.tab === 'anim' && p && st.act !== null && st.act !== 'new' ? p.actions[st.act] : null;
  if (a && a.type === 'move' && st.key !== null && a.keys[st.key]) { mut(d => { const K = d.phases[st.phase].actions[st.act].keys[st.key]; K.a = norm((K.a ?? 0) + d15) }); toast(`지점 ${st.key + 1} 정지 방향 ${curPhase().actions[st.act].keys[st.key].a}°`); clearTimeout(nudge.t); nudge.t = setTimeout(() => renderInspector(), 300); return true }
  const ac = st.tab === 'actors' && actorById(st.actor);
  if (ac && ac.park) { mut(d => { const A = d.actors.find(x => x.id === ac.id); A.park.a = norm((A.park.a ?? 90) + d15) }); clearTimeout(nudge.t); nudge.t = setTimeout(() => renderInspector(), 300); return true }
  return false;
}

// ================================================================ drag & drop into the preview
const BASE_COLOR = { eod: '#b3a27a', loader: '#d9a21b', dump: '#5a663b', saw: '#d8662a', excavator: '#e0a526', roller: '#e39a22', mixer: '#d8d6cf', sweeper: '#e0782a', painter: '#eceae4', person: '#f0782a', cone: '#ff6a1a', barrier: '#f0b429', light: '#e0a526', box: '#7a6a52', bar: '#b8bcbe', jet: '#7c868d' };
const PALETTE = ['excavator', 'dump', 'loader', 'saw', 'roller', 'mixer', 'sweeper', 'painter', 'eod', 'person', 'cone', 'barrier', 'light', 'box'];
const TILE_ICON = { excavator: '⛏', dump: '🚚', loader: '🚜', saw: '◎', roller: '⊙', mixer: '🛢', sweeper: '🧹', painter: '🖌', eod: '🚙', person: '🧍', cone: '▲', barrier: '▭', light: '💡', box: '📦' };
const TILE_NAME = { excavator: '굴삭기', dump: '덤프트럭', loader: '휠로더', saw: '절단기', roller: '진동롤러', mixer: '믹서트럭', sweeper: '청소차', painter: '도색기', eod: 'EOD 차량', person: '작업자', cone: '라바콘', barrier: '바리케이드', light: '조명탑', box: '자재 상자' };
function newActorObj(kind, base, d) {
  const ids = new Set(d.actors.map(a => a.id)); const pre = { equipment: 'eq', person: 'crew', prop: 'prop', aircraft: 'air' }[kind];
  let n = 1; while (ids.has(pre + n)) n++; const id = pre + n;
  const label = TILE_NAME[base] || (base && C.MODELS[base] ? C.MODELS[base].label : { equipment: '새 장비', person: '새 작업자', prop: '새 소품', aircraft: '새 항공기' }[kind]);
  const same = d.actors.filter(a => a.model?.base === base).length;
  const name = same ? `${label} ${same + 1}호` : label;
  const a = { id, kind, name };
  if (kind === 'equipment') Object.assign(a, { short: name, en: '', role: '', specs: [], model: { base: base || 'loader', color: BASE_COLOR[base] || '#c9a43a', scale: 1 }, park: freePark(d), sound: 50, labelH: ['saw', 'painter'].includes(base) ? 2.2 : 4.4, ring: ['saw', 'painter'].includes(base) ? 0.45 : 1 });
  if (kind === 'person') Object.assign(a, { label: '', model: { base: 'person', color: BASE_COLOR.person } });
  if (kind === 'prop') Object.assign(a, { label: '', model: Object.assign({ base: base || 'cone', color: BASE_COLOR[base] || '#ff6a1a' }, base === 'box' ? { w: 1.2, h: 1, len: 1.2 } : {}) });
  if (base === 'gltf') Object.assign(a.model, { url: '', rotY: 0, offsetY: 0, joints: {}, wheels: [] });
  return a;
}
function freePark(d) { const eqs = d.actors.filter(a => a.kind === 'equipment' && a.park); return { x: eqs.length ? Math.max(...eqs.map(a => a.park.x)) + 9 : -40, z: 40, a: 90 } }
const STAGING_Z = 33; // equipment dropped behind this line (the staging area) gets a new parking spot instead of a work position
const kindOfPl = pl => pl.base ? C.MODELS[pl.base].kind : (actorById(pl.actor) || {}).kind;
function dropAt(pl, pos) {
  let id = pl.actor, how = '';
  const s = simState(); const u = s && s.phase === st.phase ? r3(s.u) : 0.5;
  mut(d => {
    if (pl.base) { const a = newActorObj(C.MODELS[pl.base].kind, pl.base, d); d.actors.push(a); id = a.id }
    const A = d.actors.find(x => x.id === id);
    if (A.kind === 'equipment' && pos.z > STAGING_Z) { A.park = { x: r3(pos.x), z: r3(pos.z), a: A.park?.a ?? 90 }; how = 'park'; return }
    const P = d.phases[st.phase]; const pt = { x: fmtPos(pos.x), z: fmtPos(pos.z) };
    const mv = P.actions.find(x => x.actor === id && x.type === 'move');
    if (mv) { mv.keys.push(Object.assign({ u }, pt)); mv.keys.sort((x, y) => x.u - y.u); how = 'key' }
    else if (A.kind === 'equipment') { P.actions.push({ actor: id, type: 'move', trip: [0, 1], keys: [Object.assign({ u: 0.15 }, pt), Object.assign({ u: 0.85 }, pt)] }); if (!P.equip.includes(id)) P.equip.push(id); how = 'new' }
    else { P.actions.push({ actor: id, type: 'move', keys: [Object.assign({ u: 0 }, pt), Object.assign({ u: 1 }, pt)] }); how = 'new' }
  }, true);
  const A = actorById(id); st.actor = id;
  if (how === 'park') { toast(`${A.name}: 대기 위치를 옮겼습니다`); st.tab = 'actors'; renderAll(); return }
  st.tab = 'anim'; st.proc = null; const P = curPhase();
  st.act = P.actions.findIndex(x => x.actor === id && x.type === 'move');
  st.key = Math.max(0, P.actions[st.act].keys.findIndex(k => k.u === u));
  renderAll();
  toast(how === 'key' ? `${A.name}: 이 단계 경로에 지점을 추가했습니다` : A.kind === 'equipment' ? `${A.name}: 단계 ${pad2(st.phase)}에 출동해 그 자리에서 작업하도록 넣었습니다. 번호 점을 끌어 경로를 다듬으세요.` : `${A.name}: 단계 ${pad2(st.phase)} 동안 그 자리에 나타납니다`);
}
function startDrag(e, pl, label) {
  if (e.button !== 0) return;
  const el = e.currentTarget, x0 = e.clientX, y0 = e.clientY, fr = $('#preview'); let moved = false, ghostEl = null, last = null;
  el.setPointerCapture(e.pointerId);
  const move = ev => {
    if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
    if (!moved) { moved = true; fr.style.pointerEvents = 'none'; ghostEl = h('div', { class: 'dragGhost' }, h('b', {}, label), h('span', {})); document.body.append(ghostEl) }
    ghostEl.style.transform = `translate(${ev.clientX + 14}px,${ev.clientY + 10}px)`;
    const r = fr.getBoundingClientRect(); const inside = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
    last = inside && st.sim ? st.sim.screenToGround(ev.clientX - r.left, ev.clientY - r.top) : null;
    if (st.sim) st.sim.ghost(last);
    ghostEl.classList.toggle('ok', !!last);
    ghostEl.lastChild.textContent = last ? (last.z > STAGING_Z && kindOfPl(pl) === 'equipment' ? ' · 대기 위치로' : ` · 단계 ${pad2(st.phase)}에 배치 (x ${last.x.toFixed(1)}, z ${last.z.toFixed(1)})`) : ' · 미리보기 위에 놓으세요';
  };
  const up = () => {
    el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
    fr.style.pointerEvents = ''; if (ghostEl) ghostEl.remove(); if (st.sim) st.sim.ghost(null);
    if (!moved) { if (pl.click) pl.click(); return }
    el.dataset.dragged = '1'; setTimeout(() => delete el.dataset.dragged, 60);
    if (last) dropAt(pl, last);
  };
  el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
}
function paletteBox(withActors) {
  const tiles = PALETTE.map(base => {
    const t = h('div', { class: 'tile', 'data-base': base, title: `${C.MODELS[base].label} — 미리보기로 끌어 놓으세요 (클릭하면 목록에만 추가)` }, h('i', {}, TILE_ICON[base] || '■'), h('span', {}, TILE_NAME[base]));
    t.addEventListener('pointerdown', e => startDrag(e, { base, click: () => { mut(d => d.actors.push(newActorObj(C.MODELS[base].kind, base, d)), true); st.actor = D().actors.at(-1).id; st.tab = 'actors'; renderAll(); toast('추가했습니다. 다음에는 미리보기로 끌어 놓으면 원하는 자리에 바로 배치됩니다.') } }, TILE_NAME[base]));
    return t;
  });
  const chips = withActors ? D().actors.filter(a => a.kind !== 'aircraft').map(a => {
    const c = h('span', { class: 'chip', 'data-actor': a.id, title: '미리보기로 끌어 놓으면 이 단계에 그 자리로 등장합니다' }, h('i', { style: `background:${a.model?.color || '#888'}` }), a.short || a.name);
    c.addEventListener('pointerdown', e => startDrag(e, { actor: a.id }, a.name)); return c;
  }) : null;
  return h('details', { class: 'palette', open: store.get('radr.editor.palette', true), ontoggle: e => store.set('radr.editor.palette', e.target.open) },
    h('summary', {}, '끌어다 놓기 · 미리보기 위로 끌어 배치'),
    h('div', { class: 'tiles' }, tiles),
    chips ? h('div', { class: 'chips' }, h('span', { class: 'muted', style: 'font-size:11.5px;width:100%' }, '있는 장비·인력 등장시키기'), chips) : null,
    h('div', { class: 'muted', style: 'font-size:11.5px;margin-top:6px' }, `놓으면 지금 단계(${pad2(st.phase)} ${curPhase() ? curPhase().title : ''})에 배치됩니다. 장비를 뒤쪽 대기 지역에 놓으면 대기 위치가 바뀝니다.`));
}

// ================================================================ 장비·인력 (actors)
const KIND_ORDER = ['equipment', 'person', 'prop', 'aircraft'];
function listActors(L, F) {
  L.append(paletteBox(false));
  KIND_ORDER.forEach(kind => {
    const list = D().actors.filter(a => a.kind === kind); if (!list.length) return;
    L.append(h('div', { class: 'grp' }, h('span', {}, `${C.KINDS[kind]} ${list.length}`)));
    list.forEach(a => { const it = h('div', { class: 'item' + (st.actor === a.id ? ' on' : ''), title: '클릭: 편집 · 미리보기로 끌기: 지금 단계에 배치', onclick: () => { if (it.dataset.dragged) return; st.actor = a.id; renderAll(); if (st.sim && a.kind === 'equipment') st.sim.focus(a.id) } },
      h('span', { class: 'dot', style: `background:${a.model?.color || '#888'}` }), h('span', { class: 't' }, a.name || a.id), h('span', { class: 'n' }, a.id)); it.addEventListener('pointerdown', e => startDrag(e, { actor: a.id }, a.name)); L.append(it) });
  });
  F.append(h('button', { onclick: () => addActor('equipment') }, '+ 장비'), h('button', { onclick: () => addActor('person') }, '+ 인력'), h('button', { onclick: () => addActor('prop') }, '+ 소품'),
    h('button', { onclick: () => addActor('equipment', 'gltf') }, '+ 3D 모델 파일'));
}
function addActor(kind, base) {
  const a = newActorObj(kind, base, D()); const id = a.id;
  mut(d => d.actors.push(a), true); st.actor = id; renderAll();
  toast(kind === 'equipment' ? '장비를 추가했습니다. 대기 지역에 세워지며, 「애니메이션」 탭에서 움직임을 넣을 수 있습니다.' : kind === 'person' ? '작업자를 추가했습니다. 사람은 이동 경로가 있는 동안에만 화면에 나타납니다.' : '추가했습니다.');
  if (base === 'gltf') setTimeout(() => $('#fileModel').click(), 200);
}
function delActor() {
  const a = actorById(st.actor); if (!a) return;
  const n = D().phases.reduce((s, p) => s + p.actions.filter(x => x.actor === a.id).length, 0);
  if (!confirm(`「${a.name}」을(를) 삭제할까요?\n이 대상의 애니메이션 ${n}개도 함께 삭제됩니다. (되돌리기로 복구할 수 있습니다)`)) return;
  mut(d => { d.actors = d.actors.filter(x => x.id !== a.id); d.phases.forEach(p => { p.actions = p.actions.filter(x => x.actor !== a.id); p.equip = p.equip.filter(x => x !== a.id) }) }, true);
  st.actor = null; fixSel(); renderAll();
}
function inspActor(I) {
  const a = actorById(st.actor);
  if (!a) { I.append(h('h2', {}, '장비·인력'), h('p', { class: 'sub' }, '왼쪽 목록에서 고르거나, 미리보기에서 장비를 클릭하세요. 아래 버튼으로 새로 추가할 수 있습니다.'),
    h('div', { class: 'note' }, h('b', {}, '실사 3D 모델 쓰기 · '), 'GLB/glTF 파일(예: Sketchfab, 제조사 제공 모델)을 「+ 3D 모델 파일」로 올리면 장비로 쓸 수 있습니다. 붐·버킷처럼 움직이는 부품은 파일 안의 부품 이름을 골라 관절로 연결합니다.')); return }
  const A = d => d.actors.find(x => x.id === a.id);
  const m = a.model || {};
  const bases = Object.entries(C.MODELS).filter(([k, v]) => v.kind === a.kind || (a.kind === 'aircraft' && k === 'gltf'));
  const usedIn = D().phases.map((p, i) => [i, p.actions.filter(x => x.actor === a.id).length]).filter(x => x[1]);
  I.append(h('h2', {}, a.name || a.id), h('p', { class: 'sub' }, `${C.KINDS[a.kind]} · ID ${a.id}` + (usedIn.length ? ` · 등장 단계 ${usedIn.map(x => pad2(x[0])).join(', ')}` : ' · 아직 움직임이 없습니다')),
    field('이름', txt(() => a.name, v => mut(d => A(d).name = v))));
  if (a.kind === 'equipment') I.append(
    h('div', { class: 'grid2' }, field('화면 라벨 (약칭)', txt(() => a.short, v => mut(d => A(d).short = v))), field('영문 명칭', txt(() => a.en, v => mut(d => A(d).en = v)))),
    field('역할 설명', txt(() => a.role, v => mut(d => A(d).role = v), { multi: true, rows: 2 })),
    h('h3', {}, '제원 (장비 카드에 표시)'), specTable(a, A));
  else I.append(field('화면 라벨', txt(() => a.label, v => mut(d => A(d).label = v), { ph: '비워 두면 라벨 없음' })));
  I.append(h('h3', {}, '3D 모델'),
    field('모델 종류', sel(() => m.base, v => mut(d => { A(d).model.base = v; if (v === 'gltf') Object.assign(A(d).model, { url: A(d).model.url || '', joints: A(d).model.joints || {}, wheels: A(d).model.wheels || [] }) }, true), bases.map(([k, v]) => [k, v.label]))),
    h('div', { class: 'grid2' }, field(a.kind === 'person' ? '조끼 색' : '색상', colorIn(() => m.color, v => mut(d => A(d).model.color = v))),
      m.base !== 'person' ? field('크기 배율', slider(() => m.scale ?? 1, v => mut(d => A(d).model.scale = v), { min: 0.3, max: 3, step: 0.05 })) : null));
  if (['bar', 'box'].includes(m.base)) I.append(h('div', { class: 'grid3' }, field('폭 (m)', exprIn(() => m.w, v => mut(d => A(d).model.w = v))), field('높이 (m)', exprIn(() => m.h, v => mut(d => A(d).model.h = v))), field('길이 (m)', exprIn(() => m.len, v => mut(d => A(d).model.len = v)))));
  if (m.base === 'gltf') I.append(gltfPanel(a, A));
  else if (a.kind === 'equipment') I.append(h('div', { class: 'note' }, h('b', {}, '실사 모델로 바꾸기 · '), '블렌더 등에서 만든 GLB 파일로 이 장비의 모습만 바꿉니다. 색·크기와 지금까지 만든 애니메이션은 그대로 쓰이며, 붐·버킷·바퀴는 부품 이름으로 자동 연결됩니다. 이 장비를 고른 채 .glb 파일을 미리보기에 끌어 놓아도 됩니다.',
    h('div', { class: 'btns' }, h('button', { class: 'sm', onclick: () => { st.replaceFor = a.id; $('#fileModel').click() } }, '실사 3D 모델로 교체 (GLB)…'))));
  if (a.kind === 'equipment') {
    I.append(h('h3', {}, '대기 위치 (장비 대기 지역)'),
      h('div', { class: 'grid3' }, field('x (m)', num(() => a.park?.x, v => mut(d => A(d).park.x = v))), field('z (m)', num(() => a.park?.z, v => mut(d => A(d).park.z = v))), field('방향 (°)', num(() => a.park?.a, v => mut(d => A(d).park.a = v)))),
      h('div', { class: 'btns' }, h('button', { class: 'sm', onclick: () => pick().then(p => mut(d => { A(d).park.x = p.x; A(d).park.z = p.z }, true)).catch(() => { }) }, '🎯 미리보기에서 위치 찍기')),
      h('div', { class: 'hint muted', style: 'font-size:12px' }, '미리보기의 「대기 위치」 점을 끌거나, 방향키로 0.1 m씩 옮길 수 있습니다.'),
      h('h3', {}, '소리·표시'),
      h('div', { class: 'grid2' }, field('엔진음 높이 (Hz)', slider(() => a.sound ?? 50, v => mut(d => A(d).sound = v), { min: 20, max: 140, step: 1 })),
        field('작업 소리', sel(() => a.tool || '', v => mut(d => { if (v) A(d).tool = v; else delete A(d).tool }), [['', '없음'], ['saw', '절단 소리'], ['vib', '진동 소리']]))),
      h('div', { class: 'grid2' }, field('라벨 높이 (m)', num(() => a.labelH ?? 4.4, v => mut(d => A(d).labelH = v), { step: 0.1 })), field('선택 링 크기', num(() => a.ring ?? 1, v => mut(d => A(d).ring = v), { step: 0.05 }))),
      chk(() => a.dust !== false, v => mut(d => { if (v) delete A(d).dust; else A(d).dust = false }), '주행할 때 흙먼지 날리기'));
  }
  if (a.kind === 'person') I.append(h('div', { class: 'note' }, '사람은 「애니메이션」 탭에서 이동 경로를 넣은 구간에만 나타납니다. 수신호·도구 들기 같은 자세는 「자세」 액션으로 지정합니다.'));
  I.append(h('h3', {}, '관리'), h('div', { class: 'btns' },
    h('button', { onclick: () => { st.tab = 'anim'; if (usedIn.length) st.phase = usedIn[0][0]; renderAll() } }, '애니메이션 편집 →'),
    h('button', { title: 'Ctrl+D', onclick: dupActor }, '복제'),
    h('button', { class: 'danger', onclick: delActor }, '삭제')),
    field('ID (영문, 고급)', txt(() => a.id, () => { }, { mono: true, change: v => renameActor(a.id, v.trim()) }), '바꾸면 애니메이션·투입 장비 연결도 함께 바뀝니다.'));
}
function renameActor(old, v) {
  if (v === old) return;
  if (!/^[a-z][a-z0-9_]*$/.test(v)) { toast('ID는 영문 소문자로 시작하고 영문 소문자·숫자·_만 쓸 수 있습니다', true); renderInspector(); return }
  if (actorById(v)) { toast('이미 쓰는 ID입니다', true); renderInspector(); return }
  mut(d => { d.actors.find(x => x.id === old).id = v; d.phases.forEach(p => { p.actions.forEach(x => { if (x.actor === old) x.actor = v }); p.equip = p.equip.map(x => x === old ? v : x) }) }, true);
  st.actor = v; renderAll();
}
function specTable(a, A) {
  const rows = (a.specs || []).map((s, i) => h('tr', {},
    h('td', {}, txt(() => s[0], v => mut(d => A(d).specs[i][0] = v))), h('td', {}, txt(() => s[1], v => mut(d => A(d).specs[i][1] = v))),
    h('td', { style: 'width:30px' }, h('button', { class: 'sm ghost', onclick: () => mut(d => A(d).specs.splice(i, 1), true) }, '✕'))));
  return h('div', {}, h('table', { class: 'keys' }, h('tr', {}, h('th', {}, '항목'), h('th', {}, '값'), h('th', {})), rows),
    h('button', { class: 'sm', style: 'margin-top:6px', onclick: () => mut(d => { (A(d).specs = A(d).specs || []).push(['', '']) }, true) }, '+ 제원 줄 추가'));
}

// ---- imported 3D models (GLB) ----
const IDB = { db: null,
  open() { return this.db || (this.db = new Promise((res, rej) => { const r = indexedDB.open('radr-editor', 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })) },
  async put(k, v) { const db = await this.open(); return new Promise((res, rej) => { const tx = db.transaction('files', 'readwrite'); tx.objectStore('files').put(v, k); tx.oncomplete = res; tx.onerror = () => rej(tx.error) }) },
  async all() { const db = await this.open(); return new Promise((res, rej) => { const out = {}; const tx = db.transaction('files'); const c = tx.objectStore('files').openCursor(); c.onsuccess = () => { const x = c.result; if (x) { out[x.key] = x.value; x.continue() } else res(out) }; c.onerror = () => rej(c.error) }) },
  async del(k) { const db = await this.open(); return new Promise(res => { const tx = db.transaction('files', 'readwrite'); tx.objectStore('files').delete(k); tx.oncomplete = res }) }
};
const pending = {}; // path -> ArrayBuffer of model files not yet on GitHub
async function restorePending() { try { const all = await IDB.all(); for (const [k, v] of Object.entries(all)) { pending[k] = v; window.RADR_EDITOR_BLOBS[k] = URL.createObjectURL(new Blob([v])) } } catch (e) { console.warn(e) } }
async function storeModel(f) {
  if (f.size > 25 * 1024 * 1024) { toast('파일이 25MB보다 큽니다. 웹에서 빨리 열리도록 모델을 가볍게(폴리곤·텍스처 축소) 만든 뒤 올리세요.', true); return null }
  if (/\.gltf$/i.test(f.name)) { toast('텍스처가 따로 있는 .gltf 대신, 한 파일로 묶인 .glb로 내보내서 올려 주세요. (블렌더: 파일 → 내보내기 → glTF 2.0 → 형식 「glTF Binary (.glb)」)', true); return null }
  const buf = await f.arrayBuffer(); const safe = f.name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-'); const path = 'models/' + safe;
  pending[path] = buf; window.RADR_EDITOR_BLOBS[path] = URL.createObjectURL(new Blob([buf])); IDB.put(path, buf).catch(() => { });
  await listNodes(path);
  return path;
}
$('#fileModel').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; const a = actorById(st.replaceFor || st.actor); st.replaceFor = null; if (!f || !a) return;
  const path = await storeModel(f); if (!path) return;
  const linked = a.model.base === 'gltf' && Object.values(a.model.joints || {}).some(j => j.node);
  if (a.model.base !== 'gltf' || !linked) { await replaceWithModel(a.id, path); return }
  mut(d => { const A = d.actors.find(x => x.id === a.id); A.model.url = path }, true);
  toast(`「${f.name}」을(를) 불러왔습니다. 「${PUB()}」 때 함께 올라갑니다.`);
});
// drag files from the desktop: a .glb becomes a new machine where it is dropped, a .json scenario is loaded
function watchDrops(win) {
  if (win.__radrDrops) return; win.__radrDrops = true;
  const isFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  win.addEventListener('dragover', e => { if (!isFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; $('#dropHint').hidden = false });
  win.addEventListener('dragleave', e => { if (!e.relatedTarget) $('#dropHint').hidden = true });
  win.addEventListener('drop', e => {
    if (!isFiles(e)) return; e.preventDefault(); $('#dropHint').hidden = true;
    const inFrame = win !== window; const pos = inFrame && st.sim ? st.sim.screenToGround(e.clientX, e.clientY) : null;
    dropFiles([...e.dataTransfer.files], pos);
  });
}
async function dropFiles(files, pos) {
  for (const f of files) {
    if (/\.(glb|gltf)$/i.test(f.name)) {
      const path = await storeModel(f); if (!path) continue;
      const sel = st.tab === 'actors' && actorById(st.actor);
      if (sel && sel.kind === 'equipment' && confirm(`선택한 「${sel.name}」의 모습을 「${f.name}」(으)로 바꿀까요?\n색·크기·애니메이션은 그대로 쓰입니다.\n\n[취소]를 누르면 새 장비로 추가합니다.`)) { await replaceWithModel(sel.id, path); continue }
      const name = f.name.replace(/\.(glb|gltf)$/i, '').replace(/[_-]+/g, ' ').trim() || '3D 모델';
      const { r, base, patch } = await rigFor(path, null);
      mut(d => { const a = newActorObj('equipment', 'gltf', d); Object.assign(a.model, { url: path }, patch); a.name = a.short = name; d.actors.push(a) }, true);
      toast(rigReport(r, base));
      const id = D().actors.at(-1).id;
      if (pos) dropAt({ actor: id }, pos); else { st.tab = 'actors'; st.actor = id; renderAll() }
      toast(`「${f.name}」을(를) 장비로 추가했습니다. 「장비·인력」 탭에서 붐·버킷을 연결하고, G·R·S로 위치·방향·크기를 맞추세요.`);
    } else if (/\.json$/i.test(f.name)) {
      if (!confirm(`「${f.name}」 시나리오 파일을 불러올까요? 지금 편집 중인 내용은 되돌리기로 복구할 수 있습니다.`)) continue;
      try { const d = JSON.parse(await f.text()); if (!d.phases || !d.actors) throw new Error('RADR 시나리오 파일이 아닙니다'); mut(x => { Object.keys(x).forEach(k => delete x[k]); Object.assign(x, d) }, true); fixSel(); renderAll(); toast('시나리오 파일을 불러왔습니다') } catch (er) { toast('불러오지 못했습니다: ' + er.message, true) }
    } else toast(`「${f.name}」: .glb(3D 모델) 또는 .json(시나리오)만 놓을 수 있습니다`, true);
  }
}
watchDrops(window);
function listNodes(url) {
  return new Promise(res => {
    if (!window.THREE || !THREE.GLTFLoader) return res([]);
    const src = window.RADR_EDITOR_BLOBS[url] || '../sim/' + url;
    new THREE.GLTFLoader().load(src, g => {
      const names = [], parents = {}, size = {}; const b = new THREE.Box3(), v = new THREE.Vector3(); g.scene.updateMatrixWorld(true);
      g.scene.traverse(o => { if (!o.name || o === g.scene) return; names.push(o.name); parents[o.name] = o.parent && o.parent !== g.scene ? o.parent.name : '';
        b.setFromObject(o); if (!b.isEmpty()) { b.getSize(v); size[o.name] = Math.max(v.x, v.y, v.z) / 2 } });
      st.nodes[url] = names; st.nodeInfo[url] = { parents, size }; res(names) }, undefined, () => { st.nodes[url] = []; res([]) });
  });
}
// connect a model's parts by name; joints keep the built-in names of `base` so its animations keep working
async function rigFor(path, base) {
  const names = st.nodes[path] || await listNodes(path); const info = st.nodeInfo[path] || {};
  if (!base || base === 'gltf') base = C.guessBase(names);
  const r = C.autoRig(names, base, info.parents);
  const rs = r.wheels.map(n => (info.size || {})[n]).filter(x => x > 0.05 && x < 3);
  return { r, base, patch: { joints: r.joints, wheels: r.wheels, wheelR: rs.length ? r3(rs.reduce((x, y) => x + y, 0) / rs.length) : 0.5, spins: r.spins, shows: r.shows, prevBase: base } };
}
function rigReport(r, base) {
  const lbl = k => (r.joints[k] && r.joints[k].label) || k;
  const parts = [r.found.map(lbl).join('·'), r.wheels.length ? `바퀴 ${r.wheels.length}개` : '', Object.keys(r.spins).concat(Object.keys(r.shows)).join('·')].filter(Boolean);
  return `${C.MODELS[base] ? C.MODELS[base].label + ' 기준 · ' : ''}${parts.length ? '연결: ' + parts.join(' · ') : '이름으로 연결된 부품 없음'}${r.missing.length ? ` · 못 찾음: ${r.missing.map(lbl).join('·')} (아래에서 부품을 직접 고르세요)` : ''}`;
}
// swap a built-in machine for a real 3D model, keeping its colour, size and all of its animations
async function replaceWithModel(id, path) {
  const a = actorById(id); if (!a) return;
  const from = a.model.base === 'gltf' ? a.model.prevBase : a.model.base;
  const { r, base, patch } = await rigFor(path, from);
  mut(d => { const A = d.actors.find(x => x.id === id); A.model = Object.assign({ base: 'gltf', url: path, color: A.model.color, scale: A.model.scale ?? 1, rotY: 0, offsetY: 0 }, patch) }, true);
  st.actor = id; st.tab = 'actors'; renderAll();
  toast(`「${a.name}」을(를) 실사 모델로 바꿨습니다. ${rigReport(r, base)}`);
}
function gltfPanel(a, A) {
  const m = a.model; const wrap = h('div', {});
  const names = st.nodes[m.url];
  if (m.url && !names) listNodes(m.url).then(() => renderInspector());
  const nodeOpts = [['', '(부품 선택)'], ...(names || []).map(n => [n, n])];
  wrap.append(
    field('모델 파일', h('div', { class: 'row' }, h('span', { class: 'mono', style: 'font-size:12.5px' }, m.url || '(아직 없음)'), h('button', { class: 'fix', onclick: () => $('#fileModel').click() }, m.url ? '파일 바꾸기' : 'GLB 파일 선택')),
      pending[m.url] ? '이 파일은 아직 사이트에 없습니다. 「사이트에 반영」을 누르면 함께 올라갑니다.' : 'docs/sim/models/ 폴더에 있는 파일입니다.'),
    h('div', { class: 'grid2' }, field('방향 보정 (°)', num(() => m.rotY ?? 0, v => mut(d => A(d).model.rotY = v), { step: 90 }), '앞쪽이 +x(오른쪽)를 보게 맞추세요'), field('높이 보정 (m)', num(() => m.offsetY ?? 0, v => mut(d => A(d).model.offsetY = v), { step: 0.05 }))),
    h('h3', {}, '움직이는 부품 → 관절'),
    h('p', { class: 'sub' }, '파일 안 부품(노드)을 골라 관절 이름을 붙이면, 애니메이션 탭의 「관절 움직임」에서 키프레임으로 움직일 수 있습니다.'),
    h('div', { class: 'btns' }, h('button', { class: 'sm', disabled: !m.url, title: 'Boom, Arm, Bucket, Wheel… 같은 부품 이름(한글 붐·암·버킷·바퀴도 가능)으로 관절과 바퀴를 찾아 연결', onclick: async () => {
      const { r, base, patch } = await rigFor(m.url, m.prevBase); mut(d => Object.assign(A(d).model, patch), true); toast(rigReport(r, base)) } }, '부품 이름으로 자동 연결'),
      m.prevBase && C.MODELS[m.prevBase] ? h('span', { class: 'muted', style: 'font-size:12px' }, `기준: ${C.MODELS[m.prevBase].label} (기존 애니메이션과 같은 관절 이름)`) : null));
  const js = m.joints || {};
  Object.entries(js).forEach(([k, j]) => wrap.append(h('div', { class: 'note', style: 'padding:8px' },
    h('div', { class: 'grid2' }, field('관절 이름 (영문)', txt(() => k, () => { }, { mono: true, change: v => { v = v.trim(); if (!/^[a-zA-Z]\w*$/.test(v) || js[v]) { toast('영문 이름을 쓰고, 다른 관절과 겹치지 않게 하세요', true); renderInspector(); return } mut(d => { const J = A(d).model.joints; J[v] = J[k]; delete J[k]; d.phases.forEach(p => p.actions.forEach(x => { if (x.actor === a.id && x.joint === k) x.joint = v })) }, true) } })),
      field('표시 이름', txt(() => j.label, v => mut(d => A(d).model.joints[k].label = v)))),
    h('div', { class: 'grid3' }, field('부품', sel(() => j.node, v => mut(d => A(d).model.joints[k].node = v), nodeOpts)), field('축', sel(() => j.axis || 'z', v => mut(d => A(d).model.joints[k].axis = v), [['x', 'x'], ['y', 'y'], ['z', 'z']])),
      field('종류', sel(() => j.unit || 'deg', v => mut(d => A(d).model.joints[k].unit = v), [['deg', '회전 (°)'], ['m', '이동 (m)']]))),
    h('div', { class: 'grid3' }, field('최소', num(() => j.min ?? -90, v => mut(d => A(d).model.joints[k].min = v))), field('최대', num(() => j.max ?? 90, v => mut(d => A(d).model.joints[k].max = v))), field('정지값', num(() => j.rest ?? 0, v => mut(d => A(d).model.joints[k].rest = v)))),
    h('button', { class: 'sm danger', onclick: () => mut(d => delete A(d).model.joints[k], true) }, '이 관절 삭제'))));
  wrap.append(h('button', { class: 'sm', onclick: () => { let n = 1; while (js['joint' + n]) n++; mut(d => { (A(d).model.joints = A(d).model.joints || {})['joint' + n] = { label: '관절 ' + n, node: '', axis: 'z', unit: 'deg', min: -90, max: 90, rest: 0 } }, true) } }, '+ 관절 추가'),
    h('h3', {}, '바퀴'),
    field('바퀴 부품 (Ctrl 누르고 여러 개 선택)', (() => { const s = h('select', { multiple: true, size: Math.min(6, Math.max(3, (names || []).length)) }, (names || []).map(n => h('option', { value: n, selected: (m.wheels || []).includes(n) }, n))); s.addEventListener('change', () => mut(d => A(d).model.wheels = [...s.selectedOptions].map(o => o.value))); return s })(), '주행 거리만큼 z축으로 굴러갑니다'),
    field('바퀴 반지름 (m)', num(() => m.wheelR ?? 0.5, v => mut(d => A(d).model.wheelR = v), { step: 0.05 })));
  return wrap;
}

// ================================================================ 애니메이션 (actions & site effects per phase)
const ACT_ICON = { move: '➜', joint: '⟲', spin: '⚙', show: '◐', emit: '☁', vibrate: '≋', pose: '🧍' };
function actionSummary(a) {
  if (a.type === 'move') return `${(a.keys || []).length}개 지점${a.trip ? ' · 출동/복귀' : ''}`;
  if (a.type === 'joint') { const ac = actorById(a.actor); const j = ac && C.jointsOf(ac)[a.joint]; return `${j ? j.label : a.joint}${a.repeat > 1 ? ` · ${a.repeat}회 반복` : ''}` }
  if (a.type === 'spin') return `${a.joint} · ${a.rpm} rpm`;
  if (a.type === 'show') return `${a.target}${a.blink ? ' · 깜박임' : ''}`;
  if (a.type === 'emit') return `${a.at || 'body'}`;
  if (a.type === 'pose') return C.POSES[a.pose] || a.pose;
  if (a.type === 'vibrate') return `${a.freq || 90} Hz`;
  return '';
}
function listAnim(L, F) {
  const p = curPhase(); if (!p) return;
  L.append(paletteBox(true));
  L.append(field('단계', sel(() => st.phase, v => { st.phase = +v; st.act = null; st.proc = null; st.key = null; seekPhaseU(st.phase, 0.02); renderAll() }, D().phases.map((x, i) => [i, `${pad2(i)} ${x.title}`]))));
  L.append(h('div', { class: 'grp' }, h('span', {}, '현장 공사 효과')));
  if (!p.process.length) L.append(h('div', { class: 'muted', style: 'font-size:12px;margin:0 6px 6px' }, '없음'));
  p.process.forEach((pr, i) => L.append(h('div', { class: 'item act' + (st.proc === i ? ' on' : ''), onclick: () => { st.proc = i; st.act = null; st.key = null; seekPhaseU(st.phase, pr.keys?.[0]?.[0] ?? 0); renderAll() } },
    h('span', { class: 'n' }, '▦'), h('span', { class: 't' }, C.EFFECTS[pr.effect] || pr.effect))));
  const byActor = new Map(); p.actions.forEach((a, i) => { if (!byActor.has(a.actor)) byActor.set(a.actor, []); byActor.get(a.actor).push([a, i]) });
  [...byActor.keys()].sort((x, y) => KIND_ORDER.indexOf(actorById(x)?.kind) - KIND_ORDER.indexOf(actorById(y)?.kind)).forEach(id => {
    const ac = actorById(id);
    L.append(h('div', { class: 'grp' }, h('span', {}, (ac ? ac.name : id + ' (없는 대상)')), h('span', { class: 'row fix', style: 'gap:4px' }, h('button', { class: 'sm ghost', title: '이 대상의 이 단계 액션을 모두 복사', onclick: () => copyActions(byActor.get(id).map(([a]) => clone(a))) }, '모두 복사'), h('span', { class: 'badge' }, ac ? C.KINDS[ac.kind] : '!'))));
    byActor.get(id).forEach(([a, i]) => L.append(h('div', { class: 'item act' + (st.act === i ? ' on' : ''), onclick: () => { st.act = i; st.proc = null; st.key = null; st.actor = a.actor; const u = a.type === 'move' ? (a.keys?.[0]?.u ?? 0) : (a.from ?? 0); seekPhaseU(st.phase, u + 0.001); renderAll() } },
      h('span', { class: 'n' }, ACT_ICON[a.type] || '•'), h('span', { class: 't' }, C.ACTIONS[a.type] || a.type), h('span', { class: 'm' }, actionSummary(a)))));
  });
  if (!p.actions.length) L.append(h('div', { class: 'empty' }, '이 단계에는 아직 움직임이 없습니다.\n아래 「+ 액션 추가」로 시작하세요.'));
  F.append(h('button', { class: 'pri', onclick: () => { st.act = 'new'; st.proc = null; renderInspector() } }, '+ 액션 추가'), h('button', { onclick: addProcess }, '+ 공사 효과'),
    h('button', { onclick: dupAction, disabled: st.act === null || st.act === 'new' }, '복제'),
    h('button', { title: '고른 액션을 복사 (다른 단계에 붙여넣기)', disabled: st.act === null || st.act === 'new', onclick: () => copyActions([clone(curPhase().actions[st.act])]) }, '복사'),
    h('button', { title: '복사한 액션을 이 단계에 붙여넣기', disabled: !store.get('radr.editor.clip', []).length, onclick: pasteActions }, `붙여넣기${store.get('radr.editor.clip', []).length ? ' (' + store.get('radr.editor.clip', []).length + ')' : ''}`), h('button', { class: 'danger', onclick: delSelected, disabled: st.act === null && st.proc === null }, '삭제'));
}
function addProcess() {
  const used = new Set(curPhase().process.map(x => x.effect)); const eff = Object.keys(C.EFFECTS).find(e => !used.has(e)) || 'exc';
  mut(d => d.phases[st.phase].process.push({ effect: eff, keys: [[0.1, 0], [0.9, 1]] }), true); st.proc = curPhase().process.length - 1; st.act = null; renderAll();
}
function dupAction() { const p = curPhase(); const a = p.actions[st.act]; if (!a) return; mut(d => d.phases[st.phase].actions.splice(st.act + 1, 0, clone(a)), true); st.act++; renderAll() }
function delSelected() {
  if (st.act !== null && st.act !== 'new') { mut(d => d.phases[st.phase].actions.splice(st.act, 1), true); st.act = null }
  else if (st.proc !== null) { mut(d => d.phases[st.phase].process.splice(st.proc, 1), true); st.proc = null }
  st.key = null; renderAll();
}
function defaultAction(type, actor) {
  const s = simState(); const u = s && s.phase === st.phase ? r3(s.u) : 0.1;
  const from = Math.min(u, 0.8), to = Math.min(1, from + 0.3);
  if (type === 'move') {
    const ac = actorById(actor); const k = (uu, x, z) => ({ u: uu, x, z });
    return { actor, type, ...(ac.kind === 'equipment' ? { trip: [0, 1] } : {}), keys: ac.kind === 'equipment' ? [k(0.15, '-S-8', 0), k(0.85, '-S-8', 0)] : [k(0.1, '-S-6', 4), k(0.9, '-S-6', 4)] };
  }
  if (type === 'joint') { const ac = actorById(actor); const js = C.jointsOf(ac); const j = Object.keys(js).find(k => !C.COMMON_JOINTS[k]) || 'pitch'; const def = js[j]; return { actor, type, joint: j, from, to, keys: [[0, def.rest], [0.5, def.rest], [1, def.rest]] } }
  if (type === 'spin') return { actor, type, joint: C.spinsOf(actorById(actor))[0], from, to, rpm: 120 };
  if (type === 'show') return { actor, type, target: C.showsOf(actorById(actor))[0], from, to };
  if (type === 'emit') return { actor, type, at: 'body', from, to, rate: 12, color: '#a39783', size: [0.6, 3], life: 2, spread: 1.5 };
  if (type === 'vibrate') return { actor, type, from, to, amp: 0.012, freq: 90 };
  if (type === 'pose') return { actor, type, pose: 'wave', from, to };
}
function canDo(ac, type) {
  if (!ac) return false;
  if (type === 'joint') return Object.keys(C.jointsOf(ac)).length > 0;
  if (type === 'spin') return C.spinsOf(ac).length > 0;
  if (type === 'show') return C.showsOf(ac).length > 0;
  if (type === 'pose') return ac.kind === 'person';
  return true;
}
function inspNewAction(I) {
  let actor = st.actor && actorById(st.actor) ? st.actor : D().actors[0]?.id;
  const typeBox = h('div', { class: 'btns' });
  const draw = () => {
    typeBox.innerHTML = ''; const ac = actorById(actor);
    Object.entries(C.ACTIONS).forEach(([k, v]) => typeBox.append(h('button', { disabled: !canDo(ac, k), title: canDo(ac, k) ? '' : '이 대상에는 쓸 수 없는 액션입니다', onclick: () => {
      const a = defaultAction(k, actor); mut(d => d.phases[st.phase].actions.push(a), true); st.act = curPhase().actions.length - 1; st.actor = actor; st.key = null; renderAll();
    } }, `${ACT_ICON[k]} ${v}`)));
  };
  I.append(h('h2', {}, '액션 추가'), h('p', { class: 'sub' }, `단계 ${pad2(st.phase)} 「${curPhase().title}」에 움직임을 넣습니다.`),
    field('누가', sel(() => actor, v => { actor = v; draw() }, D().actors.map(a => [a.id, `${a.name} (${C.KINDS[a.kind]})`]))),
    field('무엇을', typeBox),
    h('div', { class: 'note' }, h('b', {}, '액션 종류 · '), '이동 경로: 지도 위 지점을 시간 순서로 지나감 / 관절 움직임: 붐·버킷·적재함 같은 부품 각도를 키프레임으로 / 회전: 블레이드·드럼·브러시 / 보이기: 경광등·도료 분사·콘크리트 줄기 / 먼지·분진 / 진동 / 자세: 사람의 수신호·도구 들기 등'),
    h('button', { onclick: () => { st.act = null; renderInspector() } }, '취소'));
  draw();
}
function inspAnim(I) {
  const p = curPhase(); if (!p) return;
  if (st.act === 'new') return inspNewAction(I);
  if (st.proc !== null && p.process[st.proc]) return inspProcess(I);
  const a = st.act !== null ? p.actions[st.act] : null;
  if (!a) {
    I.append(h('h2', {}, `애니메이션 · ${pad2(st.phase)} ${p.title}`), h('p', { class: 'sub' }, '왼쪽에서 액션을 고르거나 새로 추가하세요.'),
      h('div', { class: 'note' }, h('b', {}, '시점(u) 읽는 법 · '), '모든 시점은 「단계 안에서의 위치」로 0은 단계 시작, 1은 단계 끝입니다. 단계 길이를 바꿔도 움직임이 비율대로 따라갑니다.'),
      h('div', { class: 'note' }, h('b', {}, '위치 수식 · '), '좌표에는 숫자(m) 대신 S(절단 사각형 반폭), R(크레이터 반지름), upR(융기부 반지름), D(깊이), LANE(대기 차로 z) 같은 변수를 쓸 수 있습니다. 예: ', h('code', {}, '-S-11'), ' = 절단선 왼쪽 11 m 바깥. 크레이터 크기를 바꿔도 위치가 맞춰집니다.'),
      h('div', { class: 'note' }, h('b', {}, '미세 조정 · '), '아래 타임라인의 ◆ 표시를 좌우로 끌면 키 시점이, 그래프의 점을 끌면 값이 바뀌고 미리보기에 바로 반영됩니다. 숫자 칸에서 ↑↓ 키로도 조절됩니다.'));
    return;
  }
  const ac = actorById(a.actor);
  const Aa = d => d.phases[st.phase].actions[st.act];
  I.append(h('h2', {}, `${ACT_ICON[a.type]} ${C.ACTIONS[a.type]}`), h('p', { class: 'sub' }, `${ac ? ac.name : a.actor} · 단계 ${pad2(st.phase)} ${p.title}`),
    field('대상', sel(() => a.actor, v => { if (!canDo(actorById(v), a.type)) { toast('그 대상에는 이 액션을 쓸 수 없습니다', true); renderInspector(); return } mut(d => Aa(d).actor = v, true) }, D().actors.map(x => [x.id, x.name]))));
  ({ move: edMove, joint: edJoint, spin: edSpin, show: edShow, emit: edEmit, vibrate: edVibrate, pose: edPose })[a.type](I, a, Aa, ac);
}
function fmtPos(v, axis) { // convert a picked metre value into the chosen notation
  const S = vars().S;
  if (st.posMode === 'abs') return r3(v);
  if (st.posMode === 'scale') return `${(v / S).toFixed(3)}*S`;
  const sgn = v < 0 ? -1 : 1; if (Math.abs(v) < S * 0.5) return r3(v);
  const off = r3(Math.abs(v) - S); return `${sgn < 0 ? '-S' : 'S'}${sgn < 0 ? (off >= 0 ? '-' + off : '+' + (-off)) : (off >= 0 ? '+' + off : '-' + (-off))}`;
}
function edMove(I, a, Aa, ac) {
  const isEq = ac && ac.kind === 'equipment';
  if (isEq) I.append(chk(() => !!a.trip, v => mut(d => { if (v) Aa(d).trip = [0, 1]; else delete Aa(d).trip }, true), '대기 지역에서 출동하고, 끝나면 대기 지역으로 후진해 복귀'),
    a.trip ? winFields(() => a.trip.slice(), w => mut(d => Aa(d).trip = w), ['출동 시점', '복귀 완료 시점']) : null);
  else I.append(h('div', { class: 'note' }, '사람·소품·항공기는 첫 지점부터 마지막 지점까지의 구간에만 화면에 나타납니다.'));
  I.append(field('고정 방향 (°, 선택)', num(() => a.facing, v => mut(d => { if (v === undefined) delete Aa(d).facing; else Aa(d).facing = v }), { allowEmpty: true, ph: '비우면 진행 방향을 바라봄' }), '옆걸음·평탄 작업처럼 진행 방향과 다른 쪽을 보게 할 때. 0° = +x(오른쪽), 90° = 화면 안쪽(-z)'));
  I.append(patternPanel(a, Aa));
  I.append(h('h3', {}, '지나갈 지점 (키프레임)'));
  const keys = a.keys || [];
  const tb = h('table', { class: 'keys' }, h('tr', {}, h('th', {}, '#'), h('th', {}, '시점 u'), h('th', {}, 'x'), h('th', {}, 'z'), h('th', {}, '움직임'), h('th', {})));
  keys.forEach((k, n) => {
    const K = d => Aa(d).keys[n];
    tb.append(h('tr', { class: st.key === n ? 'on' : '' },
      h('td', {}, h('button', { class: 'sm ghost', title: '이 지점을 선택하고 그 시점으로 미리보기 이동', onclick: () => { st.key = n; seekPhaseU(st.phase, k.u); renderInspector(); renderTimeline() } }, String(n + 1))),
      h('td', { style: 'width:66px' }, num(() => k.u, v => mut(d => K(d).u = v), { min: 0, max: 1, step: 0.01, after: () => { mut(d => Aa(d).keys.sort((x, y) => x.u - y.u), true) } })),
      h('td', {}, exprIn(() => k.x, v => mut(d => K(d).x = v))), h('td', {}, exprIn(() => k.z, v => mut(d => K(d).z = v))),
      h('td', { style: 'width:92px' }, sel(() => k.ease || 'smooth', v => mut(d => { if (v === 'smooth') delete K(d).ease; else K(d).ease = v }), opts(C.EASES))),
      h('td', { style: 'width:28px' }, h('button', { class: 'sm ghost', title: '지점 삭제', onclick: () => { mut(d => Aa(d).keys.splice(n, 1), true); st.key = null } }, '✕'))));
  });
  const sk = st.key !== null ? keys[st.key] : null;
  const KS = d => Aa(d).keys[st.key];
  const keyMore = sk ? h('div', { class: 'note', style: 'padding:8px 10px' }, h('b', {}, `지점 ${st.key + 1} 세부 설정`),
    h('div', { class: 'grid3', style: 'margin-top:6px' },
      field('높이 (m)', exprIn(() => sk.y, v => mut(d => { if (v === undefined) delete KS(d).y; else KS(d).y = v }), { allowEmpty: true, ph: '0' })),
      field('멈췄을 때 방향 (°)', num(() => sk.a, v => mut(d => { if (v === undefined) delete KS(d).a; else KS(d).a = v }), { allowEmpty: true, step: 15, ph: '그대로' })),
      field('후진으로 도착', h('label', { class: 'chk', style: 'margin-top:6px' }, h('input', { type: 'checkbox', checked: !!sk.rev, onchange: e => mut(d => { if (e.target.checked) KS(d).rev = true; else delete KS(d).rev }) }), '후진'))),
    h('div', { class: 'hint' }, '방향은 이 지점에서 제자리 회전할 때 씁니다 (0° = +x 오른쪽, 90° = -z 화면 안쪽). 높이는 항공기 이륙처럼 떠오를 때.')) :
    h('div', { class: 'hint', style: 'font-size:12px;color:var(--muted)' }, '# 번호를 누르면 그 지점의 높이·방향·후진을 정할 수 있습니다.');
  const addAt = pos => addMoveKey(pos);
  I.append(tb, keyMore,
    h('div', { class: 'btns' },
      h('button', { class: 'pri sm', onclick: () => pick().then(p => addAt(p)).catch(() => { }) }, '🎯 미리보기에서 찍어 지점 추가'),
      h('button', { class: 'sm', onclick: () => addAt(null) }, '+ 현재 시점에 지점 추가'),
      h('button', { class: 'sm', disabled: st.key === null, onclick: () => pick().then(p => mut(d => { const K = Aa(d).keys[st.key]; K.x = fmtPos(p.x); K.z = fmtPos(p.z) }, true)).catch(() => { }) }, '선택 지점 위치 다시 찍기')),
    field('찍은 위치를 적는 방식', sel(() => st.posMode, v => { st.posMode = v; store.set('radr.editor.posMode', v) }, [['edge', '크레이터 가장자리 기준 (예: -S-4.5) · 추천'], ['scale', '크레이터 크기에 비례 (예: 0.8*S)'], ['abs', '고정 좌표 (m)']]), '크레이터 크기(소·중·대)가 바뀌어도 자연스럽게 따라가게 하려면 가장자리 기준을 쓰세요.'),
    h('div', { class: 'note' }, h('b', {}, '직접 조정 · '), '미리보기의 번호 점을 끌어 옮기세요. 바닥을 더블클릭하면 지금 시점에 지점이 추가됩니다. 번호를 고른 뒤 방향키로 0.1 m씩(Shift 1 m, Alt 0.01 m) 옮길 수 있습니다.'),
    h('div', { class: 'note' }, '「움직임」은 앞 지점에서 이 지점까지 가는 방식입니다: 부드럽게(출발·도착 감속) · 일정하게(절단·도색처럼 일정 속도) · 즉시 전환(순간이동) · 점점 빠르게 · 점점 느리게.'));
}
function curveEditor(keys, o) {
  // keys: [[x,y],...]; o: {min,max,ease,unit,onKey(n), onChange(keys,n,final), sel}
  const W = 400, H = 180, PL = 34, PR = 8, PT = 10, PB = 20;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'curve'); svg.setAttribute('preserveAspectRatio', 'none');
  let lo = o.min, hi = o.max; keys.forEach(k => { lo = Math.min(lo, k[1]); hi = Math.max(hi, k[1]) }); if (hi - lo < 1e-6) { hi = lo + 1 }
  const X = x => PL + x * (W - PL - PR), Y = y => PT + (1 - (y - lo) / (hi - lo)) * (H - PT - PB);
  const iX = px => (px - PL) / (W - PL - PR), iY = py => lo + (1 - (py - PT) / (H - PT - PB)) * (hi - lo);
  const ns = (t, a) => { const e = document.createElementNS('http://www.w3.org/2000/svg', t); for (const k in a) e.setAttribute(k, a[k]); svg.append(e); return e };
  const draw = () => {
    svg.innerHTML = '';
    for (let i = 0; i <= 4; i++) { const y = PT + i * (H - PT - PB) / 4; ns('line', { x1: PL, x2: W - PR, y1: y, y2: y, stroke: '#24313a', 'stroke-width': 1 }); const t = ns('text', { x: PL - 4, y: y + 3, fill: '#6f818c', 'font-size': 9, 'text-anchor': 'end' }); t.textContent = (+(hi - i * (hi - lo) / 4).toFixed(2)) }
    for (let i = 0; i <= 4; i++) { const x = PL + i * (W - PL - PR) / 4; ns('line', { x1: x, x2: x, y1: PT, y2: H - PB, stroke: '#1d2830', 'stroke-width': 1 }); const t = ns('text', { x, y: H - 6, fill: '#6f818c', 'font-size': 9, 'text-anchor': 'middle' }); t.textContent = (i / 4).toFixed(2) }
    if (o.rest !== undefined && o.rest >= lo && o.rest <= hi) ns('line', { x1: PL, x2: W - PR, y1: Y(o.rest), y2: Y(o.rest), stroke: '#5cc8e0', 'stroke-dasharray': '3 3', 'stroke-width': 1, opacity: .5 });
    let d = ''; for (let i = 0; i <= 160; i++) { const x = i / 160; d += (i ? 'L' : 'M') + X(x).toFixed(1) + ' ' + Y(sample(keys, x, o.ease)).toFixed(1) }
    ns('path', { d, fill: 'none', stroke: '#f0b429', 'stroke-width': 2 });
    keys.forEach((k, n) => { const c = ns('circle', { cx: X(k[0]), cy: Y(k[1]), r: n === o.sel ? 6.5 : 5, fill: n === o.sel ? '#f0b429' : '#0f161b', stroke: '#f0b429', 'stroke-width': 2, style: 'cursor:grab' }); c.dataset.n = n });
  };
  const toLocal = e => { const r = svg.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H] };
  let dragN = -1;
  svg.addEventListener('pointerdown', e => {
    const [px, py] = toLocal(e); const n = e.target.dataset && e.target.dataset.n !== undefined ? +e.target.dataset.n : -1;
    if (n >= 0) { dragN = n; o.sel = n; o.onKey(n); svg.setPointerCapture(e.pointerId); draw(); return }
    // click on empty space: add a key there
    const x = Math.max(0, Math.min(1, iX(px))); const y = Math.max(o.min, Math.min(o.max, iY(py)));
    keys.push([r3(x), r3(y)]); keys.sort((a, b) => a[0] - b[0]); const ni = keys.findIndex(k => k[0] === r3(x) && k[1] === r3(y)); o.sel = ni; o.onChange(keys, ni, true); draw();
  });
  svg.addEventListener('pointermove', e => {
    if (dragN < 0) return; const [px, py] = toLocal(e);
    let x = Math.max(0, Math.min(1, iX(px))); const lo2 = dragN ? keys[dragN - 1][0] : 0, hi2 = dragN < keys.length - 1 ? keys[dragN + 1][0] : 1; x = Math.max(lo2, Math.min(hi2, x));
    let y = Math.max(o.min, Math.min(o.max, iY(py))); if (e.shiftKey) x = keys[dragN][0];
    keys[dragN] = [r3(x), o.unit === 'deg' ? Math.round(y * 10) / 10 : r3(y)]; o.onChange(keys, dragN, false); draw();
  });
  svg.addEventListener('pointerup', () => { if (dragN >= 0) { o.onChange(keys, dragN, true); dragN = -1 } });
  svg.addEventListener('dblclick', e => { const n = e.target.dataset && e.target.dataset.n !== undefined ? +e.target.dataset.n : -1; if (n >= 0 && keys.length > 1) { keys.splice(n, 1); o.sel = null; o.onChange(keys, null, true); draw() } });
  draw(); svg.redraw = draw; return svg;
}
function easeF(e, u) { return e === 'linear' ? u : e === 'step' ? (u >= 1 ? 1 : 0) : e === 'in' ? u * u : e === 'out' ? 1 - (1 - u) * (1 - u) : u * u * (3 - 2 * u) }
function sample(keys, c, ease) { if (!keys.length) return 0; if (c <= keys[0][0]) return keys[0][1]; for (let i = 0; i < keys.length - 1; i++) { const a = keys[i], b = keys[i + 1]; if (c <= b[0]) return a[1] + (b[1] - a[1]) * easeF(b[2] || ease, (c - a[0]) / ((b[0] - a[0]) || 1)) } return keys[keys.length - 1][1] }
function edJoint(I, a, Aa, ac) {
  const js = C.jointsOf(ac); const def = js[a.joint] || { label: a.joint, unit: 'deg', min: -180, max: 180, rest: 0 };
  const unit = { deg: '°', m: 'm', '0-1': '' }[def.unit] || '';
  I.append(field('움직일 관절', sel(() => a.joint, v => mut(d => { const nd = js[v]; Aa(d).joint = v; Aa(d).keys = Aa(d).keys.map(k => [k[0], Math.max(nd.min, Math.min(nd.max, k[1]))]) }, true), Object.entries(js).map(([k, v]) => [k, `${v.label} (${k})`]))),
    winFields(() => [a.from ?? 0, a.to ?? 1], w => mut(d => { Aa(d).from = w[0]; Aa(d).to = w[1] }, false)),
    h('div', { class: 'grid2' }, field('반복 횟수', num(() => a.repeat || 1, v => mut(d => { if (v > 1) Aa(d).repeat = Math.round(v); else delete Aa(d).repeat }), { min: 1, step: 1, after: () => renderTimeline() }), '굴착처럼 같은 동작을 여러 번 할 때'),
      field('기본 움직임', sel(() => a.ease || 'smooth', v => mut(d => { if (v === 'smooth') delete Aa(d).ease; else Aa(d).ease = v }, true), opts(C.EASES)))));
  if (def.unit === '0-1' && a.joint === 'load') I.append(field('적재물 색', colorIn(() => a.color || '#b8a690', v => mut(d => Aa(d).color = v))));
  I.append(h('h3', {}, `동작 곡선 · ${def.label} (${def.min}~${def.max}${unit})`),
    h('p', { class: 'sub' }, '가로: 구간 안 위치(반복할 때는 한 번의 동작) · 세로: 값. 점을 끌어 조정, 빈 곳 클릭으로 키 추가, 점 더블클릭으로 삭제, Shift+끌기는 값만 변경. 점선은 정지 자세입니다.'));
  const timeOf = c => (a.from ?? 0) + ((a.to ?? 1) - (a.from ?? 0)) * c / (a.repeat || 1);
  const ks = a.keys.map(k => k.slice());
  let table;
  const curve = curveEditor(ks, { min: def.min, max: def.max, ease: a.ease || 'smooth', unit: def.unit, rest: def.rest, sel: st.key,
    onKey: n => { st.key = n; seekPhaseU(st.phase, timeOf(ks[n][0])); fillTable() },
    onChange: (keys, n, final) => { st.key = n; mut(d => Aa(d).keys = keys.map(k => k.slice()), false); if (n !== null && n !== undefined) seekPhaseU(st.phase, timeOf(keys[n][0])); fillTable() } });
  I.append(curve);
  table = h('table', { class: 'keys', style: 'margin-top:8px' });
  function fillTable() {
    table.innerHTML = ''; table.append(h('tr', {}, h('th', {}, '#'), h('th', {}, '위치'), h('th', {}, `값 ${unit}`), h('th', {})));
    ks.forEach((k, n) => table.append(h('tr', { class: st.key === n ? 'on' : '' },
      h('td', {}, h('button', { class: 'sm ghost', onclick: () => { st.key = n; seekPhaseU(st.phase, timeOf(k[0])); curve.redraw(); fillTable() } }, String(n + 1))),
      h('td', { style: 'width:70px' }, num(() => k[0], v => { k[0] = Math.max(0, Math.min(1, v)); mut(d => Aa(d).keys = ks.map(x => x.slice())); curve.redraw() }, { min: 0, max: 1, step: 0.01, after: () => { ks.sort((x, y) => x[0] - y[0]); mut(d => Aa(d).keys = ks.map(x => x.slice()), true) } })),
      h('td', {}, slider(() => k[1], v => { k[1] = v; mut(d => Aa(d).keys = ks.map(x => x.slice())); seekPhaseU(st.phase, timeOf(k[0])); curve.redraw() }, { min: def.min, max: def.max, step: def.unit === 'deg' ? 0.5 : 0.01 })),
      h('td', {}, h('button', { class: 'sm ghost', disabled: ks.length < 2, onclick: () => { ks.splice(n, 1); mut(d => Aa(d).keys = ks.map(x => x.slice()), true) } }, '✕')))));
  }
  fillTable(); I.append(table);
  I.append(h('div', { class: 'btns' }, h('button', { class: 'sm', onclick: () => {
    const s = simState(); if (!s || s.phase !== st.phase) { toast('미리보기 시점을 이 단계 안으로 옮기세요'); return }
    const f = a.from ?? 0, t = a.to ?? 1; if (s.u < f || s.u >= t) { toast('미리보기 시점이 이 액션 구간 밖입니다'); return }
    let c = (s.u - f) / (t - f) * (a.repeat || 1); c = r3(c - Math.floor(c)); const v = r3(sample(ks, c, a.ease || 'smooth'));
    ks.push([c, v]); ks.sort((x, y) => x[0] - y[0]); st.key = ks.findIndex(k => k[0] === c); mut(d => Aa(d).keys = ks.map(x => x.slice()), true);
  } }, '+ 현재 미리보기 시점에 키 추가'), h('button', { class: 'sm', onclick: () => { ks.forEach(k => k[1] = def.rest); mut(d => Aa(d).keys = ks.map(x => x.slice()), true) } }, '모든 값을 정지 자세로')));
}
function edSpin(I, a, Aa, ac) {
  I.append(field('회전 부품', sel(() => a.joint, v => mut(d => Aa(d).joint = v), C.spinsOf(ac).map(s => [s, s]))),
    winFields(() => [a.from ?? 0, a.to ?? 1], w => mut(d => { Aa(d).from = w[0]; Aa(d).to = w[1] })),
    field('회전 속도 (rpm, 음수는 반대 방향)', slider(() => a.rpm ?? 0, v => mut(d => Aa(d).rpm = v), { min: -600, max: 600, step: 1 })),
    chk(() => a.followDir, v => mut(d => { if (v) Aa(d).followDir = true; else delete Aa(d).followDir }), '후진할 때 반대로 회전'));
  workField(I, a, Aa, 1);
}
function edShow(I, a, Aa, ac) {
  I.append(field('보일 부품', sel(() => a.target, v => mut(d => Aa(d).target = v), C.showsOf(ac).map(s => [s, { stream: '콘크리트 줄기', beacon: '경광등', spray: '도료 분사', gear: '착륙 바퀴', lamp: '조명' }[s] || s]))),
    winFields(() => [a.from ?? 0, a.to ?? 1], w => mut(d => { Aa(d).from = w[0]; Aa(d).to = w[1] })),
    field('깜박임 간격 (초, 0 = 계속 켜짐)', slider(() => a.blink || 0, v => mut(d => { if (v > 0) Aa(d).blink = v; else delete Aa(d).blink }), { min: 0, max: 2, step: 0.05 })));
  workField(I, a, Aa, 0.3);
}
function edEmit(I, a, Aa, ac) {
  const at = (C.MODELS[ac.model.base] || {}).attach || ['body'];
  I.append(field('나오는 위치', sel(() => a.at || 'body', v => mut(d => Aa(d).at = v), at.map(x => [x, { body: '차체', bucket: '버킷', blade: '블레이드', brush: '브러시', bed: '적재함', chute: '슈트', rear: '뒷바퀴 (주행 먼지)' }[x] || x]))),
    winFields(() => [a.from ?? 0, a.to ?? 1], w => mut(d => { Aa(d).from = w[0]; Aa(d).to = w[1] })),
    h('div', { class: 'grid2' }, field('양 (초당)', slider(() => a.rate ?? 10, v => mut(d => Aa(d).rate = v), { min: 1, max: 60, step: 1 })), field('색', colorIn(() => a.color, v => mut(d => Aa(d).color = v)))),
    h('div', { class: 'grid2' }, field('처음 크기', slider(() => a.size?.[0] ?? 0.6, v => mut(d => { Aa(d).size = [v, (Aa(d).size || [0.6, 3])[1]] }), { min: 0.1, max: 5, step: 0.1 })), field('나중 크기', slider(() => a.size?.[1] ?? 3, v => mut(d => { Aa(d).size = [(Aa(d).size || [0.6, 3])[0], v] }), { min: 0.2, max: 10, step: 0.1 }))),
    h('div', { class: 'grid2' }, field('지속 (초)', slider(() => a.life ?? 2, v => mut(d => Aa(d).life = v), { min: 0.3, max: 8, step: 0.1 })), field('위로 오르는 속도', slider(() => a.rise ?? 0.4, v => mut(d => Aa(d).rise = v), { min: -2, max: 3, step: 0.1 }))),
    h('div', { class: 'grid2' }, field('퍼짐', slider(() => a.spread ?? 1, v => mut(d => Aa(d).spread = v), { min: 0, max: 5, step: 0.1 })), field('진하기', slider(() => a.alpha ?? 0.3, v => mut(d => Aa(d).alpha = v), { min: 0.05, max: 1, step: 0.01 }))),
    field('언제', sel(() => a.onlyMoving || '', v => mut(d => { if (v) Aa(d).onlyMoving = v; else delete Aa(d).onlyMoving }), [['', '구간 내내'], ['any', '움직이는 동안만'], ['forward', '전진하는 동안만']])),
    h('details', {}, h('summary', {}, '위치 미세 조정'), h('div', { class: 'grid3', style: 'margin-top:8px' },
      ['x', 'y', 'z'].map((ax, i) => field(`오프셋 ${ax} (m)`, num(() => a.offset?.[i] ?? 0, v => mut(d => { const o = Aa(d).offset || [0, 0, 0]; o[i] = v; Aa(d).offset = o }), { step: 0.1 })))),
      field('높이 고정 (m, 선택)', num(() => a.y, v => mut(d => { if (v === undefined) delete Aa(d).y; else Aa(d).y = v }), { allowEmpty: true, step: 0.05 }))));
  workField(I, a, Aa, 0);
}
function edVibrate(I, a, Aa) {
  I.append(winFields(() => [a.from ?? 0, a.to ?? 1], w => mut(d => { Aa(d).from = w[0]; Aa(d).to = w[1] })),
    h('div', { class: 'grid2' }, field('진폭 (m)', slider(() => a.amp ?? 0.012, v => mut(d => Aa(d).amp = v), { min: 0, max: 0.1, step: 0.001 })), field('빠르기', slider(() => a.freq ?? 90, v => mut(d => Aa(d).freq = v), { min: 5, max: 200, step: 1 }))));
  workField(I, a, Aa, 1);
}
function edPose(I, a, Aa) {
  I.append(field('자세', sel(() => a.pose, v => mut(d => Aa(d).pose = v), opts(C.POSES))), winFields(() => [a.from ?? 0, a.to ?? 1], w => mut(d => { Aa(d).from = w[0]; Aa(d).to = w[1] })),
    h('div', { class: 'note' }, '자세 액션이 없는 구간에는 움직이면 걷고, 멈추면 서 있습니다.'));
}
function workField(I, a, Aa, def) {
  I.append(h('details', {}, h('summary', {}, '소리 강도'), field('작업 중 엔진음 높이기 (0~1)', slider(() => a.work ?? def, v => mut(d => Aa(d).work = v), { min: 0, max: 1, step: 0.05 }))));
}
function inspProcess(I) {
  const p = curPhase(); const pr = p.process[st.proc]; const Pp = d => d.phases[st.phase].process[st.proc];
  I.append(h('h2', {}, `▦ 공사 효과 · ${C.EFFECTS[pr.effect] || pr.effect}`), h('p', { class: 'sub' }, '크레이터와 활주로 표면이 단계에 따라 어떻게 바뀌는지 정합니다. 값 0 = 시작 전, 1 = 완료.'),
    field('효과', sel(() => pr.effect, v => mut(d => Pp(d).effect = v, true), opts(C.EFFECTS))),
    field('진행 방식', sel(() => pr.ease || 'linear', v => mut(d => { if (v === 'linear') delete Pp(d).ease; else Pp(d).ease = v }, true), opts(C.EASES))));
  const ks = pr.keys.map(k => k.slice());
  const curve = curveEditor(ks, { min: 0, max: 1, ease: pr.ease || 'linear', unit: '0-1', sel: st.key,
    onKey: n => { st.key = n; seekPhaseU(st.phase, ks[n][0]) },
    onChange: (keys, n, final) => { st.key = n; mut(d => Pp(d).keys = keys.map(k => k.slice()), final); if (n !== null && n !== undefined) seekPhaseU(st.phase, keys[n][0]) } });
  I.append(h('h3', {}, '진행 곡선 (가로: 단계 안 시점 · 세로: 진행도)'), curve,
    h('div', { class: 'note' }, '같은 효과를 여러 단계에 나눠 넣으면 이어서 진행됩니다. 예: 되메우기를 두 단계에 걸쳐 0→0.5, 0.5→1로.'));
}

// ================================================================ 퀴즈
const QCATS = { general: ['절차', '장비', '수치', '용어'], english: ['영어'] };
function quizList() { return (D().quiz = D().quiz || {}, D().quiz[st.quizSet] = D().quiz[st.quizSet] || []) }
function listQuiz(L, F) {
  const q = D().quiz || {};
  L.append(h('div', { class: 'seg-ctl', style: 'width:100%;margin-bottom:8px' },
    h('button', { class: st.quizSet === 'general' ? 'on' : '', style: 'flex:1', onclick: () => { st.quizSet = 'general'; st.quiz = 0; st.quizCat = ''; renderAll() } }, `종합 평가 ${(q.general || []).length}`),
    h('button', { class: st.quizSet === 'english' ? 'on' : '', style: 'flex:1', onclick: () => { st.quizSet = 'english'; st.quiz = 0; st.quizCat = ''; renderAll() } }, `영어 퀴즈 ${(q.english || []).length}`)));
  const list = quizList();
  if (st.quizSet === 'general') {
    const cnt = c => list.filter(x => x.c === c).length; const need = { '절차': 4, '장비': 3, '수치': 2, '용어': 1 };
    L.append(h('div', { class: 'btns', style: 'margin-top:0' }, h('button', { class: 'sm' + (st.quizCat === '' ? ' pri' : ''), onclick: () => { st.quizCat = ''; renderList() } }, '전체'),
      QCATS.general.map(c => h('button', { class: 'sm' + (st.quizCat === c ? ' pri' : ''), title: `종합 평가에서 ${need[c]}문항씩 뽑힘`, onclick: () => { st.quizCat = c; renderList() } }, `${c} ${cnt(c)}`, cnt(c) < need[c] ? ' ⚠' : ''))));
  }
  const search = h('input', { placeholder: '문항 검색', value: st.quizQ, oninput: e => { st.quizQ = e.target.value; draw() } });
  L.append(search); const box = h('div', { style: 'margin-top:6px' }); L.append(box);
  function draw() {
    box.innerHTML = '';
    list.forEach((x, i) => {
      if (st.quizCat && x.c !== st.quizCat) return; if (st.quizQ && !(x.q + ' ' + (x.o || []).join(' ')).includes(st.quizQ)) return;
      box.append(h('div', { class: 'item' + (i === st.quiz ? ' on' : ''), onclick: () => { st.quiz = i; renderAll() } }, h('span', { class: 'n' }, pad2(i + 1)), h('span', { class: 't' }, x.q || '(질문 없음)'), h('span', { class: 'badge' }, x.c || '?')));
    });
    if (!box.children.length) box.append(h('div', { class: 'empty' }, '문항이 없습니다'));
  }
  draw();
  F.append(h('button', { onclick: () => { const c = st.quizSet === 'english' ? '영어' : (st.quizCat || '절차'); mut(d => { quizList().push({ c, q: '', o: ['', '', '', ''], ex: '' }) }, true); st.quiz = quizList().length - 1; renderAll() } }, '+ 문항 추가'),
    h('button', { onclick: () => { const x = quizList()[st.quiz]; if (!x) return; mut(d => quizList().splice(st.quiz + 1, 0, clone(x)), true); st.quiz++; renderAll() } }, '복제'),
    h('button', { class: 'danger', onclick: () => { const x = quizList()[st.quiz]; if (!x || !confirm(`이 문항을 삭제할까요?\n「${x.q}」`)) return; mut(d => quizList().splice(st.quiz, 1), true); fixSel(); renderAll() } }, '삭제'));
}
function inspQuiz(I) {
  const list = quizList(); const x = list[st.quiz];
  if (!x) { I.append(h('h2', {}, '퀴즈'), h('p', { class: 'sub' }, '왼쪽에서 문항을 고르거나 추가하세요.')); return }
  const Q = d => d.quiz[st.quizSet][st.quiz];
  const phOpts = [['', '(없음)'], ...D().phases.map((p, i) => [p.id, `${pad2(i)} ${p.title}`])];
  I.append(h('h2', {}, `${st.quizSet === 'english' ? '영어 퀴즈' : '종합 평가'} ${st.quiz + 1}번`), h('p', { class: 'sub' }, '보기 순서는 퀴즈를 낼 때마다 섞입니다. 정답 칸에 맞는 답을 쓰세요.'),
    field('분류', st.quizSet === 'general' ? sel(() => x.c, v => mut(d => Q(d).c = v), QCATS.general.map(c => [c, c])) : txt(() => x.c, v => mut(d => Q(d).c = v))),
    field('질문', txt(() => x.q, v => mut(d => Q(d).q = v), { multi: true, rows: 2 })),
    field('✓ 정답', (() => { const el = txt(() => x.o?.[0], v => mut(d => Q(d).o[0] = v)); el.style.borderColor = 'var(--ok)'; return el })()));
  (x.o || []).slice(1).forEach((o, i) => I.append(field(`오답 ${i + 1}`, h('div', { class: 'row' }, txt(() => o, v => mut(d => Q(d).o[i + 1] = v)),
    h('button', { class: 'fix sm ghost', disabled: x.o.length <= 2, onclick: () => mut(d => Q(d).o.splice(i + 1, 1), true) }, '✕')))));
  if ((x.o || []).length < 6) I.append(h('button', { class: 'sm', onclick: () => mut(d => Q(d).o.push(''), true) }, '+ 오답 추가'));
  I.append(field('해설 (답을 고른 뒤 보여줌)', txt(() => x.ex, v => mut(d => Q(d).ex = v), { multi: true, rows: 3 })),
    h('div', { class: 'grid2' },
      field('관련 단계', sel(() => x.ph || '', v => mut(d => { Q(d).ph = v }), phOpts), '틀렸을 때 「단계 다시 보기」 버튼이 이 단계로 갑니다'),
      field('문제와 함께 보여줄 장면', sel(() => x.sc || '', v => mut(d => { if (v) Q(d).sc = v; else delete Q(d).sc }), phOpts), '문제를 내는 동안 이 단계의 장면을 보여 줍니다')),
    h('div', { class: 'note' }, '미리보기 시뮬레이터의 「평가」 탭에서 바로 풀어 볼 수 있습니다 (시뮬레이터 패널 켜기).'));
}

// ================================================================ 저장·배포
function issues() { try { return C.validate(st.data) } catch (e) { return [{ level: 'error', where: '전체', msg: e.message }] } }
function listDeploy(L) {
  const is = issues(); const errs = is.filter(x => x.level === 'error'), warns = is.filter(x => x.level === 'warn');
  L.append(h('div', { class: 'grp' }, h('span', {}, '검사 결과')));
  if (!is.length) L.append(h('div', { class: 'note' }, '✓ 문제가 없습니다. 반영할 수 있습니다.'));
  else L.append(h('div', { class: errs.length ? 'note bad' : 'note warn' }, errs.length ? `오류 ${errs.length}개 · 고친 뒤에 반영할 수 있습니다` : `확인 권장 ${warns.length}개 (반영은 가능)`),
    h('ul', { class: 'issues' }, is.map(x => h('li', { class: x.level + (x.nav ? ' go' : ''), title: x.nav ? '눌러서 고칠 곳으로 이동' : '', onclick: x.nav ? () => goTo(x.nav) : null }, h('b', {}, x.where), h('br'), x.msg))));
  const df = siteDiff();
  L.append(h('div', { class: 'grp' }, h('span', {}, st.local ? '바뀐 내용 (저장된 버전 대비)' : '바뀐 내용 (사이트 버전 대비)'), h('span', { class: 'badge' }, df.length)));
  L.append(df.length ? diffList(df) : h('div', { class: 'muted', style: 'font-size:12px;margin:0 6px 6px' }, '사이트 버전과 같습니다'));
  L.append(h('div', { class: 'grp' }, h('span', {}, '백업')),
    h('div', { class: 'btns' }, h('button', { class: 'sm', onclick: exportJson }, '파일로 내보내기'), h('button', { class: 'sm', onclick: () => $('#fileImport').click() }, '파일 불러오기'),
      h('button', { class: 'sm danger', onclick: revertToSite }, st.local ? '편집 버리고 저장된 버전으로' : '편집 버리고 사이트 버전으로')));
}
function exportJson() {
  const b = new Blob([C.format(st.data)], { type: 'application/json' }); const a = h('a', { href: URL.createObjectURL(b), download: `scenario-${new Date().toISOString().slice(0, 10)}.json` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('#fileImport').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { const d = JSON.parse(await f.text()); if (!d.phases || !d.actors) throw new Error('RADR 시나리오 파일이 아닙니다'); mut(x => { Object.keys(x).forEach(k => delete x[k]); Object.assign(x, d) }, true); fixSel(); toast('파일을 불러왔습니다 (되돌리기 가능)') } catch (er) { toast('불러오지 못했습니다: ' + er.message, true) }
});
async function revertToSite() {
  if (!confirm('지금까지 편집한 내용을 버리고 사이트에 올라가 있는 버전을 다시 불러올까요? (되돌리기로 복구할 수 있습니다)')) return;
  try { const d = await fetchRemote(); mut(x => { Object.keys(x).forEach(k => delete x[k]); Object.assign(x, d) }, true); fixSel(); toast('사이트 버전을 불러왔습니다') } catch (e) { toast('불러오지 못했습니다: ' + e.message, true) }
}
function ghHeaders() { const t = st.gh.token; return Object.assign({ Accept: 'application/vnd.github+json' }, t ? { Authorization: 'Bearer ' + t } : {}) }
async function gh(path, opt = {}) {
  const r = await fetch('https://api.github.com' + path, Object.assign({}, opt, { headers: Object.assign(ghHeaders(), opt.headers || {}) }));
  if (!r.ok) { const j = await r.json().catch(() => ({})); const e = new Error(`${r.status} ${j.message || r.statusText}`); e.status = r.status; throw e }
  return r.status === 204 ? null : r.json();
}
const repoPath = () => `/repos/${st.gh.owner}/${st.gh.repo}`;
const b64utf8 = s => { const b = new TextEncoder().encode(s); let out = ''; for (let i = 0; i < b.length; i += 0x8000) out += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(out) };
const b64buf = buf => { const b = new Uint8Array(buf); let out = ''; for (let i = 0; i < b.length; i += 0x8000) out += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(out) };
const utf8b64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, '')), c => c.charCodeAt(0)));
// local (offline) server: scenario.json on that server, versions in sim/history/
async function fetchLocal(url) { const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) throw new Error(r.status + ' ' + r.statusText); return r.json() }
async function fetchRemote(ref) {
  if (st.local) return fetchLocal(ref ? '../sim/history/' + encodeURIComponent(ref) : '../sim/scenario.json');
  const j = await gh(`${repoPath()}/contents/${SITE.path}?ref=${encodeURIComponent(ref || st.gh.branch)}`, { cache: 'no-store' });
  if (!ref) st.baseSha = j.sha; return JSON.parse(utf8b64(j.content));
}
const PUB = () => st.local ? '저장' : '사이트에 반영';
function inspDeployLocal(I, msg, log, errs, changed, pendingList) {
  const L = st.local;
  I.append(...[h('h2', {}, '서버에 저장'), h('p', { class: 'sub' }, `인터넷 없이 이 망의 RADR 로컬 서버(${L.host || '서버 PC'})에 저장합니다. 저장하는 즉시 같은 망에서 시뮬레이터를 여는 모든 사람에게 적용됩니다 (열려 있던 화면은 새로고침).`),
    !L.canSave ? h('div', { class: 'note bad' }, '이 PC에서는 저장할 수 없습니다. 서버 PC에서 유지보수 도구를 열어 저장하세요. (여기서 고친 내용은 「파일로 내보내기」로 옮길 수 있습니다)') : null,
    !changed && !pendingList.length ? h('div', { class: 'note' }, '서버에 저장된 버전과 같습니다. 저장할 변경이 없습니다.') : null,
    pendingList.length ? h('div', { class: 'note warn' }, `함께 저장할 3D 모델 파일: ${pendingList.join(', ')}`) : null,
    errs ? h('div', { class: 'note bad' }, `검사 오류 ${errs}개가 있어 저장할 수 없습니다. 왼쪽 목록을 확인하세요.`) : null,
    field('무엇을 바꿨나요? (변경 기록에 남습니다)', msg, changed ? '자동으로 채운 요약입니다. 구체적으로 고쳐 쓰면 나중에 찾기 쉽습니다.' : null),
    h('button', { class: 'pri', style: 'width:100%;padding:10px', disabled: !!errs || !L.canSave || (!changed && !pendingList.length), onclick: () => publishLocal(msg.value.trim(), log) }, '서버에 저장하기'),
    log,
    h('h3', {}, '변경 기록 · 이전 버전으로 되돌리기'),
    h('p', { class: 'muted', style: 'font-size:12px;margin-top:-4px' }, '저장할 때마다 서버의 docs/sim/history/ 폴더에 그 버전이 보관됩니다.')].filter(Boolean));
}
async function publishLocal(message, log) {
  log.hidden = false; log.textContent = ''; const say = s => { log.textContent += s + '\n'; log.scrollTop = log.scrollHeight };
  const btns = document.querySelectorAll('#insp button'); btns.forEach(b => b.disabled = true);
  try {
    if (issues().some(x => x.level === 'error')) throw new Error('검사 오류가 있습니다');
    message = message || '시나리오 수정 (유지보수 도구)';
    const put = async (url, body, headers) => { const r = await fetch(url, { method: 'PUT', body, headers }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || r.status + ' ' + r.statusText); return j };
    for (const path of Object.keys(pending)) {
      if (!D().actors.some(a => a.model?.url === path)) continue;
      say(`3D 모델 저장 중: ${path}`);
      await put('../api/' + path.split('/').map(encodeURIComponent).join('/'), pending[path], { 'Content-Type': 'application/octet-stream' });
      delete pending[path]; IDB.del(path);
    }
    say('시나리오 저장 중…');
    const text = C.format(st.data);
    const j = await put('../api/scenario', text, { 'Content-Type': 'application/json; charset=utf-8', 'X-Message': encodeURIComponent(message) });
    st.remoteStr = text; updateStatus(); st.history = null;
    say('✓ 저장 완료 (' + j.file + ')');
    say('같은 망의 시뮬레이터 화면은 새로고침하면 바뀐 내용이 보입니다.');
    toast('서버에 저장했습니다');
  } catch (e) { say('✗ ' + e.message); toast('저장하지 못했습니다: ' + e.message, true) }
  finally { btns.forEach(b => b.disabled = false); if (st.tab === 'deploy') setTimeout(() => renderInspector(), 1200) }
}
function inspDeploy(I) {
  const g = st.gh; const saveGh = () => store.set('radr.editor.gh', g.remember ? g : Object.assign({}, g, { token: '' }));
  const errs = issues().filter(x => x.level === 'error').length;
  const changed = C.format(st.data) !== st.remoteStr;
  const msg = h('input', { value: C.diffSummary(siteDiff()), placeholder: '예: 굴착 단계에 덤프트럭 1대 추가' });
  const log = h('div', { id: 'log', hidden: true });
  const pendingList = Object.keys(pending).filter(p => D().actors.some(a => a.model?.url === p));
  if (st.local) inspDeployLocal(I, msg, log, errs, changed, pendingList); else
  // (Element.append would print a skipped null as the text "null")
  I.append(...[h('h2', {}, '사이트에 반영'), h('p', { class: 'sub' }, '편집한 내용을 GitHub 저장소에 저장하면 GitHub Pages가 1~2분 안에 사이트를 다시 만듭니다.'),
    !changed && !pendingList.length ? h('div', { class: 'note' }, '사이트 버전과 같습니다. 반영할 변경이 없습니다.') : null,
    pendingList.length ? h('div', { class: 'note warn' }, `함께 올라갈 3D 모델 파일: ${pendingList.join(', ')}`) : null,
    errs ? h('div', { class: 'note bad' }, `검사 오류 ${errs}개가 있어 반영할 수 없습니다. 왼쪽 목록을 확인하세요.`) : null,
    field('무엇을 바꿨나요? (변경 기록에 남습니다)', msg, changed ? '자동으로 채운 요약입니다. 구체적으로 고쳐 쓰면 나중에 찾기 쉽습니다. 바뀐 항목은 왼쪽 목록에 있습니다.' : null),
    h('button', { class: 'pri', style: 'width:100%;padding:10px', disabled: !!errs || !g.token || (!changed && !pendingList.length), onclick: () => publish(msg.value.trim(), log) }, g.token ? '사이트에 반영하기' : '먼저 아래에서 GitHub 연결을 설정하세요'),
    log,
    h('h3', {}, 'GitHub 연결'),
    h('div', { class: 'grid2' }, field('저장소', txt(() => `${g.owner}/${g.repo}`, v => { const [o, r] = v.split('/'); g.owner = (o || '').trim(); g.repo = (r || '').trim(); saveGh() }, { mono: true })), field('브랜치', txt(() => g.branch, v => { g.branch = v.trim(); saveGh() }, { mono: true }))),
    field('토큰', h('input', { type: 'password', value: g.token, placeholder: 'github_pat_…', autocomplete: 'off', oninput: e => { g.token = e.target.value.trim(); saveGh() }, onchange: () => renderInspector() })),
    chk(() => g.remember, v => { g.remember = v; saveGh() }, '이 브라우저에 토큰 기억하기 (개인 PC에서만)'),
    h('div', { class: 'btns' }, h('button', { class: 'sm', onclick: async () => { try { const r = await gh(repoPath()); toast(r.permissions && r.permissions.push ? '✓ 연결됨 · 쓰기 권한이 있습니다' : '연결됐지만 쓰기 권한이 없습니다. 토큰 권한(Contents: Read and write)을 확인하세요', !(r.permissions && r.permissions.push)) } catch (e) { toast('연결 실패: ' + e.message, true) } } }, '연결 확인')),
    h('details', {}, h('summary', {}, '토큰 만드는 방법 (처음 한 번)'), h('ol', { style: 'font-size:13px;padding-left:18px;line-height:1.7' },
      h('li', {}, h('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener', style: 'color:var(--cyan)' }, 'GitHub 토큰 만들기 페이지'), ' 열기 (저장소 관리자 계정으로 로그인)'),
      h('li', {}, 'Token name: radr-editor · Expiration: 원하는 기간'),
      h('li', {}, 'Repository access → Only select repositories → ', h('b', {}, 'radr-sim')),
      h('li', {}, 'Permissions → Repository permissions → ', h('b', {}, 'Contents: Read and write')),
      h('li', {}, 'Generate token → 나온 값(github_pat_…)을 복사해 위 칸에 붙여넣기')),
      h('p', { class: 'muted', style: 'font-size:12px' }, '토큰은 GitHub에만 전송됩니다. 공용 PC에서는 「기억하기」를 끄세요.')),
    h('h3', {}, '변경 기록 · 이전 버전으로 되돌리기')].filter(Boolean));
  if (st.cmp) I.append(h('div', { class: 'note' }, h('div', { class: 'row', style: 'justify-content:space-between' }, h('b', {}, `${st.cmp.label} → 지금 편집본`), h('button', { class: 'sm fix', onclick: () => { st.cmp = null; renderInspector() } }, '닫기')),
    st.cmp.list.length ? diffList(st.cmp.list) : h('div', { class: 'muted' }, '차이가 없습니다')));
  const hist = h('div', {}); I.append(hist);
  if (!st.history) { hist.append(h('div', { class: 'muted', style: 'font-size:13px' }, '불러오는 중…')); loadHistory().then(() => { if (st.tab === 'deploy') renderInspector() }) }
  else if (st.history.error) hist.append(h('div', { class: 'note warn' }, '기록을 불러오지 못했습니다: ' + st.history.error));
  else if (!st.history.length) hist.append(h('div', { class: 'muted', style: 'font-size:13px' }, st.local ? '아직 저장한 기록이 없습니다. 처음 저장할 때 원래 버전도 함께 보관됩니다.' : '기록이 없습니다'));
  else st.history.forEach(c => hist.append(h('div', { class: 'item', style: 'cursor:default' },
    h('span', { class: 't', title: c.msg }, h('span', { class: 'muted mono', style: 'font-size:11.5px' }, new Date(c.date).toLocaleString('ko-KR') + ' · '), c.msg.split('\n')[0]),
    h('button', { class: 'sm fix', title: '이 버전과 지금 편집본의 차이 보기', onclick: async () => { try { const d = await fetchRemote(c.id); st.cmp = { label: new Date(c.date).toLocaleString('ko-KR') + ' 버전', list: C.diff(d, D()) }; renderInspector() } catch (e) { toast('불러오지 못했습니다: ' + e.message, true) } } }, '비교'),
    h('button', { class: 'sm fix', onclick: async () => { if (!confirm(`이 버전을 편집기로 불러올까요? (불러온 뒤 「${PUB()}」을 눌러야 실제로 바뀝니다)`)) return; try { const d = await fetchRemote(c.id); mut(x => { Object.keys(x).forEach(k => delete x[k]); Object.assign(x, d) }, true); fixSel(); toast(`이전 버전을 불러왔습니다. 확인 후 「${PUB()}」을 누르세요.`) } catch (e) { toast('불러오지 못했습니다: ' + e.message, true) } } }, '불러오기'))));
}
async function loadHistory() {
  try {
    st.history = st.local ? (await fetchLocal('../api/history')).slice(0, 30).map(x => ({ id: x.file, date: x.time, msg: x.message || '' }))
      : (await gh(`${repoPath()}/commits?path=${SITE.path}&sha=${encodeURIComponent(st.gh.branch)}&per_page=15`)).map(c => ({ id: c.sha, date: c.commit.author.date, msg: c.commit.message }));
  } catch (e) { st.history = { error: e.message } }
}
async function publish(message, log) {
  log.hidden = false; log.textContent = ''; const say = s => { log.textContent += s + '\n'; log.scrollTop = log.scrollHeight };
  const btns = document.querySelectorAll('#insp button'); btns.forEach(b => b.disabled = true);
  try {
    if (issues().some(x => x.level === 'error')) throw new Error('검사 오류가 있습니다');
    message = message || '시나리오 수정 (유지보수 도구)';
    say('저장소 확인 중…');
    const cur = await gh(`${repoPath()}/contents/${SITE.path}?ref=${encodeURIComponent(st.gh.branch)}`, { cache: 'no-store' });
    if (st.baseSha && cur.sha !== st.baseSha) {
      const remote = utf8b64(cur.content);
      if (remote !== st.remoteStr && !confirm('편집을 시작한 뒤 다른 곳에서 사이트 시나리오가 바뀌었습니다.\n그래도 지금 편집한 내용으로 덮어쓸까요?\n(취소하면 반영하지 않습니다. 「편집 버리고 사이트 버전으로」로 최신 버전을 받을 수 있습니다)')) throw new Error('취소했습니다');
    }
    for (const path of Object.keys(pending)) {
      if (!D().actors.some(a => a.model?.url === path)) continue;
      say(`3D 모델 올리는 중: ${path}`);
      const full = 'docs/sim/' + path; let sha;
      try { sha = (await gh(`${repoPath()}/contents/${full}?ref=${encodeURIComponent(st.gh.branch)}`)).sha } catch (e) { if (e.status !== 404) throw e }
      await gh(`${repoPath()}/contents/${full}`, { method: 'PUT', body: JSON.stringify({ message: `3D 모델 추가: ${path}`, content: b64buf(pending[path]), branch: st.gh.branch, sha }) });
      delete pending[path]; IDB.del(path);
    }
    say('시나리오 저장 중…');
    const text = C.format(st.data);
    const res = await gh(`${repoPath()}/contents/${SITE.path}`, { method: 'PUT', body: JSON.stringify({ message, content: b64utf8(text), branch: st.gh.branch, sha: cur.sha }) });
    st.baseSha = res.content.sha; st.remoteStr = text; updateStatus(); st.history = null;
    say('✓ 저장 완료 (' + res.commit.sha.slice(0, 7) + ')');
    say('사이트를 다시 만드는 중입니다. 보통 1~2분 걸립니다…');
    toast('저장했습니다. 1~2분 뒤 사이트에 반영됩니다.');
    waitPages(res.commit.sha, say);
  } catch (e) { say('✗ ' + e.message); toast('반영하지 못했습니다: ' + e.message, true) }
  finally { btns.forEach(b => b.disabled = false) }
}
async function waitPages(sha, say) {
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 6000));
    try { const b = await gh(`${repoPath()}/pages/builds/latest`, { cache: 'no-store' }); if (b.commit === sha && b.status === 'built') { say('✓ 사이트에 반영되었습니다: https://' + st.gh.owner + '.github.io/' + st.gh.repo + '/sim/  (브라우저 캐시 때문에 안 보이면 새로고침)'); return } if (b.commit === sha && b.status === 'errored') { say('✗ 사이트 빌드 실패 — GitHub 저장소의 Actions/Pages 화면을 확인하세요'); return } }
    catch (e) { if (i === 0) say('(배포 상태는 확인할 수 없지만, 보통 1~2분 뒤 반영됩니다)'); return }
  }
  say('아직 진행 중입니다. 잠시 뒤 사이트를 새로고침해 보세요.');
}
$('#bPublish').onclick = () => { st.tab = 'deploy'; st.history = null; renderAll() };
$('#bCheck').onclick = () => { const is = issues(); if (!is.length) toast('✓ 문제가 없습니다'); else { st.tab = 'deploy'; st.history = null; renderAll(); toast(`검사 결과 ${is.length}개를 왼쪽에 표시했습니다. 누르면 고칠 곳으로 이동합니다`) } };

// ================================================================ first-run guide (a card that points at each part of the screen)
const TOUR = [
  ['#tabs', '1. 무엇을 고칠지 고르기', '공정 순서, 장비·인력, 애니메이션, 퀴즈 중 고를 작업을 누릅니다.'],
  ['#left', '2. 목록', '고칠 단계·장비·문항을 고릅니다. 「끌어다 놓기」 칸의 장비·작업자·라바콘을 가운데 화면으로 끌어 놓으면 그 자리에 배치됩니다.'],
  ['#frameWrap', '3. 실제 시뮬레이터 미리보기', '고치면 바로 바뀝니다. 「애니메이션」에서 번호 점을 끌면 장비가 지나가는 위치가 바뀝니다.'],
  ['#tl', '4. 타임라인', '눌러서 원하는 시점으로 이동합니다. ◆를 끌면 동작 시점, 단계 칸 오른쪽 끝을 끌면 단계 길이가 바뀝니다.'],
  ['#right', '5. 세부 설정', '고른 항목의 이름, 시간, 위치, 색 같은 값을 고칩니다. 잘못 고쳐도 Ctrl+Z로 되돌릴 수 있습니다.'],
  ['#bFind', '6. 찾기', 'Ctrl+K를 누르고 「굴삭기」, 「다짐」처럼 치면 그 항목으로 바로 갑니다.'],
  ['#bPublish', '7. 사이트에 반영', '바뀐 항목 목록을 확인하고 반영합니다. 누르기 전까지 실제 사이트는 바뀌지 않으며, 편집 내용은 이 브라우저에 자동 저장됩니다.'],
];
let tourStep = -1;
function tour(n) {
  document.querySelectorAll('#tourHi,#tourCard').forEach(e => e.remove());
  if (n < 0 || n >= TOUR.length) { tourStep = -1; store.set('radr.editor.tour', true); return }
  tourStep = n; const [sel, title, body] = TOUR[n]; const r = $(sel).getBoundingClientRect();
  document.body.append(h('div', { id: 'tourHi', style: `left:${r.left - 4}px;top:${r.top - 4}px;width:${r.width + 8}px;height:${r.height + 8}px` }));
  const card = h('div', { id: 'tourCard', role: 'dialog', 'aria-label': '화면 안내' }, h('b', {}, title), h('p', {}, body),
    h('div', { class: 'row', style: 'justify-content:space-between' }, h('button', { class: 'sm ghost', onclick: () => tour(-1) }, '건너뛰기'),
      h('span', { class: 'row fix', style: 'gap:6px' }, n ? h('button', { class: 'sm', onclick: () => tour(n - 1) }, '이전') : null, h('button', { class: 'sm pri', onclick: () => tour(n + 1) }, n === TOUR.length - 1 ? '시작하기' : `다음 (${n + 1}/${TOUR.length})`))));
  document.body.append(card);
  // beside the target where there is room: below, above, then right/left
  const cw = card.offsetWidth, chh = card.offsetHeight, W = innerWidth, H = innerHeight; let x, y;
  if (r.bottom + chh + 16 < H) { y = r.bottom + 12; x = r.left } else if (r.top - chh - 16 > 0) { y = r.top - chh - 12; x = r.left }
  else { y = r.top + 12; x = r.right + cw + 16 < W ? r.right + 12 : r.left - cw - 12 }
  card.style.left = Math.max(12, Math.min(W - cw - 12, x)) + 'px'; card.style.top = Math.max(12, Math.min(H - chh - 12, y)) + 'px';
}
window.addEventListener('resize', () => { if (tourStep >= 0) tour(tourStep) });

// ================================================================ 도움말
function listHelp(L) {
  L.append(h('div', { class: 'help' },
    h('button', { class: 'sm', style: 'margin-bottom:8px', onclick: () => tour(0) }, '화면 안내 다시 보기'),
    h('h3', {}, '빠른 시작'),
    h('ol', { style: 'padding-left:18px;font-size:13px;line-height:1.7' },
      h('li', {}, '「공정 순서」에서 단계를 고르고 이름·시간을 고칩니다'),
      h('li', {}, '「끌어다 놓기」에서 장비·사람·소품을 미리보기 현장으로 끌어 놓습니다'),
      h('li', {}, '미리보기의 번호 점을 끌어 경로를 다듬습니다'),
      h('li', {}, '관절(붐·버킷)은 그래프의 점을 끌어 다듬습니다'),
      h('li', {}, '「퀴즈」에서 문항을 고칩니다'),
      h('li', {}, '오른쪽 위 「사이트에 반영」을 누릅니다')),
    h('p', { class: 'muted', style: 'font-size:12.5px' }, '편집 내용은 이 브라우저에 자동 저장됩니다. 반영하기 전까지 사이트는 바뀌지 않습니다.')));
}
function inspHelp(I) {
  I.append(h('div', { class: 'help' },
    h('h2', {}, '사용 설명서'),
    h('h3', {}, '화면 구성'), h('p', {}, '왼쪽은 목록, 가운데는 실제 시뮬레이터 미리보기, 오른쪽은 고르는 항목의 설정입니다. 고치는 즉시 미리보기에 반영됩니다. 아래 타임라인을 클릭하거나 끌면 원하는 시점으로 이동합니다.'),
    h('h3', {}, '공법 순서 바꾸기'), h('p', {}, '「공정 순서」에서 단계를 끌어 놓습니다. 각 단계에 넣은 장비 움직임·공사 효과는 그 단계와 함께 이동합니다. 새 단계를 만들면 「애니메이션」에서 움직임을 채우세요.'),
    h('h3', {}, '끌어다 놓기'), h('p', {}, '「장비·인력」이나 「애니메이션」 위쪽의 부품함 타일(굴삭기, 작업자, 라바콘 …)이나 기존 장비 이름을 미리보기 현장으로 끌어 놓으면, 지금 단계에 그 자리로 등장합니다. 장비는 대기 지역에서 출동해 그 자리에서 작업하고 복귀합니다. 장비를 뒤쪽 대기 지역에 놓으면 대기 위치가 바뀝니다.'),
    h('h3', {}, '장비·인력 추가'), h('p', {}, '「장비·인력」에서 + 장비 / + 인력 / + 소품을 누릅니다. 장비는 기본 모델(휠로더, 굴삭기 등 9종) 중 하나를 고르고 색·크기를 바꿀 수 있습니다. 실사 모델을 쓰려면 「+ 3D 모델 파일」로 GLB 파일을 올립니다.'),
    h('h3', {}, '움직임(액션) 넣기'), h('p', {}, '「애니메이션」에서 단계를 고른 뒤 「+ 액션 추가」. 이동 경로는 🎯 버튼을 누르고 미리보기 바닥을 클릭해 지점을 찍습니다. 각 지점의 시점(u)은 단계 시작 0 ~ 끝 1입니다.'),
    h('h3', {}, '세밀한 조정'), h('ul', {},
      h('li', {}, '미리보기의 번호 점 끌기: 지점 위치 (같은 자리의 점 「1·2」는 함께 움직임)'),
      h('li', {}, '바닥 더블클릭: 지금 시점에 지점 추가 · 방향키: 선택한 점 0.1 m (Shift 1 m, Alt 0.01 m)'),
      h('li', {}, '「0.5 m 격자」를 켜면 끌 때 반듯하게 맞춰짐'),
      h('li', {}, '[ ] 키: 선택한 지점의 정지 방향 · 대기 위치 방향을 15°씩 회전'),
      h('li', {}, '블렌더처럼: 장비나 지점을 고르면 기즈모(화살표·고리)가 나타납니다. G 이동 · R 회전 · S 크기, 화살표/고리를 끌어 조정 (「0.5 m 격자」를 켜면 0.5 m · 15° 단위)'),
      h('li', {}, 'Delete 지우기 · Ctrl+D 복제 · F 선택한 장비로 카메라 이동'),
      h('li', {}, '바탕화면의 .glb 3D 모델 파일을 미리보기에 끌어 놓으면 그 자리에 장비로 추가, .json 시나리오 파일은 불러오기'),
      h('li', {}, '「경로 자동 만들기」: 왕복 패스·사각형 둘레·두 지점 왕복·대기를 한 번에'),
      h('li', {}, '「이 단계 반복」을 켜고 재생하면 고르는 단계만 계속 돌려 봄'),
      h('li', {}, '타임라인의 ◆를 좌우로 끌기: 키 시점 조정'),
      h('li', {}, '타임라인 단계 칸의 오른쪽 끝을 끌기: 그 단계의 재생 길이 (0.5초 단위)'),
      h('li', {}, '그래프의 점 끌기: 관절 각도·효과 진행도 조정 (Shift = 값만)'),
      h('li', {}, '숫자 칸 + ↑↓ 키, 슬라이더'),
      h('li', {}, '재생 속도 0.25×로 느리게 보며 확인'),
      h('li', {}, '크레이터 크기(소·중·대)를 바꿔 모두 자연스러운지 확인')),
    h('h3', {}, '실사 3D 모델 준비'), h('ul', {},
      h('li', {}, 'GLB(한 파일) 형식, 25MB 이하 권장 · 미터 단위'),
      h('li', {}, '움직이는 부품(붐·암·버킷 등)이 파일 안에서 별도 부품(노드)으로 나뉘어 있어야 관절로 움직일 수 있습니다'),
      h('li', {}, '앞쪽이 +x를 보지 않으면 「방향 보정」으로 맞춥니다')),
    h('h3', {}, '검사'), h('p', {}, '「검사」는 반영을 막는 오류와, 반영은 되지만 확인이 필요한 항목(장비끼리 겹침, 투입 장비 목록과 움직임이 다름, 화면 변화가 없는 단계 등)을 보여 줍니다. 항목을 누르면 고칠 곳으로 이동합니다.'),
    h('h3', {}, '빠른 찾기'), h('p', {}, h('kbd', {}, 'Ctrl+K'), ' 또는 ', h('kbd', {}, '/'), '를 누르고 단어를 치면 단계·장비·동작·퀴즈 문항을 찾아 바로 이동합니다. 예: 「굴삭기 되메우기」, 「다짐」, 「덤프」.'),
    h('h3', {}, '사이트에 반영과 되돌리기'), h('p', {}, '「사이트에 반영」은 GitHub 저장소의 docs/sim/scenario.json을 저장합니다. 반영 전 「저장·배포」 왼쪽에 사이트 버전과 달라진 항목이 모두 나오며, 누르면 그 항목으로 이동합니다. 잘못 반영했다면 「변경 기록」에서 「비교」로 차이를 확인하고, 이전 버전을 「불러오기」 한 뒤 다시 반영하면 됩니다.'),
    h('h3', {}, '액션 복사'), h('p', {}, '「애니메이션」에서 액션을 고르고 「복사」(또는 장비 이름 옆 「모두 복사」) → 다른 단계를 고르고 「붙여넣기」. 같은 동작을 여러 단계에 쓸 때 편합니다.'),
    h('h3', {}, '단축키'), h('p', {}, h('kbd', {}, 'Ctrl+Z'), ' 되돌리기 · ', h('kbd', {}, 'Ctrl+Y'), ' 다시 하기 · ', h('kbd', {}, 'Space'), ' 재생/정지 · ', h('kbd', {}, '←↑↓→'), ' 지점 이동 · ', h('kbd', {}, '[ ]'), ' 방향 회전 · ', h('kbd', {}, 'G'), h('kbd', {}, 'R'), h('kbd', {}, 'S'), ' 이동·회전·크기 · ', h('kbd', {}, 'Delete'), ' 지우기 · ', h('kbd', {}, 'Ctrl+D'), ' 복제 · ', h('kbd', {}, 'F'), ' 카메라 · ', h('kbd', {}, 'Ctrl+K'), ' 찾기 (입력 칸 밖에서)')));
}

// ================================================================ keyboard, boot
document.addEventListener('keydown', e => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement && document.activeElement.tagName);
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#finder').hidden ? openFinder() : closeFinder() }
  else if (!$('#finder').hidden) return;
  else if (e.key === '/' && !typing) { e.preventDefault(); openFinder() }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); e.shiftKey ? redo() : undo() }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); redo() }
  else if (e.code === 'Space' && !typing) { e.preventDefault(); $('#tlPlay').click() }
  else if (!typing && (hotkey(e) || nudge(e) || rotateSel(e))) e.preventDefault();
  else if (e.key === 'Escape' && !$('#pickBanner').hidden) $('#pickCancel').click();
  else if (e.key === 'Escape' && tourStep >= 0) tour(-1);
});
$('#bUndo').onclick = undo; $('#bRedo').onclick = redo;
window.addEventListener('beforeunload', () => store.set('radr.editor.draft', st.data));
(async function boot() {
  let remote = null;
  try { const r = await fetch('../api/local', { cache: 'no-store' }); if (r.ok) { const j = await r.json(); if (j && j.ok) st.local = j } } catch (e) { }
  if (st.local) { $('#bCheck').insertAdjacentHTML('beforebegin', '<a href="../results/" target="_blank" rel="noopener"><button title="교육생이 제출한 평가 결과 (교관용)">평가 결과</button></a>'); $('#bPublish').textContent = '저장'; $('#bPublish').title = '이 망의 로컬 서버에 저장'; document.querySelector('header a[href="../sim/"] button').textContent = '시뮬레이터 열기' }
  try { remote = await fetchRemote() } catch (e) { try { remote = await fetch('../sim/scenario.json', { cache: 'no-cache' }).then(r => r.json()) } catch (e2) { } }
  st.remoteStr = remote ? C.format(remote) : '';
  const draft = store.get('radr.editor.draft', null);
  if (draft && remote && C.format(draft) !== st.remoteStr && confirm('저장만 하고 사이트에 반영하지 않은 편집 내용이 있습니다.\n이어서 편집할까요?\n\n[확인] 이어서 편집   [취소] 사이트의 현재 버전으로 시작')) st.data = draft;
  else st.data = remote || draft;
  if (!st.data) { $('#status').textContent = '시나리오를 불러오지 못했습니다. 인터넷 연결을 확인하세요.'; return }
  await restorePending();
  loadFrame(); renderAll();
  if (!store.get('radr.editor.tour', false)) setTimeout(() => tour(0), 400);
})();
