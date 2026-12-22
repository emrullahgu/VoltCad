// Yasal metinler: sürüm, kabul kaydı, açık rıza, çerez tercihi, ödeme öncesi kapı (saf mantık, DOM yok; node --test).
// Ayrıntı: docs/features/legal.md · Arayüz: src/ext/legal.js · Metinler: docs/legal/ (TASLAK — avukat onayı gerekli)
//
// İlkeler (plan §2.5; metinler ŞABLONDUR, hukuki doğruluk avukat onayına bağlıdır):
//   - Her metin sürümlüdür (semver) ve içerik özetiyle (SHA-256) birlikte kaydedilir: hangi kullanıcının hangi metni ne zaman
//     kabul ettiği kanıtlanabilir. Kayıt bu cihazdadır (localStorage); hesap açma ve ödemede kanıt çıkış kapısından (egressSend)
//     hesap sunucusuna gönderilir ve orada doğrulanır (server/src/legal.js).
//   - Büyük ya da küçük sürüm değişince (1.2 → 1.3, 1.x → 2.0) kabul yeniden istenir; yama sürümü (yazım düzeltmesi) yalnız
//     "güncellendi" bilgisidir.
//   - KVKK: aydınlatma metni "kabul" edilmez, okunduğu kaydedilir (md. 10); açık rıza ayrı, madde madde, varsayılan KAPALI ve
//     her an geri alınabilir (md. 5/9). Aydınlatma ile rıza aynı onay kutusunda istenmez.
//   - Çerez paneli: zorunlu dışındaki her kategori varsayılan KAPALI; "Yalnız zorunlu" ve "Tümünü kabul et" eşit ağırlıkta.
//     Politika sürümü değişince tercih yeniden sorulur.
//   - Taslak (status: taslak), doldurulmamış yer tutucusu, açık [AVUKAT: …] kararı, geçersiz yürürlük tarihi ya da kalmış TASLAK
//     uyarısı olan metinle canlı satış yapılmaz (readiness → ok:false). Denetim bağlayıcı Türkçe aslı da kapsar.
//   - Siparişe özel metinlerin kaydı sipariş numarasını ve doldurulmuş metnin özetini (filledHash) taşır: hangi fiyat ve taraf
//     bilgisinin onaylandığı kanıtlanabilir. Sipariş alanı eksikse onay istenmez (missingOrder).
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
/** Cayma hakkı istisnası onayının (Mesafeli Sözleşmeler Yön. md. 15) Türkçe ifadesi ve bağlı olduğu metin */
export const WAIVER_TEXT = N_('Hizmetin hemen ifa edilmesini istiyorum. Anında ifa edilen dijital hizmette cayma hakkımın bulunmadığını biliyorum (Mesafeli Sözleşmeler Yönetmeliği md. 15).');
export const WAIVER_DOC = 'mesafeli-satis';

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

