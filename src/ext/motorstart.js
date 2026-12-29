// Statik motor kalkışı arayüzü (MOTORKALKIS): sağ panelde "Motor kalkışı" sekmesi, CSV, elektrik raporu bölümü, kural paketi, sağlayıcı, LISP.
// Saf mantık: src/net/motorstart.js (yük akışı: src/net/loadflow.js) · Belge: docs/features/motorstart.md
//   MOTORKALKIS, MOTORKALKIŞ, MOTORKALKISI, MOTORSTART          sekmeyi açar ve hesaplar
//   MOTORKALKISCSV, MOTORKALKIŞCSV, MOTORSTARTCSV               sonucu CSV olarak dışa aktarır
// Kalıcılık: etüt ayarları (eşikler, x′d, sıralı kalkış adımları) proje eklenti verisinde (project.ext.motorstart → .vcad "panels"
// ve tarayıcı proje kaydı). Motor kalkış alanları pano cetveli satırında saklanır (c.start, c.kst, c.slr, c.kstCode, c.cosst, c.tst,
// c.startTap, c.startLim, c.vfdK, c.tlr — araştırma belgesi S19 yük alanları). DXF'e yazılmaz (çizim nesnesi üretmez).
import {
  registerCommand, registerAction, registerMenuItem, registerTab, registerReportSection, registerLispInstaller, registerExportItem,
  registerCommitHook, registerMotorStartProvider, extData, getHost, registerDocState,
} from '../ext-api.js';
import { registerPack, getPack } from '../rules.js';
import { R as RULES_STATE, runCheck as runRuleCheck } from './rules.js';
import { modesOf } from '../net/opmodes.js';
import { kindOf } from '../panel.js';
import { vfdOfRow } from '../net/model.js'; // d3c/vfdload
import { startMethodOf, setStartMethod } from '../net/vfdload.js'; // d3c/vfdload-fix
import { runMotorStart, normalizeMsSettings, motorStartCsv, MS_METHODS, MS_DEFAULTS, MS_RULES, CODE_LETTERS, REFS } from '../net/motorstart.js';
import { computeLoadFlow, lfRead, cableLookup } from './loadflow.js';
import { t, tOut, numLocale, getOutLang } from '../i18n.js';
import { rowKey } from '../loadwords.js';
import { girilen, ayarYaz, geriAl, alanDenetimi } from '../karar.js';
import { toOut } from '../i18nout.js';
import { releaseOnLoad, staleMark } from '../ui/studytab.js';
import { sectionFailed, sectionErrors } from '../rules/calcfind.js';

const KEY = 'motorstart';
let fallback = null;
let panelEl = null;

/** Salt okunur ayarlar (proje eklenti verisini OLUŞTURMAZ) */
export function msRead() {
  const P = getHost()?.project?.();
  if (!P) return (fallback ||= normalizeMsSettings({}));
  return normalizeMsSettings(P.ext?.[KEY] || {});
}
/** Proje kapsamlı ayarlar (yerinde saklanan normalize nesne). Yoksa oluşturur — yalnız kullanıcı MOTORKALKIS'ı açınca */
export function msState() {
  const P = getHost()?.project?.();
  if (!P) return (fallback ||= normalizeMsSettings({}));
  const raw = extData(KEY, { report: false }); // yeni çalışma: pencereyi açmak rapora bölüm eklemez, kutuyu kullanıcı işaretler
  const n = normalizeMsSettings(raw);
  for (const k of Object.keys(raw)) delete raw[k];
  Object.assign(raw, n);
  return raw;
}
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };

// ---------------- hesap (önbellekli) ----------------
let memo = { lf: null, key: null, val: null };
registerDocState({ key: 'motorstartMemo', restore: () => { memo = { lf: null, key: null, val: null }; } }); // Ü5.9: önbellek başka çizimin sonucunu vermesin
/**
 * Geçerli proje için motor kalkışı etüdü.
 * @param {{list?, source?, settings?, mode?}} ctx
 * @returns {{R, M, L}|null}
 */
