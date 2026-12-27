// Proje hijyeni (HIJYEN / CLEANUP) — tek tıkla temizlik hattı. Saf mantık, DOM yok.
//
// Adımlar (sırayla; her biri açılıp kapatılabilir):
//   1) AUDIT      geçersiz değerler: NaN/sonsuz koordinat, sıfır/geçersiz ölçek, yükseklik, renk, çizgi kalınlığı, katmansız nesne,
//                 eksik katman tanımı, tanımsız bloğa başvuru, boş blok eklemesi (ezdxf src/ezdxf/audit.py "denetle → raporla →
//                 onar" kalıbı, MIT — yalnız yaklaşım alındı, kod kopyalanmadı)
//   2) Bozuk      sıfır uzunluklu / bozuk geometri (src/overkill.js isDegenerate) ve boş yazılar (AutoCAD PURGE "zero-length
//                 geometry and empty text objects")
//   3) OVERKILL   src/overkill.js (yinelenen / örtüşen / eş doğrultulu; polyline sadeleştirme); isteğe bağlı blok tanımlarında
//   4) Boşluk     uç noktaları tolerans içinde (ör. 0,01 mm) birbirine yapıştırma; kopuk polyline'ları birleştirme / kapatma
//   5) PURGE      kullanılmayan katman, blok, yazı stili, çizgi tipi (iç içe kullanım erişilebilirlik taramasıyla)
//   6) Standart   (isteğe bağlı) bağlı CAD standardına göre katman düzeltmeleri (src/standards.js, Dalga 1)
//
// Önizleme: runHygiene() belgenin kopyala-yaz modeli üzerinde çalışır, belge DEĞİŞMEZ; rapor sayaçları + nesne listesi.
// Uygulama: commitHygiene() modeli belgeyle karşılaştırıp tek commit (+ tablo kancaları) yapar; standart düzeltmesi ayrı
// commit olur ve ikisi undomem.js combineOps ile TEK geri alma adımında birleştirilir.
import { overkillEntities, isDegenerate, propKey, dataKey, isRoomPart, normalizeOverkillOptions, simplifyPolyline, OVERKILL_COUNT_LABELS } from './overkill.js';
import { mlBlockRefs } from './mleaderrefs.js';
import { normalizeOcs, DEFAULT_LTYPES } from './document.js';
import { cleanMText, LW_TABLE } from './geometry.js';
import { effectiveBlockName } from './dxf/effname.js'; // u2-10a
import { checkStandards, fixProblems, commitFix, getDimStyleTable } from './standards.js';
import { combineOps, isGroupOpen } from './undomem.js';
import { t, tOut, N_, numLocale, getOutLang } from './i18n.js';
import { csvRow, csvCellQ, csvDec } from './csvout.js';
import { uprightAttr } from './electrical.js';

const TAU = Math.PI * 2;
const clone = (o) => structuredClone(o);
const norm = (a) => ((a % TAU) + TAU) % TAU;
const U = (s) => String(s ?? '').toUpperCase();

/** INSUNITS → 1 çizim biriminin mm karşılığı (birimsiz: mm kabul edilir) */
export const MM_PER_UNIT = { 0: 1, 1: 25.4, 2: 304.8, 3: 1609344, 4: 1, 5: 10, 6: 1000, 7: 1e6, 8: 25.4e-6, 9: 0.0254, 10: 914.4, 11: 1e-7, 12: 1e-6, 13: 1e-3, 14: 100, 15: 10000, 16: 100000 };
export const mmToUnits = (mm, units = 4) => mm / (MM_PER_UNIT[units] ?? 1);

export const HYGIENE_DEFAULTS = Object.freeze({
  audit: true,
  degenerate: true,
  emptyText: true,
  emptyBlockRefs: true,
  uprightAttrs: false,    // eski sürümlerin baş aşağı yazdığı devre numarası (yalnız istenince)
  overkill: true,
  overkillOpts: { tol: 1e-6, ignore: [], plines: true, ignoreWidths: false, noBreak: false, overlap: true, endToEnd: false, contained: true },
  blocks: false,          // OVERKILL'i blok tanımlarında da çalıştır ("blokları bozma" varsayılanı: kapalı)
  gaps: true,
  gapTolMm: 0.01,         // boşluk toleransı (mm; çizim birimine çevrilir)
  joinPlines: true,       // kopuk polyline'ları birleştir
  joinLines: false,       // zincirde LINE/ARC da polyline'a katılsın
  closePlines: true,      // ucu başına tolerans içinde gelen polyline'ı kapat
  purge: true,
  purgeLayers: true, purgeBlocks: true, purgeStyles: true, purgeLtypes: true,
  standards: false,
});

// Adım ve düzeltme etiketleri Türkçe kaynak (N_) tutulur; kullanıldığı yerde çevrilir: diyalog t(), CSV tOut().
// Nesne açıklamaları (desc) yalnız CSV'ye yazılır → üretilirken tOut().
export const STEPS = [
  { key: 'audit', label: N_('Denetim (AUDIT)') },
  { key: 'degenerate', label: N_('Sıfır uzunluklu / bozuk nesneler') },
  { key: 'overkill', label: N_('Yinelenen ve örtüşen nesneler (OVERKILL)') },
  { key: 'gaps', label: N_('Küçük boşluklar ve kopuk polyline\'lar') },
  { key: 'purge', label: N_('Kullanılmayanları temizle (PURGE)') },
  { key: 'standards', label: N_('Katman standardı') },
];

export const FIX_LABELS = {
  nan: N_('Geçersiz (NaN/sonsuz) koordinatlı nesne silindi'),
  nanVert: N_('Polyline: geçersiz köşe kaldırıldı'),
  badValue: N_('Geçersiz özellik değeri düzeltildi'),
  noLayer: N_('Katmansız nesne 0 katmanına alındı'),
  missingLayer: N_('Eksik katman tanımı eklendi'),
  missingBlock: N_('Tanımsız bloğa başvuru silindi'),
  emptyBlockRef: N_('Boş blok eklemesi silindi'),
  upright: N_('Baş aşağı devre numarası okunur yapıldı'),
  zero: N_('Sıfır uzunluklu / bozuk nesne silindi'),
  emptyText: N_('Boş yazı silindi'),
  ...Object.fromEntries(Object.entries(OVERKILL_COUNT_LABELS).map(([k, v]) => ['ok_' + k, v])),
  blockOverkill: N_('Blok tanımı içinde temizlenen nesne'),
  snap: N_('Uç nokta yapıştırıldı'),
  gap: N_('Boşluk kapatıldı'),
  join: N_('Kopuk polyline birleştirildi (silinen parça)'),
  closed: N_('Polyline kapatıldı'),
  layer: N_('Kullanılmayan katman silindi'),
  block: N_('Kullanılmayan blok tanımı silindi'),
  textstyle: N_('Kullanılmayan yazı stili silindi'),
  linetype: N_('Kullanılmayan çizgi tipi silindi'),
  std: N_('Katman standardına uyarlanacak katman'),
  locked: N_('Kilitli katmanda (atlandı)'),
};

