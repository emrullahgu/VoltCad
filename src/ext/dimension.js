// Boyutlandırma motoru arayüzü (Dalga 2c-8): BOYUTLANDIR komutu, kablo hesap cetveli CSV, elektrik raporu bölümü,
// kural paketleri ("dimension", "protection") ve pano cetvelindeki "Kesitleri boyutlandır" düğmesinin motora devri.
// Hesap: src/net/dimension.js, src/net/protection.js (DOM'suz) · Belge: docs/features/dimension.md
// Kalıcılık: ayarlar proje eklenti verisinde (project.ext.dimension → .vcad); kilit / paralel / PE / N / SPD / RA / IMD / sistem
// tipi alanları pano ve devre kayıtlarında (pano projesiyle birlikte saklanır).
import {
  registerCommand, registerAction, registerMenuItem, registerExportItem, registerReportSection, registerSysvar, registerInit,
  registerLispInstaller, extData, getHost, drawingName, getShortCircuit, loadFlowResult, getHarmonics,
} from '../ext-api.js';
import { registerPack, getPack } from '../rules.js';
import { isSampleState } from '../harmonics.js';
import { setSizingEngine, setPanelNet, setPanelSc, computeProject } from '../panel.js';
import { setThermalHarm } from '../thermal.js';
import { setAnnexEdition } from '../net/thd3.js';
import { buildNetGraph, powerMismatches } from '../netgraph.js';
import { buildNetModel } from '../net/model.js';
import { analyze, modesOf } from '../net/opmodes.js';
import { rowKey } from '../loadwords.js';
import { scAnalyze, normalizeSc, panelNetSc } from '../net/shortcircuit.js';
import {
  dimensionProject, applyDimension, sizePanelCircuits, dimensionCsv, dimensionPack, normalizeDimSettings, serializeDimSettings,
  summaryText, statusText, governingText, CRITERIA, DIM_CLAUSE, NORM_PROFILES, DIM_DEFAULTS,
  selectivityNames,
} from '../net/dimension.js';
import { protectionPack, normalizeProtSettings, PROT_CLAUSE, SYSTEMS, SPD_TYPES, UW_KV, DISCONNECT_TIMES } from '../net/protection.js';
import * as CAT from './catalog.js';
import { commitCables, lostRouteNote } from '../autocircuit.js';
import { labelReport } from '../routelabel.js';
import { reportFinding, sectionVerdict } from '../rules/calcfind.js';
import { t, tOut, getLang, getOutLang, numLocale, localeNum, tcOut, tc } from '../i18n.js';
import { toOut } from '../i18nout.js';
import { isolateLtr } from '../ui/bidi.js';

const KEY = 'dimension';
let fallback = null;

// ---------------- durum ----------------
function project() { return getHost()?.project?.() || null; }
/** Proje ayarları {dim, prot} (normalize kopya) */
export function dimState() {
  const P = project();
  const raw = P ? (P.ext?.[KEY] || {}) : (fallback ||= {});
  return { dim: normalizeDimSettings(raw.dim), prot: normalizeProtSettings(raw.prot) };
}
function saveState(next) {
  const P = project();
  const data = { dim: serializeDimSettings(next.dim) || {}, prot: normalizeProtSettings(next.prot) };
  if (!P) { fallback = data; return; }
  const o = extData(KEY, {});
  o.dim = data.dim; o.prot = data.prot;
  try { getHost()?.saveProject?.(); } catch { /* yok say */ }
  syncPacks();
}

/** Ayar değişmediyse yazmaz: yalnız Hesapla'ya basmak kayıt sorusu doğurmaz */
function saveIfChanged(next) {
  const key = (s) => JSON.stringify([serializeDimSettings(s.dim) || {}, normalizeProtSettings(s.prot)]);
  if (key(next) !== key(dimState())) saveState(next);
}

