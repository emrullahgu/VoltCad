// Şema makrosu / şablon (.vmac) biçimi ve kütüphanesi — saf mantık, DOM yok.
// Arayüz: src/ext/macros.js (VMACSAVE / SEMAMAKROKAYDET, VMACINSERT / MAKROYERLES, VMACLIB) · Biçim: docs/formats/vmac.md
// Belge: docs/features/vmac.md · Jenerik örnekler: data/macros/generic/*.vmac (VoltCAD'in kendi kurgusal çizimleri)
//
// Model (SIMARIS/EPLAN araştırması §5.3 E11; Dalga 3 planı §2.3 "vmac"):
//   Makro = seçili çizim nesneleri (taban noktasına göre göreli koordinatlar) + işlev / cihaz kayıtları + bağlantı noktaları.
//   - UID'ler göreli: her nesne "r1, r2 …" başvurusu taşır; nesneler arası UID başvuruları "{@r3}" olarak saklanır ve
//     yerleştirmede yeni UID'lerle değiştirilir (iki yerleştirme aynı UID'yi taşımaz).
//   - Cihaz etiketleri (DT) yer tutucudur: "{=-K?}" (sınıf harfi K, sayaç boş). Aynı makroda aynı sınıflı ikinci cihaz
//     "{=-K?:2}" gibi bir yuva (slot) adı taşır. Aynı yer tutucu = aynı cihaz (bobin ve kontakları ortak DT'yi paylaşır).
//     Yerleştirmede her yer tutucu hedef sayfa yapısında boş olan ilk numarayı alır (-K1 doluysa -K2): iki kez
//     yerleştirmede DT çakışmaz.
//   - Varyant = aynı makronun görünüş seti (ör. A çok hatlı, B tek hat). Nesnenin "variants" listesi yoksa her varyantta.
//   - Değer seti = şablon değişkenleri: metinlerde "{$P}" → seçilen setteki değer. "when" alanı JSON mantığıyla (eval yok)
//     nesneyi koşula bağlar (ör. priz adedi ≥ 2 ise ikinci priz).
//   - Bağlantı noktaları: makro sınırındaki tel uçları / işlev uçları (kaydedilen çizimde dışarıya bağlı ya da boşta olanlar).
//     Yerleştirmede bu noktalar hedefteki tel / uçlarla çakışırsa schemnet onları aynı potansiyele katar; kesinti noktaları
//     (KESINTI) ve potansiyel tanımları (POT) adlarıyla birleşir — ad eşlemesi (potMap) ile başka potansiyele bağlanabilir.
//   - Başvuru ağı (net): kayıtta makronun kendi schemnet potansiyelleri yer tutuculu uç adlarıyla saklanır; yerleştirme
//     sonrası aynı imza eş yapıda olmalıdır (testler ve VMACINSERT denetimi).
// Tescilli makro biçimleri (.ema/.ems/.emp/.emv vb.) okunmaz ve yazılmaz; bu biçim VoltCAD'in kendi JSON tanımıdır.
import { CadDocument, transformEntity } from './document.js';
import { t, brokenDigits } from './i18n.js';
import { leadNum } from './leadnum.js';
import { mul, translate, rotate, apply } from './geometry.js';
import { SYMBOLS, ensureSymbolBlock } from './symbols.js';
import { newUid, validUid } from './uid.js';
import { getTag, productLevels, ownStructure, DT_TAG, FN_TAG, LOC_TAG } from './devtag.js';
import { collectFunctions, functionKind, symbolSize, FN_KINDS, BN_TAG, CAP_TAG, INT_TAG, CREF_TAG, setAttr } from './devices.js';
import { splitCode, natural, formatRefdes, inherit, upCode } from './refdes.js';
import { sheetMeta, sheetStructure, pageOfModelPoint, MODEL_SHEET } from './projstruct.js';
import { buildSchemNet, isWire, layerMatcher, settingsOf as schemSettingsOf, POT_TAG, POTTYPE_TAG, POT_BLOCK, ensurePotBlock, potKey } from './schemnet.js';
import { settingsOf as crefSettings } from './crossref.js';

export const VMAC_FORMAT = 'voltcad-vmac';
export const VMAC_VERSION = 1;
export const VMAC_EXT = 'vmac';
export const VMAC_MIME = 'application/json';
/** Sınırlar (bozuk / kötü niyetli dosyaya karşı) */
export const LIMITS = { entities: 5000, blocks: 200, blockEntities: 20000, text: 4000, name: 80, desc: 2000, params: 50, valueSets: 100, variants: 16, devices: 500, connections: 500, depth: 24, bytes: 8_000_000 };

// ---------------------------------------------------------------- yer tutucular

/** DT yer tutucu: {=-K?} / {=-QA?:2} (harfler Latin A–Z, 1–3 harf; yuva adı harf/rakam/_ 1–12) */
export const DT_PH_RE = /\{=-([A-Z]{1,3})\?(?::([A-Za-z0-9_]{1,12}))?\}/g;
const DT_PH_ONE = /^\{=-([A-Z]{1,3})\?(?::([A-Za-z0-9_]{1,12}))?\}$/;
/** Değer yer tutucu: {$P}, {$IN_A} */
export const VAL_RE = /\{\$([A-Za-z_][A-Za-z0-9_]{0,31})\}/g;
/** Göreli UID başvurusu: {@r12} */
export const UREF_RE = /\{@(r\d{1,6})\}/g;

/** Yer tutucu metni → {letters, slot} ya da null */
export function parsePlaceholder(s) {
  const m = DT_PH_ONE.exec(String(s ?? '').trim());
  return m ? { letters: m[1], slot: m[2] || '', text: placeholderText(m[1], m[2] || '') } : null;
}
export const isPlaceholder = (s) => !!parsePlaceholder(s);
/** {letters, slot} → "{=-K?}" / "{=-K?:2}" */
export const placeholderText = (letters, slot = '') => `{=-${letters}?${slot ? ':' + slot : ''}}`;
/** Metindeki DT yer tutucuları (sırayla, tekil) */
export function placeholdersIn(s) {
  const out = [];
  for (const m of String(s ?? '').matchAll(DT_PH_RE)) { const t = placeholderText(m[1], m[2] || ''); if (!out.includes(t)) out.push(t); }
  return out;
}
/** Yer tutucu sırası: harf → yuva (boş yuva önce, sonra doğal sıra) */
export function placeholderOrder(a, b) {
  const pa = parsePlaceholder(a), pb = parsePlaceholder(b);
  return natural(pa?.letters, pb?.letters) || (pa?.slot ? 1 : 0) - (pb?.slot ? 1 : 0) || natural(pa?.slot, pb?.slot);
}
/** Metindeki DT yer tutucularını eşlemeyle değiştirir (eşlenmeyen olduğu gibi kalır) */
export function replacePlaceholders(s, dtMap) {
  if (typeof s !== 'string' || !s.includes('{=')) return s;
  return s.replace(DT_PH_RE, (m, L, slot) => { const k = placeholderText(L, slot || ''); return dtMap?.[k] ?? m; });
}
/** Metindeki değer yer tutucuları: bilinen anahtar → değer (bilinmeyen anahtar olduğu gibi kalır) */
export function substituteValues(s, values) {
  if (typeof s !== 'string' || !s.includes('{$')) return s;
  return s.replace(VAL_RE, (m, k) => (values && Object.prototype.hasOwnProperty.call(values, k) ? String(values[k] ?? '') : m));
}
/** Metindeki değer anahtarları */
export function valueKeysIn(s) { return [...String(s ?? '').matchAll(VAL_RE)].map((m) => m[1]); }

// ---------------------------------------------------------------- koşullar (JSON mantığı, eval yok)

const num = (v) => {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const s = String(v ?? '').trim();
  if (brokenDigits((/^[-+\d.,\s]*/.exec(s) || [''])[0].trim())) return NaN; // "1 2" 12 değildir
  return leadNum(s.replace(/\s+/g, ''), { start: true });
};
const truthy = (v) => !(v === false || v == null || v === '' || v === 0 || (typeof v === 'string' && /^(0|hayir|hayır|false|yok|no)$/i.test(v.trim())));
const OPS = new Set(['var', '==', '!=', '>', '>=', '<', '<=', 'and', 'or', '!', 'in', 'if']);
/**
 * Koşul değerlendirme. Desteklenen işlemler: {"var": "P"}, {"==": [a, b]}, "!=", ">", ">=", "<", "<=" (sayısal; virgüllü
 * ondalık kabul), {"and": [...]}, {"or": [...]}, {"!": x}, {"in": [a, [liste]]}, {"if": [koşul, a, b]}. Bilinmeyen işlem → hata.
 */
