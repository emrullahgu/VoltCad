// OG/AG koruma rölesi koordinasyonu (DOM'suz hesap çekirdeği).
//
// Ters zamanlı (bağımlı zaman) eğriler — IEC 60255-151:2009 madde 4.4.1.3:
//   denklem (1): t(G) = TMS · [ k / ((G/GS)^α − 1) + c ]          (GT ≤ G ≤ GD)
//   denklem (2): G > GD için t(G) = TMS · [ k / ((GD/GS)^α − 1) + c ] (bağımlı zaman GD'de biter)
//   Etkin aralık 2·GS … GD; GD ≥ 20·GS (üretici beyanı); GS ≤ GT ≤ 1,3·GS (üretici beyanı).
// Sabitler: IEC eğrileri ve IEEE eğrileri IEC 60255-151 Ek A'daki altı eğri (A–F); IEEE sabitleri IEEE C37.112-1996
// Tablo 1 ile aynıdır (A = k, B = c, p = α). C37.112-1996 denklem (2) çarpansızdır: Tablo 1 sabitleri zaman kadranı
// aralığının ortasındaki eğriyi (Ek A: 5 numaralı kadran) tanımlar ve A, B kadranla orantılı değişir (madde 4.3) → TD = 5 ≙ TMS = 1.
// LTI (k = 120, α = 1) IEC 60255-151 Ek A'da yoktur; IEC 60255-3 / BS 142 eğrisi olarak üretici kılavuzlarında verilir
// (ABB REJ 527: normal aralık 2…7 × ayar).
//
// Trafo kısa devre ısıl dayanımı — IEC 60076-5:2006 madde 4.1.2–4.1.3:
//   I = U / (√3·(Zt + Zs)),  Zt = zt·Ur²/(100·Sr),  Zs = Us²/S ;  süre 2 s (aksi belirtilmedikçe)
// Dyn (üçgen / topraklı yıldız) trafoda AG arızasının OG hat akımı — çarpan, AYNI TÜR AG arıza akımının (dönüştürme
// oranıyla OG'ye indirgenmiş) değerine uygulanır (AG 3 faz arızası tabanında değil):
//   3 faz 1,0 · faz-faz 2/√3 ≈ 1,15 (bir fazda; AG faz-faz akımı = (√3/2)·Ik3 olduğundan OG'de en büyük hat akımı = Ik3 indirgenmiş)
//   · faz-toprak 1/√3 ≈ 0,58 (iki fazda) — türetme: simetrili bileşenler, üçgen sargıda sıfır bileşen dolaşır; S&C Data Bulletin 240-110 Tablo III,
//   Basler "Transformer Protection Application Guide" 10.3. Üçgen sargı sıfır bileşen akımını hatta geçirmez: OG toprak kademesi AG toprak arızasını görmez.
import { inkOn } from './chartink.js';
import { band } from './selectivity.js';
import { fuseLimits, fuseEnvelope, mcbEnvelope } from './tcc/gg.js';
import { projectShortCircuit } from './sc60909.js';
import { computeProject } from './panel.js';
import { alanDenetimi } from './karar.js';
import { t, tOut, N_, numLocale, getLang, getOutLang, decimalSep } from './i18n.js';
import { pctOut } from './i18nout.js';

// Hesap iletileri (hata, uyarı, kademe adı, değerlendirilemedi nedeni, trafo kontrol etiketi) hem diyalogda hem PDF
// raporunda gösterilir: N_ ile işaretlenir, L() o anki dilde çevirir — varsayılan arayüz dili (t); rapor
// inOutLang(() => coordinate(st)) ile belge çıktı dilinde (tOut) üretir. Tablolar (CURVES etiketi/kaynağı,
// FAULT_LABEL) Türkçe kaynak tutar; kullanıldığı yerde t() (diyalog) ya da tOut() (rapor) ile çevrilir.
let T = t;
const L = (msg, params) => T(msg, params);
/** fn'i çıktı dilinde (tOut) çalıştır: içinde üretilen hesap iletileri belgeye yazılacak dilde olur */
export function inOutLang(fn) {
  const prev = T;
  T = tOut;
  try { return fn(); } finally { T = prev; }
}

export const SQ3 = Math.sqrt(3);

/** Eğri sabitleri. rlo/rhi: eğrinin etkin (tanımlı) G/GS aralığı */
export const CURVES = {
  'IEC-SI': { label: N_('IEC normal ters (SI)'), k: 0.14, a: 0.02, c: 0, fam: 'IEC', src: 'IEC 60255-151 Ek A' },
  'IEC-VI': { label: N_('IEC çok ters (VI)'), k: 13.5, a: 1, c: 0, fam: 'IEC', src: 'IEC 60255-151 Ek A' },
  'IEC-EI': { label: N_('IEC aşırı ters (EI)'), k: 80, a: 2, c: 0, fam: 'IEC', src: 'IEC 60255-151 Ek A' },
  'IEC-LTI': { label: N_('Uzun süreli ters (LTI)'), k: 120, a: 1, c: 0, fam: 'IEC', src: N_('IEC 60255-3 / BS 142 (60255-151 Ek A dışında)'), rhi: 7 },
  'IEEE-MI': { label: N_('IEEE orta ters (MI)'), k: 0.0515, a: 0.02, c: 0.114, fam: 'IEEE', src: 'IEEE C37.112-1996 Tablo 1 = IEC 60255-151 Ek A' },
  'IEEE-VI': { label: N_('IEEE çok ters (VI)'), k: 19.61, a: 2, c: 0.491, fam: 'IEEE', src: 'IEEE C37.112-1996 Tablo 1 = IEC 60255-151 Ek A' },
  'IEEE-EI': { label: N_('IEEE aşırı ters (EI)'), k: 28.2, a: 2, c: 0.1217, fam: 'IEEE', src: 'IEEE C37.112-1996 Tablo 1 = IEC 60255-151 Ek A' },
  USER: { label: N_('Üretici sabitleri (k, α, c girdisi)'), user: true, fam: 'USER', src: N_('kullanıcı / üretici kılavuzu') },
};
export const CURVE_KEYS = Object.keys(CURVES);
/** IEC 60255-151 etkin aralığın alt sınırı (2·GS) ve en küçük GD (20·GS) */
export const RANGE_LO = 2, GD_MIN = 20;
/** Dyn trafo: AG arıza türüne göre OG hat akımı çarpanı (en büyük faz) */
export const DYN_FACTOR = { '3F': 1, '2F': 2 / SQ3, '1F': 1 / SQ3 };
export const FAULT_LABEL = { '3F': N_('3 faz'), '2F': N_('faz-faz'), '1F': N_('faz-toprak') };

const num = (v) => (v === '' || v == null ? NaN : +v);
const pos = (v) => num(v) > 0;
/** Yazılmış ama kullanılamayan değer (0, eksi, sayı değil): boş alan gibi öntanımlıya dönmez */
const off = (v) => v != null && v !== '' && !pos(v);

/** Kademenin eğri sabitleri (USER: kullanıcı girdisi) */
export function curveOf(st) {
  const cv = CURVES[st?.curve] || CURVES['IEC-SI'];
  if (!cv.user) return cv;
  return { ...cv, k: num(st.k), a: num(st.a), c: num(st.c) || 0 };
}

/** TMS = 1 için bağıntı değeri: k / (M^α − 1) + c   (M > 1) */
export function baseTime(cv, M) {
  if (!(M > 1)) return Infinity;
  return cv.k / (M ** cv.a - 1) + cv.c;
}

/** Etkin zaman çarpanı: TMS (IEC 60255-151) veya TD/5 (C37.112-1996: Tablo 1 = 5 numaralı kadran) */
export function effMult(st) {
  const v = num(st.tms);
  return st.mul === 'TD' ? v / 5 : v;
}

/**
 * IEC 60255-151 denklem (1)/(2). M = G/GS. M < GT/GS → açmaz (∞). M > GD/GS → t = t(GD).
 * @returns {number} s
 */
export function idmtTime(cv, M, mult = 1, { gt = 1, gd = Infinity } = {}) {
  if (!(M >= gt) || !(M > 1)) return Infinity;
  const m = gd > 1 && M > gd ? gd : M;
  return mult * baseTime(cv, m);
}

// ---------------------------------------------------------------- cihazlar
/** Röle kademelerinin birincil akım ayarı (A): setMode 'sec' → Is_sek · CTp/CTs */
export function primaryA(dev, Is, group = 'ph') {
  if (dev.setMode !== 'sec') return num(Is);
  const ct = group === 'e' && pos(dev.ect?.p) && pos(dev.ect?.s) ? dev.ect : dev.ct;
  return pos(ct?.p) && pos(ct?.s) ? num(Is) * num(ct.p) / num(ct.s) : NaN;
}

const STAGE_NAMES = { ph: { I1: 'I>', I2: 'I>>', I3: 'I>>>' }, e: { I1: 'I0>', I2: 'I0>>' } };

/** GT/Is ve GD/Is: boş alan öntanımlıdır (1 ve 20), yazılmış olanaksız değer öntanımlıya dönmez. GD ≤ Is olamaz: bağımlı zaman eğrisi I/Is > 1'de tanımlıdır */
export const gtGdHata = (s, T = t, ad = '') => alanDenetimi([[s.gt, `${ad}GT/Is`, 0, 10, { acik: true, bos: true }], [s.gd, `${ad}GD/Is`, 1, 1000, { acik: true, bos: true }]], T);

