// Yerel çok kılavuzlu not (MLEADER / MULTILEADER) — saf mantık, DOM yok.
// Kayıt/komutlar: src/ext/annot.js (MLEADER, MLEADERSTYLE, MLEADEREDIT, DEVREBALON) · belge: docs/features/annot.md
// Testler: tests/mleader.test.js
//
// Veri modeli libredwg-web MULTILEADER nesnesiyle aynıdır (geometry.js çizer, dxf2004.js yazar):
//   leaderSections[{leaderLines[{vertices[]}], lastLeaderLinePoint, doglegVector, doglegLength}], textContent, textAnchor,
//   textHeight, arrowheadSize, doglegEnabled, doglegLength, landingGap, textDirection, contentType (2 yazı, 1 blok)
// VoltCAD'in kendi (yerel) MLEADER'ı ek olarak e._ml taşır:
//   { v:1, style:'Standard', kind:'mtext'|'block', block?:ad, attrs?:{ETİKET:değer}, bs?:blok ölçeği (balon yarıçapı),
//     ins?:{insertionPoint, xScale, yScale, zScale, rotation, name, attribs[]} }   ins: blok içeriğinin çizim eklemesi (türetilmiş)
// Yapı ezdxf'in mleader.py modülünü (MIT, © Manfred Moitzi) örnek alır: bağlam verisi (CONTEXT_DATA) → LEADER{ → LEADER_LINE{
// iç içe bölümleri, MText / blok içerik verisi, stil özelliklerini ezme bayrakları. Kod alınmadı; DXF grup kodları Autodesk
// DXF başvurusundaki MULTILEADER / MLEADERSTYLE tanımlarıyla doğrulandı.
import { textWidth, cleanMText } from './geometry.js';
import { parseCableText, parsePairs } from './cabletext.js';
import { t, tOut } from './i18n.js';
import { mlText, mlTextBox, attachDrop, sideOf, foreignInsert, fromRaw, toRaw, rawToVal, splinePath, splineControls, RGB_BASE, RAW_BYBLOCK, RAW_NONE } from './mleaderdraw.js';
import { ARROWS, arrowKey, arrowParts } from './dim/vars.js';
import { hasFormatting } from './text/mtext.js';
import { dimRefHandle } from './dim/dxfref.js';

const clone = (o) => (o == null ? o : structuredClone(o));
const P3 = (x, y) => ({ x, y, z: 0 });
const xy = (p) => (p && Number.isFinite(p.x) && Number.isFinite(p.y) ? [p.x, p.y] : null);
const unit = (v, d = [1, 0]) => { const L = Math.hypot(v[0], v[1]); return L > 1e-12 ? [v[0] / L, v[1] / L] : d; };
export const isMLeader = (e) => e?.type === 'MULTILEADER' || e?.type === 'MLEADER';
/** Nesnenin stil adı, stil tablosundaki haliyle (dosyadan okunan ad da tabloya temizlenerek girer) */
export const mlStyleName = (e) => cleanStyleName(e._ml?.style || e._mlr?.style) || 'Standard';
/** VoltCAD'in düzenleyebildiği yerel MLEADER mı */
export const isNativeML = (e) => isMLeader(e) && !!e._ml && !e._xf && !e._pass?.raw;

// ============================================================ stiller (MLEADERSTYLE)
/**
 * Stil alanları (0 → yazı yüksekliğinden türetilir):
 *   kind 'mtext'|'block' · h yazı yüksekliği · asz ok boyu (0: h) · dogleg kırılma (iniş) boyu (0: 2h) · gap yazı boşluğu (0: h/2)
 *   doglegOn kırılma çizgisi · block içerik bloğu · bs blok ölçeği / balon yarıçapı (0: 1,6h) · frame yazı çerçevesi
 *   ltype kılavuz (0 yok, 1 düz, 2 eğri) · arrow ok bloğu ('' kapalı dolu) · lcol / tcol kılavuz / yazı rengi (0 ByBlock, 1–255, 256 ByLayer,
 *   0x1000000 + RGB) · lw kalınlık (−2 ByBlock) · maxPts en çok kılavuz noktası (0 sınırsız) · tstyle yazı stili ('' geçerli stil)
 *   la / ra sol / sağ bağlantı (0–8, DXF 174 / 178) · mask zemin maskesi
 */
export const STYLE_DEFAULTS = Object.freeze({ kind: 'mtext', h: 0, asz: 0, dogleg: 0, gap: 0, doglegOn: true, block: '', bs: 0, frame: false,
  ltype: 1, arrow: '', lcol: 0, lw: -2, maxPts: 2, tstyle: '', tcol: 0, la: 1, ra: 1, mask: false });
export const BALLOON_BLOCK = 'VC_DEVREBALON';
export const BUILTIN_STYLES = Object.freeze({
  Standard: { ...STYLE_DEFAULTS, name: 'Standard', desc: t('Yazı içerikli') },
  DEVREBALON: { ...STYLE_DEFAULTS, name: 'DEVREBALON', kind: 'block', block: BALLOON_BLOCK, desc: t('Devre balonu (devre no / kesit)') },
});
const num0 = (v) => { const x = +String(v ?? '').replace(',', '.'); return Number.isFinite(x) && x >= 0 ? x : 0; };
const intIn = (v, a, b, d) => { const x = Math.round(+v); return Number.isFinite(x) && x >= a && x <= b ? x : d; };
const colIn = (v) => { const x = Math.round(+v); return (x >= 0 && x <= 256) || (x >= RGB_BASE && x < 2 * RGB_BASE) ? x : 0; };
/** Bağlantı türlerinin adları (DXF 173 / 174 / 178 / 95) */
export const ATTACH_TYPES = Object.freeze([t('İlk satırın üstü'), t('İlk satırın ortası'), t('Yazının ortası'), t('Son satırın ortası'), t('Son satırın altı'), t('Son satır altı çizili'), t('İlk satır altı çizili'), t('İlk satırın altı'), t('Bütün satırlar altı çizili')]);
/** Stil adı: harf, rakam, - _ (en çok 64) */
export function cleanStyleName(s) { return String(s ?? '').trim().replace(/[^\p{L}\p{N}_\- ]/gu, '').slice(0, 64); }
export function normalizeStyle(s, name = s?.name) {
  const o = { ...STYLE_DEFAULTS, ...(s || {}) };
  return {
    name: cleanStyleName(name) || 'Standard', desc: String(o.desc || '').slice(0, 120), kind: o.kind === 'block' ? 'block' : 'mtext',
    h: num0(o.h), asz: num0(o.asz), dogleg: num0(o.dogleg), gap: num0(o.gap), doglegOn: o.doglegOn !== false, bs: num0(o.bs),
    block: String(o.block || '').slice(0, 255), frame: !!o.frame,
    ltype: intIn(o.ltype, 0, 2, 1), arrow: arrowKey(String(o.arrow || '').slice(0, 255)), lcol: colIn(o.lcol), lw: intIn(o.lw, -3, 211, -2), maxPts: intIn(o.maxPts, 0, 99, 2),
    tstyle: String(o.tstyle || '').slice(0, 255), tcol: colIn(o.tcol), la: intIn(o.la, 0, 8, 1), ra: intIn(o.ra, 0, 8, 1), mask: !!o.mask,
  };
}
/** Belgenin stil tablosu (yerleşikler her zaman vardır); doc._mlStyles: {ad: stil} */
export function styleTable(doc) {
  const t = ((doc._model || doc)._mlStyles ||= {}); // pafta belgesi modelin tablosunu kullanır
  for (const [k, v] of Object.entries(BUILTIN_STYLES)) if (!t[k]) t[k] = normalizeStyle(v, k);
  return t;
}
export function getStyle(doc, name) { const t = styleTable(doc); return t[name] || t.Standard; }
/** Stilin çözülmüş boyutları (h0: varsayılan yazı yüksekliği) */
export function styleSizes(st, h0 = 2.5) {
  const h = st.h > 0 ? st.h : h0 > 0 ? h0 : 2.5;
  return { h, asz: st.asz > 0 ? st.asz : h, dogleg: st.doglegOn === false ? 0 : st.dogleg > 0 ? st.dogleg : 2 * h, gap: st.gap > 0 ? st.gap : h / 2, bs: st.bs > 0 ? st.bs : 1.6 * h };
}
/** .vcad saklama biçimi (yalnız kullanıcı stilleri ve değişmiş yerleşikler) */
export function serializeStyles(doc) {
  const t = doc._mlStyles;
  if (!t) return undefined;
  const out = {};
  for (const [k, v] of Object.entries(t)) {
    const n = normalizeStyle(v, k);
    if (BUILTIN_STYLES[k] && JSON.stringify(n) === JSON.stringify(normalizeStyle(BUILTIN_STYLES[k], k))) continue;
    out[k] = n;
  }
  return Object.keys(out).length ? out : undefined;
}
export function loadStyles(doc, data) {
  doc._mlStyles = {};
  if (data && typeof data === 'object') for (const [k, v] of Object.entries(data).slice(0, 200)) { const n = normalizeStyle(v, k); doc._mlStyles[n.name] = n; }
  styleTable(doc);
}

