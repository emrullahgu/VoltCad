// Hak ediş (miktar / dönem motoru) — "Hak ediş" sekmesi, komutlar, formüllü XLSX / PDF / CSV, metraj farkı, rapor bölümü.
// Saf mantık: src/progress/*.js · Belge: docs/features/progress.md
//   PROGRESS, HAKEDIS, HAKEDİŞ                  Hak ediş sekmesini açar
//   PROGRESSCONTRACT, HAKEDISKESIF              sözleşme keşfini MALIYET (keşif/maliyet) sonucundan dondurur
//   PROGRESSPERIOD, HAKEDISDONEM                yeni hak ediş dönemi açar
//   PROGRESSMEASURE, HAKEDISOLC                 seçili nesnelerden ölçüm satırı (uzunluk / adet / alan) ekler
//   PROGRESSXLSX, HAKEDISXLSX                   formüllü XLSX (sözleşme, dönemler, ataşman, fiyat farkı, icmal, metraj farkı)
//   PROGRESSPDF, HAKEDISPDF                     PDF
//   PROGRESSCSV, HAKEDISCSV                     CSV (Excel)
//   QTYDIFF, METRAJFARKI                        revizyon metraj farkı (sözleşme keşfi / sürüm / .vcad dosyası ↔ güncel çizim)
// Veri: proje kapsamlı project.ext.progress (.vcad ve tarayıcıda saklanır). Yasal oran yoktur; kesinti/KDV/fiyat farkı şablonu
// kullanıcı girdisidir.
import {
  registerCommand, registerAction, registerMenuItem, registerTab, registerReportSection, registerExportItem, registerReportSource, extData, getHost,
} from '../ext-api.js';
import { defaultProgress, normalizeProgress, computeAll, periodIndex, progressCsv, setLocked, PROGRESS_KEY, PROGRESS_NOTES, ICMAL_ROWS } from '../progress/model.js';
import { freezeContract, mergeContract, manualItem, contractTotal, toPozUnit, keepIdentity } from '../progress/contract.js';
import { newPeriod, evalQtyExpr, measureEntities, measureLayers, remeasureLine, defaultMeasure, measureToPoz } from '../progress/periods.js';
import { sampleTemplate, normalizeTemplate, DED_BASES, DED_KINDS } from '../progress/icmal.js';
import { t as tUi } from '../i18n.js';
import { quantityDiff, contractRows, pricesFromContract, pricesFromCost, mergePrices, diffTableRows, DIFF_STATUS } from '../progress/revdiff.js';
import { progressXlsx } from '../progress/workbook.js';
import { buildProgressPdf, writeProgressSection } from '../progress/report.js';
import { newId } from '../progress/contract.js';
import { normalizeState as normalizeCost, defaultState as defaultCost, costQuantities, computeCost } from '../boqcost.js';
import { toCsv, unitLabel } from '../prices.js';
import { XLSX_MIME } from '../xlsx.js';
import { ensureUid } from '../uid.js';
import { docFromNative, panelsOfNative } from '../compare.js';
import { decodeVcad, isZip } from '../vcadfile.js';
import { idbStore, memoryStore } from '../histstore.js';
import { listVersionsFor, loadVersion } from '../versions.js';

let fallback = null;
/** Proje kapsamlı durum (proje yoksa oturumluk) */
export function progressState() {
  const H = getHost();
  if (!H?.project?.()) return normalizeProgress(fallback ||= defaultProgress());
  return normalizeProgress(extData(PROGRESS_KEY, defaultProgress()));
}
let saveTimer = 0;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };

const UI = { open: new Set(), filter: '', diff: null, tab: 'items', onlyActive: false };
const money = (v, cur) => `${(+v || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${cur ? ' ' + cur : ''}`;
const qf = (v) => (+v || 0).toLocaleString('tr-TR', { maximumFractionDigits: 3 });
const toast = (t, bad = false) => getHost()?.toast?.(t, bad);
const baseName = () => (getHost()?.app?.fileName || 'proje').replace(/\.[^.]+$/, '');

/** Keşif/maliyet durumu (MALIYET; project.ext.boqcost) */
function costStateOf(project) {
  const st = project?.ext?.boqcost;
  return st ? normalizeCost(st) : defaultCost();
}
/** Güncel çizim + pano projesi metrajı ve maliyeti */
function currentCost() {
  const H = getHost();
  const P = H?.project?.() || { list: [] };
  const cs = costStateOf(P);
  const q = costQuantities(P.list || [], H?.modelDoc || H?.doc || null, P.source || null, { nested: cs.nested, linear: cs.linear, linearRules: cs.linearRules, extra: cs.extra });
  return { q, cost: computeCost(q.rows, cs), cs };
}

// ---------------- kayıtlar ----------------
registerCommand(['PROGRESS', 'HAKEDIS', 'HAKEDİŞ', 'HAKEDIŞ'], 'progress');
registerCommand(['PROGRESSCONTRACT', 'HAKEDISKESIF', 'HAKEDİŞKEŞİF'], 'progresscontract');
registerCommand(['PROGRESSPERIOD', 'HAKEDISDONEM', 'HAKEDİŞDÖNEM'], 'progressperiod');
registerCommand(['PROGRESSMEASURE', 'HAKEDISOLC', 'HAKEDİŞÖLÇ'], 'progressmeasure');
registerCommand(['PROGRESSXLSX', 'HAKEDISXLSX', 'HAKEDİŞXLSX'], 'progressxlsx');
registerCommand(['PROGRESSPDF', 'HAKEDISPDF', 'HAKEDİŞPDF'], 'progresspdf');
registerCommand(['PROGRESSCSV', 'HAKEDISCSV', 'HAKEDİŞCSV'], 'progresscsv');
registerCommand(['QTYDIFF', 'METRAJFARKI', 'METRAJFARK'], 'qtydiff');
registerAction('progress', () => showTab());
registerAction('progresscontract', () => { freezeFromCost().catch((err) => toast(err.message, true)); });
registerAction('progressperiod', () => { addPeriod(); showTab(); });
registerAction('progressmeasure', (ed) => { measureSelectionDialog(ed).catch((err) => toast(err.message, true)); });
registerAction('progressxlsx', () => { exportXlsx().catch((err) => toast(`XLSX yazılamadı: ${err.message}`, true)); });
registerAction('progresspdf', () => { exportPdf().catch((err) => toast(`PDF yazılamadı: ${err.message}`, true)); });
registerAction('progresscsv', () => { exportCsv().catch((err) => toast(`CSV yazılamadı: ${err.message}`, true)); });
registerAction('qtydiff', () => { UI.tab = 'diff'; showTab(); });
registerMenuItem({ label: 'Hak ediş (dönem / miktar / icmal) — HAKEDIS', kbd: 'HAKEDIS', run: () => showTab() });
registerExportItem({ label: 'Hak ediş (formüllü XLSX)…', kbd: 'HAKEDISXLSX', run: () => exportXlsx().catch((err) => toast(err.message, true)) });
registerExportItem({ label: 'Hak ediş (PDF)…', kbd: 'HAKEDISPDF', run: () => exportPdf().catch((err) => toast(err.message, true)) });
registerTab({ key: PROGRESS_KEY, label: 'Hak ediş', render: (el) => { try { render(el); } catch (err) { console.warn('Hak ediş sekmesi', err); el.textContent = `Hak ediş sekmesi çizilemedi: ${err.message}`; } } });

