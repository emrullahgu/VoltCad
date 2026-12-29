// Cihaz ve ürün kataloğu (tip kataloğu) v1 — saf mantık, DOM yok.
// Tek kayıt biçimi: docs/arastirma/2026-11-30-simaris-eplan-entegrasyonu.md §4.2 (Dalga 2c-2).
// Biçim belgesi: docs/formats/catalog.md · Özellik belgesi: docs/features/catalog.md
// İçe aktarma (CSV/XLSX sütun eşleme, ETIM xChange, BMEcat): src/catalog-import.js · Arayüz: src/ext/catalog.js
//
// Katmanlar (öncelik sırasıyla): proje (".vcad" içine gömülü) > kullanıcı kütüphanesi (IndexedDB) > jenerik kütüphane
// (data/catalog/generic/*.json, yalnız standart noktaları ve "tipik" diye etiketlenmiş değerler; üretici verisi yoktur).
// Akıllı nesneler: kaynak/trafo (project.source.catalogId), pano ana şalteri (pn.mainCatalogId), besleme kablosu
// (pn.feeder.cableCatalogId), devre koruma cihazı (c.catalogId) ve devre kablosu (c.cableCatalogId) değerlerini katalogdan
// alır; çizimdeki sembol eklemeleri (INSERT) e.catalogId taşır (.vcad'de doğrudan, DXF'te VOLTCAD XDATA "catid").
import { fold } from './prices.js';
import { sameCable } from './cabletext.js';
import { t, numLocale, tn } from './i18n.js';
import { needStorage } from './storageready.js';
import { tData } from './i18n-data.js';
import { normalizePv, checkPv, pvSummary, pvSortKey, PV_KINDS } from './pv/schema.js'; // d2z/pvstrings
import { normalizeDc, checkDc, dcSummary, dcSortKey, DC_KINDS } from './dc/schema.js'; // d3a/dcsys
import { recordIiX } from './tcc/devices.js';
import P from '../data/tcc/tolerance-presets.json' with { type: 'json' };
import { normalizeEx, checkEx, exSummary } from './atex.js'; // d3b/atex: Ex ekipman alanı (EPL, grup, T sınıfı)

export const CATALOG_SCHEMA = 'voltcad.catalog/1';
export const CATALOG_XKEY = 'catid';
export const LAYERS = ['project', 'user', 'generic'];
export const LAYER_LABEL = { project: t('Proje'), user: t('Kullanıcı kütüphanesi'), generic: t('Jenerik') };

/** Kayıt türleri (research §4.2 + DIALux belgesi §2: armatür, sensör) */
export const KINDS = {
  MCB: t('Otomatik sigorta (MCB)'), RCBO: t('Kaçak akım korumalı MCB (RCBO)'), MCCB: t('Kompakt şalter (MCCB)'), ACB: t('Açık tip şalter (ACB)'),
  FUSE: t('Sigorta'), RCD: t('Kaçak akım rölesi (RCCB)'), SPD: t('Parafudr (SPD)'), CONTACTOR: t('Kontaktör'), TERMINAL: t('Klemens'),
  CABLE: t('Kablo'), BUSWAY: t('Bara kanalı'), TRAFO: t('Transformatör'), GEN: t('Jeneratör'), UPS: t('KGK (UPS)'), ENCLOSURE: t('Pano / muhafaza'),
  RAIL: t('Ray'), DUCT: t('Kablo kanalı'), PLC: 'PLC', LUMINAIRE: t('Armatür'), SENSOR: t('Sensör'),
  PV_MODULE: t('FV modülü'), PV_INVERTER: t('FV eviricisi'), // d2z/pvstrings: "pv" alanı src/pv/schema.js
  BATTERY: t('Akü'), RECTIFIER: t('Doğrultucu / şarj cihazı'), // d3a/dcsys: "dc" alanı src/dc/schema.js
  OTHER: t('Diğer'),
};
export const KIND_KEYS = Object.keys(KINDS);
/** Koruma cihazı türleri (devre/ana şalter olarak uygulanabilir) */
export const DEVICE_KINDS = ['MCB', 'RCBO', 'MCCB', 'ACB', 'FUSE', 'RCD'];
/** Pano devresine uygulanabilen türler (panel.js devre modeli: B/C/D eğrili MCB + isteğe bağlı KAK) */
export const CIRCUIT_DEVICE_KINDS = ['MCB', 'RCBO', 'RCD'];
/** Ana şaltere uygulanabilen türler (panel.js mainDevice: MCB ya da MCCB) */
export const MAIN_DEVICE_KINDS = ['MCB', 'RCBO', 'MCCB', 'ACB'];
export const SOURCE_TYPES = ['generic', 'user', 'import'];
export const RCD_TYPES = ['AC', 'A', 'F', 'B'];
export const CURVES = ['B', 'C', 'D', 'K', 'Z'];
/** Türün çizimdeki varsayılan sembolü (src/symbols.js) — "Sembolle yerleştir" */
export const SYMBOL_FOR_KIND = {
  MCB: 'VC_MCB', RCBO: 'VC_KAK', MCCB: 'VC_MCB', ACB: 'VC_MCB', FUSE: 'VC_SIGORTA', RCD: 'VC_KAK', SPD: 'VC_PARAFUDR', CONTACTOR: 'VC_KONTAKTOR',
  TRAFO: 'VC_TRAFO', ENCLOSURE: 'VC_TALI_PANO', LUMINAIRE: 'VC_ARMATUR_PANEL', SENSOR: 'VC_DUMAN', GEN: 'VC_MOTOR',
};

// ---------------------------------------------------------------- JSON şeması

const num = { type: 'number' };
const pos = { type: 'number', exclusiveMinimum: 0 };
const nn = { type: ['number', 'null'] };
const str = { type: 'string' };
const sn = { type: ['string', 'null'] };
const pt2 = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 };
const curvePts = { type: 'array', items: pt2 };

/**
 * Kayıt şeması (JSON Schema 2020-12 alt kümesi; validateSchema bu alt kümeyi uygular).
 * data/catalog/catalog-record-1.schema.json bu nesnenin dosya kopyasıdır (testte eşitliği denetlenir).
 */
export const RECORD_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://voltcad.local/schema/catalog-record-1.schema.json',
  title: 'VoltCAD katalog kaydı v1',
  type: 'object',
  required: ['id', 'kind', 'description', 'source'],
  properties: {
    id: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$' },
    kind: { enum: KIND_KEYS },
    manufacturer: sn,
    partNo: sn,
    series: sn,
    description: { type: 'string', minLength: 1, maxLength: 500 },
    tags: { type: 'array', items: str },
    classification: {
      type: 'object',
      properties: {
        etim: { type: ['string', 'null'], pattern: '^EC[0-9]{6}$' },
        etimVersion: sn,
        eclass: sn,
        irdi: { type: 'array', items: str },
        features: { type: 'array', items: { type: 'object', required: ['code'], properties: { code: str, value: {}, unit: sn } } },
      },
    },
    electrical: {
      type: 'object',
      properties: {
        In: { type: 'array', items: pos },
        poles: { type: 'integer', minimum: 1, maximum: 4 },
        Ue: pos, Ui: pos, f: pos,
        Icn_kA: nn, Icu_kA: nn, Ics_kA: nn, Icw_kA: nn,
        IdN_mA: { type: 'array', items: pos },
        rcdType: { enum: RCD_TYPES },
        std: sn,
        S_mm2: pos, cores: { type: 'array', items: { type: 'integer', minimum: 1 } },
        mat: { enum: ['Cu', 'Al'] }, insulation: sn, U0U: sn, conductorClass: { type: ['integer', 'null'] },
        R20_ohm_km: pos, X_ohm_km: { type: 'number', minimum: 0 }, Tmax_C: pos,
        Sr_kVA: pos, Ur_hv_kV: pos, Ur_lv_V: pos, uk_pct: pos, Pk_W: { type: 'number', minimum: 0 }, P0_W: { type: 'number', minimum: 0 },
        vector: sn, cooling: sn, P_W: { type: 'number', minimum: 0 },
        // d3c/eplanrules: kontaktör / röle — bobin gerilimi listesi [V], bobin akım türü, yerleşik yardımcı kontaklar (IEC 60947-4-1, 60947-5-1)
        Uc_V: { type: 'array', items: pos }, UcType: { enum: ['AC', 'DC', 'ACDC'] },
        auxNO: { type: 'integer', minimum: 0 }, auxNC: { type: 'integer', minimum: 0 }, utilCat: sn,
      },
    },
    trip: {
      type: ['object', 'null'],
      properties: {
        kind: { enum: ['MCB', 'TM', 'ETU', 'FUSE', 'RCD'] },
        params: { type: 'object' },
        tol: { type: 'object' },
        curve_points: { type: 'object', properties: { lo: curvePts, hi: curvePts, hi_InGt32: curvePts, unit: { enum: ['A', 'xIn'] } } },
        i2t: curvePts, i2tPre: curvePts, ipeak: curvePts,
        tccRef: sn, ref: sn,
      },
    },
    losses: {
      type: ['object', 'null'],
      properties: {
        Pv_W_per_pole_at_In: { type: ['number', 'null'], minimum: 0 },
        table: { type: 'array', items: pt2 },
        P0_W: { type: 'number', minimum: 0 }, Pk_W: { type: 'number', minimum: 0 }, P_W: { type: 'number', minimum: 0 },
        basis: sn,
      },
    },
    mech: {
      type: ['object', 'null'],
      properties: {
        W: nn, H: nn, D: nn, weight_kg: nn,
        module: { type: ['object', 'null'], properties: { count: num, width: num } },
        mountOn: { type: 'array', items: str },
        clearance: { type: 'object' },
        drillPatterns: { type: 'array' },
        terminals: { type: 'array', items: { type: 'object', required: ['name'], properties: { name: str, x: num, y: num, dir: str, section: pt2 } } },
        model3d: sn,
      },
    },
    functionTemplates: { type: 'array', items: { type: 'object', required: ['fnDef'], properties: { fnDef: str, pins: { type: 'array', items: str }, main: { type: 'boolean' } } } },
    accessories: { type: 'array', items: { type: 'object', properties: { id: sn, partNo: sn, qty: num, desc: sn } } },
    commercial: { type: ['object', 'null'], properties: { maker: sn, orderNo: sn, gtin: sn, price: nn, currency: sn, poz_no: sn, unit: sn } },
    photometry: { type: ['object', 'null'] },
    pv: { type: ['object', 'null'] },
    dc: { type: ['object', 'null'] }, // d3a/dcsys
    ex: { type: ['object', 'null'] }, // d3b/atex: {marking, cert, gas: {epl, group, tclass, tmax_C, protection}, dust: {…}, ta: [min, max]} — src/atex.js EX_SCHEMA
    // IEC TR 61641 iç ark test beyanı (pano / muhafaza; üretici beyanı): Ip [kA], t [s], ölçüt metni (ör. "1–7")
    internalArc: { type: ['object', 'null'], properties: { Ip_kA: nn, t_s: nn, Ue: nn, criteria: sn, std: sn } },
    source: {
      type: 'object',
      required: ['type'],
      properties: {
        type: { enum: SOURCE_TYPES },
        ref: sn, date: sn, version: sn, license: sn, file: sn,
        typical: { type: 'boolean' },
      },
    },
  },
};

