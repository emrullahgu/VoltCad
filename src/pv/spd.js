// FV aşırı gerilim koruması (Dalga 2e-7): DC SPD seçimi (dizi / evirici girişi) ve evirici AC çıkışı SPD denetimi.
// Saf mantık, DOM yok. Ayırma mesafesi YENİ formülle yazılmaz: src/lightning.js separationDistance (IEC 62305-3 6.3) çağrılır;
// AC tarafı src/net/protection.js SPD kayıt biçimi (spdOf), etkin koruma seviyesi (spdUpEff), Uw tablosu (UW_KV) ve Uc kuralıyla aynıdır.
// Belge: docs/features/pvelec.md
//
// Ölçütler (yeniden türetilmiş; madde numaraları lisanslı metinden doğrulanmalı):
//   Tip           : dış yıldırımlık (YKS / LPS) var VE FV dizi ile YKS arasında ayırma mesafesi s sağlanmıyor → Tip 1 (ya da 1+2);
//                   aksi halde Tip 2 (IEC 61643-32, IEC 62305-3/-4)
//   Ucpv          ≥ Voc,maks (en düşük hücre sıcaklığında string gerilimi)       (IEC 61643-31 ürün değeri, IEC 61643-32 seçimi)
//   Iscpv         ≥ SPD noktasındaki FV üreteç ISC MAX toplamı
//   Up,etkin      = Up + bağlantı düşümü (≈ 1 kV/m, src/net/protection.js) ≤ 0,8 · Uw (korunan evirici / modül; ≈ %20 pay)
//   10 m kuralı   : SPD ile korunan donanım (modüller) arası kablo > 10 m → modül / birleştirici kutu tarafında ek SPD
//   AC (evirici çıkışı): Uc ≥ 1,1·U0 (TN/TT) ya da √3·U0 (IT); YKS varsa ana girişte Tip 1 (1+2); Up,etkin ≤ Uw;
//                   evirici – ana pano SPD'si arası > 10 m → evirici AC uçlarında ek Tip 2
import { separationDistance, lpsClass } from '../lightning.js';
import { spdOf, spdUpEff, UW_KV, SPD_LEAD_MAX, SPD_LEAD_KV_PER_M, PROT_CLAUSE } from '../net/protection.js';

import { t } from '../i18n.js';
export const SPD_REFS = {
  dc: t('IEC 61643-32:2017 FV kurulumlarında SPD seçimi ve uygulaması; IEC 61643-31 (Ucpv, Iscpv) — madde no. doğrulanmalı'),
  type: t('IEC 61643-32 ve IEC 62305-3/-4: dış YKS var ve ayırma mesafesi sağlanmıyorsa Tip 1, aksi halde Tip 2 (doğrulanmalı)'),
  up: t('IEC 61643-32 — Up ≤ 0,8·Uw (≈ %20 pay; doğrulanmalı); bağlantı iletkeni düşümü IEC 60364-5-53 534.4 (doğrulanmalı)'),
  near: t('IEC 61643-32 / IEC 60364-7-712 712.534 — korunan donanıma uzaklık > 10 m ise ek SPD (doğrulanmalı)'),
  sep: t('IEC 62305-3:2010 6.3 ayırma mesafesi s = ki·(kc/km)·l (src/lightning.js)'),
  ac: PROT_CLAUSE.spd,
  acNeed: PROT_CLAUSE.spdNeed,
  lead: PROT_CLAUSE.spdLead,
};
export const UP_MARGIN = 0.8;
export const NEAR_LIMIT_M = 10;
/** Uw bundan büyükse V olarak girilmiştir (6000 V → 6 kV); denetimde kullanılmaz. Program ölçütü, standart değeri değildir */
export const UW_SANE_KV = 100;
export const DC_SPD_TYPES = ['1', '1+2', '2'];
export { UW_KV, SPD_LEAD_MAX, SPD_LEAD_KV_PER_M };