let panelEl = null;
const visible = () => panelEl && panelEl.isConnected && !panelEl.classList.contains('hidden');
function showTab() {
  const b = typeof document !== 'undefined' && document.querySelector(`.tab[data-tab="x-${PROGRESS_KEY}"]`);
  if (b) b.click(); else if (panelEl) render(panelEl);
}
function refresh() { if (visible()) render(panelEl); }

// ---------------- işlemler ----------------
function measuredIds(st) {
  const s = new Set();
  for (const p of st.periods) { for (const L of p.lines) s.add(L.itemId); for (const k of Object.keys(p.cum)) s.add(k); }
  return s;
}

/** Sözleşme keşfini MALIYET sonucundan dondurur (varsa yeniden dondurma onayı) */
async function freezeFromCost() {
  const H = getHost();
  const st = progressState();
  const { cost } = currentCost();
  if (!cost.counts.mapped) { toast('Fiyatlandırılmış keşif kalemi yok — önce MALIYET sekmesinde fiyat listesi yükleyip pozları eşleyin', true); return; }
  const r = freezeContract(cost, { name: st.contract.name || baseName(), includeWaste: st.contract.includeWaste });
  if (st.contract.items.length) {
    const ok = H?.confirm ? await H.confirm('Sözleşme keşfi yeniden dondurulsun mu?',
      `Mevcut sözleşme (${st.contract.items.length} kalem, ${money(contractTotal(st.contract), st.contract.currency)}) güncel keşifle (${r.contract.items.length} kalem, ${money(contractTotal(r.contract), r.contract.currency)}) değiştirilecek. Ölçümler kalem eşleşmesiyle korunur; elle eklenen kalemler kalır. Onaylı (kilitli) dönemler onay anındaki değerleriyle kalır.`, 'Yeniden dondur') : true;
    if (!ok) return;
    st.contract = mergeContract(st.contract, r.contract, measuredIds(st));
  } else st.contract = r.contract;
  if (st.template.vatPct == null && r.contract && costStateOf(H?.project?.()).vatOn) st.template.vatPct = costStateOf(H?.project?.()).vatPct; // kullanıcının MALIYET girdisi
  persist();
  toast(`Sözleşme keşfi donduruldu: ${st.contract.items.length} kalem, ${money(contractTotal(st.contract), st.contract.currency)}${r.skipped.length ? ` — ${r.skipped.length} kalem fiyatsız olduğu için alınmadı` : ''}`);
  refresh();
}

function addPeriod() {
  const st = progressState();
  if (!st.contract.items.length) { toast('Önce sözleşme keşfini dondurun (HAKEDISKESIF) ya da elle kalem ekleyin', true); return null; }
  const p = newPeriod(st.periods);
  st.periods.push(p);
  st.cur = p.id;
  persist();
  toast(`${p.no} No'lu hak ediş dönemi açıldı`);
  refresh();
  return p;
}

function curPeriod(st) { const i = periodIndex(st); return i >= 0 ? st.periods[i] : null; }

