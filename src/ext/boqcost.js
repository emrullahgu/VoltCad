// Canlı metraj + maliyet (keşif): "Maliyet" sekmesi, fiyat listesi yükleme, poz eşleme, CSV ve elektrik raporu bölümü.
// Saf mantık: src/boqcost.js (miktar/eşleme/maliyet), src/prices.js (CSV fiyat listesi) · Belge: docs/features/boqcost.md
//   BOQCOST, MALIYET, KESIFMALIYET     Maliyet sekmesini açar
//   PRICELIST, FIYATLISTESI            fiyat listesi (CSV) yükler
//   COSTMATCH, MALIYETESLE             eşlenmemiş kalemleri pozlarla otomatik eşler
//   COSTEXPORT, MALIYETCSV             maliyet tablosunu CSV (Excel) olarak kaydeder
// Eşlemeler ve fiyat listeleri proje verisinde saklanır (project.ext.boqcost → .vcad ve tarayıcı).
import { registerCommand, registerAction, registerMenuItem, registerTab, registerReportSection, registerExportItem, registerInit, extData, getHost } from '../ext-api.js';
import { defaultState, normalizeState, costQuantities, computeCost, autoMatch, resolvePrice, costCsv, CATS, UNASSIGNED, STATUS_TEXT, COST_NOTES } from '../boqcost.js';
import { parsePriceList, priceListCsv, decodeBytes, TEMPLATE_CSV, EXAMPLE_CSV, currencyCode, unitLabel, newListId } from '../prices.js';

const KEY = 'boqcost';
let fallback = null;

/** Proje kapsamlı durum (proje yoksa oturumluk) */
export function costState() {
  const H = getHost();
  if (!H?.project?.()) return (fallback ||= defaultState());
  return normalizeState(extData(KEY, defaultState()));
}
let saveTimer = 0;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };

/** Oturumluk arayüz durumu */
const UI = { open: new Set(), filter: '', view: null, last: null, sig: '' };

const money = (v, cur) => `${(+v || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`;
const qtyF = (v) => (+v || 0).toLocaleString('tr-TR', { maximumFractionDigits: 2 });

/** Güncel miktar + maliyet (model uzayı çizimi ve pano projesi) */
export function compute() {
  const H = getHost();
  const st = costState();
  const P = H?.project?.() || { list: [] };
  const q = costQuantities(P.list || [], H?.modelDoc || null, P.source || null, { nested: st.nested, linear: st.linear, linearRules: st.linearRules, extra: st.extra });
  const cost = computeCost(q.rows, st);
  UI.last = { q, cost, st };
  return UI.last;
}

// ---------------- kayıtlar ----------------
registerCommand(['BOQCOST', 'MALIYET', 'KESIFMALIYET', 'COSTSCHEDULE'], 'boqcost');
registerCommand(['PRICELIST', 'FIYATLISTESI', 'BIRIMFIYAT'], 'pricelist');
registerCommand(['COSTMATCH', 'MALIYETESLE'], 'costmatch');
registerCommand(['COSTEXPORT', 'MALIYETCSV'], 'costexport');
registerAction('boqcost', () => showTab());
registerAction('pricelist', () => loadListFile());
registerAction('costmatch', (ed) => { const n = runAutoMatch(false); ed.app.message?.(`MALIYETESLE: ${n} kalem eşlendi`); refresh(); });
registerAction('costexport', () => exportCsv());
registerMenuItem({ label: 'Keşif / maliyet (birim fiyat) — MALIYET', kbd: 'MALIYET', run: () => showTab() });
registerExportItem({ label: 'Keşif / maliyet tablosu (CSV)…', kbd: 'MALIYETCSV', run: () => exportCsv() });
registerTab({ key: KEY, label: 'Maliyet', render: (el) => render(el) });

function showTab() {
  const b = typeof document !== 'undefined' && document.querySelector(`.tab[data-tab="x-${KEY}"]`);
  if (b) b.click(); else if (panelEl) render(panelEl);
}

function runAutoMatch(overwrite) {
  const st = costState();
  if (!st.lists.length) { getHost()?.toast('Önce bir fiyat listesi yükleyin (PRICELIST / FIYATLISTESI)', true); return 0; }
  const { q } = compute();
  const r = autoMatch(q.rows, st.lists, st.map, { overwrite });
  st.map = r.map;
  persist();
  return r.matched.length;
}

