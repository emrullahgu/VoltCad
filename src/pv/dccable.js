// FV DC kablo boyutlandırma (Dalga 2e-7): string ve ana DC (alt dizi / dizi) kabloları — akım taşıma, gerilim düşümü, kayıp.
// Saf mantık, DOM yok. Veri: data/pv/cable-en50618.json (H1Z2Z2-K, EN 50618 — gösterge, "doğrulanmalı")
// Belge: docs/features/pvelec.md · Birleştirici: src/pv/elecdesign.js · Arayüz: src/ext/pvelec.js
//
// Bağıntılar (yeniden türetilmiş; standart metni çoğaltılmaz):
//   ISC MAX            = K_I · ISC STC (K_I ≥ 1,25; src/pv/strings.js iscMax)
//   String kablosu     : korumasız  → I_gerekli = max(ISC MAX, (Np − 1) · ISC MAX)   (diğer stringlerden gelen ters akım)
//                        korumalı   → I_gerekli = max(ISC MAX, In_string)             (en yakın aşırı akım koruma cihazı)
//                        (IEC 62548-1:2023 kablo akım değerleri ilkesi; IEC 60364-7-712:2017 712.433 / 712.523 — madde no. doğrulanmalı)
//   Ana DC kablosu     : I_gerekli = max(n_string · ISC MAX, In_alt-dizi) ; alt diziler paralelse korumasız kablo
//                        (n_alt − 1) · ISC MAX,alt ters akımını da taşımalıdır
//   Düzeltilmiş Iz′    = Iz(döşeme) · kθ(ortam) · kg(gruplama)   — kθ tablo (60 °C tabanı), kg IEC 60364-5-52 B.52.17
//   İletken sıcaklığı  : θ ≈ Ta + (θ_taban − Ta) · (I / Iz′)²  (≤ θ_taban; elle verilebilir)
//   R′(θ)              = R′20 · [1 + α20 · (θ − 20)]    (α20 = 0,00393 1/K, bakır)
//   ΔU                 = 2 · L · I · R′(θ)   (gidiş + dönüş, iki kutup)  ·  %ΔU = 100 · ΔU / U_mpp
//   Kayıp              = 2 · L · I² · R′(θ)  (işletme akımı Imp ile; STC)
import CABLE_JSON from '../../data/pv/cable-en50618.json' with { type: 'json' };
import { groupFactor, groupBeyondTable, GROUP_MODES } from '../ampacity.js';

import { t, numLocale, getOutLang, N_ } from '../i18n.js';
import { birlesik, pozitif, sinir } from '../karar.js';
export const CABLE_DATA = CABLE_JSON;
/** Dayanaklar (madde numaraları lisanslı metinden doğrulanmalıdır) */
export const CABLE_REFS = {
  iz: t('IEC 62548-1:2023 kablo akım değerleri (madde no. doğrulanmalı); IEC 60364-7-712:2017 712.523 (doğrulanmalı)'),
  table: t('EN 50618 Ek A — H1Z2Z2-K akım taşıma (gösterge veri, doğrulanmalı)'),
  group: t('IEC 60364-5-52 Tablo B.52.17 (gruplama katsayısı)'),
  vd: t('Tasarım ölçütü (kullanıcı sınırı; standart sınırı değildir). Proje yönetmeliği / işveren şartnamesi ayrıca denetlenir'),
  r: t('IEC 60228 sınıf 5 kalaylı bakır, 20 °C en büyük DC direnci'),
};
export const INSTALLS = Object.keys(CABLE_JSON.installs);
/** Döşeme adları (Türkçe kaynak; rapor tOut ile çevirir) ve arayüz etiketleri */
export const INSTALL_SRC = { ...CABLE_JSON.installs, free: N_('Havada tek kablo'), surface: N_('Yüzey üzerinde tek kablo'), adjacent: N_('Yüzey üzerinde bitişik iki kablo (+/− yan yana)') };
export const INSTALL_LABEL = Object.fromEntries(Object.entries(INSTALL_SRC).map(([k, v]) => [k, t(v)]));
export { GROUP_MODES };
export const ALPHA20 = CABLE_JSON.alpha20_perK ?? 0.00393;
export const IZ_BASIS_C = CABLE_JSON.izBasis?.conductor_C ?? 120;
export const SECTIONS = CABLE_JSON.sections.map((r) => r.S);

const EPS = 1e-9;
const numv = (v) => { if (v === '' || v == null) return null; const n = typeof v === 'number' ? v : +String(v).replace(',', '.'); return Number.isFinite(n) ? n : null; };

/** Kesit satırı (yoksa null) */
export const sectionRow = (S, data = CABLE_JSON) => data.sections.find((r) => Math.abs(r.S - +S) < 1e-9) || null;

/** Ortam sıcaklığı katsayısı: tablo tabanının altı 1; aradaki değerde bir üst sıcaklığın katsayısı; tablo dışı → 0 */
export function tempFactorPv(T, data = CABLE_JSON) {
  const pts = data.tempFactors?.points || [[60, 1]];
  const t = numv(T) ?? pts[0][0];
  if (t <= pts[0][0] + EPS) return pts[0][1];
  const p = pts.find(([x]) => x >= t - EPS);
  return p ? p[1] : 0;
}