/** Seçimden ölçüm satırı: kalem ve ölçüm türü seçilir */
async function measureSelectionDialog(ed) {
  const H = getHost();
  ed = ed || H?.editor;
  const st = progressState();
  const p = curPeriod(st);
  if (!p) { toast('Açık hak ediş dönemi yok (HAKEDISDONEM)', true); return; }
  if (p.locked) { toast(`${p.no} No'lu hak ediş onaylı (kilitli) — ölçüm eklenemez`, true); return; }
  const ids = [...(ed?.sel || [])];
  if (!ids.length) { toast('Önce ölçülecek nesneleri seçin', true); return; }
  const ents = ids.map((id) => ed.doc.items.get(id)?.e).filter(Boolean);
  const { h } = H;
  const pre = [...UI.open].find((id) => st.contract.items.some((it) => it.id === id));
  const r = await H.openDlg((f, resolve, close) => {
    const sel = h('select', { style: 'width:100%' }, ...st.contract.items.map((it) => h('option', { value: it.id, selected: it.id === pre }, `${it.poz || it.no} — ${it.desc} (${unitLabel(it.unit)})`)));
    const mode = h('select', {}, h('option', { value: 'length' }, 'Uzunluk (m)'), h('option', { value: 'count' }, 'Adet'), h('option', { value: 'area' }, 'Alan (m²)'));
    const desc = h('input', { placeholder: 'açıklama (ör. 2. kat koridor)', style: 'width:100%' });
    const info = h('div', { class: 'note' });
    const upd = () => {
      const it = st.contract.items.find((x) => x.id === sel.value);
      const m = measureEntities(ed.doc, ents, mode.value);
      info.textContent = `${m.n} nesne: ${qf(m.value)} ${mode.value === 'length' ? 'm' : mode.value === 'area' ? 'm²' : 'adet'}${m.skipped ? ` (${m.skipped} nesne ölçülemedi)` : ''} → ${qf(measureToPoz(it, m.value, mode.value))} ${unitLabel(it?.unit)}`;
    };
    sel.onchange = () => { const it = st.contract.items.find((x) => x.id === sel.value); mode.value = defaultMeasure(it); upd(); };
    mode.onchange = upd;
    mode.value = defaultMeasure(st.contract.items.find((x) => x.id === sel.value));
    upd();
    f.append(h('h2', {}, `${p.no} No'lu hak ediş — seçimden ölçüm`), h('div', { class: 'prop-grid' }, h('label', {}, 'Kalem'), sel, h('label', {}, 'Ölçüm'), mode, h('label', {}, 'Açıklama'), desc), info,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Vazgeç'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ itemId: sel.value, mode: mode.value, desc: desc.value.trim() }); close(); } }, 'Ekle')));
  });
  if (!r) return;
  const it = st.contract.items.find((x) => x.id === r.itemId);
  const m = measureEntities(ed.doc, ents, r.mode);
  p.lines.push({ id: newId('S'), itemId: it.id, desc: r.desc || `Seçimden ölçüm (${m.n} nesne)`, expr: '', value: Math.round(measureToPoz(it, m.value, r.mode) * 1000) / 1000, src: 'sel', uids: ents.map((e) => ensureUid(e)), measure: r.mode });
  UI.open.add(it.id);
  persist();
  toast(`${it.poz || it.desc}: +${qf(measureToPoz(it, m.value, r.mode))} ${unitLabel(it.unit)} eklendi`);
  refresh();
}

// ---------------- çıktılar ----------------
function diffForExport(st) {
  const d = UI.diff || st.lastDiff;
  return d?.d ? d : null;
}
async function exportXlsx() {
  const H = getHost();
  const st = progressState();
  if (!st.contract.items.length) { toast('Sözleşme keşfi yok (HAKEDISKESIF)', true); return; }
  const res = computeAll(st);
  const idx = periodIndex(st);
  const bytes = progressXlsx(st, res, { upTo: idx, diff: diffForExport(st), title: `${baseName()} — hak ediş` });
  const p = st.periods[idx];
  await H.saveBlob(`${baseName()}_hakedis${p ? `_${p.no}` : ''}.xlsx`, new Blob([bytes], { type: XLSX_MIME }), XLSX_MIME, [{ name: 'Excel çalışma kitabı', extensions: ['xlsx'] }]);
}
async function exportPdf() {
  const H = getHost();
  const st = progressState();
  if (!st.contract.items.length) { toast('Sözleşme keşfi yok (HAKEDISKESIF)', true); return; }
  const res = computeAll(st);
  const idx = periodIndex(st);
  const bytes = await buildProgressPdf(st, res, idx, { diff: diffForExport(st) });
  const p = st.periods[idx];
  await H.saveBlob(`${baseName()}_hakedis${p ? `_${p.no}` : ''}.pdf`, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
}
async function exportCsv() {
  const H = getHost();
  const st = progressState();
  const res = computeAll(st);
  const idx = periodIndex(st);
  if (idx < 0) { toast('Hak ediş dönemi yok', true); return; }
  await H.saveBlob(`${baseName()}_hakedis_${st.periods[idx].no}.csv`, progressCsv(st, res, idx), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
}

// ---------------- metraj farkı (revizyon) ----------------
let storeP = null;
function versionStore() {
  if (storeP) return storeP;
  storeP = (async () => {
    if (typeof globalThis.indexedDB === 'undefined') return memoryStore();
    const s = idbStore();
    try { await s.keys('versions', 'm/'); return s; } catch { return memoryStore(); }
  })();
  return storeP;
}
async function myVersions() {
  const H = getHost();
  const d = H?.modelDoc || H?.doc;
  if (!d) return [];
  return listVersionsFor(await versionStore(), ensureUid(d), H?.app?.fileName || d.name || '');
}
function decodeText(u8) { try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { return new TextDecoder('windows-1254').decode(u8); } }
async function pickVcad() {
  const dk = typeof window !== 'undefined' ? window.desktop : null;
  if (dk?.openFile) { const r = await dk.openFile([{ name: 'VoltCAD projesi', extensions: ['vcad'] }]); return r ? { name: r.name, data: r.data } : null; }
  if (typeof document === 'undefined') return null;
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = '.vcad';
    i.onchange = async () => { const f = i.files?.[0]; res(f ? { name: f.name, data: await f.arrayBuffer() } : null); };
    i.click();
  });
}
/** Yerel (native) proje verisinden metraj satırları — keşif kuralları güncel MALIYET ayarlarından */
function rowsOfNative(native, name, cs) {
  const doc = docFromNative(native, name);
  const panels = panelsOfNative(native);
  return costQuantities(panels?.list || [], doc, panels?.source || null, { nested: cs.nested, linear: cs.linear, linearRules: cs.linearRules, extra: cs.extra }).rows;
}
/** kaynak: {kind:'contract'} | {kind:'version', id, name} | {kind:'file'} */
async function runDiff(src) {
  const st = progressState();
  const { q, cost, cs } = currentCost();
  let oldRows, label;
  if (src.kind === 'contract') {
    if (!st.contract.items.length) { toast('Sözleşme keşfi yok', true); return; }
    oldRows = contractRows(st.contract); label = `Sözleşme keşfi (${st.contract.frozenAt || '—'}) → güncel çizim`;
  } else if (src.kind === 'version') {
    const native = await loadVersion(await versionStore(), src.id);
    oldRows = rowsOfNative(native, src.name, cs); label = `Sürüm "${src.name}" → güncel çizim`;
  } else {
    const f = await pickVcad();
    if (!f) return;
    const u8 = new Uint8Array(f.data instanceof ArrayBuffer ? f.data : f.data.buffer || f.data);
    const pack = decodeVcad(isZip(u8) ? u8 : decodeText(u8));
    if (pack.obj?.format !== 'voltcad') throw new Error('VoltCAD proje dosyası değil');
    oldRows = rowsOfNative(pack.obj, f.name, cs); label = `${f.name} → güncel çizim`;
  }
  const prices = mergePrices(pricesFromContract(st.contract), pricesFromCost(cost));
  const d = quantityDiff(oldRows, q.rows, { prices, keepSame: true });
  UI.diff = { d, label, t: new Date().toISOString() };
  st.lastDiff = { label, t: UI.diff.t, d };
  persist();
  toast(`Metraj farkı: ${d.counts.added} eklendi, ${d.counts.changed} değişti, ${d.counts.removed} kalktı${d.totals.pct != null ? ` — keşif artışı %${d.totals.pct.toFixed(2)}` : ''}`);
  refresh();
}

// ---------------- sekme ----------------
function render(el) {
  panelEl = el;
  const H = getHost();
  if (!H) return;
  const { h } = H;
  const keepScroll = el.scrollTop;
  const st = progressState();
  const C = st.contract, cur = C.currency;
  const res = computeAll(st);
  const idx = periodIndex(st);
  const p = idx >= 0 ? st.periods[idx] : null;
  const P = idx >= 0 ? res.q[idx] : null, I = idx >= 0 ? res.icmal[idx] : null;
  const btn = (label, title, onclick, cls = 'btn small') => h('button', { class: cls, type: 'button', title, onclick }, label);
  const set = (fn) => { fn(); persist(); render(el); };
  const locked = !!p?.locked;
  const numIn = (value, onchange, o = {}) => h('input', { type: 'number', step: 'any', value: value ?? '', style: `width:${o.w || 90}px`, placeholder: o.ph || '', title: o.title || '', disabled: !!o.disabled, onchange: (e) => onchange(e.target.value === '' ? null : +e.target.value) });

  // özet
  const sum = h('div', { class: 'result', style: 'margin-top:0' },
    h('div', {}, 'Sözleşme bedeli: ', h('b', {}, money(res.total, cur)), h('span', { class: 'muted' }, ` · ${C.items.length} kalem${C.frozenAt ? ` · dondurulma ${C.frozenAt}` : ''}`)),
    p ? h('div', {}, `${p.no} No'lu hak ediş (${p.date || '—'})${locked ? ' — onaylı' : ''}: bu dönem iş `, h('b', {}, money(I.now.work, cur)), ` · kümülatif ${money(I.cum.work, cur)}${res.total > 0 ? ` (%${(I.cum.work / res.total * 100).toFixed(1)})` : ''}`) : h('div', { class: 'muted' }, 'Dönem yok'),
    p ? h('div', {}, 'Ödenecek (bu dönem): ', h('b', { class: 'ok' }, money(I.now.pay, cur))) : null,
    st.template.fictional ? h('div', { class: 'bad' }, 'KURGUSAL örnek şablon etkin — oranlar gerçek değildir') : null);

  const tools = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin:6px 0' },
    btn(C.items.length ? 'Keşfi yeniden dondur' : 'Keşfi dondur', 'Sözleşme keşfini MALIYET (keşif/maliyet) sonucundan alır — HAKEDISKESIF', () => freezeFromCost().catch((err) => toast(err.message, true)), C.items.length ? 'btn small' : 'btn small primary'),
    btn('Yeni dönem', 'Yeni hak ediş dönemi — HAKEDISDONEM', () => addPeriod(), C.items.length && !st.periods.length ? 'btn small primary' : 'btn small'),
    btn('XLSX', 'Formüllü Excel çalışma kitabı — HAKEDISXLSX', () => exportXlsx().catch((err) => toast(err.message, true))),
    btn('PDF', 'HAKEDISPDF', () => exportPdf().catch((err) => toast(err.message, true))),
    btn('CSV', 'HAKEDISCSV', () => exportCsv().catch((err) => toast(err.message, true))),
    h('label', { class: 'chk', title: 'Elektrik hesap raporuna (RAPOR) hak ediş icmali bölümü ekler' }, h('input', { type: 'checkbox', checked: !!st.report, onchange: (e) => set(() => { st.report = e.target.checked; }) }), 'Rapora ekle'));

  // dönem seçici
  const per = h('div', { class: 'row', style: 'gap:4px;align-items:center;flex-wrap:wrap;margin-bottom:4px' },
    h('select', { onchange: (e) => set(() => { st.cur = e.target.value; }), disabled: !st.periods.length },
      ...st.periods.map((x) => h('option', { value: x.id, selected: x === p }, `${x.no} No'lu — ${x.date || 'tarihsiz'}${x.locked ? ' (onaylı)' : ''}`))),
    p ? h('input', { type: 'date', value: p.date, disabled: locked, title: 'Dönem sonu (hak ediş) tarihi', onchange: (e) => set(() => { p.date = e.target.value; }) }) : null,
    p ? h('label', { class: 'chk', title: 'Onaylı hak ediş: ölçümler kilitlenir ve miktar / tutar / icmal o anki değerleriyle dondurulur (şablon, fiyat ya da önceki dönem sonradan değişse de değişmez). Onayı kaldırmak dondurulmuş değerleri siler.' }, h('input', { type: 'checkbox', checked: locked, onchange: (e) => set(() => { setLocked(st, p, e.target.checked); }) }), 'Onaylı') : null,
    p && !locked && idx === st.periods.length - 1 ? btn('Sil', 'Son dönemi siler', async () => {
      if (H.confirm && !(await H.confirm('Hak ediş dönemini sil', `${p.no} No'lu hak ediş ve ölçüm satırları silinsin mi?`, 'Sil'))) return;
      set(() => { st.periods = st.periods.filter((x) => x !== p); st.cur = ''; });
    }, 'btn small danger') : null);

  // görünüm sekmeleri
  const views = [['items', 'Kalemler'], ['icmal', 'İcmal'], ['tpl', 'Şablon'], ['diff', 'Metraj farkı'], ['contract', 'Sözleşme']];
  const viewSel = h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap;margin:4px 0' }, ...views.map(([k, l]) => btn(l, '', () => { UI.tab = k; render(el); }, UI.tab === k ? 'btn small primary' : 'btn small')));

  let body;
  if (UI.tab === 'icmal') body = icmalView();
  else if (UI.tab === 'tpl') body = templateView();
  else if (UI.tab === 'diff') body = diffView();
  else if (UI.tab === 'contract') body = contractView();
  else body = itemsView();

  const warns = I ? [...new Set(I.warnings)] : [];
  el.replaceChildren(...[h('div', { class: 'muted', style: 'font-weight:700;margin-bottom:4px' }, 'Hak ediş (miktar / dönem)'), sum, tools, per, viewSel, body,
    warns.length ? h('details', { open: warns.length <= 4 }, h('summary', { class: 'bad', style: 'cursor:pointer' }, `Uyarılar (${warns.length})`), ...warns.map((w) => h('div', { class: 'note', style: 'color:var(--danger)' }, w))) : null,
    ...PROGRESS_NOTES.slice(0, 2).map((n) => h('p', { class: 'note' }, n))].filter(Boolean));
  el.scrollTop = keepScroll;

  // ---- kalemler (seçili dönem)
  function itemsView() {
    if (!C.items.length) return h('p', { class: 'note' }, 'Sözleşme keşfi yok. MALIYET sekmesinde fiyat listesi yükleyip pozları eşleyin, sonra "Keşfi dondur". Ya da "Sözleşme" görünümünden elle kalem ekleyin.');
    if (!p) return h('p', { class: 'note' }, '"Yeni dönem" ile ilk hak ediş dönemini açın.');
    const box = h('div');
    const filt = h('div', { class: 'row', style: 'gap:4px;align-items:center' },
      h('input', { value: UI.filter, placeholder: 'Süz…', style: 'flex:1;min-width:80px', oninput: (e) => { UI.filter = e.target.value; draw(); } }),
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: UI.onlyActive, onchange: (e) => { UI.onlyActive = e.target.checked; draw(); } }), 'Yalnız ölçülenler'));
    function draw() {
      const f = UI.filter.trim().toLocaleLowerCase('tr-TR');
      const tb = h('tbody');
      for (const it of C.items) {
        const x = P.items.get(it.id);
        if (f && !`${it.poz} ${it.desc} ${it.cat}`.toLocaleLowerCase('tr-TR').includes(f)) continue;
        if (UI.onlyActive && !x.cum && !x.prev) continue;
        const open = UI.open.has(it.id);
        const bad = x.now < -1e-9 || (it.qty > 0 && x.cum > it.qty * (1 + 1e-9));
        tb.append(h('tr', { onclick: () => { if (open) UI.open.delete(it.id); else UI.open.add(it.id); draw(); }, title: `${it.poz}: ${it.desc}` },
          h('td', {}, h('span', { style: bad ? 'color:var(--danger)' : '' }, `${bad ? '⚠ ' : ''}${it.poz || it.no}`), h('div', { class: 'muted', style: 'font-size:11px' }, it.desc)),
          h('td', { class: 'n' }, `${qf(x.now)}`, h('div', { class: 'muted', style: 'font-size:11px' }, `Σ ${qf(x.cum)} / ${qf(it.qty)} ${unitLabel(it.unit)}`)),
          h('td', { class: 'n' }, money(x.amtNow), h('div', { class: 'muted', style: 'font-size:11px' }, x.pct == null ? '' : `%${x.pct.toFixed(1)}`))));
        if (open) tb.append(h('tr', {}, h('td', { colspan: '3', style: 'cursor:default' }, editor(it, x))));
      }
      box.replaceChildren(h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Poz / tanım'), h('th', {}, 'Bu dönem'), h('th', {}, `Tutar (${cur})`))), tb));
    }
    draw();
    return h('div', {}, filt, box);
  }
  function editor(it, x) {
    const hasCum = Object.prototype.hasOwnProperty.call(p.cum, it.id);
    const lines = p.lines.filter((L) => L.itemId === it.id);
    const lineIn = { desc: h('input', { placeholder: 'açıklama', style: 'width:100%' }), expr: h('input', { placeholder: 'miktar ya da ifade (ör. 2 x 12,5)', style: 'width:100%' }) };
    const doc = H.modelDoc || H.doc;
    return h('div', { class: 'prop-grid', style: 'padding:4px 0', onclick: (e) => e.stopPropagation() },
      h('label', {}, 'Sözleşme'), h('div', { class: 'ro' }, `${qf(it.qty)} ${unitLabel(it.unit)} × ${money(it.price, cur)} = ${money(it.qty * it.price, cur)}`),
      h('label', {}, 'Önceki Σ'), h('div', { class: 'ro' }, `${qf(x.prev)} ${unitLabel(it.unit)}`),
      h('label', { title: 'Doğrudan kümülatif miktar (girilirse ölçüm satırları yok sayılır)' }, 'Kümülatif'),
      h('div', { class: 'row', style: 'gap:4px;align-items:center;flex-wrap:wrap' },
        numIn(hasCum ? p.cum[it.id] : null, (v) => set(() => { if (v == null) delete p.cum[it.id]; else p.cum[it.id] = v; }), { ph: qf(x.cum), disabled: locked, title: 'Boş: önceki Σ + ölçüm satırları' }),
        it.key ? btn('Metrajdan', 'Kümülatifi güncel çizim metrajından al (as-built çizim varsayımı)', () => {
          const { q } = currentCost();
          const row = q.rows.find((r) => r.key === it.key);
          if (!row) { toast('Bu kalem güncel metrajda yok', true); return; }
          set(() => { p.cum[it.id] = Math.round(toPozUnit(it, row.qty) * 1000) / 1000; });
        }) : null,
        btn('Katmandan', 'Kümülatifi katman(lar)daki nesnelerden ölç (ör. E-YAPILDI-*)', async () => {
          const pat = await askText('Katmandan kümülatif ölçüm', 'Katman adı (joker * ve ?; birden çok: virgülle)', '');
          if (!pat) return;
          const mode = defaultMeasure(it);
          const m = measureLayers(doc, pat.split(','), mode);
          if (!m.n) { toast('Katmanda ölçülebilir nesne yok', true); return; }
          set(() => { p.cum[it.id] = Math.round(measureToPoz(it, m.value, mode) * 1000) / 1000; });
          toast(`${m.n} nesne → ${qf(measureToPoz(it, m.value, mode))} ${unitLabel(it.unit)}`);
        }),
        btn('Seçimden', 'Seçili nesnelerden ölçüm satırı — HAKEDISOLC', () => { UI.open.add(it.id); measureSelectionDialog(H.editor).catch((err) => toast(err.message, true)); })),
      h('div', { style: 'grid-column:1/-1;font-weight:700;font-size:12px;margin-top:4px' }, `Ölçüm satırları (ataşman) — ${lines.length}`, hasCum && lines.length ? h('span', { class: 'bad' }, ' (kümülatif girildiği için yok sayılıyor)') : null),
      ...lines.flatMap((L) => {
        const ev = L.expr ? evalQtyExpr(L.expr) : { value: L.value };
        return [h('div', { style: 'grid-column:1/-1;display:flex;gap:4px;align-items:center;font-size:12px' },
          h('span', { style: 'flex:1' }, `${L.desc || '—'}${L.expr ? ` [${L.expr}]` : ''}`, h('span', { class: 'muted' }, ` ${{ manual: '', sel: '· seçim', layer: '· katman', boq: '· metraj' }[L.src] || ''}`)),
          h('b', { style: ev.error ? 'color:var(--danger)' : '' }, ev.error ? 'hata' : qf(ev.value)),
          L.src === 'sel' && !locked ? btn('↻', 'Nesnelerden yeniden ölç', () => { const r = remeasureLine(doc, L, it); if (!r) return; if (r.raw.missing?.length) toast(`${r.raw.missing.length} nesne çizimde bulunamadı`, true); set(() => { L.value = r.value; }); }) : null,
          !locked ? btn('Sil', '', () => set(() => { p.lines = p.lines.filter((y) => y !== L); }), 'btn small danger') : null)];
      }),
      ...(locked ? [] : [h('label', {}, 'Açıklama'), lineIn.desc, h('label', {}, 'Miktar'), h('div', { class: 'row', style: 'gap:4px' }, lineIn.expr,
        btn('Ekle', 'Ölçüm satırı ekle (bu dönemdeki artış; poz biriminde)', () => {
          const e = lineIn.expr.value.trim();
          const r = evalQtyExpr(e);
          if (!e || r.error) { toast(r.error ? `İfade hatası: ${r.error}` : 'Miktar girin', true); return; }
          set(() => { p.lines.push({ id: newId('S'), itemId: it.id, desc: lineIn.desc.value.trim(), expr: /^[-+]?\d+(?:[.,]\d+)?$/.test(e) ? '' : e, value: r.value, src: 'manual' }); });
        }))]));
  }

  // ---- icmal
  function icmalView() {
    if (!I) return h('p', { class: 'note' }, 'Dönem yok.');
    const tb = h('tbody');
    for (const [label, k] of ICMAL_ROWS) {
      if (k === 'ded') { for (const d of I.ded) tb.append(h('tr', {}, h('td', {}, `  ${d.label}`), h('td', { class: 'n' }, money(d.now)), h('td', { class: 'n' }, money(d.cum)))); continue; }
      tb.append(h('tr', {}, h('td', {}, k === 'pay' ? h('b', {}, label(I)) : label(I)), h('td', { class: 'n' }, money(I.now[k])), h('td', { class: 'n' }, money(I.cum[k]))));
    }
    const tpl = st.template;
    const perEsc = tpl.esc.on ? h('div', { class: 'prop-grid', style: 'margin-top:6px' },
      h('div', { style: 'grid-column:1/-1;font-weight:700;font-size:12px' }, 'Bu dönemin fiyat farkı girdileri'),
      h('label', { title: 'Doğrudan Pn (girilirse endeksler kullanılmaz)' }, 'Pn'), numIn(p.esc.pn, (v) => set(() => { p.esc.pn = v; }), { ph: I.pn != null ? String(I.pn) : '', disabled: locked }),
      ...tpl.esc.terms.flatMap((t) => [h('label', {}, `${t.key} endeksi (In)`), numIn(p.esc.idx[t.key], (v) => set(() => { if (v == null) delete p.esc.idx[t.key]; else p.esc.idx[t.key] = v; }), { ph: `I0 = ${t.base ?? '?'}`, disabled: locked })]),
      h('label', { title: 'Fiyat farkı tutarı elle (girilirse formül kullanılmaz)' }, 'F tutarı (elle)'), numIn(p.esc.amount, (v) => set(() => { if (v == null) delete p.esc.amount; else p.esc.amount = v; }), { disabled: locked })) : null;
    const perDed = tpl.deductions.length ? h('div', { class: 'prop-grid', style: 'margin-top:6px' },
      h('div', { style: 'grid-column:1/-1;font-weight:700;font-size:12px' }, 'Bu dönemin kesinti tutarları (elle / düzeltme)'),
      ...tpl.deductions.flatMap((d) => [h('label', {}, d.label), numIn(p.ded[d.id], (v) => set(() => { if (v == null) delete p.ded[d.id]; else p.ded[d.id] = v; }), { ph: d.kind === 'manual' ? '0' : 'oranla', disabled: locked })]),
      h('label', { title: 'Boş: şablondaki KDV oranı' }, 'KDV % (dönem)'), numIn(p.vatPct, (v) => set(() => { p.vatPct = v; }), { ph: tpl.vatPct == null ? '' : String(tpl.vatPct), disabled: locked })) : null;
    return h('div', {}, h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Kalem'), h('th', {}, 'Bu dönem'), h('th', {}, 'Kümülatif'))), tb), perEsc, perDed);
  }

  // ---- şablon (kullanıcı)
  function templateView() {
    const T = st.template;
    const setT = (fn) => set(() => { fn(T); st.template = keepIdentity(T, normalizeTemplate(T)); });
    const terms = T.esc.terms.map((t, i) => h('div', { class: 'row', style: 'gap:4px;align-items:center;margin-top:3px;flex-wrap:wrap' },
      h('input', { value: t.key, style: 'width:50px', title: 'Kod', onchange: (e) => setT(() => { t.key = e.target.value.trim() || t.key; }) }),
      h('input', { value: t.label, style: 'flex:1;min-width:100px', title: 'Tanım', onchange: (e) => setT(() => { t.label = e.target.value; }) }),
      numIn(t.weight, (v) => setT(() => { t.weight = v ?? 0; }), { w: 60, title: 'Ağırlık a' }),
      numIn(t.base, (v) => setT(() => { t.base = v; }), { w: 70, title: 'Temel endeks I0' }),
      btn('Sil', '', () => setT(() => { T.esc.terms.splice(i, 1); }), 'btn small danger')));
    const deds = T.deductions.map((d, i) => h('div', { class: 'row', style: 'gap:4px;align-items:center;margin-top:3px;flex-wrap:wrap' },
      h('input', { value: d.label, style: 'flex:1;min-width:120px', onchange: (e) => setT(() => { d.label = e.target.value; }) }),
      h('select', { onchange: (e) => setT(() => { d.kind = e.target.value; }) }, ...Object.entries(DED_KINDS).map(([k, l]) => h('option', { value: k, selected: d.kind === k }, tUi(l)))),
      d.kind === 'pct' ? numIn(d.rate, (v) => setT(() => { d.rate = v; }), { w: 60, title: 'Oran %' }) : null,
      d.kind === 'pct' ? h('select', { onchange: (e) => setT(() => { d.base = e.target.value; }) }, ...Object.entries(DED_BASES).map(([k, l]) => h('option', { value: k, selected: d.base === k }, tUi(l)))) : null,
      btn('Sil', '', () => setT(() => { T.deductions.splice(i, 1); }), 'btn small danger')));
    return h('div', {},
      h('p', { class: 'note' }, 'Kesinti oranları, KDV ve fiyat farkı katsayıları sizin girdinizdir. VoltCAD yasal oran dağıtmaz; değerleri sözleşmenizden ve güncel mevzuattan doğrulayın.'),
      h('div', { class: 'prop-grid' },
        h('label', {}, 'KDV %'), numIn(T.vatPct, (v) => setT(() => { T.vatPct = v; }), { ph: 'girilmedi' }),
        h('label', {}, 'Fiyat farkı'), h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: T.esc.on, onchange: (e) => setT(() => { T.esc.on = e.target.checked; }) }), 'F = A·B·(Pn − 1)'),
        h('label', {}, 'B katsayısı'), numIn(T.esc.B, (v) => setT(() => { T.esc.B = v; }), { ph: 'girilmedi' })),
      h('div', { style: 'font-weight:700;font-size:12px;margin-top:6px' }, 'Endeks terimleri (Pn = Σ a·In/I0)'), ...terms,
      btn('+ terim', '', () => setT(() => { T.esc.terms.push({ key: `E${T.esc.terms.length + 1}`, label: 'Endeks', weight: 0, base: null }); })),
      h('div', { style: 'font-weight:700;font-size:12px;margin-top:6px' }, 'Kesintiler'), ...deds,
      btn('+ kesinti', '', () => setT(() => { T.deductions.push({ id: newId('C'), label: 'Kesinti', kind: 'pct', base: 'work', rate: null }); })),
      h('div', { class: 'row', style: 'gap:4px;margin-top:8px;flex-wrap:wrap' },
        btn('Kurgusal örnek şablon', 'Biçimi denemek için KURGUSAL şablon (gerçek oran değildir)', async () => {
          if ((T.deductions.length || T.esc.terms.length) && H.confirm && !(await H.confirm('Şablonu değiştir', 'Mevcut şablon kurgusal örnekle değiştirilsin mi?', 'Değiştir'))) return;
          set(() => { st.template = normalizeTemplate(sampleTemplate()); });
        }),
        T.fictional ? btn('"Kurgusal" işaretini kaldır', 'Şablonu kendi değerlerinizle düzenlediyseniz', () => setT(() => { T.fictional = false; })) : null,
        btn('Şablonu JSON kaydet', '', () => H.saveBlob('hakedis_sablonu.json', JSON.stringify(T, null, 2), 'application/json', [{ name: 'JSON', extensions: ['json'] }])),
        btn('Şablon JSON yükle', '', () => loadTemplateFile())));
  }

  // ---- metraj farkı
  function diffView() {
    const box = h('div');
    const d = UI.diff || st.lastDiff;
    const verSel = h('select', { style: 'max-width:180px' }, h('option', { value: '' }, 'sürümler yükleniyor…'));
    myVersions().then((vs) => { verSel.replaceChildren(...(vs.length ? vs.slice().reverse().map((m) => h('option', { value: m.id }, `${m.name} — ${new Date(m.t).toLocaleDateString('tr-TR')}`)) : [h('option', { value: '' }, 'kayıtlı sürüm yok')])); verSel._vs = vs; }).catch(() => verSel.replaceChildren(h('option', { value: '' }, 'sürüm deposu yok')));
    const go = (src) => runDiff(src).catch((err) => toast(`Metraj farkı alınamadı: ${err.message}`, true));
    const ctl = h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap;align-items:center' },
      btn('Sözleşme ↔ güncel', 'Dondurulmuş sözleşme keşfi ile güncel çizim metrajı', () => go({ kind: 'contract' })),
      verSel, btn('Sürüm ↔ güncel', 'Adlandırılmış sürüm (SÜRÜM) ile güncel çizim', () => { const m = (verSel._vs || []).find((x) => x.id === verSel.value); if (!m) { toast('Sürüm seçin', true); return; } go({ kind: 'version', id: m.id, name: m.name }); }),
      btn('.vcad ↔ güncel', 'Başka bir VoltCAD proje dosyası (eski revizyon) ile güncel çizim', () => go({ kind: 'file' })),
      d?.d ? btn('CSV', '', () => H.saveBlob(`${baseName()}_metraj_farki.csv`, toCsv(diffTableRows(d.d, { currency: cur })), 'text/csv', [{ name: 'CSV', extensions: ['csv'] }])) : null);
    if (d?.d) {
      const D = d.d;
      const tb = h('tbody');
      for (const r of D.rows.filter((x) => x.status !== 'same')) tb.append(h('tr', { title: `${DIFF_STATUS[r.status]}${r.poz ? ' · ' + r.poz : ''}` },
        h('td', {}, r.item, h('div', { class: 'muted', style: 'font-size:11px' }, `${qf(r.qOld)} → ${qf(r.qNew)} ${unitLabel(r.unit)}`)),
        h('td', { class: 'n', style: r.dQty < 0 ? 'color:var(--danger)' : '' }, `${r.dQty > 0 ? '+' : ''}${qf(r.dQty)}`),
        h('td', { class: 'n' }, r.dAmt == null ? '—' : money(r.dAmt))));
      box.append(h('div', { class: 'result' }, h('div', {}, d.label), h('div', {}, `Tutar: ${money(D.totals.old, cur)} → ${money(D.totals.new, cur)} (`, h('b', {}, `${D.totals.d >= 0 ? '+' : ''}${money(D.totals.d, cur)}`), D.totals.pct != null ? `; keşif artışı %${D.totals.pct.toFixed(2)})` : ')'),
        h('div', { class: 'muted' }, `${D.counts.added} eklendi, ${D.counts.changed} değişti, ${D.counts.removed} kalktı${D.counts.unpriced ? `; ${D.counts.unpriced} fiyatsız` : ''}`)),
      h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Kalem'), h('th', {}, 'Δ miktar'), h('th', {}, `Δ tutar`))), tb),
      h('p', { class: 'note' }, 'Son metraj farkı projede saklanır ve XLSX / PDF çıktısına "Metraj farkı" olarak eklenir.'));
    } else box.append(h('p', { class: 'note' }, 'Henüz metraj farkı alınmadı.'));
    return h('div', {}, ctl, box);
  }

  // ---- sözleşme
  function contractView() {
    const tb = h('tbody');
    for (const it of C.items) tb.append(h('tr', { title: `${it.cat}${it.note ? ' · ' + it.note : ''}` },
      h('td', {}, `${it.poz || it.no}${it.src === 'manual' ? ' (elle)' : ''}`, h('div', { class: 'muted', style: 'font-size:11px' }, it.desc)),
      h('td', { class: 'n' }, `${qf(it.qty)} ${unitLabel(it.unit)}`, h('div', { class: 'muted', style: 'font-size:11px' }, money(it.price))),
      h('td', { class: 'n' }, money(it.qty * it.price))));
    const xin = { poz: h('input', { placeholder: 'poz no', style: 'width:100%' }), desc: h('input', { placeholder: 'tanım', style: 'width:100%' }), unit: h('input', { value: 'adet', style: 'width:60px' }), qty: h('input', { type: 'number', step: 'any', placeholder: 'miktar', style: 'width:80px' }), price: h('input', { type: 'number', step: 'any', placeholder: 'birim fiyat', style: 'width:90px' }) };
    const m = st.meta;
    return h('div', {},
      h('div', { class: 'prop-grid' },
        h('label', {}, 'İş / proje'), h('input', { value: m.project, onchange: (e) => set(() => { m.project = e.target.value; }) }),
        h('label', {}, 'Sözleşme no'), h('input', { value: m.contractNo, onchange: (e) => set(() => { m.contractNo = e.target.value; }) }),
        h('label', {}, 'İşveren'), h('input', { value: m.employer, onchange: (e) => set(() => { m.employer = e.target.value; }) }),
        h('label', {}, 'Yüklenici'), h('input', { value: m.contractor, onchange: (e) => set(() => { m.contractor = e.target.value; }) }),
        h('label', { class: 'chk', style: 'grid-column:1/-1', title: 'Dondururken fire dahil miktar (MALIYET ara toplamıyla aynı) ya da net metraj' },
          h('input', { type: 'checkbox', checked: C.includeWaste, onchange: (e) => set(() => { C.includeWaste = e.target.checked; }) }), 'Keşif miktarına fire payı dahil (sonraki dondurmada)')),
      h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Poz'), h('th', {}, 'Miktar / fiyat'), h('th', {}, `Tutar (${cur})`))), tb),
      h('details', {}, h('summary', { class: 'muted', style: 'cursor:pointer' }, 'Elle sözleşme kalemi ekle (ek keşif / yeni birim fiyat)'),
        h('div', { class: 'prop-grid', style: 'margin-top:6px' }, h('label', {}, 'Poz'), xin.poz, h('label', {}, 'Tanım'), xin.desc, h('label', {}, 'Miktar'), h('div', { class: 'row', style: 'gap:4px' }, xin.qty, xin.unit), h('label', {}, 'Birim fiyat'), xin.price),
        btn('Ekle', '', () => {
          const q = +xin.qty.value, pr = +xin.price.value;
          if (!xin.desc.value.trim() && !xin.poz.value.trim()) { toast('Poz ya da tanım girin', true); return; }
          if (!(q >= 0) || !(pr >= 0) || xin.price.value === '') { toast('Miktar ve birim fiyat girin', true); return; }
          set(() => { C.items.push(manualItem({ poz: xin.poz.value.trim(), desc: xin.desc.value.trim(), unit: xin.unit.value, qty: q, price: pr })); C.items.forEach((it, i) => { it.no = String(i + 1); }); });
        })));
  }
}

