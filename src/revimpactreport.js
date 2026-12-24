// Revizyon etki raporu (PDF) — saf mantık, DOM yok. Veri: src/revimpact.js revisionImpact sonucu. Düzen motoru: src/pdfdoc.js.
// İlk sayfa tek bakışta okunacak biçimde: özet, yük ve keşif farkı, yeniden yapılacak hesaplar; ayrıntılar sonraki bölümlerde.
import { PdfDoc } from './pdfdoc.js';
import { kindLabelOut, KINDS } from './compare.js';
import { fmtNum, fmtVal, fieldLabelOut, SUMMARY_LABELS, hasChanges } from './revimpact.js';
import { tOut, numLocale, getOutLang } from './i18n.js';
import { toOut, srcOut, pctOut, itemOut } from './i18nout.js';
import { unitLabelOut } from './prices.js';

const RGB = { added: '0.1 0.55 0.2', deleted: '0.8 0.1 0.1', modified: '0.6 0.45 0', moved: '0.1 0.35 0.8', props: '0.5 0.2 0.7', removed: '0.8 0.1 0.1', changed: '0.6 0.45 0', result: '0.35 0.35 0.4' };
const RED = '0.75 0.1 0.1', GREEN = '0.1 0.5 0.2', MUTED = '0.4 0.4 0.45';
const signed = (v, d = 2) => (v == null ? '—' : `${v > 0 ? '+' : ''}${fmtNum(v, d)}`);
const STATUS = () => ({ added: tOut('Eklendi'), removed: tOut('Kalktı'), changed: tOut('Değişti'), same: tOut('Aynı') });

/**
 * meta: {old: eski revizyon adı, new: yeni revizyon adı, project, date, user, revOld, revNew, maxRows (varsayılan 400)}
 * Dönüş: PDF baytları (Uint8Array)
 */
