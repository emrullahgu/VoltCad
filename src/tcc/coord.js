// TCC seçicilik değerlendirmesi ve ayar önerileri (DOM'suz).
//
// Ölçüt (zaman–akım bantlarıyla): alt cihazın EN GEÇ açma süresi + Δt < üst cihazın EN ERKEN açma süresi, alt cihazın
// alma akımından Ik maks'a kadar her akımda. Bozulduğu ilk akım seçicilik sınırı Is'tir:
//   Is > Ik maks (ya da yok) → tam seçici; Is ≥ alt cihazın kısa devre ("hızlı", t ≤ 0,1 s) bölgesi başı → kısmi (Is'e kadar);
//   ihlal yalnız aşırı yük bölgesindeyse → kısmi (aşırı yük); aksi halde seçici değil.
// Çakışma 80 ms altındaysa (presets.study.tTableOnly) eğrilerle karar verilemez: üretici seçicilik tablosu gerekir
// (akım sınırlayıcı kesicilerde dinamik davranış eğrilerde görünmez). Tablo satırı varsa sonuç tablodan alınır.
import P from '../../data/tcc/tolerance-presets.json' with { type: 'json' };
import { tripModel, normalizeTccDevice, applySetting, stepsOf, assumedIi, assumedOf, isTyp, SETTING_KEYS } from './devices.js';
import { scanSelectivity } from './envelope.js';
import { lookupSelectivity } from './tables.js';
import { fuseFuseI2t } from './fuse.js';
import { fmtNum, fmtNumOut, t, tOut, N_ } from '../i18n.js';

export const LEVELS = ['tam', 'kısmi', 'yok', 'bilinmiyor'];
const RANK = { tam: 3, kısmi: 2, yok: 1, bilinmiyor: 0 };
const fmtA = (I, f = fmtNum) => (I == null || I === '' || !isFinite(I) ? '—' : I >= 1000 ? `${f(I / 1000, 2)} kA` : `${Math.round(I)} A`);

const modelOf = (d) => (d && d.tmin && d.tmax && d.dev ? d : tripModel(d));

/**
 * "Tam" sonucunun dayandığı, projede girilmemiş kabuller (kullanıcının doğrulaması gerekenler): [{k, I?}]
 *   upIi / downIi: kompakt şalterin Ii ayarı girilmemiş (üstte kabul edilen en küçük, altta en büyük değer, A);
 *   th: ısıl bölgenin ara biçimi (6·Ir süre bandı) proje kabulü — alt cihaz, üst cihazın alma akımının üstünde de gecikmeli açıyorsa sonucu etkiler;
 *   set: elektronik birimin kayıtta tek değeri olmayan ayarları (d: cihaz, keys: ayar aralıkları);
 *   pts: sigorta / nokta tablosunun yalnız bir ucu girilmiş, öteki akım toleransıyla türetilmiş (d: cihaz; side: eksik uç);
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
  const typ = [U, D].filter((m) => m.std && isTyp(m.dev)).map((m) => `${m.dev.device.curve}${m.dev.device.In}`);
  if (typ.length) out.push({ k: 'typ', c: typ.join(', ') });
  return out;
}
/** Kabullerin metni (" — doğrulayın: …"); liste boşsa boş. tr: t (arayüz) / tOut (belge) */
export function confirmText(list, tr) {
  if (!list?.length) return '';
  const I = (x) => Math.round(x.I), n = tr === tOut ? fmtNumOut : fmtNum;
  return tr(N_(' — doğrulayın: {list}'), { list: list.map((x) => (x.k === 'pts' ? (x.side === 'min' ? tr(N_('{dev} için en erken (erime) eğrisi girilmedi, en geç eğriden türetildi'), { dev: x.d }) : tr(N_('{dev} için en geç (toplam kesme) eğrisi girilmedi, en erken eğriden türetildi'), { dev: x.d })) : x.k === 'upIi' ? tr(N_('üst cihazın Ii ayarı girilmemiş, {I} A kabul edildi'), { I: I(x) }) : x.k === 'downIi' ? tr(N_('alt cihazın Ii ayarı girilmemiş, {I} A kabul edildi'), { I: I(x) }) : x.k === 'set' ? tr(N_('{dev} ayarları girilmemiş, en olumsuz değerler kabul edildi ({list})'), { dev: x.d, list: x.keys.map(([k, a, b]) => `${k} ${n(a)}…${n(b)}`).join(', ') }) : x.k === 'typ' ? tr(N_('{c}: ani açma aralığı tipik üretici değeri'), { c: x.c }) : x.k === 'th' ? tr(N_('kompakt şalterin ısıl eğrisi kabul (üretici eğrisi)')) : tr(N_('elektronik açma biriminin toleransları kabul (üretici beyanı)')))).join('; ') });
}
/** Ani açma bölgeleri ayrık değil: gerekçe metni */
export const instantText = (down, up, tr) => tr(N_('seçici değil — alt cihazın ani açma üst sınırı {down} A ≥ üst cihazın ani açma alt sınırı {up} A'), { down: Math.round(down), up: Math.round(up) });