export function evalCond(c, values = {}, depth = 0) {
  if (depth > LIMITS.depth) throw new Error(t('Koşul çok derin'));
  if (c == null || typeof c !== 'object') return c;
  if (Array.isArray(c)) return c.map((x) => evalCond(x, values, depth + 1));
  const keys = Object.keys(c);
  if (keys.length !== 1 || !OPS.has(keys[0])) throw new Error(t('Bilinmeyen koşul işlemi: {ops}', { ops: keys.join(', ') }));
  const op = keys[0];
  const raw = c[op];
  const args = Array.isArray(raw) ? raw : [raw];
  const ev = (x) => evalCond(x, values, depth + 1);
  switch (op) {
    case 'var': { const k = String(ev(args[0]) ?? ''); return Object.prototype.hasOwnProperty.call(values, k) ? values[k] : args[1] ?? null; }
    case '==': case '!=': {
      const a = ev(args[0]), b = ev(args[1]);
      const na = num(a), nb = num(b);
      const eq = Number.isFinite(na) && Number.isFinite(nb) && String(a).trim() !== '' && String(b).trim() !== '' ? na === nb : String(a ?? '').trim().toLocaleUpperCase('tr') === String(b ?? '').trim().toLocaleUpperCase('tr');
      return op === '==' ? eq : !eq;
    }
    case '>': return num(ev(args[0])) > num(ev(args[1]));
    case '>=': return num(ev(args[0])) >= num(ev(args[1]));
    case '<': return num(ev(args[0])) < num(ev(args[1]));
    case '<=': return num(ev(args[0])) <= num(ev(args[1]));
    case 'and': return args.every((x) => truthy(ev(x)));
    case 'or': return args.some((x) => truthy(ev(x)));
    case '!': return !truthy(ev(args[0]));
    case 'in': { const a = ev(args[0]); const list = ev(args[1]); return Array.isArray(list) ? list.some((x) => String(x).toLocaleUpperCase('tr') === String(a).toLocaleUpperCase('tr')) : String(list ?? '').includes(String(a ?? '')); }
    case 'if': return truthy(ev(args[0])) ? ev(args[1]) : ev(args[2]);
    default: throw new Error(op);
  }
}
/** Koşul sağlanıyor mu (koşul yoksa true; değerlendirilemeyen koşul false) */
export function condHolds(c, values) {
  if (c == null) return true;
  try { return truthy(evalCond(c, values)); } catch { return false; }
}
/** Koşulun yapısal geçerliliği (yalnız bilinen işlemler, derinlik sınırı) */
export function validCond(c, depth = 0) {
  if (depth > LIMITS.depth) return false;
  if (c == null || typeof c !== 'object') return typeof c !== 'function';
  if (Array.isArray(c)) return c.every((x) => validCond(x, depth + 1));
  const k = Object.keys(c);
  return k.length === 1 && OPS.has(k[0]) && validCond(c[k[0]], depth + 1);
}

// ---------------------------------------------------------------- sürüm göçü

/**
 * Göç adımları: MIGRATIONS[v](o) sürüm v → v+1. Sürüm 0 = sürüm alanı olmayan taslak biçim (Dalga 3 tasarım taslağı):
 * {items: [{entity, views?}], base: [x, y], dt yer tutucuları köşeli parantezsiz "-K?" / "-K?2"}.
 */
export const MIGRATIONS = {
  0: (o) => {
    const base = Array.isArray(o.base) ? { x: +o.base[0] || 0, y: +o.base[1] || 0 } : { x: +o.base?.x || 0, y: +o.base?.y || 0 };
    const m = translate(-base.x, -base.y);
    const bare = /^-([A-Z]{1,3})\?([A-Za-z0-9_]{0,12})$/;
    const entities = (Array.isArray(o.items) ? o.items : []).map((it, i) => {
      const e = clean(it?.entity ?? it?.e);
      if (e && typeof e === 'object') {
        transformEntity(e, m);
        for (const a of Array.isArray(e.attribs) ? e.attribs : []) {
          const t = typeof a?.text === 'object' ? a.text?.text : a?.text;
          const mm = bare.exec(String(t ?? '').trim());
          if (mm) { const v = placeholderText(mm[1], mm[2]); if (typeof a.text === 'object') a.text.text = v; else a.text = v; }
        }
      }
      const out = { ref: `r${i + 1}`, e };
      if (Array.isArray(it?.views) && it.views.length) out.variants = it.views.map((v) => String(v).toUpperCase());
      return out;
    });
    const keys = [...new Set(entities.flatMap((x) => x.variants || []))];
    return {
      ...o, format: VMAC_FORMAT, version: 1, items: undefined, base: { x: 0, y: 0 }, entities,
      variants: keys.length ? keys.map((k) => ({ key: k, label: k })) : [{ key: 'A', label: t('Varsayılan') }],
    };
  },
};
/** Eski sürümü güncel sürüme taşır (yeni nesne döner; girdi değişmez). Daha yeni sürüm → hata */
export function migrateMacro(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error(t('Geçersiz makro (JSON nesnesi bekleniyor)'));
  let o = clean(input);
  let v = Number.isInteger(o.version) ? o.version : (o.format === VMAC_FORMAT ? NaN : 0);
  if (!Number.isFinite(v) || v < 0) throw new Error(t('Makro sürümü okunamadı'));
  if (v > VMAC_VERSION) throw new Error(t('Makro sürümü {v}: bu VoltCAD en çok {max} okur (programı güncelleyin)', { v, max: VMAC_VERSION }));
  while (v < VMAC_VERSION) {
    const f = MIGRATIONS[v];
    if (!f) throw new Error(t('Sürüm {v} için dönüşüm tanımlı değil', { v }));
    o = f(o);
    v = o.version;
  }
  return o;
}

// ---------------------------------------------------------------- doğrulama

const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
/** Derin kopya + tehlikeli anahtarların atılması (yalnız JSON değerleri) */
function clean(v, depth = 0) {
  if (depth > 64) return null;
  if (v == null || typeof v === 'boolean' || typeof v === 'string') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (Array.isArray(v)) return v.map((x) => clean(x, depth + 1));
  if (typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v)) if (!BAD_KEYS.has(k) && v[k] !== undefined && typeof v[k] !== 'function') o[k] = clean(v[k], depth + 1);
    return o;
  }
  return null;
}
const str = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, max);
const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;
const VKEY_RE = /^[A-Z0-9_]{1,8}$/;

/**
 * Makroyu doğrular ve temizler (göç dahil). Geçersizse hata fırlatır.
 * @returns {object} normalize edilmiş makro (girdiden bağımsız kopya)
 */
