// Abonelik kademeleri ve özellik bayrakları — saf veri ve mantık (DOM, ağ ve i18n yok). İstemci (src/license/*) ve hesap
// sunucusu (server/src/entitlements.js) AYNI dosyayı kullanır: kademe tablosunun tek kaynağı budur.
// Ayrıntı: docs/features/hesap-yetki.md · Kaynak: docs/arastirma/2026-12-21-urunlesme-plani.md §2.2, §9 (karar 2, 12).
//
// İlke (plan §2.1–2.2, sahibin kararı): VoltCAD GPL-3 kalır. Bayraklar "dürüstlük düzeyi" bir arayüz korumasıdır: masaüstü
// istemci yamalanarak aşılabilir ve bu kabul edilir. Asıl zorlama sunucudadır (bulut, veri akışı, yapay zekâ kotası, güncelleme
// kanalı, ekip yönetimi). Deneme bitince de GPL istemci çalışmaya devam eder; yalnız sunucu hizmetleri ve Pro rozetli
// özellikler kapanır.

/** Özellik anahtarları. Arayüz etiketi istemcide t() ile çevrilir (src/ext/license.js FEATURE_LABELS). */
export const FEATURES = Object.freeze([
  'cad.edit',         // 2B çizim ve düzenleme (Standard)
  'file.save',        // DXF/DWG kayıt (Standard)
  'plot.publish',     // PDF / PUBLISH (Standard)
  'automation.lisp',  // LISP / SCR otomasyonu (Standard)
  'updates.signed',   // imzalı resmî yapı ve otomatik güncelleme kanalı (Standard, sunucuda)
  'support.email',    // e-posta desteği (Standard)
  'cloud.storage',    // bulut proje deposu (Standard sınırlı; kota limits.cloudGb, sunucuda)
  'elec.calc',        // elektrik hesap ve rapor modülleri (Pro, istemcide "Pro" rozetli)
  'elec.templates',   // TEDAŞ / standart şablon paketleri (Pro, sunucuda)
  'data.catalog',     // katalog ve fiyat veri akışı (Pro, sunucuda)
  'ai.quota',         // yapay zekâ kotası (Pro, sunucuda)
  'support.priority', // öncelikli destek (Pro)
  'team.cloud',       // ortak bulut alanı (Team, sunucuda)
  'team.admin',       // koltuk yönetimi (Team yöneticisi)
]);

const STANDARD = ['cad.edit', 'file.save', 'plot.publish', 'automation.lisp', 'updates.signed', 'support.email', 'cloud.storage'];
const PRO = [...STANDARD, 'elec.calc', 'elec.templates', 'data.catalog', 'ai.quota', 'support.priority'];

/**
 * Kademeler. rank: karşılaştırma (yüksek kazanır). devicesPerSeat: koltuk başına etkin cihaz sınırı. cloudGb: bulut kotası.
 * watermark: çıktıya eklenecek filigran ('edu' → "Eğitim sürümü"). minSeats: Team için en az koltuk.
 *   free      ücretsiz (hesapsız ya da aboneliksiz). Web görüntüleyicinin sınırı ayrı derlemede (Ü6.6) uygulanır.
 *   trial     deneme: Pro'nun tamamı, 30 gün + bir kez 14 gün, kart istenmez
 *   standard  LT dengi
 *   pro       Pro / Electrical
 *   team      koltuk başına Pro + ortak alan (yönetici rolüne team.admin eklenir)
 *   edu       Eğitim: Pro, 1 yıl, çıktıda filigran
 */
export const PLANS = Object.freeze({
  free: Object.freeze({ rank: 0, features: Object.freeze([]), devicesPerSeat: 0, cloudGb: 0, watermark: null, minSeats: 1 }),
  trial: Object.freeze({ rank: 2, features: Object.freeze(PRO.slice()), devicesPerSeat: 2, cloudGb: 5, watermark: null, minSeats: 1 }),
  standard: Object.freeze({ rank: 1, features: Object.freeze(STANDARD.slice()), devicesPerSeat: 2, cloudGb: 5, watermark: null, minSeats: 1 }),
  pro: Object.freeze({ rank: 3, features: Object.freeze(PRO.slice()), devicesPerSeat: 3, cloudGb: 50, watermark: null, minSeats: 1 }),
  team: Object.freeze({ rank: 4, features: Object.freeze([...PRO, 'team.cloud']), devicesPerSeat: 3, cloudGb: 100, watermark: null, minSeats: 3 }),
  edu: Object.freeze({ rank: 3, features: Object.freeze(PRO.slice()), devicesPerSeat: 2, cloudGb: 10, watermark: 'edu', minSeats: 1 }),
});
export const PLAN_IDS = Object.freeze(Object.keys(PLANS));

