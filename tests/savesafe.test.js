// Kayıt güvenliği (Ü2.8): .bak, atomik yazma, AutoCAD .dwl/.dwl2 uyumu, .sv$ otomatik kayıt deposu, SAVETIME mantığı.
// Hepsi gerçek geçici klasörlerde (tests/_env.js tmpDir) sınanır.
import { appIpc } from './_ipc-event.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { tmpDir, budget } from './_env.js';
import { autosaveDue, recoveryRows, recoveredName, newSessionKey, fmtSize, SAVETIME_DEFAULT, shouldAutoOpen, seenAfterShow, parseSeen } from '../src/savesafe.js';
import { lockPrompt } from '../src/checkout.js';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SS = require('../electron/savesafe.cjs');
const IPC = require('../electron/ipc/savesafe.cjs');
const { createHub } = require('../electron/ipc/_hub.cjs');
const WIN = process.platform === 'win32';
const leftovers = (dir) => fs.readdirSync(dir).filter((n) => /\.(vctmp|vcprobe)$/.test(n));
const wait = (ms) => new Promise((r) => setTimeout(r, budget(ms)));
/** AutoCAD taklidi: işaretsiz .dwl + .dwl2 yazılır, .dwl paylaşımsız açık tutulur (yalnız Windows) */
function holdAsAutocad(f, who) {
  fs.writeFileSync(SS.dwlPathFor(f), SS.formatDwl(who));
  fs.writeFileSync(SS.dwl2PathFor(f), SS.formatDwl2(who));
  const fd = fs.openSync(SS.dwlPathFor(f), fs.constants.O_RDONLY | SS.UV_FS_O_EXLOCK);
  return { dwl: SS.dwlPathFor(f), dwl2: SS.dwl2PathFor(f), fd };
}

// ---------------------------------------------------------------- .bak + atomik yazma
test('safeWrite: yeni dosya, .bak (DWG → .bak, DXF → .dxf.bak), ISAVEBAK=0, dışa aktarım yedeklenmez', () => {
  const d = tmpDir('vc-ss-');
  const dwg = path.join(d, 'pano.dwg'), dxf = path.join(d, 'pano.dxf'), svg = path.join(d, 'pano.svg');
  let r = SS.safeWrite(fs, dwg, 'V1');
  assert.equal(r.backup, null); assert.equal(r.atomic, true);
  assert.equal(fs.readFileSync(dwg, 'utf8'), 'V1');
  r = SS.safeWrite(fs, dwg, new Uint8Array([86, 50]));
  assert.equal(r.backup, path.join(fs.realpathSync(d), 'pano.bak'));
  assert.equal(fs.readFileSync(dwg, 'utf8'), 'V2');
  assert.equal(fs.readFileSync(path.join(d, 'pano.bak'), 'utf8'), 'V1');
  SS.safeWrite(fs, dxf, 'A'); SS.safeWrite(fs, dxf, Buffer.from('B'));
  assert.equal(fs.readFileSync(dxf + '.bak', 'utf8'), 'A');
  assert.equal(fs.readFileSync(path.join(d, 'pano.bak'), 'utf8'), 'V1'); // DWG yedeği ezilmedi
  SS.safeWrite(fs, dxf, 'C', { backup: false });
  assert.equal(fs.readFileSync(dxf + '.bak', 'utf8'), 'A');
  assert.equal(fs.readFileSync(dxf, 'utf8'), 'C');
  SS.safeWrite(fs, svg, '<svg/>'); SS.safeWrite(fs, svg, '<svg></svg>');
  assert.equal(fs.existsSync(svg + '.bak'), false);
  assert.deepEqual(leftovers(d), []);
  assert.equal(SS.bakPathFor('C:/a/b.DWG'), 'C:/a/b.bak');
  assert.equal(SS.bakPathFor('/a/b.vcad'), '/a/b.vcad.bak');
  assert.equal(SS.isDrawing('x.VCAD'), true); assert.equal(SS.isDrawing('x.png'), false);
});

