// Nesne dışı çizim durumu komutla birlikte geri alınır (AutoCAD U): komutun açtığı katman ve blok tanımı, yazı stili, çizgi tipi, çizimle
// saklanan sistem değişkenleri (FILLETRAD, CLAYER, PDMODE…), çizimin VoltCAD ayarları (ağ modeli, katman filtreleri, şema ayarları…) ve pano projesi.
// Komutun kendi geri alma kancası önce çalışır, burada yalnız ondan sonra hâlâ farklı olan yazılır. İzlenen durum son bakıştan beri değiştiyse fark, arada açılan
// adıma eklenir; adım açılmadıysa kendi adımı olur: Ctrl+Z eski bir adımı sessizce geri almaz.
// Yükleyen: src/ext/undo.js (görüntüleyici paketinde yoktur).
import { registry as EXT, getHost, extContent, isExtFresh, isExtStart, onActiveDoc, registerInit } from './ext-api.js';
import { SYSVARS } from './sysvars.js';
import { DXF_LACKS } from './docdata.js';
import { allEntities } from './lossreport.js';
import { rebuildRefs } from './xref.js';
import { projectSig } from './tabs/projects.js';
import { estimateBytes, liveOp } from './undomem.js';
import { t, tn, N_ } from './i18n.js';

/** İzlenmeyen çizim verisi: hesap sonuçları ve içe aktarılan modeller (büyük; çizimi değiştirmez, yeniden üretilir), kendi oturumu olanlar */
export const UNTRACKED_DATA = new Set(['lightcalc', 'radiosity', 'ifc', 'compare', 'cloud', 'i18n', 'actrec']);
/** Görünüm yardımcıları: durum çubuğu ve işlev tuşlarıyla açılıp kapanır, çizimi değiştirmez */
export const UNTRACKED_VARS = new Set(['ORTHOMODE', 'GRIDMODE', 'GRIDUNIT', 'SNAPMODE', 'SNAPUNIT', 'SNAPSTYL', 'SNAPISOPAIR', 'SNAPANG', 'SNAPBASE']);
const TABLES = ['layers', 'textStyles', 'ltypes'];

const base = new WeakMap(); // model belgesi → son bakıştaki durum
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const sortKeys = (_, v) => (isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v);
const text = (v) => JSON.stringify(v, sortKeys);
const same = (a, b) => a === b || text(a) === text(b); // silinip yeniden yazılan alan sona geçer: sıra fark sayılmaz
const modelOf = (doc) => doc?._model || doc;
const ctxOf = (model) => { const H = getHost(), on = H?.modelDoc === model; return { doc: model, ...(on ? { editor: H.editor, app: H.app } : {}) }; };
// uid kaydederken damgalanır; boş alan yazılmamış alanla aynıdır
const plain = (r) => { const o = {}; for (const k of Object.keys(r)) if (k !== 'uid' && r[k] != null && r[k] !== '' && (k === 'plot' ? r[k] === false : r[k] !== false) && !(k === 'transparency' && !r[k])) o[k] = r[k]; return o; }; // plot: yazılmamışsa çizdirilir
/** DXF'te de taşınan, ama değiştiren komutların adım açmadığı veriler */
const MORE_DATA = { limits: N_('Çizim sınırları'), pagesetups: N_('Sayfa ayarı'), annoscale: N_('Ek açıklama ölçeği'), dimstyle: N_('Ölçü stili') };
const hooksOf = () => (EXT.nativeHooks || []).filter((k) => (k.key in DXF_LACKS && !UNTRACKED_DATA.has(k.key)) || k.key in MORE_DATA);
const saved = (k, model) => { try { return JSON.stringify(k.save(model)); } catch { return null; } }; // null: kaydedilemeyen veri izlenmez
// TEXTSIZE yazılmamışsa yakınlaştırmaya göre değişir: yalnız yazılan değer izlenir
const UCS = 'UCS'; // değişken değildir: model alanının koordinat sistemi (.vcad ucs)
const varOf = (name, ctx) => (name === UCS ? ctx.editor?.modelUcs?.() || null : name === 'TEXTSIZE' ? ctx.app?.textHeight || 0 : SYSVARS.get(name, ctx));
const tracked = (e) => (e.scope === 'drawing' && !e.readOnly && !UNTRACKED_VARS.has(e.name)) || e.name === 'CECOLOR'; // geçerli renk .vcad'e geçerli katmanla birlikte yazılır
function setVar(name, v, ctx) {
  if (same(varOf(name, ctx), v)) return;
  if (name === UCS) { if (ctx.app?.inLayout) ctx.editor.ucsOf.set(ctx.doc, v); else ctx.editor?.pickUcs(v); } else if (name === 'TEXTSIZE') { if (ctx.app) ctx.app.textHeight = v; } else try { SYSVARS.set(name, v, { ctx, source: 'undo' }); } catch { /* değer artık geçerli değil */ }
}
/** Projenin kopyası; kendiliğinden oluşan hesap ayarları (ext-api extData) olmadan */
const projCopy = (p) => structuredClone({ ...p, ext: Object.fromEntries(Object.entries(p.ext || {}).map(([k, v]) => [k, extContent(v)]).filter(([, v]) => v !== undefined)) });

