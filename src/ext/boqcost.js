// Canlı metraj + maliyet (keşif): "Maliyet" sekmesi, fiyat listesi yükleme, poz eşleme, CSV ve elektrik raporu bölümü.
// Saf mantık: src/boqcost.js (miktar/eşleme/maliyet), src/prices.js (CSV fiyat listesi) · Belge: docs/features/boqcost.md
//   BOQCOST, MALIYET, KESIFMALIYET     Maliyet sekmesini açar
//   PRICELIST, FIYATLISTESI            fiyat listesi (CSV) yükler
//   COSTMATCH, MALIYETESLE             eşlenmemiş kalemleri pozlarla otomatik eşler
//   COSTEXPORT, MALIYETCSV             maliyet tablosunu CSV (Excel) olarak kaydeder
//   COSTXLSX, MALIYETXLSX              formüllü Excel · COSTPDF, MALIYETPDF: PDF · COSTWORD, MALIYETWORD: Word (src/costreport.js)
// Eşlemeler ve fiyat listeleri proje verisinde saklanır (project.ext.boqcost → .vcad ve tarayıcı).
import { registerCommand, registerAction, registerMenuItem, registerTab, registerReportSection, registerExportItem, registerInit, extData, getHost, onActiveDoc } from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { defaultState, normalizeState, costQuantities, computeCost, autoMatch, resolvePrice, costCsv, CATS, UNASSIGNED, STATUS_TEXT, COST_NOTES, DEFAULT_LINEAR_RULES, replaceList, raiseList, changeCurrency, priceConflicts, useList, conflictSig } from '../boqcost.js';
import { parsePriceList, priceListCsv, decodeBytes, TEMPLATE_CSV, EXAMPLE_CSV, currencyCode, unitLabel, newListId } from '../prices.js';
import { t, tn, getLang, numLocale, tOut, N_, tc } from '../i18n.js';
import { girilen } from '../karar.js';
import { tData, matchesShown } from '../i18n-data.js';
import { itemText, unitText } from '../symtext.js';
import { dateOut, todayIso } from '../i18nout.js';
import { costSection, costDocument, costXlsx } from '../costreport.js';
import { DocxDoc, DOCX_MIME } from '../docx.js';
import { XLSX_MIME } from '../xlsx.js';

const KEY = 'boqcost';
// Gösterim yardımcıları: satır anahtarı, eşleme, CSV ve rapor Türkçe kaynak metni kullanır; yalnız sekmedeki yazı çevrilir
const EXTRA_CAT = N_('Ek kalemler');
const unitShown = (u) => unitText(unitLabel(u));
const catShown = (c) => (CATS.includes(c) ? t(c) : c);
const panelShown = (p) => (p === UNASSIGNED ? t(UNASSIGNED) : p);
/** Kalemin adı: elle eklenen (kullanıcı) kalem aynen, çizim / cetvel kalemi arayüz dilinde */
const itemShown = (L, st) => (st.extra.some((x) => x.item === L.item && (x.cat || EXTRA_CAT) === L.cat) ? L.item : itemText(L.item));
/** Gösterilen metni saklanan Türkçe karşılığına çevirir (alan değiştirilmeden bırakıldıysa) */
const toStored = (shown, sources, show) => sources.find((s) => show(s) === shown) ?? shown;
let fallback = null;

/** Proje kapsamlı durum (proje yoksa oturumluk) */
export function costState() {
  const H = getHost();
  if (!H?.project?.()) return (fallback ||= defaultState());
  return normalizeState(extData(KEY, defaultState()));
}
registerExtBlank(KEY, costState);
let saveTimer = 0;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };

/** Oturumluk arayüz durumu */
const UI = { open: new Set(), filter: '', view: null, last: null, sig: '', moved: null }; // moved: son kaldırılan listenin fiyatı değişen kalemleri

const money = (v, cur, loc = getLang(), max = 2) => `${(+v || 0).toLocaleString(numLocale(loc), { minimumFractionDigits: 2, maximumFractionDigits: max })} ${cur}`;
const qtyF = (v, loc = getLang(), max = 2) => (+v || 0).toLocaleString(numLocale(loc), { maximumFractionDigits: max });

/** Güncel miktar + maliyet (model uzayı çizimi ve pano projesi) */
export function compute() {
  const H = getHost();
  const st = costState();
  const P = H?.project?.() || { list: [] };
  const q = costQuantities(P.list || [], H?.modelDoc || null, P.source || null, { nested: st.nested, linear: st.linear, linearRules: st.linearRules, extra: st.extra });
  const cost = computeCost(q.rows, st, q);
  UI.last = { q, cost, st };
  return UI.last;
}

