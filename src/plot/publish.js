// PUBLISH (YAYINLA) saf mantığı — Ü4.6. DOM yok; arayüz src/ext/publish.js, testler tests/publish.test.js.
// Ayrıntı: docs/features/publish.md
//
// Sayfa listesi (AutoCAD "Publish" diyaloğu karşılığı):
//   sheet = {id, src: 'current' | 'file', file?: dosya adı, layout: null (Model) | pafta adı, label, include, setup}
//   setup = {paper: 'auto'|'A4'..'A0', orient: 'auto'|'landscape'|'portrait', scale: 'auto'|'fit'|N (1:N), mono, lineMm, useLw, named?: adlandırılmış sayfa ayarı}
//   sheetsForDoc(doc, o)         çizimin Model + pafta sayfaları (sıra: Model, sonra pafta sekme sırası)
//   moveSheet(list, i, d)        sıra değiştirme (yeni dizi)
//   pageSpec(sheet, doc, o)      plotPdfMulti girdisi {doc, opts} (pafta: kâğıt alanı + görünüm pencereleri)
//   publishJob(entries, o)       {pages, outline, meta, files} — tek PDF ya da sayfa başına ayrı PDF adları
//   docIdentity / restoreForDoc  kayıtlı liste yalnız kendi çiziminde kullanılır; sonradan eklenen paftalar listeye girer
//   jobChars / pickFont          Helvetica'nın basamadığı karakterler ve onları kapsayan sistem yazı tipinin seçimi
//   toDsd / parseDsd / parseDsdOptions   AutoCAD DSD (yayın listesi) metni — sayfa listesinin taşınması
//   decodePng / jpegSize / imageFromDataUrl   IMAGE çıktısı için saf görüntü çözücüler (PNG 8 bit, JPEG olduğu gibi)
import { PAPERS, needsUnicodeFont, titleLabels } from '../pdf.js';
import { outputNote } from '../drawlimit.js';
import { unitToMeter } from '../calc.js';
import { pdfOptions } from './plotcalc.js';
import { shxEnabled, layoutShx } from '../shx/registry.js';
import { layoutPage, storedPageSetup, overrideSetup, namedSetup } from './layoutpage.js';
import { samePath, isAbsPath, joinPath, dirName } from '../xref.js';
import { unzlibLimited } from '../inflatesafe.js';

