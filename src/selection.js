// Ü3.1 — AutoCAD seçim modeli (DOM yok). Ayrıntı: docs/features/secim.md. Testler: tests/u3-secim.test.js.
//
// Editor (src/editor.js) işaretçi olaylarını buraya yönlendirir; buradaki işlevler yalnız Editor alanlarını kullanır:
//   ed.sel       seçili kimlikler (renderer.selection)
//   ed.drag      {kind:'select', start, cur, w (dünya), shift, touch, on (basılan yerde nesne var mı), box, rect (W/C/BOX alt istemi), force}
//   ed.selWin    tık-tık pencere: {a: [x, y] dünya, cur: [x, y] dünya, shift, doc}
//   ed.pickWindow  kesişen pencereyle seçilenler {boxes: Map kimlik → kutu, doc, mark} — ESNET ön seçimle bunu kullanır
//   ed._selCmd   süren komut seçimi tüketiyor (bitince seçim bırakılır)
//
// Köşeler dünya koordinatında tutulur: pencere açıkken yakınlaştırma/kaydırma ilk köşeyi kaydırmaz (AutoCAD).
import { t, tn } from './i18n.js';
import { pickPx } from './options/sysvars.js'; // Ü5.5: PICKBOX
import { SYSVARS } from './sysvars.js';
import { ACI, hexToRgb } from './colors.js';
import { screenQuad } from './layout/region.js'; // r6-pafta
import { polySelect, simplifyPath, ptsBox } from './selectgeom.js';
import * as SO from './selectobj.js'; // Ü3.2: "Nesneleri seçin" oturumu
import { softRequest } from './render/surface.js';

const int = (init, extra, desc) => ({ type: 'int', scope: 'registry', init, ...extra, desc });
export const SELECTION_SYSVARS = {
  PICKADD: int(2, { values: [0, 1, 2] }, t('Seçime ekleme: 0 yeni seçim eskisinin yerine geçer (Shift ekler/çıkarır), 1 ve 2 seçim eklenir (Shift çıkarır)')),
  PICKFIRST: int(1, { values: [0, 1] }, t('Önce seç, sonra komut (0 kapalı: komut nesneleri yeniden sorar, 1 açık)')),
  PICKAUTO: int(5, { min: 0, max: 7 }, t('Örtük pencere (değerler toplanır): 1 boş alana tıklayınca pencere, 2 nesne üzerinden sürükleyince de pencere, 4 kement')),
  PICKDRAG: int(2, { values: [0, 1, 2] }, t('Seçim penceresi çizimi: 0 iki tık, 1 basılı sürükleme, 2 ikisi')),
  SELECTIONPREVIEW: int(3, { min: 0, max: 3 }, t('İmleç altındaki nesneyi vurgula (değerler toplanır): 1 komut yokken, 2 nesne seçimi istenirken')),
  SELECTIONCYCLING: int(-2, { min: -2, max: 2 }, t('Seçim döngüsü: 0 kapalı, 1 aynı yere yeniden tıklama, 2 liste kutusu; eksi değer geçici kapalı (Ctrl+W)')),
  SELECTIONAREA: int(1, { values: [0, 1] }, t('Seçim penceresinin içini renklendir (0 kapalı, 1 açık)')),
  SELECTIONAREAOPACITY: int(25, { min: 0, max: 100 }, t('Seçim penceresi dolgu opaklığı (0–100)')),
  WINDOWAREACOLOR: int(150, { min: 1, max: 255 }, t('Pencere seçimi (soldan sağa) rengi, ACI')),
  CROSSINGAREACOLOR: int(100, { min: 1, max: 255 }, t('Kesişen seçim (sağdan sola) rengi, ACI')),
};
for (const [k, spec] of Object.entries(SELECTION_SYSVARS)) if (!SYSVARS.has(k)) SYSVARS.define(k, { ...spec, default: spec.init });
const sv = (n) => SYSVARS.get(n) ?? SELECTION_SYSVARS[n].init;

/** Tıklama / sürükleme ayrımı ve yeniden tıklama toleransı (piksel) */
export const CLICK_PX = 4;

// ---------------------------------------------------------------- küme işlemi
/**
 * Seçilen kimlikleri PICKADD ve Shift'e göre uygular. Dönüş: eklenen kimlikler (döngü geri alabilsin diye).
 * PICKADD 1/2: ekle, Shift: çıkar. PICKADD 0: yerine geçir, Shift: ekle — hepsi zaten seçiliyse çıkar.
 */
export function applyPick(sel, ids, { shift = false, pickadd = 2 } = {}) {
  let remove = shift;
  if (!pickadd) {
    if (!shift) sel.clear();
    remove = shift && ids.length > 0 && ids.every((id) => sel.has(id));
  }
  const added = [];
  for (const id of ids) {
    if (remove) sel.delete(id);
    else if (!sel.has(id)) { sel.add(id); added.push(id); }
  }
  return added;
}

/** "Nesneleri seçin" istemi sürüyor mu (fiil-isim: TAŞI ↵, LISP ssget ya da aracın inputKind 'selection' istemi) */
export const isSelecting = (ed) => SO.isSelecting(ed);

