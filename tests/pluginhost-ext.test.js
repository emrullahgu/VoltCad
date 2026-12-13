// Eklenti barındırıcı kayıtları (src/ext/pluginhost.js, DOM'suz): komutlar, SECURELOAD / TRUSTEDPATHS'in SETVAR / LISP /
// API ile değiştirilememesi, LISP otomatik yükleme koruyucusu (ext-api) ve örnek eklentinin sahte Worker'da uçtan uca çalışması.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as E from '../src/ext-api.js';
import * as P from '../src/plugin-host.js';

test('LISP otomatik yükleme koruyucusu: koruyucu yoksa izin; biri reddeder ya da hata verirse yüklenmez', async () => {
  assert.equal(await E.registry.lispAutoloadAllowed('a.lsp', '(princ)'), true); // eski davranış
  const seen = [];
  E.registerLispAutoloadGuard(async (n, c) => { seen.push([n, c]); return true; });
  assert.equal(await E.lispAutoloadAllowed('a.lsp', '(princ)'), true);
  assert.deepEqual(seen, [['a.lsp', '(princ)']]);
  E.registry.lispAutoloadGuards.push(() => { throw new Error('bozuk'); });
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(await E.lispAutoloadAllowed('a.lsp', '(princ)'), false); } finally { console.warn = warn; }
  E.registry.lispAutoloadGuards.length = 0;
});

test('eklenti barındırıcı: komutlar ve sistem değişkenleri kaydedilir; SECURELOAD yalnız kendi komutuyla değişir', async () => {
  await import('../src/ext/pluginhost.js');
  for (const c of ['PLUGINS', 'EKLENTILER', 'PLUGINLOAD', 'EKLENTIYUKLE', 'SECURELOAD', 'GUVENLIYUKLE', 'TRUSTEDPATHS', 'GUVENILIRYOLLAR', 'TRUSTEDKEYS', 'LISPTRUST']) assert.ok(E.registry.commands[c], c);
  assert.equal(E.registry.commands.SECURELOAD, 'secureload');
  assert.ok(E.registry.tools.secureload && E.registry.actions.pluginmgr);
  assert.equal(E.getSysvar('SECURELOAD'), 1); // varsayılan
  assert.equal(E.getSysvar('TRUSTEDPATHS'), '');
  assert.throws(() => E.setSysvar('SECURELOAD', 0), /yalnız SECURELOAD komutuyla/);
  assert.throws(() => E.setSysvar('TRUSTEDPATHS', 'C:\\...'), /yalnız TRUSTEDPATHS komutuyla/);
  assert.equal(E.getSysvar('SECURELOAD'), 1);
  // eklenti API'si (getApi().setvar) da aynı yolu kullanır
  E.setHost({ doc: { emit() {} }, editor: {} });
  assert.throws(() => E.getApi().setvar('SECURELOAD', 0), /yalnız SECURELOAD komutuyla/);
  // DOM yokken güvenilmeyen otomatik LISP yüklenmez (soru sorulamaz)
  assert.equal(await E.registry.lispAutoloadAllowed('x.lsp', '(defun c:x ())'), false);
  // SECURELOAD istemi: geçersiz değer reddedilir, boş girdi değiştirmez
  const msgs = [];
  const ed = { app: { message: (m, e) => msgs.push([m, !!e]) }, setPrompt: (p) => msgs.push(['istem', p]), finishTool: (m) => msgs.push(['bitti', m]) };
  const tool = E.registry.tools.secureload(ed);
  assert.match(tool.prompt, /\[0\/1\/2\] <1>/);
  tool.onValue('5');
  assert.deepEqual(msgs.at(-1), ['SECURELOAD 0, 1 veya 2 olmalı', true]);
  tool.onValue('');
  assert.deepEqual(msgs.at(-1), ['bitti', 'SECURELOAD = 1 (değişmedi)']);
});

test('örnek eklenti sahte Worker içinde: komut, panel ve sorgu protokol üzerinden çalışır', async () => {
  const dir = 'samples/plugins/ornek-sayac';
  const raw = JSON.parse(fs.readFileSync(`${dir}/manifest.json`, 'utf8'));
  const manifest = P.validateManifest(raw).manifest;
  const code = fs.readFileSync(`${dir}/main.js`, 'utf8');
  const grants = [...manifest.permissions];
  const outbox = [], listeners = [];
  const G = { postMessage: (m) => outbox.push(structuredClone(m)), addEventListener: (t, fn) => { if (t === 'message') listeners.push(fn); }, console, setTimeout, JSON, Object, Promise, Error, String, Map, Set };
  G.self = G;
  const panels = [], registered = [];
  let ready = false;
  const ch = P.createHostChannel({
    manifest, grants, post: (m) => setImmediate(() => { for (const fn of listeners) fn({ data: structuredClone(m) }); }),
    handlers: {
      'drawing.query': () => [{ uid: 'A', type: 'LINE' }, { uid: 'B', type: 'LINE' }, { uid: 'C', type: 'CIRCLE' }],
      'commands.register': ([n]) => { registered.push(n); return true; },
      'ui.panel': ([spec]) => { panels.push(spec); return true; },
      'ui.toast': () => true,
    },
    onReady: () => { ready = true; }, onError: (s) => assert.fail(s),
  });
  vm.runInContext(P.sandboxWorkerSource(code, { ...manifest, grants }), vm.createContext(G));
  const spin = async (n) => { for (let i = 0; i < n; i++) { while (outbox.length) await ch.receive(outbox.shift()); await new Promise((r) => setImmediate(r)); } };
  await spin(40);
  assert.equal(ready, true);
  assert.deepEqual(registered, ['ORNEKSAYAC']);
  assert.equal(panels.at(-1).id, 'sayac');
  assert.deepEqual(panels.at(-1).items[1].rows, [['LINE', '2'], ['CIRCLE', '1']]);
  const before = panels.length;
  assert.equal(ch.emit('ui', { panel: 'sayac', id: 'yenile', type: 'click' }), true);
  await spin(20);
  assert.equal(panels.length, before + 1);
});