export function normalizeHygieneOptions(o = {}) {
  const r = { ...HYGIENE_DEFAULTS, ...o };
  r.overkillOpts = normalizeOverkillOptions({ ...HYGIENE_DEFAULTS.overkillOpts, ...(o.overkillOpts || {}) });
  const g = Number(r.gapTolMm);
  r.gapTolMm = Number.isFinite(g) && g >= 0 ? g : HYGIENE_DEFAULTS.gapTolMm;
  for (const k of Object.keys(HYGIENE_DEFAULTS)) if (typeof HYGIENE_DEFAULTS[k] === 'boolean') r[k] = !!r[k];
  return r;
}

// ---------------------------------------------------------------- model (kopyala-yaz)
/** Belgenin hafif kopyası: nesneler PAYLAŞILIR, değişen her şey yeni nesneyle değiştirilir (belge değişmez) */
export function createModel(doc) {
  return {
    name: doc.name, units: doc.units, src: doc,
    items: new Map([...doc.items].map(([id, it]) => [id, { id, e: it.e }])),
    order: doc.order.slice(),
    layers: new Map(doc.layers), blocks: new Map(doc.blocks), ltypes: new Map(doc.ltypes || []), textStyles: new Map(doc.textStyles || []),
    layouts: doc.layouts || [], header: doc.header || {},
    touched: new Set(), blockTouched: new Set(),
  };
}
const setE = (m, id, e) => { m.items.set(id, { id, e }); m.touched.add(id); };
const delE = (m, id) => { m.items.delete(id); m.touched.add(id); };
const getE = (m, id) => m.items.get(id)?.e;
const setBlockEnts = (m, name, ents) => { const b = m.blocks.get(name); m.blocks.set(name, { ...b, entities: ents }); m.blockTouched.add(name); };

// ---------------------------------------------------------------- rapor
function newReport() { return { steps: STEPS.map((s) => ({ ...s, enabled: false, fixes: {}, items: [] })), locked: 0 }; }
const stepOf = (R, key) => R.steps.find((s) => s.key === key);
function rec(R, step, fix, info = {}) {
  const S = stepOf(R, step);
  S.fixes[fix] = (S.fixes[fix] || 0) + (info.n ?? 1);
  const e = info.e;
  let x = info.x, y = info.y;
  if (e && x == null) { const p = anyPoint(e); if (p) [x, y] = p; }
  S.items.push({ fix, id: info.id ?? null, uid: e?.uid || '', type: info.type || e?.type || '', layer: info.layer ?? e?.layer ?? '', name: info.name || '', x, y, desc: info.desc || '' });
}
function anyPoint(e) {
  for (const k of ['startPoint', 'center', 'insertionPoint', 'position', 'definitionPoint', 'corner1', 'firstPoint']) { const p = e[k]; if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) return [p.x, p.y]; }
  const v = e.vertices?.find((q) => Number.isFinite(q.x) && Number.isFinite(q.y));
  return v ? [v.x, v.y] : null;
}
const fixLabel = (fix, tr) => (FIX_LABELS[fix] ? tr(FIX_LABELS[fix]) : fix);
/** Adım başına düzeltme sayaçları: [{step, label, fix, fixLabel, count}]; tr: arayüz (t, varsayılan) ya da çıktı (tOut) */
export function reportRows(R, tr = t) {
  const out = [];
  for (const S of R.steps) for (const [fix, count] of Object.entries(S.fixes)) if (count) out.push({ step: S.key, label: tr(S.label), fix, fixLabel: fixLabel(fix, tr), count });
  return out;
}
export function reportTotal(R) { return reportRows(R).filter((r) => !['ok_extended', 'ok_plines', 'locked', 'snap'].includes(r.fix)).reduce((s, r) => s + r.count, 0); }
/** Kısa özet metni */
export function hygieneSummary(R) {
  const rows = reportRows(R).filter((r) => r.fix !== 'locked');
  if (!rows.length) return t('Temizlenecek bir şey bulunamadı');
  return rows.map((r) => `${r.fixLabel}: ${r.count}`).join(' · ');
}
const num = (v) => (Number.isFinite(v) ? String(+v.toFixed(6)).replace('.', csvDec()) : '');
/** Excel uyumlu CSV (UTF-8 BOM, ";" ayraç): özet sayaçlar + nesne listesi */
export function hygieneCsv(R, { drawing = '', date = new Date() } = {}) {
  const lines = [[tOut('Çizim'), drawing], [tOut('Tarih'), date.toLocaleString(numLocale(getOutLang()))], [tOut('Toplam düzeltme'), reportTotal(R)], [], [tOut('Adım'), tOut('Düzeltme'), tOut('Sayı')]];
  for (const r of reportRows(R, tOut)) lines.push([r.label, r.fixLabel, r.count]);
  lines.push([], [tOut('Adım'), tOut('Düzeltme'), tOut('Nesne türü'), tOut('Katman'), tOut('Ad'), 'UID', 'X', 'Y', tOut('Açıklama')]);
  for (const S of R.steps) for (const it of S.items) lines.push([tOut(S.label), fixLabel(it.fix, tOut), it.type, it.layer, it.name, it.uid, num(it.x), num(it.y), it.desc]);
  return '﻿' + lines.map((r) => csvRow(r, csvCellQ)).join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- 1) AUDIT
const PT_SKIP = new Set(['vertices', 'attribs', 'xdata']);
/** Nesnede sonlu olmayan nokta koordinatı var mı (köşeler ayrı denetlenir) */
function hasBadPoint(o, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 8 || ArrayBuffer.isView(o)) return false;
  if (('x' in o || 'y' in o) && typeof (o.x ?? o.y) === 'number') {
    for (const k of ['x', 'y', 'z']) if (o[k] !== undefined && typeof o[k] === 'number' && !Number.isFinite(o[k])) return true;
  }
  for (const k of Object.keys(o)) { if (depth === 0 && PT_SKIP.has(k)) continue; const v = o[k]; if (v && typeof v === 'object' && hasBadPoint(v, depth + 1)) return true; }
  return false;
}
/** Blok adı tabloda var mı (DWG/DXF blok adları büyük-küçük harf duyarsızdır; önce birebir) */
function hasBlockCI(blocks, name) {
  if (blocks.has(name)) return true;
  const u = U(name);
  for (const k of blocks.keys()) if (U(k) === u) return true;
  return false;
}
const SCALAR_DELETE = { CIRCLE: ['radius'], ARC: ['radius', 'startAngle', 'endAngle'], ELLIPSE: ['axisRatio', 'startAngle', 'endAngle'] };
const TEXTY = new Set(['TEXT', 'MTEXT', 'ATTDEF', 'ATTRIB']);

/**
 * Tek nesne denetimi (belgeden bağımsız). ctx: {blocks: Map, layers: Map}
 * @returns {{e: object|null, fixes: string[], desc: string[]}} — e: null → silinmeli; değişmediyse e girdinin kendisi
 */
