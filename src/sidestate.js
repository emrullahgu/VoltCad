// Nesne dışı çizim durumu komutla birlikte geri alınır (AutoCAD U): komutun açtığı katman ve blok tanımı, yazı stili, çizgi tipi, çizimle
// saklanan sistem değişkenleri (FILLETRAD, CLAYER, PDMODE…), çizimin VoltCAD ayarları (ağ modeli, katman filtreleri, şema ayarları…) ve pano projesi.
// Komut kendi geri alma kancasını yazmışsa ikinci uygulama aynı değeri yazar. İzlenen durum son bakıştan beri değiştiyse fark, arada açılan
// adıma eklenir; adım açılmadıysa kendi adımı olur: Ctrl+Z eski bir adımı sessizce geri almaz.
import { registry as EXT, getHost } from './ext-api.js';
import { SYSVARS } from './sysvars.js';
import { DXF_LACKS } from './docdata.js';
import { allEntities } from './lossreport.js';
import { projectSig } from './tabs/projects.js';
import { estimateBytes } from './undomem.js';
import { t, tn } from './i18n.js';

/** İzlenmeyen çizim verisi: hesap sonuçları ve içe aktarılan modeller (büyük; çizimi değiştirmez, yeniden üretilir), kendi oturumu olanlar */
export const UNTRACKED_DATA = new Set(['lightcalc', 'radiosity', 'ifc', 'compare', 'cloud', 'i18n', 'actrec']);
/** Görünüm yardımcıları: durum çubuğu ve işlev tuşlarıyla açılıp kapanır, çizimi değiştirmez */
export const UNTRACKED_VARS = new Set(['ORTHOMODE', 'GRIDMODE', 'GRIDUNIT', 'SNAPMODE', 'SNAPUNIT', 'SNAPSTYL', 'SNAPISOPAIR', 'SNAPANG', 'SNAPBASE']);
const TABLES = ['layers', 'textStyles', 'ltypes'];

const base = new WeakMap(); // model belgesi → son bakıştaki durum
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const modelOf = (doc) => doc?._model || doc;
const ctxOf = (model) => { const H = getHost(), on = H?.modelDoc === model; return { doc: model, ...(on ? { editor: H.editor, app: H.app } : {}) }; };
// uid kaydederken damgalanır; boş alan yazılmamış alanla aynıdır
const plain = (r) => { const o = {}; for (const k of Object.keys(r)) if (k !== 'uid' && r[k] != null && r[k] !== '' && r[k] !== false && !(k === 'transparency' && !r[k])) o[k] = r[k]; return o; };
const hooksOf = () => (EXT.nativeHooks || []).filter((k) => k.key in DXF_LACKS && !UNTRACKED_DATA.has(k.key));

