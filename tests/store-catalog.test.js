// Eklenti mağazası katalog biçimi v1 (src/store/catalog.js) ve SemVer 2.0.0 (src/store/semver.js).
// Kabul (docs/arastirma/2026-12-13-dalga-4-plani.md §3.6 store-catalog-format):
//   geçerli/geçersiz örnekler doğru sınıflanır; SemVer §11 öncelik tablosu tutar; uyumlu sürüm seçilir (minAppVersion, apiVersion);
//   yayımcı önek ihlali reddedilir; manifest–girdi izin uyuşmazlığı reddedilir; kanonik ileti altın dosyayla eşleşir;
//   kayan noktalı sayı katalogda yasaktır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import * as C from '../src/store/catalog.js';
import * as S from '../src/store/semver.js';
import * as P from '../src/plugin-host.js';

const FIX = new URL('./fixtures/store-catalog/', import.meta.url);
const readFix = (name) => fs.readFileSync(new URL(name, FIX));
const goodText = () => readFix('gecerli-katalog.json').toString('utf8');
const good = () => JSON.parse(goodText());
const codes = (r) => r.errors.map((e) => e.code);
const APP = '0.8.1';

// ---------------------------------------------------------------- geçerli / geçersiz örnekler

test('katalog: geçerli örnek (bayt girdisi) kabul edilir ve dizinlenir', () => {
  const r = C.readCatalog(readFix('gecerli-katalog.json'), { requireSignatures: true });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.warnings, []);
  assert.deepEqual([...r.index.plugins.keys()], ['tr.ornek.sayac', 'tr.ornek.hava']);
  assert.deepEqual([...r.index.publishers.keys()], ['tr.ornek']);
  assert.ok(r.index.revokedVersions.has('tr.ornek.sayac@0.8.0'));
  assert.equal(r.index.keyOwner.get(r.catalog.publishers[0].keys[0].keyid), 'tr.ornek');
  assert.equal(r.catalog.schema, C.CATALOG_SCHEMA);
});

test('katalog: geçersiz örneklerin her biri dosya adındaki hata koduyla reddedilir', async (t) => {
  const dir = new URL('gecersiz/', FIX);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  assert.ok(files.length >= 30, `yalnız ${files.length} geçersiz örnek var`);
  for (const f of files) {
    await t.test(f, () => {
      const want = f.split('--')[0];
      const r = C.readCatalog(fs.readFileSync(new URL(f, dir)));
      assert.equal(r.ok, false);
      assert.ok(codes(r).includes(want), `${f}: beklenen ${want}, gelen ${codes(r).join(',')}`);
      for (const e of r.errors) assert.ok(typeof e.message === 'string' && e.message.length > 0 && typeof e.path === 'string');
    });
  }
});

test('katalog: bilinmeyen alan hata değil uyarıdır ama imza iletisine dahildir', () => {
  const c = good();
  c.ileride = { x: 1 };
  c.plugins[0].rozet = 'deneme';
  const r = C.validateCatalog(c);
  assert.equal(r.ok, true);
  assert.deepEqual(r.warnings.map((w) => [w.code, w.path]), [['W_UNKNOWN', '$.ileride'], ['W_UNKNOWN', '$.plugins[0].rozet']]);
  assert.match(C.catalogSigningMessage(c), /"ileride":\{"x":1\}/);
});

test('katalog: imzalar isteğe bağlı (taslak) ama biçimi denetlenir; requireSignatures ile zorunlu', () => {
  const c = good();
  delete c.signatures;
  assert.equal(C.validateCatalog(c).ok, true);
  assert.deepEqual(codes(C.validateCatalog(c, { requireSignatures: true })), ['E_REQUIRED']);
  const s = good();
  s.signatures.push({ ...s.signatures[0] });
  assert.ok(codes(C.validateCatalog(s)).includes('E_DUP'));
  s.signatures = [{ keyid: 'X'.repeat(64), sig: 'kısa' }];
  assert.deepEqual(codes(C.validateCatalog(s)), ['E_KEY', 'E_FORMAT']);
});

test('katalog: girdi nesnesi değiştirilmez; kök nesne değilse tür hatası', () => {
  const c = good();
  const before = JSON.stringify(c);
  C.validateCatalog(c);
  assert.equal(JSON.stringify(c), before);
  for (const bad of [null, [], 'x', 3]) assert.deepEqual(codes(C.validateCatalog(bad)), ['E_TYPE']);
  assert.deepEqual(codes(C.readCatalog('[]')), ['E_TYPE']);
});

