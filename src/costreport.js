// Keşif / maliyet belgeleri — saf mantık, DOM yok. Belge: docs/features/boqcost.md § Çıktılar
//   costSection(D, cost, st)   elektrik raporu bölümü (PDF / Word)
//   costDocument(cost, st, o)  bağımsız keşif belgesi (PDF; o.Doc = DocxDoc: Word)
//   costSheets / costXlsx      formüllü Excel: tutar = YUVARLA(q × (1 + fire) × k × P × kur; 2), ara toplam, KDV, genel toplam
// Metin ve sayılar belgenin çıktı dilindedir. Kalem tutarları computeCost() ile aynı kuruş yuvarlamasını kullanır.
import { PdfDoc } from './pdfdoc.js';
import { STATUS_TEXT, UNASSIGNED, COST_NOTES } from './boqcost.js';
import { unitLabelOut } from './prices.js';
import { writeXlsxF, ST, sheetRef, A1 } from './progress/xlsxf.js';
import { tOut, numLocale, getOutLang } from './i18n.js';
import { pctOut, srcOut, itemOut, dateOut } from './i18nout.js';

const num = (v, min, max) => (+v || 0).toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: min, maximumFractionDigits: max });
const money = (v, cur, max = 2) => `${num(v, 2, max)} ${cur}`;
const priced = (L) => L.status === 'ok' || L.status === 'warn';
const panelOut = (p) => (p === UNASSIGNED ? srcOut(p) : p);
const statusOut = (L) => [STATUS_TEXT[L.status] ? tOut(STATUS_TEXT[L.status]) : '', ...(L.warningsOut || L.warnings || [])].filter(Boolean).join('; ');
const summaryRows = (cost) => {
  const cur = cost.currency, m = (v) => money(v, cur);
  return [[tOut('Ara toplam (fire dahil)'), m(cost.subtotal)], [tOut('  içinde fire payı'), m(cost.waste)], [tOut('  içinde işçilik'), m(cost.labor)],
    ...(cost.vatOn ? [[`${tOut('KDV')} ${pctOut(num(cost.vatPct, 0, 2))}`, m(cost.vat)]] : []), [tOut('Genel toplam'), m(cost.total)],
    ...Object.entries(cost.unconverted).map(([k, v]) => [tOut('Kuru girilmeyen ({currency})', { currency: k }), tOut('{v} — toplama katılmadı', { v: money(v, k) })])];
};
const metaRows = (cost, st) => {
  const c = cost.counts, cur = cost.currency;
  const rates = Object.entries(st.rates || {}).filter(([k, v]) => k !== cur && v !== '' && v != null).map(([k, v]) => `1 ${k} = ${num(v, 0, 6)} ${cur}`);
  return [
    [tOut('Fiyat listeleri'), (st.lists || []).map((l) => `${l.name}${l.date ? ` (${dateOut(l.date)})` : ''}`).join('; ') || '—'],
    [tOut('Kalemler'), tOut('{rows} kalem: {mapped} eşlendi, {unmapped} eşlenmedi{v}{v2}', { rows: c.rows, mapped: c.mapped, unmapped: c.unmapped, v: c.problems ? tOut(', {problems} sorunlu', { problems: c.problems }) : '', v2: c.skipped ? tOut(', {skipped} hariç', { skipped: c.skipped }) : '' })],
    [tOut('Kur'), rates.join('; ') || '—'],
  ];
};

