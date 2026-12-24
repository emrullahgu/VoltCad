// Eklenti korumalı alan sertleştirmesi — saf mantık (DOM yok). Ayrıntı: docs/features/plugin-sandbox-hardening.md
// Kullananlar: src/plugin-host.js (manifest v2 alanları, kanalın "her seferinde sor" kapısı), src/ext/pluginhost.js
// (nabız bekçisi, ağ günlüğü, ağ ilkesi). Testler: tests/plugin-sandbox.test.js
//
// İçerik:
//   HEARTBEAT, createWatchdog(o)      nabız: uygulama eklentiye rastgele bir sayı (nonce) yollar, Worker'daki önyükleyici
//                                     aynısını geri yollar. Yanıt süresinde gelmezse (sonsuz döngü, kilitlenme, kendini
//                                     kapatma) onDead çağrılır; arayüz eklentiyi uyarıyla durdurur.
//   parseManifestV2(m, c)             manifestVersion 2 alanları: izin gerekçeleri, ağ kökeni amaçları, KVKK md. 10
//                                     aydınlatma bilgisi (privacy). manifestVersion yoksa 1'dir ve eski davranış korunur.
//   ASKABLE, normAsk, askDecision     "her seferinde sor" kipi (izin başına; şimdilik yalnız modify-drawing)
//   createNetLog, netLogEntry         eklenti ağ günlüğü (bu cihazda; gövde ve sorgu dizgisi saklanmaz)
//   egressResult, netPolicyDecision   kapı hatasını günlük sonucuna çevirir; eklenti başına ağ ilkesi (sor / kapalı)
//
// Güvenlik notu: Worker'da gerçek CPU / bellek kotası yoktur (tarayıcı sunmaz). Nabız yalnız "yanıt veremeyen"
// eklentiyi yakalar; arada bir yanıt verip yine de çok iş yapan eklentiyi durdurmaz. Bkz. belge "Sınırlar".
import { t } from '../i18n.js';

const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
const CTRL_RE = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;

// ---------------------------------------------------------------- nabız
/**
 * Nabız süreleri (ms). Kendi değerlerimizdir, bir standarttan gelmez. Gerekçe: sağlıklı bir Worker'ın yanıtı milisaniyeler
 * sürer; arka plandaki sekmede ana iş parçacığı zamanlayıcıları seyreltilebilir (Chromium'da dakikada bire kadar,
 * doğrulanmalı) — bu yüzden karar "son ping'den bu yana geçen süre"ye göre verilir, saat sıklığına göre değil.
 *   intervalMs  denetim / ping aralığı
 *   timeoutMs   yanıtlanmamış ping'in en uzun bekleme süresi
 *   graceMs     başlangıçta ilk ping için tanınan süre (büyük eklenti kodunun ayrıştırılması ve üst düzey kod)
 */
export const HEARTBEAT = Object.freeze({ intervalMs: 5000, timeoutMs: 15000, graceMs: 30000 });

/** 128 bit rastgele onaltılık dizgi (WebCrypto yoksa Math.random; nonce yalnız tahmin edilemezlik için) */
export function randomNonce() {
  const b = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(b);
  else for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/**
 * Nabız bekçisi.
 *   ping(nonce)        eklentiye ping gönder (kanal.ping)
 *   onDead(info)       {silentMs, nonce} — bir kez çağrılır, bekçi kendini durdurur
 *   now, timers        sınama için enjekte edilir (timers: {setInterval, clearInterval})
 * Dönüş: {start(), stop(), pong(nonce) → bool, check(), state()}
 * Yanıt yalnız SON ping'in nonce'u ile kabul edilir: meşgul döngüdeki eklenti iletiyi okuyamayacağı için doğru nonce'u
 * bilemez; rastgele "pong" göndermek işe yaramaz.
 */
export function createWatchdog({ ping, onDead, intervalMs = HEARTBEAT.intervalMs, timeoutMs = HEARTBEAT.timeoutMs, graceMs = HEARTBEAT.graceMs,
  now = () => Date.now(), timers = globalThis, nonce = randomNonce } = {}) {
  let outstanding = null, timer = null, dead = false, started = false, pongs = 0, lastRtt = null;
  function stop() { if (timer != null) { try { timers.clearInterval(timer); } catch { /* yok */ } } timer = null; }
  function send(limit) {
    const n = String(nonce());
    outstanding = { n, at: now(), limit };
    try { ping(n); } catch { /* gönderilemedi: süre dolunca ölü sayılır */ }
  }
  function check() {
    if (dead || !started) return;
    const tn = now();
    if (outstanding) {
      const silent = tn - outstanding.at;
      if (silent >= outstanding.limit) {
        dead = true; stop();
        try { onDead?.({ silentMs: silent, nonce: outstanding.n }); } catch { /* yok say */ }
      }
      return;
    }
    send(timeoutMs);
  }
  return {
    start() {
      if (started || dead) return;
      started = true;
      send(Math.max(timeoutMs, graceMs));
      if (intervalMs > 0 && typeof timers?.setInterval === 'function') timer = timers.setInterval(check, intervalMs);
    },
    stop() { started = false; stop(); },
    pong(n) {
      if (dead || !outstanding || String(n) !== outstanding.n) return false;
      lastRtt = now() - outstanding.at; pongs++; outstanding = null;
      return true;
    },
    check,
    state: () => ({ started, dead, waiting: !!outstanding, pongs, lastRtt }),
  };
}

// ---------------------------------------------------------------- manifest v2
export const MANIFEST_VERSIONS = Object.freeze([1, 2]);
/** v2'de gerekçe (permissionReasons) zorunlu olan yüksek riskli izinler */
export const REASON_REQUIRED = Object.freeze(['modify-drawing', 'network']);
/** Yalnız manifestVersion 2'de anlamı olan alanlar (v1'de uyarıyla yok sayılır) */
export const V2_KEYS = Object.freeze(['permissionReasons', 'privacy']);

/** Tek satır metin: kırpılmış, 1–max karakter, denetim ve yön değiştirme (bidi) karakteri yok; değilse null */
export function cleanText(v, max) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s || s.length > max || CTRL_RE.test(s)) return null;
  return s;
}

