// TCC kaplamaları (DOM'suz): kablo hasar eğrisi, trafo ani akım ve dayanım, motor yol alma eğrisi, Ik dikey çizgileri.
//
// Kablo — IEC 60364-4-43:2008 madde 434.5.2: t = (k·S / I)², t ≤ 5 s için geçerli (adyabatik ısınma); k değerleri Tablo 43A
//   (iletken malzemesi ve yalıtımına göre, ilk ve son sıcaklıktan türetilmiş). Aşırı yük: madde 433.1, Ib ≤ In ≤ Iz ve I2 ≤ 1,45·Iz.
//   Çok kısa sürelerde (t < 0,1 s, asimetri önemli) koruyucunun I²t değeri k²S² ile karşılaştırılmalıdır (üretici verisi).
// Trafo — IEC 60076-5:2006 madde 4.1.2–4.1.3: kısa devre dayanım akımı I = U/(√3·(Zt+Zs)), süre 2 s (aksi belirtilmedikçe).
//   Dayanım noktasından daha uzun sürelere I²t sabit uzatma ve mıknatıslanma ani akımı (k·Ir, ~0,1 s) proje kabulüdür.
// Motor — yol alma akımı Ist = kst·In, süre tst; ilk periyotlardaki asimetrik tepe ~peakK·Ist (tPeak) proje kabulüdür.
//   Koruyucunun en erken açma eğrisi bu eğrinin sağında / üstünde kalmalıdır (istenmeyen açma yok).
import P from '../../data/tcc/tolerance-presets.json' with { type: 'json' };
import { logspace } from './envelope.js';
import { ggConventional } from './fuse.js';

const SQ3 = Math.sqrt(3);
const num = (v, d = null) => (v === '' || v == null || !isFinite(+v) ? d : +v);

/**
 * IEC 60364-4-43 Tablo 43A k değerleri [A·√s/mm²]: {key: {label, Cu, Al, CuGt300?, AlGt300?}}
 * (Al değeri olmayan yalıtımlarda null)
 */
export const K_TABLE = {
  PVC: { label: 'PVC (70 °C)', Cu: 115, Al: 76, CuGt300: 103, AlGt300: 68 },
  'PVC90': { label: 'PVC 90 °C', Cu: 100, Al: 66, CuGt300: 86, AlGt300: 57 },
  XLPE: { label: 'XLPE / EPR (90 °C)', Cu: 143, Al: 94 },
  RUBBER60: { label: 'Kauçuk 60 °C', Cu: 141, Al: 93 },
  MI_PVC: { label: 'Mineral yalıtımlı, PVC kılıflı', Cu: 115, Al: null },
  MI_BARE: { label: 'Mineral yalıtımlı, çıplak', Cu: 135, Al: null },
};
export const INS_KEYS = Object.keys(K_TABLE);

/** k değeri; insulation adı (NYY/N2XH… gibi kablo adından da kestirilir) */
export function kValue({ mat = 'Cu', ins = 'PVC', S = 0 } = {}) {
  const key = insKey(ins);
  const row = K_TABLE[key];
  const big = +S > 300;
  const v = mat === 'Al' ? (big && row.AlGt300 ? row.AlGt300 : row.Al) : big && row.CuGt300 ? row.CuGt300 : row.Cu;
  return v == null ? null : v;
}
/** Yalıtım anahtarı: doğrudan anahtar ya da kablo tip adı (N2XH, NA2XY → XLPE; H07RN → kauçuk; diğerleri PVC) */
export function insKey(ins) {
  const s = String(ins || '').toUpperCase();
  if (K_TABLE[s]) return s;
  if (/2X|XLPE|EPR/.test(s)) return 'XLPE';
  if (/RN|RUBBER|KAUÇUK|KAUCUK/.test(s)) return 'RUBBER60';
  return 'PVC';
}