function costTables(D, cost) {
  const cur = cost.currency, m = (v) => money(v, cur);
  const rows = cost.lines.filter(priced).map((L) => [itemOut(L), `${num(L.qty, 0, 6)} ${unitLabelOut(L.unit)}`, L.poz, L.wastePct ? pctOut(num(L.wastePct, 0, 2)) : '', L.unitPrice == null ? '' : `${money(L.unitPrice, L.currency, 4)} / ${unitLabelOut(L.priceUnit || L.unit)}`, m(L.amount)]);
  D.table([{ t: tOut('Kalem'), w: 42 }, { t: tOut('Miktar'), w: 14, align: 'right' }, { t: tOut('Poz No'), w: 14 }, { t: tOut('Fire'), w: 7, align: 'right' }, { t: tOut('Birim fiyat'), w: 15, align: 'right' }, { t: tOut('Tutar'), w: 18, align: 'right' }], rows, { pt: 7.2 });
  D.table([{ t: tOut('Kategori'), w: 40 }, { t: tOut('Tutar'), w: 20, align: 'right' }, { t: tOut('İşçilik'), w: 20, align: 'right' }, { t: tOut('Fire payı'), w: 20, align: 'right' }],
    cost.byCat.map((c) => [srcOut(c.cat), m(c.amount), m(c.labor), m(c.waste)]), { pt: 7.5 });
  if (cost.byPanel.length > 1 || (cost.byPanel.length && cost.byPanel[0].panel !== UNASSIGNED)) D.table([{ t: tOut('Pano'), w: 60 }, { t: tOut('Tutar'), w: 40, align: 'right' }], cost.byPanel.map((p) => [panelOut(p.panel), m(p.amount)]), { pt: 7.5 });
}
/** Toplama giren ama denetlenmesi gereken kalemler: birimi uymayan (1:1 alınan) ya da fiyatı başka listeden gelen */
function checkTable(D, cost) {
  const rows = cost.lines.filter((L) => L.status === 'warn' || (priced(L) && L.otherList));
  if (!rows.length) return;
  D.heading(tOut('Denetlenecek kalemler ({n})', { n: rows.length }), 2);
  D.table([{ t: tOut('Kalem'), w: 40 }, { t: tOut('Poz No'), w: 14 }, { t: tOut('Tutar'), w: 18, align: 'right' }, { t: tOut('Durum'), w: 48 }], rows.map((L) => [itemOut(L), L.poz, money(L.amount, cost.currency), statusOut(L)]), { pt: 7.5 });
}
const noteList = (cost) => [...(cost.notes || []), ...COST_NOTES.map((n) => tOut(n))];
const notes = (D, cost) => { for (const n of noteList(cost)) D.para(n, 7.8, { color: '0.3 0.3 0.35', gap: 0.4 }); };

/** Pencerede görünen metraj uyarıları (alınamayan kural, tanımsız pano…) */
const issueParas = (D, cost) => { for (const s of cost.issues || []) D.para(tOut('Uyarı: {v}', { v: s }), 9, { bold: true, color: '0.78 0.1 0.1', gap: 0.6 }); };

/** Elektrik hesap raporu bölümü */
export function costSection(D, cost, st) {
  D.heading(tOut('Keşif ve maliyet özeti'), 2);
  issueParas(D, cost);
  if (!cost.counts.mapped) { D.para(tOut('Fiyat listesi pozlarıyla eşlenmiş metraj kalemi yok; maliyet hesaplanmadı.'), 9); for (const n of cost.notes || []) D.para(n, 7.8); return; }
  D.kv(metaRows(cost, st), 8.5, 40);
  costTables(D, cost);
  D.kv(summaryRows(cost), 9, 50);
  checkTable(D, cost);
  notes(D, cost);
}

/**
 * Bağımsız keşif / maliyet belgesi.
 * @param {object} cost computeCost() @param {object} st normalizeState()
 * @param {{Doc?: Function, project?: string, date?: string, author?: string}} o
 * @returns {Promise<Uint8Array>}
 */
