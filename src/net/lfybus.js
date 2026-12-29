// Y-bus + seyrek LU yük akışı (Dalga 2e-3) — src/net/loadflow.js solveLoadFlow ile AYNI girdi ve AYNI çıktı biçimi.
// Saf mantık, DOM yok. Belge: docs/features/netsolver.md · Testler: tests/netsolver*.test.js
//
// Seçim: YUKAKISI ayarı solver = 'ybus' (loadflow.js LF_SOLVERS kaydı; varsayılan 'sweep' = geri/ileri süpürme, değişmez).
// Büyük ve çok gözlü ağlarda (yüzlerce göz) kırılma noktası matrisi yoğun büyür; Y-bus seyrek kalır.
//
// Yöntem (akım enjeksiyonlu sabit nokta, "örtük Z-bus Gauss"):
//   Her iletken (L1, L2, L3, N) ayrı ağdır: dal empedansları arasında karşılıklı kuplaj yoktur (loadflow.js ile aynı
//   model). Faz ağları aynı Y matrisini paylaşır (Z), nötr ağı Zn ile kurulur. İki matris bir kez ayrıştırılır
//   (src/net/sparse.js luFactor) ve her iterasyonda yalnız ileri/geri yerine koyma yapılır.
//   Kaynak: iç empedansı Zs ≠ 0 ise Norton eşdeğeri (şönt 1/Zs, enjeksiyon E/Zs); Zs = 0 ise faz gerilimi sabit (Dirichlet).
//   Kaynak yıldız noktası topraklı: kaynak düğümünde Vn = 0 (Dirichlet) — süpürme yöntemiyle aynı.
//   Sıfır empedanslı dallar (kuplaj, kablo verisi olmayan dal: Z = Zn = 0) birleşim-bul ile tek düğüme (süper düğüm)
//   birleştirilir; akımları süper düğüm içinde KCL ağacı boyunca biriktirilerek bulunur (Y matrisine sonsuz admitans girmez).
//   Eşzamanlılık katsayısı ks: süpürmedeki tanım (ks, BFS ağacında baranın GİRİŞ dalı akımının değişken kısmını ölçekler)
//   düğüm çekişlerine çevrilir: S_k = ks_k·(D_k + Σ S_çocuk), çekiş w_k = S_k − Σ S_çocuk + F_k. Böylece radyal ve gözlü
//   ağda iki yöntem aynı denklemleri çözer; sonuçlar yakınsama toleransı içinde aynıdır (testler: tests/netsolver.test.js).
import * as X from './cmatrix.js';
import { loadCurrents, LF_SOLVERS, deadSource } from './loadflow.js';
import { SparseBuilder, luFactor, luSolve, SingularError } from './sparse.js';
import { CVec, cdiv } from './cplx.js';
import { t, numIn } from '../i18n.js';

const { C } = X;
const ROT = [0, -120, 120];
const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
const isZero = (z) => !z || (z.re === 0 && z.im === 0);
const Z_FLOOR = 1e-9; // Ω — yalnız bir iletkeni sıfır olan dalda o iletken için sayısal taban
const V4 = () => [C(), C(), C(), C()];

/**
 * Y-bus yük akışı. Girdi ve çıktı solveLoadFlow ile aynıdır (+ solver: 'ybus', stats).
 * @param {object} net {nodes, sources, branches, loads}
 * @param {{maxIt, tol, diversity, ordering}} opts
 */
