import { CadDocument, transformEntity } from './document.js';
import { Renderer } from './renderer.js';
import { Editor, fmt, COMMANDS, newId as newEntityId } from './editor.js';
import { writeDxf } from './dxfwriter.js';
import { writeDxf2004 } from './dxf2004.js';
import { exportSvg, renderImage, printCanvas } from './exporters.js';
import { ACI } from './colors.js';
import { cleanMText, bulgePts } from './geometry.js';
import { DOWNLOAD_URL } from './config.js';
import { SYMBOLS, symbolSvg, countBlocks, SYMBOL_LAYERS, ensureSymbolBlock, DYNAMIC_SYMBOLS, ensureDynamicSymbol, makeVisibilityBlock } from './symbols.js';
import { tess, LW_TABLE, translate } from './geometry.js';
import { voltageDrop, minSection, SECTIONS, unitToMeter, rodResistance, parallelRods, meshResistance, thermalMinSection, thermalMaxCurrent, K_THERMAL } from './calc.js';
import { piecesOf } from './modify.js';
import { lumenCalc, LUX_PRESETS } from './lighting.js';
import { plotPdf, plotPdfMulti, PAPERS } from './pdf.js';
import { projectBoq, boqCsv, boqEntities } from './boq.js';
import { electricalReport } from './elreport.js';
import { frameEntities, TB_NAME, scaleText } from './titleblock.js';
import { isLoadSymbol, typeKey, ensureAttdefs, setAttr, getAttr, collectCircuits, routePoints, polyLength, syncPanel, panelLocation, symbolInfo, DEFAULT_POWER, LINYE_LAYER, circuitKey, newCircuitDefaults, circuitOfRoute } from './electrical.js';
import { selectivity, levelText, tccSvg } from './selectivity.js';
import { networkZ, transformerZ, cableZ, shortCircuit, add as zAdd } from './sc60909.js';
import { requiredQc, tanOf, stepPlan, resonance, detuned } from './compensation.js';
import { izCorrected, minSectionForIn, IZ_SECTIONS } from './ampacity.js';
import { mainDevice, newPanel, computePanel, computeProject, balancePhases, panelEntities, riserEntities, panelCsv, sizeCircuits, cableName, METHODS } from './panel.js';
import { Lisp, show as lispShow } from './lisp.js';
import { installDcl } from './dcl.js';
import { CommandEngine, parseScript } from './cmdengine.js';
import { importPdf, importPoints, loadPdfjs } from './pdfimport.js';
import { SAMPLE_LISP, SAMPLE_LISP_NAME } from './lisp-samples.js';
import { HATCH_PATTERNS } from './editor.js';
import { registry as EXT, setHost } from './ext-api.js';
import { encodeVcad, decodeVcad, isZip } from './vcadfile.js';
import { vcadVersionOf, VCAD_VERSION } from './vcad-migrate.js';
// eklentiler: yalnız kayıt yapar (bkz. ext-api.js)
import.meta.glob('./ext/*.js', { eager: true });

const $ = (s) => document.querySelector(s);
const desktop = window.desktop || null; // Electron köprüsü (preload)

/** Güvenli DOM oluşturucu (metinler textContent ile eklenir) */
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v; // yalnızca sabit SVG ikonları için
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}

// ---------- İkonlar (sabit SVG) ----------
const I = (d, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;
const ICON = {
  open: I('<path d="M3 7h6l2 2h10v10H3z"/><path d="M3 7V5h6"/>'),
  save: I('<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>'),
  export: I('<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 15v6h14v-6"/>'),
  undo: I('<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'),
  redo: I('<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>'),
  select: I('<path d="M5 3l14 8-6 2-2 6z"/>'),
  pan: I('<path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/>'),
  extents: I('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><rect x="8" y="8" width="8" height="8"/>'),
  line: I('<path d="M5 19 19 5"/><circle cx="5" cy="19" r="1.5"/><circle cx="19" cy="5" r="1.5"/>'),
  pline: I('<path d="M4 18 9 7l6 9 5-10"/>'),
  rect: I('<rect x="4" y="6" width="16" height="12"/>'),
  circle: I('<circle cx="12" cy="12" r="8"/><path d="M12 12h8"/>'),
  text: I('<path d="M5 6V4h14v2M12 4v16M9 20h6"/>'),
  cloud: I('<path d="M6 17a3 3 0 0 1 0-6 4 4 0 0 1 7-3 3.5 3.5 0 0 1 5 3 3 3 0 0 1 0 6z"/>'),
  note: I('<path d="M4 20 11 11h9"/><path d="M4 20l1-4 3 2z" fill="currentColor"/><path d="M12 7h8"/>'),
  move: I('<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>'),
  copy: I('<rect x="8" y="8" width="12" height="12" rx="1"/><path d="M16 8V4H4v12h4"/>'),
  rotate: I('<path d="M20 12a8 8 0 1 1-3-6.2"/><path d="M20 4v5h-5"/>'),
  erase: I('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  dist: I('<path d="M3 17 17 3l4 4L7 21z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/>'),
  area: I('<path d="M4 18 8 5l12 4-3 11z"/><path d="M8 13h6" opacity=".6"/>'),
  eye: I('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  eyeOff: I('<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3 3.6M6.6 6.6C3.7 8.4 2 12 2 12s4 7 10 7a9.6 9.6 0 0 0 4.3-1"/>'),
  lock: I('<rect x="5" y="11" width="14" height="10" rx="1"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  unlock: I('<rect x="5" y="11" width="14" height="10" rx="1"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>'),
  light: I('<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z"/>'),
  dimarc: I('<path d="M5 17a9 9 0 0 1 14 0"/><path d="M3 12a11 11 0 0 1 18 0" stroke-dasharray="2 2"/>'),
  dimord: I('<path d="M4 20V4M4 20h16"/><path d="M10 14h6M10 14l-2 2" /><circle cx="16" cy="14" r="1.2"/>'),
  arraypolar: I('<circle cx="12" cy="12" r="2"/><circle cx="12" cy="4" r="1.6"/><circle cx="19" cy="9" r="1.6"/><circle cx="17" cy="18" r="1.6"/><circle cx="7" cy="18" r="1.6"/><circle cx="5" cy="9" r="1.6"/>'),
  cube: I('<path d="M12 2 21 7v10l-9 5-9-5V7z"/><path d="M12 12 21 7M12 12 3 7M12 12v10"/>'),
  ellipse: I('<ellipse cx="12" cy="12" rx="9" ry="5.5"/>'),
  spline: I('<path d="M3 17c3-9 6-9 9 0s6 9 9 0"/>'),
  polygon: I('<path d="M12 3l8.5 6.2-3.2 10H6.7L3.5 9.2z"/>'),
  chamfer: I('<path d="M4 4v10l6 6h10"/>'),
  dimrad: I('<circle cx="10" cy="12" r="7"/><path d="M10 12l6-5"/><path d="M16 7l-3 .3 1.4 2z" fill="currentColor"/>'),
  dimang: I('<path d="M4 20 20 20M4 20 15 6"/><path d="M12 20a8 8 0 0 0-2.6-6"/>'),
  table: I('<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 9h18M3 14h18M9 4v16M15 4v16"/>'),
  xref: I('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
  panel: I('<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M15 4v16"/>'),
  arc: I('<path d="M4 18A10 10 0 0 1 20 10"/><circle cx="4" cy="18" r="1.3"/><circle cx="20" cy="10" r="1.3"/>'),
  scale: I('<rect x="3" y="11" width="10" height="10"/><path d="M9 3h12v12M21 3l-9 9"/>'),
  mirror: I('<path d="M12 2v20" stroke-dasharray="2 2"/><path d="M9 6 3 18h6zM15 6l6 12h-6z"/>'),
  offset: I('<path d="M4 20V8a4 4 0 0 1 4-4h12"/><path d="M8 20v-9a3 3 0 0 1 3-3h9"/>'),
  trim: I('<path d="M3 12h7M14 12h7" /><path d="M12 3v18" stroke-dasharray="2 2"/><path d="m8 9 6 6M14 9l-6 6" opacity=".6"/>'),
  extend: I('<path d="M3 12h12" /><path d="M15 12h3" stroke-dasharray="2 2"/><path d="M20 4v16"/>'),
  fillet: I('<path d="M4 4v8a8 8 0 0 0 8 8h8"/>'),
  explode: I('<path d="M12 2v5M12 17v5M2 12h5M17 12h5M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3"/>'),
  array: I('<rect x="3" y="3" width="6" height="6"/><rect x="15" y="3" width="6" height="6"/><rect x="3" y="15" width="6" height="6"/><rect x="15" y="15" width="6" height="6"/>'),
  matchprop: I('<path d="M4 20l6-6M14 4l6 6-8 8-6-6z"/>'),
  dimlin: I('<path d="M4 6v12M20 6v12M4 12h16"/><path d="M4 12l3-2v4zM20 12l-3-2v4z" fill="currentColor"/>'),
  dimal: I('<path d="M3 15 15 3M9 21 21 9M6 18 18 6"/>'),
  symbol: I('<path d="M5 13a7 7 0 0 1 14 0z"/><path d="M5 13h14M12 13v6M8 6h8"/>'),
  areapick: I('<path d="M3 3h18v18H3z"/><circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M12 5v3M12 16v3M5 12h3M16 12h3"/>'),
  hatch: I('<rect x="3" y="3" width="18" height="18"/><path d="M3 11 11 3M3 19 19 3M11 21 21 11"/>'),
  light: I('<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z"/>'),
  dimarc: I('<path d="M5 17a9 9 0 0 1 14 0"/><path d="M3 12a11 11 0 0 1 18 0" stroke-dasharray="2 2"/>'),
  dimord: I('<path d="M4 20V4M4 20h16"/><path d="M10 14h6M10 14l-2 2" /><circle cx="16" cy="14" r="1.2"/>'),
  arraypolar: I('<circle cx="12" cy="12" r="2"/><circle cx="12" cy="4" r="1.6"/><circle cx="19" cy="9" r="1.6"/><circle cx="17" cy="18" r="1.6"/><circle cx="7" cy="18" r="1.6"/><circle cx="5" cy="9" r="1.6"/>'),
  cube: I('<path d="M12 2 21 7v10l-9 5-9-5V7z"/><path d="M12 12 21 7M12 12 3 7M12 12v10"/>'),
  ellipse: I('<ellipse cx="12" cy="12" rx="9" ry="5.5"/>'),
  spline: I('<path d="M3 17c3-9 6-9 9 0s6 9 9 0"/>'),
  polygon: I('<path d="M12 3l8.5 6.2-3.2 10H6.7L3.5 9.2z"/>'),
  chamfer: I('<path d="M4 4v10l6 6h10"/>'),
  dimrad: I('<circle cx="10" cy="12" r="7"/><path d="M10 12l6-5"/><path d="M16 7l-3 .3 1.4 2z" fill="currentColor"/>'),
  dimang: I('<path d="M4 20 20 20M4 20 15 6"/><path d="M12 20a8 8 0 0 0-2.6-6"/>'),
  table: I('<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 9h18M3 14h18M9 4v16M15 4v16"/>'),
  xref: I('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
  panel: I('<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M4 8h16M8 8v10M12 8v10M16 8v10"/>'),
  calc: I('<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h2M12 12h2M16 12h0M8 16h2M12 16h2M16 16h0"/>'),
};

// ---------- Uygulama ----------
const doc = new CadDocument();
const canvas = $('#cad');
const renderer = new Renderer(canvas, doc);
const app = {
  doc, renderer,
  filePath: null,
  savePath: null,
  fileName: null,
  version: '',
  textHeight: null,
  spaceDown: false,
  prompt(msg) { $('#cmdPrompt').textContent = msg; $('#cmdPrompt').title = msg; },
  message: toast,
  onSelection: () => { updateStatus(); renderProps(); onSlChange?.(); },
  onCursor: (c, snap) => {
    const u = editor.ucs ? editor.toU(c) : c;
    $('#stCoords').textContent = `${editor.ucs ? 'UCS ' : ''}X ${fmt(u[0], 3)}  Y ${fmt(u[1], 3)}`;
    $('#stSnap').textContent = snap ? { end: 'Uç nokta', mid: 'Orta nokta', center: 'Merkez', ins: 'Ekleme noktası', node: 'Nokta', int: 'Kesişim', quad: 'Çeyrek' }[snap.k] || '' : '';
  },
  onTool: (name) => {
    document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('active', (b.dataset.cmd === (name || 'select'))));
    document.querySelectorAll('.sym-btn').forEach((b) => b.classList.toggle('active', name === 'symbol' && b.dataset.name === app.activeSymbol));
    $('#canvasWrap').classList.toggle('drawing', !!name && name !== 'pan');
    $('#canvasWrap').classList.toggle('panning', name === 'pan');
  },
  onLayers: () => renderLayers(),
  askText,
  editEntity,
  askArray,
  askHatch,
  askName,
  showBlocks: () => { showTab('symbols'); setTimeout(() => $('#blockList')?.scrollIntoView({ block: 'start' }), 50); },
  plotDialog: () => plotDialog(),
  panelDialog: () => panelDialog(),
  boqDialog: () => boqDialog(),
  placePanel: (p) => placePanel(p),
  setPlotWindow: (w) => { plotState.window = w; plotState.area = 'window'; },
  selBox: () => selBox(),
  symbolSize: null,
  symbolAutoLayer: true,
  activeSymbol: null,
};
const editor = new Editor(app);
setHost({
  app, editor, renderer, get doc() { return editor.doc; }, get modelDoc() { return doc; }, h, $, openDlg, toast, fmt,
  saveBlob: (...a) => saveBlob(...a), project: () => panelProject, saveProject: () => savePanel(), unitMm: () => unitToMeter(doc.units) * 1000,
  renderLayers: () => renderLayers(), confirm: (...a) => confirmDialog(...a),
});

// ---------- Üst çubuk ----------
function tbtn(icon, label, title, onclick, cls = '') {
  return h('button', { class: 'tbtn ' + cls, title, onclick, html: ICON[icon] + `<span class="lbl"></span>` });
}
function setLbl(btn, text) { btn.querySelector('.lbl').textContent = text; return btn; }

function menu(btn, items) {
  const wrap = h('div', { class: 'menu' }, btn);
  const list = h('div', { class: 'menu-list' });
  for (const it of items) list.append(h('button', { onclick: () => { wrap.classList.remove('open'); it.run(); } }, h('span', {}, it.label), it.kbd ? h('kbd', {}, it.kbd) : null));
  wrap.append(list);
  btn.addEventListener('click', (e) => { e.stopPropagation(); document.querySelectorAll('.menu.open').forEach((m) => m !== wrap && m.classList.remove('open')); wrap.classList.toggle('open'); });
  return wrap;
}
document.addEventListener('click', () => document.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open')));

const btnOpen = setLbl(tbtn('open', 'Aç', 'Dosya aç (Ctrl+O)', () => openDialog()), 'Aç');
const btnSave = setLbl(tbtn('save', 'Kaydet', 'DXF olarak kaydet (Ctrl+S)', () => saveDxf(false)), 'Kaydet');
const btnExport = setLbl(tbtn('export', 'Dışa aktar', 'Dışa aktar'), 'Dışa aktar ▾');
const btnImport = setLbl(tbtn('open', 'İçe aktar', 'İçe aktar'), 'İçe aktar ▾');
const pickFile = (accept) => new Promise((res) => { const i = h('input', { type: 'file', accept }); i.onchange = () => res(i.files[0] || null); i.click(); });
async function importDialog(accept, filters) {
  if (desktop) { const f = await desktop.openFile(filters); if (f) await openAny(f.name, f.data, f.path); return; }
  const f = await pickFile(accept); if (f) await openAny(f.name, await f.arrayBuffer());
}
$('#fileGroup').append(btnOpen, menu(btnImport, [
  { label: 'VoltCAD projesi aç (.vcad)…', run: () => importDialog('.vcad', [{ name: 'VoltCAD projesi', extensions: ['vcad'] }]) },
  { label: 'PDF içe aktar (vektörel → çizgi)…', run: () => importDialog('.pdf', [{ name: 'PDF', extensions: ['pdf'] }]) },
  { label: 'Resim / taranmış PDF altlık…', kbd: 'IMAGE', run: () => imageDialog() },
  { label: 'Koordinat dosyası (CSV / TXT)…', run: () => importDialog('.csv,.txt', [{ name: 'Koordinat', extensions: ['csv', 'txt'] }]) },
  { label: 'LISP / DCL yükle (.lsp, .dcl)…', kbd: 'APPLOAD', run: () => importDialog('.lsp,.dcl', [{ name: 'AutoLISP / DCL', extensions: ['lsp', 'dcl'] }]) },
  { label: 'Script çalıştır (.scr)…', kbd: 'SCRIPT', run: () => importDialog('.scr', [{ name: 'AutoCAD script', extensions: ['scr'] }]) },
]), btnSave, menu(btnExport, [
  { label: 'DXF 2004 olarak kaydet…', kbd: 'Ctrl+Shift+S', run: () => saveDxf(true, '2004') },
  { label: 'VoltCAD projesi (.vcad) — kayıpsız…', run: () => saveVcad() },
  { label: 'DXF R12 (eski yazılımlar için)…', run: () => saveDxf(true, 'r12') },
  { label: 'SVG (vektörel)', run: exportSvgFile },
  { label: 'PNG — tüm çizim', run: () => exportPng(false) },
  { label: 'PNG — mevcut görünüm', run: () => exportPng(true) },
  { label: 'Ölçekli PDF / yazdır…', kbd: 'Ctrl+P', run: () => plotDialog() },
  { label: 'Tüm paftalar → çok sayfalı PDF', kbd: 'PUBLISH', run: () => publishLayouts() },
  { label: 'Hızlı yazdır (ekran görüntüsü)', run: printDrawing },
  { label: 'Çizim bilgileri', run: showInfo },
]));
const btnParam = setLbl(tbtn('matchprop', 'Parametrik', 'Kısıtlamalar ve dinamik blok'), 'Parametrik ▾');
$('#fileGroup').append(menu(btnParam, [
  ['Yatay', 'GH'], ['Düşey', 'GV'], ['Paralel', 'GPA'], ['Dik', 'GPE'], ['Eşit', 'GE'], ['Çakışık (uç)', 'GCO'], ['Sabit', 'GF'], ['Eşmerkezli', 'GCON'],
  ['Uzunluk (boyutsal)', 'DCLEN'], ['Yarıçap (boyutsal)', 'DCRAD'], ['Kısıtlama sil', 'DELCON'], ['Simgeleri göster/gizle', 'CSHOW'], ['Dinamik blok oluştur', 'DYNBLOCK'],
].map(([label, kbd]) => ({ label, kbd, run: () => { editor.run(kbd); canvas.focus(); } }))));
if (EXT.menu.length) {
  const btnExt = setLbl(tbtn('matchprop', 'Araçlar', 'Ek araçlar'), 'Araçlar ▾');
  $('#fileGroup').append(menu(btnExt, EXT.menu.map((it) => ({ label: it.label, kbd: it.kbd, run: () => { it.run(); canvas.focus(); } }))));
}
const btnUndo = tbtn('undo', '', 'Geri al (Ctrl+Z)', () => editor.run('undo'));
const btnRedo = tbtn('redo', '', 'Yinele (Ctrl+Y)', () => editor.run('redo'));
$('#editGroup').append(btnUndo, btnRedo);

const toggles = {
  grid: { label: 'IZGARA', title: 'Izgara (F7)', get: () => renderer.showGrid, set: (v) => { renderer.showGrid = v; editor.gridSnap = v; renderer.request(); } },
  osnap: { label: 'OSNAP', title: 'Nesne yakalama (F3)', get: () => editor.osnap, set: (v) => { editor.osnap = v; } },
  polar: { label: 'POLAR', title: 'Polar izleme (F10) — artım: sağ tık', get: () => !!editor.polar, set: (v) => { editor.polar = v; if (v) editor.ortho = false; } },
  otrack: { label: 'OTRACK', title: 'Nesne izleme (F11): yakalama noktasında bekleyin, hizaya kenetlenir', get: () => !!editor.otrack, set: (v) => { editor.otrack = v; } },
  dyn: { label: 'DYN', title: 'Dinamik giriş (F12)', get: () => !!editor.dyn, set: (v) => { editor.dyn = v; } },
  ortho: { label: 'ORTHO', title: 'Dik mod (F8)', get: () => editor.ortho, set: (v) => { editor.ortho = v; } },
  lwt: { label: 'LWT', title: 'Çizgi kalınlıklarını göster', get: () => renderer.showLw, set: (v) => { renderer.showLw = v; renderer.request(); } },
  bg: { label: 'AÇIK ZEMİN', title: 'Beyaz arka plan', get: () => !renderer.darkBg, set: (v) => { renderer.darkBg = !v; document.body.classList.toggle('light', v); renderer.request(); savePrefs(); } },
};
for (const [k, t] of Object.entries(toggles)) {
  const b = h('button', { class: 'tbtn toggle', title: t.title, 'data-toggle': k, onclick: () => { t.set(!t.get()); refreshToggles(); savePrefs(); } }, t.label);
  $('#toggleGroup').append(b);
}
document.addEventListener('contextmenu', (e) => {
  const b = e.target.closest?.('[data-toggle="polar"]');
  if (!b) return;
  e.preventDefault();
  const list = [5, 10, 15, 22.5, 30, 45, 90];
  const cur = editor.polarInc || 15;
  editor.polarInc = list[(list.indexOf(cur) + 1) % list.length];
  toast(`Polar artım açısı: ${editor.polarInc}°`); savePrefs();
});
function refreshToggles() { document.querySelectorAll('[data-toggle]').forEach((b) => b.classList.toggle('on', toggles[b.dataset.toggle].get())); }
const panelBtn = h('button', { class: 'tbtn', title: 'Paneli aç/kapat', html: ICON.panel, onclick: () => $('#panel').classList.toggle('open') });
$('#toggleGroup').append(panelBtn);

// İndirme düğmesi: masaüstü uygulamasında gizlenir
if (desktop) $('#downloadBtn').remove();
else $('#downloadBtn').href = DOWNLOAD_URL;

// ---------- Sol araç çubuğu ----------
const TOOLBAR = [
  ['select', 'select', 'Seç (Esc)'], ['pan', 'pan', 'Kaydır — orta tuş veya Boşluk+sürükle'], ['zoomext', 'extents', 'Tümünü göster (Z)'], ['matchprop', 'matchprop', 'Özellik eşle (MA)'], '-',
  ['line', 'line', 'Çizgi (L)'], ['pline', 'pline', 'Polyline (PL)'], ['rect', 'rect', 'Dikdörtgen (REC)'], ['circle', 'circle', 'Daire (C)'], ['arc', 'arc', 'Yay — 3 nokta (A)'], ['ellipse', 'ellipse', 'Elips (EL)'], ['spline', 'spline', 'Spline (SPL)'], ['polygon', 'polygon', 'Çokgen (POL)'], ['text', 'text', 'Yazı (T)'], ['table', 'table', 'Tablo — Excel\'den yapıştır (TB)'], '-',
  ['dimlin', 'dimlin', 'Doğrusal ölçü (DLI)'], ['dimal', 'dimal', 'Hizalı ölçü (DAL)'], ['dimrad', 'dimrad', 'Yarıçap / çap ölçüsü (DRA / DDI)'], ['dimang', 'dimang', 'Açısal ölçü (DAN)'], ['dimarc', 'dimarc', 'Yay uzunluğu ölçüsü (DAR)'], ['dimord', 'dimord', 'Koordinat ölçüsü (DOR, O=orijin)'], ['cloud', 'cloud', 'Revizyon bulutu (RC)', 'markup'], ['note', 'note', 'Revizyon notu / ok (N)', 'markup'], '-',
  ['move', 'move', 'Taşı (M)'], ['copy', 'copy', 'Kopyala (CO)'], ['rotate', 'rotate', 'Döndür (RO)'], ['scale', 'scale', 'Ölçekle (SC)'], ['mirror', 'mirror', 'Aynala (MI)'], ['offset', 'offset', 'Ötele / offset (O)'],
  ['trim', 'trim', 'Kırp (TR)'], ['extend', 'extend', 'Uzat (EX)'], ['fillet', 'fillet', 'Yuvarla / köşe birleştir (F, R=yarıçap)'], ['chamfer', 'chamfer', 'Pah kır (CHA, U=mesafeler)'], ['explode', 'explode', 'Parçala (X)'], ['array', 'array', 'Dizi (AR)'], ['arraypolar', 'arraypolar', 'Dairesel dizi (AP)'], ['erase', 'erase', 'Sil (Del)'], '-',
  ['xattach', 'xref', 'Dış referans bağla — DWG/DXF (XA)'], ['view3d', 'cube', '3B görünüm — döndür, hazır görünümler (3B)'], ['dist', 'dist', 'Mesafe ölç (DI)'], ['area', 'area', 'Alan / çevre (AA)'], ['areapick', 'areapick', 'İç noktadan alan — oda alanı (AN)'], ['hatch', 'hatch', 'Tarama — iç nokta veya sınır seç (H)'], ['@symbols', 'symbol', 'Elektrik sembolleri ve metraj'], ['@calc', 'calc', 'Gerilim düşümü hesabı'],
];
for (const t of TOOLBAR) {
  if (t === '-') { $('#toolbar').append(h('div', { class: 'sep' })); continue; }
  const [cmd, icon, title, cls] = t;
  $('#toolbar').append(h('button', {
    class: 'tool ' + (cls || '') + (cmd === 'select' ? ' active' : ''), title, 'aria-label': title, 'data-cmd': cmd, html: ICON[icon],
    onclick: () => {
      if (cmd.startsWith('@')) { showTab(cmd.slice(1)); return; }
      if (cmd === 'select') { editor.cancel(true); app.onTool(null); app.prompt('Komut:'); } else editor.run(cmd);
      canvas.focus();
    },
  }));
}

// ---------- Komut satırı ----------
$('#cmdForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = $('#cmdInput').value;
  $('#cmdInput').value = '';
  const s = v.trim();
  if (s.startsWith('(') || /^![^\s]+$/.test(s)) {
    // AutoCAD gibi: komut satırında LISP ifadesi; etkin araç nokta bekliyorsa sonuç nokta olarak verilir
    try {
      const r = await lisp.evalString(s.startsWith('!') ? s.slice(1) : s);
      if (editor.tool && Array.isArray(r) && r.length >= 2 && r.every((x) => typeof x === 'number' || typeof x === 'bigint')) editor.tool.onPoint?.([Number(r[0]), Number(r[1])]);
      else if (editor.tool?.name === 'lispask' && r != null) editor.tool.onValue?.(lispShow(r, true));
      else lispPrint('\n' + lispShow(r));
    } catch (err) { lispPrint('\n; hata: ' + err.message); toast('LISP hatası: ' + err.message, true); }
    return;
  }
  editor.input(v);
});
// ---- Komut geçmişi ve otomatik tamamlama ----
const CMD_DESC = {
  line: 'Çizgi', pline: 'Polyline', rect: 'Dikdörtgen', circle: 'Daire', arc: 'Yay (3 nokta)', text: 'Yazı', cloud: 'Revizyon bulutu', note: 'Revizyon notu',
  move: 'Taşı', copy: 'Kopyala', rotate: 'Döndür', scale: 'Ölçekle', mirror: 'Aynala', offset: 'Ötele', trim: 'Kırp', extend: 'Uzat', fillet: 'Yuvarla / köşe',
  explode: 'Parçala', array: 'Dizi', matchprop: 'Özellik eşle', erase: 'Sil', dist: 'Mesafe', area: 'Alan', areapick: 'İç noktadan alan', hatch: 'Tarama',
  block: 'Blok oluştur', insert: 'Blok ekle', plot: 'Ölçekli PDF', panel: 'Pano cetveli / tek hat', dimlin: 'Doğrusal ölçü', dimal: 'Hizalı ölçü',
  'gc:HOR': 'Yatay kısıtlama', 'gc:VER': 'Düşey kısıtlama', 'gc:PAR': 'Paralel kısıtlama', 'gc:PERP': 'Dik kısıtlama', 'gc:EQ': 'Eşit kısıtlama', 'gc:COIN': 'Çakışık kısıtlama', 'gc:FIX': 'Sabit kısıtlama', 'gc:CONC': 'Eşmerkezli kısıtlama', 'gc:LEN': 'Uzunluk kısıtlaması', 'gc:RAD': 'Yarıçap kısıtlaması', delcon: 'Kısıtlama sil', dynblock: 'Dinamik blok', mview: 'Görünüm penceresi', layoutnew: 'Yeni pafta',
  arraypolar: 'Dairesel dizi', dimarc: 'Yay uzunluğu ölçüsü', dimord: 'Koordinat ölçüsü',
  view3d: '3B görünüm', ellipse: 'Elips', spline: 'Spline', polygon: 'Çokgen', chamfer: 'Pah kır', dimrad: 'Yarıçap ölçüsü', dimdia: 'Çap ölçüsü', dimang: 'Açısal ölçü', dimstyle: 'Ölçü stili', table: 'Tablo', xattach: 'Dış referans (XREF)', aliasedit: 'Komut takma adları',
  zoomext: 'Tümünü göster', stretch: 'Uzat-taşı', break: 'Kopar', join: 'Birleştir', overkill: 'Çift nesneleri sil', purge: 'Kullanılmayanları temizle', undo: 'Geri al', redo: 'Yinele', image: 'Resim / taranmış PDF altlık', light: 'Aydınlatma hesabı',
};
const EXTRA_CMDS = { APPLOAD: 'LISP yükle', SCRIPT: 'Betik çalıştır', PDFIMPORT: 'PDF içe aktar', LISP: 'LISP konsolu' };
let cmdHistory = []; try { cmdHistory = JSON.parse(localStorage.getItem('voltcad.history') || '[]'); } catch { /* yok say */ }
let histIdx = -1;
const acBox = h('div', { class: 'autocomplete hidden' });
$('#cmdForm').append(acBox);
function pushHistory(v) {
  v = v.trim(); if (!v) return;
  cmdHistory = [v, ...cmdHistory.filter((x) => x !== v)].slice(0, 100);
  try { localStorage.setItem('voltcad.history', JSON.stringify(cmdHistory)); } catch { /* yok say */ }
  histIdx = -1;
}
let acItems = [], acSel = 0;
function updateAutocomplete() {
  const v = $('#cmdInput').value.trim().toUpperCase();
  if (!v || editor.tool || /[\s(,@<!]/.test(v) || /^-?[\d.]/.test(v)) { acBox.classList.add('hidden'); acItems = []; return; }
  const seen = new Map();
  for (const [alias, name] of Object.entries(COMMANDS)) if (alias.startsWith(v) && CMD_DESC[name]) { if (!seen.has(name) || alias.length < seen.get(name).alias.length) seen.set(name, { alias, desc: CMD_DESC[name] }); }
  for (const [k, d] of Object.entries(EXTRA_CMDS)) if (k.startsWith(v)) seen.set(k, { alias: k, desc: d });
  for (const s of lisp.globals.keys()) if (s.name.startsWith('C:' + v)) seen.set(s.name, { alias: s.name.slice(2), desc: 'LISP komutu' });
  acItems = [...seen.values()].sort((a, b) => a.alias.length - b.alias.length || a.alias.localeCompare(b.alias)).slice(0, 8);
  acSel = 0;
  if (!acItems.length) { acBox.classList.add('hidden'); return; }
  acBox.replaceChildren(...acItems.map((it, i) => h('div', { class: 'ac-item' + (i === acSel ? ' sel' : ''), onmousedown: (e) => { e.preventDefault(); $('#cmdInput').value = it.alias; acBox.classList.add('hidden'); $('#cmdForm').requestSubmit(); } }, h('b', {}, it.alias), h('span', {}, it.desc))));
  acBox.classList.remove('hidden');
}
$('#cmdInput').addEventListener('input', updateAutocomplete);
$('#cmdInput').addEventListener('blur', () => setTimeout(() => acBox.classList.add('hidden'), 150));
$('#cmdInput').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { $('#cmdInput').value = ''; acBox.classList.add('hidden'); editor.cancel(); $('#cmdInput').blur(); }
  if (e.key === ' ' && !$('#cmdInput').value.trim()) { e.preventDefault(); editor.enter(); }
  const acOpen = !acBox.classList.contains('hidden') && acItems.length;
  if (acOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault(); acSel = (acSel + (e.key === 'ArrowDown' ? 1 : acItems.length - 1)) % acItems.length;
    [...acBox.children].forEach((c, i) => c.classList.toggle('sel', i === acSel)); return;
  }
  if (acOpen && e.key === 'Tab') { e.preventDefault(); $('#cmdInput').value = acItems[acSel].alias; acBox.classList.add('hidden'); return; }
  if (!acOpen && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && cmdHistory.length) {
    e.preventDefault();
    histIdx = Math.max(-1, Math.min(cmdHistory.length - 1, histIdx + (e.key === 'ArrowUp' ? 1 : -1)));
    $('#cmdInput').value = histIdx >= 0 ? cmdHistory[histIdx] : '';
  }
  if (e.key === 'Enter') { const typed = $('#cmdInput').value.trim().toUpperCase(); if (acOpen && typed !== acItems[acSel].alias && !COMMANDS[typed] && !EXT.commands[typed]) $('#cmdInput').value = acItems[acSel].alias; acBox.classList.add('hidden'); pushHistory($('#cmdInput').value); }
});

// ---------- Klavye ----------
const typing = () => { const a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable); };
let spaceUsedForPan = false;
window.addEventListener('keydown', (e) => {
  if ($('#dlg').open) return;
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); openDialog(); return; }
  if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); saveDxf(e.shiftKey); return; }
  if (ctrl && e.key.toLowerCase() === 'p') { e.preventDefault(); plotDialog(); return; }
  const cmdEmpty = document.activeElement?.id === 'cmdInput' && !document.activeElement.value;
  if (typing() && !(cmdEmpty && ctrl && ['z', 'y'].includes(e.key.toLowerCase()))) return;
  if (ctrl && e.key.toLowerCase() === 'z') { e.preventDefault(); editor.run(e.shiftKey ? 'redo' : 'undo'); return; }
  if (ctrl && e.key.toLowerCase() === 'y') { e.preventDefault(); editor.run('redo'); return; }
  if (ctrl && e.key.toLowerCase() === 'a') { e.preventDefault(); editor.selectAll(); return; }
  if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); showTab('find'); $('#findInput')?.focus(); return; }
  if (e.key === 'Escape') { editor.cancel(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { if (editor.sel.size) editor.run('erase'); e.preventDefault(); return; }
  if (e.key === 'Enter') { editor.enter(); return; }
  if (e.key === 'F3') { e.preventDefault(); toggles.osnap.set(!toggles.osnap.get()); refreshToggles(); toast('OSNAP ' + (editor.osnap ? 'açık' : 'kapalı')); return; }
  if (e.key === 'F7') { e.preventDefault(); toggles.grid.set(!toggles.grid.get()); refreshToggles(); return; }
  if (e.key === 'F10') { e.preventDefault(); toggles.polar.set(!toggles.polar.get()); refreshToggles(); toast(`POLAR ${editor.polar ? 'açık' : 'kapalı'} (artım ${editor.polarInc || 15}°)`); return; }
  if (e.key === 'F11') { e.preventDefault(); toggles.otrack.set(!toggles.otrack.get()); refreshToggles(); toast('OTRACK ' + (editor.otrack ? 'açık' : 'kapalı')); return; }
  if (e.key === 'F12') { e.preventDefault(); toggles.dyn.set(!toggles.dyn.get()); refreshToggles(); return; }
  if (e.key === 'F8') { e.preventDefault(); toggles.ortho.set(!toggles.ortho.get()); refreshToggles(); toast('ORTHO ' + (editor.ortho ? 'açık' : 'kapalı')); return; }
  if (e.key === ' ') { e.preventDefault(); if (!app.spaceDown) { app.spaceDown = true; spaceUsedForPan = false; $('#canvasWrap').classList.add('panning'); } return; }
  if (!ctrl && !e.altKey && e.key.length === 1 && /[\p{L}\d@.,<\-]/u.test(e.key)) {
    $('#cmdInput').focus(); // yazmaya başlayınca komut satırına yönlendir
  }
});
window.addEventListener('keyup', (e) => {
  if (e.key === ' ' && app.spaceDown) {
    app.spaceDown = false;
    $('#canvasWrap').classList.toggle('panning', editor.tool?.name === 'pan');
    if (!spaceUsedForPan && !typing()) editor.enter();
  }
});
canvas.addEventListener('pointermove', () => { if (app.spaceDown && editor.drag?.kind === 'pan') spaceUsedForPan = true; });
canvas.tabIndex = 0;

