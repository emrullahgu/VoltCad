// Ü3.2 — "Nesneleri seçin:" motoru (DOM yok). Ayrıntı: docs/features/secim.md. Testler: tests/u3-nesnesec.test.js.
//
// Oturum (ed.ss) bir seçim istemi boyunca yaşar: TAŞI ↵ gibi seçim bekleyen komut (ed.pendingCommand), LISP ssget /
// askSelection (ed.lispSelect) ya da istem API'siyle inputKind:'selection' isteyen araç (src/prompt.js):
//   key     isteme bağlı anahtar (pendingCommand adı | lispSelect nesnesi | araç spec'i); eşleşmezse oturum geçersizdir
//   spec    komut satırındaki istem (anahtar sözcükler gizli: AutoCAD "Select objects:" yazar, seçenekleri "?" listeler)
//   mode    'add' | 'remove'  ·  single: SIngle  ·  hist: Undo için [{added, removed}]
//   method  süren alt istem {k: 'rect'|'fence'|'wpoly'|'cpoly'|'group'|'multiple', pts, spec, force, shift}
//   outer   aracın seçim isteminden önceki seçim (istem bitince geri gelir)
// Pencerenin karşı köşe isteminde Çit/PÇokgen/KÇokgen komut yokken de yazılabilir: o zaman oturum 'idle' anahtarlıdır.
import { vpIds } from './layout/vpitems.js'; // r6-pafta
import { editingFrozen } from './vplayers.js';
import { pickPx } from './options/sysvars.js'; // Ü5.5: PICKBOX
import { t, tn } from './i18n.js';
import { makeSpec, matchKeyword, specOptions, activeSpec, kwLabel } from './prompt.js';
import { groupsOf, gkey } from './groups.js';
import { selfCrosses } from './selectgeom.js';
import * as SEL from './selection.js';
import { softRequest } from './render/surface.js';

/**
 * AutoCAD seçenekleri. Türkçe kısaltmalar İngilizcelerle çakışmaz: W, L, C, F, G, A, R, M, P, U, O her dilde AutoCAD'deki
 * anlamındadır (P = Previous/Önceki; Pencere için W ya da PE).
 */
export const SELECT_KW = [
  { key: 'Window', tr: 'PEncere' }, { key: 'Last', tr: 'Son' }, { key: 'Crossing', tr: 'Kesişen' }, { key: 'BOX', tr: 'KUtu' },
  { key: 'ALL', tr: 'Tümü' }, { key: 'Fence', tr: 'Çit' }, { key: 'WPolygon', tr: 'PÇokgen' }, { key: 'CPolygon', tr: 'KÇokgen' },
  { key: 'Group', tr: 'Grup' }, { key: 'Add', tr: 'Ekle' }, { key: 'Remove', tr: 'ÇIkar' }, { key: 'Multiple', tr: 'ÇOklu' },
  { key: 'Previous', tr: 'Önceki' }, { key: 'Undo', tr: 'GEri al' }, { key: 'AUto', tr: 'OTomatik' }, { key: 'SIngle', tr: 'TEk' },
  { key: 'SUbobject', tr: 'ALt nesne' }, { key: 'Object', tr: 'Nesne' },
];
const kw = (id) => SELECT_KW.find((k) => k.key.toLowerCase() === id);
const CORNER_KW = [kw('fence'), kw('wpolygon'), kw('cpolygon')];
const UNDO_KW = [{ key: 'Undo', tr: 'Geri al' }];
/** Bilinen komutların istem başlığı (AutoCAD: "MOVE Select objects:") */
const TITLES = { stretch: () => t('ESNET'), move: () => t('TAŞI'), copy: () => t('KOPYALA'), rotate: () => t('DÖNDÜR'), scale: () => t('ÖLÇEKLE'), mirror: () => t('AYNALA') };

/** AutoCAD: JOIN "Select source object or multiple objects to join at once" */
const TEXTS = { join: () => t('Kaynak nesneyi ya da birlikte birleştirilecek nesneleri seçin') };