test('safeWrite: yazma / yeniden adlandırma hatasında eski dosya bozulmaz, geçici dosya kalmaz', () => {
  const d = tmpDir('vc-ss-');
  const f = path.join(d, 'a.dxf');
  fs.writeFileSync(f, 'ESKI');
  // disk doldu: yazım ortasında hata
  const full = { ...fs, writeSync: () => { const e = new Error('ENOSPC'); e.code = 'ENOSPC'; throw e; } };
  assert.throws(() => SS.safeWrite(full, f, 'YENI'), /ENOSPC/);
  assert.equal(fs.readFileSync(f, 'utf8'), 'ESKI');
  assert.deepEqual(leftovers(d), []);
  // yeniden adlandırma kalıcı hata (EIO): eski dosya yerinde
  const eio = { ...fs, renameSync: (a, b) => { if (b === fs.realpathSync(f)) { const e = new Error('EIO'); e.code = 'EIO'; throw e; } return fs.renameSync(a, b); } };
  assert.throws(() => SS.safeWrite(eio, f, 'YENI'), /EIO/);
  assert.equal(fs.readFileSync(f, 'utf8'), 'ESKI');
  assert.deepEqual(leftovers(d), []);
  // hedef başka programda açık (EBUSY sürekli): .bak alınır, içerik kopyalanarak yazılır (atomic:false)
  let n = 0;
  const busy = { ...fs, renameSync: (a, b) => { if (b === fs.realpathSync(f)) { n++; const e = new Error('EBUSY'); e.code = 'EBUSY'; throw e; } return fs.renameSync(a, b); } };
  const r = SS.safeWrite(busy, f, 'YENI');
  assert.equal(r.atomic, false); assert.ok(n > 1);
  assert.equal(fs.readFileSync(f, 'utf8'), 'YENI');
  assert.equal(fs.readFileSync(f + '.bak', 'utf8'), 'ESKI');
  assert.deepEqual(leftovers(d), []);
});

test('safeWrite: sembolik bağlantı korunur, hedef dosyaya yazılır', (t) => {
  const d = tmpDir('vc-ss-');
  const real = path.join(d, 'gercek.dxf'), link = path.join(d, 'bag.dxf');
  fs.writeFileSync(real, 'R1');
  try { fs.symlinkSync(real, link); } catch { t.skip('sembolik bağlantı oluşturulamadı (Windows ayrıcalığı)'); return; }
  SS.safeWrite(fs, link, 'R2');
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.equal(fs.readFileSync(real, 'utf8'), 'R2');
  assert.equal(fs.readFileSync(real + '.bak', 'utf8'), 'R1');
});

test('safeWrite: .bak yazılamazsa (salt okunur / açık / izin yok) çizim yine kaydedilir, backupError döner', () => {
  const d = tmpDir('vc-ss-');
  const f = path.join(d, 'pano.dwg'), bak = path.join(d, 'pano.bak');
  fs.writeFileSync(f, 'V1');
  // .bak'a yeniden adlandırma kalıcı hata verir (taklit; her platformda)
  const deny = { ...fs, renameSync: (a, b) => { if (b === path.join(fs.realpathSync(d), 'pano.bak')) { const e = new Error('EPERM'); e.code = 'EPERM'; throw e; } return fs.renameSync(a, b); } };
  let r = SS.safeWrite(deny, f, 'V2');
  assert.equal(r.backup, null); assert.equal(r.backupError, 'EPERM'); assert.equal(r.atomic, true);
  assert.equal(fs.readFileSync(f, 'utf8'), 'V2');
  assert.equal(fs.existsSync(bak), false);
  assert.deepEqual(leftovers(d), []);
  // kopyalama da hata verebilir (ör. izin yok)
  const nocopy = { ...fs, copyFileSync: () => { const e = new Error('EACCES'); e.code = 'EACCES'; throw e; } };
  r = SS.safeWrite(nocopy, f, 'V3');
  assert.equal(r.backupError, 'EACCES'); assert.equal(fs.readFileSync(f, 'utf8'), 'V3');
  assert.deepEqual(leftovers(d), []);
  // başarılı yedekte backupError null
  r = SS.safeWrite(fs, f, 'V4');
  assert.equal(r.backupError, null); assert.equal(fs.readFileSync(bak, 'utf8'), 'V3');
});

test('safeWrite (Windows, gerçek dosyalar): salt okunur ve başka programda açık .bak kaydı engellemez', (t) => {
  if (!WIN) { t.skip('salt okunur hedefe yeniden adlandırma / paylaşım ihlali Windows\'a özgü'); return; }
  const d = tmpDir('vc-ss-');
  const f = path.join(d, 'pano.dwg'), bak = path.join(d, 'pano.bak');
  fs.writeFileSync(f, 'V1'); fs.writeFileSync(bak, 'ESKI-BAK');
  fs.chmodSync(bak, 0o444); // salt okunur
  try {
    const r = SS.safeWrite(fs, f, 'V2');
    assert.equal(r.backup, null); assert.ok(r.backupError);
    assert.equal(fs.readFileSync(f, 'utf8'), 'V2');
    assert.equal(fs.readFileSync(bak, 'utf8'), 'ESKI-BAK');
  } finally { fs.chmodSync(bak, 0o666); }
  const fd = fs.openSync(bak, fs.constants.O_RDONLY | SS.UV_FS_O_EXLOCK); // başka program açık tutuyor
  try {
    const r = SS.safeWrite(fs, f, 'V3');
    assert.equal(r.backup, null); assert.ok(r.backupError);
    assert.equal(fs.readFileSync(f, 'utf8'), 'V3');
  } finally { fs.closeSync(fd); }
  assert.deepEqual(leftovers(d), []);
});