async function askText(title, label, value = '') {
  const H = getHost();
  const { h } = H;
  return H.openDlg((f, resolve, close) => {
    const inp = h('input', { value, autofocus: true, style: 'width:100%' });
    f.append(h('h2', {}, title), h('div', { class: 'prop-grid' }, h('label', {}, label), inp),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Vazgeç'),
        h('button', { class: 'btn primary', type: 'submit', onclick: (e) => { e.preventDefault(); resolve(inp.value.trim() || null); close(); } }, 'Tamam')));
  });
}

async function loadTemplateFile() {
  if (typeof document === 'undefined') return;
  const f = await new Promise((res) => { const i = document.createElement('input'); i.type = 'file'; i.accept = '.json,application/json'; i.onchange = () => res(i.files?.[0] || null); i.click(); });
  if (!f) return;
  try {
    const t = normalizeTemplate(JSON.parse(await f.text()));
    const st = progressState();
    st.template = t; persist(); refresh();
    toast(`Şablon yüklendi: ${t.deductions.length} kesinti, ${t.esc.terms.length} endeks terimi`);
  } catch (err) { toast(`Şablon okunamadı: ${err.message}`, true); }
}

// ---------------- elektrik raporu bölümü ----------------
registerReportSection((D) => {
  const H = getHost();
  const raw = H?.project?.()?.ext?.[PROGRESS_KEY];
  if (!raw?.report) return;
  const st = normalizeProgress(raw);
  if (!st.contract.items.length) return;
  const res = computeAll(st);
  writeProgressSection(D, st, res, periodIndex(st), { level: 2, full: false });
});

