// Rapor yöneticisi: .vform şablonlarından cihaz listesi, malzeme listesi, içindekiler, sayfa listesi, pano cetvelleri,
// revizyon listesi (ve 2c-11 gelince klemens planı / kablo listesi). Çıktı: gezinmeli PDF kitabı (yer imi + bağlantı),
// çizim paftası, XLSX, CSV. Mantık: src/reports.js, src/xlsx.js · Belge: docs/features/reports.md
//   REPORTS (RAPORLAR, RAPORYONETICI)     rapor yöneticisi penceresi (seçim, önizleme, revizyonlar, şablonlar)
//   REPORTBOOK (RAPORKITABI, RAPORPDF)    seçili raporlar → tek PDF (içindekiler, yer imleri, iç bağlantılar)
//   REPORTXLSX (RAPORXLSX)                seçili raporlar → XLSX (rapor başına bir sayfa)
//   REPORTLAYOUT (RAPORPAFTA)             seçili raporlar → çizim paftaları (LINE/TEXT; yeniden üretimde eskiler değişir)
//   XLSXIMPORT (XLSXAL, TABLOAL)          XLSX/CSV tablosu → revizyon listesi ya da rapor paftası
// Kalıcılık: proje eklenti verisi extData('reports') (.vcad "panels" ve tarayıcı deposu): seçim, seçenekler, revizyonlar,
// projeye özel şablonlar. Rapor paftaları çizimin parçasıdır (DXF/DWG ile taşınır).
import { registerCommand, registerAction, registerMenuItem, registerExportItem, extData, getHost, registry } from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import {
  parseVform, vformText, buildReport, composeBook, bookPdf, reportsXlsx, reportCsv, reportLayouts, isReportLayoutName, isGeneratedReportLayout,
  revisionsFromTable, normalizeRevision, tableReport, SOURCES, reportTable,
} from '../reports.js';
import { readWorkbook, parseCsv, XLSX_MIME } from '../xlsx.js';
import { fieldEnv } from '../fields.js';
import { decodeBytes } from '../prices.js';
import { ensureData } from '../projstruct.js';
import { layoutPage } from '../plot/layoutpage.js';
import { replaceLayouts } from '../layout/list.js';
import { plotBookPages } from '../plot/bookfont.js';
import { lookup as catalogLookup } from './catalog.js';
import { t, tn, getOutLang } from '../i18n.js';
import { todayIso } from '../i18nout.js';

const KEY = 'reports';

// ---------------- yerleşik şablonlar (Vite: forms/*.vform metin olarak; Node testlerinde setBuiltinForms) ----------------
let RAW = {};
try { RAW = import.meta.glob('../../forms/*.vform', { query: '?raw', import: 'default', eager: true }); } catch { RAW = {}; }
/** Yerleşik şablonlar: id → form (sıra: ORDER, sonra ad) */
export const BUILTIN = new Map();
const ORDER = ['icindekiler', 'cihaz-listesi', 'malzeme-listesi', 'sayfa-listesi', 'pano-cetveli', 'revizyon-listesi', 'klemens-plani', 'kablo-listesi', 'kablo-damar-plani', 'tel-listesi'];
/** Şablon metinlerini yükler ({yol: metin}); hatalılar konsola yazılır */
export function setBuiltinForms(map) {
  BUILTIN.clear();
  const list = [];
  for (const [p, text] of Object.entries(map || {})) {
    const r = parseVform(text, { sources: allSources() });
    if (!r.form || r.errors.length) { console.warn(`Rapor şablonu ${p}: ${r.errors.join('; ')}`); continue; }
    list.push(r.form);
  }
  list.sort((a, b) => (ORDER.indexOf(a.id) + 1 || 99) - (ORDER.indexOf(b.id) + 1 || 99) || a.name.localeCompare(b.name, 'tr'));
  for (const f of list) BUILTIN.set(f.id, f);
}
setBuiltinForms(RAW);

/** Kayıtlı (registerReportSource) + yerleşik kaynaklar */
export function allSources() { return { ...SOURCES, ...(registry.reportSources || {}) }; }
const regSources = () => registry.reportSources || {};