/** Tablonun bloğu (_tkey) izlenmez: modelden kurulur ve kullanılmayınca atılır (src/table/geom.js), kullanıcının değişikliği değildir */
function read(model) {
  const s = { stack: model.undoStack, tops: new Map(), blocks: new Map([...model.blocks].filter(([, b]) => !b?._tkey)), vars: {}, data: {} };
  for (const T of TABLES) s[T] = new Map([...model[T]].map(([k, r]) => [k, { ref: r, v: structuredClone(plain(r)) }]));
  const ctx = ctxOf(model);
  for (const e of Object.values(SYSVARS.entries)) if (tracked(e)) s.vars[e.name] = varOf(e.name, ctx);
  s.vars[UCS] = varOf(UCS, ctx);
  for (const k of hooksOf()) s.data[k.key] = saved(k, model);
  const p = getHost()?.modelDoc === model ? getHost().project?.() : null;
  if (p) Object.assign(s, { proj: p, sig: projectSig(p), copy: projCopy(p) });
  return s;
}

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
  p.ext ||= {};
  for (const d of diff) {
    const key = d.path.at(-1), o = d.path.slice(0, -1).reduce((x, k) => x?.[k], p), v = d[side], raw = o?.[key], ext = d.path.length === 2 && d.path[0] === 'ext';
    // açık sekmenin az önce yeniden oluşturduğu ayar yok sayılır; adımın yazdığı içerikse (iş biter bitmez Ctrl+Z) geri alınır
    // pano listesinin bütünü: pencerelerin sonradan eklediği açılış değerleri (uid, iec61439, düşüm sınırları) değişiklik değildir (projectSig kuralı)
    const eq = d.path.length === 1 && key === 'list' ? (x, y) => same(x, y) || (Array.isArray(x) && Array.isArray(y) && projectSig({ list: x }) === projectSig({ list: y })) : same;
    const now = !ext ? raw : isExtFresh(raw) && !same(raw, d[other]) ? undefined : extContent(raw);
    if (o && eq(now, v)) continue;
    if (!o || !eq(now, d[other])) { left++; continue; }
    if (Array.isArray(now) && Array.isArray(v)) { // dizi ve değişmeyen satırlar aynı nesne kalır
      const old = [...now];
      now.splice(0, now.length, ...v.map((x) => { const i = old.findIndex((y) => same(x, y) || (eq !== same && eq([x], [y]))); return i < 0 ? structuredClone(x) : old.splice(i, 1)[0]; }));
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
  for (const k of Object.keys(b.data)) if (a.data[k] !== b.data[k] && a.data[k] !== null && b.data[k] !== null) out.push({ kind: 'data', key: k, a: a.data[k], b: b.data[k] });
  // başka proje nesnesi: sekme değişti ya da dosya açıldı. İmza aynıysa yalnız pencerelerin açılış değerleri eklenmiştir
  // hesabın oluşturduğu kayıt 1 sn sonra başlangıç sayılınca kopyadan düşer (ext-api noteDefault): içeriği değişmediyse fark değildir
  const kept = (d) => d.path.length === 2 && d.path[0] === 'ext' && d.b === undefined && same(b.proj.ext?.[d.path[1]], d.a);
  const diff = b.proj && a.proj === b.proj && a.sig !== b.sig ? projectDiff(a.copy, b.copy).filter((d) => !kept(d)) : [];
  if (diff.length) out.push({ kind: 'project', key: '', diff });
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

/** Eklemeler nesnelerden ve komutun kendi kancasından önce: nesne eklenirken katmanı ve bloğu yerinde olmalı */
function addDefs(model, list, side) {
  for (const c of list) if (c.kind in model && c[side] && !model[c.kind].has(c.key)) model[c.kind].set(c.key, c.kind === 'blocks' ? c[side] : c[side].ref);
}
/** Kalanlar sonra: hâlâ farklı olan yazılır, kullanılmayan tanım silinir */
function apply(model, list, side) {
  const ctx = ctxOf(model), redef = new Set();
  for (const c of list) {
    const v = c[side];
    if (c.kind === 'project') {
      const H = getHost(), p = H?.modelDoc === model ? H.project?.() : null, was = p && projectSig(p), left = p ? putProject(p, c.diff, side) : 0;
      if (p && projectSig(p) !== was) { if (H.setProject) H.setProject(p); else H.saveProject?.(); EXT.projectRestored?.(); }
      if (left) H.app?.message?.(tn('{n} proje alanı sonradan değiştirildiği için olduğu gibi bırakıldı.', left), true);
    } else if (c.kind === 'data') {
      const k = EXT.nativeHooks.find((x) => x.key === c.key);
      if (k && saved(k, model) !== v) k.load(model, v === undefined ? undefined : JSON.parse(v));
    } else if (c.kind === 'blocks') { if (v && model.blocks.get(c.key) !== v) { model.blocks.set(c.key, v); redef.add(c.key); } } else if (c.kind in model && v) {
      const r = model[c.kind].get(c.key), w = c[side === 'a' ? 'b' : 'a']?.v; // tanım nesnesi korunur: açık paneller ona bağlıdır
      // yalnız adımın değiştirdiği alanlar: ortak çalışmada eşin aynı katmanda değiştirdiği başka alan kalır
      for (const k of new Set([...Object.keys(v.v), ...Object.keys(w || plain(r))])) if (!w || !same(v.v[k], w[k])) { if (k in v.v) r[k] = structuredClone(v.v[k]); else if (typeof r[k] === 'boolean' && k !== 'plot') r[k] = false; else delete r[k]; }
    }
  }
  if (redef.size) rebuildRefs(model, redef);
  for (const c of list) if (c.kind === 'vars') setVar(c.key, c[side], ctx); // silmeden önce: geçerli katman silinemez
  let drop = list.filter((c) => c.kind in model && !c[side] && model[c.kind].has(c.key));
  for (let n = -1; drop.length && drop.length !== n;) { // silinen bloğun içindekiler de katman ve blok kullanır: azalmayana dek
    n = drop.length;
    const used = namesInUse(model);
    drop = drop.filter((c) => { if (used[c.kind].has(c.kind === 'layers' || c.kind === 'blocks' ? c.key : c.key.toUpperCase())) return true; model[c.kind].delete(c.key); return false; });
  }
  if (ctx.editor && !model.layers.has(ctx.editor.currentLayer)) ctx.editor.currentLayer = '0';
  if (list.some((c) => c.kind === 'layers' || c.key === 'CLAYER' || c.key === 'layerstates')) getHost()?.renderLayers?.();
}

const labelOf = (list) => {
  const c = list[0];
  return c.kind === 'project' ? t('proje kayıtları (pano cetvelleri, hesap, GES ve arazi ayarları)') : c.kind === 'vars' ? c.key : c.kind === 'data' ? t(MORE_DATA[c.key] || DXF_LACKS[c.key].label) : c.kind === 'layers' ? t('Katman') : c.kind === 'blocks' ? t('Blok') : c.kind === 'textStyles' ? t('Yazı stili') : t('Çizgi tipi');
};

/**
 * Farkı son bakıştan beri açılan adımlara (steps, eskiden yeniye) bağlar. Geri alırken eksik tanım en önce eklenir, geri kalanı en eski
 * adımda yazılır (yeni katmandaki bütün nesneler o zaman gitmiştir); yinelerken bunun tersi.
 */
function attach(model, list, steps) {
  const first = steps[0], last = steps.at(-1), a = first.hooks, bytes = estimateBytes(list.filter((c) => c.kind !== 'blocks'));
  first.hooks = {
    ...a, bytes: (a?.bytes || 0) + bytes,
    before: (dir) => { if (dir === 'redo') addDefs(model, list, 'b'); a?.before?.(dir); }, // document.js: nesneler uygulanmadan önce
    undo: () => { a?.undo?.(); apply(model, list, 'a'); },
    redo: () => a?.redo?.(),
  };
  const b = last.hooks;
  last.hooks = {
    ...b,
    before: (dir) => { if (dir === 'undo') addDefs(model, list, 'a'); b?.before?.(dir); },
    undo: () => b?.undo?.(),
    redo: () => { b?.redo?.(); apply(model, list, 'b'); },
  };
}

/**
 * Hesap ya da rapor çalışırken kendiliğinden oluşan ayar: Ctrl+Z bu adıma takılmaz, altındaki gerçek işi de geri alır (document.js undo). Kullanıcının
 * değeriyse (kaydedilmiş ya da sonradan değişmişse) ayrı adımdır. Dönüş: adım hâlâ yalnız böyle ayar mı taşıyor
 */
function idleOf(list) {
  const D = list.flatMap((c) => (c.kind === 'project' ? c.diff : [null]));
  if (!D.length || !D.every((d) => d?.path.length === 2 && d.path[0] === 'ext' && d.a === undefined)) return null;
  return () => { const ext = getHost()?.project?.()?.ext || {}; return D.every((d) => isExtStart(ext[d.path[1]]) || isExtFresh(ext[d.path[1]])); };
}

/** top'tan sonra açılan adımlar; top bellek bütçesiyle atıldıysa yalnız sonuncusu */
const newSteps = (st, top) => (top && !st.includes(top) ? st.slice(-1) : st.slice(st.lastIndexOf(top) + 1));

/** Son bakıştan beri değişen durumu geri alma adımına bağlar. doc: etkin belge (model ya da pafta) */
export function settleSide(doc) {
  const model = modelOf(doc);
  if (!Array.isArray(model?.undoStack) || !model.layers) return;
  const was = base.get(model), now = read(model);
  if (was?.stack === model.undoStack) {
    let list = changesOf(was, now);
    if (list.length && !EXT.reviewActive?.()) {
      // işi yapan adım başka alanın yığınında olabilir (yeni pafta: adım modelde, etkin belge artık pafta)
      const steps = [doc, ...was.tops.keys()].filter((d) => was.tops.has(d)).map((d) => newSteps(d.undoStack, liveOp(was.tops.get(d)))).find((x) => x.length);
      if (steps?.some((s) => s.hooks?.ownProject)) list = list.filter((c) => c.kind !== 'project'); // projeyi kendisi geri alır
      if (steps) attach(model, list, steps);
      else {
        const dirty = model.dirty, op = { hooks: null }, only = list.every((c) => c.kind === 'project'), idle = only && idleOf(list), quiet = only || list.every((c) => c.key === UCS);
        if (idle && doc.redoStack.length && idle()) { now.tops = was.tops; look(model, now, doc); return; } // açık hesap sekmesi geri almadan sonra ayarını yeniden oluşturur: Yinele silinmez
        attach(model, list, [op]);
        doc.commit(labelOf(list), [], { ...op.hooks, ...(only ? { pano: !dirty } : {}), ...(idle ? { idle } : {}), ...(quiet ? { quiet } : {}) }); // pano: başlangıç ekranı boş kalır (src/panelkeys.js panelStep)
        if (quiet) model.dirty = dirty; // projenin kaydı (src/tabs/manager.js projectChanged) ve UCS (editor.js pickUcs) ayrı izlenir
        else model.dirty = true;
      }
    }
    now.tops = was.tops;
  }
  look(model, now, doc);
}
const look = (model, now, doc) => { for (const d of [doc, ...now.tops.keys()]) now.tops.set(d, d.undoStack.at(-1)); base.set(model, now); };
/** Durumu adım açmadan kabul eder (geri al / yinele ve başka eşten gelen değişiklik sonrası) */
function acceptSide(doc) {
  const model = modelOf(doc), was = base.get(model);
  if (was?.stack !== model?.undoStack) return;
  const now = read(model);
  now.tops = was.tops;
  look(model, now, doc);
}
/** Kullanıcının yapmadığı değişiklik (açılışta yüklenen dış referans, bulunan yol): bekleyen iş önce adımına bağlanır, fn'in yazdığı adım açmaz */
function quietly(model, fn) {
  const d = getHost()?.doc, doc = d?._model === model ? d : model; // paftadayken adım etkin paftanın yığınındadır
  if (base.has(model)) settleSide(doc);
  try { return fn(); } finally { acceptSide(doc); }
}
let timer = null, typing = null, waiting = null, due = null;
/**
 * Proje kaydedildi: değişiklik, onu yapan işin adımına ya da kendi adımına bağlanır. İş sürerken (kaydet, sonra commit) beklenir; her tuşta
 * kaydeden pencerede alan kapanana dek de beklenir: yazılan değer tuş başına değil bir adımdır, pencerenin kendi adımı varsa (panelkeys.js fieldEdits) odur.
 */
function projectSettle(getDoc) {
  clearTimeout(timer);
  due = getDoc;
  timer = setTimeout(() => { due = null; if (typing?.isConnected) waiting = getDoc; else { waiting = null; settleSide(getDoc()); } }, 0);
}
/** Alan yazılıyor mu: input → yazılıyor; change, Enter (komut satırı change vermez) ya da odak kaybı → bitti (yakalama aşamasında; ertelenen iş alanın kendi işleyicilerinden sonra çalışır) */
export function watchTyping(root = globalThis.document) {
  root?.addEventListener?.('input', (e) => {
    if (due && !typing?.isConnected) { const doc = due(); clearTimeout(timer); due = null; settleSide(doc); } // "+ Devre"den hemen sonra yazılan alan: ekleme kendi adımında kalır, alanın adımına karışmaz
    typing = e.target;
  }, true);
  for (const k of ['change', 'focusout', 'keydown']) root?.addEventListener?.(k, (e) => { if (k === 'keydown' && e.key !== 'Enter') return; typing = null; if (waiting) projectSettle(waiting); }, true);
}
/** Süren komut bu belgede adım açtı mı (src/cmdundo.js) */
const inCommand = (doc) => { const u = getHost()?.editor?._cmdUndo; return !!u && u.stack === doc.undoStack && doc.undoStack.at(-1) !== u.top; };
EXT.sideState = { inCommand, settle: settleSide, accept: acceptSide, quietly, project: projectSettle, projectSig };
/** Çizim açıldı ya da sekme değişti: durum yeniden okunur, oturum değişkenlerinin sekmeler arasındaki farkı adım olmaz */
registerInit((H) => {
  watchTyping();
  onActiveDoc((kind, _, doc) => { if (kind === 'load' && doc?.layers) look(doc, read(doc), doc); }, H);
  setTimeout(() => { // uygulama kurulunca: başlangıç ekranında komutsuz yapılan ilk değişiklik de izlensin
    const d = getHost() === H ? H?.modelDoc : null;
    if (d?.layers && Array.isArray(d.undoStack) && !base.has(d)) look(d, read(d), d);
  }, 0);
});
