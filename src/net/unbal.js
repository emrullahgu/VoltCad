// Dengesiz 3 faz yük akışı, aşama 1 (Dalga 3A unbal1): radyal ağda abc faz koordinatlarında ileri-geri süpürme — saf mantık, DOM yok.
// Hat empedansı: src/net/linecalc.js (Carson + Kron) · Ağ modeli: src/net/model.js (faz bağlantısı, hat tanımı) · Mevcut yük akışı
// ağı: src/net/loadflow.js buildLfNetwork · Arayüz: src/ext/unbal.js (DENGESIZAKIS) · Belge: docs/features/unbal1.md
//
// Yöntem (W. H. Kersting, "Distribution System Modeling and Analysis", merdiven / ileri-geri süpürme; yöntem, kod sıfırdan yazıldı):
//   Her düğüm dört iletken gerilimi taşır: [Va, Vb, Vc, Vn] (uzak toprağa göre). Kaynak düğümü ve "topraklı" düğümlerde Vn = 0.
//   Geri süpürme:  dal akımı = alt ağaçtaki yük / şönt akımlarının toplamı (4 iletken). Transformatörde yüksek gerilim tarafı
//                  akımı sargı eşlemesiyle (I_x += I_p/n, I_y −= I_p/n), regülatörde I_giriş = (1 + Δ·kademe)·I_çıkış.
//   İleri süpürme: hat V_çocuk = V_üst − Z·I (3×3 Kron indirgenmiş: nötr her iki uçta topraklı; 4×4: açık nötr, Vn izlenir),
//                  transformatör V_p = (V_x − V_y)/n − Zt·I_p, regülatör V_çocuk = (1 + Δ·kademe)·V_üst (sabit kademe).
//   Yakınsama:     max |ΔV| ≤ tol·U_kaynak (faz-nötr).
//   Hat şönt admitansı Y (toplam) iki uca Y/2 olarak dağıtılır (π eşdeğerinin şönt kısmı; düğüm enjeksiyonu).
//   Yükler (ZIP, Kersting bl. 9): sabit güç I = conj(S/V); sabit akım |I| = |S|/Un, ∠I = ∠V − φ; sabit empedans I = V·conj(S)/Un².
//     Yıldız elemanı faz-nötr gerilimine (Vp − Vn), üçgen elemanı faz-faz gerilimine bağlıdır.
//   Bağlantı grupları: YNyn0 (n = U_YG/U_AG), Dyn1 (AG fazı a ← A−C; ANSI "30° geri"), Dyn11 (a ← A−B; AG 30° ileri), n = U_YG,hat / U_AG,faz.
//   Simetrili bileşenler: V0, V1, V2 = A⁻¹·V_abc; gerilim dengesizliği VUF = |V2|/|V1| (faz-faz gerilimlerinden; sıfır bileşenden bağımsız).
//   Gözlü ağlar ve birden fazla kaynak bu aşamada kapsam dışıdır (Dalga 4: NR + π hat + OLTC) — ağaç dışı dal bulgu olarak raporlanır.
import { transformerIssue } from '../sc60909.js';
import * as X from './cmatrix.js';
import { lineFromSpec, phaseIdx, scaleMat, seqMatrix } from './linecalc.js';
import { t, tOut, numLocale, localeNum, getOutLang, decimalSep, tcOut } from '../i18n.js';
import * as i18n from '../i18n.js';
import { csvRow } from '../csvout.js';
import { toOut } from '../i18nout.js';

const { C } = X;
const SQ3 = Math.sqrt(3);
const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
const pos = (v) => { const x = num(v); return x != null && x > 0 ? x : null; };
const nf = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : localeNum(+v, numLocale(), d));

export const UB_VERSION = 1;
/** Faz bağlantıları (src/net/model.js PHASE_CONNS ile aynı) */
export const CONNS = ['abc', 'a', 'b', 'c', 'ab', 'bc', 'ca'];
export const XF_CONNS = { YNyn0: t('YNyn0 (topraklı yıldız – topraklı yıldız)'), Dyn1: t('Dyn1 (AG 30° geri; ANSI)'), Dyn11: t('Dyn11 (AG 30° ileri; IEC dağıtım trafosu)') };
export const LOAD_MODELS = { PQ: t('Sabit güç'), I: t('Sabit akım'), Z: t('Sabit empedans') };
export const UB_REFS = {
  method: t('İleri-geri süpürme, abc faz koordinatları (W. H. Kersting, Distribution System Modeling and Analysis, bl. 10)'),
  carson: t('Değiştirilmiş Carson denklemleri + Kron indirgemesi (Kersting bl. 4)'),
  vuf: t('Gerilim dengesizliği |V2|/|V1| (IEC 61000-4-30 tanımı); EN 50160:2010 §4.2.5 AG sınırı %2 (10 dk ortalamaların %95\'i) bilgi amaçlı'),
  ieee: t('Doğrulama: IEEE PES DSAS radyal test fiderleri (4 ve 13 düğüm) yayımlanmış sonuçları'),
};

// ---------------------------------------------------------------- küçük yardımcılar
const V4 = () => [C(), C(), C(), C()];
const add4 = (a, b) => [X.add(a[0], b[0]), X.add(a[1], b[1]), X.add(a[2], b[2]), X.add(a[3], b[3])];
const scale4 = (a, k) => a.map((z) => X.scale(z, k));
const toCx = (z) => (z == null ? C() : typeof z === 'number' ? C(z) : 're' in z || 'im' in z ? C(z.re, z.im) : 'R' in z || 'X' in z ? C(z.R, z.X) : C());
const mat = (Z, n) => {
  if (!Z) return null;
  if (!Array.isArray(Z)) { const z = toCx(Z); const M = X.zeros(n); for (let i = 0; i < n; i++) M[i][i] = z; return M; }
  return Z.map((r) => r.map(toCx));
};
const mv3 = (Z, I) => [0, 1, 2].map((i) => X.add(X.add(X.mul(Z[i][0], I[0]), X.mul(Z[i][1], I[1])), X.mul(Z[i][2], I[2])));
const mv4 = (Z, I) => [0, 1, 2, 3].map((i) => { let s = C(); for (let j = 0; j < 4; j++) s = X.add(s, X.mul(Z[i][j], I[j])); return s; });
const ROT = [0, -120, 120];

