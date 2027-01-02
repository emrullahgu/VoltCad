// Topraklama yöntem profili — izin verilen dokunma gerilimi UTp(tf) için TEK seçim yeri (Dalga 3, earthlp).
// Saf mantık, DOM yok. Arayüz: src/ext/earthlp.js (TOPRAKYONTEM), kullanan: src/earthgrid.js (ieee80), src/ext/earthgrid.js.
// Belge: docs/features/earthlp.md · Testler: tests/earthing-method.test.js
//
// Profiller (veri koda gömülmez; data/regs/earthing/*.json, alanlar {surum, kaynak_madde, kullanici_dogruladi, noktalar}):
//   en50522  EN 50522:2010 Ek B izin verilen dokunma gerilimi eğrisi (sayısal noktalar doğrulanmamış olarak dağıtılır)
//   tr       TR Elektrik Tesislerinde Topraklamalar Yönetmeliği eğrisi (HD 637 S1 kökenli; EN 50522 ile aynı değil) — boş dağıtılır,
//            kullanıcı yönetmelikten okuduğu noktaları girer
//   manual   eğri kullanılmaz; yalnız elle girilen UTp
//
// Bağıntılar (yeniden türetilmiş; madde numaraları lisanslı metinden doğrulanmalı):
//   UTp(tf)  komşu iki nokta (t1, U1), (t2, U2) arasında log-log doğrusal enterpolasyon:
//            log U = log U1 + (log tf − log t1)·(log U2 − log U1)/(log t2 − log t1)
//            tf < t_min → U(t_min), tf > t_max → U(t_max) (eğri uçlarında sabit; uyarı yazılır)
//   UE       toprak potansiyel yükselmesi (EPR) UE = r·IE·ZE   (EN 50522 5.4 / Ek: r azalma katsayısı, IE = 3I0 toprak arıza akımı,
//            ZE topraklama empedansı ≈ ağ direnci Rg)
//   Ölçüt    UE ≤ UTp ise dokunma gerilimi ayrıca kanıtlanmaz; aksi halde hesaplanan dokunma gerilimi (Em) ≤ UTp aranır
//            (EN 50522 6.2 tasarım akışı; ek önlemler (M) ve 2·UTp / 4·UTp basamakları bu modülde DEĞERLENDİRİLMEZ)
import EN50522 from '../../data/regs/earthing/en50522.json' with { type: 'json' };
import TR_ETTY from '../../data/regs/earthing/tr-topraklama.json' with { type: 'json' };
import { fmtNum, numLocale, t, tOut, getOutLang } from '../i18n.js';
import { tData } from '../i18n-data.js';

export const PROFILE_FORMAT = 'voltcad-earthing-utp';
export const PROFILE_IDS = ['en50522', 'tr'];
export const METHODS = [
  { id: 'en50522', label: t('EN 50522 (UTp(tf) eğrisi)') },
  { id: 'tr', label: t('TR Topraklamalar Yönetmeliği (UTp(tf) eğrisi)') },
  { id: 'manual', label: t('Elle UTp (eğri yok)') },
];
export const DEFAULT_METHOD = 'en50522';
export const EXT_KEY = 'earthing';
const MAX_POINTS = 64;
/** Eğri bu süreden sonra sabit sayılır (EN 50522 eğrisi 10 s'de biter); daha erken biten eğrinin ucu ötesinde UTp bilinmez, daha küçüktür */
const CURVE_END_S = 10;

const num = (v) => (v === '' || v == null ? NaN : typeof v === 'number' ? v : +String(v).trim().replace(',', '.'));
const str = (v, n = 400) => (v == null ? '' : String(v).trim().slice(0, n));

/**
 * Ham profil (JSON) → doğrulanmış profil. Geçersiz noktalar atılır (errors'a yazılır); noktalar tf'ye göre sıralanır,
 * yinelenen tf'lerden ilki kalır. Girdi değişmez.
 */
