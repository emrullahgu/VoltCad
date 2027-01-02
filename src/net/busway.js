// Bara kanalı (busway / busbar trunking, IEC 61439-6) dalı — saf mantık, DOM yok.
// Arayüz: src/ext/busbar.js (BARAKANALI) · Testler: tests/busway.test.js · Belge: docs/features/busbar.md
// Kaynak: SIMARIS/EPLAN araştırması §5.3 S12; Dalga 3 planı "busbar".
//
// Tip verisi KULLANICI verisidir (katalog BUSWAY kaydı ya da proje tip listesi); program yalnız işaretli KURGUSAL örnek dağıtır.
// Ağ modelinde (src/net/model.js) pano besleme ya da devre satırının `busway` alanı doluysa dal `type: 'busway'` olur ve
// yük akışı (loadflow.js) ile kısa devre (shortcircuit.js) dal empedansını buradan alır (kablo bağıntısı yerine).
//
// Bağıntılar (birim boy değerleri tipten; faz başına):
//   R(θ) = R′20·(1 + α20·(θ − 20))·L          X = X′·L                     (R′, X′ mΩ/m)
//   ΔU   = √3·I·(R·cosφ + X·sinφ)·k           k = 1 (uçta tek yük), 0,5 (eşit dağılmış yük)
//          — kabloyla AYNI bağıntı: src/calc.js voltageDrop (R = L/(k·S) yerine eşdeğer iletkenlik verilerek çağrılır)
//   Dağılmış çıkışlar (tap-off): ΔU = Σ_i √3·I_i·(R′cosφ + X′sinφ)·ℓ_i, I_i = i'inci bölümden geçen toplam akım
//   Sıfır bileşen: R0 = R1 + 3·Rpe, X0 = X0′·L (verilmezse 4·X1 — kabloyla aynı kabul, sc60909.cableSeqZ)
//   Anma: Ib ≤ In·kT·kH·kM (kT ortam sıcaklığı tablosu, kH kurulum, kM montaj — tipten / kullanıcıdan)
//   Isıl dayanım: Ik²·tk ≤ Icw²·tcw (IEC 61439-6 / IEC 61439-1 md. 5.3.4) · dinamik: ip ≤ Ipk (md. 5.3.3)
//   IEC 60364-4-43 md. 434: aşırı yük ve ısıl dayanım sağlanırsa kısa devre dinamik dayanımı varsayılabilir (Ipk yoksa bilgi notu).
import { voltageDrop } from '../calc.js';
import { RHO20, ALPHA20 } from '../losses.js';
import { shortCircuit, projectShortCircuit, buswayLen } from '../sc60909.js';
import { ikMinText } from '../rules/panel-level.js';
import { rowKey } from '../loadwords.js';
import { overall, judge, given, cosGiven, lvVolt } from '../verdict.js';
import { t, numLocale, localeNum } from '../i18n.js';

export const BUSWAY_SCHEMA = 'voltcad.busway/1';
export const REFS = {
  product: t('IEC 61439-6:2012 (bara kanalı sistemleri)'),
  icw: 'IEC 61439-1:2011 md. 5.3.4 (Icw) / IEC 61439-6',
  ipk: 'IEC 61439-1:2011 md. 5.3.3 (Ipk)',
  overload: t('IEC 60364-4-43:2008 md. 433 (aşırı yük: Ib ≤ In ≤ Iz)'),
  sc434: t('IEC 60364-4-43:2008 md. 434 (kısa devre koruması)'),
  drop: t('IEC 60364-5-52:2009 md. 525 ve Ek G (gerilim düşümü) — kabloyla aynı bağıntı'),
};

const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+String(v).replace(',', '.')) ? d : +String(v).replace(',', '.'));
const pos = (v, d = null) => { const x = num(v, null); return x != null && x > 0 ? x : d; };
const str = (v) => (v == null ? '' : String(v).trim());
const fmt = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : localeNum(+v, numLocale(), d));

/**
 * KURGUSAL örnek tipler — gerçek ürün / üretici verisi DEĞİLDİR (sample: true). Yalnız arayüzü denemek içindir; proje hesabında
 * kullanılırsa bulgu üretilir (BARA.KANAL.ORNEK). Gerçek değerler katalog içe aktarma ya da tip tablosuyla girilir.
 */
