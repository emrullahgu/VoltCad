// Araç paletleri ("Palet" sekmesi) ve klavye kısayolu özelleştirme.
// Saf mantık (doğrulama, makro ayrıştırma, blok JSON yükü, kısayol denetimi) src/palettes.js içindedir.
import { registerTab, registerCommand, registerAction, registerMenuItem, registerTool, registerLispInstaller, registry, getHost } from '../ext-api.js';
import { COMMANDS, previewEntity, fmt } from '../editor.js';
import { SYMBOLS, DYNAMIC_SYMBOLS, SYMBOL_LAYERS, symbolSvg } from '../symbols.js';
import { tess } from '../geometry.js';
import { isMod } from '../platform.js';
import { ACI, nearestAci } from '../colors.js';
import { colorProps } from '../props/common.js'; // Ü3.6: geçerli renk gerçek renk olabilir
import { PAUSE } from '../lisp.js';
import * as P from '../palettes.js';
import { drawThumb } from '../hatchpalette.js';
import { LIBRARY_PATTERNS } from '../hatchlib.js';
import { userPatterns, lookup as patternOf } from './hatch2.js';
import { showMenu } from './ctxmenu.js';
import { isReviewActive } from './review.js';
import { t, tn, N_ } from '../i18n.js';

const DND_TYPE = 'application/x-voltcad-palette';
const CAT_NAMES = { priz: t('Prizler'), anahtar: t('Anahtarlar'), aydinlatma: t('Aydınlatma'), pano: t('Pano / dağıtım'), zayif: t('Zayıf akım'), topraklama: t('Topraklama'), tek_hat: t('Tek hat') };
// düz değişmez atama: tests/devices-fix.test.js kaynak metninde CAT_NAMES.x = '…' arar; çeviri hemen ardından
CAT_NAMES.sema = 'Şema (IEC 60617)'; // d2y/devices: şema sembolleri grubu
CAT_NAMES.fv = 'FV tek hat (GES)'; // d2u/pvelec: FV tek hat sembolleri grubu
N_('Şema (IEC 60617)'); N_('FV tek hat (GES)'); // çıkarıcı işareti
for (const k of ['sema', 'fv']) CAT_NAMES[k] = t(CAT_NAMES[k]);
const COLOR_OPTS = [[256, 'ByLayer'], [0, 'ByBlock'], [1, t('1 Kırmızı')], [2, t('2 Sarı')], [3, t('3 Yeşil')], [4, t('4 Camgöbeği')], [5, t('5 Mavi')], [6, t('6 Eflatun')], [7, t('7 Beyaz/Siyah')], [8, t('8 Gri')], [9, t('9 Açık gri')]];

let state = null;          // { store, shortcuts }
let lisp = null, lispHost = null;
let inited = false, editMode = false, tabEl = null;
let macroRun = null;       // çalışan makro: { aborted, cmd }
let placing = null;        // palblock aracı için blok yerleştirme bilgisi
let placingHatch = null;   // palhatch aracı (palhatch.js) için tarama öğesi
let drag = null;           // { item, started, dropped }
const previewCache = new Map();

