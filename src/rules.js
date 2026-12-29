// Bildirime dayalı kural motoru + ortak bulgu şeması — saf mantık, DOM yok (arayüz: src/ext/rules.js, src/ext/messages.js).
// Belge: docs/features/rules.md · Testler: tests/rules.test.js
//
// Kural paketleri (src/rules/*.js; kullanıcı JSON paketleri) veri olarak tanımlanır. Biçim, buildingSMART IDS /
// IfcOpenShell ifctester "facet" modelinden esinlenmiştir (yalnız fikir; kod alınmadı):
//   - applicability (uygulanabilirlik) ile requirements (gereksinim) ayrımı,
//   - kısıt (restriction) türleri: değer eşitliği, enumeration, pattern, min/max (dahil/hariç), minLength/maxLength,
//   - kardinalite: required / optional / prohibited.
//
// Paket: {id, name, version?, desc?, source?, enabled?, rules: [Kural]}
// Kural:
//   {code: 'PNL.IZ', severity: 'error'|'dimfail'|'warning'|'info'|'unchecked', scope: 'entity'|'load'|'panel'|'circuit'|'project',
//    title?, clause?, fix?, fixCmd?, enabled?,
//    applicability?: [Facet], requirements?: [Facet], message?: 'şablon {ad}' | (t, ctx, fails) => string,
//    check?: (hedef, ctx) => null | {message, …} | [{…}]   (yalnız JS paketlerinde; JSON paketinde işlev yasak)}
// Facet: {facet: 'entity'|'prop'|'attr'|'layer'|'block', name?, value?: Kısıt, cardinality?: 'required'|'optional'|'prohibited'}
//   entity: hedef türü (INSERT, LINE… ya da panel/circuit/load) · prop: hedefin alanı (nokta yolu: 'loop.ok')
//   attr: blok özniteliği (INSERT) · layer: katman adı · block: blok adı
// Kısıt: düz değer (eşitlik) | {enumeration:[…]} | {pattern:'E-.*'} (tamamı eşleşmeli; XSD kalıbı gibi) |
//        {min, max, minExclusive, maxExclusive} | {minLength, maxLength}; birden çok alan birlikte verilebilir (VE).
//
// Bulgu (SIMARIS/EPLAN araştırması §4.3 tek şeması; tests/rules.test.js ile sabitlenir):
//   {id, code, severity, message, text (= message), pack, source, rule, clause, fix, fixCmd, state: 'open'|'ignored'|'fixed',
//    mode, refs: {uids: [], panel, circuit, ents: [{sheet, id, uid}]}, uid (= refs.uids), data}
//   id = kod + başvuruların kararlı özeti → aynı sorun yeniden değerlendirmede aynı kimliği alır (yok sayma listesi bununla tutulur).

import { computeProject } from './panel.js';
import { buildNetGraph, sheetEntities, panelTopology, powerMismatches, withLargerPower } from './netgraph.js';
import { getAttr, circuitKey } from './electrical.js';
import { validUid } from './uid.js';
import { BUILTIN_PACKS } from './rules/index.js';
import { t, tc, tOut, tcOut, N_, numLocale } from './i18n.js';
import { rowKey } from './loadwords.js';
import { csvRow, csvCellQ } from './csvout.js';
import { toOut, clauseOut } from './i18nout.js';

// ---------------------------------------------------------------- sabitler

/** Şiddet sırası (önce en ağır); dimfail ve unchecked §4.3 genişletmesidir */
export const SEVERITIES = ['error', 'dimfail', 'warning', 'info', 'unchecked'];
const SEVERITY_SRC = { error: N_('Hata'), dimfail: N_('Boyut yetersiz'), warning: N_('Uyarı'), info: N_('Bilgi'), unchecked: N_('Kontrol edilemedi') };
export const SEVERITY_TR = Object.fromEntries(Object.entries(SEVERITY_SRC).map(([k, v]) => [k, t(v)]));
export const STATES = ['open', 'ignored', 'fixed'];
const STATE_SRC = { open: 'Açık', ignored: N_('Yok sayıldı'), fixed: N_('Düzeldi') };
export const STATE_TR = Object.fromEntries(Object.entries(STATE_SRC).map(([k, v]) => [k, k === 'open' ? tc('bulgu', 'Açık') : t(v)]));
export const SCOPES = ['entity', 'load', 'panel', 'circuit', 'project'];
export const CARDINALITIES = ['required', 'optional', 'prohibited'];
export const FACET_KINDS = ['entity', 'prop', 'attr', 'layer', 'block'];
export const LIMITS = { rules: 500, packs: 50, pattern: 200, text: 500, findings: 20000, ignored: 20000 };
const SEV_ALIAS = { warn: 'warning', uyari: 'warning', uyarı: 'warning', hata: 'error', bilgi: 'info', err: 'error' };
const STATE_ALIAS = { new: 'open', acik: 'open', açık: 'open' };

/** Şiddet adını normalleştirir ('warn' → 'warning'); bilinmeyen → 'warning' */
export function normSeverity(s) {
  const k = String(s ?? '').trim().toLocaleLowerCase('tr');
  if (SEVERITIES.includes(k)) return k;
  return SEV_ALIAS[k] || 'warning';
}
/** Durum adını normalleştirir ('new' → 'open'); bilinmeyen → 'open' */
export function normState(s) {
  const k = String(s ?? '').trim().toLocaleLowerCase('tr');
  if (STATES.includes(k)) return k;
  return STATE_ALIAS[k] || 'open';
}
export const severityRank = (s) => { const i = SEVERITIES.indexOf(normSeverity(s)); return i < 0 ? 9 : i; };

