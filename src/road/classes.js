// Yol aydınlatması sınıfları: EN 13201-2 sınıf şablonu, CEN/TR 13201-1 parametrik seçim sihirbazı ve TEDAŞ profili.
// Saf mantık, DOM yok; node --test ile doğrudan sınanır (tests/road-classes.test.js). Arayüz road-ext biriminde (src/ext/road.js).
//
// Veri:
//   src/rules/en13201-2.json      — EN 13201-2:2015 ve prEN 13201-2:2026 için sınıf/ölçüt YAPISI; bütün sınırlar ve
//                                    CEN/TR 13201-1 ağırlıkları (vw) null (standart metni telifli, kopyalanmaz).
//   src/rules/tedas-yol-2022.json — TEDAŞ 2022 profili: Çizelge 2 satırları boş, kavşak kuralı yapısı doğrulanmamış.
// Kullanıcı lisanslı nüshasından sayıları girer ya da JSON içe aktarır ve "dogrulandi": true yapar.
//
// Kurallar:
//   - Sınır değeri null olan ölçüt denetimde '–' gösterir, sonuç "belirsiz" (ok = null) olur ve uyarı üretilir.
//   - "dogrulandi": false olan her tablo sonuca uyarı ekler.
//   - CEN/TR 13201-1 seçimi: sınıf no = taban − ΣVW; yuvarlama 'asagi' (varsayılan, küçük numara = daha sıkı sınıf),
//     'yukari' ya da 'en_yakin'; sonuç ailenin aralığına kırpılır. Herhangi bir seçilen vw null ise sınıf verilmez.
//   - Kavşak (TEDAŞ md. 7(3) / Çizelge 2, doğrulanmalı): gelen yolların en yüksek sınıfının eşdeğer C sınıfı,
//     kademe_farki kadar üst sınıf. C girişleri doğrudan, M girişleri profildeki eşdeğerlik tablosuyla çevrilir.
import { t, N_, fmtNum } from '../i18n.js';
import CLASS_RULES_JSON from '../rules/en13201-2.json' with { type: 'json' };
import TEDAS_JSON from '../rules/tedas-yol-2022.json' with { type: 'json' };

export const RULES_SCHEMA = 'voltcad-en13201-2';
export const RULES_VERSION = 1;
export const TEDAS_SCHEMA = 'voltcad-tedas-yol';
export const TEDAS_VERSION = 1;
/** Sınır değeri girilmemiş ölçütün gösterimi */
export const DASH = '–';

/** Programla gelen şablonlar (doğrulanmamış, sınırlar boş) */
export const DEFAULT_CLASS_RULES_JSON = CLASS_RULES_JSON;
export const DEFAULT_TEDAS_PROFILE_JSON = TEDAS_JSON;

/** Sınıf aileleri ve geçerli numara aralıkları (EN 13201-2) */
export const FAMILIES = Object.freeze({
  M: { min: 1, max: 6 },
  C: { min: 0, max: 5 },
  P: { min: 1, max: 7 },
  HS: { min: 1, max: 4 },
  SC: { min: 1, max: 9 },
  EV: { min: 1, max: 6 },
});

const FAMILY_LABELS = {
  M: N_('Motorlu taşıt yolları (parıltı)'),
  C: N_('Çatışma alanları (aydınlık düzeyi)'),
  P: N_('Yaya ve düşük hızlı alanlar'),
  HS: N_('Yarı küresel aydınlık düzeyi'),
  SC: N_('Yarı silindirik aydınlık düzeyi'),
  EV: N_('Düşey düzlem aydınlık düzeyi'),
};

const PARAM_LABELS = {
  hiz: N_('Tasarım / seyir hızı'),
  trafik_hacmi: N_('Trafik hacmi'),
  trafik_bilesimi: N_('Trafik bileşimi'),
  yol_ayrimi: N_('Taşıt yollarının ayrılması'),
  kavsak_yogunlugu: N_('Kavşak yoğunluğu'),
  park_arac: N_('Park etmiş araçlar'),
  ortam_parlakligi: N_('Çevre parlaklığı'),
  yon_bulma: N_('Yön bulma güçlüğü'),
  kullanim_yogunlugu: N_('Kullanım yoğunluğu'),
  yuz_tanima: N_('Yüz tanıma gereksinimi'),
};

