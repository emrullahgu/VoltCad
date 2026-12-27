// Ü0 güvenlik Y-3 (docs/arastirma/2026-12-21-urunlesme-plani.md §6): .lsp / .scr dosyaları onaysız çalışmaz.
// Saf mantık (DOM yok, node:test ile sınanır: tests/lispguard.test.js). Arayüz: src/ext/pluginhost.js lispOpenGuard,
// çağıranlar: src/main.js openAny (Aç / sürükle-bırak / komut satırı / LISP sekmesi) ve app.save (betikten QSAVE / SAVE).
//
// AutoCAD eşdeğeri: SECURELOAD ve "Security - Unsigned Executable File" sorusu (Always Load / Load Once / Do Not Load).
//   SECURELOAD 0           → sormadan yükle / çalıştır
//   güvenilir konumda       → sormadan yükle (TRUSTEDPATHS; SECURELOAD 1 ve 2 — AutoCAD gibi; yalnız masaüstü disk yolu)
//   özeti güvenilir         → sormadan yükle (LISPTRUST listesi; dosya değişirse yeniden sorulur)
//   SECURELOAD 1           → sor
//   SECURELOAD 2           → güvenilmeyen dosya yüklenmez (AutoCAD: yalnız güvenilir konumlar)
// Yeni kütüphane kaydı otomatik yüklemeye EKLENMEZ (autoload:false); kullanıcı LISP sekmesinde işaretler.
import { isPathTrusted, parseTrustedPaths } from './plugin-host.js';

/**
 * Elle açılan yürütülebilir dosya kararı: 'load' | 'ask' | 'block'
 *   inTrustedPath: dosyanın klasörü TRUSTEDPATHS içinde (execInTrustedPath) — SECURELOAD 1 ve 2'de sormadan yüklenir.
 */
export function decideExecOpen({ secureload = 1, hash, trusted, inTrustedPath = false } = {}) {
  const set = trusted instanceof Set ? trusted : new Set(trusted || []);
  if (secureload === 0) return 'load';
  if (inTrustedPath === true) return 'load';
  if (hash && set.has(hash)) return 'load';
  return secureload === 2 ? 'block' : 'ask';
}

/**
 * Dosya (tam disk yolu) güvenilir konumda mı? Dosyanın KLASÖRÜ TRUSTEDPATHS girdilerine karşı denetlenir
 * (AutoCAD: "C:\Firma\LISP" o klasördeki dosyaları, "C:\Firma\LISP\..." alt klasörleri de kapsar).
 * trustedPaths: TRUSTEDPATHS metni ya da parseTrustedPaths çıktısı. Yol yoksa (tarayıcı, sürükle-bırak) güvenilir değil.
 */
export function execInTrustedPath(filePath, trustedPaths) {
  if (!filePath || typeof filePath !== 'string') return false;
  const s = filePath.trim().replace(/\\/g, '/');
  const i = s.lastIndexOf('/');
  if (i < 0 || i === s.length - 1) return false; // klasör adı yok ya da dosya adı yok
  let dir = s.slice(0, i);
  if (dir === '') dir = '/';
  else if (/^[a-zA-Z]:$/.test(dir)) dir += '/';
  else if (dir === '/') return false; // "//dosya" (eksik UNC)
  const entries = typeof trustedPaths === 'string' || trustedPaths == null ? parseTrustedPaths(trustedPaths) : trustedPaths;
  return isPathTrusted(dir, entries);
}

const SAVE_RE = /(^|[\s(])["']?[_.\-]*(QSAVE|SAVEASCL|SAVEALL|SAVEAS|SAVE|CLOUDSAVE|(?:BULUT|FARKLI|T[UÜ]M[UÜ]N[UÜ])?KAYDET)(?=["'\s)]|$)/im;
const LISP_RE = /(^|\s)\(/m;
/** Önizleme satır sınırı */
export const PREVIEW_LINES = 60;
/**
 * Betik (.scr) önizlemesi: {text, total, more, saves, lisp}
 *   saves: betik çizimi kaydetmeye çalışıyor (QSAVE / SAVE / SAVEAS)   lisp: betik LISP ifadesi içeriyor
 */
export function scriptPreview(src, max = PREVIEW_LINES) {
  const all = String(src ?? '').replace(/\r\n?/g, '\n').split('\n');
  while (all.length > 1 && all[all.length - 1].trim() === '') all.pop();
  const n = Math.max(1, max | 0);
  const shown = all.slice(0, n).map((l) => (l.length > 200 ? l.slice(0, 200) + '…' : l));
  const body = all.join('\n');
  return { text: shown.join('\n'), total: all.length, more: Math.max(0, all.length - shown.length), saves: SAVE_RE.test(body), lisp: LISP_RE.test(body) };
}
/** LISP kaynağı çizimi kaydedebilir mi (command "QSAVE") — soru metnindeki uyarı için */
export function lispSaves(code) { return SAVE_RE.test(String(code ?? '')); }

/**
 * LISP kütüphanesine kayıt (IndexedDB 'lisp-lib'): var olan kaydın autoload seçimi korunur, YENİ kayıt autoload:false.
 * Dönüş yeni dizi (girdi değişmez).
 */
export function libUpsert(lib, name, code, now = Date.now()) {
  const list = Array.isArray(lib) ? lib.slice() : [];
  const i = list.findIndex((x) => x && x.name === name);
  const rec = { name, code, autoload: i >= 0 ? list[i].autoload === true : false, time: now };
  if (i >= 0) list[i] = rec; else list.push(rec);
  return list;
}

/** Betikten kaydetme onayı: oturum boyunca "hep izin ver" seçimi (yalnız bellekte; yeniden açılışta yine sorulur) */
export function createSaveGate() {
  let session = false;
  return {
    get allowed() { return session; },
    allowSession() { session = true; },
    reset() { session = false; },
  };
}
