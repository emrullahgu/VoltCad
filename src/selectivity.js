// Seçicilik (koruma koordinasyonu) — standart tanımlı noktalarla.
//
// IEC 60898-1 (MCB) zaman–akım karakteristiği, standartta tanımlı noktalar:
//   1,13·In : 1 saat içinde AÇMAMALI (geleneksel açmama akımı)
//   1,45·In : 1 saat içinde AÇMALI (geleneksel açma akımı)
//   2,55·In : 1 s < t < 60 s (In ≤ 32 A), 1 s < t < 120 s (In > 32 A)
//   Ani açma: B 3·In'de t ≥ 0,1 s (açmaz) / 5·In'de t < 0,1 s (açar); C 5/10·In; D 10/20·In
// Bu noktalar arası gerçek eğri üreticiye özgüdür; burada noktalar log-log doğrularla birleştirilerek
// en geç açma (üst) ve en erken açma (alt) sınırları elde edilir (bant). Kesin değerlendirme üretici eğrisi/tablosu ister.
//
// MCCB (IEC 60947-2): ani açma ayarı Ii için ±%20 tolerans kabulüyle en erken açma 0,8·Ii, en geç 1,2·Ii.

import { inkOn } from './chartink.js';
import P from '../data/tcc/tolerance-presets.json' with { type: 'json' };
import { evaluatePair, worseGround, groundText, confirmText, instantText, basisText } from './tcc/coord.js';
import { rangeText } from './tcc/overlays.js';
import { tccFromLegacy, tccFromCatalog, normalizeTccDevice, applySetting, assumedIi, recordIiX, recordEtuRanges, iiLowX, deviceBand, deviceLabel } from './tcc/devices.js';
import { breakingCapacity } from './catalog.js';
import { t, tOut, N_, fmtNum, fmtNumOut, getLang } from './i18n.js';
import { curveShown } from './readmark.js';

/** Ani açma bölgesi (×In). K ve Z standart dışıdır: tipik üretici aralığı (tek kaynak: data/tcc/tolerance-presets.json) */
export const MAG = P.mcb.mag;

// ---- cetvel satırının koruma cihazı (devre ya da tali pano çıkışı) ----
/** 125 A üstü IEC 60898-1 kapsamı dışıdır: kompakt şalter (IEC 60947-2) */
export const isMccbSize = (In) => +In > 125;
const rowIn = (r) => +(r?.InUsed ?? r?.In) || 0;
/** Satırın cihazı kompakt şalter mi (125 A üstü ya da devKind: 'MCCB') */
export const isMccbRow = (r) => isMccbSize(rowIn(r)) || String(r?.devKind || '').toUpperCase() === 'MCCB';
/** Pano ana şalteri kompakt şalter mi (In: kullanılan anma akımı; 125 A üstünde seçili tür MCB olsa da) */
export const isMccbMain = (pn, In) => pn?.mainKind === 'MCCB' || isMccbSize(In);
/** Kompakt şalterin girilen ani açma ayarı Ii (A); boşsa ya da In'den küçükse (×In yazılmış) null */
export const rowIi = (r) => (+r?.Ii > 0 && +r.Ii >= rowIn(r) ? +r.Ii : null);
/** Otomatik sigortada girilen enerji sınıfı 3 ise cihazın Icn değeri (A), değilse null. kA: cihazın kendi Icn değeri, yoksa panonunki */
export const class3Icn = (ecl, kA) => (+ecl === 3 && +kA > 0 && +kA <= 200 ? Math.round(+kA * 1000) : null);
/** Kaydın kendi sınıfı ve I²t verisi yoksa panoda girilen değerler (kaydın verisi önceliklidir) */
const withLet = (d, icn3, lt = null) => { if (d && icn3 && d.parametric.model === 'MCB-60898') d.device.icn3 ||= icn3; if (d && lt && !d.letThrough.i2t.length) d.letThrough.i2t = [lt]; return d; };
/** Satırın cihaz tanımı; Ii girilmemiş kompakt şalterde ayar 10·In kabul edilir */
export const rowDevice = (r, curve = 'B') => (isMccbRow(r) ? { kind: 'MCCB', In: rowIn(r), Ii: rowIi(r) ?? 10 * rowIn(r) } : { kind: 'MCB', curve: r.curve || curve, In: r.InUsed, ...(r.icn3 ? { icn3: r.icn3 } : {}) });
/** Ani açmama sınırının (kalkış, üst cihaz olarak seçicilik) cihazı: Ii girilmemişse güvenli taraf — seçili eğrinin alt sınırı, en çok 8·In */
export const rowDeviceLow = (r, curve = 'B') => { const d = rowDevice(r, curve); return d.kind === 'MCB' || rowIi(r) ? d : { ...d, Ii: iiLowX(r.curve || curve) * d.In }; };
/** Seçicilik görünümlerinin ortak cihazı (pano, BOYUTLANDIR, TCC, ARIZASIM): Ii girilmemişse üst cihaz olarak en küçük (IiLo), alt cihaz olarak en büyük (Ii) kabul */
export const rowDeviceSel = (r, curve = 'B') => { const d = rowDevice(r, curve); return d.kind === 'MCB' || rowIi(r) ? d : { ...d, IiLo: rowDeviceLow(r, curve).Ii }; };