// ---------------------------------------------------------------- kayan noktalı sayı yasağı ve katı JSON

test('kayan nokta: metinde "1.0", "1.5", "1e3", "1E-2" reddedilir (JSON.parse sessizce kabul ederdi)', () => {
  for (const num of ['1.0', '1.5', '1e3', '1E-2', '-0.0', '0.1']) {
    assert.doesNotThrow(() => JSON.parse(`{"a":${num}}`));
    const r = C.parseCatalogJson(`{"a":${num}}`);
    assert.equal(r.ok, false, num);
    assert.equal(r.errors[0].code, 'E_FLOAT', num);
    assert.equal(r.errors[0].offset, 5);
  }
  assert.equal(C.parseCatalogJson('{"a":-0}').errors[0].code, 'E_NUMBER');
  assert.equal(C.parseCatalogJson('{"a":9007199254740992}').errors[0].code, 'E_NUMBER');
  assert.deepEqual(C.parseCatalogJson('{"a":9007199254740991,"b":-12}').value, { a: 9007199254740991, b: -12 });
});

test('kayan nokta: bellekteki nesnede kesirli, sonsuz, NaN ve güvensiz sayılar reddedilir', () => {
  for (const [v, code] of [[1.5, 'E_FLOAT'], [Infinity, 'E_FLOAT'], [NaN, 'E_FLOAT'], [2 ** 60, 'E_NUMBER'], [-0, 'E_NUMBER']]) {
    const c = good();
    c.plugins[0].versions[1].size = v;
    const r = C.validateCatalog(c);
    assert.equal(r.ok, false);
    assert.deepEqual(r.errors.map((e) => [e.code, e.path]), [[code, '$.plugins[0].versions[1].size']]);
  }
  const c = good();
  c.ileride = [1, 2, 0.5];
  assert.deepEqual(codes(C.validateCatalog(c)), ['E_FLOAT']);
});

test('katı JSON: yinelenen anahtar, derinlik, eşsiz vekil, bozuk UTF-8, fazladan içerik, boyut', () => {
  assert.equal(C.parseCatalogJson('{"a":1,"a":1}').errors[0].code, 'E_DUPKEY');
  assert.equal(C.parseCatalogJson('{"a":{"b":1,"b":2}}').errors[0].code, 'E_DUPKEY');
  assert.equal(C.parseCatalogJson('['.repeat(13) + ']'.repeat(13)).errors[0].code, 'E_DEPTH');
  assert.equal(C.parseCatalogJson('['.repeat(12) + ']'.repeat(12)).ok, true);
  assert.equal(C.parseCatalogJson('{"a":"\\udc00"}').errors[0].code, 'E_SURROGATE');
  assert.equal(C.parseCatalogJson('{"a":"\\ud83d\\ude00"}').value.a, '\u{1F600}');
  assert.equal(C.parseCatalogJson(new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d])).errors[0].code, 'E_JSON');
  assert.equal(C.parseCatalogJson('{} {}').errors[0].code, 'E_JSON');
  assert.equal(C.parseCatalogJson('{"a":"x\ny"}').errors[0].code, 'E_JSON');
  assert.equal(C.parseCatalogJson("{'a':1}").errors[0].code, 'E_JSON');
  assert.equal(C.parseCatalogJson('{"a":1,}').errors[0].code, 'E_JSON');
  assert.equal(C.parseCatalogJson('{"a":01}').ok, false);
  assert.equal(C.parseCatalogJson('x'.repeat(20), { maxBytes: 10 }).errors[0].code, 'E_SIZE');
  assert.deepEqual(C.parseCatalogJson('\uFEFF {"a":[true,false,null,"\\u00e7\\n"]} ').value, { a: [true, false, null, 'ç\n'] });
});

test('katı JSON: "__proto__" anahtarı prototipi değiştirmez (JSON.parse ile aynı)', () => {
  const r = C.parseCatalogJson('{"__proto__":{"kirli":1}}');
  assert.equal(r.ok, true);
  assert.equal(Object.getPrototypeOf(r.value), Object.prototype);
  assert.equal({}.kirli, undefined);
  assert.deepEqual(Object.keys(r.value), ['__proto__']);
  assert.equal(P.canonicalJson(r.value), P.canonicalJson(JSON.parse('{"__proto__":{"kirli":1}}')));
});

