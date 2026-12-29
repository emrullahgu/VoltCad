// Dengesiz 3 faz yük akışı arayüzü (DENGESIZAKIS, Dalga 3A unbal1): sağ panelde "Dengesiz akış" sekmesi, CSV, elektrik raporu
// bölümü, kural paketi, sağlayıcı, LISP. Saf mantık: src/net/unbal.js, src/net/linecalc.js, src/net/unbalrun.js · Belge: docs/features/unbal1.md
//   DENGESIZAKIS, DENGESİZAKIŞ, DENGESIZAKIM, UNBALFLOW, UNBALANCEDFLOW     sekmeyi açar ve hesaplar
//   DENGESIZAKISCSV, DENGESİZAKIŞCSV, UNBALFLOWCSV                           sonucu CSV olarak dışa aktarır
// Kalıcılık: etüt ayarları proje eklenti verisinde (project.ext.unbal → .vcad "panels" ve tarayıcı proje kaydı). Yük faz bağlantısı
// ve hat tanımları ağ verisindedir (doc.net.loadConn / doc.net.lines → .vcad docExt.net; src/net/model.js). DXF'e yazılmaz (çizim
// nesnesi üretmez).
import {
  registerCommand, registerAction, registerMenuItem, registerTab, registerReportSection, registerLispInstaller, registerExportItem,
  registerCommitHook, registerUnbalProvider, extData, getHost,
} from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { registerPack, getPack } from '../rules.js';
import { R as RULES_STATE, runCheck as runRuleCheck } from './rules.js';
import { modesOf } from '../net/opmodes.js';
import { resolveBus, normalizeNet, LINE_TYPES, PHASE_CONNS } from '../net/model.js';
import { runUnbalanced } from '../net/unbalrun.js';
import { normalizeUbSettings, unbalCsv, UB_DEFAULTS, UB_RULES, UB_REFS, XF_CONNS } from '../net/unbal.js';
import { computeLoadFlow, lfRead, cableLookup } from './loadflow.js';
import { commitNet } from './netmodel.js';
import { t, tOut, tnOut, numLocale, getOutLang, tc } from '../i18n.js';
import { ayarYaz } from '../karar.js';
import { toOut } from '../i18nout.js';
import { lazyRows, releaseOnLoad, staleMark } from '../ui/studytab.js';
import { sectionFailed, sectionErrors } from '../rules/calcfind.js';

const KEY = 'unbal';
let fallback = null;
let panelEl = null;

/** Salt okunur ayarlar (proje eklenti verisini OLUŞTURMAZ) */
export function ubRead() {
  const P = getHost()?.project?.();
  if (!P) return (fallback ||= normalizeUbSettings({}));
  return normalizeUbSettings(P.ext?.[KEY] || {});
}
/** Proje kapsamlı ayarlar (yerinde saklanan normalize nesne). Yoksa oluşturur — yalnız kullanıcı DENGESIZAKIS'ı açınca */
export function ubState() {
  const P = getHost()?.project?.();
  if (!P) return (fallback ||= normalizeUbSettings({}));
  const raw = extData(KEY, { report: false }); // yeni çalışma: pencereyi açmak rapora bölüm eklemez, kutuyu kullanıcı işaretler
  const n = normalizeUbSettings(raw);
  for (const k of Object.keys(raw)) delete raw[k];
  Object.assign(raw, n);
  return raw;
}
registerExtBlank(KEY, ubState);
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };

// ---------------- hesap (önbellekli) ----------------
let memo = { lf: null, key: null, val: null };
/**
 * Geçerli proje için dengesiz akış.
 * @param {{list?, source?, settings?, mode?}} ctx
 * @returns {{U, M, L}|null}
 */
export function computeUnbal(ctx = {}) {
  const st = normalizeUbSettings(ctx.settings ? { ...ubRead(), ...ctx.settings } : ubRead());
  const mode = ctx.mode ?? st.mode ?? undefined;
  const lf = computeLoadFlow({ list: ctx.list, source: ctx.source, mode: mode ?? undefined });
  if (!lf?.M) return null;
  let key = null;
  try { key = JSON.stringify([st, mode ?? null]); } catch { key = null; }
  if (key && memo.lf === lf && memo.key === key && memo.val) return memo.val;
  const U = runUnbalanced({ M: lf.M, mode: lf.L?.mode, settings: st, lfSettings: lf.L?.settings || lfRead(), lookup: cableLookup, panelRes: lf.res, compare: true, lf: lf.L });
  const val = { U, M: lf.M, L: lf.L };
  if (key) memo = { lf, key, val };
  return val;
}
const forget = () => { memo = { lf: null, key: null, val: null }; };
registerCommitHook(forget);
releaseOnLoad({ key: KEY, panel: () => panelEl, clear: forget, render: (el) => render(el) });
const watch = staleMark(() => [lfRead(), ubRead()]);

