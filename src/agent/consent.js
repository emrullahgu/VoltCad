// Ajan için KVKK rızası ve "gönderilecek veri" önizlemesi (saf mantık, DOM yok; node --test ile sınanır).
// Ayrıntı: docs/features/agent-keys-privacy.md · Arayüz: src/ext/agent-settings.js · Gizleme: src/agent/redact.js
//
// Katmanlar (hepsi çıkış kapısının, src/privacy/egress.js, ÜSTÜNDEDİR; kapının kendisi değişmez):
//   1. Kapı rızası (sağlayıcı + proje başına; src/privacy/egress.js createConsentStore) — veri gönderme izni.
//   2. Ajan KVKK kaydı (bu dosya, createAgentConsentStore): kullanıcının hangi aydınlatma metni SÜRÜMÜNÜ okuyup yurt dışı
//      aktarımına (KVKK md. 9) açık rıza verdiği. Metin sürümü değişince kapı rızası geri alınır ve rıza yeniden sorulur
//      (ensureCurrentConsent). Kapı dışından (ör. AJANSAGLAYICI "Bağlantıyı dene") verilen rıza KVKK kaydı içermez; ajan
//      ilk kullanımda metni yine gösterir.
//   3. Gizleme (createPrivateProvider): istem, geçmiş ve araç sonuçları sağlayıcı gövdesi kurulmadan ÖNCE gizlenir; böylece
//      kapının önizlediği, denetim kaydına yazdığı ve ağa gönderdiği baytlar AYNI, gizlenmiş gövdedir.
//   4. Önizleme modeli (describeRequest): kapının verdiği baytların TAMAMI (kırpılmadan) + iletilere ayrılmış görünüm +
//      gizlenen değerler + gizlemeden kaçmış olabilecek desenler.
//
// Hukuki dayanak (metin şablondur; plan K-P3 gereği hukukçu onayı BEKLER — doğrulanmalı):
//   KVKK 6698 md. 5 (işleme şartları; açık rıza), md. 6 (özel nitelikli veri), md. 9 (yurt dışına aktarım; 12.03.2024 tarihli
//   7499 sayılı Kanun değişikliği — 01.06.2024 yürürlük; doğrulanmalı), md. 10 (aydınlatma), md. 11 (ilgili kişinin hakları).
//   GDPR md. 44 ve devamı (üçüncü ülkelere aktarım).
import { t } from '../i18n.js';
import { createStreamRestorer, placeholdersIn, scan } from './redact.js';

/** Aydınlatma / rıza metninin sürümü. Metin anlamca değişince artırılır: kayıtlı rızalar yeniden sorulur. */
export const CONSENT_TEXT_VERSION = '2026-12-21.1';

/**
 * Rıza diyaloğu metni. target: çıkış hedefi (normTarget), opts: {redaction: bool (gizleme açık mı), scope}
 * Dönüş {title, intro, sections: [{h, p}], confirm, version}. Metin ŞABLONDUR (hukukçu onayı bekler).
 */
