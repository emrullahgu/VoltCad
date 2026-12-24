// Süre dolsa da kullanıcının kendi çizimleri erişilebilir kalır: aç, kaydet, dışa aktar, yazdır hiçbir kademe istemez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DEFAULT_FEATURE_COMMANDS } from '../src/license/features.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const walk = (d) => fs.readdirSync(new URL(`../${d}`, import.meta.url), { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? walk(`${d}/${f.name}`) : f.name.endsWith('.js') ? [`${d}/${f.name}`] : []));

test('aç / kaydet / dışa aktar / yazdır komutları hiçbir kademe istemez', () => {
  const gated = Object.values(DEFAULT_FEATURE_COMMANDS).flat();
  // hesap raporunun CSV / etiket dökümü çizim verisi değildir
  const allowed = new Set(['arclabelpdf', 'arccsv', 'harmflowcsv', 'loadflowcsv', 'motorstartcsv', 'pricelist', 'costexport']);
  for (const n of gated) assert.ok(allowed.has(n) || !/open|save|export|plot|print|publish|pdf|dxf|dwg|import|recover|backup/i.test(n), n);
});

test('lisans denetimi yalnız komut kapısındadır: dosya, kayıt, dışa aktarma ve ana süreç kodu lisans durumuna bakmaz', () => {
  const users = walk('src').filter((f) => !f.startsWith('src/license/') && !f.startsWith('src/locales/') && /\b(?:requireFeature|hasFeature|licenseState|onLicenseChange)\b/.test(read(f)));
  assert.deepEqual(users.sort(), ['src/ext-api.js', 'src/ext/license.js'], 'yeni bir lisans denetimi eklendiyse çizim açma / kaydetme yolunu etkilemediğini burada gösterin');
  assert.ok(!/license/i.test(read('electron/ipc/savesafe.cjs').replace(/^\/\/.*$/gm, '')), 'dosya erişimi lisanstan bağımsız');
});

test('hesap penceresi abonelik sayfasını tarayıcıda açar', () => {
  assert.match(read('src/ext/license.js'), /serverPage\(h, '\/account\/subscription', t\('Aboneliği yönet'\)/);
});
