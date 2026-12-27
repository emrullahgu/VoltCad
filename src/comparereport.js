// Karşılaştırma raporu (PDF) — saf mantık, DOM yok. Veri: src/compare.js compareDocs sonucu. Düzen motoru: src/pdfdoc.js.
import { fieldLabelOut } from './panelfields.js';
import { PdfDoc } from './pdfdoc.js';
import { KINDS, kindLabelOut, matchLabelOut, summaryText, describeChange, entityLabel, fmtValue, fieldLabel, statsOf } from './compare.js';
import { tOut, numLocale, getOutLang, tcOut } from './i18n.js';
import { dateOut } from './i18nout.js';

const num = (v) => (Math.abs(v) < 1e-9 ? '0' : (+v.toFixed(3)).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: 3 }));
// tür renkleri (PDF rg, 0–1): eklendi yeşil, silindi kırmızı, değişti koyu sarı, taşındı mavi, özellik mor
const RGB = { added: '0.1 0.55 0.2', deleted: '0.8 0.1 0.1', modified: '0.6 0.45 0', moved: '0.1 0.35 0.8', props: '0.5 0.2 0.7' };

/**
 * meta: {a: geçerli çizim adı, b: karşı çizim adı, date, user, maxRows (nesne satırı sınırı, varsayılan 2000)}
 * Dönüş: PDF baytları (Uint8Array)
 */
