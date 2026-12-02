// Araç paletleri ("Palet" sekmesi) ve klavye kısayolu özelleştirme.
// Saf mantık (doğrulama, makro ayrıştırma, blok JSON yükü, kısayol denetimi) src/palettes.js içindedir.
import { registerTab, registerCommand, registerAction, registerMenuItem, registerTool, registerLispInstaller, registry, getHost } from '../ext-api.js';
import { COMMANDS, previewEntity, fmt } from '../editor.js';
import { SYMBOLS, DYNAMIC_SYMBOLS, SYMBOL_LAYERS, symbolSvg } from '../symbols.js';
import { tess } from '../geometry.js';
import { ACI } from '../colors.js';
import { PAUSE } from '../lisp.js';
import * as P from '../palettes.js';

const DND_TYPE = 'application/x-voltcad-palette';
const CAT_NAMES = { priz: 'Prizler', anahtar: 'Anahtarlar', aydinlatma: 'Aydınlatma', pano: 'Pano / dağıtım', zayif: 'Zayıf akım', topraklama: 'Topraklama', tek_hat: 'Tek hat' };
CAT_NAMES.sema = 'Şema (IEC 60617)'; // d2y/devices: şema sembolleri grubu
CAT_NAMES.fv = 'FV tek hat (GES)'; // d2u/pvelec: FV tek hat sembolleri grubu
const COLOR_OPTS = [[256, 'ByLayer'], [0, 'ByBlock'], [1, '1 Kırmızı'], [2, '2 Sarı'], [3, '3 Yeşil'], [4, '4 Camgöbeği'], [5, '5 Mavi'], [6, '6 Eflatun'], [7, '7 Beyaz/Siyah'], [8, '8 Gri'], [9, '9 Açık gri']];

let state = null;          // { store, shortcuts }
let lisp = null, lispHost = null;
let inited = false, editMode = false, tabEl = null;
let macroRun = null;       // çalışan makro: { aborted, cmd }
let placing = null;        // palblock aracı için blok yerleştirme bilgisi
let drag = null;           // { item, started, dropped }
const previewCache = new Map();

const H = () => getHost();
function storage() { try { return window.localStorage; } catch { return null; } }
function S() {
  if (!state) {
    const r = P.loadAll(storage());
    state = { store: r.store, shortcuts: r.shortcuts };
    if (r.warnings.length) setTimeout(() => H()?.toast('Palet: ' + r.warnings.slice(0, 3).join(' · '), true), 0);
  }
  return state;
}
/** Depoya yazar; başarısızsa (ör. kota) uyarır ve false döner */
function persist() {
  const st = storage();
  if (!st) { H().toast('Tarayıcı depolaması kullanılamıyor; paletler bu oturumla sınırlı', true); return false; }
  const r = P.saveAll(st, state.store, state.shortcuts);
  if (!r.ok) H().toast('Paletler kaydedilemedi: ' + r.error, true);
  return r.ok;
}
const activePalette = () => { const s = S().store; return s.palettes.find((p) => p.id === s.active) || s.palettes[0] || null; };
const findItem = (id) => { for (const p of S().store.palettes) { const it = p.items.find((x) => x.id === id); if (it) return { pal: p, item: it }; } return null; };
const bindingOf = (itemId) => S().shortcuts.find((b) => b.itemId === itemId) || null;
const drawingOpen = () => { const em = document.getElementById('empty'); return !em || em.classList.contains('hidden'); };
function needDrawing() { if (drawingOpen()) return true; H().toast('Önce bir çizim açın ya da "Boş çizim" oluşturun', true); return false; }
function focusCanvas() { try { H().renderer.canvas.focus(); } catch { /* yok say */ } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Diyalog formuna ekleme (null / false öğeler atlanır; yerel append bunları "null" metni yapardı) */
const put = (f, ...els) => f.append(...els.filter((x) => x != null && x !== false));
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
  if (b.itemId) { const f = findItem(b.itemId); if (!f) { H().toast(`${b.combo}: bağlı palet öğesi bulunamadı`, true); return; } runItem(f.item); return; }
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
async function runMacro(text, label = 'Makro') {
  const host = H(), ed = host.editor;
  if (!needDrawing()) return false;
  const { steps, errors } = P.parseMacro(text);
  if (errors.length) { host.toast(`${label}: ${errors.map((x) => `satır ${x.line}: ${x.msg}`).join(' · ')}`, true); return false; }
  if (!steps.length) return false;
  if (host.app.inLayout && steps.some((s) => s.t === 'lisp' || s.t === 'script')) host.toast(`${label}: pafta sekmesindesiniz — betik / LISP satırlarının çizdiği nesneler model alanına eklenir (paftada Ctrl+Z bunları geri almaz)`, true);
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
        if (!lisp) throw new Error('LISP yorumlayıcısı hazır değil');
        lisp.steps = 0;
        await lisp.evalString(cur.src);
      } else if (cur.t === 'word') {
        if (editorKnows(cur.text)) { ed.run(cur.text); run.cmd = ed.pendingCommand || ed.lastCommand; }
        else await engine([cur.text]);
      } else await engine(cur.tokens.map((t) => (t && typeof t === 'object' && t.pause ? PAUSE : t)));
      host.renderer.request();
    }
    return true;
  } catch (err) {
    if (err === CANCEL || err?.lispCancel) host.toast(`${label}: iptal edildi`);
    else host.toast(`${label}${cur ? ` (satır ${cur.line})` : ''}: ${err.message}`, true);
    return false;
  } finally {
    if (macroRun === run) macroRun = null;
    if (ed.tool?.name === 'lispask' && run.aborted) ed.cancel(true);
    host.renderLayers(); host.renderer.request();
  }
}
async function engine(tokens) {
  if (!lispHost?.command) throw new Error('betik motoru hazır değil');
  await lispHost.command(tokens);
}

