// Teknik şartname (S25 kalanı) + fiyat listesi XLSX/PDF içe aktarma.
//   SPECGEN (SARTNAME, TEKNIKSARTNAME)      keşif kalemleri + katalog nitelikleri + forms/sartname/*.vform → teknik şartname
//                                           (önizleme, uyarılar; PDF, metin, XLSX; rapor yöneticisine ekleme)
//   PRICEIMPORT (FIYATAL, FIYATICEAKTAR)    XLSX / PDF / CSV fiyat listesi → sütun eşleme sihirbazı → MALIYET fiyat listesi
// Rapor kaynağı: registerReportSource('sartname') — forms/sartname/*.vform şablonları RAPORLAR'da da kullanılabilir.
// Mantık: src/spec/sartname.js, src/prices.js (parsePriceList satır girişi, suggestMapping), src/prices-pdf.js (PDF tablo sezgisi),
// src/xlsx.js readWorkbook (yalnız okuma). Keşif/maliyet durumu: src/ext/boqcost.js (salt okunur kullanım + liste ekleme).
// Kalıcılık: proje eklenti verisi extData('budget') (.vcad): seçili şablon, hazırlayan, projeye özel şablonlar, hatırlanan
// sütun eşlemeleri (başlık imzasına göre). Belge: docs/features/budget.md
import { registerCommand, registerAction, registerMenuItem, registerExportItem, registerReportSource, extData, getHost } from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import {
  parseSpecForm, normalizeSpec, buildSpec, catalogLinks, specText, specReportRows, specTableRows, specPdf, SPEC_SOURCE, SPEC_STATUS,
} from '../spec/sartname.js';
import {
  parsePriceList, suggestMapping, mappingSignature, mappingMissing, normalizeMap, MAP_FIELDS, decodeBytes, detectDelimiter, parseCsv,
  decimalHint, priceListRows, EXAMPLE_CSV, currencyCode,
} from '../prices.js';
import { readPdfTable, priceListPdf } from '../prices-pdf.js';
import { loadPdfjs } from '../pdfimport.js';
import { readWorkbook, writeXlsx, XLSX_MIME } from '../xlsx.js';
import { autoMatch, replaceList } from '../boqcost.js';
import { compute, costState, refreshCostView, lostNote, priceChoice } from './boqcost.js';
import { lookup as catalogLookup, S as CAT } from './catalog.js';
import { state as reportsState, selectedForms } from './reports.js';
import { t, tOut } from '../i18n.js';
import { girilen } from '../karar.js';
import { itemOut, todayIso } from '../i18nout.js';
import { DocxDoc, DOCX_MIME } from '../docx.js';
import { effectiveBlockName } from '../dxf/effname.js';

const KEY = 'budget';

// ---------------- şablonlar (Vite: forms/sartname/*.vform metin olarak; Node testlerinde setSpecForms) ----------------
let RAW = {};
try { RAW = import.meta.glob('../../forms/sartname/*.vform', { query: '?raw', import: 'default', eager: true }); } catch { RAW = {}; }
/** Yerleşik şartname şablonları: id → {form, spec} */
export const SPEC_FORMS = new Map();
/** Şablon metinlerini yükler ({yol: metin}); hatalılar konsola yazılır */
export function setSpecForms(map) {
  SPEC_FORMS.clear();
  const list = [];
  for (const [p, text] of Object.entries(map || {})) {
    const r = parseSpecForm(text);
    if (!r.form || r.errors.length) { console.warn(`Şartname şablonu ${p}: ${r.errors.join('; ')}`); continue; }
    list.push(r);
  }
  list.sort((a, b) => (a.form.id === 'teknik-sartname' ? -1 : b.form.id === 'teknik-sartname' ? 1 : a.form.name.localeCompare(b.form.name, 'tr')));
  for (const r of list) SPEC_FORMS.set(r.form.id, { form: r.form, spec: r.spec });
}
setSpecForms(RAW);

/** Proje durumu */
export function budgetState() {
  const st = extData(KEY, { template: 'teknik-sartname', author: '', forms: {}, profiles: {} });
  if (!st.forms || typeof st.forms !== 'object') st.forms = {};
  if (!st.profiles || typeof st.profiles !== 'object') st.profiles = {};
  return st;
}
registerExtBlank(KEY, budgetState);
const persist = () => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } };

/** Tüm şablonlar: yerleşik + projeye özel (aynı kimlikte proje şablonu kazanır) */
export function allSpecForms() {
  const out = new Map(SPEC_FORMS);
  for (const [id, o] of Object.entries(budgetState().forms)) {
    const r = parseSpecForm(JSON.stringify(o));
    if (r.form && !r.errors.length) out.set(id, { form: { ...r.form, id, project: true }, spec: r.spec });
  }
  return out;
}
/** Şablon seçimi: kimlik → form + spec (yoksa ilk şablon) */
export function specTemplate(id = null) {
  const all = allSpecForms();
  return all.get(id || budgetState().template) || all.values().next().value || null;
}

function modelInserts() {
  const d = getHost()?.modelDoc;
  if (!d?.order) return [];
  const out = [];
  for (const id of d.order) { const e = d.items.get(id)?.e; if (e?.type === 'INSERT' && e.catalogId) { const name = effectiveBlockName(d, e.name); out.push(name === e.name ? e : { ...e, name }); } } // dinamik blok örneği (*U12) keşifte kaynak bloğunun adıyla sayılır
  return out;
}
const baseName = (H) => String(H?.app?.fileName || 'proje').replace(/\.[^.]+$/, '');

/**
 * Güncel proje için şartname (MALIYET kalemleri + eşlemeler, katalog). id: şablon kimliği; spec: doğrudan şartname tanımı.
 * @returns {object|null} buildSpec sonucu (+ form)
 */
export function makeSpec(id = null, { spec = null, form = null } = {}) {
  const H = getHost();
  const tpl = spec ? { spec, form } : specTemplate(id);
  if (!tpl) return null;
  const { cost, st } = compute();
  const P = H?.project?.() || { list: [] };
  let records = [];
  try { records = CAT.store.all(); } catch { records = []; }
  const st2 = budgetState();
  const lookup = (cid) => { try { return catalogLookup(cid); } catch { return null; } };
  const res = buildSpec({
    lines: cost.lines, state: st, spec: tpl.spec, links: catalogLinks(P.list || [], modelInserts(), P.source || null, lookup),
    lookup, records,
    meta: { project: baseName(H), date: todayIso(), author: st2.author || '', title: tpl.form?.title || '', currency: st.currency },
  });
  res.form = tpl.form || null;
  return res;
}

// ---------------- rapor kaynağı ----------------
registerReportSource(SPEC_SOURCE, {
  label: t('Teknik şartname (keşif + katalog)'),
  rows: (ctx, form) => {
    // rapor yöneticisindeki şablonun kendi şartname tanımı (options.spec); yoksa SARTNAME'de seçili şablon
    const spec = form?.options?.spec ? normalizeSpec(form.options.spec).spec : null;
    const res = makeSpec(null, spec ? { spec, form } : {});
    if (!res) return [];
    const w = +form?.options?.textWidth || +form?.columns?.find((c) => c.field === 'text')?.w || 150;
    return specReportRows(res, { width: w, pt: form?.page?.fontPt || 7 });
  },
  // getter: sütun başlıkları rapor üretilirken belgenin çıktı dilinde (tOut)
  get fields() {
    return [['no', tOut('Madde')], ['poz', tOut('Poz No')], ['title', tOut('Kalem / başlık')], ['text', tOut('Teknik tarif')], ['qty', tOut('Miktar')], ['unit', tOut('Birim')], ['status', tOut('Durum')], ['kind', tOut('Satır türü')], ['catalogId', tOut('Katalog kimliği')]].map(([key, label]) => ({ key, label }));
  },
  note: t('Keşif kalemi yok: pano cetveli ya da çizimde sayılabilir sembol yok (MALIYET).'),
});

