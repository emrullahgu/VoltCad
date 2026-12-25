// AutoCAD ilişkili taraması (DXF 71 = 1, sınır yolu başına 97 / 330 kaynak nesne tutamaçları) — DOM yok.
// Belge: docs/features/tarama-sinir.md
//   e._hsrc            dosyadan gelen [[tutamaç…]…] (yol sırasıyla) — okuma: src/dwg/hatchread.js
//   deriveAssoc        e._hsrc → VoltCAD ilişki kaydı (_hassoc); taramanın şimdiki alanını aynen veriyorsa kabul edilir
//   adoptSources       commit() başında: sınırı değişen dosya taraması VoltCAD ilişkisine geçirilir (aynı geri alma adımı)
//   hatchSourceFinalizer  DXF yazımı: 71 / 97 / 330 ve sınır nesnelerinde {ACAD_REACTORS
// Kaynak kaydı yalnız sınır gerçekten değişince dönüştürülür: açılıp kaydedilen dosyada tarama kaydı değişmiş sayılmaz.
import { tess, I } from './geometry.js';
import { separateRingGroups, interiorPoint } from './hatchpat.js';
import { hatchNetArea, pathVertices } from './hatchgeom.js';
import { collectBoundary, pathSourceIds } from './exactbound.js';
import { sourceView } from './hatchregen.js';
import { boundaryPathOf, pathRings, regenHatch, objectsOnRings, dropAssoc } from './hatchassoc.js';
import { normHandle } from './dxfident.js';

const clone = (o) => structuredClone(o);

// ================================================================ dönüştürme
const byHandle = (doc) => { const m = new Map(); for (const it of doc.items.values()) { const h = normHandle(it.e?.handle); if (h) m.set(h, it); } return m; };
const TEXTS = new Set(['TEXT', 'MTEXT', 'ATTDEF', 'DIMENSION']);
const areaOf = (paths) => hatchNetArea({ type: 'HATCH', hatchStyle: 0, boundaryPaths: paths });

/**
 * Dosyadaki sınır başvurularından VoltCAD ilişki kaydı. Kayıt, taramanın şimdiki sınırını aynen üretmiyorsa null
 * (ör. kullanıcı AutoCAD'de bir adayı çıkarmış ya da sınır boşluk toleransıyla bulunmuş): yanlış bölgeye geçilmez.
 * @returns {object|null} dönüştürülmüş tarama varlığı (_hassoc, yol sırası: önce nesneler sonra bölgeler)
 */