// ---- cihazın kendi kaydı (katalog / satır TCC eğrisi) ----
let catalogFn = null;
/** Katalog arayıcısını bağlar: (id) => kayıt | null (src/ext/catalog.js). Bağlı değilse yalnız pano alanları kullanılır. Dönüş: bağı kaldırır */
export function setDeviceCatalog(fn) { const prev = catalogFn; catalogFn = typeof fn === 'function' ? fn : null; return () => { catalogFn = prev; }; }
/** Kimlikten katalog kaydı; catalog verilmezse bağlı arayıcı */
export function catalogRecord(id, catalog = null) {
  const fn = typeof catalog === 'function' ? catalog : catalogFn;
  if (!id || !fn) return null;
  try { return fn(id) || null; } catch { return null; }
}
/** Kaydın anma akımları (A) */
const recIns = (rec) => [].concat(rec?.electrical?.In ?? []).map(Number).filter((x) => x > 0);
/** Kayıtta bu anma akımı var mı; akımı yazılmamış kayıt için söylenemez, engel sayılmaz */
const recHasIn = (rec, In) => { const L = recIns(rec); return !L.length || !(In > 0) || L.some((x) => Math.abs(x - In) <= 1e-6 * x); };
/** Ayarlı kompakt / açık şalter: kayıtta gövde akımı, cetvelde aşırı yük ayarı yazılıysa (160 A gövde, Ir 0,7–1, satırda 125 A) ayarı kapsayan en küçük gövde akımı; yoksa null */
function recFrame(rec, In) {
  const k = [].concat(rec?.trip?.params?.Ir ?? []).map(Number).filter((x) => x > 0 && x <= 1);
  if (!(In > 0) || k.length < 2 || !['MCCB', 'ACB'].includes(rec.kind)) return null;
  const L = recIns(rec).filter((x) => x > In * (1 + 1e-6) && In / x >= Math.min(...k) - 1e-9 && In / x <= Math.max(...k) + 1e-9);
  return L.length ? Math.min(...L) : null;
}
/**
 * Satırın devre koruması ve KAK kaydı devreye uyuyor mu: kutup sayısı (3 fazda en az 3, tek fazda 1P ya da 1P+N; KAK en az 2) ve KAK anma akımının
 * devre korumasına ve yüke yetmesi. Yalnız bağlı ve bulunan kayıtlar denetlenir. o: {three, In: korumanın akımı, Ib}
 * @returns {{k: 'poles'|'rcdPoles'|'noPoles'|'rcdIn'|'noRcdIn', id: string, n?: number, In?: number, need?: number}[]}
 */
export function recordMisfits(r, { three, In = 0, Ib = 0 }, catalog = null) {
  const out = [], rcd = r?.rcd && r.rcdCatalogId !== r.catalogId ? r.rcdCatalogId : null;
  for (const id of [r?.catalogId, rcd]) {
    const rec = id && catalogRecord(id, catalog), n = +rec?.electrical?.poles || 0;
    if (!rec || (rec.kind === 'FUSE' && id !== rcd)) continue; // sigorta buşonu tek kutupludur, 3 fazda üç adet takılır
    if (three ? n > 0 && n < 3 : id === rcd && n === 1) out.push({ k: three ? 'poles' : 'rcdPoles', id, n });
    else if (three && !n) out.push({ k: 'noPoles', id });
    if (id !== rcd) continue;
    const max = Math.max(0, ...recIns(rec)), need = Math.max(+In || 0, +Ib || 0);
    if (!max) out.push({ k: 'noRcdIn', id }); else if (max < need - 1e-9) out.push({ k: 'rcdIn', id, In: max, need });
  }
  return out;
}
/**
 * Katalog kaydından cihaz (bütün seçicilik görünümleri ortak). Pano alanı kayıtla çelişiyorsa (kayıt uygulandıktan sonra tür, eğri ya da
 * kayıtta bulunmayan bir In yazılmış) kayıt artık o cihazı anlatmaz: null, pano alanları geçerlidir. Girilen Ii (A) kaydın ayarının yerine geçer.
 */
