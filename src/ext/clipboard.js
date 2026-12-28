// Ü3.5 — Pano (AutoCAD COPYCLIP, CUTCLIP, COPYBASE, PASTECLIP, PASTEBLOCK, PASTEORIG) ve seçili nesneleri sürükle-bırak.
// Saf mantık: src/clipboard/clip.js. Ayrıntı: docs/features/pano.md. Testler: tests/u3-pano.test.js.
//
// Sistem panosu iki yoldan kullanılır:
//   * Ctrl+C / X / V: tarayıcının copy / cut / paste olayları (izin gerekmez). Veri iki biçimde yazılır: özel MIME
//     (CLIP_MIME) ve düz metin. Metin yedeği Ctrl+Shift+V (tarayıcı yalnız düz metin verir), masaüstünde menü/komut
//     satırı (electron/ipc/clipboard.cjs) ve özel MIME'ı taşımayan programlar içindir.
//   * Menü ve komut satırı: yazma execCommand('copy') ile aynı olaydan; okuma masaüstünde IPC, web'de
//     navigator.clipboard.readText (tarayıcı izin sorabilir). İzin yoksa bu penceredeki son içerik kullanılır.
import { currentTextStyle } from '../text/curstyle.js';
import { registerCommand, registerAction, registerTool, registerInit, registerPointerFilter, registerMenuItem, getHost, getSysvar, registerDocState } from '../ext-api.js';
import { rightClickAction, SHORTCUTMENU_DEFAULT, SHORTCUTMENUDURATION_DEFAULT } from '../cmdkeys.js';
import { promptTool, prompt } from '../prompt.js';
import { translate, apply, tess } from '../geometry.js';
import { isMod, isModClick, isSecondaryClick } from '../platform.js';
import { t, tn } from '../i18n.js';
import { currentPath } from '../checkout.js';
import { vpBox } from '../layout/vp.js'; // r6-pafta
import { CLIP_MIME, buildClip, encodeClip, decodeClip, isClipText, planPaste, commitPaste, commitPasteBlock, plainToMText, noteSources, rebaseSources } from '../clipboard/clip.js';
import { forView } from '../infline.js'; // XLINE / RAY
import { rasterState } from '../raster/state.js';

const HAS_DOM = typeof document !== 'undefined' && typeof window !== 'undefined';
const S = {
  mem: null,        // bu penceredeki son pano içeriği
  event: null,      // işlenmekte olan copy / cut olayı
  writing: null,    // execCommand('copy') sırasında yazılacak metin
  incoming: null,   // paste olayının getirdiği {clip, text}
  shiftV: false, pasteSeen: false,
};

// ------------------------------------------------------------------ sistem panosu
function fill(dt, text) { dt.setData(CLIP_MIME, text); dt.setData('text/plain', text); }

/** Pano metnini yazar. false: sistem panosu kullanılamadı (içerik yalnız bu pencerede) */
function writeSystem(text) {
  if (S.event?.clipboardData) { fill(S.event.clipboardData, text); S.event.preventDefault(); return true; }
  if (!HAS_DOM) return false;
  // copy olayının kesin gelmesi için geçici, seçili bir metin alanı; içeriğini onCopy yazar
  const prev = document.activeElement, ta = document.createElement('textarea');
  ta.value = ' ';
  ta.style.cssText = 'position:fixed;left:-100px;top:0;width:1px;height:1px;opacity:0';
  document.body.append(ta);
  S.writing = { text, done: false };
  try { ta.focus({ preventScroll: true }); ta.select(); document.execCommand('copy'); } catch { /* aşağıda denetlenir */ }
  const ok = S.writing.done;
  S.writing = null;
  ta.remove();
  try { prev?.focus?.({ preventScroll: true }); } catch { /* yok say */ }
  if (ok) return true;
  if (!navigator.clipboard?.writeText) return false;
  navigator.clipboard.writeText(text).catch(() => warnLocal());
  return true;
}
function warnLocal() { getHost()?.app?.message?.(t('Kopyalama belleğine yazılamadı; nesneler yalnız bu pencerede yapıştırılabilir'), true); }