// ---------------------------------------------------------------- oturum
/** Aracın isteminde nesne seçiliyor mu (inputKind: 'selection') */
const toolSpec = (ed) => { const s = activeSpec(ed.tool); return s?.inputKind === 'selection' ? s : null; };
const keyOf = (ed) => (ed.tool ? toolSpec(ed) : ed.lispSelect || ed.pendingCommand || null);
/** "Nesneleri seçin" istemi sürüyor mu */
export const isSelecting = (ed) => !!keyOf(ed);

function start(ed, key, { spec = null, tool = null, outer = null } = {}) {
  ed.ss = {
    key, spec: spec || baseSpec(key), tool, outer, mode: 'add', single: false, method: null, hist: [],
    keywords: spec ? [...spec.keywords.filter((k) => !SELECT_KW.includes(k)), ...SELECT_KW] : SELECT_KW,
  };
  return ed.ss;
}
function baseSpec(key) {
  if (typeof key === 'object') { const p = key.prompt; return { keywords: SELECT_KW, text: p, message: p, parts: [{ s: p }], inputKind: 'selection', defaultKw: null }; }
  return makeSpec(TEXTS[key]?.() || t('Nesneleri seçin'), { keywords: SELECT_KW, hideKeywords: true, inputKind: 'selection', title: TITLES[key]?.() });
}
/** Geçerli oturum (seçim istemi yoksa null) */
export function session(ed) {
  const key = keyOf(ed);
  if (!key) return ed.ss?.key === 'idle' && ed.ss.method && !ed.tool ? ed.ss : null;
  if (ed.ss?.key === key) return ed.ss;
  return start(ed, key, typeof key === 'object' && key.inputKind ? { spec: key, tool: ed.tool } : {});
}
/** Seçim istemi başladı (Editor.run / askSelection): yeni oturum ve istem */
export function begin(ed) { start(ed, keyOf(ed)); showPrompt(ed); }
/** Oturumu bırakır; araç isteminden önceki seçim geri gelir */
export function abort(ed) {
  const ss = ed.ss;
  ed.ss = null;
  if (!ss?.outer) return;
  ed.sel.clear();
  for (const id of ss.outer) if (ed.doc.items.has(id)) ed.sel.add(id);
  ed.selectionChanged?.();
}
/** İstem API'si kancası (prompt.js): araç yeni istem kurdu */
export function onPrompt(ed, tool, spec) {
  if (ed.ss?.tool === tool && ed.ss.key !== spec) abort(ed);
  if (spec.inputKind !== 'selection') return;
  // tıklama ve komut satırı motora gider; betik/makro onPoint'i doğrudan çağırabilir
  spec.onPoint ||= (p) => pointInput(ed, p);
  spec.onEnter ||= () => { enter(ed); };
  start(ed, spec, { spec, tool, outer: [...ed.sel] });
  if (ed.sel.size) { ed.sel.clear(); ed.selectionChanged?.(); }
}

/** Süren alt istem (ilk köşe, çit, çokgen, grup adı, çoklu) */
export const methodOf = (ed) => session(ed)?.method || null;
/** Enter'ın seçimi değil alt istemi bitireceği durum (açık pencere, çit, çokgen…) */
export const inSubPrompt = (ed) => isSelecting(ed) && (SEL.windowActive(ed) || !!methodOf(ed));
/** Komut satırında gösterilen istem (seçim istemi yoksa null) */
export function currentSpec(ed) {
  if (SEL.windowActive(ed) && (!ed.tool || isSelecting(ed))) return ed.selWin.spec;
  const ss = session(ed);
  if (!ss) return null;
  if (ss.method) return ss.method.spec;
  if (ss.mode !== 'remove') return ss.spec;
  return (ss.removeSpec ||= makeSpec(t('Seçimden çıkarılacak nesneleri seçin'), { keywords: ss.keywords, hideKeywords: true, inputKind: 'selection', title: ss.spec.title }));
}
/** Yazılan girdi komut adı değil, etkin istemin yanıtı mı. Boşta açık pencerede yalnız Çit/PÇokgen/KÇokgen ve köşe yanıttır */
export function answersPrompt(ed, str) {
  if (ed.tool || isSelecting(ed)) return true;
  if (SEL.windowActive(ed)) return !!((!ed.selWin.force && matchKeyword(str, CORNER_KW)) || ed.parsePoint(str));
  return !!methodOf(ed);
}
export function showPrompt(ed) {
  const s = currentSpec(ed);
  if (s) ed.app.prompt?.(s.text, s); else ed.app.prompt?.(t('Komut:'));
}
/** Seçim isteminin seçenekleri (çipler, sağ tık); seçim istemi yoksa null */
export function options(ed) {
  const s = currentSpec(ed);
  return s ? specOptions(s.inputKind === 'selection' ? { ...s, keywords: session(ed).keywords } : s) : null;
}
export const cornerSpec = (force) => makeSpec(t('Karşı köşeyi belirtin'), { keywords: force ? [] : CORNER_KW });

