// Ü2.10a: ikinci uyumluluk turunun yazma tarafı — saf mantık. Belge: docs/features/uyum-ikinci-tur-a.md
// Aynı işlevler iki yolda da çalışır:
//   x2Full  : src/dxf2004.js tam yazımının çiftleri (P) üzerinde — pencerelerin ham alanları, pencere katmanları, çizim sırası,
//             katman / blok kaydı / LAYOUT uzantı sözlükleri ve XDATA'sı (dinamik blok verisi dahil)
//   x2Patch : src/dxf/patchwriter.js çıktısı üzerinde — yalnız yüklemeden beri DEĞİŞEN pencere, geçersiz kılma ve sıra
import { OVR, SORT_KEY, ovrGroups, keyOf } from './x2scan.js';
import { sortByTable, containersOf, x2Diff, entKey, currentBlockName } from './x2model.js';
import { colorToRaw, upName } from '../vplayers.js';
import { trToCode } from '../layerstates.js';
import { normHandle } from '../dxfident.js';
import { pruneDynRecord } from './x2prune.js';
import { vpFlags, clipItem } from '../layout/vp.js'; // r6-pafta

const up = upName, nH = (h) => normHandle(h);
const hv = (h) => parseInt(h, 16);
const numS = (v) => { const n = Number(v) || 0; return Number.isInteger(n) ? n.toFixed(1) : String(+n.toPrecision(15)); };
const same = (a, b) => { const x = Number(a), y = Number(b); return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y)); };
const isXd = (p) => p[0] === 102 && String(p[1]).trim() === '{ACAD_XDICTIONARY';

// ---------------------------------------------------------------- kayıt deposu