// ---------------- kayıtlar ----------------
registerCommand(['BOQCOST', 'MALIYET', 'KESIFMALIYET', 'COSTSCHEDULE'], 'boqcost');
registerCommand(['PRICELIST', 'FIYATLISTESI', 'BIRIMFIYAT'], 'pricelist');
registerCommand(['COSTMATCH', 'MALIYETESLE'], 'costmatch');
registerCommand(['COSTEXPORT', 'MALIYETCSV'], 'costexport');
registerCommand(['COSTXLSX', 'MALIYETXLSX', 'KESIFXLSX'], 'costxlsx');
registerCommand(['COSTPDF', 'MALIYETPDF', 'KESIFPDF'], 'costpdf');
registerCommand(['COSTWORD', 'MALIYETWORD', 'KESIFWORD'], 'costword');
registerAction('boqcost', () => showTab());
registerAction('pricelist', () => loadListFile());
registerAction('costmatch', (ed) => { const n = runAutoMatch(false); ed.app.message?.(t('MALIYETESLE: {n} kalem eşlendi', { n })); refresh(); });
registerAction('costexport', () => exportCsv());
for (const k of ['xlsx', 'pdf', 'docx']) registerAction(k === 'docx' ? 'costword' : `cost${k}`, () => exportDoc(k));
registerMenuItem({ label: t('Keşif / maliyet (birim fiyat) — MALIYET'), kbd: 'MALIYET', run: () => showTab() });
registerExportItem({ label: t('Keşif / maliyet tablosu (CSV)…'), kbd: 'MALIYETCSV', run: () => exportCsv() });
registerExportItem({ label: t('Keşif / maliyet (formüllü XLSX)…'), kbd: 'MALIYETXLSX', run: () => exportDoc('xlsx') });
registerExportItem({ label: t('Keşif / maliyet (PDF)…'), kbd: 'MALIYETPDF', run: () => exportDoc('pdf') });
registerExportItem({ label: t('Keşif / maliyet (Word)…'), kbd: 'MALIYETWORD', run: () => exportDoc('docx') });
registerTab({ key: KEY, label: t('Maliyet'), render: (el) => render(el) });

function showTab() {
  const b = typeof document !== 'undefined' && document.querySelector(`.tab[data-tab="x-${KEY}"]`);
  if (b) b.click(); else if (panelEl) render(panelEl);
}

function runAutoMatch(overwrite) {
  const st = costState();
  if (!st.lists.length) { getHost()?.toast(t('Önce bir fiyat listesi yükleyin (PRICELIST / FIYATLISTESI)'), true); return 0; }
  const { q } = compute();
  const r = autoMatch(q.rows, st.lists, st.map, { overwrite });
  st.map = r.map;
  persist();
  return r.matched.length;
}

/** CSV kaydı: yazılamayan dosya (Excel'de açık, disk dolu…) hata olarak bildirilir */
async function saveCsv(name, text, label) {
  const H = getHost();
  try { await H.saveBlob(name, text, 'text/csv', [{ name: label, extensions: ['csv'] }]); }
  catch (err) { H.toast(t('Dosya kaydedilemedi: {msg}', { msg: err.message }), true); }
}

async function exportCsv() {
  const H = getHost();
  const { cost } = compute();
  if (!cost.lines.length) { H.toast(t('Metraj kalemi yok (pano cetveli ya da çizimde blok yok)'), true); return; }
  const name = (H.app?.fileName || 'proje').replace(/\.[^.]+$/, '');
  const date = dateOut(H.project?.()?.meta?.date || todayIso());
  await saveCsv(`${name}_maliyet.csv`, costCsv(cost, { title: tOut('{name} — keşif / maliyet özeti ({v})', { name, v: date }), notes: COST_NOTES }), 'CSV (Excel)');
}

/** Keşif belgesi: 'xlsx' (formüllü) | 'pdf' | 'docx' */
async function exportDoc(kind) {
  const H = getHost();
  const { cost, st } = compute();
  if (!cost.lines.length) { H.toast(t('Metraj kalemi yok (pano cetveli ya da çizimde blok yok)'), true); return; }
  const name = (H.app?.fileName || 'proje').replace(/\.[^.]+$/, ''), meta = H.project?.()?.meta || {};
  const o = { project: meta.project || name, date: meta.date || todayIso(), author: meta.author || '' };
  try {
    const [data, mime, label] = kind === 'xlsx' ? [costXlsx(cost, st, { title: `${o.project} — ${tOut('Keşif ve maliyet özeti')}` }), XLSX_MIME, t('Excel çalışma kitabı')]
      : [await costDocument(cost, st, { ...o, Doc: kind === 'docx' ? DocxDoc : undefined }), kind === 'docx' ? DOCX_MIME : 'application/pdf', kind === 'docx' ? t('Word belgesi') : 'PDF'];
    await H.saveBlob(`${name}_maliyet.${kind}`, new Blob([data], { type: mime }), mime, [{ name: label, extensions: [kind] }]);
  } catch (err) { H.toast(t('Rapor oluşturulamadı: {msg}', { msg: err.message }), true); }
}

// ---------------- fiyat listesi ----------------
function pickFile() {
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = '.csv,.xlsx,.xlsm,.pdf,.txt,.tsv,text/csv,text/plain';
    i.onchange = () => res(i.files?.[0] || null);
    i.click();
  });
}

async function loadListFile() {
  const H = getHost();
  const f = await pickFile();
  if (!f) return;
  if (/\.(xls[xm]|pdf)$/i.test(f.name)) { try { await (await import('./budget.js')).priceImportFlow({ name: f.name, data: await f.arrayBuffer() }); } catch (err) { H.toast(t('Dosya okunamadı: {message}', { message: err.message }), true); } return; } // sütun eşleme penceresi (FIYATAL)
  if (/\.xls$/i.test(f.name)) { H.toast(t('Eski .xls biçimi okunmaz: Excel\'de .xlsx ya da CSV UTF-8 olarak kaydedip yükleyin'), true); return; }
  let text;
  try { text = decodeBytes(new Uint8Array(await f.arrayBuffer())); } catch (err) { H.toast(t('Dosya okunamadı: {message}', { message: err.message }), true); return; }
  addList(text, f.name.replace(/\.[^.]+$/, ''), f.name);
}