export function deriveAssoc(doc, it, handles = byHandle(doc)) {
  const e = it.e, src = e?._hsrc, paths = e?.boundaryPaths || [];
  if (!src || src.length !== paths.length || e.extrusionDirection?.z < -0.5) return null;
  const items = src.map((l) => l.map((h) => handles.get(h)));
  if (items.some((l) => l.some((x) => !x?.e?.uid))) return null;
  const rings = paths.map((p) => pathRings([p])[0] || []);
  if (rings.some((r) => r.length < 6)) return null;
  // yolun tek kaynağı kapalı bir nesneyse ve yol o nesnenin kendisiyse nesne sınırı
  const objOf = paths.map((p, i) => {
    if (items[i].length !== 1) return null;
    const bp = boundaryPathOf(items[i][0].e);
    if (!bp) return null;
    const A = areaOf([p]), B = areaOf([bp]);
    if (!(Math.abs(A - B) <= 1e-6 * A)) return null;
    const b = pathRings([bp])[0], q = interiorPoint([b]), r = interiorPoint([rings[i]]), S = Math.sqrt(A);
    return q && r && Math.hypot(q[0] - r[0], q[1] - r[1]) <= 1e-3 * S ? items[i][0].e.uid : null;
  });
  const o = [], order = [], s = [], n = [], b = new Set(), t = new Set();
  const regs = [];
  let islands = false, texts = false;
  for (const g of separateRingGroups(rings)) {
    if (g.every((i) => objOf[i])) { for (const i of g) { o.push(objOf[i]); order.push(i); } continue; }
    const seed = interiorPoint(g.map((i) => rings[i]));
    if (!seed) return null;
    s.push(seed); n.push(g.length); regs.push(...g);
    if (g.length > 1) islands = true;
    for (const i of g) for (const x of items[i]) { if (TEXTS.has(x.e.type)) { t.add(x.e.uid); texts = true; } else b.add(x.e.uid); }
  }
  const a = { v: 1, o };
  if (s.length) { Object.assign(a, { s, n, b: [...b] }); if (!islands) a.i = false; if (t.size) a.t = [...t]; if (!texts) a.x = 0; }
  const e2 = clone(e);
  delete e2._hsrc;
  e2.boundaryPaths = [...order, ...regs].map((i) => clone(paths[i]));
  e2._hassoc = a;
  // önce yalnız dosyadaki kaynak nesnelerden (AutoCAD'in kendi kuralı), olmazsa bütün çizimden (a.f = 1) aynen kurulmalı
  const same = (r) => !r || (!r.lost && r.after.boundaryPaths.length === paths.length && Math.abs(hatchNetArea(e2) - hatchNetArea(r.after)) <= 1e-6 * hatchNetArea(e2));
  if (!same(regenHatch(doc, { id: it.id, e: e2 }))) {
    a.f = 1;
    if (!s.length || !same(regenHatch(doc, { id: it.id, e: e2 }))) return null;
  }
  return e2;
}

const shape = (doc, e) => { const p = []; try { tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, styles: doc.textStyles }, p); } catch { return null; } return JSON.stringify(p.map((q) => [q.t, q.pts || q.rings || [q.x, q.y, q.h, q.rot, q.str]])); };

/**
 * commit() başında (değişiklikler uygulanmadan): sınırı değişecek dosya taramaları VoltCAD ilişkisine geçer.
 * changes yerinde güncellenir; eklenen kayıtlar _adopt imini taşır (assocAfterCommit: tarama kendisi taşınmış sayılmaz).
 */
export function adoptSources(doc, changes) {
  if (!Array.isArray(changes) || !changes.length) return;
  const hatches = [];
  for (const id of doc.srcHatches || []) { const it = doc.items.get(id); if (it?.e?._hsrc && it.e.type === 'HATCH') hatches.push(it); }
  const adds = changes.filter((c) => c?.after?._hsrc && !doc.items.has(c.id));
  if (!hatches.length && !adds.length) return;
  const own = new Map();
  for (const c of changes) if (c && doc.items.has(c.id)) own.set(c.id, c);
  let handles = null;
  const H = () => (handles ||= byHandle(doc));
  // kopya: asıl taramanın ilişkisiyle (assocBeforeCommit sınır kopyalarına bağlar)
  for (const c of adds) {
    const u = c.after.uid ?? c.after._srcUid, it = u && hatches.find((x) => x.e.uid === u), after = { ...c.after };
    delete after._hsrc;
    if (it && !after._hassoc) { const d = deriveAssoc(doc, it, H()); if (d) { after._hassoc = d._hassoc; const map = pathOrder(it.e, d); after.boundaryPaths = map.map((i) => after.boundaryPaths[i]); } }
    if (!after._hassoc) after.associativity = 0;
    c.after = after;
  }
  const ref = new Set();
  for (const it of hatches) for (const l of it.e._hsrc) for (const h of l) ref.add(h);
  const moved = new Set();
  for (const [id, c] of own) {
    const e = doc.items.get(id).e, h = normHandle(e.handle);
    if (!h || !ref.has(h) || (c.after && shape(doc, e) === shape(doc, c.after))) continue;
    moved.add(h);
  }
  for (const it of hatches) {
    const c = own.get(it.id);
    if (c && !c.after) continue;
    const hit = it.e._hsrc.some((l) => l.some((h) => moved.has(h)));
    if (c) {
      if (!c.after._hsrc) continue;
      const same = JSON.stringify(c.after.boundaryPaths) === JSON.stringify(it.e.boundaryPaths);
      if (!hit && same) continue;
      const d = hit && !it.e._hassoc ? deriveAssoc(doc, it, H()) : null;
      c.after = { ...c.after };
      delete c.after._hsrc;
      if (d && c.after.boundaryPaths?.length === it.e.boundaryPaths.length) { c.after._hassoc = d._hassoc; c.after.boundaryPaths = pathOrder(it.e, d).map((i) => c.after.boundaryPaths[i]); } else if (!c.after._hassoc) c.after = dropAssoc(c.after);
    } else if (hit) {
      const before = clone(it.e), d = before._hassoc ? null : deriveAssoc(doc, it, H());
      if (before._hassoc) { const x = clone(before); delete x._hsrc; changes.push({ id: it.id, before, after: x, _adopt: 1 }); } else changes.push({ id: it.id, before, after: d || dropAssoc(before), _adopt: d ? 1 : 2 });
    }
  }
}
/** Dönüştürülmüş taramanın yol sırası → özgün sıra */
function pathOrder(e, d) {
  const used = new Set(), key = e.boundaryPaths.map((p) => JSON.stringify(p));
  return d.boundaryPaths.map((p) => { const k = JSON.stringify(p), i = key.findIndex((x, j) => x === k && !used.has(j)); used.add(i); return i; });
}

