// r6-blok — Ekleme (INSERT) işlemleri, saf mantık (DOM yok): bir bloğun eklemelerini başka blokla değiştirme (BLOCKREPLACE),
// öznitelik değerlerini toplu değiştirme (-ATTEDIT, GATTE), dosyanın tamamını blok yapma (INSERTFILE), iç içe nesne bulma
// (NCOPY), XPLODE özellikleri. Komutlar: src/ext/blockedit.js · Belge: docs/features/blocks.md · Testler: tests/r6-blok-komut.test.js
import { attribsFor } from '../palettes.js';
import { explodeEntity } from '../modify.js';
import { nameOk, wcmatch } from '../ops.js';
import { tess, newTessPass, I } from '../geometry.js';
import { attText, attdefList, blockContains, findBlockName, builtDocs } from './core.js';
import { effectiveBlockName } from '../dxf/effname.js';
import { t, tn } from '../i18n.js';

const clone = (o) => structuredClone(o);
const U = (s) => String(s ?? '').toUpperCase();
const isAtt = (a) => !!a && a.type !== 'ATTDEF';
const attVal = (a) => String(attText(a)?.text ?? '');
const setVal = (a, v) => { if (a.text && typeof a.text === 'object') a.text.text = v; else a.text = v; };

/** Eklemeleri olan belgeler: model + paftalar (açılmamış pafta gerekirse belge olarak kurulur) */
export function spacesWith(model, test) {
  const out = [];
  for (const d of [model, ...(model.layouts || []).filter((L) => L._doc || (L.entities || []).some(test)).map((L) => model.paperDoc(L))]) if (!out.includes(d)) out.push(d);
  return out;
}

// ---------------------------------------------------------------- BLOCKREPLACE
/** Eklemeyi to bloğuna bağlar: konum, ölçek, açı, katman ve MINSERT dizisi kalır; aynı etiketli öznitelik değerini korur */
export function rebindInsert(blocks, e, to) {
  const n = clone(e), old = new Map(); // etiket → öznitelikler; aynı etiket birden çoksa sırayla eşlenir
  for (const a of (e.attribs || []).filter(isAtt)) old.set(U(a.tag), [...(old.get(U(a.tag)) || []), a]);
  n.name = to; delete n._state; delete n.attribs;
  const at = attribsFor(blocks.get(to), n);
  for (const a of at) { const o = old.get(U(a.tag))?.shift(); if (o) { a.text = attVal(o); for (const k of ['handle', 'uid']) if (o[k] != null) a[k] = o[k]; } }
  if (at.length) n.attribs = at;
  return n;
}
/**
 * from bloğunun eklemelerini to ile değiştirme planı (belge değişmez).
 * @param {object} model
 * @param {{doc?: object, ids?: any[]}} [o]  ids: yalnız doc'taki bu eklemeler (blok tanımlarının içine dokunulmaz); yoksa model, bütün
 *   paftalar ve öteki blokların içi
 * @returns {{error?: string, per?: Map, blockChanges?: object[], n?: number, locked?: number, dyn?: number, loop?: number}}  dyn: atlanan dinamik blok örneği (*U…); loop: döngü kuracağı için atlanan iç ekleme
 */
export function planReplace(model, from, to, o = {}) {
  const a = findBlockName(model, from), b = findBlockName(model, to), blocks = model.blocks;
  if (a == null) return { error: t('Blok yok: {name}', { name: from }) };
  if (b == null) return { error: t('Blok yok: {name}', { name: to }) };
  if (a === b) return { error: t('İki blok aynı: {name}', { name: a }) };
  const hit = (e) => e?.type === 'INSERT' && e.name === a, per = new Map(), blockChanges = [];
  const dynHit = (e) => e?.type === 'INSERT' && String(e.name)[0] === '*' && effectiveBlockName(model, e.name) === a;
  let n = 0, locked = 0, dyn = 0, loop = 0; // kilitli katmandaki ekleme ve parametresi değişmiş dinamik örnek değişmez, sayıları bildirilir
  if (o.ids) {
    const ch = o.ids.filter((id) => hit(o.doc.items.get(id)?.e)).map((id) => { const e = o.doc.items.get(id).e; return { id, before: clone(e), after: rebindInsert(blocks, e, b) }; });
    if (ch.length) per.set(o.doc, ch);
    return { per, blockChanges, n: ch.length };
  }
  for (const d of spacesWith(model, (e) => hit(e) || dynHit(e))) {
    const ch = [];
    for (const [id, it] of d.items) if (dynHit(it.e)) dyn++; else if (hit(it.e)) { if (d.isLocked?.(it)) locked++; else ch.push({ id, before: clone(it.e), after: rebindInsert(blocks, it.e, b) }); }
    if (ch.length) { per.set(d, ch); n += ch.length; }
  }
  for (const [name, blk] of blocks) {
    if (name[0] !== '*') for (const e of blk?.entities || []) if (dynHit(e)) dyn++;
    if (!(blk?.entities || []).some(hit)) continue;
    if (blockContains(blocks, b, name)) { loop += blk.entities.filter(hit).length; continue; } // to bloğu bu tanımı içeriyor (ya da kendisi): değiştirilse kendini içerirdi
    blockChanges.push({ name, before: blk, after: { ...blk, entities: blk.entities.map((e) => { if (!hit(e)) return e; n++; return rebindInsert(blocks, e, b); }) } });
  }
  return { per, blockChanges, n, locked, dyn, loop };
}