/** Grup çiftlerinden değiştirilebilir kayıt listesi. Çift: [kod, değer, özgün kod satırı?] */
class Recs {
  constructor(pairs, alloc, old) {
    Object.assign(this, { r: [], pre: [], added: [], max: 0, alloc, old, byH: new Map(), layer: new Map(), lt: new Map(), br: new Map(), brN: new Map(), lay: new Map() });
    let cur = null, sec = '', blk = null;
    const done = () => {
      if (!cur) return;
      const t = cur.t = up(cur.p[0][1]);
      if (t === 'SECTION') sec = up(cur.p[1]?.[1]);
      cur.sec = sec;
      if (t === 'ENDSEC') { cur.end = true; sec = ''; }
      let g = false;
      for (let i = 1; i < cur.p.length && t !== 'SECTION'; i++) {
        const c = cur.p[i][0];
        if (c === 100 && t !== 'DIMSTYLE') break;
        if (c === 102) { g = String(cur.p[i][1]).trim().startsWith('{'); continue; }
        if (g) continue;
        if ((c === 5 || c === 105) && !cur.h) cur.h = nH(cur.p[i][1]); else if (c === 330 && !cur.own) cur.own = nH(cur.p[i][1]);
      }
      if (t === 'BLOCK') blk = cur.own;
      if (sec === 'BLOCKS') cur.blk = blk;
      if (cur.h) { if (!this.byH.has(cur.h)) this.byH.set(cur.h, cur); const v = hv(cur.h); if (v > this.max && v < 2 ** 52) this.max = v; }
      if (sec === 'TABLES' && cur.h) {
        const n = keyOf(this.val(cur, 2) ?? '');
        if (t === 'LAYER') this.layer.set(n, cur); else if (t === 'LTYPE') this.lt.set(n, cur.h); else if (t === 'BLOCK_RECORD') { this.br.set(n, cur); this.brN.set(cur.h, n); }
      } else if (t === 'LAYOUT') {
        const li = cur.p.findIndex((p) => p[0] === 100 && String(p[1]).trim() === 'AcDbLayout'), s = li < 0 ? [] : cur.p.slice(li);
        this.lay.set(keyOf(s.find((p) => p[0] === 1)?.[1] ?? ''), { rec: cur, br: nH(s.find((p) => p[0] === 330)?.[1]) });
      }
      this.r.push(cur);
    };
    for (const p of pairs) { if (p[0] === 0) { done(); cur = { p: [p], h: null, own: null }; } else (cur ? cur.p : this.pre).push(p); }
    done();
  }
  H() { return this.alloc(); }
  val(rec, c) { return rec.p.find((p, i) => i && p[0] === c)?.[1]; }
  object(p) { const o = { t: up(p[0][1]), p, h: nH(p[1][1]), own: null, sec: 'OBJECTS' }; this.byH.set(o.h, o); this.added.push(o); return o; }
  remove(h) { const o = this.byH.get(h); if (o) { o.gone = true; this.byH.delete(h); } }
  /** Kaydın uzantı sözlüğü (create: yoksa kurulur) */
  xdict(rec, create = false) {
    let on = false;
    for (const p of rec.p) {
      if (p[0] === 100) break;
      if (p[0] === 102) { on = isXd(p); continue; }
      if (on && p[0] === 360) { const d = this.byH.get(nH(p[1])); if (d) return d; }
    }
    if (!create) return null;
    const h = this.H(), x = rec.p.findIndex(isXd);
    if (x > 0) rec.p.splice(x, 3); // var olmayan sözlüğe başvuru: yerini alır
    this.link(rec, h);
    return this.object([[0, 'DICTIONARY'], [5, h], [330, rec.h], [100, 'AcDbDictionary'], [280, '1'], [281, '1']]);
  }
  link(rec, h) { rec.p.splice(rec.p.findIndex((p) => p[0] === 5) + 1, 0, [102, '{ACAD_XDICTIONARY'], [360, h], [102, '}']); }
  entry(dict, key) { const i = dict.p.findIndex((p) => p[0] === 3 && up(p[1]) === key); return i < 0 ? null : { i, h: nH(dict.p[i + 1]?.[1]) }; }
  setEntry(dict, key, h) {
    const e = this.entry(dict, up(key));
    if (e) { dict.p[e.i + 1] = [dict.p[e.i + 1][0], h]; return; }
    let at = dict.p.findIndex((p) => p[0] >= 1000); if (at < 0) at = dict.p.length;
    dict.p.splice(at, 0, [3, key], [String(this.val(dict, 280) ?? '').trim() === '1' ? 360 : 350, h]);
  }
  dropEntry(dict, key) { const e = this.entry(dict, key); if (!e) return; dict.p.splice(e.i, 2); if (e.h) this.remove(e.h); }
  ensureClass(name, cpp) {
    if ((this.cls ||= new Set()).has(name)) return; // blok başına bir kez çağrılır: kayıtlar yeniden taranmaz
    this.cls.add(name);
    const cs = this.r.filter((r) => r.sec === 'CLASSES'), end = cs.find((r) => r.end);
    if (!end || cs.some((r) => r.t === 'CLASS' && up(this.val(r, 1)) === name)) return;
    (end.before ||= []).push({ p: [[0, 'CLASS'], [1, name], [2, cpp], [3, 'ObjectDBX Classes'], [90, '0'], ...(this.old ? [] : [[91, '1']]), [280, '0'], [281, '0']] });
  }
  *pairs() {
    yield* this.pre;
    for (const r of this.r) {
      if (r.before) for (const b of r.before) yield* b.p;
      if (r.end && r.sec === 'OBJECTS') for (const o of this.added) if (!o.gone) yield* o.p;
      if (!r.gone) yield* r.p;
    }
  }
}

// ---------------------------------------------------------------- VIEWPORT