/** Paket şeması: {schema, name, description?, source?, items:[kayıt]} */
export const PACKAGE_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://voltcad.local/schema/catalog-package-1.schema.json',
  title: 'VoltCAD katalog paketi v1',
  type: 'object',
  required: ['schema', 'items'],
  properties: {
    schema: { const: CATALOG_SCHEMA },
    name: str, description: str, license: sn, notice: sn,
    items: { type: 'array', items: { $ref: 'catalog-record-1.schema.json' } },
  },
};

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const typeOk = (v, t) => { const a = typeOf(v); return a === t || (t === 'number' && a === 'integer'); };
const reCache = new Map();
const re = (p) => { let r = reCache.get(p); if (!r) { r = new RegExp(p); reCache.set(p, r); } return r; };

/**
 * JSON Schema alt kümesi doğrulayıcı: type, enum, const, required, properties, additionalProperties (false),
 * items, minItems, maxItems, minimum, maximum, exclusiveMinimum, pattern, minLength, maxLength.
 * @returns {{path: string, msg: string}[]}
 */
export function validateSchema(v, s, path = '', out = []) {
  if (!s || typeof s !== 'object') return out;
  if (s.type) {
    const ts = [].concat(s.type);
    if (!ts.some((t) => typeOk(v, t))) { out.push({ path: path || '/', msg: t('tür {types} olmalı ({got})', { types: ts.join('|'), got: typeOf(v) }) }); return out; }
  }
  if (s.enum && !s.enum.includes(v)) out.push({ path: path || '/', msg: t('izinli değerler: {list}', { list: s.enum.join(', ') }) });
  if ('const' in s && v !== s.const) out.push({ path: path || '/', msg: t('değer {v} olmalı', { v: JSON.stringify(s.const) }) });
  if (typeof v === 'string') {
    if (s.pattern && !re(s.pattern).test(v)) out.push({ path, msg: t('biçim uymuyor ({pattern})', { pattern: s.pattern }) });
    if (s.minLength != null && v.length < s.minLength) out.push({ path, msg: t('en az {n} karakter', { n: s.minLength }) });
    if (s.maxLength != null && v.length > s.maxLength) out.push({ path, msg: t('en çok {n} karakter', { n: s.maxLength }) });
  }
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) out.push({ path, msg: t('geçerli bir sayı olmalı') });
    if (s.minimum != null && v < s.minimum) out.push({ path, msg: t('≥ {v} olmalı', { v: s.minimum }) });
    if (s.maximum != null && v > s.maximum) out.push({ path, msg: t('≤ {v} olmalı', { v: s.maximum }) });
    if (s.exclusiveMinimum != null && !(v > s.exclusiveMinimum)) out.push({ path, msg: t('> {v} olmalı', { v: s.exclusiveMinimum }) });
  }
  if (Array.isArray(v)) {
    if (s.minItems != null && v.length < s.minItems) out.push({ path, msg: t('en az {n} öğe', { n: s.minItems }) });
    if (s.maxItems != null && v.length > s.maxItems) out.push({ path, msg: t('en çok {n} öğe', { n: s.maxItems }) });
    if (s.items) v.forEach((x, i) => validateSchema(x, s.items, `${path}/${i}`, out));
  } else if (v && typeof v === 'object') {
    for (const k of s.required || []) if (v[k] === undefined) out.push({ path: `${path}/${k}`, msg: t('zorunlu alan eksik') });
    for (const [k, x] of Object.entries(v)) {
      if (x === undefined) continue;
      if (s.properties?.[k]) validateSchema(x, s.properties[k], `${path}/${k}`, out);
      else if (s.additionalProperties === false) out.push({ path: `${path}/${k}`, msg: t('tanımsız alan') });
    }
  }
  return out;
}

// ---------------------------------------------------------------- normalleştirme

/** '2,5' / '16 A' / 16 → sayı; olmazsa null */
export function toNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const m = /^\s*([-+]?\d+(?:[.,]\d+)?)(?:\s*[^\d\s.,+-].*)?$/.exec(v); // birim eki: '16 A', '2,5 mm2', '0,0754 Ω/km'
  return m ? +m[1].replace(',', '.') : null;
}
/** Kutup yazımı → kesilen kutup sayısı (nötr dahil): 3 · "3P" 3 · "1P+N" 2 · "3P+N" 4; anlaşılmazsa null */
export function polesOf(v) {
  const m = /^\s*([1-4])\s*(?:p|k|pol[a-zü]*|kutup[a-zü]*)?\s*(\+?\s*n(?:ötr)?)?\s*$/i.exec(String(v ?? '')), n = m ? +m[1] + (m[2] ? 1 : 0) : Math.round(toNum(v) ?? NaN);
  return n >= 1 && n <= 4 ? n : null;
}
/** Akım / gerilim yazımı → sayı: "6,5" 6,5 · "1.250" ve "1,250" 1250 (üçlü grup binliktir) · "1.250,5" 1250,5; anlaşılmazsa null */
export function groupedNum(s) {
  s = String(s ?? '').trim();
  if (/^[1-9]\d{0,2}([.,])\d{3}(?:\1\d{3})*$/.test(s)) return +s.replace(/[.,]/g, '');
  const m = /^([1-9]\d{0,2}(?:([.,])\d{3})(?:\2\d{3})*)([.,])(\d+)$/.exec(s);
  if (m && m[2] !== m[3]) return +`${m[1].replace(/[.,]/g, '')}.${m[4]}`;
  return /^\d+(?:[.,]\d+)?$/.test(s) ? +s.replace(',', '.') : null;
}
/**
 * '6/10/16' · '6;10;16' · '6-63' (aralık değil, iki uç değer: [6, 63]) · [6,10] · 16 → sayı dizisi (artan, tekrarsız).
 * Virgül: birden çok virgül varsa ve başka ayraç yoksa liste ayracıdır ("6,10,16"); tek virgül ondalıktır ("2,5", "0,75", "1,6"),
 * ancak iki yanı da tam sayı (sol yan 0 değil), sağ yanı en az iki haneli, 0 ile başlamıyor ve sol yandan büyükse liste sayılır ("6,10" → [6, 10]).
 */
export function toNumList(v) {
  if (v == null || v === '') return [];
  let arr;
  if (Array.isArray(v)) arr = v.flatMap((x) => (typeof x === 'string' ? toNumList(x) : [x]));
  else if (typeof v === 'number') arr = [v];
  else {
    // rakamlar arasındaki tire liste ayracıdır ("6-63"); baştaki eksi işareti korunur
    const s = String(v).trim().replace(/(\d)\s*[-–]\s*(?=\d)/g, '$1;');
    const commas = (s.match(/,/g) || []).length;
    const pair = commas === 1 && !/[;/|\s]/.test(s) ? /^([1-9]\d*),([1-9]\d+)$/.exec(s) : null;
    if (pair && +pair[2] > +pair[1]) arr = [pair[1], pair[2]];
    else arr = commas > 1 && !/[;/|]/.test(s) ? s.split(/\s*,\s*/) : s.split(/\s*[;/|]\s*|,\s+|\s+/);
  }
  const out = [];
  for (const x of arr) { const n = toNum(x); if (n != null) out.push(n); }
  return [...new Set(out)].sort((a, b) => a - b);
}
const strOrNull = (v) => (v == null || v === '' ? null : String(v).trim() || null);