export function computeMotorStart(ctx = {}) {
  const st = normalizeMsSettings(ctx.settings ? { ...msRead(), ...ctx.settings } : msRead());
  const mode = ctx.mode ?? st.mode ?? undefined;
  const lf = computeLoadFlow({ list: ctx.list, source: ctx.source, mode: mode ?? undefined });
  if (!lf?.M) return null;
  let key = null;
  try { key = JSON.stringify([st, mode ?? null]); } catch { key = null; }
  if (key && memo.lf === lf && memo.key === key && memo.val) return memo.val;
  const R = runMotorStart({ M: lf.M, mode: lf.L?.mode, lfSettings: lf.L?.settings || {}, settings: st, lookup: cableLookup, panelRes: lf.res });
  const val = { R, M: lf.M, L: lf.L };
  if (key) memo = { lf, key, val };
  return val;
}
const forget = () => { memo = { lf: null, key: null, val: null }; };
registerCommitHook(forget);
releaseOnLoad({ key: KEY, panel: () => panelEl, clear: forget, render: (el) => render(el) });
const watch = staleMark(() => [lfRead(), msRead()]);

// ---------------- kayıtlar ----------------
registerCommand(['MOTORKALKIS', 'MOTORKALKIŞ', 'MOTORKALKISI', 'MOTORKALKIŞI', 'MOTORSTART'], 'motorstart');
registerCommand(['MOTORKALKISCSV', 'MOTORKALKIŞCSV', 'MOTORSTARTCSV'], 'motorstartcsv');
registerAction('motorstart', () => { msState(); showTab(); });
registerAction('motorstartcsv', () => { exportCsv().catch((err) => getHost()?.toast?.(t('Motor kalkışı CSV: {message}', { message: err.message }), true)); });
registerMenuItem({ label: t('Motor kalkışı (gerilim çökmesi, sıralı kalkış) — MOTORKALKIS'), kbd: 'MOTORKALKIS', run: () => getHost().editor.run('motorstart') });
registerExportItem({ label: t('Motor kalkışı sonuçları (CSV)…'), kbd: 'MOTORKALKISCSV', run: () => getHost().editor.run('motorstartcsv') });
registerTab({ key: KEY, label: t('Motor kalkışı'), render: (el) => { panelEl = el; try { render(el); } catch (err) { console.warn('Motor kalkışı sekmesi', err); } } });
registerMotorStartProvider((opts = {}) => {
  if (!getHost()?.project?.()) return null;
  return computeMotorStart({ mode: opts.mode, settings: opts.settings })?.R || null;
});
// LISP: (vc:motorstart-dip "ADP/1") → motor ucunda çökme [%] (tek tek kalkış) · (vc:motorstart-worst) → en büyük bara çökmesi [%]
registerLispInstaller((lisp) => {
  if (typeof lisp?.def !== 'function') return;
  lisp.def('VC:MOTORSTART-DIP', ([k]) => { const c = computeMotorStart()?.R?.cases.find((x) => x.key === String(k ?? '')); return c?.motorsAt[0]?.dip ?? null; });
  lisp.def('VC:MOTORSTART-WORST', () => { const R = computeMotorStart()?.R; if (!R) return null; let w = null; for (const c of [...R.cases, ...(R.sequence?.steps || [])]) if (c.worstBus && (w == null || c.worstBus.dip > w)) w = c.worstBus.dip; return w; });
});

function showTab() {
  const b = typeof document !== 'undefined' && document.querySelector?.(`.tab[data-tab="x-${KEY}"]`);
  if (b) b.click(); else if (panelEl) render(panelEl);
}

