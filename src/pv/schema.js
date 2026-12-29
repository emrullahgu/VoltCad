// FV katalog türleri (Dalga 2e-6): FV modülü (PV_MODULE) ve FV eviricisi (PV_INVERTER) için katalog kaydının "pv" alt nesnesi.
// Saf mantık, DOM yok. Tek kayıt biçimi src/catalog.js'tedir; bu modül yalnız "pv" alanının şemasını, normalleştirmesini ve
// anlam denetimlerini tanımlar. data/pv/schema.json bu dosyadaki PV_SCHEMA'nın kopyasıdır (testte eşitliği denetlenir).
// Döngüsel içe aktarmayı önlemek için catalog.js'e bağımlı değildir: catalog.js kendi sayı ayrıştırıcısını ve şema
// doğrulayıcısını parametre olarak verir.
// Belge: docs/features/pvstrings.md
//
// Birimler alan adında: _W, _V, _A, _pct (%/K ya da %), _C (°C). Sıcaklık katsayıları her zaman %/K olarak saklanır
// (PAN dosyasındaki mA/K ve mV/K değerleri içe aktarmada %/K'ya çevrilir: src/pv/import-panond.js).
import { t, numLocale } from '../i18n.js';

export const PV_KINDS = ['PV_MODULE', 'PV_INVERTER'];
export const PV_KIND_LABEL = { PV_MODULE: t('FV modülü'), PV_INVERTER: t('FV eviricisi (inverter)') };
export const TECHNOLOGIES = ['mono-Si', 'poli-Si', 'CdTe', 'CIS', 'a-Si', 'HIT', 'diğer'];

const pos = { type: 'number', exclusiveMinimum: 0 };
const nn0 = { type: 'number', minimum: 0 };
const num = { type: 'number' };
const sn = { type: ['string', 'null'] };
const posOrList = { type: ['number', 'array'], items: { type: 'number', exclusiveMinimum: 0 } };
const intOrList = { type: ['integer', 'array'], items: { type: 'integer', minimum: 1 } };
const pt2 = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 };

/** "pv" alt nesnesinin şeması (JSON Schema 2020-12 alt kümesi; catalog.js validateSchema uygular) */
export const PV_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://voltcad.local/schema/pv-1.schema.json',
  title: 'VoltCAD FV katalog verisi v1 (katalog kaydının "pv" alanı)',
  $defs: {
    module: {
      type: 'object',
      required: ['Pmax_W', 'Voc_V', 'Isc_A', 'Vmp_V', 'Imp_A'],
      properties: {
        Pmax_W: pos, Voc_V: pos, Isc_A: pos, Vmp_V: pos, Imp_A: pos,
        tolPlus_pct: nn0, tolMinus_pct: nn0,
        alphaIsc_pct: { type: 'number', minimum: -1, maximum: 1 },
        betaVoc_pct: { type: 'number', minimum: -2, maximum: 1 },
        betaVmp_pct: { type: 'number', minimum: -2, maximum: 1 },
        gammaPmp_pct: { type: 'number', minimum: -2, maximum: 1 },
        NOCT_C: { type: 'number', minimum: 20, maximum: 80 },
        NMOT_C: { type: 'number', minimum: 20, maximum: 80 },
        technology: sn,
        cellsSeries: { type: 'integer', minimum: 1 },
        cellsParallel: { type: 'integer', minimum: 1 },
        bypassDiodes: { type: 'integer', minimum: 0 },
        VsysMax_V: pos, VsysMaxUL_V: pos,
        ImaxOCPR_A: pos,
        bifaciality: { type: 'number', minimum: 0, maximum: 1 },
        kI: { type: 'number', minimum: 1 },
      },
    },
    inverter: {
      type: 'object',
      required: ['Vdc_max_V', 'Vmppt_min_V', 'Vmppt_max_V', 'nMppt', 'Pac_nom_W'],
      properties: {
        Vdc_max_V: pos, Vmppt_min_V: pos, Vmppt_max_V: pos, Vstart_V: pos, Vdc_nom_V: pos,
        nMppt: { type: 'integer', minimum: 1, maximum: 64 },
        inputsPerMppt: intOrList,
        Imax_mppt_A: posOrList,
        Isc_max_mppt_A: posOrList,
        Pdc_max_W: pos,
        Pac_nom_W: pos, Pac_max_W: pos, Vac_V: pos,
        phases: { enum: [1, 3] },
        Iac_max_A: pos, f_Hz: pos,
        eta_max_pct: { type: 'number', exclusiveMinimum: 0, maximum: 100 },
        eta_euro_pct: { type: 'number', exclusiveMinimum: 0, maximum: 100 },
        eta_cec_pct: { type: 'number', exclusiveMinimum: 0, maximum: 100 },
        effCurve: { type: 'array', items: pt2 },
        effCurves: { type: 'array', items: { type: 'object', required: ['V', 'points'], properties: { V: pos, points: { type: 'array', items: pt2 } } } },
        transformer: { type: 'boolean' },
      },
    },
  },
};