// ---------------------------------------------------------------- isabet
const segDist = (x, y, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
  const k = L ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L)) : 0;
  return Math.hypot(x - a[0] - k * dx, y - a[1] - k * dy);
};
/** Resim ilkelinin dört köşesi (dünya) */
export function imageCorners(p) {
  const at = (i, j) => [p.o[0] + i * p.u[0] + j * p.v[0], p.o[1] + i * p.u[1] + j * p.v[1]];
  return [at(0, 0), at(p.W, 0), at(p.W, p.H), at(0, p.H)];
}
/**
 * Fare ile seçilebilecek adaylar (yakından uzağa). Resim yalnız çerçevesinden seçilir (AutoCAD); böylece mimari altlık
 * üzerinde boş yere tıklamak pencere başlatır, altlığı seçmez.
 */
export function pickCandidates(ed, x, y, tol) {
  return ed.hitCandidates(x, y, tol).filter(({ id }) => {
    const prims = ed.doc.items.get(id)?.prims;
    if (!prims?.length || !prims.every((p) => p.t === 'img')) return true;
    return prims.some((p) => { const c = imageCorners(p); return c.some((a, i) => segDist(x, y, a, c[(i + 1) % 4]) <= tol); });
  }).map((c) => c.id);
}

/** Nesneye kesişen pencere ekler; aynı nesneyi kesen önceki pencereler kutu.more'da kalır (Ü3.4: ESNET hepsindeki uçları esnetir). Sıra: en son seçen pencere sonda */
export function addArea(boxes, id, area) {
  const old = boxes.get(id);
  boxes.delete(id);
  boxes.set(id, !old || old === area ? area : Object.assign([...area], area.poly ? { poly: area.poly } : {}, { more: [old, ...(old.more || [])] }));
}
/** Kesişen pencere kaydı. boxes: Map kimlik → kutu (kutu.poly: çokgen) */
export function setPickWindow(ed, boxes) { ed.pickWindow = { boxes, doc: ed.doc, mark: ed.doc.undoStack?.at(-1) }; }

/** Seçim adımı geri alınınca nesnelerin önceki kesişen pencereleri: [[kimlik, kutu | undefined]] */
export function restoreAreas(ed, areas = []) {
  if (!areas.length) return;
  if (ed.pickWindow?.doc !== ed.doc) setPickWindow(ed, new Map());
  for (const [id, a] of areas) if (a) ed.pickWindow.boxes.set(id, a); else ed.pickWindow.boxes.delete(id);
}

const expand = (ed, ids) => (ids.length && ed.pickExpand?.(ids)) || ids;

/** Bütün tık/pencere seçimlerinin ortak yolu: grup genişletme, PICKADD/Shift/Çıkar kipi, "n bulundu". Dönüş: eklenenler */
export function commitPick(ed, picked, { shift = false, pickadd = sv('PICKADD'), area = null } = {}) {
  const ids = expand(ed, picked), done = SO.track(ed, ids, picked);
  const removing = SO.session(ed)?.mode === 'remove';
  if (!pickadd && !shift && !removing) ed.pickWindow = null; // seçim yerine geçiyor: eski kesişen pencere geçersiz
  const added = applyPick(ed.sel, ids, removing ? { shift: true, pickadd: 2 } : { shift, pickadd });
  if (area && !shift && !removing && ids.length) {
    if (ed.pickWindow?.doc !== ed.doc) setPickWindow(ed, new Map());
    for (const id of ids) addArea(ed.pickWindow.boxes, id, area);
  }
  dropAuto(ed, ids);
  ed.selectionChanged();
  done();
  return added;
}

// ---------------------------------------------------------------- pencere
const windowOn = () => !!(sv('PICKAUTO') & 1);
export const windowActive = (ed) => { if (ed.selWin && ed.selWin.doc !== ed.doc) ed.selWin = null; return !!ed.selWin; };