// ---------------- ağ verisi yazımı (doc.net, tek geri alma adımı) ----------------
const mdoc = () => getHost()?.modelDoc || getHost()?.doc;
async function commit(mut, label) {
  const N = normalizeNet(mdoc()?.net);
  mut(N);
  try { commitNet(N, label); } catch { const d = mdoc(); if (d) { d.net = normalizeNet(N); d.dirty = true; } }
  memo = { lf: null, key: null, val: null };
}
/** Yük faz bağlantısı (null: pano cetvelindeki faz) */
export function setLoadConn(id, patch) {
  return commit((N) => {
    const cur = { ...(N.loadConn[id] || {}), ...patch };
    for (const k of Object.keys(cur)) if (cur[k] == null || cur[k] === '') delete cur[k];
    if (Object.keys(cur).length) N.loadConn[id] = cur; else delete N.loadConn[id];
  }, t('Yük faz bağlantısı'));
}
/** Hat tanımı (null: sil) */
export function setLineSpec(id, spec) {
  return commit((N) => { if (spec && Object.keys(spec).length) N.lines[id] = spec; else delete N.lines[id]; }, t('Hat tanımı'));
}

// ---------------- kayıtlar ----------------
registerCommand(['DENGESIZAKIS', 'DENGESİZAKIŞ', 'DENGESIZAKIŞ', 'DENGESIZAKIM', 'DENGESİZAKIM', 'UNBALFLOW', 'UNBALANCEDFLOW'], 'unbalflow');
registerCommand(['DENGESIZAKISCSV', 'DENGESİZAKIŞCSV', 'UNBALFLOWCSV'], 'unbalflowcsv');
registerAction('unbalflow', () => { ubState(); showTab(); });
registerAction('unbalflowcsv', () => { exportCsv().catch((err) => getHost()?.toast?.(t('Dengesiz akış CSV: {message}', { message: err.message }), true)); });
registerMenuItem({ label: t('Dengesiz 3 faz yük akışı (faz gerilimi, nötr akımı, VUF) — DENGESIZAKIS'), kbd: 'DENGESIZAKIS', run: () => getHost().editor.run('unbalflow') });
registerExportItem({ label: t('Dengesiz akış sonuçları (CSV)…'), kbd: 'DENGESIZAKISCSV', run: () => getHost().editor.run('unbalflowcsv') });
registerTab({ key: KEY, label: t('Dengesiz akış'), render: (el) => { panelEl = el; try { render(el); } catch (err) { console.warn('Dengesiz akış sekmesi', err); } } });
registerUnbalProvider((opts = {}) => {
  if (!getHost()?.project?.()) return null;
  return computeUnbal({ mode: opts.mode, settings: opts.settings })?.U || null;
});
// LISP: (vc:unbal-vuf "ADP") → VUF [%] · (vc:unbal-bus "ADP") → (Ua Ub Uc) V · (vc:unbal-in "B:ADP/→TP-1") → nötr akımı [A]
registerLispInstaller((lisp) => {
  if (typeof lisp?.def !== 'function') return;
  const node = ([a]) => { const r = computeUnbal(); const k = r && resolveBus(r.M, String(a ?? '')); return k ? r.U.S?.nodes.get(k) : null; };
  lisp.def('VC:UNBAL-VUF', (args) => { const n = node(args); return n?.energized ? n.vuf : null; });
  lisp.def('VC:UNBAL-BUS', (args) => { const n = node(args); return n?.energized ? n.mag.map((x) => x ?? 0) : null; });
  lisp.def('VC:UNBAL-IN', ([b]) => { const x = computeUnbal()?.U?.S?.branches.get(String(b ?? '')); return x && !x.deenergized ? x.In : null; });
});