export const SAMPLE_TYPES = [
  { id: 'ORNEK-BK-250-AL', name: t('Örnek bara kanalı 250 A Al (KURGUSAL)'), mat: 'Al', In: 250, Ue: 400, R20: 0.30, X: 0.12, Rpe: 0.30, Icw: 10, tcw: 1, Ipk: 20, sample: true },
  { id: 'ORNEK-BK-630-AL', name: t('Örnek bara kanalı 630 A Al (KURGUSAL)'), mat: 'Al', In: 630, Ue: 400, R20: 0.11, X: 0.06, Rpe: 0.12, Icw: 25, tcw: 1, Ipk: 52.5, sample: true },
  { id: 'ORNEK-BK-1600-CU', name: t('Örnek bara kanalı 1600 A Cu (KURGUSAL)'), mat: 'Cu', In: 1600, Ue: 400, R20: 0.03, X: 0.02, Rpe: 0.05, Icw: 50, tcw: 1, Ipk: 105, sample: true },
];

/** X′ girilmiş mi (0 yazılmışsa bilinen değerdir). Girilmemişse empedans yalnız alt sınırdır: ΔU olduğundan küçük, Ik büyük çıkar */
export const buswayXKnown = (bw) => num(bw?.X) != null && num(bw.X) >= 0;
/** Tip normalleştirme (bilinmeyen alanlar atılır). Zorunlu: id, In > 0, R20 > 0. kT: [[θ °C, katsayı], …] */
export function normalizeBuswayType(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = str(raw.id).slice(0, 80);
  const In = pos(raw.In), R20 = pos(raw.R20);
  if (!id || !In || !R20) return null;
  const o = { id, name: str(raw.name) || id, mat: raw.mat === 'Cu' ? 'Cu' : raw.mat === 'Al' ? 'Al' : 'Al', In, R20 };
  const X = num(raw.X);
  if (X != null && X >= 0) o.X = X; // boş ya da eksi X′: alan yazılmaz, denetimler bunu eksik sayar (buswayXKnown)
  for (const k of ['Ue', 'Rpe', 'X0', 'Icw', 'tcw', 'Ipk', 'Ta0', 'thetaOp']) { const v = pos(raw[k]); if (v != null) o[k] = v; }
  // yazılmış geçersiz dayanım değeri atılmaz: atılırsa tcw 1 s sayılıp "uygun" çıkardı (0 → buswayCheck denetlenemedi der)
  for (const k of ['Icw', 'tcw', 'Ipk']) if (o[k] == null && str(raw[k])) o[k] = Math.min(0, num(raw[k], 0));
  if (Array.isArray(raw.kT)) {
    const t = raw.kT.map((r) => [num(r?.[0]), pos(r?.[1])]).filter(([a, b]) => a != null && b != null).sort((p, q) => p[0] - q[0]);
    if (t.length) o.kT = t;
  }
  const fc = str(raw.fireClass);
  if (fc) o.fireClass = fc.slice(0, 40);
  if (raw.sample) o.sample = true;
  if (raw.source && typeof raw.source === 'object') o.source = { ref: str(raw.source.ref), typical: !!raw.source.typical, user: raw.source.user !== false };
  return o;
}

/** Katalog BUSWAY kaydından tip (src/catalog.js kayıt biçimi; ek alanlar electrical.Ipk_kA, electrical.Rpe_ohm_km, electrical.fireClass) */
export function buswayFromRecord(rec) {
  if (!rec || String(rec.kind).toUpperCase() !== 'BUSWAY') return null;
  const el = rec.electrical || {};
  const In = Array.isArray(el.In) ? Math.max(...el.In.filter((x) => x > 0)) : pos(el.In);
  return normalizeBuswayType({
    id: rec.id, name: rec.description || rec.id, mat: el.mat, In,
    R20: pos(el.R20_ohm_km) != null ? el.R20_ohm_km : null, // Ω/km = mΩ/m
    X: el.X_ohm_km, Rpe: el.Rpe_ohm_km, X0: el.X0_ohm_km,
    Icw: el.Icw_kA, tcw: el.tcw_s ?? 1, Ipk: el.Ipk_kA, Ue: el.Ue, fireClass: el.fireClass, kT: el.kT,
    source: { ref: rec.source?.ref || rec.id, typical: !!rec.source?.typical, user: rec.source?.type !== 'generic' },
  });
}

