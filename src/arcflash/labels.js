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
import { decimalSep, getOutLang, t, tOut } from '../i18n.js';
import { todayIso } from '../i18nout.js';

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const f = (v, d = 1) => (v != null && v !== '' && fin(v) ? (+v).toFixed(d).replace('.', decimalSep(getOutLang())) : '—');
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

/** Süresi bilinmeyen senaryonun nedeni (cihaz, eksik eğri …): eksik olan etiketi engelleyen iletide de yazılır */
const noTime = (r) => { const s = [r?.res?.full, r?.res?.reduced].find((x) => x && !fin(x.E)); return s?.Tnote ? ` (${s.Tnote})` : ''; };
/**
 * AC en kötü durumun geçerliliği (etiket ve LISP sayısal yardımcıları ortak kullanır).
 * @returns {string|null} engel nedeni; null → ent.worst güvenle kullanılabilir
 */
export function worstCaseBlock(ent) {
  const w = ent?.worst;
  if (!w) return t('Hesap sonucu yok (açma süresi ya da kısa devre eksik)') + noTime((ent?.rows || []).find((r) => !r.res.ok));
  const un = (ent.unresolved || [])[0];
  if (un?.reason === 'missing') return t('Kısa devre akımı belirsiz: kablo uzunluğu / kesiti girilmemiş ({list}) — etiket üretilmez', { list: un.list });
  if (un?.reason === 'mode') return t('En kötü durum belirlenemedi: {why}', { why: un.why(t) });
  if (un) return t('Kısa devre akımı belirsiz ({modeName}, {kase}: sonsuz kaynak) — en kötü durum belirlenemedi, etiket üretilmez', { modeName: un.modeName, kase: un.kase });
  if (!w.inRange || (ent.rows || []).some((r) => r.res.ok && !r.inRange)) return t('IEEE 1584-2018 model aralığı dışında — etiket üretilmez');
  // Bir mod / Ibf durumu ya da senaryo açma süresiz kaldıysa en kötü durum bilinmiyor: diğer satırlardan etiket basılmaz
  const bad = (ent.rows || []).find((r) => !r.res.ok);
  if (bad) return t('Açma süresi eksik ({modeName}, {kase}) — en kötü durum belirlenemedi, etiket üretilmez', { modeName: bad.modeName, kase: bad.kase }) + noTime(bad);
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

const r0 = (v) => (fin(+v) && +v > 0 ? Math.round(+v) : null);
/**
 * Etikette basılan güvenlik değerleri, basıldıkları basamakta (yerleştirilen etiketle bugünkü sonucu karşılaştırmak için): U gerilim [V], J olay
 * enerjisi [J/cm²], D çalışma mesafesi, A ark parlaması sınırı, L / R sınırlı / kısıtlı yaklaşma [mm], T açma süresi [s], S 1: TEHLİKE · 0: UYARI
 */
function printedVals(ent, fields, danger) {
  const dc = !!ent.dc, U = dc ? +ent.cfg.dc.V : ent.worst.Un_V, T = dc ? +ent.cfg.dc.T_s : ent.worst.T_ms / 1000, ap = ent.cfg.approach || {};
  return { U: !dc && U >= 1000 ? Math.round(U / 100) * 100 : Math.round(U), J: +fields.E_J.toFixed(1), D: r0(fields.D_mm), A: r0(fields.AFB_mm), L: r0(ap.limited_mm), R: r0(ap.restricted_mm), T: +T.toFixed(3), S: danger ? 1 : 0 };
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
  if (!String(S.engineer || '').trim()) missing.push(t('sorumlu mühendis'));
  if (!meta.version) missing.push(t('VoltCAD sürümü'));
  const date = meta.date || todayIso();
  const D = +cfg.D;
  let fields;
  if (ent?.dc) {
    const r = ent.dc;
    if (!r.ok) return { ok: false, reason: t('DC ark hesabı yok'), missing };
    fields = {
      bus: ent.name, equip: cfg.equipLabel || '', Un: `${f(+cfg.dc.V, 0)} V DC`, E_cal: r.E_cal, E_J: r.E_J, D_mm: D, AFB_mm: r.AFB_mm,
      mode: '—', tSource: tOut('elle ({T_s} s)', { T_s: f(+cfg.dc.T_s, 3) }),
      method: tOut('Doan (NFPA 70E Ek D){box} — IEEE 1584\'te DC yöntemi yoktur', { box: r.factor !== 1 ? tOut(', kutu ×{factor}', { factor: r.factor }) : '' }),
    };
  } else {
    const w = ent?.worst;
    const block = worstCaseBlock(ent);
    if (block) return { ok: false, reason: block, missing };
    fields = {
      bus: ent.name, equip: cfg.equipLabel || '', Un: w.Un_V >= 1000 ? `${f(w.Un_V / 1000, 1)} kV AC` : `${f(w.Un_V, 0)} V AC`,
      E_cal: w.E_cal, E_J: w.E_J, D_mm: D, AFB_mm: w.AFB_mm, mode: `${w.modeName} / Ibf ${w.kase}`,
      tSource: `${w.Tsource}${fin(w.T_ms) ? ` (${f(w.T_ms / 1000, 3)} s)` : ''}${w.res?.[w.which]?.capped ? ` [${w.res[w.which].noTrip ? tOut('açma yok; IEEE 1584 Ek B süre sınırı') : tOut('IEEE 1584 Ek B süre sınırı')}]` : ''}`, method: `IEEE 1584-2018, ${cfg.config}`,
    };
  }
  // Etiket metni belgenin çıktı dilinde (tOut); labelLang 'trEn' → çıktı dili + İngilizce (çıktı dili zaten İngilizceyse tek)
  const bi = (s, eng) => (en && s !== eng ? `${s} / ${eng}` : s);
  const danger = fields.E_cal > (+S.thresholdCal || Infinity);
  const signal = danger ? bi(tOut('TEHLİKE'), 'DANGER') : bi(tOut('UYARI'), 'WARNING');
  const ap = cfg.approach || {};
  const lines = [
    { k: bi(tOut('Ark parlaması ve şok tehlikesi'), 'Arc flash and shock hazard'), v: '', head: true },
    { k: bi(tOut('Ekipman'), 'Equipment'), v: [fields.bus, fields.equip].filter(Boolean).join(' — ') },
    { k: bi(tOut('Nominal gerilim'), 'Nominal voltage'), v: fields.Un },
    { k: bi(tOut('Olay enerjisi'), 'Incident energy'), v: `${f(fields.E_cal, 1)} cal/cm² (${f(fields.E_J, 1)} J/cm²)`, big: true },
    { k: bi(tOut('Çalışma mesafesi'), 'Working distance'), v: mm(fields.D_mm) },
    { k: bi(tOut('Ark parlaması sınırı'), 'Arc flash boundary'), v: mm(fields.AFB_mm) },
    { k: bi(tOut('Sınırlı yaklaşma'), 'Limited approach'), v: mm(ap.limited_mm) },
    { k: bi(tOut('Kısıtlı yaklaşma'), 'Restricted approach'), v: mm(ap.restricted_mm) },
  ];
  const foot = [
    `${bi(tOut('Yöntem'), 'Method')}: ${fields.method}`,
    `${bi(tOut('İşletme modu'), 'Operating mode')}: ${fields.mode} · ${bi(tOut('Açma süresi'), 'Clearing time')}: ${fields.tSource}`,
    `${bi(tOut('Hesap tarihi'), 'Study date')}: ${date} · VoltCAD ${meta.version || '?'} · ${bi(tOut('Sorumlu'), 'Engineer')}: ${S.engineer || '—'}`,
    bi(tOut('KKD seçimi olay enerjisine göre yapılır; KKD kategorisi verilmez.'), 'Select PPE by incident energy; no PPE category is given.'),
  ];
  return { ok: !missing.length, reason: missing.length ? t('Zorunlu alan eksik: {fields}', { fields: missing.join(', ') }) : null, missing, signal, danger, lines, foot, fields, vals: printedVals(ent, fields, danger), dc: !!ent?.dc, date, busId: ent?.id ?? null };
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
    text(ln.v, vx, cy, (ln.big ? 3.8 : 2.8) * k, ln.big && L.busId && fin(L.fields?.E_cal) ? { _arc: { bus: L.busId, E: +L.fields.E_cal.toFixed(4), ...(L.vals ? { v: L.vals } : {}) } } : {}); // _arc: eskiyen etiketi bulmak için (staleLabels)
    cy -= (ln.big ? 6.5 : 5) * k + (ks.length - 1) * 3.4 * k;
  }
  cy -= 0.5 * k;
  const fh = 1.7 * k, fw = Math.floor((W - 2 * m) / (0.6 * fh));
  for (const s of L.foot) for (const part of wrapChars(s, fw)) { text(part, x + m, cy, fh); cy -= 2.7 * k; }
  return ents;
}

