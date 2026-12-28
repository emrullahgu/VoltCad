// Eklenti mağazası güven çapası: uygulamayla gelen (sabitlenmiş) kök üst verisi ve kök politikası — saf mantık (DOM ve ağ
// yok). Doğrulama: src/store/trust.js. Ayrıntı: docs/features/eklenti-magazasi.md "Güven zinciri".
//
// DURUM: Kök anahtar töreni henüz yapılmadı (plan §6 K-S6: donanım anahtarı, eşik ve yedek sahibi kararı bekliyor).
// Bu yüzden PINNED_ROOTS BOŞTUR ve mağaza, kullanıcı bir kök içe aktarmadıkça ("kurumsal katalog kökü", K-S8) katalog
// kabul etmez. Uydurma ya da deneme anahtarı buraya KONMAZ. Tören sonrası store-publisher-tools (tools/katalog.mjs) ile
// üretilen root.json (sürüm 1) aşağıdaki listeye eklenir; sonraki sürümler zincirle (TUF §5.3) gelir, uygulama
// güncellemesiyle daha yeni bir kök de sabitlenebilir (eskisi listede kalır, en yüksek sürüm çapadır).
import { validateRoot, verifyInitialRoot, rootDigest, DEFAULT_VERIFIERS } from './trust.js';
import { parseRfc3339 } from './catalog.js';
import { t } from '../i18n.js';

/**
 * Sabitlenmiş kökler: [{ name, root }] (root: imzalı "voltcad.store-root/1" nesnesi). Boş: tören yapılmadı (doğrulanmalı).
 */
export const PINNED_ROOTS = Object.freeze([]);

/**
 * Kök politikası. TUF 1.0.x süre ve eşik için sayı VERMEZ; aşağıdakiler proje önerisidir (plan §4 "Kök anahtar 2/3 eşik
 * ve donanım anahtarı"; K-S6 kesinleşince gözden geçirilir — doğrulanmalı). Politika ihlali UYARIDIR, kabul kararını
 * trust.js verir (imza eşiği, süre, geri sarma).
 *   minRootThreshold / minRootKeys: root rolü için önerilen en düşük eşik / anahtar sayısı (2/3)
 *   maxLifetimeDays: bugünden itibaren en fazla bu kadar gün ileri tarihli "expires" önerilir
 *   separateRoles: root anahtarının catalog / timestamp rollerinde de kullanılması önerilmez (çevrimiçi anahtar sızarsa
 *                  kök de düşmesin; TUF §6.1 "Key management" ilkesi)
 */
export const ROOT_POLICY = Object.freeze({
  minRootThreshold: 2,
  minRootKeys: 3,
  maxLifetimeDays: Object.freeze({ root: 400, catalog: 90, timestamp: 14 }),
  separateRoles: true,
});

const DAY_MS = 86400000;

/**
 * Kökün politika denetimi (yalnız uyarı). Dönüş: { ok (uyarı yoksa true), warnings: [{code, message}] }
 *   W_ROOT_THRESHOLD: root eşiği önerilenden düşük; W_ROOT_KEYS: root rolünde önerilenden az anahtar;
 *   W_ROLE_SHARED: root anahtarı çevrimiçi rollerde de kullanılıyor; W_LIFETIME: süre önerilenden uzun.
 */
export function checkRootPolicy(root, { now = Date.now(), policy = ROOT_POLICY } = {}) {
  const warnings = [];
  const v = validateRoot(root);
  if (!v.ok) return { ok: false, warnings: [{ code: 'E_ROOT', message: t('Kök üst verisi geçersiz') }] };
  const r = root.roles.root;
  if (r.threshold < policy.minRootThreshold) warnings.push({ code: 'W_ROOT_THRESHOLD', message: t('Kök eşiği {have}; en az {want} önerilir', { have: r.threshold, want: policy.minRootThreshold }) });
  if (r.keyids.length < policy.minRootKeys) warnings.push({ code: 'W_ROOT_KEYS', message: t('Kök rolünde {have} anahtar var; en az {want} önerilir', { have: r.keyids.length, want: policy.minRootKeys }) });
  if (policy.separateRoles) {
    const online = new Set([...root.roles.catalog.keyids, ...root.roles.timestamp.keyids]);
    if (r.keyids.some((k) => online.has(k))) warnings.push({ code: 'W_ROLE_SHARED', message: t('Kök anahtarı katalog ya da zaman damgası rolünde de kullanılıyor; ayrı anahtar önerilir') });
  }
  const exp = parseRfc3339(root.expires);
  if (exp !== null && exp - now > policy.maxLifetimeDays.root * DAY_MS) warnings.push({ code: 'W_LIFETIME', message: t('Kökün süresi {days} günden uzun', { days: policy.maxLifetimeDays.root }) });
  return { ok: warnings.length === 0, warnings };
}