// ---------- Dosya açma ----------
let worker = null, reqId = 0;
const pending = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./parser.worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (ev) => { const p = pending.get(ev.data.id); if (p) { pending.delete(ev.data.id); ev.data.ok ? p.res(ev.data) : p.rej(new Error(ev.data.error)); } };
  worker.onerror = (ev) => { for (const p of pending.values()) p.rej(new Error(ev.message || 'Ayrıştırıcı hatası')); pending.clear(); worker = null; };
  return worker;
}
function parse(name, buffer) {
  const id = ++reqId;
  return new Promise((res, rej) => {
    pending.set(id, { res, rej });
    getWorker().postMessage({ id, name, buffer }, [buffer]);
  });
}

function busy(on, text = 'Yükleniyor…') { $('#busy').classList.toggle('on', on); $('#busyText').textContent = text; }

async function confirmDiscard() {
  if (!doc.dirty) return true;
  return confirmDialog('Kaydedilmemiş değişiklikler var', 'Mevcut çizimdeki değişiklikler kaybolacak. Devam edilsin mi?', 'Devam et');
}

async function openBuffer(name, buffer, path = null) {
  if (!/\.(dwg|dxf)$/i.test(name)) { toast('Yalnızca .dwg ve .dxf dosyaları desteklenir', true); return; }
  if (!(await confirmDiscard())) return;
  busy(true, `${name} açılıyor… (${(buffer.byteLength / 1048576).toFixed(1)} MB)`);
  const t0 = performance.now();
  try {
    const res = await parse(name, buffer);
    busy(true, 'Çizim hazırlanıyor…');
    await new Promise((r) => setTimeout(r, 16));
    editor.cancel(true);
    editor.sel.clear();
    doc.load(res.db, name);
    app.version = res.db.version || '';
    app.fileName = name; app.filePath = path; app.savePath = null;
    pushRecent(path);
    editor.currentLayer = doc.layers.has('0') ? '0' : [...doc.layers.keys()][0];
    $('#empty').classList.add('hidden');
    renderer.zoomExtents();
    renderLayers(); renderProps(); updateStatus(); updateTitle();
    toast(`${name} açıldı — ${doc.items.size.toLocaleString('tr-TR')} nesne, ${doc.layers.size} katman (${((performance.now() - t0) / 1000).toFixed(1)} sn)`);
  } catch (err) {
    console.error(err);
    toast(`Dosya açılamadı: ${err.message}`, true);
  } finally { busy(false); }
}

async function openFile(file) { await openAny(file.name, await file.arrayBuffer()); }

/** Uzantıya göre yönlendirme: DWG/DXF aç, PDF/CSV içe aktar, LSP yükle, SCR çalıştır */
async function openAny(name, buffer, path = null) {
  const ext = (name.match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
  if (ext === 'dwg' || ext === 'dxf') return openBuffer(name, buffer, path);
  if (ext === 'vcad') return openVcad(name, buffer, path);
  if (['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'].includes(ext)) return attachImage(name, buffer, ext);
  const text = () => decodeText(buffer);
  if (ext === 'lsp') return loadLispFile(name, text(), true);
  if (ext === 'dcl') { lispHost.vfs.set(name, text()); lispHost.onVfsChange(); toast(`${name} diyalog dosyası LISP sanal klasörüne eklendi`); return; }
  if (ext === 'scr') return runScript(name, text());
  if (ext === 'csv' || ext === 'txt') return importCoords(name, text());
  if (ext === 'pdf') return importPdfFile(name, buffer);
  toast('Desteklenmeyen dosya: ' + name, true);
}
function decodeText(buffer) {
  const u8 = new Uint8Array(buffer);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { return new TextDecoder('windows-1254').decode(u8); }
}
function ensureDrawing() { if (!app.fileName) newDrawing(); }

async function importPdfFile(name, buffer) {
  const res0 = await openDlg((f, resolve, close) => {
    const page = h('input', { type: 'number', min: '1', step: '1', value: '1' });
    const sc = h('input', { type: 'number', min: '0', step: 'any', value: '1' });
    const txt = h('input', { type: 'checkbox', checked: true }), fills = h('input', { type: 'checkbox', checked: true });
    const ly = h('input', { value: 'PDF' });
    f.append(h('h2', {}, 'PDF içe aktar — ' + name),
      h('div', { class: 'row' }, h('label', {}, 'Sayfa', page), h('label', {}, 'Ölçek (PDF 1:N ise N)', sc)),
      h('label', {}, 'Katman adı', ly),
      h('label', { class: 'chk' }, txt, 'Yazıları TEXT olarak al'), h('label', { class: 'chk' }, fills, 'Dolguları SOLID tarama olarak al'),
      h('p', { class: 'muted' }, 'Yalnız vektörel PDF içeriği alınır; taranmış (resim) PDF çizgiye dönüştürülmez. Uzunluklar: PDF punto → mm × ölçek. Çizim birimi mm değilse otomatik çevrilir.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ page: +page.value || 1, scale: +sc.value || 1, text: txt.checked, fills: fills.checked, layer: ly.value || 'PDF' }); close(); } }, 'İçe aktar')));
  });
  if (!res0) return;
  ensureDrawing();
  busy(true, 'PDF çözümleniyor…');
  try {
    const r = await importPdf(buffer, { ...res0, units: doc.units });
    if (!r.entities.length) { toast('PDF sayfasında vektörel çizim bulunamadı (taranmış PDF olabilir)', true); return; }
    doc.addEntities(`PDF içe aktar: ${name}`, r.entities);
    renderLayers(); renderer.zoomExtents();
    toast(`${name} s.${r.page}/${r.pages}: ${r.entities.length} nesne (${r.texts} yazı) eklendi`);
  } catch (err) { console.error(err); toast('PDF içe aktarılamadı: ' + err.message, true); } finally { busy(false); }
}

async function importCoords(name, text) {
  const res0 = await openDlg((f, resolve, close) => {
    const swap = h('input', { type: 'checkbox' }), lbl = h('input', { type: 'checkbox', checked: true });
    const hh = h('input', { type: 'number', step: 'any', value: String(app.textHeight || 1) });
    const ly = h('input', { value: 'NOKTALAR' });
    const preview = h('pre', { class: 'result', style: 'max-height:140px;overflow:auto' }, text.split(/\r?\n/).slice(0, 8).join('\n'));
    f.append(h('h2', {}, 'Koordinat içe aktar — ' + name), preview,
      h('label', { class: 'chk' }, swap, 'İlk sütun Y (sağa), ikinci X (yukarı) — jeodezik sıra'), h('label', { class: 'chk' }, lbl, 'Nokta no / açıklama yaz'),
      h('div', { class: 'row' }, h('label', {}, 'Yazı yüksekliği', hh), h('label', {}, 'Katman', ly)),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ swapXY: swap.checked, labels: lbl.checked, h: +hh.value || 1, layer: ly.value || 'NOKTALAR' }); close(); } }, 'İçe aktar')));
  });
  if (!res0) return;
  ensureDrawing();
  const r = importPoints(text, res0);
  if (!r.count) { toast('Koordinat satırı bulunamadı', true); return; }
  doc.addEntities(`Koordinat: ${name}`, r.entities);
  renderLayers(); renderer.zoomExtents();
  toast(`${r.count} nokta eklendi`);
}

async function openDialog() {
  if (desktop) {
    const f = await desktop.openFile();
    if (f) await openAny(f.name, f.data, f.path);
    return;
  }
  $('#fileInput').click();
}
$('#fileInput').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) openFile(f); e.target.value = ''; });
$('#emptyOpen').onclick = $('#emptyOpen2').onclick = () => openDialog();
$('#emptyNew').onclick = () => newDrawing();

function newDrawing() {
  doc.load({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [], header: { INSUNITS: 4 } }, 'Yeni çizim.dxf');
  app.fileName = 'Yeni çizim.dxf'; app.filePath = null; app.savePath = null;
  renderer.view = { cx: 0, cy: 0, s: 1 };
  renderer.zoomBox([0, 0, 420, 297]);
  $('#empty').classList.add('hidden');
  renderLayers(); renderProps(); updateStatus(); updateTitle();
}

// Sürükle-bırak
const wrap = $('#canvasWrap');
['dragenter', 'dragover'].forEach((ev) => wrap.addEventListener(ev, (e) => { e.preventDefault(); wrap.classList.add('dragover'); }));
['dragleave', 'drop'].forEach((ev) => wrap.addEventListener(ev, (e) => { e.preventDefault(); if (ev === 'dragleave' && wrap.contains(e.relatedTarget)) return; wrap.classList.remove('dragover'); }));
wrap.addEventListener('drop', async (e) => { for (const f of e.dataTransfer.files) await openFile(f); });

// ?file=https://... ile uzak dosya açma (CORS izin veriyorsa)
const qFile = new URLSearchParams(location.search).get('file');
if (qFile && /^https:\/\//i.test(qFile)) {
  busy(true, 'Dosya indiriliyor…');
  fetch(qFile).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
    .then((buf) => openBuffer(decodeURIComponent(qFile.split('/').pop().split('?')[0]), buf))
    .catch((err) => { busy(false); toast('Uzak dosya açılamadı: ' + err.message, true); });
}

// Masaüstü: dosya ilişkilendirme / komut satırından açma
desktop?.onOpenFile?.((f) => openAny(f.name, f.data, f.path));

// ---------- Kaydetme / dışa aktarma ----------
function baseName() { return (app.fileName || 'cizim').replace(/\.(dwg|dxf)$/i, ''); }
function download(name, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function saveBlob(name, data, type, filters) {
  if (desktop) {
    const bytes = typeof data === 'string' ? data : data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
    const p = await desktop.saveFile({ defaultName: name, data: bytes, filters });
    if (p) toast('Kaydedildi: ' + p);
    return p;
  }
  download(name, data, type);
  return name;
}
async function saveDxf(saveAs, format = app.dxfFormat || '2004') {
  if (!doc.items.size && !doc.dirty) { toast('Kaydedilecek çizim yok', true); return; }
  let txt;
  try { txt = format === 'r12' ? writeDxf(doc) : writeDxf2004(doc); }
  catch (err) { console.error(err); toast('DXF 2004 yazılamadı, R12 ile kaydediliyor: ' + err.message, true); txt = writeDxf(doc); }
  const def = /_rev$/i.test(baseName()) ? baseName() + '.dxf' : baseName() + '_rev.dxf';
  if (desktop) {
    const p = await desktop.saveFile({ defaultName: def, path: saveAs ? null : app.savePath, data: txt, filters: [{ name: format === 'r12' ? 'DXF (AutoCAD R12)' : 'DXF (AutoCAD 2004)', extensions: ['dxf'] }] });
    if (!p) return;
    app.savePath = p;
    toast(`Kaydedildi (DXF ${format === 'r12' ? 'R12' : '2004'}): ` + p);
  } else {
    download(def, txt, 'application/dxf');
    toast(`DXF ${format === 'r12' ? 'R12' : '2004'} indirildi: ` + def);
  }
  doc.dirty = false;
  updateTitle();
}
async function exportSvgFile() {
  const svg = exportSvg(doc, { darkBg: renderer.darkBg });
  if (desktop) { const p = await desktop.saveFile({ defaultName: baseName() + '.svg', data: svg, filters: [{ name: 'SVG', extensions: ['svg'] }] }); if (p) toast('Kaydedildi: ' + p); }
  else download(baseName() + '.svg', svg, 'image/svg+xml');
}
async function exportPng(currentView) {
  busy(true, 'Görüntü oluşturuluyor…');
  await new Promise((r) => setTimeout(r, 20));
  const c = renderImage(renderer, { view: currentView ? renderer.view : null, darkBg: renderer.darkBg });
  busy(false);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  if (desktop) { const p = await desktop.saveFile({ defaultName: baseName() + '.png', data: new Uint8Array(await blob.arrayBuffer()), filters: [{ name: 'PNG', extensions: ['png'] }] }); if (p) toast('Kaydedildi: ' + p); }
  else download(baseName() + '.png', blob);
}
function printDrawing() {
  if (!doc.items.size) { toast('Yazdırılacak çizim yok', true); return; }
  const c = renderImage(renderer, { maxPx: 5000, darkBg: false });
  if (desktop?.printImage) { desktop.printImage(c.toDataURL('image/png'), baseName()); return; }
  if (!printCanvas(c, baseName())) toast('Açılır pencere engellendi — tarayıcı izin vermeli', true);
}

// ---------- Durum / başlık ----------
function updateStatus() {
  const n = editor.sel.size;
  $('#stSel').textContent = n ? `${n} seçili` : `${doc.items.size.toLocaleString('tr-TR')} nesne`;
  $('#stFile').textContent = (app.fileName || '') + (doc.dirty ? ' •' : '');
  btnUndo.disabled = !doc.undoStack.length; btnRedo.disabled = !doc.redoStack.length;
}
function updateTitle() {
  if (typeof renderLayoutTabs === 'function' && layoutBar && layoutBar.classList.contains('hidden') === !!app.fileName) renderLayoutTabs();
  const t = `${app.fileName ? app.fileName + (doc.dirty ? ' •' : '') + ' — ' : ''}VoltCAD Viewer`;
  document.title = t;
  desktop?.setState?.({ title: t, dirty: doc.dirty });
  updateStatus();
}
doc.on((kind) => {
  if (kind === 'change') {
    for (const id of [...editor.sel]) if (!doc.items.has(id)) editor.sel.delete(id);
    renderer.request(); updateTitle(); renderLayerCounts(); renderProps();
    if (!$('#tab-symbols').classList.contains('hidden')) onSlChange?.();
  }
});
window.addEventListener('beforeunload', (e) => { if (doc.dirty && !desktop) { e.preventDefault(); e.returnValue = ''; } });

// ---------- Bildirim ----------
let toastTimer = 0;
function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg; t.classList.toggle('err', !!err); t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), err ? 6000 : 3500);
}

// ---------- Diyaloglar ----------
function openDlg(build) {
  const dlg = $('#dlg');
  dlg.replaceChildren();
  return new Promise((resolve) => {
    const form = h('form', { method: 'dialog' });
    build(form, resolve, () => dlg.close());
    dlg.append(form);
    dlg.onclose = () => resolve(null);
    dlg.showModal();
    form.querySelector('[autofocus]')?.focus();
  });
}
function confirmDialog(title, text, ok = 'Tamam') {
  return openDlg((f, resolve, close) => {
    f.append(h('h2', {}, title), h('p', { class: 'muted' }, text), h('div', { class: 'actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => { resolve(false); close(); } }, 'Vazgeç'),
      h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(true); close(); } }, ok)));
  }).then((v) => !!v);
}
function askText({ title, text, height, rotation }) {
  return openDlg((f, resolve, close) => {
    const ta = h('textarea', { rows: 3, autofocus: true, placeholder: 'Metin (çok satır için Enter; kaydetmek için Ctrl+Enter)' });
    ta.value = text || '';
    const hi = h('input', { type: 'number', step: 'any', min: '0', value: String(height) });
    const ro = h('input', { type: 'number', step: 'any', value: String(rotation || 0) });
    const ok = () => { resolve({ text: ta.value.replace(/\s+$/, ''), height: +hi.value || height, rotation: +ro.value || 0 }); close(); };
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ok(); } });
    f.append(h('h2', {}, title), ta,
      h('div', { class: 'row' }, h('label', {}, 'Yükseklik', hi), h('label', {}, 'Açı (°)', ro)),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), h('button', { class: 'btn primary', type: 'button', onclick: ok }, 'Tamam')));
  });
}

function askArray({ dx, dy }) {
  return openDlg((f, resolve, close) => {
    const rows = h('input', { type: 'number', min: '1', step: '1', value: '1' }), cols = h('input', { type: 'number', min: '1', step: '1', value: '3' });
    const ddx = h('input', { type: 'number', step: 'any', value: String(dx) }), ddy = h('input', { type: 'number', step: 'any', value: String(dy) });
    const ok = () => { resolve({ rows: Math.max(1, Math.round(+rows.value)), cols: Math.max(1, Math.round(+cols.value)), dx: +ddx.value, dy: +ddy.value }); close(); };
    f.append(h('h2', {}, 'Dikdörtgen dizi'),
      h('div', { class: 'row' }, h('label', {}, 'Satır', rows), h('label', {}, 'Sütun', cols)),
      h('div', { class: 'row' }, h('label', {}, 'Sütun aralığı (X)', ddx), h('label', {}, 'Satır aralığı (Y)', ddy)),
      h('p', { class: 'muted' }, 'Negatif aralık sola / aşağı yerleştirir.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), h('button', { class: 'btn primary', type: 'button', onclick: ok }, 'Oluştur')));
  });
}

function askName(title, value) {
  return openDlg((f, resolve, close) => {
    const inp = h('input', { autofocus: true, value: value || '' });
    const ok = () => { const v = inp.value.trim(); if (!v || /[<>\\/":;?*|=,`]/.test(v)) { toast('Geçersiz ad (< > / \\ " : ; ? * | = , kullanılamaz)', true); return; } resolve(v); close(); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    f.append(h('h2', {}, title), inp, h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), h('button', { class: 'btn primary', type: 'button', onclick: ok }, 'Tamam')));
  });
}

function askHatch({ scale }) {
  return openDlg((f, resolve, close) => {
    const pat = h('select', {}, ...Object.entries(HATCH_PATTERNS).map(([k, v]) => h('option', { value: k, selected: k === (app.hatchPattern || 'ANSI31') }, v.label)));
    const sc = h('input', { type: 'number', step: 'any', min: '0', value: String(scale) });
    const an = h('input', { type: 'number', step: 'any', value: '0' });
    const ok = () => { app.hatchPattern = pat.value; resolve({ pattern: pat.value, scale: +sc.value || scale, angle: +an.value || 0 }); close(); };
    f.append(h('h2', {}, 'Tarama'), h('label', {}, 'Desen', pat), h('div', { class: 'row' }, h('label', {}, 'Ölçek (çizgi aralığı = 3,175 × ölçek)', sc), h('label', {}, 'Açı (°)', an)),
      h('p', { class: 'muted' }, 'DXF kaydında desen çizgileri LINE, dolu tarama SOLID üçgenleri olarak yazılır (R12 biçiminde HATCH nesnesi yoktur).'),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), h('button', { class: 'btn primary', type: 'button', onclick: ok }, 'Tara')));
  });
}

// ---------- VoltCAD projesi (.vcad) ----------
function vcadData() { return doc.toNative({ panel: panelData, panels: panelProject, ucs: editor.ucs || null, view: renderer.view, app: 'VoltCAD', saved: new Date().toISOString() }); }
function vcadJson() { return JSON.stringify(vcadData()); }
async function saveVcad() {
  const name = baseName().replace(/_rev$/i, '') + '.vcad';
  const pack = encodeVcad(vcadData()); // gömülü resim varsa zip kapsayıcı, yoksa JSON (vcadfile.js)
  const p = await saveBlob(name, pack.data, pack.mime, [{ name: 'VoltCAD projesi', extensions: ['vcad'] }]);
  if (p) { doc.dirty = false; updateTitle(); toast('Proje kaydedildi: ' + p + (pack.zip ? ` (zip, ${pack.media} gömülü resim)` : '')); }
}
async function openVcad(name, buffer, path = null) {
  if (!(await confirmDiscard())) return;
  try {
    const pack = decodeVcad(isZip(buffer) ? buffer : decodeText(buffer)), o = pack.obj;
    if (o?.format !== 'voltcad') throw new Error('VoltCAD proje dosyası değil');
    const fromVer = vcadVersionOf(o);
    editor.cancel(true); editor.sel.clear();
    doc.loadNative(o, name);
    editor.setUcs(o.ucs || null);
    if (o.panels?.list?.length) setPanelProject(o.panels); else if (o.panel) setPanelProject({ list: [o.panel], cur: 0 });
    app.fileName = name; app.filePath = path; app.savePath = null; pushRecent(path);
    $('#empty').classList.add('hidden');
    if (o.view) { renderer.view = o.view; renderer.request(); } else renderer.zoomExtents();
    renderLayers(); renderProps(); updateStatus(); updateTitle();
    toast(`${name} açıldı — ${doc.items.size} nesne` + (fromVer < VCAD_VERSION ? ` (.vcad v${fromVer} → v${VCAD_VERSION} yükseltildi; kaydedince yeni sürümde yazılır)` : ''));
    if (pack.warnings.length) toast(pack.warnings.join(' · '), true);
  } catch (err) { toast('Proje açılamadı: ' + err.message, true); }
}

// ---------- Resim / taranmış PDF altlık ----------
async function imageDialog() {
  const accept = '.png,.jpg,.jpeg,.webp,.bmp,.gif,.pdf';
  if (desktop) { const f = await desktop.openFile([{ name: 'Resim / PDF', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'pdf'] }]); if (f) await attachImage(f.name, f.data, f.name.split('.').pop().toLowerCase()); return; }
  const f = await pickFile(accept); if (f) await attachImage(f.name, await f.arrayBuffer(), f.name.split('.').pop().toLowerCase());
}
async function attachImage(name, buffer, ext) {
  ensureDrawing();
  let src, w, hh, pxWorld = null;
  const unitMm = unitToMeter(doc.units) * 1000;
  if (ext === 'pdf') {
    const opt = await openDlg((f, resolve, close) => {
      const page = h('input', { type: 'number', min: '1', step: '1', value: '1' });
      const dpi = h('select', {}, ...[100, 150, 200, 300].map((d) => h('option', { value: String(d), selected: d === 150 }, `${d} dpi`)));
      const sc = h('input', { type: 'number', min: '0', step: 'any', placeholder: 'boş: iki noktayla yerleştir' });
      f.append(h('h2', {}, 'Taranmış PDF → altlık resim'), h('div', { class: 'row' }, h('label', {}, 'Sayfa', page), h('label', {}, 'Çözünürlük', dpi)),
        h('label', {}, 'PDF ölçeği 1:N (biliniyorsa gerçek boyutta yerleşir)', sc),
        h('p', { class: 'muted' }, 'Vektörel PDF için “PDF içe aktar” kullanın (çizgiye dönüştürür). Bu seçenek sayfayı resim olarak altlığa koyar.'),
        h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'),
          h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ page: +page.value || 1, dpi: +dpi.value, N: +sc.value || 0 }); close(); } }, 'Devam')));
    });
    if (!opt) return;
    busy(true, 'PDF sayfası resme dönüştürülüyor…');
    try {
      const pdfjs = await loadPdfjs();
      const pdf = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false }).promise;
      const page = await pdf.getPage(Math.min(opt.page, pdf.numPages));
      let scale = opt.dpi / 72;
      let vp = page.getViewport({ scale });
      const maxPx = 9000;
      if (Math.max(vp.width, vp.height) > maxPx) { scale *= maxPx / Math.max(vp.width, vp.height); vp = page.getViewport({ scale }); }
      const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      const cx = c.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: cx, viewport: vp, canvas: c }).promise;
      src = c.toDataURL('image/jpeg', 0.85); w = c.width; hh = c.height;
      if (opt.N) pxWorld = ((25.4 / 72) / scale * opt.N) / unitMm; // 1 piksel = 1/scale punto
    } catch (err) { toast('PDF resme dönüştürülemedi: ' + err.message, true); return; } finally { busy(false); }
  } else {
    const blob = new Blob([buffer], { type: ext === 'jpg' ? 'image/jpeg' : 'image/' + ext });
    src = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
    const img = new Image(); await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = src; });
    w = img.naturalWidth; hh = img.naturalHeight;
  }
  app.pendingImage = { src, w, h: hh, name, pxWorld };
  if (!doc.layers.has('ALTLIK')) { doc.addLayer('ALTLIK', '#808080'); renderLayers(); }
  editor.currentLayer = 'ALTLIK';
  editor.run('imageplace');
  toast(`${name}: ${w}×${hh} px — ${pxWorld ? 'sol alt köşeyi tıklayın (gerçek ölçek)' : 'sol alt köşe ve genişlik'}`);
}
app.imageDialog = imageDialog;
app.drawOrder = (where) => { if (!editor.sel.size) { toast('Önce nesne seçin', true); return; } doc.reorder([...editor.sel], where); toast(where === 'back' ? 'En alta gönderildi' : 'En üste getirildi'); };