/** force: 'window' | 'crossing' | 'box' — seçenekle istenen pencere (ilk ikisinde yön önemsiz) */
export function startWindow(ed, a, { shift = false, cur = a, force = null } = {}) {
  ed.selWin = { a: [a[0], a[1]], cur: [cur[0], cur[1]], shift, doc: ed.doc, force, spec: SO.cornerSpec(force) };
  ed.r.hover = null;
  SO.showPrompt(ed);
}
/** Şeffaf komut ('Z, 'P) bitti: açık pencere ilk köşesiyle geri gelir (belge aynıysa) */
export function restoreWindow(ed, w) {
  if (!w || w.doc !== ed.doc) return;
  ed.selWin = w;
  SO.showPrompt(ed);
}
/** Pencereyi, kementi ya da komut yokken başlatılan çit/çokgeni seçim yapmadan bırakır; dönüş: var mıydı */
export function dropWindow(ed, { prompt = true } = {}) {
  const d = ed.drag?.kind === 'select' ? ed.drag : null;
  const idleMethod = !isSelecting(ed) && SO.dropMethod(ed, { prompt: false });
  const shown = !!ed.selWin || !!d?.lasso || idleMethod;
  ed.selWin = null;
  if (shown || d?.box) ed.r.hover = null; // pencere önizlemesi
  if (d) ed.drag = null;
  if (shown && prompt) SO.showPrompt(ed);
  return shown || !!d?.box;
}
/** İkinci köşe: b dünya koordinatı. Soldan sağa: tümü içeride; sağdan sola: değen de. */
export function finishWindow(ed, b, shift = false) {
  const w = ed.selWin;
  ed.selWin = null;
  if (!w) return;
  SO.showPrompt(ed);
  applyWindow(ed, w.a, b, shift || w.shift, w.force);
}
const isCrossing = (a, b, force) => (force === 'window' ? false : force === 'crossing' || b[0] < a[0]);
export function applyWindow(ed, a, b, shift = false, force = null) {
  const q = screenQuad(ed.r, a, b); // dönük pencerenin içi (MSPACE): ekrandaki dikdörtgen modelde çokgendir
  if (q) { applyPoly(ed, q.pts, (force === 'box' || !force ? q.left : force === 'crossing') ? 'crossing' : 'window', shift); return; }
  const crossing = isCrossing(a, b, force);
  const box = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  ed._lastClick = null;
  ed.r.hover = null;
  commitPick(ed, ed.boxSelect(box, crossing), { shift, area: crossing ? box : null });
  if (isSelecting(ed)) sayLocked(ed, ed.boxSelect(box, crossing, true).length); // r6
}
/** Çokgen, çit ya da kement: mode 'window' | 'crossing' | 'fence' */
export function applyPoly(ed, pts, mode, shift = false) {
  let area = null;
  if (mode === 'crossing') { area = ptsBox(pts); area.poly = pts; } // ESNET: yalnız çokgenin içindeki uçlar esner
  ed._lastClick = null;
  const locked = [];
  commitPick(ed, polySelect(ed.doc, pts, mode, locked), { shift, area });
  if (isSelecting(ed)) sayLocked(ed, locked.length); // r6
}
/** Pencere açıkken komut satırına yazılan koordinat ikinci köşedir (@ ilk köşeye göredir). Dönüş: işlendi mi */
export function typedCorner(ed, str) {
  if (!windowActive(ed)) return false;
  const p = ed.parsePoint(str);
  if (!p) return false;
  finishWindow(ed, p, false);
  softRequest(ed.r);
  return true;
}

// ---------------------------------------------------------------- işaretçi
/** Boşta (araç yokken) sol tuşa basıldı. Dönüş: true → pencere bitti, sürükleme başlatma */
export function pointerDown(ed, [sx, sy], e) {
  const touch = e.pointerType === 'touch';
  if (windowActive(ed)) {
    if (!touch) { finishWindow(ed, ed.r.toWorld(sx, sy), !!e.shiftKey); return true; }
    if (!ed.selWin.force) dropWindow(ed); // seçenekle istenen pencerenin karşı köşesi dokunuş bitince verilir (click)
  }
  if (!touch && !dragRect(ed) && SO.methodClick(ed, ed.r.toWorld(sx, sy))) return true;
  return false;
}
/** W/C/BOX ilk köşe istemi: PICKDRAG 1/2'de basılı sürüklemek de pencereyi çizer; bırakınca karar verilir (pointerUp) */
const dragRect = (ed) => { const m = sv('PICKDRAG') >= 1 ? SO.methodOf(ed) : null; return m?.k === 'rect' ? m : null; };
export function beginDrag(ed, [sx, sy], e) {
  const touch = e.pointerType === 'touch';
  const w = ed.r.toWorld(sx, sy);
  const on = pickCandidates(ed, w[0], w[1], ed.tol(pickPx())).length > 0;
  const pa = sv('PICKAUTO');
  const rect = touch ? null : dragRect(ed);
  if (rect) return { kind: 'select', start: [sx, sy], cur: [sx, sy], w: [w[0], w[1]], shift: !!e.shiftKey, touch, on, canBox: true, box: false, canLasso: false, rect, force: rect.force };
  const canBox = !touch && sv('PICKDRAG') >= 1 && !!(pa & 1) && (!on || !!(pa & 2));
  return {
    kind: 'select', start: [sx, sy], cur: [sx, sy], w: [w[0], w[1]], shift: !!e.shiftKey, touch, on,
    canBox, box: false,
    canLasso: canBox && !!(pa & 4) && sv('PICKDRAG') === 2, // AutoCAD: kement yalnız PICKDRAG 2 iken
  };
}
const movedPx = (d, [sx, sy]) => Math.hypot(sx - d.start[0], sy - d.start[1]) > CLICK_PX;
export function pointerMove(ed, p) {
  const d = ed.drag;
  if (d?.kind === 'select') {
    d.cur = p;
    if (d.canBox && movedPx(d, p)) d.box = true;
    if (d.box && d.canLasso) lassoMove(ed, d, p);
  }
  if (ed.selWin) ed.selWin.cur = ed.r.toWorld(p[0], p[1]);
}
// ---- kement: basılı sürükleme serbest çizgi çizer; ilk yön sağsa pencere, solsa kesişen; Boşluk türü değiştirir
const LASSO = ['window', 'crossing', 'fence'];
const lassoPrompt = (ed, mode) => ed.app.prompt?.({
  window: t('Pencere kementi — türü değiştirmek için Boşluk’a basın'),
  crossing: t('Kesişen kement — türü değiştirmek için Boşluk’a basın'),
  fence: t('Çit kementi — türü değiştirmek için Boşluk’a basın'),
}[mode]);
function lassoMove(ed, d, p, gap = 3) {
  const L = (d.lasso ||= { pts: [d.w], last: d.start, mode: null, fixed: false });
  ed.r.hover = null;
  if (!L.fixed) { // yön, imleç 12 piksel uzaklaşınca kesinleşir
    const mode = p[0] < d.start[0] ? 'crossing' : 'window';
    L.fixed = Math.hypot(p[0] - d.start[0], p[1] - d.start[1]) > 12;
    if (mode !== L.mode) { L.mode = mode; lassoPrompt(ed, mode); }
  }
  if (Math.hypot(p[0] - L.last[0], p[1] - L.last[1]) > gap) { const w = ed.r.toWorld(p[0], p[1]); L.pts.push([w[0], w[1]]); L.last = [p[0], p[1]]; }
}
/** Boşluk (sürükleme sürerken): Pencere → Kesişen → Çit. Dönüş: işlendi mi */
export function cycleLasso(ed) {
  const L = ed.drag?.kind === 'select' && ed.drag.lasso;
  if (!L) return false;
  L.mode = LASSO[(LASSO.indexOf(L.mode) + 1) % 3];
  L.fixed = true;
  lassoPrompt(ed, L.mode);
  ed.r.requestOverlay?.();
  return true;
}

