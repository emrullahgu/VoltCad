// Ü5.3 — İçerik kaynakları: DesignCenter ve Bloklar paletinin ortak hizmeti. Kaynak = tanımları okunabilen çizim
// (geçerli çizim ya da ayrı yüklenen DWG / DXF / VCAD). Saf kopyalama: src/content.js. DOM yalnız dosya seçiminde.
//
// Gizlilik: dosyalar yalnız bu cihazda okunur; saklanan tek şey yerel depoda dosya yolu ve blok adıdır.
// Başka bir kaynak türü eklemek (ör. bulut klasörü): registerContentSource({ id, label, items: [{ name, open: async () => kaynak }] })  (kaynak: openData sonucu)
import { getHost, registry } from '../ext-api.js';
import { CadDocument } from '../document.js';
import { contentLoadSteps, loadQuiet } from '../quietload.js';
import { fileLoss, noticeLoss } from './openguard.js';
import { decodeVcad, vcadInput } from '../vcadfile.js';
import { importDimStyles } from '../dimstyle.js';
import { blockDeps } from '../block/core.js';
import { blockPreviewSvg } from '../palettes.js';
import { installFrom, importDefs, kindNoun, normalizeFiles, normalizeFavs, isDrawingFile } from '../content.js';
import { tableTx, stageTables } from '../tabletx.js';
import { isReviewActive } from './review.js';
import { setDocPageSetups, setCurrentPageSetup } from '../plot/pagesetup.js';
import { restoreFieldsFromDxf } from '../fields.js';
import { t, tn } from '../i18n.js';

const KEY = 'voltcad.content';
const H = () => getHost();
const desk = () => (typeof window !== 'undefined' && window.desktop) || null;
export const modelDoc = () => H().modelDoc || H().doc;
export const say = (s, err = false) => (H().app?.message ? H().app.message(s, err) : H().toast?.(s, err));

// ---------------- kalıcı liste ----------------
let store = null;
function load() {
  if (store) return store;
  let o = null;
  try { o = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { /* bozuk kayıt */ }
  store = { libs: normalizeFiles(o?.libs), recent: normalizeFavs(o?.recent, 50), favs: normalizeFavs(o?.favs) };
  if (!o) { // Ü3.9 paletinin son kullanılanları
    try { store.recent = normalizeFavs((JSON.parse(localStorage.getItem('voltcad.blocks.recent') || '[]') || []).map((name) => ({ name })), 50); } catch { /* yok say */ }
  }
  return store;
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* kota */ } }
export const libs = () => load().libs;
export const recentBlocks = () => load().recent;
export const favBlocks = () => load().favs;
export function pushLib(name, path) { if (!path) return; load().libs = normalizeFiles([{ name, path }, ...libs()]); save(); }
export function dropLib(path) { load().libs = libs().filter((f) => f.path !== path); save(); }
export function pushRecentBlock(name, src = null) { load().recent = normalizeFavs([refOf(name, src), ...recentBlocks()], 50); save(); }
const refOf = (name, src) => ({ name, path: src && !src.current ? src.path || src.id : null, file: src && !src.current ? src.name : '' });
const sameRef = (a, b) => a.name.toUpperCase() === b.name.toUpperCase() && (a.path || '') === (b.path || '');
export const isFav = (name, src) => { const r = refOf(name, src); return favBlocks().some((f) => sameRef(f, r)); };
export function toggleFav(name, src) {
  const r = refOf(name, src), on = isFav(name, src);
  load().favs = on ? favBlocks().filter((f) => !sameRef(f, r)) : normalizeFavs([...favBlocks(), r]);
  save();
  return !on;
}

// ---------------- kaynaklar ----------------
const open = new Map(); // id (yol ya da "mem:ad") → {id, name, path, doc}
const MAX_OPEN = 8;
let current = null;
export function currentSource() {
  const doc = modelDoc();
  if (current?.doc !== doc) current = { id: '', current: true, path: null, doc };
  current.name = H().app?.fileName || t('Geçerli çizim');
  return current;
}
export const openSources = () => [...open.values()];
export const sourceById = (id) => (!id ? currentSource() : open.get(id) || null);
export const closeSource = (id) => open.delete(id);

