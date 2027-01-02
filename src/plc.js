// PLC modeli, adres şablonları, otomatik adresleme, atama listesi ve dışa aktarma — saf mantık, DOM yok.
// Arayüz: src/ext/plc.js (PLC, PLCKART, PLCATA, PLCLISTE, PLCADRES, PLCCIZ, PLCDISA) · Kurallar: src/rules/plc.js ·
// I/O sayımı: src/plcsize.js · DXF: src/plcdxf.js · Belge: docs/features/plc.md · Testler: tests/plc*.test.js
//
// Veri modeli (model belgesinde doc.vcPlc; .vcad "plc" yerel kancası ve DXF "VOLTCAD_PLC" XRECORD'u ile saklanır):
//   {v, template, templates: [kullanıcı şablonları], settings: {spareMin, nameTpl}, stations[], cards[], points[]}
//   İstasyon {uid, name, dt: '-A1', loc: '+S1', template: '' (boş = proje şablonu), parent: uid | '' (uzak G/Ç: üst
//            istasyonun adres alanını paylaşır), bus, comment}
//   Kart     {uid, station, rack, slot, kind: DI|DO|DIO|AI|AO|CPU|PS|CP, channels, sigType, start: birim no | null (otomatik), startQ: DIO kartının
//            çıkış alanı başlangıcı (boşsa start),
//            partId, dt, comment, chCurrent [A], groupCurrent [A]}
//   Nokta    {uid, card, ch, dir: 'I'|'Q' (yalnız DIO kartında), symbol, dataType, comment, commentEn, device (tam DT,
//            "=AYD+TP1-K1"), fnUid (bağlı işlevin UID'si), terminal, core (2c-11 gelince doldurulur), spare, addr (elle
//            adres; boş = otomatik), sigType, current [A]}
// Adres söz dizimi IEC 61131-3:2013 madde 6.5.5 "doğrudan temsil edilen değişkenler": % + konum öneki (I giriş, Q çıkış,
// M bellek) + isteğe bağlı boyut öneki (X bit, B bayt, W sözcük, D çift sözcük, L uzun sözcük) + noktalarla ayrılmış
// hiyerarşik adres. Hiyerarşik alanların anlamı uygulamaya bırakılmıştır; şablonlar (data/plc-addr/*.json) bu anlamı
// nötr adlarla tanımlar. Standart metni kopyalanmamıştır; yalnız söz dizimi uygulanır.
import BYTE_BIT from '../data/plc-addr/byte-bit.json' with { type: 'json' };
import IEC_X from '../data/plc-addr/iec-x.json' with { type: 'json' };
import WORD_CH from '../data/plc-addr/word-ch.json' with { type: 'json' };
import RACK_SLOT from '../data/plc-addr/rack-slot.json' with { type: 'json' };
import { collectDevices } from './devtag.js';
import { collectFunctions } from './devices.js';
import { newUid, validUid } from './uid.js';
import { natural } from './refdes.js';
import { toCsv } from './xlsx.js';
import { t, tOut, N_, numLocale } from './i18n.js';

export const PLC_VERSION = 1;
export const LIMITS = { stations: 64, cards: 2000, points: 20000, channels: 256, text: 200, templates: 20 };

/** Kart türleri: io 'digital' | 'analog' | null (adres kullanmaz); areas: kapladığı adres alanları (I giriş, Q çıkış) */
export const CARD_KINDS = {
  DI: { label: t('Sayısal giriş'), io: 'digital', areas: ['I'] },
  DO: { label: t('Sayısal çıkış'), io: 'digital', areas: ['Q'] },
  DIO: { label: t('Sayısal giriş/çıkış'), io: 'digital', areas: ['I', 'Q'] },
  AI: { label: t('Analog giriş'), io: 'analog', areas: ['I'] },
  AO: { label: t('Analog çıkış'), io: 'analog', areas: ['Q'] },
  CPU: { label: t('İşlemci'), io: null, areas: [] },
  PS: { label: t('Güç kaynağı'), io: null, areas: [] },
  CP: { label: t('Haberleşme'), io: null, areas: [] },
};
export const KIND_KEYS = Object.keys(CARD_KINDS);
export const IO_KINDS = ['DI', 'DO', 'AI', 'AO'];
/** Sinyal türleri ve uygun oldukları kart sınıfı */
export const SIG_TYPES = { '24VDC': 'digital', '230VAC': 'digital', '4-20mA': 'analog', '0-10V': 'analog', PT100: 'analog' };
/** IEC 61131-3 temel veri tipleri → bit genişliği (madde 6.4.2'deki temel tiplerin bir alt kümesi) */
export const DATA_TYPES = { BOOL: 1, BYTE: 8, WORD: 16, DWORD: 32, LWORD: 64, SINT: 8, USINT: 8, INT: 16, UINT: 16, DINT: 32, UDINT: 32, LINT: 64, ULINT: 64, REAL: 32, LREAL: 64 };
/** Doğrudan adres boyut önekleri → bit */
export const SIZE_BITS = { X: 1, B: 8, W: 16, D: 32, L: 64 };
/** IEC 61131-3 anahtar sözcükleri (tanımlayıcı olarak kullanılamaz; tam liste değil, sık çakışanlar) */
export const KEYWORDS = new Set(('BOOL BYTE WORD DWORD LWORD SINT INT DINT LINT USINT UINT UDINT ULINT REAL LREAL TIME DATE TOD DT STRING WSTRING ' +
  'IF THEN ELSE ELSIF END_IF CASE OF END_CASE FOR TO BY DO END_FOR WHILE END_WHILE REPEAT UNTIL END_REPEAT EXIT RETURN CONTINUE ' +
  'VAR VAR_INPUT VAR_OUTPUT VAR_IN_OUT VAR_GLOBAL VAR_EXTERNAL VAR_TEMP VAR_ACCESS VAR_CONFIG END_VAR CONSTANT RETAIN NON_RETAIN AT ' +
  'FUNCTION END_FUNCTION FUNCTION_BLOCK END_FUNCTION_BLOCK PROGRAM END_PROGRAM CONFIGURATION END_CONFIGURATION RESOURCE END_RESOURCE ' +
  'TASK WITH ON TYPE END_TYPE STRUCT END_STRUCT ARRAY POINTER REF_TO AND OR XOR NOT MOD TRUE FALSE NULL THIS SUPER CLASS END_CLASS ' +
  'METHOD END_METHOD INTERFACE END_INTERFACE NAMESPACE END_NAMESPACE').split(' '));

// ---------------------------------------------------------------- yardımcılar

const str = (v, n = LIMITS.text) => (v == null ? '' : String(v)).slice(0, n);
const int = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const numOrNull = (v) => { if (v === '' || v == null) return null; const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) && n >= 0 ? n : null; };
const TR = { ç: 'c', Ç: 'C', ğ: 'g', Ğ: 'G', ı: 'i', İ: 'I', ö: 'o', Ö: 'O', ş: 's', Ş: 'S', ü: 'u', Ü: 'U', â: 'a', Â: 'A', î: 'i', Î: 'I', û: 'u', Û: 'U' };
/** Metni IEC 61131-3 tanımlayıcısına çevirir (Türkçe harfler sadeleşir, geçersiz karakterler '_', ardışık '_' teklenir) */
export function sanitizeIdent(s) {
  let t = String(s ?? '').replace(/[çÇğĞıİöÖşŞüÜâÂîÎûÛ]/g, (c) => TR[c]).normalize('NFKD').replace(/[̀-ͯ]/g, '');
  t = t.replace(/[^A-Za-z0-9_]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  if (!t) return '';
  if (/^\d/.test(t)) t = '_' + t;
  if (KEYWORDS.has(t.toUpperCase())) t += '_1';
  return t.slice(0, 64);
}
/**
 * IEC 61131-3 tanımlayıcı denetimi (madde 6.1.2'deki kurala kendi ifademizle: harf ya da alt çizgiyle başlar; harf, rakam,
 * alt çizgi içerir; ardışık iki alt çizgi ve sonda alt çizgi olmaz; anahtar sözcük olamaz). Büyük/küçük harf duyarsızdır.
 * @returns {string|null} gerekçe ya da null (geçerli)
 */
export function identProblem(s) {
  const v = String(s ?? '');
  if (!v) return t('boş');
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(v)) return t('yalnız harf (ASCII), rakam ve alt çizgi; rakamla başlamaz');
  if (v.includes('__')) return t('ardışık iki alt çizgi');
  if (v.endsWith('_')) return t('alt çizgiyle biter');
  if (v === '_') return t('yalnız alt çizgi');
  if (KEYWORDS.has(v.toUpperCase())) return t('anahtar sözcük');
  return null;
}

// ---------------------------------------------------------------- şablonlar

export const BUILTIN_TEMPLATES = [BYTE_BIT, IEC_X, WORD_CH, RACK_SLOT].map((t) => Object.freeze(normalizeTemplate(t)));
export const DEFAULT_TEMPLATE = 'byte-bit';