/** DXF 2004'te (AC1018) geçerli VIEWPORT grupları: daha yeni sürümün grupları tam yazımda atılır (görsel stil, güneş, arka plan…) */
const VP_2004 = new Set([12, 22, 13, 23, 14, 24, 15, 25, 16, 26, 36, 17, 27, 37, 42, 43, 44, 45, 50, 51, 72, 90, 1, 281, 71, 74, 110, 120, 130, 111, 121, 131, 112, 122, 132, 79, 146, 170]);
const vpSub = (p) => p.findIndex((q) => q[0] === 100 && String(q[1]).trim() === 'AcDbViewport');
/** Değeri değiştir; sayısal olarak aynıysa kaynaktaki yazım kalır */
function put(p, from, c, v) {
  const s = c === 90 || c === 68 ? String(v) : numS(v);
  for (let i = from + 1; i < p.length && p[i][0] < 1000; i++) if (p[i][0] === c) { if (!same(p[i][1], s)) p[i] = [c, s, p[i][2]]; return; }
  let at = p.findIndex((q) => q[0] >= 1000); if (at < 0) at = p.length;
  p.splice(at, 0, [c, s]);
}
/** Pencerenin modeldeki alanları kayda işlenir. layerH: AD → katman tutamacı ya da null */
function vpFields(p, vp, layerH) {
  const a = vpSub(p);
  if (a < 0) return;
  const pt = (c, q, z) => { if (!q) return; put(p, a, c, q.x || 0); put(p, a, c + 10, q.y || 0); if (z && q.z != null) put(p, a, c + 20, q.z || 0); };
  pt(10, vp.viewportCenter, true); put(p, a, 40, vp.width); put(p, a, 41, vp.height);
  pt(12, vp.displayCenter); pt(17, vp.targetPoint, true);
  if (vp.viewHeight > 0) put(p, a, 45, vp.viewHeight);
  if (Number.isFinite(vp.twistAngle)) put(p, a, 51, vp.twistAngle);
  const get = (c) => parseInt(p.find((q, i) => i > a && q[0] === c)?.[1], 10);
  put(p, a, 90, vpFlags(vp, Number.isInteger(vp.statusBitFlags) ? vp.statusBitFlags : get(90) || 32864)); // r6-pafta: kilit, kapalı
  const st = get(68);
  if (vp.off ? st !== 0 : !st) put(p, a, 68, vp.off ? 0 : get(69) || 2);
  const want = [...new Set((vp.frozenLayers || []).map((n) => layerH(up(n))).filter(Boolean))];
  const have = p.map((q, i) => (i > a && (q[0] === 331 || q[0] === 341) ? i : -1)).filter((i) => i >= 0);
  const cur = have.map((i) => nH(p[i][1]));
  if (cur.length === want.length && want.every((h) => cur.includes(h))) return;
  const code = have.length ? p[have[0]][0] : 331;
  for (const i of have.reverse()) p.splice(i, 1);
  let at = p.findIndex((q, i) => i > a && q[0] === 90); if (at < 0) at = p.length;
  p.splice(at, 0, ...[...cur.filter((h) => want.includes(h)), ...want.filter((h) => !cur.includes(h))].map((h) => [code, h]));
}
/** DWG'den okunan, VoltCAD'in düzenlemediği pencere alanları (ham DXF kaydı yoksa) */
function vpFromLib(p, vp) {
  const a = vpSub(p), pt = (c, q, z) => { if (q && [q.x, q.y].every(Number.isFinite)) { put(p, a, c, q.x); put(p, a, c + 10, q.y); if (z) put(p, a, c + 20, q.z || 0); } };
  pt(13, vp.snapBase); pt(14, vp.snapSpacing); pt(15, vp.gridSpacing);
  const d = vp.viewDirection;
  if (d && Math.hypot(d.x, d.y, d.z) > 1e-9) pt(16, d, true);
  if (vp.lensLength > 0) put(p, a, 42, vp.lensLength);
  if (Number.isFinite(vp.elevation)) put(p, a, 146, vp.elevation);
  pt(110, vp.ucsOrigin, true); pt(111, vp.ucsXAxis, true); pt(112, vp.ucsYAxis, true);
}
const NONRECT = 65536; // 90: dikdörtgen olmayan kırpma
/** r6-pafta: pencerenin sınır nesnesi (340) ve 90 biti. h: yazılan tutamaç ya da null (dikdörtgen) */
function vpClip(p, h) {
  const a = vpSub(p);
  if (a < 0) return;
  const i = p.findIndex((q, j) => j > a && q[0] === 340), at = p.findIndex((q, j) => j > a && q[0] === 90);
  if (h) { if (i >= 0) { if (nH(p[i][1]) !== nH(h)) p[i] = [340, h, p[i][2]]; } else p.splice(at < 0 ? p.length : at + 1, 0, [340, h]); } else if (i >= 0) p.splice(i, 1);
  const f = parseInt(p.find((q, j) => j > a && q[0] === 90)?.[1], 10) || 32864;
  put(p, a, 90, h ? f | NONRECT : f & ~NONRECT);
}

// ---------------------------------------------------------------- geçersiz kılmalar