const VAL_KEYS = ['U', 'J', 'D', 'A', 'L', 'R', 'T', 'S'];
/** Etiket işareti (_arc) XDATA dizgisi ↔ kayıt */
export const arcMarkText = (e) => (e?._arc && typeof e._arc.bus === 'string' && fin(e._arc.E) ? JSON.stringify({ bus: e._arc.bus.slice(0, 100), E: e._arc.E }) : '');
/** Basılan öteki değerler ayrı alandadır: XDATA dizgisi 255 karakterle sınırlı, eski sürümler ilk alanı aynı biçimde okur */
export const arcValsText = (e) => (arcMarkText(e) && e._arc.v ? JSON.stringify(e._arc.v) : '');
export function arcValsSet(e, s) {
  try { const o = JSON.parse(String(s)), v = {}; for (const k of VAL_KEYS) v[k] = fin(o[k]) ? o[k] : null; if (e._arc && fin(v.A)) e._arc.v = v; } catch { /* bozuk veri yok sayılır */ }
}
export function arcMarkSet(e, v) {
  try { const o = JSON.parse(String(v)); if (typeof o?.bus === 'string' && fin(o.E)) e._arc = { bus: o.bus.slice(0, 100), E: o.E }; } catch { /* bozuk veri yok sayılır */ }
}
/**
 * Çizime yerleştirilmiş etiketlerden bugünkü sonuca uymayanlar: etiket tehlikeyi az gösteriyorsa (enerji, sınır, yaklaşma
 * mesafesi, gerilim ya da çalışma mesafesi büyümüş, UYARI → TEHLİKE) hata, öteki farklarda uyarı,
 * baranın geçerli sonucu yoksa denetlenemedi. Etikette yazılan basamağa (0,1 cal/cm²) yuvarlanınca aynı kalan değer eski sayılmaz.
 * Öteki değerleri taşımayan etikette (rc.7 ve öncesi) yalnız enerji karşılaştırılır.
 * @returns {{severity, bus, was, now: number|null, diff: {k: string, was: number|null, now: number|null}[]}[]} diff: enerji dışında değişen değerler
 */