export function auditEntity(e0, ctx = {}) {
  const fixes = [], desc = [];
  if (!e0 || typeof e0 !== 'object') return { e: null, fixes: ['nan'], desc: [tOut('geçersiz nesne')] };
  let e = e0;
  const w = () => { if (e === e0) e = clone(e0); return e; };
  if (hasBadPoint(e0)) return { e: null, fixes: ['nan'], desc: [tOut('sonlu olmayan koordinat')] };
  for (const k of SCALAR_DELETE[e0.type] || []) if (typeof e0[k] !== 'number' || !Number.isFinite(e0[k])) return { e: null, fixes: ['nan'], desc: [tOut('geçersiz {k}', { k })] };
  if (e0.type === 'INSERT' && ctx.blocks && e0.name && !hasBlockCI(ctx.blocks, e0.name)) return { e: null, fixes: ['missingBlock'], desc: [tOut('blok "{name}" tanımlı değil', { name: e0.name })] };
  // köşeler
  if (Array.isArray(e0.vertices)) {
    const badV = (q) => { const v = q?.vertex || q; return !v || !Number.isFinite(v.x) || !Number.isFinite(v.y) || (v.z !== undefined && !Number.isFinite(v.z)); }; // MLINE köşesi {vertex, …}
    const nBad = e0.vertices.filter(badV).length;
    if (nBad) { w().vertices = e.vertices.filter((v) => !badV(v)); fixes.push('nanVert'); desc.push(tOut('{n} geçersiz köşe', { n: nBad })); }
    if (e.vertices.some((v) => v.bulge !== undefined && !Number.isFinite(v.bulge))) { w().vertices = e.vertices.map((v) => (Number.isFinite(v.bulge) || v.bulge === undefined ? v : { ...v, bulge: 0 })); fixes.push('badValue'); desc.push(tOut('geçersiz yay eğriliği (bulge) → 0')); }
    if ((e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D' || e.type === 'POLYLINE3D') && e.vertices.length < 2) return { e: null, fixes: ['nan'], desc: [tOut('2\'den az geçerli köşe')] };
  }
  // katman
  if (typeof e.layer !== 'string' || !e.layer.trim()) { w().layer = '0'; fixes.push('noLayer'); desc.push(tOut('katman → 0')); }
  // ölçek / açı / yükseklik
  const vals = [];
  const tgt = () => w();
  if (e.type === 'INSERT') {
    for (const k of ['xScale', 'yScale', 'zScale']) if (e[k] !== undefined && !(Number.isFinite(e[k]) && e[k] !== 0)) { tgt()[k] = 1; vals.push(`${k} → 1`); }
    for (const k of ['rotation', 'columnSpacing', 'rowSpacing']) if (e[k] !== undefined && !Number.isFinite(e[k])) { tgt()[k] = 0; vals.push(`${k} → 0`); }
    for (const k of ['columnCount', 'rowCount']) if (e[k] !== undefined && !(Number.isInteger(e[k]) && e[k] >= 1)) { tgt()[k] = 1; vals.push(`${k} → 1`); }
  }
  if (TEXTY.has(e.type)) {
    const objTxt = e.text && typeof e.text === 'object' ? 'obj' : null;
    if (!objTxt) {
      if (e.textHeight !== undefined && !(Number.isFinite(e.textHeight) && e.textHeight > 0)) { tgt().textHeight = ctx.textSize || 2.5; vals.push(tOut('yazı yüksekliği → {v}', { v: ctx.textSize || 2.5 })); }
      if (e.rotation !== undefined && !Number.isFinite(e.rotation)) { tgt().rotation = 0; vals.push(tOut('açı → 0')); }
      if (e.xScale !== undefined && !(Number.isFinite(e.xScale) && e.xScale > 0)) { tgt().xScale = 1; vals.push(tOut('genişlik katsayısı → 1')); }
    }
  }
  if (e.lineTypeScale !== undefined && !(Number.isFinite(e.lineTypeScale) && e.lineTypeScale > 0)) { delete tgt().lineTypeScale; vals.push(tOut('çizgi tipi ölçeği → 1')); }
  if (e.thickness !== undefined && !Number.isFinite(e.thickness)) { tgt().thickness = 0; vals.push(tOut('kalınlık → 0')); }
  if (e.colorIndex !== undefined && !(Number.isInteger(e.colorIndex) && e.colorIndex >= 0 && e.colorIndex <= 257)) { const x = tgt(); x.colorIndex = 256; delete x.color; vals.push(tOut('renk → KATMANDAN')); }
  if (e.lineweight !== undefined && !(Number.isInteger(e.lineweight) && ((e.lineweight >= 0 && e.lineweight < LW_TABLE.length) || [29, 30, 31, -1, -2, -3].includes(e.lineweight)))) { delete tgt().lineweight; vals.push(tOut('çizgi kalınlığı → KATMANDAN')); }
  if (vals.length) { fixes.push('badValue'); desc.push(...vals); }
  return { e, fixes, desc };
}

/**
 * Dış referans (XREF) bloğu mu ya da olabilir mi. Kesin: oturumda eklenen (_xref), BLOCK_RECORD bayrağı 4 (xref) / 8 (overlay),
 * "xref|ad" bağımlı adı. Olası: dosyadan okunmuş (handle var), bayrağı bilinmeyen (eski ayrıştırıcı / eski .vcad) ve içi boş blok —
 * çözümlenmemiş XREF tam böyle görünür; AutoCAD AUDIT / PURGE XREF eklemelerini ve tanımlarını silmez, biz de dokunmayız.
 */
export const isXrefBlock = (b) => !!(b && (b._xref || (b.flags & 12) || String(b.name || '').includes('|')
  || (b.flags === undefined && b.handle != null && !(b.entities || []).length && !/^\*/.test(String(b.name || '')))));

function auditStage(M, o, R) {
  const blocks = M.blocks;
  const ctx = { blocks, textSize: Number(M.header?.TEXTSIZE) > 0 ? Number(M.header.TEXTSIZE) : 2.5 };
  const isEmptyBlock = (b) => b && !(b.entities || []).length && !isXrefBlock(b);
  for (const [id, it] of [...M.items]) {
    const r = auditEntity(it.e, ctx);
    if (!r.e) { delE(M, id); rec(R, 'audit', r.fixes[0], { id, e: it.e, desc: r.desc.join('; ') }); continue; }
    if (o.emptyBlockRefs && r.e.type === 'INSERT' && isEmptyBlock(blocks.get(r.e.name)) && !(r.e.attribs || []).length) {
      delE(M, id); rec(R, 'audit', 'emptyBlockRef', { id, e: it.e, name: r.e.name, desc: tOut('blok "{name}" boş', { name: r.e.name }) }); continue;
    }
    if (r.e !== it.e) { setE(M, id, r.e); for (const f of new Set(r.fixes)) rec(R, 'audit', f, { id, e: it.e, desc: r.desc.join('; ') }); }
  }
  // blok tanımları (görünürlük durumlu bloklarda dizin bozulmasın diye silme yapılmaz, yalnız değer düzeltilir)
  for (const [name, b] of [...blocks]) {
    if (/^\*(model|paper)_space/i.test(name) || isXrefBlock(b) || !Array.isArray(b.entities)) continue;
    let changed = false;
    const out = [];
    for (const e of b.entities) {
      const r = auditEntity(e, ctx);
      if (!r.e) {
        if (b._vis) { out.push(e); continue; }
        changed = true; rec(R, 'audit', r.fixes[0], { e, name, desc: tOut('blok "{name}": {desc}', { name, desc: r.desc.join('; ') }) }); continue;
      }
      if (r.e !== e) { changed = true; for (const f of new Set(r.fixes)) rec(R, 'audit', f, { e, name, desc: tOut('blok "{name}": {desc}', { name, desc: r.desc.join('; ') }) }); }
      out.push(r.e);
    }
    if (changed) setBlockEnts(M, name, out);
  }
  // eksik katman tanımları (model + blok nesneleri)
  const have = new Set([...M.layers.keys()]);
  const need = new Map();
  for (const it of M.items.values()) if (it.e.layer && !have.has(it.e.layer)) need.set(it.e.layer, (need.get(it.e.layer) || 0) + 1);
  for (const b of M.blocks.values()) for (const e of b.entities || []) if (typeof e?.layer === 'string' && e.layer && !have.has(e.layer)) need.set(e.layer, (need.get(e.layer) || 0) + 1);
  for (const [n, c] of need) {
    M.layers.set(n, { name: n, color: '#ffffff', off: false, frozen: false, locked: false });
    rec(R, 'audit', 'missingLayer', { type: 'LAYER', layer: n, name: n, desc: tOut('{n} nesne kullanıyor', { n: c }) });
  }
}

