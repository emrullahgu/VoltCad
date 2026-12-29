// Şema ağı (schemnet): pin düzeyinde bağlantı, sinyal ve potansiyel — saf mantık, DOM yok.
// Arayüz: src/ext/schemnet.js (POTANSIYEL, KLEMENS, KABLO, TELNUM) · Belge: docs/features/schemnet.md
// Klemens: src/terminals.js · Kablo: src/cables.js · Tel numarası: src/wirenum.js · Bulgular: src/schemrules.js
//
// Model (SIMARIS/EPLAN araştırması §3.1 E5, §4.3 "Katman 2"):
//   Düğümler: işlev sembolü uçları (src/devices.js işlevleri + src/symbols.js SCHEM_SYMBOLS uç meta verisi), tel köşeleri
//     (tel katmanlarındaki LINE / LWPOLYLINE / POLYLINE ya da _wire alanı taşıyan nesneler) ve potansiyel tanım noktaları
//     (POT öznitelikli INSERT; VC_POTANSIYEL sembolü).
//   Bağlantı noktası: aynı yerdeki (tolerans içinde) iki düğüm birleşir; tel ucu / sembol ucu başka bir telin parçası
//     üzerindeyse T bağlantısıdır. İki telin yalnız kesişmesi bağlantı DEĞİLDİR (bağlantı noktası çizilmeli: köşe paylaşımı).
//   Sinyal: teller ve doğrudan dokunan uçlarla oluşan eşpotansiyel küme (cihazdan geçmez). Aynı adlı kesinti noktaları
//     (src/crossref.js, KESINTI özniteliği) telin devamıdır: sinyali ve potansiyeli birleştirir.
//   Potansiyel: sinyaller + cihaz içi potansiyel aktarımı (klemens uçları, kontaklar ve butonlar — transfer ayarı kapalıysa
//     yalnız klemensler) + klemens köprüleri (KOPRU özniteliği, aynı klemens dizisinde aynı değer). Bobin, lamba ve motor
//     potansiyel aktarmaz (yüktür). Fikir: EPLAN potansiyel / sinyal ayrımı (araştırma belgesi E5); birleşim-bul yaklaşımı
//     src/netgraph.js ile aynıdır (QElectroTech / KiCad fikirleri; kod kopyalanmadı).
//   Ad (sürücü önceliği, KiCad fikri): potansiyel tanım noktası (POT) ve PE sembolü "güçlü" adlardır; kesinti noktası adı
//     "zayıf" addır (güçlü ad yoksa kullanılır). Bir potansiyelde iki farklı güçlü ad → kısa devre bulgusu.
//   Potansiyel türü: POTTUR özniteliği → ayarlardaki potansiyel listesi → addan çıkarım (L1/L2/L3 → L, N, PE, PEN,
//     24V / L+ → DC+, 0V / M / L- → DC−, diğerleri SIG).
// Tel verisi nesnenin kendisinde: e._wire = {no?, color?, cs?, cable?, core?} (.vcad'de olduğu gibi, DXF'te XDATA "wire").
import { insXY, ocsMatrix, ocsApply } from './ocs.js';
import { isCardPin } from './plc/marks.js';
import { collectFunctions, schemSymbol, insertMatrix, applyM, symbolSize } from './devices.js';
import { settingsOf as crefSettings, addressOf as crefAddress } from './crossref.js';
import { getTag } from './devtag.js';
import { cellRange, coordTol } from './gridrange.js';
import { sheetMeta, layoutRect, gridRect, gridCell, pageOfModelPoint, cellAddress, MODEL_SHEET, DEFAULT_GRID } from './projstruct.js';
import { natural } from './refdes.js';
import { t, tOut, N_, tc } from './i18n.js';

export const POT_TAG = 'POT';
export const POTTYPE_TAG = 'POTTUR';
export const BRIDGE_TAG = 'KOPRU';
export const POT_BLOCK = 'VC_POTANSIYEL';
export const POT_LAYER = 'E-KUMANDA';

/** Potansiyel türleri (IEC 60445 iletken tanıtımı ile uyumlu sınıflama; ad proje kabulüdür) */
export const POT_TYPES = {
  L: t('Faz (L1, L2, L3)'), N: t('Nötr (N)'), PE: t('Koruma iletkeni (PE)'), PEN: 'PEN', DCP: 'DC + (L+, 24V)', DCM: 'DC − (L−, 0V, M)', SIG: t('Sinyal / genel'),
};
export const POT_TYPE_KEYS = Object.keys(POT_TYPES);

/**
 * İletken renk kodları (IEC 60757 kısaltmaları) ve Türkçe adları. normColor Türkçe / İngilizce yazımları koda çevirir.
 */
const COLOR_NAMES = {
  BK: N_('siyah'), BN: N_('kahverengi'), RD: N_('kırmızı'), OG: N_('turuncu'), YE: N_('sarı'), GN: N_('yeşil'), BU: N_('mavi'), VT: N_('mor'), GY: N_('gri'),
  WH: N_('beyaz'), PK: N_('pembe'), GD: N_('altın'), TQ: N_('turkuaz'), SR: N_('gümüş'), GNYE: N_('yeşil-sarı'),
};
/** Kod → renk adı; ad belgenin çıktı dilinde (damar planı raporuna yazılır), her okumada çevrilir. */
export const COLORS = {};
for (const [k, v] of Object.entries(COLOR_NAMES)) Object.defineProperty(COLORS, k, { get: () => tOut(v), enumerable: true });
const COLOR_ALIAS = {
  SIYAH: 'BK', BLACK: 'BK', KAHVE: 'BN', KAHVERENGI: 'BN', BROWN: 'BN', KIRMIZI: 'RD', RED: 'RD', TURUNCU: 'OG', ORANGE: 'OG',
  SARI: 'YE', YELLOW: 'YE', YESIL: 'GN', GREEN: 'GN', MAVI: 'BU', BLUE: 'BU', ACIKMAVI: 'BU', MOR: 'VT', VIOLET: 'VT', GRI: 'GY',
  GREY: 'GY', GRAY: 'GY', BEYAZ: 'WH', WHITE: 'WH', PEMBE: 'PK', PINK: 'PK', TURKUAZ: 'TQ', GUMUS: 'SR',
  YESILSARI: 'GNYE', SARIYESIL: 'GNYE', GREENYELLOW: 'GNYE', GNYE: 'GNYE', GNYL: 'GNYE', YEGN: 'GNYE', GRYE: 'GNYE', PE: 'GNYE',
};
const fold = (s) => String(s ?? '').toLocaleUpperCase('tr').replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ğ/g, 'G').replace(/Ü/g, 'U').replace(/Ö/g, 'O').replace(/Ç/g, 'C');
/** Renk yazımı → kod ('Yeşil-sarı' → 'GNYE', 'mavi' → 'BU'); boş → ''; tanınmayan → büyük harfli metin */
export function normColor(s) {
  const t = fold(s).replace(/[\s\-_/+.]/g, '');
  if (!t) return '';
  if (COLORS[t]) return t;
  return COLOR_ALIAS[t] || fold(s).trim().slice(0, 12);
}

