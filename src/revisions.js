// Revizyon yönetimi (REVIZYON, SIMARIS/EPLAN araştırması §5.3 E14) — saf mantık, DOM yok.
// Arayüz: src/ext/eplanrules.js · Belge: docs/features/eplanrules.md
//
// Revizyon = adlandırılmış bir sürüme (src/versions.js, SURUM) göre yapılan değişikliklerin kaydı:
//   1. Taban sürüm (B, eski) ile geçerli çizim (A, yeni) KARŞILAŞTIR motoruyla (src/compare.js compareDocs) karşılaştırılır;
//      fark listesi değişiklik listesine (changeRows) çevrilir.
//   2. Değişiklik kümelerine revizyon bulutu (compare.js revcloudEntities; REVİZYON katmanı) eklenir.
//   3. Antetli her paftaya (ya da seçilenlere) antetin üstüne revizyon satırı (src/titleblock.js revisionRowEntity) eklenir;
//      satırın öznitelikleri canlı alanlardır (%<OZEL:Rev3.Tarih>% …), değerleri proje özel özelliklerine yazılır
//      (revisionCustomProps). Antetin REV özniteliği %<OZEL:Revizyon>% alanına bağlanır.
//   4. Kayıt (makeRevision) belgede saklanır (.vcad docExt "revisions"); RAPORLAR revizyon listesine bir satır eklenir ve
//      değişiklik listesi PDF'e (buildRevisionPdf) ya da rapor kitabına (revisionChangeRows kaynağı) çıkar.
// Bulut + antet satırları tek geri alma adımıdır (planRevision → per: belge → değişiklikler; çağıran commitAcross ile uygular).
// EPLAN revizyon yönetimi fikri (tamamlanmış revizyon, sayfa revizyon indeksi, en yüksek indeks) esas alındı; kod / biçim alınmadı.
import { revcloudEntities, describeChange, entityLabel, KIND_LABEL, kindLabelOut, KINDS, summaryText, statsOf, fmtValue, compareDocs } from './compare.js';
import { fieldLabelOut } from './revimpact.js';
import { PdfDoc } from './pdfdoc.js';
import {
  revisionRowEntity, revisionHeaderEntity, titleBlocksOf, bindRevAttr, REV_ROW_TAGS, revCustomName, REV_CURRENT_PROP, TB_H, REV_ROW_H,
  REV_ROW_BLOCK, REV_HEAD_BLOCK, REV_CURRENT_CODE,
} from './titleblock.js';
import { t, tOut, tnOut, numLocale, getOutLang } from './i18n.js';
import { dateOut, todayIso } from './i18nout.js';

export const REV_LAYER = 'REVİZYON';
export const REV_LAYER_COLOR = '#ff0000';
export const MAX_CHANGE_ROWS = 2000;
export const REV_FORMAT = 'voltcad-revisions';

const str = (v) => (v == null ? '' : String(v));
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (Math.abs(v) < 1e-9 ? '0' : (+(+v).toFixed(3)).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: 3 }));

/**
 * Sonraki revizyon indeksi: son kaydın (yoksa antetteki geçerli değerin) devamı. Sayısal → +1 ("0" → "1"), harf → sonraki harf
 * ("A" → "B", "Z" → "AA"), "R2" gibi önek + sayı → "R3"; boşsa "1" (scheme 'alpha' ise "A").
 */
export function nextRevIndex(list = [], current = '', scheme = 'num') {
  const last = str(list.length ? list[list.length - 1]?.rev : current).trim();
  if (!last) return scheme === 'alpha' ? 'A' : '1';
  let m;
  if ((m = /^(.*?)(\d+)$/.exec(last))) return m[1] + String(+m[2] + 1).padStart(m[2].length, '0');
  if (/^[A-Z]+$/.test(last)) {
    const a = last.split('');
    let i = a.length - 1;
    while (i >= 0 && a[i] === 'Z') { a[i] = 'A'; i--; }
    if (i < 0) a.unshift('A'); else a[i] = String.fromCharCode(a[i].charCodeAt(0) + 1);
    return a.join('');
  }
  if (/^[a-z]+$/.test(last)) return nextRevIndex([], last.toUpperCase()).toLowerCase();
  return `${last}.1`;
}

