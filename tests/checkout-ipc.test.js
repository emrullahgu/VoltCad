// Electron ana süreç: dosya kilidi ve dış değişiklik IPC'leri (sahte electron modülüyle).
// Kilit yalnız güvenilir (kullanıcının açtığı/kaydettiği) DWG/DXF/VCAD yollarının yanına yazılır; başkasının kilidi silinmez,
// kilitli dosyanın üzerine sessizce kaydedilmez; kendi kaydımız "dış değişiklik" sayılmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { budget, tmpDir } from './_env.js';
import { appIpc } from './_ipc-event.js';

const require = createRequire(import.meta.url);
const V = require('../electron/vclock.cjs');
const wait = (ms) => new Promise((r) => setTimeout(r, budget(ms))); // CI yükünde zamanlayıcılara pay (VC_TEST_TIME_FACTOR)

function loadMain(tmp) {
  const handlers = {}, sent = [], winEvents = {}, appEvents = {};
  const ctl = { opened: null, chosen: null, msgResponse: 1, msgs: [], saves: [] };
  const fakeWin = {
    loadURL() {}, on: (ev, f) => { winEvents[ev] = f; }, isDestroyed: () => false, setTitle() {}, isMinimized: () => false,
    webContents: { on() {}, setWindowOpenHandler() {}, send: (ch, payload) => sent.push({ ch, payload }) },
  };
  const fake = {
    app: {
      isPackaged: false, getPath: () => path.join(tmp, 'userData'), requestSingleInstanceLock: () => true, quit() {},
      on: (ev, f) => { appEvents[ev] = f; }, whenReady: () => Promise.resolve(),
    },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    ipcMain: { handle: appIpc(handlers, () => fakeWin.webContents), on() {} },
    dialog: {
      showSaveDialog: async (_w, o) => { ctl.saves.push(o); return ctl.chosen ? { canceled: false, filePath: ctl.chosen } : { canceled: true }; },
      showOpenDialog: async () => (ctl.opened ? { canceled: false, filePaths: [ctl.opened] } : { canceled: true, filePaths: [] }),
      showMessageBox: async (_w, o) => { if (process.platform === 'linux' && /Üzerine yazılsın mı/.test(o.message)) return { response: 0 }; // yalnız Linux'ta gelir (GTK penceresi sormaz; Windows penceresi kendisi sorar): kullanıcı onaylar
        ctl.msgs.push(o); return { response: ctl.msgResponse }; },
      showErrorBox() {},
    },
    BrowserWindow: function () { return fakeWin; }, shell: {}, Menu: { setApplicationMenu() {} }, net: {},
  };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'electron' ? fake : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../electron/main.cjs')]; // her test kendi ana süreç örneğini yükler
  try { require('../electron/main.cjs'); } finally { Module._load = orig; }
  const open = async (p) => { ctl.opened = p; return handlers['open-file']({}, null); }; // kullanıcı "Aç" penceresinde seçer → güvenilir
  return { handlers, sent, winEvents, appEvents, ctl, open };
}

