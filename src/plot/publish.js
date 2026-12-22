// PUBLISH (YAYINLA) saf mantığı — Ü4.6. DOM yok; arayüz src/ext/publish.js, testler tests/publish.test.js.
// Ayrıntı: docs/features/publish.md
//
// Sayfa listesi (AutoCAD "Publish" diyaloğu karşılığı):
//   sheet = {id, src: 'current' | 'file', file?: dosya adı, layout: null (Model) | pafta adı, label, include, setup}
//   setup = {paper: 'auto'|'A4'..'A0', orient: 'auto'|'landscape'|'portrait', scale: 'auto'|'fit'|N (1:N), mono, lineMm, useLw}
//   sheetsForDoc(doc, o)         çizimin Model + pafta sayfaları (sıra: Model, sonra pafta sekme sırası)
//   moveSheet(list, i, d)        sıra değiştirme (yeni dizi)
//   pageSpec(sheet, doc, o)      plotPdfMulti girdisi {doc, opts} (pafta: kâğıt alanı + görünüm pencereleri)
//   publishJob(entries, o)       {pages, outline, meta, files} — tek PDF ya da sayfa başına ayrı PDF adları
//   toDsd / parseDsd             AutoCAD DSD (yayın listesi) metni — sayfa listesinin taşınması
//   decodePng / jpegSize / imageFromDataUrl   IMAGE çıktısı için saf görüntü çözücüler (PNG 8 bit, JPEG olduğu gibi)
import { PAPERS } from '../pdf.js';
import { unitToMeter } from '../calc.js';
import { unzlibSync } from 'three/examples/jsm/libs/fflate.module.js';

export const PAPER_KEYS = ['auto', 'A4', 'A3', 'A2', 'A1', 'A0'];
export const DEFAULT_SETUP = Object.freeze({ paper: 'auto', orient: 'auto', scale: 'auto', mono: true, lineMm: 0.18, useLw: true });
export const DEFAULT_OPTIONS = Object.freeze({
  output: 'single', // 'single' tek çok sayfalı PDF | 'separate' sayfa başına PDF (ZIP içinde)
  ocg: true, // PDF katmanları (katman başına OCG)
  transparency: true, // katman / nesne saydamlığı
  images: true, // IMAGE (ve OLE önizlemesi) raster çıktı
  fontMode: 'auto', // 'auto' gerektiğinde Unicode font göm | 'always' bütün yazılar gömülü fontla | 'off'
  skipNoPlot: true, // çizdirilmeyen katmanlar (plot = false) ve DEFPOINTS basılmaz
  bookmarks: true, // PDF yer imleri (çizim → sayfa)
  includeModel: false, // listeye Model sayfasını ekle (AutoCAD "Include model when adding sheets")
});

const clampN = (v, a, b, d) => (Number.isFinite(+v) ? Math.max(a, Math.min(b, +v)) : d);
/** Ayar nesnesini doğrular (bilinmeyen alanlar atılır) */
export function normalizeSetup(s = {}) {
  const o = { ...DEFAULT_SETUP };
  if (PAPER_KEYS.includes(s.paper)) o.paper = s.paper;
  if (['auto', 'landscape', 'portrait'].includes(s.orient)) o.orient = s.orient;
  if (s.scale === 'fit' || s.scale === 'auto') o.scale = s.scale;
  else if (Number.isFinite(+s.scale) && +s.scale > 0) o.scale = Math.min(1e6, +s.scale);
  if (typeof s.mono === 'boolean') o.mono = s.mono;
  o.lineMm = clampN(s.lineMm, 0.05, 2, DEFAULT_SETUP.lineMm);
  if (typeof s.useLw === 'boolean') o.useLw = s.useLw;
  return o;
}
export function normalizeOptions(x = {}) {
  const o = { ...DEFAULT_OPTIONS };
  if (x.output === 'single' || x.output === 'separate') o.output = x.output;
  for (const k of ['ocg', 'transparency', 'images', 'skipNoPlot', 'bookmarks', 'includeModel']) if (typeof x[k] === 'boolean') o[k] = x[k];
  if (['auto', 'always', 'off'].includes(x.fontMode)) o.fontMode = x.fontMode;
  return o;
}

