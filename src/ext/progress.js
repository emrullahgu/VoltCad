// Hak ediş (miktar / dönem motoru) — "Hak ediş" sekmesi, komutlar, formüllü XLSX / PDF / CSV, metraj farkı, rapor bölümü.
// Saf mantık: src/progress/*.js · Belge: docs/features/progress.md
//   PROGRESS, HAKEDIS, HAKEDİŞ                  Hak ediş sekmesini açar
//   PROGRESSCONTRACT, HAKEDISKESIF              sözleşme keşfini MALIYET (keşif/maliyet) sonucundan dondurur
//   PROGRESSPERIOD, HAKEDISDONEM                yeni hak ediş dönemi açar
//   PROGRESSMEASURE, HAKEDISOLC                 seçili nesnelerden ölçüm satırı (uzunluk / adet / alan) ekler
//   PROGRESSXLSX, HAKEDISXLSX                   formüllü XLSX (sözleşme, dönemler, ataşman, fiyat farkı, icmal, metraj farkı)
//   PROGRESSPDF, HAKEDISPDF                     PDF
//   PROGRESSWORD, HAKEDISWORD                   Word (.docx)
//   PROGRESSCSV, HAKEDISCSV                     CSV (Excel)
//   QTYDIFF, METRAJFARKI                        revizyon metraj farkı (sözleşme keşfi / sürüm / .vcad dosyası ↔ güncel çizim)
// Veri: proje kapsamlı project.ext.progress (.vcad ve tarayıcıda saklanır). Yasal oran yoktur; kesinti/KDV/fiyat farkı şablonu
// kullanıcı girdisidir.
import {
  registerCommand, registerAction, registerMenuItem, registerTab, registerReportSection, registerExportItem, registerReportSource, extData, getHost, registerDocState,
} from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { defaultProgress, normalizeProgress, computeAll, periodIndex, progressCsv, setLocked, PROGRESS_KEY, PROGRESS_NOTES, icmalRows, icmalNow, dedLabel, stampOut, diffRows, DIFF_STALE } from '../progress/model.js';
import { freezeContract, mergeContract, manualItem, contractTotal, takeoffToPoz, keepIdentity, qtyDigits, PRICE_DIGITS, overQty, currencyClash } from '../progress/contract.js';
import { newPeriod, evalQtyExpr, measureEntities, measureLayers, remeasureLine, defaultMeasure, measureToPoz, measureFits, printedRows } from '../progress/periods.js';
import { sampleTemplate, normalizeTemplate, newTerm, adoptTemplate, DED_BASES, DED_KINDS } from '../progress/icmal.js';
import { t as tUi, tc } from '../i18n.js';
import { quantityDiff, contractRows, pricesFromContract, pricesFromCost, mergePrices, diffTableRows, diffStale, DIFF_STATUS } from '../progress/revdiff.js';
import { progressXlsx } from '../progress/workbook.js';
import { buildProgressPdf, writeProgressSection } from '../progress/report.js';
import { newId } from '../progress/contract.js';
import { driftNotes, lineNotes } from '../boq.js';
import { normalizeState as normalizeCost, defaultState as defaultCost, costQuantities, computeCost, extrasOfNative, rateTo } from '../boqcost.js';
import { toCsv, unitLabel } from '../prices.js';
import { XLSX_MIME } from '../xlsx.js';
import { DocxDoc, DOCX_MIME } from '../docx.js';
import { round } from '../report-round.js';
import { ensureUid } from '../uid.js';
import { docFromNative, panelsOfNative } from '../compare.js';
import { decodeVcad, vcadInput } from '../vcadfile.js';
import { idbStore, memoryStore } from '../histstore.js';
import { listVersionsFor, loadVersion } from '../versions.js';
import { t, tOut, tn, tnOut, numLocale } from '../i18n.js';
import { sayi } from '../karar.js';
import { itemText, unitText } from '../symtext.js';
import { dateUi, pctUi } from '../i18nout.js';

/** Birimin ekranda gösterimi (saklanan, CSV ve rapordaki birim değişmez) */
const unitShown = (u) => unitText(unitLabel(u));
/** Giriş alanındaki birim → saklanan Türkçe birim (alan arayüz dilinde "adet" ile dolu gelir) */
const unitStored = (v) => ['adet', 'takım', 'götürü'].find((u) => unitText(u) === String(v).trim()) ?? v;

let fallback = null;
/** Proje kapsamlı durum (proje yoksa oturumluk) */
export function progressState() {
  const H = getHost();
  if (!H?.project?.()) return normalizeProgress(fallback ||= defaultProgress());
  return normalizeProgress(extData(PROGRESS_KEY, defaultProgress()));
}
registerExtBlank(PROGRESS_KEY, progressState);
let saveTimer = 0;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };

const UI = { open: new Set(), filter: '', diff: null, tab: 'items', onlyActive: false };
registerDocState({ key: 'progress', save: () => ({ open: UI.open, diff: UI.diff }), restore: (doc, st) => { UI.open = st?.open || new Set(); UI.diff = st?.diff || null; } }); // Ü5.9
/** Pencerede ondalıklı sayı (yüzdeler): arayüz dilinin ayracıyla */
const dec = (v, d) => (+v || 0).toLocaleString(numLocale(), { minimumFractionDigits: d, maximumFractionDigits: d });
const money = (v, cur) => `${(+v || 0).toLocaleString(numLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${cur ? ' ' + cur : ''}`;
const qf = (v, it = null) => (+v || 0).toLocaleString(numLocale(), { maximumFractionDigits: qtyDigits(it) });
const dec6 = (v) => (+v || 0).toLocaleString(numLocale(), { maximumFractionDigits: 6 });
const rq = (v, it) => round(v, qtyDigits(it));
const toast = (tt, bad = false) => getHost()?.toast?.(tt, bad);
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
registerCommand(['PROGRESSWORD', 'HAKEDISWORD', 'HAKEDİŞWORD'], 'progressword');
registerCommand(['PROGRESSCSV', 'HAKEDISCSV', 'HAKEDİŞCSV'], 'progresscsv');
registerCommand(['QTYDIFF', 'METRAJFARKI', 'METRAJFARK'], 'qtydiff');
registerAction('progress', () => showTab());
registerAction('progresscontract', () => { freezeFromCost().catch((err) => toast(err.message, true)); });
registerAction('progressperiod', () => { addPeriod(); showTab(); });
registerAction('progressmeasure', (ed) => { measureSelectionDialog(ed).catch((err) => toast(err.message, true)); });
registerAction('progressxlsx', () => { exportXlsx().catch((err) => toast(t('XLSX yazılamadı: {message}', { message: err.message }), true)); });
registerAction('progresspdf', () => { exportPdf().catch((err) => toast(t('PDF yazılamadı: {message}', { message: err.message }), true)); });
registerAction('progressword', () => exportPdf('docx').catch((err) => toast(err.message, true)));
registerAction('progresscsv', () => { exportCsv().catch((err) => toast(t('CSV yazılamadı: {message}', { message: err.message }), true)); });
registerAction('qtydiff', () => { UI.tab = 'diff'; showTab(); });
registerMenuItem({ label: t('Hak ediş (dönem / miktar / icmal) — HAKEDIS'), kbd: 'HAKEDIS', run: () => showTab() });
registerExportItem({ label: t('Hak ediş (formüllü XLSX)…'), kbd: 'HAKEDISXLSX', run: () => exportXlsx().catch((err) => toast(err.message, true)) });
registerExportItem({ label: t('Hak ediş (PDF)…'), kbd: 'HAKEDISPDF', run: () => exportPdf().catch((err) => toast(err.message, true)) });
registerExportItem({ label: t('Hak ediş (Word)…'), kbd: 'HAKEDISWORD', run: () => exportPdf('docx').catch((err) => toast(err.message, true)) });
registerTab({ key: PROGRESS_KEY, label: t('Hak ediş'), render: (el) => { try { render(el); } catch (err) { console.warn('Hak ediş sekmesi', err); el.textContent = t('Hak ediş sekmesi çizilemedi: {message}', { message: err.message }); } } });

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
  for (const p of st.periods) { for (const L of p.lines) s.add(L.itemId); for (const k of Object.keys(p.cum)) s.add(k); for (const [k, x] of Object.entries(p.snap?.items || {})) if (x?.cum || x?.prev) s.add(k); }
  return s;
}