export function normalizeMacro(input) {
  const o = migrateMacro(input);
  if (o.format !== VMAC_FORMAT) throw new Error(t('Biçim "{format}" değil "{expected}"', { format: o.format, expected: VMAC_FORMAT }));
  const m = {
    format: VMAC_FORMAT, version: VMAC_VERSION,
    name: str(o.name, LIMITS.name).trim() || t('Adsız makro'),
    desc: str(o.desc, LIMITS.desc), category: str(o.category, 40).trim(), source: str(o.source, 200).trim(),
    created: str(o.created, 40), units: str(o.units, 16), base: { x: 0, y: 0 },
  };
  // varyantlar
  const vs = [];
  for (const v of Array.isArray(o.variants) ? o.variants.slice(0, LIMITS.variants) : []) {
    const key = str(v?.key, 8).toUpperCase();
    if (!VKEY_RE.test(key) || vs.some((x) => x.key === key)) continue;
    vs.push({ key, label: str(v.label, 60).trim() || key, ...(v.desc ? { desc: str(v.desc, 400) } : {}) });
  }
  if (!vs.length) vs.push({ key: 'A', label: t('Varsayılan') });
  m.variants = vs;
  m.defaultVariant = vs.some((v) => v.key === String(o.defaultVariant ?? '').toUpperCase()) ? String(o.defaultVariant).toUpperCase() : vs[0].key;
  const vkeys = new Set(vs.map((v) => v.key));
  // parametreler ve değer setleri
  m.params = [];
  for (const p of Array.isArray(o.params) ? o.params.slice(0, LIMITS.params) : []) {
    const key = str(p?.key, 32);
    if (!KEY_RE.test(key) || m.params.some((x) => x.key === key)) continue;
    m.params.push({ key, label: str(p.label, 60).trim() || key, unit: str(p.unit, 16), default: str(p.default, 200) });
  }
  m.valueSets = [];
  for (const s of Array.isArray(o.valueSets) ? o.valueSets.slice(0, LIMITS.valueSets) : []) {
    const key = str(s?.key, 32).trim();
    if (!key || m.valueSets.some((x) => x.key === key)) continue;
    const values = {};
    if (s.values && typeof s.values === 'object') for (const [k, v] of Object.entries(s.values)) if (KEY_RE.test(k) && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) values[k] = typeof v === 'string' ? str(v, 200) : v;
    m.valueSets.push({ key, label: str(s.label, 60).trim() || key, values });
  }
  m.defaultValueSet = m.valueSets.some((s) => s.key === o.defaultValueSet) ? o.defaultValueSet : (m.valueSets[0]?.key || '');
  // nesneler
  const ents = Array.isArray(o.entities) ? o.entities : [];
  if (ents.length > LIMITS.entities) throw new Error(t('Makroda çok fazla nesne ({n} > {max})', { n: ents.length, max: LIMITS.entities }));
  const refs = new Set();
  m.entities = [];
  for (const it of ents) {
    const e = it?.e;
    if (!e || typeof e !== 'object' || Array.isArray(e) || typeof e.type !== 'string' || !/^[A-Z0-9_]{1,40}$/.test(e.type)) continue;
    let ref = str(it.ref, 8);
    if (!/^r\d{1,6}$/.test(ref) || refs.has(ref)) { let i = refs.size + 1; while (refs.has(`r${i}`)) i++; ref = `r${i}`; }
    refs.add(ref);
    const x = { ref, e: clean(e) };
    delete x.e.uid; delete x.e.handle; delete x.e.ownerHandle;
    if (Array.isArray(it.variants)) { const l = [...new Set(it.variants.map((k) => String(k).toUpperCase()).filter((k) => vkeys.has(k)))]; if (l.length && l.length < vkeys.size) x.variants = l; }
    if (it.when != null && validCond(it.when)) x.when = clean(it.when);
    m.entities.push(x);
  }
  // bloklar (VoltCAD sembolleri dışındakiler)
  m.blocks = {};
  let nb = 0, nbe = 0;
  if (o.blocks && typeof o.blocks === 'object') {
    for (const [name, b] of Object.entries(o.blocks)) {
      if (++nb > LIMITS.blocks) throw new Error(t('Makroda çok fazla blok tanımı'));
      const nm = str(name, 255);
      if (!nm || BAD_KEYS.has(nm) || !b || typeof b !== 'object' || !Array.isArray(b.entities)) continue;
      nbe += b.entities.length;
      if (nbe > LIMITS.blockEntities) throw new Error(t('Makro blok tanımları çok büyük'));
      const bp = b.basePoint || {};
      m.blocks[nm] = { name: nm, basePoint: { x: +bp.x || 0, y: +bp.y || 0, z: +bp.z || 0 }, entities: clean(b.entities).filter((x) => x && typeof x === 'object' && typeof x.type === 'string') };
    }
  }
  // cihaz, bağlantı, potansiyel ve başvuru ağı kayıtları (bilgi amaçlı; yerleştirmede yeniden hesaplanabilir)
  m.devices = (Array.isArray(o.devices) ? o.devices.slice(0, LIMITS.devices) : []).filter((d) => parsePlaceholder(d?.ph) || typeof d?.dt === 'string').map((d) => ({
    ...(d.ph && parsePlaceholder(d.ph) ? { ph: parsePlaceholder(d.ph).text } : { dt: str(d.dt, 40) }),
    letters: str(d.letters, 3), kind: FN_KINDS[d.kind] ? d.kind : '', label: str(d.label, 80),
    functions: (Array.isArray(d.functions) ? d.functions : []).filter((r) => refs.has(r)), cap: str(d.cap, 40), ...(d.part ? { part: str(d.part, 80) } : {}),
  }));
  m.connections = (Array.isArray(o.connections) ? o.connections.slice(0, LIMITS.connections) : []).filter((c) => Number.isFinite(+c?.x) && Number.isFinite(+c?.y)).map((c, i) => ({
    key: str(c.key, 12) || `C${i + 1}`, x: +c.x, y: +c.y, kind: ['pin', 'wire', 'def'].includes(c.kind) ? c.kind : 'wire', ref: refs.has(c.ref) ? c.ref : '',
    pin: str(c.pin, 24), pot: str(c.pot, 32), ...(c.outside ? { outside: true } : {}),
    ...(Array.isArray(c.variants) ? { variants: c.variants.map((k) => String(k).toUpperCase()).filter((k) => vkeys.has(k)) } : {}),
  }));
  m.potentials = [...new Set((Array.isArray(o.potentials) ? o.potentials : []).map((p) => str(p, 32).trim()).filter(Boolean))].slice(0, 200);
  m.net = {};
  if (o.net && typeof o.net === 'object') {
    for (const [k, list] of Object.entries(o.net)) {
      if (!vkeys.has(k) || !Array.isArray(list)) continue;
      m.net[k] = list.slice(0, 5000).map((p) => ({ name: str(p?.name, 32), type: str(p?.type, 8), pins: (Array.isArray(p?.pins) ? p.pins : []).map((x) => str(x, 80)) }));
    }
  }
  if (o.bbox && Array.isArray(o.bbox) && o.bbox.length === 4 && o.bbox.every((x) => Number.isFinite(+x))) m.bbox = o.bbox.map(Number);
  else m.bbox = macroBBox(m);
  return m;
}

/** Metin → makro (JSON + göç + doğrulama) */
export function parseVmac(text) {
  const s = typeof text === 'string' ? text : new TextDecoder().decode(text);
  if (s.length > LIMITS.bytes) throw new Error(t('Makro dosyası çok büyük'));
  let o;
  try { o = JSON.parse(s.replace(/^﻿/, '')); } catch (err) { throw new Error(t('.vmac okunamadı (JSON değil): {msg}', { msg: err.message })); }
  return normalizeMacro(o);
}
/** Makro → .vmac metni (alan sırası sabit, okunabilir JSON) */
export function serializeVmac(macro) {
  const m = normalizeMacro(macro);
  const out = {
    format: m.format, version: m.version, name: m.name, desc: m.desc, category: m.category, source: m.source, created: m.created, units: m.units,
    base: m.base, bbox: m.bbox.map((x) => Math.round(x * 1e6) / 1e6), variants: m.variants, defaultVariant: m.defaultVariant,
    params: m.params, valueSets: m.valueSets, defaultValueSet: m.defaultValueSet, potentials: m.potentials, devices: m.devices,
    connections: m.connections, net: m.net, blocks: m.blocks, entities: m.entities,
  };
  return JSON.stringify(out, null, 1) + '\n';
}

// ---------------------------------------------------------------- geometri yardımcıları