/** Şablonu doğrular → hata listesi */
export function validateTemplate(tp) {
  const e = [];
  if (!tp || typeof tp !== 'object') return [t('şablon nesne değil')];
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(String(tp.id ?? ''))) e.push(t('id geçersiz'));
  if (!['linear', 'slot'].includes(tp.mode ?? 'linear')) e.push(t('mode linear | slot olmalı'));
  for (const k of ['digital', 'analog']) {
    const c = tp[k];
    if (!c || typeof c.format !== 'string' || !c.format.startsWith('%') || c.format.length > 40) { e.push(t('{k}.format % ile başlamalı', { k })); continue; }
    if ((tp.mode ?? 'linear') === 'linear') {
      if (![1, 8, 16, 32].includes(+c.unitBits)) e.push(t('{k}.unitBits 1, 8, 16 ya da 32', { k }));
      if (!/\{U\}/.test(c.format)) e.push(t('{k}.format {U} içermeli', { k, U: '{U}' }));
      if (k === 'digital' && !/\{B2?\}/.test(c.format) && +c.unitBits !== 1) e.push(t('digital.format {B} içermeli', { B: '{B}' }));
    } else if (!/\{S\}/.test(c.format) || !/\{C\}/.test(c.format)) e.push(t('{k}.format {S} ve {C} içermeli', { k, S: '{S}', C: '{C}' }));
  }
  if (tp.analog && tp.analog.chBits != null && ![8, 16, 32].includes(+tp.analog.chBits)) e.push(t('analog.chBits 8, 16 ya da 32'));
  return e;
}
/** Şablonu varsayılanlarla tamamlar (geçersiz alanlar düzeltilir) */
export function normalizeTemplate(tp) {
  const o = tp && typeof tp === 'object' ? tp : {};
  const mode = o.mode === 'slot' ? 'slot' : 'linear';
  const dg = o.digital || {}, an = o.analog || {};
  const start = {};
  for (const k of IO_KINDS) start[k] = int(o.start?.[k], 0, 65535, 0);
  return {
    id: str(o.id, 40) || 'sablon', name: str(o.name, 80) || str(o.id, 40) || t('Şablon'), desc: str(o.desc, 400), source: str(o.source, 200), mode,
    digital: { unitBits: [1, 8, 16, 32].includes(+dg.unitBits) ? +dg.unitBits : 8, format: typeof dg.format === 'string' && dg.format.startsWith('%') ? dg.format.slice(0, 40) : '%{A}{U}.{B}' },
    analog: {
      unitBits: [8, 16, 32].includes(+an.unitBits) ? +an.unitBits : 8, chBits: [8, 16, 32].includes(+an.chBits) ? +an.chBits : 16,
      format: typeof an.format === 'string' && an.format.startsWith('%') ? an.format.slice(0, 40) : '%{A}W{U}',
    },
    start,
    dataTypes: { digital: DATA_TYPES[o.dataTypes?.digital] ? o.dataTypes.digital : 'BOOL', analog: DATA_TYPES[o.dataTypes?.analog] ? o.dataTypes.analog : 'INT' },
    ...(o.user ? { user: true } : {}),
  };
}
/** Modelde geçerli şablonlar (kullanıcı şablonları aynı kimlikli yerleşiği gölgeler) */
export function templates(model) {
  const m = new Map(BUILTIN_TEMPLATES.map((t) => [t.id, t]));
  for (const t of model?.templates || []) m.set(t.id, t);
  return [...m.values()];
}
export function templateById(model, id) {
  return templates(model).find((t) => t.id === id) || null;
}
/** İstasyonun şablonu (istasyon → kök istasyon → proje → varsayılan) */
export function templateOf(model, station) {
  const root = station ? rootStation(model, station) : null;
  for (const id of [root?.template, station?.template, model?.template, DEFAULT_TEMPLATE]) {
    if (!id) continue;
    const t = templateById(model, id);
    if (t) return t;
  }
  return BUILTIN_TEMPLATES[0];
}

// ---------------------------------------------------------------- model

export function emptyModel() {
  return { v: PLC_VERSION, template: DEFAULT_TEMPLATE, templates: [], settings: { spareMin: 10, nameTpl: '{DT}_{S}' }, stations: [], cards: [], points: [] };
}
export const isEmptyModel = (m) => !m || (!m.stations?.length && !m.cards?.length && !m.points?.length && !m.templates?.length);

const uidOr = (u, used) => { let x = validUid(u) && !used.has(u) ? u : newUid(); used.add(x); return x; };

/** Ham veriyi (JSON, DXF, eski sürüm) güvenli modele çevirir; geçersiz başvurular atılır */
export function normalizeModel(o) {
  const src = o && typeof o === 'object' ? o : {};
  const m = emptyModel();
  m.template = str(src.template, 40) || DEFAULT_TEMPLATE;
  m.settings.spareMin = int(src.settings?.spareMin, 0, 100, 10);
  m.settings.nameTpl = str(src.settings?.nameTpl, 60) || '{DT}_{S}';
  for (const t of (Array.isArray(src.templates) ? src.templates : []).slice(0, LIMITS.templates)) {
    if (!validateTemplate(t).length) m.templates.push({ ...normalizeTemplate(t), user: true });
  }
  const used = new Set();
  for (const s of (Array.isArray(src.stations) ? src.stations : []).slice(0, LIMITS.stations)) {
    if (!s || typeof s !== 'object') continue;
    m.stations.push({
      uid: uidOr(s.uid, used), name: str(s.name, 40) || `PLC${m.stations.length + 1}`, dt: str(s.dt, 80), loc: str(s.loc, 80),
      template: str(s.template, 40), parent: str(s.parent, 64), bus: str(s.bus, 80), comment: str(s.comment),
    });
  }
  const st = new Set(m.stations.map((s) => s.uid));
  for (const s of m.stations) if (s.parent && (!st.has(s.parent) || s.parent === s.uid)) s.parent = '';
  for (const s of m.stations) { // döngüleri kır (A → B → A)
    const seen = new Set([s.uid]);
    for (let cur = s; cur?.parent;) { if (seen.has(cur.parent)) { s.parent = ''; break; } seen.add(cur.parent); cur = m.stations.find((x) => x.uid === cur.parent); }
  }
  for (const c of (Array.isArray(src.cards) ? src.cards : []).slice(0, LIMITS.cards)) {
    if (!c || typeof c !== 'object' || !st.has(c.station)) continue;
    const kind = CARD_KINDS[String(c.kind ?? '').toUpperCase()] ? String(c.kind).toUpperCase() : 'DI';
    const io = CARD_KINDS[kind].io;
    m.cards.push({
      uid: uidOr(c.uid, used), station: c.station, rack: int(c.rack, 0, 999, 0), slot: int(c.slot, 0, 999, 0), kind,
      channels: io ? int(c.channels, 0, LIMITS.channels, kind.startsWith('A') ? 8 : 16) : 0,
      sigType: SIG_TYPES[c.sigType] ? c.sigType : '', start: c.start === '' || c.start == null ? null : int(c.start, 0, 1 << 20, null),
      startQ: kind !== 'DIO' || c.startQ === '' || c.startQ == null ? null : int(c.startQ, 0, 1 << 20, null),
      partId: str(c.partId, 120), dt: str(c.dt, 80), comment: str(c.comment), chCurrent: numOrNull(c.chCurrent), groupCurrent: numOrNull(c.groupCurrent),
    });
  }
  const cards = new Map(m.cards.map((c) => [c.uid, c]));
  const seen = new Set();
  for (const p of (Array.isArray(src.points) ? src.points : []).slice(0, LIMITS.points)) {
    if (!p || typeof p !== 'object') continue;
    const c = cards.get(p.card);
    if (!c) continue;
    const ch = int(p.ch, 0, LIMITS.channels - 1, 0);
    const dir = c.kind === 'DIO' ? (p.dir === 'Q' ? 'Q' : 'I') : null;
    const key = `${c.uid}|${ch}`; // kanal başına tek nokta (DIO kanalı da tek yönlüdür: I ya da Q)
    if (seen.has(key)) continue;
    seen.add(key);
    m.points.push({
      uid: uidOr(p.uid, used), card: c.uid, ch, dir, symbol: str(p.symbol, 64), dataType: DATA_TYPES[String(p.dataType ?? '').toUpperCase()] ? String(p.dataType).toUpperCase() : '',
      comment: str(p.comment), commentEn: str(p.commentEn), device: str(p.device, 120), fnUid: validUid(p.fnUid) ? p.fnUid : '', terminal: str(p.terminal, 40),
      core: str(p.core, 40), spare: !!p.spare, addr: str(p.addr, 40).trim(), sigType: SIG_TYPES[p.sigType] ? p.sigType : '', current: numOrNull(p.current),
    });
  }
  return m;
}
/** Boş nokta (yalnız konum) — kaydedilmez */
/** Saklanmaya değer mi: boş nokta atılır; yalnız yönü Q olan DIO kanalı (yön bilgisi) tutulur */
export const pointKeep = (c, p) => !pointIsEmpty(p) || (c?.kind === 'DIO' && p.dir === 'Q');
export const pointIsEmpty = (p) => !p.symbol && !p.comment && !p.commentEn && !p.device && !p.fnUid && !p.terminal && !p.core && !p.spare && !p.addr && !p.dataType && !p.sigType && p.current == null;

export const stationByUid = (m, uid) => m.stations.find((s) => s.uid === uid) || null;
export const cardByUid = (m, uid) => m.cards.find((c) => c.uid === uid) || null;
/** Uzak G/Ç zincirinin kökü (döngüye karşı korumalı) */
export function rootStation(m, s) {
  let cur = s;
  const seen = new Set();
  while (cur?.parent && !seen.has(cur.uid)) { seen.add(cur.uid); const p = stationByUid(m, cur.parent); if (!p) break; cur = p; }
  return cur;
}
/** Kart sıralaması: istasyon sırası → raf → yuva → kimlik */
export function cardOrder(m) {
  const si = new Map(m.stations.map((s, i) => [s.uid, i]));
  return (a, b) => (si.get(a.station) ?? 1e9) - (si.get(b.station) ?? 1e9) || a.rack - b.rack || a.slot - b.slot || natural(a.uid, b.uid);
}
/** Kartın etiketi: "A1 R0.S2 DI16" */
export function cardLabel(m, c) {
  const s = stationByUid(m, c.station);
  return `${s?.name || '?'} R${c.rack}.S${c.slot} ${c.kind}${CARD_KINDS[c.kind].io ? c.channels : ''}`;
}
/** Noktanın yönü: I | Q */
export const pointDir = (c, p) => (c.kind === 'DIO' ? (p?.dir === 'Q' ? 'Q' : 'I') : CARD_KINDS[c.kind]?.areas[0] || null);
/** Kart türü + yön → mantıksal G/Ç türü (DIO kartında yönden) */
export const ioKindOf = (c, dir) => (c.kind === 'DIO' ? (dir === 'Q' ? 'DO' : 'DI') : c.kind);

// ---------------------------------------------------------------- değişiklik (değişmez kopya)

export const cloneModel = (m) => normalizeModel(JSON.parse(JSON.stringify(m || emptyModel())));