export async function buildRevImpactPdf(imp, meta = {}) {
  const K = kindLabelOut(), ST = STATUS();
  const max = meta.maxRows > 0 ? meta.maxRows : 400;
  const D = new PdfDoc({ header: tOut('VoltCAD — Revizyon etki raporu'), footer: `${meta.project || ''} · ${meta.old || ''} → ${meta.new || ''}`.slice(0, 120), title: tOut('Revizyon etki raporu') });
  D.heading(tOut('Revizyon etki raporu'), 1);
  D.kv([
    ...(meta.project ? [[tOut('Proje'), String(meta.project)]] : []),
    [tOut('Eski revizyon (referans)'), `${meta.old || '—'}${meta.revOld ? ` (Rev. ${meta.revOld})` : ''}`],
    [tOut('Yeni revizyon'), `${meta.new || '—'}${meta.revNew ? ` (Rev. ${meta.revNew})` : ''}`],
    [tOut('Tarih'), String(meta.date || new Date(meta.at || Date.now()).toLocaleString(numLocale(getOutLang())))],
    ...(meta.user ? [[tOut('Hazırlayan'), String(meta.user)]] : []),
  ]);
  D.para(imp.summary || '', 10.5, { bold: true });
  for (const w of imp.warnings || []) D.para(toOut(w), 8.5, { color: '0.55 0.35 0' });

  // ---- tek bakışta: yük ve keşif
  D.heading(tOut('Özet'), 2);
  const L = imp.loads || {};
  const rows = [];
  if (L.before && L.after) {
    rows.push([tOut('Pano sayısı'), String(L.before.panels), String(L.after.panels), signed(L.after.panels - L.before.panels, 0)]);
    rows.push([tOut('Devre sayısı'), String(L.before.circuits), String(L.after.circuits), signed(L.after.circuits - L.before.circuits, 0)]);
    rows.push([tOut('Kurulu güç ΣPk (kW)'), fmtNum(L.before.Pinst), fmtNum(L.after.Pinst), signed(L.dPinst)]);
    rows.push({ cells: [tOut('Talep gücü (kW)'), fmtNum(L.before.Pt), fmtNum(L.after.Pt), `${signed(L.dPt)}${L.pctPt != null ? ` (${pctOut(fmtNum(L.pctPt, 1))})` : ''}`], colors: [null, null, null, L.dPt > 1e-6 ? RED : L.dPt < -1e-6 ? GREEN : null] });
  }
  if (imp.drawing) rows.push([tOut('Çizim nesnesi'), String(imp.drawing.counts.b), String(imp.drawing.counts.a), tOut('{n} fark', { n: imp.drawing.total })]);
  const B = imp.boq;
  if (B?.totals && (B.counts.priced > 0)) rows.push({ cells: [tOut('Keşif tutarı ({cur})', { cur: B.currency || '' }), fmtNum(B.totals.old), fmtNum(B.totals.new), `${signed(B.totals.d)}${B.totals.pct != null ? ` (${pctOut(fmtNum(B.totals.pct, 2))})` : ''}`], colors: [null, null, null, B.totals.d > 0.005 ? RED : B.totals.d < -0.005 ? GREEN : null] });
  if (rows.length) D.table([{ t: tOut('Büyüklük'), w: 60 }, { t: tOut('Eski'), w: 34, align: 'right' }, { t: tOut('Yeni'), w: 34, align: 'right' }, { t: tOut('Fark'), w: 46, align: 'right' }], rows);
  if (B && B.counts.unpriced > 0) D.para(tOut('{n} metraj kaleminin birim fiyatı yok: tutar farkı yalnız fiyatı bilinen kalemleri kapsar (MALIYET ile fiyat eşleyin).', { n: B.counts.unpriced }), 8, { color: MUTED });

  // ---- yeniden yapılacaklar
  D.heading(tOut('Yeniden yapılması gereken hesaplar ve raporlar'), 2);
  if (!imp.redo.length) D.para(tOut('Yeniden yapılması gereken hesap yok.'), 9.5);
  else {
    D.table([{ t: tOut('Hesap / rapor'), w: 62 }, { t: tOut('Komut'), w: 26 }, { t: tOut('Neden (ilk gerekçe)'), w: 86 }],
      imp.redo.map((c) => [c.label, c.cmd || '', `${c.reasons[0]?.text || ''}${c.reasons.length > 1 ? tOut(' (+{n} gerekçe)', { n: c.reasons.length - 1 }) : ''}`]), { pt: 8 });
  }

  if (!hasChanges(imp)) { return D.build(); }

  // ---- kablo / kesit değişiklikleri
  if (imp.cables.length || imp.undersized?.length) {
    D.heading(tOut('Kablo ve kesit değişiklikleri'), 2);
    const dirTxt = { up: tOut('büyüdü'), down: tOut('küçüldü'), type: tOut('tip / ad') };
    if (imp.cables.length) {
      D.table([{ t: tOut('Pano'), w: 26 }, { t: tOut('Devre'), w: 16 }, { t: tOut('Açıklama'), w: 40 }, { t: tOut('Önce'), w: 34 }, { t: tOut('Sonra'), w: 34 }, { t: tOut('Yön'), w: 24 }],
        imp.cables.slice(0, max).map((c) => ({ cells: [c.panel, c.feeder ? tOut('besleme') : c.circuit, c.desc, c.from || '—', c.to || '—', dirTxt[c.dir] || ''], colors: [null, null, null, null, null, c.dir === 'down' ? RED : c.dir === 'up' ? GREEN : null] })), { pt: 8 });
    }
    if (imp.undersized?.length) {
      D.para(tOut('Yük değişikliği nedeniyle kesiti yetersiz kalan devreler (yeni revizyon):'), 9, { bold: true, color: RED });
      D.table([{ t: tOut('Pano'), w: 30 }, { t: tOut('Devre'), w: 18 }, { t: tOut('Açıklama'), w: 50 }, { t: tOut('Kablo'), w: 36 }, { t: tOut('Gereken kesit'), w: 40, align: 'right' }],
        imp.undersized.slice(0, max).map((u) => [u.panel, u.circuit, u.desc, u.cable || `${fmtNum(u.S)} mm²`, `${fmtNum(u.Sneed)} mm²`]), { pt: 8 });
    }
  }

  // ---- pano farkları
  if (imp.panels.length) {
    D.heading(tOut('Pano ve devre farkları'), 2);
    for (const p of imp.panels) {
      const kindTxt = p.kind === 'result' ? tOut('yalnız hesap sonucu değişti') : K[p.kind] || p.kind;
      D.para(`${p.name} — ${kindTxt}`, 10, { bold: true, color: RGB[p.kind] || null });
      if (p.before || p.after) {
        const sr = [];
        for (const [k, lbl] of Object.entries(SUMMARY_LABELS)) {
          const a = p.before?.[k], b = p.after?.[k];
          if (a == null && b == null) continue;
          const d = a != null && b != null ? b - a : null;
          if (d != null && Math.abs(d) < 1e-6 && p.kind === 'modified') continue;
          sr.push([tOut(lbl), fmtNum(a, 3), fmtNum(b, 3), d == null ? '' : signed(d, 3)]);
        }
        if (sr.length) D.table([{ t: tOut('Sonuç'), w: 60 }, { t: tOut('Eski'), w: 34, align: 'right' }, { t: tOut('Yeni'), w: 34, align: 'right' }, { t: tOut('Fark'), w: 34, align: 'right' }], sr, { pt: 7.5 });
      }
      const rr = [];
      for (const f of p.props) rr.push([tOut('Pano'), '', fieldLabelOut(String(f.key).split('.')[0]), fmtVal(f.from), fmtVal(f.to)]);
      for (const r of p.rows.added) rr.push({ cells: [K.added, String(r.no ?? ''), String(r.desc ?? ''), '—', `${fmtNum(+r.P || 0)} kW · ${r.cable || ''}`], colors: [RGB.added] });
      for (const r of p.rows.deleted) rr.push({ cells: [K.deleted, String(r.no ?? ''), String(r.desc ?? ''), `${fmtNum(+r.P || 0)} kW · ${r.cable || ''}`, '—'], colors: [RGB.deleted] });
      for (const c of p.rows.changed) rr.push({ cells: [K.modified, String(c.no), fieldLabelOut(c.field), fmtVal(c.from), fmtVal(c.to)], colors: [RGB.modified] });
      if (rr.length) D.table([{ t: tOut('Satır'), w: 22 }, { t: tOut('No'), w: 12 }, { t: tOut('Alan / açıklama'), w: 46 }, { t: tOut('Önce'), w: 46 }, { t: tOut('Sonra'), w: 46 }], rr.slice(0, max), { pt: 7.5 });
      // devre hesap sonuçları (akım, %e, Σ%e, In)
      const cr = p.circuits.filter((c) => c.before && c.after).map((c) => [c.no, c.desc,
        `${fmtNum(c.before.I, 1)} → ${fmtNum(c.after.I, 1)}`, `${fmtNum(c.before.In, 0)} → ${fmtNum(c.after.In, 0)}`,
        `${fmtNum(c.before.pct, 2)} → ${fmtNum(c.after.pct, 2)}`, `${fmtNum(c.before.cum, 2)} → ${fmtNum(c.after.cum, 2)}`]);
      if (cr.length) D.table([{ t: tOut('No'), w: 12 }, { t: tOut('Devre'), w: 40 }, { t: 'Ib (A)', w: 30 }, { t: 'In (A)', w: 24 }, { t: '%e', w: 32 }, { t: 'Σ%e', w: 32 }], cr.slice(0, max), { pt: 7.5 });
    }
  }

  // ---- uygunsuzluklar
  const F = imp.findings;
  if (F && (F.added.length || F.resolved.length)) {
    D.heading(tOut('Uygunsuzluklar'), 2);
    D.para(tOut('Pano denetimi: eski revizyonda {a}, yeni revizyonda {b} uygunsuzluk / uyarı.', { a: F.before, b: F.after }), 9);
    const fr = [
      ...F.added.map((f) => ({ cells: [tOut('Yeni'), f.code, [f.panel, f.circuit].filter((x) => x != null).join('/'), toOut(f.message)], colors: [RED] })),
      ...F.resolved.map((f) => ({ cells: [tOut('Giderildi'), f.code, [f.panel, f.circuit].filter((x) => x != null).join('/'), toOut(f.message)], colors: [GREEN] })),
    ];
    D.table([{ t: tOut('Durum'), w: 20 }, { t: tOut('Kod'), w: 24 }, { t: tOut('Yer'), w: 24 }, { t: tOut('Açıklama'), w: 106 }], fr.slice(0, max), { pt: 7.5 });
  }

  // ---- metraj farkı
  if (B?.rows?.length) {
    D.heading(tOut('Metraj ve keşif farkı'), 2);
    const cur = B.currency || '';
    D.table([{ t: tOut('Kalem'), w: 62 }, { t: tOut('Birim'), w: 12 }, { t: tOut('Eski'), w: 20, align: 'right' }, { t: tOut('Yeni'), w: 20, align: 'right' }, { t: tOut('Δ'), w: 20, align: 'right' }, { t: tOut('Δ tutar ({cur})', { cur }), w: 26, align: 'right' }, { t: tOut('Durum'), w: 16 }],
      B.rows.slice(0, max).map((r) => ({ cells: [`${srcOut(r.cat)} / ${itemOut(r)}`, unitLabelOut(r.unit), fmtNum(r.qOld, 3), fmtNum(r.qNew, 3), signed(r.dQty, 3), r.dAmt == null ? '—' : signed(r.dAmt), ST[r.status] || r.status], colors: [null, null, null, null, null, null, RGB[r.status] || null] })), { pt: 7.5 });
    if (B.rows.length > max) D.para(tOut('… {n} satır daha (tam liste CSV raporunda).', { n: B.rows.length - max }), 8);
  }

  // ---- çizim farkı (katman bazında)
  if (imp.drawing?.total) {
    D.heading(tOut('Çizim farkı (katman bazında)'), 2);
    D.table([{ t: tOut('Katman'), w: 54 }, ...KINDS.map((k) => ({ t: K[k], w: 22, align: 'right' }))],
      imp.drawing.layers.slice(0, max).map((L) => [L.layer, ...KINDS.map((k) => String(L[k] || 0))]), { pt: 7.5 });
  }

  // ---- tüm gerekçeler
  if (imp.redo.some((c) => c.reasons.length > 1)) {
    D.heading(tOut('Gerekçelerin tamamı'), 2);
    for (const c of imp.redo) {
      D.para(c.label, 9, { bold: true });
      for (const r of c.reasons.slice(0, 60)) D.para(`• ${toOut(r.text)}`, 8, { indent: 3, gap: 0.6 });
      if (c.reasons.length > 60) D.para(tOut('… {n} gerekçe daha', { n: c.reasons.length - 60 }), 8, { indent: 3 });
    }
  }
  D.para(tOut('Bu rapor iki revizyonun çizim, pano cetveli ve metraj verisini karşılaştırır; hesapları yeniden yapmaz, hangi hesabın yenilenmesi gerektiğini gösterir. Eşleme pano adı ve devre numarasıyla yapılır. Ayrıntı: VoltCAD belgeleri, docs/features/revimpact.md.'), 7.5, { color: MUTED });
  return D.build();
}