const PT_KEYS = ['startPoint', 'endPoint', 'center', 'insertionPoint', 'position', 'basePoint'];
/** Makro sınır kutusu [x0, y0, x1, y1] (yaklaşık: noktalar, köşeler, INSERT ölçeği) */
export function macroBBox(m, variant = null) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y, r = 0) => { if (!Number.isFinite(x) || !Number.isFinite(y)) return; x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r); };
  for (const it of m.entities || []) {
    if (variant && it.variants && !it.variants.includes(variant)) continue;
    const e = it.e;
    if (!e) continue;
    const r = e.type === 'INSERT' ? Math.max(Math.abs(e.xScale ?? 1), Math.abs(e.yScale ?? 1)) * 0.5 : (e.type === 'CIRCLE' || e.type === 'ARC' ? e.radius || 0 : 0);
    for (const k of PT_KEYS) if (e[k] && typeof e[k].x === 'number' && !(e.type === 'INSERT' && k === 'basePoint')) add(e[k].x, e[k].y, k === 'insertionPoint' || k === 'center' ? r : 0);
    for (const v of Array.isArray(e.vertices) ? e.vertices : []) add(v?.x, v?.y);
  }
  return Number.isFinite(x0) ? [x0, y0, x1, y1] : [0, 0, 0, 0];
}
/** Önizleme çizgileri (makro koordinatı): [[x, y], …] listeleri — teller, çizgiler ve INSERT kutuları */
export function previewPaths(m, variant = null, max = 4000) {
  const out = [];
  for (const it of m.entities || []) {
    if (out.length >= max) break;
    if (variant && it.variants && !it.variants.includes(variant)) continue;
    const e = it.e;
    if (e.type === 'LINE' && e.startPoint && e.endPoint) out.push([[e.startPoint.x, e.startPoint.y], [e.endPoint.x, e.endPoint.y]]);
    else if ((e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D' || e.type === 'POLYLINE') && Array.isArray(e.vertices)) out.push(e.vertices.filter((v) => Number.isFinite(v?.x)).map((v) => [v.x, v.y]));
    else if (e.type === 'INSERT' && e.insertionPoint) {
      const s = Math.max(Math.abs(e.xScale ?? 1), Math.abs(e.yScale ?? 1)) * 0.35, { x, y } = e.insertionPoint;
      out.push([[x - s, y - s], [x + s, y - s], [x + s, y + s], [x - s, y + s], [x - s, y - s]]);
    } else if (e.type === 'CIRCLE' && e.center) {
      const r = e.radius || 0, q = [];
      for (let i = 0; i <= 16; i++) q.push([e.center.x + r * Math.cos(i * Math.PI / 8), e.center.y + r * Math.sin(i * Math.PI / 8)]);
      out.push(q);
    }
  }
  return out;
}
/** Yerleştirme dönüşümü: ölçek → dönme → öteleme (matris [a b c d e f]) */
export function placementMatrix(at = { x: 0, y: 0 }, rotation = 0, scale = 1) {
  const s = Number.isFinite(+scale) && +scale > 0 ? +scale : 1;
  return mul(translate(+at.x || 0, +at.y || 0), mul(rotate(+rotation || 0), [s, 0, 0, s, 0, 0]));
}

// ---------------------------------------------------------------- nesne kimliği ve metinler

/** Nesnenin tüm metin alanlarında fn(s) uygular (ATTRIB metni, TEXT / MTEXT metni; iç içe nesne yok) */
function mapTexts(e, fn) {
  const fix = (o, k) => { if (typeof o?.[k] === 'string') o[k] = fn(o[k]); else if (o?.[k] && typeof o[k] === 'object' && typeof o[k].text === 'string') o[k].text = fn(o[k].text); };
  if (e.type === 'TEXT' || e.type === 'MTEXT' || e.type === 'ATTDEF') fix(e, 'text');
  for (const a of Array.isArray(e.attribs) ? e.attribs : []) fix(a, 'text');
}
/** Derin dize dönüşümü (tüm dize değerleri; nesne anahtarları dokunulmaz) */
function mapStringsDeep(v, fn, depth = 0) {
  if (depth > 64) return v;
  if (typeof v === 'string') return fn(v);
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = mapStringsDeep(v[i], fn, depth + 1); return v; }
  if (v && typeof v === 'object') { for (const k of Object.keys(v)) v[k] = mapStringsDeep(v[k], fn, depth + 1); return v; }
  return v;
}
/** Kayıtta atılan kimlik / türetilmiş alanlar */
function stripIdentity(e) {
  delete e.uid; delete e.handle; delete e.ownerHandle; delete e._pass; delete e._srcUid; delete e._vmac; delete e._dtLock;
  for (const a of Array.isArray(e.attribs) ? e.attribs : []) { if (a && typeof a === 'object') { delete a.uid; delete a.handle; delete a.ownerHandle; } }
}
const attrTextOf = (a) => (typeof a?.text === 'object' ? a.text?.text : a?.text);
function removeAttr(e, tag) {
  if (!Array.isArray(e.attribs)) return;
  const T = String(tag).toUpperCase();
  e.attribs = e.attribs.filter((a) => !(a?.type !== 'ATTDEF' && String(a?.tag ?? '').toUpperCase() === T));
}
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------------------------------------------------------------- kayıt (MAKROKAYDET çekirdeği)

/** Bir alandaki (model / pafta) belgeye ait yerleşim: {L, li} ya da null (model) */
function spaceOf(modelDoc, spaceDoc) {
  if (!modelDoc || spaceDoc === modelDoc) return null;
  const layouts = modelDoc.layouts || [];
  for (let i = 0; i < layouts.length; i++) {
    const L = layouts[i];
    const pd = typeof modelDoc.paperDoc === 'function' ? modelDoc.paperDoc(L) : L._doc;
    if (pd === spaceDoc) return { L, li: i };
  }
  return null;
}
/** Medyan sembol boyuna göre bağlantı toleransı (schemnet ile aynı kural) */
function joinTol(st, fns) {
  if (st.tol > 0) return st.tol;
  const sizes = fns.map((f) => symbolSize(f.e)).sort((a, b) => a - b);
  return sizes.length ? 0.05 * sizes[sizes.length >> 1] : 0.5;
}

/**
 * Seçili nesnelerden makro üretir.
 * @param {object} modelDoc  proje (model) belgesi — yapı verisi, paftalar ve schemnet ayarları buradan
 * @param {object} spaceDoc  seçimin bulunduğu alan belgesi (model ya da pafta)
 * @param {Iterable<number>} ids  seçili nesne kimlikleri
 * @param {{name?, desc?, category?, base?: {x, y}, placeholders?: boolean, keepStructure?: boolean, variant?: {key, label},
 *   into?: object, params?: object[], valueSets?: object[], source?: string, now?: string}} opt
 *   placeholders (varsayılan true): DT'ler yer tutucuya çevrilir · into: mevcut makroya yeni varyant olarak eklenir
 * @returns {{macro, dtMap: Object<string, string>, warnings: string[], refOf: Map<id, ref>}}
 *   dtMap: özgün DT ("-K1") → yer tutucu
 */
export function captureMacro(modelDoc, spaceDoc, ids, opt = {}) {
  const sd = spaceDoc || modelDoc;
  const idSet = new Set(ids);
  const warnings = [];
  const base = { x: +opt.base?.x || 0, y: +opt.base?.y || 0 };
  const st = schemSettingsOf(modelDoc);
  const match = layerMatcher(st.wireLayers);
  const fnMap = crefSettings(modelDoc).fnMap;
  // türetilmiş nesneler (kontak görüntüsü, tel numarası metni, rapor) makroya girmez: yerleştirmede yeniden üretilir
  const picked = [];
  for (const id of sd.order || []) {
    if (!idSet.has(id)) continue;
    const e = sd.items.get(id)?.e;
    if (!e) continue;
    if (e._cref || e._wno != null || e._vcReport) continue;
    picked.push({ id, e });
  }
  if (!picked.length) throw new Error(t('Makroya alınacak nesne yok (kontak görüntüsü / tel numarası gibi türetilmiş nesneler alınmaz)'));
  // variant / ref
  const into = opt.into ? normalizeMacro(opt.into) : null;
  const vkey = String(opt.variant?.key || (into ? nextVariantKey(into) : 'A')).toUpperCase();
  if (!VKEY_RE.test(vkey)) throw new Error(t('Varyant anahtarı "{key}" geçersiz (A–Z, 0–9, en çok 8)', { key: vkey }));
  if (into && into.variants.some((v) => v.key === vkey)) throw new Error(t('"{name}" makrosunda {key} varyantı zaten var', { name: into.name, key: vkey }));
  let next = 1;
  const usedRefs = new Set(into ? into.entities.map((x) => x.ref) : []);
  const newRef = () => { while (usedRefs.has(`r${next}`)) next++; const r = `r${next}`; usedRefs.add(r); return r; };
  const refOf = new Map(), uidRef = new Map();
  for (const p of picked) { const r = newRef(); refOf.set(p.id, r); if (validUid(p.e.uid)) uidRef.set(p.e.uid, r); }
  // DT → yer tutucu
  const dtMap = {};
  if (opt.placeholders !== false) {
    const byLetters = new Map();
    const intoPh = new Map(); // mevcut makroya eklerken: aynı sınıfın yuvaları sırayla yeniden kullanılır
    if (into) for (const ph of collectPlaceholders(into)) { const p = parsePlaceholder(ph); if (!intoPh.has(p.letters)) intoPh.set(p.letters, []); intoPh.get(p.letters).push(ph); }
    for (const { e } of picked) {
      if (e.type !== 'INSERT') continue;
      const dt = getTag(e, DT_TAG);
      const lv = productLevels(dt);
      if (!lv) { if (dt && String(dt).trim() && !isPlaceholder(dt)) warnings.push(t('"{dt}" geçerli DT değil — olduğu gibi saklandı', { dt })); continue; }
      const { letters } = splitCode(lv[lv.length - 1]);
      const L = upCode(letters || '').replace(/[^A-Z]/g, '');
      if (!L || L.length > 3) { warnings.push(t('"{dt}": sınıf harfi yok — sabit DT olarak saklandı (yerleştirmede çakışabilir)', { dt })); continue; }
      const norm = '-' + lv.join('.');
      if (!byLetters.has(L)) byLetters.set(L, new Set());
      byLetters.get(L).add(norm);
      if (lv.length > 1) warnings.push(t('"{dt}": çok düzeyli DT — yerleştirmede tek düzeyli numara alır', { dt: norm }));
    }
    for (const [L, set] of byLetters) {
      const list = [...set].sort(natural);
      const reuse = intoPh.get(L) || [];
      list.forEach((dt, i) => { dtMap[dt] = reuse[i] || placeholderText(L, i ? String(i + 1) : ''); });
      // aynı yuva iki kez kullanılmasın (into'daki yuvalardan fazlası yeni yuva alır)
      const seen = new Set();
      for (const dt of list) { let ph = dtMap[dt]; let k = 2; while (seen.has(ph)) ph = placeholderText(L, String(list.length + k++)); dtMap[dt] = ph; seen.add(ph); }
    }
  }
  const dtKeys = Object.keys(dtMap).sort((a, b) => b.length - a.length);
  const dtRe = dtKeys.length ? new RegExp(`(?<![A-Za-z0-9.?\\-])(${dtKeys.map(escRe).join('|')})(?![A-Za-z0-9.])`, 'g') : null;
  const swapDt = (s) => (dtRe && typeof s === 'string' ? s.replace(dtRe, (m) => dtMap[m] ?? m) : s);
  // nesneler
  const m0 = translate(-base.x, -base.y);
  const blocksUsed = new Set();
  const entities = [];
  for (const p of picked) {
    const e = structuredClone(p.e);
    stripIdentity(e);
    if (opt.keepStructure !== true) { removeAttr(e, FN_TAG); removeAttr(e, LOC_TAG); }
    if (e.type === 'INSERT') {
      removeAttr(e, CREF_TAG);
      // proje blok eşlemesiyle tanınan işlev türü nesneye yazılır (makro başka projede de aynı türle çalışsın)
      const k = functionKind(p.e, fnMap);
      if (k && !e._fnKind && functionKind(p.e, null) !== k) e._fnKind = k;
      if (e.name) blocksUsed.add(e.name);
      // DT özniteliği (normalize edilmiş biçimle eşleşsin diye önce normalize)
      const dt = getTag(e, DT_TAG), lv = productLevels(dt);
      if (lv && dtMap['-' + lv.join('.')]) setAttr(e, DT_TAG, dtMap['-' + lv.join('.')]);
    }
    if (isWire(p.e, match)) { e._wire = { ...(e._wire && typeof e._wire === 'object' ? e._wire : {}) }; delete e._wire.no; }
    mapTexts(e, swapDt);
    // nesneler arası UID başvuruları göreli
    if (uidRef.size) mapStringsDeep(e, (s) => (uidRef.has(s) ? `{@${uidRef.get(s)}}` : s));
    transformEntity(e, m0);
    const it = { ref: refOf.get(p.id), e };
    if (into) it.variants = [vkey];
    entities.push(it);
  }
  // bloklar: VoltCAD sembolleri yerleştirmede yeniden üretilir; ötekiler (iç içe olanlarla) gömülür
  const blocks = into ? { ...into.blocks } : {};
  const builtin = new Set(SYMBOLS.map((s) => s.name).concat([POT_BLOCK]));
  const addBlock = (name, depth = 0) => {
    if (!name || builtin.has(name) || blocks[name] || depth > 16) return;
    const b = sd.blocks?.get?.(name) || modelDoc.blocks?.get?.(name);
    if (!b) { warnings.push(t('Blok "{name}" tanımı bulunamadı', { name })); return; }
    const bb = structuredClone({ name, basePoint: b.basePoint || { x: 0, y: 0, z: 0 }, entities: b.entities || [] });
    for (const x of bb.entities) { delete x.uid; delete x.handle; delete x.ownerHandle; delete x._pass; }
    blocks[name] = bb;
    for (const x of bb.entities) if (x?.type === 'INSERT') addBlock(x.name, depth + 1);
  };
  for (const n of blocksUsed) addBlock(n);
  // değer anahtarları (metinlerdeki {$X}) → parametre listesi
  const params = [...(into?.params || []), ...(opt.params || [])];
  for (const it of entities) mapTexts(it.e, (s) => { for (const k of valueKeysIn(s)) if (!params.some((p) => p.key === k)) params.push({ key: k, label: k, default: '' }); return s; });
  // bağlantı noktaları (kaynak çizimdeki schemnet'ten)
  const connections = [...(into?.connections || [])];
  const potNames = new Set(into?.potentials || []);
  try {
    const conns = captureConnections(modelDoc, sd, idSet, refOf, base, st);
    let ci = connections.length;
    for (const c of conns) connections.push({ ...c, key: `C${++ci}`, ...(into ? { variants: [vkey] } : {}) });
  } catch (err) { warnings.push(t('Bağlantı noktaları belirlenemedi: {msg}', { msg: err.message })); }
  for (const { e } of picked) {
    if (e.type !== 'INSERT') continue;
    const pn = String(getTag(e, POT_TAG) ?? '').trim(); if (pn) potNames.add(pn);
    const iname = String(getTag(e, INT_TAG) ?? '').trim(); if (iname && functionKind(e, fnMap) === 'interrupt') potNames.add(iname);
  }
  const variants = into ? [...into.variants, { key: vkey, label: String(opt.variant?.label || vkey).slice(0, 60) }] : [{ key: vkey, label: String(opt.variant?.label || t('Varsayılan')).slice(0, 60) }];
  // mevcut makroya ekleniyorsa varyant listesi olmayan eski nesneler yalnız eski varyantlara aittir
  const oldEntities = into ? into.entities.map((x) => (x.variants ? x : { ...x, variants: into.variants.map((v) => v.key) })) : [];
  const oldConns = into ? connections.map((c) => (c.variants || !into.connections.includes(c) ? c : { ...c, variants: into.variants.map((v) => v.key) })) : connections;
  const macro = normalizeMacro({
    format: VMAC_FORMAT, version: VMAC_VERSION,
    name: opt.name ?? into?.name ?? t('Adsız makro'), desc: opt.desc ?? into?.desc ?? '', category: opt.category ?? into?.category ?? '',
    source: opt.source ?? into?.source ?? t('Kullanıcı çizimi'), created: into?.created || opt.now || new Date().toISOString(), units: into?.units || unitsName(modelDoc),
    variants, defaultVariant: into?.defaultVariant || vkey, params, valueSets: [...(into?.valueSets || []), ...(opt.valueSets || [])],
    defaultValueSet: into?.defaultValueSet, potentials: [...potNames].sort(natural), blocks,
    entities: [...oldEntities, ...entities], connections: oldConns,
  });
  // cihaz kayıtları ve başvuru ağı (makronun kendi içinde)
  macro.devices = macroDevices(macro);
  macro.net = {};
  for (const v of macro.variants) macro.net[v.key] = macroNet(macro, { variant: v.key });
  macro.bbox = macroBBox(macro);
  return { macro, dtMap, warnings, refOf };
}
function unitsName(doc) { const u = doc?.units; return typeof u === 'number' ? (u === 4 ? 'mm' : u === 6 ? 'm' : String(u)) : String(u ?? ''); }
/** Mevcut makro için sıradaki varyant anahtarı (A, B, C …) */
export function nextVariantKey(m) {
  const used = new Set((m?.variants || []).map((v) => v.key));
  for (let i = 0; i < 26; i++) { const k = String.fromCharCode(65 + i); if (!used.has(k)) return k; }
  let i = 1; while (used.has(`V${i}`)) i++; return `V${i}`;
}
/** Makrodaki tüm DT yer tutucuları (sıralı) */
export function collectPlaceholders(m, variant = null, values = null) {
  const set = new Set();
  for (const it of m.entities || []) {
    if (!entityIncluded(it, variant, values)) continue;
    mapTexts(structuredClone(it.e), (s) => { for (const p of placeholdersIn(s)) set.add(p); return s; });
  }
  return [...set].sort(placeholderOrder);
}

/** Kaynak çizimde seçimin sınırındaki bağlantı noktaları */
function captureConnections(modelDoc, sd, idSet, refOf, base, st) {
  const sn = buildSchemNet(modelDoc);
  const inSel = (n) => n.sp.doc === sd && (n.t === 'pin' ? idSet.has(n.fn.id) : n.t === 'def' ? idSet.has(n.id) : idSet.has(n.wire.id));
  const spNodes = sn.nodes.filter((n) => n.sp.doc === sd);
  const selNodes = spNodes.filter(inSel);
  const tol = joinTol(st, sn.fns.filter((f) => f.doc === sd));
  const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= tol;
  // seçili tellerin parçaları (T bağlantısı için)
  const selWires = sn.wires.filter((w) => w.sp.doc === sd && idSet.has(w.id));
  const onSelWire = (n) => selWires.some((w) => w !== n.wire && w.pts.some((p, k) => k > 0 && segDist(n.x, n.y, w.pts[k - 1], p) <= tol));
  const out = [];
  const seenPos = [];
  for (const n of selNodes) {
    // aday: tel ucu ya da işlev ucu (tel ara köşeleri ve tanım noktaları dışarıyla doğrudan bağlantı noktası sayılmaz)
    let kind, pin = '', ref;
    if (n.t === 'pin') { if (n.fn.kind === 'interrupt') continue; kind = 'pin'; pin = n.name; ref = refOf.get(n.fn.id); }
    else if (n.t === 'v') { const last = n.wire.pts.length - 1; if (n.k !== 0 && n.k !== last) continue; kind = 'wire'; pin = n.k === 0 ? 'start' : 'end'; ref = refOf.get(n.wire.id); }
    else continue;
    const inner = selNodes.some((o) => o !== n && !(n.wire && o.wire === n.wire) && near(o, n)) || onSelWire(n);
    const outer = spNodes.some((o) => !inSel(o) && near(o, n)) || sn.wires.some((w) => w.sp.doc === sd && !idSet.has(w.id) && w.pts.some((p, k) => k > 0 && segDist(n.x, n.y, w.pts[k - 1], p) <= tol));
    if (inner && !outer) continue;
    if (seenPos.some((p) => near(p, n))) continue;
    seenPos.push(n);
    const pot = sn.potentialOf(n);
    out.push({ x: n.x - base.x, y: n.y - base.y, kind, ref: ref || '', pin, pot: pot?.name || '', ...(outer ? { outside: true } : {}) });
  }
  out.sort((a, b) => b.y - a.y || a.x - b.x);
  return out;
}
function segDist(x, y, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
  const u = L ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L)) : 0;
  return Math.hypot(a[0] + dx * u - x, a[1] + dy * u - y);
}

