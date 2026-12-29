// Ağ görünümleri + mod paftaları (S21), belge CSV listeleri (S22 kalanı) ve AGTASARIM sihirbazı (S23) — arayüz (Dalga 3D).
// Saf mantık: src/net/views.js (paftalar), src/export/net/doccsv.js (CSV), src/net/agwizard.js (sihirbaz)
// Belge: docs/features/agtasarim.md
//   AGTASARIM, AĞTASARIM, AGSIHIRBAZ, AĞSİHİRBAZ, NETWIZARD     sihirbaz: kaynak → ana pano → beslemeler → BOYUTLANDIR → rapor
//   AGGORUNUM, AĞGÖRÜNÜM, MODPAFTA, NETVIEWS, NETVIEW            işletme modu başına tek hat paftası (görünüm katmanlarıyla)
//   AGBELGE, AĞBELGE, AGBELGECSV, NETDOCCSV                       cihaz / ayar / kısa devre / bara-kablo / seçicilik listeleri (CSV, ZIP)
// Her adımda ve pafta üretiminde çizim değişikliği önce applyOps dry-run ile önizlenir (+N nesne, katmanlar); "Uygula" tek
// geri alma adımıdır. Sihirbazın proje / ağ verisi değişikliği ayrı bir geri alma adımıdır (pano projesi + doc.net).
// Kalıcılık: son sihirbaz girdisi ve pafta ayarları project.ext.agtasarim (.vcad "panels" ve tarayıcı proje kaydı);
// favori şablonlar tarayıcıda (localStorage "voltcad.agtasarim.fav"); pafta nesneleri DXF'te VOLTCAD XDATA "agview"
// (_vcnet = "pg:<mod>") — yeniden üretimde aynı modun eski paftası silinir.
import {
  registerCommand, registerAction, registerMenuItem, registerExportItem, registerXdataField, registerLispInstaller, extData, getHost,
  getApi, loadFlowResult, getShortCircuit,
} from '../ext-api.js';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { buildNetGraph, powerMismatches, withLargerPower } from '../netgraph.js';
import { buildNetModel, normalizeNet, EARTHING } from '../net/model.js';
import { analyze, modesOf } from '../net/opmodes.js';
import { VIEW_KINDS, VIEW_KEYS, PAGE_MARK_RE, pageKey, pageKeyLegacy, modePages } from '../net/views.js';
import { registerPack } from '../rules.js';
import {
  WIZ_STEPS, WIZ_SOURCE_KINDS, WIZ_BACKUP_KINDS, WIZ_SAMPLE, WIZ_KEY, CIRCUIT_DEFAULTS, normalizeWizard, buildWizardProject, wizardDimension,
  wizardReport, reportLines, reportCsv, viewOps, mergeBuild, normalizeFavorites, wizardModel, nextCircuitNo, setSourceKind, nameProblem,
} from '../net/agwizard.js';
import { docBundle, DOC_CSV_SCHEMA, DOC_CSV_KINDS } from '../export/net/doccsv.js';
import { deviceResolver } from '../net/faultsim.js';
import { governingText, selectivitySummary } from '../net/dimension.js';
import { computeProject, KINDS } from '../panel.js';
import { setVfd } from '../net/vfdload.js';
import { VD_REFS } from '../net/loadflow.js';
import { describe, applyOps as opsApply } from '../ops.js';
import * as CAT from './catalog.js';
import { t, tc } from '../i18n.js';
import { geriAl } from '../karar.js';

const FAV_KEY = 'voltcad.agtasarim.fav';
let fallback = null;

// ---------------------------------------------------------------- kalıcılık
registerXdataField({
  key: 'agview', label: t('AGGORUNUM tek hat paftası işareti'),
  get: (e) => (PAGE_MARK_RE.test(String(e?._vcnet ?? '')) ? e._vcnet : ''),
  set: (e, v) => { if (PAGE_MARK_RE.test(String(v ?? ''))) e._vcnet = v; },
});
/** Proje eklenti verisi {wizard, views: {views, all}} */
function state() {
  const P = getHost()?.project?.();
  if (!P) return (fallback ||= { wizard: null, views: { views: ['device'], all: false } });
  const o = extData(WIZ_KEY, {});
  if (!o.views || typeof o.views !== 'object') o.views = { views: ['device'], all: false };
  return o;
}
const persist = () => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } };
function loadFavs() { try { return normalizeFavorites(JSON.parse(globalThis.localStorage?.getItem(FAV_KEY) || '[]')); } catch { return []; } }
function saveFavs(list) { try { globalThis.localStorage?.setItem(FAV_KEY, JSON.stringify(normalizeFavorites(list))); } catch { /* yok say */ } }

// ---------------------------------------------------------------- kayıtlar
registerCommand(['AGTASARIM', 'AĞTASARIM', 'AGSIHIRBAZ', 'AĞSİHİRBAZ', 'NETWIZARD', 'NETDESIGN'], 'agtasarim');
registerCommand(['AGGORUNUM', 'AĞGÖRÜNÜM', 'MODPAFTA', 'NETVIEWS', 'NETVIEW'], 'aggorunum');
registerCommand(['AGBELGE', 'AĞBELGE', 'AGBELGECSV', 'AĞBELGECSV', 'NETDOCCSV'], 'agbelge');
registerAction('agtasarim', () => guard(() => wizardDialog()));
registerAction('aggorunum', () => guard(() => viewsDialog()));
registerAction('agbelge', () => guard(() => docDialog()));
registerMenuItem({ label: t('Ağ tasarım sihirbazı — AGTASARIM'), kbd: 'AGTASARIM', run: () => getHost().editor.run('agtasarim') });
registerMenuItem({ label: t('İşletme modu tek hat paftaları — AGGORUNUM'), kbd: 'AGGORUNUM', run: () => getHost().editor.run('aggorunum') });
registerExportItem({ label: t('Ağ belge listeleri (CSV / ZIP)…'), kbd: 'AGBELGE', run: () => getHost().editor.run('agbelge') });
// LISP: (vc:netview-pages) → mevcut pafta anahtarları · (vc:netview "MOD") → üretilen nesne sayısı
registerLispInstaller((lisp) => {
  if (typeof lisp?.def !== 'function') return;
  lisp.def('VC:NETVIEW-PAGES', () => [...existingPages().keys()]);
  lisp.def('VC:NETVIEW', ([a]) => { const r = generateViews({ modes: a == null ? null : [String(a)] }, { apply: true }); return r.ok ? r.added : null; });
});