// ---------------------------------------------------------------- -ATTEDIT / GATTE
/**
 * Koşullara uyan öznitelikler: [{doc, id, i, tag, value}]
 * @param {object[]} docs
 * @param {{ids?: any[], block?: string, tag?: string, value?: string, locked?: object[]}} f  kalıplar joker kabul eder; ids: yalnız docs[0]'daki eklemeler; locked: kilitli katmanda atlananlar buraya eklenir
 */
export function matchAttribs(docs, f = {}) {
  const out = [], ok = (s, p) => !p || p === '*' || String(p).split(',').some((x) => wcmatch(s, x.trim()));
  docs.forEach((doc, k) => {
    for (const id of k === 0 && f.ids ? f.ids : doc.order) {
      const it = doc.items.get(id), e = it?.e;
      if (e?.type !== 'INSERT' || !e.attribs || !(ok(e.name, f.block) || ok(effectiveBlockName(doc, e.name), f.block))) continue; // dinamik örnek (*U…) kaynak bloğun adıyla da bulunur
      const to = doc.isLocked?.(it) ? f.locked : out; // kilitli katmandakiler değişmez
      if (to) e.attribs.forEach((a, i) => { if (isAtt(a) && !(a.flags & 2) && ok(String(a.tag ?? ''), f.tag) && (f.value === '\\' ? attVal(a) === '' : ok(attVal(a), f.value))) to.push({ doc, id, i, tag: String(a.tag ?? ''), value: attVal(a) }); });
    }
  });
  return out;
}
/** Eşleşen özniteliklere edit(öznitelik, metin nesnesi) uygular → Map(belge → değişiklikler), yalnız gerçekten değişenler */
export function editMatched(hits, edit) {
  const per = new Map(), rows = new Map();
  for (const h of hits) {
    const m = rows.get(h.doc) || new Map(); rows.set(h.doc, m);
    if (!m.has(h.id)) { const e = h.doc.items.get(h.id).e; m.set(h.id, { id: h.id, before: clone(e), after: clone(e) }); }
    const a = m.get(h.id).after.attribs[h.i];
    edit(a, attText(a), h);
  }
  for (const [d, m] of rows) { const ch = [...m.values()].filter((c) => JSON.stringify(c.before) !== JSON.stringify(c.after)); if (ch.length) per.set(d, ch); }
  return per;
}
/** Metin değiştirme: from boşsa to başa eklenir (AutoCAD -ATTEDIT) */
export const replaceText = (from, to) => (a) => { const v = attVal(a); setVal(a, from === '' ? to + v : v.split(from).join(to)); };
export const setText = (v) => (a) => setVal(a, String(v));
/** Bloğun değeri değiştirilebilen etiketleri */
export const editableTags = (blk) => attdefList(blk).filter((d) => !d.modes.constant).map((d) => d.tag);

