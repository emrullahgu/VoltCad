// TCC seçicilik değerlendirmesi ve ayar önerileri (DOM'suz).
//
// Ölçüt (zaman–akım bantlarıyla): alt cihazın EN GEÇ açma süresi + Δt < üst cihazın EN ERKEN açma süresi, alt cihazın
// alma akımından Ik maks'a kadar her akımda. Bozulduğu ilk akım seçicilik sınırı Is'tir:
//   Is > Ik maks (ya da yok) → tam seçici (Ik maks bilinmiyorsa yalnız taranan akıma kadar kısmi); Is ≥ alt cihazın kısa devre ("hızlı", t ≤ 0,1 s) bölgesi başı → kısmi (Is'e kadar);
//   ihlal yalnız aşırı yük bölgesindeyse → kısmi (aşırı yük); aksi halde seçici değil.
// Çakışma 80 ms altındaysa (presets.study.tTableOnly) eğrilerle karar verilemez: üretici seçicilik tablosu gerekir
// (akım sınırlayıcı kesicilerde dinamik davranış eğrilerde görünmez). Tablo satırı varsa sonuç tablodan alınır.
import P from '../../data/tcc/tolerance-presets.json' with { type: 'json' };
import { tripModel, normalizeTccDevice, applySetting, stepsOf, assumedIi, assumedOf, isTyp, SETTING_KEYS } from './devices.js';
import { scanSelectivity } from './envelope.js';
import { lookupSelectivity } from './tables.js';
import { fuseFuseI2t } from './fuse.js';
import { fusePair, fuseLimits, fuseEnvelope } from './gg.js';
import { rangeBad, rangeText } from './overlays.js';
import { fmtNum, fmtNumOut, t, tOut, N_ } from '../i18n.js';

export const LEVELS = ['tam', 'kısmi', 'yok', 'bilinmiyor'];
const RANK = { tam: 3, kısmi: 2, yok: 1, bilinmiyor: 0 };
const fmtA = (I, f = fmtNum) => (I == null || I === '' || !isFinite(I) ? '—' : I >= 1000 ? `${f(I / 1000, 2)} kA` : `${Math.round(I)} A`);

/** iki uçtan birinde tek nokta zaman–akım karşılaştırmasına yetmez: noktanın ötesi yalnız I²t kabulüdür (üretici tablosu varsa sonuç ondandır) */
const one = (m) => (m.model === 'FUSE' || m.model === 'POINTS') && (m.dev.curves.min.length === 1 || m.dev.curves.max.length === 1);
const oneText = (m) => t('{dev}: eğride tek nokta var, seçicilik için en az 2 nokta gerekir', { dev: m.dev.name });
const modelOf = (d) => (d && d.tmin && d.tmax && d.dev ? d : tripModel(d));

/**
 * "Tam" sonucunun dayandığı, projede girilmemiş kabuller (kullanıcının doğrulaması gerekenler): [{k, I?}]
 *   upIi / downIi: kompakt şalterin Ii ayarı girilmemiş (üstte kabul edilen en küçük, altta en büyük değer, A);
 *   th: ısıl bölgenin ara biçimi (6·Ir süre bandı) proje kabulü — alt cihaz, üst cihazın alma akımının üstünde de gecikmeli açıyorsa sonucu etkiler;
 *   set: elektronik birimin kayıtta tek değeri olmayan ayarları (d: cihaz, keys: ayar aralıkları);
 *   pts: sigorta / nokta tablosunun yalnız bir ucu girilmiş, öteki akım toleransıyla türetilmiş (d: cihaz; side: eksik uç);
 *   tmInst: kompakt şalterin ani açma süresi ön ayar; volt: geçirilen I²t verisinin gerilimi girilmemiş (d: cihaz);
 *   etu: elektronik birimin toleransları ön ayar; typ: K / Z eğrisinin ani açma aralığı tipik üretici değeri (c: cihazlar)
 */
