// GES / BESS bağlantı ön değerlendirmesi arayüzü (GESBAGLANTI, Dalga 2e-10): sağ panelde "GES bağlantısı" sekmesi, CSV,
// elektrik hesap raporu bölümü ("Bağlantı Görüşü Ön Değerlendirmesi"), kural paketi "gridconn" (MESAJLAR), sonuç kaynağı
// (ext-api gridConnResult) ve LISP işlevleri.
// Saf mantık: src/net/dergen.js (hesap), src/net/dgregs.js (kural kümesi), data/regs/tr-lisanssiz.json · Belge: docs/features/gridconn.md
//   GESBAGLANTI, GESBAĞLANTI, DERBAGLANTI, GRIDCONN, DGCONNECT        sekmeyi açar ve hesaplar
//   GESBAGLANTICSV, GESBAĞLANTICSV, GRIDCONNCSV                       sonucu CSV olarak dışa aktarır
//   GESKURAL, GESKURALYUKLE, GRIDCONNREGS                             kullanıcı kural kümesi (JSON) yükler
// Kalıcılık: ayarlar proje eklenti verisinde (project.ext.gridconn → .vcad "panels" ve tarayıcı proje kaydı); kaynaklar
// (FV / depolama) doc.net'tedir (AGMODELI). Çizim nesnesi üretmez; DXF'e yazılmaz.
import { boxMax } from '../ui/numinput.js';
import {
  registerCommand, registerAction, registerMenuItem, registerTab, registerReportSection, registerLispInstaller, registerExportItem,
  registerCommitHook, registerGridConnSource, extData, extOpen, getHost, registerDocState,
} from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { findingId, registerPack, getPack } from '../rules.js';
import { buildNetGraph, powerMismatches, withLargerPower } from '../netgraph.js';
import { buildNetModel } from '../net/model.js';
import { modesOf } from '../net/opmodes.js';
import { normalizeLfSettings } from '../net/loadflow.js';
import { normalizeSc } from '../net/shortcircuit.js';
import { computeProject } from '../panel.js';
import {
  assessDg, normalizeDg, dgSources, dgCsv, DG_CODES, DG_REFS, CASES, BESS_MODES, Q_MODES, CONNS, PCC_LEVELS, DG_DEFAULTS,
} from '../net/dergen.js';
import { DEFAULT_REGS, parseRegsJson, DURUM_TR, REG_KINDS } from '../net/dgregs.js';
import { cableLookup } from './loadflow.js';
import { normalizeDesign } from '../pv/strings.js';
import { releaseOnLoad, staleMark, studyStamp } from '../ui/studytab.js';
import * as CAT from './catalog.js';
import { t, tn, tOut, numLocale, localeNum, getOutLang, tc, tcOut } from '../i18n.js';
import { ayarYaz, geriAl, alanDenetimi } from '../karar.js';
import { tData, tName } from '../i18n-data.js';
import { pctOut, toOut, pctUi } from '../i18nout.js';
import { sectionFailed, sectionErrors, sectionVerdict } from '../rules/calcfind.js';

const KEY = 'gridconn';
let fallback = null;
let panelEl = null;

/** Salt okunur ayarlar (proje eklenti verisini oluşturmaz) */
export function dgRead() {
  const P = getHost()?.project?.();
  if (!P) return (fallback ||= normalizeDg({}));
  return normalizeDg(P.ext?.[KEY] || {});
}
/** Proje kapsamlı ayarlar (yerinde saklanan normalize nesne; yoksa oluşturur — yalnız kullanıcı GESBAGLANTI'yı açınca) */
export function dgState() {
  const P = getHost()?.project?.();
  if (!P) return (fallback ||= normalizeDg({}));
  const raw = extData(KEY, { report: false }); // yeni çalışma: pencereyi açmak rapora bölüm eklemez, kutuyu kullanıcı işaretler
  const n = normalizeDg(raw);
  for (const k of Object.keys(raw)) delete raw[k];
  Object.assign(raw, n);
  return raw;
}
registerExtBlank(KEY, dgState);
let saveTimer = null;
const persist = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { getHost()?.saveProject?.(); } catch { /* yok say */ }
    import('./rules.js').then((m) => m.schedule?.()).catch(() => false); // canlı kural denetimi (MESAJLAR)
  }, 250);
};

// ---------------- hesap (önbellekli) ----------------
/** STRING tasarımlarının evirici gücü: [{name, kW: [anma, en büyük]}] (src/net/dergen.js assessDg karşılaştırır) */
export const designPowers = (P) => (P?.ext?.pvstrings?.designs || []).filter((d) => d?.inverter).map((d) => { const n = normalizeDesign(d).config.nInv, k = (w) => (w > 0 ? (w * n) / 1000 : 0); return { name: d.name || d.id, kW: [k(d.inverter.Pac_nom_W), k(d.inverter.Pac_max_W)] }; });
let memo = { key: null, val: null };
registerDocState({ key: 'gridconnMemo', restore: () => { memo = { key: null, val: null }; } }); // Ü5.9: önbellek başka çizimin sonucunu vermesin
const mdocOf = (H) => H?.modelDoc || H?.doc || null;
/**
 * Geçerli proje + çizim + doc.net için değerlendirme.
 * @param {{project?, doc?, settings?}} ctx  settings: ayar yaması (kalıcı ayarın üstüne)
 * @returns {{A, M, res}}
 */