/** Sözleşme keşfini MALIYET sonucundan dondurur (varsa yeniden dondurma onayı) */
async function freezeFromCost() {
  const H = getHost();
  const st = progressState();
  const { q, cost } = currentCost();
  if (!cost.counts.mapped) { toast(t('Fiyatlandırılmış keşif kalemi yok — önce MALIYET sekmesinde fiyat listesi yükleyip pozları eşleyin'), true); return; }
  if (!cost.lines.some((L) => L.status === 'ok' || L.status === 'warn')) { // boş sözleşme eskisinin yerini almasın
    toast(t('Eşlenen kalemlerin hiçbirinin fiyatı hesaplanamadı (birim fiyatı ya da kuru yok, pozu listede bulunamadı); sözleşme değiştirilmedi. MALIYET sekmesindeki uyarıları giderin.'), true); return;
  }
  const r = freezeContract(cost, { name: st.contract.name || baseName(), includeWaste: st.contract.includeWaste, keepApproved: st.contract.keepApproved });
  if (currencyClash(st.contract, r.contract, st.periods, measuredIds(st))) {
    toast(t('Sözleşme {a}, keşif {b} para biriminde: onaylı hak ediş ya da elle girilmiş tutarlar çevrilemez, sözleşme değiştirilmedi. MALIYET para birimini {a} yapıp yeniden dondurun.', { a: st.contract.currency, b: r.contract.currency }), true);
    return;
  }
  // birim fiyat sözleşmede 4 ondalıktır: yuvarlama keşif tutarını değiştiriyorsa tutar sorulmadan değişmez
  const R = r.contract.rounding, cr = r.contract.currency;
  const yuvarlama = R ? t('Sözleşme birim fiyatı 4 ondalıkla yazılır; yuvarlama yüzünden keşif tutarı {from} iken sözleşme bedeli {to} olacak: {list}.', { from: money(R.from, cr), to: money(R.to, cr),
    list: r.rounded.slice(0, 10).map((x) => `${itemText(x.item)} ${x.from.toLocaleString(numLocale(), { maximumFractionDigits: 10 })} → ${x.to.toLocaleString(numLocale(), { maximumFractionDigits: PRICE_DIGITS })} (${x.diff > 0 ? '+' : ''}${money(x.diff, cr)})`).join('; ') + (r.rounded.length > 10 ? '; …' : '') }) : '';
  if (st.contract.items.length) {
    const ok = H?.confirm ? await H.confirm(t('Sözleşme keşfi yeniden dondurulsun mu?'),
      tn('Mevcut sözleşme ({n} kalem, {v}) güncel keşifle ({n2} kalem, {v2}) değiştirilecek. Ölçümler kalem eşleşmesiyle korunur; elle eklenen kalemler kalır. Onaylı (kilitli) dönemler onay anındaki değerleriyle kalır.', st.contract.items.length, { v: money(contractTotal(st.contract), st.contract.currency), n2: r.contract.items.length, v2: money(contractTotal(r.contract), r.contract.currency) })
        + (r.skipped.length ? ' ' + tn('{n} kalemin fiyatı yok, yeni sözleşmeye girmeyecek: {list}.', r.skipped.length, { list: r.skipped.slice(0, 10).map((x) => itemText(x.item)).join(', ') + (r.skipped.length > 10 ? ', …' : '') }) : '') + (yuvarlama ? ' ' + yuvarlama : ''), t('Yeniden dondur')) : true;
    if (!ok) return;
    st.contract = mergeContract(st.contract, r.contract, measuredIds(st), st.periods);
  } else {
    if (yuvarlama && H?.confirm && !(await H.confirm(t('Keşfi dondur'), yuvarlama, t('Keşfi dondur')))) return;
    st.contract = r.contract;
  }
  if (st.template.vatPct == null && r.contract && costStateOf(H?.project?.()).vatOn) st.template.vatPct = costStateOf(H?.project?.()).vatPct; // kullanıcının MALIYET girdisi
  persist();
  toast(t('Sözleşme keşfi donduruldu: {n} kalem, {v}{v2}', { n: st.contract.items.length, v: money(contractTotal(st.contract), st.contract.currency), v2: r.skipped.length ? tn(' — {n} kalem fiyatsız olduğu için alınmadı', r.skipped.length) : '' }));
  const list = H?.project?.()?.list || [], eksik = [...q.issues, ...driftNotes(list, H?.modelDoc || H?.doc || null, t), ...lineNotes(list, t)];
  if (eksik.length) toast(eksik.join(' '), true); // sözleşme eski / eksik miktarla dondu
  refresh();
}

function addPeriod() {
  const st = progressState();
  if (!st.contract.items.length) { toast(t('Önce sözleşme keşfini dondurun (HAKEDISKESIF) ya da elle kalem ekleyin'), true); return null; }
  const p = newPeriod(st.periods);
  st.periods.push(p);
  st.cur = p.id;
  persist();
  toast(t('{no} No\'lu hak ediş dönemi açıldı', { no: p.no }));
  refresh();
  return p;
}

function curPeriod(st) { const i = periodIndex(st); return i >= 0 ? st.periods[i] : null; }

/** Ölçüm türü poz birimine çevrilemiyor (5 m, 5 kg yazılmasın) */
const unfit = (it, mode) => noConv(mode === 'length' ? 'm' : mode === 'area' ? 'm²' : 'adet', it?.unit);
const noConv = (a, b) => t('{a} birimindeki miktar {b} birimine çevrilemez; miktar yazılmadı. Kalemin birimini düzeltin ya da miktarı elle girin.', { a: unitShown(a), b: unitShown(b) });