/** Makronun cihaz kayıtları: yer tutucu → işlevler (ana işlev türü, kapasite) */
export function macroDevices(m) {
  const by = new Map();
  for (const it of m.entities) {
    const e = it.e;
    if (e.type !== 'INSERT') continue;
    const dt = String(getTag(e, DT_TAG) ?? '').trim();
    if (!dt) continue;
    const kind = functionKind(e) || '';
    const ph = parsePlaceholder(dt);
    const key = ph ? ph.text : dt;
    if (!by.has(key)) by.set(key, { ...(ph ? { ph: ph.text, letters: ph.letters } : { dt: key, letters: '' }), kind: '', label: '', functions: [], cap: '' });
    const d = by.get(key);
    d.functions.push(it.ref);
    if (kind && FN_KINDS[kind]?.main && !d.kind) { d.kind = kind; d.label = FN_KINDS[kind].label; }
    else if (!d.kind && !d.label) d.label = kind ? FN_KINDS[kind]?.label || '' : e.name || '';
    const cap = getTag(e, CAP_TAG);
    if (cap && !d.cap) d.cap = cap.trim();
  }
  return [...by.values()].sort((a, b) => placeholderOrder(a.ph || '', b.ph || '') || natural(a.dt, b.dt));
}

// ---------------------------------------------------------------- yerleştirme