const decodeText = (b) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1254').decode(b); } };
const lossOf = new WeakMap(); // eksik okunan dosyanın iletileri
async function parse(name, data, whole = false) {
  const buf = data instanceof ArrayBuffer ? data.slice(0) : new Uint8Array(data).slice().buffer;
  const d = new CadDocument();
  if (/\.vcad$/i.test(name)) {
    const crc = [], pack = decodeVcad(vcadInput(buf, decodeText), { onBadCrc: (n) => crc.push(n) }), o = pack.obj;
    if (o?.format !== 'voltcad') throw new Error(t('VoltCAD proje dosyası değil'));
    const saved = registry.nativeHooks; // kancalar yüklenen belgeyi geçerli çizim sayar
    registry.nativeHooks = [];
    try { d.loadNative(o, name); } finally { registry.nativeHooks = saved; }
    const ds = o.docExt?.dimstyle;
    if (ds?.tbl) d._dimStyles = structuredClone(ds);
    if (o.docExt?.tablestyles?.tbl) d.tableStyles = structuredClone(o.docExt.tablestyles);
    if (o.docExt?.pagesetups) setDocPageSetups(d, o.docExt.pagesetups);
    const b = o.docExt?.actrec?.sysvars?.INSBASE; // BASE: kancalar kapalıyken yüklenmez
    if (Array.isArray(b) && b.every(Number.isFinite)) (d.header ||= {}).INSBASE = { x: b[0], y: b[1], z: b[2] || 0 };
    if (crc.length || pack.warnings.length) lossOf.set(d, fileLoss(name, { damage: { kind: 'vcad', truncated: false, crc, missing: pack.warnings.length } }));
    return d;
  }
  const app = H()?.app;
  if (!app?.parseCad) throw new Error(t('DWG/DXF ayrıştırıcısı hazır değil'));
  const { db } = await app.parseCad(name, buf);
  // model alanı nesneleri tanım listesinde gösterilmez: büyük çizimde geometri hesabı yapılmasın
  const ms = (db.blocks || []).find((b) => /^\*model_space$/i.test(b.name))?.handle;
  const paper = new Set((db.layouts || []).map((l) => l.br).filter((x) => x && x !== ms));
  loadQuiet(d, whole ? db : { ...db, entities: (db.entities || []).filter((e) => e.isInPaperSpace || paper.has(e.ownerBlockRecordSoftId)) }, name, await contentLoadSteps());
  restoreFieldsFromDxf(d); // şablon antetindeki alanlar hedef paftayı izler
  if (db.dimstyles?.length) importDimStyles(d, db.dimstyles);
  lossOf.set(d, fileLoss(name, db));
  (await import('./plot.js')).loadPageSetups(db, d); // r6-pafta: şablon paftası sayfa ayarıyla gelir
  return d;
}
/** Dosya içeriğini kaynak olarak yükler; aynı dosya yeniden açılırsa yenilenir. whole: model alanı da okunur, tek kullanımlıktır (INSERTFILE) */
export async function openData(name, data, path = null, whole = false) {
  if (!isDrawingFile(name)) throw new Error(t('Desteklenmeyen dosya: {name}', { name }));
  busy(true);
  let src;
  try {
    const doc = await parse(name, data, whole), id = path || `mem:${name}`;
    src = whole ? { id, name, path: null, doc } : { id, name, path, doc };
    if (!whole) {
      open.delete(id);
      open.set(id, src);
      while (open.size > MAX_OPEN) open.delete(open.keys().next().value);
      pushLib(name, path);
    }
  } finally { busy(false); }
  await noticeLoss(lossOf.get(src.doc));
  return src;
}
function busy(on) {
  if (typeof document === 'undefined') return;
  document.querySelector('#busy')?.classList.toggle('on', on);
  const el = document.querySelector('#busyText'); if (el && on) el.textContent = t('Okunuyor…');
}
/** Kayıtlı yolu açar (masaüstü; yalnız uygulamanın güvendiği yollar okunur) */
export async function openPath(path, name = path.split(/[\\/]/).pop(), whole = false) {
  const hit = whole ? null : open.get(path);
  if (hit) return hit;
  const r = path.startsWith('mem:') ? null : await desk()?.openPath?.(path);
  if (!r?.data) throw new Error(t('"{name}" okunamadı: dosya taşınmış olabilir. "Çizim aç…" ile yeniden seçin.', { name }));
  return openData(r.name || name, r.data, r.path || path, whole);
}
/** Dosya seçtirir → kaynak | null */
export async function pickSource(whole = false) {
  const dk = desk();
  if (dk?.openFile) { const r = await dk.openFile([{ name: t('Çizim'), extensions: ['dwg', 'dxf', 'vcad'] }]); return r ? openData(r.name, r.data, r.path || null, whole) : null; }
  const [f] = await pickInput({ accept: '.dwg,.dxf,.vcad' });
  return f ? openData(f.name, await f.arrayBuffer(), null, whole) : null;
}
function pickInput({ accept = '', folder = false }) {
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; if (accept) i.accept = accept;
    if (folder) { i.webkitdirectory = true; i.multiple = true; }
    i.addEventListener('change', () => res([...(i.files || [])])); i.addEventListener('cancel', () => res([]));
    i.click();
  });
}
/** Klasördeki çizimler (oturum boyunca): [{name, rel, file}] — dosyalar seçilince okunur */
export async function pickFolder() {
  const files = (await pickInput({ folder: true })).filter((f) => isDrawingFile(f.name));
  return files.slice(0, 5000).map((f) => ({ name: f.name, rel: f.webkitRelativePath || f.name, file: f })).sort((a, b) => a.rel.localeCompare(b.rel, 'tr', { numeric: true }));
}
const extra = []; // başka kaynak türleri
export function registerContentSource(s) { extra.push(s); }
export const extraSources = () => extra;