/** Addan potansiyel türü (bilinmiyorsa 'SIG'; ad boşsa '') */
export function inferPotType(name) {
  const full = fold(name).replace(/\s+/g, '');
  if (!full) return '';
  // pano kodlu bara adı (SEMAURET çok pano: "L1-MCC1", "PE-TP2") — tür kökten gelir
  const n = /^(L[123]|N|PE|PEN)-[\p{L}\p{N}]/u.exec(full)?.[1] || full;
  if (n === 'PE' || /^PE\d+$/.test(n)) return 'PE';
  if (n === 'PEN') return 'PEN';
  if (n === 'N' || /^N\d+$/.test(n)) return 'N';
  if (/^L[123]?$/.test(n) || /^[LP]\d+$/.test(n)) return 'L';
  if (n === 'L+' || n.startsWith('+') || /^\d+(,\d+)?V(DC)?\+$/.test(n)) return 'DCP';
  if (n === 'L-' || n === 'M' || n === '0V' || n.startsWith('-') || /V-$/.test(n)) return 'DCM';
  if (/^\d+(,\d+)?V(DC|=)?$/.test(n)) return +n.replace(',', '.').replace(/V.*/, '') === 0 ? 'DCM' : 'DCP';
  if (/^\d+(,\d+)?V(AC|~)$/.test(n)) return 'L';
  return 'SIG';
}
/** Ad karşılaştırma anahtarı */
export const potKey = (name) => String(name ?? '').trim().toLocaleUpperCase('tr');

// ---------------------------------------------------------------- ayarlar

export const DEFAULTS = Object.freeze({ wireLayers: Object.freeze(['E-KUMANDA', 'E-TEL', 'E-TEL-*', 'VC-TEL', 'VC-TEL-*']), tol: 0, transfer: true, potentials: Object.freeze([]) });
/** Ayarlar (doc.vcSchemnet) doğrulama; bilinmeyen alanlar atılır. wn: tel numarası seçenekleri (src/wirenum.js) aynen saklanır */
export function normalizeSettings(o) {
  const d = { wireLayers: [...DEFAULTS.wireLayers], tol: 0, transfer: true, potentials: [] };
  if (!o || typeof o !== 'object') return d;
  if (Array.isArray(o.wireLayers)) {
    const l = o.wireLayers.map((s) => String(s ?? '').trim().slice(0, 64)).filter(Boolean).slice(0, 40);
    if (l.length) d.wireLayers = l;
  }
  if (Number.isFinite(+o.tol) && +o.tol > 0) d.tol = Math.min(1e6, +o.tol);
  if (typeof o.transfer === 'boolean') d.transfer = o.transfer;
  if (Array.isArray(o.potentials)) {
    const seen = new Set();
    for (const p of o.potentials.slice(0, 200)) {
      const name = String(p?.name ?? '').trim().slice(0, 32);
      if (!name || seen.has(potKey(name))) continue;
      seen.add(potKey(name));
      const r = { name, type: POT_TYPES[p.type] ? p.type : inferPotType(name) || 'SIG' };
      const c = normColor(p.color);
      if (c) r.color = c;
      d.potentials.push(r);
    }
  }
  if (o.wn && typeof o.wn === 'object') d.wn = JSON.parse(JSON.stringify(o.wn));
  return d;
}
export function settingsDiffer(s) {
  const n = normalizeSettings(s);
  return n.tol > 0 || !n.transfer || n.potentials.length > 0 || !!n.wn || n.wireLayers.join('|') !== DEFAULTS.wireLayers.join('|');
}
export const settingsOf = (doc) => normalizeSettings(doc?.vcSchemnet);