/** Rölenin etkin kademeleri (normalleştirilmiş), girdi hataları ve ayar aralığı dışındaki çarpanlar (range: {over, text}) */
export function relayStages(dev) {
  const out = [], errors = [], warns = [], range = [];
  for (const g of ['ph', 'e']) {
    for (const [key, name] of Object.entries(STAGE_NAMES[g])) {
      const s = dev[g]?.[key];
      if (!s?.on) continue;
      const Ip = primaryA(dev, s.Is, g);
      if (!(Ip > 0)) { errors.push(dev.setMode === 'sec' ? L(N_('{dev}: {stage} akım ayarı veya AT oranı geçersiz'), { dev: dev.name, stage: name }) : L(N_('{dev}: {stage} akım ayarı geçersiz'), { dev: dev.name, stage: name })); continue; }
      const idmt = key === 'I1' && s.mode === 'idmt';
      const st = { group: g, key, name, Ip, idmt };
      if (idmt) {
        const cv = curveOf(s);
        if (!(cv.k > 0) || !(cv.a > 0) || !(cv.c >= 0)) { errors.push(L(N_('{dev}: {stage} eğri sabitleri geçersiz'), { dev: dev.name, stage: name })); continue; }
        const mult = effMult(s);
        if (!(mult > 0)) { errors.push(L(N_('{dev}: {stage} {mul} > 0 olmalı'), { dev: dev.name, stage: name, mul: s.mul === 'TD' ? 'TD' : 'TMS' })); continue; }
        const sinirHata = gtGdHata(s, T, `${dev.name}: ${name} `);
        if (sinirHata.length) { errors.push(...sinirHata); continue; }
        // rölenin bildirilen aralığı dışındaki çarpan röleye verilemez: kademe hesaba girer ama sonuç onay sayılmaz (deviceTime)
        const v = num(s.tms), over = num(dev.tmsMax) > 0 && v > num(dev.tmsMax) + 1e-9;
        if (over || (num(dev.tmsMin) > 0 && v < num(dev.tmsMin) - 1e-9)) range.push({ over, text: L(N_('{dev}: {stage} {mul} = {v} rölenin ayar aralığı dışında ({min} … {max})'), { dev: dev.name, stage: name, mul: s.mul === 'TD' ? 'TD' : 'TMS', v: fmtL(v, 3), min: fmtL(num(dev.tmsMin), 3), max: fmtL(num(dev.tmsMax), 3) }) });
        const gt = pos(s.gt) ? num(s.gt) : 1;
        const gd = pos(s.gd) ? num(s.gd) : GD_MIN;
        if (gt < 1 || gt > 1.3) warns.push(`${dev.name}: ${name} GT/GS = ${gt} — IEC 60255-151: GS ≤ GT ≤ 1,3·GS`);
        if (gd < GD_MIN) warns.push(L(N_('{dev}: {stage} GD/GS = {gd} < 20 — IEC 60255-151\'e göre GD en az 20·GS'), { dev: dev.name, stage: name, gd }));
        Object.assign(st, { cv, curve: s.curve, mult, tms: num(s.tms), mul: s.mul === 'TD' ? 'TD' : 'TMS', gt, gd, rlo: RANGE_LO, rhi: Math.min(cv.rhi || Infinity, gd) });
      } else {
        const tv = num(s.t);
        if (!(tv >= 0)) { errors.push(L(N_('{dev}: {stage} süre ayarı geçersiz'), { dev: dev.name, stage: name })); continue; }
        st.t = tv;
      }
      out.push(st);
    }
  }
  return { stages: out, errors, warns, range };
}

/** Kademe süresi (s; ∞ = çalışmaz) ve aralık bilgisi */
export function stageTime(st, I) {
  if (!(I > 0)) return { t: Infinity };
  if (!st.idmt) return { t: I >= st.Ip ? st.t : Infinity, M: I / st.Ip };
  const M = I / st.Ip;
  const t = idmtTime(st.cv, M, st.mult, { gt: st.gt, gd: st.gd });
  return { t, M, out: isFinite(t) && (M < st.rlo - 1e-9 || M > st.rhi + 1e-9) };
}

/** Röle açma süresi: faz kademeleri faz akımıyla, toprak kademeleri artık akımla (3I0) — en kısa süre */
export function relayTime(dev, Iph, Ie = 0, stages = relayStages(dev).stages) {
  let best = { t: Infinity, stage: null };
  for (const st of stages) {
    const r = stageTime(st, st.group === 'e' ? Ie : Iph);
    if (r.t < best.t) best = { ...r, stage: st.name };
  }
  return best;
}

/** "I t" satırlarından nokta tablosu (ondalık virgül desteklenir), akıma göre sıralı */
export function parsePoints(text) {
  const pts = [], errors = [];
  String(text || '').split(/\r\n|\r|\n/).forEach((ln, i) => {
    const s = ln.trim();
    if (!s || s.startsWith('#')) return;
    let tok = /[;\t ]/.test(s) ? s.split(/[;\t ]+/).filter(Boolean).map((x) => x.replace(',', '.')) : s.split(',');
    tok = tok.map((x) => x.trim());
    const I = +tok[0], tt = +tok[1];
    if (tok.length < 2 || !(I > 0) || !(tt > 0)) { errors.push(L(N_('satır {n}: "{s}" okunamadı (I [A]; t [s])'), { n: i + 1, s })); return; }
    pts.push([I, tt]);
  });
  pts.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < pts.length; i++) if (pts[i][0] === pts[i - 1][0]) errors.push(L(N_('aynı akım iki kez: {i} A'), { i: pts[i][0] }));
  for (let i = 1; i < pts.length; i++) if (pts[i][1] > pts[i - 1][1] + 1e-12) { errors.push(L(N_('akım arttıkça süre azalmalı (ters zamanlı eğri)'))); break; }
  return { pts, errors };
}
export const pointsText = (pts) => (pts || []).map(([I, t]) => `${I}; ${t}`).join('\n');

/**
 * Log-log doğrusal enterpolasyon. I < ilk nokta → ∞ (eğri aralığında çalışmaz); I > son nokta → null (tanımsız).
 */
export function interpLogLog(pts, I) {
  if (!pts?.length || !(I > 0)) return null;
  if (I < pts[0][0]) return Infinity;
  const n = pts.length;
  if (I > pts[n - 1][0] * (1 + 1e-12)) return null;
  if (n === 1) return pts[0][1];
  for (let i = 1; i < n; i++) {
    const [I0, t0] = pts[i - 1], [I1, t1] = pts[i];
    if (I <= I1 * (1 + 1e-12)) {
      const f = Math.log(I / I0) / Math.log(I1 / I0);
      return Math.exp(Math.log(t0) + f * (Math.log(t1) - Math.log(t0)));
    }
  }
  return pts[n - 1][1];
}

/** Nokta tablolu cihazın eğrileri: tmax (toplam açma / en geç), tmin (en erken; yoksa tmax) */
export function pointsCurves(dev) {
  const a = parsePoints(dev.ptsMax), b = parsePoints(dev.ptsMin);
  const max = a.pts.length >= 2 ? a.pts : null, min = b.pts.length >= 2 ? b.pts : null;
  const errors = [...a.errors.map((e) => L(N_('{dev} (toplam açma): {msg}'), { dev: dev.name, msg: e })), ...b.errors.map((e) => L(N_('{dev} (en erken): {msg}'), { dev: dev.name, msg: e }))];
  if (!max && !min) errors.push(!a.pts.length && !b.pts.length && !errors.length ? dev.kind === 'fuse' && num(dev.U) > 0 && num(dev.U) <= 1 && !(num(dev.In) > 0) ? L(N_('{dev}: eğri girilmedi; üreticinin I; t noktalarını ya da gG sigortanın In değerini girin'), { dev: dev.name }) : L(N_('{dev}: eğri girilmedi (programda hazır sigorta eğrisi yoktur; üreticinin I; t noktalarını girin)'), { dev: dev.name }) : L(N_('{dev}: en az 2 noktalı eğri girin'), { dev: dev.name }));
  return { max: max || min, min: min || max, errors };
}

const hi = (pts) => pts[pts.length - 1][0];

const LIMIT_LATE = (dev) => L(N_('{dev}: süre standart sınır değeridir, gerçek süre bilinmiyor — üretici eğrisini girin'), { dev: dev.name });
/** Eğrisi girilmemiş AG (≤ 1 kV) gG sigortanın standart süre sınırları (src/tcc/gg.js); In girilmemişse ya da sınırı yoksa null */
export function fuseStd(dev) {
  if (dev.kind !== 'fuse' || !(num(dev.In) > 0) || !(num(dev.U) > 0 && num(dev.U) <= 1) || String(dev.ptsMax || '').trim() || String(dev.ptsMin || '').trim()) return null;
  const lim = fuseLimits(num(dev.In));
  return lim && fuseEnvelope(num(dev.In), lim);
}

/**
 * Cihazın verilen faz / artık akımda açma süresi.
 * role 'down': en geç açma (alt cihaz), role 'up': en erken açma (üst cihaz).
 * @returns {{t:number|null, stage?:string, reason?:string, out?:boolean, M?:number, gap?:string, late?:string}} t null: değerlendirilemez;
 *   gap: veri eksik, süre iyimser yönde (üst cihaz daha erken, alt cihaz daha geç açabilir) — sonuç "uygun" kanıtı olamaz;
 *   late: veri eksik, alt cihaz daha erken açabilir — sonuç "uygun değil" kanıtı olamaz
 *   sinir: sigortalı çift — otomatik sigortanın standart noktaları arasında eğri biçimi kabul edilmez
 *   alt: süre bir sınır değerse öteki ucu (üstte en geç, altta en erken); "uygun değil" ancak o uçla da yetmiyorsa kesindir
 */
