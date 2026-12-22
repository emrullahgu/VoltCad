// Parça başına polyline genişliği (PLINE Genişlik) DXF ve DWG kaydında korunur
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import * as M from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { polyWidths } from '../src/dxf/polywidth.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';

const lib = await M.LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const quiet = (f) => { const l = console.log; console.log = () => {}; try { return f(); } finally { console.log = l; } };
const buf = (t) => { const b = typeof t === 'string' ? new TextEncoder().encode(t) : t; return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const reopen = (data, name) => quiet(() => { const d = new CadDocument(); d.load(parseDrawing(lib, M, name, buf(data)), name); return [...d.items.values()].map((i) => i.e).find((e) => /^(LW)?POLYLINE/.test(e.type)); });
const ws = (e) => e.vertices.map((v) => [v.startWidth || 0, v.endWidth || 0]);
const WANT = [[0, 6], [2, 3], [0, 0]];
const make = (extra = {}) => { const d = new CadDocument(); d.addEntities('x', [{ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 0, constantWidth: 0, vertices: [{ x: 0, y: 0, bulge: 0, startWidth: 0, endWidth: 6 }, { x: 10, y: 0, bulge: 0.5, startWidth: 2, endWidth: 3 }, { x: 20, y: 0, bulge: 0 }], ...extra }]); return d; };

test('DXF 2004 ve R12: değişken genişlik ve yay kaydet-aç sonrası aynı', () => {
  for (const [name, text] of [['2004', writeDxf2004(make())], ['r12', writeDxf(make())]]) {
    const e = reopen(text, 'a.dxf');
    assert.deepEqual(ws(e), WANT, name); assert.equal(e.vertices[1].bulge, 0.5, name);
  }
});

test('DWG (R2000) yazımı değişken genişliği taşır', () => {
  const r = quiet(() => writeDwgFromDxf(writeDxf2004(make(), DWG_DXF_OPTS), { lib }));
  assert.deepEqual(ws(reopen(r.bytes, 'a.dwg')), WANT);
});

test('öncelik: sabit genişlik > parça > POLYLINE varsayılanı; genişliksizde grup yazılmaz', () => {
  const v = [{ x: 0, y: 0 }, { x: 1, y: 0 }];
  assert.deepEqual(polyWidths({ constantWidth: 2 }, [{ startWidth: 1, endWidth: 1 }]), { constant: 2, per: null });
  assert.deepEqual(polyWidths({ startWidth: 3, endWidth: 3 }, v), { constant: 3, per: null });
  assert.deepEqual(polyWidths({ startWidth: 1, endWidth: 3 }, v), { constant: 0, per: [[1, 3], [1, 3]] });
  assert.deepEqual(polyWidths({}, v), { constant: 0, per: null });
  assert.equal(reopen(writeDxf2004(make({ constantWidth: 2 })), 'a.dxf').constantWidth, 2);
});
