// Ark parlaması uyarı etiketi — veri, çizim nesneleri (E-ARK katmanı) ve toplu PDF (A6) — saf mantık.
//
// İçerik kuralı (NFPA 70E 130.5(H)): etiket ya çalışma mesafesindeki olay enerjisini ya KKD kategorisini taşır.
// Olay enerjisi analizi yöntemi ile kategori (tablo, 130.7(C)(15)) yöntemi aynı ekipmanda birlikte kullanılamaz;
// bu yüzden VoltCAD olay enerjisinden KKD kategorisi TÜRETMEZ. Etikette yalnız: nominal gerilim, olay enerjisi + çalışma
// mesafesi, ark parlaması sınırı ve (kullanıcı girdisi) sınırlı / kısıtlı yaklaşma sınırları yazılır.
// Düzen ANSI Z535.4 benzeri: başlık şeridi (sinyal sözcüğü), gövde, alt bilgi. Sinyal sözcüğü kullanıcı eşiğine göre seçilir
// (ör. 40 cal/cm² — yaygın uygulama / kullanıcı eşiği; standart hükmü değildir).
// Zorunlu alanlar: hesap tarihi, VoltCAD sürümü, işletme modu, açma süresi kaynağı, sorumlu mühendis.
import { PdfDoc, wrap } from '../pdfdoc.js';

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const f = (v, d = 1) => (fin(v) ? (+v).toFixed(d).replace('.', ',') : '—');
/** Basit kelime kaydırma (çizim yazısı; karakter genişliği ≈ 0,6·yükseklik) */
export function wrapChars(s, maxChars) {
  const out = [];
  let line = '';
  for (const w of String(s).split(/\s+/)) {
    const t = line ? `${line} ${w}` : w;
    if (t.length <= maxChars || !line) line = t; else { out.push(line); line = w; }
  }
  if (line) out.push(line);
  return out;
}
const mm = (v) => (fin(+v) && +v > 0 ? `${Math.round(+v)} mm` : '—');

export const LABEL_BLOCK = 'VC_ARK_ETIKET';
export const LABEL_LAYER = 'E-ARK';

/**
 * AC en kötü durumun geçerliliği (etiket ve LISP sayısal yardımcıları ortak kullanır).
 * @returns {string|null} engel nedeni; null → ent.worst güvenle kullanılabilir
 */
export function worstCaseBlock(ent) {
  const w = ent?.worst;
  if (!w) return 'Hesap sonucu yok (açma süresi ya da kısa devre eksik)';
  const un = (ent.unresolved || [])[0];
  if (un) return `Kısa devre akımı belirsiz (${un.modeName}, ${un.kase}: sonsuz kaynak) — en kötü durum belirlenemedi, etiket üretilmez`;
  if (!w.inRange || (ent.rows || []).some((r) => r.res.ok && !r.inRange)) return 'IEEE 1584-2018 model aralığı dışında — etiket üretilmez';
  // Bir mod / Ibf durumu ya da senaryo açma süresiz kaldıysa en kötü durum bilinmiyor: diğer satırlardan etiket basılmaz
  const bad = (ent.rows || []).find((r) => !r.res.ok);
  if (bad) return `Açma süresi eksik (${bad.modeName}, ${bad.kase}) — en kötü durum belirlenemedi, etiket üretilmez`;
  return null;
}

/**
 * LISP sayısal değeri: geçerli en kötü durum yoksa (model aralığı dışı, eksik süre, belirsiz Ibf) nil — etiketle aynı denetim.
 * @param {object|null} b runArcStudy().buses[i] · @param {'E'|'AFB'} what
 */
export function arcValue(b, what) {
  if (!b) return null;
  if (b.dc) return b.dc.ok ? (what === 'E' ? b.dc.E_cal : b.dc.AFB_mm) : null;
  if (worstCaseBlock(b)) return null;
  return (what === 'E' ? b.worst.E_cal : b.worst.AFB_mm) ?? null;
}

/**
 * Bara sonucu → etiket verisi.
 * @param {object} ent runArcStudy().buses[i] · @param {object} settings · @param {{version, date, project?}} meta
 * @returns {{ok, reason?, missing?, signal, lines: [{k, v, big?}], fields, dc}}
 */