export function recordDevice(rec, { In, Ii = null, curve = '', kind = '' } = {}) {
  let d = null;
  const has = recHasIn(rec, In), F = has ? In : recFrame(rec, In);
  if (!F && !has) return null;
  try { d = rec ? tccFromCatalog(rec, F) : null; } catch { d = null; }
  if (!d) return null;
  const m = d.parametric.model, mcb = m === 'MCB-60898', brk = m === 'TM-60947' || m === 'ETU-LSIG';
  if ((mcb && (kind === 'MCCB' || (curve && curve !== d.device.curve))) || (brk && kind === 'MCB')) return null;
  if (m === 'ETU-LSIG') { const a = recordEtuRanges(rec); if (Object.keys(a).length) d.parametric.assumedSet = a; } // tek değeri olmayan ayar: üstte en küçük, altta en büyük
  if (brk && !has) applySetting(d, 'Ir', In / F);
  if (brk && +Ii > 0) applySetting(d, 'Ii', +Ii / d.device.In);
  else if (m === 'TM-60947' && assumedIi(d) && rec.trip?.params?.Ii == null) d.parametric.assumedIi[0] = iiLowX(curve || 'C');
  return d;
}
/**
 * Ana şalterin girilen Ii ayarı (A); yoksa null. rec: ana şalterin katalog kaydı — kayıt Ii vermiyorsa, eski sürümün kayıtla birlikte
 * yazdığı mainIix = 10 (ve mainIi = 10·In) girilmiş ayar değil kabuldür; kayıt katalogda yoksa da öyle (kaydın Ii verip vermediği bilinemez). Eski sürüm Ii'yi yalnız Ii_x alanından okurdu: kayıtta Ii varsa o geçerlidir.
 */
export function mainIiOf(pn, In, rec = catalogRecord(pn.mainCatalogId)) {
  const made = (!!rec || !!pn.mainCatalogId) && !(+rec?.trip?.params?.Ii_x > 0) && +pn.mainIix === 10, k = made ? recordIiX(rec) : +pn.mainIix, x = k > 0 ? k * ((!recHasIn(rec, In) && recFrame(rec, In)) || In) /* Ii gövde akımının katıdır */ : null;
  return +pn.mainIi > 0 && +pn.mainIi >= +(In || 0) /* In'den küçükse A yerine kat yazılmıştır: rowIi gibi girilmemiş sayılır */ && !(made && Math.abs(+pn.mainIi - 10 * In) < 1e-6) ? +pn.mainIi : x;
}
/** Ana şalterin panoda girilen enerji sınıfı ve I²t değeri: {icn3?, let?: [Icn (A), I²t]}; Icn'e kadar geçerlidir. Sigortayla korunan panoda seçiciliği kanıtlar */
export function mainLet(pn, rec = catalogRecord(pn?.mainCatalogId)) {
  const kA = (rec && breakingCapacity(rec)) || +pn?.Icn, icn3 = class3Icn(pn?.mainEcl, kA);
  return { ...(icn3 ? { icn3 } : {}), ...(+pn?.mainI2t > 0 && +pn.mainIn > 0 && kA > 0 && kA <= 200 ? { let: [kA * 1000, +pn.mainI2t] } : {}) };
}
/** Ana şalterin katalog kaydından cihazı (yoksa ya da pano alanlarıyla çelişiyorsa null) */
export function mainOwnDevice(pn, In, catalog = null) {
  const rec = catalogRecord(pn.mainCatalogId, catalog);
  const l = mainLet(pn, rec);
  return rec && In > 0 ? withLet(recordDevice(rec, { In, Ii: mainIiOf(pn, In, rec), curve: pn.mainCurve, kind: isMccbMain(pn, In) ? 'MCCB' : pn.mainKind }), l.icn3, l.let) : null;
}
/** Satırın kendi cihaz kaydı: açık eğri (row.tcc) > katalog kaydı (row.catalogId); yoksa null */
export function rowOwnDevice(r, catalog = null, In = rowIn(r)) {
  if (!(In > 0)) return null;
  if (r?.tcc && typeof r.tcc === 'object') { const d = normalizeTccDevice(r.tcc); d.device.In = d.device.In || In; return d; }
  const dk = String(r?.devKind || '').toUpperCase(), kind = isMccbSize(In) ? 'MCCB' : dk === 'MCB' || dk === 'MCCB' ? dk : '';
  return withLet(recordDevice(catalogRecord(r?.catalogId, catalog), { In, Ii: rowIi({ ...r, InUsed: In }), curve: r?.curve, kind }), r?.icn3);
}
const recState = (id, catalog, In, fits) => {
  if (!id || !(typeof catalog === 'function' || catalogFn)) return null; // katalog bağlı değilse kaydın olup olmadığı söylenemez
  const rec = catalogRecord(id, catalog);
  return { id, rec, state: !rec ? 'missing' : !recHasIn(rec, In) && !recFrame(rec, In) ? 'rating' : fits(rec) ? 'ok' : 'changed' };
};
/** Satırın katalog kaydının durumu: null (kayıt seçilmemiş) | {id, rec, state: 'ok' | 'missing' (bu katalogda yok) | 'changed' (tür / eğri kayıtla uyuşmuyor) | 'rating' (kayıtta bu In yok)} */
export const rowRecordState = (r, catalog = null, In = rowIn(r)) => (In > 0 ? recState(r?.catalogId, catalog, In, () => !!rowOwnDevice({ ...r, tcc: null }, catalog, In)) : null);
/** Ana şalterin katalog kaydının durumu (rowRecordState gibi) */
export const mainRecordState = (pn, In, catalog = null) => (In > 0 ? recState(pn?.mainCatalogId, catalog, In, () => !!mainOwnDevice(pn, In, catalog)) : null);
/** Seçicilikte satırın cihazı: kendi kaydı, yoksa cetvel alanları (rowDeviceSel) */
export const rowSelDevice = (r, curve = 'B', catalog = null) => rowOwnDevice(r, catalog) || rowDeviceSel(r, curve);
/** Cihaz adı (grafik, açıklama): TCC kaydı ya da eski biçim. out: belge dili */
export const selDeviceText = (d, out = false) => (d?.parametric ? deviceLabel(d, { out }) : d?.kind === 'MCCB' ? `MCCB ${d.In} A` : `${d?.curve || 'B'}${d?.In}`);

