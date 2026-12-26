// Yerel ölçü / LEADER / MLINE kayıtları (Ü2.10b): dosyadaki AcDb alt sınıf verisinin TAMAMI nesnede saklanır (e._pass.rec) ve
// kayıtta nesne yine kendi türüyle yazılır. Değişmeyen nesnede kayıt aynen; değişende yalnız değişen alanlar (noktalar, açılar,
// ölçülen değer, metin, stil) yenilenir. Böylece ölçü stili geçersiz kılmaları, tolerans, yazı konumu, az bilinen alanlar
// (52 eğiklik, 53 yazı açısı, 74/75 ok yönü …), LEADER kancası ve MLINE kesikleri kaybolmaz; nesne patlatılmaz.
//
// Yükleme: attachNative / nativeFields / sealNative (src/dxfpass.js applyPassthrough). Yazma: writeNativeRec + nativeFinalize (src/ext/dxfpass.js).
// Belge verisi: doc._nat = { syms: {tutamaç: [tablo, ad]}, ds: {AD: DIMSTYLE çiftleri}, dsRec, ml: [MLINESTYLE], scales: [SCALE], canno }
import { transformEntity } from '../document.js';
import { contentHash } from '../dxfident.js';
import { recodeBody } from '../proxy/data.js';
import { STANDARD_MLSTYLE, mlineVertexPairs, mlineStyleOf, mlineStylePairs, mlineStyleFromPairs } from '../mline.js';
import { cannoOut, writeCanno } from './canno.js'; // CANNOSCALE
import { scaleListOf } from '../scalelist.js';
import { dimIsUnit } from '../units.js';
import { stylePtr } from './styledicts.js'; // dosya uyumu: stil sözlükleri
import { retextDim } from '../dimblock.js';
import { shownMeasures } from '../dim/measure.js';
import { dimStyleRecords, dimStylePairs, DXF_CODES, LATE_CODES } from '../dimstyle.js';
import { lateOf, LATE_PAIR, LATE_KEY } from '../dim/dxfref.js';

