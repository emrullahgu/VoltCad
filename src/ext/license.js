// Hesap, abonelik ve Hakkında — arayüz (Ü6.1, Ü6.2, Ü6.5, Ü6.7). Mantık: src/license/*, ana süreç: electron/ipc/license.cjs,
// sunucu: server/. Ayrıntı: docs/features/hesap-yetki.md
//
// Komutlar:
//   HESAP (ACCOUNT, OTURUMAC)        hesap penceresi: giriş / çıkış, plan, deneme, cihazlar, iki adımlı doğrulama, KVKK
//   LISANS (LİSANS, LICENSE, ABONELIK) lisans durumu: plan, özellikler, çevrimdışı süre
//   HAKKINDA (ABOUT)                 sürüm, GPL-3 bildirimi, sürüm etiketli kaynak bağlantısı, üçüncü taraf listesi (NOTICE)
//   EKIP (EKİP, TEAM, KOLTUK)        Team: koltuklar, üyeler, davetler (yalnız ekip yöneticisi değiştirebilir)
//   HESAPGELISTIRICI (ACCOUNTDEV)    geliştirici: yalnız LOOPBACK hesap sunucusu ve deneme anahtarı tanımlama
// Sistem değişkeni LICAUTOREFRESH (0/1, varsayılan 0): açılışta süresi dolmuş belirteci yenile (her gönderimde çıkış kapısı
// önizlemesi gösterilir; bu yüzden varsayılan kapalı).
//
// Ağ: bütün istekler çıkış kapısından (egressSend, hedef 'voltcad-account'): rıza varsayılan KAPALI, her gönderimde önizleme.
// Çizim verisi ve PAROLA GÖNDERİLMEZ: yalnız OAuth kodu / belirteçler, cihaz özeti ve türü, MFA kurulumundaki tek kullanımlık
// kod, ticari ileti tercihi, yasal metin onay kaydı ve ekip bilgileri (ad, rol, davet e-postası). Parola isteyen işlemler (hesap silme, MFA kapatma)
// sistem tarayıcısındaki hesap sunucusu sayfasında yapılır.
// Pencere kuralı: ağ çağrısı yapan her düğme ÖNCE kendi penceresini kapatır (tek #dlg; önizleme açık pencereyi bekler), sonucu
// showDlg ile yeni pencerede gösterir.
// Kip 'off' (hesap sunucusu yapılandırılmamış topluluk derlemesi): hiçbir özellik kilitlenmez, rozet gösterilmez.
import { registerCommand, registerAction, registerInit, registerMenuItem, registerSysvar, getSysvar, getHost, registerEgressTarget, egressSend, getEgressGate, setLicenseApi, setCloudTokenProvider } from '../ext-api.js';
import { queuedDlg } from './privacy.js';
import { requireAcceptance } from './legal.js';
import { resolveCommand } from '../editor.js';
import { resolveForReview } from '../review/mode.js';
import { t, tn } from '../i18n.js';
import { platform } from '../platform.js';
import { resolveConfig } from '../license/keys.js';
import { createLicenseManager, memoryStorage } from '../license/manager.js';
import { createAccountApi, ApiError } from '../license/api.js';
import { syncEntitlement } from '../license/sync.js';
import { createServiceTokenSource } from '../license/servicetoken.js';
import { flowProof } from '../license/purchase.js';
import { createPkce, authorizeUrl, checkCallback, CLIENTS } from '../license/pkce.js';
import { createFeatureMap } from '../license/features.js';
import { APP_VERSION, sourceUrl, noticeUrl, THIRD_PARTY, LICENSE_ID, LICENSE_URL, SOURCE_REPO } from '../license/notice.js';
import { PLANS, FEATURES, TRIAL_DAYS, TRIAL_EXTENSION_DAYS, OFFLINE_GRACE_DAYS } from '../license/plans.js';
import { bytesToB64u } from '../license/token.js';

const HAS_DOM = typeof document !== 'undefined' && typeof window !== 'undefined';
const TARGET = 'voltcad-account';
const DEV_KEY = 'voltcad.license.dev';
const WEB_DEVICE_KEY = 'voltcad.license.device';
const WEB_PKCE_KEY = 'voltcad.license.pkce';
const H = () => getHost();
const desktop = () => (HAS_DOM && window.desktop && typeof window.desktop.call === 'function' ? window.desktop : null);
const toast = (m, err = false) => H()?.toast?.(m, err);
/** Ağ çağrısından sonra pencere aç: önceki pencerenin (önizleme) kapanma olayı bitmeden açılmaz */
const showDlg = (build) => queuedDlg(build);

// ---------------------------------------------------------------- etiketler
export const PLAN_LABELS = () => ({ free: t('Ücretsiz'), trial: t('Deneme'), standard: 'Standard', pro: 'Pro', team: 'Team', edu: t('Eğitim') });
export const FEATURE_LABELS = () => ({
  'cad.edit': t('2B çizim ve düzenleme'), 'file.save': t('DXF/DWG kayıt'), 'plot.publish': t('PDF / PUBLISH'),
  'automation.lisp': t('LISP / SCR otomasyonu'), 'updates.signed': t('İmzalı resmî sürüm ve otomatik güncelleme'),
  'support.email': t('E-posta desteği'), 'cloud.storage': t('Bulut proje deposu'),
  'elec.calc': t('Elektrik hesap ve rapor modülleri'), 'elec.templates': t('TEDAŞ / standart şablon paketleri'),
  'data.catalog': t('Katalog ve fiyat veri akışı'), 'ai.quota': t('Yapay zekâ kotası'), 'support.priority': t('Öncelikli destek'),
  'team.cloud': t('Ortak bulut alanı'), 'team.admin': t('Koltuk yönetimi'),
});
const STATUS_LABELS = () => ({
  none: t('Belirteç yok'), valid: t('Geçerli'), offline: t('Çevrimdışı (tolerans süresinde)'), expired: t('Süresi doldu'),
  revoked: t('İptal edildi'), device: t('Başka cihazın belirteci'), clock: t('Sistem saati geri alınmış görünüyor'), invalid: t('Geçersiz imza ya da biçim'),
});

// ---------------------------------------------------------------- yapılandırma ve durum
function readDev() { try { return JSON.parse(localStorage.getItem(DEV_KEY) || 'null'); } catch { return null; } }
const config = resolveConfig({ dev: HAS_DOM ? readDev() : null });
export const featureMap = createFeatureMap();

function desktopStorage(D) {
  return {
    persistent: true,
    async load() { const r = await D.call('license', 'load', null); return r?.data ? JSON.parse(r.data) : null; },
    async save(o) { try { await D.call('license', 'save', { data: JSON.stringify(o) }); this.persistent = true; } catch (err) { this.persistent = false; throw err; } },
    async clear() { await D.call('license', 'clear', null); },
  };
}
async function webDeviceHash() {
  let raw = null;
  try { raw = localStorage.getItem(WEB_DEVICE_KEY); } catch { /* kapalı */ }
  if (!raw || !/^[A-Za-z0-9_-]{43}$/.test(raw)) {
    const b = new Uint8Array(32); crypto.getRandomValues(b); raw = bytesToB64u(b);
    try { localStorage.setItem(WEB_DEVICE_KEY, raw); } catch { /* oturumluk */ }
  }
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('voltcad-device-v1:' + raw));
  return bytesToB64u(new Uint8Array(d));
}