export function normalizeProfile(raw, fallbackId = 'kullanici') {
  const o = raw && typeof raw === 'object' ? raw : {};
  const errors = [];
  const pts = [];
  const seen = new Set();
  for (const p of Array.isArray(o.noktalar) ? o.noktalar.slice(0, MAX_POINTS) : []) {
    const tf = num(Array.isArray(p) ? p[0] : p?.tf), u = num(Array.isArray(p) ? p[1] : p?.UTp);
    if (!(tf > 0) || !(u > 0) || !Number.isFinite(tf) || !Number.isFinite(u)) { errors.push(t('Geçersiz nokta: {p}', { p: JSON.stringify(p) })); continue; }
    if (seen.has(tf)) { errors.push(t('Yinelenen tf = {tf} s atıldı', { tf })); continue; }
    seen.add(tf); pts.push([tf, u]);
  }
  pts.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < pts.length; i++) if (pts[i][1] > pts[i - 1][1]) errors.push(t('UTp, tf = {v} s noktasında artıyor (eğri azalan olmalı) — veri denetlenmeli', { v: pts[i][0] }));
  return {
    format: PROFILE_FORMAT, id: str(o.id, 40) || fallbackId, ad: str(o.ad, 200), surum: str(o.surum), kaynak_madde: str(o.kaynak_madde),
    kullanici_dogruladi: o.kullanici_dogruladi === true, dogrulama_tarihi: str(o.dogrulama_tarihi, 40) || null, dogrulayan: str(o.dogrulayan, 120) || null,
    aciklama: str(o.aciklama, 1000), noktalar: pts, errors,
  };
}

const BUILTIN = Object.freeze({ en50522: normalizeProfile(EN50522, 'en50522'), tr: normalizeProfile(TR_ETTY, 'tr') });
/** Dağıtılan (yerleşik) profil ya da null */
export function builtinProfile(id) { return BUILTIN[id] ? structuredClone(BUILTIN[id]) : null; }

/**
 * Proje geçersiz kılması ile etkin profil. override: {noktalar?, surum?, kaynak_madde?, kullanici_dogruladi?, dogrulama_tarihi?, dogrulayan?}
 * Kullanıcı nokta girerse yerleşik noktaların yerine geçer; doğrulama bayrağı YALNIZ override'dan gelir (yerleşik veri hep doğrulanmamış
 * sayılabilir, kullanıcı işaretler).
 */
export function effectiveProfile(id, override = null) {
  const base = builtinProfile(id);
  if (!base) return null;
  if (!override || typeof override !== 'object') return base;
  const merged = {
    ...base,
    surum: str(override.surum) || base.surum,
    kaynak_madde: str(override.kaynak_madde) || base.kaynak_madde,
    kullanici_dogruladi: override.kullanici_dogruladi === true,
    dogrulama_tarihi: str(override.dogrulama_tarihi, 40) || null,
    dogrulayan: str(override.dogrulayan, 120) || null,
    noktalar: Array.isArray(override.noktalar) && override.noktalar.length ? override.noktalar : base.noktalar,
  };
  const n = normalizeProfile(merged, id);
  n.userPoints = Array.isArray(override.noktalar) && override.noktalar.length > 0;
  return n;
}

/**
 * Log-log enterpolasyon. points: [[x, y]] (x artan, x, y > 0).
 * @returns {{y: number, clamped: 'low'|'high'|null}|null} (en az 1 nokta gerekir; tek noktada sabit)
 */
export function interpLogLog(points, x) {
  if (!Array.isArray(points) || !points.length || !(x > 0)) return null;
  const P = points;
  if (P.length === 1) return { y: P[0][1], clamped: x === P[0][0] ? null : x < P[0][0] ? 'low' : 'high' };
  if (x <= P[0][0]) return { y: P[0][1], clamped: x < P[0][0] ? 'low' : null };
  const last = P[P.length - 1];
  if (x >= last[0]) return { y: last[1], clamped: x > last[0] ? 'high' : null };
  let i = 1;
  while (i < P.length - 1 && P[i][0] < x) i++;
  const [x1, y1] = P[i - 1], [x2, y2] = P[i];
  if (x === x2) return { y: y2, clamped: null };
  const k = (Math.log(x) - Math.log(x1)) / (Math.log(x2) - Math.log(x1));
  return { y: Math.exp(Math.log(y1) + k * (Math.log(y2) - Math.log(y1))), clamped: null };
}

/** Profil eğrisinden UTp(tf) */
export function utpAt(profile, tf) {
  if (!profile) return { ok: false, error: t('Profil yok'), errorOut: tOut('Profil yok') };
  if (!(tf > 0)) return { ok: false, error: t('Arıza süresi tf > 0 olmalı'), errorOut: tOut('Arıza süresi tf > 0 olmalı') };
  if (!profile.noktalar?.length) return { ok: false, error: t('"{ad}" profilinde UTp(tf) noktası tanımlı değil', { ad: tData(profile.ad || profile.id) }), errorOut: tOut('"{ad}" profilinde UTp(tf) noktası tanımlı değil', { ad: profile.ad || profile.id }) };
  const r = interpLogLog(profile.noktalar, tf);
  return { ok: true, UTp: r.y, clamped: r.clamped };
}