const OPTION_LABELS = {
  cok_yuksek: N_('Çok yüksek'), yuksek: N_('Yüksek'), orta: N_('Orta'), dusuk: N_('Düşük'), cok_dusuk: N_('Çok düşük'),
  var: N_('Var'), yok: N_('Yok'),
  karisik_yogun_motorsuz: N_('Karışık, motorsuz oranı yüksek'), karisik: N_('Karışık trafik'), yalniz_motorlu: N_('Yalnız motorlu'),
  yaya_bisiklet_motorlu: N_('Yaya, bisiklet ve motorlu'), yaya_motorlu: N_('Yaya ve motorlu'), yaya_bisiklet: N_('Yaya ve bisiklet'), yalniz_yaya: N_('Yalnız yaya'),
  cok_zor: N_('Çok zor'), zor: N_('Zor'), kolay: N_('Kolay'),
  yogun: N_('Yoğun'), normal: N_('Normal'), sakin: N_('Sakin'),
  gerekli: N_('Gerekli'), gerekmez: N_('Gerekmez'),
};

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const numOrNull = (v) => (isNum(v) ? v : null);

// ------------------------------------------------------------------ sınıf adları

/** 'M3' → {family:'M', n:3}; geçersizse null */
export function parseClass(name) {
  const m = /^(M|C|P|HS|SC|EV)(\d)$/.exec(String(name ?? '').trim().toUpperCase());
  if (!m) return null;
  const f = FAMILIES[m[1]], n = +m[2];
  if (n < f.min || n > f.max) return null;
  return { family: m[1], n };
}

export const isValidClass = (name) => parseClass(name) !== null;

/** Ailenin çevrilmiş adı */
export function familyLabel(family) { return FAMILY_LABELS[family] ? t(FAMILY_LABELS[family]) : String(family ?? ''); }

/** Ailedeki bütün sınıf adları (M → M1…M6) */
export function familyClasses(family) {
  const f = FAMILIES[family];
  if (!f) return [];
  const out = [];
  for (let i = f.min; i <= f.max; i++) out.push(family + i);
  return out;
}

// ------------------------------------------------------------------ EN 13201-2 kural tablosu

function checkHeader(json, schema, version, errors) {
  if (json.sema != null && json.sema !== schema) errors.push(t('Şema uyuşmazlığı: “{found}” (beklenen “{exp}”)', { found: String(json.sema), exp: schema }));
  if (json.surum == null) errors.push(t('Eksik alan: {key}', { key: 'surum' }));
  else if (json.surum !== version) errors.push(t('Sürüm uyuşmazlığı: {found} (desteklenen {exp})', { found: String(json.surum), exp: version }));
}

/**
 * EN 13201-2 kural JSON'unu doğrular.
 * @returns {{ok: boolean, rules: object, errors: string[]}} hata varsa rules programla gelen şablondur
 */