/** Proje durumu: {selected: [id], picked?: seçim elle yapıldı (boş olabilir), toc, drawings, title, revisions: [], forms: {id: vform nesnesi}} */
export function state() {
  const st = extData(KEY, { selected: [], toc: true, drawings: false, title: '', revisions: [], forms: {} });
  if (!Array.isArray(st.selected)) st.selected = [];
  if (!Array.isArray(st.revisions)) st.revisions = [];
  if (!st.forms || typeof st.forms !== 'object') st.forms = {};
  return st;
}
registerExtBlank(KEY, state);
/** Tüm şablonlar: yerleşik + projeye özel (aynı kimlikte proje şablonu kazanır) */
export function allForms() {
  const out = new Map(BUILTIN);
  for (const [id, o] of Object.entries(state().forms)) {
    const r = parseVform(JSON.stringify(o), { sources: allSources() });
    if (r.form && !r.errors.length) out.set(id, { ...r.form, id, project: true });
  }
  return out;
}
/** Kitaba girecek şablonlar (seçim sırası; içindekiler ayrı) */
export function selectedForms() {
  const all = allForms();
  const sel = state().selected.filter((id) => all.has(id) && id !== 'icindekiler');
  if (!sel.length && (state().picked || state().selected.length)) return []; // kullanıcı seçimi boşalttı: varsayılana dönülmez
  const ids = sel.length ? sel : [...all.keys()].filter((id) => id !== 'icindekiler' && !all.get(id).source.match(/^(terminals|cables|cablecores|wires|table)$/));
  return ids.map((id) => all.get(id));
}

/** Toplu çıktı için seçim: boşsa kullanıcı uyarılır (guard bildirir) */
function pickedForms() {
  const l = selectedForms();
  if (!l.length) throw new Error(t('Rapor seçilmedi — RAPORLAR penceresinde en az bir rapor işaretleyin'));
  return l;
}

/** Rapor veri bağlamı */
export function reportContext(H = getHost()) {
  const md = H?.modelDoc || null;
  return {
    doc: md, data: md ? ensureData(md) : {}, project: H?.project?.() || { list: [] },
    catalog: (id) => { try { return catalogLookup(id); } catch { return null; } },
    revisions: state().revisions, now: new Date(),
  };
}
const fieldBase = () => { try { return fieldEnv.base?.() || {}; } catch { return {}; } };
const baseName = (H) => (H.app?.fileName || H.modelDoc?.name || 'proje').replace(/\.[^.]+$/, '');
// _vcReport işareti; yoksa (DXF'ten açılmış) bilinen şablon kimliği ad deseni + rapor içeriği (src/reports.js)
const isReportLayout = (L) => isGeneratedReportLayout(L, allForms().keys());

function guard(fn, name) {
  const H = getHost();
  return Promise.resolve().then(fn).catch((err) => { console.error(err); H?.toast?.(`${name}: ${err.message}`, true); return null; });
}

// ---------------- çıktılar ----------------

/** Paftaları kitap için çizdirir (rapor paftaları hariç) */
async function drawingsFor(H) {
  const md = H.modelDoc;
  const ls = (md.layouts || []).filter((L) => !isReportLayout(L));
  if (!ls.length) return { drawings: [], pages: [], warns: [] };
  const data = ensureData(md);
  const lost = await registry.imagesNote?.(md, ls.map((L) => L.name));
  const pages = ls.map((L) => layoutPage(md, L));
  const cut = ls.filter((_, i) => pages[i].clipped).map((L) => L.name), warns = [lost, cut.length ? `${cut.join(', ')}: ${t('⚠ Çizim yazdırılabilir alana sığmıyor; kenarlar kırpılır.')}` : ''].filter(Boolean);
  const drawings = ls.map((L) => { const m = data.sheets?.[L.name] || {}; return { sheet: L.name, title: m.desc ? `${L.name} — ${m.desc}` : L.name, pageNo: m.pageNo || '' }; });
  return { drawings, pages: await plotBookPages(pages), warns };
}

