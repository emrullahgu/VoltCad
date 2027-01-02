import { blockRefName } from './blockref.js';
import { uL, UNIT_NAMES } from './units.js';
import { insXY } from './ocs.js';
import { CadDocument, transformEntity } from './document.js';

import { Renderer } from './renderer.js';
import { Editor, fmt, COMMANDS, newId as newEntityId } from './editor.js';
import { writeDxf } from './dxfwriter.js';
import { writeDxf2004 } from './dxf2004.js';
import { exportSvg, renderImage, printCanvas } from './exporters.js';
import { trackSave, watchSaveFailures } from './savefail.js';
import { ACI } from './colors.js';
import { cleanMText } from './geometry.js';
import { APP_NAME, DOWNLOAD_URL } from './config.js';
import { SYMBOLS, symbolSvg, countBlocks, SYMBOL_LAYERS, ensureSymbolBlock, DYNAMIC_SYMBOLS, ensureDynamicSymbol, makeVisibilityBlock } from './symbols.js';
import { tess, translate } from './geometry.js';
import { unitToMeter } from './calc.js';
import { piecesOf } from './modify.js';
import { lumenCalc, LUX_PRESETS, luxPresetIndex } from './lighting.js';
import { plotPdf, plotPdfMulti, PAPERS } from './pdf.js';
import { layoutPage } from './plot/layoutpage.js';
import { layoutPageUnitMm } from './plot/layoutpage.js';
import { projectBoq, boqEntities } from './boq.js';
import { electricalReport } from './elreport.js';
import { layoutFrame, TB_NAME, scaleText, autoScaleAttrib } from './titleblock.js';
import { isLoadSymbol, typeKey, ensureAttdefs, setAttr, markHand, tagPanel, getAttr, parsePowerW, powerText, collectCircuits, symbolPts, routePoints, polyLength, syncPanel, drawingSnap, lineShare, lengthUnknown, panelLocation, panelAt, symbolInfo, handLines, DEFAULT_POWER, LINYE_LAYER, circuitKey, newCircuitDefaults, circuitOfRoute, isRoutePoly, panelNames, routeLabels, labelKey } from './electrical.js';
import { commitWithPanels, leftCircuitChanges, suggestStartNo, routeEntities, scheduleDrift, driftFor, driftNote } from './autocircuit.js';
import { driftKeys, PLACED } from './panelmark.js';
// seçicilik, IEC 60909, kompanzasyon ve Iz hesap arayüzleri: src/ui/panel-ui.js ve src/ui/calc-panel.js
import { newPanel, computePanel, computeProject, panelEntities, riserEntities } from './panel.js';
import { Lisp, show as lispShow } from './lisp.js';
import { installDcl } from './dcl.js';
import { CommandEngine, parseScript } from './cmdengine.js';
import { importPdf, importPoints, loadPdfjs } from './pdfimport.js';
import { lostRows } from './pv/numgroup.js';
import { SAMPLE_LISP, SAMPLE_LISP_NAME } from './lisp-samples.js';
import { HATCH_PATTERNS } from './editor.js';
import { installStaleGuard } from './ui/stale.js';
import { hasWork } from './tabs/emptydoc.js';
import { renderCalc, routeLength } from './ui/calc-panel.js';
import { initPanelUI, boqDialog, panelDialog } from './ui/panel-ui.js';
import { numLang, installNumberInput, boxMax } from './ui/numinput.js';
import { installSteadyClick } from './ui/keepfocus.js';
import { raiseToast, watchToast, putToast } from './ui/toasttop.js';
import { stringifyIdle, recordBytes } from './bigjson.js'; // otomatik kayıt çizimi dondurmaz
import { encodeVcad } from './vcadfile.js';
import { fileHead, failAdvice, unsupportedAdvice } from './help/openerror.js';
import { noLoadSymbol, nothingToPlot, view3dAdvice } from './help/advice.js';
import { VCAD_VERSION } from './vcad-migrate.js';
import { newUid } from './uid.js';
import { undoBegin, undoEnd, isGroupOpen } from './undomem.js';
import { offerCancel } from './ui/busycancel.js';
import { imageCut, pdfCut } from './raster/cut.js';
import { registry as EXT, setHost, getHost, savePathNeedsRewrite, runSaveHandlers, getSysvar, setSysvar, holdTabs } from './ext-api.js';
import { createSaver } from './savedrawing.js'; // Ü2.5
import { recoveredName } from './savesafe.js';
import { editMTextPlain, mtextPlain } from './text/mtext.js';
import { libUpsert } from './lispguard.js';
import { onGeometryMessage, failGeometry, adoptWorkerGeometry, geomWorkerEnabled } from './perfworker.js'; // d2/perfworker
// eklentiler: yalnız kayıt yapar (bkz. ext-api.js)
import.meta.glob('./ext/*.js', { eager: true });
import { scalePicker } from './ext/scalelist.js';
import { followUiLang } from './ext/language.js';
import { outLangRow } from './ui/outlang-row.js';
import { isoMenuItems } from './ext/isodraft.js';
import { formatN } from './scalelist.js';
import { undoKey, redoKey } from './cmdundo.js';
import { planTextHeight, noteHeight } from './schemsize.js';
import { isLispLine, giveLispPoint } from './cmdline/lispline.js';
import { findLayout, layoutNameError, nextLayoutName } from './layout/names.js'; // r6-pafta
import { addLayout } from './layout/list.js';
import { leaveSpace, recallView, packView, applyView, openedView } from './layout/spaceview.js';
import { isMod, undoRedoOf, isMacCtrlClick, isMac } from './platform.js';
import { previousIds, savePrevious, isSelecting } from './selectobj.js'; // Ü3.2
import { spaceSubmits, typesText, F_KEYS, exclusiveOrthoPolar } from './cmdkeys.js'; // Ü1.1
import { POLAR_INCS, parseAddAng } from './tracking.js'; // Ü1.8
import { SYSVARS } from './sysvars.js';
import { loadPgp } from './cmdline/pgp.js'; // Ü1.3: acad.pgp takma adları (ALIASEDIT: src/ext/pgpedit.js)
import { nfc, extOf, safeFileName, normalizeEol, nameKey } from './filename.js';
import { pathKey as fileKey } from './tabs/model.js';
import { serialQueue } from './openqueue.js';
import { installShortcutLabels } from './ui/shortcut-labels.js';
import { createDialogs } from './ui/dialogs.js';
import { ownsActivation } from './ui/focus.js';
import { adoptCurrent, vcadCurrent, bindTextSize } from './props/current.js';
import { textSpot, textBox } from './light/textspot.js';
import { lineLabel } from './cabletext.js';
import * as i18n from './i18n.js';
import { shownCommand } from './cmdnames.js';
import { createDropQueue } from './dropqueue.js';
import { symText, blockText, stateText } from './symtext.js';
import { needStorage, storageState } from './storageready.js';
import { applyDom, t, tn, tc, tOut, N_, numLocale, getOutLang, ensureLanguage, parseNum, fmtNumOut, unpackMessage, tcOut } from './i18n.js'; // i18n/core: katalog boot.js'te yüklenir; statik HTML data-i18n öznitelikleri
import { blockNameError } from './block/core.js';
import { girilen, sayi } from './karar.js';
import { csvRow, csvCellQ } from './csvout.js';
import { srcOut, todayIso } from './i18nout.js';
import { unitText } from './birimru.js';
import { unlockedIds } from './selection.js';
applyDom(document.documentElement); // <head><title> da çevrilir

const $ = (s) => document.querySelector(s);
const desktop = window.desktop || null; // Electron köprüsü (preload)

/** Güvenli DOM oluşturucu (metinler textContent ile eklenir) */
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  if (attrs?.type === 'number') { const l = numLang(); if (l) el.lang = l; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v; // yalnızca sabit SVG ikonları için
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType || tag === 'textarea' ? c : unitText(String(c), i18n.getLang(), tag === 'th' || tag === 'label'));
  return el;
}
const { openDlg, confirmDialog } = createDialogs(h, () => $('#dlg'), (err) => toast(t('Pencere açılamadı ({msg}). Çizimi kaydedip programı yeniden başlatın.', { msg: err.message }), true));
installStaleGuard(h);
installNumberInput(document, desktop, (m) => toast(m));
installSteadyClick(document);
watchToast($('#toast'));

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
  calc: I('<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h2M12 12h2M16 12h0M8 16h2M12 16h2M16 16h0"/>'),
};