function uprightStage(M, ids, R) {
  for (const id of ids) {
    const e = getE(M, id);
    if (e?.type !== 'INSERT' || !e.attribs?.length) continue;
    const at = e.attribs.map((a) => (M.layers.get(a.layer)?.locked ? a : uprightAttr(a) || a)), n = at.filter((a, i) => a !== e.attribs[i]).length;
    if (n) { setE(M, id, { ...e, attribs: at }); rec(R, 'audit', 'upright', { id, e, name: e.name, n }); }
  }
}

// ---------------------------------------------------------------- 2) bozuk nesneler
function isEmptyText(e) {
  if (e.type === 'TEXT') return typeof e.text === 'string' ? !e.text.trim() : e.text == null;
  if (e.type === 'MTEXT') return !cleanMText(String(e.text ?? '')).trim();
  return false;
}
function degenerateStage(M, ids, o, R) {
  const tol = o.overkillOpts.tol;
  for (const id of ids) {
    const e = getE(M, id);
    if (!e) continue;
    if (o.degenerate && isDegenerate(e, tol)) { delE(M, id); rec(R, 'degenerate', 'zero', { id, e }); continue; }
    if (o.emptyText && isEmptyText(e)) { delE(M, id); rec(R, 'degenerate', 'emptyText', { id, e }); }
  }
}

// ---------------------------------------------------------------- 3) OVERKILL
function overkillStage(M, ids, o, R) {
  const list = ids.filter((id) => M.items.has(id)).map((id) => ({ key: id, e: getE(M, id) }));
  const r = overkillEntities(list, o.overkillOpts);
  const byKey = new Map(list.map((x) => [x.key, x.e]));
  for (const d of r.details) rec(R, 'overkill', 'ok_' + d.fix, { id: d.key, e: byKey.get(d.key) });
  for (const [id, e] of r.mod) setE(M, id, e);
  for (const id of r.del) delE(M, id);
  if (r.counts.plineVerts) { const S = stepOf(R, 'overkill'); S.fixes.ok_plineVerts = (S.fixes.ok_plineVerts || 0) + r.counts.plineVerts; }
  if (o.blocks) {
    for (const [name, b] of [...M.blocks]) {
      if (name.startsWith('*') || isXrefBlock(b) || b._vis || b._countTable || !(b.entities || []).length) continue;
      const lst = [];
      b.entities.forEach((e, i) => { if (e && e.type !== 'ATTDEF') lst.push({ key: i, e }); });
      const rb = overkillEntities(lst, o.overkillOpts);
      if (!rb.del.length && !rb.mod.size) continue;
      const dels = new Set(rb.del);
      const ents = [];
      b.entities.forEach((e, i) => { if (dels.has(i)) return; ents.push(rb.mod.get(i) || e); });
      setBlockEnts(M, name, ents);
      rec(R, 'overkill', 'blockOverkill', { type: 'BLOCK', name, n: rb.del.length + rb.mod.size, desc: tOut('blok "{name}": {del} silindi, {mod} değişti', { name, del: rb.del.length, mod: rb.mod.size }) });
    }
  }
}

// ---------------------------------------------------------------- 4) küçük boşluklar + kopuk polyline
function flatCopy(e) {
  const c = clone(e); normalizeOcs(c);
  const z = c.extrusionDirection;
  if (z && (Math.abs(z.x || 0) > 1e-12 || Math.abs(z.y || 0) > 1e-12 || !(z.z > 0))) return null;
  return c;
}
const isPoly = (e) => (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') && !(e.vertices || []).some((v) => v.flag & 16);
/** Açık eğrinin uçları: [{p, end:0|1, fixed}] (yay ve yaylı polyline ucu sabit kabul edilir) */
function curveEnds(e) {
  if (e.type === 'LINE') return { len: Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y), ends: [[e.startPoint.x, e.startPoint.y], [e.endPoint.x, e.endPoint.y]], fixed: [false, false] };
  if (e.type === 'ARC') {
    let sw = norm(e.endAngle - e.startAngle); if (sw < 1e-15) return null;
    const c = e.center, r = e.radius;
    return { len: r * sw, ends: [[c.x + r * Math.cos(e.startAngle), c.y + r * Math.sin(e.startAngle)], [c.x + r * Math.cos(e.endAngle), c.y + r * Math.sin(e.endAngle)]], fixed: [true, true] };
  }
  if (isPoly(e) && !(e.flag & 1)) {
    const v = e.vertices; const n = v.length; if (n < 2) return null;
    let len = 0; for (let i = 0; i + 1 < n; i++) len += Math.hypot(v[i + 1].x - v[i].x, v[i + 1].y - v[i].y);
    return { len, ends: [[v[0].x, v[0].y], [v[n - 1].x, v[n - 1].y]], fixed: [Math.abs(v[0].bulge || 0) > 1e-12, Math.abs(v[n - 2].bulge || 0) > 1e-12], n };
  }
  return null;
}
/** Uç noktaları tolerans içinde kümeler (ızgara karması + birleşim kümesi) */
function clusterPoints(pts, tol) {
  const cell = tol > 0 ? tol : 1e-9;
  const grid = new Map(); // hücre x → (hücre y → nokta dizinleri): 200 bin uçta 1,8 milyon "x,y" dizgisi kurulmaz
  const parent = pts.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  pts.forEach((p, i) => {
    const cx = Math.floor(p[0] / cell), cy = Math.floor(p[1] / cell);
    for (let dx = -1; dx <= 1; dx++) { const col = grid.get(cx + dx); if (col) for (let dy = -1; dy <= 1; dy++) {
      for (const j of col.get(cy + dy) || []) if (Math.hypot(pts[j][0] - p[0], pts[j][1] - p[1]) <= tol) { const a = find(i), b = find(j); if (a !== b) parent[Math.max(a, b)] = Math.min(a, b); }
    } }
    let col = grid.get(cx); if (!col) grid.set(cx, col = new Map());
    const cell0 = col.get(cy); if (cell0) cell0.push(i); else col.set(cy, [i]);
  });
  const groups = new Map();
  pts.forEach((_, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(i); });
  return [...groups.values()];
}