// ---------------------------------------------------------------- .dwl / .dwl2
test('.dwl / .dwl2 biçimi: AutoCAD satır düzeni, Türkçe ANSI (1254), XML kaçışı', () => {
  const time = Date.UTC(2026, 11, 21, 9, 5, 7);
  const who = { user: 'Şükrü Işık', machine: 'OFİS-PC', time };
  const b = SS.formatDwl(who);
  assert.ok(b.includes(0xDE) && b.includes(0xFD)); // Ş, ı Windows-1254'te
  assert.equal(b.toString('latin1').split('\r\n').length, 4);
  const p = SS.parseDwl(b);
  assert.equal(p.user, 'Şükrü Işık'); assert.equal(p.machine, 'OFİS-PC');
  assert.equal(p.time, Math.floor(time / 1000) * 1000);
  const x = SS.formatDwl2({ user: 'a<b&"c', machine: 'M', time });
  assert.match(x, /<whohas>/); assert.match(x, /<username>a&lt;b&amp;&quot;c<\/username>/);
  assert.match(x, /<localappdatapath><\/localappdatapath>/); // kişisel klasör yolu paylaşılan klasöre yazılmaz
  const q = SS.parseDwl2(Buffer.from(x));
  assert.equal(q.user, 'a<b&"c'); assert.equal(q.machine, 'M'); assert.equal(q.time, Math.floor(time / 1000) * 1000);
  // AutoCAD'in yazdığı örnek (UTF-8 BOM'lu XML, sayısal varlık)
  const ac = SS.parseDwl2(Buffer.from('\ufeff<?xml version="1.0"?>\n<whohas><username>Ay&#351;e</username><machinename>CAD-01</machinename><datetime>Monday, December 21, 2026 10:00:00 AM</datetime></whohas>'));
  assert.equal(ac.user, 'Ayşe'); assert.equal(ac.machine, 'CAD-01'); assert.ok(Number.isFinite(ac.time));
  assert.equal(SS.parseDwl(Buffer.from('')), null);
  assert.equal(SS.parseDwl2(Buffer.from('<x/>')), null);
  assert.equal(SS.dwlPathFor('/a/pano.dwg'), '/a/pano.dwl');
  assert.equal(SS.dwl2PathFor('/a/pano.dxf'), '/a/pano.dwl2');
  const info = SS.dwlAsLockInfo({ user: 'u', machine: 'm', time });
  assert.equal(info.app, 'AutoCAD'); assert.equal(info.opened, new Date(time).toISOString());
  // VoltCAD işareti: yalnız app verilince yazılır; AutoCAD'in .dwl2'sinde yok
  assert.equal(q.app, ''); assert.equal(ac.app, '');
  const v = SS.parseDwl2(Buffer.from(SS.formatDwl2({ user: 'u', machine: 'm', time, app: 'VoltCAD' })));
  assert.equal(v.app, 'VoltCAD'); assert.equal(v.user, 'u');
});

test('.dwl tutan program VoltCAD ise dwlStatus app:"VoltCAD" der (AutoCAD sanılmaz)', () => {
  const d = tmpDir('vc-dwl-');
  const f = path.join(d, 'pano.dwg');
  const h = SS.dwlHold(fs, f, { user: 'emre', machine: 'PC1', app: 'VoltCAD' }, { platform: 'none' });
  const busy = { ...fs, renameSync: () => { const e = new Error('EBUSY'); e.code = 'EBUSY'; throw e; } };
  const s = SS.dwlStatus(busy, f); // .dwl okunabilir olsa da işaret .dwl2'den okunur
  assert.equal(s.state, 'foreign'); assert.equal(s.app, 'VoltCAD'); assert.equal(s.user, 'emre');
  SS.dwlDrop(fs, h);
  fs.writeFileSync(SS.dwlPathFor(f), SS.formatDwl({ user: 'ayse', machine: 'CAD', time: Date.now() }));
  fs.writeFileSync(SS.dwl2PathFor(f), SS.formatDwl2({ user: 'ayse', machine: 'CAD', time: Date.now() }));
  assert.equal(SS.dwlStatus(busy, f).app, '');
});