/** Katman deseni eşleştirici ('E-TEL*'; büyük/küçük harf duyarsız) */
export function layerMatcher(list) {
  const res = (list || []).map((p) => new RegExp('^' + String(p).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i'));
  return (name) => res.some((r) => r.test(String(name ?? '')));
}

// ---------------------------------------------------------------- yardımcılar

class UnionFind {
  constructor() { this.p = []; }
  add() { this.p.push(this.p.length); return this.p.length - 1; }
  find(i) { while (this.p[i] !== i) { this.p[i] = this.p[this.p[i]]; i = this.p[i]; } return i; }
  union(a, b) { const x = this.find(a), y = this.find(b); if (x !== y) this.p[Math.max(x, y)] = Math.min(x, y); }
}
/** Tel uçlarının ve sembol yerlerinin en büyük mutlak koordinatı */
function spaceExtent(d, fns) {
  let m = 0;
  const put = ([x, y]) => { m = Math.max(m, Math.abs(x) || 0, Math.abs(y) || 0); };
  for (const f of fns) put(insXY(f.e));
  for (const id of d.order || []) { const e = d.items.get(id)?.e; if (e && (e.type === 'LINE' || e.vertices)) for (const p of wirePoints(e) || []) put(p); }
  return m;
}
/** Nokta ızgarası (tol yarıçapı) */
class PointGrid {
  constructor(tol) { this.tol = tol; this.q = tol > 0 ? tol : 1e-9; this.m = new Map(); }
  add(x, y, v) { const k = Math.round(x / this.q) + ',' + Math.round(y / this.q); let a = this.m.get(k); if (!a) this.m.set(k, (a = [])); a.push({ x, y, v }); }
  near(x, y) {
    const i0 = Math.round(x / this.q), j0 = Math.round(y / this.q), out = [];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      for (const o of this.m.get((i0 + a) + ',' + (j0 + b)) || []) if (Math.hypot(o.x - x, o.y - y) <= this.tol) out.push(o.v);
    }
    return out;
  }
}
/** Parça ızgarası: noktaya tol yakınındaki parçaların sahipleri (büyük parçalar ayrı listede) */
class SegGrid {
  constructor(cell) { this.c = cell > 0 ? cell : 1; this.m = new Map(); this.big = []; }
  add(a, b, v) {
    const i0 = Math.floor(Math.min(a[0], b[0]) / this.c), i1 = Math.floor(Math.max(a[0], b[0]) / this.c);
    const j0 = Math.floor(Math.min(a[1], b[1]) / this.c), j1 = Math.floor(Math.max(a[1], b[1]) / this.c);
    const s = { a, b, v };
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 256) { this.big.push(s); return; }
    for (const i of cellRange(i0, i1)) for (const j of cellRange(j0, j1)) { const k = i + ',' + j; let r = this.m.get(k); if (!r) this.m.set(k, (r = [])); r.push(s); }
  }
  near(x, y, tol) {
    const out = new Set();
    const test = (s) => { if (!out.has(s.v) && segDist(x, y, s.a, s.b) <= tol) out.add(s.v); };
    const i0 = Math.floor((x - tol) / this.c), i1 = Math.floor((x + tol) / this.c), j0 = Math.floor((y - tol) / this.c), j1 = Math.floor((y + tol) / this.c);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4096) { for (const a of this.m.values()) for (const s of a) test(s); }
    else for (const i of cellRange(i0, i1)) for (const j of cellRange(j0, j1)) for (const s of this.m.get(i + ',' + j) || []) test(s);
    for (const s of this.big) test(s);
    return out;
  }
}
/** Nokta – parça uzaklığı */
function segDist(x, y, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
  const u = L ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L)) : 0;
  return Math.hypot(a[0] + dx * u - x, a[1] + dy * u - y);
}
const finite = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);

/** Tel mi: tel katmanında (ya da _wire alanlı) LINE / LWPOLYLINE / POLYLINE; rapor, çapraz referans ve tel no nesneleri hariç */
export function isWire(e, match) {
  if (!e || !(e.type === 'LINE' || e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D' || e.type === 'POLYLINE')) return false; // POLYLINE2D: R12 DXF'ten açılan çoklu çizgi
  if (e._cref || e._wno != null || e._vcReport) return false;
  return !!e._wire || !!match?.(e.layer);
}
/** Tel köşeleri [[x, y], …] (kapalı çoklu çizgide ilk köşe sona eklenir; yaylar düz parça sayılır) */
export function wirePoints(e) {
  if (e.type === 'LINE') return finite(e.startPoint) && finite(e.endPoint) ? [[e.startPoint.x, e.startPoint.y], [e.endPoint.x, e.endPoint.y]] : null;
  if (!Array.isArray(e.vertices)) return null;
  const M = ocsMatrix(e), v = e.vertices.filter((p) => finite(p) && !(p.flag & 16)).map((p) => ocsApply(M, [p.x, p.y]));
  if ((e.flag & 1 || e.closed) && v.length > 2) v.push(v[0]);
  return v.length >= 2 ? v : null;
}
/** En uzun parçanın orta noktası ve yönü: {x, y, dx, dy, len} */
export function wireMid(pts) {
  let best = null;
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1], len = Math.hypot(dx, dy);
    if (!best || len > best.len) best = { x: (pts[i][0] + pts[i - 1][0]) / 2, y: (pts[i][1] + pts[i - 1][1]) / 2, dx, dy, len };
  }
  return best || { x: pts[0][0], y: pts[0][1], dx: 1, dy: 0, len: 0 };
}

/** Model + pafta alanları: [{doc, space, sheet, L, li}] */
export function schemSpaces(doc) {
  const out = doc ? [{ doc, space: 'model', sheet: 'Model', L: null, li: -1 }] : [];
  (doc?.layouts || []).forEach((L, i) => {
    const pd = typeof doc.paperDoc === 'function' ? doc.paperDoc(L) : L._doc;
    if (pd) out.push({ doc: pd, space: L.name, sheet: L.name, L, li: i });
  });
  return out;
}
/** Konum çözücü: (alan, x, y) → {page, cell, pt} (src/devices.js collectFunctions ile aynı kurallar) */
export function makeLocator(doc, data) {
  const layouts = doc?.layouts || [];
  const modelMeta = data?.sheets?.[MODEL_SHEET] || null;
  const pageOf = (L, i) => { const meta = sheetMeta(data, L.name, i); return { name: L.name, index: i, meta, no: meta.pageNo }; };
  return (sp, x, y) => {
    let page = null, pt = [x, y], rect = null;
    if (sp?.L) { page = pageOf(sp.L, sp.li); rect = gridRect(page.meta.grid, layoutRect(sp.L)); }
    else {
      const hit = pageOfModelPoint(layouts, x, y);
      if (hit) { page = pageOf(hit.layout, hit.index); pt = hit.paper; rect = gridRect(page.meta.grid, layoutRect(hit.layout)); }
      else if (modelMeta) { const meta = sheetMeta(data, MODEL_SHEET, 0); page = { name: MODEL_SHEET, index: -1, meta, no: meta.pageNo }; rect = meta.grid?.rect || null; }
    }
    const cell = page ? gridCell(page.meta.grid || DEFAULT_GRID, rect, pt[0], pt[1]) : null;
    return { page, cell, pt };
  };
}
/** Konum sırası: sayfa → sütun → y azalan → x artan */
export function locOrder(a, b) {
  const pg = (l) => (l?.page ? (l.page.index < 0 ? 1e6 : l.page.index) : 2e6);
  return pg(a) - pg(b) || (a?.cell?.col ?? 0) - (b?.cell?.col ?? 0) || (b?.pt?.[1] ?? 0) - (a?.pt?.[1] ?? 0) || (a?.pt?.[0] ?? 0) - (b?.pt?.[0] ?? 0);
}
/** Konumun adresi (çapraz referans deseni; sayfasızsa '') */
export function locAddress(loc, pattern = '/{S}.{C}') {
  return loc?.page && loc.cell ? cellAddress(loc.page.meta, loc.cell, pattern) : '';
}

