// IMAGE / IMAGEDEF / IMAGEDEF_REACTOR / RASTERVARIABLES DXF 2004 yazımı (Ü2.4) — eklenti kancaları (registerDxfWriter / registerDxfFinalizer).
// DOM yok. Kayıt: src/ext/geomtools.js (WIPEOUT ile birlikte). Belge: docs/features/resimler.md
// Nesne düzeni: kök sözlük → ACAD_IMAGE_DICT → IMAGEDEF (yol, piksel boyutu; reaktörleri: sözlük + her resmin IMAGEDEF_REACTOR'ı);
// IMAGE 340 → IMAGEDEF, 360 → IMAGEDEF_REACTOR (sahibi IMAGE). Çerçeve ayarı: kök → ACAD_IMAGE_VARS → RASTERVARIABLES.
import { validImage, imgOrigin, imgU, imgV, clipPixels, clipOn, hasClip, keyholePath, isImageRef as isRaster, isSpaceBlock } from './image.js';

const states = new WeakMap(); // yazım bağlamı → durum
const up = (s) => String(s ?? '').trim().toUpperCase();
/**
 * Ters kırpmanın (290, R2010+) özgün biçimi: varlığın [0, TÜR] çifti → 71'den sonraki çiftler. DXF 2004'te bu grup yoktur; yazılan kayıt aynı
 * görünümü veren tek çokgeni taşır. Kaynak yaması R2010+ belgeye yazarken (src/dxf/patchwriter.js) bu biçimi kullanır.
 */
export const invertedClip = new WeakMap();

/** 71 / 91 / 14 / 24 grupları (IMAGE ve WIPEOUT ortak). a: Pairs.a; start: varlığın ilk çifti */
export function writeClip(out, e, start, { always = false } = {}) {
  const W = e.imageSize?.x || 1, H = e.imageSize?.y || 1;
  let raw = (e.clippingBoundaryPath || []).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y)).map((p) => [p.x, p.y]);
  let type = e.clippingBoundaryType === 1 || raw.length === 2 ? 1 : 2;
  if (raw.length < 2 || (always && (e.clipping === 0 || e.clipping === false))) { raw = [[-0.5, -0.5], [W - 0.5, H - 0.5]]; type = 1; }
  const emit = (path, ty) => {
    if (ty === 2) { const a = path[0], b = path[path.length - 1]; if (a[0] !== b[0] || a[1] !== b[1]) path = [...path, a]; }
    out.i(71, ty); out.i(91, path.length);
    for (const [x, y] of path) { out.f(14, x); out.f(24, y); }
  };
  // kapalı (OFF) ters kırpma da ters saklanır: yeniden açılınca dikdörtgenin içi değil dışı görünsün. Maskede (always) kapalı sınır tam çerçevedir
  const hole = (e.clipMode === 1 || e.clipMode === true) && (always ? e.clipping !== 0 && e.clipping !== false : hasClip(e)) ? clipPixels(e) : null;
  if (!hole) { emit(raw, type); return false; }
  const at = out.a.length;
  emit(raw, type); out.i(290, 1);
  invertedClip.set(start, out.a.splice(at));
  emit(keyholePath(W, H, hole), 2);
  return true;
}

/**
 * Tanım adlarının sahibi: başka çizimden gelen (yapıştırılan blok, dış referans) aynı adlı ama başka dosyayı gösteren resim, bu çizimin
 * tanımını ele geçirmesin. Bloklar modelden önce yazıldığı için öncelik yazım sırasıyla değil burada verilir.
 */
function reserveKeys(doc) {
  const own = new Map(), late = [], put = (d) => { const k = up(d.key || 'IMAGE'); if (!own.has(k)) own.set(k, d.path); };
  const one = (e, foreign) => { const d = isRaster(e) && e._idef; if (d) { if (d.h0 && !foreign) put(d); else late.push(d); } };
  for (const it of doc?.items?.values?.() || []) one(it?.e);
  for (const L of doc?.layouts || []) { if (L?._doc) for (const it of L._doc.items.values()) one(it?.e); else for (const e of L?.entities || []) one(e); }
  for (const [n, b] of doc?.blocks || []) if (!isSpaceBlock(n)) for (const e of b?.entities || []) one(e, !!(b._xref || b._xdep));
  for (const d of doc?._raster?.unused || []) if (d && d.path != null) put(d);
  late.forEach(put);
  return own;
}
function stateOf(w) {
  let st = states.get(w);
  if (!st) { st = { n: 0, defs: new Map(), reactors: [], own: reserveKeys(w.doc) }; states.set(w, st); }
  return st;
}
const handle = (w, h) => (h && w.handles?.keep?.(h)) || w.H();
/** Aynı ad + aynı yol = aynı tanım; başka yolla çakışan ad yeni ad alır */
function defFor(w, st, d) {
  const base = d.key || 'IMAGE';
  let key = base;
  for (let n = 2; ; n++) {
    const r = st.defs.get(up(key));
    if (r ? r.d.path === d.path : (st.own.get(up(key)) ?? d.path) === d.path) { if (r) return r; break; }
    key = `${base}_${n}`;
  }
  const r = { key, d, h: handle(w, d.h0), re: [] };
  st.defs.set(up(key), r);
  return r;
}