// ================================================================ DXF yazımı
/**
 * registerDxfFinalizer: ilişkili taramalar AutoCAD'de de ilişkili açılsın — 71 = 1, her yolun 97 / 330 kaynak nesneleri ve
 * kaynak nesnelerde {ACAD_REACTORS. Bütün başvurular çıktıda bulunmuyorsa (ör. patlatılmış nesne) tarama ilişkisiz yazılır.
 */
export function hatchSourceFinalizer(w) {
  const { doc } = w, P = w.out.a; // sonlandırıcı anında varlıklar henüz ayrı dizidedir
  if (!doc?.items) return;
  const list = [];
  for (const it of doc.items.values()) if (it.e?.type === 'HATCH' && (it.e._hassoc || it.e._hsrc)) list.push(it);
  if (!list.length) return;
  const byUid = new Map();
  for (const it of doc.items.values()) if (it.e?.uid) byUid.set(it.e.uid, it);
  const need = new Map(); // tarama tutamacı → yol başına tutamaçlar
  const types = new Map(); // tutamaç → tür
  const wh = (e) => { const h = normHandle(e.handle); return (h && w.handles?.written?.(h)) || h; }; // yazılan tutamaç (şablonla çakışan yeniden numaralanır)
  for (const it of list) {
    const src = sourcesOf(doc, it, byUid);
    const h = wh(it.e);
    if (!src || !h) continue;
    need.set(h, src.map((l) => l.map((x) => { const k = wh(x.e); types.set(k, x.e.type); return k; })));
  }
  if (!need.size) return;
  // çıktıdaki kayıtlar: tutamaç → [başlangıç, 5 grubunun yeri]
  const rec = new Map();
  let start = -1, seen = false;
  for (let i = 0; i < P.length; i++) {
    const c = P[i][0];
    if (c === 0) { start = i; seen = false; } else if (c === 5 && !seen && start >= 0) { seen = true; const h = normHandle(P[i][1]); if (h && (need.has(h) || types.has(h))) rec.set(h, [start, i]); }
  }
  const ok = (h) => { const r = rec.get(h), ty = types.get(h); return r && (P[r[0]][1] === ty || (ty === 'POLYLINE2D' && /^(LW)?POLYLINE$/.test(P[r[0]][1]))); };
  const edits = []; // [yer, silinecek, eklenecek]
  const reac = new Map(); // kaynak → taramalar
  for (const [h, src] of need) {
    const r = rec.get(h);
    if (!r || P[r[0]][1] !== 'HATCH' || !src.every((l) => l.length && l.every((x) => x && ok(x)))) continue;
    const at97 = [], ed = [];
    let k = r[1] + 1, i71 = -1, n75 = false;
    for (; k < P.length && P[k][0] !== 0 && P[k][0] < 1000; k++) {
      const c = P[k][0];
      if (c === 71 && i71 < 0) i71 = k;
      if (c === 75) n75 = true;
      if (c === 97 && !n75) at97.push(k);
    }
    if (i71 < 0 || at97.length !== src.length || at97.some((q) => +P[q][1] !== 0)) continue;
    ed.push([i71, 1, [[71, '1']]]);
    at97.forEach((q, j) => ed.push([q, 1, [[97, String(src[j].length)], ...src[j].map((x) => [330, x])]]));
    edits.push(...ed);
    for (const x of new Set(src.flat())) { if (!reac.has(x)) reac.set(x, []); reac.get(x).push(h); }
  }
  for (const [x, hs] of reac) {
    const i = rec.get(x)[1], add = hs.map((h) => [330, h]);
    if (P[i + 1]?.[0] === 102 && P[i + 1][1] === '{ACAD_REACTORS') {
      const have = new Set();
      for (let k = i + 2; P[k]?.[0] === 330; k++) have.add(normHandle(P[k][1]));
      const nw = add.filter((q) => !have.has(q[1]));
      if (nw.length) edits.push([i + 2, 0, nw]);
    } else edits.push([i + 1, 0, [[102, '{ACAD_REACTORS'], ...add, [102, '}']]]);
  }
  if (!edits.length) return;
  edits.sort((a, b) => a[0] - b[0]);
  const out = [];
  let p = 0;
  for (const [at, del, ins] of edits) { while (p < at) out.push(P[p++]); for (const q of ins) out.push(q); p += del; }
  while (p < P.length) out.push(P[p++]);
  P.length = 0;
  for (const q of out) P.push(q);
}