export function addStation(m, s = {}) {
  const n = cloneModel(m);
  const name = s.name || `A${n.stations.length + 1}`;
  n.stations.push({ uid: newUid(), name, dt: s.dt ?? `-${name}`, loc: s.loc || '', template: s.template || '', parent: s.parent || '', bus: s.bus || '', comment: s.comment || '' });
  return normalizeModel(n);
}
export function updateStation(m, uid, patch) {
  const n = cloneModel(m);
  const s = stationByUid(n, uid);
  if (s) Object.assign(s, patch, { uid });
  return normalizeModel(n);
}
export function removeStation(m, uid) {
  const n = cloneModel(m);
  const cards = new Set(n.cards.filter((c) => c.station === uid).map((c) => c.uid));
  n.stations = n.stations.filter((s) => s.uid !== uid);
  for (const s of n.stations) if (s.parent === uid) s.parent = '';
  n.cards = n.cards.filter((c) => !cards.has(c.uid));
  n.points = n.points.filter((p) => !cards.has(p.card));
  return normalizeModel(n);
}
/** Kart ekler; yuva verilmezse rafın sıradaki boş yuvası */
export function addCard(m, station, c = {}) {
  const n = cloneModel(m);
  const rack = int(c.rack, 0, 999, 0);
  const slot = c.slot != null ? int(c.slot, 0, 999, 0) : Math.max(0, ...n.cards.filter((x) => x.station === station && x.rack === rack).map((x) => x.slot + 1));
  const kind = CARD_KINDS[c.kind] ? c.kind : 'DI';
  n.cards.push({ uid: newUid(), station, rack, slot, kind, channels: c.channels ?? (kind.startsWith('A') ? 8 : 16), sigType: c.sigType ?? (CARD_KINDS[kind].io === 'analog' ? '4-20mA' : CARD_KINDS[kind].io ? '24VDC' : ''), start: c.start ?? null, startQ: c.startQ ?? null, partId: c.partId || '', dt: c.dt || '', comment: c.comment || '', chCurrent: c.chCurrent ?? null, groupCurrent: c.groupCurrent ?? null });
  return normalizeModel(n);
}
export function updateCard(m, uid, patch) {
  const n = cloneModel(m);
  const c = cardByUid(n, uid);
  if (c) Object.assign(c, patch, { uid });
  const out = normalizeModel(n);
  // kanal sayısı azaldıysa aralık dışı noktalar silinmez (kural PLC.CHANNEL bildirir) — veri kaybı olmasın
  return out;
}
export function removeCard(m, uid) {
  const n = cloneModel(m);
  n.cards = n.cards.filter((c) => c.uid !== uid);
  n.points = n.points.filter((p) => p.card !== uid);
  return normalizeModel(n);
}
/** Kanaldaki noktayı bulur (DIO: yönden bağımsız — kanal tek yönlüdür) */
export function pointAt(m, cardUid, ch) {
  return m.points.find((p) => p.card === cardUid && p.ch === ch) || null;
}
/**
 * Kanal noktasını oluşturur / günceller; yama sonrası boşsa siler.
 * @param {{card, ch}} at  @param {object} patch  (dir: DIO kartında yön)
 */
export function setPoint(m, at, patch) {
  const n = cloneModel(m);
  let p = n.points.find((x) => x.card === at.card && x.ch === at.ch);
  if (!p) { if (!cardByUid(n, at.card)) return n; p = { uid: newUid(), card: at.card, ch: at.ch, dir: null, symbol: '', dataType: '', comment: '', commentEn: '', device: '', fnUid: '', terminal: '', core: '', spare: false, addr: '', sigType: '', current: null }; n.points.push(p); }
  Object.assign(p, patch, { uid: p.uid, card: p.card, ch: p.ch });
  if (!pointKeep(cardByUid(n, p.card), p)) n.points = n.points.filter((x) => x !== p);
  return normalizeModel(n);
}

// ---------------------------------------------------------------- adresleme

const ceilTo = (v, a) => Math.ceil(v / a) * a;
/** Kartın bir alanda kapladığı bit sayısı */
export function cardBits(c, tpl) {
  const io = CARD_KINDS[c.kind]?.io;
  if (!io || !c.channels) return 0;
  if (io === 'digital') return ceilTo(c.channels, tpl.digital.unitBits);
  return c.channels * tpl.analog.chBits;
}
const alignOf = (io, tpl) => (io === 'digital' ? tpl.digital.unitBits : Math.max(tpl.analog.unitBits, tpl.analog.chBits));
const unitBitsOf = (io, tpl) => (io === 'digital' ? tpl.digital.unitBits : tpl.analog.unitBits);
const startKind = (c, area) => (c.kind === 'DIO' ? (area === 'I' ? 'DI' : 'DO') : c.kind);

/**
 * Adres dağıtımı (IEC 61131-3 madde 6.5.5 doğrudan temsil). Her adres alanı (istasyon + uzak G/Ç alt istasyonları) ve
 * her konum (I / Q) için kartlar raf/yuva sırasıyla dizilir: önce sabit başlangıçlı kartlar (card.start), sonra
 * otomatikler sınıflarının (sayısal / analog) son kartının ardından, hizalanmış ilk boş aralığa yerleşir.
 * Bit uzayı ortaktır: bayt-bit şablonunda %IW64, %I64.0 … %I65.7 ile aynı bitlerdir (çakışma denetimi buna göre).
 * @returns {{cards: Map<uid, {tpl, space, areas: {I?: {from, to, unit}, Q?: …}, fixed}>, conflicts: object[], spaces: Map}}
 *   conflicts: {kind: 'overlap'|'slot', a: kartUid, b: kartUid, area, space}
 */
export function allocate(m) {
  const out = new Map(), conflicts = [], spaces = new Map();
  for (const s of m.stations) {
    const r = rootStation(m, s);
    if (!spaces.has(r.uid)) spaces.set(r.uid, []);
    spaces.get(r.uid).push(s.uid);
  }
  const ord = cardOrder(m);
  for (const [space, sts] of spaces) {
    const root = stationByUid(m, space);
    const tpl = templateOf(m, root);
    const set = new Set(sts);
    const cards = m.cards.filter((c) => set.has(c.station) && CARD_KINDS[c.kind].io && c.channels > 0).sort(ord);
    if (tpl.mode === 'slot') {
      const pos = new Map();
      for (const c of cards) {
        const k = `${c.rack}.${c.slot}`;
        if (pos.has(k)) conflicts.push({ kind: 'slot', a: pos.get(k), b: c.uid, area: null, space });
        else pos.set(k, c.uid);
        const areas = {};
        for (const a of CARD_KINDS[c.kind].areas) areas[a] = { from: 0, to: cardBits(c, tpl), unit: null };
        out.set(c.uid, { tpl, space, areas, fixed: false });
      }
      continue;
    }
    const occ = { I: [], Q: [] };
    const place = (c, area, from, len) => {
      for (const o of occ[area]) if (from < o.to && o.from < from + len) conflicts.push({ kind: 'overlap', a: o.uid, b: c.uid, area, space });
      occ[area].push({ from, to: from + len, uid: c.uid });
    };
    const rec = (c) => { if (!out.has(c.uid)) out.set(c.uid, { tpl, space, areas: {}, fixed: c.start != null }); return out.get(c.uid); };
    // 1) sabit başlangıçlılar
    for (const c of cards) {
      if (c.start == null) continue;
      const io = CARD_KINDS[c.kind].io, len = cardBits(c, tpl), ub = unitBitsOf(io, tpl);
      for (const area of CARD_KINDS[c.kind].areas) {
        const unit = area === 'Q' && c.kind === 'DIO' && c.startQ != null ? c.startQ : c.start;
        const from = unit * ub;
        place(c, area, from, len);
        rec(c).areas[area] = { from, to: from + len, unit };
      }
    }
    // 2) otomatikler
    const last = new Map();
    for (const c of cards) {
      if (c.start != null) continue;
      const io = CARD_KINDS[c.kind].io, len = cardBits(c, tpl), al = alignOf(io, tpl), ub = unitBitsOf(io, tpl);
      for (const area of CARD_KINDS[c.kind].areas) {
        const key = `${io}|${area}`;
        let pos = ceilTo(Math.max(tpl.start[startKind(c, area)] * ub, last.get(key) ?? 0), al);
        for (let guard = 0; guard < 100000; guard++) {
          const hit = occ[area].find((o) => pos < o.to && o.from < pos + len);
          if (!hit) break;
          pos = ceilTo(hit.to, al);
        }
        place(c, area, pos, len);
        last.set(key, pos + len);
        rec(c).areas[area] = { from: pos, to: pos + len, unit: pos / ub };
      }
    }
  }
  return { cards: out, conflicts, spaces };
}

/** Şablon biçimini doldurur */
function fill(fmt, v) {
  return fmt.replace(/\{(A|U|B2|B|R|S|C)\}/g, (_, k) => (k === 'B2' ? String(v.B).padStart(2, '0') : String(v[k] ?? '')));
}
/**
 * Kanal adresi (otomatik). alloc: allocate() çıktısı. Kartın yerleşimi yoksa (G/Ç değil) null.
 */
export function channelAddress(c, ch, dir, alloc) {
  const r = alloc.cards.get(c.uid);
  if (!r) return null;
  const tpl = r.tpl, io = CARD_KINDS[c.kind].io;
  const area = dir || CARD_KINDS[c.kind].areas[0];
  const a = r.areas[area];
  if (!a) return null;
  if (tpl.mode === 'slot') return fill(tpl[io].format, { A: area, R: c.rack, S: c.slot, C: ch });
  if (io === 'digital') {
    const bit = a.from + ch, ub = tpl.digital.unitBits;
    return fill(tpl.digital.format, { A: area, U: Math.floor(bit / ub), B: bit % ub });
  }
  const bit = a.from + ch * tpl.analog.chBits;
  return fill(tpl.analog.format, { A: area, U: Math.floor(bit / tpl.analog.unitBits) });
}
/** Kartın adres aralığı metni ("%I0.0…%I1.7") */
export function cardRange(c, alloc) {
  const r = alloc.cards.get(c.uid);
  if (!r || !c.channels) return '';
  return Object.keys(r.areas).map((area) => {
    const a = channelAddress(c, 0, area, alloc), b = channelAddress(c, c.channels - 1, area, alloc);
    return a === b ? a : `${a}…${b}`;
  }).join(' · ');
}

/**
 * Doğrudan adres ayrıştırma (IEC 61131-3 madde 6.5.5 söz dizimi): "%IX0.3", "%QW64", "%I1.05", "%IX1.3.0".
 * @returns {{area: 'I'|'Q'|'M', size: 'X'|'B'|'W'|'D'|'L'|'', fields: number[], text}|null}
 */
export function parseAddress(s) {
  const m = /^%([IQM])([XBWDL])?(\d+(?:\.\d+)*)$/i.exec(String(s ?? '').trim());
  if (!m) return null;
  const fields = m[3].split('.').map((x) => parseInt(x, 10));
  if (fields.some((x) => !Number.isFinite(x) || x > 1e7)) return null;
  return { area: m[1].toUpperCase(), size: (m[2] || '').toUpperCase(), fields, text: `%${m[1].toUpperCase()}${(m[2] || '').toUpperCase()}${m[3]}` };
}
/**
 * Adresin şablonun bit uzayındaki yeri (çakışma denetimi için): {area, from, len} ya da {area, key} (hiyerarşik şablon)
 * ya da null (anlaşılamadı). Sayısal: iki alan (birim.bit); analog: W/D/B/L öneki + birim no.
 */