async function exportCsv() {
  const H = getHost();
  const { cost } = compute();
  if (!cost.lines.length) { H.toast('Metraj kalemi yok (pano cetveli ya da çizimde blok yok)', true); return; }
  const name = (H.app?.fileName || 'proje').replace(/\.[^.]+$/, '');
  await H.saveBlob(`${name}_maliyet.csv`, costCsv(cost, { title: `${name} — keşif / maliyet özeti (${new Date().toLocaleDateString('tr-TR')})`, notes: COST_NOTES }), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
}

// ---------------- fiyat listesi ----------------
function pickFile() {
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = '.csv,.txt,.tsv,text/csv,text/plain';
    i.onchange = () => res(i.files?.[0] || null);
    i.click();
  });
}

async function loadListFile() {
  const H = getHost();
  const f = await pickFile();
  if (!f) return;
  if (/\.xlsx?$/i.test(f.name)) { H.toast('Excel dosyasını "CSV UTF-8 (virgülle ayrılmış)" olarak kaydedip yükleyin', true); return; }
  let text;
  try { text = decodeBytes(new Uint8Array(await f.arrayBuffer())); } catch (err) { H.toast(`Dosya okunamadı: ${err.message}`, true); return; }
  addList(text, f.name.replace(/\.[^.]+$/, ''), f.name);
}

/** Metinden liste ekler; aynı adlı liste varsa yerine koyar (eşlemeler poz numarasıyla korunur) */
export function addList(text, name, source = '') {
  const H = getHost();
  const st = costState();
  const r = parsePriceList(text, { name, currency: st.currency, source });
  if (r.errors.length) { report(`"${name}" yüklenemedi`, r.errors, r.warnings, true); return null; }
  const old = st.lists.findIndex((l) => l.name === r.list.name);
  if (old >= 0) {
    const prevId = st.lists[old].id;
    r.list.id = prevId;
    st.lists[old] = r.list;
  } else st.lists.push(r.list);
  // yeni para birimleri: kur alanı açılır (boş → "kur yok")
  for (const it of r.list.items) if (it.currency && it.currency !== st.currency && !(it.currency in st.rates)) st.rates[it.currency] = '';
  persist();
  const n = runAutoMatch(false);
  const msg = `"${r.list.name}": ${r.list.items.length} poz ${old >= 0 ? 'güncellendi' : 'yüklendi'}; ${n} kalem otomatik eşlendi`;
  if (r.warnings.length) report(msg, [], r.warnings, false); else H?.toast(msg);
  refresh();
  return r.list;
}

function report(title, errors, warnings, bad) {
  const H = getHost();
  if (!H?.openDlg) return;
  const { h } = H;
  H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, title),
      ...errors.map((t) => h('p', { style: 'color:var(--danger)' }, t)),
      warnings.length ? h('div', { style: 'max-height:40vh;overflow:auto' }, ...warnings.slice(0, 200).map((t) => h('div', { class: 'note', style: 'margin-top:2px' }, t)), warnings.length > 200 ? h('div', { class: 'note' }, `… ${warnings.length - 200} uyarı daha`) : null) : null,
      h('div', { class: 'actions' }, h('button', { class: bad ? 'btn' : 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, 'Tamam')));
  });
}

