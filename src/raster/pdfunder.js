// PDF altlığı (PDFUNDERLAY + PDFDEFINITION) — saf model ve DXF okuma/yazma, DOM yok. Belge: docs/features/pdf-altlik.md
// Bellekte resimle (IMAGE, src/raster/image.js) aynı alanlar kullanılır: position, uPixel / vPixel, imageSize, clippingBoundaryPath…
// "Piksel" burada 1 PDF punto (1/72 inç) sayılır; böylece kırpma, tutamaç, dönüşüm ve çizim kodu ortaktır. Ek alanlar:
//   _idef {key, path, page, h0}        tanım (PDFDEFINITION: 1 yol, 2 sayfa); key: ACAD_PDFDEFINITIONS anahtarı
//   _und  {mono, bg, lay: ['-ad' | '+ad'], sz, hi, x}   tek renk, zemine uydur, kapatılan / açılan PDF katmanları, sz: sayfa boyu biliniyor,
//                                     hi: bizim yorumlamadığımız 280 bitleri (32+), x: yorumlanmayan gruplar (aynen yazılır)
// DXF ölçeği (41/42): çizim birimi / PDF inçi. Kırpma köşeleri (11/21) ölçeksiz inç, sol alt köşeden, y yukarı.
// Sayfa boyu PDFUNDERLAY'de yoktur; PDF okununca fitPage ile oturur. Bilinen boy XDATA'ya da yazılır (1040 genişlik, 1040 yükseklik, punto): PDF bulunamayınca
// çerçeve doğru boyda görünür. Dosyaya yazılan öbür değerler sayfa boyundan bağımsızdır.
import { isPdfUnderlay, hasClip, underlayIdentity, imgOrigin, imgU, imgV, clipPixels, clipOn, stemOf, isSpaceBlock, IMG_SHOW, IMG_SHOW_ROTATED, IMG_CLIP } from './image.js';

export const PT_IN = 72;
export const DICT = 'ACAD_PDFDEFINITIONS';
export const APP = 'VOLTCAD_PDF'; // katman durumu bu uygulamanın XDATA'sında
const R2D = 180 / Math.PI;
const up = (s) => String(s ?? '').trim().toUpperCase();
const normH = (h) => { const s = up(h).replace(/^0+/, ''); return /^[0-9A-F]{1,16}$/.test(s) ? s : null; };
const decU = (s) => String(s ?? '').replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

export { isPdfUnderlay, hasClip, underlayIdentity };
export const pageOf = (e) => Math.max(1, parseInt(e?._idef?.page, 10) || 1);
export const layOf = (e) => (Array.isArray(e?._und?.lay) ? e._und.lay : []);
/** Katman listesi XDATA'ya sığmıyorsa (AutoCAD nesne başına en çok 16 KB kabul eder) adlar sıralanır, öncekiyle ortak baş yazılmaz:
 *  '=' + ortak uzunluk (2 hane, 36'lık) + işaret + kalan. len: yazılacak uzunluk. Yine sığmayan son adlar düşer (underlayLoss → kayıp raporu) */
export function packLay(lay, len = (s) => s.length, max = 15000) {
  if (lay.reduce((n, s) => n + len(s) + 3, 0) <= max) return lay;
  const out = [];
  let prev = '', used = 0;
  for (const s of [...lay].sort((a, b) => (a.slice(1) < b.slice(1) ? -1 : 1))) {
    const n = s.slice(1);
    let k = 0; while (k < n.length && k < prev.length && k < 1295 && n[k] === prev[k]) k++;
    if (/[\ud800-\udbff]/.test(n[k - 1] || '')) k--; // vekil çift bölünmesin
    const q = '=' + k.toString(36).padStart(2, '0') + s[0] + n.slice(k);
    if ((used += len(q) + 3) > max) break;
    out.push(q); prev = n;
  }
  return out;
}
export function unpackLay(list) {
  let prev = '';
  return list.map((s) => { const m = /^=([0-9a-z]{2})([-+])([\s\S]*)$/.exec(s); if (!m) return s; prev = prev.slice(0, parseInt(m[1], 36)) + m[3]; return m[2] + prev; });
}
/** Yükleyici kaydının anahtarı: aynı dosyanın her sayfası / katman durumu ayrı görüntüdür */
export const underKey = (e) => `${e._idef.path}\n${pageOf(e)}\n${JSON.stringify([...layOf(e)].sort())}${e._idef.own ? `\n@${e._idef.own}` : ''}`;

