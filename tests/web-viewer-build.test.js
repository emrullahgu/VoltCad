// Ü6.6: ücretsiz web görüntüleyicinin GERÇEK derlemesi (vite build --config vite.config.viewer.js) geçici klasöre alınır
// ve çıktısı denetlenir. tests/web-viewer.test.js kaynak ve sahte paket düzeyindedir; eklenti sırası, glob dönüşümü,
// viewer.html → index.html ve import.meta.env değerleri ancak burada görülür. Tarayıcı gerekmez, ağ kullanılmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cspString } from '../src/viewer/csp.js';
import { codegenViolations } from '../src/viewer/noeval.js';
import { VIEWER_EXCLUDED_EXT } from '../src/viewer/manifest.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV = {
  VITE_VIEWER_DOMAIN: 'g.ornek.com.tr', VITE_VIEWER_PRO_URL: 'https://ornek.com.tr/pro', VITE_VIEWER_CONTACT: 'kvkk@ornek.com.tr',
  VITE_VIEWER_CONTROLLER: 'Deneme Yazılım Ltd. Şti., Ankara', VITE_VIEWER_SOURCE_URL: 'https://ornek.com.tr/kaynak/{version}/{commit}',
  VITE_VIEWER_COMMIT: 'abcdef123456',
};
function build(env, out) {
  const vite = path.join(path.dirname(fileURLToPath(import.meta.resolve('vite/package.json'))), 'bin/vite.js');
  return spawnSync(process.execPath, [vite, 'build', '--configLoader', 'native', '--config', 'vite.config.viewer.js', '--outDir', out, '--emptyOutDir', '--logLevel', 'warn'],
    { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 1 << 26 });
}