// ---------------- çıktılar ----------------
async function saveSpecPdf(res, word = false) {
  const H = getHost();
  if (word) { await H.saveBlob(`${baseName(H)}_sartname.docx`, new Blob([await specPdf(res, { Doc: DocxDoc })], { type: DOCX_MIME }), DOCX_MIME, [{ name: t('Word belgesi'), extensions: ['docx'] }]); return; }
  const bytes = await specPdf(res);
  await H.saveBlob(`${baseName(H)}_sartname.pdf`, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
}
async function saveSpecText(res) {
  const H = getHost();
  await H.saveBlob(`${baseName(H)}_sartname.txt`, '﻿' + specText(res).replace(/\n/g, '\r\n'), 'text/plain', [{ name: t('Metin'), extensions: ['txt'] }]);
}
async function saveSpecXlsx(res) {
  const H = getHost();
  const bytes = writeXlsx([{ name: tOut('Şartname'), rows: specTableRows(res), freeze: true, autoFilter: true, widths: [8, 14, 30, 34, 10, 8, 24, 10, 50, 90, 16, 50] },
    { name: tOut('Uyarılar'), rows: [[tOut('Madde'), tOut('Kalem'), tOut('Uyarı')], ...res.warnings.map((w) => [w.no, itemOut(w), w.text])] }], { title: res.title });
  await H.saveBlob(`${baseName(H)}_sartname.xlsx`, new Blob([bytes], { type: XLSX_MIME }), XLSX_MIME, [{ name: t('Excel çalışma kitabı'), extensions: ['xlsx'] }]);
}
/** Seçili şablonu rapor yöneticisine (RAPORLAR) projeye özel şablon olarak ekler ve seçer */
export function addToReports(id = null) {
  const tpl = specTemplate(id);
  if (!tpl?.form) return null;
  const rs = reportsState();
  const { project, ...form } = tpl.form;
  if (!rs.selected.length && !rs.picked) rs.selected = selectedForms().map((x) => x.id); // seçim yapılmamışsa varsayılan raporlar kitapta kalır
  rs.forms[form.id] = JSON.parse(JSON.stringify(form));
  if (!rs.selected.includes(form.id)) rs.selected.push(form.id);
  persist();
  return form.id;
}

function guard(fn, name) {
  const H = getHost();
  return Promise.resolve().then(fn).catch((err) => { console.error(err); H?.toast?.(`${name}: ${err.message}`, true); return null; });
}

/** SARTNAME penceresi (iletişim kutusu yoksa doğrudan PDF) */
export async function specFlow() {
  const H = getHost();
  if (!H?.openDlg) { const res = makeSpec(); if (res) await saveSpecPdf(res); return res; }
  const { h } = H;
  return H.openDlg((dlg, resolve, close) => {
    const st = budgetState();
    const all = allSpecForms();
    let res = null;
    const sel = h('select', { onchange: (e) => { st.template = e.target.value; persist(); draw(); } },
      ...[...all.values()].map(({ form }) => h('option', { value: form.id, selected: form.id === (specTemplate()?.form?.id) ? 'selected' : null }, `${form.name}${form.project ? t(' (proje)') : ''}`)));
    const author = h('input', { type: 'text', value: st.author || '', placeholder: t('Hazırlayan'), onchange: (e) => { st.author = e.target.value; persist(); draw(); } });
    const sum = h('div', {});
    const warnBox = h('div', { style: 'max-height:22vh;overflow:auto' });
    const prev = h('pre', { style: 'max-height:36vh;overflow:auto;white-space:pre-wrap;font-size:11px;border:1px solid var(--line,#ccc);padding:6px' });
    const draw = () => {
      res = makeSpec();
      if (!res) { sum.replaceChildren(h('p', { style: 'color:var(--danger)' }, t('Şartname şablonu bulunamadı. "Şablon yükle…" düğmesiyle bir .vform dosyası seçin.'))); return; }
      const c = res.counts;
      sum.replaceChildren(h('p', {}, t('{items} kalem · {mapped} pozlu ({complete} tam) · {unmapped} poz eşlenmemiş · {missing} poz listede yok · {nocatalog} katalogsuz · katalog: {linked} bağlı, {guessed} tahmin{v}', { items: c.items, mapped: c.mapped, complete: c.complete, unmapped: c.unmapped, missing: c.missing, nocatalog: c.nocatalog, linked: c.linked, guessed: c.guessed, v: c.skipped ? t(' · {skipped} hariç', { skipped: c.skipped }) : '' })));
      warnBox.replaceChildren(...res.warnings.slice(0, 80).map((w) => h('div', { class: 'note', style: 'margin-top:2px' }, `${w.no}: ${w.text}`)),
        res.warnings.length > 80 ? h('div', { class: 'note' }, t('… {v} uyarı daha', { v: res.warnings.length - 80 })) : '');
      prev.textContent = specText(res).split('\n').slice(0, 120).join('\n');
    };
    const loadTpl = () => guard(async () => {
      const f = await pickFile('.vform,.json', [{ name: t('Şartname şablonu (.vform)'), extensions: ['vform', 'json'] }]);
      if (!f) return;
      const text = typeof f.data === 'string' ? f.data : decodeBytes(new Uint8Array(f.data));
      const r = parseSpecForm(text);
      if (!r.form || r.errors.length) throw new Error(r.errors.join('; ') || t('şablon okunamadı'));
      st.forms[r.form.id] = JSON.parse(text.replace(/^﻿/, ''));
      st.template = r.form.id;
      persist();
      close(); resolve(null); specFlow();
    }, t('Şablon'));
    dlg.append(h('h2', {}, t('Teknik şartname — SARTNAME')),
      h('div', { class: 'row', style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:center' }, h('label', {}, t('Şablon '), sel), h('label', {}, t('Hazırlayan '), author),
        h('button', { class: 'btn small', type: 'button', onclick: loadTpl }, t('Şablon yükle…'))),
      sum, warnBox, prev,
      h('p', { class: 'muted' }, t('Kalemler ve poz eşlemeleri MALIYET sekmesinden, teknik nitelikler katalogdan (KATALOG) gelir. Poz eşlenmemiş ya da katalog kaydı olmayan kalemler uyarı satırı üretir. Metinler jenerik VoltCAD şablonudur; idarenin şartnamesinin yerine geçmez.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => guard(() => { const id = addToReports(); H.toast(t('"{id}" rapor yöneticisine eklendi (RAPORLAR)', { id })); }, t('Rapor')) }, t('Rapor kitabına ekle')),
        h('button', { class: 'btn', type: 'button', onclick: () => guard(() => saveSpecXlsx(res), 'XLSX') }, 'XLSX'),
        h('button', { class: 'btn', type: 'button', onclick: () => guard(() => saveSpecText(res), t('Metin')) }, t('Metin')),
        h('button', { class: 'btn', type: 'button', onclick: () => guard(() => saveSpecPdf(res, true), 'Word') }, 'Word'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => guard(() => saveSpecPdf(res), 'PDF') }, 'PDF'),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(res); close(); } }, t('Kapat'))));
    draw();
  });
}