/** Pano içeriği: {clip} | {text} | null — hemen biliniyorsa değer, değilse Promise */
function readSystem() {
  if (S.incoming) { const v = S.incoming; S.incoming = null; return v; }
  const mem = () => (S.mem ? { clip: S.mem } : null);
  if (!HAS_DOM) return mem();
  const desk = window.desktop;
  if (typeof desk?.call === 'function') return desk.call('clipboard', 'read').then((r) => fromText(r?.text), mem);
  if (navigator.clipboard?.readText) return navigator.clipboard.readText().then(fromText, mem);
  return mem();
}
function fromText(text) {
  if (!text) return null;
  if (!isClipText(text)) return { text };
  const clip = decodeClip(text, S.mem);
  return clip ? { clip } : null;
}

// ------------------------------------------------------------------ kopyala / kes
/** Açık çizimin yolu (masaüstü): göreli dış referans ve resim yolları buna göredir */
const drawingPath = () => currentPath(getHost()?.app);
/** Nesneleri panoya koyar; kopyalanan nesne sayısı (0: olmadı) */
function copyIds(ed, ids, base = null) {
  const clip = buildClip(ed.doc, ids, { base, name: getHost()?.doc?.name ?? ed.doc.name });
  if (!clip) return 0;
  noteSources(clip, drawingPath(), (p) => [...rasterState(ed.doc.blocks).files.values()].find((r) => r.path === p && !r.own && r.st === 'ok')?.found);
  const { text, full } = encodeClip(clip);
  S.mem = clip;
  if (!writeSystem(text)) { if (HAS_DOM) warnLocal(); } else if (!full) ed.app.message(t('Seçim çok büyük: yalnız bu pencerede yapıştırılabilir'), true);
  return clip.entities.length + (clip.viewports?.length || 0);
}
const copiedMsg = (n) => tn('{n} nesne kopyalandı (Ctrl+V ile yapıştırın)', n);

registerCommand(['COPYCLIP', 'PANOYAKOPYALA'], 'copyclip');
registerAction('copyclip', (ed, app) => { const n = copyIds(ed, [...ed.sel]); if (n) app.message(copiedMsg(n)); }, { needsSel: true });

registerCommand(['CUTCLIP', 'PANOYAKES'], 'cutclip');
registerAction('cutclip', (ed, app) => {
  const ids = [...ed.sel], n = copyIds(ed, ids);
  if (!n) return;
  ed.doc.deleteIds(tn('Kes: {n} nesne', n), ids);
  ed.sel.clear(); ed.selectionChanged();
  app.message(tn('{n} nesne kesildi (Ctrl+V ile yapıştırın)', n));
}, { needsSel: true });

registerCommand(['COPYBASE', 'BAZLAKOPYALA'], 'copybase');
registerTool('copybase', (ed) => promptTool(ed, {
  pts: [],
  start(tool) {
    prompt(ed, tool, t('Baz noktasını belirtin'), {
      title: t('BAZ NOKTASIYLA KOPYALA'),
      onPoint: (p) => {
        const base = [p[0], p[1]], done = (ids) => { const n = copyIds(ed, ids, base); if (n) ed.app.message(copiedMsg(n)); };
        const ids = [...ed.sel];
        ed.finishTool();
        if (ids.length) { done(ids); return; }
        ed.askSelection(t('Nesneleri seçin, ardından Enter’a basın (Esc: iptal)')).then((r) => { if (r?.length) done(r); }); // AutoCAD: önce baz, sonra seçim
      },
    });
  },
}));