function showTab() {
  const b = typeof document !== 'undefined' && document.querySelector?.(`.tab[data-tab="x-${KEY}"]`);
  if (b) b.click(); else if (panelEl) render(panelEl);
}

export async function exportCsv() {
  const H = getHost();
  const r = computeUnbal();
  if (!r?.U?.S) { H.toast(t('Dengesiz akış hesaplanamadı'), true); return; }
  const name = String(H.app?.fileName || 'proje').replace(/\.[^.]+$/, '');
  await H.saveBlob(`${name}_dengesizakis.csv`, unbalCsv(r.U), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
}

// ---------------- kural paketi ----------------
const ctxCache = new WeakMap();
/** Kural bağlamı için sonuç: yalnız kullanıcı etüdü açmışsa (project.ext.unbal var) */
function resultsFor(ctx) {
  if (!ctx || typeof ctx !== 'object') return null;
  if (ctxCache.has(ctx)) return ctxCache.get(ctx);
  let r = null;
  const P = getHost()?.project?.();
  if (P?.ext?.[KEY]) { try { r = computeUnbal({ list: ctx.project?.list, source: ctx.project?.source })?.U || null; } catch (err) { r = { issues: [], error: err }; } }
  ctxCache.set(ctx, r);
  return r;
}
/** Etüt bulgusu → kural bulgusu (pano / devre başvurusuyla) */
export function issueToFinding(i) {
  const id0 = typeof i.ids?.[0] === 'string' ? i.ids[0] : '';
  let refs = {};
  if (id0.startsWith('P:')) refs = { panel: id0.slice(2) };
  else if (id0.startsWith('C:')) { const [p, c] = id0.slice(2).split('/'); refs = { panel: p, circuit: c ?? null }; }
  else if (id0.startsWith('B:')) { const s = id0.slice(2); const j = s.indexOf('/'); refs = j > 0 ? (s[j + 1] === '→' ? { panel: s.slice(j + 2) } : { panel: s.slice(0, j), circuit: s.slice(j + 1) }) : {}; }
  return { message: i.text, key: `${i.code}|${i.ids?.join(',') ?? ''}`, refs, data: { code: i.code } };
}
const byCodes = (codes) => (tt, ctx) => {
  const r = resultsFor(ctx);
  if (r?.error) throw r.error;
  return r ? r.issues.filter((i) => codes.includes(i.code)).map(issueToFinding) : null;
};
export const PACK = {
  id: 'unbal', name: t('Dengesiz 3 faz yük akışı'), version: '1', source: 'unbal',
  desc: t('Faz gerilimleri, gerilim dengesizliği (VUF = |V2|/|V1|), nötr akımı, topoloji ve veri kabulleri (DENGESIZAKIS). Eşikler kullanıcı parametresidir.'),
  rules: [
    { code: 'UB.VUF', scope: 'project', severity: 'warning', title: t('Gerilim dengesizliği sınırı aşıldı'), clause: t('IEC 61000-4-30 (tanım); EN 50160:2010 §4.2.5 (AG, bilgi amaçlı %2)'), fixCmd: 'DENGESIZAKIS', check: byCodes(UB_RULES['UB.VUF']) },
    { code: 'UB.GERILIM', scope: 'project', severity: 'warning', title: t('Faz gerilimi bant dışında (dengesiz yük / nötr kayması)'), clause: t('eşik: kullanıcı'), fixCmd: 'DENGESIZAKIS', check: byCodes(UB_RULES['UB.GERILIM']) },
    { code: 'UB.NOTR', scope: 'project', severity: 'info', title: t('Yüksek nötr akımı'), clause: t('eşik: kullanıcı; nötr kesiti IEC 60364-5-52 524'), fixCmd: 'DENGESIZAKIS', check: byCodes(UB_RULES['UB.NOTR']) },
    { code: 'UB.YAKINSAMA', scope: 'project', severity: 'error', title: t('Dengesiz yük akışı yakınsamadı'), fixCmd: 'DENGESIZAKIS', check: byCodes(UB_RULES['UB.YAKINSAMA']) },
    { code: 'UB.TOPOLOJI', scope: 'project', severity: 'error', title: t('Radyal olmayan ağ / çok kaynak / ters trafo (dengesiz akışın kapsamı dışı)'), fixCmd: 'DENGESIZAKIS', check: byCodes(UB_RULES['UB.TOPOLOJI']) },
    { code: 'UB.EKSIK', scope: 'project', severity: 'unchecked', title: t('Gerilim dengesizliği kontrol edilemedi: dal ya da yük verisi eksik'), fixCmd: 'DENGESIZAKIS', check: byCodes(UB_RULES['UB.EKSIK']) },
    { code: 'UB.VERI', scope: 'project', severity: 'info', title: t('Faz bağlantısı / hat tanımı veri sorunları'), fixCmd: 'DENGESIZAKIS', check: byCodes(UB_RULES['UB.VERI']) },
  ],
};
if (!getPack(PACK.id)) registerPack(PACK);
function refreshRules() { try { if (RULES_STATE?.everRun) runRuleCheck({ quiet: true }); } catch (err) { console.warn('Kural denetimi', err); } }

// ---------------- sekme ----------------
const SEVC = { error: 'var(--danger)', warn: 'var(--warn)', info: 'var(--muted)', unchecked: 'var(--unchecked)' };
const NOTE = t('Radyal ağ abc faz koordinatlarında ileri-geri süpürmeyle çözülür. Hat tanımı verilmeyen dallar mevcut yük akışıyla aynı modeldedir (faz ve nötr kablo R/X; nötr iletkeni ayrı modellenir, karşılıklı endüktans yoktur) — dengeli yükte iki hesap aynı sonucu verir. Havai hat geometrisi ve eş merkezli nötrlü kablo değiştirilmiş Carson denklemleri + Kron indirgemesiyle (nötr her iki uçta topraklı), simetrili bileşen verisi tam çaprazlanmış hat kabulüyle faz matrisine çevrilir. VUF = |V2|/|V1| faz-faz gerilimlerinden hesaplanır. Gözlü ağ, birden fazla paralel kaynak ve otomatik kademe ayarı hesaplanmaz. Sonuçlar tasarım kontrolüdür; ölçüm ve şebeke işletmecisi verisi esastır.');

export function render(el) {
  const H = getHost();
  if (!H?.h) return;
  const { h, fmt } = H;
  const st = ubState();
  const f = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : fmt(v, d));
  const rerender = () => { persist(); memo = { lf: null, key: null, val: null }; refreshRules(); render(el); };
  const numIn = (o, k, a = {}) => h('input', { type: 'number', step: 'any', value: o[k] == null ? '' : String(o[k]), style: 'width:70px', ...a, onchange: (e) => { if (ayarYaz(e.target, st, o, k, normalizeUbSettings, H.toast)) rerender(); } });
  const selIn = (o, k, opts, a = {}) => h('select', { ...a, onchange: (e) => { const v = e.target.value; o[k] = v === '' ? null : v; rerender(); } }, ...opts.map(([v, l]) => h('option', { value: v == null ? '' : String(v), selected: String(o[k] ?? '') === String(v ?? '') }, l)));
  const title = (tt) => h('div', { class: 'section-title', style: 'margin:10px 0 4px;font-weight:700' }, tt);
  let r = null, err = null;
  try { r = computeUnbal(); } catch (e) { err = e; console.warn('Dengesiz akış', e); }
  const M = r?.M, U = r?.U;
  const g = h('div', { class: 'prop-grid', style: 'grid-template-columns:minmax(110px,45%) 1fr' });
  const add = (l, e, tip = null) => g.append(h('label', { title: tip }, l), e);
  const modes = M ? modesOf(M, { all: true }) : [];
  add(t('İşletme modu'), selIn(st, 'mode', [[null, t('Yük akışının modu')], ...modes.filter((m) => !m.implicit).map((m) => [m.id, m.name])]));
  add(t('VUF sınırı [%]'), numIn(st, 'vufMax'), t('Başlangıç %2: EN 50160 AG bilgi değeri; kullanıcı değiştirebilir'));
  add(t('Faz gerilim bandı [%]'), h('span', {}, numIn(st, 'Umin', { style: 'width:55px' }), ' … ', numIn(st, 'Umax', { style: 'width:55px' })));
  add(t('Nötr akımı uyarısı [% Imax]'), numIn(st, 'inRatio'));
  add(t('Frekans [Hz]'), numIn(st, 'f'), t('Carson denklemleri için'));
  g.append(h('div', { style: 'grid-column:1/-1' }, h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: st.report !== false, onchange: (e) => { st.report = e.target.checked; rerender(); } }), t('Elektrik hesap raporuna ekle'))));
  const kids = [
    h('div', { class: 'row', style: 'gap:6px;margin-bottom:6px' },
      h('button', { class: 'btn small primary', type: 'button', onclick: () => { memo = { lf: null, key: null, val: null }; render(el); } }, t('Yeniden hesapla')),
      h('button', { class: 'btn small', type: 'button', onclick: () => exportCsv().catch((e) => H.toast(e.message, true)) }, 'CSV'),
      h('button', { class: 'btn small', type: 'button', onclick: () => { Object.assign(st, normalizeUbSettings({ ...UB_DEFAULTS })); rerender(); } }, t('Varsayılanlar'))),
    title(t('Ayarlar')), g,
  ];
  if (err) kids.push(h('div', { class: 'bad' }, t('Hesap hatası: {message}', { message: err.message })));
  if (U?.S) kids.push(...resultNodes(U, M, { h, f }));
  else if (U) for (const i of U.issues) kids.push(h('div', { style: `color:${SEVC[i.severity] || 'inherit'}` }, i.text));
  if (M) kids.push(...editNodes(M, { h, rerender: () => render(el) }));
  kids.push(h('p', { class: 'note' }, NOTE));
  el.replaceChildren(...kids.filter(Boolean));
  watch(el);
}

