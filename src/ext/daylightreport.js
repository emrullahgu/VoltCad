// Gün ışığı raporu (Dalga 4, dl-ui): GUNISIGI sonuçlarından rapor modeli, PDF bölümü / bağımsız PDF ve CSV.
// DOM'suz ve kayıtsız modüldür (ext-api'ye kayıt yapmaz); kayıtlar src/ext/daylight.js'tedir. Boş veriyle de çalışır.
// Raporda standartlara yalnız ATIF yapılır; standart tabloları / metinleri kopyalanmaz. Belge: docs/features/daylight.md
import { PdfDoc } from '../pdfdoc.js';
import { makeScale, rasterRGBA, legendTicks, colorAt, niceStep, fmtVal } from '../light/falsecolor.js';
import { tOut, N_, numLocale, getOutLang } from '../i18n.js';

/** Kaynaklar (yalnız atıf; madde numaraları doğrulanmalı olanlar işaretlidir) */
export const REFERENCES = Object.freeze([
  N_('EN 17037:2018+A1:2021 Binalarda gün ışığı — gün ışığı faktörü tanımı; Ek A: D = E / Ev,d,med (değerlendirme bu raporda yapılmaz)'),
  N_('ISO 15469:2004 / CIE S 011/E:2003 — gök parıltı dağılımı (CIE kapalı gök)'),
  N_('BRE BR 209 ve BRE Digest 309/310 — bölünmüş akı ve ortalama DF formül yapısı (baskı doğrulanmalı; çizelgeler kullanılmadı)'),
  N_('Littlefair P. J., BRE IP 15/88 — ortalama gün ışığı faktörü (künye doğrulanmalı)'),
  N_('EN 12464-1:2021 — ızgara aralığı bağıntısı p = 0,2·5^log10(d) (madde numarası doğrulanmalı)'),
]);
export const ASSUMPTIONS = Object.freeze([
  N_('Gök bileşeni (SC) pencere çokgeni üzerinden sayısal tümlevle hesaplanır; dış yansıyan bileşen (ERC) yalnız tanımlı dış engellerle oluşur.'),
  N_('İç yansıyan bileşen (IRC) BRE bölünmüş akı yöntemiyle oda boyunca düzgün alınır; gerçekte pencereden uzaklaştıkça azalır.'),
  N_('Oda içi engeller (mobilya, kolon) ve içbükey odalarda duvar gölgesi hesaba katılmaz.'),
  N_('Nokta ortalaması ile Littlefair ortalama DF farklı yöntemlerdir; birbirinin yerine kullanılmamalıdır.'),
  N_('Pencere geçirgenliği τ ODA açıklık tanımından, bakım ve çerçeve katsayıları GUNISIGI ayarlarından gelir; değerler proje kabulüdür.'),
  N_('Sonuçlar tasarım aşaması içindir, sertifikalı değildir.'),
]);