// ---------- Uygulama ----------
let doc = new CadDocument(); // Ü5.9: etkin sekmenin belgesi (docs/features/dosya-sekmeleri.md)
followUiLang(doc); // açılıştaki boş çizim de yenidir; dosya açılınca yükleme kancası sıfırlar
const docSubs = new Set();
/** Belgenin olayları yalnız etkinken abonelere gider; arka plandaki sekme değişirse sekme çubuğu bilgilenir */
function watchDoc(d) { d.on((k) => { if (d === doc) for (const f of [...docSubs]) f(k, undefined, d); else EXT.fileTabs?.background?.(d, k); }); return d; }
const onDoc = (fn) => { docSubs.add(fn); return () => docSubs.delete(fn); };
watchDoc(doc);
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
  prompt(msg, spec) { renderPrompt($('#cmdPrompt'), msg, spec); }, // Ü1.2: spec varsa seçenekler tıklanabilir
  message: toast,
  onSelection: () => { updateStatus(); renderProps(); onSlChange?.(); app.on3DSelection?.(); },
  onCursor: (c, snap) => {
    const u = editor.ucs ? editor.toU(c) : c;
    $('#stCoords').textContent = `${editor.ucs ? 'UCS ' : ''}X ${uL(editor, u[0])}  Y ${uL(editor, u[1])}`;
    $('#stSnap').textContent = snap ? { end: t('Uç nokta'), mid: t('Orta nokta'), center: t('Merkez'), ins: t('Ekleme noktası'), node: t('Nokta'), int: t('Kesişim'), quad: t('Çeyrek') }[snap.k] || '' : '';
  },
  onTool: (name) => {
    if (app.in3D) v3?.render();
    document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('active', (b.dataset.cmd === (name || 'select'))));
    document.querySelectorAll('.sym-btn').forEach((b) => b.classList.toggle('active', name === 'symbol' && b.dataset.name === app.activeSymbol));
    $('#canvasWrap').classList.toggle('drawing', !!name && name !== 'pan');
    $('#canvasWrap').classList.toggle('panning', name === 'pan');
  },
  onLayers: () => renderLayers(),
  askText,
  editEntity,
  askHatch,
  askName,
  showBlocks: () => showTab('x-blocks'), // Ü5.3: INSERT → Bloklar paleti
  plotDialog: () => plotDialog(),
  panelDialog: () => panelDialog(),
  boqDialog: () => boqDialog(),
  placePanel: (p, mode) => placePanel(p, mode),
  setPlotWindow: (w) => { plotState.window = w; plotState.area = 'window'; },
  selBox: () => selBox(),
  symbolSize: null,
  symbolAutoLayer: true,
  activeSymbol: null,
};
bindTextSize(app); // TEXTSIZE çizimle saklanır
const editor = new Editor(app);
setHost({
  app, editor, renderer, get doc() { return editor.doc; }, get modelDoc() { return doc; }, h, $, openDlg, toast, fmt,
  saveBlob: (...a) => saveBlob(...a), project: () => panelProject, saveProject: () => savePanel(), unitMm: () => unitToMeter(doc.units) * 1000,
  renderLayers: () => renderLayers(), confirm: (...a) => confirmDialog(...a),
  onActiveDoc: onDoc,
  // Ü5.9: sekme değişimi (src/ext/filetabs.js). swap yalnız başvuruları değiştirir; görünüm / seçim / proje src/tabs/state.js'te
  tabCore: {
    newDoc: () => { const d = watchDoc(new CadDocument()); followUiLang(d); saver.watch(d); return d; },
    swap: (d) => { doc = d; app.doc = d; renderer.doc = d; },
    notifySwitch: () => { for (const f of [...docSubs]) { try { f('load', { switch: true }, doc); } catch (err) { console.warn('Sekme değişimi dinleyicisi', err); } } },
    newProject: () => ({ list: [newPanel()], cur: 0 }), plotState: () => plotState,
    abort: () => { try { cmdEngine.abort(); } catch { /* yok say */ } }, close3D: () => { if (app.in3D) app.toggle3D(false); },
    refresh: () => refreshAll(), titleChanged: () => updateTitle(), openAny: (...a) => openAny(...a), openFile: (...a) => openFile(...a), newDrawing: () => newDrawing(), confirmDiscard: (p) => confirmDiscard(p),
    save: () => saveDxf(false), // .vcad çizim .vcad olarak kaydedilir (saver.target)
    idb: () => IDB,
  },
  setProject: (p) => setPanelProject(p), // d3d/agtasarim: sihirbaz projeyi değiştirince geçerli pano eşlemesi
  vcadData: () => vcadData(), openVcad: (...a) => openVcad(...a), // Ü2.8: .sv$ otomatik kayıt ve çizim kurtarma (src/ext/savesafe.js)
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
// macOS: Ctrl+tık sağ tıktır (contextmenu olayı gelir) — ayrıca birincil tık olarak işlenip düğme/seçim eylemi tetiklemesin
if (isMac()) window.addEventListener('click', (e) => { if (isMacCtrlClick(e)) { e.preventDefault(); e.stopPropagation(); } }, true);

const btnOpen = setLbl(tbtn('open', t('Aç'), t('Dosya aç (Ctrl+O)'), () => openDialog()), t('Aç'));
const btnSave = setLbl(tbtn('save', t('Kaydet'), t('DXF olarak kaydet (Ctrl+S)'), () => saveDxf(false)), t('Kaydet'));
btnSave.dataset.save = '1'; // ipucu hedefe göre değişir (updateTitle); inceleme modu düğmeyi bununla tanır
const btnExport = setLbl(tbtn('export', t('Dışa aktar'), t('Dışa aktar')), t('Dışa aktar ▾'));
const btnImport = setLbl(tbtn('open', t('İçe aktar'), t('İçe aktar')), t('İçe aktar ▾'));
const pickFile = (accept) => new Promise((res) => { const i = h('input', { type: 'file', accept }); i.onchange = () => res(i.files[0] || null); i.click(); });
async function importDialog(accept, filters) {
  if (desktop) { const f = await desktop.openFile(filters); if (f) await openAny(f.name, f.data, f.path); return; }
  const f = await pickFile(accept); if (f) await openAny(f.name, await f.arrayBuffer());
}
$('#fileGroup').append(btnOpen, menu(btnImport, [
  { label: t('VoltCAD projesi aç (.vcad)…'), run: () => importDialog('.vcad', [{ name: t('VoltCAD projesi'), extensions: ['vcad'] }]) },
  { label: t('PDF içe aktar (vektörel → çizgi)…'), run: () => importDialog('.pdf', [{ name: 'PDF', extensions: ['pdf'] }]) },
  { label: t('Resim / PDF altlığı ekle…'), kbd: 'IMAGE', run: () => editor.run('IMAGE') },
  { label: t('Koordinat dosyası (CSV / TXT)…'), run: () => importDialog('.csv,.txt', [{ name: t('Koordinat'), extensions: ['csv', 'txt'] }]) },
  { label: t('LISP / DCL yükle (.lsp, .dcl)…'), kbd: 'APPLOAD', run: () => importDialog('.lsp,.dcl', [{ name: 'AutoLISP / DCL', extensions: ['lsp', 'dcl'] }]) },
  { label: t('Betik çalıştır (.scr)…'), kbd: 'SCRIPT', run: () => importDialog('.scr', [{ name: t('AutoCAD betiği'), extensions: ['scr'] }]) },
]), btnSave, menu(btnExport, [
  { label: t('Farklı kaydet (biçim seç)…'), kbd: 'Ctrl+Shift+S', run: () => saveDxf(true) },
  { label: t('DXF 2018 olarak kaydet…'), run: () => saveDxf(true, 'dxf2018') },
  { label: t('DXF 2004 olarak kaydet…'), run: () => saveDxf(true, 'dxf2004') },
  { label: t('VoltCAD projesi (.vcad) — kayıpsız…'), run: () => saveDxf(true, 'vcad') },
  { label: t('DXF R12 (eski yazılımlar için)…'), run: () => saveDxf(true, 'dxfr12') },
  { label: t('SVG (vektörel)'), run: () => exportSvgFile() },
  { label: t('PNG — tüm çizim'), run: () => exportPng(false) },
  { label: t('PNG — mevcut görünüm'), run: () => exportPng(true) },
  { label: t('Ölçekli PDF / yazdır…'), kbd: 'Ctrl+P', run: () => editor.run('PLOT') },
  { label: t('Tüm paftalar → çok sayfalı PDF'), kbd: 'PUBLISH', run: () => editor.run('PUBLISH') },
  { label: t('Hızlı yazdır (ekran görüntüsü)'), run: printDrawing },
  ...(EXT.exportItems || []),
  { label: t('Çizim bilgileri'), run: showInfo },
]));
const btnParam = setLbl(tbtn('matchprop', t('Parametrik'), t('Kısıtlamalar ve dinamik blok')), t('Parametrik ▾'));
btnParam.classList.add('tb-param'); // menü çubuğu açıkken gizlenir (Ü5.4)
$('#fileGroup').append(menu(btnParam, [
  [t('Yatay'), 'GH'], [t('Düşey'), 'GV'], [t('Paralel'), 'GPA'], [t('Dik'), 'GPE'], [t('Eşit'), 'GE'], [t('Çakışık (uç)'), 'GCO'], [t('Sabit'), 'GF'], [t('Eşmerkezli'), 'GCON'],
  [t('Teğet'), 'GCTANGENT'], [t('Simetrik'), 'GCSYMMETRIC'], [t('Eşdoğrusal'), 'GCCOLLINEAR'], [t('Orta nokta'), 'GCMIDPOINT'], [t('Nesne üzerinde nokta'), 'GCPOINTONOBJECT'], [t('Otomatik kısıtla'), 'AUTOCONSTRAIN'],
  [t('Uzunluk (boyutsal)'), 'DCLEN'], [t('Yarıçap (boyutsal)'), 'DCRAD'], [t('Kısıtlama sil'), 'DELCON'], [t('Simgeleri göster/gizle'), 'CSHOW'], [t('Dinamik blok oluştur'), 'DYNBLOCK'],
  [t('Yatay uzaklık (boyutsal)'), 'DCHORIZONTAL'], [t('Düşey uzaklık (boyutsal)'), 'DCVERTICAL'], [t('Hizalı uzaklık (boyutsal)'), 'DCALIGNED'], [t('Açı (boyutsal)'), 'DCANGULAR'], [t('Çap (boyutsal)'), 'DCDIAMETER'],
  [t('Parametre yöneticisi'), 'PARAMETERS'], [t('Kısıt durumu (serbestlik derecesi, çelişki)'), 'KISITDURUM'],
].map(([label, kbd]) => ({ label, kbd, run: () => { editor.run(kbd); canvas.focus(); } }))));
if (EXT.menu.length) {
  const btnExt = setLbl(tbtn('matchprop', t('Araçlar'), t('Ek araçlar')), t('Araçlar ▾'));
  btnExt.classList.add('tb-tools');
  $('#fileGroup').append(menu(btnExt, EXT.menu.map((it) => ({ label: it.label, kbd: shownCommand(it.kbd), run: () => { it.run(); canvas.focus(); } }))));
}
const btnUndo = tbtn('undo', '', t('Geri al (Ctrl+Z)'), () => undoKey(editor));
const btnRedo = tbtn('redo', '', t('Yinele (Ctrl+Y)'), () => redoKey(editor));
$('#editGroup').append(btnUndo, btnRedo);

const toggles = {
  // Ü1.8: F7 yalnız ızgara görüntüsü; F9 ayrı yakalama (ızgara ya da PolarSnap) — sağ tık: tür ve ayarlar
  grid: { label: tc('durum', 'IZGARA'), title: t('Izgara görüntüsü (F7) — sağ tık: ayarlar'), get: () => renderer.showGrid, set: (v) => { renderer.showGrid = v; renderer.request(); } },
  snap: { label: 'SNAP', title: t('Yakalama (F9): ızgara ya da PolarSnap — sağ tık: tür ve ayarlar'), get: () => !!editor.snapMode, set: (v) => { editor.snapMode = v; } },
  osnap: { label: 'OSNAP', title: t('Nesne yakalama (F3)'), get: () => editor.osnap, set: (v) => { editor.osnap = v; } },
  polar: { label: 'POLAR', title: t('Polar izleme (F10) — sağ tık: artım açısı ve izleme ayarları'), get: () => !!editor.polar, set: (v) => { const s = exclusiveOrthoPolar(editor, 'polar', v); editor.ortho = s.ortho; editor.polar = s.polar; } },
  otrack: { label: 'OTRACK', title: t('Nesne izleme (F11): yakalama noktasında bekleyin, hizaya kenetlenir'), get: () => !!editor.otrack, set: (v) => { editor.otrack = v; } },
  dyn: { label: 'DYN', title: t('Dinamik giriş (F12)'), get: () => !!editor.dyn, set: (v) => { editor.dyn = v; } },
  ortho: { label: 'ORTHO', title: t('Dik mod (F8)'), get: () => editor.ortho, set: (v) => { const s = exclusiveOrthoPolar(editor, 'ortho', v); editor.ortho = s.ortho; editor.polar = s.polar; } },
  lwt: { label: 'LWT', title: t('Çizgi kalınlıklarını göster'), get: () => renderer.showLw, set: (v) => { renderer.showLw = v; renderer.request(); } },
  bg: { label: t('BEYAZ ZEMİN'), title: t('Beyaz arka plan'), get: () => !renderer.themeDark, set: (v) => { renderer.darkBg = !v; document.body.classList.toggle('light', v); renderer.request(); savePrefs(); } },
};
for (const [k, t] of Object.entries(toggles)) {
  const b = h('button', { class: 'tbtn toggle', title: t.title, 'data-toggle': k, onclick: () => { t.set(!t.get()); refreshToggles(); savePrefs(); } }, t.label);
  $('#toggleGroup').append(b);
}
// Ü1.8: durum düğmesi sağ tık menüleri (AutoCAD): POLAR artım listesi + ek açılar, SNAP türü, ızgara/izleme ayarları
function popMenu(x, y, items) {
  document.querySelector('.vc-pop')?.remove();
  if (app.showMenu?.(x, y, items.map((it) => (it === '-' ? it : { label: it.label, checked: 'on' in it ? !!it.on : undefined, run: () => { it.run(); refreshToggles(); savePrefs(); } })), { above: true })) return; // klavye ve ekran okuyucu: src/ext/ctxmenu.js
  const list = h('div', { class: 'menu-list vc-pop', role: 'menu' });
  for (const it of items) {
    if (it === '-') { list.append(h('div', { class: 'menu-sep' })); continue; }
    list.append(h('button', { role: 'menuitemradio', 'aria-checked': it.on ? 'true' : 'false', class: it.on ? 'on' : '', onclick: (e) => { e.stopPropagation(); list.remove(); it.run(); refreshToggles(); savePrefs(); } }, h('span', {}, (it.on ? '✓ ' : '\u2003') + it.label)));
  }
  document.body.append(list);
  const r = list.getBoundingClientRect();
  list.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
  list.style.top = `${Math.max(4, Math.min(y - r.height, innerHeight - r.height - 4))}px`; // düğmenin üstüne açılır
  const off = (ev) => { if (!list.contains(ev.target)) { list.remove(); document.removeEventListener('pointerdown', off, true); } };
  setTimeout(() => document.addEventListener('pointerdown', off, true), 0);
}
const draftingSettings = (tab) => { if (app.openDraftingSettings) app.openDraftingSettings(tab); else editor.run('DSETTINGS'); };
document.addEventListener('contextmenu', (e) => {
  const b = e.target.closest?.('[data-toggle]');
  const k = b?.dataset.toggle;
  if (!['polar', 'snap', 'grid', 'otrack'].includes(k)) return; // OSNAP, DYN ve ☰: src/ext/statusbar.js (Ü1.9)
  e.preventDefault();
  const setSv = (n, v) => { try { SYSVARS.set(n, v, { source: 'status', ctx: { editor, app, doc: editor.doc } }); } catch (err) { toast(err.message, true); } };
  let items;
  if (k === 'polar') {
    const cur = editor.polarInc || 90;
    const add = !!(editor.polarMode & 4) && editor.polarAdd?.length ? editor.polarAdd : [];
    items = [
      ...POLAR_INCS.map((v) => ({ label: `${fmt(v)}, ${fmt(v * 2)}, ${fmt(v * 3)}, ${fmt(v * 4)}…`, on: v === cur, run: () => { setSv('POLARANG', v); if (!editor.polar) toggles.polar.set(true); } })),
      ...(POLAR_INCS.includes(cur) ? [] : [{ label: t('{deg}° (POLARANG)', { deg: fmt(cur) }), on: true, run: () => {} }]),
      ...(add.length ? ['-', ...add.map((a) => ({ label: t('{deg}° (ek açı)', { deg: fmt(a) }), on: true, run: () => draftingSettings('polar') }))] : []),
      '-', { label: t('İzleme ayarları…'), run: () => draftingSettings('polar') },
    ];
  } else if (k === 'snap') {
    items = [
      { label: t('Polar yakalama (PolarSnap)'), on: editor.snapType === 1, run: () => { setSv('SNAPTYPE', 1); if (!editor.snapMode) setSv('SNAPMODE', 1); } },
      { label: t('Izgara yakalaması'), on: editor.snapType !== 1 && editor.snapStyl !== 1, run: () => { setSv('SNAPSTYL', 0); setSv('SNAPTYPE', 0); if (!editor.snapMode) setSv('SNAPMODE', 1); } },
      ...isoMenuItems(editor), // r6
      '-', { label: t('Yakalama ayarları…'), run: () => draftingSettings('snap') },
    ];
  } else if (k === 'grid') items = [{ label: t('Izgara ayarları…'), run: () => draftingSettings('snap') }];
  else items = [{ label: t('Nesne izleme ayarları…'), run: () => draftingSettings('polar') }];
  popMenu(e.clientX, e.clientY, items);
});
app.canvasBg = { get light() { return toggles.bg.get(); }, set: (v) => { toggles.bg.set(v); refreshToggles(); } }; // VCLIGHTBG; arayüz teması (COLORTHEME): src/ui/theme.js
function refreshToggles() { document.querySelectorAll('[data-toggle]').forEach((b) => b.classList.toggle('on', toggles[b.dataset.toggle].get())); }
const panelBtn = h('button', { class: 'tbtn', title: t('Paneli aç/kapat'), html: ICON.panel, onclick: () => { if (app.dock?.on) app.dock.toggleSide(); else $('#panel').classList.toggle('open'); } });
$('#toggleGroup').append(panelBtn);

// İndirme düğmesi: masaüstü uygulamasında gizlenir
if (desktop) $('#downloadBtn').remove();
else { $('#downloadBtn').href = DOWNLOAD_URL; $('#downloadBtn').hidden = false; }

// ---------- Sol araç çubuğu ----------
const TOOLBAR = [
  ['select', 'select', t('Seç (Esc)')], ['pan', 'pan', t('Kaydır — orta tuş veya Boşluk+sürükle')], ['zoomext', 'extents', t('Tümünü göster (Z)')], ['matchprop', 'matchprop', t('Özellik eşle (MA)')], '-',
  ['line', 'line', t('Çizgi (L)')], ['pline', 'pline', t('Polyline (PL)')], ['rect', 'rect', t('Dikdörtgen (REC)')], ['circle', 'circle', t('Daire (C)')], ['arc', 'arc', t('Yay — 3 nokta (A)')], ['ellipse', 'ellipse', t('Elips (EL)')], ['spline', 'spline', t('Spline (SPL)')], ['polygon', 'polygon', t('Çokgen (POL)')], ['text', 'text', t('Yazı (T)')], ['table', 'table', t('Tablo — Excel\'den yapıştır (TB)')], '-',
  ['dimlin', 'dimlin', t('Doğrusal ölçü (DLI)')], ['dimal', 'dimal', t('Hizalı ölçü (DAL)')], ['dimrad', 'dimrad', t('Yarıçap / çap ölçüsü (DRA / DDI)')], ['dimang', 'dimang', t('Açısal ölçü (DAN)')], ['dimarc', 'dimarc', t('Yay uzunluğu ölçüsü (DAR)')], ['dimord', 'dimord', t('Koordinat ölçüsü (DOR, O=orijin)')], ['cloud', 'cloud', t('Revizyon bulutu (RC)'), 'markup'], ['note', 'note', t('Revizyon notu / ok (N)'), 'markup'], '-',
  ['move', 'move', t('Taşı (M)')], ['copy', 'copy', t('Kopyala (CO)')], ['rotate', 'rotate', t('Döndür (RO)')], ['scale', 'scale', t('Ölçekle (SC)')], ['mirror', 'mirror', t('Aynala (MI)')], ['offset', 'offset', t('Ötele / offset (O)')],
  ['trim', 'trim', t('Kırp (TR)')], ['extend', 'extend', t('Uzat (EX)')], ['fillet', 'fillet', t('Yuvarla / köşe birleştir (F, R=yarıçap)')], ['chamfer', 'chamfer', t('Pah kır (CHA, U=mesafeler)')], ['explode', 'explode', t('Parçala (X)')], ['array', 'array', t('Dizi (AR)')], ['arraypolar', 'arraypolar', t('Dairesel dizi (AP)')], ['erase', 'erase', t('Sil (Del)')], '-',
  ['xattach', 'xref', t('Dış referans bağla — DWG/DXF (XA)')], ['view3d', 'cube', t('3B görünüm — döndür, hazır görünümler (3B)')], ['dist', 'dist', t('Mesafe ölç (DI)')], ['area', 'area', t('Alan / çevre (AA)')], ['areapick', 'areapick', t('İç noktadan alan — oda alanı (AN)')], ['hatch', 'hatch', t('Tarama — iç nokta veya sınır seç (H)')], ['@symbols', 'symbol', t('Elektrik sembolleri ve metraj')], ['@calc', 'calc', t('Gerilim düşümü hesabı')],
];
for (const t of TOOLBAR) {
  if (t === '-') { $('#toolbar').append(h('div', { class: 'sep' })); continue; }
  const [cmd, icon, title, cls] = t;
  $('#toolbar').append(h('button', {
    class: 'tool ' + (cls || '') + (cmd === 'select' ? ' active' : ''), title, 'aria-label': title, 'data-cmd': cmd, html: ICON[icon],
    onclick: () => {
      if (cmd.startsWith('@')) { showTab(cmd.slice(1)); return; }
      if (cmd === 'select') { editor.cancel(true); app.onTool(null); app.prompt(i18n.t('Komut:')); } else editor.run(cmd);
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
  if (isLispLine(editor, s)) {
    // AutoCAD gibi: komut satırında LISP ifadesi; etkin araç nokta bekliyorsa sonuç nokta olarak verilir
    try {
      const r = await oneUndo('LISP', () => lisp.evalString(s.startsWith('!') ? s.slice(1) : s));
      if (giveLispPoint(editor, r)) return;
      if (editor.tool?.name === 'lispask' && r != null) editor.tool.onValue?.(lispShow(r, true));
      else lispPrint('\n' + lispShow(r));
    } catch (err) { if (err.lispUser || err.lispCancel) return; lispPrint('\n; ' + t('hata: {msg}', { msg: err.message })); toast(t('LISP hatası: {msg}', { msg: err.message }), true); }
    return;
  }
  editor.input(v);
});
/**
 * Ü1.2: komut istemi. Yapılandırılmış istemde (src/prompt.js) [Kapat/Geri al] seçenekleri tıklanabilir (AutoCAD gibi);
 * tıklama evrensel anahtar sözcüğü (_Close) komut satırına yazılmış gibi işler. Düz metin istemi olduğu gibi yazılır.
 */
function renderPrompt(el, msg, spec) {
  el.title = msg;
  if (!spec || spec.text !== msg || !Array.isArray(spec.parts)) { el.textContent = msg; return; }
  el.replaceChildren(...spec.parts.map((p) => {
    if (!p.kw) return document.createTextNode(p.s);
    const submit = '_' + p.kw.key.replace(/\s+/g, '');
    return h('span', {
      class: 'cmd-kw' + (spec.defaultKw === p.kw.id ? ' def' : ''), role: 'button', 'aria-label': t('Seçenek: {kw}', { kw: p.s }),
      onmousedown: (e) => e.preventDefault(), // odak komut satırında/tuvalde kalsın
      onclick: (e) => { e.preventDefault(); e.stopPropagation(); editor.chooseKeyword(submit); },
    }, p.s);
  }));
}
// ---- Komut geçmişi ve otomatik tamamlama: Ü1.4, src/ext/cmdline.js (app.cmdline) ----
$('#cmdInput').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); escapeAll(); return; }
  if (app.cmdline?.keydown(e)) return; // öneri listesi, Tab, Yukarı/Aşağı geçmişi
  // Ü1.1: Boşluk = Enter (AutoCAD): "L" + Boşluk ÇİZGİ'yi çalıştırır; boşken son komutu tekrarlar / istemi bitirir.
  // LISP ifadesi ve boşluk kabul eden metin istemlerinde (getstring T) boşluk yazılır.
  if (e.key === ' ' && !e.ctrlKey && !e.altKey && !e.metaKey && spaceSubmits($('#cmdInput').value, editor.tool)) {
    e.preventDefault();
    if (!$('#cmdInput').value.trim()) { editor.enter(); return; }
    if (acceptTyped()) $('#cmdForm').requestSubmit();
    return;
  }
  if (e.key === 'Enter' && !acceptTyped()) e.preventDefault();
});
function scriptRunning() { try { return !!cmdEngine.running; } catch { return false; } }
/** Gönderilmeden önce: seçili öneri / AutoCorrect (src/ext/cmdline.js). false: öneri kendisi çalıştı, gönderme */
function acceptTyped() { return app.cmdline ? app.cmdline.accept() !== false : true; }
/**
 * Ü1.1: Esc her durumda temiz duruma döner — çalışan betik kesilir, etkin komut/istem iptal edilir, seçim temizlenir,
 * komut satırı ve açık menüler kapanır. Odak tuvale döner (sonraki tuşlar komut satırına yönlenir).
 */
function escapeAll() {
  try { cmdEngine.abort(); } catch { /* yok say (betik motoru henüz yok) */ }
  if (editor.cancel() === true) { $('#cmdInput').value = ''; app.cmdline?.hide(); return; } // Ü1.3: şeffaf komut iptal, dış komut sürer
  try { lisp.abort(); } catch { /* yok say */ } // istem beklemeyen uzun LISP döngüsü
  $('#cmdInput').value = ''; app.cmdline?.hide();
  document.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open'));
  if (document.activeElement && document.activeElement !== canvas && !$('#dlg').open) document.activeElement.blur?.();
  app.prompt(t('Komut:'));
}

// ---------- Klavye ----------
const typing = () => { const a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable); };
let spaceUsedForPan = false;
window.addEventListener('keydown', (e) => {
  if ($('#dlg').open) return;
  const ctrl = isMod(e); // Windows/Linux: Ctrl, macOS: ⌘ (Ctrl da)
  if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); openDialog(); return; }
  if (desktop && ctrl && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'n') { e.preventDefault(); editor.run('NEW'); return; } // Ü2.5 (tarayıcıda Ctrl+N tarayıcınındır)
  if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); saveDxf(e.shiftKey); return; }
  if (ctrl && e.key.toLowerCase() === 'p') { e.preventDefault(); if (EXT.viewerOpen) editor.run('reviewprint'); else plotDialog(); return; }
  // Ü1.1: çizim yardımcısı F tuşları odak nerede olursa olsun çalışır (komut satırı, panel alanı)
  if (F_KEYS[e.key] && !ctrl && !e.altKey && !e.shiftKey) { e.preventDefault(); toggleAid(F_KEYS[e.key]); return; }
  // Esc: panel/alan odağındayken etkin komut varsa onu da iptal eder (alanın kendi Esc'i komut yokken korunur)
  if (e.key === 'Escape' && typing() && document.activeElement?.id !== 'cmdInput' && (editor.tool || editor.pendingCommand || editor.lispSelect || scriptRunning())) { escapeAll(); return; }
  if (document.querySelector('dialog[open]')) return; // #dlg dışındaki pencereler (güncelleme, bakım faktörü): Enter düğmenindir, Delete çizimi silmez. Odağa bakılmaz: basılan düğme kapanınca (Denetle) ya da boş yere tıklanınca odak gövdeye düşer
  const cmdEmpty = document.activeElement?.id === 'cmdInput' && !document.activeElement.value;
  if (typing() && !(cmdEmpty && ctrl && ['z', 'y', 'a', 'f'].includes(e.key.toLowerCase()))) return; // Ü3.1: Ctrl+A "Nesneleri seçin" isteminde de
  const ur = undoRedoOf(e); // Ctrl/⌘+Z geri al; Ctrl+Y, Ctrl/⌘+Shift+Z, ⌘Y yinele
  if (ur) { e.preventDefault(); if (ur === 'redo') redoKey(editor); else undoKey(editor); return; }
  if (ctrl && e.key.toLowerCase() === 'a') { e.preventDefault(); editor.selectAll(); return; }
  if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); editor.run('FIND'); return; }
  if (e.key === 'Escape') { escapeAll(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { if (editor.sel.size && !isSelecting(editor) && !document.querySelector('.topbar .menu.open')) editor.run('erase'); e.preventDefault(); return; }
  if ((e.key === 'Enter' || e.key === ' ') && ownsActivation(document.activeElement)) return; // klavyeyle gelinen düğme
  if (e.key === 'Enter') { e.preventDefault(); editor.enter(); return; } // fareyle tıklanmış düğme (OSNAP, Geri al) ayrıca basılmasın
  if (e.key === ' ') { e.preventDefault(); if (!app.spaceDown) { app.spaceDown = true; spaceUsedForPan = false; $('#canvasWrap').classList.add('panning'); } return; }
  if (typesText(e)) {
    $('#cmdInput').focus(); // yazmaya başlayınca komut satırına yönlendir
  }
});
/** F tuşu ile çizim yardımcısını aç/kapat (Ü1.1: odaktan bağımsız) */
function toggleAid(k) {
  toggles[k].set(!toggles[k].get()); refreshToggles(); savePrefs();
  const inc = editor.polarInc || 90;
  const msg = {
    osnap: () => (editor.osnap ? t('OSNAP açık') : t('OSNAP kapalı')),
    grid: () => (renderer.showGrid ? t('Izgara açık') : t('Izgara kapalı')),
    snap: () => (editor.snapMode ? (editor.snapType === 1 ? t('Yakalama açık (PolarSnap)') : t('Yakalama açık')) : t('Yakalama kapalı')),
    polar: () => (editor.polar ? t('POLAR açık (artım {inc}°)', { inc }) : t('POLAR kapalı (artım {inc}°)', { inc })),
    otrack: () => (editor.otrack ? t('OTRACK açık') : t('OTRACK kapalı')),
    ortho: () => (editor.ortho ? t('ORTHO açık') : t('ORTHO kapalı')),
  }[k];
  if (msg) toast(msg());
}
// Ü1.8: Shift basılıyken Ortho geçici tersine döner (fare kıpırdamadan da güncellenir)
function shiftAid(on) {
  if (editor.shiftHeld === on) return;
  editor.shiftHeld = on;
  if (editor.tool && editor.cursorScreen) { editor.updateCursor(...editor.cursorScreen); app.onCursor?.(editor.cursor, editor.snap); renderer.requestOverlay?.(); renderer.request(); }
}
window.addEventListener('keydown', (e) => { if (e.key === 'Shift') shiftAid(true); }, true);
window.addEventListener('keyup', (e) => { if (e.key === 'Shift') shiftAid(false); }, true);
window.addEventListener('blur', () => shiftAid(false));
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
  worker.onmessage = (ev) => { if (onGeometryMessage(ev.data)) return; const p = pending.get(ev.data.id); if (p) { pending.delete(ev.data.id); ev.data.ok ? p.res(ev.data) : p.rej(Object.assign(new Error(unpackMessage({ msg: ev.data.error, params: ev.data.params })), { code: ev.data.code })); } }; // worker iletisi N_ ile işaretli: burada çevrilir
  worker.onerror = (ev) => { failGeometry(); for (const p of pending.values()) p.rej(new Error(ev.message || t('Dosya okunurken beklenmeyen bir hata oluştu.'))); pending.clear(); worker = null; };
  return worker;
}
function parse(name, buffer, geom = 0) { // geom: işçide geometri (yalnız openBuffer ister; XATTACH vb. istemez — d2/perfworker-fix)
  return requestParse(name, buffer, geom, false);
}
function requestParse(name, buffer, geom, project) {
  const id = ++reqId;
  return new Promise((res, rej) => {
    pending.set(id, { res, rej });
    if (ArrayBuffer.isView(buffer)) buffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    if (project) getWorker().postMessage({ id, name, buffer, project }, [buffer]);
    else if (EXT.viewerOpen) getWorker().postMessage({ id, name, buffer, geom, viewer: true }, [buffer]);
    else getWorker().postMessage({ id, name, buffer, geom }, [buffer]);
  });
}

/** Açılıştan vazgeç: işçi sonlandırılır (WASM okuması başka türlü durdurulamaz), bekleyen okumalar reddedilir */
function cancelParse() {
  const w = worker; worker = null; failGeometry();
  try { w?.terminate(); } catch { /* yok say */ }
  for (const p of [...pending.values()]) p.rej(Object.assign(new Error(t('Açılıştan vazgeçildi')), { cancelled: true }));
  pending.clear();
}
function busy(on, text = t('Yükleniyor…')) { $('#busy').classList.toggle('on', on); $('#busyText').textContent = text; }

/** Ü2.5: Kaydet / Kaydetme / Vazgeç. nextPath: açılacak dosya (aynı dosya yeniden açılıyorsa üzerine yazılmaz) */
const confirmDiscard = (nextPath = null) => saver.confirmUnsaved({ nextPath });

/** Ü5.9: çizim yeni sekmede açılır (açıksa o sekmeye geçilir → false); sekme yoksa (görüntüleyici) değişiklikler sorulur */
async function openTarget(path) { return EXT.fileTabs ? EXT.fileTabs.beforeOpen(path) : confirmDiscard(path); }