/**
 * Timestamp ya da katalogun süresi önerilenden uzun mu (yalnız uyarı). kind: 'catalog' | 'timestamp'.
 * Dönüş: null | {code: 'W_LIFETIME', message}
 */
export function lifetimeWarning(kind, expires, { now = Date.now(), policy = ROOT_POLICY } = {}) {
  const max = policy.maxLifetimeDays[kind];
  const exp = parseRfc3339(expires);
  if (!max || exp === null || exp - now <= max * DAY_MS) return null;
  return { code: 'W_LIFETIME', message: kind === 'catalog' ? t('Kataloğun süresi {days} günden uzun', { days: max }) : t('Zaman damgası süresi {days} günden uzun', { days: max }) };
}

/** Sabitlenmiş köklerden en yüksek sürümlü olanı (yoksa null) */
export function pinnedRoot(pinned = PINNED_ROOTS) {
  let best = null;
  for (const p of pinned || []) if (p?.root && validateRoot(p.root).ok && (!best || p.root.version > best.version)) best = p.root;
  return best;
}

/**
 * Güven çapasının seçimi (istemci açılışında). Kaynaklar:
 *   pinned: uygulamayla gelen kök (pinnedRoot()); imported: kullanıcının açıkça içe aktardığı kök (kurumsal katalog, K-S8);
 *   stored: { root, anchorDigest } — daha önce zincirle güncellenip kalıcı saklanan kök ve zincirin başladığı çapanın
 *           özeti (rootDigest). Saklarken anchorDigest = selectTrustAnchor(...).anchorDigest yazılmalı.
 * Kurallar: içe aktarılan kök sabitlenmişin yerine geçer (kullanıcı başka bir katalogu seçmiştir). Saklanan kök yalnız
 * AYNI çapadan türediyse (anchorDigest eşleşir) ve sürümü çapanınkinden büyükse kullanılır; aksi hâlde çapaya dönülür
 * ve uyarılır (ör. uygulama güncellemesi daha yeni bir kök sabitledi ya da kullanıcı başka kök içe aktardı).
 * Bütün adaylar kendi root eşiğiyle imzalı olmalı. Süreye burada bakılmaz (ilk kökün süresi geçmiş olabilir, zincir onu
 * günceller); süre updateRootChain sonunda denetlenir (TUF §5.3.10).
 * Dönüş: { ok, root, source: 'stored' | 'imported' | 'pinned' | null, anchorDigest, errors, warnings }
 */
export async function selectTrustAnchor({ pinned = pinnedRoot(), imported = null, stored = null, verifiers = DEFAULT_VERIFIERS } = {}) {
  const warnings = [];
  const check = async (root, label, errors) => {
    const r = await verifyInitialRoot(root, { verifiers, checkExpiry: false });
    if (!r.ok) { errors.push(...r.errors.map((e) => ({ ...e, message: `${label}: ${e.message}` }))); return null; }
    return r.root;
  };
  const source = imported ? 'imported' : 'pinned';
  const candidate = imported || pinned;
  if (!candidate) return { ok: false, root: null, source: null, anchorDigest: null, warnings, errors: [{ code: 'E_NO_ROOT', path: '$', message: t('Mağaza kökü tanımlı değil: uygulamada sabitlenmiş kök yok, bir kök içe aktarın') }] };
  const errors = [];
  const anchor = await check(candidate, imported ? t('İçe aktarılan kök') : t('Sabitlenmiş kök'), errors);
  if (!anchor) return { ok: false, root: null, source: null, anchorDigest: null, errors, warnings };
  const anchorDigest = rootDigest(anchor);
  if (stored?.root) {
    const s = await check(stored.root, t('Saklanan kök'), []);
    if (!s) warnings.push({ code: 'W_STORED_INVALID', message: t('Saklanan kök geçersiz; güven çapası kullanıldı') });
    else if (stored.anchorDigest !== anchorDigest) warnings.push({ code: 'W_STORED_OTHER_ANCHOR', message: t('Saklanan kök başka bir güven çapasından türemiş; güven çapası kullanıldı') });
    else if (s.version > anchor.version) return { ok: true, root: s, source: 'stored', anchorDigest, errors: [], warnings };
    else if (s.version === anchor.version && rootDigest(s) !== anchorDigest) warnings.push({ code: 'W_STORED_FORK', message: t('Saklanan kök, aynı sürümdeki güven çapasından farklı; güven çapası kullanıldı') });
  }
  return { ok: true, root: anchor, source, anchorDigest, errors: [], warnings };
}
