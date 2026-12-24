// Birleşme noktaları, dosya okuma / yazma: iki ayrı dalın aynı okuma ve yazma zincirine girdiği yerler
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { explodeEntity } from '../src/modify.js';
import { tess, I } from '../src/geometry.js';
import { wcsPoint } from '../src/ocs.js';
import { stretchEntity } from '../src/stretch.js';
import { CadDocument, transformEntity } from '../src/document.js';

const env = await createEnv();
const quiet = (f) => { const l = console.log, w = console.warn; console.log = console.warn = () => {}; try { return f(); } finally { console.log = l; console.warn = w; } };
const open = (b) => quiet(() => openDocument(env, 'k.dxf', b)).doc;
const AD = 'ŞİĞ ışğ', B1254 = { Ş: 0xDE, İ: 0xDD, Ğ: 0xD0, ı: 0xFD, ş: 0xFE, ğ: 0xF0 };

test('kod sayfası dosyaya özgüdür: önce açılan dosyanın çözücüsü sonrakine sızmaz (sağlamlaştırılmış okuyucu)', () => {
  const t = fs.readFileSync(new URL('../samples/test3d.dxf', import.meta.url), 'latin1').replace(/(\$ACADVER\s+1\s+)AC\d+/, '$1AC1015').replaceAll('KOLON', AD);
  const enc = (cp, s) => Uint8Array.from([...s.replace(/(\$DWGCODEPAGE\s+3\s+)\S+/, `$1${cp}`)].map((c) => B1254[c] ?? c.charCodeAt(0)));
  const tr = enc('ANSI_1254', t), lat = enc('ANSI_1252', t.replaceAll(AD, 'Ýa'));
  for (let k = 0; k < 2; k++) {
    assert.ok([...open(tr).layers.values()].some((l) => l.name === AD), '1254');
    assert.ok([...open(lat).layers.values()].some((l) => l.name === 'Ýa'), '1252');
  }
});

test('R2010 UTF-8 DXF: Türkçe ad + 4096 bayttan uzun yazı + tanınmayan tür birlikte okunur ve geri yazılır', () => {
  const P = (x, y) => ({ x, y, z: 0 }), uzun = 'Ş'.repeat(3000), d = new CadDocument();
  d.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(5, 0) }, { type: 'TEXT', layer: '0', startPoint: P(0, 0), textHeight: 1, text: uzun }, { type: 'LINE', layer: '0', startPoint: P(0, 9), endPoint: P(5, 9) }]);
  const s = writeDxf2004(d, { version: 'AC1024' }), i = s.indexOf('LINE\r\n', s.indexOf('ENTITIES')), k = s.lastIndexOf('  0\r\n', i) < 0 ? s.lastIndexOf('0\r\n', i) : s.lastIndexOf('  0\r\n', i);
  const own = /\r\n *330\r\n([0-9A-F]+)/.exec(s.slice(i))[1];
  const t = s.slice(0, k) + `  0\r\nVC_BILINMEZ\r\n  5\r\nFFA1\r\n330\r\n${own}\r\n100\r\nAcDbEntity\r\n  8\r\n0\r\n100\r\nVcBilinmez\r\n  1\r\nğüş\r\n` + s.slice(k);
  const b = open(new TextEncoder().encode(t)), of = (d2, ty) => [...d2.items.values()].filter((x) => x.e.type === ty);
  assert.equal(of(b, 'LINE').length, 2); assert.equal(of(b, 'TEXT')[0].e.text, uzun);
  const c = writeDxf2004(b); assert.match(c, /VC_BILINMEZ/); assert.ok(c.includes('ğüş'));
  assert.equal(of(open(new TextEncoder().encode(c)), 'TEXT')[0].e.text, uzun);
});

test('eğik düzlemdeki nesne taşınınca normali korunur, −Z nesnesi doğru yöne gider', () => {
  const n = { x: 0, y: -1, z: 0 }, c = (extrusionDirection) => ({ type: 'CIRCLE', center: { x: 1, y: 2, z: 3 }, radius: 1, extrusionDirection });
  const a = c(n), b = c({ x: 0, y: 0, z: -1 });
  transformEntity(a, [1, 0, 0, 1, 10, 0]); transformEntity(b, [1, 0, 0, 1, 10, 0]);
  assert.ok(Math.abs(a.extrusionDirection.y + 1) < 1e-9 && Math.abs(a.radius - 1) < 1e-9);
  const w = wcsPoint(b, b.center); assert.ok(Math.hypot(w.x - 9, w.y - 2) < 1e-9, JSON.stringify(b)); // dünya x = −1 + 10 (kayıt OCS ya da WCS olabilir)
});

test('kotlu blok içindeki eğik nesne: parçalanınca çizildiği yerde kalır, Z kotu eklenir (dosya-uyum + uc-boyut)', () => {
  const d = new CadDocument(), N = { x: 0.6, y: 0, z: 0.8 };
  for (const x of [{ type: 'CIRCLE', layer: '0', center: { x: 3, y: 1, z: 2 }, radius: 4, extrusionDirection: N }, { type: 'LWPOLYLINE', layer: '0', flag: 1, elevation: 2, vertices: [{ x: 3, y: 1 }, { x: 9, y: 1 }, { x: 9, y: 5 }], extrusionDirection: N }]) {
    d.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0, z: 0 }, entities: [x] });
    const ins = { type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 100, y: 7, z: 50 } }, [q] = explodeEntity(d, ins);
    const pts = (e) => { const o = []; tess(e, { m: I, layer: null, color: null, depth: 0, blocks: d.blocks, styles: new Map() }, o); return o.flatMap((p) => p.pts); };
    const a = pts(q), b = pts(ins); assert.equal(a.length, b.length); a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `${x.type} ${v} ≠ ${b[i]}`));
    const W = (e) => wcsPoint(e, e.center || { ...e.vertices[0], z: e.elevation });
    assert.ok(Math.abs(W(q).z - W(x).z - 50) < 1e-6);
  }
});

test('STRETCH eğik düzlemde: yalnız çizildiği yeri pencerede olan köşe kayar ve imleci izler', () => {
  const e = { type: 'LWPOLYLINE', layer: '0', vertices: [{ x: 100, y: 0 }, { x: 110, y: 0 }], extrusionDirection: { x: 0.6, y: 0, z: 0.8 } }; // çizim: (0,100) (0,110)
  stretchEntity(e, [-1, 109, 1, 111], 8, 5);
  assert.deepEqual([e.vertices[0].x, e.vertices[0].y], [100, 0]);
  const p = wcsPoint(e, e.vertices[1]); assert.ok(Math.hypot(p.x - 8, p.y - 115) < 1e-9, JSON.stringify(p));
});