// ---------- Aydınlatma (lümen yöntemi) ----------
const lightState = (() => { try { return { H: 3, wp: 0.85, susp: 0, E: 500, phi: 4000, P: 36, UF: 0.6, MF: 0.8, size: 0.6, sym: 'VC_ARMATUR_PANEL', ...JSON.parse(localStorage.getItem('voltcad.light') || '{}') }; } catch { return { H: 3, wp: 0.85, susp: 0, E: 500, phi: 4000, P: 36, UF: 0.6, MF: 0.8, size: 0.6, sym: 'VC_ARMATUR_PANEL' }; } })();
app.lightDialog = (ring) => {
  const st = lightState;
  const toM = unitToMeter(doc.units);
  let res = null;
  openDlg((f, resolve, close) => {
    const out = h('div', { class: 'result' });
    const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(st[k]), ...a, oninput: (e) => { st[k] = +e.target.value; upd(); } });
    const preset = h('select', { onchange: (e) => { const v = +e.target.value; if (v) { st.E = v; eIn.value = String(v); } upd(); } }, ...LUX_PRESETS.map(([l, v]) => h('option', { value: String(v), selected: v === st.E }, v ? `${l} — ${v} lx` : l)));
    const eIn = inp('E');
    const symSel = h('select', { onchange: (e) => { st.sym = e.target.value; } }, ...['VC_ARMATUR_PANEL', 'VC_ARMATUR_LINEER', 'VC_SPOT', 'VC_PROJEKTOR'].map((n) => h('option', { value: n, selected: n === st.sym }, SYMBOLS.find((s) => s.name === n)?.label || n)));
    const g = h('div', { class: 'prop-grid' });
    const add = (l, el) => g.append(h('label', {}, l), el);
    add('Mahal türü', preset); add('Hedef Ē [lx]', eIn);
    add('Tavan yüksekliği H [m]', inp('H')); add('Çalışma düzlemi [m]', inp('wp')); add('Sarkma [m]', inp('susp'));
    add('Armatür akısı Φ [lm]', inp('phi')); add('Armatür gücü [W]', inp('P'));
    add('Kullanım faktörü UF', inp('UF', { step: '0.01' })); add('Bakım faktörü MF', inp('MF', { step: '0.01' }));
    add('Armatür', symSel); add('Sembol boyu [m]', inp('size', { step: '0.05' }));
    function upd() {
      try { localStorage.setItem('voltcad.light', JSON.stringify(st)); } catch { /* yok say */ }
      res = lumenCalc({ ring, toM, ...st });
      out.replaceChildren(
        h('div', {}, `A = ${fmt(res.A, 2)} m²   (${fmt(res.Lm, 2)} × ${fmt(res.Wm, 2)} m dış ölçü)   hm = ${fmt(res.hm, 2)} m   k = ${fmt(res.k, 2)}`),
        h('div', {}, `N = E·A/(Φ·UF·MF) = ${fmt(res.Nreq, 2)} → `, h('b', {}, `${res.N} armatür`), `   yerleşim ${res.nx}×${res.ny} → ${res.n} adet`),
        h('div', {}, 'Ē = ', h('span', { class: res.Eavg >= st.E ? 'ok' : 'bad' }, `${fmt(res.Eavg, 0)} lx`), `   aralık ${fmt(res.sxm, 2)} × ${fmt(res.sym, 2)} m (aralık/hm = ${fmt(Math.max(res.sxm, res.sym) / res.hm, 2)})`),
        h('div', {}, `Toplam güç ${fmt(res.Ptot, 0)} W   ${fmt(res.wpm2, 2)} W/m²   ${fmt(res.wpm2_100lx, 2)} W/m²/100 lx`));
    }
    const place = () => {
      if (!res?.points.length) return;
      ensureSymbolBlock(doc, st.sym);
      const L = 'E-AYDINLATMA';
      if (!doc.layers.has(L)) doc.addLayer(L, '#ffff00');
      if (!doc.layers.has('E-HESAP')) doc.addLayer('E-HESAP', '#00ff7f');
      const sz = st.size / toM;
      const ents = res.points.map(([x, y]) => ({ type: 'INSERT', layer: L, colorIndex: 256, name: st.sym, insertionPoint: { x, y, z: 0 }, xScale: sz, yScale: sz, zScale: sz, rotation: 0, columnCount: 1, rowCount: 1 }));
      let cx = 0, cy = 0; for (let i = 0; i < ring.length; i += 2) { cx += ring[i]; cy += ring[i + 1]; } cx /= ring.length / 2; cy /= ring.length / 2;
      const th = 0.18 / toM;
      ents.push({ type: 'MTEXT', layer: 'E-HESAP', colorIndex: 256, insertionPoint: { x: cx, y: cy, z: 0 }, textHeight: th, rectWidth: 0, attachmentPoint: 5, rotation: 0, lineSpacing: 1,
        text: [`A=${fmt(res.A, 1)} m²  Ē=${fmt(res.Eavg, 0)} lx (hedef ${st.E})`, `${res.n} × ${fmt(st.phi, 0)} lm / ${fmt(st.P, 0)} W  UF=${st.UF} MF=${st.MF}`, `${fmt(res.wpm2, 1)} W/m²`].join('\\P') });
      doc.addEntities(`Aydınlatma: ${res.n} armatür`, ents);
      renderLayers();
      toast(`${res.n} armatür yerleştirildi — Ē ≈ ${fmt(res.Eavg, 0)} lx`);
      resolve(true); close();
    };
    f.append(h('h2', {}, 'Aydınlatma hesabı (lümen yöntemi)'), g, out,
      h('p', { class: 'note' }, 'UF; armatürün fotometrik verisi, oda indeksi (k) ve tavan/duvar/zemin yansıtmalarına göre üretici UF tablosundan alınmalıdır. Hedef değerler tipiktir; TS EN 12464-1 ve proje şartnamesiyle doğrulayın. Yöntem ortalama aydınlık düzeyi verir; düzgünlük ve kamaşma (UGR) için fotometrik hesap (ör. DIALux/Relux) gerekir.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat'), h('button', { class: 'btn primary', type: 'button', onclick: place }, 'Armatürleri yerleştir')));
    upd();
  });
};

// ---------- Paftalar (layout) ----------
const layoutBar = h('div', { class: 'layout-tabs hidden', id: 'layoutTabs' });
$('#canvasWrap').append(layoutBar);
app.inLayout = false;
function layoutLimits(L, pd) {
  let b = pd.extents(false);
  const add = (x0, y0, x1, y1) => { b = b ? [Math.min(b[0], x0), Math.min(b[1], y0), Math.max(b[2], x1), Math.max(b[3], y1)] : [x0, y0, x1, y1]; };
  for (const vp of L.viewports) add(vp.viewportCenter.x - vp.width / 2, vp.viewportCenter.y - vp.height / 2, vp.viewportCenter.x + vp.width / 2, vp.viewportCenter.y + vp.height / 2);
  if (L.min && L.max && L.max.x > L.min.x && L.max.y > L.min.y) {
    const lim = [L.min.x, L.min.y, L.max.x, L.max.y];
    // sınırlar içeriği kapsıyorsa kâğıt olarak sınırları kullan
    if (!b || (lim[0] <= b[0] + 1e-6 && lim[1] <= b[1] + 1e-6 && lim[2] >= b[2] - 1e-6 && lim[3] >= b[3] - 1e-6)) return lim;
  }
  return b || [0, 0, 420, 297];
}
function setLayout(i) {
  if (i < 0) { app.inLayout = false; app.layoutIndex = -1; renderer.layout = null; }
  else {
    const L = doc.layouts[i];
    const pd = doc.paperDoc(L);
    if (!pd._voltSub) { pd._voltSub = true; pd.on((k) => { if (k === 'change') { doc.dirty = true; for (const id of [...editor.sel]) if (!pd.items.has(id)) editor.sel.delete(id); renderer.request(); updateTitle(); renderProps(); } }); }
    app.inLayout = true; app.layoutIndex = i;
    renderer.layout = { name: L.name, paperDoc: pd, viewports: L.viewports, limits: layoutLimits(L, pd) };
    editor.cancel(true); editor.sel.clear();
  }
  renderLayoutTabs();
  renderer.zoomExtents();
  app.prompt(app.inLayout ? `Pafta: ${doc.layouts[i].name} — ${doc.layouts[i].viewports.length} pencere (MV: yeni pencere, pencereye çift tık: ölçek/merkez)` : 'Komut:');
  renderProps(); updateStatus();
}
function renderLayoutTabs() {
  const ls = doc.layouts || [];
  layoutBar.classList.toggle('hidden', !app.fileName);
  layoutBar.replaceChildren(h('button', { class: 'ltab' + (!app.inLayout ? ' active' : ''), onclick: () => setLayout(-1) }, 'Model'),
    ...ls.map((L, i) => h('button', { class: 'ltab' + (app.inLayout && app.layoutIndex === i ? ' active' : ''), title: `${L.viewports.length} pencere`, onclick: () => setLayout(i) }, L.name)),
    h('button', { class: 'ltab', title: 'Yeni pafta (LAYOUTNEW)', onclick: () => app.layoutNew() }, '+'));
}
doc.on((k) => { if (k === 'load') { renderer.layout = null; app.inLayout = false; app.layoutIndex = -1; renderLayoutTabs(); } });

// ---------- PUBLISH: tüm paftalar tek PDF ----------
function paperFor(w, h) {
  const land = w >= h;
  const [W, H] = land ? [Math.max(w, h), Math.min(w, h)] : [Math.min(w, h), Math.max(w, h)];
  for (const k of ['A4', 'A3', 'A2', 'A1', 'A0']) { const [a, b] = PAPERS[k]; if (a >= Math.max(W, H) - 0.5 && b >= Math.min(W, H) - 0.5) return { paper: k, landscape: land }; }
  return { paper: 'A0', landscape: land };
}
async function publishLayouts() {
  const ls = doc.layouts || [];
  if (!ls.length) { toast('Çizimde pafta (layout) yok — model için Ctrl+P kullanın', true); return; }
  busy(true, `${ls.length} pafta PDF'e aktarılıyor…`);
  try {
    const pages = ls.map((L) => {
      const pd = doc.paperDoc(L);
      const lim = layoutLimits(L, pd);
      const pf = paperFor(lim[2] - lim[0], lim[3] - lim[1]);
      const unitMm = unitToMeter(doc.units) * 1000;
      const fits = (lim[2] - lim[0]) * unitMm <= PAPERS[pf.paper][0] + 0.5;
      return { doc: pd, opts: { ...pf, window: lim, scaleN: fits ? 1 : null, margin: 0, noFrame: true, mono: plotState.mono, lineMm: plotState.lineMm, useLw: plotState.useLw, layout: { viewports: L.viewports, modelDoc: doc }, title: null } };
    });
    const bytes = await plotPdfMulti(pages, baseName());
    await saveBlob(`${baseName()}_paftalar.pdf`, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
    toast(`${ls.length} sayfalık PDF hazır`);
  } catch (err) { console.error(err); toast('PUBLISH başarısız: ' + err.message, true); } finally { busy(false); }
}
app.publish = publishLayouts;

// ---------- DIMSTYLE ----------
app.dimStyleDialog = () => openDlg((f, resolve, close) => {
  const s = { txt: 0, asz: 0, prec: doc.units === 4 ? 0 : 2, aprec: 0, dsep: ',', tick: false, lfac: 1, suffix: '', ...(app.dimStyle || {}) };
  const num = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(s[k] ?? ''), ...a, oninput: (e) => { s[k] = +e.target.value; } });
  const dsep = h('select', { onchange: (e) => { s.dsep = e.target.value; } }, h('option', { value: ',', selected: s.dsep === ',' }, 'Virgül (12,5)'), h('option', { value: '.', selected: s.dsep === '.' }, 'Nokta (12.5)'));
  const tick = h('input', { type: 'checkbox', checked: s.tick, onchange: (e) => { s.tick = e.target.checked; } });
  const suf = h('input', { value: s.suffix, placeholder: 'örn. " mm" veya " m"', oninput: (e) => { s.suffix = e.target.value; } });
  const save = (applyAll) => {
    app.dimStyle = { ...s, txt: s.txt > 0 ? s.txt : 0, asz: s.asz > 0 ? s.asz : 0 };
    savePrefs();
    if (applyAll) {
      const ids = [...doc.items.entries()].filter(([, it]) => it.e.type === 'DIMENSION' && it.e._native).map(([id]) => id);
      const p = editor.dimProps();
      doc.modifyIds('Ölçü stilini uygula', ids, (e) => Object.assign(e, p));
      toast(`${ids.length} ölçü güncellendi`);
    }
    resolve(true); close();
  };
  f.append(h('h2', {}, 'Ölçü stili (DIMSTYLE)'),
    h('div', { class: 'row' }, h('label', {}, 'Yazı yüksekliği (0 = otomatik)', num('txt')), h('label', {}, 'Ok boyu (0 = yazı kadar)', num('asz'))),
    h('div', { class: 'row' }, h('label', {}, 'Ondalık hane (doğrusal)', num('prec', { step: '1', min: '0', max: '6' })), h('label', {}, 'Ondalık hane (açısal)', num('aprec', { step: '1', min: '0', max: '4' }))),
    h('div', { class: 'row' }, h('label', {}, 'Ondalık ayırıcı', dsep), h('label', {}, 'Ölçek katsayısı (DIMLFAC)', num('lfac'))),
    h('div', { class: 'row' }, h('label', {}, 'Sonek', suf), h('label', { class: 'chk', style: 'margin-top:18px' }, tick, 'Ok yerine eğik çizgi (mimari)')),
    h('p', { class: 'muted' }, 'Örnek: çizim mm, ölçüler metre yazılsın → katsayı 0,001, hane 2, sonek " m".'),
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'),
      h('button', { class: 'btn', type: 'button', onclick: () => save(true) }, 'Kaydet + mevcut ölçülere uygula'), h('button', { class: 'btn primary', type: 'button', onclick: () => save(false) }, 'Kaydet')));
});

// ---------- TABLE ----------
app.tableDialog = () => openDlg((f, resolve, close) => {
  const rows = h('input', { type: 'number', min: '1', step: '1', value: '4' }), cols = h('input', { type: 'number', min: '1', step: '1', value: '3' });
  const th = editor.defaultTextHeight();
  const tH = h('input', { type: 'number', step: 'any', value: String(+(app.textHeight || th).toPrecision(3)) });
  const cw = h('input', { type: 'number', step: 'any', value: String(+((app.textHeight || th) * 12).toPrecision(3)) });
  const data = h('textarea', { rows: 6, placeholder: 'Excel\'den kopyalayıp yapıştırın (sekme veya ; ile ayrılmış). Boş bırakılırsa satır × sütun boş tablo.' });
  const go = () => {
    const txt = data.value.replace(/\r/g, '').trim();
    let grid = txt ? txt.split('\n').map((l) => l.split(/\t|;/)) : Array.from({ length: Math.max(1, +rows.value) }, () => Array(Math.max(1, +cols.value)).fill(''));
    const nc = Math.max(...grid.map((r) => r.length));
    grid = grid.map((r) => [...r, ...Array(nc - r.length).fill('')]);
    resolve(true); close();
    app.pendingTable = { grid, h: +tH.value || th, w: +cw.value || th * 12 };
    editor.run('tableplace');
  };
  f.append(h('h2', {}, 'Tablo'), h('div', { class: 'row' }, h('label', {}, 'Satır', rows), h('label', {}, 'Sütun', cols)),
    h('div', { class: 'row' }, h('label', {}, 'Yazı yüksekliği', tH), h('label', {}, 'Sütun genişliği (en az)', cw)), data,
    h('p', { class: 'muted' }, 'Sütun genişlikleri içeriğe göre büyütülür; ilk satır başlık kabul edilir. Tablo blok olarak eklenir (düzenlemek için X ile parçalayın).'),
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), h('button', { class: 'btn primary', type: 'button', onclick: go }, 'Yerleştir')));
});
app.placeTable = (p) => {
  const T = app.pendingTable; if (!T) return;
  const { grid, h: th } = T;
  const nc = grid[0].length;
  const widths = Array.from({ length: nc }, (_, j) => Math.max(T.w * 0.5, ...grid.map((r) => textWidthApprox(r[j], th) + th * 1.2)));
  const rh = th * 2;
  const ents = [];
  const L = (x1, y1, x2, y2) => ents.push({ type: 'LINE', layer: '0', colorIndex: 0, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
  const W = widths.reduce((s, v) => s + v, 0), H = rh * grid.length;
  for (let i = 0; i <= grid.length; i++) L(0, -i * rh, W, -i * rh);
  let x = 0; for (let j = 0; j <= nc; j++) { L(x, 0, x, -H); if (j < nc) x += widths[j]; }
  L(0, -rh + rh * 0.06, W, -rh + rh * 0.06);
  grid.forEach((r, i) => { let cx = 0; r.forEach((s, j) => { if (s) ents.push({ type: 'TEXT', layer: '0', colorIndex: 0, text: String(s).trim(), startPoint: { x: cx + th * 0.5, y: -i * rh - rh / 2 }, endPoint: { x: cx + th * 0.5, y: -i * rh - rh / 2 }, textHeight: th, rotation: 0, xScale: 1, halign: 0, valign: 2 }); cx += widths[j]; }); });
  let k = 1; while (doc.blocks.has('TABLO_' + k)) k++;
  const name = 'TABLO_' + k;
  doc.blocks.set(name, { name, basePoint: { x: 0, y: 0, z: 0 }, entities: ents });
  doc.addEntities('Tablo', [{ type: 'INSERT', ...editor.newEntityProps(), name, insertionPoint: { x: p[0], y: p[1], z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 }]);
  toast(`${grid.length} × ${nc} tablo eklendi (${name})`);
};
function textWidthApprox(s, h) { return String(s ?? '').length * h * 0.85; }

// ---------- XATTACH (dış referans) ----------
app.xattach = async () => {
  ensureDrawing();
  let f;
  if (desktop) { const r = await desktop.openFile([{ name: 'DWG / DXF', extensions: ['dwg', 'dxf'] }]); if (!r) return; f = { name: r.name, data: r.data }; }
  else { const x = await pickFile('.dwg,.dxf'); if (!x) return; f = { name: x.name, data: await x.arrayBuffer() }; }
  busy(true, `${f.name} referans olarak okunuyor…`);
  try {
    const res = await parse(f.name, f.data);
    const db = res.db;
    const base = f.name.replace(/\.(dwg|dxf)$/i, '').replace(/[|<>\\/":;?*=,`]/g, '_');
    const ln = (l) => `${base}|${l || '0'}`;
    const bn = (b) => `${base}|${b}`;
    const ms = (db.blocks || []).find((b) => /^\*model_space$/i.test(b.name))?.handle;
    const ren = (e) => {
      const x = structuredClone(e);
      x.layer = x.layer === '0' ? '0' : ln(x.layer);
      if ((x.type === 'INSERT' || x.type === 'DIMENSION') && x.name) x.name = bn(x.name);
      if (x.attribs) x.attribs = x.attribs.map(ren);
      return x;
    };
    for (const L of db.layers || []) {
      if (L.name === '0') continue;
      const col = L.colorIndex >= 1 && L.colorIndex <= 255 ? ACI[L.colorIndex] : '#ffffff';
      if (!doc.layers.has(ln(L.name))) doc.addLayer(ln(L.name), col, { off: !!L.off, frozen: !!L.frozen, lt: (L.lineType || '').toUpperCase() });
    }
    for (const b of db.blocks || []) { if (/^\*(model|paper)_space/i.test(b.name)) continue; doc.blocks.set(bn(b.name), { name: bn(b.name), basePoint: b.basePoint, entities: (b.entities || []).map(ren) }); }
    const ents = (db.entities || []).filter((e) => !e.isInPaperSpace && e.type !== 'VIEWPORT' && (!ms || !e.ownerBlockRecordSoftId || e.ownerBlockRecordSoftId === ms)).map(ren);
    const name = `XREF_${base}`;
    // tabloda tanımsız ama kullanılan katmanlar
    const used = new Set();
    const scan = (list) => { for (const x of list) { if (x.layer) used.add(x.layer); if (x.attribs) scan(x.attribs); } };
    scan(ents); for (const b of db.blocks || []) if (!/^\*(model|paper)_space/i.test(b.name)) scan(doc.blocks.get(bn(b.name))?.entities || []);
    for (const l of used) if (!doc.layers.has(l)) doc.addLayer(l, '#ffffff');
    doc.blocks.set(name, { name, basePoint: { x: 0, y: 0, z: 0 }, entities: ents, _xref: { file: f.name, time: Date.now() } });
    renderLayers();
    app.activeSymbol = name; app.blockScale = 1;
    editor.run('symbol:' + name);
    toast(`${f.name}: ${ents.length} nesne referans blok "${name}" olarak hazır — ekleme noktasını seçin (orijine koymak için 0,0)`);
  } catch (err) { toast('Referans okunamadı: ' + err.message, true); } finally { busy(false); }
};

// ---------- Komut takma adları (PGP benzeri) ----------
app.aliases = (() => { try { return JSON.parse(localStorage.getItem('voltcad.aliases') || '{}'); } catch { return {}; } })();
app.aliasDialog = () => openDlg((f, resolve, close) => {
  const ta = h('textarea', { rows: 12, spellcheck: false, style: 'font-family:ui-monospace,Consolas,monospace' });
  ta.value = Object.entries(app.aliases).map(([a, c]) => `${a},*${c}`).join('\n') || '; Örnek:\n; CC,*COPY\n; KK,*TRIM\n; SY,*BLOKSAY';
  const ok = () => {
    const map = {};
    for (const line of ta.value.split(/\r?\n/)) { const m = line.trim().match(/^([^;,\s]+)\s*,\s*\*?\s*([^\s;]+)/); if (m) map[m[1].toUpperCase()] = m[2].toUpperCase(); }
    app.aliases = map;
    try { localStorage.setItem('voltcad.aliases', JSON.stringify(map)); } catch { /* yok say */ }
    toast(`${Object.keys(map).length} takma ad kaydedildi`);
    resolve(true); close();
  };
  f.append(h('h2', {}, 'Komut takma adları (acad.pgp biçimi)'), h('p', { class: 'muted' }, 'Her satır: TAKMAAD,*KOMUT — LISP c: komutları da hedef olabilir. ; ile başlayan satırlar yorumdur.'), ta,
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), h('button', { class: 'btn primary', type: 'button', onclick: ok }, 'Kaydet')));
});

// ---------- Görünüm pencereleri ve yeni pafta ----------
const unitMmModel = () => unitToMeter(doc.units) * 1000;
/** Paftadaki antetin ÖLÇEK alanını pencere ölçeklerinden günceller (alan boşsa ya da önceden otomatik yazıldıysa) */
function updateTitleScale(L) {
  const pd = L._doc || (L === doc.layouts[app.layoutIndex] ? editor.doc : null);
  const list = pd ? pd.order.map((id) => ({ it: pd.items.get(id), e: pd.items.get(id).e })) : L.entities.map((e) => ({ e }));
  const txt = scaleText(L.viewports, unitMmModel());
  for (const { e, it } of list) {
    if (e.type !== 'INSERT' || e.name !== TB_NAME) continue;
    const a = (e.attribs || []).find((x) => x.tag === 'OLCEK');
    if (!a) continue;
    const cur = typeof a.text === 'object' ? a.text.text : a.text;
    if (cur && cur !== e._autoScale) continue;
    if (typeof a.text === 'object') a.text.text = txt; else a.text = txt;
    e._autoScale = txt;
    if (it) pd._build(it);
  }
  renderer.request();
}
/** Pafta pencerelerinde değişikliği geri alınabilir yap: mutate() öncesi/sonrası anlık görüntü */
function vpChange(label, mutate) {
  const L = doc.layouts[app.layoutIndex];
  if (!L) { mutate(); return; }
  const snap = () => L.viewports.map((v) => ({ ref: v, st: structuredClone(v) }));
  const restore = (sn) => { L.viewports.length = 0; for (const { ref, st } of sn) { for (const k of Object.keys(ref)) delete ref[k]; Object.assign(ref, structuredClone(st)); L.viewports.push(ref); } renderer.request(); };
  const before = snap();
  mutate();
  const after = snap();
  editor.doc.commit(label, [], { undo: () => restore(before), redo: () => restore(after) });
  updateTitleScale(L);
  doc.dirty = true; renderer.request(); updateTitle();
}
app.addViewport = async (vp) => {
  const ext = doc.extents() || [0, 0, 1000, 1000];
  const fitN = Math.max(((ext[2] - ext[0]) * unitMmModel()) / vp.width, ((ext[3] - ext[1]) * unitMmModel()) / vp.height);
  const std = [1, 2, 5, 10, 20, 25, 50, 75, 100, 200, 250, 500, 1000, 2000, 5000];
  const N = std.find((s) => s >= fitN) || Math.ceil(fitN);
  vp.displayCenter = { x: (ext[0] + ext[2]) / 2, y: (ext[1] + ext[3]) / 2 };
  vp.viewHeight = (vp.height * N) / unitMmModel();
  vp.targetPoint = { x: 0, y: 0, z: 0 };
  vpChange('Görünüm penceresi', () => doc.layouts[app.layoutIndex].viewports.push(vp));
  doc.dirty = true; renderer.request(); updateTitle();
  toast(`Pencere eklendi — ölçek 1:${N} (çift tıklayarak değiştirin)`);
};
app.viewportDialog = (vp) => openDlg((f, resolve, close) => {
  const N0 = (vp.viewHeight * unitMmModel()) / vp.height;
  const sc = h('input', { type: 'number', step: 'any', min: '0', value: String(+N0.toPrecision(6)) });
  const cx = h('input', { type: 'number', step: 'any', value: String(+vp.displayCenter.x.toFixed(3)) }), cy = h('input', { type: 'number', step: 'any', value: String(+vp.displayCenter.y.toFixed(3)) });
  const apply = () => { const N = +sc.value; vpChange('Pencere ölçeği', () => { if (N > 0) vp.viewHeight = (vp.height * N) / unitMmModel(); vp.displayCenter = { x: +cx.value, y: +cy.value }; }); renderer.request(); updateTitle(); resolve(true); close(); };
  const del = () => { const L = doc.layouts[app.layoutIndex]; vpChange('Pencere sil', () => { const i = L.viewports.indexOf(vp); if (i >= 0) L.viewports.splice(i, 1); }); renderer.request(); resolve(true); close(); toast('Pencere silindi'); };
  const fit = () => { const ext = doc.extents(); if (!ext) return; cx.value = String(+((ext[0] + ext[2]) / 2).toFixed(3)); cy.value = String(+((ext[1] + ext[3]) / 2).toFixed(3)); };
  f.append(h('h2', {}, 'Görünüm penceresi'), h('p', { class: 'muted' }, `Boyut: ${fmt(vp.width, 1)} × ${fmt(vp.height, 1)} (kâğıt birimi, mm)`),
    h('label', {}, 'Ölçek 1:N  (N)', sc), h('div', { class: 'row' }, h('label', {}, 'Model merkezi X', cx), h('label', {}, 'Model merkezi Y', cy)),
    h('button', { class: 'btn small', type: 'button', onclick: fit }, 'Merkezi model sınırlarına al'),
    h('div', { class: 'actions' }, h('button', { class: 'btn danger', type: 'button', onclick: del }, 'Pencereyi sil'), h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), h('button', { class: 'btn primary', type: 'button', onclick: apply }, 'Uygula')));
});
app.insertTitleBlock = () => {
  if (!app.inLayout) { toast('ANTET pafta sekmesinde çalışır (LAYOUTNEW ile yeni pafta da oluşturabilirsiniz)', true); return; }
  const L = doc.layouts[app.layoutIndex], pd = editor.doc;
  const [x0, y0, x1, y1] = layoutLimits(L, pd);
  const meta = panelProject.meta || {};
  const ents = frameEntities(doc, x1 - x0, y1 - y0, { PROJE: meta.project || baseName(), YER: meta.location || '', YAPI_SAHIBI: meta.owner || '', MUELLIF: meta.author || '', PAFTA_ADI: L.name, PAFTA_NO: String(app.layoutIndex + 1).padStart(2, '0'), TARIH: new Date().toLocaleDateString('tr-TR'), OLCEK: scaleText(L.viewports, unitMmModel()), REV: '0' });
  for (const e of ents) transformEntity(e, translate(x0, y0));
  pd.addEntities('Antet', ents);
  toast('Çerçeve ve antet eklendi — alanları Özellik panelinden düzenleyin');
};
app.layoutNew = () => openDlg((f, resolve, close) => {
  const nm = h('input', { value: `PAFTA-${String((doc.layouts?.length || 0) + 1).padStart(2, '0')}` });
  const paper = h('select', {}, ...Object.keys(PAPERS).map((k) => h('option', { value: k, selected: k === 'A3' }, `${k} (${PAPERS[k][0]}×${PAPERS[k][1]} mm)`)));
  const orient = h('select', {}, h('option', { value: '1', selected: true }, 'Yatay'), h('option', { value: '0' }, 'Dikey'));
  const title = h('input', { value: baseName() });
  const ok = () => {
    let [W, H] = PAPERS[paper.value]; if (orient.value === '0') [W, H] = [H, W];
    const meta = panelProject.meta || {};
    const ents = frameEntities(doc, W, H, { PROJE: title.value || meta.project || '', YER: meta.location || '', YAPI_SAHIBI: meta.owner || '', MUELLIF: meta.author || '', PAFTA_ADI: nm.value, PAFTA_NO: String((doc.layouts?.length || 0) + 1).padStart(2, '0'), TARIH: new Date().toLocaleDateString('tr-TR'), KAGIT: `${paper.value} ${orient.value === '0' ? 'dikey' : 'yatay'}`, REV: '0' });
    doc.layouts = doc.layouts || [];
    doc.layouts.push({ name: nm.value || 'PAFTA', tab: doc.layouts.length + 1, min: { x: 0, y: 0 }, max: { x: W, y: H }, entities: ents, viewports: [] });
    doc.dirty = true;
    resolve(true); close();
    setLayout(doc.layouts.length - 1);
    toast('Yeni pafta oluşturuldu — MV ile görünüm penceresi ekleyin');
  };
  f.append(h('h2', {}, 'Yeni pafta'), h('label', {}, 'Ad', nm), h('div', { class: 'row' }, h('label', {}, 'Kâğıt', paper), h('label', {}, 'Yön', orient)), h('label', {}, 'Antet başlığı', title),
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), h('button', { class: 'btn primary', type: 'button', onclick: ok }, 'Oluştur')));
});

