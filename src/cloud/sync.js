// Bulut depo (Ü6.9) — eşitleme kararları ve çakışma (saf mantık, DOM yok).
// Bağ (link): açık çizimin hangi bulut projesinden geldiği → {server, projectId, folderId, baseRev, name}
// Kural: bulutta, çizimin temel aldığı sürümden (baseRev) daha yeni bir sürüm varsa ve yerelde kaydedilmemiş değişiklik
// de varsa ÇAKIŞMA'dır; hiçbir kopya ezilmez ("ikisini de sakla"): yerel çizim aynı klasöre "çakışan kopya" olarak
// yeni proje kaydedilir, bulut sürümü olduğu gibi kalır.
import { t } from '../i18n.js';

/**
 * Kaydetme planı.
 *   link: bağ ya da null · head: bulut projesinin son sürüm numarası (proje silinmişse / yoksa null)
 * → 'create' (yeni proje) | 'push' (hızlı ileri) | 'conflict' | 'gone' (bağlı proje artık yok → yeni proje önerilir)
 */
export function planSave(link, head) {
  if (!link?.projectId) return 'create';
  if (head == null) return 'gone';
  if (head === link.baseRev) return 'push';
  return head > link.baseRev ? 'conflict' : 'push';
}

/**
 * Eşitleme planı (EŞİTLE komutu).
 * → 'up-to-date' | 'push' (yalnız yerel değişiklik) | 'pull' (yalnız bulutta yeni sürüm) | 'conflict' | 'unlinked' | 'gone'
 */
export function planSync(link, head, dirty) {
  if (!link?.projectId) return 'unlinked';
  if (head == null) return 'gone';
  const remoteNewer = head > link.baseRev;
  if (remoteNewer && dirty) return 'conflict';
  if (remoteNewer) return 'pull';
  return dirty ? 'push' : 'up-to-date';
}

/** "Pano A (çakışan kopya 2026-12-22 14.05)" — dosya adında sorun çıkarmayan saat biçimi */
export function conflictCopyName(name, date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}.${p(date.getMinutes())}`;
  const base = String(name || t('Adsız')).replace(/\s*\((çakışan kopya|conflicted copy)[^)]*\)\s*$/i, '');
  return t('{name} (çakışan kopya {date})', { name: base, date: stamp });
}

/** Bağ kaydı doğrulama (.vcad docExt.cloud verisi elle değiştirilmiş olabilir). local: dosyada buluta gönderilmemiş değişiklik var */
export function normalizeLink(o) {
  if (!o || typeof o !== 'object') return null;
  const id = /^[A-Za-z0-9_-]{22}$/;
  if (!id.test(String(o.projectId)) || !id.test(String(o.folderId))) return null;
  const baseRev = Number(o.baseRev);
  if (!Number.isInteger(baseRev) || baseRev < 1) return null;
  let server = '';
  try { const u = new URL(String(o.server)); if (u.protocol !== 'https:' && u.protocol !== 'http:') return null; server = u.origin; } catch { return null; }
  return { server, projectId: String(o.projectId), folderId: String(o.folderId), baseRev, name: String(o.name ?? '').slice(0, 200), ...(o.local === true ? { local: true } : {}) };
}

/** Proje adı: dosya adından uzantısız ("pano_rev.dxf" → "pano") */
export function projectNameFromFile(fileName) {
  const n = String(fileName || '').replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').replace(/_rev$/i, '').trim();
  return n || t('Adsız proje');
}