/** Metinden liste ekler; aynı adlı liste varsa yerine koyar (eşlemeler poz numarasıyla korunur) */
export function addList(text, name, source = '') {
  const H = getHost();
  const st = costState();
  const r = parsePriceList(text, { name, currency: st.currency, source });
  if (r.errors.length) { report(t('"{name}" yüklenemedi', { name }), r.errors, r.warnings, true); return null; }
  const old = st.lists.findIndex((l) => l.name === r.list.name);
  let dropped = [];
  if (old >= 0) dropped = replaceList(st, old, r.list); else st.lists.push(r.list);
  // yeni para birimleri: kur alanı açılır (boş → "kur yok")
  for (const it of r.list.items) if (it.currency && it.currency !== st.currency && !(it.currency in st.rates)) st.rates[it.currency] = '';
  persist();
  const n = runAutoMatch(false);
  const lost = lostNote(dropped);
  if (lost) r.warnings.unshift(lost);
  const msg = t('"{name}": {length} poz {v}; {n} kalem otomatik eşlendi', { name: r.list.name, length: r.list.items.length, v: old >= 0 ? t('güncellendi') : t('yüklendi'), n });
  const rep = r.warnings.length ? report(msg, [], r.warnings, false) : null;
  if (!r.warnings.length) H?.toast(msg);
  refresh();
  Promise.resolve(rep).then(() => priceChoice(r.list.id)).catch((err) => H?.toast?.(err.message, true));
  return r.list;
}

/** Yenilenen listede satırı bulunamadığı için eşlemesi kaldırılan ve otomatik de eşlenemeyen kalemlerin uyarısı */
export function lostNote(keys) {
  const n = keys.filter((k) => !costState().map[k]?.poz).length;
  return n ? tn('{n} kalemin eşlemesi kaldırıldı: listede poz numarası yok ve malzemenin satırı yeni dosyada bulunamadı. Pozunu yeniden seçin.', n) : '';
}

const priceShown = (it, l) => (it.price == null ? t('fiyat yok') : `${money(it.price, it.currency || l?.currency || '', getLang(), 6)}${it.unit ? '/' + unitShown(it.unit) : ''}`);
/** Bir listenin farkları kullanıcıya gösterilip "kalsın" denmiş mi (fiyat değişirse yeniden sorulur) */
const seen = (st, id, list) => st.priceSeen?.[id] === conflictSig(list);
function markSeen(ids) {
  const { cost, st } = compute();
  st.priceSeen = { ...(st.priceSeen || {}), ...Object.fromEntries(ids.map((id) => [id, conflictSig(priceConflicts(cost.lines, st.lists, id))])) };
}
const linePrice = (L) => priceShown({ price: L.unitPrice, currency: L.currency, unit: L.priceUnit });
const costSig = (L) => [linePrice(L), L.amount, L.wasteAmount, L.labor].join('|');
const costText = (L) => t('tutar {a}, fire {w}, işçilik {l}', { a: money(L.amount, L.cur), w: money(L.wasteAmount, L.cur), l: money(L.labor, L.cur) });
/** Liste kaldırılırsa fiyatı ya da tutarı (fire, işçilik payı) değişecek kalemler ve yeni ara toplam (proje değişmez): {moved: kalem anahtarı → [eski, yeni, yeni imza], other: birim fiyatı aynı kalanların sayısı, from, to} */
export function withoutList(id) {
  const { q, cost, st } = compute(), next = computeCost(q.rows, { ...st, lists: st.lists.filter((l) => l.id !== id) }, q), at = new Map(next.lines.map((L) => [L.key, L])), moved = new Map();
  let other = 0;
  for (const L of cost.lines) {
    const N = at.get(L.key);
    if (!N || (L.unitPrice == null && N.unitPrice == null) || costSig(L) === costSig(N)) continue;
    const same = linePrice(L) === linePrice(N), say = (x) => (same ? costText({ ...x, cur: st.currency }) : linePrice(x));
    if (same) other++;
    moved.set(L.key, [say(L), say(N), costSig(N), same]);
  }
  return { moved, other, from: money(cost.subtotal, st.currency), to: money(next.subtotal, st.currency) };
}
const listNames = (list) => [...new Set(list.map((c) => c.usedList?.name || ''))].filter(Boolean).map((n) => `"${n}"`).join(', ');

/**
 * Yüklenen (ya da sekmede seçilen) listede, keşifte kullanılan pozların fiyatı farklıysa gösterir ve tek adımda geçiş önerir.
 * Dondurulmuş sözleşme kendi fiyatlarını taşır (project.ext.progress): burada değişmez.
 * @returns {Promise<number>} yeni listeye geçen kalem sayısı
 */
