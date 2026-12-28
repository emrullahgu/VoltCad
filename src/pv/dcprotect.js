// FV DC koruma (Dalga 2e-7): string aşırı akım koruması (gPV), alt dizi koruması, DC yük ayırıcı, birleştirici (combiner) kutu.
// Saf mantık, DOM yok. Belge: docs/features/pvelec.md · Birleştirici: src/pv/elecdesign.js
//
// Bağıntılar (yeniden türetilmiş; standart metni çoğaltılmaz, madde numaraları lisanslı metinden doğrulanmalı):
//   Ters akım ölçütü     : (Np − 1) · ISC MAX > k · I_MOD_MAX_OCPR → string aşırı akım koruması gerekir
//                          Np = aynı noktaya PARALEL bağlı string sayısı (Ns seri modül sayısı DEĞİL); k = 1 (IEC 62548-1:2023)
//                          ya da 1,35 (IEC 60364-7-712:2017 seçeneği) — src/pv/strings.js reverseCurrent
//   gPV anma aralığı     : lo · ISC MOD < In < hi · ISC MOD ve In ≤ I_MOD_MAX_OCPR   (lo = 1,5, hi = 2,4 — ikincil kaynaklar;
//                          IEC 62548-1 / 60364-7-712 metninden DOĞRULANMALI: FUSE_FACTORS.verified = false)
//                          Sigorta anma gerilimi ≥ Voc,maks (en düşük hücre sıcaklığında); IEC 60269-6 gPV sınıfı
//   Kutup sayısı         : işlevsel topraklanmamış (yüzen) dizi → her iki kutupta koruma; bir kutbu topraklı → topraksız kutupta
//   Alt dizi koruması    : n_alt > 1 ve (n_alt − 1) · ISC MAX,alt > Iz′(alt dizi kablosu) → gerekli;
//                          ISC MAX,alt ≤ In ≤ hi · ISC STC,alt ve In ≤ Iz′ (doğrulanmalı)
//   DC yük ayırıcı       : Ue ≥ Voc,maks (T_min), Ie ≥ ISC MAX (bulunduğu noktadaki paralel toplam); DC-PV kullanım kategorisi
//                          (IEC 60947-3 Ek D — doğrulanmalı); evirici girişinde ayırma (IEC 60364-7-712 712.536.2 — doğrulanmalı)
import { reverseCurrent, GPV_RATINGS } from './strings.js';

import { t, N_ } from '../i18n.js';
export const PROT_REFS = {
  ocpr: t('IEC 62548-1:2023 string aşırı akım koruması ölçütü; IEC 60364-7-712:2017 712.433 (madde no. ve 1,35 çarpanı doğrulanmalı)'),
  fuse: t('IEC 62548-1:2023 string koruma cihazı anma aralığı (1,5 / 2,4 çarpanları ikincil kaynaklara göre — doğrulanmalı); IEC 60269-6 gPV sigortalar'),
  poles: t('IEC 62548-1:2023 — topraklanmamış dizide iki kutupta koruma (madde no. doğrulanmalı)'),
  sub: t('IEC 62548-1:2023 alt dizi aşırı akım koruması (madde no. ve çarpanlar doğrulanmalı)'),
  sw: t('IEC 60364-7-712:2017 712.536.2 ayırma ve anahtarlama (doğrulanmalı); IEC 60947-3 DC-PV kullanım kategorisi (doğrulanmalı)'),
  box: t('IEC 61439-2 / IEC TS 61439-7 (birleştirici kutu yapımı — üretici); IEC 62548-1:2023 kutu içi koruma düzeni'),
};
/** gPV anma aralığı çarpanları — DOĞRULANMALI (lisanslı metinle karşılaştırılmadı) */
export const FUSE_FACTORS = Object.freeze({ lo: 1.5, hi: 2.4, verified: false });
/** Alt dizi / dizi koruma cihazı anma değerleri [A] (gPV sigorta ya da DC devre kesici; bilgi amaçlı) */
export const DC_RATINGS = [...GPV_RATINGS, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250];
/** Dizi topraklama türleri — N_ işaretli kaynak metin: arayüzde t(), belgede tOut() ile çevrilir */
export const EARTHING = { floating: N_('Topraklanmamış (yüzen) dizi'), neg: N_('Eksi kutup işlevsel topraklı'), pos: N_('Artı kutup işlevsel topraklı') };