function assumptions(U, D) {
  const out = [], Ua = U.std && assumedIi(U.dev), Da = D.std && assumedIi(D.dev);
  if (Ua) out.push({ k: 'upIi', I: Ua[0] * U.dev.device.In });
  if (Da) out.push({ k: 'downIi', I: Da[1] * D.dev.device.In });
  for (const m of [U, D]) {
    const keys = m.model === 'ETU-LSIG' && !m.dev.curves.min.length && !m.dev.curves.max.length ? ['tr', 'Isd', 'tsd', 'Ii'].filter((k) => assumedOf(m.dev, k)) : [];
    if (keys.length) out.push({ k: 'set', d: `ETU ${m.dev.device.In} A`, keys: keys.map((k) => [k, ...assumedOf(m.dev, k)]) });
  }
  if (D.instI > U.pickLo && [U, D].some((m) => m.model === 'TM-60947' && m.std && !m.dev.parametric.t6)) out.push({ k: 'th' });
  if ([U, D].some((m) => m.model === 'ETU-LSIG' && !m.dev.curves.min.length && !m.dev.curves.max.length && !Object.keys(m.dev.parametric.tol).length)) out.push({ k: 'etu' });
  for (const m of [U, D]) if (m.model === 'FUSE' || m.model === 'POINTS') { const c = m.dev.curves; if (!c.min.length !== !c.max.length) out.push({ k: 'pts', d: m.dev.name, side: c.min.length ? 'max' : 'min' }); }
  if (D.model === 'FUSE' && U.model === 'ETU-LSIG' && U.dev.device.settings.Ii == null && !U.dev.curves.min.length && !U.dev.curves.max.length) out.push({ k: 'sabit' });
  const typ = [U, D].filter((m) => m.std && isTyp(m.dev)).map((m) => `${m.dev.device.curve}${m.dev.device.In}`);
  if (typ.length) out.push({ k: 'typ', c: typ.join(', ') });
  return out;
}
/** Kabullerin metni (" — doğrulayın: …"); liste boşsa boş. tr: t (arayüz) / tOut (belge) */
export function confirmText(list, tr) {
  if (!list?.length) return '';
  const I = (x) => Math.round(x.I), n = tr === tOut ? fmtNumOut : fmtNum;
  return tr(N_(' — doğrulayın: {list}'), { list: list.map((x) => (x.k === 'pts' ? (x.side === 'min' ? tr(N_('{dev} için en erken (erime) eğrisi girilmedi, en geç eğriden türetildi'), { dev: x.d }) : tr(N_('{dev} için en geç (toplam kesme) eğrisi girilmedi, en erken eğriden türetildi'), { dev: x.d })) : x.k === 'upIi' ? tr(N_('üst cihazın Ii ayarı girilmemiş, {I} A kabul edildi'), { I: I(x) }) : x.k === 'downIi' ? tr(N_('alt cihazın Ii ayarı girilmemiş, {I} A kabul edildi'), { I: I(x) }) : x.k === 'set' ? tr(N_('{dev} ayarları girilmemiş, en olumsuz değerler kabul edildi ({list})'), { dev: x.d, list: x.keys.map(([k, a, b]) => `${k} ${n(a)}…${n(b)}`).join(', ') }) : x.k === 'tmInst' ? tr(N_('kompakt şalterin ani açma süresi 0,1 s altında kabul edildi')) : x.k === 'volt' ? (x.U ? tr(N_('{dev}: geçirilen I²t değeri {U} V içindir, çalışma gerilimi bilinmiyor'), { dev: x.d, U: x.U }) : tr(N_('{dev}: geçirilen I²t değerinin gerilimi girilmedi'), { dev: x.d })) : x.k === 'sabit' ? tr(N_('üst kesicinin kapatılamayan sabit ani açması (dayanım sınırı) olmadığı kabul edildi')) : x.k === 'tek' ? tr(N_('{dev}: {I} A için girilen tek I²t değeri daha yüksek akımda da geçerli kabul edildi'), { dev: x.d, I: I(x) }) : x.k === 'typ' ? tr(N_('{c}: ani açma aralığı tipik üretici değeri'), { c: x.c }) : x.k === 'th' ? tr(N_('kompakt şalterin ısıl eğrisi kabul (üretici eğrisi)')) : tr(N_('elektronik açma biriminin toleransları kabul (üretici beyanı)')))).join('; ') });
}
/** Ani açma bölgeleri ayrık değil: gerekçe metni */
export const instantText = (down, up, tr) => tr(N_('seçici değil — alt cihazın ani açma üst sınırı {down} A ≥ üst cihazın ani açma alt sınırı {up} A'), { down: Math.round(down), up: Math.round(up) });

/**
 * Üst / alt cihaz çifti.
 * @param {object} up, down  TCC cihaz kayıtları (ya da tripModel sonuçları)
 * @param {{Ikmax?, Ikmin?, Ikearth?, table?: object[], gates?: object[], Un?: number, dt?: number, n?: number}} o Ikearth: en büyük toprak arızası akımı (A), G karşılaştırmasının üst ucu; gates: kullanıcının kapı tablosu; Un: çalışma gerilimi (V)
 */