// ------------------------------------------------------------------ yapıştır
/** Nesnelerin çizim ilkelleri (önizleme; belgeye eklenmeden) */
function primsOf(doc, ents, extraBlocks = null) {
  const blocks = extraBlocks?.size ? new Map([...doc.blocks, ...extraBlocks]) : doc.blocks, out = [];
  for (const e of ents.slice(0, 3000)) { if (e.type === 'VIEWPORT') { const [a, b, c, d] = vpBox(e); out.push({ t: 'pl', pts: [a, b, c, b, c, d, a, d], closed: true }); continue; } try { tess(e, { m: [1, 0, 0, 1, 0, 0], layer: null, color: null, blocks, depth: 0, styles: doc.textStyles }, out); } catch { /* çizilemeyen nesne önizlenmez */ } }
  return out;
}
function drawPrims(ctx, r, prims, m) {
  if (typeof Path2D === 'undefined') return;
  const path = new Path2D();
  let budget = 200000;
  for (const p of forView(prims, r, m)) {
    if (budget <= 0) break;
    for (const rg of p.t === 'pl' ? [p.pts] : p.t === 'fill' ? p.rings : []) {
      for (let i = 0; i < rg.length && budget > 0; i += 2, budget--) { const [x, y] = r.toScreen(...apply(m, rg[i], rg[i + 1])); if (i) path.lineTo(x, y); else path.moveTo(x, y); }
      if (p.closed || p.t === 'fill') path.closePath();
    }
    if (p.t === 'text') { const [x, y] = r.toScreen(...apply(m, p.x, p.y)), w = Math.max(4, String(p.str).length * p.h * 0.6 * r.view.s), a = p.rot || 0; path.moveTo(x, y); path.lineTo(x + w * Math.cos(a), y - w * Math.sin(a)); }
  }
  ctx.save(); ctx.strokeStyle = 'rgba(255,176,32,.85)'; ctx.lineWidth = 1; ctx.stroke(path); ctx.restore();
}

/** commitPaste seçenekleri. Ortak tablolar model belgesindedir (pafta da onları paylaşır) */
function pasteOpts(ed) {
  const doc = ed.doc, model = getHost()?.modelDoc || doc;
  return {
    docs: () => [model, ...(model.layouts || []).map((l) => l._doc || l)],
    onTables: () => { // geri al / yinele
      if (model !== doc) model.dirty = true;
      if (ed.doc.layers === doc.layers && !doc.layers.has(ed.currentLayer)) ed.currentLayer = '0'; // geçerli katman yapıştırmayla gelmişti
      ed.app.onLayers?.();
    },
  };
}
function afterPaste(ed, plan) {
  const H = getHost();
  if (H?.modelDoc && H.modelDoc !== ed.doc) H.modelDoc.dirty = true;
  if (plan.layers.size) ed.app.onLayers?.();
}
function notes(plan) {
  let s = '';
  if (plan.factor !== 1) s += t(' · birim ölçeği ×{f}', { f: String(+plan.factor.toPrecision(6)) });
  if (plan.unconverted) s += t(' · birim çevrilemedi (×1)');
  if (plan.kept.length) s += t(' · çizimdeki blok tanımı kullanıldı: {names}', { names: plan.kept.slice(0, 5).join(', ') });
  if (plan.vpSkipped) s += t(' · pafta pencereleri model alanına yapıştırılmadı');
  return s;
}