export function addressSpan(s, tpl) {
  const p = typeof s === 'string' ? parseAddress(s) : s;
  if (!p) return null;
  if (tpl.mode === 'slot') return { area: p.area, key: `${p.size === 'X' || !p.size ? 'X' : 'W'}${p.fields.join('.')}` };
  if (p.fields.length === 2 && (p.size === 'X' || p.size === '')) {
    const ub = tpl.digital.unitBits;
    if (p.fields[1] >= ub) return null;
    return { area: p.area, from: p.fields[0] * ub + p.fields[1], len: 1 };
  }
  if (p.fields.length === 1 && p.size && p.size !== 'X') {
    return { area: p.area, from: p.fields[0] * sizeUnitBits(p.size, tpl), len: SIZE_BITS[p.size] };
  }
  return null;
}
/**
 * Boyut önekli tek alanlı adresin (%IB3, %IW3, %ID1 …) numarasının bir biriminin bit sayısı. Bayt adresli şablonda
 * (analog.unitBits = 8) her boyut bayt numarasıyla yazılır (%IW64 ve %ID64 ikisi de 64. bayttan başlar). Boyut indeksli
 * şablonda (analog.unitBits > 8) numara kendi boyutunun katıdır: %IB3 = 3. bayt, %IW3 = 3. sözcük (6. bayt),
 * %ID1 = 1. çift sözcük (4. bayt). Şablonun analog biçimindeki önek (ör. W) her zaman analog.unitBits'i kullanır —
 * channelAddress ile tutarlı kalsın diye.
 */
function sizeUnitBits(size, tpl) {
  const ub = tpl.analog.unitBits;
  if (ub === 8) return 8;
  const own = /^%\{A\}([BWDL])\{U\}/.exec(tpl.analog.format || '');
  if (own && own[1] === size) return ub;
  return SIZE_BITS[size] || ub;
}
/** Kart başlangıcı girdisi ("%I8.0", "%IW64", "8", "") → birim no | null (otomatik) | NaN (geçersiz) */
export function parseStart(text, c, tpl) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  if (/^\d+$/.test(t)) return +t;
  const sp = addressSpan(t, tpl);
  if (!sp || sp.from == null) return NaN;
  const io = CARD_KINDS[c.kind]?.io;
  const ub = unitBitsOf(io, tpl);
  return sp.from % ub ? NaN : sp.from / ub;
}

/**
 * Otomatik adreslemeyi uygular: mode 'auto' tüm kartların sabit başlangıcını siler (yeniden paketler); 'freeze' hesaplanan
 * başlangıçları sabitler (sonradan eklenen kart mevcut adresleri kaydırmasın); 'clearOverrides' elle adresleri siler.
 * @returns {{model, alloc, changed: number}}
 */
export function assignAddresses(m, { mode = 'auto', station = null, clearOverrides = false } = {}) {
  const n = cloneModel(m);
  const inScope = (c) => !station || c.station === station || rootStation(n, stationByUid(n, c.station))?.uid === station;
  let changed = 0;
  if (mode === 'auto') for (const c of n.cards) if (inScope(c) && (c.start != null || c.startQ != null)) { c.start = null; c.startQ = null; changed++; }
  let alloc = allocate(n);
  if (mode === 'freeze') {
    for (const c of n.cards) {
      if (!inScope(c)) continue;
      const r = alloc.cards.get(c.uid);
      if (!r || r.tpl.mode === 'slot') continue;
      const a = r.areas.I || r.areas.Q;
      if (a && c.start !== a.unit) { c.start = a.unit; changed++; }
      if (c.kind === 'DIO' && r.areas.Q && c.startQ !== r.areas.Q.unit) { c.startQ = r.areas.Q.unit; changed++; }
    }
    alloc = allocate(n);
  }
  if (clearOverrides) {
    const cards = new Set(n.cards.filter(inScope).map((c) => c.uid));
    for (const p of n.points) if (cards.has(p.card) && p.addr) { p.addr = ''; changed++; }
    n.points = n.points.filter((p) => pointKeep(cardByUid(n, p.card), p));
  }
  return { model: normalizeModel(n), alloc, changed };
}

// ---------------------------------------------------------------- cihazlar

/**
 * Çizimdeki cihazlar (tam DT → kayıt). Sınıf harfli semboller (devtag.collectDevices) ve şema işlevleri
 * (devices.collectFunctions) birleştirilir. Kayıt: {full, dt, letters, block, uid, page, col, row, fns: [{uid, kind, page, col}]}
 */
export function deviceIndex(doc, data = doc?.vcRefdes || null) {
  const map = new Map();
  if (!doc) return map;
  const pageNo = (pg) => (pg ? String(pg.no ?? pg.name ?? '') : '');
  const add = (full, x) => {
    if (!full) return null;
    if (!map.has(full)) map.set(full, { full, dt: x.dt || '', letters: x.letters || '', block: x.block || '', uid: x.uid || '', page: x.page, col: x.col, row: x.row, fns: [] });
    return map.get(full);
  };
  let devs = [], fns = [];
  try { devs = collectDevices(doc, data); } catch { devs = []; }
  try { fns = collectFunctions(doc, data); } catch { fns = []; }
  for (const d of devs) {
    if (!d.full) continue;
    add(d.full, { dt: d.dt, letters: d.letters, block: d.e?.name, uid: d.e?.uid, page: pageNo(d.page), col: d.cell?.col ?? null, row: d.cell?.rowLabel ?? '' });
  }
  for (const f of fns) {
    if (!f.full) continue;
    const r = add(f.full, { dt: f.dt, letters: '', block: f.block, uid: f.uid, page: pageNo(f.page), col: f.cell?.col ?? null, row: f.cell?.rowLabel ?? '' });
    r.fns.push({ uid: f.uid || '', kind: f.kind, page: pageNo(f.page), col: f.cell?.col ?? null, row: f.cell?.rowLabel ?? '', block: f.block });
    if (f.def?.main && !r.mainKind) { r.mainKind = f.kind; r.page = pageNo(f.page); r.col = f.cell?.col ?? null; r.row = f.cell?.rowLabel ?? ''; if (f.uid) r.uid = f.uid; }
  }
  return map;
}
/** Cihaz / işlev konumu metni: "3/4" (sayfa/sütun) */
export function pageCol(page, col) {
  if (!page && col == null) return '';
  return `${page || '?'}${col != null ? `/${col}` : ''}`;
}
/** İşlev türünün beklenen G/Ç yönü (bobin, lamba → çıkış; kontak, buton → giriş); bilinmiyorsa null */
export const FN_IO = { coil: 'DO', lamp: 'DO', no: 'DI', nc: 'DI', co: 'DI', pbno: 'DI', pbnc: 'DI', power: 'DI' };

// ---------------------------------------------------------------- atama listesi

/**
 * Atama listesi: her G/Ç kartının her kanalı bir satır (boş kanal dahil) + kanal dışı / kartsız noktalar.
 * @param {object} m  model
 * @param {{alloc?, devices?: Map}} o
 * @returns {object[]} {key, station, card, point, ch, dir, kind, address, auto, symbol, dataType, comment, commentEn,
 *   device, page, col, pageCol, sigType, spare, terminal, core, out (kanal kart dışında)}
 */
export function assignmentRows(m, o = {}) {
  const alloc = o.alloc || allocate(m);
  const devs = o.devices || null;
  const rows = [];
  const byCard = new Map();
  for (const p of m.points) { if (!byCard.has(p.card)) byCard.set(p.card, []); byCard.get(p.card).push(p); }
  for (const c of [...m.cards].sort(cardOrder(m))) {
    if (!CARD_KINDS[c.kind].io) continue;
    const st = stationByUid(m, c.station);
    const tpl = alloc.cards.get(c.uid)?.tpl || templateOf(m, st);
    const pts = byCard.get(c.uid) || [];
    const at = new Map(pts.map((p) => [p.ch, p]));
    const chans = new Set([...Array(c.channels).keys(), ...pts.map((p) => p.ch)]);
    for (const ch of [...chans].sort((a, b) => a - b)) {
      const p = at.get(ch) || null;
      const dir = pointDir(c, p);
      const auto = channelAddress(c, ch, dir, alloc) || '';
      const dev = p?.device && devs ? devs.get(p.device) : null;
      let page = dev?.page || '', col = dev?.col ?? null;
      if (p?.fnUid && dev) { const f = dev.fns.find((x) => x.uid === p.fnUid); if (f) { page = f.page; col = f.col; } }
      const io = CARD_KINDS[c.kind].io;
      rows.push({
        key: `${c.uid}|${ch}`, station: st, card: c, point: p, ch, dir, kind: ioKindOf(c, dir), address: p?.addr || auto, auto: !p?.addr, autoAddress: auto,
        symbol: p?.symbol || '', dataType: p?.dataType || tpl.dataTypes[io], dataTypeSet: !!p?.dataType, comment: p?.comment || '', commentEn: p?.commentEn || '',
        device: p?.device || '', page, col, pageCol: pageCol(page, col), sigType: p?.sigType || c.sigType || '', spare: !!p?.spare,
        terminal: p?.terminal || '', core: p?.core || '', out: ch >= c.channels,
      });
    }
  }
  return rows;
}
/** Kullanımdaki satırlar (sembol, cihaz ya da açıklama atanmış; yedek işaretliler dahil değil) */
export const usedRow = (r) => !!(r.symbol || r.device || r.comment || r.point?.fnUid);

/** İstasyon × G/Ç türü kapasitesi: {stationUid: {DI: {total, used, spare, free}, …}} */
export function capacity(m) {
  const out = {};
  for (const r of assignmentRows(m)) {
    if (r.out) continue;
    const s = (out[r.card.station] ||= {});
    const k = (s[r.kind] ||= { total: 0, used: 0, spare: 0, free: 0 });
    k.total++;
    if (r.spare) k.spare++;
    else if (usedRow(r)) k.used++;
    else k.free++;
  }
  return out;
}

// ---------------------------------------------------------------- otomatik atama