/** Seçili raporların PDF kitabı → baytlar; warns: içeriksiz ya da kırpılarak basılan paftalar */
export async function makeBook(H = getHost(), o = {}) {
  const st = state();
  const forms = o.forms || pickedForms();
  const all = allForms();
  const tocForm = (o.toc ?? st.toc) ? all.get('icindekiler') || null : null;
  const dr = (o.drawings ?? st.drawings) ? await drawingsFor(H) : { drawings: [], pages: [], warns: [] };
  const book = composeBook(forms, reportContext(H), { tocForm, drawings: dr.drawings, sources: regSources() });
  const bytes = await bookPdf(book, { base: fieldBase(), title: st.title || baseName(H), drawingPages: dr.pages });
  return { bytes, book, warns: dr.warns };
}
export async function exportBook(H = getHost()) {
  H.busy?.(true, t('Rapor kitabı hazırlanıyor…'));
  try {
    const { bytes, book, warns } = await makeBook(H);
    if (await H.saveBlob(`${baseName(H)}_raporlar.pdf`, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]) === null) return;
    H.toast([t('Rapor kitabı: {pages} sayfa, {parts} bölüm (yer imleri ve iç bağlantılarla)', { pages: book.pageCount, parts: book.parts.length }), ...warns].join('\n'), warns.length > 0); // uyarılar kayıt penceresinden sonra
  } finally { H.busy?.(false); }
}
export function makeXlsx(H = getHost(), forms = pickedForms()) {
  const ctx = reportContext(H);
  const reps = forms.map((f) => buildReport(f, ctx, { sources: regSources() }));
  return reportsXlsx(reps, { title: state().title || baseName(H) });
}
export async function exportXlsx(H = getHost(), forms = pickedForms()) {
  const bytes = makeXlsx(H, forms);
  if (await H.saveBlob(`${baseName(H)}_raporlar.xlsx`, new Blob([bytes], { type: XLSX_MIME }), XLSX_MIME, [{ name: t('Excel çalışma kitabı'), extensions: ['xlsx'] }]) === null) return;
  H.toast(tn('XLSX: {n} rapor (her biri ayrı sayfa)', forms.length));
}
export async function exportCsv(H, form) {
  const rep = buildReport(form, reportContext(H), { sources: regSources() });
  await H.saveBlob(`${baseName(H)}_${form.id}.csv`, reportCsv(rep), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
}

/**
 * Raporları çizim paftası olarak üretir; aynı raporun eski paftaları silinir (yeniden üretim).
 * @returns {{added: string[], removed: string[]}}
 */
export function makeLayouts(H = getHost(), forms = pickedForms(), o = {}) {
  const md = H.modelDoc;
  md.layouts = md.layouts || [];
  const ctx = reportContext(H);
  const added = [], removed = [], next = [...md.layouts];
  // etkin pafta nesnesi: silme/ekleme dizinleri kaydırır, sonda yeniden aranır
  const active = H.app?.inLayout ? md.layouts[H.app.layoutIndex] || null : null;
  for (const f of forms) {
    const rep = o.rep && forms.length === 1 ? o.rep : buildReport(f, ctx, { sources: regSources() });
    for (let i = next.length - 1; i >= 0; i--) {
      const L = next[i];
      // işaretli paftada yalnız işaret; işaretsizde ad + içerik yedeği (kullanıcı paftası silinmez)
      if (L._vcReport ? L._vcReport === f.id : isReportLayoutName(L.name, rep) && isGeneratedReportLayout(L, [f.id])) { removed.push(L.name); next.splice(i, 1); }
    }
    if (!md.layers.has('VC-RAPOR')) md.addLayer('VC-RAPOR', '#ffffff');
    for (const L of reportLayouts(rep, { base: fieldBase() })) {
      next.push({ name: L.name, tab: next.length + 1, min: { x: 0, y: 0 }, max: { x: L.W, y: L.H }, entities: L.entities, viewports: [], _vcReport: f.id });
      added.push(L.name);
    }
  }
  if (H.app?.inLayout && !next.includes(active)) H.app.setLayout?.(-1); // etkin pafta yeniden üretilen rapor paftasıydı: adım model yığınına yazılır
  replaceLayouts(md, next, { lead: H.doc || md, label: tn('{n} rapor paftası üretildi', added.length), refresh: () => {
    const idx = H.app?.inLayout ? md.layouts.indexOf(active) : -1;
    if (idx >= 0) H.app.layoutIndex = idx; // kullanıcı paftası kaydı: sekme ve ekran aynı paftada kalır
    H.app?.renderLayoutTabs?.();
  } });
  H.renderer?.request?.();
  return { added, removed };
}

// ---------------- dosya seçme ----------------
async function pickFile(accept, filters) {
  const desk = typeof window !== 'undefined' ? window.desktop : null;
  if (desk?.openFile) { const f = await desk.openFile(filters); return f ? { name: f.name, data: f.data } : null; }
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = async () => { const f = i.files?.[0]; res(f ? { name: f.name, data: await f.arrayBuffer() } : null); };
    i.click();
  });
}
/** XLSX/CSV dosyası → {sheets: [{name, rows}]} */
export function readTableFile(name, data) {
  const ext = String(name).split('.').pop().toLowerCase();
  if (ext === 'xlsx' || ext === 'xlsm') return readWorkbook(new Uint8Array(data), { errorText: true });
  const text = typeof data === 'string' ? data : decodeBytes(new Uint8Array(data)); // UTF-8 (BOM/UTF-16) geçersizse Windows-1254
  return { sheets: [{ name: String(name).replace(/\.[^.]+$/, ''), rows: parseCsv(text) }] };
}
/** Revizyonları tablodan ekler (aynı rev. kodu güncellenir) */
export function importRevisions(rows) {
  const st = state();
  const list = revisionsFromTable(rows);
  for (const r of list) { const i = st.revisions.findIndex((x) => x.rev === r.rev); if (i >= 0) st.revisions[i] = r; else st.revisions.push(r); }
  getHost()?.saveProject?.();
  return list.length;
}

