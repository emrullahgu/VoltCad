// Eklenti barındırıcı gözden geçirme düzeltmeleri: güvenilir anahtar çıkarılınca çalışan eklentinin yeniden değerlendirilmesi,
// UTF-8 BOM'lu main.js imzası (klasör ↔ zip), aynı kimlikli iki masaüstü klasöründen kurulum klasörünün seçilmesi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { zipSync } from 'three/examples/jsm/libs/fflate.module.js';
import * as P from '../src/plugin-host.js';
import { generateKeyPair, signManifest } from '../tools/eklenti-imzala.mjs';
import { tmpDir } from './_env.js';

// DOM'suz ortamda bu cihaz ayarları (güvenilir anahtarlar, eklenti durumu) için bellek içi localStorage
const store = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear() },
});
const KEY_KEYS = 'voltcad.plugins.keys';
const BOM = '\uFEFF';

const manifest = { id: 'tr.ornek.duzeltme', name: 'Düzeltme', version: '1.0.0', apiVersion: 1, permissions: ['read-drawing'] };
const code = 'await voltcad.query({});\n';

test('TRUSTEDKEYS: anahtar çıkarılınca çalışan (özeti değişmemiş) eklentinin imza güveni yenilenir; SECURELOAD=2 durdurur', async () => {
  const { __test: T } = await import('../src/ext/pluginhost.js');
  const kp = generateKeyPair();
  const raw = { ...manifest, signature: signManifest(manifest, code, kp.privatePem) };
  T.setDiscover(async () => [{ source: { kind: 'idb', file: 'duzeltme.vcplugin' }, raw: structuredClone(raw), code, loadError: null }]);
  T.setSecureload(2);
  try {
    localStorage.setItem(KEY_KEYS, JSON.stringify(P.addTrustedKey([], { name: 'Ornek Yayinci', publicKey: kp.publicKey })));
    await T.refresh({ ask: false });
    const e = T.RT.get(manifest.id);
    assert.equal(e.sig.status, 'valid-trusted');
    assert.notEqual(e.decision.action, 'block');
    // çalışıyormuş gibi (DOM'suz ortamda Worker yok)
    let terminated = 0;
    e.worker = { terminate() { terminated++; } };
    // anahtar listede dururken yenileme çalışan eklentiye dokunmaz
    await T.refresh({ ask: false });
    assert.equal(T.RT.get(manifest.id), e);
    assert.ok(e.worker);
    assert.equal(terminated, 0);
    // anahtar çıkarılır (TRUSTEDKEYS ×) → refresh({ask:false})
    localStorage.setItem(KEY_KEYS, JSON.stringify(P.removeTrustedKey(P.addTrustedKey([], { name: 'Ornek Yayinci', publicKey: kp.publicKey }), kp.fingerprint)));
    await T.refresh({ ask: false });
    assert.equal(e.sig.status, 'valid-untrusted');
    assert.equal(e.decision.action, 'block');
    assert.equal(e.worker, null);
    assert.equal(terminated, 1);
    assert.equal(e.status, 'engellendi');
  } finally {
    T.setDiscover(null); T.setSecureload(1); localStorage.removeItem(KEY_KEYS);
    for (const k of [...T.RT.keys()]) T.RT.delete(k);
  }
});

test('imza: BOM ile başlayan main.js — klasörden imzalanan paket zip içinden de geçerli doğrulanır', async () => {
  const kp = generateKeyPair();
  const bomCode = BOM + code;
  // imzalama aracı / masaüstü klasörü BOM'u korur, zip okuması (decodeUtf8) atar — ileti aynı olmalı
  assert.equal(P.signingPayload(manifest, bomCode), P.signingPayload(manifest, code));
  assert.equal(P.packageHash(manifest, bomCode), P.packageHash(manifest, code));
  const sig = signManifest(manifest, bomCode, kp.privatePem);
  const zip = zipSync({ 'manifest.json': P.utf8(JSON.stringify(manifest)), 'main.js': P.utf8(bomCode), 'signature.json': P.utf8(JSON.stringify(sig)) });
  const pkg = P.parsePluginPackage('bom.vcplugin', zip);
  assert.equal(pkg.code.charCodeAt(0), 'a'.charCodeAt(0)); // BOM atıldı
  const r = await P.checkSignature(pkg.manifest, pkg.code, []);
  assert.equal(r.status, 'valid-untrusted');
  assert.notEqual(P.decideLoad({ secureload: 1, sig: r.status, hash: 'x' }).action, 'block');
  // klasör yolu (BOM korunur) da geçerli
  assert.equal((await P.checkSignature({ ...manifest, signature: sig }, bomCode, [])).status, 'valid-untrusted');
  // BOM dışındaki değişiklik hâlâ yakalanır
  assert.equal((await P.checkSignature({ ...manifest, signature: sig }, BOM + code + ' ', [])).status, 'invalid');
});