function guard(fn) {
  const H = getHost();
  Promise.resolve().then(fn).catch((err) => { console.error(err); H?.toast?.(`AGTASARIM: ${err.message}`, true); });
}
const mdoc = () => getHost()?.modelDoc || getHost()?.doc || null;
const fileBase = (H) => String(H.app?.fileName || 'proje').replace(/\.[^.]+$/, '');
const catalog = (id) => { try { return CAT.lookup?.(id) || null; } catch { return null; } };
function sized(H, width, build) {
  const dlg = H.$?.('#dlg');
  const prev = dlg?.style?.width;
  if (dlg?.style) dlg.style.width = width;
  return H.openDlg(build).finally(() => { if (dlg?.style) dlg.style.width = prev; });
}

// ---------------------------------------------------------------- geçerli ağ
/** Geçerli proje + çizim + doc.net'ten ağ modeli */
export function currentNetModel() {
  const H = getHost();
  const P = H.project();
  const d = mdoc();
  let G;
  try { G = buildNetGraph(d && typeof d.items === 'object' ? d : null, P); } catch { G = buildNetGraph(null, P); }
  return buildNetModel({ project: P, graph: G, net: d?.net ?? null });
}
/** Model belgesindeki mevcut AGGORUNUM paftaları: anahtar → UID[] */
export function existingPages(doc = mdoc()) {
  const out = new Map();
  for (const it of doc?.items?.values?.() || []) {
    const m = it?.e?._vcnet;
    if (!PAGE_MARK_RE.test(String(m ?? '')) || !it.e.uid) continue;
    const k = m.slice(3);
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(it.e.uid);
  }
  return out;
}
/**
 * Sağ alttaki boş alan: çizim sınırlarının sağı (çizim birimi). drop: yeniden üretimde silinecek pafta anahtarları —
 * yalnız bunların nesneleri yok sayılır; yerinde kalan (başka modların) paftaları dolu alan sayılır, yeni paftalar
 * onların üstüne çizilmez.
 */
function freeOrigin(doc, drop = null) {
  let maxX = -Infinity, minY = Infinity;
  for (const it of doc?.items?.values?.() || []) {
    const e = it.e;
    if (!e) continue;
    const mk = String(e._vcnet ?? '');
    if (PAGE_MARK_RE.test(mk) && (!drop || drop.has(mk.slice(3)))) continue;
    const pts = e.type === 'LINE' ? [e.startPoint, e.endPoint] : e.type === 'LWPOLYLINE' ? e.vertices : e.center ? [e.center] : e.startPoint ? [e.startPoint] : e.insertionPoint ? [e.insertionPoint] : [];
    for (const p of pts || []) { if (Number.isFinite(p?.x)) maxX = Math.max(maxX, p.x); if (Number.isFinite(p?.y)) minY = Math.min(minY, p.y); }
  }
  return Number.isFinite(maxX) ? { x: maxX + 50 * unitPerMm(), y: Number.isFinite(minY) ? minY : 0 } : { x: 0, y: 0 };
}
const unitPerMm = () => { try { const mm = getHost()?.unitMm?.(); return mm > 0 ? 1 / mm : 1; } catch { return 1; } };

/**
 * Mod paftalarını üretir (dry-run ya da uygulama). Mevcut aynı modun paftası silinir.
 * @param {{views?, modes?: string[]|null, all?: boolean, at?}} o (modes null: hepsi, []: hiçbiri) · @param {{apply?: boolean, M?, doc?}} x
 * @returns {{ok, dryRun, summary, text, pages, added, errors?}}
 */
export function generateViews(o = {}, { apply = false, M = null, doc = null } = {}) {
  const H = getHost();
  const d = doc || H?.doc || mdoc();
  const model = M || currentNetModel();
  let modes = modesOf(model, { all: !!o.all });
  if (Array.isArray(o.modes)) modes = modes.filter((m) => o.modes.includes(m.id));
  if (!modes.length) return { ok: false, errors: [{ message: t('Seçilen işletme modu yok') }], pages: [] };
  const ex = existingPages(d);
  const keys = new Set(modes.map((m) => pageKey(m.id)));
  // eski sürüm anahtarı (ASCII dışı → '_'): başka bir modla paylaşılmıyorsa o modun eski paftası sayılır
  const allModes = modesOf(model, { all: true });
  for (const m of modes) {
    const lk = pageKeyLegacy(m.id);
    if (lk !== pageKey(m.id) && !allModes.some((x) => x.id !== m.id && (pageKeyLegacy(x.id) === lk || pageKey(x.id) === lk))) keys.add(lk);
  }
  const existing = [...ex.entries()].filter(([k]) => keys.has(k)).flatMap(([, v]) => v);
  const views = (o.views || ['device']).filter((v) => VIEW_KINDS[v]);
  let sc = null;
  if (views.includes('sc')) { try { sc = getShortCircuit() || null; } catch { sc = null; } }
  const lf = views.includes('load') ? (id) => { try { return loadFlowResult({ mode: id }); } catch { return null; } } : null;
  const { ops, pages } = viewOps(model, { views, modes, at: o.at || freeOrigin(d, keys), unit: unitPerMm(), existing, lf, sc, hasLayer: (n) => !!d?.layers?.has?.(n), project: fileBase(H || {}) });
  let res;
  if (apply && d === mdoc() && typeof getApi === 'function' && H?.doc === d) res = getApi().applyOps(ops, { label: t('AGGORUNUM: {pagesCount} pafta', { pagesCount: pages.length }), cmd: 'AGGORUNUM' });
  else res = applyOpsOn(d, ops, { dryRun: !apply, label: t('AGGORUNUM: {pagesCount} pafta', { pagesCount: pages.length }), cmd: 'AGGORUNUM' });
  if (!res.ok) return { ok: false, errors: res.errors, pages };
  if (apply) { try { H?.renderLayers?.(); H?.renderer?.request?.(); } catch { /* yok say */ } }
  return { ok: true, dryRun: !apply, summary: res.summary, text: describe(res.summary), pages, added: res.summary.added.length, removed: existing.length };
}
/** ops.js applyOps (getApi yalnız geçerli belgede çalışır; önizleme / model belgesi için doğrudan) */
const applyOpsOn = (d, ops, opts) => opsApply(d, ops, opts);

// ---------------------------------------------------------------- eskiyen pafta
let staleMemo = { key: null, val: null };
/** Paftadaki değer yazılarının sayımı: yalnız rakamlar (çıktı dili ve ayırıcı değişse de aynı), antet hariç */
const pageDigits = (ents) => { const m = new Map(); for (const e of ents) if (e.type === 'TEXT' && !/ANTET$/i.test(e.layer)) { const k = `${e.layer.toUpperCase()}|${String(e.text).replace(/\D/g, '')}`; m.set(k, (m.get(k) || 0) + 1); } return m; };
/**
 * Değer yazılarının ve baraların pafta çerçevesine göre yeri [mm] — pafta taşınmış, döndürülmüş ya da ölçeklenmiş olabilir.
 * Çerçeve (antet katmanındaki en büyük kapalı çizgi, ilk kenarı alttadır) bulunamazsa null.
 */