export function validateClassRules(json) {
  const errors = [];
  if (!isObj(json)) return { ok: false, rules: normalizeClassRules(CLASS_RULES_JSON), errors: [t('Kural verisi bir JSON nesnesi olmalı')] };
  checkHeader(json, RULES_SCHEMA, RULES_VERSION, errors);
  if (!isObj(json.baskilar) || !Object.keys(json.baskilar).length) errors.push(t('Eksik alan: {key}', { key: 'baskilar' }));
  else {
    if (json.varsayilan_baski != null && !json.baskilar[json.varsayilan_baski]) errors.push(t('Varsayılan baskı “{ed}” tabloda yok', { ed: String(json.varsayilan_baski) }));
    for (const [ed, e] of Object.entries(json.baskilar)) {
      const at = `baskilar.${ed}`;
      if (!isObj(e) || !isObj(e.aileler)) { errors.push(t('Eksik alan: {key}', { key: `${at}.aileler` })); continue; }
      for (const [fam, fd] of Object.entries(e.aileler)) {
        const fat = `${at}.aileler.${fam}`;
        if (!FAMILIES[fam]) { errors.push(t('Geçersiz sınıf ailesi: {key}', { key: fat })); continue; }
        if (!isObj(fd)) { errors.push(t('Eksik alan: {key}', { key: fat })); continue; }
        const crit = fd.olcutler;
        if (!Array.isArray(crit) || !crit.length) { errors.push(t('Eksik alan: {key}', { key: `${fat}.olcutler` })); continue; }
        const keys = [];
        crit.forEach((c, i) => {
          if (!isObj(c) || typeof c.anahtar !== 'string' || !c.anahtar.trim()) errors.push(t('Eksik alan: {key}', { key: `${fat}.olcutler[${i}].anahtar` }));
          else keys.push(c.anahtar);
          if (isObj(c) && c.yon !== 'min' && c.yon !== 'max') errors.push(t('{key} “min” ya da “max” olmalı', { key: `${fat}.olcutler[${i}].yon` }));
          if (isObj(c) && c.kosul != null && !(typeof c.kosul === 'string' && c.kosul.trim())) errors.push(t('{key} boş olmayan metin olmalı', { key: `${fat}.olcutler[${i}].kosul` }));
        });
        if (!isObj(fd.siniflar)) { errors.push(t('Eksik alan: {key}', { key: `${fat}.siniflar` })); continue; }
        for (const [cls, lim] of Object.entries(fd.siniflar)) {
          const p = parseClass(cls);
          if (!p || p.family !== fam || cls !== cls.trim().toUpperCase()) { errors.push(t('Geçersiz sınıf: {cls} ({key})', { cls, key: fat })); continue; }
          if (!isObj(lim)) { errors.push(t('Eksik alan: {key}', { key: `${fat}.siniflar.${cls}` })); continue; }
          for (const k of keys) {
            if (!(k in lim)) errors.push(t('Eksik alan: {key}', { key: `${fat}.siniflar.${cls}.${k}` }));
            else if (lim[k] !== null && !(isNum(lim[k]) && lim[k] >= 0)) errors.push(t('{key} null ya da ≥ 0 sayı olmalı', { key: `${fat}.siniflar.${cls}.${k}` }));
            else if ((k === 'Uo' || k === 'Ul') && isNum(lim[k]) && lim[k] > 1) errors.push(t('{key} 0…1 aralığında olmalı', { key: `${fat}.siniflar.${cls}.${k}` }));
          }
        }
      }
    }
  }
  if (json.secim != null) validateWizard(json.secim, errors);
  const ok = errors.length === 0;
  return { ok, rules: normalizeClassRules(ok ? json : CLASS_RULES_JSON), errors };
}

function validateWizard(s, errors) {
  if (!isObj(s) || !isObj(s.aileler)) { errors.push(t('Eksik alan: {key}', { key: 'secim.aileler' })); return; }
  for (const [fam, w] of Object.entries(s.aileler)) {
    const at = `secim.aileler.${fam}`;
    if (!FAMILIES[fam]) { errors.push(t('Geçersiz sınıf ailesi: {key}', { key: at })); continue; }
    if (!isObj(w)) { errors.push(t('Eksik alan: {key}', { key: at })); continue; }
    if (!isNum(w.taban)) errors.push(t('Eksik alan: {key}', { key: `${at}.taban` }));
    else if (!Number.isInteger(w.taban)) errors.push(t('{key} tamsayı olmalı', { key: `${at}.taban` }));
    const F = FAMILIES[fam];
    let rangeOk = true;
    for (const k of ['en_kucuk', 'en_buyuk']) {
      if (w[k] == null) continue;
      if (!Number.isInteger(w[k]) || w[k] < F.min || w[k] > F.max) { rangeOk = false; errors.push(t('{key} {lo}…{hi} aralığında tamsayı olmalı', { key: `${at}.${k}`, lo: F.min, hi: F.max })); }
    }
    if (rangeOk && w.en_kucuk != null && w.en_buyuk != null && w.en_kucuk > w.en_buyuk) errors.push(t('{a} {b} değerinden büyük olamaz', { a: `${at}.en_kucuk`, b: `${at}.en_buyuk` }));
    if (w.yuvarlama != null && !['asagi', 'yukari', 'en_yakin'].includes(w.yuvarlama)) errors.push(t('{key} “asagi”, “yukari” ya da “en_yakin” olmalı', { key: `${at}.yuvarlama` }));
    if (!Array.isArray(w.parametreler)) { errors.push(t('Eksik alan: {key}', { key: `${at}.parametreler` })); continue; }
    w.parametreler.forEach((p, i) => {
      const pat = `${at}.parametreler[${i}]`;
      if (!isObj(p) || typeof p.anahtar !== 'string' || !p.anahtar) { errors.push(t('Eksik alan: {key}', { key: `${pat}.anahtar` })); return; }
      if (!Array.isArray(p.secenekler) || !p.secenekler.length) { errors.push(t('Eksik alan: {key}', { key: `${pat}.secenekler` })); return; }
      p.secenekler.forEach((o, k) => {
        if (!isObj(o) || typeof o.anahtar !== 'string' || !o.anahtar) errors.push(t('Eksik alan: {key}', { key: `${pat}.secenekler[${k}].anahtar` }));
        else if (o.vw !== null && o.vw !== undefined && !isNum(o.vw)) errors.push(t('{key} null ya da sayı olmalı', { key: `${pat}.secenekler[${k}].vw` }));
      });
    });
  }
}