// ============================================================ devre balonu bloğu
/** Devre balonu: birim yarıçaplı daire, yatay ayırıcı, üstte DEVRE, altta KESIT öznitelikleri (kurgusal VoltCAD tasarımı) */
export function balloonBlockDef() {
  const att = (tag, prompt, y, h) => ({ type: 'ATTDEF', layer: '0', colorIndex: 0, tag, prompt, text: '', startPoint: P3(0, y), endPoint: P3(0, y), textHeight: h, rotation: 0, halign: 1, valign: 2, flags: 0 });
  return {
    name: BALLOON_BLOCK, basePoint: P3(0, 0), _vc: 'annot',
    entities: [
      { type: 'CIRCLE', layer: '0', colorIndex: 0, center: P3(0, 0), radius: 1 },
      { type: 'LINE', layer: '0', colorIndex: 0, startPoint: P3(-1, 0), endPoint: P3(1, 0) },
      att('DEVRE', tOut('Devre no'), 0.42, 0.4),
      att('KESIT', tOut('Kesit'), -0.42, 0.3),
    ],
  };
}
/** Balon bloğu yoksa ekler (blok tablosu geri alma dışıdır; ensureSymbolBlock gibi) */
export function ensureBalloonBlock(doc) {
  if (!doc.blocks.has(BALLOON_BLOCK)) doc.blocks.set(BALLOON_BLOCK, balloonBlockDef());
  return doc.blocks.get(BALLOON_BLOCK);
}
/** Kablo adından kesit yazısı ('NYM 3x2,5' → '3x2,5'); yoksa S mm² */
export function sectionText(row) {
  if (!row) return '';
  const s = String(row.cable || ''), p = parseCableText(s) || parsePairs(s);
  if (p) { const g = s.slice(...p.at).replace(/\s+/g, '').replace(/[×хХ]/g, 'x').replace(/\./g, ','); return (p.single && p.cores > 1 ? `${p.cores}x(${g})` : g) + (p.sep || []).map((x) => (x.n > 1 ? `+${x.n}x(1x${x.S})` : `+1x${x.S}`).replace('.', ',')).join(''); }
  return row.S ? `${String(row.S).replace('.', ',')} mm²` : '';
}

// ============================================================ dosyadan okunan MLEADER
/** Okunan MLEADER VoltCAD modeline çevrilebilir mi (blok içerik dönük ya da eksenlere göre farklı ölçekliyse hayır) */
export function canNativize(e) {
  if (!isMLeader(e) || e._ml || e._pass?.raw || !xy(e.leaderSections?.[0]?.lastLeaderLinePoint)) return false;
  const tilt = (v) => v && Math.abs(v.z || 0) > 1e-6, sec = e.leaderSections[0];
  if (tilt(e.textDirection) || tilt(sec.doglegVector) || (e.normal && Math.hypot(e.normal.x || 0, e.normal.y || 0) > 1e-6)) return false; // eğik düzlem yerel modelde ifade edilmez
  const i = e._mlr?.ins;
  if (i) return Math.abs(i.rotation || 0) < 1e-9 && i.xScale > 0 && Math.abs(i.xScale - i.yScale) < 1e-9 * i.xScale;
  return !e.hasBlock && e.contentType !== 1 && e.contentType !== 3;
}
/** Okunan MLEADER'ı yerinde yerel yapar (ilk düzenlemede çağrılır); görünüş aynı kalır. @returns {boolean} yerel mi */
export function nativizeMLeader(e) {
  if (isNativeML(e)) return true;
  if (!canNativize(e)) return false;
  const M = e._xf, ins = e._mlr?.ins, sec = e.leaderSections[0], style = mlStyleName(e);
  delete e._xf;
  e._ml = { v: 1, style, kind: ins ? 'block' : 'mtext' };
  e.textDirection ||= P3(Math.cos(e.textRotation || 0), Math.sin(e.textRotation || 0));
  sec.doglegVector ||= P3(1, 0);
  if (ins) {
    const L = sec.lastLeaderLinePoint, d = sec.doglegVector, dl = e.doglegEnabled === false ? 0 : +(sec.doglegLength ?? e.doglegLength) || 0, R = ins.xScale, sx = d.x < 0 ? -1 : 1;
    Object.assign(e._ml, { block: ins.name, attrs: Object.fromEntries((ins.attribs || []).map((a) => [a.tag, a.text])), bs: R, off: [((ins.insertionPoint.x - L.x - d.x * dl) / R) * sx, (ins.insertionPoint.y - L.y - d.y * dl) / R], ins });
  }
  slimRefs(e);
  if (M) transformMLeader(e, M);
  return true;
}
/** Yerel nesnede blok bilgisi _ml'dedir; _mlr'de yalnız ok ve yazı stili kalır */
function slimRefs(e) {
  const r = e._mlr;
  if (!r) return;
  delete r.ins; delete r.block; delete r.attrs; delete r.style;
  if (!Object.keys(r).length) delete e._mlr;
}

// ============================================================ kurma
/**
 * Yerel MLEADER kurar.
 * @param {{leaders:number[][][], landing:number[], text?:string, attrs?:object, style?:object, styleName?:string, h0?:number,
 *          props?:object, blocks?:Map}} o
 *   leaders: her kılavuz için [uç, ara köşe…] (iniş noktası hariç) · landing: kılavuzların birleştiği iniş noktası
 * @returns {object} MULTILEADER varlığı
 */
