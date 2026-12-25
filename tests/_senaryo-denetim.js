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
  const { createEnv, openDocument } = await import('./roundtrip/harness.js'); // uygulamanın okuma yolu (src/parsecore.js): pencere numaraları da onarılır
  const back = openDocument(await createEnv(), 'x.dxf', new Uint8Array(Buffer.from(writeDxf2004(doc)))).doc;
  const count = (d) => { const n = {}; for (const id of d.order) { const { type } = d.items.get(id).e; n[type] = (n[type] || 0) + 1; } return n; };
  assert.deepEqual(Object.entries(count(back)).sort(), Object.entries(count(doc)).sort());
  const a = doc.extents(), b = back.extents(), tol = 0.02 * (a[2] - a[0]);
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < tol, `sınır ${a} ≠ ${b}`));
  return back;
}
