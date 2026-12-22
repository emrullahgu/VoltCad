// Yasal metinler: sürüm, kabul kaydı, açık rıza, çerez tercihi, ödeme öncesi kapı (saf mantık, DOM yok; node --test).
// Ayrıntı: docs/features/legal.md · Arayüz: src/ext/legal.js · Metinler: docs/legal/ (TASLAK — avukat onayı gerekli)
//
// İlkeler (plan §2.5; metinler ŞABLONDUR, hukuki doğruluk avukat onayına bağlıdır):
//   - Her metin sürümlüdür (semver) ve içerik özetiyle (SHA-256) birlikte kaydedilir: hangi kullanıcının hangi metni ne zaman
//     kabul ettiği kanıtlanabilir. Kayıt YALNIZ bu cihazdadır (localStorage); sunucuya gönderim ayrı birimin işidir ve çıkış
//     kapısından (egressSend) açık rızayla yapılır.
//   - Büyük ya da küçük sürüm değişince (1.2 → 1.3, 1.x → 2.0) kabul yeniden istenir; yama sürümü (yazım düzeltmesi) yalnız
//     "güncellendi" bilgisidir.
//   - KVKK: aydınlatma metni "kabul" edilmez, okunduğu kaydedilir (md. 10); açık rıza ayrı, madde madde, varsayılan KAPALI ve
//     her an geri alınabilir (md. 5/9). Aydınlatma ile rıza aynı onay kutusunda istenmez.
//   - Çerez paneli: zorunlu dışındaki her kategori varsayılan KAPALI; "Yalnız zorunlu" ve "Tümünü kabul et" eşit ağırlıkta.
//     Politika sürümü değişince tercih yeniden sorulur.
//   - Taslak (status: taslak) ya da doldurulmamış yer tutucusu olan metinle canlı satış yapılmaz (readiness → ok:false).
import { N_ } from '../i18n.js';
import { escapeMd, splitHeadingId } from './markdown.js';

export const STATUS_DRAFT = 'taslak';
export const STATUS_FINAL = 'yururlukte';
/** Metin türleri: sözleşme (kabul), aydınlatma (okundu), rıza (madde madde), politika ve bilgi (yalnız gösterim) */
export const KINDS = Object.freeze(['contract', 'notice', 'consent', 'policy', 'info']);
/** Kabulün istendiği akışlar */
export const CONTEXTS = Object.freeze(['signup', 'checkout']);
export const KEY_ACCEPT = 'voltcad.legal.acceptance';
export const KEY_COOKIES = 'voltcad.legal.cookies';
export const HISTORY_MAX = 500;
/** Sipariş sırasında doldurulacak alanların uygulama içi görünümü */
export const ORDER_PLACEHOLDER = N_('[sipariş sırasında doldurulur]');

// ---------------------------------------------------------------- ön bilgi (front matter)
/**
 * "---\nanahtar: değer\n---\n gövde" ayrıştırma. Değerler dizgidir; virgüllü liste için listKeys kullanın.
 * Dönüş {meta, body}. Ön bilgi yoksa meta {}.
 */
export function parseFrontMatter(src, { listKeys = ['requires'] } = {}) {
  const s = String(src ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(s);
  if (!m) return { meta: {}, body: s };
  const meta = {};
  for (const line of m[1].split('\n')) {
    const k = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!k) continue;
    let v = k[2].trim().replace(/^"(.*)"$/, '$1');
    meta[k[1]] = listKeys.includes(k[1]) ? (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : []) : v;
  }
  return { meta, body: s.slice(m[0].length) };
}

// ---------------------------------------------------------------- sürüm
const VER_RE = /^(\d+)\.(\d+)\.(\d+)$/;
export function parseVersion(v) {
  const m = VER_RE.exec(String(v ?? '').trim());
  return m ? [+m[1], +m[2], +m[3]] : null;
}
export function compareVersion(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return String(a).localeCompare(String(b));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}
/** Kayıtlı sürümden güncel sürüme geçişte kabul yeniden gerekir mi (büyük ya da küçük sürüm farkı; tanınmayan biçimde her fark) */
export function needsReaccept(accepted, current) {
  if (!accepted) return true;
  const x = parseVersion(accepted), y = parseVersion(current);
  if (!x || !y) return String(accepted) !== String(current);
  return x[0] !== y[0] || x[1] !== y[1];
}

// ---------------------------------------------------------------- şablon doldurma
const VAR_RE = /\{\{\s*([a-z][\w]*(?:\.[\w]+)*)\s*\}\}/gi;
const get = (obj, path) => path.split('.').reduce((o, k) => (o && typeof o === 'object' && Object.hasOwn(o, k) ? o[k] : undefined), obj);