export async function exportCsv() {
  const H = getHost();
  const r = computeMotorStart();
  if (!r?.R) { H.toast(t('Motor kalkışı hesaplanamadı'), true); return; }
  const name = String(H.app?.fileName || 'proje').replace(/\.[^.]+$/, '');
  await H.saveBlob(`${name}_motorkalkis.csv`, motorStartCsv(r.R), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
}

// ---------------- kural paketi ----------------
const ctxCache = new WeakMap();
/** Kural bağlamı için sonuç: yalnız kullanıcı etüdü açmışsa (project.ext.motorstart var) */
function resultsFor(ctx) {
  if (!ctx || typeof ctx !== 'object') return null;
  if (ctxCache.has(ctx)) return ctxCache.get(ctx);
  let r = null;
  const P = getHost()?.project?.();
  if (P?.ext?.[KEY]) { try { r = computeMotorStart({ list: ctx.project?.list, source: ctx.project?.source })?.R || null; } catch (err) { r = { issues: [], error: err }; } }
  ctxCache.set(ctx, r);
  return r;
}
/** Etüt bulgusu → kural bulgusu (pano / devre başvurusuyla) */
export function issueToFinding(i, R) {
  const m = R?.motors?.find((x) => i.ids?.includes(x.id));
  const id0 = !m && typeof i.ids?.[0] === 'string' ? i.ids[0] : '';
  const busName = id0.startsWith('P:') ? id0.slice(2) : null; // pano barası
  return { message: i.text, key: `${i.code}|${i.key ?? i.ids?.join(',') ?? ''}`, refs: m ? { panel: m.pano ?? null, circuit: m.devre ?? null } : { panel: busName }, data: { code: i.code, mode: i.mode } };
}
const byCodes = (codes) => (_t, ctx) => {
  const r = resultsFor(ctx);
  if (r?.error) throw r.error;
  return r ? r.issues.filter((i) => codes.includes(i.code)).map((i) => issueToFinding(i, r)) : null;
};
export const PACK = {
  id: 'motorstart', name: t('Motor kalkışı (statik)'), version: '1', source: 'motorstart',
  desc: t('Kalkışta motor ucu ve diğer bara / yük gerilim çökmesi, kalkış momenti, veri kabulleri (MOTORKALKIS). Eşikler kullanıcı parametresidir.'),
  rules: [
    { code: 'MS.MOTOR', scope: 'project', severity: 'warning', title: t('Motor ucunda kalkış gerilim çökmesi'), clause: t('IEEE 3002.7-2018 (yöntem); eşik: kullanıcı / yaygın uygulama'), fixCmd: 'MOTORKALKIS', check: byCodes(MS_RULES['MS.MOTOR']) },
    { code: 'MS.DIGER', scope: 'project', severity: 'warning', title: t('Kalkışta diğer bara / yüklerde gerilim çökmesi'), clause: t('eşik: kullanıcı / yaygın uygulama'), fixCmd: 'MOTORKALKIS', check: byCodes(MS_RULES['MS.DIGER']) },
    { code: 'MS.YAKINSAMA', scope: 'project', severity: 'error', title: t('Kalkış yük akışı yakınsamadı (gerilim çökmesi)'), fixCmd: 'MOTORKALKIS', check: byCodes(MS_RULES['MS.YAKINSAMA']) },
    { code: 'MS.MOMENT', scope: 'project', severity: 'warning', title: t('Düşük gerilimde kalkış momenti'), clause: 'Tst ∝ (U/Un)²', fixCmd: 'MOTORKALKIS', check: byCodes(MS_RULES['MS.MOMENT']) },
    { code: 'MS.VERI', scope: 'project', severity: 'info', title: t('Motor / jeneratör kalkış verisi kabulleri'), fixCmd: 'MOTORKALKIS', check: byCodes(MS_RULES['MS.VERI']) },
  ],
};
if (!getPack(PACK.id)) registerPack(PACK);
function refreshRules() { try { if (RULES_STATE?.everRun) runRuleCheck({ quiet: true }); } catch (err) { console.warn('Kural denetimi', err); } }

// ---------------- sekme ----------------
const SEVC = { error: 'var(--danger)', warn: 'var(--warn)', info: 'var(--muted)', unchecked: 'var(--unchecked)' };
const NOTE = () => t('Kalkan motor kilitli rotor empedansıyla (Z_LR = Un²/S_LR, S_LR = kst·Pn/(η·cos φ); kst yerine sLR [kVA/kW] ya da kod harfi girilebilir) yük akışına eklenir; diğer yükler yük akışı ayarındaki modeldedir. Yıldız-üçgen hat gücünü 1/3, oto-trafo a² ile küçültür; yumuşak yol verici ve frekans çevirici sabit akım (k·In) olarak alınır. Jeneratör, geçici reaktans x′d arkasında kalkış öncesi durumdan türetilen sabit EMK ile modellenir (AVR tepkisi ve hızlanma dinamiği yok). Çökme kalkış öncesi gerilime göredir. Eşik başlangıç değerleri yaygın uygulamadır, standart değeri değildir; üretici verisi esastır.');

/** Sekmede düzenlenebilir motor satırları — hesapla aynı kural (panel.js kindOf; yük akışı motorsOf) */
export const motorRows = (M) => {
  const out = [];
  const byName = M?.G?.topo?.byName;
  if (!byName) return out;
  for (const pn of new Set(byName.values())) for (const [i, c] of (pn.circuits || []).entries()) if (!c.virtual && (kindOf(c) === 'motor' || vfdOfRow(c))) out.push({ pn, c, key: `${pn.name}/${rowKey(c, i)}` }); // d3c/vfdload: VFD yükleri de
  return out;
};

export function render(el) {
  const H = getHost();
  if (!H?.h) return;
  const { h, fmt } = H;
  const st = msState();
  const f = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : fmt(v, d));
  const rerender = () => { persist(); render(el); refreshRules(); };
  const numIn = (o, k, a = {}) => h('input', { type: 'number', step: 'any', value: o[k] === '' || o[k] == null ? '' : String(o[k]), style: 'width:64px', ...a, onchange: (e) => { if (ayarYaz(e.target, st, o, k, normalizeMsSettings, H.toast)) rerender(); } });
  const selIn = (o, k, opts, a = {}) => h('select', { ...a, onchange: (e) => { const v = e.target.value; if (v === '') delete o[k]; else o[k] = v; rerender(); } }, ...opts.map(([v, l]) => h('option', { value: v == null ? '' : String(v), selected: String(o[k] ?? '') === String(v ?? '') }, l)));
  const chk = (o, k, label) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!o[k], onchange: (e) => { o[k] = e.target.checked; rerender(); } }), label);
  const title = (x) => h('div', { class: 'section-title', style: 'margin:10px 0 4px;font-weight:700' }, x);
  const tbl = (head, rows) => h('div', { style: 'overflow:auto;max-height:34vh' }, h('table', { class: 'count-table numw', style: 'font-size:11px' }, h('thead', {}, h('tr', {}, ...head.map((x) => h('th', {}, x)))), h('tbody', {}, ...rows)));
  const td = (v, right = true, a = {}) => h('td', { style: right ? 'text-align:right' : '', ...a }, v);

  let r = null, err = null;
  try { r = computeMotorStart(); } catch (e) { err = e; console.warn('Motor kalkışı', e); }
  const M = r?.M, R = r?.R;
  // ---- ayarlar ----
  const g = h('div', { class: 'prop-grid numw', style: 'grid-template-columns:minmax(110px,45%) 1fr' });
  const add = (l, e, tip = null) => g.append(h('label', { title: tip }, l), e);
  const modes = M ? modesOf(M, { all: true }) : [];
  add(t('İşletme modu'), selIn(st, 'mode', [[null, t('Yük akışının modu')], ...modes.filter((m) => !m.implicit).map((m) => [m.id, m.name])]), t('Jeneratör beslemeli kalkış için jeneratörün devrede olduğu modu seçin (ISLETMEMODU)'));
  add(t('Motor ucu: çökme ≤ / U ≥ [%]'), h('span', {}, numIn(st, 'dipMotor', { style: 'width:52px' }), ' / ', numIn(st, 'uMinMotor', { style: 'width:52px' })), t('Yaygın uygulama: %15 / %80 Un — kullanıcı eşiği'));
  add(t('Diğer bara ve yükler [%]'), h('span', {}, numIn(st, 'dipOther', { style: 'width:52px' }), ' / ', numIn(st, 'uMinOther', { style: 'width:52px' })), t('Yaygın uygulama: %10 / %85 Un — kullanıcı eşiği'));
  add(t('cos φst (girilmemişse)'), numIn(st, 'cosst', { step: '0.05' }), t('Kalkış güç katsayısı tipik 0,2–0,4'));
  add(t('Oto-trafo a / yumuşak k·In / çevirici k·In'), h('span', {}, numIn(st, 'atTap', { style: 'width:48px' }), ' ', numIn(st, 'ssLim', { style: 'width:48px' }), ' ', numIn(st, 'vfdK', { style: 'width:48px' })), t('Motor satırında girilmemişse'));
  add(t('Kalkış süresi tst [s] (varsayılan)'), numIn(st, 'tst'));
  add(t('Jeneratör x′d [%] (varsayılan)'), numIn(st, 'xdp'), t('Geçici reaktans; jeneratör satırında girilmemişse'));
  g.append(h('div', { style: 'grid-column:1/-1' }, chk(st, 'individual', t('Her motoru tek tek kaldır (diğerleri çalışıyor)'))));
  g.append(h('div', { style: 'grid-column:1/-1' }, chk(st, 'report', t('Elektrik hesap raporuna ekle'))));
  const gens = M ? M.sources.map((sid) => M.nodes.get(sid)).filter((n) => n?.srcKind === 'gen') : [];
  const genRows = gens.map((n) => { const k = n.id.replace(/^SRC:/, ''); const o = (st.sources[k] ||= {}); return h('tr', {}, td(n.name, false), td(f(n.params?.Sr, 0)), td(numIn(o, 'xdp', { placeholder: String(st.xdp) })), td(numIn(o, 'rx', { placeholder: String(st.genRX) }))); });
  // ---- motor verisi (pano satırına yazılır) ----
  const rows = motorRows(M);
  // sınır dışı satır verisi hesapta sessizce varsayılana dönerdi
  const SINIR = { kst: 20, slr: 50, cosst: 1, tst: 3600, startTap: 1, startLim: 20, vfdK: 20, tlr: 20 };
  const setRow = (c, k) => (e) => { const v = e.target.value;
    if (k in SINIR && alanDenetimi([[v, k, 0, SINIR[k], { acik: k !== 'cosst', bos: true }]]).length) { geriAl(e.target, c[k], H.toast, k); return; }
    if (v === '') delete c[k]; else c[k] = e.target.type === 'number' ? +v : v; persist(); render(el); refreshRules(); };
  const rin = (c, k, w = 48, ph = '') => h('input', { type: 'number', step: 'any', value: c[k] == null ? '' : String(c[k]), placeholder: ph, style: `width:${w}px`, onchange: setRow(c, k) });
  // d3c/vfdload-fix: seçim ve parametre hücresi ETKİN yöntemden (loadType 'vfd' satırı VFD hesaplanır); DOL seçimi loadType 'vfd'yi de kaldırır
  const setStart = (c) => (e) => { if (setStartMethod(c, e.target.value)) { persist(); render(el); refreshRules(); } };
  const motorTable = rows.map(({ c, key }) => { const sm = startMethodOf(c); return h('tr', { 'data-motor': key },
    td(`${key} ${c.desc || ''}`, false), td(f(c.P, 2)),
    h('td', {}, h('select', { onchange: setStart(c) }, ...Object.entries(MS_METHODS).map(([v, m]) => h('option', { value: v === 'DOL' ? '' : v, selected: sm === v }, m.label)))),
    td(rin(c, 'kst', 44, '7')), td(rin(c, 'slr', 44)),
    h('td', {}, h('select', { onchange: setRow(c, 'kstCode') }, h('option', { value: '' }, '—'), ...Object.keys(CODE_LETTERS).map((l) => h('option', { value: l, selected: c.kstCode === l }, l)))),
    td(rin(c, 'cosst', 44, String(st.cosst))), td(rin(c, 'tst', 40, String(st.tst))),
    td(sm === 'AT' ? rin(c, 'startTap', 40, String(st.atTap)) : sm === 'SS' ? rin(c, 'startLim', 40, String(st.ssLim)) : sm === 'VFD' ? rin(c, 'vfdK', 40, String(st.vfdK)) : '—'),
    td(rin(c, 'tlr', 40))); });
  // ---- sıralı kalkış ----
  const seq = st.sequence;
  const stepRows = seq.steps.map((s, i) => h('tr', {},
    td(h('input', { type: 'number', step: 'any', value: String(s.t), style: 'width:52px', onchange: (e) => { const v = girilen(e.target, s.t, H.toast); if (v != null) { s.t = Math.max(0, v); rerender(); } } })),
    h('td', {}, ...rows.map(({ key }) => h('label', { class: 'chk', style: 'margin-right:6px' }, h('input', { type: 'checkbox', checked: s.motors.includes(key), onchange: (e) => { if (e.target.checked) s.motors.push(key); else s.motors.splice(s.motors.indexOf(key), 1); rerender(); } }), key))),
    h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: () => { seq.steps.splice(i, 1); rerender(); } }, t('Sil')))));
  const kids = [
    h('div', { class: 'row', style: 'gap:6px;margin-bottom:6px;flex-wrap:wrap' },
      h('button', { class: 'btn small primary', type: 'button', onclick: () => { memo = { lf: null, key: null, val: null }; render(el); } }, t('Yeniden hesapla')),
      h('button', { class: 'btn small', type: 'button', onclick: () => exportCsv().catch((e) => H.toast(e.message, true)) }, t('CSV')),
      h('button', { class: 'btn small', type: 'button', onclick: () => { Object.assign(st, normalizeMsSettings({ ...MS_DEFAULTS, sequence: st.sequence })); rerender(); } }, t('Varsayılanlar')),
      // Dalga 3B motordyn: dinamik hızlanma ve flicker sekmeleri (src/ext/motordyn.js)
      h('button', { class: 'btn small', type: 'button', title: t('Hızlanma zaman serisi (DINAMIKKALKIS)'), onclick: () => H.editor?.run?.('motordyn') }, t('Dinamik kalkış')),
      h('button', { class: 'btn small', type: 'button', title: 'Pst / Plt (FLICKER)', onclick: () => H.editor?.run?.('flicker') }, 'Flicker')),
    title(t('Ayarlar')), g,
    genRows.length ? tbl([t('Jeneratör'), 'Sr kVA', 'x′d %', 'R/x′d'], genRows) : null,
    title(t('Motorlar (pano cetveli satırı)')),
    motorTable.length ? tbl([t('Devre'), 'Pn kW', t('Yöntem'), 'kst', 'sLR kVA/kW', t('Kod'), 'cos φst', 'tst s', 'a / k', 'T_LR/Tn'], motorTable) : h('div', { class: 'muted' }, t('Motor devresi yok (devre türü "Motor").')),
    title(t('Sıralı kalkış')),
    h('div', {}, chk(seq, 'on', t('Sıralı kalkış senaryosunu hesapla')), ' ', chk(seq, 'unlistedOff', t('Adımlarda olmayan motorlar kapalı'))),
    stepRows.length ? tbl(['t s', t('Kalkan motorlar'), ''], stepRows) : null,
    h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: () => { const t0 = seq.steps.length ? seq.steps[seq.steps.length - 1].t + st.tst : 0; seq.steps.push({ t: t0, motors: [] });
 seq.on = true; rerender(); } }, t('+ Adım'))),
  ];
  if (err) kids.push(h('div', { class: 'bad' }, t('Hesap hatası: {message}', { message: err.message })));
  if (R) kids.push(...resultNodes(R, { h, f, tbl, td, title }));
  kids.push(h('p', { class: 'note' }, NOTE()));
  el.replaceChildren(...kids.filter(Boolean));
  watch(el);
}