const EPS = 1e-9;
const numv = (v) => { if (v === '' || v == null) return null; const n = typeof v === 'number' ? v : +String(v).replace(',', '.'); return Number.isFinite(n) ? n : null; };
const tri = (v) => (v === true || v === 'yes' || v === 'evet' ? true : v === false || v === 'no' || v === 'hayir' ? false : null);

/**
 * YKS (LPS) durumu ve ayırma mesafesi.
 * @param {{lps?: boolean|'yes'|'no'|null, sepKept?: boolean|'yes'|'no'|null, sep?: {cls, kc, km, l, dist},
 *          risk?: {required: boolean, cls: string|null}|null}} o
 *   sepKept açıkça verilmişse o kullanılır; yoksa sep verisiyle separationDistance hesaplanır (dist ≥ s → sağlanıyor).
 *   risk (IEC 62305-2 YILDIRIMRISK sonucu, src/lightning/risk.js riskOutcome): YKS durumu bilinmiyorken risk YKS gerektiriyorsa
 *   YKS var kabul edilir; ayırma verisinde sınıf yoksa risk sınıfı kullanılır. Kullanıcının açık YKS seçimi her zaman önce gelir.
 * @returns {{lps: boolean|null, sepOk: boolean|null, s: number|null, dist: number|null, source: string, cls?: string|null}}
 */
export function lpsSituation(o = {}) {
  let lps = tri(o.lps);
  const risk = o.risk && typeof o.risk === 'object' ? o.risk : null;
  const fromRisk = lps == null && risk?.required === true;
  if (fromRisk) lps = true;
  const rs = fromRisk ? t(' — YKS IEC 62305-2 risk analizinden (sınıf {cls})', { cls: risk.cls || '—' }) : '';
  const manual = tri(o.sepKept);
  if (lps !== true) return { lps, sepOk: null, s: null, dist: null, source: lps === false ? t('YKS yok') : t('YKS durumu bilinmiyor') };
  if (manual != null) return { lps, sepOk: manual, s: null, dist: null, source: t('elle') + rs, cls: risk?.cls ?? null };
  const sp = o.sep ? { ...o.sep } : (risk?.cls ? { cls: risk.cls } : null);
  if (sp && !lpsClass(sp.cls) && lpsClass(risk?.cls)) sp.cls = risk.cls;
  if (sp && lpsClass(sp.cls) && numv(sp.l) != null && numv(sp.kc) != null && numv(sp.km) != null) {
    const r = separationDistance({ cls: sp.cls, kc: sp.kc, km: sp.km, l: sp.l, dist: sp.dist });
    if (r.ok) return { lps, sepOk: r.pass, s: r.s, dist: r.dist, source: 'IEC 62305-3 6.3 (YILDIRIM verisi)' + rs, cls: sp.cls };
  }
  return { lps, sepOk: null, s: null, dist: null, source: t('ayırma mesafesi bilinmiyor{rs}', { rs }), cls: sp?.cls ?? risk?.cls ?? null };
}

/** Gerekli DC SPD tipi: {type: '1'|'2', reason} */
export function requiredDcSpdType(sit = {}) {
  if (sit.lps === true && sit.sepOk === true) return { type: '2', reason: t('YKS var; ayırma mesafesi sağlanıyor (dizi YKS ile doğrudan bağlı değil)') };
  if (sit.lps === true && sit.sepOk === false) return { type: '1', reason: t('YKS var; ayırma mesafesi sağlanmıyor (kısmi yıldırım akımı FV devrelerine girer)') };
  if (sit.lps === true) return { type: '1', reason: t('YKS var; ayırma mesafesi bilinmiyor — güvenli tarafta Tip 1') };
  if (sit.lps === false) return { type: '2', reason: t('Dış YKS yok') };
  return { type: '2', reason: t('YKS durumu bilinmiyor — Tip 2 kabul edildi (YKS varsa denetleyin)') };
}

/** Up,etkin ≤ sınır; bağlantı boyu girilmemişse iletken düşümü bilinmez: yalnız aşım kesindir, uygunluk denetlenemez (null) */
const upOk = (e, limit, lead) => (e > limit + EPS ? false : lead == null || lead < 0 ? null : true);