/**
 * {{a.b}} yer tutucularını vars'tan doldurur. skip(key) true dönen anahtarlar olduğu gibi kalır (ör. siparis.*).
 * Boş ya da tanımsız değer [DOLDURULACAK: anahtar] olur ve missing listesine girer. Değerler Markdown'a kaçışlanır.
 */
export function fillTemplate(body, vars = {}, { skip = () => false } = {}) {
  const missing = new Set();
  const text = String(body ?? '').replace(VAR_RE, (all, key) => {
    if (skip(key)) return all;
    const v = get(vars, key);
    if (v === undefined || v === null || String(v).trim() === '') { missing.add(key); return `[DOLDURULACAK: ${key}]`; }
    return escapeMd(v);
  });
  return { text, missing: [...missing].sort() };
}

/** Sipariş alanlarını doldurur (ön bilgilendirme formu, mesafeli satış). order yoksa alanlar ORDER_PLACEHOLDER olur. */
export function fillOrder(body, order = null, { placeholder = ORDER_PLACEHOLDER } = {}) {
  return String(body ?? '').replace(VAR_RE, (all, key) => {
    if (!key.startsWith('siparis.')) return all;
    const v = order ? get({ siparis: order }, key) : undefined;
    return v === undefined || v === null || String(v).trim() === '' ? escapeMd(placeholder) : escapeMd(v);
  });
}
/** Gövdede kalan sipariş alanları */
export function orderFields(body) {
  const out = new Set();
  for (const m of String(body ?? '').matchAll(VAR_RE)) if (m[1].startsWith('siparis.')) out.add(m[1].slice(8));
  return [...out].sort();
}

// ---------------------------------------------------------------- belge kümesi
/** Ham belge kaydını doğrular ve normalleştirir (üretici ve testler kullanır). Geçersizse Error. */
export function normDoc(d) {
  const id = String(d?.id || '');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error('Geçersiz belge kimliği: ' + id);
  if (!parseVersion(d.version)) throw new Error(`${id}: sürüm x.y.z olmalı (${d.version})`);
  const kind = String(d.kind || 'info');
  if (!KINDS.includes(kind)) throw new Error(`${id}: bilinmeyen tür ${kind}`);
  const requires = [].concat(d.requires || []).map(String);
  for (const r of requires) if (!CONTEXTS.includes(r)) throw new Error(`${id}: bilinmeyen akış ${r}`);
  const status = String(d.status || STATUS_DRAFT);
  if (status !== STATUS_DRAFT && status !== STATUS_FINAL) throw new Error(`${id}: durum ${STATUS_DRAFT} ya da ${STATUS_FINAL} olmalı`);
  return {
    id, lang: String(d.lang || 'tr'), title: String(d.title || id), version: String(d.version), status, kind, requires,
    effective: String(d.effective || ''), order: Number(d.order) || 0, body: String(d.body || ''), hash: String(d.hash || ''),
    missing: [].concat(d.missing || []).map(String),
  };
}

