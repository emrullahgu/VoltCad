// Geri alma denetimi düzeneği: hazır çizimde bir komutu sahte arayüzle (istem + pencere) rastgele ama tekrarlanabilir girdilerle
// sürer, çizimin ve projenin tam görüntüsünü önce / geri alınca / yineleyince karşılaştırır. Test dosyası değildir.
import fs from 'node:fs';
import { installDom, h, El } from './_dom.js';
import { cizim } from './_senaryo.js';
import { setHost, registry } from '../src/ext-api.js';
import { SYSVARS } from '../src/sysvars.js';
import { COMMANDS, resolveCommand } from '../src/editor.js';
import { settleSide, UNTRACKED_DATA, UNTRACKED_VARS } from '../src/sidestate.js';
import { projectSig } from '../src/tabs/projects.js';
import { newPanel } from '../src/panel.js';
import { ensureSymbolBlock, ensureDynamicSymbol } from '../src/symbols.js';

export const settle = async (n = 4) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const INDEX = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const B = { layer: 'DUVAR', colorIndex: 256 };
const P = (x, y) => ({ x, y, z: 0 });

/** Komut tablosu: iç ad → yazılan ilk ad (takma adlar aynı işi yapar) */
export function commandTable() {
  const m = new Map();
  for (const [k, v] of [...Object.entries(COMMANDS), ...Object.entries(registry.commands)]) if (!m.has(v)) m.set(v, k);
  for (const k of [...Object.keys(registry.tools), ...Object.keys(registry.actions)]) if (!m.has(k) && resolveCommand(k) === k) m.set(k, k);
  return m;
}

const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
/** Dosyaya giden her şey (nesneler sırasıyla, katman, blok, stil, grup, pafta, eklenti verisi), çizim değişkenleri ve pano projesi */
export function snapshot(W) {
  const n = JSON.parse(JSON.stringify(W.doc.toNative({})));
  n.project = JSON.parse(projectSig(W.project)); // pencerelerin açılırken eklediği boş ayarlar değişiklik değildir
  for (const k of ['time', ...UNTRACKED_DATA]) delete n.docExt[k]; // gerekçeleri src/sidestate.js
  for (const e of n.entities) delete e._fid; // alan başvurusunun iç kimliği (fields.js): hedef seçilince damgalanır
  n.vars = Object.fromEntries(Object.values(SYSVARS.entries).filter((e) => e.scope === 'drawing' && !UNTRACKED_VARS.has(e.name)).map((e) => [e.name, SYSVARS.get(e.name, { editor: W.ed, app: W.app, doc: W.doc })]));
  for (const L of n.layouts || []) delete L.annoAllVis; // ANNOALLVISIBLE: durum çubuğundaki görünüm anahtarı
  if (n.docExt.annoscale) for (const [k, v] of Object.entries({ allVis: 1, auto: 1, cur: '1:100', dimTxt: 2.5, newAnno: 0, textH: 2.5 })) if (n.docExt.annoscale[k] === v) delete n.docExt.annoscale[k];
  if (n.docExt.annoscale && !Object.keys(n.docExt.annoscale).length) delete n.docExt.annoscale;
  for (const L of n.layers) for (const k of ['lt', 'lw', 'transparency', 'uid']) if (k === 'uid' || !L[k]) delete L[k]; // yazılmamış alan = varsayılan; kimlik kaydederken damgalanır
  for (const k of ['layers', 'blocks', 'textStyles', 'ltypes']) n[k] = Object.fromEntries(n[k].map((x) => [x.name ?? x.key, x]));
  n.vars.TEXTSIZE = W.app.textHeight || 0; // yazılmamışsa yakınlaştırmaya göre değişir
  return sorted(n);
}
/** İki görüntünün ayrıldığı yollar */
export function diff(a, b, path = '', out = []) {
  if (out.length > 12 || a === b) return out;
  if (a && b && typeof a === 'object' && typeof b === 'object') { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], path ? `${path}.${k}` : k, out); return out; }
  out.push(`${path}: ${JSON.stringify(a)?.slice(0, 80)} → ${JSON.stringify(b)?.slice(0, 80)}`);
  return out;
}

// Önceki denemenin gecikmeli kaydı ve yoklaması yeni çizime karışmaz, testi de açık tutmaz
const timers = new Set();
for (const k of ['setTimeout', 'setInterval']) { const real = globalThis[k]; globalThis[k] = (...a) => { const x = real(...a); timers.add(x); return x; }; }

