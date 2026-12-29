// Ağ harmonik çalışması (HARMONIKAG) için rapor bölümü, CSV ve frekans taraması grafiği — saf mantık, DOM yok.
// Kullanan: src/ext/harmflow.js · Belge: docs/features/harmflow.md
import { inkOn } from '../chartink.js';
import { LAWS, SKIN, TRIPLEN, HF_REFS } from './harmflow.js';
import { FILTER_TYPES } from './filters.js';
import { limitsCitation } from './harmlimits.js';
import { t, tOut, numLocale, getOutLang, decimalSep } from '../i18n.js';
import { csvRow } from '../csvout.js';
import { toOut, pctOut } from '../i18nout.js';

export const fmt = (v, d = 2) => (v === Infinity ? '∞' : v == null || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: 0, maximumFractionDigits: d }));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const r2 = (v) => Math.round(v * 100) / 100;

/** Bara IEEE 519 yargısı: gerilim sınırı aşıldı → false, hepsi denetlendi ve sağlandı → true, eksik veri ya da sınır → null */
export const busOk = (b) => (b.okThd === false || b.badV.length ? false : b.missing?.length || !b.lim ? null : true);
/** Emisyon satırı yargısı: gerilim ve akım birlikte; biri denetlenemezse null */
export const emisOk = (r) => (r.okV === false || r.okI === false ? false : r.okV == null || r.okI == null ? null : true);
const okText = (v) => (v === false ? tOut('AŞIM') : v ? tOut('uygun') : tOut('kontrol edilemedi'));

/** Kabuller (rapor ve arayüz) */
export const HF_ASSUMPTIONS = [
  t('Dengeli tek faz eşdeğeri: 1F yükler üç faza eşit dağıtılmış kabul edilir (I1 = |S|/(√3·Un)); 1F devre dalında gerçek faz akımı 3·Ieş, nötr akımı faz akımına eşit alınır.'),
  t('Doğrusal olmayan yükler ideal akım kaynağıdır (spektrum gerilim bozulmasından bağımsız); yük spektrumları üretici / ölçüm verisi olmalıdır — ideal 6/12 darbeli spektrum teoridir.'),
  t('Kaynak ve trafo empedansları yük akışıyla aynıdır (c = 1, K düzeltmesiz); harmonikte X·h, R sabit (seçenekle √h). Evirici kaynaklar açık devre kabul edilir.'),
  t('3\'ün katı harmoniklerde (seçenek) sıfır bileşen yolu: kablo Zf + 3·Zn, Dyn trafo yalnız ZT; üçgen bağlı kondansatör / filtre bu mertebelerde yol vermez. Şebeke bağlantısında Z0 bilinmediğinden Z1 kullanılır.'),
  t('Karşılıklı endüktans, kablo kapasitansı, yakınlık etkisi ve trafo mıknatıslanma doymaları ihmal edilir. Tüm dallar kararlı durumdadır.'),
  t('IEEE 519 sınırları PCC\'de istatistiksel ölçüm için tanımlıdır; bu çalışma tasarım tahminidir. IL girilmezse yük akışı kaynak akımı (eşzamanlılık katsayılı), o da yoksa bağlı yük temel akımı alınır; IL yük akışından geliyorsa TDD ve % IL için PCC harmonik akımları kd = min(1, IL / I1bağlı) ile aynı yükleme temeline indirgenir.'),
  t('Planlama seviyeleri ve emisyon tahsisi gösterge değerlerle yapılır; şebeke işletmecisinin verdiği değerler ve lisanslı standart metni esastır.'),
];

// ---------------------------------------------------------------- CSV
/** Çalışma sonucu CSV (; ayırıcı, ondalık virgül) */
export function harmflowCsv(S) {
  const n = (v, d = 4) => (v == null || v === '' || !Number.isFinite(+v) ? '' : (+v).toFixed(d).replace('.', decimalSep(getOutLang())));
  const L = [];
  L.push(csvRow(tOut('Bölüm;Kimlik;Ad;Un V;THDv %;En büyük Vh h;En büyük Vh %;IEEE THD sınırı %;Durum;Planlama').split(';')));
  for (const b of S.buses) L.push(csvRow([tOut('Bara'), b.id, b.name, n(b.Un, 0), n(b.THDv), b.worst?.h ?? '', n(b.worst?.pct), n(b.lim?.thd, 1), okText(busOk(b)), b.planned ? okText(b.okPlan) : '—']));
  L.push('');
  L.push(csvRow(tOut('Bölüm;Kimlik;Ad;I1 A;Ih,rms A;Irms A;THDi %;K;IN A').split(';')));
  for (const b of S.branches) L.push(csvRow([tOut('Dal'), b.id, b.name, n(b.I1, 3), n(b.Ihrms, 3), n(b.Irms, 3), n(b.THDi, 3), n(b.K, 3), n(b.IN, 3)]));
  L.push('');
  L.push(csvRow(['h', ...S.buses.map((b) => `${b.name} Vh %`), ...S.branches.map((b) => `${b.name} Ih A`)]));
  for (const h of S.orders) L.push(csvRow([h, ...S.buses.map((b) => n(b.pct[h])), ...S.branches.map((b) => n(b.Ih[h], 4))]));
  return L.join('\r\n');
}

