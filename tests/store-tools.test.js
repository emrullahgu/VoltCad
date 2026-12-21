// Eklenti mağazası yayımcı araçları: tools/eklenti-paketle.mjs, tools/katalog.mjs, tools/eklenti-imzala.mjs (yayinla-taslak).
// Kabul (docs/arastirma/2026-12-13-dalga-4-plani.md §3.6 store-publisher-tools):
//   aynı klasörden iki paketleme bayt bayt aynı çıktıyı verir (Windows / Unix: yol ayırıcı ve CRLF normalize);
//   imzala → doğrula → kurcala → reddet zinciri çalışır; kök döndürme store-trust doğrulayıcısıyla uçtan uca geçer;
//   .key.pem için .gitignore denetimi yapılır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'three/examples/jsm/libs/fflate.module.js';
import * as PK from '../tools/eklenti-paketle.mjs';
import * as KT from '../tools/katalog.mjs';
import { publishDraft } from '../tools/eklenti-imzala.mjs';
import * as P from '../src/plugin-host.js';
import * as C from '../src/store/catalog.js';
import * as T from '../src/store/trust.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.parse('2026-12-21T00:00:00Z');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vc-store-tools-'));
const codes = (r) => (r.errors || []).map((e) => e.code);
const unsign = (c) => { const x = structuredClone(c); delete x.signatures; return x; };
const HAS_GIT = !spawnSync('git', ['--version'], { windowsHide: true }).error;

const MANIFEST = { id: 'tr.ornek.sayac', name: 'Örnek sayaç', version: '1.2.0', apiVersion: 1, description: 'Nesneleri sayar.', license: 'GPL-3.0-or-later', permissions: ['read-drawing'] };
const CODE = 'export default function (api) {\n  return api;\n}\n';

/** Eklenti klasörü yazar. crlf: Windows biçimi (CRLF + BOM); order: dosya yazma sırası */
function writePluginDir(dir, { crlf = false, manifest = MANIFEST, code = CODE, extras = { LICENSE: 'GPL-3.0-or-later\n' }, reverse = false, mtime = null } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const conv = (s) => (crlf ? '\uFEFF' + s.replace(/\n/g, '\r\n') : s);
  const files = [['manifest.json', JSON.stringify(manifest, null, crlf ? 4 : 2) + '\n'], ['main.js', code], ...Object.entries(extras)];
  if (reverse) files.reverse();
  for (const [n, s] of files) {
    fs.writeFileSync(path.join(dir, n), n === 'manifest.json' && crlf ? s.replace(/\n/g, '\r\n') : conv(s));
    if (mtime) fs.utimesSync(path.join(dir, n), mtime, mtime);
  }
  return dir;
}
const KEYS = Object.fromEntries(['pub', 'pub2', 'r1', 'r2', 'r3', 'r4', 'r5', 'c1', 'c2', 't1'].map((n) => [n, KT.generateKey()]));

// ---------------------------------------------------------------- deterministik paketleme

test('normalizeText ve zipDate: BOM/CRLF normalize; DOS tarihi alt sınırı ve 2 saniye çözünürlük', () => {
  assert.equal(PK.normalizeText('\uFEFFa\r\nb\r\n'), 'a\nb\n');
  assert.equal(PK.normalizeText('a\rb'), 'a\rb'); // tek CR korunur (yalnız CRLF)
  const d = PK.zipDate(0);
  assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()], [1980, 0, 1, 0, 0, 0]);
  const e = PK.zipDate(Date.parse('2026-12-21T10:20:31Z') / 1000);
  assert.deepEqual([e.getFullYear(), e.getMonth(), e.getDate(), e.getHours(), e.getMinutes(), e.getSeconds()], [2026, 11, 21, 10, 20, 30]);
  assert.equal(PK.sourceDateEpoch({}), PK.DOS_EPOCH);
  assert.equal(PK.sourceDateEpoch({ SOURCE_DATE_EPOCH: '1766300000' }), 1766300000);
  assert.throws(() => PK.sourceDateEpoch({ SOURCE_DATE_EPOCH: '1e9' }));
});

