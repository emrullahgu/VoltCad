// FV topraklama ve eşpotansiyel bağlama denetimleri (Dalga 3, pvcomm). Saf mantık, DOM yok.
// Girdi: STRING tasarımı (src/pv/strings.js), GESDC ayarı (src/pv/elecdesign.js: dizi işlevsel topraklaması, AC sistemi,
// bağlantı AG/OG, YKS durumu) ve tasarım başına topraklama ayarı (project.ext.pvcomm.items[tasarım].earth).
// Arayüz: src/ext/pvcomm.js (GESTOPRAK) · Kural paketi: src/rules/pvcomm.js · Belge: docs/features/pvcomm.md
//
// Denetimler (bağıntılar ve karar akışı yeniden türetilmiştir; standart metni çoğaltılmaz, madde numaraları doğrulanmalı):
//   Çerçeve koruyucu topraklama : modül sınıf II değilse (sınıf I) açıktaki iletken bölümler (çerçeve, taşıyıcı) koruma
//                                 iletkenine bağlanır (IEC 60364-4-41 otomatik kesme ile koruma).
//   Yıldırım eşpotansiyeli      : dış YKS var ve ayırma mesafesi s SAĞLANMIYORSA (src/pv/spd.js lpsSituation → IEC 62305-3 6.3)
//                                 dizi metal yapısı YKS'ye bağlanır; iletken kısmi yıldırım akımı taşır.
//   İletken kesiti              : Cu eşdeğeri — yıldırım akımı taşıyan bağlama (bara ↔ toprak sonlandırma) Cu 16 / Al 25 / Fe 50 mm²,
//                                 öteki eşpotansiyel bağlama Cu 6 / Al 10 / Fe 16 mm² (IEC 62305-3 Tablo 8 / 9 sınıfı değerler;
//                                 IEC 62548-1 dizi bağlama iletkeni en az 6 mm² Cu — doğrulanmalı).
//   İşlevsel topraklama (FE)    : dizinin bir kutbu topraklanacaksa DC ve AC tarafı arasında galvanik ayırma (yalıtım trafolu
//                                 evirici) gerekir — trafosuz eviricide yalnız üretici izin veriyorsa; FE iletkeninde toprak
//                                 arızasını kesen düzen (sigorta / kesici / direnç) bulunur (IEC 62548-1; IEC 62109-2 — doğrulanmalı).
//   Yüzen dizi                  : topraklanmamış dizide bağlantı öncesi yalıtım direnci ölçümü ve toprak arızası uyarısı
//                                 (evirici içi ya da ayrı yalıtım izleme) bulunur (IEC 62548-1 / IEC 62109-2 — doğrulanmalı).
//   Kaçak akım (KAK)            : trafosuz evirici DC kaçak akımını önleyemiyorsa B tipi KAK; evirici içi RCMU / üretici beyanı
//                                 varsa gerekmez (IEC 60364-7-712 712.531.3.101 — doğrulanmalı).
//   TT sistemi                  : RA · IΔn ≤ UL (UL = 50 V AC; IEC 60364-4-41 411.5.3).
//   OG bağlantı                 : çerçeveler OG/AG ortak topraklamaya bağlıysa OG toprak arızasında UE = r·IE·ZE; ölçüt UE ≤ UTp
//                                 ya da UT ≤ UTp. UTp(tf) TEK yerden — proje topraklama yöntemi (src/earthing/method.js, TOPRAKYONTEM);
//                                 elle UTp girilirse resolveUTp kuralı gereği eğriden önce gelir.
import { analyzePvElec, normalizeElec, lpsFromProject, acSystem } from './elecdesign.js';
import { EARTHING } from './dcprotect.js';
import { projectEarthing, evaluateEarthing, utpDoubt, verifyFinding, methodLabel, DEFAULT_METHOD } from '../earthing/method.js';

import { lowerFirst, t, getLang, numLocale, tc } from '../i18n.js';
import { birlesik, pozitif } from '../karar.js';
export const EARTH_VERSION = 1;