/** Faz bağlantısı normalleştirme: 'L1'→'a', '3F'/'ABC'→'abc', 'L1L2'/'AB'/'ba'→'ab', 'ac'→'ca' */
export function normConn(v) {
  const s = String(v ?? '').trim().toUpperCase().replace(/[\s\-_/]/g, '');
  if (!s) return null;
  if (s === '3F' || s === 'ABC' || s === 'L1L2L3' || s === 'RST') return 'abc';
  const m = { L1: 'a', L2: 'b', L3: 'c', A: 'a', B: 'b', C: 'c', R: 'a', S: 'b', T: 'c' };
  let ph = '';
  for (const tok of s.match(/L[123]|[ABCRST]/g) || []) ph += m[tok] || '';
  if (!ph || ph.length > 3) return null;
  const set = new Set(ph);
  if (set.size !== ph.length) return null;
  if (set.size === 3) return 'abc';
  if (set.size === 1) return ph;
  const k = [...set].sort().join('');
  return k === 'ab' ? 'ab' : k === 'bc' ? 'bc' : 'ca';
}

// ---------------------------------------------------------------- yük elemanları
/** Yükün elemanları: [{p: faz indisi, q: faz indisi | 3 (nötr), S: {re, im} VA, Un: V}] */
export function loadElements(ld, UnLL = 400) {
  const conn = normConn(ld.conn) || 'abc';
  const wiring = ld.wiring === 'Y' ? 'Y' : ld.wiring === 'D' ? 'D' : conn === 'abc' ? 'D' : 'Y';
  let pairs;
  if (conn === 'abc') pairs = wiring === 'Y' ? [[0, 3], [1, 3], [2, 3]] : [[0, 1], [1, 2], [2, 0]];
  else if (conn.length === 1) pairs = [[phaseIdx(conn)[0], 3]];
  else pairs = [conn === 'ab' ? [0, 1] : conn === 'bc' ? [1, 2] : [2, 0]];
  const n = pairs.length;
  let S;
  if (Array.isArray(ld.S) && ld.S.length === n) S = ld.S.map(toCx);
  else if (Array.isArray(ld.Pph) && ld.Pph.length === n) S = ld.Pph.map((P, i) => C((+P || 0) * 1e3, (+(ld.Qph?.[i]) || 0) * 1e3));
  else S = pairs.map(() => C(((+ld.P || 0) * 1e3) / n, ((+ld.Q || 0) * 1e3) / n));
  const UnDef = (q) => (q === 3 ? UnLL / SQ3 : UnLL);
  return pairs.map(([p, q], i) => ({ p, q, S: S[i], Un: pos(ld.Unom) ?? UnDef(q) }));
}
/** Tek eleman akımı (p'den q'ya) — model: 'PQ' | 'P' | 'I' | 'Z' */
export function elementCurrent(model, U, S, Un) {
  const m = X.abs(U);
  if (!(m > 1e-9) || (S.re === 0 && S.im === 0)) return C();
  if (model === 'Z') return X.scale(X.mul(U, X.conj(S)), 1 / (Un * Un));
  if (model === 'I') return X.scale(X.mul(X.conj(S), X.scale(U, 1 / m)), 1 / Un);
  return X.conj(X.div(S, U));
}
/** Regülatörün giriş ucu akımları: faz I·r; fark (r − 1)·I ortak (nötr) uçtan döner, toplam değişmez */
const regIn = (b, I) => [0, 1, 2].map((c) => X.scale(I[c], b.r[c])).concat([X.sub(I[3], [0, 1, 2].reduce((s, c) => X.add(s, X.scale(I[c], b.r[c] - 1)), C()))]);
/** Yükün çektiği iletken akımları [Ia, Ib, Ic, In] (düğümden yüke) */
export function loadCurrents4(ld, V, UnLL = 400) {
  const out = V4();
  const model = ld.model === 'P' ? 'PQ' : ld.model || 'PQ';
  for (const e of loadElements(ld, UnLL)) {
    const I = elementCurrent(model, X.sub(V[e.p], V[e.q]), e.S, e.Un);
    out[e.p] = X.add(out[e.p], I); out[e.q] = X.sub(out[e.q], I);
  }
  return out;
}

// ---------------------------------------------------------------- transformatör
/** Sargı eşlemesi: AG fazı p ← YG uç çifti [x, y] (y = 3: YG yıldız noktası) ve dönüştürme oranı */
export function xfWindings(conn) {
  if (conn === 'Dyn1') return [[0, 2], [1, 0], [2, 1]];
  if (conn === 'Dyn11') return [[0, 1], [1, 2], [2, 0]];
  return [[0, 3], [1, 3], [2, 3]];
}
/**
 * Transformatör modeli: {conn, n, Zt (AG tarafı faz başına Ω), win}
 * @param {{conn, Sn kVA, Uh V hat, Ul V hat, R %, X %, uk %, Pk kW, tapPct %}} t
 */
export function xfModel(t = {}) {
  const conn = XF_CONNS[t.conn] ? t.conn : 'YNyn0';
  const Sn = pos(t.Sn), Uh = pos(t.Uh), Ul = pos(t.Ul);
  if (!Sn || !Uh || !Ul) throw new Error(i18n.t('Transformatör Sn / Uh / Ul eksik'));
  const Zb = (Ul * Ul) / (Sn * 1e3);
  let R = num(t.R), Xp = num(t.X);
  if ((R == null || Xp == null) && transformerIssue({ Sr: Sn, uk: pos(t.uk) ?? 6, Pk: t.Pk })) throw new Error(i18n.t('trafo Pk ile uk bağdaşmıyor (RT ≥ ZT) — birimleri kontrol edin (Pk kW, uk %)'));
  if (R == null || Xp == null) {
    const uk = pos(t.uk) ?? 6;
    R = pos(t.Pk) ? (100 * t.Pk) / Sn : 0;
    Xp = Math.sqrt(Math.max(0, uk * uk - R * R));
  }
  const tap = 1 + (num(t.tapPct, 0) / 100); // + : AG gerilimi yükselir (YG sargısı kademesi kısaltılmış kabul)
  const n = (conn === 'YNyn0' ? Uh / Ul : Uh / (Ul / SQ3)) / tap;
  return { conn, n, Zt: C((R / 100) * Zb, (Xp / 100) * Zb), win: xfWindings(conn), Sn, Uh, Ul };
}

// ---------------------------------------------------------------- çözücü
/**
 * Radyal dengesiz yük akışı.
 * @param {object} net
 *   nodes:    [{id, name?, Un (V hat), ks?}]
 *   source:   {node, V?: complex[3] (faz-toprak), E?: number (V faz-nötr; dengeli), ang?: °, Z?: 3×3 | complex, phases?}
 *   branches: [{id, from, to, kind: 'line'|'xf'|'reg'|'switch', phases?, Z?: 3×3 Ω, Z4?: 4×4 Ω, Y?: 3×3 S, tn?, xf?, reg?: {taps:[..], step}, name?, meta?}]
 *   loads:    [{id, node, conn, wiring?: 'Y'|'D', model, P kW, Q kvar | S: complex[] VA | Pph/Qph, Unom?, fixed?, meta?}]
 * @param {{maxIt, tol, diversity}} o
 */