/** Revizyon indeksi doğrulama (1–16 karakter, denetim karakteri yok); geçersizse Error */
export function checkRevIndex(s) {
  const v = str(s).trim();
  if (!v) throw new Error(t('Revizyon indeksi boş olamaz'));
  if (v.length > 16) throw new Error(t('Revizyon indeksi en çok 16 karakter olabilir'));
  if (/[\u0000-\u001f%<>]/.test(v)) throw new Error(t('Revizyon indeksinde denetim karakteri, %, < ya da > olamaz'));
  return v;
}

// ---------------------------------------------------------------- değişiklik listesi

/** Pano farkının içeriği: eklenen / silinen devre numaraları ve alanların eski → yeni değeri (en çok 12 öğe) */
function panelDetail(P, max = 12) {
  const r = P.rows || {}, ch = (f) => `${fieldLabelOut(f.field ?? f.key)}: ${fmtValue(f.from, 24, { out: true })} → ${fmtValue(f.to, 24, { out: true })}`;
  const L = P.kind !== 'modified' ? [] : [
    ...(r.added || []).map((c) => `+${c.no ?? '?'}`), ...(r.deleted || []).map((c) => `−${c.no ?? '?'}`),
    ...(r.changed || []).map((c) => `${c.no}${c.nth ? ` (${c.nth + 1})` : ''} ${ch(c)}`), ...(P.props || []).map(ch),
  ];
  return L.slice(0, max).join(' · ') + (L.length > max ? ` · +${tnOut('{n} alan', L.length - max)}` : '');
}

/**
 * compareDocs sonucunu değişiklik listesine çevirir: nesne farkları + katman, blok tanımı ve pano cetveli farkları.
 * Dönüş: [{n, kind, kindLabel, object, layer, xy, detail, group: 'entity'|'layer'|'block'|'panel'}]
 */
export function changeRows(res, { max = MAX_CHANGE_ROWS } = {}) {
  const out = [];
  if (!res) return out;
  for (const it of res.items || []) {
    const b = it.bbox;
    out.push({ n: it.n, kind: it.kind, kindLabel: KIND_LABEL[it.kind] || it.kind, object: entityLabel(it), layer: str(it.layer), xy: b ? `${num((b[0] + b[2]) / 2)}; ${num((b[1] + b[3]) / 2)}` : '', detail: describeChange(it) || '', group: 'entity' });
  }
  let n = out.length;
  for (const L of res.layers || []) out.push({ n: ++n, kind: L.kind, kindLabel: KIND_LABEL[L.kind] || L.kind, object: tOut('Katman {name}', { name: L.name }), layer: L.name, xy: '', detail: (L.fields || []).map((f) => `${f.label}: ${fmtValue(f.from)} → ${fmtValue(f.to)}`).join(' · '), group: 'layer' });
  for (const B of res.blocks || []) out.push({ n: ++n, kind: B.kind, kindLabel: KIND_LABEL[B.kind] || B.kind, object: tOut('Blok {name}', { name: B.name }), layer: '', xy: '', detail: tOut('nesne sayısı {before} → {after}', { before: (res.reverse ? B.countA : B.countB) ?? '—', after: (res.reverse ? B.countB : B.countA) ?? '—' }), group: 'block' });
  for (const P of res.panels || []) {
    const r = P.rows || { added: [], deleted: [], changed: [] };
    const parts = [r.added.length && tnOut('{n} devre eklendi', r.added.length), r.deleted.length && tnOut('{n} devre silindi', r.deleted.length), r.changed.length && tnOut('{n} alan değişti', r.changed.length), P.props?.length && tnOut('{n} pano özelliği', P.props.length)].filter(Boolean);
    out.push({ n: ++n, kind: P.kind, kindLabel: KIND_LABEL[P.kind] || P.kind, object: tOut('Pano {name}', { name: P.name }), layer: '', xy: '', detail: [parts.join(', '), panelDetail(P)].filter(Boolean).join(' — '), group: 'panel' });
  }
  return max > 0 ? out.slice(0, max) : out;
}

