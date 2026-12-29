// DC sistem katalog türleri (Dalga 3A dcsys): akü (BATTERY) ve doğrultucu / şarj cihazı (RECTIFIER) için katalog kaydının
// "dc" alt nesnesi. Saf mantık, DOM yok. Tek kayıt biçimi src/catalog.js'tedir; bu modül yalnız "dc" alanının şemasını,
// normalleştirmesini ve anlam denetimlerini tanımlar (src/pv/schema.js ile aynı düzen). Döngüsel içe aktarmayı önlemek
// için catalog.js'e bağımlı değildir: catalog.js sayı ayrıştırıcısını ve şema doğrulayıcısını parametre olarak verir.
// Belge: docs/features/dcsys.md
//
// Birimler alan adında: _V, _A, _Ah, _h, _mOhm, _mH, _pct. Akü gerilimleri: Vnom_V birimin (blok/hücre) anma gerilimi,
// Vend_V / Vfloat_V HÜCRE başına. discharge: [[t_dk, I_A]] — Vend_V'ye kadar sabit akım (birim başına);
// power: [[t_dk, W]] — Vend_V'ye kadar sabit güç, HÜCRE başına (KGK özerkliği).
import { CHEM_KEYS } from './battery.js';
import { t, numLocale, numIn } from '../i18n.js';
import { leadNum } from '../leadnum.js';

export const DC_KINDS = ['BATTERY', 'RECTIFIER'];
export const DC_KIND_LABEL = { BATTERY: t('Akü (hücre / blok)'), RECTIFIER: t('Doğrultucu / akü şarj cihazı') };

const pos = { type: 'number', exclusiveMinimum: 0 };
const nn0 = { type: 'number', minimum: 0 };
const pt2 = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 };

/** "dc" alt nesnesinin şeması (JSON Schema 2020-12 alt kümesi; catalog.js validateSchema uygular) */
export const DC_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://voltcad.local/schema/dc-1.schema.json',
  title: 'VoltCAD DC sistem katalog verisi v1 (katalog kaydının "dc" alanı)',
  $defs: {
    battery: {
      type: 'object',
      required: ['chem', 'Vnom_V', 'C_Ah'],
      properties: {
        chem: { enum: CHEM_KEYS },
        Vnom_V: pos, cells: { type: 'integer', minimum: 1, maximum: 60 },
        C_Ah: pos, Crt_h: pos, Vend_V: pos, Vfloat_V: pos,
        Ri_mOhm: pos, Isc_A: pos,
        discharge: { type: 'array', items: pt2 },
        power: { type: 'array', items: pt2 },
        life_y: pos,
      },
    },
    rectifier: {
      type: 'object',
      required: ['Udc_V', 'Idc_A'],
      properties: {
        Udc_V: pos, Idc_A: pos, Ilim_A: pos, Uac_V: pos,
        phases: { enum: [1, 3] }, pulses: { enum: [2, 6, 12] },
        eta: { type: 'number', exclusiveMinimum: 0, maximum: 1 },
        RD_mOhm: nn0, LD_mH: nn0, uk_pct: pos, Sr_kVA: pos,
      },
    },
  },
};

const BAT_NUM = ['Vnom_V', 'C_Ah', 'Crt_h', 'Vend_V', 'Vfloat_V', 'Ri_mOhm', 'Isc_A', 'life_y'];
const REC_NUM = ['Udc_V', 'Idc_A', 'Ilim_A', 'Uac_V', 'eta', 'RD_mOhm', 'LD_mH', 'uk_pct', 'Sr_kVA'];
const fallbackNum = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const n = leadNum(v, { start: true });
  return Number.isFinite(n) ? n : null;
};
const pts = (a, toNum) => (Array.isArray(a) ? a.map((p) => (Array.isArray(p) ? [toNum(p[0]), toNum(p[1])] : null)).filter((p) => p && p[0] != null && p[1] != null).sort((x, y) => x[0] - y[0]) : []);

/**
 * "dc" alt nesnesini kanonik biçime getirir (kopya döner).
 * @param {object} dc
 * @param {string} kind 'BATTERY' | 'RECTIFIER'
 * @param {(v) => number|null} toNum catalog.js toNum
 */
export function normalizeDc(dc, kind, toNum = fallbackNum) {
  if (!dc || typeof dc !== 'object' || Array.isArray(dc)) return null;
  const o = { ...dc };
  const setNum = (k) => { if (o[k] == null) return; const n = toNum(o[k]); if (n == null) delete o[k]; else o[k] = n; };
  if (kind === 'BATTERY') {
    for (const k of BAT_NUM) setNum(k);
    if (o.cells != null) { const n = toNum(o.cells); if (n == null || n < 1) delete o.cells; else o.cells = Math.round(n); }
    if (o.chem != null) {
      const s = String(o.chem).trim();
      const m = { vrla: 'PbA-VRLA', agm: 'PbA-VRLA', jel: 'PbA-VRLA', gel: 'PbA-VRLA', vented: 'PbA-V', acik: 'PbA-V', opzs: 'PbA-V', nicd: 'NiCd', 'ni-cd': 'NiCd' }[s.toLowerCase()];
      o.chem = CHEM_KEYS.includes(s) ? s : m || s;
    }
    for (const k of ['discharge', 'power']) if (o[k] != null) { const c = pts(o[k], toNum); if (c.length) o[k] = c; else delete o[k]; }
  } else if (kind === 'RECTIFIER') {
    for (const k of REC_NUM) setNum(k);
    for (const k of ['phases', 'pulses']) if (o[k] != null) { const n = Math.round(toNum(o[k]) ?? NaN); if (Number.isFinite(n)) o[k] = n; else delete o[k]; }
  }
  for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === '' || o[k] === null || (Array.isArray(o[k]) && !o[k].length)) delete o[k];
  return o;
}

