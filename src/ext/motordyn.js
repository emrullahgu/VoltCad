// Dinamik motor kalkışı (DINAMIKKALKIS) ve flicker (FLICKER) arayüzü: sağ panelde iki sekme, CSV, elektrik raporu bölümü, kural
// paketi, sağlayıcı, LISP. Saf mantık: src/net/motordyn.js, src/net/flicker.js (statik kalkış: src/net/motorstart.js) ·
// Belge: docs/features/motordyn.md
//   DINAMIKKALKIS, DİNAMİKKALKIŞ, DINAMIKKALKIŞ, MOTORHIZLANMA, MOTORDYN     "Dinamik kalkış" sekmesini açar ve hesaplar
//   DINAMIKKALKISCSV, DİNAMİKKALKIŞCSV, MOTORDYNCSV                          sonucu (özet + zaman serisi) CSV olarak dışa aktarır
//   FLICKER, FLIKER, KIRPISMA, KIRPIŞMA                                      "Flicker" sekmesini açar ve hesaplar
//   FLICKERCSV, KIRPISMACSV                                                  flicker sonucunu CSV olarak dışa aktarır
// Kalıcılık: proje eklenti verisi project.ext.motordyn (benzetim ayarları, motor başına atalet / yük momenti / eğri / devre) ve
// project.ext.flicker (Tp, α, sınırlar, ODN/PCC barası, el ile girilen dalgalı yükler, IEC TR 61000-3-7 payı) → .vcad "panels"
// ve tarayıcı proje kaydı. Çizim nesnesi üretmez; DXF'e yazılmaz.
import {
  registerCommand, registerAction, registerMenuItem, registerTab, registerReportSection, registerLispInstaller, registerExportItem,
  registerCommitHook, registerMotorDynProvider, extData, getHost, registerDocState,
} from '../ext-api.js';
import { registerPack, getPack } from '../rules.js';
import { R as RULES_STATE, runCheck as runRuleCheck } from './rules.js';
import { modesOf } from '../net/opmodes.js';
import {
  runDynamicStart, normalizeMdSettings, motorDynCsv, decimate, MD_DEFAULTS, MD_RULES, MD_STATUS, mdResultOut, endPct, endPctRange, LOAD_TYPES, MOTOR_MODELS, motorModelName, REFS as MD_REFS,
} from '../net/motordyn.js';
import { runFlicker, normalizeFlkSettings, flickerCsv, dParams, FLK_LIMITS, FLK_RULES, ALPHAS, REFS as FLK_REFS } from '../net/flicker.js';
import { computeLoadFlow, lfRead, cableLookup } from './loadflow.js';
import { msRead } from './motorstart.js';
import { t, tOut, N_, numLocale, getOutLang, tcOut, numIn } from '../i18n.js';
import { ayarYaz } from '../karar.js';
import { toOut, pctOut } from '../i18nout.js';
import { releaseOnLoad, staleMark } from '../ui/studytab.js';
import { sectionErrors, sectionFailed, sectionVerdict } from '../rules/calcfind.js';

const KEY = 'motordyn', FKEY = 'flicker';
let fbD = null, fbF = null;
let panelD = null, panelF = null;
let viewKey = null;

/** Salt okunur ayarlar (proje eklenti verisini OLUŞTURMAZ) */
export function mdRead() {
  const P = getHost()?.project?.();
  if (!P) return (fbD ||= normalizeMdSettings({}));
  return normalizeMdSettings(P.ext?.[KEY] || {});
}
export function flkRead() {
  const P = getHost()?.project?.();
  if (!P) return (fbF ||= normalizeFlkSettings({}));
  return normalizeFlkSettings(P.ext?.[FKEY] || {});
}
const stateOf = (key, norm, fb) => {
  const P = getHost()?.project?.();
  if (!P) return fb();
  const raw = extData(key, { report: false }); // yeni çalışma: pencereyi açmak rapora bölüm eklemez, kutuyu kullanıcı işaretler
  const n = norm(raw);
  for (const k of Object.keys(raw)) delete raw[k];
  Object.assign(raw, n);
  return raw;
};
/** Proje kapsamlı ayarlar (yerinde saklanan normalize nesne) — yalnız kullanıcı sekmeyi açınca oluşturulur */
export const mdState = () => stateOf(KEY, normalizeMdSettings, () => (fbD ||= normalizeMdSettings({})));
export const flkState = () => stateOf(FKEY, normalizeFlkSettings, () => (fbF ||= normalizeFlkSettings({})));
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };

// ---------------- hesap (önbellekli) ----------------
let memo = { lf: null, key: null, val: null };
registerDocState({ key: 'motordynMemo', restore: () => { memo = { lf: null, key: null, val: null }; } }); // Ü5.9: önbellek başka çizimin sonucunu vermesin
/**
 * Geçerli proje için dinamik kalkış etüdü.
 * @param {{list?, source?, settings?, mode?, keys?}} ctx
 * @returns {{D, M, L}|null}
 */
export function computeMotorDyn(ctx = {}) {
  const st = normalizeMdSettings(ctx.settings ? { ...mdRead(), ...ctx.settings } : mdRead());
  const ms = msRead();
  const mode = ctx.mode ?? st.mode ?? ms.mode ?? undefined;
  const lf = computeLoadFlow({ list: ctx.list, source: ctx.source, mode: mode ?? undefined });
  if (!lf?.M) return null;
  let key = null;
  try { key = JSON.stringify([st, ms, mode ?? null, ctx.keys ?? null]); } catch { key = null; }
  if (key && memo.lf === lf && memo.key === key && memo.val) return memo.val;
  const D = runDynamicStart({ M: lf.M, mode: lf.L?.mode, lfSettings: lf.L?.settings || {}, msSettings: ms, settings: st, lookup: cableLookup, panelRes: lf.res, keys: ctx.keys ?? null });
  const val = { D, M: lf.M, L: lf.L };
  if (key) memo = { lf, key, val };
  return val;
}
const clearMemo = () => { memo = { lf: null, key: null, val: null }; };
registerCommitHook(clearMemo);
releaseOnLoad({ key: KEY, panel: () => panelD, clear: clearMemo, render: (el) => renderDyn(el) });
releaseOnLoad({ key: FKEY, panel: () => panelF, clear: clearMemo, render: (el) => renderFlicker(el) });
const watchD = staleMark(() => [lfRead(), msRead(), mdRead()]), watchF = staleMark(() => [lfRead(), msRead(), mdRead(), flkRead()]);