// ---------------------------------------------------------------- revizyonun kendi nesneleri (karşılaştırma dışı)

/** VoltCAD'in revizyon için oluşturduğu blok tanımları (antet üstü revizyon tablosu) */
export const REV_BLOCKS = [REV_HEAD_BLOCK, REV_ROW_BLOCK];
/** Revizyonun kendi nesnesi mi: revizyon bulutu / satırı (_revId) ya da revizyon katmanındaki nesne */
export const isRevisionEntity = (e, layer = REV_LAYER) => !!e && (!!e._revId || e.layer === layer);

/**
 * Sonuçtan revizyonun kendi izlerini ayıklar (yerinde): REVİZYON katmanındaki / _revId taşıyan nesneler, REVİZYON katmanı ve
 * VC_REV_* blok tanımları. Taban sürüm önceki bir revizyondan eskiyse önceki bulutlar "eklendi" sayılmasın diye. Sayımlar yenilenir.
 */
export function stripRevisionNoise(res, { layer = REV_LAYER } = {}) {
  if (!res) return res;
  const ent = (s) => s && (isRevisionEntity(s.e, layer) || s.layer === layer);
  res.items = (res.items || []).filter((it) => !(ent(it.a) || ent(it.b) || (!it.a && !it.b && it.layer === layer)));
  res.items.forEach((it, i) => { it.n = i + 1; });
  res.layers = (res.layers || []).filter((L) => L.name !== layer);
  res.blocks = (res.blocks || []).filter((B) => !REV_BLOCKS.includes(B.name));
  res.panels = res.panels || [];
  res.stats = statsOf(res);
  return res;
}

/** Revizyon karşılaştırması: compareDocs + revizyon nesneleri süzgeci (iki yönde) + stripRevisionNoise */
export function compareForRevision(docA, docB, opts = {}) {
  const layer = opts.layer || REV_LAYER;
  const keep = (e) => !isRevisionEntity(e, layer);
  const fa = opts.filterA, fb = opts.filterB;
  const res = compareDocs(docA, docB, {
    ...opts,
    filterA: (e) => keep(e) && (typeof fa !== 'function' || fa(e)),
    filterB: (e) => keep(e) && (typeof fb !== 'function' || fb(e)),
  });
  return stripRevisionNoise(res, { layer });
}

/** Model belgesi ve paftalarındaki tüm nesneleri gezer */
function forEachEntity(modelDoc, fn) {
  const docs = [modelDoc];
  for (const L of modelDoc?.layouts || []) {
    const pd = typeof modelDoc.paperDoc === 'function' ? modelDoc.paperDoc(L) : L._doc;
    if (pd && pd !== modelDoc) docs.push(pd);
  }
  for (const d of docs) for (const it of d.items?.values?.() || []) fn(it, d);
}

/**
 * Revizyonun oluşturduğu kaynakları (katman, blok tanımları) kullanılmıyorsa kaldırır — geri almada. created: {layer, blocks}
 * (yalnız bu revizyonun yeni oluşturdukları). Dönüş: {layer: kaldırıldı mı, blocks: [kaldırılan]}
 */
export function dropUnusedRevResources(modelDoc, created = {}) {
  const out = { layer: false, blocks: [] };
  if (!modelDoc) return out;
  const usedLayers = new Set(), usedBlocks = new Set();
  forEachEntity(modelDoc, (it) => { usedLayers.add(it.e?.layer); if (it.e?.type === 'INSERT') usedBlocks.add(it.e.name); });
  for (const b of modelDoc.blocks?.values?.() || []) for (const e of b.entities || []) if (e?.type === 'INSERT') usedBlocks.add(e.name);
  if (created.layer && modelDoc.layers?.has(created.layer) && !usedLayers.has(created.layer)) { modelDoc.layers.delete(created.layer); out.layer = true; }
  for (const n of created.blocks || []) if (modelDoc.blocks?.has(n) && !usedBlocks.has(n)) { modelDoc.blocks.delete(n); out.blocks.push(n); }
  return out;
}

/**
 * Kaldırılmış kaynakları geri koyar (yinelemede) ve bu bloklara başvuran INSERT'leri yeniden kurar. saved: {layer: katman nesnesi,
 * blocks: [blok tanımı]}
 */