const H = () => getHost();
function storage() { try { return window.localStorage; } catch { return null; } }
function S() {
  if (!state) {
    const r = P.loadAll(storage());
    state = { store: r.store, shortcuts: r.shortcuts };
    if (r.warnings.length) setTimeout(() => H()?.toast(t('Palet: {msg}', { msg: r.warnings.slice(0, 3).join(' · ') }), true), 0);
  }
  return state;
}
/** Depoya yazar; başarısızsa (ör. kota) uyarır ve false döner */
function persist() {
  const st = storage();
  if (!st) { H().toast(t('Tarayıcı depolaması kullanılamıyor; paletler bu oturumla sınırlı'), true); return false; }
  const r = P.saveAll(st, state.store, state.shortcuts);
  if (!r.ok) H().toast(t('Paletler kaydedilemedi: {error}', { error: r.error }), true);
  return r.ok;
}
const activePalette = () => { const s = S().store; return s.palettes.find((p) => p.id === s.active) || s.palettes[0] || null; };
const findItem = (id) => { for (const p of S().store.palettes) { const it = p.items.find((x) => x.id === id); if (it) return { pal: p, item: it }; } return null; };
const bindingOf = (itemId) => S().shortcuts.find((b) => b.itemId === itemId) || null;
const drawingOpen = () => { const em = document.getElementById('empty'); return !em || em.classList.contains('hidden'); };
function needDrawing() { if (drawingOpen()) return true; H().toast(t('Önce bir çizim açın ya da "Boş çizim" oluşturun'), true); return false; }
function focusCanvas() { try { H().renderer.canvas.focus(); } catch { /* yok say */ } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Diyalog formuna ekleme (null / false öğeler atlanır; yerel append bunları "null" metni yapardı) */
const put = (f, ...els) => f.append(...els.filter((x) => x != null && x !== false));
/** Ön ayar yalnız ACI saklar: geçerli gerçek renk en yakın ACI'ye iner */
const curAci = (ed) => (typeof ed.currentColor === 'string' ? nearestAci(ed.currentColor) : ed.currentColor);
const colorLabel = (c) => COLOR_OPTS.find(([v]) => v === c)?.[1] || `ACI ${c}`;

// ---------------------------------------------------------------- başlatma (uygulama hazır olduğunda)
function ensureInit() {
  if (inited || !H()) return;
  inited = true;
  S();
  window.addEventListener('keydown', onKeyDown, true);
  // yakalama evresinde tuval kabında: palet sürüklemesi main.js'in dosya bırakma işleyicilerine ulaşmaz
  const wrap = H().renderer.canvas.parentElement;
  for (const ev of ['dragenter', 'dragover']) wrap.addEventListener(ev, onDragOver, true);
  wrap.addEventListener('dragleave', onDragLeave, true);
  wrap.addEventListener('drop', onDrop, true);
}
registerLispInstaller((l, host) => { lisp = l; lispHost = host; ensureInit(); });

// ---------------------------------------------------------------- klavye kısayolları
function focusKind() {
  const a = document.activeElement;
  if (!a || !(a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable)) return null;
  return a.id === 'cmdInput' ? 'cmd' : 'text';
}
function onKeyDown(e) {
  if (e.key === 'Escape' && macroRun) macroRun.aborted = true; // Esc makronun kalanını iptal eder (olay normal işlenmeye devam eder)
  if (!H() || document.getElementById('dlg')?.open || !S().shortcuts.length) return;
  if (!P.shortcutApplies(e, focusKind())) return;
  if (P.reservedFor(e)) return; // yazılan karaktere göre VoltCAD / tarayıcı kısayoluysa (QWERTY dışı yerleşim) dokunma
  const b = P.findShortcut(S().shortcuts, P.comboFromEvent(e));
  if (!b) return;
  e.preventDefault(); e.stopImmediatePropagation();
  runBinding(b);
}
function runBinding(b) {
  if (b.itemId) { const f = findItem(b.itemId); if (!f) { H().toast(t('{combo}: bağlı palet öğesi bulunamadı', { combo: b.combo }), true); return; } runItem(f.item); return; }
  runMacro(b.macro, b.label || b.combo);
}

// ---------------------------------------------------------------- makro çalıştırıcı
const CANCEL = Object.assign(new Error('iptal'), { lispCancel: true });
function editorKnows(word) {
  const up = word.toUpperCase(), app = H().app;
  return !!(COMMANDS[up] || registry.commands[up] || app.aliases?.[up] || /^(symbol|gc):/i.test(word));
}
const editorBusy = (ed) => !!(ed.tool || ed.pendingCommand || ed.lispSelect || document.getElementById('dlg')?.open);
/** Etkileşimli komut bitene kadar bekler; Esc ya da başka komut başlatılırsa false */
async function waitIdle(run) {
  const ed = H().editor;
  while (editorBusy(ed)) {
    if (run.aborted) return false;
    if (run.cmd && !ed.pendingCommand && ed.lastCommand !== run.cmd) { run.aborted = true; return false; } // kullanıcı başka komut başlattı
    await sleep(80);
  }
  return !run.aborted;
}
async function runMacro(text, label = t('Makro')) {
  const host = H(), ed = host.editor;
  if (!needDrawing()) return false;
  const { steps, errors } = P.parseMacro(text);
  if (errors.length) { host.toast(`${label}: ${errors.map((x) => t('satır {line}: {msg}', { line: x.line, msg: x.msg })).join(' · ')}`, true); return false; }
  if (!steps.length) return false;
  if (host.app.inLayout && steps.some((s) => s.t === 'lisp' || s.t === 'script')) host.toast(t('{label}: pafta sekmesindesiniz — betik / LISP satırlarının çizdiği nesneler model alanına eklenir (paftada Ctrl+Z bunları geri almaz)', { label }), true);
  if (macroRun) macroRun.aborted = true;
  const run = { aborted: false, cmd: null };
  macroRun = run;
  if (steps[0].t !== 'cancel' && !(steps[0].t === 'word' && P.isValueWord(steps[0].text))) ed.cancel(true);
  let cur = null;
  try {
    for (let i = 0; i < steps.length; i++) {
      cur = steps[i];
      if (run.aborted) throw CANCEL;
      if (cur.t === 'cancel') { ed.cancel(true); run.cmd = null; continue; }
      if (cur.t === 'word' && P.isValueWord(cur.text) && ed.tool) { ed.input(cur.text); continue; } // etkin komuta değer
      if (!(await waitIdle(run))) throw CANCEL;
      run.cmd = null;
      if (cur.t === 'lisp') {
        if (!lisp) throw new Error(t('LISP yorumlayıcısı hazır değil'));
        lisp.steps = 0;
        await lisp.evalString(cur.src);
      } else if (cur.t === 'word') {
        if (editorKnows(cur.text)) { ed.run(cur.text); run.cmd = ed.pendingCommand || ed.lastCommand; }
        else await engine([cur.text]);
      } else await engine(cur.tokens.map((tt) => (tt && typeof tt === 'object' && tt.pause ? PAUSE : tt)));
      host.renderer.request();
    }
    return true;
  } catch (err) {
    if (err === CANCEL || err?.lispCancel) host.toast(t('{label}: iptal edildi', { label }));
    else host.toast(`${label}${cur ? t(' (satır {line})', { line: cur.line }) : ''}: ${err.message}`, true);
    return false;
  } finally {
    if (macroRun === run) macroRun = null;
    if (ed.tool?.name === 'lispask' && run.aborted) ed.cancel(true);
    host.renderLayers(); host.renderer.request();
  }
}
async function engine(tokens) {
  if (!lispHost?.command) throw new Error(t('betik motoru hazır değil'));
  await lispHost.command(tokens);
}

// ---------------------------------------------------------------- öğe çalıştırma
/** İnceleme modunda yerleştirme / ön ayar yok (tanım ve katman da eklenmez); komutları editor.run süzer */
const readOnly = () => { if (!isReviewActive()) return false; H().toast(t('İnceleme modunda çizime içerik eklenemez'), true); return true; };
function runItem(it) {
  const host = H(), ed = host.editor;
  toolProps?.end(); // önceki aracın katmanı / rengi yeni aracın "eski" değeri sayılmasın
  if (isReviewActive() && it.kind === 'macro') return runMacro(it.macro, it.label);
  if (it.kind !== 'macro' && readOnly()) return;
  if (it.kind === 'macro') return it.layer || it.color != null ? withProps(it, () => runMacro(it.macro, it.label)) : runMacro(it.macro, it.label);
  if (!needDrawing()) return;
  if (it.kind === 'hatch') { startHatch(it); focusCanvas(); return; }
  if (it.kind === 'symbol') { host.app.activeSymbol = it.symbol; ed.run('symbol:' + it.symbol); focusCanvas(); return; }
  if (it.kind === 'block') { startBlock(it); focusCanvas(); return; }
  if (it.kind === 'preset') applyPreset(it);
}
/**
 * Araç özellikleri: komut sürerken geçerli katman / renk öğeninkidir, bitince eskisi geri gelir (AutoCAD araç özellikleri).
 * Kullanıcı arada katmanı kendisi değiştirdiyse onunki kalır.
 */
let toolProps = null; // süren aracın özellikleri: {end()} bir kez geri yükler
async function withProps(it, fn) {
  const ed = H().editor, was = [ed.currentLayer, ed.currentColor];
  const own = { end() {
    if (toolProps !== own) return;
    toolProps = null;
    if (it.layer && ed.currentLayer === it.layer && ed.doc.layers.has(was[0])) ed.currentLayer = was[0];
    if (it.color != null && ed.currentColor === it.color) ed.currentColor = was[1];
    H().renderLayers();
  } };
  toolProps = own;
  if (it.layer) { if (!ed.doc.layers.has(it.layer)) ed.doc.addLayer(it.layer); ed.currentLayer = it.layer; }
  if (it.color != null) ed.currentColor = it.color;
  H().renderLayers();
  try { const ok = await fn(); await waitIdle({ aborted: false, cmd: ed.pendingCommand || ed.lastCommand }); return ok; } finally { own.end(); }
}
/** Tarama öğesi: nokta nokta uygulanır (araç: palhatch.js) */
export const pendingHatch = () => placingHatch;
function startHatch(it) {
  if (it.pattern !== 'SOLID' && it.pattern !== '_USER' && !patternOf(it.pattern)) { H().toast(t('Desen bulunamadı: {name}', { name: it.pattern }), true); return; }
  placingHatch = it;
  H().editor.run('palhatch');
}
/** Testler için */
export const _test = { run: (it) => runItem(it) };
function applyPreset(it) {
  const host = H(), ed = host.editor, doc = ed.doc;
  let made = false;
  if (!doc.layers.has(it.layer)) { doc.addLayer(it.layer, it.layerColor || '#ffffff'); (host.modelDoc || doc).dirty = true; made = true; }
  const L = doc.layers.get(it.layer);
  ed.currentLayer = it.layer; ed.currentColor = it.color;
  host.renderLayers(); ed.selectionChanged();
  const warn = L.off || L.frozen ? t(' — uyarı: katman {v}', { v: L.frozen ? t('dondurulmuş') : t('kapalı') }) : '';
  host.toast(t('Geçerli katman: {layer}{v} · yeni nesne rengi: {color}{warn}', { layer: it.layer, v: made ? t(' (oluşturuldu)') : '', color: colorLabel(it.color), warn }), !!warn);
}
function startBlock(it) {
  const host = H(), ed = host.editor;
  let r;
  try { r = P.installBlock(ed.doc, it.block); } catch (err) { host.toast(t('Blok tanımlanamadı: {message}', { message: err.message }), true); return false; }
  if (r.added.length || r.layersAdded.length) (host.modelDoc || ed.doc).dirty = true; // paftada da tanımlar model belgesinde (ortak blok/katman tabloları)
  if (r.layersAdded.length) host.renderLayers();
  if (r.conflict) host.toast(t('Çizimde farklı içerikli "{name}" bloğu var; çizimdeki tanım kullanılıyor', { name: r.name }), true);
  const f = P.unitFactor(it.block.units, ed.doc.units);
  placing = { name: r.name, label: it.label, scale: it.scale * f, rotation: it.rotation, layer: it.layer,
    unitNote: f !== 1 ? ` · birim ${P.UNIT_NAMES[it.block.units]}→${P.UNIT_NAMES[ed.doc.units]} ×${fmt(f, 6)}`
      : P.unitUnconverted(it.block.units, ed.doc.units) ? t(' · birim {v}→{v2} çevrilemedi, ölçek ×1', { v: P.UNIT_NAMES[it.block.units] ?? it.block.units, v2: P.UNIT_NAMES[ed.doc.units] ?? ed.doc.units }) : '' };
  ed.run('palblock');
  return true;
}
registerTool('palblock', (ed) => {
  const spec = placing;
  if (!spec || !ed.doc.blocks.has(spec.name)) {
    setTimeout(() => ed.finishTool(t('Palet sekmesinden bir blok öğesi seçin')), 0);
    return { prompt: t('Palet bloğu seçilmedi'), onPoint() {}, finish() { ed.finishTool(); } };
  }
  // açı geçerli UCS'nin X eksenine göre (AutoCAD INSERT gibi); WCS açısı = açı + UCS açısı
  let rot = (spec.rotation * Math.PI) / 180, sc = spec.scale;
  const prompt = () => t('PALET BLOK: {label} — yerleştirme noktası [A=açı {v}°{v2}, Ö=ölçek {sc}]{unitNote} (Esc: bitir)', { label: spec.label, v: fmt((rot * 180) / Math.PI, 1), v2: ed.ucs ? ' (UCS)' : '', sc: fmt(sc, 4), unitNote: spec.unitNote });
  const tt = {
    prompt: prompt(),
    ent(p) {
      const e = { type: 'INSERT', layer: spec.layer || ed.currentLayer, ...colorProps(ed.currentColor), name: spec.name, insertionPoint: { x: p[0], y: p[1], z: 0 },
        xScale: sc, yScale: sc, zScale: sc, rotation: rot + (ed.ucs?.a || 0), columnCount: 1, rowCount: 1, extrusionDirection: { x: 0, y: 0, z: 1 } };
      const at = P.attribsFor(ed.doc.blocks.get(spec.name), e);
      if (at.length) e.attribs = at;
      return e;
    },
    onValue(s) {
      let m;
      if ((m = s.match(/^[Aa]\s*(-?\d+(?:[.,]\d+)?)$/))) { rot = (+m[1].replace(',', '.') * Math.PI) / 180; ed.setPrompt(prompt()); return true; }
      if ((m = s.match(/^[ÖöSs]\s*(\d*[.,]?\d+)$/)) && +m[1].replace(',', '.') > 0) { sc = +m[1].replace(',', '.'); ed.setPrompt(prompt()); return true; }
      return false;
    },
    onPoint(p) {
      const e = tt.ent(p);
      if (!ed.doc.layers.has(e.layer)) { ed.doc.addLayer(e.layer); ed.app.onLayers?.(); }
      ed.doc.addEntities(`Palet: ${spec.label}`, [e]);
    },
    finish() { ed.finishTool(); },
    preview(ctx, r, c) { previewEntity(ctx, r, ed, tt.ent(c)); },
  };
  return tt;
});

// ---------------------------------------------------------------- sürükle-bırak (paletten tuvale)
const isPalDrag = (e) => !!drag && Array.from(e.dataTransfer?.types || []).includes(DND_TYPE);
function canvasXY(e) { const r = H().renderer.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
const PLACED = new Set(['symbol', 'block', 'hatch']);
function startPlacement(item) {
  const host = H(), ed = host.editor;
  if (item.begin) return !!item.begin() && !!ed.tool;
  if (readOnly()) return false;
  toolProps?.end();
  if (item.kind === 'hatch') { startHatch(item); return !!ed.tool; }
  if (item.kind === 'symbol') { host.app.activeSymbol = item.symbol; ed.run('symbol:' + item.symbol); return !!ed.tool; }
  return startBlock(item) && !!ed.tool;
}
/**
 * Başka paletten tuvale sürükleme (Ü5.3: Bloklar, Tasarım Merkezi). item: {id, label, begin?: () => bool (araç başlatır),
 * drop?: () => void (nokta gerekmeyen içerik: katman, stil…), tools?: () => öğe[] (araç paletine bırakılınca eklenecekler)}
 */
export function beginCanvasDrag(e, item) { ensureInit(); onDragStart(e, { kind: 'ext', ...item }); }
export const endCanvasDrag = () => onDragEnd();
function onDragOver(e) {
  if (!isPalDrag(e)) return;
  e.preventDefault(); e.stopPropagation(); // dosya bırakma ipucu (canvasWrap) gösterilmesin
  e.dataTransfer.dropEffect = 'copy';
  if (!drawingOpen() || !drag.item.begin && !PLACED.has(drag.item.kind)) return; // makro / tanım: bırakınca çalışır
  const ed = H().editor;
  if (!drag.started) { if (drag.failed) return; drag.started = startPlacement(drag.item); if (!drag.started) { drag.failed = true; return; } } // neden bir kez bildirilir
  const [sx, sy] = canvasXY(e);
  ed.updateCursor(sx, sy);
  H().renderer.requestOverlay();
}
function onDragLeave(e) {
  if (!isPalDrag(e)) return;
  e.stopPropagation();
  const wrap = H().renderer.canvas.parentElement;
  if (drag.started && (!e.relatedTarget || !wrap.contains(e.relatedTarget))) { H().editor.cancel(true); drag.started = false; }
}
function onDrop(e) {
  if (!isPalDrag(e)) return;
  e.preventDefault(); e.stopPropagation();
  const host = H(), ed = host.editor;
  if (!needDrawing()) return;
  if (!drag.item.begin && !PLACED.has(drag.item.kind)) { drag.dropped = true; if (drag.item.drop) drag.item.drop(); else runItem(drag.item); return; }
  if (!drag.started && !drag.failed) drag.started = startPlacement(drag.item);
  if (!drag.started || !ed.tool?.onPoint) return;
  const [sx, sy] = canvasXY(e);
  ed.updateCursor(sx, sy);
  ed.tool.onPoint(ed.cursor);
  drag.dropped = true;
  ed.finishTool(drag.item.kind === 'symbol' || drag.item.kind === 'block' ? t('{label} yerleştirildi', { label: drag.item.label }) : null);
  focusCanvas();
}
function onDragStart(e, item) {
  drag = { item, started: false, dropped: false };
  e.dataTransfer.setData(DND_TYPE, item.id);
  e.dataTransfer.setData('text/plain', item.label);
  e.dataTransfer.effectAllowed = 'copy';
}
function onDragEnd() {
  if (drag?.started && !drag.dropped) H().editor.cancel(true);
  drag = null;
}

// ---------------------------------------------------------------- görünüm
function injectStyle() {
  if (document.getElementById('pal-style')) return;
  const css = `
.pal-head{display:flex;gap:4px;align-items:center;margin-bottom:6px}.pal-head select{flex:1;min-width:0}
.pal-tools{display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin-bottom:6px}
.pal-item{position:relative}.pal-item[draggable=true]{cursor:grab}
.pal-badge{min-height:34px;display:flex;align-items:center;justify-content:center;font:700 13px var(--font-mono);color:var(--accent2);max-width:100%;overflow:hidden;white-space:nowrap}
.pal-kbd{position:absolute;top:1px;right:3px;font-size:8.5px;color:var(--muted);font-family:var(--font-mono)}
.pal-ctl{display:flex;gap:2px;justify-content:center;margin-top:2px}
.pal-ctl span{padding:0 4px;font-size:11px;line-height:16px;border-radius:4px;border:1px solid var(--line);background:var(--bg3);cursor:pointer}
.pal-ctl span:hover{border-color:var(--accent)}
.pal-swatch{width:30px;height:30px;border-radius:6px;border:1px solid var(--line);display:flex;align-items:flex-end;justify-content:flex-end;margin:2px 0}
.pal-swatch i{width:12px;height:12px;border-radius:50%;border:1px solid #0008;margin:2px}
.pal-kv{display:grid;grid-template-columns:110px 1fr;gap:6px 8px;align-items:center}.pal-kv>label{color:var(--muted);font-size:12px}
.pal-mono{font-family:var(--font-mono);font-size:12px}
.pal-msg{font-size:12px;color:var(--muted);white-space:pre-wrap}.pal-msg.bad{color:var(--danger)}.pal-msg.ok{color:var(--ok)}
.pal-sc{width:100%;border-collapse:collapse;font-size:12px}.pal-sc td{padding:3px 5px;border-bottom:1px solid var(--line);vertical-align:top}
.pal-sc td:first-child{white-space:nowrap;font-family:var(--font-mono);color:var(--accent2)}
.pal-scroll{max-height:200px;overflow:auto}
.pal-capture{font-family:var(--font-mono);cursor:pointer}
#tab-x-palettes .sym-grid.pal-drop{outline:1px dashed var(--accent);outline-offset:2px;min-height:60px}
.pal-item.pal-before{box-shadow:inset 3px 0 0 var(--accent)}
.pal-item canvas{border:1px solid var(--line);border-radius:4px;display:block;margin:2px auto}
details.pal-more summary{cursor:pointer;color:var(--muted);font-size:12px;margin:4px 0}`;
  document.head.append(Object.assign(document.createElement('style'), { id: 'pal-style', textContent: css }));
}
function rerender() { if (tabEl && !tabEl.classList.contains('hidden')) renderTab(tabEl); }
function showTab() { ensureInit(); const b = document.querySelector('.tab[data-tab="x-palettes"]'); if (b) b.click(); }

function itemIcon(it) {
  const { h } = H();
  if (it.kind === 'symbol') {
    const s = SYMBOLS.find((x) => x.name === it.symbol) || SYMBOLS.find((x) => x.name === DYNAMIC_SYMBOLS.find((d) => d.name === it.symbol)?.states[0][1]);
    return s ? h('span', { html: symbolSvg(s, tess, 34) }) : h('span', { class: 'pal-badge' }, '?');
  }
  if (it.kind === 'block') {
    let svg = previewCache.get(it.id);
    if (!svg) { try { svg = P.blockPreviewSvg(it.block, 34); } catch { svg = ''; } previewCache.set(it.id, svg); }
    return h('span', { html: svg, style: 'color:#9fd0ff' });
  }
  if (it.kind === 'preset') {
    const dot = it.color >= 1 && it.color <= 255 ? ACI[it.color] : it.color === 0 ? '#888888' : it.layerColor;
    const sw = h('span', { class: 'pal-swatch', style: `background:${it.layerColor}` }, h('i', { style: `background:${dot}` }));
    return sw;
  }
  if (it.kind === 'hatch') {
    const cv = h('canvas', { width: 44, height: 30 }), pat = it.pattern === 'SOLID' ? { name: 'SOLID', solid: true, lines: [] } : patternOf(it.pattern);
    try { if (pat) drawThumb(cv, pat); } catch { /* tuval yok */ }
    return h('span', {}, cv);
  }
  const { steps } = P.parseMacro(it.macro);
  const s0 = steps.find((s) => s.t !== 'cancel');
  const badge = !s0 ? '…' : s0.t === 'lisp' ? 'λ' : (s0.t === 'word' ? s0.text : String(s0.tokens[0] ?? '')).replace(/^[-_.']+/, '').toUpperCase().slice(0, 7);
  return h('span', { class: 'pal-badge' }, badge + (steps.length > 1 ? '…' : ''));
}
function itemTitle(it) {
  const b = bindingOf(it.id);
  const kind = P.ITEM_KINDS[it.kind];
  let extra = '';
  if (it.kind === 'macro') extra = '\n' + it.macro.split('\n').slice(0, 6).join('\n');
  else if (it.kind === 'symbol') extra = '\n' + t('{symbol} — tıkla: yerleştir · sürükle: tuvale bırak', { symbol: it.symbol });
  else if (it.kind === 'block') extra = '\n' + tn('Blok {name} ({n} nesne{v}) — tıkla: yerleştir · sürükle: tuvale bırak', it.block.entities.length, { name: it.block.name, v: it.block.deps.length ? tn(', {n} iç blok', it.block.deps.length) : '' });
  else if (it.kind === 'hatch') extra = '\n' + t('Desen {pattern} · ölçek {scale} · açı {angle}° — tıkla: alan seçerek tara · sürükle: alanın içine bırak', { pattern: it.pattern, scale: fmt(it.scale, 4), angle: fmt(it.angle, 2) });
  else extra = '\n' + t('Katman {layer} · renk {color}', { layer: it.layer, color: colorLabel(it.color) });
  if (it.kind !== 'preset' && it.kind !== 'block' && (it.layer || it.color != null)) extra += '\n' + t('Katman {layer} · renk {color}', { layer: it.layer || t('geçerli'), color: it.color == null ? t('geçerli') : colorLabel(it.color) });
  return `${it.label} [${kind}]${b ? ` — ${b.combo}` : ''}${extra}`;
}

function renderTab(el) {
  ensureInit(); injectStyle();
  tabEl = el;
  const host = H(), { h } = host;
  const st = S(), pal = activePalette();
  const sel = h('select', { title: t('Etkin palet'), onchange: (e) => { st.store.active = e.target.value; persist(); rerender(); } },
    ...P.groupPalettes(st.store.palettes).flatMap((g) => { const o = g.palettes.map((p) => h('option', { value: p.id, selected: p.id === pal?.id }, `${p.name} (${p.items.length})`)); return g.group ? [h('optgroup', { label: g.group }, ...o)] : o; }));
  const head = h('div', { class: 'pal-head' }, sel,
    h('button', { class: 'btn small', title: t('Yeni palet'), onclick: newPalette }, '+'),
    h('button', { class: 'btn small', title: t('Klavye kısayolları (KISAYOL)'), onclick: () => shortcutDialog() }, '⌨'));
  const editChk = h('input', { type: 'checkbox', checked: editMode, onchange: (e) => { editMode = e.target.checked; rerender(); } });
  const tools = h('div', { class: 'pal-tools' }, h('label', { class: 'chk', style: 'margin:0' }, editChk, t('Düzenle')));
  if (editMode && pal) tools.append(
    h('button', { class: 'btn small', title: t('Komut dizisi / LISP / betik makrosu'), onclick: () => itemDialog(pal, { kind: 'macro', label: '', macro: '' }, true) }, t('+ Komut')),
    h('button', { class: 'btn small', title: t('VoltCAD sembolü'), onclick: () => itemDialog(pal, { kind: 'symbol', label: '', symbol: host.app.activeSymbol && P.isKnownSymbol(host.app.activeSymbol) ? host.app.activeSymbol : SYMBOLS[0].name }, true) }, t('+ Sembol')),
    h('button', { class: 'btn small', title: t('Seçili blok eklemesinden ya da çizimdeki blok listesinden'), onclick: () => addBlockItem(pal) }, t('+ Blok')),
    h('button', { class: 'btn small', title: t('Geçerli katman / renk ön ayarı'), onclick: () => itemDialog(pal, { kind: 'preset', label: '', layer: host.editor.currentLayer, color: curAci(host.editor), layerColor: host.editor.doc.layers.get(host.editor.currentLayer)?.color }, true) }, t('+ Katman/renk')),
    h('button', { class: 'btn small', title: t('Desen, ölçek ve açısı hazır tarama aracı'), onclick: () => itemDialog(pal, { kind: 'hatch', label: '', pattern: 'ANSI31', scale: 1, angle: 0 }, true) }, t('+ Tarama')));
  if (pal) tools.append(h('button', { class: 'btn small', title: t('Çizimde seçili nesnelerden araç oluşturur: blok, tarama ya da aynı katman ve renkle çizim komutu'), onclick: () => addFromSelection(pal) }, t('+ Seçimden')));
  const grid = h('div', { class: 'sym-grid' });
  if (pal) dropZone(grid, pal);
  if (!pal) grid.append(h('div', { class: 'muted', style: 'grid-column:1/-1' }, t('Palet yok. "+" ile yeni palet oluşturun ya da Palet işlemleri → Varsayılanları geri yükle.')));
  else if (!pal.items.length) grid.append(h('div', { class: 'muted', style: 'grid-column:1/-1' }, t('Palet boş. Bloklar ya da Tasarım Merkezi paletinden buraya blok sürükleyin, "+ Seçimden"i kullanın ya da "Düzenle"yi işaretleyip öğe ekleyin.')));
  pal?.items.forEach((it, i) => {
    const b = bindingOf(it.id);
    const btn = h('button', {
      class: 'sym-btn pal-item', title: itemTitle(it), 'aria-label': it.label, 'data-id': it.id, 'data-name': it.kind === 'symbol' ? it.symbol : null,
      draggable: 'true', oncontextmenu: (e) => { e.preventDefault(); itemMenu(e.clientX, e.clientY, pal, it); },
      onkeydown: (e) => { if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) { e.preventDefault(); e.stopPropagation(); const r = btn.getBoundingClientRect(); itemMenu(r.left + 12, r.bottom - 6, pal, it, true); } },
      onclick: (e) => { if (e.target.closest('.pal-ctl')) return; if (editMode) itemDialog(pal, it, false); else runItem(it); },
    }, itemIcon(it), h('span', {}, it.label), b ? h('span', { class: 'pal-kbd' }, b.combo) : null);
    btn.addEventListener('dragstart', (e) => onDragStart(e, it)); btn.addEventListener('dragend', onDragEnd);
    if (editMode) btn.append(h('span', { class: 'pal-ctl' },
      h('span', { title: t('Sola taşı'), onclick: () => moveItem(pal, i, -1) }, '◀'),
      h('span', { title: t('Sağa taşı'), onclick: () => moveItem(pal, i, 1) }, '▶'),
      h('span', { title: t('Sil'), onclick: () => deleteItem(pal, it) }, '×')));
    grid.append(btn);
  });
  const more = h('details', { class: 'pal-more' }, h('summary', {}, t('Palet işlemleri')),
    h('div', { class: 'pal-tools' },
      h('button', { class: 'btn small', disabled: !pal, onclick: renamePalette }, t('Yeniden adlandır')),
      h('button', { class: 'btn small', disabled: !pal, onclick: duplicatePalette }, t('Çoğalt')),
      h('button', { class: 'btn small', disabled: !pal, title: t('Paletleri proje ya da disipline göre gruplar; seçim listesinde grup başlığı altında görünür'), onclick: setGroup }, t('Grup…')),
      h('button', { class: 'btn small danger', disabled: !pal, onclick: deletePalette }, t('Sil')),
      h('button', { class: 'btn small', disabled: !pal, onclick: () => exportJson(pal.id) }, t('Bu paleti dışa aktar')),
      h('button', { class: 'btn small', onclick: () => exportJson(null) }, t('Tümünü dışa aktar (JSON)')),
      h('button', { class: 'btn small', onclick: importJson }, t('İçe aktar (JSON)…')),
      h('button', { class: 'btn small', onclick: restoreDefaults }, t('Varsayılanları geri yükle'))));
  el.replaceChildren(head, tools, grid, more,
    h('p', { class: 'note' }, editMode
      ? t('Düzenleme: öğeye tıklayın (ad, içerik, kısayol); ◀ ▶ sıralar, × siler. Blok öğesi tanımı JSON olarak palette saklanır; başka çizimlerde de eklenebilir.')
      : t('Tıklayın: komutu / sembolü / bloğu başlatır ya da katman-renk ön ayarını uygular. Sembol ve blokları tuvale sürükleyip bırakabilirsiniz (nesne yakalama etkin). Makrolarda Esc kalan adımları iptal eder.')));
}

/** Öğeleri palete ekler (sınır ve kota denetimli) → eklenen sayı */
function addItems(pal, items, before = null) {
  const ok = items.filter(Boolean).slice(0, P.LIMITS.items - pal.items.length), was = pal.items;
  if (!ok.length) return 0;
  const i = before == null ? -1 : was.findIndex((x) => x.id === before), at = i < 0 ? was.length : i;
  pal.items = [...was.slice(0, at), ...ok, ...was.slice(at)];
  if (storage() && !persist()) { pal.items = was; return 0; } // kota: kaydedilemeyen öğe paletteymiş gibi görünmesin
  rerender();
  H().toast(tn('{n} araç "{name}" paletine eklendi', ok.length, { name: pal.name }));
  return ok.length;
}
/** Bloğu etkin araç paletine ekler (Bloklar / Tasarım Merkezi sağ tık ve sürükleme) */
export function blockTool(doc, name) {
  try { return P.sanitizeItem({ kind: 'block', label: name, block: P.serializeBlock(doc, name), scale: 1, rotation: 0, layer: '' }, (w) => H().toast(w, true)); } catch (err) { H().toast(t('Blok palete alınamadı: {message}', { message: err.message }), true); return null; }
}
export function addBlockTools(doc, names) { const pal = activePalette(); return pal ? addItems(pal, names.map((n) => blockTool(doc, n))) : 0; }
function addFromSelection(pal) {
  const ed = H().editor, seen = new Set(), items = [];
  for (const id of ed.sel) {
    if (items.length >= 50) break;
    let it = null;
    try { it = P.toolFromEntity(ed.doc, ed.doc.items.get(id)?.e, { ucsAngle: ed.ucs?.a || 0 }); } catch (err) { H().toast(err.message, true); }
    const key = it && JSON.stringify([it.kind, it.label, it.macro, it.pattern, it.scale, it.angle, it.rotation, it.layer, it.color]);
    if (it && !seen.has(key)) { seen.add(key); items.push(it); }
  }
  if (!items.length) { H().toast(ed.sel.size ? t('Seçimdeki nesnelerden araç oluşturulamıyor') : t('Önce nesne seçin'), true); return; }
  addItems(pal, items);
}
/** Izgara: başka paletten bırakılan blok araç olur; paletin kendi öğesi yeni yerine taşınır */
function dropZone(grid, pal) {
  const mine = () => drag && pal.items.some((x) => x.id === drag.item.id);
  const clear = () => { grid.classList.remove('pal-drop'); for (const b of grid.querySelectorAll('.pal-before')) b.classList.remove('pal-before'); };
  grid.addEventListener('dragover', (e) => {
    if (!isPalDrag(e) || !(mine() || drag.item.tools)) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; clear();
    grid.classList.add('pal-drop'); e.target.closest?.('.pal-item')?.classList.add('pal-before');
  });
  grid.addEventListener('dragleave', (e) => { if (!grid.contains(e.relatedTarget)) clear(); });
  grid.addEventListener('drop', (e) => {
    if (!isPalDrag(e) || !(mine() || drag.item.tools)) return;
    e.preventDefault(); e.stopPropagation(); clear();
    const before = e.target.closest?.('.pal-item')?.dataset.id ?? null;
    if (mine()) { pal.items = P.reorderItem(pal.items, drag.item.id, before); persist(); rerender(); } else addItems(pal, drag.item.tools(), before);
  });
}
function itemMenu(x, y, pal, it, focus = false) {
  const others = S().store.palettes.filter((p) => p !== pal && p.items.length < P.LIMITS.items);
  showMenu(x, y, [
    { label: t('Çalıştır'), run: () => runItem(it) }, '-',
    { label: t('Özellikler…'), run: () => itemDialog(pal, it, false) },
    { label: t('Kopyasını oluştur'), disabled: pal.items.length >= P.LIMITS.items, run: () => addItems(pal, [{ ...structuredClone(it), id: P.newId('i') }], pal.items[pal.items.indexOf(it) + 1]?.id ?? null) },
    { label: t('Başka palete taşı'), disabled: !others.length, items: others.map((p) => ({ label: p.name, run: () => { pal.items = pal.items.filter((z) => z !== it); p.items.push(it); persist(); rerender(); } })) },
    '-', { label: t('Sil…'), run: () => deleteItem(pal, it) },
  ], { title: it.label, focus });
}
async function setGroup() {
  const pal = activePalette(); if (!pal) return;
  const { h, openDlg } = H(), names = [...new Set(S().store.palettes.map((p) => p.group).filter(Boolean))];
  const v = await openDlg((f, resolve, close) => {
    const inp = h('input', { value: pal.group || '', autofocus: true, maxLength: P.LIMITS.name, list: 'pal-groups', placeholder: t('boş: grupsuz') });
    put(f, h('h2', {}, t('Palet grubu: {name}', { name: pal.name })), inp, h('datalist', { id: 'pal-groups' }, ...names.map((n) => h('option', { value: n }))),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'submit', onclick: (e) => { e.preventDefault(); resolve(inp.value.trim()); close(); } }, t('Tamam'))));
  });
  if (v == null) return;
  if (v) pal.group = v; else delete pal.group;
  persist(); rerender();
}

