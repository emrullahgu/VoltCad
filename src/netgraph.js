// Elektrik bağlantı grafiği (netgraph) — saf mantık, DOM yok. Arayüz: src/ext/impact.js · Belge: docs/features/netgraph.md
//
// Tek bir bağlantı modeli: kaynak (şebeke) → trafo → pano ana şalteri → pano barası → çıkış şalteri (devre / tali pano
// beslemesi) → devre (linye) → yük sembolleri ve güzergâhlar. Model çizimden (PANO / DEVRE / GUC öznitelikli semboller,
// E-LINYE güzergâhları, pano ve trafo sembolleri) ve pano projesinden (src/panel.js: list[], source) her çağrıda yeniden
// türetilir; saklanmaz (eşpotansiyel türetilir — QElectroTech dersi). Çizim nesnesi düğümleri kalıcı UID ile anahtarlanır
// (src/uid.js), proje düğümleri pano adı / devre numarasıyla.
//
// Algoritmalar (yeniden yazıldı, kod kopyalanmadı):
//  - Eşpotansiyel (net) bulma: QElectroTech sources/qetgraphicsitem/conductor.cpp `relatedPotentialConductors` /
//    `setPropertyToPotential` (GPL-2.0-or-later) — uç → iletken → uç dolaşımı; burada birleşim-bul (union-find) ile
//    güzergâh uçları / köşeleri ve sembol ekleme noktaları birleştirilir, devre bilgisi tüm nete yayılır.
//  - Sürücü önceliği ve çakışma: KiCad eeschema/connection_graph.cpp `resolveAllDrivers` / `GetDriverPriority`
//    (GPL-2.0-or-later) — net adı en yüksek öncelikli sürücüden gelir; eşit öncelikte iki farklı sürücü çakışmadır.
//    VoltCAD öncelikleri: kaynak 4 > trafo 3 > pano barası 2 > devre 1.
//  - Enerjisiz baralar: pandapower pandapower/topology/graph_searches.py `unsupplied_buses` ve create_graph.py
//    (açık anahtar kenarı keser; BSD-3-Clause, © pandapower geliştiricileri) — kaynaktan açık şalterleri geçmeden
//    erişilemeyen her düğüm enerjisizdir; `elements_on_path` karşılığı upstreamPath.
import { insXY, ocsMatrix, ocsApply } from './ocs.js';
import { symbolInfo, isLoadSymbol, getAttr, typeKey, parsePowerW, circuitKey, labelKey, isRoutePoly, routeVerts, LINYE_LAYER } from './electrical.js';
import { validUid } from './uid.js';
import { isMccbRow, isMccbMain } from './selectivity.js';
import { t, tOut, N_, numLocale, localeNum, getOutLang } from './i18n.js';
import { cellRange, coordTol } from './gridrange.js';
import { rowKey } from './loadwords.js';
import { csvRow, csvCellQ } from './csvout.js';
import { lineLabel } from './cabletext.js';
import { curveShown, mainCurveShown } from './readmark.js';

// Düğüm adı: label arayüz dilinde (t); labelSrc [Türkçe kaynak, parametreler] çıktıya (CSV) yazarken
// nodeLabel(G, key, tOut) ile belge çıktı dilinde yeniden çevrilir.
const lab = (msg, params) => ({ label: t(msg, params), labelSrc: [msg, params] });

/** Sürücü öncelikleri (KiCad GetDriverPriority karşılığı) */
export const PRIORITY = { source: 4, transformer: 3, panel: 2, circuit: 1 };
export const SRC = 'SRC';
export const TR = 'TR';
const COLL = new Intl.Collator('tr', { numeric: true });
const natural = (a, b) => COLL.compare(String(a), String(b));
const nf = (v, d = 2) => (v == null || v === '' || !isFinite(+v) ? '' : localeNum(+v, numLocale(), d));
const nfOut = (v, d = 2) => (v == null || v === '' || !isFinite(+v) ? '' : localeNum(+v, numLocale(getOutLang()), d, false));
const symCount = (e) => Math.max(1, e.columnCount || 1) * Math.max(1, e.rowCount || 1);
const gucW = (e) => parsePowerW(getAttr(e, 'GUC')) || 0;

// ---------------------------------------------------------------- pano topolojisi
/**
 * Pano projesinin besleme ağacı (panel.js computeProject / riserEntities ile aynı kurallar):
 *  - byName: ad → pano (aynı ad iki kez varsa sonraki geçerlidir, computeProject ile aynı)
 *  - kids(pn): pn.parent === ad olan panolar (liste sırası; pano kendi çocuğu sayılmaz)
 *  - parentOf(pn): `pn.parent && byName.get(pn.parent)`
 *  - roots: üst panosu olmayan ya da projede bulunmayan panolar
 *  - cycles: besleme döngüleri (A → B → A, kendi kendini besleyen pano)
 *  - reachable: köklerden erişilen panolar; order: üstten alta sıra (yalnız erişilenler)
 */
export function panelTopology(list = []) {
  const byName = new Map(), names = new Set(), duplicates = [];
  for (const p of list) {
    if (!p) continue;
    if (byName.has(p.name) && !duplicates.includes(p.name)) duplicates.push(p.name);
    byName.set(p.name, p); names.add(p.name);
  }
  const childMap = new Map();
  for (const c of list) { if (!c) continue; const k = c.parent; if (!childMap.has(k)) childMap.set(k, []); childMap.get(k).push(c); }
  const kids = (pn) => (childMap.get(pn.name) || []).filter((c) => c !== pn);
  const parentOf = (pn) => pn.parent && byName.get(pn.parent);
  const roots = list.filter((p) => p && (!p.parent || !names.has(p.parent)));
  const missingParent = list.filter((p) => p && p.parent && !names.has(p.parent));
  // döngüler: üst zinciri izlenir (1 = yolda, 2 = bitti)
  const state = new Map(), cycles = [], inCycle = new Set();
  for (const p of byName.values()) {
    const path = [];
    let cur = p;
    while (cur && !state.has(cur.name)) { state.set(cur.name, 1); path.push(cur.name); cur = cur.parent ? byName.get(cur.parent) : null; }
    if (cur && state.get(cur.name) === 1) { const cyc = path.slice(path.indexOf(cur.name)); cycles.push(cyc); for (const n of cyc) inCycle.add(n); }
    for (const n of path) state.set(n, 2);
  }
  const reachable = new Set(), order = [];
  const queue = roots.filter((p) => byName.get(p.name) === p);
  while (queue.length) {
    const p = queue.shift();
    if (reachable.has(p.name)) continue;
    reachable.add(p.name); order.push(p);
    for (const c of kids(p)) if (byName.get(c.name) === c && !reachable.has(c.name)) queue.push(c);
  }
  return { list, byName, names, duplicates, kids, parentOf, roots, missingParent, cycles, inCycle, reachable, order };
}