export async function buildComparePdf(res, meta = {}) {
  const s = res.stats || statsOf(res);
  // rapor metinleri belgenin çıktı dilinde (tOut); arayüz dilindeki KIND_LABEL / MATCH_LABEL kullanılmaz
  const KIND_LABEL = kindLabelOut(), MATCH_LABEL = matchLabelOut(), O = { out: true };
  const fv = (v) => fmtValue(v, 60, O);
  const D = new PdfDoc({ header: tOut('VoltCAD — Çizim karşılaştırma raporu'), footer: `${meta.a || ''} / ${meta.b || ''}`.slice(0, 120), title: tOut('Karşılaştırma raporu') });
  D.heading(tOut('Çizim karşılaştırma raporu'), 1);
  D.kv([
    [tOut('Geçerli çizim (A)'), String(meta.a || '—')],
    [tOut('Karşı çizim (B)'), String(meta.b || '—')],
    [tcOut('doğrultu', 'Yön'), res.reverse ? tOut('B yeni, A eski (eklendi: yalnız B\'de)') : tOut('B eski, A yeni (eklendi: yalnız A\'da)')],
    [tOut('Tarih'), dateOut(meta.date) || new Date().toLocaleString(numLocale(getOutLang()))],
    ...(meta.user ? [[tOut('Kullanıcı'), String(meta.user)]] : []),
    [tOut('Tolerans'), tOut('{tol} çizim birimi', { tol: num(res.tol) })],
    [tOut('Nesne sayısı'), tOut('A: {a}, B: {b}, değişmeyen: {same}', { a: res.counts.a, b: res.counts.b, same: res.counts.same })],
    [tOut('Eşleme'), Object.entries(res.byMatch || {}).map(([k, v]) => `${MATCH_LABEL[k] || k} ${v}`).join(', ') || '—'],
    ...(res.ignore?.length ? [[tOut('Yok sayılan'), res.ignore.join(', ')]] : []),
  ]);
  if (res.handlesUnrelated) D.para(tOut('Not: iki dosyanın tanıtıcıları (handle) ilişkisiz göründüğü için tanıtıcı eşlemesi kullanılmadı.'), 8.5, { color: '0.45 0.3 0' });
  D.para(summaryText(res, O), 10, { bold: true });

  D.heading(tOut('Özet'), 2);
  D.table([{ t: tOut('Değişiklik'), w: 50 }, { t: tOut('Adet'), w: 20, align: 'right' }], [
    ...KINDS.map((k) => ({ cells: [KIND_LABEL[k], String(s[k] || 0)], colors: [RGB[k], null] })),
    [tOut('Öznitelik farkı olan blok'), String(s.attribs || 0)],
    [tOut('Katman farkı'), String(s.layers || 0)],
    [tOut('Blok tanımı farkı'), String(s.blocks || 0)],
    [tOut('Pano satırı farkı'), String(s.panelRows || 0)],
    [tOut('Pano özelliği farkı'), String(s.panelProps || 0)],
  ]);

  const max = meta.maxRows > 0 ? meta.maxRows : 2000;
  if (res.items.length) {
    D.heading(tOut('Nesne farkları'), 2);
    const rows = res.items.slice(0, max).map((it) => {
      const b = it.bbox;
      const xy = b ? `${num((b[0] + b[2]) / 2)}; ${num((b[1] + b[3]) / 2)}` : '';
      return { cells: [String(it.n), KIND_LABEL[it.kind], entityLabel(it), String(it.layer ?? ''), xy, describeChange(it, O) || '—'], colors: [null, RGB[it.kind]] };
    });
    D.table([{ t: tOut('No'), w: 9, align: 'right' }, { t: tOut('Değişiklik'), w: 18 }, { t: tOut('Nesne'), w: 26 }, { t: tOut('Katman'), w: 22 }, { t: tOut('Konum (X; Y)'), w: 28 }, { t: tOut('Ayrıntı'), w: 70 }], rows, { pt: 7.5 });
    if (res.items.length > max) D.para(tOut('… {n} satır daha (tam liste CSV raporunda).', { n: res.items.length - max }), 8);
  }

  const attr = res.items.filter((it) => it.attribs?.length);
  if (attr.length) {
    D.heading(tOut('Blok öznitelik farkları'), 2);
    const rows = [];
    for (const it of attr) for (const a of it.attribs) rows.push([String(it.n), entityLabel(it), a.tag, a.from ?? '—', a.to ?? '—']);
    D.table([{ t: tOut('No'), w: 9, align: 'right' }, { t: tOut('Blok'), w: 34 }, { t: tcOut('öznitelik', 'Etiket'), w: 26 }, { t: tOut('Önce'), w: 45 }, { t: tOut('Sonra'), w: 45 }], rows.slice(0, max), { pt: 7.5 });
    if (rows.length > max) D.para(tOut('… {n} satır daha (tam liste CSV raporunda).', { n: rows.length - max }), 8);
  }

  if (res.layers.length) {
    D.heading(tOut('Katman farkları'), 2);
    D.table([{ t: tOut('Katman'), w: 40 }, { t: tOut('Değişiklik'), w: 20 }, { t: tOut('Ayrıntı'), w: 100 }],
      res.layers.map((L) => ({ cells: [L.name, KIND_LABEL[L.kind], L.fields.map((f) => `${fieldLabel(f, { out: true, layer: true })}: ${fv(f.from)} → ${fv(f.to)}`).join(' · ') || '—'], colors: [null, RGB[L.kind]] })), { pt: 7.5 });
  }
  if (res.blocks.length) {
    D.heading(tOut('Blok tanımı farkları'), 2);
    D.table([{ t: tOut('Blok'), w: 60 }, { t: tOut('Değişiklik'), w: 25 }, { t: tOut('Nesne sayısı (önce → sonra)'), w: 60 }],
      res.blocks.map((b) => ({ cells: [b.name, KIND_LABEL[b.kind], res.reverse ? `${b.countA} → ${b.countB}` : `${b.countB} → ${b.countA}`], colors: [null, RGB[b.kind]] })), { pt: 7.5 });
  }
  if (res.panels.length) {
    D.heading(tOut('Pano cetveli farkları'), 2);
    for (const p of res.panels) {
      D.para(`${p.name} — ${KIND_LABEL[p.kind]}`, 9.5, { bold: true });
      const rows = [];
      for (const f of p.props) rows.push([tOut('Pano'), '', fieldLabelOut(f.key), fv(f.from), fv(f.to)]);
      for (const r of p.rows.added) rows.push({ cells: [KIND_LABEL.added, String(r.no ?? ''), String(r.desc ?? ''), '—', `${r.P ?? ''} kW`], colors: [RGB.added] });
      for (const r of p.rows.deleted) rows.push({ cells: [KIND_LABEL.deleted, String(r.no ?? ''), String(r.desc ?? ''), `${r.P ?? ''} kW`, '—'], colors: [RGB.deleted] });
      for (const c of p.rows.changed) rows.push({ cells: [KIND_LABEL.modified, String(c.no), fieldLabelOut(c.field), fv(c.from), fv(c.to)], colors: [RGB.modified] });
      if (rows.length) D.table([{ t: tOut('Satır'), w: 20 }, { t: tOut('No'), w: 12 }, { t: tOut('Alan / açıklama'), w: 46 }, { t: tOut('Önce'), w: 40 }, { t: tOut('Sonra'), w: 40 }], rows, { pt: 7.5 });
    }
  }
  D.para(tOut('Karşılaştırma yalnız model alanını kapsar; paftalar, kısıtlamalar ve gruplar karşılaştırılmaz.'), 7.5, { color: '0.4 0.4 0.45' });
  return D.build();
}