// ---------------------------------------------------------------- yardımcılar

/** FNV-1a 32 bit → base36 (bulgu kimliği için kararlı özet) */
export function hash36(s) {
  let h = 0x811c9dc5;
  const str = String(s);
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36).padStart(7, '0');
}
const nfTr = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '?' : (+v).toLocaleString(numLocale(), { minimumFractionDigits: 0, maximumFractionDigits: d }));
/** Sayı okuma ('1,5' → 1.5); sayı değilse NaN */
export function toNum(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean' || v == null) return NaN;
  const s = String(v).trim().replace(',', '.');
  return s === '' || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s) ? NaN : Number(s);
}
/** Nokta yolu ile alan okuma ('loop.ok') */
export function getPath(o, path) {
  let v = o;
  for (const k of String(path).split('.')) { if (v == null) return undefined; v = v[k]; }
  return v;
}
/**
 * Felaket geri izleme (ReDoS) riski taşıyan kalıp mı: yinelenen (*, +, {n,}, {n,m>1}) bir grubun içinde
 * yine sınırsız niceleyici ya da seçenek (|) varsa — ör. (a+)+, (a*)*, (a|aa)*, (.*x){2,} — ya da geri başvuru
 * (\1, \k<ad>) kullanılıyorsa. Kullanıcı JSON paketleri .vcad ile açıldığında canlı denetimi dondurmasın diye
 * bu kalıplar derlenmez (doğrulamada hata, eşleştirmede "sağlanmadı").
 * @returns {string|null} gerekçe ya da null (güvenli)
 */
export function unsafePattern(p) {
  const s = String(p);
  const stack = [{ unb: false, alt: false }];
  let lastGroup = null; // hemen önceki atom kapanan grup ise onun çerçevesi
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') {
      const n = s[i + 1];
      if (n != null && /[1-9k]/.test(n)) return t('geri başvuru (\\1, \\k<…>) kullanılamaz');
      i++; lastGroup = null; continue;
    }
    if (c === '[') {
      i++;
      if (s[i] === '^') i++;
      if (s[i] === ']') i++;
      while (i < s.length && s[i] !== ']') { if (s[i] === '\\') i++; i++; }
      lastGroup = null; continue;
    }
    if (c === '(') {
      if (s[i + 1] === '?') {
        i += 2;
        if (s[i] === '<' && s[i + 1] !== '=' && s[i + 1] !== '!') { while (i < s.length && s[i] !== '>') i++; }
        else if (s[i] === '<') i++;
      }
      stack.push({ unb: false, alt: false }); lastGroup = null; continue;
    }
    if (c === ')') {
      const g = stack.length > 1 ? stack.pop() : { unb: false, alt: false };
      lastGroup = g;
      if (g.unb) stack[stack.length - 1].unb = true;
      if (g.alt) stack[stack.length - 1].alt = true; // ((a|aa))+ da (a|aa)+ gibidir
      continue;
    }
    if (c === '|') { stack[stack.length - 1].alt = true; lastGroup = null; continue; }
    let rep = null, unb = false; // rep: atomu birden çok kez yineler mi · unb: yineleme sayısı değişken mi
    if (c === '*' || c === '+') rep = unb = true;
    else if (c === '?') rep = false;
    else if (c === '{') {
      const m = /^\{(\d+)(,(\d*))?\}/.exec(s.slice(i));
      if (m) {
        const lo = +m[1], hi = m[2] == null ? lo : m[3] === '' ? Infinity : +m[3];
        rep = hi > 1; unb = hi > lo; i += m[0].length - 1;
      }
    }
    if (rep == null) { lastGroup = null; continue; }
    if (s[i + 1] === '?') i++; // tembel niceleyici
    if (rep && lastGroup && (lastGroup.unb || lastGroup.alt)) return t('yinelenen grubun içinde sınırsız niceleyici ya da seçenek (|) var (felaket geri izleme riski)');
    if (unb) stack[stack.length - 1].unb = true;
    lastGroup = null;
  }
  return null;
}
const regexCache = new Map();
function anchored(p) {
  let r = regexCache.get(p);
  if (!r) {
    const why = unsafePattern(p);
    if (why) throw new Error(why);
    r = new RegExp(`^(?:${p})$`, 'u');
    if (regexCache.size > 500) regexCache.clear();
    regexCache.set(p, r);
  }
  return r;
}

// ---------------------------------------------------------------- kısıt (restriction)

/** Kısıt nesnesi mi (düz değer değil) */
const isRestrictionObj = (r) => r != null && typeof r === 'object' && !Array.isArray(r);
/**
 * Değer kısıtı sağlıyor mu. Düz değer: eşitlik (sayısal karşılaştırma '1,5' = 1.5; mantıksal ve dizgi birebir).
 * Nesne: verilen tüm alanlar sağlanmalı (VE).
 */