export function computeGridConn(ctx = {}) {
  const H = getHost();
  const P = ctx.project || H?.project?.() || { list: [], source: null };
  const doc = ctx.doc !== undefined ? ctx.doc : mdocOf(H);
  const st = normalizeDg(ctx.settings ? { ...(P.ext?.[KEY] || {}), ...ctx.settings } : (P.ext?.[KEY] || {}));
  const lf = normalizeLfSettings(P.ext?.loadflow || {});
  const sc = normalizeSc(doc?.sc2 || null);
  const list = P.list || [];
  const keyOf = () => { try { return JSON.stringify([list, P.source, doc?.net ?? null, st, lf, sc, doc?.items?.size ?? 0, P.ext?.demand ?? null, designPowers(P), studyStamp(doc, P, CAT.S.store.version)]); } catch { return null; } };
  const key = keyOf();
  if (key && memo.key === key && memo.val) return memo.val;
  const project = { list, source: P.source };
  let G;
  try { G = buildNetGraph(doc && typeof doc.items === 'object' ? doc : null, project); } catch { G = buildNetGraph(null, project); }
  const M = buildNetModel({ project, graph: G, net: doc?.net ?? null });
  let res = null;
  try { res = list.length ? computeProject(withLargerPower(list, powerMismatches(G)), P.source) : null; } catch { res = null; }
  const A = assessDg({ M, settings: st, lfSettings: lf, scSettings: sc, lookup: cableLookup, panelRes: res, designs: designPowers(P) });
  const val = { A, M, res };
  if (key) memo = { key: keyOf(), val };
  return val;
}
registerCommitHook(() => { memo = { key: null, val: null }; });

// ---------------- kural paketi ----------------
/** Bulgu kimliği / başvuruları: bara kimliği 'P:<pano>' → pano */
function issueRefs(i) {
  const panels = (i.ids || []).filter((x) => String(x).startsWith('P:')).map((x) => String(x).slice(2));
  return { uids: [], panel: panels.length === 1 ? panels[0] : null, circuit: null, ents: [] };
}
/** Değerlendirme sonucunun bulguları (ortak bulgu şeması için ham biçim) */
export function dgFindings(A) {
  return (A?.issues || []).filter((i) => DG_CODES[i.code]).map((i) => {
    const refs = issueRefs(i);
    const key = `${i.rule || ''}|${(i.ids || []).join(',')}|${i.code}`;
    return { id: findingId(i.code, refs, key), code: i.code, severity: i.severity, message: i.text, clause: i.clause || '', fix: DG_CODES[i.code].fix, refs, key, data: i.data, source: 'gridconn' };
  });
}
/** Kural bağlamının bulguları (yalnız proje GESBAGLANTI ile yapılandırılmışsa; bağlam başına bir kez) */
export function dgCtxFindings(ctx) {
  if (ctx._dgF) return ctx._dgF;
  ctx._dgF = [];
  const P = ctx.project;
  if (!P?.ext?.[KEY]) return ctx._dgF;
  try {
    const project = { list: ctx.list(), source: P.source || null };
    let G = null;
    try { G = ctx.doc ? ctx.net() : null; } catch { G = null; }
    const M = buildNetModel({ project, graph: G || buildNetGraph(null, project), net: ctx.doc?.net ?? null });
    if (!dgSources(M).length) return ctx._dgF;
    let res = null;
    try { res = (ctx.netPanels || ctx.panels)(); } catch { res = null; }
    const A = assessDg({ M, settings: P.ext[KEY], lfSettings: P.ext?.loadflow || {}, scSettings: ctx.doc?.sc2 || null, panelRes: res, designs: designPowers(P) });
    ctx._dgF = dgFindings(A);
  } catch (err) {
    ctx._dgF = [{ code: 'GEN.INPUT', severity: 'unchecked', message: t('GES bağlantı değerlendirmesi yapılamadı: {message}', { message: err.message }), key: 'calc', refs: { uids: [], panel: null, circuit: null, ents: [] } }];
  }
  return ctx._dgF;
}
export const DG_PACK = {
  id: KEY, name: t('GES / BESS bağlantı ön değerlendirmesi'), version: '1', source: KEY,
  desc: t('GESBAGLANTI bulguları: gerilim yükselmesi, ters güç, evirici Ik katkısı ile kesme kapasitesi, ihracat sınırı ve kullanıcı doğrulamalı TR lisanssız üretim eşikleri'),
  rules: Object.entries(DG_CODES).map(([code, x]) => ({
    code, scope: 'project', severity: x.severity, title: x.title, fix: x.fix, clause: '',
    check: (tl, ctx) => dgCtxFindings(ctx).filter((f) => f.code === code),
  })),
};
/** Paketi yerleşik olarak kaydeder (yinelenen çağrı zararsız) */
export function registerDgPack() {
  const cur = getPack(DG_PACK.id);
  if (!(cur && cur.rules === DG_PACK.rules)) registerPack({ ...DG_PACK, builtin: true });
  return DG_PACK.id;
}
try { registerDgPack(); } catch (err) { console.warn('GES bağlantı kural paketi', err); }

