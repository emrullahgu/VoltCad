// Güvenli kayıt, her arıza noktası: hangi dosya işlemi başarısız olursa olsun ve elektrik hangi işlemden sonra kesilirse kesilsin,
// diskte çizimin sağlam bir hâli (eski ya da yeni) kalır.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const S = createRequire(import.meta.url)('../electron/savesafe.cjs');
const err = (code) => Object.assign(new Error(code), { code });
const dirs = []; after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const bekle = Atomics.wait; Atomics.wait = () => 'timed-out'; after(() => { Atomics.wait = bekle; }); // yeniden deneme beklemeleri
const OPS = ['openSync', 'writeSync', 'fsyncSync', 'copyFileSync', 'renameSync', 'unlinkSync'];
/**
 * Gerçek klasör üzerinde arızalı fs. Yeniden adlandırma hedefte hep EBUSY (yerinde kopya yolu). kalici: dosyanın elektrik kesilince kalacağı
 * kesin içeriği — yalnız fsync ile işlenir, işlenmeden değişen dosya belirsizdir (null).
 */
function bozuk({ fail = () => null, locked = true, onOp = () => {} } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vc-toplu3-'))); dirs.push(dir);
  const f = path.join(dir, 'a.dxf'); fs.writeFileSync(f, 'eski');
  const kalici = new Map([[f, 'eski']]), fds = new Map(), io = { ...fs }; let n = 0;
  const real = {
    openSync: (p, m) => { const h = fs.openSync(p, m); fds.set(h, p); if (m !== 'r' && m !== 'r+') kalici.set(p, null); return h; },
    writeSync: (h, ...a) => { kalici.set(fds.get(h), null); return fs.writeSync(h, ...a); },
    fsyncSync: (h) => { fs.fsyncSync(h); kalici.set(fds.get(h), fs.readFileSync(fds.get(h), 'utf8')); },
    copyFileSync: (a, b) => { kalici.set(b, null); fs.copyFileSync(a, b); },
    renameSync: (a, b) => { if (locked && b === f) throw err('EBUSY'); fs.renameSync(a, b); kalici.set(b, kalici.get(a)); kalici.delete(a); },
    unlinkSync: (p) => { fs.unlinkSync(p); kalici.delete(p); },
  };
  for (const k of OPS) io[k] = (...a) => {
    const i = n++, e = fail(k, i, k === 'fsyncSync' ? fds.get(a[0]) : k === 'copyFileSync' || k === 'renameSync' ? a[1] : a[0], f);
    if (e) { if (k === 'copyFileSync' || k === 'writeSync') { const p = k === 'writeSync' ? fds.get(a[0]) : a[1]; kalici.set(p, null); fs.writeFileSync(p, 'x'); } throw e; } // yarım yazım
    const r = real[k](...a); onOp(k, [...kalici.values()]); return r;
  };
  return { dir, f, io, kalici, count: () => n, icerik: () => fs.readdirSync(dir).map((x) => fs.readFileSync(path.join(dir, x), 'utf8')) };
}
const kaydet = (b, backup) => { try { return { r: S.safeWrite(b.io, b.f, 'yeni', { backup }) }; } catch (e) { return { e }; } };

test('elektrik her dosya işleminden sonra kesilebilir: diske işlenmiş sağlam bir kopya hep vardır (yerinde kopya ve yeniden adlandırma)', () => {
  for (const locked of [true, false]) for (const backup of [true, false]) {
    const bad = [], b = bozuk({ locked, onOp: (k, v) => { if (!v.includes('eski') && !v.includes('yeni')) bad.push(k); } });
    assert.ok(kaydet(b, backup).r); assert.equal(fs.readFileSync(b.f, 'utf8'), 'yeni'); assert.deepEqual(bad, [], `kilitli ${locked}, yedek ${backup}`);
  }
});

test('her işlem tek tek ya da o andan sonra hep başarısız: sağlam kopya kalır, bozulan dosya başarılı sayılmaz', () => {
  for (const code of ['ENOSPC', 'EIO']) for (const locked of [true, false]) for (const backup of [true, false]) for (const hep of [false, true]) {
    const N = (() => { const b = bozuk({ locked }); kaydet(b, backup); return b.count(); })();
    for (let at = 0; at < N; at++) {
      const b = bozuk({ locked, fail: (k, i) => ((hep ? i >= at : i === at) ? err(code) : null) }), { r, e } = kaydet(b, backup), ad = `${code} kilitli ${locked} yedek ${backup} hep ${hep} işlem ${at}`;
      const son = fs.readFileSync(b.f, 'utf8');
      assert.ok([...b.kalici.values()].some((v) => v === 'eski' || v === 'yeni'), 'diske işlenmiş kopya: ' + ad);
      if (r) assert.equal(son, 'yeni', ad);
      else { assert.ok(b.icerik().includes('eski'), ad); if (son !== 'eski') assert.equal(fs.readFileSync(e.kept, 'utf8'), 'eski', ad); }
    }
  }
});

test('geri konan eski içerik diske işlenemezse eski içeriğin işlenmiş kopyası silinmez ve yeri söylenir; geçici hatada artık kalmaz', () => {
  let b = bozuk({ fail: (k, _i, p, f) => (k === 'fsyncSync' && p === f ? err('EIO') : null) }), { e } = kaydet(b, false);
  assert.equal(e.code, 'EIO'); assert.equal(fs.readFileSync(b.f, 'utf8'), 'eski');
  assert.equal(path.basename(e.kept), 'a_onceki.dxf'); assert.equal(fs.readFileSync(e.kept, 'utf8'), 'eski'); assert.ok(S.ioMessage((s, v) => s.replace('{path}', v?.path), e).includes('a_onceki.dxf'));
  let kez = 0; b = bozuk({ fail: (k, _i, p, f) => (k === 'fsyncSync' && p === f && !kez++ ? err('EIO') : null) }); ({ e } = kaydet(b, false));
  assert.equal(e.code, 'EIO'); assert.equal(e.kept, undefined); assert.deepEqual(fs.readdirSync(b.dir), ['a.dxf']); assert.deepEqual(b.icerik(), ['eski']);
});

test('.bak: yeni yedek diske işlenemezse eldeki yedek ezilmez', () => {
  const b = bozuk({ locked: false, fail: (k, _i, p) => (k === 'fsyncSync' && /\.bak\./.test(p) ? err('EIO') : null) }); fs.writeFileSync(b.f + '.bak', 'daha eski');
  const { r } = kaydet(b, true); assert.equal(r.backupError, 'EIO'); assert.equal(fs.readFileSync(b.f + '.bak', 'utf8'), 'daha eski'); assert.equal(fs.readFileSync(b.f, 'utf8'), 'yeni');
});