test('katı JSON: geçerli örnek metni JSON.parse ile aynı değeri verir', () => {
  assert.deepEqual(C.parseCatalogJson(goodText()).value, good());
});

// ---------------------------------------------------------------- kanonik ileti (altın dosya)

test('kanonik ileti: altın dosyayla bayt bayt eşleşir; imza bu iletiyi doğrular', () => {
  const golden = readFix('gecerli-katalog.canonical.txt').toString('utf8');
  const c = C.readCatalog(goodText()).catalog;
  const msg = C.catalogSigningMessage(c);
  assert.equal(msg, golden);
  assert.ok(msg.startsWith('VOLTCAD-CATALOG-v1\n{"catalogVersion":7,'));
  assert.ok(!msg.includes('"signatures"'));
  assert.equal(C.catalogDigest(c), P.sha256Hex(golden));
  // Fikstürdeki imza, katalog anahtarıyla bu iletinin üzerinde (Node crypto ile bağımsız doğrulama)
  const pub = readFix('katalog-anahtari.pub.txt').toString('utf8').trim();
  assert.equal(c.signatures[0].keyid, C.catalogKeyId(pub));
  const key = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(pub, 'base64')]), format: 'der', type: 'spki' });
  assert.equal(crypto.verify(null, Buffer.from(golden, 'utf8'), key, Buffer.from(c.signatures[0].sig, 'base64')), true);
  // tek karakterlik kurcalama imzayı bozar
  const tampered = good();
  tampered.plugins[0].versions[1].permissions.push('network');
  assert.equal(crypto.verify(null, Buffer.from(C.catalogSigningMessage(tampered), 'utf8'), key, Buffer.from(c.signatures[0].sig, 'base64')), false);
});

test('kanonik ileti: anahtar sırası, girinti ve imza alanı iletiyi değiştirmez', () => {
  const c = good();
  const rev = (v) => (Array.isArray(v) ? v.map(rev) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).reverse().map((k) => [k, rev(v[k])])) : v);
  const r = rev(c);
  delete r.signatures;
  assert.equal(C.catalogSigningMessage(r), C.catalogSigningMessage(c));
  assert.equal(C.catalogSigningMessage(JSON.parse(JSON.stringify(c))), C.catalogSigningMessage(c));
  // dizi sırası ANLAMLIDIR (değişirse ileti değişir)
  const s = good();
  s.plugins.reverse();
  assert.notEqual(C.catalogSigningMessage(s), C.catalogSigningMessage(c));
});

test('kanonik ileti: anahtar sıralaması RFC 8785 §3.2.3 (UTF-16 kod birimi) ile aynı', () => {
  // RFC 8785 §3.2.3 sıralama örneğinin anahtarları; değerler tam sayı (katalogda kesirli sayı yok)
  const o = { '\u20ac': 1, '\r': 2, '\ufb33': 3, '1': 4, '\ud83d\ude00': 5, '\u0080': 6, '\u00f6': 7 };
  const order = JSON.parse(P.canonicalJson(o), (k, v) => v);
  assert.deepEqual(Object.keys(order).filter((k) => k !== '1'), ['\r', '\u0080', '\u00f6', '\u20ac', '\ud83d\ude00', '\ufb33']);
  const text = P.canonicalJson(o);
  const pos = ['\\r', '"1"', '\u0080', '\u00f6', '\u20ac', '\ud83d\ude00', '\ufb33'].map((k) => text.indexOf(k));
  assert.deepEqual([...pos].sort((a, b) => a - b), pos, text);
  // JCS gibi: denetim karakteri \u00XX küçük harfle, diğer Unicode olduğu gibi
  assert.equal(P.canonicalJson({ a: '\u001f\u00e7/' }), '{"a":"\\u001fç/"}');
});

// ---------------------------------------------------------------- SemVer 2.0.0