/** VUF hücresi; empedansı bilinmeyen daldan beslenen barada değer kesin değildir */
const vufCell = (n, f, T) => f(n.vuf, 2) + (n.missing?.length ? ` (${T('kontrol edilemedi')})` : '');
function resultNodes(U, M, { h, f }) {
  const out = [];
  const S = U.S, tt = S.totals;
  const title = (x) => h('div', { class: 'section-title', style: 'margin:10px 0 4px;font-weight:700' }, x);
  const tbl = (head, items, row) => { const L = lazyRows(h, items, row); return h('div', { style: 'overflow:auto;max-height:34vh', onscroll: L.scroll }, h('table', { class: 'count-table', style: 'font-size:11px' },
    h('thead', {}, h('tr', {}, ...head.map((x) => h('th', {}, x)))), L.body)); };
  const td = (v, right = true) => h('td', { style: right ? 'text-align:right' : '' }, v);
  out.push(title(t('Sonuç — {name}', { name: U.mode?.name || t('normal') })));
  out.push(h('div', {}, S.converged ? t('Yakınsadı: {iterations} iterasyon', { iterations: S.iterations }) : h('span', { class: 'bad' }, t('Yakınsamadı')),
    t('  ·  Pyük = {Pload} kW, Qyük = {Qload} kvar  ·  kaynak P = {Psrc} kW  ·  kayıp {Ploss} kW', { Pload: f(tt.Pload, 2), Qload: f(tt.Qload, 2), Psrc: f(tt.Psrc, 2), Ploss: f(tt.Ploss, 3) }),
    U.compare ? t('  ·  mevcut yük akışıyla en büyük fark %{maxDiffPu}', { maxDiffPu: f(U.compare.maxDiffPu * 100, 4) }) : ''));
  for (const i of U.issues) out.push(h('div', { style: `color:${SEVC[i.severity] || 'inherit'};font-size:11px` }, `${i.severity === 'error' ? '✖' : i.severity === 'warn' ? '⚠' : i.severity === 'unchecked' ? '?' : 'ℹ'} ${i.text}`));
  const buses = [...S.nodes.values()].filter((n) => M.nodes.get(n.id)?.kind !== 'load');
  out.push(title(t('Düğüm gerilimleri (faz-nötr)')));
  out.push(tbl([t('Düğüm'), 'Ua V ∠°', 'Ub V ∠°', 'Uc V ∠°', 'pu (a / b / c)', 'VUF %', 'V0 V', 'Vn V'], buses, (n) => (n.energized
    ? h('tr', { 'data-node': n.id }, td(n.name, false), ...[0, 1, 2].map((i) => td(n.mag[i] == null ? '—' : `${f(n.mag[i], 1)} ∠${f(n.ang[i], 1)}`)), td(n.pu.map((x) => f(x, 3)).join(' / ')), td(vufCell(n, f, t)), td(f(n.seq?.V0, 1)), td(f(n.VnMag, 2)))
    : h('tr', {}, td(n.name, false), h('td', { colspan: 7, class: 'muted' }, t('enerjisiz'))))));
  const brs = [...S.branches.values()].filter((b) => !b.deenergized);
  out.push(title(t('Dallar — faz ve nötr akımları')));
  out.push(tbl([t('Dal'), t('Tür'), 'Ia / Ib / Ic A', 'IN A', '|ΣI| A', 'P kW', t('Kayıp W')], brs, (b) => h('tr', { 'data-branch': b.id },
    td(b.name, false), td(b.kind === 'xf' ? t('trafo {conn}', { conn: b.meta?.conn || '' }) : b.meta?.lineType || b.kind, false), td(b.mag.map((x) => f(x, 1)).join(' / ')), td(f(b.In, 1)), td(f(b.Ires, 1)), td(f(b.P, 2)), td(f(b.loss.P, 0)))));
  const loads = [...S.loads.values()].filter((l) => !l.fixed);
  out.push(title(t('Yükler')));
  out.push(tbl([t('Yük'), tc('sargı', 'Bağlantı'), t('U en düşük V'), 'pu', 'P kW', 'IN A'], loads, (l) => (l.energized
    ? h('tr', { 'data-load': l.id }, td(`${l.meta?.name || l.id}${l.meta?.desc ? ' ' + l.meta.desc : ''}`, false), td(`${l.conn} ${l.wiring}`, false), td(f(l.Umin, 1)), td(f(l.puMin, 3)), td(f(l.P, 2)), td(f(l.In, 1)))
    : h('tr', {}, td(l.meta?.name || l.id, false), h('td', { colspan: 5, class: 'muted' }, l.skipped ? t('faz yok — çözüme katılmadı') : t('enerjisiz'))))));
  return out;
}