function pageSlots(ents, W) {
  let fr = null, best = 0;
  for (const e of ents) {
    if (e.type !== 'LWPOLYLINE' || !/ANTET$/i.test(e.layer) || e.vertices?.length !== 4) continue;
    const [a, b, c] = e.vertices, A = Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(c.x - b.x, c.y - b.y);
    if (A > best) { best = A; fr = e.vertices; }
  }
  if (!fr) return null;
  const [o, b, c] = fr, len = Math.hypot(b.x - o.x, b.y - o.y), ux = (b.x - o.x) / len, uy = (b.y - o.y) / len, k = (W - 20) / len, ang = Math.atan2(uy, ux);
  const at = (p) => [((p.x - o.x) * ux + (p.y - o.y) * uy) * k, ((p.y - o.y) * ux - (p.x - o.x) * uy) * k].map((v) => Math.round(v * 100) / 100);
  const texts = [], bars = [];
  for (const e of ents) {
    if (/ANTET$/i.test(e.layer)) continue;
    if (e.type === 'TEXT') texts.push([e.layer.toUpperCase(), String(e.text).replace(/\D/g, ''), ...at(e.halign || e.valign ? e.endPoint || e.startPoint : e.startPoint), Math.abs(Math.sin((e.rotation || 0) - ang)) > 0.7 ? 1 : 0]);
    else if (e.type === 'LWPOLYLINE' && e.vertices?.length === 2) bars.push([...at(e.vertices[0]), ...at(e.vertices[1])]);
  }
  return { H: at(c)[1], texts, bars };
}
/**
 * Aynı yerleşimde, bir değerin yerinde başka değer mi yazıyor (iki devrenin değerleri yer değiştirmiş)? Yerleşim farklıysa (bara
 * yerleri tutmuyorsa) söylenemez → false. Elle kaydırılmış yazı başka bir değerin yerine gelmedikçe sayılmaz.
 */
function misplaced(now, want, s = 1) {
  const near = (a, b, d = 0.5) => Math.abs(a - b) <= d;
  if (!now || !want || !near(now.H, want.H) || now.bars.length !== want.bars.length || !want.bars.every((b) => now.bars.some((x) => x.every((v, i) => near(v, b[i]))))) return false;
  // dik yazı (yük, dal): boyuna yeri yük simgesine göre 11 mm'ye dek değişir, devreyi x belirler
  const by = new Map();
  for (const x of now.texts) { const k = `${x[0]}|${x[4]}|${Math.round(x[2])}`; if (!by.has(k)) by.set(k, []); by.get(k).push(x); }
  return want.texts.some(([l, d, x, y, r]) => {
    const c = [-1, 0, 1].flatMap((i) => by.get(`${l}|${r}|${Math.round(x) + i}`) || []).filter((q) => near(q[2], x, 0.5 * s) && near(q[3], y, (r ? 12 : 0.5) * s));
    return c.length > 0 && !c.some((q) => q[1] === d);
  });
}
/**
 * Değerleri (trafo gücü, kablo, yük, Ik…) şimdiki ağa uymayan paftalar. Pafta aynı görünümlerle yeniden kurulur, çizim değişmez.
 * @returns {{key: string, name: string}[]} name: işletme modu; mod artık yoksa ''
 */
export function stalePages(doc = mdoc()) {
  const drawn = new Map();
  for (const it of doc?.items?.values?.() || []) { const m = String(it.e?._vcnet ?? ''); if (PAGE_MARK_RE.test(m)) { if (!drawn.has(m.slice(3))) drawn.set(m.slice(3), []); drawn.get(m.slice(3)).push(it.e); } }
  if (!drawn.size) return [];
  const P = getHost()?.project?.(), have = [...drawn].map(([k, E]) => [k, pageDigits(E), VIEW_KEYS.filter((v) => E.some((e) => e.layer?.toUpperCase() === VIEW_KINDS[v].layer))]);
  let key = null;
  try { key = JSON.stringify([P?.list, P?.source, P?.ext?.loadflow, doc.net ?? null, doc.sc2 ?? null, doc.items.size, have.map(([k, m, v]) => [k, [...m], v, pageSlots(drawn.get(k), 1000)])]); } catch { key = null; }
  if (key && staleMemo.key === key) return staleMemo.val;
  const M = currentNetModel(), modes = modesOf(M, { all: true }), out = [];
  for (const [k, now, views] of have) {
    const mode = modes.find((m) => pageKey(m.id) === k || pageKeyLegacy(m.id) === k);
    if (!mode) { out.push({ key: k, name: '' }); continue; }
    let sc = null;
    if (views.includes('sc')) { try { sc = getShortCircuit() || null; } catch { sc = null; } }
    const pg = modePages(M, { modes: [mode], views, sc, lf: views.includes('load') ? (id) => { try { return loadFlowResult({ mode: id }); } catch { return null; } } : null }).pages[0], want = pageDigits(pg.entities);
    if (want.size !== now.size || [...want].some(([t, n]) => now.get(t) !== n) || misplaced(pageSlots(drawn.get(k), pg.W), pageSlots(pg.entities, pg.W), pg.scale)) out.push({ key: k, name: mode.name });
  }
  staleMemo = { key, val: out };
  return out;
}
registerPack({
  id: 'agview', name: t('İşletme modu tek hat paftaları'), version: '1', source: 'net', builtin: true, desc: t('Çizimdeki AGGORUNUM paftası projedeki değerlere uymuyor'),
  rules: [{
    code: 'NET.PAFTA', scope: 'project', severity: 'warning', clause: '', title: t('Çizimdeki AGGORUNUM paftası projedeki değerlere uymuyor'), fix: t('Paftayı AGGORUNUM ile yeniden çizin'), fixCmd: 'AGGORUNUM',
    check: (_, ctx) => (ctx?.doc && ctx.doc === mdoc() && ctx.project === getHost()?.project?.() ? stalePages(ctx.doc).map((p) => ({ key: p.key, message: p.name ? t('"{name}" tek hat paftası eski: üzerindeki güç, kablo ya da kısa devre değerleri projeyle aynı değil', { name: p.name }) : t('"{key}" tek hat paftasının işletme modu artık yok', { key: p.key }) })) : null),
  }],
});