// ---------------------------------------------------------------- öğe çalıştırma
function runItem(it) {
  const host = H(), ed = host.editor;
  if (it.kind === 'macro') return runMacro(it.macro, it.label);
  if (!needDrawing()) return;
  if (it.kind === 'symbol') { host.app.activeSymbol = it.symbol; ed.run('symbol:' + it.symbol); focusCanvas(); return; }
  if (it.kind === 'block') { startBlock(it); focusCanvas(); return; }
  if (it.kind === 'preset') applyPreset(it);
}
function applyPreset(it) {
  const host = H(), ed = host.editor, doc = ed.doc;
  let made = false;
  if (!doc.layers.has(it.layer)) { doc.addLayer(it.layer, it.layerColor || '#ffffff'); (host.modelDoc || doc).dirty = true; made = true; }
  const L = doc.layers.get(it.layer);
  ed.currentLayer = it.layer; ed.currentColor = it.color;
  host.renderLayers(); ed.selectionChanged();
  const warn = L.off || L.frozen ? ` — uyarı: katman ${L.frozen ? 'dondurulmuş' : 'kapalı'}` : '';
  host.toast(`Geçerli katman: ${it.layer}${made ? ' (oluşturuldu)' : ''} · yeni nesne rengi: ${colorLabel(it.color)}${warn}`, !!warn);
}
function startBlock(it) {
  const host = H(), ed = host.editor;
  let r;
  try { r = P.installBlock(ed.doc, it.block); } catch (err) { host.toast('Blok tanımlanamadı: ' + err.message, true); return false; }
  if (r.added.length || r.layersAdded.length) (host.modelDoc || ed.doc).dirty = true; // paftada da tanımlar model belgesinde (ortak blok/katman tabloları)
  if (r.layersAdded.length) host.renderLayers();
  if (r.conflict) host.toast(`Çizimde farklı içerikli "${r.name}" bloğu var; çizimdeki tanım kullanılıyor`, true);
  const f = P.unitFactor(it.block.units, ed.doc.units);
  placing = { name: r.name, label: it.label, scale: it.scale * f, rotation: it.rotation, layer: it.layer,
    unitNote: f !== 1 ? ` · birim ${P.UNIT_NAMES[it.block.units]}→${P.UNIT_NAMES[ed.doc.units]} ×${fmt(f, 6)}`
      : P.unitUnconverted(it.block.units, ed.doc.units) ? ` · birim ${P.UNIT_NAMES[it.block.units] ?? it.block.units}→${P.UNIT_NAMES[ed.doc.units] ?? ed.doc.units} çevrilemedi, ölçek ×1` : '' };
  ed.run('palblock');
  return true;
}
registerTool('palblock', (ed) => {
  const spec = placing;
  if (!spec || !ed.doc.blocks.has(spec.name)) {
    setTimeout(() => ed.finishTool('Palet sekmesinden bir blok öğesi seçin'), 0);
    return { prompt: 'Palet bloğu seçilmedi', onPoint() {}, finish() { ed.finishTool(); } };
  }
  // açı geçerli UCS'nin X eksenine göre (AutoCAD INSERT gibi); WCS açısı = açı + UCS açısı
  let rot = (spec.rotation * Math.PI) / 180, sc = spec.scale;
  const prompt = () => `PALET BLOK: ${spec.label} — yerleştirme noktası [A=açı ${fmt((rot * 180) / Math.PI, 1)}°${ed.ucs ? ' (UCS)' : ''}, Ö=ölçek ${fmt(sc, 4)}]${spec.unitNote} (Esc: bitir)`;
  const t = {
    prompt: prompt(),
    ent(p) {
      const e = { type: 'INSERT', layer: spec.layer || ed.currentLayer, colorIndex: ed.currentColor, name: spec.name, insertionPoint: { x: p[0], y: p[1], z: 0 },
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
      const e = t.ent(p);
      if (!ed.doc.layers.has(e.layer)) { ed.doc.addLayer(e.layer); ed.app.onLayers?.(); }
      ed.doc.addEntities(`Palet: ${spec.label}`, [e]);
    },
    finish() { ed.finishTool(); },
    preview(ctx, r, c) { previewEntity(ctx, r, ed, t.ent(c)); },
  };
  return t;
});

// ---------------------------------------------------------------- sürükle-bırak (paletten tuvale)
const isPalDrag = (e) => !!drag && Array.from(e.dataTransfer?.types || []).includes(DND_TYPE);
function canvasXY(e) { const r = H().renderer.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
function startPlacement(item) {
  const host = H(), ed = host.editor;
  if (item.kind === 'symbol') { host.app.activeSymbol = item.symbol; ed.run('symbol:' + item.symbol); return !!ed.tool; }
  return startBlock(item) && !!ed.tool;
}
function onDragOver(e) {
  if (!isPalDrag(e)) return;
  e.preventDefault(); e.stopPropagation(); // dosya bırakma ipucu (canvasWrap) gösterilmesin
  e.dataTransfer.dropEffect = 'copy';
  if (!drawingOpen()) return;
  const ed = H().editor;
  if (!drag.started) { drag.started = startPlacement(drag.item); if (!drag.started) return; }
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
  if (!drag.started) drag.started = startPlacement(drag.item);
  if (!drag.started || !ed.tool?.onPoint) return;
  const [sx, sy] = canvasXY(e);
  ed.updateCursor(sx, sy);
  ed.tool.onPoint(ed.cursor);
  drag.dropped = true;
  ed.finishTool(`${drag.item.label} yerleştirildi`);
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
.pal-badge{min-height:34px;display:flex;align-items:center;justify-content:center;font:700 13px ui-monospace,Consolas,monospace;color:var(--accent2);max-width:100%;overflow:hidden;white-space:nowrap}
.pal-kbd{position:absolute;top:1px;right:3px;font-size:8.5px;color:var(--muted);font-family:ui-monospace,Consolas,monospace}
.pal-ctl{display:flex;gap:2px;justify-content:center;margin-top:2px}
.pal-ctl span{padding:0 4px;font-size:11px;line-height:16px;border-radius:4px;border:1px solid var(--line);background:var(--bg3);cursor:pointer}
.pal-ctl span:hover{border-color:var(--accent)}
.pal-swatch{width:30px;height:30px;border-radius:6px;border:1px solid var(--line);display:flex;align-items:flex-end;justify-content:flex-end;margin:2px 0}
.pal-swatch i{width:12px;height:12px;border-radius:50%;border:1px solid #0008;margin:2px}
.pal-kv{display:grid;grid-template-columns:110px 1fr;gap:6px 8px;align-items:center}.pal-kv>label{color:var(--muted);font-size:12px}
.pal-mono{font-family:ui-monospace,Consolas,monospace;font-size:12px}
.pal-msg{font-size:12px;color:var(--muted);white-space:pre-wrap}.pal-msg.bad{color:var(--danger)}.pal-msg.ok{color:var(--ok)}
.pal-sc{width:100%;border-collapse:collapse;font-size:12px}.pal-sc td{padding:3px 5px;border-bottom:1px solid var(--line);vertical-align:top}
.pal-sc td:first-child{white-space:nowrap;font-family:ui-monospace,Consolas,monospace;color:var(--accent2)}
.pal-scroll{max-height:200px;overflow:auto}
.pal-capture{font-family:ui-monospace,Consolas,monospace;cursor:pointer}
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
  else if (it.kind === 'symbol') extra = `\n${it.symbol} — tıkla: yerleştir · sürükle: tuvale bırak`;
  else if (it.kind === 'block') extra = `\nBlok ${it.block.name} (${it.block.entities.length} nesne${it.block.deps.length ? `, ${it.block.deps.length} iç blok` : ''}) — tıkla: yerleştir · sürükle: tuvale bırak`;
  else extra = `\nKatman ${it.layer} · renk ${colorLabel(it.color)}`;
  return `${it.label} [${kind}]${b ? ` — ${b.combo}` : ''}${extra}`;
}

function renderTab(el) {
  ensureInit(); injectStyle();
  tabEl = el;
  const host = H(), { h } = host;
  const st = S(), pal = activePalette();
  const sel = h('select', { title: 'Etkin palet', onchange: (e) => { st.store.active = e.target.value; persist(); rerender(); } },
    ...st.store.palettes.map((p) => h('option', { value: p.id, selected: p.id === pal?.id }, `${p.name} (${p.items.length})`)));
  const head = h('div', { class: 'pal-head' }, sel,
    h('button', { class: 'btn small', title: 'Yeni palet', onclick: newPalette }, '+'),
    h('button', { class: 'btn small', title: 'Klavye kısayolları (KISAYOL)', onclick: () => shortcutDialog() }, '⌨'));
  const editChk = h('input', { type: 'checkbox', checked: editMode, onchange: (e) => { editMode = e.target.checked; rerender(); } });
  const tools = h('div', { class: 'pal-tools' }, h('label', { class: 'chk', style: 'margin:0' }, editChk, 'Düzenle'));
  if (editMode && pal) tools.append(
    h('button', { class: 'btn small', title: 'Komut dizisi / LISP / betik makrosu', onclick: () => itemDialog(pal, { kind: 'macro', label: '', macro: '' }, true) }, '+ Komut'),
    h('button', { class: 'btn small', title: 'VoltCAD sembolü', onclick: () => itemDialog(pal, { kind: 'symbol', label: '', symbol: host.app.activeSymbol && P.isKnownSymbol(host.app.activeSymbol) ? host.app.activeSymbol : SYMBOLS[0].name }, true) }, '+ Sembol'),
    h('button', { class: 'btn small', title: 'Seçili blok eklemesinden ya da çizimdeki blok listesinden', onclick: () => addBlockItem(pal) }, '+ Blok'),
    h('button', { class: 'btn small', title: 'Geçerli katman / renk ön ayarı', onclick: () => itemDialog(pal, { kind: 'preset', label: '', layer: host.editor.currentLayer, color: host.editor.currentColor, layerColor: host.editor.doc.layers.get(host.editor.currentLayer)?.color }, true) }, '+ Katman/renk'));
  const grid = h('div', { class: 'sym-grid' });
  if (!pal) grid.append(h('div', { class: 'muted', style: 'grid-column:1/-1' }, 'Palet yok. "+" ile yeni palet oluşturun ya da Palet işlemleri → Varsayılanları geri yükle.'));
  else if (!pal.items.length) grid.append(h('div', { class: 'muted', style: 'grid-column:1/-1' }, 'Palet boş. "Düzenle"yi işaretleyip öğe ekleyin.'));
  pal?.items.forEach((it, i) => {
    const b = bindingOf(it.id);
    const canDrag = it.kind === 'symbol' || it.kind === 'block';
    const btn = h('button', {
      class: 'sym-btn pal-item', title: itemTitle(it), 'aria-label': it.label, 'data-id': it.id, 'data-name': it.kind === 'symbol' ? it.symbol : null,
      draggable: canDrag && !editMode ? 'true' : null,
      onclick: (e) => { if (e.target.closest('.pal-ctl')) return; if (editMode) itemDialog(pal, it, false); else runItem(it); },
    }, itemIcon(it), h('span', {}, it.label), b ? h('span', { class: 'pal-kbd' }, b.combo) : null);
    if (canDrag && !editMode) { btn.addEventListener('dragstart', (e) => onDragStart(e, it)); btn.addEventListener('dragend', onDragEnd); }
    if (editMode) btn.append(h('span', { class: 'pal-ctl' },
      h('span', { title: 'Sola taşı', onclick: () => moveItem(pal, i, -1) }, '◀'),
      h('span', { title: 'Sağa taşı', onclick: () => moveItem(pal, i, 1) }, '▶'),
      h('span', { title: 'Sil', onclick: () => deleteItem(pal, it) }, '×')));
    grid.append(btn);
  });
  const more = h('details', { class: 'pal-more' }, h('summary', {}, 'Palet işlemleri'),
    h('div', { class: 'pal-tools' },
      h('button', { class: 'btn small', disabled: !pal, onclick: renamePalette }, 'Yeniden adlandır'),
      h('button', { class: 'btn small', disabled: !pal, onclick: duplicatePalette }, 'Çoğalt'),
      h('button', { class: 'btn small danger', disabled: !pal, onclick: deletePalette }, 'Sil'),
      h('button', { class: 'btn small', disabled: !pal, onclick: () => exportJson(pal.id) }, 'Bu paleti dışa aktar'),
      h('button', { class: 'btn small', onclick: () => exportJson(null) }, 'Tümünü dışa aktar (JSON)'),
      h('button', { class: 'btn small', onclick: importJson }, 'İçe aktar (JSON)…'),
      h('button', { class: 'btn small', onclick: restoreDefaults }, 'Varsayılanları geri yükle')));
  el.replaceChildren(head, tools, grid, more,
    h('p', { class: 'note' }, editMode
      ? 'Düzenleme: öğeye tıklayın (ad, içerik, kısayol); ◀ ▶ sıralar, × siler. Blok öğesi tanımı JSON olarak palette saklanır; başka çizimlerde de eklenebilir.'
      : 'Tıklayın: komutu / sembolü / bloğu başlatır ya da katman-renk ön ayarını uygular. Sembol ve blokları tuvale sürükleyip bırakabilirsiniz (nesne yakalama etkin). Makrolarda Esc kalan adımları iptal eder.'));
}

function moveItem(pal, i, d) { pal.items = P.moveInArray(pal.items, i, d); persist(); rerender(); }
async function deleteItem(pal, it) {
  const b = bindingOf(it.id);
  if (!(await H().confirm('Öğeyi sil', `"${it.label}" paletten silinsin mi?${b ? `\n${b.combo} kısayolu da kaldırılacak.` : ''}`, 'Sil'))) return;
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
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), h('button', { class: 'btn primary', type: 'button', onclick: ok }, 'Tamam')));
  });
}
async function newPalette() {
  const st = S().store;
  if (st.palettes.length >= P.LIMITS.palettes) { H().toast(`En çok ${P.LIMITS.palettes} palet`, true); return; }
  const name = await askText('Yeni palet', P.uniqueName('Palet', st.palettes.map((p) => p.name)));
  if (!name) return;
  const p = { id: P.newId('p'), name: P.uniqueName(name, st.palettes.map((x) => x.name)), items: [] };
  st.palettes.push(p); st.active = p.id; editMode = true;
  persist(); rerender();
}
async function renamePalette() {
  const pal = activePalette(); if (!pal) return;
  const name = await askText('Paleti yeniden adlandır', pal.name);
  if (!name || name === pal.name) return;
  pal.name = P.uniqueName(name, S().store.palettes.filter((p) => p !== pal).map((p) => p.name));
  persist(); rerender();
}
function duplicatePalette() {
  const st = S().store, pal = activePalette(); if (!pal) return;
  if (st.palettes.length >= P.LIMITS.palettes) { H().toast(`En çok ${P.LIMITS.palettes} palet`, true); return; }
  const merged = P.mergePalettes(st, [{ ...structuredClone(pal), name: pal.name + ' kopya' }], 'merge');
  st.palettes = merged.palettes; st.active = merged.palettes.at(-1).id;
  persist(); rerender();
}
async function deletePalette() {
  const st = S().store, pal = activePalette(); if (!pal) return;
  if (!(await H().confirm('Paleti sil', `"${pal.name}" paleti ve ${pal.items.length} öğesi silinsin mi? (Öğelere bağlı kısayollar da kaldırılır.)`, 'Sil'))) return;
  const ids = new Set(pal.items.map((x) => x.id));
  st.palettes = st.palettes.filter((p) => p !== pal); st.active = st.palettes[0]?.id ?? null;
  S().shortcuts = S().shortcuts.filter((b) => !b.itemId || !ids.has(b.itemId));
  persist(); rerender();
}
async function restoreDefaults() {
  if (!(await H().confirm('Varsayılan paletler', '"Elektrik" ve "Sık komutlar" paletleri ilk hâline döndürülsün mü? Diğer paletleriniz korunur.', 'Geri yükle'))) return;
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
  H().saveBlob(name, txt, 'application/json', [{ name: 'VoltCAD palet (JSON)', extensions: ['json'] }]);
}
function importJson() {
  const { h } = H();
  const inp = h('input', { type: 'file', accept: '.json,application/json' });
  inp.onchange = async () => {
    const f = inp.files?.[0]; if (!f) return;
    if (f.size > 20 * 1024 * 1024) { H().toast('Dosya çok büyük (> 20 MB)', true); return; }
    let parsed;
    try { parsed = P.parsePaletteFile(await f.text()); } catch (err) { H().toast('İçe aktarılamadı: ' + err.message, true); return; }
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
      H().toast(`${parsed.palettes.length} palet, ${parsed.shortcuts.length} kısayol içe aktarıldı${warns.length ? ` · ${warns.length} uyarı: ${warns.slice(0, 2).join(' · ')}` : ''}`, warns.length > 0);
    };
    put(f, h('h2', {}, 'Paletleri içe aktar'),
      h('p', {}, `${fname}: ${parsed.palettes.length} palet (${parsed.palettes.map((p) => `${p.name}: ${p.items.length}`).join(', ') || '—'}), ${parsed.shortcuts.length} kısayol.`),
      parsed.warnings.length ? h('div', { class: 'pal-msg bad pal-scroll' }, parsed.warnings.join('\n')) : null,
      h('p', { class: 'muted' }, 'Ekle: mevcut paletler korunur, aynı adlılar "(2)" ekiyle eklenir; çakışan kısayollar atlanır. Değiştir: tüm paletler ve kısayollar dosyadakilerle değiştirilir.'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'),
        h('button', { class: 'btn danger', type: 'button', disabled: !parsed.palettes.length, onclick: () => apply('replace') }, 'Değiştir'),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, disabled: !parsed.palettes.length && !parsed.shortcuts.length, onclick: () => apply('merge') }, 'Ekle')));
  });
}