/** Sipariş alanının metin değeri; boş, tanımsız, sayı olmayan sayı ya da nesne ise null (eksik sayılır) */
function orderValue(order, field) {
  const v = order && typeof order === 'object' ? get(order, field) : undefined;
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : null;
  return typeof v === 'string' && v.trim() !== '' ? v : null;
}
/** Sipariş alanlarını doldurur (ön bilgilendirme formu, mesafeli satış). order yoksa alanlar ORDER_PLACEHOLDER olur. */
export function fillOrder(body, order = null, { placeholder = ORDER_PLACEHOLDER } = {}) {
  return String(body ?? '').replace(VAR_RE, (all, key) => {
    if (!key.startsWith('siparis.')) return all;
    return escapeMd(orderValue(order, key.slice(8)) ?? placeholder);
  });
}
/** Gövdede kalan sipariş alanları */
export function orderFields(body) {
  const out = new Set();
  for (const m of String(body ?? '').matchAll(VAR_RE)) if (m[1].startsWith('siparis.')) out.add(m[1].slice(8));
  return [...out].sort();
}
/** Belgelerin istediği ama siparişte boş / eksik olan alanlar (ör. ['alici.adres', 'kdv']). Boş liste: onay istenebilir. */
export function missingOrder(docs, order) {
  const need = new Set((docs || []).flatMap((d) => orderFields(d.body)));
  return [...need].filter((f) => orderValue(order, f) === null).sort();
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

/**
 * Rıza belgesindeki maddeler: "## Başlık {#kimlik}" başlıkları → [{id, title, body}]. body maddenin kendi metnidir (Markdown);
 * sonraki kimlikli ya da aynı / üst düzey başlıkta veya "---" çizgisinde biter. Rıza kutusunun yanında gösterilir.
 */
export function consentItems(doc) {
  if (!doc || doc.kind !== 'consent') return [];
  const out = [];
  let cur = null;
  for (const line of String(doc.body || '').split(/\r?\n/)) {
    const m = /^(#{1,6})\s+(.*)$/.exec(line);
    if (m) {
      const { text, id } = splitHeadingId(m[2]);
      const level = m[1].length;
      if (id && (level === 2 || level === 3)) { cur = { id, title: text.trim(), level, lines: [] }; out.push(cur); continue; }
      if (cur && (id || level <= cur.level)) cur = null;
    } else if (/^-{3,}\s*$/.test(line)) cur = null;
    if (cur) cur.lines.push(line);
  }
  return out.map(({ id, title, lines }) => ({ id, title, body: lines.join('\n').trim() }));
}

/** Karar bekleyen işaretler: [AVUKAT: …], [AVUKAT / MALİ MÜŞAVİR: …], [LAWYER …], [DOLDURULACAK: …]; "[Avukat](adres)" bağlantısı değil */
const OPEN_RE = /\[\s*(?:AVUKAT|MALİ MÜŞAVİR|LAWYER|ACCOUNTANT|DOLDURULACAK)(?![a-zçğıöşü])[^\]]*\](?!\()/g;
/** siparis.* dışında kalmış (yanlış yazılmış) {{…}} yer tutucusu */
const LEFT_RE = /\{\{(?!\s*siparis\.)[^}]*\}\}/g;
const DRAFT_RE = /(?<![\p{L}\p{N}])(?:TASLAK|TASLAKTIR|DRAFT)(?![\p{L}\p{N}])/u;
/** Gerçek YYYY-AA-GG tarihi mi (2027-02-30 değil) */
export function isIsoDate(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v ?? '').trim());
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/**
 * Canlı satışa hazırlık. Dönüş {ok, issues:[{id, lang, kind, key?}]}; kind:
 *   'draft' durum taslak · 'missing' boş şirket/hizmet alanı (key) · 'open' açık avukat / mali müşavir kararı ya da çözülmemiş
 *   yer tutucu (key: işaretin metni) · 'draftNotice' yürürlükteki metinde kalmış TASLAK uyarısı · 'effective' yürürlük tarihi
 *   YYYY-AA-GG değil (key: değer)
 */
export function readiness(docs) {
  const issues = [];
  for (const d of docs || []) {
    const add = (kind, key) => issues.push({ id: d.id, lang: d.lang, kind, ...(key === undefined ? {} : { key }) });
    const body = String(d.body || '');
    if (d.status === STATUS_DRAFT) add('draft');
    for (const key of d.missing || []) add('missing', key);
    const known = new Set((d.missing || []).map((k) => `[DOLDURULACAK: ${k}]`)); // 'missing' olarak zaten bildirildi
    for (const m of new Set([...body.matchAll(OPEN_RE), ...body.matchAll(LEFT_RE)].map((x) => x[0]))) if (!known.has(m)) add('open', m);
    if (d.status !== STATUS_DRAFT && DRAFT_RE.test(body)) add('draftNotice');
    if (!isIsoDate(d.effective)) add('effective', String(d.effective || ''));
  }
  return { ok: issues.length === 0, issues };
}