const CONN_LABEL = { abc: t('3 faz (abc)'), a: 'L1-N', b: 'L2-N', c: 'L3-N', ab: 'L1-L2', bc: 'L2-L3', ca: 'L3-L1' };
function editNodes(M, { h, rerender }) {
  const out = [];
  const title = (x) => h('div', { class: 'section-title', style: 'margin:10px 0 4px;font-weight:700' }, x);
  const N = M.net;
  // yük faz bağlantıları
  const loads = [...M.nodes.values()].filter((n) => n.kind === 'load');
  if (loads.length) {
    out.push(title(t('Yük faz bağlantısı (boş: pano cetvelindeki faz)')));
    const L = lazyRows(h, loads, (n) => {
      const ov = N.loadConn[n.id] || {};
      const sel = (k, opts) => h('select', { onchange: (e) => { setLoadConn(n.id, { [k]: e.target.value || null }).then(rerender); } }, ...opts.map(([v, l]) => h('option', { value: v, selected: String(ov[k] ?? '') === v }, l)));
      return h('tr', {}, h('td', {}, `${n.name}${n.desc ? ' ' + n.desc : ''}`), h('td', {}, n.phase || '—'),
        h('td', {}, sel('conn', [['', t('(cetvel)')], ...PHASE_CONNS.map((c) => [c, CONN_LABEL[c]])])),
        h('td', {}, sel('wiring', [['', t('(üçgen eşdeğeri)')], ['D', t('Üçgen (D)')], ['Y', t('Yıldız (Y, nötr akımı)')]])));
    });
    out.push(h('div', { style: 'overflow:auto;max-height:24vh', onscroll: L.scroll }, h('table', { class: 'count-table', style: 'font-size:11px' },
      h('thead', {}, h('tr', {}, h('th', {}, t('Devre')), h('th', {}, t('Cetvel')), h('th', {}, tc('sargı', 'Bağlantı')), h('th', {}, t('3F sargı')))),
      L.body)));
  }
  // hat tanımları
  const brs = [...M.branches.values()].filter((b) => b.kind !== 'coupling');
  out.push(title(t('Hat tanımı (boş: kablo R/X)')));
  const lineRows = (b) => {
    const sp = JSON.parse(JSON.stringify(N.lines[b.id] || {}));
    const save = () => setLineSpec(b.id, sp).then(rerender);
    const nIn = (o, k, w = 52) => h('input', { type: 'number', step: 'any', style: `width:${w}px`, value: o[k] == null ? '' : String(o[k]), onchange: (e) => { if (e.target.value === '') delete o[k]; else o[k] = +e.target.value; save(); } });
    const sIn = (o, k, opts) => h('select', { onchange: (e) => { if (e.target.value) o[k] = e.target.value; else delete o[k]; save(); } }, ...opts.map(([v, l]) => h('option', { value: v, selected: String(o[k] ?? '') === v }, l)));
    const xfChk = h('label', { class: 'chk', title: t('Dalı transformatör olarak modelle (YG ucu: üst bara)') }, h('input', { type: 'checkbox', checked: !!sp.xf, onchange: (e) => { if (e.target.checked) sp.xf = { conn: 'Dyn11', Sn: 630, uk: 6 }; else delete sp.xf; save(); } }), t('trafo'));
    const rows = [h('tr', { 'data-line': b.id }, h('td', {}, b.id),
      h('td', {}, sIn(sp, 'phases', [['', 'abc'], ['ab', 'ab'], ['bc', 'bc'], ['ac', 'ac'], ['a', 'a'], ['b', 'b'], ['c', 'c']])),
      h('td', {}, sIn(sp, 'type', [['', LINE_TYPES.cable], ...Object.entries(LINE_TYPES).filter(([k]) => k !== 'cable')])),
      h('td', {}, nIn(sp, 'L')), h('td', {}, nIn(sp, 'R1')), h('td', {}, nIn(sp, 'X1')), h('td', {}, nIn(sp, 'R0')), h('td', {}, nIn(sp, 'X0')),
      h('td', { title: t('Açık nötr (4×4) yalnız tek nötr iletkenli havai hat geometrisinde kurulur') }, sIn(sp, 'neutral', [['', t('topraklı (Kron)')], ...(sp.type === 'geometry' ? [['open', t('açık nötr (4×4)')]] : [])])), h('td', {}, xfChk))];
    if (sp.type === 'geometry' || sp.type === 'cn' || sp.type === 'matrix') {
      const field = sp.type === 'geometry' ? 'geom' : sp.type === 'cn' ? 'cn' : 'Z';
      const ta = h('textarea', { rows: 3, style: 'width:100%;font:11px monospace', placeholder: JSON_HINT[sp.type] }, sp[field] == null ? '' : JSON.stringify(sp[field]));
      const apply = h('button', { class: 'btn small', type: 'button', onclick: () => { try { sp[field] = JSON.parse(ta.value); save(); } catch (e) { getHost()?.toast?.(t('Geçersiz JSON: {message}', { message: e.message }), true); } } }, t('Uygula'));
      rows.push(h('tr', {}, h('td', { colspan: 9 }, ta), h('td', {}, apply)));
    }
    if (sp.xf) {
      rows.push(h('tr', {}, h('td', {}, '  ' + t('trafo')), h('td', { colspan: 9 },
        sIn(sp.xf, 'conn', Object.entries(XF_CONNS)), ' Sn kVA ', nIn(sp.xf, 'Sn', 60), ' uk % ', nIn(sp.xf, 'uk', 45), ' Pk kW ', nIn(sp.xf, 'Pk', 50),
        ' Uh V ', nIn(sp.xf, 'Uh', 60), ' Ul V ', nIn(sp.xf, 'Ul', 50), ` ${t('kademe')} % `, nIn(sp.xf, 'tapPct', 45))));
    }
    return rows;
  };
  const L = lazyRows(h, brs, lineRows);
  out.push(h('div', { style: 'overflow:auto;max-height:28vh', onscroll: L.scroll }, h('table', { class: 'count-table', style: 'font-size:11px' },
    h('thead', {}, h('tr', {}, ...[t('Dal'), t('Fazlar'), t('Model'), 'L m', 'R1', 'X1', 'R0', 'X0 Ω/km', t('Nötr'), ''].map((x) => h('th', {}, x)))),
    L.body)));
  return out;
}

