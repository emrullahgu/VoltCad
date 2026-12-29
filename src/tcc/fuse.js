// Sigorta (gG / aM) ve nokta tablosu cihazları (DOM'suz).
//
// Dağıtılan veri yalnız IEC 60269-1 Tablo 2'deki gG geleneksel akım ve süreleridir (Inf: geleneksel erimeme akımı,
// If: geleneksel erime akımı, katları In'e göre). Zaman–akım eğrisi ve kapı (gate) değerleri KULLANICI verisidir:
// üretici eğrisi / sayısallaştırılmış eğri (WebPlotDigitizer CSV) ya da IEC 60269-2'den ekipçe sayısallaştırılan
// kapı tablosu içe aktarılır. aM sigortalar yalnız kısa devre korumasıdır (aşırı yük bölgesi tanımsız).
import P from '../../data/tcc/tolerance-presets.json' with { type: 'json' };
import { curveFn, shiftI } from './envelope.js';
import { decimalSep, t } from '../i18n.js';

/**
 * IEC 60269-1 Tablo 2 — gG sigorta bağlantıları için geleneksel süre ve akımlar (In aralığına göre).
 * {range: In aralığı, Inf, If (×In), t (s)} — aralık seçimi ggConventional içindedir.
 */
export const GG_CONVENTIONAL = [
  { range: 'In ≤ 4 A', Inf: 1.5, If: 2.1, t: 3600 },
  { range: '4 A < In < 16 A', Inf: 1.5, If: 1.9, t: 3600 },
  { range: '16 A ≤ In ≤ 63 A', Inf: 1.25, If: 1.6, t: 3600 },
  { range: '63 A < In ≤ 160 A', Inf: 1.25, If: 1.6, t: 7200 },
  { range: '160 A < In ≤ 400 A', Inf: 1.25, If: 1.6, t: 10800 },
  { range: 'In > 400 A', Inf: 1.25, If: 1.6, t: 14400 },
];

/** In için gG geleneksel değerleri: {Inf, If, t, InfA, IfA} | null */
export function ggConventional(In) {
  const I = +In;
  if (!(I > 0)) return null;
  let row;
  if (I <= 4) row = GG_CONVENTIONAL[0];
  else if (I < 16) row = GG_CONVENTIONAL[1];
  else if (I <= 63) row = GG_CONVENTIONAL[2];
  else if (I <= 160) row = GG_CONVENTIONAL[3];
  else if (I <= 400) row = GG_CONVENTIONAL[4];
  else row = GG_CONVENTIONAL[5];
  return { Inf: row.Inf, If: row.If, t: row.t, InfA: row.Inf * I, IfA: row.If * I, ref: 'IEC 60269-1 Tablo 2' }; // standart atfı: çevrilmez
}

const toA = (pts, scale) => (Array.isArray(pts) ? pts.filter((p) => Array.isArray(p) && p.length >= 2).map(([I, t]) => [+I * scale, +t]) : []);

let gates = null; // gg.js fuseLimits (gg.js bu modülü içe aktarır)
export const setFuseGates = (fn) => { gates = fn; };
/** Nokta dizisi akımla azalan süre veriyor mu? (uyarı için) */
export function monotoneIssues(pts) {
  const P2 = [...pts].sort((a, b) => a[0] - b[0]);
  const bad = [];
  for (let i = 1; i < P2.length; i++) if (P2[i][1] > P2[i - 1][1] * (1 + 1e-9)) bad.push(P2[i]);
  return bad;
}

/**
 * Nokta tablosu (sigorta ya da kullanıcı eğrisi) açma modeli.
 * curves.min: erime öncesi / en erken; curves.max: toplam kesme / en geç. Yalnız biri varsa diğeri akım toleransıyla türetilir.
 * Son noktanın ötesi I²t sabit kabulüyle uzatılır (kısa sürelerde adyabatik bölge).
 */