/** Hesapta kullanılan cihazın adı: satırın kendi kaydı (row.ownDev), yoksa cetvel alanları */
export const usedDeviceText = (r, out = false) => (r?.ownDev ? selDeviceText(r.ownDev, out) : rowDeviceText(r));
/** Satır cihazının kısa adı: "C16" ya da "MCCB 250"; aşırı yük ayarı anma akımından farklıysa "MCCB 250 (Ir 125)" */
<<<<<<< HEAD
export const rowDeviceText = (r, curve = 'B', num = fmtNumOut) => (isMccbRow(r) ? `MCCB ${r.InUsed ?? r.In}` : `${r?.curve || curve}${r?.InUsed ?? '?'}`) + (r?.IrUsed > 0 && Math.abs(r.IrUsed - (r.InUsed ?? r.In)) > 1e-6 ? ` (Ir ${num(r.IrUsed, 1)})` : '');
=======
export const rowDeviceText = (r, curve = 'B', num = fmtNumOut) => (isMccbRow(r) ? `MCCB ${r.InUsed ?? r.In}` : `${curveShown(r, curve)}${r?.InUsed ?? '?'}`) + (r?.IrUsed > 0 ? ` (Ir ${num(r.IrUsed, 1)})` : '');
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8

/**
 * Cihaz: {kind:'MCB', curve:'B'|'C'|'D'|'K'|'Z', In} veya {kind:'MCCB', In, Ii}
 * @returns {{lo:[I,t][], hi:[I,t][], magLo:number, magHi:number}} lo: en erken açma sınırı, hi: en geç açma sınırı
 */
export function band(dev) {
  const In = +dev.In;
  if (dev.kind === 'MCCB') {
    // IEC 60947-2: geleneksel açmama 1,05·In, açma 1,30·In (In ≤ 63 A: 1 saat, In > 63 A: 2 saat); ani açma Ii ± %20.
    // Isıl bölgenin ara noktaları üreticiye özgüdür: yalnız tanımlı noktalar verilir (grafikte işaret + ani açma bandı).
    const Ii = +dev.Ii || 10 * In, tc = In <= 63 ? 3600 : 7200;
    return { mccb: true, tc, magLo: 0.8 * (+dev.IiLo || Ii), magHi: 1.2 * Ii, thLo: 1.05 * In, thHi: 1.3 * In, lo: [], hi: [] };
  }
  const [m1, m2] = MAG[dev.curve] || MAG.B;
  const t255 = In <= 32 ? 60 : 120;
  const lo = [[1.13 * In, 3600], ...(m1 > 2.55 ? [[2.55 * In, 1]] : []), [m1 * In, 0.1], [m1 * In, 0.01], [Math.max(m2 * In * 10, 50 * In), 0.01]];
  const hi = [[1.45 * In, 3600], [2.55 * In, t255], [m2 * In, 0.1], [m2 * In, 0.01], [Math.max(m2 * In * 10, 50 * In), 0.01]];
  return { lo, hi, magLo: m1 * In, magHi: m2 * In, thLo: 1.13 * In, thHi: 1.45 * In };
}

