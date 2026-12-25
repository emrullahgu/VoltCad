// Yerel çıkış denetim kaydı — saf mantık, DOM'suz (node --test ile sınanır). Ayrıntı: docs/features/privacy.md
//
// Her çıkış denemesi (gönderildi / reddedildi / iptal / engellendi / hata) bir satır olarak YEREL depoya yazılır.
// Kayıt İÇERİK SAKLAMAZ: yalnız zaman, hedef kimliği, köken (yol ve sorgu yok), yöntem, boyut, SHA-256 özet, sonuç.
// Saklama süresi ayarlanabilir (varsayılan 90 gün, K-P4); süresi dolan satırlar her eklemede ve okumada silinir.
// Kayıt tek çağrıyla tamamen silinebilir (KVKK md. 7: silme; md. 11: ilgili kişinin bilgi alma hakkı → görünüm).
//
// Depo: {get(): object|null, set(object)} (ör. localStorage JSON sarmalayıcı); verilmezse bellekte tutulur.
import { csvGuard } from '../csvout.js';
import { sayi } from '../karar.js';

export const DEFAULT_RETENTION_DAYS = 90;
export const MIN_RETENTION_DAYS = 1;
export const MAX_RETENTION_DAYS = 3650;
export const MAX_ENTRIES = 5000;
const DAY = 86400000;
export const RESULTS = Object.freeze(['sent', 'denied', 'cancelled', 'blocked', 'error']);

/** Saklama süresini [1, 3650] gün aralığına getir (geçersizse varsayılan) */
export function normRetention(days) {
  const n = Math.round(Number(days));
  if (!Number.isFinite(n)) return DEFAULT_RETENTION_DAYS;
  return Math.min(MAX_RETENTION_DAYS, Math.max(MIN_RETENTION_DAYS, n));
}

/** Kayıt satırını yalnız izinli alanlara indir (içerik / tam adres / başlık / gövde ASLA saklanmaz) */
export function normEntry(e, now = Date.now()) {
  const s = (v, n) => String(v ?? '').slice(0, n);
  let origin = s(e?.origin, 200);
  try { if (origin) { const u = new URL(origin); origin = `${u.protocol}//${u.host}`; } } catch { origin = ''; }
  const out = {
    at: Number.isFinite(+e?.at) ? +e.at : now,
    target: s(e?.target, 120),
    origin,
    method: s(e?.method, 10).toUpperCase(),
    size: Math.max(0, Math.round(+e?.size || 0)),
    sha256: /^[0-9a-f]{64}$/.test(String(e?.sha256 ?? '')) ? e.sha256 : '',
    result: RESULTS.includes(e?.result) ? e.result : 'error',
  };
  if (e?.status != null && Number.isFinite(+e.status)) out.status = +e.status;
  if (e?.reason) out.reason = s(e.reason, 200);
  return out;
}

export function createAuditLog({ storage = null, now = () => Date.now() } = {}) {
  let mem = { retentionDays: DEFAULT_RETENTION_DAYS, entries: [] };
  const read = () => {
    let v = mem;
    if (storage) { try { v = storage.get() || {}; } catch { v = {}; } }
    return { retentionDays: normRetention(v.retentionDays ?? DEFAULT_RETENTION_DAYS), entries: Array.isArray(v.entries) ? v.entries : [] };
  };
  const write = (v) => { if (!storage) { mem = v; return; } try { storage.set(v); } catch { /* depolama dolu / kapalı */ } };
  const listeners = new Set();
  const fire = () => { for (const fn of listeners) { try { fn(); } catch { /* yok say */ } } };
  const cut = (st) => {
    const lim = now() - st.retentionDays * DAY;
    let entries = st.entries.filter((e) => e && +e.at >= lim);
    if (entries.length > MAX_ENTRIES) entries = entries.slice(entries.length - MAX_ENTRIES);
    return { retentionDays: st.retentionDays, entries };
  };

  return {
    /** Satır ekle (süresi dolanlar budanır); eklenen satırı döndürür */
    append(entry) {
      const e = normEntry(entry, now());
      const st = cut(read());
      st.entries.push(e);
      write(cut(st));
      fire();
      return e;
    },
    /** Satırlar (eskiden yeniye); süresi dolanlar okumada da budanır */
    list() {
      const st0 = read(), st = cut(st0);
      if (st.entries.length !== st0.entries.length) write(st);
      return st.entries.map((e) => ({ ...e }));
    },
    /** Süresi dolanları sil; silinen satır sayısı */
    prune() { const st0 = read(), st = cut(st0); write(st); const n = st0.entries.length - st.entries.length; if (n) fire(); return n; },
    /** Bütün kaydı sil (saklama süresi ayarı korunur) */
    clear() { const st = read(); write({ retentionDays: st.retentionDays, entries: [] }); fire(); },
    retentionDays: () => read().retentionDays,
    /** Saklama süresini değiştir; kısaltılırsa eski satırlar hemen silinir. Boş / sayı olmayan değer süreyi değiştirmez (0 sayılıp kaydı silmez) */
    setRetentionDays(days) { const st = read(); if (sayi(days) == null) return st.retentionDays; st.retentionDays = normRetention(days); write(cut(st)); fire(); return st.retentionDays; },
    /** CSV dışa aktarma (kişinin kendi kaydı; içerik yok) */
    toCsv() {
      const rows = [['at', 'target', 'origin', 'method', 'size', 'sha256', 'result', 'status']];
      for (const e of this.list()) rows.push([new Date(e.at).toISOString(), e.target, e.origin, e.method, e.size, e.sha256, e.result, e.status ?? '']);
      return rows.map((r) => r.map((c) => { const s = csvGuard(String(c)); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\n') + '\n';
    },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
