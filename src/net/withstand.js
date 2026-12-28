// Kablonun kısa devre ısıl dayanımı (IEC 60364-4-43 434.5.2: I²t ≤ k²S²) — saf mantık, DOM yok.
// PANO (panel.js computePanel → row.wst) ve BOYUTLANDIR (dimension.js ölçüt 2) aynı yargıyı buradan alır. Belge: docs/features/dimension.md
//
// Cihazın geçirdiği enerji sırayla: en geç açma ≥ 0,1 s ise Ik²·t; kullanıcının girdiği I²t verisi (yalnız verilen aralıkta ve gerilimde);
// yoksa yalnız KANITLANAN ÜST SINIR (src/tcc/gg.js provenBound): EN 60898-1 enerji sınıfı 3 ya da ani açmanın standart süresiyle 2·Ik²·t. Üst sınır k²S²'nin
// altındaysa dayanım kanıtlıdır; üstündeyse bu bir uygunsuzluk değildir, sonuç "kontrol edilemedi" kalır. Sigortanın kapı / en az erime öncesi
// I²t değerleri alt sınırdır, kullanılmaz.
import { given, posOf as pos, wrong } from '../verdict.js';
import { feederBuswayZ } from '../sc60909.js';
import { insulationOf, hotFactor, CMIN } from '../ampacity.js';
import { newTccDevice, tripModel } from '../tcc/devices.js';
import { isMccbRow, rowIi, rowOwnDevice } from '../selectivity.js';
import { i2tInRange, provenBound, timeAssumed } from '../tcc/gg.js';
import { ggConventional } from '../tcc/fuse.js';
import { kValue } from '../tcc/overlays.js';
import { t, localeNum, numLocale } from '../i18n.js';

