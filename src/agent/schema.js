// Ajan çekirdeği — mini JSON Schema doğrulayıcı (saf mantık, DOM yok; ajv yok).
// Ayrıntı: docs/features/agent-core.md
//
// Araç girdi şemaları (input_schema) için gereken alt küme desteklenir (JSON Schema 2020-12 sözcükleri):
//   type (dizgi ya da dizi: string, number, integer, boolean, object, array, null), enum, const,
//   properties, required, additionalProperties (boolean ya da şema), minProperties, maxProperties,
//   items (şema), minItems, maxItems, uniqueItems,
//   minLength, maxLength, pattern,
//   minimum, maximum, exclusiveMinimum, exclusiveMaximum, multipleOf,
//   anyOf, oneOf, allOf, not,
//   açıklama sözcükleri (title, description, default, examples, $comment, format) doğrulamayı etkilemez.
// Bilinmeyen sözcük lintSchema() ile HATA sayılır: sağlayıcıya desteklemediğimiz bir kısıt gönderilip
// sessizce uygulanmaması önlenir (model kısıtı varsayar, biz denetlemeyiz).
import { t } from '../i18n.js';

export const SCHEMA_KEYWORDS = new Set([
  'type', 'enum', 'const', 'properties', 'required', 'additionalProperties', 'minProperties', 'maxProperties',
  'items', 'minItems', 'maxItems', 'uniqueItems', 'minLength', 'maxLength', 'pattern',
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'anyOf', 'oneOf', 'allOf', 'not',
  'title', 'description', 'default', 'examples', '$comment', 'format',
]);
const TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']);
const MAX_DEPTH = 32;
const MAX_ERRORS = 20;

const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
/** Değerin JSON tipi (integer ayrıca number'dır) */
export function jsonType(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isFinite(v) ? (Number.isInteger(v) ? 'integer' : 'number') : 'invalid';
  if (typeof v === 'string' || typeof v === 'boolean') return typeof v;
  if (isObj(v)) return 'object';
  return 'invalid';
}
const typeOk = (v, ty) => {
  const jt = jsonType(v);
  return ty === jt || (ty === 'number' && jt === 'integer');
};
/** JSON eşitliği (anahtar sırasından bağımsız) */
export function jsonEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a == null || b == null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => jsonEqual(x, b[i]));
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && jsonEqual(a[k], b[k]));
}
const ptr = (path, k) => `${path}/${String(k).replace(/~/g, '~0').replace(/\//g, '~1')}`;
const show = (v) => { try { const s = JSON.stringify(v); return s.length > 60 ? s.slice(0, 57) + '…' : s; } catch { return String(v); } };

const reCache = new Map();
function regex(p) {
  let re = reCache.get(p);
  if (!re) { re = new RegExp(p, 'u'); if (reCache.size > 200) reCache.clear(); reCache.set(p, re); }
  return re;
}

/**
 * Şemanın kendisini denetler (araç kaydında). Dönüş: hata iletileri dizisi (boş: geçerli).
 * root: kök şema araç girdisi için 'object' tipinde olmalı (sağlayıcılar bunu ister).
 */