/** Kural JSON'unu hesapta kullanılan düz biçime çevirir (yapı validateClassRules ile denetlenmiş varsayılır) */
export function normalizeClassRules(json = CLASS_RULES_JSON) {
  const j = isObj(json) ? json : {};
  const editions = {};
  for (const [ed, e] of Object.entries(isObj(j.baskilar) ? j.baskilar : {})) {
    if (!isObj(e) || !isObj(e.aileler)) continue;
    const families = {};
    for (const [fam, fd] of Object.entries(e.aileler)) {
      if (!FAMILIES[fam] || !isObj(fd) || !Array.isArray(fd.olcutler)) continue;
      const criteria = fd.olcutler.filter((c) => isObj(c) && typeof c.anahtar === 'string')
        .map((c) => ({ key: c.anahtar, dir: c.yon === 'max' ? 'max' : 'min', unit: String(c.birim ?? ''), cond: typeof c.kosul === 'string' && c.kosul.trim() ? c.kosul.trim() : null }));
      const classes = {};
      for (const [cls, lim] of Object.entries(isObj(fd.siniflar) ? fd.siniflar : {})) {
        if (!parseClass(cls) || !isObj(lim)) continue;
        classes[cls] = Object.fromEntries(criteria.map((c) => [c.key, numOrNull(lim[c.key])]));
      }
      families[fam] = { name: String(fd.ad ?? fam), criteria, classes };
    }
    editions[ed] = { key: ed, name: String(e.ad ?? ed), clause: String(e.kaynak_madde ?? ''), draft: e.taslak === true, families };
  }
  const s = isObj(j.secim) ? j.secim : {};
  const wfam = {};
  for (const [fam, w] of Object.entries(isObj(s.aileler) ? s.aileler : {})) {
    if (!FAMILIES[fam] || !isObj(w)) continue;
    wfam[fam] = {
      base: isNum(w.taban) ? w.taban : null,
      min: Number.isInteger(w.en_kucuk) ? w.en_kucuk : FAMILIES[fam].min,
      max: Number.isInteger(w.en_buyuk) ? w.en_buyuk : FAMILIES[fam].max,
      rounding: ['asagi', 'yukari', 'en_yakin'].includes(w.yuvarlama) ? w.yuvarlama : 'asagi',
      params: (Array.isArray(w.parametreler) ? w.parametreler : []).filter((p) => isObj(p) && typeof p.anahtar === 'string')
        .map((p) => ({
          key: p.anahtar, name: p.ad != null ? String(p.ad) : null,
          options: (Array.isArray(p.secenekler) ? p.secenekler : []).filter((o) => isObj(o) && typeof o.anahtar === 'string')
            .map((o) => ({ key: o.anahtar, name: o.ad != null ? String(o.ad) : null, vw: numOrNull(o.vw) })),
        })),
    };
  }
  const edKeys = Object.keys(editions);
  return {
    label: String(j.etiket ?? ''),
    verified: j.dogrulandi === true,
    defaultEdition: editions[j.varsayilan_baski] ? String(j.varsayilan_baski) : (edKeys[0] ?? null),
    editions,
    wizard: { verified: s.dogrulandi === true, clause: String(s.kaynak_madde ?? ''), families: wfam },
  };
}