const MOD_NUM = ['Pmax_W', 'Voc_V', 'Isc_A', 'Vmp_V', 'Imp_A', 'tolPlus_pct', 'tolMinus_pct', 'alphaIsc_pct', 'betaVoc_pct', 'betaVmp_pct', 'gammaPmp_pct',
  'NOCT_C', 'NMOT_C', 'VsysMax_V', 'VsysMaxUL_V', 'ImaxOCPR_A', 'bifaciality', 'kI'];
const MOD_INT = ['cellsSeries', 'cellsParallel', 'bypassDiodes'];
const INV_NUM = ['Vdc_max_V', 'Vmppt_min_V', 'Vmppt_max_V', 'Vstart_V', 'Vdc_nom_V', 'Pdc_max_W', 'Pac_nom_W', 'Pac_max_W', 'Vac_V', 'Iac_max_A', 'f_Hz',
  'eta_max_pct', 'eta_euro_pct', 'eta_cec_pct'];
const INV_LIST = ['Imax_mppt_A', 'Isc_max_mppt_A'];

const fallbackNum = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const m = /^\s*([-+]?\d+(?:[.,]\d+)?(?:e[-+]?\d+)?)/i.exec(v);
  return m ? +m[1].replace(',', '.') : null;
};
/** Sayı ya da sayı listesi (sıra korunur: MPPT başına değerler) → sayı | sayı[] | null */
function numOrList(v, toNum) {
  if (Array.isArray(v)) { const a = v.map((x) => toNum(x)).filter((x) => x != null); return a.length ? (a.length === 1 ? a[0] : a) : null; }
  if (typeof v === 'string' && /[;/|]|\d\s*,\s*\d.*,/.test(v)) return numOrList(v.split(/\s*[;/|,]\s*/).filter(Boolean), toNum);
  return toNum(v);
}
const curvePts = (a, toNum) => (Array.isArray(a) ? a.map((p) => (Array.isArray(p) ? [toNum(p[0]), toNum(p[1])] : null)).filter((p) => p && p[0] != null && p[1] != null) : []);

/**
 * "pv" alt nesnesini kanonik biçime getirir (kopya döner). Sayı dizgileri sayıya, tamsayı alanları yuvarlanır,
 * MPPT başına listeler sırası korunarak sayıya çevrilir; boş alanlar silinir.
 * @param {object} pv
 * @param {string} kind 'PV_MODULE' | 'PV_INVERTER'
 * @param {(v) => number|null} toNum catalog.js toNum (birim eki kabul eder)
 */
export function normalizePv(pv, kind, toNum = fallbackNum) {
  if (!pv || typeof pv !== 'object' || Array.isArray(pv)) return null;
  const o = { ...pv };
  const setNum = (k) => { if (o[k] == null) return; const n = toNum(o[k]); if (n == null) delete o[k]; else o[k] = n; };
  if (kind === 'PV_MODULE') {
    for (const k of MOD_NUM) setNum(k);
    for (const k of MOD_INT) { if (o[k] == null) continue; const n = toNum(o[k]); if (n == null || n < 0) delete o[k]; else o[k] = Math.round(n); }
    if (o.technology != null) o.technology = String(o.technology).trim() || null;
  } else if (kind === 'PV_INVERTER') {
    for (const k of INV_NUM) setNum(k);
    if (o.nMppt != null) { const n = toNum(o.nMppt); if (n == null || n < 1) delete o.nMppt; else o.nMppt = Math.round(n); }
    for (const k of INV_LIST) { if (o[k] == null) continue; const v = numOrList(o[k], toNum); if (v == null) delete o[k]; else o[k] = v; }
    if (o.inputsPerMppt != null) {
      const v = numOrList(o.inputsPerMppt, toNum);
      if (v == null) delete o.inputsPerMppt; else o.inputsPerMppt = Array.isArray(v) ? v.map((x) => Math.max(1, Math.round(x))) : Math.max(1, Math.round(v));
    }
    if (o.phases != null) { const n = Math.round(toNum(o.phases) ?? NaN); if (n === 1 || n === 3) o.phases = n; else delete o.phases; }
    if (o.effCurve != null) { const c = curvePts(o.effCurve, toNum); if (c.length) o.effCurve = c.sort((a, b) => a[0] - b[0]); else delete o.effCurve; }
    if (o.effCurves != null) {
      const cs = Array.isArray(o.effCurves) ? o.effCurves.map((c) => ({ V: toNum(c?.V), points: curvePts(c?.points, toNum).sort((a, b) => a[0] - b[0]) })).filter((c) => c.V > 0 && c.points.length) : [];
      if (cs.length) o.effCurves = cs; else delete o.effCurves;
    }
    if (o.transformer != null) o.transformer = !!o.transformer && o.transformer !== 'false' && o.transformer !== '0';
  }
  for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === '' || o[k] === null || (Array.isArray(o[k]) && !o[k].length)) delete o[k];
  return o;
}

