import { CadDocument } from './document.js';
import { Renderer } from './renderer.js';
import { Editor, fmt } from './editor.js';
import { writeDxf } from './dxfwriter.js';
import { exportSvg, renderImage, printCanvas } from './exporters.js';
import { ACI } from './colors.js';
import { cleanMText, bulgePts } from './geometry.js';
import { DOWNLOAD_URL } from './config.js';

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
  panel: I('<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M15 4v16"/>'),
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
  onSelection: () => { updateStatus(); renderProps(); },
  onCursor: (c, snap) => {
    $('#stCoords').textContent = `X ${fmt(c[0], 3)}  Y ${fmt(c[1], 3)}`;
    $('#stSnap').textContent = snap ? { end: 'Uç nokta', mid: 'Orta nokta', center: 'Merkez', ins: 'Ekleme noktası', node: 'Nokta' }[snap.k] || '' : '';
  },
  onTool: (name) => {
    document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('active', (b.dataset.cmd === (name || 'select'))));
    $('#canvasWrap').classList.toggle('drawing', !!name && name !== 'pan');
    $('#canvasWrap').classList.toggle('panning', name === 'pan');
  },
  onLayers: () => renderLayers(),
  askText,
  editEntity,
};
const editor = new Editor(app);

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
$('#fileGroup').append(btnOpen, btnSave, menu(btnExport, [
  { label: 'DXF olarak kaydet…', kbd: 'Ctrl+Shift+S', run: () => saveDxf(true) },
  { label: 'SVG (vektörel)', run: exportSvgFile },
  { label: 'PNG — tüm çizim', run: () => exportPng(false) },
  { label: 'PNG — mevcut görünüm', run: () => exportPng(true) },
  { label: 'Yazdır / PDF (A3)', kbd: 'Ctrl+P', run: printDrawing },
  { label: 'Çizim bilgileri', run: showInfo },
]));
const btnUndo = tbtn('undo', '', 'Geri al (Ctrl+Z)', () => editor.run('undo'));
const btnRedo = tbtn('redo', '', 'Yinele (Ctrl+Y)', () => editor.run('redo'));
$('#editGroup').append(btnUndo, btnRedo);

const toggles = {
  grid: { label: 'IZGARA', title: 'Izgara (F7)', get: () => renderer.showGrid, set: (v) => { renderer.showGrid = v; editor.gridSnap = v; renderer.request(); } },
  osnap: { label: 'OSNAP', title: 'Nesne yakalama (F3)', get: () => editor.osnap, set: (v) => { editor.osnap = v; } },
  ortho: { label: 'ORTHO', title: 'Dik mod (F8)', get: () => editor.ortho, set: (v) => { editor.ortho = v; } },
  bg: { label: 'AÇIK ZEMİN', title: 'Beyaz arka plan', get: () => !renderer.darkBg, set: (v) => { renderer.darkBg = !v; document.body.classList.toggle('light', v); renderer.request(); savePrefs(); } },
};
for (const [k, t] of Object.entries(toggles)) {
  const b = h('button', { class: 'tbtn toggle', title: t.title, 'data-toggle': k, onclick: () => { t.set(!t.get()); refreshToggles(); savePrefs(); } }, t.label);
  $('#toggleGroup').append(b);
}
function refreshToggles() { document.querySelectorAll('[data-toggle]').forEach((b) => b.classList.toggle('on', toggles[b.dataset.toggle].get())); }
const panelBtn = h('button', { class: 'tbtn', title: 'Paneli aç/kapat', html: ICON.panel, onclick: () => $('#panel').classList.toggle('open') });
$('#toggleGroup').append(panelBtn);

// İndirme düğmesi: masaüstü uygulamasında gizlenir
if (desktop) $('#downloadBtn').remove();
else $('#downloadBtn').href = DOWNLOAD_URL;

// ---------- Sol araç çubuğu ----------
const TOOLBAR = [
  ['select', 'select', 'Seç (Esc)'], ['pan', 'pan', 'Kaydır — orta tuş veya Boşluk+sürükle'], ['zoomext', 'extents', 'Tümünü göster (Z / orta tuş çift tık)'], '-',
  ['line', 'line', 'Çizgi (L)'], ['pline', 'pline', 'Polyline (PL)'], ['rect', 'rect', 'Dikdörtgen (REC)'], ['circle', 'circle', 'Daire (C)'], ['text', 'text', 'Yazı (T)'], '-',
  ['cloud', 'cloud', 'Revizyon bulutu (RC)', 'markup'], ['note', 'note', 'Revizyon notu / ok (N)', 'markup'], '-',
  ['move', 'move', 'Taşı (M)'], ['copy', 'copy', 'Kopyala (CO)'], ['rotate', 'rotate', 'Döndür (RO)'], ['erase', 'erase', 'Sil (Del)'], '-',
  ['dist', 'dist', 'Mesafe ölç (DI)'], ['area', 'area', 'Alan / çevre (AA)'],
];
for (const t of TOOLBAR) {
  if (t === '-') { $('#toolbar').append(h('div', { class: 'sep' })); continue; }
  const [cmd, icon, title, cls] = t;
  $('#toolbar').append(h('button', {
    class: 'tool ' + (cls || '') + (cmd === 'select' ? ' active' : ''), title, 'aria-label': title, 'data-cmd': cmd, html: ICON[icon],
    onclick: () => { if (cmd === 'select') editor.cancel(true), app.onTool(null), app.prompt('Komut:'); else editor.run(cmd); canvas.focus(); },
  }));
}