export function deviceTime(dev, Iph, Ie, role, sinir = false) {
  if (dev.kind === 'relay') {
    const { stages, errors, range } = relayStages(dev);
    if (!stages.length) return { t: null, reason: errors[0] || L(N_('{dev}: etkin kademe yok'), { dev: dev.name }) };
    const r = relayTime(dev, Iph, Ie, stages); // atlanan kademe röleyi yalnız erken açtırır: üst cihazda iyimser (gap), alt cihazda kötümser (late)
    const out = errors.length ? { ...r, [role === 'up' ? 'gap' : 'late']: errors[0] } : { ...r };
    // aralık dışı çarpan: hiçbir yönde onay değildir; gerçek ayar sonucu iyileştirebilecekse aykırılık da kesin değildir
    for (const x of range) { out.gap ??= x.text; if (x.over === (role !== 'up')) out.late ??= x.text; }
    return out;
  }
  const env = fuseStd(dev);
  if (env) {
    const lo = env.lo(Iph), up = env.hi(Iph), late = LIMIT_LATE(dev);
    if (role === 'up' && !(lo > 0)) return { t: null, reason: L(N_('{dev}: standart sınır değerleri 0,1 s altında süre vermez — üretici eğrisini girin ya da çifti TCC penceresinde I²t ile değerlendirin'), { dev: dev.name }) };
    return { t: role === 'up' ? lo : up, alt: role === 'up' ? up : lo, late, stage: L(N_('IEC 60269 sınırı')) };
  }
  if (dev.kind === 'fuse') {
    const c = pointsCurves(dev);
    const pts = role === 'up' ? c.min : c.max;
    if (!pts) return { t: null, reason: c.errors[0] || L(N_('eğri yok')) };
    const tt = interpLogLog(pts, Iph);
    if (tt == null) return { t: null, reason: L(N_('akım ({i} A) eğri aralığı dışında (son nokta {last} A)'), { i: Math.round(Iph), last: hi(pts) }) };
    const own = role === 'up' ? 'ptsMin' : 'ptsMax', gap = parsePoints(dev[own]).pts.length < 2 ? (role === 'up' ? L(N_('{dev}: en erken (küçük erime) eğrisi girilmedi'), { dev: dev.name }) : L(N_('{dev}: toplam açma eğrisi girilmedi'), { dev: dev.name })) : c.errors[0];
    return { ...(gap ? { gap } : {}), t: tt, stage: role === 'up' ? (dev.ptsMin ? L(N_('en erken')) : L(N_('eğri'))) : L(N_('toplam açma')) };
  }
  if (dev.kind === 'lvcb') return lvcbTime(dev, Iph, role, sinir);
  return { t: null, reason: L(N_('koruma cihazı değil')) };
}

/** AG kesici (selectivity.js IEC 60898-1 / 60947-2 standart noktaları) */
export function lvcbTime(dev, I, role, sinir = false) {
  const d = dev.type === 'MCCB' ? { kind: 'MCCB', In: num(dev.In), Ii: num(dev.Ii) } : { kind: 'MCB', curve: dev.curve || 'C', In: num(dev.In) };
  if (!(d.In > 0)) return { t: null, reason: L(N_('{dev}: In geçersiz'), { dev: dev.name }) };
  if (d.kind === 'MCCB' && !(d.Ii > 0)) return { t: null, reason: L(N_('{dev}: Ii geçersiz'), { dev: dev.name }) };
  const b = band(d);
  if (b.mccb) {
    if (role === 'up') return I >= b.magLo ? { t: 0, stage: L(N_('ani (≥ 0,8·Ii)')) } : { t: null, reason: L(N_('MCCB ısıl bölgesi üreticiye özgü — üretici eğrisini "nokta tablosu" cihazıyla girin')) };
    if (I >= b.magHi) return pos(dev.tb) ? { t: num(dev.tb), stage: L(N_('ani (≥ 1,2·Ii)')) } : { t: null, reason: L(N_('MCCB ani bölge en büyük açma süresi (üretici verisi) girilmedi')) };
    return { t: null, reason: L(N_('MCCB ısıl bölgesi üreticiye özgü — üretici eğrisini "nokta tablosu" cihazıyla girin')) };
  }
  const env = sinir && I >= b.thLo && mcbEnvelope(d.In, b.magLo, b.magHi), late = LIMIT_LATE(dev);
  if (role === 'up') {
    if (I < b.thLo) return { t: Infinity };
    if (env) return { t: I >= b.magLo ? 0 : env.lo(I), alt: env.hi(I), late, stage: I >= b.magLo ? L(N_('ani (alt sınır)')) : L(N_('ısıl (en erken)')) };
    if (I >= b.magLo) return { t: 0, stage: L(N_('ani (alt sınır)')) };
    return { t: interpLogLog(b.lo.slice(0, 3), I), stage: L(N_('ısıl (en erken)')) };
  }
  if (I < b.thHi) return { t: Infinity };
  if (I >= b.magHi) return { t: 0.1, stage: L(N_('ani (t < 0,1 s)')) };
  if (env) return { t: env.hi(I), alt: I > b.magLo ? 0 : env.lo(I), late, stage: L(N_('ısıl (en geç)')) };
  return { t: interpLogLog(b.hi.slice(0, 3), I), stage: L(N_('ısıl (en geç)')) };
}

// ---------------------------------------------------------------- trafo
/** IEC 60076-5:2006 4.1.2: I = U/(√3·(Zt+Zs)); Sr kVA, U kV, uk %, SkQ MVA (boş: sonsuz şebeke) */
export function trafoCalc(tr) {
  const Sr = num(tr.Sr) / 1000, U1 = num(tr.U1), U2 = num(tr.U2), uk = num(tr.uk);
  if (!(Sr > 0) || !(U1 > 0) || !(U2 > 0) || !(uk > 0)) return null;
  const Zt = (uk * U1 * U1) / (100 * Sr);
  const Zs = pos(tr.SkQ) ? (U1 * U1) / num(tr.SkQ) : off(tr.SkQ) ? NaN : 0;
  const Ith1 = (U1 / (SQ3 * (Zt + Zs))) * 1000;
  const Ir1 = (Sr * 1000) / (SQ3 * U1), Ir2 = (Sr * 1000) / (SQ3 * U2);
  const kI = pos(tr.inrushK) ? num(tr.inrushK) : NaN, tI = pos(tr.inrushT) ? num(tr.inrushT) : NaN;
  const tk = pos(tr.tk) ? num(tr.tk) : off(tr.tk) ? NaN : 2;
  return {
    Sr, U1, U2, uk, Zt, Zs, Ir1, Ir2, Ith1, Ith2: (Ith1 * U1) / U2, tk, ratioZs: Zs / Zt,
    inrush: kI > 0 && tI > 0 ? { I: kI * Ir1, t: tI, k: kI } : null,
    dyn: tr.conn === 'Dyn',
  };
}

// ---------------------------------------------------------------- koordinasyon
export const isProt = (d) => d && (d.kind === 'relay' || d.kind === 'fuse' || d.kind === 'lvcb');
const sameU = (a, b) => Math.abs(num(a) - num(b)) <= 1e-6 * Math.max(Math.abs(num(a)), Math.abs(num(b)), 1e-9);

/** Ardışık koruma cihazı çiftleri (liste kaynaktan yüke sıralı; trafo kayıtları gerilim değişimini belirtir) */
export function devicePairs(devices) {
  const out = [];
  let prev = null, between = [];
  for (const d of devices) {
    if (d.kind === 'trafo') { if (prev) between.push(d); continue; }
    if (!isProt(d)) continue;
    if (prev) {
      let conn = 'none';
      if (!sameU(prev.U, d.U)) {
        const tr = between.find((t) => sameU(t.U1, prev.U) && sameU(t.U2, d.U));
        conn = tr?.conn === 'Dyn' ? 'Dyn' : 'other';
      }
      out.push({ up: prev, down: d, conn, trafo: between[0] || null });
    }
    prev = d; between = [];
  }
  return out;
}

/** Alt cihaz konumundaki arızanın üst cihaza yansıması: {Iph, Ie} veya null (bağlantı katsayısı tanımsız) */
export function seenByUp(F, I, Udown, Uup, conn) {
  const r = num(Udown) / num(Uup);
  if (conn === 'none') return { Iph: I, Ie: F === '1F' ? I : 0 };
  if (conn === 'Dyn') return { Iph: I * r * DYN_FACTOR[F], Ie: 0 };
  return F === '3F' ? { Iph: I * r, Ie: 0 } : null;
}

/**
 * Ik maks kaynakları: projeden / çalışmanın kendi trafosundan alınabilen en büyük arıza akımları.
 * Pano akımı pano cetvelindekidir (ağdaki ikinci trafo dahil); elle girilmiş Ik3 yerine zincir değeri verilir.
 * @returns {{key: string, kind: 'bus'|'pano'|'trafo', name: string, I: number, U: number}[]} I [A], U [kV]
 */
export function ikSources(st, project = null) {
  const out = [], list = project?.list || [];
  try {
    const sc = project?.source && projectShortCircuit(project.source, list);
    if (sc?.source?.bus) {
      const U = sc.source.Un / 1000; // pano projesinin AG anma gerilimi
      out.push({ key: 'bus', kind: 'bus', name: '', I: sc.source.bus.Ik3, U });
      const res = computeProject(list, project.source);
      for (const pn of list) { const r = res.get(pn.name); if (r?.sc && !r.IkUnk) out.push({ key: `pano:${pn.name}`, kind: 'pano', name: pn.name, I: r.IkNet > 0 ? r.IkNet * 1000 : r.sc.Ik3, U }); }
    }
  } catch { /* zincir hesaplanamadı */ }
  for (const d of st?.devices || []) if (d.kind === 'trafo') { const c = trafoCalc(d); if (c) out.push({ key: `trafo:${d.id}`, kind: 'trafo', name: d.name, I: c.Ith2, U: c.U2 }); }
  return out.filter((s) => s.I > 0 && isFinite(s.I));
}
/** Ik maks elle girilmeyip bir kaynağa bağlı mı */
export const isLinked = (pin) => /^(bus$|pano:|trafo:)/.test(pin?.src || '');
/** Seçili kaynağın güncel akımı (kopya bayatlar); kaynak yoksa srcMiss: Ik maks değerlendirilemez */
function resolvePin(pin, U, sources) {
  if (!isLinked(pin)) return pin;
  const s = sources.find((x) => x.key === pin.src && sameU(x.U, U));
  return { ...pin, Imax: s ? Math.round(s.I) : '', srcMiss: !s };
}

