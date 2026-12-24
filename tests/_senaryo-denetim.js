// Senaryo çizimlerinin bütünlük denetimi: her sayı sonlu, katman ve blok başvuruları geçerli, her nesne çizilebilir. Test dosyası değildir.
import assert from 'node:assert/strict';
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