/** JSON biçim ipuçları (KURGUSAL örnek değerler; metre, Ω/km) */
const JSON_HINT = {
  geometry: '{"phases":[{"ph":"a","x":0,"y":9,"gmr":0.0065,"r":0.306,"d":0.018},…],"neutrals":[{"x":0.4,"y":8,"gmr":0.0035,"r":0.6,"d":0.014}],"rho":100}  ' + t('(kurgusal örnek)'),
  cn: '{"cables":[{"ph":"a","x":0,"y":1},…],"phase":{"gmr":0.0052,"r":0.125,"d":0.0144},"strand":{"gmr":0.0006,"r":9.2,"d":0.0016,"k":13},"dod":0.033}  ' + t('(kurgusal örnek)'),
  matrix: '[[{"re":0.3,"im":0.6},{"re":0.1,"im":0.3},{"re":0.1,"im":0.25}],[…],[…]]  Ω/km ' + t('(kurgusal örnek)'),
};

// ---------------- elektrik hesap raporu ----------------
registerReportSection((D, ctx = {}) => {
  const raw = getHost()?.project?.()?.ext?.[KEY];
  if (!raw || raw.report === false) return;
  let r;
  try { r = computeUnbal({ list: ctx.list, source: ctx.src }); } catch (err) { const msg = tOut('Dengesiz akış hesaplanamadı: {message}', { message: err.message }); D.para(msg, 9); sectionFailed(ctx, msg); return; }
  if (r?.U?.S) { ubReport(D, r.U, r.M); sectionErrors(ctx, tOut('Dengesiz akış'), r.U.issues, toOut); }
});