test('imzalama aracı: BOM\'lu manifest.json + main.js klasörü imzalanır; zip\'lenmiş hali doğrulanır', async () => {
  const tmp = tmpDir('vc-bom-');
  try {
    execFileSync(process.execPath, ['tools/eklenti-imzala.mjs', 'anahtar', path.join(tmp, 'k')], { stdio: 'pipe' });
    const dir = path.join(tmp, 'paket');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'manifest.json'), BOM + JSON.stringify(manifest));
    fs.writeFileSync(path.join(dir, 'main.js'), BOM + code);
    execFileSync(process.execPath, ['tools/eklenti-imzala.mjs', 'imzala', dir, path.join(tmp, 'k.key.pem')], { stdio: 'pipe' });
    assert.match(execFileSync(process.execPath, ['tools/eklenti-imzala.mjs', 'dogrula', dir]).toString(), /valid-untrusted/);
    const files = {};
    for (const n of ['manifest.json', 'main.js', 'signature.json']) files[n] = new Uint8Array(fs.readFileSync(path.join(dir, n)));
    const pkg = P.parsePluginPackage('paket.zip', zipSync(files));
    assert.equal((await P.checkSignature(pkg.manifest, pkg.code, [])).status, 'valid-untrusted');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('aynı kimlikli kaynaklar: kimlikle aynı adlı klasör (PLUGINLOAD kurulumu) kazanır, yoksa ilk sıradaki', () => {
  let r = P.pickPluginSources([{ id: 'tr.ornek.sayac', dir: 'ornek-sayac' }, { id: 'tr.ornek.sayac', dir: 'tr.ornek.sayac' }, { id: 'tr.baska.x', dir: 'x' }]);
  assert.deepEqual([...r.keep].sort(), [1, 2]);
  assert.deepEqual(r.duplicates.get('tr.ornek.sayac'), [{ index: 0, dir: 'ornek-sayac' }]);
  assert.equal(r.duplicates.has('tr.baska.x'), false);
  r = P.pickPluginSources([{ id: 'tr.a.b', dir: 'b1' }, { id: 'tr.a.b', dir: 'b2' }]);
  assert.deepEqual([...r.keep], [0]);
  // kimliksiz (bozuk manifest) kayıtlar birbirini gölgelemez
  r = P.pickPluginSources([{ id: null, dir: 'a' }, { id: null, dir: 'b' }]);
  assert.deepEqual([...r.keep].sort(), [0, 1]);
  assert.equal(r.duplicates.size, 0);
});

test('masaüstü: eski kopya (ornek-sayac) + PLUGINLOAD güncellemesi (tr.ornek.sayac) → yeni sürüm yüklenir, kopya işaretlenir', async () => {
  const { __test: T } = await import('../src/ext/pluginhost.js');
  const m0 = { id: 'tr.ornek.sayac', name: 'Sayaç', version: '1.0.0', apiVersion: 1, permissions: [] };
  const m1 = { ...m0, version: '1.0.1' };
  const warn = console.warn; console.warn = () => {};
  T.setDiscover(async () => [
    { source: { kind: 'folder', path: 'C:\\u\\plugins\\ornek-sayac', dir: 'ornek-sayac' }, raw: { ...m0 }, code, loadError: null },
    { source: { kind: 'folder', path: 'C:\\u\\plugins\\tr.ornek.sayac', dir: 'tr.ornek.sayac' }, raw: { ...m1 }, code, loadError: null },
  ]);
  try {
    await T.refresh({ ask: false });
    const e = T.RT.get('tr.ornek.sayac');
    assert.equal(e.manifest.version, '1.0.1');
    assert.equal(e.source.dir, 'tr.ornek.sayac');
    assert.deepEqual(e.dupes, ['C:\\u\\plugins\\ornek-sayac']);
  } finally {
    console.warn = warn; T.setDiscover(null);
    for (const k of [...T.RT.keys()]) T.RT.delete(k);
  }
});