/**
 * Düzeltilmiş akım taşıma Iz′ [A].
 * @param {number} S kesit mm²
 * @param {{install?:string, Tamb?:number, group?:number, groupMode?:string, izOverride?:object, data?:object}} o
 *   izOverride: {"4": 50, …} kullanıcının doğruladığı tablo değerleri (seçilen döşeme için) — verified sayılır
 * @returns {{S, Iz, kt, kg, IzC, verified: boolean, install}|null}
 */
export function izPv(S, o = {}) {
  const data = o.data || CABLE_JSON;
  const row = sectionRow(S, data);
  if (!row) return null;
  const install = INSTALLS.includes(o.install) ? o.install : 'adjacent';
  const ov = numv(o.izOverride?.[String(row.S)]);
  const Iz = ov ?? row.Iz?.[install];
  if (!(Iz > 0)) return null;
  const kt = tempFactorPv(o.Tamb ?? data.izBasis?.ambient_C ?? 60, data);
  const kg = groupFactor(o.group ?? 1, o.groupMode || 'bunch');
  return { S: row.S, Iz, kt, kg, IzC: Iz * kt * kg, verified: ov != null || (row.verified === true && data.verified === true), install };
}

/** R′(θ) [Ω/km] — kesit tabloda yoksa ρ ≈ 1/56 Ω·mm²/m ile (≈ 17,86/S Ω/km) */
export function rAt(S, theta = 20, data = CABLE_JSON) {
  const row = sectionRow(S, data);
  const r20 = row?.R20_ohm_km ?? (S > 0 ? 1000 / (56 * S) : NaN);
  return r20 * (1 + ALPHA20 * ((numv(theta) ?? 20) - 20));
}

/** İletken işletme sıcaklığı tahmini θ = Ta + (θ_taban − Ta)·(I/Iz′)² (θ_taban'ı aşmaz) */
export function conductorTemp(I, IzC, Tamb, thetaBase = IZ_BASIS_C) {
  const ta = numv(Tamb) ?? 20;
  if (!(IzC > 0) || !(I >= 0)) return thetaBase;
  return Math.min(thetaBase, ta + (thetaBase - ta) * (I / IzC) ** 2);
}

/**
 * Gerilim düşümü ve kayıp (iki kutup).
 * @param {{L:number, I:number, S:number, theta?:number, U:number}} o L tek yön uzunluk [m], I [A], U referans gerilim [V]
 * @returns {{R:number, dU:number, pct:number|null, P:number}}
 */
export function dcDrop({ L, I, S, theta = 20, U } = {}) {
  const r = rAt(S, theta);
  if (!(numv(L) > 0) || numv(I) == null) return { R: null, dU: null, pct: null, P: null }; // uzunluk / akım yok: 0 kayıp değil, bilinmiyor
  const R = (2 * numv(L) * r) / 1000; // döngü direnci Ω
  const dU = R * (numv(I) ?? 0);
  return { R, dU, pct: U > 0 ? (100 * dU) / U : null, P: R * (numv(I) ?? 0) ** 2 };
}

/**
 * String kablosunun taşıması gereken akım.
 * @param {{iscMax:number, np:number, protectedIn?:number|null}} o
 * @returns {{Ireq:number, basis:string, Irev:number}}
 */
export function stringCableCurrent({ iscMax = 0, np = 1, protectedIn = null } = {}) {
  const Irev = Math.max(0, (Math.round(np) || 1) - 1) * iscMax;
  if (protectedIn > 0) return { Ireq: Math.max(iscMax, protectedIn), basis: protectedIn >= iscMax ? t('In (string koruması)') : 'ISC MAX', Irev };
  if (Irev > iscMax) return { Ireq: Irev, basis: t('(Np − 1)·ISC MAX (korumasız ters akım)'), Irev };
  return { Ireq: iscMax, basis: 'ISC MAX', Irev };
}

/**
 * Kablo kesiti seçimi / denetimi.
 * @param {object} o {Ireq, Iop, L, U, vdLimit [%], S (sabit; boş → otomatik), install, Tamb, group, groupMode, izOverride, Tcond, minS}
 * okIz / okVd üç sonuçludur: gereken akım yoksa okIz, uzunluk / akım / gerilim / sınırdan biri yoksa okVd null (vdGap: eksiklerin adları).
 * @returns {{ok, S, auto, iz, theta, drop, okIz, okVd, sIz, sVd, Ireq, Iop, L, U, vdLimit, gap: string[], vdGap: string[], notes: string[]}}
 */