// ---------- Sayı sorma + dinamik blok oluşturma ----------
app.askNumber = (title, value) => openDlg((f, resolve, close) => {
  const inp = h('input', { type: 'number', step: 'any', value: String(value), autofocus: true });
  const ok = () => { resolve(+inp.value); close(); };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
  f.append(h('h2', {}, title), inp, h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), h('button', { class: 'btn primary', type: 'button', onclick: ok }, 'Tamam')));
});
app.dynBlockDialog = () => openDlg((f, resolve, close) => {
  const names = [...doc.blocks.keys()].filter((n) => !n.startsWith('*') && !doc.blocks.get(n)._vis && !doc.blocks.get(n)._derived).sort((a, b) => a.localeCompare(b, 'tr'));
  const nm = h('input', { value: 'DIN_BLOK_' + (([...doc.blocks.keys()].filter((n) => n.startsWith('DIN_BLOK_')).length) + 1) });
  const rows = names.map((n) => { const cb = h('input', { type: 'checkbox' }); const lbl = h('input', { value: SYMBOLS.find((s) => s.name === n)?.label || n, style: 'width:180px' }); return { n, cb, lbl, el: h('div', { class: 'row' }, h('label', { class: 'chk', style: 'margin:0;flex:0 0 220px' }, cb, n), lbl) }; });
  const ok = () => {
    const st = rows.filter((r) => r.cb.checked).map((r) => [r.lbl.value || r.n, r.n]);
    if (st.length < 2) { toast('En az iki blok seçin', true); return; }
    if (doc.blocks.has(nm.value)) { toast('Bu adda blok var', true); return; }
    makeVisibilityBlock(doc, nm.value, st);
    resolve(true); close();
    app.activeSymbol = nm.value; app.blockScale = 1; editor.run('symbol:' + nm.value);
    toast(`"${nm.value}" dinamik bloğu: ${st.length} görünürlük durumu — yerleştirin, durumu Özellik panelinden seçin`);
  };
  f.append(h('h2', {}, 'Dinamik blok (görünürlük durumları)'), h('label', {}, 'Blok adı', nm), h('p', { class: 'muted' }, 'Her seçilen blok bir görünürlük durumu olur (ad değiştirilebilir). Sembol kütüphanesi bloklarını kullanmak için önce çizime bir kez ekleyin.'),
    h('div', { style: 'max-height:40vh;overflow:auto;display:flex;flex-direction:column;gap:4px' }, ...(rows.length ? rows.map((r) => r.el) : [h('div', { class: 'muted' }, 'Çizimde blok yok.')])),
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), h('button', { class: 'btn primary', type: 'button', onclick: ok }, 'Oluştur')));
});

// ---------- 3B görünüm ----------
let v3 = null, v3wrap = null;
app.toggle3D = async (force) => {
  const on = force ?? !(v3wrap && !v3wrap.classList.contains('hidden'));
  if (!on) { v3wrap?.classList.add('hidden'); app.in3D = false; toast('2B görünüm'); return; }
  if (app.inLayout) setLayout(-1);
  busy(true, '3B görünüm hazırlanıyor…');
  try {
    const { Viewer3D } = await import('./view3d.js');
    if (!v3wrap) {
      v3wrap = h('div', { class: 'view3d-wrap' });
      const bar = h('div', { class: 'view3d-bar' },
        ...[['iso', 'İzometrik'], ['isoNE', 'İzo KD'], ['top', 'Üst'], ['front', 'Ön'], ['back', 'Arka'], ['right', 'Sağ'], ['left', 'Sol']].map(([k, l]) => h('button', { class: 'btn small', onclick: () => v3.view(k) }, l)),
        h('button', { class: 'btn small', onclick: () => { v3.build(doc); } }, 'Yenile'),
        h('button', { class: 'btn small primary', onclick: () => app.toggle3D(false) }, '2B'));
      v3wrap.append(bar);
      $('#canvasWrap').append(v3wrap);
      v3 = new Viewer3D(v3wrap, renderer);
    }
    v3wrap.classList.remove('hidden');
    app.in3D = true;
    v3.resize();
    const st = v3.build(doc);
    toast(`3B: ${st.faces} yüz, ${st.segs} çizgi parçası${st.solids ? ` — ${st.solids} 3DSOLID/REGION gösterilemedi (ACIS verisi okunamıyor)` : ''}. Döndür: sol tık, kaydır: sağ tık, yakınlaştır: teker`);
  } catch (err) { console.error(err); toast('3B görünüm açılamadı: ' + err.message, true); } finally { busy(false); }
};

// ---------- Ölçekli PDF / yazdırma ----------
const plotState = { paper: 'A3', landscape: true, scale: 'fit', mono: true, lineMm: 0.18, useLw: true, area: 'extents', window: null, project: '', drawing: '', author: '' };
function plotDialog() {
  if (!doc.items.size) { toast('Yazdırılacak çizim yok', true); return; }
  const st = plotState;
  if (!st.drawing) st.drawing = baseName();
  openDlg((f, resolve, close) => {
    const paper = h('select', {}, ...Object.keys(PAPERS).map((k) => h('option', { value: k, selected: k === st.paper }, `${k} (${PAPERS[k][0]}×${PAPERS[k][1]} mm)`)));
    const orient = h('select', {}, h('option', { value: '1', selected: st.landscape }, 'Yatay'), h('option', { value: '0', selected: !st.landscape }, 'Dikey'));
    const scales = ['fit', 1, 2, 5, 10, 20, 25, 50, 75, 100, 200, 250, 500, 1000, 2000];
    const scale = h('select', {}, ...scales.map((s) => h('option', { value: String(s), selected: String(st.scale) === String(s) }, s === 'fit' ? 'Kâğıda sığdır' : `1:${s}`)));
    if (app.inLayout) { st.area = 'layout'; st.scale = 1; }
    else if (st.area === 'layout') st.area = 'extents';
    const area = h('select', {}, ...(app.inLayout ? [h('option', { value: 'layout', selected: true }, `Pafta: ${renderer.layout.name}`)] : []), h('option', { value: 'extents', selected: st.area === 'extents' }, 'Tüm çizim'), h('option', { value: 'view', selected: st.area === 'view' }, 'Mevcut görünüm'),
      h('option', { value: 'window', selected: st.area === 'window' }, st.window ? 'Seçilen pencere ✓' : 'Pencere seç…'));
    const mono = h('input', { type: 'checkbox', checked: st.mono });
    const uselw = h('input', { type: 'checkbox', checked: st.useLw });
    const lw = h('input', { type: 'number', step: '0.01', min: '0.05', value: String(st.lineMm) });
    const proj = h('input', { value: st.project, placeholder: 'Proje adı' }), drw = h('input', { value: st.drawing }), auth = h('input', { value: st.author, placeholder: 'Çizen / kontrol' });
    const info = h('p', { class: 'muted' });
    const read = () => { Object.assign(st, { paper: paper.value, landscape: orient.value === '1', scale: scale.value === 'fit' ? 'fit' : +scale.value, area: area.value, mono: mono.checked, useLw: uselw.checked, lineMm: +lw.value || 0.18, project: proj.value, drawing: drw.value, author: auth.value }); };
    const winOf = () => st.area === 'layout' && renderer.layout ? renderer.layout.limits : st.area === 'view' ? renderer.viewRect() : st.area === 'window' && st.window ? st.window : doc.extents();
    const upd = () => {
      read();
      const win = winOf();
      if (!win) { info.textContent = ''; return; }
      let [PW, PH] = PAPERS[st.paper]; if (!st.landscape) [PW, PH] = [PH, PW];
      const unitMm = unitToMeter(doc.units) * 1000;
      const w = (win[2] - win[0]) * unitMm, hh = (win[3] - win[1]) * unitMm; // gerçek mm
      const availW = PW - 20, availH = PH - 38;
      const fitN = Math.max(w / availW, hh / availH);
      info.textContent = `Alan: ${fmt(w / 1000, 2)} × ${fmt(hh / 1000, 2)} m — sığdırma ölçeği ≈ 1:${fmt(fitN, 1)}` + (st.scale !== 'fit' && st.scale < fitN ? `  ⚠ 1:${st.scale} ölçeğinde çizim kâğıda sığmaz, kenarlar kırpılır.` : '');
    };
    [paper, orient, scale, area, mono, uselw, lw].forEach((el) => el.addEventListener('change', upd));
    area.addEventListener('change', () => {
      if (area.value === 'window') { read(); close(); resolve(null); editor.run('plotwin'); }
    });
    const go = async () => {
      read();
      const win = winOf();
      if (!win) return;
      resolve(true); close(); // modal açıkken indirme bağlantısı devre dışı kalır
      busy(true, 'PDF oluşturuluyor…');
      try {
        const lay = st.area === 'layout' && renderer.layout;
        const { bytes, scaleText } = await plotPdf(lay ? renderer.layout.paperDoc : doc, { layout: lay ? { viewports: renderer.layout.viewports, modelDoc: doc } : null, margin: lay ? 0 : undefined, noFrame: !!lay, window: win, paper: st.paper, landscape: st.landscape, scaleN: st.scale === 'fit' ? null : st.scale, mono: st.mono, lineMm: st.lineMm, useLw: st.useLw,
          title: lay ? null : { project: st.project, drawing: st.drawing, author: st.author, date: new Date().toLocaleDateString('tr-TR') } });
        const name = `${st.drawing || baseName()}_${st.paper}_${st.scale === 'fit' ? 'sigdir' : '1-' + st.scale}.pdf`;
        await saveBlob(name, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
        toast(`PDF hazır: ${st.paper} ${scaleText}`);
      } catch (err) { console.error(err); toast('PDF oluşturulamadı: ' + err.message, true); } finally { busy(false); }
    };
    f.append(h('h2', {}, 'Ölçekli PDF / yazdırma'),
      h('div', { class: 'row' }, h('label', {}, 'Kâğıt', paper), h('label', {}, 'Yön', orient)),
      h('div', { class: 'row' }, h('label', {}, 'Ölçek', scale), h('label', {}, 'Alan', area)),
      h('div', { class: 'row' }, h('label', {}, 'Çizgi kalınlığı (mm)', lw), h('div', {}, h('label', { class: 'chk' }, mono, 'Siyah-beyaz (monochrome)'), h('label', { class: 'chk' }, uselw, 'Nesne kalınlıklarını kullan'))),
      h('div', { class: 'section-title' }, 'Antet'),
      h('div', { class: 'row' }, proj, drw), auth, info,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat'), h('button', { class: 'btn primary', type: 'button', onclick: go }, 'PDF oluştur')));
    upd();
  });
}

// ---------- Pano cetveli / tek hat ----------
let panelProject = (() => {
  try { const p = JSON.parse(localStorage.getItem('voltcad.panels')); if (p?.list?.length) return p; } catch { /* yok say */ }
  try { const one = JSON.parse(localStorage.getItem('voltcad.panel')); if (one) return { list: [one], cur: 0 }; } catch { /* yok say */ }
  return { list: [newPanel()], cur: 0 };
})();
let panelData = panelProject.list[Math.min(panelProject.cur || 0, panelProject.list.length - 1)];
function setPanelProject(p) { panelProject = p; panelProject.cur = Math.min(p.cur || 0, p.list.length - 1); panelData = p.list[panelProject.cur]; savePanel(); }
const savePanel = () => { panelProject.cur = Math.max(0, panelProject.list.indexOf(panelData)); try { localStorage.setItem('voltcad.panels', JSON.stringify(panelProject)); } catch { /* yok say */ } };
/** Pano ve alt ağacındaki adlar (üst pano seçiminde döngüyü önlemek için) */
const panelDescendants = (name) => { const out = new Set([name]); let grow = true; while (grow) { grow = false; for (const p of panelProject.list) if (p.parent && out.has(p.parent) && !out.has(p.name)) { out.add(p.name); grow = true; } } return out; };
const projectResult = (pn) => { try { return computeProject(panelProject.list, panelProject.source).get(pn.name) || computePanel(pn); } catch { return computePanel(pn); } };
// ---------- Elektrik tesisat: devre (linye) atama ----------
const symPower = (() => { try { return JSON.parse(localStorage.getItem('voltcad.symPower')) || {}; } catch { return {}; } })();
const saveSymPower = () => { try { localStorage.setItem('voltcad.symPower', JSON.stringify(symPower)); } catch { /* yok say */ } };
const panelByName = (n) => panelProject.list.find((p) => p.name === n);
app.circuitAssign = async () => {
  let ids = [...editor.sel].filter((id) => isLoadSymbol(doc.items.get(id)?.e));
  if (!ids.length) {
    const got = await editor.askSelection('DEVRE — Devreye bağlanacak priz / armatür sembollerini seçin, Enter');
    if (!got) return; // Esc ile iptal
    ids = got.filter((id) => isLoadSymbol(doc.items.get(id)?.e));
  }
  if (!ids.length) { toast('Seçimde yük sembolü (priz, armatür) yok', true); return; }
  const ents = ids.map((id) => doc.items.get(id).e);
  const types = new Map();
  for (const e of ents) { const t = typeKey(e); const r = types.get(t.key) || { ...t, n: 0 }; r.n++; types.set(t.key, r); }
  // önerilen devre no: seçimdeki ortak değer ya da panonun bir sonraki boş numarası
  const common = (tag) => { const v = new Set(ents.map((e) => getAttr(e, tag) || '')); return v.size === 1 ? [...v][0] : ''; };
  const nextNo = (pn) => { const used = new Set([...pn.circuits.map((c) => String(c.no)), ...[...collectCircuits(doc).circuits.values()].filter((c) => c.pano === pn.name).map((c) => String(c.devre))]); let k = 1; while (used.has(String(k))) k++; return String(k); };
  const res = await openDlg((f, resolve, close) => {
    const pSel = h('select', {}, ...panelProject.list.map((p) => h('option', { value: p.name, selected: p.name === (common('PANO') || panelData.name) }, p.name)));
    const noIn = h('input', { value: common('DEVRE') || nextNo(panelByName(pSel.value) || panelData), style: 'width:80px' });
    const exist = h('select', { onchange: (e) => { if (e.target.value) noIn.value = e.target.value; } });
    const fillExist = () => { const pn = panelByName(pSel.value); exist.replaceChildren(h('option', { value: '' }, 'mevcut devreler…'), ...(pn?.circuits || []).map((c) => h('option', { value: String(c.no) }, `${c.no} — ${c.desc || ''} (${c.phase})`))); };
    pSel.onchange = () => { fillExist(); noIn.value = nextNo(panelByName(pSel.value)); };
    fillExist();
    const pw = new Map();
    const grid = h('div', { class: 'prop-grid' });
    for (const t of types.values()) {
      const cur = new Set(ents.filter((e) => typeKey(e).key === t.key).map((e) => getAttr(e, 'GUC') || ''));
      const v = cur.size === 1 && [...cur][0] ? [...cur][0] : symPower[t.key] ?? DEFAULT_POWER[t.cat] ?? '';
      const inp = h('input', { type: 'number', step: 'any', min: '0', value: String(v), placeholder: 'W girin' });
      pw.set(t.key, inp);
      grid.append(h('label', {}, `${t.label} × ${t.n} — güç [W/adet]`), inp);
    }
    const route = h('input', { type: 'checkbox', checked: true }), ortho = h('input', { type: 'checkbox', checked: true }), label = h('input', { type: 'checkbox', checked: true });
    const ok = () => {
      const missing = [...pw].filter(([, i]) => i.value === '');
      if (missing.length) { toast('Her sembol türü için güç girin (0 olabilir)', true); return; }
      if (!noIn.value.trim()) { toast('Devre numarası girin', true); return; }
      resolve({ pano: pSel.value, devre: noIn.value.trim(), power: new Map([...pw].map(([k, i]) => [k, +i.value])), route: route.checked, ortho: ortho.checked, label: label.checked });
      close();
    };
    f.append(h('h2', {}, `Devre ataması — ${ids.length} sembol`),
      h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, h('label', {}, 'Pano', pSel), h('label', {}, 'Devre no', noIn), h('label', {}, ' ', exist)),
      grid,
      h('p', { class: 'note' }, 'Güçler proje kabulüdür (priz için önerilen 300 W yaygın bir proje kabulüdür; şartnamenize göre değiştirin). Girilen değerler sembol türü için hatırlanır.'),
      h('label', { class: 'check' }, route, ' Linye güzergâhını çiz (panodan en yakın komşu sırasıyla)'),
      h('label', { class: 'check' }, ortho, ' Dik açılı güzergâh'), h('label', { class: 'check' }, label, ' Güzergâha devre etiketi yaz'),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), h('button', { class: 'btn primary', type: 'button', onclick: ok }, 'Ata')));
  });
  if (!res) return;
  for (const [k, v] of res.power) symPower[k] = v;
  saveSymPower();
  // sembollere öznitelik
  const ch = [];
  for (const id of ids) {
    const before = doc.items.get(id).e, e = structuredClone(before);
    ensureAttdefs(doc, e.name);
    setAttr(doc, e, 'PANO', res.pano); setAttr(doc, e, 'DEVRE', res.devre); setAttr(doc, e, 'GUC', res.power.get(typeKey(e).key));
    ch.push({ id, before: structuredClone(before), after: e });
  }
  const key = circuitKey(res.pano, res.devre);
  if (res.route) {
    let start = panelLocation(doc, res.pano);
    if (!start) {
      try {
        const p = await editor.ask('point', `DEVRE — ${res.pano} panosunun yerini gösterin (pano sembolüne tıklarsanız sembol ${res.pano} olarak etiketlenir)`);
        if (!p) return;
        start = [p[0], p[1]];
        const pid = editor.hitTest(p[0], p[1], editor.tol(10), (it) => it.e.type === 'INSERT' && symbolInfo(it.e.name)?.cat === 'pano');
        if (pid != null) {
          const pb = doc.items.get(pid).e, pe = structuredClone(pb);
          ensureAttdefs(doc, pe.name); setAttr(doc, pe, 'PANO', res.pano);
          // pano sembolünde devre numarası gösterilmez
          ch.push({ id: pid, before: structuredClone(pb), after: pe });
          start = [pe.insertionPoint.x, pe.insertionPoint.y];
        }
      } catch { return; }
    }
    // aynı devrenin eski güzergâhı ve etiketi silinir
    for (const id of doc.order) { const e = doc.items.get(id)?.e; if (e && ((e.type === 'LWPOLYLINE' && circuitOfRoute(doc, e) === key) || e._circuitLabel === key || (e.type === 'TEXT' && e.layer === LINYE_LAYER && (e.text || '').split(/\s/)[0] === key))) ch.push({ id, before: structuredClone(e), after: null }); }
    const all = collectCircuits(doc).circuits.get(key);
    const pts = [...new Map([...(all?.pts || []), ...ids.map((id) => { const e = doc.items.get(id).e; return [e.insertionPoint.x, e.insertionPoint.y]; })].map((p) => [p.join(','), p])).values()];
    const rp = routePoints(start, pts, res.ortho);
    if (!doc.layers.has(LINYE_LAYER)) doc.addLayer(LINYE_LAYER, '#ff5050');
    ch.push({ id: newEntityId(), before: null, after: { type: 'LWPOLYLINE', layer: LINYE_LAYER, colorIndex: 256, flag: 0, _circuit: key, vertices: rp.map(([x, y]) => ({ x, y, bulge: 0 })) } });
    if (res.label) {
      let bi = 1, bl = 0;
      for (let i = 1; i < rp.length; i++) { const L = Math.hypot(rp[i][0] - rp[i - 1][0], rp[i][1] - rp[i - 1][1]); if (L > bl) { bl = L; bi = i; } }
      const a = rp[bi - 1], b = rp[bi];
      let ang = Math.atan2(b[1] - a[1], b[0] - a[0]); if (ang > Math.PI / 2 || ang < -Math.PI / 2) ang += Math.PI;
      const hgt = app.textHeight || editor.defaultTextHeight();
      const pn = panelByName(res.pano), row = pn?.circuits.find((c) => String(c.no) === res.devre) || newCircuitDefaults(new Set([...types.values()].map((t) => t.cat)));
      ch.push({ id: newEntityId(), before: null, after: { type: 'TEXT', layer: LINYE_LAYER, colorIndex: 256, _circuitLabel: key, text: `${key}${row?.cable ? '  ' + row.cable : ''}`, startPoint: { x: (a[0] + b[0]) / 2 - Math.sin(ang) * hgt * -0.4, y: (a[1] + b[1]) / 2 + Math.cos(ang) * hgt * 0.4 }, endPoint: { x: (a[0] + b[0]) / 2 - Math.sin(ang) * hgt * -0.4, y: (a[1] + b[1]) / 2 + Math.cos(ang) * hgt * 0.4 }, textHeight: hgt, rotation: ang, xScale: 1, halign: 1, valign: 0 } });
    }
    toast(`Linye ${key}: ${fmt(polyLength(rp) * unitToMeter(doc.units), 1)} m güzergâh`);
  }
  doc.commit(`Devre ataması ${key}`, ch);
  // pano cetveline aktar
  const pn = panelByName(res.pano);
  if (pn) {
    const r = syncPanel(pn, doc, unitToMeter(doc.units), { extraPct: +pn.routeExtra || 0, vertical: +pn.vertical || 0 });
    savePanel();
    toast(`${key}: ${ids.length} sembol atandı${r.added.length ? ` — cetvele ${r.added.join(', ')} nolu devre eklendi` : ''}${r.changes.length ? ` — ${r.changes.join('; ')}` : ''}`);
  }
  renderLayers();
};

app.reportDialog = () => openDlg((f, resolve, close) => {
  const meta = panelProject.meta = panelProject.meta || {};
  if (!meta.date) meta.date = new Date().toLocaleDateString('tr-TR');
  const inp = (k, ph = '') => h('input', { value: meta[k] || '', placeholder: ph, oninput: (e) => { meta[k] = e.target.value; savePanel(); } });
  const note = h('textarea', { rows: 3, placeholder: 'İsteğe bağlı açıklama (kapakta yer alır)', oninput: (e) => { meta.note = e.target.value; savePanel(); } }, meta.note || '');
  const go = async () => {
    try {
      const bytes = await electricalReport(panelProject.list, meta, panelProject.source);
      resolve(true); close();
      await saveBlob(`${(meta.project || 'proje').replace(/[\\/:*?"<>|]+/g, '_')}_hesap_raporu.pdf`, bytes, 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
      toast('Hesap raporu oluşturuldu');
    } catch (err) { toast('Rapor oluşturulamadı: ' + err.message, true); }
  };
  f.append(h('h2', {}, 'Elektrik hesap raporu (PDF)'),
    h('p', { class: 'muted' }, `${panelProject.list.length} pano: ${panelProject.list.map((p) => p.name).join(', ')}. Rapor; genel kabuller, proje özeti, her pano için cetvel ve her devre için Ib, In, Iz′, %e, Zs bağıntılarının sayısal açılımını ve uygunsuzluk listesini içerir.`),
    h('div', { class: 'prop-grid' }, h('label', {}, 'Proje adı'), inp('project', 'örn. Yılmaz Konutu'), h('label', {}, 'Yer / ada-parsel'), inp('location'), h('label', {}, 'Yapı sahibi'), inp('owner'), h('label', {}, 'Hazırlayan'), inp('author', 'Ad Soyad, Elk. Müh., EMO sicil'), h('label', {}, 'Tarih'), inp('date')),
    note,
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), h('button', { class: 'btn primary', type: 'button', onclick: go }, 'PDF oluştur')));
});

function sourceDialog() {
  const src = panelProject.source = panelProject.source || { SkQ: '', Sr: '', uk: '', Pk: '', Ur: 400, c: 1.1 };
  const dlg = $('#dlg'); dlg.classList.add('wide');
  openDlg((f, resolve, close) => {
    const out = h('div');
    const inp = (k, ph = '') => h('input', { type: 'number', step: 'any', value: src[k] ?? '', placeholder: ph, oninput: (e) => { src[k] = e.target.value === '' ? '' : +e.target.value; upd(); } });
    const cSel = h('select', { onchange: (e) => { src.c = +e.target.value; upd(); } }, h('option', { value: '1.1', selected: +src.c !== 1.05 }, '1,10 (gerilim toleransı +%10)'), h('option', { value: '1.05', selected: +src.c === 1.05 }, '1,05 (gerilim toleransı +%6)'));
    function upd() {
      savePanel();
      let m;
      try { m = computeProject(panelProject.list, src); } catch (err) { out.replaceChildren(h('p', { class: 'bad' }, err.message)); return; }
      const S0 = m.scSource;
      if (!S0) { out.replaceChildren(h('p', { class: 'muted' }, 'Trafo gücü ve uk girildiğinde zincir hesaplanır. S"kQ boş bırakılırsa OG şebeke sonsuz güçlü kabul edilir.')); return; }
      const T = S0.T, mo = (v) => fmt(v * 1000, 3);
      const rows = panelProject.list.map((p) => { const r = m.get(p.name); const sc = r.sc; return h('tr', {}, h('td', {}, p.name), h('td', {}, p.parent || 'trafo'), h('td', { class: 'n' }, mo(sc.R)), h('td', { class: 'n' }, mo(sc.X)), h('td', { class: 'n' }, fmt(sc.Ik3 / 1000, 2)), h('td', { class: 'n' }, fmt(sc.kappa, 3)), h('td', { class: 'n' }, fmt(sc.ip / 1000, 2)), h('td', { class: 'n' }, +p.Ik3 > 0 ? `elle ${fmt(p.Ik3, 2)}` : 'zincir'), h('td', {}, h('span', { class: +p.Icn >= r.Ik3 ? 'ok' : 'bad' }, `Icn ${fmt(p.Icn, 1)} kA ${+p.Icn >= r.Ik3 ? '≥' : '<'} Ik3`))); });
      out.replaceChildren(
        h('div', { class: 'result' },
          h('div', {}, `Şebeke: ${S0.ZQ.Z ? `ZQ = c·Un²/S"kQ = ${mo(S0.ZQ.Z)} mΩ (RQ = ${mo(S0.ZQ.R)}, XQ = ${mo(S0.ZQ.X)} mΩ)` : 'sonsuz güçlü kabul (ZQ = 0)'}`),
          h('div', {}, `Trafo: Ir = ${fmt(T.Ir, 0)} A, ZT = ${mo(T.ZT)} mΩ, RT = ${mo(T.RT)} mΩ, XT = ${mo(T.XT)} mΩ, xT = ${fmt(T.xT, 4)}, KT = 0,95·c/(1+0,6·xT) = ${fmt(T.KT, 4)}`),
          h('div', {}, `Trafo AG barası: I"k3 = ${fmt(S0.bus.Ik3 / 1000, 2)} kA, R/X = ${fmt(S0.bus.rx, 3)}, κ = ${fmt(S0.bus.kappa, 3)}, ip = ${fmt(S0.bus.ip / 1000, 2)} kA`)),
        h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...['Pano', 'Beslendiği', 'Rk mΩ', 'Xk mΩ', 'I"k3 kA', 'κ', 'ip kA', 'Kullanılan', 'Kesme kapasitesi'].map((t) => h('th', {}, t)))), h('tbody', {}, ...rows)));
    }
    f.append(h('h2', {}, 'Kaynak ve trafo — IEC 60909 kısa devre zinciri'),
      h('div', { class: 'prop-grid' },
        h('label', {}, 'OG şebeke kısa devre gücü S"kQ [MVA] (dağıtım şirketinden; boş = sonsuz)'), inp('SkQ'),
        h('label', {}, 'Trafo anma gücü SrT [kVA]'), inp('Sr'), h('label', {}, 'Kısa devre gerilimi ukr [%]'), inp('uk'),
        h('label', {}, 'Yük kayıpları PkrT [kW] (etiket / katalog)'), inp('Pk'), h('label', {}, 'AG anma gerilimi [V]'), inp('Ur'), h('label', {}, 'Gerilim faktörü cmax (IEC 60909-0 Tablo 1)'), cSel),
      out,
      h('p', { class: 'note' }, 'IEC 60909-0 empedans yöntemi, uzak-jeneratör kısa devresi, en büyük akım: ZQ = c·Un²/S"kQ (XQ = 0,995·ZQ, RQ = 0,1·XQ), trafo KT düzeltmesi, kablolar 20 °C direnç ve panodaki x′ ile; I"k3 = c·Un/(√3·|Zk|), κ = 1,02 + 0,98·e^(−3R/X), ip = κ·√2·I"k3. Motor katkısı dikkate alınmaz. Panoda Ik3 elle girilmişse o değer kullanılır.'),
      h('div', { class: 'actions' }, h('span', { style: 'flex:1' }), h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat')));
    upd();
  }).then(() => { dlg.classList.remove('wide'); setTimeout(panelDialog, 0); });
}

function tccDialog(pn, r, row) {
  const up = mainDevice(pn, r.main), dn = { kind: 'MCB', curve: row.curve || 'B', In: row.InUsed };
  const dark = document.documentElement.dataset.theme !== 'light';
  const svg = tccSvg([{ dev: up, label: `Ana şalter ${up.kind === 'MCCB' ? 'MCCB ' + up.In + ' A' : up.curve + up.In}`, color: '#58a6ff' }, { dev: dn, label: `${row.no} ${dn.curve}${dn.In}`, color: '#f78166' }], { Ik: r.Ik, dark });
  const dlg = $('#dlg'); dlg.classList.add('wide');
  openDlg((f, resolve, close) => {
    const box = h('div', { style: 'overflow:auto' }); box.innerHTML = svg;
    f.append(h('h2', {}, `Zaman–akım: ${pn.name} ana şalter ↔ devre ${row.no} (${row.desc || ''})`), box,
      h('p', {}, levelText(row.sel) + (row.sel.overload ? '. Aşırı yük bölgesinde bantlar ayrık (1,45·In alt ≤ 1,13·In üst).' : '. Aşırı yük bölgesinde bantlar örtüşüyor.')),
      h('p', { class: 'note' }, 'Bantlar IEC 60898-1 / 60947-2 standart noktalarından oluşturulmuştur: düz çizgi en geç açma, kesikli çizgi en erken açma sınırı; noktalar arası log-log doğrusal birleştirilmiştir. Gerçek eğriler üreticiye özgüdür; kısmi seçicilikte Is üzerindeki akımlar için üretici seçicilik tablosu esas alınmalıdır.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => saveBlob(`TCC_${pn.name}_${row.no}.svg`, svg, 'image/svg+xml', [{ name: 'SVG', extensions: ['svg'] }]) }, 'SVG kaydet'), h('span', { style: 'flex:1' }), h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat')));
  }).then(() => { dlg.classList.remove('wide'); setTimeout(panelDialog, 0); });
}

app.showText = (title, text) => openDlg((f, resolve, close) => {
  const ta = h('textarea', { rows: 18, readonly: true, style: 'width:100%;font-family:ui-monospace,monospace;font-size:12px' }, text);
  f.append(h('h2', {}, title), ta, h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { navigator.clipboard?.writeText(text); toast('Panoya kopyalandı'); } }, 'Kopyala'), h('span', { style: 'flex:1' }), h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat')));
});