/** Dile göre belge seçimi: istenen dilde yoksa Türkçe (bağlayıcı metin) */
export function pickDocs(all, lang = 'tr') {
  const by = new Map();
  for (const d of all || []) {
    const cur = by.get(d.id);
    if (!cur || (d.lang === lang) || (cur.lang !== lang && d.lang === 'tr')) by.set(d.id, d);
  }
  return [...by.values()].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

/** Rıza belgesindeki maddeler: "## Başlık {#kimlik}" başlıkları */
export function consentItems(doc) {
  if (!doc || doc.kind !== 'consent') return [];
  const out = [];
  for (const line of String(doc.body || '').split(/\r?\n/)) {
    const m = /^#{2,3}\s+(.*)$/.exec(line);
    if (!m) continue;
    const { text, id } = splitHeadingId(m[1]);
    if (id) out.push({ id, title: text.trim() });
  }
  return out;
}

/** Canlı satışa hazırlık: taslak durum ve doldurulmamış yer tutucular. Dönüş {ok, issues:[{id, lang, kind:'draft'|'missing', key?}]} */
export function readiness(docs) {
  const issues = [];
  for (const d of docs || []) {
    if (d.status === STATUS_DRAFT) issues.push({ id: d.id, lang: d.lang, kind: 'draft' });
    for (const key of d.missing || []) issues.push({ id: d.id, lang: d.lang, kind: 'missing', key });
  }
  return { ok: issues.length === 0, issues };
}

// ---------------------------------------------------------------- kabul kaydı
const isoOf = (ms) => new Date(ms).toISOString();
function jsonState(storage) {
  let mem = null;
  return {
    read() { if (!storage) return mem; try { return storage.get(); } catch { return null; } },
    write(v) { if (!storage) { mem = v; return; } try { storage.set(v); } catch { /* depolama kapalı / dolu */ } },
  };
}

/**
 * Kabul kaydı deposu. storage: {get(), set(v)} (ör. localStorage JSON); yoksa bellek.
 * Durum: { docs: {id: {id, version, hash, at, action:'accept'|'ack', context, lang}},
 *          consents: {'belge#madde': {granted, version, hash, at}}, history: [ … ekleme sırasıyla, en çok HISTORY_MAX ] }
 */
export function createAcceptanceStore(storage = null, { now = () => Date.now() } = {}) {
  const st = jsonState(storage);
  const listeners = new Set();
  const state = () => {
    const v = st.read();
    const o = v && typeof v === 'object' ? v : {};
    return {
      docs: o.docs && typeof o.docs === 'object' ? o.docs : {},
      consents: o.consents && typeof o.consents === 'object' ? o.consents : {},
      history: Array.isArray(o.history) ? o.history : [],
    };
  };
  const save = (s) => { if (s.history.length > HISTORY_MAX) s.history = s.history.slice(-HISTORY_MAX); st.write(s); for (const fn of listeners) { try { fn(); } catch { /* dinleyici */ } } };
  const docRec = (doc, action, { context = '', lang } = {}) => ({
    id: doc.id, version: doc.version, hash: doc.hash || '', at: isoOf(now()), action, context: String(context || ''), lang: lang || doc.lang || 'tr',
  });

  const api = {
    /** Sözleşme / koşul kabulü (kind contract|policy) */
    accept(doc, opts = {}) { const s = state(); const r = docRec(doc, 'accept', opts); s.docs[doc.id] = r; s.history.push(r); save(s); return r; },
    /** Aydınlatma metninin okunduğu (kind notice; kabul DEĞİL) */
    acknowledge(doc, opts = {}) { const s = state(); const r = docRec(doc, 'ack', opts); s.docs[doc.id] = r; s.history.push(r); save(s); return r; },
    /** Rıza maddesi ver / geri al. Geri alma da tarihiyle kaydedilir. */
    setConsent(doc, itemId, granted, opts = {}) {
      const s = state();
      const key = `${doc.id}#${itemId}`;
      const r = { id: key, version: doc.version, hash: doc.hash || '', at: isoOf(now()), action: granted ? 'grant' : 'withdraw', granted: !!granted, context: String(opts.context || ''), lang: opts.lang || doc.lang || 'tr' };
      s.consents[key] = r; s.history.push(r); save(s); return r;
    },
    record(id) { return state().docs[id] || null; },
    consent(docId, itemId) { return state().consents[`${docId}#${itemId}`] || null; },
    /** Rıza maddesi şu an verili mi (rıza metni büyük/küçük sürüm değiştiyse verili sayılmaz) */
    consentGranted(doc, itemId) {
      const r = api.consent(doc.id, itemId);
      return !!(r && r.granted && !needsReaccept(r.version, doc.version));
    },
    /**
     * Belge durumu: 'none' (kayıt yok) | 'outdated' (yeniden kabul gerekir) | 'updated' (yama sürümü değişti, bilgi) | 'current'
     */
    status(doc) {
      const r = api.record(doc.id);
      if (!r) return 'none';
      if (needsReaccept(r.version, doc.version)) return 'outdated';
      return r.version === doc.version && (!doc.hash || !r.hash || r.hash === doc.hash) ? 'current' : 'updated';
    },
    history() { return state().history.slice(); },
    /** Kullanıcıya verilecek kopya (JSON dışa aktarma) */
    exportJson() { const s = state(); return JSON.stringify({ format: 'voltcad-legal-acceptance', v: 1, exportedAt: isoOf(now()), ...s }, null, 2); },
    clear() { st.write({ docs: {}, consents: {}, history: [] }); for (const fn of listeners) { try { fn(); } catch { /* dinleyici */ } } },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  return api;
}

/** Bir akışta (signup | checkout) kabul / okuma bekleyen belgeler */
export function pendingFor(context, docs, store) {
  return (docs || []).filter((d) => d.requires.includes(context) && store.status(d) !== 'current' && store.status(d) !== 'updated');
}

/**
 * Ödeme öncesi kapı (Ü6.3): checkout akışındaki bütün metinler güncel kabul edilmiş olmalı ve anında ifa edilen dijital
 * hizmette cayma hakkı istisnası (Mesafeli Sözleşmeler Yön. md. 15) için ayrı açık onay alınmış olmalı.
 * live: canlı ödeme mi (sandbox değil); canlıda taslak / eksik metinle satış yapılmaz.
 * Dönüş {ok, pending:[id], waiver:boolean, notReady:[issues]}
 */
export function checkoutGate({ docs, store, withdrawalWaiver = false, live = false }) {
  const pending = pendingFor('checkout', docs, store).map((d) => d.id);
  const notReady = live ? readiness((docs || []).filter((d) => d.requires.includes('checkout'))).issues : [];
  return { ok: !pending.length && !!withdrawalWaiver && !notReady.length, pending, waiver: !!withdrawalWaiver, notReady };
}

/**
 * Sunucuya (Ü6.1 hesap / Ü6.3 ödeme) iletilecek kabul kanıtı. Yalnız sürüm, özet ve zaman; metin ya da kişisel veri yok.
 * Gönderim bu fonksiyonun işi DEĞİLDİR: çağıran çıkış kapısından (egressSend) gönderir.
 */
export function acceptanceProof(store, docs, { ids = null } = {}) {
  const pick = (docs || []).filter((d) => !ids || ids.includes(d.id));
  const out = { format: 'voltcad-legal-proof', v: 1, docs: [], consents: [] };
  for (const d of pick) {
    const r = store.record(d.id);
    if (r) out.docs.push({ id: r.id, version: r.version, hash: r.hash, at: r.at, action: r.action, context: r.context, lang: r.lang });
    for (const it of consentItems(d)) {
      const c = store.consent(d.id, it.id);
      if (c) out.consents.push({ id: c.id, granted: c.granted, version: c.version, hash: c.hash, at: c.at });
    }
  }
  return out;
}

// ---------------------------------------------------------------- çerez tercihi
/** Çerez / yerel depolama kategorileri. 'necessary' her zaman açıktır (rıza gerekmez). */
export const COOKIE_CATEGORIES = Object.freeze([
  { id: 'necessary', required: true, label: N_('Zorunlu'), desc: N_('Uygulamanın çalışması için gerekli: dil ve ayar tercihleri, çevrimdışı önbellek, bu rıza kaydı. Kapatılamaz.') },
  { id: 'preferences', required: false, label: N_('Tercih'), desc: N_('Arayüzü sizin için kişiselleştiren isteğe bağlı kayıtlar (ör. web sitesinde son ziyaret edilen sayfa).') },
  { id: 'analytics', required: false, label: N_('Analitik'), desc: N_('Kullanım istatistikleri. VoltCAD bugün analitik toplamaz; ileride eklenirse bu izin olmadan çalışmaz.') },
  { id: 'marketing', required: false, label: N_('Pazarlama'), desc: N_('Reklam ve kampanya ölçümü. VoltCAD bugün kullanmaz; bu izin olmadan çalışmaz.') },
]);
const OPTIONAL = COOKIE_CATEGORIES.filter((c) => !c.required).map((c) => c.id);

/**
 * Çerez tercihi deposu. policyVersion: çerez politikası sürümü (büyük/küçük sürüm değişince yeniden sorulur).
 * Kayıt {v: politika sürümü, at, choices: {preferences, analytics, marketing}, method: 'reject'|'accept'|'custom'}
 */
export function createCookieStore(storage = null, { now = () => Date.now(), policyVersion = '0.0.0' } = {}) {
  const st = jsonState(storage);
  const listeners = new Set();
  const rec = () => { const v = st.read(); return v && typeof v === 'object' && v.choices ? v : null; };
  const emit = () => { for (const fn of listeners) { try { fn(); } catch { /* dinleyici */ } } };
  const write = (choices, method) => {
    const c = {};
    for (const id of OPTIONAL) c[id] = !!choices?.[id];
    const r = { v: policyVersion, at: isoOf(now()), choices: c, method };
    st.write(r); emit(); return r;
  };
  return {
    get: rec,
    /** Kullanıcı bu politika sürümü için seçim yaptı mı (yapmadıysa banner gösterilir) */
    decided() { const r = rec(); return !!r && !needsReaccept(r.v, policyVersion); },
    /** Kategori izinli mi: zorunlu her zaman; diğerleri yalnız güncel kayıtta açıkça seçildiyse */
    allowed(cat) {
      const c = COOKIE_CATEGORIES.find((x) => x.id === cat);
      if (!c) return false;
      if (c.required) return true;
      const r = rec();
      return !!r && !needsReaccept(r.v, policyVersion) && r.choices[cat] === true;
    },
    rejectAll() { return write({}, 'reject'); },
    acceptAll() { return write(Object.fromEntries(OPTIONAL.map((k) => [k, true])), 'accept'); },
    set(choices) { return write(choices, 'custom'); },
    reset() { st.write(null); emit(); },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