/** Kimlik için güvenli parça: Türkçe katlanmış, küçük harf, [a-z0-9.-] */
export const slug = (s) => fold(s).replace(/[^a-z0-9.+]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

/** Üretici + parça numarasından (yoksa açıklamadan) kimlik önerisi */
export function makeId(rec, prefix = 'user') {
  const parts = [prefix, rec.manufacturer && slug(rec.manufacturer), rec.partNo ? slug(rec.partNo) : slug(rec.description || rec.kind || 'kayit')].filter(Boolean);
  return parts.join('-').replace(/-{2,}/g, '-').slice(0, 120) || `${prefix}-kayit`;
}

const NUM_KEYS = {
  electrical: ['Ue', 'Ui', 'f', 'Icn_kA', 'Icu_kA', 'Ics_kA', 'Icw_kA', 'S_mm2', 'R20_ohm_km', 'X_ohm_km', 'Tmax_C', 'Sr_kVA', 'Ur_hv_kV', 'Ur_lv_V', 'uk_pct', 'Pk_W', 'P0_W', 'P_W'],
  losses: ['Pv_W_per_pole_at_In', 'P0_W', 'Pk_W', 'P_W'],
  mech: ['W', 'H', 'D', 'weight_kg'],
  commercial: ['price'],
};

/**
 * Kaydı kanonik biçime getirir (kopya döner; girdi değişmez): sayı dizgileri sayıya, In/IdN tekil değer → dizi,
 * eksik nesne alanları → varsayılan; büyük/küçük harf (kind, curve, rcdType); kimlik yoksa üretilir.
 */
export function normalizeRecord(input, { idPrefix = 'user', sourceType = null } = {}) {
  const r = structuredClone(input ?? {});
  r.kind = String(r.kind || 'OTHER').trim().toUpperCase();
  if (r.kind === 'TRANSFORMER') r.kind = 'TRAFO';
  if (r.kind === 'RCCB') r.kind = 'RCD';
  for (const k of ['manufacturer', 'partNo', 'series']) r[k] = strOrNull(r[k]);
  r.description = String(r.description ?? '').trim() || [r.manufacturer, r.partNo].filter(Boolean).join(' ') || KINDS[r.kind] || r.kind;
  r.tags = Array.isArray(r.tags) ? r.tags.map(String).filter(Boolean) : r.tags ? String(r.tags).split(/[,;]/).map((s) => s.trim()).filter(Boolean) : [];
  const cl = r.classification = { etim: null, etimVersion: null, eclass: null, irdi: [], ...(r.classification || {}) };
  if (cl.etim) { const m = /EC\s*0*(\d{1,6})/i.exec(String(cl.etim)); cl.etim = m ? 'EC' + m[1].padStart(6, '0') : strOrNull(cl.etim); }
  cl.etim = cl.etim || null; cl.etimVersion = strOrNull(cl.etimVersion); cl.eclass = strOrNull(cl.eclass);
  if (!Array.isArray(cl.irdi)) cl.irdi = cl.irdi ? [String(cl.irdi)] : [];
  if (cl.features != null && !Array.isArray(cl.features)) delete cl.features;
  const el = r.electrical = { ...(r.electrical || {}) };
  if (el.In != null) el.In = toNumList(el.In);
  if (el.IdN_mA != null) el.IdN_mA = toNumList(el.IdN_mA);
  if (el.cores != null) el.cores = toNumList(el.cores).map(Math.round);
  if (el.Uc_V != null) el.Uc_V = toNumList(el.Uc_V); // d3c/eplanrules
  for (const k of ['auxNO', 'auxNC']) if (el[k] != null) { const n = Math.round(toNum(el[k]) ?? NaN); if (n >= 0) el[k] = n; else delete el[k]; }
  if (el.UcType != null) { const t = String(el.UcType).toUpperCase().replace(/[^A-Z]/g, ''); el.UcType = t === 'UC' || t === 'ACDC' ? 'ACDC' : t === 'DC' ? 'DC' : t === 'AC' ? 'AC' : undefined; }
  if (el.utilCat != null) el.utilCat = strOrNull(el.utilCat);
  if (el.poles != null) { const p = polesOf(el.poles); if (p) el.poles = p; else delete el.poles; }
  for (const k of NUM_KEYS.electrical) if (el[k] != null) { const n = toNum(el[k]); if (n == null) delete el[k]; else el[k] = n; }
  if (el.rcdType) el.rcdType = String(el.rcdType).toUpperCase().replace(/^TİP|^TIP|^TYPE/i, '').trim();
  if (el.mat) el.mat = /^al/i.test(el.mat) ? 'Al' : 'Cu';
  for (const k of ['std', 'insulation', 'U0U', 'vector', 'cooling']) if (el[k] != null) el[k] = strOrNull(el[k]);
  for (const k of Object.keys(el)) if (el[k] === undefined || el[k] === '' || (Array.isArray(el[k]) && !el[k].length)) delete el[k];
  if (r.trip && typeof r.trip === 'object') {
    r.trip = { params: {}, ...r.trip };
    if (r.trip.params.curve) r.trip.params.curve = String(r.trip.params.curve).toUpperCase();
  } else r.trip = null;
  for (const key of ['losses', 'mech', 'commercial']) {
    if (r[key] && typeof r[key] === 'object') {
      r[key] = { ...r[key] };
      for (const k of NUM_KEYS[key]) if (r[key][k] != null) { const n = toNum(r[key][k]); if (n == null) delete r[key][k]; else r[key][k] = n; }
    } else r[key] = null;
  }
  if (r.pv != null) r.pv = normalizePv(r.pv, r.kind, toNum); // d2z/pvstrings
  if (r.dc != null) r.dc = normalizeDc(r.dc, r.kind, toNum); // d3a/dcsys
  if (r.ex != null) { r.ex = normalizeEx(r.ex); if (r.ex == null) delete r.ex; } // d3b/atex
  r.functionTemplates = Array.isArray(r.functionTemplates) ? r.functionTemplates : [];
  r.accessories = Array.isArray(r.accessories) ? r.accessories : [];
  r.source = { type: sourceType || 'user', ...(r.source || {}) };
  if (sourceType) r.source.type = sourceType;
  if (!SOURCE_TYPES.includes(r.source.type)) r.source.type = 'user';
  r.id = String(r.id ?? '').trim() || makeId(r, idPrefix);
  return r;
}

// ---------------------------------------------------------------- doğrulama

/**
 * Kayıt doğrulaması: şema + anlam denetimleri.
 * @returns {{ok: boolean, errors: {path, msg}[], warnings: {path, msg}[]}}
 */
export function validateRecord(rec) {
  const errors = validateSchema(rec, RECORD_SCHEMA);
  const warnings = [];
  const w = (path, msg) => warnings.push({ path, msg });
  const e = (path, msg) => errors.push({ path, msg });
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return { ok: false, errors: errors.length ? errors : [{ path: '/', msg: t('nesne değil') }], warnings };
  for (const k of Object.keys(rec)) if (!RECORD_SCHEMA.properties[k] && !k.startsWith('x-')) w(`/${k}`, t('bilinmeyen alan (korunur; eklenti alanı için "x-" öneki kullanın)'));
  const el = rec.electrical || {};
  const In = Array.isArray(el.In) ? el.In : [];
  if (In.some((x, i) => i && x <= In[i - 1])) e('/electrical/In', t('artan sırada ve tekrarsız olmalı'));
  const isDev = DEVICE_KINDS.includes(rec.kind);
  if (isDev && rec.kind !== 'RCD' && !In.length) e('/electrical/In', t('{kind} için anma akımı (In) gerekli', { kind: rec.kind }));
  if (rec.kind === 'RCD' && !In.length) w('/electrical/In', t('RCCB anma akımı (In) girilmemiş'));
  if ((rec.kind === 'MCB' || rec.kind === 'RCBO')) {
    const c = rec.trip?.params?.curve;
    if (!c) e('/trip/params/curve', t('MCB için eğri (B/C/D) gerekli'));
    else if (!CURVES.includes(c)) w('/trip/params/curve', t('bilinmeyen eğri: {curve}', { curve: c }));
    if (el.Icn_kA == null) w('/electrical/Icn_kA', t('kısa devre kesme kapasitesi (Icn) yok'));
  }
  if (rec.kind === 'MCCB' || rec.kind === 'ACB') {
    if (el.Icu_kA == null) w('/electrical/Icu_kA', t('nihai kesme kapasitesi (Icu) yok'));
    if (el.Ics_kA != null && el.Icu_kA != null && el.Ics_kA > el.Icu_kA + 1e-9) e('/electrical/Ics_kA', t('Ics, Icu değerinden büyük olamaz'));
  }
  if (el.Ics_kA != null && el.Icn_kA != null && el.Ics_kA > el.Icn_kA + 1e-9) e('/electrical/Ics_kA', t('Ics, Icn değerinden büyük olamaz'));
  if ((rec.kind === 'RCD' || rec.kind === 'RCBO') && !(el.IdN_mA?.length)) e('/electrical/IdN_mA', t('anma kaçak akımı (IΔn) gerekli'));
  if (Array.isArray(el.IdN_mA) && el.IdN_mA.some((x, i) => i && x <= el.IdN_mA[i - 1])) e('/electrical/IdN_mA', t('artan sırada ve tekrarsız olmalı'));
  if (rec.kind === 'CABLE') {
    if (!(el.S_mm2 > 0)) e('/electrical/S_mm2', t('kablo kesiti gerekli'));
    if (!el.mat) w('/electrical/mat', t('iletken malzemesi yok (Cu kabul edilir)'));
    if (el.R20_ohm_km > 0 && el.S_mm2 > 0) {
      // ρ20 (Cu 0,017241, Al 0,028264 Ω·mm²/m; IEC 60028 / IEC 60889) ile kaba makullük: R20·S ≈ 17…25 (Cu), 28…40 (Al) Ω·mm²/km
      const k = el.R20_ohm_km * el.S_mm2, [lo, hi] = el.mat === 'Al' ? [25, 45] : [15, 26];
      if (k < lo || k > hi) w('/electrical/R20_ohm_km', t('R20·S = {k} Ω·mm²/km kesitle uyumsuz görünüyor', { k: k.toFixed(1) }));
    }
  }
  if (rec.kind === 'TRAFO') {
    if (!(el.Sr_kVA > 0)) e('/electrical/Sr_kVA', t('trafo anma gücü (Sr) gerekli'));
    if (!(el.uk_pct > 0)) e('/electrical/uk_pct', t('kısa devre gerilimi (uk) gerekli'));
    if (el.Pk_W > 0 && el.Sr_kVA > 0 && el.Pk_W > el.Sr_kVA * 1000 * 0.05) w('/electrical/Pk_W', t('Pk, Sr\'nin %5\'inden büyük: birim (W/kW) denetleyin'));
    if (el.uk_pct > 25) w('/electrical/uk_pct', t('uk % olarak girilmeli'));
  }
  if (rec.source?.type === 'generic' && !rec.source.ref) e('/source/ref', t('jenerik kayıtta dayanak (ref) zorunlu'));
  { const p = checkPv(rec, validateSchema); errors.push(...p.errors); warnings.push(...p.warnings); } // d2z/pvstrings
  { const p = checkDc(rec, validateSchema); errors.push(...p.errors); warnings.push(...p.warnings); } // d3a/dcsys
  { const p = checkEx(rec, validateSchema); errors.push(...p.errors); warnings.push(...p.warnings); } // d3b/atex
  if (rec.trip?.curve_points) for (const side of ['lo', 'hi', 'hi_InGt32']) {
    const p = rec.trip.curve_points[side];
    if (Array.isArray(p) && p.some(([I, t]) => !(I > 0) || !(t > 0))) e(`/trip/curve_points/${side}`, t('akım ve süre pozitif olmalı'));
  }
  return { ok: !errors.length, errors, warnings };
}

/** Paket (ya da dizi / tek kayıt) → kayıt listesi; şema adı denetlenir */
export function packageItems(pkg) {
  if (Array.isArray(pkg)) return pkg;
  if (!pkg || typeof pkg !== 'object') throw new Error(t('Katalog verisi nesne ya da dizi olmalı'));
  if (Array.isArray(pkg.items)) {
    if (pkg.schema && pkg.schema !== CATALOG_SCHEMA) throw new Error(t('Desteklenmeyen katalog şeması: {schema}', { schema: pkg.schema }));
    return pkg.items;
  }
  if (pkg.id || pkg.kind) return [pkg];
  throw new Error(t('Katalog paketi "items" dizisi içermiyor'));
}

/** Kayıt listesi → paket */
export function makePackage(items, meta = {}) {
  return { schema: CATALOG_SCHEMA, name: meta.name || 'VoltCAD katalog', ...(meta.description ? { description: meta.description } : {}), ...(meta.notice ? { notice: meta.notice } : {}), items: items.map((x) => structuredClone(x)) };
}

// ---------------------------------------------------------------- depo

/**
 * Katmanlı katalog deposu. Kayıtlar kanonik ve doğrulanmış olarak tutulur.
 * get(id): proje > kullanıcı > jenerik. version: her değişiklikte artar (arayüz yenileme).
 */
export class CatalogStore {
  constructor() {
    this.layers = { project: new Map(), user: new Map(), generic: new Map() };
    this.version = 0;
    this.listeners = new Set();
  }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _changed(layer) { this.version++; for (const fn of [...this.listeners]) { try { fn(layer); } catch { /* yok say */ } } }
  _layer(layer) { const m = this.layers[layer]; if (!m) throw new Error(t('Bilinmeyen katalog katmanı: {layer}', { layer })); return m; }

  /** Tek kayıt ekler/değiştirir; geçersizse Error (mesajda ilk hatalar) */
  put(layer, rec, { normalize = true, silent = false } = {}) {
    const m = this._layer(layer);
    const r = normalize ? normalizeRecord(rec, { idPrefix: layer === 'generic' ? 'gen' : 'user', sourceType: layer === 'generic' ? 'generic' : null }) : rec;
    const v = validateRecord(r);
    if (!v.ok) throw new Error(`${r.id || '?'}: ${v.errors.slice(0, 3).map((x) => `${x.path} ${x.msg}`).join('; ')}`);
    m.set(r.id, r);
    if (!silent) this._changed(layer);
    return r;
  }

  /**
   * Paket/dizi yükler. replace: katmanı önce boşaltır. onConflict: 'replace' | 'skip' | 'rename' (aynı kimlik katmanda varsa).
   * @returns {{added: string[], replaced: string[], skipped: string[], errors: {index, id, msg}[]}}
   */
  load(layer, data, { replace = false, onConflict = 'replace' } = {}) {
    const m = this._layer(layer);
    const items = packageItems(data);
    if (replace) m.clear();
    const out = { added: [], replaced: [], skipped: [], errors: [] };
    items.forEach((x, index) => {
      try {
        let r = normalizeRecord(x, { idPrefix: layer === 'generic' ? 'gen' : 'user', sourceType: layer === 'generic' ? 'generic' : null });
        if (m.has(r.id)) {
          if (onConflict === 'skip') { out.skipped.push(r.id); return; }
          if (onConflict === 'rename') { let i = 2; while (m.has(`${r.id}-${i}`)) i++; r = { ...r, id: `${r.id}-${i}` }; }
        }
        const had = m.has(r.id);
        this.put(layer, r, { normalize: false, silent: true });
        (had ? out.replaced : out.added).push(r.id);
      } catch (err) { out.errors.push({ index, id: x?.id ?? null, msg: err.message }); }
    });
    this._changed(layer);
    return out;
  }

  remove(layer, id) { const ok = this._layer(layer).delete(id); if (ok) this._changed(layer); return ok; }
  clear(layer) { this._layer(layer).clear(); this._changed(layer); }
  get(id) { for (const l of LAYERS) { const r = this.layers[l].get(id); if (r) return r; } return null; }
  has(id) { return !!this.get(id); }
  layerOf(id) { return LAYERS.find((l) => this.layers[l].has(id)) || null; }
  /** Tüm kayıtlar (aynı kimlikte üst katman kazanır) — [{rec, layer}] */
  entries() {
    const seen = new Set(), out = [];
    for (const l of LAYERS) for (const r of this.layers[l].values()) if (!seen.has(r.id)) { seen.add(r.id); out.push({ rec: r, layer: l }); }
    return out;
  }
  all() { return this.entries().map((x) => x.rec); }
  size(layer = null) { return layer ? this._layer(layer).size : this.entries().length; }
  /** Kaydı proje katmanına kopyalar (.vcad kendi başına yeterli olsun); zaten projedeyse dokunmaz */
  embed(id) {
    if (this.layers.project.has(id)) return this.layers.project.get(id);
    const r = this.get(id);
    if (!r) return null;
    this.layers.project.set(id, structuredClone(r));
    this._changed('project');
    return this.layers.project.get(id);
  }
  exportPackage(layer, meta = {}) { return makePackage([...this._layer(layer).values()], { name: `${LAYER_LABEL[layer]}`, ...meta }); }
  search(q = {}) { return searchCatalog(this.entries(), q); }
  /** d3c/eplanrules: işlev gereksinimine göre süzme (functionQuery) */
  select(req = {}, opt = {}) { return functionQuery(this.entries(), req, opt); }
}

// ---------------------------------------------------------------- arama

/** Serbest metin sorgusundan yapılandırılmış süzgeçler: "c16" → eğri C, In 16; "30ma" → IΔn; "2,5mm2" → kesit; "630kva" */
export function parseQuery(text) {
  const out = { words: [], In: null, curve: null, IdN: null, S: null, Sr: null, poles: null, rcdType: null, mat: null };
  const toks = fold(text).split(/\s+/).filter(Boolean);
  for (let i = 0; i < toks.length; i++) {
    const raw = toks[i];
    let m;
    if ((raw === 'tip' || raw === 'type' || raw === 'typ') && /^(ac|a|f|b)$/.test(toks[i + 1] || '')) { out.rcdType = toks[++i].toUpperCase(); continue; }
    if ((m = /^tip(ac|a|f|b)$/.exec(raw))) { out.rcdType = m[1].toUpperCase(); continue; }
    if (raw === 'cu' || raw === 'al') { out.mat = raw === 'cu' ? 'Cu' : 'Al'; continue; }
    if ((m = /^([bcdkz])\s*(\d+(?:[.,]\d+)?)a?$/.exec(raw))) { out.curve = m[1].toUpperCase(); out.In = +m[2].replace(',', '.'); continue; }
    if ((m = /^(\d+(?:[.,]\d+)?)ma$/.exec(raw))) { out.IdN = +m[1].replace(',', '.'); continue; }
    if ((m = /^(\d+(?:[.,]\d+)*)a$/.exec(raw)) && groupedNum(m[1]) != null) { out.In = groupedNum(m[1]); continue; }
    if ((m = /^(\d+(?:[.,]\d+)?)kva$/.exec(raw))) { out.Sr = +m[1].replace(',', '.'); continue; }
    if ((m = /^(?:\d+x)?(\d+(?:[.,]\d+)?)(?:mm2|mm²|mm)$/.exec(raw))) { out.S = +m[1].replace(',', '.'); continue; }
    if ((m = /^\d+x(\d+(?:[.,]\d+)?)$/.exec(raw))) { out.S = +m[1].replace(',', '.'); out.words.push(raw.split('x')[0] + 'x'); continue; }
    if ((m = /^([1-4])p$/.exec(raw))) { out.poles = +m[1]; continue; }
    out.words.push(raw);
  }
  return out;
}

const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
/** Arama için metin yığını */
export function haystack(r) {
  const el = r.electrical || {};
  return fold([r.id, KINDS[r.kind], r.kind, r.manufacturer, r.partNo, r.series, r.description, recordText(r), r.classification?.etim, r.classification?.eclass,
    ...(r.tags || []), r.trip?.params?.curve, el.std, el.insulation, el.rcdType && `tip ${el.rcdType}`, el.cores?.map((c) => `${c}x`).join(' '),
    r.commercial?.orderNo, r.commercial?.poz_no, r.ex && `ex ${exSummary(r.ex)} ${r.ex.cert || ''}`].filter(Boolean).join(' ')); // d3b/atex: Ex işareti
}

/**
 * Katalog araması. entries: [{rec, layer}] ya da kayıt dizisi.
 * q: {text, kind, layer, sourceType, In, poles, curve, etim, mat, limit}
 * Sonuç: [{rec, layer, score}] — puan: tam kimlik/parça no eşleşmesi önde, sonra açıklama.
 */
export function searchCatalog(entries, q = {}) {
  const list = entries.map((x) => (x && x.rec ? x : { rec: x, layer: null }));
  const pq = parseQuery(q.text || '');
  const In = q.In ?? pq.In, curve = (q.curve ?? pq.curve)?.toUpperCase?.() || null, poles = q.poles ?? pq.poles;
  const kinds = q.kind ? [].concat(q.kind) : null;
  const res = [];
  for (const { rec, layer } of list) {
    if (kinds && !kinds.includes(rec.kind)) continue;
    if (q.layer && layer !== q.layer) continue;
    if (q.sourceType && rec.source?.type !== q.sourceType) continue;
    if (q.etim && rec.classification?.etim !== q.etim) continue;
    const el = rec.electrical || {};
    if ((q.mat || pq.mat) && el.mat !== (q.mat || pq.mat)) continue;
    if (pq.rcdType && el.rcdType !== pq.rcdType) continue;
    if (In != null && !(el.In || []).some((x) => near(x, In))) continue;
    if (curve && rec.trip?.params?.curve !== curve) continue;
    if (poles != null && el.poles !== poles) continue;
    if (pq.IdN != null && !(el.IdN_mA || []).some((x) => near(x, pq.IdN))) continue;
    if (pq.S != null && !(el.S_mm2 > 0 && near(el.S_mm2, pq.S))) continue;
    if (pq.Sr != null && !(el.Sr_kVA > 0 && near(el.Sr_kVA, pq.Sr))) continue;
    const hay = haystack(rec);
    if (!pq.words.every((w) => hay.includes(w))) continue;
    let score = 0;
    const id = fold(rec.id), pn = fold(rec.partNo || '');
    for (const w of pq.words) { if (id === w || pn === w) score += 100; else if (pn.startsWith(w) || id.startsWith(w)) score += 20; else if (fold(rec.description).includes(w) || fold(recordText(rec)).includes(w)) score += 5; }
    if (layer === 'project') score += 2; else if (layer === 'user') score += 1;
    res.push({ rec, layer, score });
  }
  res.sort((a, b) => b.score - a.score || KIND_KEYS.indexOf(a.rec.kind) - KIND_KEYS.indexOf(b.rec.kind) || sortKey(a.rec) - sortKey(b.rec) || a.rec.id.localeCompare(b.rec.id, 'tr'));
  return q.limit ? res.slice(0, q.limit) : res;
}
const sortKey = (r) => { if (PV_KINDS.includes(r.kind)) return pvSortKey(r); if (DC_KINDS.includes(r.kind)) return dcSortKey(r); const el = r.electrical || {}; return el.Sr_kVA ?? el.S_mm2 ?? el.In?.[0] ?? 0; };

// ---------------------------------------------------------------- d3c/eplanrules: işlev gereksinimine göre seçim sorgusu

/** Kaydın kesme kapasitesi [kA]: MCB/RCBO → Icn (IEC 60898-1), diğerleri → Icu (IEC 60947-2); yoksa öteki; bilinmiyorsa null */
export function breakingCapacity(rec) {
  const el = rec?.electrical || {};
  const v = rec?.kind === 'MCB' || rec?.kind === 'RCBO' ? el.Icn_kA ?? el.Icu_kA : el.Icu_kA ?? el.Icn_kA;
  return v == null || !Number.isFinite(+v) ? null : +v;
}
/** Kesme kapasitesi denetimi uygulanmayan türler (kısa devre akımını kesmezler: koruyucu cihaz önlerinde olmalıdır; parafudrun
 * Icu/Icn değeri yoktur, kısa devre dayanımı ayrı bir anma değeridir — IEC 61643-11) */
export const NO_BREAKING_KINDS = ['CONTACTOR', 'TERMINAL', 'CABLE', 'RAIL', 'DUCT', 'ENCLOSURE', 'SENSOR', 'LUMINAIRE', 'RCD', 'SPD'];
const ucTypeOk = (have, want) => !want || have === 'ACDC' || have === want;

/**
 * İşlev gereksinimine göre katalog süzgeci (CIHAZSEC; sıralama src/devselect.js). entries: [{rec, layer}] ya da kayıt dizisi.
 * req: {kind: tür | [türler], In: istenen anma akımı [A] (kaydın In listesinde olmalı), Ib: yük akımı [A] (seçilen In ≥ Ib),
 *   Ik_kA: kurulum yerindeki beklenen kısa devre akımı (kesme kapasitesi ≥ Ik), poles (tam eşleşme; polesMin: true → ≥),
 *   curve, Ue [V] (kaydın Ue ≥); poles dizi de olabilir ([1, 2] → biri), Uc [V] (bobin gerilimi kaydın listesinde), UcType 'AC'|'DC', NO / NC (en az yerleşik yardımcı
 *   kontak), IdN [mA] (listede), rcdType, layer, sourceType}
 * Her denetim {key, ok, have, want, text} olarak döner; bilinmeyen kayıt değeri (ör. Icn yok) başarısız sayılır (doğrulanmamış
 * seçim önerilmez). strict (varsayılan): yalnız tüm denetimleri geçenler; strict: false → hepsi, fails dolu.
 * Dönüş: [{rec, layer, In (seçilen anma akımı), Icap (kA), checks, fails, ok}]
 */
export function functionQuery(entries, req = {}, { strict = true } = {}) {
  const list = (entries || []).map((x) => (x && x.rec ? x : { rec: x, layer: null }));
  const kinds = req.kind ? [].concat(req.kind).map((k) => String(k).toUpperCase()) : null;
  const num = (v) => (v == null || v === '' || !Number.isFinite(+v) ? null : +v);
  const polesList = Array.isArray(req.poles) ? req.poles.map(num).filter((x) => x != null) : null;
  const In = num(req.In), Ib = num(req.Ib), Ik = num(req.Ik_kA), poles = polesList ? (polesList.length ? polesList[0] : null) : num(req.poles), Ue = num(req.Ue), Uc = num(req.Uc), IdN = num(req.IdN);
  const NO = num(req.NO), NC = num(req.NC);
  const curve = req.curve ? String(req.curve).toUpperCase() : null;
  const UcType = req.UcType ? String(req.UcType).toUpperCase() : null;
  const out = [];
  for (const { rec, layer } of list) {
    if (!rec) continue;
    if (kinds && !kinds.includes(rec.kind)) continue;
    if (req.layer && layer !== req.layer) continue;
    if (req.sourceType && rec.source?.type !== req.sourceType) continue;
    const el = rec.electrical || {};
    const checks = [];
    const C = (key, ok, have, want, text) => checks.push({ key, ok: !!ok, have, want, text });
    // anma akımı: istenen değer listede, yük akımı için en küçük uygun değer
    const Ins = (el.In || []).filter((x) => x > 0).slice().sort((a, b) => a - b);
    let pick = null;
    if (In != null || Ib != null) {
      const cand = Ins.filter((x) => (In == null || near(x, In)) && (Ib == null || x >= Ib - 1e-9));
      pick = cand[0] ?? null;
      const want = [In != null ? `In = ${In} A` : '', Ib != null ? `In ≥ Ib = ${Ib} A` : ''].filter(Boolean).join(', ');
      C('In', pick != null, Ins.length ? rangeText(Ins) : t('yok'), want, pick != null ? `In ${pick} A` : t('uygun anma akımı yok ({want})', { want }));
    } else pick = Ins[0] ?? null;
    const Icap = breakingCapacity(rec);
    if (Ik != null && !NO_BREAKING_KINDS.includes(rec.kind)) C('Ik', Icap != null && Icap >= Ik - 1e-9, Icap, Ik, Icap == null ? t('kesme kapasitesi bilinmiyor') : t('kesme kapasitesi {icap} kA {op} Ik {ik} kA', { icap: Icap, op: Icap >= Ik - 1e-9 ? '≥' : '<', ik: Ik }));
    if (poles != null) {
      const p = el.poles;
      const ok = p != null && (polesList ? polesList.includes(p) : req.polesMin ? p >= poles : p === poles);
      const want = polesList ? polesList.join('/') : poles;
      C('poles', ok, p ?? null, want, p == null ? t('kutup sayısı bilinmiyor') : tn('{n} kutup', p) + (req.polesMin && !polesList ? ' ' + t('(en az {n})', { n: poles }) : ok ? '' : ' ' + t('({want} gerekli)', { want })));
    }
    if (curve) C('curve', rec.trip?.params?.curve === curve, rec.trip?.params?.curve ?? null, curve, t('eğri {curve}', { curve: rec.trip?.params?.curve || '—' }) + (rec.trip?.params?.curve === curve ? '' : ' ' + t('({want} gerekli)', { want: curve })));
    if (Ue != null) C('Ue', el.Ue != null && el.Ue >= Ue - 1e-9, el.Ue ?? null, Ue, el.Ue == null ? t('işletme gerilimi bilinmiyor') : `Ue ${el.Ue} V`);
    if (Uc != null || UcType) {
      const us = el.Uc_V || [];
      const okV = Uc == null || us.some((x) => near(x, Uc));
      const okT = !UcType || (el.UcType ? ucTypeOk(el.UcType, UcType) : false);
      C('Uc', okV && okT, `${us.join('/') || '—'} V ${el.UcType || ''}`.trim(), `${Uc ?? ''} V ${UcType || ''}`.trim(),
        !us.length && Uc != null ? t('bobin gerilimi bilinmiyor') : !okV ? t('bobin {u} V ({want} V gerekli)', { u: us.join('/'), want: Uc }) : !okT ? t('bobin akım türü {type} ({want} gerekli)', { type: el.UcType || t('belirtilmemiş'), want: UcType }) : t('bobin {u} V {type}', { u: Uc ?? us.join('/'), type: UcType || el.UcType || '' }).trim());
    }
    if (NO != null && NO > 0) C('NO', (el.auxNO || 0) >= NO, el.auxNO || 0, NO, tn('{n} yardımcı NO', el.auxNO || 0) + ((el.auxNO || 0) >= NO ? '' : ' ' + t('({want} gerekli)', { want: NO })));
    if (NC != null && NC > 0) C('NC', (el.auxNC || 0) >= NC, el.auxNC || 0, NC, tn('{n} yardımcı NC', el.auxNC || 0) + ((el.auxNC || 0) >= NC ? '' : ' ' + t('({want} gerekli)', { want: NC })));
    if (IdN != null) C('IdN', (el.IdN_mA || []).some((x) => near(x, IdN)), (el.IdN_mA || []).join('/') || null, IdN, `IΔn ${(el.IdN_mA || []).join('/') || '—'} mA`);
    if (req.rcdType) C('rcdType', el.rcdType === String(req.rcdType).toUpperCase(), el.rcdType ?? null, req.rcdType, `tip ${el.rcdType || '—'}`);
    const fails = checks.filter((c) => !c.ok);
    if (strict && fails.length) continue;
    out.push({ rec, layer, In: pick, Icap, checks, fails, ok: !fails.length });
  }
  return out;
}

// ---------------------------------------------------------------- özet / görüntü

const nf = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d }));
/** In listesini kısa yazar: [6,10,…,63] → "6–63 A (10 değer)" */
export function rangeText(list, unit = 'A') {
  if (!list?.length) return '';
  if (list.length === 1) return `${nf(list[0])} ${unit}`;
  if (list.length <= 3) return `${list.map((x) => nf(x)).join('/')} ${unit}`;
  return t('{from}–{to} {unit} ({n} değer)', { from: nf(list[0]), to: nf(list[list.length - 1]), unit, n: list.length });
}

