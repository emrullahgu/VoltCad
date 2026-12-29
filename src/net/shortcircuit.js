// Çok kaynaklı kısa devre (IEC 60909-0:2016) — her işletme modu için Z-bus çözümü, en büyük / en küçük akım zarfı.
// Saf mantık, DOM yok. Temel bağıntılar: src/sc60909.js (2c-6 bölümü) · Ağ modeli: src/net/model.js · Modlar: src/net/opmodes.js
// Arayüz: src/ext/sc2.js (KISADEVRE) · Belge: docs/features/sc2.md
//
// Hesap akışı (mod başına, her enerjili ada için):
//   1. Kapalı kuplajlar, giriş dalları ve kablo verisi olmayan besleme dalları sıfır empedanslı bağlantıdır: uçları tek
//      düğümde birleşir (birleşim-bul). Kablolu besleme dalları seri Z(1), Z(0) elemanıdır.
//   2. Gerilim kaynakları (şebeke, OG+trafo, trafo, jeneratör) toprağa şönt empedanstır (eşdeğer gerilim kaynağı yöntemi,
//      5.3.1: tüm iç gerilimler sıfır, arıza yerinde c·Un/√3). Asenkron motorlar (en büyük akımda) devre kablosu ile seri
//      şönttür. Evirici kaynaklar (KGK, FV, depolama) akım sınırlı enjeksiyondur (sc60909.js faultCurrents).
//   3. Y-bus kurulur, tersi Z-bus: Zii Thevenin empedansı, Zij transfer empedansı. Sıfır bileşen ağı ayrı kurulur; sıfır
//      bileşen kaynağına (topraklı yıldız noktası) bağlanmayan düğümlerde Ik1 hesaplanmaz.
//   4. Devre uçları (yükler) yapraktır: Zuç = Zbara + Zkablo (motorlu yaprakta motor ayrıca paralel).
//   En büyük akım: cmax, iletken 20 °C, S"kQmax, KT / KG, motorlar ve eviriciler dahil.
//   En küçük akım: cmin, iletken θe (varsayılan 80 °C), S"kQmin (yoksa S"kQmax), KT uygulanmaz (mevcut sc60909.js
//   sourceLoopZ kabulüyle tutarlılık için; tipik trafoda KT > 1 olduğundan bu en küçük akımı ~%1 büyük verir — güvenli
//   taraf DEĞİL), motorlar yok; eviriciler yalnız gerilim kaynağı olmayan adada (sınır akımı).
//   OG şebeke (mvtrafo) empedansında c, OG şebekesinin cQ'sudur (1,10 / 1,00), AG c'si değil.
//   Sonsuz kaynaklı (S"kQ yok) bir modda baraya sonuç verilmez; zarfta o bara / devre için en büyük akımlar null ("kaynak verisi yok") olur.
//   Z-bus tam ters alınmadan seyrek LDLᵀ ile okunur (sczbus.js zSolve): radyal ağda doğrusal, büyük projede ana iş
//   parçacığını kilitlemez.
import { affectedNodes, buswayXUnknown, cableUnknown } from './eksikboy.js';
import { isSpare } from '../panel.js';
import { rowKst } from './kst.js';
import { lineLabel } from '../cabletext.js';
import { insulationOf } from '../ampacity.js';
import { srcMissText } from '../rules/panel-level.js';
import {
  transformerZ, gridZ, transformerZ0, generatorZ, motorZ, converterSource, cableSeqZ, cFactor, kappaOf, kappaB, kappaC,
  peakOf, ithOf, muFactor, qFactor, faultCurrents, VG_Z0,
  transformerIssue,
} from '../sc60909.js';
import { buswaySeqZ } from './busway.js'; // d3b/busbar
import { SparseY, zSolve, UnionFind, cabs, cadd, csub, cdiv, cinv, cmul, cpar } from './sczbus.js';
import { topology, modesOf, envelope, modeKindOut, couplingGaps } from './opmodes.js';
import { natural, sourceKindOut, buildNetModel, PARAM_LABELS } from './model.js';
import { t, tOut, numLocale, localeNum, getOutLang, tcOut, N_, numIn } from '../i18n.js';
import { csvRow, csvCellQ } from '../csvout.js';
import { toOut } from '../i18nout.js';

export const SC_VERSION = 1;
/** Hesap ayarları (DEĞİŞTİRİLEBİLİR proje varsayılanları) */
export const SC_DEFAULTS = Object.freeze({ tol: 10, thetaE: 80, method: 'C', Tk: 1, tmin: 0.02, f: 50, motors: 'auto', conv: true, x0ratio: 4, report: false });
export const TMIN_VALUES = [0.02, 0.05, 0.1, 0.25];
export const VECTOR_GROUPS = Object.keys(VG_Z0);
export const SC_CLAUSE = {
  c: t('IEC 60909-0:2016 Tablo 1'), ik3: 'IEC 60909-0:2016 7.2', ik2: 'IEC 60909-0:2016 7.3', ik1: 'IEC 60909-0:2016 7.5',
  ip: 'IEC 60909-0:2016 8.1', ib: 'IEC 60909-0:2016 10', ith: t('IEC 60909-0:2016 Bölüm 14'), gen: 'IEC 60909-0:2016 6.6',
  kt: 'IEC 60909-0:2016 6.3.3', motor: t('IEC 60909-0:2016 6.10 (baskıya göre doğrulanmalı)'),
};
const num = (v) => (v === '' || v == null || !isFinite(+v) ? null : +v);
const pos = (v) => (num(v) > 0 ? +v : null);
const isTN = (s) => /^TN/.test(String(s || ''));
const VOLT = new Set(['grid', 'mvtrafo', 'trafo', 'gen']);
const CONV = new Set(['ups', 'pv', 'storage']);
const ZERO_EPS = 1e-6; // Ω — bunun altındaki Thevenin empedansı "sonsuz kısa devre gücü" sayılır

// ---------------------------------------------------------------- ayarlar (doc.sc2, .vcad docExt.sc2)
export function emptySc() { return { version: SC_VERSION, ...SC_DEFAULTS, sources: {} }; }
/** Ham ayarları doğrular, bilinmeyen alanları atar (girdi değişmez) */
export function normalizeSc(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const clamp = (v, a, b, d) => { const n = num(v); return n == null ? d : Math.min(b, Math.max(a, n)); };
  const S = {
    version: SC_VERSION,
    tol: +o.tol === 6 ? 6 : 10,
    thetaE: clamp(o.thetaE, 20, 250, SC_DEFAULTS.thetaE),
    method: o.method === 'B' ? 'B' : 'C',
    Tk: clamp(o.Tk, 0.01, 10, SC_DEFAULTS.Tk),
    tmin: TMIN_VALUES.includes(+o.tmin) ? +o.tmin : SC_DEFAULTS.tmin,
    f: +o.f === 60 ? 60 : 50,
    motors: ['auto', 'on', 'off'].includes(o.motors) ? o.motors : 'auto',
    conv: o.conv !== false,
    x0ratio: clamp(o.x0ratio, 0.5, 20, SC_DEFAULTS.x0ratio),
    report: !!o.report,
    sources: {},
  };
  if (o.sources && typeof o.sources === 'object') {
    for (const [k, v] of Object.entries(o.sources)) {
      if (!k || !v || typeof v !== 'object') continue;
      const e = {};
      if (VECTOR_GROUPS.includes(v.vg)) e.vg = v.vg;
      for (const f of ['z0', 'x0', 'Ilimit1']) if (pos(v[f]) != null) e[f] = +v[f];
      if (Object.keys(e).length) S.sources[String(k)] = e;
    }
  }
  return S;
}
/** Varsayılandan farklı bir şey var mı */
export function isDefaultSc(S) {
  if (!S) return true;
  const N = normalizeSc(S);
  return Object.entries(SC_DEFAULTS).every(([k, v]) => N[k] === v) && !Object.keys(N.sources).length;
}
/** .vcad için düz kopya (varsayılansa undefined: dosyaya yazılmaz) */
export const serializeSc = (S) => (isDefaultSc(S) ? undefined : JSON.parse(JSON.stringify(normalizeSc(S))));