// ---------------------------------------------------------------- AGGORUNUM iletişim kutusu
async function viewsDialog() {
  const H = getHost(), { h } = H;
  const st = state();
  const M = currentNetModel();
  const all = modesOf(M, { all: true });
  const sel = new Set((st.views.modes || []).filter((id) => all.some((m) => m.id === id)));
  if (!sel.size) for (const m of modesOf(M)) sel.add(m.id);
  const views = new Set(st.views.views || ['device']);
  return sized(H, 'min(760px, 96vw)', (f, resolve, close) => {
    const body = h('div', {});
    const render = () => {
      const opt = { views: [...views], modes: [...sel], all: true };
      let pv;
      try { pv = generateViews(opt, { M }); } catch (err) { pv = { ok: false, errors: [{ message: err.message }] }; }
      const ex = existingPages();
      body.replaceChildren(
        h('h2', {}, t('İşletme modu tek hat paftaları (AGGORUNUM)')),
        h('p', { class: 'muted', style: 'font-size:12px' }, t('Her işletme modu için aynı yerleşimde bir tek hat paftası: şalter durumları moddan (açık şalter yeşil, açık bıçak), enerjili hatlar besleyen kaynağın renginde, enerjisiz hatlar gri. Görünüm etiketleri ayrı katmanlardadır (LAYERSTATE ile seçilebilir).')),
        h('div', { class: 'section-title' }, t('İşletme modları')),
        h('div', {}, ...all.map((m) => h('label', { class: 'chk', style: 'display:block' }, h('input', { type: 'checkbox', checked: sel.has(m.id), onchange: (e) => { if (e.target.checked) sel.add(m.id); else sel.delete(m.id); render(); } }), ` ${m.name}${m.active === false ? t(' (etkin değil)') : ''}${ex.has(pageKey(m.id)) ? t(' — pafta var, yenilenir') : ''}`))),
        h('div', { class: 'section-title' }, t('Görünümler (etiket katmanları)')),
        h('div', {}, ...VIEW_KEYS.map((k) => h('label', { class: 'chk', style: 'margin-right:12px' }, h('input', { type: 'checkbox', checked: views.has(k), onchange: (e) => { if (e.target.checked) views.add(k); else views.delete(k); render(); } }), ` ${VIEW_KINDS[k].label} (${VIEW_KINDS[k].layer})`))),
        h('div', { class: 'section-title' }, t('Önizleme (çizim henüz değişmez)')),
        pv.ok ? h('div', { style: 'font-size:12px' }, t('{length} pafta ({v}) · {text}{v2}', { length: pv.pages.length, v: pv.pages.map((p) => `${p.paper}${p.scale < 1 ? t(' küçültülmüş') : ''}`).join(', '), text: pv.text, v2: pv.removed ? t(' · {removed} eski nesne silinir', { removed: pv.removed }) : '' }))
          : h('div', { class: 'bad', style: 'font-size:12px' }, (pv.errors || []).map((e) => e.message).join('; ')),
        ...(pv.ok ? pv.pages.map((p) => h('div', { class: 'muted', style: 'font-size:11px' }, t('{name}: {v} açık · enerjisiz {length} düğüm', { name: p.name, v: p.switches.filter((s) => s.state === 'open').map((s) => s.id).join(', ') || t('açık şalter yok'), length: p.deenergized.length }))) : []),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
          h('button', { class: 'btn primary', type: 'button', disabled: !pv.ok, onclick: () => {
            const r = generateViews(opt, { apply: true, M });
            if (!r.ok) { H.toast((r.errors || []).map((e) => e.message).join('; '), true); return; }
            st.views = { views: [...views], modes: [...sel], all: false }; persist();
            H.toast(t('AGGORUNUM: {length} pafta, {added} nesne', { length: r.pages.length, added: r.added }));
            try { H.renderer?.zoomExtents?.(); } catch { /* yok say */ }
            resolve(r); close();
          } }, t('Paftaları çiz'))));
    };
    render();
    f.append(body);
  });
}

// ---------------------------------------------------------------- AGBELGE
/** Geçerli proje için belge listeleri (CSV metinleri) */
export function currentDocBundle() {
  const H = getHost();
  const P = H.project();
  const M = currentNetModel();
  const list = withLargerPower(P.list, powerMismatches(M.G)); // cetvel / çizim güç farkında büyük güç
  let sc = null;
  try { sc = getShortCircuit() || null; } catch { sc = null; }
  let panelRes = null;
  try { panelRes = computeProject(list, P.source); } catch { panelRes = null; }
  const resolver = deviceResolver({ ...P, list }, { catalog, overrides: P.ext?.faultsim?.devices || null });
  let pairs = null;
  // seçicilik çiftleri projenin OLDUĞU GİBİ hâlinden (BOYUTLANDIR çalışma kopyası değil): cihaz anma akımları pano cetveliyle aynı
  try { pairs = panelRes ? selectivitySummary(P.list, panelRes, sc, [], { catalog }) : null; } catch { pairs = null; }
  return docBundle({ M, resolver, panelRes, sc, pairs });
}
async function docDialog() {
  const H = getHost(), { h } = H;
  const B = currentDocBundle();
  const base = fileBase(H);
  const save = (k) => H.saveBlob(`${base}_${k}.csv`, B[k], 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
  return sized(H, 'min(640px, 96vw)', (f, resolve, close) => {
    f.append(
      h('h2', {}, t('Ağ belge listeleri (AGBELGE)')),
      h('p', { class: 'muted', style: 'font-size:12px' }, t('Sütunlar sabit şemadadır. İşletme modları raporu ISLETMEMODU, ayrıntılı kısa devre raporu KISADEVRE, vcnet / OpenDSS / pandapower / MATPOWER AGEXPORT komutlarındadır.')),
      h('table', { class: 'count-table' }, h('tbody', {}, ...DOC_CSV_KINDS.map((k) => h('tr', {},
        h('td', {}, DOC_CSV_SCHEMA[k].title), h('td', { class: 'muted' }, B[k] ? t('{v} satır', { v: B[k].split('\r\n').length - 1 }) : k === 'shortcircuit' ? t('kısa devre sonucu yok (KISADEVRE)') : t('veri yok')),
        h('td', {}, h('button', { class: 'btn small', type: 'button', disabled: !B[k], onclick: () => save(k) }, 'CSV')))))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => {
          const files = {};
          for (const [k, v] of Object.entries(B)) files[`${k}.csv`] = strToU8(v);
          H.saveBlob(`${base}_ag_belgeleri.zip`, zipSync(files), 'application/zip', [{ name: 'ZIP', extensions: ['zip'] }]);
        } }, t('Tümü (ZIP)'))));
  });
}

// ---------------------------------------------------------------- AGTASARIM
/**
 * Sihirbaz sonucunu uygular: proje + doc.net (tek geri alma adımı) ve isteğe bağlı mod paftaları (applyOps, ayrı adım).
 * @param {object} W sihirbaz girdisi · @param {{mode?: 'replace'|'append', draw?: boolean, dim?: boolean}} o
 */
