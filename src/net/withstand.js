// Kablonun kısa devre ısıl dayanımı (IEC 60364-4-43 434.5.2: I²t ≤ k²S²) — saf mantık, DOM yok.
// PANO (panel.js computePanel → row.wst) ve BOYUTLANDIR (dimension.js ölçüt 2) aynı yargıyı buradan alır. Belge: docs/features/dimension.md
//
// Cihazın geçirdiği enerji sırayla: en geç açma ≥ 0,1 s ise Ik²·t; kullanıcının girdiği I²t verisi (yalnız verilen aralıkta ve gerilimde);
// yoksa yalnız KANITLANAN ÜST SINIR (src/tcc/gg.js provenBound): EN 60898-1 enerji sınıfı 3 ya da ani açmanın standart süresiyle 2·Ik²·t. Üst sınır k²S²'nin
// altındaysa dayanım kanıtlıdır; üstündeyse bu bir uygunsuzluk değildir, sonuç "kontrol edilemedi" kalır. Sigortanın kapı / en az erime öncesi
// I²t değerleri alt sınırdır, kullanılmaz.
// "Yeterli" sonucu yalnız devrenin başındaki ve sonundaki noktayla verilmez: arıza kablonun herhangi bir yerinde olabilir, enerji ara akımda en büyük olabilir.
// Kanıt, olabilecek bütün akım aralığında aranır (wholeRange).
import { neutralS } from '../cabletext.js';
import { given, posOf as pos, wrong } from '../verdict.js';
import { matLacks } from '../readmark.js';
import { feederBuswayZ, buswayMiss } from '../sc60909.js';
import { insulationOf, hotFactor, CMIN } from '../ampacity.js';
import { newTccDevice, tripModel, isTyp, assumedIi, ownCurve } from '../tcc/devices.js';
import { isMccbRow, rowIi, rowOwnDevice } from '../selectivity.js';
import { i2tInRange, provenBound, timeAssumed, class3, ICN3, ICN_MIN } from '../tcc/gg.js';
import { ggConventional } from '../tcc/fuse.js';
import { kValue } from '../tcc/overlays.js';
import { t, localeNum, numLocale } from '../i18n.js';

/** IEC 60364-5-54:2011 Tablo A.54.2 (kabloya dahil olmayan yalıtılmış PE) k değerleri; A.54.4 (çok damarlı kablo damarı) = Tablo 43A */
export const PE_K_SEPARATE = { PVC: { Cu: 143, Al: 95 }, XLPE: { Cu: 176, Al: 116 } };
const insForK = (ins) => (ins === 'R60' ? 'RUBBER60' : ins === 'XLPE' ? 'XLPE' : 'PVC');
/** Faz ve PE k değerleri */
export function kValues({ mat = 'Cu', ins = 'PVC', S = 0, peSeparate = false } = {}) {
  const k = kValue({ mat, ins: insForK(ins), S });
  const sep = PE_K_SEPARATE[ins === 'XLPE' ? 'XLPE' : ins === 'PVC' ? 'PVC' : null]?.[mat === 'Al' ? 'Al' : 'Cu'] ?? null;
  return { k, kpe: peSeparate && sep ? sep : k, peBasis: peSeparate && sep ? t('Tablo A.54.2 (ayrı PE)') : t('Tablo A.54.4 (kablo damarı)') };
}

export const MCB_CURVES = ['B', 'C', 'D', 'K', 'Z'];
const modelCache = new Map();
/**
 * Satırın TCC cihaz kaydı: row.tcc (açık eğri) > katalog kaydı (catalog(id)) > MCB-60898 (In ≤ 125 A, B/C/D/K/Z) > TM-60947.
 * catalog verilmezse bağlı katalog (selectivity.js setDeviceCatalog) kullanılır.
 * @param {object} row satır (InUsed / In, curve, catalogId, tcc, Ii)
 */