export function lintSchema(schema, { root = false } = {}) {
  const errs = [];
  const walk = (s, path, depth) => {
    if (depth > MAX_DEPTH) { errs.push(t('{path}: şema çok derin', { path: path || '/' })); return; }
    if (typeof s === 'boolean') return;
    if (!isObj(s)) { errs.push(t('{path}: şema bir nesne olmalı', { path: path || '/' })); return; }
    for (const k of Object.keys(s)) if (!SCHEMA_KEYWORDS.has(k)) errs.push(t('{path}: desteklenmeyen şema sözcüğü "{k}"', { path: path || '/', k }));
    if (s.type != null) {
      const list = Array.isArray(s.type) ? s.type : [s.type];
      if (!list.length || list.some((x) => !TYPES.has(x))) errs.push(t('{path}: geçersiz type', { path: path || '/' }));
    }
    if (s.enum != null && (!Array.isArray(s.enum) || !s.enum.length)) errs.push(t('{path}: enum boş olmayan bir dizi olmalı', { path: path || '/' }));
    if (s.required != null && (!Array.isArray(s.required) || s.required.some((x) => typeof x !== 'string'))) errs.push(t('{path}: required dizgi dizisi olmalı', { path: path || '/' }));
    if (s.pattern != null) { try { regex(String(s.pattern)); } catch { errs.push(t('{path}: geçersiz pattern', { path: path || '/' })); } }
    for (const k of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties']) {
      if (s[k] != null && !(typeof s[k] === 'number' && Number.isFinite(s[k]))) errs.push(t('{path}: {k} sayı olmalı', { path: path || '/', k }));
    }
    if (s.multipleOf != null && !(s.multipleOf > 0)) errs.push(t('{path}: multipleOf sıfırdan büyük olmalı', { path: path || '/' }));
    if (s.properties != null) {
      if (!isObj(s.properties)) errs.push(t('{path}: properties bir nesne olmalı', { path: path || '/' }));
      else for (const [k, sub] of Object.entries(s.properties)) walk(sub, ptr(`${path}/properties`, k), depth + 1);
    }
    if (s.additionalProperties != null && typeof s.additionalProperties !== 'boolean') walk(s.additionalProperties, `${path}/additionalProperties`, depth + 1);
    if (s.items != null) {
      if (Array.isArray(s.items)) errs.push(t('{path}: items dizi biçimi (tuple) desteklenmiyor', { path: path || '/' }));
      else walk(s.items, `${path}/items`, depth + 1);
    }
    for (const k of ['anyOf', 'oneOf', 'allOf']) {
      if (s[k] == null) continue;
      if (!Array.isArray(s[k]) || !s[k].length) errs.push(t('{path}: {k} boş olmayan bir dizi olmalı', { path: path || '/', k }));
      else s[k].forEach((sub, i) => walk(sub, `${path}/${k}/${i}`, depth + 1));
    }
    if (s.not != null) walk(s.not, `${path}/not`, depth + 1);
  };
  walk(schema, '', 0);
  if (root && !errs.length && !(isObj(schema) && schema.type === 'object')) errs.push(t('Araç girdi şeması "type": "object" olmalı'));
  return errs;
}

/**
 * Değeri şemaya göre doğrular. Dönüş: {ok, errors:[{path, message}]} (en çok 20 hata).
 * path JSON Pointer biçimindedir ('' kök, '/a/0/b').
 */
