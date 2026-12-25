// pwa-dosya (Dalga 4C): platform dosya katmanı — yetenek matrisi, FSA "Kaydet" aynı dosyaya, iOS Paylaş sayfası,
// rızalı son dosyalar (K-M8), paylaşım hedefi (manifest + SW POST alıcısı), masaüstü yolunun korunması.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  detectFileCaps, chooseOpenBackend, chooseSaveBackend, capabilityRows, normalizeExts, acceptAttr, pickerTypes, mimeForName, extOfName,
  isAbort, ensureWritable, writeToHandle, createFileService, recentEligible, addRecent, sanitizeRecent, recentKey, createRecentStore,
  opfsBlobs, shareTargetCount, stripShareParam, sharedFileName, SHARE_TARGET_MANIFEST, shareTargetSwSource, SHARE_CACHE,
  SHARE_MAX_FILES, RECENT_MAX, RECENT_MAX_FILE, consentOn, snapshotBytes, hasCreateWritable, sniffDrawingExt,
} from '../src/platform/files.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const abortErr = () => Object.assign(new Error('iptal'), { name: 'AbortError' });

// ------------------------------------------------------------------ yetenek matrisi

class FakeFileHandle { createWritable() {} }
const chromiumWin = () => { const w = { isSecureContext: true, showOpenFilePicker() {}, showSaveFilePicker() {}, launchQueue: {}, caches: {}, FileSystemFileHandle: FakeFileHandle }; w.top = w; w.self = w; return w; };
const nav = (o = {}) => ({ share: async () => {}, canShare: () => true, storage: { getDirectory: async () => ({}) }, ...o });

test('yetenek matrisi: Electron / FSA / input+download / Web Share doğru seçilir', () => {
  // Electron: her zaman masaüstü pencereleri (main.js desktop yolu)
  const el = detectFileCaps({ desktop: true, win: chromiumWin(), nav: nav() });
  assert.equal(chooseOpenBackend(el), 'electron');
  assert.equal(chooseSaveBackend(el), 'electron');
  // Masaüstü Chromium (Chrome/Edge): FSA
  const cr = detectFileCaps({ win: chromiumWin(), nav: nav() });
  assert.equal(chooseOpenBackend(cr), 'fsa');
  assert.equal(chooseSaveBackend(cr), 'fsa');
  assert.equal(chooseSaveBackend(cr, { prefer: 'share' }), 'share', 'PAYLAS komutu paylaşımı tercih eder');
  // Firefox / masaüstü Safari: FSA yok, paylaşım yok → input + indirme
  const ff = detectFileCaps({ win: { isSecureContext: true }, nav: {} });
  assert.equal(chooseOpenBackend(ff), 'input');
  assert.equal(chooseSaveBackend(ff), 'download');
  // iOS Safari / ana ekran uygulaması: FSA yok, dosya paylaşımı var → Paylaş sayfası
  const ios = detectFileCaps({ win: { isSecureContext: true }, nav: nav({ storage: {} }), ios: true });
  assert.equal(chooseOpenBackend(ios), 'input');
  assert.equal(chooseSaveBackend(ios), 'share');
  // iOS ama canShare yok (eski sürüm) → indirme
  assert.equal(chooseSaveBackend(detectFileCaps({ win: { isSecureContext: true }, nav: { share() {} }, ios: true })), 'download');
  // Android Chrome: showOpenFilePicker var, showSaveFilePicker yok → açma FSA, kaydetme indirme (iOS değil)
  const an = chromiumWin(); delete an.showSaveFilePicker;
  const and = detectFileCaps({ win: an, nav: nav() });
  assert.equal(chooseOpenBackend(and), 'fsa');
  assert.equal(chooseSaveBackend(and), 'download');
});

test('yetenek matrisi: güvensiz bağlam ve kökenler arası çerçevede FSA/paylaşım kapalı', () => {
  const w = chromiumWin(); w.isSecureContext = false;
  const c = detectFileCaps({ win: w, nav: nav() });
  assert.equal(c.fsaOpen, false); assert.equal(c.fsaSave, false); assert.equal(c.canShareFiles, false); assert.equal(c.opfs, false);
  const f = chromiumWin();
  Object.defineProperty(f, 'top', { get() { throw new Error('SecurityError'); } });
  const cf = detectFileCaps({ win: f, nav: nav() });
  assert.equal(cf.fsaOpen, false); assert.equal(chooseOpenBackend(cf), 'input');
  assert.deepEqual(capabilityRows(detectFileCaps({ win: chromiumWin(), nav: nav() })).map((r) => r.key), ['fsaOpen', 'fsaSave', 'canShareFiles', 'launchQueue', 'opfs', 'caches']);
  assert.ok(capabilityRows(detectFileCaps({ win: chromiumWin(), nav: nav() })).every((r) => r.ok));
});

