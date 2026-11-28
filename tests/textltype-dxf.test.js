// STYLE / LTYPE (gömülü yazı-şekil) / PSLTSCALE: libredwg ayrıştırma, tamamlayıcı okuma ve DXF 2004 gidiş-dönüş (+ ezdxf denetimi)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { enrichTables } from '../src/textltype.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';

const D2R = Math.PI / 180;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);
let ez = true; try { execFileSync('python3', ['-c', 'import ezdxf']); } catch { ez = false; }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-textltype-'));
const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');

/** parser.worker.js ile aynı yol: convert + enrichTables + belgeye yükleme */
function loadDxf(text, name = 'x.dxf') {
  const buf = Buffer.from(text, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'libredwg okuyamadı');
  const db = lib.convert(ptr);
  enrichTables(lib, ptr, db, Dwg_Object_Type);
  lib.dwg_free(ptr);
  normalizeLibredwg(db);
  const doc = new CadDocument();
  doc.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, styles: db.tables.STYLE.entries,
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: db.entities,
    layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })) }, name);
  return doc;
}

test('ezdxf ile üretilen DXF: STYLE (sabit yükseklik, genişlik, eğiklik), GAS/HW gömülü yazı ve stil başvurusu, PSLTSCALE', { skip: !ez && 'ezdxf yok' }, () => {
  const f = path.join(tmp, 'ez.dxf');
  const py = `import ezdxf
d = ezdxf.new('R2018', setup=False)
d.header['$PSLTSCALE'] = 0
d.styles.new('ROMANS', dxfattribs={'font': 'romans.shx', 'width': 0.8, 'oblique': 15.0})
d.styles.new('SABIT', dxfattribs={'font': 'simplex.shx', 'height': 5.0})
d.styles.new('ISO', dxfattribs={'font': 'isocp.shx'})
d.linetypes.add('GAS_LINE', pattern='A,.5,-.2,["GAS",STANDARD,S=.1,R=0.0,X=-0.1,Y=-.05],-.25', description='Gas', length=0.95)
d.linetypes.add('HOT_WATER_SUPPLY', pattern='A,.5,-.2,["HW",ISO,S=.1,R=0.0,X=-0.1,Y=-.05],-.2', description='HW', length=0.9)
m = d.modelspace()
m.add_line((0, 0), (10, 0), dxfattribs={'linetype': 'GAS_LINE', 'ltscale': 2.0})
m.add_line((0, 5), (10, 5), dxfattribs={'linetype': 'HOT_WATER_SUPPLY'})
m.add_text('T', dxfattribs={'style': 'ROMANS', 'height': 2, 'width': 0.8, 'oblique': 15, 'insert': (0, 10)})
m.add_mtext('M', dxfattribs={'style': 'ROMANS', 'char_height': 2, 'insert': (0, 20)})
b = d.blocks.new('ETIKET')
b.add_circle((0, 0), 5)
b.add_attdef('NO', (6, 0), dxfattribs={'height': 3, 'style': 'ROMANS', 'width': 0.8, 'oblique': 15})
m.add_blockref('ETIKET', (50, 0)).add_auto_attribs({'NO': 'P-12'})
d.saveas(r'${f}')`;
  execFileSync('python3', ['-c', py]);
  const doc = loadDxf(fs.readFileSync(f, 'latin1'));
  assert.equal(doc.psltscale, 0);
  const R = doc.textStyles.get('ROMANS');
  assert.equal(R.font, 'romans.shx'); near(R.widthFactor, 0.8); near(R.obliqueAngle, 15 * D2R);
  assert.equal(doc.textStyles.get('SABIT').fixedHeight, 5); // libredwg-web dönüştürücüsü 0 verir; enrichTables text_size'dan tamamlar
  const gas = doc.ltypes.get('GAS_LINE'), hw = doc.ltypes.get('HOT_WATER_SUPPLY');
  assert.deepEqual(gas.pattern, [0.5, -0.2, -0.25]);
  assert.deepEqual({ ...gas.elems[1] }, { len: -0.2, flag: 2, shape: 0, s: 0.1, r: 0, x: -0.1, y: -0.05, style: 'Standard', text: 'GAS' });
  assert.equal(hw.elems[1].style, 'ISO'); // 340 başvurusu → stil adı
  const items = [...doc.items.values()];
  const line = items.find((it) => it.e.type === 'LINE' && it.e.lineType === 'GAS_LINE');
  assert.equal(line.e.lineTypeScale, 2);
  assert.equal(line.prims[0].lts, 2);
  const tx = items.find((it) => it.e.type === 'TEXT').prims[0], mt = items.find((it) => it.e.type === 'MTEXT').prims[0];
  near(tx.wf, 0.8); near(tx.obl, 15 * D2R); near(mt.wf, 0.8); near(mt.obl, 15 * D2R);
  // öznitelik: yalnız INSERT.attribs içinde (libredwg'nin ayrı ATTRIB kopyası atılır), bir kez çizilir; DXF gidiş-dönüşünde çoğalmaz
  const ins = items.find((it) => it.e.type === 'INSERT');
  assert.equal(items.filter((it) => it.e.type === 'ATTRIB').length, 0);
  assert.equal(ins.e.attribs.length, 1);
  const ap = ins.prims.filter((p) => p.t === 'text' && p.str === 'P-12');
  assert.equal(ap.length, 1); near(ap[0].wf, 0.8); near(ap[0].obl, 15 * D2R);
  const d2 = loadDxf(writeDxf2004(doc), 'rt2.dxf');
  const its2 = [...d2.items.values()];
  assert.equal(its2.filter((it) => it.e.type === 'ATTRIB' || (it.e.type === 'TEXT' && it.e.text === 'P-12')).length, 0);
  const a2 = its2.find((it) => it.e.type === 'INSERT').e.attribs;
  assert.equal(a2.length, 1); assert.equal(a2[0].text.styleName, 'ROMANS'); near(a2[0].text.obliqueAngle, 15 * D2R, 1e-12);
});