/** Dinamik sonuçtan ODN (PCC) barası: ayar ya da en büyük Sk'lı bara (kaynağa en yakın) */
export function pccOf(r, pcc = null) {
  if (!r?.buses?.length) return null;
  if (pcc) { const b = r.buses.find((x) => x.id === pcc); if (b) return b; }
  return r.buses.reduce((w, b) => ((b.Sk ?? -1) > (w.Sk ?? -1) ? b : w), r.buses[0]);
}
/** Flicker satırları: dinamik kalkış sonuçları (ODN barasında d parametreleri) + el ile girilen kaynaklar */
export function flickerRows(D, fst, mst = mdRead()) {
  const rows = [];
  if (D && fst.useDyn) for (const r of D.results) {
    if (!r.sim?.solves?.length) continue;
    const b = pccOf(r, fst.pcc);
    if (!b || b.pre == null) continue;
    const dp = dParams({ t: b.t, U: b.U }, { Uref: b.pre });
    if (dp.dmax == null) continue;
    const dyn = mst.motors[r.key] || {};
    // tamamlanmayan kalkışta (zaman aşımı, durma) son örnek kalıcı gerilim değildir: dc bilinmez, d ve Tmax yalnız alt sınırdır (aşım kesin, "uygun" değil)
    if (!r.sim.ok) { dp.dc = null; if (!(dp.tmax > (fst.limits?.tmax ?? FLK_LIMITS.tmax))) dp.tmax = null; }
    rows.push({ name: t('{name} (kalkış)', { name: r.name }), outName: tOut('{name} (kalkış)', { name: r.name }), key: r.key, ids: [r.id], origin: `DINAMIKKALKIS @ ${b.name}`, bus: b.id, missing: [...new Set([...(b.missing || []), ...(r.missing || []), ...(r.sim.ok ? [] : [t('{name}: kalkış tamamlanmadı', { name: r.name })])])], d: dp.dmax, dc: dp.dc, tmax: dp.tmax, F: dyn.F ?? fst.F, perHour: dyn.perHour ?? r.perHour ?? fst.perHour });
  }
  fst.sources.forEach((s, i) => rows.push({ ...s, key: `el${i}`, origin: t('el ile'), outOrigin: tOut('el ile') }));
  return rows;
}
/** Dinamik kalkışı hesaplanamadığı için flicker satırı olmayan motorlar (sonuç "uygun" sayılamaz) */
export function flickerGaps(D, fst, rows) {
  if (!D || !fst.useDyn) return [];
  const have = new Set(rows.map((x) => x.key));
  return D.results.filter((r) => !have.has(r.key)).map((r) => r.name);
}
const flickerOf = (D, fst, extra = []) => { const rows = flickerRows(D, fst); return runFlicker({ rows, settings: fst, missing: [...extra, ...flickerGaps(D, fst, rows)] }); };
/** Flicker etüdü (dinamik kalkış sonuçları dahil) */
export function computeFlicker(ctx = {}) {
  const fst = normalizeFlkSettings(ctx.settings ? { ...flkRead(), ...ctx.settings } : flkRead());
  let D = null, dynError = null;
  if (fst.useDyn) { try { D = computeMotorDyn({ list: ctx.list, source: ctx.source })?.D || null; } catch (err) { dynError = err; console.warn('Flicker: dinamik kalkış', err); } }
  const F = flickerOf(D, fst, dynError ? [t('dinamik motor kalkışı')] : []);
  return { F, D, dynError }; // dynError: motor satırları eksik (rapor sonuca yazar)
}

// ---------------- kayıtlar ----------------
registerCommand(['DINAMIKKALKIS', 'DİNAMİKKALKIŞ', 'DINAMIKKALKIŞ', 'DİNAMİKKALKIS', 'MOTORHIZLANMA', 'MOTORDYN'], 'motordyn');
registerCommand(['DINAMIKKALKISCSV', 'DİNAMİKKALKIŞCSV', 'MOTORDYNCSV'], 'motordyncsv');
registerCommand(['FLICKER', 'FLIKER', 'KIRPISMA', 'KIRPIŞMA'], 'flicker');
registerCommand(['FLICKERCSV', 'KIRPISMACSV', 'KIRPIŞMACSV'], 'flickercsv');
registerAction('motordyn', () => { mdState(); showTab(KEY, panelD, renderDyn); });
registerAction('motordyncsv', () => { exportDynCsv().catch((err) => getHost()?.toast?.(t('Dinamik kalkış CSV: {message}', { message: err.message }), true)); });
registerAction('flicker', () => { flkState(); showTab(FKEY, panelF, renderFlicker); });
registerAction('flickercsv', () => { exportFlickerCsv().catch((err) => getHost()?.toast?.(`Flicker CSV: ${err.message}`, true)); });
registerMenuItem({ label: t('Dinamik motor kalkışı (hızlanma, zaman serisi) — DINAMIKKALKIS'), kbd: 'DINAMIKKALKIS', run: () => getHost().editor.run('motordyn') });
registerMenuItem({ label: t('Gerilim dalgalanması / flicker (Pst, Plt) — FLICKER'), kbd: 'FLICKER', run: () => getHost().editor.run('flicker') });
registerExportItem({ label: t('Dinamik motor kalkışı (CSV)…'), kbd: 'DINAMIKKALKISCSV', run: () => getHost().editor.run('motordyncsv') });
registerExportItem({ label: t('Flicker sonuçları (CSV)…'), kbd: 'FLICKERCSV', run: () => getHost().editor.run('flickercsv') });
registerTab({ key: KEY, label: t('Dinamik kalkış'), render: (el) => { panelD = el; try { renderDyn(el); } catch (err) { console.warn('Dinamik kalkış sekmesi', err); } } });
registerTab({ key: FKEY, label: 'Flicker', render: (el) => { panelF = el; try { renderFlicker(el); } catch (err) { console.warn('Flicker sekmesi', err); } } });
registerMotorDynProvider((opts = {}) => {
  if (!getHost()?.project?.()) return null;
  const D = computeMotorDyn({ keys: opts.keys, mode: opts.mode, settings: opts.settings })?.D || null;
  const fst = flkRead();
  return { dyn: D, flicker: flickerOf(D, fst) };
});
// LISP: (vc:motordyn-time "ADP/1") → hızlanma süresi [s] · (vc:flicker-pst) → toplam Pst · (vc:flicker-plt) → toplam Plt
registerLispInstaller((lisp) => {
  if (typeof lisp?.def !== 'function') return;
  lisp.def('VC:MOTORDYN-TIME', ([k]) => computeMotorDyn()?.D?.results.find((x) => x.key === String(k ?? ''))?.sim?.tAcc ?? null);
  lisp.def('VC:FLICKER-PST', () => computeFlicker()?.F?.total.pst ?? null);
  lisp.def('VC:FLICKER-PLT', () => computeFlicker()?.F?.total.plt ?? null);
});