// ---------------------------------------------------------------- frekans taraması grafiği
const THEME = {
  dark: { text: '#e6e9ef', muted: '#8b94a5', grid: '#2e3542', crit: '#eb6263', bg: 'none', series: ['#338ced', '#e8a33d', '#3fb68b', '#b07ce8', '#e0679e'] },
  light: { text: '#191919', muted: '#666666', grid: '#d9d9d9', crit: '#ec4647', bg: '#ffffff', series: ['#257de0', '#c98a00', '#1f9d6f', '#8a55cc', '#c2457c'] },
};
/** |Zkk(h)| eğrileri (log ölçek), paralel rezonans işaretleri ve akım bulunan harmonik çizgileri — SVG metni */
export function scanSvg(scan, { theme = 'dark', width = 640, height = 260, orders = [] } = {}) {
  const T = THEME[theme] || THEME.dark;
  const m = { l: 54, r: 12, t: 30, b: 34 };
  const W = width - m.l - m.r, Hh = height - m.t - m.b;
  const hs = scan?.h || [];
  const ser = (scan?.series || []).slice(0, 5);
  let lo = Infinity, hi = 0;
  for (const s of ser) for (const z of s.Z) if (z > 0 && Number.isFinite(z)) { lo = Math.min(lo, z); hi = Math.max(hi, z); }
  const o = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${esc(tOut('Frekans taraması'))}" font-family="Segoe UI, system-ui, sans-serif">`];
  if (T.bg !== 'none') o.push(`<rect width="${width}" height="${height}" fill="${T.bg}"/>`);
  o.push(`<text x="${m.l}" y="16" font-size="12" font-weight="600" fill="${T.text}">${esc(tOut('Sürüş noktası empedansı |Zkk(h)| [Ω] — logaritmik ölçek'))}</text>`);
  if (!hs.length || !(hi > 0)) { o.push(`<text x="${r2(m.l + W / 2)}" y="${r2(m.t + Hh / 2)}" font-size="12" text-anchor="middle" fill="${T.muted}">${esc(tOut('Tarama sonucu yok'))}</text></svg>`); return o.join(''); }
  const L0 = Math.floor(Math.log10(lo)), L1 = Math.max(L0 + 1, Math.ceil(Math.log10(hi)));
  const h0 = hs[0], h1 = hs[hs.length - 1];
  const X = (h) => m.l + ((h - h0) / (h1 - h0 || 1)) * W;
  const Y = (z) => m.t + Hh - ((Math.log10(Math.max(z, 10 ** L0)) - L0) / (L1 - L0)) * Hh;
  for (let e = L0; e <= L1; e++) {
    const y = r2(Y(10 ** e));
    o.push(`<line x1="${m.l}" x2="${m.l + W}" y1="${y}" y2="${y}" stroke="${T.grid}" stroke-width="1"/>`);
    o.push(`<text x="${m.l - 5}" y="${r2(y + 3.5)}" font-size="10" text-anchor="end" fill="${T.muted}">${fmt(10 ** e, Math.max(0, -e))}</text>`);
  }
  for (const h of orders) {
    if (h < h0 || h > h1) continue;
    const x = r2(X(h));
    o.push(`<line x1="${x}" x2="${x}" y1="${m.t}" y2="${m.t + Hh}" stroke="${T.grid}" stroke-width="1" stroke-dasharray="2 3"><title>${esc(tOut('h = {h}: akım bulunan harmonik', { h }))}</title></line>`);
  }
  const step = Math.max(1, Math.ceil((h1 - h0) / 10));
  for (let h = Math.ceil(h0); h <= h1; h += step) o.push(`<text x="${r2(X(h))}" y="${r2(m.t + Hh + 13)}" font-size="9.5" text-anchor="middle" fill="${T.muted}">${h}</text>`);
  o.push(`<text x="${r2(m.l + W / 2)}" y="${height - 4}" font-size="10" text-anchor="middle" fill="${T.muted}">${esc(tOut('harmonik mertebesi h (f = h·{f} Hz)', { f: fmt(scan.f1 || 50, 0) }))}</text>`);
  ser.forEach((s, k) => {
    let d = '', pen = false;
    s.Z.forEach((z, i) => { if (z == null || !Number.isFinite(z)) { pen = false; return; } d += `${pen ? 'L' : 'M'}${r2(X(hs[i]))},${r2(Y(z))}`; pen = true; });
    const c = T.series[k % T.series.length];
    o.push(`<path d="${d}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"><title>${esc(s.name)}</title></path>`);
    o.push(`<text x="${r2(m.l + 6 + k * 120)}" y="${m.t + 11}" font-size="10" fill="${inkOn(c, T.bg === 'none' ? '#1b1f26' : T.bg)}">■ ${esc(s.name.slice(0, 18))}</text>`);
  });
  for (const r of scan.resonances || []) {
    if (r.type !== 'parallel' || !ser.some((s) => s.id === r.node)) continue;
    o.push(`<circle cx="${r2(X(r.h))}" cy="${r2(Y(r.Z))}" r="4" fill="${T.crit}"><title>${esc(tOut('{name}: paralel rezonans h ≈ {h} ({f} Hz), |Z| ≈ {Z} Ω', { name: r.name, h: fmt(r.h, 2), f: fmt(r.f, 0), Z: fmt(r.Z, 4) }))}</title></circle>`);
  }
  o.push('</svg>');
  return o.join('');
}