export function evaluatePair(up, down, o = {}) {
  const r = pairOf(up, down, o), g = r.ground;
  // toprak arızası akımı üst cihazın fazından da geçer: faz açması (S / I) o akıma varmadan karışıyorsa G kademelerinin ayrık olması seçicilik değildir
  if (g?.level === 'tam' && r.level !== 'tam' && !(r.Is >= g.Ie)) r.ground = { ...g, level: r.level, Is: r.Is, why: 'faz' };
  return r;
}
function pairOf(up, down, o) {
  const U = modelOf(up), D = modelOf(down);
  const Ik3 = +o.Ikmax > 0 ? +o.Ikmax : null, Ikmin = +o.Ikmin > 0 ? +o.Ikmin : null, Ie = +o.Ikearth > 0 ? +o.Ikearth : null;
  const Ikmax = Ik3 && Ie > Ik3 ? Ie : Ik3; // toprak arızası akımı da iki cihazın fazından geçer: Ik maks'tan büyükse faz eğrileri ona kadar taranır
  const dt = +o.dt >= 0 ? +o.dt : P.study.dt;
  const res = { up: U.dev, down: D.dev, Ikmax, Ikmin, level: 'bilinmiyor', Is: null, IsCurve: null, basis: 'eğri', notes: [], warnings: [], intervals: [], overloadOverlap: false, below80: false, table: null, ground: null, ...(Ikmax !== Ik3 ? { byEarth: true } : {}) };
  if (rangeBad(Ikmin, Ik3)) { res.rangeBad = true; res.Ikmax = Ik3; res.notes.push(rangeText(Ikmin, Ik3)); return res; }
  const gates = [U, D].some((m) => m.model === 'FUSE' && !m.dev.curves.min.length && !m.dev.curves.max.length);
  // toprak arızası (G): üst cihazda varsa. Alt cihazda G yoksa arızayı onun faz eğrisi keser
  if (U.ok && U.ground && (D.ok || gates)) res.ground = groundPair(U, D, { Ikmax: Ik3, Ikmin, Ie, dt, gates: o.gates });
  if (gates) return capMax(gatePair(res, U, D, { ...o, Ikmax, dt }), 1e5);
  if (!U.ok || !D.ok) { res.notes.push(...(U.ok ? [] : [t('Üst cihaz: {errors}', { errors: U.errors.join('; ') })]), ...(D.ok ? [] : [t('Alt cihaz: {errors}', { errors: D.errors.join('; ') })])); return res; }
  if (U.pickLo < D.pickLo) res.warnings.push(t('Üst cihazın alma akımı alt cihazınkinden küçük — sıralamayı denetleyin'));
  // Standart modelli iki cihazda ani açma bölgeleri ayrık olmalı (pano cetvelinin ölçütü, selectivity.js): Ik maks alt cihazın kesin ani
  // açma akımının altında kalsa da alt cihaz gecikmeli açarken üst cihaz ani açabilecek kadar yakındır → seçici sayılmaz. Üretici tablosu önceliklidir
  const row = tableRow(res, o.table, U, D), hasRow = !!row && (row.total || row.Is_kA > 0);
  if (!hasRow && (one(U) || one(D))) { res.notes.push(oneText(one(U) ? U : D)); return res; }
  const inst = !hasRow && U.std && D.std && !(D.std.magHi < U.std.magLo);
  const setInst = () => { res.level = 'yok'; res.reason = 'ani'; res.Is ??= U.std.magLo; res.upMagLo = U.std.magLo; res.downMagHi = D.std.magHi; };
  // Ik maks alt cihazın kesin alma akımına ulaşmıyorsa taranacak bölge yoktur: boş tarama "tam seçici" kanıtı sayılmaz (çoğunlukla A/kA karışıklığı)
  if (Ikmax && isFinite(D.pickHi) && Ikmax <= D.pickHi) {
    res.notes.push(t('Ik maks = {I}, alt cihazın alma akımının ({pick}) altında — değeri ve birimini (A / kA) denetleyin', { I: fmtA(Ikmax), pick: fmtA(D.pickHi) }));
    if (inst) setInst();
    return res;
  }
  const Ia = Math.min(D.pickLo, U.pickLo) * 0.98;
  const Ib = Ikmax || Math.max(D.instI, U.instI, D.pickHi * 50) * 20;
  const scan = scanSelectivity(U.tmin, D.tmax, Ia, Ib, { n: o.n || 400, dt, breaks: [U, D].flatMap((m) => [...(m.breaks || []), m.pickLo, m.pickHi]) });
  res.intervals = scan.intervals;
  res.IsCurve = scan.first;
  res.Is = scan.first;
  const fast = D.instI;
  if (scan.first == null) res.level = 'tam';
  else if (scan.first >= fast * (1 - 1e-6)) res.level = 'kısmi';
  else {
    // ihlal aşırı yük bölgesinde başlıyor: kısa devre bölgesi [fast, Ib] temiz mi?
    const scClean = !scan.intervals.some(([a, b]) => b > fast * (1 + 1e-6) && a < Ib);
    res.overloadOverlap = true;
    res.level = scClean && isFinite(fast) ? 'kısmi' : 'yok';
    if (scClean && isFinite(fast)) { res.reason = 'gecikmeli'; res.fastI = fast; }
  }
  if (inst) setInst();
  if (scan.first != null) {
    const tc = D.tmax(scan.first);
    if (isFinite(tc) && tc < P.study.tTableOnly) { res.below80 = true; res.notes.push(t('Çakışma {ms} ms\'de (< {limit} ms): eğri karşılaştırması geçerli değil — üretici seçicilik tablosu gerekir', { ms: Math.round(tc * 1000), limit: P.study.tTableOnly * 1000 })); }
  }
  // sigorta–sigorta: kısa süreli bölgede I²t ölçütü
  if (U.model === 'FUSE' && D.model === 'FUSE' && Ikmax) {
    const f = fuseFuseI2t(U.dev, D.dev, Ikmax);
    if (f?.basis === 'I²t') { res.fuse = f; res.notes.push(f.text); }
  }
  if (!hasRow && res.level !== 'yok' && (U.model === 'FUSE' || D.model === 'FUSE')) shortCircuit(res, U, D, { Ia, Ib, dt, Un: o.Un });
  // üretici tablosu
  if (hasRow) {
    res.table = row; res.basis = 'tablo';
    const IsT = row.total ? Infinity : row.Is_kA * 1000;
    res.Is = IsT;
    if (row.total) res.level = 'tam';
    else if (Ikmax) res.level = Ikmax <= IsT ? 'tam' : 'kısmi';
    else res.level = 'kısmi';
    if (res.overloadOverlap && res.level === 'tam' && scan.first != null && scan.first < fast) { res.level = 'kısmi'; res.reason = 'gecikmeli'; res.fastI = fast; }
    res.notes.push(tableText(row));
  } else if (Ikmax && res.level === 'tam' && scan.first == null) res.notes.push(t('Ik maks = {I}\'e kadar bantlar ayrık', { I: fmtA(Ikmax) }));
  capMax(res, Ib);
  if ((res.level === 'tam' || res.level === 'kısmi') && res.basis !== 'tablo') res.confirm = [...assumptions(U, D), ...(res.confirm || [])];
  // Ik min'de alt cihaz açıyor mu (koruma yeterliliği; ayrıntılı kontrol boyutlandırma motorundadır)
  if (Ikmin) {
    const tm = D.tmax(Ikmin);
    if (!isFinite(tm)) res.warnings.push(t('Alt cihaz Ik min = {I}\'de kesin açmıyor', { I: fmtA(Ikmin) }));
    else if (tm > P.study.tDisc) res.warnings.push(t('Alt cihaz Ik min = {I}\'de {t} s\'de açıyor (> {limit} s)', { I: fmtA(Ikmin), t: +tm.toPrecision(3), limit: P.study.tDisc }));
  }
  if (res.overloadOverlap && res.level !== 'yok') res.warnings.push(t('Alt cihazın gecikmeli (ısıl / L) bölgesinde bantlar örtüşüyor ({from} – {to})', { from: fmtA(res.IsCurve), to: fmtA(fast) }));
  return res;
}

