// Linux / macOS dosya düzeni: harf büyüklüğüne duyarlı adlar, Windows'ta kaydedilmiş tam yollar, ":" içeren klasörler, kalabalık yazı
// tipi klasörleri. Dosya sistemi taklit edilir; Windows'ta da aynı sonuçla çalışır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import nodeFs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { imageCandidates } from '../src/raster/paths.js';
import { candidatePaths } from '../src/xref.js';
import { tmpDir } from './_env.js';

const require = createRequire(import.meta.url);
const { createImageStore } = require('../electron/ipc/images.cjs');
const { createXrefStore } = require('../electron/ipc/xrefs.cjs');
const { createFontStore } = require('../electron/ipc/fonts.cjs');

const PNG = Buffer.from('\x89PNG\r\n\x1a\n0000000000', 'latin1'), DWG = Buffer.from('AC1032' + '\0'.repeat(64), 'latin1');
const yok = () => Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
/** files: tam yol → Buffer | {link}; adlar harfi harfine eşleşir */
function posixFs(files) {
  const F = new Map(Object.entries(files)), dirs = new Set(['/']);
  for (const f of F.keys()) for (let d = path.posix.dirname(f); d !== '/'; d = path.posix.dirname(d)) dirs.add(d);
  return { readFileSync() { throw yok(); }, promises: {
    async lstat(p) { if (!F.has(p) && !dirs.has(p)) throw yok(); return { isSymbolicLink: () => !!F.get(p)?.link }; },
    async readlink(p) { return F.get(p).link; },
    async readdir(d) { if (!dirs.has(d)) throw yok(); return [...new Set([...F.keys(), ...dirs].filter((f) => f !== '/' && path.posix.dirname(f) === d).map((f) => path.posix.basename(f)))]; },
    async open(p) { const b = F.get(p); if (!b) throw yok(); return { stat: async () => ({ isFile: () => true, size: b.length }), close: async () => {}, read: async (buf, off, n, pos) => ({ bytesRead: b.copy(buf, off, pos, pos + n) }) }; },
  } };
}
const O = (files, platform = 'linux') => ({ fs: posixFs(files), path: path.posix, platform, userData: '/ud' });

test('Linux: çizimde adı başka harf büyüklüğüyle yazılı resim ve dış referans bulunur; diskteki gerçek yol döner', async () => {
  const s = createImageStore(O({ '/is/Resimler/Logo.PNG': PNG, '/is/Şema.png': PNG }));
  const r = await s.read({ paths: ['/is/resimler/logo.png'] });
  assert.equal(r.path, '/is/Resimler/Logo.PNG'); assert.equal(r.bytes.length, PNG.length);
  assert.equal((await s.read({ paths: ['/is/Resimler/Logo.PNG'] })).path, '/is/Resimler/Logo.PNG'); // tam ad: olduğu gibi
  assert.equal((await s.read({ paths: ['/is/Şema.png'.normalize('NFD')] })).path, '/is/Şema.png'); // macOS'tan gelen ad
  const x = createXrefStore(O({ '/is/KAT1.DWG': DWG }));
  assert.equal((await x.read({ paths: ['/is/kat1.dwg'] })).path, '/is/KAT1.DWG');
});
test('Linux: tam ad her zaman önce gelir; yalnız harf büyüklüğü farklı birden çok dosya belirsizdir, biri seçilmez', async () => {
  const s = createImageStore(O({ '/is/a.png': PNG, '/is/A.png': Buffer.concat([PNG, PNG]), '/is/b.PNG': PNG, '/is/B.png': PNG }));
  assert.equal((await s.read({ paths: ['/is/a.png'] })).bytes.length, PNG.length);
  assert.equal(await s.read({ paths: ['/is/b.png'] }), null);
});
test('Linux: harf düzeltmesi güvenlik kurallarını aşmaz (dolanan bağ, resim olmayan içerik)', async () => {
  const s = createImageStore(O({ '/is/Bag.png': { link: 'Bag.png' }, '/is/Kisayol.png': { link: 'Gizli.png' }, '/is/Gizli.png': Buffer.from('parola parola parola') }));
  assert.equal((await s.read({ paths: ['/is/bag.png'] })).why, 'blocked');
  for (const p of ['/is/gizli.png', '/is/kisayol.png']) assert.equal((await s.read({ paths: [p] })).why, 'bad', p);
});
test("Linux: Windows'ta kaydedilmiş tam yol \"engellendi\" sayılmaz; yanındaki dosya bulunur, yoksa \"bulunamadı\"", async () => {
  const c = imageCandidates('C:\\Proje\\Resim\\Logo.png', { host: '/is/pano.dwg' });
  assert.deepEqual(c, { paths: ['/is/Logo.png', 'C:\\Proje\\Resim\\Logo.png'], blocked: null });
  assert.equal((await createImageStore(O({ '/is/logo.png': PNG })).read({ paths: c.paths })).path, '/is/logo.png');
  assert.equal(await createImageStore(O({ '/is/x.png': PNG })).read({ paths: c.paths }), null);
  // ağ yolu yine engellenir; göreli Windows yolu klasör ayracına çevrilir
  assert.equal((await createImageStore(O({ '/is/x.png': PNG })).read({ paths: ['//sunucu/pay/a.png'] })).why, 'blocked');
  assert.equal(candidatePaths('..\\Kat\\a.dwg', '/is/pano/ana.dwg')[0], '/is/Kat/a.dwg');
});
test('Windows kuralı değişmedi: harf araması yapılmaz, sürücüsüz yol engellenir', async () => {
  const o = { ...O({ '/is/Logo.PNG': PNG }, 'win32') };
  assert.equal((await createImageStore(o).read({ paths: ['/is/logo.png'] })).why, 'blocked');
});
test('Linux: adında ":" ya da "?" bulunan klasördeki çizimin resimleri aranır', () => {
  assert.deepEqual(imageCandidates('logo.png', { host: '/home/ayse/Rev 12:30?/pano.dwg' }).paths, ['/home/ayse/Rev 12:30?/logo.png']);
  assert.deepEqual(imageCandidates('logo.png', { host: '/home/ayse/aux/pano.dwg' }).paths, ['/home/ayse/aux/logo.png']);
  for (const p of ['//sunucu/pay/a.png', '\\\\?\\C:\\a.png', '/??/C:/a.png', 'http://x/a.png']) assert.deepEqual(imageCandidates(p, { host: '/is/a.dwg' }).paths.filter((q) => !q.startsWith('/is/')), [], p);
});
test('yazı tipi listesi: sınır dolsa da geniş kapsamlı yazı tipi Linux listesinde kalır', () => {
  const dir = tmpDir('vc-yazi-'), A = path.join(dir, 'a'), Z = path.join(dir, 'z');
  for (const d of [A, Z]) nodeFs.mkdirSync(d);
  for (let i = 0; i < 405; i++) nodeFs.writeFileSync(path.join(A, `y${i}.ttf`), 'x'.repeat(16));
  nodeFs.writeFileSync(path.join(Z, 'NotoSans-Regular.ttf'), 'x'.repeat(16)); nodeFs.writeFileSync(path.join(Z, 'baska.ttf'), 'x'.repeat(16));
  const l = createFontStore({ fs: nodeFs, dirs: [A, Z], platform: 'linux' }).list();
  assert.equal(l.length, 401); assert.equal(l[0].file, 'NotoSans-Regular.ttf');
  assert.equal(createFontStore({ fs: nodeFs, dirs: [A, Z], platform: 'win32' }).list().length, 400);
});