// ---------------- rapor motoru (.vform) veri kaynağı ----------------
registerReportSource('progress', {
  label: 'Hak ediş (seçili dönem kalemleri)',
  fields: [{ key: 'no', label: 'Sıra' }, { key: 'poz', label: 'Poz' }, { key: 'desc', label: 'Tanım' }, { key: 'unit', label: 'Birim' }, { key: 'contractQty', label: 'Sözleşme miktarı' },
    { key: 'price', label: 'Birim fiyat' }, { key: 'prev', label: 'Önceki' }, { key: 'now', label: 'Bu dönem' }, { key: 'cum', label: 'Kümülatif' }, { key: 'amountNow', label: 'Bu dönem tutar' }, { key: 'amountCum', label: 'Kümülatif tutar' }],
  rows: (ctx = {}) => {
    const raw = (ctx.project || getHost()?.project?.())?.ext?.[PROGRESS_KEY];
    if (!raw) return [];
    const st = normalizeProgress(raw);
    const res = computeAll(st);
    const P = res.q[periodIndex(st)];
    if (!P) return [];
    return st.contract.items.map((it) => { const x = P.items.get(it.id); return { no: it.no, poz: it.poz, desc: it.desc, unit: unitLabel(it.unit), contractQty: it.qty, price: it.price, prev: x.prev, now: x.now, cum: x.cum, amountNow: x.amtNow, amountCum: x.amtCum }; });
  },
  note: 'HAKEDIS sekmesinde seçili dönem',
});