const inOpenQueue = serialQueue(); // art arda gelen dosyalar geliş sırasıyla açılır
const openBuffer = (name, buffer, path = null) => inOpenQueue(() => loadBuffer(name, buffer, path));
async function loadBuffer(name, buffer, path = null) {
  if (!/\.(dwg|dxf)$/i.test(name)) { toast(t('Yalnızca .dwg ve .dxf dosyaları desteklenir'), true); return; }
  if (!(await openTarget(path))) return;
  if (!path) EXT.filePlatform?.identify?.(name, buffer); // web: tutamak ve dosya kimliği
  const disk = saver.readDisk(path, buffer), head = fileHead(buffer); // Ü2.5: işçiye aktarılmadan önce; özet çizim yüklenince KENDİ sekmesine yazılır (Ü5.9)
  busy(true, t('{name} açılıyor… ({mb} MB)', { name, mb: (buffer.byteLength / 1048576).toLocaleString(numLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) }));
  const t0 = performance.now();
  try {
    const calm = offerCancel(cancelParse);
    let res; try { res = await parse(name, buffer, geomWorkerEnabled()); } finally { calm(); }
    busy(true, t('Çizim hazırlanıyor…'));
    await new Promise((r) => setTimeout(r, 16));
    await adoptWorkerGeometry(res, (m) => worker?.postMessage(m)); // d2/perfworker: işçide hazırlanan geometri (GEOMWORKER=0 ya da hata: ana iş parçacığı)
    if (EXT.fileTabs?.startTyped()) newDrawing(); // çizimsiz girilen panolar kendi sekmesine
    await EXT.fileTabs?.enter({ name, path, sum: disk?.sum }); // buradan yüklemenin sonuna kadar bekleme yok: araya başka sekme giremez
    editor.cancel(true);
    editor.sel.clear();
    doc.load(res.db, name);
    saver.adoptDisk(disk);
    app.version = res.db.version || '';
    app.fileName = name; app.filePath = path; app.savePath = null;
    pushRecent(path);
    adoptCurrent(editor, doc, doc.header); // $CLAYER, $CECOLOR
    $('#empty').classList.add('hidden');
    openedView(renderer); // r6-pafta: VPORTS bölmeleri ya da tümü
    renderLayers(); renderProps(); updateStatus(); updateTitle();
    toast(t('{name} açıldı — {n} nesne, {layers} katman ({sec} sn)', { name, n: doc.items.size.toLocaleString(numLocale()), layers: doc.layers.size, sec: ((performance.now() - t0) / 1000).toLocaleString(numLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) }));
    const cyc = (res.db.warnings || []).filter((w) => w?.code === 'blockCycle'); // src/parsecore.js blockCycles
    if (cyc.length) {
      const list = cyc.slice(0, 3).map((w) => w.blocks.slice(0, 6).join(' → ') + (w.blocks.length > 6 ? ' → …' : '') + ' → ' + w.blocks[0]).join('; ');
      console.warn('Döngüsel blok referansı', cyc);
      toast(tn('{n} döngüsel blok referansı: {list} — kendine dönen ekleme atlandı, döngüdeki bloklar birer kez çizildi', cyc.length, { n: cyc.length, list }), true); // src/geometry.js inBlockChain
    }
  } catch (err) {
    console.error(err);
    EXT.fileTabs?.openFailed();
    if (err.cancelled) toast(t('Açılıştan vazgeçildi'));
    else toast(`${t('Dosya açılamadı: {message}', { message: err.message })} ${failAdvice(name, head, err)}`.trim(), true);
  } finally { busy(false); EXT.filePlatform?.notOpened?.(); }
}

async function openFile(file, handle = null) {
  if (EXT.viewerOpen) return EXT.viewerOpen(file, openByType);
  const buf = await file.arrayBuffer();
  EXT.filePlatform?.opened?.({ name: file.name, data: buf, handle, file }); // pwa-dosya (yalnız web): tutamak + rızalı son dosya kopyası
  if (handle && EXT.fileTabs && await EXT.fileTabs.activateHandle(handle)) return; // Ü5.7: aynı dosya zaten bir sekmede
  await openAny(file.name, buf);
}

/** Uzantıya göre yönlendirme: DWG/DXF aç, PDF/CSV içe aktar, LSP yükle, SCR çalıştır */
async function openAny(name, buffer, path = null) {
  if (EXT.viewerOpen) return EXT.viewerOpen({ name, buffer }, openByType);
  const work = openByType(name, buffer, path);
  return /\.(dwg|dxf|dwt|vcad|lsp|scr|dcl|bak|sv\$)$/i.test(name) ? work : holdTabs(work); // Ü5.9: içe aktarma sürerken sekme değişmez
}
async function openByType(name, buffer, path = null) {
  name = nfc(name); // macOS dosya seçici / sürükle-bırak adları NFD (ayrışık) gelir: görüntü, karşılaştırma ve uzantı için NFC
  const ext = extOf(name); // büyük/küçük harf duyarsız (.DXF = .dxf)
  if (ext === 'dwg' || ext === 'dxf') return openBuffer(name, buffer, path);
  if (ext === 'vcad') return inOpenQueue(() => openVcad(name, buffer, path));
  if (ext === 'dwt' && EXT.templates) return EXT.templates.openFile(name, buffer); // şablon: yeni çizim (src/ext/templates.js)
  if (['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'].includes(ext)) return attachImage(name, buffer, ext);
  const text = () => normalizeEol(decodeText(buffer)); // \r\n, \n ve tek \r (eski Mac) satır sonları
  // Ü0 Y-3: .lsp / .scr onaysız çalışmaz (SECURELOAD + LISPTRUST; src/lispguard.js, src/ext/pluginhost.js lispOpenGuard)
  if (ext === 'lsp') { const code = text(); if (!(await EXT.lispOpenAllowed({ kind: 'lsp', name, code, path }))) { lispPrint('\n; ' + t('{name} yüklenmedi.', { name })); return; } return loadLispFile(name, code, true); }
  if (ext === 'dcl') { lispHost.vfs.set(name, text()); lispHost.onVfsChange(); toast(t('{name} diyalog dosyası LISP sanal klasörüne eklendi', { name })); return; }
  if (ext === 'scr') { const code = text(); if (!(await EXT.lispOpenAllowed({ kind: 'scr', name, code, path }))) { lispPrint('\n; ' + t('{name} çalıştırılmadı.', { name })); return; } return runScript(name, code); }
  if (ext === 'csv' || ext === 'txt') return importCoords(name, text());
  if (EXT.fileImporters?.[ext]) return EXT.fileImporters[ext](name, buffer, { path, ensureDrawing, busy }); // d2/pdfimport2
  if (ext === 'pdf') return importPdfFile(name, buffer);
  const advice = unsupportedAdvice(name, fileHead(buffer)); // .bak, .sv$, .dwt …
  toast(t('Desteklenmeyen dosya: {name}. Açılabilen türler: DWG, DXF, VCAD, PDF, PNG, JPG, CSV, TXT, LSP, SCR.', { name }) + (advice ? ` ${advice}` : ''), true);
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
    f.append(h('h2', {}, t('PDF içe aktar — {name}', { name })),
      h('div', { class: 'row' }, h('label', {}, t('Sayfa'), page), h('label', {}, t('Ölçek (PDF 1:N ise N)'), sc)),
      h('label', {}, t('Katman adı'), ly),
      h('label', { class: 'chk' }, txt, t('Yazıları TEXT olarak al')), h('label', { class: 'chk' }, fills, t('Dolguları SOLID tarama olarak al')),
      h('p', { class: 'muted' }, t('Yalnız vektörel PDF içeriği alınır; taranmış (resim) PDF çizgiye dönüştürülmez. Uzunluklar: PDF punto → mm × ölçek. Çizim birimi mm değilse otomatik çevrilir.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ page: +page.value || 1, scale: +sc.value || 1, text: txt.checked, fills: fills.checked, layer: ly.value || 'PDF' }); close(); } }, t('İçe aktar'))));
  });
  if (!res0) return;
  ensureDrawing();
  const target = doc; // Ü5.9: çözümleme sürerken başka dosya açılsa da kendi çizimine eklenir
  busy(true, t('PDF çözümleniyor…'));
  try {
    const r = await importPdf(buffer, { ...res0, units: target.units });
    if (!r.entities.length) { toast(t('PDF sayfasında vektörel çizim bulunamadı (taranmış PDF olabilir)'), true); return; }
    target.addEntities(t('PDF içe aktar: {name}', { name }), r.entities);
    if (target === doc) { renderLayers(); renderer.zoomExtents(); }
    toast(t('{name} s.{page}/{pages}: {length} nesne ({texts} yazı) eklendi', { name, page: r.page, pages: r.pages, length: r.entities.length, texts: r.texts }));
  } catch (err) { console.error(err); toast(t('PDF içe aktarılamadı: {msg}', { msg: err.message }), true); } finally { busy(false); }
}

async function importCoords(name, text) {
  const res0 = await openDlg((f, resolve, close) => {
    const swap = h('input', { type: 'checkbox' }), lbl = h('input', { type: 'checkbox', checked: true });
    const hh = h('input', { type: 'number', step: 'any', value: String(app.textHeight || 1) });
    const ly = h('input', { value: 'NOKTALAR' });
    const preview = h('pre', { class: 'result', style: 'max-height:140px;overflow:auto' }, text.split(/\r\n|\r|\n/).slice(0, 8).join('\n'));
    f.append(h('h2', {}, t('Koordinat içe aktar — {name}', { name })), preview,
      h('label', { class: 'chk' }, swap, t('İlk sütun Y (sağa), ikinci X (yukarı) — jeodezik sıra')), h('label', { class: 'chk' }, lbl, t('Nokta no / açıklama yaz')),
      h('div', { class: 'row' }, h('label', {}, t('Yazı yüksekliği'), hh), h('label', {}, t('Katman'), ly)),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ swapXY: swap.checked, labels: lbl.checked, h: +hh.value || 1, layer: ly.value || 'NOKTALAR' }); close(); } }, t('İçe aktar'))));
  });
  if (!res0) return;
  ensureDrawing();
  const r = importPoints(text, { ...res0, unitM: lengthUnknown(doc) ? 0 : unitToMeter(doc.units) });
  const lost = lostRows(r.badRows);
  if (!r.count) { toast(lost || t('Koordinat satırı bulunamadı'), true); return; }
  doc.addEntities(t('Koordinat: {name}', { name }), r.entities);
  renderLayers(); renderer.zoomExtents();
  toast([t('{count} nokta eklendi', { count: r.count }), r.count ? r.note : '', lost].filter(Boolean).join('. '), !!lost);
}

async function openDialog() {
  if (desktop) {
    const r = await desktop.openFile(undefined, { multi: !!EXT.fileTabs });
    for (const f of Array.isArray(r) ? r : r ? [r] : []) { if (f.error) toast(t('Dosya açılamadı: {message}', { message: `${f.name} — ${f.error}` }), true); else await openAny(f.name, f.data, f.path); }
    return;
  }
  const fp = EXT.filePlatform; // pwa-dosya: Chromium'da File System Access seçicisi; yoksa <input type=file> (iOS/Firefox/Safari)
  if (fp?.openBackend?.() === 'fsa') {
    const r = await fp.pickOpen({ accept: $('#fileInput').accept, multiple: !!EXT.fileTabs }).catch((err) => { console.warn('Dosya seçici', err); return undefined; });
    if (r !== undefined) { for (const x of r?.files || (r ? [r] : [])) await openFile(x.file, x.handle); return; }
  }
  $('#fileInput').click();
}
$('#fileInput').addEventListener('change', async (e) => { const fs = [...e.target.files]; e.target.value = ''; for (const f of EXT.fileTabs ? fs : fs.slice(0, 1)) await openFile(f); });
$('#emptyOpen').onclick = $('#emptyOpen2').onclick = () => openDialog();
$('#emptyNew').onclick = () => (EXT.templates ? editor.run('QNEW') : newDrawing()); // varsayılan şablon (src/ext/templates.js)

/** tpl: şablon içeriği {db} | {native} (src/templates.js); yoksa boş metrik çizim. Çizim şablon dosyasına bağlanmaz. keep: açık pano projesi yeni çizime geçer. @returns {boolean} */
function newDrawing(tpl = null, keep = false) {
  if (EXT.fileTabs && !EXT.fileTabs.enterNew(keep)) return false; // Ü5.9: yeni sekme (boş başlangıç belgesi varsa o kullanılır)
  const name = EXT.fileTabs?.newName() ?? t('Yeni çizim.dxf');
  try {
  if (tpl?.native) { doc.loadNative(tpl.native, name); editor.setUcs(tpl.native.ucs || null); if (EXT.fileTabs?.active?.carried) { /* çizimsiz girilen panolar tek kopyadır: şablonunkiler onları ezmez */ } else if (tpl.native.panels?.list?.length) setPanelProject(tpl.native.panels); else if (tpl.native.panel) setPanelProject({ list: [tpl.native.panel], cur: 0 }); }
  else doc.load(tpl?.db || { layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [], header: { INSUNITS: 4 } }, name);
  } catch (err) { EXT.fileTabs?.openFailed(); throw err; } // yarım yüklenen şablon sekmesi açık kalmaz
  followUiLang(doc, tpl?.native);
  if (tpl) { doc._dwgSrc = doc._dwgInplace = null; doc.uid = newUid(); doc._tplDxf = doc._srcDxf?.text || null; doc.dirty = false; if (doc._srcDxf?.acadver < 'AC1018') doc._srcDxf = doc._srcSnap = null; } // şablonun yerine kaydedilmez, kimliğini paylaşmaz; DXF 2000 şablonu yeni çizimi 2000 sürümünde tutmaz
  adoptCurrent(editor, doc, tpl?.native ? tpl.native.current ?? doc._srcHdr : tpl ? doc.header : null);
  saver.markNew(); // adı kullanıcı vermedi: ilk kayıtta sorulur (sekmelerde "Yeni çizim (2)" de)
  app.fileName = name; app.filePath = null; app.savePath = null;
  app.version = '';
  renderer.view = { cx: 0, cy: 0, s: 1 };
  if (tpl && doc.items.size) renderer.zoomExtents(); else renderer.zoomBox(tpl?.view || [0, 0, 420, 297]);
  $('#empty').classList.add('hidden');
  renderLayers(); renderProps(); updateStatus(); updateTitle();
  return true;
}

// Sürükle-bırak
const wrap = $('#canvasWrap');
['dragenter', 'dragover'].forEach((ev) => wrap.addEventListener(ev, (e) => { e.preventDefault(); wrap.classList.add('dragover'); }));
['dragleave', 'drop'].forEach((ev) => wrap.addEventListener(ev, (e) => { e.preventDefault(); if (ev === 'dragleave' && wrap.contains(e.relatedTarget)) return; wrap.classList.remove('dragover'); }));
const onDropFiles = async (e) => {
  // Ü5.7: dosya tutamağı (Chromium) bırakma olayı içinde istenir → Kaydet aynı dosyaya yazabilir; yoksa düz File
  const items = [...(e.dataTransfer.items || [])].filter((i) => i.kind === 'file'), files = [...e.dataTransfer.files];
  const got = !desktop && items.length && items[0].getAsFileSystemHandle ? items.map((i) => ({ f: i.getAsFile(), h: i.getAsFileSystemHandle().catch(() => null) })) : files.map((f) => ({ f, h: null }));
  await dropFiles(got);
};
const dropFiles = createDropQueue({
  idle: () => editor.idle(), target: () => doc,
  waiting: (n) => toast(tn('{n} dosya sırada — önce yerleştirmeyi bitirin.', n)),
  stopped: () => toast(t('Başka çizime geçildi; içe aktarma durduruldu.'), true),
  async handle({ f, h }) {
    const fh = await h, pic = f && fh?.kind !== 'directory' ? app.dropImage?.(f) : null; // r6: resim → başvuru / gömme penceresi
    const r = !pic && desktop?.openDropped ? await desktop.openDropped(f).catch(() => null) : null; // masaüstü: diskteki yoluyla açılır → Ctrl+S aynı dosyaya
    if (pic) await pic.catch((err) => toast(t('Dosya açılamadı: {message}', { message: `${f.name} — ${err.message}` }), true));
    else if (r?.error) toast(t('Dosya açılamadı: {message}', { message: `${r.name} — ${r.error}` }), true);
    else if (r) await openAny(r.name, r.data, r.path);
    else if (f && fh?.kind !== 'directory') await openFile(f, fh || null).catch((err) => toast(t('Dosya açılamadı: {message}', { message: `${f.name} — ${err.message}` }), true));
  },
});
wrap.addEventListener('drop', onDropFiles);
// Tuvalin dışına (şerit, sekme çubuğu, paletler) bırakılan dosya da açılır; kendi bırakma alanı olan paletler ve pencereler etkilenmez
for (const ev of ['dragenter', 'dragover', 'drop']) document.addEventListener(ev, (e) => {
  if (e.defaultPrevented || !e.dataTransfer?.types?.includes('Files') || e.target?.closest?.('dialog, input[type=file]')) return;
  e.preventDefault();
  if (ev === 'drop') onDropFiles(e);
});

// ?file=https://... ile uzak dosya açma (CORS izin veriyorsa)
const qFile = import.meta.env.VOLTCAD_VIEWER ? null : new URLSearchParams(location.search).get('file');
if (qFile && /^https:\/\//i.test(qFile)) {
  busy(true, t('Dosya indiriliyor…'));
  fetch(qFile).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
    .then((buf) => openBuffer(decodeURIComponent(qFile.split('/').pop().split('?')[0]), buf))
    .catch((err) => { busy(false); toast(t('Uzak dosya açılamadı: {msg}', { msg: err.message }), true); });
}

// Masaüstü: dosya ilişkilendirme / komut satırından açma
desktop?.onOpenFile?.((f) => openAny(f.name, f.data, f.path));
// Ana süreç bekleyen dosyayı ancak bu sinyalden sonra gönderir (electron/main.cjs 'renderer-ready'): boot.js main.js'i
// sayfa yüklendikten sonra içe aktarabildiği için 'did-finish-load' anında abonelik henüz yoktu ve dosya kayboluyordu.
desktop?.rendererReady?.();

// ---------- Kaydetme / dışa aktarma ----------
function baseName() { return (app.fileName || 'cizim').replace(/\.(dwg|dxf|vcad)$/i, ''); }
function download(name, data, type) {
  if (EXT.filePlatform?.save) { platformSave({ name, data, type }); return; } // pwa-dosya: FSA kaydet / iOS Paylaş / indirme
  downloadRaw(name, data, type);
}
/** pwa-dosya: web dosya katmanıyla kaydet → {how, name} | null (iptal ya da hata; hata bildirilir) */
async function platformSave(opts) {
  try { return await EXT.filePlatform.save({ ...opts, name: safeFileName(opts.name) }); }
  catch (err) { console.error(err); toast(t('Dosya kaydedilemedi: {msg}', { msg: err.message }), true); return null; }
}
function downloadRaw(name, data, type) {
  if (EXT.viewerOpen) return;
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = h('a', { href: URL.createObjectURL(blob), download: safeFileName(name) }); // her işletim sisteminde geçerli ad
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
watchSaveFailures(window, (...a) => toast(...a)); // yakalanmayan kayıt hatası (trackSave) söylenir
async function saveBlob(name, data, type, filters) {
  if (desktop) {
    const bytes = typeof data === 'string' ? data : data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
    const p = await trackSave(() => desktop.saveFile({ defaultName: safeFileName(name), data: bytes, filters, backup: getSysvar('ISAVEBAK', 1) !== 0, avoid: EXT.fileTabs?.pathsElsewhere(), ...(doc._damaged && app.filePath ? { keep: app.filePath } : {}) })); // Ü2.8: .bak
    if (p) toast(t('Kaydedildi: {path}', { path: p }));
    return p;
  }
  if (EXT.viewerOpen) return null;
  if (EXT.filePlatform?.save) { const r = await platformSave({ name, data, type, filters }); return r ? r.name : null; } // pwa-dosya
  download(name, data, type);
  return name;
}
// Ü2.5: kayıt akışı (biçim seçimi, uyarılar, kayıp özeti, başlık) src/savedrawing.js'tedir; durumu çizim başınadır (Ü5.9)
const saver = createSaver({ get doc() { return doc; }, app, desktop, EXT, h, openDlg, toast, writeDxf2004, writeDxf, getSysvar, setSysvar, runSaveHandlers, savePathNeedsRewrite,
  vcadPack: () => encodeVcad(vcadData()), platformSave: (o) => platformSave(o), download: (...a) => downloadRaw(...a),
  updateTitle: () => updateTitle(), pushRecent: (p) => pushRecent(p),
  hold: (work) => holdTabs(work, { hard: true }), // kayıt sürerken sekme değişmez (yarıda kalan kayıt başka çizimin yolunu / durumunu yazmasın)
  hasProject: () => !!EXT.fileTabs?.hasProject?.(), projectParts: () => EXT.fileTabs?.projectParts?.(), projectEdited: () => !!EXT.fileTabs?.projectEdited?.(),
  saved: (o) => EXT.fileTabs?.saved?.(o) });
const saveDxf = (saveAs = false, format = null) => EXT.viewerOpen ? Promise.resolve(false) : saver.save({ saveAs, format });
const exportSvgFile = () => trackSave(exportSvgRaw);
async function exportSvgRaw() {
  const svg = exportSvg(doc, { darkBg: renderer.darkBg });
  if (desktop) { const p = await desktop.saveFile({ defaultName: baseName() + '.svg', data: svg, filters: [{ name: 'SVG', extensions: ['svg'] }] }); if (p) toast(t('Kaydedildi: {path}', { path: p })); }
  else download(baseName() + '.svg', svg, 'image/svg+xml');
}
const exportPng = (currentView) => trackSave(() => exportPngRaw(currentView));
async function exportPngRaw(currentView) {
  busy(true, t('Görüntü oluşturuluyor…'));
  await new Promise((r) => setTimeout(r, 20));
  let c;
  try { c = renderImage(renderer, { view: currentView ? renderer.view : null, darkBg: renderer.darkBg }); } finally { busy(false); }
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  if (desktop) { const p = await desktop.saveFile({ defaultName: baseName() + '.png', data: new Uint8Array(await blob.arrayBuffer()), filters: [{ name: 'PNG', extensions: ['png'] }] }); if (p) toast(t('Kaydedildi: {path}', { path: p })); }
  else download(baseName() + '.png', blob);
}
function printDrawing() {
  if (!doc.items.size) { toast(nothingToPlot(), true); return; }
  const c = renderImage(renderer, { maxPx: 5000, darkBg: false });
  if (desktop?.printImage) {
    desktop.printImage(c.toDataURL('image/png'), baseName(), c.width >= c.height).then((r) => toast(r?.busy ? t('Önceki yazdırma bitmedi: açık yazdırma penceresini kapatıp yeniden deneyin') : r?.canceled ? t('Yazdırma iptal edildi') : t('Yazıcıya gönderildi'), !!r?.busy), (err) => toast(t('Yazdırma başarısız: {msg}', { msg: err?.message || err }), true));
    return;
  }
  if (!printCanvas(c, baseName())) toast(t('Yazdırma penceresi açılamadı: tarayıcı açılır pencereyi engelledi. Bu siteye izin verip yeniden deneyin.'), true);
}

// ---------- Durum / başlık ----------
function updateStatus() {
  const n = editor.sel.size;
  $('#stSel').textContent = n ? t('{n} seçili', { n }) : t('{n} nesne', { n: doc.items.size.toLocaleString(numLocale()) });
  $('#stFile').textContent = (app.fileName || '') + (doc.dirty ? ' •' : '');
  const pf = $('#tab-props [data-file]'); if (pf) pf.textContent = app.fileName || '—'; // kayıtla değişen ad özellikler paletinde de
  btnUndo.disabled = !editor.doc.undoStack.length; btnRedo.disabled = !editor.doc.redoStack.length; // etkin alanın yığını (pafta ya da model)
  app.onStatus?.(); // r6-pafta: pencere ölçeği ve kilidi
}
function updateTitle() {
  if (typeof renderLayoutTabs === 'function' && layoutBar && layoutBar.classList.contains('hidden') === !!app.fileName) renderLayoutTabs();
  const t = `${app.fileName ? app.fileName + (doc.dirty ? ' •' : '') + ' — ' : ''}${APP_NAME}`;
  document.title = t;
  desktop?.setState?.({ title: t, dirty: anyDirty(), ask: !!EXT.fileTabs?.asksOnClose() }); // ask: kapanışta çizim çizim uygulama sorar (Ü5.9)
  btnSave.title = saver.describe(); // Ü2.5: Ctrl+S'in nereye, hangi biçimde yazacağı
  updateStatus();
  EXT.fileTabs?.paint?.();
}
/** Ü5.9: açık çizimlerden herhangi biri kaydedilmemiş mi (kapatma uyarısı) */
function anyDirty() { return EXT.fileTabs ? EXT.fileTabs.anyDirty() : !!doc.dirty; }
/** Ü5.9: sekme değişince bütün arayüz yeni belgeyi gösterir; açık paletler de yeniden çizilir (eski belgeye yazan form kalmasın) */
function refreshAll() {
  $('#empty').classList.toggle('hidden', !!app.fileName);
  renderLayers(); renderProps(); renderFind(); renderLayoutTabs();
  for (const b of document.querySelectorAll('.tab-body:not(.hidden)')) { try { renderTab(b.id.replace(/^tab-/, '')); } catch (err) { console.warn('Palet çizimi', b.id, err); } }
  updateTitle(); renderer._full = true; renderer.request();
}
let shownLayouts = null;
onDoc((kind) => {
  if (kind === 'change') {
    for (const id of [...editor.sel]) if (!doc.items.has(id)) editor.sel.delete(id);
    if (doc.layouts !== shownLayouts) { shownLayouts = doc.layouts; layoutsChanged(); } // r6-pafta: liste başka eşten ya da geri almayla değişti
    renderer.request(); updateTitle(); renderLayerCounts(); renderProps();
    if (!$('#tab-symbols').classList.contains('hidden')) onSlChange?.();
  }
});
window.addEventListener('beforeunload', (e) => { if (anyDirty() && !desktop) { e.preventDefault(); e.returnValue = ''; } });

// ---------- Bildirim ----------
let toastTimer = 0;
function toast(msg, err = false) {
  const t = $('#toast');
  const ms = putToast(t, msg, err); t.classList.add('on'); raiseToast(t);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), ms);
}