export function deviceOf(row, { catalog = null, In = null } = {}) {
  const I = pos(In) ?? pos(row?.InUsed) ?? pos(row?.In);
  if (!I) return null;
  const own = rowOwnDevice(row, catalog, I);
  if (own) return own;
  const curve = MCB_CURVES.includes(row?.curve) ? row.curve : 'B';
  const mccb = isMccbRow({ ...row, InUsed: I }), Ii = rowIi({ ...row, InUsed: I }) ?? 10 * I;
  if (!mccb) return newTccDevice('MCB-60898', { id: `dim-mcb-${curve}${I}${row.icn3 ? `/${row.icn3}` : ''}`, In: I, curve, icn3: row.icn3 });
  return newTccDevice('TM-60947', { id: `dim-tm-${I}-${Ii}`, In: I, settings: { Ir: 1, Ii: Ii / I } });
}
/** tripModel (parametrik standart cihazlarda önbellekli) */
export function modelOf(dev) {
  if (!dev) return null;
  const key = dev.id && /^dim-/.test(dev.id) ? `${dev.id}|${dev.device.In}` : null;
  if (key && modelCache.has(key)) return modelCache.get(key);
  const m = tripModel(dev);
  if (key) { if (modelCache.size > 500) modelCache.clear(); modelCache.set(key, m); }
  return m;
}
/**
 * Koruyucunun Ik'de geçirdiği enerji. bound: kanıtlı üst sınır, yoksa no: nedeni (gg.js provenBound). soft: i2t standart noktalar arasındaki ara değerdir
 * ("yeterli" kanıtı değil); guess: süre proje kabulüdür ("yetersiz" kanıtı da değil). Icn: kesme kapasitesi (A) | null: bilinmiyor.
 * @returns {{t, i2t: number|null, basis: 'süre'|'veri'|'elle'|'kabul'|'yok'|'açmıyor', adiabatic: boolean, estimate?, bound?, boundBy?, tb?, no?, soft?, guess?}}
 */
export function letThrough(model, row, Ik, { fallback = false, Un = null, Icn = null } = {}) {
  if (!model?.ok || !(Ik > 0)) return null;
  const t = model.tmax(Ik);
  if (!isFinite(t)) return { t, i2t: null, basis: 'açmıyor', adiabatic: false };
  const iiUnset = !row?.tcc && /^dim-tm-/.test(model.dev.id) && rowIi(row) == null, proof = () => provenBound(model, Ik, { Un, Icn, iiUnset });
  const cut = Icn > 0 && Ik > Icn * (1 + 1e-9) && model.model !== 'FUSE' ? { no: 'ICN' } : null; // kesemediği akımda cihazın kendi verisi de kanıt değildir
  if (t >= 0.1) {
    const r = { t, i2t: Ik * Ik * t, basis: 'süre', adiabatic: t <= 5 + 1e-9 };
    if (timeAssumed(model)) return { ...r, ...proof(), soft: true, guess: model.model === 'TM-60947' };
    return { ...r, ...cut };
  }
  const d = i2tInRange(model.dev, Ik, Un);
  if (d != null) return { t, i2t: d, basis: 'veri', adiabatic: true, ...cut };
  // tek I²t değeri yalnız ani açmadaki enerjidir: ani açma eşiği kabulse (K / Z, Ii girilmemiş kompakt şalter) cihazın bu akımda ani açtığı bilinmez
  const own = ownCurve(model.dev), typ = own ? null : isTyp(model.dev) ? 'KZ' : model.model === 'TM-60947' && (iiUnset || assumedIi(model.dev)?.[1] === 10) ? 'II' : null;
  const icn0 = !(Icn > 0) && model.model !== 'FUSE' && Ik > (model.model === 'MCB-60898' ? ICN_MIN : 0) * (1 + 1e-9) ? { no: 'ICN' } : cut; // kesme kapasitesi bilinmiyor: provenBound ile aynı kural
  if (pos(row?.i2t)) return { t, i2t: +row.i2t, basis: 'elle', adiabatic: true, ...(typ ? { no: typ } : icn0) };
  const est = Ik * Ik * Math.max(t, 0.01), b = proof();
  return fallback ? { t, i2t: est, basis: 'kabul', adiabatic: true, ...b } : { t, i2t: null, basis: 'yok', adiabatic: true, estimate: est, ...(+row?.ecl > 0 && model.model === 'MCB-60898' ? { cls: +row.ecl === 3 && !ICN3.includes(row.icn3) ? 'CLSICN' : 'CLS' } : {}), ...b };
}
/** Tek noktanın yargısı. start: Ik kesin en büyük akım (yalnız alt sınırsa açmama uygunsuzluk sayılmaz, ölçüt 3'ün işidir). lim: dayanım (A²s; faz ve PE'nin küçüğü ya da bara kanalında Icw²·tcw) | null: bilinmiyor.
 * limOk: "yeterli" için gereken dayanım (paralel kabloda tek kablo, küçük nötr); ph: yalnız fazın dayanımı, ef: toprak arıza akımındaki enerji (letThrough) — devre başında
 * en büyük akım (Ik3) PE'den geçmez: yalnız PE yetmiyorsa uygunsuzluk ancak toprak arızası akımıyla kesindir. */