const say = (ed, m, err) => { if (!err && ed.app.selectionMessage) ed.app.selectionMessage(m); else ed.app.message?.(m, err); };

// ---------------------------------------------------------------- "n bulundu"
export function foundText({ n, dup = 0, rem = null, groups = 0, total }) {
  if (rem != null) return t('{n} bulundu, {rem} çıkarıldı, toplam {total}', { n, rem, total });
  if (groups) return t('{n} bulundu, {groups} grup, toplam {total}', { n, groups, total });
  if (dup) return t('{n} bulundu ({dup} yinelenen), toplam {total}', { n, dup, total });
  return total === n ? t('{n} bulundu', { n }) : t('{n} bulundu, toplam {total}', { n, total });
}
/** Ön seçimle başlayan komut: "3 bulundu" (yalnız komut satırı günlüğü) */
export const sayPreselected = (ed) => ed.app.selectionMessage?.(foundText({ n: ed.sel.size, total: ed.sel.size }));

/** selection.js her seçim işleminden önce çağırır; dönen işlev işlem bitince (selectionChanged'dan sonra) çağrılır */
export function track(ed, ids, picked = ids) {
  const ss = session(ed);
  if (!ss || ss.key === 'idle') return () => {};
  const before = new Set(ed.sel), win = new Map(ed.pickWindow?.doc === ed.doc ? ed.pickWindow.boxes : []);
  return () => {
    const added = [...ed.sel].filter((id) => !before.has(id)), removed = [...before].filter((id) => !ed.sel.has(id));
    // Ü3.4: zaten seçili nesneyi yeniden kesen pencere de bir adımdır (ESNET pencereleri birikir)
    const now = ed.pickWindow?.doc === ed.doc ? ed.pickWindow.boxes : new Map(), areas = [...new Set([...ids, ...removed])].filter((id) => now.get(id) !== win.get(id)).map((id) => [id, win.get(id)]);
    if (added.length || removed.length || areas.length) ss.hist.push({ added, removed, areas });
    const taking = !added.length && (removed.length > 0 || ss.mode === 'remove');
    const dup = taking ? 0 : ids.filter((id) => before.has(id) && ed.sel.has(id)).length;
    let groups = 0;
    if (ids.length > picked.length) { const s = new Set(ids); for (const g of groupsOf(ed.doc).values()) if (g.selectable && g.ids.some((id) => s.has(id))) groups++; }
    say(ed, foundText({ n: ids.length, dup, rem: taking ? removed.length : null, groups, total: ed.sel.size }));
    if (ss.single && ids.length && isSelecting(ed) && ed.ss === ss) ed.enter(); // SIngle: ilk seçimde istem biter
  };
}
/** Kimlikleri geçerli kipe (Ekle/Çıkar) göre seçime uygular */
export function applyIds(ed, ids) {
  const done = track(ed, ids);
  const remove = session(ed)?.mode === 'remove';
  for (const id of ids) if (remove) ed.sel.delete(id); else ed.sel.add(id);
  ed.selectionChanged();
  done();
}