test('aynı içerik → bayt bayt aynı paket: LF/CRLF+BOM, farklı dosya tarihi ve yazma sırası, imzalı ve imzasız', async () => {
  const base = tmp();
  try {
    const a = writePluginDir(path.join(base, 'unix'));
    const b = writePluginDir(path.join(base, 'windows'), { crlf: true, reverse: true, mtime: new Date('2031-05-05T05:05:05Z') });
    for (const opts of [{}, { privatePem: KEYS.pub.privatePem }, { level: 0 }]) {
      const ra = await PK.buildPackage(a, { epoch: PK.DOS_EPOCH, ...opts });
      const rb = await PK.buildPackage(b, { epoch: PK.DOS_EPOCH, ...opts });
      assert.ok(Buffer.from(ra.bytes).equals(Buffer.from(rb.bytes)), JSON.stringify(opts));
      assert.equal(ra.sha256, rb.sha256);
      assert.equal(ra.packageHash, rb.packageHash);
    }
    const r = await PK.buildPackage(a, { epoch: PK.DOS_EPOCH, privatePem: KEYS.pub.privatePem });
    assert.equal(r.fileName, 'tr.ornek.sayac-1.2.0.vcplugin');
    assert.deepEqual(r.entries, ['LICENSE', 'main.js', 'manifest.json', 'signature.json']);
    // paketin her girdisi: DOS tarih 1980-01-01 00:00 (0x00210000), işletim sistemi 0, dış öznitelik 0, adlar "/" ayırıcısız kökte
    const buf = Buffer.from(r.bytes);
    let off = buf.indexOf(Buffer.from([0x50, 0x4b, 1, 2])), n = 0;
    while (off >= 0 && buf.readUInt32LE(off) === 0x02014b50) {
      assert.equal(buf[off + 5], 0, 'os');
      assert.equal(buf.readUInt32LE(off + 12), 0x00210000, 'dos tarih');
      assert.equal(buf.readUInt32LE(off + 38), 0, 'attrs');
      const nl = buf.readUInt16LE(off + 28), el = buf.readUInt16LE(off + 30), cl = buf.readUInt16LE(off + 32);
      assert.ok(!buf.subarray(off + 46, off + 46 + nl).toString().includes('\\'));
      off += 46 + nl + el + cl; n++;
    }
    assert.equal(n, 4);
    // yükleyici paketi okur, imza normalleştirilmiş içerikle tutar
    const pkg = P.parsePluginPackage(r.fileName, r.bytes);
    assert.equal(pkg.code, CODE);
    assert.equal((await P.checkSignature(pkg.manifest, pkg.code, [], [KT.NODE_VERIFIERS[0]])).status, 'valid-untrusted');
    assert.equal(P.packageHash(pkg.manifest, pkg.code), r.packageHash);
    // SOURCE_DATE_EPOCH çıktıyı değiştirir ama yine deterministiktir
    const s1 = await PK.buildPackage(a, { epoch: 1766300000 }), s2 = await PK.buildPackage(b, { epoch: 1766300000 });
    assert.equal(s1.sha256, s2.sha256);
    assert.notEqual(s1.sha256, (await PK.buildPackage(a, { epoch: PK.DOS_EPOCH })).sha256);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('paketleme saat diliminden bağımsız (process.env.TZ değiştirilerek aynı SHA-256)', async () => {
  // Not: Windows'ta alt sürece verilen TZ ortam değişkeni dikkate alınmıyor; çalışma anında process.env.TZ ataması ise
  // Node'un saat dilimi önbelleğini her platformda sıfırlıyor. Atamanın etkili olduğu getHours ile doğrulanır.
  const base = tmp();
  const saved = process.env.TZ;
  try {
    writePluginDir(base);
    const shas = [], hours = new Set();
    for (const tz of ['UTC', 'America/New_York', 'Asia/Tokyo', 'Pacific/Kiritimati']) {
      process.env.TZ = tz;
      hours.add(new Date(0).getHours());
      shas.push((await PK.buildPackage(base, { epoch: 1766300000 })).sha256);
    }
    assert.ok(hours.size > 1, 'saat dilimi değişmedi');
    assert.equal(new Set(shas).size, 1, shas.join(' '));
  } finally {
    if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved;
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('paket klasörü kuralları: geçersiz manifest, tutmayan eski imza, sembolik bağ, yalnız izinli ek dosyalar', async () => {
  const base = tmp();
  try {
    const dir = writePluginDir(path.join(base, 'p'), { extras: { 'LICENSE': 'x\n', 'README.md': 'oku\n', 'gizli.key.pem': 'GİZLİ\n', 'notlar.txt': 'n\n' } });
    const r = await PK.buildPackage(dir);
    assert.deepEqual(r.entries, ['LICENSE', 'README.md', 'main.js', 'manifest.json']);
    // klasörde LF ile imzalanmış signature.json, CRLF'li kopyada da tutar (imza normalleştirilmiş içerik üzerinden)
    const signed = await PK.buildPackage(dir, { privatePem: KEYS.pub.privatePem });
    fs.writeFileSync(path.join(dir, 'signature.json'), JSON.stringify(signed.signature));
    assert.equal((await PK.buildPackage(dir)).sha256, signed.sha256);
    fs.writeFileSync(path.join(dir, 'main.js'), CODE + '// değişti\n');
    await assert.rejects(PK.buildPackage(dir), /imza/i);
    assert.ok((await PK.buildPackage(dir, { privatePem: KEYS.pub.privatePem })).signature);
    fs.unlinkSync(path.join(dir, 'signature.json'));
    await assert.rejects(PK.buildPackage(dir, { allowUnsigned: false }), /imzasız/);
    const bad = writePluginDir(path.join(base, 'bad'), { manifest: { ...MANIFEST, id: 'Kötü Kimlik' } });
    await assert.rejects(PK.buildPackage(bad), /Manifest/);
    // ana dosya sembolik bağ olamaz (sembolik bağ oluşturulamayan sistemde atlanır)
    const ln = writePluginDir(path.join(base, 'ln'));
    fs.renameSync(path.join(ln, 'main.js'), path.join(base, 'disarida.js'));
    let linked = true;
    try { fs.symlinkSync(path.join(base, 'disarida.js'), path.join(ln, 'main.js'), 'file'); } catch { linked = false; }
    if (linked) await assert.rejects(PK.buildPackage(ln), /sembolik/);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- imzala → doğrula → kurcala → reddet

/** Paketi açıp main.js'i değiştirerek yeniden sıkıştırır (signature.json aynen kalır) */
function tamperZip(bytes, fileName) {
  const pkg = P.parsePluginPackage(fileName, bytes);
  const sig = pkg.manifest.signature;
  const m = { ...pkg.manifest }; delete m.signature;
  return zipSync({ 'manifest.json': P.utf8(JSON.stringify(m)), 'main.js': P.utf8(pkg.code + 'fetch("https://kotu.invalid");\n'), 'signature.json': P.utf8(JSON.stringify(sig)) });
}

async function buildRepo({ catalogSigner = 'c1', rootKeys = null } = {}) {
  const base = tmp();
  const pkgR = await PK.buildPackage(writePluginDir(path.join(base, 'p')), { privatePem: KEYS.pub.privatePem, epoch: PK.DOS_EPOCH });
  const { draft, warnings } = await publishDraft(pkgR.bytes, { name: pkgR.fileName, url: `https://indir.ornek.invalid/${pkgR.fileName}`, minAppVersion: '0.9.0', published: '2026-12-20T10:00:00Z', now: NOW });
  fs.rmSync(base, { recursive: true, force: true });
  let cat = KT.newCatalog({ now: NOW, days: 30 });
  cat = KT.addPublisher(cat, { id: 'tr.ornek', name: 'Örnek Yayımcı', prefixes: ['tr.ornek'], publicKeys: [KEYS.pub.publicKey] });
  cat = KT.addDraft(cat, draft, { publisher: 'tr.ornek', source: 'https://kod.ornek.invalid/sayac' });
  cat = KT.bumpCatalog(cat, { now: NOW, days: 30 });
  cat = KT.signCatalog(cat, [KEYS[catalogSigner].privatePem]);
  const root = KT.signRoot(rootKeys || KT.createRoot({ expires: '2027-12-01T00:00:00Z', roles: {
    root: { keys: ['r1', 'r2', 'r3'].map((n) => KEYS[n].publicKey), threshold: 2 },
    catalog: { keys: [KEYS.c1.publicKey], threshold: 1 }, timestamp: { keys: [KEYS.t1.publicKey], threshold: 1 } } }), [KEYS.r1.privatePem, KEYS.r2.privatePem]);
  const ts = KT.signTimestamp(KT.makeTimestamp(cat, { now: NOW, days: 7 }), [KEYS.t1.privatePem]);
  return { pkgR, draft, warnings, cat, root, ts };
}

test('imzala → doğrula → kurcala → reddet: paket, taslak, katalog ve timestamp', async () => {
  const { pkgR, draft, warnings, cat, root, ts } = await buildRepo();
  assert.deepEqual(warnings, []);
  assert.equal(draft.schema, KT.DRAFT_SCHEMA);
  assert.equal(draft.version.sha256, pkgR.sha256);
  assert.equal(draft.version.packageHash, pkgR.packageHash);
  assert.equal(draft.signer.keyid, KEYS.pub.keyid);
  assert.equal(draft.plugin.license, 'GPL-3.0-or-later');
  // doğrula: istemci iş akışı geçer; katalog girdisi paketle birebir tutar
  const ok = await KT.verifyAll({ root, timestamp: ts, catalog: cat, now: NOW });
  assert.ok(ok.ok, JSON.stringify(ok.errors));
  const ve = ok.index.plugins.get('tr.ornek.sayac').versions[0];
  assert.ok(C.checkPackageBytes(pkgR.bytes, ve).ok);
  const pkg = P.parsePluginPackage(pkgR.fileName, pkgR.bytes);
  assert.ok(C.checkManifestAgainstEntry(pkg.manifest, { plugin: ok.index.plugins.get('tr.ornek.sayac'), version: ve, publisher: ok.index.publishers.get('tr.ornek') }, { code: pkg.code }).ok);
  // kurcala: paket içeriği değişince imza, taslak ve katalog özeti reddeder
  const bad = tamperZip(pkgR.bytes, pkgR.fileName);
  const bp = P.parsePluginPackage('x.vcplugin', bad);
  assert.equal((await P.checkSignature(bp.manifest, bp.code, [], [KT.NODE_VERIFIERS[0]])).status, 'invalid');
  await assert.rejects(publishDraft(bad, { url: 'https://indir.ornek.invalid/x.vcplugin', minAppVersion: '0.9.0' }), /imza/i);
  assert.ok(!C.checkPackageBytes(bad, ve).ok);
  // imzasız paket taslak olamaz
  const base = tmp();
  try {
    const unsigned = await PK.buildPackage(writePluginDir(path.join(base, 'u')));
    await assert.rejects(publishDraft(unsigned.bytes, { url: 'https://indir.ornek.invalid/u.vcplugin', minAppVersion: '0.9.0' }), /imzasız/);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
  // kurcala: katalog imzadan sonra değişti → timestamp özeti tutmaz; timestamp yeniden üretilse de katalog imzası tutmaz
  const cat2 = structuredClone(cat);
  cat2.plugins[0].versions[0].sha256 = '0'.repeat(64);
  assert.ok(codes(await KT.verifyAll({ root, timestamp: ts, catalog: cat2, now: NOW })).includes('E_DIGEST'));
  const ts2 = KT.signTimestamp(KT.makeTimestamp(cat2, { now: NOW }), [KEYS.t1.privatePem]);
  assert.ok(codes(await KT.verifyAll({ root, timestamp: ts2, catalog: cat2, now: NOW })).includes('E_THRESHOLD'));
  // yetkisiz anahtarla imzalı katalog ve timestamp reddedilir
  const r3 = await buildRepo({ catalogSigner: 'c2' });
  assert.ok(codes(await KT.verifyAll({ root: r3.root, timestamp: r3.ts, catalog: r3.cat, now: NOW })).includes('E_THRESHOLD'));
  const tsBad = KT.signTimestamp(KT.makeTimestamp(cat, { now: NOW }), [KEYS.c1.privatePem]);
  assert.ok(codes(await KT.verifyAll({ root, timestamp: tsBad, catalog: cat, now: NOW })).includes('E_THRESHOLD'));
  // süresi geçmiş timestamp
  assert.ok(codes(await KT.verifyAll({ root, timestamp: ts, catalog: cat, now: NOW + 8 * 86400000 })).includes('E_EXPIRED'));
});

test('katalog düzenleme: imzalayan/yayımcı uyuşmazlığı, aynı sürüm, iptal, geri çekme, yenileme imzaları siler', async () => {
  const { draft, cat } = await buildRepo();
  assert.throws(() => KT.addDraft(cat, draft, {}), /zaten var/);
  let c = KT.addPublisher(cat, { id: 'tr.baska', name: 'Başka', prefixes: ['tr.baska'], publicKeys: [KEYS.pub2.publicKey] });
  assert.equal(c.signatures, undefined); // değişiklik imzaları siler
  const other = structuredClone(draft);
  other.version.version = '1.3.0';
  assert.throws(() => KT.addDraft(c, other, { publisher: 'tr.baska' }), /başka bir yayımcıya/);
  const wrongSigner = structuredClone(other);
  wrongSigner.signer = { keyid: KEYS.pub2.keyid, publicKey: KEYS.pub2.publicKey };
  assert.throws(() => KT.addDraft(c, wrongSigner, {}), /anahtarlarından biri değil/);
  assert.throws(() => KT.addDraft(c, { ...draft, schema: 'x' }, {}), /taslağı geçersiz/);
  c = KT.revokeVersion(c, 'tr.ornek.sayac@1.3.0');
  assert.throws(() => KT.addDraft(c, other, {}), /iptal/);
  c = KT.revokeKey(c, KEYS.pub.keyid);
  const v14 = structuredClone(draft); v14.version.version = '1.4.0';
  assert.throws(() => KT.addDraft(c, v14, {}), /iptal edilmiş/);
  c = KT.yankVersion(c, 'tr.ornek.sayac@1.2.0', 'Hata');
  assert.deepEqual(c.plugins[0].versions[0].yanked, { reason: 'Hata' });
  assert.throws(() => KT.yankVersion(c, 'tr.ornek.sayac@9.9.9'), /yok/);
  assert.throws(() => KT.revokeKey(c, 'ABC'), /onaltılık/);
  const b = KT.bumpCatalog(cat, { now: NOW + 86400000, days: 10 });
  assert.equal(b.catalogVersion, cat.catalogVersion + 1);
  assert.equal(b.signatures, undefined);
  assert.equal(b.generatedAt, '2026-12-22T00:00:00Z');
  assert.throws(() => KT.makeTimestamp(b), /imzalayın/);
  const prev = { version: 4, catalog: { catalogVersion: 99 } };
  assert.throws(() => KT.makeTimestamp(cat, { prev }), /geri sarma/);
  assert.equal(KT.makeTimestamp(cat, { prev: { version: 4, catalog: { catalogVersion: 1 } }, now: NOW }).version, 5);
  // imzalar keyid'e göre sıralı ve aynı anahtar ikinci kez imzalayınca yinelenmez (Ed25519 deterministik)
  const s1 = KT.signCatalog(cat, [KEYS.c2.privatePem, KEYS.c1.privatePem]);
  assert.deepEqual(s1.signatures.map((s) => s.keyid), [...s1.signatures.map((s) => s.keyid)].sort());
  assert.deepEqual(KT.signCatalog(s1, [KEYS.c1.privatePem]).signatures, s1.signatures);
  // kayan noktalı sayı katalog kuralına aykırı (ör. elle düzenlenmiş dosya)
  assert.throws(() => KT.assertCatalog({ ...cat, catalogVersion: 1.5 }), /geçersiz/);
});

// ---------------------------------------------------------------- kök döndürme (store-trust ile uçtan uca)

test('kök döndürme: aday eski ve yeni eşikle imzalanınca store-trust zinciri kabul eder, rol döndürmesi görülür', async () => {
  const pubs = (names) => names.map((n) => ({ publicKey: KEYS[n].publicKey, name: n }));
  const v1u = KT.createRoot({ expires: '2027-12-01T00:00:00Z', roles: { root: { keys: pubs(['r1', 'r2', 'r3']), threshold: 2 }, catalog: { keys: pubs(['c1']) }, timestamp: { keys: pubs(['t1']) } } });
  assert.equal(v1u.version, 1);
  assert.equal(v1u.keys.length, 5);
  let v1 = KT.signRoot(v1u, [KEYS.r1.privatePem]);
  let st = await KT.rootSigningStatus(v1, { now: NOW });
  assert.equal(st.ok, false);
  assert.equal(st.own.count, 1);
  v1 = KT.signRoot(v1, [KEYS.r2.privatePem]);
  st = await KT.rootSigningStatus(v1, { now: NOW });
  assert.ok(st.ok);
  assert.deepEqual(st.policy, []); // 2/3 eşik, roller ayrı, süre politikaya uygun
  assert.ok((await T.verifyInitialRoot(v1, { now: NOW, verifiers: KT.NODE_VERIFIERS })).ok);

  // v2: kök r3 → r4, r5 (r2 kalır); katalog c1 → c2; timestamp aynen kopyalanır
  const v2u = KT.rotateRoot(v1, { expires: '2028-06-01T00:00:00Z', roles: { root: { keys: pubs(['r2', 'r4', 'r5']), threshold: 2 }, catalog: { keys: pubs(['c2']), threshold: 1 } } });
  assert.equal(v2u.version, 2);
  assert.deepEqual(v2u.roles.timestamp, v1.roles.timestamp);
  assert.equal(v2u.signatures, undefined);
  // yalnız yeni anahtarlar: yeni eşik tutar, eskisi tutmaz → zincir reddeder
  let v2 = KT.signRoot(v2u, [KEYS.r4.privatePem, KEYS.r5.privatePem]);
  st = await KT.rootSigningStatus(v2, { prevRoot: v1, now: NOW });
  assert.ok(st.own.ok && !st.prev.ok && !st.ok);
  assert.ok(codes(await T.updateRoot(v1, v2, { verifiers: KT.NODE_VERIFIERS })).includes('E_THRESHOLD'));
  // yalnız eski anahtarlar (r1, r3): eski eşik tutar, yeni tutmaz → reddeder
  const v2old = KT.signRoot(v2u, [KEYS.r1.privatePem, KEYS.r3.privatePem]);
  assert.ok(codes(await T.updateRoot(v1, v2old, { verifiers: KT.NODE_VERIFIERS })).includes('E_THRESHOLD'));
  // r1 (eski) + r2 (ikisinde) + r4 (yeni): eski 2/3, yeni 2/3 → kabul
  v2 = KT.signRoot(v2u, [KEYS.r1.privatePem, KEYS.r2.privatePem, KEYS.r4.privatePem]);
  st = await KT.rootSigningStatus(v2, { prevRoot: v1, now: NOW });
  assert.ok(st.ok, JSON.stringify(st));

  // yeni katalog anahtarıyla imzalı depo, v1 çapası + [v2] zinciriyle uçtan uca geçer; döndürme bildirilir
  const { cat } = await buildRepo();
  const catNew = KT.signCatalog(unsign(cat), [KEYS.c2.privatePem]);
  const tsNew = KT.signTimestamp(KT.makeTimestamp(catNew, { now: NOW }), [KEYS.t1.privatePem]);
  const ok = await KT.verifyAll({ root: v1, chain: [v2], timestamp: tsNew, catalog: catNew, now: NOW });
  assert.ok(ok.ok, JSON.stringify(ok.errors));
  assert.equal(ok.root.version, 2);
  assert.deepEqual(ok.rotated, { catalog: true, timestamp: false });
  assert.equal(ok.state.rootVersion, 2);
  // zincirsiz (yalnız v1) yeni katalog anahtarı tanınmaz; eski anahtarlı katalog v2'den sonra reddedilir
  assert.ok(codes(await KT.verifyAll({ root: v1, timestamp: tsNew, catalog: catNew, now: NOW })).includes('E_THRESHOLD'));
  const catOld = KT.signCatalog(unsign(cat), [KEYS.c1.privatePem]);
  const tsOld = KT.signTimestamp(KT.makeTimestamp(catOld, { now: NOW }), [KEYS.t1.privatePem]);
  assert.ok(codes(await KT.verifyAll({ root: v1, chain: [v2], timestamp: tsOld, catalog: catOld, now: NOW })).includes('E_THRESHOLD'));
  // sürüm atlama (v1 → v3) ve geri sarma reddedilir; zincir sonundaki kökün süresi denetlenir
  const v3u = KT.rotateRoot(v2, { expires: '2027-01-01T00:00:00Z' });
  const v3 = KT.signRoot(v3u, [KEYS.r2.privatePem, KEYS.r4.privatePem, KEYS.r5.privatePem]);
  assert.ok(codes(await T.updateRoot(v1, v3, { verifiers: KT.NODE_VERIFIERS })).includes('E_ROOT_VERSION'));
  assert.ok(codes(await T.updateRoot(v2, v1, { verifiers: KT.NODE_VERIFIERS })).includes('E_ROLLBACK'));
  const chain3 = await T.updateRootChain(v1, [v2, v3], { now: Date.parse('2027-02-01T00:00:00Z'), verifiers: KT.NODE_VERIFIERS });
  assert.equal(chain3.steps, 2);
  assert.ok(codes(chain3).includes('E_EXPIRED'));
  // politika uyarısı: 1/1 kök eşiği ve rol paylaşımı
  const weak = KT.createRoot({ expires: '2027-06-01T00:00:00Z', roles: { root: { keys: pubs(['r1']) }, catalog: { keys: pubs(['r1']) }, timestamp: { keys: pubs(['t1']) } } });
  const ws = await KT.rootSigningStatus(KT.signRoot(weak, [KEYS.r1.privatePem]), { now: NOW });
  assert.ok(ws.ok);
  assert.deepEqual(ws.policy.map((w) => w.code).sort(), ['W_ROLE_SHARED', 'W_ROOT_KEYS', 'W_ROOT_THRESHOLD']);
  assert.throws(() => KT.createRoot({ expires: '2027-06-01T00:00:00Z', roles: { root: { keys: pubs(['r1']), threshold: 2 }, catalog: { keys: pubs(['c1']) }, timestamp: { keys: pubs(['t1']) } } }), /Eşik/);
  assert.throws(() => KT.createRoot({ expires: '2027-06-01T00:00:00Z', roles: { root: { keys: ['abc'] }, catalog: { keys: pubs(['c1']) }, timestamp: { keys: pubs(['t1']) } } }));
});

// ---------------------------------------------------------------- .gitignore denetimi

test('gitignoreMatches: basit desenler ve geri alma', () => {
  assert.equal(KT.gitignoreMatches('node_modules/\n*.key.pem\n', 'yayinci.key.pem'), true);
  assert.equal(KT.gitignoreMatches('*.pem\n!yayinci.key.pem\n', 'yayinci.key.pem'), false);
  assert.equal(KT.gitignoreMatches('# *.key.pem\n', 'a.key.pem'), false);
  assert.equal(KT.gitignoreMatches('gizli/*.key.pem\n', 'a.key.pem'), false); // yol içeren desen yedekte değerlendirilmez
  assert.equal(KT.gitignoreMatches('**/*.key.pem\r\n', 'a.key.pem'), true);
});

test('.key.pem için .gitignore denetimi: depo dışı serbest, yok sayılmayan ya da izlenen anahtar reddedilir', { skip: !HAS_GIT && 'git yok' }, () => {
  const base = tmp();
  try {
    const out = path.join(base, 'depo-disi');
    fs.mkdirSync(out);
    assert.equal(KT.keyFileGitStatus(path.join(out, 'a.key.pem')).inRepo, false);
    KT.writeKeyFile(path.join(out, 'a.key.pem'), KEYS.pub.privatePem);
    assert.throws(() => KT.writeKeyFile(path.join(out, 'a.key.pem'), KEYS.pub.privatePem)); // üzerine yazmaz
    assert.throws(() => KT.writeKeyFile(path.join(out, 'a.pem'), KEYS.pub.privatePem), /\.key\.pem/);

    const repo = path.join(base, 'depo');
    fs.mkdirSync(repo);
    const g = (...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8', windowsHide: true });
    assert.equal(g('init', '-q').status, 0);
    const key = path.join(repo, 'yayinci.key.pem');
    const st = KT.keyFileGitStatus(key);
    assert.ok(st.inRepo && !st.ignored && st.method === 'git');
    assert.throws(() => KT.writeKeyFile(key, KEYS.pub.privatePem), /gitignore/);
    assert.equal(fs.existsSync(key), false);
    // eklenti-imzala anahtar da aynı denetimi yapar
    const r = spawnSync(process.execPath, [path.join(ROOT_DIR, 'tools', 'eklenti-imzala.mjs'), 'anahtar', path.join(repo, 'k')], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /gitignore/);
    assert.equal(fs.existsSync(path.join(repo, 'k.key.pem')), false);
    fs.writeFileSync(path.join(repo, '.gitignore'), '*.key.pem\n');
    KT.writeKeyFile(key, KEYS.pub.privatePem);
    assert.ok(KT.keyFileGitStatus(key).ignored);
    assert.equal(KT.keyFileWarning(key), null);
    // izlenen (zorla eklenmiş) anahtar: yok sayılsa da reddedilir
    assert.equal(g('add', '-f', 'yayinci.key.pem').status, 0);
    assert.ok(KT.keyFileGitStatus(key).tracked);
    assert.match(KT.keyFileWarning(key), /İZLENİYOR/);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- CLI uçtan uca

test('CLI: anahtar → paketle → taslak → kök → katalog → timestamp → doğrula (alt süreçler, geçici klasörde)', { skip: !HAS_GIT && 'git yok' }, () => {
  const base = tmp();
  try {
    const run = (tool, ...args) => {
      const r = spawnSync(process.execPath, [path.join(ROOT_DIR, 'tools', tool), ...args], { cwd: base, encoding: 'utf8', windowsHide: true });
      return { ...r, out: r.stdout + r.stderr };
    };
    const ok = (tool, ...args) => { const r = run(tool, ...args); assert.equal(r.status, 0, `${tool} ${args.join(' ')}\n${r.out}`); return r.stdout; };
    const pubOf = (out) => /: ([A-Za-z0-9+/]{43}=)/.exec(out)[1];
    const pub = {};
    for (const n of ['yay', 'k1', 'k2', 'k3', 'kat', 'zam']) pub[n] = pubOf(ok('katalog.mjs', 'anahtar', n));
    writePluginDir(path.join(base, 'eklenti'), { crlf: true });
    const p1 = JSON.parse(ok('eklenti-paketle.mjs', 'eklenti', '--anahtar', 'yay.key.pem'));
    const p2 = JSON.parse(ok('eklenti-paketle.mjs', 'eklenti', '--anahtar', 'yay.key.pem', '--cikti', 'ikinci.vcplugin'));
    assert.equal(p1.sha256, p2.sha256);
    assert.ok(Buffer.from(fs.readFileSync(path.join(base, p1.file))).equals(fs.readFileSync(path.join(base, 'ikinci.vcplugin'))));
    assert.match(ok('eklenti-imzala.mjs', 'dogrula', p1.file), /valid-untrusted/);
    ok('eklenti-imzala.mjs', 'yayinla-taslak', p1.file, '--url', `https://indir.ornek.invalid/${p1.file}`, '--min-app', '0.9.0', '--cikti', 'taslak.json');
    ok('katalog.mjs', 'kok-olustur', '--cikti', 'root.json', '--kok', `${pub.k1},${pub.k2},${pub.k3}`, '--kok-esik', '2', '--katalog', pub.kat, '--timestamp', pub.zam, '--sure', '365');
    assert.match(ok('katalog.mjs', 'kok-imzala', 'root.json', 'k1.key.pem'), /henüz tutmuyor/);
    assert.equal(run('katalog.mjs', 'kok-dogrula', 'root.json').status, 1);
    assert.match(ok('katalog.mjs', 'kok-imzala', 'root.json', 'k2.key.pem'), /Eşik tuttu/);
    ok('katalog.mjs', 'katalog-olustur', '--cikti', 'catalog.json');
    ok('katalog.mjs', 'yayimci-ekle', 'catalog.json', '--id', 'tr.ornek', '--ad', 'Örnek', '--onek', 'tr.ornek', '--anahtar', pub.yay);
    ok('katalog.mjs', 'taslak-ekle', 'catalog.json', 'taslak.json', '--yayimci', 'tr.ornek', '--kaynak', 'https://kod.ornek.invalid/sayac', '--etiket', 'ornek,sayac');
    ok('katalog.mjs', 'katalog-yenile', 'catalog.json');
    ok('katalog.mjs', 'katalog-imzala', 'catalog.json', 'kat.key.pem');
    ok('katalog.mjs', 'timestamp', 'catalog.json', 'zam.key.pem', '--cikti', 'timestamp.json');
    assert.match(ok('katalog.mjs', 'dogrula', '--kok', 'root.json', '--timestamp', 'timestamp.json', '--katalog', 'catalog.json'), /Geçerli/);
    // döndürme: katalog anahtarı yenilenir, eski + yeni kök eşiğiyle imzalanır, zincirle doğrulanır
    const kat2 = pubOf(ok('katalog.mjs', 'anahtar', 'kat2'));
    ok('katalog.mjs', 'kok-dondur', 'root.json', '--cikti', 'root-2.json', '--katalog', kat2);
    ok('katalog.mjs', 'kok-imzala', 'root-2.json', 'k1.key.pem', 'k3.key.pem', '--onceki', 'root.json');
    assert.equal(run('katalog.mjs', 'kok-dogrula', 'root-2.json', '--onceki', 'root.json').status, 0);
    ok('katalog.mjs', 'katalog-yenile', 'catalog.json');
    ok('katalog.mjs', 'katalog-imzala', 'catalog.json', 'kat2.key.pem');
    ok('katalog.mjs', 'timestamp', 'catalog.json', 'zam.key.pem', '--cikti', 'timestamp.json', '--onceki', 'timestamp.json');
    assert.equal(KT.readJsonFile(path.join(base, 'timestamp.json')).version, 2);
    assert.match(ok('katalog.mjs', 'dogrula', '--kok', 'root.json', '--zincir', 'root-2.json', '--timestamp', 'timestamp.json', '--katalog', 'catalog.json'), /döndürülmüş/);
    const noChain = run('katalog.mjs', 'dogrula', '--kok', 'root.json', '--timestamp', 'timestamp.json', '--katalog', 'catalog.json');
    assert.equal(noChain.status, 1);
    assert.match(noChain.out, /E_THRESHOLD/);
    // kurcala: katalog dosyası elle değiştirilir → doğrulama reddeder
    const c = KT.readJsonFile(path.join(base, 'catalog.json'));
    c.plugins[0].versions[0].size += 1;
    KT.writeJsonFile(path.join(base, 'catalog.json'), c);
    assert.equal(run('katalog.mjs', 'dogrula', '--kok', 'root.json', '--zincir', 'root-2.json', '--timestamp', 'timestamp.json', '--katalog', 'catalog.json').status, 1);
    // bilinmeyen seçenek ve eksik bağımsız değişken
    assert.equal(run('katalog.mjs', 'kok-olustur', '--bilinmeyen', 'x').status, 2);
    assert.equal(run('katalog.mjs').status, 2);
    assert.equal(run('eklenti-paketle.mjs').status, 2);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