// ---------------------------------------------------------------- yardımcılar
/** 'PANO/DEVRE' anahtarını ayırır; pano adında '/' olabilir: bilinen pano adlarından en uzun eşleşen seçilir ("D1" ile "D1/2") */
export function splitCircuitKey(key, names = null) {
  const s = String(key ?? '');
  if (names) for (let i = s.lastIndexOf('/'); i > 0; i = s.lastIndexOf('/', i - 1)) { const p = s.slice(0, i); if (names.has(p) && i < s.length - 1) return { pano: p, devre: s.slice(i + 1) }; }
  const i = s.lastIndexOf('/');
  return i > 0 && i < s.length - 1 ? { pano: s.slice(0, i), devre: s.slice(i + 1) } : null;
}

class UnionFind {
  constructor(n) { this.p = Array.from({ length: n }, (_, i) => i); }
  find(i) { while (this.p[i] !== i) { this.p[i] = this.p[this.p[i]]; i = this.p[i]; } return i; }
  union(a, b) { const x = this.find(a), y = this.find(b); if (x !== y) this.p[Math.max(x, y)] = Math.min(x, y); }
}

/** Nokta ızgarası: tol yarıçapında yakın noktalar */
class PointGrid {
  constructor(tol) { this.tol = tol; this.q = tol > 0 ? tol : 1e-9; this.m = new Map(); }
  key(i, j) { return i + ',' + j; }
  add(x, y, v) { const k = this.key(Math.round(x / this.q), Math.round(y / this.q)); let a = this.m.get(k); if (!a) this.m.set(k, (a = [])); a.push({ x, y, v }); }
  near(x, y) {
    const i0 = Math.round(x / this.q), j0 = Math.round(y / this.q), out = [];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      for (const o of this.m.get(this.key(i0 + a, j0 + b)) || []) if (Math.hypot(o.x - x, o.y - y) <= this.tol) out.push(o.v);
    }
    return out;
  }
}

/** Parça ızgarası (T bağlantısı: güzergâh ucu başka güzergâhın parçası üzerinde) */
class SegGrid {
  constructor(cell) { this.c = cell > 0 ? cell : 1; this.m = new Map(); this.big = []; }
  add(a, b, v) {
    const i0 = Math.floor(Math.min(a[0], b[0]) / this.c), i1 = Math.floor(Math.max(a[0], b[0]) / this.c);
    const j0 = Math.floor(Math.min(a[1], b[1]) / this.c), j1 = Math.floor(Math.max(a[1], b[1]) / this.c);
    const s = { a, b, v };
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 256) { this.big.push(s); return; }
    for (const i of cellRange(i0, i1)) for (const j of cellRange(j0, j1)) { const k = i + ',' + j; let r = this.m.get(k); if (!r) this.m.set(k, (r = [])); r.push(s); }
  }
  /** tol içindeki parçaların sahipleri → en küçük uzaklık */
  nearDist(x, y, tol) {
    const out = new Map();
    const test = (s) => {
      const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], L = dx * dx + dy * dy;
      const u = L ? Math.max(0, Math.min(1, ((x - s.a[0]) * dx + (y - s.a[1]) * dy) / L)) : 0;
      const d = Math.hypot(s.a[0] + dx * u - x, s.a[1] + dy * u - y);
      if (d <= tol && !(out.get(s.v) <= d)) out.set(s.v, d);
    };
    const n = Math.ceil(tol / this.c);
    if (n > 64) { for (const a of this.m.values()) for (const s of a) test(s); }
    else {
      const i0 = Math.floor((x - tol) / this.c), i1 = Math.floor((x + tol) / this.c), j0 = Math.floor((y - tol) / this.c), j1 = Math.floor((y + tol) / this.c);
      for (const i of cellRange(i0, i1)) for (const j of cellRange(j0, j1)) for (const s of this.m.get(i + ',' + j) || []) test(s);
    }
    for (const s of this.big) test(s);
    return out;
  }
  near(x, y, tol) { return [...this.nearDist(x, y, tol).keys()]; }
}

/** Belgenin model + pafta nesneleri: {e, id, sheet} (açılmış paftada pafta belgesinin kimlikleri) */
export function sheetEntities(doc) {
  const out = [];
  for (const id of doc?.order || []) { const e = doc.items.get(id)?.e; if (e) out.push({ e, id, sheet: 'Model' }); }
  for (const L of doc?.layouts || []) {
    if (L._doc) { for (const id of L._doc.order) { const e = L._doc.items.get(id)?.e; if (e) out.push({ e, id, sheet: L.name }); } }
    else (L.entities || []).forEach((e, i) => { if (e) out.push({ e, id: null, idx: i, sheet: L.name }); });
  }
  return out;
}

const routePts = (e) => {
  if (e.type === 'LINE' && e.startPoint && e.endPoint) return [[e.startPoint.x, e.startPoint.y], [e.endPoint.x, e.endPoint.y]];
  if ((isRoutePoly(e) || e.type === 'POLYLINE') && Array.isArray(e.vertices)) {
    const M = ocsMatrix(e), v = routeVerts(e).filter((p) => p && isFinite(p.x) && isFinite(p.y)).map((p) => ocsApply(M, [p.x, p.y]));
    if ((e.flag & 1 || e.closed) && v.length > 2) v.push(v[0]);
    return v;
  }
  return null;
};
const isRoute = (e) => (isRoutePoly(e) || e.type === 'POLYLINE' || e.type === 'LINE') && (!!e._circuit || e.layer === LINYE_LAYER);
const isPanelSym = (e) => e?.type === 'INSERT' && symbolInfo(e.name)?.cat === 'pano';
/** 'pano' kategorisindeki ek / geçiş sembolleri: güzergâhların eklendiği nokta (bara değil) */
const JOINT_SYMS = new Set(['VC_BUAT', 'VC_SAYAC']);
/** Etiket eşlemesindeki parçalar — electrical.js circuitOfRoute ile birebir: yalnız e.vertices (LINE yok), kapalı çoklu
 *  çizginin kapanış parçası yok, ardışık köşe çiftleri */
const labelSegs = (e) => {
  if (!Array.isArray(e.vertices)) return [];
  const v = routeVerts(e), M = ocsMatrix(e), out = [];
  for (let i = 1; i < v.length; i++) {
    const a = v[i - 1], b = v[i];
    if (a && b && isFinite(a.x) && isFinite(a.y) && isFinite(b.x) && isFinite(b.y)) out.push([ocsApply(M, [a.x, a.y]), ocsApply(M, [b.x, b.y])]);
  }
  return out;
};
const isTrafoSym = (e) => e?.type === 'INSERT' && e.name === 'VC_TRAFO';

// ---------------------------------------------------------------- grafik kurulumu
/**
 * Bağlantı grafiğini kurar.
 * @param {object} doc CadDocument (model; paftalar doc.layouts üzerinden taranır)
 * @param {{list?: object[], source?: object}} project pano projesi
 * @param {{tol?: number, missingParentAsRoot?: boolean}} opt tol: bağlantı toleransı (çizim birimi; varsayılan: kapsamın 1e-7'si);
 *   missingParentAsRoot: üst panosu projede olmayan panoyu kaynaktan beslenmiş say (varsayılan: hayır — enerjisiz)
 * @returns {object} G — {nodes: Map, nets, issues, topo, byRef, byUid, ...}
 */