function showTab(key, el, fn) {
  const b = typeof document !== 'undefined' && document.querySelector?.(`.tab[data-tab="x-${key}"]`);
  if (b) b.click(); else if (el) fn(el);
}
const baseName = () => String(getHost()?.app?.fileName || 'proje').replace(/\.[^.]+$/, '');
export async function exportDynCsv() {
  const H = getHost();
  const r = computeMotorDyn();
  if (!r?.D) { H.toast(t('Dinamik kalkış hesaplanamadı'), true); return; }
  await H.saveBlob(`${baseName()}_dinamikkalkis.csv`, motorDynCsv(r.D), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
}
export async function exportFlickerCsv() {
  const H = getHost();
  const { F } = computeFlicker();
  await H.saveBlob(`${baseName()}_flicker.csv`, flickerCsv(flkOutRows(F)), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
}

// ---------------- kural paketi ----------------
const ctxCache = new WeakMap();
function resultsFor(ctx) {
  if (!ctx || typeof ctx !== 'object') return null;
  if (ctxCache.has(ctx)) return ctxCache.get(ctx);
  const P = getHost()?.project?.();
  const r = { D: null, F: null };
  try {
    if (P?.ext?.[KEY]) r.D = computeMotorDyn({ list: ctx.project?.list, source: ctx.project?.source })?.D || null;
    if (P?.ext?.[FKEY]) r.F = computeFlicker({ list: ctx.project?.list, source: ctx.project?.source }).F;
  } catch (err) { r.error = err; }
  ctxCache.set(ctx, r);
  return r;
}
/** Etüt bulgusu → kural bulgusu (pano / devre başvurusuyla) */
export function issueToFinding(i, D) {
  const res = D?.results?.find((x) => i.ids?.includes(x.id) || (i.key != null && x.key === i.key));
  const [pano, devre] = res ? String(res.key).split('/') : [null, null];
  return { message: i.text, key: `${i.code}|${i.key ?? i.ids?.join(',') ?? ''}`, refs: res ? { panel: pano ?? null, circuit: devre ?? null } : {}, data: { code: i.code, mode: i.mode ?? null } };
}
const byCodes = (codes, which) => (t, ctx) => {
  const r = resultsFor(ctx);
  if (r?.error) throw r.error;
  const src = which === 'F' ? r?.F : r?.D;
  return src ? src.issues.filter((i) => codes.includes(i.code)).map((i) => issueToFinding(i, r.D)) : null;
};
export const PACK = {
  id: 'motordyn', name: t('Dinamik motor kalkışı ve flicker'), version: '1', source: 'motordyn',
  desc: t('Hızlanma (durma, zaman aşımı, kilitli rotor süresi), veri kabulleri (DINAMIKKALKIS); Pst, Plt, dmax / dc / Tmax (FLICKER). Eşikler kullanıcı parametresidir.'),
  rules: [
    { code: 'MD.KALKIS', scope: 'project', severity: 'error', title: t('Motor kalkışı tamamlanamıyor (durma / dönmeme / yakınsamama)'), clause: 'J·dω/dt = Tm − TL', fixCmd: 'DINAMIKKALKIS', check: byCodes(MD_RULES['MD.KALKIS'], 'D') },
    { code: 'MD.SURE', scope: 'project', severity: 'warning', title: t('Hızlanma süresi (kilitli rotor ısıl süresi / statik tst)'), clause: t('üretici verisi'), fixCmd: 'DINAMIKKALKIS', check: byCodes(MD_RULES['MD.SURE'], 'D') },
    { code: 'MD.EKSIK', scope: 'project', severity: 'unchecked', title: t('Dinamik kalkış kontrol edilemedi: dal ya da yük verisi eksik'), fixCmd: 'DINAMIKKALKIS', check: byCodes(MD_RULES['MD.EKSIK'], 'D') },
    { code: 'MD.VERI', scope: 'project', severity: 'info', title: t('Dinamik kalkış verisi kabulleri'), fixCmd: 'DINAMIKKALKIS', check: byCodes(MD_RULES['MD.VERI'], 'D') },
    { code: 'FLK.PST', scope: 'project', severity: 'warning', title: t('Kısa süreli flicker şiddeti Pst'), clause: t('IEC 61000-3-3 (analitik yöntem); IEC TR 61000-3-7'), fixCmd: 'FLICKER', check: byCodes(FLK_RULES['FLK.PST'], 'F') },
    { code: 'FLK.PLT', scope: 'project', severity: 'warning', title: t('Uzun süreli flicker şiddeti Plt'), clause: 'IEC 61000-3-3; IEC TR 61000-3-7', fixCmd: 'FLICKER', check: byCodes(FLK_RULES['FLK.PLT'], 'F') },
    { code: 'FLK.D', scope: 'project', severity: 'warning', title: t('Gerilim değişimi dmax / dc / Tmax'), clause: t('IEC 61000-3-3 (≤ 16 A sınırları; tesiste kullanıcı eşiği)'), fixCmd: 'FLICKER', check: byCodes(FLK_RULES['FLK.D'], 'F') },
    { code: 'FLK.EKSIK', scope: 'project', severity: 'unchecked', title: t('Flicker sınırları kontrol edilemedi: veri eksik'), fixCmd: 'FLICKER', check: byCodes(FLK_RULES['FLK.EKSIK'], 'F') },
  ],
};
if (!getPack(PACK.id)) registerPack(PACK);
function refreshRules() { try { if (RULES_STATE?.everRun) runRuleCheck({ quiet: true }); } catch (err) { console.warn('Kural denetimi', err); } }

// ---------------- grafik (SVG dizgesi; test edilebilir) ----------------
/**
 * Zaman serisi grafiği: n/ns, I/I_tepe, U uç %Un/100 (0…1,1 ölçeği), Tm/Tn ve TL/Tn (ayrı ölçek yok — Tn birimi /3).
 * @param {object} r runDynamicStart sonucu (tek motor) · @returns {string|null}
 */
export function plotSvg(r, { W = 420, Hh = 190 } = {}) {
  const S0 = r?.sim?.samples;
  if (!S0?.t?.length) return null;
  const S = decimate(S0, 300);
  const t1 = Math.max(S.t[S.t.length - 1], 1e-3);
  const pk = Math.max(...S.I, 1e-9);
  const L = 34, R = 8, T = 10, B = 22, w = W - L - R, h = Hh - T - B;
  const ns = r.mdl.ns || 1500, Tn = r.mdl.Tn || 1;
  const px = (t) => (L + (t / t1) * w).toFixed(1), py = (v) => (T + h - Math.max(0, Math.min(1.1, v)) / 1.1 * h).toFixed(1);
  const line = (vals, col, dash = '') => `<polyline fill="none" stroke="${col}" stroke-width="1.4"${dash ? ` stroke-dasharray="${dash}"` : ''} points="${S.t.map((t, i) => `${px(t)},${py(vals[i])}`).join(' ')}"/>`;
  const grid = [0, 0.25, 0.5, 0.75, 1].map((v) => `<line x1="${L}" x2="${L + w}" y1="${py(v)}" y2="${py(v)}" stroke="currentColor" stroke-opacity="0.15"/><text x="${L - 3}" y="${(+py(v) + 3).toFixed(1)}" font-size="8" text-anchor="end" fill="currentColor">${numIn(t, v, 2)}</text>`).join('');
  const ev = (r.sim.events || []).map((e) => `<line x1="${px(e.t)}" x2="${px(e.t)}" y1="${T}" y2="${T + h}" stroke="#888" stroke-dasharray="2,2"/>`).join('');
  const f = (v, d) => (+v).toLocaleString(numLocale(), { maximumFractionDigits: d });
  return `<svg viewBox="0 0 ${W} ${Hh}" width="${W}" height="${Hh}" xmlns="http://www.w3.org/2000/svg" data-md="plot">`
    + `<rect x="${L}" y="${T}" width="${w}" height="${h}" fill="none" stroke="currentColor" stroke-opacity="0.4"/>${grid}${ev}`
    + line(S.n.map((n) => n / ns), '#1f77b4')
    + line(S.I.map((i) => i / pk), '#d62728')
    + line(S.U.map((u) => u / 100), '#2ca02c')
    + line(S.T.map((x) => x / Tn / 3), '#9467bd', '4,2')
    + line(S.TL.map((x) => x / Tn / 3), '#8c564b', '1,2')
    + `<text x="${L}" y="${Hh - 6}" font-size="8" fill="currentColor">0</text><text x="${L + w}" y="${Hh - 6}" font-size="8" text-anchor="end" fill="currentColor">${f(t1, 2)} s</text>`
    + `<text x="${L + 30}" y="${Hh - 6}" font-size="8" fill="currentColor"><tspan fill="#1f77b4">■ </tspan>n/ns</text><text x="${L + 62}" y="${Hh - 6}" font-size="8" fill="currentColor"><tspan fill="#d62728">■ </tspan>I/${f(pk, 0)} A</text>`
    + `<text x="${L + 122}" y="${Hh - 6}" font-size="8" fill="currentColor"><tspan fill="#2ca02c">■ </tspan>U/Un</text><text x="${L + 156}" y="${Hh - 6}" font-size="8" fill="currentColor"><tspan fill="#9467bd">■ </tspan>Tm/3Tn</text><text x="${L + 200}" y="${Hh - 6}" font-size="8" fill="currentColor"><tspan fill="#8c564b">■ </tspan>TL/3Tn</text>`
    + '</svg>';
}

// ---------------- sekme: dinamik kalkış ----------------
const SEVC = { error: 'var(--danger)', warn: 'var(--warn)', info: 'var(--muted)', unchecked: 'var(--unchecked)' };
const NOTE_D = N_('Hareket denklemi J·dω/dt = Tm(s, U) − TL(ω) dördüncü mertebe Runge–Kutta ile çözülür. Motor momenti çift kafes eşdeğer devresinden (etiket verisinden uydurulur; kilitli rotor empedansı statik kalkışla aynıdır, moment etiket noktalarına düzeltilir), üretici eğrisinden ya da kullanıcı devresinden gelir. Ağ, motorun o anki hat empedansıyla her adımda yük akışıyla çözülür (adım içinde Thevenin eşdeğeri). Elektromanyetik geçici olaylar (ilk tepe akımı, geçiş darbesi) modellenmez; jeneratör x′d arkasında sabit E′ ile (AVR yok). Atalet ve yük momenti üretici / proses verisidir; girilmeyenler kabul olarak işaretlenir.');

export function renderDyn(el) {
  const H = getHost();
  if (!H?.h) return;
  const { h, fmt } = H;
  const st = mdState();
  const f = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : fmt(v, d));
  const rerender = () => { persist(); renderDyn(el); refreshRules(); };
  const numIn = (o, k, a = {}) => h('input', { type: 'number', step: 'any', value: o[k] === '' || o[k] == null ? '' : String(o[k]), style: 'width:60px', ...a, onchange: (e) => { if (ayarYaz(e.target, st, o, k, normalizeMdSettings, H.toast)) rerender(); } });
  const selIn = (o, k, opts, a = {}) => h('select', { ...a, onchange: (e) => { const v = e.target.value; if (v === '') delete o[k]; else o[k] = v; rerender(); } }, ...opts.map(([v, l]) => h('option', { value: v == null ? '' : String(v), selected: String(o[k] ?? '') === String(v ?? '') }, l)));
  const chk = (o, k, label, def = false) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: o[k] == null ? def : !!o[k], onchange: (e) => { o[k] = e.target.checked; rerender(); } }), label);
  const title = (t) => h('div', { class: 'section-title', style: 'margin:10px 0 4px;font-weight:700' }, t);
  const tbl = (head, rows) => h('div', { style: 'overflow:auto;max-height:34vh' }, h('table', { class: 'count-table numw', style: 'font-size:11px' }, h('thead', {}, h('tr', {}, ...head.map((x) => h('th', {}, x)))), h('tbody', {}, ...rows)));
  const td = (v, right = true, a = {}) => h('td', { style: right ? 'text-align:right' : '', ...a }, v);

  let r = null, err = null;
  try { r = computeMotorDyn(); } catch (e) { err = e; console.warn('Dinamik kalkış', e); }
  const M = r?.M, D = r?.D;
  const g = h('div', { class: 'prop-grid numw', style: 'grid-template-columns:minmax(110px,45%) 1fr' });
  const add = (l, e, tip = null) => g.append(h('label', { title: tip }, l), e);
  const modes = M ? modesOf(M, { all: true }) : [];
  add(t('İşletme modu'), selIn(st, 'mode', [[null, t('Motor kalkışı / yük akışı modu')], ...modes.filter((m) => !m.implicit).map((m) => [m.id, m.name])]));
  add(t('Adım dt [s] / en çok [s]'), h('span', {}, numIn(st, 'dt', { style: 'width:52px' }), ' / ', numIn(st, 'tMax', { style: 'width:52px' })), t('RK4 sabit adım; tMax içinde bitmezse "zaman aşımı"'));
  add(t('Son hız n/ns / sonra [s]'), h('span', {}, numIn(st, 'endFrac', { style: 'width:52px' }), ' / ', numIn(st, 'tAfter', { style: 'width:52px' })), t('Hızlanma süresi bu hıza ulaşma anıdır; benzetim "sonra" kadar sürer (kararlı gerilim dc için)'));
  add(t('Ağ yeniden çözüm eşiği'), numIn(st, 'netTol', { step: '0.001', style: 'width:84px' }), t('Motor empedansı bu bağıl orandan çok değişince ağ yeniden çözülür (0: her adım)'));
  add(t('Şebeke frekansı [Hz]'), selIn(st, 'f', [[50, '50'], [60, '60']]));
  add(t('Varsayılan H [s] / T_LR/Tn / Tmax/Tn / sN'), h('span', {}, numIn(st, 'H', { style: 'width:44px' }), ' ', numIn(st, 'tlr', { style: 'width:44px' }), ' ', numIn(st, 'tk', { style: 'width:44px' }), ' ', numIn(st, 'sN', { style: 'width:44px' })), t('Motor satırında girilmemişse (kabul bulgusu)'));
  add(t('Varsayılan yük momenti'), h('span', {}, selIn(st.load, 'type', Object.entries(LOAD_TYPES).filter(([k]) => k !== 'curve').map(([k, v]) => [k, v.label])), ' t0 ', numIn(st.load, 't0', { style: 'width:44px' }), ' tn ', numIn(st.load, 'tn', { style: 'width:44px' })), 'TL = Tn·[t0 + (tn − t0)·(ω/ωn)^k]');
  add(t('YD / AT geçiş hızı n/ns'), h('span', {}, numIn(st, 'ydSwitch', { style: 'width:48px' }), ' ', numIn(st, 'atSwitch', { style: 'width:48px' })));
  add(t('Yumuşak: u0 / rampa [s]'), h('span', {}, numIn(st, 'ssU0', { style: 'width:48px' }), ' ', numIn(st, 'ssRamp', { style: 'width:48px' })), t('Akım sınırı motor satırındaki k·In (MOTORKALKIS)'));
  add(t('Çevirici: rampa [s] / moment sınırı ×Tn'), h('span', {}, numIn(st, 'vfdRamp', { style: 'width:48px' }), ' ', numIn(st, 'vfdT', { style: 'width:48px' })));
  g.append(h('div', { style: 'grid-column:1/-1' }, chk(st, 'report', t('Elektrik hesap raporuna ekle'), true)));
  // motorlar
  const live = D?.motors || [];
  const mrow = (m) => {
    const o = (st.motors[m.key] ||= {});
    const L = (o.load ||= {});
    return h('tr', { 'data-motor': m.key },
      h('td', {}, h('input', { type: 'checkbox', checked: o.on !== false, onchange: (e) => { if (e.target.checked) delete o.on; else o.on = false; rerender(); } })),
      td(m.name, false), td(m.method, false),
      h('td', {}, selIn(o, 'model', Object.entries(MOTOR_MODELS).map(([k, v]) => [k === 'auto' ? null : k, v.split(/ ?[（(]/)[0]]))),
      td(numIn(o, 'J', { style: 'width:52px', placeholder: 'H' })), td(numIn(o, 'nN', { style: 'width:52px' })), td(numIn(o, 'tlr', { style: 'width:42px' })), td(numIn(o, 'tk', { style: 'width:42px' })),
      h('td', {}, selIn(L, 'type', [[null, '—'], ...Object.entries(LOAD_TYPES).filter(([k]) => k !== 'curve').map(([k, v]) => [k, v.label.split(' (')[0]])])),
      td(numIn(L, 't0', { style: 'width:40px' })), td(numIn(L, 'tn', { style: 'width:40px' })),
      td(numIn(o, 'tlrMax', { style: 'width:44px' })), td(numIn(o, 'perHour', { style: 'width:40px' })), td(numIn(o, 'F', { style: 'width:40px' })),
      td(m.method === 'YD' || m.method === 'AT' ? numIn(o, m.method === 'AT' ? 'atTime' : 'ydTime', { style: 'width:44px', title: t('Yıldız-üçgen / oto-trafo zaman rölesinin geçiş süresi. Boş: geçiş yalnız geçiş hızında olur; motor o hıza ulaşamazsa kalkmaz. Hıza daha önce ulaşılırsa geçiş o anda sayılır.') }) : '—', false),
      h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: () => { viewKey = m.key; renderDyn(el); } }, t('Grafik'))));
  };
  const kids = [
    h('div', { class: 'row', style: 'gap:6px;margin-bottom:6px;flex-wrap:wrap' },
      h('button', { class: 'btn small primary', type: 'button', onclick: () => { clearMemo(); renderDyn(el); } }, t('Yeniden hesapla')),
      h('button', { class: 'btn small', type: 'button', onclick: () => exportDynCsv().catch((e) => H.toast(e.message, true)) }, 'CSV'),
      h('button', { class: 'btn small', type: 'button', onclick: () => { Object.assign(st, normalizeMdSettings({ ...MD_DEFAULTS, motors: st.motors, keys: st.keys })); rerender(); } }, t('Varsayılanlar')),
      h('button', { class: 'btn small', type: 'button', onclick: () => H.editor?.run?.('flicker') }, 'Flicker')),
    title(t('Ayarlar')), g,
    title(t('Motorlar (dinamik veri)')),
    live.length ? tbl(['', t('Motor'), t('Yöntem'), t('Model'), 'J kg·m²', t('nN d/dk'), 'T_LR/Tn', 'Tmax/Tn', t('Yük'), 't0', 'tn', t('tLR izin s'), t('Kalkış/saat'), 'F', t('YD / AT geçiş süresi [s]'), ''], live.map(mrow)) : h('div', { class: 'muted' }, t('Motor devresi yok (devre türü "Motor"; kalkış verisi MOTORKALKIS sekmesinde).')),
  ];
  if (err) kids.push(h('div', { class: 'bad' }, t('Hesap hatası: {message}', { message: err.message })));
  if (D) kids.push(...dynResultNodes(D, { h, f, tbl, td, title }));
  kids.push(h('p', { class: 'note' }, t(NOTE_D)));
  el.replaceChildren(...kids.filter(Boolean));
  watchD(el);
}

