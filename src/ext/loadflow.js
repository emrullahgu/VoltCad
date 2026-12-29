// Yük akışı arayüzü (YUKAKISI): sağ panelde "Yük akışı" sekmesi, CSV, elektrik raporu bölümü, KAYIPRAPOR akım kaynağı.
// Saf mantık: src/net/loadflow.js (+ src/net/cmatrix.js) · Ağ modeli: src/net/model.js, src/net/opmodes.js
// Belge: docs/features/loadflow.md
//   YUKAKISI, YÜKAKIŞI, YUKAKIS, LOADFLOW, POWERFLOW        sekmeyi açar ve hesaplar
//   YUKAKISICSV, YÜKAKIŞICSV, LOADFLOWCSV                    sonucu CSV olarak dışa aktarır
// Kalıcılık: ayarlar proje eklenti verisinde (project.ext.loadflow → .vcad "panels" ve tarayıcı proje kaydı). DXF'e yazılmaz
// (çizim nesnesi üretmez). Ağ verisi (kaynak, kuplaj, mod) doc.net'tedir (ISLETMEMODU / AGMODELI).
import {
  registerCommand, registerAction, registerMenuItem, registerTab, registerReportSection, registerLossLoadSource, registerLoadFlowProvider,
  registerLispInstaller, registerExportItem, registerCommitHook, extData, getHost, registerDocState,
} from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { buildNetGraph, powerMismatches, withLargerPower } from '../netgraph.js';
import { buildNetModel, resolveBus } from '../net/model.js';
import { modesOf } from '../net/opmodes.js';
import { runLoadFlow, panelNetLoad, panelLineLoad, normalizeLfSettings, lossAdapter, loadFlowCsv, LOAD_MODELS, VD_REFS, REFS, LF_DEFAULTS } from '../net/loadflow.js';
import { computeProject, setPanelLoad, KINDS } from '../panel.js';
import { cableFromRecord } from '../catalog.js';
import * as CAT from './catalog.js';
import { t, tnOut, tn, tOut, N_, numLocale, getOutLang, tc } from '../i18n.js';
import { ayarYaz } from '../karar.js';
import { toOut } from '../i18nout.js';
import { lazyRows, releaseOnLoad, staleMark, studyStamp } from '../ui/studytab.js';
import { sectionFailed, sectionErrors } from '../rules/calcfind.js';

const KEY = 'loadflow';
let fallback = null;
let panelEl = null;

/**
 * Eski proje uyumu: kullanıcı KAYIPRAPOR'da RDF ya da trafo eşzamanlılık katsayısını varsayılandan (1) farklı girmişse ve
 * YUKAKISI henüz hiç yapılandırılmamışsa (project.ext.loadflow yok), "KAYIPRAPOR akımlarını yük akışından al" kapalı başlar —
 * yük akışı akımları bu iki ayarı devre dışı bırakacağından mevcut kayıp toplamları sessizce değişmesin.
 */
function legacyLossDefaults(P) {
  const ls = P?.ext?.losses;
  if (!ls || typeof ls !== 'object') return {};
  const nd = (v) => v != null && v !== '' && Number.isFinite(+v) && +v > 0 && +v !== 1;
  return nd(ls.rdf) || nd(ls.trafoKs) ? { losses: false } : {};
}

/** Salt okunur ayarlar: proje eklenti verisini OLUŞTURMAZ (KAYIPRAPOR kaynağı, rapor, sağlayıcı bunu kullanır) */
export function lfRead() {
  const P = getHost()?.project?.();
  if (!P) return (fallback ||= normalizeLfSettings({}));
  const raw = P.ext?.[KEY];
  return raw ? normalizeLfSettings(raw) : normalizeLfSettings(legacyLossDefaults(P));
}

/** Proje kapsamlı ayarlar (normalize edilmiş; yerinde saklanan nesne). Yoksa oluşturur — yalnız kullanıcı YUKAKISI'yı açınca */
export function lfState() {
  const H = getHost();
  const P = H?.project?.();
  if (!P) return (fallback ||= normalizeLfSettings({}));
  const fresh = !P.ext?.[KEY];
  const raw = extData(KEY, { report: false }); // yeni çalışma: pencereyi açmak rapora bölüm eklemez, kutuyu kullanıcı işaretler
  if (fresh) Object.assign(raw, legacyLossDefaults(P));
  const n = normalizeLfSettings(raw);
  for (const k of Object.keys(raw)) delete raw[k];
  Object.assign(raw, n);
  return raw;
}
registerExtBlank(KEY, lfState);
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };

/** Katalog kaydından kablo R20 / X (Ω/km) */
export function cableLookup(id) {
  try {
    const rec = CAT.lookup?.(id);
    const c = rec ? cableFromRecord(rec) : null;
    return c ? { R20: c.R20, X: c.X } : null;
  } catch { return null; }
}

// ---------------- hesap (önbellekli) ----------------
// birkaç sonuç saklanır: kural denetimi ve BOYUTLANDIR etkin modu, sonra her işletme modunu sorar; tek sonuç saklanınca her soru yeniden çözülürdü
const MEMO_MAX = 4;
const memo = new Map(); // girdi anahtarı → {L, M, res, list}
registerDocState({ key: 'loadflowMemo', restore: () => { memo.clear(); } }); // Ü5.9: önbellek başka çizimin sonucunu vermesin
/**
 * Geçerli proje + çizim + doc.net için yük akışı.
 * @param {{list?, source?, settings?, mode?, project?}} ctx
 * @returns {{L, M, res}|null}
 */
export function computeLoadFlow(ctx = {}) {
  const H = getHost();
  const P = ctx.project || H?.project?.() || { list: [], source: null };
  const list = ctx.list || P.list || [];
  const source = ctx.source !== undefined ? ctx.source : P.source;
  const mdoc = H?.modelDoc || H?.doc || null;
  const st = normalizeLfSettings({ ...(ctx.settings ? { ...lfRead(), ...ctx.settings } : lfRead()) });
  const mode = ctx.mode ?? st.mode;
  // sonuç saklanırken yeniden kurulur: hesap, projenin kataloğunu depoya ilk kez yükleyebilir
  const keyOf = () => { try { return JSON.stringify([list, source, mdoc?.net ?? null, st, mode, mdoc?.items?.size ?? 0, P.ext?.demand ?? null, studyStamp(mdoc, P, CAT.S.store.version)]); } catch { return null; } };
  const key = keyOf();
  if (key && memo.has(key)) return memo.get(key);
  const project = { list, source };
  let G;
  try { G = buildNetGraph(mdoc && typeof mdoc.items === 'object' ? mdoc : null, project); } catch { G = buildNetGraph(null, project); }
  const M = buildNetModel({ project, graph: G, net: mdoc?.net ?? null });
  let res = null;
  try { res = computeProject(withLargerPower(list, powerMismatches(G)), source); } catch { res = null; }
  const L = runLoadFlow({ M, mode, settings: st, lookup: cableLookup, panelRes: res });
  const val = { L, M, res, list };
  if (key) { while (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value); memo.set(keyOf(), val); }
  return val;
}

// pano cetveli: ana şalter ve besleme, işletme modlarının en büyük giriş akımıyla denetlenir. Yalnız geçerli projenin panoları (setPanelSc ile aynı kural)
let loadMemo = null;
setPanelLoad((list, src, panelRes) => {
  const H = getHost(), P = H?.project?.(), d = H?.modelDoc || H?.doc, net = d?.net;
  const own = new Set((P?.list || []).map((p) => p.name));
  if (own.size !== list.length || list.some((p) => !own.has(p.name))) return null;
  const settings = { ...lfRead(), diversity: true }, key = JSON.stringify([list, src, net ?? null, settings, P?.ext?.demand ?? null, CAT.S.store.version]);
  if (loadMemo?.key !== key) {
    const o = { settings, lookup: cableLookup, panelRes };
    // tek kaynaklı ağda yük akışı yalnız ek denetimdir: kurulamazsa cetvelin kendi sonucu geçerli kalır, yapılamadığı notla yazılır (loadFlowNote)
    const line = () => { try { return panelLineLoad(list, src, net, o); } catch (err) { console.warn('Pano hat akımı', err); return Object.assign(new Map(), { ib: Object.assign(new Map(), { fail: [{ k: 'calc', mode: '' }] }) }); } };
    loadMemo = { key, map: net?.sources?.length || net?.couplings?.length ? panelNetLoad(list, src, net, o) : line() };
  }
  return loadMemo.map;
});

// çizim değişince (yük sembolleri ΣGUC) önbellek geçersiz
registerCommitHook(() => { memo.clear(); });
releaseOnLoad({ key: KEY, panel: () => panelEl, clear: () => memo.clear(), render: (el) => render(el) });
const watch = staleMark(() => [lfRead()]);

