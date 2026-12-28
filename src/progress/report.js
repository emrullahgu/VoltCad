// Hak ediş — PDF raporu ve elektrik raporu bölümü — saf mantık, DOM yok. Düzen motoru: src/pdfdoc.js.
import { PdfDoc } from '../pdfdoc.js';
import { unitLabelOut } from '../prices.js';
import { contractTotal, qtyDigits } from './contract.js';
import { icmalRows, icmalNow, PROGRESS_NOTES } from './model.js';
import { DIFF_STATUS } from './revdiff.js';
import { tOut, numLocale, getOutLang } from '../i18n.js';
import { toOut, dateOut, pctOut, itemOut } from '../i18nout.js';

const fm = (v, max = 2) => (+v || 0).toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: 2, maximumFractionDigits: max });
const f1 = (v) => (+v || 0).toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fq = (v, it = null) => (+v || 0).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: qtyDigits(it) }); // km pozunda metre görünsün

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
  const P = res.q[idx], I = res.icmal[idx];
  const K = P?.contract || { total: contractTotal(st.contract), currency: st.contract.currency, frozenAt: st.contract.frozenAt, n: st.contract.items.length };
  const cur = K.currency;
  const m = st.meta || {};
  D.heading(P ? tOut('{no} No\'lu hak ediş', { no: P.p.no }) : tOut('Hak ediş'), lv);
  D.kv([
    ...(m.project ? [[tOut('İş / proje'), m.project]] : []), ...(m.contractNo ? [[tOut('Sözleşme no'), m.contractNo]] : []),
    ...(m.employer ? [[tOut('İşveren'), m.employer]] : []), ...(m.contractor ? [[tOut('Yüklenici'), m.contractor]] : []),
    [tOut('Sözleşme bedeli'), K.total == null ? '—' : tOut('{contract} {cur} ({items} kalem, dondurulma {frozenAt})', { contract: fm(K.total), cur, items: K.n, frozenAt: dateOut(K.frozenAt) || '—' })],
    ...(P ? [[tOut('Dönem'), `${P.p.start ? dateOut(P.p.start) + ' – ' : ''}${dateOut(P.p.date) || '—'}${P.p.locked ? tOut(' (onaylı)') : tOut(' (taslak)')}`]] : []),
  ], 8.5, 40);
  if (!P) { D.para(tOut('Hak ediş dönemi tanımlanmamış.'), 9); return; }
  if (o.full !== false) {
    D.heading(tOut('Yapılan işler (sözleşme fiyatlarıyla)'), lv + 1);
    const rows = st.contract.items.map((it) => {
      const x = P.items.get(it.id), v = x.it;
      return [v.poz || it.no, v.desc, v.qty == null ? '—' : `${fq(v.qty)} ${unitLabelOut(v.unit)}`, v.price == null ? '—' : fm(v.price, 4), fq(x.prev, it), fq(x.now, it), fq(x.cum, it), fm(x.amtNow), fm(x.amtCum), x.pct == null ? '' : pctOut(f1(x.pct))];
    }).filter((r, k) => { const x = P.items.get(st.contract.items[k].id); return x.cum || x.prev || o.allItems; });
    rows.push({ cells: ['', tOut('Toplam'), '', '', '', '', '', fm(P.work.now), fm(P.work.cum), ''], bold: true });
    D.table([{ t: tOut('Poz'), w: 12 }, { t: tOut('Tanım'), w: 34 }, { t: tOut('Sözl. miktar'), w: 13, align: 'right' }, { t: tOut('B. fiyat'), w: 11, align: 'right' }, { t: tOut('Önceki'), w: 10, align: 'right' },
      { t: tOut('Bu dönem'), w: 10, align: 'right' }, { t: tOut('Kümülatif'), w: 10, align: 'right' }, { t: tOut('Bu dönem tutar'), w: 14, align: 'right' }, { t: tOut('Kümülatif tutar'), w: 14, align: 'right' }, { t: '%', w: 7, align: 'right' }], rows, { pt: 6.6 });
  }
  D.heading(tOut('İcmal'), lv + 1);
  const ic = [];
  for (const [label, k] of icmalRows(I)) {
    if (k === 'ded') { for (const d of I.ded) ic.push([`  ${d.label}`, fm(d.cum), fm(d.prev), fm(d.now)]); continue; }
    ic.push({ cells: [label(I), fm(I.cum[k]), fm(I.prev[k]), icmalNow(I, k, fm)], bold: k === 'pay' || k === 'gross' });
  }
  D.table([{ t: tOut('Kalem'), w: 46 }, { t: tOut('Kümülatif ({cur})', { cur }), w: 18, align: 'right' }, { t: tOut('Önceki ({cur})', { cur }), w: 18, align: 'right' }, { t: tOut('Bu dönem ({cur})', { cur }), w: 18, align: 'right' }], ic, { pt: 7.8 });
  const warns = [...new Set(I.warnings)];
  if (warns.length) { D.heading(tOut('Uyarılar'), lv + 1); for (const w of warns) D.para(`• ${toOut(w)}`, 7.8, { color: '0.6 0.2 0.1', gap: 0.3 }); }
  if (st.template.fictional) D.para(tOut('UYARI: KURGUSAL örnek şablon kullanılıyor — kesinti ve fiyat farkı oranları gerçek değildir.'), 8.5, { bold: true, color: '0.7 0.1 0.1' });
  if (o.diff?.d) writeDiffSection(D, o.diff, st.contract.currency, lv + 1);
}