/** Sembol adı şablonu: {DT} cihaz (tam tanım, tanımlayıcıya çevrilir), {P} yalnız ürün kodu, {S} sinyal soneki */
export function makeSymbol(tpl, device, suffix) {
  const full = String(device || '');
  const prod = (full.match(/-[^=+\-&]+$/) || [full])[0];
  const s = String(tpl || '{DT}_{S}').replace(/\{DT\}/g, full).replace(/\{P\}/g, prod).replace(/\{S\}/g, suffix || '');
  return sanitizeIdent(s);
}
const sigOk = (card, sig) => !sig || !card.sigType || card.sigType === sig;
const kindOk = (card, kind) => card.kind === kind || (card.kind === 'DIO' && (kind === 'DI' || kind === 'DO'));

/**
 * Cihazları boş kanallara atar (PLCATA). Her istek: {device, signals: [{kind, suffix, comment, sigType?}], station?}.
 * Aynı cihaz + sembol zaten varsa yeniden atanmaz. Kanal seçimi: istasyon → kart sırası → ilk boş kanal (yedek işaretli
 * kanallar atlanır); sinyal türü (24VDC, 4-20mA …) kartla uyuşmalı.
 * @returns {{model, added: object[], existing: object[], missing: object[]}}
 */
export function autoAssign(m, requests, o = {}) {
  // Tek çalışma kopyası üzerinde doğrudan değişiklik; normalizeModel yalnız sonda bir kez (her sinyalde setPoint/klon
  // ikinci dereceden büyüyordu). Kart başına dolu kanal kümesi ve cihaz|sembol dizini bir kez kurulup güncellenir.
  const n = cloneModel(m);
  const added = [], existing = [], missing = [];
  const at = new Map(); // atanmamış ama bilgisi olan kanal (klemens, adres, veri tipi): capacity bunu boş sayar, atamada bilgisi korunur
  const nameTpl = o.nameTpl || n.settings.nameTpl;
  const ord = cardOrder(n);
  const used = new Map(n.cards.map((c) => [c.uid, new Set()]));
  const symKey = (dev, sym) => `${dev}|${sym.toUpperCase()}`;
  const bySym = new Map();
  for (const p of n.points) {
    if (p.spare || usedRow({ ...p, point: p })) used.get(p.card)?.add(p.ch); else at.set(`${p.card}|${p.ch}`, p);
    if (p.symbol) { const k = symKey(p.device, p.symbol); if (!bySym.has(k)) bySym.set(k, p); }
  }
  const sorted = [...n.cards].sort(ord);
  const free = new Map(); // kart → aramaya başlanacak ilk kanal (kanallar yalnız dolar)
  for (const rq of requests || []) {
    const device = str(rq.device, 120);
    for (const sig of rq.signals || []) {
      const symbol = makeSymbol(nameTpl, rq.device, sig.suffix);
      const dup = symbol ? bySym.get(symKey(device, symbol)) : null;
      if (dup) { existing.push({ device: rq.device, symbol, point: dup }); continue; }
      const st = rq.station || o.station || null;
      let hit = null;
      for (const c of sorted) {
        if ((st && c.station !== st) || !kindOk(c, sig.kind) || !sigOk(c, sig.sigType) || !(c.channels > 0)) continue;
        const u = used.get(c.uid), dir = sig.kind === 'DO' ? 'Q' : 'I';
        let first = c.channels; // ilk boş kanal: bu sinyale uymasa da sonrakine uyabilir
        for (let ch = free.get(c.uid) || 0; ch < c.channels; ch++) {
          if (u.has(ch)) continue;
          first = Math.min(first, ch);
          const p = at.get(`${c.uid}|${ch}`);
          if (p && ((c.kind === 'DIO' && p.dir && p.dir !== dir) || (p.sigType && sig.sigType && p.sigType !== sig.sigType))) continue;
          hit = { c, ch, p }; break;
        }
        free.set(c.uid, first);
        if (hit) break;
      }
      if (!hit) { missing.push({ device: rq.device, signal: sig, symbol }); continue; }
      const dir = hit.c.kind === 'DIO' ? (sig.kind === 'DO' ? 'Q' : 'I') : null;
      const p = { uid: newUid(), card: hit.c.uid, ch: hit.ch, dir, symbol, dataType: '', comment: sig.comment || '', commentEn: '', device: rq.device, fnUid: sig.fnUid || rq.fnUid || '', terminal: '', core: '', spare: false, addr: '', sigType: sig.sigType && SIG_TYPES[sig.sigType] ? sig.sigType : '', current: null };
      if (hit.p) { Object.assign(p, { uid: hit.p.uid, dataType: hit.p.dataType, commentEn: hit.p.commentEn, terminal: hit.p.terminal, core: hit.p.core, addr: hit.p.addr, current: hit.p.current, sigType: p.sigType || hit.p.sigType }); n.points = n.points.filter((x) => x !== hit.p); }
      if (pointKeep(hit.c, p)) { // setPoint ile aynı: boş nokta saklanmaz (kanal boş kalır)
        n.points.push(p);
        used.get(hit.c.uid).add(hit.ch);
        if (symbol) { const k = symKey(device, symbol); if (!bySym.has(k)) bySym.set(k, p); }
      }
      added.push({ device: rq.device, symbol, card: hit.c.uid, ch: hit.ch, kind: sig.kind });
    }
  }
  const model = normalizeModel(n);
  const byUid = new Map(model.points.map((p) => [p.uid, p]));
  for (const e of existing) e.point = byUid.get(e.point.uid) || e.point;
  return { model, added, existing, missing };
}

// ---------------------------------------------------------------- denetim (kural paketi verisi)

export const CODES = {
  DUPADDR: { code: 'PLC.DUPADDR', severity: 'error', title: t('Aynı adres birden çok kanalda'), clause: t('IEC 61131-3 madde 6.5.5'), fix: t('Elle girilen adresi düzeltin ya da PLCADRES ile yeniden adresleyin'), fixCmd: 'PLCADRES' },
  OVERLAP: { code: 'PLC.OVERLAP', severity: 'error', title: t('Kart adres aralıkları çakışıyor'), clause: t('IEC 61131-3 madde 6.5.5'), fix: t('Kartların sabit başlangıç adreslerini düzeltin (PLCKART) ya da otomatik adreslemeye bırakın'), fixCmd: 'PLCADRES' },
  SLOT: { code: 'PLC.SLOT', severity: 'error', title: t('Aynı raf/yuvada iki kart'), clause: '', fix: t('Kartın raf ve yuva numarasını düzeltin (PLCKART)'), fixCmd: 'PLCKART' },
  ADDR: { code: 'PLC.ADDR', severity: 'error', title: t('Elle adres geçersiz'), clause: t('IEC 61131-3 madde 6.5.5'), fix: t('Adresi şablon biçiminde yazın (ör. %I0.0, %IW64) ya da boşaltın'), fixCmd: 'PLCLISTE' },
  CHANNEL: { code: 'PLC.CHANNEL', severity: 'error', title: t('Kanal kart dışında'), clause: '', fix: t('Kartın kanal sayısını artırın ya da noktayı başka kanala taşıyın'), fixCmd: 'PLCLISTE' },
  TYPE: { code: 'PLC.TYPE', severity: 'error', title: t('Veri tipi / G/Ç türü uyuşmazlığı'), clause: t('IEC 61131-3 madde 6.4.2, 6.5.5'), fix: t('Sayısal kanalda BOOL, 16 bit analog kanalda INT/UINT/WORD kullanın; işlevi doğru yöndeki karta bağlayın'), fixCmd: 'PLCLISTE' },
  SIGNAL: { code: 'PLC.SIGNAL', severity: 'warning', title: t('Sinyal türü kartla uyuşmuyor'), clause: '', fix: t('Noktayı uygun sinyal türündeki karta taşıyın ya da kartın sinyal türünü düzeltin'), fixCmd: 'PLCLISTE' },
  CURRENT: { code: 'PLC.CURRENT', severity: 'warning', title: t('Çıkış akımı kart sınırını aşıyor'), clause: '', fix: t('Ara röle kullanın ya da yükü başka gruba dağıtın'), fixCmd: 'PLCLISTE' },
  IDENT: { code: 'PLC.IDENT', severity: 'warning', title: t('Sembol adı IEC 61131-3 tanımlayıcısı değil'), clause: t('IEC 61131-3 madde 6.1.2'), fix: t('Sembol adını harf/rakam/alt çizgiyle yazın (PLCLISTE)'), fixCmd: 'PLCLISTE' },
  DUPSYM: { code: 'PLC.DUPSYM', severity: 'error', title: t('Aynı sembol adı birden çok kanalda'), clause: t('IEC 61131-3 madde 6.1.2 (büyük/küçük harf duyarsız)'), fix: t('Sembol adlarını benzersiz yapın'), fixCmd: 'PLCLISTE' },
  DEVMISSING: { code: 'PLC.DEVMISSING', severity: 'warning', title: t('Bağlı cihaz çizimde yok'), clause: 'IEC 81346-1', fix: t('Cihazın DT etiketini düzeltin ya da noktanın cihaz bağlantısını güncelleyin'), fixCmd: 'PLCLISTE' },
  SPARE: { code: 'PLC.SPARE', severity: 'warning', title: t('Yedek kanal oranı hedefin altında'), clause: '', fix: t('Kart ekleyin ya da yedek hedefini (PLCKART → ayarlar) gözden geçirin'), fixCmd: 'PLCKART' },
  FREE: { code: 'PLC.FREE', severity: 'info', title: t('Atanmamış kanallar'), clause: '', fix: t('Kanalları atayın ya da yedek (spare) işaretleyin'), fixCmd: 'PLCLISTE' },
  UNASSIGNED: { code: 'PLC.UNASSIGNED', severity: 'info', title: t('G/Ç bekleyen cihaz atanmamış'), clause: '', fix: t('Cihazı PLCATA ile boş kanallara atayın'), fixCmd: 'PLCATA' },
  TEMPLATE: { code: 'PLC.TEMPLATE', severity: 'warning', title: t('Adres şablonu bulunamadı'), clause: '', fix: t('İstasyonun / projenin adres şablonunu seçin (PLCKART)'), fixCmd: 'PLCKART' },
  PAGE: { code: 'PLC.SAYFAESKI', severity: 'warning', title: t('PLC kart sayfası atama listesiyle uyuşmuyor'), clause: '', fix: t('PLCSAYFA ile sayfaları yeniden üretin (kilitli ya da elle değiştirilmiş sayfada yazıyı elle düzeltin)'), fixCmd: 'PLCSAYFA' },
};
const ANALOG_TYPES = new Set(['INT', 'UINT', 'WORD', 'SINT', 'USINT', 'BYTE']);