test('yetenek matrisi: OPFS var ama createWritable yok (eski Safari/WebKit) → son dosyalar kapalı', () => {
  const w = chromiumWin();
  w.FileSystemFileHandle = class { createSyncAccessHandle() {} }; // yalnız işçide eşzamanlı erişim
  assert.equal(detectFileCaps({ win: w, nav: nav() }).opfs, false);
  delete w.FileSystemFileHandle;
  assert.equal(detectFileCaps({ win: w, nav: nav() }).opfs, false, 'FileSystemFileHandle hiç yok');
  assert.equal(hasCreateWritable({ FileSystemFileHandle: FakeFileHandle }), true);
  assert.equal(hasCreateWritable(null), false);
  assert.equal(detectFileCaps({ win: chromiumWin(), nav: nav() }).opfs, true);
});

test('uzantı / MIME / seçici türleri', () => {
  assert.deepEqual(normalizeExts('.DXF, dwg,*.vcad,,bad ext'), ['dxf', 'dwg', 'vcad']);
  assert.deepEqual(normalizeExts([{ name: 'A', extensions: ['csv', 'txt'] }, 'lsp']), ['csv', 'txt', 'lsp']);
  assert.equal(acceptAttr(['dxf', 'dwg']), '.dxf,.dwg');
  assert.equal(extOfName('Proje.Son.VCAD'), 'vcad');
  assert.equal(mimeForName('a.dxf'), 'application/dxf');
  assert.equal(mimeForName('a.xyz'), 'application/octet-stream');
  assert.deepEqual(pickerTypes([{ name: 'DXF (AutoCAD 2004)', extensions: ['dxf'] }]), [{ description: 'DXF (AutoCAD 2004)', accept: { 'application/dxf': ['.dxf'] } }]);
  const tp = pickerTypes(['dwg', 'dxf', 'vcad', 'lsp', 'scr']);
  assert.equal(tp.length, 1);
  assert.deepEqual(tp[0].accept, { 'application/acad': ['.dwg'], 'application/dxf': ['.dxf'], 'application/x-voltcad': ['.vcad'], 'text/plain': ['.lsp', '.scr'] });
  assert.deepEqual(pickerTypes([]), []);
  assert.ok(isAbort(abortErr())); assert.ok(!isAbort(new Error('x'))); assert.ok(!isAbort(null));
});

// ------------------------------------------------------------------ FSA: aç / kaydet

function fakeHandle(name, { perm = 'granted', fail = false } = {}) {
  const h = {
    name, writes: [], perm, requested: 0,
    async queryPermission() { return h.perm; },
    async requestPermission() { h.requested++; return h.perm; },
    async createWritable() {
      const chunks = [];
      return { async write(d) { if (fail) throw new Error('disk dolu'); chunks.push(d); }, async close() { h.writes.push(chunks.slice()); }, async abort() { h.aborted = true; } };
    },
    async getFile() { return new File(['0\nSECTION'], name); },
  };
  return h;
}
function fsaEnv(over = {}) {
  const calls = { save: [], open: [], download: [] };
  const handles = [];
  const win = {
    async showSaveFilePicker(o) { calls.save.push(o); if (over.saveError) throw over.saveError(); const h = fakeHandle(o.suggestedName, over.handle); handles.push(h); return h; },
    async showOpenFilePicker(o) { calls.open.push(o); if (over.openError) throw over.openError(); return [fakeHandle('cizim.dxf')]; },
  };
  const caps = { fsaOpen: true, fsaSave: true, ...over.caps };
  const svc = createFileService({ caps, win, nav: over.nav || {}, download: (...a) => calls.download.push(a) });
  return { svc, calls, handles };
}

test('Chromium: FSA "Kaydet" aynı dosyaya yazar; "Farklı kaydet" yeniden sorar; yeni çizimde unutulur', async () => {
  const { svc, calls, handles } = fsaEnv();
  const r1 = await svc.save({ name: 'ofis_rev.dxf', data: 'v1', key: 'dxf', reuse: true, filters: [{ name: 'DXF', extensions: ['dxf'] }] });
  assert.deepEqual(r1, { how: 'fsa', name: 'ofis_rev.dxf' });
  assert.equal(calls.save.length, 1);
  assert.equal(calls.save[0].suggestedName, 'ofis_rev.dxf');
  assert.deepEqual(calls.save[0].types, [{ description: 'DXF', accept: { 'application/dxf': ['.dxf'] } }]);
  const r2 = await svc.save({ name: 'ofis_rev.dxf', data: 'v2', key: 'dxf', reuse: true });
  assert.equal(r2.how, 'fsa');
  assert.equal(calls.save.length, 1, 'ikinci Kaydet diyalog açmaz');
  assert.equal(handles.length, 1);
  assert.equal(handles[0].writes.length, 2, 'aynı tutamağa iki kez yazıldı');
  assert.equal(await handles[0].writes[1][0].text(), 'v2');
  assert.equal(svc.savedName('dxf'), 'ofis_rev.dxf');
  // Farklı kaydet: reuse=false → yeni seçici
  await svc.save({ name: 'ofis_rev.dxf', data: 'v3', key: 'dxf', reuse: false });
  assert.equal(calls.save.length, 2);
  // yeni çizim açıldı → unut
  svc.forget();
  await svc.save({ name: 'yeni_rev.dxf', data: 'v4', key: 'dxf', reuse: true });
  assert.equal(calls.save.length, 3);
  assert.equal(calls.download.length, 0);
  // anahtarsız kayıt (ör. SVG/PNG/.vcad dışa aktarma) her seferinde sorar ve tutamağı saklamaz
  await svc.save({ name: 'a.svg', data: '<svg/>' }); await svc.save({ name: 'a.svg', data: '<svg/>' });
  assert.equal(calls.save.length, 5);
});