/** Metraj farkı tablosu */
export function writeDiffSection(D, diff, cur, lv = 2) {
  const d = diff.d;
  cur = d.currency || cur;
  D.heading(tOut('Metraj farkı{label}', { label: diff.label ? ` — ${diff.label}` : '' }), lv);
  const rows = d.rows.filter((r) => r.status !== 'same').map((r) => [itemOut(r), r.poz || '', fq(r.qOld), fq(r.qNew), `${r.dQty > 0 ? '+' : ''}${fq(r.dQty)} ${unitLabelOut(r.unit)}`, r.dAmt == null ? '—' : fm(r.dAmt), tOut(DIFF_STATUS[r.status])]);
  if (!rows.length) { D.para(tOut('Miktar farkı yok.'), 9); return; }
  D.table([{ t: tOut('Kalem'), w: 40 }, { t: tOut('Poz'), w: 12 }, { t: tOut('Eski'), w: 11, align: 'right' }, { t: tOut('Yeni'), w: 11, align: 'right' }, { t: tOut('Δ miktar'), w: 15, align: 'right' }, { t: tOut('Δ tutar ({cur})', { cur }), w: 15, align: 'right' }, { t: tOut('Durum'), w: 10 }], rows, { pt: 7 });
  D.kv([[tOut('Eski tutar'), `${fm(d.totals.old)} ${cur}`], [tOut('Yeni tutar'), `${fm(d.totals.new)} ${cur}`], [tOut('Fark'), `${fm(d.totals.d)} ${cur}${d.totals.pct == null ? '' : ` (${tOut('Keşif artışı')} ${pctOut(fm(d.totals.pct))})`}`],
    ...(d.counts.unpriced ? [[tOut('Fiyatsız kalem'), tOut('{unpriced} (tutara katılmadı)', { unpriced: d.counts.unpriced })]] : [])], 8.5, 40);
}

/** Bağımsız hak ediş belgesi (PDF; o.Doc = DocxDoc: Word) */
export async function buildProgressPdf(st, res, idx, o = {}) {
  const P = res.q[idx];
  const D = new (o.Doc || PdfDoc)({ header: tOut('VoltCAD — Hak ediş'), footer: `${st.meta?.project || st.contract.name || ''} ${P ? tOut('· {no} No\'lu hak ediş', { no: P.p.no }) : ''}`.trim().slice(0, 120), title: tOut('Hak ediş') });
  writeProgressSection(D, st, res, idx, { ...o, level: 1 });
  D.heading(tOut('Kabuller ve sınırlar'), 2);
  for (const n of PROGRESS_NOTES) D.para(tOut(n), 7.8, { color: '0.3 0.3 0.35', gap: 0.4 });
  return D.build();
}