// ---------------- fiyat listesi içe aktarma ----------------
async function pickFile(accept, filters) {
  const desk = typeof window !== 'undefined' ? window.desktop : null;
  if (desk?.openFile) { const f = await desk.openFile(filters); return f ? { name: f.name, data: f.data } : null; }
  if (typeof document === 'undefined') return null;
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = async () => { const f = i.files?.[0]; res(f ? { name: f.name, data: await f.arrayBuffer() } : null); };
    i.click();
  });
}

let pdfjsLoader = null;
/** Testler: pdf.js modülünü dışarıdan verir */
export function setPdfjs(lib) { pdfjsLoader = lib ? () => Promise.resolve(lib) : null; }
async function getPdfjs() {
  return pdfjsLoader ? pdfjsLoader() : loadPdfjs();
}

/**
 * Dosya → sayfalar (satır dizileri). XLSX: tüm sayfalar (src/xlsx.js readWorkbook); PDF: tek tablo (src/prices-pdf.js);
 * CSV/TXT/TSV: ayraç kestirimi. Her sayfa: {name, rows, labels?, decimalHint?, info?}
 */
export async function readPriceSource(name, data) {
  const ext = String(name).split('.').pop().toLowerCase();
  const u8 = data instanceof Uint8Array ? data : typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  if (ext === 'xlsx' || ext === 'xlsm') return { kind: 'xlsx', sheets: readWorkbook(u8, { percentScale: true }).sheets.map((s) => ({ name: s.name, rows: s.rows })) };
  if (ext === 'pdf') {
    const tv = await readPdfTable(u8, await getPdfjs());
    if (tv.rows.length - (tv.header >= 0 ? 1 : 0) < 1) throw new Error(t('PDF\'te tablo bulunamadı (metin katmanı yok ya da taranmış görüntü — OCR desteklenmez)'));
    return { kind: 'pdf', sheets: [{ name: String(name).replace(/\.[^.]+$/, ''), rows: tv.rows, labels: tv.labels, headerRow: tv.header, info: t('{pageCount} sayfa, {rows} tablo satırı ({merged} kaydırılmış satır birleştirildi, {headings} grup başlığı atlandı, {dropped} tablo dışı satır atıldı)', { pageCount: tv.pageCount, rows: tv.stats.rows, merged: tv.stats.merged, headings: tv.stats.headings || 0, dropped: tv.stats.dropped }) }] };
  }
  const text = decodeBytes(u8);
  const delim = detectDelimiter(text);
  return { kind: 'csv', sheets: [{ name: String(name).replace(/\.[^.]+$/, ''), rows: parseCsv(text, delim), decimalHint: decimalHint(delim) }] };
}