/** Sol tuş bırakıldı (d: biten 'select' sürüklemesi) */
export function pointerUp(ed, d, p, e = {}) {
  const shift = d.shift || !!e.shiftKey;
  if (d.rect) {
    if (SO.methodOf(ed) !== d.rect) return; // sürüklerken istem değişti (Enter, seçenek)
    if (d.box || movedPx(d, p)) { SO.dropMethod(ed); applyWindow(ed, d.w, ed.r.toWorld(p[0], p[1]), shift, d.force); }
    else if (sv('PICKDRAG') === 2) SO.methodClick(ed, d.w); // yerinde tık: ilk köşe; PICKDRAG 1'de pencere yalnız sürüklenir
    return;
  }
  if (d.lasso) {
    lassoMove(ed, d, p, 0);
    SO.showPrompt(ed);
    applyPoly(ed, simplifyPath(d.lasso.pts, ed.tol(1)), d.lasso.mode, shift);
    return;
  }
  if (d.box || (d.canBox && movedPx(d, p))) { applyWindow(ed, d.w, ed.r.toWorld(p[0], p[1]), shift); return; }
  if (!movedPx(d, p) || d.on) { click(ed, d.w, d.start, { shift, touch: d.touch }); return; } // nesneden sürükleme: nesne seçilir (PICKAUTO 2 kapalı)
  if (!d.touch && windowOn() && sv('PICKDRAG') === 0) startWindow(ed, d.w, { shift, cur: ed.r.toWorld(p[0], p[1]) }); // iki tık kipi: bırakmak pencereyi bitirmez
}

/** Yazılan nokta: tıklama gibi — nesne varsa seçilir, yoksa pencerenin ilk köşesidir */
export const pickAt = (ed, p) => click(ed, p, ed.r.toScreen(p[0], p[1]), { shift: false, touch: false });