let _sid = 0;
const sid = () => `s${Date.now().toString(36)}${(++_sid).toString(36)}`;
const baseOf = (name) => String(name || '').replace(/^.*[\\/]/, '').replace(/\.(dwg|dxf|vcad)$/i, '') || 'Drawing1';

/**
 * Çizimin sayfaları. o: {src, file, includeModel, setup}
 * @returns {object[]} sheet listesi
 */
export function sheetsForDoc(doc, { src = 'current', file = null, includeModel = false, name = null } = {}) {
  const base = baseOf(name || file || doc?.name);
  const out = [];
  const ls = doc?.layouts || [];
  if (includeModel || !ls.length) out.push({ id: sid(), src, file, layout: null, label: `${base}-Model`, include: true, setup: { ...DEFAULT_SETUP } });
  for (const L of ls) out.push({ id: sid(), src, file, layout: String(L.name), label: `${base}-${L.name}`, include: true, setup: { ...DEFAULT_SETUP } });
  return out;
}

/** Listede i. sayfayı d (-1 yukarı / +1 aşağı) kaydırır; yeni dizi döner */
export function moveSheet(list, i, d) {
  const a = list.slice();
  const j = i + d;
  if (i < 0 || i >= a.length || j < 0 || j >= a.length) return a;
  [a[i], a[j]] = [a[j], a[i]];
  return a;
}

/** w × h (mm) içeriği alan en küçük A kâğıdı (src/reports.js paperFor ile aynı kural) */
export function paperFor(w, h) {
  const land = w >= h;
  const big = Math.max(w, h), small = Math.min(w, h);
  for (const k of ['A4', 'A3', 'A2', 'A1', 'A0']) { const [a, b] = PAPERS[k]; if (a >= big - 0.5 && b >= small - 0.5) return { paper: k, landscape: land }; }
  return { paper: 'A0', landscape: land };
}
/** Paftanın çizdirme penceresi (main.js layoutLimits ile aynı kural) */
export function layoutWindow(L, pd) {
  let b = pd?.extents ? pd.extents(false) : null;
  const add = (x0, y0, x1, y1) => { b = b ? [Math.min(b[0], x0), Math.min(b[1], y0), Math.max(b[2], x1), Math.max(b[3], y1)] : [x0, y0, x1, y1]; };
  for (const vp of L.viewports || []) add(vp.viewportCenter.x - vp.width / 2, vp.viewportCenter.y - vp.height / 2, vp.viewportCenter.x + vp.width / 2, vp.viewportCenter.y + vp.height / 2);
  if (L.min && L.max && L.max.x > L.min.x && L.max.y > L.min.y) {
    const lim = [L.min.x, L.min.y, L.max.x, L.max.y];
    if (!b || (lim[0] <= b[0] + 1e-6 && lim[1] <= b[1] + 1e-6 && lim[2] >= b[2] - 1e-6 && lim[3] >= b[3] - 1e-6)) return lim;
  }
  return b || [0, 0, 420, 297];
}

const isNoPlot = (doc) => (layer) => {
  if (String(layer).toUpperCase() === 'DEFPOINTS') return true;
  return doc?.layers?.get(layer)?.plot === false;
};
const unitMmOf = (doc) => unitToMeter(doc?.units ?? 4) * 1000;

/**
 * Sayfa → plotPdfMulti girdisi. o: {options, font, resolveImage, group, title}
 * @returns {{doc, opts}|null} pafta bulunamazsa null
 */
