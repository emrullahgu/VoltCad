// GES yıllık verim motoru — saatlik (adım adım) benzetim, kayıp zinciri, PR ve kayıp şelalesi (Dalga 3, pvyield).
// Saf, DOM'suz. Belge: docs/features/pvyield.md
//
// Zincir (her zaman adımı; güçler W, enerjiler kWh):
//   iklim (pvweather) → güneş konumu → eksik bileşen (Erbs) → POA (izotropik / Hay-Davies / Perez) + ufuk maskesi
//   → sıra gölgesi (rowshade.js geometrisi: direkt + çevre-güneş, gök yaygını görüş faktörü) → IAM → kirlenme
//   → hücre sıcaklığı (celltemp.js) → DC model (dcmodel.js: PVWatts ya da De Soto tek diyot) → ışınım düzeyi / sıcaklık
//   → elektriksel gölge (baypas) → modül kalitesi, LID, yaşlanma, uyumsuzluk, diğer DC → DC kablo (I²R, dccable.js sonucu)
//   → MPPT penceresi → evirici (inverter.js: eşik, Pdc_max, verim eğrisi, AC kırpma) → gece tüketimi → AC kablo → trafo
//   → kullanılabilirlik → şebekeye verilen enerji.
// Her kayıp, zincirin iki ardışık aşaması arasındaki enerji farkıdır; şelalenin toplamı tanım gereği (teleskopik toplam)
// başlangıç enerjisi ile şebeke enerjisi farkına, evirici kalemlerinin toplamı da DC → AC farkına eşittir.
// PR (IEC 61724-1:2021, performans oranı tanımı; madde no. lisanslı metinden doğrulanmalı): PR = Yf / Yr,
//   Yf = E_şebeke / P0 (kWh/kWp), Yr = H_POA / G_STC (h), G_STC = 1 kW/m².
import { solarPositions, completeComponents, totalIrradiance, makeIam, planeCheck } from './transpose.js';
import { dayOfYearUtc } from './decomp.js';
import { skyViewFactor } from './horizon.js';
import { shadedFraction } from './rowshade.js';
import { cellTempFn } from './celltemp.js';
import { makeDcModel } from './dcmodel.js';
import { makeInverterModel } from './inverter.js';

import { t, tOut, N_, fmtNum } from '../i18n.js';
const D2R = Math.PI / 180;
const numv = (v) => { if (v === '' || v == null) return null; const n = typeof v === 'number' ? v : +String(v).replace(',', '.'); return Number.isFinite(n) ? n : null; };
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const pct = (v, d = 0) => (numv(v) ?? d) / 100;

/** PVWatts v5 varsayılan kayıp kalemleri [%] (Dobos 2014, tablo 3) — toplam 1 − Π(1 − li) = %14,08 */
export const PVWATTS_LOSSES = Object.freeze({ soiling: 2, shading: 3, snow: 0, mismatch: 2, wiring: 2, connections: 0.5, lid: 1.5, nameplate: 1, age: 0, availability: 3 });
/** Modül kalitesi kazancının (eksi kayıp) kabul edilen en büyük değeri [%] */
const QUALITY_GAIN_MAX = 5;
/** Kayıp kalemlerinin bileşik toplamı [%]: 100·[1 − Π(1 − li/100)] */
export function combinedLossPct(list) {
  let k = 1;
  for (const v of Object.values(list || {})) k *= 1 - (numv(v) ?? 0) / 100;
  return 100 * (1 - k);
}