const R2D = 180 / Math.PI, D2R = Math.PI / 180;
export const NATIVE_TYPES = new Set(['DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'LEADER', 'MLINE']);
const DIMS = new Set(['DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION']);
/** Kayıp raporu: writeNativeRec bu nesneyi kendi türüyle mi yazar (aynı koşullar; dwg: R2000 hattı) */
export function nativeKept(e, dwg = false) {
  const sp = NATIVE_TYPES.has(e?.type) && !e._native ? split(e._pass?.rec) : null;
  if (!sp || (dwg && e.type !== 'DIMENSION' && e.type !== 'LEADER')) return false;
  return !(e._xf && !isId(e._xf)) || (extZ(sp.subs).flat && isSimilar(e._xf));
}
export const isNativeDim = (t) => DIMS.has(t);
const up = (s) => String(s ?? '').trim().toUpperCase();
const hx = (v) => up(v).replace(/^0+/, '');
const fnum = (v) => { const n = Number(v) || 0; return Number.isInteger(n) ? n.toFixed(1) : String(+n.toPrecision(15)); };
const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
export const decU = (s) => String(s ?? '').replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const MAX_NAMED = 1000; // dosyadan okunan stil / ölçek sayısı sınırı

/** Kaydı alt sınıflara böl: {common (AcDbEntity), subs (ilk özel 100'den itibaren)} ya da null */
function split(rec) {
  if (!Array.isArray(rec)) return null;
  const ai = rec.findIndex((t) => t[0] === 100 && String(t[1]).trim() === 'AcDbEntity');
  if (ai < 0) return null;
  let k = ai + 1; while (k < rec.length && rec[k][0] !== 100) k++;
  return k < rec.length ? { common: rec.slice(ai + 1, k), subs: rec.slice(k) } : null;
}
const first = (pairs, code, from = 0, to = pairs.length) => { for (let i = from; i < to; i++) if (pairs[i][0] === code) return pairs[i][1]; return undefined; };
function subRange(pairs, name) {
  const s = pairs.findIndex((t) => t[0] === 100 && String(t[1]).trim() === name);
  if (s < 0) return null;
  let e = s + 1; while (e < pairs.length && pairs[e][0] !== 100) e++;
  return [s, e];
}
function pointAt(pairs, code, from = 0, to = pairs.length) {
  for (let i = from; i < to; i++) if (pairs[i][0] === code) {
    const p = { x: Number(pairs[i][1]) || 0, y: 0, z: 0 };
    if (pairs[i + 1]?.[0] === code + 10) p.y = Number(pairs[i + 1][1]) || 0;
    if (pairs[i + 2]?.[0] === code + 20) p.z = Number(pairs[i + 2][1]) || 0;
    return p;
  }
  return null;
}
const extZ = (subs) => { const p = pointAt(subs, 210); return p ? { z: p.z, flat: Math.hypot(p.x, p.y) < 1e-6 && Math.abs(p.z) > 0.5 } : { z: 1, flat: true }; };

/** ACAD / DSTYLE geçersiz kılmaları (XDATA çiftlerinden): Map(DIMSTYLE grup kodu → değer dizgisi) */
export function dstyleOverrides(xd) {
  const m = new Map();
  let acad = false, on = false, code = null;
  for (const [c, v] of xd || []) {
    if (c === 1001) { acad = up(v) === 'ACAD'; on = false; code = null; continue; }
    if (!acad) continue;
    if (!on) { if (c === 1000 && up(v) === 'DSTYLE') { on = true; code = null; } continue; }
    if (c === 1002) { if (String(v).includes('}')) on = false; continue; }
    if (code == null) { if (c === 1070) code = parseInt(v, 10); } else { m.set(code, String(v)); code = null; }
  }
  return m;
}
/** DSTYLE'a tek değişken yazar (varsa değiştirir, yoksa ekler); yeni çift dizisi döner */
export function setDstyle(xd, code, pair) {
  const out = (xd || []).map((p) => [...p]);
  let i = out.findIndex((p) => p[0] === 1001 && up(p[1]) === 'ACAD');
  const fresh = [[1000, 'DSTYLE'], [1002, '{'], [1070, String(code)], pair, [1002, '}']];
  if (i < 0) { out.push([1001, 'ACAD'], ...fresh); return out; }
  const acad = i;
  for (i++; i < out.length && out[i][0] !== 1001; i++) {
    if (out[i][0] !== 1000 || up(out[i][1]) !== 'DSTYLE') continue;
    let k = i + 1; if (out[k]?.[0] === 1002) k++;
    for (; k + 1 < out.length && out[k][0] === 1070; k += 2) if (parseInt(out[k][1], 10) === code) { out[k + 1] = pair; return out; }
    out.splice(k, 0, [1070, String(code)], pair);
    return out;
  }
  out.splice(acad + 1, 0, ...fresh);
  return out;
}

// ---------------------------------------------------------------- yükleme

const SNAP = ['text', 'styleName', 'name', 'measurement', 'definitionPoint', 'textPoint', 'vertices', 'horizontalDirection', 'offsetFromBlock', 'offsetFromAnnotation', 'justification', 'scale', 'flags'];
const clone = (v) => (v == null || typeof v !== 'object' ? v : structuredClone(v));

/** libredwg-web'in vermediği ölçü (ARC_DIMENSION, LARGE_RADIAL_DIMENSION): kayıttan nesne alanları; *D bloğu yoksa null */
export function nativeFields(type, rec, blocks) {
  const sp = split(rec);
  if (!sp || !DIMS.has(type) || type === 'DIMENSION') return null;
  const s = sp.subs, base = subRange(s, 'AcDbDimension');
  if (!base) return null;
  const name = first(s, 2, ...base);
  // blok yoksa: VoltCAD'in yay uzunluğu ölçüsü (dxfcompat kendi nesnesini geri kurdu, bloğunu sildi) ya da grafiği olmayan ölçü
  if (!name || !blocks?.has?.(String(name))) return null;
  const o = { name: String(name), definitionPoint: pointAt(s, 10, ...base), textPoint: pointAt(s, 11, ...base), dimensionType: parseInt(first(s, 70, ...base), 10) || 0,
    text: decU(first(s, 1, ...base) ?? ''), styleName: decU(first(s, 3, ...base) ?? 'Standard'), measurement: Number(first(s, 42, ...base)) || 0 };
  const r = subRange(s, type === 'ARC_DIMENSION' ? 'AcDbArcDimension' : 'AcDbRadialDimensionLarge') || [base[1], s.length];
  const K = type === 'ARC_DIMENSION' ? ['arcStart', 'arcEnd', 'arcCenter'] : ['overrideCenter', 'jogPoint', 'chordPoint'];
  [13, 14, 15].forEach((c, i) => { const p = pointAt(s, c, ...r); if (p) o[K[i]] = p; });
  return o;
}

/** Ölçü değişkenleri (DSTYLE > stil): bloktaki değer yazısı ve LEADER oku için */
function dimVars(e, styles) {
  // VoltCAD'in kendi ölçüsünde stil adı geri konmuştur; değerler dosyadaki kayıttadır (VOLTCAD_n, _dsrec)
  const st = styles?.get(up(e._dsrec)) || styles?.get(up(e.styleName)) || {}, ov = dstyleOverrides(e._pass?.xd);
  const v = (code, k, d) => { const x = Number(ov.get(code) ?? st[k]); return Number.isFinite(x) ? x : d; };
  const sep = Number(ov.get(278) ?? NaN), raw = st.DIMDSEP;
  const ch = Number.isFinite(sep) && sep > 0 ? String.fromCharCode(sep) : typeof raw === 'string' ? raw : Number(raw) > 0 ? String.fromCharCode(Number(raw)) : '';
  const o = { dec: v(271, 'DIMDEC', -1), lfac: Math.abs(v(144, 'DIMLFAC', 1)) || 1, scale: v(40, 'DIMSCALE', 1), asz: v(41, 'DIMASZ', 2.5) };
  if (ch === ',' || ch === '.') o.sep = ch;
  const lu = v(277, 'DIMLUNIT', 2);
  const D = (k, d) => v(DXF_CODES[k], k, d), zin = D('DIMZIN', 0), rnd = D('DIMRND', 0);
  if (dimIsUnit(lu)) o.lunit = lu;
  if (o.lunit || zin & 4) o.zin = zin;
  if (rnd > 0) o.rnd = rnd;
  if (D('DIMLIM', 0)) o.lim = [D('DIMTP', 0), D('DIMTM', 0)];
  if (D('DIMALT', 0)) {
    const u = D('DIMALTU', 2);
    o.alt = { k: D('DIMALTF', 1 / 25.4), dec: D('DIMALTD', 3), rnd: D('DIMALTRND', 0), zin: D('DIMALTZ', 0), lunit: { 6: 4, 7: 5, 8: 2 }[u] || u };
  }
  return o;
}

/** Nesneye yerel kayıt bağlar (e._pass kurulmuş olmalı). ctx: {styles: Map(AD → libredwg DIMSTYLE), nat} */
export function attachNative(e, rec, ctx) {
  const sp = e._native ? null : split(rec);
  if (!sp) return false;
  e._pass.rec = rec;
  if (e.type !== 'MLINE') { e._pass.dd = dimVars(e, ctx?.styles); return true; }
  const s = sp.subs, nat = ctx?.nat;
  const nm = nat?.syms?.[hx(first(s, 340))]?.[1] || decU(first(s, 2) ?? '');
  const st = (nat?.ml || []).find((x) => up(x.name) === up(nm)), nl = parseInt(first(s, 73), 10) || 0;
  if (st && (!nl || st.els.length === nl)) e._mls = structuredClone(st);
  // köşe parametreleri: libredwg-web DXF okumasında boş geliyor
  const V = [];
  for (let i = 0; i < s.length; i++) {
    const [c, v] = s[i];
    if (c === 11) V.push({ lines: [] });
    const cur = V[V.length - 1], ln = cur?.lines[cur.lines.length - 1];
    if (!cur) continue;
    if (c === 12) cur.d = pointAt(s, 12, i); else if (c === 13) cur.m = pointAt(s, 13, i);
    else if (c === 74) cur.lines.push({ segmentParams: [], areaFillParams: [] });
    else if (c === 41 && ln) ln.segmentParams.push(Number(v) || 0);
    else if (c === 42 && ln) ln.areaFillParams.push(Number(v) || 0);
  }
  (e.vertices || []).forEach((v, i) => {
    const q = V[i];
    if (!v?.vertex || !q) return;
    if (q.lines.length) v.lines = q.lines;
    if (q.d) v.vertexDirection = q.d;
    if (q.m) v.miterDirection = q.m;
  });
  return true;
}

/** Yükleme sonunda (bütün kancalardan sonra) alan görüntüsü: hangi alanın değiştiği buna göre bulunur */
export function sealNative(e) {
  const p = e._pass;
  if (!p?.rec) return;
  if (e._native) { delete p.rec; delete p.dd; return; } // VoltCAD ölçüsü: kendi alanlarından yazılır
  const s = {};
  for (const k of SNAP) if (e[k] !== undefined) s[k] = clone(e[k]);
  p.snap = s;
  if (e.type === 'LEADER') p.h0 = hx(e.handle);
}

// ---------------------------------------------------------------- yazma

const states = new WeakMap();
const stateOf = (w) => { let s = states.get(w); if (!s) { s = { names: new Set(), mlPend: [], ds: new Set(), stats: { native: 0, changed: 0, blocks: 0, inserted: 0 } }; states.set(w, s); } return s; };
export const nativeStats = (w) => stateOf(w).stats;

const FLIP = [-1, 0, 0, 1, 0, 0];
const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const norm360 = (a) => { const r = ((a % 360) + 360) % 360; return r > 360 - 1e-10 || r < 1e-10 ? 0 : r; };

/** Ölçü gövdesine dönüşüm uygular (pairs yerinde). M: WCS matrisi (düzgün ölçek + döndürme + ayna + taşıma) */
export function transformDimPairs(type, pairs, M) {
  const { z } = extZ(pairs), O = z < 0 ? mul(FLIP, mul(M, FLIP)) : M; // OCS noktaları (11, 16) ve açılar
  const det = M[0] * M[3] - M[1] * M[2], sc = Math.sqrt(Math.abs(det)) || 1, mir = det < 0;
  const put = (i, m) => {
    const code = pairs[i][0], hy = pairs[i + 1]?.[0] === code + 10, x = Number(pairs[i][1]) || 0, y = hy ? Number(pairs[i + 1][1]) || 0 : 0;
    pairs[i] = [code, fnum(m[0] * x + m[2] * y + m[4])];
    if (hy) pairs[i + 1] = [code + 10, fnum(m[1] * x + m[3] * y + m[5])];
  };
  const phi = (a) => Math.atan2(O[1] * Math.cos(a) + O[3] * Math.sin(a), O[0] * Math.cos(a) + O[2] * Math.sin(a));
  const base = subRange(pairs, 'AcDbDimension'), kind = (parseInt(first(pairs, 70, ...(base || [])), 10) || 0) & 15;
  const angular = type === 'DIMENSION' && (kind === 2 || kind === 5), ord = type === 'DIMENSION' && kind === 6;
  // 51: OCS X eksenine göre yatay yön (açı işareti ters). Koordinat ölçüsünde ölçülen eksen bununla belirlenir. Ayna iki ekseni
  // birlikte sağ elli tutamaz: Y ölçüsünde (70'te 64 yok) Y ekseni izlenir, yoksa değer işaret değiştirir (document.js transformEntity ile aynı)
  const ax = ord && !((parseInt(first(pairs, 70, ...(base || [])), 10) || 0) & 64) ? Math.PI / 2 : 0;
  const hdir = (v) => norm360(-(phi(-v * D2R + ax) - ax) * R2D);
  let sub = '', saw51 = false;
  for (let i = 0; i < pairs.length; i++) {
    const [c, v] = pairs[i];
    if (c === 100) { sub = String(v).trim(); continue; }
    if (sub === 'AcDbDimension') {
      if (c === 10) put(i, M); else if (c === 11) put(i, O);
      else if (c === 42 && !angular) pairs[i] = [42, fnum((Number(v) || 0) * sc)];
      else if (c === 53 && mir) pairs[i] = [53, fnum(norm360(-(Number(v) || 0)))];
      else if (c === 51 && ord) { saw51 = true; pairs[i] = [51, fnum(hdir(Number(v) || 0))]; }
      continue;
    }
    if (c >= 13 && c <= 17) put(i, c === 16 && sub === 'AcDb2LineAngularDimension' ? O : M);
    else if (c === 40 && /^AcDb(Radial|Diametric)Dimension(Large)?$/.test(sub)) pairs[i] = [40, fnum((Number(v) || 0) * sc)];
    else if (c === 50 && sub === 'AcDbAlignedDimension') pairs[i] = [50, fnum(norm360(phi((Number(v) || 0) * D2R) * R2D))];
    else if (c === 52 && mir) pairs[i] = [52, fnum(norm360(-(Number(v) || 0)))];
    else if ((c === 40 || c === 41) && sub === 'AcDbArcDimension') { const a = phi(Number(v) || 0); pairs[i] = [c, fnum(a < 0 ? a + 2 * Math.PI : a)]; }
  }
  const r = subRange(pairs, 'AcDbAlignedDimension');
  if (r && kind === 0 && first(pairs, 50, ...r) === undefined && norm360(phi(0) * R2D) !== 0) pairs.splice(r[1], 0, [50, fnum(norm360(phi(0) * R2D))]);
  if (ord && !saw51 && hdir(0) !== 0) {
    let at = -1; for (let i = base[0] + 1; i < base[1]; i++) if (pairs[i][0] === 3) { at = i; break; }
    pairs.splice(at < 0 ? base[1] : at, 0, [51, fnum(hdir(0))]);
  }
  if (mir && type === 'ARC_DIMENSION') { // yay saat yönünün tersine ölçülür: uçlar ve açılar yer değiştirir
    const q = subRange(pairs, 'AcDbArcDimension');
    const at = (c) => { for (let k = q[0] + 1; k < q[1]; k++) if (pairs[k][0] === c) return k; return -1; };
    const swap = (a, b, n) => { const i = at(a), j = at(b); if (i < 0 || j < 0) return; for (let k = 0; k < n; k++) { const t = pairs[i + k][1]; pairs[i + k] = [pairs[i + k][0], pairs[j + k][1]]; pairs[j + k] = [pairs[j + k][0], t]; } };
    if (q) { swap(13, 14, 3); swap(16, 17, 3); swap(40, 41, 1); }
  }
  return sc;
}

const setSub = (pairs, sub, code, v) => {
  const r = subRange(pairs, sub);
  if (!r) return;
  for (let i = r[0] + 1; i < r[1]; i++) if (pairs[i][0] === code) { pairs[i] = [code, v]; return; }
  pairs.splice(r[1], 0, [code, v]);
};
const setPt = (pairs, code, p) => {
  const i = pairs.findIndex((q) => q[0] === code);
  if (i < 0) { pairs.push([code, fnum(p.x)], [code + 10, fnum(p.y)], [code + 20, fnum(p.z)]); return; }
  pairs[i] = [code, fnum(p.x)];
  if (pairs[i + 1]?.[0] === code + 10) pairs[i + 1] = [code + 10, fnum(p.y)];
};
const samePt = (a, b) => (!a && !b) || (!!a && !!b && near(a.x, b.x) && near(a.y, b.y));
const isId = (m) => near(m[0], 1) && near(m[3], 1) && near(m[1], 0) && near(m[2], 0) && near(m[4], 0) && near(m[5], 0);
/** Düzgün benzerlik dönüşümü mü (eşit ölçek, kayma yok)? Değilse ölçünün ölçülen değeri anlamını yitirir → patlatılır */
const isSimilar = (m) => { const a = Math.hypot(m[0], m[1]), b = Math.hypot(m[2], m[3]); return a > 1e-12 && Math.abs(a - b) <= 1e-6 * Math.max(a, b) && Math.abs(m[0] * m[2] + m[1] * m[3]) <= 1e-6 * a * b; };

/** Bloğun içindeki nesnelerin uzantı sözlüğü yazılmaz (ölçü blokları sonlandırıcılardan sonra yazılır) */
const plain = (x) => (x?._pass?.xdict ? { ...x, _pass: { ...x._pass, xdict: undefined, objs: undefined } } : x);

/** Ölçü bloğu: değişmemişse özgün adıyla (yamada kaynağın bloğu kalır), değişmişse dönüştürülmüş kopya. Dönüş: ad ya da null */
function dimBlockFor(e, w, st, { M, sc, retext, prefix = null }) {
  const b = w.doc.blocks.get(e.name);
  if (!b?.entities?.length) return null;
  if (!M && !retext && !prefix && !st.names.has(e.name)) {
    st.names.add(e.name);
    (w.dimReuse ||= new Set()).add(e.name);
    w.addBlock(e.name, b.entities.map(plain));
    return e.name;
  }
  const ents = structuredClone(b.entities.filter(Boolean).map(plain));
  for (const x of ents) { delete x.handle; delete x.uid; for (const a of x.attribs || []) if (a) { delete a.handle; delete a.uid; } }
  const p = e._pass, sn = p?.snap || {}, { m0, m } = shownMeasures(e);
  if (retext || (M && !near(sc, 1))) retextDim(ents, { text: sn.text ?? '', m: m0 }, { text: typeof e.text === 'string' ? e.text : '', m }, p?.dd);
  if (M) for (const x of ents) transformEntity(x, M);
  const name = w.dimName(prefix || 'D');
  w.addBlock(name, ents);
  st.stats.blocks++;
  return name;
}

const COMMON = new Set([5, 6, 8, 48, 62, 67, 100, 330, 370, 420, 430, 440]);
const PROXY = new Set([92, 160, 310]); // vekil grafik: nesne değişince geçersiz

/**
 * registerDxfWriter: yerel kaydı olan ölçü / LEADER / MLINE'ı kendi türüyle yazar. resolve(v, w): kaynak tutamaç → yazılan tutamaç ya da null.
 * DWG R2000 hattında (w.opts.dwg) MLINE patlatılır, yay uzunluğu / kırıklı yarıçap ölçüsü bloğunun eklemesi olur (kayıp raporunda).
 */
export function writeNativeRec(e, owner, w, resolve) {
  const p = e?._pass, sp = p?.rec && NATIVE_TYPES.has(e.type) && !e._native ? split(recodeBody(e.type, p.rec, 'AC1018')) : null; // Ü2.7: varlık grafiği (160 → 92)
  if (!sp) return false;
  const dwg = !!w.opts?.dwg, st = stateOf(w), sn = p.snap || {};
  let subs = sp.subs.map((x) => [...x]);
  const changed = !(p.sig && contentHash(e) === p.sig);
  if (DIMS.has(e.type)) {
    const M = e._xf && !isId(e._xf) ? e._xf : null;
    if (M && (!extZ(subs).flat || !isSimilar(M))) return false; // eğik düzlem ya da eşit olmayan ölçek: patlatılır
    const sc = M ? Math.sqrt(Math.abs(M[0] * M[3] - M[1] * M[2])) || 1 : 1;
    const txt = typeof e.text === 'string' ? e.text : '', retext = txt !== (sn.text ?? '');
    if (dwg && e.type !== 'DIMENSION') {
      const name = dimBlockFor(e, w, st, { M, sc, retext, prefix: 'U' });
      if (!name) return false;
      w.common('INSERT', e, owner, 'AcDbBlockReference');
      w.out.s(2, name); w.out.pt(10, { x: 0, y: 0, z: 0 });
      st.stats.inserted++;
      return true;
    }
    const name = dimBlockFor(e, w, st, { M, sc, retext });
    if (name) setSub(subs, 'AcDbDimension', 2, name);
    else { const r = subRange(subs, 'AcDbDimension'); if (r) subs = subs.filter((x, i) => !(x[0] === 2 && i > r[0] && i < r[1])); }
    if (retext) setSub(subs, 'AcDbDimension', 1, txt === '<>' ? '' : txt);
    if (e.styleName && e.styleName !== sn.styleName) setSub(subs, 'AcDbDimension', 3, e.styleName);
    if (e.definitionPoint && !samePt(e.definitionPoint, sn.definitionPoint)) setPt(subs, 10, e.definitionPoint);
    if (e.textPoint && !samePt(e.textPoint, sn.textPoint)) setPt(subs, 11, e.textPoint);
    if (M) {
      if (e.handle != null) (w.dimMoved ||= new Set()).add(hx(e.handle));
      transformDimPairs(e.type, subs, M);
      const ds = p.dd?.scale;
      if (!near(sc, 1) && ds > 0) (w.dimXd ||= new WeakMap()).set(e, setDstyle(p.xd, 40, [1040, fnum(ds * sc)])); // yazı ve ok boyu ekrandaki gibi büyür
    }
  } else if (e.type === 'LEADER') {
    if (!extZ(subs).flat && changed) return false;
    subs = leaderSubs(e, subs, sn, w, resolve, p);
  } else {
    if (dwg) return false;
    subs = mlineSubs(e, subs, sn, w, st, changed);
    if (!subs) return false;
  }
  if (e.type !== 'MLINE') { (w.dimKept ||= new WeakSet()).add(e); const n = first(subs, 3); if (n != null) st.ds.add(String(n)); }
  const a = w.out.a, start = a.length;
  w.common(e.type, e, owner, null);
  const put = (c, v) => {
    if (v && typeof v === 'object') { a.push([c, v.abs]); return; }
    if ((c >= 320 && c <= 369) || (c >= 390 && c <= 399)) { const r = resolve(v, w); if (r) a.push([c, r]); return; }
    a.push([c, w.enc(v)]);
  };
  for (const [c, v] of sp.common) if (!COMMON.has(c) && c !== 102 && !(changed && PROXY.has(c))) put(c, v);
  for (const [c, v] of subs) put(c, v);
  st.stats.native++;
  if (changed) st.stats.changed++;
  // libredwg-web'in ENTITIES okumasını kesebilecek tür: kayıt ENTITIES sonuna
  if (e.type === 'LARGE_RADIAL_DIMENSION' && !w.inBlockDef) (w.tail ||= new WeakSet()).add(a[start]);
  return true;
}

function leaderSubs(e, subs, sn, w, resolve, p) {
  const hd = e.horizontalDirection, h0 = sn.horizontalDirection, L = (v) => Math.hypot(v?.x || 0, v?.y || 0);
  const sc = L(h0) > 1e-9 && L(hd) > 1e-9 ? L(hd) / L(h0) : 1; // yön vektörü nesneyle birlikte ölçeklenir
  const V = (e.vertices || []).filter((v) => v && Number.isFinite(v.x) && Number.isFinite(v.y)), V0 = sn.vertices || [];
  if (V.length >= 2 && (V.length !== V0.length || V.some((v, i) => !samePt(v, V0[i])))) {
    const at = subs.findIndex((q) => q[0] === 10);
    subs = subs.filter((q) => q[0] !== 10 && q[0] !== 20 && q[0] !== 30);
    const pts = V.flatMap((v) => [[10, fnum(v.x)], [20, fnum(v.y)], [30, fnum(v.z)]]);
    const ni = subs.findIndex((q) => q[0] === 76);
    if (ni >= 0) { subs[ni] = [76, String(V.length)]; subs.splice(ni + 1, 0, ...pts); } else subs.splice(at < 0 ? subs.length : at, 0, [76, String(V.length)], ...pts);
  }
  if (hd && !samePt(hd, h0)) { const n = L(hd) || 1; setPt(subs, 211, { x: hd.x / n, y: hd.y / n, z: 0 }); }
  if (e.offsetFromBlock && !samePt(e.offsetFromBlock, sn.offsetFromBlock)) setPt(subs, 212, e.offsetFromBlock);
  if (e.offsetFromAnnotation && !samePt(e.offsetFromAnnotation, sn.offsetFromAnnotation)) setPt(subs, 213, e.offsetFromAnnotation);
  if (!near(sc, 1)) {
    for (const q of subs) if (q[0] === 40 || q[0] === 41) q[1] = fnum((Number(q[1]) || 0) * sc);
    if (p.dd?.scale > 0) (w.dimXd ||= new WeakMap()).set(e, setDstyle(p.xd, 40, [1040, fnum(p.dd.scale * sc)]));
  }
  if (e.styleName && e.styleName !== sn.styleName) setSub(subs, 'AcDbLeader', 3, e.styleName);
  const ai = subs.findIndex((q) => q[0] === 340); // bağlı yazı / blok silindiyse ya da nesne kopyaysa kılavuz yazısız olur (73 = 3)
  if (ai >= 0 && ((p.h0 && hx(e.handle) !== p.h0) || !resolve(subs[ai][1], w))) { // kopyada bağlı yazı özgün kılavuzundur: iki kılavuz aynı yazıya bağlanmaz
    subs.splice(ai, 1); const k = subs.findIndex((q) => q[0] === 73); if (k >= 0) subs[k] = [73, '3']; }
  return subs;
}

function mlineSubs(e, subs, sn, w, st, changed) {
  const stl = mlineStyleOf(e), { h, name } = mlineStyleHandle(w, st, stl);
  if (!h) return null;
  subs = subs.filter((q) => q[0] !== 340 && q[0] !== 2);
  subs.splice(subs.findIndex((q) => q[0] === 100) + 1, 0, [2, name], [340, { abs: h }]);
  const geo = changed && (JSON.stringify(e.vertices) !== JSON.stringify(sn.vertices) || !near(e.scale ?? 1, sn.scale ?? 1) || e.justification !== sn.justification || e.flags !== sn.flags);
  if (!geo) return subs;
  const V = mlineVertexPairs(e, { num: fnum });
  if (!V) return null;
  const cut = subs.findIndex((q) => q[0] === 11);
  if (cut >= 0) subs = subs.slice(0, cut);
  const set = (c, v) => { const i = subs.findIndex((q) => q[0] === c); if (i >= 0) subs[i] = [c, v]; else subs.push([c, v]); };
  set(40, fnum(e.scale ?? 1)); set(70, String(e.justification | 0)); set(71, String((e.flags | 0) | 1)); set(72, String(V.filter((q) => q[0] === 11).length)); set(73, String(stl.els.length));
  const p0 = pointAt(V, 11);
  if (p0) setPt(subs, 10, p0);
  subs.push(...V);
  return subs;
}

// ---------------------------------------------------------------- nesne sözlükleri (MLINESTYLE, SCALE)

const objSection = (w) => w.find((p, i) => p[0] === 0 && p[1] === 'SECTION' && w.P[i + 1]?.[1] === 'OBJECTS');
/** Kök sözlük girdisindeki sözlük: {s, e, h} ya da null */
function nodDict(w, key) {
  const { P } = w, os = objSection(w);
  if (os < 0) return null;
  const ri = w.find((p) => p[0] === 0 && p[1] === 'DICTIONARY', os);
  let h = null;
  for (let i = ri + 1; i < P.length && P[i][0] !== 0; i++) if (P[i][0] === 3 && up(P[i][1]) === key) { h = P[i + 1]?.[1]; break; }
  if (!h) return null;
  for (let i = os; i < P.length; i++) if (P[i][0] === 0 && P[i][1] === 'DICTIONARY' && P[i + 1]?.[1] === h) { let e = i + 1; while (e < P.length && P[e][0] !== 0) e++; return { s: i, e, h }; }
  return null;
}
function dictEntries(w, key) {
  const m = new Map(), d = nodDict(w, key);
  if (d) for (let i = d.s + 1; i < d.e; i++) if (w.P[i][0] === 3 && w.P[i + 1]) m.set(up(decU(w.P[i][1])), w.P[i + 1][1]);
  return m;
}
const mlineStyles = (w) => (w._mlStyles ||= dictEntries(w, 'ACAD_MLINESTYLE'));
/** Stilin yazılan tutamacı; yoksa tutamaç ayrılır, kayıt sonlandırıcıda eklenir (varlık yazımı sürerken P'nin sırası bozulmasın) */
function mlineStyleHandle(w, st, s) {
  const m = mlineStyles(w), defs = (w._mlDefs ||= new Map([...(w.doc?._nat?.ml || []), ...(w.doc?._nat?.ml?.some((x) => up(x.name) === 'STANDARD') ? [] : [STANDARD_MLSTYLE])].map((x) => [up(x.name), x])));
  let k = up(s.name), n = 1;
  // yapıştırılan nesnenin aynı adlı ama başka tanımlı stili: kendi adıyla eklenir (eleman sayısı nesneyle tutmalı)
  while (defs.has(k) && mlKey(defs.get(k)) !== mlKey(s)) k = up(`${s.name}_${++n}`);
  if (n > 1) s = { ...s, name: `${s.name}_${n}` };
  if (!defs.has(k)) defs.set(k, s);
  if (!m.has(k)) { const h = w.H(); m.set(k, h); st.mlPend.push([h, s]); }
  return { h: m.get(k), name: s.name };
}
const mlKey = (s) => JSON.stringify([s.flags | 0, s.fill ?? 256, s.fillTc ?? null, s.sa ?? 90, s.ea ?? 90, s.els.map((e) => [e.o, e.c ?? 256, e.tc ?? null, up(e.lt || 'BYLAYER')])]);
/** Şablonun hazır stil kaydı (Standard) kaynaktakinden farklıysa kaynağın tanımını alır */
function syncMlineStyle(w, s) {
  const { P } = w, h = mlineStyles(w).get(up(s.name)), at = h ? w.find((p, i) => p[0] === 0 && p[1] === 'MLINESTYLE' && (P[i + 1]?.[1] === h)) : -1;
  if (at < 0) return;
  let a = at + 1; while (a < P.length && P[a][0] !== 0 && !(P[a][0] === 100 && P[a][1] === 'AcDbMlineStyle')) a++;
  let b = a; while (b < P.length && P[b][0] !== 0) b++;
  if (b > a) P.splice(a, b - a, ...mlineStylePairs(s, { num: fnum, enc: w.enc }));
}
/** Sözlüğe yeni nesne: girdi + OBJECTS sonuna kayıt */
function addToDict(w, key, name, type, pairs, h) {
  const d = nodDict(w, key);
  if (!d) return false;
  const { P } = w;
  P.splice(d.e, 0, [3, w.enc(name)], [350, h]);
  P.splice(w.find((p) => p[0] === 0 && p[1] === 'ENDSEC', objSection(w)), 0, [0, type], [5, h], [102, '{ACAD_REACTORS'], [330, d.h], [102, '}'], [330, d.h], ...pairs);
  return true;
}

/** Kaynakta tanımlı sembolün (tablo kaydı, MLINESTYLE, SCALE) yazılan tutamacı; sembol değilse undefined, yazılmadıysa null */
export function symbolHandle(h, w) {
  const s = w.doc?._nat?.syms?.[h];
  if (!s) return undefined;
  const [tab, name] = s, nu = up(name), eu = up(w.enc ? w.enc(name) : name);
  if (tab === 'MLINESTYLE') return mlineStyles(w).get(nu) ?? null;
  if (tab === 'SCALE') return scaleHandles(w).get(nu) ?? null;
  if (tab[0] === '*') return stylePtr(h, w);
  const c = (w._symCache ||= new Map()), key = tab + '|' + nu;
  if (c.has(key)) return c.get(key);
  const { s: a, e: b } = w.tableRange(tab);
  if (a < 0) return null;
  for (let i = a + 1; i < b; i++) {
    if (w.P[i][0] !== 0 || w.P[i][1] !== tab) continue;
    let hh = null, nm = null;
    for (let k = i + 1; k < b && w.P[k][0] !== 0 && nm == null; k++) { if (!hh && (w.P[k][0] === 5 || w.P[k][0] === 105)) hh = w.P[k][1]; else if (w.P[k][0] === 2) nm = up(w.P[k][1]); }
    if (hh && (nm === nu || nm === eu)) { c.set(key, hh); return hh; }
  }
  return null;
}

const scaleKey = (s) => up(s.name);
/** Yazılacak ölçekler (ad → tutamaç): belgenin listesi + kaynakta olup nesnelerin bağlam verisinin başvurdukları. Kayıtlar sonlandırıcıda */
export function scaleHandles(w) {
  if (w._scaleH) return w._scaleH;
  const m = (w._scaleH = new Map()), doc = w.doc, src = doc?._nat?.scales || [];
  w._scalePend = [];
  const cn = w.opts?.dwg ? null : cannoOut(doc); // CANNOSCALE'in adı listede bulunmalı
  const own = Array.isArray(doc?._scaleList) && doc._scaleList.length && JSON.stringify(doc._scaleList) !== doc?._nat?.autoList; // autoList: açılışta kurulan liste (annoctx.js addFileScale)
  const list = [...(own ? doc._scaleList : src.length || !cn ? src : scaleListOf(doc)), ...(cn ? [cn] : [])];
  const usedN = new Set(doc?._nat?.usedScales || []);
  const keys = new Set(src.map((s) => up(s.key)));
  let n = 0;
  for (const s of [...list, ...src.filter((x) => usedN.has(scaleKey(x)))].slice(0, MAX_NAMED)) {
    const k = scaleKey(s), paper = Number(s.paper), drawing = Number(s.drawing);
    if (!k || !(paper > 0) || !(drawing > 0) || m.has(k)) continue;
    const o = src.find((x) => scaleKey(x) === k), h = (o?.h && w.handles?.keep?.(o.h)) || w.H();
    let key = o?.key; if (!key) { do key = 'A' + n++; while (keys.has(up(key))); keys.add(up(key)); }
    m.set(k, h);
    if (o?.h) w.handles?.note?.(o.h, h);
    w._scalePend.push([key, h, [[100, 'AcDbScale'], [70, '0'], [300, w.enc(s.name)], [140, fnum(paper)], [141, fnum(drawing)], [290, near(paper, drawing) ? '1' : '0']]]);
  }
  return m;
}

/** registerDxfFinalizer (passFinalize'dan ÖNCE): ölçek listesi, MLINESTYLE kayıtları, ölçü stili değişkenleri (en son) */
export function nativeFinalize(w) {
  const doc = w.doc, nat = doc?._nat, st = stateOf(w);
  const canno = !w.opts?.dwg && !!cannoOut(doc);
  if (canno || nat?.scales?.length || (Array.isArray(doc?._scaleList) && doc._scaleList.length)) scaleHandles(w);
  for (const [key, h, pairs] of w._scalePend || []) addToDict(w, 'ACAD_SCALELIST', key, 'SCALE', pairs, h);
  for (const s of nat?.ml || []) { syncMlineStyle(w, s); mlineStyleHandle(w, st, s); }
  for (const [h, s] of st.mlPend) addToDict(w, 'ACAD_MLINESTYLE', s.name, 'MLINESTYLE', mlineStylePairs(s, { num: fnum, enc: w.enc }), h);
  st.mlPend = [];
  if (canno) (w.late ||= []).push(() => w.late.push(() => writeCanno(w, { nodDict, addToDict, scaleHandles }))); // kaynağın değişken sözlüğü (writeNod) yerleştikten sonra
  if (nat?.ds || st.ds.size) (w.last ||= []).push(() => { addMissingStyles(w, nat, st); if (nat?.ds) mergeDimStyles(w, nat); });
}

// ---------------------------------------------------------------- DIMSTYLE: VoltCAD'in yorumlamadığı değişkenler

const OWN_DS = [...Object.values(DXF_CODES), ...Object.values(LATE_CODES).filter((c) => c !== 70)];
const dsVal = (v) => { const s = String(v).trim(); return s !== '' && Number.isFinite(Number(s)) ? fnum(s) : s; };
/** R2007+ değişkeninin DXF yazımı: DIMJOGANG radyan, DIMFXL gerçel, ötekiler tamsayı (DIMTFILLCLR kaydın ikinci 70'idir) */
const CLR = 'DIMTFILLCLR', lateVal = (c, v) => (c === LATE_CODES.DIMJOGANG ? fnum((Number(v) * Math.PI) / 180) : c === LATE_CODES.DIMFXL ? v : String(Math.round(Number(v))));
const dsValues = (pairs) => { const o = {}; for (const [c, v] of pairs) if (OWN_DS.includes(c) && o[c] === undefined) o[c] = dsVal(v); return o; };
/** Belgedeki stil kayıtlarının VoltCAD değerleri: {AD: {kod: değer}} — yüklemedeki hâl doc._nat.dsRec'te; fark = kullanıcı değiştirdi */
export const dimStyleValues = (doc) => Object.fromEntries(dimStyleRecords(doc).map((r) => [up(r.name), { ...(r[CLR] !== undefined ? { [CLR]: String(r[CLR]) } : {}), ...dsValues([...dimStylePairs(r, [[2, '']], { ref: (k, n) => n }), ...Object.entries(LATE_CODES).filter(([k]) => r[k] !== undefined && k !== 'DIMTFILLCLR').map(([k, c]) => [c, String(r[k])])]) }]));

/** Yerel ölçülerin adını verdiği ama tabloda olmayan stiller (ör. yazıcının eski VOLTCAD_n kaydı): Standard kopyasıyla eklenir, değerler birleştirmede gelir */
function addMissingStyles(w, nat, st) {
  const { P } = w, { s, e } = w.tableRange('DIMSTYLE');
  if (s < 0 || !st.ds.size) return;
  const have = new Set();
  let tpl = null;
  for (let i = s + 1; i < e; i++) if (P[i][0] === 0 && P[i][1] === 'DIMSTYLE') { let j = i + 1; while (j < P.length && P[j][0] !== 0) j++; const r = P.slice(i, j), n = up(decU(first(r, 2))); have.add(n); if (!tpl || n === 'STANDARD') tpl = r; i = j - 1; }
  const recs = [];
  for (const n of st.ds) {
    const k = up(decU(n));
    if (!tpl || !k || have.has(k)) continue;
    have.add(k);
    recs.push(tpl.filter((p) => p[0] < 1000).map(([c, v]) => [c, c === 105 ? w.H() : c === 2 ? w.enc(decU(n)) : v]));
  }
  if (recs.length) w.addRecords('DIMSTYLE', recs);
}

/** Dosyadaki DIMSTYLE kayıtlarının değişkenleri (tolerans, birim biçimi, ok blokları, yazı konumu …) geri konur; VoltCAD'de değiştirilen değişken kazanır */
function mergeDimStyles(w, nat) {
  const vals = dimStyleValues(w.doc), late = (n) => (vals[n] || n === 'STANDARD' ? null : nat.ds[n]?.find((p) => p[0] === LATE_PAIR)); // stil tablosunda olmayan (VOLTCAD_n) kaydın R2007+ değerleri
  if (Object.keys(nat.ds).some(late)) w.ensureApp?.('VOLTCAD'); // tablo dizinlerinden önce
  const { P } = w, { s, e } = w.tableRange('DIMSTYLE');
  if (s < 0) return;
  const spots = [];
  for (let i = s + 1; i < e; i++) if (P[i][0] === 0 && P[i][1] === 'DIMSTYLE') { let j = i + 1; while (j < P.length && P[j][0] !== 0) j++; spots.push([i, j]); }
  for (const [i, j] of spots.reverse()) {
    const cur = P.slice(i, j), nm = up(decU(first(cur, 2))), src = nat.ds[nm];
    if (!src) continue;
    const base = nat.dsRec?.[nm], now = vals[nm], dirty = (c) => !!now && now[c] !== undefined && now[c] !== base?.[c] && cur.some((p) => p[0] === c);
    const out = cur.filter((p) => p[0] === 0 || p[0] === 105 || p[0] === 330 || p[0] === 100 || p[0] === 2);
    const seen = new Set();
    let n70 = 0;
    for (const [c, v] of src) {
      if (c === 70 && ++n70 === 2) { out.push([70, now?.[CLR] !== undefined && base?.[CLR] !== undefined && now[CLR] !== base[CLR] ? lateVal(70, now[CLR]) : v]); continue; }
      if (seen.has(c)) continue;
      seen.add(c);
      if (c >= 1000) continue; // LATE_PAIR: kaydın kendi XDATA'sında
      if (c >= 340 && c <= 344 && now && base && now[c] !== base[c]) { const own = cur.find((p) => p[0] === c); if (own && now[c]) out.push(own); continue; } // ok bloğu / yazı stili VoltCAD'de değişti
      if (!cur.some((p) => p[0] === c) && now?.[c] !== undefined && base?.[c] !== undefined && now[c] !== base[c]) { out.push([c, lateVal(c, now[c])]); continue; } // R2007+ değişkeni
      if (c >= 340 && c <= 347) { const h = symbolHandle(hx(v), w); if (h) out.push([c, h]); continue; }
      const own = dirty(c) ? cur.find((p) => p[0] === c) : null;
      out.push(own || [c, w.enc(v)]);
    }
    for (const c of OWN_DS) if (!seen.has(c) && dirty(c)) out.push(cur.find((p) => p[0] === c));
    const xi = cur.findIndex((p) => p[0] >= 1000);
    if (late(nm)) out.push([1001, 'VOLTCAD'], [1000, LATE_KEY], [1000, late(nm)[1]]);
    else if (xi >= 0) out.push(...cur.slice(xi));
    P.splice(i, j - i, ...out);
  }
}

/**
 * Ölçü stillerinin ve DSTYLE geçersiz kılmalarının başvurduğu adlı bloklar (ok blokları): yazıcı bunları da yazmalı,
 * yoksa ok başvurusu düşer.
 */
export function nativeBlockRefs(doc) {
  const out = new Set(), nat = doc?._nat;
  if (!nat?.syms) return [];
  const byH = (h) => { const s = nat.syms[hx(h)]; if (s?.[0] === 'BLOCK_RECORD' && doc.blocks.has(s[1]) && !/^\*/.test(s[1])) out.add(s[1]); };
  for (const r of Object.values(nat.ds || {})) for (const [c, v] of r) if (c >= 341 && c <= 344) byH(v);
  const one = (e) => { if (e?._pass?.rec && (!e._pass.nid || e._pass.nid === nat.id)) for (const [c, v] of e._pass.xd || []) if (c === 1005) byH(v); };
  for (const it of doc.items?.values?.() || []) one(it.e);
  for (const L of doc.layouts || []) for (const e of (L._doc ? [...L._doc.items.values()].map((x) => x.e) : L.entities || [])) one(e);
  for (const b of doc.blocks?.values?.() || []) for (const e of b?.entities || []) one(e);
  return [...out];
}

// ---------------------------------------------------------------- DXF taraması (scanDxfPass'ten)

/** OBJECTS / TABLES kayıtlarından belge verisi. objs: Map(tutamaç → çiftler), syms: tablo kayıtları, ds: DIMSTYLE çiftleri */
export function natFromScan(objs, syms, ds, nodH) {
  const nat = { syms, ds, ml: [], scales: [], canno: null };
  const val = (r, c) => first(r, c, 1);
  const entries = (h) => { const r = objs.get(h), m = new Map(); for (let i = 1; r && i + 1 < r.length; i++) if (r[i][0] === 3 && (r[i + 1][0] === 350 || r[i + 1][0] === 360)) m.set(hx(r[i + 1][1]), decU(r[i][1]).trim()); return m; };
  const sub = (h, key) => { for (const [k, n] of entries(h)) if (up(n) === key) return k; return null; };
  const sk = nodH ? entries(sub(nodH, 'ACAD_SCALELIST')) : new Map();
  for (const [h, r] of objs) {
    const t = up(r[0][1]);
    if (t === 'MLINESTYLE' && nat.ml.length < MAX_NAMED) {
      const s = mlineStyleFromPairs(r.map(([c, v]) => [c, c === 2 || c === 3 || c === 6 ? decU(v) : v]));
      if (s) { nat.ml.push(s); syms[h] = ['MLINESTYLE', s.name]; }
    } else if (t === 'SCALE' && nat.scales.length < MAX_NAMED) {
      const name = decU(String(val(r, 300) ?? '')).trim();
      if (name) { nat.scales.push({ h, key: sk.get(h) || '', name, paper: Number(val(r, 140)), drawing: Number(val(r, 141)) }); syms[h] = ['SCALE', name]; }
    }
  }
  // geçerli ek açıklama ölçeği: kök sözlük → AcDbVariableDictionary → CANNOSCALE (DICTIONARYVAR, 1)
  const vd = nodH && sub(nodH, 'ACDBVARIABLEDICTIONARY'), cv = vd && sub(vd, 'CANNOSCALE');
  if (cv && objs.get(cv)) nat.canno = decU(String(val(objs.get(cv), 1) ?? '')).trim() || null;
  return nat;
}
/** DIMSTYLE kaydı → saklanacak çiftler (ad, tutamaç, sahip, XDATA hariç) */
export function dimStyleBody(rec) {
  const o = [];
  let grp = false;
  for (let i = 1; i < rec.length; i++) {
    const [c, v] = rec[i];
    if (c >= 1000) { const v2 = lateOf(rec); if (v2) o.push([LATE_PAIR, v2]); break; }
    if (c === 102) { grp = String(v).trim().startsWith('{'); continue; }
    if (grp || c === 2 || c === 5 || c === 100 || c === 105 || c === 330 || c === 360) continue;
    o.push([c, String(v)]);
  }
  return o;
}