function read(model) {
  const s = { stack: model.undoStack, tops: new Map(), blocks: new Map(model.blocks), vars: {}, data: {} };
  for (const T of TABLES) s[T] = new Map([...model[T]].map(([k, r]) => [k, { ref: r, v: structuredClone(plain(r)) }]));
  const ctx = ctxOf(model);
  for (const e of Object.values(SYSVARS.entries)) if (e.scope === 'drawing' && !e.readOnly && !UNTRACKED_VARS.has(e.name)) s.vars[e.name] = SYSVARS.get(e.name, ctx);
  for (const k of hooksOf()) { try { s.data[k.key] = JSON.stringify(k.save(model)); } catch { /* kaydedilemeyen veri izlenmez */ } }
  const p = getHost()?.modelDoc === model ? getHost().project?.() : null;
  if (p) Object.assign(s, { proj: p, sig: projectSig(p), copy: structuredClone(p) });
  return s;
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** Projenin değişen alanları: [{path, a, b}]. Sırası ve sayısı değişmeyen kayıt listeleri alan alan, ötekiler bütün olarak karşılaştırılır */
function projectDiff(a, b, path = [], out = []) {
  if (same(a, b)) return out;
  const rows = Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every(isObj) && b.every(isObj);
  if (rows || (isObj(a) && isObj(b))) { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (path.length || k !== 'cur') projectDiff(a[k], b[k], [...path, k], out); } else out.push({ path, a, b });
  return out;
}
/** Farkı projeye yazar; arada başka değer yazılmış alana dokunulmaz. Dönüş: dokunulmayan alan sayısı */
function putProject(p, diff, side) {
  const other = side === 'a' ? 'b' : 'a', cur = p.list?.[p.cur];
  let left = 0;
  for (const d of diff) {
    const key = d.path.at(-1), o = d.path.slice(0, -1).reduce((x, k) => x?.[k], p), v = d[side], now = o?.[key];
    if (!o || (!same(now, d[other]) && !same(now, v))) { left++; continue; }
    if (Array.isArray(now) && Array.isArray(v)) { // dizi ve değişmeyen satırlar aynı nesne kalır
      const old = [...now];
      now.splice(0, now.length, ...v.map((x) => { const i = old.findIndex((y) => same(x, y)); return i < 0 ? structuredClone(x) : old.splice(i, 1)[0]; }));
    } else if (v === undefined) delete o[key]; else o[key] = structuredClone(v);
  }
  if (Array.isArray(p.list)) p.cur = Math.max(0, p.list.indexOf(cur));
  return left;
}

/** İki durumun farkı: [{kind, key, a, b}] (a: önceki, b: sonraki) */
function changesOf(a, b) {
  const out = [];
  for (const T of TABLES) for (const k of new Set([...a[T].keys(), ...b[T].keys()])) if (!same(a[T].get(k)?.v, b[T].get(k)?.v)) out.push({ kind: T, key: k, a: a[T].get(k), b: b[T].get(k) });
  for (const k of new Set([...a.blocks.keys(), ...b.blocks.keys()])) if (a.blocks.get(k) !== b.blocks.get(k)) out.push({ kind: 'blocks', key: k, a: a.blocks.get(k), b: b.blocks.get(k) });
  for (const k of Object.keys(b.vars)) if (k in a.vars && !same(a.vars[k], b.vars[k])) out.push({ kind: 'vars', key: k, a: a.vars[k], b: b.vars[k] });
  for (const k of Object.keys(b.data)) if (a.data[k] !== b.data[k]) out.push({ kind: 'data', key: k, a: a.data[k], b: b.data[k] });
  // başka proje nesnesi: sekme değişti ya da dosya açıldı. İmza aynıysa yalnız pencerelerin açılış değerleri eklenmiştir
  if (b.proj && a.proj === b.proj && a.sig !== b.sig) out.push({ kind: 'project', key: '', diff: projectDiff(a.copy, b.copy) });
  return out;
}

/** Çizimde adı geçen katman, blok, stil ve çizgi tipleri: başka bir adımın kullandığı tanım silinmez */
function namesInUse(model) {
  const n = { layers: new Set(['0']), blocks: new Set(), textStyles: new Set(['STANDARD']), ltypes: new Set() }, up = (v) => String(v || '').toUpperCase();
  for (const e of allEntities(model)) {
    n.layers.add(e.layer); n.blocks.add(e.name); n.textStyles.add(up(e.styleName)); n.ltypes.add(up(e.lineType));
    for (const a of e.attribs || []) n.layers.add(a.layer);
  }
  for (const L of model.layers.values()) n.ltypes.add(up(L.lt));
  return n;
}

/** phase 'put': nesnelerden önce (blok tanımı eklemeden önce yerinde olmalı); 'drop': nesnelerden sonra (kullanılmayan tanım silinir) */
function apply(model, list, side, phase) {
  if (phase === 'drop') {
    let used = null;
    for (const c of list) if (c.kind in model && !c[side] && !(used ||= namesInUse(model))[c.kind].has(c.key)) model[c.kind].delete(c.key);
  } else for (const c of list) {
    const v = c[side];
    if (c.kind === 'project') {
      const H = getHost(), p = H?.modelDoc === model ? H.project?.() : null, left = p ? putProject(p, c.diff, side) : 0;
      if (p) { if (H.setProject) H.setProject(p); else H.saveProject?.(); EXT.projectRestored?.(); }
      if (left) H.app?.message?.(tn('{n} proje alanı sonradan değiştirildiği için olduğu gibi bırakıldı.', left), true);
    } else if (c.kind === 'data') EXT.nativeHooks.find((k) => k.key === c.key)?.load(model, v === undefined ? undefined : JSON.parse(v));
    else if (c.kind === 'blocks') { if (v) model.blocks.set(c.key, v); }
    else if (c.kind in model && v) {
      const r = model[c.kind].get(c.key) || v.ref; // tanım nesnesi korunur: açık paneller ona bağlıdır
      if (!same(plain(r), v.v)) { for (const k of Object.keys(r)) if (k !== 'uid') delete r[k]; Object.assign(r, structuredClone(v.v)); }
      model[c.kind].set(c.key, r);
    }
  }
  // değişkenler son: geçerli katman, silinecek katmandan önce ve yeniden eklenen katmandan sonra seçilir
  if (phase === 'put') for (const c of list) if (c.kind === 'vars') { try { SYSVARS.set(c.key, c[side], { ctx: ctxOf(model), source: 'undo' }); } catch { /* değer artık geçerli değil */ } }
  if (list.some((c) => c.kind === 'layers' || c.key === 'CLAYER')) getHost()?.renderLayers?.();
}

const labelOf = (list) => {
  const c = list[0];
  return c.kind === 'project' ? t('pano cetvelleri, devreler ve pano hesap ayarları') : c.kind === 'vars' ? c.key : c.kind === 'data' ? t(DXF_LACKS[c.key].label) : c.kind === 'layers' ? t('Katman') : c.kind === 'blocks' ? t('Blok') : c.kind === 'textStyles' ? t('Yazı stili') : t('Çizgi tipi');
};

const sideHooks = (model, list, h) => ({
  ...h,
  bytes: (h?.bytes || 0) + estimateBytes(list.filter((c) => c.kind !== 'blocks')),
  before: (dir) => { apply(model, list, dir === 'undo' ? 'a' : 'b', 'put'); h?.before?.(dir); }, // document.js: nesneler uygulanmadan önce
  undo: () => { h?.undo?.(); apply(model, list, 'a', 'drop'); },
  redo: () => { h?.redo?.(); apply(model, list, 'b', 'drop'); },
});

/** Son bakıştan beri değişen durumu geri alma adımına bağlar. doc: etkin belge (model ya da pafta) */
export function settleSide(doc) {
  const model = modelOf(doc);
  if (!Array.isArray(model?.undoStack) || !model.layers) return;
  const was = base.get(model), now = read(model), top = doc.undoStack.at(-1);
  if (was?.stack === model.undoStack) {
    const list = changesOf(was, now);
    if (list.length && !EXT.reviewActive?.()) {
      if (top && was.tops.has(doc) && was.tops.get(doc) !== top) {
        top.hooks = sideHooks(model, list, top.hooks);
      } else {
        const dirty = model.dirty;
        doc.commit(labelOf(list), [], sideHooks(model, list));
        if (list.every((c) => c.kind === 'project')) model.dirty = dirty; // projenin kaydı ayrı izlenir (src/tabs/manager.js projectChanged)
        else model.dirty = true;
      }
    }
    now.tops = was.tops;
  }
  now.tops.set(doc, doc.undoStack.at(-1));
  base.set(model, now);
}
/** Durumu adım açmadan kabul eder (geri al / yinele ve başka eşten gelen değişiklik sonrası) */
export function acceptSide(doc) {
  const model = modelOf(doc), was = base.get(model);
  if (was?.stack !== model?.undoStack) return;
  const now = read(model);
  now.tops = was.tops; now.tops.set(doc, doc.undoStack.at(-1));
  base.set(model, now);
}
let timer = null;
/** Proje kaydedildi: değişiklik, onu yapan işin adımına ya da kendi adımına bağlanır. İş sürerken (kaydet, sonra commit) beklenir */
export function projectSettle(getDoc) { clearTimeout(timer); timer = setTimeout(() => settleSide(getDoc()), 0); }
EXT.sideState = { settle: settleSide, accept: acceptSide };