export function solveUnbalanced(net, { maxIt = 100, tol = 1e-9, diversity = true } = {}) {
  const issues = [];
  const issue = (code, severity, text, ids = []) => issues.push({ code, severity, text, ids, source: 'unbal' });
  const nodes = new Map((net.nodes || []).map((n) => [n.id, n]));
  const src = net.source || (net.sources || [])[0];
  if (!src || !nodes.has(src.node ?? src.id)) throw new Error(t('Kaynak düğümü yok'));
  const root = src.node ?? src.id;
  if ((net.sources || []).length > 1) issue('multiSource', 'error', t('{length} enerjili kaynak var — dengesiz akış yalnız tek kaynaklı radyal ağı çözer; ilk kaynak ({root}) kullanıldı', { length: net.sources.length, root }), net.sources.slice(1).map((s) => s.node ?? s.id));
  const UrefLN = (() => {
    if (Array.isArray(src.V)) return Math.max(...src.V.map((z) => X.abs(toCx(z))));
    return pos(src.E) ?? (pos(nodes.get(root)?.Un) ?? 400) / SQ3;
  })();
  const Vsrc = Array.isArray(src.V) ? src.V.map(toCx) : ROT.map((d) => X.polarDeg(pos(src.E) ?? UrefLN, d + (num(src.ang, 0))));
  const Zs = mat(src.Z, 3);
  // dallar
  const adj = new Map([...nodes.keys()].map((k) => [k, []]));
  const brs = new Map();
  for (const b0 of net.branches || []) {
    if (!nodes.has(b0.from) || !nodes.has(b0.to) || b0.from === b0.to) { issue('badBranch', 'warn', t('{v1}: uç düğüm yok — dal yok sayıldı', { v1: b0.name || b0.id }), [b0.id]); continue; }
    const b = { ...b0, kind: b0.kind || 'line' };
    b.idx = phaseIdx(b.phases || 'abc');
    if (b.kind === 'line') {
      b.Z4m = b.Z4 ? mat(b.Z4, 4) : null;
      b.Zm = b.Z4m ? b.Z4m.slice(0, 3).map((r) => r.slice(0, 3)) : mat(b.Z ?? C(), 3);
      b.Ym = b.Y ? mat(b.Y, 3) : null;
      // olmayan fazların satır/sütunları sıfır
      for (let i = 0; i < 3; i++) if (!b.idx.includes(i)) for (let j = 0; j < 3; j++) { b.Zm[i][j] = C(); b.Zm[j][i] = C(); if (b.Ym) { b.Ym[i][j] = C(); b.Ym[j][i] = C(); } if (b.Z4m) { b.Z4m[i][j] = C(); b.Z4m[j][i] = C(); b.Z4m[i][3] = C(); b.Z4m[3][i] = C(); } }
      b.wire4 = !!b.Z4m;
    } else if (b.kind === 'xf') {
      b.T = b.xf?.n ? b.xf : xfModel(b.xf || {});
      b.wire4 = false;
    } else if (b.kind === 'reg') {
      const st = num(b.reg?.step, 0.00625);
      b.r = [0, 1, 2].map((i) => 1 + st * num(b.reg?.taps?.[i], 0));
      b.wire4 = true;
    } else { b.kind = 'switch'; b.wire4 = true; }
    brs.set(b.id, b);
    adj.get(b.from).push(b.id); adj.get(b.to).push(b.id);
  }
  // ağaç (BFS) — yönlü elemanlar (trafo, regülatör) üst → alt yönünde olmalı
  const parent = new Map(), order = [root], seen = new Set([root]), tree = new Set();
  const nodePh = new Map([[root, phaseIdx(src.phases || 'abc')]]);
  const grounded = new Map([[root, true]]);
  for (let i = 0; i < order.length; i++) {
    const k = order[i];
    for (const bid of adj.get(k)) {
      const b = brs.get(bid);
      if (tree.has(bid)) continue;
      const o = b.from === k ? b.to : b.from;
      if (seen.has(o)) { if (!b.meshReported) { b.meshReported = true; issue('mesh', 'error', t('{v1}: göz oluşturan dal — dengesiz akış yalnız radyal ağı çözer; dal açık kabul edildi', { v1: b.name || b.id }), [b.id]); } continue; }
      if ((b.kind === 'xf' || b.kind === 'reg') && b.from !== k) { issue('reversed', 'error', t('{v1}: {v2} ters yönde beslenir (from = YG / giriş ucu olmalı) — dal açık kabul edildi', { v1: b.name || b.id, v2: b.kind === 'xf' ? t('transformatör') : t('regülatör') }), [b.id]); continue; }
      tree.add(bid); seen.add(o); order.push(o);
      parent.set(o, { from: k, branch: bid });
      const pp = nodePh.get(k);
      let ph = b.kind === 'xf' ? [0, 1, 2] : b.idx.filter((x) => pp.includes(x));
      if (b.kind === 'xf' && pp.length < 3) { issue('xfPhases', 'error', t('{v1}: transformatör YG tarafında üç faz yok', { v1: b.name || b.id }), [b.id]); ph = []; }
      if (b.kind !== 'xf' && ph.length < b.idx.length) issue('phaseMissing', 'warn', t('{v1}: dalın {v2} fazı üst düğümde yok', { v1: b.name || b.id, v2: b.idx.filter((x) => !pp.includes(x)).map((x) => 'abc'[x]).join(', ') }), [b.id]);
      nodePh.set(o, ph);
      grounded.set(o, b.kind === 'xf' ? true : b.kind === 'line' ? !b.wire4 : grounded.get(k));
    }
  }
  const energized = new Set(order);
  for (const b of brs.values()) if (!tree.has(b.id) && energized.has(b.from) && energized.has(b.to) && !b.meshReported) issue('mesh', 'error', t('{v1}: göz oluşturan dal — dengesiz akış yalnız radyal ağ çözer; dal açık kabul edildi', { v1: b.name || b.id }), [b.id]);
  // yükler
  const loadsAt = new Map();
  const skipped = new Set(); // girdi yük nesneleri değiştirilmez (yeniden çözümde eski işaret kalmasın)
  for (const ld of net.loads || []) {
    if (!nodes.has(ld.node)) { issue('badLoad', 'warn', t('{v1}: düğüm yok', { v1: ld.meta?.name || ld.id }), [ld.id]); continue; }
    if (!loadsAt.has(ld.node)) loadsAt.set(ld.node, []);
    loadsAt.get(ld.node).push(ld);
    if (energized.has(ld.node)) {
      const ph = nodePh.get(ld.node);
      const need = loadElements(ld, pos(nodes.get(ld.node)?.Un) ?? 400).flatMap((e) => (e.q === 3 ? [e.p] : [e.p, e.q]));
      const miss = [...new Set(need.filter((p) => !ph.includes(p)))];
      if (miss.length) { skipped.add(ld); issue('loadPhase', 'error', t('{v1}: bağlı olduğu {v2} fazı düğümde yok — yük çözüme katılmadı', { v1: ld.meta?.name || ld.id, v2: miss.map((x) => 'abc'[x]).join(', ') }), [ld.id]); }
    }
  }
  const ks = (k) => (diversity ? (num(nodes.get(k)?.ks) != null && +nodes.get(k).ks >= 0 ? +nodes.get(k).ks : 1) : 1);
  // ileri süpürme (dal akımları verilmişse)
  const forward = (Ibr, Isrc) => {
    const Vn = new Map();
    for (const k of order) {
      const p = parent.get(k);
      const ph = nodePh.get(k);
      let v;
      if (!p) {
        const I = Isrc || V4();
        const drop = Zs ? mv3(Zs, I) : [C(), C(), C()];
        v = [0, 1, 2].map((c) => (ph.includes(c) ? X.sub(Vsrc[c], drop[c]) : C()));
        v.push(C());
      } else {
        const b = brs.get(p.branch), up = Vn.get(p.from), I = Ibr.get(k) || V4();
        if (b.kind === 'line') {
          if (b.wire4) { const d = mv4(b.Z4m, I); v = up.map((z, c) => X.sub(z, d[c])); }
          else { const d = mv3(b.Zm, I); v = [0, 1, 2].map((c) => X.sub(up[c], d[c])); v.push(C()); }
        } else if (b.kind === 'xf') {
          const T = b.T;
          v = T.win.map(([x, y], c) => X.sub(X.scale(X.sub(up[x], up[y]), 1 / T.n), X.mul(T.Zt, I[c])));
          v.push(C());
        } else if (b.kind === 'reg') {
          v = [0, 1, 2].map((c) => X.add(up[3], X.scale(X.sub(up[c], up[3]), b.r[c])));
          v.push(up[3]);
        } else v = up.slice();
        for (let c = 0; c < 3; c++) if (!ph.includes(c)) v[c] = C();
        if (grounded.get(k)) v[3] = C();
      }
      Vn.set(k, v);
    }
    return Vn;
  };
  let V = forward(new Map(), null);
  let it = 0, converged = false, dVmax = Infinity;
  let Ibr = new Map(), Isrc = V4(), Iload = new Map(), Iearth = new Map();
  for (it = 1; it <= maxIt; it++) {
    const D = new Map(), F = new Map();
    for (const k of order) { D.set(k, V4()); F.set(k, V4()); }
    Iload = new Map();
    for (const [k, arr] of loadsAt) {
      if (!energized.has(k)) continue;
      for (const ld of arr) {
        if (skipped.has(ld)) continue;
        const I = loadCurrents4(ld, V.get(k), pos(nodes.get(k)?.Un) ?? 400);
        Iload.set(ld.id, I);
        if (ld.fixed) F.set(k, add4(F.get(k), I)); else D.set(k, add4(D.get(k), I));
      }
    }
    // hat şönt admitansı: iki uca Y/2
    for (const b of brs.values()) {
      if (!tree.has(b.id) || b.kind !== 'line' || !b.Ym) continue;
      for (const k of [b.from, b.to]) {
        const I = mv3(b.Ym, V.get(k)).map((z) => X.scale(z, 0.5));
        I.push(C());
        F.set(k, add4(F.get(k), I));
      }
    }
    // geri süpürme
    Ibr = new Map(); Iearth = new Map();
    for (let i = order.length - 1; i >= 0; i--) {
      const k = order[i], p = parent.get(k);
      if (!p) continue;
      const b = brs.get(p.branch);
      let Dk = scale4(D.get(k), ks(k)), Fk = F.get(k);
      // topraklı düğüm: nötr akımı toprağa (Kron hattı / trafo AG yıldız noktası) — açık nötrlü dal taşımaz
      if (!b.wire4 || (b.kind !== 'line' && grounded.get(k))) {
        Iearth.set(k, X.add(Dk[3], Fk[3]));
        Dk = [Dk[0], Dk[1], Dk[2], C()]; Fk = [Fk[0], Fk[1], Fk[2], C()];
      }
      Ibr.set(k, add4(Dk, Fk));
      // üst uca aktar
      const up = (I) => {
        if (b.kind === 'xf') {
          const o = V4();
          b.T.win.forEach(([x, y], c) => { const t = X.scale(I[c], 1 / b.T.n); o[x] = X.add(o[x], t); o[y] = X.sub(o[y], t); });
          return o;
        }
        if (b.kind === 'reg') return regIn(b, I);
        return I;
      };
      if (b.coupling) { F.set(p.from, add4(F.get(p.from), up(Ibr.get(k)))); continue; } // kuplaj akımı besleyen panonun ks'siyle küçültülmez (loadflow.js ile aynı)
      D.set(p.from, add4(D.get(p.from), up(Dk))); F.set(p.from, add4(F.get(p.from), up(Fk)));
    }
    Isrc = add4(D.get(root), F.get(root));
    const Vn = forward(Ibr, Isrc);
    dVmax = 0;
    for (const k of order) { const a = Vn.get(k), o = V.get(k); for (let c = 0; c < 4; c++) dVmax = Math.max(dVmax, X.abs(X.sub(a[c], o[c]))); }
    V = Vn;
    if (!Number.isFinite(dVmax) || [...V.values()].some((v) => v.some((z) => !X.isFiniteC(z)))) { dVmax = Infinity; break; }
    if (dVmax <= tol * UrefLN) { converged = true; break; }
  }
  if (it > maxIt) it = maxIt;
  for (const [k, arr] of loadsAt) if (energized.has(k)) for (const ld of arr) if (!skipped.has(ld)) Iload.set(ld.id, loadCurrents4(ld, V.get(k), pos(nodes.get(k)?.Un) ?? 400));
  if (!converged) issue('notConverged', 'error', t('Dengesiz yük akışı {maxIt} iterasyonda yakınsamadı (en büyük gerilim değişimi {dVmax} V) — yük çok büyük ya da empedans hatalı olabilir', { maxIt, dVmax: nf(dVmax, 4) }));
  return { nodes, branches: brs, root, source: { ...src, Vsrc, Zs }, parent, order, energized, tree, nodePh, grounded, V, Ibr, Isrc, Iearth, Iload, loads: net.loads || [], skipped, iterations: it, converged, dVmax, issues, UrefLN };
}