/** Süreler (plan §2.2, §9 karar 12; çevrimdışı tolerans plan §2.2 "7–30 gün" aralığından 14 gün) */
export const TRIAL_DAYS = 30;
export const TRIAL_EXTENSION_DAYS = 14;
export const OFFLINE_GRACE_DAYS = 14;
/** Yetki belirtecinin çevrimiçi ömrü (saat). Süre dolunca istemci yeniler; ağ yoksa OFFLINE_GRACE_DAYS boyunca geçerli sayılır. */
export const TOKEN_TTL_HOURS = 24;
/** Saat geri alınırsa (son görülen zamandan bu kadar önce) belirteç güvenilmez sayılır */
export const CLOCK_ROLLBACK_TOLERANCE_MS = 6 * 3600 * 1000;

export const isPlan = (p) => typeof p === 'string' && Object.prototype.hasOwnProperty.call(PLANS, p);
export const isFeature = (f) => typeof f === 'string' && FEATURES.includes(f);

/** Kademenin özellikleri. role: Team üyesinin rolü ('admin' → team.admin eklenir). */
export function featuresFor(plan, { role = null } = {}) {
  if (!isPlan(plan)) return [];
  const out = PLANS[plan].features.slice();
  if (plan === 'team' && (role === 'admin' || role === 'owner')) out.push('team.admin');
  return out;
}

/** Kademe sınırları (koltuk başına cihaz, bulut kotası, filigran) */
export function limitsFor(plan) {
  const p = isPlan(plan) ? PLANS[plan] : PLANS.free;
  return { devicesPerSeat: p.devicesPerSeat, cloudGb: p.cloudGb, watermark: p.watermark };
}

/** İki kademeden yüksek olanı (eşitse ilk) */
export function higherPlan(a, b) {
  const ra = isPlan(a) ? PLANS[a].rank : -1, rb = isPlan(b) ? PLANS[b].rank : -1;
  return rb > ra ? b : a;
}

/**
 * Etkin kademe (sunucu tarafı karar; istemci yalnız imzalı belirteçteki sonucu okur). Kaynaklar:
 *   subscription {plan, until}    satın alınan kişisel abonelik (standard | pro | edu)
 *   grant        {plan, until}    yöneticinin elle verdiği kişisel kademe; ayrı durur, satın alma onu silmez
 *   team         {plan:'team', until, role}  ekip üyeliği (ekip aboneliği etkinse)
 *   trial        {ends}           deneme
 * En yüksek kademe kazanır; eşitse filigransız olan, o da eşitse geç biten.
 * Dönüş: {plan, source: 'subscription'|'team'|'trial'|'none', until, role}
 */
export function effectivePlan({ subscription = null, grant = null, team = null, trial = null } = {}, now = Date.now()) {
  const cands = [];
  for (const s of [subscription, grant]) {
    if (s && isPlan(s.plan) && s.plan !== 'free' && s.plan !== 'trial' && s.plan !== 'team' && Number(s.until) > now) cands.push({ plan: s.plan, source: 'subscription', until: Number(s.until), role: null });
  }
  if (team && Number(team.until) > now) cands.push({ plan: 'team', source: 'team', until: Number(team.until), role: team.role || 'member' });
  if (trial && Number(trial.ends) > now) cands.push({ plan: 'trial', source: 'trial', until: Number(trial.ends), role: null });
  let best = { plan: 'free', source: 'none', until: null, role: null };
  const beats = (a, b) => PLANS[a.plan].rank - PLANS[b.plan].rank || !PLANS[a.plan].watermark - !PLANS[b.plan].watermark || a.until - b.until;
  for (const c of cands) if (beats(c, best) > 0) best = c;
  return best;
}

/**
 * Deneme durumu (sunucu ve istemci ortak hesabı). trial: {start, ends, extended} ya da null.
 * Dönüş: {state: 'none'|'active'|'ended', daysLeft, canStart, canExtend}
 *   Uzatma bir kez yapılır; deneme sürerken ya da bittikten sonraki EXTEND_WINDOW_DAYS gün içinde istenebilir.
 */
export const EXTEND_WINDOW_DAYS = 30;
export function trialStatus(trial, now = Date.now()) {
  const DAY = 86400000;
  if (!trial || !Number.isFinite(Number(trial.ends))) return { state: 'none', daysLeft: 0, canStart: true, canExtend: false };
  const ends = Number(trial.ends);
  const left = ends - now;
  const state = left > 0 ? 'active' : 'ended';
  const canExtend = !trial.extended && now < ends + EXTEND_WINDOW_DAYS * DAY;
  return { state, daysLeft: left > 0 ? Math.ceil(left / DAY) : 0, canStart: false, canExtend };
}
