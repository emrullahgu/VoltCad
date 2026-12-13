import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr, getAttr, collectCircuits, routePoints, polyLength, syncPanel, LINYE_LAYER } from '../src/electrical.js';
import { newPanel } from '../src/panel.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { ezdxfPython, tmpFile } from './_env.js';

const ins = (name, x, y) => ({ type: 'INSERT', layer: 'E-PRIZ', name, insertionPoint: { x, y, z: 0 }, xScale: 300, yScale: 300, zScale: 1, rotation: 0 });

test('öznitelik: ATTDEF eklenir, ATTRIB ekleme dönüşümüyle oluşur', () => {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI'); ensureAttdefs(doc, 'VC_PRIZ_TOPRAKLI');
  const e = ins('VC_PRIZ_TOPRAKLI', 1000, 2000);
  setAttr(doc, e, 'DEVRE', '3'); setAttr(doc, e, 'PANO', 'TP-1');
  assert.equal(getAttr(e, 'DEVRE'), '3');
  const a = e.attribs.find((x) => x.tag === 'DEVRE');
  assert.ok(Math.abs(a.startPoint.x - (1000 + 0.45 * 300)) < 1e-9 && Math.abs(a.textHeight - 0.28 * 300) < 1e-9);
  assert.equal(e.attribs.find((x) => x.tag === 'PANO').flags, 1);
});

test('güzergâh: en yakın komşu + dik açılı', () => {
  const r = routePoints([0, 0], [[100, 50], [10, 10]], true);
  assert.deepEqual(r, [[0, 0], [10, 0], [10, 10], [100, 10], [100, 50]]);
  assert.equal(polyLength(r), 10 + 10 + 90 + 40);
});

test('çizimden pano cetveline aktarım + DXF öznitelikleri', () => {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI'); ensureAttdefs(doc, 'VC_PRIZ_TOPRAKLI');
  const es = [ins('VC_PRIZ_TOPRAKLI', 0, 0), ins('VC_PRIZ_TOPRAKLI', 3000, 0), ins('VC_PRIZ_TOPRAKLI', 3000, 4000)];
  for (const e of es) { setAttr(doc, e, 'PANO', 'TP-1'); setAttr(doc, e, 'DEVRE', '7'); setAttr(doc, e, 'GUC', '300'); }
  doc.addEntities('x', es);
  doc.addEntities('r', [{ type: 'LWPOLYLINE', layer: LINYE_LAYER, flag: 0, _circuit: 'TP-1/7', vertices: [{ x: -1000, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 4000 }] }]);
  const { circuits } = collectCircuits(doc);
  assert.equal(circuits.get('TP-1/7').W, 900);
  const pn = newPanel(); pn.name = 'TP-1';
  const r = syncPanel(pn, doc, 0.001, { extraPct: 10, vertical: 3 });
  assert.deepEqual(r.added, ['7']);
  const row = pn.circuits.find((c) => c.no === '7');
  assert.equal(row.P, 0.9);
  assert.equal(row.L, +(8 * 1.1 + 3).toFixed(1)); // 8 m güzergâh
  assert.equal(row.desc, '3 topraklı priz');
  row.desc = 'Salon prizleri';
  syncPanel(pn, doc, 0.001);
  assert.equal(row.desc, 'Salon prizleri', 'elle girilen açıklama korunur');
  const dxf = writeDxf2004(doc);
  assert.ok(/AcDbAttribute\r\n {2}2\r\nDEVRE/.test(dxf) || dxf.includes('DEVRE'));
  assert.ok(dxf.includes('AcDbAttributeDefinition'));
  // bağımsız denetim (ezdxf): öznitelikler geri okunur
  const EZPY = ezdxfPython(); const ez = !!EZPY;
  if (ez) {
    const file = tmpFile('vc_el.dxf');
    fs.writeFileSync(file, dxf);
    const py = `import ezdxf,json,sys
from ezdxf import recover
d,a=recover.readfile(sys.argv[1])
ins=[e for e in d.modelspace().query('INSERT')]
print(json.dumps({"err":[x.message for x in a.errors],"att":[{t.dxf.tag:t.dxf.text for t in e.attribs} for e in ins]}))`;
    const r = JSON.parse(execFileSync(EZPY, ['-c', py, file]).toString());
    assert.deepEqual(r.err, []);
    assert.deepEqual(r.att[0], { PANO: 'TP-1', DEVRE: '7', GUC: '300' });
  }
});

test('DXF gidiş-dönüş: öznitelikler ve etiketten güzergâh ilişkisi korunur', async () => {
  const { LibreDwg, Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const { normalizeLibredwg } = await import('../src/normalize.js');
  const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI'); ensureAttdefs(doc, 'VC_PRIZ_TOPRAKLI');
  const es = [ins('VC_PRIZ_TOPRAKLI', 0, 0), ins('VC_PRIZ_TOPRAKLI', 3000, 0)];
  for (const e of es) { setAttr(doc, e, 'PANO', 'TP-1'); setAttr(doc, e, 'DEVRE', '7'); setAttr(doc, e, 'GUC', '300'); }
  doc.addEntities('x', es);
  doc.addLayer(LINYE_LAYER, '#ff5050');
  doc.addEntities('r', [{ type: 'LWPOLYLINE', layer: LINYE_LAYER, flag: 0, _circuit: 'TP-1/7', vertices: [{ x: -1000, y: 0 }, { x: 3000, y: 0 }] },
    { type: 'TEXT', layer: LINYE_LAYER, text: 'TP-1/7  NYM 3x2,5', startPoint: { x: 1000, y: 50 }, endPoint: { x: 1000, y: 50 }, textHeight: 100, rotation: 0, halign: 1, valign: 0 }]);
  const buf = Buffer.from(writeDxf2004(doc));
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const back = new CadDocument();
  back.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities }, 'y');
  const c = collectCircuits(back).circuits.get('TP-1/7');
  assert.ok(c, 'devre geri okundu');
  assert.equal(c.W, 600);
  const pn = newPanel(); pn.name = 'TP-1';
  syncPanel(pn, back, 0.001);
  assert.equal(pn.circuits.find((x) => x.no === '7').L, 4);
});