// ---------------- arayüz ----------------
function previewTable(H, rep, max = 60) {
  const { h } = H;
  const tb = reportTable(rep);
  const body = tb.rows.slice(1, max + 1).map((r, i) => h('tr', { style: tb.styles[i + 1] ? 'font-weight:600;background:var(--bg2, #2a2f38)' : '' }, ...rep.form.columns.map((_, k) => h('td', {}, r[k] == null ? '' : String(r[k])))));
  return h('div', { style: 'max-height:40vh;overflow:auto;border:1px solid var(--line, #444);margin-top:6px' },
    h('table', { class: 'tbl', style: 'font-size:11px;border-collapse:collapse;width:100%' },
      h('thead', {}, h('tr', {}, ...tb.rows[0].map((c) => h('th', { style: 'text-align:left;position:sticky;top:0;background:var(--bg, #1e2228)' }, c)))),
      h('tbody', {}, ...body)),
    tb.rows.length - 1 > max ? h('p', { class: 'muted' }, tn('… {n} satır daha', tb.rows.length - 1 - max)) : null,
    rep.notes.length ? h('p', { class: 'muted' }, rep.notes.join(' · ')) : null);
}

function revisionEditor(H, onChange) {
  const { h } = H;
  const st = state();
  const wrap = h('div', {});
  const draw = () => {
    const rows = st.revisions.map((r, i) => h('tr', {},
      ...['rev', 'date', 'desc', 'by', 'checked', 'approved'].map((k) => h('td', {}, h('input', { value: r[k] || '', style: `width:${k === 'desc' ? 220 : k === 'rev' ? 40 : 90}px`, oninput: (e) => { r[k] = e.target.value; }, onchange: () => { const n = normalizeRevision(r); if (n) st.revisions[i] = n; H.saveProject?.(); onChange?.(); } }))),
      h('td', {}, h('button', { class: 'btn small', type: 'button', title: t('Sil'), onclick: () => { st.revisions.splice(i, 1); H.saveProject?.(); draw(); onChange?.(); } }, '✕'))));
    wrap.replaceChildren(
      h('table', { style: 'font-size:12px' }, h('thead', {}, h('tr', {}, ...[t('Rev.'), t('Tarih'), t('Açıklama'), t('Hazırlayan'), t('Kontrol'), t('Onay'), ''].map((x) => h('th', { style: 'text-align:left' }, x)))), h('tbody', {}, ...rows)),
      h('div', { class: 'row', style: 'gap:6px;margin-top:4px' },
        h('button', { class: 'btn small', type: 'button', onclick: () => {
          const last = st.revisions[st.revisions.length - 1]?.rev || '';
          const next = /^\d+$/.test(last) ? String(+last + 1) : /^[A-Y]$/i.test(last) ? String.fromCharCode(last.toUpperCase().charCodeAt(0) + 1) : last ? `${last}.1` : '0';
          st.revisions.push({ rev: next, date: todayIso(), desc: '', by: '', checked: '', approved: '' });
          H.saveProject?.(); draw(); onChange?.();
        } }, t('+ Revizyon')),
        h('button', { class: 'btn small', type: 'button', onclick: () => guard(async () => {
          const f = await pickFile('.xlsx,.csv,.txt', [{ name: t('Tablo (XLSX, CSV)'), extensions: ['xlsx', 'csv', 'txt'] }]);
          if (!f) return;
          const n = importRevisions(readTableFile(f.name, f.data).sheets[0]?.rows || []);
          H.toast(tn('{n} revizyon kaydı alındı', n)); draw(); onChange?.();
        }, t('Revizyon içe aktarma')) }, t('XLSX/CSV\'den al'))));
  };
  draw();
  return wrap;
}

