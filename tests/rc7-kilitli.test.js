// Kilitli katmandaki nesneye tıklanınca ÖTELE, YUVARLA ve PAH nedenini söyler ("Nesne bulunamadı" demez); nesne değişmez
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';

test('OFFSET / FILLET / CHAMFER: kilitli katman iletisi', () => {
  for (const [komut, ...once] of [['OFFSET', '5'], ['FILLET'], ['CHAMFER']]) {
    const R = cizim(); R.doc.addLayer('KİLİT', '#ff0000');
    R.doc.addEntities('x', [{ type: 'LINE', layer: 'KİLİT', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 100, y: 0, z: 0 } }]); R.doc.layers.get('KİLİT').locked = true;
    R.go(komut, ...once, [50, 0]); assert.equal(R.msg, '1 nesne kilitli katmanda', komut);
    R.go([50, 60]); assert.notEqual(R.msg, '1 nesne kilitli katmanda', komut);
    assert.equal(R.all().length, 1);
  }
});
