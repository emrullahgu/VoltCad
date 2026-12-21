// Dosya kilidi yarışları (qodo inceleme bulguları 3, 6, 17): kilidi okuyup sonra değiştiren işlemler arasına başka bir
// süreç girememeli; korumalı kaydetme soru sorulduktan sonra değişen kilidi yeniden denetlemeli; kilit güncellemesi
// yeniden adlandırma başarısız olunca kilit yoluna doğrudan (bağlantı izleyerek) yazmamalı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { SYMLINK_DENIED, budget, tmpDir as mkTmp } from './_env.js';
import { appIpc } from './_ipc-event.js';

const require = createRequire(import.meta.url);
const V = require('../electron/vclock.cjs');

const tmpDir = () => mkTmp('vc-qlock-');
const ME = V.identity({ user: 'emre', machine: 'OFIS-PC', pid: 4242, session: 'oturum-A' });
const OTHER = V.identity({ user: 'ali', machine: 'SAHA-PC', pid: 77, session: 'oturum-B' });
const T0 = Date.parse('2026-11-28T10:00:00Z');
const alive = () => true;
const wait = (ms) => new Promise((r) => setTimeout(r, budget(ms))); // CI yükünde zamanlayıcılara pay (VC_TEST_TIME_FACTOR)
const sessionOf = (lp) => JSON.parse(fs.readFileSync(lp, 'utf8')).session;

/** Kilit dosyası ilk kez okunduktan hemen sonra (okuma ile değişiklik arasında) hook() çalıştıran fs */
function interleaved(lp, hook) {
  let fired = false;
  return {
    ...fs,
    readFileSync: (p, ...r) => {
      const out = fs.readFileSync(p, ...r);
      if (!fired && String(p) === lp) { fired = true; hook(); }
      return out;
    },
  };
}
const quick = { waitMs: 60 }; // aynı süreçte dışlama beklemesi kısa olsun

test('17: kalp atışı okuma ile yenileme arasında yapılan devralmayı ezmez', () => {
  const dwg = path.join(tmpDir(), 'pano.dxf'); fs.writeFileSync(dwg, 'X');
  const lp = V.lockPathFor(dwg);
  assert.equal(V.acquire(fs, dwg, ME, { now: T0 }).status, 'acquired');
  let take = null;
  const F = interleaved(lp, () => { take = V.acquire(fs, dwg, OTHER, { force: true, alive, mutex: quick }); });
  const r = V.refresh(F, dwg, ME, T0 + 1000);
  // devralma "alındı" dediyse kilit gerçekten onun olmalı ve eski sahip 'lost' görmeli; aksi hâlde devralma reddedilmiş olmalı
  if (take.status === 'acquired') { assert.equal(sessionOf(lp), 'oturum-B'); assert.equal(r.status, 'lost'); } else {
    assert.equal(take.status, 'error'); assert.equal(take.error, 'EBUSY');
    assert.equal(r.status, 'ok'); assert.equal(sessionOf(lp), 'oturum-A');
  }
  // dışlama bırakıldı: sonraki devralma çalışır, sonraki kalp atışı kaybı bildirir
  assert.equal(V.acquire(fs, dwg, OTHER, { force: true, alive }).status, 'acquired');
  assert.equal(V.refresh(fs, dwg, ME, T0 + 2000).status, 'lost');
  assert.equal(sessionOf(lp), 'oturum-B');
  assert.deepEqual(fs.readdirSync(path.dirname(dwg)).sort(), ['pano.dxf', 'pano.dxf.vclock']);
});

test('17: bırakma okuma ile silme arasında devralan yeni sahibin kilidini silmez', () => {
  const dwg = path.join(tmpDir(), 'pano.dxf'); fs.writeFileSync(dwg, 'X');
  const lp = V.lockPathFor(dwg);
  assert.equal(V.acquire(fs, dwg, ME, { now: T0 }).status, 'acquired');
  let take = null;
  const F = interleaved(lp, () => { take = V.acquire(fs, dwg, OTHER, { force: true, alive, mutex: quick }); });
  const released = V.release(F, dwg, ME);
  if (take.status === 'acquired') { assert.ok(fs.existsSync(lp)); assert.equal(sessionOf(lp), 'oturum-B'); assert.equal(released, false); } else {
    assert.equal(take.error, 'EBUSY'); assert.equal(released, true); assert.equal(fs.existsSync(lp), false);
  }
});