/**
 * Proje ayarı (project.ext.earthing) — salt okunur. Yöntem hiç seçilmemişse method = null: eski davranış (yalnız elle UTp; eğri
 * kullanılmaz — eski projelerin sonuçları değişmez). TOPRAKYONTEM / TOPRAKAG formundan seçilince eğri devreye girer.
 */
export function projectEarthing(project) {
  const x = project?.ext?.[EXT_KEY];
  const method = METHODS.some((m) => m.id === x?.method) ? x.method : null;
  const profiles = x?.profiles && typeof x.profiles === 'object' ? x.profiles : {};
  return { method, profiles };
}

/** IEEE 80 (src/earthgrid.js ieee80) girdisine proje yöntemini ekler (kopya): {earthMethod, earthOverride} */
export function withEarthMethod(st, project) {
  const pe = projectEarthing(project);
  return { ...st, earthMethod: pe.method, earthOverride: pe.profiles?.[pe.method] || null };
}

/** Yöntem etiketi */
export const methodLabel = (id) => METHODS.find((m) => m.id === id)?.label || String(id || '—');

/**
 * İzin verilen dokunma gerilimi kaynağını çözer (tek kural):
 *   1) elle UTp > 0 girilmişse o kullanılır (geriye uyumluluk; eğriden önce gelir); yazılmış geçersiz değerde UTp yok
 *   2) yöntem en50522 / tr ve profilde nokta varsa UTp = eğri(tf)
 *   3) aksi halde UTp yok (denetlenmedi)
 * @param {{method?: string, tf?: number, manual?: number|string, override?: object}} o
 * @returns {{UTp: number|null, source: 'manual'|'curve'|'none', method: string|null, profile: object|null, verified: boolean|null,
 *            clamped: string|null, beyond?: boolean (tf eğrinin bittiği yerden uzun: UTp yalnız üst sınır, uygunluk kanıtlamaz), unverified: boolean, missingCurve: boolean, text: string, warnings: string[]}}
 */