// ---------------- sağlayıcılar ----------------
const mdoc = () => getHost()?.modelDoc || getHost()?.doc || null;
/** Çalışma projesi için kısa devre (işletme modları zarfı): kesit değişince yeniden kurulur */
function scProvider(proj) {
  const d = mdoc();
  let G;
  try { G = buildNetGraph(d && typeof d.items === 'object' ? d : null, proj); } catch { G = buildNetGraph(null, proj); }
  const M = buildNetModel({ project: proj, graph: G, net: d?.net ?? null });
  const A = analyze(M);
  return scAnalyze(M, { modes: A.modes, topo: A.topo, settings: normalizeSc(d?.sc2) });
}
/** Yük akışından devre akımı (BOYUTLANDIR'da karşılaştırma; Ib PANO'nunkidir): tüm etkin modlarda dal faz akımlarının en büyüğü (zarf). .refresh(proje): boyutlandırmanın çalışma kopyasıyla yeniden (kesit değişince akım da değişir) */
function ibProvider(graph, work = null) {
  const P = work || project();
  if (!P) return null;
  let modes = [null];
  try {
    const d = mdoc();
    const M = buildNetModel({ project: P, graph: graph(), net: d?.net ?? null });
    const ms = modesOf(M);
    if (ms.length) modes = ms.map((m) => m.id);
  } catch { /* tek mod */ }
  const map = new Map();
  for (const id of modes) {
    let L = null;
    try { L = loadFlowResult({ settings: { diversity: true } /* PANO'daki gibi */, ...(id == null ? {} : { mode: id }), ...(work ? { list: work.list, source: work.source } : {}) }); } catch { L = null; }
    if (!L?.S?.branches || !L.converged || L.issues?.some((i) => i.code === 'lockedChanged')) continue; // kilitli şalteri çeviren mod olamaz (PANO ile aynı)
    for (const b of L.S.branches.values()) {
      if (b.deenergized || !/^B:/.test(b.id)) continue;
      const I = Math.max(...b.mag.slice(0, 3));
      if (!(I > (map.get(b.id) || 0))) continue;
      map.set(b.id, I);
    }
  }
  if (!map.size && !work) return null;
  return Object.assign((pn, row) => map.get(`B:${pn.name}/${rowKey(row)}`) ?? null, { refresh: (proj) => ibProvider(() => buildNetGraph(mdoc() && typeof mdoc().items === 'object' ? mdoc() : null, proj), proj) });
}
/**
 * Harmonik profillerinden devre THDi3 [%]: anahtar "circuit:<pano>/<devre>" ya da etiket "<pano>/<devre>" (birden çoksa en büyüğü);
 * etiket yalnız tek bir devrenin açıklamasıyla birebir aynıysa o devre.
 * thd.total(pn, row): aynı satırların THDi'si [%] (bütün mertebeler; en büyüğü), satır yoksa null.
 * thd.child(pn, row): kendi satırı olmayan tali pano beslemesinde alt devrelerin toplam harmoniği {THDi, THDi3n} (rowHarmonics) ya da null.
 * thd.missing(pn, row, own): bu devreyi ilgilendirebilecek eksik satırların adları — adı başka bir devreyi göstermeyen her eksik satır (own: yalnız adı bu devreyi gösterenler).
 * thd.unassigned: tam girilmiş ama hiçbir devreye bağlanamayan, harmonikli HARMONIK satırları (saf doğrusal satır sayılmaz).
 */
function thdProvider() {
  let prof = [];
  try { prof = getHarmonics() || []; } catch { prof = []; }
  if (isSampleState(project()?.ext?.harmonics)) prof = prof.filter((x) => x.source !== 'harmonics'); // yalnız açılıp kapatılan HARMONIK penceresi
  if (!prof.length) return null;
  const named = (x, k) => x.key === `circuit:${k}` || x.label === k;
  const list = project()?.list || [];
  const known = list.flatMap((p) => [...(p.circuits || []).map((c, i) => `${p.name}/${rowKey(c, i)}`), ...(p.parent ? [`${p.parent}/→${p.name}`] : [])]);
  const byDesc = new Map(); // açıklama → devre; aynı açıklama birden çok devredeyse null
  for (const p of list) for (const c of p.circuits || []) { const d = String(c.desc || '').trim(); if (d) byDesc.set(d, byDesc.has(d) ? null : `${p.name}/${c.no}`); }
  const isLoad = (x) => /^load:/.test(String(x.key)); // HARMONIK penceresinin satırı
  const via = new Map(prof.filter((x) => isLoad(x) && !known.some((k) => named(x, k))).map((x) => [x, byDesc.get(String(x.label || '').trim()) ?? null]));
  const mine = (x, k) => named(x, k) || via.get(x) === k;
  const enBuyuk = (alan) => (pn, row) => {
    const v = prof.filter((x) => mine(x, `${pn.name}/${rowKey(row)}`) && Number.isFinite(x[alan])).map((x) => x[alan]);
    return v.length ? Math.max(...v) : null;
  };
  const thd = enBuyuk('THDi3n');
  thd.total = enBuyuk('THDi');
  const gaps = prof.filter((x) => x.incomplete);
  thd.missing = (pn, row, own = false) => gaps.filter((x) => mine(x, `${pn.name}/${rowKey(row)}`) || (!own && !known.some((k) => mine(x, k)))).map((x) => x.label);
  thd.unassigned = [...via].filter(([x, k]) => k == null && !x.incomplete && (x.THDi > 0 || x.THDi3n > 0)).map(([x]) => ({ label: String(x.label || '').trim() || '—', THDi: x.THDi, THDi3n: x.THDi3n }));
  const alt = new Map(); // alt pano hesabı pano başına bir kez
  thd.child = (pn, row) => {
    if (!alt.has(pn.name)) { const p = list.find((x) => x.name === pn.name); alt.set(pn.name, (p && rowHarmonics(p)) || (() => null)); }
    return alt.get(pn.name)(row);
  };
  return thd;
}
/**
 * Pano ısıl hesabı için satırın harmoniği {THDi, THDi3n} (I1'in yüzdesi): elle girilen THDi3 önceliklidir; HARMONIK satırı olmayan
 * tali pano beslemesinde alt panonun devrelerinin akım ağırlıklı toplamı (aritmetik, güvenli taraf). Bilinen yoksa null.
 */