export function consentText(target = {}, { redaction = true, scope = '' } = {}) {
  const who = String(target.label || target.id || '');
  const origins = Array.isArray(target.origins) ? target.origins.join(', ') : '';
  return {
    title: t('Yapay zekâ sağlayıcısına veri gönderme: aydınlatma ve açık rıza'),
    intro: t('"{target}" sohbetinizi yanıtlamak için makinenizin dışına veri gönderecek. Lütfen okuyun.', { target: who }),
    sections: [
      { h: t('Ne gönderilir'), p: t('Yazdığınız istem, sohbet geçmişi ve ajanın çizimden okuduğu bilgiler (nesne türleri, katman adları, metinler, ölçüler). Çizim dosyasının tamamı gönderilmez. Her gönderimden önce gidecek içeriğin tamamı gösterilir.') },
      { h: t('Kime ve nereye'), p: t('Seçtiğiniz sağlayıcıya: {origins}. Sağlayıcının sunucuları büyük olasılıkla Türkiye dışındadır; bu bir yurt dışına aktarımdır (KVKK md. 9).', { origins: origins || '—' }) },
      { h: t('Amaç'), p: t('Yalnız sizin istediğiniz ajan yanıtını üretmek. VoltCAD bu veriyi kendi sunucusuna göndermez ve telemetri toplamaz.') },
      { h: t('Kişisel veriler'), p: redaction
        ? t('Gönderimden önce ad, telefon, T.C. kimlik numarası, e-posta, IBAN ve antet alanları desenle aranıp yer tutucuyla değiştirilir. Desen aramasında kaçırma olabilir; önizlemeyi kontrol edin. Sağlık, din gibi özel nitelikli verileri (KVKK md. 6) çizime ve isteme yazmayın.')
        : t('Kişisel veri gizleme KAPALI. Antetlerdeki ad, telefon ve kimlik numaraları olduğu gibi gönderilebilir. Gizlemeyi ajan gizlilik ayarlarından açabilirsiniz.') },
      { h: t('Saklama'), p: t('Gönderilen verinin sağlayıcıda ne kadar saklanacağı sağlayıcının kendi koşullarına bağlıdır. Bu bilgisayarda yalnız denetim kaydı tutulur (zaman, hedef, boyut, özet; içerik yok).') },
      { h: t('Haklarınız'), p: t('Bu izni istediğiniz an geri alabilirsiniz (AJANGIZLILIK ya da GIZLILIK komutu). Geri alma, daha önce gönderilmiş veriyi sağlayıcıdan silmez; bunun için sağlayıcıya başvurun (KVKK md. 11).') },
      ...(scope ? [{ h: t('Kapsam'), p: t('Bu izin yalnız şu proje için geçerlidir: {scope}', { scope }) }] : []),
    ],
    confirm: t('Okudum. Bu proje için verinin bu sağlayıcıya (yurt dışına) gönderilmesine açık rıza veriyorum.'),
    version: CONSENT_TEXT_VERSION,
  };
}

// ---------------------------------------------------------------- ajan KVKK kaydı
/**
 * storage: {get(): object|null, set(object)} (ör. localStorage JSON); yoksa bellekte.
 * Kayıt anahtarı 'hedef|kapsam'; değer {at, version, transfer: true}.
 */