export function withstandVerdict(lt, lim, start, { limOk = lim, ph = null, ef = null } = {}) {
  if (!lt) return 'unchecked';
  if (lt.basis === 'açmıyor') return start ? 'bad' : 'na';
  if (!lt.adiabatic) return 'na';
  if (lim == null) return 'unchecked';
  const le = (e, w) => e <= w * (1 + 1e-9);
  if (lt.bound != null && le(lt.bound, limOk)) return 'ok';
  if (lt.i2t == null || lt.guess || lt.basis === 'kabul' /* Ik²·0,01 s ne üst ne alt sınırdır */) return 'unchecked';
  if (!le(lt.i2t, lim)) return ph != null && le(lt.i2t, ph) && withstandVerdict(ef, lim, false) !== 'bad' ? 'unchecked' : 'bad';
  return lt.soft || lt.no || !le(lt.i2t, limOk) ? 'unchecked' : 'ok';
}
/** "Kontrol edilemedi" sonucunun nedeni (rules/panel-level.js WST_WHY); n: paralel kablo sayısı, N: nötr kesiti küçük */
export function withstandWhy(lt, lim, { limOk = lim, n = 1 } = {}) {
  if (lim == null) return 'ICW';
  if (lt?.no) return lt.no;
  if (lt?.basis === 'kabul') return 'I2T';
  const e = lt?.i2t ?? lt?.bound;
  if (lt?.guess || (lt?.soft && !(e > lim))) return 'CURVE';
  if (lt?.i2t != null && lt.i2t > lim * (1 + 1e-9)) return 'PE';
  return e != null && e <= lim * (1 + 1e-9) && e > limOk ? (n > 1 ? 'PAR' : 'N') : lt?.cls ?? 'I2T';
}
/** Pano / devre kesme kapasitesi (A): pano Icn alanı ile satırın katalog kaydının küçüğü; bilinmiyorsa ya da birimi yanlışsa null (icnStatus ile aynı kural) */
export function icnOf(pn, row) {
  const f = pos(pn?.Icn), r = pos(row?.icnRec), k = f != null && r != null ? Math.min(f, r) : f ?? r;
  return k != null && k <= 200 ? k * 1000 : null;
}
/** Dayanım sınırları (A²s): lim: faz ve PE'nin küçüğü, ph: faz, ok: tek kabloda en küçük iletken. Paralel kablolardan birindeki arızada akımın tamamı o kablodan geçebilir (IEC 60364-4-43 434.4) */
export function withstandLimits({ k, kpe = k, S, Spe = S, SN = S, n = 1 }) {
  const ph = (k * S * n) ** 2, lim = Math.min(ph, (kpe * Spe * n) ** 2);
  return { ph, lim, limOk: Math.min(lim, (k * Math.min(SN, S) * n) ** 2) / n ** 2 };
}
/** Enerjinin ya da kanıtın değişebildiği akımlar: açma eşikleri, eğri ve I²t noktaları, standart noktalar, kesme kapasitesi. İki komşu nokta arasında süre tekdüzedir, geçirilen I²t verisi log-log doğrudur */
function knots(model, o) {
  const d = model.dev, In = d.device.In, k = d.curves.unit === 'xIn' ? In : 1, c = d.curves, L = [In, 1.45 * In, 2.55 * In, 6 * (d.device.settings?.Ir ?? 1) * In, model.pickLo, model.pickHi, ...(model.breaks || []), ...(model.std?.magHi ? [model.std.magLo, model.std.magHi] : []), o.Icn, class3(d, o.Un)?.Icn, ...d.letThrough.i2t.map((p) => p[0])];
  if (c.max.length) L.push(...c.max.map((p) => p[0] * k));
  else if (c.min.length) L.push(...c.min.map((p) => p[0] * k * (model.pickHi / (Math.min(...c.min.map((q) => q[0])) * k)))); // en geç eğri en erken eğrinin kaydırılmışıdır (fuse.js pointsModel)
  return L.filter((x) => x > 0 && isFinite(x));
}
/**
 * [lo, hi] aralığındaki HER akımda dayanım kanıtlı mı (IEC 60364-4-43 434.5.2). null: evet; değilse kanıtın bittiği nokta {Ik, lt, status}.
 * Komşu iki düğüm arasında üst sınır: 2·Ik²·tb ve I²t verisi uçlarda en büyüktür; enerji sınıfı 3 ve 2,55·In zarfı sabittir; Ik²·t'de t akımla artmadığından
 * I²t ≤ b²·t(a) — sınır dayanımı aşıyorsa aralık ikiye bölünür. 5 s'den uzun açma adyabatik değildir (aşırı yük koşulu).
 */