/** Programla gelen şablonun düz biçimi */
export const DEFAULT_CLASS_RULES = normalizeClassRules(CLASS_RULES_JSON);

function pickEdition(rules, edition) {
  const ed = edition ?? rules?.defaultEdition;
  return rules?.editions?.[ed] ?? null;
}

/** Sınıfın ölçütleri ve sınırları; sınıf/baskı tabloda yoksa null */
export function classLimits(rules, cls, edition) {
  const p = parseClass(cls);
  const e = pickEdition(rules, edition);
  if (!p || !e) return null;
  const fd = e.families[p.family];
  const lim = fd?.classes?.[p.family + p.n];
  if (!lim) return null;
  return { cls: p.family + p.n, family: p.family, edition: e.key, editionName: e.name, criteria: fd.criteria.map((c) => ({ ...c, limit: lim[c.key] ?? null })) };
}

const fmt = (v) => (v == null ? DASH : fmtNum(v, 4));

/**
 * Hesap değerlerini sınıf sınırlarıyla karşılaştırır.
 * @param {object} rules normalizeClassRules çıktısı
 * @param {string} cls 'M3', 'C2' …
 * @param {Record<string, number>} values ölçüt anahtarı → hesap değeri (ör. {L_ort: 1.1, Uo: 0.42})
 * @param {{edition?: string, yuzTanima?: boolean, kosullar?: Record<string, boolean>}} [opts]
 *   Koşullu ölçütler (şablonda "kosul" alanı olanlar, ör. P sınıflarında yüz tanıma için Ev_min/Esc_min) yalnız
 *   koşul açıksa denetlenir: kosullar[kosul] === true ya da kosul 'yuz_tanima' için yuzTanima === true.
 * @returns {{cls, family, edition, rows: Array<{key,dir,unit,limit,value,ok,limitText,valueText}>, ok: boolean|null, warnings: string[]}}
 *   ok: true (hepsi sağlanıyor), false (en az biri sağlanmıyor), null (karar verilemedi: '–' sınır ya da eksik değer)
 */
export function checkClass(rules, cls, values = {}, { edition, yuzTanima, kosullar } = {}) {
  const warnings = [];
  const L = classLimits(rules, cls, edition);
  if (!L) {
    warnings.push(t('Sınıf “{cls}” seçilen baskıda tanımlı değil', { cls: String(cls ?? '') }));
    return { cls: String(cls ?? ''), family: parseClass(cls)?.family ?? null, edition: edition ?? rules?.defaultEdition ?? null, rows: [], ok: null, warnings };
  }
  let anyFalse = false, anyNull = false;
  const missingLimits = [];
  const condOn = (cond) => cond == null || kosullar?.[cond] === true || (cond === 'yuz_tanima' && yuzTanima === true);
  const rows = L.criteria.filter((c) => condOn(c.cond)).map((c) => {
    const value = numOrNull(values?.[c.key]);
    let ok = null;
    if (c.limit == null) { missingLimits.push(c.key); anyNull = true; }
    else if (value == null) { anyNull = true; warnings.push(t('{cls}: {key} için hesap değeri yok', { cls: L.cls, key: c.key })); }
    else { ok = c.dir === 'max' ? value <= c.limit + 1e-12 : value >= c.limit - 1e-12; if (!ok) anyFalse = true; }
    return { key: c.key, dir: c.dir, unit: c.unit, cond: c.cond, limit: c.limit, value, ok, limitText: fmt(c.limit), valueText: fmt(value) };
  });
  if (missingLimits.length) warnings.push(t('{cls}: sınır değeri girilmemiş ({keys}); denetim “–” gösterir', { cls: L.cls, keys: missingLimits.join(', ') }));
  appendRuleWarnings(rules, L.edition, warnings);
  return { cls: L.cls, family: L.family, edition: L.edition, rows, ok: anyFalse ? false : anyNull ? null : true, warnings };
}

function appendRuleWarnings(rules, edition, warnings) {
  if (!rules?.verified) warnings.push(t('Kural tablosu doğrulanmamış (src/rules/en13201-2.json “dogrulandi”: false)'));
  const e = rules?.editions?.[edition];
  if (e?.draft) warnings.push(t('{ed} taslaktır, son EN değildir', { ed: e.name }));
}