export const EARTH_REFS = {
  prot: t('IEC 60364-4-41:2005 411.3.1.1 (sınıf I donanımın açıktaki iletken bölümleri koruma iletkenine bağlanır); IEC 61730-1 modül koruma sınıfı'),
  bond: t('IEC 62548-1:2023 dizi topraklama / eşpotansiyel bağlama karar akışı (madde no. doğrulanmalı); IEC 60364-7-712:2017 712.54'),
  lps: t('IEC 62305-3:2010 6.2 yıldırım eşpotansiyel bağlaması, 6.3 ayırma mesafesi'),
  size: t('IEC 62305-3:2010 Tablo 8 / Tablo 9 en küçük bağlama kesitleri (Cu 16 / 6, Al 25 / 10, Fe 50 / 16 mm² — doğrulanmalı); IEC 62548-1 bağlama iletkeni ≥ 6 mm² Cu (doğrulanmalı)'),
  fe: t('IEC 62548-1:2023 işlevsel topraklama ve FE iletkeni koruması (madde no. doğrulanmalı); IEC 62109-2:2011 evirici yalıtımı'),
  iso: t('IEC 62548-1:2023 / IEC 62109-2:2011 dizi yalıtım direnci ölçümü ve toprak arızası uyarısı (madde no. doğrulanmalı)'),
  rcd: t('IEC 60364-7-712:2017 712.531.3.101 (B tipi KAK ya da evirici beyanı — doğrulanmalı)'),
  tt: 'IEC 60364-4-41:2005 411.5.3: RA · IΔn ≤ 50 V',
  mv: t('EN 50522:2010 6.2 / TR Topraklamalar Yönetmeliği — UTp(tf) proje topraklama yönteminden (TOPRAKYONTEM)'),
};

/** Malzemeye göre en küçük bağlama kesiti [mm²]: {lightning: yıldırım akımı taşıyan, bonding: öteki eşpotansiyel} — doğrulanmalı */
export const BOND_MIN = Object.freeze({
  cu: Object.freeze({ lightning: 16, bonding: 6, label: t('Bakır') }),
  al: Object.freeze({ lightning: 25, bonding: 10, label: t('Alüminyum') }),
  fe: Object.freeze({ lightning: 50, bonding: 16, label: t('Galvanizli çelik') }),
});
export const MODULE_CLASSES = { II: t('Sınıf II (çift yalıtımlı)'), I: t('Sınıf I / bilinmiyor') };
export const INVERTER_TYPES = { tl: t('Trafosuz (galvanik ayırma yok)'), iso: t('Yalıtım trafolu (galvanik ayırma)') };
export const FE_DEVICES = { none: t('Yok'), fuse: t('Sigorta'), interrupter: t('Toprak arızası kesicisi'), resistor: t('Yüksek değerli direnç') };
export const RCD_TYPES = { inv: t('Evirici içi RCMU / üretici beyanı'), B: t('B tipi KAK'), A: t('A tipi KAK'), none: t('Yok') };
export const TRI = { '': t('bilinmiyor'), yes: t('var'), no: t('yok') };

/** Varsayılan ayar (tümü kullanıcı girdisi; sayılar yalnız başlangıç değeridir) */
export const EARTH_DEFAULTS = Object.freeze({
  moduleClass: 'II', frameBond: 'no', bondS: null, bondMat: 'cu', bondLps: 'no',
  inverter: 'tl', feAllowed: false, feDevice: 'none', isoMonitor: '', rcd: 'inv',
  tt: Object.freeze({ RA: null, IdN: null, UL: 50 }),
  mv: Object.freeze({ IE: null, ZE: null, r: null, tf: null, UT: null, UTp: null }),
});

const EPS = 1e-9;
const numv = (v) => { if (v === '' || v == null) return null; const n = typeof v === 'number' ? v : +String(v).replace(',', '.'); return Number.isFinite(n) ? n : null; };
const oneOf = (v, obj, def) => (Object.prototype.hasOwnProperty.call(obj, v) ? v : def);
export const fmtTR = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d }));
const f = fmtTR;