export function matchRestriction(v, r) {
  if (r === undefined) return true;
  if (!isRestrictionObj(r)) {
    if (typeof r === 'number') return toNum(v) === r;
    if (typeof r === 'boolean') return v === r || String(v) === String(r);
    if (r === null) return v == null;
    return String(v ?? '') === String(r);
  }
  if (Array.isArray(r.enumeration) && !r.enumeration.some((x) => matchRestriction(v, x))) return false;
  if (r.pattern != null) {
    if (v == null || typeof v === 'object') return false;
    let re;
    try { re = anchored(String(r.pattern)); } catch { return false; }
    if (!re.test(String(v))) return false;
  }
  const num = ['min', 'max', 'minExclusive', 'maxExclusive'].some((k) => r[k] != null);
  if (num) {
    const n = toNum(v);
    if (!Number.isFinite(n)) return false;
    if (r.min != null && !(n >= +r.min)) return false;
    if (r.max != null && !(n <= +r.max)) return false;
    if (r.minExclusive != null && !(n > +r.minExclusive)) return false;
    if (r.maxExclusive != null && !(n < +r.maxExclusive)) return false;
  }
  if (r.minLength != null || r.maxLength != null) {
    const L = String(v ?? '').length;
    if (r.minLength != null && L < +r.minLength) return false;
    if (r.maxLength != null && L > +r.maxLength) return false;
  }
  if (r.not !== undefined && matchRestriction(v, r.not)) return false;
  return true;
}
/** Kısıtın okunur Türkçe açıklaması (mesaj ve palet için) */
export function describeRestriction(r) {
  if (r === undefined) return t('herhangi bir değer');
  if (!isRestrictionObj(r)) return `= ${JSON.stringify(r)}`;
  const parts = [];
  if (Array.isArray(r.enumeration)) parts.push(t('şunlardan biri: {values}', { values: r.enumeration.map((x) => JSON.stringify(x)).join(', ') }));
  if (r.pattern != null) parts.push(t('kalıp /{pattern}/', { pattern: r.pattern }));
  if (r.min != null) parts.push(`≥ ${r.min}`);
  if (r.minExclusive != null) parts.push(`> ${r.minExclusive}`);
  if (r.max != null) parts.push(`≤ ${r.max}`);
  if (r.maxExclusive != null) parts.push(`< ${r.maxExclusive}`);
  if (r.minLength != null) parts.push(t('en az {n} karakter', { n: r.minLength }));
  if (r.maxLength != null) parts.push(t('en çok {n} karakter', { n: r.maxLength }));
  if (r.not !== undefined) parts.push(t('değil ({restriction})', { restriction: describeRestriction(r.not) }));
  return parts.join(t(' ve ')) || t('herhangi bir değer');
}

// ---------------------------------------------------------------- facet

/** Hedefte facet'in değeri: {present, value} */
export function facetValue(t, f) {
  switch (f.facet) {
    case 'entity': return { present: true, value: t.type };
    case 'layer': { const v = t.get('layer'); return { present: v != null && v !== '', value: v }; }
    case 'block': { const v = t.get('block'); return { present: v != null && v !== '', value: v }; }
    case 'attr': { const v = t.attr ? t.attr(f.name) : null; return { present: v != null, value: v }; }
    case 'prop': default: { const v = t.get(f.name); return { present: v !== undefined && v !== null && v !== '', value: v }; }
  }
}
/**
 * Facet'i değerlendirir. mode: 'applicability' (yalnız filtre) | 'requirement'.
 * Kardinalite (IDS): required — bulunmalı ve kısıtı sağlamalı; optional — varsa kısıtı sağlamalı;
 * prohibited — kısıt yoksa hiç bulunmamalı, kısıt varsa kısıtı sağlayan bir değer bulunmamalı.
 * entity/layer/block facet'lerinin kardinalitesi her zaman required'dır.
 */
export function evalFacet(t, f, mode = 'requirement') {
  const { present, value } = facetValue(t, f);
  const card = f.facet === 'entity' || f.facet === 'layer' || f.facet === 'block' ? 'required' : (f.cardinality || 'required');
  if (card === 'prohibited') {
    if (f.value === undefined) return !present;
    return !(present && matchRestriction(value, f.value));
  }
  if (!present) return mode === 'requirement' ? card === 'optional' : false;
  return matchRestriction(value, f.value);
}
/** Facet'in okunur Türkçe açıklaması */
export function describeFacet(f) {
  const what = f.facet === 'entity' ? t('tür') : f.facet === 'layer' ? t('katman') : f.facet === 'block' ? t('blok') : f.facet === 'attr' ? t('{name} özniteliği', { name: f.name }) : t('{name} alanı', { name: f.name });
  if (f.cardinality === 'prohibited') return f.value === undefined ? t('{what} bulunmamalı', { what }) : t('{what} {restriction} olmamalı', { what, restriction: describeRestriction(f.value) });
  if (f.cardinality === 'optional') return t('{what} (varsa) {restriction}', { what, restriction: describeRestriction(f.value) });
  return `${what} ${describeRestriction(f.value)}`;
}

// ---------------------------------------------------------------- paket doğrulama

const hasFn = (o, depth = 0) => {
  if (typeof o === 'function') return true;
  if (!o || typeof o !== 'object' || depth > 8) return false;
  return Object.values(o).some((v) => hasFn(v, depth + 1));
};
function checkRestriction(r, where, errs, depth = 0) {
  if (!isRestrictionObj(r) || depth > 8) return;
  if (r.pattern != null) {
    const p = String(r.pattern);
    if (p.length > LIMITS.pattern) errs.push(t('{where}: kalıp çok uzun (en çok {n} karakter)', { where, n: LIMITS.pattern }));
    else { try { anchored(p); } catch (err) { errs.push(t('{where}: geçersiz kalıp /{pattern}/ ({message})', { where, pattern: p, message: err.message })); } }
  }
  for (const k of ['min', 'max', 'minExclusive', 'maxExclusive', 'minLength', 'maxLength']) if (r[k] != null && !Number.isFinite(+r[k])) errs.push(t('{where}: {k} sayı olmalı', { where, k }));
  if (r.enumeration != null && !Array.isArray(r.enumeration)) errs.push(t('{where}: enumeration dizi olmalı', { where }));
  for (const x of [r.not, ...(Array.isArray(r.enumeration) ? r.enumeration : [])]) checkRestriction(x, where, errs, depth + 1);
}
/**
 * Paketi doğrular.
 * @param {object} pack
 * @param {{allowCode?: boolean}} opt allowCode: false → işlev (check/message) içeren kural reddedilir (JSON paketleri)
 * @returns {string[]} hata iletileri (boş: geçerli)
 */