test('FSA: iptal → null; izin geri alındıysa yeniden sorar; seçici açılamazsa indirmeye düşer; yazma hatası fırlatır', async () => {
  const a = fsaEnv({ saveError: abortErr });
  assert.equal(await a.svc.save({ name: 'x.dxf', data: 'x', key: 'dxf', reuse: true }), null);
  assert.equal(a.calls.download.length, 0, 'iptalde indirme yok');

  const b = fsaEnv();
  await b.svc.save({ name: 'x.dxf', data: 'x', key: 'dxf', reuse: true });
  b.handles[0].perm = 'denied';
  await b.svc.save({ name: 'x.dxf', data: 'y', key: 'dxf', reuse: true });
  assert.equal(b.calls.save.length, 2, 'izin yoksa yeni seçici');
  assert.equal(b.handles[0].requested, 1);

  const c = fsaEnv({ saveError: () => Object.assign(new Error('jest yok'), { name: 'SecurityError' }) });
  const rc = await c.svc.save({ name: 'x.png', data: new Uint8Array([1]) });
  assert.equal(rc.how, 'download'); assert.equal(rc.fallback, true);
  assert.equal(c.calls.download.length, 1);
  assert.equal(c.calls.download[0][2], 'image/png');

  const d = fsaEnv({ handle: { fail: true } });
  await assert.rejects(d.svc.save({ name: 'x.dxf', data: 'x' }), /disk dolu/);
  assert.equal(d.handles[0].aborted, true, 'yarım yazım iptal edilir');
});

test('ensureWritable / writeToHandle', async () => {
  assert.equal(await ensureWritable(null), false);
  assert.equal(await ensureWritable(fakeHandle('a', { perm: 'granted' })), true);
  const p = fakeHandle('a', { perm: 'prompt' }); p.requestPermission = async () => 'granted';
  assert.equal(await ensureWritable(p), true);
  assert.equal(await ensureWritable({}), true, 'izin API\'si olmayan tutamak');
  const h = fakeHandle('b');
  await writeToHandle(h, 'abc');
  assert.deepEqual(h.writes, [['abc']]);
});

test('Aç: FSA seçici dosya + tutamak döndürür; iptal → null; seçicisiz arka uç → undefined (input yolu)', async () => {
  const { svc, calls } = fsaEnv();
  const r = await svc.pickOpen();
  assert.equal(r.file.name, 'cizim.dxf');
  assert.equal(r.handle.name, 'cizim.dxf');
  assert.equal(calls.open[0].multiple, false);
  assert.deepEqual(Object.values(calls.open[0].types[0].accept).flat(), ['.dwg', '.dxf', '.vcad']);
  assert.equal(await fsaEnv({ openError: abortErr }).svc.pickOpen(), null);
  await assert.rejects(fsaEnv({ openError: () => new Error('başka') }).svc.pickOpen(), /başka/);
  assert.equal(await fsaEnv({ caps: { fsaOpen: false } }).svc.pickOpen(), undefined);
  assert.equal(await createFileService({ caps: { desktop: true } }).pickOpen(), undefined, 'Electron: main.js desktop yolu');
});

test('Aç: index.html #fileInput accept listesi FSA seçicisine aynen geçer (PDF/LSP/CSV/görüntü de seçilebilir)', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const accept = /id="fileInput"[^>]*accept="([^"]+)"/.exec(html)[1];
  const { svc, calls } = fsaEnv();
  await svc.pickOpen({ accept });
  const got = calls.open[0].types.flatMap((ty) => Object.values(ty.accept).flat()).sort();
  assert.deepEqual(got, accept.split(',').map((s) => s.trim().toLowerCase()).sort());
  assert.equal(calls.open[0].excludeAcceptAllOption, false, '"Tüm dosyalar" seçeneği kalır');
});

// ------------------------------------------------------------------ iOS: Paylaş sayfası

function shareEnv(shareImpl, { canShare = () => true, prefer = null } = {}) {
  const shared = [], downloads = [];
  const n = { canShare, share: async (p) => { shared.push(p); return shareImpl?.(p); } };
  const svc = createFileService({ caps: { ios: true, canShareFiles: true, share: true }, win: {}, nav: n, download: (...a) => downloads.push(a) });
  return { svc, shared, downloads, prefer };
}

test('iOS: kaydetme Share sheet ile yapılır (File nesnesi, ad ve tür korunur)', async () => {
  const e = shareEnv();
  const r = await e.svc.save({ name: 'pano.vcad', data: '{"format":"voltcad"}' });
  assert.deepEqual(r, { how: 'share', name: 'pano.vcad' });
  assert.equal(e.shared.length, 1);
  const f = e.shared[0].files[0];
  assert.ok(f instanceof File);
  assert.equal(f.name, 'pano.vcad');
  assert.equal(f.type, 'application/x-voltcad');
  assert.equal(await f.text(), '{"format":"voltcad"}');
  assert.equal(e.downloads.length, 0);
});