export function rangeGap(model, row, lo, hi, { lim, limOk, ...o }) {
  const at = (I) => { const lt = letThrough(model, row, I, o); return { Ik: I, lt, status: withstandVerdict(lt, lim, false, { limOk }) }; };
  const pass = (p) => p.status === 'ok' || p.status === 'na', K = knots(model, o).flatMap((x) => [x * (1 - 1e-7), x, x * (1 + 1e-7)]).filter((x) => x > lo && x < hi).sort((a, b) => a - b), T = (p) => p.lt?.t ?? Infinity;
  const P = [lo, ...K, hi].map(at);
  let gap = P.find((p) => !pass(p)) || null;
  const worst = P.find((p) => p.status === 'bad'); if (worst) return worst;
  if (gap) return gap;
  const byTime = (p) => p.lt?.basis === 'süre' && p.lt.bound == null;
  const walk = (a, b, n) => {
    if (gap || (a.status === 'na' && b.status === 'na')) return;
    const cross = [0.1, 5].some((q) => (T(a) >= q) !== (T(b) >= q));
    if (!cross && !byTime(a) && !byTime(b)) return;
    if (!cross && b.Ik ** 2 * Math.max(T(a), T(b)) <= limOk * (1 + 1e-9)) return;
    if (b.Ik / a.Ik < 1 + 1e-6) { if (!cross) gap = b; return; } // eşiğin iki yanı ayrı ayrı denetlendi
    if (n > 60) { gap = b; return; }
    const m = at(Math.sqrt(a.Ik * b.Ik)); if (!pass(m)) { gap = m; return; }
    walk(a, m, n + 1); walk(m, b, n + 1);
  };
  for (let i = 1; i < P.length; i++) walk(P[i - 1], P[i], 0);
  return gap;
}
const CMAX = 1.1; // IEC 60909-0 Tablo 1
const HOT = hotFactor('XLPE'); // üst beslemenin yalıtımı bilinmez: sıcak iletkende en büyük direnç artışı
/** Üst beslemelerin küçük nötrü: {pe: faz–nötr direncinin faz–PE direncine, ph: iki faz iletkenininkine en büyük oranı}; 1: nötr küçük değil. byName: pano adı → pano */
export function reducedNeutral(pn, byName = null) {
  const r = { pe: 1, ph: 1 };
  for (let p = pn, g = 0; p && g < 50; p = byName?.get(p.parent) || null, g++) {
    const f = p.feeder || {}, S = pos(f.S), N = Math.min(neutralS(f) ?? S, S);
    if (S) { r.ph = Math.max(r.ph, (1 + S / N) / 2); r.pe = Math.max(r.pe, (1 + S / N) / (1 + S / Math.min(pos(f.Spe) ?? S, S))); }
  }
  return r;
}
/**
 * "Yeterli"nin kanıtı bütün arıza akımlarında aranır; {ok: true, lo, hi} | {status: 'bad'|'unchecked', why, Ik, lt}.
 *   faz–nötr, faz–faz, üç faz: hat sonundaki faz–nötr ve (üç fazlı devrede) iki faz kısa devresinin küçüğünden devre başındaki en büyük Ik'ye kadar;
 *   faz–PE: TN ve IT'de hat sonundaki toprak arızasından aynı Ik'ye kadar; TT'de yalnız topraklayıcıların geçirdiği akım (araya girmeyen akımlar aranmaz).
 * Hat sonundaki faz–nötr akımı için kaynak döngüsünün üst sınırı: TN ve metal döngüde Ze (üstte nötr PE'den küçükse direnç oranıyla büyütülür: reducedNeutral); TT'de ya da Ze yokken Ik'den
 * k·cmax·U0/Ik, k = 2·1,28 (iletken sıcak), küçük nötrde yine direnç oranıyla. Ze yokken faz–PE döngüsü 1,6 katıyla alınır (35/16 mm² en elverişsizi, IEC 60364-5-54 Tablo 54.2).
 * İki faz kısa devresi √3/2·cmin·U0/Zfaz: trafonun hemen yanında (Z0 ≈ Z1, kablo kısa) faz–nötrden küçüktür. Zfaz kaynakta hem Ze'yi hem 1,28·cmax·U0/Ik'yi aşmaz.
 * Başka kaynak da besleyebiliyorsa en büyük Ik (alts) öbür kaynağın küçük akımını sınırlamaz; akımı hesaplanmamış kaynak (alt) hiçbir yolla sınırlanamaz.
 * @param {object} a {Ik: motorsuz en büyük Ik, top: motorlarla en büyük Ik, Ze, Ra, tt: TT, it: IT'de ikinci arıza akımının payı (0,5 nötr dağıtılmış, 0,866 dağıtılmamış; 0: IT değil), metal: Ze metal döngü, alt: akımı hesaplanmamış başka kaynak, alts: başka kaynak da besleyebiliyor, redN: reducedNeutral, three: üç fazlı devre}
 */