// ---------------------------------------------------------------- dosyayı blok olarak ekleme
/** Dosya adından geçerli blok adı */
export function fileBlockName(file) {
  const s = String(file ?? '').split(/[\\/]/).pop().replace(/\.(dwg|dxf|vcad)$/i, '').replace(/[<>/\\":;?*|=,`]/g, '_').trim().replace(/^\*+/, '');
  return s && nameOk(s) ? s : 'DOSYA';
}
/**
 * Okunmuş çizimin model alanını tek blok tanımı yapıp o çizimin blok tablosuna koyar (content.js installFrom oradan alır).
 * Taban noktası dosyanın BASE (INSBASE) noktası, birimi dosyanın birimidir. Dosyada aynı adlı blok varsa ad numaralanır.
 * @returns {{error?: string, name?: string, ole?: number}}  ole: bloğa alınamayan OLE nesnesi (AutoCAD de eklemez); sayısı bildirilir
 */
export function wholeAsBlock(src, wanted) {
  const all = src.order.map((id) => src.items.get(id)?.e).filter(Boolean), isOle = (e) => /^OLE2?FRAME$/.test(e.type), ole = all.filter(isOle).length;
  const entities = all.filter((e) => e.type !== 'VIEWPORT' && !isOle(e)).map((e) => { const c = clone(e); delete c._bedit; delete c._bjoin; delete c._bout; return c; });
  if (!entities.length) return { error: ole ? tn('{n} OLE nesnesi bloğa alınmadı', ole) : t('Dosyanın model alanı boş') };
  let name = wanted;
  for (let i = 1; findBlockName(src, name) != null; i++) name = `${wanted}_${i}`;
  const p = src.header?.INSBASE;
  src.blocks.set(name, { name, basePoint: { x: +p?.x || 0, y: +p?.y || 0, z: +p?.z || 0 }, entities, ...(src.units ? { units: src.units } : {}) });
  return { name, ...(ole ? { ole } : {}) };
}

// ---------------------------------------------------------------- NCOPY
/** Parçalanamaz işaretini yok sayan blok tablosu görünümü (yalnız okuma) */
const openView = (doc) => Object.create(doc, { blocks: { value: { get: (n) => { const b = doc.blocks.get(n); return b?.explodable === false ? { ...b, explodable: true } : b; }, has: (n) => doc.blocks.has(n) } } });
const segD = (x, y, x0, y0, x1, y1) => { const dx = x1 - x0, dy = y1 - y0, L = dx * dx + dy * dy, u = L ? Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / L)) : 0; return Math.hypot(x - x0 - u * dx, y - y0 - u * dy); };
function primDist(p, x, y) {
  let d = Infinity;
  for (const r of p.t === 'pl' ? [p.pts] : p.t === 'fill' ? p.rings : []) {
    for (let i = 2; i < r.length; i += 2) d = Math.min(d, segD(x, y, r[i - 2], r[i - 1], r[i], r[i + 1]));
    if ((p.closed || p.t === 'fill') && r.length > 4) d = Math.min(d, segD(x, y, r[r.length - 2], r[r.length - 1], r[0], r[1]));
  }
  if (p.t === 'text') { // yaklaşık yazı kutusu
    const c = Math.cos(p.rot || 0), s = Math.sin(p.rot || 0), u = (x - p.x) * c + (y - p.y) * s, v = -(x - p.x) * s + (y - p.y) * c, w = String(p.str).length * p.h * 0.9 * (p.wf || 1);
    const x0 = p.ha === 'center' ? -w / 2 : p.ha === 'right' ? -w : 0, y0 = p.va === 'top' ? -p.h : p.va === 'middle' ? -p.h / 2 : 0;
    d = Math.hypot(Math.max(x0 - u, 0, u - x0 - w), Math.max(y0 - v, 0, v - y0 - p.h));
  }
  return d;
}
/** Eklemenin (iç içe bloklar dahil) noktaya en yakın tek nesnesi, dünya koordinatında ve görünen özellikleriyle; yoksa null */
export function nestedAt(doc, e, x, y, tol) {
  const view = openView(doc);
  let best = null;
  const visit = (ins, depth) => {
    for (const p of explodeEntity(view, ins) || []) {
      if (p.type === 'INSERT' && doc.blocks.has(p.name)) { if (depth < 16) visit(p, depth + 1); continue; }
      if (p.isVisible === false) continue;
      const L = doc.layers.get(p.layer);
      if (L && (L.off || L.frozen)) continue;
      const prims = [];
      tess(p, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, styles: doc.textStyles, pass: newTessPass() }, prims);
      const d = Math.min(...prims.map((q) => primDist(q, x, y)));
      if (d <= tol && (!best || d <= best.d)) best = { e: p, d };
    }
  };
  visit(e, 0);
  return best?.e || null;
}

// ---------------------------------------------------------------- XPLODE
/** Parçalara özellik verir: o = {color?: {colorIndex, color?}, layer?, lineType?, lineweight?} */
export function applyProps(parts, o) {
  for (const x of parts) {
    if (o.color) { x.colorIndex = o.color.colorIndex; if (o.color.color != null) x.color = o.color.color; else delete x.color; }
    if (o.layer) x.layer = o.layer;
    if (o.lineType != null) x.lineType = o.lineType;
    if (o.lineweight != null) x.lineweight = o.lineweight;
  }
  return parts;
}
export { builtDocs };
