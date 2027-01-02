// Kural paketi "thermeq": OG kablo ampasitesi (IEC 60287) ve trafo ısıl yaşlanması (IEC 60076-7) bulguları — saf mantık, DOM yok.
//   OG.AMPASITE  — OG panosu / OG kablosunda IEC 60364-5-52 akım tablosu kullanılmış (tablolar 0,6/1 kV kablolar içindir)
//   OG.KABLO     — OGKABLO etüdünde yük akımı IEC 60287 sürekli akım taşıma kapasitesini aşıyor
//   TRAFO.ISIL   — TRAFOYASLANMA etüdünde IEC 60076-7 Tablo 4 sınırı aşılıyor / günlük yaşlanma anma değerinin üstünde
// Paket src/ext/thermeq.js tarafından kaydedilir; testler doğrudan kullanabilir. Belge: docs/features/thermeq.md
import SAMPLES from '../../data/mvcable/ornek-kablolar-kurgusal.json' with { type: 'json' };
import { mvTableGuard, rateCable, t4MethodText, DEFAULT_INSTALL } from '../mvcable/iec60287.js';
import { lineChecks } from '../mvcable/checks.js';
import { simulateCycle } from '../net/txaging.js';
import { t, tOut, N_, numLocale, getOutLang } from '../i18n.js';
import * as i18n from '../i18n.js';

const nf = (v, d = 1, lang) => (v == null || v === '' || !Number.isFinite(+v) ? '?' : (+v).toLocaleString(numLocale(lang), { maximumFractionDigits: d }));
const CLAUSE_LV = t('IEC 60364-5-52 Ek B tabloları (0,6/1 kV); OG kablo: IEC 60287-1-1 / -2-1 ya da IEC 60502-2 / üretici verisi');

/** Devre satırı için OG.AMPASITE denetimi (pano hesabı satırı) */
export function circuitGuard(pn, row) {
  const usesTable = !row?.izManual && row?.IzC != null && !row?.virtual;
  const U = row?.phase === '3F' ? pn?.U : pn?.U1;
  return mvTableGuard({ U: Math.max(+U || 0, +pn?.U || 0), cable: row?.cable, usesTable });
}
/** Pano besleme kablosu için OG.AMPASITE denetimi */
export function feederGuard(pn, res) {
  const fa = res?.feedAmp || {};
  const usesTable = !fa.izManual && fa.IzC != null;
  return mvTableGuard({ U: pn?.U, cable: pn?.feeder?.cable, usesTable });
}

/** Yeni etüdün kurgusal örnek kablosu (src/ext/thermeq.js newStudy) */
export const DEFAULT_SAMPLE = 'ornek-12-20-cu-240';
/** Pencerenin kendi açtığı, kullanıcının hiç dokunmadığı tek örnek etüt mü? Projenin kablosu değildir; eksik yükü bulgu sayılmaz. */
export function untouchedStudy(st, s) {
  if (Object.values(s?.sys || {}).some((v) => v != null && String(v).trim() !== '')) return false;
  const same = (o, d) => Object.keys({ ...o, ...d }).every((k) => JSON.stringify(o?.[k]) === JSON.stringify(d?.[k]));
  const smp = SAMPLES.cables.find((c) => c.id === DEFAULT_SAMPLE);
  if (!smp || st?.studies?.length !== 1 || String(s?.Iload ?? '').trim() !== '' || s.sample !== DEFAULT_SAMPLE || s.name !== tOut('OG kablo {i}', { i: 1 })) return false;
  const { id, name, ...cable } = smp;
  return same(s.cable, cable) && same({ ...DEFAULT_INSTALL, ...(s.inst || {}) }, DEFAULT_INSTALL);
}