export function wholeRange(model, row, { Ik, top = Ik, Ze = null, Ra = null, tt = false, metal = false, it = 0, alt = false, alts = alt, redN = { pe: 1, ph: 1 }, three = row?.phase === '3F', U0, S, Spe = S, SN = S, n = 1, mat, L, loopC, x, bw = null, Un, Icn, lim, limOk }) {
  const o = { Un, Icn, lim, limOk }, Zc = (r) => loopImpedance({ L, S, Spe: r, n, mat, loopC, x, bw }).Zc, I = (Zs, r) => (CMIN * U0) / (Zs + Zc(r)), zIk = (k) => (k * CMAX * U0) / Ik;
  const loop = !it && (!tt || metal), end = Ze ? I(Ze, Spe) * (it || 1) : null;
  const fail = (g, why = null) => ({ status: g.status === 'bad' ? 'bad' : 'unchecked', why: g.status === 'bad' ? null : why ?? (g.lt?.i2t > limOk && !g.lt.soft && !g.lt.guess ? 'ARA' : withstandWhy(g.lt, lim, { limOk, n })), Ik: g.Ik, lt: g.lt });
  // toprak arızası hat boyunca bu iki değer arasındaki her akımı alabilir: burada aşan dayanım kesin uygunsuzluktur
  const near = Ze ? ((CMIN * U0) / Ze) * (it || 1) : null, sure = Ze && rangeGap(model, row, end, near, o);
  if (sure?.status === 'bad') return fail(sure);
  if (!Ik) return { status: 'unchecked', why: 'IK' };
  const Zn = loop && Ze ? Ze * redN.pe : zIk(2 * HOT * redN.ph), far = alt || (alts && !(loop && Ze)) ? 0 : I(Zn, Math.min(SN, S)), soft = (g) => ({ ...g, status: 'unchecked' }); // aradaki akımın gerçekten akacağı kesin değildir
  const pt = far > 0 ? letThrough(model, row, far, o) : null;
  if (withstandVerdict(pt, lim, false, { limOk }) !== 'ok') return fail(soft({ Ik: far || null, lt: pt }), 'FAR');
  // iki faz: TT, IT ve Ze'siz panoda faz–nötr kaynağı iki katıdır (yukarıdaki akım daha küçük kalır), ayrıca aranmaz
  const far2 = three && loop && Ze ? ((Math.sqrt(3) / 2) * CMIN * U0) / (Math.min(Ze, alts ? Infinity : zIk(HOT)) + Zc(S) / (bw ? 1 : 2)) : Infinity;
  if (far2 < far) { const p2 = letThrough(model, row, far2, o); if (withstandVerdict(p2, lim, false, { limOk }) !== 'ok') return fail(soft({ Ik: far2, lt: p2 }), 'FAR2'); }
  if (tt && !metal) {
    if (!Ze && !Ra) return { status: 'unchecked', why: 'ZE' };
    const hi = Math.min(top, (CMAX * U0) / Math.min(Ze ?? Infinity, Ra ?? Infinity) /* işletme topraklayıcısının direnci girilen Ze'dekinden küçük olabilir, RA'dan küçük döngü olamaz */), g = rangeGap(model, row, Math.min(end ?? hi / 1000, hi), hi, o);
    if (g) return fail(soft(g));
  }
  const lo = tt && !metal ? far : Math.min(far, far2, end ?? I(zIk(3.2 * HOT), Spe)), g = rangeGap(model, row, Math.min(lo, top), top, o);
  return g ? fail(soft(g), g.Ik > Ik * (1 + 1e-9) ? 'MOT' : null) : { ok: true, lo, hi: top };
}
/** Bara kanalının dayanımı Icw²·tcw (A²s); tipte geçerli Icw yoksa null */
export function buswayWithstand(bw) {
  const n = (v) => +String(v ?? '').trim().replace(',', '.'), Icw = n(bw?.Icw), tcw = String(bw?.tcw ?? '').trim() ? n(bw.tcw) : 1; // okunamayan tcw 1 s sayılmaz
  return Icw > 0 && Icw <= 1000 && tcw > 0 && tcw <= 10 ? (Icw * 1000) ** 2 * tcw : null;
}