test('iOS: paylaşım iptali → null; reddedilirse indirmeye düşer; PAYLAS (prefer) desteklenmiyorsa hata', async () => {
  assert.equal(await shareEnv(() => { throw abortErr(); }).svc.save({ name: 'a.dxf', data: 'x' }), null);
  const e = shareEnv(() => { throw Object.assign(new Error('izin yok'), { name: 'NotAllowedError' }); });
  const r = await e.svc.save({ name: 'a.dxf', data: 'x' });
  assert.equal(r.how, 'download'); assert.equal(e.downloads.length, 1);
  const u = shareEnv(null, { canShare: () => false });
  const ru = await u.svc.save({ name: 'a.dxf', data: 'x' });
  assert.equal(ru.how, 'download', 'canShare(files) false → indirme');
  assert.equal(u.shared.length, 0);
  await assert.rejects(shareEnv(null, { canShare: () => false }).svc.save({ name: 'a.dxf', data: 'x', prefer: 'share' }), (err) => err.code === 'SHARE_UNSUPPORTED');
});

test('Firefox / eski tarayıcı: indirme (mevcut <a download> yolu)', async () => {
  const downloads = [];
  const svc = createFileService({ caps: {}, win: {}, nav: {}, download: (...a) => downloads.push(a) });
  assert.equal(svc.openBackend(), 'input');
  assert.equal(svc.saveBackend(), 'download');
  const r = await svc.save({ name: 'cizim.svg', data: '<svg/>' });
  assert.deepEqual(r, { how: 'download', name: 'cizim.svg' });
  assert.deepEqual(downloads, [['cizim.svg', '<svg/>', 'image/svg+xml']]);
});

// ------------------------------------------------------------------ son dosyalar: yalnız rızayla (K-M8)

function memStores() {
  let metaV = null;
  let gate = () => null;
  const blobs = new Map();
  return {
    blobsMap: blobs,
    meta: { get: () => (metaV == null ? null : JSON.parse(JSON.stringify(metaV))), set: (v) => { metaV = v; } },
    // Gerçekçi taklit: put eşzamansızdır (OPFS gibi önce bir tur bekler) ve baytları YAZDIĞI ANDA kopyalar
    blobs: {
      async put(k, d) { await gate(); await new Promise((r) => setImmediate(r)); blobs.set(k, d instanceof ArrayBuffer ? d.slice(0) : ArrayBuffer.isView(d) ? new Uint8Array(d).slice() : d); },
      async get(k) { return blobs.get(k) ?? null; }, async del(k) { blobs.delete(k); }, async clear() { blobs.clear(); },
    },
    hold() { let release; const p = new Promise((r) => { release = r; }); gate = () => p; return () => { gate = () => null; release(); }; },
    raw: () => metaV,
  };
}

test('son dosyalar: rıza yokken (varsayılan) hiçbir şey yazılmaz', async () => {
  const m = memStores();
  const rs = createRecentStore({ meta: m.meta, blobs: m.blobs });
  assert.equal(rs.consent(), null, 'varsayılan: sorulmadı = kapalı');
  const r = await rs.remember('ofis.dxf', new Uint8Array(10));
  assert.deepEqual(r, { ok: false, reason: 'consent' });
  assert.equal(m.blobsMap.size, 0);
  assert.equal(m.raw(), null, 'meta bile yazılmadı');
  await rs.setConsent(false);
  assert.equal((await rs.remember('ofis.dxf', new Uint8Array(10))).ok, false);
  assert.equal(m.blobsMap.size, 0);
});

test('son dosyalar: rızayla kopya tutulur, açılır; rıza geri alınınca hepsi silinir', async () => {
  const m = memStores();
  let now = 1000;
  const rs = createRecentStore({ meta: m.meta, blobs: m.blobs, now: () => now++ });
  await rs.setConsent(true);
  const a = await rs.remember('ofis.dxf', new Uint8Array([1, 2, 3]));
  assert.ok(a.ok);
  assert.equal((await rs.remember('resim.png', new Uint8Array(3))).reason, 'type');
  await rs.remember('pano.vcad', new Uint8Array([9]));
  assert.deepEqual(rs.list().map((x) => x.name), ['pano.vcad', 'ofis.dxf']);
  const got = await rs.load(a.entry.key);
  assert.equal(got.name, 'ofis.dxf'); assert.deepEqual([...got.data], [1, 2, 3]);
  // aynı ad yeniden: eski kopya silinir, en üste çıkar
  await rs.remember('ofis.dxf', new Uint8Array([4]));
  assert.deepEqual(rs.list().map((x) => x.name), ['ofis.dxf', 'pano.vcad']);
  assert.equal(m.blobsMap.size, 2);
  await rs.remove(rs.list()[1].key);
  assert.equal(m.blobsMap.size, 1);
  await rs.setConsent(false);
  assert.equal(m.blobsMap.size, 0, 'rıza kapatıldı → bütün kopyalar silindi');
  assert.deepEqual(rs.list(), []);
  assert.equal(rs.consent(), false);
});

