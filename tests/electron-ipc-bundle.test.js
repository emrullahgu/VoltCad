// Paketlenmiş uygulamada (dist-electron/main.cjs) electron/ipc/ klasörü yoktur; her IPC modülü main.cjs'teki
// STATIC_IPC listesiyle statik require edilmelidir. Listeye girmeyen modül masaüstü paketinde sessizce çalışmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../', import.meta.url);

test('electron/ipc/*.cjs modüllerinin hepsi main.cjs STATIC_IPC listesinde statik require ediliyor', () => {
  const main = fs.readFileSync(new URL('electron/main.cjs', root), 'utf8');
  const files = fs.readdirSync(new URL('electron/ipc/', root)).filter((f) => f.endsWith('.cjs') && !f.startsWith('_'));
  assert.ok(files.length >= 5);
  for (const f of files) {
    assert.ok(main.includes(`require('./ipc/${f}')`), `${f} STATIC_IPC listesinde yok — paketlenmiş uygulamada yüklenmez`);
  }
});

test('occt IPC modülü 4A düzeninde kayıt olur; put/get gidiş-dönüşü hub üzerinden çalışır', async () => {
  const { createRequire } = await import('node:module');
  const os = await import('node:os');
  const path = await import('node:path');
  const crypto = await import('node:crypto');
  const req = createRequire(import.meta.url);
  const { createHub } = req('../electron/ipc/_hub.cjs');
  const occt = req('../electron/ipc/occt.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-occt-'));
  try {
    const hub = createHub({ handle() {} }, { app: { getPath: () => dir } }, { isTrustedSender: () => true, log() {} });
    hub.use(occt, 'occt.cjs');
    assert.deepEqual(hub.methods('occt').sort(), ['get', 'keys', 'put', 'remove']);
    const bytes = new Uint8Array([0, 97, 115, 109, 1, 2, 3]);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    const put = await hub.call({}, 'occt', 'put', { key: 'occt-wasm-5.27.0', bytes, meta: { sha256 } });
    assert.equal(put.ok, true, put.error);
    const got = await hub.call({}, 'occt', 'get', { key: 'occt-wasm-5.27.0' });
    assert.equal(got.ok, true, got.error);
    assert.deepEqual([...got.value.bytes], [...bytes]);
    const bad = await hub.call({}, 'occt', 'get', { key: '../../etc/passwd' });
    assert.equal(bad.ok, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