/** Seçimden ölçüm satırı: kalem ve ölçüm türü seçilir */
async function measureSelectionDialog(ed) {
  const H = getHost();
  ed = ed || H?.editor;
  const st = progressState();
  const p = curPeriod(st);
  if (!p) { toast(t('Açık hak ediş dönemi yok (HAKEDISDONEM)'), true); return; }
  if (p.locked) { toast(t('{no} No\'lu hak ediş onaylı (kilitli) — ölçüm eklenemez', { no: p.no }), true); return; }
  const ids = [...(ed?.sel || [])];
  if (!ids.length) { toast(t('Önce ölçülecek nesneleri seçin'), true); return; }
  const ents = ids.map((id) => ed.doc.items.get(id)?.e).filter(Boolean);
  const { h } = H;
  const pre = [...UI.open].find((id) => st.contract.items.some((it) => it.id === id));
  const r = await H.openDlg((f, resolve, close) => {
    const sel = h('select', { style: 'width:100%' }, ...st.contract.items.map((it) => h('option', { value: it.id, selected: it.id === pre }, `${it.poz || it.no} — ${it.desc} (${unitShown(it.unit)})`)));
    const mode = h('select', {}, h('option', { value: 'length' }, t('Uzunluk (m)')), h('option', { value: 'count' }, t('Adet')), h('option', { value: 'area' }, t('Alan (m²)')));
    const desc = h('input', { placeholder: t('açıklama (ör. 2. kat koridor)'), style: 'width:100%' });
    const info = h('div', { class: 'note' });
    const addBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ itemId: sel.value, mode: mode.value, desc: desc.value.trim() }); close(); } }, t('Ekle'));
    const upd = () => {
      const it = st.contract.items.find((x) => x.id === sel.value);
      const m = measureEntities(ed.doc, ents, mode.value);
      const fits = measureFits(it, mode.value);
      addBtn.disabled = !m.n || !fits;
      if (!fits) { info.textContent = unfit(it, mode.value); return; }
      info.textContent = t('{n} nesne: {value} {v}{v2} → {v3} {unit}', { n: m.n, value: qf(m.value), v: mode.value === 'length' ? 'm' : mode.value === 'area' ? 'm²' : t('adet'), v2: m.skipped ? t(' ({skipped} nesne ölçülemedi)', { skipped: m.skipped }) : '', v3: qf(measureToPoz(it, m.value, mode.value)), unit: unitShown(it?.unit) });
    };
    sel.onchange = () => { const it = st.contract.items.find((x) => x.id === sel.value); mode.value = defaultMeasure(it); upd(); };
    mode.onchange = upd;
    mode.value = defaultMeasure(st.contract.items.find((x) => x.id === sel.value));
    upd();
    f.append(h('h2', {}, t('{no} No\'lu hak ediş — seçimden ölçüm', { no: p.no })), h('div', { class: 'prop-grid' }, h('label', {}, t('Kalem')), sel, h('label', {}, t('Ölçüm')), mode, h('label', {}, t('Açıklama')), desc), info,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        addBtn));
  });
  if (!r) return;
  const it = st.contract.items.find((x) => x.id === r.itemId);
  const m = measureEntities(ed.doc, ents, r.mode);
  if (!measureFits(it, r.mode)) { toast(unfit(it, r.mode), true); return; }
  if (!m.n) { toast(t('Seçimde bu ölçüm türüyle ölçülebilen nesne yok — satır eklenmedi'), true); return; }
  p.lines.push({ id: newId('S'), itemId: it.id, desc: r.desc || tnOut('Seçimden ölçüm ({n} nesne)', m.n), expr: '', value: rq(measureToPoz(it, m.value, r.mode), it), src: 'sel', uids: ents.map((e) => ensureUid(e)), measure: r.mode });
  UI.open.add(it.id);
  persist();
  toast(t('{item}: +{qty} {unit} eklendi', { item: it.poz || it.desc, qty: qf(measureToPoz(it, m.value, r.mode)), unit: unitShown(it.unit) }) + (m.skipped ? t(' ({skipped} nesne ölçülemedi)', { skipped: m.skipped }) : ''), m.skipped > 0);
  refresh();
}

