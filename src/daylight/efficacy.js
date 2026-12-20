// Gün ışığı — Perez ışık etkinliği modeli (Dalga 4, dl-climate). Saf, DOM'suz; worker'da da çalışır.
// Belge: docs/features/daylight-climate.md
//
// Işınımdan (W/m²) aydınlık düzeyine (lx) ve zenit parıltısına (cd/m²) geçiş:
//   Perez R., Ineichen P., Seals R., Michalsky J., Stewart R. (1990) "Modeling daylight availability and irradiance
//   components from direct and global irradiance", Solar Energy 44(5):271–289 (tablo 4; katsayılar
//   src/rules/perez-efficacy.json, kullanici_dogruladi:false — DOĞRULANMALI).
//   • küresel   Evg = G·(a + b·W + c·cos Z + d·ln Δ)
//   • dolaysız  Evb = I·max(0, a + b·W + c·exp(5,73·Z − 5) + d·Δ)   (I: dolaysız NORMAL ışınım, Evb normal düzlemde)
//   • yaygın    Evd = D·(a + b·W + c·cos Z + d·ln Δ)
//   • zenit     Lvz = D·(a + c·cos Z + c'·exp(−3·Z) + d·Δ)
//   ε ve Δ src/daylight/sky.js perezParams'tan (Perez 1990 denklem 1–2), kutu src/pv/transpose.js perezBin'den.
//   W (yoğuşabilir su, cm) = exp(0,07·Td − 0,075), Td çiy noktası [°C] (Wright, Perez, Michalsky 1989).
// Gece (güneş yüksekliği ≤ 0) ve ışınımsız saatlerde bütün çıktılar 0'dır.
// Kural: açılar derece (iç hesapta radyan), azimut kuzeyden saat yönünde (sky.js ile aynı).

import EFF_JSON from '../rules/perez-efficacy.json' with { type: 'json' };
import { perezParams, skyError } from './sky.js';
import { N_ } from '../i18n.js';

const D2R = Math.PI / 180;

/** Perez 1990 tablo 4 (JSON; kullanici_dogruladi:false) */
export const PEREZ_EFFICACY = EFF_JSON;

const GROUPS = { kuresel: ['a', 'b', 'c', 'd'], dolaysiz: ['a', 'b', 'c', 'd'], yaygin: ['a', 'b', 'c', 'd'], zenit: ['a', 'c', 'cp', 'd'] };

/**
 * Kullanıcının verdiği (ya da yerleşik) katsayı tablosunu doğrular: her grupta 8 sonlu sayı.
 * @returns {object} tablo
 */
export function validateEfficacyTable(tbl) {
  if (!tbl || typeof tbl !== 'object') throw skyError('eff/table', N_('Işık etkinliği tablosu geçersiz'));
  for (const [g, keys] of Object.entries(GROUPS)) {
    const grp = tbl[g];
    if (!grp) throw skyError('eff/table-group', N_('Işık etkinliği tablosunda grup eksik: {group}'), { group: g });
    for (const k of keys) {
      const a = grp[k];
      if (!Array.isArray(a) || a.length !== 8 || !a.every((v) => typeof v === 'number' && Number.isFinite(v))) {
        throw skyError('eff/table-row', N_('Işık etkinliği tablosunda {group}.{key} 8 sayı olmalı'), { group: g, key: k });
      }
    }
  }
  return tbl;
}
validateEfficacyTable(PEREZ_EFFICACY);

const DEF = PEREZ_EFFICACY.varsayilanlar;

/**
 * Çiy noktası [°C] — Magnus bağıntısı (Alduchov & Eskridge 1996 katsayıları a = 17,625, b = 243,04 °C).
 * @param {number} tAir kuru termometre [°C] @param {number} rh bağıl nem [%]
 */
export function dewPoint(tAir, rh) {
  if (!Number.isFinite(tAir) || !Number.isFinite(rh) || rh <= 0) return NaN;
  const g = Math.log(Math.min(rh, 100) / 100) + (17.625 * tAir) / (243.04 + tAir);
  return (243.04 * g) / (17.625 - g);
}

/**
 * Atmosferdeki yoğuşabilir su W [cm] = exp(0,07·Td − 0,075) (Wright, Perez, Michalsky 1989; Perez 1990'da kullanılan).
 * Td yoksa (NaN) varsayılan W (perez-efficacy.json varsayilanlar.wVarsayilan, doğrulanmalı). Sonuç [wMin, wMax]'a kırpılır.
 */