test('SemVer §11: spesifikasyondaki öncelik zinciri tutar (her çift için)', () => {
  const chain = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '2.0.0', '2.1.0', '2.1.1'];
  for (let i = 0; i < chain.length; i++) {
    for (let j = 0; j < chain.length; j++) {
      assert.equal(S.compare(chain[i], chain[j]), Math.sign(i - j), `${chain[i]} ? ${chain[j]}`);
    }
  }
  assert.deepEqual(S.sort([...chain].reverse()), chain);
});

test('SemVer §11: tablo — sayısal/alfasayısal alanlar, yapı üst verisi, uzunluk', () => {
  const T = [
    ['1.0.0', '1.0.0+build.1', 0], ['1.0.0+a', '1.0.0+b', 0], ['1.0.0-rc.1+x', '1.0.0-rc.1', 0],
    ['1.0.0-2', '1.0.0-10', -1], ['1.0.0-a', '1.0.0-1', 1], ['1.0.0-alpha', '1.0.0-alpha.0', -1],
    ['1.0.0-B', '1.0.0-a', -1], ['1.0.0-0a', '1.0.0-1', 1], ['1.0.0--', '1.0.0-0', 1],
    ['0.9.9', '0.10.0', -1], ['10.0.0', '9.99.99', 1], ['1.2.3-rc.1', '1.2.2', 1],
    ['9007199254740991.0.0', '9007199254740990.0.0', 1],
  ];
  for (const [a, b, want] of T) {
    assert.equal(S.compare(a, b), want, `${a} ? ${b}`);
    assert.equal(S.compare(b, a), -want || 0, `${b} ? ${a}`);
  }
  assert.equal(S.identical('1.0.0+a', '1.0.0+b'), false);
  assert.equal(S.identical('1.0.0+a', '1.0.0+a'), true);
  assert.throws(() => S.compare('1.0', '1.0.0'), TypeError);
});

test('SemVer: geçerlilik (resmî düzenli ifade + güvenli tam sayı)', () => {
  for (const v of ['0.0.0', '1.2.3', '1.2.3-0', '1.2.3-0a', '1.2.3-a-b.--', '1.2.3+001', '1.2.3-rc.1+build.5', '1.0.0-x.7.z.92', '1.0.0+21AF26D3----117B344092BD']) assert.equal(S.valid(v), true, v);
  for (const v of ['1', '1.2', '01.2.3', '1.02.3', '1.2.03', 'v1.2.3', ' 1.2.3', '1.2.3 ', '1.2.3-', '1.2.3-01', '1.2.3+', '1.2.3-a..b', '1.2.3+a..b', '1.2.3-ä', '9007199254740992.0.0', '1.2.3-9007199254740992', null, 1, '1.2.3'.padEnd(300, '0')]) {
    assert.equal(S.valid(v), false, String(v));
  }
  const p = S.parse('1.2.3-rc.10+exp.sha.5114f85');
  assert.deepEqual([p.major, p.minor, p.patch, [...p.prerelease], [...p.build], p.version], [1, 2, 3, ['rc', 10], ['exp', 'sha', '5114f85'], '1.2.3-rc.10']);
  assert.ok(Object.isFrozen(p) && Object.isFrozen(p.prerelease));
});