const D0 = desktop();
export const manager = createLicenseManager({
  config,
  storage: D0 ? desktopStorage(D0) : memoryStorage(),
  deviceHash: D0 ? async () => (await D0.call('license', 'deviceId', null)).device : (HAS_DOM ? webDeviceHash : async () => null),
  audience: D0 ? CLIENTS.desktop : CLIENTS.web,
});

let api = null;
function getApi() {
  if (!config.issuer) return null;
  if (!api) {
    api = createAccountApi({
      issuer: config.issuer, client: D0 ? 'desktop' : 'web',
      send: (rq) => egressSend({ target: TARGET, ...rq }),
      onSession: (s) => { manager.setSession(s); },
    });
  }
  if (!api.signedIn() && manager.session) api.setSession(manager.session);
  return api;
}

// ---------------------------------------------------------------- bulut hizmeti belirteci
/** Bulut depoya giden belirteç (src/ext/cloud.js): yalnız depoya özel, 10 dakikalık hizmet belirteci */
const cloudTokens = createServiceTokenSource({ getApi, manager });
if (config.issuer) {
  setCloudTokenProvider(async ({ refresh = false } = {}) => {
    try { return await cloudTokens.get({ refresh }); } catch (err) {
      if (err?.code === 'CANCELLED' || err?.code === 'NO_CONSENT') throw err; // kullanıcı gönderimi onaylamadı
      throw Object.assign(new Error(errText(err)), { code: 'TOKEN_SERVICE' });
    }
  });
}

// ---------------------------------------------------------------- kip ve kapı
/**
 * Özellik kapısı (diğer modüller ve komut sarmalayıcı). Dönüş: Promise<bool> — true: devam.
 *   strict: yetki yoksa yükseltme penceresi, false. honor: bilgi + "Yine de devam et". off: hep true.
 */
export async function requireFeature(feature, { label = '' } = {}) {
  const d = manager.decide(feature);
  if (d.allowed) return true;
  return upgradeDialog(feature, d, label);
}
export function hasFeature(feature) { return manager.decide(feature).allowed; }

/** "Pro" rozeti (span). Özellik zaten açıksa ya da kip kapalıysa null. */
export function proBadge(feature) {
  if (!HAS_DOM || config.mode === 'off' || manager.decide(feature).allowed) return null;
  const s = document.createElement('span');
  s.className = 'vc-pro-badge';
  s.textContent = feature === 'team.cloud' || feature === 'team.admin' ? 'TEAM' : 'PRO';
  s.title = t('{feature}: {plan} aboneliğine dahildir', { feature: FEATURE_LABELS()[feature] || feature, plan: feature.startsWith('team.') ? 'Team' : 'Pro' });
  return s;
}

/** Araç çubuğu / menü düğmelerine CSS ile PRO rozeti (data-cmd eşleşmesi; DOM dolaşmaz) */
function paintBadges() {
  if (!HAS_DOM) return;
  let st = document.getElementById('vc-pro-style');
  if (!st) { st = document.createElement('style'); st.id = 'vc-pro-style'; document.head.appendChild(st); }
  if (config.mode === 'off') { st.textContent = ''; return; }
  const locked = featureMap.entries().filter(([, f]) => !manager.decide(f).allowed).map(([cmd]) => cmd).filter((c) => /^[A-Za-z0-9_:-]+$/.test(c));
  st.textContent = `.vc-pro-badge{display:inline-block;margin-left:4px;padding:0 4px;border-radius:3px;font-size:9px;font-weight:700;line-height:14px;background:#856000;color:#fff;vertical-align:middle}`
    + (locked.length ? `${locked.map((c) => `[data-cmd="${c}"]`).join(',')}{position:relative}${locked.map((c) => `[data-cmd="${c}"]::after`).join(',')}{content:"PRO";position:absolute;top:0;right:0;padding:0 2px;border-radius:2px;font-size:8px;font-weight:700;line-height:10px;background:#856000;color:#fff;pointer-events:none}` : '');
}

function reasonText(reason) {
  return ({
    not_signed_in: t('Bu özellik için VoltCAD hesabınızla giriş yapın.'),
    no_entitlement: t('Bu özellik mevcut aboneliğinize dahil değil.'),
    expired: t('Yetki belirtecinin çevrimdışı süresi ({days} gün) doldu; internete bağlanıp yenileyin.', { days: OFFLINE_GRACE_DAYS }),
    trial_ended: t('Deneme süreniz bitti.'),
    revoked: t('Bu cihazın yetkisi kaldırıldı ya da planınız değişti; HESAP penceresinden yenileyin.'),
    device: t('Yetki belirteci başka bir cihaza ait.'),
    clock: t('Sistem saati geri alınmış görünüyor; saati düzeltip yeniden deneyin.'),
    invalid: t('Yetki belirteci doğrulanamadı.'),
  })[reason] || t('Bu özellik mevcut aboneliğinize dahil değil.');
}

function upgradeDialog(feature, decision, label) {
  if (!H()?.openDlg) return Promise.resolve(decision.mode === 'honor');
  const st = manager.state();
  return H().openDlg((f, resolve, close) => {
    const { h } = H();
    const fl = FEATURE_LABELS()[feature] || feature;
    const plan = feature.startsWith('team.') ? 'Team' : 'Pro';
    const btns = [h('button', { class: 'btn', type: 'button', autofocus: true, onclick: () => { resolve(false); close(); } }, t('Kapat'))];
    if (!st.signedIn) btns.push(h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(false); close(); signIn(); } }, t('Giriş yap')));
    else if (st.trial == null || st.trial.state === 'none') btns.push(h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(false); close(); startTrial(); } }, t('{days} günlük denemeyi başlat', { days: TRIAL_DAYS })));
    else if (st.trial.canExtend) btns.push(h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(false); close(); extendTrial(); } }, t('Denemeyi {days} gün uzat', { days: TRIAL_EXTENSION_DAYS })));
    if (decision.mode === 'honor') btns.unshift(h('button', { class: 'btn', type: 'button', onclick: () => { resolve(true); close(); } }, t('Yine de devam et')));
    f.append(
      h('h2', {}, t('{plan} özelliği', { plan })),
      h('p', {}, label ? t('{label} — {feature}', { label, feature: fl }) : fl),
      h('p', { class: 'muted' }, reasonText(decision.reason)),
      h('p', { class: 'muted' }, t('VoltCAD özgür yazılımdır (GPL-3). Abonelik; imzalı resmî sürüm, güncelleme, destek ve sunucu hizmetlerinin karşılığıdır.')),
      h('div', { class: 'actions' }, ...btns));
  }).then((v) => v === true);
}