export function world() {
  release();
  installDom();
  document.createElementNS = (_, tag) => new El(tag);
  El.prototype.showModal = El.prototype.close = El.prototype.show = () => {};
  Object.assign(El.prototype, { selectionStart: 0, selectionEnd: 0, setSelectionRange() {} });
  El.prototype.toDataURL = () => 'data:,';
  El.prototype.getContext = () => new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === 'measureText' ? () => ({ width: 10 }) : () => {}), set: (o, k, v) => { o[k] = v; return true; } });
  for (const [k, get] of [['options', function () { return this.querySelectorAll('option'); }], ['selectedIndex', function () { return Math.max(0, this.options.findIndex((o) => o.selected)); }]]) Object.defineProperty(El.prototype, k, { configurable: true, get });
  Object.defineProperty(El.prototype, 'selectedOptions', { configurable: true, get() { return this.options.filter((o) => o.selected); } });
  document.importNode = (x) => x;
  document.createTextNode = (x) => { const e = new El('span'); e.textContent = x; return e; };
  globalThis.DOMParser = class { parseFromString() { return { documentElement: new El('svg') }; } };
  for (const m of INDEX.matchAll(/<(\w+)[^>]*?\sid="([^"]+)"/g)) if (!m[2].startsWith('st') && m[2] !== 'empty') document.body.append(h(m[1], { id: m[2] })); // sabit pencereler ve paneller; durum çubuğu (st…) ve "çizim yok" ekranı kurulmaz
  globalThis.fetch = async () => { throw new Error('ağ yok'); };
  const W = cizim(), { doc, ed, app } = W;
  const pn = (name, parent, x) => ({ ...newPanel(), name, parent, circuits: [{ no: '1', desc: 'Aydınlatma', P: 1.2 }, { no: '2', desc: 'Priz', P: 2 }], ...x });
  W.project = { cur: 0, source: null, list: [pn('ADP', ''), pn('DP', 'ADP')] };
  W.dlg = null; W.saves = 0;
  const host = {
    app, editor: ed, renderer: app.renderer, get doc() { return ed.doc; }, modelDoc: doc, h, $: (s) => document.querySelector(s), fmt: (x) => String(x),
    toast: (m, e) => W.msgs.push([m, !!e]), unitMm: () => 1, project: () => W.project, saveProject: () => { W.saves++; W.onSave?.(); }, setProject: (p) => { W.project = p; },
    saveBlob: async () => {}, confirm: async () => true, renderLayers() {}, updateTitle() {}, onActiveDoc: () => () => {},
    openDlg: (fn) => new Promise((res) => { const f = new El('form'); document.body.append(f); const end = (v) => { if (W.dlg === f) W.dlg = null; f.remove(); res(v); setImmediate(() => settleSide(ed.doc)); }; let val = null; W.dlg = f; fn(f, (v) => { val = v; end(v); }, () => end(val)); }),
  };
  setHost(host); W.host = host;
  app.parseCad = async () => { throw new Error('dosya yok'); };
  Object.assign(app.renderer, { zoomAt() {}, drawTo() {} });
  if (registry.reviewActive?.()) ed.input('INCELE'); // önceki deneme inceleme modunu açık bıraktıysa çizim salt okunurdur
  ensureSymbolBlock(doc, 'VC_ARMATUR_PANEL'); ensureSymbolBlock(doc, 'VC_PRIZ'); ensureDynamicSymbol(doc, 'VC_DIN_PRIZ');
  doc.addLayer('DUVAR', '#ff0000'); doc.addLayer('E-AYDINLATMA', '#ffff00'); doc.addLayer('BOS', '#00ff00');
  const ins = (name, x, y, no) => ({ type: 'INSERT', layer: 'E-AYDINLATMA', colorIndex: 256, name, insertionPoint: P(x, y), xScale: 20, yScale: 20, zScale: 20, rotation: 0, attribs: [{ tag: 'PANO', text: 'DP' }, { tag: 'DEVRE', text: no }, { tag: 'GUC', text: '100' }] });
  doc.blocks.set('KAPI', { name: 'KAPI', basePoint: P(0, 0), entities: [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(0, 0), endPoint: P(30, 0) }, { type: 'ARC', layer: '0', colorIndex: 256, center: P(0, 0), radius: 30, startAngle: 0, endAngle: Math.PI / 2 }] });
  doc.blocks.set('KULLANILMAYAN', { name: 'KULLANILMAYAN', basePoint: P(0, 0), entities: [{ type: 'CIRCLE', layer: '0', colorIndex: 256, center: P(0, 0), radius: 3 }] });
  W.ids = doc.addEntities('hazır', [
    { type: 'LINE', ...B, startPoint: P(0, 0), endPoint: P(100, 0) }, { type: 'LINE', ...B, startPoint: P(50, -40), endPoint: P(50, 60) },
    { type: 'LINE', ...B, startPoint: P(100, 0), endPoint: P(180, 0) }, { type: 'LINE', ...B, startPoint: P(10, 0), endPoint: P(80, 0) },
    { type: 'CIRCLE', ...B, center: P(150, 60), radius: 25 }, { type: 'ARC', ...B, center: P(-100, 50), radius: 30, startAngle: 0, endAngle: 2 },
    { type: 'LWPOLYLINE', ...B, flag: 1, vertices: [{ x: -300, y: -200 }, { x: -100, y: -200 }, { x: -100, y: -60 }, { x: -300, y: -60 }] },
    { type: 'LWPOLYLINE', ...B, flag: 0, vertices: [{ x: 100, y: 100 }, { x: 200, y: 120 }, { x: 260, y: 200 }] },
    { type: 'TEXT', ...B, text: 'SALON', startPoint: P(-250, -120), textHeight: 10, rotation: 0, xScale: 1, halign: 0, valign: 0, styleName: 'STANDARD' },
    { type: 'MTEXT', ...B, text: 'Birinci\\Pİkinci', insertionPoint: P(200, -100), height: 8, width: 80, attachmentPoint: 1, rotation: 0, styleName: 'STANDARD' },
    { type: 'ELLIPSE', ...B, center: P(-200, 150), majorAxisEndPoint: P(40, 0), axisRatio: 0.5, startAngle: 0, endAngle: Math.PI * 2 },
    { type: 'POINT', ...B, position: P(20, 150) },
    ins('VC_ARMATUR_PANEL', -250, -150, '1'), ins('VC_ARMATUR_PANEL', -150, -100, '1'), ins('VC_PRIZ', -280, -80, '2'),
    { type: 'INSERT', ...B, name: 'KAPI', insertionPoint: P(250, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
  ]);
  return W;
}

/** Hazır çizimin geri kalanı komutlarla kurulur: ölçü, tarama, grup, pafta */
export async function prepared({ paper = false } = {}) {
  const W = world(), { doc, ed } = W;
  W.go('DIMLINEAR', '0,0', '100,0', '50,-30'); ed.cancel(true);
  const L = { name: 'A3', tab: 1, min: P(0, 0), max: P(420, 297), entities: [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(10, 10), endPoint: P(400, 10) }], viewports: [{ type: 'VIEWPORT', layer: '0', viewportId: 2, viewportCenter: P(200, 150), width: 300, height: 200, viewCenter: P(0, 0), viewHeight: 800, status: 1 }] };
  doc.layouts.push(L);
  ed.sel.clear(); await settle();
  for (const d of [doc, doc.paperDoc(L)]) { d.undoStack.length = 0; d.redoStack.length = 0; }
  if (paper) W.app.setLayout(0);
  snapshot(W); // eksik kalıcı kimlikler burada damgalanır
  return W;
}