function caseRow(c, { h, f, td }) {
  const wm = c.motorsAt.reduce((w, m) => (m.dip != null && (w == null || m.dip > w.dip) ? m : w), null);
  const lo = c.others[0];
  return h('tr', { 'data-case': c.key ?? `t${c.t}` }, td(c.label, false), td(c.starting.join(', ') + (c.still?.length ? ` (+${c.still.join(', ')})` : ''), false),
    td(f(wm?.dip, 1), true, { class: wm && wm.ok === false ? 'bad' : '' }), td(f(wm?.Ust, 1)), td(f(wm?.approx, 1)),
    td(c.worstBus ? `${c.worstBus.name} ${f(c.worstBus.dip, 1)}` : '—', true, { class: c.worstBus && c.worstBus.ok === false ? 'bad' : '' }),
    td(lo ? `${f(lo.dip, 1)}` : '—', true, { class: lo && lo.ok === false ? 'bad' : '' }),
    td(c.sources.map((s) => `${s.name} ${f(s.kVA, 0)}`).join(', '), false),
    td(!c.converged ? t('YAKINSAMADI') : c.ok ? t('uygun') : c.ok === null ? t('Kontrol edilemedi') : t('aşıldı'), false, { class: c.ok === false ? 'bad' : '' }));
}

