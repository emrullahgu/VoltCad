// Sanal kablolama (P4) + imalat tel listesi (P6) — arayüz ve kayıtlar (Dalga 3B "vwire").
// Hesap: src/cabinet/vwire.js (DOM'suz, tests/vwire.test.js) · Pano yerleşimi: src/cabinet.js + src/ext/cabinet.js
// Belge: docs/features/vwire.md
//
// Komutlar:
//   VIRTUALWIRE, SANALKABLO, SKABLO     şema bağlantılarını pano kanallarında yönlendirir: tel boyu, kesit, renk, yüksük, uç tipi;
//                                       sanal tel kaplamasını ön görünüşün üstüne çizer / siler
//   WIRELIST, TELLISTESI, TLISTE        imalat tel listesi → XLSX ve PDF (rapor kaynağı "wirelist")
// Kalıcılık: ayarlar proje eklenti verisinde (extData('vwire') → .vcad); kaplama çizgileri E-PANO-TEL katmanında,
// e._vwire alanı .vcad'de nesnenin içinde, DXF'te VOLTCAD XDATA "vwire" alanında.
// Rapor kaynağı: registerReportSource('wirelist') — RAPORLAR'da .vform şablonlarıyla da kullanılabilir (reports.js'e dokunulmaz).
// Bulgular: MESAJLAR'da "vwire" paketi (TEL.YOL, TEL.YERSIZ).
import { insXY } from '../ocs.js';
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerReportSource, registerXdataField, extData, getHost, registry,
} from '../ext-api.js';
import { registerPack } from '../rules.js';
import { buildSchemNet } from '../schemnet.js';
import { normalizeForm, buildReport, reportsXlsx, reportPdf } from '../reports.js';
import { XLSX_MIME } from '../xlsx.js';
import { linePath, newId } from '../editor.js';
import {
  VWIRE_SCHEMA, LAYER, XKEY, DEFAULTS, CODES, REFS, WIRELIST_FIELDS, WIRELIST_FORM, normalizeSettings, cabinetModel, connectionsFromSchemNet,
  routeAll, wireListRows, overlayEntities, isOverlay, summaryText, colorName,
} from '../cabinet/vwire.js';
import { foreignEntities } from '../cabinet/schemdev.js';
import { analyzeFor, cabinetOf } from './cabinet.js';
import { insertMatrix } from '../devices.js';
import { lookup as catLookup } from './catalog.js';
import { t, tn, tOut, numLocale } from '../i18n.js';
import { dict, own } from '../safeobj.js'; // Ü7 O-1

const KEY = 'vwire';
let fallback = null;
let curName = null;

// ---------------- durum ----------------
function store() {
  const H = getHost();
  if (!H?.project?.()) return (fallback ||= { schema: VWIRE_SCHEMA, panels: dict() });
  const s = extData(KEY, { schema: VWIRE_SCHEMA, panels: dict() });
  s.panels = dict(s.panels && typeof s.panels === 'object' ? s.panels : null); // Ü7 O-1
  return s;
}
/** Panonun sanal kablolama durumu {enabled, settings} (create: yoksa oluşturur) */
export function stateOf(pn, create = true) {
  if (!pn?.name) return null;
  const s = store();
  let st = s.panels[pn.name];
  if (!st) { if (!create) return null; st = s.panels[pn.name] = { enabled: true, settings: {} }; }
  st.settings = normalizeSettings(st.settings);
  if (typeof st.enabled !== 'boolean') st.enabled = true;
  return st;
}
const panelList = () => getHost()?.project?.()?.list || [];
const modelDoc = () => getHost()?.modelDoc || getHost()?.doc || null;
const lookup = (id) => { try { return catLookup(id) || null; } catch { return null; } };
function curPanel() {
  const list = panelList();
  let pn = list.find((p) => p.name === curName) || null;
  if (!pn && list.length) { const cur = getHost().project().cur; pn = list[cur] || list[0]; }
  curName = pn?.name || null;
  return pn;
}
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };

/**
 * Panonun sanal kablolaması: yerleşim (src/ext/cabinet.js analyzeFor) + şema bağlantıları (schemnet) → routeAll.
 * @returns {{A, M, conns, R}}
 */