/** İşlevin kısa etiketi: DT (yoksa "?") */
export const fnTag = (f) => (f?.dt && String(f.dt).trim()) || '?';
/** Potansiyel aktaran işlev türleri (uçlar arası); transfer=false iken yalnız klemens */
export const TRANSFER_KINDS = new Set(['terminal', 'power', 'no', 'nc', 'co', 'pbno', 'pbnc']);

/** İşlev ucunun adı: klemens → sembol uç adı (1/2); diğerleri BN özniteliğindeki sırayla, yoksa sembol varsayılanı */
export function pinName(f, sym, i) {
  if (f.def?.terminal) return sym.pins[i].n;
  return f.pins?.[i] || sym.pins[i].n;
}
/** Ucun başvuru metni: "-K1:A1"; klemens "-X1:3" (klemens no) */
export function pinRefText(f, name) {
  if (f.def?.terminal) return `${fnTag(f)}:${f.pins?.[0] || '?'}`;
  if (f.kind === 'interrupt') return `↯${f.name || '?'}`;
  if (f.kind === 'pe') return 'PE';
  return `${fnTag(f)}:${name}`;
}

// ---------------------------------------------------------------- ağ kurulumu

/**
 * Kontakların potansiyel aktarımı. Kontaklar kapalı sayılır; ancak aynı anda kapanmayan kontaklar (yıldız / üçgen, ileri / geri
 * yol verme) farklı fazları tek potansiyel yapmaz: her ara parça kendisine en yakın fazın potansiyelini alır. Faz ile N / PE / DC
 * arasında yalnız kontaklardan oluşan yol ve tanımlı iki fazı doğrudan bağlayan tek kontak kısa devre olarak birleşik kalır.
 */
function joinSwitched(pot, switched, nodes, st) {
  if (!switched.length) return;
  const declared = new Map(st.potentials.map((x) => [potKey(x.name), x.type]));
  const phase = new Map(); // parça kökü → {k: faz adı, strong}
  for (const n of nodes) {
    const name = n.t === 'def' ? n.name : n.t === 'pin' && n.fn.kind === 'interrupt' ? String(n.fn.name || '').trim() : '';
    if (!name) continue;
    const k = potKey(name), r = pot.find(n.idx), strong = n.t === 'def', cur = phase.get(r);
    if (((strong && n.type) || declared.get(k) || inferPotType(name)) !== 'L' || (cur && (cur.strong || !strong))) continue;
    phase.set(r, { k, strong });
  }
  const edges = switched.map(([a, b]) => [pot.find(a), pot.find(b)]).filter(([a, b]) => a !== b);
  const near = new Map(), label = new Map([...phase].sort((a, b) => a[0] - b[0]).map(([r, p]) => [r, p.k]));
  for (const [a, b] of edges) for (const [x, y] of [[a, b], [b, a]]) { if (!near.has(x)) near.set(x, []); near.get(x).push(y); }
  const queue = [...label.keys()];
  for (let i = 0; i < queue.length; i++) for (const y of near.get(queue[i]) || []) if (!label.has(y)) { label.set(y, label.get(queue[i])); queue.push(y); }
  for (const [a, b] of edges) if (label.get(a) === label.get(b) || (phase.get(a)?.strong && phase.get(b)?.strong)) pot.union(a, b);
}

/**
 * Şema ağını kurar.
 * @param {object} doc model belgesi (paftalar doc.layouts; yapı verisi doc.vcRefdes; ayarlar doc.vcSchemnet)
 * @param {{settings?, fns?, fnMap?}} opt fns: collectFunctions çıktısı (yeniden toplanmaz)
 * @returns {object} SN — {settings, fns, spaces, pins, wires, defs, signals, potentials, byWire, pinsOf(fn), signalOf(node),
 *   potentialOf(node), locate, pattern, noGeom}
 */
