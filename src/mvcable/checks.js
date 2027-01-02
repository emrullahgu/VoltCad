// OG kablo etüdünün uzunluğa, kısa devreye ve gerilim sınıfına bağlı denetimleri (saf mantık, DOM yok). Girdi: etüt (s), rateCable sonucu (r).
// Belge: docs/features/thermeq.md "Hat denetimleri" · Test: tests/rc7-guc.test.js
//
//   Gerilim düşümü:   %e = 100·√3·I·ℓ·(R·cos φ + X·sin φ)/U ; R = R_ac(θmax)·(1 + λ1), X = 2πf·(0,05 + 0,2·ln(2·GMD/dc)) mΩ/km,
//                     GMD = s (üçgen), 2^⅓·s (düz)
//   Hat sonu I"k3:    Zş = c·U/(√3·I"k3), Rş = 0,1·Xş (IEC 60909-0 6.2), Zk 20 °C ; I"k3,son = c·U/(√3·|Zş + Zk|), c = 1,1
//   Isıl dayanım:     Ith²·tk ≤ K²·S²·ln[(θf + β)/(θi + β)] (IEC 60949; Cu K = 226, β = 234,5; Al K = 148, β = 228); θf: XLPE, EPR, HEPR 250 °C (IEC 60986)
//   Gerilim sınıfı:   Um,kablo ≥ Um,şebeke (IEC 60183) ve U0 ≥ IEC 60502-2 Tablo 1 (toprak arızası sınıfı A / B ya da C)
import { alanDenetimi, sayi } from '../karar.js';
import { conductorRdc } from './iec60287.js';
import { ithOf } from '../sc60909.js';
import { t, tOut, N_, numLocale, getOutLang } from '../i18n.js';

const RT3 = Math.sqrt(3), C_MV = 1.1;
const blank = (v) => v == null || String(v).trim() === '';
/** Şebeke anma gerilimi → en yüksek işletme gerilimi Um (kV): IEC 60038 serileri ve Türkiye'de kullanılan 6,3 / 10,5 / 15,8 / 31,5 / 34,5 kV */
const UM_OF = new Map([[3, 3.6], [3.3, 3.6], [6, 7.2], [6.3, 7.2], [6.6, 7.2], [10, 12], [10.5, 12], [11, 12], [15, 17.5], [15.8, 17.5], [20, 24], [22, 24], [30, 36], [31.5, 36], [33, 36], [34.5, 36], [35, 40.5]]);
/** IEC 60183 kablo anma gerilimi U → Um (kV) */
const UM_CABLE = new Map([[3, 3.6], [6, 7.2], [10, 12], [15, 17.5], [20, 24], [30, 36]]);
/** IEC 60502-2 Tablo 1: Um (kV) → en küçük U0 (kV), sınıf A ve B / sınıf C */
const U0_MIN = new Map([[7.2, { AB: 3.6, C: 6 }], [12, { AB: 6, C: 8.7 }], [17.5, { AB: 8.7, C: 12 }], [24, { AB: 12, C: 18 }], [36, { AB: 18, C: null }]]);
/** Bazı ülkelerde kullanılan yazılış → aynı kablonun standart U0 değeri (IEC 60502-2 4.1 Not 1: 3,5/6, 5,8/10, 11,5/20, 17,3/30 kV) */
const U0_ALT = new Map([[3.5, 3.6], [5.8, 6], [11.5, 12], [17.3, 18]]);
const ADIABATIC = { Cu: { K: 226, b: 234.5 }, Al: { K: 148, b: 228 } }, THETA_F = { XLPE: 250, XLPEF: 250, EPR: 250, HEPR: 250 };

/** Kablo faz başına empedansı (Ω/m): R1 işletmede θmax ve ekran kaybıyla, R20 20 °C d.a., X pozitif bileşen */
export function lineZ(cable, r) {
  const gmd = r.spacing * (r.formation === 'flat' ? 2 ** (1 / 3) : 1);
  return { R1: r.R * (1 + r.lambda1), R20: conductorRdc({ S: +cable.S, mat: cable.mat === 'Al' ? 'Al' : 'Cu', R20: cable.R20, theta: 20 }), X: 2 * Math.PI * r.f * (0.05 + 0.2 * Math.log((2 * gmd) / r.geom.dc)) * 1e-6 };
}

/**
 * Etüdün hat denetimleri: [{key: 'dU' | 'Ik' | 'class', ok: true | false | null, invalid?, text, clause, fix}]; ok null: kontrol edilemedi, neden text içinde.
 * s.sys: {len (m), cosfi, dUlim (%), U (kV), Um (kV), cat ('A' | 'B' | 'C'), Ik (kA, hat başı), tk (s)}; s.cable.Um (kV)
 */