/** Etüdün yük akımı ↔ hesaplanan sürekli akım (bulgu, pencere ve rapor ortak). ok: true | false | null (yük yok ya da geçersiz); line: raporun kısa satırı */
export function cableLoad(s, r, T = t) {
  const v1 = s.name || T('OG kablo etüdü'), blank = s.Iload === '' || s.Iload == null, IL = +s.Iload;
  if (blank) return { ok: null, text: T('{v1}: yük akımı girilmedi, akım taşıma kapasitesi kontrol edilemedi', { v1 }) };
  if (!(IL > 0)) return { ok: null, invalid: true, text: T('{v1}: yük akımı geçersiz ({v})', { v1, v: String(s.Iload) }) };
  const n = T === tOut ? (v, d = 0) => nf(v, d, getOutLang()) : (v, d = 0) => nf(v, d), a = { v1, IL: n(IL), I: n(r.I), v2: t4MethodText(r, T) || r.install };
  const ok = !(IL > r.I + 1e-9), line = `${v1}: ${T('yük akımı')} ${a.IL} A ${ok ? '≤' : '>'} ${a.I} A`;
  // yalıtımın sınırından yüksek θmax ile bulunan kapasite "uygun" kanıtı değildir (aşım yine kesindir)
  if (ok && r.thetaMax > r.thetaIns + 1e-9) return { ok: null, invalid: true, line, text: T(N_('{line}; uygunluk kontrol edilemedi: girilen θmax = {a} °C, seçilen yalıtımın {b} °C sınırından yüksek (üretici belgesiyle doğrulayın)'), { line, a: n(r.thetaMax, 2), b: n(r.thetaIns, 2) }) };
  // R20 boşken direnç ρ/S'dir, gerçeğinden küçüktür: bulunan kapasite üst sınırdır
  if (ok && !(+s.cable?.R20 > 0)) return { ok: null, invalid: true, line, text: T(N_('{line}; uygunluk kontrol edilemedi: R20 girilmedi, akım kapasitesi gerçekte daha küçük olur'), { line }) };
  return ok ? { ok, line, text: line } : { ok, line, text: T('{v1}: yük akımı {IL} A > IEC 60287 sürekli akım {I} A ({v2})', a) };
}

const LINE_FIX = { dU: N_('Kesiti büyütün ya da hattı kısaltın'), Ik: N_('Kesiti büyütün ya da koruma süresini kısaltın'), class: N_('Anma gerilimi yüksek kablo seçin') };

/** Hat denetimlerinin bulguları (MESAJLAR ve rapor ortak): uygunsuz ve geçersiz olan ayrı, eksik girdili olanlar (ask) ve girilmemiş yük akımı tek iletide */
export function lineFindings(s, r, ask, T = t) {
  const v1 = s.name || T('OG kablo etüdü'), L = lineChecks(s, r, T), miss = ask ? L.filter((q) => q.ok == null && !q.invalid) : [];
  const out = L.filter((q) => q.ok === false || q.invalid).map((q) => ({ key: q.key, severity: q.ok === false ? 'error' : 'unchecked', message: `${v1}: ${q.text}`, clause: q.clause, fix: q.ok === false ? T(LINE_FIX[q.key]) : null }));
  const load = ask && (s.Iload === '' || s.Iload == null) ? cableLoad(s, r, T).text : '';
  if (miss.length || load) out.push({ key: load ? 'load' : 'line', severity: 'unchecked', message: [load || `${v1}: ${miss.shift().text}`, ...miss.map((q) => q.text)].join('; '), clause: '', fix: T(N_('OGKABLO penceresinde "Şebeke ve hat" alanlarını doldurun')) });
  return out;
}

/** OGKABLO etüt bulguları (proje verisi ext.thermeq). Eksik girdi yalnız rapora eklenmiş, değiştirilmiş etütte bildirilir */
export function cableStudyFindings(st) {
  const out = [];
  for (const s of Array.isArray(st?.studies) ? st.studies : []) {
    if (!s?.cable) continue;
    const v1 = s.name || t('OG kablo etüdü'), id = s.id || s.name, blank = s.Iload === '' || s.Iload == null, ask = st.report && !untouchedStudy(st, s);
    let r;
    try { r = rateCable(s.cable, s.inst || {}); } catch { r = null; }
    if (!r?.ok) { if (blank && ask) out.push({ message: cableLoad(s).text, key: `load|${id}`, severity: 'unchecked' }); else if (!blank) out.push({ message: t('{v1}: hesap yapılamadı — {v2}', { v1, v2: (r?.errors || [t('geçersiz veri')]).join('; ') }), key: `calc|${id}`, severity: 'unchecked' }); continue; }
    const L = blank ? {} : cableLoad(s, r);
    if (L.ok === false || L.invalid) out.push({ message: L.text, key: `I|${id}`, ...(L.invalid ? { severity: 'unchecked' } : {}) });
    for (const q of lineFindings(s, r, ask)) out.push({ ...q, key: `${q.key}|${id}` });
  }
  return out;
}

// Benzetim girdisi çözümleyicisi: arayüz (src/ext/thermeq.js) kaynak trafosu R ve proje tepe yükünü ekler; yoksa kayıtlı girdi
let txResolve = (tx) => tx?.input || {};
export function setTxInputResolver(fn) { const prev = txResolve; txResolve = typeof fn === 'function' ? fn : (tx) => tx?.input || {}; return () => { txResolve = prev; }; }