/** Kablo hasar eğrisi: {k, kS, pts:[[I,t]], Iz?, valid: 't ≤ 5 s', label} — n paralel iletkenle S toplamı */
export function cableOverlay(c = {}) {
  const S = num(c.S, 0) * Math.max(1, Math.round(num(c.n, 1))), mat = c.mat === 'Al' ? 'Al' : 'Cu';
  const k = num(c.k, null) ?? kValue({ mat, ins: c.ins, S: num(c.S, 0) });
  if (!(S > 0) || !(k > 0)) return { error: 'Kablo kesiti ve k değeri gerekli', pts: [] };
  const kS = k * S, tMax = P.cable.tMaxAdiabatic;
  const Ia = kS / Math.sqrt(tMax), Ib = kS / Math.sqrt(1e-3);
  const pts = logspace(Ia, Ib, 40).map((I) => [I, (kS / I) ** 2]);
  return { kind: 'cable', k, kS, k2S2: kS * kS, pts, Iz: num(c.Iz, null), tMax, label: c.label || `Kablo ${num(c.n, 1) > 1 ? `${num(c.n, 1)}×` : ''}${num(c.S, 0)} mm² ${mat} (k = ${k})` };
}
/** Kablonun dayanım süresi (s) — t ≤ 5 s dışında null */
export const cableTime = (ov, I) => (ov?.kS > 0 && I > 0 ? (ov.kS / I) ** 2 : null);

/** Trafo kaplaması (AG tarafı akımları): Ir, ani akım noktası, IEC 60076-5 dayanım noktası ve I²t uzatması */
export function trafoOverlay(t = {}) {
  const Sr = num(t.Sr, 0) * 1000, U = num(t.U, 400), uk = num(t.uk, 0);
  if (!(Sr > 0) || !(U > 0) || !(uk > 0)) return { error: 'Trafo Sr, U ve uk gerekli', pts: [] };
  const Ir = Sr / (SQ3 * U);
  const Zt = (uk / 100) * U * U / Sr;
  const Zs = num(t.SkQ, 0) > 0 ? (U * U) / (num(t.SkQ) * 1e6) : 0;
  const Ith = U / (SQ3 * (Zt + Zs));
  const tk = num(t.tk, P.trafo.tk), kI = num(t.inrushK, P.trafo.inrushK), tI = num(t.inrushT, P.trafo.inrushT);
  const IaExt = Math.max(2 * Ir, Ith / Math.sqrt(1000 / tk));
  const pts = logspace(IaExt, Ith, 30).map((I) => [I, tk * (Ith / I) ** 2]);
  return {
    kind: 'trafo', Ir, Ith, tk, Zt, Zs, inrush: kI > 0 && tI > 0 ? { I: kI * Ir, t: tI, k: kI } : null, pts,
    label: t.label || `Trafo ${num(t.Sr, 0)} kVA uk %${uk}`,
  };
}

/** Motor yol alma eğrisi (basamak): In → Ist (tst) → tepe (tPeak) */
export function motorOverlay(m = {}) {
  let In = num(m.In, null);
  if (!(In > 0) && num(m.P, 0) > 0) { const U = num(m.U, 400), cos = num(m.cos, 0.85), eta = num(m.eta, 0.9); In = (num(m.P) * 1000) / (SQ3 * U * cos * eta); }
  if (!(In > 0)) return { error: 'Motor In (ya da P) gerekli', pts: [] };
  const kst = num(m.kst, P.motor.kst), tst = num(m.tst, P.motor.tst), pk = num(m.peakK, P.motor.peakK), tpk = num(m.tPeak, P.motor.tPeak);
  const Ist = kst * In, Ipk = pk * Ist;
  const pts = [[In, 1e4], [In, tst], [Ist, tst], [Ist, tpk], [Ipk, tpk], [Ipk, 1e-3]];
  return { kind: 'motor', In, Ist, Ipk, tst, tpk, pts, label: m.label || `Motor In ${+In.toFixed(1)} A, Ist ${kst}·In / ${tst} s` };
}