// ---------------------------------------------------------------- sonuç
const ll3 = (v) => [X.sub(v[0], v[1]), X.sub(v[1], v[2]), X.sub(v[2], v[0])];
/** Simetrili bileşenler ve VUF (faz-faz gerilimlerinden) */
export function seqOf(V3) {
  const s = X.sequence(V3);
  return { V0: X.abs(s[0]), V1: X.abs(s[1]), V2: X.abs(s[2]) };
}
/**
 * Ham çözümden okunur sonuç.
 * @returns {{nodes: Map, branches: Map, loads: Map, source, totals, issues, converged, iterations}}
 */
export function summarizeUnbal(R) {
  const nodes = new Map();
  for (const [k, n] of R.nodes) {
    if (!R.energized.has(k)) { nodes.set(k, { id: k, name: n.name || k, energized: false }); continue; }
    const v = R.V.get(k), ph = R.nodePh.get(k);
    const U0 = (pos(n.Un) ?? 400) / SQ3;
    const ln = [0, 1, 2].map((c) => (ph.includes(c) ? X.sub(v[c], v[3]) : null));
    const mag = ln.map((z) => (z ? X.abs(z) : null)), ang = ln.map((z) => (z ? X.argDeg(z) : null));
    const LL = ll3(v);
    const llOk = [ph.includes(0) && ph.includes(1), ph.includes(1) && ph.includes(2), ph.includes(2) && ph.includes(0)];
    const ll = LL.map((z, i) => (llOk[i] ? X.abs(z) : null)), llAng = LL.map((z, i) => (llOk[i] ? X.argDeg(z) : null));
    let vuf = null, seq = null, lvur = null;
    if (ph.length === 3) {
      const sLL = seqOf(LL);
      seq = { ...seqOf(ln), V2ll: sLL.V2, V1ll: sLL.V1 };
      vuf = sLL.V1 > 0 ? (100 * sLL.V2) / sLL.V1 : null;
      const avg = (ll[0] + ll[1] + ll[2]) / 3;
      lvur = avg > 0 ? (100 * Math.max(...ll.map((x) => Math.abs(x - avg)))) / avg : null;
    }
    nodes.set(k, {
      id: k, name: n.name || k, energized: true, phases: ph.map((c) => 'abc'[c]).join(''), V: ln, Vg: v.slice(0, 3), Vn: v[3], VnMag: X.abs(v[3]),
      mag, ang, pu: mag.map((m) => (m == null ? null : m / U0)), ll, llAng, U0, Un: pos(n.Un) ?? 400, vuf, lvur, seq, grounded: !!R.grounded.get(k),
    });
  }
  const branches = new Map();
  for (const [k, p] of R.parent) {
    const b = R.branches.get(p.branch);
    const I = R.Ibr.get(k) || V4();
    const vf = R.V.get(p.from), vt = R.V.get(k);
    // giriş ucu akımı (üst taraf)
    let Iin = I;
    if (b.kind === 'xf') { Iin = V4(); b.T.win.forEach(([x, y], c) => { const t = X.scale(I[c], 1 / b.T.n); Iin[x] = X.add(Iin[x], t); Iin[y] = X.sub(Iin[y], t); }); }
    else if (b.kind === 'reg') Iin = regIn(b, I);
    const sp = (Vv, Ii) => [0, 1, 2, 3].reduce((s, c) => X.add(s, X.mul(Vv[c], X.conj(Ii[c]))), C());
    const Sf = sp(vf, Iin), St = sp(vt, I);
    const res = X.add(X.add(I[0], I[1]), I[2]);
    let In = null;
    if (b.wire4 && b.kind === 'line') In = X.abs(I[3]);
    else if (b.tn) { const tn = b.tn.map((r) => r.map(toCx)); In = tn.reduce((s, r) => s + X.abs(X.add(X.add(X.mul(r[0], I[0]), X.mul(r[1], I[1])), X.mul(r[2], I[2]))), 0); }
    const ph = R.nodePh.get(k);
    // hat şönt admitansı (iki uçta Y/2): dalın kayıp / şarj gücüne eklenir (Σ kaynak = Σ yük + Σ dal kaybı)
    let Ssh = C();
    if (b.kind === 'line' && b.Ym) for (const vv of [vf, vt]) { const Ish = mv3(b.Ym, vv).map((z) => X.scale(z, 0.5)); Ssh = X.add(Ssh, [0, 1, 2].reduce((s, c) => X.add(s, X.mul(vv[c], X.conj(Ish[c]))), C())); }
    branches.set(b.id, {
      id: b.id, name: b.name || b.id, kind: b.kind, from: p.from, to: k, phases: ph.map((c) => 'abc'[c]).join(''), I, mag: I.slice(0, 3).map((z) => X.abs(z)), In, Ires: X.abs(res),
      Iearth: R.Iearth.get(k) ? X.abs(R.Iearth.get(k)) : 0, S: Sf, Sto: St, P: Sf.re / 1e3, Q: Sf.im / 1e3, loss: { P: Sf.re - St.re + Ssh.re, Q: Sf.im - St.im + Ssh.im }, Qch: -Ssh.im / 1e3, meta: b.meta || null,
    });
  }
  for (const b of R.branches.values()) if (!branches.has(b.id)) branches.set(b.id, { id: b.id, name: b.name || b.id, kind: b.kind, from: b.from, to: b.to, deenergized: true, mag: [0, 0, 0], In: 0, P: 0, Q: 0, loss: { P: 0, Q: 0 }, meta: b.meta || null });
  const loads = new Map();
  const skipped = R.skipped || new Set();
  for (const ld of R.loads) {
    const nd = nodes.get(ld.node);
    if (!nd?.energized || skipped.has(ld)) { loads.set(ld.id, { id: ld.id, node: ld.node, conn: normConn(ld.conn) || 'abc', energized: false, skipped: skipped.has(ld), P: 0, Q: 0, meta: ld.meta || null }); continue; }
    const I = R.Iload.get(ld.id) || V4();
    const v = R.V.get(ld.node);
    const els = loadElements(ld, nd.Un);
    const model = ld.model === 'P' ? 'PQ' : ld.model || 'PQ';
    let S = C();
    const U = [];
    for (const e of els) { const u = X.sub(v[e.p], v[e.q]); U.push(X.abs(u)); S = X.add(S, X.mul(u, X.conj(elementCurrent(model, u, e.S, e.Un)))); }
    const ref = els.map((e) => e.Un);
    loads.set(ld.id, {
      id: ld.id, node: ld.node, conn: normConn(ld.conn) || 'abc', wiring: els[0]?.q === 3 ? 'Y' : 'D', energized: true, I, mag: I.slice(0, 3).map((z) => X.abs(z)), In: X.abs(I[3]),
      U, Umin: Math.min(...U), puMin: Math.min(...U.map((u, i) => u / ref[i])), P: S.re / 1e3, Q: S.im / 1e3, model, fixed: !!ld.fixed, meta: ld.meta || null,
    });
  }
  const Is = R.Isrc;
  const vs = R.V.get(R.root);
  const Ssrc = [0, 1, 2].reduce((s, c) => X.add(s, X.mul(vs[c], X.conj(Is[c]))), C());
  const src = { id: R.root, name: R.nodes.get(R.root)?.name || R.root, I: Is, mag: Is.slice(0, 3).map((z) => X.abs(z)), In: X.abs(X.add(X.add(Is[0], Is[1]), Is[2])), P: Ssrc.re / 1e3, Q: Ssrc.im / 1e3, kVA: X.abs(Ssrc) / 1e3 };
  let Ploss = 0, Qloss = 0;
  for (const b of branches.values()) { Ploss += b.loss.P; Qloss += b.loss.Q; }
  const live = [...loads.values()].filter((l) => l.energized);
  const Pload = live.reduce((s, l) => s + l.P, 0), Qload = live.reduce((s, l) => s + l.Q, 0);
  return { nodes, branches, loads, source: src, totals: { Pload, Qload, Ploss: Ploss / 1e3, Qloss: Qloss / 1e3, Psrc: src.P, Qsrc: src.Q }, issues: R.issues.slice(), converged: R.converged, iterations: R.iterations };
}