const TITLES = { clip: () => t('YAPIŞTIR'), block: () => t('BLOK OLARAK YAPIŞTIR'), orig: () => t('ASIL KOORDİNATLARA YAPIŞTIR') };
function pasteTool(ed, kind) {
  const title = TITLES[kind]();
  const early = []; // pano okunurken verilen noktalar (hızlı tıklama)
  let tool, got = null, plan = null, planDoc = null, prims = null, base = [0, 0];

  function prepare() {
    planDoc = ed.doc;
    if (got.clip) { plan = planPaste(planDoc, rebaseSources(got.clip, drawingPath())); base = plan.base; prims = kind === 'orig' ? null : primsOf(planDoc, plan.ents, plan.blocks); return; }
    plan = { ents: [{ type: 'MTEXT', ...ed.newEntityProps(), insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: ed.defaultTextHeight(), rectWidth: 0, attachmentPoint: 1, text: plainToMText(got.text), rotation: ed.ucs?.a || 0, styleName: currentTextStyle(planDoc), lineSpacing: 1 }] };
    prims = primsOf(planDoc, plan.ents);
  }
  function place(p) {
    if (ed.doc !== planDoc) prepare(); // komut sürerken Model / pafta değişti
    const doc = ed.doc;
    if (!got.clip) {
      const e = plan.ents[0];
      e.insertionPoint = { x: p[0], y: p[1], z: 0 };
      doc.addEntities(t('Metin yapıştır'), [e]);
      ed.finishTool(t('Kopyalanan metin yazı olarak eklendi'));
      return;
    }
    const n = plan.ents.length, tail = notes(plan);
    if (!n || (kind === 'block' && plan.ents.every((e) => e.type === 'VIEWPORT'))) { ed.finishTool(); ed.app.message(t('Pafta penceresi yalnız paftaya, blok olmadan yapıştırılabilir'), true); return; }
    if (kind === 'block') {
      const r = commitPasteBlock(doc, plan, p, ed.newEntityProps(), t('Blok olarak yapıştır'), pasteOpts(ed));
      afterPaste(ed, plan);
      ed.finishTool(tn('{n} nesne "{name}" bloğu olarak yapıştırıldı', plan.ents.length, { name: r.name }) + tail);
      return;
    }
    commitPaste(doc, plan, kind === 'orig' ? [0, 0] : [p[0] - base[0], p[1] - base[1]], t('Yapıştır'), pasteOpts(ed));
    afterPaste(ed, plan);
    ed.finishTool(tn('{n} nesne yapıştırıldı', n) + tail);
  }
  function ready(v) {
    tool.busy = false;
    if (ed.tool !== tool) return; // bu arada iptal edildi
    got = v;
    if (kind === 'clip' && !v?.clip && /\S[^\n]*\t/.test(v?.text || '') && ed.app.pasteTable) { ed.finishTool(); ed.app.pasteTable(v.text, early[0]); return; } // r5/tablo: Excel hücreleri tablo olur
    const text = kind === 'clip' && v?.text && plainToMText(v.text);
    if (!v?.clip && !text) { ed.finishTool(); ed.app.message(t('Kopyalama belleğinde VoltCAD nesnesi yok. Önce nesne seçip Ctrl+C ile kopyalayın.'), true); return; }
    prepare();
    if (kind === 'orig') { place(null); return; }
    prompt(ed, tool, t('Ekleme noktasını belirtin'), { title, onPoint: place });
    if (early.length) place(early[0]);
    ed.r.requestOverlay?.();
  }
  tool = promptTool(ed, {
    pts: [],
    start(tt) { prompt(ed, tt, t('Kopyalama belleği okunuyor…'), { title, onPoint: (p) => { early.push(p); } }); },
    preview(ctx, r, c) { if (prims) drawPrims(ctx, r, prims, translate(c[0] - base[0], c[1] - base[1])); },
  });
  tool.busy = true; // betik / makro / LISP: sürücü (actrec.js driveCommand) sıradaki belirteci okuma bitince verir
  // ready, ed.tool atandıktan sonra çalışmalı (araç üreticisi içinde komut bitirilemez)
  Promise.resolve(readSystem()).then(ready).catch((err) => { if (ed.tool === tool) ed.finishTool(); ed.app.message(t('Yapıştırılamadı: {msg}', { msg: err.message }), true); });
  return tool;
}
registerCommand(['PASTECLIP', 'YAPISTIR'], 'pasteclip');
registerTool('pasteclip', (ed) => pasteTool(ed, 'clip'));
registerCommand(['PASTEBLOCK', 'BLOKYAPISTIR'], 'pasteblock');
registerTool('pasteblock', (ed) => pasteTool(ed, 'block'));
registerCommand(['PASTEORIG', 'ASLINAYAPISTIR'], 'pasteorig');
registerTool('pasteorig', (ed) => pasteTool(ed, 'orig'));