// ---------------- kayıtlar ----------------
registerCommand(['YUKAKISI', 'YÜKAKIŞI', 'YUKAKIS', 'YÜKAKIŞ', 'LOADFLOW', 'POWERFLOW'], 'loadflow');
registerCommand(['YUKAKISICSV', 'YÜKAKIŞICSV', 'LOADFLOWCSV'], 'loadflowcsv');
registerAction('loadflow', () => showTab());
registerAction('loadflowcsv', () => { exportCsv().catch((err) => getHost()?.toast?.(t('Yük akışı CSV: {message}', { message: err.message }), true)); });
registerMenuItem({ label: t('Yük akışı (faz bazında, fazörsel ΔU) — YUKAKISI'), kbd: 'YUKAKISI', run: () => getHost().editor.run('loadflow') });
registerExportItem({ label: t('Yük akışı sonuçları (CSV)…'), kbd: 'YUKAKISICSV', run: () => getHost().editor.run('loadflowcsv') });
registerTab({ key: KEY, label: t('Yük akışı'), render: (el) => { panelEl = el; try { render(el); } catch (err) { console.warn('Yük akışı sekmesi', err); } } });

// KAYIPRAPOR: akımlar yük akışından (ayar kapalıysa ya da hesap yapılamazsa null → devre Ib yedeği)
registerLossLoadSource(({ list, source } = {}) => {
  const H = getHost();
  if (!H?.project?.()) return null;
  const st = lfRead(); // ext verisi oluşturmaz (rapor bölümünü kendiliğinden açmasın)
  if (!st.losses) return null;
  const r = computeLoadFlow({ list, source });
  if (!r?.L?.converged || !r.L.S.sources.size) return null;
  const a = lossAdapter(r.L, r.M);
  // yük akışı akımları ve kaynak |S| kullanılır: KAYIPRAPOR'un RDF ve trafo ks ayarları bu durumda etkisizdir
  // not ayrı alan (ileti kimliği): arayüzde t(), raporda tOut() ile etikete eklenir (losses.js computeAll)
  if (a && a.label) a.note = a.transformerKVA != null ? N_(' — RDF ve trafo eşzamanlılık katsayısı uygulanmaz') : N_(' — RDF uygulanmaz');
  return a;
});
// Sonraki birimler: ext-api loadFlowResult({mode?, settings?, list?, source?})
registerLoadFlowProvider((opts = {}) => {
  if (!getHost()?.project?.()) return null;
  return computeLoadFlow({ mode: opts.mode, settings: opts.settings, list: opts.list, source: opts.source })?.L || null;
});
// LISP: (vc:loadflow-du) → en büyük yük ΔU [%] · (vc:loadflow-bus "ADP") → (U1 U2 U3) V
registerLispInstaller((lisp) => {
  if (typeof lisp?.def !== 'function') return;
  lisp.def('VC:LOADFLOW-DU', () => { const L = computeLoadFlow()?.L; if (!L?.converged) return null; let m = null; for (const l of L.S.loads.values()) if (l.energized && !l.meta?.cap && (m == null || l.dU > m)) m = l.dU; return m; });
  lisp.def('VC:LOADFLOW-BUS', ([a]) => { const r = computeLoadFlow(); const k = r && resolveBus(r.M, String(a ?? '')); const n = k && r.L.converged && r.L.S.nodes.get(k); return n?.energized ? n.mag.slice() : null; });
});

function showTab() {
  const b = typeof document !== 'undefined' && document.querySelector?.(`.tab[data-tab="x-${KEY}"]`);
  if (b) b.click(); else if (panelEl) render(panelEl);
}