/** Katmanın ADSK_XREC_LAYER_*_OVR kayıtları modelden kurulur. list: [[pencere tutamacı, ovr]]; known: modeldeki tüm pencere tutamaçları */
function setOvr(R, rec, list, known) {
  for (const [kind, o] of Object.entries(OVR)) {
    const dict0 = R.xdict(rec), e = dict0 && R.entry(dict0, o.key), old = e?.h && R.byH.get(e.h);
    const groups = [];
    // modelde olmayan ama dosyada duran pencerenin (ör. paftanın genel penceresi) değerleri korunur
    if (old) for (const g of ovrGroups(kind, old.p)) if (!known.has(g.vp) && R.byH.get(g.vp)?.t === 'VIEWPORT') groups.push([g.vp, String(g.value)]);
    for (const [h, v] of list) {
      let x = null;
      if (kind === 'color' && v.color) x = String(colorToRaw(v));
      else if (kind === 'lt' && v.lt) x = R.lt.get(up(v.lt)) || null;
      else if (kind === 'lw' && v.lw != null) x = String(v.lw);
      else if (kind === 'tr' && v.tr != null) x = String(trToCode(v.tr) || 0x020000ff);
      if (x != null) groups.push([h, x]);
    }
    if (!groups.length) { if (e) R.dropEntry(dict0, o.key); continue; }
    const body = groups.flatMap(([h, x]) => [[102, o.app], [335, h], [o.code, x], [102, '}']]);
    if (old) {
      const i = old.p.findIndex((p) => p[0] === 100 && String(p[1]).trim() === 'AcDbXrecord'), k = old.p[i + 1]?.[0] === 280 ? i + 2 : i + 1;
      old.p.splice(k, old.p.length - k, ...body);
      continue;
    }
    const dict = dict0 || R.xdict(rec, true), h = R.H();
    R.object([[0, 'XRECORD'], [5, h], [102, '{ACAD_REACTORS'], [330, dict.h], [102, '}'], [330, dict.h], [100, 'AcDbXrecord'], [280, '1'], ...body]);
    R.setEntry(dict, o.key, h);
  }
}

// ---------------------------------------------------------------- çizim sırası

/** Sıra tablosu: order = çizim sırasındaki tutamaçlar; yalnız yeri değişen nesneler [nesne, sıra tutamacı]. Artan sıradaysa boş */
export function sortPairs(order) {
  const s = [...order].sort((a, b) => hv(a) - hv(b)), out = [];
  for (let i = 0; i < order.length; i++) if (order[i] !== s[i]) out.push([order[i], s[i]]);
  return out;
}
function setSort(R, brRec, order) {
  const pairs = sortPairs(order);
  if (!pairs.length) { // istenen sıra tutamaç sırası, ama kayıtlar dosyada başka sırada (ham varlıklar sonda): tablo olmazsa dosya sırası geçerli olurdu
    fileOrder(R, brRec.h);
    const want = new Set(order), file = (R.kids.get(brRec.h) || []).filter((h) => want.has(h));
    if (file.length === order.length) order.forEach((h, i) => { if (file[i] !== h) pairs.push([h, h]); });
  }
  const dict0 = R.xdict(brRec), e = dict0 && R.entry(dict0, SORT_KEY), old = e?.h && R.byH.get(e.h);
  if (!pairs.length) { if (e) R.dropEntry(dict0, SORT_KEY); return 0; }
  const body = [[330, brRec.h]];
  for (const [h, s] of pairs) body.push([331, h], [5, s]);
  if (old?.t === 'SORTENTSTABLE') { old.p = [...old.p.slice(0, old.p.findIndex((p) => p[0] === 100) + 1), ...body]; return pairs.length; }
  const dict = dict0 || R.xdict(brRec, true), h = R.H();
  R.object([[0, 'SORTENTSTABLE'], [5, h], [102, '{ACAD_REACTORS'], [330, dict.h], [102, '}'], [330, dict.h], [100, 'AcDbSortentsTable'], ...body]);
  R.setEntry(dict, SORT_KEY, h);
  R.ensureClass('SORTENTSTABLE', 'AcDbSortentsTable');
  return pairs.length;
}
/** Dosyadaki etkin sıra: kapsayıcının üst düzey kayıtları (dosya sırası), tablo varsa sıra tutamacına göre */
function fileOrder(R, brH) {
  if (!R.kids) { // sahip → üst düzey nesneler: bir kez kurulur (sıra tablolu blok sayısı kadar tam tarama yapılmaz)
    R.kids = new Map();
    const msH = R.br.get('*MODEL_SPACE')?.h;
    for (const r of R.r) {
      if ((r.sec !== 'ENTITIES' && r.sec !== 'BLOCKS') || !r.h || r.gone || /^(BLOCK|ENDBLK|VERTEX|ATTRIB|SEQEND)$/.test(r.t)) continue;
      const o = r.own || (r.sec === 'BLOCKS' ? r.blk : r.p.some((p) => p[0] === 67 && String(p[1]).trim() === '1') ? null : msH);
      if (o) { const l = R.kids.get(o); if (l) l.push(r.h); else R.kids.set(o, [r.h]); }
    }
  }
  const out = R.kids.get(brH) || [];
  const br = R.byH.get(brH), d = br && R.xdict(br), t = d && R.byH.get(R.entry(d, SORT_KEY)?.h);
  if (!t) return out;
  const m = [], i0 = t.p.findIndex((p) => p[0] === 100); let ent = null;
  for (let i = i0 + 1; i < t.p.length; i++) { const [c, v] = t.p[i]; if (c === 331) ent = nH(v); else if (c === 5 && ent) { const s = nH(v); if (s) m.push([ent, s]); ent = null; } }
  return sortByTable(out, (h) => h, m);
}