/** QSELECT: tür / katman / renk / blok adı / yazı içeriği ölçütüyle seçim (mevcut seçime ekle, içinden süz veya yeni) */
app.qselectDialog = () => openDlg((f, resolve, close) => {
  const d = editor.doc;
  const types = [...new Set([...d.items.values()].map((i) => i.e.type))].sort();
  const typ = h('select', {}, h('option', { value: '' }, '(tümü)'), ...types.map((t) => h('option', { value: t }, t)));
  const lay = h('select', {}, h('option', { value: '' }, '(tümü)'), ...[...d.layers.keys()].sort((a, b) => a.localeCompare(b, 'tr')).map((n) => h('option', { value: n }, n)));
  const color = h('input', { type: 'number', placeholder: 'ACI renk no (boş: tümü)', min: '0', max: '256' });
  const blk = h('input', { placeholder: 'blok adı (* joker)' });
  const txt = h('input', { placeholder: 'yazı/öznitelik içeriği (içerir)' });
  const mode = h('select', {}, h('option', { value: 'new' }, 'Yeni seçim'), h('option', { value: 'add' }, 'Mevcut seçime ekle'), h('option', { value: 'within' }, 'Mevcut seçimin içinden süz'));
  const wild = (pat, s) => new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i').test(s);
  const ok = () => {
    const base = mode.value === 'within' ? [...editor.sel] : [...d.items.keys()];
    const out = base.filter((id) => {
      const e = d.items.get(id)?.e; if (!e) return false;
      if (typ.value && e.type !== typ.value) return false;
      if (lay.value && e.layer !== lay.value) return false;
      if (color.value !== '' && (e.colorIndex ?? 256) !== +color.value) return false;
      if (blk.value && !(e.type === 'INSERT' && wild(blk.value, e.name))) return false;
      if (txt.value) { const q = txt.value.toLocaleLowerCase('tr'); const all = [e.text, ...(e.attribs || []).map((a) => (typeof a.text === 'object' ? a.text.text : a.text))].filter(Boolean).join(' ').toLocaleLowerCase('tr'); if (!all.includes(q)) return false; }
      return true;
    });
    if (mode.value !== 'add') editor.sel.clear();
    for (const id of out) editor.sel.add(id);
    editor.selectionChanged(); renderer.request();
    toast(`${out.length} nesne seçildi`);
    resolve(true); close();
  };
  f.append(h('h2', {}, 'Hızlı seçim (QSELECT)'), h('div', { class: 'prop-grid' }, h('label', {}, 'Nesne türü'), typ, h('label', {}, 'Katman'), lay, h('label', {}, 'Renk'), color, h('label', {}, 'Blok adı'), blk, h('label', {}, 'İçerik'), txt, h('label', {}, 'Uygulama'), mode),
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), h('button', { class: 'btn primary', type: 'button', onclick: ok }, 'Seç')));
});

/** LAYMRG: seçilen katmanlardaki nesneleri hedef katmana taşır ve kaynak katmanları siler (geri alınabilir nesne değişikliği) */
app.layerMergeDialog = () => openDlg((f, resolve, close) => {
  const d = editor.doc;
  const names = [...doc.layers.keys()].sort((a, b) => a.localeCompare(b, 'tr'));
  const box = h('div', { style: 'max-height:40vh;overflow:auto;display:grid;grid-template-columns:1fr 1fr;gap:2px 12px' });
  const checks = names.map((n) => { const c = h('input', { type: 'checkbox', value: n }); box.append(h('label', { class: 'check' }, c, ' ' + n)); return c; });
  const tgt = h('select', {}, ...names.map((n) => h('option', { value: n, selected: n === '0' }, n)));
  const ok = () => {
    const src = checks.filter((c) => c.checked && c.value !== tgt.value).map((c) => c.value);
    if (!src.length) { toast('Kaynak katman seçin', true); return; }
    const set = new Set(src), ch = [];
    for (const [id, it] of d.items) if (set.has(it.e.layer)) { const a = structuredClone(it.e); a.layer = tgt.value; ch.push({ id, before: structuredClone(it.e), after: a }); }
    // bloklardaki nesneler de hedefe taşınır
    for (const b of doc.blocks.values()) for (const be of b.entities || []) if (set.has(be.layer)) be.layer = tgt.value;
    if (ch.length) d.commit(`Katman birleştir → ${tgt.value}`, ch);
    for (const n of src) if (n !== '0' && n !== 'Defpoints') doc.layers.delete(n);
    doc.rebuildAll?.(); renderLayers(); renderer.request();
    toast(`${src.length} katman ${tgt.value} katmanına birleştirildi (${ch.length} nesne)`);
    resolve(true); close();
  };
  f.append(h('h2', {}, 'Katman birleştir (LAYMRG)'), h('p', { class: 'muted' }, 'İşaretli katmanlardaki tüm nesneler (bloklar dahil) hedef katmana taşınır, kaynak katmanlar silinir.'), box, h('label', {}, 'Hedef katman', tgt),
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), h('button', { class: 'btn primary', type: 'button', onclick: ok }, 'Birleştir')));
});

function boqDialog() {
  const b = projectBoq(panelProject.list, doc, panelProject.source);
  const dlg = $('#dlg');
  dlg.classList.add('wide');
  openDlg((f, resolve, close) => {
    const body = h('tbody');
    let grp = null;
    for (const r of b.rows) {
      if (r.grp !== grp) { grp = r.grp; body.append(h('tr', {}, h('th', { colspan: '4', style: 'text-align:left' }, grp))); }
      body.append(h('tr', {}, h('td', {}, r.item), h('td', { class: 'n' }, r.qty.toLocaleString('tr-TR', { maximumFractionDigits: 1 })), h('td', {}, r.unit), h('td', { class: 'muted' }, r.note || '')));
    }
    f.append(h('h2', {}, 'Metraj / keşif özeti'),
      h('p', { class: 'muted' }, `${panelProject.list.length} pano (${panelProject.list.map((p) => p.name).join(', ')}) ve çizimdeki bloklar`),
      h('div', { style: 'overflow:auto;max-height:55vh' }, h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...['Kalem', 'Miktar', 'Birim', 'Not'].map((t) => h('th', {}, t)))), body)),
      ...b.notes.map((n) => h('p', { class: 'note' }, n)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => saveBlob('metraj.csv', boqCsv(b), 'text/csv', [{ name: 'CSV', extensions: ['csv'] }]) }, 'CSV (Excel)'),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); if (!doc.items.size && !app.fileName) newDrawing(); app.panelPlaceMode = 'boq'; editor.run('panelplace'); } }, 'Çizime tablo olarak yerleştir')));
  }).then(() => dlg.classList.remove('wide'));
}
function panelDialog() {
  const pn = panelData;
  const dlg = $('#dlg');
  dlg.classList.add('wide');
  openDlg((f, resolve, close) => {
    const sumBox = h('div', { class: 'result', style: 'margin-top:8px' });
    const body = h('tbody');
    const num = (obj, k, w = 60, step = 'any') => h('input', { type: 'number', step, value: String(obj[k] ?? ''), style: `width:${w}px`, oninput: (e) => { obj[k] = e.target.value === '' ? '' : +e.target.value; refresh(); } });
    const txt = (obj, k, w = 120) => h('input', { value: obj[k] ?? '', style: `width:${w}px`, oninput: (e) => { obj[k] = e.target.value; refresh(); } });
    const selc = (obj, k, opts, w = 58) => { const s = h('select', { style: `width:${w}px`, onchange: (e) => { obj[k] = e.target.value; refresh(); } }); for (const o of opts) s.append(h('option', { value: o, selected: String(obj[k]) === o }, o)); return s; };
    const cableFromS = (c) => { c.cable = cableName(c); };
    const cells = [];
    function rows() {
      body.replaceChildren();
      cells.length = 0;
      pn.circuits.forEach((c, i) => {
        const sIn = h('select', { style: 'width:70px', onchange: (e) => { c.S = +e.target.value; cableFromS(c); rows(); refresh(); } });
        for (const s of [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240]) sIn.append(h('option', { value: String(s), selected: +c.S === s }, String(s).replace('.', ',')));
        const inSel = h('select', { style: 'width:66px', onchange: (e) => { c.In = +e.target.value; refresh(); } }, h('option', { value: '0', selected: !c.In }, 'oto'));
        for (const r of [6, 10, 13, 16, 20, 25, 32, 40, 50, 63, 80, 100, 125]) inSel.append(h('option', { value: String(r), selected: +c.In === r }, String(r)));
        const Icell = h('td', { class: 'n' }), eCell = h('td', { class: 'n' }), cumCell = h('td', { class: 'n' }), zCell = h('td', { class: 'n' }), lCell = h('td', { class: 'n' }), sCell = h('td', { class: 'n' });
        const mSel = h('select', { style: 'width:52px', title: 'Döşeme şekli (boş: pano varsayılanı)', onchange: (e) => { c.method = e.target.value; refresh(); } }, h('option', { value: '', selected: !c.method }, '—'));
        for (const m of Object.keys(METHODS)) mSel.append(h('option', { value: m, selected: c.method === m, title: METHODS[m] }, m));
        cells.push({ c, Icell, eCell, cumCell, inSel, zCell, lCell, sCell });
        body.append(h('tr', {},
          h('td', {}, txt(c, 'no', 36)), h('td', {}, txt(c, 'desc', 150)), h('td', {}, selc(c, 'phase', ['L1', 'L2', 'L3', '3F'])),
          h('td', {}, num(c, 'P', 62)), h('td', {}, num(c, 'cos', 52, '0.01')), h('td', {}, num(c, 'L', 56)),
          h('td', {}, sIn), h('td', {}, txt(c, 'cable', 110)), h('td', {}, selc(c, 'curve', ['B', 'C', 'D'], 46)), h('td', {}, inSel),
          h('td', {}, h('input', { type: 'checkbox', checked: !!c.rcd, onchange: (e) => { c.rcd = e.target.checked; refresh(); } })),
          h('td', {}, mSel), h('td', {}, h('input', { type: 'number', step: 'any', value: c.Iz ? String(c.Iz) : '', placeholder: 'tablo', title: "Düzeltilmiş Iz' (A) — üretici tablosu, toprak altı veya Al iletken için. Boş: IEC tablosu", style: 'width:54px', oninput: (e) => { c.Iz = e.target.value === '' ? '' : +e.target.value; refresh(); } })), Icell, eCell, cumCell, zCell, lCell, sCell,
          h('td', {}, h('button', { class: 'btn small', type: 'button', title: 'Çizimden kablo güzergâhını seç: uzunluk L alanına yazılır, güzergâha etiket eklenir', onclick: () => { resolve(null); close(); pickRoute(i); } }, '⌖'),
            h('button', { class: 'btn small danger', type: 'button', title: 'Sil', onclick: () => { pn.circuits.splice(i, 1); rows(); refresh(); } }, '×'))));
      });
    }
    function refresh() {
      const r = projectResult(pn);
      r.rows.forEach((row, i) => {
        const c = cells[i]; if (!c) return;
        c.Icell.textContent = fmt(row.I, 1);
        c.eCell.replaceChildren(h('span', { class: row.pct <= pn.limit ? 'ok' : 'bad' }, fmt(row.pct, 2)));
        c.inSel.options[0].textContent = row.sug ? `oto (${row.sug})` : 'oto';
        c.inSel.style.borderColor = row.warnIn ? 'var(--danger)' : '';
        c.cumCell.replaceChildren(row.cum == null ? '—' : h('span', { class: +pn.limitTotal > 0 ? (row.cum <= +pn.limitTotal ? 'ok' : 'bad') : '', title: `Kaynaktan bu devrenin sonuna toplam gerilim düşümü: pano girişi %${fmt(r.cumFeed, 2)} + devre %${fmt(row.pct, 2)}` }, fmt(row.cum, 2)));
        c.zCell.replaceChildren(row.IzC == null ? h('span', { title: 'Al iletken veya tabloda olmayan kesit: Iz alanını elle girin' }, '—') : h('span', { class: row.okIz ? 'ok' : 'bad', title: `Iz ${fmt(row.Iz, 1)} A × kθ ${fmt(row.kt, 2)} × kg ${fmt(row.kg, 2)} (${row.ins}, ${row.method})${row.okIz ? '' : ` — In ≤ Iz' için en az ${row.Sin ?? '?'} mm²`}` }, fmt(row.IzC, 1)));
        c.sCell.replaceChildren(row.sel ? h('button', { class: 'btn small', type: 'button', style: `color:${row.sel.level === 'tam' ? 'var(--ok,#3fb950)' : row.sel.level === 'yok' ? 'var(--danger,#f85149)' : '#d29922'}`, title: `Ana şalter ${pn.mainKind === 'MCCB' ? 'MCCB' : (pn.mainCurve || 'C')}${r.main} A ile: ${levelText(row.sel)}${row.sel.overload ? '' : '; aşırı yük bantları örtüşüyor'} — tıklayın: zaman–akım grafiği`, onclick: () => { resolve(null); close(); setTimeout(() => tccDialog(pn, r, row), 0); } }, row.sel.level === 'tam' ? '✓' : row.sel.level === 'yok' ? '✗' : '~') : '—');
        c.lCell.replaceChildren(row.loop ? h('span', { class: row.loop.ok ? 'ok' : 'bad', title: `Zs = ${fmt(row.loop.Zs, 3)} Ω, Ia = ${fmt(row.loop.Ia, 0)} A, Ik1 = ${fmt(row.loop.Ik, 0)} A, en büyük boy ${fmt(row.loop.Lmax, 0)} m` }, fmt(row.loop.Zs, 2)) : '—');
      });
      sumBox.replaceChildren(
        h('div', {}, `Kurulu güç ${fmt(r.Pk, 2)} kW × ks ${fmt(pn.ks, 2)} = talep ${fmt(r.Pt, 2)} kW   cos φ(ort) ${fmt(r.cos, 3)}   Talep akımı ${fmt(r.It, 1)} A   En yüklü faz ${fmt(r.Imax, 1)} A   → Ana şalter ≥ 3x${r.main ?? '?'} A`),
        h('div', {}, `Faz yükleri: L1 ${fmt(r.phases.L1, 2)} · L2 ${fmt(r.phases.L2, 2)} · L3 ${fmt(r.phases.L3, 2)} kW   Dengesizlik `, h('span', { class: r.unbalance <= 20 ? 'ok' : 'bad' }, `%${fmt(r.unbalance, 1)}`)),
        h('div', {}, `Besleme ${pn.feeder.cable} L=${fmt(pn.feeder.L, 1)} m: %e = `, h('span', { class: r.feed.pct <= pn.limit ? 'ok' : 'bad' }, fmt(r.feed.pct, 2)), `   (sınır %${fmt(pn.limit, 1)})   Iz' = `,
          r.feedAmp?.IzC == null ? '— (elle doğrulayın)' : h('span', { class: r.feedAmp.okIz ? 'ok' : 'bad' }, `${fmt(r.feedAmp.IzC, 1)} A ${r.feedAmp.okIz ? '≥' : '<'} ${r.main} A`)),
        (() => { const v = r.rows.filter((x) => x.virtual); return v.length ? h('div', {}, 'Tali pano çıkışları: ', ...v.map((x) => h('span', { class: x.okIz === false || x.pct > pn.limit ? 'bad' : 'ok', style: 'margin-right:10px' }, `${x.no.slice(1)} ${fmt(x.P, 2)} kW, I=${fmt(x.I, 1)} A, ${x.curve}${x.InUsed} A, ${x.cable}, %e ${fmt(x.pct, 2)}${x.IzC != null ? `, Iz′ ${fmt(x.IzC, 0)} A` : ''}`))) : ''; })(),
        r.mainSel ? h('div', {}, `Seçicilik ${r.mainSelUp} → ana şalter ${pn.mainKind === 'MCCB' ? 'MCCB' : pn.mainCurve || 'C'}${r.main} A: `, h('span', { class: r.mainSel.level === 'tam' ? 'ok' : r.mainSel.level === 'yok' ? 'bad' : '' }, levelText(r.mainSel))) : '',
        r.warnMain ? h('div', { class: 'bad' }, `Ana şalter ${r.main} A < talep akımı`) : '',
        (() => { if (ik3In) ik3In.placeholder = r.ik3Auto ? fmt(r.Ik3, 2) : ''; return ''; })(),
        (() => { if (zeIn) zeIn.placeholder = r.zeDerived ? fmt(r.Ze, 3) : ''; return r.zeDerived ? h('div', {}, `Ze (üst panodan türetildi) = ${fmt(r.Ze, 3)} Ω`) : ''; })(),
        h('div', {}, `Kaynaktan pano girişine Σ%e = ${fmt(r.cumFeed ?? r.feed.pct, 2)}${pn.parent ? ` (üst pano: ${pn.parent})` : ' (doğrudan kaynaktan beslenir)'}   En kötü devre sonu Σ%e = `, (() => { const m = Math.max(...r.rows.filter((x) => !x.virtual).map((x) => x.cum ?? x.pct), 0); return h('span', { class: +pn.limitTotal > 0 ? (m <= +pn.limitTotal ? 'ok' : 'bad') : '' }, fmt(m, 2)); })(), +pn.limitTotal > 0 ? `  (Σ sınırı %${fmt(pn.limitTotal, 1)})` : ''),
        r.Ik3 > 0 ? h('div', {}, `Kesme kapasitesi: Ik3 ${fmt(r.Ik3, 2)} kA${r.ik3Auto ? ' (IEC 60909 zincirinden)' : ''} `, h('span', { class: +pn.Icn >= r.Ik3 ? 'ok' : 'bad' }, +pn.Icn >= r.Ik3 ? `≤ Icn ${fmt(pn.Icn, 1)} kA UYGUN` : `> Icn ${fmt(pn.Icn || 0, 1)} kA — daha yüksek kesme kapasiteli cihaz veya kaskad (üretici tablosu) gerekir`)) : '',
        (() => { const bad = r.rows.filter((x) => x.okIz === false || x.loop?.ok === false || x.pct > pn.limit); return bad.length ? h('div', { class: 'bad' }, `Uygun olmayan devreler: ${bad.map((x) => `${x.no}${x.okIz === false ? ` (Iz → ≥${x.Sin ?? '?'} mm²)` : ''}${x.pct > pn.limit ? ` (%e → ≥${x.Se ?? '?'} mm²)` : ''}${x.loop?.ok === false ? ` (Zs, Lmax ${fmt(x.loop.Lmax, 0)} m)` : ''}`).join(', ')}`) : h('div', { class: 'ok' }, 'Tüm devreler: In ≥ Ib, In ≤ Iz\', %e sınırı' + ((pn.Ze !== '' && pn.Ze != null) || r.zeDerived ? ' ve otomatik kesme koşulu sağlanıyor' : ' sağlanıyor (otomatik kesme için Ze girin)')); })());
      savePanel();
    }
    const pick = h('select', { style: 'width:150px', title: 'Projedeki panolar', onchange: (e) => { panelData = panelProject.list[+e.target.value]; savePanel(); resolve(null); close(); setTimeout(panelDialog, 0); } },
      ...panelProject.list.map((p, i) => h('option', { value: String(i), selected: p === pn }, p.parent ? `${p.name} ← ${p.parent}` : p.name)));
    const parentSel = h('select', { style: 'width:100px', title: 'Bu panoyu besleyen üst pano (boş: doğrudan kaynak / trafo / sayaç)', onchange: (e) => { pn.parent = e.target.value; refresh(); } }, h('option', { value: '' }, '— kaynak —'));
    const blocked = panelDescendants(pn.name);
    for (const p of panelProject.list) if (!blocked.has(p.name)) parentSel.append(h('option', { value: p.name, selected: pn.parent === p.name }, p.name));
    const nameIn = h('input', { value: pn.name, style: 'width:90px', onchange: (e) => {
      const nv = e.target.value.trim();
      if (!nv || panelProject.list.some((p) => p !== pn && p.name === nv)) { toast('Pano adı boş veya kullanımda', true); e.target.value = pn.name; return; }
      for (const p of panelProject.list) if (p.parent === pn.name) p.parent = nv;
      pn.name = nv; refresh();
    } });
    let zeIn, ik3In;
    const projBar = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px;margin-bottom:6px' },
      h('label', {}, 'Proje panoları', pick),
      h('button', { class: 'btn small', type: 'button', title: 'Bu panodan beslenen yeni tali pano', onclick: () => {
        let k = panelProject.list.length + 1; while (panelProject.list.some((p) => p.name === `TP-${k}`)) k++;
        const np = newPanel(); np.name = `TP-${k}`; np.parent = pn.name; np.circuits = np.circuits.slice(0, 2); np.feeder = { cable: 'NYY 5x10', L: 25, S: 10, mat: 'Cu' };
        panelProject.list.push(np); panelData = np; savePanel(); resolve(null); close(); setTimeout(panelDialog, 0);
      } }, '+ Tali pano'),
      h('button', { class: 'btn small danger', type: 'button', onclick: async () => {
        if (panelProject.list.length < 2) { toast('Projede en az bir pano kalmalı', true); return; }
        resolve(null); close();
        if (!(await confirmDialog('Panoyu sil', `${pn.name} silinsin mi? Tali panoları bunun üst panosuna bağlanır.`, 'Sil'))) { panelDialog(); return; }
        for (const p of panelProject.list) if (p.parent === pn.name) p.parent = pn.parent || '';
        panelProject.list.splice(panelProject.list.indexOf(pn), 1); panelData = panelProject.list[0]; savePanel(); panelDialog();
      } }, 'Panoyu sil'),
      h('button', { class: 'btn small', type: 'button', title: 'Şebeke ve trafo verileri — IEC 60909 kısa devre zinciri', onclick: () => { resolve(null); close(); setTimeout(sourceDialog, 0); } }, 'Kaynak / trafo (IEC 60909)'),
      h('label', {}, 'Üst pano', parentSel),
      h('label', { title: 'Kaynaktan son devreye toplam gerilim düşümü sınırı (proje şartnamesi / ilgili yönetmelik). Boş: kontrol yok' }, 'Σ%e sınırı', num(pn, 'limitTotal', 50, '0.1')));
    const head = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px' },
      h('label', {}, 'Pano adı', nameIn), h('label', {}, 'Eşzamanlılık ks', num(pn, 'ks', 60, '0.05')), h('label', {}, 'U (3F) V', num(pn, 'U', 60)), h('label', {}, 'U (1F) V', num(pn, 'U1', 60)),
      h('label', {}, "x' Ω/km", num(pn, 'x', 60, '0.01')), h('label', {}, '%e sınırı', num(pn, 'limit', 55, '0.1')),
      h('label', {}, 'Güzergâh payı %', num(pn, 'routeExtra', 50)),
      h('label', { title: 'Çizimden alınan linye boylarına her devre için eklenecek düşey iniş/çıkış payı (m). Proje kabulüdür.' }, 'Düşey pay m', num(pn, 'vertical', 50)),
      h('label', { title: Object.entries(METHODS).map(([k, v]) => v).join('\n') }, 'Döşeme', selc(pn, 'method', Object.keys(METHODS), 52)), h('label', {}, 'Ortam °C', num(pn, 'ambient', 50)),
      h('label', { title: 'Aynı güzergâhta yan yana / demet halindeki devre sayısı (IEC 60364-5-52 Tablo B.52.17)' }, 'Gruplama', num(pn, 'group', 44, '1')), h('label', {}, 'Düzen', selc(pn, 'groupMode', ['bunch', 'layer'], 70)),
      h('label', { title: 'Pano baralarındaki en büyük üç faz kısa devre akımı (Hesap → Trafo kısa devre akımı veya dağıtım şirketi verisi)' }, 'Ik3 kA', ik3In = num(pn, 'Ik3', 50, '0.1')),
      h('label', { title: 'Devre kesicilerin anma kısa devre kesme kapasitesi (IEC 60898-1 Icn / IEC 60947-2 Icu)' }, 'Icn kA', num(pn, 'Icn', 44, '0.5')),
      h('label', { title: 'Panoya kadar faz-PE döngü empedansı (ölçüm veya hesap). Boş: tali panoda üst panodan türetilir (Ze üst + 1,2·L/(k·S) + 1,2·L/(k·S_PE)); ana panoda kontrol yapılmaz' }, 'Ze Ω', zeIn = num(pn, 'Ze', 60, '0.01')),
      h('label', { title: 'Ana şalter tipi: MCB (IEC 60898-1) veya MCCB (IEC 60947-2, ani açma ayarı Ii)' }, 'Ana şalter', selc(pn, 'mainKind', ['MCB', 'MCCB'], 64)), h('label', {}, 'Eğri', selc(pn, 'mainCurve', ['B', 'C', 'D'], 44)),
      h('label', { title: 'Boş/0: talep akımından otomatik' }, 'In A', num(pn, 'mainIn', 54, '1')), h('label', { title: 'MCCB ani açma ayarı (A), ±%20 tolerans kabul edilir' }, 'Ii A', num(pn, 'mainIi', 60, '1')),
      h('label', { title: 'Bu panoyu besleyen, üst panodaki çıkış koruması (seçicilik için). Boş: ana şalter anma akımı' }, 'Besleme koruması', selc(pn.feeder, 'curve', ['B', 'C', 'D'], 44)), h('label', {}, 'In A', num(pn.feeder, 'In', 54, '1')),
      h('label', {}, 'Besleme kablosu', txt(pn.feeder, 'cable', 110)), h('label', {}, 'L (m)', num(pn.feeder, 'L', 60)), h('label', {}, 'S (mm²)', num(pn.feeder, 'S', 60)), h('label', { title: 'Besleme kablosunun PE (koruma) iletkeni kesiti; boş: faz kesitine eşit' }, 'S_PE', num(pn.feeder, 'Spe', 50)));
    const table = h('table', { class: 'count-table panel-table' },
      h('thead', {}, h('tr', {}, ...['No', 'Açıklama', 'Faz', 'P kW', 'cos φ', 'L m', 'S mm²', 'Kablo', 'Eğri', 'In A', 'RCD', 'Döş.', 'Iz elle', 'I A', '%e', 'Σ%e', "Iz' A", 'Zs Ω', 'Seç.', ''].map((t) => h('th', {}, t)))), body);
    const actions = h('div', { class: 'actions', style: 'flex-wrap:wrap' },
      h('button', { class: 'btn', type: 'button', onclick: () => { const n = pn.circuits.length + 1; pn.circuits.push({ no: String(n), desc: 'Priz', phase: 'L1', P: 1, cos: 0.9, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 0, rcd: true }); rows(); refresh(); } }, '+ Devre'),
      h('button', { class: 'btn', type: 'button', title: "Kesiti yetersiz devreleri In ≤ Iz' ve %e sınırını sağlayan en küçük standart kesite büyütür", onclick: () => { const ch = sizeCircuits(pn); rows(); refresh(); toast(ch.length ? ch.map((x) => `${x.no}: ${x.from}→${x.to} mm²`).join(', ') : 'Tüm kesitler yeterli'); } }, 'Kesitleri boyutlandır'),
      h('button', { class: 'btn', type: 'button', title: 'Tek fazlı devreleri büyükten küçüğe en az yüklü faza dağıtır', onclick: () => { balancePhases(pn); rows(); refresh(); toast('Fazlar dengelendi'); } }, 'Fazları dengele'),
      h('button', { class: 'btn', type: 'button', onclick: () => saveBlob(`${pn.name}_cetvel.csv`, panelCsv(pn, panelProject.list, panelProject.source), 'text/csv', [{ name: 'CSV', extensions: ['csv'] }]) }, 'CSV (Excel)'),
      h('button', { class: 'btn', type: 'button', onclick: async () => { if (await confirmDialog('Projeyi sıfırla', 'Tüm panolar silinip örnek pano yüklensin mi?', 'Evet')) { setPanelProject({ list: [newPanel()], cur: 0 }); panelDialog(); } } }, 'Sıfırla'),
      h('span', { style: 'flex:1' }),
      h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat'),
      h('button', { class: 'btn', type: 'button', title: 'DEVRE komutuyla atanmış sembollerden güçleri (ΣGUC) ve linye güzergâhlarından boyları cetvele aktarır', onclick: () => {
        const r = syncPanel(pn, doc, unitToMeter(doc.units), { extraPct: +pn.routeExtra || 0, vertical: +pn.vertical || 0 });
        const un = collectCircuits(doc).unassigned.length;
        rows(); refresh();
        toast(`${r.added.length ? `Eklenen devre: ${r.added.join(', ')}. ` : ''}${r.changes.length ? r.changes.join('; ') : 'Değişiklik yok'}${un ? ` — ${un} yük sembolü henüz bir devreye atanmamış (DEVRE komutu)` : ''}`);
      } }, 'Çizimden güncelle'),
      h('button', { class: 'btn', type: 'button', title: 'Tüm panolar için hesap raporu (PDF)', onclick: () => { resolve(null); close(); setTimeout(app.reportDialog, 0); } }, 'Hesap raporu'),
      h('button', { class: 'btn', type: 'button', title: 'Kablo boyları, şalt malzemesi ve sembol adetleri', onclick: () => { resolve(null); close(); setTimeout(boqDialog, 0); } }, 'Metraj'),
      h('button', { class: 'btn', type: 'button', title: 'Projedeki tüm panoların besleme ağacı', onclick: () => { resolve(true); close(); if (!doc.items.size && !app.fileName) newDrawing(); app.panelPlaceMode = 'riser'; editor.run('panelplace'); } }, 'Kolon şeması'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); if (!doc.items.size && !app.fileName) newDrawing(); app.panelPlaceMode = 'sld'; editor.run('panelplace'); } }, 'Tek hat + cetveli çizime yerleştir'));
    f.append(h('h2', {}, 'Pano hesap cetveli ve tek hat şeması'), projBar, head, h('div', { style: 'overflow:auto;max-height:52vh' }, table), sumBox,
      h('p', { class: 'note' }, 'I = P/(√3·U·cosφ) (3F) veya P/(U·cosφ) (1F). Koruma "oto": I değerinden büyük ilk standart anma akımı (In ≥ Ib). Iz′: IEC 60364-5-52 Tablo B.52.4 (PVC: NYM, NYY, H05/H07) / B.52.5 (XLPE: N2X…), bakır, 1F 2 / 3F 3 yüklü iletken; × kθ (B.52.14, hava) × kg (B.52.17). Toprak altı (D), alüminyum ve üretici tablosu için "Iz elle" sütununa düzeltilmiş değer girilir (tablo yerine kullanılır). Otomatik kesme (TN, IEC 60364-4-41): Zs = Ze + 1,2·2L/(k·S) (PE = faz kesiti, ~70 °C), Ia = 5/10/20·In (B/C/D). Kesme kapasitesi: Ik3 ≤ Icn (Ik3 boşsa ve kaynak/trafo tanımlıysa IEC 60909 zincirinden). Seçicilik: IEC 60898-1 / 60947-2 standart açma noktalarıyla (✓ tam, ~ kısmi, ✗ yok; tıklayınca zaman–akım grafiği). Tali panoda Ze boşsa üst panodan türetilir. Çok panolu projede tali pano talebi (kendi ks’si uygulanmış) üst panoya 3F çıkış olarak eklenir ve üst panonun ks’si bu toplamın üzerine yeniden uygulanır — eşzamanlılık yalnız bir kez uygulanacaksa üst pano ks=1 girilmelidir; Σ%e = üst pano Σ%e + besleme %e + devre %e. Veriler bu tarayıcıda ve .vcad dosyasında saklanır.'),
      actions);
    rows(); refresh();
  }).then(() => dlg.classList.remove('wide'));
}
async function pickRoute(i) {
  const c = panelData.circuits[i];
  editor.sel.clear(); editor.selectionChanged();
  const ids = await editor.askSelection(`${panelData.name}/${c.no} ${c.desc}: kablo güzergâhını seçin (çizgi/polyline/yay), Enter: bitir`);
  if (ids && ids.length) {
    const r = selectionLengthM();
    if (r) {
      const extra = +panelData.routeExtra || 0;
      c.L = +(r.m * (1 + extra / 100)).toFixed(1);
      savePanel();
      // en uzun parçaya etiket
      let best = null;
      for (const id of ids) {
        const P = piecesOf(doc.items.get(id).e);
        for (const pc of P?.pieces || []) if (pc.k === 'L') { const L = Math.hypot(pc.b[0] - pc.a[0], pc.b[1] - pc.a[1]); if (!best || L > best.L) best = { L, pc, layer: doc.items.get(id).e.layer }; }
      }
      if (best) {
        const { a, b } = best.pc;
        let ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
        if (ang > Math.PI / 2 || ang <= -Math.PI / 2) ang += Math.PI;
        const th = app.textHeight || editor.defaultTextHeight();
        const mx = (a[0] + b[0]) / 2 - Math.sin(ang) * th * 0.6, my = (a[1] + b[1]) / 2 + Math.cos(ang) * th * 0.6;
        if (!doc.layers.has('E-KABLO-ETIKET')) doc.addLayer('E-KABLO-ETIKET', '#00ffff');
        const txt = `${panelData.name}/${c.no} ${c.cable} L=${fmt(c.L, 1)} m`;
        doc.addEntities('Güzergâh etiketi', [{ type: 'TEXT', layer: 'E-KABLO-ETIKET', colorIndex: 256, text: txt, startPoint: { x: mx, y: my }, endPoint: { x: mx, y: my }, textHeight: th, rotation: ang, xScale: 1, halign: 1, valign: 1 }]);
        renderLayers();
      }
      toast(`Devre ${c.no}: L = ${fmt(c.L, 1)} m (${r.n} nesne${extra ? `, +%${extra} pay` : ''})`);
    }
  }
  editor.sel.clear(); editor.selectionChanged();
  panelDialog();
}
function placePanel(p) {
  const hgt = app.textHeight || editor.defaultTextHeight();
  if (app.panelPlaceMode === 'boq') {
    app.panelPlaceMode = null;
    const ents = boqEntities(doc, projectBoq(panelProject.list, doc, panelProject.source), p, hgt);
    doc.addEntities('Metraj tablosu', ents); renderLayers(); toast(`Metraj tablosu: ${ents.length} nesne`); renderer.zoomExtents();
    return;
  }
  if (app.panelPlaceMode === 'riser') {
    app.panelPlaceMode = null;
    let out;
    try { out = riserEntities(doc, panelProject.list, p, hgt, panelProject.source); } catch (err) { toast(err.message, true); return; }
    doc.addEntities('Kolon şeması', out.entities);
    renderLayers(); toast(`Kolon şeması: ${panelProject.list.length} pano, ${out.entities.length} nesne`); renderer.zoomExtents();
    return;
  }
  const { entities, res } = panelEntities(doc, panelData, p, hgt, panelProject.list, panelProject.source);
  doc.addEntities(`${panelData.name} tek hat şeması`, entities);
  renderLayers();
  toast(`${panelData.name}: ${entities.length} nesne eklendi — talep ${fmt(res.Pt, 2)} kW, ana şalter 3x${res.main} A`);
  renderer.zoomExtents();
}