// ---------------------------------------------------------------- mevcut yük akışı ağından kurulum
/** Yük akışı kaynağı → çözücü kaynağı */
export function lfSource(s) {
  const o = { node: s.id, E: Array.isArray(s.E) ? null : s.E, V: Array.isArray(s.E) ? s.E : null, Z: s.Z || null, name: s.name };
  if (!Array.isArray(s.E)) delete o.V;
  return o;
}
/**
 * Elektrikçe ayrı adaların her birini kendi kaynağıyla çözer ve sonuçları birleştirir (örn. jeneratör modunda ayrılmış trafo +
 * jeneratörün beslediği pano). Tek ada: solveUnbalanced + summarizeUnbal ile birebir aynı. Aynı adada birden çok kaynak
 * varsa çözücü ilkini kullanır ve 'multiSource' hatası verir.
 * @param {object} net fromLfNetwork(...).net  @param {object[]} sources lfSource biçiminde bütün enerjili kaynaklar
 * @returns {{R, S}} R: yükü olan ilk adanın ham çözümü (converged: bütün adalar), S: bütün ağın özeti
 */
export function solveIslands(net, sources, opt = {}) {
  const par = new Map(net.nodes.map((n) => [n.id, n.id]));
  const find = (k) => { let r = k; while (par.get(r) !== r) r = par.get(r); while (par.get(k) !== r) { const x = par.get(k); par.set(k, r); k = x; } return r; };
  for (const b of net.branches) if (par.has(b.from) && par.has(b.to)) par.set(find(b.from), find(b.to));
  const isl = new Map();
  for (const s of sources) if (par.has(s.node)) { const k = find(s.node); if (!isl.has(k)) isl.set(k, []); isl.get(k).push(s); }
  if (isl.size < 2) { const R = solveUnbalanced(net, opt); return { R, S: summarizeUnbal(R) }; }
  const loaded = new Set(net.loads.filter((l) => par.has(l.node)).map((l) => find(l.node)));
  const keys = [...isl.keys()], first = keys.find((k) => loaded.has(k)) ?? keys[0];
  const only = (k) => ({ source: isl.get(k)[0], sources: isl.get(k).map((s) => ({ node: s.node })) });
  // ilk ada bütün ağ üzerinde çözülür (öbür düğümler 'enerjisiz' görünür); sonraki adalar kendi kayıtlarının yerine yazılır
  const R = solveUnbalanced({ ...net, ...only(first) }, opt), S = summarizeUnbal(R);
  for (const k of keys) {
    if (k === first) continue;
    const X2 = summarizeUnbal(solveUnbalanced({
      ...net, nodes: net.nodes.filter((n) => find(n.id) === k), branches: net.branches.filter((b) => par.has(b.from) && par.has(b.to) && find(b.from) === k),
      loads: net.loads.filter((l) => par.has(l.node) && find(l.node) === k), ...only(k),
    }, opt));
    for (const m of ['nodes', 'branches', 'loads']) for (const [id, v] of X2[m]) S[m].set(id, v);
    for (const f of Object.keys(S.totals)) S.totals[f] += X2.totals[f];
    S.issues.push(...X2.issues);
    S.converged = S.converged && X2.converged; S.iterations = Math.max(S.iterations, X2.iterations);
  }
  return { R: { ...R, converged: S.converged }, S };
}
/**
 * src/net/loadflow.js buildLfNetwork çıktısını (net) dengesiz akış girdisine çevirir. Hat tanımı yoksa dal, mevcut yük akışıyla
 * aynı fiziksel modelde kalır: açık nötrlü 4 iletken, Z4 = diag(Z, Z, Z, Zn) (karşılıklı endüktans yok) — böylece aynı veride
 * iki çözücü aynı sonucu verir. Hat tanımı (model.js branch.line) varsa linecalc ile 3×3 (Kron) ya da 4×4 (açık nötr; yalnız tek
 * nötrlü havai hat geometrisi, ilkel Carson matrisi) matris kullanılır; diğer modellerde 'open' uyarıyla 3×3'e döner.
 * @param {{nodes, sources, branches, loads}} lfNet
 * @param {{lines?: Map|object (dal kimliği → hat tanımı), conns?: Map|object (yük kimliği → {conn, wiring}), phases?: (dal kimliği) → string, f?}} o
 * @returns {{net, issues}}
 */