export function buildSchemNet(doc, opt = {}) {
  const st = opt.settings ? normalizeSettings(opt.settings) : settingsOf(doc);
  const data = doc?.vcRefdes || null;
  const cref = crefSettings(doc);
  const fns = opt.fns || collectFunctions(doc, data, { fnMap: opt.fnMap ?? cref.fnMap });
  const match = layerMatcher(st.wireLayers);
  const locate = makeLocator(doc, data);
  const spaces = schemSpaces(doc);
  const nodes = [];
  const sig = new UnionFind(), pot = new UnionFind();
  const addNode = (n) => { n.idx = nodes.length; nodes.push(n); sig.add(); pot.add(); return n; };
  const join = (a, b) => { sig.union(a, b); pot.union(a, b); };
  const pins = [], wires = [], defs = [], noGeom = [];
  const byFn = new Map();
  for (const sp of spaces) {
    const d = sp.doc;
    const spFns = fns.filter((f) => f.doc === d);
    const sizes = spFns.map((f) => symbolSize(f.e)).sort((a, b) => a - b);
    const tol = Math.max(st.tol > 0 ? st.tol : sizes.length ? 0.05 * sizes[sizes.length >> 1] : 0.5, coordTol(spaceExtent(d, spFns)));
    const pg = new PointGrid(tol);
    const ends = []; // uç gibi davranan düğümler (tel uçları, işlev uçları, tanım noktaları): T bağlantısı aranır
    for (const f of spFns) {
      const sym = schemSymbol(f.block) || schemSymbol(f.e.name);
      if (!sym?.pins?.length) { if (!Array.isArray(sym?.pins)) noGeom.push(f); continue; } // d3b/schemgen: ucu tanımca olmayan sembol (açtırma elemanı) denetlenmez
      const m = insertMatrix(f.e, d.blocks?.get?.(f.e.name)?.basePoint);
      const list = sym.pins.map((p, i) => {
        const [x, y] = applyM(m, p.x, p.y);
        const name = pinName(f, sym, i);
        const n = addNode({ t: 'pin', fn: f, i, name, ref: pinRefText(f, name), x, y, sp, wire: null });
        pg.add(x, y, n.idx); ends.push(n);
        return n;
      });
      byFn.set(f, list);
      pins.push(...list);
    }
    for (const id of d.order || []) {
      const e = d.items.get(id)?.e;
      if (!e) continue;
      if (e.type === 'INSERT' && getTag(e, POT_TAG) != null && String(getTag(e, POT_TAG)).trim() && !spFns.some((f) => f.id === id)) {
        const sym = schemSymbol(e.name);
        const bp = d.blocks?.get?.(e.name)?.basePoint;
        const [x, y] = sym?.pins?.length ? applyM(insertMatrix(e, bp), sym.pins[0].x, sym.pins[0].y) : insXY(e);
        const type = String(getTag(e, POTTYPE_TAG) ?? '').trim().toUpperCase();
        const pname = String(getTag(e, POT_TAG)).trim();
        const n = addNode({ t: 'def', e, id, uid: e.uid || null, sp, x, y, name: pname, ref: pname, type: POT_TYPES[type] ? type : '', wire: null });
        defs.push(n); pg.add(x, y, n.idx); ends.push(n);
        continue;
      }
      if (!isWire(e, match)) continue;
      const pts = wirePoints(e);
      if (!pts) continue;
      const w = { key: e.uid || `${sp.sheet}#${id}`, uid: e.uid || null, id, e, sp, doc: d, sheet: sp.sheet, pts, vi: [], data: e._wire && typeof e._wire === 'object' ? e._wire : null, endHit: [false, false], ends: [[], []] };
      pts.forEach(([x, y], k) => {
        const n = addNode({ t: 'v', w, k, x, y, sp, wire: w });
        w.vi.push(n.idx);
        pg.add(x, y, n.idx);
        if (k === 0 || k === pts.length - 1) ends.push(n);
      });
      for (let k = 1; k < w.vi.length; k++) join(w.vi[k - 1], w.vi[k]);
      wires.push(w);
    }
    // çakışan düğümler
    for (const n of nodes) {
      if (n.sp !== sp) continue;
      for (const j of pg.near(n.x, n.y)) {
        if (j === n.idx) continue;
        const o = nodes[j];
        if (n.wire && o.wire === n.wire) continue;
        join(n.idx, j);
        markEnd(n, o); markEnd(o, n);
      }
    }
    // T bağlantısı: uç düğümü başka telin parçası üzerinde
    const spWires = wires.filter((w) => w.sp === sp);
    let segLen = 0, segN = 0;
    for (const w of spWires) for (let k = 1; k < w.pts.length; k++) { segLen += Math.hypot(w.pts[k][0] - w.pts[k - 1][0], w.pts[k][1] - w.pts[k - 1][1]); segN++; }
    const sg = new SegGrid(Math.max(tol * 4, segN ? segLen / segN / 2 : 1));
    for (const w of spWires) for (let k = 1; k < w.pts.length; k++) sg.add(w.pts[k - 1], w.pts[k], w);
    for (const n of ends) {
      for (const w of sg.near(n.x, n.y, tol)) {
        if (w === n.wire) continue;
        join(n.idx, w.vi[0]);
        if (n.wire) n.wire.endHit[n.k === 0 ? 0 : 1] = true;
        if (n.t === 'pin' && !n.wire) n.onWire = true;
      }
    }
  }
  function markEnd(n, o) {
    if (!n.wire) return;
    const last = n.wire.pts.length - 1;
    if (n.k !== 0 && n.k !== last) return;
    const side = n.k === 0 ? 0 : 1;
    n.wire.endHit[side] = true;
    if (o.t === 'pin' || o.t === 'def') n.wire.ends[side].push(o);
  }
  // kesinti noktaları: aynı ad → aynı sinyal
  const intGroups = new Map();
  for (const n of pins) {
    if (n.fn.kind !== 'interrupt') continue;
    const k = potKey(n.fn.name);
    if (!k) continue;
    if (!intGroups.has(k)) intGroups.set(k, []);
    intGroups.get(k).push(n);
  }
  for (const list of intGroups.values()) for (let i = 1; i < list.length; i++) join(list[0].idx, list[i].idx);
  // potansiyel aktarımı (cihaz içi) ve klemens köprüleri
  const switched = []; // kontak uç çiftleri: klemens ve köprülerden sonra birleştirilir
  for (const [f, list] of byFn) {
    if (!TRANSFER_KINDS.has(f.kind) || (!st.transfer && !f.def.terminal)) continue;
    for (let i = 1; i < list.length; i++) { if (f.def.terminal) pot.union(list[0].idx, list[i].idx); else switched.push([list[0].idx, list[i].idx]); }
  }
  const bridges = new Map();
  for (const [f, list] of byFn) {
    if (!f.def.terminal) continue;
    const b = String(getTag(f.e, BRIDGE_TAG) ?? '').trim();
    if (!b) continue;
    const k = `${f.full || f.dt || ''}|${b.toLocaleUpperCase('tr')}`;
    if (!bridges.has(k)) bridges.set(k, []);
    bridges.get(k).push(list[0]);
  }
  for (const list of bridges.values()) for (let i = 1; i < list.length; i++) pot.union(list[0].idx, list[i].idx);
  joinSwitched(pot, switched, nodes, st);

  // ---- sinyaller
  const sigMap = new Map();
  const locOf = (n) => (n.loc ||= locate(n.sp, n.x, n.y));
  for (const n of nodes) {
    const r = sig.find(n.idx);
    let s = sigMap.get(r);
    if (!s) { s = { root: r, nodes: [], pins: [], wires: [], defs: [], potential: null, name: '', loc: null }; sigMap.set(r, s); }
    s.nodes.push(n);
    if (n.t === 'pin') s.pins.push(n);
    else if (n.t === 'def') s.defs.push(n);
    else if (!s.wires.includes(n.wire)) s.wires.push(n.wire);
  }
  for (const s of sigMap.values()) {
    const first = s.wires.length ? s.wires.map((w) => { const m = wireMid(w.pts); return locate(w.sp, m.x, m.y); }).sort(locOrder)[0] : s.nodes.map(locOf).sort(locOrder)[0];
    s.loc = first;
  }
  const signals = [...sigMap.values()].sort((a, b) => locOrder(a.loc, b.loc) || a.root - b.root);
  signals.forEach((s, i) => { s.key = `S${i + 1}`; s.index = i; });
  // ---- potansiyeller
  const potMap = new Map();
  for (const s of signals) {
    const r = pot.find(s.root);
    let p = potMap.get(r);
    if (!p) { p = { root: r, signals: [], defs: [], strong: [], weak: [], name: '', type: '', conflict: null }; potMap.set(r, p); }
    p.signals.push(s);
    s.potential = p;
  }
  const potByName = new Map(st.potentials.map((x) => [potKey(x.name), x]));
  for (const p of potMap.values()) {
    for (const s of p.signals) {
      for (const d of s.defs) { p.defs.push(d); p.strong.push({ name: d.name, type: d.type, src: d }); }
      for (const n of s.pins) {
        if (n.fn.kind === 'pe') p.strong.push({ name: 'PE', type: 'PE', src: n });
        else if (n.fn.kind === 'interrupt' && n.fn.name) p.weak.push({ name: n.fn.name.trim(), src: n });
      }
    }
    const names = [...new Map(p.strong.map((x) => [potKey(x.name), x.name])).values()];
    if (names.length > 1) p.conflict = names;
    const pick = p.strong[0] || p.weak[0] || null;
    p.name = pick ? pick.name : '';
    p.named = !!p.strong.length;
    const declared = p.strong.find((x) => potKey(x.name) === potKey(p.name) && x.type)?.type;
    p.type = declared || potByName.get(potKey(p.name))?.type || inferPotType(p.name);
    p.color = potByName.get(potKey(p.name))?.color || '';
    for (const s of p.signals) {
      const own = s.defs[0]?.name || (s.pins.some((n) => n.fn.kind === 'pe') ? 'PE' : '');
      s.name = own || p.name;
    }
  }
  const potentials = [...potMap.values()].sort((a, b) => locOrder(a.signals[0].loc, b.signals[0].loc) || a.root - b.root);
  potentials.forEach((p, i) => { p.key = `P${i + 1}`; p.index = i; });
  // ---- tel ve uç eşlemeleri
  const byWire = new Map();
  for (const w of wires) {
    const s = sigMap.get(sig.find(w.vi[0]));
    w.signal = s; w.potential = s.potential;
    const m = wireMid(w.pts);
    w.mid = m;
    w.loc = locate(w.sp, m.x, m.y);
    byWire.set(w.key, w);
  }
  const pattern = cref.pattern;
  return {
    settings: st, fns, spaces, nodes, pins, wires, defs, signals, potentials, byWire, noGeom, pattern, locate, intGroups,
    pinsOf: (f) => byFn.get(f) || [],
    signalOf: (n) => sigMap.get(sig.find(n.idx)) || null,
    potentialOf: (n) => sigMap.get(sig.find(n.idx))?.potential || null,
    address: (loc) => locAddress(loc, pattern),
    fnAddress: (f) => crefAddress(f, null, cref),
  };
}