test('son dosyalar: kopya eşzamanlı alınır — tampon hemen ardından işçiye aktarılsa (ayrılsa) da sağlam kalır', async () => {
  const m = memStores();
  const rs = createRecentStore({ meta: m.meta, blobs: m.blobs });
  await rs.setConsent(true);
  const buf = new Uint8Array([10, 20, 30, 40]).buffer;
  const p = rs.remember('ofis.dxf', buf); // main.js openFile: opened() beklenmez
  structuredClone(buf, { transfer: [buf] }); // openAny → parse → postMessage(..., [buffer]) aynı tamponu ayırır
  assert.equal(buf.byteLength, 0, 'tampon ayrıldı');
  const r = await p;
  assert.ok(r.ok);
  assert.equal(r.entry.size, 4);
  const got = await rs.load(r.entry.key);
  assert.deepEqual([...new Uint8Array(got.data)], [10, 20, 30, 40], 'kopya özgün baytları taşır');
  // TypedArray görünümü (ofsetli) ve metin
  const big = new Uint8Array([0, 1, 2, 3, 4, 5]);
  assert.deepEqual([...snapshotBytes(big.subarray(2, 4))], [2, 3]);
  assert.deepEqual([...snapshotBytes('ab')], [97, 98]);
  const blob = new Blob(['x']);
  assert.equal(snapshotBytes(blob), blob, 'Blob değişmez: kopyalanmaz');
});

test('son dosyalar: yazım sürerken rıza geri alınırsa rıza kapalı kalır, kopya silinir (K-M8)', async () => {
  const m = memStores();
  const rs = createRecentStore({ meta: m.meta, blobs: m.blobs });
  await rs.setConsent(true);
  const release = m.hold();
  const p = rs.remember('buyuk.dxf', new Uint8Array(1000));
  const off = rs.setConsent(false); // kullanıcı onay kutusunu kaldırdı
  assert.equal(rs.consent(), false, 'rıza hemen kapandı');
  release();
  const r = await p; await off;
  assert.deepEqual(r, { ok: false, reason: 'consent' });
  assert.equal(rs.consent(), false, 'remember rızayı yeniden açmadı');
  assert.deepEqual(rs.list(), []);
  assert.equal(m.blobsMap.size, 0, 'yazılan kopya silindi');
  // rıza kapalıyken başlatılan remember hiç yazmaz
  assert.equal((await rs.remember('a.dxf', new Uint8Array(1))).reason, 'consent');
  assert.equal(m.blobsMap.size, 0);
});

test('son dosyalar: eş zamanlı iki remember (aç + kaydet) iki kaydı da tutar, sahipsiz kopya kalmaz', async () => {
  const m = memStores();
  let now = 1;
  const rs = createRecentStore({ meta: m.meta, blobs: m.blobs, now: () => now++ });
  await rs.setConsent(true);
  const [a, b] = await Promise.all([rs.remember('a.dxf', new Uint8Array([1])), rs.remember('b.dwg', new Uint8Array([2]))]);
  assert.ok(a.ok && b.ok);
  assert.deepEqual(rs.list().map((x) => x.name).sort(), ['a.dxf', 'b.dwg']);
  assert.deepEqual([...m.blobsMap.keys()].sort(), rs.list().map((x) => x.key).sort());
  // clear ve remove da sıraya girer
  const c = rs.remember('c.vcad', new Uint8Array([3]));
  await rs.clear();
  await c;
  assert.deepEqual(rs.list(), []); assert.equal(m.blobsMap.size, 0);
});

test('son dosyalar: sınırlar (sayı, dosya ve toplam boyut), anahtar, doğrulama', () => {
  assert.equal(recentEligible({ name: 'a.dwg', size: RECENT_MAX_FILE + 1 }, true).reason, 'size');
  assert.ok(recentEligible({ name: 'a.DWG', size: 5 }, 'yes').ok);
  assert.ok(consentOn(true) && !consentOn(null) && !consentOn('no'));
  let list = [];
  for (let i = 0; i < RECENT_MAX + 3; i++) list = addRecent(list, { key: 'k' + i, name: `d${i}.dxf`, size: 1, time: i }).list;
  assert.equal(list.length, RECENT_MAX);
  assert.equal(list[0].name, `d${RECENT_MAX + 2}.dxf`);
  const big = addRecent([{ key: 'a', name: 'a.dxf', size: 150 }], { key: 'b', name: 'b.dxf', size: 100 }, { maxTotal: 200 });
  assert.deepEqual(big.list.map((x) => x.key), ['b']); assert.deepEqual(big.evicted.map((x) => x.key), ['a']);
  assert.match(recentKey('Çizim ğ.dxf', 1734567890123), /^[a-z0-9-]+$/);
  assert.notEqual(recentKey('a.dxf', 1), recentKey('b.dxf', 1));
  assert.deepEqual(sanitizeRecent([{ key: '../x', name: 'a', size: 1, time: 1 }, { key: 'ok', name: 'a.dxf', size: 1, time: 1 }, null, 'x']).map((x) => x.key), ['ok']);
  assert.deepEqual(sanitizeRecent('bozuk'), []);
});