/** Yeni altlık. scale: çizim birimi / PDF inçi; wpt × hpt: sayfa boyu (punto); rotation radyan */
export function makePdfUnderlay({ path, key, page = 1, wpt, hpt, x, y, scale, rotation = 0, props = {}, mono = 0, bg = 1, lay = [] }) {
  if (!(wpt > 0 && hpt > 0 && scale > 0 && Number.isFinite(x) && Number.isFinite(y))) return null;
  const s = scale / PT_IN, c = Math.cos(rotation), n = Math.sin(rotation);
  return {
    type: 'PDFUNDERLAY', ...props, position: { x, y, z: 0 }, uPixel: { x: s * c, y: s * n, z: 0 }, vPixel: { x: -s * n, y: s * c, z: 0 }, imageSize: { x: wpt, y: hpt },
    flags: IMG_SHOW | IMG_SHOW_ROTATED, clipping: 0, contrast: 100, fade: 0, clipMode: 0, clippingBoundaryType: 1, countBoundaryPoints: 2, clippingBoundaryPath: fullPath(wpt, hpt),
    _idef: { key, path, page: String(page) }, _und: { mono: mono ? 1 : 0, bg: bg ? 1 : 0, lay: [...lay], sz: 1 },
  };
}
const fullPath = (W, H) => [{ x: -0.5, y: -0.5 }, { x: W - 0.5, y: H - 0.5 }];

/** Sayfa boyu öğrenildi: kırpma sol alt köşeye göre yerinde kalır. Değiştiyse true */
export function fitPage(e, W, H) {
  if (!isPdfUnderlay(e) || !(W > 0 && H > 0)) return false;
  const s = e.imageSize, eps = 1e-6 * Math.max(W, H);
  if (e._und?.sz && Math.abs(s.x - W) <= eps && Math.abs(s.y - H) <= eps) return false;
  const dy = H - s.y;
  e.clippingBoundaryPath = hasClip(e) ? e.clippingBoundaryPath.map((p) => ({ x: p.x, y: p.y + dy })) : fullPath(W, H);
  e.imageSize = { x: W, y: H };
  e._und = { ...(e._und || {}), sz: 1 };
  return true;
}
// ---------------------------------------------------------------- DXF okuma