/**
 * Yayın bir ucunu p'ye taşır: diğer uç ve yay orta noktası sabit kalır, yay bu üç noktadan geçen daireye yeniden kurulur
 * (yalnız açıyı değiştirmek ucu kendi dairesi üzerinde bırakır, hedefe ulaşmaz). Yön (saat yönü tersi) korunur.
 * @returns {boolean} false: üç nokta doğrusal / yön bozuluyor → yay değiştirilmez
 */
export function moveArcEnd(e, end, p) {
  const c = e.center, r = e.radius, a0 = e.startAngle, sw = norm(e.endAngle - a0);
  const at = (a) => [c.x + r * Math.cos(a), c.y + r * Math.sin(a)];
  const S = end ? at(a0) : p, E = end ? p : at(a0 + sw), Mid = at(a0 + sw / 2);
  // çevrel çember (S, Mid, E), S'ye göre (harita koordinatının karesi basamak yitirir)
  const ax = S[0], ay = S[1], bx = Mid[0], by = Mid[1], cx = E[0], cy = E[1];
  const mx = bx - ax, my = by - ay, ex = cx - ax, ey = cy - ay;
  const d = 2 * (mx * ey - my * ex);
  if (!Number.isFinite(d) || Math.abs(d) < 1e-300) return false;
  const b2 = mx * mx + my * my, c2 = ex * ex + ey * ey, vx = (ey * b2 - my * c2) / d, vy = (mx * c2 - ex * b2) / d;
  const ux = ax + vx, uy = ay + vy, nr = Math.hypot(vx, vy);
  if (!Number.isFinite(nr) || nr <= 0) return false;
  const s = norm(Math.atan2(ay - uy, ax - ux)), m = norm(Math.atan2(by - uy, bx - ux) - s), en = norm(Math.atan2(cy - uy, cx - ux) - s);
  if (!(m > 0 && m < en)) return false; // orta nokta S→E saat yönü tersi yolunda değil: yön ters dönerdi
  e.center = { ...c, x: ux, y: uy }; e.radius = nr; e.startAngle = s; e.endAngle = norm(s + en);
  return true;
}

function setEndpoint(e, end, p) {
  if (e.type === 'LINE') { const k = end ? 'endPoint' : 'startPoint'; e[k] = { ...e[k], x: p[0], y: p[1] }; return true; }
  if (e.type === 'ARC') return moveArcEnd(e, end, p);
  const v = e.vertices; const q = end ? v.length - 1 : 0; v[q] = { ...v[q], x: p[0], y: p[1] }; return true;
}

function gapStage(M, ids, o, R) {
  const gapTol = mmToUnits(o.gapTolMm, M.units);
  const eps = Math.max(o.overkillOpts.tol, 1e-9);
  const work = new Map(); // id → düzenlenebilir (düzlemsel) kopya
  const W = (id) => { if (!work.has(id)) work.set(id, flatCopy(getE(M, id))); return work.get(id); };
  const ends = [];
  const curves = new Map();
  for (const id of ids) {
    const e0 = getE(M, id);
    if (!e0 || !['LINE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D'].includes(e0.type)) continue;
    if (M.layers.get(e0.layer)?.locked) continue;
    const e = flatCopy(e0);
    if (!e) continue;
    const c = curveEnds(e);
    if (!c) continue;
    curves.set(id, c);
    if (gapTol > 0 && c.len > 2 * gapTol) c.ends.forEach((p, end) => ends.push({ id, end, p, fixed: c.fixed[end], len: c.len, poly: isPoly(e) }));
  }
  // a) uç yapıştırma
  if (gapTol > eps && o.gaps) {
    const groups = clusterPoints(ends.map((x) => x.p), gapTol);
    for (const g of groups) {
      if (g.length < 2) continue;
      const mem = g.map((i) => ends[i]);
      const spread = Math.max(...mem.map((m) => Math.hypot(m.p[0] - mem[0].p[0], m.p[1] - mem[0].p[1])));
      if (spread <= eps) continue; // zaten bağlı
      const ids2 = new Set(mem.map((m) => m.id));
      if (ids2.size !== mem.length) {
        // tek polyline'ın iki ucu (başka nesne yok) → kapat
        if (o.closePlines && mem.length === 2 && ids2.size === 1 && mem[0].poly && curves.get(mem[0].id).n >= 4) {
          const id = mem[0].id, e = W(id);
          const v = e.vertices;
          v.pop(); e.flag = (e.flag || 0) | 1;
          rec(R, 'gaps', 'closed', { id, e: getE(M, id), desc: tOut('uç aralığı {v}', { v: spread.toExponential(2) }) });
        }
        continue;
      }
      // hedef: sabit (yay) uç → en uzun nesnenin ucu
      const target = mem.slice().sort((a, b) => (b.fixed - a.fixed) || (b.len - a.len))[0];
      if (mem.some((m) => Math.hypot(m.p[0] - target.p[0], m.p[1] - target.p[1]) > gapTol)) continue; // zincirleme küme: belirsiz
      let moved = 0, failed = 0;
      for (const m of mem) {
        if (m === target || Math.hypot(m.p[0] - target.p[0], m.p[1] - target.p[1]) <= eps) continue;
        const fresh = !work.has(m.id);
        if (!setEndpoint(W(m.id), m.end, target.p)) { if (fresh) work.delete(m.id); failed++; continue; }
        moved++;
        rec(R, 'gaps', 'snap', { id: m.id, e: getE(M, m.id), x: target.p[0], y: target.p[1], desc: tOut('{v} birim', { v: Math.hypot(m.p[0] - target.p[0], m.p[1] - target.p[1]).toExponential(2) }) });
      }
      if (moved && !failed) rec(R, 'gaps', 'gap', { x: target.p[0], y: target.p[1], type: 'GAP', layer: getE(M, target.id)?.layer, desc: tOut('{n} uç', { n: mem.length }) });
    }
  }
  for (const [id, e] of work) if (e) setE(M, id, e);
  // b) kopuk polyline birleştirme
  if (o.joinPlines) joinStage(M, ids, o, R, eps);
}