// ---------------------------------------------------------------- kaynak modelleri
/**
 * Kaynağın kısa devre modeli (AG tarafına indirgenmiş).
 * @returns {{type: 'v', Z1, Z0, U, Ir, K?, note, infinite?} | {type: 'i', Ilim, Ilim1, U, Ir, note} | {type: null, error}}
 */
export function sourceModel(node, S, kase = 'max', { xs = 1 } = {}) {
  const p = node?.params || {};
  const kind = node?.srcKind;
  const sc = S.sources?.[node.id] || {};
  const U = num(p.Ur) ?? num(p.Un) ?? 400;
  const { cmax, cmin } = cFactor(U, { tol: S.tol });
  const c = kase === 'max' ? cmax : cmin;
  const it = node.earthing === 'IT';
  const sk = (k) => (kase === 'max' ? pos(p.SkQmax) : pos(p.SkQmin) ?? pos(p.SkQmax));
  const scaleX = (z) => (z ? { R: z.R, X: z.X * xs } : z);
  if (kind === 'grid') {
    const Q = gridZ({ SkQ: sk(), Un: U, c, RX: p.RX });
    const Z1 = { R: Q.R, X: Q.X };
    const r0 = pos(sc.z0) ?? 1;
    return { type: 'v', Z1: scaleX(Z1), Z0: it ? null : { R: r0 * Z1.R, X: r0 * Z1.X }, U, Ir: null, infinite: !!Q.infinite, minFromMax: kase === 'min' && !pos(p.SkQmin) && !!pos(p.SkQmax), note: Q.infinite ? t('S"kQ girilmedi: sonsuz şebeke') : `S"kQ ${kase === 'max' ? 'max' : 'min'}` };
  }
  if (kind === 'mvtrafo' || kind === 'trafo') {
    const T = transformerZ({ Sr: p.Sr, uk: p.uk, Pk: p.Pk, Ur: U, cmax });
    if (!T) return { type: null, error: transformerIssue(p) ? t('trafo Pk ile uk bağdaşmıyor (RT ≥ ZT) — birimleri kontrol edin (Pk kW, uk %)') : t('trafo Sr / uk girilmedi') };
    // KT en küçük akımda uygulanmaz (mevcut sourceLoopZ kabulü). Tipik trafoda KT > 1 olduğundan bu, en küçük akımı ~%1
    // BÜYÜK verir (güvenli taraf DEĞİL, küçük sapma) — docs/features/sc2.md "En büyük / en küçük durum".
    const K = kase === 'max' ? T.KT : 1;
    // OG şebeke besleyicisi: ZQ = cQ·UnQ²/S"kQ, AG'ye indirgenince cQ·UrLV²/S"kQ (6.2). cQ OG şebekesinin katsayısıdır
    // (Tablo 1, 1 kV üstü: cmax 1,10 / cmin 1,00) — AG c'si (0,90 / 0,95) DEĞİL. UnQ girilmişse ondan, yoksa 1 kV üstü varsayılır.
    const mv = cFactor(num(p.UnQ) ?? 20000, { tol: S.tol });
    const cQ = kase === 'max' ? mv.cmax : mv.cmin;
    const Q = kind === 'mvtrafo' ? gridZ({ SkQ: sk(), Un: U, c: cQ, RX: p.RX }) : { R: 0, X: 0 };
    const Z1 = { R: Q.R + K * T.RT, X: Q.X + K * T.XT };
    const Z0 = it ? null : transformerZ0(T, { vg: sc.vg || 'Dyn', z0: sc.z0, K });
    return { type: 'v', Z1: scaleX(Z1), Z0, U, Ir: T.Ir, K: kase === 'max' ? T.KT : null, KT: T.KT, vg: sc.vg || 'Dyn', minFromMax: kind === 'mvtrafo' && kase === 'min' && !pos(p.SkQmin) && !!pos(p.SkQmax), note: kase === 'max' ? t('KT düzeltmeli') : t('KT uygulanmadı (en küçük akım)') };
  }
  if (kind === 'gen') {
    const G = generatorZ({ Sr: p.Sr, Ur: U, xd2: p.xd2, cosr: p.cosr, RGX: p.RGX, x0: sc.x0 }, { Un: U, cmax });
    if (!G) return { type: null, error: t('jeneratör Sr / x"d girilmedi') };
    return { type: 'v', Z1: scaleX({ R: G.R, X: G.X }), Z0: it ? null : { R: G.R0, X: G.X0 }, U, Ir: G.Ir, K: G.KG, KG: G.KG, x0Assumed: G.x0Assumed, gen: true, note: t('KG düzeltmeli') + (G.x0Assumed ? t(', X(0) = 0,5·X"d varsayıldı') : '') };
  }
  if (CONV.has(kind)) {
    const C = converterSource({ Sr: p.Sr, Ur: U, Ilimit: p.Ilimit, Ilimit1: sc.Ilimit1 });
    if (!C) return { type: null, error: t('evirici Sr girilmedi') };
    return { type: 'i', Ilim: C.Ilim, Ilim1: C.Ilim1, U, Ir: C.Ir, note: t('akım sınırlı {v1}·Ir (ürün / kullanıcı verisi)', { v1: (C.Ilim / C.Ir).toLocaleString(numLocale(), { maximumFractionDigits: 2 }) }) };
  }
  return { type: null, error: t('bilinmeyen kaynak türü {kind}', { kind }) };
}

/** Kısa devresi hesaplanamayan ek kaynağın AGMODELI'nde eksik alanları (etiketleriyle); eksik yoksa [] */
export function sourceLack(node, S) {
  const need = { grid: ['SkQmax'], mvtrafo: ['Sr', 'uk', 'SkQmax'], trafo: ['Sr', 'uk'], gen: ['Sr', 'xd2'] }[node?.srcKind] || ['Sr'], L = need.filter((k) => pos(node?.params?.[k]) == null);
  return (L.length || sourceModel(node, S, 'min').type ? L : ['Pk', 'uk']).map((k) => PARAM_LABELS[k]);
}