/** IEC 60364-5-54 Tablo A.54.1 (kabloya dahil olmayan yalıtılmış PE) k değerleri; A.54.3 (çok damarlı kablo damarı) = Tablo 43A */
export const PE_K_SEPARATE = { PVC: { Cu: 143, Al: 95 }, XLPE: { Cu: 176, Al: 116 } };
const insForK = (ins) => (ins === 'R60' ? 'RUBBER60' : ins === 'XLPE' ? 'XLPE' : 'PVC');
/** Faz ve PE k değerleri */
export function kValues({ mat = 'Cu', ins = 'PVC', S = 0, peSeparate = false } = {}) {
  const k = kValue({ mat, ins: insForK(ins), S });
  const sep = PE_K_SEPARATE[ins === 'XLPE' ? 'XLPE' : ins === 'PVC' ? 'PVC' : null]?.[mat === 'Al' ? 'Al' : 'Cu'] ?? null;
  return { k, kpe: peSeparate && sep ? sep : k, peBasis: peSeparate && sep ? t('Tablo A.54.1 (ayrı PE)') : t('Tablo A.54.3 (kablo damarı)') };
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
  if (!mccb) return newTccDevice('MCB-60898', { id: `dim-mcb-${curve}${I}`, In: I, curve });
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
  const proof = () => provenBound(model, Ik, { Un, Icn, iiUnset: !row?.tcc && /^dim-tm-/.test(model.dev.id) && rowIi(row) == null });
  if (t >= 0.1) {
    const r = { t, i2t: Ik * Ik * t, basis: 'süre', adiabatic: t <= 5 + 1e-9 };
    if (timeAssumed(model)) return { ...r, ...proof(), soft: true, guess: model.model === 'TM-60947' };
    return Icn > 0 && Ik > Icn * (1 + 1e-9) && model.model !== 'FUSE' ? { ...r, no: 'ICN' } : r;
  }
  const d = i2tInRange(model.dev, Ik, Un);
  if (d != null) return { t, i2t: d, basis: 'veri', adiabatic: true };
  if (pos(row?.i2t)) return { t, i2t: +row.i2t, basis: 'elle', adiabatic: true };
  const est = Ik * Ik * Math.max(t, 0.01), b = proof();
  return fallback ? { t, i2t: est, basis: 'kabul', adiabatic: true, ...b } : { t, i2t: null, basis: 'yok', adiabatic: true, estimate: est, ...b };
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
  if (lt.i2t == null || lt.guess) return 'unchecked';
  if (!le(lt.i2t, lim)) return ph != null && le(lt.i2t, ph) && withstandVerdict(ef, lim, false) !== 'bad' ? 'unchecked' : 'bad';
  return lt.soft || (lt.no && lt.basis === 'süre') || !le(lt.i2t, limOk) ? 'unchecked' : 'ok';
}
/** "Kontrol edilemedi" sonucunun nedeni (rules/panel-level.js WST_WHY); n: paralel kablo sayısı, N: nötr kesiti küçük */
export function withstandWhy(lt, lim, { limOk = lim, n = 1 } = {}) {
  if (lim == null) return 'ICW';
  if (lt?.no) return lt.no;
  const e = lt?.i2t ?? lt?.bound;
  if (lt?.guess || (lt?.soft && !(e > lim))) return 'CURVE';
  if (lt?.i2t != null && lt.i2t > lim * (1 + 1e-9)) return 'PE';
  return e != null && e <= lim * (1 + 1e-9) && e > limOk ? (n > 1 ? 'PAR' : 'N') : 'I2T';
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
/**
 * Hat sonundaki toprak arızası ani açmanın altında kalıyorsa (TT'de hep) ya da nötr PE'den küçükse kısa devre "yeterli" sonucu faz–nötr kısa devresiyle de aranır. Kaynak döngüsü Ik'den üst
 * sınırıyla alınır: faz ve nötr eşit (2), iletken sıcak (1,25). true: hat sonunda da kanıtlı.
 */
export function farShortProven(model, row, Ik, { U0, S, SN = S, n = 1, mat, L, loopC, x, bw = null, Un, Icn, lim, limOk }) {
  const I = (CMIN * U0) / ((2.5 * U0) / Ik + loopImpedance({ L, S, Spe: Math.min(SN, S), n, mat, loopC, x, bw }).Zc);
  return withstandVerdict(letThrough(model, row, I, { Un, Icn }), lim, false, { limOk }) === 'ok';
}
/** Bara kanalının dayanımı Icw²·tcw (A²s); tipte geçerli Icw yoksa null */
export function buswayWithstand(bw) {
  const tcw = given(bw?.tcw) ? +bw.tcw : 1;
  return +bw?.Icw > 0 && +bw.Icw <= 1000 && tcw > 0 && tcw <= 10 ? (+bw.Icw * 1000) ** 2 * tcw : null;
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
 * PANO satırının dayanım yargısı (BOYUTLANDIR ölçüt 2 ile aynı noktalar: devre başında en büyük, devre sonunda en küçük Ik).
 * @param {object} a {pn: Ze ve x′ alanları etkin pano, row: cetvel satırı (InUsed, ownDev), cat: {catalogId, tcc}, Ik: en büyük Ik (A) | null, IkLow: yalnız alt sınır | null, src: akımı hesaplanamayan kaynak var (Ik null)}
 * IkTop: motor katkısıyla olabilecek en büyük Ik'nin üst sınırı (A): yalnız "ok" / "na" sonucunu düşürür, uygunsuzluk vermez.
 * @returns {{status: 'ok'|'bad'|'unchecked'|'na', why: string|null, at?: object}} why: 'I2T' | 'MOT' | 'IK' | 'SRC' | 'DEV' | 'ICW' | 'IN' | 'ICN' | 'II' | 'CURVE' | 'PAR' | 'N' | 'PE' | 'FAR' (eksik L / S / x′ zaten kendi kuralında yazılır)
 */
export function rowWithstand({ pn, row, cat = null, Ik = null, IkLow = null, IkTop = null, src = false }) {
  const un = (why, at) => ({ status: 'unchecked', why, ...(at ? { at } : {}) });
  const S = pos(row.S), n = Math.max(1, Math.round(+row.n || 1)), bw = feederBuswayZ(row, { loop: true });
  if (!row.InUsed) return un('IN');
  if ((!bw && S == null) || wrong(row.x ?? pn.x) || wrong(row.Spe)) return un('DATA');
  const model = modelOf(deviceOf({ ...row, ...cat })), mat = row.mat || 'Cu', ins = row.ins || insulationOf(row.cable), Un = pos(pn.U), Spe = bw ? null : Math.min(pos(row.Spe) ?? S, S), SN = pos(row.SN) ?? S;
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
  if (Ik && IkTop > Ik) {
    const s = withstandVerdict(letThrough(model, row, IkTop, o), lim, true, { limOk, ph, ef }), s0 = R[0].status;
    if (s !== s0 /* arada kalan akımlarda enerji en büyük olabilir */ && s0 !== 'bad' && s0 !== 'unchecked') R[0] = { status: 'unchecked', why: 'MOT', at: { where: 'start', Ik: IkTop, lim } };
  }
  for (const s of ['bad', 'unchecked']) { const q = R.find((r) => r.status === s); if (q) return q; }
  if (!A) return un('IK');
  if (!bw && !(+row.L > 0)) return un('DATA');
  if (Ik && R[0].status === 'ok' && (R[1]?.status !== 'ok' || SN < Spe) && !farShortProven(model, row, Ik, { U0, S, SN, n, mat, L: +row.L || 0, loopC, x, bw, ...o, lim, limOk })) return un('FAR');
  return R.find((r) => r.status === 'ok') || R[0];
}