export function restoreRevResources(modelDoc, saved = {}) {
  if (!modelDoc) return;
  if (saved.layer?.name) modelDoc.layers.set(saved.layer.name, structuredClone(saved.layer));
  const names = new Set();
  for (const b of saved.blocks || []) if (b?.name && !modelDoc.blocks.has(b.name)) { modelDoc.blocks.set(b.name, structuredClone(b)); names.add(b.name); }
  if (!names.size) return;
  forEachEntity(modelDoc, (it, d) => { if (it.e?.type === 'INSERT' && names.has(it.e.name) && typeof d._build === 'function') d._build(it); });
}

// ---------------------------------------------------------------- kayıt

let seqId = 0;
const newRevId = (t) => `rev-${t.toString(36)}-${(seqId++).toString(36)}`;

/**
 * Revizyon kaydı. o: {res (compareDocs sonucu), base: {id, name, t} (taban sürüm), rev, date, desc, by, checked, approved,
 *   sheets: [pafta adı], clouds: n, now}
 */
export function makeRevision(o = {}) {
  const t = o.now ?? Date.now();
  const rows = changeRows(o.res, { max: 0 });
  const stats = o.res ? (o.res.stats || statsOf(o.res)) : null;
  return {
    id: o.id || newRevId(t), seq: o.seq ?? null, rev: checkRevIndex(o.rev),
    date: str(o.date).trim().slice(0, 32) || todayIso(new Date(t)),
    desc: str(o.desc), by: str(o.by), checked: str(o.checked), approved: str(o.approved),
    base: o.base ? { id: str(o.base.id), name: str(o.base.name), t: +o.base.t || null } : null,
    t, stats, summary: o.res ? summaryText(o.res) : '',
    changes: rows.slice(0, MAX_CHANGE_ROWS), truncated: Math.max(0, rows.length - MAX_CHANGE_ROWS),
    sheets: Array.isArray(o.sheets) ? o.sheets.map(str) : [], clouds: +o.clouds || 0,
  };
}

/** Kayıt doğrulama (yükleme): geçersizse null */
export function normalizeRevision(r) {
  if (!isObj(r)) return null;
  let rev;
  try { rev = checkRevIndex(r.rev); } catch { return null; }
  const changes = (Array.isArray(r.changes) ? r.changes : []).filter(isObj).slice(0, MAX_CHANGE_ROWS).map((c) => ({
    n: +c.n || 0, kind: KINDS.includes(c.kind) ? c.kind : 'modified', kindLabel: str(c.kindLabel), object: str(c.object), layer: str(c.layer),
    xy: str(c.xy), detail: str(c.detail), group: ['entity', 'layer', 'block', 'panel'].includes(c.group) ? c.group : 'entity',
  }));
  return {
    id: str(r.id) || newRevId(+r.t || Date.now()), seq: Number.isInteger(r.seq) ? r.seq : null, rev, date: str(r.date).slice(0, 32), desc: str(r.desc),
    by: str(r.by), checked: str(r.checked), approved: str(r.approved),
    base: isObj(r.base) ? { id: str(r.base.id), name: str(r.base.name), t: +r.base.t || null } : null,
    t: +r.t || 0, stats: isObj(r.stats) ? r.stats : null, summary: str(r.summary).slice(0, 400), changes, truncated: +r.truncated || 0,
    sheets: Array.isArray(r.sheets) ? r.sheets.map(str) : [], clouds: +r.clouds || 0,
  };
}

/** Belge durumu (doc.vcRevisions): {v, list, scheme} */
export function normalizeRevState(o) {
  const st = { v: 1, list: [], scheme: 'num' };
  if (!isObj(o)) return st;
  st.list = (Array.isArray(o.list) ? o.list : []).map(normalizeRevision).filter(Boolean);
  st.list.forEach((r, i) => { if (r.seq == null) r.seq = i + 1; });
  if (o.scheme === 'alpha') st.scheme = 'alpha';
  return st;
}
export const revStateOf = (doc) => { if (!doc) return normalizeRevState(null); if (!isObj(doc.vcRevisions)) doc.vcRevisions = normalizeRevState(null); return doc.vcRevisions; };