test('SemVer aralıkları: npm alt kümesi (^, ~, x, tire, ||, ön sürüm kuralı)', () => {
  const T = [
    ['^1.2.3', '1.9.0', true], ['^1.2.3', '2.0.0', false], ['^1.2.3', '1.2.2', false], ['^1.2.3', '2.0.0-rc.1', false],
    ['^0.2.3', '0.2.9', true], ['^0.2.3', '0.3.0', false], ['^0.0.3', '0.0.4', false], ['^0.0.3', '0.0.3', true],
    ['~1.2.3', '1.2.9', true], ['~1.2.3', '1.3.0', false], ['~1', '1.9.9', true], ['1.x', '1.4.0', true], ['1.x', '2.0.0', false],
    ['*', '3.0.0', true], ['', '0.0.1', true], ['*', '1.0.0-rc.1', false],
    ['>=1.2.0 <2.0.0', '1.5.0', true], ['>=1.2.0 <2.0.0', '2.0.0', false], ['>1.2', '1.2.9', false], ['>1.2', '1.3.0', true], ['<=1.2', '1.2.9', true],
    ['1.2 - 2.3', '2.3.5', true], ['1.2 - 2.3', '2.4.0', false], ['1.2.3 - 2.3.4', '2.3.4', true],
    ['^1.0.0 || ^3.0.0', '3.1.0', true], ['^1.0.0 || ^3.0.0', '2.1.0', false],
    ['>=1.2.3-beta.1 <1.3.0', '1.2.3-beta.2', true], ['>=1.2.3-beta.1 <1.3.0', '1.2.4-beta.1', false], ['^1.2.3-beta.1', '1.2.3-rc', true],
    ['>= 1.2.3', '1.2.3', true], ['=1.2.3', '1.2.3+build', true], ['>*', '1.0.0', false],
  ];
  for (const [r, v, want] of T) assert.equal(S.satisfies(v, r), want, `${v} ∈ "${r}"`);
  assert.equal(S.satisfies('1.2.4-beta.1', '>=1.2.3-beta.1 <1.3.0', { includePrerelease: true }), true);
  assert.equal(S.satisfies('2.0.0-0', '>1', { includePrerelease: true }), true);
  for (const r of ['1.2.3.4', '>=x.y', '^', 'a b', '1.2-rc']) assert.equal(S.validRange(r), false, r);
  assert.equal(S.maxSatisfying(['1.0.0', '1.5.0', '2.0.0', '1.6.0-rc.1', 'bozuk'], '^1.0.0'), '1.5.0');
  assert.equal(S.maxSatisfying(['3.0.0'], '^1.0.0'), null);
});

// ---------------------------------------------------------------- uyumlu sürüm seçimi

test('uyumlu sürüm: geri çekilen, ön sürüm, API 2 ve yüksek minAppVersion atlanır; gerekçeler döner', () => {
  const sayac = good().plugins[0];
  const r = C.selectCompatibleVersion(sayac, { appVersion: APP, apiVersions: [1] });
  assert.equal(r.version.version, '1.0.0');
  const why = Object.fromEntries(r.rejected.map((x) => [x.version, x.reasons.map((y) => y.code)]));
  assert.deepEqual(why, { '0.9.0': ['yanked'], '1.1.0-beta.1': ['prerelease'], '2.0.0': ['api', 'min-app'] });
  for (const x of r.rejected) for (const y of x.reasons) assert.ok(y.message.length > 0);
});

test('uyumlu sürüm: seçenekler — ön sürüm, API 2, eski uygulama, aralık, iptal', () => {
  const sayac = good().plugins[0];
  assert.equal(C.selectCompatibleVersion(sayac, { appVersion: APP, apiVersions: [1], includePrerelease: true }).version.version, '1.1.0-beta.1');
  assert.equal(C.selectCompatibleVersion(sayac, { appVersion: '0.9.0', apiVersions: [1, 2] }).version.version, '2.0.0');
  assert.equal(C.selectCompatibleVersion(sayac, { appVersion: '0.9.0', apiVersions: [1] }).version.version, '1.0.0');
  // 0.9.0'ın ön sürümü minAppVersion 0.9.0'ı karşılamaz (SemVer §11: 0.9.0-rc.1 < 0.9.0)
  assert.equal(C.selectCompatibleVersion(sayac, { appVersion: '0.9.0-rc.1', apiVersions: [1, 2] }).version.version, '1.0.0');
  const old = C.selectCompatibleVersion(sayac, { appVersion: '0.7.9', apiVersions: [1] });
  assert.equal(old.version, null);
  assert.ok(old.rejected.find((x) => x.version === '1.0.0').reasons.some((y) => y.code === 'min-app'));
  assert.equal(C.selectCompatibleVersion(sayac, { appVersion: APP, apiVersions: [1], includeYanked: true, range: '<1.0.0' }).version.version, '0.9.0');
  assert.equal(C.selectCompatibleVersion(sayac, { appVersion: APP, apiVersions: [1], range: '^0.9.0' }).version, null);
  const rv = C.selectCompatibleVersion(sayac, { appVersion: APP, apiVersions: [1], revoked: new Set(['tr.ornek.sayac@1.0.0']) });
  assert.equal(rv.version, null);
  assert.ok(rv.rejected.find((x) => x.version === '1.0.0').reasons.some((y) => y.code === 'revoked'));
  assert.throws(() => C.selectCompatibleVersion(sayac, { appVersion: 'v0.8' }), TypeError);
  // varsayılan apiVersions = plugin-host SUPPORTED_API_VERSIONS
  assert.equal(C.selectCompatibleVersion(sayac, { appVersion: APP }).version.version, '1.0.0');
});