// ---------------- kayıtlar ----------------
registerCommand(['GESBAGLANTI', 'GESBAĞLANTI', 'DERBAGLANTI', 'DERBAĞLANTI', 'GRIDCONN', 'DGCONNECT'], 'gridconn');
registerCommand(['GESBAGLANTICSV', 'GESBAĞLANTICSV', 'GRIDCONNCSV'], 'gridconncsv');
registerCommand(['GESKURAL', 'GESKURALYUKLE', 'GRIDCONNREGS'], 'gridconnregs');
registerAction('gridconn', () => { extOpen([KEY], dgState); persist(); showTab(); });
registerAction('gridconncsv', () => { exportCsv().catch((err) => getHost()?.toast?.(t('GES bağlantı CSV: {message}', { message: err.message }), true)); });
registerAction('gridconnregs', () => { loadRegsFlow().catch((err) => getHost()?.toast?.(t('Kural kümesi: {message}', { message: err.message }), true)); });
registerMenuItem({ label: t('GES / BESS bağlantı ön değerlendirmesi (gerilim yükselmesi, Ik katkısı, ters güç) — GESBAGLANTI'), kbd: 'GESBAGLANTI', run: () => getHost().editor.run('gridconn') });
registerExportItem({ label: t('GES bağlantı ön değerlendirmesi (CSV)…'), kbd: 'GESBAGLANTICSV', run: () => getHost().editor.run('gridconncsv') });
registerTab({ key: KEY, label: t('GES bağlantısı'), render: (el) => { panelEl = el; try { render(el); } catch (err) { console.warn('GES bağlantı sekmesi', err); } } });
registerGridConnSource((ctx = {}) => {
  const H = getHost();
  if (!H?.project?.()) return null;
  return computeGridConn({ doc: ctx.doc, settings: ctx.settings })?.A || null;
});
// LISP: (vc:gesbaglanti-du) → bağlantı noktası gerilim yükselmesi [%] · (vc:gesbaglanti-ihracat) → kW
registerLispInstaller((lisp) => {
  if (typeof lisp?.def !== 'function') return;
  lisp.def('VC:GESBAGLANTI-DU', () => computeGridConn()?.A?.pcc?.rise ?? null);
  lisp.def('VC:GESBAGLANTI-IHRACAT', () => computeGridConn()?.A?.export?.P ?? null);
});

function showTab() {
  const b = typeof document !== 'undefined' && document.querySelector?.(`.tab[data-tab="x-${KEY}"]`);
  if (b) b.click(); else if (panelEl) render(panelEl);
}

export async function exportCsv() {
  const H = getHost();
  const r = computeGridConn();
  if (!r?.A) { H.toast(t('GES bağlantı değerlendirmesi yapılamadı'), true); return; }
  const name = String(H.app?.fileName || 'proje').replace(/\.[^.]+$/, '');
  await H.saveBlob(`${name}_ges_baglanti.csv`, dgCsv(r.A), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
}

/** Kullanıcı kural kümesini metinden yükler (proje ayarına yazar) */
export function loadRegsText(text) {
  const { set, errors } = parseRegsJson(text);
  const st = dgState();
  st.customRegs = set;
  st.regs = {};
  persist();
  memo = { key: null, val: null };
  return { set, errors };
}
async function pickJson() {
  const desk = typeof window !== 'undefined' ? window.desktop : null;
  if (desk?.openFile) { const f = await desk.openFile([{ name: t('Kural kümesi (JSON)'), extensions: ['json'] }]); return f ? new TextDecoder().decode(f.data) : null; }
  if (typeof document === 'undefined') return null;
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = '.json,application/json';
    i.onchange = async () => { const f = i.files?.[0]; res(f ? await f.text() : null); };
    i.click();
  });
}
async function loadRegsFlow() {
  const H = getHost();
  const text = await pickJson();
  if (text == null) return;
  const { set, errors } = loadRegsText(text);
  H.toast(tn('Kural kümesi yüklendi: {name} ({n} denetim){v}', set.checks.length, { name: tName(set.name), v: errors.length ? tn(' — {n} satır atlandı', errors.length) : '' }));
  showTab();
}