// ---------------------------------------------------------------- tam yazım

export let lastX2Stats = null;

/** CLASS kaydı yoksa P'nin CLASSES bölümüne eklenir (kaydı olmayan özel sınıf nesnesini okuyucular atlar); eklenen çift sayısı */
export function ensureClass(P, name, cpp, entity = false) {
  const s = P.findIndex((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'CLASSES');
  let e = s; while (e >= 0 && e < P.length && !(P[e][0] === 0 && P[e][1] === 'ENDSEC')) { if (P[e][0] === 1 && up(P[e][1]) === name) return 0; e++; }
  if (s < 0 || e >= P.length) return 0;
  const r = [[0, 'CLASS'], [1, name], [2, cpp], [3, 'ObjectDBX Classes'], [90, entity ? '1025' : '0'], [280, '0'], [281, entity ? '1' : '0']];
  P.splice(e, 0, ...r);
  return r.length;
}

/** Tam yazımda ek olarak yazılması gereken bloklar: yazılan anonim (*U) blokların kaynağı ve dinamik blok tanımları */
export function x2ExtraBlocks(doc, used) {
  const x = doc?._x2; if (!x) return [];
  const have = new Set(used.map(up)), out = [];
  const add = (n0) => { const n = currentBlockName(doc, n0); if (n && !have.has(up(n))) { have.add(up(n)); out.push(n); } };
  for (const n of used) if (x.eff[up(n)]) add(x.eff[up(n)]);
  for (const n of x.dyn) add(n);
  return out;
}
/** Kaynak tablo kaydının yeni tutamacı bilinsin (XDATA 1005 / nesne işaretçileri): kind 'lh' katman, 'bh' blok kaydı */
export function x2Note(doc, handles, kind, name, h) {
  const x = doc?._x2; if (!x?.[kind]) return;
  if (!x._inv) Object.defineProperty(x, '_inv', { value: {}, configurable: true, enumerable: false });
  const inv = (x._inv[kind] ||= new Map(Object.entries(x[kind]).map(([q, n]) => [up(n), q])));
  const old = (kind === 'bh' && nH(doc.blocks.get(name)?.handle)) || inv.get(up(name));
  if (old) handles.note?.(old, h);
}

/**
 * src/dxf2004.js sonunda (yama yolu kullanılmıyorsa): P yerinde değişir.
 * c: {doc, P, H, vpH: Map(pencere → tutamaç), order: ENTITIES'in çizim sırası [[tutamaç, sahip]] | null, em: dxfpass x2Emitter, dwg}
 */
export function x2Full(c) {
  const { doc, P, em } = c, x = doc._x2;
  const st = lastX2Stats = { frozen: 0, ovr: 0, sort: 0, dyn: 0, dynLost: 0, xdict: 0, xdLost: 0 };
  const vps = [...c.vpH];
  if (!x && !c.order && !vps.some(([v]) => v.frozenLayers?.length || v.layerOvr || v.statusBitFlags != null || v.clipUid)) return st;
  const R = new Recs(P, c.H, true); // AC1018: CLASS 91 yazılmıyor (şablonla aynı)
  const layerH = (n) => R.layer.get(n)?.h;
  // 1) pencereler
  for (const [vp, h] of vps) {
    const r = R.byH.get(h);
    if (!r) continue;
    const raw = x?.vps?.[nH(vp.handle)], a = vpSub(r.p);
    let clip = null;
    if (raw) {
      const b = raw.body, ba = vpSub(b);
      for (let i = ba + 1; ba >= 0 && i < b.length; i++) {
        const [k, v] = b[i];
        if (!VP_2004.has(k)) continue;
        const at = r.p.findIndex((q, j) => j > a && q[0] === k);
        if (at >= 0) r.p[at] = [k, em.enc(v)]; else r.p.push([k, em.enc(v)]);
      }
      const ch = nH(b.find((q, i) => i > ba && q[0] === 340)?.[1]);
      if (ch) clip = em.resolve(ch); // dikdörtgen olmayan pencerenin sınırı
    } else {
      vpFromLib(r.p, vp);
      if (vp.statusBitFlags & NONRECT) clip = em.resolve(nH(vp.clippingBoundaryId)); // r5-plot: DWG'den okunan kırpma sınırı
    }
    vpFields(r.p, vp, layerH);
    vpClip(r.p, 'clipUid' in vp ? c.clipH?.get(vp.clipUid) || null : clip); // r6-pafta
    st.frozen += vp.frozenLayers?.length || 0;
  }
  // 2) uzantı sözlükleri ve XDATA (katman, blok kaydı, LAYOUT)
  const em2 = new Map(); // ağaç kaynağı → alt küme
  const tree = (rec, src) => {
    if (!rec || !src) return;
    if (src.xd) rec.p.push(...em.xdata(src.xd));
    if (!src.xdict) return;
    const sub = em2.get(src);
    if (!sub) { if (src.dyn) st.dynLost++; else st.xdLost++; return; }
    const t = em.emit(src.xdict, sub, rec.h, x.cls);
    const have = R.xdict(rec), recs = splitObjs(t.pairs);
    if (have) { // yazıcının kurduğu sözlük: girdiler birleştirilir
      const root = recs.shift();
      for (let i = 0; i + 1 < root.length; i++) if (root[i][0] === 3 && !R.entry(have, up(root[i][1]))) R.setEntry(have, root[i][1], nH(root[i + 1][1]));
      for (const q of recs) for (const p of q) if (p[0] === 330 && p[1] === t.root) p[1] = have.h;
    } else R.link(rec, t.root);
    for (const q of recs) R.object(q);
    if (src.dyn) st.dyn++; else st.xdict++;
  };
  if (x && em.on) {
    // tutamaç planı: yalnız sahibi yazılan ağaçlar; DWG yazıcılarının tanımadığı dinamik blok nesneleri atlanır (kayıp raporunda)
    const layN = (n) => { const L = (doc.layouts || []).find((l) => l.srcName === n); return L ? up(L.name) : n; };
    const all = [...Object.entries(x.layers).map(([n, s]) => [R.layer.get(n), s]), ...Object.entries(x.brs).map(([n, s]) => [R.br.get(up(currentBlockName(doc, n) || n)), s]), ...Object.entries(x.lays).map(([n, s]) => [R.lay.get(layN(n))?.rec, s, 1]), ...vps.map(([v, h]) => [R.byH.get(h), x.vps[nH(v.handle)] || {}])];
    for (const [r, s] of all) if (r && s.xdict && !(c.dwg && s.dyn)) { const sub = em.plan(s.xdict, x.objs); if (sub) em2.set(s, sub); }
    // tanımdan silinen nesne görünürlük / eylem listelerinden çıkar (yama yolundakiyle aynı kural)
    for (const [s, sub] of em2) if (s.dyn) for (const h of Object.keys(sub)) { const p = pruneDynRecord(sub[h], (q) => !em.known(q)); if (p) sub[h] = p; }
    // değerlendirme grafiği yalnız tüm başvuruları yazıldıysa geçerlidir: eksik grafik AutoCAD'de bozuk bloktur
    for (let again = true; again;) { again = false; for (const [s, sub] of em2) if (s.dyn && em.lost(sub)) { em2.delete(s); em.unplan(sub); again = true; } }
    for (const [r, s, lay] of all) { if (lay) layoutBody(r, s, em); tree(r, s); }
  } else if (x) st.dynLost += x.dyn.length;
  // 3) geçersiz kılmalar
  const by = new Map(), known = new Set(vps.map(([, h]) => h));
  for (const [vp, h] of vps) for (const [n, o] of Object.entries(vp.layerOvr || {})) { if (!by.has(n)) by.set(n, []); by.get(n).push([h, o]); }
  for (const [n, l] of by) { const r = R.layer.get(n); if (r) { setOvr(R, r, l, known); st.ovr += l.length; } }
  // 4) çizim sırası: kaynakta tablo varsa, sıra değiştiyse ya da kayıtlar dosyada çizim sırasında değilse (ham varlıklar sona taşınır)
  const had = new Set(x?.hadSort || []), ch = new Set([...(x?.sortCh || []), ...(x2Diff(doc, doc._x2Base)?.order || [])]), psHad = [...had].some((n) => n.startsWith('*PAPER_SPACE'));
  const cont = [['*MODEL_SPACE', 'm']];
  for (const [n, L] of R.lay) { const b = R.brN.get(L.br); if (b && b !== '*MODEL_SPACE') cont.push([b, 'l|' + n]); }
  for (const n of R.br.keys()) if (!/^\*(MODEL|PAPER)_SPACE/.test(n)) cont.push([n, 'b|' + n]);
  const byOwn = new Map();
  for (const [h, o] of c.order || []) { const l = byOwn.get(o); if (l) l.push(h); else byOwn.set(o, [h]); }
  for (const [n, k] of cont) {
    const r = R.br.get(n); if (!r) continue;
    const moved = byOwn.get(r.h);
    if (!(had.has(n) || ch.has(k) || moved || (psHad && k[0] === 'l'))) continue;
    if (setSort(R, r, moved || fileOrder(R, r.h))) st.sort++;
  }
  const out = [...R.pairs()];
  P.length = 0; for (const p of out) P.push(p);
  em.finish();
  return st;
}
function splitObjs(pairs) { const o = []; for (const p of pairs) { if (p[0] === 0) o.push([p]); else o[o.length - 1].push(p); } return o; }

/** LAYOUT'un AcDbLayout grupları: ad, sıra, sınırlar ve işaretçiler dışında kaynaktaki değerler (bayrak, ekleme noktası, kapsam, UCS) */
const LAY_CODES = new Set([70, 12, 22, 32, 14, 24, 34, 15, 25, 35, 146, 13, 23, 33, 16, 26, 36, 17, 27, 37, 76]);
function layoutBody(rec, src, em) {
  if (!rec || !src.body) return;
  const sec = (p) => p.findIndex((q) => q[0] === 100 && String(q[1]).trim() === 'AcDbLayout');
  const a = sec(rec.p), b = sec(src.body);
  if (a < 0 || b < 0) return;
  for (let i = b + 1; i < src.body.length; i++) {
    const [c, v] = src.body[i];
    if (!LAY_CODES.has(c)) continue;
    const at = rec.p.findIndex((q, j) => j > a && q[0] === c);
    if (at >= 0) rec.p[at] = [c, em.enc(v)];
  }
}

// ---------------------------------------------------------------- kaynak yaması

const NEW_VP = [[13, 0], [23, 0], [14, 10], [24, 10], [15, 10], [25, 10], [16, 0], [26, 0], [36, 1], [17, 0], [27, 0], [37, 0], [42, 50], [43, 0], [44, 0], [45, 1], [50, 0], [51, 0]];
const NEW_VP2 = [[110, 0], [120, 0], [130, 0], [111, 1], [121, 0], [131, 0], [112, 0], [122, 1], [132, 0]];
/**
 * out: yama çıktısının satırları (kod, değer dönüşümlü). d: x2Diff sonucu ya da null
 * c: {alloc, entH: Map(nesne → [çıktı tutamaçları]), gone: silinen tutamaçlar (Set), acadver, esc}
 * Döner: {lines, stats} — değişmeyen çiftlerin satırları aynen
 */
export function x2Patch(out, doc, d, c) {
  const pairs = [];
  for (let i = 0; i + 1 < out.length; i += 2) pairs.push([parseInt(out[i], 10), out[i + 1], out[i]]);
  const R = new Recs(pairs, c.alloc, c.acadver < 'AC1018');
  const stats = { vps: 0, ovr: 0, sort: 0, vpFailed: 0 };
  const layerH = (n) => R.layer.get(n)?.h;
  const vpH = new Map();
  for (const L of doc.layouts || []) for (const vp of L.viewports || []) { const h = nH(vp.handle); if (h && R.byH.get(h)?.t === 'VIEWPORT') vpH.set(vp, h); }
  // r6-pafta: sınır nesnesinin çıktıdaki tutamacı (değişen nesne yeniden yazılmış olabilir)
  const clipOf = (vp) => {
    for (const L of doc.layouts || []) if (L.viewports?.includes(vp)) {
      const e = L._doc ? clipItem(L._doc, vp)?.e : (L.entities || []).find((x) => x.uid === vp.clipUid), h = e && (c.entH.get(entKey(e))?.[0] || nH(e.handle));
      return h && R.byH.has(nH(h)) ? h : null;
    }
    return null;
  };
  for (const [vp, h] of vpH) if (vp.clipUid) vpClip(R.byH.get(h).p, clipOf(vp));
  for (const vp of d?.vps || []) {
    const r = R.byH.get(vpH.get(vp));
    if (!r) { stats.vpFailed++; continue; }
    vpFields(r.p, vp, layerH);
    if ('clipUid' in vp) vpClip(r.p, vp.clipUid ? clipOf(vp) : null);
    const i = r.p.findIndex((p) => p[0] === 8);
    if (i >= 0 && vp.layer && keyOf(r.p[i][1]) !== up(vp.layer)) r.p[i] = [8, c.esc(vp.layer), r.p[i][2]];
    stats.vps++;
  }
  for (const [L, vp] of d?.newVps || []) {
    const br = R.lay.get(up(L.name))?.br, active = R.brN.get(br) === '*PAPER_SPACE';
    const end = br && R.r.find((r) => (active ? r.end && r.sec === 'ENTITIES' : r.t === 'ENDBLK' && r.blk === br));
    if (!end) { stats.vpFailed++; continue; }
    let id = 1;
    for (const r of R.r) if (r.t === 'VIEWPORT' && r.own === br) id = Math.max(id, parseInt(R.val(r, 69), 10) || 0);
    for (const q of end.before || []) id = Math.max(id, q.id || 0);
    const want = nH(vp.handle), h = want && !R.byH.has(want) ? want : R.H(), z = (l) => l.map(([k, v]) => [k, numS(v)]);
    c.use?.(h); // r6-pafta: belgedeki tutamaç da $HANDSEED'e ve sonraki tutamaçlara sayılır
    const p = [[0, 'VIEWPORT'], [5, h], [330, br], [100, 'AcDbEntity'], [67, '1'], [8, layerH(up(vp.layer || '0')) ? c.esc(vp.layer || '0') : '0'], [100, 'AcDbViewport'],
      ...z([[10, 0], [20, 0], [30, 0], [40, 1], [41, 1]]), [68, String(id + 1)], [69, String(id + 1)], ...z([[12, 0], [22, 0], ...NEW_VP]), [72, '1000'], [90, '32864'], [1, ''], [281, '0'], [71, '1'], [74, '0'], ...z(NEW_VP2), [79, '0'], [146, '0.0']];
    vpFields(p, vp, layerH);
    if (vp.clipUid) vpClip(p, clipOf(vp));
    const r = { t: 'VIEWPORT', p, h, own: br, id: id + 1, sec: active ? 'ENTITIES' : 'BLOCKS' };
    (end.before ||= []).push(r); R.byH.set(h, r); vpH.set(vp, h); stats.vps++;
  }
  if (d?.ovr.length) {
    const known = new Set(vpH.values());
    for (const n of d.ovr) {
      const r = R.layer.get(n); if (!r) continue;
      setOvr(R, r, [...vpH].filter(([v]) => v.layerOvr?.[n]).map(([v, h]) => [h, v.layerOvr[n]]), known);
      stats.ovr++;
    }
  }
  if (d?.order.length) {
    const cont = new Map(containersOf(doc));
    for (const k of d.order) {
      const br = k === 'm' ? R.br.get('*MODEL_SPACE') : k[0] === 'l' ? R.byH.get(R.lay.get(k.slice(2))?.br) : R.br.get(k.slice(2));
      if (!br) continue;
      const E = fileOrder(R, br.h), inE = new Set(E), D = [], seen = new Set();
      for (const e of cont.get(k) || []) for (const h of c.entH.get(entKey(e)) || [nH(e.handle)]) if (h && inE.has(h) && !seen.has(h)) { seen.add(h); D.push(h); }
      let i = 0;
      setSort(R, br, E.map((h) => (seen.has(h) ? D[i++] : h))); // VoltCAD'in tanımadığı nesneler yerinde kalır
      stats.sort++;
    }
  }
  // silinen nesnelerin sıra girdileri ve silinen katmanların pencere dondurma girdileri (var olmayan tutamaca başvuru kalmasın)
  if (c.gone?.size) for (const r of R.r) {
    if (r.t === 'VIEWPORT' && !r.gone) { const a = vpSub(r.p); r.p = r.p.filter((q, i) => !(i > a && (q[0] === 331 || q[0] === 341) && c.gone.has(nH(q[1])))); }
    if (r.sec === 'OBJECTS' && !r.gone) { const q = pruneDynRecord(r.p, (h) => c.gone.has(h)); if (q) r.p = q; } // dinamik blok tanımından silinen nesne
    if (r.t !== 'SORTENTSTABLE' || r.gone) continue;
    const i0 = r.p.findIndex((q) => q[0] === 100), p = []; let skip = false;
    r.p.forEach((q, i) => {
      if (i > i0 && q[0] === 331) skip = c.gone.has(nH(q[1]));
      if (!(i > i0 && skip && (q[0] === 331 || q[0] === 5))) p.push(q);
      if (q[0] === 5) skip = false;
    });
    r.p = p;
  }
  const lines = [];
  for (const p of R.pairs()) lines.push(p[2] ?? String(p[0]).padStart(3, ' '), String(p[1]));
  return { lines, stats };
}