test('OPFS arka ucu: voltcad-recent klasörüne yazar, okur, siler, temizler', async () => {
  const files = new Map();
  let removedDir = null;
  const dir = {
    async getFileHandle(k, o = {}) {
      if (!files.has(k) && !o.create) throw Object.assign(new Error('yok'), { name: 'NotFoundError' });
      const h = { name: k, async createWritable() { return { async write(d) { files.set(k, d); }, async close() {} }; }, async getFile() { const d = files.get(k); return new Blob([d]); } };
      if (!files.has(k)) files.set(k, new Uint8Array(0));
      return h;
    },
    async removeEntry(k) { files.delete(k); },
  };
  const root = { async getDirectoryHandle(n, o) { assert.equal(n, 'voltcad-recent'); assert.equal(o.create, true); return dir; }, async removeEntry(n, o) { removedDir = [n, o.recursive]; files.clear(); } };
  const b = opfsBlobs(async () => root);
  await b.put('k1', new Uint8Array([7, 8]));
  assert.deepEqual([...new Uint8Array(await b.get('k1'))], [7, 8]);
  assert.equal(await b.get('yok'), null);
  await b.del('k1');
  assert.equal(files.has('k1'), false);
  await b.put('k2', new Uint8Array([1]));
  await b.clear();
  assert.deepEqual(removedDir, ['voltcad-recent', true]);
});

// ------------------------------------------------------------------ paylaşım hedefi (share_target)

test('manifest: share_target POST multipart, DWG/DXF/VCAD kabul eder; saf modüldeki tanımla aynı', () => {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/manifest.webmanifest'), 'utf8'));
  assert.deepEqual(m.share_target, JSON.parse(JSON.stringify(SHARE_TARGET_MANIFEST)));
  assert.equal(m.share_target.method, 'POST');
  assert.equal(m.share_target.enctype, 'multipart/form-data');
  for (const e of ['.dwg', '.dxf', '.vcad']) assert.ok(m.share_target.params.files[0].accept.includes(e));
  assert.ok(m.file_handlers?.length, 'pwa-kabuk file_handlers korunur');
});

test('URL yardımcıları: share-target sayısı, parametre çıkarma, güvenli ad', () => {
  assert.equal(shareTargetCount(''), -1);
  assert.equal(shareTargetCount('?share-target=2'), 2);
  assert.equal(shareTargetCount('?share-target=99'), SHARE_MAX_FILES);
  assert.equal(shareTargetCount('?share-target=x'), 0);
  assert.equal(stripShareParam('?share-target=1'), '');
  assert.equal(stripShareParam('?a=b&share-target=1'), '?a=b');
  assert.equal(sharedFileName(encodeURIComponent('Ofis Çizim.dwg')), 'Ofis Çizim.dwg');
  assert.equal(sharedFileName(encodeURIComponent('../../etc/x.dxf')), 'x.dxf');
  assert.equal(sharedFileName(encodeURIComponent('C:\\a\\b.dxf')), 'b.dxf');
  assert.equal(sharedFileName('%E0%A4%A'), '%E0%A4%A', 'bozuk kodlama ham kalır');
  assert.equal(sharedFileName('', 2), 'paylasilan-3');
});

test('uzantısız paylaşılan dosyanın türü içerikten bulunur', () => {
  const x = (s) => sniffDrawingExt(new TextEncoder().encode(s).buffer);
  assert.deepEqual(['AC1032\0\0', '%PDF-1.7\n', '  0\r\nSECTION\r\n  2\r\nHEADER', '999\nyorum\n0\nSECTION\n', 'AutoCAD Binary DXF\r\n', 'PK\x03\x04', '<html>', ''].map(x),
    ['dwg', 'pdf', 'dxf', 'dxf', 'dxf', null, null, null]);
  for (const f of ['example_2000.dwg', 'example_2018.dwg']) assert.equal(sniffDrawingExt(fs.readFileSync(path.join(ROOT, 'samples', f))), 'dwg');
  for (const f of ['example_2000.dxf', 'layout_test.dxf']) assert.equal(sniffDrawingExt(fs.readFileSync(path.join(ROOT, 'samples', f))), 'dxf');
});

