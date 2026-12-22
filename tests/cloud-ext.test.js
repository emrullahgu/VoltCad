// Bulut depo (Ü6.9) arayüz modülü: kayıtlar, bağ kalıcılığı, adres doğrulama, hata iletileri (DOM'suz kısımlar).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, setCloudTokenProvider, cloudToken } from '../src/ext-api.js';
import { normalizeServer, errorText, _test } from '../src/ext/cloud.js';
import { COMMANDS } from '../src/editor.js';
import { classifyCommand } from '../src/review/mode.js';

const ACTIONS = ['cloudPanel', 'cloudSave', 'cloudSaveAs', 'cloudSync', 'cloudVersions', 'cloudShare', 'cloudOpenLink', 'cloudConfig', 'cloudLock', 'cloudPassphrase', 'cloudErase', 'cloudToken'];

test('komutlar ve eylemler kayıtlı; çekirdek BULUT (REVCLOUD) ezilmez; inceleme modu sınıfı', () => {
  for (const a of ACTIONS) assert.equal(typeof registry.actions[a], 'function', a);
  assert.equal(registry.commands.BULUTDEPO, 'cloudPanel');
  assert.equal(registry.commands.CLOUDSAVE, 'cloudSave');
  assert.equal(registry.commands.BULUTBAGLANTI, 'cloudOpenLink');
  assert.equal(COMMANDS.BULUT, 'cloud', 'BULUT revizyon bulutu olarak kalır');
  assert.equal(registry.commands.BULUT, undefined);
  assert.equal(registry.commands.CLOUD, undefined);
  for (const a of ACTIONS) assert.ok(classifyCommand(a), `${a} inceleme modunda sınıflı olmalı`);
  assert.equal(classifyCommand('cloudSave'), 'deny');
  assert.equal(classifyCommand('cloudLock'), 'allow');
  assert.ok(registry.menu.some((m) => m.kbd === 'BULUTDEPO'));
  assert.ok(registry.exportItems.some((m) => m.kbd === 'BULUTKAYDET'));
});

test('depo adresi: https zorunlu (yerel geliştirme hariç), kimlik bilgisi içeren adres reddedilir', () => {
  assert.equal(normalizeServer('https://depo.example.com/yol?x=1'), 'https://depo.example.com');
  assert.equal(normalizeServer('http://127.0.0.1:8787'), 'http://127.0.0.1:8787');
  assert.equal(normalizeServer('http://localhost:8787/'), 'http://localhost:8787');
  assert.equal(normalizeServer('http://depo.example.com'), null);
  assert.equal(normalizeServer('https://kul:parola@depo.example.com'), null);
  assert.equal(normalizeServer('javascript:alert(1)'), null);
  assert.equal(normalizeServer(''), null);
});

test('bağ: .vcad yerel kancasıyla kaydedilir / yüklenir; DXF yüklemesi bağı siler; başka sunucuda geçersiz', () => {
  const doc = { dirty: false };
  setHost({ modelDoc: doc, toast() {} });
  _test.S.cfg = { server: 'https://depo.example', shareBase: '' };
  const hook = registry.nativeHooks.find((k) => k.key === 'cloud');
  assert.ok(hook);
  assert.equal(hook.save(doc), undefined, 'bağ yoksa .vcad alanı yazılmaz');
  const link = { server: 'https://depo.example', projectId: 'A'.repeat(22), folderId: 'B'.repeat(22), baseRev: 4, name: 'Pano' };
  _test.setLink(link);
  assert.deepEqual(_test.currentLink(), link);
  const saved = hook.save(doc);
  assert.deepEqual(saved, link);
  _test.setLink(null);
  hook.load(doc, saved);
  assert.equal(_test.currentLink().baseRev, 4);
  hook.load(doc, { ...saved, projectId: '../x' });
  assert.equal(_test.currentLink(), null, 'bozuk bağ yok sayılır');
  hook.load(doc, saved);
  for (const fn of registry.loadHooks) fn({}, doc);
  assert.equal(_test.currentLink(), null, 'DXF / DWG / yeni çizim bağı siler');
  hook.load(doc, saved);
  _test.S.cfg = { server: 'https://baska.example', shareBase: '' };
  assert.equal(_test.currentLink(), null, 'başka depo adresinde bağ kullanılmaz');
});

test('hata iletileri kullanıcı diliyle; belirteç sağlayıcısı', async () => {
  assert.match(errorText({ code: 'NO_TOKEN' }), /giriş/);
  assert.match(errorText({ code: 'CANCELLED' }), /gönderilmedi/);
  assert.match(errorText({ status: 402 }), /abonelik/);
  assert.match(errorText({ status: 507 }), /kota/);
  assert.match(errorText({ status: 413, code: 'TOO_LARGE_FOR_CLIENT', extra: { size: 40 * 1048576, limit: 32 * 1048576 } }), /40 MB.*32 MB/);
  assert.match(errorText({ code: 'KEY_CHANGED' }), /farklı/);
  assert.match(errorText({ status: 409, code: 'CONFLICT' }), /daha yeni/);
  assert.match(errorText({ code: 'BAD_PASSPHRASE' }), /parola/i);
  assert.match(errorText(new Error('xyz')), /xyz/);
  assert.equal(await cloudToken(), null);
  const off = setCloudTokenProvider(async () => 'a.b.c');
  assert.equal(await cloudToken(), 'a.b.c');
  off();
  assert.equal(await cloudToken(), null);
  setCloudTokenProvider(async () => { throw new Error('ağ'); });
  assert.equal(await cloudToken(), null);
  setCloudTokenProvider(null);
});