/** Taramanın yol başına kaynak öğeleri (null: çözülemedi) */
export function sourcesOf(doc, it, byUid) {
  const e = it.e, a = e._hassoc, paths = e.boundaryPaths || [];
  if (!a) {
    if (!e._hsrc || e._hsrc.length !== paths.length) return null;
    const m = byHandle(doc), out = e._hsrc.map((l) => l.map((h) => m.get(h)));
    return out.every((l) => l.every(Boolean)) ? out : null;
  }
  if (a.p) return null; // yol boyunca şerit AutoCAD'de yoktur
  const out = [];
  for (const u of a.o || []) out.push([byUid.get(u)]);
  // önce taramanın kendi kaynaklarında gerçek eğri üstünde (elips/spline kirişleri sınıra tam oturmaz)
  const own = (a.b || []).map((u) => byUid.get(u)).filter((x) => x?.prims && x.bbox), segs = own.length ? collectBoundary(sourceView(own), [-Infinity, -Infinity, Infinity, Infinity], 120000) : null;
  const text = (a.t || []).map((u) => byUid.get(u)).filter(Boolean);
  for (let i = out.length; i < paths.length; i++) {
    const ring = pathRings([paths[i]]);
    const hit = segs?.length ? pathSourceIds(pathVertices(paths[i]), segs) : null;
    let l = hit ? [...hit].map((id) => doc.items.get(id)).filter(Boolean) : objectsOnRings(doc, ring, { exclude: new Set([it.id]) }).map((u) => byUid.get(u)).filter(Boolean);
    if (l.some((x) => x.e.type !== 'HATCH')) l = l.filter((x) => x.e.type !== 'HATCH');
    if (!l.length && ring[0]) l = text.filter((x) => x.bbox && ringHas(ring[0], (x.bbox[0] + x.bbox[2]) / 2, (x.bbox[1] + x.bbox[3]) / 2)); // yazı adası
    out.push(l);
  }
  return out.length === paths.length && out.every((l) => l.length && l.every(Boolean)) ? out : null;
}
const ringHas = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; };