/**
 * "dc" alanının şema + anlam denetimi.
 * @returns {{errors: {path, msg}[], warnings: {path, msg}[]}}
 */
export function checkDc(rec, validateSchema) {
  const errors = [], warnings = [];
  const e = (p, msg) => errors.push({ path: `/dc${p}`, msg });
  const w = (p, msg) => warnings.push({ path: `/dc${p}`, msg });
  const dc = rec?.dc;
  if (!DC_KINDS.includes(rec?.kind)) {
    if (dc != null && typeof dc === 'object') w('', t('DC verisi yalnız BATTERY / RECTIFIER türünde kullanılır (korunur)'));
    return { errors, warnings };
  }
  if (!dc || typeof dc !== 'object' || Array.isArray(dc)) { e('', t('{DC_KIND_LABEL} için DC verisi (dc) gerekli', { DC_KIND_LABEL: DC_KIND_LABEL[rec.kind] })); return { errors, warnings }; }
  const def = rec.kind === 'BATTERY' ? DC_SCHEMA.$defs.battery : DC_SCHEMA.$defs.rectifier;
  for (const x of validateSchema(dc, def, '/dc')) errors.push(x);
  if (rec.kind === 'BATTERY') {
    if (dc.Ri_mOhm == null && dc.Isc_A == null) w('/Ri_mOhm', t('iç direnç (Ri) ya da kısa devre akımı (Isc) yok: DC kısa devre hesabı yapılamaz'));
    if (dc.Ri_mOhm > 0 && dc.Isc_A > 0 && dc.Vnom_V > 0) {
      const ri = (dc.Vnom_V / dc.Isc_A) * 1000;
      if (Math.abs(ri - dc.Ri_mOhm) > 0.25 * Math.max(ri, dc.Ri_mOhm)) w('/Isc_A', t('Ri ({Ri_mOhm} mΩ) ile Unom/Isc ({ri} mΩ) uyumsuz', { Ri_mOhm: numIn(t, dc.Ri_mOhm), ri: numIn(t, ri, 2) }));
    }
    if (dc.Crt_h == null) w('/Crt_h', t('anma boşalma süresi (C10 / C5 gibi) yok'));
    if (dc.discharge?.length && dc.discharge.length < 2) w('/discharge', t('boşalma tablosu en az iki nokta içermeli'));
    for (const k of ['discharge', 'power']) for (const [i, p] of (dc[k] || []).entries()) if (!(p[0] > 0) || !(p[1] > 0)) { e(`/${k}/${i}`, t('nokta [süre dk > 0, değer > 0] olmalı')); break; }
    if (dc.Vend_V != null && dc.Vnom_V != null && dc.cells > 0 && dc.Vend_V * dc.cells > dc.Vnom_V) w('/Vend_V', t('Vend hücre başınadır; blok anma geriliminden büyük görünüyor'));
  } else {
    if (dc.Ilim_A != null && dc.Idc_A != null && dc.Ilim_A < dc.Idc_A) w('/Ilim_A', t('akım sınırı anma akımından küçük'));
    if (dc.Uac_V == null) w('/Uac_V', t('AC giriş gerilimi yok: kısa devre katkısı için gerekli'));
  }
  return { errors, warnings };
}

const nf = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d }));

/** Katalog listesi / önizleme için kısa özet */
export function dcSummary(rec) {
  const d = rec?.dc || {};
  if (rec?.kind === 'BATTERY') {
    return [d.chem || '', d.Vnom_V ? `${nf(d.Vnom_V, 1)} V` : '', d.C_Ah ? `${nf(d.C_Ah, 0)} Ah${d.Crt_h ? ` (C${nf(d.Crt_h, 0)})` : ''}` : '',
      d.Ri_mOhm ? `Ri ${nf(d.Ri_mOhm, 2)} mΩ` : '', d.Isc_A ? `Isc ${nf(d.Isc_A, 0)} A` : '', d.discharge?.length ? t('boşalma tablosu') : ''].filter(Boolean).join(', ');
  }
  if (rec?.kind === 'RECTIFIER') {
    return [d.Udc_V ? `${nf(d.Udc_V, 0)} V DC` : '', d.Idc_A ? `${nf(d.Idc_A, 0)} A` : '', d.Ilim_A ? t('sınır {Ilim_A} A', { Ilim_A: nf(d.Ilim_A, 0) }) : '',
      d.Uac_V ? `${nf(d.Uac_V, 0)} V AC${d.phases ? ` ${d.phases}f` : ''}` : '', d.pulses ? `${d.pulses} darbeli` : ''].filter(Boolean).join(', ');
  }
  return '';
}

/** Sıralama anahtarı (akü: kapasite, doğrultucu: akım) */
export const dcSortKey = (rec) => (rec?.kind === 'BATTERY' ? rec.dc?.C_Ah ?? 0 : rec?.dc?.Idc_A ?? 0);
