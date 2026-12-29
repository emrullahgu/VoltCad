// DWG yerinde kayıt (Ü2.6) — giriş noktası, kapatma anahtarı ve sürüm yetenek tablosu.
// Üretim kayıt yolu: src/dwg/inplace/save.js (saveInplace: yaz + kap denetimi + LibreDWG doğrulaması), plan: plan.js,
// arayüz: src/ext/dwginplace.js (DWGSAVEBACK, Ctrl+S işleyicisi, sistem değişkeni DWGINPLACE).
// Kapatma anahtarı (PoC bayrağının yerine): tarayıcı/Electron'da localStorage 'voltcad.dwgInplace' = '0', Node'da
// VOLTCAD_DWG_INPLACE=0 → openInplace() reddeder. Varsayılan AÇIK.
// Raporlar: docs/arastirma/2026-12-21-dwg-poc.md, docs/features/dwg-yerinde.md
import { dwgVersionOf, R2000_VERSIONS } from './r2000file.js';
import { InplaceR2000 } from './edit.js';
import { InplaceR2010, R2010_VERSIONS } from './r2010edit.js';
import { N_, interpolate } from '../../i18n.js';

export const INPLACE_FLAG_KEY = 'voltcad.dwgInplace';

/** Yerinde düzenleme açık mı? (env: Node süreç ortamı; verilmezse localStorage / process.env denenir). Yalnız '0' kapatır. */
export function inplaceEnabled(env) {
  if (env && typeof env === 'object') return String(env.VOLTCAD_DWG_INPLACE ?? '') !== '0';
  try { if (typeof localStorage !== 'undefined' && localStorage.getItem(INPLACE_FLAG_KEY) === '0') return false; } catch { /* erişim yok */ }
  try { if (typeof process !== 'undefined' && process.env?.VOLTCAD_DWG_INPLACE === '0') return false; } catch { /* yok */ }
  return true;
}

/** Sürüme göre yetenekler (docs/features/dwg-yerinde.md tablosuyla aynı). tested: örnek dosyayla sınandı */
export const CAPABILITIES = {
  AC1012: { label: 'R13', container: 'r2000', edit: false, add: false, remove: false, tested: false, note: N_('Dosya yapısı okunur/yazılır; başlık alanları R2000 dalına göre, düzenleme sınanmadı') },
  AC1014: { label: 'R14', container: 'r2000', edit: false, add: false, remove: false, tested: false, note: N_('Dosya yapısı okunur/yazılır; başlık alanları R2000 dalına göre, düzenleme sınanmadı') },
  AC1015: { label: 'R2000', container: 'r2000', edit: true, add: true, remove: true, tested: true, note: N_('Değiştir/ekle/sil; değişmeyen nesneler bayt bayt aynı') },
  AC1018: { label: 'R2004', container: 'r2004', edit: false, add: false, remove: false, tested: false, note: N_('Dosya yapısı okunur/yazılır; yerinde nesne düzenleme (R2004) bu sürümde desteklenmez') },
  AC1021: { label: 'R2007', container: null, edit: false, add: false, remove: false, tested: false, note: N_('R2007 dosya yapısı (Reed-Solomon) desteklenmiyor') },
  AC1024: { label: 'R2010', container: 'r2004', edit: true, add: true, remove: true, tested: false, note: N_('LINE değiştir/ekle, basit nesne sil; örnek dosya yok (sınanmadı)') },
  AC1027: { label: 'R2013', container: 'r2004', edit: true, add: true, remove: true, tested: false, note: N_('LINE değiştir/ekle, basit nesne sil; örnek dosya yok (sınanmadı)') },
  AC1032: { label: 'R2018', container: 'r2004', edit: true, add: true, remove: true, tested: true, note: N_('LINE değiştir/ekle, basit nesne sil; değişmeyen nesneler bayt bayt aynı') },
};

/**
 * Yerinde düzenleme oturumu aç. R13–R2000 → InplaceR2000; R2010+ → InplaceR2010.
 * @param {Uint8Array} bytes  özgün DWG
 * @param {{force?: boolean}} opt  force: kapatma anahtarını yok say (testler ve sınama aracı)
 */
export function openInplace(bytes, { force = false } = {}) {
  if (!force && !inplaceEnabled()) throw new Error(N_('DWG yerinde düzenleme kapatılmış (DWGINPLACE = 0)'));
  const v = dwgVersionOf(bytes);
  if (v === 'AC1015') return new InplaceR2000(bytes);
  if (R2010_VERSIONS.includes(v)) return new InplaceR2010(bytes);
  if (R2000_VERSIONS.includes(v) || v === 'AC1018') throw new Error(interpolate(N_('{version} için yerinde düzenleme yok (yalnız dosya yapısı okunur)'), { version: v }));
  throw new Error(interpolate(N_('Desteklenmeyen DWG sürümü: {version}'), { version: v }));
}

export { InplaceR2000, InplaceR2010 };
export { saveInplace, buildInplace, inplaceSupport, INPLACE_VERSIONS, INPLACE_TESTED, VERSION_LABELS } from './save.js';