// ------------------------------------------------------------------ tarayıcı olayları
const dialogOpen = () => !!document.getElementById('dlg')?.open;
const drawingOpen = () => { const em = document.getElementById('empty'); return !em || em.classList.contains('hidden'); };
const editable = (a) => !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable);
/** Odak: 'canvas' (çizim), 'cmd' (komut satırı) ya da 'text' (başka alan / pencere: tarayıcı davranışı) */
function focusKind() {
  if (dialogOpen() || !drawingOpen()) return 'text';
  const a = document.activeElement;
  if (a?.id === 'cmdInput') return 'cmd';
  return editable(a) ? 'text' : 'canvas';
}
/** Kullanıcı metin seçmişse (komut satırı, geçmiş penceresi, panel) Ctrl+C o metni kopyalar */
function textSelected(kind) {
  if (kind === 'cmd') { const a = document.activeElement; return a.selectionStart !== a.selectionEnd; }
  const s = window.getSelection?.();
  return !!s && !s.isCollapsed && !!String(s);
}

export function onCopyEvent(e, cmd = 'copyclip') {
  if (S.writing) { fill(e.clipboardData, S.writing.text); e.preventDefault(); S.writing.done = true; return; }
  const kind = focusKind();
  if (e.defaultPrevented || kind === 'text' || textSelected(kind)) return;
  S.event = e;
  try { getHost()?.editor.run(cmd); } finally { S.event = null; } // seçim yoksa "Nesneleri seçin" istemi; pano değişmez
}
export function onPasteEvent(e) {
  S.pasteSeen = true;
  const kind = focusKind(), shift = S.shiftV;
  S.shiftV = false;
  if (e.defaultPrevented || kind === 'text') return;
  const ed = getHost()?.editor, dt = e.clipboardData;
  if (!ed || !dt) return;
  const v = fromText(dt.getData(CLIP_MIME) || dt.getData('text/plain'));
  if (!v) return;
  if (v.text != null && (kind === 'cmd' || ed.tool || ed.pendingCommand || ed.lispSelect)) return; // düz metin komut satırına yapışır
  e.preventDefault();
  S.incoming = v;
  try { ed.run(shift ? 'pasteblock' : 'pasteclip'); } finally { S.incoming = null; }
}
function onKey(e) {
  if (!isMod(e) || e.altKey) return;
  const k = String(e.key || '').toLowerCase();
  if (k === 'v') {
    S.shiftV = !!e.shiftKey; S.pasteSeen = false;
    // bazı ortamlarda (macOS ⇧⌘V) paste olayı gelmez: pano komut yoluyla okunur
    if (e.shiftKey && !e.repeat && focusKind() !== 'text') setTimeout(() => { if (!S.pasteSeen) { S.pasteSeen = true; S.shiftV = false; getHost()?.editor.run('pasteblock'); } }, 150);
    return;
  }
  if (k === 'c' && e.shiftKey) {
    if (focusKind() === 'text') return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (!e.repeat) getHost()?.editor.run('copybase');
  }
}

// ------------------------------------------------------------------ sürükle-bırak
// Seçili nesnenin üstünde basıp sürüklemek (tutamaçta değil): sol düğme taşır, Ctrl (macOS ⌘) ile kopyalar; sağ düğme
// bırakınca menü açar. Boş yerden ya da seçili olmayan nesneden başlayan sürükleme seçim penceresidir.
const DRAG_PX = 4;
let D = null; // {id, right, sx, sy, from:[x,y], to, ids, active, copy, t0, prims, timer}