// ---------------------------------------------------------------- giriş akışı
function ensureTarget() {
  if (!config.issuer) return false;
  registerEgressTarget({
    id: TARGET, label: t('VoltCAD hesap sunucusu'), origins: [config.issuer], kind: 'account',
    purpose: t('Hesap girişi, abonelik ve cihaz etkinleştirme. Çizim verisi gönderilmez. Gönderilenler: giriş belirteçleri, cihaz özeti ve türü (ör. Windows), iki adımlı doğrulama kurulumundaki kod, ticari ileti tercihiniz, ekip bilgileri (ekip adı, rol, davet edilen e-posta) ve onayladığınız yasal metinlerin sürüm, özet ve zaman kaydı. Parolanız uygulamaya girilmez ve gönderilmez.'),
  });
  return true;
}

function errText(err) {
  if (err instanceof ApiError) {
    const map = {
      device_limit: t('Cihaz sınırına ulaşıldı ({max}). Hesap penceresinden bir cihazı kaldırın.', { max: err.extra?.devices_max ?? '?' }),
      email_unverified: t('Önce e-posta adresinizi doğrulayın (gelen kutunuza bakın).'),
      trial_used: t('Bu hesap denemeyi daha önce kullandı.'),
      trial_not_extendable: t('Deneme uzatılamıyor (yalnız bir kez uzatılabilir).'),
      not_signed_in: t('Giriş yapılmadı.'),
      rate_limited: t('Çok fazla istek; biraz sonra yeniden deneyin.'),
      no_seats: t('Boş koltuk yok.'),
      device_inactive: t('Bu cihaz etkin değil; HESAP penceresinden "Yenile" ile yeniden etkinleştirin.'),
      legal_required: t('Önce güncel hizmet koşullarını ve aydınlatma metnini onaylayın.'),
      legal_mismatch: t('Yasal metinlerin sürümü sunucudakiyle aynı değil; uygulamayı güncelleyin.'),
      invalid_name: t('Ekip adını yazın.'),
      invalid_email: t('Geçerli bir e-posta adresi yazın.'),
      already_in_team: t('Zaten bir ekiptesiniz; önce ekipten ayrılın.'),
      already_member: t('Bu kişi zaten ekipte.'),
      already_invited: t('Bu adrese zaten davet gönderilmiş.'),
    };
    if (map[err.error]) return map[err.error];
    // açıklamasız yanıtta ileti makine kodudur ("server_error", "http_502"): kullanıcıya cümle içinde gösterilir
    return err.message && err.message !== err.error ? err.message : t('Hesap sunucusu isteği tamamlayamadı ({code}); biraz sonra yeniden deneyin.', { code: err.error });
  }
  return String(err?.message || err);
}

/** Sunucudan yetki belirteci al (etkinleştir ya da yenile) ve doğrulayıp kaydet */
async function fetchEntitlement({ activate = false } = {}) {
  const A = getApi();
  if (!A) throw new Error(t('Giriş yapılmadı'));
  return syncEntitlement({ api: A, manager, activate, deviceName: deviceName(), clientKind: D0 ? 'desktop' : 'web' });
}
function deviceName() {
  const p = { win: 'Windows', mac: 'macOS', linux: 'Linux', ios: 'iOS', android: 'Android' }[platform()];
  return (D0 ? t('Masaüstü') : t('Tarayıcı')) + (p ? ` (${p})` : '');
}

/**
 * Hizmet koşulları ve KVKK aydınlatması: sunucuda güncel onay yoksa (metin değişti, parola sıfırlamayla doğrulanmış hesap) uygulamada
 * istenir ve kanıtı sunucuya gönderilir. Vazgeçilirse oturum sürer; deneme başlatırken yeniden sorulur. Dönüş: onaylandı mı
 */
async function ensureLegal(ids) {
  if (!ids?.length) return true;
  const r = await requireAcceptance('signup', { ids, live: config.source === 'build' && config.mode === 'strict' });
  if (!r.ok) return false;
  await getApi().acceptLegal(flowProof(r.proof, ids));
  return true;
}

async function afterLogin() {
  const A = getApi();
  let legal = [];
  try { const me = await A.me(); legal = me.legal_pending || []; await manager.setAccount({ email: me.email, name: me.name, team: me.team }); } catch { /* gösterim */ }
  try { await fetchEntitlement({ activate: true }); toast(t('Giriş yapıldı: {plan}', { plan: PLAN_LABELS()[manager.state().plan] })); } catch (err) { toast(errText(err), true); }
  try { await ensureLegal(legal); } catch (err) { toast(errText(err), true); }
}

let signingIn = false;
export async function signIn() {
  if (!config.issuer) { toast(t('Hesap sunucusu yapılandırılmamış (topluluk derlemesi).'), true); return false; }
  if (signingIn) { toast(t('Giriş zaten sürüyor: tarayıcıdaki sayfayı tamamlayın.')); return false; }
  signingIn = true;
  try { return await runSignIn(); } catch (err) { toast(errText(err), true); return false; } finally { signingIn = false; }
}
async function runSignIn() {
  ensureTarget();
  // rıza tarayıcı açılmadan sorulur: yetkilendirme kodunun kısa ömrü rıza metnini okurken tükenmesin
  if (!(await getEgressGate()?.requestConsent?.(TARGET))) { toast(t('Hesap sunucusuna gönderim izni verilmedi; giriş başlatılmadı.'), true); return false; }
  const A = getApi();
  const pkce = await createPkce();
  const D = desktop();
  if (!D) {
    // web: aynı sekmede yönlendirme; dönüşte registerInit tamamlar
    const redirectUri = location.origin + location.pathname;
    try { sessionStorage.setItem(WEB_PKCE_KEY, JSON.stringify({ ...pkce, redirectUri, at: Date.now() })); } catch { toast(t('Tarayıcı oturum deposu kapalı; giriş yapılamıyor.'), true); return false; }
    location.assign(authorizeUrl({ issuer: config.issuer, clientId: A.clientId, redirectUri, pkce }));
    return true;
  }
  const flow = await D.call('license', 'authStart', { issuer: config.issuer });
  let pending = true, closeWait = null;
  try {
    await D.call('license', 'authOpen', { id: flow.id, url: authorizeUrl({ issuer: config.issuer, clientId: A.clientId, redirectUri: flow.redirectUri, pkce }) });
    const waitP = D.call('license', 'authWait', { id: flow.id });
    if (H()?.openDlg) {
      showDlg((f, resolve, close) => {
        const { h } = H();
        closeWait = close;
        if (!pending) queueMicrotask(close); // giriş, pencere açılmadan bitti
        f.append(h('h2', {}, t('Tarayıcıda giriş')), h('p', {}, t('Sistem tarayıcınızda VoltCAD giriş sayfası açıldı. Girişi orada tamamlayın; bu pencere kendiliğinden kapanır.')),
          h('p', { class: 'muted' }, t('Parolanız VoltCAD uygulamasına girilmez ve uygulamaya gönderilmez (RFC 8252).')),
          h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: close }, t('Vazgeç'))));
      }).then(() => { closeWait = null; if (pending) return D.call('license', 'authCancel', { id: flow.id }); }).catch(() => {}); // Vazgeç ya da Esc
    }
    const res = await waitP;
    pending = false;
    closeWait?.();
    const c = checkCallback(res, { state: pkce.state, issuer: config.issuer });
    if (!c.ok) { if (c.error !== 'cancelled') toast(t('Giriş tamamlanamadı: {error}', { error: c.description || c.error }), true); return false; }
    await A.exchangeCode({ code: c.code, redirectUri: flow.redirectUri, verifier: pkce.verifier });
    await afterLogin();
    return true;
  } finally {
    if (pending) { pending = false; closeWait?.(); D.call('license', 'authCancel', { id: flow.id }).catch(() => {}); }
  }
}