// ---------------- sekme ----------------
const SEVC = { error: 'var(--danger)', warning: 'var(--warn)', info: 'var(--muted)', unchecked: 'var(--unchecked)' };
const SEVM = { error: '✖', warning: '⚠', info: 'ℹ', unchecked: '?' };
const NOTE = t('Bağlantı Görüşü Ön Değerlendirmesi: eviriciler sabit güç enjeksiyonu olarak faz bazında yük akışına (YUKAKISI ayarları: θ, R20, eşzamanlılık) katılır. Gerilim yükselmesi "en yüksek üretim + en düşük yük" ile "üretim yok + en düşük yük" durumlarının farkıdır; OG bağlantı noktası için ΔU ≈ (R·P + X·Q)/U² yaklaşımı S"kQ min ile kullanılır. Evirici kısa devre katkısı akım sınırlı (k·Ir, üretici verisi) kabul edilir ve KISADEVRE ayarlarıyla hesaplanır. Eşikler "TR lisanssız üretim" kümesindedir ve tamamı kullanıcı doğrulamalıdır; sonuç resmî başvuru formu ya da EDAŞ bağlantı görüşü değildir.');

/** Sekmeyi açmak çizimi değiştirmiş saymaz: render'ın doldurduğu boş ayarlar başlangıçtır */
export const render = (el) => { extOpen([KEY], () => ciz(el)); watch(el); };
const watch = staleMark(() => [dgRead(), normalizeLfSettings(getHost()?.project?.()?.ext?.loadflow || {}), normalizeSc(mdocOf(getHost())?.sc2 || null), designPowers(getHost()?.project?.())]);
releaseOnLoad({ key: KEY, panel: () => panelEl, clear: () => { memo = { key: null, val: null }; }, render });
function ciz(el) {
  const H = getHost();
  if (!H?.h) return;
  const { h, fmt } = H;
  const st = dgState();
  const f = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : fmt(v, d));
  const rerender = () => { persist(); memo = { key: null, val: null }; render(el); };
  const numIn = (o, k, a = {}) => h('input', { type: 'number', step: 'any', max: boxMax(k), value: o[k] === '' || o[k] == null ? '' : String(o[k]), style: 'width:70px', ...a, onchange: (e) => { if (ayarYaz(e.target, st, o, k, normalizeDg, H.toast)) rerender(); } });
  const selIn = (o, k, opts, a = {}) => h('select', { ...a, onchange: (e) => { const v = e.target.value; o[k] = v === '' ? null : v; rerender(); } }, ...opts.map(([v, l]) => h('option', { value: v == null ? '' : String(v), selected: String(o[k] ?? '') === String(v ?? '') }, l)));
  const chk = (o, k, label) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!o[k], onchange: (e) => { o[k] = e.target.checked; rerender(); } }), label);
  const title = (tl) => h('div', { class: 'section-title', style: 'margin:10px 0 4px;font-weight:700' }, tl);
  const tbl = (head, rows) => h('div', { style: 'overflow:auto;max-height:34vh' }, h('table', { class: 'count-table', style: 'font-size:11px' }, h('thead', {}, h('tr', {}, ...head.map((x) => h('th', {}, x)))), h('tbody', {}, ...rows)));
  const td = (v, right = true, a = {}) => h('td', { style: right ? 'text-align:right' : '', ...a }, v);

  let r = null, err = null;
  try { r = computeGridConn(); } catch (e) { err = e; console.warn('GES bağlantısı', e); }
  const M = r?.M, A = r?.A;
  // ---- ayarlar
  const g = h('div', { class: 'prop-grid', style: 'grid-template-columns:minmax(110px,45%) 1fr' });
  const add = (l, e, tip = null) => g.append(h('label', { title: tip }, l), e);
  const modes = M ? modesOf(M, { all: true }) : [];
  add(t('Temel işletme modu'), selIn(st, 'mode', [[null, t('Yük akışı ayarı / etkin mod')], ...modes.filter((m) => !m.implicit).map((m) => [m.id, m.name])]), t('Üretim kaynaklarının giriş şalterleri bu modun üzerine kapatılır (paralel çalışmaya izinli)'));
  const pccOpts = M ? [...M.nodes.values()].filter((n) => n.kind === 'bus').map((n) => [n.name, n.name]) : [];
  add(t('Bağlantı noktası (PCC)'), selIn(st, 'pcc', [['', t('Proje kaynağının bağlantı noktası')], ...pccOpts]), t('Şebekeye bağlantı noktası; boş: proje kaynağı (AG şebeke ise bağlantı noktası, trafo ise OG tarafı)'));
  add(t('Bağlantı seviyesi'), selIn(st, 'pccLevel', Object.entries(PCC_LEVELS)));
  add(t('En düşük yük [%]'), numIn(st, 'minLoad'), t('Bağlı güce göre (pano ks ayrıca uygulanır); gerilim yükselmesi ve ters güç durumu'));
  add(t('En yüksek yük [%]'), numIn(st, 'maxLoad'), t('Normal ve şarj durumu'));
  add(t('İhracat sınırı [kW]'), numIn(st, 'exportLimit', { placeholder: t('kural kümesi') }), t('Bağlantı anlaşmasındaki şebekeye verilebilecek en büyük güç'));
  g.append(h('div', { style: 'grid-column:1/-1' }, chk(st, 'report', t('Elektrik hesap raporuna ekle'))));

  // ---- kaynaklar
  const gens = M ? dgSources(M) : [];
  const srcRows = gens.map((n) => {
    const k = n.id.replace(/^SRC:/, '');
    const o = (st.sources[k] ||= normalizeDg({ sources: { [k]: {} } }).sources[k]);
    const cab = (o.cable ||= {});
    const isB = n.srcKind === 'storage';
    return h('tr', {},
      td(h('input', { type: 'checkbox', checked: o.on !== false, onchange: (e) => { o.on = e.target.checked; rerender(); } }), false),
      td(`${n.name} (${n.srcKind === 'pv' ? t('FV') : 'BESS'})`, false), td(f(n.params?.Sr, 1)),
      td(numIn(o, 'P', { placeholder: 'Sr·cos φ', style: 'width:60px' })), td(numIn(o, 'pf', { step: '0.01', style: 'width:50px' })),
      td(selIn(o, 'q', Object.entries(Q_MODES).map(([v, l]) => [v, l.split(' ')[0]])), false), td(selIn(o, 'conn', Object.entries(CONNS)), false),
      td(numIn(o, 'k', { placeholder: String(n.params?.Ilimit ?? 1.5), style: 'width:50px' })),
      td(isB ? selIn(o, 'bess', Object.entries(BESS_MODES).map(([v, l]) => [v, l.split(' ')[0]])) : '—', false),
      td(isB ? numIn(o, 'Pch', { placeholder: 'P', style: 'width:55px' }) : '—'),
      td(h('span', {}, numIn(cab, 'L', { placeholder: 'L m', style: 'width:50px' }), numIn(cab, 'S', { placeholder: 'mm²', style: 'width:45px' }))));
  });
  // ---- kural kümesi
  const regsSet = st.customRegs || DEFAULT_REGS;
  const regRows = regsSet.checks.map((c) => {
    const o = (st.regs[c.id] ||= {});
    const enabled = typeof o.enabled === 'boolean' ? o.enabled : c.enabled;
    const val = 'value' in o ? o.value : c.value;
    return h('tr', {},
      td(h('input', { type: 'checkbox', checked: enabled, onchange: (e) => { o.enabled = e.target.checked; rerender(); } }), false),
      td(c.id, false), td(tName(c.label), false, { title: `${REG_KINDS[c.kind]} — ${tData(c.note || '')}` }),
      td(h('input', { type: 'number', step: 'any', max: /%/.test(c.unit) ? 1000 : null, value: val == null ? '' : String(val), placeholder: c.value == null ? t('girilmedi') : String(c.value), style: 'width:60px', onchange: (e) => { if (alanDenetimi([[e.target.value, c.id, 0, 1e6, { bos: true }]]).length) { geriAl(e.target, val, H.toast, c.id); return; } o.value = e.target.value === '' ? null : +e.target.value; rerender(); } })),
      td(c.unit, false), td(('value' in o && o.value !== c.value) ? t('kullanıcı tanımlı') : (DURUM_TR[c.durum] || c.durum), false), td([tData(c.dayanak), c.madde ? t('md. {madde}', { madde: tData(c.madde) }) : ''].filter(Boolean).join(' — '), false, { style: 'font-size:10px' }));
  });
  const kids = [
    h('div', { class: 'row', style: 'gap:6px;margin-bottom:6px;flex-wrap:wrap' },
      h('button', { class: 'btn small primary', type: 'button', onclick: () => { memo = { key: null, val: null }; render(el); } }, t('Yeniden hesapla')),
      h('button', { class: 'btn small', type: 'button', onclick: () => exportCsv().catch((e) => H.toast(e.message, true)) }, 'CSV'),
      h('button', { class: 'btn small', type: 'button', onclick: () => loadRegsFlow().catch((e) => H.toast(e.message, true)) }, t('Kural kümesi yükle (JSON)')),
      st.customRegs ? h('button', { class: 'btn small', type: 'button', onclick: () => { st.customRegs = null; st.regs = {}; rerender(); } }, t('Dağıtılan kümeye dön')) : null,
      h('button', { class: 'btn small', type: 'button', onclick: () => { const keep = { sources: st.sources, customRegs: st.customRegs }; Object.assign(st, normalizeDg({ ...DG_DEFAULTS, ...keep })); rerender(); } }, t('Varsayılanlar'))),
    h('div', { class: 'muted', style: 'font-size:11px' }, DG_REFS.disclaimer),
    title(t('Ayarlar')), g,
    title(t('Üretim kaynakları (AGMODELI ile eklenir)')),
    srcRows.length ? tbl(['', tc('elektrik', 'Kaynak'), 'Sr kVA', 'P kW', 'cos φ', 'Q', t('Bağlantı'), 'k (Ik/Ir)', 'BESS', t('Pşarj kW'), t('Kablo L / S')], srcRows) : h('div', { class: 'muted' }, t('Ağ modelinde FV evirici ya da depolama kaynağı yok — AGMODELI ile "FV evirici" / "Depolama (evirici)" kaynağı ekleyin.')),
    title(t('Kural kümesi — {name}', { name: tName(regsSet.name) })),
    h('div', { class: 'muted', style: 'font-size:11px' }, t('{v}durum: {v2}. Değerler EDAŞ bağlantı görüşü ve yürürlükteki mevzuatla doğrulanmalıdır.', { v: regsSet.date ? t('Tarih {date}; ', { date: regsSet.date }) : '', v2: DURUM_TR[regsSet.status] || regsSet.status })),
    tbl(['', t('Kimlik'), t('Denetim'), t('Değer'), t('Birim'), t('Durum'), t('Dayanak')], regRows),
  ];
  if (err) kids.push(h('div', { class: 'bad' }, t('Hesap hatası: {message}', { message: err.message })));
  if (A) kids.push(...resultNodes(A, { h, f, title, tbl, td }));
  kids.push(h('p', { class: 'note' }, NOTE));
  el.replaceChildren(...kids.filter(Boolean));
}