export function pageSpec(sheet, doc, o = {}) {
  const opt = normalizeOptions(o.options);
  const s = normalizeSetup(sheet.setup);
  const common = {
    mono: s.mono, lineMm: s.lineMm, useLw: s.useLw,
    ocg: opt.ocg, ocgGroup: o.group ?? '', transparency: opt.transparency, images: opt.images,
    font: opt.fontMode !== 'off' ? o.font || null : null, fontMode: opt.fontMode,
    resolveImage: o.resolveImage || null,
    skipLayer: opt.skipNoPlot ? isNoPlot(doc) : null,
  };
  const orient = (land) => (s.orient === 'landscape' ? true : s.orient === 'portrait' ? false : land);
  if (sheet.layout == null) { // Model: kapsam, çerçeveli
    const win = doc.extents?.(true) || [0, 0, 1, 1];
    const w = win[2] - win[0], hh = win[3] - win[1];
    const paper = s.paper === 'auto' ? 'A3' : s.paper;
    return { doc, opts: { ...common, paper, landscape: orient(w >= hh), window: win, scaleN: typeof s.scale === 'number' ? s.scale : null, margin: 10, title: o.title || null } };
  }
  const L = (doc.layouts || []).find((x) => String(x.name) === String(sheet.layout));
  if (!L) return null;
  const pd = doc.paperDoc(L);
  const lim = layoutWindow(L, pd);
  const um = unitMmOf(doc);
  const wMm = (lim[2] - lim[0]) * um, hMm = (lim[3] - lim[1]) * um;
  const auto = paperFor(wMm, hMm);
  const paper = s.paper === 'auto' ? auto.paper : s.paper;
  const landscape = orient(auto.landscape);
  let [PW] = PAPERS[paper]; if (!landscape) PW = PAPERS[paper][1];
  const scaleN = typeof s.scale === 'number' ? s.scale : s.scale === 'fit' ? null : (wMm <= PW + 0.5 ? 1 : null);
  return { doc: pd, opts: { ...common, paper, landscape, window: lim, scaleN, margin: 0, noFrame: true, layout: { viewports: L.viewports, modelDoc: doc }, title: null } };
}

const safeFile = (s) => String(s || 'sayfa').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim().slice(0, 100) || 'sayfa';

/**
 * Yayın işi. entries = [{sheet, doc, group}] (yalnız include olanlar sırayla). o: {options, font, resolveImage, meta, title}
 * @returns {{pages: object[], outline: object[], meta: object, files: string[], skipped: string[]}}
 */
export function publishJob(entries, o = {}) {
  const opt = normalizeOptions(o.options);
  const pages = [], outline = [], files = [], skipped = [];
  const groups = new Map();
  const used = new Set();
  for (const en of entries) {
    if (!en?.sheet?.include) continue;
    const spec = en.doc ? pageSpec(en.sheet, en.doc, { ...o, group: en.group }) : null;
    if (!spec) { skipped.push(en.sheet.label); continue; }
    const idx = pages.length;
    pages.push(spec);
    let f = safeFile(en.sheet.label), k = 2;
    while (used.has(f.toLowerCase())) f = `${safeFile(en.sheet.label)}_${k++}`;
    used.add(f.toLowerCase());
    files.push(`${f}.pdf`);
    const g = en.group || '';
    if (!groups.has(g)) { const node = { title: g || en.sheet.label, page: idx, children: [] }; groups.set(g, node); outline.push(node); }
    groups.get(g).children.push({ title: en.sheet.layout == null ? 'Model' : en.sheet.layout, page: idx });
  }
  const meta = { creator: 'VoltCAD PUBLISH', created: o.now instanceof Date ? o.now : new Date(), ...(o.meta || {}) };
  return { pages, outline: opt.bookmarks ? outline : [], meta, files, skipped };
}

// ---------------------------------------------------------------- DSD (AutoCAD yayın listesi)

