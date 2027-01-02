// Dosya uyumu: LibreDWG dönüştürücüsünün vermediği (ya da yanlış verdiği) varlık özellikleri. Saf modül, işçide çalışır.
//   scanExtra(tür, kayıt)  DXF kaydından ek alanlar (src/dxfpass.js scanDxfPass toplar)
//   dwgExtra(lib, ptr)     aynı ek alanlar LibreDWG belleğinden (DWG; dwg_free'den ÖNCE)
//   applyExtra(db, map)    ek alanları varlıklara işler ve dönüştürücünün bilinen yanlışlarını düzeltir
// Ek alanlar: th kalınlık (39) · el kot (SOLID, 2B POLYLINE, HATCH) · dv ATTDEF öntanımlı değeri (1) · sf SPLINE bayrakları (70)
//   lk öznitelik konum kilidi (ikinci 280) · mh MTEXT tanımlı yükseklik (46) · ma çok satırlı öznitelik (2 ATTRIB, 4 ATTDEF) · mc sütun türü (1 sabit, 2 dinamik) · bg dolgu rengi (63 / 421) · oc yazının kendi rengi [62, 420] · bh tarama yollarının sınır nesnesi tutamaçları (330) · ca çoklu kılavuzda 42 yok · v köşe kayıtları [{h, xd?, xdict?}] · se SEQEND kaydı · ps kâğıt uzayında · mv R12 pencere görünümü
import { normHandle } from '../dxfident.js';
import { inPaper, mviewOf } from './paperspace.js';

const THICK = new Set(['LINE', 'CIRCLE', 'ARC', 'POINT', 'SOLID', 'TRACE']);
const num = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const first = (r, code) => { for (let i = 1; i < r.length; i++) { if (r[i][0] >= 1000) return undefined; if (r[i][0] === code) return r[i][1]; } return undefined; };

/** Tarama kaydındaki yol başına sınır nesneleri; dönüştürücü boş yolları attığından aynı kural uygulanır */
function hatchHandles(r) {
  const out = [];
  let cur = null, n = 0, any = false, i = r.findIndex((p) => p[0] === 91);
  if (i < 0) return null;
  for (i++; i < r.length; i++) {
    const [c, v] = r[i];
    if (c === 75 || c >= 1000) break;
    if (c === 92) { if (cur && n > 0) out.push(cur); cur = []; n = 0; } else if (!cur) continue;
    else if (c === 93) n = parseInt(v, 10) || 0;
    else if (c === 330) { const h = normHandle(v); if (h) { cur.push(h); any = true; } }
  }
  if (cur && n > 0) out.push(cur);
  return any ? out : null;
}

/** RGB dolgu rengi tek sayıda: 0–255 arası (siyah, koyu maviler) ACI ile karışmasın diye 0x1000000 işaretli saklanır (src/dxf/entwrite.js writeMTextFill) */
const rgbFill = (v) => { const c = v & 0xffffff; return c > 255 ? c : c | 0x1000000; };
/** MTEXT dolgu rengi: AcDbMText'teki 90'dan sonraki 63 / 420–429 (AutoCAD 421 yazar); öndeki 420 yazının kendi rengidir */
function mtextFill(r) {
  let i = r.findIndex((p) => p[0] === 100 && String(p[1]).trim() === 'AcDbMText'), on = false, aci = null;
  for (i++; i < r.length; i++) {
    const [c, v] = r[i];
    if (c >= 1000 || c === 101) break;
    if (c === 90) on = true;
    else if (on && c >= 420 && c <= 429) { const q = parseInt(v, 10); if (Number.isFinite(q)) return rgbFill(q); } else if (on && c === 63) { const q = parseInt(v, 10); if (q >= 1 && q <= 255) aci = q; }
  }
  return aci;
}