/** Sinyaldeki öteki uçların başvuruları (kendisi ve aynı işlev hariç; sıralı, tekil) */
export function otherRefs(sn, node) {
  const s = sn.signalOf(node);
  if (!s) return [];
  return [...new Set(s.pins.filter((n) => n.fn !== node.fn).map((n) => n.ref))].sort(natural);
}
/** Listelerde kaynak → hedef yönü çizim yönüne bağlı değildir: yukarıdan aşağı, eşitse soldan sağa. Tel buna göre ters mi çizilmiş */
export function wireFlipped(w) {
  const p0 = w.pts[0], p1 = w.pts[w.pts.length - 1];
  return p1[1] > p0[1] + 1e-9 || (Math.abs(p1[1] - p0[1]) <= 1e-9 && p1[0] < p0[0]);
}
/** Telin uç başvuruları: [baş, son] — doğrudan dokunan uçlar; yoksa sinyaldeki öteki uçlar ('…' ile) */
export function wireEnds(sn, w) {
  const direct = w.ends.map((list) => [...new Set(list.map((n) => n.ref))].sort(natural));
  return direct.map((refs, side) => {
    if (refs.length) return refs.join(', ');
    // T bağlantısıyla ya da başka tel üzerinden bağlanan uç: sinyaldeki öteki uçlar (karşı uçtakiler hariç)
    const s = w.signal;
    if (!s) return '';
    const other = new Set(direct[1 - side]);
    const rest = [...new Set([...s.pins, ...s.defs].map((n) => n.ref).filter((r) => r && !other.has(r)))].sort(natural);
    return rest.length ? `… ${rest.join(', ')}` : '';
  });
}

// ---------------------------------------------------------------- denetim