/**
 * Pano besleme / devre satırındaki bara kanalı başvurusu (`busway` alanı) → dal verisi. Satırda tip verisinin kopyası tutulur
 * (katalog akıllı nesneleri gibi: tip sonradan silinse de hesap çalışır). L: satır uzunluğu [m].
 *   busway: {type, name, In, R20, X, Rpe?, X0?, Icw?, tcw?, Ipk?, mat, fireClass?, dist?: 'end'|'uniform', taps?: [{pos, I}]}
 * Geçersiz ya da boşsa null (dal kablo kalır — eski davranış).
 */
export function normBuswayRef(raw, L = null) {
  if (!raw || typeof raw !== 'object') return null;
  const t = normalizeBuswayType({ ...raw, id: raw.type || raw.id || raw.name || '?' });
  if (!t) return null;
  const o = { ...t, type: t.id, L: pos(buswayLen({ L, busway: raw })) };
  delete o.id;
  o.dist = raw.dist === 'uniform' ? 'uniform' : 'end';
  if (Array.isArray(raw.taps)) {
    const taps = raw.taps.map((x) => ({ pos: num(x?.pos), I: num(x?.I, 0), P: num(x?.P, null), label: str(x?.label) })).filter((x) => x.pos != null && x.pos >= 0);
    if (taps.length) o.taps = taps.sort((a, b) => a.pos - b.pos);
  }
  return o;
}

/** Tipten satır başvurusu (pano beslemesine / devreye atama için düz kopya) */
export function buswayRefFromType(type, extra = {}) {
  const t = normalizeBuswayType(type);
  if (!t) return null;
  const { id, ...rest } = t;
  return { type: id, ...rest, ...extra };
}

// ---------------------------------------------------------------- empedans

const alphaOf = (mat) => ALPHA20[mat] ?? ALPHA20.Al;
/** Faz başına R, X [Ω] (θ °C) ve sıfır bileşen */
export function buswayZ(bw, { L = null, theta = 20 } = {}) {
  const Lm = pos(L) ?? pos(bw?.L) ?? 0;
  const R20 = pos(bw?.R20, 0), X1 = num(bw?.X, 0);
  const tf = 1 + alphaOf(bw?.mat) * (num(theta, 20) - 20);
  const R = (R20 / 1000) * Lm * tf, X = (X1 / 1000) * Lm;
  const Rpe = ((pos(bw?.Rpe) ?? R20) / 1000) * Lm * tf;
  const X0 = ((pos(bw?.X0) ?? 4 * X1) / 1000) * Lm;
  return { R, X, Rpe, R0: R + 3 * Rpe, X0, L: Lm, tf, rpeAssumed: !pos(bw?.Rpe), x0Assumed: !pos(bw?.X0) };
}

/** sc60909.cableSeqZ ile aynı biçim: {Z1, Z0, Rpe} (kısa devre Y-bus için) */
export function buswaySeqZ(bw, { L = null, theta = 20 } = {}) {
  const z = buswayZ(bw, { L, theta });
  return { Z1: { R: z.R, X: z.X }, Z0: { R: z.R0, X: z.X0 }, Rpe: z.Rpe };
}

/**
 * Yük akışı dal empedansı — loadflow.js cableImpedance ile aynı biçim:
 * {Z: {re, im}, Zn, R20 (Ω/km), Xkm, src, L, n, mat, S, SN, ok, Rcut?}. Nötr iletkeni faz iletkeniyle aynı kabul edilir.
 */
export function buswayImpedance(bw, { theta = 55, thetaCut = null, L = null } = {}) {
  const Lm = pos(L) ?? pos(bw?.L);
  const C = (re = 0, im = 0) => ({ re, im });
  if (!bw || !Lm || !pos(bw.R20)) return { Z: C(), Zn: C(), R20: pos(bw?.R20), Xkm: num(bw?.X, 0), src: t('bara kanalı'), L: Lm ?? 0, n: 1, mat: bw?.mat || '', ok: false };
  const z = buswayZ(bw, { L: Lm, theta });
  const out = { Z: C(z.R, z.X), Zn: C(z.R, z.X), R20: bw.R20, Xkm: num(bw.X, 0), src: t('bara kanalı'), L: Lm, n: 1, mat: bw.mat, S: null, SN: null, ok: true, busway: bw.type || bw.id || '' };
  if (thetaCut != null) out.Rcut = buswayZ(bw, { L: Lm, theta: thetaCut }).R;
  return out;
}

// ---------------------------------------------------------------- gerilim düşümü (kabloyla aynı bağıntı)