function dynResultNodes(D, { h, f, tbl, td, title }) {
  const out = [title(t('Sonuç — {mode}', { mode: D.mode?.name || t('normal') }))];
  for (const i of D.issues) out.push(h('div', { style: `color:${SEVC[i.severity] || 'inherit'};font-size:11px` }, `${i.severity === 'error' ? '✖' : i.severity === 'warn' ? '⚠' : i.severity === 'unchecked' ? '?' : 'ℹ'} ${i.text}`));
  if (!D.results.length) return out;
  out.push(tbl([t('Motor'), t('Yöntem'), t('Model'), 'J', t('Hızlanma s'), t('Durum'), t('Uç çökme t=0 %'), t('Uç U min %'), t('I tepe A'), t('Olaylar')], D.results.map((r) => h('tr', { 'data-result': r.key },
    td(r.name, false), td(r.methodLabel, false), td(motorModelName(r.mdl.kind), false), td(f(r.mdl.J, 3)), td(f(r.sim.tAcc, 2), true, { class: r.sim.ok ? '' : 'bad' }),
    td(r.ok === null ? t('kontrol edilemedi') : MD_STATUS[r.sim.status] || r.sim.status, false, { class: r.sim.ok ? '' : 'bad' }), td(f(r.dip0, 2)), td(f(r.sim.Umin, 2)), td(f(r.sim.peak?.I, 1)),
    td((r.sim.events || []).map((e) => `${f(e.t, 2)} s ${e.text}`).join('; '), false)))));
  const sel = D.results.find((r) => r.key === viewKey) || D.results[0];
  if (sel) {
    out.push(title(t('Zaman serisi — {name}', { name: sel.name })));
    const svg = plotSvg(sel);
    if (svg) out.push(h('div', { style: 'margin:4px 0', 'data-md': 'plot', html: svg }));
    if (sel.mdl.fit) out.push(h('div', { class: 'muted', style: 'font-size:11px' }, t('Uydurulan devre: T(sN) {TN}·Tn, T_LR {TLR}·Tn, Tmax {Tmax}·Tn (sk {sk}) — moment düzeltmesiyle etiket değerlerine oturtuldu; uyum hatası %{err}.', { TN: f(sel.mdl.fit.res.TN, 2), TLR: f(sel.mdl.fit.res.TLR, 2), Tmax: f(sel.mdl.fit.res.Tmax, 2), sk: f(sel.mdl.fit.res.sk, 3), err: f(sel.mdl.fit.err * 100, 1) })));
    out.push(tbl([t('Bara'), 'Sk MVA', t('U önce %'), t('Çökme t=0 %'), t('En büyük çökme %'), t('U son %')], sel.buses.map((b) => h('tr', { 'data-bus': b.id }, td(b.name, false), td(f(b.Sk, 2)), td(f(b.pre, 2)), td(f(b.dip0, 2)), td(f(b.dipMax, 2)), td(f(b.end, 2))))));
  }
  return out;
}