export function computeFor(pn, doc = modelDoc(), settings = stateOf(pn)?.settings) {
  cabinetOf(pn); // yerleşim durumu yoksa varsayılanla oluşturulur
  const A = analyzeFor(pn);
  const M = cabinetModel(A, { lookup });
  let conns = [];
  // saha cihazlarına (motor) giden bağlantı pano içi tel değildir: dış kablo — "yerleşimde yok" bulgusu verilmez
  const field = new Set((A?.schem?.field || []).map((x) => x.tag)), foreign = A?.schem ? A.schem.foreign : foreignEntities(doc, pn, panelList());
  // başka panonun cihazı da öyle: aynı etiketi taşıyan yerel cihaza (ör. ana şalter) tel çekilmez
  const skip = (f) => foreign.has(f?.e) || field.has(f?.dt);
  try { conns = doc ? connectionsFromSchemNet(buildSchemNet(doc), { skip }) : []; } catch (err) { console.warn('Şema ağı kurulamadı', err); }
  const R = routeAll(M, conns, settings || {});
  return { A, M, conns, R };
}
/** Raporda / kurallarda kullanılacak panolar: sanal kablolaması etkin olanlar; hiçbiri yoksa yerleşim durumu olanlar */
function activePanels(project = getHost()?.project?.()) {
  const list = project?.list || [];
  const vs = project?.ext?.[KEY]?.panels || {};
  const on = list.filter((p) => vs[p.name]?.enabled !== false && vs[p.name]);
  if (on.length) return on;
  const cs = project?.ext?.cabinet?.panels || {};
  return list.filter((p) => cs[p.name]);
}
const ctxCache = new WeakMap();
function resultsFor(ctx) {
  const key = ctx && typeof ctx === 'object' ? ctx : null;
  if (key && ctxCache.has(key)) return ctxCache.get(key);
  const out = [];
  const P = ctx?.project?.list ? ctx.project : getHost()?.project?.();
  for (const pn of activePanels(P)) {
    try { out.push({ pn, ...computeFor(pn, ctx?.doc || modelDoc(), own(P?.ext?.[KEY]?.panels, pn.name)?.settings) }); } catch (err) { console.warn('Sanal kablolama', pn.name, err); }
  }
  if (key) ctxCache.set(key, out);
  return out;
}

// ---------------- rapor kaynağı, kural paketi, DXF alanı (DOM'suz) ----------------
registerReportSource('wirelist', {
  get label() { return tOut('İmalat tel listesi (sanal kablolama)'); },
  fields: WIRELIST_FIELDS,
  rows: (ctx) => resultsFor(ctx).flatMap((x) => wireListRows(x.R, { panel: x.pn.name })),
  get note() { return tOut('Yönlendirilmiş tel yok: pano yerleşimi (PANOYERLESIM) ve şema bağlantıları (tel katmanları) gerekir — SANALKABLO.'); },
});

try {
  registerPack({
    id: 'vwire', name: t('Sanal kablolama (tel güzergâhı)'), version: '1', source: 'cabinet',
    desc: t('Kanala ulaşamayan uçlar (TEL.YOL), ikiden çok tel alan uçlar (TEL.UC) ve pano yerleşiminde olmayan şema cihazları (TEL.YERSIZ)'),
    rules: Object.values(CODES).map((C) => ({
      code: C.code, scope: 'project', severity: C.severity, title: C.title, clause: C === CODES.UC ? REFS.ferrule : REFS.route, fix: C.fix, fixCmd: C.fixCmd,
      check: (tt, ctx) => {
        const P = getHost()?.project?.();
        if (!P?.ext?.[KEY]?.panels || !Object.keys(P.ext[KEY].panels).length) return null; // SANALKABLO hiç çalıştırılmadı
        const list = resultsFor(ctx).flatMap((x) => x.R.findings.filter((f) => f.code === C.code).map((f) => ({ message: `${x.pn.name}: ${f.message}`, severity: f.severity, key: `${x.pn.name}|${f.key || ''}`, data: f.data })));
        return list.length ? list : null;
      },
    })),
  });
} catch (err) { console.warn('Sanal kablolama kural paketi kaydedilemedi', err); }

registerXdataField({
  key: XKEY, label: t('Sanal tel kaplaması'),
  get: (e) => (isOverlay(e) ? JSON.stringify({ panel: String(e._vwire.panel).slice(0, 80), key: String(e._vwire.key).slice(0, 200), no: String(e._vwire.no || '').slice(0, 40), len: +e._vwire.len || 0 }) : ''),
  set: (e, v) => {
    try {
      const o = JSON.parse(String(v));
      if (o && typeof o.panel === 'string' && typeof o.key === 'string') e._vwire = { panel: o.panel.slice(0, 80), key: o.key.slice(0, 200), no: String(o.no ?? '').slice(0, 40), len: Number.isFinite(+o.len) ? +o.len : 0 };
    } catch { /* bozuk veri yok sayılır */ }
  },
});