/**
 * calc.js voltageDrop'u bara kanalı birim boy değerleriyle çağırır: R′ [mΩ/m] → eşdeğer iletkenlik k = 1/R′(Ω/m), S = 1;
 * X′ [mΩ/m] = x [Ω/km]. Böylece ΔU = √3·I·(R·cosφ + X·sinφ) bağıntısı kabloyla birebir aynıdır.
 */
export function dropSegment({ bw, L, I = 0, P = null, cos = 0.9, U = 400, phase = 3, theta = 20 }) {
  const tf = 1 + alphaOf(bw?.mat) * (num(theta, 20) - 20);
  const Rm = (pos(bw?.R20, 0) / 1000) * tf; // Ω/m
  if (!(Rm > 0)) return null;
  return voltageDrop({ phase, U, I: pos(I) ?? 0, P: pos(P) ?? 0, cosphi: cos, L: num(L, 0), S: 1, k: 1 / Rm, x: num(bw?.X, 0) });
}

/**
 * Bara kanalı gerilim düşümü. dist 'end': tüm yük uçta (k = 1); 'uniform': eşit dağılmış (k = 0,5); taps: çıkış listesi
 * [{pos m, I A}] — her bölümden geçen akım ile bölüm bölüm toplanır. theta: iletken sıcaklığı (°C; varsayılan 20 — kabloyla aynı kabul).
 * @returns {{dU, pct, I, k, segments, method}}
 */
export function buswayDrop({ bw, L = null, I = null, P = null, cos = 0.9, U = 400, phase = 3, theta = 20, dist = null, taps = null } = {}) {
  const Lm = pos(L) ?? pos(bw?.L);
  if (!bw || !Lm) return null;
  const tp = Array.isArray(taps) ? taps : Array.isArray(bw.taps) ? bw.taps : null;
  if (tp && tp.length) {
    const list = tp.filter((t) => t.pos >= 0 && t.pos <= Lm + 1e-9).map((t) => ({ pos: t.pos, I: pos(t.I) ?? (pos(t.P) ? (t.P * 1000) / (Math.sqrt(3) * U * cos) : 0) })).sort((a, b) => a.pos - b.pos);
    const fark = (pos(I) ?? 0) - list.reduce((s, t) => s + t.I, 0);
    if (fark > 1e-9) list.push({ pos: Lm, I: fark }); // çıkış listesinde olmayan yük kanalın ucunda sayılır: eksik liste düşümü küçültmez
    let prev = 0, rest = list.reduce((s, t) => s + t.I, 0), dU = 0;
    const segments = [];
    for (const t of list) {
      const seg = t.pos - prev;
      if (seg > 0 && rest > 0) { const r = dropSegment({ bw, L: seg, I: rest, cos, U, phase, theta }); dU += r.dU; segments.push({ from: prev, to: t.pos, I: rest, dU: r.dU }); }
      rest -= t.I; prev = t.pos;
    }
    const Itot = list.reduce((s, t) => s + t.I, 0);
    return { dU, pct: (100 * dU) / U, I: Itot, k: null, segments, method: t('çıkış listesi (bölüm bölüm)') };
  }
  const k = (dist || bw.dist) === 'uniform' ? 0.5 : 1;
  const r = dropSegment({ bw, L: Lm, I, P, cos, U, phase, theta });
  if (!r) return null;
  return { dU: r.dU * k, pct: r.pct * k, I: r.I, k, segments: [], method: k === 0.5 ? t('eşit dağılmış yük (k = 0,5)') : t('uçta toplu yük (k = 1)'), R: r.R, X: r.X };
}

// ---------------------------------------------------------------- anma ve kısa devre

/** Ortam sıcaklığı katsayısı kT (tip tablosundan doğrusal ara değer; tablo yoksa 1 ve uyarı) */
export function kTemp(bw, Ta) {
  const t = bw?.kT;
  if (!Array.isArray(t) || !t.length || Ta == null) return { k: 1, assumed: Ta != null && Ta !== (bw?.Ta0 ?? 35) };
  if (Ta <= t[0][0]) return { k: t[0][1], assumed: false };
  if (Ta >= t[t.length - 1][0]) return { k: t[t.length - 1][1], assumed: false };
  for (let i = 1; i < t.length; i++) if (Ta <= t[i][0]) { const [x0, y0] = t[i - 1], [x1, y1] = t[i]; return { k: y0 + ((y1 - y0) * (Ta - x0)) / (x1 - x0), assumed: false }; }
  return { k: 1, assumed: true };
}