// ---------------------------------------------------------------- blok öğesi
function addBlockItem(pal) {
  const host = H(), ed = host.editor, doc = ed.doc;
  const selIns = [...ed.sel].map((id) => doc.items.get(id)?.e).find((e) => e?.type === 'INSERT' && doc.blocks.has(e.name) && !e.name.startsWith('*'));
  if (selIns) { makeBlockItem(pal, selIns.name, selIns); return; }
  const names = [...doc.blocks.keys()].filter((n) => !n.startsWith('*') && !doc.blocks.get(n)?._derived).sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
  if (!names.length) { host.toast('Çizimde blok tanımı yok. Önce B (BLOCK) komutuyla blok oluşturun.', true); return; }
  const { h, openDlg } = host;
  openDlg((f, resolve, close) => {
    const filter = h('input', { placeholder: 'Blok ara…', autofocus: true });
    const list = h('div', { class: 'find-results pal-scroll' });
    const fill = () => {
      const q = filter.value.toLocaleLowerCase('tr');
      list.replaceChildren(...names.filter((n) => !q || n.toLocaleLowerCase('tr').includes(q)).slice(0, 300).map((n) => h('button', { type: 'button', onclick: () => { close(); makeBlockItem(pal, n, null); } }, n, h('small', {}, `${doc.blocks.get(n).entities?.length || 0} nesne`))));
    };
    filter.addEventListener('input', fill); fill();
    put(f, h('h2', {}, 'Paletten eklenecek blok'), h('p', { class: 'muted' }, 'İpucu: çizimde bir blok eklemesi seçiliyken "+ Blok" doğrudan onu alır.'), filter, list,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal')));
  });
}
function makeBlockItem(pal, name, ins) {
  const host = H();
  let block;
  try { block = P.serializeBlock(host.editor.doc, name); } catch (err) { host.toast('Blok palete alınamadı: ' + err.message, true); return; }
  if (block.missing?.length) host.toast(`Uyarı: iç blok tanımı bulunamadı: ${block.missing.slice(0, 5).join(', ')}`, true);
  const sc = ins ? Math.abs(ins.xScale ?? 1) || 1 : 1;
  const ua = host.editor.ucs?.a || 0; // öğe açısı UCS'ye göre saklanır (yerleştirmede geçerli UCS açısı eklenir)
  itemDialog(pal, { kind: 'block', label: name, block, scale: sc, rotation: ins ? +((((ins.rotation || 0) - ua) * 180 / Math.PI) % 360).toFixed(4) : 0, layer: '' }, true);
}

// ---------------------------------------------------------------- öğe düzenleyici
function comboField(initial, selfIndex, onChange) {
  const { h } = H();
  let value = initial || '';
  const inp = h('input', { class: 'pal-capture', readOnly: true, value, placeholder: 'tıklayıp tuşlara basın (ör. Ctrl+Shift+X)' });
  const msg = h('div', { class: 'pal-msg' });
  const set = (v, m = '', bad = false) => { value = v; inp.value = v; msg.textContent = m; msg.className = 'pal-msg' + (bad ? ' bad' : m ? ' ok' : ''); onChange?.(v); };
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) return; // odak geçişi
    if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey) return; // diyaloğu kapatır
    e.preventDefault(); e.stopPropagation();
    if ((e.key === 'Backspace' || e.key === 'Delete') && !e.ctrlKey && !e.altKey && !e.shiftKey) { set('', 'kısayol kaldırıldı'); return; }
    const c = P.comboFromEvent(e);
    if (!c) return;
    if (e.getModifierState?.('AltGraph')) { set(value, 'AltGr birleşimleri kullanılamaz', true); return; }
    const rs = P.reservedFor(e);
    if (rs) { set(value, `${c}: ${rs.reason}${rs.combo !== c ? ` (bu klavye yerleşiminde ${rs.combo})` : ''}`, true); return; }
    const v = P.validateCombo(c, S().shortcuts, selfIndex);
    if (!v.ok) { set(value, `${v.combo || c}: ${v.reason}`, true); return; }
    set(v.combo, 'uygun');
  });
  const clear = h('button', { class: 'btn small', type: 'button', onclick: () => set('', '') }, 'Temizle');
  return { el: h('div', {}, h('div', { class: 'row' }, inp, h('span', { style: 'flex:0 0 auto' }, clear)), msg), get: () => value };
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
    const label = h('input', { value: d.label || '', maxLength: P.LIMITS.label, placeholder: 'boş: otomatik' });
    row('Etiket', label);
    const status = h('div', { class: 'pal-msg' });
    let collect = () => ({});
    if (d.kind === 'macro') {
      const ta = h('textarea', { class: 'pal-mono', rows: 7, spellcheck: false, autofocus: true, placeholder: 'PL\n-LAYER S E-LINYE\n(command "ZOOM" "E")\n^C^C_CIRCLE;\\;50;' });
      ta.value = d.macro || '';
      const upd = () => {
        const r = P.describeMacro(ta.value);
        status.className = 'pal-msg' + (r.errors.length ? ' bad' : r.steps.length ? ' ok' : '');
        status.textContent = r.errors.length ? r.errors.join('\n') : r.steps.length ? r.steps.map((s, i) => `${i + 1}. ${s}`).join('\n') : 'Makro boş';
      };
      ta.addEventListener('input', upd); upd();
      put(f, h('h2', {}, isNew ? 'Yeni komut / makro' : 'Komut / makro'), kv, ta, status,
        h('details', { class: 'pal-more' }, h('summary', {}, 'Makro söz dizimi'), h('div', { class: 'pal-msg' }, [
          'Satırlar yukarıdan aşağı çalışır:',
          '• TEK SÖZCÜK (L, PL, DLI, PANO, symbol:VC_SPOT): komutu başlatır; sonraki satır başka bir adımsa komut bitene (Enter) kadar beklenir.',
          '• Sayı / koordinat tek başına (0,0 · @100<90 · 250): etkin komuta girdi olarak gönderilir.',
          '• KOMUT arg arg … (.scr betiği): boşluk = Enter, iki boşluk = boş Enter, \\ = kullanıcıdan nokta/değer iste, "çift tırnak" = boşluklu metin.',
          '• (lisp ifadesi): AutoLISP; birden çok satıra yayılabilir.',
          '• ^C^C_KOMUT;arg;; : AutoCAD CUI makrosu (; = Enter, \\ = duraklama).',
          '• ; ile başlayan satır açıklamadır. Esc makronun kalanını iptal eder.',
        ].join('\n'))));
      collect = () => ({ macro: ta.value });
    } else if (d.kind === 'symbol') {
      const prev = h('span', {});
      const s = h('select', {});
      let cat = null, grp = null;
      for (const x of SYMBOLS) { if (x.cat !== cat) { cat = x.cat; grp = h('optgroup', { label: CAT_NAMES[cat] || cat }); s.append(grp); } grp.append(h('option', { value: x.name, selected: x.name === d.symbol }, `${x.label} (${x.name})`)); }
      const dg = h('optgroup', { label: 'Dinamik semboller' }); for (const x of DYNAMIC_SYMBOLS) dg.append(h('option', { value: x.name, selected: x.name === d.symbol }, `${x.label} (${x.name})`)); s.append(dg);
      const upd = () => { const it = { kind: 'symbol', symbol: s.value }; prev.replaceChildren(itemIcon(it)); const sym = SYMBOLS.find((x) => x.name === s.value) || DYNAMIC_SYMBOLS.find((x) => x.name === s.value); status.textContent = `Katman: ${host.app.symbolAutoLayer !== false && SYMBOL_LAYERS[sym?.cat] ? SYMBOL_LAYERS[sym.cat] + ' (Sembol sekmesindeki "Oto. katman" ayarı)' : 'geçerli katman'}`; };
      s.addEventListener('change', () => { if (!label.value.trim() || label.value === P.symbolLabel(d.symbol)) label.value = P.symbolLabel(s.value); d.symbol = s.value; upd(); });
      row('Sembol', s); row('Önizleme', prev); upd();
      put(f, h('h2', {}, isNew ? 'Yeni sembol öğesi' : 'Sembol öğesi'), kv, status);
      collect = () => ({ symbol: s.value });
    } else if (d.kind === 'block') {
      const b = d.block;
      const scale = h('input', { type: 'number', step: 'any', min: '0', value: String(d.scale ?? 1) });
      const rot = h('input', { type: 'number', step: 'any', value: String(d.rotation ?? 0) });
      const layer = h('input', { value: d.layer || '', placeholder: 'boş: geçerli katman', list: 'pal-layers' });
      const dl = h('datalist', { id: 'pal-layers' }, ...[...doc.layers.keys()].map((n) => h('option', { value: n })));
      const size = JSON.stringify(b).length;
      row('Blok', h('span', { class: 'pal-mono' }, b.name));
      row('İçerik', h('span', {}, `${b.entities.length} nesne · ${b.deps.length} iç blok · ${b.layers.length} katman · ${(size / 1024).toFixed(1)} KB · birim: ${P.UNIT_NAMES[b.units] ?? b.units}`));
      row('Önizleme', h('span', { html: P.blockPreviewSvg(b, 64), style: 'color:#9fd0ff' }));
      row('Ölçek', scale); row('Açı (° · UCS)', rot); row('Katman', layer);
      const refresh = !isNew && doc.blocks.has(b.name) ? h('button', { class: 'btn small', type: 'button', onclick: () => {
        try { d.block = P.serializeBlock(doc, b.name); status.className = 'pal-msg ok'; status.textContent = `Tanım bu çizimdeki "${b.name}" bloğundan güncellenecek (${d.block.entities.length} nesne). Kaydet ile onaylayın.`; } catch (err) { status.className = 'pal-msg bad'; status.textContent = err.message; }
      } }, 'Tanımı bu çizimden güncelle') : null;
      put(f, h('h2', {}, isNew ? 'Yeni blok öğesi' : 'Blok öğesi'), kv, dl, refresh, status,
        h('p', { class: 'note' }, 'Blok tanımı (iç bloklar ve katman renkleriyle) palette JSON olarak saklanır. Eklenen çizimde aynı adlı blok varsa çizimdeki tanım kullanılır. Kaynak ve hedef çizim birimleri (INSUNITS) farklıysa ölçek birim oranıyla çarpılır. Açı geçerli UCS’nin X eksenine göredir (AutoCAD INSERT gibi). Yerleştirirken A90 = açı, Ö2 = ölçek.'));
      collect = () => ({ block: d.block, scale: +scale.value || 1, rotation: +rot.value || 0, layer: layer.value.trim() });
    } else {
      const layer = h('input', { value: d.layer || '', list: 'pal-layers', autofocus: true });
      const dl = h('datalist', { id: 'pal-layers' }, ...[...doc.layers.keys()].map((n) => h('option', { value: n })));
      const color = h('select', {}, ...COLOR_OPTS.map(([v, l]) => h('option', { value: String(v), selected: v === d.color }, l)));
      if (!COLOR_OPTS.some(([v]) => v === d.color)) color.append(h('option', { value: String(d.color), selected: true }, `ACI ${d.color}`));
      const lc = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(d.layerColor) ? d.layerColor : '#ffffff' });
      const fromLayer = () => { const L = doc.layers.get(layer.value.trim()); if (L && /^#[0-9a-f]{6}$/i.test(L.color)) lc.value = L.color.toLowerCase(); };
      layer.addEventListener('change', fromLayer);
      row('Katman', layer); row('Yeni nesne rengi', color); row('Katman rengi', h('div', { class: 'row' }, lc, h('span', { class: 'muted', style: 'font-size:11px' }, 'katman yoksa bu renkle oluşturulur')));
      put(f, h('h2', {}, isNew ? 'Yeni katman / renk ön ayarı' : 'Katman / renk ön ayarı'), kv, dl,
        h('button', { class: 'btn small', type: 'button', onclick: () => { layer.value = host.editor.currentLayer; color.value = String(host.editor.currentColor); if (![...color.options].some((o) => o.value === color.value)) { color.append(h('option', { value: color.value }, `ACI ${color.value}`)); color.value = String(host.editor.currentColor); } fromLayer(); } }, 'Geçerli katman / rengi al'), status);
      collect = () => ({ layer: layer.value.trim(), color: +color.value, layerColor: lc.value });
    }
    const cf = comboField(binding?.combo || '', bIndex);
    put(f, h('div', { class: 'section-title' }, 'Klavye kısayolu (isteğe bağlı)'), cf.el);
    const save = () => {
      const warns = [];
      const cand = P.sanitizeItem({ ...d, ...collect(), label: label.value, id: isNew ? P.newId('i') : item.id }, (w) => warns.push(w));
      if (!cand) { status.className = 'pal-msg bad'; status.textContent = warns.join('\n') || 'Geçersiz öğe'; return null; }
      if (cand.kind === 'macro') { const pe = P.parseMacro(cand.macro).errors; if (pe.length) { status.className = 'pal-msg bad'; status.textContent = pe.map((x) => `satır ${x.line}: ${x.msg}`).join('\n'); return null; } }
      if (isNew && pal.items.length >= P.LIMITS.items) { H().toast(`Palette en çok ${P.LIMITS.items} öğe`, true); return null; }
      const items0 = pal.items.slice(), sc0 = S().shortcuts.slice();
      if (isNew) pal.items.push(cand);
      else { const i = pal.items.indexOf(item); if (i >= 0) pal.items[i] = cand; }
      // kısayol
      const combo = cf.get();
      const sc = S().shortcuts;
      const old = sc.findIndex((x) => x.itemId === cand.id);
      if (old >= 0) sc.splice(old, 1);
      if (combo) { const v = P.validateCombo(combo, sc); if (v.ok) sc.push({ combo: v.combo, label: cand.label, itemId: cand.id }); else H().toast(`Kısayol atanamadı: ${v.reason}`, true); }
      if (!persist() && storage()) { // kota vb.: değişikliği geri al, diyalog açık kalsın
        pal.items = items0; S().shortcuts = sc0;
        status.className = 'pal-msg bad'; status.textContent = 'Kaydedilemedi (tarayıcı depolama alanı dolu olabilir). Büyük blok öğelerini silip yeniden deneyin.';
        return null;
      }
      previewCache.delete(cand.id);
      resolve(cand); close(); rerender();
      return cand;
    };
    put(f, h('div', { class: 'actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'),
      h('button', { class: 'btn', type: 'button', onclick: () => { const c = save(); if (c) setTimeout(() => runItem(c), 0); } }, 'Kaydet ve çalıştır'),
      h('button', { class: 'btn primary', type: 'button', onclick: save }, 'Kaydet')));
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
    const targetText = (b) => { if (b.itemId) { const x = findItem(b.itemId); return x ? `Palet öğesi: ${x.pal.name} › ${x.item.label}` : 'Palet öğesi (bulunamadı)'; } return b.macro.split('\n').filter((l) => l.trim()).slice(0, 3).join(' ⏎ '); };
    const fillTable = () => {
      table.replaceChildren(...st.shortcuts.map((b, i) => h('tr', {},
        h('td', {}, b.combo), h('td', {}, b.label ? h('b', {}, b.label + ' — ') : null, targetText(b)),
        h('td', { style: 'white-space:nowrap' },
          h('button', { class: 'btn small', type: 'button', onclick: () => load(i) }, 'Düzenle'),
          h('button', { class: 'btn small danger', type: 'button', onclick: () => { st.shortcuts.splice(i, 1); persist(); if (editing === i) reset(); else if (editing > i) editing--; fillTable(); rerender(); } }, 'Sil')))));
      if (!st.shortcuts.length) table.append(h('tr', {}, h('td', { colspan: '3', class: 'muted' }, 'Henüz özel kısayol yok.')));
    };
    // ekleme / düzenleme formu
    let cf = comboField('', -1);
    const cfBox = h('div', {}, cf.el);
    const kind = h('select', {}, h('option', { value: 'macro' }, 'Komut / makro'), h('option', { value: 'item', disabled: !allItems.length }, 'Palet öğesi'));
    const macro = h('textarea', { class: 'pal-mono', rows: 3, spellcheck: false, placeholder: 'ör. PL  ya da  (command "ZOOM" "E")  ya da  symbol:VC_PRIZ_TOPRAKLI' });
    const itemSel = h('select', {}, ...st.store.palettes.map((p) => h('optgroup', { label: p.name }, ...p.items.map((it) => h('option', { value: it.id }, it.label)))));
    const lbl = h('input', { maxLength: P.LIMITS.label, placeholder: 'açıklama (isteğe bağlı)' });
    const msg = h('div', { class: 'pal-msg' });
    const addBtn = h('button', { class: 'btn primary small', type: 'button' }, 'Ekle');
    const syncKind = () => { macro.classList.toggle('hidden', kind.value !== 'macro'); itemSel.classList.toggle('hidden', kind.value !== 'item'); };
    kind.addEventListener('change', syncKind);
    macro.addEventListener('input', () => { const r = P.describeMacro(macro.value); msg.className = 'pal-msg' + (r.errors.length ? ' bad' : ''); msg.textContent = r.errors.length ? r.errors.join('\n') : r.steps.join(' → '); });
    const reset = () => { editing = -1; cf = comboField('', -1); cfBox.replaceChildren(cf.el); macro.value = ''; lbl.value = ''; kind.value = 'macro'; msg.textContent = ''; addBtn.textContent = 'Ekle'; syncKind(); };
    const load = (i) => {
      const b = st.shortcuts[i]; editing = i;
      cf = comboField(b.combo, i); cfBox.replaceChildren(cf.el);
      kind.value = b.itemId ? 'item' : 'macro'; if (b.itemId) itemSel.value = b.itemId; macro.value = b.macro || ''; lbl.value = b.label || '';
      addBtn.textContent = 'Güncelle'; msg.textContent = ''; syncKind();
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
    put(f, h('h2', {}, 'Klavye kısayolları'),
      h('div', { class: 'pal-scroll' }, table),
      h('div', { class: 'section-title' }, 'Kısayol ekle / düzenle'),
      h('div', { class: 'pal-kv' }, h('label', {}, 'Tuşlar'), cfBox, h('label', {}, 'Hedef'), kind, h('label', {}, ''), h('div', {}, macro, itemSel), h('label', {}, 'Açıklama'), lbl),
      msg,
      h('div', { class: 'row', style: 'justify-content:flex-end' }, h('button', { class: 'btn small', type: 'button', style: 'flex:0 0 auto', onclick: reset }, 'Temizle'), h('span', { style: 'flex:0 0 auto' }, addBtn)),
      h('details', { class: 'pal-more' }, h('summary', {}, 'Değiştirilemeyen VoltCAD kısayolları'), h('div', { class: 'pal-scroll' }, reserved)),
      h('p', { class: 'note' }, 'Kısayollar Ctrl veya Alt içermeli ya da işlev tuşu (F2, F4, F9…) olmalıdır. VoltCAD\'in kendi kısayolları, tarayıcı/sistem kısayolları (Ctrl+W, Ctrl+T, F5…) ve AltGr ile çakışan Ctrl+Alt birleşimleri atanamaz. Metin alanında yazarken kısayollar çalışmaz; komut satırında yalnız Ctrl/Alt/F birleşimleri çalışır.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat')));
  });
}

// ---------------------------------------------------------------- kayıtlar
registerTab({ key: 'palettes', label: 'Palet', render: renderTab });
registerCommand(['TOOLPALETTES', 'PALET', 'PALETLER'], 'palettes');
registerAction('palettes', () => showTab());
registerCommand(['KISAYOL', 'KISAYOLLAR', 'CUI'], 'shortcuts');
registerAction('shortcuts', () => shortcutDialog());
registerMenuItem({ label: 'Araç paletleri', kbd: 'PALET', run: () => showTab() });
registerMenuItem({ label: 'Klavye kısayolları…', kbd: 'KISAYOL', run: () => shortcutDialog() });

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