/** Kaynağın tanımları (DXF: doc._passNod, dxfpass.js; DWG: doc._pdfDefs, dwg/nativepdf.js): [{key, path, page, h0}]; ayrılanlar hariç */
export function sourceDefs(doc) {
  if (doc?._pdfDefs) { const gone = new Set((doc._raster?.removed || []).map(normH)); return doc._pdfDefs.filter((d) => !gone.has(d.h0)); }
  const nod = doc?._passNod, k = nod?.keys && Object.keys(nod.keys).find((x) => up(x) === DICT), rec = k && nod.objs?.[nod.keys[k]];
  if (!rec) return [];
  const gone = new Set((doc._raster?.removed || []).map(normH)), out = [];
  for (let i = 1; i + 1 < rec.length; i++) {
    if (rec[i][0] !== 3 || (rec[i + 1][0] !== 350 && rec[i + 1][0] !== 360)) continue;
    const h = normH(rec[i + 1][1]), d = h && nod.objs[h];
    if (!d || gone.has(h) || up(d[0]?.[1]) !== 'PDFDEFINITION') continue;
    const at = d.findIndex((p) => p[0] === 100), v = (c) => d.find((p, j) => j > at && p[0] === c)?.[1];
    out.push({ key: decU(rec[i][1]), path: decU(v(1)).trim(), page: String(v(2) ?? '1').trim() || '1', h0: h });
  }
  return out;
}
/** Ham PDFUNDERLAY gövdesi + tanımı → model alanları; yorumlanamayan (eğik normal, tanımsız) kayıtta null (ham kalır) */
export function underlayFromRaw(raw, defs, xd = []) {
  const s = raw?.findIndex((p) => p[0] === 100 && up(p[1]) === 'ACDBUNDERLAYREFERENCE');
  if (!(s >= 0)) return null;
  const v = {}, clip = [], x = [];
  let def = null;
  for (let i = s + 1; i < raw.length && raw[i][0] < 1000; i++) {
    const [c, q] = raw[i], n = Number(q);
    if (c === 340) def = normH(q);
    else if (c === 11) clip.push({ x: n, y: 0 });
    else if (c === 21) { if (clip.length) clip[clip.length - 1].y = n; }
    else if ([10, 20, 30, 41, 42, 43, 50, 210, 220, 230, 280, 281, 282].includes(c)) v[c] = n;
    else if (c < 320 || c > 369) x.push([c, String(q)]);
  }
  const d = defs.find((q) => q.h0 === def);
  if (!d || ![v[10], v[20]].every(Number.isFinite) || Object.values(v).some((n) => !Number.isFinite(n)) || clip.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return null;
  if ((v[230] != null && Math.abs(v[230] - 1) > 1e-9) || Math.abs(v[210] || 0) > 1e-9 || Math.abs(v[220] || 0) > 1e-9) return null;
  const sx = v[41] ?? 1, sy = v[42] ?? 1, a = (v[50] || 0) / R2D, fl = v[280] ?? 2;
  if (!sx || !sy) return null;
  const lay = [], page = [];
  for (let i = 0, on = false; i < xd.length; i++) { if (xd[i][0] === 1001) on = up(xd[i][1]) === APP; else if (on && xd[i][0] === 1000) lay.push(decU(xd[i][1])); else if (on && xd[i][0] === 1040) page.push(Number(xd[i][1])); }
  const known = page.length === 2 && page.every((n) => n > 0 && n < 1e6);
  // sayfa boyu yazılmamışsa: kırpma kutusu ya da A4 (PDF okununca fitPage düzeltir)
  const W = known ? page[0] : Math.max(...clip.map((p) => p.x * PT_IN), clip.length ? 1 : 595.28), H = known ? page[1] : Math.max(...clip.map((p) => p.y * PT_IN), clip.length ? 1 : 841.89);
  const g = {
    position: { x: v[10], y: v[20], z: v[30] || 0 },
    uPixel: { x: (sx / PT_IN) * Math.cos(a), y: (sx / PT_IN) * Math.sin(a), z: 0 }, vPixel: { x: (-sy / PT_IN) * Math.sin(a), y: (sy / PT_IN) * Math.cos(a), z: 0 }, imageSize: { x: W, y: H },
    flags: (fl & 2 ? IMG_SHOW | IMG_SHOW_ROTATED : 0) | (fl & 1 ? IMG_CLIP : 0), clipping: fl & 1 && clip.length > 1 ? 1 : 0, clipMode: fl & 16 ? 1 : 0, contrast: v[281] ?? 100, fade: v[282] ?? 0,
    clippingBoundaryType: clip.length > 2 ? 2 : 1, countBoundaryPoints: clip.length || 2,
    clippingBoundaryPath: clip.length > 1 ? clip.map((p) => ({ x: p.x * PT_IN - 0.5, y: H - p.y * PT_IN - 0.5 })) : fullPath(W, H),
    _idef: { ...d }, _und: { mono: fl & 4 ? 1 : 0, bg: fl & 8 ? 1 : 0, lay: unpackLay(lay), sz: known ? 1 : 0, ...(fl & ~31 ? { hi: fl & ~31 } : {}), ...(x.length ? { x } : {}), ...(Math.abs((v[43] ?? sx) - sx) > 1e-9 ? { sz3: v[43] } : {}) },
  };
  if (x.some((p) => p[0] === 12)) g._und.cs = clipSig({ type: 'PDFUNDERLAY', ...g });
  return g;
}
/** Kırpma sınırının imzası: ters kırpmanın türetilmiş köşeleri (12/22) yalnız sınır değişmediyse geri yazılır */
const clipSig = (e) => JSON.stringify([underlayIdentity(e).clip, e.clipMode ? 1 : 0]);
let ready = false;
export const enablePdfUnderlays = () => { ready = true; };
/** Geçiş verisiyle gelen ham PDFUNDERLAY'leri yerel nesneye çevirir (dxfpass.js applyPassthrough). Dönüş: çevrilen sayısı */
export function adoptPdfUnderlays(doc, ents) {
  if (!ready || !ents.some((e) => e?.type === 'PDFUNDERLAY' && e._pass?.raw)) return 0;
  const defs = sourceDefs(doc);
  let n = 0;
  for (const e of ents) {
    if (e?.type !== 'PDFUNDERLAY' || !e._pass?.raw || e._xf) continue;
    const g = underlayFromRaw(e._pass.raw, defs, e._pass.xd);
    if (!g) continue;
    Object.assign(e, g);
    delete e._pass.raw;
    if (e._pass.xd) { let on = false; e._pass.xd = e._pass.xd.filter((p) => { if (p[0] === 1001) on = up(p[1]) === APP; return !on; }); if (!e._pass.xd.length) delete e._pass.xd; }
    n++;
  }
  return n;
}

// ---------------------------------------------------------------- DXF yazma

/** AcDbUnderlayReference gövdesi (340 hariç): [[kod, sayı | metin]] */
export function underlayGroups(e) {
  const o = imgOrigin(e), u = imgU(e), v = imgV(e), a = Math.atan2(u.y, u.x), sx = Math.hypot(u.x, u.y) * PT_IN, det = u.x * v.y - u.y * v.x;
  const sy = Math.hypot(v.x, v.y) * PT_IN * (det < 0 ? -1 : 1), U = e._und || {}, ring = hasClip(e) ? clipPixels(e) : null, H = e.imageSize.y;
  const fl = (ring && clipOn(e) ? 1 : 0) | (e.flags == null || e.flags & IMG_SHOW ? 2 : 0) | (U.mono ? 4 : 0) | (U.bg ? 8 : 0) | (ring && e.clipMode ? 16 : 0) | (U.hi || 0);
  const out = [[10, o.x], [20, o.y], [30, o.z || 0], [41, sx], [42, sy], [43, U.sz3 ?? sx], [50, ((a * R2D) % 360 + 360) % 360], [210, 0], [220, 0], [230, 1],
    [280, String(fl)], [281, String(Math.round(e.contrast ?? 100))], [282, String(Math.round(e.fade ?? 0))]];
  if (ring) {
    let pts = ring.map(([x, y]) => [(x + 0.5) / PT_IN, (H - y - 0.5) / PT_IN]);
    if (e.clippingBoundaryType === 1) { const X = pts.map((p) => p[0]), Y = pts.map((p) => p[1]); pts = [[Math.min(...X), Math.min(...Y)], [Math.max(...X), Math.max(...Y)]]; }
    for (const [x, y] of pts) out.push([11, x], [21, y]);
  }
  const stale = U.cs != null && U.cs !== clipSig(e);
  for (const p of U.x || []) if (!stale || ![12, 22, 170].includes(p[0])) out.push([p[0], String(p[1])]);
  return out;
}

const states = new WeakMap();
/** dxfpass.js kurar (nodHandle): ham varlıklarla aynı tutamaç eşlemesi. İçe aktarma döngüsü olmasın diye bağ ters yönde */
export const link = { nod: () => null };
const handle = (w, h) => (h && (link.nod(w, normH(h)) || w.handles?.keep?.(h))) || w.H();
const sameFile = (a, b) => a.path === b.path && String(a.page) === String(b.page);
function stateOf(w) {
  let st = states.get(w);
  if (!st) {
    states.set(w, (st = { defs: new Map(), n: 0, src: sourceDefs(w.doc), live: new Set() }));
    // hâlâ özgün dosyasını gösteren tanımlar: başka çizimden gelen (bağlanan dış referans, eklenen blok) aynı adlı altlık bunları ele geçirmesin
    for (const e of docEntities(w.doc)) if (isPdfUnderlay(e) && e._idef) { const s = st.src.find((q) => q.h0 === e._idef.h0 && up(q.key) === up(e._idef.key) && sameFile(q, e._idef)); if (s) st.live.add(s); }
  }
  return st;
}
/** Aynı ad + aynı dosya / sayfa = aynı tanım; başka dosyayı gösteren aynı ad yeni ad alır. Yolu değişen özgün tanım tutamacını korur */
function defFor(w, st, d) {
  const base = d.key || defKeyOf(d.path, d.page);
  for (let n = 1; ; n++) {
    const key = n === 1 ? base : `${base}_${n}`, r = st.defs.get(up(key));
    if (r) { if (sameFile(r.d, d)) return r; continue; }
    const own = st.src.find((q) => up(q.key) === up(key));
    if (own && !sameFile(own, d) && (own.h0 !== d.h0 || st.live.has(own))) continue; // kaynaktaki başka tanımın adı
    // d.h0 başka dosyanın tutamacı olabilir (bağlanan referans): kaynakta karşılığı olmayan tutamaç ancak boşsa kullanılır, sözlük ağacına çözülmez
    const x = { key, d, own, re: [], h: own ? handle(w, own.h0) : (d.h0 && !link.nod(w, normH(d.h0)) && w.handles?.keep?.(d.h0)) || w.H() };
    st.defs.set(up(key), x);
    return x;
  }
}
const layXdata = (e) => packLay(layOf(e).map((n) => String(n).slice(0, 250)), (s) => s.length + 6 * (s.match(/[^\x20-\x7e]/g)?.length || 0)); // ASCII dışı: \U+XXXX
/** DXF'te aynen gösterilemeyen altlık: XDATA'ya sığmayan katman durumu ya da eğik (dik olmayan eksenli) sayfa */
export function underlayLoss(e) {
  const u = imgU(e), v = imgV(e);
  return layXdata(e).length < layOf(e).length || Math.abs(u.x * v.x + u.y * v.y) > 1e-6 * Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y);
}
/** registerDxfWriter: DXF'te nesne olarak yazılır; DWG R2000 hattında çerçevesi yazılır (o biçimde PDF altlığı yok) */
export function underlayDxfWriter(e, owner, w) {
  if (!isPdfUnderlay(e) || !e._idef || w.opts?.dwg) return false;
  const st = stateOf(w), def = defFor(w, st, e._idef), a = w.out.a, h = w.common('PDFUNDERLAY', e, owner, 'AcDbUnderlayReference');
  a.push([340, def.h]);
  for (const [c, v] of underlayGroups(e)) a.push([c, typeof v === 'number' ? w.num(v) : w.enc(v)]);
  const sized = !!e._und?.sz && e.imageSize.x > 0 && e.imageSize.y > 0;
  if (layOf(e).length || sized) { w.ensureApp(APP); a.push([1001, APP]); if (sized) a.push([1040, w.num(e.imageSize.x)], [1040, w.num(e.imageSize.y)]); for (const n of layXdata(e)) a.push([1000, w.enc(n)]); }
  def.re.push(h); st.n++;
  return true;
}
export function underlayDxfFinalizer(w) {
  if (w.opts?.dwg) return;
  const st = states.get(w);
  if (!st?.n) return; // altlık yok: kaynağın kullanılmayan tanımlarını dxfpass.js taşır
  const P = w.P;
  for (const d of st.src) if (![...st.defs.values()].some((r) => r.own === d)) defFor(w, st, d);
  const os = w.find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'OBJECTS');
  const root = os < 0 ? -1 : w.find((p) => p[0] === 0 && p[1] === 'DICTIONARY', os);
  if (root < 0 || P[root + 1][0] !== 5) return;
  const rootH = P[root + 1][1], keys = w.doc?._passNod?.keys || {}, dh = handle(w, keys[Object.keys(keys).find((k) => up(k) === DICT)]);
  const rx = (...hs) => [[102, '{ACAD_REACTORS'], ...hs.map((h) => [330, h]), [102, '}']], defs = [...st.defs.values()];
  const recs = [[0, 'DICTIONARY'], [5, dh], ...rx(rootH), [330, rootH], [100, 'AcDbDictionary'], [281, '1'], ...defs.flatMap((r) => [[3, w.enc(r.key)], [350, r.h]])];
  for (const r of defs) recs.push([0, 'PDFDEFINITION'], [5, r.h], ...rx(dh, ...r.re), [330, dh], [100, 'AcDbUnderlayDefinition'], [1, w.enc(r.d.path)], [2, w.enc(String(r.d.page || '1'))]);
  let k = root + 1; while (P[k][0] !== 0) k++;
  P.splice(k, 0, [3, DICT], [350, dh]);
  const oe = w.find((p) => p[0] === 0 && p[1] === 'ENDSEC', k), tail = P.splice(oe);
  for (const x of recs) P.push(x); for (const x of tail) P.push(x);
  const cs = w.find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'CLASSES');
  if (cs < 0) return;
  const ce = w.find((p) => p[0] === 0 && p[1] === 'ENDSEC', cs), have = new Set();
  for (let i = cs; i < ce; i++) if (P[i][0] === 1) have.add(up(P[i][1]));
  P.splice(ce, 0, ...[['PDFDEFINITION', 'AcDbPdfDefinition', '1153', '0', defs.length], ['PDFUNDERLAY', 'AcDbPdfReference', '4095', '1', st.n]].filter(([c]) => !have.has(c))
    .flatMap(([c, cpp, fl, ent, n]) => [[0, 'CLASS'], [1, c], [2, cpp], [3, 'ObjectDBX Classes'], [90, fl], [91, String(n)], [280, '0'], [281, ent]]));
}

function* docEntities(doc) {
  for (const it of doc?.items?.values?.() || []) yield it?.e;
  for (const L of doc?.layouts || []) { if (L?._doc) for (const it of L._doc.items.values()) yield it?.e; else yield* L?.entities || []; }
  for (const [n, b] of doc?.blocks || []) if (!isSpaceBlock(n)) yield* b?.entities || [];
}
const defKeyOf = (path, page) => `${(stemOf(path) || 'PDF').slice(0, 200)} - ${page || 1}`;
/** Çizimde kullanılmayan tanım adı (AutoCAD gibi "dosya - sayfa") */
export function freePdfKey(doc, path, page) {
  const used = new Map(), put = (d) => { if (d && !used.has(up(d.key))) used.set(up(d.key), d); };
  for (const e of docEntities(doc)) if (isPdfUnderlay(e)) put(e._idef);
  sourceDefs(doc).forEach(put);
  const base = defKeyOf(path, page), want = { path, page: String(page) };
  let k = base;
  for (let n = 2; used.has(up(k)) && !sameFile(used.get(up(k)), want); n++) k = `${base}_${n}`;
  return k;
}
export const underlayWritable = (e) => isPdfUnderlay(e) && !!e._idef;