/**
 * Bara kanalının düzeltilmiş akım taşıma kapasitesi Iz = In·kT·kH·kM — PANO, BOYUTLANDIR, BARAKANALI ve raporların tek kaynağı.
 * s: proje ayarları {Ta, kH, kM}. miss: bilinmeyen düzeltme girdileri (Iz o zaman yalnız üst sınırdır: "uygun" kanıtı olamaz).
 */
export function buswayIz(bw, s) {
  bw = normalizeBuswayType({ ...bw, id: '?' }) || bw; // satırdaki ham kopya: virgüllü ya da sırasız kT tablosu BARAKANALI ile aynı okunur
  const In = pos(bw?.In), Ta = num(s?.Ta), kTab = Array.isArray(bw?.kT) && bw.kT.length ? bw.kT : null, kt = kTemp(bw, Ta);
  const k2 = (k) => { const v = s?.[k]; return v == null || (num(v) > 0 && num(v) <= 2) ? null : k; }; // üst sınır olabilirlik ölçütüdür
  if (!In || !pos(bw.R20)) return { In, kT: 1, kH: 1, kM: 1, k: 1, Iz: null, kt, miss: ['bwR'] };
  // kT tablosu var ama ortam sıcaklığı yok ya da tablonun üstünde; tablo yok ama ortam, tipin başvuru sıcaklığının üstünde
  const miss = [In > 2e4 && 'In', kTab && (Ta == null || Ta > kTab[kTab.length - 1][0] + 1e-9) && 'Ta', !kTab && Ta > (pos(bw.Ta0) ?? 35) && 'kT', k2('kH'), k2('kM')].filter(Boolean);
  const kH = pos(s?.kH, 1), kM = pos(s?.kM, 1), k = kt.k * kH * kM;
  return { In, kT: kt.k, kH, kM, k, Iz: In * k, kt, miss };
}

/**
 * Bara kanalı denetimi: anma (Ib ≤ In·kT·kH·kM), ΔU, uç kısa devre, Icw (I²t) ve Ipk.
 * @param {object} o {bw, L, Ib, In (korumanın anma ya da ayar akımı, A; verilmişse In ≤ Iz de aranır, null: bilinmiyor), cos, U (ΔU gerilimi: 3F hat, 1F faz-nötr), phase, Un (hat gerilimi, kısa devre), Ta, kH, kM, duMax (%), Zs: {R, X} (kanal başındaki kaynak empedansı Ω, max hesap),
 *                    IkStart (kA, Zs yerine doğrudan), ipStart (kA), IkBar / ipBar (kA, kanal sonundaki barada ağın akımı: Zs'li sonuçtan büyükse geçer), tk (s), c}
 * @returns {{ok, errors, warnings, rating, drop, sc, checks: {rating, drop, icw, ipk}}}
 */