function resultNodes(A, { h, f, title, tbl, td }) {
  const out = [], ik = (v, up) => `${up && v != null ? '≤ ' : ''}${f(v == null ? null : v / 1000, 2)}`;
  out.push(title(t('Sonuç — {v}', { v: A.mode?.name || t('normal') })));
  for (const i of A.issues) out.push(h('div', { style: `color:${SEVC[i.severity] || 'inherit'};font-size:11px` }, `${SEVM[i.severity] || '•'} ${i.text}`));
  if (!A.dg.length) return out;
  out.push(h('div', { style: 'font-size:11px' }, t('Toplam üretim: ΣSr = {Sr} kVA, Pmax = {Pmax} kW (FV {pv}, BESS {storage})', { Sr: f(A.totals.Sr, 1), Pmax: f(A.totals.Pmax, 1), pv: f(A.totals.pv, 1), storage: f(A.totals.storage, 1) })
    + (A.export ? t('  ·  bağlantı noktasından şebekeye {P} kW{v}', { P: f(A.export.P, 1), v: A.export.limit != null ? t(' (sınır {limit} kW)', { limit: f(A.export.limit, 1) }) : '' }) + (A.export.why ? ` — ${A.export.why}` : '') : '')));
  const p = A.pcc;
  if (p) {
    out.push(title(t('Bağlantı noktası gerilim yükselmesi')));
    out.push(h('div', { style: 'font-size:11px' }, `${p.name} (${p.level}): ΔU = ${pctUi(f(p.rise, 3))}`
      + (p.lv ? t('  ·  AG fazörsel %{rise} (U %{Uref} → %{Ugen})', { rise: f(p.lv.rise, 3), Uref: f(p.lv.Uref, 2), Ugen: f(p.lv.Ugen, 2) }) : '')
      + (p.approx != null ? t('  ·  yaklaşık (R·P + X·Q)/U² %{approx}', { approx: f(p.approx, 3) }) : '')
      + (p.mv ? t('  ·  OG (S"kQ {v} {Sk} MVA) %{rise}', { v: p.mv.skMin ? 'min' : 'max', Sk: f(p.mv.Sk, 0), rise: f(p.mv.rise, 3) }) : '')));
  }
  out.push(title(t('Bara gerilimleri — durumlar')));
  out.push(tbl([t('Bara'), `U ${CASES.ref} %`, t('U üretimde %'), 'ΔU %', t('U normal (min) %'), t('U şarj (min) %')], A.buses.map((b) => h('tr', {},
    td(b.name, false), td(f(b.Uref, 2)), td(f(b.Ugen, 2)), td(f(b.rise, 3)), td(f(b.Unormal, 2)), td(f(b.Ucharge, 2))))));
  out.push(title(t('Ters güç akışı')));
  out.push(tbl([t('Kaynak / dal'), t('P normal kW'), t('P üretimde kW'), t('yüklenme %'), t('ters')], [
    ...A.reverse.sources.map((s) => h('tr', {}, td(s.name, false), td(f(s.Pnormal, 1)), td(f(s.P, 1)), td(f(s.loading, 0)), td(s.reverse ? t('evet') : '—', false))),
    ...A.reverse.branches.map((b) => h('tr', {}, td(b.name, false), td(f(b.Pnormal, 1)), td(f(b.Pgen, 1)), td('—'), td(b.reverse ? t('evet') : '—', false))),
  ]));
  if (A.protection.length) {
    out.push(title(t('Koruma: aşağıdaki eviricilerin katkısı')));
    out.push(tbl([t('Besleme'), t('Eviriciler'), 'Σ Ik A', 'In A', t('ani açma A'), t('oran')], A.protection.map((x) => h('tr', {}, td(x.name, false), td(x.down.join(', '), false), td(f(x.sumIlim, 0)), td(f(x.In, 0)), td(f(x.Ipick, 0), true, { title: x.pickFrom || '' }), td(f(x.ratio, 2), true, { class: x.risk ? 'bad' : '' })))));
  }
  if (A.sc) {
    out.push(title(t('Kısa devre: evirici katkısı ve kesme kapasitesi')));
    out.push(tbl([t('Bara'), t('I"k3 üretimsiz kA'), t('I"k3 üretimli kA'), t('artış kA'), t('evirici payı %'), 'Icn kA', t('uygun')], A.sc.buses.map((b) => h('tr', {},
      td(b.name, false), td(ik(b.Ik3a, b.upA)), td(ik(b.Ik3b, b.upB)), td(f(b.dIk / 1000, 3)), td(f(b.convShare == null ? null : b.convShare * 100, 1)), td(f(b.Icn, 1)),
      td(b.okAfter == null ? '—' : b.okAfter ? '✓' : '✖', false, { class: b.okAfter === false ? 'bad' : '' })))));
  }
  out.push(title(t('Kural kümesi denetimleri')));
  out.push(tbl([t('Kimlik'), t('Denetim'), t('Sınır'), t('Bulunan'), t('Sonuç')], A.checks.map((c) => h('tr', {},
    td(c.id, false), td(tName(c.label), false), td(c.value == null ? '—' : `${f(c.value, 2)} ${c.unit}`), td(c.actual == null ? '—' : `${f(c.actual, 2)} ${c.unit}`),
    td(!c.enabled ? t('kapalı') : c.ok == null ? (c.note || t('kontrol edilemedi')) : c.ok ? t('✓ uygun') : t('✖ uygun değil'), false, { class: c.ok === false ? 'bad' : '' })))));
  return out;
}