/** Sayfa listesini AutoCAD DSD metnine çevirir (yalnız sayfa sırası, çizim ve pafta adı; ayarlar VoltCAD'e özgü alanlarda) */
export function toDsd(list, { path = '', output = 'single', pdfName = '' } = {}) {
  const L = ['[DWF6Version]', 'Ver=1', '[DWF6MinorVersion]', 'MinorVer=1'];
  for (const s of list) {
    L.push(`[DWF6Sheet:${s.label}]`, `DWG=${s.src === 'file' ? s.file || '' : path}`, `Layout=${s.layout == null ? 'Model' : s.layout}`, 'Setup=', 'OriginalSheetPath=' + (s.src === 'file' ? s.file || '' : path), 'Has Plot Port=0', 'Has3DDWF=0',
      `VoltCAD_Include=${s.include ? 1 : 0}`, `VoltCAD_Setup=${JSON.stringify(normalizeSetup(s.setup))}`);
  }
  L.push('[Target]', 'Type=6', `DWF=${pdfName}`, `OUT=`, 'PWD=', '[PdfOptions]', 'IncludeHyperlinks=TRUE', 'CreateBookmarks=TRUE', '[AutoCAD Block Data]', 'IncludeBlockInfo=0', '[SheetSet Properties]',
    `IsSheetSet=FALSE`, `IsHomogeneous=FALSE`, `SheetSet Name=`, `NoOfCopies=1`, `PlotStampOn=FALSE`, `ViewFile=FALSE`, `JobID=0`, `SelectionSetName=`, `AcadProfile=`, `CategoryName=`, `LogFilePath=`, `IncludeLayer=TRUE`,
    `LineMerge=FALSE`, `CurrentPrecision=`, `PromptForDwfName=TRUE`, `PwdProtectPublishedDWF=FALSE`, `PromptForPwd=FALSE`, `RepublishingMarkups=FALSE`, `PublishSheetSetMetadata=FALSE`,
    `PublishSheetMetadata=FALSE`, `3DDWFOptions=0 1`, `VoltCAD_Output=${output}`);
  return L.join('\r\n') + '\r\n';
}

/** DSD metni → sayfa listesi. currentPath: geçerli çizimin yolu/adı (eşleşen DWG= satırları 'current' olur) */
export function parseDsd(text, { currentPath = '' } = {}) {
  const out = [];
  let cur = null;
  const base = (p) => baseOf(p).toLowerCase();
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    const sec = /^\[DWF6Sheet:(.*)\]$/.exec(line);
    if (sec) { cur = { id: sid(), src: 'current', file: null, layout: null, label: sec[1].slice(0, 200), include: true, setup: { ...DEFAULT_SETUP } }; out.push(cur); continue; }
    if (/^\[/.test(line)) { cur = null; continue; }
    if (!cur) continue;
    const m = /^([^=]+)=(.*)$/.exec(line);
    if (!m) continue;
    const k = m[1].trim(), v = m[2];
    if (k === 'DWG') { if (v && currentPath && base(v) !== base(currentPath)) { cur.src = 'file'; cur.file = v.slice(0, 1000); } else if (v && !currentPath) { cur.src = 'file'; cur.file = v.slice(0, 1000); } }
    else if (k === 'Layout') cur.layout = /^model$/i.test(v) ? null : v.slice(0, 255);
    else if (k === 'VoltCAD_Include') cur.include = v !== '0';
    else if (k === 'VoltCAD_Setup') { try { cur.setup = normalizeSetup(JSON.parse(v)); } catch { /* yok say */ } }
  }
  return out.slice(0, 2000);
}

/** Kalıcı kayıt (proje ext verisi) için sade liste */
export function serializeList(list) { return (list || []).map((s) => ({ src: s.src, file: s.file || null, layout: s.layout ?? null, label: String(s.label || ''), include: !!s.include, setup: normalizeSetup(s.setup) })); }
export function restoreList(arr) {
  return (Array.isArray(arr) ? arr : []).filter((s) => s && (s.src === 'current' || (s.src === 'file' && typeof s.file === 'string'))).slice(0, 2000)
    .map((s) => ({ id: sid(), src: s.src, file: s.file || null, layout: s.layout == null ? null : String(s.layout), label: String(s.label || '').slice(0, 200), include: s.include !== false, setup: normalizeSetup(s.setup) }));
}

// ---------------------------------------------------------------- görüntü çözücüler (IMAGE çıktısı)

