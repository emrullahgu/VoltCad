// Ek açıklamalı bloğun eklenmesi, eşitlenmesi ve tanımlanması (saf mantık, DOM yok).
// Kullanan: src/block/core.js, src/ext/palettes.js · belge: docs/features/annoscale.md · testler: tests/r5-annotative.test.js
//   Açıklayıcı blok (tanım.annotative): tanım KÂĞIT mm'sindedir; eklemede ölçek = kullanıcı ölçeği × k (model = kâğıt × k).
//   Ek açıklamalı öznitelik tanımı (ATTDEF._anno, blok açıklayıcı değil): blok geometrisi değişmez, o etiketlerin yazı yüksekliği kâğıt boyutundadır.
import { makeAnno, makeAnnoFromPaper, readSizes, writeSizes, scaleSizes, curK, cfgOf } from '../annoscale.js';

const okN = (v) => Number.isFinite(v) && v > 0;
const U = (s) => String(s ?? '').trim().toUpperCase();
/** Ek açıklamalı öznitelik tanımları: ETİKET → tanımın kurulduğu k (açıklayıcı blokta boş: öznitelikler blokla ölçeklenir) */
function attDefs(blk) {
  const m = new Map();
  if (!blk?.annotative) for (const d of blk?.entities || []) if (d?.type === 'ATTDEF' && okN(d._anno?.k) && !m.has(U(d.tag))) m.set(U(d.tag), d._anno.k);
  return m;
}
/** Bu eklemede ek açıklama ölçeği uygulanır mı (pafta kâğıt boyutundadır) */
export const annoBlock = (doc, blk) => !!blk?.annotative && !doc?.isPaper;

/** Özniteliksiz hızlı ekleme yolları (betik INSERT, DIVIDE / MEASURE, ad ile yerleştirme): blok açıklayıcıysa geçerli ölçeğe getirir; eklemeyi döndürür */
export function annoIns(doc, ins) {
  const b = doc?.blocks?.get(ins.name);
  if (annoBlock(doc, b)) annotateInsert(doc, ins, b);
  return ins;
}

/** Var olan eklemede blok birimi → çizim birimi çarpanı uygulanmış mı: f, ekleme ölçeğine 1'den yakınsa f, değilse 1 */
export function appliedUnit(ins, f) {
  const s = Math.abs(ins?.xScale ?? 1), d = (v) => Math.abs(Math.log(s / v));
  return okN(f) && s > 0 && d(f) < d(1) ? f : 1;
}
/** Yeni ekleme (öznitelikleriyle, kâğıt boyutunda kurulmuş) geçerli ölçeğe getirilir; uf: ekleme ölçeğindeki birim çarpanı; ek açıklamalı olduysa true */
export function annotateInsert(doc, ins, blk, uf = 1) {
  if (!doc || doc.isPaper || !ins) return false;
  if (blk?.annotative) return makeAnnoFromPaper(doc, ins, readSizes(ins));
  const defs = attDefs(blk);
  return defs.size && ins.attribs?.length ? attAnno(ins, defs, curK(doc), [cfgOf(doc).cur], uf) : false;
}
function attAnno(ins, defs, k, scales, uf = 1) {
  ins._anno = { att: 1, paper: null, scales, k };
  const s = readSizes(ins), paper = {};
  for (const [key, h] of Object.entries(s || {})) { const kd = defs.get(key.slice(2).replace(/#\d+$/, '')); if (kd) paper[key] = h / (kd * uf); } // kd tanımın biriminde
  if (!Object.keys(paper).length) { delete ins._anno; return false; }
  ins._anno.paper = paper;
  writeSizes(ins, scaleSizes(paper, k));
  return true;
}
/** ATTSYNC: tanımdan yeniden kurulan öznitelikler (after.attribs) eklemenin kendi ölçeğine getirilir */
export function syncAnnoAttribs(after, blk, f = 1) {
  const a = after?._anno;
  if (!a?.att) return;
  if (!after.attribs?.length) { delete after._anno; return; }
  const defs = attDefs(blk);
  if (defs.size) { if (!attAnno(after, defs, a.k, a.scales, appliedUnit(after, f))) after._anno = a; } else a.paper = scaleSizes(readSizes({ ...after, _anno: { att: 1 } }), 1 / a.k);
}

/** BLOCK, açıklayıcı: seçilen nesneler model boyutundadır → tanım kâğıt boyutuna (1/k) indirilir; içteki nesneler ayrıca ölçeklenmez */
export function paperDefinition(doc, entities, transform) {
  const k = curK(doc);
  if (doc?.isPaper || !okN(k)) return entities;
  for (const e of entities) { delete e._anno; if (Math.abs(k - 1) > 1e-12) transform(e, [1 / k, 0, 0, 1 / k, 0, 0]); }
  return entities;
}

/**
 * Blok yeniden tanımlanırken açıklayıcı işareti değişirse tanım kâğıt ↔ model boyutuna geçer (paperDefinition); var olan eklemelerin ölçeği
 * ters yönde çarpılır ki çizimdeki boyutları değişmesin. Model eklemeleri işaretle birlikte ek açıklamalı olur / olmaktan çıkar.
 * Dönüş {linked: Map(belge → değişiklikler), blocks: [{name, before, after}] (iç içe başvurular)}
 */
export function flagRefs(model, name, wasAnno, isAnnoNow) {
  const linked = new Map(), blocks = [], k = curK(model), K = isAnnoNow ? k : 1 / k;
  if (!!wasAnno === !!isAnnoNow || !okN(K) || Math.abs(K - 1) <= 1e-12) return { linked, blocks };
  const hit = (e) => e?.type === 'INSERT' && e.name === name;
  const conv = (e, inModel) => {
    const a = structuredClone(e);
    for (const x of ['xScale', 'yScale', 'zScale']) a[x] = (a[x] ?? 1) * K; // öznitelikler dünya konumunda: yerinde kalır
    delete a._anno;
    if (inModel && isAnnoNow) makeAnno(model, a);
    return a;
  };
  const run = (d) => { const ch = []; for (const [id, it] of d.items) if (hit(it.e)) ch.push({ id, before: structuredClone(it.e), after: conv(it.e, d === model) }); if (ch.length) linked.set(d, ch); };
  run(model);
  for (const L of model.layouts || []) if (L._doc || (L.entities || []).some(hit)) run(model.paperDoc(L));
  for (const [bn, b] of model.blocks) if (bn !== name && !/^\*(model|paper)_space/i.test(bn) && b?.entities?.some(hit)) blocks.push({ name: bn, before: b, after: { ...b, entities: b.entities.map((e) => (hit(e) ? conv(e, false) : e)) } });
  return { linked, blocks };
}