// ---------- Diyaloglar ----------
function askText({ title, text, height, rotation }) {
  return openDlg((f, resolve, close) => {
    const ta = h('textarea', { rows: 3, autofocus: true, placeholder: t('Metin (çok satır için Enter; kaydetmek için Ctrl+Enter)') });
    ta.value = text || '';
    const hi = h('input', { type: 'number', step: 'any', min: '0', value: String(height) });
    const ro = h('input', { type: 'number', step: 'any', value: String(rotation || 0) });
    const ok = () => { resolve({ text: ta.value.replace(/\s+$/, ''), height: +hi.value || height, rotation: sayi(ro.value) ?? (rotation || 0) }); close(); };
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && isMod(e)) { e.preventDefault(); ok(); } });
    f.append(h('h2', {}, title), ta,
      h('div', { class: 'row' }, h('label', {}, t('Yükseklik'), hi), h('label', {}, t('Açı (°)'), ro)),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Tamam'))));
  });
}

function askName(title, value) {
  return openDlg((f, resolve, close) => {
    const inp = h('input', { autofocus: true, value: value || '' });
    const ok = () => { const v = inp.value.trim(); if (!v || /[<>\\/":;?*|=,`]/.test(v)) { toast(t('Geçersiz ad (< > / \\ " : ; ? * | = , kullanılamaz)'), true); return; } resolve(v); close(); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    f.append(h('h2', {}, title), inp, h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Tamam'))));
  });
}

function askHatch({ scale }) {
  return openDlg((f, resolve, close) => {
    const pat = h('select', {}, ...Object.entries(HATCH_PATTERNS).map(([k, v]) => h('option', { value: k, selected: k === (app.hatchPattern || 'ANSI31') }, t(v.label))));
    const sc = h('input', { type: 'number', step: 'any', min: '0', value: String(scale) });
    const an = h('input', { type: 'number', step: 'any', value: '0' });
    const ok = () => { app.hatchPattern = pat.value; resolve({ pattern: pat.value, scale: +sc.value || scale, angle: +an.value || 0 }); close(); };
    f.append(h('h2', {}, t('Tarama')), h('label', {}, t('Desen'), pat), h('div', { class: 'row' }, h('label', {}, t('Ölçek (çizgi aralığı = 3,175 × ölçek)'), sc), h('label', {}, t('Açı (°)'), an)),
      h('p', { class: 'muted' }, t('Tarama, DXF 2004 kaydında HATCH nesnesi olarak yazılır. Yalnız DXF R12 kaydında çizgilere ve dolu üçgenlere dönüşür.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Tara'))));
  });
}

// ---------- VoltCAD projesi (.vcad) ----------
function vcadData() { return doc.toNative({ panel: panelData, panels: panelProject, ucs: editor.modelUcs(), view: packView(doc, null, renderer), current: vcadCurrent(editor), app: 'VoltCAD', saved: new Date().toISOString() }); }
async function openVcad(name, buffer, path = null) {
  if (!(await openTarget(path))) return;
  if (!path) EXT.filePlatform?.identify?.(name, buffer);
  const disk = saver.readDisk(path, buffer), head = fileHead(buffer); // işçiye aktarılmadan önce
  try {
    busy(true, t('Yükleniyor…'));
    const calm = offerCancel(cancelParse);
    let pack;
    try { pack = (await requestParse(name, buffer, 0, true)).pack; } finally { calm(); busy(false); }
    const o = pack.obj;
    if (o?.format !== 'voltcad') throw new Error(t('VoltCAD proje dosyası değil'));
    const fromVer = pack.fromVer;
    if (EXT.fileTabs?.startTyped()) newDrawing(); // çizimsiz girilen panolar kendi sekmesine
    await EXT.fileTabs?.enter({ name, path, sum: disk?.sum });
    editor.cancel(true); editor.sel.clear();
    doc.loadNative(o, name, { migrated: true });
    saver.adoptDisk(disk);
    editor.setUcs(o.ucs || null); adoptCurrent(editor, doc, o.current ?? doc._srcHdr);
    if (o.panels?.list?.length) setPanelProject(o.panels); else setPanelProject({ list: [o.panel || newPanel()], cur: 0 }); // projesiz dosyada önceki çizimin panoları kalmaz
    app.fileName = name; app.filePath = path; app.savePath = null; pushRecent(path);
    $('#empty').classList.add('hidden');
    applyView(renderer, o.view); // r6-pafta: model görünümü ve VPORTS bölmeleri
    renderLayers(); renderProps(); updateStatus(); updateTitle();
    toast(t('{name} açıldı — {n} nesne', { name, n: doc.items.size }) + (fromVer < VCAD_VERSION ? t(' (.vcad v{fromVer} → v{VCAD_VERSION} yükseltildi; kaydedince yeni sürümde yazılır)', { fromVer, VCAD_VERSION }) : ''));
    if (pack.warnings.length) toast(pack.warnings.map(unpackMessage).join(' · '), true);
    if (pack.damage) EXT.vcadDamaged?.(doc, pack.damage);
    return true;
  } catch (err) {
    EXT.fileTabs?.openFailed();
    if (err.cancelled) toast(t('Açılıştan vazgeçildi'));
    else toast(`${t('Proje açılamadı: {msg}', { msg: err.message })} ${failAdvice(name, head, err)}`.trim(), true);
  } finally { EXT.filePlatform?.notOpened?.(); }
}

// ---------- Resim / taranmış PDF altlık ----------
async function imageDialog() {
  const accept = '.png,.jpg,.jpeg,.webp,.bmp,.gif,.pdf';
  if (desktop) { const f = await desktop.openFile([{ name: t('Resim / PDF'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'pdf'] }]); if (f) await attachImage(nfc(f.name), f.data, extOf(f.name).toLowerCase()); return; }
  const f = await pickFile(accept); if (f) await attachImage(nfc(f.name), await f.arrayBuffer(), extOf(f.name));
}
async function attachImage(name, buffer, ext) {
  ensureDrawing();
  const target = doc; // Ü5.9: dönüştürürken başka çizim açılabilir
  let src, w, hh, pxWorld = null, cut = ext === 'pdf' && pdfCut(buffer); // r6: sonu eksik dosya
  const unitMm = unitToMeter(doc.units) * 1000;
  if (ext === 'pdf') {
    const opt = await openDlg((f, resolve, close) => {
      const page = h('input', { type: 'number', min: '1', step: '1', value: '1' });
      const dpi = h('select', {}, ...[100, 150, 200, 300].map((d) => h('option', { value: String(d), selected: d === 150 }, `${d} dpi`)));
      const sc = h('input', { type: 'number', min: '0', step: 'any', placeholder: t('boş: iki noktayla yerleştir') });
      f.append(h('h2', {}, t('Taranmış PDF → altlık resim')), h('div', { class: 'row' }, h('label', {}, t('Sayfa'), page), h('label', {}, t('Çözünürlük'), dpi)),
        h('label', {}, t('PDF ölçeği 1:N (biliniyorsa gerçek boyutta yerleşir)'), sc),
        h('p', { class: 'muted' }, t('Vektörel PDF için “PDF içe aktar” kullanın (çizgiye dönüştürür). Bu seçenek sayfayı resim olarak altlığa koyar.')),
        h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
          h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ page: +page.value || 1, dpi: +dpi.value, N: +sc.value || 0 }); close(); } }, t('Devam'))));
    });
    if (!opt) return;
    busy(true, t('PDF sayfası resme dönüştürülüyor…'));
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
    } catch (err) { toast(t('PDF resme dönüştürülemedi: {msg}', { msg: err.message }), true); return; } finally { busy(false); }
  } else {
    const blob = new Blob([buffer], { type: ext === 'jpg' ? 'image/jpeg' : 'image/' + ext });
    src = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
    const img = new Image();
    if (!(await new Promise((res) => { img.onload = () => res(true); img.onerror = () => res(false); img.src = src; }))) { toast(t('{name} açılamadı: resim dosyası bozuk ya da eksik.', { name }), true); return; }
    w = img.naturalWidth; hh = img.naturalHeight; cut = imageCut(new Uint8Array(buffer));
  }
  if (doc !== target) { toast(t('Başka çizime geçildi; içe aktarma durduruldu.'), true); return; }
  app.pendingImage = { src, w, h: hh, name, pxWorld };
  editor.run('imageplace'); // ALTLIK katmanı resim yerleşince açılır; geçerli katman değişmez
  const cutNote = ' — ' + t('Dosyanın sonu eksik (yarım kopyalanmış olabilir): resmin bir bölümü boş görünebilir.');
  toast(pxWorld ? t('{name}: {w}×{hh} px — sol alt köşeyi tıklayın (gerçek ölçek)', { name, w, hh }) + (cut ? cutNote : '') : t('{name}: {w}×{hh} px — sol alt köşe ve genişlik', { name, w, hh }) + (cut ? cutNote : ''), cut);
}
app.imageDialog = imageDialog; app.attachImage = attachImage; app.ensureDrawing = ensureDrawing; // r6
app.drawOrder ||= (where) => { if (!editor.sel.size) { toast(t('Önce nesne seçin'), true); return; } doc.reorder([...editor.sel], where); toast(where === 'back' ? t('En alta gönderildi') : t('En üste getirildi')); };

// ---------- Aydınlatma (lümen yöntemi) ----------
const lightState = (() => { try { return { H: 3, wp: 0.85, susp: 0, E: 500, phi: 4000, P: 36, UF: 0.6, MF: 0.8, size: 0.6, sym: 'VC_ARMATUR_PANEL', ...JSON.parse(localStorage.getItem('voltcad.light') || '{}') }; } catch { return { H: 3, wp: 0.85, susp: 0, E: 500, phi: 4000, P: 36, UF: 0.6, MF: 0.8, size: 0.6, sym: 'VC_ARMATUR_PANEL' }; } })();
app.lightDialog = (ring) => {
  const st = lightState;
  const toM = unitToMeter(doc.units);
  let res = null;
  openDlg((f, resolve, close) => {
    const out = h('div', { class: 'result' });
    const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', max: boxMax(k), value: String(st[k] ?? ''), ...a, oninput: (e) => { st[k] = e.target.value === '' ? null : +e.target.value; upd(); } });
    const preset = h('select', { onchange: (e) => { const [l, v] = LUX_PRESETS[e.target.selectedIndex] || []; st.room = l; if (v) { st.E = v; eIn.value = String(v); } upd(); } }, ...LUX_PRESETS.map(([l, v], i) => h('option', { value: String(v), selected: i === luxPresetIndex(st.E, st.room) }, v ? `${l} — ${v} lx` : l)));
    const eIn = inp('E');
    const symSel = h('select', { onchange: (e) => { st.sym = e.target.value; } }, ...['VC_ARMATUR_PANEL', 'VC_ARMATUR_LINEER', 'VC_SPOT', 'VC_PROJEKTOR'].map((n) => h('option', { value: n, selected: n === st.sym }, symText(n))));
    const g = h('div', { class: 'prop-grid' });
    const add = (l, el) => g.append(h('label', {}, l), el);
    add(t('Mahal türü'), preset); add(t('Hedef Ē [lx]'), eIn);
    add(t('Tavan yüksekliği H [m]'), inp('H')); add(t('Çalışma düzlemi [m]'), inp('wp')); add(t('Sarkma [m]'), inp('susp'));
    add(t('Armatür akısı Φ [lm]'), inp('phi')); add(t('Armatür gücü [W]'), inp('P'));
    const mfField = (el) => { try { return (EXT.mfAssist && EXT.mfAssist(el, { source: 'AYD', k: () => res?.k }, (v) => { st.MF = v; upd(); })) || el; } catch { return el; } }; // d2x/maint: CIE 97 MF düğmesi
    add(t('Kullanım faktörü UF'), inp('UF', { step: '0.01' })); add(t('Bakım faktörü MF'), mfField(inp('MF', { step: '0.01' })));
    add(t('Armatür'), symSel); add(t('Sembol boyu [m]'), inp('size', { step: '0.05' }));
    function upd() {
      try { localStorage.setItem('voltcad.light', JSON.stringify(st)); } catch { /* yok say */ }
      res = lumenCalc({ ring, toM, ...st });
      if (res.errors.length) { out.replaceChildren(...res.errors.map((x) => h('div', { class: 'bad' }, `⚠ ${x}`)), h('div', { class: 'muted' }, t('Hesap yapılamadı — armatür yerleştirilemez.'))); return; }
      out.replaceChildren(
        h('div', {}, t('A = {A} m²   ({Lm} × {Wm} m dış ölçü)   hm = {hm} m   k = {k}', { A: fmt(res.A, 2), Lm: fmt(res.Lm, 2), Wm: fmt(res.Wm, 2), hm: fmt(res.hm, 2), k: fmt(res.k, 2) })),
        h('div', {}, `N = E·A/(Φ·UF·MF) = ${fmt(res.Nreq, 2)} → `, h('b', {}, t('{N} armatür', { N: res.N })), t('   yerleşim {nx}×{ny} → {n} adet', { nx: res.nx, ny: res.ny, n: res.n })),
        h('div', {}, 'Ē = ', h('span', { class: res.Eavg >= st.E ? 'ok' : 'bad' }, `${fmt(res.Eavg, 0)} lx`), t('   aralık {sxm} × {sym} m (aralık/hm = {max})', { sxm: fmt(res.sxm, 2), sym: fmt(res.sym, 2), max: fmt(Math.max(res.sxm, res.sym) / res.hm, 2) })),
        h('div', {}, t('Toplam güç {Ptot} W   {wpm2} W/m²   {wpm2_100lx} W/m²/100 lx', { Ptot: res.Ptot == null ? '—' : fmt(res.Ptot, 0), wpm2: res.wpm2 == null ? '—' : fmt(res.wpm2, 2), wpm2_100lx: res.wpm2_100lx == null ? '—' : fmt(res.wpm2_100lx, 2) })));
    }
    const place = async () => {
      if (!res?.points.length) { toast(res?.errors?.[0] || t('Hesap yapılamadı — armatür yerleştirilemez.'), true); return; }
      if (!(st.size > 0)) { toast(t('Sembol boyu > 0 olmalı'), true); return; }
      const target = doc, prev = EXT.lightPrev?.(doc, ring);
      let old = null;
      if (prev) { // aynı odanın önceki AYD sonucu üst üste kalırsa metraj iki kez sayar
        const list = [...new Set(prev.kept)].map((k) => { const c = prev.kept.filter((x) => x === k).length; return c > 1 ? `${k} ×${c}` : k; }).join(', ');
        const keep = prev.kept.length ? t('Silinmeyecekler: {list}', { list }) : '';
        const a = await confirmDialog(t('Bu odada önceki AYD yerleşimi var'), [t('Kaldırılacak eski armatür: {n}, özet yazısıyla birlikte. İkisi de saklanırsa metraj ve devre gücü ikisini de sayar.', { n: prev.n }), keep].filter(Boolean).join(' '), t('Değiştir'), t('İkisini de sakla'));
        if (!a || doc !== target) return;
        if (a === true) old = { ...prev, list };
      }
      ensureSymbolBlock(doc, st.sym);
      const L = 'E-AYDINLATMA';
      if (!doc.layers.has(L)) doc.addLayer(L, '#ffff00');
      if (!doc.layers.has('E-HESAP')) doc.addLayer('E-HESAP', '#00ff7f');
      const sz = st.size / toM;
      const ents = res.points.map(([x, y]) => ({ type: 'INSERT', layer: L, colorIndex: 256, name: st.sym, insertionPoint: { x, y, z: 0 }, xScale: sz, yScale: sz, zScale: sz, rotation: 0, columnCount: 1, rowCount: 1 }));
      const th = 0.18 / toM;
      const fo = (v, d) => fmtNumOut(v, d, { group: true }); // çizime yazılır → çıktı dili
      const text = [tOut('A={a} m²  Ē={e} lx (hedef {target})', { a: fo(res.A, 1), e: fo(res.Eavg, 0), target: st.E }), `${res.n} × ${fo(st.phi, 0)} lm / ${st.P > 0 ? fo(st.P, 0) : '—'} W  UF=${fo(st.UF, 4)} MF=${fo(st.MF, 4)}`, `${res.wpm2 == null ? '—' : fo(res.wpm2, 1)} W/m²`].join('\\P'), [cx, cy] = textSpot(ring, ...textBox(text, th)); // L biçimli odada da odanın içinde
      ents.push({ type: 'MTEXT', layer: 'E-HESAP', colorIndex: 256, insertionPoint: { x: cx, y: cy, z: 0 }, textHeight: th, rectWidth: 0, attachmentPoint: 5, rotation: 0, lineSpacing: 1, text });
      const ids = doc.addEntities(t('Aydınlatma: {n} armatür', { n: res.n }), ents, old?.changes);
      try { EXT.lightLabel?.(doc, ids.at(-1), ids.slice(0, -1), ring, { cmd: 'AYD', name: st.room || t('Oda') }); } catch (err) { console.warn('AYD', err); } // yazının dayandığı armatürler ve oda (staleLabels)
      if (st.P > 0) { symPower[typeKey(ents[0]).key] = st.P; saveSymPower(); } // DEVRE bu gücü önerir
      renderLayers();
      toast(t('{n} armatür yerleştirildi — Ē ≈ {Eavg} lx', { n: res.n, Eavg: fmt(res.Eavg, 0) }) + (old ? t(' — kaldırılan eski armatür: {n}', { n: old.n }) : ''));
      if (old?.list) toast(t('AYD: önceki yerleşimden silinmeyenler yenileriyle birlikte metrajda sayılır: {list}', { list: old.list }), true);
      resolve(true); close();
    };
    f.append(h('h2', {}, t('Aydınlatma hesabı (lümen yöntemi)')), ring.warn ? h('p', { class: 'bad' }, ring.warn) : '', g, out,
      h('p', { class: 'note' }, t('UF; armatürün fotometrik verisi, oda indeksi (k) ve tavan/duvar/zemin yansıtmalarına göre üretici UF tablosundan alınmalıdır. Hedef değerler tipiktir; TS EN 12464-1 ve proje şartnamesiyle doğrulayın. Yöntem ortalama aydınlık düzeyi verir; düzgünlük ve kamaşma (UGR) için fotometrik hesap (ör. DIALux/Relux) gerekir.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')), h('button', { class: 'btn primary', type: 'button', onclick: place }, t('Armatürleri yerleştir'))));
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
  for (const vp of L.viewports) if (vp.viewportCenter) add(vp.viewportCenter.x - vp.width / 2, vp.viewportCenter.y - vp.height / 2, vp.viewportCenter.x + vp.width / 2, vp.viewportCenter.y + vp.height / 2);
  if (L.min && L.max && L.max.x > L.min.x && L.max.y > L.min.y) {
    const lim = [L.min.x, L.min.y, L.max.x, L.max.y];
    // sınırlar içeriği kapsıyorsa kâğıt olarak sınırları kullan
    if (!b || (lim[0] <= b[0] + 1e-6 && lim[1] <= b[1] + 1e-6 && lim[2] >= b[2] - 1e-6 && lim[3] >= b[3] - 1e-6)) return lim;
  }
  return b || [0, 0, 420, 297];
}
if (EXT.viewerOpen) app.layoutLimits = layoutLimits;
function setLayout(i) {
  app.leaveMspace?.(); // r6-pafta: etkin pencere görünümü kaydedilir
  if (doc.layouts[i] || i < 0) leaveSpace(app, renderer); // r6-pafta: her alan görünümünü korur
  editor.cancel(true); // Ü1.1: etkin komut, alan değişmeden önce kendi alanında biter (PLINE Esc'i parçaları paftaya yazmasın)
  if (i < 0) { if (app.inLayout) editor.sel.clear(); app.inLayout = false; app.layoutIndex = -1; renderer.layout = null; } // r6: pafta nesnelerinin seçimi modele taşınmaz
  else {
    const L = doc.layouts[i];
    const pd = doc.paperDoc(L);
    if (!pd._voltSub) { pd._voltSub = true; const owner = doc; pd.on((k) => { if (k === 'change') { owner.dirty = true; if (owner !== doc) return; syncTitleScale(L); if (editor.doc === pd) for (const id of [...editor.sel]) if (!pd.items.has(id)) editor.sel.delete(id); renderer.request(); updateTitle(); renderProps(); } }); }
    app.inLayout = true; app.layoutIndex = i;
    renderer.layout = { L, name: L.name, paperDoc: pd, get viewports() { return L.viewports; }, limits: layoutLimits(L, pd) };
    titleScales.set(L, scaleText(L.viewports, unitMmModel()));
    editor.sel.clear();
  }
  editor.restoreUcs(); // r6: her alanın kendi UCS'si
  renderLayoutTabs();
  if (!recallView(renderer)) renderer.zoomExtents();
  app.prompt(app.inLayout ? t('Pafta: {name} — {n} pencere (MV: yeni pencere; pencerenin içine çift tık: modeli düzenle, kenarına çift tık: ölçek)', { name: doc.layouts[i].name, n: doc.layouts[i].viewports.length }) : t('Komut:'));
  renderProps(); updateStatus();
}
function renderLayoutTabs() {
  const ls = doc.layouts || [];
  layoutBar.classList.toggle('hidden', !app.fileName);
  const on = !!renderer.layout;
  layoutBar.replaceChildren(h('button', { class: 'ltab' + (!on ? ' active' : ''), 'data-i': -1, onclick: () => { if (renderer.layout) setLayout(-1); } }, tc('sekme', 'Model')),
    ...ls.map((L, i) => h('button', { class: 'ltab' + (on && app.layoutIndex === i ? ' active' : ''), 'data-i': i, draggable: 'true', title: tn('{n} pencere', L.viewports.length), onclick: () => { if (renderer.layout?.L === L) app.leaveMspace?.(); else setLayout(i); } }, L.name)),
    h('button', { class: 'ltab', title: t('Yeni pafta (LAYOUTNEW)'), onclick: () => app.layoutNew() }, '+'));
}
/** Pafta listesi değişti (ad, sıra, silme, geri alma): etkin pafta izlenir, artık yoksa Model'e geçilir */
function layoutsChanged() {
  const cur = renderer.layout?.L, ls = doc.layouts || [];
  let i = cur ? ls.indexOf(cur) : -1;
  if (cur && i < 0) { i = findLayout(ls, cur.name); setLayout(i); return; }
  if (cur) { app.layoutIndex = i; renderer.layout.name = cur.name; }
  renderLayoutTabs();
}
onDoc((k, info) => { if (k === 'load' && !info?.switch) { const lay = app.inLayout; renderer.layout = renderer.maxView = null; app.mspace = null; app.vpMaxed = null; app.inLayout = false; app.layoutIndex = -1; if (lay) editor.restoreUcs(); renderLayoutTabs(); } });

// ---------- PUBLISH: tüm paftalar tek PDF ----------
async function publishLayouts() {
  const ls = doc.layouts || [];
  if (!ls.length) { toast(t('Çizimde pafta (layout) yok — model için Ctrl+P kullanın'), true); return; }
  busy(true, t('{length} pafta PDF\'e aktarılıyor…', { length: ls.length }));
  try {
    const lost = await EXT.imagesNote?.(doc, ls.map((L) => L.name));
    const pages = ls.map((L) => layoutPage(doc, L, { base: { mono: plotState.mono, lineMm: plotState.lineMm, useLw: plotState.useLw } })); // PAGESETUP varsa o
    const bytes = await plotPdfMulti(pages, baseName());
    if (await saveBlob(`${baseName()}_paftalar.pdf`, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]) === null) return;
    const cut = ls.filter((_, i) => pages[i].clipped).map((L) => L.name), warns = [lost, cut.length ? `${cut.join(', ')}: ${t('⚠ Çizim yazdırılabilir alana sığmıyor; kenarlar kırpılır.')}` : ''].filter(Boolean);
    toast([t('{length} sayfalık PDF hazır', { length: ls.length }), ...warns].join('\n'), warns.length > 0);
  } catch (err) { console.error(err); toast(t('Paftalar PDF olarak yazılamadı: {msg}', { msg: err.message }), true); } finally { busy(false); }
}
app.publish = publishLayouts;
app.setLayout = (i) => setLayout(i); app.renderLayoutTabs = () => layoutsChanged(); // eklentiler (RAPORLAR: rapor paftaları)