/** Tek satırlık Türkçe özet */
/** Kaydın gösterilen açıklaması: VoltCAD'in jenerik kaydı arayüz dilinde, içe aktarılan / kullanıcı metni aynen (kayıt değişmez) */
export const recordText = (r) => (r?.source?.type === 'import' ? String(r.description || '') : tData(String(r?.description || '')));
export function recordSummary(r) {
  const el = r.electrical || {}, p = [];
  if (r.kind === 'CABLE') p.push(`${nf(el.S_mm2)} mm² ${el.mat || 'Cu'}`, el.R20_ohm_km ? `R20 ${nf(el.R20_ohm_km, 4)} Ω/km` : '', el.X_ohm_km != null ? `X ${nf(el.X_ohm_km, 3)} Ω/km` : '');
  else if (PV_KINDS.includes(r.kind)) p.push(pvSummary(r)); // d2z/pvstrings
  else if (DC_KINDS.includes(r.kind)) p.push(dcSummary(r)); // d3a/dcsys
  else if (r.kind === 'TRAFO') p.push(`${nf(el.Sr_kVA, 0)} kVA`, el.uk_pct ? `uk %${nf(el.uk_pct, 1)}` : '', el.Pk_W ? `Pk ${nf(el.Pk_W / 1000, 2)} kW` : '', el.P0_W ? `P0 ${nf(el.P0_W / 1000, 3)} kW` : '');
  else {
    if (el.poles) p.push(`${el.poles}P`);
    if (r.trip?.params?.curve) p.push(r.trip.params.curve);
    if (el.In?.length) p.push(rangeText(el.In));
    if (el.IdN_mA?.length) p.push(rangeText(el.IdN_mA, 'mA') + (el.rcdType ? t(' tip {rcdType}', { rcdType: el.rcdType }) : ''));
    if (el.Uc_V?.length) p.push(`${t('bobin')} ${el.Uc_V.map((x) => nf(x, 0)).join('/')} V${el.UcType ? ' ' + (el.UcType === 'ACDC' ? 'AC/DC' : el.UcType) : ''}`); // d3c/eplanrules
    if (el.auxNO || el.auxNC) p.push(`${el.auxNO || 0}NO+${el.auxNC || 0}NC`);
    const ic = el.Icn_kA ?? el.Icu_kA;
    if (ic != null) p.push(`${nf(ic, 1)} kA`);
  }
  if (r.ex) p.push(exSummary(r.ex)); // d3b/atex
  if (r.source?.typical) p.push(t('tipik değer'));
  return p.filter(Boolean).join(', ');
}