/** Ik maks bilinmiyorsa "tam" yalnız taranan akıma kadar kanıttır; üreticinin "T" değeri akımdan bağımsızdır */
function capMax(res, Ib) {
  if (!res.Ikmax && res.level === 'tam' && !res.table?.total) { res.level = 'kısmi'; res.Is = Ib; res.noMax = true; }
  return res;
}
/** Üretici tablosunun satırı; belirsiz eşleşmede tablo kullanılmaz (tableAmbig), noktalaması farklı ad yazılır (tableLoose) */
function tableRow(res, table, U, D) {
  const row = lookupSelectivity(table, U.dev, D.dev), name = (r) => `${r.up} / ${r.down}`;
  if (row?.ambiguous) { res.tableAmbig = row.rows.map(name); return null; }
  if (row?.loose && (row.total || row.Is_kA > 0)) res.tableLoose = name(row);
  return row;
}
/**
 * Toprak arızası (G) seçiciliği: en büyük toprak arızası akımına (Ie) kadar. Ie bilinmiyorsa bilinen en büyük akıma kadar taranır: örtüşme yine örtüşmedir,
 * ama temiz tarama "tam" kanıtı değildir. Alt cihazın faz açmaları (S, I) da toprak arızasını keser; üst cihazda yalnız G alınır, faz açmaları çiftin kendi sonucudur.
 * phase: alt cihazda G yok, faz eğrisiyle karşılaştırıldı (eğrisi girilmemiş gG'de standardın en geç kesme sınırı).
 * @returns {{level, Is, Ie, end, phase: boolean, why?: 'pick'|'min'|'Ie'}|null} null: alt cihazın karşılaştırılacak eğrisi yok
 */
function groundPair(U, D, { Ikmax, Ikmin, Ie, dt, gates }) {
  const L = !D.ok && D.dev.device.fuseClass === 'gG' ? fuseLimits(D.dev.device.In, D.dev.device.fuseSys, (gates || []).find((g) => Math.abs(+g.In - D.dev.device.In) < 1e-6)) : null, F = L && fuseEnvelope(D.dev.device.In, L);
  if (!D.ok && !F) return null;
  const u = U.ground, p = F ? { tmax: F.hi, pickLo: F.pickLo, pickHi: F.pickHi, breaks: L.g } : D, phase = !D.ground, d = D.ground || p, end = Ie || Math.max(Ikmax || 0, Ikmin || 0) || d.pickHi * 100, res = { level: 'bilinmiyor', Is: null, Ie, end, pick: d.pickHi, Ikmin, phase };
  if (Ie && rangeBad(Ikmin, Ie)) return { ...res, why: 'min' };
  const Is = scanSelectivity(u.tmin, (I) => Math.min(d.tmax(I), p.tmax(I)), Math.min(u.pickLo, d.pickLo) * 0.98, end, { n: 200, dt, breaks: [...(u.breaks || []), ...(d.breaks || []), ...(p.breaks || []), p.pickHi] }).first;
  if (Is == null && end <= d.pickHi) return { ...res, why: 'pick' }; // arıza akımı alt cihazın alma akımına ulaşmıyor
  if (Is == null) return Ie ? { ...res, level: 'tam' } : { ...res, why: 'Ie' };
  return { ...res, Is, level: Is <= u.pickLo * (1 + 1e-3) ? 'yok' : 'kısmi' }; // üst cihaz G'yi algıladığı akımdan başlayarak önce açabiliyorsa seçici bölge yoktur
}