function loadExample() {
  const st = costState();
  const l = addList(EXAMPLE_CSV, 'KURGUSAL ÖRNEK (gerçek fiyat değil)', 'VoltCAD örnek');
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
  H.modelDoc.on((k) => { if (k === 'change' || k === 'load') schedule(k === 'load' ? 50 : 400); });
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
    h('div', {}, `Ara toplam (fire dahil): `, h('b', {}, money(cost.subtotal, cur))),
    h('div', { class: 'muted' }, `  içinde fire payı ${money(cost.waste, cur)} · işçilik ${money(cost.labor, cur)}`),
    cost.vatOn ? h('div', {}, `KDV %${qtyF(cost.vatPct)}: ${money(cost.vat, cur)}`) : h('div', { class: 'muted' }, 'KDV hariç'),
    h('div', {}, 'Genel toplam: ', h('b', { class: 'ok' }, money(cost.total, cur))),
    ...Object.entries(cost.unconverted).map(([k, v]) => h('div', { class: 'bad' }, `Kuru girilmeyen: ${money(v, k)} (toplama katılmadı)`)),
    h('div', { class: 'muted', style: 'margin-top:4px' }, `${c.rows} kalem: ${c.mapped} eşlendi, ${c.unmapped} eşlenmedi${c.problems ? `, ${c.problems} sorunlu` : ''}${c.skipped ? `, ${c.skipped} hariç` : ''}`));

  const tools = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin:6px 0' },
    btn('Fiyat listesi yükle…', 'CSV fiyat listesi (PRICELIST / FIYATLISTESI)', () => loadListFile(), 'btn small primary'),
    btn('Otomatik eşle', 'Eşlenmemiş kalemler için poz önerisi (elle yapılan eşlemeler korunur)', () => { const n = runAutoMatch(false); H.toast(`${n} kalem eşlendi`); render(el); }),
    btn('CSV', 'Maliyet tablosu → CSV (Excel) — MALIYETCSV', () => exportCsv()),
    h('label', { class: 'chk', title: 'Elektrik hesap raporuna (RAPOR) "Keşif ve maliyet özeti" bölümü ekler' },
      h('input', { type: 'checkbox', checked: !!st.report, onchange: (e) => set(() => { st.report = e.target.checked; }) }), 'Rapora ekle'));

  // görünüm
  const view = st.view || 'cat';
  const viewSel = h('div', { class: 'row', style: 'gap:4px;align-items:center;flex-wrap:wrap' },
    ...[['cat', 'Kategori'], ['panel', 'Pano'], ['todo', 'Eşlenmeyen / sorunlu']].map(([k, l]) => btn(l, '', () => set(() => { st.view = k; }), view === k ? 'btn small primary' : 'btn small')),
    h('input', { value: UI.filter, placeholder: 'Süz…', style: 'flex:1;min-width:80px', oninput: (e) => { UI.filter = e.target.value; drawTable(); } }));

  // poz önerileri (datalist)
  const dl = h('datalist', { id: 'boqcost-poz' });
  for (const l of st.lists) for (const it of l.items) dl.append(h('option', { value: it.poz }, `${it.desc} — ${it.price == null ? 'fiyat yok' : money(it.price, it.currency)}/${unitLabel(it.unit) || '?'}${st.lists.length > 1 ? ` [${l.name}]` : ''}`));

  const tableBox = h('div');
  function rowEl(L) {
    const open = UI.open.has(L.key);
    const amt = L.status === 'ok' || L.status === 'warn' ? money(L.amount, cur) : L.amountForeign != null ? money(L.amountForeign, L.currency) : '';
    const flag = L.status === 'ok' ? '' : L.status === 'skip' ? '—' : L.status === 'unmapped' ? '○' : '⚠';
    const tr = h('tr', { title: [L.poz ? `${L.poz}: ${L.pozDesc}` : STATUS_TEXT[L.status], ...L.warnings].filter(Boolean).join('\n'), onclick: () => { if (open) UI.open.delete(L.key); else UI.open.add(L.key); drawTable(); } },
      h('td', {}, h('span', { style: L.status === 'ok' ? '' : L.status === 'unmapped' || L.status === 'skip' ? 'opacity:.65' : 'color:var(--danger)' }, `${flag ? flag + ' ' : ''}${L.item}`),
        L.poz ? h('div', { class: 'muted', style: 'font-size:11px' }, `${L.poz}${L.ref?.auto ? ' (oto)' : ''}${L.wastePct ? ` · fire %${qtyF(L.wastePct)}` : ''}`) : null),
      h('td', { class: 'n' }, `${qtyF(L.qty)} ${unitLabel(L.unit)}`),
      h('td', { class: 'n' }, amt));
    if (!open) return [tr];
    return [tr, h('tr', {}, h('td', { colspan: '3', style: 'cursor:default' }, editor(L)))];
  }
  function editor(L) {
    const m = st.map[L.key] || {};
    const pozIn = h('input', { list: 'boqcost-poz', value: m.poz || '', placeholder: 'poz no', style: 'width:100%',
      onchange: (e) => set(() => { const v = e.target.value.trim(); if (!v) delete st.map[L.key]; else { const hit = resolvePrice(st.lists, { poz: v }); st.map[L.key] = { ...m, poz: hit ? hit.item.poz : v, list: hit?.list.id, auto: false, skip: false }; } }) });
    const wasteIn = h('input', { type: 'number', min: '0', max: '100', step: 'any', value: m.waste ?? '', placeholder: L.item_?.waste != null ? `poz: ${qtyF(L.item_.waste)}` : st.catWaste[L.cat] != null && st.catWaste[L.cat] !== '' ? `kategori: ${qtyF(st.catWaste[L.cat])}` : '0',
      onchange: (e) => set(() => { const v = e.target.value; st.map[L.key] = { ...m }; if (v === '') delete st.map[L.key].waste; else st.map[L.key].waste = Math.min(100, Math.max(0, +v)); }) });
    const panels = Object.entries(L.byPanel || {}).map(([p, v]) => `${p}: ${qtyF(v)}${L.byPanelAmount?.[p] != null ? ` (${money(L.byPanelAmount[p], cur)})` : ''}`).join(' · ');
    return h('div', { class: 'prop-grid', style: 'padding:4px 0', onclick: (e) => e.stopPropagation() },
      h('label', {}, 'Poz'), pozIn,
      h('label', {}, 'Fire %'), wasteIn,
      L.poz ? h('label', {}, 'Birim fiyat') : null,
      L.poz ? h('div', { class: 'ro' }, `${L.unitPrice == null ? '—' : money(L.unitPrice, L.currency)} / ${unitLabel(L.priceUnit) || '?'}${L.rate != null && L.currency !== cur ? ` × ${qtyF(L.rate)}` : ''} · işçilik %${qtyF(L.laborPct)} · ${L.listName}`) : null,
      L.poz ? h('label', {}, 'Miktar (fire)') : null,
      L.poz ? h('div', { class: 'ro' }, `${qtyF(L.qtyGross)} ${unitLabel(L.unit)}${L.factor !== 1 && L.factor != null ? ` → ×${L.factor} ${unitLabel(L.priceUnit)}` : ''}`) : null,
      h('label', {}, 'Panolar'), h('div', { class: 'ro' }, panels || '—'),
      L.note ? h('label', {}, 'Not') : null, L.note ? h('div', { class: 'ro' }, L.note) : null,
      ...L.warnings.map((w) => h('div', { style: 'grid-column:1/-1;color:var(--danger);font-size:11px' }, w)),
      h('div', { style: 'grid-column:1/-1;display:flex;gap:4px;flex-wrap:wrap' },
        h('label', { class: 'chk', title: 'Kalem maliyete girmez (ör. antet bloğu)' }, h('input', { type: 'checkbox', checked: !!m.skip, onchange: (e) => set(() => { st.map[L.key] = { ...m, skip: e.target.checked }; }) }), 'Hariç tut'),
        m.poz || m.skip || m.waste != null ? btn('Eşlemeyi kaldır', '', () => set(() => { delete st.map[L.key]; })) : null));
  }
  function drawTable() {
    const f = UI.filter.trim().toLocaleLowerCase('tr-TR');
    const match = (L) => !f || `${L.cat} ${L.item} ${L.poz || ''} ${L.pozDesc || ''}`.toLocaleLowerCase('tr-TR').includes(f);
    const body = h('tbody');
    const head = (t, extra = '') => body.append(h('tr', {}, h('th', { colspan: '3', style: 'text-align:left' }, t, extra ? h('span', { class: 'muted', style: 'float:right;font-weight:400' }, extra) : null)));
    const lines = cost.lines.filter(match);
    if (view === 'panel') {
      const panelNames = [...new Set(lines.flatMap((L) => Object.keys(L.byPanel || {})))].sort((a, b) => (a === UNASSIGNED) - (b === UNASSIGNED) || a.localeCompare(b, 'tr', { numeric: true }));
      for (const p of panelNames) {
        const tot = cost.byPanel.find((x) => x.panel === p);
        head(p, tot ? money(tot.amount, cur) : '');
        for (const L of lines.filter((x) => x.byPanel?.[p])) {
          const share = { ...L, qty: L.byPanel[p], amount: L.byPanelAmount?.[p] ?? 0, amountForeign: L.amountForeign != null && L.qty ? L.amountForeign * L.byPanel[p] / L.qty : null };
          body.append(...rowEl(share));
        }
      }
    } else {
      const list = view === 'todo' ? lines.filter((L) => L.status !== 'ok' && L.status !== 'skip') : lines;
      const cats = [...new Set(list.map((L) => L.cat))];
      for (const k of cats) {
        const tot = cost.byCat.find((x) => x.cat === k);
        head(k, tot ? money(tot.amount, cur) : '');
        for (const L of list.filter((x) => x.cat === k)) body.append(...rowEl(L));
      }
      if (!list.length) body.append(h('tr', {}, h('td', { colspan: '3', class: 'muted' }, view === 'todo' ? 'Eşlenmemiş ya da sorunlu kalem yok' : 'Metraj kalemi yok — pano cetveli (PANO) oluşturun ya da çizime sembol ekleyin')));
    }
    tableBox.replaceChildren(h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Kalem / poz'), h('th', {}, 'Miktar'), h('th', {}, `Tutar`))), body));
  }
  drawTable();

  // fiyat listeleri
  const lists = h('details', { open: !st.lists.length },
    h('summary', { class: 'muted', style: 'cursor:pointer' }, `Fiyat listeleri (${st.lists.length})`),
    ...st.lists.map((l, i) => h('div', { class: 'row', style: 'gap:4px;align-items:center;margin-top:4px;flex-wrap:wrap' },
      h('span', { style: 'flex:1;min-width:120px', title: `${l.source || ''} ${l.date || ''}` }, `${i + 1}. ${l.name}`, h('span', { class: 'muted' }, ` — ${l.items.length} poz`)),
      i > 0 ? btn('↑', 'Öncelik: aynı poz birden çok listede varsa üstteki kullanılır', () => set(() => { st.lists.splice(i - 1, 0, st.lists.splice(i, 1)[0]); })) : null,
      btn('CSV', 'Listeyi şablon biçiminde kaydet', () => H.saveBlob(`${l.name}.csv`, priceListCsv(l), 'text/csv', [{ name: 'CSV', extensions: ['csv'] }])),
      btn('Kaldır', 'Listeyi projeden kaldırır (eşlemeler korunur; poz bulunamazsa uyarı verilir)', async () => {
        if (H.confirm && !(await H.confirm('Fiyat listesini kaldır', `"${l.name}" listesi projeden kaldırılsın mı? Eşlemeler korunur.`, 'Kaldır'))) return;
        set(() => { st.lists = st.lists.filter((x) => x !== l); });
      }, 'btn small danger'))),
    h('div', { class: 'row', style: 'gap:4px;margin-top:6px;flex-wrap:wrap' },
      btn('Şablon CSV', 'Boş fiyat listesi şablonu (Excel ile doldurun)', () => H.saveBlob('voltcad_fiyat_sablonu.csv', TEMPLATE_CSV, 'text/csv', [{ name: 'CSV', extensions: ['csv'] }])),
      btn('Kurgusal örnek', 'Biçimi denemek için KURGUSAL örnek liste (gerçek fiyat değildir; para birimi XTS)', () => loadExample())),
    h('p', { class: 'note' }, 'VoltCAD birim fiyat dağıtmaz. Kendi listenizi (ör. yayımlanmış birim fiyat cetveli ya da tedarikçi teklifi) şablona aktarıp CSV olarak yükleyin. Aynı adlı liste yeniden yüklenince güncellenir.'));

  // ayarlar
  const curs = [...new Set(st.lists.flatMap((l) => l.items.map((it) => it.currency)).filter((x) => x && x !== cur)), ...Object.keys(st.rates).filter((k) => k !== cur)];
  const settings = h('details', {},
    h('summary', { class: 'muted', style: 'cursor:pointer' }, 'Ayarlar (para birimi, KDV, kur, fire)'),
    h('div', { class: 'prop-grid', style: 'margin-top:6px' },
      h('label', {}, 'Para birimi'), h('input', { value: cur, title: 'Toplamların para birimi (ISO 4217: TRY, EUR, USD…)', onchange: (e) => set(() => { st.currency = currencyCode(e.target.value, cur); }) }),
      h('label', {}, 'KDV'), h('div', { class: 'row', style: 'gap:4px;align-items:center' },
        h('input', { type: 'checkbox', checked: !!st.vatOn, onchange: (e) => set(() => { st.vatOn = e.target.checked; }) }),
        h('input', { type: 'number', min: '0', max: '100', step: 'any', value: st.vatPct, style: 'width:70px', title: 'KDV oranı % (proje tarihindeki yürürlükteki oran)', onchange: (e) => set(() => { st.vatPct = Math.min(100, Math.max(0, +e.target.value || 0)); }) }), '%'),
      ...[...new Set(curs)].flatMap((k) => [h('label', {}, `1 ${k} =`), h('div', { class: 'row', style: 'gap:4px;align-items:center' },
        h('input', { type: 'number', min: '0', step: 'any', value: st.rates[k] ?? '', placeholder: 'kur', style: 'width:100px', onchange: (e) => set(() => { st.rates[k] = e.target.value === '' ? '' : Math.max(0, +e.target.value); }) }), cur)]),
      h('div', { style: 'grid-column:1/-1;font-weight:700;font-size:12px;margin-top:4px' }, 'Kategori varsayılan fire %'),
      ...[...new Set([...CATS.filter((k) => q.rows.some((r) => r.cat === k)), ...q.rows.map((r) => r.cat)])].flatMap((k) => [h('label', {}, k),
        h('input', { type: 'number', min: '0', max: '100', step: 'any', value: st.catWaste[k] ?? '', placeholder: '0', title: 'Pozda ya da kalemde fire belirtilmemişse', onchange: (e) => set(() => { if (e.target.value === '') delete st.catWaste[k]; else st.catWaste[k] = Math.min(100, Math.max(0, +e.target.value)); }) })]),
      h('div', { style: 'grid-column:1/-1;font-weight:700;font-size:12px;margin-top:4px' }, 'Miktar kaynakları'),
      h('label', { class: 'chk', style: 'grid-column:1/-1' }, h('input', { type: 'checkbox', checked: !!st.nested, onchange: (e) => set(() => { st.nested = e.target.checked; }) }), 'İç içe blokları say (COUNT ile aynı model)'),
      h('label', { class: 'chk', style: 'grid-column:1/-1' }, h('input', { type: 'checkbox', checked: !!st.linear, onchange: (e) => set(() => { st.linear = e.target.checked; }) }), 'Kanal / boru boylarını katmandan al'),
      h('label', {}, 'Katman kuralları'),
      h('textarea', { rows: '3', style: 'width:100%;font-family:ui-monospace,Consolas,monospace;font-size:11px', title: 'Her satır: düzenli ifade => kalem adı (katman adında aranır, Türkçe karakter/büyük-küçük harf duyarsız)',
        onchange: (e) => set(() => { st.linearRules = e.target.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).map((s) => { const [p, ...l] = s.split('=>'); return { pattern: p.trim(), label: (l.join('=>').trim() || p.trim()) }; }); }) },
      st.linearRules.map((r) => `${r.pattern} => ${r.label}`).join('\n'))));

  // ek kalemler
  const xin = { cat: h('input', { placeholder: 'kategori', value: 'Ek kalemler', style: 'width:100%' }), item: h('input', { placeholder: 'kalem (ör. Topraklama işçiliği)', style: 'width:100%' }), unit: h('input', { placeholder: 'birim', value: 'adet', style: 'width:70px' }), qty: h('input', { type: 'number', step: 'any', min: '0', placeholder: 'miktar', style: 'width:80px' }), panel: h('input', { placeholder: 'pano (isteğe bağlı)', style: 'width:100%' }) };
  const extra = h('details', {},
    h('summary', { class: 'muted', style: 'cursor:pointer' }, `Ek kalemler (${st.extra.length})`),
    ...st.extra.map((x) => h('div', { class: 'row', style: 'gap:4px;align-items:center;margin-top:3px' },
      h('span', { style: 'flex:1' }, `${x.item} — ${qtyF(x.qty)} ${x.unit}`, h('span', { class: 'muted' }, ` (${x.cat}${x.panel ? ', ' + x.panel : ''})`)),
      btn('Sil', '', () => set(() => { st.extra = st.extra.filter((y) => y !== x); }), 'btn small danger'))),
    h('div', { class: 'prop-grid', style: 'margin-top:6px' }, h('label', {}, 'Kategori'), xin.cat, h('label', {}, 'Kalem'), xin.item, h('label', {}, 'Miktar'), h('div', { class: 'row', style: 'gap:4px' }, xin.qty, xin.unit), h('label', {}, 'Pano'), xin.panel),
    btn('Ekle', 'Çizimde/cetvelde olmayan kalem (işçilik, sarf malzemesi…)', () => {
      const item = xin.item.value.trim(), qty = +xin.qty.value;
      if (!item || !(qty > 0)) { H.toast('Kalem adı ve pozitif miktar girin', true); return; }
      set(() => { st.extra.push({ id: newListId(), cat: xin.cat.value.trim() || 'Ek kalemler', item, unit: unitLabel(xin.unit.value) || 'adet', qty, panel: xin.panel.value.trim() }); });
    }));

  el.replaceChildren(h('div', { class: 'muted', style: 'font-weight:700;margin-bottom:4px' }, 'Keşif / maliyet (canlı)'), sum, tools, viewSel, dl, tableBox,
    ...q.issues.map((t) => h('p', { class: 'note', style: 'color:var(--danger)' }, t)),
    lists, settings, extra, ...COST_NOTES.map((n) => h('p', { class: 'note' }, n)));
  el.scrollTop = keepScroll;
}

