// Senaryo çizimlerinin bütünlük denetimi: her sayı sonlu, katman ve blok başvuruları geçerli, her nesne çizilebilir. Test dosyası değildir.
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { tess } from '../src/geometry.js';

function finite(v, path) {
  if (typeof v === 'number') assert.ok(Number.isFinite(v), `${path} sonlu değil: ${v}`);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) finite(x, `${path}.${k}`);
}
export function validate(doc, { inserts = null, dims = null } = {}) {
  let ni = 0, nd = 0;
  for (const id of doc.order) {
    const e = doc.items.get(id).e;
    finite(e, e.type + id);
    assert.ok(doc.layers.has(e.layer), `katman yok: ${e.layer}`);
    if (e.type === 'INSERT') { ni++; assert.ok(doc.blocks.has(e.name), `blok yok: ${e.name}`); }
    if (e.type === 'DIMENSION') nd++;
    const out = []; tess(e, { m: [1, 0, 0, 1, 0, 0], layer: null, color: null, blocks: doc.blocks, depth: 0 }, out);
    assert.ok(out.length, `${e.type} çizilmiyor`);
  }
  if (inserts != null) assert.equal(ni, inserts);
  if (dims != null) assert.equal(nd, dims);
}

/** DXF yaz → LibreDWG ile oku: nesne türü sayıları ve bütün sınırlar korunur; okunan belgeyi döndürür */
export async function dxfRoundtrip(doc) {
  const { LibreDwg, Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const { normalizeLibredwg } = await import('../src/normalize.js');
  const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(writeDxf2004(doc));
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const back = new CadDocument();
  back.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities,
    layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })) }, 'x');
  const count = (d) => { const n = {}; for (const id of d.order) { const { type } = d.items.get(id).e; n[type] = (n[type] || 0) + 1; } return n; };
  assert.deepEqual(Object.entries(count(back)).sort(), Object.entries(count(doc)).sort());
  const a = doc.extents(), b = back.extents(), tol = 0.02 * (a[2] - a[0]);
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < tol, `sınır ${a} ≠ ${b}`));
  return back;
}
