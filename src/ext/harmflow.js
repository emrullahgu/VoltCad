// Ağ çapında harmonik yük akışı arayüzü (HARMONIKAG): sağ panelde "Harmonik ağ" sekmesi (spektrum ataması, filtreler, emisyon,
// sonuçlar, frekans taraması, filtre araması), CSV, elektrik raporu bölümü, kural paketi "harmflow" ve sonraki birimlere sağlayıcı.
// Saf mantık: src/net/harmflow.js, src/net/filters.js, src/net/harmlimits.js, src/net/harmreport.js, src/rules/harmflow.js
// Belge: docs/features/harmflow.md
//   HARMONIKAG, HARMONİKAĞ, HARMONIKAĞ, HARMFLOW, HARMONICFLOW   sekmeyi açar ve hesaplar
//   HARMONIKAGCSV, HARMFLOWCSV                                    sonucu CSV olarak dışa aktarır
// Kalıcılık: ayarlar proje eklenti verisinde (project.ext.harmflow → .vcad ve tarayıcı proje kaydı). Çizim nesnesi üretmez
// (DXF'e yazılmaz). Ağ verisi doc.net'tedir (ISLETMEMODU / AGMODELI); kompanzasyon kademeleri YUKAKISI'dan alınabilir.
import {
  registerCommand, registerAction, registerMenuItem, registerTab, registerReportSection, registerExportItem, registerCommitHook,
  registerHarmonicSource, registerHarmFlowProvider, getHarmonics, extData, getHost,
} from '../ext-api.js';
import { buildNetGraph } from '../netgraph.js';
import { buildNetModel } from '../net/model.js';
import { modesOf } from '../net/opmodes.js';
import {
  runHarmonicStudy, normalizeHfSettings, flowProfiles, BUILTIN_SPECTRA, LAWS, SKIN, TRIPLEN, HF_DEFAULTS,
} from '../net/harmflow.js';
import { designFilter, setFilterType, FILTER_TYPES, DETUNED_P, TUNED_HN } from '../net/filters.js';
import { BUILTIN_LIMITS } from '../net/harmlimits.js';
import { harmflowCsv, harmflowReport, scanSvg, HF_ASSUMPTIONS, fmt as fmtTR } from '../net/harmreport.js';
import { HFLOW_PACK, setHarmflowStudyProvider } from '../rules/harmflow.js';
import { registerPack, getPack } from '../rules.js';
import { parseSpectrumCsv } from '../harmonics.js';
import { computeProject, KINDS } from '../panel.js';
import { computeLoadFlow, lfRead, cableLookup } from './loadflow.js';
import { sharedSolver } from '../net/solver.js';
import { calcInputChanged } from './findings.js';

const KEY = 'harmflow';
/** İşçi yoksa satır içi yedek için 'harm', 'harmscan', 'harmfilter' işlemlerini kaydeder (tembel; çözücü parçasıyla yüklenir) */
const ensureOps = () => import('../net/harmops.js');
let fallback = null;
let panelEl = null;
let busy = false;
let lastScan = null; // {key, scan}
let lastSearch = null;

// kural paketi (KURALDENETIM / MESAJLAR)
if (!getPack(HFLOW_PACK.id)) registerPack({ ...HFLOW_PACK, builtin: true });

/** Salt okunur ayarlar (proje verisini oluşturmaz) */
export function hfRead() {
  const P = getHost()?.project?.();
  if (!P) return (fallback ||= normalizeHfSettings({}));
  return normalizeHfSettings(P.ext?.[KEY] || {});
}
/** Proje kapsamlı ayarlar (yerinde saklanan nesne). Yoksa oluşturur — yalnız kullanıcı HARMONIKAG'ı açınca */
export function hfState() {
  const P = getHost()?.project?.();
  if (!P) return (fallback ||= normalizeHfSettings({}));
  const raw = extData(KEY, {});
  const n = normalizeHfSettings(raw);
  for (const k of Object.keys(raw)) delete raw[k];
  Object.assign(raw, n);
  return raw;
}
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } calcInputChanged(); }, 300); };