async function completeWebLogin() {
  if (!HAS_DOM || desktop() || !config.issuer) return;
  const q = new URLSearchParams(location.search);
  if (!q.has('state') || !(q.has('code') || q.has('error'))) return;
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(WEB_PKCE_KEY) || 'null'); sessionStorage.removeItem(WEB_PKCE_KEY); } catch { saved = null; }
  if (!saved) return; // bu giriş akışına ait değil (başka modülün OAuth dönüşü olabilir): adrese dokunma
  // kodu adres çubuğundan ve geçmişten hemen sil
  try { const u = new URL(location.href); for (const k of ['code', 'state', 'iss', 'error', 'error_description']) u.searchParams.delete(k); history.replaceState(null, '', u.toString()); } catch { /* yok */ }
  if (Date.now() - saved.at > 15 * 60000) return;
  const c = checkCallback(Object.fromEntries(q), { state: saved.state, issuer: config.issuer });
  if (!c.ok) { toast(t('Giriş tamamlanamadı: {error}', { error: c.description || c.error }), true); return; }
  ensureTarget();
  try { await getApi().exchangeCode({ code: c.code, redirectUri: saved.redirectUri, verifier: saved.verifier }); await afterLogin(); } catch (err) { toast(errText(err), true); }
}

export async function signOut() {
  try { await getApi()?.signOut(); } catch { /* yerel çıkış */ }
  await manager.signOut();
  toast(t('Çıkış yapıldı'));
}
async function refreshNow({ auto = false } = {}) {
  try {
    try { await fetchEntitlement(); } catch (err) {
      // cihaz başka yerden kaldırılmış: yalnız kullanıcı "Yenile" dediyse yeniden etkinleştirilir (açılışta kendiliğinden değil)
      if (auto || !(err instanceof ApiError) || err.error !== 'device_inactive') throw err;
      await fetchEntitlement({ activate: true });
    }
    toast(t('Yetki belirteci yenilendi'));
  } catch (err) { toast(errText(err), true); }
}
async function startTrial() {
  try {
    try { await getApi().trialStart(); } catch (err) {
      if (!(err instanceof ApiError) || err.error !== 'legal_required') throw err;
      if (!(await ensureLegal(err.extra?.ids))) { toast(t('Deneme başlatılmadı: hizmet koşulları onaylanmadı.'), true); return; }
      await getApi().trialStart();
    }
    await fetchEntitlement({ activate: true }); toast(t('{days} günlük deneme başladı', { days: TRIAL_DAYS }));
  } catch (err) { toast(errText(err), true); }
}
async function extendTrial() {
  try { await getApi().trialExtend(); await fetchEntitlement({ activate: true }); toast(t('Deneme {days} gün uzatıldı', { days: TRIAL_EXTENSION_DAYS })); } catch (err) { toast(errText(err), true); }
}

// ---------------------------------------------------------------- pencereler
const fmtDate = (ms) => { try { return ms ? new Date(ms).toLocaleDateString() : '—'; } catch { return String(ms); } };
function kv(h, rows) {
  return h('table', { style: 'border-collapse:collapse;font-size:12px;width:100%;margin:6px 0' }, h('tbody', {}, ...rows.map(([k, v]) => h('tr', {},
    h('th', { style: 'text-align:left;padding:2px 8px 2px 0;vertical-align:top;white-space:nowrap' }, k), h('td', { style: 'padding:2px 0;word-break:break-word' }, v)))));
}
function planRows(st) {
  const rows = [
    [t('Plan'), PLAN_LABELS()[st.plan] || st.plan],
    [t('Belirteç'), STATUS_LABELS()[st.status] || st.status],
  ];
  if (st.planUntil) rows.push([t('Abonelik bitişi'), fmtDate(st.planUntil)]);
  if (st.trial) rows.push([t('Deneme'), st.trial.state === 'active' ? tn('{n} gün kaldı', '{n} gün kaldı', st.trial.daysLeft) : t('Bitti')]);
  if (st.offline) rows.push([t('Çevrimdışı'), tn('{n} gün daha çevrimdışı çalışabilir', '{n} gün daha çevrimdışı çalışabilir', st.offlineDaysLeft)]);
  if (st.seat) rows.push([t('Ekip'), `${st.account?.team?.name || st.seat.team} · ${st.seat.role}`]);
  if (st.watermark === 'edu') rows.push([t('Not'), t('Eğitim sürümü: çıktılara filigran eklenir')]);
  if (!st.persistent && desktop()) rows.push([t('Uyarı'), t('İşletim sistemi kasası yok: lisans bilgisi yalnız bu oturumda tutulur.')]);
  return rows;
}