const inReview = () => HAS_DOM && !!document.body?.classList?.contains('review-mode');
function endDrag(ed) {
  clearTimeout(D?.timer);
  D = null;
  if (ed?.canvas?.style) ed.canvas.style.cursor = '';
  ed?.r?.requestOverlay?.();
}
/** Bırakma eylemleri (sol düğme ve sağ tık menüsü) */
export function dropAt(ed, ids, from, to, how) {
  ids = ids.filter((id) => {
    const it = ed.doc.items.get(id);
    return it && ed.doc.isVisible(it) && (how !== 'move' || !ed.doc.isLocked(it));
  });
  if (!ids.length) return;
  const m = translate(to[0] - from[0], to[1] - from[1]);
  if (how === 'move') { ed.doc.transformIds(t('Sürükleyerek taşı'), ids, m); ed.app.message(tn('{n} nesne taşındı', ids.length)); }
  else if (how === 'copy') { ed.doc.transformIds(t('Sürükleyerek kopyala'), ids, m, true); ed.app.message(tn('{n} nesne kopyalandı', ids.length)); }
  else if (how === 'block') { // sistem panosuna dokunulmaz
    const clip = buildClip(ed.doc, ids, { base: from });
    const r = commitPasteBlock(ed.doc, planPaste(ed.doc, clip), to, ed.newEntityProps(), t('Blok olarak yapıştır'), pasteOpts(ed));
    if (!r) { ed.app.message(t('Pafta penceresi yalnız paftaya, blok olmadan yapıştırılabilir'), true); return; }
    ed.app.message(tn('{n} nesne "{name}" bloğu olarak yapıştırıldı', clip.entities.length, { name: r.name }));
  }
  ed.selectionChanged();
}
function dropMenu(ed, d, e) {
  const act = (how) => () => dropAt(ed, d.ids, d.from, d.to, how);
  const items = [
    { id: 'drop:move', label: t('Buraya taşı'), run: act('move'), bold: true },
    { id: 'drop:copy', label: t('Buraya kopyala'), run: act('copy') },
    { id: 'drop:block', label: t('Blok olarak yapıştır'), run: act('block') },
    { id: 'drop:orig', label: t('Asıl koordinatlara yapıştır'), disabled: true }, // aynı çizimde anlamsız (AutoCAD'de de gri)
    '-',
    { id: 'drop:cancel', label: t('İptal'), run: () => {} },
  ];
  ed.app.showMenu?.(e.clientX + 2, e.clientY + 2, items);
}

