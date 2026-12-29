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
import { i2tInRange, provenBound } from './gg.js';
import { decimalSep, getOutLang, t, tOut, N_, numIn } from '../i18n.js';

const SQ3 = Math.sqrt(3);
/** Adyabatik bağıntının (k·S/I)² geçerli olduğu açma süresi mi (IEC 60364-4-43 434.5.2: t ≤ 5 s) — TCC ve Hesap sekmesindeki ısıl dayanım hesabı aynı sınırı kullanır */
export const adiabaticOk = (ts) => +ts <= P.cable.tMaxAdiabatic * (1 + 1e-9);
const num = (v, d = null) => (v === '' || v == null || !isFinite(+v) ? d : +v);

/**
 * IEC 60364-4-43 Tablo 43A k değerleri [A·√s/mm²]: {key: {label, Cu, Al, CuGt300?, AlGt300?}}
 * (Al değeri olmayan yalıtımlarda null)
 */
export const K_TABLE = {
  PVC: { label: 'PVC (70 °C)', Cu: 115, Al: 76, CuGt300: 103, AlGt300: 68 },
  'PVC90': { label: 'PVC 90 °C', Cu: 100, Al: 66, CuGt300: 86, AlGt300: 57 },
  XLPE: { label: 'XLPE / EPR (90 °C)', Cu: 143, Al: 94 },
  RUBBER60: { label: t('Kauçuk 60 °C'), Cu: 141, Al: 93 },
  MI_PVC: { label: t('Mineral yalıtımlı, PVC kılıflı'), Cu: 115, Al: null },
  MI_BARE: { label: t('Mineral yalıtımlı, çıplak'), Cu: 135, Al: null },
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

/** Sayı metni; out: grafiğe / çizime yazılır (belgenin çıktı dili) */
const sepOf = (v, out) => String(v).replace('.', decimalSep(out ? getOutLang() : undefined));

/** Kablo hasar eğrisi: {k, kS, pts:[[I,t]], Iz?, valid: 't ≤ 5 s', label} — n paralel iletkenle S toplamı */
export function cableOverlay(c = {}, { out = false } = {}) {
  const n = num(c.n, 1); // 1,5 kablo yuvarlanıp 2 sayılmaz
  if (!Number.isInteger(n) || n < 1) return { error: t('{alan}: tam sayı olmalı (girilen "{v}")', { alan: t('Paralel kablo'), v: String(c.n) }), pts: [] };
  const S = num(c.S, 0) * n, mat = c.mat === 'Al' ? 'Al' : 'Cu';
  const k = num(c.k, null) ?? kValue({ mat, ins: c.ins, S: num(c.S, 0) });
  if (!(S > 0) || !(k > 0)) return { error: t('Kablo kesiti ve k değeri gerekli'), pts: [] };
  const kS = k * S, tMax = P.cable.tMaxAdiabatic;
  const Ia = kS / Math.sqrt(tMax), Ib = kS / Math.sqrt(1e-3);
  const pts = logspace(Ia, Ib, 40).map((I) => [I, (kS / I) ** 2]);
  return { kind: 'cable', k, kS, k2S2: kS * kS, pts, Iz: num(c.Iz, null), tMax, label: c.label || (out ? tOut : t)('Kablo {n}{S} mm² {mat} (k = {k})', { n: num(c.n, 1) > 1 ? `${num(c.n, 1)}×` : '', S: num(c.S, 0), mat, k }) };
}
/** Kablonun dayanım süresi (s) — t ≤ 5 s dışında null */
export const cableTime = (ov, I) => (ov?.kS > 0 && I > 0 ? (ov.kS / I) ** 2 : null);

/** Trafo kaplaması (AG tarafı akımları): Ir, ani akım noktası, IEC 60076-5 dayanım noktası ve I²t uzatması */
export function trafoOverlay(T = {}, { out = false } = {}) {
  const Sr = num(T.Sr, 0) * 1000, U = num(T.U, 400), uk = num(T.uk, 0);
  if (!(Sr > 0) || !(U > 0) || !(uk > 0)) return { error: t('Trafo Sr, U ve uk gerekli'), pts: [] };
  const Ir = Sr / (SQ3 * U);
  const Zt = (uk / 100) * U * U / Sr;
  const Zs = num(T.SkQ, 0) > 0 ? (U * U) / (num(T.SkQ) * 1e6) : 0;
  const Ith = U / (SQ3 * (Zt + Zs));
  if (!(num(T.tk, P.trafo.tk) > 0)) return { error: t('{ad}: sıfırdan büyük bir değer girin', { ad: t('Dayanım süresi [s]') }), pts: [] };
  const tk = num(T.tk, P.trafo.tk), kI = num(T.inrushK, P.trafo.inrushK), tI = num(T.inrushT, P.trafo.inrushT);
  const IaExt = Math.max(2 * Ir, Ith / Math.sqrt(1000 / tk));
  const pts = logspace(IaExt, Ith, 30).map((I) => [I, tk * (Ith / I) ** 2]);
  return {
    kind: 'trafo', Ir, Ith, tk, Zt, Zs, inrush: kI > 0 && tI > 0 ? { I: kI * Ir, t: tI, k: kI } : null, pts,
    label: T.label || (out ? tOut : t)('Trafo {Sr} kVA uk %{uk}', { Sr: num(T.Sr, 0), uk }),
  };
}

/** Motor yol alma eğrisi (basamak): In → Ist (tst) → tepe (tPeak) */
export function motorOverlay(m = {}, { out = false } = {}) {
  let In = num(m.In, null);
  // yazılmış 0 ya da eksi In yok sayılıp P'ye geçilmez; cos φ ve η 1'den büyük olamaz (akım olduğundan küçük çıkar)
  const oran = ['cos', 'eta'].find((k) => num(m[k], null) != null && !(num(m[k]) > 0 && num(m[k]) <= 1));
  if (In == null && !oran && num(m.P, 0) > 0) { const U = num(m.U, 400), cos = num(m.cos, 0.85), eta = num(m.eta, 0.9); In = (num(m.P) * 1000) / (SQ3 * U * cos * eta); }
  if (!(In > 0 && isFinite(In))) return { error: t('Motor In (ya da P) gerekli'), pts: [] };
  const kst = num(m.kst, P.motor.kst), tst = num(m.tst, P.motor.tst), pk = num(m.peakK, P.motor.peakK), tpk = num(m.tPeak, P.motor.tPeak);
  // boş alan ön ayarı kullanır; yazılmış 0 ya da eksi değer 0 A'de denetim demektir, "uygun" kanıtı olamaz
  const bad = [['Ist/In', kst], [t('Yol alma süresi [s]'), tst], [t('Tepe/Ist (kabul)'), pk], [t('Tepe süresi [s]'), tpk]].filter(([, v]) => !(v > 0)).map(([n]) => n);
  if (bad.length) return { error: t('{ad}: sıfırdan büyük bir değer girin', { ad: bad.join(', ') }), pts: [] };
  const Ist = kst * In, Ipk = pk * Ist;
  const pts = [[In, 1e4], [In, tst], [Ist, tst], [Ist, tpk], [Ipk, tpk], [Ipk, 1e-3]];
  return { kind: 'motor', In, Ist, Ipk, tst, tpk, pts, label: m.label || `Motor In ${sepOf(+In.toFixed(1), out)} A, Ist ${sepOf(kst, out)}·In / ${sepOf(tst, out)} s` };
}

/** Ik dikey çizgileri (A): [{I, label, key}] */
export function ikLines({ Ikmax = null, Ikmin = null, extra = [] } = {}) {
  const out = [];
  const fmt = (I) => (I >= 1000 ? `${sepOf(+(I / 1000).toFixed(2), true)} kA` : `${Math.round(I)} A`);
  if (num(Ikmax, 0) > 0) out.push({ key: 'max', I: +Ikmax, label: `${tOut('Ik maks')} ${fmt(+Ikmax)}` });
  if (num(Ikmin, 0) > 0) out.push({ key: 'min', I: +Ikmin, label: `${tOut('Ik min')} ${fmt(+Ikmin)}` });
  for (const e of extra || []) if (num(e.I, 0) > 0) out.push({ key: e.key || 'x', I: +e.I, label: e.label || fmt(+e.I) });
  return out;
}

/** Pano hesap sonucundan (panel.js computeProject → pano) Ik değerleri: maks = I"k3, min = I"k1min (faz-PE) */
export function ikFromPanelResult(r) {
  if (!r) return { Ikmax: null, Ikmin: null };
  const Ik3 = num(r.Ik3, 0) > 0 ? r.Ik3 * 1000 : r.IkUnk ? null : num(r.sc?.Ik3, null);
  // pano cetveliyle aynı akım: r.Ik = Ik3 ile U0/Ze'nin büyüğü
  return { Ikmax: Ik3 > 0 ? Math.max(Ik3, num(r.Ik, 0)) : num(r.Ik, null), Ikmin: num(r.Ik1min, null) > 0 ? r.Ik1min : null };
}

// ---------------------------------------------------------------- kontroller

/** Akım aralığı ters: Ik min > Ik maks (değerler yer değiştirmiş ya da birimi yanlış); hiçbir karşılaştırma yapılmaz */
export const rangeBad = (lo, hi) => +lo > 0 && +hi > 0 && +lo > +hi * (1 + 1e-9);
export const rangeText = (lo, hi, T = t) => T(N_('Ik min ({min} A), Ik maks ({max} A) değerinden büyük; değerleri ve birimlerini denetleyin'), { min: Math.round(lo), max: Math.round(hi) });
const tS = (v) => (v == null ? '—' : isFinite(v) ? `${+v.toPrecision(3)} s` : t('açmıyor'));

/**
 * Kablo koruma kontrolü: aşırı yük (I2 ≤ 1,45·Iz, In ≤ Iz) ve kısa devre (koruyucu en geç açma ≤ (kS/I)², [Ikmin, Ikmax]).
 * 0,1 s altında süre karşılaştırması yerine I²t (letThrough.i2t ≤ k²S²) gerekir; veri yoksa 'unchecked'.
 */
export function cableCheck(model, ov, { Ikmin = null, Ikmax = null, In = null, Un = null } = {}) {
  const out = [];
  if (!model?.ok || !ov || ov.error) return out;
  if (ov.Iz > 0) {
    const dv = model.dev?.device || {}, isFuse = model.model === 'FUSE';
    const gg = isFuse && dv.fuseClass !== 'aM' ? ggConventional(dv.In) : null;
    if (isFuse && dv.fuseClass === 'aM') {
      out.push({ key: 'I2', status: 'bad', text: t('Aşırı yük: aM sigorta yalnız kısa devre korumasıdır, I2 tanımsız — aşırı yük koruması ayrıca sağlanmalı (IEC 60364-4-43 433.1)') });
    } else {
      // I2: gG sigortada geleneksel erime akımı If (IEC 60269-1 Tablo 2); diğerlerinde en geç alma akımı (MCB 1,45·In, TM / ETU 1,30·Ir)
      const I2 = gg ? gg.IfA : model.pickHi, why = gg ? ` (If = ${String(gg.If).replace('.', decimalSep())}·In, ${gg.ref})` : '';
      out.push({ key: 'I2', status: I2 <= 1.45 * ov.Iz * (1 + 1e-9) ? 'ok' : 'bad', text: t('Aşırı yük: I2 = {I2} A{why} {op} 1,45·Iz = {lim} A (IEC 60364-4-43 433.1)', { I2: numIn(t, +I2.toFixed(1)), why, op: I2 <= 1.45 * ov.Iz ? '≤' : '>', lim: numIn(t, +(1.45 * ov.Iz).toFixed(1)) }) });
    }
    if (In > 0) out.push({ key: 'In', status: In <= ov.Iz * (1 + 1e-9) ? 'ok' : 'bad', text: t('Aşırı yük: In/Ir = {In} A {op} Iz = {Iz} A', { In: numIn(t, +(+In).toFixed(1)), op: In <= ov.Iz ? '≤' : '>', Iz: numIn(t, ov.Iz) }) });
  }
  if (rangeBad(Ikmin, Ikmax)) { out.push({ key: 'Ik', status: 'unchecked', text: rangeText(Ikmin, Ikmax) }); return out; }
  const pts = [];
  if (Ikmin > 0) pts.push(['Ik min', +Ikmin]);
  if (Ikmax > 0) pts.push(['Ik maks', +Ikmax]);
  for (const [nm, I] of pts) {
    const tt = model.tmax(I), tc = cableTime(ov, I);
    if (!isFinite(tt)) { out.push({ key: nm, status: 'bad', text: t('{name} = {I} A: koruyucu açmıyor (kablo {tc} dayanır)', { name: nm, I: Math.round(I), tc: tS(tc) }) }); continue; }
    if (tt < 0.1) {
      const i2t = i2tInRange(model.dev, I, Un), ub = i2t == null ? provenBound(model, I, { Un }).bound ?? null : null;
      if (ub != null && ub <= ov.k2S2) out.push({ key: nm, status: 'ok', text: `${nm} = ${Math.round(I)} A: I²t ≤ ${Math.round(ub)} ≤ k²S² = ${Math.round(ov.k2S2)} A²s` });
      else if (i2t == null) out.push({ key: nm, status: 'unchecked', text: t('{name} = {I} A: açma < 0,1 s — I²t ≤ k²S² = {k2S2} A²s üretici I²t verisiyle doğrulanmalı', { name: nm, I: Math.round(I), k2S2: Math.round(ov.k2S2) }) });
      else out.push({ key: nm, status: i2t <= ov.k2S2 ? 'ok' : 'bad', text: `${nm} = ${Math.round(I)} A: I²t = ${Math.round(i2t)} ${i2t <= ov.k2S2 ? '≤' : '>'} k²S² = ${Math.round(ov.k2S2)} A²s` });
      continue;
    }
    // 5 s'den uzun açmada (kS/I)² dayanım süresi değildir; kablo sınırına ilk 5 s içinde ulaşıyorsa sonuç yine kesindir
    if (!adiabaticOk(tt) && !(tc != null && adiabaticOk(tc))) {
      out.push({ key: nm, status: 'unchecked', long: true, text: t('{name} = {I} A: en geç açma {t} > {lim} s, adyabatik bağıntı geçerli değil — kontrol edilemedi. Bu akımda kabloyu aşırı yük koruması korumalıdır: In ≤ Iz ve I2 ≤ 1,45·Iz (IEC 60364-4-43 433.1)', { name: nm, I: Math.round(I), t: tS(tt), lim: P.cable.tMaxAdiabatic }) });
      continue;
    }
    const ok = tc != null && tt <= tc * (1 + 1e-9);
    out.push({ key: nm, status: ok ? 'ok' : 'bad', text: t('{name} = {I} A: en geç açma {t} {op} kablo dayanımı (kS/I)² = {tc}{note}', { name: nm, I: Math.round(I), t: tS(tt), op: ok ? '≤' : '>', tc: adiabaticOk(tc) ? tS(tc) : `> ${P.cable.tMaxAdiabatic} s`, note: '' }) });
  }
  return out;
}
/** Trafo koruma kontrolü: ani akımda açmama (tmin > t_ani) ve dayanım noktasında açma (tmax ≤ tk) */
export function trafoCheck(model, ov) {
  if (!model?.ok || !ov || ov.error) return [];
  const out = [];
  if (ov.inrush) { const ti = model.tmin(ov.inrush.I); out.push({ key: 'inrush', status: ti > ov.inrush.t ? 'ok' : 'bad', text: t('Ani akım {I} A / {ts} s: en erken açma {t} {op} {ts} s (proje kabulü noktası)', { I: Math.round(ov.inrush.I), ts: ov.inrush.t, t: tS(ti), op: ti > ov.inrush.t ? '>' : '≤' }) }); }
  const t2 = model.tmax(ov.Ith);
  out.push({ key: 'withstand', status: t2 <= ov.tk ? 'ok' : 'bad', text: t('Dayanım {I} A / {tk} s (IEC 60076-5): en geç açma {t} {op} {tk} s', { I: Math.round(ov.Ith), tk: ov.tk, t: tS(t2), op: t2 <= ov.tk ? '≤' : '>' }) });
  return out;
}

/** Motor yol alma kontrolü: Ist'te tmin > tst, tepe akımda tmin > tPeak */
export function motorCheck(model, ov) {
  if (!model?.ok || !ov || ov.error) return [];
  const t1 = model.tmin(ov.Ist), t2 = model.tmin(ov.Ipk);
  return [
    { key: 'start', status: t1 > ov.tst ? 'ok' : 'bad', text: t('Yol alma {I} A / {ts} s: en erken açma {t} {op} {ts} s', { I: Math.round(ov.Ist), ts: ov.tst, t: tS(t1), op: t1 > ov.tst ? '>' : '≤' }) },
    { key: 'peak', status: t2 > ov.tpk ? 'ok' : 'bad', text: t('Tepe {I} A / {ts} s: en erken açma {t} {op} {ts} s (proje kabulü)', { I: Math.round(ov.Ipk), ts: ov.tpk, t: tS(t2), op: t2 > ov.tpk ? '>' : '≤' }) },
  ];
}