export const PAPER_KEYS = ['auto', 'A4', 'A3', 'A2', 'A1', 'A0'];
export const DEFAULT_SETUP = Object.freeze({ paper: 'auto', orient: 'auto', scale: 'auto', mono: true, lineMm: 0.18, useLw: true });
export const DEFAULT_OPTIONS = Object.freeze({
  output: 'single', // 'single' tek çok sayfalı PDF | 'separate' sayfa başına PDF (ZIP içinde)
  ocg: true, // PDF katmanları (katman başına OCG)
  transparency: true, // katman / nesne saydamlığı
  pageSetups: true, // paftanın kayıtlı sayfa ayarı (PAGESETUP) kullanılır (AutoCAD); kapalıysa listedeki kâğıt / renk ayarları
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
  if (typeof s.named === 'string' && s.named.trim()) o.named = s.named.trim().slice(0, 255);
  return o;
}
export function normalizeOptions(x = {}) {
  const o = { ...DEFAULT_OPTIONS };
  if (x.output === 'single' || x.output === 'separate') o.output = x.output;
  for (const k of ['ocg', 'pageSetups', 'transparency', 'images', 'skipNoPlot', 'bookmarks', 'includeModel']) if (typeof x[k] === 'boolean') o[k] = x[k];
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
  for (const vp of L.viewports || []) if (vp.viewportCenter) add(vp.viewportCenter.x - vp.width / 2, vp.viewportCenter.y - vp.height / 2, vp.viewportCenter.x + vp.width / 2, vp.viewportCenter.y + vp.height / 2);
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
 * Sayfa → plotPdfMulti girdisi. o: {options, font, resolveImage, group, title, name: geçerli çizimin adı, date: antet tarihi}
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
    skipLayer: opt.skipNoPlot ? isNoPlot(doc) : null, plotHidden: !opt.skipNoPlot,
  };
  const setupMissing = s.named && !namedSetup(doc, s.named) ? { setupMissing: s.named } : {};
  const over = { paper: s.paper, orient: s.orient, scale: s.scale };
  if (sheet.layout == null) { // Model: kayıtlı sayfa ayarı; yoksa kapsam, çerçeveli
    const ps = namedSetup(doc, s.named) || (opt.pageSetups ? storedPageSetup(doc, null) : null);
    if (ps) {
      const P = pdfOptions(doc, overrideSetup(ps, over), { unitMm: unitMmOf(doc), title: { date: o.date } });
      if (P.opts.title && !P.opts.title.drawing) P.opts.title.drawing = baseOf(sheet.src === 'file' ? fileOfKey(sheet.file) : o.name || doc.name); // PLOT gibi: boş pafta adı yerine çizim adı
      return { doc: P.doc, opts: { ...common, ...P.opts, transparency: opt.transparency }, ...setupMissing, ...(P.styleMissing ? { styleMissing: ps.styleTable } : {}), ...(P.note ? { areaNote: P.note } : {}) };
    }
    const win = doc.extents?.(true) || [0, 0, 1, 1];
    const w = win[2] - win[0], hh = win[3] - win[1];
    const paper = s.paper === 'auto' ? 'A3' : s.paper;
    return { doc, opts: { ...common, paper, landscape: s.orient === 'auto' ? w >= hh : s.orient === 'landscape', unitMm: unitMmOf(doc), window: win, scaleN: typeof s.scale === 'number' ? s.scale : null, margin: 10, title: o.title || null }, ...setupMissing };
  }
  const L = (doc.layouts || []).find((x) => String(x.name) === String(sheet.layout));
  if (!L) return null;
  const P = layoutPage(doc, L, { over, usePageSetup: opt.pageSetups, named: s.named, base: { mono: s.mono, lineMm: s.lineMm, useLw: s.useLw } });
  return { doc: P.doc, opts: { ...common, ...P.opts, transparency: opt.transparency }, ...setupMissing, ...(P.styleMissing ? { styleMissing: P.setup.styleTable } : {}), ...(P.areaNote ? { areaNote: P.areaNote } : {}) };
}

/** Sayfada çizilecek nesne ya da pencere yok mu (boş çizim / pafta ya da bütün katmanlar kapalı): boş kâğıt basılır */
const isBlank = ({ doc, opts }) => !opts.layout?.viewports?.length && ![...doc.items.values()].some((it) => (it.bbox || it.inf) && doc.isVisible(it));

// ---------------------------------------------------------------- kayıtlı liste ↔ çizim

