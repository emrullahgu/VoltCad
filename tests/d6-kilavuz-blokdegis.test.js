// Ölçeklenen eski LEADER'ın ok boyu ekranda, DXF'te ve .vcad'de aynıdır; BLOCKREPLACE geri alınınca hedef sembolün tanımı da eski hâline döner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { buildFixtures } from './roundtrip/fixtures.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { tagPanel, getAttr } from '../src/electrical.js';

const kilavuz = (d) => [...d.items.values()].filter((i) => i.e.type === 'LEADER');
/** ok üçgeninin boyu: uçtan tabanın ortasına */
const ok = (it) => { const r = it.prims.find((p) => p.t === 'fill').rings[0]; return Math.hypot(r[0] - (r[2] + r[4]) / 2, r[1] - (r[3] + r[5]) / 2); };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6 * b, `${a} ≠ ${b}`);

test('LEADER 3 kat büyütülünce ok boyu 2 → 6; DXF ve .vcad açılınca da 6', async () => {
  const env = await createEnv(), enc = new TextEncoder(); let n = 0;
  for (const f of buildFixtures(env)) {
    const d = openDocument(env, f.name, f.bytes).doc, L = kilavuz(d).filter((i) => i.e._lar?.s > 0 && i.prims.some((p) => p.t === 'fill'));
    for (const it of L) {
      const s0 = ok(it), id = it.id; d.transformIds('ölçekle', [id], [3, 0, 0, 3, 0, 0]); near(ok(d.items.get(id)), 3 * s0);
      const u = d.items.get(id).e.uid, h = d.items.get(id).e.handle, q = openDocument(env, 'a.dxf', enc.encode(writeDxf2004(d))).doc, v = new CadDocument(); v.loadNative(decodeVcad(encodeVcad(d.toNative()).data).obj, 'a.vcad');
      near(ok(kilavuz(q).find((i) => i.e.uid === u || i.e.handle === h)), 3 * s0); near(ok(kilavuz(v).find((i) => i.e.uid === u)), 3 * s0);
      d.undo(); near(ok(d.items.get(id)), s0); n++;
    }
  }
  assert.ok(n >= 1);
});

test('BLOCKREPLACE: öznitelik tanımları aynı adımda eklenir; U tanımı da geri alır, REDO geri getirir; eklenecek yer yoksa tanım değişmez', () => {
  const R = cizim(), { doc } = R, A = 'VC_ARMATUR_PANEL', B = 'VC_ARMATUR_LINEER', n = () => doc.blocks.get(B).entities.length;
  ensureSymbolBlock(doc, A); ensureSymbolBlock(doc, B);
  const e = { type: 'INSERT', layer: '0', colorIndex: 256, name: A, insertionPoint: { x: 1, y: 1, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }; tagPanel(doc, e, 'D1');
  const [id] = doc.addEntities('x', [e]), n0 = n(), it = () => doc.items.get(id).e;
  R.go('BLOCKREPLACE', A, B, ''); assert.equal(it().name, B); assert.equal(getAttr(it(), 'PANO'), 'D1'); assert.equal(n(), n0 + 3);
  R.go('U'); assert.equal(it().name, A); assert.equal(n(), n0);
  R.go('REDO'); assert.equal(it().name, B); assert.equal(getAttr(it(), 'PANO'), 'D1'); assert.equal(n(), n0 + 3);
  R.go('U'); doc.deleteIds('sil', [id]); R.go('BLOCKREPLACE', A, B, ''); assert.equal(n(), n0, 'değişen ekleme yok');
});