/** SPD kaydını normalize eder (DC): {type, Ucpv, Iscpv, Up, lead, In, Iimp} | null */
export function dcSpdOf(s) {
  if (!s || typeof s !== 'object' || !s.type) return null;
  return {
    type: DC_SPD_TYPES.includes(String(s.type)) ? String(s.type) : '2',
    Ucpv: numv(s.Ucpv), Iscpv: numv(s.Iscpv), Up: numv(s.Up), lead: numv(s.lead), In: numv(s.In), Iimp: numv(s.Iimp),
  };
}

/**
 * DC SPD denetimi (evirici girişi + gerekirse modül / birleştirici tarafı).
 * @param {{vocMax, iscMax, iscMaxNear?, spd, spdNear?, UwInv?, UwMod?, Lcable?, sit}} o
 *   iscMax: evirici girişindeki ISC MAX toplamı [A]; iscMaxNear: modül / kutu tarafı SPD noktasındaki toplam (boş → iscMax);
 *   UwInv / UwMod [kV]; Lcable: evirici SPD'si ile modüller arası kablo [m]
 * @returns {{req: {type, reason}, spd, near, upEff, upEffNear, needNear: boolean|null, checks: object[]}}
 */
export function dcSpdCheck(o = {}) {
  const req = requiredDcSpdType(o.sit || {});
  const spd = dcSpdOf(o.spd), near = dcSpdOf(o.spdNear);
  const vocMax = numv(o.vocMax) ?? 0, iscInv = numv(o.iscMax) ?? 0, iscNear = numv(o.iscMaxNear) ?? iscInv;
  const uw = (v) => (numv(v) > 0 && numv(v) <= UW_SANE_KV ? numv(v) : null);
  const UwInv = uw(o.UwInv), UwMod = uw(o.UwMod), L = numv(o.Lcable);
  const checks = [];
  const add = (code, ok, severity, value, limit, unit, extra = {}) => checks.push({ code, ok, severity, value, limit, unit, clause: extra.clause || SPD_REFS.dc, where: extra.where || 'inv' });
  const upEff = (s) => (s?.Up > 0 ? s.Up + (s.lead > 0 ? s.lead * SPD_LEAD_KV_PER_M : 0) : null);
  const one = (s, where, Uw, isc) => {
    if (!s) return;
    const t1 = s.type === '1' || s.type === '1+2';
    if (req.type === '1') add('PVE.SPD.TYPE', t1, 'error', s.type, '1', '', { clause: SPD_REFS.type, where });
    else if (o.sit?.lps == null && !t1) add('PVE.SPD.TYPE', null, 'unchecked', s.type, null, '', { clause: SPD_REFS.type, where }); // YKS bilinmiyor: Tip 2'nin yettiği söylenemez
    if (s.Ucpv == null) add('PVE.SPD.UCPV', null, 'unchecked', null, vocMax, 'V', { where });
    else add('PVE.SPD.UCPV', s.Ucpv >= vocMax - EPS, 'error', s.Ucpv, vocMax, 'V', { where });
    if (s.Iscpv == null) add('PVE.SPD.ISCPV', null, 'unchecked', null, isc, 'A', { where });
    else add('PVE.SPD.ISCPV', s.Iscpv >= isc - EPS, 'error', s.Iscpv, isc, 'A', { where });
    const e = upEff(s);
    if (e == null || Uw == null) add('PVE.SPD.UP', null, 'unchecked', e, Uw == null ? null : UP_MARGIN * Uw, 'kV', { clause: SPD_REFS.up, where });
    else add('PVE.SPD.UP', upOk(e, UP_MARGIN * Uw, s.lead), 'error', e, UP_MARGIN * Uw, 'kV', { clause: SPD_REFS.up, where });
    if (s.lead != null && s.lead > SPD_LEAD_MAX + EPS) add('PVE.SPD.LEAD', false, 'warning', s.lead, SPD_LEAD_MAX, 'm', { clause: SPD_REFS.lead, where });
  };
  if (!spd) add('PVE.SPD.MISSING', false, 'warning', null, null, '', { where: 'inv' });
  one(spd, 'inv', UwInv, iscInv);
  const needNear = L == null ? null : L > NEAR_LIMIT_M + EPS;
  if (needNear === true && !near) add('PVE.SPD.NEAR', false, 'warning', L, NEAR_LIMIT_M, 'm', { clause: SPD_REFS.near, where: 'near' });
  if (needNear == null && !near) add('PVE.SPD.NEAR', null, 'unchecked', null, NEAR_LIMIT_M, 'm', { clause: SPD_REFS.near, where: 'near' });
  one(near, 'near', UwMod, iscNear);
  return { req, spd, near, upEff: upEff(spd), upEffNear: upEff(near), needNear, checks };
}

