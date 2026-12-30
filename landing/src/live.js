// The phase list and equipment shown on this page come from the simulator's own
// scenario (docs/sim/scenario.json), so edits made in the maintenance tool appear here too.
// data.js keeps a built-in copy that is shown until the scenario loads (or if it cannot load).
import { useEffect, useState } from 'react';
import { PHASES, EQUIP, EQUIP_ORDER } from './data.js';

export const FALLBACK = { phases: PHASES, equip: EQUIP, order: EQUIP_ORDER, live: false };

export function fromScenario(d) {
  const eqs = (d.actors || []).filter((a) => a.kind === 'equipment');
  const equip = {};
  eqs.forEach((a) => { equip[a.id] = { name: a.name, en: a.en || '', role: a.role || '', specs: a.specs || [] }; });
  const phases = (d.phases || []).map((p) => ({
    title: p.title, en: p.en || '', min: p.real, goal: p.goal || '', steps: p.steps || [],
    equip: (p.equip || []).filter((k) => equip[k]),
    see: p.see || (PHASES.find((s) => s.title === p.title) || {}).see || '',
  }));
  return { phases, equip, order: eqs.map((a) => a.id), live: true };
}

export function useScenario() {
  const [sc, setSc] = useState(FALLBACK);
  useEffect(() => {
    fetch('./sim/scenario.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d && Array.isArray(d.phases) && d.phases.length) setSc(fromScenario(d)); })
      .catch(() => {});
  }, []);
  return sc;
}