// ------------------------------------------------------------------ CEN/TR 13201-1 sihirbazı

/** Sihirbaz parametreleri, çevrilmiş etiketlerle */
export function wizardParams(rules, family) {
  const w = rules?.wizard?.families?.[family];
  if (!w) return [];
  return w.params.map((p) => ({
    key: p.key,
    label: PARAM_LABELS[p.key] ? t(PARAM_LABELS[p.key]) : (p.name ?? p.key),
    options: p.options.map((o) => ({ key: o.key, label: OPTION_LABELS[o.key] ? t(OPTION_LABELS[o.key]) : (o.name ?? o.key), vw: o.vw })),
  }));
}

/**
 * CEN/TR 13201-1 parametrik seçim: sınıf no = taban − ΣVW.
 * @param {Record<string,string>} choices parametre anahtarı → seçenek anahtarı
 * @returns {{family, cls: string|null, vws: number|null, raw: number|null, missing: string[], warnings: string[]}}
 */
export function selectClass(rules, family, choices = {}) {
  const warnings = [];
  const w = rules?.wizard?.families?.[family];
  if (!w) return { family, cls: null, vws: null, raw: null, missing: [], warnings: [t('“{fam}” ailesi için seçim tablosu yok', { fam: String(family ?? '') })] };
  const missing = [], nullW = [];
  let vws = 0;
  for (const p of w.params) {
    const ok = choices?.[p.key];
    const o = p.options.find((x) => x.key === ok);
    if (!o) { missing.push(p.key); continue; }
    if (o.vw == null) { nullW.push(p.key); continue; }
    vws += o.vw;
  }
  if (missing.length) warnings.push(t('Seçilmeyen parametreler: {keys}', { keys: missing.join(', ') }));
  if (nullW.length) warnings.push(t('Ağırlık (vw) girilmemiş: {keys}; sınıf “–”', { keys: nullW.join(', ') }));
  if (w.base == null) warnings.push(t('Eksik alan: {key}', { key: `secim.aileler.${family}.taban` }));
  if (!rules.wizard.verified) warnings.push(t('Seçim tablosu doğrulanmamış (src/rules/en13201-2.json “secim.dogrulandi”: false)'));
  if (missing.length || nullW.length || w.base == null) return { family, cls: null, vws: null, raw: null, missing, warnings };
  vws = Math.round(vws * 1e9) / 1e9;
  const raw = w.base - vws;
  let n = w.rounding === 'yukari' ? Math.ceil(raw - 1e-9) : w.rounding === 'en_yakin' ? Math.round(raw) : Math.floor(raw + 1e-9);
  const lo = Math.max(w.min, FAMILIES[family].min), hi = Math.min(w.max, FAMILIES[family].max);
  if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo > hi) {
    warnings.push(t('{a} {b} değerinden büyük olamaz', { a: `secim.aileler.${family}.en_kucuk`, b: `secim.aileler.${family}.en_buyuk` }));
    return { family, cls: null, vws, raw, missing, warnings };
  }
  if (n < lo || n > hi) { warnings.push(t('Hesaplanan sınıf numarası {n} aralık dışı; {lo}…{hi} aralığına kırpıldı', { n, lo, hi })); n = Math.min(hi, Math.max(lo, n)); }
  if (!parseClass(family + n)) {
    warnings.push(t('Geçersiz sınıf: {cls} ({key})', { cls: family + n, key: `secim.aileler.${family}` }));
    return { family, cls: null, vws, raw, missing, warnings };
  }
  return { family, cls: family + n, vws, raw, missing, warnings };
}

// ------------------------------------------------------------------ TEDAŞ profili

/**
 * TEDAŞ profil JSON'unu doğrular.
 * @returns {{ok: boolean, profile: object, errors: string[]}} hata varsa profile programla gelen şablondur
 */