/** JPEG boyutu (SOFn işaretçisinden) ya da null */
export function jpegSize(b) {
  if (!(b?.length > 4) || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let p = 2;
  while (p + 9 < b.length) {
    if (b[p] !== 0xff) { p++; continue; }
    const m = b[p + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { p += 2; continue; }
    const len = (b[p + 2] << 8) | b[p + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const comps = b[p + 9];
      if (comps !== 3) return null; // yalnız YCbCr/RGB (DeviceRGB); gri/CMYK JPEG tuvalden geçer
      return { w: (b[p + 7] << 8) | b[p + 8], h: (b[p + 5] << 8) | b[p + 6] };
    }
    p += 2 + len;
  }
  return null;
}

/** PNG çözücü (8 bit; gri, RGB, palet, gri+alfa, RGBA; taramasız). → {w, h, rgba} | null */
export function decodePng(b) {
  if (!(b?.length > 33) || b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4e || b[3] !== 0x47) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 8, w = 0, h = 0, depth = 0, ct = 0, inter = 0, pal = null, trns = null;
  const idat = [];
  while (p + 8 <= b.length) {
    const len = v.getUint32(p), type = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
    const d = b.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = v.getUint32(p + 8); h = v.getUint32(p + 12); depth = d[8]; ct = d[9]; inter = d[12]; }
    else if (type === 'PLTE') pal = d;
    else if (type === 'tRNS') trns = d;
    else if (type === 'IDAT') idat.push(d);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (!w || !h || depth !== 8 || inter || w * h > 40e6) return null;
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct];
  if (!ch || (ct === 3 && !pal)) return null;
  let tot = 0; for (const d of idat) tot += d.length;
  const z = new Uint8Array(tot); let q = 0; for (const d of idat) { z.set(d, q); q += d.length; }
  let raw;
  try { raw = unzlibSync(z); } catch { return null; }
  const stride = w * ch;
  if (raw.length < (stride + 1) * h) return null;
  const px = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? px[dst + x - ch] : 0, up = y ? px[dst - stride + x] : 0, c = x >= ch && y ? px[dst - stride + x - ch] : 0;
      let r = raw[src + x];
      if (f === 1) r += a; else if (f === 2) r += up; else if (f === 3) r += (a + up) >> 1;
      else if (f === 4) { const pp = a + up - c, pa = Math.abs(pp - a), pb = Math.abs(pp - up), pc = Math.abs(pp - c); r += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      px[dst + x] = r & 0xff;
    }
  }
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    let r, g, bb, al = 255;
    if (ct === 0) { r = g = bb = px[i]; if (trns?.length >= 2 && px[i] === trns[1]) al = 0; }
    else if (ct === 2) { r = px[i * 3]; g = px[i * 3 + 1]; bb = px[i * 3 + 2]; }
    else if (ct === 3) { const k = px[i]; r = pal[k * 3] ?? 0; g = pal[k * 3 + 1] ?? 0; bb = pal[k * 3 + 2] ?? 0; if (trns && k < trns.length) al = trns[k]; }
    else if (ct === 4) { r = g = bb = px[i * 2]; al = px[i * 2 + 1]; }
    else { r = px[i * 4]; g = px[i * 4 + 1]; bb = px[i * 4 + 2]; al = px[i * 4 + 3]; }
    rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = bb; rgba[i * 4 + 3] = al;
  }
  return { w, h, rgba };
}

const b64 = (s) => {
  if (typeof atob === 'function') { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  return new Uint8Array(Buffer.from(s, 'base64'));
};
/** data: URL (PNG / JPEG) → {w, h, rgba|jpeg} | null (başka biçimler için tarayıcı tuvali gerekir) */
export function imageFromDataUrl(src) {
  const m = /^data:(image\/(png|jpe?g));base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(src || '').slice(0, 64 * 1024 * 1024));
  if (!m) return null;
  let bytes;
  try { bytes = b64(m[3].replace(/\s/g, '')); } catch { return null; }
  if (/png/i.test(m[2])) return decodePng(bytes);
  const sz = jpegSize(bytes);
  return sz ? { ...sz, jpeg: bytes } : null;
}