/** MPPT i'nin değeri (sayı: tüm MPPT'ler için aynı; dizi: i. öğe, yoksa son öğe) */
export function perMppt(v, i = 0) {
  if (Array.isArray(v)) return v.length ? v[Math.min(i, v.length - 1)] : null;
  return Number.isFinite(v) ? v : null;
}

const near = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b));

/**
 * "pv" alanının şema + anlam denetimi.
 * @param {object} rec katalog kaydı (kind, pv)
 * @param {(v, s, path, out) => {path, msg}[]} validateSchema catalog.js doğrulayıcısı
 * @returns {{errors: {path, msg}[], warnings: {path, msg}[]}}
 */
export function checkPv(rec, validateSchema) {
  const errors = [], warnings = [];
  const e = (p, msg) => errors.push({ path: `/pv${p}`, msg });
  const w = (p, msg) => warnings.push({ path: `/pv${p}`, msg });
  const pv = rec?.pv;
  if (!PV_KINDS.includes(rec?.kind)) {
    if (pv != null && typeof pv === 'object') w('', t('FV verisi yalnız PV_MODULE / PV_INVERTER türünde kullanılır (korunur)'));
    return { errors, warnings };
  }
  if (!pv || typeof pv !== 'object' || Array.isArray(pv)) { e('', t('{PV_KIND_LABEL} için FV verisi (pv) gerekli', { PV_KIND_LABEL: PV_KIND_LABEL[rec.kind] })); return { errors, warnings }; }
  const def = rec.kind === 'PV_MODULE' ? PV_SCHEMA.$defs.module : PV_SCHEMA.$defs.inverter;
  for (const x of validateSchema(pv, def, '/pv')) errors.push(x);
  if (rec.kind === 'PV_MODULE') {
    const m = pv;
    if (m.Vmp_V > 0 && m.Voc_V > 0 && m.Vmp_V >= m.Voc_V) e('/Vmp_V', t('Vmp, Voc değerinden küçük olmalı'));
    if (m.Imp_A > 0 && m.Isc_A > 0 && m.Imp_A > m.Isc_A) e('/Imp_A', t('Imp, Isc değerinden büyük olamaz'));
    if (m.Pmax_W > 0 && m.Vmp_V > 0 && m.Imp_A > 0 && !near(m.Pmax_W, m.Vmp_V * m.Imp_A, 0.03)) w('/Pmax_W', t('Pmax ({Pmax_W} W) ≠ Vmp·Imp ({v} W) — veri sayfasını denetleyin', { Pmax_W: m.Pmax_W, v: nf(m.Vmp_V * m.Imp_A) }));
    if (m.betaVoc_pct == null) w('/betaVoc_pct', t('Voc sıcaklık katsayısı yok: string hesabında −0,30 %/K kabul edilir'));
    else if (m.betaVoc_pct >= 0) w('/betaVoc_pct', t('Voc sıcaklık katsayısı negatif olmalı (%/K)'));
    if (m.alphaIsc_pct != null && m.alphaIsc_pct < 0) w('/alphaIsc_pct', t('Isc sıcaklık katsayısı genellikle pozitiftir (%/K)'));
    if (m.gammaPmp_pct != null && m.gammaPmp_pct >= 0) w('/gammaPmp_pct', t('Pmax sıcaklık katsayısı negatif olmalı (%/K)'));
    if (m.VsysMax_V == null) w('/VsysMax_V', t('modülün en yüksek sistem gerilimi yok: gerilim denetimi yalnız evirici sınırıyla yapılır'));
    if (m.ImaxOCPR_A == null) w('/ImaxOCPR_A', t('en büyük seri sigorta değeri (I_MOD_MAX_OCPR) yok: ters akım denetimi yapılamaz'));
    if (m.ImaxOCPR_A > 0 && m.Isc_A > 0 && m.ImaxOCPR_A < m.Isc_A) w('/ImaxOCPR_A', t('seri sigorta değeri Isc değerinden küçük görünüyor'));
    if (m.NOCT_C == null && m.NMOT_C == null) w('/NOCT_C', t('NOCT / NMOT yok: en yüksek hücre sıcaklığı ortam + 30 K kabul edilir'));
  } else {
    const v = pv;
    if (v.Vmppt_min_V > 0 && v.Vmppt_max_V > 0 && v.Vmppt_min_V >= v.Vmppt_max_V) e('/Vmppt_min_V', t('MPPT alt sınırı üst sınırdan küçük olmalı'));
    if (v.Vmppt_max_V > 0 && v.Vdc_max_V > 0 && v.Vmppt_max_V > v.Vdc_max_V) e('/Vmppt_max_V', t('MPPT üst sınırı en yüksek DC gerilimi aşamaz'));
    if (v.Vstart_V > 0 && v.Vdc_max_V > 0 && v.Vstart_V > v.Vdc_max_V) e('/Vstart_V', t('başlama gerilimi en yüksek DC gerilimi aşamaz'));
    const n = v.nMppt;
    for (const k of ['Imax_mppt_A', 'Isc_max_mppt_A', 'inputsPerMppt']) {
      if (Array.isArray(v[k]) && n > 0 && v[k].length !== n) w(`/${k}`, t('{length} değer var, MPPT sayısı {n} (eksik MPPT\'lere son değer uygulanır)', { length: v[k].length, n }));
    }
    if (v.Imax_mppt_A == null) w('/Imax_mppt_A', t('MPPT başına en büyük giriş akımı yok: akım denetimi yapılamaz'));
    if (v.Isc_max_mppt_A == null) w('/Isc_max_mppt_A', t('MPPT başına en büyük kısa devre akımı yok: Isc denetimi giriş akımıyla yapılır (yaklaşık)'));
    for (let i = 0; i < (n || 0); i++) {
      const im = perMppt(v.Imax_mppt_A, i), isc = perMppt(v.Isc_max_mppt_A, i);
      if (im > 0 && isc > 0 && isc < im) { w('/Isc_max_mppt_A', t('MPPT {v}: kısa devre akımı sınırı işletme akımından küçük', { v: i + 1 })); break; }
    }
    if (v.Pac_max_W > 0 && v.Pac_nom_W > 0 && v.Pac_max_W < v.Pac_nom_W) e('/Pac_max_W', t('en büyük AC güç anma gücünden küçük olamaz'));
    if (v.eta_euro_pct > 0 && v.eta_max_pct > 0 && v.eta_euro_pct > v.eta_max_pct + 1e-9) w('/eta_euro_pct', t('Avrupa verimi en yüksek verimden büyük görünüyor'));
    for (const [i, p] of (v.effCurve || []).entries()) if (!(p[0] >= 0) || !(p[1] >= 0 && p[1] <= 100)) { e(`/effCurve/${i}`, t('nokta [Pdc W, η %] olmalı (0 ≤ η ≤ 100)')); break; }
  }
  return { errors, warnings };
}