// ---------------------------------------------------------------- önceki / son / tümü
const editable = (doc, id) => { const it = doc.items.get(id); return !!it && doc.isVisible(it) && !doc.isLocked(it); };
export function savePrevious(ed, ids) { const a = [...(ids || [])]; if (a.length) ed.prevSel = { doc: ed.doc, ids: a }; }
/** Önceki seçim kümesi (aynı uzayda, hâlâ var olanlar) */
export const previousIds = (ed) => (ed.prevSel?.doc === ed.doc ? ed.prevSel.ids.filter((id) => editable(ed.doc, id)) : []);
/** Kimlikler artan sırayla verilir ve geri al/yinele'de korunur: en büyük kimlik en yeni nesnedir (doc.order çizim sırasıdır, DRAWORDER değiştirir) */
export const byCreation = (doc) => [...doc.items.keys()].sort((a, b) => a - b);
/** En son oluşturulan görünür nesne. locked: kilitli katmandakiler de sayılır (ssget "L") */
export function lastId(doc, { locked = false } = {}) {
  let best = null;
  for (const [id, it] of doc.items) if ((best == null || id > best) && (locked ? doc.isVisible(it) : editable(doc, id))) best = id;
  return best;
}
/** ALL: donuk ve kilitli katmanlardakiler dışında hepsi — kapalı katmandakiler dahil (AutoCAD) */
export const allIds = (doc) => [...doc.order, ...vpIds(doc)].filter((id) => {
  const name = doc.items.get(id)?.e.layer, L = doc.layers.get(name);
  return !(L?.frozen || L?.locked || editingFrozen(doc, name) || doc._isoHidden?.has(id)); // HIDEOBJECTS ile gizlenen seçilmez
});
/** r6: kilitli (donuk ya da gizli olmayan) katmandaki nesne sayısı — seçimin dışında kaldıkları söylenir */
export const lockedCount = (doc, ids = [...doc.order, ...vpIds(doc)]) => ids.filter((id) => {
  const name = doc.items.get(id)?.e.layer, L = doc.layers.get(name);
  return L?.locked && !L.frozen && !editingFrozen(doc, name) && !doc._isoHidden?.has(id);
}).length;
/** r6: "Son" en yeni nesneyi alamadıysa (kilitli katman) uyarı metni, yoksa '' — SİL ↵ L sessizce başka nesne seçmesin */
export function lastNote(doc) {
  const l = lastId(doc), n = lastId(doc, { locked: true });
  if (l === n) return '';
  return l == null ? tn('{n} nesne kilitli katmanda', 1) : t('En son oluşturulan nesne kilitli katmanda; ondan önceki seçilebilir nesne alındı.');
}
export function groupIds(doc, name) {
  const g = groupsOf(doc).get(gkey(name));
  return g ? g.ids.filter((id) => editable(doc, id)) : null;
}