export function validate(schema, value) {
  const errors = [];
  const err = (path, message) => { if (errors.length < MAX_ERRORS) errors.push({ path: path || '/', message }); };
  const check = (s, v, path, depth, out) => {
    if (s === true || s == null) return;
    if (s === false) { out(path, t('Bu alana değer verilemez')); return; }
    if (depth > MAX_DEPTH) { out(path, t('Değer çok derin')); return; }
    if (jsonType(v) === 'invalid') { out(path, t('JSON değeri değil (sonsuz sayı, işlev ya da tanımsız)')); return; }
    if (s.type != null) {
      const list = Array.isArray(s.type) ? s.type : [s.type];
      if (!list.some((ty) => typeOk(v, ty))) { out(path, t('Tip {want} olmalı, {got} verildi', { want: list.join(' | '), got: jsonType(v) })); return; }
    }
    if (s.const !== undefined && !jsonEqual(v, s.const)) out(path, t('Değer {v} olmalı', { v: show(s.const) }));
    if (Array.isArray(s.enum) && !s.enum.some((x) => jsonEqual(x, v))) out(path, t('İzin verilen değerler: {list}', { list: s.enum.map(show).join(', ') }));
    if (typeof v === 'string') {
      const len = [...v].length;
      if (s.minLength != null && len < s.minLength) out(path, t('En az {n} karakter olmalı', { n: s.minLength }));
      if (s.maxLength != null && len > s.maxLength) out(path, t('En çok {n} karakter olmalı', { n: s.maxLength }));
      if (s.pattern != null) { let ok = false; try { ok = regex(String(s.pattern)).test(v); } catch { ok = false; } if (!ok) out(path, t('Biçim uymuyor: {p}', { p: s.pattern })); }
    }
    if (typeof v === 'number') {
      if (s.minimum != null && v < s.minimum) out(path, t('En az {n} olmalı', { n: s.minimum }));
      if (s.maximum != null && v > s.maximum) out(path, t('En çok {n} olmalı', { n: s.maximum }));
      if (s.exclusiveMinimum != null && v <= s.exclusiveMinimum) out(path, t('{n} değerinden büyük olmalı', { n: s.exclusiveMinimum }));
      if (s.exclusiveMaximum != null && v >= s.exclusiveMaximum) out(path, t('{n} değerinden küçük olmalı', { n: s.exclusiveMaximum }));
      if (s.multipleOf != null && s.multipleOf > 0) { const q = v / s.multipleOf; if (Math.abs(q - Math.round(q)) > 1e-9) out(path, t('{n} katı olmalı', { n: s.multipleOf })); }
    }
    if (Array.isArray(v)) {
      if (s.minItems != null && v.length < s.minItems) out(path, t('En az {n} öğe olmalı', { n: s.minItems }));
      if (s.maxItems != null && v.length > s.maxItems) out(path, t('En çok {n} öğe olmalı', { n: s.maxItems }));
      if (s.uniqueItems) { for (let i = 1; i < v.length; i++) if (v.slice(0, i).some((x) => jsonEqual(x, v[i]))) { out(ptr(path, i), t('Öğeler benzersiz olmalı')); break; } }
      if (s.items != null) v.forEach((x, i) => check(s.items, x, ptr(path, i), depth + 1, out));
    }
    if (isObj(v)) {
      const keys = Object.keys(v);
      if (s.minProperties != null && keys.length < s.minProperties) out(path, t('En az {n} alan olmalı', { n: s.minProperties }));
      if (s.maxProperties != null && keys.length > s.maxProperties) out(path, t('En çok {n} alan olmalı', { n: s.maxProperties }));
      if (Array.isArray(s.required)) for (const k of s.required) if (!Object.prototype.hasOwnProperty.call(v, k)) out(ptr(path, k), t('Zorunlu alan eksik'));
      const props = isObj(s.properties) ? s.properties : {};
      for (const k of keys) {
        if (Object.prototype.hasOwnProperty.call(props, k)) check(props[k], v[k], ptr(path, k), depth + 1, out);
        else if (s.additionalProperties === false) out(ptr(path, k), t('Bilinmeyen alan'));
        else if (isObj(s.additionalProperties)) check(s.additionalProperties, v[k], ptr(path, k), depth + 1, out);
      }
    }
    const sub = (s2) => { const e = []; check(s2, v, path, depth + 1, (p, m) => e.push({ p, m })); return e; };
    if (Array.isArray(s.allOf)) for (const s2 of s.allOf) for (const e of sub(s2)) out(e.p, e.m);
    if (Array.isArray(s.anyOf)) {
      const res = s.anyOf.map(sub);
      if (!res.some((e) => !e.length)) {
        const best = res.reduce((a, b) => (b.length < a.length ? b : a));
        out(path, t('Seçeneklerin hiçbirine uymuyor (anyOf)'));
        for (const e of best.slice(0, 3)) out(e.p, e.m);
      }
    }
    if (Array.isArray(s.oneOf)) {
      const n = s.oneOf.map(sub).filter((e) => !e.length).length;
      if (n !== 1) out(path, n === 0 ? t('Seçeneklerin hiçbirine uymuyor (oneOf)') : t('Birden çok seçeneğe uyuyor (oneOf)'));
    }
    if (s.not != null && !sub(s.not).length) out(path, t('İzin verilmeyen biçim (not)'));
  };
  check(schema, value, '', 0, err);
  return { ok: errors.length === 0, errors };
}

/** Doğrulama hatalarını modele dönecek kısa metne çevirir */
export function formatErrors(errors) {
  return (errors || []).map((e) => `${e.path}: ${e.message}`).join('\n');
}

/**
 * Model çıktısındaki araç girdisini çözer: nesne olduğu gibi; dizgi JSON olarak ayrıştırılır (OpenAI tarzı arguments).
 * Boş dizgi / undefined → {}. Dönüş: {ok, value} ya da {ok:false, error}.
 */
export function parseToolInput(raw) {
  if (raw == null || raw === '') return { ok: true, value: {} };
  if (typeof raw === 'string') {
    try { return { ok: true, value: JSON.parse(raw) }; } catch (e) { return { ok: false, error: t('Geçersiz JSON: {msg}', { msg: e.message }) }; }
  }
  if (isObj(raw) || Array.isArray(raw)) return { ok: true, value: raw };
  return { ok: false, error: t('Araç girdisi bir JSON nesnesi olmalı') };
}