export const rng = (seed) => { let s = (seed * 7919 + 13) % 2147483647; return (n) => { s = (s * 48271) % 2147483647; return s % n; }; };
const CANCEL = /^(vazge|iptal|kapat|✕|×|yardım|\?)/i;

/** Bir pencerede: birkaç alanı değiştir, sonra bir düğmeye bas */
async function driveDialog(W, rnd, log) {
  const f = W.dlg, vis = (e) => !e.disabled;
  for (const el of f.querySelectorAll('select')) if (vis(el) && rnd(3) === 0) { const o = el.options; if (o.length > 1) { const x = o[rnd(o.length)]; o.forEach((q) => { q.selected = q === x; }); el.value = x.value; log.push(`seç ${x.textContent}`); el.fire('input'); el.fire('change'); } }
  if (W.dlg !== f) return;
  for (const el of f.querySelectorAll('input')) {
    if (!vis(el) || rnd(3)) continue;
    const ty = el.getAttribute('type');
    if (ty === 'checkbox') { el.checked = !el.checked; log.push('kutu'); } else if (ty === 'radio' || ty === 'file') continue;
    else { el.value = ty === 'color' ? '#123456' : ty === 'number' || /^-?\d+([.,]\d+)?$/.test(el.value) ? String(1 + rnd(9)) : 'AD' + rnd(9); log.push(`yaz ${el.value}`); }
    el.fire('input'); el.fire('change');
    if (W.dlg !== f) return;
  }
  const bs = f.querySelectorAll('button').filter((b) => vis(b) && !CANCEL.test(b.textContent.trim()));
  const prim = bs.find((b) => b.classList.contains('primary'));
  const b = prim && rnd(2) ? prim : bs[rnd(bs.length || 1)];
  if (!b) { f.remove(); W.dlg = null; return; }
  log.push(`düğme ${b.textContent.trim() || b.title}`);
  b.click();
  if (b === prim && W.dlg === f && b.getAttribute('type') !== 'button') { const e = f.fire('submit'); if (!e.defaultPrevented) { f.remove(); W.dlg = null; } }
}