export function dragFilter(type, e, ed) {
  if (type === 'down') {
    if (D) endDrag(ed);
    if (e.pointerType === 'touch') return false;
    const right = isSecondaryClick(e);
    if ((!right && e.button !== 0) || e.shiftKey || (right && e.ctrlKey && e.button === 2)) return false; // Shift/Ctrl + sağ tık: yakalama menüsü
    if (ed.tool || ed.pendingCommand || ed.lispSelect || ed.app.spaceDown || !ed.sel.size || inReview()) return false;
    const [sx, sy] = ed.local(e);
    if (!right && ed.gripAt(sx, sy)) return false;
    const [x, y] = ed.r.toWorld(sx, sy);
    if (!ed.hitCandidates(x, y, ed.tol(6)).some((c) => ed.sel.has(c.id))) return false;
    D = { id: e.pointerId, right, sx, sy, from: [x, y], to: [x, y], ids: [...ed.sel], active: false, copy: false, t0: performance.now(), prims: null };
    if (right) {
      ed.canvas.setPointerCapture?.(e.pointerId);
      // süreye bağlı sağ tık (SHORTCUTMENU 16): sürüklenmeden beklenirse menü, boş yerdeki gibi (Editor.rightClick) düğme basılıyken açılır
      const d = D, ms = getSysvar('SHORTCUTMENUDURATION', SHORTCUTMENUDURATION_DEFAULT);
      if (ms > 0 && rightClickAction(getSysvar('SHORTCUTMENU', SHORTCUTMENU_DEFAULT), { selection: true, pressMs: null }) === 'defer') {
        d.timer = setTimeout(() => { if (D === d && !d.active) { endDrag(ed); ed.rightClick(e, ms); } }, ms); // sonraki "up" editörde işlemsizdir
      }
    }
    return right; // sol: tıklama (seçim döngüsü) editörde; sürükleme başlayınca devralınır. Sağ: karar bırakınca
  }
  if (!D || e.pointerId !== D.id) return false;
  const d = D, [sx, sy] = ed.local(e);
  if (type === 'move') {
    if (!d.active) {
      if (Math.hypot(sx - d.sx, sy - d.sy) <= DRAG_PX) return d.right;
      if (!d.right && ed.drag?.kind !== 'select') { endDrag(ed); return false; } // başka bir hareket (kaydırma, kıstırma) başladı
      if (ed.tool) { endDrag(ed); return false; }
      clearTimeout(d.timer);
      ed.drag = null; d.active = true;
      d.prims = d.ids.slice(0, 3000).flatMap((id) => ed.doc.items.get(id)?.prims || []);
      ed.r.hover = null;
    }
    d.copy = !d.right && isModClick(e);
    d.to = ed.r.toWorld(sx, sy);
    ed.cursorScreen = [sx, sy]; ed.cursor = [...d.to]; ed.snap = null;
    if (ed.canvas.style) ed.canvas.style.cursor = d.copy ? 'copy' : 'move';
    ed.app.onCursor?.(ed.cursor, null);
    ed.r.requestOverlay();
    return true;
  }
  if (type === 'cancel') { endDrag(ed); return false; }
  // up
  if (!d.active) {
    endDrag(ed);
    if (!d.right) return false;
    ed.rightClick(e, performance.now() - d.t0); // sürüklemeden sağ tık: her zamanki Enter / menü
    return true;
  }
  ed.pointers.delete(e.pointerId);
  const inside = sx >= 0 && sy >= 0 && sx <= (ed.r.W ?? Infinity) && sy <= (ed.r.H ?? Infinity);
  const copy = !d.right && isModClick(e);
  d.to = ed.r.toWorld(sx, sy);
  endDrag(ed);
  if (inside) { if (d.right) dropMenu(ed, d, e); else dropAt(ed, d.ids, d.from, d.to, copy ? 'copy' : 'move'); } // tuval dışına bırakmak iptaldir
  ed.r.request();
  return true;
}
registerDocState({ key: 'clipdrag', save: () => { if (D) endDrag(getHost()?.editor); }, restore: () => {} }); // Ü5.9: süren sürükleme başka çizimin aynı kimlikli nesnelerini taşımasın
registerPointerFilter(dragFilter, { order: 10 }); // dokunmatik jestlerden sonra

// ------------------------------------------------------------------ kurulum
registerMenuItem({ label: t('Asıl koordinatlara yapıştır'), kbd: 'PASTEORIG', run: () => getHost()?.editor.run('pasteorig') });
registerInit((H) => {
  if (!HAS_DOM || !H?.editor) return;
  document.addEventListener('copy', (e) => onCopyEvent(e, 'copyclip'));
  document.addEventListener('cut', (e) => onCopyEvent(e, 'cutclip'));
  document.addEventListener('paste', onPasteEvent);
  window.addEventListener('keydown', onKey, true);
  // Esc yalnız sürüklemeyi iptal eder, seçim kalır
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && D?.active) { e.preventDefault(); e.stopImmediatePropagation(); endDrag(H.editor); } }, true);
  const prev = H.renderer.overlay;
  H.renderer.overlay = (ctx, r) => { prev?.(ctx, r); if (D?.active) drawPrims(ctx, r, D.prims, translate(D.to[0] - D.from[0], D.to[1] - D.from[1])); };
});