// ---------------- hesap (önbellekli) ----------------
let memo = { key: null, val: null };
/** HARMONIK (tek PCC) profilleri: anahtarı ağ yük kimliğine eşit olanlar 'ext' spektrumu olur */
function extProfiles() {
  const m = new Map();
  try { for (const p of getHarmonics()) if (p.source !== KEY && p.spectrum && /^C:/.test(String(p.key))) m.set(p.key, p); } catch { /* yok say */ }
  return m;
}
/**
 * Geçerli proje + çizim + doc.net için harmonik ağ çalışması.
 * @param {{settings?, mode?, project?, list?, source?, doc?, scan?: boolean}} ctx
 * @returns {{S, M, res}|null}
 */
export function computeHarmFlow(ctx = {}) {
  const H = getHost();
  const P = ctx.project || H?.project?.() || { list: [], source: null };
  const list = ctx.list || P.list || [];
  const source = ctx.source !== undefined ? ctx.source : P.source;
  const mdoc = ctx.doc !== undefined ? ctx.doc : H?.modelDoc || H?.doc || null;
  const st = normalizeHfSettings(ctx.settings ? { ...hfRead(), ...ctx.settings } : hfRead());
  const mode = ctx.mode ?? st.mode;
  let key = null;
  try { key = JSON.stringify([list, source, mdoc?.net ?? null, st, mode, mdoc?.items?.size ?? 0, P.ext?.loadflow ?? null, P.ext?.demand ?? null, ctx.scan ?? null]); } catch { key = null; }
  if (key && memo.key === key && memo.val) return memo.val;
  busy = true;
  try {
    const project = { list, source };
    let G;
    try { G = buildNetGraph(mdoc && typeof mdoc.items === 'object' ? mdoc : null, project); } catch { G = buildNetGraph(null, project); }
    const M = buildNetModel({ project, graph: G, net: mdoc?.net ?? null });
    let res = null;
    try { res = computeProject(list, source); } catch { res = null; }
    const lfs = lfRead();
    let lf = false;
    if (st.useLf || st.useLfComp) { try { lf = computeLoadFlow({ list, source, mode })?.L || null; } catch { lf = null; } }
    const S = runHarmonicStudy({ M, mode, settings: st, lfSettings: lfs, lookup: cableLookup, panelRes: res, lf: lf || false, profiles: extProfiles(), scan: ctx.scan });
    const val = { S, M, res };
    if (key) memo = { key, val };
    return val;
  } finally { busy = false; }
}
registerCommitHook(() => { memo = { key: null, val: null }; });
// kural paketi (KURALDENETIM / MESAJLAR) sekmeyle aynı girdiler ve önbellekle hesaplar: kablo kataloğu (cableLookup),
// HARMONIK 'ext' spektrumları, YUKAKISI sonucu (computeLoadFlow); bağlamlar arasında tek hesap (memo)
setHarmflowStudyProvider((o) => computeHarmFlow({ project: o.project, list: o.list, source: o.source, doc: o.doc, settings: o.settings })?.S || null);

// ---------------- kayıtlar ----------------
registerCommand(['HARMONIKAG', 'HARMONİKAĞ', 'HARMONIKAĞ', 'HARMONİKAG', 'HARMFLOW', 'HARMONICFLOW'], 'harmflow');
registerCommand(['HARMONIKAGCSV', 'HARMONİKAĞCSV', 'HARMFLOWCSV'], 'harmflowcsv');
registerAction('harmflow', () => showTab());
registerAction('harmflowcsv', () => { exportCsv().catch((err) => getHost()?.toast?.(`Harmonik ağ CSV: ${err.message}`, true)); });
registerMenuItem({ label: 'Ağ harmonik akışı, frekans taraması, filtre — HARMONIKAG', kbd: 'HARMONIKAG', run: () => getHost().editor.run('harmflow') });
registerExportItem({ label: 'Ağ harmonik akışı sonuçları (CSV)…', kbd: 'HARMONIKAGCSV', run: () => getHost().editor.run('harmflowcsv') });
registerTab({ key: KEY, label: 'Harmonik ağ', render: (el) => { panelEl = el; try { render(el); } catch (err) { console.warn('Harmonik ağ sekmesi', err); } } });

// sonraki birimler: dal THDi / K / IN (ext-api getHarmonics, anahtar 'hf:<dal>') ve tam çalışma (harmFlowResult)
registerHarmonicSource(() => {
  if (busy || !getHost()?.project?.()?.ext?.[KEY]) return [];
  try { return flowProfiles(computeHarmFlow({ scan: false })?.S); } catch { return []; }
}, KEY);
registerHarmFlowProvider((opts = {}) => {
  if (busy || !getHost()?.project?.()) return null;
  return computeHarmFlow({ mode: opts.mode, settings: opts.settings })?.S || null;
});

