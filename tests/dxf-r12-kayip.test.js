// DXF R12 kaydı: R12'nin taşıyabildiği yazılır (kullanılmayan blok tanımı), taşıyamadığı kaydetmeden önce adıyla söylenir
// (çizim birimi, yazdırılmayan katman, çizgi kalınlığı, grup). Öncesinde hepsi sessizce kayboluyordu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { writeDxf } from '../src/dxfwriter.js';
import { CadDocument } from '../src/document.js';
import { r12Report, lossLines } from '../src/savefmt.js';
import { r12Units } from '../src/dxf/r12tables.js';
import { drawingKind } from '../src/drawingkind.js';

const env = await createEnv();
const bytes = (t) => new TextEncoder().encode(t);
const open = (t) => openDocument(env, 'k.dxf', bytes(t)).doc;
const P = (x, y) => ({ x, y, z: 0 });
const line = (o) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(0, 0), endPoint: P(10, 0), ...o });
const mk = (...e) => { const d = new CadDocument(); d.addEntities('x', e.length ? e : [line()]); return d; };
const lost = (d) => lossLines(r12Report(d)).lost;

test('çizim birimi: açıklama satırıyla VoltCAD\'e geri döner, kaybı kaydetmeden önce söylenir', () => {
  for (const u of [1, 4, 6]) {
    const d = mk(); d.units = u; const t = writeDxf(d);
    assert.equal(open(t).units, u);
    assert.ok(t.startsWith(`999\r\nVOLTCAD INSUNITS=${u}\r\n  0\r\nSECTION\r\n  2\r\nHEADER\r\n`));
    assert.ok(!t.includes('$INSUNITS')); // AC1009'da geçersiz başlık değişkeni: AutoCAD dosyayı reddedebilir
    assert.equal(drawingKind(bytes(t), 'k.dxf'), 'dxf');
  }
  const d = mk(); d.units = 6; assert.match(lost(d).join('\n'), /birimi yoktur \(m\)/);
  d.units = 0; assert.deepEqual(lost(d), []); assert.ok(writeDxf(d).startsWith('  0\r\nSECTION')); assert.equal(open(writeDxf(d)).units, 0);
  assert.equal(r12Units('999\nVOLTCAD INSUNITS=99\n0\nSECTION\n'), null); assert.equal(r12Units('0\nSECTION\n'), null);
});

test('eklemesi olmayan blok tanımı ve içindeki blok yazılır; anonim ve dış referans parçası yazılmaz', () => {
  const d = mk();
  d.blocks.set('IC', { name: 'IC', basePoint: P(0, 0), entities: [line({ lineType: 'DASHED' })] });
  d.blocks.set('Yedek', { name: 'Yedek', basePoint: P(1, 2), entities: [{ type: 'INSERT', layer: '0', colorIndex: 256, name: 'IC', insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0 }, line()] });
  d.blocks.set('*U7', { name: '*U7', basePoint: P(0, 0), entities: [line()] });
  d.blocks.set('REF|A', { name: 'REF|A', basePoint: P(0, 0), entities: [line()], _xdep: true });
  const n = open(writeDxf(d));
  assert.deepEqual([...n.blocks.keys()].filter((k) => !/_SPACE$/i.test(k)).sort(), ['IC', 'Yedek']);
  assert.equal(n.blocks.get('Yedek').entities.length, 2);
  assert.deepEqual([n.blocks.get('Yedek').basePoint.x, n.blocks.get('Yedek').basePoint.y], [1, 2]);
  assert.equal(n.items.size, 1);
});

test('yazdırılmayan katman, çizgi kalınlığı ve gruplar kayıp raporunda adıyla geçer', () => {
  const d = mk(line(), line({ lineweight: 15 })); d.units = 0;
  assert.equal(lost(d).length, 1); // nesnenin kalınlığı
  d.addLayer('K1', '#ff0000'); Object.assign(d.layers.get('K1'), { plot: false, lw: 50 });
  const ids = [...d.items.keys()];
  d.groups.set('PANO', { name: 'Pano', desc: '', selectable: true, ids });
  d.groups.set('BOS', { name: 'Bos', desc: '', selectable: true, ids: [999999] });
  const L = lost(d).join('\n');
  assert.match(L, /yazdırılır: K1$/m); assert.match(L, /kalınlıkları yazılmaz: 1 katman, 1 nesne/); assert.match(L, /grupları yazılmaz: Pano$/m);
});

test('gerçek renk (siyah katman dahil) ve saydamlık R12 kayıp raporunda sayılır; indeks renkte satır yok', () => {
  const d = mk(line(), line({ colorIndex: 3 }), line({ colorIndex: 257, color: 0x123456 }), line({ transparency: 0x02000000 | 127 })); d.units = 0;
  d.addLayer('A', '#ff0000'); d.addLayer('S', '#000000'); d.addLayer('G', '#123456'); d.layers.get('A').transparency = 40;
  const L = lost(d).join('\n');
  assert.match(L, /renk indeksi yazılır: 2 katman, 1 nesne/); assert.match(L, /Saydamlık yazılmaz: 2 /);
  const e = mk(line({ colorIndex: 3 }), line({ transparency: 0x020000ff })); e.units = 0; e.addLayer('A', '#ff0000'); assert.deepEqual(lost(e), []);
});