export function pointsModel(dev) {
  const d = dev.device || {}, In = +d.In || 0;
  const cv = dev.curves || {};
  const scale = cv.unit === 'xIn' ? In : 1;
  const mn = toA(cv.min, scale), mx = toA(cv.max, scale);
  const isFuse = dev.parametric?.model === 'FUSE';
  const tolKey = isFuse ? 'F' : 'P';
  const tol = dev.parametric?.tol?.[tolKey] || (isFuse ? P.fuse.tol.F : P.points.tol.P);
  const out = { errors: [], warnings: [], notes: [], basis: dev.source?.type === 'digitised' ? t('sayısallaştırılmış eğri') : t('kullanıcı / üretici eğrisi'), breaks: [], handles: [] };
  if (cv.unit === 'xIn' && !(In > 0)) out.errors.push(t('Eğri In katı olarak verilmiş: In gerekli'));
  if (!mn.length && !mx.length) {
    const std = isFuse && d.fuseClass === 'gG' && gates?.(In, d.fuseSys); // çiftler standart sınır değerleriyle değerlendirilir: hata değil, bilgi
    if (std) out.std = true;
    if (std) out.basis = t('IEC 60269 sınır değerleri');
    out.errors.push(std ? t('Eğri girilmedi: seçicilik IEC 60269 gG sınır değerleriyle değerlendirilir, eğri çizilmez') : isFuse ? t('Sigorta eğrisi yok: üretici ya da sayısallaştırılmış nokta tablosu girin (hazır sigorta eğrisi dağıtılmaz)') : t('Nokta tablosu boş'));
    out.tmin = () => Infinity; out.tmax = () => Infinity;
    return out;
  }
  if (mn.length < 2 && mx.length < 2) out.warnings.push(t('Eğride tek nokta var — en az 2 nokta girin (tek nokta I²t sabit uzatmayla eğri sayılır)'));
  if (cv.unit !== 'xIn' && In > 0 && Math.max(...[...mn, ...mx].map((p) => p[0])) < In) out.warnings.push(t('Tüm noktalar In = {In} A altında — birim ×In olabilir', { In }));
  for (const [nm, p] of [[t('en erken'), mn], [t('en geç'), mx]]) if (p.length && monotoneIssues(p).length) out.warnings.push(t('{which} eğrisinde süre akımla artıyor ({n} nokta) — veriyi denetleyin', { which: nm, n: monotoneIssues(p).length }));
  if (mn.length && mx.length) { out.tmin = curveFn(mn, { beyond: 'i2t' }); out.tmax = curveFn(mx, { beyond: 'i2t' }); }
  else if (mx.length) { out.tmax = curveFn(mx, { beyond: 'i2t' }); out.tmin = shiftI(out.tmax, 1 + tol[0]); out.notes.push(t('en erken eğri, en geç eğrinin akımda %{pct} kaydırılmasıyla türetildi (proje kabulü)', { pct: Math.round(-tol[0] * 100) })); }
  else { out.tmin = curveFn(mn, { beyond: 'i2t' }); out.tmax = shiftI(out.tmin, 1 + tol[1]); out.notes.push(t('en geç eğri, en erken eğrinin akımda %{pct} kaydırılmasıyla türetildi (proje kabulü)', { pct: Math.round(tol[1] * 100) })); }
  const all = [...mn, ...mx].map((p) => p[0]);
  out.pickLo = Math.min(...(mn.length ? mn : mx).map((p) => p[0])) * (mn.length ? 1 : 1 + tol[0]);
  out.pickHi = Math.min(...(mx.length ? mx : mn).map((p) => p[0])) * (mx.length ? 1 : 1 + tol[1]);
  out.dataMaxI = Math.max(...all) * (mx.length ? 1 : 1 + tol[1]);
  out.notes.push(t('Son veri noktasının ötesi I²t sabit kabulüyle uzatıldı'));
  if (isFuse) {
    const cls = d.fuseClass || 'gG';
    if (cls === 'aM') out.notes.push(t('aM sigorta: yalnız kısa devre koruması (aşırı yük bölgesi tanımsız) — kablo aşırı yük koruması ayrıca sağlanmalı'));
    if (cls === 'gG' && In > 0) {
      const chk = checkConventional(out, In);
      for (const c of chk) if (c.status === 'bad') out.warnings.push(c.text);
    }
  }
  return out;
}

/** gG geleneksel nokta kontrolü (model: {tmin, tmax}): Inf'te t_erime ≥ t_g, If'te t_kesme ≤ t_g */
export function checkConventional(model, In) {
  const c = ggConventional(In);
  if (!c) return [];
  const t1 = model.tmin(c.InfA), t2 = model.tmax(c.IfA);
  return [
    { key: 'Inf', I: c.InfA, t: c.t, status: t1 >= c.t * (1 - 1e-6) ? 'ok' : 'bad', text: t('Inf = {k}·In = {I} A\'de {h} sa içinde erimemeli ({ref}); eğri {curve}', { k: trN(c.Inf), I: trN(+c.InfA.toFixed(1)), h: c.t / 3600, ref: c.ref, curve: fmtT(t1) }) },
    { key: 'If', I: c.IfA, t: c.t, status: t2 <= c.t * (1 + 1e-6) ? 'ok' : 'bad', text: t('If = {k}·In = {I} A\'de {h} sa içinde erimeli ({ref}); eğri {curve}', { k: trN(c.If), I: trN(+c.IfA.toFixed(1)), h: c.t / 3600, ref: c.ref, curve: fmtT(t2) }) },
  ];
}
const fmtT = (s) => (isFinite(s) ? `${trN(+s.toPrecision(3))} s` : t('açmıyor'));
const trN = (v) => String(v).replace('.', decimalSep());