// ---------------------------------------------------------------- koruma / açma verisi

/** IEC 60898-1 ani açma bölgesi katları (B/C/D; K ve Z üretici tanımlıdır → tipik kabul) */
export const MCB_MAG = P.mcb.mag;

/**
 * IEC 60898-1 (madde 8.6.1, zaman-akım çalışma karakteristiği tablosu) standart noktaları ile MCB bantları:
 *  1,13·In ≥ 1 sa açmaz; 1,45·In < 1 sa açar; 2,55·In 1 s < t < 60 s (In ≤ 32 A) / 120 s (In > 32 A); ani bölge MCB_MAG.
 * Değerler tek bir In için değil, In katı olarak saklanır (kayıt tüm In dizisine uyar): [[I/In, t_s]].
 * In verilmezse kayıt biçimi döner: hi (In ≤ 32 A) + hi_InGt32 (In > 32 A, 2,55·In üst süresi 120 s);
 * In verilirse o akıma uyan tek bant {unit, lo, hi} döner.
 */
export function mcbCurvePoints(curve, In = null) {
  const [m1, m2] = MCB_MAG[curve] || MCB_MAG.C;
  const hi = (t255) => [[1.45, 3600], [2.55, t255], [m2, 0.1]];
  const lo = [[1.13, 3600], [2.55, 1], [m1, 0.1]];
  if (+In > 0) return { unit: 'xIn', lo, hi: hi(+In > 32 ? 120 : 60) };
  return { unit: 'xIn', lo, hi: hi(60), hi_InGt32: hi(120) };
}