export function buswayCheck(o = {}) {
  const errors = [], warnings = [];
  const bw = o.bw;
  if (!bw || !pos(bw.R20) || !pos(bw.In)) return { ok: false, errors: [t('Bara kanalı tipi eksik (In, R′20)')], warnings };
  const L = pos(o.L) ?? pos(bw.L);
  if (!L) errors.push(t('Bara kanalı uzunluğu girilmedi'));
  if (errors.length) return { ok: false, errors, warnings };
  // Alan hiç verilmemişse (undefined) varsayılan geçerlidir; verilmiş ama boş / olanaksız değer varsayılana dönüp "uygun" vermez.
  // Üst sınırlar olabilirlik ölçütüdür (kA yerine A yazılmış Icw, V yerine kV …), standart değeri değildir.
  const bad = (v, ok) => v !== undefined && !ok(num(v));
  const upTo = (max) => (v) => v > 0 && v <= max;
  const U = pos(o.U, 400), cos = Math.min(1, Math.max(0.05, num(o.cos, 0.9)));
  const uBad = bad(o.U, lvVolt) || bad(o.Un, lvVolt), dropBad = [bad(o.cos, cosGiven) && 'cos φ', uBad && 'U', bad(o.theta, (v) => given(v) && v >= 0) && 'θ'].filter(Boolean);
  const q = buswayIz(bw, { Ta: o.Ta, kH: o.kH, kM: o.kM }), { kt, Iz, miss: rateBad } = q;
  if (kt.assumed) warnings.push(t('Ortam sıcaklığı katsayı tablosu (kT) tipte yok — kT = 1 alındı'));
  if (num(o.Ta, null) == null && !kt.assumed) warnings.push(t('Ortam sıcaklığı girilmedi — kT = 1 alındı'));
  const Ib = pos(o.Ib), ibMin = !!o.ibMin; // ibMin: akım yalnız alt sınır — aşım kesindir, uygunluk değildir
  const Is = pos(o.In), over = Is > Iz + 1e-9; // Ib ≤ In ≤ Iz (IEC 60364-4-43 433.1): korumanın akımı da düzeltilmiş kapasiteyi aşamaz
  const rating = { In: bw.In, kT: q.kT, kH: q.kH, kM: q.kM, Iz, Ib, Is, over, ok: over ? false : Ib == null ? null : judge(Ib <= Iz + 1e-9, ibMin || rateBad.length > 0 || o.In === null), util: Ib != null ? Ib / Iz : null };
  const phase = o.phase === 1 ? 1 : 3;
  const drop = buswayDrop({ bw, L, I: pos(o.Ivd) ?? Ib, cos, U, phase, theta: num(o.theta, 20), dist: o.dist, taps: o.taps });
  if (drop && o.kVd > 1) { drop.dU *= o.kVd; drop.pct *= o.kVd; }
  const duGiven = o.duMax != null && o.duMax !== '', duMax = upTo(100)(num(o.duMax)) ? num(o.duMax) : null; // boş: ΔU denetlenmez (proje kuralı)
  const noX = !buswayXKnown(bw); // ΔU yalnız alt sınır: aşıyorsa kesin, aşmıyorsa denetlenemedi
  const okDrop = drop && duMax && Ib != null && !dropBad.length ? judge(drop.pct <= duMax + 1e-9, noX || ibMin) : null;
  if (noX) warnings.push(t('Tipte X′ yok — reaktans sıfır alındı: ΔU yalnız alt sınır, kanal ucu kısa devre akımı yalnız üst sınırdır'));
  // kısa devre: kanal başı (Icw, Ipk karşılaştırması) ve kanal sonu (sonraki koruma için)
  const c = pos(o.c, 1.1), Un = pos(o.Un, phase === 3 ? U : 400);
  let IkStart = pos(o.IkStart), ipStart = pos(o.ipStart), IkEnd = null, ipEnd = null;
  const zb = buswayZ(bw, { L, theta: 20 });
  if (o.Zs && (o.Zs.R > 0 || o.Zs.X > 0)) {
    const s0 = shortCircuit({ R: o.Zs.R, X: o.Zs.X }, { Un, c });
    if (s0 && IkStart == null) { IkStart = s0.Ik3 / 1000; ipStart = ipStart ?? s0.ip / 1000; }
    const s1 = shortCircuit({ R: o.Zs.R + zb.R, X: o.Zs.X + zb.X }, { Un, c });
    if (s1) { IkEnd = s1.Ik3 / 1000; ipEnd = s1.ip / 1000; }
  }
  if (IkStart != null && o.IkBar > 0) { const up = (a, b) => (pos(b) ? Math.max(a ?? 0, pos(b)) : a); IkStart = up(IkStart, o.IkBar); ipStart = up(ipStart, o.ipBar); IkEnd = up(IkEnd, o.IkBar); ipEnd = up(ipEnd, o.ipBar); }
  const tk = pos(o.tk, pos(bw.tcw, 1));
  let okIcw = null, okIpk = null;
  // tk boş: tipin tcw'si (arayüzde yazılı); geçersiz tk, tcw ya da Icw ile ısıl dayanım denetlenmiş sayılmaz
  const icwBad = [bad(o.tk ?? undefined, (v) => v > 0) && 'tk', bw.tcw != null && !upTo(10)(+bw.tcw) && 'tcw', bw.Icw != null && !upTo(1000)(+bw.Icw) && 'Icw', uBad && o.IkStart == null && 'U'].filter(Boolean);
  const ipkBad = [bw.Ipk != null && !upTo(2500)(+bw.Ipk) && 'Ipk', uBad && o.ipStart == null && 'U'].filter(Boolean);
  if (IkStart != null && bw.Icw && !icwBad.length) okIcw = IkStart * IkStart * tk <= bw.Icw * bw.Icw * (bw.tcw ?? 1) + 1e-9;
  else if (IkStart != null && !bw.Icw) warnings.push(t('Tipte Icw yok — ısıl kısa devre dayanımı kontrol edilemedi'));
  if (ipStart != null && bw.Ipk && !ipkBad.length) okIpk = ipStart <= bw.Ipk + 1e-9;
  else if (ipStart != null && !bw.Ipk) warnings.push(t('Tipte Ipk yok — dinamik dayanım kontrol edilemedi ({sc434}: koruma cihazı akım sınırlaması ile değerlendirin)', { sc434: REFS.sc434 }));
  // kanal başındaki akım yalnız alt sınır (akımı hesaplanmayan kaynak ya da işletme modu): dayanım kanıtlanmış değildir
  const ikMin = !!o.ikMin && (okIcw || okIpk);
  if (ikMin) { if (okIcw) okIcw = null; if (okIpk) okIpk = null; warnings.push(t('Kısa devre dayanımı kontrol edilemedi: {list}', { list: o.ikMin })); }
  if (bw.sample) warnings.push(t('KURGUSAL örnek tip kullanılıyor — gerçek ürün verisini katalogdan girin'));
  if (tk > (bw.tcw ?? 1) + 1e-9) warnings.push(t('Arıza süresi tk = {tk} s > tcw = {tcw} s — I²t eşdeğeri kullanıldı', { tk: fmt(tk, 2), tcw: fmt(bw.tcw ?? 1, 2) }));
  const sc = { IkStart, ipStart, IkEnd, ipEnd, tk, Icw: bw.Icw ?? null, tcw: bw.tcw ?? null, Ipk: bw.Ipk ?? null, Z: zb };
  const checks = { rating: rating.ok, drop: okDrop, icw: okIcw, ipk: okIpk };
  // zorunlu denetimler: anma, Icw, Ipk (ΔU yalnız sınır girildiyse); biri yapılamadıysa genel sonuç null (kontrol edilemedi)
  const orOf = (list, d) => (list.length ? list : [d]);
  const missing = [...new Set([...(rating.ok == null ? (Ib == null || (ibMin && !rateBad.length) ? ['Ib'] : rateBad.length ? rateBad : ['In']) : []), ...(okIcw == null ? (IkStart == null || ikMin ? ['Ik'] : orOf(icwBad, 'Icw')) : []),
    ...(okIpk == null ? (ipStart == null || ikMin ? ['ip'] : orOf(ipkBad, 'Ipk')) : []), ...(duGiven && okDrop == null ? ['ΔU', ...dropBad, ...(noX ? ['X′'] : [])] : [])])];
  return { ok: true, errors, warnings, rating, drop, sc, checks, L, missing, pass: overall([rating.ok, okIcw, okIpk, ...(duGiven ? [okDrop] : [])]) };
}