function resultNodes(R, { h, f, tbl, td, title }) {
  const out = [];
  const st = R.settings;
  out.push(title(t('Sonuç — {mode}', { mode: R.mode?.name || t('normal') })));
  for (const i of R.issues) out.push(h('div', { style: `color:${SEVC[i.severity] || 'inherit'};font-size:11px` }, `${i.severity === 'error' ? '✖' : i.severity === 'warn' ? '⚠' : i.severity === 'unchecked' ? '?' : 'ℹ'} ${i.text}`));
  const head = [t('Durum'), t('Kalkan'), t('Motor ucu çökme %'), 'U %Un', t('Yaklaşık %'), t('En kötü bara %'), t('Diğer yük en büyük %'), t('Kaynak kVA'), t('Sonuç')];
  if (R.cases.length) { out.push(title(t('Her motor tek tek'))); out.push(tbl(head, R.cases.map((c) => caseRow(c, { h, f, td })))); }
  if (R.sequence) {
    out.push(title(t('Sıralı kalkış{exceeded}', { exceeded: R.sequence.ok === true ? '' : R.sequence.ok === false ? t(' — sınır aşıldı') : t(' — kontrol edilemedi') })));
    out.push(tbl(head, R.sequence.steps.map((c) => caseRow(c, { h, f, td }))));
  }
  // en kötü durumun bara tablosu
  const all = [...R.cases, ...(R.sequence?.steps || [])];
  const worst = all.reduce((w, c) => (c.worstBus && (w == null || c.worstBus.dip > w.worstBus.dip) ? c : w), null);
  if (worst) {
    out.push(title(t('Baralar — en kötü durum: {label}', { label: worst.label })));
    out.push(tbl([t('Bara'), t('U önce %'), t('U kalkış %'), t('Çökme %'), 'Sk MVA'], worst.buses.map((b) => h('tr', { 'data-bus': b.id }, td(b.name, false), td(f(b.Upre, 2)), td(f(b.Ust, 2)), td(f(b.dip, 2), true, { class: b.ok === false ? 'bad' : '' }), td(f(b.Sk, 2))))));
  }
  out.push(h('div', { class: 'muted', style: 'font-size:11px' }, t('Eşikler: motor ucu çökme ≤ %{dipMotor}, U ≥ %{uMinMotor} Un; diğer çökme ≤ %{dipOther}, U ≥ %{uMinOther} Un (kullanıcı / yaygın uygulama).', { dipMotor: f(st.dipMotor, 0), uMinMotor: f(st.uMinMotor, 0), dipOther: f(st.dipOther, 0), uMinOther: f(st.uMinOther, 0) })));
  return out;
}