function joinStage(M, ids, o, R, eps) {
  const pos = new Map(M.order.map((id, i) => [id, i]));
  const recs = [];
  for (const id of ids) {
    const e0 = getE(M, id);
    if (!e0 || !['LINE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D'].includes(e0.type)) continue;
    const e = flatCopy(e0);
    if (!e) continue;
    const c = curveEnds(e);
    if (!c) continue;
    const poly = isPoly(e);
    const locked = !!M.layers.get(e.layer)?.locked;
    // nesne verisi taşıyanlar (genişletme sözlüğü / reaktör: nesneye özgü tutamaç başvuruları) birleştirilmez — birleştirmede
    // silinen parçanın verisi ve UID'si kaybolurdu (ör. aynı katmanda buluşan iki kablo hattının devre XDATA'sı)
    const ext = !!(e.extensionDictionary || (Array.isArray(e.reactors) && e.reactors.length));
    const ok = !locked && !ext && !isRoomPart(e) && (poly || (o.joinLines && (e.type === 'LINE' || e.type === 'ARC')));
    // XDATA farklıysa (biri boş biri dolu dahil) birleştirilmez; birebir aynıysa korunan nesnede aynen kalır
    const xd = Array.isArray(e.xdata) && e.xdata.length ? JSON.stringify(e.xdata) : '';
    recs.push({ id, e, c, poly, ok, key: 'X' + xd + '|' + propKey(e) + dataKey(e) + '|w' + (e.constantWidth || 0) + '|z' + (e.type === 'LINE' ? e.startPoint.z || 0 : e.type === 'ARC' ? e.center.z || 0 : e.elevation || 0), order: pos.get(id) ?? 0 });
  }
  const pts = [];
  recs.forEach((r, ri) => r.c.ends.forEach((p, end) => pts.push({ ri, end, p })));
  const groups = clusterPoints(pts.map((x) => x.p), eps);
  const link = recs.map(() => [null, null]); // her uç: {ri, end}
  for (const g of groups) {
    if (g.length !== 2) continue; // yalnız iki ucun buluştuğu düğüm (dal/T bağlantısında birleştirilmez)
    const [a, b] = g.map((i) => pts[i]);
    if (a.ri === b.ri) {
      // açık polyline'ın iki ucu çakışıyor (başka nesne yok) → kapalı polyline
      const r = recs[a.ri];
      if (o.closePlines && r.ok && r.poly && r.e.vertices.length >= 4) {
        const ne = clone(r.e); ne.vertices.pop(); ne.flag = (ne.flag || 0) | 1;
        setE(M, r.id, ne); r.e = ne; r.closedNow = true;
        rec(R, 'gaps', 'closed', { id: r.id, e: ne });
      }
      continue;
    }
    const A = recs[a.ri], B = recs[b.ri];
    if (!A.ok || !B.ok || A.key !== B.key) continue;
    link[a.ri][a.end] = { ri: b.ri, end: b.end };
    link[b.ri][b.end] = { ri: a.ri, end: a.end };
  }
  const seen = new Set();
  const toVerts = (r, rev) => {
    const e = r.e;
    let v;
    if (e.type === 'LINE') v = [{ x: e.startPoint.x, y: e.startPoint.y, bulge: 0 }, { x: e.endPoint.x, y: e.endPoint.y, bulge: 0 }];
    else if (e.type === 'ARC') { const sw = norm(e.endAngle - e.startAngle); v = [{ x: r.c.ends[0][0], y: r.c.ends[0][1], bulge: Math.tan(sw / 4) }, { x: r.c.ends[1][0], y: r.c.ends[1][1], bulge: 0 }]; }
    else v = e.vertices.map((q) => ({ ...q, bulge: q.bulge || 0 }));
    if (!rev) return v;
    const n = v.length;
    return v.map((_, k) => { const s = v[n - 1 - k], b = k < n - 1 ? -(v[n - 2 - k].bulge || 0) : 0; const o2 = { ...s, bulge: b }; const prevSeg = v[n - 2 - k]; if (prevSeg && (prevSeg.startWidth !== undefined || prevSeg.endWidth !== undefined)) { o2.startWidth = prevSeg.endWidth; o2.endWidth = prevSeg.startWidth; } else { delete o2.startWidth; delete o2.endWidth; } return o2; });
  };
  for (let i = 0; i < recs.length; i++) {
    if (seen.has(i) || (!link[i][0] && !link[i][1])) continue;
    // zincirin başına git
    let start = i, startEnd = 0, loop = false;
    { let cur = i, from = 1; const guard = new Set([i]); // from: nesneye girdiğimiz uç; geri yönde karşı uçtan çıkılır
      for (;;) { const nx = link[cur][1 - from]; if (!nx) { start = cur; startEnd = 1 - from; break; } if (guard.has(nx.ri)) { loop = true; start = i; startEnd = 0; break; } guard.add(nx.ri); cur = nx.ri; from = nx.end; }
    }
    // baştan ileri yürü: start'ın startEnd ucu zincirin başı
    const chain = [];
    let cur = start, inEnd = startEnd;
    const vis = new Set();
    for (;;) {
      if (vis.has(cur)) break;
      vis.add(cur);
      chain.push({ ri: cur, rev: inEnd === 1 });
      const nx = link[cur][1 - inEnd];
      if (!nx || vis.has(nx.ri)) break;
      cur = nx.ri; inEnd = nx.end;
    }
    for (const c of chain) seen.add(c.ri);
    if (chain.length < 2 || !chain.some((c) => recs[c.ri].poly)) continue;
    const keepC = chain.filter((c) => recs[c.ri].poly).reduce((m, c) => (recs[c.ri].order < recs[m.ri].order ? c : m));
    const keep = recs[keepC.ri];
    let verts = [];
    for (const c of chain) {
      const v = toVerts(recs[c.ri], c.rev);
      if (verts.length) { const last = verts[verts.length - 1]; v[0] = { ...v[0], x: last.x, y: last.y }; verts.pop(); }
      verts.push(...v);
    }
    const closed = loop || (verts.length > 2 && Math.hypot(verts[0].x - verts[verts.length - 1].x, verts[0].y - verts[verts.length - 1].y) <= eps);
    if (closed) verts.pop();
    let ne = clone(keep.e);
    ne.vertices = verts;
    ne.flag = closed ? ((ne.flag || 0) | 1) : ((ne.flag || 0) & ~1);
    // birleşim noktasındaki eş doğrultulu köşeler de sadeleşir (OVERKILL polyline iyileştirmesi açıksa)
    if (o.overkill && o.overkillOpts.plines && !o.overkillOpts.noBreak) {
      const s = simplifyPolyline(ne, o.overkillOpts.tol, { ignoreWidths: o.overkillOpts.ignoreWidths });
      if (s) { ne = s.e; const S = stepOf(R, 'overkill'); S.fixes.ok_plineVerts = (S.fixes.ok_plineVerts || 0) + s.removed; }
    }
    setE(M, keep.id, ne);
    for (const c of chain) if (c.ri !== keepC.ri) { const r = recs[c.ri]; delE(M, r.id); rec(R, 'gaps', 'join', { id: r.id, e: getE(M, r.id) || r.e }); }
    if (closed) rec(R, 'gaps', 'closed', { id: keep.id, e: keep.e });
  }
}

// ---------------------------------------------------------------- 5) PURGE
/**
 * Kullanılmayan tanımlar (erişilebilirlik: model + paftalar + kullanılan blokların içi). Model ya da belge kabul eder.
 * @returns {{layers:string[], blocks:string[], textStyles:string[], linetypes:string[]}} — adlar (Map anahtarları)
 */