export function validateTedasProfile(json) {
  const errors = [];
  if (!isObj(json)) return { ok: false, profile: normalizeTedasProfile(TEDAS_JSON), errors: [t('Profil verisi bir JSON nesnesi olmalı')] };
  checkHeader(json, TEDAS_SCHEMA, TEDAS_VERSION, errors);
  const c2 = json.cizelge2;
  if (c2 != null) {
    if (!isObj(c2) || !Array.isArray(c2.satirlar)) errors.push(t('Eksik alan: {key}', { key: 'cizelge2.satirlar' }));
    else {
      const seen = new Set();
      c2.satirlar.forEach((r, i) => {
        const at = `cizelge2.satirlar[${i}]`;
        if (!isObj(r) || typeof r.id !== 'string' || !r.id.trim()) { errors.push(t('Eksik alan: {key}', { key: `${at}.id` })); return; }
        if (seen.has(r.id)) errors.push(t('Yinelenen satır kimliği: {id}', { id: r.id }));
        seen.add(r.id);
        if (!('sinif' in r)) errors.push(t('Eksik alan: {key}', { key: `${at}.sinif` }));
        else if (r.sinif !== null && !isValidClass(r.sinif)) errors.push(t('Geçersiz sınıf: {cls} ({key})', { cls: String(r.sinif), key: at }));
      });
    }
  }
  const k = json.kavsak;
  if (k != null) {
    if (!isObj(k)) errors.push(t('Eksik alan: {key}', { key: 'kavsak' }));
    else {
      if (k.kademe_farki != null && !(Number.isInteger(k.kademe_farki) && k.kademe_farki >= 0)) errors.push(t('{key} ≥ 0 tamsayı olmalı', { key: 'kavsak.kademe_farki' }));
      if (k.yontem != null && k.yontem !== 'en_yuksek_giris') errors.push(t('Bilinmeyen kavşak yöntemi: {m}', { m: String(k.yontem) }));
      if (k.esdeger != null && !isObj(k.esdeger)) errors.push(t('Eksik alan: {key}', { key: 'kavsak.esdeger' }));
      else for (const [from, to] of Object.entries(k.esdeger || {})) {
        if (!isValidClass(from) || parseClass(from).family === 'C') errors.push(t('Geçersiz sınıf: {cls} ({key})', { cls: from, key: 'kavsak.esdeger' }));
        if (to !== null && !(isValidClass(to) && parseClass(to).family === 'C')) errors.push(t('Geçersiz sınıf: {cls} ({key})', { cls: String(to), key: `kavsak.esdeger.${from}` }));
      }
    }
  }
  for (const sec of ['ek1', 'enerji']) {
    const o = json[sec];
    if (o == null) continue;
    if (!isObj(o)) { errors.push(t('Eksik alan: {key}', { key: sec })); continue; }
    for (const [key, v] of Object.entries(o)) {
      if (key === 'kaynak_madde' || key === 'not' || v === null) continue;
      const okv = Array.isArray(v) ? v.every((x) => isNum(x) && x > 0) : isNum(v) && v >= 0;
      if (!okv) errors.push(t('{key} null ya da ≥ 0 sayı olmalı', { key: `${sec}.${key}` }));
    }
  }
  if (json.standart_baskisi != null && typeof json.standart_baskisi !== 'string') errors.push(t('Eksik alan: {key}', { key: 'standart_baskisi' }));
  const ok = errors.length === 0;
  return { ok, profile: normalizeTedasProfile(ok ? json : TEDAS_JSON), errors };
}

/** TEDAŞ profilini düz biçime çevirir */
export function normalizeTedasProfile(json = TEDAS_JSON) {
  const j = isObj(json) ? json : {};
  const rows = (Array.isArray(j.cizelge2?.satirlar) ? j.cizelge2.satirlar : [])
    .filter((r) => isObj(r) && typeof r.id === 'string')
    .map((r) => ({ id: r.id, name: String(r.ad ?? r.id), cls: isValidClass(r.sinif) ? String(r.sinif).trim().toUpperCase() : null, note: String(r.not ?? '') }));
  const k = isObj(j.kavsak) ? j.kavsak : {};
  const eq = {};
  for (const [from, to] of Object.entries(isObj(k.esdeger) ? k.esdeger : {})) if (isValidClass(from) && isValidClass(to)) eq[from.toUpperCase()] = String(to).toUpperCase();
  const nums = (o) => Object.fromEntries(Object.entries(isObj(o) ? o : {}).filter(([key]) => key !== 'kaynak_madde' && key !== 'not')
    .map(([key, v]) => [key, Array.isArray(v) ? v.filter(isNum) : numOrNull(v)]));
  return {
    label: String(j.etiket ?? ''),
    source: String(j.kaynak ?? ''),
    verified: j.dogrulandi === true,
    edition: typeof j.standart_baskisi === 'string' ? j.standart_baskisi : null,
    rows,
    junction: { verified: k.dogrulandi === true, method: 'en_yuksek_giris', step: Number.isInteger(k.kademe_farki) && k.kademe_farki > 0 ? k.kademe_farki : 0, equivalence: eq },
    ek1: nums(j.ek1),
    energy: nums(j.enerji),
  };
}