/** Rapor bölümü (PdfDoc) — test edilebilir */
export function ubReport(D, U, M) {
  const f = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: 0, maximumFractionDigits: d }));
  const S = U.S, tt = S.totals;
  D.heading(tOut('Dengesiz 3 faz yük akışı (abc) — faz gerilimleri, nötr akımı, gerilim dengesizliği'), 2);
  D.kv([
    [tOut('İşletme modu'), U.mode?.name || tOut('normal')],
    [tOut('Yöntem'), tOut('İleri-geri süpürme, abc faz koordinatları; hat: kablo R/X ya da Carson + Kron')],
    [tOut('Yakınsama'), S.converged ? tnOut('{n} iterasyon', S.iterations) : tOut('YAKINSAMADI')],
    [tOut('Eşikler'), tOut('VUF ≤ %{vuf}, faz gerilimi %{min}–%{max}', { vuf: f(U.settings.vufMax, 1), min: f(U.settings.Umin, 0), max: f(U.settings.Umax, 0) })],
    [tOut('Toplamlar'), tOut('Pyük {Pload} kW, Qyük {Qload} kvar; kaynak P {Psrc} kW; kayıp {Ploss} kW', { Pload: f(tt.Pload, 2), Qload: f(tt.Qload, 2), Psrc: f(tt.Psrc, 2), Ploss: f(tt.Ploss, 3) })],
  ], 8.5, 40);
  const buses = [...S.nodes.values()].filter((n) => n.energized && M.nodes.get(n.id)?.kind === 'bus');
  D.table([{ t: tOut('Bara'), w: 26 }, { t: 'Ua V', w: 12, align: 'right' }, { t: 'Ub V', w: 12, align: 'right' }, { t: 'Uc V', w: 12, align: 'right' }, { t: 'VUF %', w: 12, align: 'right' }, { t: 'Vn V', w: 12, align: 'right' }],
    buses.map((n) => [n.name, f(n.mag[0], 1), f(n.mag[1], 1), f(n.mag[2], 1), vufCell(n, f, tOut), f(n.VnMag, 2)]), { pt: 7.5 });
  const brs = [...S.branches.values()].filter((b) => !b.deenergized).sort((a, b) => (b.In ?? 0) - (a.In ?? 0));
  if (brs.length) D.table([{ t: tOut('Dal'), w: 34 }, { t: 'Ia/Ib/Ic A', w: 26, align: 'right' }, { t: 'IN A', w: 12, align: 'right' }, { t: 'P kW', w: 12, align: 'right' }],
    brs.map((b) => [b.name, b.mag.map((x) => f(x, 1)).join(' / '), f(b.In, 1), f(b.P, 2)]), { pt: 7.2 });
  for (const i of U.issues.filter((x) => x.severity !== 'info')) D.para(i.severity === 'error' ? tOut('Hata: {v}', { v: toOut(i.text) }) : i.severity === 'unchecked' ? `${tOut('Kontrol edilemedi')}: ${toOut(i.text)}` : tOut('Uyarı: {v}', { v: toOut(i.text) }), 7.8);
  D.para(tOut('Kaynaklar: {v}.', { v: `${UB_REFS.method}; ${UB_REFS.carson}; ${UB_REFS.vuf}` }), 7.5, { color: '0.3 0.3 0.35', gap: 0.4 });
}