test('dwlHold: bayat .dwl/.dwl2 gizli ya da salt okunur olsa da önce silinip yazılır; yazılamazsa onError', (t) => {
  const d = tmpDir('vc-dwl-');
  const f = path.join(d, 'y.dwg');
  const me = { user: 'emre', machine: 'PC1', app: 'VoltCAD' };
  for (const mode of ['hidden', 'readonly']) {
    fs.writeFileSync(SS.dwlPathFor(f), SS.formatDwl({ user: 'eski', machine: 'CAD', time: 1 }));
    fs.writeFileSync(SS.dwl2PathFor(f), SS.formatDwl2({ user: 'eski', machine: 'CAD', time: 1 }));
    if (mode === 'hidden') {
      if (!WIN) continue;
      execFileSync('attrib', ['+h', SS.dwlPathFor(f)]); execFileSync('attrib', ['+h', SS.dwl2PathFor(f)]);
    } else { fs.chmodSync(SS.dwlPathFor(f), 0o444); fs.chmodSync(SS.dwl2PathFor(f), 0o444); }
    const h = SS.dwlHold(fs, f, me);
    assert.ok(h, mode);
    assert.match(fs.readFileSync(SS.dwl2PathFor(f), 'utf8'), /<username>emre<\/username>/, mode);
    assert.match(fs.readFileSync(SS.dwl2PathFor(f), 'utf8'), /<application>VoltCAD<\/application>/, mode);
    SS.dwlDrop(fs, h);
    assert.equal(fs.existsSync(SS.dwlPathFor(f)), false, mode);
  }
  let err = null;
  const ro = { ...fs, writeFileSync: () => { const e = new Error('EROFS'); e.code = 'EROFS'; throw e; } };
  assert.equal(SS.dwlHold(ro, f, me, { onError: (e) => { err = e.code; } }), null);
  assert.equal(err, 'EROFS');
  if (!WIN) t.diagnostic('gizli dosya denemesi yalnız Windows\'ta');
});

test('.dwl tut / bırak; bayat .dwl (kimse tutmuyor) → stale; kendi kilidimiz → mine', () => {
  const d = tmpDir('vc-dwl-');
  const f = path.join(d, 'pano.dwg');
  fs.writeFileSync(f, 'X');
  assert.deepEqual(SS.dwlStatus(fs, f), { state: 'none' });
  const me = { user: 'emre', machine: 'PC1' };
  const h = SS.dwlHold(fs, f, me);
  assert.ok(h && fs.existsSync(h.dwl) && fs.existsSync(h.dwl2));
  assert.equal(SS.dwlStatus(fs, f, { isOwn: (p) => p === h.dwl }).state, 'mine');
  if (WIN) {
    assert.notEqual(h.fd, null); // Windows: dışlayıcı tutulur — AutoCAD silemez
    const s = SS.dwlStatus(fs, f); // başka bir program gözüyle
    assert.equal(s.state, 'foreign');
    assert.equal(s.user, 'emre'); assert.equal(s.machine, 'PC1'); // .dwl okunamaz → .dwl2'den
  }
  SS.dwlDrop(fs, h);
  assert.equal(fs.existsSync(h.dwl), false); assert.equal(fs.existsSync(h.dwl2), false);
  // AutoCAD çöktü: .dwl kaldı ama kimse tutmuyor
  fs.writeFileSync(SS.dwlPathFor(f), SS.formatDwl({ user: 'ali', machine: 'CAD', time: Date.now() }));
  const st = SS.dwlStatus(fs, f);
  assert.equal(st.state, 'stale'); assert.equal(st.user, 'ali');
  assert.ok(fs.existsSync(SS.dwlPathFor(f))); // sorgu yan etkisiz: dosya yerinde
  assert.deepEqual(leftovers(d), []);
});

test('.dwl başka program tarafından tutuluyor (paylaşım ihlali) → foreign', () => {
  const d = tmpDir('vc-dwl-');
  const f = path.join(d, 'pano.dwg');
  fs.writeFileSync(SS.dwlPathFor(f), SS.formatDwl({ user: 'ayse', machine: 'CAD-01', time: Date.now() }));
  const busy = { ...fs, renameSync: () => { const e = new Error('EBUSY'); e.code = 'EBUSY'; throw e; } };
  const s = SS.dwlStatus(busy, f);
  assert.equal(s.state, 'foreign'); assert.equal(s.user, 'ayse'); assert.equal(s.machine, 'CAD-01');
});