export function validatePack(pack, { allowCode = true } = {}) {
  const errs = [];
  if (!pack || typeof pack !== 'object') return [t('Paket nesne olmalı')];
  if (!/^[A-Za-z0-9_.-]{1,40}$/.test(String(pack.id ?? ''))) errs.push(t('Paket kimliği (id) 1–40 karakter: harf, rakam, _ . -'));
  if (!Array.isArray(pack.rules)) { errs.push(t('rules dizisi yok')); return errs; }
  if (pack.rules.length > LIMITS.rules) errs.push(t('En çok {n} kural', { n: LIMITS.rules }));
  const seen = new Set();
  pack.rules.forEach((r, i) => {
    const where = r?.code ? t('Kural {n} ({code})', { n: i + 1, code: r.code }) : t('Kural {n}', { n: i + 1 });
    if (!r || typeof r !== 'object') { errs.push(t('{where}: nesne olmalı', { where })); return; }
    if (!/^[A-Za-z0-9_.-]{1,60}$/.test(String(r.code ?? ''))) errs.push(t('{where}: kod (code) 1–60 karakter: harf, rakam, _ . -', { where }));
    else if (seen.has(r.code)) errs.push(t('{where}: kod tekrarlanıyor', { where }));
    seen.add(r.code);
    if (r.severity != null && !SEVERITIES.includes(r.severity) && !SEV_ALIAS[String(r.severity).toLocaleLowerCase('tr')]) errs.push(t('{where}: bilinmeyen şiddet "{severity}"', { where, severity: r.severity }));
    if (!SCOPES.includes(r.scope)) errs.push(t('{where}: kapsam (scope) şunlardan biri olmalı: {values}', { where, values: SCOPES.join(', ') }));
    if (!allowCode && hasFn(r)) errs.push(t('{where}: JSON paketinde işlev kullanılamaz', { where }));
    if (r.check != null && typeof r.check !== 'function') errs.push(t('{where}: check işlev olmalı', { where }));
    if (r.message != null && typeof r.message !== 'string' && typeof r.message !== 'function') errs.push(t('{where}: message dizgi olmalı', { where }));
    if (typeof r.message === 'string' && r.message.length > LIMITS.text) errs.push(t('{where}: ileti çok uzun', { where }));
    if (r.check == null && !(Array.isArray(r.requirements) && r.requirements.length)) errs.push(t('{where}: requirements (ya da JS paketinde check) gerekli', { where }));
    for (const [key, list] of [['applicability', r.applicability], ['requirements', r.requirements]]) {
      if (list == null) continue;
      if (!Array.isArray(list)) { errs.push(t('{where}: {key} dizi olmalı', { where, key })); continue; }
      list.forEach((f, j) => {
        const fw = `${where} ${key}[${j}]`;
        if (!f || !FACET_KINDS.includes(f.facet)) { errs.push(t('{where}: facet şunlardan biri olmalı: {values}', { where: fw, values: FACET_KINDS.join(', ') })); return; }
        if ((f.facet === 'prop' || f.facet === 'attr') && !String(f.name ?? '').trim()) errs.push(t('{where}: name gerekli', { where: fw }));
        if (f.cardinality != null && !CARDINALITIES.includes(f.cardinality)) errs.push(t('{where}: kardinalite şunlardan biri olmalı: {values}', { where: fw, values: CARDINALITIES.join(', ') }));
        checkRestriction(f.value, fw, errs);
      });
    }
  });
  return errs;
}
/** JSON metninden kullanıcı paketi (işlevsiz) okur → {pack, errors} */
export function parsePackJson(text) {
  let o;
  try { o = JSON.parse(String(text ?? '')); } catch (err) { return { pack: null, errors: [t('JSON okunamadı: {message}', { message: err.message })] }; }
  const errors = validatePack(o, { allowCode: false });
  if (errors.length) return { pack: null, errors };
  return { pack: { ...o, source: o.source || 'user', user: true }, errors: [] };
}

// ---------------------------------------------------------------- paket kaydı

const PACKS = new Map();
/** Paketi kaydeder (aynı kimlik varsa değiştirir); geçersizse Error */
export function registerPack(pack, { allowCode = true } = {}) {
  const errs = validatePack(pack, { allowCode });
  if (errs.length) throw new Error(t('Kural paketi "{id}" geçersiz: {errors}', { id: pack?.id ?? '?', errors: errs.slice(0, 3).join('; ') }));
  if (!PACKS.has(pack.id) && PACKS.size >= LIMITS.packs) throw new Error(t('En çok {n} kural paketi', { n: LIMITS.packs }));
  PACKS.set(pack.id, pack);
  return pack;
}
export function unregisterPack(id) { return PACKS.delete(id); }
export function getPack(id) { return PACKS.get(id) || null; }
export function listPacks() { return [...PACKS.values()]; }
for (const p of BUILTIN_PACKS) registerPack({ ...p, builtin: true });

// ---------------------------------------------------------------- bağlam ve hedefler

/**
 * Değerlendirme bağlamı (tembel önbellekli).
 * @param {{doc?: object, project?: {list, source}, net?: object, panels?: Map}} input
 *   net / panels verilirse yeniden hesaplanmaz (ör. ETKI önbelleği)
 */