test('uyumlu sürüm: maxAppVersion hariçtir', () => {
  const hava = good().plugins[1];
  assert.equal(C.selectCompatibleVersion(hava, { appVersion: '0.9.5' }).version.version, '1.0.0');
  assert.equal(C.selectCompatibleVersion(hava, { appVersion: '1.0.0-rc.1' }).version.version, '1.0.0');
  const r = C.selectCompatibleVersion(hava, { appVersion: '1.0.0' });
  assert.equal(r.version, null);
  assert.deepEqual(r.rejected[0].reasons.map((x) => x.code), ['max-app']);
});

// ---------------------------------------------------------------- yayımcı önekleri

test('yayımcı öneki: bölüt sınırıyla eşleşir', () => {
  assert.equal(C.idMatchesPrefix('tr.ornek.sayac', 'tr.ornek'), true);
  assert.equal(C.idMatchesPrefix('tr.ornek', 'tr.ornek'), true);
  assert.equal(C.idMatchesPrefix('tr.ornekler.sayac', 'tr.ornek'), false);
  assert.equal(C.idMatchesPrefix('tr.orne', 'tr.ornek'), false);
  assert.equal(C.idMatchesPrefix('com.tr.ornek.x', 'tr.ornek'), false);
});

test('yayımcı öneki: ihlal, çakışma ve tek bölütlü önek reddedilir; aynı yayımcının iç içe önekleri serbest', () => {
  const a = good();
  a.plugins[1].id = 'tr.baska.hava';
  assert.deepEqual(C.validateCatalog(a).errors.map((e) => [e.code, e.path]), [['E_PREFIX', '$.plugins[1].id']]);
  const b = good();
  b.publishers[0].prefixes = ['tr'];
  assert.ok(codes(C.validateCatalog(b)).includes('E_PREFIX'));
  const c = good();
  c.publishers[0].prefixes = ['tr.ornek', 'tr.ornek.alt'];
  assert.equal(C.validateCatalog(c).ok, true);
  // aynı anahtar iki yayımcıda olamaz
  const d = good();
  d.publishers.push({ id: 'tr.ikinci', name: 'İkinci', prefixes: ['tr.ikinci'], keys: [{ ...d.publishers[0].keys[0] }] });
  assert.deepEqual(codes(C.validateCatalog(d)), ['E_KEY']);
});

// ---------------------------------------------------------------- manifest ↔ katalog girdisi

const entry = (c = good(), vi = 1) => ({ plugin: c.plugins[0], version: c.plugins[0].versions[vi], publisher: c.publishers[0] });
const signedManifest = () => JSON.parse(readFix('ornek-sayac-imzali.manifest.json').toString('utf8'));
const sampleCode = () => fs.readFileSync(new URL('../samples/plugins/ornek-sayac/main.js', import.meta.url), 'utf8');

test('manifest ↔ girdi: örnek paket katalogla tutarlı (özet, boyut, SHA-256, imzalayan, imza)', async () => {
  const m = signedManifest(), code = sampleCode();
  const r = C.checkManifestAgainstEntry(m, entry(), { code });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.manifest.id, 'tr.ornek.sayac');
  const bytes = new TextEncoder().encode(P.buildJsPackage(m, code));
  assert.deepEqual(C.checkPackageBytes(bytes, entry().version), { ok: true, errors: [] });
  const sig = await P.checkSignature(m, code, [{ publicKey: entry().publisher.keys[0].publicKey, name: 'Örnek' }]);
  assert.equal(sig.status, 'valid-trusted');
  // paket baytı ya da boyutu değişirse reddedilir
  const bad = bytes.slice(); bad[10] ^= 1;
  assert.deepEqual(C.checkPackageBytes(bad, entry().version).errors.map((e) => e.code), ['E_HASH']);
  assert.deepEqual(C.checkPackageBytes(bytes.subarray(1), entry().version).errors.map((e) => e.code), ['E_SIZE']);
});