export const YIELD_DEFAULTS = Object.freeze({
  plane: Object.freeze({ tilt: 30, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae', horizonDiffuse: false }),
  temp: Object.freeze({ model: 'faiman' }),
  dc: Object.freeze({ model: 'pvwatts' }),
  inv: Object.freeze({ model: 'curve' }),
  losses: Object.freeze({
    soiling_pct: 2, quality_pct: 0, lid_pct: 1.5, degradation_pct_yr: 0.5, year: 1, mismatch_pct: 1, otherDc_pct: 0,
    dcWiring_pct: 1.5, acWiring_pct: 0.5, availability_pct: 0,
    transformer: null, // {Sn_kVA, P0_W, Pk_W, cosphi, energized:'always'|'production'}
    shading: null, // {L, pitch, nRows, mode:'linear'|'bypass', nBlocks, electricalShare, diffuse}
  }),
});

// Şelale aşamaları (sıra önemli): anahtar, etiket, grup
export const STAGES = Object.freeze([
  ['nom', N_('POA ışınımı × P_STC (ufuksuz)'), N_('ışınım')],
  ['horizon', N_('Ufuk (uzak gölge)'), N_('ışınım')],
  ['shadeIrr', N_('Sıra gölgesi (ışınım)'), N_('ışınım')],
  ['iam', N_('Geliş açısı (IAM)'), N_('ışınım')],
  ['soiling', N_('Kirlenme'), N_('ışınım')],
  ['irrLevel', N_('Işınım düzeyi'), N_('FV dizisi')],
  ['temp', N_('Sıcaklık'), N_('FV dizisi')],
  ['shadeEl', N_('Sıra gölgesi (elektriksel)'), N_('FV dizisi')],
  ['quality', N_('Modül kalitesi'), N_('FV dizisi')],
  ['lid', N_('LID (ışıkla bozunma)'), N_('FV dizisi')],
  ['degradation', N_('Yaşlanma'), N_('FV dizisi')],
  ['mismatch', N_('Uyumsuzluk (mismatch)'), N_('FV dizisi')],
  ['otherDc', N_('Diğer DC kayıpları'), N_('FV dizisi')],
  ['dcWiring', N_('DC kablo (omik)'), N_('FV dizisi')],
  ['mppt', N_('MPPT gerilim penceresi'), N_('evirici')],
  ['invThresh', N_('Evirici başlama eşiği'), N_('evirici')],
  ['invPdcMax', N_('Evirici DC güç sınırı'), N_('evirici')],
  ['invEff', N_('Evirici verimi'), N_('evirici')],
  ['invClip', N_('Evirici AC sınırı (kırpma)'), N_('evirici')],
  ['invNight', N_('Evirici gece tüketimi'), N_('evirici')],
  ['acWiring', N_('AC kablo (omik)'), 'AC'],
  ['transformer', N_('Trafo (boşta + yük)'), 'AC'],
  ['availability', N_('Kullanılamazlık'), 'AC'],
]);
const ST_INDEX = Object.fromEntries(STAGES.map((s, i) => [s[0], i]));

/**
 * Sıra gölgesinin gök yaygınına etkisi: arka masanın eğik derinliği boyunca ortalama engellenen gök görüş oranı.
 * 2B (sonsuz uzun sıra) görüş faktörü: profil düzleminde yataydan ψ yüksekliğine kadar engel, eğik düzlem için
 * engellenen pay = (cos β − cos(ψ + β)) / (1 + cos β); ψ(s) = atan2((L − s)·sin β, d − (L − s)·cos β) — s masanın
 * alt kenarından eğik uzaklık. Bağıntı burada yeniden türetilmiştir (görüş faktörü, Hottel çapraz ip yöntemi).
 * @returns {number} 0…1
 */
export function rowDiffuseLoss(L, tilt, pitch, nSamp = 40) {
  const b = tilt * D2R;
  if (!(L > 0) || !(pitch > 0) || !(b > 0)) return 0;
  const cb = Math.cos(b), sb = Math.sin(b);
  let s = 0;
  for (let k = 0; k < nSamp; k++) {
    const u = L * (1 - (k + 0.5) / nSamp); // L − s
    const psi = Math.atan2(u * sb, pitch - u * cb);
    s += (cb - Math.cos(psi + b)) / (1 + cb);
  }
  return clamp01(s / nSamp);
}

/** Aylık ya da sabit kayıp oranı: 12 elemanlı dizi ya da sayı → (ay 0…11) → oran */
function monthlyFrac(v, def) {
  if (Array.isArray(v) && v.length === 12) { const a = v.map((x) => pct(x, def)); return (m) => a[m]; }
  const f = pct(v, def);
  return () => f;
}

/**
 * Sistem tanımını normalize eder.
 * @param {object} sys {module, inverter, config:{mppts:[{ns,np}], nInv}, diode?} ya da {simple:{Pdc_W, Pac_W, etaNom?}}
 * @returns {{groups:{ns, np, nMod}[], nInv, nMod, Pstc, module, inverter, simple:boolean}}
 */
export function normalizeSystem(sys = {}) {
  if (sys.simple) {
    const Pdc = numv(sys.simple.Pdc_W), Pac = numv(sys.simple.Pac_W);
    if (!(Pdc > 0)) throw new Error(t('DC kurulu güç (Pdc) > 0 olmalı'));
    if (!(Pac > 0)) throw new Error(t('AC güç (Pac) > 0 olmalı'));
    const g = numv(sys.simple.gammaPmp_pct);
    return {
      simple: true, nInv: 1, groups: [{ ns: 1, np: 1, nMod: 1 }], nMod: 1, Pstc: Pdc,
      module: { Pmax_W: Pdc, ...(g != null ? { gammaPmp_pct: g } : {}) },
      inverter: { Pac_nom_W: Pac, ...(numv(sys.simple.etaNom) != null ? { eta_euro_pct: 100 * numv(sys.simple.etaNom) } : {}) },
    };
  }
  const mod = sys.module || {}, inv = sys.inverter || {};
  const P0 = numv(mod.Pmax_W);
  if (!(P0 > 0)) throw new Error(t('Modül etiket gücü (Pmax) yok — STRING tasarımında modül seçin'));
  if (!(numv(inv.Pac_nom_W) > 0)) throw new Error(t('Evirici AC anma gücü yok — STRING tasarımında evirici seçin'));
  const c = sys.config || {};
  const nInv = Math.max(1, Math.round(numv(c.nInv) ?? 1));
  const groups = (Array.isArray(c.mppts) ? c.mppts : []).map((m) => ({ ns: Math.max(0, Math.round(numv(m?.ns) ?? 0)), np: Math.max(0, Math.round(numv(m?.np) ?? 0)) }))
    .filter((m) => m.ns > 0 && m.np > 0).map((m) => ({ ...m, nMod: m.ns * m.np * nInv }));
  if (!groups.length) throw new Error(t('String düzeni yok (MPPT başına seri modül ve paralel string sayısı)'));
  const nMod = groups.reduce((s, g) => s + g.nMod, 0);
  return { simple: false, nInv, groups, nMod, Pstc: nMod * P0, module: mod, inverter: inv };
}

/** Saat dilimine göre yerel ay (0…11) */
const monthOf = (ms, tz) => new Date(ms + (tz || 0) * 3600000).getUTCMonth();

/**
 * Yıllık verim benzetimi.
 * @param {object} w parseWeather() çıktısı (t, ghi, dni, dhi, tAir, ws, meta.lat/lon/tz, stepMin)
 * @param {object} system bkz. normalizeSystem
 * @param {object} cfg {plane, temp, dc, inv, losses} (YIELD_DEFAULTS üzerine yama)
 * @param {{horizon?:object|null, sun?:object, hourly?:boolean, terrain?:object}} opt terrain: makeTerrainOptics() (src/pv/terrainyield.js);
 *   verilirse eğim, azimut ve gölge ondan gelir (cfg.plane düzlemi kullanılmaz), sonuçta terrain alanı yazılır
 * @returns {{ok, notes:string[], warnings:string[], sizes, models, annual, monthly, waterfall, inverterSum, hourly?, meta}}
 */
export function runYield(w, system, cfg = {}, opt = {}) {
  if (!w || !(w.n > 0) || !w.t) throw new Error(t('İklim verisi yok — önce IKLIMVERISI ile EPW / PVGIS / CSV yükleyin'));
  const notes = [], warnings = [];
  const plane = { ...YIELD_DEFAULTS.plane, ...(cfg.plane || {}) };
  const L = { ...YIELD_DEFAULTS.losses, ...(cfg.losses || {}) };
  const S = normalizeSystem(system);
  const tilt = numv(plane.tilt), surfAz = numv(plane.surfAz);
  if (tilt == null || surfAz == null) throw new Error(t('Eğim ve yüzey azimutu gerekli'));
  planeCheck(plane);
  const tz = numv(w.meta?.tz) ?? 0;
  const n = w.n, dt = (w.stepMin || 60) / 60; // h
  const horizon = opt.horizon || null;

  // ---- modeller
  const tempCfg = { ...YIELD_DEFAULTS.temp, ...(cfg.temp || {}) };
  const tcellOf = cellTempFn(tempCfg);
  const dcCfg = { ...YIELD_DEFAULTS.dc, ...(cfg.dc || {}) };
  if (S.simple && dcCfg.model !== 'pvwatts') { notes.push(t('Basit sistem tanımında DC modeli PVWatts alındı')); dcCfg.model = 'pvwatts'; }
  let dc;
  try { dc = makeDcModel(S.module, { model: dcCfg.model, gamma: dcCfg.gamma, diode: system.diode || dcCfg.diode || null }); }
  catch (err) {
    if (dcCfg.model === 'desoto') { warnings.push(t('{message} — PVWatts DC modeline düşüldü', { message: err.message })); dc = makeDcModel(S.module, { model: 'pvwatts', gamma: dcCfg.gamma }); }
    else throw err;
  }
  notes.push(...dc.notes);
  const invCfg = { ...YIELD_DEFAULTS.inv, ...(cfg.inv || {}) };
  if (S.simple && invCfg.model === 'curve') invCfg.model = 'pvwatts';
  const inv = makeInverterModel(S.inverter, invCfg);
  notes.push(...inv.notes);
  const Pac_nom_tot = inv.Pac_nom * S.nInv;
  const iam = plane.iam && plane.iam !== 'none' ? makeIam(plane.iam, plane.iamParams || {}, tilt) : null;
  const svf = horizon && plane.horizonDiffuse ? skyViewFactor(horizon) : 1;

  // ---- kayıp parametreleri
  const LOSS_NAMES = { soiling_pct: t('Kirlenme'), quality_pct: t('Modül kalitesi'), lid_pct: 'LID', degradation_pct_yr: t('Yaşlanma'), mismatch_pct: t('Uyumsuzluk'), otherDc_pct: t('Diğer DC'), dcWiring_pct: t('DC kablo (STC)'), acWiring_pct: t('AC kablo (anma)'), availability_pct: t('Kullanılamazlık') };
  const noLoss = Object.keys(LOSS_NAMES).filter((k) => !Array.isArray(L[k]) && numv(L[k]) == null);
  if (noLoss.length) warnings.push(t('Boş bırakılan kayıplar %0 alındı (varsayım): {list}', { list: noLoss.map((k) => LOSS_NAMES[k]).join(', ') }));
  // eksi kayıp üretimi artırır, %100 üstü eksiye çevirir: yalnız modül kalitesi küçük bir kazanç (− işaret) olabilir
  const badLoss = Object.keys(LOSS_NAMES).filter((k) => [].concat(L[k]).some((v) => numv(v) != null && (numv(v) < (k === 'quality_pct' ? -QUALITY_GAIN_MAX : 0) || numv(v) > 100)));
  if (badLoss.length) throw new Error(t('Kayıp oranı geçersiz: {list} — %0 ile %100 arasında girin (yalnız modül kalitesi −%{q} değerine kadar eksi olabilir)', { list: badLoss.map((k) => `${LOSS_NAMES[k]} ${[].concat(L[k]).join('; ')}`).join(', '), q: QUALITY_GAIN_MAX }));
  const lack = []; // açılmış ama girdisi eksik kayıplar: hesaba katılamaz, sonuç tamamlanmış sayılmaz
  const soilOf = monthlyFrac(L.soiling_pct, 0);
  const fQual = 1 - pct(L.quality_pct), fLid = 1 - pct(L.lid_pct);
  const year = Math.max(1, Math.round(numv(L.year) ?? 1));
  const fDeg = (1 - pct(L.degradation_pct_yr)) ** (year - 1);
  const fMis = 1 - pct(L.mismatch_pct), fOther = 1 - pct(L.otherDc_pct);
  const kDc = pct(L.dcWiring_pct); // STC'de DC omik kayıp oranı; adımda oran ∝ P/P_STC
  const kAc = pct(L.acWiring_pct); // AC anma gücünde omik kayıp oranı; adımda oran ∝ P/P_AC,nom
  const fAvail = 1 - pct(L.availability_pct);
  if (L.transformer) {
    const x = L.transformer, cos = x.cosphi === undefined ? 1 : numv(x.cosphi);
    const bad = [!(numv(x.Sn_kVA) > 0) && 'Sn', !(numv(x.P0_W) != null && numv(x.P0_W) >= 0) && 'P0', !(numv(x.Pk_W) != null && numv(x.Pk_W) >= 0) && 'Pk', !(cos > 0 && cos <= 1) && 'cos φ'].filter(Boolean);
    if (bad.length) lack.push(t('trafo kaybı ({list})', { list: bad.join(', ') }));
  }
  const T = L.transformer && numv(L.transformer.Sn_kVA) > 0 && !lack.length ? {
    Sn: numv(L.transformer.Sn_kVA) * 1000, P0: numv(L.transformer.P0_W) ?? 0, Pk: numv(L.transformer.Pk_W) ?? 0,
    cos: numv(L.transformer.cosphi) ?? 1, always: L.transformer.energized !== 'production',
  } : null;
  if (L.shading) {
    const bad = [!(numv(L.shading.L) > 0) && t('masa derinliği L'), !(numv(L.shading.pitch) > 0) && t('sıra adımı')].filter(Boolean);
    if (bad.length) lack.push(t('sıra gölgesi ({list})', { list: bad.join(', ') }));
  }
  const TR = opt.terrain || null;
  if (TR && L.shading) lack.push(t('sıra gölgesi (arazili yerleşimde elle adım kullanılamaz)'));
  const SH = !TR && L.shading && numv(L.shading.L) > 0 && numv(L.shading.pitch) > 0 ? {
    L: numv(L.shading.L), pitch: numv(L.shading.pitch), az: numv(L.shading.azimuth) ?? surfAz,
    frac: numv(L.shading.nRows) >= 1 ? (Math.round(numv(L.shading.nRows)) - 1) / Math.round(numv(L.shading.nRows)) : 1,
    bypass: L.shading.mode === 'bypass', nb: Math.max(1, Math.round(numv(L.shading.nBlocks) ?? 1)),
    diffuse: L.shading.diffuse !== false,
  } : null;
  const shDiff = SH && SH.diffuse ? rowDiffuseLoss(SH.L, tilt, SH.pitch) : 0;
  if (SH) notes.push(t('Sıra gölgesi: masa derinliği {L} m, adım {pitch} m (GCR {v}), gölgelenebilen sıra oranı %{v2}, gök yaygını engeli %{v3}{v4}', { L: fmtNum(SH.L, 3), pitch: fmtNum(SH.pitch, 3), v: fmtNum(SH.L / SH.pitch, 2), v2: fmtNum(SH.frac * 100, 0), v3: fmtNum(shDiff * 100, 1), v4: SH.bypass ? t(', baypas blokları {nb}', { nb: SH.nb }) : '' }));

  if (TR) notes.push(...TR.notes);

  // ---- güneş ve bileşenler
  const sun = opt.sun || solarPositions(w);
  const wc = completeComponents(w, sun);
  if (wc.filled.dni || wc.filled.dhi) notes.push(t('Eksik ışınım bileşenleri tamamlandı (Erbs / kapanış): DNI {dni}, DHI {dhi} adım', { dni: wc.filled.dni, dhi: wc.filled.dhi }));

  // ---- birikimler
  const NST = STAGES.length;
  const E = new Float64Array(NST); // aşama çıkış enerjileri (STAGES ile hizalı) [kWh]
  const mon = Array.from({ length: 12 }, () => ({ H_ghi: 0, H_poa: 0, E_nom: 0, E_dc: 0, E_ac: 0, E_grid: 0, tSum: 0, tN: 0, tcMax: -Infinity }));
  const ann = { H_ghi: 0, H_poa_free: 0, H_poa: 0, H_eff: 0, hoursProd: 0, missing: 0, sunSteps: 0, noTair: 0, noWs: 0, mpptOut: 0, clipHours: 0, tcMax: -Infinity, pacMax: 0, pdcMax: 0, E_fixed: 0 };
  const want = opt.hourly !== false;
  const hr = want ? { t: w.t, poa: new Float32Array(n), eff: new Float32Array(n), tcell: new Float32Array(n), pdc: new Float32Array(n), pac: new Float32Array(n), pgrid: new Float32Array(n), gap: new Uint8Array(n) } : null;
  const P0m = dc.P0;
  const Pstc = S.Pstc;
  const groups = S.groups;
  const nInv = S.nInv;
  const kW = dt / 1000; // W·adım → kWh
  // stage[k] = STAGES[k] aşamasının çıkış gücü [W]: 0 ufuksuz POA·P, 1 ufuk, 2 gölge, 3 IAM, 4 kirlenme, 5 ışınım düzeyi,
  // 6 sıcaklık, 7 elektriksel gölge, 8 kalite, 9 LID, 10 yaşlanma, 11 uyumsuzluk, 12 diğer DC, 13 DC kablo, 14 MPPT (evirici girişi),
  // 15 eşik, 16 Pdc_max, 17 verim, 18 kırpma, 19 gece tüketimi (AC çıkış), 20 AC kablo, 21 trafo, 22 kullanılabilirlik (şebeke)
  const stage = new Float64Array(NST);
  const te = TR ? { hill: 0, table: 0, sky: 0, orient: 0 } : null; // arazi: gölgenin ve yönelim farkının aldığı enerji [kWh]

  // hava sıcaklığı olmayan adımlar: kullanıcının onayladığı sabit sıcaklık (varsayım olarak yazılır); yoksa 20 °C ile geçici hesap ve "eksik" işareti
  const constTair = numv(tempCfg.constTair);
  for (let i = 0; i < n; i++) {
    const m = monthOf(w.t[i], tz);
    const ghi = wc.ghi[i], dni = wc.dni[i], dhi = wc.dhi[i];
    const hasT = !!w.tAir && Number.isFinite(w.tAir[i]), hasW = !!w.ws && Number.isFinite(w.ws[i]);
    const ta = hasT ? w.tAir[i] : constTair ?? 20;
    const ws = hasW ? w.ws[i] : 1;
    if (hasT) { mon[m].tSum += ta; mon[m].tN++; }
    stage.fill(0);
    const ok = Number.isFinite(ghi) && Number.isFinite(dni) && Number.isFinite(dhi);
    // güneş ufkun üstündeyken ışınımı bilinmeyen her adım (tümü boş olanlar da) eksiktir; gece boşlukları üretimi etkilemez
    if (sun.zenith[i] < 90) {
      ann.sunSteps++;
      if (!ok) { ann.missing++; if (hr) hr.gap[i] = 1; } else if (ghi > 0) { if (!hasT) ann.noTair++; if (!hasW) ann.noWs++; }
    }
    let Gsh = 0, Geff = 0, tc = ta, vmpMod = null;
    if (ok && sun.zenith[i] < 90 && ghi > 0) {
      const alb = plane.useWeatherAlbedo !== false && w.albedo && Number.isFinite(w.albedo[i]) && w.albedo[i] > 0 && w.albedo[i] < 1 ? w.albedo[i] : (numv(plane.albedo) ?? 0.2);
      let G, Gfree, Giam, beam = 0, circ = 0, skyRest = 0, gnd = 0, fs = 0, fd = 1, fdir = 1, tr = null;
      if (TR) {
        tr = TR.step({ sun: { zenith: sun.zenith[i], azimuth: sun.azimuth[i], elevation: sun.elevation[i] }, ghi, dni, dhi, doy: dayOfYearUtc(w.t[i]), albedo: alb });
        ({ G, Gfree, Gsh, Giam } = tr);
        for (const k of ['hill', 'table', 'sky']) te[k] += tr[k] * (Pstc / 1000) * kW;
      } else {
        const base = { tilt, surfAz, zenith: sun.zenith[i], azimuth: sun.azimuth[i], elevation: sun.elevation[i], ghi, dni, dhi, doy: dayOfYearUtc(w.t[i]), albedo: alb, model: plane.model || 'perez', svf, iam: null, coeffs: plane.coeffs };
        const x = totalIrradiance({ ...base, horizon });
        G = Gfree = Math.max(0, x.poa_global);
        if (horizon && (!x.beam_visible || svf !== 1)) Gfree = Math.max(0, totalIrradiance({ ...base, horizon: null, svf: 1 }).poa_global);
        // sıra gölgesi
        beam = x.poa_direct; circ = Math.min(x.poa_circumsolar || 0, x.poa_sky_diffuse); skyRest = x.poa_sky_diffuse - circ; /* Perez ufuk bandı eksi olabilir: parçalar gök toplamını aşmaz */ gnd = x.poa_ground_diffuse;
        if (SH && beam + circ > 0) fs = shadedFraction(SH.L, tilt, SH.pitch, sun.elevation[i], sun.azimuth[i], SH.az) * SH.frac;
        const fb = 1 - fs; fd = 1 - shDiff * (SH ? SH.frac : 0);
        Gsh = (beam + circ) * fb + skyRest * fd + gnd;
        fdir = iam ? (x.aoi < 90 ? iam.direct(x.aoi) : 0) : 1;
        Giam = iam ? (beam + circ) * fb * fdir + skyRest * fd * iam.sky + gnd * iam.ground : Gsh;
      }
      Geff = Giam * (1 - soilOf(m));
      stage[0] = Gfree; stage[1] = G; stage[2] = Gsh; stage[3] = Giam; stage[4] = Geff;
      for (let k = 0; k <= 4; k++) stage[k] *= Pstc / 1000;
      ann.H_ghi += ghi * kW; ann.H_poa_free += Gfree * kW; ann.H_poa += G * kW; ann.H_eff += Geff * kW;
      mon[m].H_ghi += ghi * kW; mon[m].H_poa += G * kW;
      // DC
      tc = tcellOf(Gsh, ta, ws);
      if (tc > ann.tcMax) ann.tcMax = tc;
      if (tc > mon[m].tcMax) mon[m].tcMax = tc;
      let pT = 0, p25 = 0;
      if (Geff > 0) {
        const a = dc.at(Geff, tc);
        pT = Math.max(0, a.p);
        p25 = dc.type === 'pvwatts' ? (Geff / 1000) * P0m : Math.max(0, dc.at(Geff, 25).p);
        vmpMod = a.vmp;
      }
      stage[5] = p25 * S.nMod; stage[6] = pT * S.nMod;
      // elektriksel gölge (baypas): gölgeli blok tümüyle direkt bileşenini kaybeder
      let P = stage[6];
      if (SH && SH.bypass && fs > 0 && Giam > 0) {
        const fsRow = fs / SH.frac; // gölgelenen sıradaki oran
        const step = Math.min(1, Math.ceil(fsRow * SH.nb - 1e-9) / SH.nb);
        // gölgesiz durumda etkin ışınımın direkt payı b0; ek kayıp gölgesiz güce göre frac·(adım − fs)·b0, gölgeli güce oranlanır
        const Gun = (beam + circ) * fdir + skyRest * fd * (iam ? iam.sky : 1) + gnd * (iam ? iam.ground : 1);
        const b0 = Gun > 0 ? ((beam + circ) * fdir) / Gun : 0;
        const extra = SH.frac * Math.max(0, step - fsRow) * b0;
        P *= Math.max(0, 1 - extra / Math.max(1e-9, 1 - fs * b0));
      }
      if (tr) P *= tr.elec;
      stage[7] = P;
      P *= fQual; stage[8] = P;
      P *= fLid; stage[9] = P;
      P *= fDeg; stage[10] = P;
      P *= fMis;
      if (tr) { te.orient += P * (1 - tr.mis) * kW; P *= tr.mis; }
      stage[11] = P;
      P *= fOther; stage[12] = P;
      P = Math.max(0, P * (1 - kDc * (P / Pstc))); stage[13] = P;
      // MPPT penceresi (grup başına; De Soto'da P(V) ile, PVWatts'ta yalnız sayım)
      let Pin = P, vSum = 0;
      if (P > 0 && stage[6] > 0) {
        let Pm = 0, out = false;
        for (const g of groups) {
          const pg = pT * g.nMod * (P / stage[6]); // grubun payı (Σ = P)
          let pgv = pg;
          const v = vmpMod > 0 ? vmpMod * g.ns : null;
          if (v != null) {
            const lo = inv.Vmin > 0 && v < inv.Vmin, hi = inv.Vmax > 0 && v > inv.Vmax;
            let vOp = v;
            if (lo || hi) {
              out = true;
              vOp = lo ? inv.Vmin : inv.Vmax;
              if (dc.pAtV && pT > 0) pgv = pg * clamp01(dc.pAtV(Geff, tc, vOp / g.ns) / pT);
            }
            vSum += pgv * vOp;
          }
          Pm += pgv;
        }
        if (out) ann.mpptOut += dt;
        Pin = Pm;
      }
      stage[14] = Pin;
      // evirici (özdeş eviriciler)
      if (Pin > 0) {
        const vdc = vSum > 0 && Pin > 0 ? vSum / Pin : null;
        const r = inv.step(Pin / nInv, vdc);
        stage[15] = (Pin / nInv - r.lossThresh) * nInv;
        stage[16] = stage[15] - r.lossPdcMax * nInv;
        stage[17] = stage[16] - r.lossEff * nInv;
        stage[18] = r.pac * nInv;
        if (r.lossClip > 0) ann.clipHours += dt;
        if (Pin > ann.pdcMax) ann.pdcMax = Pin;
      }
    }
    // gece tüketimi, AC, trafo, kullanılabilirlik (gece adımları da dahil)
    let pac = stage[18];
    if (!(pac > 0) && inv.night > 0) pac = -inv.night * nInv;
    stage[19] = pac;
    let pa = pac > 0 ? Math.max(0, pac * (1 - kAc * (pac / Pac_nom_tot))) : pac;
    stage[20] = pa;
    if (T) {
      const on = T.always || pac > 0;
      if (on) {
        const sLoad = Math.abs(pa) / T.cos;
        pa -= T.P0 + T.Pk * (sLoad / T.Sn) ** 2;
      }
    }
    stage[21] = pa;
    const pg = pa > 0 ? pa * fAvail : pa;
    stage[22] = pg; // availability sonrası = şebeke
    // yaşlanmadan bağımsız sabit terimler (ömür projeksiyonu için): üretimsiz adımın tamamı (gece tüketimi, trafo P0),
    // üretimli adımda trafo boşta kaybı P0 (şebekeye ulaşan payı)
    if (!(pac > 0)) ann.E_fixed += pg * kW;
    else if (T) ann.E_fixed -= T.P0 * (pa > 0 ? fAvail : 1) * kW;
    for (let k = 0; k < NST; k++) E[k] += stage[k] * kW;
    if (pac > 0) ann.hoursProd += dt;
    if (pac > ann.pacMax) ann.pacMax = pac;
    mon[m].E_nom += stage[1] * kW;
    mon[m].E_dc += stage[14] * kW;
    mon[m].E_ac += stage[19] * kW;
    mon[m].E_grid += pg * kW;
    if (hr) { hr.poa[i] = Gsh; hr.eff[i] = Geff; hr.tcell[i] = tc; hr.pdc[i] = stage[14] / 1000; hr.pac[i] = stage[19] / 1000; hr.pgrid[i] = pg / 1000; }
  }
  return finish();

  function finish() {
    // STAGES[0] başlangıçtır (kayıp değil); STAGES[k] (k ≥ 1) kalemi = E[k − 1] − E[k] → Σ kalem = E[0] − E[son] (teleskopik)
    const out = E;
    const E0 = out[0];
    const waterfall = STAGES.map(([key, label, group], k) => {
      if (k === 0) return { key, label, group, kWh: E0, loss: 0, pct: 0, start: true };
      const loss = out[k - 1] - out[k];
      return { key, label, group, kWh: out[k], loss, pct: out[k - 1] !== 0 ? (100 * loss) / out[k - 1] : 0 };
    });
    const E_grid = out[NST - 1];
    const E_dc = out[ST_INDEX.mppt];
    const E_ac = out[ST_INDEX.invNight];
    const E_array = out[ST_INDEX.temp];
    const Yr = ann.H_poa; // h (kWh/m² ÷ 1 kW/m²)
    const Yf = Pstc > 0 ? E_grid / (Pstc / 1000) : null;
    const PR = Yr > 0 && Yf != null ? Yf / Yr : null;
    const monthly = mon.map((x, k) => ({
      month: k + 1, H_ghi: x.H_ghi, H_poa: x.H_poa, E_dc: x.E_dc, E_ac: x.E_ac, E_grid: x.E_grid,
      Yf: Pstc > 0 ? x.E_grid / (Pstc / 1000) : null, PR: x.H_poa > 0 ? x.E_grid / (x.H_poa * Pstc / 1000) : null,
      tAir: x.tN ? x.tSum / x.tN : null, tcMax: Number.isFinite(x.tcMax) ? x.tcMax : null,
    }));
    // yıllık değeri geçersiz kılan eksikler (missing) → complete = false; ekran, rapor ve dışa aktarım "eksik veri" yazar
    const missing = [...lack, ...(TR ? TR.missing : [])];
    if (lack.length) warnings.push(t('Açık olan kayıp hesaba katılamadı, enerji olduğundan büyük görünür — eksik ya da geçersiz: {list}', { list: lack.join('; ') }));
    if (ann.missing) {
      missing.push(t('ışınım ({n} gündüz adımı, %{pct})', { n: ann.missing, pct: ((100 * ann.missing) / ann.sunSteps).toFixed(1) }));
      warnings.push(t('{missing} adımda ışınım bileşeni eksik — üretim 0 alındı', { missing: ann.missing }));
    }
    if (ann.noTair && constTair == null) {
      missing.push(t('hava sıcaklığı ({n} adım)', { n: ann.noTair }));
      warnings.push(t('{n} üretim adımında hava sıcaklığı yok: 20 °C ile geçici hesap yapıldı, sıcak iklimde enerjiyi olduğundan büyük gösterir — sıcaklık verisi yükleyin ya da sabit sıcaklık girin', { n: ann.noTair }));
    } else if (ann.noTair) notes.push(t('Varsayım: hava sıcaklığı olmayan {n} adımda kullanıcının girdiği sabit {T} °C alındı', { n: ann.noTair, T: constTair }));
    if (ann.noWs) notes.push(t('Varsayım: rüzgâr hızı olmayan {n} adımda 1 m/s alındı', { n: ann.noWs }));
    if (ann.mpptOut > 0) {
      const hrs = ann.mpptOut.toFixed(0);
      if (dc.pAtV) notes.push(t('{hrs} saat MPPT gerilim penceresi dışında — gerilim pencere sınırına çekilerek P(V) ile hesaplandı', { hrs })); else warnings.push(t('{hrs} saat MPPT gerilim penceresi dışında (PVWatts modelinde gerilime bağlı kayıp hesaplanmaz — De Soto modeli önerilir)', { hrs }));
    }
    const nYear = (n * dt) / 8760;
    if (Math.abs(nYear - 1) > 0.02) missing.push(t('tam yıl ({v} saat)', { v: fmtNum(n * dt, 0) }));
    if (Math.abs(nYear - 1) > 0.02) warnings.push(t('İklim verisi {v} saat ({nYear} yıl) — yıllık değerler bu süre içindir', { v: fmtNum(n * dt, 0), nYear: fmtNum(nYear, 2) }));
    const sizes = {
      nMod: S.nMod, Pstc_W: Pstc, Pac_W: Pac_nom_tot, nInv, dcac: Pac_nom_tot > 0 ? Pstc / Pac_nom_tot : null, groups: groups.map((g) => ({ ns: g.ns, np: g.np, nMod: g.nMod })), simple: S.simple,
    };
    const inverterSum = ['invThresh', 'invPdcMax', 'invEff', 'invClip', 'invNight'].reduce((s, k) => s + waterfall[ST_INDEX[k]].loss, 0);
    const lifetime = [];
    const d = pct(L.degradation_pct_yr);
    // yalnız yaşlanan (değişken) pay ölçeklenir; gece tüketimi ve trafo P0 gibi sabit terimler her yıl aynıdır
    const E_fix = ann.E_fixed, E1var = (E_grid - E_fix) / (fDeg || 1);
    for (let y = 1; y <= Math.max(1, Math.round(numv(L.lifetimeYears) ?? 25)); y++) lifetime.push({ year: y, E: E1var * (1 - d) ** (y - 1) + E_fix });
    return {
      ok: true, complete: !missing.length, missing, notes, warnings, sizes,
      models: { temp: tempCfg.model, dc: dc.type, inv: inv.type, transposition: plane.model || 'perez', iam: plane.iam || 'none', kq: dc.kq, n: dc.n ?? null },
      annual: {
        H_ghi: ann.H_ghi, H_poa_free: ann.H_poa_free, H_poa: ann.H_poa, H_eff: ann.H_eff,
        E_nom: out[ST_INDEX.horizon], E_array, E_dc, E_ac, E_grid, Yf, Yr, PR,
        specific: Yf, hoursProd: ann.hoursProd, clipHours: ann.clipHours, mpptOutHours: ann.mpptOut, tcMax: Number.isFinite(ann.tcMax) ? ann.tcMax : null,
        pacMax_W: ann.pacMax, pdcMax_W: ann.pdcMax, CF: Pac_nom_tot > 0 ? E_grid / ((Pac_nom_tot / 1000) * n * dt) : null, hours: n * dt, year,
      },
      monthly, waterfall, inverterSum, lifetime,
      hourly: hr, stepH: dt, tz,
      meta: { site: { lat: w.meta?.lat, lon: w.meta?.lon, tz, elev: w.meta?.elev, name: w.meta?.name || '' }, n, stepMin: w.stepMin || 60, plane, losses: L, svf, shDiff: TR ? TR.diff : shDiff },
      ...(TR ? { terrain: { name: TR.name, groups: TR.groups, hill_kWh: te.hill, table_kWh: te.table, sky_kWh: te.sky, orient_kWh: te.orient, flat: null, modules: TR.modules, own: TR.own, shading: TR.shading, mode: TR.mode, far: TR.far, carrier: TR.carrier, holes: TR.holes } } : {}),
    };
  }
}

/** Yıllık değerin geçerli olmadığını yazan satır ('' : veri tam). r: {complete, missing}; o.out: rapor dili */
export function yieldIncomplete(r, { out = false } = {}) {
  if (!r || r.complete !== false) return '';
  return (out ? tOut : t)(N_('EKSİK VERİ — yıllık verim kontrol edilemedi; eksik: {list}. Aşağıdaki değerler geçicidir.'), { list: (r.missing || []).join(', ') });
}

/** Şelaleden grup toplamları {ışınım, 'FV dizisi', evirici, AC} [kWh] */
export function waterfallGroups(wf) {
  const g = {};
  for (const s of wf || []) if (!s.start) g[s.group] = (g[s.group] || 0) + s.loss;
  return g;
}