export async function exportCsv() {
  const H = getHost();
  const r = computeLoadFlow();
  if (!r?.L) { H.toast(t('Yük akışı hesaplanamadı'), true); return; }
  const name = String(H.app?.fileName || 'proje').replace(/\.[^.]+$/, '');
  await H.saveBlob(`${name}_yukakisi.csv`, loadFlowCsv(r.L), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
}

// ---------------- sekme ----------------
const WARN = 'color:var(--warn)';
const SEVC = { error: 'var(--danger)', warn: 'var(--warn)', info: 'var(--muted)', unchecked: 'var(--unchecked)', dimfail: 'var(--danger)' };
const NOTE = () => t('Yük akışı geri/ileri süpürme ile faz bazında (L1, L2, L3, N) karmaşık olarak çözülür. Pano eşzamanlılık katsayısı ks, PANO ile aynı kabulle baranın giriş dalına uygulanır (devreler tam yükte). 3F yükler üçgen eşdeğeriyle (nötr akımı çekmez), 1F yükler faz-nötr bağlanır. Kablo direnci R(θ) = R20·[1 + α(θ − 20)] (R20: IEC 60228 ya da katalog), reaktans katalogdan ya da pano x alanından alınır; karşılıklı endüktans ve PE/toprak dönüş yolu ihmal edilir. Trafo ve şebeke empedansı c = 1 ile (K düzeltmesiz) alınır; jeneratör ve eviriciler uç gerilimi ayarlı ideal kaynaktır. "ΔU yaklaşık" aynı akım, R ve X ile GERILIMDUSUMU biçimindeki doğrusal formüldür; "Σ%e PANO" pano cetvelindeki (k = 56, ks dahil) değerdir. Sonuçlar tasarım kontrolüdür; ölçüm ve üretici verisi esastır.');

export function render(el) {
  const H = getHost();
  if (!H?.h) return;
  const { h, fmt } = H;
  const st = lfState();
  const f = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : fmt(v, d));
  const rerender = () => { persist(); render(el); };
  const set = (k, v) => { st[k] = v; rerender(); };
  const numIn = (o, k, a = {}) => h('input', { type: 'number', step: 'any', value: o[k] === '' || o[k] == null ? '' : String(o[k]), style: 'width:80px', ...a, onchange: (e) => { if (ayarYaz(e.target, st, o, k, normalizeLfSettings, H.toast)) rerender(); } });
  const selIn = (o, k, opts, a = {}) => h('select', { ...a, onchange: (e) => { const v = e.target.value; o[k] = v === '' ? null : v; rerender(); } }, ...opts.map(([v, l]) => h('option', { value: v == null ? '' : String(v), selected: String(o[k] ?? '') === String(v ?? '') }, l)));
  const chk = (o, k, label) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!o[k], onchange: (e) => { o[k] = e.target.checked; rerender(); } }), label);
  const title = (x) => h('div', { class: 'section-title', style: 'margin:10px 0 4px;font-weight:700' }, x);

  let r = null, err = null;
  try { r = computeLoadFlow(); } catch (e) { err = e; console.warn('Yük akışı', e); }
  const M = r?.M, L = r?.L;
  // ---- ayarlar ----
  const g = h('div', { class: 'prop-grid', style: 'grid-template-columns:minmax(110px,45%) 1fr' });
  const add = (l, e, tip = null) => g.append(h('label', { title: tip }, l), e);
  const modes = M ? modesOf(M, { all: true }) : [];
  add(t('İşletme modu'), selIn(st, 'mode', [[null, M?.net?.activeMode ? t('Etkin mod ({mode})', { mode: M.net.activeMode }) : t('Etkin mod')], ...modes.filter((m) => !m.implicit).map((m) => [m.id, m.name])]), t('Modlar ISLETMEMODU ile tanımlanır'));
  add(t('İletken sıcaklığı θ [°C]'), numIn(st, 'thetaVd'), t('ΔU / yük akışı için (varsayılan 55 °C). Kesme koşulu için θ ayrı tutulur.'));
  add(t('Kesme koşulu θ [°C]'), numIn(st, 'thetaCut'), t('Bilgi: dal R değerleri bu sıcaklıkta da hesaplanır (boyutlandırma birimi kullanır)'));
  add(t('R20 kaynağı'), selIn(st, 'rMode', [['iec60228', t('IEC 60228 tablosu (katalog önce)')], ['rho', 'ρ20/S']]));
  add(t('ΔU referansı'), selIn(st, 'vdRef', Object.entries(VD_REFS)));
  add(t('Yük modeli'), selIn(st, 'model', Object.entries(LOAD_MODELS)));
  for (const [k, l] of Object.entries(KINDS)) add(`  ${l}`, selIn(st.models, k, [[null, t('(varsayılan)')], ...Object.entries(LOAD_MODELS)]));
  add(t('Kaynak gerilimi Uop [%]'), numIn(st, 'Uop'), t('Şebeke / OG tarafı işletme gerilimi (anma = %100)'));
  add(t('Trafo kademesi [%]'), numIn(st, 'tap'), t('+: AG boşta gerilimi yükselir'));
  add(t('Bara gerilim bandı [%]'), h('span', {}, numIn(st, 'Umin', { style: 'width:60px' }), ' … ', numIn(st, 'Umax', { style: 'width:60px' })));
  g.append(h('div', { style: 'grid-column:1/-1' }, chk(st, 'diversity', t('Pano eşzamanlılık katsayısını (ks) bara girişine uygula'))));
  g.append(h('div', { style: 'grid-column:1/-1' }, chk(st, 'losses', t('KAYIPRAPOR akımlarını yük akışından al'))));
  g.append(h('div', { style: 'grid-column:1/-1' }, chk(st, 'report', t('Elektrik hesap raporuna ekle'))));
  // kaynak başına gerilim / kademe
  const srcRows = M ? M.sources.map((sid) => {
    const n = M.nodes.get(sid), k = sid.replace(/^SRC:/, '');
    const o = (st.sources[k] ||= {});
    return h('tr', {}, h('td', {}, n.name), h('td', {}, numIn(o, 'Uop', { placeholder: String(st.Uop), style: 'width:60px' })), h('td', {}, /trafo/.test(n.srcKind) ? numIn(o, 'tap', { placeholder: String(st.tap), style: 'width:60px' }) : '—'));
  }) : [];
  // kompanzasyon
  const busOpts = M ? [...M.nodes.values()].filter((n) => n.kind === 'bus').map((n) => [n.name, n.name]) : [];
  const compRows = st.comp.map((c, i) => h('tr', {},
    h('td', {}, h('input', { type: 'checkbox', checked: c.on !== false, onchange: (e) => { c.on = e.target.checked; rerender(); } })),
    h('td', {}, selIn(c, 'bus', busOpts.length ? busOpts : [[c.bus, c.bus]])),
    h('td', {}, selIn(c, 'mode', [['auto', t('Otomatik (hedef cos φ)')], ['fixed', t('Sabit Qc')]])),
    h('td', {}, c.mode === 'fixed' ? numIn(c, 'Qc', { placeholder: 'kvar', style: 'width:60px' }) : numIn(c, 'cos2', { step: '0.01', style: 'width:60px' })),
    h('td', {}, c.mode === 'fixed' ? '—' : numIn(c, 'Qinst', { placeholder: t('oto'), style: 'width:60px' })),
    h('td', {}, c.mode === 'fixed' ? '—' : h('span', {}, numIn(c, 'steps', { style: 'width:40px' }), selIn(c, 'pattern', [['1:1', '1:1'], ['1:2:2', '1:2:2'], ['1:2:4', '1:2:4']]))),
    h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: () => { st.comp.splice(i, 1); rerender(); } }, t('Sil')))));
  const addComp = h('button', { class: 'btn small', type: 'button', onclick: () => { st.comp.push({ bus: busOpts[0]?.[0] || '', mode: 'auto', cos2: 0.95, steps: 5, pattern: '1:2:2', round: 2.5, on: true }); rerender(); } }, t('+ Kompanzasyon'));
  const kids = [
    h('div', { class: 'row', style: 'gap:6px;margin-bottom:6px' },
      h('button', { class: 'btn small primary', type: 'button', onclick: () => { memo.clear(); render(el); } }, t('Yeniden hesapla')),
      h('button', { class: 'btn small', type: 'button', onclick: () => exportCsv().catch((e) => H.toast(e.message, true)) }, t('CSV')),
      h('button', { class: 'btn small', type: 'button', onclick: () => { Object.assign(st, normalizeLfSettings({ ...LF_DEFAULTS, comp: [] })); rerender(); } }, t('Varsayılanlar'))),
    title(t('Ayarlar')), g,
    srcRows.length ? h('table', { class: 'count-table', style: 'font-size:11px;margin-top:4px' }, h('thead', {}, h('tr', {}, h('th', {}, tc('elektrik', 'Kaynak')), h('th', {}, 'Uop %'), h('th', {}, t('Kademe %')))), h('tbody', {}, ...srcRows)) : null,
    title(t('Kompanzasyon (bara)')),
    compRows.length ? h('table', { class: 'count-table', style: 'font-size:11px' }, h('thead', {}, h('tr', {}, ...['', t('Bara'), tc('ayar', 'Mod'), 'cos φ2 / Qc', t('Kurulu kvar'), t('Kademe'), ''].map((x) => h('th', {}, x)))), h('tbody', {}, ...compRows)) : h('div', { class: 'muted' }, t('Kompanzasyon tanımlı değil.')),
    h('div', { class: 'row' }, addComp),
  ];
  if (err) kids.push(h('div', { class: 'bad' }, t('Hesap hatası: {message}', { message: err.message })));
  if (L) kids.push(...resultNodes(L, M, { h, f }));
  kids.push(h('p', { class: 'note' }, NOTE()));
  el.replaceChildren(...kids.filter(Boolean));
  watch(el);
}

