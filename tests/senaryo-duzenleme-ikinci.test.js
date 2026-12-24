// İkinci bağımsız incelemede bulunan düzenleme kusurları (özellik birleşimleri).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rig, snap, check, ENT } from './senaryo/surucu.mjs';
import { purgeApply } from '../src/block/purge.js';
import { renameLayer } from '../src/laytools.js';
import { offsetEntities } from '../src/offset2d.js';
import { polySelect } from '../src/selectgeom.js';

test('OOPS: katmanı temizlenen nesne geri gelmez, beyaz katman türemez; yeniden adlandırılan katmandaki nesne yeni ada döner', () => {
  const { doc, ed, msgs } = rig();
  doc.addLayer('A', '#ff0000'); doc.addLayer('B', '#00ff00');
  const ids = doc.addEntities('ekle', [{ ...ENT.line(0, 0), layer: 'A' }, { ...ENT.insertAtt(5, 5), layer: 'B' }]);
  doc.items.get(ids[1]).e.attribs[0].layer = 'B';
  for (const id of ids) ed.sel.add(id);
  ed.input('ERASE');
  assert.ok(purgeApply(doc, { layers: ['A'] }, {}));
  renameLayer({ model: doc, active: doc, ed }, 'B', 'YENI', 'Yeniden adlandır');
  const before = snap(doc);
  ed.input('OOPS');
  assert.deepEqual([...doc.layers.keys()].filter((n) => /^(A|B|YENI)$/.test(n)), ['YENI']);
  assert.equal(doc.items.has(ids[0]), false);
  assert.equal(doc.items.get(ids[1]).e.layer, 'YENI');
  assert.equal(doc.items.get(ids[1]).e.attribs[0].layer, 'YENI');
  assert.ok(msgs.some(([m, err]) => err && /^1 nesne geri getirilemedi: katmanı/.test(m)));
  assert.equal(check(doc), null);
  const after = snap(doc);
  ed.input('U'); assert.equal(snap(doc), before);
  ed.input('REDO'); assert.equal(snap(doc), after);
  for (let i = 0; i < 4; i++) ed.input('U'); // OOPS, ad, temizleme, SİL
  assert.equal(doc.items.get(ids[0]).e.layer, 'A');
  assert.equal(doc.layers.get('A').color, '#ff0000');
});

test('ÖTELE: yükseltideki elips ve spline kendi düzleminde ötelenir (ilmekli iç öteleme dahil)', () => {
  const lift = (e, z) => { for (const p of [e.center, ...(e.controlPoints || []), ...(e.fitPoints || [])]) if (p) p.z = z; return e; };
  for (const [name, d] of [['ellipse', 1], ['ellipse', 3], ['earc', 1], ['spline', 2], ['splineFit', 2]]) for (const z of [7, -2.5]) {
    const r = offsetEntities(lift(ENT[name](0, 0), z), d, 0, 0);
    assert.equal(r.length, 1, name);
    const pts = [...(r[0].controlPoints || []), ...(r[0].fitPoints || [])];
    assert.ok(pts.length > 3 && pts.every((p) => p.z === z), `${name} ${d}: ${pts[0]?.z}`);
  }
});

test('yazı kutusu düşey yaslamayı izler: üstten yaslı yazı kendi yerinden seçilir, üstündeki boşluktan seçilmez', () => {
  const { doc } = rig();
  const h = 10, make = (valign, rotation = 0) => ({ type: 'TEXT', layer: '0', text: 'PANO', startPoint: { x: 50, y: 50, z: 0 }, endPoint: { x: 50, y: 50, z: 0 }, textHeight: h, rotation, xScale: 1, halign: 0, valign, styleName: 'Standard' });
  const want = { 0: [50, 60], 1: [50, 60], 2: [45, 55], 3: [40, 50] }; // büyük harflerin alt ve üst kenarı
  for (const [v, [y0, y1]] of Object.entries(want)) {
    const [id] = doc.addEntities('yazı', [make(+v)]), b = doc.items.get(id).bbox;
    assert.ok(b[1] <= y0 + 1e-9 && b[1] >= y0 - 0.31 * h, `yaslama ${v}: alt ${b[1]}`);
    assert.ok(b[3] >= y1 - 1e-9 && b[3] <= y1 + 0.31 * h, `yaslama ${v}: üst ${b[3]}`);
    doc.deleteIds('sil', [id]);
  }
  const [id] = doc.addEntities('yazı', [make(3)]);
  const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  assert.deepEqual(polySelect(doc, rect(52, 41, 56, 44), 'crossing'), [id]);
  assert.deepEqual(polySelect(doc, rect(49, 36, 200, 53), 'window'), [id]);
  assert.deepEqual(polySelect(doc, rect(52, 53, 56, 58), 'crossing'), []);
});