/**
 * Model denetimi → ham bulgular {code, severity, message, key, data, refs?: {uids}}.
 * @param {object} m  model
 * @param {{devices?: Map, unassignedDevices?: object[]}} o  devices: deviceIndex (verilmezse cihaz denetimi atlanır)
 */
export function plcFindings(m, o = {}) {
  const out = [];
  if (!m || isEmptyModel(m)) return out;
  const F = (C, message, key, extra = {}) => out.push({ code: C.code, severity: C.severity, message, key: String(key), ...extra });
  const alloc = allocate(m);
  const label = (c) => cardLabel(m, c);
  if (m.template && !templateById(m, m.template)) F(CODES.TEMPLATE, t('Proje: "{name}" adres şablonu yok — varsayılan kullanıldı', { name: m.template }), `proje|${m.template}`);
  for (const s of m.stations) if (s.template && !templateById(m, s.template)) F(CODES.TEMPLATE, t('{station}: "{name}" adres şablonu yok — varsayılan kullanıldı', { station: s.name, name: s.template }), `${s.uid}|${s.template}`);
  for (const k of alloc.conflicts) {
    const a = cardByUid(m, k.a), b = cardByUid(m, k.b);
    if (k.kind === 'slot') F(CODES.SLOT, t('{a} ve {b} aynı raf/yuvada (R{rack}.S{slot})', { a: label(a), b: label(b), rack: b.rack, slot: b.slot }), `${k.a}|${k.b}`);
    else F(CODES.OVERLAP, t('{a} ({ra}) ile {b} ({rb}) %{area} alanında çakışıyor', { a: label(a), ra: cardRange(a, alloc), b: label(b), rb: cardRange(b, alloc), area: k.area }), `${k.a}|${k.b}|${k.area}`);
  }
  // bayt-bit şablonlarında yuva adrese girmez: aynı türden iki kart yine aynı yuvada duramaz (farklı tür, ör. işlemcinin üstündeki giriş ya da karma kart, olabilir)
  const at = new Map();
  for (const c of m.cards) {
    const k = `${c.station}|${c.rack}|${c.slot}|${c.kind}`, a = at.get(k);
    if (!a) at.set(k, c);
    else if (!alloc.conflicts.some((x) => x.kind === 'slot' && (x.b === c.uid || x.a === c.uid))) F(CODES.SLOT, t('{a} ve {b} aynı raf/yuvada (R{rack}.S{slot})', { a: label(a), b: label(c), rack: c.rack, slot: c.slot }), `${a.uid}|${c.uid}`);
  }
  const rows = assignmentRows(m, { alloc, devices: o.devices || null });
  // adres ve sembol tekliği (adres alanı başına)
  const byAddr = new Map(), bySym = new Map(), spans = new Map();
  for (const r of rows) {
    const p = r.point;
    const spaceKey = alloc.cards.get(r.card.uid)?.space || r.card.station;
    const tpl = alloc.cards.get(r.card.uid)?.tpl || templateOf(m, r.station);
    if (r.out && p) F(CODES.CHANNEL, t('{card} kanal {ch}: kart {n} kanallı', { card: label(r.card), ch: r.ch, n: r.card.channels }) + (p.symbol ? ` (${p.symbol})` : ''), p.uid);
    if (p?.addr) {
      const sp = addressSpan(p.addr, tpl);
      if (!sp) F(CODES.ADDR, t('{card} kanal {ch}: "{addr}" adresi "{tpl}" şablonunda anlaşılamadı', { card: label(r.card), ch: r.ch, addr: p.addr, tpl: tpl.name }), p.uid);
      else if (sp.area !== r.dir) F(CODES.ADDR, t('{card} kanal {ch}: "{addr}" %{area} alanında, kanal %{dir} ({dirName})', { card: label(r.card), ch: r.ch, addr: p.addr, area: sp.area, dir: r.dir, dirName: r.dir === 'I' ? t('giriş') : t('çıkış') }), `${p.uid}|area`);
    }
    if (r.address && (usedRow(r) || p?.addr)) {
      const k = `${spaceKey}|${r.address.toUpperCase()}`;
      if (!byAddr.has(k)) byAddr.set(k, []);
      byAddr.get(k).push(r);
      const sp = p?.addr ? addressSpan(p.addr, tpl) : null;
      if (sp && sp.from != null) { const sk = `${spaceKey}|${sp.area}`; if (!spans.has(sk)) spans.set(sk, []); spans.get(sk).push({ r, sp }); }
    }
    if (r.symbol) {
      const k = r.symbol.toUpperCase();
      if (!bySym.has(k)) bySym.set(k, []);
      bySym.get(k).push(r);
      const why = identProblem(r.symbol);
      if (why) F(CODES.IDENT, `${r.symbol} (${r.address}): ${why}`, p?.uid || r.key);
    }
    // veri tipi ve yön
    if (p) {
      const io = CARD_KINDS[r.card.kind].io;
      const dt = p.dataType;
      if (dt && io === 'digital' && dt !== 'BOOL') F(CODES.TYPE, t('{name}: sayısal kanalda {dt} (BOOL beklenir)', { name: r.symbol || r.address, dt }), `${p.uid}|dt`);
      if (dt && io === 'analog' && (!ANALOG_TYPES.has(dt) || DATA_TYPES[dt] > tpl.analog.chBits)) F(CODES.TYPE, `${r.symbol || r.address}: ${tpl.analog.chBits} bitlik analog kanalda ${dt}`, `${p.uid}|dt`);
      if (p.sigType && r.card.sigType && p.sigType !== r.card.sigType) F(CODES.SIGNAL, `${r.symbol || r.address}: sinyal ${p.sigType}, kart ${r.card.sigType}`, `${p.uid}|sig`);
      if (p.sigType && SIG_TYPES[p.sigType] !== io) F(CODES.SIGNAL, (io === 'digital' ? t('{name}: {sig} sinyali sayısal kanala bağlanmış', { name: r.symbol || r.address, sig: p.sigType }) : t('{name}: {sig} sinyali analog kanala bağlanmış', { name: r.symbol || r.address, sig: p.sigType })), `${p.uid}|sigio`);
      if (r.card.chCurrent != null && p.current != null && p.current > r.card.chCurrent + 1e-9) F(CODES.CURRENT, t('{name}: {i} A > kanal sınırı {max} A', { name: r.symbol || r.address, i: p.current, max: r.card.chCurrent }), `${p.uid}|I`);
      // bağlı işlevin yönü
      const dev = p.device && o.devices ? o.devices.get(p.device) : null;
      if (p.device && o.devices && !dev) F(CODES.DEVMISSING, t('{name}: {dev} çizimde bulunamadı', { name: r.symbol || r.address, dev: p.device }), `${p.uid}|dev`);
      const fn = dev && p.fnUid ? dev.fns.find((x) => x.uid === p.fnUid) : null;
      if (dev && p.fnUid && !fn) F(CODES.DEVMISSING, t('{name}: {dev} cihazının bağlı işlevi (UID {uid}) çizimde yok', { name: r.symbol || r.address, dev: p.device, uid: p.fnUid }), `${p.uid}|fn`, { refs: { uids: dev.uid ? [dev.uid] : [] } });
      const want = fn ? FN_IO[fn.kind] : null;
      const fnP = { name: r.symbol || r.address, dev: p.device, part: fn?.kind === 'coil' ? t('bobini') : fn?.kind === 'lamp' ? t('lambası') : t('kontağı/butonu'), kind: r.kind };
      if (want && (want === 'DI') !== (r.dir === 'I')) F(CODES.TYPE, (want === 'DO' ? t('{name}: {dev} {part} çıkışa bağlanmalı (kanal {kind})', fnP) : t('{name}: {dev} {part} girişe bağlanmalı (kanal {kind})', fnP)), `${p.uid}|fndir`, { refs: { uids: [fn.uid] } });
    }
  }
  for (const [, list] of byAddr) if (list.length > 1) F(CODES.DUPADDR, `${list[0].address}: ${list.map((r) => `${label(r.card)} k${r.ch}${r.symbol ? ` ${r.symbol}` : ''}`).join(', ')}`, list.map((r) => r.key).sort().join(','));
  // elle adreslerin bit örtüşmesi (ör. %IW64 ile %I64.3) — farklı metinli ama aynı bitler
  const autoSpans = new Map();
  for (const r of rows) {
    if (!r.autoAddress || r.out) continue;
    const tpl = alloc.cards.get(r.card.uid)?.tpl;
    if (!tpl || tpl.mode === 'slot') continue;
    const a = alloc.cards.get(r.card.uid).areas[r.dir];
    if (!a) continue;
    const io = CARD_KINDS[r.card.kind].io;
    const from = io === 'digital' ? a.from + r.ch : a.from + r.ch * tpl.analog.chBits;
    const sk = `${alloc.cards.get(r.card.uid).space}|${r.dir}`;
    if (!autoSpans.has(sk)) autoSpans.set(sk, []);
    autoSpans.get(sk).push({ r, from, to: from + (io === 'digital' ? 1 : tpl.analog.chBits) });
  }
  for (const [sk, list] of spans) {
    for (const { r, sp } of list) {
      const hits = (autoSpans.get(sk) || []).filter((x) => x.r !== r && x.r.auto && (usedRow(x.r) || x.r.spare) && x.from < sp.from + sp.len && sp.from < x.to && x.r.address.toUpperCase() !== r.address.toUpperCase());
      const others = list.filter((y) => y.r !== r && y.sp.from < sp.from + sp.len && sp.from < y.sp.from + y.sp.len && y.r.address.toUpperCase() !== r.address.toUpperCase());
      const all = [...hits.map((x) => x.r), ...others.map((y) => y.r)];
      if (all.length) F(CODES.DUPADDR, t('{addr} ({name}) {list} ile aynı bitleri kullanıyor', { addr: r.address, name: r.symbol || label(r.card), list: all.map((x) => x.address).join(', ') }), `${r.key}|bits`);
    }
  }
  for (const [, list] of bySym) if (list.length > 1) F(CODES.DUPSYM, `${list[0].symbol}: ${list.map((r) => r.address).join(', ')}`, `sym|${list[0].symbol.toUpperCase()}`);
  // grup akımı
  const sumI = new Map();
  for (const p of m.points) if (p.current != null) sumI.set(p.card, (sumI.get(p.card) || 0) + p.current);
  for (const c of m.cards) if (c.groupCurrent != null && (sumI.get(c.uid) || 0) > c.groupCurrent + 1e-9) F(CODES.CURRENT, t('{card}: toplam çıkış akımı {i} A > kart sınırı {max} A', { card: label(c), i: +(sumI.get(c.uid)).toFixed(3), max: c.groupCurrent }), `${c.uid}|sum`);
  // boş kanal ve yedek oranı
  const cap = capacity(m);
  for (const c of m.cards) {
    if (!CARD_KINDS[c.kind].io || !c.channels) continue;
    const free = rows.filter((r) => r.card === c && !r.out && !r.spare && !usedRow(r)).length;
    if (free) F(CODES.FREE, t('{card}: {free}/{n} kanal atanmamış (yedek işaretlenmemiş)', { card: label(c), free, n: c.channels }), c.uid, { data: { free } });
  }
  const goal = m.settings?.spareMin ?? 10;
  if (goal > 0) {
    for (const s of m.stations) {
      for (const [kind, k] of Object.entries(cap[s.uid] || {})) {
        if (!k.total) continue;
        const ratio = ((k.total - k.used) / k.total) * 100;
        if (ratio + 1e-9 < goal) F(CODES.SPARE, t('{name} {kind}: yedek %{ratio} ({free}/{total}) < hedef %{goal}', { name: s.name, kind, ratio: (Math.round(ratio * 10) / 10).toLocaleString(numLocale()), free: k.total - k.used, total: k.total, goal }), `${s.uid}|${kind}`, { data: { ratio, goal } });
      }
    }
  }
  for (const u of o.unassignedDevices || []) F(CODES.UNASSIGNED, t('{dev}: "{typ}" tipi {n} G/Ç bekliyor, PLC\'ye atanmamış', { dev: u.full, typ: u.typical.label, n: u.need }), u.full, { refs: { uids: u.uid ? [u.uid] : [] } });
  return out;
}