/**
 * Üst / alt cihaz çifti.
 * @param {object} up, down  TCC cihaz kayıtları (ya da tripModel sonuçları)
 * @param {{Ikmax?, Ikmin?, table?: object[], dt?: number, n?: number}} o
 */
export function evaluatePair(up, down, o = {}) {
  const U = modelOf(up), D = modelOf(down);
  const Ikmax = +o.Ikmax > 0 ? +o.Ikmax : null, Ikmin = +o.Ikmin > 0 ? +o.Ikmin : null;
  const dt = +o.dt >= 0 ? +o.dt : P.study.dt;
  const res = { up: U.dev, down: D.dev, Ikmax, Ikmin, level: 'bilinmiyor', Is: null, IsCurve: null, basis: 'eğri', notes: [], warnings: [], intervals: [], overloadOverlap: false, below80: false, table: null, ground: null };
  if (!U.ok || !D.ok) { res.notes.push(...(U.ok ? [] : [t('Üst cihaz: {errors}', { errors: U.errors.join('; ') })]), ...(D.ok ? [] : [t('Alt cihaz: {errors}', { errors: D.errors.join('; ') })])); return res; }
  if (U.pickLo < D.pickLo) res.warnings.push(t('Üst cihazın alma akımı alt cihazınkinden küçük — sıralamayı denetleyin'));
  // Standart modelli iki cihazda ani açma bölgeleri ayrık olmalı (pano cetvelinin ölçütü, selectivity.js): Ik maks alt cihazın kesin ani
  // açma akımının altında kalsa da alt cihaz gecikmeli açarken üst cihaz ani açabilecek kadar yakındır → seçici sayılmaz. Üretici tablosu önceliklidir
  const row = lookupSelectivity(o.table, U.dev, D.dev), hasRow = !!row && (row.total || row.Is_kA > 0);
  // iki uçtan birinde tek nokta zaman–akım karşılaştırmasına yetmez: noktanın ötesi yalnız I²t kabulüdür (üretici tablosu varsa sonuç ondandır)
  const one = (m) => (m.model === 'FUSE' || m.model === 'POINTS') && (m.dev.curves.min.length === 1 || m.dev.curves.max.length === 1);
  if (!hasRow && (one(U) || one(D))) { res.notes.push(t('{dev}: eğride tek nokta var, seçicilik için en az 2 nokta gerekir', { dev: (one(U) ? U : D).dev.name })); return res; }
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
    if (f) { res.fuse = f; res.notes.push(f.text); if (f.basis === 'I²t' && res.level !== 'yok') { res.basis = 'I²t'; res.level = f.ok ? (res.level === 'kısmi' && res.reason === 'gecikmeli' ? 'kısmi' : 'tam') : 'kısmi'; } }
  }
  // üretici tablosu
  if (hasRow) {
    res.table = row; res.basis = 'tablo';
    const IsT = row.total ? Infinity : row.Is_kA * 1000;
    res.Is = IsT;
    if (row.total) res.level = 'tam';
    else if (Ikmax) res.level = Ikmax <= IsT ? 'tam' : 'kısmi';
    else res.level = 'kısmi';
    if (res.overloadOverlap && res.level === 'tam' && scan.first != null && scan.first < fast) { res.level = 'kısmi'; res.reason = 'gecikmeli'; res.fastI = fast; }
    res.notes.push(t('Üretici tablosu: {value}{source}{date}', { value: row.total ? t('tam seçici (T)') : `Is = ${fmtNum(row.Is_kA)} kA`, source: row.source ? ` — ${row.source}` : '', date: row.date ? `, ${row.date}` : '' }));
  } else if (Ikmax && res.level === 'tam' && scan.first == null) res.notes.push(t('Ik maks = {I}\'e kadar bantlar ayrık', { I: fmtA(Ikmax) }));
  if ((res.level === 'tam' || res.level === 'kısmi') && res.basis === 'eğri') res.confirm = assumptions(U, D);
  // Ik min'de alt cihaz açıyor mu (koruma yeterliliği; ayrıntılı kontrol boyutlandırma motorundadır)
  if (Ikmin) {
    const tm = D.tmax(Ikmin);
    if (!isFinite(tm)) res.warnings.push(t('Alt cihaz Ik min = {I}\'de kesin açmıyor', { I: fmtA(Ikmin) }));
    else if (tm > P.study.tDisc) res.warnings.push(t('Alt cihaz Ik min = {I}\'de {t} s\'de açıyor (> {limit} s)', { I: fmtA(Ikmin), t: +tm.toPrecision(3), limit: P.study.tDisc }));
  }
  // toprak arızası (G) — iki cihazda da varsa
  if (U.ground && D.ground) {
    const Ig = Ikmin || Ikmax || D.ground.pickHi * 100;
    const g = scanSelectivity(U.ground.tmin, D.ground.tmax, Math.min(U.ground.pickLo, D.ground.pickLo) * 0.98, Ig, { n: 200, dt, breaks: [...(U.ground.breaks || []), ...(D.ground.breaks || [])] });
    // arıza akımı alt cihazın G alma akımına ulaşmıyorsa seçicilik değerlendirilemez
    res.ground = { level: Ig <= D.ground.pickHi ? 'bilinmiyor' : g.first == null ? 'tam' : 'kısmi', Is: g.first };
  }
  if (res.overloadOverlap && res.level !== 'yok') res.warnings.push(t('Alt cihazın gecikmeli (ısıl / L) bölgesinde bantlar örtüşüyor ({from} – {to})', { from: fmtA(res.IsCurve), to: fmtA(fast) }));
  return res;
}