/**
 * Evirici AC çıkışı / ana pano SPD denetimi (src/net/protection.js kuralları ile aynı ölçütler).
 * @param {{spd, spdInv?, U0?, sys?, lps?: boolean|null, Uw?: number, uwCat?: string, L?: number}} o
 *   spd: ana dağıtım (bağlantı) panosu SPD'si {type, Up, Uc, lead, Uw, cat}; spdInv: evirici AC uçlarındaki ek SPD;
 *   L: evirici – ana pano SPD'si kablo uzunluğu [m]
 */
export function acSpdCheck(o = {}) {
  const spd = spdOf({ spd: o.spd }), inv = spdOf({ spd: o.spdInv });
  const U0 = numv(o.U0) ?? 230, sys = o.sys || 'TN-S';
  const lps = tri(o.lps);
  const UwDef = numv(o.Uw) ?? UW_KV[o.uwCat] ?? UW_KV.II;
  const UcMin = sys === 'IT' ? Math.sqrt(3) * U0 : 1.1 * U0;
  const L = numv(o.L);
  const checks = [];
  const add = (code, ok, severity, value, limit, unit, where, clause = SPD_REFS.ac) => checks.push({ code, ok, severity, value, limit, unit, where, clause });
  const one = (s, where) => {
    if (!s) return;
    const t1 = s.type === '1' || s.type === '1+2';
    if (where === 'main' && lps === true) add('PVE.AC.SPD.TYPE', t1, 'error', s.type, '1', '', where);
    else if (where === 'main' && lps == null && !t1) add('PVE.AC.SPD.TYPE', null, 'unchecked', s.type, null, '', where);
    if (s.Uc == null) add('PVE.AC.SPD.UC', null, 'unchecked', null, UcMin, 'V', where);
    else add('PVE.AC.SPD.UC', s.Uc >= UcMin - EPS, 'error', s.Uc, UcMin, 'V', where);
    const e = spdUpEff(s), Uw = s.Uw ?? UwDef;
    if (e == null) add('PVE.AC.SPD.UP', null, 'unchecked', null, Uw, 'kV', where);
    else add('PVE.AC.SPD.UP', upOk(e, Uw, s.lead), 'error', e, Uw, 'kV', where);
    if (s.lead != null && s.lead > SPD_LEAD_MAX + EPS) add('PVE.AC.SPD.LEAD', false, 'warning', s.lead, SPD_LEAD_MAX, 'm', where, SPD_REFS.lead);
  };
  if (!spd) add('PVE.AC.SPD.MISSING', false, lps === true ? 'error' : 'warning', null, null, '', 'main', SPD_REFS.acNeed);
  one(spd, 'main');
  const needInv = L == null ? null : L > NEAR_LIMIT_M + EPS;
  if (needInv === true && !inv) add('PVE.AC.SPD.NEAR', false, 'warning', L, NEAR_LIMIT_M, 'm', 'inv', SPD_REFS.near);
  if (needInv == null && !inv) add('PVE.AC.SPD.NEAR', null, 'unchecked', null, NEAR_LIMIT_M, 'm', 'inv', SPD_REFS.near);
  one(inv, 'inv');
  return { spd, inv, UcMin, Uw: UwDef, needInv, checks, reqType: lps === true ? '1' : '2' };
}