function showInfo() {
  const ext = doc.extents();
  const types = {};
  for (const it of doc.items.values()) types[it.e.type] = (types[it.e.type] || 0) + 1;
  openDlg((f, resolve, close) => {
    const tb = h('table');
    const row = (a, b) => tb.append(h('tr', {}, h('td', {}, a), h('td', {}, b)));
    row('Dosya', app.fileName || '-');
    row('Sürüm', app.version || '-');
    row('Birim', editor.unitName() || 'birimsiz');
    row('Nesne', doc.items.size.toLocaleString('tr-TR'));
    row('Katman', String(doc.layers.size));
    row('Blok tanımı', String([...doc.blocks.keys()].filter((n) => !n.startsWith('*')).length));
    if (ext) row('Sınırlar', `${fmt(ext[0])}, ${fmt(ext[1])} → ${fmt(ext[2])}, ${fmt(ext[3])}\n(${fmt(ext[2] - ext[0])} × ${fmt(ext[3] - ext[1])})`);
    row('Türler', Object.entries(types).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}`).join(', '));
    f.append(h('h2', {}, 'Çizim bilgileri'), tb, h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: close }, 'Kapat')));
  });
}

$('#helpBtn').onclick = () => openDlg((f, resolve, close) => {
  const rows = [
    ['Fare tekeri', 'Yakınlaştır / uzaklaştır (imleç noktasına)'], ['Orta tuş sürükle / Boşluk+sürükle', 'Kaydır'], ['Orta tuş çift tık, Z', 'Tümünü göster'],
    ['Sol→sağ pencere', 'Tamamen içeride kalanları seç'], ['Sağ→sol pencere', 'Kesişenleri seç'], ['Shift+tık', 'Seçime ekle / çıkar'], ['Çift tık', 'Yazı, öznitelik veya özellik düzenle'],
    ['L, PL, REC, C, A, T', 'Çizgi, polyline, dikdörtgen, daire, yay (3 nokta), yazı'], ['DLI, DAL', 'Doğrusal / hizalı ölçü'], ['RC, N', 'Revizyon bulutu, revizyon notu (REVİZYON katmanına)'],
    ['M, CO, RO, SC, MI', 'Taşı, kopyala, döndür, ölçekle, aynala'], ['O, TR, EX, F', 'Ötele, kırp (tıkla-sil), uzat, yuvarla/köşe (R5 ile yarıçap)'],
    ['X, AR, MA, E / Del', 'Parçala, dizi, özellik eşle, sil'], ['S, BR, J', 'Uzat-taşı (kesişen pencere), kopar (2 nokta), birleştir (polyline)'], ['OVERKILL, PU', 'Çift/sıfır uzunluklu nesneleri sil, kullanılmayan katman/blokları temizle'], ['H, B, I', 'Tarama, blok oluştur, blok ekle'], ['Ctrl+P / PLOT', 'Ölçekli PDF (kâğıt, ölçek, pencere, antet)'], ['DI, AA', 'Mesafe, alan/çevre (seçili kapalı nesne varsa doğrudan)'],
    ['Sembol sekmesi', 'Elektrik sembolleri (otomatik E-… katmanı), blok metrajı → CSV'], ['Hesap sekmesi', 'Seçili güzergâhtan gerilim düşümü, en küçük uygun kesit, çizime not'],
    ['@dx,dy · @L<açı · x,y · sayı', 'Koordinat girişi (sayı: imleç yönünde mesafe)'], ['Enter / Boşluk / sağ tık', 'Komutu bitir veya son komutu tekrarla'],
    ['F3 · F7 · F8', 'Nesne yakalama (uç, orta, merkez, çeyrek, kesişim) · ızgara · ORTHO'], ['Ctrl+Z / Ctrl+Y', 'Geri al / yinele'], ['Ctrl+S · Ctrl+P · Ctrl+F', 'DXF kaydet · yazdır/PDF · yazı bul'],
  ];
  const tb = h('table'); for (const [a, b] of rows) tb.append(h('tr', {}, h('td', {}, a), h('td', {}, b)));
  f.append(h('h2', {}, 'Kısayollar'), tb,
    h('p', { class: 'muted' }, 'DWG dosyaları LibreDWG (GPLv3) ile okunur. Kayıt AutoCAD R12 DXF biçimindedir; tüm CAD yazılımları açar. Ölçü, tarama, MTEXT gibi karmaşık nesneler kayıtta çizgi/yazıya dönüştürülür.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: close }, 'Kapat')));
});

// ---------- Sağ panel ----------
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
for (const t of EXT.tabs) {
  const b = h('button', { class: 'tab', 'data-tab': 'x-' + t.key }, t.label);
  b.addEventListener('click', () => showTab('x-' + t.key));
  document.querySelector('.tab[data-tab="find"]')?.after(b);
  $('#tab-calc').after(h('div', { class: 'tab-body hidden', id: 'tab-x-' + t.key }));
}
function showTab(name) {
  { const xt = EXT.tabs.find((t) => 'x-' + t.key === name); if (xt) xt.render($('#tab-' + name)); }
  if (name === 'lisp') renderLisp();
  if (name === 'symbols') renderSymbols();
  if (name === 'calc') renderCalc();
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.tab-body').forEach((b) => b.classList.toggle('hidden', b.id !== 'tab-' + name));
  if (window.matchMedia('(max-width: 900px)').matches) $('#panel').classList.add('open');
}

// Katmanlar
let layerFilter = '';
function layerCounts() { const c = new Map(); for (const it of doc.items.values()) c.set(it.e.layer, (c.get(it.e.layer) || 0) + 1); return c; }
function renderLayerCounts() { const c = layerCounts(); document.querySelectorAll('.layer').forEach((r) => { const el = r.querySelector('.cnt'); if (el) el.textContent = c.get(r.dataset.name) || ''; }); }
function renderLayers() {
  const box = $('#tab-layers');
  const counts = layerCounts();
  const filter = h('input', { placeholder: 'Katman ara…', value: layerFilter, oninput: (e) => { layerFilter = e.target.value; renderList(); } });
  const newBtn = h('button', { class: 'btn small', onclick: async () => {
    const res = await openDlg((f, resolve, close) => {
      const n = h('input', { autofocus: true, placeholder: 'Katman adı' });
      const c = h('input', { type: 'color', value: '#ff0000' });
      f.append(h('h2', {}, 'Yeni katman'), n, h('label', { class: 'chk' }, 'Renk ', c), h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'),
        h('button', { class: 'btn primary', type: 'submit', onclick: (e) => { e.preventDefault(); resolve({ name: n.value.trim(), color: c.value }); close(); } }, 'Oluştur')));
    });
    if (res?.name) { doc.addLayer(res.name, res.color); editor.currentLayer = res.name; renderLayers(); }
  } }, '+ Yeni');
  const list = h('div');
  const allOn = h('button', { class: 'btn small', onclick: () => { for (const L of doc.layers.values()) { L.off = false; L.frozen = false; } renderLayers(); renderer.request(); } }, 'Tümünü aç');
  const isolate = h('button', { class: 'btn small', title: 'Seçili nesnelerin katmanları dışındakileri kapatır', onclick: () => {
    const keep = new Set([...editor.sel].map((id) => doc.items.get(id)?.e.layer));
    if (!keep.size) { toast('Önce nesne seçin', true); return; }
    for (const L of doc.layers.values()) L.off = !keep.has(L.name);
    renderLayers(); renderer.request();
  } }, 'İzole et');
  function renderList() {
    list.replaceChildren();
    const names = [...doc.layers.keys()].sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
    for (const name of names) {
      if (layerFilter && !name.toLocaleLowerCase('tr').includes(layerFilter.toLocaleLowerCase('tr'))) continue;
      const L = doc.layers.get(name);
      const color = h('input', { type: 'color', value: L.color === '#000000' ? '#000000' : L.color, class: 'swatch', title: 'Katman rengi', oninput: (e) => { L.color = e.target.value; renderer.request(); doc.dirty = true; updateTitle(); } });
      list.append(h('div', { class: 'layer' + (L.off || L.frozen ? ' off' : '') + (editor.currentLayer === name ? ' current' : ''), 'data-name': name },
        h('button', { class: 'lbtn' + (!L.off && !L.frozen ? ' on' : ''), title: 'Görünürlük', html: !L.off && !L.frozen ? ICON.eye : ICON.eyeOff, onclick: () => { const vis = !L.off && !L.frozen; L.off = vis; if (!vis) L.frozen = false; for (const id of [...editor.sel]) if (doc.items.get(id)?.e.layer === name && L.off) editor.sel.delete(id); renderList(); renderer.request(); } }),
        h('button', { class: 'lbtn' + (L.locked ? ' on' : ''), title: 'Kilit', html: L.locked ? ICON.lock : ICON.unlock, onclick: () => { L.locked = !L.locked; renderList(); } }),
        color,
        h('span', { class: 'name', title: 'Tık: geçerli katman — çift tık: ayarlar (ad, renk, çizgi tipi, kalınlık, saydamlık)', onclick: () => { editor.currentLayer = name; renderList(); toast('Geçerli katman: ' + name); }, ondblclick: () => layerDialog(name) }, name + (L.transparency ? ` (%${L.transparency})` : '')),
        h('span', { class: 'cnt' }, counts.get(name) || '')));
    }
  }
  renderList();
  box.replaceChildren(h('div', { class: 'layer-tools' }, filter, newBtn), h('div', { class: 'layer-tools' }, allOn, isolate), list,
    h('p', { class: 'muted', style: 'font-size:11px' }, 'Ada tıklayınca geçerli katman olur. Göz: aç/kapa, kilit: seçilemez.'));
}

// ---------- Katman ayarları (renk, çizgi tipi, kalınlık, saydamlık, yeniden adlandırma) ----------
function layerDialog(name) {
  const L = doc.layers.get(name);
  if (!L) return;
  openDlg((f, resolve, close) => {
    const nm = h('input', { value: L.name, disabled: name === '0' });
    const col = h('input', { type: 'color', value: L.color === '#000000' ? '#000000' : L.color });
    const lt = h('select', {}, ...['CONTINUOUS', ...[...doc.ltypes.keys()].filter((k) => k !== 'CONTINUOUS').sort()].map((k) => h('option', { value: k, selected: (L.lt || 'CONTINUOUS') === k }, k)));
    const lw = h('select', {}, h('option', { value: '', selected: L.lw == null }, 'Varsayılan'), ...LW_TABLE.map((v) => h('option', { value: String(v), selected: L.lw === v }, (v / 100).toFixed(2) + ' mm')));
    const tr = h('input', { type: 'range', min: '0', max: '90', step: '5', value: String(L.transparency || 0) });
    const trv = h('span', { class: 'muted' }, `%${L.transparency || 0}`);
    tr.addEventListener('input', () => { trv.textContent = `%${tr.value}`; });
    const ok = () => {
      L.color = col.value; L.lt = lt.value === 'CONTINUOUS' ? '' : lt.value; L.lw = lw.value === '' ? null : +lw.value; L.transparency = +tr.value;
      const nn = nm.value.trim();
      if (nn && nn !== name) {
        if (doc.layers.has(nn)) { toast('Bu adda katman var', true); return; }
        const ids = [...doc.items.entries()].filter(([, it]) => it.e.layer === name).map(([id]) => id);
        const entries = [...doc.layers.entries()].map(([k, v]) => (k === name ? [nn, { ...v, name: nn }] : [k, v]));
        doc.layers.clear(); for (const [k, v] of entries) doc.layers.set(k, v);
        if (editor.currentLayer === name) editor.currentLayer = nn;
        doc.modifyIds(`Katman adı: ${name} → ${nn}`, ids, (e) => { e.layer = nn; });
      }
      doc.dirty = true; renderer.request(); renderLayers(); updateTitle();
      resolve(true); close();
    };
    f.append(h('h2', {}, `Katman: ${name}`), h('label', {}, 'Ad', nm),
      h('div', { class: 'row' }, h('label', {}, 'Renk', col), h('label', {}, 'Çizgi tipi', lt), h('label', {}, 'Kalınlık', lw)),
      h('label', {}, 'Saydamlık ', trv, tr),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), h('button', { class: 'btn primary', type: 'button', onclick: ok }, 'Uygula')));
  });
}

// Özellikler
const COLOR_OPTS = [[256, 'ByLayer'], [0, 'ByBlock'], [1, '1 Kırmızı'], [2, '2 Sarı'], [3, '3 Yeşil'], [4, '4 Camgöbeği'], [5, '5 Mavi'], [6, '6 Eflatun'], [7, '7 Beyaz/Siyah'], [8, '8 Gri'], [9, '9 Açık gri']];
function colorSelect(value, onchange) {
  const s = h('select', { onchange: (e) => onchange(+e.target.value) });
  const opts = [...COLOR_OPTS];
  if (value != null && !opts.some(([v]) => v === value)) opts.push([value, `ACI ${value}`]);
  if (value === undefined) s.append(h('option', { value: '', selected: true }, '*Farklı*'));
  for (const [v, l] of opts) s.append(h('option', { value: String(v), selected: v === value }, l));
  s.style.borderLeft = `6px solid ${value >= 1 && value <= 255 ? ACI[value] : 'transparent'}`;
  return s;
}
function layerSelect(value, onchange) {
  const s = h('select', { onchange: (e) => onchange(e.target.value) });
  if (value === undefined) s.append(h('option', { value: '', selected: true }, '*Farklı*'));
  for (const n of [...doc.layers.keys()].sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }))) s.append(h('option', { value: n, selected: n === value }, n));
  return s;
}
const numIn = (v, on, step = 'any') => h('input', { type: 'number', step, value: String(+(+v).toFixed(6)), onchange: (e) => on(+e.target.value) });
const ro = (t) => h('div', { class: 'ro' }, t);
const R2D = 180 / Math.PI;

function renderProps() {
  const doc = editor.doc; // modelde model, paftada kâğıt alanı
  const box = $('#tab-props');
  const ids = [...editor.sel];
  const grid = h('div', { class: 'prop-grid' });
  const add = (label, el) => grid.append(h('label', {}, label), el);
  const mod = (label, fn) => doc.modifyIds(label, ids, fn);
  if (!ids.length) {
    const ext = doc.extents();
    add('Dosya', ro(app.fileName || '—'));
    add('Nesne', ro(doc.items.size.toLocaleString('tr-TR')));
    add('Birim', h('select', { onchange: (e) => { doc.units = +e.target.value; toast('Ölçüm birimi: ' + editor.unitName()); } },
      ...[[4, 'mm'], [5, 'cm'], [6, 'm'], [1, 'inç'], [0, 'birimsiz']].map(([v, l]) => h('option', { value: String(v), selected: doc.units === v }, l))));
    if (ext) add('Boyut', ro(`${fmt(ext[2] - ext[0], 1)} × ${fmt(ext[3] - ext[1], 1)}`));
    add('Geçerli katman', layerSelect(editor.currentLayer, (v) => { editor.currentLayer = v; renderLayers(); }));
    add('Yeni nesne rengi', colorSelect(editor.currentColor, (v) => { editor.currentColor = v; }));
    add('Yazı yüksekliği', numIn(app.textHeight || editor.defaultTextHeight(), (v) => { app.textHeight = v; }));
    box.replaceChildren(h('div', { class: 'section-title' }, 'Çizim'), grid, h('p', { class: 'muted', style: 'margin-top:12px' }, 'Bir nesne seçtiğinizde özellikleri burada düzenlenir.'));
    return;
  }
  const ents = ids.map((id) => doc.items.get(id)?.e).filter(Boolean);
  const same = (f) => { const v = f(ents[0]); return ents.every((e) => f(e) === v) ? v : undefined; };
  const types = {}; for (const e of ents) types[e.type] = (types[e.type] || 0) + 1;
  add('Seçim', ro(Object.entries(types).map(([k, v]) => `${v}× ${k}`).join(', ')));
  add('Katman', layerSelect(same((e) => e.layer), (v) => mod('Katman değiştir', (e) => { e.layer = v; })));
  add('Renk', colorSelect(same((e) => (e.colorIndex >= 0 && e.colorIndex <= 256 ? e.colorIndex : 256)), (v) => mod('Renk değiştir', (e) => { e.colorIndex = v; delete e.color; })));
  const ltCur = same((e) => (e.lineType || 'BYLAYER').toUpperCase());
  const ltSel = h('select', { onchange: (ev) => mod('Çizgi tipi', (e) => { e.lineType = ev.target.value; }) });
  if (ltCur === undefined) ltSel.append(h('option', { value: '', selected: true }, '*Farklı*'));
  for (const n of ['BYLAYER', 'BYBLOCK', 'CONTINUOUS', ...[...doc.ltypes.keys()].filter((k) => !['BYLAYER', 'BYBLOCK', 'CONTINUOUS'].includes(k)).sort()]) ltSel.append(h('option', { value: n, selected: n === ltCur }, n === 'BYLAYER' ? 'ByLayer' : n === 'BYBLOCK' ? 'ByBlock' : n));
  add('Çizgi tipi', ltSel);
  add('Tip ölçeği', numIn(same((e) => e.lineTypeScale || 1) ?? 1, (v) => v > 0 && mod('Çizgi tipi ölçeği', (e) => { e.lineTypeScale = v; })));
  const lwCur = same((e) => e.lineweight ?? 29);
  const lwSel = h('select', { onchange: (ev) => mod('Çizgi kalınlığı', (e) => { e.lineweight = +ev.target.value; }) });
  if (lwCur === undefined) lwSel.append(h('option', { value: '', selected: true }, '*Farklı*'));
  lwSel.append(h('option', { value: '29', selected: lwCur === 29 || lwCur === 31 || lwCur < 0 }, 'ByLayer'));
  LW_TABLE.forEach((v, i) => lwSel.append(h('option', { value: String(i), selected: lwCur === i }, (v / 100).toFixed(2) + ' mm')));
  add('Kalınlık', lwSel);
  const extra = h('div');
  if (ents.length === 1) {
    const e = ents[0];
    const g2 = h('div', { class: 'prop-grid' });
    const a2 = (l, el) => g2.append(h('label', {}, l), el);
    const set = (label, fn) => doc.modifyIds(label, ids, fn);
    // yazı stili seçimi (STYLE tablosu; şekil dosyası stilleri yazıya verilmez)
    const styleSel = (cur) => {
      const names = new Map([['STANDARD', 'Standard']]);
      for (const st of doc.textStyles?.values() || []) if (!st.shape) names.set(st.name.toUpperCase(), st.name);
      if (cur && !names.has(cur.toUpperCase())) names.set(cur.toUpperCase(), cur);
      return h('select', { onchange: (ev) => set('Yazı stili', (x) => { x.styleName = ev.target.value; }) },
        ...[...names].map(([k, n]) => h('option', { value: n, selected: k === String(cur || 'Standard').toUpperCase() }, n)));
    };
    switch (e.type) {
      case 'LINE': {
        const dx = e.endPoint.x - e.startPoint.x, dy = e.endPoint.y - e.startPoint.y;
        a2('Başlangıç X', numIn(e.startPoint.x, (v) => set('Düzenle', (x) => { x.startPoint.x = v; })));
        a2('Başlangıç Y', numIn(e.startPoint.y, (v) => set('Düzenle', (x) => { x.startPoint.y = v; })));
        a2('Bitiş X', numIn(e.endPoint.x, (v) => set('Düzenle', (x) => { x.endPoint.x = v; })));
        a2('Bitiş Y', numIn(e.endPoint.y, (v) => set('Düzenle', (x) => { x.endPoint.y = v; })));
        a2('Uzunluk', numIn(Math.hypot(dx, dy), (v) => set('Uzunluk', (x) => { const L = Math.hypot(dx, dy) || 1; x.endPoint.x = x.startPoint.x + (dx / L) * v; x.endPoint.y = x.startPoint.y + (dy / L) * v; })));
        a2('Açı', ro(`${fmt((Math.atan2(dy, dx) * R2D + 360) % 360, 3)}°`));
        break;
      }
      case 'CIRCLE': case 'ARC': {
        a2('Merkez', ro(`${fmt(e.center.x)}, ${fmt(e.center.y)}`));
        a2('Yarıçap', numIn(e.radius, (v) => v > 0 && set('Yarıçap', (x) => { x.radius = v; })));
        a2('Çap', numIn(e.radius * 2, (v) => v > 0 && set('Çap', (x) => { x.radius = v / 2; })));
        if (e.type === 'ARC') {
          let sw = e.endAngle - e.startAngle; while (sw <= 0) sw += Math.PI * 2;
          a2('Açılar', ro(`${fmt(e.startAngle * R2D, 2)}° → ${fmt(e.endAngle * R2D, 2)}°`));
          a2('Yay boyu', ro(fmt(e.radius * sw)));
        } else { a2('Alan', ro(fmt(Math.PI * e.radius ** 2))); a2('Çevre', ro(fmt(2 * Math.PI * e.radius))); }
        break;
      }
      case 'LWPOLYLINE': case 'POLYLINE2D': case 'POLYLINE3D': {
        const closed = (e.flag & 1) === 1;
        const pts = bulgePts(e.vertices || [], closed); let L = 0, A = 0;
        for (let i = 2; i < pts.length; i += 2) L += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
        for (let i = 0; i < pts.length; i += 2) { const j = (i + 2) % pts.length; A += pts[i] * pts[j + 1] - pts[j] * pts[i + 1]; }
        a2('Köşe sayısı', ro(String(e.vertices?.length || 0)));
        a2('Kapalı', h('input', { type: 'checkbox', checked: closed, style: 'width:auto', onchange: (ev) => set('Kapalı', (x) => { x.flag = ev.target.checked ? (x.flag | 1) : (x.flag & ~1); }) }));
        a2('Uzunluk', ro(`${fmt(L)} ${editor.unitName()}`));
        if (closed) a2('Alan', ro(`${fmt(Math.abs(A) / 2)} ${editor.unitName()}²`));
        if (e.type === 'LWPOLYLINE') a2('Genişlik', numIn(e.constantWidth || 0, (v) => set('Genişlik', (x) => { x.constantWidth = v; })));
        break;
      }
      case 'TEXT': {
        a2('Metin', h('input', { value: e.text, onchange: (ev) => set('Yazı', (x) => { x.text = ev.target.value; }) }));
        a2('Yükseklik', numIn(e.textHeight, (v) => v > 0 && set('Yükseklik', (x) => { x.textHeight = v; })));
        a2('Açı (°)', numIn((e.rotation || 0) * R2D, (v) => set('Açı', (x) => { x.rotation = v / R2D; })));
        a2('Stil', styleSel(e.styleName));
        a2('Genişlik faktörü', numIn(e.xScale || 1, (v) => v > 0 && set('Genişlik faktörü', (x) => { x.xScale = v; })));
        a2('Eğiklik (°)', numIn((e.obliqueAngle || 0) * R2D, (v) => Math.abs(v) <= 85 && set('Eğiklik', (x) => { x.obliqueAngle = v / R2D; })));
        a2('Konum', ro(`${fmt(e.startPoint.x)}, ${fmt(e.startPoint.y)}`));
        break;
      }
      case 'MTEXT': {
        const ta = h('textarea', { rows: 4, onchange: (ev) => set('Yazı', (x) => { x.text = ev.target.value.replace(/\n/g, '\\P'); }) });
        ta.value = /\\[^P]|[{}]/.test(e.text.replace(/\\P/g, '')) ? e.text.replace(/\\P/g, '\n') : cleanMText(e.text);
        a2('Metin', ta);
        a2('Yükseklik', numIn(e.textHeight, (v) => v > 0 && set('Yükseklik', (x) => { x.textHeight = v; })));
        a2('Genişlik', numIn(e.rectWidth || 0, (v) => set('Genişlik', (x) => { x.rectWidth = v; })));
        a2('Stil', styleSel(e.styleName));
        break;
      }
      case 'INSERT': {
        a2('Blok', ro(e.name));
        const vb = doc.blocks.get(e.name)?._vis;
        if (vb?.states?.length) a2('Görünürlük', h('select', { onchange: (ev) => set('Görünürlük durumu', (x) => { x._state = ev.target.value; }) }, ...vb.states.map((s) => h('option', { value: s.name, selected: (e._state || vb.states[0].name) === s.name }, s.name))));
        a2('Konum', ro(`${fmt(e.insertionPoint.x)}, ${fmt(e.insertionPoint.y)}`));
        a2('Açı (°)', numIn((e.rotation || 0) * R2D, (v) => set('Blok açısı', (x) => { x.rotation = v / R2D; })));
        a2('Ölçek X/Y', ro(`${fmt(e.xScale ?? 1, 4)} / ${fmt(e.yScale ?? 1, 4)}`));
        if (EXT.commands.ARRAYEDIT && ((e.rowCount || 1) > 1 || (e.columnCount || 1) > 1)) a2('Dizi', h('div', { class: 'row' }, ro(`${e.rowCount || 1} satır × ${e.columnCount || 1} sütun`), h('button', { class: 'btn small', type: 'button', onclick: () => editor.run('ARRAYEDIT') }, 'Düzenle…')));
        for (const [i, a] of (e.attribs || []).entries()) {
          const t = typeof a.text === 'object' ? a.text : a;
          a2(a.tag || `ÖZN${i + 1}`, h('input', { value: t.text || '', onchange: (ev) => set('Öznitelik', (x) => { const at = x.attribs[i]; if (typeof at.text === 'object') at.text.text = ev.target.value; else at.text = ev.target.value; }) }));
        }
        break;
      }
      case 'DIMENSION':
        a2('Ölçülen', ro(fmt(e.measurement ?? 0, 4)));
        a2('Metin', ro(e.text || '<>'));
        a2('Stil', ro(e.styleName || ''));
        break;
      case 'IMAGE':
        if (e._src) {
          a2('Dosya', ro(e._name || '-'));
          a2('Boyut (px)', ro(`${e.imageSize.x} × ${e.imageSize.y}`));
          a2('Genişlik', ro(`${fmt(Math.hypot(e.uPixel.x, e.uPixel.y) * e.imageSize.x, 2)} ${editor.unitName()}`));
          a2('Saydamlık', h('input', { type: 'range', min: '0.05', max: '1', step: '0.05', value: String(e._opacity ?? 0.6), onchange: (ev) => set('Saydamlık', (x) => { x._opacity = +ev.target.value; }) }));
          a2('Çerçeve', h('input', { type: 'checkbox', checked: e._frame !== false, style: 'width:auto', onchange: (ev) => set('Çerçeve', (x) => { x._frame = ev.target.checked; }) }));
        }
        break;
      case 'HATCH':
        a2('Desen', ro(`${e.patternName || ''}${e.solidFill === 1 ? ' (dolu)' : ''}`));
        break;
      default: break;
    }
    if (g2.childNodes.length) extra.append(h('div', { class: 'section-title' }, e.type), g2);
  }
  box.replaceChildren(h('div', { class: 'section-title' }, 'Genel'), grid, extra,
    h('div', { class: 'row', style: 'margin-top:14px' },
      h('button', { class: 'btn small', onclick: () => { const b = selBox(); if (b) renderer.zoomBox(b, 0.3); } }, 'Seçime yakınlaş'),
      h('button', { class: 'btn small', title: 'Aynı tür + katman (blokta aynı blok adı) olan tüm nesneleri seçer', onclick: () => selectSimilar() }, 'Benzerlerini seç'),
      h('button', { class: 'btn small', title: 'Çizim sırası: en alta gönder', onclick: () => app.drawOrder('back') }, 'Alta'),
      h('button', { class: 'btn small', title: 'Çizim sırası: en üste getir', onclick: () => app.drawOrder('front') }, 'Üste'),
      h('button', { class: 'btn small danger', onclick: () => editor.run('erase') }, 'Sil')));
}
function selectSimilar() {
  const doc = editor.doc;
  const keys = new Set([...editor.sel].map((id) => { const e = doc.items.get(id)?.e; return e ? `${e.type}|${e.layer}|${e.type === 'INSERT' ? e.name : ''}` : ''; }));
  for (const [id, it] of doc.items) {
    const e = it.e;
    if (keys.has(`${e.type}|${e.layer}|${e.type === 'INSERT' ? e.name : ''}`) && doc.isVisible(it) && !doc.isLocked(it)) editor.sel.add(id);
  }
  editor.selectionChanged();
  toast(`${editor.sel.size} nesne seçildi`);
}
function selBox() {
  const doc = editor.doc;
  let b = null;
  for (const id of editor.sel) { const x = doc.items.get(id)?.bbox; if (!x) continue; b = b ? [Math.min(b[0], x[0]), Math.min(b[1], x[1]), Math.max(b[2], x[2]), Math.max(b[3], x[3])] : [...x]; }
  return b;
}

async function editEntity(id) {
  const doc = editor.doc;
  const it = doc.items.get(id);
  if (!it) return;
  const e = it.e;
  editor.sel.clear(); editor.sel.add(id); editor.selectionChanged();
  if (e.type === 'TEXT' || e.type === 'MTEXT') {
    const plain = e.type === 'MTEXT' ? cleanMText(e.text) : e.text;
    const res = await askText({ title: 'Yazıyı düzenle', text: plain, height: e.textHeight, rotation: (e.rotation || 0) * R2D });
    if (!res) return;
    doc.modifyIds('Yazı düzenle', [id], (x) => {
      x.textHeight = res.height; x.rotation = res.rotation / R2D;
      if (x.type === 'MTEXT') { if (res.text !== plain) x.text = res.text.replace(/\n/g, '\\P'); }
      else x.text = res.text.replace(/\n/g, ' ');
    });
  } else {
    showTab('props');
  }
}

// Bul / değiştir
function textEntries() {
  const out = [];
  for (const id of doc.order) {
    const it = doc.items.get(id);
    const e = it.e;
    if (e.type === 'TEXT') out.push({ id, text: e.text, kind: 'TEXT' });
    else if (e.type === 'MTEXT') out.push({ id, text: cleanMText(e.text), kind: 'MTEXT' });
    else if (e.type === 'INSERT') for (const [i, a] of (e.attribs || []).entries()) out.push({ id, text: typeof a.text === 'object' ? a.text.text : a.text, kind: `${e.name}/${a.tag}`, attr: i });
  }
  return out;
}
function renderFind() {
  const box = $('#tab-find');
  const q = h('input', { id: 'findInput', placeholder: 'Aranacak metin (örn. NYY, B16, TP-1)…' });
  const rep = h('input', { placeholder: 'Yeni metin (değiştir)' });
  const cs = h('input', { type: 'checkbox' });
  const results = h('div', { class: 'find-results' });
  const info = h('div', { class: 'muted', style: 'margin-top:6px;font-size:12px' });
  let hits = [];
  const norm = (s) => (cs.checked ? s : s.toLocaleLowerCase('tr'));
  const search = () => {
    const s = q.value; results.replaceChildren(); hits = [];
    if (!s) { info.textContent = ''; return; }
    const n = norm(s);
    hits = textEntries().filter((t) => t.text && norm(t.text).includes(n));
    info.textContent = `${hits.length} sonuç`;
    for (const t of hits.slice(0, 500)) {
      results.append(h('button', { title: t.text, onclick: () => {
        editor.sel.clear(); editor.sel.add(t.id); editor.selectionChanged();
        const b = doc.items.get(t.id)?.bbox; if (b) { const w = Math.max(b[2] - b[0], b[3] - b[1]) * 6; const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2; renderer.zoomBox([cx - w / 2, cy - w / 2, cx + w / 2, cy + w / 2]); }
      } }, t.text, h('small', {}, t.kind)));
    }
  };
  q.addEventListener('input', search); cs.addEventListener('change', search);
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); results.querySelector('button')?.click(); } });
  const replaceAll = h('button', { class: 'btn small', onclick: () => {
    if (!q.value || !hits.length) { toast('Önce arama yapın', true); return; }
    const re = new RegExp(q.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), cs.checked ? 'g' : 'gi');
    const ids = [...new Set(hits.map((t) => t.id))];
    doc.modifyIds(`Değiştir: "${q.value}" → "${rep.value}"`, ids, (e) => {
      if (e.type === 'TEXT') e.text = e.text.replace(re, rep.value);
      else if (e.type === 'MTEXT') e.text = e.text.replace(re, rep.value);
      else if (e.type === 'INSERT') for (const a of e.attribs || []) { if (typeof a.text === 'object') a.text.text = (a.text.text || '').replace(re, rep.value); else a.text = (a.text || '').replace(re, rep.value); }
    });
    toast(`${hits.length} metin değiştirildi (Ctrl+Z ile geri alınabilir)`);
    search();
  } }, 'Tümünü değiştir');
  box.replaceChildren(q, h('label', { class: 'chk' }, cs, 'Büyük/küçük harf duyarlı'),
    h('div', { class: 'section-title' }, 'Değiştir'), h('div', { class: 'row' }, rep, replaceAll), info, results);
}


// ---------- Semboller ve metraj ----------
const CAT_NAMES = { priz: 'Prizler', anahtar: 'Anahtarlar', aydinlatma: 'Aydınlatma', pano: 'Pano / dağıtım', zayif: 'Zayıf akım / güvenlik', topraklama: 'Topraklama', tek_hat: 'Tek hat şeması' };
function renderSymbols() {
  const box = $('#tab-symbols');
  const size = h('input', { type: 'number', step: 'any', min: '0', placeholder: 'otomatik', value: app.symbolSize ? String(app.symbolSize) : '', onchange: (e) => { app.symbolSize = +e.target.value || null; } });
  const auto = h('input', { type: 'checkbox', checked: app.symbolAutoLayer !== false, onchange: (e) => { app.symbolAutoLayer = e.target.checked; } });
  const grid = h('div', { class: 'sym-grid' });
  let cat = null;
  for (const s of SYMBOLS) {
    if (s.cat !== cat) { cat = s.cat; grid.append(h('div', { class: 'cat-title' }, `${CAT_NAMES[cat] || cat} → ${SYMBOL_LAYERS[cat] || ''}`)); }
    grid.append(h('button', {
      class: 'sym-btn' + (app.activeSymbol === s.name ? ' active' : ''), 'data-name': s.name, title: `${s.label} (${s.name})`, html: symbolSvg(s, tess, 40),
      onclick: () => { app.activeSymbol = s.name; editor.run('symbol:' + s.name); canvas.focus(); },
    }));
    grid.lastChild.append(h('span', {}, s.label));
  }
  const dynGrid = h('div', { class: 'sym-grid' }, h('div', { class: 'cat-title' }, 'Dinamik semboller (görünürlük durumu: Özellik panelinden)'),
    ...DYNAMIC_SYMBOLS.map((d) => {
      const first = SYMBOLS.find((s) => s.name === d.states[0][1]);
      const b = h('button', { class: 'sym-btn', 'data-name': d.name, title: `${d.label}: ${d.states.map((s) => s[0]).join(' / ')}`, html: first ? symbolSvg(first, tess, 40) : '', onclick: () => { app.activeSymbol = d.name; editor.run('symbol:' + d.name); canvas.focus(); } });
      b.append(h('span', {}, d.label)); return b;
    }));
  box.replaceChildren(
    dynGrid,
    h('div', { class: 'prop-grid' }, h('label', {}, 'Sembol boyu'), size, h('label', {}, 'Oto. katman'), h('label', { class: 'chk', style: 'margin:0' }, auto, 'Kategoriye göre E-… katmanı')),
    h('p', { class: 'note' }, 'Sembole tıklayın, çizimde istediğiniz yerlere tıklayarak yerleştirin. Açı için komut satırına A90 yazın. Esc ile bitirin.'),
    grid,
    h('div', { class: 'section-title', id: 'blockList' }, 'Çizimdeki bloklar'),
    renderBlockList(),
    h('div', { class: 'section-title' }, 'Metraj (blok sayımı)'),
    renderCounts());
}
function renderBlockList() {
  const names = [...doc.blocks.keys()].filter((n) => !n.startsWith('*') && !/^VC_/.test(n)).sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
  const sc = h('input', { type: 'number', step: 'any', min: '0', value: String(app.blockScale || 1), onchange: (e) => { app.blockScale = +e.target.value || 1; } });
  const filter = h('input', { placeholder: 'Blok ara…' });
  const list = h('div', { class: 'find-results' });
  const fill = () => {
    const q = filter.value.toLocaleLowerCase('tr');
    list.replaceChildren(...names.filter((n) => !q || n.toLocaleLowerCase('tr').includes(q)).slice(0, 300).map((n) => h('button', { title: 'Eklemek için tıklayın', onclick: () => { app.activeSymbol = n; editor.run('symbol:' + n); canvas.focus(); } }, n, h('small', {}, `${doc.blocks.get(n).entities?.length || 0} nesne`))));
    if (!names.length) list.append(h('div', { class: 'muted' }, 'Tanımlı blok yok. Seçili nesnelerden blok için B komutu.'));
  };
  filter.addEventListener('input', fill); fill();
  return h('div', {}, h('div', { class: 'row' }, filter, h('label', { style: 'flex:0 0 90px' }, 'Ölçek', sc)), list);
}
function renderCounts() {
  const wrap = h('div');
  const onlySel = h('input', { type: 'checkbox' });
  const table = h('table', { class: 'count-table' });
  const fill = () => {
    const rows = countBlocks(doc, onlySel.checked && editor.sel.size ? [...editor.sel] : null);
    table.replaceChildren(h('tr', {}, h('th', {}, 'Blok / sembol'), h('th', {}, 'Katman'), h('th', { style: 'text-align:right' }, 'Adet')));
    const lbl = (n) => SYMBOLS.find((s) => s.name === n)?.label || n;
    for (const r of rows) table.append(h('tr', { title: 'Tıkla: bu bloğun tüm eklemelerini seç', onclick: () => { editor.sel.clear(); for (const [id, it] of doc.items) if (it.e.type === 'INSERT' && it.e.name === r.name) editor.sel.add(id); editor.selectionChanged(); } },
      h('td', {}, lbl(r.name)), h('td', {}, [...r.layers].join(', ')), h('td', { class: 'n' }, String(r.count))));
    if (!rows.length) table.append(h('tr', {}, h('td', { colspan: '3', class: 'muted' }, 'Çizimde blok ekleme yok')));
    return rows;
  };
  const csv = h('button', { class: 'btn small', onclick: () => {
    const rows = fill();
    const lbl = (n) => SYMBOLS.find((s) => s.name === n)?.label || n;
    const txt = '﻿Blok;Açıklama;Katman;Adet\r\n' + rows.map((r) => [r.name, lbl(r.name), [...r.layers].join(' '), r.count].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
    saveBlob(baseName() + '_metraj.csv', txt, 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
  } }, 'CSV (Excel) indir');
  onSlChange = fill;
  onlySel.addEventListener('change', fill);
  fill();
  wrap.append(h('div', { class: 'row' }, h('label', { class: 'chk', style: 'margin:0' }, onlySel, 'Yalnız seçimde say'), csv), table);
  return wrap;
}
let onSlChange = null;

// ---------- Gerilim düşümü ----------
const calcState = { phase: 3, U: 400, P: 10, I: '', cosphi: 0.9, L: 50, S: 4, mat: 'Cu', x: 0.08, parallel: 1, limit: 3, extra: 0, cable: 'NYY', cores: '' };
function selectionLengthM() {
  let L = 0, n = 0;
  for (const id of editor.sel) {
    const e = doc.items.get(id)?.e;
    const P = e && piecesOf(e);
    if (!P) continue;
    n++;
    for (const pc of P.pieces) L += pc.k === 'L' ? Math.hypot(pc.b[0] - pc.a[0], pc.b[1] - pc.a[1]) : Math.abs(pc.sw) * pc.r;
  }
  return n ? { m: L * unitToMeter(doc.units), n } : null;
}
let calcKind = 'vd';
function renderCalc() {
  const box = $('#tab-calc');
  const kindSel = h('select', { onchange: (e) => { calcKind = e.target.value; renderCalc(); } },
    h('option', { value: 'vd', selected: calcKind === 'vd' }, 'Gerilim düşümü'), h('option', { value: 'comp', selected: calcKind === 'comp' }, 'Kompanzasyon (kVAr)'), h('option', { value: 'sc', selected: calcKind === 'sc' }, 'Trafo kısa devre akımı'),
    h('option', { value: 'earth', selected: calcKind === 'earth' }, 'Topraklama direnci'), h('option', { value: 'therm', selected: calcKind === 'therm' }, 'Kısa devre ısıl dayanımı (S ≥ I√t/k)'), h('option', { value: 'iz', selected: calcKind === 'iz' }, 'Akım taşıma kapasitesi (Iz)'));
  for (const c of EXT.calcs) kindSel.append(h('option', { value: 'ext:' + c.key, selected: calcKind === 'ext:' + c.key }, c.label));
  { const xc = EXT.calcs.find((c) => 'ext:' + c.key === calcKind); if (xc) { box.replaceChildren(kindSel, xc.render()); return; } }
  if (calcKind === 'iz') { box.replaceChildren(kindSel, renderIz()); return; }
  if (calcKind === 'earth') { box.replaceChildren(kindSel, renderEarth()); return; }
  if (calcKind === 'therm') { box.replaceChildren(kindSel, renderThermal()); return; }
  if (calcKind === 'comp') { box.replaceChildren(kindSel, renderComp()); return; }
  if (calcKind === 'sc') { box.replaceChildren(kindSel, renderSc()); return; }
  const st = calcState;
  const res = h('div', { class: 'result' });
  const inp = (k, attrs = {}) => { const el = h('input', { type: 'number', step: 'any', value: String(st[k]), ...attrs, oninput: (e) => { st[k] = e.target.value === '' ? '' : +e.target.value; update(); } }); return el; };
  const sel = (k, opts) => { const el = h('select', { onchange: (e) => { st[k] = isNaN(+e.target.value) ? e.target.value : +e.target.value; if (k === 'phase') { st.U = st.phase === 3 ? 400 : 230; uIn.value = String(st.U); } update(); } }); for (const [v, l] of opts) el.append(h('option', { value: String(v), selected: String(st[k]) === String(v) }, l)); return el; };
  const uIn = inp('U');
  const lIn = inp('L');
  const fromSel = h('button', { class: 'btn small', title: 'Seçili çizgi/polyline/yay uzunluklarının toplamı (çizim birimi → metre)', onclick: () => {
    const r = selectionLengthM();
    if (!r) { toast('Önce kablo güzergâhını (çizgi/polyline) seçin', true); return; }
    st.L = +(r.m * (1 + (+st.extra || 0) / 100)).toFixed(2); lIn.value = String(st.L); update();
    toast(`${r.n} nesne, ${fmt(r.m, 2)} m${st.extra ? ` + %${st.extra} pay` : ''} (birim: ${editor.unitName() || '?'})`);
  } }, 'Seçimden al');
  const grid = h('div', { class: 'prop-grid' });
  const add = (l, el) => grid.append(h('label', {}, l), el);
  add('Sistem', sel('phase', [[3, '3 faz (400 V)'], [1, '1 faz (230 V)']]));
  add('Gerilim U [V]', uIn);
  add('Güç P [kW]', inp('P'));
  add('veya Akım I [A]', inp('I', { placeholder: 'P yerine' }));
  add('cos φ', inp('cosphi', { min: '0.1', max: '1', step: '0.01' }));
  add('Uzunluk L [m]', h('div', { class: 'row' }, lIn, fromSel));
  add('Güzergâh payı [%]', inp('extra'));
  add('İletken', sel('mat', [['Cu', 'Bakır (k=56)'], ['Al', 'Alüminyum (k=35)']]));
  add('Kesit S [mm²]', sel('S', SECTIONS.map((s) => [s, String(s).replace('.', ',')])));
  add('Paralel kablo', inp('parallel', { min: '1', step: '1' }));
  add("Reaktans x' [Ω/km]", inp('x'));
  add('Sınır [%]', inp('limit'));
  add('Kablo tipi', h('input', { value: st.cable, oninput: (e) => { st.cable = e.target.value; update(); } }));
  const insertBtn = h('button', { class: 'btn small', onclick: () => insertCalcNote() }, 'Sonucu çizime yaz');
  function update() {
    const o = { ...st, I: st.I || 0, P: st.I ? 0 : st.P };
    const r = voltageDrop(o);
    const ok = r.pct <= st.limit;
    const minS = minSection(o, st.limit);
    res.replaceChildren(
      h('div', {}, `I  = ${fmt(r.I, 2)} A   (P = ${fmt(r.P, 2)} kW)`),
      h('div', {}, `R  = ${fmt(r.R, 4)} Ω   X = ${fmt(r.X, 4)} Ω`),
      h('div', {}, `ΔU = ${fmt(r.dU, 2)} V`),
      h('div', {}, '%e = ', h('span', { class: ok ? 'ok' : 'bad' }, `${fmt(r.pct, 2)} %  ${ok ? '≤' : '>'} %${fmt(st.limit, 2)}  ${ok ? 'UYGUN' : 'UYGUN DEĞİL'}`)),
      h('div', {}, `Sınırı sağlayan en küçük kesit: ${minS ? String(minS).replace('.', ',') + ' mm²' : `> ${SECTIONS.at(-1)} mm² (paralel kablo gerekir)`}`));
    calcState.last = { r, ok, minS };
  }
  update();
  box.replaceChildren(kindSel, grid, res, h('div', { class: 'row', style: 'margin-top:8px' }, insertBtn),
    h('p', { class: 'note' }, "3F: ΔU = √3·I·L·(R'·cosφ + X'·sinφ), 1F: ΔU = 2·I·L·(R'·cosφ + X'·sinφ), R' = 1/(k·S). x'=0 için klasik %e = 100·P·L/(k·S·U²) (1F: 200·…). Sınır değerleri proje türüne ve ilgili yönetmeliğe göre kontrol edilmelidir (aydınlatma ve kuvvet hatları için farklı sınırlar uygulanır). Akım taşıma kapasitesi ve kısa devre kontrolü bu modülde yapılmaz."));
}
const compState = { P: 100, c1: 0.75, c2: 0.95, n: 5, pat: '1:2:2', round: 2.5, Sk: '', Sr: '', uk: '', p: '0', Un: 400, Ur: '' };
function renderComp() {
  const st = compState, res = h('div', { class: 'result' });
  const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(st[k] ?? ''), ...a, oninput: (e) => { st[k] = e.target.value === '' ? '' : +e.target.value; upd(); } });
  const sel = (k, opts) => h('select', { onchange: (e) => { st[k] = e.target.value; upd(); } }, ...opts.map(([v, l]) => h('option', { value: v, selected: String(st[k]) === v }, l)));
  const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
  const add = (l, el) => g.append(h('label', {}, l), el);
  add('Aktif güç P [kW]', inp('P')); add('Mevcut cos φ₁', inp('c1', { step: '0.01' })); add('Hedef cos φ₂', inp('c2', { step: '0.01' }));
  add('Kademe sayısı', inp('n', { step: '1', min: '1' })); add('Kademe deseni', sel('pat', [['1:1', '1:1:1:…'], ['1:2:2', '1:2:2:…'], ['1:2:4', '1:2:4:4:…']]));
  add('Birim adım yuvarlama [kVAr]', inp('round', { step: '0.5' }));
  add('Bara kısa devre gücü Sk [MVA] (boş: trafodan)', inp('Sk')); add('Trafo Sr [kVA] / uk [%]', h('div', { class: 'row' }, inp('Sr'), inp('uk')));
  add('Reaktör oranı p', sel('p', [['0', 'Yok (düz kondansatör)'], ['5.67', '%5,67'], ['7', '%7'], ['14', '%14']]));
  add('Şebeke Un / kond. anma Ur [V]', h('div', { class: 'row' }, inp('Un'), inp('Ur')));
  function upd() {
    const Qc = requiredQc(+st.P, +st.c1, +st.c2);
    const Q1 = +st.P * tanOf(+st.c1);
    const plan = Qc > 0 ? stepPlan(Qc, st.pat, +st.n || 1, +st.round || 0) : null;
    const Sk = +st.Sk > 0 ? +st.Sk : +st.Sr > 0 && +st.uk > 0 ? (+st.Sr / 1000) * 100 / +st.uk : null;
    const p = +st.p || 0;
    const det = p > 0 ? detuned({ p, Un: +st.Un || 400, Qr: 1, Ur: +st.Ur || 0 }) : null;
    const out = [
      h('div', {}, `Q₁ = P·tanφ₁ = ${fmt(Q1, 2)} kVAr   Qc = P·(tanφ₁ − tanφ₂) = `, h('b', {}, `${fmt(Qc, 2)} kVAr`)),
      h('div', {}, `Hedefte endüktif reaktif / aktif oranı = tanφ₂ = %${fmt(tanOf(+st.c2) * 100, 1)} (dağıtım şirketi / mevzuat sınırıyla karşılaştırın)`),
    ];
    if (plan) {
      out.push(h('div', {}, `Kademeler: ${plan.steps.map((q) => fmt(q, 2)).join(' + ')} = ${fmt(plan.total, 2)} kVAr   (birim ${fmt(plan.unit, 2)} kVAr, ${plan.levels} kademe seviyesi, çözünürlük ${fmt(plan.resolution, 2)} kVAr)`));
      if (Sk) {
        const tb = h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...['Devredeki Q kVAr', 'h_r = √(Sk/Q)', 'f_r Hz', 'Durum'].map((t) => h('th', {}, t)))));
        const body = h('tbody'); let cum = 0;
        for (const q of plan.steps) { cum += q; const r = resonance(Sk, cum); body.append(h('tr', {}, h('td', { class: 'n' }, fmt(cum, 2)), h('td', { class: 'n' }, fmt(r.hr, 2)), h('td', { class: 'n' }, fmt(r.fr, 0)), h('td', {}, p > 0 ? h('span', { class: 'ok' }, `filtreli (fr = ${fmt(det.fr, 0)} Hz)`) : r.near.length ? h('span', { class: 'bad' }, `${r.near.join(', ')}. harmoniğe yakın — rezonans riski`) : h('span', { class: 'ok' }, 'karakteristik harmoniklerden uzak')))); }
        tb.append(body); out.push(h('div', {}, `Sk = ${fmt(Sk, 2)} MVA${+st.Sk > 0 ? '' : ' (trafo: Sr·100/uk, şebeke empedansı ihmal)'}`), tb);
      }
    }
    if (det) {
      out.push(h('div', {}, `Reaktör p = %${fmt(p, 2)}: fr = 50/√p = ${fmt(det.fr, 1)} Hz (h = ${fmt(det.hr, 2)}), kondansatör gerilimi Uc = Un/(1−p) = `, h('span', { class: det.ok ? 'ok' : 'bad' }, `${fmt(det.Uc, 1)} V${+st.Ur > 0 ? (det.ok ? ` ≤ Ur ${fmt(st.Ur, 0)} V` : ` > Ur ${fmt(st.Ur, 0)} V — daha yüksek anma gerilimli kondansatör seçin`) : ''}`)));
      if (+st.Ur > 0 && plan) out.push(h('div', {}, `Etiket gücü (Ur'de) ihtiyacı: her kademe için Qr = Q·(1−p)·(Ur/Un)² → ${plan.steps.map((q) => fmt(q * (1 - p / 100) * (+st.Ur / (+st.Un || 400)) ** 2, 2)).join(' / ')} kVAr`));
    }
    res.replaceChildren(...out);
  }
  upd();
  return h('div', {}, g, res, h('p', { class: 'note' }, 'h_r ≈ √(Sk/Qc) paralel rezonans yaklaşımıdır; 5, 7, 11, 13. harmoniklerin ±%10 yakınında uyarı verilir. Filtreli kademede fr = f/√p, Uc = Un/(1−p), verilen güç Q = Qr·(Un/Ur)²/(1−p). Reaktif oran sınırları ve hedef cos φ dağıtım şirketi şartları ile mevzuata göre belirlenmelidir; harmonik ölçümü yapılmış tesislerde filtre seçimi ölçüme dayanmalıdır.'));
}

const scState = { Sn: 1000, U: 400, uk: 6, Pk: 0, Ssc: 0, c: 1.1, L: 0, S: 0 };
function renderSc() {
  const st = scState, res = h('div', { class: 'result' });
  const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(st[k] ?? ''), ...a, oninput: (e) => { st[k] = +e.target.value; upd(); } });
  const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
  const cSel = h('select', { onchange: (e) => { st.c = +e.target.value; upd(); } }, h('option', { value: '1.1', selected: (st.c ?? 1.1) !== 1.05 }, '1,10'), h('option', { value: '1.05', selected: st.c === 1.05 }, '1,05'));
  g.append(h('label', {}, 'Trafo gücü SrT [kVA]'), inp('Sn'), h('label', {}, 'AG gerilimi U [V]'), inp('U'), h('label', {}, 'ukr [%]'), inp('uk'), h('label', {}, 'PkrT [kW] (0 = R ihmal)'), inp('Pk'),
    h('label', {}, 'OG S"kQ [MVA] (0 = sonsuz)'), inp('Ssc'), h('label', {}, 'cmax'), cSel, h('label', {}, 'Kablo L [m] (0 = bara)'), inp('L'), h('label', {}, 'Kablo S [mm²] (Cu)'), inp('S'));
  function upd() {
    const c = st.c ?? 1.1, U = +st.U || 400;
    const Q = networkZ({ SkQ: st.Ssc, Un: U, c });
    const T = transformerZ({ Sr: st.Sn, uk: st.uk, Pk: st.Pk, Ur: U, cmax: c });
    if (!T) { res.replaceChildren(h('div', {}, 'Trafo gücü ve uk girin')); return; }
    const bus = shortCircuit(zAdd(Q, T), { Un: U, c });
    const Zc = +st.L > 0 && +st.S > 0 ? cableZ({ L: st.L, S: st.S, x: 0.08 }) : null;
    const end = Zc ? shortCircuit(zAdd(zAdd(Q, T), Zc), { Un: U, c }) : null;
    const mo = (v) => fmt(v * 1000, 3);
    res.replaceChildren(
      h('div', {}, `Ir = SrT/(√3·U) = ${fmt(T.Ir, 1)} A`),
      h('div', {}, `ZQ = ${Q.Z ? mo(Q.Z) + ' mΩ' : '0 (sonsuz şebeke)'}   ZT = ${mo(T.ZT)} mΩ (RT ${mo(T.RT)}, XT ${mo(T.XT)})   KT = ${fmt(T.KT, 4)}`),
      h('div', {}, 'Trafo AG barası: I"k3 = ', h('b', {}, `${fmt(bus.Ik3 / 1000, 2)} kA`), `   κ = ${fmt(bus.kappa, 3)}   ip = ${fmt(bus.ip / 1000, 2)} kA`),
      end ? h('div', {}, `${fmt(st.L, 0)} m, ${fmt(st.S, 0)} mm² sonunda: I"k3 = `, h('b', {}, `${fmt(end.Ik3 / 1000, 2)} kA`), `   κ = ${fmt(end.kappa, 3)}   ip = ${fmt(end.ip / 1000, 2)} kA`) : '');
  }
  upd();
  return h('div', {}, g, res, h('p', { class: 'note' }, 'IEC 60909-0 empedans yöntemi (uzak-jeneratör kısa devresi, en büyük akım): ZQ = c·Un²/S"kQ (XQ = 0,995·ZQ, RQ = 0,1·XQ), ZT = ukr·Ur²/Sr, RT = PkrT·Ur²/Sr², KT = 0,95·cmax/(1+0,6·xT); kablo 20 °C, x′ = 0,08 Ω/km. Motor katkısı dahil değildir. Proje panoları için pano diyaloğundaki "Kaynak / trafo" zincirini kullanın.'));
}

