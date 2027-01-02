// Ajan anahtar kasası ve KVKK katmanı — arayüz ve uygulama kurulumu. Ayrıntı: docs/features/agent-keys-privacy.md
// Saf mantık: src/agent/consent.js (rıza, önizleme, gizleyen sağlayıcı), src/agent/redact.js (gizleme),
//             src/agent/keyvault.js (saklama ilkesi, web kasası) · Masaüstü kasası: electron/ipc/secrets.cjs
//
// Komut (adlar çevrilmez):
//   AJANGIZLILIK (AJANGİZLİLİK, AIPRIVACY, AJANANAHTAR)   anahtar kasası, gizleme kuralları, KVKK rızaları
//
// Ajan sağlayıcısı için iki yol vardır:
//   agentProviders().provider(id)  ham sağlayıcı (AJANSAGLAYICI "Bağlantıyı dene"; genel önizleme)
//   agentPrivacy().provider(id)    GİZLEYEN sağlayıcı: istem / geçmiş / araç sonuçları gönderilmeden önce gizlenir; rıza
//                                  diyaloğu KVKK aydınlatma metnini (sürümlü) gösterir; önizleme gidecek gövdenin TAMAMINI,
//                                  iletilere ayrılmış görünümü, gizlenen değerleri ve kaçmış olabilecek desenleri gösterir.
//                                  Aynı rıza deposu ve denetim kaydı (src/ext/privacy.js) kullanılır. agent-ui bunu kullanır.
import { registerCommand, registerAction, registerMenuItem, registerInit, getHost, getEgressGate, setAgentPrivacy } from '../ext-api.js';
import { t, tn } from '../i18n.js';
import { createEgressGate } from '../privacy/egress.js';
import { consent, audit, transport as webTransport } from './privacy.js';
import { manager } from './agent-providers.js';
import {
  createProvider, createGateTransport, createDesktopTransport, createDesktopWire, providerTarget, isCloudConfig, keyBinding,
} from '../agent/providers/index.js';
import { createRedactor, normSettings, RULES, ruleLabel } from '../agent/redact.js';
import {
  consentText, createAgentConsentStore, describeRequest, createPrivateProvider, withConsentCheck, CONSENT_TEXT_VERSION,
} from '../agent/consent.js';
import { persistPolicy, createWebKeyVault, createKeySync } from '../agent/keyvault.js';

const HAS_DOM = typeof window !== 'undefined' && typeof document !== 'undefined';
const KEY_REDACT = 'voltcad.agent.redact', KEY_KVKK = 'voltcad.agent.kvkk', KEY_WEBVAULT = 'voltcad.agent.keyvault';
const H = () => getHost();
const toast = (m, err = false) => H()?.toast?.(m, err);
const desktop = () => (HAS_DOM && window.desktop && typeof window.desktop.call === 'function' && typeof window.desktop.on === 'function' ? window.desktop : null);

function jsonStore(key) {
  return {
    get() { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } },
    set(v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* depolama kapalı */ } },
  };
}

// ---------------------------------------------------------------- ayarlar ve depolar
const redactStore = HAS_DOM ? jsonStore(KEY_REDACT) : null;
let settings = normSettings(redactStore?.get() || {});
export const agentConsent = createAgentConsentStore(HAS_DOM ? jsonStore(KEY_KVKK) : null);
const redactors = new Map(); // kapsam → gizleyici (aynı proje içinde aynı değer aynı yer tutucu)

function saveSettings(s) {
  settings = normSettings(s);
  try { redactStore?.set(settings); } catch { /* yok */ }
  for (const r of redactors.values()) r.configure(settings);
}
export function redactorFor(scope = manager.scope) {
  const k = String(scope || '');
  if (!redactors.has(k)) {
    if (redactors.size > 32) redactors.delete(redactors.keys().next().value);
    redactors.set(k, createRedactor(settings));
  }
  return redactors.get(k);
}

