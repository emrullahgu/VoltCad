// Yıldırımdan korunma: metraj (boq.js kancası) ve DXF 2004 yazımı (ezdxf recover/audit + libredwg geri okuma).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { projectBoq } from '../src/boq.js';
import { registerBoqSection } from '../src/ext-api.js';
import {
  ROD_BLOCK, DOWN_BLOCK, LAYERS, ensureLpsBlock, makeInsert, lpsBoq, planAnalysis, planEntities, sectionAnalysis, sectionEntities,
  meshAnalysis, meshEntities, equalPositions, getAttrText,
} from '../src/lightning.js';

/** Belge: 30 m × 20 m çatı (mm birimi), 4 köşe + 2 ara çubuk (h = 2 / 3 m), 10 m ağ iletkenleri, 7 iniş (L = 12 m) */
function sampleDoc() {
  const doc = new CadDocument();
  doc.units = 4; // mm
  ensureLpsBlock(doc, ROD_BLOCK); ensureLpsBlock(doc, DOWN_BLOCK);
  for (const L of Object.values(LAYERS)) doc.addLayer(L, '#ff0000');
  const roof = [[0, 0], [30000, 0], [30000, 20000], [0, 20000]];
  const ents = [{ type: 'LWPOLYLINE', layer: 'MIMARI', colorIndex: 256, flag: 1, constantWidth: 0, vertices: roof.map(([x, y]) => ({ x, y, bulge: 0 })) }];
  const rods = [[0, 0, 2], [30000, 0, 2], [30000, 20000, 2], [0, 20000, 2], [15000, 0, 3], [15000, 20000, 3]];
  for (const [x, y, h] of rods) ents.push(makeInsert(ROD_BLOCK, x, y, 500, LAYERS.rod, { YK_H: `h=${String(h).replace('.', ',')} m` }));
  // iletkenler: çevre (polyline) + 2 düşey + 1 yatay çizgi → 10 m gözler; toplam 100 + 2·20 + 30 = 170 m
  ents.push({ type: 'LWPOLYLINE', layer: LAYERS.cond, colorIndex: 256, flag: 1, constantWidth: 0, vertices: roof.map(([x, y]) => ({ x, y, bulge: 0 })) });
  for (const [a, b] of [[[10000, 0], [10000, 20000]], [[20000, 0], [20000, 20000]], [[0, 10000], [30000, 10000]]]) {
    ents.push({ type: 'LINE', layer: LAYERS.cond, colorIndex: 256, startPoint: { x: a[0], y: a[1], z: 0 }, endPoint: { x: b[0], y: b[1], z: 0 } });
  }
  const pos = equalPositions(roof, 7);
  pos.pts.forEach((p, i) => ents.push(makeInsert(DOWN_BLOCK, p.x, p.y, 500, LAYERS.down, { YK_NO: `İ${i + 1}`, YK_L: 'L=12 m' })));
  doc.addEntities('örnek', ents);
  return { doc, roof, rods };
}

test('metraj: çubuklar yüksekliğe göre, iletken boyu, iniş adedi ve boyu', () => {
  const { doc } = sampleDoc();
  const b = lpsBoq(doc, { toM: 0.001 });
  const get = (item) => b.rows.find((r) => r.item === item)?.qty;
  assert.equal(get('Yakalama çubuğu, h = 2 m'), 4);
  assert.equal(get('Yakalama çubuğu, h = 3 m'), 2);
  assert.equal(get('Yakalama iletkeni (YK-ILETKEN katmanı)'), 170); // 100 + 40 + 30 m
  assert.equal(get('İniş iletkeni'), 7);
  assert.equal(get('İniş iletkeni boyu'), 84); // 7 × 12 m
  assert.deepEqual(b.skipBlocks, [ROD_BLOCK, DOWN_BLOCK]);
});

test('metraj kancası: genel metrajda YK satırları, bloklar sembol sayımında yinelenmez', () => {
  const { doc } = sampleDoc();
  const before = projectBoq([], doc);
  assert.ok(before.rows.some((r) => r.item === ROD_BLOCK && r.qty === 6), 'kanca yokken genel blok sayımı');
  registerBoqSection((d) => lpsBoq(d, { toM: 0.001 }));
  const q = projectBoq([], doc);
  assert.ok(!q.rows.some((r) => r.item === ROD_BLOCK || r.item === DOWN_BLOCK));
  assert.equal(q.rows.find((r) => r.item === 'İniş iletkeni')?.qty, 7);
  assert.ok(q.rows.every((r) => r.grp && r.unit));
  assert.ok(q.notes.some((n) => n.startsWith('Yıldırımdan korunma')));
});

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const parse = (buf) => {
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
  const ptr = lib.dwg_read_data(ab, Dwg_File_Type.DXF);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  return { header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities };
};
let hasEzdxf = true;
try { execFileSync('python3', ['-c', 'import ezdxf']); } catch { hasEzdxf = false; }