/** Ayarı kanonik biçime getirir (kopya; bilinmeyen alanlar atılır) */
export function normalizeEarth(c = {}) {
  const o = c && typeof c === 'object' ? c : {};
  const out = {
    moduleClass: oneOf(o.moduleClass, MODULE_CLASSES, EARTH_DEFAULTS.moduleClass),
    frameBond: o.frameBond === 'yes' || o.frameBond === true ? 'yes' : 'no',
    bondS: numv(o.bondS),
    bondMat: oneOf(o.bondMat, BOND_MIN, 'cu'),
    bondLps: o.bondLps === 'yes' || o.bondLps === true ? 'yes' : 'no',
    inverter: oneOf(o.inverter, INVERTER_TYPES, EARTH_DEFAULTS.inverter),
    feAllowed: o.feAllowed === true || o.feAllowed === 'yes',
    feDevice: oneOf(o.feDevice, FE_DEVICES, 'none'),
    isoMonitor: oneOf(o.isoMonitor ?? '', TRI, ''),
    rcd: oneOf(o.rcd, RCD_TYPES, EARTH_DEFAULTS.rcd),
    tt: { RA: numv(o.tt?.RA), IdN: numv(o.tt?.IdN), UL: numv(o.tt?.UL) ?? 50 },
    mv: { IE: numv(o.mv?.IE), ZE: numv(o.mv?.ZE), r: numv(o.mv?.r), tf: numv(o.mv?.tf), UT: numv(o.mv?.UT), UTp: numv(o.mv?.UTp) },
  };
  if (out.bondS != null && !(out.bondS > 0)) out.bondS = null;
  return out;
}

/**
 * Çerçeve bağlama gereksinimi.
 * @param {{moduleClass, sit: {lps, sepOk}}} o
 * @returns {{required: boolean|null, lightning: boolean|null, reasons: string[], minS: number|null}} minS: Cu eşdeğeri değil, seçilen malzemenin en küçük kesiti
 */
export function bondRequirement(o = {}, mat = 'cu') {
  const reasons = [];
  const sit = o.sit || {};
  let required = false, lightning = false;
  if (o.moduleClass !== 'II') { required = true; reasons.push(t('modüller sınıf II değil (koruyucu topraklama)')); }
  if (sit.lps === true && sit.sepOk === false) { required = true; lightning = true; reasons.push(t('dış YKS var ve ayırma mesafesi sağlanmıyor (yıldırım eşpotansiyel bağlaması)')); }
  else if (sit.lps === true && sit.sepOk == null) { lightning = null; if (!required) required = null; reasons.push(t('dış YKS var, ayırma mesafesi bilinmiyor')); }
  const m = BOND_MIN[mat] || BOND_MIN.cu;
  const minS = lightning === true ? m.lightning : m.bonding;
  return { required, lightning, reasons, minS };
}

/**
 * Topraklama analizi.
 * @param {object} design STRING tasarımı · @param {object} elecCfg GESDC ayarı · @param {object} earthCfg topraklama ayarı
 * @param {{project?: object, sit?: object}} env
 * @returns {{ok: boolean, checks: {code, ok, severity, message, clause}[], notes: string[], sit, bond, utp, ev, cfg, elec}}
 */