/** Yolu olmayan (web) çizimin anahtarı: ad + içerik özeti — aynı adlı iki farklı dosya karışmaz */
export const webFileKey = (name, hash) => `${name}#${String(hash).replace(/[^0-9a-f]/gi, '').slice(0, 16)}`;
/** Anahtar → dosya adı / yolu (web anahtarının özet eki atılır) */
export const fileOfKey = (key) => String(key ?? '').replace(/(\.(?:dwg|dxf))#[0-9a-f]{1,16}$/i, '$1');

/** Çizim kimliği (kayıtlı durumla karşılaştırılır) */
export const docIdentity = (doc, { path = null, name = null } = {}) => ({ path: path || null, name: String(name || doc?.name || ''), uid: doc?.uid || null });
/**
 * Kayıtlı durum bu çizime mi ait? İki yol da biliniyorsa yol belirler (şablondan türeyen DXF'ler aynı belge UID'sini taşıyabilir);
 * .vcad'de durum dosyanın kendi içinden geldiği için taşınan / farklı kaydedilen proje UID ile de tanınır.
 */
export function sameIdentity(a, b) {
  if (!a || !b) return false;
  if (a.path && b.path && samePath(a.path, b.path)) return true;
  if (!a.uid || a.uid !== b.uid) return false;
  if (a.path && b.path) return /\.vcad$/i.test(b.path);
  return a.name === b.name || (!a.path && !!b.path); // yolsuz çizim: aynı ad ya da ilk kez kaydedilmiş
}
/**
 * Diyaloğun açılış durumu. st: kayıtlı {list, meta, doc, known}. Başka çizime aitse liste ve PDF bilgileri sıfırdan başlar;
 * aynı çizimde silinmiş paftalar düşer, son yayından sonra eklenenler (known'da olmayanlar) listeye girer.
 * @returns {{list: object[], meta: object, same: boolean, added: string[]}}
 */
export function restoreForDoc(st, ident, doc, { includeModel = false, name = null } = {}) {
  const fresh = () => sheetsForDoc(doc, { includeModel, name });
  if (!sameIdentity(st?.doc, ident)) return { list: fresh(), meta: {}, same: false, added: [] };
  const cur = new Set((doc?.layouts || []).map((L) => String(L.name)));
  const list = restoreList(st.list).filter((s) => s.src !== 'current' || s.layout == null || cur.has(s.layout));
  const known = new Set([...(Array.isArray(st.known) ? st.known.map(String) : []), ...list.filter((s) => s.src === 'current' && s.layout != null).map((s) => s.layout)]);
  const add = fresh().filter((s) => s.layout != null && !known.has(s.layout));
  let at = -1;
  list.forEach((s, i) => { if (s.src === 'current') at = i; });
  list.splice(at + 1, 0, ...add); // geçerli çizimin son sayfasının ardına
  return { list: list.length ? list : fresh(), meta: { ...(st.meta || {}) }, same: true, added: add.map((s) => s.layout) };
}

/** Çizim anahtarları → birbirinden farklı grup adları (PDF katman grubu, yer imi). Aynı adlı çizimler "plan", "plan (2)" olur */
export function uniqueGroups(keys) {
  const out = new Map(), used = new Set();
  for (const k of keys) {
    if (out.has(k)) continue;
    const b = baseOf(fileOfKey(k));
    let g = b, i = 2;
    while (used.has(g.toLowerCase())) g = `${b} (${i++})`;
    used.add(g.toLowerCase()); out.set(k, g);
  }
  return out;
}

// ---------------------------------------------------------------- Unicode yazı tipi seçimi

/** Yayın sayfalarında yerleşik yazı tiplerinin basamadığı karakterler (çizdirilmeyen / gizli katmanlar hariç). Dönen kümenin drawn alanı: yalnız SHX
 *  glifleriyle basılanlar (yazı tipi yalnız aranabilirlik için gerekir; eksikliği uyarı değildir) */
export function jobChars(pages) {
  const out = new Set(), seen = new Set(), shx = new Set(), real = new Set();
  const visit = (doc, skip) => {
    if (!doc?.items || seen.has(doc)) return;
    seen.add(doc);
    const lt = new Set([...(doc.ltypes || [])].filter(([, d]) => d?.elems?.some((e) => e.flag & 2 && needsUnicodeFont(e.text))).map(([k]) => k)); // çizgi tipine gömülü yazı (ör. ГАЗ)
    for (const it of doc.items.values()) for (const p of it.prims || []) {
      if (lt.size && p.t === 'pl') { const k = p.lt ?? doc.layers?.get(p.layer)?.lt; if (lt.has(k) && !skip?.(p.layer) && (!doc.primVisible || doc.primVisible(p))) { for (const e of doc.ltypes.get(k).elems) if (e.flag & 2) add(e.text); lt.delete(k); } continue; }
      if (p.t !== 'text' || !needsUnicodeFont(p.str) || skip?.(p.layer) || (doc.primVisible && !doc.primVisible(p))) continue;
      const to = p.sx && shxEnabled() && !layoutShx(p.sx, p.bx, p.str).missing ? shx : real;
      for (const ch of String(p.str)) if (needsUnicodeFont(ch) && !/\s/.test(ch)) { out.add(ch); to.add(ch); }
    }
  };
  const add = (s) => { if (needsUnicodeFont(s)) for (const ch of String(s)) if (needsUnicodeFont(ch) && !/\s/.test(ch)) { out.add(ch); real.add(ch); } };
  for (const pg of pages || []) { if (pg.opts?.title) for (const v of [...Object.values(pg.opts.title), ...titleLabels()]) add(v); add(outputNote([pg.doc, pg.opts?.layout?.modelDoc])); visit(pg.doc, pg.opts?.skipLayer); visit(pg.opts?.layout?.modelDoc, pg.opts?.skipLayer); }
  out.drawn = new Set([...shx].filter((ch) => !real.has(ch)));
  return out;
}
/** needed içinde yazı tiplerinin hiçbirinde bulunmayan karakterler */
export const missingOf = (fonts, needed) => [...needed].filter((ch) => !fonts.some((f) => f?.gid(ch)));
/** needed içinde yazı tipinde bulunmayan karakterler */
export const missingChars = (font, needed) => [...needed].filter((ch) => !font?.gid(ch));
/**
 * Adayları sırayla yükler; needed karakterlerin tümünü kapsayan ilk yazı tipi, yoksa en çoğunu kapsayan (eşitlikte öndeki).
 * @param {object[]} list  adaylar  @param {Set<string>} needed  @param {(entry) => Promise<{font, label}>} load gömülemeyende hata atar
 */
export async function pickFont(list, needed, load) {
  let best = null, miss = Infinity;
  for (const e of list) {
    let f; try { f = await load(e); } catch (err) { console.warn('PUBLISH: yazı tipi atlandı', e?.file, err?.message); continue; }
    const m = missingChars(f.font, needed).length;
    if (m < miss) { best = f; miss = m; }
    if (!m) break;
  }
  return best && (miss < needed.size || !needed.size) ? best : null;
}

/**
 * needed karakterlerini birlikte kapsayan yazı tipleri (en çok 4; ör. Arapça + Çince): [{font, label}]. Liste sırayla bir kez okunur, hepsi
 * kapsanınca durur; tek başına yeten yazı tipi öncelikli, sonra en çok karakteri kapsayan. needed boşsa ilk gömülebilir yazı tipi.
 * Dönüşün uncovered alanı: listedeki hiçbir yazı tipinde bulunmayanlar.
 */
export async function pickFonts(list, needed, load) {
  if (!needed.size) { const f = await pickFont(list, needed, load); return f ? [f] : []; }
  const cov = [], left = new Set(needed);
  for (const e of list) {
    let f; try { f = await load(e); } catch (err) { console.warn('PUBLISH: yazı tipi atlandı', e?.file, err?.message); continue; }
    const has = [...needed].filter((ch) => f.font.gid(ch));
    if (has.length === needed.size) return Object.assign([f], { uncovered: new Set() });
    if (has.length) cov.push({ e, has }); // dosya bellekte tutulmaz (büyük CJK dosyaları)
    for (const ch of has) left.delete(ch);
    if (!left.size) break;
  }
  const out = Object.assign([], { uncovered: left }), rest = new Set([...needed].filter((ch) => !left.has(ch)));
  while (rest.size && out.length < 4) {
    let best = null, k = 0;
    for (const c of cov) { const m = c.has.filter((ch) => rest.has(ch)).length; if (m > k) { best = c; k = m; } }
    if (!best) break;
    out.push(await load(best.e));
    for (const ch of best.has) rest.delete(ch);
  }
  return out;
}

const safeFile = (s) => String(s || 'sayfa').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim().slice(0, 100) || 'sayfa';

/**
 * Yayın işi. entries = [{sheet, doc, group}] (yalnız include olanlar sırayla). o: {options, font, resolveImage, meta, title}
 * @returns {{pages: object[], outline: object[], meta: object, files: string[], skipped: string[]}}
 */
export function publishJob(entries, o = {}) {
  const opt = normalizeOptions(o.options);
  const pages = [], outline = [], files = [], skipped = [], styles = new Set(), setups = new Set(), areas = [], blank = [];
  const groups = new Map();
  const used = new Set();
  for (const en of entries) {
    if (!en?.sheet?.include) continue;
    const spec = en.doc ? pageSpec(en.sheet, en.doc, { ...o, group: en.group }) : null;
    if (!spec) { skipped.push(en.sheet.label); continue; }
    if (spec.styleMissing) styles.add(spec.styleMissing);
    if (spec.setupMissing) setups.add(spec.setupMissing);
    if (isBlank(spec)) blank.push(en.sheet.label); else if (spec.areaNote) areas.push(en.sheet.label);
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
  return { pages, outline: opt.bookmarks ? outline : [], meta, files, skipped, stylesMissing: [...styles], setupsMissing: [...setups], areasMissing: areas, blank };
}

// ---------------------------------------------------------------- DSD (AutoCAD yayın listesi)

/** Sayfa listesini AutoCAD DSD metnine çevirir (yalnız sayfa sırası, çizim ve pafta adı; ayarlar VoltCAD'e özgü alanlarda) */
export function toDsd(list, { path = '', output = 'single', bookmarks = true, pdfName = '' } = {}) {
  const L = ['[DWF6Version]', 'Ver=1', '[DWF6MinorVersion]', 'MinorVer=1'];
  for (const s of list) {
    L.push(`[DWF6Sheet:${s.label}]`, `DWG=${s.src === 'file' ? fileOfKey(s.file) : path}`, `Layout=${s.layout == null ? 'Model' : s.layout}`, `Setup=${normalizeSetup(s.setup).named || ''}`, 'OriginalSheetPath=' + (s.src === 'file' ? fileOfKey(s.file) : path), 'Has Plot Port=0', 'Has3DDWF=0',
      `VoltCAD_Include=${s.include ? 1 : 0}`, `VoltCAD_Setup=${JSON.stringify(normalizeSetup(s.setup))}`);
  }
  L.push('[Target]', `Type=${output === 'separate' ? 5 : 6}`, `DWF=${pdfName}`, `OUT=`, 'PWD=', '[PdfOptions]', 'IncludeHyperlinks=TRUE', `CreateBookmarks=${bookmarks ? 'TRUE' : 'FALSE'}`, '[AutoCAD Block Data]', 'IncludeBlockInfo=0', '[SheetSet Properties]',
    `IsSheetSet=FALSE`, `IsHomogeneous=FALSE`, `SheetSet Name=`, `NoOfCopies=1`, `PlotStampOn=FALSE`, `ViewFile=FALSE`, `JobID=0`, `SelectionSetName=`, `AcadProfile=`, `CategoryName=`, `LogFilePath=`, `IncludeLayer=TRUE`,
    `LineMerge=FALSE`, `CurrentPrecision=`, `PromptForDwfName=TRUE`, `PwdProtectPublishedDWF=FALSE`, `PromptForPwd=FALSE`, `RepublishingMarkups=FALSE`, `PublishSheetSetMetadata=FALSE`,
    `PublishSheetMetadata=FALSE`, `3DDWFOptions=0 1`, `VoltCAD_Output=${output}`);
  return L.join('\r\n') + '\r\n';
}

/**
 * DSD metnindeki yayın türü: {output?, bookmarks?} (yalnız dosyada yazanlar). [Target] Type: 5 = sayfa başına PDF, 6 = tek çok
 * sayfalı PDF; başka türlerde (DWF, yazıcı) VoltCAD_Output varsa o kullanılır.
 */
export function parseDsdOptions(text) {
  const o = {};
  let sec = '', own = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (/^\[.*\]$/.test(line)) { sec = line.toLowerCase(); continue; }
    const m = /^([^=]+)=(.*)$/.exec(line);
    if (!m) continue;
    const k = m[1].trim(), v = m[2].trim();
    if (sec === '[target]' && k === 'Type') { if (v === '5') o.output = 'separate'; else if (v === '6') o.output = 'single'; }
    else if (sec === '[pdfoptions]' && k === 'CreateBookmarks' && /^(true|false)$/i.test(v)) o.bookmarks = /^true$/i.test(v);
    else if (k === 'VoltCAD_Output' && (v === 'single' || v === 'separate')) own = v;
  }
  if (!o.output && own) o.output = own;
  return o;
}

/**
 * DSD metni → sayfa listesi. currentPath: geçerli çizimin yolu/adı (eşleşen DWG= satırları 'current' olur).
 * İki tarafta da klasör varsa tam yol karşılaştırılır (göreli DWG= geçerli çizimin klasörüne göre çözülür); yalnız bir tarafta
 * yol yoksa (web) dosya adı yeterlidir.
 */
export function parseDsd(text, { currentPath = '' } = {}) {
  const out = [], named = new Map();
  let cur = null;
  const base = (p) => baseOf(p).toLowerCase();
  const hasDir = (p) => /[\\/]/.test(p);
  const setDwg = (s, v) => {
    if (!v) return;
    if (currentPath && isAbsPath(currentPath) && hasDir(v) && !isAbsPath(v)) v = joinPath(dirName(currentPath), v);
    const same = currentPath && (hasDir(v) && hasDir(currentPath) ? samePath(v, currentPath) : base(v) === base(currentPath));
    if (!same) { s.src = 'file'; s.file = v.slice(0, 1000); }
  };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    const sec = /^\[DWF6Sheet:(.*)\]$/.exec(line);
    if (sec) { cur = { id: sid(), src: 'current', file: null, layout: null, label: sec[1].slice(0, 200), include: true, setup: { ...DEFAULT_SETUP } }; out.push(cur); continue; }
    if (/^\[/.test(line)) { cur = null; continue; }
    if (!cur) continue;
    const m = /^([^=]+)=(.*)$/.exec(line);
    if (!m) continue;
    const k = m[1].trim(), v = m[2];
    if (k === 'DWG') setDwg(cur, v.trim());
    else if (k === 'Layout') cur.layout = /^model$/i.test(v) ? null : v.slice(0, 255);
    else if (k === 'Setup') named.set(cur, v.split('|')[0].trim()); // "ad" ya da "ad|ayarın alındığı çizim"
    else if (k === 'VoltCAD_Include') cur.include = v !== '0';
    else if (k === 'VoltCAD_Setup') { try { cur.setup = normalizeSetup(JSON.parse(v)); } catch { /* yok say */ } }
  }
  for (const [s, v] of named) if (v) s.setup = normalizeSetup({ ...s.setup, named: v });
  return out.slice(0, 2000);
}

/** Kalıcı kayıt (proje ext verisi) için sade liste */
export function serializeList(list) { return (list || []).map((s) => ({ src: s.src, file: s.file || null, layout: s.layout ?? null, label: String(s.label || ''), include: !!s.include, setup: normalizeSetup(s.setup) })); }
export function restoreList(arr) {
  return (Array.isArray(arr) ? arr : []).filter((s) => s && (s.src === 'current' || (s.src === 'file' && typeof s.file === 'string'))).slice(0, 2000)
    .map((s) => ({ id: sid(), src: s.src, file: s.file || null, layout: s.layout == null ? null : String(s.layout), label: String(s.label || '').slice(0, 200), include: s.include !== false, setup: normalizeSetup(s.setup) }));
}

// ---------------------------------------------------------------- görüntü çözücüler (IMAGE çıktısı)

/** JPEG EXIF yönü (APP1 "Exif", IFD0 etiketi 0x0112): 1..8; yoksa / okunamazsa 1 */
export function jpegOrientation(b) {
  if (!(b?.length > 4) || b[0] !== 0xff || b[1] !== 0xd8) return 1;
  let p = 2;
  while (p + 4 <= b.length && b[p] === 0xff) {
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0xda || m === 0xd9) break; // tarama verisi
    const len = (b[p + 2] << 8) | b[p + 3], s = p + 4, end = Math.min(b.length, p + 2 + len);
    if (len < 2) break;
    if (m === 0xe1 && end - s >= 14 && b[s] === 0x45 && b[s + 1] === 0x78 && b[s + 2] === 0x69 && b[s + 3] === 0x66 && !b[s + 4] && !b[s + 5]) {
      const v = new DataView(b.buffer, b.byteOffset + s + 6, end - s - 6), le = v.getUint16(0) === 0x4949;
      const ifd = v.getUint32(4, le);
      if (ifd + 2 > v.byteLength) return 1;
      const cnt = v.getUint16(ifd, le);
      for (let i = 0; i < cnt; i++) {
        const q = ifd + 2 + i * 12;
        if (q + 12 > v.byteLength) break;
        if (v.getUint16(q, le) === 0x0112) { const o = v.getUint16(q + 8, le); return o >= 1 && o <= 8 ? o : 1; }
      }
      return 1;
    }
    p += 2 + len;
  }
  return 1;
}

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
  try { raw = unzlibLimited(z, (w * ch + 1) * h + 65536); } catch { return null; }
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
  if (jpegOrientation(bytes) !== 1) return null; // PDF görüntüleyicileri EXIF yönünü uygulamaz: tuval döndürülmüş pikselleri verir
  const sz = jpegSize(bytes);
  return sz ? { ...sz, jpeg: bytes } : null;
}