export function lineChecks(s, r, T = t) {
  const y = s.sys || {}, c = s.cable, nf = (v, d = 2) => (+v).toLocaleString(numLocale(T === tOut ? getOutLang() : undefined), { maximumFractionDigits: d });
  const F = { len: [y.len, T(N_('Kablo uzunluğu')), 0, 2e5], cosfi: [y.cosfi, 'cos φ', 0, 1], dUlim: [y.dUlim, T(N_('Gerilim düşümü sınırı (%)')), 0, 100], U: [y.U, T(N_('Şebeke gerilimi U (kV)')), 0, 500], Um: [y.Um, T(N_('Şebekenin en yüksek gerilimi Um (kV)')), 0, 600], Ik: [y.Ik, T(N_('Hat başında I"k3 (kA)')), 0, 200], tk: [y.tk, T(N_('Arıza süresi tk (s)')), 0, 60], cUm: [c.Um, T(N_('Kablo Um (kV)')), 0, 600], I: [s.Iload, T(N_('Yük akımı (denetim)')), 0, 1e5] };
  const out = [];
  /** need: gereken alanlar; opt: boş bırakılabilen alanlar. Eksik ya da geçersiz alan varsa sonuç "kontrol edilemedi" */
  const add = (key, name, clause, need, opt, fn) => {
    const bad = alanDenetimi([...need, ...opt].filter((k) => !blank(F[k][0])).map((k) => [...F[k], { acik: true }]), T), miss = need.filter((k) => blank(F[k][0])).map((k) => F[k][1]);
    const q = bad.length ? { ok: null, invalid: true, text: bad.join('; ') } : miss.length ? { ok: null, text: T(N_('girilmedi: {list}'), { list: miss.join(', ') }), info: fn(miss) } : fn(miss);
    out.push({ clause, ...q, key, text: `${name}: ${q.ok == null ? `${T(N_('kontrol edilemedi'))} (${q.text})${q.info?.text ? `; ${q.info.text}` : ''}` : q.text}` });
  };
  const n = (k) => sayi(F[k][0]), Z = lineZ(c, r), has = (miss, ...ks) => !ks.some((k) => miss.includes(F[k][1]));
  add('dU', T(N_('Gerilim düşümü')), '', ['len', 'I', 'cosfi', 'U', 'dUlim'], [], (miss) => {
    if (!has(miss, 'len', 'I', 'cosfi', 'U')) return null;
    const cos = n('cosfi'), pct = (100 * RT3 * n('I') * n('len') * (Z.R1 * cos + Z.X * Math.sqrt(1 - cos * cos))) / (n('U') * 1000), lim = n('dUlim'), ok = lim == null ? null : pct <= lim + 1e-9;
    // R20 boşken direnç ρ/S'dir, gerçeğinden küçüktür: bulunan düşüm alt sınırdır
    if (ok && !(+c.R20 > 0)) return { ok: null, invalid: true, pct, text: T(N_('R20 girilmedi, %e ≥ {v}; gerçekte daha büyük olur'), { v: nf(pct) }) };
    return { ok, pct, text: `%e = ${nf(pct)}${lim == null ? '' : ` ${ok ? '≤' : '>'} ${nf(lim)}`} (${nf(n('len'), 0)} m, ${nf(n('I'), 0)} A)` };
  });
  add('Ik', T(N_('İletkenin kısa devre ısıl dayanımı')), 'IEC 60949', ['Ik', 'tk'], [], (miss) => {
    const parts = [];
    if (has(miss, 'Ik') && !blank(y.len) && !blank(y.U) && !alanDenetimi([F.len, F.U].map((x) => [...x, { acik: true }]), T).length) {
      const Zs = (C_MV * n('U') * 1000) / (RT3 * n('Ik') * 1000), Xs = Zs / Math.hypot(1, 0.1), end = (C_MV * n('U')) / (RT3 * Math.hypot(0.1 * Xs + Z.R20 * n('len'), Xs + Z.X * n('len')));
      parts.push(T(N_('hat sonunda I"k3 = {I} kA (şebekede R/X = 0,1 kabulü)'), { I: nf(end) }));
    }
    const tail = parts.length ? `; ${parts[0]}` : '';
    if (miss.length) return { text: parts.join('') };
    const m = ADIABATIC[c.mat === 'Al' ? 'Al' : 'Cu'], tf = THETA_F[c.ins || 'XLPE'], ti = Math.max(r.thetaMax, r.thetaIns), tk = n('tk');
    if (!tf) return { ok: null, text: T(N_('bu yalıtımın kısa devrede izin verilen sıcaklığı programda yok, üretici verisiyle denetleyin')) + tail };
    if (tk > 5) return { ok: null, text: T(N_('arıza süresi 5 s üstünde: adyabatik bağıntı geçerli değil')) + tail };
    if (!(ti < tf)) return { ok: null, text: T(N_('iletken sıcaklığı kısa devre sınırının üstünde')) + tail };
    const Ith = ithOf(n('Ik') * 1000, 1.02 + 0.98 * Math.exp(-0.3), tk, { f: r.f }), Smin = Math.sqrt(Ith * Ith * tk / (m.K * m.K * Math.log((tf + m.b) / (ti + m.b)))), ok = Smin <= +c.S + 1e-9;
    return { ok, Smin, text: `${T(N_('hat başındaki akımla (en büyük değer)'))}: Ith = ${nf(Ith / 1000)} kA, tk = ${nf(tk)} s → Smin = ${nf(Smin, 1)} mm² ${ok ? '≤' : '>'} S = ${nf(c.S, 1)} mm²; ${T(N_('ekranın toprak arızası dayanımı kontrol edilemedi'))}${tail}` };
  });
  add('class', T(N_('Gerilim sınıfı')), 'IEC 60183, IEC 60502-2', ['U'], ['Um', 'cUm'], (miss) => {
    if (miss.length) return null;
    const U = n('U'), U0 = +c.U0, U0s = U0_ALT.get(U0) ?? U0, Uc = sayi(c.U), umS = n('Um') ?? UM_OF.get(U), umC = n('cUm') ?? UM_CABLE.get(Uc), kabul = [];
    if (blank(y.Um) && umS != null) kabul.push(T(N_('şebeke Um = {v} kV anma geriliminden'), { v: nf(umS, 1) }));
    if (blank(c.Um) && umC != null) kabul.push(T(N_('kablo Um = {v} kV anma geriliminden'), { v: nf(umC, 1) }));
    const note = kabul.length ? ` (${kabul.join(', ')})` : '';
    if (umS != null && umS < U - 1e-9) return { ok: null, invalid: true, text: T(N_('şebekenin en yüksek gerilimi Um = {Um} kV, anma geriliminden ({U} kV) küçük'), { Um: nf(umS), U: nf(U) }) };
    if (umC != null && umC < (umS ?? U) - 1e-9) return { ok: false, text: T(N_('kablo Um = {a} kV < şebeke {b} kV'), { a: nf(umC, 1), b: `${umS == null ? 'U' : 'Um'} = ${nf(umS ?? U, 1)}` }) + note };
    if (umS == null) return { ok: null, text: T(N_('{U} kV şebekenin en yüksek gerilimi Um bilinmiyor, girin'), { U: nf(U) }) };
    if (umC == null) return { ok: null, text: T(N_('kablonun Um değeri bilinmiyor, girin')) };
    const q = U0_MIN.get(umS), cat = ['A', 'B', 'C'].includes(y.cat) ? y.cat : null, need = q && cat ? (cat === 'C' ? q.C : q.AB) : null;
    if (q && U0s < q.AB - 1e-9) return { ok: false, text: T(N_('U0 = {a} kV < {b} kV (Um = {Um} kV, sınıf A ve B için en küçük)'), { a: nf(U0, 1), b: nf(q.AB, 1), Um: nf(umS, 1) }) + note };
    if (!cat) return { ok: null, text: T(N_('şebekenin toprak arızası sınıfı (A, B, C) seçilmedi')) };
    if (need == null) return { ok: null, text: T(N_('Um = {Um} kV ve sınıf {cat} için IEC 60502-2 Tablo 1 değer vermez, üreticiye sorun'), { Um: nf(umS, 1), cat }) + note };
    if (U0s < need - 1e-9) return { ok: false, text: T(N_('U0 = {a} kV < {b} kV (Um = {Um} kV, sınıf {cat})'), { a: nf(U0, 1), b: nf(need, 1), Um: nf(umS, 1), cat }) + note };
    if (!(Uc >= U - 1e-9)) return { ok: null, text: T(N_('Um yeterli, ama kablonun anma gerilimi U = {a} kV şebekeninkinden ({b} kV) küçük: üreticinin onayı gerekir'), { a: Uc == null ? '?' : nf(Uc, 1), b: nf(U, 1) }) + note };
    return { ok: true, text: `U0/U(Um) = ${nf(U0, 1)}/${nf(Uc, 1)}(${nf(umC, 1)}) kV, ${T(N_('şebeke'))} ${nf(U, 1)} (${nf(umS, 1)}) kV, ${T(N_('sınıf {cat}'), { cat })}${note}` };
  });
  return out;
}