// ---------------- kaplama ----------------
const kOf = () => { const u = +getHost()?.unitMm?.(); return u > 0 ? 1 / u : 1; };
/** Panonun ön görünüş INSERT'i (src/ext/cabinet.js PANOGORUNUS; e.cabinetPanel) */
export function frontInsertOf(doc, name) {
  for (const id of doc?.order || []) {
    const e = doc.items.get(id)?.e;
    if (e?.type === 'INSERT' && e.cabinetPanel === name) return e;
  }
  return null;
}
/** Panonun kaplama nesneleri (kimlikler) */
export function overlayIds(doc, name) {
  const out = [];
  for (const id of doc?.order || []) if (isOverlay(doc.items.get(id)?.e, name)) out.push(id);
  return out;
}
/**
 * Kaplamayı tek geri alma adımında yeniler: eski kaplama silinir, yenisi eklenir.
 * at: ön görünüşün (muhafaza sol alt) çizim noktası; verilmezse ön görünüş INSERT'inden alınır.
 * @returns {{added: number, removed: number, origin: [x, y]} | null}
 */
export function drawOverlay(doc, pn, R, A, at = null) {
  const ins = at ? null : frontInsertOf(doc, pn.name);
  if (!at && !ins) return null;
  const origin = at || insXY(ins);
  const plate = { x: A.layout.plate.x0, y: A.layout.plate.y0 };
  // INSERT'in tam dönüşümü (döndürme, aynalama, x/y ölçeği, blok taban noktası) — src/devices.js insertMatrix
  const matrix = ins ? insertMatrix(ins, doc.blocks?.get?.(ins.name)?.basePoint) : null;
  const ents = overlayEntities(R, { origin, plate, k: kOf(), panel: pn.name, matrix });
  if (!doc.layers.has(LAYER)) doc.addLayer(LAYER, '#ff7f00');
  const old = overlayIds(doc, pn.name);
  const changes = [
    ...old.map((id) => ({ id, before: structuredClone(doc.items.get(id).e), after: null })),
    ...ents.map((e) => ({ id: newId(), before: null, after: e })),
  ];
  if (changes.length) doc.commit(t('Sanal tel kaplaması: {name}', { name: pn.name }), changes);
  return { added: ents.length, removed: old.length, origin };
}
export function clearOverlay(doc, pn) {
  const ids = overlayIds(doc, pn.name);
  if (ids.length) doc.deleteIds(t('Sanal tel kaplaması silindi: {name}', { name: pn.name }), ids);
  return ids.length;
}