/** Çift için arıza durumları (kullanıcı girdileri) */
export function pairCases(p = {}) {
  const out = [];
  if (p.srcMiss) out.push({ key: 'max', label: L(N_('Ik maks')), F: '3F', I: NaN });
  if (pos(p.Imax)) out.push({ key: 'max', label: L(N_('Ik maks')), F: '3F', I: num(p.Imax) });
  // boş bırakılabilen akım yazılmış ama olanaksızsa durum atlanmaz: çift onaylanmaz
  const add = (key, label, F, v) => { if (!pos(v) && !off(v)) return; const bad = alanDenetimi([[v, `${label} [A]`, 0, 1e7, { acik: true }]], T)[0]; out.push({ key, label, F, I: bad ? NaN : num(v), ...(bad ? { bad } : {}) }); };
  add('min', L(N_('Ik min')), p.IminType === '3F' ? '3F' : '2F', p.Imin);
  add('e', L(N_('Ik1 (toprak)')), '1F', p.Ie);
  const mx = out.find((c) => c.key === 'max'), mn = out.find((c) => c.key === 'min');
  if (mx?.I > 0 && mn?.I > mx.I * 1.001) mn.bad = L(N_('Ik min, Ik maks değerinden büyük olamaz'));
  return out;
}

/**
 * Bir çiftin koordinasyonu: her arıza durumunda Δt = t_üst − t_alt ≥ CTI
 * above: üst cihazın yukarısındaki çiftler (en yakın önce); bu çift açmıyorsa arızayı onların üst cihazı kesebilir
 * @returns {{cases:object[], ok:boolean|null}}
 */
export function coordinatePair(pair, pin, cti, above = []) {
  const cases = [], sinir = pair.up.kind === 'fuse' || pair.down.kind === 'fuse';
  for (const c of pairCases(pin)) {
    const r = { ...c, status: 'na', reason: '', warn: [] };
    cases.push(r);
    if (c.bad) { r.unk = true; r.reason = c.bad; continue; }
    if (!(c.I > 0)) { r.unk = r.srcMiss = true; r.reason = L(N_('seçili Ik maks kaynağı bulunamadı ya da hesaplanamıyor')); continue; }
    const noU = [pair.up, pair.down].find((d) => !pos(d.U)); // akımın üst cihaza nasıl yansıdığı bilinmez
    if (noU) { r.unk = true; r.reason = L(N_('{dev}: gerilim (kV) girilmedi'), { dev: noU.name }); continue; }
    const dIe = c.F === '1F' ? c.I : 0;
    const td = deviceTime(pair.down, c.I, dIe, 'down', sinir);
    r.tdown = td.t; r.downStage = td.stage; if (td.gap) r.downGap = td.gap;
    // nokta tablosunda yalnız öteki uç eğrisi varsa süre farkı iyimserdir (üstte toplam açma, altta en küçük erime)
    if (pair.down.kind === 'fuse' && td.t != null && td.alt == null && !(parsePoints(pair.down.ptsMax).pts.length >= 2)) r.warn.push(L(N_('alt cihazın toplam açma eğrisi yok: en erken eğri kullanıldı — Δt iyimser')));
    if (td.out) r.warn.push(L(N_('alt cihaz {stage}: I/Is = {m} etkin aralık dışında'), { stage: td.stage, m: fmtL(td.M, 2) }));
    const seen = seenByUp(c.F, c.I, pair.down.U, pair.up.U, pair.conn);
    if (!seen) { r.unk = true; r.reason = L(N_('{fault} arızası: {u1} / {u2} kV arasındaki bağlantı için akım katsayısı tanımsız (yalnız Dyn desteklenir)'), { fault: L(FAULT_LABEL[c.F]), u1: pair.up.U, u2: pair.down.U }); continue; }
    r.Iup = seen.Iph; r.IupE = seen.Ie;
    if (td.t == null || (td.t === Infinity && td.late && td.alt !== Infinity)) { r.unk = true; r.reason = L(N_('alt cihaz: {reason}'), { reason: td.reason || td.late }); continue; }
    if (td.t === Infinity) {
      r.noTrip = true;
      // yedek koruma ancak üst cihazın bu akımda en geç açma süresi biliniyorsa söylenir
      const tb = deviceTime(pair.up, seen.Iph, seen.Ie, 'down', sinir);
      if (isFinite(tb.t ?? NaN) && !tb.gap) { r.tup = tb.t; r.upStage = tb.stage; r.reason = L(N_('alt cihaz bu akımda açmıyor (üst cihaz yedek koruma)')); continue; }
      // en erken eğri de açmıyorsa kesindir; nokta tablosunun ilk noktasından küçük akımda cihazın açıp açmadığı bilinmez
      const never = (d, I, Ie) => { if (d.kind === 'fuse' && !fuseStd(d)) return false; const e = deviceTime(d, I, Ie, 'up', sinir); return e.t === Infinity && !e.gap; };
      // zincirin yukarısındaki cihaz (ör. yalnız ana kesicide toprak kademesi) arızayı kesiyorsa çift yine yedeklidir
      let q = seen, F = pair.conn === 'none' ? c.F : null, dead = never(pair.down, c.I, dIe) && never(pair.up, seen.Iph, seen.Ie), by = null;
      for (const a of above) {
        // Dyn'den geçmiş dengesiz arızanın ikinci bir trafodan yansıması tanımsızdır
        q = !pos(a.up.U) || !pos(a.down.U) ? null : a.conn === 'none' ? q : c.F === '3F' || F ? seenByUp(c.F, q.Iph, a.down.U, a.up.U, a.conn) : null;
        if (a.conn !== 'none') F = null;
        if (!q) { dead = false; break; }
        const u = deviceTime(a.up, q.Iph, q.Ie, 'down', sinir);
        if (isFinite(u.t ?? NaN) && !u.gap) { by = { dev: a.up.name, t: u.t }; break; }
        dead &&= never(a.up, q.Iph, q.Ie);
      }
      if (by) { r.tup = tb.t; r.reason = L(N_('alt ve üst cihaz bu akımda açmıyor; arızayı {dev} {t} s içinde keser (yedek koruma)'), { dev: by.dev, t: fmtL(by.t, 3) }); continue; }
      if (dead) { r.tup = Infinity; r.noClear = true; r.status = 'bad'; r.reason = L(N_('alt cihaz da üst cihaz da bu akımda açmıyor: arıza akımı kesilmez')); } else {
        const why = tb.reason || tb.gap || tb.late;
        r.unk = true; r.reason = L(N_('alt cihaz bu akımda açmıyor, üst cihazın açtığı gösterilemedi')) + (why ? `: ${why}` : '');
      }
      continue;
    }
    const tu = deviceTime(pair.up, seen.Iph, seen.Ie, 'up', sinir);
    r.tup = tu.t; r.upStage = tu.stage;
    if (pair.up.kind === 'fuse' && tu.t != null && tu.alt == null && !(parsePoints(pair.up.ptsMin).pts.length >= 2)) r.warn.push(L(N_('üst cihazın en erken (küçük erime) eğrisi yok: toplam açma eğrisi kullanıldı — Δt iyimser')));
    if (tu.out) r.warn.push(L(N_('üst cihaz {stage}: I/Is = {m} etkin aralık dışında'), { stage: tu.stage, m: fmtL(tu.M, 2) }));
    if (tu.t == null) { r.unk = true; r.reason = L(N_('üst cihaz: {reason}'), { reason: tu.reason }); continue; }
    r.dt = tu.t - td.t;
    r.status = tu.t === Infinity || r.dt >= cti - 1e-9 ? 'ok' : 'bad';
    if (tu.t === Infinity) r.reason = L(N_('üst cihaz bu akımda açmıyor'));
    const gap = td.gap || tu.gap; // eksik veriyle Δt üst sınırdır: yetmiyorsa kesin uygunsuz, yetiyorsa değerlendirilemez
    if (gap && r.status === 'ok') { r.status = 'na'; r.unk = true; r.gap = gap; r.reason = gap; }
    else if (r.status === 'bad' && (td.late || tu.late) && !((td.alt != null || tu.alt != null) && !(td.late && td.alt == null) && (tu.alt ?? tu.t) - (td.alt ?? td.t) < cti - 1e-9)) { r.status = 'na'; r.unk = true; r.gap = r.reason = td.late || tu.late; } // alt cihaz daha erken açabilir: yetersizlik kesin değil
  }
  const ev = cases.filter((c) => c.status !== 'na'), noMax = cases.length > 0 && !cases.some((c) => c.key === 'max'); // en büyük akım bilinmeden çift onaylanmaz
  return { cases, ok: ev.some((c) => c.status === 'bad') ? false : !ev.length || noMax || cases.some((c) => c.unk) ? null : true };
}

const roundUp = (x, step) => {
  if (!(step > 0)) return x;
  const n = Math.ceil(x / step - 1e-9);
  const d = Math.max(0, -Math.floor(Math.log10(step) + 1e-9) + 2);
  return +(n * step).toFixed(Math.min(d, 10));
};

/**
 * "TMS öner": CTI'yı sağlayan en küçük I> / I0> zaman çarpanı (TMS veya TD), adımına yukarı yuvarlanmış.
 * Alt cihazın süresi bir arıza durumunda bilinmiyorsa değer önerilmez (miss: nedeni): o durumda CTI'nın sağlandığı söylenemez.
 * Sabit zamanlı I> / I0> için en küçük t> önerilir. Diğer sabit zamanlı kademeler (I>>, I>>>, I0>>) belirleyiciyse "engel" bildirilir.
 */