/** RAPORLAR penceresi */
export function openManager() {
  const H = getHost(), { h } = H;
  const st = state();
  const dlg = H.$?.('#dlg');
  const prevW = dlg?.style?.width;
  if (dlg?.style) dlg.style.width = 'min(1100px, 96vw)';
  let forms = allForms();
  const ctx = reportContext(H);
  let focus = st.selected[0] || [...forms.keys()].find((k) => k !== 'icindekiler');
  return H.openDlg((f, resolve, close) => {
    const listEl = h('div', { style: 'max-height:34vh;overflow:auto' });
    const prevEl = h('div', {});
    const counts = new Map();
    const repOf = (form) => { try { return buildReport(form, ctx, { sources: regSources() }); } catch (err) { return { error: err.message }; } };
    const isSel = (id) => selectedForms().some((x) => x.id === id);
    const setSel = (id, on) => {
      st.selected = selectedForms().map((x) => x.id).filter((x) => x !== id);
      st.picked = true;
      if (on) { const order = [...forms.keys()]; st.selected.push(id); st.selected.sort((a, b) => order.indexOf(a) - order.indexOf(b)); }
      H.saveProject?.();
    };
    const drawList = () => {
      listEl.replaceChildren(...[...forms.values()].filter((fm) => fm.id !== 'icindekiler').map((fm) => {
        if (!counts.has(fm.id)) { const r = repOf(fm); counts.set(fm.id, r.error ? t('hata: {message}', { message: r.error }) : t('{rows} kayıt, {pages} sayfa', { rows: r.rows.length, pages: r.pageCount })); }
        const src = allSources()[fm.source];
        return h('div', { class: 'row', style: `gap:8px;align-items:center;padding:2px 4px;${fm.id === focus ? 'background:var(--sel, rgba(80,140,255,.18))' : ''}` },
          h('input', { type: 'checkbox', checked: isSel(fm.id), onchange: (e) => setSel(fm.id, e.target.checked) }),
          h('a', { href: '#', style: 'flex:1', onclick: (e) => { e.preventDefault(); focus = fm.id; drawList(); drawPreview(); } }, fm.project ? t('{name} (proje şablonu)', { name: fm.name }) : `${fm.name}`),
          h('span', { class: 'muted', style: 'min-width:220px' }, src?.placeholder && !regSources()[fm.source] ? t('{source} — yer tutucu', { source: src?.label || fm.source }) : `${src?.label || fm.source}`),
          h('span', { class: 'muted', style: 'min-width:130px;text-align:right' }, counts.get(fm.id)));
      }));
    };
    const drawPreview = () => {
      const fm = forms.get(focus);
      if (!fm) { prevEl.replaceChildren(); return; }
      const rep = repOf(fm);
      prevEl.replaceChildren(
        h('h3', { style: 'margin:8px 0 2px' }, `${fm.title}`), h('p', { class: 'muted', style: 'margin:0' }, fm.description || ''),
        rep.error ? h('p', { class: 'err' }, rep.error) : previewTable(H, rep),
        h('div', { class: 'row', style: 'gap:6px;margin-top:6px;flex-wrap:wrap' },
          h('button', { class: 'btn small', type: 'button', onclick: () => guard(async () => { const b = await makeBook(H, { forms: [fm], toc: false, drawings: false }); await H.saveBlob(`${baseName(H)}_${fm.id}.pdf`, new Blob([b.bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]); }, 'PDF') }, t('Bu rapor: PDF')),
          h('button', { class: 'btn small', type: 'button', onclick: () => guard(() => exportXlsx(H, [fm]), 'XLSX') }, 'XLSX'),
          h('button', { class: 'btn small', type: 'button', onclick: () => guard(() => exportCsv(H, fm), 'CSV') }, 'CSV'),
          h('button', { class: 'btn small', type: 'button', onclick: () => guard(() => { const r = makeLayouts(H, [fm]); H.toast(t('Pafta: {list}', { list: r.added.join(', ') }) + (r.removed.length ? tn(' ({n} eski pafta değişti)', r.removed.length) : '')); }, t('Pafta')) }, t('Pafta üret')),
          h('button', { class: 'btn small', type: 'button', onclick: () => guard(async () => { await H.saveBlob(`${fm.id}.vform`, vformText(fm), 'application/json', [{ name: t('VoltCAD rapor şablonu'), extensions: ['vform'] }]); }, t('Şablon')) }, t('Şablonu kaydet (.vform)')),
          fm.project ? h('button', { class: 'btn small danger', type: 'button', onclick: () => { delete st.forms[fm.id]; H.saveProject?.(); forms = allForms(); counts.delete(fm.id); focus = [...forms.keys()].find((k) => k !== 'icindekiler'); drawList(); drawPreview(); } }, t('Proje şablonunu sil')) : null));
    };
    const importForm = () => guard(async () => {
      const file = await pickFile('.vform,.json', [{ name: t('VoltCAD rapor şablonu'), extensions: ['vform', 'json'] }]);
      if (!file) return;
      const text = typeof file.data === 'string' ? file.data : new TextDecoder('utf-8').decode(new Uint8Array(file.data));
      const r = parseVform(text, { sources: allSources() });
      if (!r.form || r.errors.length) throw new Error(r.errors.join('; '));
      st.forms[r.form.id] = JSON.parse(vformText(r.form));
      H.saveProject?.();
      forms = allForms(); counts.delete(r.form.id); focus = r.form.id;
      drawList(); drawPreview();
      H.toast(t('Şablon eklendi: {name}', { name: r.form.name }) + (r.warnings.length ? t(' (uyarı: {warn})', { warn: r.warnings.join('; ') }) : ''));
    }, t('Şablon içe aktarma'));
    const tocCb = h('input', { type: 'checkbox', checked: !!st.toc, onchange: (e) => { st.toc = e.target.checked; H.saveProject?.(); } });
    const drCb = h('input', { type: 'checkbox', checked: !!st.drawings, onchange: (e) => { st.drawings = e.target.checked; H.saveProject?.(); } });
    const title = h('input', { value: st.title || '', placeholder: baseName(H), oninput: (e) => { st.title = e.target.value; }, onchange: () => H.saveProject?.() });
    f.append(h('h2', {}, t('Raporlar')),
      h('p', { class: 'muted' }, t('İşaretli raporlar kitaba (PDF), XLSX\'e ve pafta üretimine girer. Şablonlar forms/*.vform (jenerik) ve projeye eklenen .vform dosyalarıdır.')),
      listEl, prevEl,
      h('h3', { style: 'margin:10px 0 2px' }, t('Revizyonlar')), revisionEditor(H, () => { counts.delete('revizyon-listesi'); drawList(); if (focus === 'revizyon-listesi') drawPreview(); }),
      h('div', { class: 'row', style: 'gap:12px;margin-top:10px;align-items:center;flex-wrap:wrap' },
        h('label', { class: 'chk' }, tocCb, t('İçindekiler')), h('label', { class: 'chk' }, drCb, t('Paftaları kitaba ekle')),
        h('label', {}, t('Kitap başlığı') + ' ', title)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: importForm }, t('Şablon ekle (.vform)')),
        h('button', { class: 'btn', type: 'button', onclick: () => guard(() => { const r = makeLayouts(H); H.toast(tn('{n} rapor paftası üretildi', r.added.length) + (r.removed.length ? tn(', {n} eski pafta değişti', r.removed.length) : '')); }, t('Pafta')) }, t('Paftaları üret')),
        h('button', { class: 'btn', type: 'button', onclick: () => guard(() => exportXlsx(H), 'XLSX') }, 'XLSX'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => guard(() => exportBook(H), 'PDF') }, t('PDF kitabı')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
    drawList(); drawPreview();
  }).finally(() => { if (dlg?.style) dlg.style.width = prevW; });
}

/** Tablo paftasının kimliği: dosya adı + sayfanın özgün adı. Okunur kısım yalnız a-z 0-9 olduğundan ("Zone A" = "Zone-A") özet eklenir. */
export function tableFormId(file, sheet) {
  let x = 0x811c9dc5;
  for (const ch of `${file}\n${sheet}`) x = Math.imul(x ^ ch.codePointAt(0), 0x01000193) >>> 0;
  const slug = String(sheet).toLocaleLowerCase('tr-TR').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 26).replace(/-$/, '');
  return `tablo-${slug ? slug + '-' : ''}${x.toString(36)}`;
}