// ---------------- önizleme ----------------
const thumbs = new WeakMap(); // blok tanımı → {ents, size, svg}
/** Blok önizlemesi (SVG metni; yazılar kaçışlı). Tanım değişmedikçe yeniden hesaplanmaz */
export function blockSvg(doc, name, size = 56) {
  const b = doc.blocks.get(name);
  if (!b) return '';
  const c = thumbs.get(b);
  if (c && c.ents === b.entities && c.n === b.entities?.length && c.size === size) return c.svg;
  let svg = '';
  try { svg = blockPreviewSvg({ name, entities: b.entities || [], deps: [...blockDeps(doc.blocks, [name])].filter((n) => n !== name).map((n) => doc.blocks.get(n)).filter(Boolean) }, size); } catch { /* çizilemeyen blok */ }
  thumbs.set(b, { ents: b.entities, n: b.entities?.length, size, svg });
  return svg;
}

// ---------------- çizime alma ----------------
const blocked = () => { if (!isReviewActive()) return false; say(t('İnceleme modunda çizime içerik eklenemez'), true); return true; };
function refresh() { const h = H(); h.renderLayers?.(); h.app?.renderLayoutTabs?.(); h.renderer?.request?.(); h.updateTitle?.(); }
const txCtx = () => ({ doc: modelDoc(), ed: H().editor, lead: H().editor.doc, refresh });

/** Tanımları tek geri alma adımıyla kopyalar → eklenen sayısı */
export function importInto(src, kind, names, { redefine = false } = {}) {
  if (blocked() || !names.length) return 0;
  const dst = modelDoc();
  if (src.doc === dst && kind !== 'layouts') { say(t('Bu içerik zaten geçerli çizimde.')); return 0; }
  if (redefine && kind === 'blocks' && placer?.editing?.()) { say(t('Blok düzenleyici açık: önce BSAVE ya da BCLOSE yapın'), true); return 0; } // BSAVE yeni tanımı ezerdi
  const label = `${kindNoun(kind)}: ${names.length === 1 ? names[0] : names.length}`;
  let res;
  const putPages = () => { for (const [n, p] of res?.pages || []) setCurrentPageSetup(dst, n, p); }, pageHooks = { undo: () => { for (const [n] of res?.pages || []) if (dst._pageSetups?.current) delete dst._pageSetups.current[n]; }, redo: putPages };
  try {
    res = tableTx({ ...txCtx(), hooks: pageHooks }, label, () => {
      res = redefine && kind === 'blocks' ? { added: names.map((n) => installFrom(dst, src.doc, n, { redefine }).name), kept: [] } : importDefs(dst, src.doc, kind, names);
      putPages(); // adım yazılmadan önce: kayıt kancaları (ortak çalışma, işlem günlüğü) sayfa ayarını da görür
      return res;
    }).res;
  } catch (err) { say(err.message, true); return 0; }
  const parts = [];
  if (res.added.length) parts.push(tn('{n} tanım eklendi', res.added.length));
  if (res.kept.length) parts.push(tn('{n} tanım çizimde zaten vardı, korundu', res.kept.length));
  say(parts.join(' · '));
  return res.added.length;
}

let placer = null; // blocks.js: {place(ed, st, stage), defaults(doc, name), editing(): BEDIT'te açık blok}
export function setPlacer(p) { placer = p; }
/**
 * Bloğu yerleştirir: tanım (yoksa) kurulur ve ilk ekleme ile AYNI geri alma adımına yazılır; vazgeçilirse tanım kalmaz.
 * opts: {pickPoint, x, y, sx, sy, uniform, rotDeg, askScale, askRot, repeat, explode, unitScale, redefine} → yerleştirme başladı mı
 */
export function placeBlock(src, name, { redefine = false, ...opts } = {}) {
  if (blocked() || !placer) return false;
  const ed = H().editor;
  for (let i = 0; i < 6 && (ed.tool || ed.pendingCommand); i++) ed.cancel(true); // şeffaf komut sürüyorsa önce o, sonra dış komut
  let stage = null, as = name;
  if (src && !src.current && src.doc !== modelDoc()) {
    try { stage = stageTables(txCtx(), () => installFrom(modelDoc(), src.doc, name, { redefine })); } catch (err) { say(err.message, true); return false; }
    as = stage.res.name;
    if (stage.res.kept && !redefine) say(t('"{name}" çizimde zaten tanımlı; çizimdeki tanım kullanılıyor.', { name: as }));
    if (stage.empty) stage = null;
  }
  if (!modelDoc().blocks.has(as)) { say(t('Blok yok: {name}', { name: as }), true); return false; }
  pushRecentBlock(name, src);
  return placer.place(ed, { ...placer.defaults(modelDoc(), as), sx: 1, sy: 1, sz: 1, uniform: true, rotDeg: 0, explode: false, repeat: false, unitScale: true, pickPoint: true, ...opts, name: as, values: {} }, stage);
}