export function suggestTms(pair, res, cti, { step = 0.01, tStep = 0.01, min = NaN, max = NaN } = {}) {
  const up = pair.up;
  if (up.kind !== 'relay') return null;
  const { stages } = relayStages(up);
  const adj = stages.filter((s) => s.key === 'I1');
  if (!adj.length) return null;
  const lost = res.cases.find((c) => c.downGap || (c.unk && (c.tdown == null || c.Iup == null || (c.tdown === Infinity && !c.noTrip))));
  if (lost) return { items: [], blocked: [], miss: `${lost.label}: ${lost.downGap || lost.reason}` };
  if (res.cases.length && !res.cases.some((c) => c.key === 'max')) return { items: [], blocked: [], miss: L(N_('Ik maks (3 faz) girilmedi')) };
  const req = new Map(adj.map((s) => [s, { need: 0, cases: [] }]));
  const blocked = [];
  for (const c of res.cases) {
    if (c.tdown == null || !(c.tdown >= 0) || !isFinite(c.tdown) || c.Iup == null) continue;
    const need = c.tdown + cti;
    for (const s of stages) {
      const I = s.group === 'e' ? c.IupE : c.Iup;
      const r = stageTime(s, I);
      if (!isFinite(r.t)) continue;
      if (s.key !== 'I1') { if (r.t < need - 1e-9) blocked.push({ case: c.label, stage: s.name, t: r.t, need }); continue; }
      const q = req.get(s);
      const v = s.idmt ? need / baseTime(s.cv, r.M > s.gd ? s.gd : r.M) * (s.mul === 'TD' ? 5 : 1) : need;
      if (v > q.need) q.need = v;
      q.cases.push(c.label);
    }
  }
  const out = [];
  for (const [s, q] of req) {
    if (!q.cases.length) continue;
    let v = roundUp(q.need, s.idmt ? step : tStep);
    let note = '';
    if (s.idmt && v < num(min)) { v = num(min); note = L(N_('röle en küçük değeri')); }
    const over = s.idmt && num(max) > 0 && v > num(max);
    out.push({ stage: s.name, group: s.group, key: s.key, idmt: s.idmt, param: s.idmt ? s.mul : 't', current: s.idmt ? s.tms : s.t, raw: q.need, value: v, cases: q.cases, over, max: over ? num(max) : null, note });
  }
  return { items: out, blocked };
}

/** Tüm proje: çiftler, öneriler ve trafo kontrolleri. project: pano projesi ({source, list}; Ik maks kaynağı "bus" / "pano:" için) */
export function coordinate(state, project = null) {
  const cti = pos(state.cti) ? num(state.cti) : 0.3;
  const devices = state.devices || [];
  const errors = [], warns = [];
  if (state.cti != null && state.cti !== '' && !pos(state.cti)) warns.push(L(N_('Kademelendirme aralığı CTI geçersiz ({v}) — 0,3 s ile hesaplandı'), { v: String(state.cti) }));
  for (const d of devices) {
    if (d.kind === 'trafo') {
      if (off(d.tk)) errors.push(L(N_('{dev}: ısıl dayanım süresi geçersiz ({v})'), { dev: d.name, v: String(d.tk) }));
      if (off(d.SkQ)) errors.push(L(N_('{dev}: şebeke kısa devre gücü S"k geçersiz ({v})'), { dev: d.name, v: String(d.SkQ) }));
      continue;
    }
    if (!(num(d.U) > 0)) errors.push(L(N_('{dev}: gerilim (kV) girilmedi'), { dev: d.name }));
    if (d.kind === 'relay') { const r = relayStages(d); errors.push(...r.errors, ...r.range.map((x) => x.text)); warns.push(...r.warns); if (!r.stages.length && !r.errors.length) warns.push(L(N_('{dev}: etkin kademe yok'), { dev: d.name })); }
    if (d.kind === 'fuse' && !fuseStd(d)) errors.push(...pointsCurves(d).errors);
  }
  const sources = Object.values(state.pairs || {}).some(isLinked) ? ikSources(state, project) : [];
  const pairs = devicePairs(devices).map((p, i, all) => {
    const pin = resolvePin(state.pairs?.[p.down.id] || {}, p.down.U, sources);
    const res = coordinatePair(p, pin, cti, all.slice(0, i).reverse());
    const sugg = suggestTms(p, res, cti, { step: num(p.up.tmsStep) || 0.01, tStep: num(state.tStep) || 0.01, min: p.up.tmsMin, max: p.up.tmsMax });
    return { ...p, pin, ...res, sugg };
  });
  const trafos = devices.filter((d) => d.kind === 'trafo').map((tr) => trafoChecks(tr, devices));
  return { cti, pairs, trafos, errors, warns };
}

/** Trafo noktaları ve OG koruma kontrolü (mıknatıslanma akımında açmamalı; ısıl dayanım noktasından önce açmalı) */
export function trafoChecks(tr, devices) {
  const calc = trafoCalc(tr);
  const out = { tr, calc, checks: [], prot: null };
  if (!calc) { out.error = L(N_('{dev}: Sr, U1, U2, uk girilmeli'), { dev: tr.name }); return out; }
  const i = devices.indexOf(tr);
  const prot = devices.slice(0, i).reverse().find((d) => isProt(d) && sameU(d.U, calc.U1)) || null;
  out.prot = prot;
  if (!prot) return out;
  // key: kararlı kontrol kimliği (inrush / th3 / th1) — etiket tk değerini içerdiğinden bulgu kimliğinde kullanılmaz
  const chk = (key, label, I, t, role, cmp) => {
    if (!(I > 0) || !(t > 0)) { out.checks.push({ key, label, I, t, tdev: null, status: 'na', reason: L(N_('trafo verisi geçersiz')) }); return; }
    const r = deviceTime(prot, I, 0, role);
    const c = { key, label, I, t, tdev: r.t, stage: r.stage, status: 'na', reason: r.reason || '' };
    if (r.t != null) c.status = cmp(r.t) ? 'ok' : 'bad';
    if (r.gap && c.status === 'ok') { c.status = 'na'; c.gap = c.reason = r.gap; }
    else if (r.late && c.status === 'bad') { c.status = 'na'; c.gap = c.reason = r.late; }
    out.checks.push(c);
  };
  if (calc.inrush) chk('inrush', L(N_('Mıknatıslanma ani akımı (açmamalı)')), calc.inrush.I, calc.inrush.t, 'up', (t) => t > calc.inrush.t);
  else out.checks.push({ key: 'inrush', label: L(N_('Mıknatıslanma ani akımı (açmamalı)')), I: null, t: null, tdev: null, status: 'na', reason: L(N_('ani akım katı ya da süresi girilmedi')) });
  chk('th3', L(N_('Isıl dayanım — 3 faz / faz-faz ({tk} s içinde açmalı)'), { tk: fmtL(calc.tk, 2) }), calc.Ith1, calc.tk, 'down', (t) => t <= calc.tk);
  if (calc.dyn) chk('th1', L(N_('Isıl dayanım — AG faz-toprak, Dyn ×1/√3 ({tk} s içinde açmalı)'), { tk: fmtL(calc.tk, 2) }), calc.Ith1 / SQ3, calc.tk, 'down', (t) => t <= calc.tk);
  return out;
}

// ---------------------------------------------------------------- grafik modeli
export const PALETTE = [
  { hex: '#58a6ff', aci: 140 }, { hex: '#f78166', aci: 1 }, { hex: '#3fb950', aci: 3 }, { hex: '#d2a8ff', aci: 6 },
  { hex: '#e3b341', aci: 2 }, { hex: '#39c5cf', aci: 4 }, { hex: '#ff9bce', aci: 221 }, { hex: '#a5d6ff', aci: 151 },
];
/** Sayı: grafik, pafta ve PDF belge dilinde; pencerede arayüz diliyle (lang) */
export const fmtN = (v, d = 2, lang = getOutLang()) => (v == null || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(lang), { maximumFractionDigits: d, useGrouping: false }));
/** L() iletilerindeki sayı: iletinin dilinde (diyalog: arayüz, rapor: belge) */
const fmtL = (v, d = 2) => fmtN(v, d, T === tOut ? getOutLang() : getLang());
const fmtA = (I) => (I >= 10000 ? fmtN(I / 1000, 1) + ' kA' : I >= 1000 ? fmtN(I / 1000, 2) + ' kA' : fmtN(I, I < 10 ? 2 : 0) + ' A');

function logspace(a, b, n) { const la = Math.log10(a), lb = Math.log10(b); return Array.from({ length: n }, (_, i) => 10 ** (la + ((lb - la) * i) / (n - 1))); }