/** Eğrisi girilmemiş sigortanın sonucu neye dayanıyor */
export const basisText = (r, tr) => (r.basis === 'oran' ? tr(N_('IEC 60269-2 / 60269-3 madde 7.8: gG 1:1,6')) : tr(N_('IEC 60269 gG sınır değerleri')));
const energy = (x) => fmtNum(Math.round(x), 0);
/** Kanıtın neden bittiği (src/tcc/gg.js fusePair) */
function whyText(f, U, D) {
  const v = f.v || {}, up = U.dev.name, down = D.dev.name;
  switch (f.why) {
    case 'volt': return t('{dev}: geçirilen I²t değeri {U} V için girilmiş, çalışma geriliminde daha yüksektir', { dev: down, U: v.U });
    case 'i2t': return t('{down} en çok {a} A²s geçirir, {up} için en küçük erime öncesi I²t {b} A²s', { down, up, a: energy(v.a), b: energy(v.b) });
    case 'letEnd': return t('{dev}: geçirilen I²t değeri bu akım için girilmedi', { dev: down });
    case 'icn': return t('{dev}: enerji sınıfı 3 yalnız Icn değerine kadar geçerlidir', { dev: down });
    case 'nolet': return t('{dev}: geçirdiği I²t girilmedi (üretici verisi ya da enerji sınıfı)', { dev: down });
    case 'nopre': return t('{dev}: bu akımdaki en küçük erime öncesi I²t bilinmiyor', { dev: up });
    case 'peak': return t('{dev}: geçirdiği tepe akımı {up} ani açma eşiğini ({I} tepe) aşıyor ya da bu akım için girilmedi', { dev: down, up, I: fmtA(v.I) });
    case 'nopeak': return t('üst kesici bu akımdan sonra ani açabilir; {dev} için geçirilen tepe akımı ya da üretici seçicilik tablosu girin', { dev: down });
    case 'ff': return t('sigortaların I²t değerleri girilmedi; standardın 1:1,6 kuralı yalnız NH gövdeli, 16 A ve üstü gG çiftte ve deney akımına kadar kanıttır');
    case 'th': return t('kompakt şalterin ısıl eğrisi girilmedi');
    default: return t('aşırı yük bölgesinde standardın sınırları ayrık değil');
  }
}
/** Sonuçta kullanılan sınıf / ürün verisi notları ve doğrulanacak gerilim */
function noteUsed(res, f, U, D, Un) {
  for (const x of f.used) {
    if (x.k === 'cls') res.notes.push(t('{dev}: enerji sınıfı 3, Icn {Icn} A için en çok {a} A²s (EN 60898-1:2019 Ek ZA)', { dev: x.d, Icn: x.Icn, a: energy(x.i2t) }));
    else if (x.k === 'let') res.notes.push(t('{dev}: girilen I²t verisi kullanıldı', { dev: x.d }));
    else if (x.k === 'own') res.notes.push(t('{dev}: sizin sınır noktası tablonuz kullanıldı', { dev: x.d }));
  }
  if (!f.i2t) return;
  const lt = D.dev.letThrough, end = f.first ?? res.Ikmax ?? 1e5;
  const one1 = (m, p) => (p.length === 1 && p[0][0] < end * (1 - 1e-6) ? [{ k: 'tek', d: m.dev.name, I: p[0][0] }] : []); // sigortada tek değer yukarı uzatılır (gg.js at)
  res.confirm = [...(lt.i2t.length && !(lt.U && Un > 0) ? [{ k: 'volt', d: D.dev.name, U: lt.U }] : []), ...one1(U, U.dev.letThrough.i2tPre), ...(D.model === 'FUSE' ? one1(D, lt.i2t) : [])];
}

/**
 * Eğrisi girilmemiş gG sigortalı çift: standart sınır değerleriyle (gg.js). Yalnız kanıtlanan "tam"dır; kesin aykırılık "yok" / "kısmi",
 * kalanı "bilinmiyor" — kanıtlanan sınır Is alanında ve metinde yazılır.
 */