export function labelData(ent, settings = {}, meta = {}) {
  const S = { thresholdCal: 40, engineer: '', labelLang: 'trEn', ...settings };
  const en = S.labelLang !== 'tr';
  const cfg = ent?.cfg || {};
  const missing = [];
  if (!String(S.engineer || '').trim()) missing.push('sorumlu mühendis');
  if (!meta.version) missing.push('VoltCAD sürümü');
  const date = meta.date || new Date().toISOString().slice(0, 10);
  const D = +cfg.D;
  let fields;
  if (ent?.dc) {
    const r = ent.dc;
    if (!r.ok) return { ok: false, reason: 'DC ark hesabı yok', missing };
    fields = {
      bus: ent.name, equip: cfg.equipLabel || '', Un: `${f(+cfg.dc.V, 0)} V DC`, E_cal: r.E_cal, E_J: r.E_J, D_mm: D, AFB_mm: r.AFB_mm,
      mode: '—', tSource: `elle (${f(+cfg.dc.T_s, 3)} s)`, method: `Doan (NFPA 70E Ek D)${r.factor !== 1 ? `, kutu ×${r.factor}` : ''} — IEEE 1584'te DC yöntemi yoktur`,
    };
  } else {
    const w = ent?.worst;
    const block = worstCaseBlock(ent);
    if (block) return { ok: false, reason: block, missing };
    fields = {
      bus: ent.name, equip: cfg.equipLabel || '', Un: w.Un_V >= 1000 ? `${f(w.Un_V / 1000, 1)} kV AC` : `${f(w.Un_V, 0)} V AC`,
      E_cal: w.E_cal, E_J: w.E_J, D_mm: D, AFB_mm: w.AFB_mm, mode: `${w.modeName} / Ibf ${w.kase}`,
      tSource: `${w.Tsource}${fin(w.T_ms) ? ` (${f(w.T_ms / 1000, 3)} s)` : ''}${w.res?.[w.which]?.capped ? ` [${w.res[w.which].noTrip ? 'açma yok; ' : ''}IEEE 1584 Ek B süre sınırı]` : ''}`, method: `IEEE 1584-2018, ${cfg.config}`,
    };
  }
  const signal = fields.E_cal > (+S.thresholdCal || Infinity) ? (en ? 'TEHLİKE / DANGER' : 'TEHLİKE') : (en ? 'UYARI / WARNING' : 'UYARI');
  const t = (tr, eng) => (en ? `${tr} / ${eng}` : tr);
  const ap = cfg.approach || {};
  const lines = [
    { k: t('Ark parlaması ve şok tehlikesi', 'Arc flash and shock hazard'), v: '', head: true },
    { k: t('Ekipman', 'Equipment'), v: [fields.bus, fields.equip].filter(Boolean).join(' — ') },
    { k: t('Nominal gerilim', 'Nominal voltage'), v: fields.Un },
    { k: t('Olay enerjisi', 'Incident energy'), v: `${f(fields.E_cal, 1)} cal/cm² (${f(fields.E_J, 1)} J/cm²)`, big: true },
    { k: t('Çalışma mesafesi', 'Working distance'), v: mm(fields.D_mm) },
    { k: t('Ark parlaması sınırı', 'Arc flash boundary'), v: mm(fields.AFB_mm) },
    { k: t('Sınırlı yaklaşma', 'Limited approach'), v: mm(ap.limited_mm) },
    { k: t('Kısıtlı yaklaşma', 'Restricted approach'), v: mm(ap.restricted_mm) },
  ];
  const foot = [
    `${t('Yöntem', 'Method')}: ${fields.method}`,
    `${t('İşletme modu', 'Operating mode')}: ${fields.mode} · ${t('Açma süresi', 'Clearing time')}: ${fields.tSource}`,
    `${t('Hesap tarihi', 'Study date')}: ${date} · VoltCAD ${meta.version || '?'} · ${t('Sorumlu', 'Engineer')}: ${S.engineer || '—'}`,
    t('KKD seçimi olay enerjisine göre yapılır; KKD kategorisi verilmez.', 'Select PPE by incident energy; no PPE category is given.'),
  ];
  return { ok: !missing.length, reason: missing.length ? `Zorunlu alan eksik: ${missing.join(', ')}` : null, missing, signal, danger: signal.startsWith('TEHLİKE'), lines, foot, fields, dc: !!ent?.dc, date };
}

/**
 * Çizim nesneleri: çerçeve, başlık şeridi, satırlar (TEXT). Sol alt köşe (x, y), boyut W×H (çizim birimi).
 * Nesneler E-ARK katmanında; renk: TEHLİKE kırmızı (1), UYARI turuncu (30).
 */