/** Bara kanalı eşdeğer kesiti (yalnız bilgi): aynı R′20'yi veren bakır kesit S = ρ20,Cu / R′20 */
export const equivalentCuSection = (bw) => (pos(bw?.R20) ? (RHO20.Cu * 1000) / bw.R20 : null);

// ---------------------------------------------------------------- proje taraması

export const BUSWAY_KEY = 'busway';
/** Proje ayarları (project.ext.busway): tip listesi (kullanıcı verisi) ve denetim ayarları */
export function normalizeBuswayStore(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const types = [];
  const seen = new Set();
  for (const t of Array.isArray(o.types) ? o.types : []) { const n = normalizeBuswayType(t); if (n && !seen.has(n.id)) { seen.add(n.id); types.push(n); } }
  const st = o.settings && typeof o.settings === 'object' ? o.settings : {};
  return { v: 1, types, // 0 / eksi değer silinmez: sessizce 1 ya da "denetlenmez" olurdu, buswayCheck bunu denetlenemedi yapar
    settings: { duMax: num(st.duMax), Ta: num(st.Ta, null), kH: num(st.kH, str(st.kH) ? 0 : 1), kM: num(st.kM, str(st.kM) ? 0 : 1), theta: num(st.theta, 20), tk: num(st.tk) }, report: !!o.report };
}

/**
 * Projedeki bara kanalı kullanımları (pano beslemeleri ve devre satırları) ve denetim sonuçları.
 * Kanal başındaki kaynak empedansı projectShortCircuit zincirinden (üst pano barası; kök panoda trafo çıkışı) alınır — en büyük akım.
 * @param {{list, source, ext}} project · @param {Map} panels computeProject sonucu (isteğe bağlı: akım, cosφ)
 * @returns {[{where, panel, circuit, label, bw, L, check}]}
 */