// ---------- DIMSTYLE ----------
app.dimStyleDialog = () => openDlg((f, resolve, close) => {
  const s = { txt: 0, asz: 0, prec: doc.units === 4 ? 0 : 2, aprec: 0, dsep: ',', tick: false, lfac: 1, suffix: '', ...(app.dimStyle || {}) };
  const num = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(s[k] ?? ''), ...a, oninput: (e) => { s[k] = sayi(e.target.value) ?? ''; } });
  const dsep = h('select', { onchange: (e) => { s.dsep = e.target.value; } }, h('option', { value: ',', selected: s.dsep === ',' }, t('Virgül (12,5)')), h('option', { value: '.', selected: s.dsep === '.' }, t('Nokta (12.5)')));
  const tick = h('input', { type: 'checkbox', checked: s.tick, onchange: (e) => { s.tick = e.target.checked; } });
  const suf = h('input', { value: s.suffix, placeholder: t('örn. " mm" veya " m"'), oninput: (e) => { s.suffix = e.target.value; } });
  const save = (applyAll) => {
    const bos = [['prec', t('Ondalık hane (doğrusal)')], ['aprec', t('Ondalık hane (açısal)')], ['lfac', t('Ölçek katsayısı (DIMLFAC)')]].filter(([k]) => sayi(s[k]) == null).map(([, l]) => l);
    if (bos.length) { toast(t('Değer girilmedi: {alanlar}', { alanlar: bos.join(', ') }), true); return; }
    app.dimStyle = { ...s, txt: s.txt > 0 ? s.txt : 0, asz: s.asz > 0 ? s.asz : 0 };
    savePrefs();
    if (applyAll) {
      const D = editor.doc, ids = unlockedIds(editor, [...D.items.entries()].filter(([, it]) => it.e.type === 'DIMENSION' && it.e._native).map(([id]) => id));
      const p = editor.dimProps();
      if (ids.length) D.modifyIds(t('Ölçü stilini uygula'), ids, (e) => Object.assign(e, p));
      toast(t('{length} ölçü güncellendi', { length: ids.length }));
    }
    resolve(true); close();
  };
  f.append(h('h2', {}, t('Ölçü stili (DIMSTYLE)')),
    h('div', { class: 'row' }, h('label', {}, t('Yazı yüksekliği (0 = otomatik)'), num('txt')), h('label', {}, t('Ok boyu (0 = yazı kadar)'), num('asz'))),
    h('div', { class: 'row' }, h('label', {}, t('Ondalık hane (doğrusal)'), num('prec', { step: '1', min: '0', max: '6' })), h('label', {}, t('Ondalık hane (açısal)'), num('aprec', { step: '1', min: '0', max: '4' }))),
    h('div', { class: 'row' }, h('label', {}, t('Ondalık ayırıcı'), dsep), h('label', {}, t('Ölçek katsayısı (DIMLFAC)'), num('lfac'))),
    h('div', { class: 'row' }, h('label', {}, t('Sonek'), suf), h('label', { class: 'chk', style: 'margin-top:18px' }, tick, t('Ok yerine eğik çizgi (mimari)'))),
    h('p', { class: 'muted' }, t('Örnek: çizim mm, ölçüler metre yazılsın → katsayı 0,001, hane 2, sonek " m".')),
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
      h('button', { class: 'btn', type: 'button', onclick: () => save(true) }, t('Kaydet + mevcut ölçülere uygula')), h('button', { class: 'btn primary', type: 'button', onclick: () => save(false) }, t('Kaydet'))));
});

// ---------- XATTACH (dış referans) ----------
app.xattach = async () => {
  ensureDrawing();
  let f;
  if (desktop) { const r = await desktop.openFile([{ name: 'DWG / DXF', extensions: ['dwg', 'dxf'] }]); if (!r) return; f = { name: r.name, data: r.data }; }
  else { const x = await pickFile('.dwg,.dxf'); if (!x) return; f = { name: x.name, data: await x.arrayBuffer() }; }
  busy(true, t('{name} referans olarak okunuyor…', { name: f.name }));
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
      if (blockRefName(x)) x.name = bn(x.name);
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
    toast(t('{name}: {length} nesne referans blok "{name2}" olarak hazır — ekleme noktasını seçin (orijine koymak için 0,0)', { name: f.name, length: ents.length, name2: name }));
  } catch (err) { toast(t('Referans okunamadı: {msg}', { msg: err.message }), true); } finally { busy(false); }
};
app.parseCad = (name, buffer) => parse(name, buffer); // hasar bildirimi: src/ext/openguard.js fileLoss · gerçek XREF (src/ext/xref.js) aynı ayrıştırma işçisini kullanır

// ---------- Komut takma adları (Ü1.3: acad.pgp — src/cmdline/pgp.js; ALIASEDIT diyaloğu src/ext/pgpedit.js) ----------
app.aliases = loadPgp().user; // kullanıcı takma adları (varsayılan tabloyu örter); pgpState.user ile aynı nesne
// Ü1.3 sarmalayıcı komutlar (src/ext/cmdwrap.js): LAYER, PROPERTIES, OPEN/NEW/QSAVE/SAVEAS/CLOSE, ADCENTER
app.showTab = (name) => showTab(name);
app.fileOps = { open: () => openDialog(), new: (tpl) => newDrawing(tpl), qsave: () => saveDxf(false), saveas: () => saveDxf(true), close: () => (EXT.fileTabs ? EXT.fileTabs.closeActive() : closeDrawing()),
  // Ü5.4: komutu olmayan dosya işleri (src/ext/menus.js komutları) ve son açılanlar
  importDialog: (...a) => importDialog(...a), saveVcad: () => saveDxf(true, 'vcad'), saveR12: () => saveDxf(true, 'dxfr12'), svg: () => exportSvgFile(), png: (view) => exportPng(!!view), print: () => printDrawing(), info: () => showInfo(),
  recent: () => (desktop ? recentFiles() : []), openRecent: (p) => openRecent(p),
  saver, confirmUnsaved: () => confirmDiscard(), openPath: (p) => openRecent(p), exportItems: () => EXT.exportItems || [], refreshTitle: () => updateTitle() }; // Ü2.5: src/ext/filecmds.js
app.icons = ICON; // şerit ve menü simgeleri (Ü5.4)
function closeDrawing() {
  doc.load({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [], header: { INSUNITS: 4 } }, '');
  app.fileName = null; app.filePath = null; app.savePath = null;
  editor.selWin = null; editor.cancel(); adoptCurrent(editor, doc, null);
  $('#empty').classList.remove('hidden');
  renderLayers(); renderProps(); updateStatus(); updateTitle(); renderer.request();
}

