// Çalışma anında eklenti yükleme (src/plugin-host.js): manifest doğrulama, paket okuma, SHA-256, güvenilir yollar,
// SECURELOAD kararları, LISP otomatik yükleme kararı, ağ isteği / panel / depo denetimleri.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import * as P from '../src/plugin-host.js';

const base = (x = {}) => ({ id: 'tr.ornek.deneme', name: 'Deneme', version: '1.0.0', apiVersion: 1, ...x });

test('manifest: geçerli en küçük manifest normalleştirilir ve dondurulur', () => {
  const r = P.validateManifest(base({ permissions: ['commands', 'read-drawing', 'read-drawing'], commands: [{ name: 'sayac', aliases: ['syc'] }] }));
  assert.equal(r.ok, true, r.errors.join());
  assert.deepEqual([...r.manifest.permissions], ['read-drawing', 'commands']); // sabit sıra, tekrar yok
  assert.equal(r.manifest.main, 'main.js');
  assert.equal(r.manifest.commands[0].name, 'SAYAC');
  assert.deepEqual([...r.manifest.commands[0].aliases], ['SYC']);
  assert.ok(Object.isFrozen(r.manifest) && Object.isFrozen(r.manifest.permissions));
  assert.deepEqual([...r.manifest.network], []);
});

test('manifest: hatalı alanlar Türkçe iletiyle reddedilir', () => {
  const bad = (x, re) => { const r = P.validateManifest(x); assert.equal(r.ok, false, JSON.stringify(x)); assert.ok(r.errors.some((e) => re.test(e)), r.errors.join(' | ')); };
  bad(null, /JSON nesnesi/);
  bad(base({ id: undefined }), /"id" zorunlu/);
  bad(base({ id: 'Deneme' }), /ters alan adı/);
  bad(base({ id: 'tr..x' }), /ters alan adı/);
  bad(base({ version: '1.0' }), /anlamsal sürüm/);
  bad(base({ apiVersion: 99 }), /desteklenmiyor/);
  bad(base({ apiVersion: '1' }), /tam sayı/);
  bad(base({ name: 'a\u202eb' }), /yön karakteri/);
  bad(base({ permissions: ['root'] }), /Bilinmeyen izin/);
  bad(base({ permissions: ['network'] }), /en az bir HTTPS/);
  bad(base({ network: ['https://api.ornek.com'] }), /izni istenmemiş/);
  bad(base({ permissions: ['network'], network: ['http://api.ornek.com'] }), /Geçersiz ağ kökeni/);
  bad(base({ permissions: ['network'], network: ['https://*.ornek.com'] }), /Geçersiz ağ kökeni/);
  bad(base({ permissions: ['network'], network: ['https://api.ornek.com/v1'] }), /Geçersiz ağ kökeni/);
  bad(base({ commands: ['SAYAC'] }), /"commands" izni/);
  bad(base({ permissions: ['commands'], commands: ['1ABC'] }), /Geçersiz komut adı/);
  bad(base({ permissions: ['commands'], commands: [{ name: 'AB', aliases: ['AB'] }] }), /iki kez/);
  bad(base({ panels: [{ id: 'p' }] }), /"ui-panels" izni/);
  bad(base({ main: '../x.js' }), /"main"/);
  bad(base({ main: 'a/b.js' }), /"main"/);
  bad(base({ signature: { alg: 'rsa', publicKey: 'x', value: 'y' } }), /"signature"/);
});

test('manifest: uyarılar (bilinmeyen alan, okumasız değiştirme) yüklemeyi engellemez', () => {
  const r = P.validateManifest(base({ permissions: ['modify-drawing'], foo: 1, homepage: 'http://x' }));
  assert.equal(r.ok, true);
  assert.ok(r.warnings.some((w) => /foo/.test(w)));
  assert.ok(r.warnings.some((w) => /read-drawing/.test(w)));
  assert.ok(r.warnings.some((w) => /homepage/.test(w)));
  const n = P.validateManifest(base({ permissions: ['network'], network: ['https://API.ornek.com:8443', 'https://api.ornek.com:8443/'] }));
  assert.deepEqual([...n.manifest.network], ['https://api.ornek.com:8443']);
});