// ---------------------------------------------------------------- yardımcılar
function feederCable(M, b) {
  const name = M.nodes.get(b.b)?.panel;
  const pn = name ? M.G?.topo?.byName?.get(name) : null;
  const c = b.cable || (b.kind === 'incomer' ? pn?.feeder : null) || {};
  return { L: b.busway?.L ?? num(c.L), S: num(c.S), Spe: num(c.Spe), mat: c.mat || 'Cu', n: num(c.n) || 1, x: num(pn?.x) ?? 0.08, busway: b.busway || null, xlpe: isXlpe({ ins: pn?.feeder?.ins, ...c }) };
}
function circuitCable(M, b, load) {
  const c = b.cable || {};
  const pn = load?.pano ? M.G?.topo?.byName?.get(load.pano) : null;
  return { L: b.busway?.L ?? num(c.L), S: num(c.S), Spe: num(c.Spe), mat: c.mat || 'Cu', n: num(c.n) || 1, x: num(pn?.x) ?? 0.08, busway: b.busway || null, xlpe: isXlpe({ ins: M.G?.nodes?.get(load?.id)?.row?.ins, ...c }) }; // n, Spe: boyutlandırma motoru (paralel kablo)
}
const cableOk = (c) => (c.busway ? (c.L > 0 || c.busway.L > 0) && c.busway.R20 > 0 : c.L > 0 && c.S > 0);
/** d3b/busbar: dal bileşen empedansı — bara kanalında src/net/busway.js, kabloda sc60909.cableSeqZ */
/** En küçük akımda iletken sıcaklığı: varsayılan 80 °C yerine XLPE/EPR kabloda en az 90 °C (işletme sıcaklığı); elle değiştirilen θe aynen kullanılır */
const XLPE_THETA = 90;
const thetaOf = (S, kase, c) => (kase === 'max' ? 20 : c?.xlpe && !c.busway && S.thetaE === SC_DEFAULTS.thetaE ? XLPE_THETA : S.thetaE);
const isXlpe = (c) => (c.ins || insulationOf(c.cable)) === 'XLPE';
/** Sıcaklık metni: "80" ya da XLPE'li projede varsayılanla "80 (XLPE: 90)" */
export const thetaText = (S, f = String) => (S.thetaE === SC_DEFAULTS.thetaE ? `${f(S.thetaE)} (XLPE: ${XLPE_THETA})` : f(S.thetaE));
const seqZ = (c, o) => (c.busway ? buswaySeqZ(c.busway, { L: c.L, theta: o.theta }) : cableSeqZ({ ...c, ...o }));
function motorOf(M, load, Un) {
  if (load.loadKind !== 'motor' || load.phases !== 3 || !(load.P > 0)) return null;
  const row = M.G?.nodes?.get(load.id)?.row || {};
  // η ve kst girilmemişse panel.js kabulleri (ETA_DEFAULT 0,85, KST_DEFAULT 7): sonuçta adıyla bildirilir (assumed)
  const ok1 = (v) => num(v) > 0 && num(v) <= 1;
  const cos = ok1(row.cos) ? +row.cos : 0.85, kst = rowKst(row, ok1(row.eta) ? +row.eta : 0.85, cos); // load.cos boş satırda ağ modelinin 0,9 kabulüdür: katkıyı küçültür
  const assumed = [!ok1(row.eta) && 'η = 0,85', !ok1(row.cos) && 'cos φ = 0,85', !load.vfd && !(kst > 1) && 'kst = 7'].filter(Boolean);
  // sürücülü motor (IEC 60909-0, statik çeviriciden beslenen sürücüler): geri besleyebilen çevirici kabulüyle ILR/IrM = 3, RM/XM = 0,10
  const z = motorZ({ P: load.P, eta: num(row.eta) ?? 0.85, cos, Un, ...(load.vfd ? { kst: 3, RX: 0.1 } : { kst: kst ?? 7 }) });
  return z && { ...z, assumed };
}

const buswayXIssue = (issue, label, id) => issue('buswayX', 'unchecked', t('{label}: bara kanalı tipinde X′ yok — reaktans sıfır alındı, sonuçlar yalnız sınır değerdir', { label }), [id]);

/**
 * Bir ada ve bir durum (max / min) için ağ: düğüm grupları, Y-bus kurulum işlevi.
 * @returns {{groups, idx: Map(nodeId → grup no), vsrc: [], csrc: [], feeders: [], motors: [], Un, issues}}
 */
function islandNet(M, T, I, S, kase, issue) {
  const uf = new UnionFind();
  const feeders = [], unknown = []; // unknown: boyu / kesiti girilmemiş kablolar
  const members = [...I.sources, ...I.buses];
  for (const k of members) uf.find(k);
  for (const bid of I.branches) {
    const b = M.branches.get(bid);
    if (b.kind === 'circuit') continue;
    // proje kaynağından kök panoya giriş: kök panonun besleme kablosu (panel.js / projectShortCircuit ile aynı anlam)
    const rootFeed = b.kind === 'incomer' && b.source === M.defaultSource && M.G?.topo?.byName?.get(M.nodes.get(b.b)?.panel)?.feeder;
    if (b.kind === 'feeder' || rootFeed) {
      const c = feederCable(M, b);
      if (cableOk(c)) {
        feeders.push({ b, c });
        if (buswayXUnknown(c)) { const label = M.nodes.get(b.b)?.name || b.b; unknown.push({ id: bid, a: b.a, b: b.b, label: `${label} X′` }); buswayXIssue(issue, label, bid); }
        continue;
      }
      const unk = cableUnknown(c);
      if (rootFeed && !unk) { uf.union(b.a, b.b); continue; } // 0 m yazılmış: kök pano doğrudan kaynak barasında
      if (unk) unknown.push({ id: bid, a: b.a, b: b.b, label: M.nodes.get(b.b)?.name || b.b });
      issue('cableMissing', unk ? 'unchecked' : 'info', t('{v1} besleme kablosunun uzunluğu / kesiti yok — kısa devrede empedansı sıfır alındı', { v1: M.nodes.get(b.b)?.name || b.b }), [bid]);
    }
    uf.union(b.a, b.b);
  }
  const roots = [];
  const idx = new Map();
  for (const k of members) { const r = uf.find(k); if (!roots.includes(r)) roots.push(r); idx.set(k, roots.indexOf(r)); }
  const vsrc = [], csrc = [];
  for (const s of I.sources) {
    const n = M.nodes.get(s);
    const sm = sourceModel(n, S, kase);
    if (!sm.type) { issue('sourceData', 'error', t('{name}: {error} — kısa devrede kaynak yok sayıldı', { name: n.name, error: sm.error }), [s]); continue; }
    if (sm.minFromMax) issue('skqMinMissing', 'info', t('{name}: S"kQ min girilmedi — en küçük akımda S"kQ max kullanıldı', { name: n.name }), [s]);
    (sm.type === 'v' ? vsrc : csrc).push({ id: s, g: idx.get(s), sm, node: n });
  }
  const Un = (vsrc[0] || csrc[0])?.sm.U ?? M.nodes.get(I.buses[0])?.Un ?? 400;
  for (const q of [...vsrc, ...csrc]) if (Math.abs(q.sm.U - Un) > 1e-6) issue('voltageMismatch', 'warn', t('{name}: anma gerilimi {U} V adanın {Un} V gerilimiyle aynı değil — tek gerilim seviyesi varsayıldı', { name: q.node.name, U: q.sm.U, Un }), [q.id]);
  for (const bus of I.buses) { const bu = M.nodes.get(bus).Un; if (bu && Math.abs(bu - Un) > 1e-6 && Math.abs(bu - Un) > 0.05 * Un) issue('voltageMismatch', 'warn', t('{v1}: bara gerilimi {bu} V, ada {Un} V — tek gerilim seviyesi varsayıldı', { v1: M.nodes.get(bus).name, bu, Un }), [bus]); }
  const motors = [];
  for (const l of I.loads) {
    const load = M.nodes.get(l);
    const mz = motorOf(M, load, Un);
    if (!mz && kase === 'max' && load.loadKind === 'motor' && load.phases === 3 && !load.missingRow && !(load.P > 0) && !isSpare(M.G?.nodes?.get(l)?.row || {})) issue('motorPower', 'unchecked', t('{name}: motor gücü girilmedi — kısa devre akımına katkısı hesaba katılamadı', { name: load.name || l }), [l]);
    if (!mz) continue;
    const br = (M.adj.get(l) || []).map((x) => M.branches.get(x)).find((b) => b.kind === 'circuit' && I.branches.has(b.id));
    if (!br) continue;
    const c = circuitCable(M, br, load);
    const cz = cableOk(c) ? seqZ(c, { theta: 20, x0: null }).Z1 : { R: 0, X: 0 };
    motors.push({ id: l, g: idx.get(br.a), mz, cz, Ir: mz.Ir, P: load.P });
  }
  const missing = affectedNodes(unknown, [...I.branches].map((x) => M.branches.get(x)), I.sources);
  return { groups: roots, idx, vsrc, csrc, feeders, motors, Un, missing };
}