/** Grafik modeli (tüm akımlar gerilim tabanında: I_taban = I · U / U_taban) */
export function chartModel(state, coord = coordinate(state)) {
  const Ub = num(state.Ubase);
  const curves = [], bands = [], marks = [], vlines = [], legend = [];
  if (!(Ub > 0)) return { error: L(N_('Gerilim tabanı (kV) girilmedi')), curves, bands, marks, vlines, legend };
  const toB = (I, U) => (I * num(U)) / Ub;
  const devs = (state.devices || []).filter((d) => num(d.U) > 0 || d.kind === 'trafo');
  let ci = 0;
  const lo = [], hiI = [];
  const col = (d) => PALETTE[(Number.isInteger(d.color) ? d.color : ci) % PALETTE.length];
  // aralık tahmini
  for (const d of devs) {
    if (d.kind === 'relay') for (const s of relayStages(d).stages) { lo.push(toB(s.Ip * (s.idmt ? s.gt : 1), d.U)); hiI.push(toB(s.Ip * (s.idmt ? Math.max(s.gd, 20) : 2), d.U)); }
    if (d.kind === 'fuse') { const c = pointsCurves(d); for (const p of [c.min, c.max]) if (p) { lo.push(toB(p[0][0], d.U)); hiI.push(toB(hi(p), d.U)); } }
    if (d.kind === 'lvcb' && num(d.In) > 0) { lo.push(toB(num(d.In), d.U)); hiI.push(toB((d.type === 'MCCB' ? 1.5 * num(d.Ii || 10 * d.In) : 25 * num(d.In)), d.U)); }
    if (d.kind === 'trafo') { const c = trafoCalc(d); if (c) { lo.push(toB(c.Ir1, c.U1)); hiI.push(toB(c.Ith1 * 1.2, c.U1)); } }
  }
  for (const p of coord.pairs) for (const c of p.cases) hiI.push(toB(c.I, p.down.U));
  const fin = (a) => a.filter((v) => v > 0 && isFinite(v));
  const lmin = fin(lo).length ? Math.min(...fin(lo)) : 1, lmax = fin(hiI).length ? Math.max(...fin(hiI)) : 1000;
  let I0 = 10 ** Math.floor(Math.log10(lmin * 0.8)), I1 = 10 ** Math.ceil(Math.log10(Math.max(lmax * 1.2, I0 * 100)));
  if (I1 / I0 > 1e7) I0 = I1 / 1e7;
  const grid = logspace(I0, I1, 360);
  const sample = (fn, breaks) => {
    const xs = [...grid, ...breaks.flatMap((b) => [b * (1 - 1e-4), b])].filter((x) => x >= I0 && x <= I1).sort((a, b) => a - b);
    const pts = [];
    let seg = [];
    for (const x of xs) { const t = fn(x); if (t != null && isFinite(t) && t > 0) seg.push([x, t]); else if (seg.length) { pts.push(seg); seg = []; } }
    if (seg.length) pts.push(seg);
    return pts;
  };
  let tmax = 100, tmin = 0.01;
  for (const d of devs) {
    const c = col(d); ci++;
    if (d.kind === 'relay') {
      const { stages } = relayStages(d);
      if (!stages.length) continue;
      const ph = stages.filter((s) => s.group === 'ph'), ea = stages.filter((s) => s.group === 'e');
      const f = (ss) => (x) => { const I = (x * Ub) / num(d.U); let t = Infinity; for (const s of ss) t = Math.min(t, stageTime(s, I).t); return t === 0 ? 0.0011 : t; };
      const brk = (ss) => ss.map((s) => toB(s.Ip * (s.idmt ? s.gt : 1), d.U));
      if (ph.length) for (const seg of sample(f(ph), brk(ph))) curves.push({ pts: seg, color: c.hex, aci: c.aci, width: 1.8, id: d.id });
      if (ea.length) for (const seg of sample(f(ea), brk(ea))) curves.push({ pts: seg, color: c.hex, aci: c.aci, width: 1.3, dash: '6 3', id: d.id });
      legend.push({ label: `${d.name} (${fmtN(num(d.U), 3)} kV)${ea.length ? tOut(' — kesikli: toprak') : ''}`, color: c.hex, aci: c.aci });
      for (const s of ph) if (s.idmt) tmax = Math.max(tmax, Math.min(1e4, stageTime(s, s.Ip * Math.max(s.gt, 1.05)).t));
    } else if (d.kind === 'fuse') {
      const cc = pointsCurves(d);
      if (!cc.max) continue;
      const tb = (p) => p.map(([I, t]) => [toB(I, d.U), t]);
      const mx = tb(cc.max), mn = tb(cc.min);
      if (cc.min !== cc.max) bands.push({ lo: mn, hi: mx, color: c.hex });
      curves.push({ pts: mx, color: c.hex, aci: c.aci, width: 1.8, id: d.id });
      if (cc.min !== cc.max) curves.push({ pts: mn, color: c.hex, aci: c.aci, width: 1.2, dash: '4 3', id: d.id });
      legend.push({ label: `${d.name} (${fmtN(num(d.U), 3)} kV)${cc.min !== cc.max ? tOut(' — kesikli: en erken') : ''}`, color: c.hex, aci: c.aci });
      for (const [, t] of [...cc.max, ...cc.min]) { tmax = Math.max(tmax, t); tmin = Math.min(tmin, t); }
    } else if (d.kind === 'lvcb') {
      const In = num(d.In);
      if (!(In > 0)) continue;
      const dev = d.type === 'MCCB' ? { kind: 'MCCB', In, Ii: num(d.Ii) || 10 * In } : { kind: 'MCB', curve: d.curve || 'C', In };
      const b = band(dev);
      const tb = (p) => p.map(([I, t]) => [toB(I, d.U), t]);
      if (b.mccb) {
        bands.push({ rect: [toB(b.magLo, d.U), toB(b.magHi, d.U), 0.0011, 1], color: c.hex });
        curves.push({ pts: [[toB(b.magHi, d.U), 1], [toB(b.magHi, d.U), 0.0011]], color: c.hex, aci: c.aci, width: 1.8, id: d.id });
        curves.push({ pts: [[toB(b.magLo, d.U), 1], [toB(b.magLo, d.U), 0.0011]], color: c.hex, aci: c.aci, width: 1.2, dash: '4 3', id: d.id });
        marks.push({ I: toB(b.thHi, d.U), t: b.tc, shape: 'bar', color: c.hex, aci: c.aci, label: '' });
      } else {
        const L = tb(b.lo.slice(0, 4)), H = tb(b.hi.slice(0, 4));
        bands.push({ lo: L, hi: H, color: c.hex });
        curves.push({ pts: H, color: c.hex, aci: c.aci, width: 1.8, id: d.id });
        curves.push({ pts: L, color: c.hex, aci: c.aci, width: 1.2, dash: '4 3', id: d.id });
        tmax = Math.max(tmax, 3600);
      }
      legend.push({ label: `${d.name} ${d.type === 'MCCB' ? `MCCB ${In} A, Ii ${num(d.Ii) || 10 * In} A` : `${d.curve || 'C'}${In}`} (${fmtN(num(d.U), 3)} kV)`, color: c.hex, aci: c.aci });
    } else if (d.kind === 'trafo') {
      const k = trafoCalc(d);
      if (!k) continue;
      if (k.inrush) marks.push({ I: toB(k.inrush.I, k.U1), t: k.inrush.t, shape: 'x', color: c.hex, aci: c.aci, label: tOut('{dev} ani akım {k}·Ir', { dev: d.name, k: fmtN(k.inrush.k, 1) }) });
      if (k.Ith1 > 0 && k.tk > 0) marks.push({ I: toB(k.Ith1, k.U1), t: k.tk, shape: 'd', color: c.hex, aci: c.aci, label: tOut('{dev} ısıl (IEC 60076-5)', { dev: d.name }) });
      if (k.dyn && k.Ith1 > 0 && k.tk > 0) marks.push({ I: toB(k.Ith1 / SQ3, k.U1), t: k.tk, shape: 'o', color: c.hex, aci: c.aci, label: tOut('AG faz-toprak ×1/√3') });
      legend.push({ label: `${d.name} ${fmtN(k.Sr * 1000, 0)} kVA ${fmtN(k.U1, 3)}/${fmtN(k.U2, 3)} kV uk ${pctOut(fmtN(k.uk, 2))}${d.conn === 'Dyn' ? ' Dyn' : ''}`, color: c.hex, aci: c.aci, mark: true });
    }
  }
  for (const p of coord.pairs) {
    const c = p.cases.find((x) => x.key === 'max');
    if (c?.I > 0) vlines.push({ I: toB(c.I, p.down.U), dev: p.down.name, label: `${tOut('Ik maks')} ${p.down.name}: ${fmtA(c.I)}`, color: '#d29922', aci: 30 });
  }
  const T1 = 10 ** Math.min(4, Math.max(2, Math.ceil(Math.log10(tmax)))), T0 = tmin < 0.01 ? 0.001 : 0.01;
  return { Ub, I0, I1, T0, T1, curves, bands, marks, vlines, legend, title: state.title || '' };
}

