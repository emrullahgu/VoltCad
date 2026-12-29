// Resim dosyası yol kuralları (Ü2.4) — saf mantık. Belge: docs/features/resimler.md
// Çizim dosyası güvenilmez girdidir: içindeki yol hiçbir zaman ağa çıkmamalıdır. Windows'ta \\sunucu\paylaşım açmak kullanıcının
// oturum özetini (NTLM) o sunucuya yollar; http(s) da izleme sağlar. Bu yüzden UNC, URL ve aygıt yolları okunmaz ("engellendi").
// Tek istisna: çizimin kendisi aynı ağ paylaşımından açıldıysa ya da kullanıcı o klasörden elle dosya seçtiyse (ana süreç denetler).
import { normalizePath, isAbsPath, joinPath, dirName, baseName, samePath } from '../xref.js';

export const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'jpe', 'jfif', 'bmp', 'dib', 'gif', 'tif', 'tiff', 'webp'];
const EXT_RE = new RegExp(`\\.(${IMAGE_EXT.join('|')})$`, 'i');
export const isImageName = (p) => EXT_RE.test(String(p || '').trim());
const DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(\..*)?$/i;

/** 'url' | 'device' | 'unc' | 'bad' | 'abs' | 'rel' */
export function pathKind(p) {
  const s = String(p ?? '').trim();
  if (!s || s.length > 1024 || /[\0-\x1f]/.test(s)) return 'bad';
  if (/^[\\/]{2}[?.][\\/]/.test(s) || /^[\\/]\?\?[\\/]/.test(s)) return 'device';
  if (/^[a-z][a-z0-9+.-]+:/i.test(s)) return 'url'; // http:, https:, file:, smb: … (tek harfli sürücü değil)
  if (/^[\\/]{2}/.test(s)) return 'unc';
  if (/[:*?"<>|]/.test(s.replace(/^[a-z]:/i, ''))) return 'bad'; // NTFS ek akışı (a.png:x) ve joker karakterler
  if (s.split(/[\\/]/).some((q) => DEVICE.test(q))) return 'device';
  return isAbsPath(s) ? 'abs' : 'rel';
}
/** \\sunucu\paylaşım (küçük harf) ya da null */
export function uncRoot(p) { const m = /^[\\/]{2}([^\\/?.][^\\/]*)[\\/]+([^\\/]+)/.exec(String(p || '')); return m ? `\\\\${m[1]}\\${m[2]}`.toLowerCase() : null; }
/** Ağ yolu yalnız çizim aynı paylaşımdaysa okunabilir */
export const uncAllowed = (p, host) => { const r = uncRoot(p); return !!r && r === uncRoot(host); };

/**
 * Denenecek yollar, sırayla: çizimin yanında (göreli yol, sonra yalnız dosya adı) → kayıtlı tam yol → destek klasörleri.
 * @returns {{paths: string[], blocked: string|null}} blocked: kayıtlı yolun engellenme nedeni ('url' | 'unc' | 'device' | 'bad')
 */
export function imageCandidates(stored, { host = null, dirs = [], found = null } = {}) {
  const out = [], kind = pathKind(stored);
  let blocked = null;
  const add = (p) => {
    if (!p) return;
    // Linux / macOS klasör adında ":" ya da "?" bulunabilir ("/home/ayse/Rev 12:30/"); Windows'un ad kuralı orada geçmez
    const k = /^\/(?![\\/?])[^\0-\x1f]*$/.test(p) && p.length <= 1024 ? 'abs' : pathKind(p);
    if (k !== 'abs' && !(k === 'unc' && uncAllowed(p, host))) return;
    const q = normalizePath(p);
    if (out.length < 12 && !out.some((r) => samePath(r, q))) out.push(q);
  };
  const s = String(stored ?? '').trim();
  if (kind === 'url' || kind === 'device' || kind === 'bad') return { paths: [], blocked: kind };
  if (kind === 'unc' && !uncAllowed(s, host)) blocked = 'unc';
  const base = baseName(s), hd = host && isAbsPath(host) ? dirName(host) : null;
  if (hd && kind === 'rel') add(joinPath(hd, s));
  if (hd) add(joinPath(hd, base));
  if (kind !== 'rel') add(s);
  for (const d of dirs) if (d) { if (kind === 'rel') add(joinPath(d, s)); add(joinPath(d, base)); }
  add(found);
  return { paths: out, blocked };
}