/**
 * manifestVersion 2 alanlarını doğrular. c = {permissions (doğrulanmış izin listesi), networkPurposes: Map<köken, amaç>,
 * errors, warnings}. Dönüş: {manifestVersion, permissionReasons, privacy, networkPurposes: [{origin, purpose}]}.
 *   manifestVersion     1 (varsayılan) | 2
 *   permissionReasons   {izin: gerekçe ≤ 300} — v2'de REASON_REQUIRED içindeki her istenen izin için zorunlu
 *   network             v2'de [{origin, purpose ≤ 200}] (dizgi biçimi v2'de amaç eksik sayılır)
 *   privacy             KVKK 6698 md. 10 aydınlatma: {controller ≤ 100 (veri sorumlusu / yayımcı), purpose ≤ 500,
 *                       recipients ≤ 300 (verinin gittiği yer), retention? ≤ 200, contact? ≤ 200} — v2'de "network"
 *                       izni varsa zorunlu
 */
export function parseManifestV2(m, { permissions = [], networkPurposes = new Map(), errors = [], warnings = [] } = {}) {
  let mv = 1;
  if (m.manifestVersion != null) {
    if (!MANIFEST_VERSIONS.includes(m.manifestVersion)) errors.push(t('"manifestVersion" 1 ya da 2 olmalı'));
    else mv = m.manifestVersion;
  }
  const out = { manifestVersion: mv, permissionReasons: Object.freeze({}), privacy: null, networkPurposes: Object.freeze([]) };
  if (mv < 2) {
    for (const k of V2_KEYS) if (m[k] != null) warnings.push(t('"{field}" yalnız "manifestVersion": 2 ile geçerli — yok sayıldı', { field: k }));
    out.networkPurposes = Object.freeze([...networkPurposes].map(([origin, purpose]) => Object.freeze({ origin, purpose: purpose || '' })));
    return out;
  }
  // izin gerekçeleri
  const reasons = {};
  if (m.permissionReasons != null) {
    if (!isObj(m.permissionReasons)) errors.push(t('"permissionReasons" {izin: gerekçe} nesnesi olmalı'));
    else for (const [k, v] of Object.entries(m.permissionReasons)) {
      if (!permissions.includes(k)) { warnings.push(t('İstenmeyen izin için gerekçe yok sayıldı: {permission}', { permission: k })); continue; }
      const s = cleanText(v, 300);
      if (!s) errors.push(t('"{permission}" izninin gerekçesi 1–300 karakter metin olmalı (denetim karakteri yok)', { permission: k }));
      else reasons[k] = s;
    }
  }
  for (const p of REASON_REQUIRED) if (permissions.includes(p) && !reasons[p]) errors.push(t('manifestVersion 2: "{permission}" izni için "permissionReasons" içinde gerekçe zorunlu', { permission: p }));
  out.permissionReasons = Object.freeze(reasons);
  // ağ kökeni amaçları
  const np = [];
  for (const [origin, purpose] of networkPurposes) {
    if (!purpose) errors.push(t('manifestVersion 2: ağ kökeni {origin} için "purpose" (amaç) zorunlu', { origin }));
    np.push(Object.freeze({ origin, purpose: purpose || '' }));
  }
  out.networkPurposes = Object.freeze(np);
  // KVKK md. 10 aydınlatma
  if (m.privacy != null) {
    const pv = m.privacy;
    if (!isObj(pv)) errors.push(t('"privacy" nesne olmalı'));
    else {
      const o = {};
      const req = { controller: 100, purpose: 500, recipients: 300 }, opt = { retention: 200, contact: 200 };
      for (const [k, max] of Object.entries(req)) {
        const s = cleanText(pv[k], max);
        if (!s) errors.push(t('"privacy.{field}" zorunlu (1–{max} karakter metin)', { field: k, max }));
        else o[k] = s;
      }
      for (const [k, max] of Object.entries(opt)) {
        if (pv[k] == null) continue;
        const s = cleanText(pv[k], max);
        if (!s) errors.push(t('"privacy.{field}" 1–{max} karakter metin olmalı', { field: k, max }));
        else o[k] = s;
      }
      for (const k of Object.keys(pv)) if (!(k in req) && !(k in opt)) warnings.push(t('Bilinmeyen alan yok sayıldı: {field}', { field: `privacy.${k}` }));
      out.privacy = Object.freeze(o);
    }
  }
  if (permissions.includes('network') && !m.privacy) errors.push(t('manifestVersion 2: "network" izni için "privacy" (KVKK aydınlatma bilgisi) zorunlu'));
  return out;
}