export function createContext(input = {}) {
  const ctx = {
    doc: input.doc || null,
    project: input.project || null,
    errors: [],
    _net: input.net, _panels: input.panels, _ents: null,
  };
  ctx.list = () => (Array.isArray(ctx.project?.list) ? ctx.project.list : []);
  /**
   * computeProject sonucu. Hata olursa (ör. besleme döngüsü, aynı adlı panolar) ctx.panelError atanır ve bu panolar dışarıda
   * bırakılarak yeniden denenir (ctx.panelSkipped); o da olmazsa null.
   */
  ctx.panels = () => {
    if (ctx._panels !== undefined) return ctx._panels;
    const list = ctx.list(), src = ctx.project?.source || null;
    ctx.panelError = null; ctx.panelSkipped = [];
    try { ctx._panels = list.length ? computeProject(list, src) : new Map(); }
    catch (err) {
      ctx.panelError = err; ctx._panels = null;
      try {
        const topo = panelTopology(list), skip = new Set([...topo.cycles.flat(), ...topo.duplicates]);
        if (skip.size) {
          const rest = list.filter((p) => !skip.has(p?.name) && !skip.has(p?.parent));
          ctx._panels = computeProject(rest, src);
          ctx.panelSkipped = list.filter((p) => !rest.includes(p)).map((p) => p?.name);
        }
      } catch { ctx._panels = null; }
    }
    return ctx._panels;
  };
  /** Ağ hesapları için pano sonuçları: cetvel / çizim güç farkında büyük güçle (pencerelerle aynı); fark yoksa ctx.panels() */
  ctx.netPanels = () => {
    const G = ctx.doc ? ctx.net() : null, list = ctx.list(), up = G?.nodes ? withLargerPower(list, powerMismatches(G)) : list;
    if (up === list) return ctx.panels();
    try { return computeProject(up, ctx.project?.source || null); } catch { return ctx.panels(); }
  };
  /** Bağlantı grafiği (çizim yoksa yalnız proje) */
  ctx.net = () => {
    if (ctx._net !== undefined) return ctx._net;
    try { ctx._net = buildNetGraph(ctx.doc || { items: new Map(), order: [], layouts: [] }, ctx.project); }
    catch (err) { ctx._net = null; ctx.netError = err; }
    return ctx._net;
  };
  ctx.entities = () => {
    if (ctx._ents) return ctx._ents;
    try { ctx._ents = ctx.doc ? sheetEntities(ctx.doc) : []; } catch { ctx._ents = []; }
    return ctx._ents;
  };
  /** Devrenin çizimdeki nesneleri (yük sembolleri + güzergâhlar): bağlantı grafiğinden */
  ctx.circuitRefs = (pano, devre) => {
    const G = ctx.doc ? ctx.net() : null;
    const c = G?.nodes.get(`C:${circuitKey(pano, devre)}`);
    if (!c) return [];
    const out = [...(c.refs || [])];
    for (const k of c.children || []) out.push(...(G.nodes.get(k)?.refs || []));
    return out;
  };
  ctx.panelRefs = (pano) => {
    const G = ctx.doc ? ctx.net() : null;
    return G?.nodes.get(`P:${pano}`)?.refs ? [...G.nodes.get(`P:${pano}`).refs] : [];
  };
  return ctx;
}

const entRef = (r) => ({ sheet: r.sheet ?? 'Model', id: r.id ?? null, uid: validUid(r.uid) ? r.uid : null });
/** Kapsam → hedefler. Hedef: {type, label, get(name), attr?(tag), refs: {uids, panel, circuit, ents}} */
const COLLECTORS = {
  entity(ctx) {
    return ctx.entities().map((it) => {
      const e = it.e;
      const props = { type: e.type, layer: e.layer, block: e.type === 'INSERT' ? e.name : undefined, uid: e.uid, sheet: it.sheet, color: e.colorIndex, linetype: e.lineType ?? e.linetype };
      return {
        type: e.type, label: e.type === 'INSERT' ? `${e.name} (${e.layer})` : `${e.type} (${e.layer})`,
        get: (n) => (n in props ? props[n] : getPath(e, n)), attr: (tag) => (e.type === 'INSERT' ? getAttr(e, tag) : null),
        refs: { uids: validUid(e.uid) ? [e.uid] : [], panel: null, circuit: null, ents: [entRef({ sheet: it.sheet, id: it.id, uid: e.uid })] },
      };
    });
  },
  load(ctx) {
    const G = ctx.net();
    if (!G) return [];
    return [...G.nodes.values()].filter((n) => n.kind === 'load').map((n) => ({
      type: 'load', label: n.label, get: (k) => getPath(n, k), attr: () => null,
      refs: { uids: n.uid ? [n.uid] : [], panel: n.pano || null, circuit: n.devre || null, ents: (n.refs || []).map(entRef) },
    }));
  },
  panel(ctx) {
    const P = ctx.panels();
    if (!P) return [];
    const seen = new Set(), out = [];
    for (const pn of ctx.list()) {
      if (!pn?.name || seen.has(pn.name) || !P.has(pn.name)) continue;
      seen.add(pn.name);
      const res = P.get(pn.name);
      const view = { ...pn, ...res, name: pn.name, pn, res };
      out.push({
        type: 'panel', label: pn.name, pn, res, get: (k) => getPath(view, k), attr: () => null,
        refs: { uids: [], ...(validUid(pn.uid) ? { puids: [pn.uid] } : {}), panel: pn.name, circuit: null, ents: [] }, // pano adıyla tanınır: iç kimlik sonradan damgalanabilir (PANOYERLESIM)
      });
    }
    return out;
  },
  circuit(ctx) {
    const P = ctx.panels();
    if (!P) return [];
    const seen = new Set(), out = [];
    for (const pn of ctx.list()) {
      if (!pn?.name || seen.has(pn.name) || !P.has(pn.name)) continue;
      seen.add(pn.name);
      const res = P.get(pn.name);
      // aynı pano içinde yinelenen / boş devre numarası: UID'siz satırlar aynı bulgu kimliğini almasın diye
      // ikinci ve sonraki satırlara sıra anahtarı (#2, #3…) verilir; ilk satırın kimliği değişmez
      const seenNo = new Map();
      for (const row of res.rows || []) {
        const no = rowKey(row); // numarasız satır "?5"
        const uid = validUid(row.uid) ? row.uid : null;
        const k = uid ? 0 : (seenNo.get(no) || 0) + 1;
        if (!uid) seenNo.set(no, k);
        out.push({
          type: 'circuit', label: `${pn.name}/${no}${row.desc ? ' ' + row.desc : ''}`, pn, row, res, get: (k) => getPath(row, k), attr: () => null,
          refs: { uids: uid ? [uid] : [], panel: pn.name, circuit: no, ents: [] },
          ...(k > 1 ? { key: `#${k}` } : {}),
        });
      }
    }
    return out;
  },
  project(ctx) {
    return [{ type: 'project', label: 'Proje', get: (k) => getPath(ctx.project, k), attr: () => null, refs: { uids: [], panel: null, circuit: null, ents: [] } }];
  },
};

