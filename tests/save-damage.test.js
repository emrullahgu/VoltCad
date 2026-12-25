// r6 bozuk-dosya: yarıda kesilen kayıt (electron/savesafe.cjs) ve hasarlı özgün dosyanın korunması (src/savedrawing.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { tmpDir } from './_env.js';
import { ipcMessage } from '../src/ipcmsg.js';
import { offerCancel } from '../src/ui/busycancel.js';

const SS = createRequire(import.meta.url)('../electron/savesafe.cjs');
const err = (code) => Object.assign(new Error(code + ': x'), { code });
const t = (s, p = {}) => s.replace(/\{(\w+)\}/g, (_, k) => p[k]);
const files = (d) => fs.readdirSync(d).sort();

test('disk dolu: geçici dosyaya yazılamazsa çizim ve .bak eskisi gibi kalır', () => {
  for (const bad of [{ writeSync: () => { throw err('ENOSPC'); } }, { writeSync: () => 0 }, { fsyncSync: () => { throw err('ENOSPC'); } }, { fsyncSync: () => { throw err('EIO'); } }]) {
    const d = tmpDir('vc-sd-'), f = path.join(d, 'a.dxf'); fs.writeFileSync(f, 'ESKI'); fs.writeFileSync(f + '.bak', 'DAHA ESKI');
    assert.throws(() => SS.safeWrite({ ...fs, ...bad }, f, 'YENI'), (e) => /ENOSPC|EIO/.test(e.code));
    assert.equal(fs.readFileSync(f, 'utf8'), 'ESKI'); assert.equal(fs.readFileSync(f + '.bak', 'utf8'), 'DAHA ESKI');
    assert.deepEqual(files(d), ['a.dxf', 'a.dxf.bak']);
  }
  const d = tmpDir('vc-sd-'), f = path.join(d, 'a.dxf'); // fsync desteklemeyen ağ sürücüsünde kayıt sürer
  SS.safeWrite({ ...fs, fsyncSync: () => { throw err('EINVAL'); } }, f, 'YENI'); assert.equal(fs.readFileSync(f, 'utf8'), 'YENI');
});

test('yeniden adlandırılamayan hedefe kopyalama yarıda kalırsa eski içerik geri konur', () => {
  const d = tmpDir('vc-sd-'), f = path.join(d, 'a.dxf'); fs.writeFileSync(f, 'ESKI');
  let n = 0;
  const fx = { ...fs, renameSync: (a, b) => { if (b.endsWith('a.dxf')) throw err('EPERM'); fs.renameSync(a, b); },
    copyFileSync: (a, b) => { if (b.endsWith('a.dxf') && ++n === 1) { fs.writeFileSync(b, 'YE'); throw err('ENOSPC'); } fs.copyFileSync(a, b); } };
  assert.throws(() => SS.safeWrite(fx, f, 'YENI', { backup: false }), { code: 'ENOSPC' });
  assert.equal(fs.readFileSync(f, 'utf8'), 'ESKI'); assert.deepEqual(files(d), ['a.dxf']);
});

test('eski içerik geri de konamazsa kopyası silinmez ve yeri söylenir', () => {
  const d = tmpDir('vc-sd-'), f = path.join(d, 'a.dxf'); fs.writeFileSync(f, 'ESKI');
  const fx = { ...fs, renameSync: (a, b) => { if (b.endsWith('a.dxf')) throw err('EPERM'); fs.renameSync(a, b); },
    copyFileSync: (a, b) => { if (b.endsWith('a.dxf')) { fs.writeFileSync(b, 'YE'); throw err('EIO'); } fs.copyFileSync(a, b); } };
  let e; try { SS.safeWrite(fx, f, 'YENI', { backup: false }); } catch (x) { e = x; }
  const kept = path.join(d, 'a_onceki.dxf');
  assert.equal(fs.readFileSync(kept, 'utf8'), 'ESKI');
  assert.match(SS.ioMessage(t, e), /a_onceki\.dxf/);
});

test('açma hatasında ileti Türkçe ve okumaya özgü', () => {
  for (const c of ['EPERM', 'EACCES', 'EBUSY', 'ENOENT', 'EIO', 'UNKNOWN', 'ETIMEDOUT', 'ERR_FS_FILE_TOO_LARGE']) assert.match(SS.readMessage(t, err(c)), /^Dosya /);
  assert.doesNotMatch(SS.readMessage(t, err('EBUSY')), /önceki hali|EBUSY/);
  assert.match(fs.readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8'), /readFileSync\(p\); \} catch .*savesafe\.readMessage\(t, e\)/);
});

test('hata iletileri Türkçe; IPC öneki atılır', () => {
  for (const c of ['ENOSPC', 'EDQUOT', 'EROFS', 'EPERM', 'EACCES', 'EBUSY', 'ENOENT', 'EIO', 'EFBIG']) assert.doesNotMatch(SS.ioMessage(t, err(c)), /: x|^E[A-Z]+/);
  assert.equal(SS.ioMessage(t, new Error('başka')), 'başka');
  assert.equal(ipcMessage(new Error("Error invoking remote method 'save-file': Error: Diskte yer kalmadı")), 'Diskte yer kalmadı');
  assert.equal(ipcMessage('düz'), 'düz');
});

test('uzun açılışta Vazgeç düğmesi gecikmeyle çıkar; biten okumada kalmaz', async () => {
  const kids = [], el = (tag) => ({ tag, remove() { const i = kids.indexOf(this); if (i >= 0) kids.splice(i, 1); } });
  const old = globalThis.document; globalThis.document = { createElement: el, getElementById: () => null };
  const box = { append: (x) => kids.push(x), insertBefore: (x) => kids.unshift(x) };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    let n = 0;
    offerCancel(() => n++, { after: 10, slow: 25, box });
    assert.equal(kids.length, 0); await wait(80);
    assert.deepEqual(kids.map((k) => k.tag), ['p', 'button']);
    kids[1].onclick(); assert.equal(n, 1); assert.equal(kids.length, 0);
    offerCancel(() => n++, { after: 10, box })(); await wait(40);
    assert.equal(kids.length, 0); assert.equal(n, 1);
  } finally { globalThis.document = old; }
});