/**
 * Kapı (gate) kontrolü — kapı tablosu kullanıcı verisidir ({In, Imin10, Imax5, Imin01, Imax01} A).
 * Imin(10 s): erime öncesi süre ≥ 10 s · Imax(5 s): kesme ≤ 5 s · Imin(0,1 s): erime öncesi ≥ 0,1 s · Imax(0,1 s): kesme ≤ 0,1 s
 */
export function checkGates(model, gate) {
  if (!gate) return [];
  const out = [];
  const add = (key, I, tReq, side) => {
    if (!(+I > 0)) return;
    const tv = side === 'min' ? model.tmin(+I) : model.tmax(+I);
    const ok = side === 'min' ? tv >= tReq * (1 - 1e-6) : tv <= tReq * (1 + 1e-6);
    const p = { key, I: trN(+I), t: trN(tReq), curve: fmtT(tv) };
    out.push({ key, I: +I, t: tReq, status: ok ? 'ok' : 'bad', text: side === 'min' ? t('{key}: {I} A\'de erime öncesi süre ≥ {t} s gerekli, eğri {curve}', p) : t('{key}: {I} A\'de kesme süresi ≤ {t} s gerekli, eğri {curve}', p) });
  };
  add('Imin(10 s)', gate.Imin10, 10, 'min');
  add('Imax(5 s)', gate.Imax5, 5, 'max');
  add('Imin(0,1 s)', gate.Imin01, 0.1, 'min');
  add('Imax(0,1 s)', gate.Imax01, 0.1, 'max');
  return out;
}

/** Kapı tablosunda In satırı (tam eşleşme) */
export const gateFor = (gates, In) => (gates || []).find((g) => Math.abs(+g.In - +In) < 1e-6) || null;

/** I²t dizisinden (I → A²s) Ik'deki değer (log-log ara değer, ötesi son değer) */
export function i2tAt(pts, I) {
  if (!Array.isArray(pts) || !pts.length) return null;
  const S = [...pts].filter((p) => p[0] > 0 && p[1] > 0).sort((a, b) => a[0] - b[0]);
  if (!S.length) return null;
  if (I <= S[0][0]) return S[0][1];
  if (I >= S[S.length - 1][0]) return S[S.length - 1][1];
  for (let i = 1; i < S.length; i++) if (I <= S[i][0]) {
    const [x0, y0] = S[i - 1], [x1, y1] = S[i];
    const f = (Math.log(I) - Math.log(x0)) / (Math.log(x1) - Math.log(x0));
    return Math.exp(Math.log(y0) + f * (Math.log(y1) - Math.log(y0)));
  }
  return null;
}

/**
 * Sigorta–sigorta seçiciliği (kısa süreli bölge): alt sigortanın toplam I²t'si üst sigortanın erime öncesi I²t'sinden küçük olmalı.
 * Veriler kullanıcıdan (letThrough.i2t toplam, letThrough.i2tPre erime öncesi). Yoksa gG için 1,6:1 anma akımı oranı kabulü bildirilir.
 */
export function fuseFuseI2t(up, down, Ik) {
  const pre = i2tAt(up?.letThrough?.i2tPre, Ik), tot = i2tAt(down?.letThrough?.i2t, Ik);
  if (pre != null && tot != null) return { basis: 'I²t', ok: tot < pre, pre, tot, text: t('I²t: alt toplam {tot} A²s {op} üst erime öncesi {pre} A²s', { tot: Math.round(tot), op: tot < pre ? '<' : '≥', pre: Math.round(pre) }) };
  const a = +up?.device?.In, b = +down?.device?.In;
  if ((up?.device?.fuseClass || 'gG') === 'gG' && (down?.device?.fuseClass || 'gG') === 'gG' && a > 0 && b > 0) {
    const r = a / b, need = P.fuse.ratioGG;
    return { basis: 'oran', ok: r >= need - 1e-9, ratio: r, text: t('gG anma akımı oranı {ratio} {op} {need} (yaygın kabul; üretici I²t verisiyle doğrulayın)', { ratio: trN(+r.toFixed(2)), op: r >= need - 1e-9 ? '≥' : '<', need: trN(need) }) };
  }
  return null;
}