test('kilit IPC: güvenilir yol, başkasının kilidi, kaydetme koruması, bırakma ve çıkışta temizlik', async () => {
  const tmp = tmpDir('vc-co-');
  const M = loadMain(tmp);
  await wait(10); // whenReady → createWindow
  const H = M.handlers;
  for (const n of ['lock-acquire', 'lock-release', 'lock-query', 'lock-whohas', 'watch-file', 'check-file', 'reload-file']) assert.equal(typeof H[n], 'function', n);

  // 1) güvenilmeyen yol: kilit yazılmaz, sorgulanmaz, izlenmez
  const stranger = path.join(tmp, 'yabanci.dxf');
  fs.writeFileSync(stranger, 'X');
  assert.equal((await H['lock-acquire']({}, stranger)).status, 'unsupported');
  assert.equal(fs.existsSync(stranger + '.vclock'), false);
  assert.equal((await H['lock-query']({}, stranger)).status, 'unsupported');
  assert.equal((await H['watch-file']({}, stranger)).ok, false);
  assert.equal(await H['reload-file']({}, stranger), false);
  for (const bad of [null, 42, {}, ['a.dxf'], stranger + '\0.dxf', path.join(tmp, '..', 'x.dxf')]) assert.equal((await H['lock-acquire']({}, bad)).status, 'unsupported');

  // 2) güvenilir ama kilitlenemez tür (CSV) → desteklenmez
  const csv = path.join(tmp, 'n.csv'); fs.writeFileSync(csv, '1,2');
  await M.open(csv);
  assert.equal((await H['lock-acquire']({}, csv)).status, 'unsupported');

  // 3) kullanıcının açtığı çizim: kilit alınır, yanına yazılır
  const mine = path.join(tmp, 'pano.dxf');
  fs.writeFileSync(mine, 'A');
  await M.open(mine);
  const a = await H['lock-acquire']({}, mine);
  assert.equal(a.status, 'acquired');
  assert.equal(a.lockPath, undefined); // kilit yolu oluşturucuya verilmez
  const L = JSON.parse(fs.readFileSync(mine + '.vclock', 'utf8'));
  assert.equal(L.machine, os.hostname()); assert.equal(L.pid, process.pid); assert.equal(L.file, 'pano.dxf');
  assert.match(a.desc, new RegExp(os.hostname()));
  const q = await H['lock-query']({}, mine);
  assert.equal(q.state, 'mine'); assert.equal(q.held, true);
  // opts yalnız {force:true} biçiminde zorlama sayılır
  assert.equal((await H['lock-acquire']({}, mine, { force: 'evet' })).status, 'acquired');

  // 4) başkasının geçerli kilidi: alınamaz, dosyaya dokunulmaz; sessiz kaydetme engellenir
  const theirs = path.join(tmp, 'ortak.dxf');
  fs.writeFileSync(theirs, 'ESKI');
  await M.open(theirs);
  const other = V.identity({ user: 'ali', machine: 'BASKA-PC', pid: 7, session: 's-ali' });
  fs.writeFileSync(theirs + '.vclock', V.serialize(V.makeInfo(other, theirs)));
  const lockText = fs.readFileSync(theirs + '.vclock', 'utf8');
  const b = await H['lock-acquire']({}, theirs);
  assert.equal(b.status, 'locked'); assert.equal(b.state, 'foreign'); assert.equal(b.own, false);
  assert.match(b.desc, /^ali \(BASKA-PC\)/);
  assert.equal(fs.readFileSync(theirs + '.vclock', 'utf8'), lockText);
  assert.equal(await H['lock-release']({}, theirs), false); // bizim değil: silinmez
  assert.ok(fs.existsSync(theirs + '.vclock'));
  // kaydet: uyarı → İptal → yazılmaz
  M.ctl.msgResponse = 1;
  assert.equal(await H['save-file']({}, { path: theirs, data: 'YENI' }), null);
  assert.equal(fs.readFileSync(theirs, 'utf8'), 'ESKI');
  assert.equal(M.ctl.msgs.length, 1); assert.match(M.ctl.msgs[0].detail, /ali \(BASKA-PC\)/);
  // kaydet: uyarı → Farklı kaydet… → yeni yol
  M.ctl.msgResponse = 0; M.ctl.chosen = path.join(tmp, 'ortak_benim.dxf');
  assert.equal(await H['save-file']({}, { path: theirs, data: 'YENI' }), M.ctl.chosen);
  assert.equal(fs.readFileSync(theirs, 'utf8'), 'ESKI');
  assert.equal(fs.readFileSync(M.ctl.chosen, 'utf8'), 'YENI');
  // pencerede yine kilitli dosya seçilirse tekrar sorulur; vazgeçilince yazılmaz
  M.ctl.chosen = theirs; M.ctl.msgResponse = 0;
  const n0 = M.ctl.msgs.length;
  M.ctl.saves.length = 0;
  const pr = H['save-file']({}, { path: theirs, data: 'YENI' });
  await wait(5); M.ctl.msgResponse = 1;
  assert.equal(await pr, null);
  assert.ok(M.ctl.msgs.length >= n0 + 2);
  assert.equal(fs.readFileSync(theirs, 'utf8'), 'ESKI');
  M.ctl.chosen = null;

  // 5) devral (force): kilit bize geçer; artık kaydetme serbest
  const c = await H['lock-acquire']({}, theirs, { force: true });
  assert.equal(c.status, 'acquired'); assert.match(c.tookOverDesc, /^ali/);
  assert.equal(await H['save-file']({}, { path: theirs, data: 'YENI' }), theirs);
  assert.equal(fs.readFileSync(theirs, 'utf8'), 'YENI');
  // Ü5.9: kayıt penceresinde öbür sekmede açık dosya seçilirse yazılmaz
  M.ctl.chosen = theirs;
  assert.equal(await H['save-file']({}, { defaultName: 'b.dxf', data: 'BASKA', avoid: [theirs, 5, null] }), null);
  assert.equal(fs.readFileSync(theirs, 'utf8'), 'YENI'); assert.match(M.ctl.msgs.at(-1).message, /başka bir sekmede açık/);
  // r6: hasarlı okunan özgün dosya pencerede seçilse de üzerine yazılmaz
  assert.equal(await H['save-file']({}, { defaultName: 'b.dxf', data: 'BASKA', keep: theirs }), null);
  assert.equal(fs.readFileSync(theirs, 'utf8'), 'YENI'); assert.match(M.ctl.msgs.at(-1).message, /tek kopya/);
  M.ctl.chosen = null;

  // 6) bayat kilit (kalp atışı eski) → state 'stale'
  const old = path.join(tmp, 'eski.dwg');
  fs.writeFileSync(old, 'D');
  await M.open(old);
  fs.writeFileSync(old + '.vclock', V.serialize(V.makeInfo(other, old, Date.now() - V.STALE_MS - 60000)));
  const s = await H['lock-acquire']({}, old);
  assert.equal(s.status, 'locked'); assert.equal(s.state, 'stale'); assert.equal(s.reason, 'zaman aşımı');
  // zaman aşımıyla bayat başkasının kilidi: saat farkı olabilir — kaydetmeden önce sorulur (İptal → yazılmaz)
  const oldDwg = old;
  {
    const old = path.join(tmp, 'eski2.dxf'); // DWG'ye kaydedilmez: DXF ile
    fs.writeFileSync(old, 'D');
    await M.open(old);
    fs.writeFileSync(old + '.vclock', V.serialize(V.makeInfo(other, old, Date.now() - V.STALE_MS - 60000)));
    assert.equal((await H['lock-acquire']({}, old)).state, 'stale');
    M.ctl.msgs.length = 0; M.ctl.msgResponse = 2;
    assert.equal(await H['save-file']({}, { path: old, data: 'YENI' }), null);
    assert.equal(fs.readFileSync(old, 'utf8'), 'D');
    assert.equal(M.ctl.msgs.length, 1); assert.equal(M.ctl.msgs[0].title, 'Eski dosya kilidi'); assert.equal(M.ctl.msgs[0].defaultId, 1);
    assert.match(M.ctl.msgs[0].detail, /saatleri farklıysa/);
    // "Yine de kaydet" → yazılır
    M.ctl.msgResponse = 0;
    assert.equal(await H['save-file']({}, { path: old, data: 'YENI' }), old);
    assert.equal(fs.readFileSync(old, 'utf8'), 'YENI');
    // kalp atışı (saati 31 dk geride bir makinede) ilerledi → kilit canlı: geçerli kilit gibi engellenir
    fs.writeFileSync(old + '.vclock', V.serialize(V.makeInfo(other, old, Date.now() - V.STALE_MS - 50000)));
    const q2 = await H['lock-query']({}, old);
    assert.equal(q2.state, 'foreign');
    M.ctl.msgs.length = 0; M.ctl.msgResponse = 1;
    assert.equal(await H['save-file']({}, { path: old, data: 'UCUNCU' }), null);
    assert.equal(M.ctl.msgs[0].title, 'Dosya kilitli');
    assert.equal(fs.readFileSync(old, 'utf8'), 'YENI');
  }
  assert.ok(fs.existsSync(oldDwg + '.vclock'));
  // okunamayan kilit (ör. EACCES/EBUSY) bayat sayılmaz: kaydetme engellenir
  const busy = path.join(tmp, 'mesgul.dxf');
  fs.writeFileSync(busy, 'B');
  await M.open(busy);
  fs.writeFileSync(busy + '.vclock', 'x');
  const origRead = fs.readFileSync;
  fs.readFileSync = function (p, ...rest) { if (String(p).endsWith('.vclock')) { const e = new Error('meşgul'); e.code = 'EBUSY'; throw e; } return origRead.call(this, p, ...rest); };
  try {
    const qb = await H['lock-query']({}, busy);
    assert.deepEqual([qb.state, qb.reason], ['foreign', 'okunamıyor']); assert.match(qb.desc, /EBUSY/);
    assert.equal((await H['lock-acquire']({}, busy)).status, 'locked');
    M.ctl.msgs.length = 0; M.ctl.msgResponse = 1;
    assert.equal(await H['save-file']({}, { path: busy, data: 'YENI' }), null);
    assert.equal(M.ctl.msgs[0].title, 'Dosya kilitli');
  } finally { fs.readFileSync = origRead; }
  assert.equal(fs.readFileSync(busy, 'utf8'), 'B');
  fs.unlinkSync(busy + '.vclock');
  M.ctl.msgs.length = 0;

  // 7) bırakma: yalnız bizim tuttuğumuz kilit silinir
  assert.equal(await H['lock-release']({}, mine), true);
  assert.equal(fs.existsSync(mine + '.vclock'), false);
  assert.equal(await H['lock-release']({}, mine), false);

  // 8) WHOHAS: pencerede seçilen dosyanın yalnız kilidi okunur (güvenilir listeye girmez)
  const far = path.join(tmp, 'uzak.dxf'); fs.writeFileSync(far, 'U');
  fs.writeFileSync(far + '.vclock', V.serialize(V.makeInfo(other, far)));
  M.ctl.opened = far;
  const w = await H['lock-whohas']({});
  assert.equal(w.state, 'foreign'); assert.equal(w.info.user, 'ali');
  assert.equal((await H['lock-query']({}, far)).status, 'unsupported'); // hâlâ güvenilmeyen yol
  M.ctl.opened = null;
  assert.equal(await H['lock-whohas']({}), null);

  // 9) çıkışta tutulan tüm kilitler silinir, başkalarınınki kalır
  await M.open(mine);
  assert.equal((await H['lock-acquire']({}, mine)).status, 'acquired');
  assert.ok(fs.existsSync(mine + '.vclock'));
  M.appEvents['will-quit']();
  assert.equal(fs.existsSync(mine + '.vclock'), false);
  assert.equal(fs.existsSync(theirs + '.vclock'), false); // devralınmıştı (bizimdi) → silindi
  assert.ok(fs.existsSync(far + '.vclock'));
  assert.ok(fs.existsSync(old + '.vclock'));
});