/** Y-bus (pozitif bileşen) ve tersi; xs: reaktans ölçeği (yöntem C için fc/f) */
function zbus1(net, S, kase, { xs = 1, withMotors = false } = {}) {
  const n = net.groups.length;
  const Y = new SparseY(n);
  const sx = (z) => ({ R: z.R, X: z.X * xs });
  for (const { b, c } of net.feeders) {
    const z = seqZ(c, { theta: thetaOf(S, kase, c), x0: null }).Z1;
    Y.addBranch(net.idx.get(b.a), net.idx.get(b.b), sx(z));
  }
  for (const q of net.vsrc) {
    let z = sx(q.sm.Z1);
    if (cabs(z) < 1e-9) z = { R: 0, X: 1e-9 };
    Y.addBranch(q.g, -1, z);
  }
  if (withMotors) for (const m of net.motors) Y.addBranch(m.g, -1, sx(cadd(m.cz, m.mz)));
  return zSolve(Y);
}
/** Sıfır bileşen Z-bus: yalnız sıfır bileşen kaynağına bağlanan gruplar ({Z, map: grup → sıra}) */
function zbus0(net, S, kase) {
  const adj = new Map();
  const ed = [];
  for (const { b, c } of net.feeders) {
    const i = net.idx.get(b.a), j = net.idx.get(b.b);
    ed.push([i, j, seqZ(c, { theta: thetaOf(S, kase, c), x0: c.x * S.x0ratio }).Z0]);
    if (!adj.has(i)) adj.set(i, []); if (!adj.has(j)) adj.set(j, []);
    adj.get(i).push(j); adj.get(j).push(i);
  }
  const roots = net.vsrc.filter((q) => q.sm.Z0).map((q) => q.g);
  const seen = new Set(roots), st = [...roots];
  while (st.length) { const k = st.pop(); for (const o of adj.get(k) || []) if (!seen.has(o)) { seen.add(o); st.push(o); } }
  if (!seen.size) return null;
  const list = [...seen].sort((a, b) => a - b), map = new Map(list.map((g, i) => [g, i]));
  const Y = new SparseY(list.length);
  for (const [i, j, z] of ed) if (map.has(i) && map.has(j)) Y.addBranch(map.get(i), map.get(j), z);
  for (const q of net.vsrc) if (q.sm.Z0 && map.has(q.g)) { let z = q.sm.Z0; if (cabs(z) < 1e-9) z = { R: 0, X: 1e-9 }; Y.addBranch(map.get(q.g), -1, z); }
  const Z = zSolve(Y);
  return Z ? { Z, map } : null;
}

const NULLS = { Ik3: null, Ik2: null, Ik1: null, ip: null, kappa: null, Ib: null, Ith: null };

/**
 * Tek işletme modunun kısa devre çözümü.
 * @returns {{mode, T, max: {buses: Map, loads: Map}, min: {buses: Map, loads: Map}, sources: Map, issues: object[]}}
 */