const EPS = 1e-9;
const numv = (v) => { if (v === '' || v == null) return null; const n = typeof v === 'number' ? v : +String(v).replace(',', '.'); return Number.isFinite(n) ? n : null; };
const fin = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Korunan kutup sayısı (dizi topraklamasına göre) */
export const protectedPoles = (earthing) => (earthing === 'neg' || earthing === 'pos' ? 1 : 2);

/**
 * gPV anma aralığı ve standart değerler.
 * @returns {{lo, hi, max, options: number[], ok: boolean}}
 */
export function fuseWindow(mod = {}, f = FUSE_FACTORS) {
  const isc = fin(mod.Isc_A) ?? 0;
  const ocpr = fin(mod.ImaxOCPR_A);
  const lo = f.lo * isc, hi = f.hi * isc;
  const max = Math.min(hi, ocpr ?? Infinity);
  const options = GPV_RATINGS.filter((x) => x > lo + EPS && x < hi - EPS && (ocpr == null || x <= ocpr + EPS));
  return { lo, hi, max, ocpr, options, ok: options.length > 0 };
}

/**
 * String aşırı akım koruması: gereksinim, seçim ve denetimler.
 * @param {{mod, np, nFused?, iscMax, revFactor?, mode?: 'auto'|'fuse'|'none', In?: number, Un?: number, vocMax: number, earthing?: string}} o
 *   np = ters akım ölçütündeki paralel string sayısı (ortak bara grubu); nFused = sigortalanan string sayısı (MPPT'nin kendi stringleri; boşsa np)
 *   mode: auto → gerekirse sigorta öngörülür; fuse → her durumda sigorta; none → sigorta yok (gerekiyorsa bulgu)
 * @returns {{required, provided, rev, win, In, Un, UnReq, poles, count, checks: object[]}}
 */
export function stringProtection(o = {}) {
  const mod = o.mod || {};
  const np = Math.max(1, Math.round(numv(o.np) ?? 1));
  const rev = reverseCurrent(mod, np, o.iscMax ?? 0, numv(o.revFactor) ?? 1);
  const nFused = Math.max(0, Math.round(numv(o.nFused) ?? np));
  const win = fuseWindow(mod, o.factors || FUSE_FACTORS);
  const mode = o.mode === 'fuse' || o.mode === 'none' ? o.mode : 'auto';
  const provided = mode === 'fuse' || (mode === 'auto' && rev.required === true);
  const userIn = numv(o.In);
  const In = provided ? (userIn ?? win.options[0] ?? null) : null;
  const poles = protectedPoles(o.earthing);
  const UnReq = numv(o.vocMax) ?? 0;
  const Un = numv(o.Un);
  const checks = [];
  if (rev.required === true && !provided) checks.push({ code: 'PVE.FUSE.NEED', ok: false, severity: 'error', value: rev.Irev, limit: rev.limit, unit: 'A', clause: PROT_REFS.ocpr });
  if (rev.required == null && np > 1) checks.push({ code: 'PVE.FUSE.NEED', ok: null, severity: 'unchecked', value: rev.Irev, limit: null, unit: 'A', clause: PROT_REFS.ocpr });
  if (provided) {
    if (In == null) checks.push({ code: 'PVE.FUSE.WIN', ok: false, severity: 'error', value: null, limit: win.max, unit: 'A', clause: PROT_REFS.fuse });
    else {
      const inWin = In > win.lo + EPS && In < win.hi - EPS && (win.ocpr == null || In <= win.ocpr + EPS);
      checks.push({ code: 'PVE.FUSE.WIN', ok: inWin, severity: 'error', value: In, limit: win.max, unit: 'A', clause: PROT_REFS.fuse });
    }
    // girilmemiş anma gerilimi denetlenmiş sayılmaz (gereken değer UnReq olarak yazılır)
    checks.push({ code: 'PVE.FUSE.UN', ok: Un == null ? null : Un >= UnReq - EPS, severity: Un == null ? 'unchecked' : 'error', value: Un, limit: UnReq, unit: 'V', clause: PROT_REFS.fuse });
  }
  return { required: rev.required, provided, rev, win, In, Un, UnReq, poles, count: provided ? nFused * poles : 0, checks, mode };
}