const outLoc = () => numLocale(getOutLang());
/** Çıktı dilinde sayı */
export const fmtO = (v, d = 2) => (Number.isFinite(+v) && v !== null ? (+v).toLocaleString(outLoc(), { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
const pct = (fr) => (Number.isFinite(fr) ? `${fmtO(100 * fr, 0)}` : '—');

/**
 * Rapor modeli (saf).
 * @param {{results?: object[], settings?: object, climate?: {Evdmed, source, name}|null, climateError?: string,
 *   engines?: {id, label}[], title?: string, date?: string}} input results: daylight.js sonuçları (stale: bayatlık nedeni)
 * @returns {{title, date, rows: object[], thresholds: number[], climate, climateLine, settingsRows: string[][],
 *   assumptions: string[], references: string[], warnings: string[], empty: boolean}}
 */
export function buildDaylightModel(input = {}) {
  const s = input.settings || {};
  const thresholds = Array.isArray(s.thresholds) ? s.thresholds.filter((x) => Number.isFinite(+x)).map(Number) : [];
  const label = (id) => { const e = (input.engines || []).find((x) => x.id === id); return e ? tOut(e.label) : String(id || '—'); };
  const rows = (Array.isArray(input.results) ? input.results : []).filter((r) => r && r.stats).map((r) => {
    const st = r.stats;
    return {
      room: String(r.roomName || r.roomId || '—'), roomId: String(r.roomId ?? ''), engine: r.engine, engineLabel: label(r.engine),
      count: st.count | 0, mean: st.mean, median: st.median, min: st.min, max: st.max, uniformity: st.uniformity, above: { ...(st.above || {}) },
      avg: r.avg, irc: r.irc, floorArea: r.geometry?.floorArea, windowArea: r.geometry?.windowArea, stale: r.stale || '', at: r.at || '',
      meanTxt: fmtO(st.mean), minTxt: fmtO(st.min), warnings: Array.isArray(r.warnings) ? r.warnings.slice(0, 10) : [], field: r.field || null, sky: r.sky || '',
    };
  }).sort((a, b) => a.room.localeCompare(b.room));
  const c = input.climate;
  const climateLine = c && c.Evdmed > 0
    ? tOut('Ev,d,med = {v} lx ({src}) — yalnız lx gösterimi için', { v: fmtO(c.Evdmed, 0), src: c.source === 'manual' ? tOut('elle girilen') : c.name || tOut('iklim verisi') })
    : tOut('İklim verisi yok ({reason}) — rapor yalnız DF verir', { reason: input.climateError || tOut('tanımlı değil') });
  const settingsRows = [
    [tOut('Gök'), s.sky === 'uniform' ? tOut('Düzgün gök') : tOut('CIE kapalı gök')],
    [tOut('Izgara aralığı'), Number(s.spacing) > 0 ? `${fmtO(s.spacing)} m` : tOut('otomatik')],
    [tOut('Kenar şeridi'), `${fmtO(s.border)} m`],
    [tOut('Bakım / çerçeve katsayısı'), `${fmtO(s.maintenance)} / ${fmtO(s.frame)}`],
    [tOut('Dış engel açısı α'), `${fmtO(s.obstructionAngle, 0)}°`],
    [tOut('Engel parıltı oranı r / dış zemin ρ'), `${fmtO(s.obstructionRatio)} / ${fmtO(s.groundReflectance)} (${tOut('doğrulanmalı')})`],
  ];
  const warnings = [];
  for (const r of rows) for (const w of r.warnings) warnings.push(`${r.room}: ${w}`);
  return {
    title: input.title || tOut('Gün ışığı faktörü raporu'), date: input.date || new Date().toISOString().slice(0, 10), rows, thresholds,
    climate: c || null, climateLine, settingsRows, assumptions: ASSUMPTIONS.map((a) => tOut(a)), references: REFERENCES.map((r) => tOut(r)),
    warnings: warnings.slice(0, 60), empty: rows.length === 0,
  };
}

/** Sonuç tablosu satırları (PDF ve CSV ortak) */
function tableRows(M) {
  return M.rows.map((r) => [
    r.stale ? tOut('{name} (bayat)', { name: r.room }) : r.room, r.engineLabel, String(r.count), fmtO(r.mean), fmtO(r.median), fmtO(r.min), fmtO(r.max), fmtO(r.uniformity),
    fmtO(r.avg), ...M.thresholds.map((th) => pct(r.above?.[th])),
  ]);
}
function tableCols(M) {
  return [{ t: tOut('Oda'), w: 22 }, { t: tOut('Motor'), w: 20 }, { t: tOut('Nokta'), w: 8, align: 'right' }, { t: tOut('Ort. %'), w: 9, align: 'right' }, { t: tOut('Ortanca %'), w: 10, align: 'right' },
    { t: tOut('Min %'), w: 8, align: 'right' }, { t: tOut('Maks %'), w: 9, align: 'right' }, { t: tOut('Min/ort'), w: 9, align: 'right' }, { t: tOut('Littlefair %'), w: 11, align: 'right' },
    ...M.thresholds.map((th) => ({ t: tOut('≥{th} % alan', { th: fmtO(th, th % 1 ? 1 : 0) }), w: 10, align: 'right' }))];
}

/**
 * Rapor bölümünü PdfDoc-benzeri D'ye yazar (heading, para, kv, table, image, ensure). Boş modelde bilgi satırı yazar.
 * @param {object} D @param {object} M buildDaylightModel @param {{level?: number, fields?: boolean}} [o]
 */
export function writeDaylightSection(D, M, { level = 1, fields = false } = {}) {
  D.heading(M.title, level);
  if (M.empty) { D.para(tOut('Gün ışığı hesabı yapılmamış: GUNISIGI komutuyla ODA modellerinde hesaplayın.'), 9); }
  else D.table(tableCols(M), tableRows(M), { pt: 7 });
  D.para(M.climateLine, 8.5);
  if (typeof D.kv === 'function') D.kv(M.settingsRows, 8.5, 60);
  if (fields && !M.empty && typeof D.image === 'function') writeFields(D, M);
  if (M.warnings.length) { D.heading(tOut('Uyarılar'), level + 1); for (const w of M.warnings) D.para(`• ${w}`, 8, { color: '0.55 0.25 0.1' }); }
  D.heading(tOut('Kabuller ve sınırlar'), level + 1);
  for (const a of M.assumptions) D.para(`• ${a}`, 8, { color: '0.3 0.3 0.35' });
  D.heading(tOut('Kaynaklar (atıf)'), level + 1);
  for (const r of M.references) D.para(`• ${r}`, 8, { color: '0.3 0.3 0.35' });
}

/** Oda başına yanlış renk görüntüsü + lejant (ortak ölçek, DF %) */
function writeFields(D, M) {
  let mx = 0;
  for (const r of M.rows) if (r.field && Number.isFinite(r.max)) mx = Math.max(mx, r.max);
  const st = niceStep(Math.max(mx, 1e-6) / 5);
  const S = makeScale({ min: 0, max: mx > 0 ? Math.ceil(mx / st) * st : 1, palette: 'viridis' });
  for (const r of M.rows) {
    const f = r.field;
    if (!f || !(f.nx > 0 && f.ny > 0)) continue;
    const img = rasterRGBA(f, S, { k: Math.max(1, Math.min(8, Math.floor(600 / Math.max(f.nx, f.ny)))) });
    const wM = f.nx * f.sx, hM = f.ny * f.sy;
    const maxW = Math.min(120, D.cw ? D.cw - 30 : 120), maxH = 90;
    const sc = Math.min(maxW / wM, maxH / hM);
    const w = wM * sc, h = hM * sc;
    D.ensure(h + 12);
    D.para(tOut('{room} — DF [%] (ortak ölçek)', { room: r.room }), 8.5, { bold: true });
    const x0 = D.ml ?? 20, y0 = D.y - h;
    D.image(x0, y0, w, h, { w: img.w, h: img.h, rgba: img.data });
    // lejant
    const lx = x0 + w + 4, lh = Math.min(h, 60);
    const n = 24;
    for (let i = 0; i < n; i++) { const c = colorAt(S.palette, (i + 0.5) / n); D.rect?.(lx, y0 + (lh * i) / n, 4, lh / n + 0.05, `${(c[0] / 255).toFixed(3)} ${(c[1] / 255).toFixed(3)} ${(c[2] / 255).toFixed(3)}`); }
    for (const tk of legendTicks(S, 5)) D.text?.(lx + 5.5, y0 + tk.t * lh - 1, fmtVal(tk.v), 6.5);
    D.y = y0 - 4;
  }
}

/** Bağımsız PDF (baytlar). Boş modelde de geçerli PDF. */
export async function buildDaylightPdf(M, { fields = true } = {}) {
  const D = new PdfDoc({ header: tOut('VoltCAD — Gün ışığı'), footer: `${M.title} · ${M.date}`, title: M.title });
  writeDaylightSection(D, M, { level: 1, fields });
  return D.build();
}

const csvCell = (v) => { const s = String(v ?? ''); return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/** CSV (noktalı virgül ayraçlı, UTF-8 BOM; Excel uyumlu). Boş modelde yalnız başlık satırı. */
export function daylightCsv(M) {
  const head = tableCols(M).map((c) => c.t);
  const lines = [head, ...tableRows(M)].map((r) => r.map(csvCell).join(';'));
  return '\ufeff' + lines.join('\r\n') + '\r\n';
}