test('17: devralma okuma ile yazma arasında araya giren başka devralmayı ezmez', () => {
  const dwg = path.join(tmpDir(), 'pano.dxf'); fs.writeFileSync(dwg, 'X');
  const lp = V.lockPathFor(dwg);
  const THIRD = V.identity({ user: 'veli', machine: 'UC-PC', pid: 9, session: 'oturum-C' });
  assert.equal(V.acquire(fs, dwg, ME, { now: T0 }).status, 'acquired');
  let mid = null;
  const F = interleaved(lp, () => { mid = V.acquire(fs, dwg, THIRD, { force: true, alive, mutex: quick }); });
  const a = V.acquire(F, dwg, OTHER, { force: true, alive });
  assert.equal(a.status, 'acquired');
  assert.equal(sessionOf(lp), 'oturum-B');
  // araya giren "alındı" deyip sessizce ezilmemeli
  assert.notEqual(mid.status, 'acquired');
});

test('3: korumalı kaydetme yazma sırasında kilidi tutar; kilit değiştiyse yazmaz', () => {
  const dwg = path.join(tmpDir(), 'pano.dxf'); fs.writeFileSync(dwg, 'ESKI');
  const lp = V.lockPathFor(dwg);
  // kilit yok: yazılır; yazma sürerken başka biri kilidi alamaz
  let during = null;
  const w = V.guardedWrite(fs, dwg, ME, () => { during = V.acquire(fs, dwg, OTHER, { alive, mutex: quick }); fs.writeFileSync(dwg, 'YENI'); });
  assert.equal(w.status, 'written'); assert.equal(fs.readFileSync(dwg, 'utf8'), 'YENI');
  assert.deepEqual([during.status, during.error], ['error', 'EBUSY']);
  // başkasının geçerli kilidi: yazılmaz
  assert.equal(V.acquire(fs, dwg, OTHER, { now: Date.now(), alive }).status, 'acquired');
  const l = V.guardedWrite(fs, dwg, ME, () => fs.writeFileSync(dwg, 'BOZUK'), { alive });
  assert.equal(l.status, 'locked'); assert.equal(fs.readFileSync(dwg, 'utf8'), 'YENI');
  // zaman aşımıyla bayat kilit: yalnız onaylanan (aynı oturum + aynı beat) kilit hâlâ duruyorsa yazılır
  fs.writeFileSync(lp, V.serialize(V.makeInfo(OTHER, dwg, T0)));
  const approved = V.readLock(fs, lp);
  assert.equal(V.guardedWrite(fs, dwg, ME, () => fs.writeFileSync(dwg, 'X1'), { alive }).status, 'locked');
  V.refresh(fs, dwg, OTHER, T0 + 60000); // sahibi uyandı: beat değişti
  assert.equal(V.guardedWrite(fs, dwg, ME, () => fs.writeFileSync(dwg, 'X2'), { alive, approved }).status, 'locked');
  assert.equal(fs.readFileSync(dwg, 'utf8'), 'YENI');
  assert.equal(V.guardedWrite(fs, dwg, ME, () => fs.writeFileSync(dwg, 'X3'), { alive, approved: V.readLock(fs, lp) }).status, 'written');
  assert.equal(fs.readFileSync(dwg, 'utf8'), 'X3');
  // dışlama alınamıyorsa yazılmaz
  fs.writeFileSync(V.mutexPathFor(dwg), 'baskasi');
  assert.deepEqual(V.guardedWrite(fs, dwg, OTHER, () => fs.writeFileSync(dwg, 'X4'), { alive, mutex: quick }), { status: 'error', error: 'EBUSY' });
  assert.equal(fs.readFileSync(dwg, 'utf8'), 'X3');
});