export function accountDialog() {
  if (!H()?.openDlg) return;
  const st = manager.state();
  H().openDlg((f, resolve, close) => {
    const { h } = H();
    f.append(h('h2', {}, t('VoltCAD hesabı')));
    if (!config.issuer) {
      f.append(h('p', {}, t('Bu derlemede hesap sunucusu yapılandırılmamış (topluluk / kaynak koddan derleme). Bütün özellikler açıktır.')),
        h('p', { class: 'muted' }, t('Resmî imzalı sürüm, güncelleme, destek ve bulut hizmetleri abonelikle sunulur.')),
        h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: close }, t('Kapat'))));
      return;
    }
    const act = (label, fn, primary = false) => h('button', { class: primary ? 'btn primary' : 'btn', type: 'button', onclick: async () => { close(); await fn(); } }, label);
    if (!st.signedIn) {
      f.append(kv(h, [[t('Sunucu'), config.issuer], ...(st.status !== 'none' ? planRows(st) : [])]),
        h('p', { class: 'muted' }, t('Giriş sistem tarayıcınızda yapılır. Hesabınız yoksa giriş sayfasından oluşturabilirsiniz; deneme {days} gündür ve kart istenmez.', { days: TRIAL_DAYS })),
        h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: close }, t('Kapat')), act(t('Giriş yap'), signIn, true)));
      return;
    }
    const rows = [[t('Hesap'), st.account?.email || '—'], [t('Sunucu'), config.issuer], ...planRows(st)];
    const trialBtn = !st.trial || st.trial.state === 'none' ? act(t('{days} günlük denemeyi başlat', { days: TRIAL_DAYS }), startTrial)
      : st.trial.canExtend ? act(t('Denemeyi {days} gün uzat', { days: TRIAL_EXTENSION_DAYS }), extendTrial) : null;
    f.append(kv(h, rows),
      h('div', { class: 'actions', style: 'flex-wrap:wrap' },
        act(t('Yenile'), () => refreshNow()), ...(trialBtn ? [trialBtn] : []),
        act(t('Cihazlar'), devicesDialog), act(t('İki adımlı doğrulama'), mfaDialog), act(t('Verilerim (KVKK)'), privacyDialog),
        serverPage(h, '/account/subscription', t('Aboneliği yönet'), close), // iptal ve yenileme onayı: parola yalnız tarayıcıda
        ...(st.seat || st.account?.team ? [act(t('Ekip'), teamDialog)] : []),
        act(t('Çıkış yap'), signOut), h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: close }, t('Kapat'))));
  });
}

export function licenseDialog() {
  if (!H()?.openDlg) return;
  const st = manager.state();
  H().openDlg((f, resolve, close) => {
    const { h } = H();
    const labels = FEATURE_LABELS();
    const on = new Set(st.features);
    const modeText = { off: t('Kapalı: bütün özellikler açık (hesap sunucusu yok)'), honor: t('Bilgilendirme: Pro özelliklerinde uyarı'), strict: t('Resmî sürüm: Pro özellikleri abonelik ister') }[st.mode];
    f.append(h('h2', {}, t('Lisans durumu')),
      kv(h, [[t('Kip'), modeText], ...planRows(st), [t('Belirteç bitişi'), fmtDate(st.expiresAt)], [t('Çevrimdışı sınır'), fmtDate(st.graceUntil)]]),
      h('table', { style: 'border-collapse:collapse;font-size:12px;width:100%' }, h('tbody', {}, ...FEATURES.map((ft) => h('tr', {},
        h('td', { style: 'padding:1px 8px 1px 0' }, labels[ft] || ft),
        h('td', {}, st.mode === 'off' || on.has(ft) ? '✓' : (Object.entries(PLANS).filter(([id, p]) => id !== 'free' && id !== 'trial' && p.features.includes(ft)).map(([id]) => PLAN_LABELS()[id]).join(', ') || 'Team')))))),
      h('p', { class: 'muted' }, t('Özellik bayrakları arayüz düzeyindedir: VoltCAD GPL-3 lisanslıdır ve kaynak koddan derlenen sürümler bu denetimi içermeyebilir. Sunucu hizmetleri (bulut, veri akışı, güncelleme, yapay zekâ kotası) sunucuda denetlenir.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { close(); accountDialog(); } }, t('Hesap…')), h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: close }, t('Kapat'))));
  });
}

export function aboutDialog() {
  if (!H()?.openDlg) return;
  H().openDlg((f, resolve, close) => {
    const { h } = H();
    const a = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text || href);
    const st = manager.state();
    f.append(h('h2', {}, 'VoltCAD'),
      kv(h, [
        [t('Sürüm'), APP_VERSION],
        [t('Lisans'), a(LICENSE_URL, LICENSE_ID)],
        [t('Kaynak kodu'), a(sourceUrl(), sourceUrl())],
        ['NOTICE', a(noticeUrl(), noticeUrl())],
        [t('Plan'), config.issuer ? PLAN_LABELS()[st.plan] : t('Topluluk derlemesi')],
      ]),
      h('p', { class: 'muted' }, t('VoltCAD özgür yazılımdır: GNU Genel Kamu Lisansı sürüm 3 ya da (seçiminize göre) sonraki bir sürümün koşulları altında kopyalayabilir, değiştirebilir ve dağıtabilirsiniz. Program HİÇBİR GARANTİ olmaksızın dağıtılır.')),
      h('p', { class: 'muted' }, t('Abonelik; imzalı resmî sürüm, güncelleme, destek ve sunucu hizmetlerinin karşılığıdır. GPL-3\'ün size tanıdığı hakları kısıtlamaz. "VoltCAD" adı ve logosu marka sahibine aittir; değiştirilmiş sürümler resmî ürün gibi bu adı kullanamaz.')),
      h('h3', { style: 'margin:8px 0 4px;font-size:13px' }, t('Üçüncü taraf bileşenler (NOTICE)')),
      h('table', { style: 'border-collapse:collapse;font-size:11px;width:100%' }, h('tbody', {}, ...THIRD_PARTY.map((c) => h('tr', {},
        h('td', { style: 'padding:1px 8px 1px 0' }, a(c.url, c.name)), h('td', {}, c.license))))),
      h('p', { class: 'muted', style: 'font-size:11px' }, t('Tam liste ve lisans metinleri: kurulum klasöründeki NOTICE ve LICENSE dosyaları, ayrıca {repo}', { repo: SOURCE_REPO })),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: close }, t('Kapat'))));
  });
}

/**
 * Pencere düğmesi: pencereyi kapatır, ağ işini yapar, sonra (hata olsa da) again() ile pencereyi yeniden gösterir. Girdi
 * değerleri run çağrılmadan ÖNCE okunmalıdır.
 */
async function dlgCall(close, run, { ok = '', again = null } = {}) {
  close();
  let done = false;
  try { await run(); done = true; if (ok) toast(ok); } catch (err) { toast(errText(err), true); }
  again?.(done);
  return done;
}

async function devicesDialog() {
  try { showDevices(await getApi().devices()); } catch (err) { toast(errText(err), true); }
}
function showDevices(list) {
  const A = getApi();
  const mine = manager.state().device;
  const remove = async (d) => {
    await A.deactivateDevice(d.id);
    d.active = false;
    if (d.device && d.device === mine) await manager.revokeCurrent();
  };
  return showDlg((f, resolve, close) => {
    const { h } = H();
    f.append(h('h2', {}, t('Cihazlar')),
      h('p', { class: 'muted' }, t('Etkin cihaz: {used} / {max}. Cihaz kaldırılınca o cihazdaki yetki belirteci iptal edilir; cihaz iptali bir sonraki yenilemede, çevrimdışıysa en geç {days} gün içinde görür.', { used: list.devices.filter((d) => d.active).length, max: list.devices_max || t('(sınırsız)'), days: OFFLINE_GRACE_DAYS })),
      h('table', { style: 'border-collapse:collapse;font-size:12px;width:100%' }, h('tbody', {}, ...list.devices.map((d) => h('tr', {},
        h('td', { style: 'padding:2px 8px 2px 0' }, d.name || d.id, d.device && d.device === mine ? ` (${t('bu cihaz')})` : '', d.active ? '' : ` (${t('kaldırıldı')})`),
        h('td', {}, fmtDate(d.last_seen)),
        h('td', {}, d.active ? h('button', { class: 'btn small', type: 'button', onclick: () => dlgCall(close, () => remove(d), { ok: t('Cihaz kaldırıldı'), again: () => showDevices(list) }) }, t('Kaldır')) : ''))))),
      h('p', { class: 'muted', style: 'font-size:11px' }, t('Bu cihazın özeti: {device}', { device: mine ? mine.slice(0, 12) + '…' : '—' })),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: close }, t('Kapat'))));
  });
}