// ---------------------------------------------------------------- alt istemler
const POLY = { wpoly: 'window', cpoly: 'crossing', fence: 'fence' };
function setMethod(ed, m) {
  const ss = session(ed) || start(ed, 'idle', { spec: makeSpec('', { inputKind: 'selection' }) });
  ss.method = m;
  ed.r.hover = null;
  methodPrompt(ed);
}
function methodPrompt(ed) {
  const m = ed.ss.method, first = !m.pts?.length;
  if (m.k === 'rect') m.spec = makeSpec(t('İlk köşeyi belirtin'));
  else if (m.k === 'group') m.spec = makeSpec(t('Grup adını girin'), { inputKind: 'string' });
  else if (m.k === 'multiple') m.spec = makeSpec(t('Nesneleri seçin'));
  else if (m.k === 'fence') m.spec = first ? makeSpec(t('İlk çit noktasını belirtin')) : makeSpec(t('Sonraki çit noktasını belirtin'), { keywords: UNDO_KW });
  else m.spec = first ? makeSpec(t('İlk çokgen noktasını belirtin')) : makeSpec(t('Çizginin bitiş noktasını belirtin'), { keywords: UNDO_KW });
  showPrompt(ed);
}
/** Alt istemi bitirir ya da bırakır; seçim istemi geri gelir. Dönüş: alt istem var mıydı */
export function dropMethod(ed, { prompt = true } = {}) {
  const ss = session(ed);
  if (!ss?.method) return false;
  ss.method = null;
  if (ss.key === 'idle') ed.ss = null;
  if (prompt) showPrompt(ed);
  return true;
}
function addPoint(ed, p) {
  const m = methodOf(ed);
  if (m.k === 'group') { say(ed, t('Grup adı gerekli.'), true); return; }
  if (m.k === 'rect') { dropMethod(ed, { prompt: false }); SEL.startWindow(ed, p, { force: m.force }); return; }
  if (POLY[m.k] && m.k !== 'fence' && selfCrosses(m.pts, p)) { say(ed, t('Geçersiz nokta: çokgen kenarları kesişemez.'), true); return; }
  m.pts.push([p[0], p[1]]);
  if (m.k !== 'multiple') methodPrompt(ed);
  softRequest(ed.r);
}
function finishMethod(ed) {
  const m = methodOf(ed);
  if (POLY[m.k] && m.k !== 'fence' && m.pts.length > 3 && selfCrosses(m.pts, m.pts[0], true)) { say(ed, t('Geçersiz nokta: çokgen kenarları kesişemez.'), true); return; }
  dropMethod(ed);
  if (m.k === 'multiple' && m.pts.length) {
    const ids = [...new Set(m.pts.flatMap(([x, y]) => SEL.pickCandidates(ed, x, y, ed.tol(pickPx())).slice(0, 1)))];
    say(ed, t('{n} nokta seçildi, {found} nesne bulundu', { n: m.pts.length, found: ids.length }));
    if (ids.length) SEL.commitPick(ed, ids);
  } else if (POLY[m.k] && m.pts.length > 1) SEL.applyPoly(ed, m.pts, POLY[m.k], m.shift);
}

/** Tuval tıklaması alt isteme gider. Dönüş: işlendi mi */
export function methodClick(ed, w) {
  if (!methodOf(ed)) return false;
  addPoint(ed, w);
  return true;
}
/** Seçim isteminde verilen nokta (yazılan koordinat, betik): alt istemin noktası, karşı köşe ya da o noktadaki nesne */
export function pointInput(ed, p) {
  if (SEL.windowActive(ed)) SEL.finishWindow(ed, p, false);
  else if (!methodClick(ed, p)) SEL.pickAt(ed, p);
}

/** Enter / Boşluk / sağ tık. Dönüş: işlendi mi (false: Editor.enter pendingCommand / lispSelect'i bitirir) */
export function enter(ed) {
  if (methodOf(ed)) { finishMethod(ed); return true; }
  const spec = toolSpec(ed);
  if (!spec) return false;
  if (SEL.windowActive(ed)) { SEL.dropWindow(ed); return true; }
  const ids = [...ed.sel];
  savePrevious(ed, ids);
  session(ed); // araç aynı istemi yeniden kullandıysa oturum burada kurulur
  abort(ed);
  spec.onSelection?.(ids);
  return true;
}