/** Kaydın açma bandı, seçilen In için: hi_InGt32 varsa In > 32 A'de o kullanılır. {unit, lo, hi} | null */
export function curvePointsFor(rec, In = null) {
  const cp = rec?.trip?.curve_points;
  if (!cp) return null;
  const hi = +In > 32 && Array.isArray(cp.hi_InGt32) && cp.hi_InGt32.length ? cp.hi_InGt32 : cp.hi;
  return { unit: cp.unit, lo: cp.lo, hi };
}

/**
 * Kaydı seçicilik/TCC cihazına çevirir (src/selectivity.js band() biçimi): {kind:'MCB', curve, In} | {kind:'MCCB', In, Ii}
 * @param {number} [In] seçilen anma akımı (yoksa kaydın ilk In'i)
 */
export function deviceFromRecord(rec, In = null) {
  if (!rec) return null;
  const I = +In || rec.electrical?.In?.[0];
  if (!(I > 0)) return null;
  const tk = rec.trip?.kind;
  if (rec.kind === 'MCCB' || rec.kind === 'ACB' || tk === 'TM' || tk === 'ETU') {
    const Iix = +rec.trip?.params?.Ii_x > 0 ? +rec.trip.params.Ii_x : 10;
    return { kind: 'MCCB', In: I, Ii: Iix * I, catalogId: rec.id };
  }
  if (rec.kind === 'MCB' || rec.kind === 'RCBO') return { kind: 'MCB', curve: rec.trip?.params?.curve || 'C', In: I, catalogId: rec.id };
  return null;
}