/** Sihirbaz başlangıç yapılandırması: hatırlanan eşleme (aynı başlık imzası) ya da öneri */
export function initialMapping(sheet) {
  const sug = suggestMapping(sheet.rows, Number.isInteger(sheet.headerRow) && sheet.headerRow >= 0 ? { headerRow: sheet.headerRow } : {});
  const sig = mappingSignature(sheet.rows, sug.headerRow);
  const prof = sig.replace(/\|/g, '') ? budgetState().profiles[sig] : null;
  if (prof && Array.isArray(prof.map)) {
    const map = normalizeMap(prof.map, sug.width);
    if (!mappingMissing(map).length) return { ...sug, map, from: map.map((k) => (k ? 'profile' : null)), missing: [], ok: true, decimal: prof.decimal || null, remembered: true, sig };
  }
  return { ...sug, decimal: null, remembered: false, sig };
}

/** Eşleme ile ayrıştırır (sihirbaz önizlemesi ve içe aktarma) */
export function parseWithMapping(sheet, cfg, o = {}) {
  return parsePriceList(sheet.rows, {
    name: o.name || sheet.name, currency: o.currency, source: o.source || sheet.name, map: cfg.map, headerRow: cfg.headerRow,
    firstRow: cfg.firstRow ?? cfg.headerRow + 1, decimal: cfg.decimal || null, decimalHint: sheet.decimalHint ?? null, lineLabels: sheet.labels,
  });
}

/**
 * Ayrıştırılmış listeyi MALIYET fiyat listelerine ekler (aynı adlı liste yerine konur; eşlemeler poz numarasıyla korunur),
 * eşlenmemiş kalemleri otomatik eşler ve eşlemeyi başlık imzasıyla hatırlar.
 * @returns {{list, replaced: boolean, matched: number, lost: string}} lost: eşlemesi kaldırılan kalemlerin uyarısı
 */
export function importParsedList(list, { sig = '', cfg = null } = {}) {
  const st = costState();
  const old = st.lists.findIndex((l) => l.name === list.name);
  let dropped = [];
  if (old >= 0) dropped = replaceList(st, old, list); else st.lists.push(list);
  for (const it of list.items) if (it.currency && it.currency !== st.currency && !(it.currency in st.rates)) st.rates[it.currency] = '';
  let matched = 0;
  try {
    const { q } = compute();
    const r = autoMatch(q.rows, st.lists, st.map, { overwrite: false });
    st.map = r.map; matched = r.matched.length;
  } catch { /* metraj yok */ }
  if (sig && sig.replace(/\|/g, '') && cfg) budgetState().profiles[sig] = { map: cfg.map.slice(), decimal: cfg.decimal || null, headerRow: cfg.headerRow };
  persist();
  refreshCostView(); // açık MALIYET sekmesi yeni listeyi ve eşlemeleri göstersin
  return { list, replaced: old >= 0, matched, lost: lostNote(dropped) };
}

/** FIYATAL: dosya seç → sihirbaz → içe aktar */
export async function priceImportFlow(file = null) {
  const H = getHost();
  const f = file || await pickFile('.xlsx,.xlsm,.pdf,.csv,.txt,.tsv', [{ name: t('Fiyat listesi (XLSX, PDF, CSV)'), extensions: ['xlsx', 'xlsm', 'pdf', 'csv', 'txt', 'tsv'] }]);
  if (!f) return null;
  const src = await readPriceSource(f.name, f.data);
  const sheets = src.sheets.filter((s) => s.rows.length);
  if (!sheets.length) throw new Error(t('Dosyada satır yok'));
  const st = costState();
  if (!H?.openDlg) {
    // iletişim kutusu yok (betik / test): öneri doğrudan uygulanır
    const s = sheets[0];
    const cfg = initialMapping(s);
    if (!cfg.ok) throw new Error(t('Sütun eşlemesi kurulamadı: {v} yok', { v: cfg.missing.join(', ') }));
    const r = parseWithMapping(s, cfg, { name: f.name.replace(/\.[^.]+$/, ''), currency: st.currency, source: f.name });
    if (r.errors.length) throw new Error(r.errors.join('; '));
    const out = { ...importParsedList(r.list, { sig: cfg.sig, cfg }), warnings: r.warnings };
    await priceChoice(out.list.id);
    return out;
  }
  const done = await wizard(H, f, src, sheets, st);
  if (done) await priceChoice(done.list.id);
  return done;
}