/** Aynı çiftin TCC taraması (evaluatePair): {level, first (yalnız gecikmeli bölgede örtüşüyorsa), confirm}; panoda aynı çift çok yinelendiğinden önbellekli */
const DELAY_CACHE = new Map();
function tccScan(up, down, Ik) {
  const key = [up, down].flatMap((d) => [d.kind, d.curve, d.In, d.Ii, d.IiLo]).concat(Ik).join('|');
  if (!DELAY_CACHE.has(key)) {
    if (DELAY_CACHE.size > 500) DELAY_CACHE.clear();
    const r = evaluatePair(tccFromLegacy(up), tccFromLegacy(down), { Ikmax: Ik });
    DELAY_CACHE.set(key, { level: r.level, first: r.overloadOverlap && r.reason !== 'ani' && !r.noMax ? r.Is : null, confirm: r.confirm });
  }
  return DELAY_CACHE.get(key);
}

/**
 * Üst (up) ve alt (down) cihaz arası seçicilik.
 * - Aşırı yük bölgesi: alt cihazın en geç açma akımı (1,45·In_alt) ≤ üst cihazın açmama akımı (1,13·In_üst) → bantlar ayrık
 * - Kısa devre bölgesi (akım seçiciliği): Is = üst cihazın en düşük ani açma akımı; alt cihazın ani açma bölgesinin üst sınırı Is'in altında olmalı.
 *   Alt cihaz noktasındaki en büyük kısa devre akımı Ik ≤ Is ise tam seçicilik (standart noktalarla), değilse kısmi seçicilik (Is'e kadar).
 * - Gecikmeli bölge: sonuç TCC taramasıyla da doğrulanır; bantlar örtüşüyorsa Is = first = ilk örtüşme akımı, düzey taramanınkidir (kısmi / yok).
 * @param {number|null} Ik  alt cihazın bulunduğu noktadaki en büyük kısa devre akımı (A)
 */
export function selectivity(up, down, Ik = null, opts = null) {
  // TCC paketi (src/tcc): ETU / sigorta / nokta tablosu cihazları, üretici seçicilik tablosu ya da açık istek
  if (opts?.tcc || opts?.table?.length || !LEGACY.has(up?.kind) || !LEGACY.has(down?.kind)) {
    const r = tccSelectivity(up, down, Ik, opts || {});
    if (r) return r;
  }
  const U = band(up), D = band(down);
  const overload = D.thHi <= U.thLo + 1e-9;
  let Is = U.magLo;
  const magOk = D.magHi < Is; // alt cihaz Is'ten önce kesin olarak ani açar
  let level, reason = null;
  if (!magOk) level = 'yok';
  else if (Ik != null && Ik > 0) level = Ik <= Is ? 'tam' : 'kısmi';
  else level = 'kısmi?';
  // Uç noktalar yetmez: Is'e kadarki gecikmeli bölge zaman–akım taramasıyla da ayrık olmalı. Örtüşüyorsa ilk örtüşme akımından sonra
  // seçicilik güvencesi yoktur; sonuç BOYUTLANDIR ve TCC penceresiyle aynıdır (Ik ani açma bölgesindeyse ya da bilinmiyorsa "yok")
  const q = level === 'yok' ? null : tccScan(up, down, Ik > 0 ? Ik : null);
  if (q?.first) { Is = q.first; level = q.level; reason = level === 'kısmi' ? 'gecikmeli' : 'bantlar'; }
  else if (q?.level === 'bilinmiyor') { level = 'kısmi?'; reason = 'Ik'; } // Ik alt cihazın alma akımına ulaşmıyor: tarama yapılamaz, çoğunlukla A / kA karışıklığı
  return { overload, Is, magOk, level, reason, ...(q?.first ? { first: q.first } : {}), ...(level !== 'yok' && reason !== 'Ik' && q?.confirm?.length ? { confirm: q.confirm } : {}), downPick: D.thHi, downMagHi: D.magHi, upMagLo: U.magLo, Ik };
}

