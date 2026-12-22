// Ü3.1 — AutoCAD seçim modeli (DOM yok). Ayrıntı: docs/features/secim.md. Testler: tests/u3-secim.test.js.
//
// Editor (src/editor.js) işaretçi olaylarını buraya yönlendirir; buradaki işlevler yalnız Editor alanlarını kullanır:
//   ed.sel       seçili kimlikler (renderer.selection)
//   ed.drag      {kind:'select', start, cur, w (dünya), shift, touch, on (basılan yerde nesne var mı), box}
//   ed.selWin    tık-tık pencere: {a: [x, y] dünya, cur: [x, y] dünya, shift, doc}
//   ed.pickWindow  kesişen pencereyle seçilenler {boxes: Map kimlik → kutu, doc, mark} — ESNET ön seçimle bunu kullanır
//   ed._selCmd   süren komut seçimi tüketiyor (bitince seçim bırakılır)
//
// Köşeler dünya koordinatında tutulur: pencere açıkken yakınlaştırma/kaydırma ilk köşeyi kaydırmaz (AutoCAD).
import { t } from './i18n.js';
import { SYSVARS } from './sysvars.js';
import { ACI, hexToRgb } from './colors.js';

const int = (init, extra, desc) => ({ type: 'int', scope: 'registry', init, ...extra, desc });
export const SELECTION_SYSVARS = {
  PICKADD: int(2, { values: [0, 1, 2] }, t('Seçime ekleme: 0 yeni seçim eskisinin yerine geçer (Shift ekler/çıkarır), 1 ve 2 seçim eklenir (Shift çıkarır)')),
  PICKFIRST: int(1, { values: [0, 1] }, t('Önce seç, sonra komut (0 kapalı: komut nesneleri yeniden sorar, 1 açık)')),
  PICKAUTO: int(5, { min: 0, max: 7 }, t('Örtük pencere (bit maskesi): 1 boş alana tıklayınca pencere, 2 nesne üzerinden sürükleyince de pencere, 4 kement')),
  PICKDRAG: int(2, { values: [0, 1, 2] }, t('Seçim penceresi çizimi: 0 iki tık, 1 basılı sürükleme, 2 ikisi')),
  SELECTIONPREVIEW: int(3, { min: 0, max: 3 }, t('İmleç altındaki nesneyi vurgula (bit maskesi): 1 komut yokken, 2 nesne seçimi istenirken')),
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

/** "Nesneleri seçin" istemi sürüyor mu (fiil-isim: TAŞI ↵ ya da LISP ssget) */
export const isSelecting = (ed) => !!(ed.pendingCommand || ed.lispSelect);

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

const expand = (ed, ids) => (ids.length && ed.pickExpand?.(ids)) || ids;

// ---------------------------------------------------------------- pencere
const windowOn = () => !!(sv('PICKAUTO') & 1);
export const windowActive = (ed) => { if (ed.selWin && ed.selWin.doc !== ed.doc) ed.selWin = null; return !!ed.selWin; };

/** Seçim isteminin metnini geri yükler (pencere bitince) */
export function basePrompt(ed) {
  ed.app.prompt?.(ed.lispSelect?.prompt || (ed.pendingCommand ? t('Nesneleri seçin, ardından Enter’a basın (Esc: iptal)') : t('Komut:')));
}
export function startWindow(ed, a, { shift = false, cur = a } = {}) {
  ed.selWin = { a: [a[0], a[1]], cur: [cur[0], cur[1]], shift, doc: ed.doc };
  ed.r.hover = null;
  ed.app.prompt?.(t('Karşı köşeyi belirtin:'));
}
/** Şeffaf komut ('Z, 'P) bitti: açık pencere ilk köşesiyle geri gelir (belge aynıysa) */
export function restoreWindow(ed, w) {
  if (!w || w.doc !== ed.doc) return;
  ed.selWin = w;
  ed.app.prompt?.(t('Karşı köşeyi belirtin:'));
}
/** Pencereyi seçim yapmadan bırakır; dönüş: pencere var mıydı */
export function dropWindow(ed, { prompt = true } = {}) {
  const had = !!ed.selWin || (ed.drag?.kind === 'select' && !!ed.drag.box);
  if (ed.selWin && prompt) basePrompt(ed);
  ed.selWin = null;
  if (ed.drag?.kind === 'select') ed.drag = null;
  return had;
}
/** İkinci köşe: b dünya koordinatı. Soldan sağa: tümü içeride; sağdan sola: değen de. */
export function finishWindow(ed, b, shift = false) {
  const w = ed.selWin;
  ed.selWin = null;
  if (!w) return;
  basePrompt(ed);
  applyWindow(ed, w.a, b, shift || w.shift);
}
export function applyWindow(ed, a, b, shift = false) {
  const crossing = b[0] < a[0];
  const box = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  const ids = expand(ed, ed.boxSelect(box, crossing));
  const pickadd = sv('PICKADD');
  if (!pickadd && !shift) ed.pickWindow = null; // seçim yerine geçiyor: eski kesişen pencere geçersiz
  applyPick(ed.sel, ids, { shift, pickadd });
  if (!shift && crossing && ids.length) {
    if (ed.pickWindow?.doc !== ed.doc) ed.pickWindow = { boxes: new Map(), doc: ed.doc, mark: ed.doc.undoStack?.at(-1) };
    for (const id of ids) ed.pickWindow.boxes.set(id, box);
  }
  ed._lastClick = null;
  ed.selectionChanged();
}
/** Pencere açıkken komut satırına yazılan koordinat ikinci köşedir (@ ilk köşeye göredir). Dönüş: işlendi mi */
export function typedCorner(ed, str) {
  if (!windowActive(ed)) return false;
  const p = ed.parsePoint(str);
  if (!p) return false;
  finishWindow(ed, p, false);
  ed.r.request();
  return true;
}

// ---------------------------------------------------------------- işaretçi
/** Boşta (araç yokken) sol tuşa basıldı. Dönüş: true → pencere bitti, sürükleme başlatma */
export function pointerDown(ed, [sx, sy], e) {
  const touch = e.pointerType === 'touch';
  if (windowActive(ed)) {
    if (!touch) { finishWindow(ed, ed.r.toWorld(sx, sy), !!e.shiftKey); return true; }
    dropWindow(ed);
  }
  return false;
}
export function beginDrag(ed, [sx, sy], e) {
  const touch = e.pointerType === 'touch';
  const w = ed.r.toWorld(sx, sy);
  const on = pickCandidates(ed, w[0], w[1], ed.tol(6)).length > 0;
  const pa = sv('PICKAUTO');
  return {
    kind: 'select', start: [sx, sy], cur: [sx, sy], w: [w[0], w[1]], shift: !!e.shiftKey, touch, on,
    canBox: !touch && sv('PICKDRAG') >= 1 && !!(pa & 1) && (!on || !!(pa & 2)), box: false,
  };
}
const movedPx = (d, [sx, sy]) => Math.hypot(sx - d.start[0], sy - d.start[1]) > CLICK_PX;
export function pointerMove(ed, p) {
  const d = ed.drag;
  if (d?.kind === 'select') { d.cur = p; if (d.canBox && movedPx(d, p)) d.box = true; }
  if (ed.selWin) ed.selWin.cur = ed.r.toWorld(p[0], p[1]);
}
/** Sol tuş bırakıldı (d: biten 'select' sürüklemesi) */
export function pointerUp(ed, d, p, e = {}) {
  const shift = d.shift || !!e.shiftKey;
  if (d.box || (d.canBox && movedPx(d, p))) { applyWindow(ed, d.w, ed.r.toWorld(p[0], p[1]), shift); return; }
  if (!movedPx(d, p) || d.on) { click(ed, d.w, d.start, { shift, touch: d.touch }); return; } // nesneden sürükleme: nesne seçilir (PICKAUTO 2 kapalı)
  if (!d.touch && windowOn() && sv('PICKDRAG') === 0) startWindow(ed, d.w, { shift, cur: ed.r.toWorld(p[0], p[1]) }); // iki tık kipi: bırakmak pencereyi bitirmez
}

function click(ed, w, at, { shift, touch }) {
  const solo = touch && !isSelecting(ed); // dokunmatikte Shift ve pencere yok: dokunuş seçimi değiştirir, boş yer temizler
  const cands = touch ? ed.hitCandidates(w[0], w[1], ed.tol(14)).map((c) => c.id) : pickCandidates(ed, w[0], w[1], ed.tol(6));
  if (!cands.length) {
    ed._lastClick = null;
    if (!touch && windowOn() && sv('PICKDRAG') !== 1) { startWindow(ed, w, { shift }); return; }
    if (solo || (!isSelecting(ed) && !sv('PICKADD') && !shift)) { ed.sel.clear(); ed.selectionChanged(); }
    return;
  }
  const opt = { shift, pickadd: solo ? 0 : sv('PICKADD') };
  const cyc = sv('SELECTIONCYCLING');
  const hc = hoverCycleId(ed);
  if (hc != null && cands.includes(hc)) { pickId(ed, hc, opt); return; } // Shift+Boşluk ile vurgulanan aday
  if (shift && opt.pickadd) { // çıkarma: yalnız seçili adaylar anlamlı (üstte seçili olmayan nesne dursa da)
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
      if (id !== lc.id) lc.added.forEach((x) => ed.sel.delete(x)); // önceki tıkın ekledikleri geri alınır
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
  if (!pickadd && !shift) ed.pickWindow = null;
  const added = applyPick(ed.sel, expand(ed, [id]), { shift, pickadd });
  ed.hoverCycle = null;
  ed._lastClick = null;
  ed.r.hover = null;
  ed.selectionChanged();
  return added;
}

// ---------------------------------------------------------------- önizleme ve döngü
/** Fare hareketinde (araç ve sürükleme yokken) vurgulanacak nesne */
export function updateHover(ed, [sx, sy]) {
  const hc = ed.hoverCycle;
  if (hc && Math.hypot(sx - hc.at[0], sy - hc.at[1]) > CLICK_PX) ed.hoverCycle = null;
  if (windowActive(ed)) { ed.r.hover = null; ed.hoverCands = null; return; }
  const [x, y] = ed.r.toWorld(sx, sy);
  const cands = pickCandidates(ed, x, y, ed.tol(6));
  ed.hoverCands = cands.length > 1 ? cands : null;
  const show = sv('SELECTIONPREVIEW') & (isSelecting(ed) ? 2 : 1);
  ed.r.hover = hoverCycleId(ed) ?? (show ? cands[0] ?? null : null);
}
const hoverCycleId = (ed) => (ed.hoverCycle && ed.hoverCycle.doc === ed.doc ? ed.hoverCycle.ids[ed.hoverCycle.i] : null);

/** Shift+Boşluk: imleç altındaki üst üste nesneler arasında gezinir; sonraki tık vurgulananı seçer. Dönüş: işlendi mi */
export function cycleHover(ed) {
  if (ed.tool || ed.drag || windowActive(ed) || !ed.cursorScreen || !(ed.hoverCands?.length > 1)) return false;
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
const READS_PICKSET = new Set(['area', 'stretch', 'matchprop', 'overkill']);
/**
 * Ön seçimi kullanmayan çizim, düzenleme, ölçü ve sorgu komutları: başlayınca seçim bırakılır (AutoCAD). Liste açıktır:
 * burada olmayan komut seçime dokunmaz, çünkü eklenti komutlarının çoğu ön seçimi kendisi okur. Buraya ad eklemeden önce
 * komutun ed.sel'i okumadığını denetleyin.
 */
const DROPS_PICKSET = new Set([
  'line', 'pline', 'rect', 'circle', 'arc', 'ellipse', 'spline', 'polygon', 'xline', 'ray', 'donut', 'cloud', 'boundary', 'wipeout',
  'text', 'note', 'mleader', 'devrebalon',
  'offset', 'fillet', 'chamfer', 'break', 'lengthen', 'pedit', 'divide', 'measure',
  'dimlin', 'dimal', 'dimrad', 'dimdia', 'dimang', 'dimarc', 'dimord', 'smartdim', 'dimbaseline', 'dimcontinue',
  'dist', 'idpoint', 'measuregeom',
]);
const dropsPickset = (name) => DROPS_PICKSET.has(name) || name.startsWith('gc:') || name.startsWith('symbol:');

export function clearSelection(ed) { if (ed.sel.size) { ed.sel.clear(); ed.selectionChanged(); } }

/** Komut başladı: seçimi kullanıyorsa işaretle (şeffaf komut dış komutun işaretine dokunmaz) */
export function beginCommand(ed, name, needsSel) { if (!ed._transRun) ed._selCmd = needsSel || READS_PICKSET.has(name); }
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
/** Komut başlarken ön seçimi uygular. needsSel: komut nesne ister. fromEnter: seçim isteminden geliyor */
export function preparePickset(ed, name, needsSel, fromEnter = false) {
  if (!ed.sel.size || fromEnter || ed._transRun) return;
  const drop = dropsPickset(name) || (!sv('PICKFIRST') && (needsSel || READS_PICKSET.has(name)));
  if (drop) { ed.sel.clear(); ed.selectionChanged(); }
}

const WHOLE = [-Infinity, -Infinity, Infinity, Infinity];
/**
 * ESNET ön seçimle: kesişen pencereyle seçilen nesne kendi penceresiyle esnetilir (çizim o zamandan beri değişmediyse);
 * tek tek ya da soldan sağa pencereyle seçilen nesne bütün olarak taşınır (AutoCAD).
 * Dönüş: {win, ids, winOf(kimlik) → kutu} | null → normal istem
 */
export function stretchPickset(ed) {
  if (!ed.sel.size || !sv('PICKFIRST')) return null;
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
export function drawSelectionOverlay(ctx, r, ed) {
  const d = ed.drag;
  let a = null, b = null;
  if (d?.kind === 'select' && d.box) { a = r.toScreen(d.w[0], d.w[1]); b = d.cur; }
  else if (!ed.tool && windowActive(ed)) { a = r.toScreen(ed.selWin.a[0], ed.selWin.a[1]); b = r.toScreen(ed.selWin.cur[0], ed.selWin.cur[1]); }
  if (a) {
    const crossing = b[0] < a[0], col = sv(crossing ? 'CROSSINGAREACOLOR' : 'WINDOWAREACOLOR');
    const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]), w = Math.abs(b[0] - a[0]), h = Math.abs(b[1] - a[1]);
    ctx.save();
    ctx.lineWidth = 1;
    if (sv('SELECTIONAREA')) { ctx.fillStyle = rgba(col, sv('SELECTIONAREAOPACITY') / 100); ctx.fillRect(x, y, w, h); }
    ctx.strokeStyle = rgba(col, 1);
    if (crossing) ctx.setLineDash([5, 4]);
    ctx.strokeRect(x + 0.5, y + 0.5, w, h);
    ctx.restore();
  }
  // seçim döngüsü simgesi: imleç altında birden çok nesne var
  if (!ed.tool && !d && !a && ed.cursorScreen && ed.hoverCands?.length > 1 && (cyclingOn() || ed.hoverCycle)) {
    const [x, y] = ed.cursorScreen;
    ctx.save();
    ctx.strokeStyle = '#4da3ff'; ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 12, y - 22, 9, 9); ctx.strokeRect(x + 16, y - 18, 9, 9);
    ctx.restore();
  }
}