/** Geleneksel açma akımı I2 */
export function conventionalI2(model) {
  if (!model) return null;
  const In = model.dev?.device?.In;
  if (model.model === 'FUSE') { // If standarttandır: eğri girilmemiş olsa da bilinir
    if (model.dev.device.fuseClass === 'aM') return { I2: null, text: t('aM sigorta: aşırı yük koruması yok'), basis: 'aM' };
    const g = ggConventional(In);
    return g ? { I2: g.IfA, text: `I2 = If = ${localeNum(g.If, numLocale(), 2)}·In`, basis: g.ref } : null;
  }
  if (!model.ok) return null;
  if (model.model === 'MCB-60898') return { I2: model.pickHi, text: 'I2 = 1,45·In', basis: 'IEC 60898-1 8.6.1' };
  if (model.model === 'TM-60947' || model.model === 'ETU-LSIG') return { I2: model.pickHi, text: 'I2 = 1,30·Ir', basis: t('IEC 60947-2 Tablo 6') };
  return { I2: model.pickHi, text: t('I2 = en geç eğrinin alma akımı (kabul)'), basis: t('nokta tablosu') };
}
/** PANO satırının I2 ≤ 1,45·Iz′ koşulu (IEC 60364-4-43 433.1; BOYUTLANDIR ölçüt 1 ile aynı): MCB / MCCB'de In ≤ Iz′ bunu zaten sağlar. I2 null: aM sigorta aşırı yükte korumaz; motorda bunu termik röle yapar, o burada bilinmez (ok: null), başka yükte uygunsuzluktur. @returns {{I2, lim, ok: boolean|null}|null} */
export function rowI2(row, cat = null) {
  if (!row.InUsed || !(row.IzC > 0)) return null;
  const q = conventionalI2(modelOf(deviceOf({ ...row, ...cat }))), lim = 1.45 * row.IzC;
  return q && { I2: q.I2, lim, ok: q.I2 == null ? (row.kind === 'motor' ? null : false) : q.I2 <= lim * (1 + 1e-9) };
}