/** RAPORLAR revizyon listesi satırı (src/reports.js normalizeRevision biçimi) */
export const reportEntry = (r) => ({ rev: r.rev, date: r.date, desc: r.desc, by: r.by, checked: r.checked, approved: r.approved });

/** Revizyon satırının alan değerleri (özel çizim özellikleri): {Revizyon, 'Rev3.No', 'Rev3.Tarih', …} */
export function revisionCustomProps(r, i = r.seq || 1) {
  const v = { REV_NO: r.rev, REV_TARIH: r.date, REV_ACIKLAMA: r.desc, REV_HAZIRLAYAN: r.by, REV_KONTROL: r.checked };
  const out = { [REV_CURRENT_PROP]: r.rev };
  for (const t of REV_ROW_TAGS) out[revCustomName(i, t)] = str(v[t]);
  return out;
}
/** Satır özniteliklerinin ilk değerleri */
export const rowValues = (r) => ({ REV_NO: r.rev, REV_TARIH: r.date, REV_ACIKLAMA: r.desc, REV_HAZIRLAYAN: r.by, REV_KONTROL: r.checked });

// ---------------------------------------------------------------- çizime uygulama

const clone = (o) => structuredClone(o);
const attText = (a) => str(isObj(a.text) ? a.text.text : a.text);
const nearPt = (a, b, tol) => a && b && Math.hypot((a.x || 0) - (b.x || 0), (a.y || 0) - (b.y || 0)) <= tol;
/** Antetin k. satır konumu (0: başlık) — titleblock.js ile aynı dönüşüm */
function slotPoint(antet, k) {
  const sy = antet.yScale ?? 1, r = antet.rotation || 0;
  const dy = (TB_H + k * REV_ROW_H) * sy;
  const ip = antet.insertionPoint || { x: 0, y: 0 };
  return { x: ip.x - dy * Math.sin(r), y: ip.y + dy * Math.cos(r) };
}
/** Antetin üstündeki dolu satır konumları: {head: boolean, maxSlot} */
export function occupiedSlots(antet, tb) {
  const tol = Math.max(1e-6, 0.25 * REV_ROW_H * Math.abs(antet.yScale ?? 1));
  const head = tb.heads.some(({ e }) => nearPt(e.insertionPoint, slotPoint(antet, 0), tol));
  let maxSlot = 0;
  for (const { e } of tb.rows) {
    for (let k = 1; k <= 500; k++) if (nearPt(e.insertionPoint, slotPoint(antet, k), tol)) { maxSlot = Math.max(maxSlot, k); break; }
  }
  return { head, maxSlot };
}

/**
 * Bu revizyona girmeyen paftanın anteti: REV ortak "Revizyon" alanına bağlıysa kendi son satırının alanına bağlanır; yoksa yeni indeksi
 * gösterirdi. Dönüş: [{id, before, after}]
 */
function freezeRevAttrs(tb) {
  const out = [];
  for (const { id, e: antet } of tb.antets) {
    if (antet.attribs?.find((a) => a.tag === 'REV')?._fld !== REV_CURRENT_CODE) continue;
    const tol = Math.max(1e-6, 0.25 * REV_ROW_H * Math.abs(antet.yScale ?? 1)), last = slotPoint(antet, occupiedSlots(antet, tb).maxSlot);
    const no = tb.rows.find(({ e }) => nearPt(e.insertionPoint, last, tol))?.e.attribs?.find((a) => a.tag === 'REV_NO');
    if (!no?._fld) continue;
    const after = clone(antet), rev = after.attribs.find((a) => a.tag === 'REV');
    rev._fld = no._fld; rev._fldv = no._fldv; if (no._flds != null) rev._flds = clone(no._flds); else delete rev._flds;
    if (isObj(rev.text)) rev.text.text = attText(no); else rev.text = attText(no);
    out.push({ id, before: clone(antet), after });
  }
  return out;
}