/** Öznitelik konum kilidi: alt sınıfta etiketten (2) sonraki 280. R2010+ kaydında etiketten önceki 280 sürüm numarasıdır (dönüştürücü onu kilit sanıyordu) */
function attLocked(r) {
  let on = false, tag = false, v = 0;
  for (let i = 1; i < r.length && r[i][0] < 1000 && r[i][0] !== 101; i++) {
    const [c, q] = r[i];
    if (c === 100) { on = /^AcDbAttribute(Definition)?$/.test(String(q).trim()); tag = false; } else if (on && c === 2) tag = true; else if (tag && c === 280) v = parseInt(q, 10) || 0;
  }
  return v === 1;
}

/** DXF kaydı → ek alanlar ya da null (varsayılan değerler saklanmaz). paper: uzayı 67 grubu belirler (ENTITIES'te, sahipsiz) */
export function scanExtra(t, r, paper = false) {
  const x = {};
  let any = false;
  const put = (k, v) => { x[k] = v; any = true; };
  if (paper && inPaper(r)) put('ps', 1);
  if ((t === 'TEXT' || t === 'ATTDEF' || t === 'ATTRIB') && +first(r, 11) === 0 && +first(r, 21) === 0 && (+first(r, 72) || +first(r, t === 'TEXT' ? 73 : 74))) put('a0', 1);
  if (t === 'VIEWPORT') { const mv = mviewOf(r); if (mv) put('mv', mv); }
  if (THICK.has(t)) { const th = num(first(r, 39)); if (th) put('th', th); }
  if (t === 'SOLID' || t === 'TRACE') { const z = num(first(r, 30)); if (z) put('el', z); }
  else if (t === 'HATCH') { const z = num(first(r, 30)); if (z) put('el', z); const bh = hatchHandles(r); if (bh) put('bh', bh); if (parseInt(first(r, 77), 10) === 1) put('dbl', 1); }
  else if (t === 'POLYLINE') { const f = parseInt(first(r, 70), 10) || 0, z = num(first(r, 30)); if (!(f & 88) && z) put('el', z); }
  else if (t === 'ATTDEF' || t === 'ATTRIB') { // 101: çok satırlı öznitelik (metni gömülü MTEXT'te)
    const v = t === 'ATTDEF' && first(r, 1); if (v) put('dv', String(v));
    if (r.some((p) => p[0] === 101)) put('ma', t === 'ATTDEF' ? 4 : 2);
    if (attLocked(r)) put('lk', 1);
  }
  else if (t === 'SPLINE') put('sf', parseInt(first(r, 70), 10) || 0);
  else if (t === 'MTEXT') { // 101: R2018+ gömülü nesne (sütunlar; kendi 46'sı sütun yüksekliğidir)
    const k = r.findIndex((p) => p[0] === 101), h = num(first(k < 0 ? r : r.slice(0, k), 46)), c = mtextFill(r), mc = k < 0 ? 0 : num(first(r.slice(k), 71));
    if (mc) put('mc', mc);
    // dolgu rengi 420 ile yazılmışsa dönüştürücü onu yazının kendi rengi sanar: varlığın kendi 62 / 420'si ayrıca alınır
    const m = r.findIndex((p) => p[0] === 100 && String(p[1]).trim() === 'AcDbMText'), own = m > 0 ? r.slice(0, m) : null;
    if (own && first(r.slice(m), 420) != null) { const q = parseInt(first(own, 420), 10), i = parseInt(first(own, 62), 10); put('oc', [Number.isFinite(i) ? i : 256, Number.isFinite(q) ? q & 0xffffff : null]); }
    if (h) put('mh', h); if (c != null) put('bg', c); }
  else if (t === 'MULTILEADER' || t === 'MLEADER') { const i = r.findIndex((p) => p[0] === 301 && String(p[1]).trim() === '}'); if (i > 0 && !(num(first(r.slice(i), 42)) > 0)) put('ca', 1); }
  return any ? x : null;
}

/** Orijine hizalı yazı: belgede tam (0,0) "hizalama noktası yok" demektir (document.js) → 1e-9. a0: kayıtta 11/21 açıkça 0;
 *  yoksa (DWG) başlangıç noktası yazının boyu kadar yakında olmalı */