// web kasası anahtar deposu: IndexedDB (CryptoKey yapısal kopyalanabilir; extractable:false)
function idbKeyStore(dbName = 'voltcad-agent-keys') {
  const open = () => new Promise((res, rej) => {
    const r = indexedDB.open(dbName, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('k'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const tx = async (mode, fn) => { const db = await open(); try { return await new Promise((res, rej) => { const s = db.transaction('k', mode).objectStore('k'); const q = fn(s); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); } finally { db.close(); } };
  return {
    load: () => tx('readonly', (s) => s.get('aes')).then((v) => v || null),
    save: (k) => tx('readwrite', (s) => s.put(k, 'aes')),
    clear: () => tx('readwrite', (s) => s.delete('aes')),
  };
}
const webVault = HAS_DOM && !desktop() && globalThis.crypto?.subtle && typeof indexedDB !== 'undefined'
  ? createWebKeyVault({ storage: jsonStore(KEY_WEBVAULT), keyStore: idbKeyStore() }) : null;

// ---------------------------------------------------------------- diyalog sırası (tek #dlg)
let dlgChain = Promise.resolve();
function queuedDlg(build) {
  const run = async () => {
    const dlg = HAS_DOM ? document.getElementById('dlg') : null;
    for (let i = 0; dlg?.open && i < 2000; i++) await new Promise((r) => setTimeout(r, 150));
    await new Promise((r) => setTimeout(r, 40));
    return H()?.openDlg ? H().openDlg(build) : null;
  };
  const p = dlgChain.then(run, run);
  dlgChain = p.catch(() => null);
  return p;
}
const fmtBytes = (n) => tn('{n} bayt', '{n} bayt', n);
const fmtTime = (ms) => { try { return new Date(ms).toLocaleString(); } catch { return String(ms); } };
const preStyle = 'max-height:220px;overflow:auto;font-size:11px;white-space:pre-wrap;word-break:break-word;border:1px solid var(--line);padding:6px;margin:4px 0';

function kv(h, rows) {
  return h('table', { style: 'border-collapse:collapse;font-size:12px;width:100%;margin:6px 0' },
    h('tbody', {}, ...rows.map(([k, v]) => h('tr', {},
      h('th', { style: 'text-align:left;padding:2px 8px 2px 0;vertical-align:top;white-space:nowrap' }, k),
      h('td', { style: 'padding:2px 0;word-break:break-all' }, v)))));
}

const KIND_NAME = () => ({
  system: t('Sistem istemi'), text: t('Metin'), tool_use: t('Araç çağrısı'), tool_result: t('Araç sonucu'), image: t('Görüntü'),
});
const ROLE_NAME = () => ({ system: t('sistem'), developer: t('sistem'), user: t('kullanıcı'), assistant: t('model'), tool: t('araç') });
const RISK_NAME = () => ({ email: t('e-posta'), iban: 'IBAN', phone: t('telefon'), tckn: t('T.C. kimlik no'), path: t('dosya yolu') });

/** Ajan rıza diyaloğu: KVKK aydınlatma metni + açık rıza onay kutusu (onaylanmadan "İzin ver" kapalı) */
export function agentAskConsent(target, info) {
  return queuedDlg((f, resolve, close) => {
    const { h } = H();
    const tx = consentText(target, { redaction: Object.values(settings.rules).some(Boolean), scope: info?.scope || '' });
    const cb = h('input', { type: 'checkbox' });
    const ok = h('button', { class: 'btn primary', type: 'button', disabled: true, onclick: () => {
      if (!cb.checked) return;
      agentConsent.record(target.id, info?.scope || '');
      resolve(true); close();
    } }, t('İzin ver'));
    cb.addEventListener('change', () => { ok.disabled = !cb.checked; });
    f.append(
      h('h2', {}, tx.title),
      h('p', {}, tx.intro),
      ...tx.sections.map((s) => h('div', { style: 'margin:6px 0' }, h('b', {}, s.h), h('div', {}, s.p))),
      h('label', { style: 'display:flex;gap:6px;align-items:flex-start;margin:10px 0' }, cb, h('span', {}, tx.confirm)),
      h('p', { class: 'muted' }, t('Metin sürümü {v}. Her gönderimden önce gidecek içerik ayrıca gösterilir ve onayınız istenir.', { v: tx.version })),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', autofocus: true, onclick: () => { resolve(false); close(); } }, t('İzin verilmesin')),
        ok));
  }).then((v) => v === true);
}

/** Ajan gönderim önizlemesi: gidecek gövdenin tamamı + iletiler + gizlenen değerler + kaçmış olabilecek desenler */
export function agentPreview(info) {
  return queuedDlg((f, resolve, close) => {
    const { h } = H();
    const d = describeRequest(info);
    const rep = redactorFor(info.scope || manager.scope).report().filter((r) => d.placeholders[r.placeholder]);
    const K = KIND_NAME(), R = ROLE_NAME(), RK = RISK_NAME();
    f.append(
      h('h2', {}, t('Yapay zekâ sağlayıcısına gönderilecek veri')),
      kv(h, [
        [t('Hedef'), info.target?.label || ''],
        [t('Adres'), `${info.method} ${info.url}`],
        ...(d.model ? [[t('Model'), d.model]] : []),
        [t('Boyut'), fmtBytes(d.bytes)],
        ['SHA-256', info.sha256 || ''],
      ]),
      d.risks.length
        ? h('div', { style: 'border:1px solid var(--danger, #c33);padding:6px;margin:6px 0' },
          h('b', {}, t('Dikkat: gövdede gizlenmemiş olabilecek kişisel veri desenleri var')),
          h('ul', { style: 'margin:4px 0 0 18px' }, ...d.risks.slice(0, 12).map((r) => h('li', {}, `${RK[r.kind] || r.kind}: ${r.text}`))),
          h('div', { class: 'muted' }, t('Göndermeden önce gizleme kurallarını açabilir ya da kendi listenize ekleyebilirsiniz (AJANGIZLILIK).')))
        : '',
      rep.length
        ? h('details', { open: true }, h('summary', {}, tn('{n} değer gizlendi', '{n} değer gizlendi', rep.length)),
          h('table', { style: 'border-collapse:collapse;font-size:12px;margin:4px 0' }, h('tbody', {},
            ...rep.map((r) => h('tr', {}, h('td', { style: 'padding:1px 8px 1px 0' }, r.placeholder), h('td', {}, r.original))))),
          h('div', { class: 'muted' }, t('Gerçek değerler yalnız bu bilgisayarda gösterilir; sağlayıcıya yer tutucular gider.')))
        : h('p', { class: 'muted' }, t('Bu gönderimde gizlenen değer yok.')),
      d.json && d.items.length
        ? h('div', {}, ...d.items.map((it) => h('div', { style: 'margin:4px 0' },
          h('div', { style: 'font-size:12px' }, h('b', {}, K[it.kind] || it.kind), ` · ${R[it.role] || it.role}${it.label ? ' · ' + it.label : ''}`),
          h('pre', { style: preStyle }, it.text))))
        : '',
      d.tools.length ? h('p', { class: 'muted' }, t('Araç tanımları: {list}', { list: d.tools.join(', ') })) : '',
      h('details', {}, h('summary', {}, t('Gönderilecek tam gövde ({size})', { size: fmtBytes(d.bytes) })),
        d.raw ? h('pre', { style: preStyle + ';max-height:320px' }, d.raw) : h('p', { class: 'muted' }, t('Gövde yok: yalnız adres gönderilir.'))),
      h('p', { class: 'muted' }, t('Gösterilen gövde ağa giden baytların aynısıdır. API anahtarı gövdede değil, istek başlığındadır ve burada gösterilmez. Gönderim yerel denetim kaydına yazılır (içerik saklanmaz).')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', autofocus: true, onclick: () => { resolve(false); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Gönder'))));
  }).then((v) => v === true);
}

// ---------------------------------------------------------------- gizleyen sağlayıcı yolu (ayrı kapı örneği, ortak rıza / kayıt)
function makeBind() {
  const ui = { askConsent: agentAskConsent, preview: agentPreview };
  const D = desktop();
  if (D) {
    const call = (...a) => D.call(...a);
    return createDesktopTransport({
      keys: manager.keys,
      makeGate: (tr) => createEgressGate({ consent, audit, transport: tr, ui, env: 'desktop' }),
      wire: createDesktopWire({ call, on: (...a) => D.on(...a) }),
      syncAllow: () => { const g = getEgressGate(); return g ? call('egress', 'setAllow', { patterns: g.allowPatterns() }) : undefined; },
    });
  }
  const gate = createEgressGate({ consent, audit, transport: webTransport, ui, env: 'web', selfOrigin: HAS_DOM ? location.origin : null });
  return createGateTransport({ egressSend: (r) => gate.send(r), keys: manager.keys });
}
let bind = null;
const instances = new Map(); // id → {sig, provider}

/** Gizleyen sağlayıcı (agent-ui runAgent sağlayıcısı) */
export function privateProvider(id = manager.active) {
  const cfg = manager.get(id);
  if (!cfg) return null;
  const sig = JSON.stringify(cfg);
  const hit = instances.get(id);
  if (hit && hit.sig === sig) return hit.provider;
  if (!bind) bind = makeBind();
  const target = providerTarget(cfg);
  const cloud = isCloudConfig(cfg);
  const getScope = () => manager.scope;
  const send = withConsentCheck(bind(cfg, { target, getScope, label: cfg.label }), { gateConsent: consent, agentStore: agentConsent, targetId: target.id, getScope, cloud });
  const inner = createProvider(cfg.kind === 'anthropic' && !desktop() ? { ...cfg, browser: true } : cfg, { send });
  // gizleyici proje kapsamına bağlı: her çağrıda güncel kapsamın gizleyicisi kullanılır
  const provider = Object.create(inner);
  provider.complete = (req, opts) => createPrivateProvider(inner, { redactor: redactorFor(getScope()), enabled: cloud || settings.local }).complete(req, opts);
  instances.set(id, { sig, provider });
  return provider;
}

// ---------------------------------------------------------------- anahtar kasası
async function vaultStatus() {
  const D = desktop();
  if (!D) return null;
  try { return await D.call('secrets', 'status', null); } catch (e) {
    // NO_NS: 'secrets' ad alanı yüklenmemiş (paketlenmiş uygulamada electron/ipc/ eksik) — şifreleme yokluğu değildir
    return { persistent: false, reason: e?.code === 'NO_NS' ? 'NO_VAULT' : 'NO_ENCRYPTION', available: false };
  }
}
/** Linux'ta eski sürümün korumasız yazdığı, henüz yeniden şifrelenemeyen kayıt */
const weakText = () => t('Kayıtlı ajan anahtarları bu bilgisayarda korumasız duruyor: sistemin parola kasası açılamadı. Kasayı açıp programı yeniden başlatın; anahtarlar o zaman şifrelenir. Ya da kayıtlı anahtarları silin.');
async function persistedList() {
  const D = desktop();
  if (D) { try { return (await D.call('secrets', 'list', null))?.items || []; } catch { return []; } }
  return webVault ? webVault.list().map((x) => ({ provider: x.id, origin: x.origin, auth: x.auth, at: x.at })) : [];
}
/** Anahtarı kalıcı sakla (masaüstü: işletim sistemi kasası; web: açık rızayla şifreli tarayıcı kasası) */
async function persistKey(id, key, { persist = true } = {}) {
  return keySync.persist(id, async () => {
    const cfg = manager.get(id);
    if (!cfg) throw new Error(t('Sağlayıcı yok: {id}', { id }));
    const b = keyBinding(cfg);
    await manager.setKey(id, key); // oturum belleği (masaüstünde ana süreç)
    const D = desktop();
    // yeni anahtar kalıcı yazılamıyorsa eski kalıcı anahtar silinir: yeniden başlatınca eskisi geri gelmesin
    if (!persist) { await removePersisted(id); return null; }
    if (D) {
      try { return await D.call('secrets', 'store', { provider: id, key, origin: b.origin, auth: b.auth }); } catch (e) { await removePersisted(id); throw e; }
    }
    if (webVault?.enabled()) return webVault.put(id, key, b);
    return null;
  });
}
/** Yalnız kalıcı kaydı sil (oturum anahtarı kalır) */
async function removePersisted(id) {
  const D = desktop();
  if (D) { try { await D.call('secrets', 'remove', { provider: id }); } catch { /* yok */ } }
  webVault?.remove(id);
}
/** Kullanıcı "Sil" dedi: kalıcı kayıt ve oturum anahtarı birlikte silinir */
async function forgetKey(id) {
  await removePersisted(id);
  try { await manager.keys?.clear?.(id); } catch { /* yok */ }
}

// Kalıcı kayıtların oturum anahtarlarıyla eşitlenmesi (sıralı; ayrıntı src/agent/keyvault.js createKeySync):
//   sağlayıcı silinir ya da adresi / şeması değişirse kalıcı anahtar silinir (eski kökene bağlı anahtar kalmasın);
//   masaüstünde anahtar kasa dışından (AJANSAGLAYICI) değiştirilirse eski kalıcı anahtar silinir ve kullanıcı uyarılır.
const keySync = createKeySync({
  list: () => persistedList(),
  removePersisted: (id) => removePersisted(id),
  bindingOf: (id) => { const c = manager.get(id); return c ? keyBinding(c) : null; },
  isSet: (id) => !!manager.keys?.hasCached?.(id),
  onStaleReplaced: () => toast(t('Yeni anahtar yalnız bu oturum için geçerli; kayıtlı eski anahtar silindi. Kalıcı saklamak için AJANGIZLILIK komutundan kaydedin.'), true),
});
function reconcile(id = null) { return keySync.reconcile(id); }
function onKeysChange(id) {
  // web + açık rıza: bellekteki anahtar değişince şifreli kasa da güncellenir (anahtar oluşturucuda olduğu için yeniden yazılabilir)
  if (webVault?.enabled() && id) {
    const cfg = manager.get(id);
    const key = manager.keys?.get?.(id);
    if (cfg && key) webVault.put(id, key, keyBinding(cfg)).catch(() => {}); else webVault.remove(id);
    keySync.reconcile(id).catch(() => {});
    return;
  }
  (desktop() ? keySync.changed(id) : keySync.reconcile(id)).catch(() => {});
}

async function restoreWebKeys() {
  if (!webVault?.enabled()) return;
  for (const c of manager.list()) {
    if (c.auth === 'none') continue;
    const e = await webVault.take(c.id);
    const b = keyBinding(c);
    if (e && e.origin === b.origin && e.auth === b.auth) { try { manager.keys.set(c.id, e.key, b); } catch { /* yok */ } }
  }
}

// ---------------------------------------------------------------- ayar diyaloğu
function keysSection(h, repaint, state) {
  const pol = persistPolicy({ desktop: !!desktop(), status: state.status, webOptIn: !!webVault?.enabled() });
  const cell = 'border-bottom:1px solid var(--line);padding:2px 6px 2px 0;vertical-align:top';
  const weak = state.status?.weak > 0;
  const note = weak ? weakText() : pol.mode === 'vault'
    ? t('Anahtarlar işletim sisteminin güvenli kasasıyla şifrelenip bu bilgisayarda saklanır (Windows DPAPI, macOS Anahtar Zinciri, Linux libsecret / KWallet). Düz metin olarak yazılmaz ve uygulama arayüzüne geri gönderilmez.')
    : pol.warn === 'basic_text'
      ? t('Uyarı: bu Linux oturumunda güvenli anahtarlık (libsecret / KWallet) bulunamadı. Anahtarlar diske YAZILMAZ; yalnız bu oturum boyunca bellekte tutulur ve uygulama kapanınca silinir. Kalıcı saklama için bir anahtarlık hizmeti kurup oturumu yeniden açın.')
      : pol.warn === 'no_vault'
        ? t('Uyarı: anahtar kasası bu sürümde yüklenemedi. Anahtarlar diske yazılmaz; yalnız bu oturum boyunca bellekte tutulur. Lütfen bu hatayı bildirin.')
      : pol.warn === 'no_encryption'
        ? t('Uyarı: işletim sistemi şifrelemesi kullanılamıyor. Anahtarlar diske yazılmaz; yalnız bu oturum boyunca bellekte tutulur.')
        : pol.mode === 'web-encrypted'
          ? t('Anahtarlar bu tarayıcıda şifreli saklanıyor (AES-256-GCM, dışa aktarılamaz anahtar). Aynı sitede çalışan kötü amaçlı bir betik ya da tarayıcı profilinize erişen biri bunları çözebilir.')
          : t('Web sürümünde anahtarlar yalnız bu sekmenin belleğinde durur; sekme kapanınca silinir.');
  const providers = manager.list().filter((c) => c.auth !== 'none' && c.kind !== 'mock');
  const persisted = new Map(state.persisted.map((x) => [x.provider, x]));
  const canPersist = pol.mode === 'vault' || pol.mode === 'web-encrypted';
  const rows = providers.map((c) => {
    const p = persisted.get(c.id);
    const inp = h('input', { type: 'password', autocomplete: 'off', placeholder: t('API anahtarı'), style: 'width:14em' });
    const save = async () => {
      const k = inp.value.trim();
      if (!k) return;
      inp.value = '';
      try {
        await persistKey(c.id, k, { persist: canPersist });
        toast(canPersist ? t('Anahtar şifrelenerek saklandı') : t('Anahtar yalnız bu oturum için bellekte tutuluyor'));
      } catch (err) {
        toast(err?.code === 'NO_KEYRING' || /NO_KEYRING/.test(String(err?.message)) ? t('Anahtar saklanmadı: sistemin parola kasası açılamadı. Anahtar yalnız bu oturumda kullanılır. Saklamak için programı yeniden başlatıp anahtarı yeniden girin.') : (err?.message || String(err)), true);
      }
      repaint();
    };
    return h('tr', {},
      h('td', { style: cell }, h('b', {}, c.label), h('div', { class: 'muted', style: 'word-break:break-all' }, c.baseUrl)),
      h('td', { style: cell }, p ? t('Kayıtlı ({at})', { at: fmtTime(p.at) }) : t('Yok')),
      h('td', { style: cell + ';white-space:nowrap' }, inp,
        h('button', { class: 'btn small', type: 'button', onclick: save }, canPersist ? t('Şifreli sakla') : t('Oturum için gir')),
        p || canPersist ? h('button', { class: 'btn small', type: 'button', onclick: async () => { await forgetKey(c.id); repaint(); } }, t('Sil')) : null));
  });
  const optIn = webVault ? (() => {
    const cb = h('input', { type: 'checkbox' });
    cb.checked = webVault.enabled();
    cb.addEventListener('change', async () => {
      if (cb.checked) {
        await webVault.enable();
        for (const c of providers) { const k = manager.keys?.get?.(c.id); if (k) await webVault.put(c.id, k, keyBinding(c)); }
      } else await webVault.disable();
      repaint();
    });
    return h('label', { style: 'display:flex;gap:6px;align-items:flex-start;margin:6px 0' }, cb,
      h('span', {}, t('Anahtarları bu tarayıcıda şifreli hatırla (önerilmez; varsayılan kapalı). Kapatınca kayıtlı anahtarlar silinir.')));
  })() : null;
  return h('section', {},
    h('h3', {}, t('API anahtarları')),
    h('p', { class: weak || (pol.warn && pol.warn !== 'web') ? '' : 'muted', style: weak || (pol.warn && pol.warn !== 'web') ? 'color:var(--danger, #c33)' : '' }, note),
    optIn,
    providers.length
      ? h('table', { style: 'border-collapse:collapse;font-size:12px;width:100%' }, h('tbody', {}, ...rows))
      : h('p', { class: 'muted' }, t('Anahtar gerektiren sağlayıcı yok. Sağlayıcıları AJANSAGLAYICI komutuyla ekleyin.')),
    desktop() && (weak || pol.mode === 'vault') && state.persisted.length
      ? h('button', { class: 'btn small', type: 'button', onclick: async () => { try { await desktop().call('secrets', 'removeAll', null); } catch { /* yok */ } for (const x of state.persisted) { try { await manager.keys?.clear?.(x.provider); } catch { /* yok */ } } repaint(); } }, t('Kayıtlı bütün anahtarları sil'))
      : null);
}

function redactSection(h) {
  const boxes = new Map();
  const list = h('div', {}, ...RULES.map((r) => {
    const cb = h('input', { type: 'checkbox' });
    cb.checked = settings.rules[r.id] !== false;
    cb.addEventListener('change', () => { saveSettings({ ...settings, rules: { ...settings.rules, [r.id]: cb.checked } }); });
    boxes.set(r.id, cb);
    return h('label', { style: 'display:flex;gap:6px' }, cb, ruleLabel(r.id));
  }));
  const local = h('input', { type: 'checkbox' });
  local.checked = settings.local;
  local.addEventListener('change', () => saveSettings({ ...settings, local: local.checked }));
  const custom = h('textarea', { rows: 4, style: 'width:100%;font-size:12px', placeholder: t('Her satıra bir terim: firma adı, kişi adı, adres …'), spellcheck: 'false' });
  custom.value = settings.custom.join('\n');
  custom.addEventListener('change', () => saveSettings({ ...settings, custom: custom.value.split(/\r?\n/) }));
  const sample = h('textarea', { rows: 3, style: 'width:100%;font-size:12px', spellcheck: 'false' });
  sample.value = 'ÇİZEN: Ahmet Yılmaz\nTel: 0532 123 45 67 · TC: 10000000146\nC:\\Users\\ahmet\\Proje\\pano.dwg';
  const out = h('pre', { style: preStyle });
  const tryIt = () => { out.textContent = createRedactor(settings).redactText(sample.value); };
  sample.addEventListener('input', tryIt);
  tryIt();
  return h('section', {},
    h('h3', {}, t('Kişisel veri gizleme')),
    h('p', { class: 'muted' }, t('Bulut sağlayıcıya gitmeden önce istem, sohbet geçmişi ve araç sonuçlarında bu desenler yer tutucuyla değiştirilir. Koordinatlar ve ölçüler değişmez. Desen araması her şeyi yakalayamaz; her gönderimde önizlemeyi kontrol edin.')),
    list,
    h('label', { style: 'display:flex;gap:6px;margin-top:4px' }, local, t('Bu bilgisayardaki yerel sunucuya (Ollama vb.) giderken de gizle')),
    h('div', { style: 'margin-top:6px' }, h('b', {}, t('Kendi listem')), custom),
    h('div', { style: 'margin-top:6px' }, h('b', {}, t('Dene')), sample, out));
}

function consentSection(h, repaint) {
  const gate = getEgressGate();
  const recs = agentConsent.list();
  const label = (id) => gate?.target?.(id)?.label || id;
  const cell = 'border-bottom:1px solid var(--line);padding:2px 6px 2px 0;vertical-align:top';
  return h('section', {},
    h('h3', {}, t('KVKK rızaları')),
    recs.length
      ? h('table', { style: 'border-collapse:collapse;font-size:12px;width:100%' }, h('tbody', {}, ...recs.map((r) => h('tr', {},
        h('td', { style: cell }, label(r.id)),
        h('td', { style: cell + ';word-break:break-all' }, r.scope || '—'),
        h('td', { style: cell }, `${fmtTime(r.at)} · ${r.current ? t('güncel metin') : t('eski metin: yeniden sorulacak')}`),
        h('td', { style: cell }, h('button', { class: 'btn small', type: 'button', onclick: () => { agentConsent.revoke(r.id, r.scope); consent.revoke(r.id, r.scope); repaint(); } }, t('Geri al')))))))
      : h('p', { class: 'muted' }, t('Henüz verilmiş rıza yok. Bulut sağlayıcıya ilk istekte sorulur.')),
    h('button', { class: 'btn small', type: 'button', onclick: () => {
      const tg = manager.active ? manager.target(manager.active) : null;
      const tx = consentText(tg || { label: t('Yapay zekâ sağlayıcısı'), origins: [] });
      queuedDlg((f, resolve, close) => {
        const { h: hh } = H();
        f.append(hh('h2', {}, tx.title), ...tx.sections.map((s) => hh('div', { style: 'margin:6px 0' }, hh('b', {}, s.h), hh('div', {}, s.p))),
          hh('p', { class: 'muted' }, t('Metin sürümü {v}.', { v: CONSENT_TEXT_VERSION })),
          hh('div', { class: 'actions' }, hh('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
      });
    } }, t('Aydınlatma metnini göster')),
    h('p', { class: 'muted' }, t('Telemetri yoktur: VoltCAD kullanım verisi toplamaz. Gönderimlerin kaydı yalnız bu bilgisayardadır (GIZLILIK komutu).')));
}

export function openAgentSettings() {
  if (!H()?.openDlg) return null;
  return H().openDlg((f, resolve, close) => {
    const { h } = H();
    const body = h('div', {});
    const state = { status: null, persisted: [] };
    const repaint = async () => {
      state.status = await vaultStatus();
      state.persisted = await persistedList();
      body.replaceChildren(keysSection(h, repaint, state), redactSection(h), consentSection(h, repaint));
    };
    body.append(h('p', { class: 'muted' }, t('Yükleniyor…')));
    repaint();
    f.append(h('h2', {}, t('Ajan: anahtarlar ve gizlilik')), body,
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
}

// ---------------------------------------------------------------- kayıtlar
setAgentPrivacy({
  provider: (id) => privateProvider(id),
  redactor: (scope) => redactorFor(scope),
  settings: () => normSettings(settings),
  consentStore: agentConsent,
  openSettings: () => openAgentSettings(),
});
manager.onChange(() => { instances.clear(); });
try { manager.keys?.onChange?.((id) => onKeysChange(id)); } catch { /* eski depo */ }

registerCommand(['AJANGIZLILIK', 'AJANGİZLİLİK', 'AIPRIVACY', 'AJANANAHTAR'], 'agentPrivacy');
registerAction('agentPrivacy', () => { openAgentSettings(); });
registerMenuItem({ label: t('Ajan: anahtarlar ve gizlilik…'), kbd: 'AJANGIZLILIK', run: () => openAgentSettings() });

registerInit(() => {
  if (!HAS_DOM) return;
  restoreWebKeys().catch(() => {});
  if (desktop()) {
    vaultStatus().then((st) => {
      if (st?.weak) toast(weakText(), true);
      else if (st?.fixed) toast(t('Kayıtlı ajan anahtarları bu bilgisayarda korumasız duruyordu; şimdi sistemin parola kasasıyla şifrelendi.'));
      else if (st && !st.persistent && st.reason === 'BASIC_TEXT' && st.stored > 0) toast(t('Güvenli anahtarlık bulunamadı: kayıtlı ajan anahtarları bu oturumda çözülemeyebilir'), true);
    }).catch(() => {});
    reconcile().catch(() => {});
  }
});