// ---------------- elektrik raporu bölümü ----------------
registerReportSection((D, ctx = {}) => {
  const H = getHost();
  const st = H?.project?.()?.ext?.[KEY];
  if (!st?.report) return;
  normalizeState(st);
  const q = costQuantities(ctx.list || H.project().list || [], H.modelDoc || null, ctx.src ?? H.project().source ?? null, { nested: st.nested, linear: st.linear, linearRules: st.linearRules, extra: st.extra });
  const cost = computeCost(q.rows, st);
  const cur = cost.currency;
  const m = (v) => money(v, cur);
  D.heading('Keşif ve maliyet özeti', 2);
  if (!cost.counts.mapped) { D.para('Fiyat listesi pozlarıyla eşlenmiş metraj kalemi yok; maliyet hesaplanmadı.', 9); return; }
  D.kv([
    ['Fiyat listeleri', st.lists.map((l) => `${l.name}${l.date ? ` (${l.date})` : ''}`).join('; ') || '—'],
    ['Kalemler', `${cost.counts.rows} kalem: ${cost.counts.mapped} eşlendi, ${cost.counts.unmapped} eşlenmedi${cost.counts.problems ? `, ${cost.counts.problems} sorunlu` : ''}${cost.counts.skipped ? `, ${cost.counts.skipped} hariç` : ''}`],
    ['Kur', Object.entries(st.rates).filter(([k, v]) => k !== cur && v !== '' && v != null).map(([k, v]) => `1 ${k} = ${qtyF(v)} ${cur}`).join('; ') || '—'],
  ], 8.5, 40);
  const rows = cost.lines.filter((L) => L.status === 'ok' || L.status === 'warn').map((L) => [L.item, `${qtyF(L.qty)} ${unitLabel(L.unit)}`, L.poz, L.wastePct ? `%${qtyF(L.wastePct)}` : '', L.unitPrice == null ? '' : `${qtyF(L.unitPrice)} ${L.currency}`, m(L.amount)]);
  D.table([{ t: 'Kalem', w: 42 }, { t: 'Miktar', w: 14, align: 'right' }, { t: 'Poz', w: 14 }, { t: 'Fire', w: 7, align: 'right' }, { t: 'Birim fiyat', w: 15, align: 'right' }, { t: 'Tutar', w: 18, align: 'right' }], rows, { pt: 7.2 });
  D.table([{ t: 'Kategori', w: 40 }, { t: 'Tutar', w: 20, align: 'right' }, { t: 'İşçilik', w: 20, align: 'right' }, { t: 'Fire payı', w: 20, align: 'right' }],
    cost.byCat.map((c) => [c.cat, m(c.amount), m(c.labor), m(c.waste)]), { pt: 7.5 });
  if (cost.byPanel.length > 1 || cost.byPanel[0]?.panel !== UNASSIGNED) D.table([{ t: 'Pano', w: 60 }, { t: 'Tutar', w: 40, align: 'right' }], cost.byPanel.map((p) => [p.panel, m(p.amount)]), { pt: 7.5 });
  D.kv([['Ara toplam (fire dahil)', m(cost.subtotal)], ['  içinde fire payı', m(cost.waste)], ['  içinde işçilik', m(cost.labor)],
    ...(cost.vatOn ? [[`KDV %${qtyF(cost.vatPct)}`, m(cost.vat)]] : []), ['Genel toplam', m(cost.total)],
    ...Object.entries(cost.unconverted).map(([k, v]) => [`Kuru girilmeyen (${k})`, `${money(v, k)} — toplama katılmadı`])], 9, 50);
  for (const n of COST_NOTES) D.para(n, 7.8, { color: '0.3 0.3 0.35', gap: 0.4 });
});
