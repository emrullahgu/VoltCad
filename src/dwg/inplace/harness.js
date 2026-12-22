// DWG yerinde kayıt (Ü2.6) — sınama düzeneği: bir DWG için kap, boş yazım, düzenleme ve LibreDWG ile yeniden okuma denetimleri.
// Saf modül: LibreDWG örneği (lib, @mlightcad/libredwg-web) dışarıdan verilir. Araç: tools/dwg-inplace-poc.mjs, testler: tests/dwg-inplace.test.js
import { dwgVersionOf, parseR2000, writeR2000 } from './r2000file.js';
import { InplaceR2000, comparePreservation } from './edit.js';
import { parseR2004, writeR2004 } from './r2004file.js';
import { InplaceR2010, R2010_VERSIONS, parseRecord2010 } from './r2010edit.js';
import { rereadDwg } from '../pipeline.js';

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** LibreDWG convert çıktısında ACIS varlıklarının 'data' alanı WASM bellek adresidir (içerik değil): karşılaştırmada atlanır */
const entKey = (e) => (e && /^(3DSOLID|REGION|BODY)$/.test(e.type) ? JSON.stringify({ ...e, data: undefined }) : JSON.stringify(e));

/** LibreDWG ile oku → {inv, db} (db: convert çıktısı; varlıklar tutamaca göre) */
export function libredwgRead(lib, bytes) {
  const inv = rereadDwg(lib, bytes, 0);
  let ents = new Map();
  try {
    const ptr = lib.dwg_read_data(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), 0);
    if (ptr) { try { const db = lib.convert(ptr); ents = new Map((db.entities || []).map((e) => [String(e.handle).toUpperCase(), e])); } finally { lib.dwg_free(ptr); } }
  } catch { /* dönüştürücü hatası: yalnız envanter */ }
  return { inv, ents };
}

/** İki LibreDWG envanteri arasındaki tür sayısı farkları: {TÜR: fark} */
export function inventoryDelta(a, b) {
  const d = {};
  for (const src of ['types', 'objTypes']) {
    const keys = new Set([...Object.keys(a[src] || {}), ...Object.keys(b[src] || {})]);
    for (const k of keys) { const x = (b[src]?.[k] || 0) - (a[src]?.[k] || 0); if (x) d[k] = x; }
  }
  return d;
}

/**
 * Tek dosya için PoC denetimleri.
 * @param {Uint8Array} bytes
 * @param {{lib?: object, maxEdits?: number, level?: 0|1}} opt
 * @returns {object} rapor satırı (+ out: düzenlenmiş baytlar)
 */