export function buildMLeader(o) {
  const st = normalizeStyle(o.style || BUILTIN_STYLES.Standard, o.styleName || o.style?.name);
  const z = styleSizes(st, o.h0);
  const L = o.landing;
  const leaders = (o.leaders || []).filter((l) => Array.isArray(l) && l.length);
  const last = leaders[0]?.[leaders[0].length - 1] || [L[0] - 1, L[1]];
  const dir = L[0] >= last[0] ? 1 : -1;
  const e = {
    type: 'MULTILEADER', ...(o.props || {}),
    contentType: st.kind === 'block' ? 1 : 2,
    textHeight: z.h, arrowheadSize: z.asz, doglegEnabled: z.dogleg > 0, doglegLength: z.dogleg, landingGap: z.gap,
    textDirection: P3(1, 0), textWidth: 0, textLineSpacingFactor: 1, textContent: st.kind === 'block' ? '' : String(o.text ?? ''),
    leaderSections: [{
      leaderLines: leaders.map((pts) => ({ vertices: pts.map((p) => P3(p[0], p[1])) })),
      lastLeaderLinePoint: P3(L[0], L[1]), doglegVector: P3(dir, 0), doglegLength: z.dogleg,
    }],
    _ml: { v: 1, style: st.name, kind: st.kind, ...(st.kind === 'block' ? { block: st.block || BALLOON_BLOCK, attrs: { ...(o.attrs || {}) }, bs: z.bs } : {}) },
  };
  applyStyleLook(e, st, o.textStyle);
  layoutMLeader(e, o.blocks);
  return e;
}
/** Stilin görünüm alanlarını nesneye işler (yalnız varsayılandan farklı olanlar yazılır); textStyle: '' stilde kullanılacak geçerli yazı stili {name, widthFactor} */
export function applyStyleLook(e, st, textStyle = null) {
  const put = (k, v, d) => { if (v !== d) e[k] = v; else delete e[k]; };
  put('leaderLineType', st.ltype, 1); put('leaderLineColor', toRaw(st.lcol), RAW_BYBLOCK); put('leaderLineWeight', st.lw, -2);
  put('textColor', toRaw(st.tcol), RAW_BYBLOCK); put('textFrameEnabled', st.frame && st.kind !== 'block', false);
  put('textLeftAttachmentType', st.la, 1); put('textRightAttachmentType', st.ra, 1);
  put('textFillOn', !!st.mask, false); put('textBackgroundColorOn', !!st.mask, false);
  const r = {}, ts = st.tstyle || (textStyle?.name && textStyle.name.toUpperCase() !== 'STANDARD' ? textStyle.name : '');
  if (st.arrow) r.arrow = st.arrow;
  if (ts) r.tstyle = ts;
  if (Object.keys(r).length) e._mlr = r; else delete e._mlr;
  if (textStyle?.widthFactor > 0 && textStyle.widthFactor !== 1) e._ml.wf = textStyle.widthFactor; else if (e._ml) delete e._ml.wf;
  return e;
}
/** Stil değişince nesne: eski stildeki değeri taşıyan özellikler yeni stile uyar, nesnede ezilenler kalır (AutoCAD gibi). Değiştiyse true */
export function restyleMLeader(e, so, sn, blocks = null, styles = null) {
  const h = +e.textHeight || 2.5, a = styleSizes(so, h), b = styleSizes(sn, h), was = JSON.stringify(e), eq = (x, y) => Math.abs((+x || 0) - y) < 1e-9 * Math.max(1, Math.abs(y));
  const dl = () => (e.doglegEnabled === false ? 0 : +(e.leaderSections?.[0]?.doglegLength ?? e.doglegLength) || 0);
  if (eq(e.arrowheadSize, a.asz)) e.arrowheadSize = b.asz;
  if (eq(e.landingGap, a.gap)) e.landingGap = b.gap;
  if (eq(dl(), a.dogleg)) { e.doglegEnabled = b.dogleg > 0; e.doglegLength = b.dogleg; for (const s of e.leaderSections || []) s.doglegLength = b.dogleg; }
  if (e._ml.kind === 'block' && eq(e._ml.bs, a.bs)) e._ml.bs = b.bs;
  if (eq(h, a.h)) e.textHeight = b.h;
  const get = { ltype: ['leaderLineType', 1], lcol: ['leaderLineColor', RAW_BYBLOCK, toRaw], lw: ['leaderLineWeight', -2], tcol: ['textColor', RAW_BYBLOCK, toRaw], frame: ['textFrameEnabled', false], la: ['textLeftAttachmentType', 1], ra: ['textRightAttachmentType', 1] };
  for (const [k, [f, d, conv = (x) => x]] of Object.entries(get)) if ((e[f] ?? d) === conv(so[k]) && so[k] !== sn[k]) e[f] = conv(sn[k]);
  if (so.mask !== sn.mask && !!(e.textFillOn || e.textBackgroundColorOn) === so.mask) { e.textFillOn = sn.mask; e.textBackgroundColorOn = sn.mask; }
  const m = { ...(e._mlr || {}) };
  if (arrowKey(m.arrow) === so.arrow) m.arrow = sn.arrow;
  if (sn.tstyle && sn.tstyle !== so.tstyle && (m.tstyle || 'Standard').toUpperCase() === (so.tstyle || 'Standard').toUpperCase()) {
    m.tstyle = sn.tstyle;
    const wf = styles?.get(sn.tstyle.toUpperCase())?.widthFactor;
    if (wf > 0 && wf !== 1) e._ml.wf = wf;
    else delete e._ml.wf;
  }
  for (const k of ['arrow', 'tstyle']) if (!m[k]) delete m[k];
  if (Object.keys(m).length) e._mlr = m; else delete e._mlr;
  if (JSON.stringify(e) === was) return false;
  layoutMLeader(e, blocks);
  return true;
}
/**
 * Yazı stilinin genişlik çarpanı değişince MLEADER yazısının yeri de yenilenir (soldaki yazı iniş çizgisine binmesin). before / after:
 * yazı stili tabloları (AD → stil). Dosyadan gelen MLEADER ancak yazısının yeri değişecekse çevrilir.
 * @returns {{per: Map<object, object[]>, side: (s: 'before'|'after') => void}} per: belge → commit değişiklikleri; side: blok tanımları
 */
export function leaderWidthChanges(md, before, after) {
  const wfOf = (m, k) => { const w = +m?.get?.(k)?.widthFactor; return w > 0 ? w : 1; };
  const hot = new Set([...after.keys()].filter((k) => wfOf(before, k) !== wfOf(after, k)));
  const per = new Map(), blocks = [];
  const next = (e) => {
    const k = isMLeader(e) ? String(e._mlr?.tstyle || 'Standard').toUpperCase() : '';
    if (!hot.has(k)) return null;
    const x = clone(e);
    if (!nativizeMLeader(x) || x._ml.kind === 'block') return null;
    const wf = wfOf(after, k);
    if (wf !== 1) x._ml.wf = wf; else delete x._ml.wf;
    layoutMLeader(x, md.blocks);
    const a = e.textAnchor, b = x.textAnchor;
    return !isNativeML(e) && a && b && Math.hypot(a.x - b.x, a.y - b.y) < 1e-6 * (+x.textHeight || 1) ? null : JSON.stringify(x) === JSON.stringify(e) ? null : x;
  };
  if (hot.size) {
    const scan = (d) => { const ch = []; for (const [id, it] of d.items) { const x = next(it.e); if (x) ch.push({ id, before: clone(it.e), after: x }); } if (ch.length) per.set(d, ch); };
    scan(md);
    for (const L of md.layouts || []) if (L._doc || (L.entities || []).some(next)) scan(L._doc || md.paperDoc(L));
    for (const b of md.blocks?.values() || []) {
      if (/^\*(model|paper)_space/i.test(b.name || '')) continue;
      const list = (b.entities || []).map((e) => next(e) || e);
      if (list.some((e, i) => e !== b.entities[i])) blocks.push({ b, before: b.entities, after: list });
    }
  }
  return { per, side: (s) => { for (const x of blocks) if (x.b.entities === x[s === 'after' ? 'before' : 'after']) x.b.entities = x[s]; } };
}
/** Dosyadan okunan MLEADERSTYLE kayıtları (parsecore out.mlstyles) → stil tablosu; tabloda olan (VoltCAD'in sakladığı) stil korunur */
export function importStyles(doc, list) {
  const tab = (doc._mlStyles ||= {});
  let n = 0;
  for (const s of list || []) {
    const name = cleanStyleName(s.name);
    if (!name || (tab[name] && !(BUILTIN_STYLES[name] && JSON.stringify(tab[name]) === JSON.stringify(normalizeStyle(BUILTIN_STYLES[name], name))))) continue;
    if (name === 'DEVREBALON') continue; // yerleşik balon: DXF'te içerik bloğu anonimdir
    const k = +s.scale > 0 ? +s.scale : 1;
    tab[name] = normalizeStyle({
      desc: s.description && s.description !== name ? s.description : '', kind: s.contentType === 1 ? 'block' : 'mtext', h: (s.textHeight || 0) * k, asz: (s.arrowheadSize || 0) * k, dogleg: (s.doglegLength || 0) * k, gap: (s.landingGap || 0) * k,
      doglegOn: s.doglegEnabled !== false, block: s.block, bs: s.contentType === 1 ? (s.blockContentScale?.x || 1) * k : 0, frame: s.textFrameEnabled, ltype: s.leaderLineType, arrow: s.arrow, lcol: rawToVal(s.leaderLineColor), lw: s.leaderLineWeight,
      maxPts: s.maxLeaderSegmentPoints, tstyle: /^standard$/i.test(s.tstyle || '') ? 'Standard' : s.tstyle, tcol: rawToVal(s.textColor), la: s.textLeftAttachmentType, ra: s.textRightAttachmentType,
    }, name);
    n++;
  }
  return n;
}