test('manifest ↔ girdi: izin uyuşmazlığı reddedilir (fazla, eksik, ağ kökeni)', () => {
  const extra = signedManifest();
  extra.permissions = [...extra.permissions, 'modify-drawing'];
  const r1 = C.checkManifestAgainstEntry(extra, entry());
  assert.equal(r1.ok, false);
  assert.deepEqual(codes(r1), ['E_PERM']);
  assert.match(r1.errors[0].message, /modify-drawing/);
  const missing = signedManifest();
  missing.permissions = ['read-drawing', 'commands'];
  delete missing.panels;
  assert.deepEqual(codes(C.checkManifestAgainstEntry(missing, entry())), ['E_PERM']);
  const net = signedManifest();
  net.permissions = [...net.permissions, 'network'];
  net.network = ['https://veri.ornek.invalid'];
  const c = good();
  c.plugins[0].versions[1].permissions.push('network');
  c.plugins[0].versions[1].network = ['https://baska.ornek.invalid'];
  assert.deepEqual(codes(C.checkManifestAgainstEntry(net, entry(c))), ['E_NETWORK']);
  c.plugins[0].versions[1].network = ['https://veri.ornek.invalid'];
  assert.equal(C.checkManifestAgainstEntry(net, entry(c)).ok, true);
});

test('manifest ↔ girdi: kimlik, sürüm, API, imzalayan ve paket özeti denetlenir', () => {
  const v = signedManifest();
  v.version = '1.0.1';
  assert.deepEqual(codes(C.checkManifestAgainstEntry(v, entry())), ['E_MISMATCH']);
  const id = signedManifest();
  id.id = 'tr.baska.sayac';
  assert.deepEqual(codes(C.checkManifestAgainstEntry(id, entry())), ['E_MISMATCH', 'E_PREFIX']);
  const api = signedManifest();
  const e2 = entry(); e2.version = { ...e2.version, apiVersion: 2 };
  assert.deepEqual(codes(C.checkManifestAgainstEntry(api, e2)), ['E_MISMATCH']);
  const unsigned = signedManifest();
  delete unsigned.signature;
  assert.deepEqual(codes(C.checkManifestAgainstEntry(unsigned, entry())), ['E_SIGNER']);
  assert.equal(C.checkManifestAgainstEntry(unsigned, entry(), { requireSignature: false }).ok, true);
  const other = signedManifest();
  other.signature.publicKey = Buffer.alloc(32, 7).toString('base64');
  assert.deepEqual(codes(C.checkManifestAgainstEntry(other, entry())), ['E_SIGNER']);
  assert.deepEqual(codes(C.checkManifestAgainstEntry(signedManifest(), entry(), { code: sampleCode() + '\n// kurcalandı' })), ['E_HASH']);
  const bad = codes(C.checkManifestAgainstEntry({ id: 'x' }, entry()));
  assert.ok(bad.length > 0 && bad.every((c) => c === 'E_MANIFEST'), bad.join());
  assert.deepEqual(codes(C.checkManifestAgainstEntry(signedManifest(), {})), ['E_MISMATCH']);
});

// ---------------------------------------------------------------- RFC 3339, SPDX, anahtar kimliği

test('RFC 3339: geçerli/geçersiz tarih-saat ve saat dilimi hesabı', () => {
  assert.equal(C.parseRfc3339('2026-12-14T10:00:00Z'), Date.UTC(2026, 11, 14, 10));
  assert.equal(C.parseRfc3339('2026-12-14T13:00:00+03:00'), Date.UTC(2026, 11, 14, 10));
  assert.equal(C.parseRfc3339('2026-12-14t10:00:00.25z'), Date.UTC(2026, 11, 14, 10, 0, 0, 250));
  assert.equal(C.parseRfc3339('2024-02-29T00:00:00Z'), Date.UTC(2024, 1, 29));
  assert.equal(C.parseRfc3339('2016-12-31T23:59:60Z'), Date.UTC(2016, 11, 31, 23, 59, 59));
  assert.equal(C.parseRfc3339('2017-01-01T02:59:60+03:00'), Date.UTC(2016, 11, 31, 23, 59, 59));
  for (const s of ['2026-02-29T00:00:00Z', '1900-02-29T00:00:00Z', '2026-13-01T00:00:00Z', '2026-12-14T24:00:00Z', '2026-12-14T10:00:00', '2026-12-14 10:00:00Z',
    '2026-12-14T10:00Z', '2026-12-14T10:00:00+0300', '2026-12-14T10:00:60Z', '2026-12-14T10:00:00+24:00', '2026-12-14', 20261214]) {
    assert.equal(C.parseRfc3339(s), null, String(s));
  }
});

