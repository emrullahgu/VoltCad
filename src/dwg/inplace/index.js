// DWG yerinde düzenleme PoC (Ü2.6) — giriş noktası ve özellik bayrağı.
// BU MODÜL NORMAL KAYDA (Ctrl+S, SAVEAS, DWGOUT) BAĞLI DEĞİLDİR. Yalnız sınama aracı (tools/dwg-inplace-poc.mjs) ve testler kullanır.
// Bayrak: tarayıcı/Electron'da localStorage 'voltcad.dwgInplace' = '1', Node'da VOLTCAD_DWG_INPLACE=1. Bayrak kapalıyken
// openInplace() hata verir; üretime alınırken (Ü2.6 üretim) kayıt akışı bu bayrağın arkasından bağlanacak.
// Rapor: docs/arastirma/2026-12-21-dwg-poc.md
import { dwgVersionOf, R2000_VERSIONS } from './r2000file.js';
import { InplaceR2000 } from './edit.js';
import { InplaceR2010, R2010_VERSIONS } from './r2010edit.js';
import { N_, interpolate } from '../../i18n.js';

export const INPLACE_FLAG_KEY = 'voltcad.dwgInplace';

/** Özellik bayrağı açık mı? (env: Node süreç ortamı; verilmezse localStorage / process.env denenir) */
export function inplaceEnabled(env) {
  if (env && typeof env === 'object') return String(env.VOLTCAD_DWG_INPLACE || '') === '1';
  try { if (typeof localStorage !== 'undefined' && localStorage.getItem(INPLACE_FLAG_KEY) === '1') return true; } catch { /* erişim yok */ }
  try { if (typeof process !== 'undefined' && process.env?.VOLTCAD_DWG_INPLACE === '1') return true; } catch { /* yok */ }
  return false;
}

/** Sürüme göre PoC yetenekleri (rapordaki tabloyla aynı) */
export const CAPABILITIES = {
  AC1012: { label: 'R13', container: 'r2000', edit: false, add: false, remove: false, note: N_('Kap okunur/yazılır; başlık alanları R2000 dalına göre, düzenleme sınanmadı') },
  AC1014: { label: 'R14', container: 'r2000', edit: false, add: false, remove: false, note: N_('Kap okunur/yazılır; başlık alanları R2000 dalına göre, düzenleme sınanmadı') },
  AC1015: { label: 'R2000', container: 'r2000', edit: true, add: true, remove: true, note: N_('Değiştir/ekle/sil; değişmeyen nesneler bayt bayt aynı') },
  AC1018: { label: 'R2004', container: 'r2004', edit: false, add: false, remove: false, note: N_('Kap okunur/yazılır; nesne düzenleyicisi (R2004 nesne başlığı) yazılmadı, örnek dosya yok') },
  AC1021: { label: 'R2007', container: null, edit: false, add: false, remove: false, note: N_('R2007 kabı (Reed-Solomon) desteklenmiyor') },
  AC1024: { label: 'R2010', container: 'r2004', edit: true, add: false, remove: false, note: N_('LINE değiştirme; ekleme/silme yok') },
  AC1027: { label: 'R2013', container: 'r2004', edit: true, add: false, remove: false, note: N_('LINE değiştirme; ekleme/silme yok') },
  AC1032: { label: 'R2018', container: 'r2004', edit: true, add: false, remove: false, note: N_('LINE değiştirme; ekleme/silme yok') },
};

/**
 * Yerinde düzenleme oturumu aç (bayrak açık olmalı). R13–R2000 → InplaceR2000; R2010+ → InplaceR2010.
 * @param {Uint8Array} bytes  özgün DWG
 * @param {{force?: boolean}} opt  force: bayrağı yok say (yalnız testler ve sınama aracı)
 */
export function openInplace(bytes, { force = false } = {}) {
  if (!force && !inplaceEnabled()) throw new Error(N_('DWG yerinde düzenleme deneysel bir özelliktir ve kapalıdır'));
  const v = dwgVersionOf(bytes);
  if (v === 'AC1015') return new InplaceR2000(bytes);
  if (R2010_VERSIONS.includes(v)) return new InplaceR2010(bytes);
  if (R2000_VERSIONS.includes(v) || v === 'AC1018') throw new Error(interpolate(N_('{version} için yerinde düzenleme bu PoC\'de yok (yalnız kap)'), { version: v }));
  throw new Error(interpolate(N_('Desteklenmeyen DWG sürümü: {version}'), { version: v }));
}

export { InplaceR2000, InplaceR2010 };