// ---------------------------------------------------------------- bulgu

/** Şablon: {ad} → hedef alanı, {ad:1} → 1 ondalıklı sayı, {attr:TAG} → öznitelik, {label} → hedef adı */
export function formatMessage(tpl, t) {
  return String(tpl ?? '').replace(/\{([A-Za-zİıŞşĞğÜüÖöÇç_][\wİıŞşĞğÜüÖöÇç.]*)(?::([A-Za-z0-9_]+))?\}/g, (m, name, arg) => {
    let v;
    if (name === 'attr') { v = t.attr?.(arg); arg = undefined; }
    else if (name === 'label') v = t.label;
    else v = t.get(name);
    if (v == null) return '—';
    if (arg != null && /^\d$/.test(arg) && Number.isFinite(toNum(v))) return nfTr(toNum(v), +arg);
    if (typeof v === 'number') return nfTr(v, 3);
    if (typeof v === 'object') return '…';
    return String(v);
  });
}

/** Bulgu kimliği: kod + başvuruların kararlı özeti (+ kuralın verdiği anahtar) */
export function findingId(code, refs = {}, key = '') {
  const uids = [...new Set(refs.uids || [])].sort();
  const ents = uids.length ? '' : (refs.ents || []).map((r) => `${r.sheet}#${r.id}`).sort().join(',');
  return `${code}@${hash36([uids.join(','), refs.panel ?? '', refs.circuit ?? '', ents, key].join('|'))}`;
}

/** Ham bulguyu şemaya göre normalleştirir */
export function makeFinding(raw, rule = {}, pack = {}) {
  const code = String(raw.code || rule.code || 'KURAL');
  const severity = normSeverity(raw.severity ?? rule.severity);
  const r = raw.refs || {};
  const ents = (Array.isArray(r.ents) ? r.ents : []).filter(Boolean).map(entRef);
  const uids = [...new Set([...(r.uids || []), ...(raw.uid || []), ...ents.map((x) => x.uid)].filter(validUid))];
  const refs = { uids, panel: r.panel ?? null, circuit: r.circuit != null ? String(r.circuit) : null, ents };
  const message = String(raw.message ?? raw.text ?? rule.title ?? code).slice(0, 2000);
  const puids = raw.id ? [] : (r.puids || []).filter(validUid);
  const f = {
    id: raw.id || findingId(code, refs, raw.key || ''),
    ...(puids.length ? { oldId: findingId(code, { ...refs, uids: [...new Set([...uids, ...puids])] }, raw.key || '') } : {}), // rc.7 ve öncesi panonun iç kimliğini de katardı: o sürümde yok sayılan bulgu tanınsın
    code, severity, message, text: message,
    pack: pack.id || raw.pack || null, source: raw.source || rule.source || pack.source || pack.id || null, rule: rule.code || code,
    clause: raw.clause ?? rule.clause ?? '', fix: raw.fix ?? rule.fix ?? null, fixCmd: raw.fixCmd ?? rule.fixCmd ?? null,
    state: normState(raw.state), mode: raw.mode ?? null,
    refs, uid: uids,
  };
  if (raw.data !== undefined) f.data = raw.data;
  return f;
}

// ---------------------------------------------------------------- değerlendirme

const ruleOn = (pack, rule, opts) => {
  if (opts.disabledRules?.has?.(rule.code)) return false;
  if (opts.enabledRules?.has?.(rule.code)) return true;
  return rule.enabled !== false;
};
const packOn = (pack, opts) => {
  if (opts.packs) return opts.packs.includes(pack.id);
  if (opts.disabledPacks?.has?.(pack.id)) return false;
  if (opts.enabledPacks?.has?.(pack.id)) return true;
  return pack.enabled !== false;
};

/** Tek kuralı hedeflere uygular → ham bulgular */
function runRule(rule, targets, ctx) {
  const out = [];
  for (const t of targets) {
    if (Array.isArray(rule.applicability) && !rule.applicability.every((f) => evalFacet(t, f, 'applicability'))) continue;
    if (typeof rule.check === 'function') {
      const r = rule.check(t, ctx);
      if (!r) continue;
      for (const x of [].concat(r)) if (x) out.push({ ...x, refs: x.refs || t.refs, ...(x.key == null && !x.refs && t.key ? { key: t.key } : {}) });
      continue;
    }
    const fails = (rule.requirements || []).filter((f) => !evalFacet(t, f, 'requirement'));
    if (!fails.length) continue;
    const message = typeof rule.message === 'function' ? rule.message(t, ctx, fails)
      : rule.message ? formatMessage(rule.message, t)
      : `${t.label}: ${fails.map(describeFacet).join('; ')}`;
    out.push(t.key ? { message, refs: t.refs, key: t.key } : { message, refs: t.refs });
  }
  return out;
}