/** Yazı genişliği tahmini (geometry.js ölçüsüyle; tarayıcıda Arial, düğümde karakter sayısı) */
export function textExtent(text, h) {
  const lines = cleanMText(String(text || '')).split('\n');
  let w = 0;
  for (const s of lines) w = Math.max(w, textWidth(s, h));
  return { w, n: lines.length };
}

/**
 * Türetilmiş alanları yeniler: yazı konumu (textAnchor) ve blok içeriğinin eklemesi (_ml.ins).
 * Kılavuz uçları ve iniş noktası değişmez. Yazı ilk satırı iniş çizgisi hizasında, kırılma ucundan gap kadar uzakta.
 */
export function layoutMLeader(e, blocks = null) {
  const sec = e.leaderSections?.[0];
  const L = xy(sec?.lastLeaderLinePoint);
  if (!L) return e;
  const d = unit(xy(sec.doglegVector) || [1, 0]);
  const dl = e.doglegEnabled === false ? 0 : +(sec.doglegLength ?? e.doglegLength) || 0;
  const end = [L[0] + d[0] * dl, L[1] + d[1] * dl];
  const h = +e.textHeight || 2.5, gap = e.landingGap ?? h / 2;
  const ml = e._ml;
  if (ml?.kind === 'block') {
    const R = +ml.bs > 0 ? +ml.bs : 1.6 * h;
    const c = ml.off ? [end[0] + (d[0] < 0 ? -1 : 1) * ml.off[0] * R, end[1] + ml.off[1] * R] : [end[0] + d[0] * R, end[1] + d[1] * R]; // off: okunan MLEADER'da blok ekleme noktasının kırılma ucuna farkı
    ml.ins = { insertionPoint: P3(c[0], c[1]), xScale: R, yScale: R, zScale: R, rotation: 0, name: ml.block || BALLOON_BLOCK, attribs: blockAttribs(ml, c, R, blocks, e) };
    e.textAnchor = P3(c[0], c[1]);
    return e;
  }
  const u = unit(xy(e.textDirection) || [1, 0]);
  const up = [-u[1], u[0]];
  const right = d[0] * u[0] + d[1] * u[1] >= 0;
  const at = (right ? e.textLeftAttachmentType : e.textRightAttachmentType) ?? 1;
  const full = hasFormatting(e.textContent) || e.textWidth > 0 || at !== 1 || e._ml?.wf > 0 || e.textAttachmentPoint > 1;
  const b = full ? mlTextBox(e, textWidth) : { w: textExtent(e.textContent, h).w, height: h, box: [0] };
  const off = (right ? gap : -(gap + b.w)) - b.box[0], T = attachDrop(at, h, b.height);
  e.textAnchor = P3(end[0] + u[0] * off + up[0] * T, end[1] + u[1] * off + up[1] * T);
  return e;
}

/** Blok içeriğinin öznitelikleri (dünya koordinatı): blok tanımındaki ATTDEF'lerden ya da yerleşik balon düzeninden */
function blockAttribs(ml, c, R, blocks, e) {
  const def = blocks?.get?.(ml.block) || (ml.block === BALLOON_BLOCK ? balloonBlockDef() : null);
  const out = [];
  const old = ml.ins;
  if (!def && old?.attribs?.length && +old.xScale > 0) {
    // blok tablosu yok (ör. dönüşüm): eski öznitelikler eklemeye göre aynı yerel konumda yeniden yerleşir
    const o = old.insertionPoint, k = R / old.xScale;
    return old.attribs.map((a) => {
      const q = (p) => (p ? P3(c[0] + (p.x - o.x) * k, c[1] + (p.y - o.y) * k) : p);
      return { ...clone(a), text: String(ml.attrs?.[a.tag] ?? a.text ?? ''), startPoint: q(a.startPoint), endPoint: q(a.endPoint), textHeight: (a.textHeight || 1) * k };
    });
  }
  for (const a of def?.entities || []) {
    if (a.type !== 'ATTDEF') continue;
    const t = typeof a.text === 'object' && a.text ? a.text : a;
    const ap = (t.halign || t.valign) && t.endPoint ? t.endPoint : t.startPoint;
    const bp = def.basePoint || { x: 0, y: 0 };
    const p = [c[0] + (ap.x - bp.x) * R, c[1] + (ap.y - bp.y) * R];
    const val = ml.attrs?.[a.tag] ?? (typeof t.text === 'string' ? t.text : '');
    out.push({ type: 'ATTRIB', layer: e.layer || '0', colorIndex: e.colorIndex ?? 256, tag: a.tag, text: String(val), startPoint: P3(p[0], p[1]), endPoint: P3(p[0], p[1]), textHeight: (t.textHeight || 1) * R, rotation: 0, halign: t.halign || 0, valign: t.valign || 0, flags: a.flags || 0 });
  }
  return out;
}

// ============================================================ düzenleme
const tp = (m, p) => { if (p && Number.isFinite(p.x)) { const x = m[0] * p.x + m[2] * p.y + m[4], y = m[1] * p.x + m[3] * p.y + m[5]; p.x = x; p.y = y; } };
const tv = (m, v) => { if (v && Number.isFinite(v.x)) { const x = m[0] * v.x + m[2] * v.y, y = m[1] * v.x + m[3] * v.y; v.x = x; v.y = y; } };

/** Afin dönüşüm (taşı / döndür / ölçekle / aynala): kılavuz noktaları dönüşür, yazı okunur kalır, içerik yeniden yerleşir */
export function transformMLeader(e, m, blocks = null) {
  const det = m[0] * m[3] - m[1] * m[2];
  const sc = Math.sqrt(Math.abs(det)) || 1;
  for (const sec of e.leaderSections || []) {
    for (const ln of sec.leaderLines || []) for (const v of ln.vertices || []) tp(m, v);
    tp(m, sec.lastLeaderLinePoint);
    if (sec.doglegVector) { tv(m, sec.doglegVector); const [x, y] = unit(xy(sec.doglegVector)); sec.doglegVector.x = x; sec.doglegVector.y = y; }
    if (sec.doglegLength) sec.doglegLength *= sc;
  }
  e.textHeight = (+e.textHeight || 2.5) * sc;
  if (e.arrowheadSize) e.arrowheadSize *= sc;
  if (e.doglegLength) e.doglegLength *= sc;
  if (e.landingGap != null) e.landingGap *= sc;
  if (e._ml?.bs) e._ml.bs *= sc;
  if (e.textDirection) {
    tv(m, e.textDirection);
    let [x, y] = unit(xy(e.textDirection));
    if (det < 0 && x < -1e-9) { x = -x; y = -y; } // aynada yazı okunur kalır (MIRRTEXT = 0)
    e.textDirection.x = x; e.textDirection.y = y;
  }
  return layoutMLeader(e, blocks);
}

/** Tutamaçlar: kılavuz köşeleri (mlv:s:l:v), iniş noktası (mll:s), içerik (mlt) */
export function mleaderGrips(e) {
  const g = [];
  (e.leaderSections || []).forEach((sec, s) => {
    (sec.leaderLines || []).forEach((ln, l) => (ln.vertices || []).forEach((v, k) => g.push({ k: `mlv:${s}:${l}:${k}`, x: v.x, y: v.y })));
    if (sec.lastLeaderLinePoint) g.push({ k: `mll:${s}`, x: sec.lastLeaderLinePoint.x, y: sec.lastLeaderLinePoint.y });
  });
  const c = contentPoint(e);
  if (c) g.push({ k: 'mlt', x: c[0], y: c[1] });
  return g;
}
/** İçerik tutamacının konumu: blokta ekleme noktası, yazıda yazının sol üst köşesi */
export function contentPoint(e) { return xy(e._ml?.ins?.insertionPoint) || xy(e._mlr?.ins?.insertionPoint) || xy(e.textAnchor); }