/** Nesne bu varyantta ve değerlerle yerleşir mi */
export function entityIncluded(it, variant, values) {
  if (variant && it.variants && !it.variants.includes(variant)) return false;
  if (values && it.when != null && !condHolds(it.when, values)) return false;
  return true;
}
/** Değerler: parametre varsayılanları ← değer seti ← elle verilenler */
export function resolveValues(m, valueSet = null, values = null) {
  const out = {};
  for (const p of m.params || []) out[p.key] = p.default ?? '';
  const vs = (m.valueSets || []).find((s) => s.key === (valueSet ?? m.defaultValueSet));
  if (vs) Object.assign(out, vs.values);
  if (values && typeof values === 'object') for (const [k, v] of Object.entries(values)) if (KEY_RE.test(k)) out[k] = v;
  return out;
}

/**
 * Hedefte dolu DT'ler (yapı anahtarı başına): Map<structKey, Set<"-K1">>. İşlevler (kontaklar dahil) ve DT taşıyan tüm
 * INSERT'ler sayılır.
 */
export function takenDesignations(modelDoc) {
  const data = modelDoc?.vcRefdes || null;
  const map = new Map();
  const add = (sk, prod) => { if (!prod) return; const k = sk || ''; if (!map.has(k)) map.set(k, new Set()); map.get(k).add('-' + prod.join('.')); };
  const fns = collectFunctions(modelDoc, data, { fnMap: crefSettings(modelDoc).fnMap });
  const seen = new Set();
  for (const f of fns) { add(f.structKey, f.prod); seen.add(f.e); }
  // işlev olmayan cihazlar (tek hat sembolleri vb.) — sayfa yapısı collectFunctions ile aynı biçimde
  const visit = (d, L, li) => {
    for (const id of d?.order || []) {
      const e = d.items.get(id)?.e;
      if (!e || e.type !== 'INSERT' || seen.has(e)) continue;
      const prod = productLevels(getTag(e, DT_TAG));
      if (!prod) continue;
      add(structKeyAt(modelDoc, d, e.insertionPoint?.x || 0, e.insertionPoint?.y || 0, e, L ? { L, li } : null), prod);
    }
  };
  visit(modelDoc, null, -1);
  (modelDoc?.layouts || []).forEach((L, i) => { const pd = typeof modelDoc.paperDoc === 'function' ? modelDoc.paperDoc(L) : L._doc; if (pd) visit(pd, L, i); });
  return map;
}
/** Alan belgesindeki noktanın yapı anahtarı (sayfa yapısı + nesnenin kendi ISLEV / KONUM'u); collectFunctions ile aynı kural */
export function structKeyAt(modelDoc, spaceDoc, x, y, e = null, sp = undefined) {
  const data = modelDoc?.vcRefdes || null;
  const where = sp === undefined ? spaceOf(modelDoc, spaceDoc) : sp;
  let meta = null;
  if (where) meta = sheetMeta(data, where.L.name, where.li);
  else {
    const hit = pageOfModelPoint(modelDoc?.layouts || [], x, y);
    if (hit) meta = sheetMeta(data, hit.layout.name, hit.index);
    else if (data?.sheets?.[MODEL_SHEET]) meta = sheetMeta(data, MODEL_SHEET, 0);
  }
  const own = e ? ownStructure(e) : null;
  return formatRefdes(inherit(meta ? sheetStructure(meta) : null, own), { order: data?.order });
}
/**
 * Yer tutuculara DT atar: her yer tutucu, yapıdaki dolu numaraları atlayarak sıradaki boş numarayı alır.
 * @param {string[]} phs  yer tutucular
 * @param {Set<string>} taken  dolu DT'ler ("-K1"); atananlar eklenir (yerinde)
 * @param {{start?: number, fixed?: Object<string, string>}} opt  fixed: elle verilen eşleme (doğrulanır)
 * @returns {{dtMap: Object<string, string>, warnings: string[]}}
 */
export function assignDesignations(phs, taken, opt = {}) {
  const dtMap = {}, warnings = [];
  const start = Number.isInteger(opt.start) && opt.start > 0 ? opt.start : 1;
  const list = [...phs].sort(placeholderOrder);
  // 1. geçiş: elle verilen (sabit) DT'ler önce ayrılır; otomatik numara bunlarla çakışamaz
  const fixedDone = new Set();
  for (const ph of list) {
    const fx = opt.fixed?.[ph];
    if (fx == null || !String(fx).trim()) continue;
    const lv = productLevels(fx);
    if (!lv) { warnings.push(t('"{dt}" geçerli DT değil — otomatik numara verildi', { dt: fx })); continue; }
    const tag = '-' + lv.join('.');
    if (taken.has(tag)) {
      warnings.push(Object.values(dtMap).includes(tag) ? t('{dt} birden çok yer tutucuya elle verildi', { dt: tag }) : t('{dt} projede zaten var (elle verildi)', { dt: tag }));
    }
    dtMap[ph] = tag; taken.add(tag); fixedDone.add(ph);
  }
  // 2. geçiş: kalan yer tutuculara sıradaki boş numara
  for (const ph of list) {
    if (fixedDone.has(ph)) continue;
    const p = parsePlaceholder(ph);
    if (!p) continue;
    let n = start;
    while (taken.has(`-${p.letters}${n}`) && n < 1e6) n++;
    const dt = `-${p.letters}${n}`;
    taken.add(dt);
    dtMap[ph] = dt;
  }
  return { dtMap, warnings };
}