export async function priceChoice(id) {
  const H = getHost(), { q, cost, st } = compute();
  const list = st.lists.find((l) => l.id === id), diff = priceConflicts(cost.lines, st.lists, id);
  if (!list || !diff.length) return 0;
  const lead = tn('Keşifte kullanılan {n} pozun fiyatı "{name}" listesinde farklı. Şu anda geçerli liste: {used}.', diff.length, { name: list.name, used: listNames(diff) });
  if (!H?.openDlg) { H?.toast?.(lead, true); return 0; }
  const { h } = H;
  const n = await H.openDlg((f, resolve, close) => {
    const pick = new Set(diff.filter((c) => c.same).map((c) => c.key));
    const tot = h('p', {}), go = h('button', { class: 'btn primary', type: 'button', onclick: () => {
      useList(st, id, diff, pick);
      markSeen([id, ...diff.map((c) => c.usedList.id)]); // eski listeyle fark ve işareti kaldırılan pozlar artık bilinen farktır
      persist(); resolve(pick.size); close();
    } }, t('Yeni fiyatlara geç'));
    const draw = () => {
      const st2 = JSON.parse(JSON.stringify(st));
      useList(st2, id, diff, pick);
      tot.textContent = t('Ara toplam: {from} → {to}', { from: money(cost.subtotal, st.currency), to: money(computeCost(q.rows, st2, q).subtotal, st.currency) });
      go.disabled = !pick.size;
    };
    const both = (c) => (c.used.desc === c.other.desc ? c.used.desc : `${c.used.desc || '—'} → ${c.other.desc || '—'}`);
    f.append(h('h2', {}, t('Fiyatı farklı pozlar')), h('p', {}, lead),
      h('div', { style: 'max-height:40vh;overflow:auto' }, h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, t('Poz')), h('th', {}, t('Tanım')), h('th', {}, t('Geçerli fiyat')), h('th', {}, list.name))),
        h('tbody', {}, ...diff.map((c) => h('tr', {},
          h('td', {}, h('input', { type: 'checkbox', checked: pick.has(c.key), title: c.poz, onchange: (e) => { if (e.target.checked) pick.add(c.key); else pick.delete(c.key); draw(); } })),
          h('td', {}, c.poz), h('td', {}, both(c), c.same ? null : h('div', { class: 'bad' }, t('Tanımı ya da birimi farklı: başka malzeme olabilir'))),
          h('td', { class: 'n' }, priceShown(c.used, c.usedList)), h('td', { class: 'n' }, priceShown(c.other, list))))))),
      tot,
      H.project?.()?.ext?.progress?.contract?.items?.length ? h('p', { class: 'note' }, t('Dondurulmuş sözleşmenin ve hak edişlerin fiyatları değişmez.')) : '',
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { markSeen([id]); persist(); resolve(0); close(); } }, t('Şimdiki fiyatlar kalsın')), go));
    draw();
  });
  if (n) H.toast(tn('{n} kalem "{name}" listesinin fiyatına geçti', n, { name: list.name }));
  refresh();
  return n || 0;
}

function report(title, errors, warnings, bad) {
  const H = getHost();
  if (!H?.openDlg) return;
  const { h } = H;
  return H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, title),
      ...errors.map((tv) => h('p', { style: 'color:var(--danger)' }, tv)),
      warnings.length ? h('div', { style: 'max-height:40vh;overflow:auto' }, ...warnings.slice(0, 200).map((tv) => h('div', { class: 'note', style: 'margin-top:2px' }, tv)), warnings.length > 200 ? h('div', { class: 'note' }, t('… {v} uyarı daha', { v: warnings.length - 200 })) : null) : '',
      h('div', { class: 'actions' }, h('button', { class: bad ? 'btn' : 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Tamam'))));
  });
}

function loadExample() {
  const st = costState();
  const l = addList(EXAMPLE_CSV, tOut('KURGUSAL ÖRNEK (gerçek fiyat değil)'), tOut('VoltCAD örnek'));
  if (l && (st.rates.XTS === '' || st.rates.XTS == null)) { st.rates.XTS = 1; persist(); refresh(); }
}

// ---------------- canlı güncelleme ----------------
let panelEl = null, timer = 0, poll = 0;
const visible = () => panelEl && panelEl.isConnected && !panelEl.classList.contains('hidden');
function schedule(delay = 400) {
  clearTimeout(timer);
  timer = setTimeout(() => { if (visible()) { try { render(panelEl); } catch (err) { console.warn('Maliyet sekmesi', err); } } }, delay);
}
function refresh() { if (visible()) schedule(0); }
/** MALIYET sekmesi açıksa yeniden çizer (başka eklentiler listeyi / eşlemeyi değiştirdiğinde: FIYATAL) */
export { refresh as refreshCostView };
/** Pano projesi değişimi belge olayı üretmez: sekme açıkken özet imzası karşılaştırılır */
function projectSig() {
  const P = getHost()?.project?.();
  try { return JSON.stringify([P?.list, P?.source]); } catch { return ''; }
}

registerInit((H) => {
  if (typeof window === 'undefined' || !H?.modelDoc?.on) return;
  onActiveDoc((k) => { if (k === 'change' || k === 'load') schedule(k === 'load' ? 50 : 400); }, H);
  clearInterval(poll);
  poll = setInterval(() => {
    if (!visible()) return;
    const s = projectSig();
    if (s !== UI.sig) { UI.sig = s; schedule(0); }
  }, 1500);
});