// ---------------------------------------------------------------- .sv$ deposu
test('.sv$ deposu: yaz / listele / oku / kaldır; önceki oturumun dosyası own:false; geçersiz ad reddedilir', () => {
  const root = path.join(tmpDir('vc-sv-'), 'autosave');
  let now = 1000;
  const A = IPC.createAutosaveStore({ fs, root, now: () => now });
  const w = A.write({ key: 'abc123def456', name: 'pano.dwg', path: 'C:/proje/pano.dwg', bytes: new TextEncoder().encode('{"format":"voltcad"}') });
  assert.equal(w.file, 'pano_abc123def456.sv$');
  assert.ok(fs.existsSync(path.join(root, w.file)));
  now = 2000;
  A.write({ key: 'abc123def456', name: 'yeni ad.dxf', path: null, bytes: new Uint8Array([1, 2, 3]) }); // yeniden adlandırıldı
  assert.equal(fs.existsSync(path.join(root, w.file)), false);
  let L = A.list();
  assert.equal(L.length, 1); assert.equal(L[0].file, 'yeni ad_abc123def456.sv$'); assert.equal(L[0].own, true); assert.equal(L[0].time, 2000); assert.equal(L[0].size, 3);
  // yeni süreç (program yeniden açıldı): dosya önceki oturumun
  const B = IPC.createAutosaveStore({ fs, root });
  L = B.list();
  assert.equal(L[0].own, false); assert.equal(L[0].name, 'yeni ad.dxf');
  const r = B.read({ file: L[0].file });
  assert.deepEqual([...r.bytes], [1, 2, 3]); assert.equal(r.name, 'yeni ad.dxf');
  for (const bad of ['../x.sv$', 'a/b.sv$', 'x.dwg', '', 'C:\\x.sv$']) assert.throws(() => B.read({ file: bad }));
  assert.throws(() => A.write({ key: 'KISA', name: 'x', bytes: new Uint8Array([1]) }));
  assert.throws(() => A.write({ key: 'abcdef123456', name: 'x', bytes: new Uint8Array(0) }));
  // ad temizliği: ayırıcı / denetim / $ karakteri dosya adına geçmez
  assert.equal(IPC.safeBase('..\\..\\kötü:ad$.dwg'), 'kötü_ad_');
  assert.equal(IPC.safeBase(''), 'Drawing1');
  // normal kapanış: kendi dosyaları silinir; başkasınınki kalır
  A.write({ key: 'zzzzzz111111', name: 'b.dxf', bytes: new Uint8Array([9]) });
  assert.equal(A.list().length, 2);
  A.cleanupOwn();
  assert.equal(A.list().length, 0);
  B.write({ key: 'yyyyyy222222', name: 'c.dxf', bytes: new Uint8Array([9]) });
  B.remove({ key: 'yyyyyy222222' });
  assert.equal(B.list().length, 0);
  B.write({ key: 'yyyyyy333333', name: 'd.dxf', bytes: new Uint8Array([9]) });
  B.discard({ file: 'd_yyyyyy333333.sv$' });
  assert.deepEqual(fs.readdirSync(root), []);
});

test('savesafe IPC ad alanı: hub ile yüklenir, şema dışı yük reddedilir, kapanışta (quit) kendi .sv$ silinir', async () => {
  const ud = tmpDir('vc-svipc-');
  const handlers = {}, appEv = {};
  const hub = createHub({ handle: (n, f) => { handlers[n] = f; } }, { userData: () => ud, app: { on: (e, f) => { appEv[e] = f; } } }, { log: () => {}, isTrustedSender: () => true });
  assert.ok(hub.loadDir(path.join(HERE, '..', 'electron', 'ipc')).includes('savesafe'));
  assert.deepEqual(hub.methods('savesafe').sort(), ['closeWindow', 'discard', 'info', 'list', 'read', 'remove', 'write']);
  hub.attach();
  const call = (m, p) => handlers['vc:call']({}, 'savesafe', m, p);
  const info = await call('info', null);
  assert.equal(info.value.dir, path.join(ud, 'autosave')); assert.equal(info.value.ext, '.sv$');
  assert.equal((await call('write', { key: '../../x', name: 'a', bytes: new Uint8Array([1]) })).code, 'SCHEMA');
  assert.equal((await call('write', { key: 'abcdef123456', name: 'a', bytes: 'metin' })).code, 'SCHEMA');
  assert.equal((await call('read', { file: '../../etc/passwd' })).ok, false);
  assert.equal((await call('write', { key: 'abcdef123456', name: 'pano.dwg', path: null, bytes: new Uint8Array([7]) })).ok, true);
  assert.equal((await call('list', null)).value.length, 1);
  appEv.quit();
  assert.equal((await call('list', null)).value.length, 0);
});

// ---------------------------------------------------------------- oluşturucu mantığı
test('Çizim Kurtarma Yöneticisi açılışta aynı .sv$ listesi için yalnız bir kez kendiliğinden açılır', () => {
  const rows = recoveryRows([{ file: 'a_1.sv$', name: 'a.dwg', time: 100, size: 1, own: false }]);
  let seen = parseSeen(null); // ilk açılış (localStorage boş)
  assert.equal(shouldAutoOpen(rows, seen), true);
  seen = parseSeen(JSON.stringify(seenAfterShow(rows)));
  assert.equal(shouldAutoOpen(rows, seen), false); // sonraki açılış: aynı dosya → açılmaz
  assert.equal(shouldAutoOpen(rows, new Set(seen)), false);
  // yeni bir çökme: yeni .sv$ → yeniden açılır
  const rows2 = recoveryRows([{ file: 'b_2.sv$', name: 'b.dwg', time: 300, own: false }, { file: 'a_1.sv$', name: 'a.dwg', time: 100, own: false }]);
  assert.equal(shouldAutoOpen(rows2, seen), true);
  // aynı ad ama yeniden yazılmış (zaman farklı) → yeni sayılır
  assert.equal(shouldAutoOpen(recoveryRows([{ file: 'a_1.sv$', time: 500, own: false }]), seen), true);
  // silinen dosyalar saklanan listeden düşer
  assert.deepEqual(seenAfterShow(recoveryRows([{ file: 'b_2.sv$', time: 300, own: false }])), ['b_2.sv$|300']);
  assert.equal(shouldAutoOpen([], []), false);
  assert.deepEqual(parseSeen('bozuk{'), []); assert.deepEqual(parseSeen('[1,"x"]'), ['x']);
});