// ---------------- çıktılar ----------------
/** Belgeye girecek karşılaştırma; metraj ondan sonra değiştiyse stale. Onaylı dönemin belgesi onayda saklananı yazar (model.js diffFor) */
function diffForExport(st) {
  const d = UI.diff || st.lastDiff;
  return d?.d ? { label: d.label, t: d.t, d: d.d, ...(diffStale(d.d, currentCost().q.rows) ? { stale: true } : {}) } : null;
}
async function exportXlsx() {
  const H = getHost();
  const st = progressState();
  if (!st.contract.items.length) { toast(t('Sözleşme keşfi yok (HAKEDISKESIF)'), true); return; }
  const res = computeAll(st);
  const idx = periodIndex(st);
  const bytes = progressXlsx(st, res, { upTo: idx, diff: diffForExport(st), title: tOut('{v} — hak ediş', { v: baseName() }) });
  const p = st.periods[idx];
  await H.saveBlob(`${baseName()}_hakedis${p ? `_${p.no}` : ''}.xlsx`, new Blob([bytes], { type: XLSX_MIME }), XLSX_MIME, [{ name: t('Excel çalışma kitabı'), extensions: ['xlsx'] }]);
}
async function exportPdf(kind = 'pdf') {
  const H = getHost();
  const st = progressState();
  if (!st.contract.items.length) { toast(t('Sözleşme keşfi yok (HAKEDISKESIF)'), true); return; }
  const res = computeAll(st);
  const idx = periodIndex(st);
  const bytes = await buildProgressPdf(st, res, idx, { diff: diffForExport(st), Doc: kind === 'docx' ? DocxDoc : undefined });
  const p = st.periods[idx];
  if (kind === 'docx') { await H.saveBlob(`${baseName()}_hakedis${p ? `_${p.no}` : ''}.docx`, new Blob([bytes], { type: DOCX_MIME }), DOCX_MIME, [{ name: t('Word belgesi'), extensions: ['docx'] }]); return; }
  await H.saveBlob(`${baseName()}_hakedis${p ? `_${p.no}` : ''}.pdf`, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
}
async function exportCsv() {
  const H = getHost();
  const st = progressState();
  const res = computeAll(st);
  const idx = periodIndex(st);
  if (idx < 0) { toast(t('Hak ediş dönemi yok'), true); return; }
  await H.saveBlob(`${baseName()}_hakedis_${st.periods[idx].no}.csv`, progressCsv(st, res, idx), 'text/csv', [{ name: t('CSV (Excel)'), extensions: ['csv'] }]);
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
  if (dk?.openFile) { const r = await dk.openFile([{ name: t('VoltCAD projesi'), extensions: ['vcad'] }]); return r ? { name: r.name, data: r.data } : null; }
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
  return costQuantities(panels?.list || [], doc, panels?.source || null, { nested: cs.nested, linear: cs.linear, linearRules: cs.linearRules, extra: extrasOfNative(native), project: native?.panels || panels || {} }).rows; // ek kalem kural değil miktardır: eski dosyanınki sayılır
}
/** kaynak: {kind:'contract'} | {kind:'version', id, name} | {kind:'file'} */
async function runDiff(src) {
  const st = progressState();
  const { q, cost, cs } = currentCost();
  let oldRows, label;
  if (src.kind === 'contract') {
    if (!st.contract.items.length) { toast(t('Sözleşme keşfi yok'), true); return; }
    oldRows = contractRows(st.contract); label = t('Sözleşme keşfi ({frozenAt}) → güncel çizim', { frozenAt: dateUi(st.contract.frozenAt) || '—' });
  } else if (src.kind === 'version') {
    const native = await loadVersion(await versionStore(), src.id);
    oldRows = rowsOfNative(native, src.name, cs); label = t('Sürüm "{name}" → güncel çizim', { name: src.name });
  } else {
    const f = await pickVcad();
    if (!f) return;
    const u8 = new Uint8Array(f.data);
    const pack = decodeVcad(vcadInput(u8, decodeText));
    if (pack.obj?.format !== 'voltcad') throw new Error(t('VoltCAD proje dosyası değil'));
    oldRows = rowsOfNative(pack.obj, f.name, cs); label = t('{name} → güncel çizim', { name: f.name });
  }
  const to = st.contract.items.length ? st.contract.currency : cost.currency, k = rateTo(cs, to); // güncel fiyatlar sözleşmenin para birimine çevrilir
  const prices = mergePrices(pricesFromContract(st.contract), pricesFromCost(cost, k));
  const d = { ...quantityDiff(oldRows, q.rows, { prices, keepSame: true }), currency: to };
  if (k == null && d.counts.unpriced) toast(t('{from} → {to} kuru girilmemiş (toplama katılmadı)', { from: cost.currency, to }), true);
  UI.diff = { d, label, t: new Date().toISOString() };
  st.lastDiff = { label, t: UI.diff.t, d };
  persist();
  toast(t('Metraj farkı: {added} eklendi, {changed} değişti, {removed} kalktı{v}', { added: d.counts.added, changed: d.counts.changed, removed: d.counts.removed, v: d.totals.pct != null ? t(' — keşif artışı %{pct}', { pct: dec(d.totals.pct, 2) }) : '' }));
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
  const numIn = (value, onchange, o = {}) => h('input', { type: 'number', step: 'any', max: o.max ?? null, value: value ?? '', style: `width:${o.w || 90}px`, placeholder: o.ph || '', title: o.title || '', disabled: !!o.disabled, onchange: (e) => onchange(e.target.value === '' ? null : +e.target.value) });

  // özet
  const sum = h('div', { class: 'result', style: 'margin-top:0' },
    h('div', {}, t('Sözleşme bedeli: '), h('b', {}, money(res.total, cur)), h('span', { class: 'muted' }, t(' · {n} kalem{v}', { n: C.items.length, v: C.frozenAt ? t(' · dondurulma {frozenAt}', { frozenAt: dateUi(C.frozenAt) }) : '' }))),
    p ? h('div', {}, t('{no} No\'lu hak ediş ({date}){v}: bu dönem iş ', { no: p.no, date: dateUi(p.date) || '—', v: locked ? t(' — onaylı') : '' }), h('b', {}, money(I.now.work, cur)), t(' · kümülatif {work}{v}', { work: money(I.cum.work, cur), v: P.contract.total > 0 ? ` (${pctUi(dec(I.cum.work / P.contract.total * 100, 1))})` : '' })) : h('div', { class: 'muted' }, t('Dönem yok')),
    p ? h('div', {}, t('Ödenecek (bu dönem): '), I.gaps?.length ? h('b', { style: 'color:var(--unchecked)', 'data-gap': I.gaps.length }, t('{tutar} — kesin değil, eksik girdi: {list}', { tutar: money(I.now.pay, cur), list: [...new Set(I.gaps)].join('; ') })) : h('b', { class: 'ok' }, money(I.now.pay, cur))) : null,
    (I ? I.fictional : st.template.fictional) ? h('div', { class: 'bad' }, t('KURGUSAL örnek şablon etkin — oranlar gerçek değildir')) : null);

  const tools = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin:6px 0' },
    btn(C.items.length ? t('Keşfi yeniden dondur') : t('Keşfi dondur'), t('Sözleşme keşfini MALIYET (keşif/maliyet) sonucundan alır — HAKEDISKESIF'), () => freezeFromCost().catch((err) => toast(err.message, true)), C.items.length ? 'btn small' : 'btn small primary'),
    btn(t('Yeni dönem'), t('Yeni hak ediş dönemi — HAKEDISDONEM'), () => addPeriod(), C.items.length && !st.periods.length ? 'btn small primary' : 'btn small'),
    btn('XLSX', t('Formüllü Excel çalışma kitabı — HAKEDISXLSX'), () => exportXlsx().catch((err) => toast(err.message, true))),
    btn('PDF', 'HAKEDISPDF', () => exportPdf().catch((err) => toast(err.message, true))),
    btn('Word', 'HAKEDISWORD', () => exportPdf('docx').catch((err) => toast(err.message, true))),
    btn('CSV', 'HAKEDISCSV', () => exportCsv().catch((err) => toast(err.message, true))),
    h('label', { class: 'chk', title: t('Elektrik hesap raporuna (RAPOR) hak ediş icmali bölümü ekler') }, h('input', { type: 'checkbox', checked: !!st.report, onchange: (e) => set(() => { st.report = e.target.checked; }) }), t('Rapora ekle')));

  // dönem seçici
  const per = h('div', { class: 'row', style: 'gap:4px;align-items:center;flex-wrap:wrap;margin-bottom:4px' },
    h('select', { onchange: (e) => set(() => { st.cur = e.target.value; }), disabled: !st.periods.length },
      ...st.periods.map((x) => h('option', { value: x.id, selected: x === p }, `${t('{no} No\'lu — {date}', { no: x.no, date: dateUi(x.date) || t('tarihsiz') })}${x.locked ? t(' (onaylı)') : ''}`))),
    p ? h('input', { type: 'date', value: p.date, disabled: locked, title: t('Dönem sonu (hak ediş) tarihi'), onchange: (e) => set(() => { p.date = e.target.value; }) }) : null,
    p ? h('label', { class: 'chk', title: t('Onaylı hak ediş: ölçümler kilitlenir ve miktar / tutar / icmal o anki değerleriyle dondurulur (şablon, fiyat ya da önceki dönem sonradan değişse de değişmez). Onayı kaldırmak dondurulmuş değerleri siler.') }, h('input', { type: 'checkbox', checked: locked, onchange: (e) => set(() => { setLocked(st, p, e.target.checked, e.target.checked ? diffForExport(st) : null); }) }), t('Onaylı')) : null,
    p && !locked && idx === st.periods.length - 1 ? btn(t('Sil'), t('Son dönemi siler'), async () => {
      if (H.confirm && !(await H.confirm(t('Hak ediş dönemini sil'), t('{no} No\'lu hak ediş ve ölçüm satırları silinsin mi?', { no: p.no }), t('Sil')))) return;
      set(() => { st.periods = st.periods.filter((x) => x !== p); st.cur = ''; });
    }, 'btn small danger') : null);

  // görünüm sekmeleri
  const views = [['items', t('Kalemler')], ['icmal', t('İcmal')], ['tpl', t('Şablon')], ['diff', t('Metraj farkı')], ['contract', t('Sözleşme')]];
  const viewSel = h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap;margin:4px 0' }, ...views.map(([k, l]) => btn(l, '', () => { UI.tab = k; render(el); }, UI.tab === k ? 'btn small primary' : 'btn small')));

  let body;
  if (UI.tab === 'icmal') body = icmalView();
  else if (UI.tab === 'tpl') body = templateView();
  else if (UI.tab === 'diff') body = diffView();
  else if (UI.tab === 'contract') body = contractView();
  else body = itemsView();

  const warns = I ? [...new Set(I.warnings)] : [];
  el.replaceChildren(...[h('div', { class: 'muted', style: 'font-weight:700;margin-bottom:4px' }, t('Hak ediş (miktar / dönem)')), sum, tools, per, viewSel, body,
    warns.length ? h('details', { open: warns.length <= 4 }, h('summary', { class: 'bad', style: 'cursor:pointer' }, tn('Uyarılar ({n})', warns.length)), ...warns.map((w) => h('div', { class: 'note', style: 'color:var(--danger)' }, w))) : null,
    ...PROGRESS_NOTES.slice(0, 2).map((n) => h('p', { class: 'note' }, t(n)))].filter(Boolean));
  el.scrollTop = keepScroll;

  // ---- kalemler (seçili dönem)
  function itemsView() {
    if (!C.items.length) return h('p', { class: 'note' }, t('Sözleşme keşfi yok. MALIYET sekmesinde fiyat listesi yükleyip pozları eşleyin, sonra "Keşfi dondur". Ya da "Sözleşme" görünümünden elle kalem ekleyin.'));
    if (!p) return h('p', { class: 'note' }, t('"Yeni dönem" ile ilk hak ediş dönemini açın.'));
    const box = h('div');
    const filt = h('div', { class: 'row', style: 'gap:4px;align-items:center' },
      h('input', { value: UI.filter, placeholder: t('Süz…'), style: 'flex:1;min-width:80px', oninput: (e) => { UI.filter = e.target.value; draw(); } }),
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: UI.onlyActive, onchange: (e) => { UI.onlyActive = e.target.checked; draw(); } }), t('Yalnız ölçülenler')));
    function draw() {
      const f = UI.filter.trim().toLocaleLowerCase('tr-TR');
      const tb = h('tbody');
      const byId = new Map(C.items.map((x) => [x.id, x]));
      for (const { id, x } of printedRows(C, P)) {
        const v = x.it, it = byId.get(id) || { ...v, id }; // onaylı dönemde onay anındaki poz / miktar / fiyat
        if (f && !`${v.poz} ${v.desc} ${it.cat}`.toLocaleLowerCase('tr-TR').includes(f)) continue;
        if (UI.onlyActive && !x.cum && !x.prev) continue;
        const open = UI.open.has(it.id);
        const bad = x.now < -1e-9 || overQty(v, x.cum);
        tb.append(h('tr', { onclick: () => { if (open) UI.open.delete(it.id); else UI.open.add(it.id); draw(); }, title: `${v.poz}: ${v.desc}` },
          h('td', {}, h('span', { style: bad ? 'color:var(--danger)' : '' }, `${bad ? '⚠ ' : ''}${v.poz || it.no}`), h('div', { class: 'muted', style: 'font-size:11px' }, v.desc)),
          h('td', { class: 'n' }, `${qf(x.now, it)}`, h('div', { class: 'muted', style: 'font-size:11px' }, `Σ ${qf(x.cum, it)} / ${v.qty == null ? '—' : qf(v.qty)} ${unitShown(v.unit)}`)),
          h('td', { class: 'n' }, money(x.amtNow), h('div', { class: 'muted', style: 'font-size:11px' }, x.pct == null ? '' : pctUi(dec(x.pct, 1))))));
        if (open) tb.append(h('tr', {}, h('td', { colspan: '3', style: 'cursor:default' }, editor(it, x))));
      }
      box.replaceChildren(h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, t('Poz / tanım')), h('th', {}, t('Bu dönem')), h('th', {}, t('Tutar ({cur})', { cur })))), tb));
    }
    draw();
    return h('div', {}, filt, box);
  }
  function editor(it, x) {
    const hasCum = Object.prototype.hasOwnProperty.call(p.cum, it.id);
    const lines = p.lines.filter((L) => L.itemId === it.id);
    const lineIn = { desc: h('input', { placeholder: t('açıklama'), style: 'width:100%' }), expr: h('input', { placeholder: t('miktar ya da ifade (ör. 2 x 12,5)'), style: 'width:100%' }) };
    const doc = H.modelDoc || H.doc;
    return h('div', { class: 'prop-grid', style: 'padding:4px 0', onclick: (e) => e.stopPropagation() },
      h('label', {}, t('Sözleşme')), h('div', { class: 'ro' }, x.it.price == null || x.it.qty == null ? '—' : `${qf(x.it.qty)} ${unitShown(x.it.unit)} × ${money(x.it.price, cur)} = ${money(x.it.qty * x.it.price, cur)}`),
      h('label', {}, t('Önceki Σ')), h('div', { class: 'ro' }, `${qf(x.prev, it)} ${unitShown(x.it.unit)}`),
      h('label', { title: t('Doğrudan kümülatif miktar (girilirse ölçüm satırları yok sayılır)') }, t('Kümülatif')),
      h('div', { class: 'row', style: 'gap:4px;align-items:center;flex-wrap:wrap' },
        numIn(hasCum ? p.cum[it.id] : null, (v) => set(() => { if (v == null) delete p.cum[it.id]; else p.cum[it.id] = v; }), { ph: qf(x.cum, it), disabled: locked, title: t('Boş: önceki Σ + ölçüm satırları') }),
        it.key && !locked ? btn(t('Metrajdan'), t('Kümülatifi güncel çizim metrajından al (as-built çizim varsayımı)'), () => {
          const { q } = currentCost();
          const r = takeoffToPoz(it, q.rows, C.items);
          if (!r.row) { toast(t('Bu kalem güncel metrajda yok'), true); return; }
          if (r.qty == null) { toast(noConv(r.row.unit, it.unit), true); return; }
          set(() => { p.cum[it.id] = rq(r.qty, it); });
        }) : null,
        locked ? null : btn(t('Katmandan'), t('Kümülatifi katman(lar)daki nesnelerden ölç (ör. E-YAPILDI-*)'), async () => {
          const pat = await askText(t('Katmandan kümülatif ölçüm'), t('Katman adı (joker * ve ?; birden çok: virgülle)'), '');
          if (!pat) return;
          const mode = defaultMeasure(it);
          if (!measureFits(it, mode)) { toast(unfit(it, mode), true); return; }
          const m = measureLayers(doc, pat.split(','), mode);
          if (!m.n) { toast(t('Katmanda ölçülebilir nesne yok'), true); return; }
          if (m.skipped && !(await eksikOnay(m.skipped, `${qf(measureToPoz(it, m.value, mode))} ${unitShown(it.unit)}`))) return;
          set(() => { p.cum[it.id] = rq(measureToPoz(it, m.value, mode), it); });
          toast(tn('{n} nesne → {v} {unit}', m.n, { v: qf(measureToPoz(it, m.value, mode)), unit: unitShown(it.unit) }));
        }),
        locked ? null : btn(t('Seçimden'), t('Seçili nesnelerden ölçüm satırı — HAKEDISOLC'), () => { UI.open.add(it.id); measureSelectionDialog(H.editor).catch((err) => toast(err.message, true)); })),
      h('div', { style: 'grid-column:1/-1;font-weight:700;font-size:12px;margin-top:4px' }, tn('Ölçüm satırları (ataşman) — {n}', lines.length), hasCum && lines.length ? h('span', { class: 'bad' }, t(' (kümülatif girildiği için yok sayılıyor)')) : null),
      ...lines.flatMap((L) => {
        const ev = L.expr ? evalQtyExpr(L.expr) : { value: L.value };
        return [h('div', { style: 'grid-column:1/-1;display:flex;gap:4px;align-items:center;font-size:12px' },
          h('span', { style: 'flex:1' }, `${L.desc || '—'}${L.expr ? ` [${L.expr}]` : ''}`, h('span', { class: 'muted' }, ` ${{ manual: '', sel: t('· seçim'), layer: t('· katman'), boq: t('· metraj') }[L.src] || ''}`)),
          h('b', { style: ev.error ? 'color:var(--danger)' : '' }, ev.error ? t('hata') : qf(ev.value)),
          L.src === 'sel' && !locked ? btn('↻', t('Nesnelerden yeniden ölç'), async () => {
            const r = remeasureLine(doc, L, it);
            if (!r) return;
            if (!r.raw.n) { toast(t('Bu satırın nesneleri çizimde bulunamadı ya da ölçülemiyor — miktar değiştirilmedi'), true); return; }
            const eksik = (r.raw.missing?.length || 0) + (r.raw.skipped || 0);
            if (eksik && !(await eksikOnay(eksik, `${qf(r.value)} ${unitShown(it.unit)}`))) return;
            set(() => { L.value = r.value; });
          }) : null,
          !locked ? btn(t('Sil'), '', () => set(() => { p.lines = p.lines.filter((y) => y !== L); }), 'btn small danger') : null)];
      }),
      ...(locked ? [] : [h('label', {}, t('Açıklama')), lineIn.desc, h('label', {}, t('Miktar')), h('div', { class: 'row', style: 'gap:4px' }, lineIn.expr,
        btn(t('Ekle'), t('Ölçüm satırı ekle (bu dönemdeki artış; poz biriminde)'), () => {
          const e = lineIn.expr.value.trim();
          const r = evalQtyExpr(e);
          if (!e || r.error) { toast(r.error ? t('İfade hatası: {error}', { error: r.error }) : t('Miktar girin'), true); return; }
          set(() => { p.lines.push({ id: newId('S'), itemId: it.id, desc: lineIn.desc.value.trim(), expr: /^[-+]?\d+(?:[.,]\d+)?$/.test(e) ? '' : e, value: r.value, src: 'manual' }); });
        }))]));
  }

  // ---- icmal
  function icmalView() {
    if (!I) return h('p', { class: 'note' }, t('Dönem yok.'));
    const tb = h('tbody');
    for (const [label, k] of icmalRows(I)) {
      if (k === 'ded') { for (const d of I.ded) tb.append(h('tr', {}, h('td', {}, `  ${dedLabel(d)}`), h('td', { class: 'n' }, money(d.now)), h('td', { class: 'n' }, money(d.cum)))); continue; }
      tb.append(h('tr', {}, h('td', {}, k === 'pay' ? h('b', {}, label(I)) : label(I)), h('td', { class: 'n' }, icmalNow(I, k, money)), h('td', { class: 'n' }, money(I.cum[k]))));
    }
    const tpl = st.template;
    // onaylı dönemin girdileri onay kaydındandır (şablon sonradan değişmiş olabilir)
    const perEsc = locked ? (I.escOn ? h('div', { class: 'prop-grid', style: 'margin-top:6px' },
      h('div', { style: 'grid-column:1/-1;font-weight:700;font-size:12px' }, t('Onay anındaki fiyat farkı girdileri')),
      h('label', {}, t('B katsayısı')), h('div', { class: 'ro' }, I.B == null ? '—' : dec6(I.B)), h('label', {}, 'Pn'), h('div', { class: 'ro' }, I.pn == null || I.escHow === 'manual' ? '—' : dec6(I.pn)),
      ...I.escTerms.flatMap((x) => [h('label', {}, `${x.key} — ${x.label}`), h('div', { class: 'ro' }, `${dec6(x.weight)} × ${x.cur == null ? '—' : dec6(x.cur)} / ${x.base == null ? '—' : dec6(x.base)}`)])) : null) : tpl.esc.on ? h('div', { class: 'prop-grid', style: 'margin-top:6px' },
      h('div', { style: 'grid-column:1/-1;font-weight:700;font-size:12px' }, t('Bu dönemin fiyat farkı girdileri')),
      h('label', { title: t('Doğrudan Pn (girilirse endeksler kullanılmaz)') }, 'Pn'), numIn(p.esc.pn, (v) => set(() => { p.esc.pn = v; }), { max: 100, ph: I.pn != null ? String(I.pn) : '', disabled: locked }),
      ...tpl.esc.terms.flatMap((tt) => [h('label', {}, t('{key} endeksi (In)', { key: tt.key })), numIn(p.esc.idx[tt.id], (v) => set(() => { if (v == null) delete p.esc.idx[tt.id]; else p.esc.idx[tt.id] = v; }), { ph: `I0 = ${tt.base ?? '?'}`, disabled: locked })]),
      h('label', { title: t('Fiyat farkı tutarı elle (girilirse formül kullanılmaz)') }, t('F tutarı (elle)')), numIn(p.esc.amount, (v) => set(() => { if (v == null) delete p.esc.amount; else p.esc.amount = v; }), { disabled: locked })) : null;
    const perDed = !locked ? h('div', { class: 'prop-grid', style: 'margin-top:6px' },
      tpl.deductions.length ? h('div', { style: 'grid-column:1/-1;font-weight:700;font-size:12px' }, t('Bu dönemin kesinti tutarları (elle / düzeltme)')) : null,
      ...tpl.deductions.flatMap((d) => [h('label', {}, d.label), numIn(p.ded[d.id], (v) => set(() => { if (v == null) delete p.ded[d.id]; else p.ded[d.id] = v; }), { ph: d.kind === 'manual' ? '0' : t('oranla'), disabled: locked })]),
      h('label', { title: t('Boş: şablondaki KDV oranı') }, t('KDV % (dönem)')), numIn(p.vatPct, (v) => set(() => { p.vatPct = v; }), { ph: tpl.vatPct == null ? '' : String(tpl.vatPct), disabled: locked })) : null;
    return h('div', {}, h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, t('Kalem')), h('th', {}, t('Bu dönem')), h('th', {}, t('Kümülatif')))), tb), perEsc, perDed);
  }

  // ---- şablon (kullanıcı)
  function templateView() {
    const T = st.template;
    const setT = (fn) => set(() => { fn(T); st.template = keepIdentity(T, normalizeTemplate(T)); });
    const terms = T.esc.terms.map((tt, i) => h('div', { class: 'row', style: 'gap:4px;align-items:center;margin-top:3px;flex-wrap:wrap' },
      h('input', { value: tt.key, style: 'width:50px', title: t('Kod'), onchange: (e) => setT(() => { tt.key = e.target.value.trim() || tt.key; }) }),
      h('input', { value: tt.label, style: 'flex:1;min-width:100px', title: t('Tanım'), onchange: (e) => setT(() => { tt.label = e.target.value; }) }),
      numIn(tt.weight, (v) => setT(() => { tt.weight = v ?? 0; }), { w: 60, title: t('Ağırlık a') }),
      numIn(tt.base, (v) => setT(() => { tt.base = v; }), { w: 70, title: t('Temel endeks I0') }),
      btn(t('Sil'), '', () => setT(() => { T.esc.terms.splice(i, 1); }), 'btn small danger')));
    const deds = T.deductions.map((d, i) => h('div', { class: 'row', style: 'gap:4px;align-items:center;margin-top:3px;flex-wrap:wrap' },
      h('input', { value: d.label, style: 'flex:1;min-width:120px', onchange: (e) => setT(() => { d.label = e.target.value; }) }),
      h('select', { onchange: (e) => setT(() => { d.kind = e.target.value; }) }, ...Object.entries(DED_KINDS).map(([k, l]) => h('option', { value: k, selected: d.kind === k }, tUi(l)))),
      d.kind === 'pct' ? numIn(d.rate, (v) => setT(() => { d.rate = v; }), { w: 60, title: t('Oran %') }) : null,
      d.kind === 'pct' ? h('select', { onchange: (e) => setT(() => { d.base = e.target.value; }) }, ...Object.entries(DED_BASES).map(([k, l]) => h('option', { value: k, selected: d.base === k }, tUi(l)))) : null,
      btn(t('Sil'), '', () => setT(() => { T.deductions.splice(i, 1); }), 'btn small danger')));
    return h('div', {},
      h('p', { class: 'note' }, t('Kesinti oranları, KDV ve fiyat farkı katsayıları sizin girdinizdir. VoltCAD yasal oran dağıtmaz; değerleri sözleşmenizden ve güncel mevzuattan doğrulayın.')),
      h('div', { class: 'prop-grid' },
        h('label', {}, t('KDV') + ' %'), numIn(T.vatPct, (v) => setT(() => { T.vatPct = v; }), { ph: t('girilmedi') }),
        h('label', {}, t('Fiyat farkı')), h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: T.esc.on, onchange: (e) => setT(() => { T.esc.on = e.target.checked; }) }), 'F = A·B·(Pn − 1)'),
        h('label', {}, t('B katsayısı')), numIn(T.esc.B, (v) => setT(() => { T.esc.B = v; }), { ph: t('girilmedi') })),
      h('div', { style: 'font-weight:700;font-size:12px;margin-top:6px' }, t('Endeks terimleri (Pn = Σ a·In/I0)')), ...terms,
      btn(t('+ terim'), '', () => setT(() => { T.esc.terms.push(newTerm(T.esc.terms.length + 1)); })),
      h('div', { style: 'font-weight:700;font-size:12px;margin-top:6px' }, t('Kesintiler')), ...deds,
      btn(t('+ kesinti'), '', () => setT(() => { T.deductions.push({ id: newId('C'), label: tc('hak ediş', 'Kesinti'), kind: 'pct', base: 'work', rate: null }); })),
      h('div', { class: 'row', style: 'gap:4px;margin-top:8px;flex-wrap:wrap' },
        btn(t('Kurgusal örnek şablon'), t('Biçimi denemek için KURGUSAL şablon (gerçek oran değildir)'), async () => {
          if ((T.deductions.length || T.esc.terms.length) && H.confirm && !(await H.confirm(t('Şablonu değiştir'), t('Mevcut şablon kurgusal örnekle değiştirilsin mi?'), t('Değiştir')))) return;
          set(() => { st.template = adoptTemplate(sampleTemplate(), st.template); });
        }),
        T.fictional ? btn(t('"Kurgusal" işaretini kaldır'), t('Şablonu kendi değerlerinizle düzenlediyseniz'), () => setT(() => { T.fictional = false; })) : null,
        btn(t('Şablonu JSON kaydet'), '', () => H.saveBlob('hakedis_sablonu.json', JSON.stringify(T, null, 2), 'application/json', [{ name: 'JSON', extensions: ['json'] }])),
        btn(t('Şablon JSON yükle'), '', () => loadTemplateFile())));
  }

  // ---- metraj farkı
  function diffView() {
    const box = h('div');
    const d = UI.diff || st.lastDiff;
    const verSel = h('select', { style: 'max-width:180px' }, h('option', { value: '' }, t('sürümler yükleniyor…')));
    myVersions().then((vs) => { verSel.replaceChildren(...(vs.length ? vs.slice().reverse().map((m) => h('option', { value: m.id }, `${m.name} — ${new Date(m.t).toLocaleDateString(numLocale())}`)) : [h('option', { value: '' }, t('kayıtlı sürüm yok'))])); verSel._vs = vs; }).catch(() => verSel.replaceChildren(h('option', { value: '' }, t('sürüm deposu yok'))));
    const go = (src) => runDiff(src).catch((err) => toast(t('Metraj farkı alınamadı: {message}', { message: err.message }), true));
    const ctl = h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap;align-items:center' },
      btn(t('Sözleşme ↔ güncel'), t('Dondurulmuş sözleşme keşfi ile güncel çizim metrajı'), () => go({ kind: 'contract' })),
      verSel, btn(t('Sürüm ↔ güncel'), t('Adlandırılmış sürüm (SÜRÜM) ile güncel çizim'), () => { const m = (verSel._vs || []).find((x) => x.id === verSel.value); if (!m) { toast(t('Sürüm seçin'), true); return; } go({ kind: 'version', id: m.id, name: m.name }); }),
      btn(t('.vcad ↔ güncel'), t('Başka bir VoltCAD proje dosyası (eski revizyon) ile güncel çizim'), () => go({ kind: 'file' })),
      d?.d ? btn('CSV', '', () => H.saveBlob(`${baseName()}_metraj_farki.csv`, toCsv([[d.label || ''], ...diffRows(diffForExport(st) || d), [], ...diffTableRows(d.d, { currency: cur })]), 'text/csv', [{ name: 'CSV', extensions: ['csv'] }])) : null);
    if (d?.d) {
      const D = d.d, dc = D.currency || cur;
      const tb = h('tbody');
      for (const r of D.rows.filter((x) => x.status !== 'same')) tb.append(h('tr', { title: `${t(DIFF_STATUS[r.status])}${r.poz ? ' · ' + r.poz : ''}` },
        h('td', {}, itemText(r.item), h('div', { class: 'muted', style: 'font-size:11px' }, `${qf(r.qOld)} → ${qf(r.qNew)} ${unitShown(r.unit)}`)),
        h('td', { class: 'n', style: r.dQty < 0 ? 'color:var(--danger)' : '' }, `${r.dQty > 0 ? '+' : ''}${qf(r.dQty)}`),
        h('td', { class: 'n' }, r.dAmt == null ? '—' : money(r.dAmt))));
      const when = stampOut(d.t, dateUi);
      box.append(h('div', { class: 'result' }, h('div', {}, d.label), when ? h('div', { class: 'muted' }, `${t('Karşılaştırma tarihi')}: ${when}`) : null,
        diffStale(D, currentCost().q.rows) ? h('div', { class: 'bad' }, t(DIFF_STALE)) : null, h('div', {}, t('Tutar: {old} → {new} (', { old: money(D.totals.old, dc), new: money(D.totals.new, dc) }), h('b', {}, `${D.totals.d >= 0 ? '+' : ''}${money(D.totals.d, dc)}`), D.totals.pct != null ? t('; keşif artışı %{pct})', { pct: dec(D.totals.pct, 2) }) : ')'),
        h('div', { class: 'muted' }, t('{added} eklendi, {changed} değişti, {removed} kalktı{v}', { added: D.counts.added, changed: D.counts.changed, removed: D.counts.removed, v: D.counts.unpriced ? t('; {unpriced} fiyatsız', { unpriced: D.counts.unpriced }) : '' }))),
      h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, t('Kalem')), h('th', {}, t('Δ miktar')), h('th', {}, t('Δ tutar')))), tb),
      h('p', { class: 'note' }, t('Son metraj farkı projede saklanır ve XLSX / PDF çıktısına "Metraj farkı" olarak eklenir.')), h('p', { class: 'note' }, !locked ? '' : t('Onaylı hak edişin belgesine bu karşılaştırma değil, onay anında saklanan karşılaştırma yazılır.')));
    } else box.append(h('p', { class: 'note' }, t('Henüz metraj farkı alınmadı.')));
    return h('div', {}, ctl, box);
  }

  // ---- sözleşme
  function contractView() {
    const tb = h('tbody');
    for (const it of C.items) tb.append(h('tr', { title: `${it.cat}${it.note ? ' · ' + it.note : ''}` },
      h('td', {}, `${it.poz || it.no}${it.src === 'manual' ? t(' (elle)') : ''}`, h('div', { class: 'muted', style: 'font-size:11px' }, it.desc)),
      h('td', { class: 'n' }, `${qf(it.qty)} ${unitShown(it.unit)}`, h('div', { class: 'muted', style: 'font-size:11px' }, money(it.price))),
      h('td', { class: 'n' }, money(it.qty * it.price))));
    const xin = { poz: h('input', { placeholder: t('poz no'), style: 'width:100%' }), desc: h('input', { placeholder: t('tanım'), style: 'width:100%' }), unit: h('input', { value: t('adet'), style: 'width:60px' }), qty: h('input', { type: 'number', step: 'any', placeholder: t('miktar'), style: 'width:80px' }), price: h('input', { type: 'number', step: 'any', placeholder: t('birim fiyat'), style: 'width:90px' }) };
    const m = st.meta;
    return h('div', {},
      h('div', { class: 'prop-grid' },
        h('label', {}, t('İş / proje')), h('input', { value: m.project, onchange: (e) => set(() => { m.project = e.target.value; }) }),
        h('label', {}, t('Sözleşme no')), h('input', { value: m.contractNo, onchange: (e) => set(() => { m.contractNo = e.target.value; }) }),
        h('label', {}, t('İşveren')), h('input', { value: m.employer, onchange: (e) => set(() => { m.employer = e.target.value; }) }),
        h('label', {}, t('Yüklenici')), h('input', { value: m.contractor, onchange: (e) => set(() => { m.contractor = e.target.value; }) }),
        h('label', { class: 'chk', style: 'grid-column:1/-1', title: t('Dondururken fire dahil miktar (MALIYET ara toplamıyla aynı) ya da net metraj') },
          h('input', { type: 'checkbox', checked: C.includeWaste, onchange: (e) => set(() => { C.includeWaste = e.target.checked; }) }), t('Keşif miktarına fire payı dahil (sonraki dondurmada)')),
        h('label', { class: 'chk', style: 'grid-column:1/-1', title: t('Kapalı: önceden onaylanan işin fiyat farkı sonraki hak edişe ayrı satırla girer. Açık: yeni fiyat yalnız yeni miktara uygulanır; onaylı hak edişler değişmez.') },
          h('input', { type: 'checkbox', checked: C.keepApproved, onchange: (e) => set(() => { C.keepApproved = e.target.checked; }) }), t('Birim fiyat değişirse onaylı işler onay fiyatında kalsın'))),
      C.rounding ? h('p', { class: 'note' }, t('Sözleşme birim fiyatları 4 ondalığa yuvarlandı: keşif tutarı {from} {cur}, dondurulan bedel {to} {cur}', { from: money(C.rounding.from), to: money(C.rounding.to), cur })) : null,
      h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, t('Poz')), h('th', {}, `${t('Miktar')} / ${t('Fiyat')}`), h('th', {}, t('Tutar ({cur})', { cur })))), tb),
      h('details', {}, h('summary', { class: 'muted', style: 'cursor:pointer' }, t('Elle sözleşme kalemi ekle (ek keşif / yeni birim fiyat)')),
        h('div', { class: 'prop-grid', style: 'margin-top:6px' }, h('label', {}, t('Poz')), xin.poz, h('label', {}, t('Tanım')), xin.desc, h('label', {}, t('Miktar')), h('div', { class: 'row', style: 'gap:4px' }, xin.qty, xin.unit), h('label', {}, t('Birim fiyat')), xin.price),
        btn(t('Ekle'), '', () => {
          const q = +xin.qty.value, pr = +xin.price.value;
          if (!xin.desc.value.trim() && !xin.poz.value.trim()) { toast(t('Poz ya da tanım girin'), true); return; }
          if (!(q >= 0) || !(pr >= 0) || sayi(xin.qty.value) == null || sayi(xin.price.value) == null) { toast(t('Miktar ve birim fiyat girin'), true); return; }
          if (Math.abs(round(pr, PRICE_DIGITS) - pr) > 1e-9) { toast(t('Birim fiyat en çok 4 ondalık olabilir'), true); return; }
          set(() => { C.items.push(manualItem({ poz: xin.poz.value.trim(), desc: xin.desc.value.trim(), unit: unitStored(xin.unit.value), qty: q, price: pr })); C.items.forEach((it, i) => { it.no = String(i + 1); }); });
        })));
  }
}