export function imageDxfWriter(e, owner, w) {
  if (!isRaster(e) || !e._idef || !validImage(e)) return false;
  const st = stateOf(w), out = w.out, at = out.a.length;
  const h = w.common('IMAGE', e, owner, 'AcDbRasterImage'), start = out.a[at];
  const def = defFor(w, st, e._idef), re = handle(w, e.imageDefReactorHandle);
  out.i(90, e.version || 0);
  out.pt(10, imgOrigin(e)); out.pt(11, imgU(e)); out.pt(12, imgV(e));
  out.f(13, e.imageSize.x); out.f(23, e.imageSize.y);
  out.raw(340, def.h); out.i(70, e.flags ?? 7); out.i(280, e.clipping ? 1 : 0);
  out.i(281, e.brightness ?? 50); out.i(282, e.contrast ?? 50); out.i(283, e.fade ?? 0); out.raw(360, re);
  writeClip(out, e, start);
  def.re.push(re); st.reactors.push([re, h]); st.n++;
  return true;
}

const CLASSES = [['IMAGE', 'AcDbRasterImage', '127', '1'], ['IMAGEDEF', 'AcDbRasterImageDef', '0', '0'], ['IMAGEDEF_REACTOR', 'AcDbRasterImageDefReactor', '1', '0'], ['RASTERVARIABLES', 'AcDbRasterVariables', '0', '0']];

/** Tanımlar, sözlük, reaktörler, ayar nesnesi ve CLASS kayıtları */
export function imageDxfFinalizer(w) {
  const R = w.doc?._raster || null, unused = (R?.unused || []).filter((d) => d && d.path != null);
  if (!states.get(w)?.n && !unused.length && !R?.vars) return;
  const st = stateOf(w), P = w.P;
  for (const d of unused) defFor(w, st, d);
  const os = w.find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'OBJECTS');
  const root = os < 0 ? -1 : w.find((p) => p[0] === 0 && p[1] === 'DICTIONARY', os);
  if (root < 0 || P[root + 1][0] !== 5) return;
  const rootH = P[root + 1][1], keys = w.doc?._passNod?.keys || {};
  const add = [], recs = [];
  const rx = (...hs) => [[102, '{ACAD_REACTORS'], ...hs.map((h) => [330, h]), [102, '}']];
  if (st.defs.size) {
    const dh = handle(w, keys.ACAD_IMAGE_DICT);
    add.push([3, 'ACAD_IMAGE_DICT'], [350, dh]);
    recs.push([0, 'DICTIONARY'], [5, dh], ...rx(rootH), [330, rootH], [100, 'AcDbDictionary'], [281, '1']);
    for (const r of st.defs.values()) recs.push([3, w.enc(r.key)], [350, r.h]);
    for (const { d, h, re } of st.defs.values()) {
      recs.push([0, 'IMAGEDEF'], [5, h], ...rx(dh, ...re), [330, dh], [100, 'AcDbRasterImageDef'], [90, '0'], [1, w.enc(d.path)], [10, w.num(d.w)], [20, w.num(d.h)], [11, w.num(d.px)], [21, w.num(d.py)],
        [280, String(d.loaded ? 1 : 0)], [281, String(d.units | 0)]);
    }
    for (const [re, img] of st.reactors) recs.push([0, 'IMAGEDEF_REACTOR'], [5, re], [330, img], [100, 'AcDbRasterImageDefReactor'], [90, '2'], [330, img]);
  }
  const v = R?.vars; // yalnız belgede varsa: yamalı kayıtta değişmeyen kaynağa yeni nesne eklenmesin
  const vh = v && handle(w, v.h);
  if (v) add.push([3, 'ACAD_IMAGE_VARS'], [350, vh]);
  if (v) recs.push([0, 'RASTERVARIABLES'], [5, vh], ...rx(rootH), [330, rootH], [100, 'AcDbRasterVariables'], [90, '0'], [70, String(v.frame ?? 1)], [71, String(v.quality ?? 1)], [72, String(v.units ?? 0)]);
  let k = root + 1; while (P[k][0] !== 0) k++;
  P.splice(k, 0, ...add);
  const oe = w.find((p) => p[0] === 0 && p[1] === 'ENDSEC', k);
  const tail = P.splice(oe); for (const x of recs) P.push(x); for (const x of tail) P.push(x);
  const cs = w.find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'CLASSES');
  if (cs < 0) return;
  const ce = w.find((p) => p[0] === 0 && p[1] === 'ENDSEC', cs), have = new Set();
  for (let i = cs; i < ce; i++) if (P[i][0] === 1) have.add(up(P[i][1]));
  const n = { IMAGE: st.n, IMAGEDEF: st.defs.size, IMAGEDEF_REACTOR: st.reactors.length, RASTERVARIABLES: v ? 1 : 0 };
  P.splice(ce, 0, ...CLASSES.filter(([c]) => n[c] && !have.has(c)).flatMap(([c, cpp, fl, ent]) => [[0, 'CLASS'], [1, c], [2, cpp], [3, 'ISM'], [90, fl], [91, String(n[c])], [280, '0'], [281, ent]]));
}

/** Kayıp raporu: tam DXF yazımında IMAGE nesne olarak kalır mı */
export const imageWritable = (e) => isRaster(e) && !!e._idef && validImage(e);
/** DXF 2004 / DWG R2000'de çokgene çevrilen ters kırpma */
export const invertedLoss = (e) => (e.clipMode === 1 || e.clipMode === true) && hasClip(e);
export { clipOn };
