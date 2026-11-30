// Karşılaştırma raporu (PDF) — saf mantık, DOM yok. Veri: src/compare.js compareDocs sonucu. Düzen motoru: src/pdfdoc.js.
import { PdfDoc } from './pdfdoc.js';
import { KINDS, KIND_LABEL, MATCH_LABEL, summaryText, describeChange, entityLabel, fmtValue, statsOf } from './compare.js';

const num = (v) => (Math.abs(v) < 1e-9 ? '0' : (+v.toFixed(3)).toLocaleString('tr-TR', { maximumFractionDigits: 3 }));
// tür renkleri (PDF rg, 0–1): eklendi yeşil, silindi kırmızı, değişti koyu sarı, taşındı mavi, özellik mor
const RGB = { added: '0.1 0.55 0.2', deleted: '0.8 0.1 0.1', modified: '0.6 0.45 0', moved: '0.1 0.35 0.8', props: '0.5 0.2 0.7' };

/**
 * meta: {a: geçerli çizim adı, b: karşı çizim adı, date, user, maxRows (nesne satırı sınırı, varsayılan 2000)}
 * Dönüş: PDF baytları (Uint8Array)
 */
export async function buildComparePdf(res, meta = {}) {
  const s = res.stats || statsOf(res);
  const D = new PdfDoc({ header: 'VoltCAD — Çizim karşılaştırma raporu', footer: `${meta.a || ''} / ${meta.b || ''}`.slice(0, 120), title: 'Karşılaştırma raporu' });
  D.heading('Çizim karşılaştırma raporu', 1);
  D.kv([
    ['Geçerli çizim (A)', String(meta.a || '—')],
    ['Karşı çizim (B)', String(meta.b || '—')],
    ['Yön', res.reverse ? 'B yeni, A eski (eklendi: yalnız B\'de)' : 'B eski, A yeni (eklendi: yalnız A\'da)'],
    ['Tarih', String(meta.date || new Date().toLocaleString('tr-TR'))],
    ...(meta.user ? [['Kullanıcı', String(meta.user)]] : []),
    ['Tolerans', `${num(res.tol)} çizim birimi`],
    ['Nesne sayısı', `A: ${res.counts.a}, B: ${res.counts.b}, değişmeyen: ${res.counts.same}`],
    ['Eşleme', Object.entries(res.byMatch || {}).map(([k, v]) => `${MATCH_LABEL[k] || k} ${v}`).join(', ') || '—'],
    ...(res.ignore?.length ? [['Yok sayılan', res.ignore.join(', ')]] : []),
  ]);
  if (res.handlesUnrelated) D.para('Not: iki dosyanın tutamaçları (handle) ilişkisiz göründüğü için tutamaç eşlemesi kullanılmadı.', 8.5, { color: '0.45 0.3 0' });
  D.para(summaryText(res), 10, { bold: true });

  D.heading('Özet', 2);
  D.table([{ t: 'Değişiklik', w: 50 }, { t: 'Adet', w: 20, align: 'right' }], [
    ...KINDS.map((k) => ({ cells: [KIND_LABEL[k], String(s[k] || 0)], colors: [RGB[k], null] })),
    ['Öznitelik farkı olan blok', String(s.attribs || 0)],
    ['Katman farkı', String(s.layers || 0)],
    ['Blok tanımı farkı', String(s.blocks || 0)],
    ['Pano satırı farkı', String(s.panelRows || 0)],
  ]);

  const max = meta.maxRows > 0 ? meta.maxRows : 2000;
  if (res.items.length) {
    D.heading('Nesne farkları', 2);
    const rows = res.items.slice(0, max).map((it) => {
      const b = it.bbox;
      const xy = b ? `${num((b[0] + b[2]) / 2)}; ${num((b[1] + b[3]) / 2)}` : '';
      return { cells: [String(it.n), KIND_LABEL[it.kind], entityLabel(it), String(it.layer ?? ''), xy, describeChange(it) || '—'], colors: [null, RGB[it.kind]] };
    });
    D.table([{ t: 'No', w: 9, align: 'right' }, { t: 'Değişiklik', w: 18 }, { t: 'Nesne', w: 26 }, { t: 'Katman', w: 22 }, { t: 'Konum (X; Y)', w: 28 }, { t: 'Ayrıntı', w: 70 }], rows, { pt: 7.5 });
    if (res.items.length > max) D.para(`… ${res.items.length - max} satır daha (tam liste CSV raporunda).`, 8);
  }

  const attr = res.items.filter((it) => it.attribs?.length);
  if (attr.length) {
    D.heading('Blok öznitelik farkları', 2);
    const rows = [];
    for (const it of attr) for (const a of it.attribs) rows.push([String(it.n), entityLabel(it), a.tag, a.from ?? '—', a.to ?? '—']);
    D.table([{ t: 'No', w: 9, align: 'right' }, { t: 'Blok', w: 34 }, { t: 'Etiket', w: 26 }, { t: 'Önce', w: 45 }, { t: 'Sonra', w: 45 }], rows.slice(0, max), { pt: 7.5 });
  }

  if (res.layers.length) {
    D.heading('Katman farkları', 2);
    D.table([{ t: 'Katman', w: 40 }, { t: 'Değişiklik', w: 20 }, { t: 'Ayrıntı', w: 100 }],
      res.layers.map((L) => ({ cells: [L.name, KIND_LABEL[L.kind], L.fields.map((f) => `${f.label}: ${fmtValue(f.from)} → ${fmtValue(f.to)}`).join(' · ') || '—'], colors: [null, RGB[L.kind]] })), { pt: 7.5 });
  }
  if (res.blocks.length) {
    D.heading('Blok tanımı farkları', 2);
    D.table([{ t: 'Blok', w: 60 }, { t: 'Değişiklik', w: 25 }, { t: 'Nesne sayısı (önce → sonra)', w: 60 }],
      res.blocks.map((b) => ({ cells: [b.name, KIND_LABEL[b.kind], res.reverse ? `${b.countA} → ${b.countB}` : `${b.countB} → ${b.countA}`], colors: [null, RGB[b.kind]] })), { pt: 7.5 });
  }
  if (res.panels.length) {
    D.heading('Pano cetveli farkları', 2);
    for (const p of res.panels) {
      D.para(`${p.name} — ${KIND_LABEL[p.kind]}`, 9.5, { bold: true });
      const rows = [];
      for (const f of p.props) rows.push(['Pano', '', f.key, fmtValue(f.from), fmtValue(f.to)]);
      for (const r of p.rows.added) rows.push({ cells: [KIND_LABEL.added, String(r.no ?? ''), String(r.desc ?? ''), '—', `${r.P ?? ''} kW`], colors: [RGB.added] });
      for (const r of p.rows.deleted) rows.push({ cells: [KIND_LABEL.deleted, String(r.no ?? ''), String(r.desc ?? ''), `${r.P ?? ''} kW`, '—'], colors: [RGB.deleted] });
      for (const c of p.rows.changed) rows.push({ cells: [KIND_LABEL.modified, String(c.no), c.field, fmtValue(c.from), fmtValue(c.to)], colors: [RGB.modified] });
      if (rows.length) D.table([{ t: 'Satır', w: 20 }, { t: 'No', w: 12 }, { t: 'Alan / açıklama', w: 46 }, { t: 'Önce', w: 40 }, { t: 'Sonra', w: 40 }], rows, { pt: 7.5 });
    }
  }
  D.para('Karşılaştırma yalnız model alanını kapsar; paftalar, kısıtlamalar ve gruplar karşılaştırılmaz. Ayrıntı: VoltCAD belgeleri, docs/features/compare.md.', 7.5, { color: '0.4 0.4 0.45' });
  return D.build();
}