export function createAgentConsentStore(storage = null, { now = () => Date.now() } = {}) {
  let mem = {};
  const read = () => { if (!storage) return mem; try { const v = storage.get(); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
  const write = (v) => { if (!storage) { mem = v; return; } try { storage.set(v); } catch { /* depolama kapalı */ } };
  const key = (id, scope) => `${id}|${scope || ''}`;
  const listeners = new Set();
  const fire = () => { for (const fn of listeners) { try { fn(); } catch { /* yok */ } } };
  return {
    record(id, scope = '', { version = CONSENT_TEXT_VERSION } = {}) {
      const s = { ...read() };
      s[key(id, scope)] = { at: now(), version: String(version), transfer: true };
      write(s); fire();
    },
    get(id, scope = '') { const v = read()[key(id, scope)]; return v && typeof v === 'object' ? { ...v } : null; },
    /** Geçerli sürümün metnine açık rıza verilmiş mi */
    isCurrent(id, scope = '') { const v = this.get(id, scope); return !!v && v.transfer === true && v.version === CONSENT_TEXT_VERSION; },
    revoke(id, scope = null) {
      const s = { ...read() };
      for (const k of Object.keys(s)) if (scope == null ? k.startsWith(id + '|') : k === key(id, scope)) delete s[k];
      write(s); fire();
    },
    revokeAll() { write({}); fire(); },
    list() {
      return Object.entries(read()).map(([k, v]) => { const i = k.indexOf('|'); return { id: k.slice(0, i), scope: k.slice(i + 1), at: v?.at ?? null, version: v?.version ?? '', current: v?.version === CONSENT_TEXT_VERSION }; });
    },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

/**
 * Göndermeden önce: kapı rızası var ama KVKK kaydı (geçerli metin sürümü) yoksa kapı rızası geri alınır; kapı rızayı
 * yeniden sorar ve ajan diyaloğu güncel metni gösterir. Dönüş: geri alındıysa true.
 *   gateConsent: createConsentStore örneği (has / revoke), agentStore: createAgentConsentStore örneği
 */
export function ensureCurrentConsent({ gateConsent, agentStore, targetId, scope = '', cloud = true }) {
  if (!cloud || !gateConsent || !agentStore) return false;
  if (agentStore.isCurrent(targetId, scope)) return false;
  if (!gateConsent.has(targetId, scope)) return false;
  gateConsent.revoke(targetId, scope);
  return true;
}

// ---------------------------------------------------------------- önizleme modeli
const dec = new TextDecoder();
const toText = (b) => (b == null ? '' : typeof b === 'string' ? b : b instanceof Uint8Array ? dec.decode(b) : ArrayBuffer.isView(b) ? dec.decode(new Uint8Array(b.buffer, b.byteOffset, b.byteLength)) : b instanceof ArrayBuffer ? dec.decode(new Uint8Array(b)) : String(b));
const str = (v) => (typeof v === 'string' ? v : JSON.stringify(v ?? null, null, 2));

function partsText(content) {
  if (typeof content === 'string') return [{ kind: 'text', text: content }];
  if (!Array.isArray(content)) return content == null ? [] : [{ kind: 'text', text: str(content) }];
  const out = [];
  for (const b of content) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'text' || b.type === 'input_text') out.push({ kind: 'text', text: String(b.text ?? '') });
    else if (b.type === 'tool_use') out.push({ kind: 'tool_use', label: String(b.name ?? ''), text: str(b.input) });
    else if (b.type === 'tool_result') {
      const c = b.content;
      out.push({ kind: 'tool_result', label: String(b.tool_use_id ?? ''), text: typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x?.type === 'text' ? x.text : `[${x?.type}]`)).join('\n') : str(c) });
    } else if (b.type === 'image' || b.type === 'image_url') out.push({ kind: 'image', text: t('[görüntü]') });
    else out.push({ kind: String(b.type || 'other'), text: str(b) });
  }
  return out;
}

/**
 * Kapı önizleme bilgisinden (info: {target, url, method, size, sha256, bytes, summary, scope}) ajan önizleme modeli.
 * Dönüş {raw (gönderilecek gövdenin TAMAMI, kırpılmamış), bytes (bayt sayısı = info.size), json: bool, model, stream,
 *        items: [{role, kind: 'system'|'text'|'tool_use'|'tool_result'|'image', label?, text}], tools: [ad],
 *        placeholders: {'[AD_1]': n}, risks: [{kind, text}] (gizlemeden kaçmış olabilecek desenler)}
 * Anthropic Messages, OpenAI Chat Completions ve Ollama /api/chat gövdeleri tanınır; tanınmayan gövde yalnız raw olarak gösterilir.
 */