// ---------------- sekme: flicker ----------------
const NOTE_F = N_('Analitik yöntem (IEC 61000-3-3): tf = 2,3·(F·dmax)^3,2 s, Pst = (Σtf/Tp)^(1/3,2), Plt = (ΣPst³/12)^(1/3). Dinamik kalkış satırlarında dmax, dc ve Tmax ODN barasının gerilim zaman serisinden okunur. Şekil faktörü F standardın eğrilerinden kullanıcı tarafından girilir (1: basamak, güvenli taraf). Birden çok kaynak IEC TR 61000-3-7 toplama yasasıyla (α) birleştirilir. Sınırlar ≤ 16 A cihazlar içindir; tesis etüdünde kullanıcı eşiği olarak kullanılır.');

export function renderFlicker(el) {
  const H = getHost();
  if (!H?.h) return;
  const { h, fmt } = H;
  const st = flkState();
  const f = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : fmt(v, d));
  const rerender = () => { persist(); renderFlicker(el); refreshRules(); };
  const numIn = (o, k, a = {}) => h('input', { type: 'number', step: 'any', value: o[k] === '' || o[k] == null ? '' : String(o[k]), style: 'width:60px', ...a, onchange: (e) => { if (ayarYaz(e.target, st, o, k, normalizeFlkSettings, H.toast)) rerender(); } });
  const selIn = (o, k, opts, a = {}) => h('select', { ...a, onchange: (e) => { const v = e.target.value; if (v === '') delete o[k]; else o[k] = /^\d+$/.test(v) && k === 'alpha' ? +v : v; rerender(); } }, ...opts.map(([v, l]) => h('option', { value: v == null ? '' : String(v), selected: String(o[k] ?? '') === String(v ?? '') }, l)));
  const chk = (o, k, label) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!o[k], onchange: (e) => { o[k] = e.target.checked; rerender(); } }), label);
  const title = (t) => h('div', { class: 'section-title', style: 'margin:10px 0 4px;font-weight:700' }, t);
  const tbl = (head, rows) => h('div', { style: 'overflow:auto;max-height:34vh' }, h('table', { class: 'count-table numw', style: 'font-size:11px' }, h('thead', {}, h('tr', {}, ...head.map((x) => h('th', {}, x)))), h('tbody', {}, ...rows)));
  const td = (v, right = true, a = {}) => h('td', { style: right ? 'text-align:right' : '', ...a }, v);
  let res = null, err = null;
  try { res = computeFlicker(); } catch (e) { err = e; console.warn('Flicker', e); }
  const F = res?.F, D = res?.D;
  const buses = D?.results?.[0]?.buses || [];
  const g = h('div', { class: 'prop-grid numw', style: 'grid-template-columns:minmax(110px,45%) 1fr' });
  const add = (l, e, tip = null) => g.append(h('label', { title: tip }, l), e);
  add(t('Gözlem süresi Tp [s]'), numIn(st, 'Tp'));
  add(t('Toplama üssü (IEC TR 61000-3-7)'), selIn(st, 'alpha', Object.entries(ALPHAS).map(([k, v]) => [k, v])));
  add(t('Varsayılan F / kalkış sayısı [1/saat]'), h('span', {}, numIn(st, 'F', { style: 'width:48px' }), ' ', numIn(st, 'perHour', { style: 'width:48px' })));
  add(t('ODN (PCC) barası'), selIn(st, 'pcc', [[null, t('Otomatik (en büyük Sk)')], ...buses.map((b) => [b.id, b.name])]), t('Dinamik kalkış satırlarında gerilim bu baradan okunur'));
  add(t('Sınırlar Pst / Plt'), h('span', {}, numIn(st.limits, 'pst', { style: 'width:48px' }), ' / ', numIn(st.limits, 'plt', { style: 'width:48px' })), t('Başlangıç: {pst} / {plt} (IEC 61000-3-3, ≤ 16 A)', { pst: FLK_LIMITS.pst, plt: FLK_LIMITS.plt }));
  add('dmax / dc [%] / Tmax [s]', h('span', {}, numIn(st.limits, 'dmax', { style: 'width:44px' }), ' ', numIn(st.limits, 'dc', { style: 'width:44px' }), ' ', numIn(st.limits, 'tmax', { style: 'width:44px' })));
  g.append(h('div', { style: 'grid-column:1/-1' }, chk(st, 'useDyn', t('Dinamik kalkış sonuçlarını ekle (DINAMIKKALKIS)')), ' ', chk(st, 'worst', t('Pst: en kötü 10 dk aralığı'))));
  g.append(h('div', { style: 'grid-column:1/-1' }, chk(st.plan, 'on', t('IEC TR 61000-3-7 emisyon payı')), ' ', selIn(st.plan, 'level', [['MV', t('OG')], ['HV', t('YG')]]), ' T ', numIn(st.plan, 'T', { style: 'width:44px' }), ' Si ', numIn(st.plan, 'Si', { style: 'width:56px', title: t('Tesis gücü (MVA)') }), ' St ', numIn(st.plan, 'St', { style: 'width:56px', title: t('Toplam besleme gücü (MVA)') })));
  g.append(h('div', { style: 'grid-column:1/-1' }, chk(st, 'report', t('Elektrik hesap raporuna ekle'))));
  const srcRows = st.sources.map((s, i) => h('tr', {},
    td(h('input', { type: 'text', value: s.name, style: 'width:120px', onchange: (e) => { s.name = e.target.value; rerender(); } }), false),
    td(numIn(s, 'd', { style: 'width:52px' })), td(numIn(s, 'F', { style: 'width:44px' })), td(numIn(s, 'perHour', { style: 'width:48px' })), td(numIn(s, 'dc', { style: 'width:44px' })), td(numIn(s, 'tmax', { style: 'width:44px' })),
    h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: () => { st.sources.splice(i, 1); rerender(); } }, t('Sil')))));
  const kids = [
    h('div', { class: 'row', style: 'gap:6px;margin-bottom:6px;flex-wrap:wrap' },
      h('button', { class: 'btn small primary', type: 'button', onclick: () => { clearMemo(); renderFlicker(el); } }, t('Yeniden hesapla')),
      h('button', { class: 'btn small', type: 'button', onclick: () => exportFlickerCsv().catch((e) => H.toast(e.message, true)) }, 'CSV')),
    title(t('Ayarlar')), g,
    title(t('El ile girilen dalgalı yükler')),
    srcRows.length ? tbl([t('Ad'), 'd %', 'F', t('1/saat'), 'dc %', 'Tmax s', ''], srcRows) : null,
    h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: () => { st.sources.push({ name: `Kaynak ${st.sources.length + 1}`, d: 1, F: 1, perHour: 1 }); rerender(); } }, '+ Kaynak')),
  ];
  if (err) kids.push(h('div', { class: 'bad' }, t('Hesap hatası: {message}', { message: err.message })));
  if (F) {
    kids.push(title(t('Sonuç')));
    for (const i of F.issues) kids.push(h('div', { style: `color:${SEVC[i.severity] || 'inherit'};font-size:11px` }, `${i.severity === 'unchecked' ? '?' : '⚠'} ${i.text}`));
    kids.push(tbl([t('Kaynak'), t('Köken'), 'd %', 'F', t('1/saat'), 'tf s', 'Pst', t('Pst en kötü'), 'Plt', 'dc %', 'Tmax ms', t('İzin d %'), t('Sonuç')], F.rows.map((x) => h('tr', { 'data-flk': x.key ?? x.name },
      td(x.name, false), td(x.origin || '', false), td(f(x.d, 2), true, { class: x.chk.dmax ? '' : 'bad' }), td(f(x.F, 2)), td(f(x.perHour, 1)), td(f(x.tf, 1)),
      td(f(x.pst, 3), true, { class: x.chk.pst ? '' : 'bad' }), td(f(x.pstWorst, 3)), td(f(x.plt, 3), true, { class: x.chk.plt ? '' : 'bad' }),
      td(f(x.dc, 2), true, { class: x.chk.dc === false ? 'bad' : '' }), td(x.tmax == null ? '—' : f(x.tmax * 1000, 0), true, { class: x.chk.tmax === false ? 'bad' : '' }), td(f(x.dLim, 2)), td(x.ok ? t('uygun') : x.ok === null ? t('kontrol edilemedi') : t('aşıldı'), false, { class: x.ok === false ? 'bad' : '' })))));
    kids.push(h('div', { style: 'font-size:11px;margin-top:4px', 'data-flk': 'total' }, t('Toplam (α = {alpha}): Pst = {pst}, Plt = {plt}{plan} — {result}', { alpha: F.settings.alpha, pst: f(F.total.pst, 3), plt: f(F.total.plt, 3), plan: F.plan ? t(' · emisyon payı ({level}): E_Pst = {Epst}, E_Plt = {Eplt} (G = {Gpst} / {Gplt})', { level: F.plan.level, Epst: f(F.plan.Epst, 3), Eplt: f(F.plan.Eplt, 3), Gpst: f(F.plan.Gpst, 3), Gplt: f(F.plan.Gplt, 3) }) : '', result: F.ok ? t('uygun') : F.ok === null ? t('kontrol edilemedi') : t('sınır aşıldı') })));
  }
  kids.push(h('p', { class: 'note' }, t(NOTE_F)));
  el.replaceChildren(...kids.filter(Boolean));
  watchF(el);
}