export const DEFAULT_TEDAS_PROFILE = normalizeTedasProfile(TEDAS_JSON);

function profileWarnings(profile, warnings) {
  if (!profile?.verified) warnings.push(t('TEDAŞ profili doğrulanmamış (src/rules/tedas-yol-2022.json “dogrulandi”: false)'));
}

/** TEDAŞ Çizelge 2 satırının sınıfı */
export function tedasRowClass(profile, rowId) {
  const warnings = [];
  const row = (profile?.rows || []).find((r) => r.id === rowId) || null;
  if (!row) warnings.push(t('Çizelge 2 satırı bulunamadı: {id}', { id: String(rowId ?? '') }));
  else if (!row.cls) warnings.push(t('Çizelge 2 satırının sınıfı girilmemiş: {id}', { id: row.id }));
  profileWarnings(profile, warnings);
  return { cls: row?.cls ?? null, row, warnings };
}

/**
 * Kavşak sınıfı (TEDAŞ md. 7(3) / Çizelge 2 kuralı; doğrulanmalı).
 * @param {string[]} incoming gelen yolların sınıfları (M ya da C)
 * @returns {{cls: string|null, from: string|null, warnings: string[]}}
 */
export function junctionClass(profile, incoming = []) {
  const warnings = [];
  const eq = profile?.junction?.equivalence || {};
  let best = null, from = null;
  for (const raw of incoming || []) {
    const p = parseClass(raw);
    if (!p) { warnings.push(t('Geçersiz sınıf: {cls} ({key})', { cls: String(raw), key: t('kavşak girişi') })); continue; }
    const name = p.family + p.n;
    let c = null;
    if (p.family === 'C') c = p.n;
    else if (eq[name]) c = parseClass(eq[name]).n;
    else { warnings.push(t('{cls} için eşdeğer C sınıfı tanımlı değil; giriş yok sayıldı', { cls: name })); continue; }
    if (best == null || c < best) { best = c; from = name; }
  }
  if (!profile?.junction?.verified) warnings.push(t('Kavşak kuralı doğrulanmamış (src/rules/tedas-yol-2022.json “kavsak.dogrulandi”: false)'));
  profileWarnings(profile, warnings);
  if (best == null) return { cls: null, from: null, warnings };
  const want = best - (profile?.junction?.step || 0);
  const n = Math.max(FAMILIES.C.min, want);
  if (n !== want) warnings.push(t('Hesaplanan sınıf numarası {n} aralık dışı; {lo}…{hi} aralığına kırpıldı', { n: want, lo: FAMILIES.C.min, hi: FAMILIES.C.max }));
  return { cls: 'C' + n, from, warnings };
}

// ------------------------------------------------------------------ birleşik sihirbaz

/**
 * Sınıf seçim sihirbazı (arayüz bunu çağırır).
 * input: {yontem:'tedas', satir} | {yontem:'cen', aile, secimler} | {yontem:'kavsak', girisler}
 * @returns {{method, cls: string|null, detail: object, warnings: string[]}}
 */
export function classWizard(rules, profile, input = {}) {
  const m = input?.yontem;
  if (m === 'tedas') { const r = tedasRowClass(profile, input.satir); return { method: m, cls: r.cls, detail: r, warnings: r.warnings }; }
  if (m === 'cen') { const r = selectClass(rules, input.aile, input.secimler); return { method: m, cls: r.cls, detail: r, warnings: r.warnings }; }
  if (m === 'kavsak') { const r = junctionClass(profile, input.girisler); return { method: m, cls: r.cls, detail: r, warnings: r.warnings }; }
  return { method: m ?? null, cls: null, detail: {}, warnings: [t('Bilinmeyen seçim yöntemi: {m}', { m: String(m ?? '') })] };
}