// ---------------- sekme ----------------
function render(el) {
  panelEl = el;
  const H = getHost();
  if (!H) return;
  const { h } = H;
  const keepScroll = el.scrollTop;
  const { q, cost, st } = compute();
  UI.sig = projectSig();
  const cur = st.currency;
  const btn = (label, title, onclick, cls = 'btn small') => h('button', { class: cls, type: 'button', title, onclick }, label);
  const set = (fn) => { fn(); persist(); render(el); };

  // özet
  const c = cost.counts;
  const sum = h('div', { class: 'result', style: 'margin-top:0' },
    h('div', {}, t('Ara toplam (fire dahil): '), h('b', {}, money(cost.subtotal, cur))),
    h('div', { class: 'muted' }, t('  içinde fire payı {waste} · işçilik {labor}', { waste: money(cost.waste, cur), labor: money(cost.labor, cur) })),
    cost.vatOn ? h('div', {}, t('KDV %{vatPct}: {vat}', { vatPct: qtyF(cost.vatPct), vat: money(cost.vat, cur) })) : h('div', { class: 'muted' }, t('KDV hariç')),
    h('div', {}, t('Genel toplam: '), h('b', { class: 'ok' }, money(cost.total, cur))),
    ...Object.entries(cost.unconverted).map(([k, v]) => h('div', { class: 'bad' }, t('Kuru girilmeyen: {v} (toplama katılmadı)', { v: money(v, k) }))),
    h('div', { class: 'muted', style: 'margin-top:4px' }, t('{rows} kalem: {mapped} eşlendi, {unmapped} eşlenmedi{v}{v2}', { rows: c.rows, mapped: c.mapped, unmapped: c.unmapped, v: c.problems ? t(', {problems} sorunlu', { problems: c.problems }) : '', v2: c.skipped ? t(', {skipped} hariç', { skipped: c.skipped }) : '' })));

  const tools = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin:6px 0' },
    btn(t('Fiyat listesi yükle…'), t('CSV, XLSX ya da PDF fiyat listesi (PRICELIST / FIYATLISTESI)'), () => loadListFile(), 'btn small primary'),
    btn(t('Otomatik eşle'), t('Eşlenmemiş kalemler için poz önerisi (elle yapılan eşlemeler korunur)'), () => { const n = runAutoMatch(false); H.toast(t('{n} kalem eşlendi', { n })); render(el); }),
    btn('CSV', t('Maliyet tablosu → CSV (Excel) — MALIYETCSV'), () => exportCsv()),
    btn('XLSX', t('Formüllü Excel — {cmd}', { cmd: 'MALIYETXLSX' }), () => exportDoc('xlsx')),
    btn('PDF', 'MALIYETPDF', () => exportDoc('pdf')),
    btn('Word', 'MALIYETWORD', () => exportDoc('docx')),
    h('label', { class: 'chk', title: t('Elektrik hesap raporuna (RAPOR) "Keşif ve maliyet özeti" bölümü ekler') },
      h('input', { type: 'checkbox', checked: !!st.report, onchange: (e) => set(() => { st.report = e.target.checked; }) }), t('Rapora ekle')));

  // aynı numaralı pozun başka listede farklı fiyatı: hangi liste geçerli, tek adımda geçiş
  const diffs = st.lists.length > 1 ? priceConflicts(cost.lines, st.lists) : [], fresh = new Map();
  const diffBox = st.lists.map((l) => [l, diffs.filter((c) => c.otherList === l)]).filter(([, d]) => d.length).map(([l, d]) => {
    const ok = seen(st, l.id, d);
    if (!ok) for (const c of d) fresh.set(c.key, t('"{name}" listesinde fiyatı farklı: {price}', { name: l.name, price: priceShown(c.other, l) }));
    return h('div', { class: 'row', style: 'gap:6px;align-items:center;flex-wrap:wrap;margin:4px 0', 'data-price-diff': l.id },
      h('span', { class: ok ? 'muted' : 'bad', style: 'flex:1;min-width:160px' }, tn('Keşifte kullanılan {n} pozun fiyatı "{name}" listesinde farklı. Şu anda geçerli liste: {used}.', d.length, { name: l.name, used: listNames(d) })),
      btn(t('Karşılaştır…'), '', () => priceChoice(l.id)));
  });

  // görünüm
  const view = st.view || 'cat';
  const viewSel = h('div', { class: 'row', style: 'gap:4px;align-items:center;flex-wrap:wrap' },
    ...[['cat', t('Kategori')], ['panel', t('Pano')], ['todo', t('Eşlenmeyen / sorunlu')]].map(([k, l]) => btn(l, '', () => set(() => { st.view = k; }), view === k ? 'btn small primary' : 'btn small')),
    h('input', { value: UI.filter, placeholder: t('Süz…'), style: 'flex:1;min-width:80px', oninput: (e) => { UI.filter = e.target.value; drawTable(); } }));

  // poz önerileri (datalist)
  const dl = h('datalist', { id: 'boqcost-poz' });
  for (const l of st.lists) for (const it of l.items) dl.append(h('option', { value: it.poz }, `${it.desc} — ${it.price == null ? t('fiyat yok') : money(it.price, it.currency)}/${unitShown(it.unit) || '?'}${st.lists.length > 1 ? ` [${l.name}]` : ''}`));

  // liste kaldırılınca fiyatı değişen kalem: liste geri gelirse (geri al) ya da fiyat yeniden değişirse işaret kalkar
  const mv = UI.moved && UI.moved.doc === H.modelDoc && !st.lists.some((l) => l.id === UI.moved.id) ? UI.moved.map : null;
  const movedOf = (L) => { const m = mv?.get(L.key); return m && m[2] === costSig(L) ? m : null; };
  const tableBox = h('div');
  function rowEl(L) {
    const open = UI.open.has(L.key);
    const amt = L.status === 'ok' || L.status === 'warn' ? money(L.amount, cur) : L.amountForeign != null ? money(L.amountForeign, L.currency) : '';
    const bad = L.status === 'warn' || L.otherList || fresh.has(L.key); // toplama girer ama denetlenmeli
    const flag = L.status === 'ok' && !bad ? '' : L.status === 'skip' ? '—' : L.status === 'unmapped' ? '○' : '⚠';
    const tr = h('tr', { title: [L.poz ? `${L.poz}: ${L.pozDesc}` : STATUS_TEXT[L.status] && t(STATUS_TEXT[L.status]), ...L.warnings, fresh.get(L.key)].filter(Boolean).join('\n'), onclick: () => { if (open) UI.open.delete(L.key); else UI.open.add(L.key); drawTable(); } },
      h('td', {}, h('span', { style: L.status === 'ok' && !bad ? '' : L.status === 'unmapped' || L.status === 'skip' ? 'opacity:max(.65, var(--dim-min))' : 'color:var(--danger)' }, `${flag ? flag + ' ' : ''}${itemShown(L, st)}`),
        L.poz ? h('div', { class: 'muted', style: 'font-size:11px' }, `${L.poz}${L.ref?.auto ? t(' (oto)') : ''}${L.wastePct ? t(' · fire %{wastePct}', { wastePct: qtyF(L.wastePct) }) : ''}`) : null,
        movedOf(L) ? h('div', { class: 'bad', style: 'font-size:11px', 'data-moved': L.key }, t(movedOf(L)[3] ? N_('Tutarı değişti: {from} → {to}') : N_('Fiyatı değişti: {from} → {to}'), { from: movedOf(L)[0], to: movedOf(L)[1] })) : null),
      h('td', { class: 'n' }, `${qtyF(L.qty)} ${unitShown(L.unit)}`),
      h('td', { class: 'n' }, amt));
    if (!open) return [tr];
    return [tr, h('tr', {}, h('td', { colspan: '3', style: 'cursor:default' }, editor(L)))];
  }
  function editor(L) {
    const m = L.ref || {}, unmap = () => { if (L.from && st.map[L.from]) st.map[L.key] = {}; else delete st.map[L.key]; }; // boş kayıt: eski satırın eşlemesi geri gelmesin
    const pozIn = h('input', { list: 'boqcost-poz', value: m.poz || '', placeholder: t('poz no'), style: 'width:100%',
      onchange: (e) => set(() => { const v = e.target.value.trim(); if (!v) unmap(); else { const hit = resolvePrice(st.lists, { poz: v }); st.map[L.key] = { ...m, poz: hit ? hit.item.poz : v, list: hit?.list.id, auto: false, skip: false }; } }) });
    const wasteIn = h('input', { type: 'number', min: '0', max: '100', step: 'any', value: m.waste ?? '', placeholder: L.item_?.waste != null ? t('poz: {waste}', { waste: qtyF(L.item_.waste) }) : st.catWaste[L.cat] != null && st.catWaste[L.cat] !== '' ? t('kategori: {v}', { v: qtyF(st.catWaste[L.cat]) }) : '0',
      onchange: (e) => set(() => { const v = e.target.value; st.map[L.key] = { ...m }; if (v === '') delete st.map[L.key].waste; else st.map[L.key].waste = Math.min(100, Math.max(0, +v)); }) });
    const panels = Object.entries(L.byPanel || {}).map(([p, v]) => `${panelShown(p)}: ${qtyF(v)}${L.byPanelAmount?.[p] != null ? ` (${money(L.byPanelAmount[p], cur)})` : ''}`).join(' · ');
    return h('div', { class: 'prop-grid', style: 'padding:4px 0', onclick: (e) => e.stopPropagation() },
      h('label', {}, t('Poz')), pozIn,
      h('label', {}, t('Fire %')), wasteIn,
      L.poz ? h('label', {}, t('Birim fiyat')) : null,
      L.poz ? h('div', { class: 'ro' }, t('{v} / {v2}{v3} · işçilik %{laborPct} · {listName}', { v: L.unitPrice == null ? '—' : money(L.unitPrice, L.currency), v2: unitShown(L.priceUnit) || '?', v3: L.rate != null && L.currency !== cur ? ` × ${qtyF(L.rate)}` : '', laborPct: qtyF(L.laborPct), listName: L.listName })) : null,
      L.poz ? h('label', {}, t('Miktar (fire)')) : null,
      L.poz ? h('div', { class: 'ro' }, `${qtyF(L.qtyGross)} ${unitShown(L.unit)}${L.factor !== 1 && L.factor != null ? ` → ×${L.factor} ${unitShown(L.priceUnit)}` : ''}`) : null,
      h('label', {}, t('Panolar')), h('div', { class: 'ro' }, panels || '—'),
      L.note ? h('label', {}, t('Not')) : null, L.note ? h('div', { class: 'ro' }, L.note) : null,
      ...L.warnings.map((w) => h('div', { style: 'grid-column:1/-1;color:var(--danger);font-size:11px' }, w)),
      h('div', { style: 'grid-column:1/-1;display:flex;gap:4px;flex-wrap:wrap' },
        h('label', { class: 'chk', title: t('Kalem maliyete girmez (ör. antet bloğu)') }, h('input', { type: 'checkbox', checked: !!m.skip, onchange: (e) => set(() => { st.map[L.key] = { ...m, skip: e.target.checked }; }) }), t('Hariç tut')),
        m.poz || m.skip || m.waste != null ? btn(t('Eşlemeyi kaldır'), '', () => set(unmap)) : null));
  }
  function drawTable() {
    const match = (L) => matchesShown(UI.filter.trim(), `${L.cat} ${L.item} ${L.poz || ''} ${L.pozDesc || ''}`, `${catShown(L.cat)} ${itemShown(L, st)} ${L.poz || ''} ${L.pozDesc || ''}`);
    const body = h('tbody');
    const head = (tv, extra = '') => body.append(h('tr', {}, h('th', { colspan: '3', style: 'text-align:left' }, tv, extra ? h('span', { class: 'muted', style: 'float:right;font-weight:400' }, extra) : null)));
    const lines = cost.lines.filter(match);
    if (view === 'panel') {
      const panelNames = [...new Set(lines.flatMap((L) => Object.keys(L.byPanel || {})))].sort((a, b) => (a === UNASSIGNED) - (b === UNASSIGNED) || a.localeCompare(b, 'tr', { numeric: true }));
      for (const p of panelNames) {
        const tot = cost.byPanel.find((x) => x.panel === p);
        head(panelShown(p), tot ? money(tot.amount, cur) : '');
        for (const L of lines.filter((x) => x.byPanel?.[p])) {
          const share = { ...L, qty: L.byPanel[p], amount: L.byPanelAmount?.[p] ?? 0, amountForeign: L.amountForeign != null && L.qty ? L.amountForeign * L.byPanel[p] / L.qty : null };
          body.append(...rowEl(share));
        }
      }
    } else {
      const list = view === 'todo' ? lines.filter((L) => (L.status !== 'ok' || L.otherList || fresh.has(L.key)) && L.status !== 'skip') : lines;
      const cats = [...new Set(list.map((L) => L.cat))];
      for (const k of cats) {
        const tot = cost.byCat.find((x) => x.cat === k);
        head(catShown(k), tot ? money(tot.amount, cur) : '');
        for (const L of list.filter((x) => x.cat === k)) body.append(...rowEl(L));
      }
      if (!list.length) body.append(h('tr', {}, h('td', { colspan: '3', class: 'muted' }, view === 'todo' ? t('Eşlenmemiş ya da sorunlu kalem yok') : t('Metraj kalemi yok — pano cetveli (PANO) oluşturun ya da çizime sembol ekleyin'))));
    }
    tableBox.replaceChildren(h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, t('Kalem / poz')), h('th', {}, t('Miktar')), h('th', {}, t('Tutar')))), body));
  }
  drawTable();

  // fiyat listeleri
  const lists = h('details', { open: !st.lists.length },
    h('summary', { class: 'muted', style: 'cursor:pointer' }, t('Fiyat listeleri ({length})', { length: st.lists.length })),
    ...st.lists.map((l, i) => h('div', { class: 'row', style: 'gap:4px;align-items:center;margin-top:4px;flex-wrap:wrap' },
      h('span', { style: 'flex:1;min-width:120px', title: `${l.source || ''} ${l.date || ''}` }, `${i + 1}. ${l.name}`, h('span', { class: 'muted' }, t(' — {length} poz', { length: l.items.length }))),
      i > 0 ? btn('↑', t('Öncelik: aynı poz birden çok listede varsa üstteki kullanılır'), () => set(() => { const over = st.lists[i - 1].id; raiseList(st, i); markSeen([l.id, over]); })) : null,
      btn('CSV', t('Listeyi şablon biçiminde kaydet'), () => saveCsv(`${l.name}.csv`, priceListCsv(l), 'CSV')),
      btn(t('Kaldır'), t('Listeyi projeden kaldırır (eşlemeler korunur; poz bulunamazsa uyarı verilir)'), async () => {
        const W = withoutList(l.id), ask = [t('"{name}" listesi projeden kaldırılsın mı? Eşlemeler korunur.', { name: l.name }), W.moved.size ? `${W.moved.size > W.other ? `${t('Fiyatı değişecek kalem: {n}.', { n: W.moved.size - W.other })} ` : ''}${W.other ? `${t('Fire ya da işçilik payı değişecek kalem: {n}.', { n: W.other })} ` : ''}${t('Ara toplam: {from} → {to}', W)}` : t('Keşifteki fiyatlar değişmez.')].join(' ');
        if (H.confirm && !(await H.confirm(t('Fiyat listesini kaldır'), ask, t('Kaldır')))) return;
        UI.moved = { id: l.id, doc: H.modelDoc, map: W.moved };
        set(() => { st.lists = st.lists.filter((x) => x !== l); });
      }, 'btn small danger'))),
    h('div', { class: 'row', style: 'gap:4px;margin-top:6px;flex-wrap:wrap' },
      btn(t('Şablon CSV'), t('Boş fiyat listesi şablonu (Excel ile doldurun)'), () => saveCsv('voltcad_fiyat_sablonu.csv', TEMPLATE_CSV, 'CSV')),
      btn(t('Kurgusal örnek'), t('Biçimi denemek için KURGUSAL örnek liste (gerçek fiyat değildir; para birimi XTS)'), () => loadExample())),
    h('p', { class: 'note' }, t('VoltCAD birim fiyat dağıtmaz. Kendi listenizi (ör. yayımlanmış birim fiyat cetveli ya da tedarikçi teklifi) şablona aktarıp CSV olarak yükleyin. Aynı adlı liste yeniden yüklenince güncellenir.')));

  // ayarlar
  const curs = [...new Set(st.lists.flatMap((l) => l.items.map((it) => it.currency)).filter((x) => x && x !== cur)), ...Object.keys(st.rates).filter((k) => k !== cur)];
  const settings = h('details', {},
    h('summary', { class: 'muted', style: 'cursor:pointer' }, t('Ayarlar (para birimi, KDV, kur, fire)')),
    h('div', { class: 'prop-grid', style: 'margin-top:6px' },
      h('label', {}, t('Para birimi')), h('input', { value: cur, title: t('Toplamların para birimi (ISO 4217: TRY, EUR, USD…)'), onchange: (e) => set(() => changeCurrency(st, currencyCode(e.target.value, cur))) }),
      h('label', {}, t('KDV')), h('div', { class: 'row', style: 'gap:4px;align-items:center' },
        h('input', { type: 'checkbox', checked: !!st.vatOn, onchange: (e) => set(() => { st.vatOn = e.target.checked; }) }),
        h('input', { type: 'number', min: '0', max: '100', step: 'any', value: st.vatPct, style: 'width:70px', title: t('KDV oranı % (proje tarihindeki yürürlükteki oran)'), onchange: (e) => { const v = girilen(e.target, st.vatPct, H.toast); if (v != null) set(() => { st.vatPct = Math.min(100, Math.max(0, v)); }); } }), '%'),
      ...[...new Set(curs)].flatMap((k) => [h('label', {}, `1 ${k} =`), h('div', { class: 'row', style: 'gap:4px;align-items:center' },
        h('input', { type: 'number', min: '0', step: 'any', value: st.rates[k] ?? '', placeholder: t('kur'), style: 'width:100px', onchange: (e) => set(() => { st.rates[k] = e.target.value === '' ? '' : Math.max(0, +e.target.value); }) }), cur)]),
      h('div', { style: 'grid-column:1/-1;font-weight:700;font-size:12px;margin-top:4px' }, t('Kategori varsayılan fire %')),
      ...[...new Set([...CATS.filter((k) => q.rows.some((r) => r.cat === k)), ...q.rows.map((r) => r.cat)])].flatMap((k) => [h('label', {}, catShown(k)),
        h('input', { type: 'number', min: '0', max: '100', step: 'any', value: st.catWaste[k] ?? '', placeholder: '0', title: t('Pozda ya da kalemde fire belirtilmemişse'), onchange: (e) => set(() => { if (e.target.value === '') delete st.catWaste[k]; else st.catWaste[k] = Math.min(100, Math.max(0, +e.target.value)); }) })]),
      h('div', { style: 'grid-column:1/-1;font-weight:700;font-size:12px;margin-top:4px' }, t('Miktar kaynakları')),
      h('label', { class: 'chk', style: 'grid-column:1/-1' }, h('input', { type: 'checkbox', checked: !!st.nested, onchange: (e) => set(() => { st.nested = e.target.checked; }) }), t('İç içe blokları say (COUNT ile aynı model)')),
      h('label', { class: 'chk', style: 'grid-column:1/-1' }, h('input', { type: 'checkbox', checked: !!st.linear, onchange: (e) => set(() => { st.linear = e.target.checked; }) }), t('Kanal / boru boylarını katmandan al')),
      h('label', {}, t('Katman kuralları')),
      h('textarea', { rows: '3', style: 'width:100%;font-family:var(--font-mono);font-size:11px', title: t('Her satır: düzenli ifade => kalem adı (katman adında aranır, Türkçe karakter/büyük-küçük harf duyarsız)'),
        onchange: (e) => set(() => { st.linearRules = e.target.value.split(/\r\n|\r|\n/).map((s) => s.trim()).filter(Boolean).map((s) => { const [p, ...l] = s.split('=>'); return { pattern: p.trim(), label: toStored(l.join('=>').trim() || p.trim(), DEFAULT_LINEAR_RULES.map((r) => r.label), tData) }; }); }) },
      st.linearRules.map((r) => `${r.pattern} => ${tData(r.label)}`).join('\n'))));

  // ek kalemler
  const xin = { cat: h('input', { placeholder: t('kategori'), value: t(EXTRA_CAT), style: 'width:100%' }), item: h('input', { placeholder: t('kalem (ör. Topraklama işçiliği)'), style: 'width:100%' }), unit: h('input', { placeholder: tc('ölçü birimi', 'birim'), value: t('adet'), style: 'width:70px' }), qty: h('input', { type: 'number', step: 'any', min: '0', placeholder: t('miktar'), style: 'width:80px' }), panel: h('input', { placeholder: t('pano (isteğe bağlı)'), style: 'width:100%' }) };
  const extra = h('details', {},
    h('summary', { class: 'muted', style: 'cursor:pointer' }, t('Ek kalemler ({length})', { length: st.extra.length })),
    ...st.extra.map((x) => h('div', { class: 'row', style: 'gap:4px;align-items:center;margin-top:3px' },
      h('span', { style: 'flex:1' }, `${x.item} — ${qtyF(x.qty)} ${unitShown(x.unit)}`, h('span', { class: 'muted' }, ` (${catShown(x.cat)}${x.panel ? ', ' + x.panel : ''})`)),
      btn(t('Sil'), '', () => set(() => { st.extra = st.extra.filter((y) => y !== x); }), 'btn small danger'))),
    h('div', { class: 'prop-grid', style: 'margin-top:6px' }, h('label', {}, t('Kategori')), xin.cat, h('label', {}, t('Kalem')), xin.item, h('label', {}, t('Miktar')), h('div', { class: 'row', style: 'gap:4px' }, xin.qty, xin.unit), h('label', {}, t('Pano')), xin.panel),
    btn(t('Ekle'), t('Çizimde/cetvelde olmayan kalem (işçilik, sarf malzemesi…)'), () => {
      const item = xin.item.value.trim(), qty = +xin.qty.value;
      if (!item || !(qty > 0)) { H.toast(t('Kalem adı ve pozitif miktar girin'), true); return; }
      set(() => { st.extra.push({ id: newListId(), cat: toStored(xin.cat.value.trim() || EXTRA_CAT, CATS, catShown), item, unit: unitLabel(toStored(xin.unit.value.trim(), ['adet', 'takım', 'götürü'], unitText)) || 'adet', qty, panel: xin.panel.value.trim() }); });
    }));

  el.replaceChildren(h('div', { class: 'muted', style: 'font-weight:700;margin-bottom:4px' }, t('Keşif / maliyet (canlı)')), sum, ...diffBox, tools, viewSel, dl, tableBox,
    ...q.issues.map((tv) => h('p', { class: 'note', style: 'color:var(--danger)' }, tv)),
    ...q.notes.map((tv) => h('p', { class: 'note' }, tv)),
    lists, settings, extra, ...COST_NOTES.map((n) => h('p', { class: 'note' }, t(n))));
  el.scrollTop = keepScroll;
}

// ---------------- elektrik raporu bölümü ----------------
registerReportSection((D, ctx = {}) => {
  const H = getHost();
  const st = H?.project?.()?.ext?.[KEY];
  if (!st?.report || ctx.meta?.noPrices) return; // noPrices: PROJEPAKET, keşif bölümü seçilmedi
  normalizeState(st);
  const q = costQuantities(ctx.list || H.project().list || [], H.modelDoc || null, ctx.src ?? H.project().source ?? null, { nested: st.nested, linear: st.linear, linearRules: st.linearRules, extra: st.extra });
  const cost = computeCost(q.rows, st, q);
  costSection(D, cost, st);
});