/** Eksen eşlemesi (y aşağı doğru artan ekran koordinatı) */
export function chartAxes(m, w, h, { ml = 56, mr = 14, mt = 14, mb = 40 } = {}) {
  const lx0 = Math.log10(m.I0), lx1 = Math.log10(m.I1), lt0 = Math.log10(m.T0), lt1 = Math.log10(m.T1);
  const X = (I) => ml + ((Math.log10(Math.min(m.I1, Math.max(m.I0, I))) - lx0) / (lx1 - lx0)) * (w - ml - mr);
  const Y = (t) => mt + (1 - (Math.log10(Math.min(m.T1, Math.max(m.T0, t))) - lt0) / (lt1 - lt0)) * (h - mt - mb);
  const xt = [], yt = [];
  for (let e = Math.round(lx0); e <= Math.round(lx1); e++) for (let k = 1; k < 10; k++) { const v = k * 10 ** e; if (v > m.I1 * 1.0001) break; if (v >= m.I0 * 0.9999) xt.push({ v, major: k === 1 }); }
  for (let e = Math.round(lt0); e <= Math.round(lt1); e++) for (let k = 1; k < 10; k++) { const v = k * 10 ** e; if (v > m.T1 * 1.0001) break; if (v >= m.T0 * 0.9999) yt.push({ v, major: k === 1 }); }
  return { X, Y, xt, yt, ml, mr, mt, mb, w, h };
}
export const tickA = (v) => (v >= 1e6 ? `${+(v / 1e6).toPrecision(3)}M` : v >= 1000 ? `${+(v / 1000).toPrecision(3)}k` : `${+v.toPrecision(3)}`).replace('.', decimalSep(getOutLang()));
export const tickT = (v) => `${+v.toPrecision(3)}`.replace('.', decimalSep(getOutLang()));

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Log-log zaman–akım grafiği (SVG; selectivity.js tccSvg ile aynı görünüm) */
export function chartSvg(m, { w = 760, h = 520, dark = false } = {}) {
  if (m.error) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} 60" width="${w}" height="60"><text x="10" y="30" font-size="13" fill="#c33">${esc(m.error)}</text></svg>`;
  const A = chartAxes(m, w, h);
  const { X, Y } = A;
  const fg = dark ? '#c9d1d9' : '#24292f', grid = dark ? '#30363d' : '#d0d7de', bg = dark ? '#0d1117' : '#ffffff';
  const P = (pts) => pts.map(([I, t]) => `${X(I).toFixed(1)},${Y(t).toFixed(1)}`).join(' ');
  const o = [`<rect x="0" y="0" width="${w}" height="${h}" fill="${dark ? '#0d1117' : '#ffffff'}"/>`];
  for (const t of A.xt) o.push(`<line x1="${X(t.v).toFixed(1)}" y1="${A.mt}" x2="${X(t.v).toFixed(1)}" y2="${h - A.mb}" stroke="${grid}" stroke-width="${t.major ? 1 : 0.4}"/>`);
  for (const t of A.yt) o.push(`<line x1="${A.ml}" y1="${Y(t.v).toFixed(1)}" x2="${w - A.mr}" y2="${Y(t.v).toFixed(1)}" stroke="${grid}" stroke-width="${t.major ? 1 : 0.4}"/>`);
  for (const t of A.xt) if (t.major) o.push(`<text x="${X(t.v).toFixed(1)}" y="${h - A.mb + 14}" font-size="10" text-anchor="middle" fill="${fg}">${tickA(t.v)}</text>`);
  for (const t of A.yt) if (t.major) o.push(`<text x="${A.ml - 5}" y="${(Y(t.v) + 3).toFixed(1)}" font-size="10" text-anchor="end" fill="${fg}">${tickT(t.v)}</text>`);
  o.push(`<text x="${(A.ml + w - A.mr) / 2}" y="${h - 8}" font-size="11" text-anchor="middle" fill="${fg}">${esc(tOut('Akım [A] — {u} kV tabanında', { u: fmtN(m.Ub, 3) }))}</text>`);
  o.push(`<text x="13" y="${(A.mt + h - A.mb) / 2}" font-size="11" text-anchor="middle" fill="${fg}" transform="rotate(-90 13 ${(A.mt + h - A.mb) / 2})">${esc(tOut('Süre [s]'))}</text>`);
  o.push(`<clipPath id="pa"><rect x="${A.ml}" y="${A.mt}" width="${w - A.ml - A.mr}" height="${h - A.mt - A.mb}"/></clipPath><g clip-path="url(#pa)">`);
  for (const b of m.bands) {
    if (b.rect) { const [Ia, Ib, ta, tb] = b.rect; o.push(`<rect x="${X(Ia).toFixed(1)}" y="${Y(tb).toFixed(1)}" width="${(X(Ib) - X(Ia)).toFixed(1)}" height="${(Y(ta) - Y(tb)).toFixed(1)}" fill="${b.color}" fill-opacity="0.16"/>`); continue; }
    o.push(`<polygon points="${P([...b.lo, ...b.hi.slice().reverse()])}" fill="${b.color}" fill-opacity="0.16" stroke="none"/>`);
  }
  for (const v of m.vlines) o.push(`<line x1="${X(v.I).toFixed(1)}" y1="${A.mt}" x2="${X(v.I).toFixed(1)}" y2="${h - A.mb}" stroke="${v.color}" stroke-width="1.3" stroke-dasharray="6 3"/>`);
  for (const c of m.curves) o.push(`<polyline points="${P(c.pts)}" fill="none" stroke="${c.color}" stroke-width="${c.width || 1.6}"${c.dash ? ` stroke-dasharray="${c.dash}"` : ''} stroke-linejoin="round"/>`);
  for (const k of m.marks) {
    const x = X(k.I), y = Y(k.t), s = 5;
    if (k.shape === 'x') o.push(`<path d="M${x - s} ${y - s}L${x + s} ${y + s}M${x - s} ${y + s}L${x + s} ${y - s}" stroke="${k.color}" stroke-width="2"/>`);
    else if (k.shape === 'd') o.push(`<path d="M${x} ${y - s - 1}L${x + s + 1} ${y}L${x} ${y + s + 1}L${x - s - 1} ${y}Z" fill="${k.color}"/>`);
    else if (k.shape === 'o') o.push(`<circle cx="${x}" cy="${y}" r="${s - 0.5}" fill="none" stroke="${k.color}" stroke-width="1.8"/>`);
    else if (k.shape === 'bar') o.push(`<line x1="${x}" y1="${y - 10}" x2="${x}" y2="${y + 10}" stroke="${k.color}" stroke-width="2"/>`);
    // daire işareti (Dyn faz-toprak) etiketi sola-aşağı, diğerleri sağa-yukarı: yakın noktalarda üst üste binmez
    if (k.label) o.push(k.shape === 'o'
      ? `<text x="${(x - 8).toFixed(1)}" y="${(y + 15).toFixed(1)}" font-size="10" text-anchor="end" fill="${inkOn(k.color, bg)}">${esc(k.label)}</text>`
      : `<text x="${(x + 7).toFixed(1)}" y="${(y - 6).toFixed(1)}" font-size="10" fill="${inkOn(k.color, bg)}">${esc(k.label)}</text>`);
  }
  o.push('</g>');
  m.vlines.forEach((v, i) => o.push(`<text x="${(X(v.I) + 3).toFixed(1)}" y="${h - A.mb - 6 - i * 12}" font-size="10" fill="${inkOn(v.color, bg)}">${esc(v.label)}</text>`));
  // açıklama (sağ üst)
  const lw = Math.min(330, w * 0.46), lx = w - A.mr - lw - 4, ly = A.mt + 4;
  if (m.legend.length) {
    o.push(`<rect x="${lx}" y="${ly}" width="${lw}" height="${m.legend.length * 14 + 8}" fill="${dark ? '#0d1117' : '#ffffff'}" fill-opacity="0.85" stroke="${grid}"/>`);
    m.legend.forEach((l, i) => {
      const yy = ly + 14 + i * 14;
      o.push(l.mark ? `<path d="M${lx + 12} ${yy - 7}L${lx + 17} ${yy - 3}L${lx + 12} ${yy + 1}L${lx + 7} ${yy - 3}Z" fill="${l.color}"/>` : `<line x1="${lx + 4}" y1="${yy - 3}" x2="${lx + 20}" y2="${yy - 3}" stroke="${l.color}" stroke-width="2.2"/>`);
      o.push(`<text x="${lx + 25}" y="${yy}" font-size="10" fill="${fg}">${esc(l.label.length > 58 ? l.label.slice(0, 57) + '…' : l.label)}</text>`);
    });
  }
  if (m.title) o.push(`<text x="${A.ml + 4}" y="${A.mt + 13}" font-size="12" font-weight="600" fill="${fg}">${esc(m.title)}</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="system-ui, sans-serif">${o.join('')}</svg>`;
}

// ---------------------------------------------------------------- çizime yerleştirme (CAD nesneleri)
export const LAYER = 'E-KORUMA-TCC';

/**
 * Grafiği çizim nesnelerine dönüştürür: çerçeve, ızgara, eksen yazıları, eğriler (LWPOLYLINE), işaretler, açıklama.
 * @param {object} m chartModel
 * @param {{x:number,y:number,W:number,H:number,layer?:string}} o sol alt köşe ve boyut (çizim birimi)
 */
export function chartEntities(m, { x = 0, y = 0, W = 180, H = 120, layer = LAYER } = {}) {
  if (m.error) return [];
  const th = H / 60; // yazı yüksekliği
  const A = chartAxes(m, W, H, { ml: th * 6, mr: th, mt: th, mb: th * 4 });
  const PX = (I) => x + A.X(I), PY = (t) => y + H - A.Y(t);
  const ents = [];
  const base = { layer, colorIndex: 256 };
  const line = (x1, y1, x2, y2, extra = {}) => ents.push({ type: 'LINE', ...base, ...extra, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
  const poly = (pts, extra = {}, closed = false) => ents.push({ type: 'LWPOLYLINE', ...base, ...extra, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([a, b]) => ({ x: a, y: b, bulge: 0 })) });
  const text = (s, tx, ty, hgt, ha = 0, va = 0, extra = {}) => ents.push({ type: 'TEXT', ...base, ...extra, text: s, startPoint: { x: tx, y: ty, z: 0 }, endPoint: { x: tx, y: ty, z: 0 }, textHeight: hgt, rotation: extra.rotation || 0, xScale: 1, halign: ha, valign: va, styleName: 'Standard' });
  const x0 = x + A.ml, x1 = x + W - A.mr, y0 = y + A.mb, y1 = y + H - A.mt;
  poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], {}, true);
  for (const t of A.xt) if (t.major || A.xt.length < 40) line(PX(t.v), y0, PX(t.v), y1, { colorIndex: t.major ? 8 : 9 });
  for (const t of A.yt) if (t.major || A.yt.length < 40) line(x0, PY(t.v), x1, PY(t.v), { colorIndex: t.major ? 8 : 9 });
  for (const t of A.xt) if (t.major) text(tickA(t.v), PX(t.v), y0 - th * 1.4, th, 1, 2);
  for (const t of A.yt) if (t.major) text(tickT(t.v), x0 - th * 0.6, PY(t.v), th, 2, 2);
  text(tOut('Akım [A] — {u} kV tabanında', { u: fmtN(m.Ub, 3) }), (x0 + x1) / 2, y + th * 0.6, th * 1.1, 1, 1);
  text(tOut('Süre [s]'), x + th * 1.2, (y0 + y1) / 2, th * 1.1, 1, 2, { rotation: Math.PI / 2 });
  const clipT = (t) => Math.min(m.T1, Math.max(m.T0, t));
  for (const c of m.curves) {
    const pts = c.pts.filter(([I]) => I >= m.I0 && I <= m.I1).map(([I, t]) => [PX(I), PY(clipT(t))]);
    if (pts.length >= 2) poly(pts, { colorIndex: c.aci });
  }
  for (const v of m.vlines) { line(PX(v.I), y0, PX(v.I), y1, { colorIndex: v.aci }); text(v.label, PX(v.I) + th * 0.3, y0 + th * 0.6, th * 0.85, 0, 0, { colorIndex: v.aci, rotation: Math.PI / 2 }); }
  for (const k of m.marks) {
    if (k.I < m.I0 || k.I > m.I1) continue;
    const cx = PX(k.I), cy = PY(clipT(k.t)), s = th * 0.6;
    if (k.shape === 'x') { line(cx - s, cy - s, cx + s, cy + s, { colorIndex: k.aci }); line(cx - s, cy + s, cx + s, cy - s, { colorIndex: k.aci }); }
    else if (k.shape === 'bar') line(cx, cy - s * 2, cx, cy + s * 2, { colorIndex: k.aci });
    else poly([[cx, cy + s], [cx + s, cy], [cx, cy - s], [cx - s, cy]], { colorIndex: k.aci }, true);
    if (k.label) { if (k.shape === 'o') text(k.label, cx - s * 1.5, cy - s * 2.2, th * 0.85, 2, 0, { colorIndex: k.aci }); else text(k.label, cx + s * 1.5, cy + s * 0.8, th * 0.85, 0, 0, { colorIndex: k.aci }); }
  }
  const lx = x1 - W * 0.42, lyTop = y1 - th * 1.2;
  m.legend.forEach((l, i) => {
    const ly = lyTop - i * th * 1.6;
    line(lx, ly, lx + th * 2.2, ly, { colorIndex: l.aci });
    text(l.label, lx + th * 2.8, ly, th * 0.9, 0, 2, { colorIndex: l.aci });
  });
  if (m.title) text(m.title, x0 + th * 0.5, y1 + th * 0.6, th * 1.3, 0, 0);
  return ents;
}

