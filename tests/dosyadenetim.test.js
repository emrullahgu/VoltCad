// Dosya yazımının bağımsız denetimi: silinen / adı değişen paftadaki yay uzunluğu ölçüsü, eklemesi de olan ölçü bloğu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { translate } from '../src/geometry.js';
import { renameLayout, deleteLayout } from '../src/layout/list.js';

const env = await createEnv();
const open = (t) => openDocument(env, 'a.dxf', new TextEncoder().encode(t)).doc;
const P = (x, y) => ({ x, y, z: 0 });
const yay = (x, k = 1) => ({ type: 'DIMENSION', _native: true, _kind: 'arclen', layer: '0', colorIndex: 256, text: '', centerPoint: P(x, 0), firstPoint: P(x + 1000 * k, 0), arcPoint: P(x, 1000 * k), textPoint: P(x + 900 * k, 900 * k), radius: 1000 * k, _dimTxt: 50, _dimAsz: 40 });
const arcs = (L) => L.filter((e) => e._kind === 'arclen').map((e) => e.centerPoint.x);
const model = (d) => [...d.items.values()].map((i) => i.e);
const sayfa = (d, n) => { const L = d.layouts.find((l) => l.name === n); return L ? arcs(L._doc ? model(L._doc) : L.entities) : null; };
const pafta = (name, tab, x) => ({ name, tab, min: P(0, 0), max: P(420, 297), viewports: [], entities: [yay(x, 0.1)] });

for (const version of ['AC1018', 'AC1032']) {
  const src = () => { const d = new CadDocument(); d.layouts = [pafta('Bir', 1, 10), pafta('İki', 2, 20)]; d.addEntities('x', [yay(5000)]); return writeDxf2004(d, { version }); };

  test(`${version}: adı değişen paftadaki yay uzunluğu ölçüsü paftasında kalır`, () => {
    const d = open(src());
    renameLayout(d, d.layouts[1], 'Üç');
    let q = open(writeDxf2004(d, { version }));
    q = open(writeDxf2004(q, { version }));
    assert.deepEqual([arcs(model(q)), sayfa(q, 'Bir'), sayfa(q, 'Üç')], [[5000], [10], [20]]);
  });

  test(`${version}: silinen paftanın yay uzunluğu ölçüsü modelde geri gelmez`, () => {
    for (const n of [0, 1]) {
      const d = open(src());
      deleteLayout(d, d.layouts[n]);
      const q = open(writeDxf2004(d, { version }));
      assert.deepEqual([arcs(model(q)), q.layouts.flatMap((l) => sayfa(q, l.name))], [[5000], [[20], [10]][n]]);
    }
  });

  test(`${version}: hem ölçünün hem eklemenin kullandığı *D bloğunun içeriği kayıtta çoğalmaz`, () => {
    const d = new CadDocument();
    const lin = (x) => ({ type: 'DIMENSION', _native: true, layer: '0', colorIndex: 256, dimensionType: 0, rotationAngle: 0, text: '', subDefinitionPoint1: P(x, 0), subDefinitionPoint2: P(x + 1000, 0), definitionPoint: P(x + 1000, 300), textPoint: P(x + 500, 300), _dimTxt: 50, _dimAsz: 40 });
    d.addEntities('x', [lin(0), lin(5000)]);
    let t = writeDxf2004(d, { version });
    const q0 = open(t), ref = model(q0).find((e) => e.type === 'DIMENSION'), n = q0.blocks.get(ref.name).entities.length;
    const own = /DIMENSION\r\n {2}5\r\n\w+\r\n330\r\n(\w+)/.exec(t)[1], at = t.indexOf('\r\nENTITIES\r\n') + 12; // ekleme ölçüden önce gelir
    t = t.slice(0, at) + ['  0', 'INSERT', '  5', 'F0001', '330', own, '100', 'AcDbEntity', '  8', '0', '100', 'AcDbBlockReference', '  2', ref.name, ' 10', '0.0', ' 20', '9000.0', ' 30', '0.0', ''].join('\r\n') + t.slice(at);
    for (let r = 0; r < 3; r++) {
      const q = open(t);
      q.transformIds('t', [[...q.items.values()].filter((i) => i.e.type === 'DIMENSION').at(-1).id], translate(0, 100));
      t = writeDxf2004(q, { version });
    }
    assert.equal(open(t).blocks.get(ref.name).entities.length, n);
  });
}