function atOrigin(t, a0) {
  const a = t.startPoint, b = t.endPoint;
  if (!(t.halign || t.valign) || !b || b.x || b.y || !a) return;
  if (a0 || Math.hypot(a.x, a.y) <= (t.textHeight || 0) * (2 + 1.5 * String(t.text ?? '').length * Math.abs(t.xScale || 1))) b.x = 1e-9;
}
const hexOf = (v) => { try { return normHandle(typeof v === 'object' && v ? v.value : v); } catch { return null; } };

/**
 * DWG: ek alanlar {tutamaç → x}. Kalınlık (BT türü) sarmalayıcıda okunamaz: C yapısından, komşu alanlarla doğrulanarak alınır.
 * opts.xd: LibreDWG XDATA dizisi → DXF çiftleri (src/dxfpass.js xdataTagsFromLibredwg)
 */
export function dwgExtra(lib, ptr, opts = {}) {
  const out = {}, W = lib.wasmInstance;
  const val = (tio, f) => { try { const r = lib.dwg_dynapi_entity_value(tio, f); return r?.success ? r.data : undefined; } catch { return undefined; } };
  const near = (a, b) => Math.abs(a - b) <= 1e-9 * (1 + Math.abs(a));
  // [yapıdaki ilk alan, onun boyu, kalınlığın sırası]: LINE {start 3, end 3, th}, CIRCLE/ARC {center 3, radius, th}, POINT {x, y, z, th}
  const LAY = { LINE: ['end', 3, 3, 6], CIRCLE: ['radius', 3, 1, 4], ARC: ['radius', 3, 1, 4], POINT: ['z', 2, 1, 3] };
  const thick = (nm, tio) => {
    const L = LAY[nm];
    const a = lib.dwg_ptr_to_double_array(tio + 8, 9) || [];
    if (!L) { // SOLID / TRACE: {th, elevation, corner1 2B…}
      const c = val(tio, 'corner1');
      return c && near(c.x, a[2]) && near(c.y, a[3]) ? a[0] : 0;
    }
    const v = val(tio, L[0]), w = L[2] === 3 ? [v?.x, v?.y, v?.z] : [v];
    return w.every((q, i) => typeof q === 'number' && near(q, a[L[1] + i])) ? a[L[3]] : 0;
  };
  const N = lib.dwg_get_num_objects(ptr);
  for (let i = 0; i < N; i++) {
    const o = lib.dwg_get_object(ptr, i);
    let nm;
    try { nm = lib.dwg_object_get_dxfname(o); } catch { continue; }
    if (!nm || !/^(LINE|CIRCLE|ARC|POINT|SOLID|TRACE|HATCH|ATTDEF|SPLINE|MTEXT|POLYLINE\w*)$/.test(nm)) continue;
    const tio = lib.dwg_object_to_entity_tio(o);
    if (!tio) continue;
    const x = {};
    let any = false;
    const put = (k, v) => { x[k] = v; any = true; };
    try {
      if (THICK.has(nm)) { const th = thick(nm, tio); if (Number.isFinite(th) && th) put('th', th); }
      if (nm === 'SOLID' || nm === 'TRACE' || nm === 'HATCH') { const z = val(tio, 'elevation'); if (z) put('el', z); }
      if (nm === 'HATCH' && !val(tio, 'is_solid_fill') && val(tio, 'double_flag')) put('dbl', 1);
      if (nm === 'ATTDEF') { const s = val(tio, 'default_value'); if (typeof s === 'string' && s) put('dv', s); }
      if (nm === 'MTEXT' && val(tio, 'bg_fill_flag') === 1) { const c = val(tio, 'bg_fill_color'), rgb = c?.rgb >>> 0; if ((c?.method || rgb >>> 24) === 0xc2) put('bg', rgbFill(rgb)); } // C2 gerçek renk (C3 ACI): dönüştürücü en yakın ACI'yi ya da koyu mavide yanlış ACI'yi verir
      if (nm === 'MTEXT') { const c = val(tio, 'column_type'); if (c === 1 || c === 2) put('mc', c); }
      if (nm === 'SPLINE') put('sf', (val(tio, 'closed_b') ? 1 : 0) | (val(tio, 'periodic') ? 2 : 0) | (val(tio, 'rational') ? 4 : 0));
      if (nm.startsWith('POLYLINE')) {
        const v = [];
        let c = W.get_first_owned_subentity(o), k = 0;
        for (; c && k <= N; k++, c = W.get_next_owned_subentity(o, c)) {
          if (!/^VERTEX/.test(lib.dwg_object_get_dxfname(c) || '')) continue;
          const q = { h: hexOf(lib.dwg_object_get_handle_object(c)) };
          const vt = opts.xd && lib.dwg_object_to_entity_tio(c), xd = vt ? opts.xd(lib.dwg_object_entity_get_xdata(vt)) : null;
          if (xd?.length) q.xd = xd;
          v.push(q);
        }
        if (v.length) put('v', v);
      }
    } catch { /* okunamayan alan: varlık dönüştürücünün verdiğiyle kalır */ }
    const h = any && hexOf(lib.dwg_object_get_handle_object(o));
    if (h) out[h] = x;
  }
  return out;
}