test('DXF 2004 gidiş-dönüş: STYLE kayıtları, LTYPE öğeleri (yazı + şekil), TEXT 51, MTEXT 7, $PSLTSCALE', () => {
  const doc = new CadDocument(); doc.units = 4; doc.ltscale = 10; doc.psltscale = 0;
  doc.load({ header: { INSUNITS: 4, LTSCALE: 10, PSLTSCALE: 0 }, layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [],
    styles: [
      { name: 'Standard', font: 'romans.shx', widthFactor: 1, obliqueAngle: 0, fixedTextHeight: 0 },
      { name: 'ROMANS', font: 'romans.shx', widthFactor: 0.8, obliqueAngle: 15 * D2R, fixedTextHeight: 0 },
      { name: 'SABIT', font: 'simplex.shx', widthFactor: 1, obliqueAngle: 0, fixedTextHeight: 6 },
      { name: 'SEKIL', font: 'ltypeshp.shx', widthFactor: 1, obliqueAngle: 0, standardFlag: 1 },
    ],
    ltypes: [
      { name: 'GAS_LINE', description: 'Gas line ----GAS----', pattern: [{ elementLength: 0.5 }, { elementLength: -0.2, elementTypeFlag: 2, scale: 0.1, rotation: 0, offsetX: -0.1, offsetY: -0.05, text: 'GAS', styleName: 'ROMANS' }, { elementLength: -0.25 }] },
      { name: 'ABSROT', description: 'mutlak', pattern: [{ elementLength: 1 }, { elementLength: -0.5, elementTypeFlag: 3, scale: 0.2, rotation: Math.PI / 6, offsetX: 0, offsetY: 0, text: 'A' }] },
      { name: 'KUTU', description: 'şekilli', pattern: [{ elementLength: 0.25 }, { elementLength: -0.1, elementTypeFlag: 4, shapeNumber: 132, scale: 0.1, offsetX: -0.1, styleName: 'SEKIL' }, { elementLength: -0.1 }] },
      { name: 'SEKILSIZ', description: 'stili bilinmeyen şekil', pattern: [{ elementLength: 0.25 }, { elementLength: -0.1, elementTypeFlag: 4, shapeNumber: 7, scale: 0.1 }] },
    ] }, 'kaynak.dxf');
  doc.psltscale = 0;
  doc.addEntities('e', [
    { type: 'LINE', layer: '0', lineType: 'GAS_LINE', lineTypeScale: 2, startPoint: { x: 0, y: 0 }, endPoint: { x: 100, y: 0 } },
    { type: 'LINE', layer: '0', lineType: 'ABSROT', startPoint: { x: 0, y: 5 }, endPoint: { x: 100, y: 5 } },
    { type: 'LINE', layer: '0', lineType: 'KUTU', startPoint: { x: 0, y: 10 }, endPoint: { x: 100, y: 10 } },
    { type: 'LINE', layer: '0', lineType: 'SEKILSIZ', startPoint: { x: 0, y: 15 }, endPoint: { x: 100, y: 15 } },
    { type: 'TEXT', layer: '0', text: 'EĞİK', styleName: 'ROMANS', startPoint: { x: 0, y: 20 }, textHeight: 3, rotation: 0, xScale: 0.8, obliqueAngle: 15 * D2R },
    { type: 'MTEXT', layer: '0', text: 'ÇOK SATIR', styleName: 'ROMANS', insertionPoint: { x: 0, y: 30, z: 0 }, textHeight: 3, attachmentPoint: 1 },
    { type: 'TEXT', layer: '0', text: 'şekil stili yazıya verilmez', styleName: 'SEKIL', startPoint: { x: 0, y: 40 }, textHeight: 3, rotation: 0 },
  ]);
  const dxf = writeDxf2004(doc);
  const f = path.join(tmp, 'rt.dxf');
  fs.writeFileSync(f, dxf);
  const d2 = loadDxf(dxf, 'rt.dxf');
  assert.equal(d2.psltscale, 0);
  assert.equal(d2.ltscale, 10);
  assert.equal(d2.textStyles.get('STANDARD').font, 'romans.shx'); // şablondaki Standard belgeye göre güncellenir
  near(d2.textStyles.get('ROMANS').widthFactor, 0.8); near(d2.textStyles.get('ROMANS').obliqueAngle, 15 * D2R);
  assert.equal(d2.textStyles.get('SABIT').fixedHeight, 6);
  assert.equal(d2.textStyles.get('SEKIL').shape, true);
  const gas = d2.ltypes.get('GAS_LINE');
  assert.equal(gas.desc, 'Gas line ----GAS----');
  assert.deepEqual({ ...gas.elems[1] }, { len: -0.2, flag: 2, shape: 0, s: 0.1, r: 0, x: -0.1, y: -0.05, style: 'ROMANS', text: 'GAS' });
  const ab = d2.ltypes.get('ABSROT').elems[1];
  assert.equal(ab.flag, 3); near(ab.r, Math.PI / 6); assert.equal(ab.style, 'Standard'); // stilsiz yazı → Standard
  const k = d2.ltypes.get('KUTU').elems[1];
  assert.equal(k.flag, 4); assert.equal(k.shape, 132); assert.equal(k.style, 'SEKIL');
  assert.equal(d2.ltypes.get('SEKILSIZ').elems, undefined); // şekil dosyası bilinmeyen şekil: düz boşluk
  const ents = [...d2.items.values()].map((it) => it.e);
  assert.equal(ents.find((e) => e.lineType === 'GAS_LINE').lineTypeScale, 2);
  const t = ents.find((e) => e.type === 'TEXT' && e.text === 'EĞİK');
  assert.equal(t.styleName, 'ROMANS'); near(t.obliqueAngle, 15 * D2R, 1e-12); near(t.xScale, 0.8);
  assert.equal(ents.find((e) => e.type === 'MTEXT').styleName, 'ROMANS');
  assert.equal(ents.find((e) => e.type === 'TEXT' && /şekil/.test(e.text)).styleName, 'Standard');

  if (!ez) return;
  const py = `import json, sys
from ezdxf import recover
d, a = recover.readfile(sys.argv[1])
lt = d.linetypes.get('GAS_LINE')
tags = [(t.code, t.value) for t in lt.pattern_tags.tags]
h340 = [v for c, v in tags if c == 340]
print(json.dumps({"err": [x.message for x in a.errors], "fix": len(a.fixes), "ps": d.header.get('$PSLTSCALE'),
  "styles": {s.dxf.name: [s.dxf.font, round(s.dxf.width, 6), round(s.dxf.oblique, 6), s.dxf.height, s.dxf.flags] for s in d.styles},
  "ref": [d.entitydb[h].dxftype() + ':' + d.entitydb[h].dxf.name for h in h340], "txt": [v for c, v in tags if c == 9],
  "rot": [v for c, v in d.linetypes.get('ABSROT').pattern_tags.tags if c == 50],
  "shape": [(c, v) for c, v in d.linetypes.get('KUTU').pattern_tags.tags if c in (74, 75)],
  "text": [[e.dxf.style, round(e.dxf.oblique, 6), e.dxf.width] for e in d.modelspace().query('TEXT')]}))`;
  const r = JSON.parse(execFileSync('python3', ['-c', py, f]).toString());
  assert.deepEqual(r.err, []);
  assert.equal(r.ps, 0);
  assert.deepEqual(r.styles.ROMANS, ['romans.shx', 0.8, 15, 0, 0]);
  assert.deepEqual(r.styles.SABIT, ['simplex.shx', 1, 0, 6, 0]);
  assert.equal(r.styles.SEKIL[4] & 1, 1);
  assert.deepEqual(r.ref, ['STYLE:ROMANS']);
  assert.deepEqual(r.txt, ['GAS']);
  assert.deepEqual(r.rot, [30]); // π/6 rad → DXF'te 30 derece (bkz. docs: birim çelişkisi)
  assert.deepEqual(r.shape, [[74, 0], [74, 4], [75, 132], [74, 0]]);
  assert.deepEqual(r.text[0], ['ROMANS', 15, 0.8]);
});