export function purgeScan(M, { keepLayers = [], keepStyles = [] } = {}) {
  const usedL = new Set(['0', 'DEFPOINTS', ...keepLayers.map(U)]);
  const usedB = new Set(), usedLt = new Set(), usedSt = new Set(['STANDARD', ...keepStyles.map(U)]);
  for (const S of Object.values((M.tableStyles || M.src?.tableStyles)?.tbl || {})) for (const k of ['title', 'header', 'data']) if (S?.[k]?.st) usedSt.add(U(S[k].st)); // r5/tablo: tablo stilinin yazı stili
  const byUpper = new Map();
  for (const n of M.blocks.keys()) { const k = U(n); if (!byUpper.has(k)) byUpper.set(k, []); byUpper.get(k).push(n); }
  const x2 = M._x2 || M.src?._x2;
  const textObj = (e) => ((e.type === 'ATTDEF' || e.type === 'ATTRIB') && e.text && typeof e.text === 'object' ? e.text : e);
  const visit = (e) => {
    if (!e || typeof e !== 'object') return;
    usedL.add(U(e.layer || '0'));
    if (e.lineType) usedLt.add(U(e.lineType));
    for (const x of e._mls?.els || []) if (x?.lt) usedLt.add(U(x.lt)); // r6: çoklu çizgi stilinin öğeleri
    if (TEXTY.has(e.type)) { const t = textObj(e); if (t.styleName) usedSt.add(U(t.styleName)); }
    for (const o of Object.values(e.layerOvr || {})) if (o?.lt) usedLt.add(U(o.lt)); // u2-10a: pencereye özgü çizgi tipi
    if (e._mlr?.tstyle) usedSt.add(U(e._mlr.tstyle)); // r5: MLEADER yazı stili
    if (e.styleName && (e.type === 'DIMENSION' || e.type === 'LEADER' || e.type === 'MULTILEADER' || e.type === 'MLEADER')) usedSt.add(U(e.styleName));
    for (const a of e.attribs || []) visit(a);
    const refs = [e.name];
    refs.push(...mlBlockRefs(e)); // r5: MLEADER içerik ve ok bloğu, LEADER oku
    for (const rn of refs) if (rn && typeof rn === 'string') {
      // birebir ad; yoksa büyük-küçük harf duyarsız eşleşen tüm tanımlar kullanılmış sayılır
      const names = M.blocks.has(rn) ? [rn] : (byUpper.get(U(rn)) || []);
      if (rn.startsWith('*') && x2) { const src = effectiveBlockName({ blocks: M.blocks, _x2: x2 }, rn); if (src !== rn && M.blocks.has(src)) names.push(src); } // u2-10a: dinamik blok örneğinin kaynağı
      for (const n of names) if (!usedB.has(n)) { usedB.add(n); for (const x of M.blocks.get(n).entities || []) visit(x); }
    }
  };
  for (const it of M.items.values()) visit(it.e);
  for (const l of M.layouts || []) {
    if (l._doc) for (const it of l._doc.items.values()) visit(it.e); else for (const e of l.entities || []) visit(e);
    for (const v of l.viewports || []) visit(v);
  }
  for (const [n, b] of M.blocks) if (/^\*(model|paper)_space/i.test(n) || isXrefBlock(b) || b._countTable) { if (!usedB.has(n)) { usedB.add(n); for (const x of b.entities || []) visit(x); } }
  // ölçü stilinin yazı stili ve ok blokları, kılavuz stilinin içerik bloğu: nesne olmasa da kullanılmış sayılır (AutoCAD)
  const ds = M._dimStyles || M.src?._dimStyles, ml = M._mlStyles || M.src?._mlStyles;
  for (const st of [...Object.values(ds?.tbl || {}), ds?.ovr]) {
    if (st?.DIMTXSTY) usedSt.add(U(st.DIMTXSTY));
    for (const k of ['DIMBLK', 'DIMBLK1', 'DIMBLK2', 'DIMLDRBLK']) if (st?.[k] && typeof st[k] === 'string') for (const n of [st[k], '_' + st[k]]) if (byUpper.has(U(n))) visit({ name: n });
  }
  for (const [k, st] of Object.entries(ml || {})) if (st?.block && k !== 'DEVREBALON' && byUpper.has(U(st.block))) visit({ name: st.block });
  const layers = [...M.layers.keys()].filter((n) => !usedL.has(U(n)) && !String(n).includes('|'));
  const blocks = [...M.blocks.keys()].filter((n) => !usedB.has(n));
  const goneL = new Set(layers);
  for (const [n, L] of M.layers) if (!goneL.has(n) && L.lt) usedLt.add(U(L.lt));
  const D = M.src || M; // r6: geçerli çizgi tipi (CELTYPE) ve katman durumlarının çizgi tipleri de kullanılıyor (ltypelib.js ltypeUsage ile aynı)
  if (D.header?.CELTYPE) usedLt.add(U(D.header.CELTYPE));
  if (D.layerStates instanceof Map) for (const s of D.layerStates.values()) for (const L of s.layers || []) if (L.lt) usedLt.add(U(L.lt));
  // yerleşik çizgi tipleri (DEFAULT_LTYPES: her yeni çizimde hazır gelir, özellik panelinde listelenir) silinmez
  const linetypes = [...M.ltypes.keys()].filter((n) => !usedLt.has(U(n)) && !['CONTINUOUS', 'BYLAYER', 'BYBLOCK'].includes(U(n)) && !DEFAULT_LTYPES[U(n)] && !String(n).includes('|'));
  const goneLt = new Set(linetypes);
  for (const [n, def] of M.ltypes) if (!goneLt.has(n)) for (const el of def?.elems || []) if (el.style) usedSt.add(U(el.style));
  const textStyles = [...M.textStyles.keys()].filter((n) => !usedSt.has(U(n)) && !M.textStyles.get(n)?.shape && !String(n).includes('|'));
  return { layers, blocks, textStyles, linetypes };
}

function purgeStage(M, o, R, ctx) {
  const dimStyles = [];
  try { for (const r of getDimStyleTable(M.src).values()) for (const v of Object.values(r)) if (typeof v === 'string') dimStyles.push(v); } catch { /* yok say */ }
  if (M.src?.header?.TEXTSTYLE) dimStyles.push(M.src.header.TEXTSTYLE); // r5: geçerli yazı stili ve MLEADER stillerinin yazı stili silinmez
  for (const m of Object.values(M.src?._mlStyles || {})) if (m?.tstyle) dimStyles.push(m.tstyle);
  for (const m of Object.values(M.src?._dimStyles?.tbl || {})) if (typeof m?.DIMTXSTY === 'string') dimStyles.push(m.DIMTXSTY);
  const s = purgeScan(M, { keepLayers: ctx.keepLayers || [], keepStyles: dimStyles });
  if (o.purgeLayers) for (const n of s.layers) { M.layers.delete(n); rec(R, 'purge', 'layer', { type: 'LAYER', name: n, layer: n }); }
  if (o.purgeBlocks) for (const n of s.blocks) { M.blocks.delete(n); rec(R, 'purge', 'block', { type: 'BLOCK', name: n, layer: '' }); }
  if (o.purgeStyles) for (const n of s.textStyles) { M.textStyles.delete(n); rec(R, 'purge', 'textstyle', { type: 'STYLE', name: M.src.textStyles?.get(n)?.name || n, layer: '' }); }
  if (o.purgeLtypes) for (const n of s.linetypes) { M.ltypes.delete(n); rec(R, 'purge', 'linetype', { type: 'LTYPE', name: M.src.ltypes?.get(n)?.name || n, layer: '' }); }
}