function resultNodes(L, M, { h, f }) {
  const out = [];
  const S = L.S, tot = L.totals;
  const title = (x) => h('div', { class: 'section-title', style: 'margin:10px 0 4px;font-weight:700' }, x);
  const tbl = (head, items, row = (x) => x) => { const Z = lazyRows(h, items, row); return h('div', { style: 'overflow:auto;max-height:34vh', onscroll: Z.scroll }, h('table', { class: 'count-table', style: 'font-size:11px' },
    h('thead', {}, h('tr', {}, ...head.map((x) => h('th', {}, x)))), Z.body)); };
  const td = (v, right = true) => h('td', { style: right ? 'text-align:right' : '' }, v);
  out.push(title(t('Sonuç — {mode}', { mode: L.mode?.name || t('normal') })));
  out.push(h('div', {}, L.converged ? tn('Yakınsadı: {n} iterasyon', L.iterations) : h('span', { class: 'bad' }, t('Yakınsamadı')),
    t('  ·  Pyük = {Pload} kW, Qyük = {Qload} kvar  ·  kaynak P = {Psrc} kW, cos φ = {cos}  ·  kayıp (dallar) {Ploss} kW, kaynak içi {PlossSrc} kW', { Pload: f(tot.Pload, 2), Qload: f(tot.Qload, 2), Psrc: f(tot.Psrc, 2), cos: f(tot.cos, 3), Ploss: f(tot.Ploss, 3), PlossSrc: f(tot.PlossSrc, 3) })));
  for (const i of L.issues) out.push(h('div', { style: `color:${SEVC[i.severity] || 'inherit'};font-size:11px` }, `${i.severity === 'error' ? '✖' : i.severity === 'warn' ? '⚠' : i.severity === 'unchecked' ? '?' : 'ℹ'} ${i.text}`));
  // kaynaklar
  out.push(title(t('Kaynaklar')));
  out.push(tbl([tc('elektrik', 'Kaynak'), 'S kVA', 'cos φ', 'I1 / I2 / I3 A', 'IN A', t('Yüklenme %')], [...S.sources.values()].map((s) => h('tr', {}, td(s.name, false), td(f(s.kVA, 1)), td(f(s.cos, 3)), td(s.mag.map((x) => f(x, 1)).join(' / ')), td(f(s.In, 1)), td(f(s.loadingMax, 0) + (s.loadPhase ? ` (${s.loadPhase})` : ''))))));
  // baralar
  const buses = [...S.nodes.values()].filter((n) => M.nodes.get(n.id)?.kind === 'bus');
  out.push(title(t('Bara gerilimleri (faz-nötr)')));
  out.push(tbl([t('Bara'), 'U1 V ∠°', 'U2 V ∠°', 'U3 V ∠°', 'ΔU max %', 'Σ%e PANO', 'VUF %'], buses.map((n) => n.energized
    ? h('tr', { 'data-bus': n.id }, td(n.name, false), ...[0, 1, 2].map((i) => td(`${f(n.mag[i], 1)} ∠${f(n.ang[i], 1)}`)), td(f(Math.max(...n.dU), 2)), td(f(n.dUpanel, 2)), td(f(n.vuf, 2)))
    : h('tr', {}, td(n.name, false), h('td', { colspan: 6, class: 'muted' }, t('enerjisiz'))))));
  // yükler
  const loads = [...S.loads.values()].filter((l) => !l.meta?.cap).sort((a, b) => (b.dU ?? -1) - (a.dU ?? -1));
  out.push(title(t('Yükler — gerilim ve ΔU (fazörsel / yaklaşık)')));
  out.push(tbl([t('Devre'), t('Faz'), t('Model'), 'U V', t('ΔU fazör %'), t('ΔU yaklaşık %'), 'Σ%e PANO', t('Sınır %'), 'I A'], loads, (l) => {
    const m = l.meta || {};
    if (!l.energized) return h('tr', {}, td(`${m.name || l.id}`, false), td(l.conn, false), h('td', { colspan: 7, class: 'muted' }, t('enerjisiz')));
    const over = l.okVd === false, unk = m.limT != null && l.okVd == null;
    return h('tr', { 'data-load': l.id }, td(`${m.name || l.id}${m.desc ? ' ' + m.desc : ''}`, false), td(l.conn, false), td(l.model, false), td(f(l.Umin, 1)),
      h('td', { style: 'text-align:right', class: over ? 'bad' : '', title: l.missing?.length ? `${t('Kontrol edilemedi')}: ${l.missing.join(', ')}` : unk ? t('Kontrol edilemedi') : '' }, (l.missing?.length ? '≥ ' : '') + f(l.dU, 2) + (unk ? ' ?' : '')), td(f(l.dUapprox, 2)), td(f(l.dUpanel, 2)), td(f(m.limT, 1)), td(f(Math.max(...l.mag), 1)));
  }));
  // dallar
  const brs = [...S.branches.values()].filter((b) => !b.deenergized);
  out.push(title(t('Dallar — akım (nötr dahil), güç, kayıp')));
  out.push(tbl([t('Dal'), 'I1 / I2 / I3 A', 'IN A', 'P kW', 'Q kvar', t('Kayıp W'), t('ΔU fazör %'), t('ΔU yaklaşık %')], brs, (b) => h('tr', { 'data-branch': b.id },
    td(`${b.name}${b.link ? t(' (göz)') : ''}`, false), td(b.mag.slice(0, 3).map((x) => f(x, 1)).join(' / ')), td(f(b.In, 1)), td(f(b.P, 2)), td(f(b.Q, 2)), td(f(b.loss.P, 1)), td(f(Math.max(...b.dU), 3)), td(f(b.dUapprox, 3)))));
  // kompanzasyon
  if (L.comp.length) {
    out.push(title(t('Kompanzasyon etkisi')));
    out.push(tbl([t('Bara'), 'P kW', t('cos φ önce'), t('Qgerek kvar'), t('Qdevrede kvar'), t('Kurulu kvar'), t('cos φ sonra'), t('Imax önce → sonra A'), 'h_r'], L.comp.map((c) => h('tr', {},
      td(c.name, false), td(f(c.P, 1)), td(f(c.cos1, 3)), td(f(c.Qneed, 1)), td(f(c.Qsw, 1)), td(f(c.installed, 1)), td(f(c.cos2got, 3)),
      td(`${f(c.before?.I ? Math.max(...c.before.I) : null, 1)} → ${f(c.after?.I ? Math.max(...c.after.I) : null, 1)}`), td(f(c.rez?.hr, 2))))));
    if (L.base) out.push(h('div', { style: 'font-size:11px' }, t('Kaynak cos φ: {cos} → {cos2}  ·  dal kayıpları: {Ploss} → {Ploss2} kW', { cos: f(L.base.totals.cos, 3), cos2: f(tot.cos, 3), Ploss: f(L.base.totals.Ploss, 3), Ploss2: f(tot.Ploss, 3) })));
    if (L.comp.some((c) => c.mode !== 'fixed' && c.Qother > 0)) out.push(h('div', { style: 'font-size:11px' }, t('Otomatik grupta Qgerek, aynı barada ve altında devrede olan öbür gruplar düşülerek yazılır.')));
  }
  return out;
}