/** SW ortamı taklidi: çoklu dinleyici, Cache Storage */
function swEnv(scope = 'https://ex.test/app/') {
  const stores = new Map();
  class C {
    constructor() { this.m = new Map(); }
    async put(r, res) { this.m.set(typeof r === 'string' ? r : r.url, res); }
    async keys() { return [...this.m.keys()].map((u) => new Request(u)); }
    async delete(r) { return this.m.delete(typeof r === 'string' ? r : r.url); }
    async match(r) { return this.m.get(typeof r === 'string' ? r : r.url); }
    async addAll() {}
  }
  const caches = { async open(n) { if (!stores.has(n)) stores.set(n, new C()); return stores.get(n); }, async keys() { return [...stores.keys()]; }, async delete(n) { return stores.delete(n); } };
  const listeners = {};
  const self = { registration: { scope }, addEventListener: (ty, fn) => { (listeners[ty] ||= []).push(fn); }, skipWaiting() {}, clients: { claim: async () => {} } };
  return { stores, listeners, self, caches, fetched: [], fetch: async (r) => { throw new Error('ağ yok: ' + (r.url || r)); } };
}
/** SW'ye gelen gezinme isteği taklidi (Node Request 'navigate' kipine izin vermez) */
function navReq(url, init = {}, { mode = 'navigate', site = null } = {}) {
  const r = new Request(url, init);
  const headers = new Headers(r.headers);
  if (site) headers.set('sec-fetch-site', site);
  return { url: r.url, method: r.method, mode, headers, formData: () => r.formData() };
}
async function dispatchFetch(env, req) {
  let responded = null;
  const ev = { request: req, respondWith: (p) => { if (responded) throw new Error('iki kez respondWith'); responded = p; }, waitUntil() {} };
  for (const fn of env.listeners.fetch || []) fn(ev);
  return responded ? await responded : undefined;
}

test('SW: share_target POST alıcısı dosyaları önbelleğe koyar ve 303 ile sayfaya yönlendirir (vite.config.js sw.js)', async () => {
  const { swSource } = await import(pathToFileURL(path.join(ROOT, 'vite.config.js')).href);
  const src = swSource(['./', 'index.html'], 'v1');
  assert.ok(src.includes('pwa-dosya: Web Share Target alıcısı'), 'vite sarmalayıcısı alıcıyı ekler');
  assert.ok(src.indexOf("addEventListener('fetch'") < src.lastIndexOf('SHARE_CACHE'), 'alıcı şablonun sonunda');
  const env = swEnv();
  // eslint-disable-next-line no-new-func
  new Function('self', 'caches', 'fetch', 'location', 'Response', src)(env.self, env.caches, env.fetch, new URL(env.self.registration.scope), Response);
  assert.equal(env.listeners.fetch.length, 2, 'şablon GET dinleyicisi + paylaşım alıcısı');

  const fd = new FormData();
  fd.append('title', 'x');
  fd.append('files', new File(['0\nSECTION\n'], 'Ofis Çizim.dxf', { type: 'application/dxf' }));
  fd.append('files', new File([new Uint8Array([65, 67])], 'b.dwg'));
  const req = navReq('https://ex.test/app/?share-target=1', { method: 'POST', body: fd });
  const res = await dispatchFetch(env, req);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), 'https://ex.test/app/?share-target=2');
  const c = await env.caches.open(SHARE_CACHE);
  const keys = await c.keys();
  assert.equal(keys.length, 2);
  const first = await c.match(keys[0]);
  assert.equal(sharedFileName(first.headers.get('x-voltcad-name')), 'Ofis Çizim.dxf');
  assert.equal(await first.text(), '0\nSECTION\n');
  assert.equal(env.fetched.length, 0, 'ağ isteği yok');

  // ikinci paylaşım öncekini temizler
  const fd2 = new FormData(); fd2.append('files', new File(['z'], 'c.vcad'));
  await dispatchFetch(env, navReq('https://ex.test/app/?share-target=1', { method: 'POST', body: fd2 }));
  assert.equal((await c.keys()).length, 1);
  // kapsam dışı / parametresiz POST'a dokunulmaz
  assert.equal(await dispatchFetch(env, navReq('https://ex.test/app/api', { method: 'POST', body: 'x' })), undefined);
  assert.equal(await dispatchFetch(env, navReq('https://ex.test/baska/?share-target=1', { method: 'POST', body: 'x' })), undefined);
  // bozuk form: boş dönüş, yine yönlendirme
  const bad = await dispatchFetch(env, navReq('https://ex.test/app/?share-target=1', { method: 'POST', body: 'düz metin', headers: { 'content-type': 'text/plain' } }));
  assert.equal(bad.headers.get('location'), 'https://ex.test/app/?share-target=0');
  // gezinme olmayan POST (sayfa içi fetch) alınmaz
  assert.equal(await dispatchFetch(env, navReq('https://ex.test/app/?share-target=1', { method: 'POST', body: fd2 }, { mode: 'cors' })), undefined);
});

test('SW: başka sitenin formu (Sec-Fetch-Site cross-site/same-site) dosya bırakamaz; önceki paylaşım korunur', async () => {
  const env = swEnv();
  // eslint-disable-next-line no-new-func
  new Function('self', 'caches', 'Response', shareTargetSwSource())(env.self, env.caches, Response);
  const ok = new FormData(); ok.append('files', new File(['x'], 'mesru.dxf'));
  await dispatchFetch(env, navReq('https://ex.test/app/?share-target=1', { method: 'POST', body: ok }, { site: 'none' }));
  for (const site of ['cross-site', 'same-site']) {
    const fd = new FormData(); fd.append('files', new File(['kotu'], 'saldiri.dxf'));
    const res = await dispatchFetch(env, navReq('https://ex.test/app/?share-target=1', { method: 'POST', body: fd }, { site }));
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), 'https://ex.test/app/', 'share-target parametresiz kök');
  }
  const c = await env.caches.open(SHARE_CACHE);
  const keys = await c.keys();
  assert.equal(keys.length, 1);
  assert.equal(sharedFileName((await c.match(keys[0])).headers.get('x-voltcad-name')), 'mesru.dxf');
});