export function staleLabels(doc, R) {
  const out = new Map();
  for (const id of doc?.order || []) {
    const m = doc.items.get(id)?.e?._arc;
    if (!m) continue;
    const ent = (R?.buses || []).find((b) => b.id === m.bus), now = arcValue(ent, 'E');
    const same = now != null && now.toFixed(1) === m.E.toFixed(1), v = m.v && now != null ? labelData(ent, R.settings).vals : null;
    const diff = v ? VAL_KEYS.filter((k) => v[k] !== (m.v[k] ?? null)).map((k) => ({ k, was: m.v[k] ?? null, now: v[k] })) : [];
    if (same && !diff.length) continue;
    const less = (!same && now > m.E) || diff.some((d) => d.k !== 'T' && d.now != null && d.now > (d.was ?? 0)); // süre tek başına tehlike ölçüsü değildir: enerjiye ve sınıra yansır
    out.set(`${m.bus}|${m.E}|${JSON.stringify(m.v ?? null)}`, { severity: now == null ? 'unchecked' : less ? 'error' : 'warning', bus: m.bus, was: m.E, now, diff });
  }
  return [...out.values()];
}

const pdfSafe = (s) => String(s).replace(/²/g, '2').replace(/⚠\s*/g, '');
/**
 * Toplu PDF: her etiket bir sayfa (varsayılan A6 yatay 148×105 mm). Uint8Array döner.
 * @param {object[]} labels labelData çıktıları (ok olanlar) · @param {{W, H, title}} o
 */
export async function labelsPdf(labels, { W = 148, H = 105, title = null } = {}) {
  title = title ?? tOut('Ark parlaması etiketleri');
  const D = new PdfDoc({ W, H, chrome: false, margin: [0, 0, 0, 0], title });
  const k = H / 105, m = 5 * k;
  labels.forEach((L, i) => {
    if (i) D.newPage();
    D.bookmark(L.fields?.bus || tOut('Etiket {n}', { n: i + 1 }));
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