// ---------------------------------------------------------------- kabul kaydı
const isoOf = (ms) => new Date(ms).toISOString();
function jsonState(storage) {
  let mem = null;
  let useMem = !storage; // yazma başarısızsa oturum boyunca bellekteki durum geçerlidir (kayıt sessizce kaybolmaz)
  return {
    read() { if (useMem) return mem; try { return storage.get(); } catch { return null; } },
    /** Kalıcı yazıldıysa true; depolama kapalı / doluysa bellekte tutulur ve false döner (sonraki yazma yeniden dener) */
    write(v) {
      if (!storage) { mem = v; return true; }
      try { storage.set(v); mem = null; useMem = false; return true; } catch { mem = v; useMem = true; return false; }
    },
    persisted: () => !storage || !useMem,
  };
}

/** Kayda eklenen kanıt alanları (yalnız dolu olanlar): bkz. createAcceptanceStore */
const EVIDENCE = ['order', 'filledHash', 'trHash', 'trFilledHash', 'trTextHash'];
const evidence = (o) => Object.fromEntries(EVIDENCE.filter((k) => o?.[k]).map((k) => [k, String(o[k])]));

/**
 * Kabul kaydı deposu. storage: {get(), set(v)} (ör. localStorage JSON; set yazamazsa hata atmalı); yoksa bellek.
 * Durum: { docs: {id: {id, version, hash, at, action:'accept'|'ack', context, lang, …kanıt}},
 *          consents: {'belge#madde': {granted, version, hash, at, …}}, waiver: cayma istisnası onayı | null,
 *          history: [ … ekleme sırasıyla, en çok HISTORY_MAX ] }
 * Kanıt alanları: order (sipariş no), filledHash (gösterilen, sipariş alanları doldurulmuş metnin SHA-256'sı),
 * trHash / trFilledHash (çeviri gösterildiyse bağlayıcı Türkçe aslın şablon ve doldurulmuş özetleri), trTextHash (cayma ifadesi
 * çeviriyle gösterildiyse, yanında gösterilen Türkçe ifadenin özeti).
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
      waiver: o.waiver && typeof o.waiver === 'object' ? o.waiver : null,
      history: Array.isArray(o.history) ? o.history : [],
    };
  };
  const save = (s) => { if (s.history.length > HISTORY_MAX) s.history = s.history.slice(-HISTORY_MAX); st.write(s); for (const fn of listeners) { try { fn(); } catch { /* dinleyici */ } } };
  const docRec = (doc, action, { context = '', lang, ...ev } = {}) => ({
    id: doc.id, version: doc.version, hash: doc.hash || '', at: isoOf(now()), action, context: String(context || ''), lang: lang || doc.lang || 'tr', ...evidence(ev),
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
      const r = { id: key, version: doc.version, hash: doc.hash || '', at: isoOf(now()), action: granted ? 'grant' : 'withdraw', granted: !!granted, context: String(opts.context || ''), lang: opts.lang || doc.lang || 'tr', ...evidence(opts) };
      s.consents[key] = r; s.history.push(r); save(s); return r;
    },
    /**
     * Cayma hakkı istisnası onayı (md. 15). doc: bağlı sözleşme (WAIVER_DOC); opts: {text: gösterilen ifade, textHash: ifadenin
     * SHA-256'sı, order, context, lang, …kanıt}. İfade de kayda girer (kişisel veri içermez).
     */
    waive(doc, { text = '', textHash = '', ...opts } = {}) {
      const s = state();
      const r = { ...docRec(doc, 'waiver', opts), text: String(text), textHash: String(textHash) };
      s.waiver = r; s.history.push(r); save(s); return r;
    },
    waiver() { return state().waiver; },
    /** Son kayıt kalıcı depoya yazıldı mı (false: yalnız bu oturumda, bellekte) */
    persisted() { return st.persisted(); },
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
      // çevirinin özeti her zaman farklıdır: yalnız aynı dilin özetleri karşılaştırılır (Türkçe asıl için trHash da olur)
      const h = r.lang === doc.lang ? r.hash : doc.lang === 'tr' ? r.trHash : null;
      return r.version === doc.version && (!doc.hash || !h || h === doc.hash) ? 'current' : 'updated';
    },
    history() { return state().history.slice(); },
    /** Kullanıcıya verilecek kopya (JSON dışa aktarma) */
    exportJson() { const s = state(); return JSON.stringify({ format: 'voltcad-legal-acceptance', v: 1, exportedAt: isoOf(now()), ...s }, null, 2); },
    clear() { st.write({ docs: {}, consents: {}, waiver: null, history: [] }); for (const fn of listeners) { try { fn(); } catch { /* dinleyici */ } } },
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
 * order: sipariş alanları; metinlerin istediği alan eksikse kapı kapalıdır ve siparişe özel metnin kaydı bu siparişe
 * (order.no) ait olmalıdır. live: canlı ödeme mi (sandbox değil); canlıda taslak / eksik metinle satış yapılmaz.
 * bindingDocs: docs çeviri ise Türkçe asıllar (canlıda onlar da hazır olmalı).
 * Dönüş {ok, pending:[id], waiver:boolean, notReady:[issues], missingOrder:[alan]}
 */