function showTab() {
  const b = typeof document !== 'undefined' && document.querySelector?.(`.tab[data-tab="x-${KEY}"]`);
  if (b) b.click(); else if (panelEl) render(panelEl);
}

export async function exportCsv() {
  const H = getHost();
  const r = computeHarmFlow();
  if (!r?.S) { H.toast('Harmonik ağ çalışması hesaplanamadı', true); return; }
  const name = String(H.app?.fileName || 'proje').replace(/\.[^.]+$/, '');
  await H.saveBlob(`${name}_harmonikag.csv`, harmflowCsv(r.S), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
}

// ---------------- rapor ----------------
registerReportSection((D, ctx = {}) => {
  const raw = getHost()?.project?.()?.ext?.[KEY];
  if (!raw || raw.report === false) return;
  let r;
  try { r = computeHarmFlow({ list: ctx.list, source: ctx.src }); } catch (err) { D.para(`Ağ harmonik çalışması hesaplanamadı: ${err.message}`, 9); return; }
  if (r?.S) harmflowReport(D, r.S);
});

// ---------------- sekme ----------------
const SEVC = { error: 'var(--danger)', warn: '#c98a00', info: 'var(--muted)' };
const NOTE = 'Ağ harmonik akışı akım enjeksiyonu yöntemiyle her harmonik mertebesi için ayrı çözülür (seyrek karmaşık LU). Yük spektrumları '
  + 'üretici / ölçüm verisi olmalıdır; ideal 6/12 darbeli spektrum teoridir. Sınır profilleri data/regs/harmonic-limits altındadır ve '
  + 'doğrulanmalıdır. Sonuçlar tasarım tahminidir; IEEE 519 uygunluğu PCC\'de ölçümle değerlendirilir.';

function svgNode(str) {
  const d = new DOMParser().parseFromString(str, 'image/svg+xml');
  return document.importNode(d.documentElement, true);
}
const themeOf = () => (typeof document !== 'undefined' && document.documentElement?.dataset?.theme === 'light' ? 'light' : 'dark');

export function render(el) {
  const H = getHost();
  if (!H?.h) return;
  const { h } = H;
  const st = hfState();
  const f = (v, d = 2) => fmtTR(v, d);
  const rerender = () => { persist(); render(el); };
  const numIn = (o, k, a = {}) => h('input', { type: 'number', step: 'any', value: o[k] === '' || o[k] == null ? '' : String(o[k]), style: 'width:72px', ...a, onchange: (e) => { o[k] = e.target.value === '' ? null : +e.target.value; rerender(); } });
  const txtIn = (o, k, a = {}) => h('input', { type: 'text', value: o[k] ?? '', style: 'width:110px', ...a, onchange: (e) => { o[k] = e.target.value; rerender(); } });
  const selIn = (o, k, opts, a = {}) => h('select', { ...a, onchange: (e) => { const v = e.target.value; o[k] = v === '' ? null : v; rerender(); } }, ...opts.map(([v, l]) => h('option', { value: v == null ? '' : String(v), selected: String(o[k] ?? '') === String(v ?? '') }, l)));
  const chk = (o, k, label) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!o[k], onchange: (e) => { o[k] = e.target.checked; rerender(); } }), label);
  const title = (t) => h('div', { class: 'section-title', style: 'margin:10px 0 4px;font-weight:700' }, t);
  const tbl = (head, rows) => h('div', { style: 'overflow:auto;max-height:34vh' }, h('table', { class: 'count-table', style: 'font-size:11px' },
    h('thead', {}, h('tr', {}, ...head.map((x) => h('th', {}, x)))), h('tbody', {}, ...rows)));
  const td = (v, right = true, a = {}) => h('td', { style: right ? 'text-align:right' : '', ...a }, v);
  const btn = (label, onclick, primary = false) => h('button', { class: `btn small${primary ? ' primary' : ''}`, type: 'button', onclick }, label);

  let r = null, err = null;
  try { r = computeHarmFlow(); } catch (e) { err = e; console.warn('Harmonik ağ', e); }
  const M = r?.M, S = r?.S;
  const specOpts = [['none', '(harmonik yok)'], ...Object.entries(BUILTIN_SPECTRA).map(([k, v]) => [k, v.name]), ...st.spectra.map((s) => [s.id, `${s.name} (kullanıcı)`])];
  const busOpts = M ? [...M.nodes.values()].filter((n) => n.kind === 'bus').map((n) => [n.name, n.name]) : [];

  // ---- ayarlar ----
  const g = h('div', { class: 'prop-grid', style: 'grid-template-columns:minmax(110px,45%) 1fr' });
  const add = (l, e, tip = null) => g.append(h('label', { title: tip }, l), e);
  const modes = M ? modesOf(M, { all: true }) : [];
  add('İşletme modu', selIn(st, 'mode', [[null, `Etkin mod${M?.net?.activeMode ? ` (${M.net.activeMode})` : ''}`], ...modes.filter((m) => !m.implicit).map((m) => [m.id, m.name])]));
  add('Toplama yasası', selIn(st, 'law', Object.entries(LAWS)), 'Birden çok kaynağın aynı mertebedeki katkıları');
  add('Kablo R(h)', selIn(st, 'skin', Object.entries(SKIN)));
  add('Kaynak R(h)', selIn(st, 'srcR', [['const', 'Sabit R'], ['sqrt', 'R·√h']]));
  add('3\'ün katı harmonikler', selIn(st, 'triplen', Object.entries(TRIPLEN)));
  add('Kondansatör bağlantısı', selIn(st, 'capConn', [['delta', 'Üçgen (3k yolu yok)'], ['star', 'Yıldız (topraklı)']]));
  add('En büyük mertebe h', numIn(st, 'hmax', { min: '2', max: '50' }));
  add('Temel frekans f1 [Hz]', numIn(st, 'f1'));
  add('Motor x″ [%] (0: kapalı)', numIn(st, 'motorX2'), 'Spektrumsuz motor yükleri X″·h şönt olarak (R = X″/10 kabulü)');
  const srcOpts = M ? M.sources.map((id) => [id, M.nodes.get(id)?.name || id]) : [];
  add('PCC (kaynak)', selIn(st, 'pcc', [[null, 'Proje kaynağı'], ...srcOpts]));
  add('IL [A] (IEEE 519)', numIn(st, 'IL', { placeholder: 'oto' }), 'En büyük talep akımı. Boş: yük akışı kaynak akımı, yoksa bağlı yük temel akımı');
  add('Sınır profili (PCC)', selIn(st, 'profile', BUILTIN_LIMITS.filter((p) => p.kind === 'ieee519').concat(st.userLimits.filter((p) => p.kind === 'ieee519')).map((p) => [p.id, p.name])));
  add('Planlama profili (OG/YG)', selIn(st, 'iecProfile', BUILTIN_LIMITS.filter((p) => p.kind === 'iec61000-3-6').concat(st.userLimits.filter((p) => p.kind === 'iec61000-3-6')).map((p) => [p.id, `${p.name}${p.status === 'sablon' ? ' — boş şablon' : ''}`])));
  for (const [k, l] of [['loadDamping', 'Doğrusal yükleri sönüm olarak ekle (R ∥ jhX)'], ['useLf', 'IL için yük akışını kullan (YUKAKISI)'], ['useLfComp', 'YUKAKISI kompanzasyon kademelerini ekle'], ['report', 'Elektrik hesap raporuna ekle']]) g.append(h('div', { style: 'grid-column:1/-1' }, chk(st, k, l)));
  add('  YUKAKISI kademeleri p [%]', numIn(st, 'lfCompP', { placeholder: '0: reaktörsüz' }));

  // ---- spektrumlar ----
  const kindRows = Object.entries(KINDS).map(([k, l]) => h('tr', {}, td(l, false), h('td', {}, selIn(st.byKind, k, [[null, '(harmonik yok)'], ...specOpts.slice(1)]))));
  const userRows = st.spectra.map((s, i) => h('tr', {}, td(s.name, false), td(Object.entries(s.pct).slice(0, 8).map(([hh, v]) => `${hh}:${f(v, 1)}`).join(' '), false), h('td', {}, btn('Sil', () => { st.spectra.splice(i, 1); rerender(); }))));
  const csvInput = h('input', { type: 'file', accept: '.csv,.txt', style: 'display:none', onchange: async () => {
    const file = csvInput.files?.[0];
    if (!file) return;
    try {
      const p = parseSpectrumCsv(await file.text());
      for (const L of p.loads) { let id = L.name.replace(/[^\w.-]+/g, '_').slice(0, 30) || 'spk'; while (st.spectra.some((s) => s.id === id) || BUILTIN_SPECTRA[id]) id += '_'; st.spectra.push({ id, name: L.name, pct: L.pct, ang: {} }); }
      H.toast(`${p.loads.length} spektrum eklendi${p.warnings.length ? ` (${p.warnings.length} uyarı)` : ''}`);
      rerender();
    } catch (e) { H.toast(`Spektrum CSV: ${e.message}`, true); }
    csvInput.value = '';
  } });
  // ---- yük atamaları ----
  const loads = M ? [...M.nodes.values()].filter((n) => n.kind === 'load').slice(0, 300) : [];
  const loadRows = loads.map((n) => {
    const o = st.loads[n.id] || {};
    return h('tr', {}, td(`${n.name}${n.desc ? ' ' + n.desc : ''}`, false), td(KINDS[n.loadKind] || n.loadKind || '—', false),
      h('td', {}, h('select', { onchange: (e) => { const v = e.target.value; if (!v) delete st.loads[n.id]; else st.loads[n.id] = { spec: v }; rerender(); } },
        h('option', { value: '', selected: !o.spec }, '(türden)'), ...specOpts.map(([v, l]) => h('option', { value: v, selected: o.spec === v }, l)), h('option', { value: 'ext', selected: o.spec === 'ext' }, 'HARMONIK profili (C: anahtarı)'))));
  });
  // ---- enjeksiyonlar ----
  const injRows = st.inj.map((j, i) => h('tr', {},
    h('td', {}, h('input', { type: 'checkbox', checked: j.on !== false, onchange: (e) => { j.on = e.target.checked; rerender(); } })),
    h('td', {}, selIn(j, 'bus', busOpts.length ? busOpts : [[j.bus, j.bus]])), h('td', {}, txtIn(j, 'name')),
    h('td', {}, numIn(j, 'I1', { placeholder: 'A' })), h('td', {}, numIn(j, 'P', { placeholder: 'kW' })), h('td', {}, selIn(j, 'spec', specOpts.slice(1))),
    h('td', {}, btn('Sil', () => { st.inj.splice(i, 1); rerender(); }))));
  // ---- filtreler ----
  const filtRows = st.filters.map((x, i) => {
    const nd = M ? [...M.nodes.values()].find((n) => n.kind === 'bus' && n.name === x.bus) : null;
    const F = designFilter({ ...x, U: nd?.Un ?? 400, f1: st.f1 });
    return h('tr', {},
      h('td', {}, h('input', { type: 'checkbox', checked: x.on !== false, onchange: (e) => { x.on = e.target.checked; rerender(); } })),
      h('td', {}, selIn(x, 'bus', busOpts.length ? busOpts : [[x.bus, x.bus]])),
      h('td', {}, h('select', { onchange: (e) => { setFilterType(x, e.target.value); rerender(); } }, ...Object.entries(FILTER_TYPES).map(([v, l]) => h('option', { value: v, selected: x.type === v }, l)))),
      h('td', {}, numIn(x, 'Qeff', { placeholder: 'kVAr' })),
      h('td', {}, x.type === 'cap' ? '—' : x.type === 'detuned' ? selIn(x, 'p', [...(DETUNED_P.some((p) => +p === +x.p) ? [] : [[+x.p > 0 ? x.p : null, +x.p > 0 ? `%${f(+x.p, 2)}` : '— seçin —']]), ...DETUNED_P.map((p) => [p, `%${f(p, 2)}`])]) : numIn(x, 'hn', { placeholder: 'hn', style: 'width:50px' })),
      h('td', {}, x.type === 'tuned' ? numIn(x, 'q', { placeholder: '40', style: 'width:44px' }) : '—'),
      h('td', {}, numIn(x, 'Ur', { placeholder: 'oto', style: 'width:56px' })),
      td(F.ok ? `Qc ${f(F.Qc, 1)} · Qr ${f(F.Qr, 1)} @${f(F.Ur, 0)} V · Uc1 ${f(F.Uc1, 0)} V${F.hn ? ` · hn ${f(F.hn, 2)} · L ${f(F.L * 1e3, 3)} mH` : ''} · C(Y) ${f(F.Cy * 1e6, 0)} µF` : F.errors.join('; '), false, { style: 'font-size:10px' }),
      h('td', {}, btn('Sil', () => { st.filters.splice(i, 1); rerender(); })));
  });
  // ---- emisyon ----
  const em = st.emission;
  const ge = h('div', { class: 'prop-grid', style: 'grid-template-columns:minmax(110px,45%) 1fr' });
  ge.append(h('div', { style: 'grid-column:1/-1' }, chk(em, 'on', 'IEC TR 61000-3-6 aşama 2 emisyon tahsisini denetle (PCC)')));
  ge.append(h('label', { title: 'Tesisin anlaşma gücü' }, 'Si [MVA]'), numIn(em, 'Si'), h('label', { title: 'Sistemin (OG barası) toplam besleme kapasitesi' }, 'St [MVA]'), numIn(em, 'St'),
    h('label', { title: 'Üst şebekeden aktarım katsayısı (1: ihtiyatlı)' }, 'T_hUS'), numIn(em, 'T'),
    h('label', {}, 'Seviye'), selIn(em, 'level', [['', 'Un\'den'], ['MV', 'OG'], ['HV', 'YG']]),
    h('label', {}, 'Üst şebeke'), selIn(em, 'usLevel', [['', 'Oto (OG → YG)'], ['HV', 'YG'], ['MV', 'OG'], ['none', 'Yok say']]));

  const kids = [
    h('div', { class: 'row', style: 'gap:6px;margin-bottom:6px;flex-wrap:wrap' },
      btn('Yeniden hesapla', () => { memo = { key: null, val: null }; render(el); }, true),
      btn('Frekans taraması (tüm baralar)', () => runScan(el)),
      btn('CSV', () => exportCsv().catch((e) => H.toast(e.message, true))),
      btn('Varsayılanlar', () => { const keep = { spectra: st.spectra, loads: st.loads, byKind: st.byKind, inj: st.inj, filters: st.filters }; Object.assign(st, normalizeHfSettings({ ...HF_DEFAULTS, ...keep })); rerender(); })),
    title('Ayarlar'), g,
    title('Harmonik kaynakları — yük türüne göre spektrum'), tbl(['Tür', 'Spektrum'], kindRows),
    h('div', { class: 'row', style: 'gap:6px;margin:4px 0' }, csvInput, btn('Spektrum CSV içe aktar…', () => csvInput.click())),
    userRows.length ? tbl(['Kullanıcı spektrumu', 'Ih/I1 % (ilk 8)', ''], userRows) : null,
    loads.length ? h('details', {}, h('summary', {}, `Devre bazında atama (${loads.length} yük${Object.keys(st.loads).length ? `, ${Object.keys(st.loads).length} özel` : ''})`), tbl(['Devre', 'Tür', 'Spektrum'], loadRows)) : null,
    title('Bara enjeksiyonları'),
    injRows.length ? tbl(['', 'Bara', 'Ad', 'I1 A', 'P kW', 'Spektrum', ''], injRows) : h('div', { class: 'muted' }, 'Tanımlı enjeksiyon yok.'),
    h('div', { class: 'row' }, btn('+ Enjeksiyon', () => { st.inj.push({ bus: busOpts[0]?.[0] || '', name: `Enjeksiyon ${st.inj.length + 1}`, I1: 100, spec: '6p', on: true }); rerender(); })),
    title('Kondansatör / filtre (Qeff: şebekeye verilen etkin güç; Qc: şebeke geriliminde kondansatör gücü; Qr: anma gücü @Ur)'),
    filtRows.length ? tbl(['', 'Bara', 'Tür', 'Qeff kVAr', 'p / hn', 'q', 'Ur V', 'Tasarım', ''], filtRows) : h('div', { class: 'muted' }, 'Tanımlı filtre yok.'),
    h('div', { class: 'row', style: 'gap:6px' },
      btn('+ Filtreli kademe', () => { st.filters.push({ bus: busOpts[0]?.[0] || '', type: 'detuned', Qeff: 50, p: 7, on: true }); rerender(); }),
      btn('+ Tek ayarlı filtre', () => { st.filters.push({ bus: busOpts[0]?.[0] || '', type: 'tuned', Qeff: 100, hn: 4.7, q: 40, on: true }); rerender(); }),
      btn('Filtre ara (ızgara)', () => runFilterSearch(el, busOpts[0]?.[0]))),
    lastSearch ? h('div', { style: 'font-size:11px' }, lastSearch) : null,
    title('Emisyon tahsisi'), ge,
  ];
  if (err) kids.push(h('div', { class: 'bad' }, `Hesap hatası: ${err.message}`));
  if (S) kids.push(...resultNodes(S, { h, f, tbl, td, title }));
  if (lastScan?.scan) {
    kids.push(title('Frekans taraması (tüm baralar)'));
    kids.push(h('div', { style: 'max-width:680px' }, svgNode(scanSvg(lastScan.scan, { theme: themeOf(), orders: S?.orders || [] }))));
    const rs = lastScan.scan.resonances.filter((x) => x.type === 'parallel');
    kids.push(rs.length ? tbl(['Bara', 'h', 'f Hz', '|Z| Ω'], rs.slice(0, 60).map((x) => h('tr', {}, td(x.name, false), td(f(x.h, 2)), td(f(x.f, 0)), td(f(x.Z, 4))))) : h('div', { class: 'muted' }, 'Paralel rezonans bulunmadı.'));
  }
  kids.push(h('p', { class: 'note' }, NOTE));
  kids.push(h('details', {}, h('summary', {}, 'Kabuller'), ...HF_ASSUMPTIONS.map((a) => h('p', { class: 'note' }, a))));
  el.replaceChildren(...kids.filter(Boolean));
}