// ---------------------------------------------------------------- dışa aktarma

const xml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const exportRows = (rows, { all = false } = {}) => rows.filter((r) => !r.out && (all || usedRow(r) || r.spare));

/** Atama listesi sütunları (CSV / XLSX / tablo) */
export const LIST_COLUMNS = [
  ['symbol', N_('Sembol')], ['address', N_('Adres')], ['dataType', N_('Veri tipi')], ['comment', N_('Açıklama')], ['commentEn', N_('Açıklama (EN)')], ['device', N_('Cihaz (DT)')],
  ['pageCol', N_('Sayfa/Sütun')], ['station', N_('İstasyon')], ['card', N_('Kart')], ['ch', N_('Kanal')], ['kind', N_('G/Ç')], ['sigType', N_('Sinyal')], ['terminal', N_('Klemens')], ['core', N_('Damar')], ['spare', N_('Yedek')],
];
/** Satır → düz değerler (LIST_COLUMNS sırasıyla) */
export function listCells(m, r) {
  return LIST_COLUMNS.map(([k]) => {
    if (k === 'station') return r.station?.name || '';
    if (k === 'card') return `R${r.card.rack}.S${r.card.slot}`;
    if (k === 'spare') return r.spare ? tOut('evet') : '';
    return r[k] ?? '';
  });
}
/** Etiket (tag) tablosu CSV — ';' ayraçlı, UTF-8 BOM (Excel Türkçe ayarı) */
export function tagCsv(m, rows, { all = false } = {}) {
  const list = exportRows(rows, { all });
  return toCsv([LIST_COLUMNS.map(([, l]) => tOut(l)), ...list.map((r) => listCells(m, r))]);
}
/**
 * Genel SCADA etiket CSV'si (virgül ayraçlı, BOM'suz UTF-8): Tag, Address, DataType, Description, Device, Station, Access,
 * Group. Erişim: girişler salt okunur (R), çıkışlar okunur/yazılır (RW). Belirli bir ürünün içe aktarma biçimi değildir.
 */
export function scadaCsv(m, rows, { all = false, prefix = '' } = {}) {
  const list = exportRows(rows, { all }).filter((r) => r.symbol);
  const head = ['Tag', 'Address', 'DataType', 'Description', 'Device', 'Station', 'Access', 'Group'];
  const body = list.map((r) => [
    `${prefix}${r.symbol}`, r.address, r.dataType, r.comment, r.device, r.station?.name || '', r.dir === 'Q' ? 'RW' : 'R', `${r.station?.name || ''}_${r.kind}`,
  ]);
  return toCsv([head, ...body], { sep: ',', bom: false, guard: 'data' });
}
/** İstasyon adından kaynak (resource) adı */
const resName = (s) => sanitizeIdent(s?.name || 'PLC') || 'PLC';

/**
 * PLCopen XML değişken listesi. İki profil:
 *   'tc6'  — PLCopen TC6 XML v2.01 (namespace http://www.plcopen.org/xml/tc6_0201); araçların çoğu bunu bekler
 *   '61131-10' — IEC 61131-10:2019 XML biçimine göre taslak (namespace www.iec.ch/public/TC65SC65BWG7TF10; XSD ile doğrulanmalı)
 * Her istasyon bir resource; G/Ç değişkenleri adresleriyle (AT %…) globalVars içinde. Yalnız sembollü satırlar yazılır.
 */
export function plcopenXml(m, rows, { profile = 'tc6', project = 'VoltCAD', date = new Date(), version = '1' } = {}) {
  const iso = (date instanceof Date ? date : new Date(date)).toISOString().replace(/\.\d+Z$/, '');
  const list = exportRows(rows).filter((r) => r.symbol);
  const by = new Map();
  for (const r of list) { const k = r.station?.uid || ''; if (!by.has(k)) by.set(k, { s: r.station, rows: [] }); by.get(k).rows.push(r); }
  const L = [];
  if (profile === '61131-10') {
    L.push('<?xml version="1.0" encoding="utf-8"?>', '<Project xmlns="www.iec.ch/public/TC65SC65BWG7TF10" schemaVersion="1.0">',
      `  <FileHeader companyName="" productName="VoltCAD" productVersion="${xml(version)}"/>`,
      `  <ContentHeader name="${xml(project)}" creationDateTime="${iso}"/>`,
      '  <Instances>', '    <GlobalNamespace>', `      <Configuration name="${xml(sanitizeIdent(project) || 'Config')}">`);
    for (const { s, rows: rs } of by.values()) {
      L.push(`        <Resource name="${xml(resName(s))}" resourceTypeName="PLC">`, '          <GlobalVars>');
      for (const r of rs) {
        L.push(`            <Variable name="${xml(r.symbol)}" address="${xml(r.address)}">`, `              <Type><TypeName>${xml(r.dataType)}</TypeName></Type>`);
        if (r.comment) L.push(`              <Documentation>${xml(r.comment)}</Documentation>`);
        L.push('            </Variable>');
      }
      L.push('          </GlobalVars>', '        </Resource>');
    }
    L.push('      </Configuration>', '    </GlobalNamespace>', '  </Instances>', '</Project>');
    return L.join('\n') + '\n';
  }
  L.push('<?xml version="1.0" encoding="utf-8"?>', '<project xmlns="http://www.plcopen.org/xml/tc6_0201" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    `  <fileHeader companyName="" productName="VoltCAD" productVersion="${xml(version)}" creationDateTime="${iso}"/>`,
    `  <contentHeader name="${xml(project)}" modificationDateTime="${iso}">`,
    '    <coordinateInfo>', '      <fbd><scaling x="1" y="1"/></fbd>', '      <ld><scaling x="1" y="1"/></ld>', '      <sfc><scaling x="1" y="1"/></sfc>', '    </coordinateInfo>',
    '  </contentHeader>', '  <types>', '    <dataTypes/>', '    <pous/>', '  </types>', '  <instances>', '    <configurations>',
    `      <configuration name="${xml(sanitizeIdent(project) || 'Config')}">`);
  for (const { s, rows: rs } of by.values()) {
    L.push(`        <resource name="${xml(resName(s))}">`, `          <globalVars name="${xml(`IO_${resName(s)}`)}">`);
    for (const r of rs) {
      L.push(`            <variable name="${xml(r.symbol)}" address="${xml(r.address)}">`, `              <type><${r.dataType}/></type>`);
      if (r.comment) L.push(`              <documentation><xhtml:p><![CDATA[${String(r.comment).replace(/]]>/g, ']]]]><![CDATA[>')}]]></xhtml:p></documentation>`);
      L.push('            </variable>');
    }
    L.push('          </globalVars>', '        </resource>');
  }
  L.push('      </configuration>', '    </configurations>', '  </instances>', '</project>');
  return L.join('\n') + '\n';
}

/**
 * Tablo satırının kanalı adresle bulunur. Ayrı istasyonlar aynı adresi kullanabilir: İstasyon sütunu doluysa yalnız o istasyonda aranır, yine
 * birden çok kanal kalırsa Kart (R0.S1) ve Kanal sütunları ayırır.
 * @param {object[]} rows assignmentRows  @param {string[]} head küçük harfli başlıklar
 * @returns {(address: string, cells: any[]) => object|object[]|null} satır; bulunamazsa null; belirsizse aday satırlar
 */
export function channelFinder(rows, head) {
  const norm = (s) => String(s ?? '').trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');
  const col = (...names) => head.findIndex((h) => names.map(norm).includes(h));
  const cSt = col('İstasyon', 'station', tOut('İstasyon')), cCard = col('kart', 'card', tOut('Kart')), cCh = col('kanal', 'channel', tOut('Kanal'));
  const byAddr = new Map();
  for (const r of rows) { const a = String(r.address || '').toUpperCase(); if (r.out || !a) continue; if (!byAddr.has(a)) byAddr.set(a, []); byAddr.get(a).push(r); }
  return (address, cells) => {
    const st = norm(cells[cSt]), card = norm(cells[cCard]), ch = norm(cells[cCh]);
    let list = byAddr.get(String(address).trim().toUpperCase()) || [];
    if (st) list = list.filter((r) => norm(r.station?.name) === st);
    if (list.length > 1 && card && ch) list = list.filter((r) => norm(`R${r.card.rack}.S${r.card.slot}`) === card && String(r.ch) === ch);
    return list.length > 1 ? list : list[0] || null;
  };
}
/**
 * Tablodan (CSV) geri okuma: Sembol / Symbol / Tag, Adres / Address, Veri tipi / DataType / Type, Açıklama / Comment /
 * Description, Cihaz (DT) / Device sütunları adla eşlenir; satır, adresi (otomatik ya da elle) eşleşen kanala yazılır (channelFinder).
 * ambiguous: birden çok kanalda geçtiği için yazılmayan adresler.
 * @returns {{model, updated: number, unknown: string[], ambiguous: string[]}}
 */