const nf = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d }));

/** Katalog listesi / önizleme için kısa özet */
export function pvSummary(rec) {
  const p = rec?.pv || {};
  if (rec?.kind === 'PV_MODULE') {
    return [p.Pmax_W ? `${nf(p.Pmax_W, 0)} Wp` : '', p.Voc_V ? `Voc ${nf(p.Voc_V, 2)} V` : '', p.Isc_A ? `Isc ${nf(p.Isc_A, 2)} A` : '',
      p.Vmp_V ? `Vmp ${nf(p.Vmp_V, 2)} V` : '', p.betaVoc_pct != null ? `βVoc ${nf(p.betaVoc_pct, 3)} %/K` : '', p.VsysMax_V ? t('{v} V sistem', { v: nf(p.VsysMax_V, 0) }) : ''].filter(Boolean).join(', ');
  }
  if (rec?.kind === 'PV_INVERTER') {
    return [p.Pac_nom_W ? `${nf(p.Pac_nom_W / 1000, 1)} kW AC` : '', p.nMppt ? `${p.nMppt} MPPT` : '',
      p.Vmppt_min_V && p.Vmppt_max_V ? `MPPT ${nf(p.Vmppt_min_V, 0)}–${nf(p.Vmppt_max_V, 0)} V` : '', p.Vdc_max_V ? t('en çok {Vdc_max_V} V DC', { Vdc_max_V: nf(p.Vdc_max_V, 0) }) : '',
      p.Imax_mppt_A != null ? `${[].concat(p.Imax_mppt_A).map((x) => nf(x, 1)).join('/')} A/MPPT` : '', p.eta_euro_pct ? `ηEU %${nf(p.eta_euro_pct, 1)}` : ''].filter(Boolean).join(', ');
  }
  return '';
}

/** Kayıt sıralama anahtarı (modül: Pmax, evirici: Pac) */
export const pvSortKey = (rec) => (rec?.kind === 'PV_MODULE' ? rec.pv?.Pmax_W ?? 0 : rec?.pv?.Pac_nom_W ?? 0);