export function sizeCable(o = {}) {
  const notes = [];
  const Ireq = pozitif(o.Ireq), Iop = pozitif(o.Iop), L = pozitif(o.L), U = pozitif(o.U);
  const vdLimit = pozitif(o.vdLimit) <= 100 ? pozitif(o.vdLimit) : null; // %100'den büyük sınır denetim değildir
  const vdGap = [L == null && t('kablo uzunluğu'), Iop == null && t('işletme akımı'), U == null && t('sistem gerilimi'), vdLimit == null && t('gerilim düşümü sınırı')].filter(Boolean);
  const fixed = numv(o.S);
  const minS = numv(o.minS) ?? 0;
  // Boşaltılmış (null / '') ortam sıcaklığı ya da devre sayısı: hesap en iyimser katsayıyla (k = 1) yapılır; yalnız "yetmiyor"
  // sonucu kesindir, "yetiyor" denemez. Alan hiç verilmemişse (undefined) tablo tabanı geçerlidir.
  const blank = (v) => v !== undefined && numv(v) == null;
  const gap = [blank(o.Tamb) && t('ortam sıcaklığı'), o.group !== undefined && !(numv(o.group) >= 1 && Number.isInteger(numv(o.group))) && t('gruplanan devre sayısı'),
    numv(o.group) >= 1 && groupBeyondTable(numv(o.group), o.groupMode || 'bunch') && t('kg (demette > 20 devre)')].filter(Boolean);
  const evalS = (S) => {
    const iz = izPv(S, o);
    if (!iz) return null;
    // yük altındaki iletken ortamdan soğuk olamaz: elle verilen düşük sıcaklık direnci küçük göstermez
    const theta = numv(o.Tcond) != null ? Math.max(numv(o.Tcond), numv(o.Tamb) ?? 20) : conductorTemp(Iop ?? NaN, iz.IzC, o.Tamb);
    const drop = dcDrop({ L, I: Iop, S, theta, U });
    return { S, iz, theta, drop, okIz: sinir(iz.IzC, '≥', Ireq, EPS), okVd: sinir(drop.pct, '≤', vdLimit) }; // değer ya da sınır bilinmiyorsa null (geçti sayılmaz)
  };
  let sIz = null, sVd = null;
  for (const S of SECTIONS) {
    if (S < minS - EPS) continue;
    const r = evalS(S);
    if (!r) continue;
    if (sIz == null && r.okIz !== false) sIz = S;
    if (sVd == null && r.okVd !== false) sVd = S;
    if (sIz != null && sVd != null) break;
  }
  let S = fixed;
  const auto = fixed == null;
  if (auto) {
    S = sIz == null || sVd == null ? null : Math.max(sIz, sVd);
    if (S == null) {
      notes.push(sIz == null ? t('Tablodaki en büyük kesit gerekli akımı ({Ireq} A) taşımıyor', { Ireq: fmt(Ireq) }) : t('Tablodaki en büyük kesitle gerilim düşümü sınırı (%{vdLimit}) sağlanamıyor', { vdLimit: fmt(vdLimit) }));
      S = SECTIONS[SECTIONS.length - 1];
    }
  }
  const r = evalS(S);
  if (!r) return { ok: false, S, auto, iz: null, theta: null, drop: null, okIz: false, okVd: null, sIz, sVd, Ireq, Iop, L, U, vdLimit, gap, vdGap, notes: [...notes, t('Kesit {S} mm² veri tablosunda yok', { S: fmt(S) })] };
  if (!r.iz.verified) notes.push(t('Iz gösterge veriden (doğrulanmamış) alındı'));
  if (L == null) notes.push(t('Kablo uzunluğu girilmedi: kesit yalnız akım taşımaya göre, gerilim düşümü hesaplanmadı'));
  else if (vdGap.length) notes.push(t('Gerilim düşümü kontrol edilemedi: {v} girilmedi', { v: vdGap.join(', ') }));
  if (Ireq == null) notes.push(t('Akım taşıma kontrol edilemedi: gerekli akım girilmedi'));
  const okIz = gap.length && r.okIz ? null : r.okIz, okVd = gap.length && r.okVd !== false ? null : r.okVd;
  const drop = gap.length && okVd === null ? { R: null, dU: null, pct: null, P: null } : r.drop;
  if (gap.length) notes.push(t('kontrol edilemedi: {v} girilmemiş', { v: gap.join(', ') }));
  return { ok: birlesik([okIz, okVd]), S, auto, iz: r.iz, theta: r.theta, drop, okIz, okVd, sIz, sVd, Ireq, Iop, L, U, vdLimit, gap, vdGap, notes };
}

/** Kablo gösterimi: "H1Z2Z2-K 1×6 mm²" */
export const cableLabel = (S, n = 1, num = fmt) => `H1Z2Z2-K ${n > 1 ? n + '×' : ''}1×${num(S)} mm²`;

function fmt(v, d = 2) { return v == null || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d }); }
/** Çıktı dilinde sayı ve kablo etiketi (tek hat şeması, proje dosyası) */
export function fmtOut(v, d = 2) { return v == null || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d }); }
export const cableLabelOut = (S, n = 1) => cableLabel(S, n, fmtOut);
export { fmt as fmtTR };