/** Ik dikey çizgileri (A): [{I, label, key}] */
export function ikLines({ Ikmax = null, Ikmin = null, extra = [] } = {}) {
  const out = [];
  const fmt = (I) => (I >= 1000 ? `${+(I / 1000).toFixed(2)} kA` : `${Math.round(I)} A`);
  if (num(Ikmax, 0) > 0) out.push({ key: 'max', I: +Ikmax, label: `Ik maks ${fmt(+Ikmax)}` });
  if (num(Ikmin, 0) > 0) out.push({ key: 'min', I: +Ikmin, label: `Ik min ${fmt(+Ikmin)}` });
  for (const e of extra || []) if (num(e.I, 0) > 0) out.push({ key: e.key || 'x', I: +e.I, label: e.label || fmt(+e.I) });
  return out;
}

/** Pano hesap sonucundan (panel.js computeProject → pano) Ik değerleri: maks = I"k3, min = I"k1min (faz-PE) */
export function ikFromPanelResult(r) {
  if (!r) return { Ikmax: null, Ikmin: null };
  const Ik3 = num(r.Ik3, 0) > 0 ? r.Ik3 * 1000 : num(r.sc?.Ik3, null);
  return { Ikmax: Ik3 > 0 ? Ik3 : num(r.Ik, null), Ikmin: num(r.Ik1min, null) > 0 ? r.Ik1min : null };
}

// ---------------------------------------------------------------- kontroller

const tS = (t) => (t == null ? '—' : isFinite(t) ? `${+t.toPrecision(3)} s` : 'açmıyor');

/**
 * Kablo koruma kontrolü: aşırı yük (I2 ≤ 1,45·Iz, In ≤ Iz) ve kısa devre (koruyucu en geç açma ≤ (kS/I)², [Ikmin, Ikmax]).
 * 0,1 s altında süre karşılaştırması yerine I²t (letThrough.i2t ≤ k²S²) gerekir; veri yoksa 'unchecked'.
 */
export function cableCheck(model, ov, { Ikmin = null, Ikmax = null, In = null } = {}) {
  const out = [];
  if (!model?.ok || !ov || ov.error) return out;
  if (ov.Iz > 0) {
    const dv = model.dev?.device || {}, isFuse = model.model === 'FUSE';
    const gg = isFuse && dv.fuseClass !== 'aM' ? ggConventional(dv.In) : null;
    if (isFuse && dv.fuseClass === 'aM') {
      out.push({ key: 'I2', status: 'bad', text: 'Aşırı yük: aM sigorta yalnız kısa devre korumasıdır, I2 tanımsız — aşırı yük koruması ayrıca sağlanmalı (IEC 60364-4-43 433.1)' });
    } else {
      // I2: gG sigortada geleneksel erime akımı If (IEC 60269-1 Tablo 2); diğerlerinde en geç alma akımı (MCB 1,45·In, TM / ETU 1,30·Ir)
      const I2 = gg ? gg.IfA : model.pickHi, why = gg ? ` (If = ${String(gg.If).replace('.', ',')}·In, ${gg.ref})` : '';
      out.push({ key: 'I2', status: I2 <= 1.45 * ov.Iz * (1 + 1e-9) ? 'ok' : 'bad', text: `Aşırı yük: I2 = ${+I2.toFixed(1)} A${why} ${I2 <= 1.45 * ov.Iz ? '≤' : '>'} 1,45·Iz = ${+(1.45 * ov.Iz).toFixed(1)} A (IEC 60364-4-43 433.1)` });
    }
    if (In > 0) out.push({ key: 'In', status: In <= ov.Iz * (1 + 1e-9) ? 'ok' : 'bad', text: `Aşırı yük: In/Ir = ${+(+In).toFixed(1)} A ${In <= ov.Iz ? '≤' : '>'} Iz = ${ov.Iz} A` });
  }
  const pts = [];
  if (Ikmin > 0) pts.push(['Ik min', +Ikmin]);
  if (Ikmax > 0) pts.push(['Ik maks', +Ikmax]);
  for (const [nm, I] of pts) {
    const t = model.tmax(I), tc = cableTime(ov, I);
    if (!isFinite(t)) { out.push({ key: nm, status: 'bad', text: `${nm} = ${Math.round(I)} A: koruyucu açmıyor (kablo ${tS(tc)} dayanır)` }); continue; }
    if (t < 0.1) {
      const i2t = i2tFrom(model.dev, I);
      if (i2t == null) out.push({ key: nm, status: 'unchecked', text: `${nm} = ${Math.round(I)} A: açma < 0,1 s — I²t ≤ k²S² = ${Math.round(ov.k2S2)} A²s üretici I²t verisiyle doğrulanmalı` });
      else out.push({ key: nm, status: i2t <= ov.k2S2 ? 'ok' : 'bad', text: `${nm} = ${Math.round(I)} A: I²t = ${Math.round(i2t)} ${i2t <= ov.k2S2 ? '≤' : '>'} k²S² = ${Math.round(ov.k2S2)} A²s` });
      continue;
    }
    const ok = tc != null && t <= tc * (1 + 1e-9);
    out.push({ key: nm, status: ok ? 'ok' : 'bad', text: `${nm} = ${Math.round(I)} A: en geç açma ${tS(t)} ${ok ? '≤' : '>'} kablo dayanımı (kS/I)² = ${tS(tc)}${tc > P.cable.tMaxAdiabatic ? ' (t > 5 s: adyabatik bağıntı geçerli değil, aşırı yük koşuluna bakın)' : ''}` });
  }
  return out;
}
function i2tFrom(dev, I) {
  const pts = dev?.letThrough?.i2t;
  if (!Array.isArray(pts) || !pts.length) return null;
  const S = [...pts].sort((a, b) => a[0] - b[0]);
  if (I <= S[0][0]) return S[0][1];
  for (let i = 1; i < S.length; i++) if (I <= S[i][0]) { const [x0, y0] = S[i - 1], [x1, y1] = S[i]; const f = Math.log(I / x0) / Math.log(x1 / x0); return Math.exp(Math.log(y0) + f * Math.log(y1 / y0)); }
  return S[S.length - 1][1];
}

