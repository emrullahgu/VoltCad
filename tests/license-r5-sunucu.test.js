// Süre dolsa da kullanıcının kendi çizimleri erişilebilir kalır: aç, kaydet, dışa aktar, yazdır hiçbir kademe istemez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DEFAULT_FEATURE_COMMANDS } from '../src/license/features.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const walk = (d) => fs.readdirSync(new URL(`../${d}`, import.meta.url), { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? walk(`${d}/${f.name}`) : f.name.endsWith('.js') ? [`${d}/${f.name}`] : []));

test('aç / kaydet / dışa aktar / yazdır komutları hiçbir kademe istemez', () => {
  const gated = Object.values(DEFAULT_FEATURE_COMMANDS).flat();
  // hesap raporunun CSV / etiket dökümü çizim verisi değildir
  const allowed = new Set(['arclabelpdf', 'arccsv', 'harmflowcsv', 'loadflowcsv', 'motorstartcsv', 'pricelist', 'costexport', 'costpdf']); // costpdf: birim fiyatlı keşif raporu (fiyat kataloğu özelliği); çizim PDF'i değil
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

const lic = createRequire(import.meta.url)('../electron/ipc/license.cjs');

test('cihaz dosyası yazılamıyor ya da kilitliyse oturum boyunca tek kimlik; kilitli dosyanın üzerine yazılmaz', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-dev-id-'));
  try {
    fs.writeFileSync(path.join(dir, 'dosya'), '');
    const v = lic.createLicenseVault({ safeStorage: {}, dir: path.join(dir, 'dosya') }); // dizin olamaz: yazım başarısız
    assert.equal(v.deviceId().device, v.deviceId().device, 'her çağrı yeni cihaz (koltuk) saymaz');
    const kept = lic.createLicenseVault({ safeStorage: {}, dir }).deviceId().device;
    let locked = true;
    const busy = { ...fs, readFileSync: (...a) => { if (locked) throw Object.assign(new Error('kilitli'), { code: 'EBUSY' }); return fs.readFileSync(...a); } };
    const w = lic.createLicenseVault({ safeStorage: {}, dir, fs: busy });
    assert.equal(w.deviceId().device, w.deviceId().device);
    locked = false;
    assert.equal(w.deviceId().device, kept, 'kayıtlı kimlik korunur');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('okunmuş cihaz kimliği, dosya sonradan kilitlense de oturum boyunca değişmez', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-dev-id-'));
  try {
    const kept = lic.createLicenseVault({ safeStorage: {}, dir }).deviceId().device;
    let locked = false;
    const busy = { ...fs, readFileSync: (...a) => { if (locked) throw Object.assign(new Error('kilitli'), { code: 'EBUSY' }); return fs.readFileSync(...a); } };
    const v = lic.createLicenseVault({ safeStorage: {}, dir, fs: busy });
    assert.equal(v.deviceId().device, kept);
    locked = true;
    assert.equal(v.deviceId().device, kept);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('giriş sayfası açılmadan loopback kapısına gelen istek girişi bitiremez', async () => {
  const auth = lic.createLoopbackAuth({ openExternal: async () => {} });
  const f = await auth.start({ issuer: 'https://hesap.test' });
  assert.equal((await fetch(`${f.redirectUri}?error=access_denied`)).status, 400);
  auth.cancel({ id: f.id });
  assert.equal((await auth.wait({ id: f.id })).error, 'cancelled');
});