export function analyzePvEarthing(design = {}, elecCfg = null, earthCfg = {}, env = {}) {
  const c = normalizeEarth(earthCfg);
  const e = normalizeElec(elecCfg || {});
  const project = env.project || null;
  const as = acSystem(e.ac, project); e.ac.sys = as.sys;
  const sit = env.sit || lpsFromProject(project, e.spd);
  const checks = [], notes = [];
  const add = (code, ok, severity, message, clause) => checks.push({ code, ok, severity: ok === true ? 'ok' : ok === null ? 'unchecked' : severity, message, clause });
  let vocMax = null;
  try {
    const r = analyzePvElec(design, e, { sit, project });
    vocMax = r.groups?.length ? Math.max(...r.groups.map((g) => g.vocMax || 0)) : null;
  } catch { /* yalnız bilgi */ }

  // ---- çerçeve koruyucu topraklama / eşpotansiyel bağlama
  const bond = bondRequirement({ moduleClass: c.moduleClass, sit }, c.bondMat);
  const bonded = c.frameBond === 'yes';
  if (c.moduleClass !== 'II') {
    add('FV.TOPRAK.KORUMA', bonded, 'error', bonded
      ? t('Modüller sınıf II değil: çerçeve ve taşıyıcı yapı koruma iletkenine bağlı')
      : t('Modüller sınıf II değil (ya da sınıfı bilinmiyor): çerçeve ve taşıyıcı yapı koruyucu topraklamaya bağlanmalı — tasarımda bağlama yok'), EARTH_REFS.prot);
  } else add('FV.TOPRAK.KORUMA', true, 'info', t('Modüller sınıf II: koruyucu topraklama gerekmez (işlevsel / yıldırım bağlaması ayrıca denetlenir)'), EARTH_REFS.prot);

  if (sit.lps === true) {
    if (sit.sepOk === false) {
      const ok = bonded && c.bondLps === 'yes';
      add('FV.TOPRAK.YKS', ok, 'error', ok
        ? t('YKS var, ayırma mesafesi sağlanmıyor: dizi metal yapısı YKS\'ye bağlı (yıldırım eşpotansiyeli; DC SPD Tip 1)')
        : t('YKS var ve ayırma mesafesi sağlanmıyor: dizi metal yapısı YKS\'ye (eşpotansiyel baraya) bağlanmalı — tasarımda bağlantı yok'), EARTH_REFS.lps);
    } else if (sit.sepOk === true) {
      add('FV.TOPRAK.YKS', true, 'info', c.bondLps === 'yes'
        ? t('Ayırma mesafesi sağlanıyor ancak dizi YKS\'ye bağlı: bağlantı kısmi yıldırım akımını FV devrelerine taşır (Tip 1 DC SPD gerekir) — bağlantının gerekçesini denetleyin')
        : t('YKS var, ayırma mesafesi sağlanıyor: dizi YKS\'den yalıtık kalır (Tip 2 DC SPD yeterli)'), EARTH_REFS.lps);
    } else {
      add('FV.TOPRAK.YKS', null, 'unchecked', t('YKS var, ayırma mesafesi bilinmiyor ({source}): yıldırım eşpotansiyel bağlaması gereksinimi belirlenemedi (YILDIRIM / GESDC)', { source: sit.source || '—' }), EARTH_REFS.lps);
    }
  } else if (sit.lps == null) add('FV.TOPRAK.YKS', null, 'unchecked', t('YKS durumu bilinmiyor (GESDC / BOYUTLANDIR / YILDIRIMRISK): yıldırım eşpotansiyel bağlaması kontrol edilemedi'), EARTH_REFS.lps);

  if (bonded) {
    const lightningConductor = c.bondLps === 'yes' || bond.lightning === true;
    const m = BOND_MIN[c.bondMat];
    const minS = lightningConductor ? m.lightning : m.bonding;
    if (c.bondS == null) add('FV.TOPRAK.KESIT', null, 'unchecked', t('Bağlama iletkeni kesiti girilmedi ({label}: en az {minS} mm²{v})', { label: m.label, minS: f(minS, 0), v: lightningConductor ? t(', yıldırım akımı taşır') : '' }), EARTH_REFS.size);
    else add('FV.TOPRAK.KESIT', c.bondS >= minS - EPS, 'error',
      t('Bağlama iletkeni {v} {bondS} mm² {v2} en az {minS} mm²{v3}', { v: lowerFirst(m.label), bondS: f(c.bondS), v2: c.bondS >= minS - EPS ? '≥' : '<', minS: f(minS, 0), v3: lightningConductor ? t(' (YKS bağlantısı: kısmi yıldırım akımı)') : t(' (eşpotansiyel bağlama)') }), EARTH_REFS.size);
  }

  // ---- işlevsel topraklama (dizi kutbu)
  if (e.earthing === 'neg' || e.earthing === 'pos') {
    const pole = e.earthing === 'neg' ? t('eksi') : t('artı');
    const iso = c.inverter === 'iso';
    add('FV.TOPRAK.FE', iso || c.feAllowed, 'error', iso
      ? t('{v} kutup işlevsel topraklı; evirici yalıtım trafolu (galvanik ayırma var)', { v: pole[0].toLocaleUpperCase(getLang()) + pole.slice(1) })
      : c.feAllowed ? t('{v} kutup işlevsel topraklı; trafosuz evirici — üretici kutup topraklamasına izin veriyor (beyanı belgeleyin)', { v: pole[0].toLocaleUpperCase(getLang()) + pole.slice(1) })
        : t('{v} kutup işlevsel topraklı ancak evirici trafosuz: DC ve AC arasında galvanik ayırma gerekir (ya da üretici izni)', { v: pole[0].toLocaleUpperCase(getLang()) + pole.slice(1) }), EARTH_REFS.fe);
    add('FV.TOPRAK.FECIHAZ', c.feDevice !== 'none', 'error', c.feDevice !== 'none'
      ? t('FE iletkeninde {v} var (toprak arızasında FE yolu kesilir)', { v: lowerFirst(FE_DEVICES[c.feDevice]) })
      : t('İşlevsel topraklama iletkeninde toprak arızasını kesen düzen (sigorta / kesici / direnç) yok'), EARTH_REFS.fe);
  } else {
    const st = c.isoMonitor === 'yes' ? true : c.isoMonitor === 'no' ? false : null;
    add('FV.TOPRAK.IZOLE', st, 'warning', st === true
      ? t('Topraklanmamış (yüzen) dizi: yalıtım direnci ölçümü ve toprak arızası uyarısı var')
      : st === false ? t('Topraklanmamış (yüzen) dizide yalıtım direnci ölçümü / toprak arızası uyarısı yok — evirici özelliğini ya da ayrı yalıtım izleme cihazını öngörün')
        : t('Topraklanmamış (yüzen) dizi: eviricinin yalıtım direnci ölçümü / toprak arızası uyarısı belirtilmedi'), EARTH_REFS.iso);
  }

  // ---- kaçak akım (AC tarafı)
  if (c.inverter === 'tl') {
    const ok = c.rcd === 'inv' || c.rcd === 'B';
    add('FV.TOPRAK.KAK', ok, 'warning', ok
      ? t('Trafosuz evirici: {RCD_TYPES}', { RCD_TYPES: RCD_TYPES[c.rcd] })
      : t('Trafosuz evirici ve {v} KAK: evirici DC kaçak akımını önleyemiyorsa B tipi KAK gerekir (üretici beyanını denetleyin)', { v: c.rcd === 'A' ? t('A tipi') : tc('RCD', 'hiç') }), EARTH_REFS.rcd);
  }

  // ---- TT sistemi
  if (as.proj && [as.proj, e.ac.sys].includes('TT')) add('FV.TOPRAK.TT', null, 'unchecked', t('GESDC AC sistemi {sys}, projede {proj}: TT denetimi yapılamadı — GESDC penceresinde "Sistem" alanını düzeltin', { sys: e.ac.sys, proj: as.proj }), EARTH_REFS.tt);
  else if (e.ac.sys === 'TT') {
    const { IdN, UL } = c.tt, RA = c.tt.RA ?? as.Ra; // boşsa kök panonun RA'sı
    if (RA == null || IdN == null) add('FV.TOPRAK.TT', null, 'unchecked', t('TT sistemi: topraklama direnci RA ve KAK anma farkı akımı IΔn girilmedi'), EARTH_REFS.tt);
    else {
      // 0 / eksi RA ve IΔn olanaksızdır; dokunma gerilimi sınırı 50 V'u aşamaz (411.5.3), daha küçüğü (ör. 25 V) girilebilir
      const U = RA * IdN, ulOk = UL > 0 && UL <= 50;
      if (pozitif(RA) == null || pozitif(IdN) == null || (!ulOk && U <= 50 + EPS)) add('FV.TOPRAK.TT', null, 'unchecked', t('TT sistemi kontrol edilemedi: RA ve IΔn sıfırdan büyük, UL 0 ile 50 V arasında olmalı (girilen RA = {RA} Ω, IΔn = {IdN} A, UL = {UL} V)', { RA: f(RA, 2), IdN: f(IdN, 3), UL: f(UL, 0) }), EARTH_REFS.tt);
      else if (!ulOk) add('FV.TOPRAK.TT', false, 'error', `TT: RA · IΔn = ${f(RA, 2)} Ω × ${f(IdN, 3)} A = ${f(U, 1)} V > 50 V`, EARTH_REFS.tt);
      else add('FV.TOPRAK.TT', U <= UL + EPS, 'error', `TT: RA · IΔn = ${f(RA, 2)} Ω × ${f(IdN, 3)} A = ${f(U, 1)} V ${U <= UL + EPS ? '≤' : '>'} ${f(UL, 0)} V`, EARTH_REFS.tt);
    }
  }

  // ---- OG bağlantı: UE / UTp (proje topraklama yöntemi)
  let utp = null, ev = null;
  if (e.ac.connection === 'OG') {
    const pe = projectEarthing(project);
    // yöntem seçilmemişse varsayılan profil (yeni denetim: geriye uyumluluk kaygısı yok; eğri doğrulanmamışsa FV.TOPRAK.VERI)
    const method = pe.method || DEFAULT_METHOD;
    const mv = c.mv;
    ev = evaluateEarthing({ method, override: pe.profiles?.[method] || null, tf: mv.tf, manual: mv.UTp, r: mv.r ?? 1, IE: mv.IE, ZE: mv.ZE, UT: mv.UT });
    utp = ev.utp;
    const v = verifyFinding(utp, t('FV OG bağlantısı'));
    if (v) add('FV.TOPRAK.VERI', v.severity === 'unchecked' ? null : false, 'warning', v.message, EARTH_REFS.mv);
    const meth = pe.method ? methodLabel(pe.method) : t('{method} — varsayılan (TOPRAKYONTEM ile seçilmedi)', { method: methodLabel(method) });
    if (utp.UTp == null) add('FV.TOPRAK.UTP', null, 'unchecked', t('OG bağlantı: UTp belirlenmedi — {meth}; {text}', { meth, text: utp.text }), EARTH_REFS.mv);
    else if (ev.UE == null && ev.UT == null) add('FV.TOPRAK.UTP', null, 'unchecked', t('OG bağlantı: UTp = {UTp} V ({meth}); IE, ZE ya da hesaplanan dokunma gerilimi UT girilmedi', { UTp: f(utp.UTp), meth }), EARTH_REFS.mv);
    else {
      const parts = [];
      if (ev.UE != null) parts.push(`UE = r·IE·ZE = ${f(mv.r ?? 1, 2)} × ${f(mv.IE, 0)} A × ${f(mv.ZE, 3)} Ω = ${f(ev.UE, 0)} V ${ev.checks.ue ? '≤' : '>'} UTp`);
      if (ev.UT != null) parts.push(`UT = ${f(ev.UT)} V ${ev.checks.ut ? '≤' : '>'} UTp`);
      add('FV.TOPRAK.UTP', ev.ok, 'error', t('OG bağlantı (çerçeveler ortak topraklamada): {parts}; UTp = {UTp} V — {meth}{v}', { parts: parts.join('; '), UTp: f(utp.UTp), meth, v: ev.ok ? '' : ev.ok == null ? (utpDoubt(utp) === 'beyond' ? t(' — kontrol edilemedi: UTp eğrisi arıza süresini kapsamıyor') : t(' — kontrol edilemedi: UTp eğrisi doğrulanmadı ya da hatalı')) : t(' — dokunma gerilimi kanıtlanamadı') }), EARTH_REFS.mv);
    }
    for (const w of utp.warnings || []) if (!/TOPRAK\.VERI/.test(w)) notes.push(w);
  }

  notes.push(t('Dizi topraklaması: {EARTHING} (GESDC)', { EARTHING: EARTHING[e.earthing] && t(EARTHING[e.earthing]) }));
  if (vocMax) notes.push(t('Dizi en yüksek DC gerilimi Voc,maks = {vocMax} V (bağlama ve FE iletkeni yalıtımı bu gerilime göre seçilir)', { vocMax: f(vocMax) }));
  const ok = birlesik(checks.map((k) => (k.ok === false && k.severity !== 'error' ? true : k.ok)));
  return { ok, checks, notes, sit, bond: { ...bond, provided: bonded, toLps: c.bondLps === 'yes' }, utp, ev, cfg: c, elec: e, vocMax };
}

/** En ağır durum: 'error' | 'warning' | 'unchecked' | 'info' | 'ok' */
export function earthWorst(r) {
  const bad = (r?.checks || []).filter((k) => k.ok !== true);
  for (const s of ['error', 'warning', 'unchecked', 'info']) if (bad.some((k) => k.severity === s)) return s;
  return 'ok';
}