test('3: dışlama dosyası çökmüş sahipten kaldıysa (kendi saatimizle) bir süre değişmeden görülünce kırılır', () => {
  const dwg = path.join(tmpDir(), 'pano.dxf'); fs.writeFileSync(dwg, 'X');
  fs.writeFileSync(V.mutexPathFor(dwg), 'cokmus-surec');
  let t = 1000;
  // waitMs gerçek zamanlı üst sınırdır (bayat dışlamayı kırma yükte 30 ms'yi aşabiliyordu); bayatlık sahte now() ile ölçülür
  const mutex = { waitMs: 500, staleMs: 5000, now: () => t };
  assert.equal(V.acquire(fs, dwg, ME, { mutex }).error, 'EBUSY');
  t += 6000;
  // kırıldıktan sonra yeniden "wx": Windows'ta silinen dosya yük altında kısa süre "silinmek üzere" kalıp EPERM verebilir,
  // yavaş CI koşucusunda da 30 ms yetmeyebilir — bayatlık kararı sahte saatle verildiğinden bekleme süresi uzatılabilir
  assert.equal(V.acquire(fs, dwg, ME, { mutex: { ...mutex, waitMs: 2000 } }).status, 'acquired');
  assert.equal(fs.existsSync(V.mutexPathFor(dwg)), false);
  assert.deepEqual(fs.readdirSync(path.dirname(dwg)).sort(), ['pano.dxf', 'pano.dxf.vclock']);
});

function loadMain(tmp) {
  const handlers = {};
  const ctl = { opened: null, chosen: null, onMsg: null, msgs: [] };
  const fakeWin = {
    loadURL() {}, on() {}, isDestroyed: () => false, setTitle() {}, isMinimized: () => false,
    webContents: { on() {}, setWindowOpenHandler() {}, send() {} },
  };
  const fake = {
    app: { isPackaged: false, getPath: () => path.join(tmp, 'userData'), requestSingleInstanceLock: () => true, quit() {}, on() {}, whenReady: () => Promise.resolve() },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    ipcMain: { handle: appIpc(handlers, () => fakeWin.webContents), on() {} },
    dialog: {
      showSaveDialog: async () => (ctl.chosen ? { canceled: false, filePath: ctl.chosen } : { canceled: true }),
      showOpenDialog: async () => (ctl.opened ? { canceled: false, filePaths: [ctl.opened] } : { canceled: true, filePaths: [] }),
      showMessageBox: async (_w, o) => { ctl.msgs.push(o); return { response: ctl.onMsg(o) }; },
      showErrorBox() {},
    },
    BrowserWindow: function () { return fakeWin; }, shell: {}, Menu: { setApplicationMenu() {} }, net: {},
  };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'electron' ? fake : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../electron/main.cjs')];
  try { require('../electron/main.cjs'); } finally { Module._load = orig; }
  return { handlers, ctl, open: async (p) => { ctl.opened = p; return handlers['open-file']({}, null); } };
}

test('3: save-file — "Yine de kaydet" sorusu açıkken kilit sahibi geri dönerse çizimin üzerine yazılmaz', async () => {
  const tmp = tmpDir();
  const M = loadMain(tmp);
  await wait(10);
  const f = path.join(tmp, 'ortak.dxf');
  fs.writeFileSync(f, 'ESKI');
  await M.open(f);
  const other = V.identity({ user: 'ali', machine: 'BASKA-PC', pid: 7, session: 's-ali' });
  fs.writeFileSync(f + '.vclock', V.serialize(V.makeInfo(other, f, Date.now() - 2 * V.STALE_MS))); // zaman aşımıyla bayat
  M.ctl.onMsg = (o) => {
    if (o.title === 'Bayat dosya kilidi') { V.refresh(fs, f, other, Date.now()); return 0; } // soru açıkken sahibi kalp attı → "Yine de kaydet"
    return 1; // "Dosya kilitli" → İptal
  };
  assert.equal(await M.handlers['save-file']({}, { path: f, data: 'YENI' }), null);
  assert.equal(fs.readFileSync(f, 'utf8'), 'ESKI');
  assert.deepEqual(M.ctl.msgs.map((m) => m.title), ['Bayat dosya kilidi', 'Dosya kilitli']);
  // kilit değişmeden onaylanırsa yazılır (başka bir çökmüş oturum: beat gözlemi temiz)
  const gone = V.identity({ user: 'ali', machine: 'BASKA-PC', pid: 8, session: 's-ali-2' });
  fs.writeFileSync(f + '.vclock', V.serialize(V.makeInfo(gone, f, Date.now() - 2 * V.STALE_MS)));
  M.ctl.msgs.length = 0; M.ctl.onMsg = () => 0;
  assert.equal(await M.handlers['save-file']({}, { path: f, data: 'YENI' }), f);
  assert.equal(fs.readFileSync(f, 'utf8'), 'YENI');
  assert.equal(fs.existsSync(V.mutexPathFor(f)), false);
});