const earthState = { rho: 100, L: 1.5, d: 0.0254, n: 1, eta: 0.8, A: 400, Lm: 200, target: 5 };
function renderEarth() {
  const st = earthState, res = h('div', { class: 'result' });
  const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(st[k]), ...a, oninput: (e) => { st[k] = +e.target.value; upd(); } });
  const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
  const add = (l, el) => g.append(h('label', {}, l), el);
  add('Toprak özdirenci ρ [Ω·m]', inp('rho')); add('Çubuk boyu L [m]', inp('L')); add('Çubuk çapı d [m]', inp('d', { step: '0.001' }));
  add('Paralel çubuk sayısı n', inp('n', { step: '1', min: '1' })); add('Verim η (aralığa bağlı)', inp('eta', { step: '0.05' }));
  add('Ağ alanı A [m²]', inp('A')); add('Ağ iletken uzunluğu [m]', inp('Lm')); add('Hedef R [Ω]', inp('target'));
  function upd() {
    const R1 = rodResistance(st.rho, st.L, st.d);
    const Rn = parallelRods(R1, Math.max(1, Math.round(st.n)), st.eta || 1);
    const Rm = meshResistance(st.rho, st.A, st.Lm);
    let need = 1; while (need < 200 && parallelRods(R1, need, st.eta || 1) > st.target) need++;
    res.replaceChildren(
      h('div', {}, `Tek çubuk: R₁ = ρ/(2πL)·ln(4L/d) = ${fmt(R1, 2)} Ω`),
      h('div', {}, `${Math.round(st.n)} çubuk: R ≈ R₁/(n·η) = `, h('span', { class: Rn <= st.target ? 'ok' : 'bad' }, `${fmt(Rn, 2)} Ω`)),
      h('div', {}, `Hedef ${fmt(st.target, 2)} Ω için (aynı η ile) ≈ ${need < 200 ? need : '>200'} çubuk`),
      h('div', {}, 'Ağ (Laurent–Niemann): R = ρ/4·√(π/A) + ρ/L = ', h('span', { class: Rm <= st.target ? 'ok' : 'bad' }, `${fmt(Rm, 2)} Ω`)));
  }
  upd();
  return h('div', {}, g, res, h('p', { class: 'note' }, 'Bağıntılar homojen toprak için yaklaşıktır. η çubuk aralığı/boyu oranına göre değişir (aralık ≥ 2L için genellikle daha yüksek). ρ yerinde ölçümle (Wenner) belirlenmeli; sonuç ölçümle doğrulanmalı ve ilgili topraklama yönetmeliği sınırlarıyla karşılaştırılmalıdır.'));
}