/** Tutamaçla düzenleme; p dünya koordinatı. Değişirse true. */
export function moveMLeaderGrip(e, k, p, blocks = null) {
  let m = /^mlv:(\d+):(\d+):(\d+)$/.exec(k);
  if (m) {
    const v = e.leaderSections?.[+m[1]]?.leaderLines?.[+m[2]]?.vertices?.[+m[3]];
    if (!v) return false;
    v.x = p[0]; v.y = p[1];
    if (+m[3] === (e.leaderSections[+m[1]].leaderLines[+m[2]].vertices.length - 1)) fixDogleg(e, +m[1]);
    layoutMLeader(e, blocks);
    return true;
  }
  m = /^mll:(\d+)$/.exec(k);
  if (m) {
    const sec = e.leaderSections?.[+m[1]];
    if (!sec?.lastLeaderLinePoint) return false;
    sec.lastLeaderLinePoint.x = p[0]; sec.lastLeaderLinePoint.y = p[1];
    fixDogleg(e, +m[1]);
    layoutMLeader(e, blocks);
    return true;
  }
  if (k === 'mlt') {
    const c = contentPoint(e);
    if (!c) return false;
    const dx = p[0] - c[0], dy = p[1] - c[1];
    for (const sec of e.leaderSections || []) if (sec.lastLeaderLinePoint) { sec.lastLeaderLinePoint.x += dx; sec.lastLeaderLinePoint.y += dy; }
    for (let s = 0; s < (e.leaderSections || []).length; s++) fixDogleg(e, s);
    layoutMLeader(e, blocks);
    return true;
  }
  return false;
}
/**
 * STRETCH (UZAT-TAŞI): yalnız kesişme penceresi [x0, y0, x1, y1] içindeki kılavuz köşeleri taşınır; iniş noktası ya da
 * içerik noktası penceredeyse iniş noktası (ve onunla içerik) taşınır. Hepsi içerdeyse sonuç bütün taşımadır (AutoCAD gibi).
 * @returns {boolean} değişti mi
 */
export function stretchMLeader(e, win, dx, dy, blocks = null) {
  const [x0, y0, x1, y1] = typeof win === 'function' ? [] : win, inw = typeof win === 'function' ? win : (p) => !!p && p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
  const c = contentPoint(e);
  const cIn = !!c && inw({ x: c[0], y: c[1] });
  let moved = false;
  (e.leaderSections || []).forEach((sec, s) => {
    for (const ln of sec.leaderLines || []) for (const v of ln.vertices || []) if (inw(v)) { v.x += dx; v.y += dy; moved = true; }
    const L = sec.lastLeaderLinePoint;
    if (L && (inw(L) || cIn)) { L.x += dx; L.y += dy; moved = true; }
    fixDogleg(e, s);
  });
  if (moved) layoutMLeader(e, blocks);
  return moved;
}

/** Kırılma yönü: iniş noktası kılavuzların son köşelerinin hangi yanındaysa o yana (AutoCAD gibi) */
function fixDogleg(e, s) {
  const sec = e.leaderSections?.[s];
  const L = xy(sec?.lastLeaderLinePoint);
  if (!L || !sec.doglegVector) return;
  let sx = 0;
  for (const ln of sec.leaderLines || []) { const v = ln.vertices?.[ln.vertices.length - 1]; if (v) sx += Math.sign(L[0] - v.x); }
  if (sx === 0) return;
  const d = Math.sign(sx);
  if (Math.abs(sec.doglegVector.y) < 1e-9) sec.doglegVector.x = d;
}

/** Kılavuz ekle (MLEADEREDIT / AIMLEADEREDITADD): pts = [uç, ara köşe…] */
export function addLeader(e, pts, blocks = null) {
  const sec = e.leaderSections?.[0];
  if (!sec || !pts?.length) return false;
  (sec.leaderLines ||= []).push({ vertices: pts.map((p) => P3(p[0], p[1])) });
  fixDogleg(e, 0);
  layoutMLeader(e, blocks);
  return true;
}
/** Uca en yakın kılavuzu kaldırır (en az bir kılavuz kalır) */
export function removeLeaderNear(e, p, blocks = null) {
  let best = null;
  (e.leaderSections || []).forEach((sec, s) => (sec.leaderLines || []).forEach((ln, l) => {
    const v = ln.vertices?.[0];
    if (!v) return;
    const d = Math.hypot(v.x - p[0], v.y - p[1]);
    if (!best || d < best.d) best = { s, l, d };
  }));
  const total = (e.leaderSections || []).reduce((n, sec) => n + (sec.leaderLines?.length || 0), 0);
  if (!best || total <= 1) return false;
  e.leaderSections[best.s].leaderLines.splice(best.l, 1);
  layoutMLeader(e, blocks);
  return true;
}

// ============================================================ parçalama / patlatma
/** Kılavuz çizgileri (uç → … → iniş → kırılma ucu) */
export function leaderPolylines(e) {
  const out = [];
  for (const sec of e.leaderSections || []) {
    const L = sec.lastLeaderLinePoint;
    for (const ln of sec.leaderLines || []) {
      const v = (ln.vertices || []).map((p) => [p.x, p.y]);
      if (L) v.push([L.x, L.y]);
      if (L && sec.doglegVector && e.doglegEnabled !== false) {
        const dl = +(sec.doglegLength ?? e.doglegLength) || 0;
        if (dl > 0) { v.push([L.x + sec.doglegVector.x * dl, L.y + sec.doglegVector.y * dl]); Object.defineProperty(v, 'dog', { value: true }); }
      }
      if (v.length >= 2) out.push(v);
    }
  }
  return out;
}

/** X / EXPLODE: polyline (eğride SPLINE) + ok + MTEXT (ve çerçeve) ya da öznitelikli blok eklemesi */
export function explodeMLeader(e) {
  const base = { layer: e.layer || '0', colorIndex: e.colorIndex ?? 256, ...(e.lineType ? { lineType: e.lineType } : {}), ...(e.lineweight != null ? { lineweight: e.lineweight } : {}) };
  if (e.color != null && e.colorIndex > 256) base.color = e.color;
  const own = (raw) => { const c = fromRaw(raw), o = { ...base }; if (c.colorIndex) { delete o.color; Object.assign(o, c); } return o; }, lb = own(e.leaderLineColor);
  const out = [], poly = (v, closed = false) => ({ type: 'LWPOLYLINE', ...lb, flag: closed ? 1 : 0, constantWidth: 0, vertices: v.map(([x, y]) => ({ x, y, bulge: 0 })) });
  const as = e.arrowheadSize ?? (+e.textHeight || 2.5), key = arrowKey(e._mlr?.arrow), type = e.leaderLineType ?? 1;
  if (type !== 0) for (const v of leaderPolylines(e)) {
    const tail = e.doglegEnabled !== false && v.length > 2 && v.dog ? v.slice(-2) : null, body = tail ? v.slice(0, -1) : v;
    if (type === 2 && body.length > 2) {
      const C = splineControls(body), n = (C.length - 1) / 3;
      out.push({ type: 'SPLINE', ...lb, flag: 8, degree: 3, knots: [0, ...Array.from({ length: n + 1 }, (_, i) => [i, i, i]).flat(), n], controlPoints: C.map(([x, y]) => P3(x, y)), weights: C.map(() => 1), fitPoints: [], numberOfFitPoints: 0 });
      if (tail) out.push(poly(tail));
    } else out.push(poly(v));
    const [a, b] = type === 2 && body.length > 2 ? [v[0], splineControls(body)[1]] : v, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!(L > 0) || !(as > 0)) continue;
    const ang = Math.atan2(a[1] - b[1], a[0] - b[0]);
    if (!(key in ARROWS)) { out.push({ type: 'INSERT', ...lb, name: key, insertionPoint: P3(a[0], a[1]), xScale: as, yScale: as, zScale: as, rotation: ang, columnCount: 1, rowCount: 1, extrusionDirection: { x: 0, y: 0, z: 1 } }); continue; }
    for (const g of arrowParts(key, a[0], a[1], ang, key === '' ? Math.min(as, L) : as)) {
      const q = []; const src = g.k === 'fill' ? g.rings[0] : g.pts;
      for (let i = 0; i < src.length; i += 2) q.push([src[i], src[i + 1]]);
      if (g.k !== 'fill') { out.push(poly(q)); continue; }
      const S = (p1, p2, p3, p4) => out.push({ type: 'SOLID', ...lb, corner1: P3(...p1), corner2: P3(...p2), corner3: P3(...p3), corner4: P3(...p4), extrusionDirection: { x: 0, y: 0, z: 1 } });
      if (q.length === 3) S(q[0], q[1], q[2], q[2]); else if (q.length === 4) S(q[0], q[1], q[3], q[2]);
      else for (let i = 1; i + 1 < q.length; i += 2) S(q[0], q[i], q[Math.min(i + 2, q.length - 1)], q[i + 1]); // dolu daire: dörtgen dilimler
    }
  }
  const c = contentEntity(e, base);
  if (c) out.push(c.type === 'MTEXT' ? { ...c, ...(fromRaw(e.textColor).colorIndex ? { color: undefined, ...fromRaw(e.textColor) } : {}) } : c);
  if (c?.type === 'MTEXT' && e.textFrameEnabled) {
    const [x0, y0, x1, y1] = mlTextBox(e, textWidth).box, g = e.landingGap ?? c.textHeight / 2, k = Math.cos(c.rotation), n = Math.sin(c.rotation);
    out.push(poly([[x0 - g, y0 - g], [x1 + g, y0 - g], [x1 + g, y1 + g], [x0 - g, y1 + g]].map(([x, y]) => [c.insertionPoint.x + x * k - y * n, c.insertionPoint.y + x * n + y * k]), true));
  }
  return out;
}
/** İçerik varlığı: MTEXT (sol üst bağlantı) ya da INSERT (öznitelikli) */
export function contentEntity(e, base = { layer: e.layer || '0', colorIndex: e.colorIndex ?? 256 }) {
  const ins = e._ml?.ins;
  if (ins?.name) return { type: 'INSERT', ...base, name: ins.name, insertionPoint: { ...ins.insertionPoint }, xScale: ins.xScale, yScale: ins.yScale, zScale: ins.zScale, rotation: ins.rotation || 0, columnCount: 1, rowCount: 1, extrusionDirection: { x: 0, y: 0, z: 1 }, attribs: clone(ins.attribs || []) };
  if (e.textContent && e.textAnchor) {
    return { ...mlText(e), ...base };
  }
  return null;
}