/** Hesap sunucusunun sayfası (sistem tarayıcısında açılır): parola isteyen işlemler uygulamada yapılmaz */
const serverPage = (h, path, label, close) => h('a', { class: 'btn', href: new URL(path, config.issuer).toString(), target: '_blank', rel: 'noopener noreferrer', onclick: () => setTimeout(close, 0) }, label);

async function mfaDialog() {
  let me;
  try { me = await getApi().me(); } catch (err) { toast(errText(err), true); return; }
  showDlg((f, resolve, close) => {
    const { h } = H();
    f.append(h('h2', {}, t('İki adımlı doğrulama (TOTP)')));
    if (me.mfa) {
      f.append(h('p', {}, t('İki adımlı doğrulama açık.')),
        h('p', { class: 'muted' }, tn('{n} kurtarma kodunuz kaldı.', '{n} kurtarma kodunuz kaldı.', me.recovery_codes_left ?? 0)),
        h('p', { class: 'muted' }, t('Kapatma ve yeni kurtarma kodları parolanızı ister; bu işlem tarayıcınızda hesap sunucusunun sayfasında yapılır. Doğrulama uygulamanızı kaybettiyseniz kurtarma kodu kullanabilirsiniz.')),
        h('div', { class: 'actions' }, serverPage(h, '/account/mfa', t('Tarayıcıda yönet'), close), h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: close }, t('Kapat'))));
      return;
    }
    f.append(h('p', { class: 'muted' }, t('Kimlik doğrulayıcı uygulamanızla (ör. Aegis, Google Authenticator) giriş güvenliğini artırın.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: close }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: async () => {
          let r = null;
          if (await dlgCall(close, async () => { r = await getApi().mfaEnroll(); })) showMfaSecret(r);
        } }, t('Başlat'))));
  });
}
/** 2. adım: anahtar ve ilk kod. Kod yanlışsa aynı anahtarla yeniden gösterilir. */
function showMfaSecret(r) {
  return showDlg((f, resolve, close) => {
    const { h } = H();
    const code = h('input', { inputmode: 'numeric', autocomplete: 'one-time-code', placeholder: t('6 haneli kod'), autofocus: true });
    f.append(h('h2', {}, t('İki adımlı doğrulama (TOTP)')),
      h('p', {}, t('Uygulamanıza bu anahtarı ekleyin:')), h('pre', { style: 'user-select:all;white-space:pre-wrap;word-break:break-all' }, r.secret),
      h('p', { class: 'muted', style: 'font-size:11px;word-break:break-all' }, r.otpauth_uri),
      h('p', {}, t('Sonra uygulamanın gösterdiği kodu girin:')), code,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: close }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: async () => {
          const v = code.value.replace(/\s/g, '');
          if (!/^\d{6}$/.test(v)) { toast(t('6 haneli kod gerekli'), true); return; }
          let c = null;
          if (await dlgCall(close, async () => { c = await getApi().mfaConfirm(v); })) showRecoveryCodes(c.recovery_codes);
          else showMfaSecret(r);
        } }, t('Onayla'))));
  });
}
function showRecoveryCodes(codes) {
  return showDlg((f, resolve, close) => {
    const { h } = H();
    f.append(h('h2', {}, t('Kurtarma kodları')),
      h('p', {}, t('Açıldı. Kurtarma kodlarını güvenli bir yere yazın; her biri bir kez kullanılır:')), h('pre', { style: 'user-select:all' }, codes.join('\n')),
      h('p', { class: 'muted' }, t('Kodlar yeniden gösterilmez.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: close }, t('Kodları kaydettim'))));
  });
}

function saveJson(name, obj) {
  const data = JSON.stringify(obj, null, 2);
  const D = desktop();
  if (D?.saveFile) { D.saveFile({ defaultName: name, data, filters: [{ name: 'JSON', extensions: ['json'] }] }).catch((err) => toast(err.message, true)); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

async function privacyDialog() {
  // ticari ileti tercihi için; gönderim onaylanmazsa pencere yine açılır (yalnız geri alma sunulur)
  let granted = true;
  try { granted = !!(await getApi().me()).marketing_consent; } catch { /* bilinmiyor */ }
  showPrivacy({ granted });
}
function showPrivacy(st) {
  const A = getApi();
  return showDlg((f, resolve, close) => {
    const { h } = H();
    f.append(h('h2', {}, t('Verilerim (KVKK)')),
      h('p', { class: 'muted' }, t('6698 sayılı Kanun md. 11 kapsamında hesabınızda işlenen kişisel verilerin dökümünü indirebilir ya da hesabınızı silebilirsiniz. Çizimleriniz hesap sunucusuna gönderilmez; buluta kaydettikleriniz bulut depoda şifreli durur.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => dlgCall(close, async () => saveJson(`voltcad-hesap-verilerim-${new Date().toISOString().slice(0, 10)}.json`, await A.exportData())) }, t('Dökümü indir'))),
      h('h3', { style: 'font-size:13px;margin:10px 0 4px' }, t('Kampanya ve duyuru e-postaları')),
      h('p', { class: 'muted' }, t('İsteğe bağlıdır (6563 sayılı Kanun); onayınızı istediğiniz an geri alabilirsiniz.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => dlgCall(close, async () => { st.granted = !!(await A.setMarketingConsent(!st.granted)).marketing_consent; }, { ok: t('Tercihiniz kaydedildi'), again: () => showPrivacy(st) }) },
        st.granted ? t('Onayımı geri al') : t('Onay ver'))),
      h('h3', { style: 'font-size:13px;margin:10px 0 4px' }, t('Hesabı sil')),
      h('p', { class: 'muted' }, t('Hesap, cihazlar, oturumlar ve bulut depodaki kişisel projeleriniz silinir. Süren aboneliğin yenilenmesi durdurulur; iade istiyorsanız silmeden önce aboneliği iptal edin. Güvenlik kayıtlarında kimliğiniz takma adla değiştirilir. Bu işlem geri alınamaz.')),
      h('p', { class: 'muted' }, t('Silme parolanızı ister; tarayıcınızda hesap sunucusunun sayfasında yapılır. Sildikten sonra burada çıkış yapın.')),
      h('div', { class: 'actions' }, serverPage(h, '/account/email', t('E-posta adresini değiştir'), close), serverPage(h, '/account/delete', t('Tarayıcıda hesabımı sil'), close), h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: close }, t('Kapat'))));
  });
}

async function teamDialog() {
  const A = getApi();
  const st = manager.state();
  const id = st.seat?.team || st.account?.team?.id;
  if (!A || !st.signedIn) { accountDialog(); return; }
  if (!id) { newTeamDialog(); return; }
  try { showTeam(await A.team(id)); } catch (err) { toast(errText(err), true); }
}
function newTeamDialog(value = '') {
  return showDlg((f, resolve, close) => {
    const { h } = H();
    const name = h('input', { placeholder: t('Ekip adı'), maxlength: 80, value });
    f.append(h('h2', {}, t('Team')), h('p', { class: 'muted' }, t('Ekip kurun; koltuklar (en az {n}) Team aboneliğiyle açılır. Davet edilen kişiler kendi hesaplarıyla katılır.', { n: PLANS.team.minSeats })), name,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: close }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: async () => {
          const v = name.value;
          let tm = null;
          const ok = await dlgCall(close, async () => { tm = await getApi().createTeam(v); await manager.setAccount({ ...(manager.state().account || {}), team: { id: tm.id, name: tm.name, role: 'owner' } }); });
          if (ok) showTeam(tm); else newTeamDialog(v);
        } }, t('Ekip kur'))));
  });
}
const roleText = (r) => ({ owner: t('Sahip'), admin: t('Yönetici'), member: t('Üye') })[r] || r;
/** Ekip penceresi. tm: sunucunun ekip görünümü; işlem yanıtları görünümü günceller (yeniden sormadan gösterilir) */
function showTeam(tm) {
  const A = getApi();
  const st = manager.state();
  const meRole = tm.members.find((m) => m.email && m.email === st.account?.email)?.role || st.seat?.role || 'member';
  const admin = meRole === 'owner' || meRole === 'admin';
  const isMe = (m) => !!m.email && m.email === st.account?.email;
  const canChange = (m) => m.role !== 'owner' && (meRole === 'owner' || (meRole === 'admin' && (m.role === 'member' || isMe(m))));
  return showDlg((f, resolve, close) => {
    const { h } = H();
    const act = (run, ok = '') => dlgCall(close, async () => { tm = (await run()) || tm; }, { ok, again: () => showTeam(tm) });
    const email = h('input', { type: 'email', placeholder: t('E-posta') });
    const roleSelect = (cur, onchange = null) => { const s = h('select', { onchange }, h('option', { value: 'member' }, roleText('member')), h('option', { value: 'admin' }, roleText('admin'))); s.value = cur; return s; };
    const role = roleSelect('member');
    // ayrılınca sunucu bu cihazın belirtecini iptal eder: yerelde de hemen düşer, yenileyince kişisel plan alınır
    const leave = (m) => dlgCall(close, async () => { await A.removeMember(tm.id, m.id); await manager.setAccount({ ...(manager.state().account || {}), team: null }); await manager.revokeCurrent(); }, { ok: t('Ekipten ayrıldınız; planınızı görmek için HESAP → Yenile kullanın') });
    const transfer = async (m) => {
      close();
      const ok = await confirmDlg(t('Sahipliği devret'), t('{email} ekibin sahibi olacak, siz yönetici olarak kalacaksınız. Geri almak için yeni sahibin sahipliği size devretmesi gerekir.', { email: m.email || m.id }), t('Devret'));
      if (!ok) { showTeam(tm); return; }
      await act(() => A.setRole(tm.id, m.id, 'owner'), t('Sahiplik devredildi'));
    };
    f.append(h('h2', {}, t('Team: {name}', { name: tm.name })),
      kv(h, [[t('Koltuk'), `${tm.seats_used} / ${tm.seats}`], [t('Durum'), tm.active ? t('Etkin (bitiş {date})', { date: fmtDate(tm.until) }) : t('Abonelik yok')], [t('Rolünüz'), roleText(meRole)]]),
      h('table', { style: 'border-collapse:collapse;font-size:12px;width:100%' }, h('tbody', {},
        ...tm.members.map((m) => h('tr', {}, h('td', { style: 'padding:2px 8px 2px 0' }, m.email || m.id),
          h('td', {}, canChange(m) ? roleSelect(m.role, (ev) => { const v = ev.target.value; act(() => A.setRole(tm.id, m.id, v), t('Rol değiştirildi')); }) : roleText(m.role)),
          h('td', {}, isMe(m) && m.role !== 'owner' ? h('button', { class: 'btn small', type: 'button', onclick: () => leave(m) }, t('Ayrıl')) : canChange(m) ? h('button', { class: 'btn small', type: 'button', onclick: () => act(() => A.removeMember(tm.id, m.id)) }, t('Çıkar')) : '',
            meRole === 'owner' && m.role !== 'owner' ? h('button', { class: 'btn small', type: 'button', onclick: () => transfer(m) }, t('Sahipliği devret')) : ''))),
        ...tm.invites.map((i) => h('tr', {}, h('td', { style: 'padding:2px 8px 2px 0' }, i.email), h('td', {}, t('Davet bekliyor')),
          h('td', {}, admin ? h('button', { class: 'btn small', type: 'button', onclick: () => act(async () => { await A.cancelInvite(tm.id, i.id); return { ...tm, seats_used: tm.seats_used - 1, invites: tm.invites.filter((x) => x.id !== i.id) }; }) }, t('İptal')) : ''))))),
      ...(admin ? [h('div', { class: 'row', style: 'margin-top:8px' }, email, role,
        h('button', { class: 'btn', type: 'button', onclick: () => {
          const v = { email: email.value, role: role.value };
          act(async () => { const inv = await A.invite(tm.id, v); return { ...tm, seats_used: tm.seats_used + 1, invites: [...tm.invites, inv] }; }, t('Davet gönderildi'));
        } }, t('Davet et')))] : []),
      h('p', { class: 'muted', style: 'font-size:11px' }, t('Davet edilen kişi e-postadaki bağlantıyla ya da EKIPKATIL komutuyla katılır. Toplu fatura ve koltuk sayısı ödeme sayfasından yönetilir.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: close }, t('Kapat'))));
  });
}
/** Onay penceresi (önceki pencerenin kapanma olayını bekleyerek) */
const confirmDlg = (title, text, ok) => showDlg((f, resolve, close) => {
  const { h } = H();
  f.append(h('h2', {}, title), h('p', {}, text), h('div', { class: 'actions' },
    h('button', { class: 'btn', type: 'button', autofocus: true, onclick: () => { resolve(false); close(); } }, t('Vazgeç')),
    h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, ok)));
}).then((v) => v === true);

function joinTeamDialog(value = '') {
  const A = getApi();
  if (!A || !manager.state().signedIn) { accountDialog(); return; }
  showDlg((f, resolve, close) => {
    const { h } = H();
    const tok = h('input', { placeholder: t('Davet kodu ya da bağlantısı'), value });
    f.append(h('h2', {}, t('Ekibe katıl')), tok,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: close }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: async () => {
          const raw = tok.value.trim();
          let v = raw;
          try { const u = new URL(v); v = u.searchParams.get('token') || v; } catch { /* düz kod */ }
          let tm = null;
          const joined = await dlgCall(close, async () => { tm = await A.acceptInvite(v); await manager.setAccount({ ...(manager.state().account || {}), team: { id: tm.id, name: tm.name } }); }, { again: (ok) => { if (!ok) joinTeamDialog(raw); } });
          if (!joined) return;
          toast(t('Ekibe katıldınız: {name}', { name: tm.name }));
          try { await fetchEntitlement({ activate: true }); } catch (err) { toast(errText(err), true); }
        } }, t('Katıl'))));
  });
}