const isObj = (v) => v && typeof v === 'object';

const boxOf = (blk) => (!blk || /^[*$](model|paper)_space/i.test(blk) ? '' : String(blk).trim().toUpperCase());
const kindOf = (t) => (/^POLYLINE/.test(t) ? 'POLYLINE' : t); // dönüştürücüde POLYLINE2D / POLYLINE3D
/** Tutamaçsız DXF (R12, $HANDLING = 0; VoltCAD'in kendi R12 çıktısı): ek alanlar kapsayıcı + tür içindeki sırayla eşlenir */
export class ExtraSeq {
  constructor() { this.m = new Map(); this.any = false; }
  step(blk, t, h, x) { const k = boxOf(blk) + '|' + kindOf(t); let q = this.m.get(k); if (!q) this.m.set(k, (q = { n: 0, x: null })); if (x && !h) { (q.x ||= new Map()).set(q.n, x); this.any = true; } q.n++; }
  /** varlık → ek alanlar; sayısı tutmayan (okunamayan varlık içeren) tür atlanır */
  match(db) {
    const out = new WeakMap();
    if (!this.any) return out;
    const see = (list, box) => {
      const by = new Map();
      for (const e of list || []) { const k = box + '|' + kindOf(e?.type); if (this.m.get(k)?.x) { if (!by.has(k)) by.set(k, []); by.get(k).push(e); } }
      for (const [k, l] of by) { const q = this.m.get(k); if (q.n === l.length) for (const [i, x] of q.x) out.set(l[i], x); }
    };
    see(db.entities, '');
    for (const b of db.tables?.BLOCK_RECORD?.entries || []) if (boxOf(b.name)) see(b.entities, boxOf(b.name));
    return out;
  }
}

