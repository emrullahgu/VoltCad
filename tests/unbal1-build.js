// IEEE 4 ve 13 düğüm test fiderlerinden dengesiz akış ağı kurucuları (tests/unbal1*.test.js ortak yardımcı).
import * as X from '../src/net/cmatrix.js';
import { FT, INCH, MILE, overheadLine, concentricCable, perKmFromMile, scaleMat, embed3, phaseIdx } from '../src/net/linecalc.js';
import { IEEE4, IEEE13_CONFIG, IEEE13_SEGMENTS, IEEE13_REG, IEEE13_XF, IEEE13_LOADS, IEEE13_DIST, IEEE13_CAPS, IEEE13_COND, IEEE13_SPACING, IEEE13_GEOM, IEEE13_CN606 } from './unbal1-fixtures.js';

const { C } = X;
const SQ3 = Math.sqrt(3);
const rk = (r) => (r * 1000) / MILE; // Ω/mil → Ω/km
const cond = (ph, p, c) => ({ ph, x: p[0] * FT, y: p[1] * FT, gmr: c.gmr * FT, r: rk(c.r), d: c.d * INCH });

/** IEEE 4 düğüm hat geometrisi (4 telli ya da 3 telli) */
export function ieee4Line(wire4 = true) {
  const P = IEEE4.pos, pc = IEEE4.phaseCond, nc = IEEE4.neutralCond;
  return overheadLine({ f: IEEE4.f, rho: IEEE4.rho, phases: ['a', 'b', 'c'].map((ph) => cond(ph, P[ph], pc)), neutrals: wire4 ? [cond('n', P.n, nc)] : [] });
}

/** IEEE 4 düğüm ağı: conn 'YNyn0' | 'Dyn1', load 'bal' | 'unbal' */
export function ieee4Net(conn = 'YNyn0', load = 'bal', { shunt = false } = {}) {
  const line1 = ieee4Line(conn === 'YNyn0');
  const line2 = ieee4Line(true);
  const L1 = (IEEE4.L12 * FT) / 1000, L2 = (IEEE4.L34 * FT) / 1000;
  const U1 = IEEE4.kV1 * 1000, U2 = IEEE4.kV2 * 1000;
  return {
    nodes: [{ id: '1', Un: U1 }, { id: '2', Un: U1 }, { id: '3', Un: U2 }, { id: '4', Un: U2 }],
    source: { node: '1', E: U1 / SQ3 },
    branches: [
      { id: 'L12', from: '1', to: '2', kind: 'line', Z: scaleMat(line1.Zabc, L1), Y: shunt && line1.Yabc ? scaleMat(line1.Yabc, L1) : null, tn: line1.tn },
      { id: 'T23', from: '2', to: '3', kind: 'xf', xf: { conn, Sn: IEEE4.xf.Sn, Uh: U1, Ul: U2, R: IEEE4.xf.R, X: IEEE4.xf.X } },
      { id: 'L34', from: '3', to: '4', kind: 'line', Z: scaleMat(line2.Zabc, L2), Y: shunt && line2.Yabc ? scaleMat(line2.Yabc, L2) : null, tn: line2.tn },
    ],
    loads: [{ id: 'Y4', node: '4', conn: 'abc', wiring: 'Y', model: 'PQ', S: IEEE4.loads[load].map(([P, pf]) => C(P * 1e3, P * 1e3 * Math.tan(Math.acos(pf)))) }],
  };
}

const full3 = (u) => { const [aa, ab, ac, bb, bc, cc] = u; return [[aa, ab, ac], [ab, bb, bc], [ac, bc, cc]]; };
/** Konfigürasyon matrisleri [Ω/km], [S/km] — yayımlanmış matrislerden ya da geometriden (Carson + Kron) */
export function ieee13Config(id, { fromGeometry = false } = {}) {
  const cfg = IEEE13_CONFIG[id];
  if (fromGeometry && IEEE13_GEOM[id]) {
    const g = IEEE13_GEOM[id], sp = IEEE13_SPACING[g.spacing];
    const pc = IEEE13_COND[g.phase], nc = IEEE13_COND[g.neutral];
    const r = overheadLine({ f: 60, rho: 100, phases: [...g.order].map((ph, i) => cond(ph, sp.pos[i], pc)), neutrals: [cond('n', sp.n, nc)] });
    return { Z: r.Zabc, Y: r.Yabc, tn: r.tn, ph: cfg.ph };
  }
  if (fromGeometry && +id === 606) {
    const g = IEEE13_CN606;
    const r = concentricCable({ f: 60, rho: 100, cables: ['a', 'b', 'c'].map((ph, i) => ({ ph, x: i * g.spacingFt * FT, y: 0 })), phase: { gmr: g.phase.gmr * FT, r: rk(g.phase.r), d: g.phase.d * INCH }, strand: { gmr: g.strand.gmr * FT, r: rk(g.strand.r), d: g.strand.d * INCH, k: g.strand.k }, dod: g.dod * INCH });
    return { Z: r.Zabc, Y: r.Yabc, tn: r.tn, ph: cfg.ph };
  }
  const Z = perKmFromMile(full3(cfg.Z));
  const Y = perKmFromMile(full3(cfg.B.map((b) => C(0, b * 1e-6))));
  return { Z, Y, tn: null, ph: cfg.ph };
}