function devConfigDialog() {
  if (!HAS_DOM || !H()?.openDlg) return;
  const cur = readDev() || {};
  H().openDlg((f, resolve, close) => {
    const { h } = H();
    const iss = h('input', { value: cur.issuer || 'http://127.0.0.1:8787', placeholder: 'http://127.0.0.1:8787' });
    const keys = h('textarea', { rows: 3, placeholder: '[{"kid":"dev-…","x":"…"}]' });
    keys.value = cur.keys ? JSON.stringify(cur.keys) : '';
    f.append(h('h2', {}, t('Geliştirici: hesap sunucusu')),
      h('p', { class: 'muted' }, t('Yalnız bu bilgisayardaki (127.0.0.1) bir geliştirme sunucusu tanımlanabilir. Resmî derlemede yapılandırma derleme sırasında gelir ve bu ayarın yerine geçer. Değişiklik yeniden başlatınca etkinleşir.')),
      h('label', {}, t('Sunucu'), iss), h('label', {}, t('Genel anahtarlar (JWKS ya da [{kid,x}])'), keys),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { try { localStorage.removeItem(DEV_KEY); } catch { /* yok */ } toast(t('Geliştirici ayarı silindi; yeniden başlatın')); close(); } }, t('Sil')),
        h('button', { class: 'btn', type: 'button', onclick: close }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => {
          let k = [];
          try { const j = JSON.parse(keys.value || '[]'); k = Array.isArray(j) ? j : Array.isArray(j?.keys) ? j.keys.map((x) => ({ kid: x.kid, x: x.x })) : []; } catch { toast(t('Anahtarlar JSON değil'), true); return; }
          const r = resolveConfig({ env: {}, dev: { issuer: iss.value.trim(), keys: k } });
          if (r.source !== 'dev') { toast(t('Yalnız 127.0.0.1 / localhost adresi kabul edilir'), true); return; }
          try { localStorage.setItem(DEV_KEY, JSON.stringify({ issuer: r.issuer, keys: k })); } catch { /* kapalı */ }
          toast(t('Kaydedildi; uygulamayı yeniden başlatın')); close();
        } }, t('Kaydet'))));
  });
}