// ---------------------------------------------------------------- komut satırı girdisi
function invalid(ed) {
  const list = session(ed).keywords.map((k) => kwLabel(k)).join('/');
  say(ed, t('*Geçersiz seçim* Bir nokta ya da şunlardan biri gerekli: {list}', { list }), true);
}
/** Seçim istemindeki girdi. Dönüş: işlendi mi */
export function input(ed, str) {
  const ss = session(ed);
  if (SEL.windowActive(ed) && (!ed.tool || isSelecting(ed))) {
    const id = ed.selWin.force ? null : matchKeyword(str, CORNER_KW)?.id;
    if (id) { // örtük pencere çite/çokgene döner: ilk köşe ilk noktadır
      const { a, shift } = ed.selWin;
      ed.selWin = null;
      setMethod(ed, { k: { fence: 'fence', wpolygon: 'wpoly', cpolygon: 'cpoly' }[id], pts: [a], shift });
      return true;
    }
    if (SEL.typedCorner(ed, str)) return true;
    if (!ss) return false; // komut yokken açık pencerede yazılan komut çalışır
    say(ed, t('Geçersiz giriş: {input}', { input: str }), true);
    return true;
  }
  if (!ss) return false;
  const m = ss.method;
  if (m?.k === 'group') {
    const ids = groupIds(ed.doc, str);
    if (!ids) { say(ed, t('Grup bulunamadı: {name}', { name: str }), true); return true; }
    dropMethod(ed);
    applyIds(ed, ids);
    SEL.sayLocked(ed, lockedCount(ed.doc, groupsOf(ed.doc).get(gkey(str)).ids)); // r6
    return true;
  }
  if (m && matchKeyword(str, m.spec.keywords)) { // Geri al
    m.pts.pop();
    methodPrompt(ed);
    softRequest(ed.r);
    return true;
  }
  const p = ed.parsePoint(str);
  if (p) { pointInput(ed, p); softRequest(ed.r); return true; }
  if (m) { say(ed, t('Nokta ya da seçenek anahtar sözcüğü gerekli.'), true); return true; }
  // aracın seçeneği motorunkiyle aynı harfi kullanabilir (BİRLEŞTİR cLose ↔ Last): önce kendi listesinde aranır
  const own = ss.keywords.filter((x) => !SELECT_KW.includes(x));
  const k = (own.length && matchKeyword(str, own)) || matchKeyword(str, ss.keywords);
  if (!k) invalid(ed);
  else if (SELECT_KW.includes(k.src)) keyword(ed, ss, k.id);
  else ss.key.onKeyword?.(k.id, k); // aracın kendi seçeneği
  return true;
}
function keyword(ed, ss, id) {
  const some = (ids, none) => { if (ids.length) applyIds(ed, ids); else say(ed, none, true); };
  switch (id) {
    case 'window': case 'crossing': case 'box': setMethod(ed, { k: 'rect', force: id }); break;
    case 'fence': setMethod(ed, { k: 'fence', pts: [] }); break;
    case 'wpolygon': setMethod(ed, { k: 'wpoly', pts: [] }); break;
    case 'cpolygon': setMethod(ed, { k: 'cpoly', pts: [] }); break;
    case 'group': setMethod(ed, { k: 'group' }); break;
    case 'multiple': setMethod(ed, { k: 'multiple', pts: [] }); break;
    case 'last': {
      const l = lastId(ed.doc), note = lastNote(ed.doc);
      if (l != null || !note) some(l == null ? [] : [l], t('Çizimde seçilebilecek nesne yok.'));
      if (note) say(ed, note, true); // r6
      break;
    }
    case 'previous': {
      const ids = previousIds(ed), n = ed.prevSel?.doc === ed.doc ? lockedCount(ed.doc, ed.prevSel.ids) : 0;
      if (ids.length || !n) some(ids, t('Önceki seçim kümesi yok.'));
      SEL.sayLocked(ed, n); // r6
      break;
    }
    case 'all': {
      const ids = allIds(ed.doc), n = lockedCount(ed.doc);
      if (ids.length || !n) some(ids, t('Çizimde seçilebilecek nesne yok.'));
      SEL.sayLocked(ed, n); // r6
      break;
    }
    case 'add': case 'remove': ss.mode = id; showPrompt(ed); break;
    case 'undo': {
      const h = ss.hist.pop();
      if (!h) { say(ed, t('Geri alınacak seçim yok.'), true); break; }
      for (const x of h.added) ed.sel.delete(x);
      for (const x of h.removed) if (ed.doc.items.has(x)) ed.sel.add(x);
      SEL.restoreAreas(ed, h.areas);
      ed.selectionChanged();
      break;
    }
    case 'single': ss.single = true; break;
    case 'auto': ss.single = false; break;
    case 'subobject': say(ed, t('Alt nesne (yüz, kenar, köşe) seçimi henüz yok; nesneler bütün olarak seçilir.'), true); break;
    default: break; // Object: olağan nesne seçimi
  }
  softRequest(ed.r);
}
