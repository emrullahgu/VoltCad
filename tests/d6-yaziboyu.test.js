// Yazı boyu, dosya yazısı ve küçük arayüz düzeltmeleri: R2007+ DXF'te MULTILEADER yazısı, TEXTSIZE, plana konan notların boyu…
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { CadDocument } from '../src/document.js';
import { parseDrawing } from '../src/parsecore.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/annot.js';
import { buildMLeader, normalizeStyle } from '../src/mleader.js';

let libP; const lib = () => (libP ||= LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url))));
const read = async (bytes, name = 'x.dxf', o = {}) => parseDrawing(await lib(), { Dwg_File_Type, Dwg_Object_Type }, name, new Uint8Array(bytes).slice().buffer, o);
const LINE = (a, b) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a[0], y: a[1], z: 0 }, endPoint: { x: b[0], y: b[1], z: 0 } });

test('R2007+ DXF: MULTILEADER yazısı doğru ve her okumada aynı', async () => {
  const doc = new CadDocument(), T = ['xx\\P\\pxt1;xx', 'ŞALT ığ', 'ABC', 'uzun açıklama '.repeat(40).trim()];
  doc.addEntities('m', T.map((text, i) => buildMLeader({ leaders: [[[0, i * 100], [40, i * 100 + 10]]], landing: [100, i * 100 + 80], text, style: normalizeStyle({ h: 10 }), props: { layer: '0', colorIndex: 256 } })));
  const s0 = writeDxf2004(doc), s = s0.replace(/\\U\+([0-9A-F]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
  for (const v of ['AC1018', 'AC1021', 'AC1032']) {
    const b = new TextEncoder().encode(v === 'AC1018' ? s0 : s.replace('AC1018', v).replace(/ANSI_125\d/, 'ANSI_1254')); // kendi XDATA'mız değil, okuyucunun verdiği yazı sınanır
    for (let i = 0; i < 3; i++) {
      const db = await read(b);
      assert.deepEqual(db.entities.filter((e) => /^MULTILEADER$/.test(e.type)).map((e) => e.textContent), T, `${v} okuma ${i + 1}`);
    }
  }
});