export async function costDocument(cost, st, o = {}) {
  const title = tOut('Keşif ve maliyet özeti');
  const D = new (o.Doc || PdfDoc)({ title: o.project ? `${o.project} — ${title}` : title, header: tOut('VoltCAD — Keşif / maliyet'), footer: [o.project, dateOut(o.date)].filter(Boolean).join(' · ').slice(0, 120) });
  D.bookmark(title, 0);
  D.heading(title, 1);
  D.kv([...[[tOut('Proje'), o.project], [tOut('Tarih'), dateOut(o.date)], [tOut('Hazırlayan'), o.author]].filter(([, v]) => v), ...metaRows(cost, st)], 9, 40);
  issueParas(D, cost);
  D.space(2);
  if (cost.counts.mapped) {
    D.kv(summaryRows(cost), 10, 60);
    D.space(2);
    D.heading(tOut('Kalemler'), 2);
    costTables(D, cost);
    checkTable(D, cost);
  } else D.para(tOut('Fiyat listesi pozlarıyla eşlenmiş metraj kalemi yok; maliyet hesaplanmadı.'), 9);
  const open = cost.lines.filter((L) => !priced(L));
  if (open.length) {
    D.heading(tOut('Toplama girmeyen kalemler ({n})', { n: open.length }), 2);
    D.table([{ t: tOut('Kategori'), w: 20 }, { t: tOut('Kalem'), w: 40 }, { t: tOut('Miktar'), w: 14, align: 'right' }, { t: tOut('Durum'), w: 36 }],
      open.map((L) => [srcOut(L.cat), itemOut(L), `${num(L.qty, 0, 6)} ${unitLabelOut(L.unit)}`, statusOut(L)]), { pt: 7.5 });
  }
  D.heading(tOut('Kabuller ve sınırlar'), 2);
  notes(D, cost);
  return D.build();
}

/**
 * Kalem tutarlarının panolara dağılımı: en büyük kalan yöntemi (allocate) canlı formülle. Sayfada saklanan tek sabit miktar payıdır:
 * keşif sayfasında fiyat, kur ya da fire değişince her panonun kuruşu yeni tutardan (M sütunu) yeniden hesaplanır.
 *   taban_k = INT(kuruş · q_k / Σq); artan kuruşlar en büyük kalanlara birer birer verilir. Kalan sütununun 1e-10 basamağı eşit
 *   kalanlarda sırayı belirler (allocate ile aynı sıra); kalanlar 4 basamağa yuvarlanır (büyük tutarda 15 haneli duyarlık): açılıştaki değerler penceredekiyle aynıdır.
 */
function panelSheet(cost, ref, first) {
  const name = tOut('Pano dağılımı'), cols = cost.byPanel.map((p) => p.panel), N = cols.length;
  const many = cost.lines.some((L) => Object.keys(L.byPanelAmount || {}).length > 1);
  const rows = [[tOut('Kalem'), ...cols.map(panelOut), ...(many ? [...cols.map((p) => tOut('Miktar: {pano}', { pano: panelOut(p) })), ...cols.map((p) => tOut('Kuruş kalanı: {pano}', { pano: panelOut(p) }))] : [])].map((v) => ({ v, s: ST.head }))];
  cost.lines.forEach((L, i) => {
    const M = `${ref}M${first + i}`, A = L.byPanelAmount || {}, w = L.byPanel || {}, ks = cols.filter((c) => c in A), item = { v: itemOut(L), s: ST.wrap };
    if (!ks.length) return;
    if (ks.length === 1) { rows.push([item, ...cols.map((k) => (k in A ? { f: M, v: A[k], s: ST.money } : ''))]); return; }
    const r = rows.length, at = (block, k) => A1(r, 1 + block * N + cols.indexOf(k)), range = (block) => `${A1(r, 1 + block * N)}:${A1(r, (block + 1) * N)}`;
    const cents = Math.round(L.amount * 100), W = ks.reduce((s, k) => s + w[k], 0), base = (k) => Math.floor(+((cents * w[k]) / W).toFixed(4));
    const order = Object.keys(w).filter((k) => k in A).sort((a, b) => (Math.round(A[b] * 100) - base(b)) - (Math.round(A[a] * 100) - base(a))); // eşit kalanda önce allocate()'in kuruş verdiği pano
    const share = (k) => `ROUND(ROUND(${M}*100,0)*${at(1, k)}/SUM(${range(1)}),4)`;
    const cell = (fn) => cols.map((k) => (k in A ? fn(k) : ''));
    rows.push([item,
      ...cell((k) => ({ f: `ROUND((INT(${share(k)})+MIN(1,MAX(0,ROUND(SUM(${range(2)}),0)-RANK(${at(2, k)},${range(2)})+1)))/100,2)`, v: A[k], s: ST.money })),
      ...cell((k) => ({ v: w[k], s: ST.qty })),
      ...cell((k) => { const tie = (ks.length - order.indexOf(k)) * 1e-10; return { f: `ROUND(${share(k)}-INT(${share(k)}),4)+${tie.toFixed(10)}`, v: +(+((cents * w[k]) / W).toFixed(4) - base(k)).toFixed(4) + tie, s: ST.idx }; })]);
  });
  const S = sheetRef(name);
  return { sheet: { name, rows, widths: [46, ...Array(many ? 3 * N : N).fill(16)], freeze: 1, landscape: true }, sum: (i) => (rows.length > 1 ? `SUM(${S}${A1(1, i + 1)}:${A1(rows.length - 1, i + 1)})` : '0') };
}