export function checkoutGate({ docs, store, order = null, withdrawalWaiver = false, live = false, bindingDocs = [] }) {
  const flow = (docs || []).filter((d) => d.requires.includes('checkout'));
  const missing = missingOrder(flow, order);
  const no = orderValue(order, 'no');
  const stale = pendingFor('checkout', flow, store);
  const pending = flow.filter((d) => stale.includes(d) || (no && orderFields(d.body).length && store.record(d.id)?.order !== no)).map((d) => d.id);
  const notReady = live ? liveReadiness(flow, bindingDocs).issues : [];
  return { ok: !pending.length && !!withdrawalWaiver && !notReady.length && !missing.length, pending, waiver: !!withdrawalWaiver, notReady, missingOrder: missing };
}

/**
 * Canlı akış için hazırlık: gösterilen metinler ve bağlayıcı Türkçe asılları (all: bütün dillerdeki belgeler).
 * Çevirinin Türkçe aslı all içinde yoksa 'binding' sorunu bildirilir.
 */
export function liveReadiness(shown, all = []) {
  const set = new Map();
  const issues = [];
  for (const d of shown || []) {
    set.set(d.lang + '/' + d.id, d);
    if (d.lang === 'tr') continue;
    const tr = (all || []).find((x) => x.id === d.id && x.lang === 'tr');
    if (tr) set.set('tr/' + d.id, tr); else issues.push({ id: d.id, lang: 'tr', kind: 'binding' });
  }
  issues.push(...readiness([...set.values()]).issues);
  return { ok: issues.length === 0, issues };
}

/**
 * Sunucuya (Ü6.1 hesap / Ü6.3 ödeme) iletilecek kabul kanıtı. Yalnız sürüm, özet, zaman ve sipariş no; metin ya da ad, adres gibi
 * sipariş alanı yok. Sunucu filledHash'i aynı şablon ve siparişle (fillOrder → SHA-256) yeniden hesaplayıp karşılaştırabilir.
 * Gönderim bu fonksiyonun işi DEĞİLDİR: çağıran çıkış kapısından (egressSend) gönderir.
 */
export function acceptanceProof(store, docs, { ids = null } = {}) {
  const pick = (docs || []).filter((d) => !ids || ids.includes(d.id));
  const out = { format: 'voltcad-legal-proof', v: 1, docs: [], consents: [] };
  for (const d of pick) {
    const r = store.record(d.id);
    if (r) out.docs.push({ id: r.id, version: r.version, hash: r.hash, at: r.at, action: r.action, context: r.context, lang: r.lang, ...evidence(r) });
    for (const it of consentItems(d)) {
      const c = store.consent(d.id, it.id);
      if (c) out.consents.push({ id: c.id, granted: c.granted, version: c.version, hash: c.hash, at: c.at, lang: c.lang || 'tr', ...evidence(c) });
    }
  }
  const w = store.waiver?.();
  if (w && pick.some((d) => d.id === w.id)) out.withdrawalWaiver = { doc: w.id, version: w.version, hash: w.hash, at: w.at, lang: w.lang, textHash: w.textHash, ...evidence(w) };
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