export function fromLfNetwork(lfNet, { lines = null, conns = null, phases = null, f = 50 } = {}) {
  const issues = [];
  const get = (m, k) => (m == null ? null : m instanceof Map ? m.get(k) : m[k]) ?? null;
  const energ = (lfNet.sources || []);
  const net = { nodes: lfNet.nodes.map((n) => ({ id: n.id, name: n.name, Un: n.Un, ks: n.ks })), branches: [], loads: [] };
  if (energ.length) {
    net.source = lfSource(energ[0]);
    net.sources = energ.map((x) => ({ node: x.id }));
  }
  for (const b of lfNet.branches) {
    const spec = get(lines, b.id);
    const ph = (spec?.phases && normPhases(spec.phases)) || (typeof phases === 'function' ? phases(b.id) : null) || 'abc';
    const o = { id: b.id, from: b.a, to: b.b, kind: 'line', phases: ph, name: b.name, ...(b.kind === 'coupling' ? { coupling: true } : {}), meta: { ...(b.meta || {}), lineType: 'cable' } };
    if (spec?.xf) {
      const nA = lfNet.nodes.find((n) => n.id === b.a), nB = lfNet.nodes.find((n) => n.id === b.b);
      try {
        const xf = xfModel({ ...spec.xf, Uh: spec.xf.Uh ?? nA?.Un, Ul: spec.xf.Ul ?? nB?.Un });
        net.branches.push({ id: b.id, from: b.a, to: b.b, kind: 'xf', xf, name: b.name, meta: { ...(b.meta || {}), lineType: 'xf', conn: xf.conn } });
        continue;
      } catch (err) { issues.push({ code: 'lineSpec', severity: 'error', text: t('{v1}: transformatör tanımı kullanılamadı ({message}) — dal açık kabul edildi, beslediği kısım hesaplanmadı', { v1: b.name || b.id, message: err.message }), ids: [b.id], source: 'unbal' }); }
      continue; // kablo modeli oran, bağlantı grubu ve uk içermez: yanlış gerilim vermek yerine dal açık bırakılır
    }
    if (spec && spec.type && spec.type !== 'cable') {
      try {
        const L = pos(spec.L) ?? pos(b.meta?.L);
        const open = spec.neutral === 'open';
        // açık nötr: 4×4 yalnız ilkel Carson matrisinden kurulur (havai hat, tek nötr; kron: false). Kron / simetrili bileşen /
        // faz matrisi zaten nötr-toprak dönüşünü içerir; üzerine nötr Zn eklemek dönüş empedansını iki kez sayar → 3×3 kullanılır.
        const sp2 = open && spec.type === 'geometry' ? { ...spec, geom: { ...(spec.geom || {}), kron: false } } : spec;
        const r = lineFromSpec({ ...sp2, L, phases: ph }, { f });
        o.Z = r.Z; o.Y = spec.shunt === false ? null : r.Y; o.tn = r.tn;
        if (open && r.Z4) o.Z4 = r.Z4;
        else if (open) issues.push({ code: 'lineSpec', severity: 'warn', text: t('{v1}: açık nötr (4×4) yalnız tek nötr iletkenli havai hat geometrisinde kurulabilir — {type} modelinde topraklı nötr (3×3) kullanıldı', { v1: b.name || b.id, type: spec.type }), ids: [b.id], source: 'unbal' });
        o.meta.lineType = spec.type; o.meta.L = L; o.meta.note = r.note;
      } catch (err) { issues.push({ code: 'lineSpec', severity: 'warn', text: t('{v1}: hat tanımı kullanılamadı ({message}) — kablo R/X modeli alındı', { v1: b.name || b.id, message: err.message }), ids: [b.id], source: 'unbal' }); }
    }
    if (!o.Z && !o.Z4) {
      const Z4 = X.zeros(4);
      for (let i = 0; i < 3; i++) Z4[i][i] = b.Z || C();
      Z4[3][3] = b.Zn || b.Z || C();
      o.Z4 = Z4;
    }
    net.branches.push(o);
  }
  for (const l of lfNet.loads || []) {
    const ov = get(conns, l.id) || {};
    const conn = normConn(ov.conn) || (l.conn === '3F' ? 'abc' : normConn(l.conn)) || 'a';
    const wiring = ov.wiring === 'Y' || ov.wiring === 'D' ? ov.wiring : conn === 'abc' ? 'D' : 'Y';
    let Unom = l.Unom;
    if (normConn(ov.conn) && normConn(ov.conn) !== (l.conn === '3F' ? 'abc' : normConn(l.conn))) Unom = null; // bağlantı değişti: düğüm anma geriliminden
    if (conn === 'abc' && wiring === 'Y' && l.conn === '3F') Unom = null;
    net.loads.push({ id: l.id, node: l.node, conn, wiring, model: l.model === 'P' ? 'PQ' : l.model, P: l.P, Q: l.Q, Unom, fixed: !!l.fixed, meta: l.meta || null });
  }
  return { net, issues };
}
/** Dal faz dizgesi normalleştirme ('abc', 'ab', 'a', …; geçersiz → null) */
export function normPhases(v) {
  const c = normConn(v);
  if (!c) return null;
  return c === 'ca' ? 'ac' : c;
}