/**
 * Alt dizi (paralel birleştirici kutular) koruması.
 * @param {{nSub, iscMaxSa, iscSa, IzC, mode?: 'auto'|'yes'|'none', In?}} o iscMaxSa = alt dizinin ISC MAX'ı, iscSa = STC
 */
export function subArrayProtection(o = {}) {
  const nSub = Math.max(1, Math.round(numv(o.nSub) ?? 1));
  const iscMaxSa = numv(o.iscMaxSa) ?? 0, iscSa = numv(o.iscSa) ?? 0, IzC = numv(o.IzC);
  const Irev = (nSub - 1) * iscMaxSa;
  const required = nSub <= 1 ? false : IzC == null ? null : Irev > IzC + EPS;
  const lo = iscMaxSa, hi = Math.min(FUSE_FACTORS.hi * iscSa, IzC ?? Infinity);
  const options = DC_RATINGS.filter((x) => x >= lo - EPS && x <= hi + EPS);
  const mode = o.mode === 'yes' || o.mode === 'none' ? o.mode : 'auto';
  const provided = mode === 'yes' || (mode === 'auto' && required === true); // elle seçilen cihaz tek kutuda da denetlenir
  const In = provided ? (numv(o.In) ?? options[0] ?? null) : null;
  const checks = [];
  if (required === true && !provided) checks.push({ code: 'PVE.SUB.NEED', ok: false, severity: 'error', value: Irev, limit: IzC, unit: 'A', clause: PROT_REFS.sub });
  if (provided) checks.push({ code: 'PVE.SUB.WIN', ok: In != null && In >= lo - EPS && In <= hi + EPS, severity: 'error', value: In, limit: hi, unit: 'A', clause: PROT_REFS.sub });
  if (nSub > 2) checks.push({ code: 'PVE.SUB.INFO', ok: provided ? true : null, severity: 'info', value: nSub, limit: 2, unit: '', clause: PROT_REFS.sub });
  return { nSub, required, provided, Irev, lo, hi, options, In, checks, mode };
}

/**
 * DC yük ayırıcı denetimi.
 * @param {{vocMax, iMax, Ue?, Ie?, where?: string}} o Ue / Ie boşsa yalnız gereksinim verilir
 */
export function dcSwitch(o = {}) {
  const UeReq = numv(o.vocMax) ?? 0, IeReq = numv(o.iMax) ?? 0;
  const Ue = numv(o.Ue), Ie = numv(o.Ie);
  const checks = [];
  if (Ue != null) checks.push({ code: 'PVE.SW.UE', ok: Ue >= UeReq - EPS, severity: 'error', value: Ue, limit: UeReq, unit: 'V', clause: PROT_REFS.sw });
  if (Ie != null) checks.push({ code: 'PVE.SW.IE', ok: Ie >= IeReq - EPS, severity: 'error', value: Ie, limit: IeReq, unit: 'A', clause: PROT_REFS.sw });
  return { UeReq, IeReq, Ue, Ie, where: o.where || '', checks };
}

/**
 * Birleştirici kutu düzeni.
 * @param {{np, nSub, fuse: {provided, In, poles}, earthing}} o np = MPPT'ye paralel toplam string, nSub = kutu sayısı
 * @returns {{boxes, inputs: number[], fuses, poles, outputs}}
 */
export function combinerLayout(o = {}) {
  const np = Math.max(1, Math.round(numv(o.np) ?? 1));
  const nSub = Math.max(1, Math.min(np, Math.round(numv(o.nSub) ?? 1)));
  const base = Math.floor(np / nSub), extra = np % nSub;
  const inputs = Array.from({ length: nSub }, (_, i) => base + (i < extra ? 1 : 0));
  const poles = o.fuse?.provided ? (o.fuse.poles || protectedPoles(o.earthing)) : 0;
  return { boxes: nSub, inputs, fuses: inputs.map((n) => n * poles), poles, outputs: 1 };
}