test('SAVETIME: sayaç ilk değişiklikte başlar, her otomatik kayıttan sonra yeniden; 0 kapalı', () => {
  const m = 60000;
  assert.equal(SAVETIME_DEFAULT, 10); // AutoCAD varsayılanı
  assert.equal(autosaveDue({ dirty: false, dirtySince: 0, now: 99 * m }), false);
  assert.equal(autosaveDue({ dirty: true, dirtySince: 0, now: 9 * m }), false);
  assert.equal(autosaveDue({ dirty: true, dirtySince: 0, now: 10 * m }), true);
  assert.equal(autosaveDue({ dirty: true, dirtySince: 0, lastWrite: 10 * m, now: 15 * m }), false);
  assert.equal(autosaveDue({ dirty: true, dirtySince: 0, lastWrite: 10 * m, now: 20 * m }), true);
  assert.equal(autosaveDue({ dirty: true, dirtySince: 0, now: 99 * m, minutes: 0 }), false);
  assert.equal(autosaveDue({ dirty: true, dirtySince: null, now: 99 * m }), false);
  assert.equal(autosaveDue({ dirty: true, dirtySince: 0, now: 2 * m, minutes: 2 }), true);
  assert.match(newSessionKey(), /^[a-z0-9]{12}$/);
  assert.notEqual(newSessionKey(), newSessionKey());
});

test('kurtarma paneli satırları: yalnız önceki oturumlar, yeniden eskiye; kurtarılan ad', () => {
  const rows = recoveryRows([
    { file: 'a_1.sv$', name: 'a.dwg', path: 'C:/a.dwg', time: 100, size: 2048, own: false },
    { file: 'b_1.sv$', name: 'b.dxf', time: 300, size: 10, own: true },
    { file: 'c_1.sv$', name: 'c.dxf', time: 200, size: 5 * 1048576, own: false },
    null, { name: 'dosyasız' },
  ]);
  assert.deepEqual(rows.map((r) => r.file), ['c_1.sv$', 'a_1.sv$']);
  assert.equal(rows[1].path, 'C:/a.dwg');
  assert.equal(recoveryRows([{ file: 'b', own: true, time: 1 }], { includeOwn: true }).length, 1);
  assert.deepEqual(recoveryRows(null), []);
  assert.equal(recoveredName('C:/proje/pano.dwg'), 'pano_kurtarilan.vcad');
  assert.equal(recoveredName('x.sv$'), 'x_kurtarilan.vcad');
  assert.equal(fmtSize(2048), '2 KB');
});

// ---------------------------------------------------------------- ana süreç bütünleşmesi
function loadMain(tmp) {
  const handlers = {}, appEvents = {};
  const ctl = { opened: null, chosen: null, msgResponse: 1, msgs: [] };
  const sent = [];
  const fakeWin = { loadURL() {}, on() {}, isDestroyed: () => false, setTitle() {}, isMinimized: () => false, webContents: { on() {}, setWindowOpenHandler() {}, send: (...a) => sent.push(a) } };
  const fake = {
    app: { isPackaged: false, getPath: () => path.join(tmp, 'userData'), requestSingleInstanceLock: () => true, quit() {}, on: (ev, f) => { appEvents[ev] = f; }, whenReady: () => Promise.resolve() },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    ipcMain: { handle: appIpc(handlers, () => fakeWin.webContents), on() {} },
    dialog: {
      showSaveDialog: async () => (ctl.chosen ? { canceled: false, filePath: ctl.chosen } : { canceled: true }),
      showOpenDialog: async () => (ctl.opened ? { canceled: false, filePaths: [ctl.opened] } : { canceled: true, filePaths: [] }),
      showMessageBox: async (_w, o) => { ctl.msgs.push(o); return { response: ctl.msgResponse }; }, showErrorBox() {},
    },
    BrowserWindow: function () { return fakeWin; }, shell: {}, Menu: { setApplicationMenu() {} }, net: {},
  };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'electron' ? fake : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../electron/main.cjs')];
  try { require('../electron/main.cjs'); } finally { Module._load = orig; }
  const open = async (p) => { ctl.opened = p; return handlers['open-file']({}, null); };
  return { handlers, appEvents, ctl, open, sent };
}