test('6: yeniden adlandırma başarısız olunca kilit yoluna doğrudan yazılmaz (bağlantı izlenmez), hata bildirilir', () => {
  const dir = tmpDir();
  const dwg = path.join(dir, 'pano.dxf'); fs.writeFileSync(dwg, 'X');
  const lp = V.lockPathFor(dwg);
  const victim = path.join(dir, 'kurban.txt');
  fs.writeFileSync(victim, 'DOKUNMA');
  let linked = false;
  try { fs.symlinkSync(victim, lp); linked = true; } catch (err) { // Windows: bağlantı yetkisi yoksa (EPERM) düz dosya
    if (!SYMLINK_DENIED.has(err.code)) throw err;
    fs.writeFileSync(lp, 'DOKUNMA');
  }
  const target = linked ? victim : lp;
  const noRename = { ...fs, renameSync: () => { throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' }); } };
  // bozuk içerikli (bayat) kilidi zorla devralma: yazılamaz → hata, hedef dosya değişmez
  const r = V.acquire(noRename, dwg, OTHER, { force: true, alive });
  assert.equal(r.status, 'error'); assert.equal(r.error, 'EXDEV');
  assert.equal(fs.readFileSync(target, 'utf8'), 'DOKUNMA');
  assert.throws(() => V.writeAtomic(noRename, lp, 'X'), /EXDEV/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'DOKUNMA');
  // geçici dosya artığı kalmaz
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp') || n.endsWith('.lck')), []);
  // gerçek fs: yeniden adlandırma bağlantının kendisini değiştirir, hedefini değil
  if (linked) {
    assert.equal(V.acquire(fs, dwg, OTHER, { force: true, alive }).status, 'acquired');
    assert.equal(fs.readFileSync(victim, 'utf8'), 'DOKUNMA');
    assert.equal(fs.lstatSync(lp).isSymbolicLink(), false);
  }
});

test('6: geçici dosya yalnız yoksa oluşturulur ("wx")', () => {
  const dir = tmpDir();
  const lp = path.join(dir, 'a.dxf.vclock');
  const flags = [];
  const spy = { ...fs, writeFileSync: (p, d, o) => { flags.push([path.basename(String(p)), o && o.flag]); return fs.writeFileSync(p, d, o); } };
  V.writeAtomic(spy, lp, 'x');
  assert.equal(flags.length, 1); assert.match(flags[0][0], /\.tmp$/); assert.equal(flags[0][1], 'wx');
  assert.equal(fs.readFileSync(lp, 'utf8'), 'x');
});

// ---------- İnceleme düzeltmeleri: dışlama hiçbir durumda sonsuz dönmez, Windows EPERM yarışı, geçici dosya artığı ----------
const err = (code) => Object.assign(new Error(code), { code });

test('3: .lck "wx" ile EEXIST verip okunurken ENOENT veriyorsa (hedefi olmayan bağlantı) dışlama sonsuza dek dönmez', () => {
  const dwg = path.join(tmpDir(), 'pano.dxf');
  const mp = V.mutexPathFor(dwg);
  let reads = 0;
  const F = {
    ...fs,
    writeFileSync: (p, d, o) => { if (String(p) === mp) throw err('EEXIST'); return fs.writeFileSync(p, d, o); },
    readFileSync: (p, ...r) => { if (String(p) === mp) { reads++; throw err('ENOENT'); } return fs.readFileSync(p, ...r); },
  };
  const t0 = Date.now();
  assert.deepEqual(V.withMutex(F, dwg, () => 1, { waitMs: 80 }), { ok: false, error: 'EBUSY' });
  assert.ok(Date.now() - t0 < budget(2000));
  assert.ok(reads < 100, `boş dönmemeli (okuma sayısı ${reads})`);
});

test('3: "wx" kısa süreli EPERM verirse (Windows: silinmek üzere olan .lck) yeniden denenir; kalıcıysa kısa sürede hata', () => {
  const dwg = path.join(tmpDir(), 'pano.dxf'); fs.writeFileSync(dwg, 'X');
  const mp = V.mutexPathFor(dwg);
  let n = 0;
  const flaky = { ...fs, writeFileSync: (p, d, o) => { if (String(p) === mp && n++ < 3) throw err('EPERM'); return fs.writeFileSync(p, d, o); } };
  assert.deepEqual(V.withMutex(flaky, dwg, () => 'tamam'), { ok: true, value: 'tamam' });
  assert.equal(fs.existsSync(mp), false);
  const denied = { ...fs, writeFileSync: (p, d, o) => { if (String(p) === mp) throw err('EACCES'); return fs.writeFileSync(p, d, o); } };
  const t0 = Date.now();
  assert.deepEqual(V.withMutex(denied, dwg, () => 1), { ok: false, error: 'EACCES' }); // salt okunur klasör: 2 sn bekletmez
  assert.ok(Date.now() - t0 < budget(1500));
});

test('3: çökmüş sahipten kalan .lck aynı çağrıda kırılır (aynı makinede süreç kapalı ya da değişiklik tarihi eski)', () => {
  const dwg = path.join(tmpDir(), 'pano.dxf'); fs.writeFileSync(dwg, 'X');
  const mp = V.mutexPathFor(dwg);
  // bu makinede çalışmayan süreç
  fs.writeFileSync(mp, `999999.abc123.${Date.now()}@${os.hostname()}`);
  assert.equal(V.acquire(fs, dwg, ME, { mutex: { alive: () => false } }).status, 'acquired');
  assert.equal(fs.existsSync(mp), false);
  // başka makinenin taze dışlaması: kırılmaz (sahibi yazıyor olabilir)
  fs.writeFileSync(mp, `999999.abc123.${Date.now()}@BASKA-MAKINE`);
  assert.equal(V.release(fs, dwg, ME, { mutex: { waitMs: 40, alive: () => false } }), false);
  assert.ok(fs.existsSync(mp));
  // değişiklik tarihi eski: ilk görüşte kırılır
  const old = new Date(Date.now() - 10 * 60 * 1000);
  fs.utimesSync(mp, old, old);
  // Windows'ta kırılan dışlama dosyası kısa süre "silinmek üzere" kalıp EPERM verebilir: yük altında 40 ms yetmeyebilir
  assert.equal(V.release(fs, dwg, ME, { mutex: { waitMs: 2000 } }), true);
  assert.deepEqual(fs.readdirSync(path.dirname(dwg)).sort(), ['pano.dxf']);
});

test('6: geçici dosya yazımı yarıda kalırsa (ENOSPC) geçici dosya silinir; EEXIST ise başkasınındır, dokunulmaz', () => {
  const dir = tmpDir();
  const lp = path.join(dir, 'a.dxf.vclock');
  const half = { ...fs, writeFileSync: (p, d, o) => { if (String(p).endsWith('.tmp')) { fs.writeFileSync(p, 'yar', o); throw err('ENOSPC'); } return fs.writeFileSync(p, d, o); } };
  assert.throws(() => V.writeAtomic(half, lp, 'x'), /ENOSPC/);
  assert.deepEqual(fs.readdirSync(dir), []);
  const taken = { ...fs, writeFileSync: (p, d, o) => { if (String(p).endsWith('.tmp')) { fs.writeFileSync(p, 'baskasi'); throw err('EEXIST'); } return fs.writeFileSync(p, d, o); } };
  assert.throws(() => V.writeAtomic(taken, lp, 'x'), /EEXIST/);
  const left = fs.readdirSync(dir);
  assert.equal(left.length, 1); assert.equal(fs.readFileSync(path.join(dir, left[0]), 'utf8'), 'baskasi');
});