export const CLAUSE = t('IEC 61082-1 (bağlantı gösterimi), IEC 81346-1; renkler IEC 60445 Madde 6.2 ve IEC 60204-1 Madde 13.2');
export const CODES = {
  OPENPIN: { code: 'SCHEM.ACIKUC', severity: 'warning', title: t('İşlev ucu hiçbir yere bağlı değil'), fix: t('Uca bir tel çizin (tel katmanında, ucu sembol ucuna değecek biçimde) ya da sembolü kaldırın') },
  OPENEND: { code: 'SCHEM.TELUCU', severity: 'warning', title: t('Tel ucu boşta (sembol ucuna, başka tele ya da tanım noktasına değmiyor)'), fix: t('Tel ucunu bir sembol ucuna / tel köşesine taşıyın; kesişen teller bağlantı sayılmaz') },
  SHORT: { code: 'SCHEM.KISADEVRE', severity: 'error', title: t('Farklı potansiyeller birbirine bağlı (kısa devre)'), fix: t('Bağlantıyı, köprüyü ya da potansiyel tanımını düzeltin'), fixCmd: 'POTANSIYEL' },
  BYPASS: { code: 'SCHEM.KOPRULU', severity: 'warning', title: t('Potansiyel aktarmayan cihazın uçları aynı tele bağlı (bobin / lamba kısa devre)'), fix: t('Telleri ayırın') },
  SHORTED: { code: 'SCHEM.KONTAKKOPRU', severity: 'warning', title: t('Kontak / buton / klemens uçları aynı tele bağlı (cihaz köprülenmiş; tel bölünmemiş)'), fix: t('Teli cihazın iki ucu arasında bölün (BREAK / KOPAR) ya da sembolü telden ayırın') },
  PECOLOR: { code: 'SCHEM.PERENK', severity: 'error', title: t('Yeşil-sarı renk kuralı: PE yalnız yeşil-sarı, yeşil-sarı yalnız PE'), fix: t('Tel rengini ya da potansiyeli düzeltin (TELOZELLIK)'), fixCmd: 'TELOZELLIK', clause: t('IEC 60445 Madde 6.2 (koruma iletkeni yeşil-sarı); IEC 60204-1 Madde 13.2.2') },
  NCOLOR: { code: 'SCHEM.NRENK', severity: 'warning', title: t('Nötr iletkeni mavi değil'), fix: t('N potansiyelindeki telin rengini mavi (BU) yapın'), fixCmd: 'TELOZELLIK', clause: t('IEC 60445 Madde 6.2 (nötr mavi); IEC 60204-1 Madde 13.2.3') },
  SAMENAME: { code: 'SCHEM.AYNIAD', severity: 'info', title: t('Aynı adlı potansiyel birbirine bağlı olmayan parçalarda'), fix: t('Parçaları kesinti noktasıyla birleştirin ya da adları ayırın') },
  NOGEOM: { code: 'SCHEM.UCGEOMETRI', severity: 'unchecked', title: t('İşlev sembolünün uç geometrisi bilinmiyor (bağlantısı kontrol edilemedi)'), fix: t('VoltCAD şema sembolü kullanın (Semboller → Şema)') },
};
const ref = (fnOrNode) => {
  if (fnOrNode?.t === 'pin') return { sheet: fnOrNode.fn.sheet, id: fnOrNode.fn.id, uid: fnOrNode.fn.uid || null };
  if (fnOrNode?.t === 'def') return { sheet: fnOrNode.sp.sheet, id: fnOrNode.id, uid: fnOrNode.uid || null };
  if (fnOrNode?.pts) return { sheet: fnOrNode.sheet, id: fnOrNode.id, uid: fnOrNode.uid || null };
  return { sheet: fnOrNode.sheet, id: fnOrNode.id, uid: fnOrNode.uid || null };
};
export const findingRefs = (list) => { const ents = list.map(ref); return { ents, uids: ents.map((r) => r.uid).filter(Boolean) }; };
const where = (sn, loc, sheet) => { const a = sn.address(loc); return a ? `${a}` : sheet; };