// ============================================================ XDATA (VoltCAD verisi)
// JSON yalnız ASCII'dir (ASCII dışı → \uXXXX): DXF yazıcısı ASCII dışını \U+XXXX'e genişletir ve 255'i aşan XDATA dizgisini
// atar (dxfcompat.js xdataPairs). 240 karakteri aşan kayıt "n|parça" biçiminde en çok 4 alana bölünür (ML_XKEYS).
export const ML_XKEYS = ['_ml', '_ml1', '_ml2', '_ml3'];
const ML_CH = 240;
const asciiJson = (o) => JSON.stringify(o).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const mlRest = (e) => { const { ins, ...rest } = e._ml; void ins; return rest; };
const mlShort = (rest) => asciiJson({ v: 1, style: rest.style, kind: rest.kind, block: rest.block, bs: rest.bs });
/** _ml'nin kalıcı kısmı tek dizgi olarak (ins türetilir, saklanmaz); 240'ı aşarsa kısaltılmış kayıt */
export function mlXdata(e) {
  if (!isNativeML(e)) return undefined;
  const rest = mlRest(e);
  const s = asciiJson(rest);
  return s.length <= ML_CH ? s : mlShort(rest);
}
/** k. XDATA alanı (ML_XKEYS[k]): kısa kayıt yalnız _ml'de düz JSON; uzun kayıt "n|parça" parçaları; 4 parçaya da sığmazsa kısaltılmış */
export function mlXdataPart(e, k) {
  if (!isNativeML(e)) return undefined;
  const rest = mlRest(e);
  const s = asciiJson(rest);
  const n = Math.ceil(s.length / ML_CH);
  if (n <= 1 || n > ML_XKEYS.length) return k === 0 ? (n <= 1 ? s : mlShort(rest)) : undefined;
  return k < n ? `${n}|${s.slice(k * ML_CH, (k + 1) * ML_CH)}` : undefined;
}
/** XDATA'dan geri okuma (k: alan sırası); parçalı kayıtta tüm parçalar gelince uygulanır. Uygulandıysa true. */
export function mlXdataSet(e, v, k = 0) {
  let o;
  const pm = /^(\d+)\|([\s\S]*)$/.exec(String(v ?? ''));
  if (pm) {
    const n = +pm[1];
    const parts = (e.__mlParts ||= []);
    parts[k] = pm[2];
    for (let i = 0; i < n; i++) if (parts[i] == null) return false;
    delete e.__mlParts;
    v = parts.slice(0, n).join('');
  }
  try { o = JSON.parse(String(v || '')); } catch { return false; }
  if (!o || typeof o !== 'object' || !isMLeader(e)) return false;
  e._ml = { v: 1, style: cleanStyleName(o.style) || 'Standard', kind: o.kind === 'block' ? 'block' : 'mtext' };
  if (e._ml.kind === 'block') { e._ml.block = String(o.block || BALLOON_BLOCK); e._ml.attrs = o.attrs && typeof o.attrs === 'object' ? { ...o.attrs } : {}; if (+o.bs > 0) e._ml.bs = +o.bs; if (Array.isArray(o.off) && o.off.length === 2 && o.off.every(Number.isFinite)) e._ml.off = [...o.off]; e.textContent = ''; }
  else if (typeof e.textContent === 'string') e.textContent = e._mlr ? unescU(e.textContent) : fixReadText(e.textContent); // _mlr: okuyucu (dwg/mleaderread.js) yazıyı doğru çözdü
  if (+o.wf > 0) e._ml.wf = +o.wf;
  slimRefs(e);
  return true;
}

const unescU = (s) => s.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
/**
 * libredwg-web (0.9.x) R2004 DXF'teki MULTILEADER yazısını UTF-16 olarak okuyor (her kod birimi iki ASCII bayt; XDATA
 * uygulama adındaki hatanın aynısı, bkz. dxfcompat.js decodeAppName). VoltCAD yazısı yalnız ASCII + \U+XXXX kaçışı
 * içerdiğinden baytlar çözülüp kaçışlar açılır. Yalnız VoltCAD verili (yerel) MLEADER'da uygulanır.
 */