/** Ölçüme girmeyen nesne varsa eksik toplamın yazılması için onay */
async function eksikOnay(n, qty) {
  const H = getHost();
  return !H.confirm || !!(await H.confirm(t('Eksik ölçüm'), tn('{n} nesne ölçülemedi ya da çizimde bulunamadı; toplama girmedi. Miktar yine de {qty} olarak yazılsın mı?', n, { qty }), t('Yine de yaz')));
}
async function askText(title, label, value = '') {
  const H = getHost();
  const { h } = H;
  return H.openDlg((f, resolve, close) => {
    const inp = h('input', { value, autofocus: true, style: 'width:100%' });
    f.append(h('h2', {}, title), h('div', { class: 'prop-grid' }, h('label', {}, label), inp),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'submit', onclick: (e) => { e.preventDefault(); resolve(inp.value.trim() || null); close(); } }, t('Tamam'))));
  });
}

async function loadTemplateFile() {
  if (typeof document === 'undefined') return;
  const f = await new Promise((res) => { const i = document.createElement('input'); i.type = 'file'; i.accept = '.json,application/json'; i.onchange = () => res(i.files?.[0] || null); i.click(); });
  if (!f) return;
  try {
    const st = progressState();
    const tt = adoptTemplate(JSON.parse(await f.text()), st.template);
    st.template = tt; persist(); refresh();
    toast(tn('Şablon yüklendi: {n} kesinti, {n2} endeks terimi', tt.deductions.length, { n2: tt.esc.terms.length }));
  } catch (err) { toast(t('Şablon okunamadı: {message}', { message: err.message }), true); }
}