function rowHarmonics(pn) {
  const P = project(), list = P?.list || [];
  if (!list.includes(pn)) return null;
  const thd = thdProvider();
  if (!thd && !list.some((p) => +p.feeder?.thd3 > 0 || p.circuits?.some((c) => +c.thd3 > 0))) return null;
  let res = null;
  const of = (p, row, d = 0) => {
    const child = row.virtual ? list.find((x) => x.name === String(row.no).replace(/^→/, '')) : null;
    const hand = +(child ? child.feeder?.thd3 : row.thd3) > 0 ? +(child ? child.feeder.thd3 : row.thd3) : null, T = thd?.total(p, row) ?? null;
    if (hand != null || T != null) { const h3 = hand ?? thd(p, row) ?? 0; return { THDi: T == null ? 0 /* yalnız elle THDi3: Ib faz akımının kendisi sayılır (BOYUTLANDIR ile aynı) */ : Math.max(T, h3), THDi3n: h3 }; }
    if (!child || d > 50) return null;
    try { res ||= computeProject(list, P.source); } catch { return null; }
    let w = 0, a = 0, b = 0;
    for (const c of res.get(child.name)?.rows || []) { const I = (+c.I || 0) * (c.phase === '3F' ? 3 : 1), h = I > 0 ? of(child, c, d + 1) : null; w += I; if (h) { a += I * h.THDi; b += I * h.THDi3n; } }
    return a + b > 0 ? { THDi: a / w, THDi3n: b / w } : null;
  };
  return (row) => of(pn, row);
}
setThermalHarm(rowHarmonics);
setAnnexEdition(() => dimState().dim.annexE);
/** Cetvel ile çizimdeki gücü farklı devreler */
function powerProvider(graph) {
  const d = mdoc();
  if (!d || typeof d.items !== 'object') return [];
  try { return powerMismatches(graph()); } catch { return []; }
}
function providers(st = dimState()) {
  let hasSc = false;
  try { hasSc = !!getShortCircuit(); } catch { hasSc = false; }
  const sc = hasSc ? (proj) => { try { return scProvider(proj); } catch { return null; } } : null;
  let G = null; // çizim + pano grafiği iki sağlayıcıda ortak: bir kez kurulur
  const graph = () => { const d = mdoc(); return (G ||= buildNetGraph(d && typeof d.items === 'object' ? d : null, project())); };
  return { settings: st.dim, net: mdoc()?.net ?? null, sc, ib: ibProvider(graph), thd: thdProvider(), power: powerProvider(graph), catalog: (id) => { try { return CAT.lookup(id); } catch { return null; } } };
}

/** dimensionProject + silinen güzergâhın boyuyla hesaplanan devreler (issues 'lostRoute'; out: çıktı dili) */
function dimensionWith(P, opts) {
  const R = dimensionProject(P, opts), d = mdoc(), text = d?.order ? lostRouteNote(d, P.list, t) : '';
  if (text) R.issues.push({ code: 'lostRoute', severity: 'unchecked', text, out: lostRouteNote(d, P.list, tOut) });
  return R;
}
/** Geçerli projede boyutlandırma (uygulamadan). checkOnly: kesit önerilmez, girilen kesitler denetlenir (MESAJLAR DIM.C1…C4 ile aynı) */
export function runDimension(over = {}, checkOnly = false) {
  const P = project();
  if (!P?.list?.length) throw new Error(t('Pano projesi yok — önce pano cetveli oluşturun'));
  const st = dimState();
  const pv = providers(st);
  return dimensionWith(P, { ...pv, settings: { ...st.dim, ...over }, checkOnly });
}

// ---------------- pano cetveli düğmesinin devri ----------------
setPanelNet(() => mdoc()?.net ?? null); // pano denetimleri topraklama sistemini (TN / TT / IT) ağdan okur
let scMemo = null;
setPanelSc((list, src) => { // yalnız geçerli projenin panoları: başka bir pano listesi (örnek, asistan taslağı) çizimin ağına bağlanmaz
  const d = mdoc(), net = d?.net;
  if (!net?.sources?.length && !net?.couplings?.length) return null;
  const own = new Set((project()?.list || []).map((p) => p.name));
  if (own.size !== list.length || list.some((p) => !own.has(p.name))) return null;
  const key = JSON.stringify([list, src, net, d.sc2 ?? null]);
  if (scMemo?.key !== key) scMemo = { key, map: panelNetSc(list, src, net, d.sc2) };
  return scMemo.map;
});
setSizingEngine((pn, onlyIncrease) => {
  const st = dimState();
  if (!st.dim.engine) return null; // eski yol
  const P = project();
  try { return sizePanelCircuits(pn, onlyIncrease, { project: P, ...providers(st) }); } catch (err) { console.warn('Boyutlandırma motoru', err); return null; }
});
registerSysvar('VCBOYUTMOTOR', {
  type: 'int', values: [0, 1], init: 0, desc: t('Pano cetveli "Kesitleri boyutlandır": 1 boyutlandırma motoru (4 ölçüt, BOYUTLANDIR ayarları), 0 eski yol (Iz + %e)'),
  get: () => (dimState().dim.engine ? 1 : 0),
  set: (v) => { const s = dimState(); s.dim.engine = +v === 1; saveState(s); },
});

// ---------------- kural paketleri ----------------
const PROT_PACK = protectionPack(() => ({ settings: dimState().prot, net: mdoc()?.net ?? null }));
const DIM_PACK = dimensionPack(() => { const st = dimState(); return { ...providers(st), settings: st.dim }; });
function syncPacks() { const p = getPack('dimension'); if (p) p.enabled = dimState().dim.findings; }
try { if (!getPack(PROT_PACK.id)) registerPack(PROT_PACK); } catch (err) { console.warn('Koruma kural paketi', err); }
try { if (!getPack(DIM_PACK.id)) registerPack(DIM_PACK); } catch (err) { console.warn('Boyutlandırma kural paketi', err); }
registerInit(() => syncPacks());