test('görüntüleyici gerçekten derlenir: giriş, CSP, dışlananlar, kod üretimi, lisans, sürüm ve kaynak bağlantısı', (tc) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-viewer-'));
  tc.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const r = build({ ...ENV, VITE_VIEWER_RELEASE: '1' }, dir);
  assert.equal(r.status, 0, (r.stdout + r.stderr).slice(-2000));
  const rd = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  assert.ok(!fs.existsSync(path.join(dir, 'viewer.html')));
  const html = rd('index.html');
  assert.ok(html.includes(`content="${cspString({ meta: true })}"`), 'CSP meta etiketi');
  assert.ok(html.includes('https://g.ornek.com.tr/') && !html.includes('%VIEWER_'));
  const entry = html.match(/<script type="module"[^>]*src="\.\/([^"]+)"/)[1];
  assert.ok(fs.existsSync(path.join(dir, entry)), 'giriş betiği');
  assert.ok(!/<script(?![^>]*\ssrc=)[^>]*>/.test(html), 'satır içi betik CSP ile çalışmaz');
  const rep = JSON.parse(rd('viewer-report.json'));
  assert.deepEqual(rep.excluded, [...VIEWER_EXCLUDED_EXT]);
  assert.ok(rep.modules > 300, `modül sayısı ${rep.modules}`);
  const js = fs.readdirSync(path.join(dir, 'assets')).filter((f) => /\.m?js$/.test(f)).map((f) => [f, rd('assets/' + f)]);
  for (const [f, code] of js) assert.deepEqual(codegenViolations(code), [], f);
  const all = js.map((x) => x[1]).join('\n');
  // görüntüleyici komutları pakette; dışlanan dwgout.js'in değişken adı hiçbir parçada yok
  for (const s of ['reviewpdf', 'reviewpublish', 'pdfimport2']) assert.ok(all.includes(s), s);
  assert.ok(fs.readFileSync(path.join(ROOT, 'src/ext/dwgout.js'), 'utf8').includes('DWGYAZICI') && !all.includes('DWGYAZICI'), 'dışlanan modül izi: DWGYAZICI');
  // kural paketleri pakette yok; onları çalıştıran evaluate da yok (boş paketle "bulgu yok" sonucu çıkmasın)
  for (const [f, code] of js) if (!f.startsWith('goruntuleyici.birlesik')) assert.ok(!code.includes('NET.LABEL') && !code.includes('{scope} hedefleri'), `kural denetimi pakette: ${f}`); // birlesik: dil katalogları
  // ayarlar import.meta.env üzerinden uygulamaya ulaşır
  const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const s of [ENV.VITE_VIEWER_CONTROLLER, ENV.VITE_VIEWER_COMMIT, 'https://ornek.com.tr/kaynak/']) assert.ok(all.includes(s), s);
  assert.match(rd('LICENSE.txt'), /GNU GENERAL PUBLIC LICENSE\s+Version 3/);
  assert.ok(rd('THIRD-PARTY.txt').includes(`https://ornek.com.tr/kaynak/${version}/${ENV.VITE_VIEWER_COMMIT}`));
  assert.ok(rd('sw.js').includes('index.html'));
  // ücretli ürünün (taslak) sözleşme metinleri: ne dosya, ne çevrimdışı önbellek listesi
  assert.ok(fs.existsSync(path.join(ROOT, 'public/legal/index.html')), 'denetim anlamlı: kaynakta var');
  const files = fs.readdirSync(dir, { recursive: true }).map((f) => String(f).replace(/\\/g, '/'));
  assert.deepEqual(files.filter((f) => /(^|\/)legal(\/|$)/.test(f)), []);
  for (const f of ['sw.js', 'pwa-plan.json']) assert.ok(!rd(f).includes('legal/'), f);
  for (const f of Object.values(JSON.parse(rd('pwa-plan.json')).groups).flatMap((g) => g.files)) assert.ok(files.includes(f), `önbellek planındaki dosya çıktıda yok: ${f}`);
  assert.ok(!/vcad"/.test(rd('manifest.webmanifest')));
  const plan = JSON.parse(rd('pwa-plan.json'));
  assert.deepEqual(files.filter((f) => /libredwg-write|wasm\/occt\/|help-index-|planegcs/.test(f)), []);
  assert.ok(plan.okGzip && plan.coreBytes < 6_000_000 && plan.core.length < 90, `${plan.coreBytes} bayt, ${plan.core.length} dosya`);
  for (const f of ['jbig2.wasm', 'openjpeg.wasm', 'qcms_bg.wasm']) assert.ok(plan.groups.pdf.files.includes('pdfwasm/' + f), f);
  assert.match(rd('pdfwasm/LICENSE.txt'), /LICENSE_JBIG2[\s\S]*LICENSE_OPENJPEG[\s\S]*LICENSE_QCMS/);
  // pdf.js eski tarayıcı derlemesinden (core-js tamamlayıcıları içinde); Asya karakter tabloları çıktıda, önbellek planında değil
  for (const f of plan.groups.pdf.files.filter((x) => /\/pdf[.-]/.test(x))) assert.match(rd(f), /zloirock|core-js/, f);
  assert.ok(files.includes('pdfcmaps/GBK-EUC-H.bcmap') && files.includes('pdfcmaps/LICENSE.txt') && !rd('pwa-plan.json').includes('bcmap'));
  // süzülmüş katalog: görüntüleyicinin kendi metni ve tam menü metni çevrili kalır
  const en = rd(plan.groups['locale:en'].files[0]);
  for (const s of ['Free viewer', 'Layer']) assert.ok(en.includes(s), s);
  assert.ok(plan.groups.dwg.files.some((f) => /libredwg-web.*wasm$/.test(f)));
  assert.ok(plan.groups.dwg.files.some((f) => /parser\.worker-.*\.js$/.test(f)));
  assert.ok(!files.some((f) => /radiosity\.worker/.test(f)), 'başvurulmayan ışınırlık işçisi'); tc.diagnostic(`çekirdek ${plan.coreBytes} bayt`);
  assert.ok(plan.coreBytes < 5_000_000, `ilk yükleme okuyucu olmadan 5 MB altında: ${plan.coreBytes}`);
  const main = js.find(([f]) => f.startsWith('main-'))[1];
  assert.ok(!main.includes('Uzak dosya açılamadı:'), 'görüntüleyicide ?file= ile ağdan çizim açma yok');
  assert.doesNotMatch(main, /postMessage\(\{id:0\}\)/, 'DWG işçisi önceden başlatılmaz');
  assert.ok(plan.groups.pdf.files.some((f) => /pdf\.worker/.test(f)));
  assert.ok(plan.groups['3b'].files.some((f) => /three\.module/.test(f)), '3B motoru ilk yüklemede inmez');
  assert.doesNotMatch(html, /assets\/(three\.(core|module)|view3d)-/, 'açılış sayfası 3B motorunu önceden istemez');
  assert.ok(plan.groups['locale:en'] && plan.groups['locale:ru']);
  for (const [id, group] of Object.entries(plan.groups)) {
    if (id.startsWith('locale:')) assert.equal(group.files.length, 1, id);
    for (const f of group.files) assert.ok(!plan.core.includes(f) && !html.includes(f), f);
  }
});