// ---------------- elektrik hesap raporu ----------------
registerReportSection((D, ctx = {}) => {
  const raw = getHost()?.project?.()?.ext?.[KEY];
  if (!raw || raw.report === false) return;
  let r;
  try { r = computeMotorStart({ list: ctx.list, source: ctx.src }); } catch (err) { const msg = tOut('Motor kalkışı hesaplanamadı: {message}', { message: err.message }); D.para(msg, 9); sectionFailed(ctx, msg); return; }
  if (r?.R) { msReport(D, r.R); sectionErrors(ctx, tOut('Motor kalkışı'), r.R.issues, toOut); }
});

/** Rapor bölümü (PdfDoc) — test edilebilir */
export function msReport(D, R) {
  const f = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: 0, maximumFractionDigits: d }));
  const st = R.settings;
  D.heading(tOut('Motor kalkışı (statik) ve gerilim çökmesi'), 2);
  D.kv([
    [tOut('İşletme modu'), R.mode?.name || tOut('normal')],
    [tOut('Yöntem'), tOut('Kalkan motor kilitli rotor empedansıyla (Z_LR = Un²/S_LR, S_LR = kst·Pn/(η·cos φ)); ağ yük akışıyla yeniden çözülür')],
    [tOut('Jeneratör'), R.gen.length ? tOut('geçici reaktans x′d arkasında sabit EMK (kalkış öncesi durumdan)') : tOut('beslemede jeneratör yok')],
    [tOut('Eşikler'), tOut('motor ucu çökme ≤ %{dipMotor}, U ≥ %{uMinMotor} Un; diğer çökme ≤ %{dipOther}, U ≥ %{uMinOther} Un (kullanıcı / yaygın uygulama)', { dipMotor: f(st.dipMotor, 0), uMinMotor: f(st.uMinMotor, 0), dipOther: f(st.dipOther, 0), uMinOther: f(st.uMinOther, 0) })],
  ], 8.5, 40);
  if (R.motors.length) D.table([{ t: tOut('Motor'), w: 30 }, { t: 'Pn kW', w: 9, align: 'right' }, { t: tOut('S giriş kVA'), w: 11, align: 'right' }, { t: 'kst', w: 7, align: 'right' }, { t: 'S_LR kVA', w: 11, align: 'right' }, { t: 'cos φst', w: 9, align: 'right' }, { t: tOut('Yöntem'), w: 23 }],
    R.motors.map((m) => [m.name, f(m.md.Pn, 1), f(m.md.Sin, 1), f(m.md.kst, 2), f(m.md.SLR, 1), f(m.md.cosst, 2), toOut(m.md.methodLabel)]), { pt: 7.3 });
  const rows = [...R.cases, ...(R.sequence?.steps || [])].map((c) => {
    const wm = c.motorsAt.reduce((w, m) => (m.dip != null && (w == null || m.dip > w.dip) ? m : w), null);
    return [c.kind === 'step' ? tOut('Sıralı {label}', { label: c.label }) : c.label, f(wm?.dip, 1), f(wm?.Ust, 1), c.worstBus ? `${c.worstBus.name} ${f(c.worstBus.dip, 1)}` : '—', !c.converged ? tOut('YAKINSAMADI') : c.ok ? tOut('uygun') : c.ok === null ? tOut('Kontrol edilemedi') : tOut('aşıldı')];
  });
  if (rows.length) D.table([{ t: tOut('Durum'), w: 40 }, { t: tOut('Motor çökme %'), w: 13, align: 'right' }, { t: 'U %Un', w: 10, align: 'right' }, { t: tOut('En kötü bara %'), w: 22, align: 'right' }, { t: tOut('Sonuç'), w: 15 }], rows, { pt: 7.3 });
  for (const i of R.issues.filter((x) => x.severity !== 'info')) D.para(`${i.severity === 'error' ? tOut('Hata') : i.severity === 'unchecked' ? tOut('Kontrol edilemedi') : tOut('Uyarı')}: ${toOut(i.text)}`, 7.8);
  D.para(tOut('Kaynaklar: {refs}.', { refs: [REFS.guide, REFS.slr, REFS.gen, REFS.lf].join('; ') }), 7.5, { color: '0.3 0.3 0.35', gap: 0.4 });
}