export function solveMode(M, mode, settings = null, { T = null } = {}) {
  const S = normalizeSc(settings);
  const Tp = T || topology(M, mode);
  const issues = [];
  const seenIssue = new Set();
  const issue = (code, severity, text, ids = []) => { const k = code + '|' + text; if (seenIssue.has(k)) return; seenIssue.add(k); issues.push({ code, severity, text, ids, mode: mode.id, source: 'sc' }); };
  const out = { mode, T: Tp, max: { buses: new Map(), loads: new Map() }, min: { buses: new Map(), loads: new Map() }, sources: new Map(), issues, settings: S };
  const fcc = S.f === 60 ? 24 : 20;
  for (const I of Tp.islands) {
    if (!I.energized || !I.buses.length) continue;
    for (const kase of ['max', 'min']) {
      const net = islandNet(M, Tp, I, S, kase, issue);
      const { cmax, cmin } = cFactor(net.Un, { tol: S.tol });
      const c = kase === 'max' ? cmax : cmin;
      const E = (c * net.Un) / Math.sqrt(3);
      const hasV = net.vsrc.length > 0;
      if (!hasV && !net.csrc.length) continue;
      if (kase === 'max') for (const q of [...net.vsrc, ...net.csrc]) out.sources.set(q.id, { ...q.sm, id: q.id, name: q.node.name, kind: q.node.srcKind });
      for (const q of net.vsrc) if (q.sm.infinite) issue('infiniteSource', 'unchecked', t('{name}: kaynak verisi yok — kısa devre akımı kontrol edilemedi; kablo sonundaki akımlar kaynak empedansı olmadan hesaplandı (gerçek değer daha küçüktür)', { name: q.node.name }), [q.id]);
      let Z1 = hasV ? zbus1(net, S, kase) : null;
      let useMotors = false;
      if (hasV && kase === 'max' && net.motors.length && S.motors !== 'off') {
        if (S.motors === 'on') useMotors = true;
        else {
          // ihmal ölçütü: ΣIrM ≤ %1 · I"k (motorsuz) — adanın en küçük bara akımıyla karşılaştırılır
          const sumIr = net.motors.reduce((s, m) => s + m.Ir, 0);
          let minIk = Infinity;
          if (Z1) for (let g = 0; g < net.groups.length; g++) { const z = cabs(Z1.get(g, g)); if (z > ZERO_EPS) minIk = Math.min(minIk, E / z); }
          useMotors = sumIr > 0.01 * minIk;
          if (!useMotors) issue('motorsNeglected', 'info', t('Motor katkısı ihmal edildi: ΣIrM = {sumIr} A ≤ %1·I"k ({v1} kA) ({motor})', { sumIr: numIn(t, sumIr, 1), v1: numIn(t, minIk / 1000, 2), motor: SC_CLAUSE.motor }), net.motors.map((m) => m.id));
        }
        if (useMotors) {
          Z1 = zbus1(net, S, kase, { withMotors: true });
          for (const m of net.motors) if (m.mz.assumed.length) issue('motorAssumed', 'info', t('{name}: motor verisi girilmedi — kısa devre katkısında {list} kabul edildi', { name: M.nodes.get(m.id)?.name || m.id, list: m.mz.assumed.join(', ') }), [m.id]);
        }
      }
      if (hasV && !Z1) { issue('singular', 'error', t('Kısa devre ağı çözülemedi (tekil Y-bus) — kaynak empedanslarını denetleyin'), I.sources); continue; }
      const Z0n = hasV ? zbus0(net, S, kase) : null;
      const radial = net.vsrc.length === 1 && !useMotors && net.feeders.length <= net.groups.length - 1;
      const Zc = hasV && kase === 'max' && !radial && S.method === 'C' ? zbus1(net, S, kase, { xs: fcc / S.f, withMotors: useMotors }) : null;
      const convs = (kase === 'max' && S.conv) || !hasV ? net.csrc : [];
      if (kase === 'min' && hasV && net.csrc.length) issue('convIgnoredMin', 'info', t('En küçük akımda evirici katkısı ({v1}) alınmadı (güvenli taraf)', { v1: net.csrc.map((q) => q.node.name).join(', ') }), net.csrc.map((q) => q.id));
      const kappaFor = (Z, Zcz) => (!Z ? 1 : radial ? kappaOf(Z.R / Z.X) : S.method === 'B' ? kappaB(Z.R / Z.X, net.Un) : kappaC(Zcz, { f: S.f, fc: fcc }));

      // ---- baralar (gruplar)
      const groupRes = new Map();
      for (let g = 0; g < net.groups.length; g++) {
        const zii = hasV ? Z1.get(g, g) : null;
        const z0 = Z0n?.map.has(g) ? Z0n.Z.get(Z0n.map.get(g), Z0n.map.get(g)) : null;
        const conv = convs.map((q) => ({ zr: hasV ? cabs(Z1.get(g, q.g)) : 0, I: q.sm.Ilim, I1: q.sm.Ilim1 }));
        if (hasV && cabs(zii) < ZERO_EPS) { groupRes.set(g, { ...NULLS, infinite: true, Z1: zii, Z0: z0 }); continue; }
        const fc = faultCurrents({ Z1: zii, Z0: z0, Un: net.Un, c, conv });
        const r = { ...fc, c, Un: net.Un, Z0: z0 };
        if (kase === 'max') {
          if (hasV) {
            r.kappa = kappaFor(zii, Zc?.get(g, g));
            r.ip = peakOf(r.Ik3 - fc.Ik3conv, r.kappa) + Math.SQRT2 * fc.Ik3conv;
            // kaynak katkıları ve kesme akımı (10.2: jeneratör μ, motor μ·q; uzak kaynak μ = 1)
            const If = cdiv({ R: E, X: 0 }, zii);
            const contrib = [];
            let red = 0;
            for (const q of net.vsrc) {
              let zs = q.sm.Z1; if (cabs(zs) < 1e-9) zs = { R: 0, X: 1e-9 };
              const Ij = cabs(cdiv(cmul(Z1.get(g, q.g), If), zs));
              contrib.push({ id: q.id, I: Ij });
              if (q.sm.gen && q.sm.Ir) red += (1 - muFactor(Ij / q.sm.Ir, S.tmin)) * Ij;
            }
            if (useMotors) {
              let Im = 0;
              for (const m of net.motors) {
                const Ij = cabs(cdiv(cmul(Z1.get(g, m.g), If), cadd(m.cz, m.mz)));
                Im += Ij;
                red += (1 - muFactor(Ij / m.Ir, S.tmin) * qFactor(m.P / 1000, S.tmin)) * Ij; // kutup çifti p = 1 (güvenli taraf)
              }
              contrib.push({ id: 'motors', I: Im });
            }
            for (const q of convs) contrib.push({ id: q.id, I: Math.min(q.sm.Ilim, (cabs(Z1.get(g, q.g)) / cabs(zii)) * q.sm.Ilim) });
            r.contrib = contrib;
            r.Ib = Math.max(0, cabs(If) - red) + fc.Ik3conv;
          } else {
            r.kappa = 1; r.ip = Math.SQRT2 * r.Ik3; r.Ib = r.Ik3;
            r.contrib = net.csrc.map((q) => ({ id: q.id, I: q.sm.Ilim }));
          }
          r.Ith = hasV ? ithOf(r.Ik3, r.kappa, S.Tk, { f: S.f }) : r.Ik3;
          r.radial = radial;
          r.method = !hasV ? t('evirici') : radial ? t('tek beslemeli') : S.method;
        }
        groupRes.set(g, r);
      }
      for (const bus of I.buses) {
        const r = groupRes.get(net.idx.get(bus));
        if (!r) continue;
        const sys = Tp.busSys?.get(bus) || '';
        const b = { ...r, sys, missing: net.missing.get(bus) || [], noSource: net.vsrc.some((q) => q.sm.infinite), mvOnly: net.vsrc.some((q) => q.node.mvOnly) };
        if (!isTN(sys)) { b.Ik1 = null; b.ik1Reason = sys ? t('{sys}: faz-toprak akımı toprak / ilk arıza koşullarına bağlı — hesaplanmadı', { sys }) : t('sistem tipi yok'); }
        else if (b.Ik1 == null && !b.infinite) b.ik1Reason = t('sıfır bileşen yolu yok (topraklı yıldız noktası yok)');
        out[kase].buses.set(bus, b);
      }

      // ---- devre uçları (yapraklar)
      for (const l of I.loads) {
        const load = M.nodes.get(l);
        const br = (M.adj.get(l) || []).map((x) => M.branches.get(x)).find((b) => b.kind === 'circuit' && I.branches.has(b.id));
        if (!br) continue;
        const g = net.idx.get(br.a);
        const B = out[kase].buses.get(br.a);
        if (!B) continue;
        const cab = circuitCable(M, br, load);
        const ok = cableOk(cab);
        const unk = !ok && cableUnknown(cab);
        if (!ok) issue('circuitCableMissing', unk ? 'unchecked' : 'info', t('{name}: devre kablosunun uzunluğu / kesiti yok — uç değerleri bara değerine eşit alındı', { name: load.name }), [l]);
        const noX = ok && buswayXUnknown(cab);
        if (noX) buswayXIssue(issue, load.name, l);
        const theta = thetaOf(S, kase, cab);
        const cz = ok ? seqZ(cab, { theta, x0: cab.x * S.x0ratio }) : { Z1: { R: 0, X: 0 }, Z0: { R: 0, X: 0 } };
        const res = { phases: load.phases, sys: B.sys, Un: net.Un, c, noSource: B.noSource, mvOnly: B.mvOnly, missing: unk ? [...B.missing, load.name] : noX ? [...B.missing, `${load.name} X′`] : B.missing };
        if (B.infinite && !ok) { out[kase].loads.set(l, { ...res, ...NULLS, infinite: true }); continue; }
        const conv = convs.map((q) => ({ zr: hasV ? cabs(Z1.get(g, q.g)) : 0, I: q.sm.Ilim, I1: q.sm.Ilim1 }));
        let Zl = null, Zlc = null;
        if (hasV) {
          const zbb = Z1.get(g, g);
          const mot = useMotors ? net.motors.find((m) => m.id === l) : null;
          if (mot) {
            const zm = cadd(mot.cz, mot.mz);
            const zp = cinv(csub(cinv(zbb), cinv(zm))); // bu motor olmadan bara Thevenin empedansı
            Zl = cpar(cadd(zp, cz.Z1), mot.mz);
          } else Zl = cadd(zbb, cz.Z1);
          if (Zc) Zlc = cadd(Zc.get(g, g), { R: cz.Z1.R, X: cz.Z1.X * (fcc / S.f) });
        }
        const z0b = B.Z0 || null;
        const Z0l = z0b ? cadd(z0b, cz.Z0) : null;
        const fc = faultCurrents({ Z1: Zl, Z0: Z0l, Un: net.Un, c, conv });
        const r = { ...res, ...fc, Z0: Z0l };
        if (!isTN(B.sys)) { r.Ik1 = null; r.ik1Reason = B.ik1Reason; }
        else if (r.Ik1 == null) r.ik1Reason = B.ik1Reason || t('sıfır bileşen yolu yok');
        if (load.phases !== 3) { r.Ik3 = null; r.Ik2 = null; }
        if (kase === 'max') {
          r.kappa = hasV ? kappaFor(Zl, Zlc) : 1;
          const i3 = fc.Ik3;
          r.ip = i3 == null ? null : hasV ? peakOf(i3 - fc.Ik3conv, r.kappa) + Math.SQRT2 * fc.Ik3conv : Math.SQRT2 * i3;
          r.Ib = i3 == null ? null : B.Ib != null && B.Ik3 ? i3 * (B.Ib / B.Ik3) : i3;
          r.Ith = i3 == null ? null : hasV ? ithOf(i3, r.kappa, S.Tk, { f: S.f }) : i3;
          if (load.phases !== 3) { r.ip = null; r.Ib = null; r.Ith = null; }
        }
        out[kase].loads.set(l, r);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- tüm modlar ve zarf
const MAXQ = ['Ik3', 'Ik2', 'Ik1', 'ip', 'Ib', 'Ith'];
const MINQ = ['Ik3', 'Ik2', 'Ik1'];
/**
 * Tüm etkin işletme modlarında kısa devre; bara ve devre başına zarf (en büyük akımlar en büyük, en küçük akımlar en küçük
 * değeriyle; belirleyici mod saklanır).
 * @param {object} M ağ modeli · @param {{modes?, settings?, topo?: Map}} o
 * @returns {{settings, modes, perMode: Map, buses: object[], circuits: object[], sources: object[], issues: object[], counts}}
 */
export function scAnalyze(M, { modes = null, settings = null, topo = null } = {}) {
  const S = normalizeSc(settings);
  const ms = modes || modesOf(M);
  const perMode = new Map();
  for (const m of ms) perMode.set(m.id, solveMode(M, m, S, { T: topo?.get(m.id) || null }));
  const pick = (where, kase, id, q) => (r) => r[kase][where].get(id)?.[q] ?? null;
  // Ik1min'i bir modda kaynak verisiyle bulunmuş kaynaklar (protection.js altUnproven): jeneratör, KGK ve depolama yalnız şebekesiz (ada) modda
  // sayılır; şebekeyle paralel modun akımı onların tek başına verdiği akım değildir
  // verisi eksik kaynak (sourceLack) başka kaynakla aynı adada olsa da sayılmaz
  const lack = new Map(M.sources.map((s) => [s, sourceLack(M.nodes.get(s), S)])), weak = (s) => ['gen', ...CONV].includes(M.nodes.get(s)?.srcKind);
  const coveredSources = (id) => {
    const ok = new Set();
    for (const r of perMode.values()) {
      const b = r.min.buses.get(id), sup = r.T.supply.get(id) || [];
      if (b?.Ik1 > 0 && !b.noSource && !b.mvOnly && !b.missing.length) for (const s of sup) if (!(M.nodes.get(s)?.rec && lack.get(s)?.length) && (!weak(s) || sup.every(weak))) ok.add(s.replace(/^SRC:/, ''));
    }
    return ok;
  };
  // sayılmayan kaynağın nedeni: 'data' (alanlar) | 'cable' (boyu / kesiti eksik kablolar) | 'off' (modu var, hesaba katılmıyor) | 'mode' (modu yok)
  const alone = (T, id, s) => { const sup = T.supply.get(id) || []; return sup.includes(s) && (!weak(s) || sup.every(weak)); };
  const uncoveredWhy = (id, ok) => new Map((M.net?.sources || []).filter((s) => !ok.has(s.id)).map((s) => {
    const k = `SRC:${s.id}`, on = [...perMode.values()].filter((r) => alone(r.T, id, k)), miss = [...new Set(on.flatMap((r) => r.min.buses.get(id)?.missing || []))];
    if (lack.get(k)?.length) return [s.id, { k: 'data', list: lack.get(k) }];
    if (miss.length) return [s.id, { k: 'cable', list: miss }];
    const off = on.length ? null : (M.net.modes || []).find((m) => m.active === false && alone(topology(M, m), id, k));
    return [s.id, on.length ? null : off ? { k: 'off', mode: off.name } : { k: 'mode' }];
  }));
  // verisi eksik olduğu için en büyük akıma hiç katılamayan ek kaynaklar: onların beslediği barada Ik3max yalnız alt sınırdır
  const noCurrent = (M.net?.sources || []).filter((s) => M.nodes.has(`SRC:${s.id}`) && !sourceModel(M.nodes.get(`SRC:${s.id}`), S, 'max').type).map((s) => ({ id: s.id, name: s.name || s.id, why: { k: 'data', list: lack.get(`SRC:${s.id}`) || [] } }));
  // kapalı olduğu mod hesaplanmayan kuplaj: aktarmada öteki uçtan gelen akım bilinmez, kuplajın iki yanındaki panolarda (tali panolarıyla) Ik3max yalnız alt sınırdır
  const chain = (id) => { const L = []; for (let k = id; k && !L.includes(k); k = [...M.branches.values()].find((b) => b.kind === 'feeder' && b.b === k)?.a) L.push(k); return L; };
  const locked = new Map(ms.map((m) => [m, perMode.get(m.id).T.issues.filter((i) => i.code === 'lockedChanged')]).filter((x) => x[1].length));
  const gaps = couplingGaps(M, ms, locked).map(({ b, k, list }) => {
    const A = chain(b.a), B = chain(b.b);
    return { ends: [...A.filter((x) => !B.includes(x)), ...B.filter((x) => !A.includes(x))], miss: { id: b.id, name: b.name || b.id, cpl: true, why: { k, list } } };
  });
  const env = (where, id) => {
    const o = {};
    // sonsuz kaynaklı (sonuç verilmeyen) bir mod varsa en büyük akım o moddadır: sonlu değer zarfa yazılmaz (null)
    const infMode = [...perMode.entries()].find(([, r]) => r.max[where].get(id)?.infinite)?.[0] ?? null;
    for (const q of MAXQ) {
      if (infMode != null) { o[q + 'max'] = null; o[q + 'maxMode'] = infMode; continue; }
      const e = envelope(perMode, pick(where, 'max', id, q), 'max'); o[q + 'max'] = e.value; o[q + 'maxMode'] = e.mode;
    }
    for (const q of MINQ) { const e = envelope(perMode, pick(where, 'min', id, q), 'min'); o[q + 'min'] = e.value; o[q + 'minMode'] = e.mode; }
    const dm = o.Ik3maxMode ?? o.Ik1maxMode, dn = o.Ik1minMode ?? o.Ik3minMode;
    o.atMax = dm != null ? perMode.get(dm).max[where].get(id) : null;
    o.atMin = dn != null ? perMode.get(dn).min[where].get(id) : null;
    o.energizedIn = [...perMode.entries()].filter(([, r]) => r.max[where].has(id)).map(([k]) => k);
    o.infinite = infMode != null;
    // boyu girilmemiş kablolar: akım yalnız üst sınırdır (en küçük akıma dayanan "uygun" verilemez)
    o.missing = [...new Set([...perMode.values()].flatMap((r) => r.max[where].get(id)?.missing || []))];
    // kaynak verisi (S"kQ) girilmemiş mod: akımlar kaynak empedansı olmadan bulunur, yalnız üst sınırdır
    o.noSource = [...perMode.values()].some((r) => r.max[where].get(id)?.noSource);
    o.mvOnly = [...perMode.values()].some((r) => r.max[where].get(id)?.mvOnly);
    if (where === 'buses') { o.srcOk = coveredSources(id); o.srcWhy = uncoveredWhy(id, o.srcOk); o.srcMiss = [...noCurrent.filter((s) => [...perMode.values()].some((r) => r.T.supply.get(id)?.includes(`SRC:${s.id}`))), ...gaps.filter((g) => chain(id).some((x) => g.ends.includes(x))).map((g) => g.miss)]; }
    return o;
  };
  const buses = [...M.nodes.values()].filter((n) => n.kind === 'bus').sort((a, b) => natural(a.name, b.name)).map((n) => ({ id: n.id, name: n.name, ...env('buses', n.id) }));
  const circuits = [...M.nodes.values()].filter((n) => n.kind === 'load').sort((a, b) => natural(a.name, b.name)).map((n) => {
    const br = (M.adj.get(n.id) || []).map((x) => M.branches.get(x)).find((b) => b.kind === 'circuit');
    const busRow = br ? buses.find((b) => b.id === br.a) : null;
    return { id: n.id, name: n.name, desc: n.desc, pano: n.pano, phases: n.phases, loadKind: n.loadKind, cable: br?.cable || {}, bus: br?.a || null, atBreaker: busRow ? { Ik3max: busRow.Ik3max, Ik2max: busRow.Ik2max, Ik1max: busRow.Ik1max, ipmax: busRow.ipmax, mode: busRow.Ik3maxMode, infinite: busRow.infinite, noSource: busRow.noSource, mvOnly: busRow.mvOnly, missing: busRow.missing } : null, ...env('loads', n.id) };
  });
  const sources = [];
  for (const s of M.sources) {
    const n = M.nodes.get(s);
    const mx = sourceModel(n, S, 'max'), mn = sourceModel(n, S, 'min');
    sources.push({ id: s, name: n.name, kind: n.srcKind, earthing: n.earthing, max: mx, min: mn });
  }
  const issues = [];
  const seen = new Set();
  for (const r of perMode.values()) for (const i of r.issues) { const k = i.code + '|' + i.text; if (seen.has(k)) continue; seen.add(k); issues.push(i); }
  for (const b of buses) if (b.energizedIn.length && b.Ik1min == null && b.atMin && isTN(b.atMin.sys) && !b.infinite) issues.push({ code: 'noIk1', severity: 'warn', text: t('{name}: faz-toprak (Ik1) hesaplanamadı — {v1}', { name: b.name, v1: b.atMin.ik1Reason || t('sıfır bileşen yolu yok') }), ids: [b.id], source: 'sc' });
  for (const { miss } of gaps) {
    const on = buses.filter((b) => b.srcMiss.includes(miss));
    if (on.length) issues.push({ code: 'couplingMode', severity: 'unchecked', text: t('En büyük kısa devre akımı yalnız alt sınır ({buses}): {why}', { buses: on.map((b) => b.name).join(', '), why: srcMissText([miss], t) }), ids: [miss.id], source: 'sc' });
  }
  const sev = { error: 0, warn: 1, unchecked: 2, info: 3 };
  issues.sort((a, b) => (sev[a.severity] ?? 9) - (sev[b.severity] ?? 9));
  const counts = issues.reduce((m, i) => { m[i.severity] = (m[i.severity] || 0) + 1; return m; }, { error: 0, warn: 0, info: 0 });
  return { settings: S, modes: ms, perMode, buses, circuits, sources, issues, counts };
}

/**
 * Pano cetveli için ağ zarfı (panel.js setPanelSc). Ağda proje trafosundan başka kaynak ya da kuplaj yoksa null: zincir hesabı yeterlidir.
 * Motor katkısı alınmaz; pano cetveli onu ayrıca üst sınırla bildirir (IkMotor).
 * @returns {Map<string, {Ik3max, ipmax, Ik1min, mode: string, modeMin: string (Ik1min'in modu), unk: boolean, srcOk: Set<string>, srcWhy: Map<string, object>, missing: string[] (en büyük akımın modunda boyu / kesiti eksik kablolar), srcMiss: object[] (akımı hesaplanamayan ek kaynaklar ve kapalı modu hesaplanmayan kuplajlar), conv: number|null, convIsl: number|null}>|null}
 */
export function panelNetSc(list, source, net, sc = null) {
  if (!net?.sources?.length && !net?.couplings?.length) return null;
  const R = scAnalyze(buildNetModel({ project: { list, source }, net }), { settings: { ...normalizeSc(sc), motors: 'off' } });
  const names = new Map(R.modes.map((m) => [m.id, m.name])); // Ik3max'ı belirleyen işletme modu
  // ek kaynakların hepsi akım sınırlı evirici ise (FV, batarya) katkıları bilinir: şebeke verisi eksikse panoya girilen Ik3'e eklenir. Yalnız panoyu
  // o modda besleyenler sayılır (barası silinmiş ya da şalteri açık kaynağın katkısı 0'dır); modların en büyüğü alınır. Şebekesiz (ada) modda
  // girilen Ik3 yoktur, akım yalnız eviricilerindir: convIsl
  const own = new Map(R.sources.filter((s) => net.sources?.some((q) => s.id === `SRC:${q.id}`)).map((s) => [s.id, s.max])), known = own.size && !net.couplings?.length && [...own.values()].every((s) => s.type === 'i');
  const convOf = (id) => {
    if (!known) return { conv: null, convIsl: null };
    let conv = 0, convIsl = 0;
    for (const { T } of R.perMode.values()) {
      const sup = T.energized.has(id) ? T.supply.get(id) || [] : [], I = sup.reduce((a, s) => a + (own.get(s)?.Ilim || 0), 0);
      if (sup.some((s) => !own.has(s))) conv = Math.max(conv, I); else convIsl = Math.max(convIsl, I);
    }
    return { conv, convIsl };
  };
  return new Map(R.buses.filter((b) => b.id.startsWith('P:')).map((b) => [b.id.slice(2), { Ik3max: b.Ik3max, ipmax: b.ipmax, Ik1min: b.Ik1min, mode: names.get(b.Ik3maxMode) || '', modeMin: names.get(b.Ik1minMode) || '', unk: !!(b.infinite || b.noSource || b.mvOnly), srcOk: b.srcOk, srcWhy: b.srcWhy, srcMiss: b.srcMiss, missing: b.atMax?.missing || [], ...convOf(b.id) }]));
}

// ---------------------------------------------------------------- CSV
const nf = (v, d = 3) => (v == null || v === '' || !isFinite(+v) ? '' : localeNum(+v, numLocale(getOutLang()), d, false));
const kA = (v) => nf(v == null ? null : v / 1000, 3);
const noSrc = (inf, v) => (inf && v == null ? tOut('kaynak verisi yok') : kA(v)); // S"kQ yok: en büyük akım hesaplanamaz
const SEV_TR = () => ({ error: tOut('Hata'), warn: tOut('Uyarı'), unchecked: tOut('Kontrol edilemedi'), info: tOut('Bilgi') });
/** Akım yalnız üst sınır mı: kaynak verisi ya da yoldaki kablonun boyu / kesiti yok (empedans olduğundan küçük alınmıştır) */
export const scUpper = (b) => !!(b && (b.noSource || b.mvOnly || b.missing?.length));
/** Üst sınırın nedeni (T: t ya da tOut); üst sınır değilse '' */
export const scUpperNote = (b, T = tOut) => [b?.noSource || b?.mvOnly ? T('üst sınır (kaynak verisi yok)') : '', b?.missing?.length ? T(N_('üst sınır (kablo uzunluğu / kesiti yok: {list})'), { list: b.missing.join(', ') }) : ''].filter(Boolean).join(' · ');
const lim = (b, s, sign = '≤') => (s && /\d$/.test(s) && scUpper(b) ? `${sign} ${s}` : s);
/** Kısa devre listesi (';' ayraçlı, UTF-8 BOM; akımlar kA, empedanslar mΩ) */
export function scCsv(M, R = scAnalyze(M)) {
  const S = R.settings;
  const mn = (id) => (id == null ? '' : R.modes.find((m) => m.id === id)?.name || id);
  const mohm = (z, k) => (z ? nf(z[k] * 1000, 3) : '');
  const rows = [[tOut('Kısa devre hesabı — IEC 60909-0:2016 (eşdeğer gerilim kaynağı yöntemi, Z-bus)')], []];
  rows.push([tOut('AYARLAR')], [tOut('Gerilim katsayısı'), tOut('AG +%{tol} tolerans: cmax {cmax}, cmin {cmin} ({clause})', { tol: S.tol, cmax: nf(S.tol === 6 ? 1.05 : 1.1, 2), cmin: nf(S.tol === 6 ? 0.95 : 0.9, 2), clause: SC_CLAUSE.c })],
    [tOut('İletken sıcaklığı'), tOut('en büyük akım 20 °C, en küçük akım {thetaE} °C (R = R20·[1 + 0,004·(θ − 20)])', { thetaE: thetaText(S, (v) => nf(v, 1)) })],
    [tOut('Darbe akımı (gözlü / çok kaynaklı)'), tOut('yöntem {method}{v1} ({ip})', { method: S.method, v1: S.method === 'C' ? ` (fc = ${S.f === 60 ? 24 : 20} Hz)` : ' (1,15·κ)', ip: SC_CLAUSE.ip })],
    ['Tk / tmin / f', `${nf(S.Tk, 3)} s / ${nf(S.tmin, 2)} s / ${S.f} Hz`], [tOut('Motor katkısı'), { auto: tOut('otomatik (ΣIrM > %1·I"k ise)'), on: tOut('her zaman'), off: tcOut('zaman', 'hiç') }[S.motors]],
    [tOut('Kablo X(0)/X(1)'), nf(S.x0ratio, 2)], [tOut('İşletme modları'), R.modes.map((m) => m.name).join(', ')], []);
  rows.push([tOut('KAYNAKLAR')], [tOut('Kimlik'), tOut('Ad'), tOut('Tür'), tcOut('topraklama', 'Sistem'), 'R1 max mΩ', 'X1 max mΩ', 'R0 mΩ', 'X0 mΩ', 'R1 min mΩ', 'X1 min mΩ', 'KT / KG', 'Ir A', tOut('Ik sınırı A'), tOut('Not')]);
  for (const s of R.sources) {
    const a = s.max, b = s.min;
    if (!a.type) { rows.push([s.id, s.name, sourceKindOut(s.kind), s.earthing, '', '', '', '', '', '', '', '', '', a.error]); continue; }
    rows.push([s.id, s.name, sourceKindOut(s.kind), s.earthing, mohm(a.Z1, 'R'), mohm(a.Z1, 'X'), mohm(a.Z0, 'R'), mohm(a.Z0, 'X'), mohm(b.Z1, 'R'), mohm(b.Z1, 'X'), nf(a.KT ?? a.KG, 4), nf(a.Ir, 1), a.type === 'i' ? nf(a.Ilim, 1) : '', a.note]);
  }
  rows.push([], [tOut('BARALAR (zarf: tüm etkin modlar)')], [tOut('Bara'), tcOut('topraklama', 'Sistem'), 'I"k3 max kA', 'ip kA', 'κ', 'Ib kA', 'Ith kA', 'I"k2 max kA', 'I"k1 max kA', 'I"k3 min kA', 'I"k2 min kA', 'I"k1 min kA', 'R1 mΩ', 'X1 mΩ', 'Zloop min mΩ', tOut('Belirleyici mod (max)'), tOut('Belirleyici mod (min)'), tOut('Not')]);
  for (const b of R.buses) {
    if (!b.energizedIn.length) { rows.push([b.name, '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', tOut('hiçbir modda enerjili değil')]); continue; }
    const a = b.atMax, n = b.atMin;
    rows.push([b.name, a?.sys || '', lim(b, noSrc(b.infinite, b.Ik3max)), lim(b, kA(b.ipmax)), nf(a?.kappa, 3), ...[b.Ibmax, b.Ithmax, b.Ik2max, b.Ik1max, b.Ik3min, b.Ik2min, b.Ik1min].map((v) => lim(b, kA(v))), mohm(a?.Z1, 'R'), mohm(a?.Z1, 'X'), lim(b, nf(n?.Zloop == null ? null : n.Zloop * 1000, 3), '≥'), mn(b.Ik3maxMode), mn(b.Ik1minMode ?? b.Ik3minMode), b.infinite ? `${tOut('kaynak verisi yok')} (${mn(b.Ik3maxMode)}) — ${tOut('kontrol edilemedi')}` : [scUpperNote(b), n?.ik1Reason || ''].filter(Boolean).join(' · ')]);
  }
  rows.push([], [tOut('DEVRELER (cihaz yeri: şalter = bara; uç = kablo sonu)')], [tOut('Devre'), tOut('Açıklama'), tOut('Pano'), tOut('Faz'), tOut('Kablo'), 'L m', 'S mm²', tOut('Şalterde I"k3 max kA'), tOut('Şalterde ip kA'), tOut('Şalterde I"k1 max kA'), tOut('Uçta I"k3 min kA'), tOut('Uçta I"k2 min kA'), tOut('Uçta I"k1 min kA'), tOut('Uçta Zloop mΩ'), tOut('Belirleyici mod (min)'), tOut('Not')]);
  for (const c of R.circuits) {
    if (!c.energizedIn.length) { rows.push([c.name, c.desc, c.pano, c.phases === 3 ? '3F' : '1F', lineLabel(c.cable), nf(c.cable.L, 1), c.cable.busway ? '' : nf(c.cable.S, 1), '', '', '', '', '', '', '', tOut('enerjisiz')]); continue; }
    rows.push([c.name, c.desc, c.pano, c.phases === 3 ? '3F' : '1F', lineLabel(c.cable), nf(c.cable.L, 1), c.cable.busway ? '' : nf(c.cable.S, 1), lim(c.atBreaker, noSrc(c.atBreaker?.infinite, c.atBreaker?.Ik3max)), lim(c.atBreaker, kA(c.atBreaker?.ipmax)), lim(c.atBreaker, kA(c.atBreaker?.Ik1max)), lim(c, kA(c.Ik3min)), lim(c, kA(c.Ik2min)), lim(c, kA(c.Ik1min)), lim(c, nf(c.atMin?.Zloop == null ? null : c.atMin.Zloop * 1000, 3), '≥'), mn(c.Ik1minMode ?? c.Ik3minMode), scUpperNote(c)]);
  }
  rows.push([], [tOut('MOD BAZINDA BARALAR')], [tOut('Mod'), tOut('Tür'), tOut('Bara'), 'I"k3 max kA', 'ip kA', 'I"k1 max kA', 'I"k3 min kA', 'I"k1 min kA', tOut('Kaynak katkıları (I"k3 max)')]);
  for (const m of R.modes) {
    const r = R.perMode.get(m.id);
    for (const b of R.buses) {
      const a = r.max.buses.get(b.id), n = r.min.buses.get(b.id);
      if (!a && !n) continue;
      const contrib = (a?.contrib || []).map((x) => `${x.id === 'motors' ? tOut('motorlar') : M.nodes.get(x.id)?.name || x.id}: ${kA(x.I)} kA`).join(', ');
      rows.push([m.name, modeKindOut(m.kind), b.name, lim(a, kA(a?.Ik3)), lim(a, kA(a?.ip)), lim(a, kA(a?.Ik1)), lim(n, kA(n?.Ik3)), lim(n, kA(n?.Ik1)), contrib]);
    }
  }
  rows.push([], [tOut('BULGULAR')], [tOut('Önem'), tOut('Kod'), tOut('Mod'), tOut('Açıklama')]);
  for (const i of R.issues) rows.push([SEV_TR()[i.severity] || i.severity, i.code, i.mode ? mn(i.mode) : '', toOut(i.text)]);
  rows.push([], [tOut('Not: c, κ, μ, q, m bağıntıları IEC 60909-0:2016; trafo Z(0)/Z(1), jeneratör X(0), evirici akım sınırı ve kablo X(0) değerleri tipik / kullanıcı verisidir. Sonuçlar mühendis denetimi gerektirir.')]);
  return '﻿' + rows.map((r) => csvRow(r, csvCellQ)).join('\r\n');
}