function wizard(H, f, src, sheets, st) {
  const { h } = H;
  return H.openDlg((dlg, resolve, close) => {
    let si = 0, cfg = initialMapping(sheets[0]), parsed = null;
    const name = h('input', { type: 'text', value: f.name.replace(/\.[^.]+$/, ''), style: 'width:22em' });
    const cur = h('input', { type: 'text', value: st.currency, style: 'width:5em', title: t('Para birimi boş hücrelerde kullanılır'), onchange: () => run() });
    const dec = h('select', { onchange: (e) => { cfg.decimal = e.target.value || null; run(); } },
      h('option', { value: '' }, t('kendiliğinden')), h('option', { value: ',' }, t('1.234,56 (virgül)')), h('option', { value: '.' }, t('1,234.56 (nokta)')));
    const hdr = h('input', { type: 'number', min: '0', style: 'width:5em', title: t('Başlık satırı (1\'den; 0: başlık yok)'), onchange: (e) => {
      const v = girilen(e.target, cfg.headerRow + 1, H.toast);
      if (v == null) return;
      const n = Math.min(sheets[si].rows.length, Math.max(0, Math.round(v)));
      cfg = { ...suggestMapping(sheets[si].rows, { headerRow: n - 1 }), decimal: cfg.decimal, remembered: false, sig: cfg.sig };
      draw();
    } });
    const sheetSel = sheets.length > 1 ? h('select', { onchange: (e) => { si = +e.target.value; cfg = initialMapping(sheets[si]); draw(); } }, ...sheets.map((s, i) => h('option', { value: String(i) }, t('{name} ({length} satır)', { name: s.name, length: s.rows.length })))) : null;
    const grid = h('div', { style: 'max-height:42vh;overflow:auto;border:1px solid var(--line,#ccc)' });
    const sum = h('div', {});
    const run = () => {
      parsed = parseWithMapping(sheets[si], cfg, { name: name.value, currency: currencyCode(cur.value, st.currency), source: f.name });
      const n = parsed.list.items.length;
      sum.replaceChildren(
        parsed.errors.length ? h('p', { style: 'color:var(--danger)' }, parsed.errors.join('; ')) : h('p', {}, t('{n} poz okunacak{v}{v2}', { n, v: cfg.remembered ? t(' (hatırlanan eşleme)') : '', v2: sheets[si].info ? ` — ${sheets[si].info}` : '' })),
        ...parsed.warnings.slice(0, 12).map((tv) => h('div', { class: 'note' }, tv)),
        parsed.warnings.length > 12 ? h('div', { class: 'note' }, t('… {v} uyarı daha', { v: parsed.warnings.length - 12 })) : '');
    };
    const draw = () => {
      const s = sheets[si];
      hdr.value = String(cfg.headerRow + 1);
      dec.value = cfg.decimal || '';
      const width = Math.max(cfg.width || 0, ...s.rows.slice(0, 50).map((r) => r.length));
      const selects = Array.from({ length: width }, (_, c) => h('select', {
        title: cfg.from?.[c] === 'content' ? t('içerikten tahmin') : cfg.from?.[c] === 'header' ? t('başlıktan') : '',
        onchange: (e) => { const k = e.target.value || null; const m = normalizeMap(cfg.map, width); for (let i = 0; i < m.length; i++) if (k && m[i] === k) m[i] = null; m[c] = k; cfg.map = m; cfg.remembered = false; draw(); },
      }, h('option', { value: '' }, t('— yok say —')), ...MAP_FIELDS.map((x) => h('option', { value: x.key, selected: cfg.map[c] === x.key ? 'selected' : null }, x.label))));
      const start = Math.max(0, cfg.headerRow);
      const body = s.rows.slice(start, start + 14);
      grid.replaceChildren(h('table', { class: 'grid', style: 'font-size:11px;border-collapse:collapse' },
        h('thead', {}, h('tr', {}, h('th', {}, '#'), ...selects.map((x) => h('th', {}, x)))),
        h('tbody', {}, ...body.map((r, i) => h('tr', { style: start + i === cfg.headerRow ? 'font-weight:bold;opacity:.7' : '' },
          h('td', { class: 'muted' }, s.labels?.[start + i] || String(start + i + 1)),
          ...Array.from({ length: width }, (_, c) => h('td', { style: 'padding:1px 4px;white-space:nowrap;max-width:18em;overflow:hidden;text-overflow:ellipsis' }, String(r[c] ?? ''))))))));
      run();
    };
    const ok = () => guard(() => {
      run();
      if (parsed.errors.length) { H.toast(parsed.errors.join('; '), true); return; }
      const sig = mappingSignature(sheets[si].rows, cfg.headerRow);
      const r = importParsedList(parsed.list, { sig, cfg });
      H.toast(t('"{name}": {length} poz {v}; {matched} kalem otomatik eşlendi (MALIYET)', { name: r.list.name, length: r.list.items.length, v: r.replaced ? t('güncellendi') : t('yüklendi'), matched: r.matched }));
      if (r.lost) H.toast(r.lost, true);
      resolve(r); close();
    }, 'FIYATAL');
    dlg.append(h('h2', {}, t('Fiyat listesi içe aktar — {name}', { name: f.name })),
      h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;align-items:center' },
        sheetSel ? h('label', {}, t('Sayfa '), sheetSel) : null, h('label', {}, t('Başlık satırı '), hdr), h('label', {}, t('Ondalık '), dec),
        h('label', {}, t('Liste adı '), name), h('label', {}, t('Para birimi '), cur)),
      h('p', { class: 'muted' }, t('Her sütunun üstünden alanı seçin. Zorunlu: Birim Fiyat ve (Poz No ya da Tanım). Aynı başlık düzenindeki dosyalar için eşleme hatırlanır. VoltCAD birim fiyat dağıtmaz; listeyi kullanıcı yükler.')),
      grid, sum,
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('İçe aktar')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal'))));
    draw();
  });
}

