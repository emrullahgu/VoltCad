// node:http bağlaması: yerel döngü (127.0.0.1, rastgele kapı) üzerinde gerçek istekler. Dış hizmet yok.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFromConfig } from '../src/index.js';
import { readConfig } from '../src/config.js';
import { encodeFrame, decodeFrame } from '../src/util.js';
import { ISSUER, makeSigner, newId, fakeOpaque, bundle } from './helpers.js';

test('createFromConfig + fs deposu: gerçek HTTP üzerinden kayıt, indirme, gövde sınırı', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-http-'));
  const s = makeSigner('dev');
  const cfg = readConfig({ STORAGE_DATA_DIR: dir, STORAGE_TOKEN_ISSUER: ISSUER, STORAGE_TOKEN_KEYS: JSON.stringify({ dev: s.pub }), STORAGE_MAX_BLOB_MB: '1' });
  const { server } = await createFromConfig(cfg);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const tok = s.token({ sub: 'http1' });
    const H = { authorization: `Bearer ${tok}` };
    assert.equal((await fetch(`${base}/v1/keys`, { method: 'PUT', headers: H, body: JSON.stringify(bundle()) })).status, 200);
    const fid = newId(), pid = newId();
    assert.equal((await fetch(`${base}/v1/folders`, { method: 'POST', headers: H, body: JSON.stringify({ id: fid, kind: 'personal', encName: fakeOpaque(), members: { http1: { wrappedKey: fakeOpaque() } } }) })).status, 201);
    const data = new Uint8Array(4096).map((_, i) => i & 255);
    const r = await fetch(`${base}/v1/projects/${pid}`, { method: 'PUT', headers: H, body: encodeFrame({ baseRev: 0, folderId: fid, encMeta: fakeOpaque(), wrappedDek: fakeOpaque() }, data) });
    assert.equal(r.status, 200);
    const g = await fetch(`${base}/v1/projects/${pid}/blob`, { headers: H });
    assert.deepEqual(new Uint8Array(decodeFrame(await g.arrayBuffer()).blob), data);
    assert.ok(fs.existsSync(path.join(dir, 'meta.json')));
    const big = await fetch(`${base}/v1/projects/${newId()}`, { method: 'PUT', headers: H, body: new Uint8Array(3 * 1024 * 1024) }).catch((e) => ({ status: 'kesildi', e }));
    assert.ok(big.status === 413 || big.status === 'kesildi', String(big.status));
    // meta.json içinde düz metin proje içeriği yok (yalnız opak alanlar)
    assert.ok(!fs.readFileSync(path.join(dir, 'meta.json'), 'utf8').includes('http1-gizli'));
  } finally {
    await new Promise((r) => server.close(r));
  }
});