/** Sonucu projeye uygular: cetvel, tali pano beslemesi ve linye etiketleri tek geri alma adımında */
function applyToProject(R) {
  return commitCables({ project, saveProject: () => getHost()?.saveProject?.() }, mdoc(), t('Kablo boyutlandırması'), (list) => applyDimension({ list }, R));
}

// ---------------- komutlar ----------------
registerCommand(['BOYUTLANDIR', 'KABLOBOYUTLANDIR', 'OTOBOYUT', 'AUTOSIZE', 'CABLESIZING'], 'dimdialog');
registerCommand(['BOYUTLANDIRCSV', 'KABLOCETVELI', 'SIZINGCSV'], 'dimcsv');
registerAction('dimdialog', () => guard(() => dialog()));
registerAction('dimcsv', () => guard(() => exportCsv()));
registerMenuItem({ label: t('Kablo ve koruma boyutlandırması (4 ölçüt, I²t, PE/N, paralel) — BOYUTLANDIR'), kbd: 'BOYUTLANDIR', run: () => getHost().editor.run('dimdialog') });
registerExportItem({ label: t('Kablo hesap cetveli (CSV)…'), kbd: 'BOYUTLANDIRCSV', run: () => guard(() => exportCsv()) });
function guard(fn) {
  const H = getHost();
  Promise.resolve().then(fn).catch((err) => { console.error(err); H?.toast?.(t('Boyutlandırma: {message}', { message: err.message }), true); });
}
const fileBase = () => String(drawingName() || 'cizim').replace(/\.[^.]+$/, '') || 'cizim';
async function exportCsv(R = null) {
  const H = getHost();
  const r = R || runDimension();
  await H.saveBlob(tOut('{v}_kablo_cetveli.csv', { v: fileBase() }), dimensionCsv(r), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
}

// LISP: (vc:boyut-ozet) → özet dizgisi · (vc:boyut-uygula) → değişiklik sayısı
registerLispInstaller((lisp) => {
  if (typeof lisp?.def !== 'function') return;
  lisp.def('VC:BOYUT-OZET', () => summaryText(runDimension()));
  lisp.def('VC:BOYUT-UYGULA', () => { return applyToProject(runDimension()).done.length; });
});

// ---------------- diyalog ----------------
const nf = (v, d = 2, loc = getLang()) => (v == null || !isFinite(+v) ? '—' : localeNum(+v, numLocale(loc), d));
// girilmemiş PE kesiti faz kesitine eşit sayılır (net/dimension.js): ayrıca yazılmaz
const cfg = (o, loc) => (o?.S != null ? `${o.n > 1 ? `${o.n}×` : ''}${nf(o.S, 1, loc)}${o.Spe != null && o.Spe !== o.S ? `/${nf(o.Spe, 1, loc)}` : ''}${o.SN != null && o.SN !== o.S ? ` N ${nf(o.SN, 1, loc)}` : ''}` : '—');
/** Uygulanan değişiklik: "TP-1/3 2,5→6, In 10→16 A"; yalnız cihaz değiştiyse kesit yazılmaz */
export const changeText = (d) => { const a = cfg(d.from), b = cfg(d.to), dev = d.In ? `In ${d.In[0] == null ? '—' : nf(d.In[0])}→${nf(d.In[1])} A` : ''; return `${d.pano}/${d.no} ${dev && a === b ? dev : `${a}→${b}${dev && ', ' + dev}`}`; };
const ST_COLOR = { ok: 'var(--ok, #2da44e)', bad: 'var(--danger, #d32f2f)', unchecked: 'var(--unchecked)', na: 'var(--muted, #888)' };

async function dialog() {
  const H = getHost();
  const { h } = H;
  const P = project();
  if (!P?.list?.length) throw new Error(t('Pano projesi yok — önce pano cetveli oluşturun'));
  const st = dimState();
  let R = null;
  const dlg = H.$?.('#dlg');
  dlg?.classList?.add('wide'); // 13 sütunlu cetvel ve seçicilik çiftleri dar pencerede kaydırmanın dışında kalıyordu
  try { await H.openDlg((f, resolve, close) => {
    const D = { ...st.dim }, PR = { ...st.prot };
    // Gösterilen sonuç eski ayarındır: atılır. stale: kullanıcı bir sonuç görmüştü; yenisi gösterilmeden uygulanmaz ve dışa aktarılmaz
    let stale = false;
    const changed = () => { if (!R) return; R = null; stale = true; out.replaceChildren(); info.textContent = t('Ayarlar değişti: yeniden "Hesapla"ya basın.'); };
    const save = () => { H.saveProject?.(); changed(); };
    /** Uygula / CSV: güncel sonuç; önizlemesi eskidiyse yenisini gösterir ve null döner */
    const current = () => {
      if (R) return R;
      const again = stale;
      run();
      if (!R || !again) return R;
      H.toast(t('Ayarlar değişti: yeni sonuç gösterildi. Denetleyip düğmeye yeniden basın.'), true);
      return null;
    };
    const sel = (opts, cur, on) => { const s = h('select', { onchange: () => { on(s.value); changed(); } }); for (const [v, l] of opts) s.append(h('option', { value: v, selected: String(cur) === String(v) }, l)); return s; };
    const chk = (obj, k, label, title = '') => { const c = h('input', { type: 'checkbox', checked: !!obj[k], onchange: () => { obj[k] = c.checked; if (!['engine', 'findings', 'report'].includes(k)) changed(); } }); return h('label', { title, style: 'display:inline-flex;gap:4px;align-items:center;margin-right:10px' }, c, label); };
    const numIn = (obj, k, w = 60) => { const i = h('input', { type: 'number', step: 'any', value: obj[k] ?? '', style: `width:${w}px`, onchange: () => { obj[k] = i.value === '' ? '' : +i.value; changed(); } }); return i; };
    const panelSel = sel([['', '—'], ...P.list.map((p) => [p.name, p.name])], D.panel, (v) => { D.panel = v; });
    const out = h('div', { style: 'max-height:52vh;overflow:auto;margin-top:6px' });
    const info = h('p', { class: 'muted', style: 'font-size:11px;margin:4px 0' }, t('Ayarları seçip "Hesapla"ya basın. Sonuç uygulanmadan önce gösterilir.'));
    const run = () => {
      R = null; stale = false; out.replaceChildren();
      try { R = dimensionWith(P, { ...providers({ dim: D, prot: PR }), settings: D }); }
      catch (err) { info.textContent = t('Hesaplanamadı: {message}', { message: err.message }); return; }
      info.textContent = t('{v} · Ik kaynağı: {v2}{v3}', { v: summaryText(R), v2: R.sc ? t('kısa devre hesabı (işletme modları)') : t('pano Ze / Ik3'), v3: R.issues.length ? ' · ' + R.issues.map((i) => i.text).join('; ') : '' });
      renderResults();
      isolateLtr(info); isolateLtr(out);
    };
    const renderResults = () => {
      const rows = R.rows.map((r) => {
        const tgt = targetOf(P, r);
        const lock = h('input', { type: 'checkbox', checked: !!tgt?.sizeLock, title: t('Kesit kilidi (kullanıcı değeri korunur)'), onchange: () => { if (tgt) { tgt.sizeLock = lock.checked || undefined; if (!lock.checked) delete tgt.sizeLock; save(); } } });
        const st4 = ['c1', 'c2', 'c3', 'c4'].map((k) => h('td', { style: `color:${ST_COLOR[r.criteria[k].status]};white-space:nowrap`, title: r.criteria[k].lines.join('\n') }, statusText(r.criteria[k].status)));
        return h('tr', { title: r.notes.join('\n') },
          h('td', {}, lock), h('td', {}, r.pano), h('td', {}, r.no), h('td', { style: 'max-width:140px;overflow:hidden;text-overflow:ellipsis' }, r.desc),
          h('td', { style: 'text-align:right' }, nf(r.Ib, 1)), h('td', { style: 'text-align:right' }, r.In ?? '—'),
          h('td', { style: 'white-space:nowrap' }, r.busway ? '—' : cfg(r.from)), h('td', { style: `white-space:nowrap;${r.changed ? 'font-weight:bold' : ''}` }, r.busway ? '—' : cfg(r.to)),
          ...st4, h('td', {}, governingText(r.governing)));
      });
      const selN = selectivityNames(R.selectivity).map((x) => h('div', { class: x.level === 'yok' ? 'bad' : '', style: `font-size:11.5px${x.level === 'yok' ? '' : ';color:var(--warn)'}` }, `${x.label}: ${x.list.join('; ')}`));
      const sel2 = R.selectivity.length ? h('details', {}, h('summary', {}, t('Seçicilik özeti (TCC): {v}', { v: ['tam', 'kısmi', 'yok', 'bilinmiyor'].map((l) => `${({ tam: t('tam'), kısmi: t('kısmi'), yok: t('yok'), bilinmiyor: t('bilinmiyor') })[l]} ${R.selectivity.filter((s) => s.level === l).length}`).join(', ') })),
        h('table', { class: 'count-table' }, h('tbody', {}, ...R.selectivity.map((s) => h('tr', {}, h('td', {}, s.up), h('td', {}, s.down), h('td', {}, s.text)))))) : null;
      out.replaceChildren(
        h('table', { class: 'count-table' },
          h('thead', {}, h('tr', {}, ...[tc('boyut', 'Kilit'), t('Pano'), t('Devre'), t('Açıklama'), 'Ib A', 'In A', t('Önce'), t('Sonra'), t('Ö1'), t('Ö2'), t('Ö3'), t('Ö4'), t('Belirleyici')].map((tl) => h('th', {}, tl)))),
          h('tbody', {}, ...rows)),
        ...(sel2 ? [sel2, ...selN] : []),
        h('p', { class: 'muted', style: 'font-size:10.5px' }, t('Ö1 aşırı yük, Ö2 kısa devre ısıl (I²t), Ö3 otomatik kesme, Ö4 gerilim düşümü. Hücrenin üstüne gelince bağıntının sayısal açılımı görünür. Kesit gösterimi: n×S/S_PE.')));
    };
    const protRows = () => P.list.map((pn) => {
      pn.spd = pn.spd && typeof pn.spd === 'object' ? pn.spd : {};
      const sysSel = sel([['', t('(üstten / ağdan)')], ...SYSTEMS.map((s) => [s, s])], pn.sys || '', (v) => { if (v) pn.sys = v; else delete pn.sys; save(); });
      const spdSel = sel([['', t('yok')], ...SPD_TYPES.map((tl) => [tl, t('Tip {tl}', { tl })])], pn.spd.type || '', (v) => { pn.spd.type = v; save(); });
      const ch = (k, tl) => { const c = h('input', { type: 'checkbox', checked: !!pn[k], title: tl, onchange: () => { pn[k] = c.checked; save(); } }); return c; };
      const ni = (o, k, w = 52) => { const i = h('input', { type: 'number', step: 'any', value: o[k] ?? '', style: `width:${w}px`, onchange: () => { o[k] = i.value === '' ? '' : +i.value; save(); } }); return i; };
      return h('tr', {}, h('td', {}, pn.name), h('td', {}, sysSel), h('td', {}, ni(pn, 'Ra')), h('td', {}, ch('imd', t('IT: yalıtım izleme cihazı var'))), h('td', {}, ch('mainRcdS', t('Ana KAK S tipi (gecikmeli)'))),
        h('td', {}, spdSel), h('td', {}, ni(pn.spd, 'Up', 46)), h('td', {}, ni(pn.spd, 'Uc', 52)), h('td', {}, ni(pn.spd, 'lead', 46)));
    });
    f.append(
      h('h2', {}, t('Kablo ve koruma boyutlandırması')),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' },
        h('label', {}, t('Kapsam'), sel([['all', t('Tüm ağ')], ['panel', t('Seçili pano')], ['subtree', t('Pano ve alt ağı')]], D.scope, (v) => { D.scope = v; })),
        h('label', {}, t('Pano'), panelSel),
        h('label', {}, t('Sınır profili'), sel(Object.entries(NORM_PROFILES), D.normProfile, (v) => { D.normProfile = v; })),
        h('label', {}, 'PE', sel([['equal', t('faz kesitine eşit')], ['table', t('Tablo 54.2 + adyabatik')], ['keep', t('mevcut değeri koru')]], D.peMode, (v) => { D.peMode = v; })),
        h('label', {}, t('Ek E'), sel([['2009', t('2009 tablosu')], ['2024', 'AMD1:2024']], D.annexE, (v) => { D.annexE = v; }))),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' },
        h('label', {}, t('En çok paralel'), numIn(D, 'maxParallel', 46)), h('label', {}, t('Paralel en küçük S'), numIn(D, 'parMinS', 52)), h('label', {}, t('Tek kablo en büyük S'), numIn(D, 'maxSingleS', 52)),
        h('label', {}, t('Son devre sınırı'), sel([['2017', t('AMD1:2017 (priz ≤ 63 A, diğer ≤ 32 A)')], ['2005', '2005 (≤ 32 A)']], D.finalLimit, (v) => { D.finalLimit = v; PR.finalLimit = v; }))),
      h('div', { style: 'margin:4px 0' },
        chk(D, 'onlyIncrease', t('Yalnız büyüt')), chk(D, 'sizeDevice', t('Cihazı da boyutlandır (In < Ib)')), chk(D, 'allowReducedN', t('İndirilmiş N (524.2.3)')), chk(D, 'peSeparate', t('Ayrı PE (k Tablo A.54.2)')),
        chk(D, 'i2tFallback', t('I²t verisi yoksa Ik²·t kabulü'), t('Akım sınırlayıcı cihazlarda aşırı güvenli taraf; şalterin enerji sınıfı ya da üreticinin I²t değeri PANO penceresinde girilir')),
        chk(D, 'engine', t('Pano "Kesitleri boyutlandır" bu motoru kullansın')), chk(D, 'findings', t('Mesajlar\'a bulgu')), chk(D, 'report', t('Elektrik raporuna ekle'))),
      h('details', {}, h('summary', {}, t('Koruma: sistem tipi, TT RA, IT IMD, KAK, SPD (pano başına)')),
        h('div', { style: 'margin:4px 0' }, chk(PR, 'lps', t('Yapıda dış yıldırımlık (YKS) var')), chk(PR, 'spdRequired', t('Kaynak girişinde SPD zorunlu')),
          h('label', {}, t(' Uw kategorisi '), sel(Object.entries(UW_KV).map(([k, v]) => [k, `${k} (${nf(v)} kV)`]), PR.uwCat, (v) => { PR.uwCat = v; }))),
        h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...[t('Pano'), tc('topraklama', 'Sistem'), 'RA Ω', 'IMD', t('Ana KAK S'), 'SPD', 'Up kV', 'Uc V', t('Bağlantı m')].map((tl) => h('th', {}, tl)))), h('tbody', {}, ...protRows()))),
      info, out,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { saveIfChanged({ dim: D, prot: PR }); run(); } }, t('Hesapla')),
        h('button', { class: 'btn', type: 'button', onclick: () => { const r = current(); if (r) guard(() => exportCsv(r)); } }, 'CSV'),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => {
          saveState({ dim: D, prot: PR });
          if (!current()) return;
          const { done, labels } = applyToProject(R), gone = done.filter((d) => d.i2tOld).map((d) => `${d.pano}/${d.no}`), note = [gone.length ? t('Elle girilen I²t önceki şaltere aitti, silindi: {list}. Yeni şalterin değerini PANO penceresinde girin.', { list: gone.join(', ') }).replace(/[.。]$/, '') : '', done.length && mdoc()?.order ? labelReport(mdoc(), labels) : ''].filter(Boolean).join('. ');
          const lost = R.issues.find((i) => i.code === 'lostRoute')?.text;
          H.toast((done.length ? t('Boyutlandırma uygulandı: {v}{v2}', { v: done.map(changeText).slice(0, 12).join(', '), v2: done.length > 12 ? ` … (+${done.length - 12})` : '' }) + (note ? `. ${note}` : '') : R.counts.bad ? t('Değişiklik yok — yetersiz satırlar var') : R.counts.unchecked ? t('Değişiklik yok — bazı ölçütler kontrol edilemedi') : lost ? t('Değişiklik yok') : t('Değişiklik yok — tüm kesitler uygun')) + (lost ? `. ${lost}` : ''));
          resolve(done); close();
        } }, t('Uygula'))));
    isolateLtr(f); // sağdan sola arayüzde "2×185" ve bağıntılar soldan sağa kalır
  }); } finally { dlg?.classList?.remove('wide'); }
}
function targetOf(P, r) {
  const pn = P.list.find((p) => p.name === r.pano);
  if (!pn) return null;
  if (r.virtual) { const c = P.list.find((p) => p.name === r.child); return c ? (c.feeder = c.feeder || {}) : null; }
  return pn.circuits?.[r.index] || null;
}