// ---------------- tel listesi çıktıları ----------------
const baseName = (H) => (H.app?.fileName || H.modelDoc?.name || 'proje').replace(/\.[^.]+$/, '');
/** Tel listesi raporu (src/reports.js buildReport); panel verilirse yalnız o pano */
export function wireListReport(ctx, panel = null) {
  const { form } = normalizeForm({ ...WIRELIST_FORM, filter: panel ? [{ field: 'panel', op: 'eq', value: panel }] : [] }, { sources: registry.reportSources });
  return buildReport(form, ctx, { sources: registry.reportSources || {} });
}
function reportCtx(H = getHost()) {
  const md = H?.modelDoc || null;
  return { doc: md, data: md?.vcRefdes || {}, project: H?.project?.() || { list: [] }, catalog: lookup, revisions: [], now: new Date() };
}
export async function exportWireList(kind, panel = null, H = getHost()) {
  if (panel) stateOf(panelList().find((p) => p.name === panel)); // SANALKABLO hiç açılmamış panoda da liste boş kalmaz
  const ctx = reportCtx(H), rep = wireListReport(ctx, panel);
  const missing = resultsFor(ctx).reduce((n, x) => n + (!panel || x.pn.name === panel ? x.R.skipped.length : 0), 0); // listeye giremeyen teller
  const nm = `${baseName(H)}_tel-listesi${panel ? '_' + String(panel).replace(/[^\w.-]+/g, '_') : ''}`;
  if (kind === 'xlsx') {
    const bytes = reportsXlsx([rep], { title: tOut('İmalat tel listesi') });
    await H.saveBlob(`${nm}.xlsx`, new Blob([bytes], { type: XLSX_MIME }), XLSX_MIME, [{ name: t('Excel çalışma kitabı'), extensions: ['xlsx'] }]);
  } else {
    const bytes = await reportPdf(rep);
    await H.saveBlob(`${nm}.pdf`, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
  }
  H.toast?.(t('Tel listesi ({kind}): {n} tel, {pageCount} sayfa', { kind: kind.toUpperCase(), n: rep.rows.length, pageCount: rep.pageCount }) + (missing ? tn('; {n} tel yönlendirilemedi (TEL.YOL)', missing) : ''), missing > 0);
  return rep;
}

// ---------------- komutlar ----------------
registerCommand(['VIRTUALWIRE', 'SANALKABLO', 'SKABLO'], 'vwire');
registerCommand(['WIRELIST', 'TELLISTESI', 'TELLİSTESİ', 'TLISTE'], 'vwireList');
registerAction('vwire', () => guard(openDialog, 'SANALKABLO'));
registerAction('vwireList', () => guard(listDialog, 'TELLISTESI'));
registerMenuItem({ label: t('Sanal kablolama (pano tel güzergâhı) — SANALKABLO'), kbd: 'SANALKABLO', run: () => getHost().editor.run('vwire') });
registerMenuItem({ label: t('İmalat tel listesi (XLSX / PDF) — TELLISTESI'), kbd: 'TELLISTESI', run: () => getHost().editor.run('vwireList') });

function guard(fn, name) {
  const H = getHost();
  return Promise.resolve().then(fn).catch((err) => { console.error(err); H?.toast?.(`${name}: ${err.message}`, true); });
}
const fmt = (v, d = 1) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(), { maximumFractionDigits: d }));
const drawingOpen = () => { const em = globalThis.document?.getElementById?.('empty'); return !em || em.classList.contains('hidden'); };