/** Örnek profille yapılan trafo etüdünün neden yargı vermediği (pencere, rapor, CSV ve kurallar ortak); gerçek profilde null */
export const agingUnknown = (inp, T = t) => (!inp?._sample ? null : inp._scaled ? T(N_('günlük yük profili kurgusal örnektir, tepe yük öteki saatleri göstermez; gerçek saatlik profili girin')) : T(N_('trafonun yükü bilinmiyor (kurgusal örnek profil)')));
/** Sınır denetiminin sonucu: örnek profilde yalnız kullanıcının verdiği tepe yükün K sınırı kesindir. null: kontrol edilemedi ya da sınır yok */
export const agingOk = (c, inp) => (inp?._sample && !(c.key === 'K' && inp._scaled) ? null : c.ok);

/** TRAFOYASLANMA etüt bulguları */
export function agingFindings(st, simulate = simulateCycle) {
  const tx = st?.tx;
  if (!tx?.enabled) return [];
  let r, inp;
  try { r = simulate(inp = txResolve(tx)); } catch { r = null; }
  if (!r?.ok) return [{ message: t('Trafo ısıl yaşlanma etüdü yapılamadı — {v1}', { v1: (r?.errors || [t('geçersiz veri')]).join('; ') }), key: 'calc', severity: 'unchecked' }];
  const out = [], unk = agingUnknown(inp);
  if (unk) out.push({ message: t('Trafo ısıl yaşlanma kontrol edilemedi: {v}', { v: unk }), key: 'load', severity: 'unchecked' });
  for (const c of r.checks) if (agingOk(c, inp) === false) out.push({ message: t('Trafo {label}: {value} > sınır {limit} (IEC 60076-7 Tablo 4)', { label: c.label, value: nf(c.value, c.key === 'K' ? 2 : 1), limit: nf(c.limit, 2) }), key: `lim|${c.key}` });
  if (!unk && r.Vavg > 1 + 1e-9) out.push({ message: t('Trafo günlük ortalama göreli yaşlanma V = {Vavg} > 1 (günde {Lh} h ömür tüketimi)', { Vavg: nf(r.Vavg, 2), Lh: nf(r.Lh, 1) }), key: 'V', severity: 'info' });
  return out;
}

export const PACK = {
  id: 'thermeq', name: t('OG kablo akım taşıma kapasitesi ve trafo ısıl yaşlanma'), version: '1', source: 'thermeq',
  desc: t('OG kablolarda IEC 60364 tablosu kullanımı (OG.AMPASITE), IEC 60287 akım taşıma kapasitesi (OG.KABLO), IEC 60076-7 trafo sıcaklık sınırları ve yaşlanma (TRAFO.ISIL)'),
  rules: [
    {
      code: 'OG.AMPASITE', scope: 'circuit', severity: 'warning', title: t('OG kablosunda IEC 60364 akım tablosu'), clause: CLAUSE_LV,
      fix: t('Iz değerini IEC 60287 hesabıyla (OGKABLO) ya da üretici verisinden elle girin'), fixCmd: 'OGKABLO',
      check: (t) => { const g = circuitGuard(t.pn, t.row); return g ? { message: g.message, data: { reason: g.reason } } : null; },
    },
    {
      // paket içinde kod tekil olmalı: kural kodu ayrı, bulgu kodu yine OG.AMPASITE
      code: 'OG.AMPASITE.BESLEME', scope: 'panel', severity: 'warning', title: t('OG besleme kablosunda IEC 60364 akım tablosu'), clause: CLAUSE_LV,
      fix: t('Besleme kablosu Iz değerini IEC 60287 hesabıyla (OGKABLO) elle girin'), fixCmd: 'OGKABLO',
      check: (t) => { const g = feederGuard(t.pn, t.res); return g ? { code: 'OG.AMPASITE', message: i18n.t('Besleme: {message}', { message: g.message }), key: 'besleme', data: { reason: g.reason } } : null; },
    },
    {
      code: 'OG.KABLO', scope: 'project', severity: 'error', title: t('OG kablo: akım taşıma, gerilim düşümü, kısa devre ve gerilim sınıfı'), clause: 'IEC 60287-1-1 §1.4',
      fix: t('Kesiti büyütün, dizilişi / derinliği / dolgu malzemesini değiştirin ya da ekran bağlantısını tek noktadan / çapraz bağlı yapın'), fixCmd: 'OGKABLO',
      check: (t, ctx) => cableStudyFindings(ctx?.project?.ext?.thermeq),
    },
    {
      code: 'TRAFO.ISIL', scope: 'project', severity: 'warning', title: t('Trafo sıcak nokta / üst yağ sınırı ya da yaşlanma'), clause: t('IEC 60076-7 Tablo 4, §6'),
      fix: t('Tepe yükü azaltın, soğutmayı iyileştirin (ONAF) ya da daha büyük trafo seçin'), fixCmd: 'TRAFOYASLANMA',
      check: (t, ctx) => agingFindings(ctx?.project?.ext?.thermeq),
    },
  ],
};