/** Kutup başına kayıp [W] (In'de): losses.table (In → W) > Pv_W_per_pole_at_In > null */
export function poleLossOf(rec, In) {
  const L = rec?.losses;
  if (!L) return null;
  if (Array.isArray(L.table) && L.table.length) {
    const t = [...L.table].sort((a, b) => a[0] - b[0]);
    const row = t.find(([i]) => In <= i + 1e-9) || t[t.length - 1];
    return row[1];
  }
  return L.Pv_W_per_pole_at_In ?? null;
}

/** Kaydın In dizisinde istenen akıma en uygun değer: tam eşleşme, yoksa ≥ olan en küçük, yoksa en büyük */
export function pickIn(rec, want) {
  const list = rec?.electrical?.In || [];
  if (!list.length) return null;
  if (!(+want > 0)) return list[0];
  return list.find((x) => near(x, +want)) ?? list.find((x) => x >= +want) ?? list[list.length - 1];
}

// ---------------------------------------------------------------- akıllı nesneler

const setF = (obj, key, val, changes, where) => {
  if (val === undefined) return;
  const old = obj[key];
  if (old === val || (typeof old === 'number' && typeof val === 'number' && near(old, val))) return;
  obj[key] = val; changes.push({ where, field: key, from: old, to: val });
};
/** Alanı siler (değer yoksa/boşsa değişiklik yazmaz) */
const clrF = (obj, key, changes, where) => {
  if (obj[key] == null || obj[key] === '') { delete obj[key]; return; }
  const old = obj[key];
  delete obj[key]; changes.push({ where, field: key, from: old, to: null });
};

/** Trafo kaydı → proje kaynağı alanları (src/sc60909.js: Sr kVA, uk %, Pk kW, Ur V) */
export function transformerFromRecord(rec) {
  const el = rec?.electrical || {};
  if (rec?.kind !== 'TRAFO' || !(el.Sr_kVA > 0)) return null;
  return { Sr: el.Sr_kVA, uk: el.uk_pct, Pk: el.Pk_W != null ? +(el.Pk_W / 1000).toFixed(4) : undefined, P0: el.P0_W != null ? +(el.P0_W / 1000).toFixed(4) : undefined, Ur: el.Ur_lv_V };
}
/** Proje kaynağına (project.source) trafo kaydını uygular; değişiklik listesi döner */
export function applyTransformer(src, rec, changes = [], where = t('Kaynak')) {
  const tr = transformerFromRecord(rec);
  if (!tr) throw new Error(t('{id}: trafo kaydı değil ya da Sr yok', { id: rec?.id }));
  for (const k of ['Sr', 'uk', 'Pk', 'P0', 'Ur']) if (tr[k] != null) setF(src, k, tr[k], changes, where);
  setF(src, 'catalogId', rec.id, changes, where);
  return changes;
}

/** Kablo adı: "NYY 5x16", "NYM 3x2,5" (ondalık virgül, panel.js yazımıyla uyumlu) */
export function cableName(type, cores, S) { return `${type} ${cores}x${String(+(+S).toFixed(2)).replace('.', ',')}`; }
/** Kablo kaydı → {S, mat, R20, X, type, cores} */
export function cableFromRecord(rec, { phase = '3F', pe = true } = {}) {
  const el = rec?.electrical || {};
  if (rec?.kind !== 'CABLE' || !(el.S_mm2 > 0)) return null;
  const want = phase === '3F' ? (pe ? 5 : 4) : 3;
  const cores = el.cores?.length ? (el.cores.includes(want) ? want : el.cores.find((c) => c >= want) ?? el.cores[el.cores.length - 1]) : want;
  const type = rec.series || rec.tags?.find((t) => /^[A-Z0-9-]{2,}$/.test(t)) || rec.partNo || 'Kablo';
  return { S: el.S_mm2, mat: el.mat || 'Cu', R20: el.R20_ohm_km ?? null, X: el.X_ohm_km ?? null, type, cores, name: cableName(type, cores, el.S_mm2) };
}
/** Devre ya da besleme (pn.feeder) kablosunu kayıttan ayarlar: S, mat, cable (ad), cableCatalogId */
export function applyCable(target, rec, { phase = target?.phase || '3F', where = t('Kablo') } = {}, changes = []) {
  const c = cableFromRecord(rec, { phase, pe: target?.pe !== false });
  if (!c) throw new Error(t('{id}: kablo kaydı değil ya da kesit yok', { id: rec?.id }));
  // elle girilen Iz′ önceki kablonundur; tipi (yalıtımı) ya da damarı değişen kabloda da silinir (NYY'nin akımı N2XH'ninkinden küçüktür)
  const other = target.cableCatalogId ? target.cableCatalogId !== rec.id : !!String(target.cable ?? '').trim() && !sameCable(target.cable, c.name);
  if (+target.Iz > 0 && (+target.S !== c.S || (target.mat || 'Cu') !== c.mat || other)) clrF(target, 'Iz', changes, where);
  // önceki kablonun PE kesiti yeni kabloya taşınmaz (büyük Spe, Zs değerini olduğundan küçük gösterir)
  if (+target.Spe > 0 && (+target.S !== c.S || +target.Spe > c.S)) clrF(target, 'Spe', changes, where);
  if (+target.SN > 0) clrF(target, 'SN', changes, where); // kayıttaki kablo tam nötrlüdür
  setF(target, 'S', c.S, changes, where);
  setF(target, 'mat', c.mat, changes, where);
  setF(target, 'cable', c.name, changes, where);
  setF(target, 'cableCatalogId', rec.id, changes, where);
  return changes;
}

/**
 * Devre koruma cihazını kayıttan ayarlar (panel.js devre alanları): curve, In (kaydın In dizisinden; mevcut In uygunsa korunur),
 * RCD/RCBO için rcd/rcdIdn/rcdType, Icn (kA, bilgi), catalogId.
 * Devre modeli (panel.js) yalnız B/C/D eğrili MCB'dir: MCCB/ACB/sigorta kaydı devreye uygulanmaz (MCCB/ACB → ana şalter).
 * RCBO'nun yerine KAK'sız bir kayıt gelirse RCBO'dan gelen kaçak akım koruması (rcd, rcdCatalogId) kaldırılır.
 * Kutup sayısı devre fazına uymuyorsa (3F devrede < 3 kutup, tek faz devrede > 2 kutup) warnings dizisine uyarı yazılır.
 */
export function applyDevice(c, rec, { where = t('Devre'), In = null, warnings = null } = {}, changes = []) {
  if (!rec || !DEVICE_KINDS.includes(rec.kind)) throw new Error(t('{id}: koruma cihazı kaydı değil', { id: rec?.id }));
  if (!CIRCUIT_DEVICE_KINDS.includes(rec.kind)) throw new Error(t('{id}: {kind} devre koruması olarak kullanılamaz (devre için MCB/RCBO/RCCB kaydı gerekli; MCCB/ACB ana şalter olarak uygulanır)', { id: rec.id, kind: KINDS[rec.kind] || rec.kind }));
  const el = rec.electrical || {};
  const poles = +el.poles;
  if (poles > 0 && warnings) {
    if (c.phase === '3F' && poles < 3) warnings.push({ where, msg: t('{id}: {n} kutuplu cihaz 3 fazlı devrede (3 ya da 4 kutup gerekli)', { id: rec.id, n: poles }) });
    else if (c.phase && c.phase !== '3F' && poles > 2) warnings.push({ where, msg: t('{id}: {n} kutuplu cihaz tek fazlı devrede', { id: rec.id, n: poles }) });
  }
  if (rec.kind !== 'RCD' && rec.kind !== 'RCBO' && c.rcdCatalogId && c.rcdCatalogId === c.catalogId) {
    // önceki cihaz RCBO idi: tümleşik kaçak akım koruması onunla birlikte gider
    setF(c, 'rcd', false, changes, where);
    clrF(c, 'rcdCatalogId', changes, where);
  }
  const sig = () => `${+c.In || 0}${c.curve || 'B'}`, was = sig();
  if (rec.kind !== 'RCD') {
    const want = In ?? (+c.In > 0 ? +c.In : null);
    const I = pickIn(rec, want);
    if (I != null && (+c.In > 0 || In != null)) setF(c, 'In', I, changes, where);
    if (rec.trip?.params?.curve) setF(c, 'curve', rec.trip.params.curve, changes, where);
    if (el.Icn_kA != null || el.Icu_kA != null) setF(c, 'Icn', el.Icn_kA ?? el.Icu_kA, changes, where);
    else if (c.catalogId !== rec.id && c.Icn) clrF(c, 'Icn', changes, where);
  }
  if (rec.kind === 'RCD' || rec.kind === 'RCBO') {
    setF(c, 'rcd', true, changes, where);
    const idn = el.IdN_mA || [];
    if (idn.length) setF(c, 'rcdIdn', idn.find((x) => near(x, +c.rcdIdn)) ?? (idn.includes(30) ? 30 : idn[0]), changes, where);
    if (el.rcdType) setF(c, 'rcdType', el.rcdType, changes, where);
    setF(c, 'rcdCatalogId', rec.id, changes, where);
    if (rec.kind === 'RCD') return changes;
  }
  if (c.catalogId !== rec.id) for (const k of ['ecl', 'i2t']) if (c[k]) clrF(c, k, changes, where); // elle girilen enerji sınıfı ve I²t önceki cihazındır
  if (c.i2t && was !== sig()) clrF(c, 'i2t', changes, where); // aynı kaydın değişen değeri
  setF(c, 'catalogId', rec.id, changes, where);
  return changes;
}