/** r6: kilitli katmandaki nesneler seçilmez; kullanıcı nedenini görür (AutoCAD "n were on a locked layer") */
const sayLocked = (ed, n) => { if (n) ed.app.message?.(tn('{n} nesne kilitli katmanda', n), true); };
/** İmleç altında (çizgi / yazı) yalnız kilitli katmandaki nesne: dolgu ve altlık içinde pencere başlatmayı engellemez */
export function lockedAt(ed, x, y, tol) {
  const id = ed.hitCandidates(x, y, tol, (it) => it.prims.some((p) => p.t === 'pl' || p.t === 'text') && !it.prims.some((p) => p.t === 'fill' || p.t === 'img'), true)[0]?.id;
  return id != null && ed.doc.isLocked(ed.doc.items.get(id)) ? id : null;
}
function click(ed, w, at, { shift, touch }) {
  if (touch && windowActive(ed)) { finishWindow(ed, w, false); return; }
  if (SO.methodClick(ed, w)) return;
  const solo = touch && !isSelecting(ed); // dokunmatikte Shift ve pencere yok: dokunuş seçimi değiştirir, boş yer temizler
  const cands = touch ? ed.hitCandidates(w[0], w[1], ed.tol(14)).map((c) => c.id) : pickCandidates(ed, w[0], w[1], ed.tol(pickPx()));
  if (!cands.length) {
    ed._lastClick = null;
    if (!touch && lockedAt(ed, w[0], w[1], ed.tol(pickPx())) != null) { sayLocked(ed, 1); return; }
    if (!touch && windowOn() && sv('PICKDRAG') !== 1) { startWindow(ed, w, { shift }); return; }
    if (solo || (!isSelecting(ed) && !sv('PICKADD') && !shift)) { ed.sel.clear(); ed.selectionChanged(); }
    return;
  }
  const opt = { shift, pickadd: solo ? 0 : sv('PICKADD') };
  const cyc = sv('SELECTIONCYCLING');
  const hc = hoverCycleId(ed);
  if (hc != null && cands.includes(hc)) { pickId(ed, hc, opt); return; } // Shift+Boşluk ile vurgulanan aday
  if ((shift && opt.pickadd) || SO.session(ed)?.mode === 'remove') { // çıkarma: yalnız seçili adaylar anlamlı (üstte seçili olmayan nesne dursa da)
    const picked = cands.filter((id) => ed.sel.has(id));
    if (!picked.length) return;
    if (picked.length < cands.length) cands.splice(0, cands.length, ...picked);
  }
  if (cands.length > 1 && cyc === 2 && !touch && ed.app.selectionCycleList?.(cands, at, (id) => pickId(ed, id, opt))) return;
  let id = cands[0];
  if (cands.length > 1 && !shift && (cyc === 1 || touch)) { // aynı yere yeniden tık: üst üste binen sıradaki nesne
    const lc = ed._lastClick;
    if (lc && Math.hypot(at[0] - lc.at[0], at[1] - lc.at[1]) < CLICK_PX && ed.sel.size === lc.n && ed.sel.has(lc.id) && cands.includes(lc.id)) {
      const k0 = cands.indexOf(lc.id);
      id = lc.id;
      for (let j = 1; j < cands.length; j++) { const c = cands[(k0 + j) % cands.length]; if (!ed.sel.has(c)) { id = c; break; } }
      if (id !== lc.id) { lc.added.forEach((x) => ed.sel.delete(x)); if (lc.added.length) SO.session(ed)?.hist.pop(); } // önceki tıkın ekledikleri geri alınır
      const it = ed.doc.items.get(id);
      ed.app.message?.(t('Seçim döngüsü {i}/{n}: {type} ({layer})', { i: cands.indexOf(id) + 1, n: cands.length, type: it.e.type, layer: it.e.layer }));
    } else ed.app.message?.(t('{length} nesne üst üste — sıradakini seçmek için aynı yere tekrar tıklayın', { length: cands.length }));
  }
  const added = pickId(ed, id, opt);
  ed._lastClick = { at, id, added, n: ed.sel.size };
}

/** Tek nesneyi (grup seçimi açıksa grubuyla) seçer / çıkarır */
export function pickId(ed, id, { shift = false, pickadd = sv('PICKADD') } = {}) {
  if (!ed.doc.items.has(id)) return [];
  ed.hoverCycle = null;
  ed._lastClick = null;
  ed.r.hover = null;
  return commitPick(ed, [id], { shift, pickadd });
}

// ---------------------------------------------------------------- önizleme ve döngü
const PREVIEW_ITEMS = 20000, PREVIEW_MAX = 1000; // büyük çizimde ve çok nesnede imleç takılmasın
/** r6: pencere / kesişen kutu çizilirken seçilecek nesneler vurgulanır (kementte yok) */
export function windowPreview(ed, w) {
  ed.r.hover = null; ed.r.hoverMore = null; ed.hoverLocked = false;
  if (!w || !(sv('SELECTIONPREVIEW') & (isSelecting(ed) ? 2 : 1)) || !ed.doc.items || ed.doc.items.size > PREVIEW_ITEMS) return;
  const [a, b, force] = w;
  const q = screenQuad(ed.r, a, b); // applyWindow ile aynı bölge
  const ids = (q ? polySelect(ed.doc, q.pts, (force === 'box' || !force ? q.left : force === 'crossing') ? 'crossing' : 'window') : ed.boxSelect([Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])], isCrossing(a, b, force))).filter((id) => !ed.sel.has(id));
  if (ids.length) { ed.r.hover = ids[0]; ed.r.hoverMore = ids.slice(0, PREVIEW_MAX); }
}
/** r6: tek nesne seçtiren istemde (OFSET, YUVARLA…) imleç altındaki nesne vurgulanır (SELECTIONPREVIEW 2) */
export function pickPreview(ed, [sx, sy]) {
  const [x, y] = ed.r.toWorld(sx, sy);
  ed.hoverCands = null; ed.hoverLocked = false; ed.r.hoverMore = null;
  ed.r.hover = sv('SELECTIONPREVIEW') & 2 ? pickCandidates(ed, x, y, ed.tol(8))[0] ?? null : null;
}
/** Fare hareketinde (araç ve sürükleme yokken) vurgulanacak nesne */
export function updateHover(ed, [sx, sy]) {
  const hc = ed.hoverCycle;
  if (hc && Math.hypot(sx - hc.at[0], sy - hc.at[1]) > CLICK_PX) ed.hoverCycle = null;
  const m = SO.methodOf(ed);
  if (windowActive(ed) || (m && m.k !== 'multiple')) { windowPreview(ed, ed.selWin && [ed.selWin.a, ed.r.toWorld(sx, sy), ed.selWin.force]); ed.hoverCands = null; if (m) m.cur = ed.r.toWorld(sx, sy); return; }
  const [x, y] = ed.r.toWorld(sx, sy);
  let cands = pickCandidates(ed, x, y, ed.tol(pickPx()));
  if (SO.session(ed)?.mode === 'remove') cands = cands.filter((id) => ed.sel.has(id)); // Çıkar: yalnız seçili nesneler vurgulanır
  ed.hoverCands = cands.length > 1 ? cands : null;
  ed.hoverLocked = !cands.length && !!(sv('SELECTIONPREVIEW') & (isSelecting(ed) ? 2 : 1)) && lockedAt(ed, x, y, ed.tol(pickPx())) != null;
  const show = sv('SELECTIONPREVIEW') & (isSelecting(ed) ? 2 : 1);
  const old = ed.r.hover, now = hoverCycleId(ed) ?? (show ? cands[0] ?? null : null);
  ed.r.hover = now;
  if (now == null) ed.r.hoverMore = null;
  else if (now !== old || !ed.r.hoverMore) { const g = expand(ed, [now]); ed.r.hoverMore = g.length <= 500 ? g : [now]; } // r6: tık grubun tümünü seçecekse tümü vurgulanır
}
const hoverCycleId = (ed) => (ed.hoverCycle && ed.hoverCycle.doc === ed.doc ? ed.hoverCycle.ids[ed.hoverCycle.i] : null);