export function buildNetGraph(doc, project = null, opt = {}) {
  const list = project?.list || [];
  const topo = panelTopology(list);
  const G = { nodes: new Map(), nets: [], issues: [], topo, byRef: new Map(), byUid: new Map(), tol: 0, sheets: [] };
  const add = (n) => { n.parent = null; n.children = []; n.refs = n.refs || []; G.nodes.set(n.key, n); return n; };
  const link = (p, c) => { if (c.parent != null) return; c.parent = p.key; p.children.push(c.key); };
  const issue = (kind, severity, text, keys = [], refs = []) => G.issues.push({ kind, severity, text, keys, refs });
  const refKey = (r) => `${r.sheet}#${r.id ?? 'i' + r.idx}`;
  const addRef = (n, r) => { n.refs.push(r); G.byRef.set(refKey(r), n.key); if (validUid(r.uid)) G.byUid.set(r.uid, n.key); };

  // kaynak ve trafo
  const src = add({ key: SRC, kind: 'source', ...lab(N_('Kaynak (şebeke)')), priority: PRIORITY.source });
  const s = project?.source;
  let top = src;
  if (s && +s.Sr > 0) {
    const tr = add({ key: TR, kind: 'transformer', label: `Trafo ${nf(s.Sr, 0)} kVA${+s.uk > 0 ? ` uk %${nf(s.uk, 1)}` : ''}`, priority: PRIORITY.transformer, Sr: +s.Sr });
    link(src, tr); top = tr;
  }

  // panolar: ana şalter + bara
  for (const pn of topo.byName.values()) {
    const m = add({ key: `M:${pn.name}`, kind: 'breaker', breaker: 'main', pano: pn.name, ...lab(N_('{panel} ana şalter'), { panel: pn.name }), In: +pn.mainIn > 0 ? +pn.mainIn : null, curve: isMccbMain(pn, pn.mainIn) ? 'MCCB' : mainCurveShown(pn) });
    const p = add({ key: `P:${pn.name}`, kind: 'panel', pano: pn.name, label: pn.name, priority: PRIORITY.panel, uid: validUid(pn.uid) ? pn.uid : null });
    link(m, p);
  }
  for (const pn of topo.byName.values()) {
    const m = G.nodes.get(`M:${pn.name}`);
    const par = topo.parentOf(pn);
    if (par) {
      const f = pn.feeder || {};
      const fb = add({ key: `B:${par.name}/→${pn.name}`, kind: 'breaker', breaker: 'feeder', pano: par.name, child: pn.name, ...lab(N_('{parent} → {panel} besleme şalteri'), { parent: par.name, panel: pn.name }), In: +f.In > 0 ? +f.In : null, curve: isMccbRow({ In: f.In, devKind: f.devKind }) ? 'MCCB' : curveShown(f, 'C'), cable: f.cable || '', L: +f.L || 0 });
      link(G.nodes.get(`P:${par.name}`), fb); link(fb, m);
    } else if (!pn.parent || opt.missingParentAsRoot) link(top, m);
  }
  for (const p of topo.missingParent) if (topo.byName.get(p.name) === p) {
    issue('missingParent', 'error', opt.missingParentAsRoot ? t('{panel} panosunun üst panosu "{parent}" projede yok (kaynaktan beslenmiş sayıldı)', { panel: p.name, parent: p.parent }) : t('{panel} panosunun üst panosu "{parent}" projede yok — pano enerjisiz sayıldı', { panel: p.name, parent: p.parent }), [`P:${p.name}`]);
  }
  for (const c of topo.cycles) issue('loop', 'error', t('Pano besleme döngüsü: {cycle} — döngüdeki panolar kaynağa bağlanamaz (enerjisiz)', { cycle: [...c, c[0]].join(' → ') }), c.map((n) => `P:${n}`));
  for (const d of topo.duplicates) issue('duplicatePanel', 'error', t('"{name}" adlı iki pano var — yalnız sonuncusu kullanıldı', { name: d }), [`P:${d}`]);

  // cetvel devreleri: devre şalteri + devre
  const circuit = (pano, devre, row = null) => {
    const ck = circuitKey(pano, devre);
    let c = G.nodes.get(`C:${ck}`);
    if (c) return c;
    const pNode = G.nodes.get(`P:${pano}`);
    const b = add({ key: `B:${ck}`, kind: 'breaker', breaker: 'circuit', pano, devre: String(devre), ...lab(N_('{circuit} devre şalteri'), { circuit: ck }), In: row && +row.In > 0 ? +row.In : null, curve: isMccbRow({ In: row?.In, devKind: row?.devKind }) ? 'MCCB' : curveShown(row), rcd: row?.rcd ? `${+row.rcdIdn > 0 ? +row.rcdIdn : 30} mA` : '', missing: !row });
    c = add({ key: `C:${ck}`, kind: 'circuit', pano, devre: String(devre), ck, label: ck, priority: PRIORITY.circuit, row, desc: row?.desc || '', kWRow: row ? +row.P || 0 : null, phase: row?.phase || '', cable: lineLabel(row), noPanel: !pNode, missingRow: !row });
    if (pNode) link(pNode, b);
    link(b, c);
    return c;
  };
  for (const pn of topo.byName.values()) {
    const seen = new Set();
    for (const [i, r] of (pn.circuits || []).entries()) {
      if (!r) continue;
      const no = rowKey(r, i);
      if (!String(r.no ?? '').trim()) issue('noCircuitNo', 'warning', t('{panel} cetvelinin {n}. satırında devre numarası yok ({desc}) — hesaplarda {no} adıyla yer alır', { panel: pn.name, n: i + 1, desc: r.desc || '—', no: circuitKey(pn.name, no) }), [`C:${circuitKey(pn.name, no)}`]);
      if (seen.has(no)) { issue('duplicateCircuit', 'error', t('{panel} cetvelinde {no} numaralı iki devre var — ilki kullanıldı', { panel: pn.name, no }), [`C:${circuitKey(pn.name, no)}`]); continue; }
      seen.add(no); circuit(pn.name, no, r);
    }
  }

  // ---- çizim taraması
  const ents = sheetEntities(doc);
  const names = new Set(topo.names);
  for (const { e } of ents) { const p = e.type === 'INSERT' ? getAttr(e, 'PANO') : null; if (p) names.add(p); }
  const sheets = new Set();
  const routes = [], loads = [], panelSyms = [], labels = new Map();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = (x, y) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
  for (const it of ents) {
    const e = it.e, r = { id: it.id, idx: it.idx, sheet: it.sheet, uid: e.uid };
    if (e.type === 'TEXT' && e.layer === LINYE_LAYER) {
      const key = labelKey(e.text, names), p = e.halign || e.valign ? e.endPoint : e.startPoint;
      if (key && p) { const [px, py] = ocsApply(ocsMatrix(e), [p.x, p.y]); let a = labels.get(it.sheet); if (!a) labels.set(it.sheet, (a = [])); a.push({ key, x: px, y: py, h: +e.textHeight || 1 }); }
      continue;
    }
    if (isRoute(e)) { const pts = routePts(e); if (pts && pts.length >= 2) { routes.push({ e, ref: r, pts, tag: e._circuit || null }); for (const p of pts) grow(p[0], p[1]); } continue; }
    if (e.type !== 'INSERT' || !e.insertionPoint) continue;
    const pt = insXY(e);
    if (isLoadSymbol(e)) { loads.push({ e, ref: r, pt }); grow(pt[0], pt[1]); sheets.add(it.sheet); }
    else if (isPanelSym(e)) {
      // bara ucu yalnız bir panoyu adlandıran semboldür (PANO dolu, buat / sayaç değil); buat, sayaç ve adsız pano
      // sembolü sıradan ek noktasıdır — güzergâhlar orada köşe / uç kuralıyla birleşir
      const name = getAttr(e, 'PANO') || '';
      panelSyms.push({ e, ref: r, pt, name, bus: !!name && !JOINT_SYMS.has(e.name) }); grow(pt[0], pt[1]);
    }
    else if (isTrafoSym(e)) { if (G.nodes.has(TR)) addRef(G.nodes.get(TR), r); }
  }
  const span = isFinite(x0) ? Math.max(x1 - x0, y1 - y0) : 0, tolMin = isFinite(x0) ? coordTol(Math.max(-x0, x1, -y0, y1)) : 0;
  // güzergâh etiketi (electrical.js circuitOfRoute ile aynı kural: güzergâha EN YAKIN yazı, kendi yüksekliğinin 1,5 katı
  // içindeyse; eşitlikte çizim sırasında önce gelen). circuitOfRoute gibi yalnız köşe listesi (e.vertices) taranır: LINE
  // güzergâhı ve kapalı çoklu çizginin kapanış parçası yazıyla etiketlenmez (routeLengths / pano eşitlemesiyle tutarlı). En yakın yazı kabul edilecekse en büyük yarıçap R = 1,5·max(h)
  // içindedir; bu yüzden yalnız R içindeki aday çiftler ızgarayla taranır (sonuç tam taramayla aynı).
  for (const [sheet, labs] of labels) {
    const cand = routes.filter((rt) => !rt.tag && rt.e.layer === LINYE_LAYER && rt.ref.sheet === sheet);
    if (!cand.length) continue;
    const Rmax = 1.5 * labs.reduce((m, t) => Math.max(m, t.h), 0);
    const sg = new SegGrid(Math.max(Rmax, span / Math.max(1, Math.sqrt(cand.length * 4))) || 1);
    cand.forEach((rt, i) => { for (const [a, b] of labelSegs(rt.e)) sg.add(a, b, i); });
    const best = new Array(cand.length).fill(null);
    for (const t of labs) for (const [i, d] of sg.nearDist(t.x, t.y, Rmax)) if (!best[i] || d < best[i].d) best[i] = { d, t };
    cand.forEach((rt, i) => { const b = best[i]; if (b && b.d <= b.t.h * 1.5) rt.tag = b.t.key; });
  }
  const tol = Math.max(+opt.tol > 0 ? +opt.tol : Math.max(1e-9, span * 1e-7), tolMin);
  G.tol = tol;

  // ---- eşpotansiyel: birleşim-bul (öğeler: güzergâhlar + yük sembolleri), sayfa sayfa
  const R = routes.length, N = R + loads.length;
  const uf = new UnionFind(N);
  const bySheet = new Map();
  routes.forEach((rt, i) => { const s2 = rt.ref.sheet; if (!bySheet.has(s2)) bySheet.set(s2, { r: [], l: [], p: [] }); bySheet.get(s2).r.push(i); });
  loads.forEach((ld, i) => { const s2 = ld.ref.sheet; if (!bySheet.has(s2)) bySheet.set(s2, { r: [], l: [], p: [] }); bySheet.get(s2).l.push(i); });
  panelSyms.forEach((ps, i) => { const s2 = ps.ref.sheet; if (!bySheet.has(s2)) bySheet.set(s2, { r: [], l: [], p: [] }); bySheet.get(s2).p.push(i); });
  const panelAt = new Map(); // güzergâh indeksi → Set(pano adı)
  for (const [, S] of bySheet) {
    const vg = new PointGrid(tol);
    S.r.forEach((i) => routes[i].pts.forEach((p) => vg.add(p[0], p[1], i)));
    const term = new PointGrid(tol); // pano uçları: güzergâhlar burada birleşmez (bara), pano sürücüsü olur
    for (const k of S.p) {
      const ps = panelSyms[k];
      if (!ps.bus) continue;
      term.add(ps.pt[0], ps.pt[1], k);
      for (const i of vg.near(ps.pt[0], ps.pt[1])) { if (!panelAt.has(i)) panelAt.set(i, new Set()); if (ps.name) panelAt.get(i).add(ps.name); }
    }
    // sembol köşe noktasındaysa o güzergâhlarla aynı nettedir; PANO / DEVRE öznitelikli sembol başka devre etiketli
    // güzergâha bağlanmaz (DEVRE güzergâhının L köşesi komşu devrenin sembolüne denk gelebilir — ortak koridor kuralı)
    for (const li of S.l) {
      const ld = loads[li], p = ld.pt, pa = getAttr(ld.e, 'PANO'), de = getAttr(ld.e, 'DEVRE');
      const own = pa && de ? circuitKey(pa, de) : null;
      for (const i of new Set(vg.near(p[0], p[1]))) { if (own && routes[i].tag && routes[i].tag !== own) continue; uf.union(R + li, i); }
    }
    // güzergâh ucu ↔ diğer güzergâhın köşesi / parçası (etiketli iki farklı güzergâh birbirine bağlanmaz: ortak koridor)
    let cell = span > 0 ? span / Math.max(1, Math.sqrt(S.r.length * 4)) : 1;
    if (!(cell > 0)) cell = 1;
    const sg = new SegGrid(Math.max(cell, tolMin));
    S.r.forEach((i) => { const p = routes[i].pts; for (let k = 1; k < p.length; k++) sg.add(p[k - 1], p[k], i); });
    for (const i of S.r) {
      const rt = routes[i];
      for (const p of [rt.pts[0], rt.pts[rt.pts.length - 1]]) {
        if (term.near(p[0], p[1]).length) continue;
        for (const j of sg.near(p[0], p[1], tol)) {
          if (j === i) continue;
          const tj = routes[j].tag;
          if (rt.tag && tj && rt.tag !== tj) continue;
          uf.union(i, j);
        }
      }
    }
  }

  // ---- netler ve sürücüler
  const comps = new Map();
  for (let i = 0; i < N; i++) {
    const k = uf.find(i); let c = comps.get(k); if (!c) comps.set(k, (c = { routes: [], loads: [] })); (i < R ? c.routes : c.loads).push(i < R ? i : i - R);
  }
  const loadNet = new Array(loads.length).fill(null), routeNet = new Array(R).fill(null);
  for (const c of comps.values()) {
    if (!c.routes.length) continue; // güzergâhsız tek sembol: net değil (devresi özniteliğinden)
    const net = { id: G.nets.length + 1, name: '', routes: c.routes.map((i) => routes[i].ref), loads: c.loads.map((i) => loads[i].ref), drivers: [], circuit: null, panel: null, conflict: false };
    const ck = new Map(), pk = new Set();
    for (const i of c.routes) {
      if (routes[i].tag) { const a = ck.get(routes[i].tag) || []; a.push(routes[i].ref); ck.set(routes[i].tag, a); }
      for (const p of panelAt.get(i) || []) pk.add(p);
    }
    for (const i of c.loads) {
      const e = loads[i].e, pa = getAttr(e, 'PANO'), de = getAttr(e, 'DEVRE');
      if (pa && de) { const k = circuitKey(pa, de); const a = ck.get(k) || []; a.push(loads[i].ref); ck.set(k, a); }
    }
    for (const p of [...pk].sort(natural)) net.drivers.push({ kind: 'panel', name: p, priority: PRIORITY.panel });
    for (const k of [...ck.keys()].sort(natural)) net.drivers.push({ kind: 'circuit', name: k, priority: PRIORITY.circuit, refs: ck.get(k) });
    net.drivers.sort((a, b) => b.priority - a.priority || natural(a.name, b.name));
    const cks = [...ck.keys()].sort(natural), pks = [...pk].sort(natural);
    net.circuit = cks.length === 1 ? cks[0] : null;
    net.panel = pks.length === 1 ? pks[0] : null;
    net.driver = net.drivers[0] || null;
    net.name = net.circuit || (cks.length > 1 ? cks.join(' | ') : net.panel || `NET-${net.id}`);
    const refs = [...net.routes, ...net.loads];
    if (cks.length > 1) {
      net.conflict = true;
      issue('driverConflict', 'error', t('Devre çakışması: aynı linye ağında {n} farklı devre — {list} (güzergâh ya da sembol öznitelikleri birbirine bağlı)', { n: cks.length, list: cks.join(', ') }), cks.map((k) => `C:${k}`), refs);
    }
    if (pks.length > 1) { net.conflict = true; issue('panelShort', 'error', t('Aynı linye ağı iki panoya bağlı: {list} (pano baraları birbirine bağlanıyor)', { list: pks.join(', ') }), pks.map((p) => `P:${p}`), refs); }
    if (net.circuit && net.panel) {
      const sp = splitCircuitKey(net.circuit, topo.names);
      if (sp && sp.pano !== net.panel) issue('panelMismatch', 'warning', t('{circuit} güzergâhı {panel} panosundan başlıyor (devre {owner} panosuna ait)', { circuit: net.circuit, panel: net.panel, owner: sp.pano }), [`C:${net.circuit}`, `P:${net.panel}`], refs);
    }
    if (!cks.length) {
      if (pks.length) issue('untaggedRoute', 'warning', t('{panel} panosundan çıkan güzergâhın devresi yok (PANO/DEVRE etiketi ya da öznitelikli sembol yok)', { panel: net.panel || pks.join(', ') }), pks.map((p) => `P:${p}`), refs);
      else issue('floatingRoute', 'info', t('{n} güzergâh parçası hiçbir pano ya da devreye bağlı değil ({net})', { n: net.routes.length, net: net.name }), [], refs);
    }
    for (const i of c.loads) loadNet[i] = net;
    for (const i of c.routes) routeNet[i] = net;
    G.nets.push(net);
  }

  // ---- yük sembolleri
  const orphan = [], noCircuit = [], inferred = [], missingPanel = new Map(), circuitDrawn = new Set();
  loads.forEach((ld, i) => {
    const e = ld.e, pa = getAttr(e, 'PANO') || '', de = getAttr(e, 'DEVRE') || '';
    const net = loadNet[i];
    let ck = pa && de ? circuitKey(pa, de) : null, how = 'attr';
    if (!ck && net?.circuit) {
      const sp = splitCircuitKey(net.circuit, topo.names);
      if (sp && (!pa || pa === sp.pano) && (!de || de === sp.devre)) { ck = net.circuit; how = 'net'; }
    }
    const t = typeKey(e), n = symCount(e);
    const node = { key: `L:${validUid(e.uid) ? e.uid : `${ld.ref.sheet}#${ld.ref.id ?? 'i' + ld.ref.idx}`}`, kind: 'load', label: t.label, cat: t.cat, n, W: gucW(e) * n, gucBad: parsePowerW(getAttr(e, 'GUC')) == null, gucMissing: getAttr(e, 'GUC') == null || getAttr(e, 'GUC') === '', pt: ld.pt, sheet: ld.ref.sheet, net: net?.id ?? null, inferred: how === 'net', uid: validUid(e.uid) ? e.uid : null };
    if (G.nodes.has(node.key)) node.key += `#${ld.ref.sheet}#${ld.ref.id ?? ld.ref.idx}`;
    add(node); addRef(node, ld.ref);
    if (!ck) { (pa ? noCircuit : orphan).push(node); return; }
    const sp = splitCircuitKey(ck, topo.names) || { pano: pa, devre: de };
    node.pano = sp.pano; node.devre = sp.devre;
    if (how === 'net') inferred.push(node);
    if (!topo.names.has(sp.pano)) { const m = missingPanel.get(sp.pano) || []; m.push(node); missingPanel.set(sp.pano, m); }
    const c = circuit(sp.pano, sp.devre);
    link(c, node); circuitDrawn.add(c.key);
  });
  const refsOf = (arr) => arr.flatMap((n) => n.refs);
  const cnt = (arr) => arr.reduce((s2, n) => s2 + n.n, 0);
  if (orphan.length) issue('orphan', 'warning', t('{n} yük sembolü hiçbir devreye bağlı değil (PANO / DEVRE özniteliği yok, devre güzergâhı üzerinde de değil) — enerjisiz', { n: cnt(orphan) }), orphan.map((n) => n.key), refsOf(orphan));
  if (noCircuit.length) issue('noCircuit', 'warning', t('{n} yük sembolünde PANO var ama DEVRE yok — devre şalteri belirsiz, enerjisiz sayıldı', { n: cnt(noCircuit) }), noCircuit.map((n) => n.key), refsOf(noCircuit));
  if (inferred.length) issue('inferred', 'warning', t('{n} yük sembolünün devresi öznitelikten değil linye güzergâhından çıkarıldı (PANO / DEVRE özniteliklerini yazın)', { n: cnt(inferred) }), inferred.map((n) => n.key), refsOf(inferred));
  for (const [p, arr] of [...missingPanel].sort((a, b) => natural(a[0], b[0]))) {
    issue('missingPanel', 'error', t('{n} yük sembolü projede olmayan "{panel}" panosuna bağlı (devre {list}) — enerjisiz', { n: cnt(arr), panel: p, list: [...new Set(arr.map((n) => n.devre))].sort(natural).join(', ') }), arr.map((n) => n.key), refsOf(arr));
  }

  // ---- güzergâhlar
  const orphanRoutes = new Map();
  routes.forEach((rt, i) => {
    const net = routeNet[i];
    const ck = rt.tag || net?.circuit || null;
    const node = add({ key: `R:${validUid(rt.e.uid) ? rt.e.uid : `${rt.ref.sheet}#${rt.ref.id ?? 'i' + rt.ref.idx}`}`, kind: 'route', ...(ck ? lab(N_('{circuit} güzergâhı'), { circuit: ck }) : lab(N_('güzergâh'))), sheet: rt.ref.sheet, net: net?.id ?? null, tag: rt.tag, uid: validUid(rt.e.uid) ? rt.e.uid : null, length: rt.pts.reduce((s2, p, k) => (k ? s2 + Math.hypot(p[0] - rt.pts[k - 1][0], p[1] - rt.pts[k - 1][1]) : 0), 0) });
    addRef(node, rt.ref);
    if (!ck) return;
    const c = G.nodes.get(`C:${ck}`);
    if (c && (c.row || circuitDrawn.has(c.key))) link(c, node);
    else { const a = orphanRoutes.get(ck) || []; a.push(node); orphanRoutes.set(ck, a); }
  });
  for (const [ck, arr] of [...orphanRoutes].sort((a, b) => natural(a[0], b[0]))) issue('orphanRoute', 'warning', t('{circuit} güzergâhı var ama bu devrenin ne sembolü ne cetvel satırı var', { circuit: ck }), arr.map((n) => n.key), refsOf(arr));

  // ---- pano sembolleri
  const unknownPanelSyms = new Map();
  for (const ps of panelSyms) {
    if (ps.name && G.nodes.has(`P:${ps.name}`)) addRef(G.nodes.get(`P:${ps.name}`), ps.ref);
    else if (ps.name) { const a = unknownPanelSyms.get(ps.name) || []; a.push(ps.ref); unknownPanelSyms.set(ps.name, a); }
  }
  for (const [p, refs] of [...unknownPanelSyms].sort((a, b) => natural(a[0], b[0]))) issue('unknownPanelSymbol', 'warning', t('Çizimdeki "{panel}" pano sembolü projede tanımlı değil', { panel: p }), [], refs);

  // ---- devre özetleri ve yüksüz devreler
  for (const n of G.nodes.values()) {
    if (n.kind !== 'circuit') continue;
    const ls = n.children.map((k) => G.nodes.get(k)).filter((x) => x.kind === 'load');
    n.loads = cnt(ls);
    n.kWDrawing = ls.length ? ls.reduce((s2, x) => s2 + x.W, 0) / 1000 : null;
    n.kW = n.kWDrawing ?? n.kWRow ?? 0;
    // cetvel ile çizim farklıysa büyük güç hesaba girer: küçük değerle hiçbir hesap olduğundan elverişli çıkmasın
    if (n.row && n.kWDrawing != null && +n.kWDrawing.toFixed(3) !== n.kWRow) {
      const gap = ls.some((x) => x.gucBad); // gücü okunamayan sembol: çizim toplamı alt sınırdır
      n.kW = Math.max(n.kWDrawing, n.kWRow);
      if (!((gap || n.row._gucIz != null) && n.kWRow > n.kWDrawing)) {
        n.powerMismatch = { panel: n.kWRow, drawing: n.kWDrawing, gap };
        issue('powerMismatch', 'warning', powerMismatchText([{ ck: n.ck, ...n.powerMismatch }]), [n.key], refsOf(ls));
      }
    }
    if (n.missingRow && ls.length && !n.noPanel) issue('notInPanel', 'warning', t('{circuit} devresi çizimde var ({n} sembol) ama {panel} cetvelinde satırı yok — şalter bilgisi eksik', { circuit: n.ck, n: n.loads, panel: n.pano }), [n.key], refsOf(ls));
    if (n.row && !ls.length) {
      if (+n.row.P > 0) issue('panelOnly', 'info', t('{circuit} yalnız cetvelde (P = {p} kW); çizimde yük sembolü yok', { circuit: n.ck + (n.desc ? ' ' + n.desc : ''), p: nf(n.row.P, 3) }), [n.key]);
      else issue('emptyCircuit', 'warning', t('{circuit} devresinde yük yok (cetvelde P = 0, çizimde sembol yok)', { circuit: n.ck }), [n.key]);
    }
  }

  // ---- enerjili / enerjisiz (kapalı şalterlerle temel durum)
  const live = energized(G);
  for (const n of G.nodes.values()) n.supplied = live.has(n.key);
  const unsupLoads = [...G.nodes.values()].filter((n) => n.kind === 'load' && !n.supplied);
  if (unsupLoads.length) issue('unsupplied', 'error', t('{n} yük sembolü ({kw} kW) kaynağa bağlı değil (enerjisiz)', { n: cnt(unsupLoads), kw: nf(unsupLoads.reduce((s2, n) => s2 + n.W, 0) / 1000, 3) }), unsupLoads.map((n) => n.key), refsOf(unsupLoads));
  G.sheets = [...sheets].sort((a, b) => (a === 'Model' ? -1 : b === 'Model' ? 1 : natural(a, b)));
  const sev = { error: 0, warning: 1, info: 2 };
  G.issues.sort((a, b) => sev[a.severity] - sev[b.severity]);
  return G;
}

// ---------------------------------------------------------------- cetvel / çizim güç farkı
/** Cetvel P'si çizimdeki ΣGUC'tan farklı devreler: [{ck, pano, devre, panel, drawing, gap}] (kW) */
export const powerMismatches = (G) => [...G.nodes.values()].filter((n) => n.powerMismatch).map((n) => ({ ck: n.ck, pano: n.pano, devre: n.devre, ...n.powerMismatch }));
/** Farkın iki değerini de yazan ileti */
export function powerMismatchText(list, { max = 6 } = {}) {
  const items = list.slice(0, max).map((m) => t('{circuit}: cetvelde {panel} kW, çizimde {drawing} kW', { circuit: m.ck, panel: nf(m.panel, 3), drawing: nf(m.drawing, 3) }));
  if (list.length > max) items.push(`+${list.length - max}`);
  return t('Cetveldeki güç çizimdekinden farklı ({list}) — büyük olan güçle hesaplandı; cetveli ya da çizimi düzeltin', { list: items.join('; ') });
}
/**
 * Hesap için pano listesi: çizimdeki gücü cetveldekinden büyük olan devrelerde P = çizim gücü. Yükseltilecek devre yoksa listenin
 * kendisi döner (sonuçlar birebir aynı kalır); varsa yalnız ilgili panolar kopyalanır, girdi değişmez.
 */
export function withLargerPower(list, mismatches = []) {
  const up = mismatches.filter((m) => m.drawing > m.panel);
  if (!up.length || !Array.isArray(list)) return list;
  return list.map((pn) => {
    const mine = up.filter((m) => m.pano === pn?.name);
    if (!mine.length) return pn;
    const circuits = pn.circuits.slice();
    for (const m of mine) {
      const i = circuits.findIndex((c, k) => rowKey(c, k) === m.devre), c = circuits[i];
      if (!c || !(m.drawing > (+c.P || 0))) continue;
      // gücü tam okunamayan devre işareti (panel.js powerGap) yeni güçle de geçerli kalır
      const gap = m.gap || (c._gucEksik != null && +c._gucEksik === (+c.P || 0));
      circuits[i] = { ...c, P: m.drawing, ...(gap ? { _gucEksik: m.drawing } : {}) };
    }
    return { ...pn, circuits };
  });
}

// ---------------------------------------------------------------- sorgular
/** Açık şalterler hariç kaynaktan erişilen düğümler (pandapower unsupplied_buses'in tümleyeni). open: anahtar listesi/kümesi */
export function energized(G, open = []) {
  const off = open instanceof Set ? open : new Set(open);
  const out = new Set();
  if (!G.nodes.has(SRC) || off.has(SRC)) return out;
  const st = [SRC];
  while (st.length) {
    const k = st.pop();
    if (out.has(k)) continue;
    out.add(k);
    if (off.has(k)) continue; // açık şalter: girişi enerjili, çıkışı değil
    for (const c of G.nodes.get(k).children) if (!out.has(c)) st.push(c);
  }
  return out;
}

/** Düğümün alt ağacı (kendisi dahil, üstten alta) */
export function downstream(G, key) {
  const out = [], seen = new Set(), st = [key];
  for (let i = 0; i < st.length; i++) {
    const k = st[i];
    if (seen.has(k) || !G.nodes.has(k)) continue;
    seen.add(k); out.push(k);
    for (const c of G.nodes.get(k).children) st.push(c);
  }
  return out;
}

/** Kaynaktan düğüme yol (pandapower elements_on_path karşılığı): [SRC, …, key]; kaynağa ulaşmıyorsa en üst düğümden başlar (connected: false) */
export function upstreamPath(G, key) {
  const path = [], seen = new Set();
  let k = key;
  while (k != null && G.nodes.has(k) && !seen.has(k)) { seen.add(k); path.unshift(k); k = G.nodes.get(k).parent; }
  return Object.assign(path, { connected: path[0] === SRC });
}

/** Düğümü ayıran anahtarlama elemanı: şalter kendisi; pano → ana şalteri; devre / yük / güzergâh → devre şalteri; trafo / kaynak kendisi */
export function breakerOf(G, key) {
  const n = G.nodes.get(key);
  if (!n) return null;
  if (n.kind === 'breaker' || n.kind === 'source' || n.kind === 'transformer') return key;
  if (n.kind === 'panel') return `M:${n.pano}`;
  for (let k = n.parent, guard = 0; k != null && guard < 1e6; k = G.nodes.get(k)?.parent, guard++) if (G.nodes.get(k)?.kind === 'breaker') return k;
  return null;
}

/**
 * Düğüm kümesinin özeti.
 * @returns {{loads, n, W, kW, circuits, panels, breakers, sheets, refs, routes}}
 *  kW: etkilenen devrelerin bağlı (kurulu) gücü — devrenin çizimde sembolü varsa ΣGUC, yoksa cetvel P; ikisi farklıysa büyüğü
 */
export function summarize(G, keys) {
  const set = keys instanceof Set ? keys : new Set(keys);
  const loads = [], circuits = [], panels = [], breakers = [], routes = [], refs = [], sheets = new Set();
  for (const k of set) {
    const n = G.nodes.get(k);
    if (!n) continue;
    for (const r of n.refs) { refs.push(r); sheets.add(r.sheet); }
    if (n.kind === 'load') loads.push(n);
    else if (n.kind === 'circuit') circuits.push(n);
    else if (n.kind === 'panel') panels.push(n);
    else if (n.kind === 'breaker') breakers.push(n);
    else if (n.kind === 'route') routes.push(n);
  }
  loads.sort((a, b) => natural(a.pano || '', b.pano || '') || natural(a.devre || '', b.devre || '') || natural(a.label, b.label));
  circuits.sort((a, b) => natural(a.pano, b.pano) || natural(a.devre, b.devre));
  panels.sort((a, b) => natural(a.pano, b.pano));
  // devreye bağlı olmayan (ör. sahipsiz) yüklerin gücü de eklenir
  const inCircuit = new Set(circuits.flatMap((c) => c.children));
  const W = loads.reduce((s, n) => s + n.W, 0);
  const kW = circuits.reduce((s, c) => s + (c.kW || 0), 0) + loads.filter((n) => !inCircuit.has(n.key)).reduce((s, n) => s + n.W, 0) / 1000;
  return {
    loads, n: loads.reduce((s, x) => s + x.n, 0), W, kW, circuits, panels: panels.map((p) => p.pano), breakers, routes, refs,
    sheets: [...sheets].sort((a, b) => (a === 'Model' ? -1 : b === 'Model' ? 1 : natural(a, b))),
  };
}

/** Düğümden aşağıdaki toplam bağlı yük; open verilirse açık şalterlerin (düğümün kendisi hariç) altı sayılmaz */
export function connectedLoad(G, key, { open = [] } = {}) {
  const off = open instanceof Set ? open : new Set(open);
  const out = new Set(), st = [key];
  while (st.length) {
    const k = st.pop();
    if (out.has(k) || !G.nodes.has(k)) continue;
    out.add(k);
    if (off.has(k) && k !== key) continue;
    st.push(...G.nodes.get(k).children);
  }
  return summarize(G, out);
}

/** Her düğümün alt ağacındaki bağlı yük tek geçişte: Map(anahtar → {kW, n}) (connectedLoad ile aynı toplam; sıralama yok) */
export function loadTotals(G) {
  const memo = new Map(), busy = new Set(), partial = new Set();
  const own = (n) => (n.kind === 'circuit' ? { kW: n.kW || 0 } : n.kind === 'load' ? { kW: n.parent && G.nodes.get(n.parent)?.kind === 'circuit' ? 0 : n.W / 1000, n: n.n } : null);
  const tot = (k) => {
    if (memo.has(k)) return memo.get(k);
    const n = G.nodes.get(k);
    if (!n) return { kW: 0, n: 0, part: false };
    if (busy.has(k)) return { kW: 0, n: 0, part: true }; // döngü: sonra tam taramayla
    busy.add(k);
    let kW = 0, c = 0, part = false;
    for (const ch of n.children) { const t = tot(ch); kW += t.kW; c += t.n; part ||= t.part; }
    const o = own(n);
    if (o) { kW = o.kW; if (o.n != null) c = o.n; }
    busy.delete(k);
    const r = { kW, n: c, part };
    if (part) partial.add(k); else memo.set(k, r);
    return r;
  };
  for (const k of G.nodes.keys()) tot(k);
  // döngüye giren alt ağaçlar (besleme döngüsündeki panolar): küme üzerinden tam toplam
  for (const k of partial) {
    let kW = 0, c = 0;
    for (const d of downstream(G, k)) { const n = G.nodes.get(d), o = own(n); if (o) { kW += o.kW; if (o.n != null) c += o.n; } }
    memo.set(k, { kW, n: c });
  }
  for (const r of memo.values()) delete r.part;
  return memo;
}

/**
 * Etki analizi: hedefin şalteri açılırsa (diğer açık şalterler de açıkken) enerjisi kesilen her şey.
 * @returns {{target, breaker, path, affected: summary, alreadyOff: boolean, total: summary}}
 */
export function impact(G, key, { open = [] } = {}) {
  const tgt = G.nodes.get(key);
  if (!tgt) throw new Error(t('Grafikte yok: {key}', { key }));
  const b = breakerOf(G, key);
  const off = new Set(open);
  const before = energized(G, off);
  const after = b ? energized(G, new Set([...off, b])) : before;
  const lost = [...before].filter((k) => !after.has(k) && k !== b);
  const down = downstream(G, b || key);
  return {
    target: key, breaker: b, path: upstreamPath(G, key), alreadyOff: !before.has(b || key) || off.has(b),
    affected: summarize(G, lost), total: summarize(G, down.filter((k) => k !== b)),
  };
}

/**
 * "Şalteri aç" simülasyonu: verilen şalterler açıkken enerjisiz kalanlar (temel durumda zaten enerjisiz olanlar ayrı).
 * @returns {{open: string[], deenergized: summary, baseline: summary, live: Set}}
 */
export function simulateOpen(G, open = []) {
  const base = energized(G);
  const live = energized(G, open);
  const lost = [...base].filter((k) => !live.has(k));
  const deadBase = [...G.nodes.keys()].filter((k) => !base.has(k));
  return { open: [...open], deenergized: summarize(G, lost), baseline: summarize(G, deadBase), live };
}

/** Tüm şalterler (üstten alta, doğal sıra): kaynak/trafo ana şalterler, tali besleme ve devre şalterleri */
export function breakerList(G) {
  const out = [];
  const walk = (k, depth, seen) => {
    if (seen.has(k)) return; seen.add(k);
    const n = G.nodes.get(k);
    if (n.kind === 'breaker' || n.kind === 'transformer') out.push({ key: k, depth, node: n });
    const kids = n.children.map((c) => G.nodes.get(c)).filter((c) => c.kind !== 'load' && c.kind !== 'route');
    kids.sort((a, b) => (a.breaker === 'feeder') - (b.breaker === 'feeder') || natural(a.devre ?? a.child ?? a.key, b.devre ?? b.child ?? b.key));
    for (const c of kids) walk(c.key, depth + (n.kind === 'panel' ? 1 : 0), seen);
  };
  const seen = new Set();
  walk(SRC, 0, seen);
  // kaynağa bağlı olmayan ağaçlar (döngü, eksik üst pano, projede olmayan pano)
  const rest = [...G.nodes.values()].filter((n) => n.parent == null && n.key !== SRC && (n.kind === 'breaker' || n.kind === 'circuit')).sort((a, b) => natural(a.key, b.key));
  for (const n of rest) walk(n.key, 0, seen);
  // döngüdeki panolar: hiçbir kökten erişilemez
  for (const n of [...G.nodes.values()].filter((x) => x.kind === 'breaker' && x.breaker === 'main' && !seen.has(x.key)).sort((a, b) => natural(a.key, b.key))) walk(n.key, 0, seen);
  return out;
}

/** Yazılı hedefi düğüme çevirir: 'TP-1', 'TP-1/3', 'TP-1/→TP-2' (ya da 'TP-1/>TP-2'), 'TR' / 'TRAFO', 'SRC' / 'KAYNAK' */
export function resolveTarget(G, text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  const U = s.toLocaleUpperCase('tr-TR');
  if (['SRC', 'KAYNAK', 'ŞEBEKE', 'SEBEKE', 'SOURCE'].includes(U)) return SRC;
  if (['TR', 'TRAFO', 'TRANSFORMER'].includes(U)) return G.nodes.has(TR) ? TR : null;
  const direct = ['B:', 'M:', 'P:', 'C:', 'L:', 'R:'].some((p) => s.startsWith(p)) && G.nodes.has(s) ? s : null;
  if (direct) return direct;
  if (G.nodes.has(`P:${s}`)) return `P:${s}`;
  const fe = /^(.+?)\/(?:→|->|>)(.+)$/.exec(s);
  if (fe && G.nodes.has(`B:${fe[1]}/→${fe[2]}`)) return `B:${fe[1]}/→${fe[2]}`;
  if (G.nodes.has(`C:${s}`)) return `C:${s}`;
  // büyük/küçük harf duyarsız
  const low = s.toLocaleLowerCase('tr-TR');
  for (const n of G.nodes.values()) if ((n.kind === 'panel' && n.pano.toLocaleLowerCase('tr-TR') === low) || (n.kind === 'circuit' && n.ck.toLocaleLowerCase('tr-TR') === low)) return n.key;
  return null;
}

/** Çizim nesnesi → düğüm anahtarı (sheet: 'Model' ya da pafta adı) */
export const nodeOfEntity = (G, id, sheet = 'Model') => G.byRef.get(`${sheet}#${id}`) ?? null;

/** Düğümün okunur adı; tr verilirse (ör. tOut) kaynak metinli adlar o dilde çevrilir (varsayılan: arayüz adı) */
export function nodeLabel(G, key, tr = null) {
  const n0 = G.nodes.get(key);
  if (!n0) return String(key);
  const n = tr && n0.labelSrc ? { ...n0, label: tr(...n0.labelSrc) } : n0;
  if (n.kind === 'load') return `${n.label}${n.pano ? ` (${n.pano}/${n.devre})` : ''}`;
  if (n.kind === 'circuit') return `${n.ck}${n.desc ? ` ${n.desc}` : ''}`;
  if (n.kind === 'breaker') return `${n.label}${n.In ? ` ${n.curve && n.curve !== 'MCCB' ? n.curve : ''}${n.In} A` : ''}`;
  return n.label;
}

// ---------------------------------------------------------------- rapor
/**
 * Etki / şalter simülasyonu raporu (Excel için ';' ayraçlı, UTF-8 BOM).
 * @param {object} G grafik
 * @param {{title: string, summary: object, open?: string[], path?: string[]}} rep
 */
export function impactCsv(G, rep) {
  const S = rep.summary;
  const rows = [[rep.title || tOut('Etki analizi')], []];
  if (rep.path?.length) rows.push([tOut('Besleme yolu'), rep.path.map((k) => nodeLabel(G, k, tOut)).join(' → ')]);
  if (rep.open?.length) rows.push([tOut('Açık şalterler'), rep.open.map((k) => nodeLabel(G, k, tOut)).join('; ')]);
  rows.push([tOut('Etkilenen bağlı yük (kW)'), nfOut(S.kW, 3)], [tOut('Yük sembolü (adet)'), S.n], [tOut('Devre sayısı'), S.circuits.length], [tOut('Pano'), S.panels.join(', ') || '—'], [tOut('Pafta'), S.sheets.join(', ') || '—'], []);
  rows.push([tOut('DEVRELER')], [tOut('Pano'), tOut('Devre'), tOut('Açıklama'), tOut('Faz'), tOut('Kablo'), tOut('Sembol (adet)'), tOut('Çizim ΣGUC (kW)'), tOut('Cetvel P (kW)'), tOut('Hesaba alınan (kW)')]);
  for (const c of S.circuits) rows.push([c.pano, c.devre, c.desc || '', c.phase || '', c.cable || '', c.loads || 0, c.kWDrawing == null ? '' : nfOut(c.kWDrawing, 3), c.kWRow == null ? '' : nfOut(c.kWRow, 3), nfOut(c.kW, 3)]);
  rows.push([], [tOut('YÜKLER')], [tOut('Pano'), tOut('Devre'), tOut('Sembol'), tOut('Adet'), tOut('Güç (W)'), tOut('Pafta'), tOut('Not')]);
  for (const l of S.loads) rows.push([l.pano || '', l.devre || '', l.label, l.n, nfOut(l.W, 1), l.sheet, l.inferred ? tOut('devre güzergâhtan çıkarıldı') : l.gucMissing ? tOut('GUC yok') : '']);
  return '﻿' + rows.map((r) => csvRow(r, csvCellQ)).join('\r\n');
}

/** Bulgular özeti: {error, warning, info} */
export const issueCounts = (G) => G.issues.reduce((m, i) => { m[i.severity] = (m[i.severity] || 0) + 1; return m; }, { error: 0, warning: 0, info: 0 });