test('main.cjs: save-file .bak + atomik; backup:false yedeklemez; kilitle .dwl/.dwl2 yazılır, bırakınca silinir', async () => {
  const tmp = tmpDir('vc-ssmain-');
  const M = loadMain(tmp);
  await wait(10);
  const H = M.handlers;
  const f = path.join(tmp, 'pano.dxf');
  fs.writeFileSync(f, 'ESKI');
  await M.open(f);
  assert.equal(await H['save-file']({}, { path: f, data: 'YENI' }), f);
  assert.equal(fs.readFileSync(f, 'utf8'), 'YENI');
  assert.equal(fs.readFileSync(f + '.bak', 'utf8'), 'ESKI');
  assert.equal(await H['save-file']({}, { path: f, data: 'UC', backup: false }), f);
  assert.equal(fs.readFileSync(f + '.bak', 'utf8'), 'ESKI');
  assert.deepEqual(leftovers(tmp), []);
  const a = await H['lock-acquire']({}, f);
  assert.equal(a.status, 'acquired');
  const dwl = path.join(tmp, 'pano.dwl');
  assert.ok(fs.existsSync(dwl)); assert.ok(fs.existsSync(dwl + '2'));
  assert.match(fs.readFileSync(dwl + '2', 'utf8'), new RegExp(`<machinename>${os.hostname()}</machinename>`));
  const q = await H['lock-query']({}, f);
  assert.equal(q.state, 'mine'); assert.equal(q.autocad, null); // kendi .dwl'miz AutoCAD kilidi sayılmaz
  // kendi kilidimizle kayıt soru sormaz
  assert.equal(await H['save-file']({}, { path: f, data: 'DORT' }), f);
  assert.equal(M.ctl.msgs.length, 0);
  assert.equal(await H['lock-release']({}, f), true);
  assert.equal(fs.existsSync(dwl), false); assert.equal(fs.existsSync(dwl + '2'), false);
  // çıkışta tutulan .dwl'ler de bırakılır
  await H['lock-acquire']({}, f);
  assert.ok(fs.existsSync(dwl));
  M.appEvents['will-quit']();
  assert.equal(fs.existsSync(dwl), false);
  assert.equal(fs.existsSync(f + '.vclock'), false);
});

test('main.cjs: kayıt penceresinde uzantı yazılmadıysa (Linux) eklenir; o ad varsa üzerine yazma sorulur', async () => {
  const tmp = tmpDir('vc-ssext-'); const M = loadMain(tmp); await wait(10);
  const save = () => M.handlers['save-file']({}, { defaultName: 'plan.dxf', data: 'YENI', filters: [{ name: 'DXF', extensions: ['dxf'] }] });
  M.ctl.chosen = path.join(tmp, 'plan');
  assert.equal(await save(), path.join(tmp, 'plan.dxf')); assert.equal(M.ctl.msgs.length, 0);
  fs.writeFileSync(path.join(tmp, 'plan.dxf'), 'ESKI');
  assert.equal(await save(), null); assert.equal(M.ctl.msgs.length, 1); assert.equal(fs.readFileSync(path.join(tmp, 'plan.dxf'), 'utf8'), 'ESKI');
});

test('main.cjs: AutoCAD\'in açık tuttuğu .dwl → kilit "locked/autocad", kayıt "Farklı kaydet" sorusuyla korunur', async (t) => {
  if (!WIN) { t.skip('paylaşım ihlali (dışlayıcı açma) yalnız Windows\'ta sınanabilir'); return; }
  const tmp = tmpDir('vc-ssac-');
  const M = loadMain(tmp);
  await wait(10);
  const H = M.handlers;
  const f = path.join(tmp, 'kat.dxf');
  fs.writeFileSync(f, 'X');
  await M.open(f);
  // AutoCAD taklidi: .dwl yazılır ve paylaşımsız açık tutulur
  const other = holdAsAutocad(f, { user: 'ayse', machine: 'CAD-01', time: Date.now() });
  try {
    const r = await H['lock-acquire']({}, f);
    assert.equal(r.status, 'locked'); assert.equal(r.state, 'foreign'); assert.equal(r.reason, 'autocad');
    assert.match(r.desc, /ayse \(CAD-01\)/);
    assert.equal(fs.existsSync(f + '.vclock'), false);
    const q = await H['lock-query']({}, f);
    assert.match(q.autocad.desc, /ayse/);
    M.ctl.msgResponse = 1; // İptal
    assert.equal(await H['save-file']({}, { path: f, data: 'EZME' }), null);
    assert.equal(fs.readFileSync(f, 'utf8'), 'X');
    assert.match(M.ctl.msgs[0].detail, /ayse/);
    assert.match(M.ctl.msgs[0].detail, /AutoCAD/); assert.doesNotMatch(M.ctl.msgs[0].detail, /DOSYAKILIDI/); // devral önerilmez
    // AutoCAD'in kilidi zorla da devralınamaz (AutoCAD gibi): kilit alınmaz, .dwl'ye dokunulmaz
    const r2 = await H['lock-acquire']({}, f, { force: true });
    assert.equal(r2.status, 'locked'); assert.equal(r2.reason, 'autocad');
    assert.equal(fs.existsSync(f + '.vclock'), false);
    assert.ok(fs.existsSync(SS.dwlPathFor(f))); // başkasının .dwl'si silinmez
    // soru: yalnız "Salt okunur aç"
    const lp = lockPrompt(r2, 'kat.dxf');
    assert.deepEqual(lp.choices.map((c) => c.key), ['readonly']);
  } finally { SS.dwlDrop(fs, other); }
  // AutoCAD kapandı: kilit alınır, VoltCAD'in kendi .dwl'si yazılır
  const r3 = await H['lock-acquire']({}, f);
  assert.equal(r3.status, 'acquired'); assert.equal(r3.dwl, true);
  await H['lock-release']({}, f);
});