// ---------------- elektrik raporu bölümü ----------------
registerReportSection((D, ctx = {}) => {
  const H = getHost();
  const raw = H?.project?.()?.ext?.[PROGRESS_KEY];
  if (!raw?.report || ctx.meta?.noPayments) return; // noPayments: PROJEPAKET
  const st = normalizeProgress(raw);
  if (!st.contract.items.length) return;
  const res = computeAll(st);
  writeProgressSection(D, st, res, periodIndex(st), { level: 2, full: false });
});

// ---------------- rapor motoru (.vform) veri kaynağı ----------------
registerReportSource('progress', {
  label: t('Hak ediş (seçili dönem kalemleri)'),
  fields: [{ key: 'no', label: t('Sıra') }, { key: 'poz', label: t('Poz') }, { key: 'desc', label: t('Tanım') }, { key: 'unit', label: t('Birim') }, { key: 'contractQty', label: t('Sözleşme miktarı') },
    { key: 'price', label: t('Birim fiyat') }, { key: 'prev', label: t('Önceki') }, { key: 'now', label: t('Bu dönem') }, { key: 'cum', label: t('Kümülatif') }, { key: 'amountNow', label: t('Bu dönem tutar') }, { key: 'amountCum', label: t('Kümülatif tutar') }],
  rows: (ctx = {}) => {
    const raw = (ctx.project || getHost()?.project?.())?.ext?.[PROGRESS_KEY];
    if (!raw) return [];
    const st = normalizeProgress(raw);
    const res = computeAll(st);
    const P = res.q[periodIndex(st)];
    if (!P) return [];
    return printedRows(st.contract, P).map(({ x }) => { const v = x.it; return { no: v.no, poz: v.poz, desc: v.desc, unit: unitLabel(v.unit), contractQty: v.qty, price: v.price, prev: x.prev, now: x.now, cum: x.cum, amountNow: x.amtNow, amountCum: x.amtCum }; });
  },
  note: t('HAKEDIS sekmesinde seçili dönem'),
});