export function describeRequest(info = {}) {
  const raw = toText(info.bytes);
  const bytes = Number.isFinite(info.size) ? info.size : new TextEncoder().encode(raw).length;
  const out = { raw, bytes, json: false, model: '', stream: null, items: [], tools: [], placeholders: placeholdersIn(raw), risks: scan(raw) };
  let j = null;
  try { j = raw ? JSON.parse(raw) : null; } catch { j = null; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return out;
  out.json = true;
  out.model = typeof j.model === 'string' ? j.model : '';
  out.stream = typeof j.stream === 'boolean' ? j.stream : null;
  if (j.system != null) {
    for (const p of partsText(j.system)) out.items.push({ role: 'system', kind: 'system', text: p.text });
  }
  for (const m of Array.isArray(j.messages) ? j.messages : []) {
    if (!m || typeof m !== 'object') continue;
    const role = String(m.role ?? '');
    if (role === 'system' || role === 'developer') { for (const p of partsText(m.content)) out.items.push({ role, kind: 'system', text: p.text }); continue; }
    if (role === 'tool') { out.items.push({ role, kind: 'tool_result', label: String(m.tool_call_id ?? m.tool_name ?? ''), text: typeof m.content === 'string' ? m.content : str(m.content) }); continue; }
    for (const p of partsText(m.content)) if (p.text !== '' || p.kind !== 'text') out.items.push({ role, ...p });
    for (const c of Array.isArray(m.tool_calls) ? m.tool_calls : []) {
      const f = c?.function || {};
      out.items.push({ role, kind: 'tool_use', label: String(f.name ?? ''), text: typeof f.arguments === 'string' ? f.arguments : str(f.arguments) });
    }
  }
  for (const tl of Array.isArray(j.tools) ? j.tools : []) {
    const n = tl?.name ?? tl?.function?.name;
    if (n) out.tools.push(String(n));
  }
  return out;
}

// ---------------------------------------------------------------- gizleyen sağlayıcı sarmalayıcısı
/**
 * agent-core sağlayıcısını sarar: complete() girdisi gönderilmeden ÖNCE gizlenir, yanıt yerel olarak geri açılır.
 *   inner     provider ({complete, listModels?, ...})
 *   redactor  createRedactor örneği (oturum / proje başına; aynı değer aynı yer tutucu)
 *   enabled   bool | () => bool  (gizleme açık mı; ör. yalnız bulut sağlayıcıda)
 * Akış olayları ({type:'text_delta', text}) parça sınırında bölünmüş yer tutucuları birleştirerek geri açılır.
 */
export function createPrivateProvider(inner, { redactor, enabled = true } = {}) {
  if (!inner || typeof inner.complete !== 'function') throw new Error(t('Ajan sağlayıcısı yok'));
  const isOn = () => !!redactor && (typeof enabled === 'function' ? enabled() : enabled);
  const wrapped = Object.create(inner);
  wrapped.complete = async (req, opts = {}) => {
    if (!isOn()) return inner.complete(req, opts);
    const red = redactor.redactRequest(req);
    const rs = createStreamRestorer(redactor);
    const onEvent = opts.onEvent ? (ev) => {
      if (ev && ev.type === 'text_delta') { const text = rs.push(ev.text); if (text) opts.onEvent({ ...ev, text }); return; }
      opts.onEvent(ev);
    } : undefined;
    const r = await inner.complete(red, { ...opts, onEvent });
    if (opts.onEvent) { const tail = rs.flush(); if (tail) opts.onEvent({ type: 'text_delta', text: tail }); }
    if (!r || !Array.isArray(r.content)) return r;
    return {
      ...r,
      content: r.content.map((b) => {
        if (b?.type === 'text') return { ...b, text: redactor.restoreText(b.text) };
        if (b?.type === 'tool_use') return { ...b, input: typeof b.input === 'string' ? redactor.restoreText(b.input) : redactor.restoreValue(b.input) };
        return b;
      }),
    };
  };
  wrapped.redactor = redactor;
  wrapped.inner = inner;
  return wrapped;
}

/**
 * Sağlayıcının send() işlevini KVKK sürüm denetimiyle sarar (her gönderimden önce ensureCurrentConsent).
 *   send       taşıma bağlayıcısının döndürdüğü işlev (createGateTransport / createDesktopTransport)
 *   getScope   () → proje kapsamı
 */
export function withConsentCheck(send, { gateConsent, agentStore, targetId, getScope = () => '', cloud = true }) {
  return async (req) => {
    try { ensureCurrentConsent({ gateConsent, agentStore, targetId, scope: getScope(), cloud }); } catch { /* depolama hatası: kapı yine rıza sorar */ }
    return send(req);
  };
}