export function importCsvRows(m, table) {
  const rowsIn = Array.isArray(table) ? table : [];
  if (rowsIn.length < 2) return { model: m, updated: 0, unknown: [], ambiguous: [] };
  const norm = (s) => String(s ?? '').trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');
  const head = rowsIn[0].map(norm);
  const own = (k) => { const s = LIST_COLUMNS.find((c) => c[0] === k)[1]; return [norm(tOut(s)), norm(t(s))]; }; // kendi CSV'miz çıktı dilindedir
  const idx = (...names) => head.findIndex((h) => names.includes(h));
  const ci = { symbol: idx('sembol', 'symbol', 'tag', 'name', 'ad', ...own('symbol')), address: idx('adres', 'address', ...own('address')), dataType: idx('veri tipi', 'datatype', 'data type', 'type', 'tip', ...own('dataType')), comment: idx('açıklama', 'comment', 'description', 'aciklama', ...own('comment')), device: idx('cihaz (dt)', 'device (dt)', 'device', 'cihaz', 'dt', ...own('device')) };
  if (ci.address < 0) return { model: m, updated: 0, unknown: [t('Adres sütunu bulunamadı')], ambiguous: [] };
  let n = cloneModel(m);
  const alloc = allocate(n);
  const find = channelFinder(assignmentRows(n, { alloc }), head);
  const unknown = [], ambiguous = [];
  let updated = 0;
  for (const row of rowsIn.slice(1)) {
    const a = String(row[ci.address] ?? '').trim().toUpperCase();
    if (!a) continue;
    const r = find(a, row);
    if (!r) { unknown.push(a); continue; }
    if (Array.isArray(r)) { ambiguous.push(a); continue; }
    const patch = {};
    if (ci.symbol >= 0) patch.symbol = String(row[ci.symbol] ?? '').trim();
    if (ci.dataType >= 0) { const t = String(row[ci.dataType] ?? '').trim().toUpperCase(); patch.dataType = DATA_TYPES[t] && (r.dataTypeSet || t !== r.dataType) ? t : ''; } // şablonun varsayılan tipi elle girilmiş sayılmaz
    if (ci.comment >= 0) patch.comment = String(row[ci.comment] ?? '').trim();
    if (ci.device >= 0) patch.device = String(row[ci.device] ?? '').trim();
    n = setPoint(n, { card: r.card.uid, ch: r.ch }, patch);
    updated++;
  }
  return { model: n, updated, unknown, ambiguous };
}

// ---------------------------------------------------------------- kart genel bakış çizimi

export const OVERVIEW_LAYER = 'VC-PLC';
/**
 * PLC kart genel bakışı (çizim nesneleri, düz LINE / LWPOLYLINE / TEXT): her istasyon için başlık, raf görünüşü (kart
 * kutuları: yuva, tür, kanal × sinyal, adres aralığı) ve her G/Ç kartı için kanal tablosu (kanal, adres, sembol, açıklama,
 * cihaz, sayfa/sütun). Ölçü birimi çizim birimidir (k: ölçek, varsayılan 1 → mm).
 * @returns {{entities: object[], bbox: [x0, y0, x1, y1]}}
 */
export function overviewEntities(m, o = {}) {
  const k = o.k || 1, layer = o.layer || OVERVIEW_LAYER;
  const x0 = o.at?.[0] || 0, y0 = o.at?.[1] || 0;
  const alloc = o.alloc || allocate(m);
  const rows = o.rows || assignmentRows(m, { alloc, devices: o.devices || null });
  const E = [];
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  const ext = (x, y) => { bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); };
  const P = (x, y) => { const X = x0 + x * k, Y = y0 + y * k; ext(X, Y); return { x: X, y: Y, z: 0 }; };
  const line = (a, b, c, d) => E.push({ type: 'LINE', layer, colorIndex: 256, startPoint: P(a, b), endPoint: P(c, d) });
  const rect = (x, y, w, h) => { const v = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(([a, b]) => { const p = P(a, b); return { x: p.x, y: p.y, bulge: 0 }; }); E.push({ type: 'LWPOLYLINE', layer, colorIndex: 256, flag: 1, constantWidth: 0, vertices: v }); };
  const text = (s, x, y, h, ha = 0, va = 2) => { if (s == null || s === '') return; const p = P(x, y); E.push({ type: 'TEXT', layer, colorIndex: 256, text: String(s).slice(0, 120), startPoint: p, endPoint: { ...p }, textHeight: h * k, rotation: 0, xScale: 1, halign: ha, valign: va }); };
  const stations = o.station ? m.stations.filter((s) => s.uid === o.station) : m.stations;
  const COLS = [[10, tOut('Kanal')], [26, tOut('Adres')], [38, tOut('Sembol')], [58, tOut('Açıklama')], [30, tOut('Cihaz')], [18, tOut('Sayfa/Süt.')]];
  const TW = COLS.reduce((s, c) => s + c[0], 0), RH = 5;
  let y = 0;
  for (const s of stations) {
    const cards = m.cards.filter((c) => c.station === s.uid).sort(cardOrder(m));
    const tpl = templateOf(m, s);
    text(`${tOut('PLC İSTASYONU {name}', { name: s.name })}${s.dt ? `  ${s.dt}` : ''}${s.loc ? `  ${s.loc}` : ''}`, 0, y, 5, 0, 2);
    text(`${tOut('Adres şablonu: {name}', { name: tpl.name })}${s.parent ? tOut(' · uzak G/Ç → {name}', { name: stationByUid(m, s.parent)?.name || '' }) : ''}${s.bus ? ` · ${s.bus}` : ''}`, 0, y - 7, 2.5, 0, 2);
    y -= 12;
    // raf görünüşü: raf başına bir sıra
    const racks = [...new Set(cards.map((c) => c.rack))].sort((a, b) => a - b);
    const CW = 24, CH = 56;
    for (const rk of racks) {
      const rc = cards.filter((c) => c.rack === rk);
      text(tOut('Raf {n}', { n: rk }), 0, y - 3, 2.5, 0, 2);
      const w = rc.length * (CW + 2) + 2;
      rect(12, y - CH - 4, w, CH + 4);
      rc.forEach((c, i) => {
        const x = 14 + i * (CW + 2), yt = y - 2;
        rect(x, yt - CH, CW, CH);
        line(x, yt - 8, x + CW, yt - 8);
        text(`S${c.slot}`, x + CW / 2, yt - 4, 3, 1, 2);
        text(c.kind, x + CW / 2, yt - 13, 4, 1, 2);
        if (CARD_KINDS[c.kind].io) {
          text(`${c.channels}×${c.sigType || ''}`, x + CW / 2, yt - 20, 2.2, 1, 2);
          const rg = cardRange(c, alloc).split(' · ');
          rg.forEach((t, j) => { const [a, b] = t.split('…'); text(a, x + CW / 2, yt - 28 - j * 10, 2, 1, 2); if (b) text(`…${b}`, x + CW / 2, yt - 32 - j * 10, 2, 1, 2); });
        } else text(CARD_KINDS[c.kind].label, x + CW / 2, yt - 20, 2, 1, 2);
        if (c.dt) text(c.dt, x + CW / 2, yt - CH + 4, 2.2, 1, 2);
      });
      y -= CH + 12;
    }
    // kanal tabloları (iki sütun hâlinde)
    const io = cards.filter((c) => CARD_KINDS[c.kind].io && c.channels);
    for (let i = 0; i < io.length; i += 2) {
      let hMax = 0;
      for (let j = 0; j < 2 && i + j < io.length; j++) {
        const c = io[i + j], tx = j * (TW + 10);
        const cr = rows.filter((r) => r.card === c);
        let yy = y;
        text(`${cardLabel(m, c)}  ${cardRange(c, alloc)}${c.comment ? `  — ${c.comment}` : ''}`, tx, yy, 3, 0, 2);
        yy -= 5;
        const H = (cr.length + 1) * RH;
        rect(tx, yy - H, TW, H);
        let cx = tx;
        for (const [w, l] of COLS) { text(l, cx + 1, yy - RH / 2, 2, 0, 2); cx += w; if (cx < tx + TW) line(cx, yy, cx, yy - H); }
        line(tx, yy - RH, tx + TW, yy - RH);
        cr.forEach((r, q) => {
          const ry = yy - RH * (q + 1.5);
          const vals = [String(r.ch), r.address, r.spare ? (r.symbol || 'YEDEK') : r.symbol, r.comment, r.device, r.pageCol];
          let vx = tx;
          COLS.forEach(([w], n) => { const v = String(vals[n] ?? ''); text(v.length > w / 1.2 ? v.slice(0, Math.max(3, Math.floor(w / 1.2) - 1)) + '…' : v, vx + 1, ry, 1.8, 0, 2); vx += w; });
          if (q < cr.length - 1) line(tx, yy - RH * (q + 2), tx + TW, yy - RH * (q + 2));
        });
        hMax = Math.max(hMax, H + 5);
      }
      y -= hMax + 8;
    }
    y -= 10;
  }
  if (!E.length) return { entities: [], bbox: [x0, y0, x0, y0] };
  return { entities: E, bbox: [bx0, by0, bx1, by1] };
}

// ---------------------------------------------------------------- belge kalıcılığı

/** Model belgesinin PLC modeli (yoksa boş model; belgeye yazılmaz) */
export const modelOf = (doc) => (doc?.vcPlc ? doc.vcPlc : emptyModel());
/**
 * Modeli tek geri alma adımıyla belgeye yazar (journal: cmd). Boş model belgeden silinir.
 * @returns {boolean} değişti mi
 */
export function commitModel(doc, next, label = 'PLC', cmd = 'PLC') {
  const before = doc.vcPlc ? JSON.parse(JSON.stringify(doc.vcPlc)) : undefined;
  const after = isEmptyModel(next) ? undefined : normalizeModel(next);
  if (JSON.stringify(before ?? null) === JSON.stringify(after ?? null)) return false;
  const set = (v) => { if (v) doc.vcPlc = JSON.parse(JSON.stringify(v)); else delete doc.vcPlc; };
  set(after);
  doc.commit(label, [], { undo: () => set(before), redo: () => set(after), journal: { cmd } });
  doc.dirty = true;
  return true;
}