export function applyWizard(W, { mode = 'replace', draw = true, dim = true } = {}) {
  const H = getHost();
  const P = H.project();
  const d = mdoc();
  const B = buildWizardProject(W);
  const errs = B.issues.filter((i) => i.severity === 'error');
  if (errs.length) throw new Error(errs.map((i) => i.text).join('; '));
  const proj = dim && B.W.settings.applyDimension ? wizardDimension(B, { catalog }).project : B.project;
  const clone = (v) => (v == null ? null : JSON.parse(JSON.stringify(v)));
  const before = { list: clone(P.list), source: clone(P.source), ext: clone(P.ext || {}), net: clone(d?.net ?? null) };
  const target = { list: clone(P.list) || [], source: clone(P.source) };
  const m = mergeBuild(target, d?.net ?? null, B, { mode, project: proj });
  if (!m.ok) throw new Error(m.errors.join('; '));
  const ext = clone(P.ext || {});
  const warnings = m.errors.slice();
  // proje geneli ayarlar: 'replace' yazar; 'append' mevcut panoları da etkileyeceğinden yalnız boşsa yazar (farklıysa uyarır)
  const setting = (cur, val, label) => {
    if (mode !== 'append' || cur == null || cur === '') return val;
    if (cur !== val) warnings.push(t('{label} mevcut projede "{cur}" — korunur (sihirbazda "{val}")', { label, cur, val }));
    return cur;
  };
  ext.loadflow = { ...(ext.loadflow || {}), vdRef: setting(ext.loadflow?.vdRef, B.lf.vdRef, t('ΔU referansı')) };
  ext.dimension = { ...(ext.dimension || {}), dim: { ...(ext.dimension?.dim || {}), normProfile: setting(ext.dimension?.dim?.normProfile, B.dim.normProfile, t('Norm profili')) } };
  ext[WIZ_KEY] = { ...(ext[WIZ_KEY] || {}), wizard: normalizeWizard(W) };
  const after = { list: m.project.list, source: m.project.source, ext, net: m.net };
  const put = (s) => {
    P.list = clone(s.list); P.source = clone(s.source); P.ext = clone(s.ext);
    if (d) d.net = s.net ? normalizeNet(clone(s.net)) : null;
    try { if (typeof H.setProject === 'function') H.setProject(P); else H.saveProject?.(); } catch { /* yok say */ }
    try { H.renderer?.request?.(); } catch { /* yok say */ }
    if (d) d.dirty = true;
  };
  put(after);
  const active = H.doc || d;
  active?.commit?.(t('AGTASARIM: {length} pano', { length: m.added.length }), [], { undo: () => put(before), redo: () => put(after), journal: { cmd: 'AGTASARIM' } });
  let drawn = null;
  if (draw) drawn = generateViews({ views: B.W.settings.views, all: false }, { apply: true });
  return { added: m.added, warnings, drawn };
}

/** 'append' uygulamasında rapordan sapacak noktalar (kaynak / şebeke / proje ayarları korunur) — önizleme uyarıları */
export function appendNotes(W) {
  try {
    const P = getHost()?.project?.() || { list: [] };
    const B = buildWizardProject(W);
    const cl = (v) => (v == null ? null : JSON.parse(JSON.stringify(v)));
    const m = mergeBuild({ list: [], source: cl(P.source) }, cl(mdoc()?.net ?? null), B, { mode: 'append' });
    const out = m.errors.filter((tv) => !/kaynak kimliği|işletme modu projede/.test(tv));
    const lf = P.ext?.loadflow?.vdRef, np = P.ext?.dimension?.dim?.normProfile;
    if (lf && lf !== B.lf.vdRef) out.push(t('ΔU referansı mevcut projede "{lf}" — korunur', { lf }));
    if (np && np !== B.dim.normProfile) out.push(t('Norm profili mevcut projede "{np}" — korunur', { np }));
    return out;
  } catch { return []; }
}

const STEP_HELP = {
  source: t('Kaynak verileri KULLANICI verisidir: S"kQ dağıtım şirketinden, trafo Sr / uk / Pk etiketten. RQ/XQ = 0,1 ve S"kQ min boşsa en küçük akımlar S"kQ max ile hesaplanır. Sistem tipi IEC 60364-1 312.2; çok kaynaklı TN-S’de tek CEP ve 4 kutuplu giriş şalterleri (IEC 60364-4-44 444.4.6 / 444.4.7) kendiliğinden kurulur.'),
  main: t('Ana pano: kaynaktan gelen besleme hattı ve doğrudan bağlı devreler. Tek fazlı "otomatik" devreler L1 → L2 → L3 sırasıyla dağıtılır. Kalkış yöntemi VFD olan motor sürücülü yük (VFD) sayılır.'),
  feeders: t('Tali panolar: üst pano (boşsa ana pano), besleme kablosu ve devreler. Kesitler BOYUTLANDIR adımında seçilir (yalnız artırma).'),
  dimension: t('BOYUTLANDIR: dört ölçüt (aşırı yük, I²t, otomatik kesme, gerilim düşümü) ve işletme modları zarfıyla kısa devre — mevcut motor. Sonuç sihirbaz kopyasına uygulanır; projeye "Uygula" ile yazılır.'),
  report: t('Rapor: kısa devre, BOYUTLANDIR, arıza simülasyonu (ARIZASIM), VFD yükleri (SURUCUYUK), bara kanalı (BARAKANALI) ve dengesiz akış (DENGESIZAKIS) özetleri. Uygula: proje + ağ verisi tek geri alma adımı, paftalar ayrı adım.'),
};