/** Formüllü çalışma kitabının sayfaları (writeXlsxF / checkFormulas girdisi) */
export function costSheets(cost, st, o = {}) {
  const cur = cost.currency, h = (v) => ({ v, s: ST.head });
  const name = tOut('Keşif'), rows = [[{ v: o.title || tOut('Keşif ve maliyet özeti'), s: ST.title }],
    metaRows(cost, st).flatMap(([k, v]) => [{ v: k, s: ST.bold }, v]), ...(cost.issues || []).map((s) => [{ v: tOut('Uyarı: {v}', { v: s }), s: ST.bold }]), []];
  rows.push([tOut('Kategori'), tOut('Kalem'), tOut('Miktar'), tOut('Birim'), tOut('Poz No'), tOut('Poz tanımı'), tOut('Fire %'), tOut('Birim çarpanı'), tOut('Fiyat birimi'), tOut('Birim fiyat'), tOut('Para birimi'), tOut('Kur'),
    tOut('Tutar ({cur})', { cur }), tOut('İşçilik %'), tOut('İşçilik ({cur})', { cur }), tOut('Malzeme ({cur})', { cur }), tOut('Durum'), tOut('Fire payı ({cur})', { cur })].map(h));
  const first = rows.length + 1; // Excel satır numarası (1 tabanlı)
  for (const L of cost.lines) {
    const n = rows.length + 1, ok = priced(L), text = (v) => ({ v: v || '', s: ST.wrap });
    rows.push([srcOut(L.cat), text(itemOut(L)), { v: L.qty, s: ST.qty }, unitLabelOut(L.unit), L.poz || L.ref?.poz || '', text(L.pozDesc), L.poz ? L.wastePct : '', L.poz ? L.factor ?? '' : '', L.poz ? unitLabelOut(L.priceUnit) : '',
      L.unitPrice != null ? { v: L.unitPrice, s: ST.price } : '', L.currency || '', L.poz && L.rate != null ? { v: L.rate, s: ST.idx } : '',
      ok ? { f: `ROUND(C${n}*(1+G${n}/100)*H${n}*J${n}*L${n},2)`, v: L.amount, s: ST.money } : '', ok ? L.laborPct : '',
      ok ? { f: `ROUND(M${n}*N${n}/100,2)`, v: L.labor, s: ST.money } : '', ok ? { f: `M${n}-O${n}`, v: L.material, s: ST.money } : '', text(statusOut(L)),
      ok ? { f: `ROUND(M${n}-ROUND(C${n}*H${n}*J${n}*L${n},2),2)`, v: L.wasteAmount, s: ST.money } : '']);
  }
  const last = rows.length;
  const sum = (c, v) => (last >= first ? { f: `SUM(${c}${first}:${c}${last})`, v, s: ST.moneyB } : { v: 0, s: ST.moneyB });
  const line = (label, m, extra = []) => rows.push([{ v: label, s: ST.bold }, ...Array(11).fill(null), m, ...extra]);
  rows.push([]);
  line(tOut('Ara toplam (fire dahil)'), sum('M', cost.subtotal), [null, sum('O', cost.labor), sum('P', cost.material), null, sum('R', cost.waste)]);
  const rSub = rows.length;
  if (cost.vatOn) { line(tOut('KDV %'), { v: cost.vatPct, s: ST.qty }); line(tOut('KDV'), { f: `ROUND(M${rSub}*M${rSub + 1}/100,2)`, v: cost.vat, s: ST.moneyB }); }
  line(tOut('Genel toplam'), { f: cost.vatOn ? `M${rSub}+M${rSub + 2}` : `M${rSub}`, v: cost.total, s: ST.totalMoney });
  for (const [k, v] of Object.entries(cost.unconverted)) line(tOut('Kuru girilmeyen ({currency})', { currency: k }), null, [`${tOut('{v} — toplama katılmadı', { v: money(v, k) })}`]);
  rows.push([], ...noteList(cost).map((n) => [{ v: `${tOut('Not')}: ${n}`, s: ST.note }]));
  const sheets = [{ name, rows, widths: [18, 46, 11, 8, 15, 40, 8, 9, 9, 13, 9, 11, 16, 9, 15, 15, 40, 16], freeze: first - 1, landscape: true }];
  // özet: kategori (keşif sayfasındaki satır aralığının toplamı) ve pano dağılımı
  const S = [[{ v: tOut('Kategori toplamları'), s: ST.title }], [tOut('Kategori'), tOut('Tutar ({cur})', { cur }), tOut('İşçilik ({cur})', { cur }), tOut('Malzeme ({cur})', { cur }), tOut('Fire payı ({cur})', { cur })].map(h)];
  const ref = sheetRef(name), s0 = S.length + 1;
  let split = null;
  for (const c of cost.byCat) {
    // satırlar kategoriye göre sıralıdır: her ardışık küme için bir SUM
    const runs = [];
    cost.lines.forEach((L, i) => { if (L.cat !== c.cat) return; const n = first + i, z = runs[runs.length - 1]; if (z && z[1] === n - 1) z[1] = n; else runs.push([n, n]); });
    const f = (col) => runs.map(([a, b]) => `SUM(${ref}${col}${a}:${col}${b})`).join('+');
    S.push([srcOut(c.cat), { f: f('M'), v: c.amount, s: ST.money }, { f: f('O'), v: c.labor, s: ST.money }, { f: f('P'), v: c.material, s: ST.money }, { f: f('R'), v: c.waste, s: ST.money }]);
  }
  if (cost.byCat.length) S.push([{ v: tOut('Toplam'), s: ST.bold }, ...[['B', cost.subtotal], ['C', cost.labor], ['D', cost.material], ['E', cost.waste]].map(([c, v]) => ({ f: `SUM(${c}${s0}:${c}${S.length})`, v, s: ST.moneyB }))]);
  if (cost.byPanel.length) {
    S.push([], [{ v: tOut('Pano toplamları'), s: ST.title }], [tOut('Pano'), tOut('Tutar ({cur})', { cur })].map(h));
    const p0 = S.length + 1, D = panelSheet(cost, ref, first);
    cost.byPanel.forEach((p, i) => S.push([panelOut(p.panel), { f: D.sum(i), v: p.amount, s: ST.money }]));
    split = D.sheet;
    S.push([{ v: tOut('Toplam'), s: ST.bold }, { f: `SUM(B${p0}:B${S.length})`, v: cost.subtotal, s: ST.moneyB }]);
  }
  sheets.push({ name: tOut('Özet'), rows: S, widths: [34, 18, 18, 18, 18] });
  if (split) sheets.push(split);
  return sheets;
}
export const costXlsx = (cost, st, o = {}) => writeXlsxF(costSheets(cost, st, o), { title: o.title || tOut('Keşif ve maliyet özeti') });