/** Sonucun özeti. out: rapora yazılır (belgenin çıktı dili) — varsayılan arayüz dili */
export function pairText(r, { out = false } = {}) {
  const T = out ? tOut : t, A = (I) => fmtA(I, out ? fmtNumOut : fmtNum);
  const b = r.basis === 'tablo' ? T(' (üretici tablosu)') : r.basis === 'I²t' ? ' (I²t)' : T(' (eğri)');
  if (r.level === 'tam') return T('tam seçici{ik}{is}{basis}', { ik: r.Ikmax ? T(' — Ik maks {I}', { I: A(r.Ikmax) }) : '', is: isFinite(r.Is) && r.Is ? `, Is = ${A(r.Is)}` : '', basis: b }) + confirmText(r.confirm, T);
  if (r.level === 'kısmi') return (r.reason === 'gecikmeli' ? T('kısmi seçici: Is = {Is} — alt cihazın gecikmeli bölgesinde bantlar örtüşüyor, ani açma bölgesi (≥ {fast}) ayrık{basis}', { Is: A(r.IsCurve), fast: A(r.fastI), basis: b }) : T('kısmi seçici: Is = {Is}\'e kadar{ik}{basis}', { Is: A(r.Is), ik: r.Ikmax ? T(' (Ik maks {I})', { I: A(r.Ikmax) }) : '', basis: b })) + confirmText(r.confirm, T);
  if (r.level === 'yok' && r.reason === 'ani') return instantText(r.downMagHi, r.upMagLo, T);
  if (r.level === 'yok') return T('seçici değil — bantlar {I}\'den itibaren örtüşüyor{basis}', { I: A(r.Is), basis: b });
  return r.notes.length ? T('değerlendirilemedi: {note}', { note: r.notes[0] }) : T('değerlendirilemedi');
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
  if (base.level === 'tam' || base.level === 'bilinmiyor') return { base, items: [] };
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