async function wizardDialog() {
  const H = getHost(), { h, fmt } = H;
  const st = state();
  let W = normalizeWizard(st.wizard || WIZ_DEFAULTS_FROM_PROJECT());
  let step = 'source';
  let dimRes = null, report = null;
  let mergeMode = (H.project()?.list || []).some((p) => (p.circuits || []).length) ? 'append' : 'replace';
  let draw = true;
  const f2 = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : fmt(v, d));
  return sized(H, 'min(1100px, 98vw)', (f, resolve, close) => {
    const body = h('div', {});
    let sayiYaz = null; // sayı alanı denetimi (numIn): false → değer reddedildi
    const set = (fn) => { fn(W); if (sayiYaz && !sayiYaz()) { sayiYaz = false; return; } W = normalizeWizard(W); dimRes = null; report = null; render(); };
    const numIn = (value, onchange, w = '70px', attrs = {}) => h('input', { type: 'number', step: 'any', value: value == null ? '' : String(value), style: `width:${w}`, onchange: (e) => {
      // düzenleyicinin değiştireceği (sınır dışı) sayı yazılmaz: eski değer kalır ve bildirilir
      const once = structuredClone(W);
      sayiYaz = () => JSON.stringify(W) === JSON.stringify(normalizeWizard(structuredClone(W)));
      onchange(e.target.value === '' ? null : +e.target.value);
      const red = sayiYaz === false || Math.abs(+e.target.value) > 1e6; // üstü birim hatasıdır
      sayiYaz = null;
      if (red) { W = once; geriAl(e.target, value, getHost().toast); render(); }
    }, ...attrs });
    const txtIn = (value, onchange, w = '110px') => h('input', { type: 'text', value: value ?? '', style: `width:${w}`, onchange: (e) => onchange(e.target.value) });
    // düzenleyicinin sessizce başka ada çevireceği (ya da modelin almayacağı) ad yazılmaz: eski ad kalır ve bildirilir
    const nameIn = (value, onchange, w, kind = 'panel') => h('input', { type: 'text', value: value ?? '', style: `width:${w}`, onchange: (e) => {
      const red = nameProblem(e.target.value, kind);
      if (red) { e.target.value = value ?? ''; getHost().toast(red, true); } else onchange(e.target.value.trim());
    } });
    const sel = (value, opts, onchange, attrs = {}) => h('select', { onchange: (e) => onchange(e.target.value), ...attrs }, ...opts.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value ?? '') }, l)));
    const row = (label, ...k) => h('tr', {}, h('td', {}, label), h('td', {}, ...k));
    const td = (...k) => h('td', {}, ...k);

    const circuitsTable = (arr, onEdit) => h('div', {},
      h('table', { class: 'count-table', style: 'font-size:11px' },
        h('thead', {}, h('tr', {}, ...[t('No'), t('Açıklama'), t('Tür'), t('Faz'), 'P kW', 'cos φ', 'L m', 'S mm²', 'VFD', ''].map((x) => h('th', {}, x)))),
        h('tbody', {}, ...arr.map((c, i) => h('tr', {},
          td(txtIn(c.no, (v) => onEdit((a) => { a[i].no = v; }), '36px')),
          td(txtIn(c.desc, (v) => onEdit((a) => { a[i].desc = v; }), '150px')),
          td(sel(c.kind, Object.entries(KINDS), (v) => onEdit((a) => { a[i].kind = v; if (v === 'motor') a[i].phase = '3F'; }))),
          td(sel(c.phase, [['auto', t('otomatik')], ['L1', 'L1'], ['L2', 'L2'], ['L3', 'L3'], ['3F', '3F']], (v) => onEdit((a) => { a[i].phase = v; }))),
          td(numIn(c.P, (v) => onEdit((a) => { a[i].P = v; }), '56px')),
          td(numIn(c.cos, (v) => onEdit((a) => { a[i].cos = v; }), '48px')),
          td(numIn(c.L, (v) => onEdit((a) => { a[i].L = v; }), '52px')),
          td(numIn(c.S, (v) => onEdit((a) => { a[i].S = v; }), '48px')),
          td(h('input', { type: 'checkbox', checked: c.start === 'VFD', disabled: c.kind !== 'motor', title: t('Kalkış yöntemi VFD (sürücülü yük)'), onchange: (e) => onEdit((a) => { setVfd(a[i], e.target.checked); }) })),
          td(h('button', { class: 'btn small danger', type: 'button', onclick: () => onEdit((a) => { a.splice(i, 1); }) }, t('Sil'))))))),
      h('div', { class: 'actions', style: 'justify-content:flex-start;gap:6px' },
        ...Object.entries(KINDS).map(([k, l]) => h('button', { class: 'btn small', type: 'button', onclick: () => onEdit((a) => { a.push({ no: nextCircuitNo(a), desc: l, kind: k, phase: CIRCUIT_DEFAULTS[k].phase, P: k === 'motor' ? 5.5 : k === 'aydinlatma' ? 1 : 2, L: 25 }); }) }, `+ ${l}`))));

    // adım içerikleri
    const views = {
      source: () => {
        const s = W.source, b = W.backup;
        const panelNames = [W.main.name, ...W.feeders.map((x) => x.name)];
        return h('table', { class: 'count-table' }, h('tbody', {},
          row(t('Kaynak türü'), sel(s.kind, Object.entries(WIZ_SOURCE_KINDS), (v) => set((w) => { setSourceKind(w, v); }))),
          s.kind !== 'trafo' ? row(t('S"kQ max / min (MVA) · RQ/XQ'), numIn(s.SkQmax, (v) => set((w) => { w.source.SkQmax = v; })), ' ', numIn(s.SkQmin, (v) => set((w) => { w.source.SkQmin = v; }), '70px', { placeholder: 'max' }), ' ', numIn(s.RX, (v) => set((w) => { w.source.RX = v; }), '56px')) : row(t('OG şebekesi'), h('span', { class: 'muted' }, t('sonsuz kabul (S"kQ yok)'))),
          s.kind !== 'grid' ? row(t('Trafo Sr (kVA) · uk (%) · Pk (kW)'), numIn(s.Sr, (v) => set((w) => { w.source.Sr = v; })), ' ', numIn(s.uk, (v) => set((w) => { w.source.uk = v; }), '56px'), ' ', numIn(s.Pk, (v) => set((w) => { w.source.Pk = v; }), '56px', { placeholder: t('yok') })) : null,
          row(t('AG gerilimi Ur (V)'), numIn(s.Ur, (v) => set((w) => { w.source.Ur = v; }))),
          row(t('Sistem tipi (IEC 60364-1 312.2)'), sel(s.earthing, EARTHING.map((e) => [e, e]), (v) => set((w) => { w.source.earthing = v; }))),
          row(t('ΔU referansı (YUKAKISI)'), sel(W.settings.vdRef, Object.entries(VD_REFS), (v) => set((w) => { w.settings.vdRef = v; }))),
          row(t('Norm profili (gerilim düşümü sınırları)'), sel(W.settings.normProfile, [['TR-ETTY', t('TR — İç Tesisler Yönetmeliği (pano sınırları)')], ['IEC', 'IEC 60364-5-52 Ek G']], (v) => set((w) => { w.settings.normProfile = v; }))),
          row(t('Yedek kaynak'), h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: b.on, onchange: (e) => set((w) => { w.backup.on = e.target.checked; }) }), t(' var')), ' ',
            sel(b.kind, Object.entries(WIZ_BACKUP_KINDS), (v) => set((w) => { w.backup.kind = v; }), { disabled: !b.on }), ' ', nameIn(b.name, (v) => set((w) => { w.backup.name = v; }), '60px', 'source'),
            ' Sr ', numIn(b.Sr, (v) => set((w) => { w.backup.Sr = v; }), '60px', { disabled: !b.on }),
            b.kind === 'gen' ? h('span', {}, ' x"d % ', numIn(b.xd2, (v) => set((w) => { w.backup.xd2 = v; }), '48px', { disabled: !b.on }), ' cos φr ', numIn(b.cosr, (v) => set((w) => { w.backup.cosr = v; }), '48px', { disabled: !b.on }))
              : h('span', {}, t(' Ik sınırı ×Ir '), numIn(b.Ilimit, (v) => set((w) => { w.backup.Ilimit = v; }), '48px', { disabled: !b.on })),
            t(' bara '), sel(b.bus, [['', `(${W.main.name})`], ...panelNames.map((n) => [n, n])], (v) => set((w) => { w.backup.bus = v; }), { disabled: !b.on }))));
      },
      main: () => {
        const m = W.main;
        return h('div', {},
          h('table', { class: 'count-table' }, h('tbody', {},
            row(t('Pano adı · Un (V) · ks'), nameIn(m.name, (v) => set((w) => { w.main.name = v; }), '90px'), ' ', numIn(m.U, (v) => set((w) => { w.main.U = v; }), '60px'), ' ', numIn(m.ks, (v) => set((w) => { w.main.ks = v; }), '50px')),
            row(t('Kaynak → ana pano hattı'), txtIn(m.feeder.cable, (v) => set((w) => { w.main.feeder.cable = v; }), '140px'), ' L ', numIn(m.feeder.L, (v) => set((w) => { w.main.feeder.L = v; }), '56px'), ' m · S ', numIn(m.feeder.S, (v) => set((w) => { w.main.feeder.S = v; }), '56px'), ' mm² · n ', numIn(m.feeder.n, (v) => set((w) => { w.main.feeder.n = v; }), '40px')))),
          h('div', { class: 'section-title' }, t('{name} devreleri', { name: m.name })),
          circuitsTable(m.circuits, (fn) => set((w) => { fn(w.main.circuits); })));
      },
      feeders: () => {
        const names = [W.main.name, ...W.feeders.map((x) => x.name)];
        return h('div', {},
          ...W.feeders.map((p, i) => h('div', { style: 'border:1px solid var(--line,#444);padding:6px;margin-bottom:6px' },
            h('table', { class: 'count-table' }, h('tbody', {},
              row(t('Tali pano · üst pano · ks'), nameIn(p.name, (v) => set((w) => { w.feeders[i].name = v; }), '90px'), ' ← ', sel(p.parent, [['', `(${W.main.name})`], ...names.filter((n) => n !== p.name).map((n) => [n, n])], (v) => set((w) => { w.feeders[i].parent = v; })), ' ', numIn(p.ks, (v) => set((w) => { w.feeders[i].ks = v; }), '50px'),
                ' ', h('button', { class: 'btn small danger', type: 'button', onclick: () => set((w) => { w.feeders.splice(i, 1); }) }, t('Panoyu sil'))),
              row(t('Besleme hattı'), txtIn(p.feeder.cable, (v) => set((w) => { w.feeders[i].feeder.cable = v; }), '120px'), ' L ', numIn(p.feeder.L, (v) => set((w) => { w.feeders[i].feeder.L = v; }), '56px'), ' m · S ', numIn(p.feeder.S, (v) => set((w) => { w.feeders[i].feeder.S = v; }), '56px'), ' mm²'))),
            circuitsTable(p.circuits, (fn) => set((w) => { fn(w.feeders[i].circuits); })))),
          h('button', { class: 'btn small', type: 'button', onclick: () => set((w) => { let k = w.feeders.length + 1; while (names.includes(`TP-${k}`)) k++; w.feeders.push({ name: `TP-${k}`, parent: '', ks: 0.7, feeder: { cable: 'NYY 5x16', L: 30, S: 16 }, circuits: [] }); }) }, t('+ Tali pano')));
      },
      dimension: () => {
        if (!dimRes) { try { dimRes = wizardDimension(buildWizardProject(W), { catalog }); } catch (err) { dimRes = { error: err.message }; } }
        if (dimRes.error) return h('div', { class: 'bad' }, dimRes.error);
        const R = dimRes.R;
        return h('div', {},
          h('p', {}, t('{rows} satır · {changed} değişiklik · {bad} yetersiz · {unchecked} kontrol edilemedi · {iterations} yineleme{v}', { rows: R.counts.rows, changed: R.counts.changed, bad: R.counts.bad, unchecked: R.counts.unchecked, iterations: R.iterations, v: R.converged ? '' : tc('yakınsama', ' (kararsız)') })),
          h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: W.settings.applyDimension, onchange: (e) => { W.settings.applyDimension = e.target.checked; report = null; render(); } }), t(' Sonucu projeye uygula')),
          h('div', { style: 'max-height:40vh;overflow:auto' }, h('table', { class: 'count-table', style: 'font-size:11px' },
            h('thead', {}, h('tr', {}, ...[t('Pano'), t('Devre'), 'Ib A', 'In A', t('Kesit önce'), t('Kesit sonra'), t('Belirleyici'), t('Durum')].map((x) => h('th', {}, x)))),
            h('tbody', {}, ...R.rows.map((r) => h('tr', {}, td(r.pano), td(r.no), td(f2(r.Ib, 1)), td(r.In ?? '—'),
              td(r.from && !r.busway ? `${r.from.n > 1 ? r.from.n + '×' : ''}${f2(r.from.S, 1)}` : '—'), td(r.busway ? '—' : `${r.to.n > 1 ? r.to.n + '×' : ''}${f2(r.to.S, 1)}`), td(governingText(r.governing)), td({ ok: t('uygun'), bad: t('YETERSİZ'), unchecked: t('kontrol edilemedi') }[r.status] || r.status)))))));
      },
      report: () => {
        if (!report) {
          try {
            const B = buildWizardProject(W);
            const D = W.settings.applyDimension ? wizardDimension(B, { catalog }) : { R: null, project: B.project };
            report = wizardReport({ ...B, project: { ...D.project, ext: { busway: getHost()?.project?.()?.ext?.busway } } }, { dim: D.R, catalog });
          } catch (err) { report = { error: err.message }; }
        }
        if (report.error) return h('div', { class: 'bad' }, report.error);
        return h('div', {},
          h('ul', { style: 'font-size:12px' }, ...reportLines(report).map((l) => h('li', {}, l))),
          ...(mergeMode === 'append' ? appendNotes(W).map((tv) => h('div', { class: 'bad', style: 'font-size:11px' }, `⚠ ${tv}`)) : []),
          h('table', { class: 'count-table' }, h('tbody', {},
            row(t('Projeye yazım'), sel(mergeMode, [['replace', t('Projeyi değiştir (mevcut panolar silinir)')], ['append', t('Mevcut projeye ekle')]], (v) => { mergeMode = v; render(); })),
            row(t('Mod paftaları'), h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: draw, onchange: (e) => { draw = e.target.checked; render(); } }), t(' çiz')), ' ',
              ...VIEW_KEYS.map((k) => h('label', { class: 'chk', style: 'margin-left:8px' }, h('input', { type: 'checkbox', checked: W.settings.views.includes(k), onchange: (e) => { const s = new Set(W.settings.views); if (e.target.checked) s.add(k); else s.delete(k); W.settings.views = [...s]; render(); } }), ` ${VIEW_KINDS[k].label}`))))),
          h('button', { class: 'btn small', type: 'button', onclick: () => H.saveBlob(`${fileBase(H)}_agtasarim_rapor.csv`, reportCsv(report), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]) }, t('Rapor CSV')));
      },
    };

    // adım önizlemesi: kurulum özeti + tek hat çiziminin applyOps dry-run özeti
    const preview = () => {
      try {
        const B = buildWizardProject(W, { upTo: step });
        const M = wizardModel(B);
        const A = analyze(M);
        const nC = B.project.list.reduce((s, p) => s + p.circuits.length, 0);
        const ops = viewOps(M, { views: W.settings.views, modes: A.modes, at: { x: 0, y: 0 }, unit: unitPerMm(), hasLayer: (n) => !!H.doc?.layers?.has?.(n) });
        const dr = applyOpsOn(H.doc, ops.ops, { dryRun: true, label: t('AGTASARIM önizleme') });
        const iss = B.issues.map((i) => `${i.severity === 'error' ? '✖' : '⚠'} ${i.text}`);
        return h('div', { class: 'muted', style: 'font-size:11px;border-top:1px solid var(--line,#444);margin-top:6px;padding-top:4px' },
          t('Önizleme: {length} pano, {nC} devre, {length2} kaynak, {length3} işletme modu · bulgular {error} hata / {warn} uyarı · tek hat (deneme): {v}', { length: B.project.list.length, nC, length2: M.sources.length, length3: A.modes.length, error: A.counts.error, warn: A.counts.warn, v: dr.ok ? t('{length} pafta, {summary}', { length: ops.pages.length, summary: describe(dr.summary) }) : (dr.errors || []).map((e) => e.message).join('; ') }),
          ...iss.map((tv) => h('div', { class: 'bad' }, tv)));
      } catch (err) { return h('div', { class: 'bad', style: 'font-size:11px' }, t('Önizleme: {message}', { message: err.message })); }
    };

    const favs = () => loadFavs();
    function render() {
      const idx = WIZ_STEPS.findIndex((s) => s.key === step);
      const favName = h('input', { value: W.main?.name || '', 'aria-label': t('Favori şablon adı'), placeholder: t('Favori şablon adı'), style: 'width:130px', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); saveFav(); } } }); // Enter formu gönderip sihirbazı kapatmasın
      const saveFav = () => {
        const name = favName.value.trim(); // prompt() Electron'da çalışmaz
        if (!name) return;
        saveFavs([...favs().filter((x) => x.name !== name), { name, data: W }]); render();
      };
      body.replaceChildren(
        h('h2', {}, t('Ağ tasarım sihirbazı (AGTASARIM)')),
        h('div', { class: 'actions', style: 'justify-content:flex-start;gap:6px;margin:0 0 6px;flex-wrap:wrap' },
          ...WIZ_STEPS.map((s, i) => h('button', { class: 'btn small' + (s.key === step ? ' primary' : ''), type: 'button', onclick: () => { step = s.key; render(); } }, `${i + 1}. ${s.label}`)),
          h('span', { style: 'flex:1' }),
          sel('', [['', t('Şablon…')], ['__sample', WIZ_SAMPLE.name], ...favs().map((x) => [x.name, `★ ${x.name}`])], (v) => {
            if (!v) return;
            W = normalizeWizard(v === '__sample' ? WIZ_SAMPLE : favs().find((x) => x.name === v)?.data);
            dimRes = null; report = null; render();
          }),
          favName, h('button', { class: 'btn small', type: 'button', title: t('Geçerli girdiyi favori şablon olarak sakla (bu tarayıcıda)'), onclick: saveFav }, t('★ Kaydet'))),
        h('p', { class: 'muted', style: 'font-size:11px;margin:0 0 6px' }, STEP_HELP[step]),
        h('div', { style: 'max-height:56vh;overflow:auto' }, views[step]()),
        preview(),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', type: 'button', onclick: () => { st.wizard = W; persist(); resolve(null); close(); } }, t('Kapat')),
          h('button', { class: 'btn', type: 'button', disabled: idx <= 0, onclick: () => { step = WIZ_STEPS[idx - 1].key; render(); } }, t('‹ Geri')),
          idx < WIZ_STEPS.length - 1
            ? h('button', { class: 'btn primary', type: 'button', onclick: () => { step = WIZ_STEPS[idx + 1].key; render(); } }, t('İleri ›'))
            : h('button', { class: 'btn primary', type: 'button', onclick: async () => {
              const ok = await H.confirm?.('AGTASARIM', mergeMode === 'replace' ? t('Pano projesi ve ağ verisi sihirbazdakiyle DEĞİŞTİRİLECEK (geri alınabilir). Devam edilsin mi?') : t('Sihirbazdaki panolar mevcut projeye eklenecek. Devam edilsin mi?'), t('Uygula')) ?? true;
              if (!ok) return;
              try {
                st.wizard = W;
                const r = applyWizard(W, { mode: mergeMode, draw });
                H.toast(t('AGTASARIM: {length} pano yazıldı{v}{v2}', { length: r.added.length, v: r.drawn?.ok ? t(', {length} mod paftası', { length: r.drawn.pages.length }) : '', v2: r.warnings.length ? ` — ${r.warnings.join('; ')}` : '' }));
                try { H.renderer?.zoomExtents?.(); } catch { /* yok say */ }
                resolve(r); close();
              } catch (err) { H.toast(`AGTASARIM: ${err.message}`, true); }
            } }, t('Uygula'))));
    }
    render();
    f.append(body);
  });
}

/** Proje boşsa varsayılan; doluysa ana panoyu ve kaynağı projeden öneren başlangıç girdisi */
function WIZ_DEFAULTS_FROM_PROJECT() {
  const P = getHost()?.project?.();
  const s = P?.source || {};
  const W = normalizeWizard({});
  if (+s.Sr > 0) { W.source.Sr = +s.Sr; if (+s.uk > 0) W.source.uk = +s.uk; if (+s.Pk > 0) W.source.Pk = +s.Pk; if (+s.SkQ > 0) W.source.SkQmax = +s.SkQ; }
  const net = normalizeNet(mdoc()?.net);
  if (net.system) W.source.earthing = net.system;
  if (net.grid?.params?.SkQmin) W.source.SkQmin = net.grid.params.SkQmin;
  return W;
}