function gatePair(res, U, D, o) {
  const text = (l) => l.filter((m) => !m.ok).map((m) => (m.std ? t('Sigorta eğrisi yok: üretici ya da sayısallaştırılmış nokta tablosu girin (hazır sigorta eğrisi dağıtılmaz)') : m.errors.join('; '))).filter((x, i, a) => a.indexOf(x) === i).join('; ');
  const missing = text([U, D].filter((m) => !m.std)), ask = text([U, D]); // ask: standart sınırların yetmediği sonuçta çare üretici eğrisidir
  const row = tableRow(res, o.table, U, D);
  if (row && (row.total || row.Is_kA > 0)) { // üretici tablosu eğri gerektirmez
    res.table = row; res.basis = 'tablo'; res.Is = row.total ? Infinity : row.Is_kA * 1000;
    res.level = row.total || (o.Ikmax && o.Ikmax <= res.Is) ? 'tam' : 'kısmi';
    res.notes.push(tableText(row));
    return res;
  }
  const p = [U, D].find(one);
  if (p) { res.notes.push([missing, oneText(p)].filter(Boolean).join('; ')); return res; }
  const f = [U, D].some((m) => m.model !== 'FUSE' && !m.ok) ? { none: 'model' } : fusePair(U, D, { Ib: o.Ikmax || 1e5, dt: o.dt, gates: o.gates, Un: o.Un });
  if (f.none) {
    const why = f.none === 'aM' ? t('{dev}: aM sigortanın standart sınırları kullanılmaz', { dev: f.dev }) : f.none === 'In' ? t('{dev}: {In} A için doğrulanmış standart sınır değeri yok (16 A altında gövdeyi NH seçin)', { dev: f.dev, In: f.In }) : '';
    res.notes.push([missing, why].filter(Boolean).join('; '));
    return res;
  }
  noteUsed(res, f, U, D, o.Un);
  const conf = () => { res.confirm = [...assumptions(U, D).filter((x) => x.k !== 'th'), ...(D.model === 'TM-60947' && D.std ? [{ k: 'tmInst' }] : []), ...(res.confirm || [])]; };
  res.basis = f.ratio ? 'oran' : 'sınır';
  const pick = D.model === 'FUSE' ? f.pickHi : D.pickHi;
  if (o.Ikmax && o.Ikmax <= pick) { // Ik alt cihazı kesin çalıştırmıyor: evaluatePair ile aynı kural
    res.notes.unshift(t('Ik maks = {I}, alt cihazın alma akımının ({pick}) altında — değeri ve birimini (A / kA) denetleyin', { I: fmtA(o.Ikmax), pick: fmtA(pick) }));
    return res;
  }
  if (f.first == null && o.Ikmax) { res.level = 'tam'; conf(); return res; }
  res.Is = res.IsCurve = f.first;
  if (f.bad != null) {
    res.level = f.first >= f.fast * (1 - 1e-6) ? 'kısmi' : 'yok';
    if (res.level === 'yok') res.Is = f.bad; else conf();
    return res;
  }
  if (f.first == null) { res.level = 'tam'; conf(); return res; }
  const a = f.first >= f.fast * (1 - 1e-6) ? t('{I} değerine kadar seçici olduğu standart sınır değerleriyle kanıtlanıyor, üstü kontrol edilemedi', { I: fmtA(f.first) }) : t('{I} üstünde standart sınır değerleri yetmiyor', { I: fmtA(f.first) });
  if (f.first < f.fast * (1 - 1e-6)) res.Is = null; // aşırı yük bölgesinde biten kanıt seçicilik sınırı değildir
  res.notes.unshift(`${a}: ${whyText(f, U, D)}. ${ask}`);
  return res;
}
/** Ürün eğrisi girilmiş sigortada kısa devre bölgesi: eğri 50 ms altında kanıt değildir, I²t (sigorta altta ve üst kesici ani açıyorsa tepe akımı) karşılaştırılır */
function shortCircuit(res, U, D, o) {
  const late = res.reason === 'gecikmeli', f = fusePair(U, D, late ? { ...o, Ia: D.instI * (1 + 1e-6) } : o), s = res.IsCurve;
  if (f.none) return;
  const tm = () => { if (D.model === 'TM-60947' && D.std) res.confirm = [{ k: 'tmInst' }, ...(res.confirm || [])]; };
  if (late) { // aşırı yük bölgesi örtüşüyor: "ani açma bölgesi ayrık" ancak kanıtlanırsa yazılır
    noteUsed(res, f, U, D, o.Un); tm();
    if (f.first != null) { res.level = 'bilinmiyor'; res.reason = res.Is = null; res.notes.unshift(whyText(f, U, D)); }
    return;
  }
  if (f.first == null) { noteUsed(res, f, U, D, o.Un); tm(); if (s != null) { res.level = 'tam'; res.Is = null; res.below80 = false; } if (f.i2t || s != null || f.byRatio) res.basis = f.byRatio && !f.i2t ? 'oran' : 'I²t'; return; }
  if (s != null && Math.abs(f.first / s - 1) < 1e-3 && !(f.i2t && f.hard)) return; // eğriler zaten burada örtüşüyor
  noteUsed(res, f, U, D, o.Un); tm();
  res.Is = f.first; res.basis = f.i2t || f.hard ? 'I²t' : 'eğri';
  if (f.hard) { res.level = 'kısmi'; res.notes.unshift(whyText(f, U, D)); return; }
  if (s != null && f.first > s) { res.level = 'kısmi'; return; }
  res.level = 'bilinmiyor';
  if (f.first < f.fast * (1 - 1e-6)) { res.Is = null; res.notes.unshift(`${t('{I} üstünde standart sınır değerleri yetmiyor', { I: fmtA(f.first) })}: ${whyText(f, U, D)}`); return; } // aşırı yük bölgesinde biten kanıt seçicilik sınırı değildir
  res.notes.unshift(t('{I} değerine kadar seçici, üstü kontrol edilemedi: {why}', { I: fmtA(f.first), why: whyText(f, U, D) }));
}
const tableText = (row) => t('Üretici tablosu: {value}{source}{date}', { value: row.total ? t('tam seçici (T)') : `Is = ${fmtNum(row.Is_kA)} kA`, source: row.source ? ` — ${row.source}` : '', date: row.date ? `, ${row.date}` : '' });