function moveItem(pal, i, d) { pal.items = P.moveInArray(pal.items, i, d); persist(); rerender(); }
async function deleteItem(pal, it) {
  const b = bindingOf(it.id);
  if (!(await H().confirm(t('Öğeyi sil'), t('"{label}" paletten silinsin mi?{v}', { label: it.label, v: b ? '\n' + t('{combo} kısayolu da kaldırılacak.', { combo: b.combo }) : '' }), t('Sil')))) return;
  pal.items = pal.items.filter((x) => x !== it);
  if (b) S().shortcuts = S().shortcuts.filter((x) => x !== b);
  previewCache.delete(it.id);
  persist(); rerender();
}

// ---------------------------------------------------------------- palet işlemleri
async function askText(title, value, hint = '') {
  const { h, openDlg } = H();
  return openDlg((f, resolve, close) => {
    const inp = h('input', { value: value || '', autofocus: true, maxLength: P.LIMITS.name });
    const ok = () => { const v = inp.value.trim(); if (!v) return; resolve(v); close(); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    put(f, h('h2', {}, title), inp, hint ? h('p', { class: 'muted' }, hint) : null,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Tamam'))));
  });
}
async function newPalette() {
  const st = S().store;
  if (st.palettes.length >= P.LIMITS.palettes) { H().toast(t('En çok {palettes} palet', { palettes: P.LIMITS.palettes }), true); return; }
  const name = await askText(t('Yeni palet'), P.uniqueName(t('Palet'), st.palettes.map((p) => p.name)));
  if (!name) return;
  const p = { id: P.newId('p'), name: P.uniqueName(name, st.palettes.map((x) => x.name)), items: [] };
  st.palettes.push(p); st.active = p.id; editMode = true;
  persist(); rerender();
}
async function renamePalette() {
  const pal = activePalette(); if (!pal) return;
  const name = await askText(t('Paleti yeniden adlandır'), pal.name);
  if (!name || name === pal.name) return;
  pal.name = P.uniqueName(name, S().store.palettes.filter((p) => p !== pal).map((p) => p.name));
  persist(); rerender();
}
function duplicatePalette() {
  const st = S().store, pal = activePalette(); if (!pal) return;
  if (st.palettes.length >= P.LIMITS.palettes) { H().toast(t('En çok {palettes} palet', { palettes: P.LIMITS.palettes }), true); return; }
  const merged = P.mergePalettes(st, [{ ...structuredClone(pal), name: pal.name + ' kopya' }], 'merge');
  st.palettes = merged.palettes; st.active = merged.palettes.at(-1).id;
  persist(); rerender();
}
async function deletePalette() {
  const st = S().store, pal = activePalette(); if (!pal) return;
  if (!(await H().confirm(t('Paleti sil'), t('"{name}" paleti ve {n} öğesi silinsin mi? (Öğelere bağlı kısayollar da kaldırılır.)', { name: pal.name, n: pal.items.length }), t('Sil')))) return;
  const ids = new Set(pal.items.map((x) => x.id));
  st.palettes = st.palettes.filter((p) => p !== pal); st.active = st.palettes[0]?.id ?? null;
  S().shortcuts = S().shortcuts.filter((b) => !b.itemId || !ids.has(b.itemId));
  persist(); rerender();
}
async function restoreDefaults() {
  if (!(await H().confirm(t('Varsayılan paletler'), t('"Elektrik" ve "Sık komutlar" paletleri ilk hâline döndürülsün mü? Diğer paletleriniz korunur.'), t('Geri yükle')))) return;
  const st = S().store;
  for (const d of P.defaultPalettes()) {
    const i = st.palettes.findIndex((p) => p.id === d.id);
    if (i >= 0) st.palettes[i] = d; else st.palettes.unshift(d);
  }
  st.active = 'pal_elektrik';
  persist(); rerender();
}
function exportJson(onlyId) {
  const st = S(), pal = onlyId ? st.store.palettes.find((p) => p.id === onlyId) : null;
  const txt = P.exportPalettes(st.store, st.shortcuts, { onlyId });
  const name = pal ? `palet-${pal.name.replace(/[^\p{L}\p{N}_-]+/gu, '_')}.json` : 'voltcad-paletler.json';
  H().saveBlob(name, txt, 'application/json', [{ name: t('VoltCAD palet (JSON)'), extensions: ['json'] }]);
}
function importJson() {
  const { h } = H();
  const inp = h('input', { type: 'file', accept: '.json,application/json' });
  inp.onchange = async () => {
    const f = inp.files?.[0]; if (!f) return;
    if (f.size > 20 * 1024 * 1024) { H().toast(t('Dosya çok büyük (> 20 MB)'), true); return; }
    let parsed;
    try { parsed = P.parsePaletteFile(await f.text()); } catch (err) { H().toast(t('İçe aktarılamadı: {message}', { message: err.message }), true); return; }
    importDialog(f.name, parsed);
  };
  inp.click();
}
function importDialog(fname, parsed) {
  const { h, openDlg } = H();
  const st = S();
  openDlg((f, resolve, close) => {
    const apply = (mode) => {
      const warns = [...parsed.warnings];
      const before = st.store.palettes.length;
      const next = P.mergePalettes(st.store, parsed.palettes, mode);
      st.store.palettes = next.palettes;
      st.store.active = mode === 'replace' ? next.active : next.palettes[before]?.id ?? next.active;
      // çakışma nedeniyle yeniden kimliklenen öğelere bağlı kısayollar yeni kimliğe taşınır; hedefi olmayanlar atılır
      const inc = parsed.shortcuts.map((b) => (b.itemId && next.idMap[b.itemId] ? { ...b, itemId: next.idMap[b.itemId] } : b));
      st.shortcuts = P.mergeShortcuts(mode === 'replace' ? [] : st.shortcuts, inc, 'merge', (w) => warns.push(w)).filter((b) => !b.itemId || findItem(b.itemId));
      previewCache.clear();
      persist(); close(); rerender();
      H().toast(t('{n} palet, {n2} kısayol içe aktarıldı{v}', { n: parsed.palettes.length, n2: parsed.shortcuts.length, v: warns.length ? tn(' · {n} uyarı: {v}', warns.length, { v: warns.slice(0, 2).join(' · ') }) : '' }), warns.length > 0);
    };
    put(f, h('h2', {}, t('Paletleri içe aktar')),
      h('p', {}, t('{fname}: {n} palet ({v}), {n2} kısayol.', { fname, n: parsed.palettes.length, v: parsed.palettes.map((p) => `${p.name}: ${p.items.length}`).join(', ') || '—', n2: parsed.shortcuts.length })),
      parsed.warnings.length ? h('div', { class: 'pal-msg bad pal-scroll' }, parsed.warnings.join('\n')) : null,
      h('p', { class: 'muted' }, t('Ekle: mevcut paletler korunur, aynı adlılar "(2)" ekiyle eklenir; çakışan kısayollar atlanır. Değiştir: tüm paletler ve kısayollar dosyadakilerle değiştirilir.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn danger', type: 'button', disabled: !parsed.palettes.length, onclick: () => apply('replace') }, t('Değiştir')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, disabled: !parsed.palettes.length && !parsed.shortcuts.length, onclick: () => apply('merge') }, t('Ekle'))));
  });
}