/** Shift+Boşluk: imleç altındaki üst üste nesneler arasında gezinir; sonraki tık vurgulananı seçer. Dönüş: işlendi mi */
export function cycleHover(ed) {
  if ((ed.tool && !isSelecting(ed)) || ed.drag || windowActive(ed) || !ed.cursorScreen || !(ed.hoverCands?.length > 1)) return false;
  const hc = ed.hoverCycle;
  if (hc) hc.i = (hc.i + 1) % hc.ids.length;
  else ed.hoverCycle = { ids: ed.hoverCands, i: 1, at: [...ed.cursorScreen], doc: ed.doc };
  ed.r.hover = hoverCycleId(ed);
  ed.r.requestOverlay?.();
  return true;
}
/** Ctrl+W / durum düğmesi: SELECTIONCYCLING işaretini çevirir (0 → 2). Dönüş: açık mı */
export function toggleCycling() {
  const v = sv('SELECTIONCYCLING');
  SYSVARS.set('SELECTIONCYCLING', -v || 2, { source: 'setvar' });
  return cyclingOn();
}
export const cyclingOn = () => sv('SELECTIONCYCLING') > 0;

// ---------------------------------------------------------------- PICKFIRST
/** Kendi "Nesneleri seçin" istemi olmayıp ön seçimi okuyan komutlar: PICKFIRST 0 iken ön seçim yok sayılır */
const READS_PICKSET = new Set(['area', 'matchprop', 'overkill']);
/**
 * Ön seçimi kullanmayan çizim, düzenleme, ölçü ve sorgu komutları: başlayınca seçim bırakılır (AutoCAD). Liste açıktır:
 * burada olmayan komut seçime dokunmaz, çünkü eklenti komutlarının çoğu ön seçimi kendisi okur. Buraya ad eklemeden önce
 * komutun ed.sel'i okumadığını denetleyin.
 */
const DROPS_PICKSET = new Set([
  'line', 'pline', 'rect', 'circle', 'arc', 'ellipse', 'spline', 'polygon', 'xline', 'ray', 'donut', 'cloud', 'boundary', 'wipeout',
  'text', 'note', 'mleader', 'devrebalon',
  'offset', 'fillet', 'chamfer', 'break', 'breakatpoint', 'blend', 'lengthen', 'pedit', 'divide', 'measure',
  'dimlin', 'dimal', 'dimrad', 'dimdia', 'dimang', 'dimarc', 'dimord', 'dimjogged', 'dimcenter', 'smartdim', 'dimbaseline', 'dimcontinue',
  'dist', 'idpoint', 'measuregeom',
]);
const dropsPickset = (name) => DROPS_PICKSET.has(name) || name.startsWith('gc:') || name.startsWith('symbol:');

/** Komutun kendi bıraktığı seçim (ed.autoSel, ör. REGION sonucu) hâlâ aynen duruyor mu */
export const sameAuto = (ed) => { const a = ed.autoSel; return !!a && a.doc === ed.doc && a.ids.length === ed.sel.size && a.ids.every((id) => ed.sel.has(id)); };
/** Kullanıcı seçimin tamamını kendisi seçtiyse (ids) seçim artık onundur; birkaç sonuçtan birine tıklamak yetmez */
const dropAuto = (ed, ids) => { if (ed.autoSel && ids.length && ids.length >= ed.sel.size) ed.autoSel = null; };
export function clearSelection(ed) { if (ed.sel.size) { ed.sel.clear(); ed.selectionChanged(); } }