export function runInplaceChecks(bytes, { lib = null, maxEdits = 1e9, level = 1 } = {}) {
  const version = dwgVersionOf(bytes);
  const row = { version, size: bytes.length, container: null, noop: null, edit: null, reread: null, ms: {} };
  const ref = lib ? libredwgRead(lib, bytes) : null;
  if (ref) row.source = { objects: ref.inv.numObjects, error: ref.inv.error | 0, fatal: !!ref.inv.fatal };
  try {
    if (version === 'AC1015') {
      let t = Date.now();
      const doc = parseR2000(bytes); row.ms.parse = Date.now() - t;
      row.container = { ok: doc.fileHeaderCrcOk && doc.classesCrcOk && doc.objectMapCrcOk && !doc.objectCrcBad && doc.second?.crcOk !== false, objects: doc.objects.size };
      t = Date.now(); const noop = writeR2000(doc).bytes; row.ms.noop = Date.now() - t;
      row.noop = { identical: same(noop, bytes) };
      // düzenleme: LINE'ları uzat, bir LINE ekle, bir POINT (yoksa LINE) sil
      const s = new InplaceR2000(bytes);
      const ms = s.modelSpace(); const chain = s.chain(ms);
      const lines = chain.filter((h) => s.open(h).key === 19);
      let modified = 0, refused = 0; const touched = new Set();
      for (const h of lines.slice(0, maxEdits)) {
        try { s.modify(h, (o) => { o.p2 = { x: o.p2.x + 10, y: o.p2.y + 5, z: o.p2.z }; }); modified++; touched.add(h); } catch { refused++; }
      }
      const added = s.addLine({ x: 0, y: 0, z: 0 }, { x: 100, y: 50, z: 0 });
      const victim = chain.find((h) => { const i = s.open(h); return i.key === 27 && !i.o.numReactors && !i.o.xdic; }) || chain.find((h) => !touched.has(h) && s.open(h).key === 19 && !s.open(h).o.numReactors && !s.open(h).o.xdic);
      if (victim) s.deleteEntity(victim);
      t = Date.now(); const res = s.save(); row.ms.edit = Date.now() - t;
      const pres = comparePreservation(bytes, res.bytes, { expectChanged: new Set(s.replace.keys()), expectRemoved: s.remove });
      row.edit = { lines: lines.length, modified, refused, added: 1, removed: victim ? 1 : 0, preserved: pres.identical, total: pres.total, rewritten: pres.changed.length, unexpected: pres.unexpected.length, missing: pres.missing.length, crcOk: pres.ok };
      row.out = res.bytes;
      if (lib) row.reread = rereadCheck(lib, ref, res.bytes, { lineDelta: 1, editedLines: touched, addedHandle: added, removedHandle: victim });
    } else if (R2010_VERSIONS.includes(version)) {
      let t = Date.now();
      const s = new InplaceR2010(bytes); row.ms.parse = Date.now() - t;
      row.container = { ok: s.doc.header.crcOk && s.doc.pageMap.sumOk && s.doc.sectionMap.sumOk && !s.doc.pageSumBad && s.mapCrcOk, objects: s.loc.size, sections: s.doc.sections.length };
      t = Date.now(); const noop = writeR2004(s.doc, {}, { level }).bytes; row.ms.noop = Date.now() - t;
      const back = parseR2004(noop);
      row.noop = { identical: false, sectionsIdentical: s.doc.sections.every((x) => { const y = back.section(x.name); return y && same(y.data, x.data); }), size: noop.length };
      if (lib) { const r = libredwgRead(lib, noop); row.noop.reread = { objects: r.inv.numObjects, error: r.inv.error | 0, sameInventory: !Object.keys(inventoryDelta(ref.inv, r.inv)).length && r.inv.numObjects === ref.inv.numObjects }; }
      const lines = [...s.loc.keys()].filter((h) => s.record(h).type === 19);
      let modified = 0, refused = 0; const touched = new Set();
      for (const h of lines.slice(0, maxEdits)) {
        try { s.modifyLine(h, (o) => { o.p2 = { x: o.p2.x + 10, y: o.p2.y + 5, z: o.p2.z }; }); modified++; touched.add(h); } catch { refused++; }
      }
      // ekleme + silme (üretim adımı): model uzayına bir LINE, bir POINT (yoksa düzenlenmemiş LINE) sil
      let added = 0, victim = 0;
      try { added = s.addLine({ x: 0, y: 0, z: 0 }, { x: 100, y: 50, z: 0 }); } catch (err) { row.addError = String(err?.message || err); }
      const ms = s.block(s.modelSpace());
      const cands = ms.entities.map((e) => e.abs).filter((h) => h !== added && !touched.has(h));
      for (const want of [27, 19]) {
        for (const h of cands) { if (s.typeOf(h) !== want) continue; try { s.deleteEntity(h); victim = h; break; } catch { /* sonraki aday */ } }
        if (victim) break;
      }
      t = Date.now(); const res = s.save({ level }); row.ms.edit = Date.now() - t;
      // koruma: değişmeyen nesne kayıtları bayt bayt aynı mı?
      const s2 = new InplaceR2010(res.bytes);
      let preserved = 0, rewritten = 0, unexpected = 0, missing = 0;
      for (const [h, at] of s.loc) {
        const at2 = s2.loc.get(h);
        if (at2 == null) { if (h !== victim) missing++; continue; }
        const a = parseRecord2010(s.objSec.data, at), b = s2.record(h);
        const ra = s.objSec.data.subarray(at, at + a.len), rb = s2.objSec.data.subarray(at2, at2 + b.len);
        if (same(ra, rb)) preserved++; else { rewritten++; if (!s.replace.has(h)) unexpected++; }
      }
      row.edit = { lines: lines.length, modified, refused, added: added ? 1 : 0, removed: victim ? 1 : 0, preserved, total: s.loc.size, rewritten, unexpected, missing,
        crcOk: s2.doc.header.crcOk && s2.doc.pageMap.sumOk && !s2.doc.pageSumBad && s2.mapCrcOk, handseed: s2.handseedInfo?.value, auxOffset: s.auxOffset ?? -1 };
      row.out = res.bytes;
      if (lib) row.reread = rereadCheck(lib, ref, res.bytes, { lineDelta: added ? 1 : 0, editedLines: touched, addedHandle: added, removedHandle: victim });
    } else {
      row.unsupported = true;
      try { if (version === 'AC1018') { const d = parseR2004(bytes); row.container = { ok: d.header.crcOk && !d.pageSumBad, sections: d.sections.length }; } } catch (err) { row.container = { ok: false, error: String(err.message || err) }; }
    }
  } catch (err) { row.error = String(err?.message || err); }
  return row;
}

/** Düzenlenmiş dosyayı LibreDWG ile oku ve beklenen farklarla karşılaştır */
function rereadCheck(lib, ref, out, { lineDelta = 0, editedLines = new Set(), addedHandle = 0, removedHandle = 0 } = {}) {
  const got = libredwgRead(lib, out);
  const delta = inventoryDelta(ref.inv, got.inv);
  const hx = (h) => Number(h).toString(16).toUpperCase();
  let linesOk = 0, linesBad = 0, othersSame = 0, othersDiff = 0;
  for (const [h, e] of got.ents) {
    const o = ref.ents.get(h);
    if (!o) continue;
    const num = parseInt(h, 16);
    if (editedLines.has(num)) {
      const ok = Math.abs(e.endPoint.x - (o.endPoint.x + 10)) < 1e-9 && Math.abs(e.endPoint.y - (o.endPoint.y + 5)) < 1e-9 && e.startPoint.x === o.startPoint.x && e.startPoint.y === o.startPoint.y;
      if (ok) linesOk++; else linesBad++;
    } else if (entKey(e) === entKey(o)) othersSame++; else othersDiff++;
  }
  const addedOk = addedHandle ? !!got.ents.get(hx(addedHandle)) : null;
  const removedOk = removedHandle ? !got.ents.get(hx(removedHandle)) : null;
  // beklenen tür farkı: LINE +lineDelta, silinen varlığın türü −1
  const exp = {}; if (lineDelta) exp.LINE = lineDelta;
  if (removedHandle) { const t = ref.ents.get(hx(removedHandle))?.type; if (t) exp[t] = (exp[t] || 0) - 1; }
  for (const k of Object.keys(exp)) if (!exp[k]) delete exp[k];
  return { fatal: !!got.inv.fatal, objects: got.inv.numObjects, error: got.inv.error | 0, sameErrorAsSource: (got.inv.error | 0) === (ref.inv.error | 0), delta, deltaAsExpected: sameJson(sortObj(delta), sortObj(exp)), linesOk, linesBad, othersSame, othersDiff, addedOk, removedOk };
}
const sortObj = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