export function precipitableWater(tDew) {
  const w = Number.isFinite(tDew) ? Math.exp(0.07 * tDew - 0.075) : DEF.wVarsayilan;
  return Math.min(DEF.wMax, Math.max(DEF.wMin, w));
}

const ZERO = Object.freeze({ Evg: 0, Evb: 0, Evbh: 0, Evd: 0, Lvz: 0, effG: 0, effB: 0, effD: 0, epsilon: 1, delta: 0, bin: 0, W: NaN, night: true });

/**
 * Bir saat için Perez ışık etkinliği.
 * @param {{ghi?:number, dni:number, dhi:number, sunAlt:number, doy?:number, dniExtra?:number, airmass?:number,
 *   tDew?:number, W?:number, table?:object}} p ışınımlar W/m² (saatlik ortalama), sunAlt [°]; ghi yoksa
 *   dni·sin h + dhi kullanılır. W verilirse tDew'e bakılmaz.
 * @returns {{Evg:number, Evb:number, Evbh:number, Evd:number, Lvz:number, effG:number, effB:number, effD:number,
 *   epsilon:number, delta:number, bin:number, W:number, night:boolean}}
 *   Evg küresel yatay, Evb dolaysız normal, Evbh = Evb·sin h dolaysız yatay, Evd yaygın yatay [lx]; Lvz [cd/m²];
 *   eff* ışık etkinlikleri [lm/W]
 */
export function perezIlluminance(p = {}) {
  const tbl = p.table ? validateEfficacyTable(p.table) : PEREZ_EFFICACY;
  const sunAlt = p.sunAlt;
  if (!Number.isFinite(sunAlt)) throw skyError('eff/sun', N_('Güneş yüksekliği gerekli (derece)'));
  const dni = Number.isFinite(p.dni) && p.dni > 0 ? p.dni : 0;
  const dhi = Number.isFinite(p.dhi) && p.dhi > 0 ? p.dhi : 0;
  if (sunAlt <= 0 || (dni <= 0 && dhi <= 0)) return { ...ZERO };
  const sinH = Math.sin(Math.min(sunAlt, 90) * D2R);
  const ghi = Number.isFinite(p.ghi) && p.ghi > 0 ? p.ghi : dni * sinH + dhi;
  const Z = (90 - Math.min(sunAlt, 90)) * D2R;
  const cosZ = Math.cos(Z);
  const W = Number.isFinite(p.W) ? Math.min(DEF.wMax, Math.max(DEF.wMin, p.W)) : precipitableWater(p.tDew);
  // DHI = 0 iken ε = ((D + I)/D + κZ³)/(1 + κZ³) sonsuza gider (en açık gök, kutu 8) ve Δ = D·m/E0 = 0 olur;
  // DHI → 0⁺ sınırıyla süreklilik için kutu 8 (dizin 7) ve Δ = 0 (aşağıda deltaMin tabanına çekilir) alınır.
  let epsilon = Infinity, delta = 0, bin = 7;
  if (dhi > 0) {
    const pp = perezParams({ dhi, dni, sunAlt, doy: p.doy, dniExtra: p.dniExtra, airmass: p.airmass });
    epsilon = pp.epsilon; delta = pp.delta; bin = pp.bin;
  }
  const dl = Math.max(delta, DEF.deltaMin);
  const lnD = Math.log(dl);
  const g = tbl.kuresel, b = tbl.dolaysiz, d = tbl.yaygin, z = tbl.zenit;
  const effG = Math.max(0, g.a[bin] + g.b[bin] * W + g.c[bin] * cosZ + g.d[bin] * lnD);
  const effB = Math.max(0, b.a[bin] + b.b[bin] * W + b.c[bin] * Math.exp(5.73 * Z - 5) + b.d[bin] * dl);
  const effD = Math.max(0, d.a[bin] + d.b[bin] * W + d.c[bin] * cosZ + d.d[bin] * lnD);
  const lzK = Math.max(0, z.a[bin] + z.c[bin] * cosZ + z.cp[bin] * Math.exp(-3 * Z) + z.d[bin] * dl);
  const Evb = dni * effB;
  return {
    Evg: ghi * effG, Evb, Evbh: Evb * sinH, Evd: dhi * effD, Lvz: dhi * lzK,
    effG, effB, effD, epsilon, delta, bin, W, night: false,
  };
}