/** Komutu sürer; girdiler tohuma bağlıdır. Dönen dizi yapılanların kaydıdır */
export async function drive(W, cmd, seed, max = 14) {
  const rnd = rng(seed), { ed } = W, log = [];
  const cur = ed.doc.order;
  if (seed % 2) { ed.sel.clear(); for (const id of cur) if (rnd(4) === 0) ed.sel.add(id); }
  log.push(`seçim ${ed.sel.size}`);
  const PT = [[25, 0], [50, 30], [100, 0], [175, 60], [-200, -200], [250, 0], [-250, -150], [5, 5], [-200, -130], [300, 100]];
  ed.input(cmd); await settle();
  for (let i = 0; i < max; i++) {
    if (W.dlg) { await driveDialog(W, rnd, log); await settle(); continue; }
    const spec = ed.promptOptions?.(), sel = ed.ss || ed.tool;
    if (!sel) break;
    const k = rnd(10); let s;
    if (ed.ss && !ed.sel.size && k < 7) s = 'ALL';
    else if (ed.ss && k < 8) s = '';
    else if (spec?.length && k < 4) { s = spec[rnd(spec.length)].submit; if (/^_?u(ndo)?$/i.test(s)) s = ''; }
    else if (k < 7) s = PT[rnd(PT.length)];
    else if (k === 7) s = String(1 + rnd(20));
    else if (k === 8) s = 'AD' + rnd(5);
    else s = '';
    log.push(s);
    if (typeof s === 'string') ed.input(s); else if (ed.tool && !ed.tool.onPoint) ed.input(`${s}`); else W.click(s);
    await settle();
  }
  if (W.dlg) { W.dlg.remove(); W.dlg = null; }
  settleSide(ed.doc);
  ed.cancel(true); await settle();
  return log;
}

/** Komutu dener. @returns {{changed, steps, silent, undo: string[], redo: string[], log}} */
export async function tryUndo(cmd, seed, opt = {}) {
  const W = await prepared(opt), { doc, app } = W;
  const stacks = () => [doc, ...doc.layouts.map((l) => l._doc).filter(Boolean)];
  const S0 = snapshot(W);
  W.msgs.length = 0;
  const log = await drive(W, cmd, seed, opt.max);
  const S1 = snapshot(W), act = app.inLayout ? W.ed.doc : doc;
  const order = [act, ...stacks().filter((d) => d !== act)].map((d) => [d, d.undoStack.length]), steps = order.reduce((n, [, k]) => n + k, 0); // paftaların yığını ayrıdır
  const r = { cmd, seed, changed: diff(S0, S1), steps, labels: stacks().flatMap((d) => d.undoStack.map((o) => o.label)), undo: [], redo: [], log, msgs: W.msgs.map((m) => m[0]), said: false };
  for (const [d, n] of order) for (let i = 0; i < n; i++) d.undo();
  const S2 = snapshot(W); r.undo = diff(S0, S2);
  for (const [d, n] of [...order].reverse()) for (let i = 0; i < n; i++) d.redo();
  r.redo = diff(S1, snapshot(W));
  return r;
}
/** Son denemeden kalan zamanlayıcıları bırakır (süreç kapanabilsin) */
export const release = () => { for (const x of timers) clearTimeout(x); timers.clear(); };