// ---------------------------------------------------------------- "her seferinde sor"
/**
 * Kullanıcının izin başına "her seferinde sor" seçebildiği izinler. files zaten her işlemde sorar; network her istekte
 * çıkış kapısının önizlemesinden geçer (src/privacy/egress.js) — bu yüzden ikisi listede değildir.
 */
export const ASKABLE = Object.freeze(['modify-drawing']);
/** İzin → "sor" kipinde onay gerektiren protokol yöntemleri */
export const ASK_METHODS = Object.freeze({ 'modify-drawing': Object.freeze(['drawing.entmod', 'drawing.applyOps', 'drawing.setvar']) });

/** Kayıtlı "sor" listesini temizler: yalnız ASKABLE ve verilmiş izinler */
export function normAsk(ask, grants) {
  const g = new Set(Array.isArray(grants) ? grants : []);
  return ASKABLE.filter((p) => g.has(p) && Array.isArray(ask) && ask.includes(p));
}

/** Yöntem için onay gerekir mi: gereken izin "sor" listesinde ve bu oturumda serbest bırakılmamış */
export function askDecision(method, ask, sessionAllowed = []) {
  for (const p of ask || []) {
    if (sessionAllowed.includes?.(p)) continue;
    if (ASK_METHODS[p]?.includes(method)) return p;
  }
  return null;
}

/** Onay yanıtını normalleştirir: 'allow' (bir kez) | 'session' (bu oturumda sorma) | 'deny' */
export function normAnswer(v) {
  if (v === true || v === 'once' || v === 'allow') return 'allow';
  if (v === 'session') return 'session';
  return 'deny';
}

// ---------------------------------------------------------------- ağ ilkesi ve günlük
/** Eklenti başına ağ ilkesi: 'ask' (varsayılan; her istek kapı önizlemesinden geçer) | 'block' (hiç istek çıkmaz) */
export const NET_MODES = Object.freeze(['ask', 'block']);
export const normNetMode = (v) => (NET_MODES.includes(v) ? v : 'ask');

/**
 * Ağ isteği kararı (kapıdan ÖNCE). Dönüş: {allow, reason?, warn?}
 *   mode: normNetMode; readsDrawing: eklentinin read-drawing izni var mı (K-S4: read-drawing + network → istek
 *   gövdesinde çizim verisi olabilir uyarısı her önizlemede gösterilir).
 */
export function netPolicyDecision({ mode = 'ask', readsDrawing = false } = {}) {
  if (normNetMode(mode) === 'block') return { allow: false, reason: 'policy' };
  return { allow: true, warn: !!readsDrawing };
}

/** Kapı (egress) hatası → ağ günlüğü sonucu */
export function egressResult(err) {
  switch (err?.code) {
    case 'NO_CONSENT': return { result: 'denied', reason: 'consent' };
    case 'CANCELLED': return { result: 'cancelled', reason: 'preview' };
    case 'ORIGIN': return { result: 'blocked', reason: 'origin' };
    case 'CSP': return { result: 'blocked', reason: 'csp' };
    case 'NO_GATE': return { result: 'blocked', reason: 'gate' };
    case 'BAD_TARGET': case 'NO_TARGET': return { result: 'blocked', reason: 'target' };
    default: return { result: 'error', reason: String(err?.message || err || '').slice(0, 120) };
  }
}