// ---------- Komut satırı ----------
$('#cmdForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('#cmdInput').value;
  $('#cmdInput').value = '';
  editor.input(v);
});
$('#cmdInput').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { $('#cmdInput').value = ''; editor.cancel(); $('#cmdInput').blur(); }
  if (e.key === ' ' && !$('#cmdInput').value.trim()) { e.preventDefault(); editor.enter(); }
});

// ---------- Klavye ----------
const typing = () => { const a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable); };
let spaceUsedForPan = false;
window.addEventListener('keydown', (e) => {
  if ($('#dlg').open) return;
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); openDialog(); return; }
  if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); saveDxf(e.shiftKey); return; }
  if (ctrl && e.key.toLowerCase() === 'p') { e.preventDefault(); printDrawing(); return; }
  if (typing()) return;
  if (ctrl && e.key.toLowerCase() === 'z') { e.preventDefault(); editor.run(e.shiftKey ? 'redo' : 'undo'); return; }
  if (ctrl && e.key.toLowerCase() === 'y') { e.preventDefault(); editor.run('redo'); return; }
  if (ctrl && e.key.toLowerCase() === 'a') { e.preventDefault(); editor.selectAll(); return; }
  if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); showTab('find'); $('#findInput')?.focus(); return; }
  if (e.key === 'Escape') { editor.cancel(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { if (editor.sel.size) editor.run('erase'); e.preventDefault(); return; }
  if (e.key === 'Enter') { editor.enter(); return; }
  if (e.key === 'F3') { e.preventDefault(); toggles.osnap.set(!toggles.osnap.get()); refreshToggles(); toast('OSNAP ' + (editor.osnap ? 'açık' : 'kapalı')); return; }
  if (e.key === 'F7') { e.preventDefault(); toggles.grid.set(!toggles.grid.get()); refreshToggles(); return; }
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

async function openFile(file) { await openBuffer(file.name, await file.arrayBuffer()); }

async function openDialog() {
  if (desktop) {
    const f = await desktop.openFile();
    if (f) await openBuffer(f.name, f.data, f.path);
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
wrap.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) openFile(f); });

// ?file=https://... ile uzak dosya açma (CORS izin veriyorsa)
const qFile = new URLSearchParams(location.search).get('file');
if (qFile && /^https:\/\//i.test(qFile)) {
  busy(true, 'Dosya indiriliyor…');
  fetch(qFile).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
    .then((buf) => openBuffer(decodeURIComponent(qFile.split('/').pop().split('?')[0]), buf))
    .catch((err) => { busy(false); toast('Uzak dosya açılamadı: ' + err.message, true); });
}

// Masaüstü: dosya ilişkilendirme / komut satırından açma
desktop?.onOpenFile?.((f) => openBuffer(f.name, f.data, f.path));

// ---------- Kaydetme / dışa aktarma ----------
function baseName() { return (app.fileName || 'cizim').replace(/\.(dwg|dxf)$/i, ''); }
function download(name, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function saveDxf(saveAs) {
  if (!doc.items.size && !doc.dirty) { toast('Kaydedilecek çizim yok', true); return; }
  const txt = writeDxf(doc);
  const def = /_rev$/i.test(baseName()) ? baseName() + '.dxf' : baseName() + '_rev.dxf';
  if (desktop) {
    const p = await desktop.saveFile({ defaultName: def, path: saveAs ? null : app.savePath, data: txt, filters: [{ name: 'DXF (AutoCAD R12)', extensions: ['dxf'] }] });
    if (!p) return;
    app.savePath = p;
    toast('Kaydedildi: ' + p);
  } else {
    download(def, txt, 'application/dxf');
    toast('DXF indirildi: ' + def);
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
  const t = `${app.fileName ? app.fileName + (doc.dirty ? ' •' : '') + ' — ' : ''}VoltCAD Viewer`;
  document.title = t;
  desktop?.setState?.({ title: t, dirty: doc.dirty });
  updateStatus();
}
doc.on((kind) => {
  if (kind === 'change') {
    for (const id of [...editor.sel]) if (!doc.items.has(id)) editor.sel.delete(id);
    renderer.request(); updateTitle(); renderLayerCounts(); renderProps();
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
    ['L, PL, REC, C, T', 'Çizgi, polyline, dikdörtgen, daire, yazı'], ['RC, N', 'Revizyon bulutu, revizyon notu (REVİZYON katmanına)'],
    ['M, CO, RO, E / Del', 'Taşı, kopyala, döndür, sil'], ['DI, AA', 'Mesafe, alan/çevre (seçili kapalı nesne varsa doğrudan)'],
    ['@dx,dy · @L<açı · x,y · sayı', 'Koordinat girişi (sayı: imleç yönünde mesafe)'], ['Enter / Boşluk / sağ tık', 'Komutu bitir veya son komutu tekrarla'],
    ['F3 · F7 · F8', 'Nesne yakalama · ızgara · ORTHO'], ['Ctrl+Z / Ctrl+Y', 'Geri al / yinele'], ['Ctrl+S · Ctrl+P · Ctrl+F', 'DXF kaydet · yazdır/PDF · yazı bul'],
  ];
  const tb = h('table'); for (const [a, b] of rows) tb.append(h('tr', {}, h('td', {}, a), h('td', {}, b)));
  f.append(h('h2', {}, 'Kısayollar'), tb,
    h('p', { class: 'muted' }, 'DWG dosyaları LibreDWG (GPLv3) ile okunur. Kayıt AutoCAD R12 DXF biçimindedir; tüm CAD yazılımları açar. Ölçü, tarama, MTEXT gibi karmaşık nesneler kayıtta çizgi/yazıya dönüştürülür.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: close }, 'Kapat')));
});

// ---------- Sağ panel ----------
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
function showTab(name) {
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
        h('span', { class: 'name', title: 'Geçerli katman yap (yeni çizimler bu katmana)', onclick: () => { editor.currentLayer = name; renderList(); toast('Geçerli katman: ' + name); } }, name),
        h('span', { class: 'cnt' }, counts.get(name) || '')));
    }
  }
  renderList();
  box.replaceChildren(h('div', { class: 'layer-tools' }, filter, newBtn), h('div', { class: 'layer-tools' }, allOn, isolate), list,
    h('p', { class: 'muted', style: 'font-size:11px' }, 'Ada tıklayınca geçerli katman olur. Göz: aç/kapa, kilit: seçilemez.'));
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
  const extra = h('div');
  if (ents.length === 1) {
    const e = ents[0];
    const g2 = h('div', { class: 'prop-grid' });
    const a2 = (l, el) => g2.append(h('label', {}, l), el);
    const set = (label, fn) => doc.modifyIds(label, ids, fn);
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
        a2('Konum', ro(`${fmt(e.startPoint.x)}, ${fmt(e.startPoint.y)}`));
        break;
      }
      case 'MTEXT': {
        const ta = h('textarea', { rows: 4, onchange: (ev) => set('Yazı', (x) => { x.text = ev.target.value.replace(/\n/g, '\\P'); }) });
        ta.value = /\\[^P]|[{}]/.test(e.text.replace(/\\P/g, '')) ? e.text.replace(/\\P/g, '\n') : cleanMText(e.text);
        a2('Metin', ta);
        a2('Yükseklik', numIn(e.textHeight, (v) => v > 0 && set('Yükseklik', (x) => { x.textHeight = v; })));
        a2('Genişlik', numIn(e.rectWidth || 0, (v) => set('Genişlik', (x) => { x.rectWidth = v; })));
        break;
      }
      case 'INSERT': {
        a2('Blok', ro(e.name));
        a2('Konum', ro(`${fmt(e.insertionPoint.x)}, ${fmt(e.insertionPoint.y)}`));
        a2('Açı (°)', numIn((e.rotation || 0) * R2D, (v) => set('Blok açısı', (x) => { x.rotation = v / R2D; })));
        a2('Ölçek X/Y', ro(`${fmt(e.xScale ?? 1, 4)} / ${fmt(e.yScale ?? 1, 4)}`));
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
      h('button', { class: 'btn small danger', onclick: () => editor.run('erase') }, 'Sil')));
}
function selBox() {
  let b = null;
  for (const id of editor.sel) { const x = doc.items.get(id)?.bbox; if (!x) continue; b = b ? [Math.min(b[0], x[0]), Math.min(b[1], x[1]), Math.max(b[2], x[2]), Math.max(b[3], x[3])] : [...x]; }
  return b;
}

async function editEntity(id) {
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

// ---------- Tercihler ----------
function savePrefs() {
  try { localStorage.setItem('voltcad.prefs', JSON.stringify({ dark: renderer.darkBg, osnap: editor.osnap, ortho: editor.ortho })); } catch { /* yok say */ }
}
(function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem('voltcad.prefs') || '{}');
    if (p.dark === false) { renderer.darkBg = false; document.body.classList.add('light'); }
    if (p.osnap === false) editor.osnap = false;
    if (p.ortho) editor.ortho = true;
  } catch { /* yok say */ }
})();

// ---------- Başlat ----------
refreshToggles();
renderLayers(); renderProps(); renderFind(); updateStatus();
app.prompt('Komut:');
// WASM'ı arka planda önceden yükle (ilk dosya açılışını hızlandırır)
setTimeout(() => { try { getWorker().postMessage({ id: 0 }); } catch { /* yok say */ } }, 1500);
window.voltcad = { app, doc, renderer, editor, openBuffer };