// ---------------------------------------------------------------- rapor (PdfDoc)
/** Elektrik hesap raporu bölümü — test edilebilir (D: PdfDoc ya da vekili) */
export function harmflowReport(D, S, { top = 30 } = {}) {
  const st = S.settings;
  D.heading(tOut('Ağ çapında harmonik yük akışı (HARMONIKAG)'), 2);
  D.kv([
    [tOut('İşletme modu'), S.mode?.name || 'normal'],
    [tOut('Yöntem'), `${HF_REFS.method}; h = ${S.orders.length ? `${S.orders[0]}…${S.orders[S.orders.length - 1]} ${tOut('({n} mertebe)', { n: S.orders.length })}` : '—'}`],
    [tOut('Toplama'), toOut(LAWS[st.law])],
    [tOut('Kablo R(h)'), toOut(SKIN[st.skin])],
    [tOut('3\'ün katı harmonikler'), toOut(TRIPLEN[st.triplen])],
    [tOut('Sınır profilleri'), `${limitsCitation(S.profiles?.ieee)}; ${limitsCitation(S.profiles?.iec)}`],
  ], 8.5, 40);
  if (S.buses.length) {
    D.table([{ t: tOut('Bara'), w: 30 }, { t: 'Un V', w: 11, align: 'right' }, { t: 'THDv %', w: 12, align: 'right' }, { t: tOut('Sınır %'), w: 11, align: 'right' }, { t: tOut('En büyük Vh'), w: 18, align: 'right' }, { t: tOut('Durum'), w: 18 }, { t: tOut('Planlama'), w: 18 }],
      S.buses.map((b) => [b.name, fmt(b.Un, 0), fmt(b.THDv, 2), fmt(b.lim?.thd, 1), b.worst ? `h${b.worst.h}: ${pctOut(fmt(b.worst.pct, 2))}` : '—', okText(busOk(b)), b.planned ? okText(b.okPlan) : '—']), { pt: 7.5 });
  }
  const br = [...S.branches].filter((b) => b.THDi != null).sort((a, b) => (b.Ihrms || 0) - (a.Ihrms || 0)).slice(0, top);
  if (br.length) {
    D.para(tOut('Harmonik akımı en büyük {length} dal (THDi, K-faktörü, nötr akımı):', { length: br.length }), 8.5);
    D.table([{ t: tOut('Dal'), w: 34 }, { t: 'I1 A', w: 11, align: 'right' }, { t: 'Irms A', w: 11, align: 'right' }, { t: 'THDi %', w: 11, align: 'right' }, { t: 'K', w: 9, align: 'right' }, { t: 'IN A', w: 11, align: 'right' }],
      br.map((b) => [b.name, fmt(b.I1, 1), fmt(b.Irms, 1), fmt(b.THDi, 1), fmt(b.K, 2), fmt(b.IN, 1)]), { pt: 7.2 });
  }
  const p = S.pcc;
  if (p) {
    D.kv([
      ['PCC', `${p.name} — Un ${fmt(p.Un, 0)} V, Sk ≈ ${fmt(p.Sk, 2)} MVA, Isc ≈ ${fmt(p.Isc, 0)} A${p.ground ? ` — ${tOut('kaynak verisi yok')}` : ''}`],
      ['IL', `${fmt(p.IL, 1)} A (${p.ILsrc === 'user' ? tOut('kullanıcı') : p.ILsrc === 'lf' ? tOut('yük akışı kaynak akımı') : tOut('bağlı yük temel akımı')})${p.kd != null && p.kd < 1 ? tOut('; harmonik akımları eşzamanlılıkla ×{kd} ölçeklendi', { kd: fmt(p.kd, 3) }) : ''}; Isc/IL = ${fmt(p.ratio, 0)}${p.cls ? ` (${p.cls.label})` : ''}`],
      ['TDD', p.TDD == null ? (p.rows.length ? tOut('kontrol edilemedi') : '—') : `${pctOut(fmt(p.TDD, 2))}${p.cls ? tOut(' (sınır %{tdd}) — {v1}', { tdd: fmt(p.cls.tdd, 1), v1: okText(p.tddOk) }) : p.rows.length ? ` — ${tOut('kontrol edilemedi')}` : ''}`],
      [tOut('Bireysel akım aşımı'), p.badI.length ? p.badI.join(', ') : p.missing?.length || p.rows.some((r) => r.ok == null) ? tOut('kontrol edilemedi') : tOut('yok')],
    ], 8.5, 40);
  }
  if (S.caps.length) {
    D.table([{ t: tOut('Kondansatör / filtre'), w: 34 }, { t: tOut('Tür'), w: 16 }, { t: 'Qeff / Qc / Qr kvar', w: 22, align: 'right' }, { t: 'Ur V', w: 9, align: 'right' }, { t: tOut('Vrms/Vtepe/Irms/kvar %'), w: 26, align: 'right' }],
      S.caps.map((c) => [c.name, toOut(FILTER_TYPES[c.F.type]), `${fmt(c.F.Qeff, 1)} / ${fmt(c.F.Qc, 1)} / ${fmt(c.F.Qr, 1)}`, fmt(c.F.Ur, 0), ['Vrms', 'Vpeak', 'Irms', 'Q'].map((k) => fmt(c.duty.pct[k], 0)).join(' / ') + (c.duty.ok ? '' : c.duty.ok === false ? tOut(' AŞIM') : ` (${tOut('kontrol edilemedi')})`)]), { pt: 7.2 });
  }
  for (const r of (S.risks || []).filter((x) => x.near.length)) D.para(tOut('Rezonans: {name} h ≈ {h} ({f} Hz) — {near}. harmoniğe yakın.', { name: r.name, h: fmt(r.h, 2), f: fmt(r.f, 0), near: r.near.join(', ') }), 8);
  const e = S.emission;
  if (e?.lv) D.para(tOut('Emisyon tahsisi yapılmadı: {v1}.', { v1: e.errors[0] }), 8);
  else if (e) {
    D.para(tOut('Emisyon tahsisi (IEC TR 61000-3-6 aşama 2, {level}{v1}, Si/St = {ratio}):', { level: e.level, v1: e.usLevel ? tOut(' / üst {usLevel}', { usLevel: e.usLevel }) : '', ratio: fmt(e.ratio, 4) }), 8.5);
    D.table([{ t: 'h', w: 8, align: 'right' }, { t: 'α', w: 8, align: 'right' }, { t: 'L %', w: 10, align: 'right' }, { t: 'G_h %', w: 11, align: 'right' }, { t: 'E_U %', w: 11, align: 'right' }, { t: 'Vh %', w: 11, align: 'right' }, { t: 'E_I A', w: 12, align: 'right' }, { t: 'Ih A', w: 12, align: 'right' }, { t: tOut('Durum'), w: 13 }],
      e.rows.map((r) => [r.h, fmt(r.alpha, 1), fmt(r.L, 2), fmt(r.G, 3), fmt(r.EU, 3), fmt(r.V, 3), fmt(r.EI, 2), fmt(r.I, 2), okText(emisOk(r))]), { pt: 7.2 });
  }
  for (const i of S.issues.filter((x) => x.severity !== 'info')) D.para(`${i.severity === 'error' ? tOut('Hata') : i.severity === 'unchecked' ? tOut('Kontrol edilemedi') : tOut('Uyarı')}: ${toOut(i.text)}`, 7.8);
  D.para(tOut('Kabuller: {list}', { list: HF_ASSUMPTIONS.join(' ') }), 7.2, { color: '0.3 0.3 0.35' });
  D.para(tOut('Kaynaklar: {list}.', { list: Object.values(HF_REFS).join('; ') }), 7.2, { color: '0.3 0.3 0.35', gap: 0.4 });
}