test('DXF 2004: YK blokları/öznitelikleri, tarama (yay sınırlı), yaylar → ezdxf 0 hata, libredwg geri okuma', { skip: !hasEzdxf && 'ezdxf yok' }, () => {
  const { doc, roof, rods } = sampleDoc();
  const toM = 0.001;
  // yalnız köşe çubukları (h = 2 m): çatı ortası köşelere √(15² + 10²) = 18,03 m > r = √176 = 13,27 m → korunmayan bölge
  const plan = planAnalysis(roof, rods.slice(0, 4).map(([x, y, h]) => ({ x, y, h: h / toM })), 45 / toM);
  assert.ok(plan.area > 0);
  const sect = sectionAnalysis([{ a: [40000, 0], b: [40000, 10000] }, { a: [40000, 10000], b: [60000, 10000] }, { a: [60000, 10000], b: [60000, 0] }], 45 / toM);
  const mesh = meshAnalysis(roof, [[1000, 1000, 29000, 1000], [29000, 1000, 29000, 19000], [29000, 19000, 1000, 19000], [1000, 19000, 1000, 1000]], 10 / toM);
  doc.addEntities('analiz', [
    ...planEntities(plan, { toM, cls: 'III', th: 500 }),
    ...sectionEntities(sect, { toM, cls: 'III', th: 500 }),
    ...meshEntities(mesh, { toM, cls: 'II', th: 500 }),
  ]);
  const txt = writeDxf2004(doc);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vc-yk-')), 'lightning.dxf');
  fs.writeFileSync(file, txt, 'latin1');
  const py = `import ezdxf,sys,json
from ezdxf import recover
doc, auditor = recover.readfile(sys.argv[1])
msp = doc.modelspace()
c = {}
for e in msp: c[e.dxftype()] = c.get(e.dxftype(), 0) + 1
atts = []
for ins in msp.query("INSERT"):
    for a in ins.attribs: atts.append([ins.dxf.name, a.dxf.tag, a.dxf.text])
hb = [len(list(h.paths)) for h in msp.query("HATCH")]
blk = {b.name: [e.dxftype() for e in b] for b in doc.blocks if b.name.startswith("VC_YK")}
print(json.dumps({"errors": [str(x.message) for x in auditor.errors], "types": c, "atts": atts, "hatchPaths": hb, "blocks": blk,
  "layers": [l.dxf.name for l in doc.layers]}))`;
  const a = JSON.parse(execFileSync('python3', ['-c', py, file]).toString());
  assert.deepEqual(a.errors, []);
  assert.ok(a.types.INSERT === 13 && a.types.HATCH >= 3 && a.types.ARC >= 2 && a.types.CIRCLE >= 6 && a.types.MTEXT === 3, JSON.stringify(a.types));
  assert.ok(a.atts.some(([n, t, v]) => n === ROD_BLOCK && t === 'YK_H' && v === 'h=3 m'));
  assert.ok(a.atts.some(([n, t, v]) => n === DOWN_BLOCK && t === 'YK_NO' && v === 'İ7'));
  assert.ok(a.blocks[ROD_BLOCK].includes('ATTDEF') && a.blocks[DOWN_BLOCK].filter((x) => x === 'ATTDEF').length === 2);
  for (const L of [LAYERS.rod, LAYERS.prot, LAYERS.unprot, LAYERS.sect, LAYERS.touch, LAYERS.meshBad]) assert.ok(a.layers.includes(L), L);
  // libredwg ile geri oku: öznitelikler ve tarama sınırları korunur
  const d2 = new CadDocument(); d2.load(parse(Buffer.from(txt, 'latin1')), 'rt');
  const all = [...d2.items.values()].map((it) => it.e);
  const rodsRt = all.filter((e) => e.type === 'INSERT' && e.name === ROD_BLOCK);
  assert.equal(rodsRt.length, 6);
  assert.deepEqual(rodsRt.map((e) => getAttrText(e, 'YK_H')).sort(), ['h=2 m', 'h=2 m', 'h=2 m', 'h=2 m', 'h=3 m', 'h=3 m']);
  const lb = lpsBoq(d2, { toM });
  assert.equal(lb.totals.nRod, 6); assert.equal(lb.totals.nDown, 7); assert.equal(lb.totals.Ldown, 84);
  const hatches = all.filter((e) => e.type === 'HATCH');
  assert.ok(hatches.some((e) => e.layer === LAYERS.unprot && e.boundaryPaths.some((p) => (p.vertices || []).some((v) => v.bulge < 0))), 'yay (negatif bulge) sınırlı tarama');
  assert.ok(all.some((e) => e.type === 'ARC' && e.layer === LAYERS.sect));
});