/** Sonucun özeti. out: rapora yazılır (belgenin çıktı dili) — varsayılan arayüz dili */
export function pairText(r, { out = false } = {}) {
  const T = out ? tOut : t, A = (I) => fmtA(I, out ? fmtNumOut : fmtNum);
  const b = r.basis === 'tablo' ? T(' (üretici tablosu)') : r.basis === 'I²t' ? ' (I²t)' : r.basis === 'sınır' || r.basis === 'oran' ? ` (${basisText(r, T)})` : T(' (eğri)');
  if (r.level === 'tam') return T('tam seçici{ik}{is}{basis}', { ik: r.Ikmax ? T(' — Ik maks {I}', { I: A(r.Ikmax) }) : '', is: isFinite(r.Is) && r.Is ? `, Is = ${A(r.Is)}` : '', basis: b }) + confirmText(r.confirm, T);
  if (r.noMax) return T(N_('{I} değerine kadar seçici, üstü kontrol edilemedi: {why}'), { I: A(r.Is), why: T(N_('Ik maks bilinmiyor')) }) + b + confirmText(r.confirm, T);
  if (r.level === 'kısmi') return (r.reason === 'gecikmeli' ? T('kısmi seçici: Is = {Is} — alt cihazın gecikmeli bölgesinde bantlar örtüşüyor, ani açma bölgesi (≥ {fast}) ayrık{basis}', { Is: A(r.IsCurve), fast: A(r.fastI), basis: b }) : T('kısmi seçici: Is = {Is}\'e kadar{ik}{basis}', { Is: A(r.Is), ik: r.Ikmax ? T(' (Ik maks {I})', { I: A(r.Ikmax) }) : '', basis: b })) + confirmText(r.confirm, T);
  if (r.level === 'yok' && r.reason === 'ani') return instantText(r.downMagHi, r.upMagLo, T);
  if (r.level === 'yok') return T('seçici değil — bantlar {I}\'den itibaren örtüşüyor{basis}', { I: A(r.Is), basis: b });
  if (r.rangeBad) return T(N_('kontrol edilemedi: {note}'), { note: rangeText(r.Ikmin, r.Ikmax, T) });
  return r.notes.length ? T('kontrol edilemedi: {note}', { note: r.notes[0] }) : T('değerlendirilemedi');
}

/** Toprak arızası (G) sonucu faz eğrisininkinden kötüyse o sonuç, değilse null: PANO, BOYUTLANDIR ve TCC penceresi aynı ölçütle okur */
const WORSE = { yok: 0, 'kısmi': 1, bilinmiyor: 2, tam: 3 };
export const worseGround = (r) => (r.ground && WORSE[r.ground.level] < WORSE[r.level] ? r.ground : null);
/** Toprak arızası (G) sonucunun metni */
export function groundText(g, { out = false } = {}) {
  const T = out ? tOut : t, A = (I) => fmtA(I, out ? fmtNumOut : fmtNum), none = T(N_('en büyük toprak arızası akımı (Ik1 maks) girilmedi'));
  const s = g.why === 'faz' ? (g.Is > 0 ? T(N_('yalnız G kademesi seçici; üst cihazın faz açması {I} değerinden sonra bu arızada da çalışabilir'), { I: A(g.Is) }) : T(N_('kontrol edilemedi: {note}'), { note: 'Isd / Ii' })) : g.level === 'tam' ? T(N_('tam seçici — en büyük toprak arızası akımı {I}'), { I: A(g.Ie) })
    : g.level === 'yok' ? T(N_('seçici değil — bantlar {I}\'den itibaren örtüşüyor{basis}'), { I: A(g.Is), basis: g.Ie ? '' : ` — ${none}` })
    : g.level === 'kısmi' ? T(N_('kısmi seçici: Is = {Is}\'e kadar{ik}{basis}'), { Is: A(g.Is), ik: '', basis: g.Ie ? '' : ` — ${none}` })
    : T(N_('kontrol edilemedi: {note}'), { note: g.why === 'Ie' ? T(N_('{I} değerine kadar bantlar ayrık, {why}'), { I: A(g.end), why: none })
      : g.why === 'min' ? T(N_('Ik min ({min}), en büyük toprak arızası akımından ({max}) büyük'), { min: A(g.Ikmin), max: A(g.Ie) })
      : T(g.phase ? N_('arıza akımı {I}, alt cihazın alma akımının ({pick}) altında') : N_('arıza akımı {I}, alt cihazın G alma akımının ({pick}) altında'), { I: A(g.end), pick: A(g.pick) }) });
  return T(N_('Toprak arızası (G): {text}'), { text: s }) + (g.phase ? `; ${T(N_('alt cihazda G açması yok, faz eğrisiyle karşılaştırıldı'))}` : '');
}
/** Çiftin çalışmada gösterilen bütün sonucu: pencere, Hesap sekmesi, PDF ve rapor aynı metni yazar */
export function studyPairText(r, { out = false } = {}) {
  const T = out ? tOut : t;
  return [pairText(r, { out }), ...(r.byEarth && !r.rangeBad ? [T(N_('Toprak arızası akımı (Ik1 maks) Ik maks değerinden büyük: faz eğrileri {I} değerine kadar karşılaştırıldı'), { I: fmtA(r.Ikmax, out ? fmtNumOut : fmtNum) })] : []), ...(r.tableAmbig ? [T(N_('Üretici tablosunda bu çifte birden çok farklı satır uyuyor ({list}); tablo kullanılmadı, satırdaki adı cihazın adıyla aynı yazın'), { list: r.tableAmbig.join('; ') })] : []),
    ...(r.tableLoose ? [T(N_('Tablo satırı "{row}" yalnız ad benzerliğiyle eşleşti, doğrulayın'), { row: r.tableLoose })] : []), ...(r.ground ? [groundText(r.ground, { out })] : [])].join('. ');
}

/** Çalışmadaki ardışık çiftler (cihaz listesi kaynaktan yüke sıralı) ve özel çiftler */
export function studyPairs(state) {
  const devs = state.devices || [];
  const pairs = [];
  for (let i = 1; i < devs.length; i++) pairs.push({ up: devs[i - 1], down: devs[i], auto: true });
  for (const p of state.extraPairs || []) {
    const up = devs.find((d) => d.id === p.up), down = devs.find((d) => d.id === p.down);
    if (up && down && up !== down && !pairs.some((x) => x.up === up && x.down === down)) pairs.push({ up, down, auto: false });
  }
  return pairs;
}