// ---------------- elektrik raporu bölümü ----------------
registerReportSection((D, ctx = {}) => {
  const st = dimState();
  if (!st.dim.report || !project()?.list?.length) return;
  const R = runDimension();
  D.heading(tOut('Kablo ve koruma boyutlandırması — 4 ölçüt (IEC 60364-4-41, 4-43, 5-52, 5-54)'), 2);
  D.kv([
    [tOut('Ölçüt 1 — aşırı yük'), `Ib ≤ In ≤ Iz, I2 ≤ 1,45·Iz (${DIM_CLAUSE.overload}); Iz = n·Iz0·kθ·kg (${DIM_CLAUSE.iz}); I2: ${DIM_CLAUSE.i2}`],
    [tOut('Ölçüt 2 — kısa devre ısıl'), tOut('I²t ≤ k²·(n·S)² ({thermal}); k: {k}; t ≥ 0,1 s: I²t = Ik²·t (TCC en geç açma), t < 0,1 s: cihaz I²t verisi (yoksa KONTROL EDİLEMEDİ)', { thermal: DIM_CLAUSE.thermal, k: DIM_CLAUSE.k })],
    [tOut('Ölçüt 3 — otomatik kesme'), tOut('Ik1 min ≥ Ia(t), t: {table411} (son devre: {v}), dağıtım TN 5 s / TT 1 s; KAK: Zs·IΔn ≤ U0, TT RA·IΔn ≤ 50 V', { table411: PROT_CLAUSE.table411, v: DISCONNECT_TIMES.map((r) => `U0 ≤ ${r.maxU0 === Infinity ? '∞' : r.maxU0} V TN ${nf(r.TN)} / TT ${nf(r.TT)} s`).join('; ') })],
    ['Ik1 min', 'Ik1 = cmin·U0/(Zb + Zkablo), Zb = cmin·U0/Ik1min,bara; Zkablo = c·L/(k·n)·(1/S + 1/S_PE), c = 1,2 (PVC) / 1,28 (XLPE)'],
    [tOut('Ölçüt 4 — gerilim düşümü'), tOut('%e = 100·c·I·(R cosφ + X sinφ)/U; sınırlar: {v}', { v: NORM_PROFILES[st.dim.normProfile] })],
    ['PE / N', tOut('{pe}; {n}; harmonik: {annexE} ({annexE2})', { pe: DIM_CLAUSE.pe, n: DIM_CLAUSE.n, annexE: DIM_CLAUSE.annexE, annexE2: st.dim.annexE })],
    [tOut('Sonuç'), toOut(summaryText(R))],
  ], 8.2, 38);
  for (const i of R.issues) if (['zeMismatch', 'powerMismatch', 'harmUnassigned', 'record', 'lostRoute'].includes(i.code)) D.para(tOut('Not: {n}', { n: i.out ?? toOut(i.text) }), 8, { color: '0.45 0.3 0.1' });
  sectionVerdict(ctx, tOut('Boyutlandırma'), { notes: R.issues.filter((i) => i.severity === 'unchecked' && (i.code === 'harmUnassigned' || i.code === 'lostRoute')).map((i) => i.out ?? toOut(i.text)) });
  const ol = getOutLang();
  const f = (v, d = 2) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(ol), { maximumFractionDigits: d }));
  D.table([{ t: tOut('Pano/devre'), w: 15 }, { t: 'Ib A', w: 7, align: 'right' }, { t: 'In A', w: 7, align: 'right' }, { t: 'Iz A', w: 8, align: 'right' }, { t: 'kθ·kg', w: 8, align: 'right' }, { t: tOut('Kesit'), w: 13 }, { t: '%e', w: 7, align: 'right' }, { t: tOut('Ik1min kA'), w: 9, align: 'right' }, { t: tOut('Ö1'), w: 6 }, { t: tOut('Ö2'), w: 6 }, { t: tOut('Ö3'), w: 6 }, { t: tOut('Ö4'), w: 6 }, { t: tOut('Belirleyici'), w: 14 }],
    R.rows.map((r) => {
      const c = r.criteria, iz = c.c1.iz;
      const sh = (s) => ({ ok: 'U', bad: 'Y', unchecked: '?', na: '—' }[s] || s);
      return [`${r.pano}/${r.no}`, f(r.Ib, 1), r.In ?? '—', f(c.c1.Iz, 1), iz?.kt ? f(iz.kt * iz.kg, 2) : '—', cfg(r.to, ol), f(c.c4.pctMax ?? c.c4.pct, 2), f(c.c3.Ik1 != null ? c.c3.Ik1 / 1000 : null, 3), sh(c.c1.status), sh(c.c2.status), sh(c.c3.status), sh(c.c4.status), toOut(governingText(r.governing))];
    }), { pt: 7 });
  D.para(tOut('U: uygun, Y: yetersiz, ?: kontrol edilemedi (veri yok). Kesit: n×S/S_PE (mm²).'), 7.5, { color: '0.3 0.3 0.35' });
  // bağıntıların sayısal açılımı (değişen ya da yetersiz satırlar)
  const det = R.rows.filter((r) => r.changed || !r.ok);
  for (const r of det) {
    D.para(`${r.pano}/${r.no}${r.desc ? ' — ' + r.desc : ''}: ${r.busway ? r.cable : `${cfg(r.from, ol)} → ${cfg(r.to, ol)} mm²`}, ${r.device}, ${r.sys.sys}${r.sys.assumed ? ` ${tOut('(kabul)')}` : ''}`, 8, { bold: true, gap: 0.6 });
    for (const k of ['c1', 'c2', 'c3', 'c4']) for (const l of r.criteria[k].lines) D.para(`${toOut(CRITERIA[k])} [${toOut(statusText(r.criteria[k].status))}]: ${toOut(l)}`, 7.2, { indent: 4, gap: 0.3 });
    for (const n of r.notes) D.para(tOut('Not: {n}', { n: toOut(n) }), 7.2, { indent: 4, gap: 0.3, color: '0.45 0.3 0.1' });
    if (!r.ok) ctx.issues?.push?.(tOut('Boyutlandırma {pano}/{no}: {v} sağlanmıyor', { pano: r.pano, no: r.no, v: ['c1', 'c2', 'c3', 'c4'].filter((k) => r.criteria[k].status === 'bad').map((k) => toOut(CRITERIA[k])).join(', ') }));
  }
  // önerilen kesit projede değildir: yargı girilen kesitlerle verilir (üst kablosu büyütülecek satır da buna dahildir)
  const now = R.counts.changed ? new Map(runDimension({}, true).rows.map((r) => [`${r.pano}/${r.no}`, r])) : new Map(), nowOf = (r) => now.get(`${r.pano}/${r.no}`) || r;
  const prop = R.rows.filter((r) => r.changed);
  if (prop.length) D.para(tOut('Tabloda önerilen kesitler yazılıdır; şu satırlarda projeye uygulanmamıştır: {list}', { list: prop.map((r) => `${r.pano}/${r.no}`).join(', ') }), 8, { bold: true });
  for (const r of R.rows) {
    const q = nowOf(r);
    if (!r.ok || q.ok) continue;
    const a = { pano: r.pano, no: r.no, v: ['c1', 'c2', 'c3', 'c4'].filter((k) => q.criteria[k].status === 'bad').map((k) => toOut(CRITERIA[k])).join(', ') };
    reportFinding(ctx, { code: 'DIM.NOW', severity: 'error', message: r.changed && !r.busway ? tOut('Boyutlandırma {pano}/{no}: girilen kesitle {v} sağlanmıyor; önerilen {to} mm² uygulanmadı', { ...a, to: cfg(r.to, ol) }) : tOut('Boyutlandırma {pano}/{no}: girilen kesitlerle {v} sağlanmıyor; önerilen değişiklikler uygulanmadı', a), clause: '', fix: null });
  }
  const unk = R.rows.filter((r) => r.ok && nowOf(r).ok && (r.status === 'unchecked' || nowOf(r).status === 'unchecked'));
  if (unk.length) reportFinding(ctx, { code: 'DIM.UNCHECKED', severity: 'unchecked', message: tOut('Boyutlandırma: kontrol edilemeyen ölçütü olan satırlar: {list}', { list: unk.map((r) => `${r.pano}/${r.no}`).join(', ') }), clause: '', fix: null });
  if (R.selectivity.length) {
    D.para(tOut('Seçicilik özeti (TCC bantları; kesin değerlendirme üretici tablosuyla):'), 8, { bold: true });
    D.table([{ t: tcOut('koruma', 'Üst'), w: 38 }, { t: tcOut('koruma', 'Alt'), w: 30 }, { t: tOut('Sonuç'), w: 52 }], R.selectivity.map((s) => [s.upOut ?? s.up, s.downOut ?? s.down, s.textOut ?? toOut(s.text)]), { pt: 6.8 });
    for (const x of selectivityNames(R.selectivity, { out: true })) D.para(`${x.label}: ${x.list.join('; ')}`, 7.2, { gap: 0.3 });
  }
});
void DIM_DEFAULTS;