/**
 * IEEE 13 düğüm ağı.
 * @param {{shunt?: boolean, dist?: 'third'|'half'|'mid', fromGeometry?: boolean}} o
 *   dist: yayılı yük modeli — 'third': tüm yük hattın 1/3'ünde (kayıp eşdeğeri), 'half': yarısı iki uca, 'mid': tümü ortada
 */
export function ieee13Net({ shunt = true, dist = 'third', fromGeometry = false } = {}) {
  const U = 4160, U0 = U / SQ3;
  const ids = new Set();
  for (const [a, b] of IEEE13_SEGMENTS) { ids.add(a); ids.add(b); }
  const nodes = [...ids].map((id) => ({ id, Un: id === '634' ? 480 : U }));
  const branches = [];
  for (const [a, b, Lft, cfg] of IEEE13_SEGMENTS) {
    const id = `${a}-${b}`;
    if (cfg === 'REG') { branches.push({ id, from: a, to: b, kind: 'reg', reg: IEEE13_REG }); continue; }
    if (cfg === 'XF') { branches.push({ id, from: a, to: b, kind: 'xf', xf: IEEE13_XF }); continue; }
    if (cfg === 'SW') { branches.push({ id, from: a, to: b, kind: 'switch' }); continue; }
    const c = ieee13Config(cfg, { fromGeometry });
    const seg = (from, to, ft, sid) => {
      const km = (ft * FT) / 1000;
      branches.push({ id: sid, from, to, kind: 'line', phases: c.ph, Z: scaleMat(c.Z, km), Y: shunt && c.Y ? scaleMat(c.Y, km) : null, tn: c.tn });
    };
    if (a === IEEE13_DIST.from && b === IEEE13_DIST.to && (dist === 'third' || dist === 'mid')) {
      const mid = 'DL';
      nodes.push({ id: mid, Un: U });
      const f = dist === 'third' ? 1 / 3 : 1 / 2;
      seg(a, mid, Lft * f, `${a}-${mid}`); seg(mid, b, Lft * (1 - f), `${mid}-${b}`);
    } else seg(a, b, Lft, id);
  }
  const loads = [];
  for (const [node, wiring, model, s] of IEEE13_LOADS) {
    const S = [C(s[0] * 1e3, s[1] * 1e3), C(s[2] * 1e3, s[3] * 1e3), C(s[4] * 1e3, s[5] * 1e3)];
    const names = wiring === 'Y' ? ['a', 'b', 'c'] : ['ab', 'bc', 'ca'];
    S.forEach((sv, i) => { if (sv.re || sv.im) loads.push({ id: `${node}${names[i]}`, node, conn: names[i], wiring, model, S: [sv], Unom: wiring === 'Y' ? U0 : U }); });
  }
  const ds = IEEE13_DIST.S;
  const dS = [C(ds[0] * 1e3, ds[1] * 1e3), C(ds[2] * 1e3, ds[3] * 1e3), C(ds[4] * 1e3, ds[5] * 1e3)];
  if (dist === 'half') {
    for (const nd of [IEEE13_DIST.from, IEEE13_DIST.to]) loads.push({ id: `dist-${nd}`, node: nd, conn: 'abc', wiring: 'Y', model: 'PQ', S: dS.map((z) => X.scale(z, 0.5)) });
  } else loads.push({ id: 'dist', node: 'DL', conn: 'abc', wiring: 'Y', model: 'PQ', S: dS });
  for (const [node, q] of IEEE13_CAPS) q.forEach((kv, i) => { if (kv) loads.push({ id: `cap${node}${'abc'[i]}`, node, conn: 'abc'[i], wiring: 'Y', model: 'Z', S: [C(0, -kv * 1e3)], Unom: U0, fixed: true }); });
  return { nodes, source: { node: '650', E: U0 }, branches, loads };
}
export { embed3, phaseIdx };