/** Ek alanlar + dönüştürücü düzeltmeleri (yerinde). Aynı varlık nesnesi iki listede olabilir: bir kez işlenir. seq: ExtraSeq */
export function applyExtra(db, map, seq = null) {
  const done = new WeakSet(), bySeq = seq?.match(db);
  const one = (e) => {
    if (!isObj(e) || done.has(e)) return;
    done.add(e);
    if (Array.isArray(e.attribs)) e.attribs.forEach(one);
    const x = bySeq?.get(e) || map?.[normHandle(e.handle)] || {};
    if (e.type === 'MTEXT' && x.oc) { e.colorIndex = x.oc[0]; if (x.oc[1] == null) delete e.color; else e.color = x.oc[1]; }
    // dönüştürücü color'ı yalnız gerçek renkte (420) verir; yanındaki 62 (en yakın ACI, 0 ya da hiç yok = 256) geçersizdir
    if (e.color != null && e.color >= 0) e.colorIndex = 257;
    // HATCH kenarları (yön, elips oranı): normalize.js normalizeHatchEdges — iki yerde çevrilirse oran iki kez çarpılır
    // çoklu kılavuzun ok boyu genel ölçekten (45) önceki değerdir; yazı ve kırılma boyları ölçekli gelir: 1:50 kılavuzda ok 50 kat küçük kalıyordu
    // (nesnede ok boyu (42) yoksa gelen değer bağlam verisinin ölçekli 140'ıdır: x.ca)
    if (x.ps) e.isInPaperSpace = true; // src/dxf/paperspace.js
    if (x.mv && !(e.viewHeight > 0)) Object.assign(e, x.mv);
    if ((e.type === 'MULTILEADER' || e.type === 'MLEADER') && !x.ca && e.contentScale > 0 && e.contentScale !== 1 && e.arrowheadSize > 0) e.arrowheadSize *= e.contentScale;
    if (x.th && THICK.has(e.type)) e.thickness = x.th;
    if (x.el) {
      if (e.type === 'SOLID' || e.type === 'TRACE') { for (const k of ['corner1', 'corner2', 'corner3', 'corner4']) if (e[k]) e[k].z = x.el; } else if (!e.elevation) e.elevation = x.el;
    }
    if (e.type === 'POLYLINE2D' && !e.elevation && e.vertices?.[0]?.z) e.elevation = e.vertices[0].z;
    const tx = isObj(e.text) ? e.text : e; // yazıların kotu nokta z'sine (3B taşıma, düzleştirme ve çizim aynı alanı kullanır)
    if ((e.type === 'TEXT' || e.type === 'ATTDEF' || e.type === 'ATTRIB') && tx.elevation) for (const p of [tx.startPoint, tx.endPoint]) if (p && p.z == null) p.z = tx.elevation;
    if (e.type === 'TEXT' || e.type === 'ATTDEF' || e.type === 'ATTRIB') atOrigin(tx, x.a0);
    if (e.type === 'ATTDEF' && x.dv != null && isObj(e.text) && e.text.text == null) e.text.text = x.dv;
    if ((e.type === 'ATTRIB' || e.type === 'ATTDEF') && (x.lk || e.lockPositionFlag)) e.lockPosition = e.lockPositionFlag = true; // pencereler ve yazıcı aynı alanı kullanır
    if (x.ma && (e.type === 'ATTRIB' || e.type === 'ATTDEF') && !(e.mtextFlag > 1)) e.mtextFlag = x.ma;
    if (e.type === 'SPLINE' && x.sf != null) e.flag = x.sf; // dönüştürücünün "splineflags" alanı DXF 70 değildir (R2013: 1 = uydurma yöntemi)
    if (e.type === 'MTEXT' && x.bg) e.backgroundFillColor = x.bg; // ACI 1–255 ya da RGB (rgbFill)
    if (e.type === 'MTEXT' && x.mc) e.columnType = x.mc; // VoltCAD tek sütun yazar: kayıp raporu (src/lossreport.js)
    if (e.type === 'MTEXT' && x.mh && !e.rectHeight) e.rectHeight = x.mh;
    if (e.type === 'HATCH' && x.dbl) e.patternDouble = true;
    if (e.type === 'HATCH' && x.bh?.length === e.boundaryPaths?.length) e._bh = x.bh;
    const pas = (q) => ({ ...(q.xd ? { xd: q.xd } : {}), ...(q.objs ? { xdict: q.xdict, objs: q.objs } : {}) });
    if (x.v && Array.isArray(e.vertices) && x.v.length === e.vertices.length) x.v.forEach((q, i) => {
      const v = e.vertices[i];
      if (q.h) v.handle = q.h;
      if (q.xd || q.objs) v._pass = pas(q);
    });
    if (x.se && (e.vertices || e.attribs?.length)) e._seq = { handle: x.se.h, ...(x.se.xd || x.se.objs ? { _pass: pas(x.se) } : {}) };
  };
  (db.entities || []).forEach(one);
  for (const b of db.tables?.BLOCK_RECORD?.entries || []) (b.entities || []).forEach(one);
}