// ---------------------------------------------------------------- PDF raporu (PdfDoc üzerinde vektörel grafik)
const PTMM = 72 / 25.4;
const DASH = (...pt) => pt.map((v) => v / PTMM); // kesik çizgi deseni punto olarak verilir
const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return `${((n >> 16) & 255) / 255} ${((n >> 8) & 255) / 255} ${(n & 255) / 255}`.replace(/(\d\.\d{3})\d+/g, '$1'); };

/**
 * PdfDoc (src/pdfdoc.js) sayfasına grafik çizer; D.y'den başlar, yüksekliği h (mm) kadar ilerler.
 * Yalnız ortak çizim arayüzü (path / text) kullanılır: DocxDoc'ta PDF işleç dizisi (D.ops) yoktur.
 */
export function drawChartPdf(D, m, { h = 95 } = {}) {
  if (m.error) { D.para(m.error, 9); return; }
  D.ensure(h + 4);
  const W = D.cw, top = D.y, left = D.ml;
  const A = chartAxes(m, W, h, { ml: 14, mr: 2, mt: 2, mb: 10 });
  const PX = (I) => left + A.X(I), PY = (t) => top - A.Y(t);
  const ln = (x1, y1, x2, y2, w = 0.15, col = '0 0 0', dash = null) => D.path([[x1, y1], [x2, y2]], { w, stroke: col, dash });
  const pl = (pts, w, col, dash = null) => D.path(pts, { w, stroke: col, dash, join: 1 });
  const x0 = left + A.ml, x1 = left + W - A.mr, y0 = top - h + A.mb, y1 = top - A.mt;
  for (const t of A.xt) ln(PX(t.v), y0, PX(t.v), y1, t.major ? 0.2 : 0.08, '0.75 0.78 0.82');
  for (const t of A.yt) ln(x0, PY(t.v), x1, PY(t.v), t.major ? 0.2 : 0.08, '0.75 0.78 0.82');
  D.path([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], { w: 0.3, close: true });
  for (const t of A.xt) if (t.major) D.text(PX(t.v), y0 - 3.2, tickA(t.v), 6.5, { align: 'center' });
  for (const t of A.yt) if (t.major) D.text(x0 - 1, PY(t.v) - 0.8, tickT(t.v), 6.5, { align: 'right' });
  D.text((x0 + x1) / 2, top - h + 1.2, tOut('Akım [A] — {u} kV tabanında; düşey: süre [s]', { u: fmtN(m.Ub, 3) }), 7, { align: 'center' });
  const clipT = (t) => Math.min(m.T1, Math.max(m.T0, t));
  for (const v of m.vlines) ln(PX(v.I), y0, PX(v.I), y1, 0.25, rgb('#c08000'), DASH(1.5, 1));
  for (const c of m.curves) pl(c.pts.filter(([I]) => I >= m.I0 && I <= m.I1).map(([I, t]) => [PX(I), PY(clipT(t))]), c.dash ? 0.3 : 0.45, rgb(darken(c.color)), c.dash ? DASH(2, 1.2) : null);
  for (const k of m.marks) {
    if (k.I < m.I0 || k.I > m.I1) continue;
    const cx = PX(k.I), cy = PY(clipT(k.t)), s = 1.1, col = rgb(darken(k.color));
    if (k.shape === 'x') { ln(cx - s, cy - s, cx + s, cy + s, 0.35, col); ln(cx - s, cy + s, cx + s, cy - s, 0.35, col); }
    else pl([[cx, cy + s], [cx + s, cy], [cx, cy - s], [cx - s, cy], [cx, cy + s]], 0.35, col);
  }
  m.legend.forEach((l, i) => {
    const ly = y1 - 3 - i * 3.2, lx = x1 - 72;
    ln(lx, ly + 0.8, lx + 5, ly + 0.8, 0.6, rgb(darken(l.color)));
    D.text(lx + 6.5, ly, l.label.length > 60 ? l.label.slice(0, 59) + '…' : l.label, 6.2);
  });
  D.y = top - h - 3;
}
/** Açık renkleri beyaz kâğıtta okunur yapmak için koyulaştırır */
function darken(hex) { const n = parseInt(hex.slice(1), 16); const f = 0.72; return '#' + [16, 8, 0].map((s) => Math.round(((n >> s) & 255) * f).toString(16).padStart(2, '0')).join(''); }

// ---------------------------------------------------------------- varsayılanlar
let seq = 0;
export const newId = () => `d${Date.now().toString(36)}${(seq++).toString(36)}`;

export const DEFAULT_STATE = () => ({ Ubase: '', cti: 0.3, tStep: 0.01, devices: [], pairs: {}, report: false, title: '' });

/** Yeni cihaz şablonları — değerler boştur ya da yalnız biçim örneğidir; kullanıcı kendi ayarlarını girer */
export function newDevice(kind, n = 1) {
  const id = newId();
  if (kind === 'relay') {
    return {
      id, kind, name: t('Röle {n}', { n }), U: '', ct: { p: '', s: 5 }, ect: { p: '', s: '' }, setMode: 'prim', tmsStep: 0.01, tmsMin: '', tmsMax: '',
      ph: {
        I1: { on: true, mode: 'idmt', curve: 'IEC-SI', Is: '', tms: '', mul: 'TMS', t: '', gt: 1.1, gd: 20, k: '', a: '', c: '' },
        I2: { on: false, Is: '', t: '' }, I3: { on: false, Is: '', t: '' },
      },
      e: { I1: { on: false, mode: 'dt', curve: 'IEC-SI', Is: '', tms: '', mul: 'TMS', t: '', gt: 1.1, gd: 20, k: '', a: '', c: '' }, I2: { on: false, Is: '', t: '' } },
    };
  }
  if (kind === 'fuse') return { id, kind, name: t('Üretici eğrisi {n}', { n }), U: '', In: '', ptsMax: '', ptsMin: '' };
  if (kind === 'lvcb') return { id, kind, name: t('AG kesici {n}', { n }), U: 0.4, type: 'MCB', curve: 'C', In: '', Ii: '', tb: '' };
  return { id, kind: 'trafo', name: t('Trafo {n}', { n }), Sr: '', U1: '', U2: '', uk: '', SkQ: '', conn: 'Dyn', inrushK: '', inrushT: '', tk: 2 };
}

/**
 * Gösterim örneği (yalnız arayüzü tanıtmak içindir; ayar değerleri ÖRNEKTİR, mıknatıslanma noktası proje kabulüdür).
 * Sigorta eğrisi içermez (hazır sigorta eğrisi verilmez).
 */
export function exampleState() {
  const r1 = newDevice('relay', 1), tr = newDevice('trafo', 1), r2 = newDevice('relay', 2), cb = newDevice('lvcb', 1);
  Object.assign(r1, { name: t('OG trafo fideri'), U: 34.5, ct: { p: 50, s: 5 }, setMode: 'sec' });
  Object.assign(r1.ph.I1, { mode: 'idmt', curve: 'IEC-SI', Is: 3.5, tms: 0.2 });
  Object.assign(r1.ph.I2, { on: true, Is: 60, t: 0.05 });
  Object.assign(r1.e.I1, { on: true, mode: 'dt', Is: 0.5, t: 0.3 });
  Object.assign(tr, { name: 'TR1', Sr: 1600, U1: 34.5, U2: 0.4, uk: 6, SkQ: '', conn: 'Dyn', inrushK: 12, inrushT: 0.1, tk: 2 });
  Object.assign(r2, { name: t('AG ana kesici rölesi'), U: 0.4, ct: { p: 2500, s: 1 }, setMode: 'prim' });
  Object.assign(r2.ph.I1, { mode: 'idmt', curve: 'IEC-VI', Is: 2400, tms: 0.3 });
  Object.assign(r2.ph.I2, { on: true, Is: 9600, t: 0.2 });
  Object.assign(cb, { name: t('AG çıkış'), U: 0.4, type: 'MCB', curve: 'C', In: 63 });
  const T = trafoCalc(tr);
  const Ilv = Math.round(T.Ith2);
  return {
    ...DEFAULT_STATE(), Ubase: 0.4, cti: 0.3, title: t('Örnek koordinasyon (örnek ayarlar)'),
    devices: [r1, tr, r2, cb],
    pairs: { [r2.id]: { Imax: Ilv, Imin: Math.round(Ilv * SQ3 / 2), IminType: '2F', Ie: Ilv, src: 'trafo:' + tr.id }, [cb.id]: { Imax: 6000, Imin: '', IminType: '2F', Ie: '', src: 'elle' } },
  };
}