// ---------- Görünüm pencereleri ve yeni pafta ----------
const unitMmModel = (L = doc.layouts?.[app.layoutIndex]) => (unitToMeter(doc.units) * 1000) / (L ? layoutPageUnitMm(doc, L.name) : 1); // 1 model birimi kaç kâğıt birimi (paftada mm ya da inç)
/** Paftadaki antetin ÖLÇEK alanını pencere ölçeklerinden günceller (alan boşsa ya da önceden otomatik yazıldıysa) */
function updateTitleScale(L) {
  const pd = L._doc || (L === doc.layouts[app.layoutIndex] ? editor.doc : null);
  const list = pd ? pd.order.map((id) => ({ it: pd.items.get(id), e: pd.items.get(id).e })) : L.entities.map((e) => ({ e }));
  const txt = scaleText(L.viewports, unitMmModel(L));
  for (const { e, it } of list) {
    const a = autoScaleAttrib(e); // boş/otomatik ÖLÇEK; canlı alan (FIELD) taşıyan atlanır
    if (!a) continue;
    if (typeof a.text === 'object') a.text.text = txt; else a.text = txt;
    e._autoScale = txt;
    if (it) pd._build(it);
  }
  renderer.request();
}
const titleScales = new WeakMap(); // pafta → son yazılan ölçek metni
/** Pencere ölçeği (tutamaç, özellik, geri alma dâhil hangi yolla olursa olsun) değiştiyse antet ölçeği güncellenir */
function syncTitleScale(L) {
  const s = scaleText(L.viewports, unitMmModel());
  if (titleScales.get(L) === s) return;
  titleScales.set(L, s);
  updateTitleScale(L);
}
// Görünüm pencereleri (MVIEW, pencere penceresi, MSPACE…): src/ext/paper.js
app.insertTitleBlock = () => {
  if (!app.inLayout) { toast(t('ANTET pafta sekmesinde çalışır (LAYOUTNEW ile yeni pafta da oluşturabilirsiniz)'), true); return; }
  const L = doc.layouts[app.layoutIndex], pd = editor.doc;
  const [x0, y0, x1, y1] = layoutLimits(L, pd);
  const meta = panelProject.meta || {};
  const ents = layoutFrame(doc, x1 - x0, y1 - y0, { PROJE: meta.project || baseName(), YER: meta.location || '', YAPI_SAHIBI: meta.owner || '', MUELLIF: meta.author || '', PAFTA_ADI: L.name, TARIH: new Date().toLocaleDateString(numLocale(getOutLang())), OLCEK: scaleText(L.viewports, unitMmModel()), REV: '0' }, { meta, fileBase: baseName() });
  for (const e of ents) transformEntity(e, translate(x0, y0));
  pd.addEntities(t('Antet'), ents);
  toast(t('Çerçeve ve antet eklendi — alanları Özellik panelinden düzenleyin'));
};
app.layoutNew = () => openDlg((f, resolve, close) => {
  const nm = h('input', { value: nextLayoutName(doc.layouts) }), err = h('p', { class: 'muted', style: 'color:var(--danger)' });
  const vpOn = h('input', { type: 'checkbox', checked: true });
  const paper = h('select', {}, ...Object.keys(PAPERS).map((k) => h('option', { value: k, selected: k === 'A3' }, `${k} (${PAPERS[k][0]}×${PAPERS[k][1]} mm)`)));
  const orient = h('select', {}, h('option', { value: '1', selected: true }, tc('kağıt yönü', 'Yatay')), h('option', { value: '0' }, tc('kağıt yönü', 'Dikey')));
  const title = h('input', { value: panelProject.meta?.project || baseName() }); // proje adı girilmişse o: antet DWGPROPS'u izler
  const ok = () => {
    const bad = layoutNameError(nm.value, doc.layouts || []);
    if (bad) { err.textContent = bad; nm.focus(); return; }
    app.leaveMspace?.();
    let [W, H] = PAPERS[paper.value]; if (orient.value === '0') [W, H] = [H, W];
    const meta = panelProject.meta || {};
    const vps = vpOn.checked && app.makeViewport ? [app.makeViewport([25, 71, W - 15, H - 15])] : []; // antetin üstündeki alan
    const ents = layoutFrame(doc, W, H, { PROJE: title.value || meta.project || '', YER: meta.location || '', YAPI_SAHIBI: meta.owner || '', MUELLIF: meta.author || '', PAFTA_ADI: nm.value.trim(), OLCEK: vps.length ? scaleText(vps, unitMmModel(null)) : '', TARIH: new Date().toLocaleDateString(numLocale(getOutLang())), KAGIT: `${paper.value} ${orient.value === '0' ? tcOut('kâğıt', 'dikey') : tcOut('kâğıt', 'yatay')}`, REV: '0' }, { meta, fileBase: baseName() });
    addLayout(doc, { name: nm.value.trim(), min: { x: 0, y: 0 }, max: { x: W, y: H }, entities: ents, viewports: vps }, { lead: editor.doc, refresh: layoutsChanged });
    resolve(true); close();
    setLayout(doc.layouts.length - 1);
    toast(vps.length ? t('Yeni pafta oluşturuldu — pencere ölçeği {s}', { s: scaleText(vps, unitMmModel(null)) }) : t('Yeni pafta oluşturuldu — MV ile görünüm penceresi ekleyin'));
  };
  f.append(h('h2', {}, t('Yeni pafta')), h('label', {}, t('Ad'), nm), h('div', { class: 'row' }, h('label', {}, t('Kâğıt'), paper), h('label', {}, t('Yön'), orient)), h('label', {}, t('Antet başlığı'), title),
    h('label', { class: 'chk' }, vpOn, t('Modeli gösteren görünüm penceresi ekle')), err,
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Oluştur'))));
});

// ---------- Sayı sorma + dinamik blok oluşturma ----------
app.askNumber = (title, value) => openDlg((f, resolve, close) => {
  const inp = h('input', { type: 'number', step: 'any', value: String(value), autofocus: true });
  const ok = () => { const v = girilen(inp, value, toast); if (v == null) return; resolve(v); close(); };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
  f.append(h('h2', {}, title), inp, h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Tamam'))));
});
app.dynBlockDialog = () => openDlg((f, resolve, close) => {
  const names = [...doc.blocks.keys()].filter((n) => !n.startsWith('*') && !doc.blocks.get(n)._vis && !doc.blocks.get(n)._derived).sort((a, b) => a.localeCompare(b, 'tr'));
  const nm = h('input', { value: 'DIN_BLOK_' + (([...doc.blocks.keys()].filter((n) => n.startsWith('DIN_BLOK_')).length) + 1) });
  const rows = names.map((n) => { const cb = h('input', { type: 'checkbox' }); const lbl = h('input', { value: SYMBOLS.find((s) => s.name === n)?.label || n, style: 'width:180px' }); return { n, cb, lbl, el: h('div', { class: 'row' }, h('label', { class: 'chk', style: 'margin:0;flex:0 0 220px' }, cb, n), lbl) }; });
  const ok = () => {
    const st = rows.filter((r) => r.cb.checked).map((r) => [r.lbl.value || r.n, r.n]);
    if (st.length < 2) { toast(t('En az iki blok seçin'), true); return; }
    const ad = nm.value.trim(), hata = blockNameError(doc, ad);
    if (hata) { toast(hata, true); return; }
    makeVisibilityBlock(doc, ad, st);
    resolve(true); close();
    app.activeSymbol = ad; app.blockScale = 1; editor.run('symbol:' + ad);
    toast(t('"{value}" dinamik bloğu: {length} görünürlük durumu — yerleştirin, durumu Özellik panelinden seçin', { value: ad, length: st.length }));
  };
  f.append(h('h2', {}, t('Dinamik blok (görünürlük durumları)')), h('label', {}, t('Blok adı'), nm), h('p', { class: 'muted' }, t('Her seçilen blok bir görünürlük durumu olur (ad değiştirilebilir). Sembol kütüphanesi bloklarını kullanmak için önce çizime bir kez ekleyin.')),
    h('div', { style: 'max-height:40vh;overflow:auto;display:flex;flex-direction:column;gap:4px' }, ...(rows.length ? rows.map((r) => r.el) : [h('div', { class: 'muted' }, t('Tanımlı blok yok. Seçili nesnelerden blok için B komutu.'))])),
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Oluştur'))));
});

// ---------- 3B görünüm ----------
let v3 = null, v3wrap = null;
app.toggle3D = async (force) => {
  const on = force ?? !(v3wrap && !v3wrap.classList.contains('hidden'));
  if (!on) { v3wrap?.classList.add('hidden'); app.in3D = false; toast(t('2B görünüm')); return; }
  if (renderer.layout) setLayout(-1);
  busy(true, t('3B görünüm hazırlanıyor…'));
  try {
    const { Viewer3D } = await import('./view3d.js');
    if (!v3wrap) {
      v3wrap = h('div', { class: 'view3d-wrap' });
      const bar = h('div', { class: 'view3d-bar' },
        ...[['iso', t('İzometrik')], ['isoNE', t('İzo KD')], ['top', t('Üst')], ['front', t('Ön')], ['back', t('Arka')], ['right', t('Sağ')], ['left', t('Sol')]].map(([k, l]) => h('button', { class: 'btn small', onclick: () => v3.view(k) }, l)),
        h('button', { class: 'btn small', onclick: () => { v3.refresh(doc); } }, t('Yenile')),
        h('button', { class: 'btn small primary', onclick: () => app.toggle3D(false) }, '2B'));
      v3wrap.append(bar);
      $('#canvasWrap').append(v3wrap);
      v3 = new Viewer3D(v3wrap, renderer);
    }
    const keep = app.in3D === true; // 3B zaten açık: kamera korunur (VSCURRENT, HIDE, görünüm komutları)
    v3wrap.classList.remove('hidden');
    app.in3D = true;
    v3.resize();
    const st = v3.build(doc, { keep });
    if (keep) return;
    toast(t('3B: {faces} yüz, {segs} çizgi parçası{solidsNote}. Döndür: sol tık, kaydır: sağ tık, yakınlaştır: teker', { faces: st.faces, segs: st.segs, solidsNote: st.solids ? t(' — {solids} 3DSOLID/REGION gösterilemedi (ACIS verisi okunamıyor)', { solids: st.solids }) : '' }));
  } catch (err) { console.error(err); toast(t('3B görünüm açılamadı: {msg}', { msg: err.message }) + view3dAdvice(err), true); } finally { busy(false); }
};

// ---------- Ölçekli PDF / yazdırma ----------
const plotState = { paper: 'A3', landscape: true, scale: 'fit', mono: true, lineMm: 0.18, useLw: true, area: 'extents', window: null, project: '', drawing: '', author: '' };
function plotDialog() {
  if (!doc.items.size) { toast(nothingToPlot(), true); return; }
  const st = plotState;
  if (!st.drawing) st.drawing = baseName();
  openDlg((f, resolve, close) => {
    const paper = h('select', {}, ...Object.keys(PAPERS).map((k) => h('option', { value: k, selected: k === st.paper }, `${k} (${PAPERS[k][0]}×${PAPERS[k][1]} mm)`)));
    const orient = h('select', {}, h('option', { value: '1', selected: st.landscape }, tc('kağıt yönü', 'Yatay')), h('option', { value: '0', selected: !st.landscape }, tc('kağıt yönü', 'Dikey')));
    if (app.inLayout) { st.area = 'layout'; st.scale = 1; }
    else if (st.area === 'layout') st.area = 'extents';
    const scale = scalePicker(getHost(), { N: st.scale === 'fit' ? null : st.scale, fit: true, onChange: () => upd() });
    const area = h('select', {}, ...(app.inLayout ? [h('option', { value: 'layout', selected: true }, t('Pafta: {name}', { name: renderer.layout.name }))] : []), h('option', { value: 'extents', selected: st.area === 'extents' }, t('Tüm çizim')), h('option', { value: 'view', selected: st.area === 'view' }, t('Mevcut görünüm')),
      h('option', { value: 'window', selected: st.area === 'window' }, st.window ? t('Seçilen pencere ✓') : t('Pencere seç…')));
    const mono = h('input', { type: 'checkbox', checked: st.mono });
    const uselw = h('input', { type: 'checkbox', checked: st.useLw });
    const lw = h('input', { type: 'number', step: '0.01', min: '0.05', value: String(st.lineMm) });
    const proj = h('input', { value: st.project, placeholder: t('Proje adı') }), drw = h('input', { value: st.drawing }), auth = h('input', { value: st.author, placeholder: t('Çizen / kontrol') });
    const info = h('p', { class: 'muted' });
    const read = () => { Object.assign(st, { paper: paper.value, landscape: orient.value === '1', scale: (() => { const r = scale.read(); return !r ? st.scale : r.N == null ? 'fit' : r.N; })(), area: area.value, mono: mono.checked, useLw: uselw.checked, lineMm: +lw.value || 0.18, project: proj.value, drawing: drw.value, author: auth.value }); };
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
      info.textContent = t('Alan: {w} × {hh} m — sığdırma ölçeği ≈ 1:{fitN}', { w: fmt(w / 1000, 2), hh: fmt(hh / 1000, 2), fitN: fmt(fitN, 1) }) + (st.scale !== 'fit' && st.scale < fitN ? t('  ⚠ {scale} ölçeğinde çizim kâğıda sığmaz, kenarlar kırpılır.', { scale: formatN(st.scale) }) : '');
    };
    [paper, orient, area, mono, uselw, lw].forEach((el) => el.addEventListener('change', upd));
    area.addEventListener('change', () => {
      if (area.value === 'window') { read(); close(); resolve(null); editor.run('plotwin'); }
    });
    const go = async () => {
      read();
      const win = winOf();
      if (!win) return;
      resolve(true); close(); // modal açıkken indirme bağlantısı devre dışı kalır
      busy(true, t('PDF oluşturuluyor…'));
      try {
        const lay = st.area === 'layout' && renderer.layout, lost = await EXT.imagesNote?.(doc, [lay ? renderer.layout.name : null]);
        const { bytes, scaleText } = await plotPdf(lay ? renderer.layout.paperDoc : doc, { layout: lay ? { viewports: renderer.layout.viewports, modelDoc: doc } : null, margin: lay ? 0 : undefined, noFrame: !!lay, window: win, paper: st.paper, landscape: st.landscape, scaleN: st.scale === 'fit' ? null : st.scale, mono: st.mono, lineMm: st.lineMm, useLw: st.useLw,
          title: lay ? null : { project: st.project, drawing: st.drawing, author: st.author, date: new Date().toLocaleDateString(numLocale(getOutLang())) } });
        const name = `${st.drawing || baseName()}${lay ? `_${renderer.layout.name}` : ''}_${st.paper}_${st.scale === 'fit' ? 'sigdir' : formatN(st.scale, '-')}.pdf`;
        if (await saveBlob(name, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]) === null) return;
        toast(t('PDF hazır: {paper} {scaleText}', { paper: st.paper, scaleText })); if (lost) toast(lost, true);
      } catch (err) { console.error(err); toast(t('PDF oluşturulamadı: {msg}', { msg: err.message }), true); } finally { busy(false); }
    };
    f.append(h('h2', {}, t('Ölçekli PDF / yazdırma')),
      h('div', { class: 'row' }, h('label', {}, t('Kâğıt'), paper), h('label', {}, t('Yön'), orient)),
      h('div', { class: 'row' }, h('label', {}, t('Ölçek'), scale.el), h('label', {}, t('Alan'), area)),
      h('div', { class: 'row' }, h('label', {}, t('Çizgi kalınlığı (mm)'), lw), h('div', {}, h('label', { class: 'chk' }, mono, t('Siyah-beyaz (monochrome)')), h('label', { class: 'chk' }, uselw, t('Nesne kalınlıklarını kullan')))),
      h('div', { class: 'section-title' }, t('Antet')),
      h('div', { class: 'row' }, proj, drw), auth, info,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')), h('button', { class: 'btn primary', type: 'button', onclick: () => go() }, t('PDF oluştur'))));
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
const savePanel = () => { panelProject.cur = Math.max(0, panelProject.list.indexOf(panelData)); try { localStorage.setItem('voltcad.panels', JSON.stringify(panelProject)); } catch { /* yok say */ } EXT.fileTabs?.projectChanged?.(); EXT.rulesProject?.(); EXT.sideState?.project(() => editor.doc); };
/** Pano ve alt ağacındaki adlar (üst pano seçiminde döngüyü önlemek için) */
const panelDescendants = (name) => { const out = new Set([name]); let grow = true; while (grow) { grow = false; for (const p of panelProject.list) if (p.parent && out.has(p.parent) && !out.has(p.name)) { out.add(p.name); grow = true; } } return out; };
const projectResult = (pn) => { try { return computeProject(panelProject.list, panelProject.source).get(pn.name) || computePanel(pn); } catch { return computePanel(pn); } };
initPanelUI({
  get project() { return panelProject; },
  get current() { return panelData; }, set current(v) { panelData = v; },
  ownerNote: () => EXT.fileTabs?.startNote?.(), save: () => savePanel(), setProject: (p) => setPanelProject(p), projectResult: (pn) => projectResult(pn), descendants: (n) => panelDescendants(n),
  pickRoute: (i) => pickRoute(i), newDrawing: () => newDrawing(null, true), confirm: (...a) => confirmDialog(...a), saveBlob: (...a) => saveBlob(...a), renderLayers: () => renderLayers(),
});
// ---------- Elektrik tesisat: devre (linye) atama ----------
const symPower = (() => { try { return JSON.parse(localStorage.getItem('voltcad.symPower')) || {}; } catch { return {}; } })();
const saveSymPower = () => { try { localStorage.setItem('voltcad.symPower', JSON.stringify(symPower)); } catch { /* yok say */ } };
const panelByName = (n) => panelProject.list.find((p) => p.name === n);
app.circuitAssign = async () => {
  if (app.inLayout) { toast(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  let ids = [...editor.sel].filter((id) => isLoadSymbol(doc.items.get(id)?.e));
  if (!ids.length) {
    const got = await editor.askSelection(t('DEVRE — Devreye bağlanacak priz / armatür sembollerini seçin, Enter'));
    if (!got) return; // Esc ile iptal
    ids = got.filter((id) => isLoadSymbol(doc.items.get(id)?.e));
  }
  if (!ids.length) { toast(noLoadSymbol(), true); return; }
  const ents = ids.map((id) => doc.items.get(id).e);
  const types = new Map();
  for (const e of ents) { const t = typeKey(e); const r = types.get(t.key) || { ...t, n: 0 }; r.n++; types.set(t.key, r); }
  // önerilen devre no: seçimdeki ortak değer ya da panonun bir sonraki boş numarası
  const common = (tag) => { const v = new Set(ents.map((e) => getAttr(e, tag) || '')); return v.size === 1 ? [...v][0] : ''; };
  const nextNo = (pn) => suggestStartNo(doc, pn, pn.name);
  const res = await openDlg((f, resolve, close) => {
    const pSel = h('select', {}, ...panelProject.list.map((p) => h('option', { value: p.name, selected: p.name === (common('PANO') || panelData.name) }, p.name)));
    const noIn = h('input', { value: common('DEVRE') || nextNo(panelByName(pSel.value) || panelData), style: 'width:80px' });
    const exist = h('select', { onchange: (e) => { if (e.target.value) noIn.value = e.target.value; } });
    const fillExist = () => { const pn = panelByName(pSel.value); exist.replaceChildren(h('option', { value: '' }, t('mevcut devreler…')), ...(pn?.circuits || []).map((c) => h('option', { value: String(c.no) }, `${c.no} — ${c.desc || ''} (${c.phase})`))); };
    pSel.onchange = () => { fillExist(); noIn.value = nextNo(panelByName(pSel.value)); };
    fillExist();
    const pw = new Map();
    const grid = h('div', { class: 'prop-grid' });
    for (const ty of types.values()) { // t değil: çeviri işlevi gölgelenirse pencere açılmaz
      const cur = new Set(ents.filter((e) => typeKey(e).key === ty.key).map((e) => parsePowerW(getAttr(e, 'GUC')))); // "1.200" → 1200, "1,2 kW" → 1200
      const v = cur.size === 1 && [...cur][0] != null ? [...cur][0] : symPower[ty.key] ?? DEFAULT_POWER[ty.cat] ?? '';
      const inp = h('input', { type: 'number', step: 'any', min: '0', value: String(v), placeholder: t('W girin') });
      pw.set(ty.key, inp);
      grid.append(h('label', {}, i18n.t('{label} × {n} — güç [W/adet]', { label: ty.label, n: ty.n })), inp);
    }
    const route = h('input', { type: 'checkbox', checked: true }), ortho = h('input', { type: 'checkbox', checked: true }), label = h('input', { type: 'checkbox', checked: true });
    const ok = () => {
      const missing = [...pw].filter(([, i]) => i.value === '');
      if (missing.length) { toast(t('Her sembol türü için güç girin (0 olabilir)'), true); return; }
      if (!noIn.value.trim()) { toast(t('Devre numarası girin'), true); return; }
      resolve({ pano: pSel.value, devre: noIn.value.trim(), power: new Map([...pw].map(([k, i]) => [k, +i.value])), route: route.checked, ortho: ortho.checked, label: label.checked });
      close();
    };
    f.append(h('h2', {}, t('Devre ataması — {length} sembol', { length: ids.length })),
      h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, h('label', {}, t('Pano'), pSel), h('label', {}, t('Devre no'), noIn), h('label', {}, ' ', exist)),
      grid,
      h('p', { class: 'note' }, t('Güçler proje kabulüdür (priz için önerilen 300 W yaygın bir proje kabulüdür; şartnamenize göre değiştirin). Girilen değerler sembol türü için hatırlanır.')),
      h('label', { class: 'check' }, route, ' ', t('Linye güzergâhını çiz (panodan en yakın komşu sırasıyla)')),
      h('label', { class: 'check' }, ortho, ' ', t('Dik açılı güzergâh')), h('label', { class: 'check' }, label, ' ', t('Güzergâha devre etiketi yaz')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Ata'))));
  });
  if (!res) return;
  for (const [k, v] of res.power) symPower[k] = v;
  saveSymPower();
  // pano yeri önce sorulur: Esc'te ne semboller ne blok tanımları (ensureAttdefs) değişmiş olur
  let start = null, pid = null;
  if (res.route) {
    start = panelLocation(doc, res.pano);
    if (!start) {
      try {
        const p = await editor.ask('point', t('DEVRE — {pano} panosunun yerini gösterin (pano sembolüne tıklarsanız sembol {pano} olarak etiketlenir)', { pano: res.pano }));
        if (!p) return;
        start = [p[0], p[1]];
        pid = editor.hitTest(p[0], p[1], editor.tol(10), (it) => it.e.type === 'INSERT' && symbolInfo(it.e.name)?.cat === 'pano') ?? panelAt(doc, p[0], p[1]);
      } catch { return; }
    }
  }
  // sembollere öznitelik
  const ch = [];
  for (const id of ids) {
    const before = doc.items.get(id).e, e = structuredClone(before);
    ensureAttdefs(doc, e.name);
    setAttr(doc, e, 'PANO', res.pano); setAttr(doc, e, 'DEVRE', res.devre); setAttr(doc, e, 'GUC', powerText(res.power.get(typeKey(e).key)));
    ch.push({ id, before: structuredClone(before), after: e });
  }
  const key = circuitKey(res.pano, res.devre); let lone = false;
  if (res.route) {
    let oldH = 0;
    if (pid != null) {
      const pb = doc.items.get(pid).e, pe = structuredClone(pb);
      tagPanel(doc, pe, res.pano);
      // pano sembolünde devre numarası gösterilmez
      ch.push({ id: pid, before: structuredClone(pb), after: pe });
      start = insXY(pe);
    }
    // aynı devrenin eski güzergâhı ve etiketi silinir
    const pnames = panelNames(doc, [res.pano, ...panelProject.list.map((p) => p.name)]), labels = routeLabels(doc, pnames);
    for (const id of doc.order) { const e = doc.items.get(id)?.e; if (e && ((isRoutePoly(e) && circuitOfRoute(doc, e, labels) === key) || e._circuitLabel === key || (e.type === 'TEXT' && e.layer === LINYE_LAYER && labelKey(e.text, pnames) === key))) { ch.push({ id, before: structuredClone(e), after: null }); if (e.type === 'TEXT') oldH ||= e.textHeight; } } // yenilenen etiket boyunu korur
    const all = collectCircuits(doc).circuits.get(key);
    lone = !all && ch.some((c) => isRoutePoly(c.before) && !c.after); // elle geçilmiş mevcut linye: silindiği söylenir
    const pts = [...new Map([...(all?.cells.flat() || []), ...ids.flatMap((id) => symbolPts(doc.items.get(id).e))].map((p) => [p.join(','), p])).values()];
    const rp = routePoints(start, pts, res.ortho);
    if (!doc.layers.has(LINYE_LAYER)) doc.addLayer(LINYE_LAYER, '#ff5050');
    const pr = panelByName(res.pano), row = pr?.circuits.find((c) => String(c.no) === res.devre) || newCircuitDefaults(new Set([...types.values()].map((t) => t.cat)));
    for (const after of routeEntities(key, rp, { label: res.label, cable: row?.cable, textHeight: app.textHeight || oldH || noteHeight(editor, doc) })) ch.push({ id: newEntityId(), before: null, after });
    if (!lengthUnknown(doc)) toast(t('Linye {key}: {polyLength} m güzergâh', { key, polyLength: fmt(polyLength(rp) * unitToMeter(doc.units), 1) }));
  }
  const left = leftCircuitChanges(doc, ids, key, { newId: newEntityId, ortho: res.ortho, textHeight: noteHeight(editor, doc), keepHeight: !app.textHeight, rowOf: (p, n) => panelByName(p)?.circuits.find((c) => String(c.no) === String(n)), panels: panelProject.list.map((p) => p.name) });
  ch.push(...left);
  const redrawn = left.filter((c) => c.after?._circuit).map((c) => c.after._circuit), redrawnNote = redrawn.length ? t('Sembolü azalan devrelerin güzergâhı yeniden çizildi: {v}.', { v: redrawn.join(', ') }) : '';
  // çizim + pano cetveli (eski panolar dahil) tek geri alma adımında
  const pn = panelByName(res.pano);
  const names = [...new Set([res.pano, ...ents.map((e) => getAttr(e, 'PANO') || '')])].filter((n) => panelByName(n));
  const synced = commitWithPanels({ project: () => panelProject, saveProject: savePanel }, doc, t('Devre ataması {key}', { key }), ch, names,
    (pns) => { const snap = drawingSnap(doc, panelProject.list.map((q) => q.name)); return pns.map((p) => [p, syncPanel(p, doc, unitToMeter(doc.units), { extraPct: +p.routeExtra || 0, vertical: +p.vertical || 0, autoPhase: true, snap, hand: 'same' })]); });
  const eski = handLines(synced.filter(([p]) => p !== pn).map(([p, r]) => ({ name: p.name, ...r }))), eskiNot = eski.length ? ` — ${eski.join('; ')}` : ''; // sembolün ayrıldığı panoda elle yazılmış değer de sessizce değişmez
  if (pn) {
    const r = synced.find(([p]) => p === pn)[1];
    toast(t('{key}: {n} sembol atandı{added}{changes}', { key, n: ids.length, added: r.added.length ? t(' — cetvele {list} numaralı devre eklendi', { list: r.added.join(', ') }) : '', changes: r.changes.length ? ` — ${r.changes.join('; ')}` : '' }) + (lone ? ` — ${t('sembolü olmayan eski güzergâh silinip yenisi çizildi (geri al: U)')}` : '') + (redrawnNote ? `. ${redrawnNote}` : '') + eskiNot);
  } else if (redrawnNote || eskiNot) toast(redrawnNote + eskiNot);
  renderLayers();
};

app.reportDialog = () => openDlg((f, resolve, close) => {
  const meta = panelProject.meta || {}, keep = () => { panelProject.meta = meta; savePanel(); };
  const bugun = new Date().toLocaleDateString(numLocale(getOutLang())), date0 = meta.date || (/^\d+\.\d+\.\d{4}$/.test(bugun) ? bugun : todayIso()); // "12/24/2026" saklanırsa belge dili değişince çevrilemez
  const inp = (k, ph = '') => h('input', { value: meta[k] || '', placeholder: ph, oninput: (e) => { meta[k] = e.target.value; keep(); } });
  const dateIn = inp('date'); dateIn.value = date0; // önerilen tarih projeye rapor üretilince yazılır: açıp kapatmak değişiklik değildir
  const note = h('textarea', { rows: 3, placeholder: t('İsteğe bağlı açıklama (kapakta yer alır)'), oninput: (e) => { meta.note = e.target.value; keep(); } }, meta.note || '');
  const go = async (word = false) => {
    try {
      const date = dateIn.value, P = panelProject;
      const W = word ? await import('./docx.js') : null;
      await ensureLanguage(getOutLang()); // rapor dili pencerede yeni seçilmiş olabilir
      const bytes = await electricalReport(P.list, { ...meta, date }, P.source, { Doc: W?.DocxDoc, drift: scheduleDrift(doc, panelProject.list, { unitM: unitToMeter(doc.units) }) });
      resolve(true); close();
      const file = t('{project}_hesap_raporu.pdf', { project: (meta.project || 'proje').replace(/[\\/:*?"<>|]+/g, '_') });
      const p = W ? await saveBlob(file.replace(/\.pdf$/, '.docx'), new Blob([bytes], { type: W.DOCX_MIME }), W.DOCX_MIME, [{ name: t('Word belgesi'), extensions: ['docx'] }])
        : await saveBlob(file, bytes, 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
      if (p === null) return; // kayıt penceresinde vazgeçildi: rapor yok, proje değişmedi
      if (meta.date !== date) { meta.date = date; if (panelProject === P) keep(); else P.meta = meta; } // sekmede * görünsün
      toast(t('Hesap raporu oluşturuldu'));
    } catch (err) { toast(t('Rapor oluşturulamadı: {msg}', { msg: err.message }), true); }
  };
  f.append(h('h2', {}, t('Elektrik hesap raporu (PDF)')),
    h('p', { class: 'muted' }, tn('{n} pano: {names}. Rapor; genel kabuller, proje özeti, her pano için cetvel ve her devre için Ib, In, Iz′, %e, Zs bağıntılarının sayısal açılımını ve uygunsuzluk listesini içerir.', panelProject.list.length, { names: panelProject.list.map((p) => p.name).join(', ') })),
    h('div', { class: 'prop-grid' }, h('label', {}, t('Proje adı')), inp('project', t('örn. Yılmaz Konutu')), h('label', {}, t('Yer / ada-parsel')), inp('location'), h('label', {}, t('Yapı sahibi')), inp('owner'), h('label', {}, t('Hazırlayan')), inp('author', t('Ad Soyad, Elk. Müh., EMO sicil')), h('label', {}, t('Tarih')), dateIn, ...outLangRow(h, doc)),
    note,
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn', type: 'button', onclick: () => go(true) }, t('Word oluştur')), h('button', { class: 'btn primary', type: 'button', onclick: () => go(false) }, t('PDF oluştur'))));
});



app.showText = (title, text) => openDlg((f, resolve, close) => {
  const ta = h('textarea', { rows: 18, readonly: true, style: 'width:100%;font-family:ui-monospace,monospace;font-size:12px' }, text);
  f.append(h('h2', {}, title), ta, h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { navigator.clipboard?.writeText(text); toast(t('Kopyalandı (Ctrl+V ile yapıştırın)')); } }, t('Kopyala')), h('span', { style: 'flex:1' }), h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
});

async function pickRoute(i) {
  const c = panelData.circuits[i];
  editor.sel.clear(); editor.selectionChanged();
  const ids = await editor.askSelection(t('{name}/{no} {desc}: kablo güzergâhını seçin (çizgi/polyline/yay), Enter: bitir', { name: panelData.name, no: c.no, desc: c.desc }));
  if (ids && ids.length) {
    const r = await routeLength(ids, c.L, (m) => confirmDialog(t('Eksik ölçüm'), m, t('Yine de yaz')));
    if (r) {
      const extra = +panelData.routeExtra || 0, vert = +panelData.vertical || 0;
      c.L = lineShare(r.m, extra, vert); // "Çizimden güncelle" ve uyum denetimiyle aynı boy
      if (!ids.some((id) => doc.items.get(id)?.e._circuit)) markHand(c, 'L'); // devre güzergâhı değil: silinen güzergâhın boyu sayılmaz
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
        const th = noteHeight(editor, doc);
        const mx = (a[0] + b[0]) / 2 - Math.sin(ang) * th * 0.6, my = (a[1] + b[1]) / 2 + Math.cos(ang) * th * 0.6;
        if (!doc.layers.has('E-KABLO-ETIKET')) doc.addLayer('E-KABLO-ETIKET', '#00ffff');
        const txt = `${panelData.name}/${c.no} ${lineLabel(c)} L=${fmtNumOut(c.L, 1, { group: true })} m`;
        doc.addEntities(t('Güzergâh etiketi'), [{ type: 'TEXT', layer: 'E-KABLO-ETIKET', colorIndex: 256, text: txt, startPoint: { x: mx, y: my }, endPoint: { x: mx, y: my }, textHeight: th, rotation: ang, xScale: 1, halign: 1, valign: 1 }]);
        renderLayers();
      }
      toast(t('Devre {no}: L = {L} m ({n} nesne{extra})', { no: c.no, L: fmt(c.L, 1), n: r.n, extra: (extra ? t(', +%{pct} pay', { pct: fmt(extra, 1) }) : '') + (vert ? t(', +{m} m düşey pay', { m: fmt(vert, 2) }) : '') }) + (r.skipped ? ' — ' + tn('{n} nesne ölçülemedi', r.skipped) : ''), !!r.skipped);
    }
  }
  editor.sel.clear(); editor.selectionChanged();
  panelDialog();
}
function placePanel(p, mode = null) {
  const auto = app.textHeight ? null : planTextHeight(doc), hgt = app.textHeight || auto || editor.defaultTextHeight();
  const sized = auto ? ' ' + t('Yazı yüksekliği {h} (çizim ölçeğine göre); başka boy için geri alıp TEXTSIZE girin.', { h: uL({ doc }, auto) }) : '';
  if (mode === 'boq') {
    let ents;
    try { ents = boqEntities(doc, projectBoq(panelProject.list, doc, panelProject.source), p, hgt, PLACED.metraj?.mark(panelProject.list, doc, panelProject.source)); } catch (err) { toast(err.message, true); return; }
    doc.addEntities(t('Metraj tablosu'), ents); renderLayers(); toast(t('Metraj tablosu: {length} nesne', { length: ents.length }) + (sized && '.' + sized)); renderer.zoomExtents();
    return;
  }
  if (mode === 'riser') {
    let out;
    try { out = riserEntities(doc, panelProject.list, p, hgt, panelProject.source); } catch (err) { toast(err.message, true); return; }
    doc.addEntities(t('Kolon şeması'), out.entities);
    renderLayers(); toast(t('Kolon şeması: {length} pano, {length2} nesne', { length: panelProject.list.length, length2: out.entities.length }) + (sized && '.' + sized)); renderer.zoomExtents();
    return;
  }
  const drift = driftFor(scheduleDrift(doc, panelProject.list, { unitM: unitToMeter(doc.units) }), panelProject.list, panelData);
  let pe;
  try { pe = panelEntities(doc, panelData, p, hgt, panelProject.list, panelProject.source, { drift: driftNote(drift), driftKeys: driftKeys(drift) }); } catch (err) { toast(err.message, true); return; }
  const { entities, res } = pe;
  doc.addEntities(t('{name} tek hat şeması', { name: panelData.name }), entities);
  renderLayers();
  toast(t('{name}: {length} nesne eklendi — talep {Pt} kW, ana şalter 3x{main} A', { name: panelData.name, length: entities.length, Pt: fmt(res.Pt, 2), main: res.main }) + (sized && '.' + sized));
  renderer.zoomExtents();
}

function showInfo() {
  const ext = doc.extents();
  const types = {};
  for (const it of doc.items.values()) types[it.e.type] = (types[it.e.type] || 0) + 1;
  openDlg((f, resolve, close) => {
    const tb = h('table');
    const row = (a, b) => tb.append(h('tr', {}, h('td', {}, a), h('td', {}, b)));
    row(t('Dosya'), app.fileName || '-');
    row(t('Sürüm'), app.version || '-');
    row(t('Birim'), UNIT_NAMES[doc.units] || t('birimsiz'));
    row(t('Nesne'), doc.items.size.toLocaleString(numLocale()));
    row(t('Katman'), String(doc.layers.size));
    row(t('Blok tanımı'), String([...doc.blocks.keys()].filter((n) => !n.startsWith('*')).length));
    if (ext) row(t('Sınırlar'), ((L) => `${L(ext[0])}, ${L(ext[1])} → ${L(ext[2])}, ${L(ext[3])}\n(${L(ext[2] - ext[0])} × ${L(ext[3] - ext[1])})`)((v) => uL({ doc }, v)));
    row(t('Türler'), Object.entries(types).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}`).join(', '));
    f.append(h('h2', {}, t('Çizim bilgileri')), tb, h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: close }, t('Kapat'))));
  });
}

$('#helpBtn').onclick = () => app.openHelp?.(); // src/ext/help.js

// ---------- Sağ panel ----------
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
for (const t of EXT.tabs) {
  const b = h('button', { class: 'tab', 'data-tab': 'x-' + t.key }, t.label);
  b.addEventListener('click', () => showTab('x-' + t.key));
  document.querySelector('.tab[data-tab="find"]')?.after(b);
  $('#tab-calc').after(h('div', { class: 'tab-body hidden', id: 'tab-x-' + t.key }));
}
/** Sekme / palet içeriğini çizer (Ü5.1: dock yöneticisi palet görünür olunca çağırır) */
function renderTab(name) {
  { const xt = EXT.tabs.find((t) => 'x-' + t.key === name); if (xt) xt.render($('#tab-' + name)); }
  if (name === 'layers') renderLayers();
  if (name === 'lisp') renderLisp();
  if (name === 'symbols') renderSymbols();
  if (name === 'calc') renderCalc();
}
/** Pano projesi geri alındı / yinelendi (src/sidestate.js): açık hesap sekmeleri eski veriyi göstermez ve ona yazmaz */
EXT.projectRestored = () => setTimeout(() => { const d = editor.doc; EXT.sideState?.settle(d); /* sekme yeniden çizilirken eksik ayarını yazar: adım olsaydı Yinele silinirdi */ for (const x of ['calc', ...EXT.tabs.map((q) => 'x-' + q.key)]) if (x !== 'x-agent' && $('#tab-' + x)?.offsetParent) renderTab(x); EXT.sideState?.accept(d); }, 0);
function showTab(name) {
  if (app.dock?.on) { app.dock.open(name); return; } // Ü5.1: src/ui/dock/manager.js; ≤ 900 px'te aşağıdaki sekme düzeni
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.tab-body').forEach((b) => b.classList.toggle('hidden', b.id !== 'tab-' + name));
  renderTab(name); // görünür olduktan sonra: gizli katman paleti çizilmez
  if (window.matchMedia('(max-width: 900px)').matches) $('#panel').classList.add('open');
}

// Katmanlar: palet src/ext/layerpalette.js'te (registerLayersPalette, Ü5.3)
function renderLayerCounts() { EXT.layersPalette?.counts(); }
function renderLayers() { EXT.layersPalette?.render($('#tab-layers')); }

// Özellikler
const R2D = 180 / Math.PI;

/** Özellikler sekmesi: palet src/ext/propspalette.js'te (registerPropsPalette) */
function renderProps() { EXT.propsPalette?.($('#tab-props')); }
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
    const res = await askText({ title: t('Yazıyı düzenle'), text: plain, height: e.textHeight, rotation: (e.rotation || 0) * R2D });
    if (!res) return;
    doc.modifyIds(t('Yazı düzenle'), [id], (x) => {
      x.textHeight = res.height; x.rotation = res.rotation / R2D;
      if (x.type === 'MTEXT') { if (res.text !== plain) x.text = editMTextPlain(x.text, res.text); }
      else x.text = res.text.replace(/\n/g, ' ');
    });
  } else {
    showTab('props');
  }
}

// Bul / değiştir
function textEntries() {
  const out = [], doc = editor.doc; // pafta sekmesinde paftanın yazıları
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
  const q = h('input', { id: 'findInput', placeholder: t('Aranacak metin (örn. NYY, B16, TP-1)…') });
  const rep = h('input', { placeholder: t('Yeni metin (değiştir)') });
  const cs = h('input', { type: 'checkbox' });
  const results = h('div', { class: 'find-results' });
  const info = h('div', { class: 'muted', style: 'margin-top:6px;font-size:12px' });
  let hits = [], from = null; // from: aranan çizim (model ya da pafta)
  const norm = (s) => (cs.checked ? s : s.toLocaleLowerCase('tr'));
  const search = () => {
    const s = q.value; results.replaceChildren(); hits = []; from = editor.doc;
    if (!s) { info.textContent = ''; return; }
    const n = norm(s);
    hits = textEntries().filter((t) => t.text && norm(t.text).includes(n));
    info.textContent = t('{length} sonuç', { length: hits.length });
    for (const t of hits.slice(0, 500)) {
      results.append(h('button', { title: t.text, onclick: () => {
        if (from !== editor.doc) { search(); return; }
        editor.sel.clear(); editor.sel.add(t.id); editor.selectionChanged();
        const b = from.items.get(t.id)?.bbox; if (b) { const w = Math.max(b[2] - b[0], b[3] - b[1]) * 6; const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2; renderer.zoomBox([cx - w / 2, cy - w / 2, cx + w / 2, cy + w / 2]); }
      } }, t.text, h('small', {}, t.kind)));
    }
  };
  q.addEventListener('input', search); cs.addEventListener('change', search);
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); results.querySelector('button')?.click(); } });
  const replaceAll = h('button', { class: 'btn small', onclick: () => {
    if (from !== editor.doc) search(); // sekme değişti: başka çizimin sonuçları uygulanmaz
    if (!q.value || !hits.length) { toast(t('Önce arama yapın'), true); return; }
    const re = new RegExp(q.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), cs.checked ? 'g' : 'gi');
    const put = () => rep.value; // '$&' gibi dizgeler düz metindir
    const ids = unlockedIds(editor, [...new Set(hits.map((t) => t.id))].filter((id) => from.items.has(id)));
    if (!ids.length) return;
    from.modifyIds(t('Değiştir: "{value}" → "{value2}"', { value: q.value, value2: rep.value }), ids, (e) => {
      if (e.type === 'TEXT') e.text = e.text.replace(re, put);
      else if (e.type === 'MTEXT') e.text = editMTextPlain(e.text, mtextPlain(e.text).replace(re, put)); // biçim kodları korunur
      else if (e.type === 'INSERT') for (const a of e.attribs || []) { if (typeof a.text === 'object') a.text.text = (a.text.text || '').replace(re, put); else a.text = (a.text || '').replace(re, put); }
    });
    toast(t('{length} metin değiştirildi (Ctrl+Z ile geri alınabilir)', { length: hits.filter((x) => ids.includes(x.id)).length }));
    search();
  } }, t('Tümünü değiştir'));
  box.replaceChildren(q, h('label', { class: 'chk' }, cs, t('Büyük/küçük harf duyarlı')),
    h('div', { class: 'section-title' }, t('Değiştir')), h('div', { class: 'row' }, rep, replaceAll), info, results);
}


// ---------- Semboller ve metraj ----------
const CAT_NAMES = { priz: N_('Prizler'), anahtar: N_('Anahtarlar'), aydinlatma: N_('Aydınlatma'), pano: N_('Pano / dağıtım'), zayif: N_('Zayıf akım / güvenlik'), topraklama: N_('Topraklama'), tek_hat: N_('Tek hat şeması') };
CAT_NAMES.sema = 'Şema (IEC 60617)'; // d2y/devices: şema sembolleri grubu
CAT_NAMES.fv = 'FV tek hat (GES)'; // d2u/pvelec: FV tek hat sembolleri grubu
N_('Şema (IEC 60617)'); N_('FV tek hat (GES)'); // i18n: CAT_NAMES Türkçe kalır (anahtar), görüntülemede t() ile çevrilir
function renderSymbols() {
  const box = $('#tab-symbols');
  const size = h('input', { type: 'number', step: 'any', min: '0', placeholder: t('otomatik'), value: app.symbolSize ? String(app.symbolSize) : '', onchange: (e) => { app.symbolSize = +e.target.value || null; } });
  const auto = h('input', { type: 'checkbox', checked: app.symbolAutoLayer !== false, onchange: (e) => { app.symbolAutoLayer = e.target.checked; } });
  const grid = h('div', { class: 'sym-grid' });
  let cat = null;
  for (const s of SYMBOLS) {
    if (s.cat !== cat) { cat = s.cat; grid.append(h('div', { class: 'cat-title' }, `${CAT_NAMES[cat] ? t(CAT_NAMES[cat]) : cat} → ${SYMBOL_LAYERS[cat] || ''}`)); }
    grid.append(h('button', {
      class: 'sym-btn' + (app.activeSymbol === s.name ? ' active' : ''), 'data-name': s.name, title: `${symText(s.name)} (${s.name})`, 'aria-label': symText(s.name), html: symbolSvg(s, tess, 40),
      onclick: () => { app.activeSymbol = s.name; editor.run('symbol:' + s.name); canvas.focus(); },
    }));
    grid.lastChild.append(h('span', {}, symText(s.name)));
  }
  const dynGrid = h('div', { class: 'sym-grid' }, h('div', { class: 'cat-title' }, t('Dinamik semboller (görünürlük durumu: Özellik panelinden)')),
    ...DYNAMIC_SYMBOLS.map((d) => {
      const first = SYMBOLS.find((s) => s.name === d.states[0][1]);
      const b = h('button', { class: 'sym-btn', 'data-name': d.name, title: `${symText(d.name)}: ${d.states.map((s) => stateText(d.name, s[0])).join(' / ')}`, 'aria-label': symText(d.name), html: first ? symbolSvg(first, tess, 40) : '', onclick: () => { app.activeSymbol = d.name; editor.run('symbol:' + d.name); canvas.focus(); } });
      b.append(h('span', {}, symText(d.name))); return b;
    }));
  box.replaceChildren(
    dynGrid,
    h('div', { class: 'prop-grid' }, h('label', {}, t('Sembol boyu')), size, h('label', {}, t('Oto. katman')), h('label', { class: 'chk', style: 'margin:0' }, auto, t('Kategoriye göre E-… katmanı'))),
    h('p', { class: 'note' }, t('Sembole tıklayın, çizimde istediğiniz yerlere tıklayarak yerleştirin. Açı için komut satırına A90 yazın. Esc ile bitirin.')),
    grid,
    h('div', { class: 'section-title', id: 'blockList' }, t('Çizimdeki bloklar')),
    renderBlockList(),
    h('div', { class: 'section-title' }, t('Metraj (blok sayımı)')),
    renderCounts());
}
function renderBlockList() {
  const names = [...doc.blocks.keys()].filter((n) => !n.startsWith('*') && !/^VC_/.test(n)).sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
  const sc = h('input', { type: 'number', step: 'any', min: '0', value: String(app.blockScale || 1), onchange: (e) => { app.blockScale = +e.target.value || 1; } });
  const filter = h('input', { placeholder: t('Blok ara…') });
  const list = h('div', { class: 'find-results' });
  const fill = () => {
    const q = filter.value.toLocaleLowerCase('tr');
    list.replaceChildren(...names.filter((n) => !q || n.toLocaleLowerCase('tr').includes(q)).slice(0, 300).map((n) => h('button', { title: t('Eklemek için tıklayın'), onclick: () => { app.activeSymbol = n; editor.run('symbol:' + n); canvas.focus(); } }, n, h('small', {}, t('{n} nesne', { n: doc.blocks.get(n).entities?.length || 0 })))));
    if (!names.length) list.append(h('div', { class: 'muted' }, t('Tanımlı blok yok. Seçili nesnelerden blok için B komutu.')));
  };
  filter.addEventListener('input', fill); fill();
  return h('div', {}, h('div', { class: 'row' }, filter, h('label', { style: 'flex:0 0 90px' }, t('Ölçek'), sc)), list);
}
function renderCounts() {
  const wrap = h('div');
  const onlySel = h('input', { type: 'checkbox' });
  const table = h('table', { class: 'count-table' });
  const fill = () => {
    const rows = countBlocks(doc, onlySel.checked && editor.sel.size ? [...editor.sel] : null);
    table.replaceChildren(h('tr', {}, h('th', {}, t('Blok / sembol')), h('th', {}, t('Katman')), h('th', { style: 'text-align:right' }, t('Adet'))));
    for (const r of rows) table.append(h('tr', { title: t('Tıkla: bu bloğun tüm eklemelerini seç'), onclick: () => { editor.sel.clear(); for (const [id, it] of doc.items) if (it.e.type === 'INSERT' && it.e.name === r.name) editor.sel.add(id); editor.selectionChanged(); } },
      h('td', {}, blockText(r.name)), h('td', {}, [...r.layers].join(', ')), h('td', { class: 'n' }, String(r.count))));
    if (!rows.length) table.append(h('tr', {}, h('td', { colspan: '3', class: 'muted' }, t('Çizimde sembol ya da blok yok. Sembol sekmesinden ya da I komutuyla ekleyin.'))));
    return rows;
  };
  const csv = h('button', { class: 'btn small', onclick: () => {
    const rows = fill();
    const lbl = (n) => { const s = SYMBOLS.find((x) => x.name === n); return s ? srcOut(s.label) : n; }; // sembol adı Türkçe saklanır
    const txt = '﻿' + csvRow(tOut('Blok;Açıklama;Katman;Adet').split(';')) + '\r\n' + rows.map((r) => csvRow([r.name, lbl(r.name), [...r.layers].join(' '), r.count], csvCellQ)).join('\r\n');
    saveBlob(baseName() + '_metraj.csv', txt, 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
  } }, t('CSV (Excel) indir'));
  onSlChange = fill;
  onlySel.addEventListener('change', fill);
  fill();
  wrap.append(h('div', { class: 'row' }, h('label', { class: 'chk', style: 'margin:0' }, onlySel, t('Yalnız seçimde say')), csv), table);
  return wrap;
}
let onSlChange = null;

// ---------- Otomatik kurtarma (IndexedDB) ----------
const IDB = {
  db: null,
  async open() {
    if (this.db) return this.db;
    await needStorage(); // masaüstü: depo açılana dek beklenir, bu oturumda kapalıysa hata (src/storageready.js)
    return new Promise((res, rej) => {
      try {
        const r = indexedDB.open('voltcad', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => { const db = r.result; this.db = db; db.onclose = () => { if (this.db === db) this.db = null; }; res(db); }; // depo zorla kapandıysa sonraki yazım yeniden açar
        r.onerror = () => rej(r.error);
      } catch (e) { rej(e); }
    });
  },
  async put(k, v) { const db = await this.open(); return new Promise((res, rej) => { const tx = db.transaction('kv', 'readwrite', { durability: 'strict' }); tx.objectStore('kv').put(v, k); tx.oncomplete = res; tx.onerror = tx.onabort = () => rej(tx.error); }); },
  async get(k) { const db = await this.open(); return new Promise((res, rej) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); },
  async del(k) { const db = await this.open(); return new Promise((res) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').delete(k); tx.oncomplete = res; tx.onerror = res; }); },
};
let lastAutosave = 0;
setInterval(async () => { // Ü5.9: sekmeler etkinken kurtarma kaydı bütün çizimler için src/ext/filetabs.js'tedir
  if (EXT.fileTabs) return;
  if (!doc.dirty || Date.now() - lastAutosave < 60000 || !hasWork(doc)) return;
  try { await IDB.put('recovery', { name: app.fileName, time: Date.now(), vcad: await stringifyIdle(vcadData()) }); lastAutosave = Date.now(); } catch { /* yok say */ }
}, 15000);
onDoc((k, info) => { if (k === 'load' && !info?.switch && !EXT.fileTabs) IDB.del('recovery').catch(() => {}); });
async function checkRecovery() {
  if (EXT.fileTabs) { EXT.fileTabs.recover(); return; }
  try {
    const r = await IDB.get('recovery');
    if (!r?.dxf && !r?.vcad) return;
    const when = new Date(r.time).toLocaleString(numLocale());
    const ok = await confirmDialog(t('Kurtarılabilir çizim bulundu'), t('"{name}" için {when} tarihli otomatik kayıt var (kaydedilmemiş değişiklikler). Açılsın mı?', { name: r.name, when }), t('Kurtar'));
    if (ok) {
      if (r.vcad) await inOpenQueue(() => openVcad(recoveredName(r.name), recordBytes(r.vcad)));
      else await openBuffer(recoveredName(r.name, 'dxf'), new TextEncoder().encode(r.dxf).buffer);
      doc.dirty = true; updateTitle();
    } else await IDB.del('recovery');
  } catch { /* yok say */ }
}

// ---------- Son dosyalar (masaüstü) ----------
function recentFiles() { try { return JSON.parse(localStorage.getItem('voltcad.recent') || '[]'); } catch { return []; } }
function pushRecent(path) {
  if (!path) return;
  const list = [path, ...recentFiles().filter((p) => fileKey(p) !== fileKey(path))].slice(0, 10); // c:\A.dwg = C:\a.dwg (Windows)
  try { localStorage.setItem('voltcad.recent', JSON.stringify(list)); } catch { /* yok say */ }
  renderRecent();
}
/** Son dosyayı aç (.vcad dahil); açılamazsa false */
async function openRecent(p) {
  const f = await desktop?.openPath?.(p, { why: true });
  if (f?.error) { toast(t('Dosya açılamadı: {message}', { message: `${p} — ${f.error}` }), true); return false; }
  if (!f) { toast(t('Dosya bulunamadı ya da okuma izni yok. Dosyayı "Aç" penceresinden (Ctrl+O) seçin: ') + p, true); return false; }
  await openAny(f.name, f.data, f.path);
  return true;
}
app.recentFiles = { list: recentFiles, open: (p) => openRecent(p), set: (l) => { if (!l.length) desktop?.clearRecent?.(); try { localStorage.setItem('voltcad.recent', JSON.stringify(l)); } catch { /* yok say */ } renderRecent(); } }; // SONDOSYALAR (src/ui/recentdlg.js)
function renderRecent() {
  const box = $('#recentList');
  if (!box) return;
  const list = desktop ? recentFiles() : [];
  box.replaceChildren(...(list.length ? [h('div', { class: 'section-title' }, t('Son açılanlar'))] : []),
    ...list.map((p) => h('button', { class: 'link recent', title: p, onclick: () => openRecent(p) }, p.split(/[\\/]/).pop())));
}

// ---------- PWA (web sürümü çevrimdışı) ----------
if (!desktop && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost') && !import.meta.env?.DEV) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

// Yüklenmiş PWA: işletim sisteminden DWG/DXF ile açma
if (!desktop && 'launchQueue' in window) {
  window.launchQueue.setConsumer(async (p) => { for (const fh of p.files || []) { try { await openFile(await fh.getFile(), fh); } catch (err) { toast(t('Dosya açılamadı: {message}', { message: err.message }), true); } } });
}
// pwa-dosya (yalnız web): paylaşım hedefi (share_target) ve son dosyalar buradan açılır; indirme geri dönüşü
EXT.filePlatform?.attach?.({ openAny: (name, buffer) => openAny(name, buffer), download: downloadRaw });

// ---------- AutoLISP ----------
const lispLog = [];
let vfsLoaded = Promise.resolve(true);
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
  get doc() { return doc; }, editor, app, // etkin sekmenin belgesi
  print: lispPrint,
  alert: (s) => confirmDialog('LISP', s, t('Tamam')),
  getPoint: (prompt, base, ig, allowText, picking) => editor.ask('point', prompt.replace(/^\n+/, ''), base, { picking, allowText: allowText || !!ig?.kw?.length }),
  getString: (prompt, spaces) => editor.ask('string', prompt.replace(/^\n+/, ''), null, { spaces }),
  getSelection: (prompt) => editor.askSelection(prompt.replace(/^\n+/, ''), { strict: true }),
  get lastPoint() { return editor.lastPoint; }, set lastPoint(v) { editor.lastPoint = v; }, // LASTPOINT: komut satırı, LISP ve betik ortak
  get prevSelection() { return previousIds(editor); }, set prevSelection(v) { savePrevious(editor, v); }, // Ü3.2: komutlarla ortak "Önceki" küme
  breathe: true, // uzun LISP döngüsünde Esc işlenir
  command: (args) => cmdEngine.run(args), lispCommand: (args) => cmdEngine.lispCommand(args), endCommand: () => cmdEngine.endCommand(), cancelCommand: () => cmdEngine.cancelCommand(),
  commandActive: () => cmdEngine.commandActive(), commandName: () => cmdEngine.commandName(),
  vfs: new Map(),
  onVfsChange: () => { clearTimeout(lispHost._vt); lispHost._vt = setTimeout(() => { vfsLoaded.then((ok) => (ok ? IDB.put('lisp-vfs', [...lispHost.vfs.entries()]) : null)).catch(() => {}); if (!$('#tab-lisp').classList.contains('hidden')) renderLisp(); }, 200); },
  pickFile: async (accept) => {
    let f;
    if (desktop) { const r = await desktop.openFile(accept ? [{ name: accept, extensions: [accept.replace('.', '')] }] : undefined); if (!r) return null; f = { name: nfc(r.name), text: decodeText(r.data) }; }
    else { const x = await pickFile(accept || ''); if (!x) return null; f = { name: nfc(x.name), text: decodeText(await x.arrayBuffer()) }; }
    lispHost.vfs.set(f.name, f.text); lispHost.onVfsChange(); return f.name;
  },
  loadSource: async (name) => { const lib = await getLispLib(true); const f = lib.find((x) => nameKey(x.name) === nameKey(name) || nameKey(x.name) === nameKey(name + '.lsp')); return f?.code ?? null; },
};
const lisp = new Lisp(lispHost);
const cmdEngine = new CommandEngine({ get doc() { return doc; }, editor, app, getPoint: lispHost.getPoint, getString: lispHost.getString, getSelection: lispHost.getSelection, lisp, print: lispPrint, onCommand: (phase, name) => lispHost.onCommand?.(phase, name),
  evalLisp: (s) => lisp.evalString(s), runLispCommand: (n) => runLispCmd(n, true),
  get lastPoint() { return lispHost.lastPoint; }, set lastPoint(v) { lispHost.lastPoint = v; },
  get prevSelection() { return lispHost.prevSelection; }, set prevSelection(v) { lispHost.prevSelection = v; } });
Object.assign(lispHost, cmdEngine.feeds({ getPoint: lispHost.getPoint, getString: lispHost.getString, getSelection: lispHost.getSelection })); // betikten başlatılan LISP'in girdisi sıradaki belirteçlerdir
/** engine: betikten / (command …) içinden çağrı — hata yazılıp yutulmaz, betiği durdurur (RESUME) */
const runLispCmd = (name, engine = false) => holdTabs(callLispCmd(name, engine));
/** Bir LISP komutu tek geri alma adımıdır (AutoCAD); rutin kendi UNDO Begin/End grubunu açtıysa o geçerlidir */
async function oneUndo(label, fn) { const d = doc, own = !isGroupOpen(d); if (own) undoBegin(d, label); try { return await fn(); } finally { if (own) { EXT.sideState?.settle(d); undoEnd(d); } } }
async function callLispCmd(name, engine) {
  if (!lisp.commandFn(name)) return false;
  lispPrint('\n' + t('Komut: {name}', { name: name.toUpperCase() }));
  lisp.steps = 0;
  try { await oneUndo(name.toUpperCase(), () => lisp.runCommand(name)); }
  catch (err) { if (engine) throw err; if (err.lispUser || err.lispExit) { /* rutin kendi iletisini yazdı */ } else if (!err.lispCancel) { lispPrint('\n; ' + t('hata: {msg}', { msg: err.message })); toast(`${name}: ${err.message}`, true); } else lispPrint('\n*' + t('İptal') + '*'); }
  finally { if (editor.tool?.name === 'lispask') editor.cancel(true); app.prompt(t('Komut:')); renderer.request(); }
  return true;
}
app.lispCommand = (name) => {
  const n = name.toUpperCase();
  if (n === 'RESUME' || n === 'RSCRIPT') { ensureDrawing(); holdTabs(scriptRun(n, () => (n === 'RESUME' ? cmdEngine.resumeScript() : cmdEngine.restartScript()))); return true; }
  if (n === 'APPLOAD' || n === 'VLIDE' || n === 'LISP') { showTab('lisp'); return true; }
  if (n === 'SCRIPT' || n === 'SCR') { importDialog('.scr', [{ name: t('AutoCAD betiği'), extensions: ['scr'] }]); return true; }
  if (n === 'PUBLISH') { publishLayouts(); return true; }
  if (n === 'PDFIMPORT') { importDialog('.pdf', [{ name: 'PDF', extensions: ['pdf'] }]); return true; }
  if (!lisp.commandFn(n)) return false;
  runLispCmd(n);
  return true;
};
app.focusCommand = () => $('#cmdInput').focus();
app.onUnitsChange = () => { updateStatus(); renderProps(); }; // LUNITS, LUPREC, AUNITS, AUPREC, ANGBASE, ANGDIR
app.onDraftingChange = () => { refreshToggles(); savePrefs(); }; // Ü1.6: POLARANG, AUTOSNAP, DYNMODE, GRIDMODE, ORTHOMODE (SETVAR / ad yazma)
app.cmdText = () => $('#cmdInput').value;
$('#cmdInput').addEventListener('input', () => { if (editor.dyn) renderer.requestOverlay(); });
app.confirm = (t, s, ok) => confirmDialog(t, s, ok);
// betik / LISP (command "QSAVE"): Ü0 Y-3 — sessiz kayıttan önce onay (src/ext/pluginhost.js lispOpenGuard 'save')
app.save = async () => {
  if (!(await EXT.lispOpenAllowed({ kind: 'save', name: app.fileName || '', path: (desktop && saver.target().path) || null }))) { lispPrint('\n; ' + t('Çizim kaydedilmedi: betiğin ya da LISP\'in kaydetmesine izin verilmedi.')); return false; }
  return saver.save({ quiet: true });
};

// eklenti LISP fonksiyonları
for (const fn of EXT.lispInstallers) { try { fn(lisp, lispHost); } catch (err) { console.warn('LISP eklentisi', err); } }

// ---------- DCL diyalogları ----------
installDcl(lisp, {
  dclSource: async (n) => {
    const low = nameKey(n); // NFC + küçük harf (macOS NFD adları)
    for (const [k, v] of lispHost.vfs) if (nameKey(k) === low) return v;
    const lib = await getLispLib(true);
    return lib.find((f) => nameKey(f.name) === low)?.code ?? null;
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
          const b = h('button', { type: 'button', class: 'btn small' + (a.is_default ? ' primary' : '') }, lbl(n) || key || t('Düğme'));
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
    form.append(h('h2', {}, lbl(tree) || t('Diyalog')), body);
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
    dlg.onclose = () => { if (dlg.open) return; /* önceki pencerenin olayı (ui/dialogs.js) */ closed = true; c.ui = null; dlg.oncancel = null; resolve(); };
    dlg.oncancel = (e) => { e.preventDefault(); run('cancel', '', 1); };
    form.addEventListener('submit', (e) => { e.preventDefault(); });
    form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName !== 'INPUT') { const d = [...els.values()].find((x) => x.kind === 'button' && x.el.classList.contains('primary')); if (d) { e.preventDefault(); d.el.click(); } } });
    dlg.showModal();
    form.querySelector('input,select,button')?.focus();
  }),
});

/** peek: depo henüz açılmadıysa beklemez (kitaplık boş görünür); üzerine yazacak çağıran bekler */
async function getLispLib(peek = false) { if (peek && storageState() === 'wait') return []; try { return (await IDB.get('lisp-lib')) || []; } catch { return []; } }
async function setLispLib(lib) { try { await IDB.put('lisp-lib', lib); } catch { /* yok say */ } }
const loadLispFile = (name, code, store = false) => holdTabs(evalLispFile(name, code, store));
async function evalLispFile(name, code, store) {
  lisp.steps = 0;
  try {
    const r = await oneUndo(name, () => lisp.evalString(code));
    lispPrint('\n' + t('{name} yüklendi.', { name }));
    const keep = async () => setLispLib(libUpsert(await getLispLib(), name, code));
    if (store && storageState() === 'wait') keep(); else if (store) await keep(); // Ü0 Y-3: yeni kayıt otomatik yüklemeye eklenmez (autoload:false)
    toast(t('{name} yüklendi', { name }));
  } catch (err) { if (err.lispExit) return; lispPrint('\n; ' + t('{name}: hata: {msg}', { name, msg: err.message })); toast(`${name}: ${err.message}`, true); }
  if (!$('#tab-lisp').classList.contains('hidden')) renderLisp();
}
const runScript = (name, text) => holdTabs(playScript(name, text));
async function playScript(name, text) {
  ensureDrawing();
  lispPrint('\n' + t('Betik: {name}', { name }));
  lisp.steps = 0;
  await scriptRun(name, () => cmdEngine.runScript(parseScript(text), name));
}
async function scriptRun(name, fn) {
  try { await fn(); toast(t('{name} çalıştırıldı ({size} nesne)', { name, size: doc.items.size })); renderLayers(); renderer.zoomExtents(); }
  catch (err) { if (cmdEngine.suspended) lispPrint('\n' + t('Betik askıda; sürdürmek için RESUME yazın.')); if (err.lispCancel) { app.prompt(t('Komut:')); return; } lispPrint('\n; ' + t('betik hatası: {msg}', { msg: err.message })); toast(t('Betik hatası: {msg}', { msg: err.message }), true); }
}
async function renderLisp() {
  const box = $('#tab-lisp');
  const lib = await getLispLib();
  const cmds = [...lisp.globals.keys()].map((s) => s.name).filter((n) => n.startsWith('C:')).sort();
  const input = h('textarea', { rows: 4, placeholder: t('(command "LINE" \'(0 0) \'(100 0) "")\nCtrl+Enter: çalıştır'), spellcheck: false, style: 'font-family:var(--font-mono);font-size:12px' });
  const run = async () => {
    const src = input.value.trim(); if (!src) return;
    lispPrint('\n_$ ' + src.split('\n').join('\n   '));
    lisp.steps = 0;
    try { const r = await oneUndo('LISP', () => lisp.evalString(src)); if (r !== '') lispPrint('\n' + lispShow(r)); } catch (err) { lispPrint(err.lispCancel ? '\n*' + t('İptal') + '*' : '\n; ' + t('hata: {msg}', { msg: err.message })); }
    renderLisp();
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && isMod(e)) { e.preventDefault(); run(); } });
  const out = h('pre', { id: 'lispOut', class: 'result', style: 'max-height:220px;overflow:auto;white-space:pre-wrap;margin:6px 0' }, lispLog.join(''));
  const libList = h('div', {}, ...(lib.length ? lib.map((f, i) => h('div', { class: 'layer', style: 'grid-template-columns:22px 1fr auto auto' },
    h('input', { type: 'checkbox', checked: f.autoload, title: t('Açılışta otomatik yükle'), onchange: async (e) => { lib[i].autoload = e.target.checked; await setLispLib(lib); } }),
    h('span', { class: 'name', title: f.name }, f.name),
    h('button', { class: 'btn small', title: t('Yeniden yükle'), onclick: () => loadLispFile(f.name, f.code) }, '↻'),
    h('button', { class: 'btn small danger', title: t('Kütüphaneden kaldır'), onclick: async () => { lib.splice(i, 1); await setLispLib(lib); renderLisp(); } }, '×'))) : [h('div', { class: 'muted' }, t('Kütüphane boş.'))]));
  box.replaceChildren(
    h('div', { class: 'row', style: 'flex-wrap:wrap' },
      h('button', { class: 'btn small', onclick: () => importDialog('.lsp', [{ name: 'AutoLISP', extensions: ['lsp'] }]) }, t('LISP yükle…')),
      h('button', { class: 'btn small', onclick: () => importDialog('.scr', [{ name: t('Betik'), extensions: ['scr'] }]) }, t('Betik çalıştır…')),
      h('button', { class: 'btn small', onclick: () => loadLispFile(SAMPLE_LISP_NAME, SAMPLE_LISP, true) }, t('Örnek elektrik LISP'))),
    h('div', { class: 'section-title' }, t('Tanımlı komutlar')),
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' }, ...(cmds.length ? cmds.map((c) => h('button', { class: 'btn small', onclick: () => { runLispCmd(c.slice(2)); canvas.focus(); } }, c.slice(2))) : [h('span', { class: 'muted' }, t('Henüz yok — (defun c:AD () ...) ile tanımlayın'))])),
    h('div', { class: 'section-title' }, t('Konsol')), out, input,
    h('div', { class: 'row', style: 'margin-top:4px' }, h('button', { class: 'btn small primary', onclick: run }, t('Çalıştır (Ctrl+Enter)')), h('button', { class: 'btn small', onclick: () => { lispLog.length = 0; out.textContent = ''; } }, t('Temizle'))),
    h('div', { class: 'section-title' }, t('LISP kütüphanesi (bu cihazda)')), libList,
    h('div', { class: 'section-title' }, t('Sanal dosyalar (open / read-line / write-line)')),
    h('div', {}, ...([...lispHost.vfs.keys()].sort().map((k) => h('div', { class: 'layer', style: 'grid-template-columns:1fr auto auto auto' },
      h('span', { class: 'name', title: k }, k), h('span', { class: 'cnt' }, `${(lispHost.vfs.get(k).length / 1024).toFixed(1)} KB`),
      h('button', { class: 'btn small', title: t('İndir'), onclick: () => saveBlob(k, lispHost.vfs.get(k), 'text/plain', [{ name: t('Dosya'), extensions: [k.split('.').pop()] }]) }, '⭳'),
      h('button', { class: 'btn small danger', title: t('Sil'), onclick: () => { lispHost.vfs.delete(k); lispHost.onVfsChange(); renderLisp(); } }, '×'))))),
    h('button', { class: 'btn small', style: 'margin-top:4px', onclick: async () => { const n = await lispHost.pickFile(''); if (n) toast(t('{name} sanal klasöre eklendi', { name: n })); } }, t('Dosya ekle…')),
    h('p', { class: 'note' }, t('Desteklenenler: defun, setq, if/cond/while/repeat/foreach, lambda, mapcar, liste/dize/matematik fonksiyonları, command, entget/entmod/entmake/entdel, ssget ("X", "W", "C", filtre), getpoint/getreal/getint/getstring/getkword/entsel, getvar/setvar, tblsearch, wcmatch, vl-* yardımcıları. Dosya G/Ç yalnız bu sanal klasörde çalışır (yollar yok sayılır). DCL: dialog, row/column/boxed, edit_box, button, toggle, radio, popup_list, list_box, text, slider, ok_cancel; .dcl dosyalarını sanal klasöre ekleyin. vlax-curve-*, vlax-get/put-property ve vla-get/put-* yalnız VoltCAD çizim nesnelerinde çalışır; dış ActiveX/COM otomasyonu desteklenmez. LISP korumalı alanda çalışır; diske, ağa veya sisteme erişemez.')));
}
/** Sanal klasör okundu mu; okunamadıysa ya da okunana dek üzerine yazılmaz. Beklerken eklenen dosya eskisini korur */
async function loadVfs() { try { const v = await IDB.get('lisp-vfs'); if (Array.isArray(v)) for (const [k, t] of v) if (!lispHost.vfs.has(k)) lispHost.vfs.set(k, t); return true; } catch { return false; } }
async function autoloadLisp() {
  await (vfsLoaded = loadVfs());
  const lib = await getLispLib();
  for (const f of lib) if (f.autoload && await EXT.lispAutoloadAllowed(f.name, f.code)) await loadLispFile(f.name, f.code); // d2x/pluginhost: SECURELOAD güven sorusu
}

// ---------- Tercihler ----------
function savePrefs() {
  try {
    localStorage.setItem('voltcad.prefs', JSON.stringify({
      dark: renderer.themeDark, lwt: renderer.showLw, osnap: editor.osnap, ortho: editor.ortho, polar: !!editor.polar, polarInc: editor.polarInc || 90, otrack: !!editor.otrack, dyn: !!editor.dyn, dimStyle: app.dimStyle || null,
      // Ü1.8: izleme / yakalama / ızgara
      polarAdd: editor.polarAdd || [], polarMode: editor.polarMode | 0, polarDist: +editor.polarDist || 0,
      snapMode: !!editor.snapMode, snapType: editor.snapType === 1 ? 1 : 0, snapUnit: editor.snapUnit, grid: !!renderer.showGrid, gridUnit: renderer.gridUnit,
    }));
  } catch { /* yok say */ }
}
(function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem('voltcad.prefs') || '{}');
    if (p.dark === false) { renderer.darkBg = false; document.body.classList.add('light'); }
    if (p.osnap === false) editor.osnap = false;
    if (p.lwt) renderer.showLw = true; // Ü5.5: LWDISPLAY
    // Ü1.1 AutoCAD varsayılanları (kayıtlı tercih yoksa): POLAR ve OTRACK açık, ORTHO kapalı, POLARANG 90
    editor.ortho = !!p.ortho;
    editor.polar = (p.polar ?? true) && !editor.ortho; // ikisi birden kayıtlıysa (eski hata) Ortho önceliklidir
    editor.otrack = p.otrack ?? true;
    editor.polarInc = p.polarInc || 90;
    editor.dyn = p.dyn !== false;
    // Ü1.8: AutoCAD varsayılanları — SNAPMODE 0, SNAPTYPE 0, SNAPUNIT/GRIDUNIT 10,10, POLARMODE 0, POLARDIST 0
    const pt2 = (v, d, min0) => (Array.isArray(v) && v.length >= 2 && v.slice(0, 2).every((n) => Number.isFinite(n) && (min0 ? n >= 0 : n > 0)) ? [v[0], v[1]] : d);
    try { editor.polarAdd = parseAddAng(p.polarAdd || []); } catch { editor.polarAdd = []; }
    editor.polarMode = Number.isInteger(p.polarMode) ? p.polarMode & 15 : 0;
    editor.polarDist = Number.isFinite(p.polarDist) && p.polarDist >= 0 ? p.polarDist : 0;
    editor.snapMode = !!p.snapMode;
    editor.snapType = p.snapType === 1 ? 1 : 0;
    editor.snapUnit = pt2(p.snapUnit, [10, 10], false);
    renderer.gridUnit = pt2(p.gridUnit, [10, 10], true);
    renderer.gridSnapUnit = () => editor.snapUnit;
    if (p.grid) renderer.showGrid = true;
    if (p.dimStyle) app.dimStyle = p.dimStyle;
  } catch { /* yok say */ }
})();

// ---------- Başlat ----------
refreshToggles();
renderLayers(); renderProps(); renderFind(); updateStatus(); renderRecent();
app.prompt(t('Komut:'));
app.menus?.mount(); // Ü5.4: menü çubuğu ve şerit (src/ext/menus.js); dock ölçüleri bundan sonra alınır
app.dock?.mount({ render: renderTab }); // Ü5.1: paletler (src/ext/dock.js)
if (!EXT.viewerOpen && !qFile) setTimeout(checkRecovery, 600);
autoloadLisp();
// macOS: "Ctrl+S" gibi kısayol etiketleri "⌘S" olarak gösterilir (eklentilerin sonradan eklediği öğeler dahil; diğer platformlarda no-op)
setTimeout(() => installShortcutLabels(document.body), 0);
// WASM'ı arka planda önceden yükle (ilk dosya açılışını hızlandırır)
if (!import.meta.env.VOLTCAD_VIEWER) setTimeout(() => { try { getWorker().postMessage({ id: 0 }); } catch { /* yok say */ } }, 1500);
window.voltcad = { app, get doc() { return doc; }, renderer, editor, openBuffer };