// ---------------------------------------------------------------- ayarlar
export const UB_DEFAULTS = Object.freeze({
  version: UB_VERSION,
  mode: null, // işletme modu (null: yük akışının modu)
  vufMax: 2, // % — EN 50160 AG bilgi sınırı (kullanıcı değiştirebilir)
  Umin: 90, Umax: 110, // % faz-nötr anma gerilimine göre
  inRatio: 50, // % — nötr akımı / en büyük faz akımı uyarı eşiği
  f: 50, // Hz
  maxIt: 100, tol: 1e-9,
  report: true,
});
export function normalizeUbSettings(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const D = UB_DEFAULTS;
  return {
    version: UB_VERSION,
    mode: o.mode == null || o.mode === '' ? null : String(o.mode),
    vufMax: pos(o.vufMax) ?? D.vufMax, Umin: pos(o.Umin) ?? D.Umin, Umax: pos(o.Umax) ?? D.Umax,
    inRatio: pos(o.inRatio) ?? D.inRatio, f: pos(o.f) ?? D.f,
    maxIt: Math.max(1, Math.min(1000, Math.round(num(o.maxIt, D.maxIt)))), tol: pos(o.tol) ?? D.tol,
    report: o.report !== false,
  };
}

/** Kural kodu → bulgu kodları (src/ext/unbal.js kural paketi) */
export const UB_RULES = {
  'UB.VUF': ['vuf'],
  'UB.GERILIM': ['underVoltage', 'overVoltage'],
  'UB.NOTR': ['neutral'],
  'UB.YAKINSAMA': ['notConverged'],
  'UB.TOPOLOJI': ['mesh', 'multiSource', 'reversed', 'xfPhases', 'noSource'],
  'UB.VERI': ['loadPhase', 'phaseMissing', 'lineSpec', 'badBranch', 'badLoad'],
  'UB.EKSIK': ['cableMissing'],
};