/** XLSXAL: tabloyu revizyon listesine ya da rapor paftasına aktarır */
export async function importTableFlow(file = null) {
  const H = getHost(), { h } = H;
  const f = file || await pickFile('.xlsx,.csv,.txt', [{ name: t('Tablo (XLSX, CSV)'), extensions: ['xlsx', 'csv', 'txt'] }]);
  if (!f) return null;
  const wb = readTableFile(f.name, f.data);
  if (!wb.sheets.length) throw new Error(t('Tabloda sayfa yok'));
  return H.openDlg((dlg, resolve, close) => {
    let si = 0;
    const sel = h('select', { onchange: (e) => { si = +e.target.value; draw(); } }, ...wb.sheets.map((s, i) => h('option', { value: String(i) }, tn('{name} ({n} satır)', s.rows.length, { name: s.name }))));
    const prev = h('div', {});
    const draw = () => {
      const { form, table } = tableReport(wb.sheets[si].rows, { title: wb.sheets[si].name.toLocaleUpperCase(getOutLang()) });
      prev.replaceChildren(previewTable(H, buildReport(form, { table }), 30));
    };
    const asLayout = () => guard(() => {
      const s = wb.sheets[si];
      const { form, table } = tableReport(s.rows, { title: s.name.toLocaleUpperCase(getOutLang()), name: s.name });
      form.id = tableFormId(f.name, s.name);
      const rep = buildReport(form, { table });
      const r = makeLayouts(H, [form], { rep });
      H.toast(t('Tablo paftası: {list}', { list: r.added.join(', ') }) + (r.removed.length ? tn(' ({n} eski pafta değişti)', r.removed.length) : '')); resolve(true); close();
    }, t('Tablo paftası'));
    const asRev = () => { const n = importRevisions(wb.sheets[si].rows); H.toast(tn('{n} revizyon kaydı alındı', n)); resolve(true); close(); };
    dlg.append(h('h2', {}, t('Tablo içe aktar — {name}', { name: f.name })), h('label', {}, t('Sayfa') + ' ', sel), prev,
      h('p', { class: 'muted' }, t('XLSX okuma: paylaşılan dizgiler ve sayfa XML\'i (biçim, birleştirilmiş hücre ve formül yorumlanmaz; formülün son değeri okunur). İlk satır başlık sayılır.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: asRev }, t('Revizyon listesine ekle')),
        h('button', { class: 'btn primary', type: 'button', onclick: asLayout }, t('Rapor paftası olarak ekle')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal'))));
    draw();
  });
}

// ---------------- komutlar ----------------
registerCommand(['REPORTS', 'RAPORLAR', 'RAPORYONETICI'], 'reportsManager');
registerAction('reportsManager', () => guard(() => openManager(), 'RAPORLAR'));
registerCommand(['REPORTBOOK', 'RAPORKITABI', 'RAPORPDF'], 'reportsBook');
registerAction('reportsBook', () => guard(() => exportBook(getHost()), t('Rapor kitabı')));
registerCommand(['REPORTXLSX', 'RAPORXLSX'], 'reportsXlsx');
registerAction('reportsXlsx', () => guard(() => exportXlsx(getHost()), 'XLSX'));
registerCommand(['REPORTLAYOUT', 'RAPORPAFTA'], 'reportsLayout');
registerAction('reportsLayout', () => guard(() => { const H = getHost(); const r = makeLayouts(H); H.toast(tn('{n} rapor paftası üretildi', r.added.length)); }, t('Rapor paftası')));
registerCommand(['XLSXIMPORT', 'XLSXAL', 'TABLOAL'], 'reportsTableImport');
registerAction('reportsTableImport', () => guard(() => importTableFlow(), t('Tablo içe aktarma')));
registerMenuItem({ label: t('Raporlar (cihaz/malzeme listesi, içindekiler, pano cetveli…) — RAPORLAR'), kbd: 'RAPORLAR', run: () => getHost().editor.run('reportsManager') });
registerMenuItem({ label: t('Tablo içe aktar (XLSX/CSV) — XLSXAL'), kbd: 'XLSXAL', run: () => getHost().editor.run('reportsTableImport') });
registerExportItem({ label: t('Rapor kitabı (PDF, yer imli)'), kbd: 'RAPORPDF', run: () => getHost().editor.run('reportsBook') });
registerExportItem({ label: t('Raporlar (XLSX)'), kbd: 'RAPORXLSX', run: () => getHost().editor.run('reportsXlsx') });
