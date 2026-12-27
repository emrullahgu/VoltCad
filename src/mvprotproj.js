// KORUMA çalışmasının projeyle bağı: arıza akımı kaynakları (pano cetveliyle aynı akım), eskiyen akım ve projede karşılığı olmayan trafo.
// Saf mantık, DOM yok. Kullanan: src/ext/mvprot.js (pencere, rapor), src/rules/calc.js (MESAJLAR). Test: tests/bulgu-ogtesis-koruma.test.js
import { trafoCalc } from './mvprot.js';
import { projectShortCircuit } from './sc60909.js';
import { computeProject } from './panel.js';

const pos = (v) => (v !== '' && v != null && +v > 0 ? +v : null);
/** Yuvarlama payı: pencere akımı tam sayıya yuvarlar */
const far = (a, b) => Math.abs(a - b) > Math.max(1, 0.01 * b);

/**
 * Projeden / çalışmanın kendi trafosundan alınabilen en büyük arıza akımları.
 * Pano akımı pano cetvelindekidir (ağdaki ikinci trafo dahil); elle girilmiş Ik3 yerine zincir değeri verilir.
 * @returns {{key: string, kind: 'bus'|'pano'|'trafo', name: string, I: number, U: number}[]} I [A], U [kV]
 */
export function ikSources(st, project) {
  const out = [], list = project?.list || [];
  try {
    const sc = project?.source && projectShortCircuit(project.source, list);
    if (sc?.source?.bus) {
      const U = sc.source.Un / 1000, res = computeProject(list, project.source);
      out.push({ key: 'bus', kind: 'bus', name: '', I: sc.source.bus.Ik3, U });
      for (const pn of list) { const r = res.get(pn.name); if (r?.sc && !r.IkUnk) out.push({ key: `pano:${pn.name}`, kind: 'pano', name: pn.name, I: r.IkNet > 0 ? r.IkNet * 1000 : r.sc.Ik3, U }); }
    }
  } catch { /* zincir hesaplanamadı */ }
  for (const d of st?.devices || []) if (d.kind === 'trafo') { const c = trafoCalc(d); if (c) out.push({ key: `trafo:${d.id}`, kind: 'trafo', name: d.name, I: c.Ith2, U: c.U2 }); }
  return out;
}

/** Kaynağından bir kez kopyalanmış, kaynağı sonradan değişmiş (ya da kalkmış: now = null) Ik maks değerleri: [{id, down, was, now}] */
export function ikDrift(st, project, sources = null) {
  const out = [];
  for (const d of st?.devices || []) {
    const p = st.pairs?.[d.id], was = pos(p?.Imax);
    if (!was || !/^(bus$|pano:|trafo:)/.test(String(p.src || ''))) continue;
    const now = (sources ||= ikSources(st, project)).find((s) => s.key === p.src)?.I ?? null;
    if (now == null || far(was, now)) out.push({ id: d.id, down: d.name, was, now });
  }
  return out;
}

/** Projede (kaynak + ağ modeli) Sr, uk değeri aynı trafosu bulunmayan çalışma trafoları; her proje trafosu bir kez eşlenir */
export function trafoDrift(st, project, net = null) {
  const P = [project?.source, ...(net?.sources || []).filter((s) => s?.kind === 'mvtrafo' || s?.kind === 'trafo').map((s) => ({ ...s.params, SkQ: s.params?.SkQmax }))].filter((s) => pos(s?.Sr) && pos(s?.uk));
  if (!P.length) return [];
  const left = [...P], out = [], near = (a, b) => Math.abs(a - b) <= 1e-3 * b;
  for (const d of (st?.devices || []).filter((x) => x.kind === 'trafo' && pos(x.Sr) && pos(x.uk))) {
    const same = left.filter((s) => near(+d.Sr, +s.Sr) && near(+d.uk, +s.uk)), sk = (s) => !pos(d.SkQ) || !pos(s.SkQ) || near(+d.SkQ, +s.SkQ), m = same.find(sk) || same[0];
    if (m) left.splice(left.indexOf(m), 1);
    if (!m || !sk(m)) out.push({ id: d.id, name: d.name, Sr: +d.Sr, uk: +d.uk, SkQ: pos(d.SkQ), project: m ? null : P.map((s) => ({ Sr: +s.Sr, uk: +s.uk })), SkQnow: m ? +m.SkQ : null });
  }
  return out;
}
export const projectLink = (st, project, net = null) => ({ ik: ikDrift(st, project), trafo: trafoDrift(st, project, net) });