/**
 * Kuralları değerlendirir.
 * @param {object|{doc, project, net?, panels?}} input bağlam (createContext) ya da girdi
 * @param {{packs?: string[], disabledPacks?: Set, enabledPacks?: Set, disabledRules?: Set, enabledRules?: Set,
 *          ignored?: Set|Map|object, prev?: object[], keepFixed?: boolean, mode?: string}} opts
 * @returns {{findings: object[], counts: object, errors: {pack, rule, message}[], stats: {packs, rules, ms}}}
 */
export function evaluate(input = {}, opts = {}) {
  const t0 = Date.now();
  const ctx = typeof input.panels === 'function' ? input : createContext(input);
  const targetCache = new Map();
  const targetsOf = (scope) => {
    if (!targetCache.has(scope)) {
      let list = [];
      try { list = COLLECTORS[scope] ? COLLECTORS[scope](ctx) : []; } catch (err) { ctx.errors.push({ pack: null, rule: null, message: t('{scope} hedefleri: {message}', { scope, message: err.message }) }); }
      targetCache.set(scope, list);
    }
    return targetCache.get(scope);
  };
  const errors = [];
  const byId = new Map();
  const ran = new Set(); // hatasız çalışan kurallar ("paket|kod"): yalnız bunların eski bulguları "düzeldi" sayılabilir
  let nPacks = 0, nRules = 0;
  const packs = opts.packList || listPacks();
  for (const pack of packs) {
    if (!packOn(pack, opts)) continue;
    nPacks++;
    for (const rule of pack.rules) {
      if (!ruleOn(pack, rule, opts)) continue;
      nRules++;
      let raws;
      try { raws = runRule(rule, targetsOf(rule.scope), ctx); }
      catch (err) { errors.push({ pack: pack.id, rule: rule.code, message: String(err?.message || err) }); continue; }
      ran.add(`${pack.id}|${rule.code}`);
      for (const raw of raws) {
        const f = makeFinding(raw, rule, pack);
        if (opts.mode && f.mode == null) f.mode = opts.mode;
        if (!byId.has(f.id)) byId.set(f.id, f);
        if (byId.size >= LIMITS.findings) break;
      }
    }
  }
  errors.push(...ctx.errors);
  let findings = [...byId.values()];
  findings = reconcile(findings, opts.prev || [], opts.ignored, { keepFixed: opts.keepFixed !== false, ran });
  sortFindings(findings);
  return { findings, counts: countFindings(findings), errors, stats: { packs: nPacks, rules: nRules, ms: Date.now() - t0 }, ctx };
}

/** Bulguların başvurularını (çizim nesneleri) tembel olarak tamamlar (yalnız tıklanınca gerekir) */
export function resolveRefs(f, ctx) {
  if (f.refs.ents.length || !ctx) return f.refs.ents;
  let refs = [];
  try {
    if (f.refs.circuit != null && f.refs.panel != null) refs = ctx.circuitRefs(f.refs.panel, f.refs.circuit);
    else if (f.refs.panel != null) refs = ctx.panelRefs(f.refs.panel);
  } catch { refs = []; }
  f.refs.ents = refs.map(entRef);
  return f.refs.ents;
}

const isIgnored = (ignored, id) => !!ignored && (ignored instanceof Set || ignored instanceof Map ? ignored.has(id) : Object.prototype.hasOwnProperty.call(ignored.items || ignored, id));
/**
 * Durumları kurar: yok sayma listesindekiler 'ignored', önceki değerlendirmede açık olup artık bulunmayanlar 'fixed'
 * (keepFixed: listede tutulur, bir sonraki değerlendirmede düşer).
 */
export function reconcile(next, prev = [], ignored = null, { keepFixed = true, ran = null } = {}) {
  const ids = new Set(next.map((f) => f.id));
  for (const f of next) f.state = isIgnored(ignored, f.id) || (f.oldId && isIgnored(ignored, f.oldId)) ? 'ignored' : 'open';
  if (!keepFixed) return next;
  const out = [...next];
  for (const p of prev) if (p.state === 'open' && !ids.has(p.id) && (!ran || ran.has(`${p.pack}|${p.rule}`))) out.push({ ...p, state: 'fixed' });
  return out;
}

export function sortFindings(list) {
  const so = { open: 0, ignored: 1, fixed: 2 };
  return list.sort((a, b) => (so[a.state] - so[b.state]) || (severityRank(a.severity) - severityRank(b.severity)) || String(a.pack).localeCompare(String(b.pack)) || a.code.localeCompare(b.code) || String(a.refs.panel ?? '').localeCompare(String(b.refs.panel ?? ''), 'tr', { numeric: true }) || String(a.refs.circuit ?? '').localeCompare(String(b.refs.circuit ?? ''), 'tr', { numeric: true }) || a.message.localeCompare(b.message, 'tr'));
}

/** Şiddete göre sayım (yalnız açık bulgular) + durum sayıları */
export function countFindings(list) {
  const c = { error: 0, dimfail: 0, warning: 0, info: 0, unchecked: 0, open: 0, ignored: 0, fixed: 0, total: list.length };
  for (const f of list) { c[f.state] = (c[f.state] || 0) + 1; if (f.state === 'open') c[f.severity] = (c[f.severity] || 0) + 1; }
  return c;
}

