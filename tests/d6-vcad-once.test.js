// Pano / hesap verisi olan yeni çizim: Ctrl+S, SAVEALL ve kapanış sorusu önce .vcad önerir; kayıt penceresinde seçilen uzantının içeriği yazılır.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { CadDocument } from '../src/document.js';
import { createSaver } from '../src/savedrawing.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { formatOf } from '../src/savefmt.js';
import { writeDxf } from '../src/dxfwriter.js';
import { encodeVcad } from '../src/vcadfile.js';
import { createFileService } from '../src/platform/files.js';
import { world, sleep } from './_sekme-world.js';
import { appIpc } from './_ipc-event.js';

const h = (tag, a = {}, ...k) => ({ tag, ...a, kids: k.flat().filter(Boolean), append(...x) { this.kids.push(...x.flat().filter(Boolean)); } });
const text = (e) => (typeof e === 'string' ? e : (e?.kids || []).map(text).join(' '));

function mk({ project = true, name = 'Yeni çizim.dxf', pick = (o) => 'C:/is/' + o.defaultName, sys = {}, answer = 0, platform = null, ctl = { project } } = {}) {
  const doc = new CadDocument(), A = { doc, saves: [], disk: {}, dialogs: [], toasts: [] };
  doc.addEntities('çizgi', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 9, y: 0, z: 0 } }]);
  A.app = { fileName: name, filePath: null, savePath: null, version: '' };
  const desktop = platform ? null : { async saveFile(o) { // electron/main.cjs sözleşmesi
    A.saves.push(o);
    const p = o.path || pick(o), ext = p.split('.').pop();
    if (!o.path && o.retype && ext !== o.retype && /^(vcad|dxf)$/.test(ext)) return { retype: p };
    A.disk[p] = o.data; return p;
  } };
  A.saver = createSaver({ doc, app: A.app, desktop, EXT: { filePlatform: platform }, h, toast: (m, e) => A.toasts.push([m, !!e]), writeDxf2004, writeDxf, vcadPack: () => encodeVcad(doc.toNative({ app: 'VoltCAD', panels: { list: [{ name: 'P1' }] } })),
    platformSave: (o) => platform.save(o), download() {}, getSysvar: (k, d) => sys[k] ?? d, setSysvar() {}, runSaveHandlers: async () => false, savePathNeedsRewrite: () => false, updateTitle() {}, hasProject: () => ctl.project,
    openDlg: (b) => new Promise((res) => { const f = h('form'); b(f, res, () => {}); A.dialogs.push(text(f)); res(answer); }) });
  A.saver.markNew();
  return A;
}
const isVcad = (s) => JSON.parse(s).format === 'voltcad';

test('pano verisi olan yeni çizim: Ctrl+S ve kapanış sorusu .vcad önerir (SAVEFORMAT ne olursa olsun)', async () => {
  const A = mk({ sys: { SAVEFORMAT: 'DXF2018' } });
  assert.equal(A.saver.target().fmt, 'vcad'); assert.equal(A.saver.target().name, 'Yeni çizim.vcad');
  await A.saver.askUnsaved(); assert.match(A.dialogs[0], /VoltCAD projesi \(\.vcad\)/);
  assert.equal(await A.saver.save(), true);
  assert.ok(isVcad(A.disk['C:/is/Yeni çizim.vcad'])); assert.equal(A.app.fileName, 'Yeni çizim.vcad');
  A.doc.dirty = true; assert.equal(await A.saver.save(), true); assert.equal(A.saves[1].path, 'C:/is/Yeni çizim.vcad');
});

test('pano verisi yoksa ya da çizim dosyadan açıldıysa biçim değişmez', () => {
  assert.equal(mk({ project: false }).saver.target().fmt, 'dxf2004');
  const A = mk(); A.saver.reset(); A.app.fileName = 'ev.dxf'; A.app.filePath = 'C:/ev.dxf';
  assert.equal(A.saver.target().kind, 'own');
});

test('pencerede .vcad adı yazılırsa DXF değil VoltCAD içeriği yazılır; tersi de', async () => {
  const A = mk({ project: false, pick: () => 'C:/is/ev.vcad' });
  assert.equal(await A.saver.save(), true);
  assert.ok(isVcad(A.disk['C:/is/ev.vcad'])); assert.equal(A.app.savePath, 'C:/is/ev.vcad'); assert.equal(A.doc.dirty, false);
  assert.deepEqual(A.saves[0].filters.map((f) => f.extensions[0]), ['dxf', 'vcad']);
  assert.equal(A.saver.target().fmt, 'vcad');
  const B = mk({ pick: () => 'C:/is/ev.dxf', answer: 'go' });
  assert.equal(await B.saver.save(), true); assert.match(B.dialogs[0], /pano cetvelleri/, 'DXF pano verisini taşımaz: yazmadan önce sorulur'); assert.match(B.disk['C:/is/ev.dxf'], /\$ACADVER/);
  const C = mk({ project: false, pick: () => 'C:/is/kopya.vcad' });
  assert.equal(await C.saver.exportCopy('dxf2004'), true); assert.ok(isVcad(C.disk['C:/is/kopya.vcad'])); assert.equal(C.app.fileName, 'Yeni çizim.dxf');
});