/** Kurgusal örnek fiyat listesi (XLSX ve PDF) — sihirbazı denemek için (gerçek fiyat değildir) */
export async function sampleFiles() {
  const list = parsePriceList(EXAMPLE_CSV, { name: tOut('KURGUSAL ÖRNEK (gerçek fiyat değil)') }).list;
  const xlsx = writeXlsx([{ name: tOut('Fiyat listesi'), rows: [[tOut('KURGUSAL ÖRNEK — GERÇEK FİYAT DEĞİLDİR (para birimi XTS: ISO 4217 deneme kodu)')], [], ...priceListRows(list)], header: 3 }], { title: list.name });
  const pdf = await priceListPdf(list, { note: tOut('KURGUSAL ÖRNEK — GERÇEK FİYAT DEĞİLDİR. Tutarlar uydurmadır; para birimi XTS (ISO 4217 deneme kodu).') });
  return { list, xlsx, pdf };
}
async function saveSamples() {
  const H = getHost();
  const { xlsx, pdf } = await sampleFiles();
  await H.saveBlob('fiyat-listesi-kurgusal-ornek.xlsx', new Blob([xlsx], { type: XLSX_MIME }), XLSX_MIME, [{ name: t('Excel çalışma kitabı'), extensions: ['xlsx'] }]);
  await H.saveBlob('fiyat-listesi-kurgusal-ornek.pdf', new Blob([pdf], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
}

// ---------------- komutlar ----------------
registerCommand(['SPECGEN', 'TECHSPEC', 'SARTNAME', 'TEKNIKSARTNAME'], 'specgen');
registerAction('specgen', () => guard(() => specFlow(), 'SARTNAME'));
registerCommand(['PRICEIMPORT', 'FIYATAL', 'FIYATICEAKTAR'], 'priceimport');
registerAction('priceimport', () => guard(() => priceImportFlow(), 'FIYATAL'));
registerCommand(['PRICESAMPLE', 'FIYATORNEK'], 'pricesample');
registerAction('pricesample', () => guard(() => saveSamples(), t('Örnek fiyat listesi')));
registerMenuItem({ label: t('Teknik şartname (keşif + katalog) — SARTNAME'), kbd: 'SARTNAME', run: () => getHost().editor.run('specgen') });
registerMenuItem({ label: t('Fiyat listesi içe aktar (XLSX/PDF/CSV, sütun eşleme) — FIYATAL'), kbd: 'FIYATAL', run: () => getHost().editor.run('priceimport') });
registerExportItem({ label: t('Teknik şartname (PDF)…'), kbd: 'SARTNAME', run: () => getHost().editor.run('specgen') });

export { SPEC_STATUS };