let pendingPlace = null;
async function openDialog() {
  const H = getHost(), { h } = H;
  if (!panelList().length) { H.toast(t('Önce bir pano oluşturun (Pano sekmesi) ve PANOYERLESIM ile yerleşimi kurun'), true); return; }
  const dlg = globalThis.document?.getElementById?.('dlg');
  dlg?.classList.add('wide');
  let action = null;
  try {
    await H.openDlg((f, resolve, close) => {
      const body = h('div', { style: 'max-height:70vh;overflow:auto;padding-right:6px' });
      const finish = (a) => { action = a; resolve(true); close(); };
      const build = () => {
        const pn = curPanel();
        const st = stateOf(pn);
        const s = st.settings;
        const res = h('div', { class: 'result' });
        const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
        const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
        const numIn = (k, title) => h('input', { type: 'number', step: 'any', min: '0', value: String(s[k]), 'data-k': k, title, onchange: (e) => { st.settings = normalizeSettings({ ...s, [k]: e.target.value }); persist(); build(); } });
        const sel = (k, opts) => h('select', { 'data-k': k, onchange: (e) => { st.settings = normalizeSettings({ ...s, [k]: e.target.value }); persist(); build(); } }, ...opts.map(([v, l]) => h('option', { value: v, selected: String(s[k]) === v }, l)));
        add(t('Pano'), h('select', { 'data-k': 'panel', onchange: (e) => { curName = e.target.value; build(); } }, ...panelList().map((p) => h('option', { value: p.name, selected: p.name === pn.name }, p.name))));
        add(t('Giriş/çıkış payı (mm)'), numIn('entry', t('Uçtan kanala her girişte / kanaldan çıkışta eklenen pay')));
        add(t('Kıvrım payı (mm)'), numIn('bend', t('Her yön değişiminde eklenen düzeltme')));
        add(t('Kanal geçişi payı (mm)'), numIn('transition', t('Kanaldan kanala her geçişte')));
        add(t('Uç bağlantı payı (mm)'), numIn('endReserve', t('Her uçta soyma / halka / yeniden bağlama payı')));
        add(t('En büyük erişim (mm)'), numIn('maxReach', t('Uçtan kanal kenarına en büyük mesafe; aşılırsa TEL.YOL')));
        add(t('Ray kenarı köprüsü ≤ (mm)'), numIn('jumperMax', t('Aynı rayda aynı yüzdeki uçlar arası kanalsız köprü teli (0: kapalı)')));
        add(t('Boy yuvarlama (mm)'), numIn('roundTo', t('0: yuvarlama yok')));
        add(t('Derinlik (2,5B)'), sel('zMode', [['2.5d', t('Uç yüksekliği ↔ kanal ortası eklenir')], ['2d', t('Yalnız plan uzunluğu')]]));
        add(t('Güç kesiti (mm²)'), numIn('powerCs', t('Şemada kesit yoksa ve devre kesiti bilinmiyorsa')));
        add(t('Kumanda kesiti (mm²)'), numIn('controlCs'));
        add(t('AC kumanda rengi'), sel('controlColor', [['RD', t('Kırmızı (RD)')], ['OG', t('Turuncu (OG)')], ['BN', t('Kahverengi (BN)')], ['GY', t('Gri (GY)')], ['WH', t('Beyaz (WH)')]]));
        add(t('İletken'), sel('conductor', [['esnek', t('Esnek (sınıf 5) — yüksüklü')], ['tek', t('Tek telli (sınıf 1/2) — yüksüksüz')]]));
        add(t('Pabuç kesitinden (mm²)'), numIn('lugFrom'));
        add(t('Konum süzgeci (+)'), h('input', { value: s.location, 'data-k': 'location', placeholder: t('boş: tüm şema'), onchange: (e) => { st.settings = normalizeSettings({ ...s, location: e.target.value }); persist(); build(); } }));
        let C;
        try { C = computeFor(pn); } catch (err) { res.append(h('p', { class: 'note', style: 'color:var(--danger)' }, t('Hesap yapılamadı: {message}', { message: err.message }))); C = null; }
        if (C) {
          const { R } = C;
          for (const tt of summaryText(R)) res.append(h('div', {}, tt));
          if (!C.conns.length) res.append(h('p', { class: 'note' }, t('Şemada uç → uç bağlantı bulunamadı (tel katmanları: POTANSIYEL → ayarlar).')));
          if (R.findings.length) {
            const ul = h('ul', { style: 'margin:6px 0;padding-left:18px;font-size:12px' });
            for (const x of R.findings.slice(0, 40)) ul.append(h('li', { style: x.severity === 'warning' ? 'color:var(--warn)' : 'color:var(--muted)' }, `${x.code}: ${x.message}`));
            if (R.findings.length > 40) ul.append(h('li', {}, tn('… {n} bulgu daha', R.findings.length - 40)));
            res.append(ul);
          }
          const tb = h('table', { class: 'tbl', style: 'font-size:11px;margin-top:6px' });
          tb.append(h('tr', {}, ...[t('Tel no'), t('Kaynak'), t('Hedef'), t('Boy mm'), t('Kesit'), t('Renk'), t('Uç (K / H)'), t('Güzergâh')].map((tt) => h('th', {}, tt))));
          for (const w of R.wires.slice(0, 300)) {
            tb.append(h('tr', {}, h('td', {}, w.no || ''), h('td', {}, w.from.ref), h('td', {}, w.to.ref), h('td', { style: 'text-align:right' }, fmt(w.length, 1)),
              h('td', {}, fmt(w.cs, 2)), h('td', { title: colorName(w.color) }, w.color), h('td', {}, `${w.from.ferrule.end} / ${w.to.ferrule.end}`),
              h('td', {}, w.kind === 'ray' ? t('ray kenarı') : w.ducts.join('→'))));
          }
          if (R.wires.length) res.append(tb);
          if (R.wires.length > 300) res.append(h('p', { class: 'note' }, t('İlk 300 tel gösterildi ({n}); tamamı tel listesinde.', { n: R.wires.length })));
        }
        const md = modelDoc();
        const hasFront = !!frontInsertOf(md, pn.name);
        const nOv = overlayIds(md, pn.name).length;
        body.replaceChildren(g, res,
          h('div', { class: 'actions', style: 'justify-content:flex-start;flex-wrap:wrap;gap:6px;margin-top:8px' },
            h('button', { class: 'btn small', type: 'button', title: hasFront ? t('Ön görünüş INSERT\'inin üstüne') : t('Ön görünüş yok: muhafaza sol alt köşesini gösterin'), onclick: () => finish({ kind: 'draw', pn, front: hasFront }) }, hasFront ? t('Kaplamayı çiz / yenile') : t('Kaplamayı çiz (nokta göster)')),
            h('button', { class: 'btn small', type: 'button', disabled: !nOv, onclick: () => finish({ kind: 'clear', pn }) }, t('Kaplamayı sil ({nOv})', { nOv })),
            h('button', { class: 'btn small', type: 'button', onclick: () => guard(() => exportWireList('xlsx', pn.name), 'TELLISTESI') }, t('Tel listesi XLSX')),
            h('button', { class: 'btn small', type: 'button', onclick: () => guard(() => exportWireList('pdf', pn.name), 'TELLISTESI') }, t('Tel listesi PDF'))),
          h('p', { class: 'note' }, t('Tel boyu = plan yolu (kanal orta çizgisi, Dijkstra) + derinlik bacağı + paylar (giriş/çıkış, kıvrım, kanal geçişi, uç). Uç konumu katalog uç tablosundan (mech.terminals), yoksa {pins} kuralından. Renk: {color}. Yüksük: {ferrule} (tipik). Paylar proje kabulüdür; imalattan önce örnek tellerle doğrulayın.', { pins: REFS.pins, color: REFS.color, ferrule: REFS.ferrule })));
      };
      build();
      f.append(h('h2', {}, t('Sanal kablolama — pano tel güzergâhı ve tel boyları')), body,
        h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
    });
  } finally { dlg?.classList.remove('wide'); }
  if (!action) return;
  const md = modelDoc();
  if (action.kind === 'clear') { const n = clearOverlay(md, action.pn); getHost().renderLayers?.(); H.toast(tn('{n} kaplama çizgisi silindi', n)); return; }
  if (action.kind === 'draw') {
    if (H.app?.inLayout) { H.app.message?.(t('Sanal tel kaplaması paftada çizilemez — Model sekmesine geçin'), true); return; }
    if (!drawingOpen()) { H.toast(t('Önce bir çizim açın ya da "Boş çizim" oluşturun'), true); return; }
    if (action.front) {
      const C = computeFor(action.pn, md);
      const r = drawOverlay(md, action.pn, C.R, C.A);
      getHost().renderLayers?.();
      H.toast(t('Sanal tel kaplaması: {added} tel ({removed} eski çizgi kaldırıldı)', { added: r?.added ?? 0, removed: r?.removed ?? 0 }));
    } else { pendingPlace = action.pn; H.editor.run('vwireplace'); }
  }
}

registerTool('vwireplace', (ed) => {
  const pn = pendingPlace || curPanel();
  const C = pn ? computeFor(pn, modelDoc()) : null;
  const k = kOf();
  return {
    prompt: t('SANALKABLO — Ön görünüşün (muhafaza sol alt köşesi) çizimdeki noktasını gösterin (Esc: iptal)'),
    onPoint(p) {
      pendingPlace = null;
      if (!pn || !C) { ed.finishTool(t('Pano yok')); return; }
      const r = drawOverlay(ed.doc, pn, C.R, C.A, [p[0], p[1]]);
      getHost()?.renderLayers?.();
      ed.finishTool(t('Sanal tel kaplaması: {added} tel çizildi ({name})', { added: r?.added ?? 0, name: pn.name }));
    },
    finish() { pendingPlace = null; ed.finishTool(t('Sanal tel kaplaması iptal edildi')); },
    preview(ctx, rr, c) {
      if (!C) return;
      const P = C.A.layout.plate;
      for (const w of C.R.wires.slice(0, 400)) linePath(ctx, rr, w.path.map(([x, y]) => [c[0] + (P.x0 + x) * k, c[1] + (P.y0 + y) * k]));
    },
  };
});

async function listDialog() {
  const H = getHost(), { h } = H;
  const panels = activePanels();
  let choice = null;
  await H.openDlg((f, resolve, close) => {
    const selP = h('select', { 'data-k': 'panel' }, h('option', { value: '' }, t('Tüm panolar ({n})', { n: panels.length })), ...panelList().map((p) => h('option', { value: p.name }, p.name)));
    const go = (kind) => { choice = { kind, panel: selP.value || null }; resolve(true); close(); };
    f.append(h('h2', {}, t('İmalat tel listesi')),
      h('div', { class: 'prop-grid' }, h('label', {}, t('Pano')), selP),
      h('p', { class: 'note' }, t('Tel boyu, kesit, renk, yüksük ve uç tipi sanal kablolamadan (SANALKABLO) gelir. RAPORLAR penceresinde "wirelist" kaynaklı .vform şablonlarıyla da kullanılabilir.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => go('xlsx') }, 'XLSX'),
        h('button', { class: 'btn', type: 'button', onclick: () => go('pdf') }, 'PDF'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(false); close(); } }, t('Kapat'))));
  });
  if (choice) await exportWireList(choice.kind, choice.panel, H);
}

/** Testler için */
export const _test = { store, activePanels, resultsFor, setCur: (n) => { curName = n; }, DEFAULTS };
