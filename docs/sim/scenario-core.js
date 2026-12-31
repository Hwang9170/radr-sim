/* RADR scenario core — shared by the simulator (docs/sim), the editor (docs/editor) and the tests.
   Holds the scenario vocabulary (models, joints, actions, effects), the safe expression evaluator,
   validation and the JSON formatter. No DOM, no three.js. */
(function (root) {
  'use strict';

  // Built-in 3D models. joints: name -> {label, unit, min, max, rest}; rest is the pose when no track drives it.
  // 'deg' joints are rotations in degrees, 'm' are offsets in metres, '0-1' are amounts.
  const COMMON_JOINTS = {
    pitch: { label: '차체 앞뒤 기울기', unit: 'deg', min: -45, max: 45, rest: 0 },
    roll: { label: '차체 좌우 기울기', unit: 'deg', min: -45, max: 45, rest: 0 },
    lift: { label: '차체 높이', unit: 'm', min: -2, max: 30, rest: 0 }
  };
  const MODELS = {
    eod: { label: 'EOD·피해평가 차량', kind: 'equipment', joints: {}, attach: ['body'] },
    loader: { label: '휠로더', kind: 'equipment', joints: { arm: { label: '붐(팔) 각도', unit: 'deg', min: -40, max: 40, rest: -5.73 }, bucket: { label: '버킷 각도', unit: 'deg', min: -60, max: 60, rest: 5.16 } }, attach: ['body', 'bucket', 'rear'], autoArm: true },
    dump: { label: '덤프트럭', kind: 'equipment', joints: { bed: { label: '적재함 들기', unit: 'deg', min: 0, max: 60, rest: 0 }, load: { label: '적재량', unit: '0-1', min: 0, max: 1, rest: 0 } }, attach: ['body', 'bed', 'rear'] },
    saw: { label: '콘크리트 절단기', kind: 'equipment', joints: { bladeY: { label: '블레이드 높이', unit: 'm', min: 0, max: 1, rest: 0.55 } }, spins: ['blade'], attach: ['body', 'blade'] },
    excavator: { label: '굴삭기', kind: 'equipment', joints: { swing: { label: '상부 선회', unit: 'deg', min: -180, max: 180, rest: 0 }, boom: { label: '붐 각도', unit: 'deg', min: -30, max: 75, rest: 31.51 }, arm: { label: '암 각도', unit: 'deg', min: -160, max: -20, rest: -131.78 }, bucket: { label: '버킷 각도', unit: 'deg', min: -90, max: 120, rest: 68.75 } }, attach: ['body', 'bucket', 'rear'] },
    roller: { label: '진동롤러', kind: 'equipment', joints: {}, spins: ['drum'], attach: ['body', 'rear'] },
    mixer: { label: '부피계량식 믹서트럭', kind: 'equipment', joints: { chute: { label: '슈트 각도', unit: 'deg', min: -60, max: 90, rest: 63.03 } }, shows: ['stream'], attach: ['body', 'chute', 'rear'] },
    sweeper: { label: '노면청소차', kind: 'equipment', joints: {}, spins: ['brushes'], shows: ['beacon'], attach: ['body', 'brush', 'rear'] },
    painter: { label: '차선도색기', kind: 'equipment', joints: {}, shows: ['spray'], attach: ['body'] },
    jet: { label: '전투기', kind: 'aircraft', joints: {}, shows: ['gear'], attach: ['body'] },
    person: { label: '사람(작업자)', kind: 'person', joints: {}, attach: ['body'] },
    bar: { label: '막대(스크리드 등)', kind: 'prop', joints: {}, attach: ['body'], params: ['w', 'h', 'len'] },
    box: { label: '상자·기자재', kind: 'prop', joints: {}, attach: ['body'], params: ['w', 'h', 'len'] },
    cone: { label: '라바콘', kind: 'prop', joints: {}, attach: ['body'] },
    barrier: { label: '바리케이드', kind: 'prop', joints: {}, attach: ['body'] },
    light: { label: '조명탑', kind: 'prop', joints: { mast: { label: '마스트 높이', unit: 'm', min: 0, max: 6, rest: 3 } }, shows: ['lamp'], attach: ['body'] },
    gltf: { label: '3D 모델 파일 (GLB/glTF)', kind: 'equipment', joints: {}, attach: ['body', 'rear'] }
  };
  const KINDS = { equipment: '장비', person: '인력', prop: '소품', aircraft: '항공기' };
  const POSES = { walk: '걷기(자동)', stand: '서 있기', wave: '수신호', hold: '도구 들기', crouch: '쪼그려 앉기', point: '가리키기' };
  const ACTIONS = {
    move: '이동 경로', joint: '관절 움직임', spin: '회전(블레이드·드럼)', show: '보이기/깜박이기', emit: '먼지·분진', vibrate: '진동', pose: '자세(인력)'
  };
  const EFFECTS = {
    blast: '폭발(크레이터 생성)', measure: '치수 측정 표시', debrisL: '파편 제거(왼쪽)', debrisR: '파편 제거(오른쪽)', cut: '포장 절단선',
    exc: '굴착', fill: '되메우기', heap: '골재 더미', comp: '다짐', conc: '콘크리트 타설', cure: '양생', sweep: 'FOD 청소', mark: '중심선 도색'
  };
  const METERS = {
    alert: '상황 (경보/탄착)', assess: '측정 진행', debris: '파편 제거율', cut: '절단 길이', exc: '굴착률', fill: '되메움 높이', comp: '다짐 패스',
    conc: '타설량', cure: '양생 경과', sweep: 'FOD 수거율', mark: '중심선 도색', progress: '단계 진행률'
  };
  const EASES = { smooth: '부드럽게', linear: '일정하게', step: '즉시 전환', in: '점점 빠르게', out: '점점 느리게' };
  const VARS = ['S', 'R', 'upR', 'D', 'L', 'LANE', 'PI'];
  const FUNCS = ['cos', 'sin', 'abs', 'min', 'max', 'sqrt', 'round'];

  function jointsOf(actor) {
    const m = MODELS[actor && actor.model && actor.model.base] || {};
    const j = Object.assign({}, m.joints || {});
    if (actor && actor.model && actor.model.base === 'gltf') Object.entries(actor.model.joints || {}).forEach(([k, v]) => { j[k] = { label: v.label || k, unit: v.unit || 'deg', min: v.min ?? -180, max: v.max ?? 180, rest: v.rest ?? 0 } });
    return Object.assign(j, COMMON_JOINTS);
  }
  function spinsOf(actor) { const m = MODELS[actor.model.base] || {}; return (m.spins || []).concat(actor.model.base === 'gltf' ? Object.keys(actor.model.spins || {}) : []) }
  function showsOf(actor) { const m = MODELS[actor.model.base] || {}; return (m.shows || []).concat(actor.model.base === 'gltf' ? Object.keys(actor.model.shows || {}) : []) }

  // ---------- expressions: numbers or small formulas over crater variables ----------
  const exprCache = new Map();
  const TOKEN = /\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+)|([A-Za-z_]\w*)|(\*\*|[-+*/(),]))/gy;
  function compile(src) {
    if (exprCache.has(src)) return exprCache.get(src);
    let out = '', m, last = 0; TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < src.length && (m = TOKEN.exec(src))) {
      last = TOKEN.lastIndex;
      if (m[1]) out += m[1];
      else if (m[2]) { if (VARS.includes(m[2])) out += 'v.' + m[2]; else if (FUNCS.includes(m[2])) out += 'Math.' + m[2]; else throw new Error(`알 수 없는 이름 "${m[2]}"`) }
      else out += m[3];
    }
    if (src.slice(last).trim()) throw new Error(`수식에 쓸 수 없는 문자: "${src.slice(last).trim()}"`);
    // eslint-disable-next-line no-new-func
    const fn = new Function('v', '"use strict";return (' + (out || '0') + ');');
    exprCache.set(src, fn); return fn;
  }
  function evalExpr(v, vars) {
    if (typeof v === 'number') return v;
    if (v === undefined || v === null || v === '') return 0;
    const r = compile(String(v))(vars);
    if (typeof r !== 'number' || !isFinite(r)) throw new Error(`수식 결과가 숫자가 아닙니다: ${v}`);
    return r;
  }
  function craterVars(sizeKey, lane) {
    const SIZES = { small: { dia: 4.5, depth: 1.5, lip: 0.30 }, medium: { dia: 7.5, depth: 2.2, lip: 0.45 }, large: { dia: 12, depth: 3.2, lip: 0.60 } };
    const c = SIZES[sizeKey] || SIZES.medium; const R = c.dia / 2; const upR = R * 1.6; const S = Math.ceil((upR + 0.4) * 2) / 2;
    return { S, R, upR, D: c.depth, L: c.lip, LANE: lane || 28, PI: Math.PI };
  }

  // ---------- validation (returns [{level:'error'|'warn', where, msg, nav}]) ----------
  // nav = where the editor should jump to fix it (same shape as diff() entries)
  function validate(sc) {
    const out = []; let nav = null;
    const err = (where, msg, n) => out.push({ level: 'error', where, msg, nav: n || nav }); const warn = (where, msg, n) => out.push({ level: 'warn', where, msg, nav: n || nav });
    if (!sc || typeof sc !== 'object') { err('전체', '시나리오가 비어 있습니다'); return out }
    const phases = sc.phases || [], actors = sc.actors || [];
    if (!phases.length) err('공정', '단계가 하나도 없습니다');
    const pids = new Set(), aids = new Map();
    actors.forEach((a, i) => {
      const w = `장비·인력 「${a.name || a.id || i + 1}」`; nav = { tab: 'actors', actor: a.id };
      if (!a.id || !/^[a-z][a-z0-9_]*$/.test(a.id)) err(w, 'ID는 영문 소문자로 시작하고 영문·숫자·_만 쓸 수 있습니다');
      if (aids.has(a.id)) err(w, `ID "${a.id}"가 중복됩니다`); aids.set(a.id, a);
      if (!KINDS[a.kind]) err(w, `종류가 올바르지 않습니다: ${a.kind}`);
      if (!a.model || !MODELS[a.model.base]) err(w, `3D 모델이 올바르지 않습니다: ${a.model && a.model.base}`);
      else if (a.model.base === 'gltf' && !a.model.url) err(w, '3D 모델 파일(GLB)을 지정하세요');
      if (!a.name) warn(w, '이름이 비어 있습니다');
      if (a.kind === 'equipment' && !a.park) err(w, '대기 위치가 없습니다');
      if (a.kind === 'equipment' && !a.short) warn(w, '화면 라벨(약칭)이 비어 있습니다');
    });
    const vars = craterVars('large', sc.lane);
    const chkExpr = (w, v) => { try { evalExpr(v, vars) } catch (e) { err(w, e.message) } };
    phases.forEach((p, i) => {
      const w = `단계 ${String(i).padStart(2, '0')} 「${p.title || p.id}」`; nav = { tab: 'phases', phase: p.id };
      if (!p.id || !/^[a-z][a-z0-9_]*$/.test(p.id)) err(w, '단계 ID는 영문 소문자로 시작해야 합니다');
      if (pids.has(p.id)) err(w, `단계 ID "${p.id}"가 중복됩니다`); pids.add(p.id);
      if (!p.title) err(w, '제목이 비어 있습니다');
      if (!(p.dur > 0)) err(w, '시뮬레이션 길이(초)는 0보다 커야 합니다');
      if (!(p.real >= 0)) err(w, '실제 소요 시간(분)이 올바르지 않습니다');
      if (p.meter && !METERS[p.meter.type]) err(w, `계기판 종류가 올바르지 않습니다: ${p.meter.type}`);
      (p.equip || []).forEach(id => { if (!aids.has(id)) err(w, `투입 장비 "${id}"가 장비 목록에 없습니다`) });
      (p.process || []).forEach((pr, j) => {
        nav = { tab: 'anim', phase: p.id, proc: j };
        if (!EFFECTS[pr.effect]) err(w, `공사 효과 종류가 올바르지 않습니다: ${pr.effect}`);
        chkKeys(w + ` · 효과 ${EFFECTS[pr.effect] || pr.effect}`, pr.keys);
      });
      (p.actions || []).forEach((a, j) => {
        const aw = `${w} · 액션 ${j + 1} (${ACTIONS[a.type] || a.type})`; nav = { tab: 'anim', phase: p.id, act: j, actor: a.actor };
        if (!ACTIONS[a.type]) { err(aw, `액션 종류가 올바르지 않습니다: ${a.type}`); return }
        const actor = aids.get(a.actor);
        if (!actor) { err(aw, `대상 "${a.actor}"가 장비·인력 목록에 없습니다`); return }
        rng(aw, a.from, a.to);
        if (a.type === 'move') {
          if (!Array.isArray(a.keys) || !a.keys.length) err(aw, '이동 키프레임이 없습니다');
          else { let pu = -1; a.keys.forEach((k, n) => { if (!(k.u >= 0 && k.u <= 1)) err(aw, `키 ${n + 1}: 시점(u)은 0~1이어야 합니다`); if (k.u < pu) err(aw, `키 ${n + 1}: 시점이 앞 키보다 빠릅니다`); pu = k.u; chkExpr(aw + ` 키 ${n + 1} x`, k.x); chkExpr(aw + ` 키 ${n + 1} z`, k.z); if (k.y !== undefined) chkExpr(aw + ` 키 ${n + 1} y`, k.y) }) }
          if (a.trip && actor.kind !== 'equipment') warn(aw, '대기 지역 출동/복귀는 장비에만 적용됩니다');
          if (a.trip && a.keys && a.keys.length && (a.keys[0].u < a.trip[0] || a.keys[a.keys.length - 1].u > a.trip[1])) warn(aw, '키프레임이 출동~복귀 구간 밖에 있습니다');
        }
        if (a.type === 'joint') { const js = jointsOf(actor); if (!js[a.joint]) err(aw, `"${actor.name}"에는 관절 "${a.joint}"가 없습니다`); chkKeys(aw, a.keys); if (a.repeat !== undefined && !(a.repeat >= 1)) err(aw, '반복 횟수는 1 이상이어야 합니다') }
        if (a.type === 'spin' && !spinsOf(actor).includes(a.joint)) err(aw, `"${actor.name}"에는 회전 부품 "${a.joint}"가 없습니다`);
        if (a.type === 'show' && !showsOf(actor).includes(a.target)) err(aw, `"${actor.name}"에는 표시 부품 "${a.target}"가 없습니다`);
        if (a.type === 'pose' && !POSES[a.pose]) err(aw, `자세가 올바르지 않습니다: ${a.pose}`);
        if (a.type === 'pose' && actor.kind !== 'person') warn(aw, '자세는 인력에만 적용됩니다');
      });
      lintPhase(p, w, aids);
    });
    function chkKeys(w, keys) {
      if (!Array.isArray(keys) || !keys.length) { err(w, '키프레임이 없습니다'); return }
      let pc = -1; keys.forEach((k, n) => { if (!Array.isArray(k) || typeof k[0] !== 'number' || typeof k[1] !== 'number') { err(w, `키 ${n + 1} 형식 오류`); return } if (k[0] < 0 || k[0] > 1) err(w, `키 ${n + 1}: 위치는 0~1이어야 합니다`); if (k[0] < pc) err(w, `키 ${n + 1}: 위치가 앞 키보다 빠릅니다`); pc = k[0] });
    }
    function rng(w, a, b) { if (a !== undefined && !(a >= 0 && a <= 1)) err(w, '시작 시점은 0~1'); if (b !== undefined && !(b >= 0 && b <= 1)) err(w, '끝 시점은 0~1'); if (a !== undefined && b !== undefined && a >= b) err(w, '끝 시점은 시작 시점보다 뒤여야 합니다') }
    // quiz
    const q = sc.quiz || {};
    const chkQ = (list, name, set) => (list || []).forEach((x, i) => {
      const w = `퀴즈 ${name} ${i + 1}번`; nav = { tab: 'quiz', set, quiz: i };
      if (!x.q) err(w, '질문이 비어 있습니다');
      if (!Array.isArray(x.o) || x.o.length < 2) err(w, '보기가 2개 이상 필요합니다');
      else { if (x.o.some(o => !String(o || '').trim())) err(w, '빈 보기가 있습니다'); if (new Set(x.o).size !== x.o.length) err(w, '같은 보기가 두 번 있습니다') }
      if (x.ph !== undefined && x.ph !== null && x.ph !== '' && !pids.has(x.ph)) err(w, `관련 단계 "${x.ph}"가 없습니다`);
      if (x.sc !== undefined && x.sc !== null && x.sc !== '' && !pids.has(x.sc)) err(w, `장면 단계 "${x.sc}"가 없습니다`);
      if (!x.ex) warn(w, '해설이 비어 있습니다');
    });
    chkQ(q.general, '종합', 'general'); chkQ(q.english, '영어', 'english');
    nav = { tab: 'quiz', set: 'general' };
    const need = { '절차': 4, '장비': 3, '수치': 2, '용어': 1 };
    Object.entries(need).forEach(([c, n]) => { const have = (q.general || []).filter(x => x.c === c).length; if (have < n) err('퀴즈 종합', `「${c}」 문항이 ${n}개 이상 필요합니다 (지금 ${have}개) — 종합 평가는 절차4·장비3·수치2·용어1 문항을 뽑습니다`) });
    nav = { tab: 'quiz', set: 'english' };
    if ((q.english || []).length < 8) err('퀴즈 영어', `영어 문항이 8개 이상 필요합니다 (지금 ${(q.english || []).length}개)`);
    if (![...aids.values()].some(a => a.kind === 'equipment')) err('장비', '장비가 하나 이상 있어야 합니다', { tab: 'actors' });
    return out;

    // content checks that do not block publishing: what learners see vs what the data says
    function lintPhase(p, w, aids) {
      const acts = p.actions || [], ph = { tab: 'phases', phase: p.id };
      if (!acts.length && !(p.process || []).length) warn(w, '움직임도 공사 효과도 없어 화면에 아무 변화가 없습니다', { tab: 'anim', phase: p.id });
      const movers = new Set(acts.filter(a => aids.get(a.actor) && aids.get(a.actor).kind === 'equipment').map(a => a.actor));
      (p.equip || []).forEach(id => { const a = aids.get(id); if (a && a.kind === 'equipment' && !movers.has(id)) warn(w, `「${a.name}」이(가) 투입 장비 목록에 있지만 이 단계에서 움직임이 없습니다`, { tab: 'anim', phase: p.id }) });
      movers.forEach(id => { if (!(p.equip || []).includes(id)) warn(w, `「${aids.get(id).name}」이(가) 움직이지만 투입 장비 목록에 없습니다 — 화면 장비 안내와 안내 페이지에 빠집니다`, ph) });
      // equipment parked on top of each other: sample every move at all three crater sizes
      const tracks = {};
      ['small', 'medium', 'large'].forEach(size => {
        const v = craterVars(size, sc.lane); const tr = {};
        acts.forEach((a, j) => {
          if (a.type !== 'move' || !Array.isArray(a.keys) || !movers.has(a.actor)) return;
          try { (tr[a.actor] = tr[a.actor] || []).push(...a.keys.map(k => ({ u: k.u, x: evalExpr(k.x, v), z: evalExpr(k.z, v), j }))) } catch (e) { }
        });
        Object.values(tr).forEach(ks => ks.sort((a, b) => a.u - b.u)); tracks[size] = tr;
      });
      const at = (ks, u) => {
        if (!ks.length || u < ks[0].u || u > ks[ks.length - 1].u) return null;
        for (let n = 1; n < ks.length; n++) if (u <= ks[n].u) { const a = ks[n - 1], b = ks[n], t = b.u > a.u ? (u - a.u) / (b.u - a.u) : 1; return [a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, a.j] }
        const l = ks[ks.length - 1]; return [l.x, l.z, l.j];
      };
      const SZ = { small: '소형', medium: '중형', large: '대형' }; const ids = [...movers]; const seen = new Set();
      for (let i = 0; i < ids.length; i++) for (let k = i + 1; k < ids.length; k++) for (const size of ['small', 'medium', 'large']) {
        const A = tracks[size][ids[i]] || [], B = tracks[size][ids[k]] || []; const pair = ids[i] + ids[k]; if (seen.has(pair)) continue;
        for (let u = 0; u <= 1.0001; u += 0.005) {
          const a = at(A, u), b = at(B, u); if (!a || !b) continue;
          const dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
          if (dist < 2.5) { seen.add(pair); warn(w, `「${aids.get(ids[i]).name}」과(와) 「${aids.get(ids[k]).name}」이(가) ${SZ[size]} 크레이터에서 겹칩니다 (시점 ${u.toFixed(2)}, 중심 거리 ${dist.toFixed(1)} m)`, { tab: 'anim', phase: p.id, act: a[2], actor: ids[i], u }); break }
        }
      }
    }
  }

  // ---------- pretty JSON: short arrays and keyframes on one line ----------
  function format(sc) {
    const s = JSON.stringify(sc, null, 2)
      .replace(/\[\s+([^\[\]{}]*?)\s+\]/g, (m, a) => m.length < 120 ? '[' + a.split(/,\s*\n\s*/).join(', ') + ']' : m)
      .replace(/\{\s+("u"[^{}]*?)\s+\}/g, (m, a) => '{' + a.replace(/\s*\n\s*/g, ' ') + '}');
    return s + '\n';
  }

  // ---------- what changed between two scenarios (old a → new b), in plain words ----------
  // Each entry: { area: 'phase'|'actor'|'quiz'|'all', kind: 'add'|'del'|'mod'|'move', where, msg, nav }
  // nav tells the editor where to jump: { tab, phase (id), actor (id), set, quiz (index) }
  const PH_FIELDS = { title: '제목', en: '영문 제목', real: '실제 소요 시간', dur: '재생 길이', goal: '목표', see: '안내 페이지 설명', steps: '세부 절차', meter: '계기판', equip: '투입 장비', dust: '먼지', camera: '카메라' };
  const AC_FIELDS = { name: '이름', short: '짧은 이름', en: '영문 이름', role: '역할', specs: '제원', model: '모델·색·크기', park: '대기 위치', sound: '소리', labelH: '이름표 높이', ring: '선택 표시', tool: '도구', dust: '먼지', label: '이름표', kind: '종류' };
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  function diff(a, b) {
    a = a || {}; b = b || {}; const out = [];
    const push = (area, kind, where, msg, nav) => out.push({ area, kind, where, msg, nav });
    if (!same(a.title, b.title)) push('all', 'mod', '전체', '시뮬레이터 제목', { tab: 'phases' });
    if (!same(a.lane, b.lane)) push('all', 'mod', '전체', '활주로 설정', { tab: 'phases' });
    const nameOf = (list, id) => { const x = (list || []).find(v => v.id === id); return x ? x.name || id : id };
    // actors first: phase entries below refer to them by name
    const aA = new Map((a.actors || []).map(x => [x.id, x])), bA = new Map((b.actors || []).map(x => [x.id, x]));
    bA.forEach((x, id) => {
      const nav = { tab: 'actors', actor: id };
      if (!aA.has(id)) return push('actor', 'add', x.name || id, '새로 추가', nav);
      const o = aA.get(id); const keys = [...new Set([...Object.keys(o), ...Object.keys(x)])].filter(k => k !== 'id' && !same(o[k], x[k]));
      if (keys.length) push('actor', 'mod', x.name || id, keys.map(k => AC_FIELDS[k] || k).join(', ') + ' 수정', nav);
    });
    aA.forEach((x, id) => { if (!bA.has(id)) push('actor', 'del', x.name || id, '삭제', null) });
    // phases, matched by id
    const aP = new Map((a.phases || []).map((p, i) => [p.id, [p, i]])), bP = new Map((b.phases || []).map((p, i) => [p.id, [p, i]]));
    const label = (p, i) => `${String(i).padStart(2, '0')} ${p.title || p.id}`;
    const ordA = (a.phases || []).map(p => p.id).filter(id => bP.has(id)), ordB = (b.phases || []).map(p => p.id).filter(id => aP.has(id));
    if (!same(ordA, ordB)) push('phase', 'move', '공정 순서', '단계 순서 변경', { tab: 'phases' });
    bP.forEach(([p, i], id) => {
      const nav = { tab: 'phases', phase: id };
      if (!aP.has(id)) return push('phase', 'add', label(p, i), '새 단계 추가', nav);
      const o = aP.get(id)[0];
      const fields = Object.keys(PH_FIELDS).filter(k => !same(o[k], p[k])).map(k => PH_FIELDS[k]);
      const extra = Object.keys(Object.assign({}, o, p)).filter(k => !(k in PH_FIELDS) && !['id', 'actions', 'process'].includes(k) && !same(o[k], p[k]));
      if (fields.length || extra.length) push('phase', 'mod', label(p, i), [...fields, ...extra].join(', ') + ' 수정', nav);
      if (!same(o.process, p.process)) push('phase', 'mod', label(p, i), `공사 효과 수정 (${(o.process || []).length} → ${(p.process || []).length}개)`, { tab: 'anim', phase: id });
      // actions grouped by who does them
      const group = list => { const m = new Map(); (list || []).forEach(x => { if (!m.has(x.actor)) m.set(x.actor, []); m.get(x.actor).push(x) }); return m };
      const ga = group(o.actions), gb = group(p.actions);
      [...new Set([...ga.keys(), ...gb.keys()])].forEach(who => {
        const x = ga.get(who) || [], y = gb.get(who) || []; if (same(x, y)) return;
        const nm = nameOf(b.actors, who) || nameOf(a.actors, who);
        const msg = !x.length ? `${nm} 움직임 추가 (${y.length}개)` : !y.length ? `${nm} 움직임 삭제 (${x.length}개)` : x.length !== y.length ? `${nm} 움직임 ${x.length} → ${y.length}개` : `${nm} 움직임 수정`;
        push('phase', !x.length ? 'add' : !y.length ? 'del' : 'mod', label(p, i), msg, { tab: 'anim', phase: id, actor: who });
      });
    });
    aP.forEach(([p, i], id) => { if (!bP.has(id)) push('phase', 'del', label(p, i), '단계 삭제', null) });
    // quiz: matched by question text; an add and a delete at the same position count as an edit
    const SETS = { general: '종합 평가', english: '영어 퀴즈' };
    Object.keys(Object.assign({}, SETS, a.quiz, b.quiz)).forEach(set => {
      const qa = ((a.quiz || {})[set]) || [], qb = ((b.quiz || {})[set]) || []; if (same(qa, qb)) return;
      const nmSet = SETS[set] || set; const used = new Set(); const adds = [], dels = [];
      qb.forEach((x, i) => {
        const j = qa.findIndex((y, k) => !used.has(k) && y.q === x.q);
        if (j < 0) return adds.push(i); used.add(j);
        if (!same(qa[j], x)) push('quiz', 'mod', `${nmSet} ${i + 1}번`, `「${short(x.q)}」 보기·해설 등 수정`, { tab: 'quiz', set, quiz: i });
      });
      qa.forEach((y, k) => { if (!used.has(k)) dels.push(k) });
      adds.forEach(i => {
        const k = dels.indexOf(i) >= 0 ? i : -1;
        if (k >= 0) { dels.splice(dels.indexOf(i), 1); push('quiz', 'mod', `${nmSet} ${i + 1}번`, `질문 수정 「${short(qb[i].q)}」`, { tab: 'quiz', set, quiz: i }) }
        else push('quiz', 'add', `${nmSet} ${i + 1}번`, `새 문항 「${short(qb[i].q)}」`, { tab: 'quiz', set, quiz: i });
      });
      dels.forEach(k => push('quiz', 'del', `${nmSet}`, `문항 삭제 「${short(qa[k].q)}」`, null));
    });
    return out;
  }
  function short(s) { s = String(s || '(빈 질문)'); return s.length > 28 ? s.slice(0, 27) + '…' : s }
  // one-line summary for a change log message, e.g. "단계 2곳 · 장비 1개 · 퀴즈 3문항 수정"
  function diffSummary(list) {
    if (!list.length) return '';
    const cnt = area => list.filter(x => x.area === area).length;
    const ph = new Set(list.filter(x => x.area === 'phase' && x.kind !== 'move').map(x => x.where)).size;
    const parts = [];
    if (list.some(x => x.kind === 'move')) parts.push('공정 순서 변경');
    if (ph) parts.push(`단계 ${ph}곳`);
    if (cnt('actor')) parts.push(`장비·인력 ${cnt('actor')}개`);
    if (cnt('quiz')) parts.push(`퀴즈 ${cnt('quiz')}문항`);
    if (cnt('all')) parts.push('전체 설정');
    return parts.join(' · ') + ' 수정';
  }

  // ---------- connect a 3D model's parts by their names (Blender object names) ----------
  // nodes: part names in file order (parents first); parents: {name: parentName}; base: the built-in model it replaces.
  // Joints keep the built-in names so existing animations keep working; parts that are not found stay unlinked.
  const RIG = {
    swing: [/swing|turret|upper_?(body|frame|structure)?|revolv|superstructure|선회|상부/],
    boom: [/boom|붐/],
    arm: [/(^|[^a-z])(arm|stick|dipper)([^a-z]|$)|암|스틱/],
    bucket: [/bucket|shovel|버킷/],
    bed: [/(^|[^a-z])bed([^a-z]|$)|dump_?body|tipper|box_?dump|적재함/],
    chute: [/chute|슈트/],
    bladeY: [/blade_?(arm|lift|mount|frame)|saw_?head|head_?lift/],
    mast: [/mast|마스트/]
  };
  const RIG_ALT = { loader: { arm: [/lift_?arm|loader_?arm|boom|(^|[^a-z])arm([^a-z]|$)|붐|암/] } };
  const RIG_AXIS = { swing: 'y', chute: 'x', bladeY: 'y', mast: 'y' };
  const SPIN_RIG = { drum: /drum|roller_?drum|드럼/, blade: /(^|[^a-z])(blade|disc|disk)([^a-z]|$)|블레이드/, brushes: /brush|브러시/ };
  const SHOW_RIG = { beacon: /beacon|rotat\w*_?light|warning_?light|경광/, spray: /spray|nozzle|분사/ };
  const NOT_PART = /cyl|piston|hydr|(^|[^a-z])rod([^a-z]|$)|pin([^a-z]|$)|bolt|hose|pipe|decal|shadow|collider/;
  const WHEEL = /wheel|tire|tyre|바퀴|휠|타이어/, NOT_WHEEL = /steer|cap|arch|well|fender|guard|nut|bolt|spare/;
  function autoRig(nodes, base, parents) {
    nodes = (nodes || []).filter(Boolean); parents = parents || {};
    const low = n => n.toLowerCase();
    const tpl = (MODELS[base] && MODELS[base].joints) || {};
    const known = !!MODELS[base] && base !== 'gltf';
    const want = known ? Object.keys(tpl) : Object.keys(RIG).filter(k => !['bladeY', 'mast'].includes(k));
    const used = new Set(); const pick = res => nodes.find(n => !used.has(n) && !NOT_PART.test(low(n)) && res.some(r => r.test(low(n))));
    const joints = {}, found = [], missing = [];
    want.forEach(k => {
      const t = tpl[k] || { label: k, unit: 'deg', min: -90, max: 90, rest: 0 };
      const res = (RIG_ALT[base] && RIG_ALT[base][k]) || RIG[k];
      const node = res ? pick(res) : null; if (node) used.add(node);
      if (node || tpl[k]) joints[k] = { label: t.label, node: node || '', axis: RIG_AXIS[k] || (t.unit === 'm' ? 'y' : 'z'), unit: t.unit === '0-1' ? 'm' : t.unit, min: t.min, max: t.max, rest: node ? 0 : t.rest };
      (node ? found : missing).push(k);
    });
    // wheels: every matching part, but not one that sits inside another matching part
    const isW = n => WHEEL.test(low(n)) && !NOT_WHEEL.test(low(n));
    const inside = n => { let p = parents[n], guard = 0; while (p && guard++ < 64) { if (isW(p)) return true; p = parents[p] } return false };
    const wheels = nodes.filter(n => isW(n) && !inside(n));
    const spins = {}, shows = {};
    (known ? MODELS[base].spins || [] : Object.keys(SPIN_RIG)).forEach(k => { const n = SPIN_RIG[k] && nodes.find(x => !used.has(x) && SPIN_RIG[k].test(low(x))); if (n) { spins[k] = { node: n, axis: 'z' }; used.add(n) } });
    (known ? MODELS[base].shows || [] : Object.keys(SHOW_RIG)).forEach(k => { const n = SHOW_RIG[k] && nodes.find(x => !used.has(x) && SHOW_RIG[k].test(low(x))); if (n) { shows[k] = { node: n }; used.add(n) } });
    return { joints, wheels, spins, shows, found, missing };
  }
  // which built-in machine a file most likely is, from its part names (for a brand-new model)
  function guessBase(nodes) {
    let best = 'gltf', score = 0;
    ['excavator', 'loader', 'dump', 'mixer', 'roller', 'saw', 'sweeper'].forEach(b => { const r = autoRig(nodes, b); const sc = r.found.length * 2 + Object.keys(r.spins).length - r.missing.length * 0.5; if (sc > score) { score = sc; best = b } });
    return best;
  }

  const api = { MODELS, KINDS, POSES, ACTIONS, EFFECTS, METERS, EASES, VARS, FUNCS, COMMON_JOINTS, jointsOf, spinsOf, showsOf, evalExpr, craterVars, validate, format, diff, diffSummary, autoRig, guessBase };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RADRCore = api;
})(typeof self !== 'undefined' ? self : this);