test('SW: alıcı en çok SHARE_MAX_FILES dosya alır; dosya olmayan alanları atlar', async () => {
  const env = swEnv();
  // eslint-disable-next-line no-new-func
  new Function('self', 'caches', 'Response', shareTargetSwSource())(env.self, env.caches, Response);
  const fd = new FormData();
  fd.append('files', 'metin');
  for (let i = 0; i < SHARE_MAX_FILES + 2; i++) fd.append('files', new File(['x'], `d${i}.dxf`));
  const res = await dispatchFetch(env, navReq('https://ex.test/app/?share-target=1', { method: 'POST', body: fd }));
  assert.equal(res.headers.get('location'), `https://ex.test/app/?share-target=${SHARE_MAX_FILES}`);
});

// ------------------------------------------------------------------ masaüstü yolu ve bağlantılar

test('src/main.js: Electron yolu değişmedi; web çağrı yerleri dosya platformuna bağlı', () => {
  const main = fs.readFileSync(path.join(ROOT, 'src/main.js'), 'utf8');
  // openDialog: masaüstü önce ve aynen
  assert.match(main, /async function openDialog\(\) \{\n  if \(desktop\) \{\n    const r = await desktop\.openFile\(undefined, \{ multi: !!EXT\.fileTabs \}\);\n    for \([^\n]* await openAny\(f\.name, f\.data, f\.path\); \}\n    return;\n  \}/); // Ü5.9: çoklu seçim
  // saveBlob / saveDxf: masaüstü dalı önce
  assert.match(main, /async function saveBlob\(name, data, type, filters\) \{\n  if \(desktop\) \{/);
  // Ü2.5: çizim kaydı src/savedrawing.js'te; masaüstü dalı önce; ondan önce yalnız hasarlı özgün dosyanın korunması (r6)
  const saver = fs.readFileSync(path.join(ROOT, 'src/savedrawing.js'), 'utf8');
  assert.match(saver, /async function put\([^\n]*\{\n    const S = st\(\);\n    const keep = [^\n]*\n    if \(keep && path && samePath\(path, keep\)\) [^\n]*return null; \}\n    if \(desktop\) \{\n      if \(path && EXT\.fileTabs\?\.openElsewhere\(path\)\) [^\n]*\n      const expect = [^\n]*\n      const p = await desktop\.saveFile\(/);
  // masaüstü açık dosya hazır sinyali (v0.9.0-rc.1) korunur
  assert.match(main, /desktop\?\.onOpenFile\?\.\(\(f\) => openAny\(f\.name, f\.data, f\.path\)\);/);
  assert.match(main, /desktop\?\.rendererReady\?\.\(\);/);
  assert.match(main, /if \(!desktop && 'launchQueue' in window\)/);
  // web çağrı yerleri
  assert.match(main, /fp\?\.openBackend\?\.\(\) === 'fsa'/);
  assert.match(saver, /key = m\.ext/);
  assert.match(saver, /reuse: !saveAs && \(S\.bound \? S\.bound\.fmt === id : /);
  assert.match(main, /openFile\(await fh\.getFile\(\), fh\)/);
  // openFile: opened() (eşzamanlı kopya) openAny'den (tamponu işçiye aktarır) ÖNCE çağrılır
  const of = main.slice(main.indexOf('async function openFile('), main.indexOf('async function openAny('));
  assert.ok(of.indexOf('filePlatform?.opened?.(') > 0 && of.indexOf('filePlatform?.opened?.(') < of.indexOf('await openAny('), 'opened → openAny sırası');
  assert.match(main, /EXT\.filePlatform\?\.attach\?\.\(/);
});

test('ext: Node/Electron ortamında dosya platformu kurulmaz, komutlar kayıtlı; ext-api bloğu sonda', async () => {
  const { registry, filePlatform } = await import('../src/ext-api.js');
  const before = registry.menu.length;
  await import('../src/ext/pwafiles.js');
  assert.equal(filePlatform(), null, 'DOM yok / masaüstü: platform yok → main.js mevcut yolu kullanır');
  assert.equal(registry.commands.DOSYAPLATFORM, 'fileplatform');
  assert.equal(registry.commands.FILEPLATFORM, 'fileplatform');
  assert.equal(registry.commands.SONDOSYALAR, 'recentfiles');
  assert.equal(registry.commands.RECENTFILES, 'recentfiles');
  assert.equal(registry.commands.PAYLAS, 'sharefile');
  assert.equal(typeof registry.actions.sharefile, 'function');
  assert.equal(registry.menu.length, before, 'web dışı ortamda menü öğesi yok');
  const api = fs.readFileSync(path.join(ROOT, 'src/ext-api.js'), 'utf8');
  const i = api.indexOf('// --- Dalga 4: pwa-dosya ---');
  assert.ok(i > api.indexOf('// --- Dalga 4: egress-gate ---'));
  assert.ok(!/\n\/\/ --- Dalga 4/.test(api.slice(i + 10)), 'blok dosya sonunda');
});
