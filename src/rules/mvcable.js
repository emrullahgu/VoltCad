// Kural paketi "thermeq": OG kablo ampasitesi (IEC 60287) ve trafo ısıl yaşlanması (IEC 60076-7) bulguları — saf mantık, DOM yok.
//   OG.AMPASITE  — OG panosu / OG kablosunda IEC 60364-5-52 akım tablosu kullanılmış (tablolar 0,6/1 kV kablolar içindir)
//   OG.KABLO     — OGKABLO etüdünde yük akımı IEC 60287 sürekli akım taşıma kapasitesini aşıyor
//   TRAFO.ISIL   — TRAFOYASLANMA etüdünde IEC 60076-7 Tablo 4 sınırı aşılıyor / günlük yaşlanma anma değerinin üstünde
// Paket src/ext/thermeq.js tarafından kaydedilir; testler doğrudan kullanabilir. Belge: docs/features/thermeq.md
import { mvTableGuard, rateCable } from '../mvcable/iec60287.js';
import { simulateCycle } from '../net/txaging.js';

const nf = (v, d = 1) => (v == null || !Number.isFinite(+v) ? '?' : (+v).toLocaleString('tr-TR', { maximumFractionDigits: d }));
const CLAUSE_LV = 'IEC 60364-5-52 Ek B tabloları (0,6/1 kV); OG kablo: IEC 60287-1-1 / -2-1 ya da IEC 60502-2 / üretici verisi';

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

/** OGKABLO etüt bulguları (proje verisi ext.thermeq) */
export function cableStudyFindings(st) {
  const out = [];
  for (const s of Array.isArray(st?.studies) ? st.studies : []) {
    const IL = +s?.Iload;
    if (!(IL > 0) || !s.cable) continue;
    let r;
    try { r = rateCable(s.cable, s.inst || {}); } catch { r = null; }
    if (!r?.ok) { out.push({ message: `${s.name || 'OG kablo etüdü'}: hesap yapılamadı — ${(r?.errors || ['geçersiz veri']).join('; ')}`, key: `calc|${s.id || s.name}`, severity: 'unchecked' }); continue; }
    if (IL > r.I + 1e-9) out.push({ message: `${s.name || 'OG kablo etüdü'}: yük akımı ${nf(IL, 0)} A > IEC 60287 sürekli akım ${nf(r.I, 0)} A (${r.T4method || r.install})`, key: `I|${s.id || s.name}` });
  }
  return out;
}

// Benzetim girdisi çözümleyicisi: arayüz (src/ext/thermeq.js) kaynak trafosu R ve proje tepe yükünü ekler; yoksa kayıtlı girdi
let txResolve = (tx) => tx?.input || {};
export function setTxInputResolver(fn) { const prev = txResolve; txResolve = typeof fn === 'function' ? fn : (tx) => tx?.input || {}; return () => { txResolve = prev; }; }

/** TRAFOYASLANMA etüt bulguları */
export function agingFindings(st, simulate = simulateCycle) {
  const tx = st?.tx;
  if (!tx?.enabled) return [];
  let r;
  try { r = simulate(txResolve(tx)); } catch { r = null; }
  if (!r?.ok) return [{ message: `Trafo ısıl yaşlanma etüdü yapılamadı — ${(r?.errors || ['geçersiz veri']).join('; ')}`, key: 'calc', severity: 'unchecked' }];
  const out = [];
  for (const c of r.checks) if (c.ok === false) out.push({ message: `Trafo ${c.label}: ${nf(c.value, c.key === 'K' ? 2 : 1)} > sınır ${nf(c.limit, 2)} (IEC 60076-7 Tablo 4)`, key: `lim|${c.key}` });
  if (r.Vavg > 1 + 1e-9) out.push({ message: `Trafo günlük ortalama göreli yaşlanma V = ${nf(r.Vavg, 2)} > 1 (günde ${nf(r.Lh, 1)} h ömür tüketimi)`, key: 'V', severity: 'info' });
  return out;
}

export const PACK = {
  id: 'thermeq', name: 'OG kablo ampasitesi ve trafo ısıl yaşlanma', version: '1', source: 'thermeq',
  desc: 'OG kablolarda IEC 60364 tablosu kullanımı (OG.AMPASITE), IEC 60287 akım taşıma kapasitesi (OG.KABLO), IEC 60076-7 trafo sıcaklık sınırları ve yaşlanma (TRAFO.ISIL)',
  rules: [
    {
      code: 'OG.AMPASITE', scope: 'circuit', severity: 'warning', title: 'OG kablosunda IEC 60364 akım tablosu', clause: CLAUSE_LV,
      fix: 'Iz değerini IEC 60287 hesabıyla (OGKABLO) ya da üretici verisinden elle girin', fixCmd: 'OGKABLO',
      check: (t) => { const g = circuitGuard(t.pn, t.row); return g ? { message: g.message, data: { reason: g.reason } } : null; },
    },
    {
      // paket içinde kod tekil olmalı: kural kodu ayrı, bulgu kodu yine OG.AMPASITE
      code: 'OG.AMPASITE.BESLEME', scope: 'panel', severity: 'warning', title: 'OG besleme kablosunda IEC 60364 akım tablosu', clause: CLAUSE_LV,
      fix: 'Besleme kablosu Iz değerini IEC 60287 hesabıyla (OGKABLO) elle girin', fixCmd: 'OGKABLO',
      check: (t) => { const g = feederGuard(t.pn, t.res); return g ? { code: 'OG.AMPASITE', message: `Besleme: ${g.message}`, key: 'besleme', data: { reason: g.reason } } : null; },
    },
    {
      code: 'OG.KABLO', scope: 'project', severity: 'error', title: 'OG kablo yük akımı IEC 60287 kapasitesini aşıyor', clause: 'IEC 60287-1-1 §1.4',
      fix: 'Kesiti büyütün, dizilişi / derinliği / dolgu malzemesini değiştirin ya da ekran bağlantısını tek noktadan / çapraz bağlı yapın', fixCmd: 'OGKABLO',
      check: (t, ctx) => cableStudyFindings(ctx?.project?.ext?.thermeq),
    },
    {
      code: 'TRAFO.ISIL', scope: 'project', severity: 'warning', title: 'Trafo sıcak nokta / üst yağ sınırı ya da yaşlanma', clause: 'IEC 60076-7 Tablo 4, §6',
      fix: 'Tepe yükü azaltın, soğutmayı iyileştirin (ONAF) ya da daha büyük trafo seçin', fixCmd: 'TRAFOYASLANMA',
      check: (t, ctx) => agingFindings(ctx?.project?.ext?.thermeq),
    },
  ],
};