test('main.cjs: iki VoltCAD aynı çizimde — ikinciye VoltCAD kilidi gösterilir (AutoCAD değil)', async (t) => {
  if (!WIN) { t.skip('.dwl dışlayıcı tutma yalnız Windows\'ta'); return; }
  const tmp = tmpDir('vc-ss2v-');
  const A = loadMain(tmp);
  const B = loadMain(tmp);
  await wait(10);
  const f = path.join(tmp, 'ortak.dxf');
  fs.writeFileSync(f, 'X');
  await A.open(f); await B.open(f);
  const a = await A.handlers['lock-acquire']({}, f);
  assert.equal(a.status, 'acquired'); assert.equal(a.dwl, true);
  try {
    const b = await B.handlers['lock-acquire']({}, f);
    assert.equal(b.status, 'locked'); assert.equal(b.state, 'foreign');
    assert.notEqual(b.reason, 'autocad');
    assert.equal(b.info.app, 'VoltCAD'); assert.ok(b.info.session); // oturum / kalp atışı bilgisi görünür
    assert.deepEqual(lockPrompt(b, 'ortak.dxf').choices.map((c) => c.key).sort(), ['readonly', 'takeover']);
    const q = await B.handlers['lock-query']({}, f);
    assert.equal(q.state, 'foreign'); assert.equal(q.autocad, null); // WHOHAS'ta sahte "AutoCAD (.dwl)" satırı yok
    // kayıt: VoltCAD kilidi sorusu (DOSYAKILIDI ile devral önerisi)
    B.ctl.msgResponse = 1;
    assert.equal(await B.handlers['save-file']({}, { path: f, data: 'EZME' }), null);
    assert.match(B.ctl.msgs[0].detail, /DOSYAKILIDI/);
    // B kilidi devralır: A'nın .dwl'si AutoCAD sayılmadığı için kayıt engellenmez
    const b2 = await B.handlers['lock-acquire']({}, f, { force: true });
    assert.equal(b2.status, 'acquired');
    B.ctl.msgs.length = 0;
    assert.equal(await B.handlers['save-file']({}, { path: f, data: 'B' }), f);
    assert.equal(B.ctl.msgs.length, 0);
    await B.handlers['lock-release']({}, f);
  } finally { A.appEvents['will-quit'](); B.appEvents['will-quit'](); }
  assert.equal(fs.existsSync(SS.dwlPathFor(f)), false);
});

test('main.cjs: .bak alınamazsa kayıt yapılır ve oluşturucuya "backup-failed" uyarısı gider', async (t) => {
  if (!WIN) { t.skip('salt okunur .bak üzerine yeniden adlandırma yalnız Windows\'ta başarısız olur'); return; }
  const tmp = tmpDir('vc-ssbk-');
  const M = loadMain(tmp);
  await wait(10);
  const f = path.join(tmp, 'pano.dxf'), bak = f + '.bak';
  fs.writeFileSync(f, 'V1'); fs.writeFileSync(bak, 'B0'); fs.chmodSync(bak, 0o444);
  try {
    await M.open(f);
    assert.equal(await M.handlers['save-file']({}, { path: f, data: 'V2' }), f);
    assert.equal(fs.readFileSync(f, 'utf8'), 'V2');
    const ev = M.sent.find(([ch, e]) => ch === 'file-event' && e.kind === 'backup-failed');
    assert.ok(ev); assert.equal(ev[1].bak, bak); assert.ok(ev[1].error);
  } finally { fs.chmodSync(bak, 0o666); }
});