/** Trafo koruma kontrolü: ani akımda açmama (tmin > t_ani) ve dayanım noktasında açma (tmax ≤ tk) */
export function trafoCheck(model, ov) {
  if (!model?.ok || !ov || ov.error) return [];
  const out = [];
  if (ov.inrush) { const t = model.tmin(ov.inrush.I); out.push({ key: 'inrush', status: t > ov.inrush.t ? 'ok' : 'bad', text: `Ani akım ${Math.round(ov.inrush.I)} A / ${ov.inrush.t} s: en erken açma ${tS(t)} ${t > ov.inrush.t ? '>' : '≤'} ${ov.inrush.t} s (proje kabulü noktası)` }); }
  const t2 = model.tmax(ov.Ith);
  out.push({ key: 'withstand', status: t2 <= ov.tk ? 'ok' : 'bad', text: `Dayanım ${Math.round(ov.Ith)} A / ${ov.tk} s (IEC 60076-5): en geç açma ${tS(t2)} ${t2 <= ov.tk ? '≤' : '>'} ${ov.tk} s` });
  return out;
}

/** Motor yol alma kontrolü: Ist'te tmin > tst, tepe akımda tmin > tPeak */
export function motorCheck(model, ov) {
  if (!model?.ok || !ov || ov.error) return [];
  const t1 = model.tmin(ov.Ist), t2 = model.tmin(ov.Ipk);
  return [
    { key: 'start', status: t1 > ov.tst ? 'ok' : 'bad', text: `Yol alma ${Math.round(ov.Ist)} A / ${ov.tst} s: en erken açma ${tS(t1)} ${t1 > ov.tst ? '>' : '≤'} ${ov.tst} s` },
    { key: 'peak', status: t2 > ov.tpk ? 'ok' : 'bad', text: `Tepe ${Math.round(ov.Ipk)} A / ${ov.tpk} s: en erken açma ${tS(t2)} ${t2 > ov.tpk ? '>' : '≤'} ${ov.tpk} s (proje kabulü)` },
  ];
}