export function resolveUTp(o = {}) {
  const warnings = [], warningsOut = []; // …Out: rapor (belgenin çıktı dili, profil verisi aynen)
  const manual = num(o.manual);
  const method = METHODS.some((m) => m.id === o.method) ? o.method : null;
  const profile = method && method !== 'manual' ? effectiveProfile(method, o.override) : null;
  const head = profile ? { id: profile.id, ad: profile.ad, surum: profile.surum, kaynak_madde: profile.kaynak_madde, kullanici_dogruladi: profile.kullanici_dogruladi, userPoints: !!profile.userPoints } : null;
  if (manual > 0) {
    return { UTp: manual, source: 'manual', method, profile: head, verified: null, clamped: null, unverified: false, missingCurve: false,
      text: t('UTp = {manual} V (elle girildi{v})', { manual: fmt(manual, 0), v: profile ? t('; {ad} eğrisi yerine', { ad: tData(profile.ad || profile.id) }) : '' }),
      textOut: tOut('UTp = {manual} V (elle girildi{v})', { manual: fmtOut(manual, 0), v: profile ? tOut('; {ad} eğrisi yerine', { ad: profile.ad || profile.id }) : '' }), warnings, warningsOut };
  }
  if (!(o.manual === '' || o.manual == null)) { // yazılmış 0 / eksi / okunamayan değer: eğriye düşülmez, UTp yok
    const a = { UTp: String(o.manual) };
    return { UTp: null, source: 'none', method, profile: head, verified: null, clamped: null, unverified: false, missingCurve: false,
      text: t('elle girilen UTp geçersiz ({UTp})', a), textOut: tOut('elle girilen UTp geçersiz ({UTp})', a), warnings, warningsOut };
  }
  if (profile) {
    const tf = num(o.tf);
    const r = utpAt(profile, tf);
    if (r.ok) {
      if (r.clamped === 'low') { warnings.push(t('tf = {tf} s eğrinin en küçük süresinden kısa: UTp eğrinin ilk noktasında sabit alındı', { tf: fmt(tf, 3) })); warningsOut.push(tOut('tf = {tf} s eğrinin en küçük süresinden kısa: UTp eğrinin ilk noktasında sabit alındı', { tf: fmtOut(tf, 3) })); }
      if (r.clamped === 'high') { warnings.push(t('tf = {tf} s eğrinin en büyük süresinden uzun: UTp eğrinin son noktasında sabit alındı', { tf: fmt(tf, 3) })); warningsOut.push(tOut('tf = {tf} s eğrinin en büyük süresinden uzun: UTp eğrinin son noktasında sabit alındı', { tf: fmtOut(tf, 3) })); }
      for (const e of profile.errors) { warnings.push(t('Profil verisi: {e}', { e })); warningsOut.push(tOut('Profil verisi: {e}', { e })); }
      const unverified = !profile.kullanici_dogruladi;
      if (unverified) {
        warnings.push(t('{ad} eğrisi kullanıcı tarafından doğrulanmadı (TOPRAK.VERI) — kaynak: {kaynak_madde}', { ad: tData(profile.ad || profile.id), kaynak_madde: tData(profile.kaynak_madde || '—') }));
        warningsOut.push(tOut('{ad} eğrisi kullanıcı tarafından doğrulanmadı (TOPRAK.VERI) — kaynak: {kaynak_madde}', { ad: profile.ad || profile.id, kaynak_madde: profile.kaynak_madde || '—' }));
      }
      return { UTp: r.UTp, source: 'curve', method, profile: head, verified: profile.kullanici_dogruladi, clamped: r.clamped, unverified, broken: profile.errors.length > 0, missingCurve: false, beyond: r.clamped === 'high' && profile.noktalar[profile.noktalar.length - 1][0] < CURVE_END_S,
        text: t('UTp(tf = {tf} s) = {UTp} V — {ad}; {surum}; {kaynak_madde}; log-log enterpolasyon; {v}', { tf: fmt(tf, 3), UTp: fmt(r.UTp, 1), ad: tData(profile.ad || profile.id), surum: tData(profile.surum) || t('sürüm —'), kaynak_madde: tData(profile.kaynak_madde) || t('madde —'), v: profile.kullanici_dogruladi ? t('kullanıcı doğruladı') : t('DOĞRULANMADI') }),
        textOut: tOut('UTp(tf = {tf} s) = {UTp} V — {ad}; {surum}; {kaynak_madde}; log-log enterpolasyon; {v}', { tf: fmtOut(tf, 3), UTp: fmtOut(r.UTp, 1), ad: profile.ad || profile.id, surum: profile.surum || tOut('sürüm —'), kaynak_madde: profile.kaynak_madde || tOut('madde —'), v: profile.kullanici_dogruladi ? tOut('kullanıcı doğruladı') : tOut('DOĞRULANMADI') }),
        warnings, warningsOut };
    }
    warnings.push(r.error); warningsOut.push(r.errorOut);
    return { UTp: null, source: 'none', method, profile: head, verified: profile.kullanici_dogruladi, clamped: null, unverified: true, missingCurve: !profile.noktalar.length,
      text: t('UTp belirlenemedi: {error}', { error: r.error }), textOut: tOut('UTp belirlenemedi: {error}', { error: r.errorOut }), warnings, warningsOut };
  }
  return { UTp: null, source: 'none', method, profile: null, verified: null, clamped: null, unverified: false, missingCurve: false,
    text: method === 'manual' ? t('UTp girilmedi (elle yöntem)') : t('UTp belirlenmedi'), textOut: method === 'manual' ? tOut('UTp girilmedi (elle yöntem)') : tOut('UTp belirlenmedi'), warnings, warningsOut };
}

/**
 * UTp ile uygunluğun kanıtlanamama nedeni: 'missing' (yöntem seçili, UTp yok), 'broken' (eğri artıyor ya da noktası geçersiz), 'beyond' (süre eğrinin
 * dışında), 'unverified' (eğriyi kullanıcı doğrulamadı); null: UTp kullanılabilir ya da yöntem seçilmemiş (denetlenmez)
 */
export function utpDoubt(utp) {
  if (!utp) return null;
  if (utp.UTp == null) return utp.method ? 'missing' : null;
  return utp.broken ? 'broken' : utp.beyond ? 'beyond' : utp.unverified ? 'unverified' : null;
}

/** Toprak potansiyel yükselmesi UE = r·IE·ZE [V] (r boş → 1) */
export function earthPotentialRise({ r = 1, IE, ZE }) {
  const rr = num(r) > 0 ? num(r) : 1, I = num(IE), Z = num(ZE);
  if (!(I > 0) || !(Z > 0)) return null;
  return rr * I * Z;
}

/**
 * EN 50522 / TR değerlendirmesi: UE ve dokunma gerilimi UTp ile karşılaştırılır.
 * @param {{method, tf, manual, override, r, IE, ZE, UT}} o UT: hesaplanan dokunma (ağ) gerilimi [V] (ör. IEEE 80 Em)
 */