/** Kablo döngü empedansı (faz + PE): R sıcak kabulüyle, X = 2·x·L/n; büyüklük döner */
export function loopImpedance({ L = 0, S, Spe = S, n = 1, mat = 'Cu', loopC = 1.2, x = 0.08, bw = null }) {
  if (bw) return { Rc: bw.R, Xc: bw.X, Zc: Math.hypot(bw.R, bw.X) }; // bara kanalı: panel.js rowLoop ile aynı döngü
  const k20 = mat === 'Al' ? 35 : 56;
  const Rc = (loopC * L) / (k20 * S * n) + (loopC * L) / (k20 * Spe * n);
  const Xc = (2 * (x > 0 ? x : 0) * L) / 1000 / n;
  return { Rc, Xc, Zc: Math.hypot(Rc, Xc) };
}

/**
 * PANO satırının dayanım yargısı (BOYUTLANDIR ölçüt 2 ile aynı noktalar: devre başında en büyük, devre sonunda en küçük Ik; "ok" için aradaki bütün akımlar — wholeRange).
 * @param {object} a {pn: Ze ve x′ alanları etkin pano, row: cetvel satırı (InUsed, ownDev), cat: {catalogId, tcc}, Ik: en büyük Ik (A) | null, IkLow: yalnız alt sınır | null, src: akımı hesaplanamayan kaynak var (Ik null)}
 * IkTop: motor katkısıyla olabilecek en büyük Ik'nin üst sınırı (A): yalnız "ok" / "na" sonucunu düşürür, uygunsuzluk vermez.
 * @returns {{status: 'ok'|'bad'|'unchecked'|'na', why: string|null, at?: object}} why: 'I2T' | 'MOT' | 'IK' | 'SRC' | 'DEV' | 'ICW' | 'IN' | 'ICN' | 'II' | 'CURVE' | 'PAR' | 'N' | 'PE' | 'FAR' | 'FAR2' | 'ARA' | 'KZ' | 'ZE' | 'CLS' | 'CLSICN' (eksik L / S / x′ zaten kendi kuralında yazılır)
 */