function resultNodes(S, { h, f, tbl, td, title }) {
  const out = [];
  out.push(title(`Sonuç — ${S.mode?.name || 'normal'} · ${S.orders.length} mertebe`));
  for (const i of S.issues) out.push(h('div', { style: `color:${SEVC[i.severity] || 'inherit'};font-size:11px` }, `${i.severity === 'error' ? '✖' : i.severity === 'warn' ? '⚠' : 'ℹ'} ${i.text}`));
  out.push(title('Baralar — THDv ve bireysel gerilim harmonikleri'));
  out.push(tbl(['Bara', 'Un V', 'THDv %', 'Sınır %', 'En büyük Vh', 'Planlama', ''], S.buses.map((b) => {
    const bad = b.okThd === false || b.badV.length;
    return h('tr', { 'data-bus': b.id }, td(b.name, false), td(f(b.Un, 0)), h('td', { style: 'text-align:right', class: bad ? 'bad' : '' }, f(b.THDv, 2)), td(f(b.lim?.thd, 1)),
      td(b.worst ? `h${b.worst.h}: %${f(b.worst.pct, 2)}` : '—'), td(b.level ? (b.planBad.length || b.okPlanThd === false ? `${b.level} aşım` : `${b.level} uygun`) : '—', false), td(bad ? '✖' : '✓', false));
  })));
  const br = [...S.branches].filter((b) => b.THDi != null).sort((a, b) => (b.Ihrms || 0) - (a.Ihrms || 0));
  out.push(title('Dallar — I1, Irms, THDi, K-faktörü, nötr'));
  out.push(tbl(['Dal', 'I1 A', 'Ih,rms A', 'Irms A', 'THDi %', 'K', 'IN A'], br.slice(0, 200).map((b) => h('tr', { 'data-branch': b.id },
    td(b.name, false), td(f(b.I1, 1)), td(f(b.Ihrms, 2)), td(f(b.Irms, 1)), td(f(b.THDi, 1)), td(f(b.K, 2)), td(f(b.IN, 1))))));
  const p = S.pcc;
  if (p) {
    out.push(title(`PCC — ${p.name}`));
    out.push(h('div', { style: 'font-size:11px' }, `Sk ≈ ${f(p.Sk, 2)} MVA · Isc ≈ ${f(p.Isc, 0)} A · IL = ${f(p.IL, 1)} A (${p.ILsrc === 'user' ? 'kullanıcı' : p.ILsrc === 'lf' ? 'yük akışı' : 'bağlı yük'})${p.kd != null && p.kd < 1 ? ` · Ih ×${f(p.kd, 3)} (eşzamanlılık)` : ''} · Isc/IL = ${f(p.ratio, 0)}${p.cls ? ` (${p.cls.label})` : ''} · TDD %${f(p.TDD, 2)}${p.cls ? ` / sınır %${f(p.cls.tdd, 1)}` : ''}`));
    out.push(tbl(['h', 'Ih A', '% IL', 'Sınır %', ''], p.rows.map((x) => h('tr', {}, td(x.h), td(f(x.I, 2)), td(f(x.pctIL, 2)), td(f(x.lim, 2)), td(x.ok ? '✓' : '✖', false)))));
  }
  if (S.caps.length) {
    out.push(title('Kondansatör / filtre görevi (IEEE 18-2012: Vrms ≤ %110, Vtepe ≤ %120, Irms ≤ %135, kvar ≤ %135)'));
    out.push(tbl(['Ad', 'Qeff', 'Qc', 'Qr @Ur', 'Vrms %', 'Vtepe %', 'Irms %', 'kvar %'], S.caps.map((c) => h('tr', {}, td(c.name, false), td(f(c.F.Qeff, 1)), td(f(c.F.Qc, 1)), td(`${f(c.F.Qr, 1)} @${f(c.F.Ur, 0)}`),
      ...['Vrms', 'Vpeak', 'Irms', 'Q'].map((k) => h('td', { style: 'text-align:right', class: c.duty.fails.includes(k) ? 'bad' : '' }, f(c.duty.pct[k], 0)))))));
  }
  if (S.risks?.length) {
    out.push(title('Rezonans (kondansatörlü baralar, otomatik tarama)'));
    out.push(tbl(['Bara', 'h', 'f Hz', '|Z| Ω', 'Yakın harmonik'], S.risks.map((x) => h('tr', {}, td(x.name, false), td(f(x.h, 2)), td(f(x.f, 0)), td(f(x.Z, 4)), td(x.near.join(', ') || '—', false)))));
  }
  const e = S.emission;
  if (e?.lv) out.push(title('Emisyon tahsisi'), h('div', { class: 'note' }, `Yapılmadı: ${e.errors[0]}.`));
  else if (e) {
    out.push(title(`Emisyon tahsisi (aşama 2, ${e.level}${e.usLevel ? ` / üst ${e.usLevel}` : ''}, Si/St = ${f(e.ratio, 4)})`));
    out.push(tbl(['h', 'α', 'L %', 'G_h %', 'E_U %', 'Vh %', 'E_I A', 'Ih A', ''], e.rows.map((x) => h('tr', {}, td(x.h), td(f(x.alpha, 1)), td(f(x.L, 2)), td(f(x.G, 3)), td(f(x.EU, 3)), td(f(x.V, 3)), td(f(x.EI, 2)), td(f(x.I, 2)), td(x.okV === false || x.okI === false ? '✖' : x.EU == null ? '—' : '✓', false)))));
  }
  return out;
}