/**
 * Süzgeç: {severities?: Set|string[], packs?: Set|string[], states?: Set|string[], text?: string}
 * text: kod, ileti, pano, devre ve madde içinde büyük/küçük harf duyarsız arama
 */
export function filterFindings(list, flt = {}) {
  const S = (x) => (x == null ? null : x instanceof Set ? x : new Set(x));
  const sev = S(flt.severities), packs = S(flt.packs), states = S(flt.states);
  const q = String(flt.text ?? '').trim().toLocaleLowerCase('tr');
  return list.filter((f) => (!sev || sev.has(f.severity)) && (!packs || packs.has(f.pack)) && (!states || states.has(f.state))
    && (!q || [f.code, f.message, f.refs.panel, f.refs.circuit, f.clause, f.fix].some((s) => s != null && String(s).toLocaleLowerCase('tr').includes(q))));
}

// ---------------------------------------------------------------- CSV

/** Bulgular → CSV (';' ayraçlı, UTF-8 BOM; Excel Türkçe yerel ayarı) */
export function findingsCsv(list, { title = tOut('VoltCAD kural denetimi'), date = null } = {}) {
  const rows = [[title], ...(date ? [[tOut('Tarih'), date]] : []), [],
    [tOut('Şiddet'), tOut('Durum'), tOut('Kod'), tOut('Paket'), tOut('İleti'), tOut('Pano'), tOut('Devre'), tOut('Madde'), tOut('Öneri'), tOut('Nesne UID'), tOut('Kimlik')]];
  for (const f of list) rows.push([SEVERITY_SRC[f.severity] ? tOut(SEVERITY_SRC[f.severity]) : f.severity, f.state === 'open' ? tcOut('bulgu', 'Açık') : STATE_SRC[f.state] ? tOut(STATE_SRC[f.state]) : f.state, f.code, f.pack || '', toOut(f.message), f.refs.panel ?? '', f.refs.circuit ?? '', clauseOut(f.clause), toOut(f.fix || ''), f.refs.uids.join(' '), f.id]);
  return '﻿' + rows.map((r) => csvRow(r, csvCellQ)).join('\r\n');
}

// ---------------------------------------------------------------- yok sayma listesi (kalıcı)

/** Boş yok sayma deposu: {v: 1, items: {id: {code, note, at, uids, panel, circuit}}} */
export const newIgnoreStore = () => ({ v: 1, items: {} });
export function ignoreFinding(store, f, note = '', at = new Date().toISOString()) {
  if (Object.keys(store.items).length >= LIMITS.ignored && !store.items[f.id]) return false;
  store.items[f.id] = { code: f.code, note: String(note || '').slice(0, 200), at, uids: [...(f.refs?.uids || [])].slice(0, 20), panel: f.refs?.panel ?? null, circuit: f.refs?.circuit ?? null };
  return true;
}
export function unignoreFinding(store, id) { const had = !!store.items[id]; delete store.items[id]; return had; }
export const ignoredCount = (store) => Object.keys(store?.items || {}).length;
/** Kayıttan (.vcad / proje) okunan deponun doğrulanması; bozuk girdiler atlanır */
export function parseIgnoreStore(data) {
  const st = newIgnoreStore();
  const items = data && typeof data === 'object' ? data.items : null;
  if (!items || typeof items !== 'object') return st;
  let n = 0;
  for (const [id, v] of Object.entries(items)) {
    if (n >= LIMITS.ignored) break;
    if (!/^[A-Za-z0-9_.-]{1,60}@[0-9a-z]{1,13}$/.test(id) || !v || typeof v !== 'object') continue;
    st.items[id] = { code: String(v.code ?? id.split('@')[0]).slice(0, 60), note: String(v.note ?? '').slice(0, 200), at: String(v.at ?? ''), uids: Array.isArray(v.uids) ? v.uids.filter(validUid).slice(0, 20) : [], panel: v.panel == null ? null : String(v.panel), circuit: v.circuit == null ? null : String(v.circuit) };
    n++;
  }
  return st;
}
/** İki depoyu birleştirir (b'deki girdiler a'ya eklenir; a değişir) */
export function mergeIgnoreStores(a, b) {
  for (const [id, v] of Object.entries(b?.items || {})) if (!a.items[id] && ignoredCount(a) < LIMITS.ignored) a.items[id] = v;
  return a;
}
/** DXF XDATA için: nesnenin UID'sine bağlı yok sayılan bulgu kimlikleri (';' ayraçlı, ≤ 250 karakter) */
export function ignoreKeysForUid(store, uid) {
  if (!validUid(uid)) return '';
  const keys = [];
  let len = 0;
  for (const [id, v] of Object.entries(store?.items || {})) {
    if (!v.uids?.includes(uid)) continue;
    if (len + id.length + 1 > 250) break;
    keys.push(id); len += id.length + 1;
  }
  return keys.join(';');
}
/** DXF XDATA'dan okunan kimlikleri depoya ekler (nesne UID'siyle) */
export function addIgnoreKeys(store, value, uid = null) {
  let n = 0;
  for (const id of String(value ?? '').split(';').map((s) => s.trim()).filter(Boolean)) {
    if (!/^[A-Za-z0-9_.-]{1,60}@[0-9a-z]{1,13}$/.test(id)) continue;
    const cur = store.items[id];
    if (cur) { if (validUid(uid) && !cur.uids.includes(uid)) cur.uids.push(uid); continue; }
    if (ignoredCount(store) >= LIMITS.ignored) break;
    store.items[id] = { code: id.split('@')[0], note: '', at: '', uids: validUid(uid) ? [uid] : [], panel: null, circuit: null };
    n++;
  }
  return n;
}