export function rowWithstand(a) {
  const w = withstandOf(a);
  if (!matLacks(a.row) || a.row.busway || w.status === 'na' || w.status === 'unchecked' || (w.status === 'bad' && w.at?.where === 'start')) return w;
  return { ...w, status: 'unchecked', why: 'MAT' }; // çizimden okunamayan iletken cinsi: hesap bakırladır, devre başındaki uygunsuzluk alüminyumda da geçerlidir
}
function withstandOf({ pn, row, cat = null, Ik = null, IkLow = null, IkTop = null, src = false, redN = reducedNeutral(pn) }) {
  const un = (why, at) => ({ status: 'unchecked', why, ...(at ? { at } : {}) });
  const S = pos(row.S), n = Math.max(1, Math.round(+row.n || 1)), bw = feederBuswayZ(row, { loop: true });
  if (!row.InUsed) return un('IN');
  if ((row.busway ? !bw : S == null) || wrong(row.x ?? pn.x) || wrong(row.Spe)) return un('DATA');
  const model = modelOf(deviceOf({ ...row, ...cat })), mat = row.mat || 'Cu', ins = row.ins || insulationOf(row.cable), Un = pos(pn.U), Spe = bw ? null : Math.min(pos(row.Spe) ?? S, S), SN = neutralS(row) ?? S;
  if (!model?.ok || (row.curve !== undefined && !MCB_CURVES.includes(row.curve) && /^dim-mcb-/.test(model.dev.id))) return un('DEV');
  const { k } = kValues({ mat, ins, S }), bwLim = bw ? buswayWithstand(row.busway) : null, { lim, limOk, ph } = bw ? { lim: bwLim, limOk: bwLim, ph: null } : withstandLimits({ k, S, Spe, SN, n });
  const Icn = icnOf(pn, row), o = { Un, Icn }, Ze = pos(pn.Ze), U0 = pos(pn.U1) ?? 230;
  const pts = [], A = Ik || IkLow, x = given(row.x ?? pn.x) ? +(row.x ?? pn.x) : 0.08, loopC = Math.max(1.2, hotFactor(ins)), ef = Ze && letThrough(model, row, (CMIN * U0) / Ze, o);
  if (A) pts.push(['start', A]);
  if (Ze) pts.push(['end', (CMIN * U0) / (Ze + loopImpedance({ L: +row.L || 0, S, Spe, n, mat, loopC, x, bw }).Zc)]);
  if (!pts.length) return un('IK');
  const R = pts.map(([where, I]) => {
    const lt = letThrough(model, row, I, o), at = { where, Ik: I, lim, t: lt?.t, i2t: lt?.i2t, bound: lt?.bound }, start = where === 'start';
    let status = withstandVerdict(lt, lim, start && !!Ik, { limOk, ...(start ? { ph, ef } : {}) }), why = status === 'unchecked' ? withstandWhy(lt, lim, { limOk, n }) : null;
    if (status === 'ok') { at.lim = limOk; if (lt.bound != null && lt.bound <= limOk * (1 + 1e-9)) at.i2t = null; }
    if (where === 'start' && status !== 'bad' && status !== 'unchecked' && !Ik) { status = 'unchecked'; why = src ? 'SRC' : 'IK'; }
    return { status, why, at };
  });
  const bad = R.find((r) => r.status === 'bad'); if (bad) return bad;
  // uç noktalar yetmez: aralığın bütünü (motor katkısının üst sınırına kadar)
  const rng = R.some((r) => r.status === 'ok') || R.some((r) => r.status === 'unchecked') ? wholeRange(model, row, { Ik, top: Math.max(Ik || 0, IkTop || 0), Ze, Ra: pos(pn.Ra), tt: pn.sys === 'TT', metal: !!pn.zeMetal, it: pn.sys === 'IT' ? (pn.itNeutral ? 0.5 : 0.866) : 0, alt: !!pn.altSrc, alts: !!pn.altAny, redN, U0, S, Spe: Spe ?? undefined, SN, n, mat, L: +row.L || 0, loopC, x, bw, ...o, lim, limOk }) : null;
  const at = rng && !rng.ok ? { where: 'range', Ik: rng.Ik, lim: rng.status === 'bad' ? lim : limOk, t: rng.lt?.t, i2t: rng.lt?.i2t, bound: rng.lt?.bound } : null;
  if (rng?.status === 'bad') return { status: 'bad', why: null, at };
  const q = R.find((r) => r.status === 'unchecked'); if (q) return q;
  if (!A) return un('IK');
  if (row.inLow) return un('IN');
  if (!(+row.L > 0) || (row.busway && buswayMiss(row))) return un('DATA');
  if (rng && !rng.ok) return un(rng.why, at);
  if (Ik && IkTop > Ik && R[0].status === 'na' && withstandVerdict(letThrough(model, row, IkTop, o), lim, true, { limOk }) !== 'na') return un('MOT', { where: 'start', Ik: IkTop, lim });
  if (rng) { const p = R.find((r) => r.status === 'ok'); return { ...p, range: [rng.lo, rng.hi] }; }
  return R.find((r) => r.status === 'ok') || R[0];
}