// ---------------------------------------------------------------- 6) standart (yalnız katman)
export const layerOnlyStandard = (std) => (std ? { ...std, options: { ...(std.options || {}), check: { layers: true, linetypes: false, textStyles: false, dimStyles: false } } } : null);
function standardsStage(M, o, R, ctx) {
  const std = layerOnlyStandard(ctx.standard);
  if (!std) return;
  const r = checkStandards(M, std, { ignored: ctx.ignored || [] });
  for (const p of r.problems) {
    if (p.kind !== 'layer' || p.ignored || !p.recommended) continue;
    rec(R, 'standards', 'std', { type: 'LAYER', name: p.name, layer: p.name, n: 1, desc: p.code === 'name' ? tOut('→ {name} ({n} nesne)', { name: p.recommended, n: p.count }) : p.text });
  }
}

// ---------------------------------------------------------------- hat
/**
 * Önizleme: hattı belgenin modeli üzerinde çalıştırır (belge değişmez).
 * ctx: {ids?: number[] (OVERKILL/boşluk/bozuk kapsamı; yoksa tüm model), keepLayers?: string[], standard?: object, ignored?: string[]}
 * @returns {{model, report, options}}
 */
export function runHygiene(doc, opts = {}, ctx = {}) {
  const o = normalizeHygieneOptions(opts);
  const M = createModel(doc);
  const R = newReport();
  const scopeAll = !ctx.ids;
  const pos = new Map(doc.order.map((id, i) => [id, i]));
  const scope = () => (scopeAll ? [...M.items.keys()] : ctx.ids.filter((id) => M.items.has(id)))
    .filter((id) => { const L = M.layers.get(getE(M, id)?.layer); return !L?.locked; })
    .sort((a, b) => (pos.get(a) ?? 0) - (pos.get(b) ?? 0));
  const lockedN = (scopeAll ? [...M.items.keys()] : ctx.ids).filter((id) => M.layers.get(getE(M, id)?.layer)?.locked).length;
  R.locked = lockedN;
  if (o.audit) { stepOf(R, 'audit').enabled = true; auditStage(M, o, R); }
  if (o.uprightAttrs) { stepOf(R, 'audit').enabled = true; uprightStage(M, scope(), R); }
  if (o.degenerate || o.emptyText) { stepOf(R, 'degenerate').enabled = true; degenerateStage(M, scope(), o, R); }
  if (o.overkill) { stepOf(R, 'overkill').enabled = true; overkillStage(M, scope(), o, R); }
  if (o.gaps || o.joinPlines) { stepOf(R, 'gaps').enabled = true; gapStage(M, scope(), o, R); }
  if (o.purge) { stepOf(R, 'purge').enabled = true; purgeStage(M, o, R, ctx); }
  if (o.standards && ctx.standard) { stepOf(R, 'standards').enabled = true; standardsStage(M, o, R, ctx); }
  if (lockedN && (o.overkill || o.gaps || o.degenerate || o.uprightAttrs)) { const S = stepOf(R, 'overkill'); S.fixes.locked = lockedN; }
  return { model: M, report: R, options: o };
}

/** Modelin tablolarının belgeden farkı var mı */
const mapDiff = (a, b) => a.size !== b.size || [...a].some(([k, v]) => b.get(k) !== v);

/**
 * Önizlenen sonucu belgeye uygular: TEK geri alma adımı. Dönüş: {changes, tables, standards} sayıları; değişiklik yoksa null.
 * ctx: {label, standard, ignored, onRestore(side)}
 */
export function commitHygiene(doc, result, ctx = {}) {
  const M = result.model;
  const label = ctx.label || 'Proje hijyeni';
  const changes = [];
  for (const id of M.touched) {
    const it = doc.items.get(id);
    if (!it) continue;
    const after = M.items.get(id)?.e ?? null;
    if (after === it.e) continue;
    changes.push({ id, before: clone(it.e), after });
  }
  // tablolar (nesne kimlikleri korunur; blok nesnelerinin yalnız entities dizisi değişir)
  const T = {
    layers: { before: [...doc.layers], after: [...M.layers] },
    ltypes: { before: [...(doc.ltypes || [])], after: [...M.ltypes] },
    textStyles: { before: [...(doc.textStyles || [])], after: [...M.textStyles] },
    blocks: { before: [...doc.blocks], after: [...M.blocks].map(([n, b]) => [n, doc.blocks.get(n) || b]) },
  };
  const ents = [];
  for (const n of M.blockTouched) { const real = doc.blocks.get(n), mb = M.blocks.get(n); if (real && mb) ents.push({ b: real, before: real.entities, after: mb.entities }); }
  const tablesChanged = mapDiff(doc.layers, M.layers) || mapDiff(doc.ltypes || new Map(), M.ltypes) || mapDiff(doc.textStyles || new Map(), M.textStyles)
    || doc.blocks.size !== M.blocks.size || [...doc.blocks.keys()].some((n) => !M.blocks.has(n)) || ents.length > 0;
  const rebuildNeeded = ents.length > 0 || mapDiff(doc.ltypes || new Map(), M.ltypes) || mapDiff(doc.textStyles || new Map(), M.textStyles);
  const st = doc.undoStack;
  const ops = [];
  const track = () => { const top = st[st.length - 1]; if (top && !ops.includes(top)) ops.push(top); };
  const before0 = st[st.length - 1];
  let did = false;
  if (changes.length || tablesChanged) {
    const setSide = (side) => {
      const fill = (map, list) => { map.clear(); for (const [k, v] of list) map.set(k, v); };
      fill(doc.layers, T.layers[side]);
      if (doc.ltypes) fill(doc.ltypes, T.ltypes[side]);
      if (doc.textStyles) fill(doc.textStyles, T.textStyles[side]);
      fill(doc.blocks, T.blocks[side]);
      for (const x of ents) x.b.entities = x[side];
    };
    const rebuild = () => { if (rebuildNeeded) for (const it of doc.items.values()) doc._build(it); };
    setSide('after');
    doc.commit(label, changes, tablesChanged ? {
      undo: () => { setSide('before'); rebuild(); ctx.onRestore?.('undo'); },
      redo: () => { setSide('after'); rebuild(); ctx.onRestore?.('redo'); },
    } : null);
    rebuild();
    if (st[st.length - 1] !== before0) track();
    did = true;
  }
  let stdFixed = 0;
  const std = layerOnlyStandard(ctx.standard);
  if (result.options?.standards && std) {
    const r = checkStandards(doc, std, { ignored: ctx.ignored || [] });
    const items = r.problems.filter((p) => p.kind === 'layer' && !p.ignored && p.recommended).map((problem) => ({ problem }));
    if (items.length) {
      const plan = fixProblems(doc, std, items);
      const prevTop = st[st.length - 1];
      if (commitFix(doc, plan, { onRestore: ctx.onRestore })) { stdFixed = plan.fixed.length; did = true; if (st[st.length - 1] !== prevTop) track(); }
    }
  }
  if (!did) return null;
  // tek geri alma adımı (kullanıcı UNDO BEgin grubu açtıysa onun içinde kalır)
  if (ops.length > 1 && !isGroupOpen(doc) && ops.every((op, i) => st[st.length - ops.length + i] === op)) {
    st.splice(st.length - ops.length, ops.length);
    st.push(combineOps(doc, ops, label));
  }
  doc.dirty = true;
  return { changes: changes.length, tables: tablesChanged, standards: stdFixed };
}