export function labelEntities(L, { x = 0, y = 0, W = 148, H = 105, layer = LABEL_LAYER } = {}) {
  const ents = [];
  const base = { layer, colorIndex: 256 };
  const P = (a, b) => ({ x: a, y: b, z: 0 });
  const poly = (pts, extra = {}) => ents.push({ type: 'LWPOLYLINE', ...base, ...extra, flag: 1, constantWidth: 0, vertices: pts.map(([a, b]) => ({ x: a, y: b, bulge: 0 })) });
  const text = (s, tx, ty, hgt, extra = {}) => ents.push({ type: 'TEXT', ...base, ...extra, text: String(s), startPoint: P(tx, ty), endPoint: P(tx, ty), textHeight: hgt, rotation: 0, xScale: 1, halign: 0, valign: 0, styleName: 'Standard' });
  const k = H / 105, m = 4 * k;
  poly([[x, y], [x + W, y], [x + W, y + H], [x, y + H]]);
  const hb = 14 * k;
  poly([[x, y + H - hb], [x + W, y + H - hb], [x + W, y + H], [x, y + H]], { colorIndex: L.danger ? 1 : 30 });
  text(`⚠ ${L.signal}`, x + m, y + H - hb + 4 * k, 7 * k, { colorIndex: L.danger ? 1 : 30 });
  let cy = y + H - hb - 7 * k;
  const vx = x + W * 0.58, kw = (W * 0.58 - m - 2 * k) / (0.6 * 2.6 * k);
  for (const ln of L.lines) {
    if (ln.head) { text(ln.k, x + m, cy, 3.5 * k); cy -= 6.5 * k; continue; }
    const ks = wrapChars(ln.k, Math.max(8, Math.floor(kw)));
    ks.forEach((s, i) => text(s, x + m, cy - i * 3.4 * k, 2.6 * k));
    text(ln.v, vx, cy, (ln.big ? 3.8 : 2.8) * k);
    cy -= (ln.big ? 6.5 : 5) * k + (ks.length - 1) * 3.4 * k;
  }
  cy -= 0.5 * k;
  const fh = 1.7 * k, fw = Math.floor((W - 2 * m) / (0.6 * fh));
  for (const s of L.foot) for (const part of wrapChars(s, fw)) { text(part, x + m, cy, fh); cy -= 2.7 * k; }
  return ents;
}

const pdfSafe = (s) => String(s).replace(/²/g, '2').replace(/⚠\s*/g, '');
/**
 * Toplu PDF: her etiket bir sayfa (varsayılan A6 yatay 148×105 mm). Uint8Array döner.
 * @param {object[]} labels labelData çıktıları (ok olanlar) · @param {{W, H, title}} o
 */
export async function labelsPdf(labels, { W = 148, H = 105, title = 'Ark parlaması etiketleri' } = {}) {
  const D = new PdfDoc({ W, H, chrome: false, margin: [0, 0, 0, 0], title });
  const k = H / 105, m = 5 * k;
  labels.forEach((L, i) => {
    if (i) D.newPage();
    D.bookmark(L.fields?.bus || `Etiket ${i + 1}`);
    const col = L.danger ? '0.8 0.1 0.1' : '0.95 0.55 0.05';
    D.rect(2, 2, W - 4, H - 4, '1 1 1');
    D.line(2, 2, W - 2, 2, 0.6); D.line(W - 2, 2, W - 2, H - 2, 0.6); D.line(W - 2, H - 2, 2, H - 2, 0.6); D.line(2, H - 2, 2, 2, 0.6);
    const hb = 14 * k;
    D.rect(2, H - 2 - hb, W - 4, hb, col);
    D.text(W / 2, H - 2 - hb + 4.5 * k, pdfSafe(L.signal), 16 * k, { bold: true, align: 'center', color: L.danger ? '1 1 1' : '0 0 0' });
    let y = H - 2 - hb - 7 * k;
    const vx = W * 0.58;
    for (const ln of L.lines) {
      if (ln.head) { D.text(m, y, pdfSafe(ln.k), 10 * k, { bold: true }); y -= 6.5 * k; continue; }
      const ks = wrap(pdfSafe(ln.k), 7.5 * k, vx - m - 2 * k);
      ks.forEach((s, i) => D.text(m, y - i * 3.3 * k, s, 7.5 * k));
      D.text(vx, y, pdfSafe(ln.v), (ln.big ? 11 : 8.5) * k, { bold: !!ln.big });
      y -= (ln.big ? 6.5 : 5) * k + (ks.length - 1) * 3.3 * k;
    }
    D.line(m, y + 2 * k, W - m, y + 2 * k, 0.2);
    y -= 1.5 * k;
    for (const s of L.foot) for (const part of wrap(pdfSafe(s), 5.6 * k, W - 2 * m)) { D.text(m, y, part, 5.6 * k, { color: '0.2 0.2 0.25' }); y -= 2.8 * k; }
  });
  return D.build();
}