// ---------------------------------------------------------------- blok öğesi
function addBlockItem(pal) {
  const host = H(), ed = host.editor, doc = ed.doc;
  const selIns = [...ed.sel].map((id) => doc.items.get(id)?.e).find((e) => e?.type === 'INSERT' && doc.blocks.has(e.name) && !e.name.startsWith('*'));
  if (selIns) { makeBlockItem(pal, selIns.name, selIns); return; }
  const names = [...doc.blocks.keys()].filter((n) => !n.startsWith('*') && !doc.blocks.get(n)?._derived).sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
  if (!names.length) { host.toast(t('Çizimde blok tanımı yok. Önce B (BLOCK) komutuyla blok oluşturun.'), true); return; }
  const { h, openDlg } = host;
  openDlg((f, resolve, close) => {
    const filter = h('input', { placeholder: t('Blok ara…'), autofocus: true });
    const list = h('div', { class: 'find-results pal-scroll' });
    const fill = () => {
      const q = filter.value.toLocaleLowerCase('tr');
      list.replaceChildren(...names.filter((n) => !q || n.toLocaleLowerCase('tr').includes(q)).slice(0, 300).map((n) => h('button', { type: 'button', onclick: () => { close(); makeBlockItem(pal, n, null); } }, n, h('small', {}, t('{v} nesne', { v: doc.blocks.get(n).entities?.length || 0 })))));
    };
    filter.addEventListener('input', fill); fill();
    put(f, h('h2', {}, t('Paletten eklenecek blok')), h('p', { class: 'muted' }, t('İpucu: çizimde bir blok eklemesi seçiliyken "+ Blok" doğrudan onu alır.')), filter, list,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal'))));
  });
}
function makeBlockItem(pal, name, ins) {
  const host = H();
  let block;
  try { block = P.serializeBlock(host.editor.doc, name); } catch (err) { host.toast(t('Blok palete alınamadı: {message}', { message: err.message }), true); return; }
  if (block.missing?.length) host.toast(t('Uyarı: iç blok tanımı bulunamadı: {v}', { v: block.missing.slice(0, 5).join(', ') }), true);
  const sc = ins ? Math.abs(ins.xScale ?? 1) || 1 : 1;
  const ua = host.editor.ucs?.a || 0; // öğe açısı UCS'ye göre saklanır (yerleştirmede geçerli UCS açısı eklenir)
  itemDialog(pal, { kind: 'block', label: name, block, scale: sc, rotation: ins ? +((((ins.rotation || 0) - ua) * 180 / Math.PI) % 360).toFixed(4) : 0, layer: '' }, true);
}

// ---------------------------------------------------------------- öğe düzenleyici
function comboField(initial, selfIndex, onChange) {
  const { h } = H();
  let value = initial || '';
  const inp = h('input', { class: 'pal-capture', readOnly: true, value, placeholder: t('tıklayıp tuşlara basın (ör. Ctrl+Shift+X)') });
  const msg = h('div', { class: 'pal-msg' });
  const set = (v, m = '', bad = false) => { value = v; inp.value = v; msg.textContent = m; msg.className = 'pal-msg' + (bad ? ' bad' : m ? ' ok' : ''); onChange?.(v); };
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !isMod(e) && !e.altKey) return; // odak geçişi
    if (e.key === 'Escape' && !isMod(e) && !e.altKey && !e.shiftKey) return; // diyaloğu kapatır
    e.preventDefault(); e.stopPropagation();
    if ((e.key === 'Backspace' || e.key === 'Delete') && !isMod(e) && !e.altKey && !e.shiftKey) { set('', 'kısayol kaldırıldı'); return; }
    const c = P.comboFromEvent(e);
    if (!c) return;
    if (e.getModifierState?.('AltGraph')) { set(value, 'AltGr birleşimleri kullanılamaz', true); return; }
    const rs = P.reservedFor(e);
    if (rs) { set(value, `${c}: ${rs.reason}${rs.combo !== c ? ` (bu klavye yerleşiminde ${rs.combo})` : ''}`, true); return; }
    const v = P.validateCombo(c, S().shortcuts, selfIndex);
    if (!v.ok) { set(value, `${v.combo || c}: ${v.reason}`, true); return; }
    set(v.combo, 'uygun');
  });
  const clear = h('button', { class: 'btn small', type: 'button', onclick: () => set('', '') }, t('Temizle'));
  return { el: h('div', {}, h('div', { class: 'row' }, inp, h('span', { style: 'flex:0 0 auto' }, clear)), msg), get: () => value };
}