// ---------------- elektrik hesap raporu ----------------
registerReportSection((D, ctx = {}) => {
  const H = getHost();
  const raw = H?.project?.()?.ext?.[KEY];
  if (!raw || raw.report === false) return;
  let r;
  try { r = computeLoadFlow({ list: ctx.list, source: ctx.src }); } catch (err) { const msg = tOut('Yük akışı hesaplanamadı: {message}', { message: err.message }); D.para(msg, 9); sectionFailed(ctx, msg); return; }
  const L = r?.L;
  if (!L) return;
  lfReport(D, L, r.M);
  sectionErrors(ctx, tOut('Yük akışı'), L.issues, toOut);
});

/** Rapor bölümü (PdfDoc) — test edilebilir */
export function lfReport(D, L, M, { top = 25 } = {}) {
  const f = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: 0, maximumFractionDigits: d }));
  const S = L.S, tot = L.totals, st = L.settings;
  D.heading(tOut('Yük akışı (faz bazında) ve fazörsel gerilim düşümü'), 2);
  D.kv([
    [tOut('İşletme modu'), L.mode?.name || tOut('normal')],
    [tOut('Yöntem'), tOut('Geri/ileri süpürme, faz (L1, L2, L3, N) bazında karmaşık; göz / paralel kaynak: kırılma noktası yöntemi')],
    [tOut('Yakınsama'), L.converged ? tnOut('{n} iterasyon', L.iterations) : tOut('YAKINSAMADI')],
    [tOut('İletken sıcaklığı'), `θ = ${f(st.thetaVd, 0)} °C (R(θ) = R20·[1 + α(θ − 20)]; R20: ${st.rMode === 'rho' ? 'ρ20/S' : tOut('IEC 60228 / katalog')})`],
    [tOut('ΔU referansı'), toOut(VD_REFS[st.vdRef])],
    [tOut('Eşzamanlılık'), st.diversity ? tOut('pano ks bara girişinde (PANO ile aynı)') : tOut('uygulanmadı')],
    [tOut('Toplamlar'), tOut('Pyük {Pload} kW, Qyük {Qload} kvar; kaynak P {Psrc} kW, cos φ {cos}; kayıp (dallar) {Ploss} kW', { Pload: f(tot.Pload, 2), Qload: f(tot.Qload, 2), Psrc: f(tot.Psrc, 2), cos: f(tot.cos, 3), Ploss: f(tot.Ploss, 3) })],
  ], 8.5, 40);
  const buses = [...S.nodes.values()].filter((n) => n.energized && M.nodes.get(n.id)?.kind === 'bus');
  D.table([{ t: tOut('Bara'), w: 26 }, { t: 'U1 V', w: 12, align: 'right' }, { t: 'U2 V', w: 12, align: 'right' }, { t: 'U3 V', w: 12, align: 'right' }, { t: 'ΔU max %', w: 13, align: 'right' }, { t: tOut('Σ%e (pano)'), w: 13, align: 'right' }, { t: 'VUF %', w: 12, align: 'right' }],
    buses.map((n) => [n.name, f(n.mag[0], 1), f(n.mag[1], 1), f(n.mag[2], 1), f(Math.max(...n.dU), 2), f(n.dUpanel, 2), f(n.vuf, 2)]), { pt: 7.5 });
  const all = [...S.loads.values()].filter((l) => l.energized && !l.meta?.cap), loads = all.sort((a, b) => b.dU - a.dU).slice(0, top);
  if (loads.length) {
    D.para(tnOut('En büyük gerilim düşümlü {n} yük (fazörsel ΔU ile yaklaşık formül karşılaştırması):', loads.length) + (loads.length < all.length ? ` (${loads.length} / ${all.length})` : ''), 8.5);
    D.table([{ t: tOut('Devre'), w: 30 }, { t: tOut('Faz'), w: 8 }, { t: 'U V', w: 11, align: 'right' }, { t: tOut('ΔU fazör %'), w: 13, align: 'right' }, { t: tOut('ΔU yaklaşık %'), w: 13, align: 'right' }, { t: 'Σ%e PANO', w: 13, align: 'right' }, { t: tOut('Sınır %'), w: 12, align: 'right' }],
      loads.map((l) => [`${l.meta?.name || l.id}${l.meta?.desc ? ' ' + l.meta.desc : ''}`, l.conn, f(l.Umin, 1), (l.missing?.length ? '≥ ' : '') + f(l.dU, 2), f(l.dUapprox, 2), f(l.dUpanel, 2), f(l.meta?.limT, 1)]), { pt: 7.2 });
  }
  const nb = [...S.branches.values()].filter((b) => !b.deenergized); // penceredeki dalların tümü: kayıp toplamı tablodan izlenebilir
  if (nb.length) D.table([{ t: tOut('Dal'), w: 34 }, { t: 'I1/I2/I3 A', w: 24, align: 'right' }, { t: 'IN A', w: 10, align: 'right' }, { t: 'P kW', w: 10, align: 'right' }, { t: tOut('Kayıp W'), w: 11, align: 'right' }, { t: 'ΔU %', w: 11, align: 'right' }],
    nb.map((b) => [b.name, b.mag.slice(0, 3).map((x) => f(x, 1)).join(' / '), f(b.In, 1), f(b.P, 2), f(b.loss.P, 1), f(Math.max(...b.dU), 2)]), { pt: 7.2 });
  if (L.comp.length) {
    D.table([{ t: tOut('Kompanzasyon'), w: 24 }, { t: tOut('cos φ önce'), w: 13, align: 'right' }, { t: tOut('Qdevrede kvar'), w: 15, align: 'right' }, { t: tOut('cos φ sonra'), w: 13, align: 'right' }, { t: tOut('Imax önce→sonra A'), w: 20, align: 'right' }, { t: 'h_r', w: 10, align: 'right' }],
      L.comp.map((c) => [c.name, f(c.cos1, 3), f(c.Qsw, 1), f(c.cos2got, 3), `${f(c.before?.I ? Math.max(...c.before.I) : null, 0)} → ${f(c.after?.I ? Math.max(...c.after.I) : null, 0)}`, f(c.rez?.hr, 2)]), { pt: 7.5 });
  }
  for (const i of L.issues.filter((x) => x.severity !== 'info')) D.para(`${i.severity === 'error' ? tOut('Hata') : i.severity === 'unchecked' ? tOut('Kontrol edilemedi') : tOut('Uyarı')}: ${toOut(i.text)}`, 7.8);
  D.para(tOut('Kaynaklar: {r20}; {alpha}; {trafo}; {method}.', { r20: REFS.r20, alpha: REFS.alpha, trafo: REFS.trafo, method: REFS.method }), 7.5,
 { color: '0.3 0.3 0.35', gap: 0.4 });
}