/**
 * Makro örneği üretir (belgeye yazmaz).
 * @param {object} m  makro (normalize edilmiş)
 * @param {{at?, rotation?, scale?, variant?, valueSet?, values?, dtMap?, potMap?: Object<string, string>, instance?: string,
 *   uid?: () => string}} opt
 * @returns {{entities: object[], refs: string[], uids: Map<ref, uid>, connections: object[], blocks: object, instance, variant,
 *   values, dtMap}}
 */
export function instantiate(m, opt = {}) {
  const variant = m.variants.some((v) => v.key === opt.variant) ? opt.variant : m.defaultVariant;
  const values = resolveValues(m, opt.valueSet, opt.values);
  const mk = opt.uid || newUid;
  const instance = String(opt.instance || `vm${mk().slice(0, 10)}`).slice(0, 40);
  const mx = placementMatrix(opt.at, opt.rotation, opt.scale);
  const dtMap = opt.dtMap || {};
  const potMap = {};
  for (const [k, v] of Object.entries(opt.potMap || {})) if (String(v ?? '').trim() && String(v).trim() !== k) potMap[potKey(k)] = String(v).trim().slice(0, 32);
  const list = m.entities.filter((it) => entityIncluded(it, variant, values));
  const uids = new Map(list.map((it) => [it.ref, mk()]));
  const entities = [], refs = [];
  for (const it of list) {
    const e = structuredClone(it.e);
    stripIdentity(e);
    mapStringsDeep(e, (s) => (s.includes('{@') ? s.replace(UREF_RE, (q, r) => uids.get(r) || '') : s));
    mapTexts(e, (s) => substituteValues(replacePlaceholders(s, dtMap), values));
    if (Object.keys(potMap).length && e.type === 'INSERT') {
      for (const tag of [POT_TAG, INT_TAG]) { const v = getTag(e, tag); if (v != null && potMap[potKey(v)]) setAttr(e, tag, potMap[potKey(v)]); }
    }
    transformEntity(e, mx);
    e.uid = uids.get(it.ref);
    e._vmac = instance;
    entities.push(e);
    refs.push(it.ref);
  }
  const connections = (m.connections || []).filter((c) => !c.variants || c.variants.includes(variant)).filter((c) => !c.ref || uids.has(c.ref)).map((c) => {
    const [x, y] = apply(mx, c.x, c.y);
    return { ...c, x, y, pot: c.pot && potMap[potKey(c.pot)] ? potMap[potKey(c.pot)] : c.pot };
  });
  return { entities, refs, uids, connections, blocks: m.blocks || {}, instance, variant, values, dtMap };
}

/**
 * Hedef belgeye yerleştirme planı: yer tutuculara DT ataması + örnek nesneleri + eksik blok tanımları.
 * @param {object} modelDoc  proje
 * @param {object} spaceDoc  hedef alan (model ya da pafta belgesi)
 * @param {object} m  makro
 * @param {object} opt  instantiate seçenekleri + fixed (elle DT), taken (önceden hesaplanmış dolu DT haritası)
 * @returns {{inst, dtMap, warnings, missingBlocks: object[], structKey}}
 */
export function planPlacement(modelDoc, spaceDoc, m, opt = {}) {
  const at = opt.at || { x: 0, y: 0 };
  const variant = m.variants.some((v) => v.key === opt.variant) ? opt.variant : m.defaultVariant;
  const values = resolveValues(m, opt.valueSet, opt.values);
  const structKey = structKeyAt(modelDoc, spaceDoc || modelDoc, +at.x || 0, +at.y || 0);
  const takenMap = opt.taken || takenDesignations(modelDoc);
  const taken = new Set(takenMap.get(structKey) || []);
  const phs = collectPlaceholders(m, variant, values);
  const { dtMap, warnings } = assignDesignations(phs, taken, { fixed: opt.fixed });
  // sabit (yer tutucusuz) DT'lerin çakışması
  for (const it of m.entities) {
    if (!entityIncluded(it, variant, values) || it.e.type !== 'INSERT') continue;
    const lv = productLevels(getTag(it.e, DT_TAG));
    if (lv && (takenMap.get(structKey) || new Set()).has('-' + lv.join('.'))) warnings.push(t('Sabit DT {dt} projede zaten var', { dt: '-' + lv.join('.') }));
  }
  const inst = instantiate(m, { ...opt, variant, values: opt.values, valueSet: opt.valueSet, dtMap });
  const missingBlocks = [];
  const target = spaceDoc || modelDoc;
  const need = new Set();
  const walk = (name, depth = 0) => {
    if (!name || need.has(name) || depth > 16) return;
    need.add(name);
    const b = m.blocks?.[name];
    for (const x of b?.entities || []) if (x?.type === 'INSERT') walk(x.name, depth + 1);
  };
  for (const e of inst.entities) if (e.type === 'INSERT') walk(e.name);
  for (const name of need) {
    if (target.blocks?.has?.(name)) continue;
    if (m.blocks?.[name]) missingBlocks.push(structuredClone(m.blocks[name]));
    else if (name === POT_BLOCK) missingBlocks.push({ builtin: POT_BLOCK });
    else if (SYMBOLS.some((s) => s.name === name)) missingBlocks.push({ builtin: name });
    else warnings.push(t('Blok "{name}" tanımı makroda yok', { name }));
  }
  return { inst, dtMap, warnings, missingBlocks, structKey, variant, values };
}
/** Eksik blok tanımlarını belgeye ekler; eklenen adları döner (geri almada silinebilsin diye) */
export function addBlocks(doc, missing) {
  const added = [];
  for (const b of missing || []) {
    if (b.builtin) {
      if (doc.blocks.has(b.builtin)) continue;
      if (b.builtin === POT_BLOCK) ensurePotBlock(doc); else ensureSymbolBlock(doc, b.builtin);
      added.push(b.builtin);
    } else if (!doc.blocks.has(b.name)) {
      const bb = structuredClone(b);
      for (const x of bb.entities || []) if (!validUid(x.uid)) x.uid = newUid();
      doc.blocks.set(b.name, bb);
      added.push(b.name);
    }
  }
  return added;
}

// ---------------------------------------------------------------- schemnet imzası (eş yapı denetimi)

/** Makronun (tek varyant) yerel çizimi: yer tutuculu DT'lerle CadDocument (model alanı) */
export function macroDoc(m, opt = {}) {
  const doc = new CadDocument();
  const inst = instantiate(m, { variant: opt.variant, valueSet: opt.valueSet, values: opt.values, dtMap: {}, instance: 'yerel' });
  addBlocks(doc, [...new Set(inst.entities.filter((e) => e.type === 'INSERT').map((e) => e.name))].map((n) => (m.blocks?.[n] ? m.blocks[n] : { builtin: n })));
  for (const b of Object.values(m.blocks || {})) if (!doc.blocks.has(b.name)) doc.blocks.set(b.name, structuredClone(b));
  // doğrudan ekleme (geri alma / işlem kancası yok: geçici belge)
  for (const e of inst.entities) doc._insert(structuredClone(e));
  return doc;
}

/** schemnet düğümünün imza anahtarı ("{=-K?}:A1", "↯L1", "PE", "POT:L1") */
export function nodeKey(n, dtName = (d) => d) {
  if (n.t === 'def') return `POT:${n.name}`;
  const f = n.fn;
  if (f.kind === 'interrupt') return `↯${(f.name || '').trim()}`;
  if (f.kind === 'pe') return 'PE';
  const dt = dtName(String(f.dt ?? '').trim()) || '?';
  if (f.def?.terminal) return `${dt}:${f.pins?.[0] || '?'}/${n.i + 1}`;
  return `${dt}:${n.name}`;
}
/**
 * Potansiyel imzası: [{name, type, pins: [anahtar…]}] (sıralı). filter: düğüm seçimi (yalnız uçlar ve tanım noktaları sayılır).
 * İki imzanın eşitliği = iki çizimin bu düğümler üzerindeki potansiyel bölüntüsü ve adları aynı (eş yapı).
 */
