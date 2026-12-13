// Hak ediş — PDF raporu ve elektrik raporu bölümü — saf mantık, DOM yok. Düzen motoru: src/pdfdoc.js.
import { PdfDoc } from '../pdfdoc.js';
import { unitLabel } from '../prices.js';
import { contractTotal } from './contract.js';
import { ICMAL_ROWS, PROGRESS_NOTES } from './model.js';
import { DIFF_STATUS } from './revdiff.js';

const fm = (v) => (+v || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fq = (v) => (+v || 0).toLocaleString('tr-TR', { maximumFractionDigits: 3 });

/**
 * Seçili dönemin hak ediş bölümünü D (PdfDoc) üzerine yazar.
 * @param {PdfDoc} D
 * @param {object} st normalizeProgress()
 * @param {object} res computeAll()
 * @param {number} idx dönem indeksi
 * @param {{diff?: {d, label}, level?: number, full?: boolean}} o full: kalem tablosu (yoksa yalnız icmal)
 */
export function writeProgressSection(D, st, res, idx, o = {}) {
  const lv = o.level ?? 1;
  const cur = st.contract.currency;
  const P = res.q[idx], I = res.icmal[idx];
  const m = st.meta || {};
  D.heading(P ? `${P.p.no} No'lu hak ediş` : 'Hak ediş', lv);
  D.kv([
    ...(m.project ? [['İş / proje', m.project]] : []), ...(m.contractNo ? [['Sözleşme no', m.contractNo]] : []),
    ...(m.employer ? [['İşveren', m.employer]] : []), ...(m.contractor ? [['Yüklenici', m.contractor]] : []),
    ['Sözleşme bedeli', `${fm(contractTotal(st.contract))} ${cur} (${st.contract.items.length} kalem, dondurulma ${st.contract.frozenAt || '—'})`],
    ...(P ? [['Dönem', `${P.p.start ? P.p.start + ' – ' : ''}${P.p.date || '—'}${P.p.locked ? ' (onaylı)' : ' (taslak)'}`]] : []),
  ], 8.5, 40);
  if (!P) { D.para('Hak ediş dönemi tanımlanmamış.', 9); return; }
  if (o.full !== false) {
    D.heading('Yapılan işler (sözleşme fiyatlarıyla)', lv + 1);
    const rows = st.contract.items.map((it) => {
      const x = P.items.get(it.id);
      return [it.poz || it.no, it.desc, `${fq(it.qty)} ${unitLabel(it.unit)}`, fm(it.price), fq(x.prev), fq(x.now), fq(x.cum), fm(x.amtNow), fm(x.amtCum), x.pct == null ? '' : `%${x.pct.toFixed(1)}`];
    }).filter((r, k) => { const x = P.items.get(st.contract.items[k].id); return x.cum || x.prev || o.allItems; });
    rows.push({ cells: ['', 'Toplam', '', '', '', '', '', fm(P.work.now), fm(P.work.cum), ''], bold: true });
    D.table([{ t: 'Poz', w: 12 }, { t: 'Tanım', w: 34 }, { t: 'Sözl. miktar', w: 13, align: 'right' }, { t: 'B. fiyat', w: 11, align: 'right' }, { t: 'Önceki', w: 10, align: 'right' },
      { t: 'Bu dönem', w: 10, align: 'right' }, { t: 'Kümülatif', w: 10, align: 'right' }, { t: 'Bu dönem tutar', w: 14, align: 'right' }, { t: 'Kümülatif tutar', w: 14, align: 'right' }, { t: '%', w: 7, align: 'right' }], rows, { pt: 6.6 });
  }
  D.heading('İcmal', lv + 1);
  const ic = [];
  for (const [label, k] of ICMAL_ROWS) {
    if (k === 'ded') { for (const d of I.ded) ic.push([`  ${d.label}`, fm(d.cum), fm(d.prev), fm(d.now)]); continue; }
    ic.push({ cells: [label(I), fm(I.cum[k]), fm(I.prev[k]), fm(I.now[k])], bold: k === 'pay' || k === 'gross' });
  }
  D.table([{ t: 'Kalem', w: 46 }, { t: `Kümülatif (${cur})`, w: 18, align: 'right' }, { t: `Önceki (${cur})`, w: 18, align: 'right' }, { t: `Bu dönem (${cur})`, w: 18, align: 'right' }], ic, { pt: 7.8 });
  const warns = [...new Set(I.warnings)];
  if (warns.length) { D.heading('Uyarılar', lv + 1); for (const w of warns.slice(0, 60)) D.para(`• ${w}`, 7.8, { color: '0.6 0.2 0.1', gap: 0.3 }); }
  if (st.template.fictional) D.para('UYARI: KURGUSAL örnek şablon kullanılıyor — kesinti ve fiyat farkı oranları gerçek değildir.', 8.5, { bold: true, color: '0.7 0.1 0.1' });
  if (o.diff?.d) writeDiffSection(D, o.diff, cur, lv + 1);
}

/** Metraj farkı tablosu */
export function writeDiffSection(D, diff, cur, lv = 2) {
  const d = diff.d;
  D.heading(`Metraj farkı${diff.label ? ` — ${diff.label}` : ''}`, lv);
  const rows = d.rows.filter((r) => r.status !== 'same').map((r) => [r.item, r.poz || '', fq(r.qOld), fq(r.qNew), `${r.dQty > 0 ? '+' : ''}${fq(r.dQty)} ${unitLabel(r.unit)}`, r.dAmt == null ? '—' : fm(r.dAmt), DIFF_STATUS[r.status]]);
  if (!rows.length) { D.para('Miktar farkı yok.', 9); return; }
  D.table([{ t: 'Kalem', w: 40 }, { t: 'Poz', w: 12 }, { t: 'Eski', w: 11, align: 'right' }, { t: 'Yeni', w: 11, align: 'right' }, { t: 'Δ miktar', w: 15, align: 'right' }, { t: `Δ tutar (${cur})`, w: 15, align: 'right' }, { t: 'Durum', w: 10 }], rows, { pt: 7 });
  D.kv([['Eski tutar', `${fm(d.totals.old)} ${cur}`], ['Yeni tutar', `${fm(d.totals.new)} ${cur}`], ['Fark', `${fm(d.totals.d)} ${cur}${d.totals.pct == null ? '' : ` (keşif artışı %${d.totals.pct.toFixed(2)})`}`],
    ...(d.counts.unpriced ? [['Fiyatsız kalem', `${d.counts.unpriced} (tutara katılmadı)`]] : [])], 8.5, 40);
}

/** Bağımsız hak ediş PDF'i */
export async function buildProgressPdf(st, res, idx, o = {}) {
  const P = res.q[idx];
  const D = new PdfDoc({ header: 'VoltCAD — Hak ediş', footer: `${st.meta?.project || st.contract.name || ''} ${P ? `· ${P.p.no} No'lu hak ediş` : ''}`.trim().slice(0, 120), title: 'Hak ediş' });
  writeProgressSection(D, st, res, idx, { ...o, level: 1 });
  D.heading('Kabuller ve sınırlar', 2);
  for (const n of PROGRESS_NOTES) D.para(n, 7.8, { color: '0.3 0.3 0.35', gap: 0.4 });
  return D.build();
}