export function evaluateEarthing(o = {}) {
  const utp = resolveUTp(o);
  const UE = earthPotentialRise({ r: o.r, IE: o.IE, ZE: o.ZE });
  const UT = num(o.UT);
  const checks = {};
  if (utp.UTp != null && UE != null) checks.ue = UE <= utp.UTp;
  if (utp.UTp != null && UT >= 0) checks.ut = UT <= utp.UTp;
  const met = checks.ue === true || checks.ut === true, ok = utp.UTp == null || (met && utpDoubt(utp)) ? null : met;
  return { utp, UE, UT: UT >= 0 ? UT : null, ratio: utp.UTp && UE != null ? UE / utp.UTp : null, checks, ok };
}

/**
 * Eğri metninin tamamını denetler: tek satır bile okunamaz, yinelenir ya da eğri boşsa hiçbiri kabul edilmez (yarım eğri uçta
 * sabit alınıp UTp'yi büyük gösterirdi). @returns {{points, errors}} errors doluysa points kullanılmaz
 */
export function checkPoints(text) {
  const { points, errors } = parsePoints(text), seen = new Set();
  for (const [tf] of points) { if (seen.has(tf)) errors.push(t('tf = {tf} s birden çok satırda', { tf: fmt(tf, 4) })); seen.add(tf); }
  const P = [...points].sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < P.length; i++) if (P[i][0] > P[i - 1][0] && P[i][1] > P[i - 1][1]) errors.push(t('UTp, tf = {v} s noktasında artıyor (eğri azalan olmalı) — veri denetlenmeli', { v: fmt(P[i][0], 4) }));
  if (!points.length && !errors.length) errors.push(t('En az bir nokta girin'));
  if (points.length > MAX_POINTS) errors.push(t('Nokta sayısı en çok {n} olabilir', { n: MAX_POINTS }));
  return { points, errors };
}

/** "tf UTp" satırları (ayırıcı: boşluk, ; ya da sekme; ondalık virgül kabul) → [[tf, UTp]] */
export function parsePoints(text) {
  const out = [], errors = [];
  for (const line of String(text || '').split(/\r\n|\r|\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const parts = s.split(/[;\t ]+/).filter(Boolean);
    const tf = num(parts[0]), u = num(parts[1]);
    if (parts.length !== 2 || !(tf > 0) || !(u > 0) || !Number.isFinite(tf + u)) { errors.push(t('Okunamadı: "{s}"', { s })); continue; }
    out.push([tf, u]);
  }
  return { points: out, errors };
}
/** [[tf, UTp]] → metin (tr-TR ondalık virgül) */
export const formatPoints = (pts) => (pts || []).map(([tf, u]) => `${fmtNum(+tf, 4)} ${fmtNum(+u, 2)}`).join('\n');

/** TOPRAK.VERI ham bulgusu (doğrulanmamış / tanımsız eğri) ya da null */
export function verifyFinding(utp, where = 'Topraklama') {
  if (!utp) return null;
  if (utp.source === 'curve' && utp.broken) {
    return { code: 'TOPRAK.VERI', severity: 'unchecked', key: `${utp.method}|broken`,
      message: t('{where}: {ad} eğrisinde hatalı nokta var (UTp süre uzadıkça artamaz), dokunma gerilimi kontrol edilemedi', { where, ad: tData(utp.profile?.ad || utp.method) }) };
  }
  if (utp.source === 'curve' && utp.unverified) {
    return { code: 'TOPRAK.VERI', severity: 'unchecked', key: `${utp.method}|unverified`,
      message: t('{where}: UTp {ad} eğrisinden alındı, eğri kullanıcı tarafından doğrulanmadı ({kaynak_madde})', { where, ad: tData(utp.profile?.ad || utp.method), kaynak_madde: tData(utp.profile?.kaynak_madde) || t('kaynak —') }) };
  }
  if (utp.source === 'none' && utp.missingCurve) {
    return { code: 'TOPRAK.VERI', severity: 'unchecked', key: `${utp.method}|missing`,
      message: t('{where}: {ad} profilinde UTp(tf) eğrisi tanımlı değil ve elle UTp girilmedi — dokunma gerilimi yönetmelik sınırıyla kontrol edilemedi', { where, ad: tData(utp.profile?.ad || utp.method) }) };
  }
  return null;
}

function fmtOut(v, d = 2) { return v == null || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d }); }
function fmt(v, d = 2) { return v == null || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d }); }