/** Komut ve tarama araçlarının isteğe bağlı katman / renk alanları (boş: geçerli) */
function propFields(d, doc) {
  const { h } = H();
  const layer = h('input', { value: d.layer || '', list: 'pal-own-layers', placeholder: t('boş: geçerli katman') });
  const cur = d.color == null ? '' : String(d.color);
  const color = h('select', {}, h('option', { value: '' }, t('geçerli renk')), ...COLOR_OPTS.map(([v, l]) => h('option', { value: String(v) }, l)), cur && !COLOR_OPTS.some(([v]) => String(v) === cur) ? h('option', { value: cur }, `ACI ${cur}`) : null);
  color.value = cur;
  return { layer, color, list: h('datalist', { id: 'pal-own-layers' }, ...[...doc.layers.keys()].map((n) => h('option', { value: n }))), get: () => ({ layer: layer.value.trim(), color: color.value === '' ? null : +color.value }) };
}

function itemDialog(pal, item, isNew) {
  const host = H(), { h, openDlg } = host;
  const doc = host.editor.doc;
  const d = structuredClone(item);
  const binding = !isNew ? bindingOf(item.id) : null;
  const bIndex = binding ? S().shortcuts.indexOf(binding) : -1;
  openDlg((f, resolve, close) => {
    const kv = h('div', { class: 'pal-kv' });
    const row = (label, el) => kv.append(h('label', {}, label), el);
    const label = h('input', { value: d.label || '', maxLength: P.LIMITS.label, placeholder: t('boş: otomatik') });
    row(t('Etiket'), label);
    const status = h('div', { class: 'pal-msg' });
    let collect = () => ({});
    if (d.kind === 'macro') {
      const ta = h('textarea', { class: 'pal-mono', rows: 7, spellcheck: false, autofocus: true, placeholder: 'PL\n-LAYER S E-LINYE\n(command "ZOOM" "E")\n^C^C_CIRCLE;\\;50;' });
      ta.value = d.macro || '';
      const upd = () => {
        const r = P.describeMacro(ta.value);
        status.className = 'pal-msg' + (r.errors.length ? ' bad' : r.steps.length ? ' ok' : '');
        status.textContent = r.errors.length ? r.errors.join('\n') : r.steps.length ? r.steps.map((s, i) => `${i + 1}. ${s}`).join('\n') : t('Makro boş');
      };
      ta.addEventListener('input', upd); upd();
      put(f, h('h2', {}, isNew ? t('Yeni komut / makro') : t('Komut / makro')), kv, ta, status,
        h('details', { class: 'pal-more' }, h('summary', {}, t('Makro söz dizimi')), h('div', { class: 'pal-msg' }, [
          t('Satırlar yukarıdan aşağı çalışır:'),
          t('• TEK SÖZCÜK (L, PL, DLI, PANO, symbol:VC_SPOT): komutu başlatır; sonraki satır başka bir adımsa komut bitene (Enter) kadar beklenir.'),
          t('• Sayı / koordinat tek başına (0,0 · @100<90 · 250): etkin komuta girdi olarak gönderilir.'),
          t('• KOMUT arg arg … (.scr betiği): boşluk = Enter, iki boşluk = boş Enter, \\ = kullanıcıdan nokta/değer iste, "çift tırnak" = boşluklu metin.'),
          t('• (lisp ifadesi): AutoLISP; birden çok satıra yayılabilir.'),
          '• ^C^C_KOMUT;arg;; : AutoCAD CUI makrosu (; = Enter, \\ = duraklama).',
          t('• ; ile başlayan satır açıklamadır. Esc makronun kalanını iptal eder.'),
        ].join('\n'))));
      const own = propFields(d, doc);
      row(t('Katman'), own.layer); row(t('Renk'), own.color); put(f, own.list);
      collect = () => ({ macro: ta.value, ...own.get() });
    } else if (d.kind === 'hatch') {
      const pat = h('input', { value: d.pattern || 'ANSI31', list: 'pal-patterns', autofocus: true });
      const pl = h('datalist', { id: 'pal-patterns' }, ...[...new Set(['SOLID', ...LIBRARY_PATTERNS.keys(), ...userPatterns.keys()])].map((n) => h('option', { value: n })));
      const scale = h('input', { type: 'number', step: 'any', min: '0', value: String(d.scale ?? 1) }), angle = h('input', { type: 'number', step: 'any', value: String(d.angle ?? 0) });
      const prev = h('span', {}), own = propFields(d, doc);
      const upd = () => { const n = pat.value.trim().toUpperCase(), ok = n === 'SOLID' || !!patternOf(n); prev.replaceChildren(itemIcon({ kind: 'hatch', pattern: n })); status.className = 'pal-msg' + (ok ? '' : ' bad'); status.textContent = ok ? '' : t('Desen bulunamadı: {name}', { name: n }); };
      pat.addEventListener('input', upd); upd();
      row(t('Desen'), pat); row(t('Önizleme'), prev); row(t('Ölçek'), scale); row(t('Açı (°)'), angle); row(t('Katman'), own.layer); row(t('Renk'), own.color);
      put(f, h('h2', {}, isNew ? t('Yeni tarama aracı') : t('Tarama aracı')), kv, pl, own.list, status);
      collect = () => ({ pattern: pat.value.trim(), scale: +scale.value || 1, angle: +angle.value || 0, ...own.get() });
    } else if (d.kind === 'symbol') {
      const prev = h('span', {});
      const s = h('select', {});
      let cat = null, grp = null;
      for (const x of SYMBOLS) { if (x.cat !== cat) { cat = x.cat; grp = h('optgroup', { label: CAT_NAMES[cat] || cat }); s.append(grp); } grp.append(h('option', { value: x.name, selected: x.name === d.symbol }, `${x.label} (${x.name})`)); }
      const dg = h('optgroup', { label: t('Dinamik semboller') }); for (const x of DYNAMIC_SYMBOLS) dg.append(h('option', { value: x.name, selected: x.name === d.symbol }, `${x.label} (${x.name})`)); s.append(dg);
      const upd = () => { const it = { kind: 'symbol', symbol: s.value }; prev.replaceChildren(itemIcon(it)); const sym = SYMBOLS.find((x) => x.name === s.value) || DYNAMIC_SYMBOLS.find((x) => x.name === s.value); status.textContent = t('Katman: {v}', { v: host.app.symbolAutoLayer !== false && SYMBOL_LAYERS[sym?.cat] ? t('{layer} (Sembol sekmesindeki "Oto. katman" ayarı)', { layer: SYMBOL_LAYERS[sym.cat] }) : t('geçerli katman') }); };
      s.addEventListener('change', () => { if (!label.value.trim() || label.value === P.symbolLabel(d.symbol)) label.value = P.symbolLabel(s.value); d.symbol = s.value; upd(); });
      row(t('Sembol'), s); row(t('Önizleme'), prev); upd();
      put(f, h('h2', {}, isNew ? t('Yeni sembol öğesi') : t('Sembol öğesi')), kv, status);
      collect = () => ({ symbol: s.value });
    } else if (d.kind === 'block') {
      const b = d.block;
      const scale = h('input', { type: 'number', step: 'any', min: '0', value: String(d.scale ?? 1) });
      const rot = h('input', { type: 'number', step: 'any', value: String(d.rotation ?? 0) });
      const layer = h('input', { value: d.layer || '', placeholder: t('boş: geçerli katman'), list: 'pal-layers' });
      const dl = h('datalist', { id: 'pal-layers' }, ...[...doc.layers.keys()].map((n) => h('option', { value: n })));
      const size = JSON.stringify(b).length;
      row(t('Blok'), h('span', { class: 'pal-mono' }, b.name));
      row(t('İçerik'), h('span', {}, tn('{n} nesne · {n2} iç blok · {n3} katman · {v} KB · birim: {v2}', b.entities.length, { n2: b.deps.length, n3: b.layers.length, v: (size / 1024).toFixed(1), v2: P.UNIT_NAMES[b.units] ?? b.units })));
      row(t('Önizleme'), h('span', { html: P.blockPreviewSvg(b, 64), style: 'color:#9fd0ff' }));
      row(t('Ölçek'), scale); row(t('Açı (° · UCS)'), rot); row(t('Katman'), layer);
      const refresh = !isNew && doc.blocks.has(b.name) ? h('button', { class: 'btn small', type: 'button', onclick: () => {
        try { d.block = P.serializeBlock(doc, b.name); status.className = 'pal-msg ok'; status.textContent = t('Tanım bu çizimdeki "{name}" bloğundan güncellenecek ({n} nesne). Kaydet ile onaylayın.', { name: b.name, n: d.block.entities.length }); } catch (err) { status.className = 'pal-msg bad'; status.textContent = err.message; }
      } }, t('Tanımı bu çizimden güncelle')) : null;
      put(f, h('h2', {}, isNew ? t('Yeni blok öğesi') : t('Blok öğesi')), kv, dl, refresh, status,
        h('p', { class: 'note' }, t('Blok tanımı (iç bloklar ve katman renkleriyle) palette JSON olarak saklanır. Eklenen çizimde aynı adlı blok varsa çizimdeki tanım kullanılır. Kaynak ve hedef çizim birimleri (INSUNITS) farklıysa ölçek birim oranıyla çarpılır. Açı geçerli UCS’nin X eksenine göredir (AutoCAD INSERT gibi). Yerleştirirken A90 = açı, Ö2 = ölçek.')));
      collect = () => ({ block: d.block, scale: +scale.value || 1, rotation: +rot.value || 0, layer: layer.value.trim() });
    } else {
      const layer = h('input', { value: d.layer || '', list: 'pal-layers', autofocus: true });
      const dl = h('datalist', { id: 'pal-layers' }, ...[...doc.layers.keys()].map((n) => h('option', { value: n })));
      const color = h('select', {}, ...COLOR_OPTS.map(([v, l]) => h('option', { value: String(v), selected: v === d.color }, l)));
      if (!COLOR_OPTS.some(([v]) => v === d.color)) color.append(h('option', { value: String(d.color), selected: true }, `ACI ${d.color}`));
      const lc = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(d.layerColor) ? d.layerColor : '#ffffff' });
      const fromLayer = () => { const L = doc.layers.get(layer.value.trim()); if (L && /^#[0-9a-f]{6}$/i.test(L.color)) lc.value = L.color.toLowerCase(); };
      layer.addEventListener('change', fromLayer);
      row(t('Katman'), layer); row(t('Yeni nesne rengi'), color); row(t('Katman rengi'), h('div', { class: 'row' }, lc, h('span', { class: 'muted', style: 'font-size:11px' }, t('katman yoksa bu renkle oluşturulur'))));
      put(f, h('h2', {}, isNew ? t('Yeni katman / renk ön ayarı') : t('Katman / renk ön ayarı')), kv, dl,
        h('button', { class: 'btn small', type: 'button', onclick: () => { const cur = String(curAci(host.editor)); layer.value = host.editor.currentLayer; if (![...color.options].some((o) => o.value === cur)) color.append(h('option', { value: cur }, `ACI ${cur}`)); color.value = cur; fromLayer(); } }, t('Geçerli katman / rengi al')), status);
      collect = () => ({ layer: layer.value.trim(), color: +color.value, layerColor: lc.value });
    }
    const cf = comboField(binding?.combo || '', bIndex);
    put(f, h('div', { class: 'section-title' }, t('Klavye kısayolu (isteğe bağlı)')), cf.el);
    const save = () => {
      const warns = [];
      const cand = P.sanitizeItem({ ...d, ...collect(), label: label.value, id: isNew ? P.newId('i') : item.id }, (w) => warns.push(w));
      if (!cand) { status.className = 'pal-msg bad'; status.textContent = warns.join('\n') || t('Geçersiz öğe'); return null; }
      if (cand.kind === 'macro') { const pe = P.parseMacro(cand.macro).errors; if (pe.length) { status.className = 'pal-msg bad'; status.textContent = pe.map((x) => t('satır {line}: {msg}', { line: x.line, msg: x.msg })).join('\n'); return null; } }
      if (isNew && pal.items.length >= P.LIMITS.items) { H().toast(t('Palette en çok {items} öğe', { items: P.LIMITS.items }), true); return null; }
      const items0 = pal.items.slice(), sc0 = S().shortcuts.slice();
      if (isNew) pal.items.push(cand);
      else { const i = pal.items.indexOf(item); if (i >= 0) pal.items[i] = cand; }
      // kısayol
      const combo = cf.get();
      const sc = S().shortcuts;
      const old = sc.findIndex((x) => x.itemId === cand.id);
      if (old >= 0) sc.splice(old, 1);
      if (combo) { const v = P.validateCombo(combo, sc); if (v.ok) sc.push({ combo: v.combo, label: cand.label, itemId: cand.id }); else H().toast(t('Kısayol atanamadı: {reason}', { reason: v.reason }), true); }
      if (!persist() && storage()) { // kota vb.: değişikliği geri al, diyalog açık kalsın
        pal.items = items0; S().shortcuts = sc0;
        status.className = 'pal-msg bad'; status.textContent = t('Kaydedilemedi (tarayıcı depolama alanı dolu olabilir). Büyük blok öğelerini silip yeniden deneyin.');
        return null;
      }
      previewCache.delete(cand.id);
      resolve(cand); close(); rerender();
      return cand;
    };
    put(f, h('div', { class: 'actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
      h('button', { class: 'btn', type: 'button', onclick: () => { const c = save(); if (c) setTimeout(() => runItem(c), 0); } }, t('Kaydet ve çalıştır')),
      h('button', { class: 'btn primary', type: 'button', onclick: save }, t('Kaydet'))));
  });
}

// ---------------------------------------------------------------- kısayol diyaloğu
function shortcutDialog() {
  ensureInit();
  const host = H(), { h, openDlg } = host;
  const st = S();
  openDlg((f, resolve, close) => {
    let editing = -1;
    const table = h('table', { class: 'pal-sc' });
    const allItems = st.store.palettes.flatMap((p) => p.items.map((it) => ({ p, it })));
    const targetText = (b) => { if (b.itemId) { const x = findItem(b.itemId); return x ? t('Palet öğesi: {name} › {label}', { name: x.pal.name, label: x.item.label }) : t('Palet öğesi (bulunamadı)'); } return b.macro.split('\n').filter((l) => l.trim()).slice(0, 3).join(' ⏎ '); };
    const fillTable = () => {
      table.replaceChildren(...st.shortcuts.map((b, i) => h('tr', {},
        h('td', {}, b.combo), h('td', {}, b.label ? h('b', {}, b.label + ' — ') : null, targetText(b)),
        h('td', { style: 'white-space:nowrap' },
          h('button', { class: 'btn small', type: 'button', onclick: () => load(i) }, t('Düzenle')),
          h('button', { class: 'btn small danger', type: 'button', onclick: () => { st.shortcuts.splice(i, 1); persist(); if (editing === i) reset(); else if (editing > i) editing--; fillTable(); rerender(); } }, t('Sil'))))));
      if (!st.shortcuts.length) table.append(h('tr', {}, h('td', { colspan: '3', class: 'muted' }, t('Henüz özel kısayol yok.'))));
    };
    // ekleme / düzenleme formu
    let cf = comboField('', -1);
    const cfBox = h('div', {}, cf.el);
    const kind = h('select', {}, h('option', { value: 'macro' }, t('Komut / makro')), h('option', { value: 'item', disabled: !allItems.length }, t('Palet öğesi')));
    const macro = h('textarea', { class: 'pal-mono', rows: 3, spellcheck: false, placeholder: t('ör. PL  ya da  (command "ZOOM" "E")  ya da  symbol:VC_PRIZ_TOPRAKLI') });
    const itemSel = h('select', {}, ...st.store.palettes.map((p) => h('optgroup', { label: p.name }, ...p.items.map((it) => h('option', { value: it.id }, it.label)))));
    const lbl = h('input', { maxLength: P.LIMITS.label, placeholder: t('açıklama (isteğe bağlı)') });
    const msg = h('div', { class: 'pal-msg' });
    const addBtn = h('button', { class: 'btn primary small', type: 'button' }, t('Ekle'));
    const syncKind = () => { macro.classList.toggle('hidden', kind.value !== 'macro'); itemSel.classList.toggle('hidden', kind.value !== 'item'); };
    kind.addEventListener('change', syncKind);
    macro.addEventListener('input', () => { const r = P.describeMacro(macro.value); msg.className = 'pal-msg' + (r.errors.length ? ' bad' : ''); msg.textContent = r.errors.length ? r.errors.join('\n') : r.steps.join(' → '); });
    const reset = () => { editing = -1; cf = comboField('', -1); cfBox.replaceChildren(cf.el); macro.value = ''; lbl.value = ''; kind.value = 'macro'; msg.textContent = ''; addBtn.textContent = t('Ekle'); syncKind(); };
    const load = (i) => {
      const b = st.shortcuts[i]; editing = i;
      cf = comboField(b.combo, i); cfBox.replaceChildren(cf.el);
      kind.value = b.itemId ? 'item' : 'macro'; if (b.itemId) itemSel.value = b.itemId; macro.value = b.macro || ''; lbl.value = b.label || '';
      addBtn.textContent = t('Güncelle'); msg.textContent = ''; syncKind();
    };
    addBtn.addEventListener('click', () => {
      const combo = cf.get();
      if (!combo) { msg.className = 'pal-msg bad'; msg.textContent = 'Önce kısayol alanına tıklayıp tuşlara basın'; return; }
      const rec = { combo, label: lbl.value };
      if (kind.value === 'item') { if (!itemSel.value) return; rec.itemId = itemSel.value; } else {
        if (!macro.value.trim()) { msg.className = 'pal-msg bad'; msg.textContent = 'Komut boş'; return; }
        const pe = P.parseMacro(macro.value).errors; if (pe.length) { msg.className = 'pal-msg bad'; msg.textContent = pe.map((x) => `satır ${x.line}: ${x.msg}`).join('\n'); return; }
        rec.macro = macro.value;
      }
      const v = P.validateCombo(combo, st.shortcuts, editing);
      if (!v.ok) { msg.className = 'pal-msg bad'; msg.textContent = v.reason; return; }
      const clean = P.sanitizeShortcuts([{ ...rec, combo: v.combo }])[0];
      if (!clean) return;
      if (editing >= 0) st.shortcuts[editing] = clean; else { if (st.shortcuts.length >= P.LIMITS.shortcuts) { msg.className = 'pal-msg bad'; msg.textContent = `En çok ${P.LIMITS.shortcuts} kısayol`; return; } st.shortcuts.push(clean); }
      persist(); reset(); fillTable(); rerender();
    });
    const reserved = h('table', { class: 'pal-sc' }, ...Object.entries(P.RESERVED_SHORTCUTS).map(([k, v]) => h('tr', {}, h('td', {}, k), h('td', {}, v))));
    fillTable(); syncKind();
    put(f, h('h2', {}, t('Klavye kısayolları')),
      h('div', { class: 'pal-scroll' }, table),
      h('div', { class: 'section-title' }, t('Kısayol ekle / düzenle')),
      h('div', { class: 'pal-kv' }, h('label', {}, t('Tuşlar')), cfBox, h('label', {}, t('Hedef')), kind, h('label', {}, ''), h('div', {}, macro, itemSel), h('label', {}, t('Açıklama')), lbl),
      msg,
      h('div', { class: 'row', style: 'justify-content:flex-end' }, h('button', { class: 'btn small', type: 'button', style: 'flex:0 0 auto', onclick: reset }, t('Temizle')), h('span', { style: 'flex:0 0 auto' }, addBtn)),
      h('details', { class: 'pal-more' }, h('summary', {}, t('Değiştirilemeyen VoltCAD kısayolları')), h('div', { class: 'pal-scroll' }, reserved)),
      h('p', { class: 'note' }, t('Kısayollar Ctrl veya Alt içermeli ya da işlev tuşu (F2, F4, F9…) olmalıdır. VoltCAD\'in kendi kısayolları, tarayıcı/sistem kısayolları (Ctrl+W, Ctrl+T, F5…) ve AltGr ile çakışan Ctrl+Alt birleşimleri atanamaz. Metin alanında yazarken kısayollar çalışmaz; komut satırında yalnız Ctrl/Alt/F birleşimleri çalışır.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
}

// ---------------------------------------------------------------- kayıtlar
registerTab({ key: 'palettes', label: t('Palet'), render: renderTab });
registerCommand(['TOOLPALETTES', 'PALET', 'PALETLER'], 'palettes');
registerAction('palettes', () => showTab());
registerCommand(['KISAYOL', 'KISAYOLLAR', 'CUI'], 'shortcuts');
registerAction('shortcuts', () => shortcutDialog());
registerMenuItem({ label: t('Araç paletleri'), kbd: 'PALET', run: () => showTab() });
registerMenuItem({ label: t('Klavye kısayolları…'), kbd: 'KISAYOL', run: () => shortcutDialog() });

// ---- d2x/actrec ----
/** Dışarıdan makro öğesi ekler (ör. ACTRECORD kaydı); palet yoksa oluşturulur. Dönüş: {item, palette} ya da null */
export function addMacroItem({ label, macro }, paletteName = 'Makrolar') {
  const st = S();
  const it = P.sanitizeItem({ kind: 'macro', label, macro });
  if (!it) return null;
  let pal = st.store.palettes.find((p) => p.name === paletteName);
  if (!pal) {
    if (st.store.palettes.length >= P.LIMITS.palettes) return null;
    pal = { id: P.newId('p'), name: paletteName, items: [] };
    st.store.palettes.push(pal);
  }
  if (pal.items.length >= P.LIMITS.items) return null;
  pal.items.push(it);
  if (storage()) persist();
  rerender();
  return { item: it, palette: pal };
}
