// KORUMA çalışmasının projeyle bağı: arıza akımı kaynakları (pano cetveliyle aynı akım), eskiyen akım ve projede karşılığı olmayan trafo.
// Saf mantık, DOM yok. Kullanan: src/ext/mvprot.js (pencere, rapor), src/rules/calc.js (MESAJLAR). Test: tests/bulgu-ogtesis-koruma.test.js
// Koordinasyon bağlı akımı her zaman güncel kaynaktan çözer (src/mvprot.js); buradaki denetim, kayıttaki değerin değiştiğini kullanıcıya bildirir.
import { ikSources, isLinked } from './mvprot.js';

export { ikSources };

const pos = (v) => (v !== '' && v != null && +v > 0 ? +v : null);
/** Yuvarlama payı: pencere akımı tam sayıya yuvarlar */
const far = (a, b) => Math.abs(a - b) > Math.max(1, 0.01 * b);

/** Kayıttaki değeri kaynağının şimdiki akımından farklı (ya da kaynağı kalkmış: now = null) Ik maks değerleri: [{id, down, was, now}] */
export function ikDrift(st, project, sources = null) {
  const out = [];
  for (const d of st?.devices || []) {
    const p = st.pairs?.[d.id], was = pos(p?.Imax);
    if (!was || !isLinked(p)) continue;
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