// ---------------------------------------------------------------- kayıtlar
registerSysvar('LICAUTOREFRESH', { type: 'int', init: 0, values: [0, 1], scope: 'registry', desc: t('Açılışta süresi dolmuş yetki belirtecini yenile (1 açık; her gönderimde önizleme gösterilir)') });

registerCommand(['HESAP', 'ACCOUNT', 'OTURUMAC', 'OTURUMAÇ', 'SIGNIN'], 'account');
registerCommand(['LISANS', 'LİSANS', 'LICENSE', 'ABONELIK', 'ABONELİK', 'SUBSCRIPTION'], 'licensestatus');
registerCommand(['HAKKINDA', 'ABOUT'], 'about');
registerCommand(['EKIP', 'EKİP', 'TEAM', 'KOLTUK', 'SEATS'], 'teamadmin');
registerCommand(['EKIPKATIL', 'EKİPKATIL', 'TEAMJOIN'], 'teamjoin');
registerCommand(['HESAPGELISTIRICI', 'HESAPGELİŞTİRİCİ', 'ACCOUNTDEV'], 'accountdev');
registerAction('account', () => accountDialog());
registerAction('licensestatus', () => licenseDialog());
registerAction('about', () => aboutDialog());
registerAction('teamadmin', () => { if (!config.issuer) { accountDialog(); return; } teamDialog(); });
registerAction('teamjoin', () => joinTeamDialog());
registerAction('accountdev', () => devConfigDialog());
registerMenuItem({ label: t('Hesap ve abonelik…'), kbd: 'HESAP', run: () => accountDialog() });
registerMenuItem({ label: t('Hakkında…'), kbd: 'HAKKINDA', run: () => aboutDialog() });

registerInit((host) => {
  // komut kapısı: Pro komutu yetkisizse (strict) açılmaz, (honor) uyarıdan sonra açılır. İnceleme modu sarmalayıcısıyla
  // aynı düzen (src/ext/review.js): editor.run sarılır; çekirdek ve diğer modüller değişmez.
  const ed = host?.editor;
  if (ed && !ed.__licenseWrapped && typeof ed.run === 'function') {
    const prev = ed.run.bind(ed);
    ed.run = function licenseRun(cmdRaw) {
      if (config.mode !== 'off') {
        let name = null;
        try { name = resolveForReview(cmdRaw, { aliases: host.app?.aliases || {}, resolve: resolveCommand }); } catch { name = null; }
        const feature = name ? featureMap.featureOf(name) : null;
        if (feature && !manager.decide(feature).allowed) {
          requireFeature(feature, { label: String(cmdRaw ?? '').trim().toUpperCase() }).then((go) => { if (go) prev(cmdRaw); });
          return undefined;
        }
      }
      return prev(cmdRaw);
    };
    ed.__licenseWrapped = true;
  }
  manager.onChange(() => paintBadges());
  manager.init().then(async (st) => {
    paintBadges();
    if (!config.issuer) return;
    ensureTarget();
    await completeWebLogin();
    if (getSysvar('LICAUTOREFRESH', 0) === 1 && st.signedIn && (st.status === 'offline' || st.status === 'expired')) refreshNow({ auto: true });
    else if (st.status === 'offline' && st.offlineDaysLeft != null && st.offlineDaysLeft <= 3) toast(tn('Yetki belirteci {n} gün içinde çevrimdışı sınırına ulaşacak; HESAP penceresinden yenileyin.', 'Yetki belirteci {n} gün içinde çevrimdışı sınırına ulaşacak; HESAP penceresinden yenileyin.', st.offlineDaysLeft));
  }).catch((err) => console.warn('Lisans durumu yüklenemedi', err));
});

setLicenseApi({
  hasFeature, requireFeature, proBadge,
  state: () => manager.state(),
  onChange: (fn) => manager.onChange(fn),
  registerFeatureCommand: (f, names) => { const off = featureMap.register(f, names); paintBadges(); return () => { off(); paintBadges(); }; },
});