/** Tüm baralar için frekans taraması (işçide; yoksa satır içi) */
async function runScan(el) {
  const H = getHost();
  const r = computeHarmFlow({ scan: false });
  if (!r?.S) return;
  const st = r.S.settings;
  try {
    await ensureOps();
    const scan = await sharedSolver().run('harmscan', { hnet: r.S.hnet, from: st.scan.from, to: Math.min(st.scan.to, st.hmax + 0.5), step: Math.max(st.scan.step, 0.05) });
    lastScan = { scan };
    render(el);
  } catch (e) { H.toast(`Frekans taraması: ${e.message}`, true); }
}

/** Seçili barada tek ayarlı filtre ızgara araması (hn ∈ {4,3; 4,7; 6,7} × Qeff kademeleri) */
async function runFilterSearch(el, busName) {
  const H = getHost();
  const r = computeHarmFlow({ scan: false });
  if (!r?.S || !busName) { H.toast('Filtre araması için bara ve harmonik kaynağı gerekli', true); return; }
  const node = [...r.M.nodes.values()].find((n) => n.kind === 'bus' && n.name === busName)?.id;
  if (!node) return;
  const Qlist = [25, 50, 75, 100, 150, 200, 300, 400];
  try {
    await ensureOps();
    const res = await sharedSolver().run('harmfilter', { hnet: r.S.hnet, node, hnList: TUNED_HN, Qlist, type: 'tuned', base: { q: 40 } });
    const b = res.best;
    lastSearch = b ? `Filtre araması (${busName}): en iyi hn = ${fmtTR(b.hn, 1)}, Qeff = ${fmtTR(b.Qeff, 0)} kVAr → THDv %${fmtTR(b.THDv, 2)} (görev sınırları uygun; ${res.rows.length} aday)`
      : `Filtre araması (${busName}): görev sınırlarını sağlayan aday yok (${res.rows.length} aday)`;
    render(el);
  } catch (e) { H.toast(`Filtre araması: ${e.message}`, true); }
}