/**
 * Revizyonun çizim değişiklikleri (uygulanmaz). modelDoc: model belgesi (paftalar modelDoc.layouts).
 * o: {items: compareDocs öğeleri (bulut için), clouds: true, cloudLayer, cloudOpts, sheets: [pafta adı] | null (antetli tümü),
 *     rows: true, newId: () => id}
 * Dönüş: {per: Map(belge → [{id, before, after}]), clouds: n, rows: [{sheet, slot}], skipped: [antetsiz pafta adı], layer}
 */
export function planRevision(modelDoc, r, o = {}) {
  const per = new Map();
  const push = (d, c) => { if (!per.has(d)) per.set(d, []); per.get(d).push(c); };
  const newId = o.newId || (() => { throw new Error('newId gerekli'); });
  let clouds = 0;
  const layer = o.cloudLayer || REV_LAYER;
  if (o.clouds !== false && o.items?.length) {
    const ents = revcloudEntities(o.items.filter((it) => it.bbox && !isRevisionEntity(it.a?.e, layer) && !isRevisionEntity(it.b?.e, layer) && it.layer !== layer), { ...(o.cloudOpts || {}), layer });
    for (const e of ents) { e._revId = r.id; push(modelDoc, { id: newId(), before: null, after: e }); clouds++; }
  }
  const rows = [], skipped = [];
  if (o.rows !== false) {
    const want = Array.isArray(o.sheets) ? new Set(o.sheets) : null;
    for (const L of modelDoc.layouts || []) {
      const pd = typeof modelDoc.paperDoc === 'function' ? modelDoc.paperDoc(L) : L._doc;
      if (!pd) continue;
      const tb = titleBlocksOf(pd);
      if (want && !want.has(L.name)) { for (const c of freezeRevAttrs(tb)) push(pd, c); continue; }
      if (!tb.antets.length) { if (want) skipped.push(L.name); continue; }
      for (const { id, e: antet } of tb.antets) {
        const occ = occupiedSlots(antet, tb);
        if (!occ.head) push(pd, { id: newId(), before: null, after: revisionHeaderEntity(modelDoc, antet) });
        const slot = occ.maxSlot + 1;
        const row = revisionRowEntity(modelDoc, antet, r.seq || 1, rowValues(r), slot);
        row._revId = r.id;
        push(pd, { id: newId(), before: null, after: row });
        const after = clone(antet);
        if (bindRevAttr(modelDoc, after, r.rev)) push(pd, { id, before: clone(antet), after });
        rows.push({ sheet: L.name, slot });
      }
    }
  }
  return { per, clouds, rows, skipped, layer };
}

/** Rapor kaynağı satırları (tüm revizyonların değişiklikleri): [{rev, date, n, kind, object, layer, xy, detail}] */
export function revisionChangeRows(list, { rev = null } = {}) {
  const out = [];
  const labels = kindLabelOut();
  for (const r of list || []) {
    if (rev && r.rev !== rev) continue;
    for (const c of r.changes || []) out.push({ rev: r.rev, date: dateOut(r.date), n: c.n, kind: labels[c.kind] || c.kindLabel || c.kind, object: c.object, layer: c.layer, xy: c.xy, detail: c.detail });
  }
  return out;
}
export const CHANGE_FIELDS = [['rev', t('Rev.')], ['date', t('Tarih')], ['n', t('No')], ['kind', t('Değişiklik')], ['object', t('Nesne')], ['layer', t('Katman')], ['xy', t('Konum (X; Y)')], ['detail', t('Ayrıntı')]];

// ---------------------------------------------------------------- PDF

const RGB = { added: '0.1 0.55 0.2', deleted: '0.8 0.1 0.1', modified: '0.6 0.45 0', moved: '0.1 0.35 0.8', props: '0.5 0.2 0.7' };
/**
 * Revizyon raporu (PDF): revizyon bilgisi, taban sürüm, özet, değişiklik listesi ve revizyon geçmişi.
 * meta: {project, file, history: [kayıt] (revizyon tablosu), maxRows}
 * Dönüş: PDF baytları (Uint8Array)
 */