// ---------------- elektrik hesap raporu ----------------
registerReportSection((Dd, ctx = {}) => {
  const P = getHost()?.project?.();
  const rawD = P?.ext?.[KEY], rawF = P?.ext?.[FKEY];
  let dynFailed = false;
  if (rawD && rawD.report !== false) {
    try { const r = computeMotorDyn({ list: ctx.list, source: ctx.src }); if (r?.D) { mdReport(Dd, r.D); sectionErrors(ctx, tOut('Dinamik kalkış'), r.D.issues, toOut); } } catch (err) { const msg = tOut('Dinamik kalkış hesaplanamadı: {message}', { message: err.message }); Dd.para(msg, 9); sectionFailed(ctx, msg); dynFailed = true; }
  }
  if (rawF && rawF.report !== false) {
    try {
      const r = computeFlicker({ list: ctx.list, source: ctx.src });
      flkReport(Dd, r.F); sectionErrors(ctx, tOut('Gerilim dalgalanması / flicker'), r.dynError && r.F.missing.length === 1 ? r.F.issues.filter((i) => i.code !== 'flkMissing') : r.F.issues, toOut); // hesaplanamayan kalkış sonuca bir kez yazılır
      if (r.F.ok === null && !r.dynError && !r.F.issues.some((i) => i.severity === 'unchecked')) sectionVerdict(ctx, tOut('Gerilim dalgalanması / flicker'), { unk: ['Pst, Plt'] }); // dalgalı yük yok: bölüm "kontrol edilemedi" yazar
      if (r.dynError && !dynFailed) { const msg = tOut('Dinamik kalkış hesaplanamadı: {message}', { message: r.dynError.message }); Dd.para(msg, 9); sectionFailed(ctx, msg); }
    } catch (err) { const msg = tOut('Flicker hesaplanamadı: {message}', { message: err.message }); Dd.para(msg, 9); sectionFailed(ctx, msg); }
  }
});