// ---------------- elektrik hesap raporu ----------------
registerReportSection((D, ctx = {}) => {
  const H = getHost();
  const raw = H?.project?.()?.ext?.[KEY];
  if (!raw || raw.report === false) return;
  let r;
  try { r = computeGridConn(ctx.list ? { project: { ...H.project(), list: ctx.list, source: ctx.src ?? H.project().source } } : {}); } catch (err) { const msg = tOut('GES bağlantı değerlendirmesi yapılamadı: {message}', { message: err.message }); D.para(msg, 9); sectionFailed(ctx, msg); return; }
  if (r?.A?.dg?.length) { dgReport(D, r.A); sectionErrors(ctx, tOut('Bağlantı Görüşü Ön Değerlendirmesi (GES / BESS)'), r.A.issues, toOut);
    sectionVerdict(ctx, tOut('Bağlantı Görüşü Ön Değerlendirmesi (GES / BESS)'), { unk: r.A.checks.filter((c) => c.ok == null && c.miss).map((c) => `${c.id} ${toOut(c.label)} (${toOut(c.note)})`) }); } // bulgusu olmayan, tabloda "kaynak verisi girilmemiş" yazan denetim
});

/** Rapor bölümü (PdfDoc) — test edilebilir */
export function dgReport(D, A) {
  const f = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : localeNum(+v, numLocale(getOutLang()), d));
  const st = A.settings;
  D.heading(tOut('Bağlantı Görüşü Ön Değerlendirmesi (GES / BESS)'), 2);
  D.para(DG_REFS.disclaimer, 8, { color: '0.55 0.1 0.1' });
  D.kv([
    [tOut('Temel işletme modu'), A.mode?.name || tOut('normal')],
    [tOut('Durumlar'), tOut('{ref}; {maxgen}; {normal}{v} (en düşük yük %{minLoad}, en yüksek %{maxLoad})', { ref: CASES.ref, maxgen: CASES.maxgen, normal: CASES.normal, v: A.cases.charge ? `; ${CASES.charge}` : '', minLoad: f(st.minLoad, 0), maxLoad: f(st.maxLoad, 0) })],
    [tOut('Üretim'), tOut('ΣSr {Sr} kVA; Pmax {Pmax} kW (FV {pv} kW, BESS {storage} kW)', { Sr: f(A.totals.Sr, 1), Pmax: f(A.totals.Pmax, 1), pv: f(A.totals.pv, 1), storage: f(A.totals.storage, 1) })],
    [tcOut('şebeke', 'Bağlantı noktası'), A.pcc ? `${A.pcc.name} (${A.pcc.level}) — ΔU ${pctOut(f(A.pcc.rise, 3))}${A.pcc.approx != null ? tOut(', yaklaşık %{approx}', { approx: f(A.pcc.approx, 3) }) : ''}` : '—'],
    [tOut('Şebekeye verilen'), A.export ? `${f(A.export.P, 1)} kW${A.export.limit != null ? tOut(' (sınır {limit} kW)', { limit: f(A.export.limit, 1) }) : ''}${A.export.why ? ` — ${toOut(A.export.why)}` : ''}` : '—'],
    [tOut('Kural kümesi'), `${A.regs.name}${A.regs.date ? ` (${A.regs.date})` : ''} — ${DURUM_TR[A.regs.status] || A.regs.status}`],
  ], 8.5, 40);
  D.table([{ t: tcOut('elektrik', 'Kaynak'), w: 22 }, { t: tOut('Tür'), w: 16 }, { t: tOut('Bara'), w: 16 }, { t: 'Sr kVA', w: 11, align: 'right' }, { t: 'P kW', w: 11, align: 'right' }, { t: 'cos φ', w: 9, align: 'right' }, { t: 'Ik A (k·Ir)', w: 15, align: 'right' }],
    A.dg.map((d) => [d.name, toOut(d.kindLabel) || d.kind, d.busName || '—', f(d.Sr, 1), f(d.Pmax, 1), f(d.pf, 2), `${f(d.Ilim, 0)} (${f(d.k, 2)})`]), { pt: 7.5 });
  D.table([{ t: tOut('Bara'), w: 30 }, { t: 'U ref %', w: 14, align: 'right' }, { t: tOut('U üretim %'), w: 14, align: 'right' }, { t: 'ΔU %', w: 12, align: 'right' }, { t: tOut('U normal %'), w: 14, align: 'right' }, { t: tOut('U şarj %'), w: 14, align: 'right' }],
    A.buses.map((b) => [b.name, f(b.Uref, 2), f(b.Ugen, 2), f(b.rise, 3), f(b.Unormal, 2), f(b.Ucharge, 2)]), { pt: 7.5 });
  const rev = [...A.reverse.sources.filter((s) => s.reverse).map((s) => [s.name, f(s.Pnormal, 1), f(s.P, 1), f(s.loading, 0)]), ...A.reverse.branches.filter((b) => b.reverse).map((b) => [b.name, f(b.Pnormal, 1), f(b.Pgen, 1), '—'])];
  if (rev.length) D.table([{ t: tOut('Ters güç: kaynak / dal'), w: 44 }, { t: tOut('P normal kW'), w: 18, align: 'right' }, { t: tOut('P üretimde kW'), w: 18, align: 'right' }, { t: tOut('yüklenme %'), w: 16, align: 'right' }], rev, { pt: 7.5 });
  if (A.sc?.buses?.length) {
    D.table([{ t: tOut('Bara'), w: 26 }, { t: tOut('I"k3 önce kA'), w: 15, align: 'right' }, { t: tOut('I"k3 sonra kA'), w: 15, align: 'right' }, { t: tOut('evirici %'), w: 12, align: 'right' }, { t: 'Icn kA', w: 11, align: 'right' }, { t: tOut('Sonuç'), w: 16 }],
      A.sc.buses.map((b) => [b.name, ...[[b.Ik3a, b.upA], [b.Ik3b, b.upB]].map(([v, up]) => `${up && v != null ? '≤ ' : ''}${f(v == null ? null : v / 1000, 2)}`), f(b.convShare == null ? null : b.convShare * 100, 1), f(b.Icn, 1), b.okAfter == null ? '—' : b.okAfter ? tOut('uygun') : tOut('UYGUN DEĞİL')]), { pt: 7.5 });
  }
  D.table([{ t: tOut('Denetim'), w: 46 }, { t: tOut('Sınır'), w: 14, align: 'right' }, { t: tOut('Bulunan'), w: 14, align: 'right' }, { t: tOut('Sonuç'), w: 22 }],
    A.checks.filter((c) => c.enabled).map((c) => [`${c.id} ${toOut(c.label)}`, c.value == null ? '—' : `${f(c.value, 2)} ${c.unit}`, c.actual == null ? '—' : `${f(c.actual, 2)} ${c.unit}`, c.ok == null ? (toOut(c.note) || tOut('kontrol edilemedi')) : c.ok ? tOut('uygun') : tOut('UYGUN DEĞİL')]), { pt: 7.2 });
  for (const i of A.issues.filter((x) => ['error', 'warning', 'unchecked'].includes(x.severity))) D.para(tOut('{sev}: {text}', { sev: i.severity === 'error' ? tOut('Hata') : i.severity === 'unchecked' ? tOut('Kontrol edilemedi') : tOut('Uyarı'), text: toOut(i.textOut ?? i.text) }), 7.8);
  D.para(tOut('Yöntem: {rise}; {inv}; {sc}; {en50160}. Eşik değerleri kullanıcı doğrulamalıdır.', { rise: DG_REFS.rise, inv: DG_REFS.inv, sc: DG_REFS.sc, en50160: DG_REFS.en50160 }), 7.5, { color: '0.3 0.3 0.35', gap: 0.4 });
}


