// Kayıt güvenliği (Ü2.8) — saf mantık (DOM yok). Arayüz: src/ext/savesafe.js · ana süreç: electron/savesafe.cjs, electron/ipc/savesafe.cjs
// AutoCAD eşdeğerleri: SAVETIME (dakika, 0 kapalı, varsayılan 10), ISAVEBAK (1: .bak yedeği), SAVEFILEPATH / SAVEFILE (salt okunur),
// DRAWINGRECOVERY (Çizim Kurtarma Yöneticisi).
import { t, numLocale } from './i18n.js';

export const SAVETIME_DEFAULT = 10;
export const SAVETIME_MAX = 600;
const KEY_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** Belge oturumu anahtarı (.sv$ adının parçası; ana süreç ^[a-z0-9]{6,32}$ bekler) */
export function newSessionKey(rand = Math.random) {
  let s = '';
  for (let i = 0; i < 12; i++) s += KEY_CHARS[Math.floor(rand() * KEY_CHARS.length) % KEY_CHARS.length];
  return s;
}

/**
 * Otomatik kayıt zamanı geldi mi? AutoCAD gibi: sayaç ilk değişiklikte başlar, her otomatik kayıttan sonra yeniden başlar;
 * SAVETIME=0 kapalı. dirtySince: belgenin kirlendiği an (temizse null); lastWrite: son .sv$ yazımı (yoksa 0).
 */
export function autosaveDue({ dirty, dirtySince, lastWrite = 0, now = Date.now(), minutes = SAVETIME_DEFAULT }) {
  const m = Number(minutes);
  if (!dirty || !Number.isFinite(m) || m <= 0 || dirtySince == null) return false;
  const from = Math.max(dirtySince, lastWrite || 0);
  return now - from >= m * 60000;
}

/** Bayt → "12 KB" */
export function fmtSize(n) {
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1024) return t('{n} B', { n });
  if (n < 1024 * 1024) return t('{n} KB', { n: Math.round(n / 1024) });
  return t('{n} MB', { n: (n / 1048576).toLocaleString(numLocale(), { maximumFractionDigits: 1 }) });
}

/**
 * Kurtarma paneli satırları: yalnız başka (önceki, çökmüş) oturumların dosyaları, yeniden eskiye.
 * list: ana süreç 'savesafe.list' yanıtı [{file, name, path, time, size, own}]
 */
export function recoveryRows(list, { includeOwn = false } = {}) {
  if (!Array.isArray(list)) return [];
  return list.filter((r) => r && typeof r.file === 'string' && (includeOwn || !r.own))
    .map((r) => ({
      file: r.file, own: !!r.own,
      name: String(r.name || r.file), path: typeof r.path === 'string' && r.path ? r.path : '',
      time: Number.isFinite(r.time) ? r.time : 0, size: Number.isFinite(r.size) ? r.size : 0,
      when: Number.isFinite(r.time) ? new Date(r.time).toLocaleString(numLocale()) : '?',
    }))
    .sort((a, b) => b.time - a.time);
}

/** Kurtarma satırının "görüldü" anahtarı: dosya adı + zaman (aynı adlı yeni bir .sv$ yeniden gösterilir) */
export const seenKey = (r) => `${r.file}|${r.time}`;
/**
 * Açılışta yönetici kendiliğinden açılsın mı? AutoCAD gibi yalnız çökmeden sonraki ilk açılışta: listede daha önce
 * gösterilmemiş bir .sv$ varsa true. seen: önceki gösterimlerin anahtarları (dizi ya da Set).
 */
export function shouldAutoOpen(rows, seen) {
  const S = seen instanceof Set ? seen : new Set(Array.isArray(seen) ? seen : []);
  return Array.isArray(rows) && rows.some((r) => r && !S.has(seenKey(r)));
}
/** Gösterildikten sonra saklanacak anahtarlar: yalnız şu an listede olanlar (silinen .sv$'lar listeden düşer, sınırlı kalır) */
export function seenAfterShow(rows) { return (Array.isArray(rows) ? rows : []).slice(0, 200).map(seenKey); }
/** localStorage'daki JSON → anahtar dizisi (bozuksa boş) */
export function parseSeen(raw) {
  try { const a = JSON.parse(raw); return Array.isArray(a) ? a.filter((x) => typeof x === 'string').slice(0, 200) : []; } catch { return []; }
}

/** Kurtarılan çizimin açılış adı: "pano.dwg" → "pano_kurtarilan.vcad" (IndexedDB kurtarmasıyla aynı kural) */
export function recoveredName(name, ext = 'vcad') {
  const base = String(name || '').replace(/^.*[\\/]/, '').replace(/\.(dwg|dxf|vcad|sv\$)$/i, '') || 'kurtarilan';
  return `${base.replace(/(_kurtar[ıi]lan)+$/i, '')}_kurtarilan.${ext}`; // yeniden kurtarılan çizimde ek yinelenmez
}