/** Şema ağı bulguları (src/rules.js makeFinding biçimine uygun ham bulgular) */
export function netFindings(sn) {
  const out = [];
  const F = (C, list, message, key = '') => out.push({ code: C.code, severity: C.severity, message, fix: C.fix, fixCmd: C.fixCmd || null, clause: C.clause || CLAUSE, refs: findingRefs(list), ...(key ? { key } : {}) });
  // açık uçlar
  for (const n of sn.pins) {
    const s = sn.signalOf(n);
    if (s.wires.length || s.pins.length > 1 || s.defs.length || n.onWire || isCardPin(n.fn.e)) continue; // kart ucu: üst uç kart içidir, yedek kanal boştur
    const sev = n.fn.def.terminal || n.fn.kind === 'co' ? 'info' : CODES.OPENPIN.severity;
    out.push({ code: CODES.OPENPIN.code, severity: sev, message: t('{ref} ({where}): uç bağlı değil', { ref: n.ref, where: where(sn, n.fn, n.fn.sheet) || n.fn.sheet }), fix: CODES.OPENPIN.fix, clause: CLAUSE, refs: findingRefs([n]), key: `${n.i}` });
  }
  // boşta tel uçları
  for (const w of sn.wires) {
    w.endHit.forEach((hit, side) => {
      if (hit || w.e._plcpg) return; // PLC sayfası donatısı: bara hattı ve verici / eyleyici kutusunda biten kanal teli
      const p = side ? w.pts[w.pts.length - 1] : w.pts[0];
      F(CODES.OPENEND, [w], (side ? t('Tel {no} ({where}): son ucu boşta', { no: w.data?.no ? `${w.data.no} ` : '', where: where(sn, sn.locate(w.sp, p[0], p[1]), w.sheet) }) : t('Tel {no} ({where}): baş ucu boşta', { no: w.data?.no ? `${w.data.no} ` : '', where: where(sn, sn.locate(w.sp, p[0], p[1]), w.sheet) })), `${side}`);
    });
  }
  // kısa devre
  for (const p of sn.potentials) {
    if (!p.conflict) continue;
    const srcs = p.strong.map((x) => x.src);
    F(CODES.SHORT, srcs, t('Potansiyeller birbirine bağlı: {pots} ({sources})', { pots: p.conflict.join(' ↔ '), sources: srcs.map((x) => `${x.t === 'def' ? tc('şema', 'tanım') : x.ref} ${where(sn, x.t === 'pin' ? x.fn : sn.locate(x.sp, x.x, x.y), x.sp.sheet)}`).join('; ') }), p.conflict.map(potKey).sort().join('|'));
  }
  // cihaz uçları aynı sinyalde: potansiyel aktarmayan (bobin / lamba kısa devre) ya da aktaran (kontak / klemens köprülenmiş;
  // ör. bölünmemiş telin üzerine bırakılan kontak — iki taraf tek sinyal olur ve aynı tel numarasını alır)
  for (const f of sn.fns) {
    if (f.def.nodevice) continue;
    const C = TRANSFER_KINDS.has(f.kind) ? CODES.SHORTED : CODES.BYPASS;
    const list = sn.pinsOf(f);
    const seen = new Map();
    for (const n of list) {
      const s = sn.signalOf(n);
      if (seen.has(s)) F(C, [n], t('{ref} ({where}): {a} ve {b} uçları aynı tele bağlı', { ref: f.def.terminal ? pinRefText(f, '') : fnTag(f), where: where(sn, f, f.sheet), a: seen.get(s).name, b: n.name }), `${seen.get(s).i}-${n.i}`);
      else seen.set(s, n);
    }
  }
  // renk kuralları (tel verisi)
  for (const w of sn.wires) {
    const c = normColor(w.data?.color);
    if (!c) continue;
    const ty = w.potential?.type || '';
    const pn = w.potential?.name || t('(adsız)');
    if (ty === 'PE' && c !== 'GNYE') F(CODES.PECOLOR, [w], t('Tel {no} ({where}): PE potansiyelinde renk {color} — yeşil-sarı olmalı', { no: w.data?.no || '', where: where(sn, w.loc, w.sheet), color: c }), 'pe');
    else if (c === 'GNYE' && ty !== 'PE' && ty !== 'PEN') F(CODES.PECOLOR, [w], (ty ? t('Tel {no} ({where}): yeşil-sarı tel {pot} potansiyelinde', { no: w.data?.no || '', where: where(sn, w.loc, w.sheet), pot: pn }) : t('Tel {no} ({where}): yeşil-sarı tel {pot} potansiyelinde (potansiyel PE olarak tanımlı değil)', { no: w.data?.no || '', where: where(sn, w.loc, w.sheet), pot: pn })), 'gnye');
    else if (ty === 'N' && c !== 'BU') F(CODES.NCOLOR, [w], t('Tel {no} ({where}): N potansiyelinde renk {color} — mavi önerilir', { no: w.data?.no || '', where: where(sn, w.loc, w.sheet), color: c }));
  }
  // aynı adlı, bağlı olmayan potansiyeller (PE / PEN hariç: her PE sembolü ayrı tanımdır)
  const byName = new Map();
  for (const p of sn.potentials) {
    if (!p.named || p.conflict || p.type === 'PE' || p.type === 'PEN') continue;
    const k = potKey(p.name);
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(p);
  }
  for (const [k, list] of byName) if (list.length > 1) F(CODES.SAMENAME, list.flatMap((p) => p.defs), t('"{name}" potansiyeli {n} ayrı parçada (birbirine bağlı değil)', { name: list[0].name, n: list.length }), k);
  for (const f of sn.noGeom) F(CODES.NOGEOM, [{ t: 'pin', fn: f }], t('{tag} {block} ({sheet}): uç geometrisi yok', { tag: fnTag(f), block: f.block, sheet: f.sheet }));
  return out;
}

/** Potansiyel özeti (diyalog / rapor): [{key, name, type, signals, pins, wires, conflict}] */
export function potentialRows(sn) {
  return sn.potentials.map((p) => ({
    key: p.key, name: p.name, type: p.type, typeLabel: POT_TYPES[p.type] || '', named: p.named, signals: p.signals.length,
    pins: p.signals.reduce((s, x) => s + x.pins.length, 0), wires: p.signals.reduce((s, x) => s + x.wires.length, 0),
    conflict: p.conflict ? p.conflict.join(' ↔ ') : '', address: sn.address(p.signals[0]?.loc),
  }));
}

// ---------------------------------------------------------------- potansiyel tanım noktası

/** Potansiyel tanım noktası bloğu (yoksa oluşturur): bayrak + uç (0, 0) */
export function ensurePotBlock(doc) {
  if (!doc?.blocks) return null;
  if (doc.blocks.has(POT_BLOCK)) return doc.blocks.get(POT_BLOCK);
  const P = { layer: '0', colorIndex: 0 };
  const L = (a, b, c, d) => ({ type: 'LINE', ...P, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 } });
  const blk = { name: POT_BLOCK, basePoint: { x: 0, y: 0, z: 0 }, entities: [L(0, 0, 0, 0.3), L(0, 0.3, 0.22, 0.42), L(0.22, 0.42, 0, 0.54), L(0, 0.54, 0, 0.3)] };
  doc.blocks.set(POT_BLOCK, blk);
  return blk;
}
/**
 * Potansiyel tanım noktası nesnesi (INSERT; POT / POTTUR öznitelikleri). setAttr: src/devices.js (döngüsel içe aktarma
 * olmasın diye çağıran verir).
 */
export function potDefEntity(x, y, name, type, size, setAttr, layer = POT_LAYER) {
  const e = { type: 'INSERT', layer, colorIndex: 256, name: POT_BLOCK, insertionPoint: { x, y, z: 0 }, xScale: size, yScale: size, rotation: 0, attribs: [] };
  setAttr(e, POT_TAG, String(name).trim(), { local: [0.3, 0.42], halign: 0, valign: 2, height: 0.2 });
  if (type) setAttr(e, POTTYPE_TAG, type, { hidden: true });
  return e;
}