/**
 * Pano ana şalterini kayıttan ayarlar: mainKind (MCB/MCCB), mainCurve, mainIix (Ii/In katı), mainIi, mainIn (seçilen ya da mevcut), mainCatalogId.
 * MCCB'de In otomatikse (mainIn boş) sabit Ii yazılmaz: panel.js mainDevice Ii = mainIix · (kullanılan In) hesaplar.
 * In sabitse mainIi = Ii_x · In yazılır.
 */
export function applyMainDevice(pn, rec, { In = null, where = t('Pano {name} ana şalter', { name: pn?.name || '' }) } = {}, changes = []) {
  const dev = deviceFromRecord(rec, pickIn(rec, In ?? (+pn.mainIn > 0 ? +pn.mainIn : null)));
  if (!dev) throw new Error(t('{id}: ana şalter olarak kullanılamaz (MCB/MCCB/ACB kaydı gerekli)', { id: rec?.id }));
  const fixedIn = In != null || +pn.mainIn > 0, sig = () => [+pn.mainIn || 0, pn.mainKind || 'MCB', pn.mainCurve || 'C'].join(), was = sig();
  setF(pn, 'mainKind', dev.kind, changes, where);
  if (dev.kind === 'MCB') setF(pn, 'mainCurve', dev.curve, changes, where);
  else {
    const x = recordIiX(rec);
    if (x > 0) {
      setF(pn, 'mainIix', +x.toFixed(4), changes, where);
      if (fixedIn) setF(pn, 'mainIi', x * dev.In, changes, where);
      else clrF(pn, 'mainIi', changes, where);
    } else { // kayıtta belirli bir Ii yok: 10·In girilmiş gibi yazılmaz; elle girilen ayar aynı kayıtta korunur
      if (pn.mainCatalogId !== rec.id || near(+pn.mainIi, +pn.mainIix * dev.In)) clrF(pn, 'mainIi', changes, where);
      clrF(pn, 'mainIix', changes, where);
    }
  }
  if (fixedIn) setF(pn, 'mainIn', dev.In, changes, where);
  if (pn.mainCatalogId !== rec.id) for (const k of ['mainEcl', 'mainI2t']) if (pn[k]) clrF(pn, k, changes, where);
  if (pn.mainI2t && was !== sig()) clrF(pn, 'mainI2t', changes, where);
  setF(pn, 'mainCatalogId', rec.id, changes, where);
  return changes;
}

/** Muhafaza (ENCLOSURE) ölçüleri → {W, H, D} metre (pano ısıl hesabı girdisi) */
export function enclosureFromRecord(rec) {
  const m = rec?.mech;
  if (!m || !(m.W > 0 && m.H > 0 && m.D > 0)) return null;
  return { W: m.W / 1000, H: m.H / 1000, D: m.D / 1000 };
}

/**
 * Projedeki tüm katalog başvurularını yeniden uygular (katalog değişince değerler güncellenir).
 * project: {source?, list:[pano]} (main.js panelProject). lookup: id → kayıt | null.
 * @returns {{changes: {where, field, from, to}[], missing: {where, id}[], used: string[], warnings: {where, msg}[]}}
 */
export function syncProject(project, lookup) {
  const changes = [], missing = [], used = new Set(), warnings = [];
  const get = (id, where) => { if (!id) return null; const r = lookup(id); if (!r) missing.push({ where, id }); else used.add(id); return r; };
  const safe = (fn, where) => { try { fn(); } catch (err) { missing.push({ where, id: null, msg: err.message }); } };
  const src = project?.source;
  if (src?.catalogId) { const r = get(src.catalogId, t('Kaynak')); if (r) safe(() => applyTransformer(src, r, changes), t('Kaynak')); }
  for (const pn of project?.list || []) {
    const P = t('Pano {name}', { name: pn.name });
    if (pn.mainCatalogId) { const r = get(pn.mainCatalogId, t('{panel} ana şalter', { panel: P })); if (r) safe(() => applyMainDevice(pn, r, {}, changes), P); }
    if (pn.feeder?.cableCatalogId) { const r = get(pn.feeder.cableCatalogId, t('{panel} besleme', { panel: P })); if (r) safe(() => applyCable(pn.feeder, r, { phase: '3F', where: t('{panel} besleme', { panel: P }) }, changes), P); }
    for (const c of pn.circuits || []) {
      const W = t('{panel} devre {no}', { panel: P, no: c.no });
      if (c.catalogId) { const r = get(c.catalogId, W); if (r) safe(() => applyDevice(c, r, { where: W, warnings }, changes), W); }
      if (c.rcdCatalogId && c.rcdCatalogId !== c.catalogId) { const r = get(c.rcdCatalogId, W); if (r) safe(() => applyDevice(c, r, { where: W, warnings }, changes), W); }
      if (c.cableCatalogId) { const r = get(c.cableCatalogId, W); if (r) safe(() => applyCable(c, r, { where: W }, changes), W); }
    }
  }
  return { changes, missing, used: [...used], warnings };
}

/** Projede ve çizimde başvurulan katalog kimlikleri. Bara kanalı satırında atamadan önceki kablonun kaydı değil, has(kimlik) doğruysa kanal tipinin kaydı */
export function referencedIds(project, entities = [], has = null) {
  const s = new Set();
  const add = (v) => { if (typeof v === 'string' && v) s.add(v); };
  const hat = (c) => (c?.busway ? has?.(c.busway.type) && add(c.busway.type) : add(c?.cableCatalogId));
  add(project?.source?.catalogId);
  for (const pn of project?.list || []) {
    add(pn.mainCatalogId); hat(pn.feeder);
    for (const c of pn.circuits || []) { add(c.catalogId); add(c.rcdCatalogId); hat(c); }
  }
  for (const e of entities) add(e?.catalogId);
  return [...s];
}

// ---------------------------------------------------------------- kullanıcı kütüphanesi kalıcılığı

export const LIBRARY_DB = 'voltcad-catalog';
const LIB_STORE = 'library';
const LIB_KEY = 'user';

/** Bellek kütüphane deposu (testler / IndexedDB'siz ortam) */
export function memoryLibrary() {
  let data = null;
  return { kind: 'memory', async load() { return data ? structuredClone(data) : null; }, async save(pkg) { data = structuredClone(pkg); } };
}

/** IndexedDB kütüphane deposu: tek anahtar altında paket (birkaç bin kayıt için yeterli). idb yoksa bellek deposu döner. */
export function idbLibrary(idb = globalThis.indexedDB, name = LIBRARY_DB) {
  if (!idb) return memoryLibrary();
  let dbp = null;
  const open = () => dbp || (dbp = needStorage().then(() => new Promise((res, rej) => {
    try {
      const r = idb.open(name, 1);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(LIB_STORE)) r.result.createObjectStore(LIB_STORE); };
      r.onsuccess = () => { const db = r.result; db.onversionchange = () => { db.close(); dbp = null; }; res(db); };
      r.onerror = () => { dbp = null; rej(r.error); };
      r.onblocked = () => { dbp = null; rej(new Error(t('Katalog veritabanı başka bir sekmede kilitli'))); };
    } catch (e) { dbp = null; rej(e); }
  })));
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const tx = db.transaction(LIB_STORE, mode);
      const req = fn(tx.objectStore(LIB_STORE));
      tx.oncomplete = () => res(req?.result);
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error || new Error(t('İşlem iptal edildi')));
    });
  };
  return {
    kind: 'idb',
    async load() { return (await tx('readonly', (s) => s.get(LIB_KEY))) ?? null; },
    async save(pkg) { await tx('readwrite', (s) => s.put(structuredClone(pkg), LIB_KEY)); },
  };
}
