// Metraj (METRAJ) belgeleri: XLSX, PDF ve Word — saf mantık, DOM yok. Belge: docs/features/reports.md § Metraj belgeleri
// Girdi src/boq.js projectBoq() sonucudur; metinleri zaten belgenin çıktı dilindedir.
import { PdfDoc } from './pdfdoc.js';
import { writeXlsx } from './xlsx.js';
import { tOut, numLocale, getOutLang } from './i18n.js';
import { dateOut } from './i18nout.js';
import { round } from './report-round.js';

const HEAD = () => [tOut('Grup'), tOut('Kalem'), tOut('Miktar'), tOut('Birim'), tOut('Not')];
const qty3 = (v) => round(+v || 0, 3);

/** Excel çalışma kitabı; miktarlar sayı hücresidir */
export function boqXlsx(b) {
  return writeXlsx([{
    name: tOut('Metraj'), widths: [22, 52, 12, 10, 44], freeze: true, landscape: true, wrap: true, autoFilter: true, filterRows: b.rows.length,
    rows: [HEAD(), ...b.rows.map((r) => [r.grp, r.item, qty3(r.qty), r.unit, r.note || '']), [], ...b.notes.map((n) => [tOut('Not'), n])],
  }], { title: tOut('Metraj / keşif özeti') });
}

/**
 * Metraj belgesi (PDF; o.Doc = DocxDoc: Word).
 * @param {{rows: object[], notes: string[]}} b projectBoq()
 * @param {{Doc?: Function, project?: string, location?: string, author?: string, date?: string, drawing?: string}} o
 * @returns {Promise<Uint8Array>}
 */
export async function boqDocument(b, o = {}) {
  const title = tOut('Metraj / keşif özeti'), date = dateOut(o.date);
  const D = new (o.Doc || PdfDoc)({ title: o.project ? `${o.project} — ${title}` : title, header: [o.project, title].filter(Boolean).join(' — ').slice(0, 120), footer: [o.author, date, 'VoltCAD'].filter(Boolean).join(' · ').slice(0, 120) });
  const q = (v) => qty3(v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: 3 });
  D.bookmark(title, 0);
  D.heading(title, 1);
  D.kv([[tOut('Proje'), o.project], [tOut('Yer'), o.location], [tOut('Çizim'), o.drawing], [tOut('Hazırlayan'), o.author], [tOut('Tarih'), date]].filter(([, v]) => v), 9, 40);
  D.space(2);
  const rows = [];
  let grp = null, n = 0;
  for (const r of b.rows) {
    if (r.grp !== grp) { grp = r.grp; rows.push({ cells: ['', grp, '', '', ''], bold: true, fill: '0.92 0.94 0.97' }); }
    rows.push([String(++n), r.item, q(r.qty), r.unit, r.note || '']);
  }
  if (rows.length) D.table([{ t: tOut('No'), w: 6 }, { t: tOut('Kalem'), w: 50 }, { t: tOut('Miktar'), w: 12, align: 'right' }, { t: tOut('Birim'), w: 9 }, { t: tOut('Not'), w: 27 }], rows, { pt: 8, zebra: false });
  else D.para(tOut('Metraj kalemi yok.'), 9.5);
  if (b.notes.length) { D.heading(tOut('Notlar'), 2); for (const x of b.notes) D.para(x, 7.8, { color: '0.3 0.3 0.35', gap: 0.4 }); }
  return D.build();
}