test('dış değişiklik: kendi kaydımız sayılmaz, dışarıdan yazma durulunca bir kez bildirilir; onay ve yeniden yükleme', async () => {
  const tmp = tmpDir('vc-watch-');
  const M = loadMain(tmp);
  await wait(10);
  const H = M.handlers;
  const f = path.join(tmp, 'kat1.dxf');
  fs.writeFileSync(f, 'v1');
  await M.open(f);
  const r = await H['watch-file']({}, f);
  assert.equal(r.ok, true); assert.equal(r.stat.size, 2);
  const events = () => M.sent.filter((s) => s.ch === 'file-event').map((s) => s.payload);

  // kendi kaydımız
  assert.equal(await H['save-file']({}, { path: f, data: 'v2-benim' }), f);
  await H['check-file']({}); await wait(800); await H['check-file']({});
  assert.equal(events().length, 0);

  // dışarıdan değişiklik (ör. OneDrive eşitlemesi / başka kullanıcı)
  fs.writeFileSync(f, 'v3-dis-degisiklik');
  const t = Date.now() / 1000 + 5; fs.utimesSync(f, t, t);
  await H['check-file']({}); // ilk görüş: durulma beklenir
  assert.equal(events().length, 0);
  await wait(900);
  assert.equal(events().length, 1);
  const ev = events()[0];
  assert.equal(ev.kind, 'changed'); assert.equal(path.resolve(ev.path), path.resolve(f)); assert.equal(ev.stat.size, 17); assert.equal(ev.known.size, 8);
  // aynı durum tekrar bildirilmez (odak değişse de)
  M.winEvents.focus(); await wait(900); await H['check-file']({});
  assert.equal(events().length, 1);

  // yeniden yükleme: dosya 'open-file' kanalıyla gönderilir; yalnız izlenen dosya
  assert.equal(await H['reload-file']({}, f), true);
  const o = M.sent.filter((s) => s.ch === 'open-file').at(-1).payload;
  assert.equal(o.name, 'kat1.dxf'); assert.equal(Buffer.from(o.data).toString(), 'v3-dis-degisiklik');
  const g = path.join(tmp, 'baska.dxf'); fs.writeFileSync(g, 'z'); await M.open(g);
  assert.equal(await H['reload-file']({}, g), false); // güvenilir ama izlenmeyen

  // onay (aynı yolla watch-file): diskteki durum bilinen olur, yeni bildirim yok
  await H['watch-file']({}, f);
  await H['check-file']({}); await wait(800); await H['check-file']({});
  assert.equal(events().length, 1);

  // silinme → 'deleted'
  fs.unlinkSync(f);
  await H['check-file']({}); await wait(900);
  assert.equal(events().at(-1).kind, 'deleted');
  assert.equal(events().length, 2);

  // izlemeyi bırak
  assert.equal((await H['watch-file']({}, null)).ok, true);
  assert.equal(await H['check-file']({}), null);
});