/** Komut başladı: seçimi kullanıyorsa işaretle (şeffaf komut dış komutun işaretine dokunmaz) */
export function beginCommand(ed, name, needsSel) {
  if (ed._transRun) return;
  ed._selCmd = needsSel || READS_PICKSET.has(name);
  if (ed._selCmd) SO.savePrevious(ed, ed.sel); // Ü3.2: Önceki (P)
}
/** Komut bitti (araç açmayan LIST/REVERSE/JOIN/EXPLODE'da: nesneler okundu): kullandığı seçim bırakılır; sonraki komut yeniden sorar, sonraki tık yeni küme başlatır (AutoCAD) */
export function endCommand(ed) {
  if (!ed._selCmd || ed._transRun) return;
  ed._selCmd = false;
  clearSelection(ed);
}
/** Süren komutun yerine başka komut başlatıldı (araç çubuğu; AutoCAD ^C^C). DİZİ'nin tür seçimi seçimi devreder. */
export function replaceCommand(ed) { if (ed.tool && ed.tool.name !== 'array') endCommand(ed); }

/** Seçim değişti: artık seçili olmayan nesnenin kesişen pencere kaydı silinir (yeniden tek tek seçilirse bütün taşınır) */
export function prunePickWindow(ed) {
  const pw = ed.pickWindow;
  if (!pw) return;
  for (const id of pw.boxes.keys()) if (!ed.sel.has(id)) pw.boxes.delete(id);
  if (!pw.boxes.size) ed.pickWindow = null;
}
const CHANGES_PICKSET = new Set(['move', 'rotate', 'scale', 'stretch', 'mirror', 'erase', 'explode', 'burst', 'join', 'align', 'reverse', 'array', 'arraypolar', 'pedit', 'lengthen',
  'arrayrect', 'arraypath', 'arrayrectdlg', 'arrayedit', 'splinedit', 'cutclip', 'block', 'mocoro', 'tcount', 'flatten',
  ...('dimdisassoc dimreassoc dimedit dimtedit dimspace dimbreak diminspect dimjogline dimoverride dimstylecl hatchedit hatchsetorigin hatchsetboundary justifytext scaletext tcase txt2mtxt textmask textunmask '
    + 'mleaderalign mleadercollect mleaderedit mleaderremove alias_ddatte eattedit -block blockdlg annotative objectscale annoreset xclip imageclip imageadjust pdfadjust pdflayers underscale '
    + 'move3d rotate3d scale3d mirror3d align3d region regunion regintersect regsubtract solidUnion solidSubtract solidIntersect solidExtrude solidRevolve solidLoft solidSlice sweep3d convToSolid m3dExtrude m3dElev '
    + 'arraycl tableconvert field fieldtotext updatefield refdesTag circuit autocircuit catassign fnAssign schemWireProp em_route em_antipanic em_highrisk em_point em_signs em_untag em_type roomopening roomobstacle trayDefine trayFill atex_mark lps_mesh lumtype lscenegroup').split(' ')]);
/** Değiştirilecek nesnelerden kilitli katmandakileri ayırır ve söyler (paletler, pencereler) */
export function unlockedIds(ed, ids, doc = ed.doc) {
  ids = ids.filter((id) => doc.items.has(id)); // bu arada silinen nesne atlanır
  const free = ids.filter((id) => !doc.isLocked(doc.items.get(id)));
  if (free.length < ids.length) ed.app.message?.(tn('{n} nesne kilitli katmanda', ids.length - free.length), true);
  return free;
}
/** Komut başlarken ön seçimi uygular. needsSel: komut nesne ister. fromEnter: seçim isteminden geliyor */
export function preparePickset(ed, name, needsSel, fromEnter = false) {
  if (CHANGES_PICKSET.has(name) && ed.sel.size) { // seçildikten sonra katmanı kilitlenen nesne değiştirilmez (AutoCAD)
    let locked = 0;
    const size = ed.sel.size;
    for (const id of ed.sel) {
      const it = ed.doc.items.get(id);
      const isLocked = it && ed.doc.isLocked?.(it);
      if (isLocked) locked++;
      if (!it || isLocked || ed.doc.layers.get(it.e.layer)?.frozen) ed.sel.delete(id);
    }
    if (ed.sel.size !== size) ed.selectionChanged();
    if (locked) ed.app.message?.(tn('{n} nesne kilitli katmanda', locked), true);
  }
  if (!ed.sel.size || fromEnter || ed._transRun) return;
  const drop = dropsPickset(name) || (!sv('PICKFIRST') && (needsSel || READS_PICKSET.has(name)));
  if (drop) { ed.sel.clear(); ed.selectionChanged(); }
}

/** unlockedIds'in [kimlik, nesne] çiftleri için olanı */
export const freeItems = (ed, items) => { const s = new Set(unlockedIds(ed, items.map(([id]) => id))); return items.filter(([id]) => s.has(id)); };