test('tarayıcı seçicisi: .vcad seçilince önce hiçbir şey yazılmaz, sonra VoltCAD içeriği aynı dosyaya yazılır', async () => {
  const writes = [], handle = { name: 'ev.vcad', async queryPermission() { return 'granted'; }, async createWritable() { return { async write(b) { writes.push(await new Response(b).text()); }, async close() {} }; } };
  let picks = 0;
  const win = { showOpenFilePicker() {}, async showSaveFilePicker() { picks++; return handle; } };
  const svc = createFileService({ win, nav: {}, caps: { fsaOpen: true, fsaSave: true } });
  const A = mk({ project: false, platform: svc });
  assert.equal(await A.saver.save(), true);
  assert.equal(picks, 1); assert.equal(writes.length, 1); assert.ok(isVcad(writes[0])); assert.equal(A.app.fileName, 'ev.vcad');
});

test('sekme yöneticisi: hasProject yalnız boş projeden farklı veride doğrudur', async () => {
  const w = world(); await sleep(2); w.neu(); await sleep(2);
  assert.equal(w.tabs.hasProject(), false);
  w.project.list[0].circuits = [{ no: '1', P: 3 }]; assert.equal(w.tabs.hasProject(), true);
});

test('ana süreç: öbür uzantı seçilince yazmaz, yolu döndürür; "ev.vcad.dxf" tek uzantıya iner ve var olan dosya sorulur', async () => {
  const require = createRequire(import.meta.url), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-d6-')), handlers = {}, ctl = { msgs: [], response: 1 };
  const win = { loadURL() {}, on() {}, isDestroyed: () => false, setTitle() {}, isMinimized: () => false, webContents: { on() {}, setWindowOpenHandler() {}, send() {} } };
  const fake = { app: { isPackaged: false, getPath: () => path.join(tmp, 'u'), requestSingleInstanceLock: () => true, quit() {}, on() {}, whenReady: () => Promise.resolve() }, protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    ipcMain: { handle: appIpc(handlers, () => win.webContents), on() {} }, dialog: { showSaveDialog: async () => ({ canceled: false, filePath: ctl.chosen }), showMessageBox: async (_w, o) => { ctl.msgs.push(o); return { response: ctl.response }; }, showErrorBox() {} },
    BrowserWindow: function () { return win; }, shell: {}, Menu: { setApplicationMenu() {} }, net: {} };
  const orig = Module._load; Module._load = function (r, ...x) { return r === 'electron' ? fake : orig.call(this, r, ...x); };
  delete require.cache[require.resolve('../electron/main.cjs')];
  try { require('../electron/main.cjs'); } finally { Module._load = orig; }
  await sleep(10);
  const S = (o) => handlers['save-file']({}, { data: 'DXF', defaultName: 'ev.dxf', filters: [{ name: 'DXF', extensions: ['dxf'] }], retype: 'dxf', ...o }), v = path.join(tmp, 'ev.vcad');
  ctl.chosen = v; assert.deepEqual(await S(), { retype: v }); assert.equal(fs.existsSync(v), false);
  ctl.chosen = v + '.dxf'; assert.deepEqual(await S(), { retype: v }); assert.equal(ctl.msgs.length, 0);
  assert.equal(await S({ path: v, data: '{}', retype: 'vcad' }), v); assert.equal(fs.readFileSync(v, 'utf8'), '{}');
  assert.equal(await S(), null, 'var olan dosya: İptal'); assert.equal(ctl.msgs.length, 1); assert.equal(fs.readFileSync(v, 'utf8'), '{}');
  ctl.chosen = path.join(tmp, 'duz.dxf'); assert.equal(await S(), ctl.chosen);
});

test('pano verisi her DXF sürümünde yazmadan önce adıyla söylenir, .vcad önerilir; kabul edilince aynı oturumda yeniden sorulmaz', async () => {
  for (const f of ['dxf2000', 'dxf2004', 'dxf2007', 'dxf2010', 'dxf2013', 'dxf2018', 'dxfr12'].filter((id) => formatOf(id))) {
    const no = mk({ name: 'ev.dxf', answer: null });
    assert.equal(await no.saver.save({ format: f }), false); assert.equal(no.saves.length, 0, f + ': sorulmadan yazılmaz');
    assert.match(no.dialogs[0], /pano cetvelleri, devreler/); assert.match(no.dialogs[0], /\.vcad olarak kaydet/);
    const A = mk({ name: 'ev.dxf', answer: 'go' });
    assert.equal(await A.saver.save({ format: f }), true); const n = A.dialogs.length;
    A.doc.dirty = true; assert.equal(await A.saver.save(), true); assert.equal(A.dialogs.length, n, f + ': ikinci kayıt sormaz'); assert.equal(A.saves.length, 2);
  }
  const V = mk({ name: 'ev.dxf', answer: 'vcad' });
  assert.equal(await V.saver.save({ format: 'dxf2018' }), true); assert.ok(isVcad(V.disk['C:/is/ev.vcad'])); assert.equal(V.saves.length, 1);
});

test('DXF kaydından sonra eklenen pano ilk kayıtta sorulur', async () => {
  const ctl = { project: false }, A = mk({ name: 'ev.dxf', answer: 'go', ctl });
  assert.equal(await A.saver.save({ format: 'dxf2018' }), true); assert.equal(A.dialogs.length, 0);
  ctl.project = true; A.doc.dirty = true;
  assert.equal(await A.saver.save(), true); assert.equal(A.dialogs.length, 1); assert.match(A.dialogs[0], /pano cetvelleri/);
});