/**
 * Sonuç üzerinde bulgular (eşikler kullanıcı parametresidir).
 * @param {object} S summarizeUnbal · @param {object} st normalizeUbSettings · @param {(id) => boolean} isBus bara mı (yalnız baralar)
 */
export function ubFindings(S, st = normalizeUbSettings(), { isBus = null } = {}) {
  const out = [];
  const add = (code, severity, text, ids) => out.push({ code, severity, text, ids, source: 'unbal' });
  for (const n of S.nodes.values()) {
    if (!n.energized || (isBus && !isBus(n.id))) continue;
    if (n.vuf != null && n.vuf > st.vufMax + 1e-9) add('vuf', 'warn', t('{name}: gerilim dengesizliği VUF = %{vuf} > %{vufMax} (|V2|/|V1|)', { name: n.name, vuf: nf(n.vuf, 2), vufMax: nf(st.vufMax, 1) }), [n.id]);
    const pu = n.pu.filter((x) => x != null);
    if (!pu.length) continue;
    const lo = Math.min(...pu) * 100, hi = Math.max(...pu) * 100;
    if (lo < st.Umin) add('underVoltage', 'warn', t('{name}: en düşük faz gerilimi %{lo} < %{Umin}', { name: n.name, lo: nf(lo, 1), Umin: nf(st.Umin, 0) }), [n.id]);
    if (hi > st.Umax) add('overVoltage', 'warn', t('{name}: en yüksek faz gerilimi %{hi} > %{Umax} (dengesiz yükte nötr kayması)', { name: n.name, hi: nf(hi, 1), Umax: nf(st.Umax, 0) }), [n.id]);
  }
  // empedansı bilinmeyen dalın beslediği baralar: aşım yukarıda bildirilir, aşmayanlar "uygun" sayılamaz
  const unk = [...S.nodes.values()].filter((n) => n.energized && n.missing?.length && (!isBus || isBus(n.id)));
  if (unk.length) add('cableMissing', 'unchecked', t('VUF ve faz gerilimi sınırları kontrol edilemedi — eksik veri: {list}; etkilenen: {names}', { list: [...new Set(unk.flatMap((n) => n.missing))].join(', '), names: unk.map((n) => n.name).join(', ') }), [unk[0].id]);
  for (const b of S.branches.values()) {
    if (b.deenergized || b.In == null || b.phases?.length !== 3) continue;
    const Im = Math.max(...b.mag);
    if (Im > 1e-6 && b.In > (st.inRatio / 100) * Im) add('neutral', 'info', t('{name}: nötr akımı {In} A = en büyük faz akımının %{v1}\'i (eşik %{inRatio}) — nötr kesitini denetleyin', { name: b.name, In: nf(b.In, 1), v1: nf((100 * b.In) / Im, 0), inRatio: nf(st.inRatio, 0) }), [b.id]);
  }
  return out;
}

// ---------------------------------------------------------------- CSV
const fx = (v, d = 3) => (v == null || v === '' || !Number.isFinite(+v) ? '' : (+v).toFixed(d).replace('.', decimalSep(getOutLang())));
/** Sonuç CSV (noktalı virgül, ondalık virgül) */
export function unbalCsv(U) {
  const S = U.S;
  const rows = [[tOut('VoltCAD dengesiz yük akışı (abc)'), U.mode?.name || '', S.converged ? tOut('yakınsadı ({iterations} it.)', { iterations: S.iterations }) : tOut('YAKINSAMADI')], []];
  rows.push([tOut('Düğüm'), tOut('Fazlar'), 'Ua V', '∠a °', 'Ub V', '∠b °', 'Uc V', '∠c °', 'Ua pu', 'Ub pu', 'Uc pu', 'Uab V', 'Ubc V', 'Uca V', 'VUF %', 'V0 V', 'Vn V']);
  for (const n of S.nodes.values()) {
    if (!n.energized) { rows.push([n.name, tOut('enerjisiz')]); continue; }
    rows.push([n.name, n.phases, fx(n.mag[0], 2), fx(n.ang[0], 2), fx(n.mag[1], 2), fx(n.ang[1], 2), fx(n.mag[2], 2), fx(n.ang[2], 2), fx(n.pu[0], 4), fx(n.pu[1], 4), fx(n.pu[2], 4), fx(n.ll[0], 1), fx(n.ll[1], 1), fx(n.ll[2], 1), fx(n.vuf, 3) + (n.missing?.length ? ` (${tOut('kontrol edilemedi')})` : ''), fx(n.seq?.V0, 2), fx(n.VnMag, 2)]);
  }
  rows.push([]);
  rows.push([tOut('Dal'), tOut('Tür'), tOut('Fazlar'), 'Ia A', 'Ib A', 'Ic A', 'IN A', '|Ia+Ib+Ic| A', 'P kW', 'Q kvar', tOut('Kayıp kW')]);
  for (const b of S.branches.values()) rows.push([b.name, b.kind, b.phases || '', fx(b.mag[0], 2), fx(b.mag[1], 2), fx(b.mag[2], 2), fx(b.In, 2), fx(b.Ires, 2), fx(b.P, 3), fx(b.Q, 3), fx(b.loss.P / 1e3, 4)]);
  rows.push([]);
  rows.push([tOut('Yük'), tcOut('sargı', 'Bağlantı'), tOut('Model'), tOut('U en düşük V'), 'U pu', 'P kW', 'Q kvar', 'IN A']);
  for (const l of S.loads.values()) rows.push([l.meta?.name || l.id, `${l.conn}${l.wiring ? ' ' + l.wiring : ''}`, l.model || '', fx(l.Umin, 1), fx(l.puMin, 4), fx(l.P, 3), fx(l.Q, 3), fx(l.In, 2)]);
  rows.push([]);
  const t = S.totals;
  rows.push([tOut('Toplam'), tOut('Pyük {Pload} kW', { Pload: fx(t.Pload, 3) }), tOut('Qyük {Qload} kvar', { Qload: fx(t.Qload, 3) }), tOut('Pkayıp {Ploss} kW', { Ploss: fx(t.Ploss, 3) }), tOut('Pkaynak {Psrc} kW', { Psrc: fx(t.Psrc, 3) })]);
  for (const i of U.issues || []) rows.push([tOut('Bulgu'), i.severity, toOut(i.text)]);
  return '﻿' + rows.map((r) => csvRow(r)).join('\r\n') + '\r\n';
}

export { seqMatrix, scaleMat };