export async function buildRevisionPdf(r, meta = {}) {
  const D = new PdfDoc({ header: (tOut('VoltCAD — Revizyon {rev}', { rev: r.rev }) + (meta.project ? ' — ' + meta.project : '')).slice(0, 120), footer: str(meta.file).slice(0, 120), title: tOut('Revizyon {rev}', { rev: r.rev }) });
  D.bookmark(tOut('Revizyon {rev}', { rev: r.rev }), 0);
  D.heading(tOut('Revizyon {rev} — değişiklik listesi', { rev: r.rev }), 1);
  D.kv([
    [tOut('Revizyon'), r.rev], [tOut('Tarih'), dateOut(r.date) || '—'], [tOut('Açıklama'), r.desc || '—'], [tOut('Hazırlayan'), r.by || '—'], [tOut('Kontrol'), r.checked || '—'],
    ...(r.approved ? [[tOut('Onay'), r.approved]] : []),
    [tOut('Taban sürüm'), r.base ? `${r.base.name}${r.base.t ? ` (${new Date(r.base.t).toLocaleString(numLocale(getOutLang()))})` : ''}` : tOut('— (karşılaştırma yok)')],
    [tOut('Paftalar'), r.sheets?.length ? r.sheets.join(', ') : '—'],
    [tOut('Revizyon bulutu'), String(r.clouds || 0)],
  ]);
  if (r.summary || r.stats) D.para(r.stats ? summaryText({ stats: r.stats }, { out: true }) : r.summary, 10, { bold: true });
  const s = r.stats;
  const labels = kindLabelOut();
  if (s) {
    D.heading(tOut('Özet'), 2);
    D.table([{ t: tOut('Değişiklik'), w: 50 }, { t: tOut('Adet'), w: 20, align: 'right' }], [
      ...KINDS.map((k) => ({ cells: [labels[k], String(s[k] || 0)], colors: [RGB[k], null] })),
      [tOut('Katman farkı'), String(s.layers || 0)], [tOut('Blok tanımı farkı'), String(s.blocks || 0)], [tOut('Pano satırı farkı'), String(s.panelRows || 0)], [tOut('Pano özelliği farkı'), String(s.panelProps || 0)],
    ]);
  }
  const max = meta.maxRows > 0 ? meta.maxRows : MAX_CHANGE_ROWS;
  D.bookmark(tOut('Değişiklik listesi'), 1);
  D.heading(tOut('Değişiklik listesi'), 2);
  if (r.changes?.length) {
    D.table([{ t: tOut('No'), w: 9, align: 'right' }, { t: tOut('Değişiklik'), w: 18 }, { t: tOut('Nesne'), w: 28 }, { t: tOut('Katman'), w: 22 }, { t: tOut('Konum (X; Y)'), w: 26 }, { t: tOut('Ayrıntı'), w: 71 }],
      r.changes.slice(0, max).map((c) => ({ cells: [String(c.n), labels[c.kind] || c.kindLabel || c.kind, c.object, c.layer, c.xy, c.detail || '—'], colors: [null, RGB[c.kind] || null] })), { pt: 7.5 });
    const more = Math.max(0, r.changes.length - max) + (r.truncated || 0);
    if (more) D.para(tnOut('… {n} değişiklik daha listelenmedi.', more), 8);
  } else D.para(tOut('Değişiklik yok (ya da taban sürüm seçilmedi).'), 9);
  const hist = (meta.history || []).filter(isObj);
  if (hist.length) {
    D.bookmark(tOut('Revizyon geçmişi'), 1);
    D.heading(tOut('Revizyon geçmişi'), 2);
    D.table([{ t: tOut('Rev.'), w: 14 }, { t: tOut('Tarih'), w: 24 }, { t: tOut('Açıklama'), w: 56 }, { t: tOut('Hazırlayan'), w: 27 }, { t: tOut('Kontrol'), w: 27 }, { t: tOut('Onay'), w: 26 }],
      hist.map((h) => [str(h.rev), dateOut(h.date), str(h.desc), str(h.by), str(h.checked), str(h.approved)]), { pt: 8 });
  }
  D.para(tOut('Değişiklik listesi model alanı karşılaştırmasından (KARŞILAŞTIR) üretilir; paftalar, kısıtlamalar ve gruplar karşılaştırılmaz.'), 7.5, { color: '0.4 0.4 0.45' });
  return D.build();
}