// tr: çeviri işlevi (t = arayüz, tOut = belge çıktı dili); anahtarlar N_ ile işaretli (çıkarıcı toplar)
const amp = (v, tr) => (tr === tOut ? fmtNumOut : fmtNum)(Math.round(v), 0, { group: true });
const levelTextIn = (s, tr) => (s.tcc && !s.ikLow ? (tr === t || typeof s.textFor !== 'function' ? s.text : s.textFor(tr)) : {
  tam: tr(N_('tam seçici (Ik ≤ Is = {is} A)'), { is: amp(s.Is, tr) }) + confirmText(s.confirm, tr),
  kısmi: (s.reason === 'gecikmeli' ? tr(N_('kısmi seçici: Is = {is} — alt cihazın gecikmeli bölgesinde bantlar örtüşüyor, ani açma bölgesi ayrık ({src})'), { is: `${amp(s.Is, tr)} A`, src: tr(N_('zaman–akım bantları')) })
    : s.ikLow === 'min' ? tr(N_('kısmi seçici: Is = {is} A\'e kadar (Ik ≥ {ik} A) — üretici seçicilik tablosuyla doğrulayın'), { is: amp(s.Is, tr), ik: amp(s.Ik, tr) })
    : s.ikLow ? tr(N_('kısmi seçici: Is = {is} A\'e kadar (Ze değerinden Ik ≥ {ik} A) — üretici seçicilik tablosuyla doğrulayın'), { is: amp(s.Is, tr), ik: amp(s.Ik, tr) })
    : tr(N_('kısmi seçici: Is = {is} A\'e kadar (Ik = {ik} A) — üretici seçicilik tablosuyla doğrulayın'), { is: amp(s.Is, tr), ik: amp(s.Ik, tr) })) + confirmText(s.confirm, tr),
  'kısmi?': s.reason === 'Ik' ? tr(N_('kontrol edilemedi: {note}'), { note: tr(N_('Ik maks = {I}, alt cihazın alma akımının ({pick}) altında — değeri ve birimini (A / kA) denetleyin'), { I: `${amp(s.Ik, tr)} A`, pick: `${amp(s.downPick, tr)} A` }) }) : tr(N_('Is = {is} A\'e kadar seçici (Ik bilinmiyor)'), { is: amp(s.Is, tr) }) + confirmText(s.confirm, tr),
  yok: s.first ? tr(N_('seçici değil — bantlar {is}\'den itibaren örtüşüyor ({src})'), { is: `${amp(s.Is, tr)} A`, src: tr(N_('zaman–akım bantları')) }) : instantText(s.downMagHi, s.upMagLo, tr),
}[s.level]);
/** Kendi kaydı (katalog / TCC eğrisi) kullanılan cihazların adı: cetvelde görünen addan farklı olabilir */
const devsText = (s, tr) => { const L = (s.devs || []).filter((d) => d?.parametric).map((d) => deviceLabel(d, { out: tr === tOut })); return L.length ? tr(N_(' — katalog / TCC kaydıyla: {list}'), { list: L.join('; ') }) : ''; };
/** Seçicilik metni (arayüz dili). Rapora/belgeye yazılan metin için levelTextOut. */
export const levelText = (s) => levelTextIn(s, t) + devsText(s, t);
/** Seçicilik metni belgenin çıktı dilinde (PDF/rapor) */
export const levelTextOut = (s) => levelTextIn(s, tOut) + devsText(s, tOut);

const LEGACY = new Set(['MCB', 'MCCB']);
/** Kayıtlı cihaz çiftinin sonucu: panoda aynı çift her satırda yinelenir (metinler dile bağlı olduğundan anahtarda dil de var) */
const PAIR_CACHE = new Map();
/**
 * src/tcc paketiyle seçicilik (aynı sonuç biçimi + {tcc: true, text, basis, notes}). Cihazlar eski biçim
 * ({kind:'MCB'|'MCCB'|'ETU'|'FUSE', …}) ya da TCC kaydı olabilir; dönüştürülemezse null (eski yol).
 * opts: {table: seçicilik tablosu satırları, Ikmin, dt}
 */