export function netSignature(sn, opt = {}) {
  const filter = opt.filter || (() => true);
  const out = [];
  for (const p of sn.potentials) {
    const pins = [];
    for (const s of p.signals) for (const n of [...s.pins, ...s.defs]) if (filter(n)) pins.push(nodeKey(n, opt.dtName));
    if (!pins.length) continue;
    pins.sort(natural);
    out.push({ name: p.name || '', type: p.type || '', pins });
  }
  out.sort((a, b) => natural(a.pins.join('|'), b.pins.join('|')));
  return out;
}
/** Makronun kendi başvuru ağı (yer tutuculu anahtarlarla) */
export function macroNet(m, opt = {}) {
  const doc = macroDoc(m, opt);
  return netSignature(buildSchemNet(doc));
}
/** İki imza eş mi: {same, onlyA, onlyB} (ad / tür dahil) */
export function compareSignatures(a, b, { names = true } = {}) {
  const key = (p) => `${names ? potKey(p.name) + '|' : ''}${p.pins.join('|')}`;
  const ka = a.map(key), kb = b.map(key);
  const cnt = (arr) => { const m = new Map(); for (const k of arr) m.set(k, (m.get(k) || 0) + 1); return m; };
  const ma = cnt(ka), mb = cnt(kb);
  const onlyA = [...ma].filter(([k, n]) => (mb.get(k) || 0) < n).map(([k]) => k);
  const onlyB = [...mb].filter(([k, n]) => (ma.get(k) || 0) < n).map(([k]) => k);
  return { same: !onlyA.length && !onlyB.length, onlyA, onlyB };
}
/** Yerleştirilmiş örneğin imzası (proje schemnet'inde yalnız örneğin düğümleri; DT → yer tutucu) */
export function instanceSignature(modelDoc, instance, dtMap, sn = null) {
  const net = sn || buildSchemNet(modelDoc);
  const inv = {};
  for (const [ph, dt] of Object.entries(dtMap || {})) inv[dt] = ph;
  const mine = (n) => (n.t === 'pin' ? n.fn.e?._vmac === instance : n.t === 'def' ? n.e?._vmac === instance : false);
  const dtName = (d) => { const lv = productLevels(d); return lv ? inv['-' + lv.join('.')] || d : d; };
  return netSignature(net, { filter: mine, dtName });
}
/** Kaynak çizimdeki seçimin imzası (kayıt anındaki dtMap ile; özgün DT → yer tutucu) */
export function selectionSignature(modelDoc, spaceDoc, ids, dtMap, sn = null) {
  const net = sn || buildSchemNet(modelDoc);
  const set = new Set(ids);
  const mine = (n) => n.sp.doc === (spaceDoc || modelDoc) && (n.t === 'pin' ? set.has(n.fn.id) : n.t === 'def' ? set.has(n.id) : false);
  const dtName = (d) => { const lv = productLevels(d); return lv ? dtMap['-' + lv.join('.')] || d : d; };
  return netSignature(net, { filter: mine, dtName });
}

/**
 * Yerleştirme sonrası bağlantı noktalarının durumu: her nokta hedefte örnek dışı bir tel / uç / tanım noktasına değiyor mu ve
 * hangi potansiyele katıldı.
 * @returns {{key, x, y, joined: boolean, pot: string, expected: string}[]}
 */
export function connectionStatus(modelDoc, spaceDoc, inst, sn = null) {
  const net = sn || buildSchemNet(modelDoc);
  const sd = spaceDoc || modelDoc;
  const tol = joinTol(net.settings, net.fns.filter((f) => f.doc === sd));
  const ours = (n) => (n.t === 'pin' ? n.fn.e?._vmac === inst.instance : n.t === 'def' ? n.e?._vmac === inst.instance : n.wire?.e?._vmac === inst.instance);
  const nodes = net.nodes.filter((n) => n.sp.doc === sd && !ours(n));
  const wires = net.wires.filter((w) => w.sp.doc === sd && w.e?._vmac !== inst.instance);
  return inst.connections.map((c) => {
    let hit = nodes.find((n) => Math.hypot(n.x - c.x, n.y - c.y) <= tol) || null;
    if (!hit) { const w = wires.find((w) => w.pts.some((p, k) => k > 0 && segDist(c.x, c.y, w.pts[k - 1], p) <= tol)); if (w) hit = net.nodes[w.vi[0]]; }
    const pot = hit ? net.potentialOf(hit) : null;
    return { key: c.key, x: c.x, y: c.y, joined: !!hit, pot: pot?.name || '', expected: c.pot || '' };
  });
}

// ---------------------------------------------------------------- kütüphane

/** Kütüphane anahtarı (ad + kaynak) */
export const macroKey = (m, src = '') => `${src}:${String(m?.name ?? '').trim().toLocaleLowerCase('tr')}`;
/** Ham metin sözlüğünden (dosya adı → metin) makro listesi; bozuk dosyalar atlanır ve bildirilir */
export function loadLibrary(rawByPath, source = 'generic') {
  const items = [], errors = [];
  for (const [path, text] of Object.entries(rawByPath || {}).sort(([a], [b]) => natural(a, b))) {
    try { const m = parseVmac(text); items.push({ id: `${source}:${path.split('/').pop()}`, source, file: path.split('/').pop(), macro: m }); }
    catch (err) { errors.push({ file: path, error: err.message }); }
  }
  return { items, errors };
}
/** Kütüphane araması (ad, kategori, açıklama; Türkçe büyük/küçük harf duyarsız) */
export function searchLibrary(items, q) {
  const t = String(q ?? '').trim().toLocaleLowerCase('tr');
  if (!t) return items;
  return items.filter((x) => `${x.macro.name} ${x.macro.category} ${x.macro.desc}`.toLocaleLowerCase('tr').includes(t));
}
/** Makro özeti (liste / diyalog) */
export function macroSummary(m) {
  return {
    name: m.name, category: m.category, entities: m.entities.length, devices: m.devices.length, variants: m.variants.map((v) => `${v.key}: ${v.label}`),
    valueSets: m.valueSets.map((s) => s.label), connections: m.connections.length, potentials: m.potentials,
    placeholders: collectPlaceholders(m), size: [m.bbox[2] - m.bbox[0], m.bbox[3] - m.bbox[1]],
  };
}
/** Proje / kullanıcı kütüphanesi kaydı doğrulama (bozukları atar) */
export function normalizeStore(o) {
  const out = { lib: [], inst: [] };
  if (!o || typeof o !== 'object') return out;
  for (const m of Array.isArray(o.lib) ? o.lib.slice(0, 500) : []) { try { out.lib.push(normalizeMacro(m)); } catch { /* bozuk kayıt atlanır */ } }
  for (const r of Array.isArray(o.inst) ? o.inst.slice(-200000) /* yalnız bozuk dosyaya karşı: 3000 devrelik projede de hiçbir kayıt düşmez */ : []) {
    if (!r || typeof r !== 'object' || typeof r.id !== 'string') continue;
    const dts = {};
    if (r.dts && typeof r.dts === 'object') for (const [k, v] of Object.entries(r.dts)) if (parsePlaceholder(k) && typeof v === 'string') dts[parsePlaceholder(k).text] = v.slice(0, 40);
    out.inst.push({ id: r.id.slice(0, 40), name: str(r.name, LIMITS.name), variant: str(r.variant, 8), valueSet: str(r.valueSet, 32), dts, space: str(r.space, 255), at: [+r.at?.[0] || 0, +r.at?.[1] || 0], n: Math.max(0, Math.round(+r.n || 0)) });
  }
  return out;
}

/** Projede aynı DT'yi taşıyan farklı cihazların (çakışma) sayısı: yerleştirme sonrası denetim için */
export function designationClashes(modelDoc) {
  const fns = collectFunctions(modelDoc, modelDoc?.vcRefdes || null, { fnMap: crefSettings(modelDoc).fnMap });
  const mains = new Map();
  for (const f of fns) {
    if (!f.full || !f.def?.main) continue;
    if (!mains.has(f.full)) mains.set(f.full, []);
    mains.get(f.full).push(f);
  }
  return [...mains].filter(([, l]) => l.length > 1).map(([full, l]) => ({ full, n: l.length }));
}

export const _internal = { clean, mapTexts, captureConnections, stripIdentity, spaceOf, POTTYPE_TAG, BN_TAG };