export function projectBusways(project, panels = null) {
  const list = Array.isArray(project?.list) ? project.list : [];
  const S = normalizeBuswayStore(project?.ext?.[BUSWAY_KEY]).settings;
  let chain = null;
  try { chain = projectShortCircuit(project?.source, list); } catch { chain = null; }
  const zAt = (name) => (name ? chain?.get?.(name)?.Z : chain?.source?.Z0) || null;
  // ağda başka kaynak varsa kanal başındaki akım zincirdekinden büyüktür (panel.js IkNet, KISADEVRE zarfı)
  // kök panonun beslemesi (own): kanal başında trafo çıkışı, sonunda panonun barası vardır; baradaki ağ akımı büyükse o aranır
  const srcAt = (name, own = null) => { const r = name ? panels?.get?.(name) : own; return { ...(name && r?.IkNet > 0 ? { IkStart: r.IkNet, ipStart: r.ipNet } : { Zs: zAt(name), ...(!name && r?.IkNet > 0 ? { IkBar: r.IkNet, ipBar: r.ipNet } : {}) }), ...(r?.IkMin > 0 && r.srcMiss?.length ? { ikMin: ikMinText(r, t) } : {}) }; };
  const refOf = (r) => (r.busway ? normBuswayRef(r.busway, r.L) || { ...(typeof r.busway === 'object' ? r.busway : {}), name: str(r.busway.name || r.busway.type) || '?', In: null } : null); // tipi eksik kanal atlanmaz: bulgu yazılır
  // beslemeyi koruyan cihazlar: üst panodaki çıkış ve panonun ana şalteri; ikisinin büyüğü de Iz'yi aşmamalı (panel.js satır ve feedAmp denetimi)
  const feedSet = (pn, res) => { if (!res) return undefined; const v = panels.get(pn.parent)?.rows?.find((x) => x.virtual && x.no === '→' + pn.name); return Math.max(v?.IrUsed ?? v?.InUsed ?? 0, res.mainIr ?? res.main ?? 0) || null; };
  const out = [];
  for (const pn of list) {
    if (!pn?.name) continue;
    const res = panels?.get?.(pn.name) || null;
    const f = pn.feeder || {};
    const bwF = refOf(f);
    if (bwF) {
      // pano satırıyla aynı kural (panel.js virtual, feed.pctMax): anma en yüklü fazın ve en elverişsiz işletme modunun akımıyla, ΔU en yüklü fazda
      const In = res?.netLoad?.I ?? 0, Ivd = Math.max(res?.It ?? 0, In), kVd = res?.feed?.pct > 0 ? res.feed.pctMax / res.feed.pct : 1;
      const check = buswayCheck({ bw: bwF, L: bwF.L, Ib: Math.max(Ivd, res?.Imax ?? 0), In: feedSet(pn, res), Ivd, kVd, ibMin: !!(res?.incomplete?.length || res?.netLoad?.unk?.length), cos: res?.cos ?? 0.9, U: pn.U ?? 400, Ta: S.Ta, kH: S.kH, kM: S.kM, duMax: S.duMax, theta: S.theta, tk: S.tk, ...srcAt(pn.parent || null, res) });
      out.push({ where: 'feeder', panel: pn.name, circuit: null, label: t('{name} besleme', { name: pn.name }), bw: bwF, L: bwF.L, check });
    }
    const rows = res?.rows || pn.circuits || [];
    for (const r of rows) {
      if (r?.virtual || !r?.busway) continue;
      const bw = refOf(r);
      const three = r.phase === '3F';
      const check = buswayCheck({ bw, L: bw.L, Ib: r.I ?? null, In: res ? r.IrUsed ?? r.InUsed ?? null : undefined, ibMin: !!res?.incomplete?.includes(rowKey(r)), cos: r.cos ?? 0.9, U: three ? pn.U ?? 400 : pn.U1 ?? 230, phase: three ? 3 : 1, Un: pn.U ?? 400, Ta: S.Ta, kH: S.kH, kM: S.kM, duMax: S.duMax, theta: S.theta, tk: S.tk, ...srcAt(pn.name) });
      out.push({ where: 'circuit', panel: pn.name, circuit: String(r.no ?? ''), label: `${pn.name}/${r.no}${r.desc ? ' ' + r.desc : ''}`, bw, L: bw.L, check });
    }
  }
  return out;
}