export function fixReadText(s) {
  s = String(s ?? '');
  if (!/^[\x00-\x7e]*$/.test(s)) {
    let out = '', ok = true;
    for (let i = 0; i < s.length && ok; i++) {
      const c = s.charCodeAt(i), lo = c & 0xff, hi = c >> 8;
      if (!lo) break;
      if (lo > 0x7e || (hi && (hi < 0x09 || hi > 0x7e))) ok = false;
      out += String.fromCharCode(lo);
      if (!hi) break;
      out += String.fromCharCode(hi);
    }
    if (ok) s = out;
  }
  return s.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

// ============================================================ DXF 2004 yazımı
const BYBLOCK = -1056964608; // 0xC1000000: renk ByBlock (MLEADER ham int32)
const BG_NONE = -939524096;  // 0xC8000000: arka plan rengi yok
const OVR = { landingGap: 32, dogleg: 64, doglegLen: 128, arrowSize: 512, content: 1024, textHeight: 65536, block: 524288 };
const wstate = new WeakMap();
function stateOf(w) {
  let s = wstate.get(w);
  if (!s) { s = { styles: new Map(), anonN: 0, natives: 0, refs: [] }; wstate.set(w, s); }
  return s;
}
/** Şablondaki kayıt tutamacı: (0, tür) kaydında 2 = ad (ad verilmezse ilk kayıt) */
function recordHandle(w, type, name = null) {
  const P = w.P;
  for (let i = 0; i < P.length; i++) {
    if (P[i][0] !== 0 || P[i][1] !== type) continue;
    let h = null, nm = null;
    for (let j = i + 1; j < P.length && P[j][0] !== 0; j++) { if (P[j][0] === 5 && h == null) h = P[j][1]; if (P[j][0] === 2 && nm == null) nm = P[j][1]; }
    if (name == null || String(nm).toUpperCase() === String(name).toUpperCase()) return h;
  }
  return null;
}
function styleHandle(w, e, doc) {
  const s = stateOf(w);
  const name = e._ml?.style || 'Standard';
  let r = s.styles.get(name);
  if (!r) {
    const st = normalizeStyle(doc?._mlStyles?.[name] || BUILTIN_STYLES[name] || BUILTIN_STYLES.Standard, name);
    const h = name.toUpperCase() === 'STANDARD' ? recordHandle(w, 'MLEADERSTYLE') || w.H() : w.H();
    r = { name, handle: h, st, e };
    s.styles.set(name, r);
  }
  return r.handle;
}
const mtx16 = (c, s, sx, sy, sz, tx, ty) => [sx * c, -sy * s, 0, tx, sx * s, sy * c, 0, ty, 0, 0, sz, 0, 0, 0, 0, 1];

/**
 * Yerel MLEADER'ın DXF yazımı. native: true → MULTILEADER nesnesi (+ MLEADERSTYLE, sınıf kaydı; blok içerik anonim *U
 * bloğuna sabitlenir), false → düzenlenebilir LEADER + MTEXT / INSERT (varsayılan; AutoCAD dışı programlarla uyumlu).
 * Yerel olmayan (dosyadan okunan) MLEADER'da false döner (çekirdek yazıcı yazar).
 */
export function writeMLeaderDxf(e, owner, w, { native = false } = {}) {
  let x = e;
  if (!isNativeML(e)) { x = clone(e); if (!nativizeMLeader(x)) return false; } // r5: okunan MLEADER de yerel yazılır; tutamaç ve ek veri özgün nesneden (common)
  return native && !w.inBlockDef ? writeNative(x, owner, w, e) : writeExplodedML(x, owner, w);
}

function writeExplodedML(e, owner, w) {
  const o = w.out;
  const h = +e.textHeight || 2.5, as = +e.arrowheadSize || h;
  const style = w.dimStyleFor({ _native: true, _dimTxt: h, _dimAsz: as, _prec: 2 });
  let n = 0;
  for (const v of leaderPolylines(e)) {
    w.common('LEADER', e, owner, 'AcDbLeader');
    o.s(3, style); o.i(71, 1); o.i(72, 0); o.i(73, 3); o.i(74, 0); o.i(75, 0);
    o.f(40, h); o.f(41, 0); o.i(76, v.length);
    for (const [x, y] of v) o.pt(10, P3(x, y));
    n++;
  }
  const base = { layer: e.layer, colorIndex: e.colorIndex, color: e.color, ...(e._hex ? { _hex: e._hex } : {}) };
  const c = contentEntity(e, base);
  if (c && (c.type !== 'INSERT' || w.doc.blocks.has(c.name))) { w.writeEnt(c, owner); n++; }
  return n > 0;
}

const OVR2 = { ltype: 1, lcol: 2, lw: 8, arrow: 256, tstyle: 2048, la: 4096, tcol: 32768, frame: 131072, ra: 1 << 25 };
function writeNative(e, owner, w, e0 = e) {
  const o = w.out, s = stateOf(w), doc = w.doc;
  const sec0 = e.leaderSections?.[0];
  if (!sec0?.lastLeaderLinePoint) return writeExplodedML(e, owner, w);
  const block = e._ml?.kind === 'block' && e._ml.ins;
  // blok içerik: öznitelik değerleri sabitlenmiş anonim blok (başka programlar ATTDEF tutamaçlarını bilmeden doğru çizer)
  let blockBr = null, bins = null;
  if (block) {
    const src = doc.blocks.get(block.name) || (block.name === BALLOON_BLOCK ? balloonBlockDef() : null);
    if (src) {
      const ents = [];
      for (const be of src.entities || []) if (be.type !== 'ATTDEF') ents.push({ ...clone(be), colorIndex: 0 });
      const bp = src.basePoint || { x: 0, y: 0 };
      for (const a of src.entities || []) {
        if (a.type !== 'ATTDEF') continue;
        const t = typeof a.text === 'object' && a.text ? a.text : a;
        const val = e._ml.attrs?.[a.tag] ?? (typeof t.text === 'string' ? t.text : '');
        if (!String(val)) continue;
        const sp = { x: t.startPoint.x - bp.x, y: t.startPoint.y - bp.y, z: 0 }, ep = t.endPoint ? { x: t.endPoint.x - bp.x, y: t.endPoint.y - bp.y, z: 0 } : sp;
        ents.push({ type: 'TEXT', layer: '0', colorIndex: 0, text: String(val), startPoint: sp, endPoint: ep, textHeight: t.textHeight || 1, rotation: t.rotation || 0, xScale: 1, halign: t.halign || 0, valign: t.valign || 0 });
      }
      let max = 0;
      for (const k of doc.blocks.keys()) { const m = /^\*U(\d+)$/i.exec(k); if (m) max = Math.max(max, +m[1]); }
      const name = `*U${max + 200000 + ++s.anonN}`;
      blockBr = w.addBlock(name, ents);
      bins = block;
    }
  }
  const h = +e.textHeight || 2.5, as = +e.arrowheadSize || h, dl = e.doglegEnabled === false ? 0 : +(sec0.doglegLength ?? e.doglegLength) || 0;
  const gap = e.landingGap ?? h / 2;
  const sh = styleHandle(w, e, doc);
  const tsh = recordHandle(w, 'STYLE', 'Standard'), tstyle = e._mlr?.tstyle || '', arrow = arrowKey(e._mlr?.arrow);
  // yazı stili ve ok bloğu kayıtları sonra yazılır: tutamaçlar sonlandırıcıda doldurulur
  const refTo = (code, k, name) => { o.raw(code, k === 'STYLE' ? tsh || '0' : '0'); s.refs.push({ pair: o.a[o.a.length - 1], k, name }); };
  const styleRef = (code) => { if (tstyle && tstyle.toUpperCase() !== 'STANDARD') refTo(code, 'STYLE', tstyle); else if (tsh) o.raw(code, tsh); };
  const lcol = e.leaderLineColor ?? BYBLOCK, tcol = e.textColor ?? BYBLOCK, la = e.textLeftAttachmentType ?? 1, ra = e.textRightAttachmentType ?? 1, tap = e.textAttachmentPoint >= 1 && e.textAttachmentPoint <= 3 ? e.textAttachmentPoint : 1;
  const st = normalizeStyle(doc?._mlStyles?.[e._ml.style] || BUILTIN_STYLES[e._ml.style] || BUILTIN_STYLES.Standard, e._ml.style);
  let ovr = 0;
  for (const [k, a, b] of [['ltype', e.leaderLineType ?? 1, st.ltype], ['lcol', lcol, toRaw(st.lcol)], ['lw', e.leaderLineWeight ?? -2, st.lw], ['arrow', arrow, st.arrow], ['tstyle', tstyle.toUpperCase() || 'STANDARD', st.tstyle.toUpperCase() || 'STANDARD'], ['la', la, st.la], ['tcol', tcol, toRaw(st.tcol)], ['frame', !!e.textFrameEnabled, st.frame], ['ra', ra, st.ra]]) if (a !== b) ovr |= OVR2[k];
  const lth = recordHandle(w, 'LTYPE', 'ByBlock');
  const L = sec0.lastLeaderLinePoint, d = sec0.doglegVector || { x: 1, y: 0 };
  const base = { x: L.x + d.x * dl, y: L.y + d.y * dl, z: 0 };
  const hasText = !bins && !!e.textContent;
  w.common('MULTILEADER', e0, owner, 'AcDbMLeader');
  o.i(270, 2);
  o.raw(300, 'CONTEXT_DATA{');
  o.f(40, 1); o.pt(10, base); o.f(41, h); o.f(140, as); o.f(145, gap);
  o.i(174, la); o.i(175, ra); o.i(176, 0); o.i(177, 0);
  if (hasText) {
    const td = e.textDirection || { x: 1, y: 0 };
    o.i(290, 1);
    const txt = w.enc(e.textContent);
    o.raw(304, txt);
    o.f(11, 0); o.f(21, 0); o.f(31, 1);
    styleRef(340);
    o.pt(12, e.textAnchor); o.pt(13, { x: td.x, y: td.y, z: 0 });
    o.f(42, 0); o.f(43, e.textWidth || 0); o.f(44, 0); o.f(45, e.textLineSpacingFactor || 1);
    o.i(170, e.textLineSpacingStyle === 2 ? 2 : 1); o.i(90, tcol); o.i(171, tap); o.i(172, 1); o.i(91, e.textBackgroundColor ?? BG_NONE); o.f(141, e.textBackgroundScaleFactor || 1.5); o.i(92, 0);
    o.i(291, e.textBackgroundColorOn ? 1 : 0); o.i(292, e.textFillOn ? 1 : 0); o.i(173, 0); o.i(293, 0); o.f(142, 0); o.f(143, 0); o.i(294, 0); o.i(295, 0);
  } else o.i(290, 0);
  if (bins && blockBr) {
    const R = bins.xScale || 1, rot = bins.rotation || 0;
    o.i(296, 1);
    o.raw(341, blockBr);
    o.f(14, 0); o.f(24, 0); o.f(34, 1);
    o.pt(15, bins.insertionPoint); o.f(16, R); o.f(26, bins.yScale || R); o.f(36, bins.zScale || R);
    o.f(46, rot); o.i(93, BYBLOCK);
    for (const x of mtx16(Math.cos(rot), Math.sin(rot), R, bins.yScale || R, bins.zScale || R, bins.insertionPoint.x, bins.insertionPoint.y)) o.f(47, x);
  } else o.i(296, 0);
  o.f(110, 0); o.f(120, 0); o.f(130, 0); o.f(111, 1); o.f(121, 0); o.f(131, 0); o.f(112, 0); o.f(122, 1); o.f(132, 0);
  o.i(297, 0);
  (e.leaderSections || []).forEach((sec, si) => {
    if (!sec.lastLeaderLinePoint) return;
    const sd = sec.doglegVector || { x: 1, y: 0 };
    o.raw(302, 'LEADER{');
    o.i(290, 1); o.i(291, 1);
    o.pt(10, sec.lastLeaderLinePoint); o.pt(11, { x: sd.x, y: sd.y, z: 0 });
    o.i(90, si); o.f(40, e.doglegEnabled === false ? 0 : +(sec.doglegLength ?? e.doglegLength) || 0);
    (sec.leaderLines || []).forEach((ln, li) => {
      o.raw(304, 'LEADER_LINE{');
      for (const v of ln.vertices || []) o.pt(10, v);
      o.i(91, li);
      o.raw(305, '}');
    });
    o.raw(303, '}');
  });
  o.raw(301, '}');
  o.raw(340, sh);
  o.i(90, OVR.landingGap | OVR.dogleg | OVR.doglegLen | OVR.arrowSize | OVR.content | OVR.textHeight | (bins ? OVR.block : 0) | ovr);
  o.i(170, e.leaderLineType ?? 1); o.i(91, lcol);
  if (lth) o.raw(341, lth);
  o.i(171, e.leaderLineWeight ?? -2); o.i(290, 1); o.i(291, dl > 0 ? 1 : 0); o.f(41, dl);
  if (arrow) refTo(342, 'BLOCK', arrow);
  o.f(42, as);
  o.i(172, bins ? 1 : hasText ? 2 : 0);
  styleRef(343);
  o.i(173, la); o.i(95, ra); o.i(174, 1); o.i(175, 0); o.i(92, tcol); o.i(292, e.textFrameEnabled ? 1 : 0);
  if (bins && blockBr) o.raw(344, blockBr);
  o.i(93, BYBLOCK); o.f(10, 1); o.f(20, 1); o.f(30, 1); o.f(43, 0); o.i(176, 0); o.i(293, 0);
  o.i(294, 0); o.i(178, 0); o.i(179, tap); o.f(45, 1);
  // libredwg-web ENTITIES'te tanımadığı varlıkta okumayı keser: kayıt ENTITIES sonuna taşınır (dxf2004.js extW.tail)
  const arr = o.a;
  for (let k = arr.length - 1; k >= 0; k--) if (arr[k][0] === 0 && arr[k][1] === 'MULTILEADER') { (w.tail ||= new WeakSet()).add(arr[k]); break; }
  s.natives++;
  return true;
}

/**
 * DXF sonlandırıcı: yerel MLEADER yazıldıysa MULTILEADER sınıfı ve kullanılan MLEADERSTYLE nesneleri eklenir
 * (Standard şablondaki kayıt güncellenir; diğerleri şablondan çoğaltılıp ACAD_MLEADERSTYLE sözlüğüne bağlanır).
 */
export function mleaderFinalize(w) {
  const s = wstate.get(w);
  if (!s?.natives) return;
  const P = w.P, num = (v) => w.num(v);
  for (const r of s.refs) if (r.k === 'BLOCK') r.pair[1] = dimRefHandle(w, 'DIMBLK', r.name) || '0';
  (w.last ||= []).push(() => { for (const r of s.refs) if (r.k === 'STYLE') r.pair[1] = recordHandle(w, 'STYLE', w.enc(r.name)) || r.pair[1]; });
  // sınıf kaydı
  const cs = P.findIndex((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'CLASSES');
  if (cs >= 0) {
    const ce = P.findIndex((p, i) => i > cs && p[0] === 0 && p[1] === 'ENDSEC');
    let have = false;
    for (let i = cs; i < ce; i++) if (P[i][0] === 1 && P[i][1] === 'MULTILEADER') have = true;
    if (!have) P.splice(ce, 0, [0, 'CLASS'], [1, 'MULTILEADER'], [2, 'AcDbMLeader'], [3, 'ACDB_MLEADER_CLASS'], [90, '3071'], [91, String(s.natives)], [280, '0'], [281, '1']);
  }
  // stil nesneleri
  const si = P.findIndex((p) => p[0] === 0 && p[1] === 'MLEADERSTYLE');
  if (si < 0) return;
  let se = si + 1; while (P[se][0] !== 0) se++;
  const tpl = P.slice(si, se).map((x) => [...x]);
  const dictH = (() => { for (let j = si + 1; j < se; j++) if (P[j][0] === 330) return P[j][1]; return 'F'; })();
  const patch = (rec, r) => { // kayda yeni çift ekleyebilir: dönen dizi P'ye geri yazılmalı
    const z = styleSizes(r.st, +r.e.textHeight || 2.5);
    const set = (code, v) => { const i = rec.findIndex((x) => x[0] === code); if (i >= 0) rec[i][1] = v; };
    set(170, r.st.kind === 'block' ? '1' : '2'); set(42, num(z.gap)); set(43, num(z.dogleg)); set(44, num(z.asz)); set(45, num(z.h));
    set(291, z.dogleg > 0 ? '1' : '0'); set(3, w.enc(r.st.desc || r.name));
    const t = r.st, ref = (code, k, name) => {
      let i = rec.findIndex((x) => x[0] === code);
      if (i < 0) { if (!name) return; i = rec.findIndex((x) => x[0] === (code === 341 ? 44 : 174)); rec.splice(i, 0, [code, '0']); }
      if (k === 'BLOCK') rec[i][1] = (name && dimRefHandle(w, 'DIMBLK', name)) || '0'; else if (name) s.refs.push({ pair: rec[i], k, name });
    };
    set(173, String(t.ltype)); set(91, String(toRaw(t.lcol))); set(92, String(t.lw)); set(90, String(t.maxPts)); set(174, String(t.la)); set(178, String(t.ra)); set(93, String(toRaw(t.tcol))); set(292, t.frame ? '1' : '0');
    ref(341, 'BLOCK', t.arrow); ref(342, 'STYLE', t.tstyle);

  };
  const adds = [], dict = [];
  for (const r of s.styles.values()) {
    if (r.name.toUpperCase() === 'STANDARD') { const rec = P.slice(si, se); patch(rec, r); P.splice(si, se - si, ...rec); se = si + rec.length; continue; }
    const rec = tpl.map((x) => [...x]);
    rec[rec.findIndex((x) => x[0] === 5)][1] = r.handle;
    patch(rec, r);
    adds.push(...rec);
    dict.push([3, w.enc(r.name)], [350, r.handle]);
  }
  if (adds.length) {
    P.splice(se, 0, ...adds);
    const di = P.findIndex((p, i) => p[0] === 0 && p[1] === 'DICTIONARY' && P[i + 1]?.[0] === 5 && P[i + 1][1] === dictH);
    if (di >= 0) { let j = di + 1; while (P[j][0] !== 0) j++; P.splice(j, 0, ...dict); }
  }
}