const clone = (d) => normalizeTccDevice(JSON.parse(JSON.stringify(d)));
const score = (r) => RANK[r.level] * 1e9 + (r.Is == null ? 1e8 : Math.min(isFinite(r.Is) ? r.Is : 1e8, 1e8));

/**
 * Ayar önerileri: kilitsiz cihazların ayarlanabilir parametrelerinde (adım listeleri) tek ve çift (Isd+tsd, Ir+tr)
 * değişiklikleri dener; seçicilik düzeyini ya da Is'i iyileştirenleri en küçük değişiklik önde olacak şekilde döndürür.
 * Üst cihaz için yalnız artış (ayar yükseltme), alt cihaz için yalnız azaltma önerilir; Ii için "kapalı" da denenir.
 * Öneriler koruma koşullarını (kablo, Ik min) yeniden denetlemeyi gerektirir — metinde belirtilir.
 */
export function suggestSettings(up, down, o = {}) {
  const base = evaluatePair(up, down, o);
  if (base.level === 'tam' || base.level === 'bilinmiyor' || base.noMax) return { base, items: [] };
  const items = [];
  const tryDev = (which) => {
    const dev = which === 'up' ? up : down;
    if (!dev || dev.locked) return;
    const keys = SETTING_KEYS[dev.parametric?.model] || [];
    const s = dev.device.settings;
    const cand = (k) => {
      const steps = stepsOf(dev, k), cur = s[k];
      if (cur == null) return which === 'down' ? [] : []; // kapalı bölgeyi önermeyiz
      const vals = steps.filter((v) => (which === 'up' ? v > cur + 1e-9 : v < cur - 1e-9));
      if (which === 'up' && (k === 'Ii') && cur != null) vals.push(null); // ani açmayı kapat
      return vals;
    };
    const run = (changes) => {
      const u = which === 'up' ? clone(up) : up, dn = which === 'down' ? clone(down) : down;
      const t = which === 'up' ? u : dn;
      for (const [k, v] of changes) applySetting(t, k, v);
      if (t.parametric.model === 'ETU-LSIG' && t.device.settings.Isd == null && t.device.settings.Ii == null) return;
      if (t.device.settings.Ir > 1 + 1e-9) return;
      const r = evaluatePair(u, dn, o);
      if (score(r) > score(base) + 1e-6) items.push({ dev: dev.id, which, devName: dev.name, changes: changes.map(([k, v]) => ({ key: k, from: s[k], to: v })), level: r.level, Is: r.Is, res: r, cost: changes.reduce((a, [k, v]) => a + cost(s[k], v), 0) });
    };
    for (const k of keys) for (const v of cand(k)) run([[k, v]]);
    if (keys.includes('Isd')) for (const a of cand('Isd')) for (const b of cand('tsd')) run([['Isd', a], ['tsd', b]]);
    if (keys.includes('tr')) for (const a of cand('Ir')) for (const b of cand('tr')) run([['Ir', a], ['tr', b]]);
  };
  tryDev('up'); tryDev('down');
  const lg = (x) => (x == null ? 0 : !isFinite(x) ? 9 : Math.round(Math.log10(x) * 20) / 20);
  items.sort((a, b) => RANK[b.level] - RANK[a.level] || lg(b.Is) - lg(a.Is) || a.changes.length - b.changes.length || a.cost - b.cost);
  // aynı cihaz + aynı parametre kümesinden yalnız en iyisi
  const seen = new Set(), out = [];
  for (const it of items) { const k = it.dev + ':' + it.changes.map((c) => c.key).join('+'); if (seen.has(k)) continue; seen.add(k); out.push(it); if (out.length >= (o.limit || 5)) break; }
  for (const it of out) it.text = suggestionText(it);
  return { base, items: out };
}
const cost = (a, b) => (a == null || b == null ? 3 : Math.abs(Math.log(Math.max(b, 1e-6) / Math.max(a, 1e-6))));
const fv = (v) => (v == null ? t('kapalı') : fmtNum(+v, 3));
export function suggestionText(it) {
  const ch = it.changes.map((c) => `${c.key} ${fv(c.from)} → ${fv(c.to)}`).join(', ');
  const extra = it.changes.some((c) => c.key === 'Ii' && c.to == null) ? t(' — ani açma kapatılınca kablo kısa devre korumasını (I²t) ve Ik maks dayanımını (Icw) denetleyin') : it.which === 'up' ? t(' — üst cihazın kendi kablo/Ik min koşullarını yeniden denetleyin') : t(' — yük akımı ve yol alma koşullarını yeniden denetleyin');
  const res = it.level === 'tam' ? t('tam seçici') : it.level === 'kısmi' ? t('kısmi, Is = {I}', { I: fmtA(it.Is) }) : t('hâlâ seçici değil, ilk çakışma {I}\'e kayar', { I: fmtA(it.Is) });
  return `${it.devName}: ${ch} → ${res}${extra}`;
}

/** Öneriyi cihaza uygular (kilitli cihaza uygulanmaz) */
export function applySuggestion(dev, it) {
  if (!dev || dev.locked) return false;
  for (const c of it.changes) applySetting(dev, c.key, c.to);
  return true;
}