export function tccSelectivity(up, down, Ik = null, opts = {}) {
  const u = tccFromLegacy(up), d = tccFromLegacy(down);
  if (!u || !d) return null;
  if (opts.table?.length) return tccResult(u, d, Ik, opts);
  const key = JSON.stringify([u, d].map((x) => ({ ...x, id: 0, name: 0, color: 0 })).concat(Ik, opts.Ikmin, opts.dt, opts.Un, getLang()));
  if (!PAIR_CACHE.has(key)) { if (PAIR_CACHE.size > 500) PAIR_CACHE.clear(); PAIR_CACHE.set(key, tccResult(u, d, Ik, opts)); }
  return { ...PAIR_CACHE.get(key) };
}
function tccResult(u, d, Ik, opts) {
  const r = evaluatePair(u, d, { Ikmax: Ik, Ikmin: opts.Ikmin, table: opts.table, dt: opts.dt, Un: opts.Un });
  const g = worseGround(r), lv = g ? g.level : r.level, reason = g ? null : r.reason; // üst cihazın toprak açması (G) altındakiyle örtüşüyorsa ya da denetlenemiyorsa sonuç odur
  const level = lv === 'kısmi' && reason !== 'gecikmeli' && !(Ik > 0) ? 'kısmi?' : lv === 'bilinmiyor' ? 'kısmi?' : lv;
  const Is = (g ? g.Is : r.Is) ?? Infinity;
  const phaseText = (tr, fa = (I) => (!isFinite(I) ? '∞' : I >= 1000 ? `${(tr === tOut ? fmtNumOut : fmtNum)(I / 1000, 2)} kA` : `${Math.round(I)} A`)) => (r.level === 'bilinmiyor' ? tr(N_('kontrol edilemedi: {note}'), { note: (r.rangeBad ? rangeText(r.Ikmin, r.Ikmax, tr) : r.notes[0]) || tr(N_('cihaz verisi eksik')) })
    : level === 'kısmi?' ? tr(N_('Is = {is}\'e kadar seçici (Ik bilinmiyor)'), { is: fa(Is) }) + confirmText(r.confirm, tr) : levelTextTcc(r, fa, tr));
  const textFor = (tr, fa) => (g ? groundText(g, { out: tr === tOut }) : phaseText(tr, fa));
  const text = textFor(t);
  return { tcc: true, overload: !r.overloadOverlap, Is, magOk: r.level !== 'yok', level, reason: lv === 'bilinmiyor' ? 'Ik' : reason || null, ...(r.confirm?.length ? { confirm: r.confirm } : {}), ...(reason === 'gecikmeli' ? { first: r.IsCurve } : {}), downMagHi: null, upMagLo: null, Ik, basis: r.basis, notes: r.notes, warnings: r.warnings, text, detail: r, textFor };
}
function levelTextTcc(r, fa, tr) {
  const src = r.basis === 'tablo' ? tr(N_('üretici tablosu')) : r.basis === 'I²t' ? tr(N_('I²t verisi')) : r.basis === 'sınır' || r.basis === 'oran' ? basisText(r, tr) : tr(N_('zaman–akım bantları'));
  if (r.level === 'tam') return (isFinite(r.Is) && r.Is ? tr(N_('tam seçici ({src}: Is = {is})'), { src, is: fa(r.Is) }) : tr(N_('tam seçici ({src})'), { src })) + confirmText(r.confirm, tr);
  if (r.level === 'kısmi') return (r.reason === 'gecikmeli' ? tr(N_('kısmi seçici: Is = {is} — alt cihazın gecikmeli bölgesinde bantlar örtüşüyor, ani açma bölgesi ayrık ({src})'), { is: fa(r.IsCurve), src }) : tr(N_('kısmi seçici: Is = {is}\'e kadar (Ik = {ik}; {src})'), { is: fa(r.Is), ik: fa(r.Ikmax), src }) + (r.below80 && r.basis !== 'tablo' ? ' — ' + tr(N_('< 80 ms bölgesi: üretici seçicilik tablosuyla doğrulayın')) : '')) + confirmText(r.confirm, tr);
  if (r.reason === 'ani') return instantText(r.downMagHi, r.upMagLo, tr);
  return tr(N_('seçici değil — bantlar {is}\'den itibaren örtüşüyor ({src})'), { is: fa(r.Is), src });
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** TCC grafiği (SVG, log-log): cihazlar = [{dev, label, color}], Ik dikey çizgisi isteğe bağlı */
export function tccSvg(items, { w = 620, h = 420, Ik = null, dark = false } = {}) {
  const I0 = 1, I1 = 100000, T0 = 0.001, T1 = 10000;
  const ml = 52, mr = 12, mt = 12, mb = 38;
  const X = (I) => ml + ((Math.log10(I) - Math.log10(I0)) / (Math.log10(I1) - Math.log10(I0))) * (w - ml - mr);
  const Y = (t) => mt + (1 - (Math.log10(t) - Math.log10(T0)) / (Math.log10(T1) - Math.log10(T0))) * (h - mt - mb);
  const fg = dark ? '#c9d1d9' : '#24292f', grid = dark ? '#30363d' : '#d0d7de', bg = dark ? '#0d1117' : '#ffffff';
  const parts = [`<rect x="0" y="0" width="${w}" height="${h}" fill="${dark ? '#0d1117' : '#ffffff'}"/>`];
  for (let e = 0; e <= 5; e++) for (let k = 1; k < 10; k++) { const I = k * 10 ** e; if (I > I1) break; parts.push(`<line x1="${X(I)}" y1="${mt}" x2="${X(I)}" y2="${h - mb}" stroke="${grid}" stroke-width="${k === 1 ? 1 : 0.4}"/>`); }
  for (let e = -3; e <= 4; e++) for (let k = 1; k < 10; k++) { const tv = k * 10 ** e; if (tv > T1) break; parts.push(`<line x1="${ml}" y1="${Y(tv)}" x2="${w - mr}" y2="${Y(tv)}" stroke="${grid}" stroke-width="${k === 1 ? 1 : 0.4}"/>`); }
  for (let e = 0; e <= 5; e++) parts.push(`<text x="${X(10 ** e)}" y="${h - mb + 14}" font-size="10" text-anchor="middle" fill="${fg}">${10 ** e >= 1000 ? 10 ** e / 1000 + 'k' : 10 ** e}</text>`);
  for (let e = -3; e <= 4; e++) parts.push(`<text x="${ml - 5}" y="${Y(10 ** e) + 3}" font-size="10" text-anchor="end" fill="${fg}">${10 ** e < 1 ? (10 ** e).toString() : 10 ** e}</text>`);
  parts.push(`<text x="${(ml + w - mr) / 2}" y="${h - 6}" font-size="11" text-anchor="middle" fill="${fg}">${t('Akım [A]')}</text>`);
  parts.push(`<text x="12" y="${(mt + h - mb) / 2}" font-size="11" text-anchor="middle" fill="${fg}" transform="rotate(-90 12 ${(mt + h - mb) / 2})">${t('Süre [s]')}</text>`);
  const clip = (pts) => pts.map(([I, t]) => [Math.min(I1, Math.max(I0, I)), Math.min(T1, Math.max(T0, t))]);
  for (const it of items) {
    const color = esc(it.color);
    if (it.dev?.parametric) { // katalog / TCC kaydı: kendi modelinin bandı
      const g = deviceBand(it.dev, { I0, I1, T0, T1 }), pl = (segs, extra) => segs.map((q) => `<polyline points="${clip(q).map(([I, t]) => `${X(I).toFixed(1)},${Y(t).toFixed(1)}`).join(' ')}" fill="none" stroke="${color}" ${extra}/>`).join('');
      parts.push(pl(g.segsLo, 'stroke-width="1.4" stroke-dasharray="4 3"'), pl(g.segsHi, 'stroke-width="1.8"'));
      parts.push(`<text x="${Math.min(X(Math.min(I1, g.model.pickHi)) + 4, w - 120)}" y="${Y(3000) + 4}" font-size="11" fill="${esc(inkOn(it.color, bg))}" font-weight="600">${esc(it.label)}</text>`);
      continue;
    }
    const b = band(it.dev);
    if (b.mccb) {
      parts.push(`<rect x="${X(b.magLo)}" y="${Y(1)}" width="${X(b.magHi) - X(b.magLo)}" height="${Y(T0) - Y(1)}" fill="${color}" fill-opacity="0.18"/>`);
      parts.push(`<line x1="${X(b.magLo)}" y1="${Y(1)}" x2="${X(b.magLo)}" y2="${Y(T0)}" stroke="${color}" stroke-dasharray="4 3" stroke-width="1.4"/><line x1="${X(b.magHi)}" y1="${Y(1)}" x2="${X(b.magHi)}" y2="${Y(T0)}" stroke="${color}" stroke-width="1.8"/>`);
      for (const [I, dash] of [[b.thLo, true], [b.thHi, false]]) parts.push(`<line x1="${X(I)}" y1="${Y(b.tc * 1.6)}" x2="${X(I)}" y2="${Y(b.tc / 1.6)}" stroke="${color}" stroke-width="2"${dash ? ' stroke-dasharray="3 2"' : ''}/>`);
      parts.push(`<text x="${X(b.thHi) + 4}" y="${Y(b.tc) + 4}" font-size="11" fill="${esc(inkOn(it.color, bg))}" font-weight="600">${esc(t('{label} (ısıl eğri: üretici)', { label: it.label }))}</text>`);
      continue;
    }
    const lo = clip(b.lo), hi = clip(b.hi);
    const poly = [...lo, ...hi.slice().reverse()].map(([I, t]) => `${X(I).toFixed(1)},${Y(t).toFixed(1)}`).join(' ');
    parts.push(`<polygon points="${poly}" fill="${color}" fill-opacity="0.18" stroke="none"/>`);
    parts.push(`<polyline points="${lo.map(([I, t]) => `${X(I).toFixed(1)},${Y(t).toFixed(1)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="1.4" stroke-dasharray="4 3"/>`);
    parts.push(`<polyline points="${hi.map(([I, t]) => `${X(I).toFixed(1)},${Y(t).toFixed(1)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="1.8"/>`);
    parts.push(`<text x="${X(b.thHi) + 4}" y="${Y(3000) + 4}" font-size="11" fill="${esc(inkOn(it.color, bg))}" font-weight="600">${esc(it.label)}</text>`);
  }
  if (Ik) parts.push(`<line x1="${X(Ik)}" y1="${mt}" x2="${X(Ik)}" y2="${h - mb}" stroke="#d29922" stroke-width="1.5" stroke-dasharray="6 3"/><text x="${X(Ik) + 4}" y="${mt + 12}" font-size="10" fill="${inkOn('#d29922', bg)}">Ik ${Ik >= 1000 ? (Ik / 1000).toFixed(2) + ' kA' : Math.round(Ik) + ' A'}</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="system-ui, sans-serif">${parts.join('')}</svg>`;
}