const WHOLE = [-Infinity, -Infinity, Infinity, Infinity];
/**
 * ESNET ön seçimle: kesişen pencereyle seçilen nesne kendi penceresiyle esnetilir (çizim o zamandan beri değişmediyse);
 * tek tek ya da soldan sağa pencereyle seçilen nesne bütün olarak taşınır (AutoCAD).
 * Dönüş: {win, ids, winOf(kimlik) → kutu} | null → seçim yok ya da eskidi: komut nesneleri sorar
 */
export function stretchPickset(ed) {
  if (!ed.sel.size) return null;
  const ids = [...ed.sel], pw = ed.pickWindow;
  if (pw && pw.doc === ed.doc && ids.some((id) => pw.boxes.has(id))) {
    if (pw.mark !== ed.doc.undoStack?.at(-1)) return null; // geometri değişti: eski pencere güvenilmez
    const boxes = new Map(pw.boxes);
    return { win: WHOLE, ids, winOf: (id) => boxes.get(id) || WHOLE };
  }
  return { win: WHOLE, ids, winOf: () => WHOLE };
}

// ---------------------------------------------------------------- kaplama
const rgba = (aci, a) => { const [r, g, b] = hexToRgb(ACI[aci] || '#ffffff'); return `rgba(${r},${g},${b},${a})`; };
/** Kement / çokgen (kapalı, dolgulu) ve çit (açık, kesikli) */
function drawPoly(ctx, r, pts, mode) {
  const col = sv(mode === 'window' ? 'WINDOWAREACOLOR' : 'CROSSINGAREACOLOR');
  ctx.save();
  ctx.lineWidth = 1;
  ctx.beginPath();
  pts.forEach((p, i) => { const [x, y] = r.toScreen(p[0], p[1]); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
  if (mode !== 'fence') {
    ctx.closePath();
    if (sv('SELECTIONAREA')) { ctx.fillStyle = rgba(col, sv('SELECTIONAREAOPACITY') / 100); ctx.fill(); }
  }
  ctx.strokeStyle = rgba(col, 1);
  if (mode !== 'window') ctx.setLineDash([5, 4]);
  ctx.stroke();
  ctx.restore();
}
export function drawSelectionOverlay(ctx, r, ed) {
  const d = ed.drag;
  const idle = !ed.tool || isSelecting(ed), m = idle ? SO.methodOf(ed) : null;
  let a = null, b = null, force = null;
  if (d?.kind === 'select' && d.lasso) drawPoly(ctx, r, d.lasso.pts, d.lasso.mode);
  else if (m?.k === 'multiple') {
    ctx.save(); ctx.strokeStyle = '#4da3ff'; ctx.lineWidth = 1;
    for (const q of m.pts) { const [x, y] = r.toScreen(q[0], q[1]); ctx.strokeRect(x - 3.5, y - 3.5, 7, 7); }
    ctx.restore();
  } else if (m?.pts?.length) drawPoly(ctx, r, m.cur ? [...m.pts, m.cur] : m.pts, { wpoly: 'window', cpoly: 'crossing', fence: 'fence' }[m.k]);
  else if (d?.kind === 'select' && d.box) { a = r.toScreen(d.w[0], d.w[1]); b = d.cur; force = d.force; }
  else if (idle && windowActive(ed)) { force = ed.selWin.force; a = r.toScreen(ed.selWin.a[0], ed.selWin.a[1]); b = r.toScreen(ed.selWin.cur[0], ed.selWin.cur[1]); }
  if (a) {
    const crossing = isCrossing(a, b, force), col = sv(crossing ? 'CROSSINGAREACOLOR' : 'WINDOWAREACOLOR');
    const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]), w = Math.abs(b[0] - a[0]), h = Math.abs(b[1] - a[1]);
    ctx.save();
    ctx.lineWidth = 1;
    if (sv('SELECTIONAREA')) { ctx.fillStyle = rgba(col, sv('SELECTIONAREAOPACITY') / 100); ctx.fillRect(x, y, w, h); }
    ctx.strokeStyle = rgba(col, 1);
    if (crossing) ctx.setLineDash([5, 4]);
    ctx.strokeRect(x + 0.5, y + 0.5, w, h);
    ctx.restore();
  }
  if (idle && !d && !a && !m && ed.cursorScreen && ed.hoverLocked) { // r6: kilitli katman simgesi (asma kilit)
    const [x, y] = ed.cursorScreen;
    ctx.save();
    ctx.strokeStyle = '#e0a030'; ctx.fillStyle = '#e0a030'; ctx.lineWidth = 1.5;
    ctx.fillRect(x + 12, y - 16, 10, 8);
    ctx.beginPath(); ctx.arc(x + 17, y - 16, 3, Math.PI, 0); ctx.stroke();
    ctx.restore();
  }
  // seçim döngüsü simgesi: imleç altında birden çok nesne var
  if (idle && !d && !a && !m && ed.cursorScreen && ed.hoverCands?.length > 1 && (cyclingOn() || ed.hoverCycle)) {
    const [x, y] = ed.cursorScreen;
    ctx.save();
    ctx.strokeStyle = '#4da3ff'; ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 12, y - 22, 9, 9); ctx.strokeRect(x + 16, y - 18, 9, 9);
    ctx.restore();
  }
}