const izState = { ins: 'PVC', method: 'C', loaded: 3, ambient: 30, group: 1, groupMode: 'bunch', S: 16, In: 63 };
function renderIz() {
  const st = izState, res = h('div', { class: 'result' });
  const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(st[k]), ...a, oninput: (e) => { st[k] = +e.target.value; upd(); } });
  const sel = (k, opts) => h('select', { onchange: (e) => { st[k] = isNaN(+e.target.value) ? e.target.value : +e.target.value; upd(); } }, ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(st[k]) === String(v) }, l)));
  const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
  const add = (l, el) => g.append(h('label', {}, l), el);
  add('Yalıtım', sel('ins', [['PVC', 'PVC 70 °C (NYM, NYY, H05VV)'], ['XLPE', 'XLPE/EPR 90 °C (N2XH, N2XY)']]));
  add('Döşeme', sel('method', Object.entries(METHODS)));
  add('Yüklü iletken', sel('loaded', [[2, '2 (1 faz)'], [3, '3 (3 faz)']]));
  add('Ortam sıcaklığı [°C]', inp('ambient'));
  add('Gruplanan devre', inp('group', { step: '1' }));
  add('Gruplama düzeni', sel('groupMode', [['bunch', 'Demet / boru / kapalı'], ['layer', 'Duvarda tek sıra']]));
  add('Kesit S [mm²] (Cu)', sel('S', IZ_SECTIONS.map((x) => [x, String(x).replace('.', ',')])));
  add('Koruma In [A]', inp('In'));
  function upd() {
    const o = { ...st };
    const r = izCorrected(st.S, o);
    const need = minSectionForIn(st.In, o);
    if (!r) { res.replaceChildren(h('div', { class: 'bad' }, 'Bu koşullar için tablo değeri yok (ortam sıcaklığı yalıtım sınırını aşıyor olabilir)')); return; }
    res.replaceChildren(
      h('div', {}, `Iz (tablo, 30 °C) = ${fmt(r.Iz, 1)} A   kθ = ${fmt(r.kt, 2)}   kg = ${fmt(r.kg, 2)}`),
      h('div', {}, `Iz′ = ${fmt(r.Iz, 1)} × ${fmt(r.kt, 2)} × ${fmt(r.kg, 2)} = `, h('span', { class: r.IzC >= st.In ? 'ok' : 'bad' }, `${fmt(r.IzC, 1)} A`), `  → In ${fmt(st.In, 0)} A ${r.IzC >= st.In ? '≤ Iz′ UYGUN' : '> Iz′ UYGUN DEĞİL'}`),
      h('div', {}, `In = ${fmt(st.In, 0)} A için en küçük kesit: ${need ?? '>300'} mm²`));
  }
  upd();
  return h('div', {}, g, res, h('p', { class: 'note' }, 'IEC 60364-5-52: Iz Tablo B.52.4 (PVC) / B.52.5 (XLPE), bakır iletken, ortam havası 30 °C; kθ Tablo B.52.14 (aradaki sıcaklıkta bir üst değer), kg Tablo B.52.17. Koşul: Ib ≤ In ≤ Iz′ (IEC 60898 MCB ve IEC 60947-2 şalterlerde I2 ≤ 1,45·Iz kendiliğinden sağlanır). Toprak altı döşeme (D) ve alüminyum için üretici tablosu kullanılmalıdır.'));
}

const thermState = { I: 10, t: 0.1, kKey: 'Cu-PVC', S: 16 };
function renderThermal() {
  const st = thermState, res = h('div', { class: 'result' });
  const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(st[k]), ...a, oninput: (e) => { st[k] = +e.target.value; upd(); } });
  const ksel = h('select', { onchange: (e) => { st.kKey = e.target.value; upd(); } }, ...Object.entries(K_THERMAL).map(([n, v]) => h('option', { value: n, selected: n === st.kKey }, `${n.replace('-', ' / ')} — k=${v}`)));
  const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
  const add = (l, el) => g.append(h('label', {}, l), el);
  add('Kısa devre akımı I [kA]', inp('I')); add('Açma süresi t [s]', inp('t', { step: '0.01' })); add('İletken / yalıtım', ksel); add('Seçilen kesit S [mm²]', inp('S'));
  function upd() {
    const k = K_THERMAL[st.kKey];
    const Smin = thermalMinSection(st.I, st.t, k);
    const Imax = thermalMaxCurrent(st.S, st.t, k);
    const std = SECTIONS.find((s) => s >= Smin - 1e-9);
    res.replaceChildren(
      h('div', {}, `S_min = I·√t / k = ${fmt(st.I * 1000, 0)}·√${fmt(st.t, 3)} / ${k} = ${fmt(Smin, 2)} mm²  → standart ${std ?? '>300'} mm²`),
      h('div', {}, `${fmt(st.S, 1)} mm² için izin verilen: `, h('span', { class: Imax >= st.I ? 'ok' : 'bad' }, `${fmt(Imax, 2)} kA (${fmt(st.t, 3)} s)`), Imax >= st.I ? '  UYGUN' : '  UYGUN DEĞİL'));
  }
  upd();
  return h('div', {}, g, res, h('p', { class: 'note' }, 'Adyabatik bağıntı t ≤ 5 s için geçerlidir. k değerleri IEC 60364-4-43 (faz iletkenleri) içindir; koruma iletkenleri için IEC 60364-5-54 tablolarındaki k değerleri kullanılmalıdır. t, koruma cihazının akım-zaman eğrisinden okunmalıdır.'));
}

function insertCalcNote() {
  const st = calcState, r = st.last?.r;
  if (!r) return;
  const b = selBox();
  const ext = doc.extents();
  const at = b ? [b[2], b[3]] : ext ? [ext[0], ext[3]] : [0, 0];
  const hgt = app.textHeight || editor.defaultTextHeight();
  const name = 'E-HESAP';
  if (!doc.layers.has(name)) doc.addLayer(name, '#00ff7f');
  const lines = [
    `${st.cable} ${st.parallel > 1 ? st.parallel + 'x(' : ''}${st.phase === 3 ? (st.cores || '4x') : (st.cores || '3x')}${String(st.S).replace('.', ',')}${st.parallel > 1 ? ')' : ''} mm² ${st.mat}`,
    `L=${fmt(st.L, 1)} m  P=${fmt(r.P, 2)} kW  I=${fmt(r.I, 1)} A  cosφ=${fmt(st.cosphi, 2)}`,
    `ΔU=${fmt(r.dU, 2)} V  %e=${fmt(r.pct, 2)} (sınır %${fmt(st.limit, 2)}) ${st.last.ok ? 'UYGUN' : 'UYGUN DEĞİL'}`,
  ];
  doc.addEntities('Gerilim düşümü notu', [{ type: 'MTEXT', layer: name, colorIndex: 256, insertionPoint: { x: at[0] + hgt, y: at[1] + hgt * 4 }, textHeight: hgt, rectWidth: 0, attachmentPoint: 1, text: lines.join('\\P'), rotation: 0, lineSpacing: 1 }]);
  toast('Hesap notu E-HESAP katmanına eklendi');
}

// ---------- Otomatik kurtarma (IndexedDB) ----------
const IDB = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((res, rej) => {
      try {
        const r = indexedDB.open('voltcad', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => { this.db = r.result; res(this.db); };
        r.onerror = () => rej(r.error);
      } catch (e) { rej(e); }
    });
  },
  async put(k, v) { const db = await this.open(); return new Promise((res, rej) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); },
  async get(k) { const db = await this.open(); return new Promise((res, rej) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); },
  async del(k) { const db = await this.open(); return new Promise((res) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').delete(k); tx.oncomplete = res; tx.onerror = res; }); },
};
let lastAutosave = 0;
setInterval(async () => {
  if (!doc.dirty || !doc.items.size || Date.now() - lastAutosave < 60000) return;
  try { await IDB.put('recovery', { name: app.fileName, time: Date.now(), vcad: vcadJson() }); lastAutosave = Date.now(); } catch { /* yok say */ }
}, 15000);
doc.on((k) => { if (k === 'load') IDB.del('recovery').catch(() => {}); });
async function checkRecovery() {
  try {
    const r = await IDB.get('recovery');
    if (!r?.dxf && !r?.vcad) return;
    const when = new Date(r.time).toLocaleString('tr-TR');
    const ok = await confirmDialog('Kurtarılabilir çizim bulundu', `"${r.name}" için ${when} tarihli otomatik kayıt var (kaydedilmemiş değişiklikler). Açılsın mı?`, 'Kurtar');
    if (ok) {
      const base0 = (r.name || 'kurtarilan').replace(/\.(dwg|dxf|vcad)$/i, '');
      if (r.vcad) await openVcad(base0 + '_kurtarilan.vcad', new TextEncoder().encode(r.vcad).buffer);
      else await openBuffer(base0 + '_kurtarilan.dxf', new TextEncoder().encode(r.dxf).buffer);
      doc.dirty = true; updateTitle();
    } else await IDB.del('recovery');
  } catch { /* yok say */ }
}

// ---------- Son dosyalar (masaüstü) ----------
function recentFiles() { try { return JSON.parse(localStorage.getItem('voltcad.recent') || '[]'); } catch { return []; } }
function pushRecent(path) {
  if (!path) return;
  const list = [path, ...recentFiles().filter((p) => p !== path)].slice(0, 10);
  try { localStorage.setItem('voltcad.recent', JSON.stringify(list)); } catch { /* yok say */ }
  renderRecent();
}
function renderRecent() {
  const box = $('#recentList');
  if (!box) return;
  const list = desktop ? recentFiles() : [];
  box.replaceChildren(...(list.length ? [h('div', { class: 'section-title' }, 'Son açılanlar')] : []),
    ...list.map((p) => h('button', { class: 'link recent', title: p, onclick: async () => { const f = await desktop.openPath(p); if (f) openBuffer(f.name, f.data, f.path); else toast('Dosya bulunamadı: ' + p, true); } }, p.split(/[\\/]/).pop())));
}

// ---------- PWA (web sürümü çevrimdışı) ----------
if (!desktop && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost') && !import.meta.env?.DEV) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

// Yüklenmiş PWA: işletim sisteminden DWG/DXF ile açma
if (!desktop && 'launchQueue' in window) {
  window.launchQueue.setConsumer(async (p) => { const fh = p.files?.[0]; if (fh) openFile(await fh.getFile()); });
}

// ---------- AutoLISP ----------
const lispLog = [];
function lispPrint(s) {
  lispLog.push(s);
  if (lispLog.length > 2000) lispLog.splice(0, 500);
  const pre = $('#lispOut');
  if (pre) { pre.textContent = lispLog.join(''); pre.scrollTop = pre.scrollHeight; }
  const last = s.replace(/^\n+/, '').split('\n').filter(Boolean).pop();
  if (last && !$('#panel').classList.contains('hidden')) $('#stSnap').textContent = '';
  if (last) app.prompt(last.slice(0, 120));
}
const lispHost = {
  doc, editor, app,
  print: lispPrint,
  alert: (s) => confirmDialog('LISP', s, 'Tamam'),
  getPoint: (prompt, base, ig, allowText) => editor.ask('point', prompt.replace(/^\n+/, ''), base, { allowText: allowText || !!ig?.kw?.length }),
  getString: (prompt, spaces) => editor.ask('string', prompt.replace(/^\n+/, ''), null, { spaces }),
  getSelection: (prompt) => editor.askSelection(prompt.replace(/^\n+/, '')),
  command: (args) => cmdEngine.run(args),
  vfs: new Map(),
  onVfsChange: () => { clearTimeout(lispHost._vt); lispHost._vt = setTimeout(async () => { try { await IDB.put('lisp-vfs', [...lispHost.vfs.entries()]); } catch { /* yok say */ } if (!$('#tab-lisp').classList.contains('hidden')) renderLisp(); }, 200); },
  pickFile: async (accept) => {
    let f;
    if (desktop) { const r = await desktop.openFile(accept ? [{ name: accept, extensions: [accept.replace('.', '')] }] : undefined); if (!r) return null; f = { name: r.name, text: decodeText(r.data) }; }
    else { const x = await pickFile(accept || ''); if (!x) return null; f = { name: x.name, text: decodeText(await x.arrayBuffer()) }; }
    lispHost.vfs.set(f.name, f.text); lispHost.onVfsChange(); return f.name;
  },
  loadSource: async (name) => { const lib = await getLispLib(); const f = lib.find((x) => x.name.toLowerCase() === name.toLowerCase() || x.name.toLowerCase() === (name + '.lsp').toLowerCase()); return f?.code ?? null; },
};
const lisp = new Lisp(lispHost);
const cmdEngine = new CommandEngine({ doc, editor, app, getPoint: lispHost.getPoint, getString: lispHost.getString, getSelection: lispHost.getSelection,
  evalLisp: (s) => lisp.evalString(s), runLispCommand: (n) => runLispCmd(n),
  get lastPoint() { return lispHost.lastPoint; }, set lastPoint(v) { lispHost.lastPoint = v; },
  get prevSelection() { return lispHost.prevSelection; }, set prevSelection(v) { lispHost.prevSelection = v; } });
async function runLispCmd(name) {
  if (!lisp.commandFn(name)) return false;
  lispPrint(`\nKomut: ${name.toUpperCase()}`);
  lisp.steps = 0;
  try { await lisp.runCommand(name); }
  catch (err) { if (!err.lispCancel) { lispPrint('\n; hata: ' + err.message); toast(`${name}: ${err.message}`, true); } else lispPrint('\n*İptal*'); }
  finally { if (editor.tool?.name === 'lispask') editor.cancel(true); app.prompt('Komut:'); renderer.request(); }
  return true;
}
app.lispCommand = (name) => {
  const n = name.toUpperCase();
  if (n === 'APPLOAD' || n === 'VLIDE' || n === 'LISP') { showTab('lisp'); return true; }
  if (n === 'SCRIPT' || n === 'SCR') { importDialog('.scr', [{ name: 'AutoCAD script', extensions: ['scr'] }]); return true; }
  if (n === 'PUBLISH') { publishLayouts(); return true; }
  if (n === 'PDFIMPORT') { importDialog('.pdf', [{ name: 'PDF', extensions: ['pdf'] }]); return true; }
  if (!lisp.commandFn(n)) return false;
  runLispCmd(n);
  return true;
};
app.focusCommand = () => $('#cmdInput').focus();
app.cmdText = () => $('#cmdInput').value;
$('#cmdInput').addEventListener('input', () => { if (editor.dyn) renderer.requestOverlay(); });
app.confirm = (t, s, ok) => confirmDialog(t, s, ok);
app.save = () => saveDxf(false);

// eklenti LISP fonksiyonları
for (const fn of EXT.lispInstallers) { try { fn(lisp, lispHost); } catch (err) { console.warn('LISP eklentisi', err); } }

// ---------- DCL diyalogları ----------
installDcl(lisp, {
  dclSource: async (n) => {
    const low = n.toLowerCase();
    for (const [k, v] of lispHost.vfs) if (k.toLowerCase() === low) return v;
    const lib = await getLispLib();
    return lib.find((f) => f.name.toLowerCase() === low)?.code ?? null;
  },
  showDialog: (tree, c, run) => new Promise((resolve) => {
    const dlg = $('#dlg');
    const els = new Map(); // key -> {el, kind}
    const clusters = [];
    let closed = false;
    const finish = () => { if (closed) return; closed = true; dlg.close(); };
    dlg.replaceChildren();
    const form = h('form', { method: 'dialog', class: 'dcl' });
    const lbl = (n) => String(n.attrs?.label ?? '');
    const build = (n, cluster = null) => {
      const a = n.attrs || {}, key = a.key != null ? String(a.key) : null;
      const kids = () => (n.children || []).map((ch) => build(ch, /radio/.test(n.type) ? (cluster || { key, items: [] }) : cluster)).filter(Boolean);
      switch (n.type) {
        case 'dialog': return h('div', { class: 'dcl-col' }, ...kids());
        case 'row': case 'column': case 'radio_row': case 'radio_column': case 'concatenation': case 'paragraph': {
          let cl = cluster;
          if (/radio/.test(n.type)) { cl = { key, items: [] }; clusters.push(cl); }
          const box = h('div', { class: /row|concat/.test(n.type) ? 'dcl-row' : 'dcl-col' }, ...(n.children || []).map((ch) => build(ch, cl)).filter(Boolean));
          if (/radio/.test(n.type) && key) els.set(key, { kind: 'cluster', cl });
          return box;
        }
        case 'boxed_row': case 'boxed_column': case 'boxed_radio_row': case 'boxed_radio_column': {
          let cl = cluster;
          if (/radio/.test(n.type)) { cl = { key, items: [] }; clusters.push(cl); if (key) els.set(key, { kind: 'cluster', cl }); }
          return h('fieldset', { class: /row/.test(n.type) ? 'dcl-row dcl-box' : 'dcl-col dcl-box' }, lbl(n) ? h('legend', {}, lbl(n)) : null, ...(n.children || []).map((ch) => build(ch, cl)).filter(Boolean));
        }
        case 'text': case 'text_part': case 'errtile': { const t = h('div', { class: 'dcl-text' }, c.values.get(key) ?? lbl(n)); if (key) els.set(key, { kind: 'text', el: t }); return t; }
        case 'spacer': case 'spacer_0': case 'spacer_1': return h('div', { class: 'dcl-spacer' });
        case 'edit_box': {
          const inp = h('input', { value: c.values.get(key) ?? String(a.value ?? ''), maxlength: a.edit_limit ? String(a.edit_limit) : null, style: a.edit_width ? `width:${Math.max(4, +a.edit_width) * 0.62}em` : null });
          if (a.password_char) inp.type = 'password';
          inp.addEventListener('change', () => run(key, inp.value, 2));
          inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(key, inp.value, 1); } });
          if (key) els.set(key, { kind: 'edit', el: inp });
          return h('label', { class: 'dcl-field' }, h('span', {}, lbl(n)), inp);
        }
        case 'button': {
          const b = h('button', { type: 'button', class: 'btn small' + (a.is_default ? ' primary' : '') }, lbl(n) || key || 'Düğme');
          b.addEventListener('click', () => run(key, '', 1));
          if (key) els.set(key, { kind: 'button', el: b });
          return b;
        }
        case 'image_button': { const b = h('button', { type: 'button', class: 'btn small dcl-img' }, lbl(n) || key); b.addEventListener('click', () => run(key, '', 1)); if (key) els.set(key, { kind: 'button', el: b }); return b; }
        case 'image': return h('div', { class: 'dcl-img' });
        case 'toggle': {
          const cb = h('input', { type: 'checkbox', checked: (c.values.get(key) ?? String(a.value ?? '0')) === '1' });
          cb.addEventListener('change', () => run(key, cb.checked ? '1' : '0', 1));
          if (key) els.set(key, { kind: 'toggle', el: cb });
          return h('label', { class: 'chk' }, cb, lbl(n));
        }
        case 'radio_button': {
          const name = 'r' + (cluster ? clusters.indexOf(cluster) : 'x');
          const rb = h('input', { type: 'radio', name, checked: (c.values.get(key) ?? String(a.value ?? '0')) === '1' });
          rb.addEventListener('change', async () => { if (rb.checked) { await run(key, '1', 1); if (cluster?.key) await run(cluster.key, key, 1); } });
          if (cluster) cluster.items.push({ key, el: rb });
          if (key) els.set(key, { kind: 'radio', el: rb });
          return h('label', { class: 'chk' }, rb, lbl(n));
        }
        case 'popup_list': case 'list_box': {
          const multi = n.type === 'list_box' && a.multiple_select;
          const sel = h('select', { size: n.type === 'list_box' ? String(a.height || 6) : null, multiple: multi || null, style: a.width ? `min-width:${+a.width * 0.6}em` : null });
          const fill = (arr) => { sel.replaceChildren(...arr.map((s, i) => h('option', { value: String(i) }, s))); const v = c.values.get(key); if (v != null && v !== '') for (const ix of v.split(' ')) if (sel.options[+ix]) sel.options[+ix].selected = true; };
          fill(c.lists.get(key) || []);
          sel.addEventListener('change', () => run(key, [...sel.selectedOptions].map((o) => o.value).join(' '), 1));
          if (key) els.set(key, { kind: 'list', el: sel, fill });
          return h('label', { class: 'dcl-field' }, h('span', {}, lbl(n)), sel);
        }
        case 'slider': {
          const r = h('input', { type: 'range', min: String(a.min_value ?? 0), max: String(a.max_value ?? 10000), value: c.values.get(key) ?? String(a.value ?? 0) });
          r.addEventListener('change', () => run(key, r.value, 1));
          if (key) els.set(key, { kind: 'edit', el: r });
          return r;
        }
        default: return (n.children || []).length ? h('div', { class: 'dcl-col' }, ...kids()) : null;
      }
    };
    const body = build(tree);
    form.append(h('h2', {}, lbl(tree) || 'Diyalog'), body);
    dlg.append(form);
    c.ui = {
      get(k) { const x = els.get(k); if (!x) return c.values.get(k) ?? ''; if (x.kind === 'edit') return x.el.value; if (x.kind === 'toggle' || x.kind === 'radio') return x.el.checked ? '1' : '0'; if (x.kind === 'list') return [...x.el.selectedOptions].map((o) => o.value).join(' '); if (x.kind === 'cluster') return x.cl.items.find((it) => it.el.checked)?.key ?? ''; if (x.kind === 'text') return x.el.textContent; return ''; },
      set(k, v) { c.values.set(k, v); const x = els.get(k); if (!x) return; if (x.kind === 'edit') x.el.value = v; else if (x.kind === 'toggle' || x.kind === 'radio') x.el.checked = v === '1'; else if (x.kind === 'list') { for (const o of x.el.options) o.selected = v.split(' ').includes(o.value); } else if (x.kind === 'cluster') { for (const it of x.cl.items) it.el.checked = it.key === v; } else if (x.kind === 'text') x.el.textContent = v; },
      mode(k, md) { const x = els.get(k); if (!x?.el) return; if (md === 0) x.el.disabled = false; else if (md === 1) x.el.disabled = true; else if (md === 2) x.el.focus(); else if (md === 3 && x.el.select) x.el.select(); },
      list(k, arr) { const x = els.get(k); if (x?.kind === 'list') x.fill(arr); },
      close: finish,
    };
    // c.values içindeki radio cluster başlangıçları
    for (const cl of clusters) if (cl.key && c.values.has(cl.key)) c.ui.set(cl.key, c.values.get(cl.key));
    dlg.onclose = () => { closed = true; c.ui = null; resolve(); };
    dlg.oncancel = (e) => { e.preventDefault(); run('cancel', '', 1); };
    form.addEventListener('submit', (e) => { e.preventDefault(); });
    form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName !== 'INPUT') { const d = [...els.values()].find((x) => x.kind === 'button' && x.el.classList.contains('primary')); if (d) { e.preventDefault(); d.el.click(); } } });
    dlg.showModal();
    form.querySelector('input,select,button')?.focus();
  }),
});

async function getLispLib() { try { return (await IDB.get('lisp-lib')) || []; } catch { return []; } }
async function setLispLib(lib) { try { await IDB.put('lisp-lib', lib); } catch { /* yok say */ } }
async function loadLispFile(name, code, store = false) {
  lisp.steps = 0;
  try {
    const r = await lisp.evalString(code);
    lispPrint(`\n${name} yüklendi.`);
    if (store) {
      const lib = await getLispLib();
      const i = lib.findIndex((x) => x.name === name);
      const rec = { name, code, autoload: i >= 0 ? lib[i].autoload : true, time: Date.now() };
      if (i >= 0) lib[i] = rec; else lib.push(rec);
      await setLispLib(lib);
    }
    toast(`${name} yüklendi`);
  } catch (err) { lispPrint(`\n; ${name}: hata: ${err.message}`); toast(`${name}: ${err.message}`, true); }
  if (!$('#tab-lisp').classList.contains('hidden')) renderLisp();
}
async function runScript(name, text) {
  ensureDrawing();
  lispPrint(`\nBetik: ${name}`);
  lisp.steps = 0;
  try { await cmdEngine.run(parseScript(text)); toast(`${name} çalıştırıldı (${doc.items.size} nesne)`); renderLayers(); renderer.zoomExtents(); }
  catch (err) { lispPrint('\n; betik hatası: ' + err.message); toast('Betik hatası: ' + err.message, true); }
}
async function renderLisp() {
  const box = $('#tab-lisp');
  const lib = await getLispLib();
  const cmds = [...lisp.globals.keys()].map((s) => s.name).filter((n) => n.startsWith('C:')).sort();
  const input = h('textarea', { rows: 4, placeholder: '(command "LINE" \'(0 0) \'(100 0) "")\nCtrl+Enter: çalıştır', spellcheck: false, style: 'font-family:ui-monospace,Consolas,monospace;font-size:12px' });
  const run = async () => {
    const src = input.value.trim(); if (!src) return;
    lispPrint('\n_$ ' + src.split('\n').join('\n   '));
    lisp.steps = 0;
    try { const r = await lisp.evalString(src); if (r !== '') lispPrint('\n' + lispShow(r)); } catch (err) { lispPrint(err.lispCancel ? '\n*İptal*' : '\n; hata: ' + err.message); }
    renderLisp();
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); } });
  const out = h('pre', { id: 'lispOut', class: 'result', style: 'max-height:220px;overflow:auto;white-space:pre-wrap;margin:6px 0' }, lispLog.join(''));
  const libList = h('div', {}, ...(lib.length ? lib.map((f, i) => h('div', { class: 'layer', style: 'grid-template-columns:22px 1fr auto auto' },
    h('input', { type: 'checkbox', checked: f.autoload, title: 'Açılışta otomatik yükle', onchange: async (e) => { lib[i].autoload = e.target.checked; await setLispLib(lib); } }),
    h('span', { class: 'name', title: f.name }, f.name),
    h('button', { class: 'btn small', title: 'Yeniden yükle', onclick: () => loadLispFile(f.name, f.code) }, '↻'),
    h('button', { class: 'btn small danger', title: 'Kütüphaneden kaldır', onclick: async () => { lib.splice(i, 1); await setLispLib(lib); renderLisp(); } }, '×'))) : [h('div', { class: 'muted' }, 'Kütüphane boş.')]));
  box.replaceChildren(
    h('div', { class: 'row', style: 'flex-wrap:wrap' },
      h('button', { class: 'btn small', onclick: () => importDialog('.lsp', [{ name: 'AutoLISP', extensions: ['lsp'] }]) }, 'LISP yükle…'),
      h('button', { class: 'btn small', onclick: () => importDialog('.scr', [{ name: 'Script', extensions: ['scr'] }]) }, 'Script çalıştır…'),
      h('button', { class: 'btn small', onclick: () => loadLispFile(SAMPLE_LISP_NAME, SAMPLE_LISP, true) }, 'Örnek elektrik LISP')),
    h('div', { class: 'section-title' }, 'Tanımlı komutlar'),
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' }, ...(cmds.length ? cmds.map((c) => h('button', { class: 'btn small', onclick: () => { runLispCmd(c.slice(2)); canvas.focus(); } }, c.slice(2))) : [h('span', { class: 'muted' }, 'Henüz yok — (defun c:AD () ...) ile tanımlayın')])),
    h('div', { class: 'section-title' }, 'Konsol'), out, input,
    h('div', { class: 'row', style: 'margin-top:4px' }, h('button', { class: 'btn small primary', onclick: run }, 'Çalıştır (Ctrl+Enter)'), h('button', { class: 'btn small', onclick: () => { lispLog.length = 0; out.textContent = ''; } }, 'Temizle')),
    h('div', { class: 'section-title' }, 'LISP kütüphanesi (bu cihazda)'), libList,
    h('div', { class: 'section-title' }, 'Sanal dosyalar (open / read-line / write-line)'),
    h('div', {}, ...([...lispHost.vfs.keys()].sort().map((k) => h('div', { class: 'layer', style: 'grid-template-columns:1fr auto auto auto' },
      h('span', { class: 'name', title: k }, k), h('span', { class: 'cnt' }, `${(lispHost.vfs.get(k).length / 1024).toFixed(1)} KB`),
      h('button', { class: 'btn small', title: 'İndir', onclick: () => saveBlob(k, lispHost.vfs.get(k), 'text/plain', [{ name: 'Dosya', extensions: [k.split('.').pop()] }]) }, '⭳'),
      h('button', { class: 'btn small danger', title: 'Sil', onclick: () => { lispHost.vfs.delete(k); lispHost.onVfsChange(); renderLisp(); } }, '×'))))),
    h('button', { class: 'btn small', style: 'margin-top:4px', onclick: async () => { const n = await lispHost.pickFile(''); if (n) toast(n + ' sanal klasöre eklendi'); } }, 'Dosya ekle…'),
    h('p', { class: 'note' }, 'Desteklenenler: defun, setq, if/cond/while/repeat/foreach, lambda, mapcar, liste/dize/matematik fonksiyonları, command, entget/entmod/entmake/entdel, ssget ("X", "W", "C", filtre), getpoint/getreal/getint/getstring/getkword/entsel, getvar/setvar, tblsearch, wcmatch, vl-* yardımcıları. Dosya G/Ç yalnız bu sanal klasörde çalışır (yollar yok sayılır). DCL: dialog, row/column/boxed, edit_box, button, toggle, radio, popup_list, list_box, text, slider, ok_cancel; .dcl dosyalarını sanal klasöre ekleyin. Desteklenmeyen: vlax-*/ActiveX. LISP korumalı alanda çalışır; diske, ağa veya sisteme erişemez.'));
}
async function loadVfs() { try { const v = await IDB.get('lisp-vfs'); if (Array.isArray(v)) for (const [k, t] of v) lispHost.vfs.set(k, t); } catch { /* yok say */ } }
async function autoloadLisp() {
  await loadVfs();
  const lib = await getLispLib();
  for (const f of lib) if (f.autoload) await loadLispFile(f.name, f.code);
}

// ---------- Tercihler ----------
function savePrefs() {
  try { localStorage.setItem('voltcad.prefs', JSON.stringify({ dark: renderer.darkBg, osnap: editor.osnap, ortho: editor.ortho, polar: !!editor.polar, polarInc: editor.polarInc || 15, otrack: !!editor.otrack, dyn: !!editor.dyn, dimStyle: app.dimStyle || null })); } catch { /* yok say */ }
}
(function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem('voltcad.prefs') || '{}');
    if (p.dark === false) { renderer.darkBg = false; document.body.classList.add('light'); }
    if (p.osnap === false) editor.osnap = false;
    if (p.ortho) editor.ortho = true;
    if (p.polar) editor.polar = true;
    if (p.otrack) editor.otrack = true;
    editor.polarInc = p.polarInc || 15;
    editor.dyn = p.dyn !== false;
    if (p.dimStyle) app.dimStyle = p.dimStyle;
  } catch { /* yok say */ }
})();

// ---------- Başlat ----------
refreshToggles();
renderLayers(); renderProps(); renderFind(); updateStatus(); renderRecent();
app.prompt('Komut:');
if (!qFile) setTimeout(checkRecovery, 600);
autoloadLisp();
// WASM'ı arka planda önceden yükle (ilk dosya açılışını hızlandırır)
setTimeout(() => { try { getWorker().postMessage({ id: 0 }); } catch { /* yok say */ } }, 1500);
window.voltcad = { app, doc, renderer, editor, openBuffer };
