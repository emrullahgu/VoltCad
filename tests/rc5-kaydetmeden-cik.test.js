// rc.5: işletim sistemi penceresinde "Kaydetmeden çık" bilinçli vazgeçmedir → yalnız o çizimin kurtarma kaydı silinir.
// Başka sekmenin kaydı, vazgeçilen kapanış ve çökme kayda dokunmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { appIpc } from './_ipc-event.js';
import { world, sleep, line } from './_sekme-world.js';

const require = createRequire(import.meta.url);
const recs = (w) => [...w.idb.m.keys()].filter((k) => k.startsWith('rec:'));
const edit = (d) => d.addEntities('x', [line(9)]);

test('sekmeler: kaydedilmeyen tek çizimin kaydı silinir, tekrar yazılmaz; değişirse yeniden korunur', async () => {
  const w = world(); await w.open('A.dxf', 'C:/A.dxf'); const A = w.tabs.active; edit(w.doc);
  await w.tabs.writeRec(A); assert.equal(recs(w).length, 1);
  assert.equal(await w.tabs.discardActive(), true);
  assert.deepEqual(recs(w), []); assert.equal(w.tabs.anyDirty(), false);
  await w.tabs.tick(); await w.tabs.flush(); assert.deepEqual(recs(w), [], 'kapanışta yeniden yazılmaz');
  edit(w.doc); assert.equal(w.tabs.anyDirty(), true, 'pencere açık kaldı ve çizim değişti: yine korunur');
});

test('sekmeler: yazımı süren kayıt da kalmaz', async () => {
  const w = world(); await w.open('A.dxf', 'C:/A.dxf'); edit(w.doc);
  const put = w.idb.put; w.idb.put = async (k, v) => { await sleep(20); await put(k, v); };
  const job = w.tabs.writeRec(w.tabs.active); await sleep(5);
  assert.equal(await w.tabs.discardActive(), true);
  assert.deepEqual(recs(w), [], 'pencere kapanmadan silinmiş olur'); await job; assert.deepEqual(recs(w), []);
});

test('sekmeler: başka kaydedilmemiş sekme varken ya da kaydedilmemiş çizim ekranda değilken hiçbir kayda dokunulmaz', async () => {
  const w = world(); await w.open('A.dxf', 'C:/A.dxf'); const A = w.tabs.active; edit(w.doc);
  await w.open('B.dxf', 'C:/B.dxf'); const B = w.tabs.active; edit(w.doc);
  await w.tabs.writeRec(A); await w.tabs.writeRec(B);
  assert.equal(await w.tabs.discardActive(), false); assert.equal(recs(w).length, 2);
  B.doc.dirty = false;
  assert.equal(await w.tabs.discardActive(), false); assert.equal(recs(w).length, 2); assert.equal(w.tabs.anyDirty(), true);
});

function loadMain(tmp) {
  const handlers = {}, ons = {}, appEvents = {}, windows = [], ctl = { quit: 0, prompts: 0, answer: 1 };
  let go; const readyP = new Promise((r) => { go = r; });
  const event = () => ({ prevented: false, preventDefault() { this.prevented = true; } });
  function FakeWindow() {
    const w = {
      events: {}, wcEvents: {}, sent: [], destroyed: false, loadURL() {}, on: (n, f) => { w.events[n] = f; }, isDestroyed: () => w.destroyed, setTitle() {}, isMinimized: () => false, restore() {}, show() {}, focus() {},
      webContents: { on: (n, f) => { w.wcEvents[n] = f; }, setWindowOpenHandler() {}, reload() {}, send: (ch, p) => w.sent.push({ ch, p }) },
      close() { const e = event(); w.events.close?.(e); if (!e.prevented) { w.destroyed = true; w.events.closed?.(); } return e; },
    };
    windows.push(w); return w;
  }
  const fake = {
    app: { isPackaged: true, getName: () => 'VoltCAD Viewer', getPath: () => path.join(tmp, 'userData'), requestSingleInstanceLock: () => true, on: (n, f) => { appEvents[n] = f; }, whenReady: () => readyP,
      quit() { ctl.quit++; appEvents['before-quit']?.(); for (const w of windows) if (!w.destroyed) w.close(); } },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    ipcMain: { handle: appIpc(handlers, () => windows.at(-1)?.webContents), on: appIpc(ons, () => windows.at(-1)?.webContents) },
    dialog: { showMessageBox: async () => ({ response: 0 }), showMessageBoxSync: () => { ctl.prompts++; return ctl.answer; }, showErrorBox() {} },
    BrowserWindow: FakeWindow, shell: {}, net: {}, Menu: { setApplicationMenu() {}, buildFromTemplate: (x) => x },
  };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'electron' ? fake : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../electron/main.cjs')];
  try { require('../electron/main.cjs'); } finally { Module._load = orig; }
  return { handlers, ons, windows, ctl, app: fake.app, async start() {
    go(); await sleep(10); const w = windows[0];
    w.wcEvents['did-finish-load']?.(); ons['renderer-ready']?.({ sender: w.webContents });
    return w;
  }, closeWindow: () => handlers['vc:call']({ sender: windows[0].webContents }, 'savesafe', 'closeWindow', null) };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vc-vazgec-'));
const kinds = (w) => w.sent.filter((x) => x.ch === 'file-event').map((x) => x.p.kind);

test('ana süreç: "Kaydetmeden çık" önce oluşturucuya bildirir, sonra ikinci kez sormadan kapanır; çıkış sürer', async () => {
  const M = loadMain(tmp()), w = await M.start();
  M.ons['set-state']({}, { dirty: true, ask: false });
  M.app.quit();
  assert.equal(w.destroyed, false); assert.deepEqual(kinds(w), ['discard-close']); assert.equal(M.ctl.prompts, 1);
  await M.closeWindow(); // oluşturucu kaydı sildi
  assert.equal(w.destroyed, true); assert.equal(M.ctl.prompts, 1); assert.equal(M.ctl.quit, 2, 'uygulamadan çıkış sürdürülür');
});

test('ana süreç: oluşturucu yanıt vermezse pencere yine kapanır', async () => {
  const M = loadMain(tmp()), w = await M.start();
  M.ons['set-state']({}, { dirty: true, ask: false });
  w.close(); assert.equal(w.destroyed, false);
  for (let i = 0; i < 100 && !w.destroyed; i++) await sleep(50);
  assert.equal(w.destroyed, true); assert.equal(M.ctl.prompts, 1);
});

test('ana süreç: İptal, birden çok kaydedilmemiş çizim ve çökme kurtarma kaydını sildirmez', async () => {
  const M = loadMain(tmp()), w = await M.start();
  M.ons['set-state']({}, { dirty: true, ask: false });
  M.ctl.answer = 2; w.close(); assert.equal(w.destroyed, false); assert.deepEqual(kinds(w), []);
  M.ctl.answer = 1; w.close(); assert.deepEqual(kinds(w), ['discard-close']);
  await w.wcEvents['render-process-gone']({}, { reason: 'crashed' }); // kapanış sürerken çöktü: yeni oluşturucuda yeniden sorulur
  M.ons['renderer-ready']?.({ sender: w.webContents }); M.ons['set-state']({}, { dirty: true, ask: true });
  w.sent.length = 0; w.close(); assert.deepEqual(kinds(w), ['save-close'], 'çizim çizim sorulur');
  M.ctl.prompts = 0; w.close(); // yanıt yok: ikinci deneme, işletim sistemi penceresi
  assert.equal(M.ctl.prompts, 1); assert.equal(w.destroyed, true); assert.deepEqual(kinds(w), ['save-close'], 'kayıtlar kalır');
});