export function solveLoadFlowY(net, { maxIt = 60, tol = 1e-7, diversity = true, ordering = 'amd' } = {}) {
  // ---- kurulum: solveLoadFlow ile aynı ağaç (aynı komşuluk sırası → aynı BFS ağacı → aynı ks tanımı)
  const nodes = new Map(net.nodes.map((n) => [n.id, n]));
  const adj = new Map([...nodes.keys()].map((k) => [k, []]));
  const branches = new Map();
  for (const b of net.branches) {
    if (!nodes.has(b.a) || !nodes.has(b.b) || b.a === b.b) continue;
    const br = { ...b, Z: b.Z || C(), Zn: b.Zn || b.Z || C() };
    branches.set(b.id, br);
    adj.get(b.a).push(b.id); adj.get(b.b).push(b.id);
  }
  const srcOf = new Map();
  for (const s of net.sources) if (nodes.has(s.id)) {
    const E = Array.isArray(s.E) ? s.E.map((z) => (typeof z === 'number' ? C(z) : z)) : ROT.map((d) => X.polarDeg(+s.E || 0, d));
    srcOf.set(s.id, { ...s, Ev: E, Z: s.Z || C() });
  }
  const parent = new Map(), rootOf = new Map(), order = [];
  const q = [...srcOf.keys()];
  for (const r of q) rootOf.set(r, r);
  const tree = new Set();
  for (let i = 0; i < q.length; i++) {
    const k = q[i];
    order.push(k);
    for (const bid of adj.get(k)) {
      const b = branches.get(bid), o = b.a === k ? b.b : b.a;
      if (rootOf.has(o)) continue;
      rootOf.set(o, rootOf.get(k)); parent.set(o, { from: k, branch: bid, dir: b.a === k ? 1 : -1 }); tree.add(bid); q.push(o);
    }
  }
  const energized = new Set(order);
  const links = [];
  for (const b of branches.values()) if (!tree.has(b.id) && energized.has(b.a) && energized.has(b.b)) links.push(b);
  const live = [...branches.values()].filter((b) => energized.has(b.a) && energized.has(b.b));
  const issues = [];

  // ---- süper düğümler (Z = Zn = 0 dallar)
  const uf = new Map(order.map((k) => [k, k]));
  const find = (a) => { let r = a; while (uf.get(r) !== r) r = uf.get(r); let x = a; while (uf.get(x) !== r) { const nx = uf.get(x); uf.set(x, r); x = nx; } return r; };
  const zeroBr = new Set();
  for (const b of live) if (isZero(b.Z) && isZero(b.Zn)) { zeroBr.add(b.id); const ra = find(b.a), rb = find(b.b); if (ra !== rb) uf.set(rb, ra); }
  const sup = new Map(); // düğüm → süper düğüm sırası
  const members = [];
  for (const k of order) { const r = find(k); let s = sup.get(r); if (s == null) { s = members.length; members.push([]); sup.set(r, s); } sup.set(k, s); members[s].push(k); }
  const ns = members.length;
  // Dirichlet: faz → ideal kaynak (Zs = 0) içeren süper düğüm; nötr → herhangi bir kaynak içeren süper düğüm
  const dirP = new Map(), dirN = new Set();
  for (const [r, s] of srcOf) {
    const g = sup.get(r);
    dirN.add(g);
    if (isZero(s.Z)) {
      if (dirP.has(g)) { const e = dirP.get(g); if (!s.Ev.every((z, c) => X.near(z, e.E[c], 1e-12))) issues.push({ code: 'lfIdealParallel', severity: 'warn', text: t('{v1}: sıfır empedanslı yolla paralel ideal kaynaklar farklı EMK\'lı — ilk kaynağın gerilimi kullanıldı', { v1: s.name || r }), ids: [r, e.r] }); }
      else dirP.set(g, { r, E: s.Ev });
    }
  }
  const idxP = new Int32Array(ns).fill(-1), idxN = new Int32Array(ns).fill(-1);
  let nP = 0, nN = 0;
  for (let g = 0; g < ns; g++) { if (!dirP.has(g)) idxP[g] = nP++; if (!dirN.has(g)) idxN[g] = nN++; }

  // ---- matrisler
  const condZ = (b, c) => { const z = c === 3 ? b.Zn : b.Z; return isZero(z) ? C(Z_FLOOR, Z_FLOOR) : z; };
  const BP = new SparseBuilder(nP), BN = new SparseBuilder(nN);
  const dirLinksP = [], dirLinksN = []; // [bilinmeyen sıra, Dirichlet süper düğüm, y] — sağ taraf katkısı
  const stamp = (B, idx, dir, dirLinks, ga, gb, y) => {
    const ia = idx[ga], ib = idx[gb];
    if (ia >= 0) B.add(ia, ia, y[0], y[1]);
    if (ib >= 0) B.add(ib, ib, y[0], y[1]);
    if (ia >= 0 && ib >= 0) { B.add(ia, ib, -y[0], -y[1]); B.add(ib, ia, -y[0], -y[1]); }
    else if (ia >= 0) dirLinks.push([ia, gb, y]);
    else if (ib >= 0) dirLinks.push([ib, ga, y]);
  };
  const ybr = new Map(); // dal → [yP, yN] (birleşmemiş dallar)
  for (const b of live) {
    if (zeroBr.has(b.id)) continue;
    const ga = sup.get(b.a), gb = sup.get(b.b);
    const zp = condZ(b, 0), zn = condZ(b, 3);
    const yP = cdiv(1, 0, zp.re, zp.im), yN = cdiv(1, 0, zn.re, zn.im);
    ybr.set(b.id, [yP, yN]);
    if (ga === gb) continue; // iki ucu aynı süper düğümde: akım 0
    stamp(BP, idxP, dirP, dirLinksP, ga, gb, yP);
    stamp(BN, idxN, dirN, dirLinksN, ga, gb, yN);
  }
  const norton = []; // [kaynak, süper düğüm, ys]
  for (const [r, s] of srcOf) {
    if (isZero(s.Z)) continue;
    const g = sup.get(r), ys = cdiv(1, 0, s.Z.re, s.Z.im);
    norton.push([r, g, ys]);
    if (idxP[g] >= 0) BP.add(idxP[g], idxP[g], ys[0], ys[1]);
  }
  let FP = null, FN = null;
  try {
    if (nP) FP = luFactor(BP.toCSC(), { ordering });
    if (nN) FN = luFactor(BN.toCSC(), { ordering });
  } catch (err) {
    if (!(err instanceof SingularError)) throw err;
    issues.push({ code: 'lfSingular', severity: 'error', text: t('Y-bus matrisi tekil — ağın bir kısmı kaynağa empedansla bağlı değil'), ids: [] });
  }

  // ---- yükler ve başlangıç
  const loadsAt = new Map();
  for (const ld of net.loads || []) if (nodes.has(ld.node)) { if (!loadsAt.has(ld.node)) loadsAt.set(ld.node, []); loadsAt.get(ld.node).push(ld); }
  const V = new Map();
  for (const k of order) { const E = srcOf.get(rootOf.get(k)).Ev; V.set(k, [E[0], E[1], E[2], C()]); }
  const ks = (k) => (diversity ? (num(nodes.get(k)?.ks) != null && +nodes.get(k).ks >= 0 ? +nodes.get(k).ks : 1) : 1);
  const Uref = Math.max(1, ...[...srcOf.values()].map((s) => X.abs(s.Ev[0])));
  let it = 0, converged = false, dVmax = Infinity;
  let Iload = new Map();
  const W = new Map(); // düğüm → çekiş [4]
  const withdrawals = () => {
    Iload = new Map();
    const D = new Map(), F = new Map(), Sch = new Map();
    for (const k of order) { D.set(k, V4()); F.set(k, V4()); Sch.set(k, V4()); }
    for (const [k, arr] of loadsAt) {
      if (!energized.has(k)) continue;
      for (const ld of arr) {
        const I = loadCurrents(ld, V.get(k));
        Iload.set(ld.id, I);
        const T = ld.fixed ? F.get(k) : D.get(k);
        for (let c = 0; c < 4; c++) T[c] = X.add(T[c], I[c]);
      }
    }
    for (let i = order.length - 1; i >= 0; i--) {
      const k = order[i], p = parent.get(k);
      const acc = D.get(k).map((z, c) => X.add(z, Sch.get(k)[c]));
      const S = p ? acc.map((z) => X.scale(z, ks(k))) : acc;
      W.set(k, S.map((z, c) => X.add(X.sub(z, Sch.get(k)[c]), F.get(k)[c])));
      if (p && branches.get(p.branch).kind !== 'coupling') { // kuplaj akımı besleyen panonun ks'siyle küçültülmez (loadflow.js ile aynı)
        const t = Sch.get(p.from); for (let c = 0; c < 4; c++) t[c] = X.add(t[c], S[c]); }
    }
  };
  const solveCond = (c) => {
    const neutral = c === 3;
    const F0 = neutral ? FN : FP, idx = neutral ? idxN : idxP, n = neutral ? nN : nP;
    const out = new Array(ns);
    // Dirichlet değerleri
    for (let g = 0; g < ns; g++) if (idx[g] < 0) out[g] = neutral ? C() : dirP.get(g).E[c];
    if (!n) return out;
    const b = new CVec(n);
    for (let g = 0; g < ns; g++) {
      const i = idx[g];
      if (i < 0) continue;
      for (const k of members[g]) { const w = W.get(k)[c]; b.re[i] -= w.re; b.im[i] -= w.im; }
    }
    if (!neutral) for (const [r, g, ys] of norton) {
      const i = idx[g];
      if (i < 0) continue;
      const E = srcOf.get(r).Ev[c];
      b.re[i] += E.re * ys[0] - E.im * ys[1]; b.im[i] += E.re * ys[1] + E.im * ys[0];
    }
    for (const [i, gd, y] of neutral ? dirLinksN : dirLinksP) {
      const v = out[gd];
      b.re[i] += y[0] * v.re - y[1] * v.im; b.im[i] += y[0] * v.im + y[1] * v.re;
    }
    const x = luSolve(F0, b);
    for (let g = 0; g < ns; g++) if (idx[g] >= 0) out[g] = C(x.re[idx[g]], x.im[idx[g]]);
    return out;
  };
  const ready = (nP === 0 || FP) && (nN === 0 || FN);
  if (ready) {
    for (it = 1; it <= maxIt; it++) {
      withdrawals();
      const Vs = [0, 1, 2, 3].map(solveCond);
      dVmax = 0;
      let bad = false;
      for (const k of order) {
        const g = sup.get(k), o = V.get(k), v = [Vs[0][g], Vs[1][g], Vs[2][g], Vs[3][g]];
        for (let c = 0; c < 4; c++) { if (!X.isFiniteC(v[c])) bad = true; dVmax = Math.max(dVmax, X.abs(X.sub(v[c], o[c]))); }
        V.set(k, v);
      }
      if (bad || !Number.isFinite(dVmax)) { dVmax = Infinity; break; }
      if (dVmax <= tol * Uref) { converged = true; break; }
    }
    if (it > maxIt) it = maxIt;
  } else it = 0;
  // son gerilimle çekişler (raporlanan akımlar gerilimle tutarlı)
  withdrawals();

  // ---- dal akımları (a → b), kaynak akımları
  const Iab = new Map();
  for (const b of live) {
    if (zeroBr.has(b.id)) continue;
    const [yP, yN] = ybr.get(b.id), va = V.get(b.a), vb = V.get(b.b);
    Iab.set(b.id, [0, 1, 2, 3].map((c) => { const y = c === 3 ? yN : yP, d = X.sub(va[c], vb[c]); return C(y[0] * d.re - y[1] * d.im, y[0] * d.im + y[1] * d.re); }));
  }
  const Iout = new Map();
  const nortonAt = new Map(norton.map(([r, , ys]) => [r, ys]));
  for (const r of srcOf.keys()) {
    const ys = nortonAt.get(r), I = V4();
    if (ys) { const s = srcOf.get(r), v = V.get(r); for (let c = 0; c < 3; c++) { const d = X.sub(s.Ev[c], v[c]); I[c] = C(ys[0] * d.re - ys[1] * d.im, ys[0] * d.im + ys[1] * d.re); } }
    Iout.set(r, I);
  }
  // süper düğüm içi sıfır empedanslı dallar: KCL ağacı (önce süpürme ağacı dalları).
  // Kökler: faz iletkenleri için süper düğümdeki TÜM ideal kaynaklar, nötr için TÜM kaynaklar (topraklı yıldız noktası);
  // kök yoksa ilk kaynak / ilk üye. Çok köklü BFS her üyeyi en yakın kaynağa bağlar ve iki kök arasındaki sıfır dal akım
  // taşımaz — süpürmenin kuralıyla aynı (her kaynak kendi BFS alt ağacını besler; eş EMK'lı iki ideal kaynak arasındaki
  // sıfır empedanslı göz dalında akım 0). Matematikte bu paylaşım belirsizdir; iki yöntem aynı kuralı seçer.
  const zadj = new Map();
  for (const bid of zeroBr) { const b = branches.get(bid); for (const k of [b.a, b.b]) { if (!zadj.has(k)) zadj.set(k, []); zadj.get(k).push(bid); } }
  for (const arr of zadj.values()) arr.sort((x, y) => (tree.has(y) ? 1 : 0) - (tree.has(x) ? 1 : 0));
  for (const bid of zeroBr) { const b = branches.get(bid); if (energized.has(b.a) && energized.has(b.b) && !Iab.has(bid)) Iab.set(bid, V4()); }
  for (let g = 0; g < ns; g++) {
    const mem = members[g];
    const need = new Map();
    for (const k of mem) {
      const v = W.get(k).slice();
      for (const bid of adj.get(k)) {
        const I = Iab.get(bid);
        if (!I) continue;
        const b = branches.get(bid), sg = b.a === k ? 1 : -1;
        for (let c = 0; c < 4; c++) v[c] = X.add(v[c], X.scale(I[c], sg));
      }
      const ys = nortonAt.get(k);
      if (ys) { const I = Iout.get(k); for (let c = 0; c < 3; c++) v[c] = X.sub(v[c], I[c]); }
      need.set(k, v);
    }
    const srcs = mem.filter((k) => srcOf.has(k)); // `order` sırası = kaynak (srcOf) sırası
    const ideal = srcs.filter((k) => isZero(srcOf.get(k).Z));
    const kcl = (roots, conds, absorb) => {
      const nd = new Map(mem.map((k) => [k, need.get(k).slice()]));
      // çok köklü BFS ağacı (sıfır dallar), ardıl sırayla biriktirme
      const seen = new Set(roots), ord = [...roots], via = new Map();
      for (let h = 0; h < ord.length; h++) {
        const k = ord[h];
        for (const bid of zadj.get(k) || []) {
          const b = branches.get(bid), o = b.a === k ? b.b : b.a;
          if (seen.has(o)) continue;
          seen.add(o); ord.push(o); via.set(o, { bid, from: k });
        }
      }
      for (let h = ord.length - 1; h >= roots.length; h--) {
        const k = ord[h], { bid, from } = via.get(k), b = branches.get(bid), sub = nd.get(k), I = Iab.get(bid), t = nd.get(from);
        // sub: k alt ağacının toplam ihtiyacı = from → k yönünde akım
        for (const c of conds) { I[c] = b.a === from ? sub[c] : X.scale(sub[c], -1); t[c] = X.add(t[c], sub[c]); }
      }
      // Dirichlet iletkenleri: kök kaynak kendi alt ağacının kalanını sağlar
      for (const r of roots) if (absorb(r)) { const T = nd.get(r), I = Iout.get(r); for (const c of conds) I[c] = X.add(I[c], T[c]); }
    };
    // faz: ideal kaynaklar (EMK'sı Dirichlet olan); yoksa tek kök, kalan Norton akımıyla zaten dengelidir
    kcl(ideal.length ? ideal : [srcs[0] ?? mem[0]], [0, 1, 2], (r) => ideal.includes(r));
    // nötr: tüm kaynakların yıldız noktası topraklı (Vn = 0)
    kcl(srcs.length ? srcs : [mem[0]], [3], (r) => srcOf.has(r));
  }
  const Ibr = new Map();
  for (const [k, p] of parent) { const I = Iab.get(p.branch) || V4(); Ibr.set(k, p.dir === 1 ? I : I.map((z) => X.scale(z, -1))); }
  const J = links.map((L) => Iab.get(L.id) || V4());
  let mMax = 0;
  links.forEach((L, i) => {
    const va = V.get(L.a), vb = V.get(L.b);
    for (let c = 0; c < 4; c++) { const z = c === 3 ? L.Zn : L.Z; mMax = Math.max(mMax, X.abs(X.sub(X.sub(va[c], vb[c]), X.mul(z, J[i][c])))); }
  });
  const dead = deadSource(srcOf.values());
  if (dead) { converged = false; issues.push(dead); } else if (ready && !converged) issues.push({ code: 'lfNotConverged', severity: 'error', text: t('Yük akışı (Y-bus) {maxIt} iterasyonda yakınsamadı (en büyük gerilim değişimi {v1} V) — yük çok büyük ya da empedans hatalı olabilir', { maxIt, v1: Number.isFinite(dVmax) ? numIn(t, dVmax, 4) : '∞' }), ids: [] });
  const stats = { supernodes: ns, unknownsP: nP, unknownsN: nN, factorP: FP?.stats || null, factorN: FN?.stats || null };
  return { nodes, branches, sources: srcOf, parent, rootOf, order, energized, tree, links, J, V, Ibr, Iout, Iload, loads: net.loads || [], iterations: it, converged, dVmax, mismatch: mMax, issues, diversity, solver: 'ybus', stats };
}

// loadflow.js çözücü kaydı (runLoadFlow ayarı solver: 'ybus')
LF_SOLVERS.ybus = solveLoadFlowY;