const rf = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: 0, maximumFractionDigits: d }));
/** Rapor bölümü: dinamik kalkış (PdfDoc) — test edilebilir */
export function mdReport(Dd, D) {
  const st = D.settings;
  Dd.heading(tOut('Dinamik motor kalkışı (hızlanma)'), 2);
  Dd.kv([
    [tOut('İşletme modu'), D.mode?.name || tOut('normal')],
    [tOut('Yöntem'), tOut('J·dω/dt = Tm(s, U) − TL(ω), RK4 (dt = {dt} s); ağ her adımda yük akışıyla çözülür', { dt: rf(st.dt, 4) })],
    [tOut('Hızlanma süresi'), tOut('%{pct} ns hızına ulaşma anı', { pct: endPctRange(D, (x) => rf(x, 0)) })],
  ], 8.5, 40);
  if (D.results.length) Dd.table([{ t: tOut('Motor'), w: 25 }, { t: tOut('Yöntem'), w: 17 }, { t: 'J kg·m²', w: 10, align: 'right' }, { t: tOut('Süre s'), w: 16, align: 'right' }, { t: tOut('Uç çökme %'), w: 11, align: 'right' }, { t: 'U min %', w: 10, align: 'right' }, { t: tOut('Durum'), w: 11 }],
    D.results.map((r) => [r.name, toOut(r.methodLabel), rf(r.mdl.J, 3), r.sim.tAcc == null ? '—' : `${rf(r.sim.tAcc, 2)} (${pctOut(rf(endPct(r), 0))} ns)`, rf(r.dip0, 2), rf(r.sim.Umin, 2), mdResultOut(r)]), { pt: 7.3 });
  for (const i of D.issues.filter((x) => x.severity !== 'info')) Dd.para(`${i.severity === 'error' ? tOut('Hata') : i.severity === 'unchecked' ? tOut('Kontrol edilemedi') : tOut('Uyarı')}: ${toOut(i.text)}`, 7.8);
  Dd.para(tOut('Kaynaklar: {refs}.', { refs: [MD_REFS.eq, MD_REFS.slr, MD_REFS.guide, MD_REFS.rk4].join('; ') }), 7.5, { color: '0.3 0.3 0.35', gap: 0.4 });
}
/** Çıktı (rapor/CSV) için satır adları çıktı dilinde: name/origin arayüz dilinde, outName/outOrigin çıktı dilinde */
export const flkOutRows = (F) => ({ ...F, rows: F.rows.map((x) => ({ ...x, name: x.outName ?? x.name, origin: x.outOrigin ?? x.origin })) });
/** Rapor bölümü: flicker (PdfDoc) — test edilebilir */
export function flkReport(Dd, F) {
  const L = F.settings.limits;
  Dd.heading(tOut('Gerilim dalgalanması / flicker'), 2);
  Dd.kv([
    [tOut('Yöntem'), tOut('Analitik yöntem: tf = 2,3·(F·dmax)^3,2; Pst = (Σtf/Tp)^(1/3,2); Plt = (ΣPst³/12)^(1/3)')],
    [tcOut('değer', 'Sınırlar'), tOut('Pst ≤ {pst}, Plt ≤ {plt}, dmax ≤ %{dmax}, dc ≤ %{dc}, Tmax ≤ {tmax} ms (kullanıcı eşiği)', { pst: rf(L.pst), plt: rf(L.plt), dmax: rf(L.dmax, 1), dc: rf(L.dc, 1), tmax: rf(L.tmax * 1000, 0) })],
    [tOut('Toplam'), `α = ${F.settings.alpha}: Pst = ${rf(F.total.pst, 3)}, Plt = ${rf(F.total.plt, 3)} — ${F.ok ? tOut('uygun') : F.ok === null ? tOut('kontrol edilemedi') : tOut('sınır aşıldı')}`],
  ], 8.5, 40);
  if (F.rows.length) Dd.table([{ t: tOut('Kaynak'), w: 34 }, { t: 'd %', w: 9, align: 'right' }, { t: 'F', w: 7, align: 'right' }, { t: tOut('1/saat'), w: 9, align: 'right' }, { t: 'Pst', w: 10, align: 'right' }, { t: 'Plt', w: 10, align: 'right' }, { t: tOut('Sonuç'), w: 12 }],
    F.rows.map((x) => [x.outName ?? x.name, rf(x.d, 2), rf(x.F, 2), rf(x.perHour, 1), rf(x.pst, 3), rf(x.plt, 3), x.ok ? tOut('uygun') : x.ok === null ? tOut('kontrol edilemedi') : tOut('aşıldı')]), { pt: 7.3 });
  for (const i of F.issues) Dd.para(i.severity === 'unchecked' ? `${tOut('Kontrol edilemedi')}: ${toOut(i.text)}` : tOut('Uyarı: {text}', { text: toOut(i.text) }), 7.8);
  Dd.para(tOut('Kaynaklar: {refs}.', { refs: [FLK_REFS.m33, FLK_REFS.m37, FLK_REFS.m415].join('; ') }), 7.5, { color: '0.3 0.3 0.35', gap: 0.4 });
}