test('SHA-256: bilinen değerler ve Node crypto ile karşılaştırma', () => {
  assert.equal(P.sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(P.sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  for (const n of [55, 56, 63, 64, 65, 1000, 70000]) {
    const b = crypto.randomBytes(n);
    assert.equal(P.sha256Hex(new Uint8Array(b)), crypto.createHash('sha256').update(b).digest('hex'), `uzunluk ${n}`);
  }
  assert.equal(P.sha256Hex('ğüşıöç'), crypto.createHash('sha256').update('ğüşıöç', 'utf8').digest('hex'));
});

test('kanonik JSON ve paket özeti: anahtar sırası önemsiz, imza alanı hariç', () => {
  assert.equal(P.canonicalJson({ b: 1, a: [1, { d: 2, c: null }] }), '{"a":[1,{"c":null,"d":2}],"b":1}');
  const m1 = { id: 'a.b', name: 'x', version: '1.0.0', apiVersion: 1 };
  const m2 = { apiVersion: 1, version: '1.0.0', name: 'x', id: 'a.b', signature: { alg: 'ed25519', publicKey: 'k', value: 'v' } };
  assert.equal(P.packageHash(m1, 'kod'), P.packageHash(m2, 'kod'));
  assert.notEqual(P.packageHash(m1, 'kod'), P.packageHash(m1, 'kod2'));
  assert.notEqual(P.packageHash(m1, 'kod'), P.packageHash({ ...m1, permissions: ['files'] }, 'kod'));
  assert.ok(P.signingPayload(m1, 'kod').startsWith('VOLTCAD-PLUGIN-v1\n'));
});

test('paket: başlıklı .js, zip (kök / tek üst klasör / signature.json) ve hatalar', () => {
  const m = base({ permissions: ['read-drawing'] });
  const js = P.buildJsPackage(m, 'voltcad.log("merhaba");\n');
  const r = P.parsePluginPackage('a.js', js);
  assert.equal(r.format, 'js');
  assert.deepEqual(r.manifest, m);
  assert.equal(r.code, 'voltcad.log("merhaba");\n');
  // "*/" içeren açıklama başlığı bozmaz
  const r2 = P.parsePluginPackage('a.js', P.buildJsPackage(base({ description: 'a */ b' }), 'x'));
  assert.equal(r2.manifest.description, 'a */ b');
  assert.throws(() => P.parsePluginPackage('a.js', 'console.log(1)'), /eklenti başlığı yok/);

  const z1 = zipSync({ 'manifest.json': strToU8(JSON.stringify(m)), 'main.js': strToU8('kod1') });
  assert.equal(P.parsePluginPackage('p.zip', z1).code, 'kod1');
  const sig = { alg: 'ed25519', publicKey: 'AA', value: 'BB' };
  const z2 = zipSync({ 'paket/manifest.json': strToU8(JSON.stringify({ ...m, main: 'giris.js' })), 'paket/giris.js': strToU8('kod2'), 'paket/signature.json': strToU8(JSON.stringify(sig)) });
  const p2 = P.parsePluginPackage('p.vcplugin', z2);
  assert.equal(p2.code, 'kod2');
  assert.deepEqual(p2.manifest.signature, sig);
  assert.throws(() => P.parsePluginPackage('p.zip', zipSync({ 'main.js': strToU8('x') })), /manifest\.json yok/);
  assert.throws(() => P.parsePluginPackage('p.zip', zipSync({ 'manifest.json': strToU8(JSON.stringify({ ...m, main: '../x.js' })) })), /"main"/);
  assert.throws(() => P.parsePluginPackage('p.zip', zipSync({ 'manifest.json': strToU8(JSON.stringify(m)) })), /main\.js yok/);
  assert.throws(() => P.parsePluginPackage('p.zip', zipSync({ 'manifest.json': strToU8('{bozuk'), 'main.js': strToU8('') })), /geçerli JSON değil/);
});

test('örnek eklenti (samples/plugins/ornek-sayac) geçerli', () => {
  const m = JSON.parse(fs.readFileSync('samples/plugins/ornek-sayac/manifest.json', 'utf8'));
  const r = P.validateManifest(m);
  assert.equal(r.ok, true, r.errors.join());
  assert.deepEqual(r.warnings, []);
  assert.ok(/ÖRNEK/.test(m.description));
  assert.ok(!r.manifest.permissions.includes('network') && !r.manifest.permissions.includes('modify-drawing'));
});

test('TRUSTEDPATHS: normalleştirme, "\\..." alt klasör, önek çakışması ve ".." kaçışı', () => {
  assert.equal(P.normPath('C:\\Eklenti\\.\\A\\..\\B\\'), 'c:/eklenti/b');
  assert.equal(P.normPath('\\\\Sunucu\\Pay\\X'), '//sunucu/pay/x');
  assert.equal(P.normPath('/opt/vc/../plug/'), '/opt/plug');
  const w = [];
  const e = P.parseTrustedPaths('C:\\Guvenli\\...; D:\\Tek ;goreli\\yol; "E:\\Tırnak"; C:\\...;', w);
  assert.deepEqual(e, [{ path: 'c:/guvenli', recursive: true }, { path: 'd:/tek', recursive: false }, { path: 'e:/tırnak', recursive: false }]);
  assert.equal(w.length, 2); // göreli yol + kökün tamamı
  assert.equal(P.formatTrustedPaths(e), 'c:/guvenli/...;d:/tek;e:/tırnak');
  assert.equal(P.isPathTrusted('C:\\Guvenli\\a\\b', e), true);
  assert.equal(P.isPathTrusted('c:/GUVENLI', e), true);
  assert.equal(P.isPathTrusted('C:\\GuvenliDegil\\a', e), false); // önek çakışması
  assert.equal(P.isPathTrusted('C:\\Guvenli\\..\\Kotu', e), false); // '..' kaçışı
  assert.equal(P.isPathTrusted('D:\\Tek', e), true);
  assert.equal(P.isPathTrusted('D:\\Tek\\Alt', e), false); // "\..." yoksa alt klasör değil
  assert.equal(P.isPathTrusted('goreli', e), false);
  assert.equal(P.isPathTrusted(null, e), false);
});

test('SECURELOAD: değer doğrulama ve yükleme kararı', () => {
  assert.equal(P.normSecureload('2'), 2);
  assert.equal(P.normSecureload(0n), 0);
  assert.throws(() => P.normSecureload(3), /0, 1 veya 2/);
  assert.throws(() => P.normSecureload('a'), /0, 1 veya 2/);
  const D = (x) => P.decideLoad({ hash: 'h1', ...x });
  assert.equal(D({ enabled: false }).action, 'skip');
  // geçersiz imza her düzeyde engellenir
  for (const s of [0, 1, 2]) assert.equal(D({ secureload: s, sig: 'invalid', inTrustedPath: true, consent: { hash: 'h1' } }).action, 'block');
  // SECURELOAD 2: güvenilmeyen konum engellenir; güvenilir yol ya da güvenilir imza yeter
  assert.equal(D({ secureload: 2 }).action, 'block');
  assert.equal(D({ secureload: 2, sig: 'valid-untrusted' }).action, 'block');
  assert.equal(D({ secureload: 2, inTrustedPath: true }).action, 'ask');
  assert.equal(D({ secureload: 2, sig: 'valid-trusted', consent: { hash: 'h1' } }).action, 'load');
  // SECURELOAD 1: güvenilmeyende uyarıyla sor; onay aynı özetle varsa sorulmaz
  const a = D({ secureload: 1 });
  assert.equal(a.action, 'ask');
  assert.ok(a.warnings.some((x) => /güvenilir bir konumda değil/.test(x)));
  assert.equal(D({ secureload: 1, consent: { hash: 'h1' } }).action, 'load');
  const ch = D({ secureload: 1, consent: { hash: 'eski' } });
  assert.equal(ch.action, 'ask');
  assert.ok(ch.reasons.some((x) => /değişti/.test(x)));
  // SECURELOAD 0: konum uyarısı yok ama izin onayı yine istenir
  const z = D({ secureload: 0 });
  assert.equal(z.action, 'ask');
  assert.equal(z.warnings.length, 0);
  assert.ok(D({ secureload: 1, sig: 'unverifiable' }).warnings.some((x) => /doğrulanamadı/.test(x)));
  assert.deepEqual(P.grantedSubset(['read-drawing', 'files'], ['files', 'network']), ['files']);
});

test('LISP otomatik yükleme kararı: özet başına güven', () => {
  assert.equal(P.decideLispAutoload({ secureload: 0, hash: 'a', trusted: [] }), 'load');
  assert.equal(P.decideLispAutoload({ secureload: 1, hash: 'a', trusted: [] }), 'ask');
  assert.equal(P.decideLispAutoload({ secureload: 1, hash: 'a', trusted: new Set(['a']) }), 'load');
  assert.equal(P.decideLispAutoload({ secureload: 2, hash: 'a', trusted: [] }), 'block');
  assert.equal(P.decideLispAutoload({ secureload: 2, hash: 'a', trusted: ['a'] }), 'load');
});

test('ağ isteği: yalnız bildirilen HTTPS kökeni, güvenli fetch seçenekleri', () => {
  const ok = P.checkFetch('https://api.ornek.com/v1/x?y=1', { method: 'post', headers: { 'Content-Type': 'application/json' }, body: '{}' }, ['https://api.ornek.com']);
  assert.equal(ok.url, 'https://api.ornek.com/v1/x?y=1');
  assert.equal(ok.init.method, 'POST');
  assert.equal(ok.init.credentials, 'omit');
  assert.equal(ok.init.redirect, 'error');
  assert.deepEqual(ok.init.headers, { 'content-type': 'application/json' });
  assert.throws(() => P.checkFetch('https://kotu.com/', {}, ['https://api.ornek.com']), /izinli değil/);
  assert.throws(() => P.checkFetch('http://api.ornek.com/', {}, ['https://api.ornek.com']), /HTTPS/);
  assert.throws(() => P.checkFetch('https://u:p@api.ornek.com/', {}, ['https://api.ornek.com']), /kullanıcı/);
  assert.throws(() => P.checkFetch('https://api.ornek.com/', { headers: { Cookie: 'a' } }, ['https://api.ornek.com']), /başlık/);
  assert.throws(() => P.checkFetch('https://api.ornek.com/', { method: 'CONNECT' }, ['https://api.ornek.com']), /yöntem/);
  assert.throws(() => P.checkFetch('https://api.ornek.com/', { body: 'x' }, ['https://api.ornek.com']), /içerik olamaz/);
  assert.throws(() => P.checkFetch('https://api.ornek.com/', {}, []), /izinli değil/);
});

test('panel tanımı: yalnız bilinen öğeler, metin olarak; sınırlar', () => {
  const m = P.validateManifest(base({ permissions: ['ui-panels'], panels: [{ id: 'ana', title: 'Ana' }] })).manifest;
  const s = P.sanitizePanel({ id: 'ana', items: [{ type: 'text', text: '<img src=x onerror=alert(1)>' }, { type: 'select', id: 's', options: ['a', { value: 'b', label: 'B' }] }, { type: 'table', columns: ['A'], rows: [[1, 2], 'x'] }, { type: 'number', id: 'n', value: 'abc' }] }, m);
  assert.equal(s.title, 'Ana');
  assert.equal(s.items[0].text, '<img src=x onerror=alert(1)>'); // HTML olarak değil, metin olarak gösterilir
  assert.deepEqual(s.items[1].options, [{ value: 'a', label: 'a' }, { value: 'b', label: 'B' }]);
  assert.equal(s.items[1].value, 'a');
  assert.deepEqual(s.items[2].rows, [['1', '2'], ['x']]);
  assert.equal(s.items[3].value, 0);
  assert.throws(() => P.sanitizePanel({ id: 'baska', items: [] }, m), /bildirilmemiş/);
  assert.throws(() => P.sanitizePanel({ id: 'ana', items: [{ type: 'script' }] }, m), /Bilinmeyen panel öğesi/);
  assert.throws(() => P.sanitizePanel({ id: 'ana', items: [{ type: 'button' }] }, m), /"id"/);
  assert.throws(() => P.sanitizePanel({ id: 'ana', items: [{ type: 'button', id: 'a' }, { type: 'input', id: 'a' }] }, m), /yinelenmiş/);
  assert.throws(() => P.sanitizePanel({ id: 'ana', items: new Array(201).fill({ type: 'separator' }) }, m), /en çok/);
});

test('eklenti deposu: anahtar biçimi ve kota', () => {
  let s = P.storageSet({}, 'ayar.1', { a: 1 });
  assert.equal(s['ayar.1'], '{"a":1}');
  assert.throws(() => P.storageSet(s, '../x', 1), /anahtar/);
  assert.throws(() => P.storageSet(s, 'buyuk', 'x'.repeat(P.LIMITS.storageBytes)), /dolu/);
  s = P.storageSet(s, 'yok', undefined);
  assert.equal(s.yok, 'null');
});