test('SPDX: ifade söz dizimi ve GPL-3 uyum politikası', () => {
  const T = [
    ['GPL-3.0-or-later', true, true], ['gpl-3.0-only', true, true], ['MIT', true, true], ['MIT OR Apache-2.0', true, true],
    ['(MIT AND BSD-3-Clause) OR LicenseRef-X', true, true], ['MIT AND LicenseRef-X', true, false], ['LicenseRef-Kapali', true, false],
    ['AGPL-3.0-only', true, false], ['AGPL-3.0-only OR MIT', true, true], ['GPL-2.0-only', true, false], ['Apache-2.0 WITH LLVM-exception', true, true],
    ['GPL-3.0-or-later WITH Bilinmeyen-exception', true, false], ['Proprietary', true, false],
    ['GPL-3.0', false, false], ['GPL-2.0+', false, false], ['MIT+', false, false], ['MIT or Apache-2.0', false, false], ['MIT AND', false, false],
    ['(MIT', false, false], ['MIT)', false, false], ['', false, false], ['MIT WITH', false, false], ['M!T', false, false],
  ];
  for (const [e, ok, compat] of T) {
    const r = C.parseSpdxExpression(e);
    assert.equal(r.ok, ok, `${e}: ${r.error}`);
    assert.equal(r.compatible, compat, e);
    if (!ok) assert.ok(r.error.length > 0);
  }
  assert.deepEqual(C.parseSpdxExpression('mit OR apache-2.0').licenses, ['MIT', 'Apache-2.0']);
  assert.match(C.parseSpdxExpression('GPL-3.0').error, /GPL-3\.0-only/);
});

test('anahtar kimliği: SHA-256(ham genel anahtar); hatalı uzunluk reddedilir', () => {
  const k = Buffer.alloc(32, 1);
  assert.equal(C.catalogKeyId(k.toString('base64')), crypto.createHash('sha256').update(k).digest('hex'));
  assert.throws(() => C.catalogKeyId(Buffer.alloc(31).toString('base64')));
});

// ---------------------------------------------------------------- JSON Şeması ile kod tutarlılığı

test('JSON Şeması: alan listeleri, zorunlu alanlar, izin adları ve biçim adı kodla aynı', () => {
  const s = JSON.parse(fs.readFileSync(new URL('../docs/schemas/catalog-v1.schema.json', import.meta.url), 'utf8'));
  assert.equal(s.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.equal(s.properties.schema.const, C.CATALOG_SCHEMA);
  const same = (a, b, what) => assert.deepEqual([...a].sort(), [...b].sort(), what);
  same(Object.keys(s.properties), C.CATALOG_FIELDS.root, 'kök');
  same(s.required, C.CATALOG_FIELDS.rootRequired, 'kök zorunlu');
  same(Object.keys(s.$defs.publisher.properties), C.CATALOG_FIELDS.publisher, 'yayımcı');
  same(s.$defs.publisher.required, C.CATALOG_FIELDS.publisherRequired, 'yayımcı zorunlu');
  same(Object.keys(s.$defs.plugin.properties), C.CATALOG_FIELDS.plugin, 'eklenti');
  same(s.$defs.plugin.required, C.CATALOG_FIELDS.pluginRequired, 'eklenti zorunlu');
  same(Object.keys(s.$defs.version.properties), C.CATALOG_FIELDS.version, 'sürüm');
  same(s.$defs.version.required, C.CATALOG_FIELDS.versionRequired, 'sürüm zorunlu');
  same(Object.keys(s.properties.revocations.properties), C.CATALOG_FIELDS.revocations, 'iptaller');
  same(Object.keys(s.properties.signatures.items.properties), C.CATALOG_FIELDS.signature, 'imza');
  same(s.$defs.permission.enum, P.PERMISSION_NAMES, 'izinler');
  assert.equal(s.$defs.version.properties.size.maximum, C.CATALOG_LIMITS.packageBytes);
  assert.equal(new RegExp(s.$defs.reverseDomainId.pattern).source, P.ID_RE.source);
  for (const v of ['1.2.3-rc.1', '0.0.0', '1.2.3+b']) assert.equal(new RegExp(s.$defs.semver.pattern).test(v), S.valid(v), v);
});