export const NETLOG_RESULTS = Object.freeze(['sent', 'denied', 'cancelled', 'blocked', 'error']);
/**
 * Günlükte saklanan neden kodları (dile bağlı değil; arayüz gösterirken t() ile çevirir). 'error' sonucunda neden
 * serbest metindir (ağ katmanının hata iletisi) ve olduğu gibi gösterilir.
 *   permission  ağ izni verilmemiş · undeclared manifestte bildirilmemiş köken · request geçersiz istek (yöntem,
 *   başlık, gövde, adres) · policy eklenti yöneticisinde ağ kapalı · consent rıza yok · preview önizlemede iptal ·
 *   origin / csp / gate / target çıkış kapısı reddi
 */
export const NETLOG_REASONS = Object.freeze(['permission', 'undeclared', 'request', 'policy', 'consent', 'preview', 'origin', 'csp', 'gate', 'target']);
export const NETLOG_MAX = 500;
export const NETLOG_RETENTION_DAYS = 90; // denetim kaydıyla aynı (src/privacy/auditlog.js DEFAULT_RETENTION_DAYS)
const DAY = 86400000;

/**
 * Günlük kaydını normalleştirir. Saklanan: zaman, eklenti kimliği, yöntem, köken, yol (sorgu dizgisi ve parça atılır;
 * en çok 200 karakter), gövde boyutu, HTTP durumu, sonuç, kısa neden. Gövde, başlıklar ve sorgu dizgisi SAKLANMAZ
 * (KVKK md. 4 ölçülülük: sorgu dizgisinde kişisel veri ya da anahtar olabilir).
 */
export function netLogEntry(raw = {}, now = Date.now()) {
  let origin = '', path = '';
  try {
    const u = new URL(String(raw.url ?? ''));
    origin = u.origin === 'null' ? '' : u.origin;
    path = u.pathname.slice(0, 200);
  } catch { origin = ''; path = ''; }
  const at = Number.isFinite(raw.at) ? raw.at : now;
  const size = Number.isFinite(raw.size) && raw.size >= 0 ? Math.floor(raw.size) : 0;
  const status = Number.isInteger(raw.status) ? raw.status : null;
  return Object.freeze({
    at, plugin: String(raw.plugin ?? '').slice(0, 64), method: String(raw.method || 'GET').toUpperCase().slice(0, 8),
    origin, path, size, status, result: NETLOG_RESULTS.includes(raw.result) ? raw.result : 'error',
    reason: String(raw.reason ?? '').slice(0, 120),
  });
}

/** storage: {get(): object|null, set(object)}; yoksa bellekte. Dönüş: {append, list({plugin?}), clear(plugin?), onChange} */
export function createNetLog({ storage = null, max = NETLOG_MAX, retentionDays = NETLOG_RETENTION_DAYS, now = () => Date.now() } = {}) {
  let mem = [];
  const listeners = new Set();
  const read = () => {
    let v = mem;
    if (storage) { try { const s = storage.get(); v = Array.isArray(s?.entries) ? s.entries : []; } catch { v = []; } }
    const cut = now() - retentionDays * DAY;
    return v.filter((e) => e && Number.isFinite(e.at) && e.at >= cut);
  };
  const write = (v) => {
    if (!storage) { mem = v; return; }
    try { storage.set({ v: 1, entries: v }); } catch { /* depolama kapalı / dolu */ }
  };
  const fire = () => { for (const fn of listeners) { try { fn(); } catch { /* yok say */ } } };
  return {
    append(raw) {
      const e = netLogEntry(raw, now());
      const v = read(); v.push(e);
      write(v.length > max ? v.slice(v.length - max) : v); fire();
      return e;
    },
    list({ plugin = null } = {}) { const v = read(); return plugin ? v.filter((e) => e.plugin === plugin) : v; },
    clear(plugin = null) { write(plugin ? read().filter((e) => e.plugin !== plugin) : []); fire(); },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

/** Ağ günlüğü özeti (eklenti başına sayılar): {plugin: {sent, denied, cancelled, blocked, error, last}} */
export function netLogStats(entries) {
  const out = {};
  for (const e of entries || []) {
    const s = out[e.plugin] || (out[e.plugin] = { sent: 0, denied: 0, cancelled: 0, blocked: 0, error: 0, last: 0 });
    if (s[e.result] != null) s[e.result]++;
    if (e.at > s.last) s.last = e.at;
  }
  return out;
}
