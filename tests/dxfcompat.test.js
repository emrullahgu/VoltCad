// DXF uyumluluğu: VOLTCAD XDATA, yerel ARC_DIMENSION, ACAD_TABLE → anonim blok + INSERT
// ezdxf denetimi (0 hata) + LibreDWG ile yeniden yükleme
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { ensureDynamicSymbol, ensureSymbolBlock, makeVisibilityBlock, staticBlockFor } from '../src/symbols.js';
import { ensureTitleBlock, TB_NAME } from '../src/titleblock.js';
import { rotate, translate, mul } from '../src/geometry.js';
import { ezdxfPython, tmpDir } from './_env.js';
import {
  decodeAppName, decodeDxfText, staticNameOf, arcLenGeom, matrixToInsert, parseXdataValues, xdataPairs, propsXdataItems, compatSummary,
} from '../src/dxfcompat.js';
import '../src/ext/dxfcompat.js'; // yazıcı / sonlandırıcı / yükleme kancası kaydı

const EZPY = ezdxfPython(); const ez = !!EZPY;
const tmp = tmpDir('vc-dxfcompat-');
const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const enc = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7e]/g, (c) => '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));

/** LibreDWG ile oku → CadDocument (main.js / parser.worker.js ile aynı veri biçimi; yükleme kancaları çalışır) */
function reload(txt) {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const d = new CadDocument();
  d.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries,
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: db.entities,
    layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })) }, 'geri.dxf');
  return d;
}
function readDwg(file) {
  const buf = fs.readFileSync(file);
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DWG);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  return { header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, entities: db.entities,
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })) };
}
function py(code, file) { return JSON.parse(execFileSync(EZPY, ['-c', code, file]).toString()); }
const ents = (d) => [...d.items.values()].map((it) => it.e);

const DIMP = { _dimTxt: 50, _dimAsz: 40, _prec: 2, _dsep: ',' };
/** Örnek proje: linye + etiket, dinamik sembol (öznitelikli), özel dinamik blok, yay uzunluğu ölçüsü, paftada antet */
function sampleDoc() {
  const doc = new CadDocument();
  ensureDynamicSymbol(doc, 'VC_DIN_PRIZ');
  ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI'); ensureSymbolBlock(doc, 'VC_PRIZ_CIFT');
  makeVisibilityBlock(doc, 'DIN_BLOK_1', [['Birinci', 'VC_PRIZ_TOPRAKLI'], ['İkinci', 'VC_PRIZ_CIFT']]);
  const att = (tag, text) => ({ type: 'ATTRIB', layer: 'E-PRIZ', tag, text, startPoint: { x: 0, y: 0 }, textHeight: 50, rotation: 0, flags: tag === 'DEVRE' ? 0 : 1 });
  doc.addEntities('örnek', [
    { type: 'LWPOLYLINE', layer: 'E-LINYE', colorIndex: 256, flag: 0, _circuit: 'TP-1/3', vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 4000, y: 0, bulge: 0 }, { x: 4000, y: 3000, bulge: 0 }] },
    { type: 'TEXT', layer: 'E-LINYE', colorIndex: 256, _circuitLabel: 'TP-1/3', text: 'TP-1/3  NYM 3x2,5', startPoint: { x: 2000, y: 60 }, endPoint: { x: 2000, y: 60 }, textHeight: 100, rotation: 0, xScale: 1, halign: 1, valign: 0 },
    { type: 'INSERT', layer: 'E-PRIZ', colorIndex: 256, name: 'VC_DIN_PRIZ', _state: 'Çift', insertionPoint: { x: 500, y: 500, z: 0 }, xScale: 200, yScale: 200, zScale: 200, rotation: 0, attribs: [att('PANO', 'TP-1'), att('DEVRE', '3'), att('GUC', '300')] },
    { type: 'INSERT', layer: 'E-PRIZ', colorIndex: 256, name: 'DIN_BLOK_1', _state: 'İkinci', insertionPoint: { x: 1500, y: 500, z: 0 }, xScale: 200, yScale: 200, zScale: 200, rotation: 0 },
    { type: 'ARC', layer: '0', center: { x: 10000, y: 0, z: 0 }, radius: 1000, startAngle: 0, endAngle: Math.PI / 2 },
    { type: 'DIMENSION', _native: true, _kind: 'arclen', layer: 'OLCU', colorIndex: 3, text: '', centerPoint: { x: 10000, y: 0, z: 0 }, firstPoint: { x: 11000, y: 0, z: 0 }, arcPoint: { x: 10000, y: 1000, z: 0 }, textPoint: { x: 10000 + 1300 * Math.SQRT1_2, y: 1300 * Math.SQRT1_2, z: 0 }, ...DIMP },
  ]);
  ensureTitleBlock(doc);
  doc.layouts.push({ name: 'PAFTA-01', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [],
    entities: [{ type: 'INSERT', layer: 'PAFTA-CERCEVE', colorIndex: 256, name: TB_NAME, _autoScale: '1:50', insertionPoint: { x: 410, y: 10, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: [] }] });
  return doc;
}

// ---------------------------------------------------------------- saf yardımcılar

test('XDATA uygulama adı: libredwg-web UTF-16 karışıklığı çözülür, ASCII ad olduğu gibi kalır', () => {
  assert.equal(decodeAppName('\u4f56\u544c\u4143D\u44e0D'), 'VOLTCAD');   // 'VO' 'LT' 'CA' 'D\0' …
  assert.equal(decodeAppName('\u4341\u4441\u7400'), 'ACAD');               // 'AC' 'AD' '\0t'
  assert.equal(decodeAppName('ACAD_MATERIAL_MAPPER'), 'ACAD_MATERIAL_MAPPER');
  assert.equal(decodeDxfText('A\\U+00E7\\U+0131k \\U+015eP-1/3'), 'Açık ŞP-1/3');
});

test('XDATA kodlama: anahtar/tipli değer çiftleri, 255 bayt sınırı, güvensiz anahtar atlanır', () => {
  const num = (v) => String(v);
  const p = xdataPairs([[1000, '_circuit'], [1000, 'ŞP-1/3'], [1000, 'uzun'], [1000, 'X'.repeat(300)], [1000, 'r'], [1040, 2.5], [1000, 'b'], [1070, true], [1000, 'p'], [1010, { x: 1, y: 2 }]], enc, num);
  assert.deepEqual(p, [[1001, 'VOLTCAD'], [1000, '_circuit'], [1000, '\\U+015EP-1/3'], [1000, 'r'], [1040, '2.5'], [1000, 'b'], [1070, '1'], [1000, 'p'], [1010, '1'], [1020, '2'], [1030, '0']]);
  const m = parseXdataValues([{ code: 1000, value: '_circuit' }, { code: 1000, value: '\\U+015EP-1/3' }, { code: 1000, value: '__proto__' }, { code: 1000, value: 'x' }, { code: 1000, value: 'r' }, { code: 1040, value: 2.5 }, { code: 1000, value: 'b' }, { code: 1070, value: 1 }, { code: 1000, value: 'p' }, { code: 1010, value: { x: 1, y: 2, z: 0 } }]);
  assert.deepEqual([...m], [['_circuit', 'ŞP-1/3'], ['r', 2.5], ['b', true], ['p', { x: 1, y: 2, z: 0 }]]);
  assert.deepEqual(propsXdataItems({ type: 'DIMENSION', handle: '1F', _kind: 'arclen', text: '', _tick: false, radius: 5, centerPoint: { x: 1, y: 2, z: 0 }, list: [1] }),
    [[1000, '_kind'], [1000, 'arclen'], [1000, '_tick'], [1070, false], [1000, 'radius'], [1040, 5], [1000, 'centerPoint'], [1010, { x: 1, y: 2, z: 0 }]]);
});

test('Dinamik blok statik adı symbols.js staticBlockFor ile aynı', () => {
  const doc = new CadDocument();
  ensureDynamicSymbol(doc, 'VC_DIN_PRIZ');
  for (const st of ['Topraklı', 'Çift', 'Etanj']) assert.equal(staticBlockFor(doc, { type: 'INSERT', name: 'VC_DIN_PRIZ', _state: st }), staticNameOf('VC_DIN_PRIZ', st));
  assert.equal(staticNameOf('A B', 'x/y'), 'A_B_x_y');
});

test('Yay uzunluğu L = r·θ ve benzerlik dönüşümü → INSERT', () => {
  const g = arcLenGeom({ centerPoint: { x: 0, y: 0 }, firstPoint: { x: 1000, y: 0 }, arcPoint: { x: 0, y: 1000 }, textPoint: { x: 0, y: 1300 } });
  assert.ok(Math.abs(g.length - 500 * Math.PI) < 1e-9);  // 1000 · π/2 = 1570,796…
  assert.ok(Math.abs(g.R - 1300) < 1e-9);
  const g2 = arcLenGeom({ centerPoint: { x: 0, y: 0 }, firstPoint: { x: 0, y: 2 }, arcPoint: { x: 2, y: 0 } }); // CCW 270°
  assert.ok(Math.abs(g2.length - 3 * Math.PI) < 1e-12); // 2 · 3π/2
  assert.equal(arcLenGeom({ centerPoint: { x: 0, y: 0 }, firstPoint: { x: 0, y: 0 }, arcPoint: { x: 1, y: 0 } }), null);
  const ins = matrixToInsert(mul(translate(10, 20), mul(rotate(Math.PI / 2), [2, 0, 0, -2, 0, 0])));
  assert.deepEqual([ins.insertionPoint.x, ins.insertionPoint.y, +ins.rotation.toFixed(12), ins.xScale, ins.yScale], [10, 20, +(Math.PI / 2).toFixed(12), 2, -2]);
});

// ---------------------------------------------------------------- DXF yazımı + ezdxf

test('DXF 2004: VOLTCAD XDATA + yerel ARC_DIMENSION — ezdxf denetimi 0 hata, doğru ölçüm', { skip: !ez && 'ezdxf yok' }, () => {
  const doc = sampleDoc();
  const file = path.join(tmp, 'xdata.dxf');
  fs.writeFileSync(file, writeDxf2004(doc), 'latin1');
  const r = py(`import ezdxf,sys,json,math
from ezdxf import recover
from ezdxf.render.dim_curved import ArcLengthDimension
d,a=recover.readfile(sys.argv[1])
msp=d.modelspace()
xd=lambda e: [[c,(list(v) if hasattr(v,'x') else v)] for c,v in e.get_xdata('VOLTCAD')] if e.has_xdata('VOLTCAD') else None
out={"err":[x.message for x in a.errors],"appid":'VOLTCAD' in d.appids,"cls":[c.dxf.name for c in d.classes],"x":{}}
for e in msp:
  k=e.dxftype()+':'+(e.dxf.layer)+':'+(e.dxf.name if e.dxftype()=='INSERT' else '')
  if xd(e): out["x"][k]=xd(e)
ins=[e for e in msp.query('INSERT') if e.has_xdata('VOLTCAD')][0]
out["attribs"]=[a.dxf.tag for a in ins.attribs]
ad=msp.query('ARC_DIMENSION')[0]
blk=d.blocks.get(ad.dxf.geometry)
mk=[e for e in blk if e.dxftype()=='POINT'][0]
out["arc"]={"type":ad.dxf.dimtype,"meas42":ad.dxf.get('actual_measurement'),"ezdxf":ArcLengthDimension(ad).measurement.raw_value,"angle":ad.get_measurement(),
  "blk":ad.dxf.geometry,"anon":blk.block.is_anonymous,"n":len(blk),"style":ad.dxf.dimstyle,"mklayer":mk.dxf.layer,"mk":dict((xd(mk)[i][1],xd(mk)[i+1][1]) for i in range(0,len(xd(mk)),2))}
ps=d.layouts.get('PAFTA-01')
out["paper"]=[xd(e) for e in ps if e.dxftype()=='INSERT']
print(json.dumps(out))`, file);
  assert.deepEqual(r.err, []);
  assert.ok(r.appid, 'APPID VOLTCAD');
  assert.ok(r.cls.includes('ARC_DIMENSION'));
  // XDATA içeriği (1000 anahtar + 1000 değer)
  const pl = r.x['LWPOLYLINE:E-LINYE:'], tx = r.x['TEXT:E-LINYE:'];
  assert.deepEqual(pl, [[1000, '_circuit'], [1000, 'TP-1/3']]);
  assert.deepEqual(tx, [[1000, '_circuitLabel'], [1000, 'TP-1/3']]);
  const dyn = Object.entries(r.x).find(([k]) => k.startsWith('INSERT:E-PRIZ:VC_DIN_PRIZ_'));
  assert.equal(dyn[0], 'INSERT:E-PRIZ:VC_DIN_PRIZ_Çift');
  assert.deepEqual(dyn[1], [[1000, 'block'], [1000, 'VC_DIN_PRIZ'], [1000, '_state'], [1000, 'Çift']]);
  assert.deepEqual(r.attribs, ['PANO', 'DEVRE', 'GUC'], 'XDATA öznitelikleri bozmaz (ATTRIB öncesine yazılır)');
  assert.deepEqual(r.x['INSERT:E-PRIZ:DIN_BLOK_1_İkinci'], [[1000, 'block'], [1000, 'DIN_BLOK_1'], [1000, '_state'], [1000, 'İkinci']]);
  assert.deepEqual(r.paper, [[[1000, '_autoScale'], [1000, '1:50']]]);
  // ARC_DIMENSION: R2004'te dimtype 5 | 32; ölçü L = r·θ = 1000 · π/2
  const L = 500 * Math.PI;
  assert.equal(r.arc.type, 37);
  assert.ok(Math.abs(r.arc.meas42 - L) < 1e-6, `42: ${r.arc.meas42}`);
  assert.ok(Math.abs(r.arc.ezdxf - L) < 1e-6, `ezdxf ArcLengthDimension: ${r.arc.ezdxf}`);
  assert.ok(Math.abs(r.arc.angle - 90) < 1e-9, 'ezdxf get_measurement() açıyı verir (dimtype 5)');
  assert.ok(r.arc.blk.startsWith('*D') && r.arc.anon && r.arc.n > 3);
  assert.equal(r.arc.style, 'VOLTCAD');
  assert.equal(r.arc.mklayer, 'Defpoints');
  assert.equal(r.arc.mk._restore, 'DIMENSION');
  assert.equal(r.arc.mk._kind, 'arclen');
  assert.equal(r.arc.mk._space, '*MODEL');
});

test('VoltCAD verisi yoksa APPID / CLASS eklenmez; uzun değer atlanır ama dosya geçerli kalır', { skip: !ez && 'ezdxf yok' }, () => {
  const plain = new CadDocument();
  plain.addEntities('d', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 } }]);
  const t = writeDxf2004(plain);
  assert.ok(!t.includes('VOLTCAD') && !t.includes('ARC_DIMENSION'));
  const doc = new CadDocument();
  doc.addEntities('d', [{ type: 'LWPOLYLINE', layer: 'E-LINYE', flag: 0, _circuit: 'X'.repeat(300), vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }]);
  const file = path.join(tmp, 'long.dxf');
  fs.writeFileSync(file, writeDxf2004(doc), 'latin1');
  const r = py(`import ezdxf,sys,json
from ezdxf import recover
d,a=recover.readfile(sys.argv[1])
print(json.dumps({"err":[x.message for x in a.errors],"x":d.modelspace()[0].has_xdata('VOLTCAD')}))`, file);
  assert.deepEqual(r.err, []);
  assert.equal(r.x, false);
});

// ---------------------------------------------------------------- LibreDWG ile yeniden yükleme

test('LibreDWG yeniden yükleme: XDATA alanları, dinamik bloklar ve yay uzunluğu ölçüsü geri gelir', () => {
  const doc = sampleDoc();
  const back = reload(writeDxf2004(doc));
  const all = ents(back);
  const pl = all.find((e) => e.type === 'LWPOLYLINE' && e.layer === 'E-LINYE');
  assert.equal(pl._circuit, 'TP-1/3');
  assert.ok(!pl.xdata?.some((x) => decodeAppName(x.appName) === 'VOLTCAD'), 'tüketilen XDATA kaydı çıkarılır');
  const tx = all.find((e) => e.type === 'TEXT' && e.layer === 'E-LINYE');
  assert.equal(tx._circuitLabel, 'TP-1/3');
  // yerleşik dinamik sembol: statik blok yerine yeniden dinamik blok
  const pr = all.find((e) => e.type === 'INSERT' && e.layer === 'E-PRIZ' && e.insertionPoint.x === 500);
  assert.equal(pr.name, 'VC_DIN_PRIZ');
  assert.equal(pr._state, 'Çift');
  assert.ok(back.blocks.get('VC_DIN_PRIZ')._vis.states.length === 4);
  assert.ok(back.blocks.get('VC_DIN_PRIZ_Çift')._derived);
  assert.deepEqual(pr.attribs.map((a) => a.tag), ['PANO', 'DEVRE', 'GUC']);
  // özel dinamik blok: çizimde kullanılan durumdan yeniden kurulur
  const cu = all.find((e) => e.type === 'INSERT' && e.insertionPoint.x === 1500);
  assert.equal(cu.name, 'DIN_BLOK_1');
  assert.equal(cu._state, 'İkinci');
  assert.deepEqual(back.blocks.get('DIN_BLOK_1')._vis.states.map((s) => s.name), ['İkinci']);
  const it = [...back.items.values()].find((x) => x.e === cu);
  assert.ok(it.prims.length > 0, 'dinamik blok çizilir');
  // yay uzunluğu ölçüsü (libredwg-web ARC_DIMENSION'ı okumaz; *D bloğundaki işaretten geri kurulur)
  const dims = [...back.items.values()].filter((x) => x.e.type === 'DIMENSION' && x.e._kind === 'arclen');
  assert.equal(dims.length, 1);
  const d = dims[0].e;
  assert.equal(d._native, true);
  assert.equal(d.layer, 'OLCU'); assert.equal(d.colorIndex, 3);
  assert.deepEqual(d.firstPoint, { x: 11000, y: 0, z: 0 });
  assert.ok(Math.abs(arcLenGeom(d).length - 500 * Math.PI) < 1e-9);
  assert.ok(dims[0].prims.some((p) => p.t === 'text' && p.str === '⌒1570,8'), JSON.stringify(dims[0].prims.filter((p) => p.t === 'text')));
  assert.ok(![...back.blocks.keys()].some((n) => /^\*D/.test(n)), 'işaret bloğu temizlenir');
  // pafta: antet otomatik ölçeği
  const pa = back.layouts.find((l) => l.name === 'PAFTA-01');
  assert.equal(pa.entities.find((e) => e.type === 'INSERT' && e.name === TB_NAME)._autoScale, '1:50');
  // ikinci tur: yeniden yazılan dosya aynı veriyi taşır (idempotent)
  const again = reload(writeDxf2004(back));
  const a2 = ents(again);
  assert.equal(a2.find((e) => e.type === 'LWPOLYLINE' && e.layer === 'E-LINYE')._circuit, 'TP-1/3');
  assert.equal(a2.filter((e) => e.type === 'DIMENSION' && e._kind === 'arclen').length, 1);
  assert.equal(a2.find((e) => e.type === 'INSERT' && e.insertionPoint.x === 500).name, 'VC_DIN_PRIZ');
});

test('Başka yazıcının (ezdxf) VOLTCAD XDATA\'sı da LibreDWG üzerinden geri yüklenir', { skip: !ez && 'ezdxf yok' }, () => {
  const file = path.join(tmp, 'ezdxf_xdata.dxf');
  execFileSync(EZPY, ['-c', `import ezdxf,sys
d=ezdxf.new('R2004')
d.appids.new('VOLTCAD')
m=d.modelspace()
m.add_lwpolyline([(0,0),(500,0)],dxfattribs={'layer':'E-LINYE'}).set_xdata('VOLTCAD',[(1000,'_circuit'),(1000,'TP-2/4')])
m.add_line((0,0),(1,1)).set_xdata('ACAD',[(1000,'baska uygulama')])
d.saveas(sys.argv[1])`, file]);
  const back = reload(fs.readFileSync(file, 'latin1'));
  const all = ents(back);
  assert.equal(all.find((e) => e.type === 'LWPOLYLINE')._circuit, 'TP-2/4');
  const ln = all.find((e) => e.type === 'LINE');
  assert.equal(ln._circuit, undefined);
  assert.deepEqual(ln.xdata.map((x) => decodeAppName(x.appName)), ['ACAD'], 'diğer uygulamanın XDATA\'sına dokunulmaz');
});

test('Paftadaki yay uzunluğu ölçüsü kendi paftasına geri kurulur', () => {
  const doc = new CadDocument();
  doc.layouts.push({ name: 'PAFTA-A', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [],
    entities: [{ type: 'DIMENSION', _native: true, _kind: 'arclen', layer: '0', centerPoint: { x: 100, y: 100, z: 0 }, firstPoint: { x: 150, y: 100, z: 0 }, arcPoint: { x: 100, y: 150, z: 0 }, textPoint: { x: 100, y: 170, z: 0 }, _dimTxt: 3.5, _prec: 1 }] });
  const back = reload(writeDxf2004(doc));
  const L = back.layouts.find((l) => l.name === 'PAFTA-A');
  assert.ok(L, 'pafta var');
  const d = L.entities.find((e) => e.type === 'DIMENSION');
  assert.equal(d?._kind, 'arclen');
  assert.ok(Math.abs(arcLenGeom(d).length - 25 * Math.PI) < 1e-9); // 50 · π/2
  assert.ok(![...back.items.values()].some((it) => it.e.type === 'DIMENSION'), 'model alanına düşmez');
});

test('Aynalanan yay uzunluğu ölçüsü aynı yayı ölçer; 180°\'den büyük yayda ezdxf ölçümü r·θ', { skip: !ez && 'ezdxf yok' }, () => {
  const D = (a0, a1, r, R, cx = 0) => ({ type: 'DIMENSION', _native: true, _kind: 'arclen', layer: '0', text: '', _dimTxt: 2.5,
    centerPoint: { x: cx, y: 0, z: 0 }, firstPoint: { x: cx + r * Math.cos(a0), y: r * Math.sin(a0), z: 0 }, arcPoint: { x: cx + r * Math.cos(a1), y: r * Math.sin(a1), z: 0 },
    textPoint: { x: cx + R * Math.cos((a0 + a1) / 2), y: R * Math.sin((a0 + a1) / 2), z: 0 } });
  const doc = new CadDocument();
  const [big, , m] = doc.addEntities('ölçüler', [D(0, 1.5 * Math.PI, 10, 12), D(-Math.PI / 6, Math.PI / 6, 10, 13, 100), D(-Math.PI / 6, Math.PI / 6, 10, 13, 200)]);
  // aynalama (x = 300 eksenine göre): CCW yön ters döner — ölçü 60°'lik yay olarak kalmalı (tümler 300° değil)
  doc.transformIds('ayna', [m], mul(translate(600, 0), [-1, 0, 0, 1, 0, 0]));
  const me = doc.items.get(m).e;
  assert.ok(Math.abs(arcLenGeom(me).length - 10 * Math.PI / 3) < 1e-9, `aynada L = ${arcLenGeom(me).length}`);
  assert.ok(Math.abs(me.centerPoint.x - 400) < 1e-9);
  assert.ok(Math.abs(arcLenGeom(doc.items.get(big).e).length - 15 * Math.PI) < 1e-9); // 10 · 3π/2
  const file = path.join(tmp, 'arcs.dxf');
  fs.writeFileSync(file, writeDxf2004(doc), 'latin1');
  const r = py(`import ezdxf,sys,json
from ezdxf import recover
from ezdxf.render.dim_curved import ArcLengthDimension
d,a=recover.readfile(sys.argv[1])
print(json.dumps({"err":[x.message for x in a.errors],"m":sorted([[e.dxf.defpoint4.x,e.dxf.actual_measurement,ArcLengthDimension(e).measurement.raw_value] for e in d.modelspace().query('ARC_DIMENSION')])}))`, file);
  assert.deepEqual(r.err, []);
  const want = [[0, 15 * Math.PI], [100, 10 * Math.PI / 3], [400, 10 * Math.PI / 3]];
  r.m.forEach(([cx, m42, mez], i) => {
    assert.ok(Math.abs(cx - want[i][0]) < 1e-9 && Math.abs(m42 - want[i][1]) < 1e-9 && Math.abs(mez - want[i][1]) < 1e-9, JSON.stringify(r.m[i]));
  });
});

test('Öznitelikli INSERT gidiş-dönüşü: ATTRIB üst düzey kopyası model alanına düşmez; .vcad üzerinden de veri korunur', () => {
  const doc = sampleDoc();
  doc.layouts[0].entities[0].attribs = [{ type: 'ATTRIB', layer: 'PAFTA-CERCEVE', tag: 'PROJE', text: 'Örnek', startPoint: { x: 300, y: 20 }, textHeight: 3.5, rotation: 0, flags: 0 }];
  const back = reload(writeDxf2004(doc));
  assert.ok(!ents(back).some((e) => e.type === 'ATTRIB'), 'model alanında ayrı ATTRIB yok');
  assert.equal(ents(back).find((e) => e.type === 'INSERT' && e.insertionPoint.x === 500).attribs.length, 3);
  const tb = back.layouts.find((l) => l.name === 'PAFTA-01').entities;
  assert.deepEqual(tb.map((e) => e.type), ['INSERT']);
  assert.equal(tb[0].attribs[0].text?.text ?? tb[0].attribs[0].text, 'Örnek');
  // .vcad gidiş-dönüşü (toNative → loadNative) ve ardından tekrar DXF: alanlar ve nesne sayısı değişmez
  const nat = new CadDocument();
  nat.loadNative(JSON.parse(JSON.stringify(back.toNative())), 'geri.vcad');
  const again = reload(writeDxf2004(nat));
  const count = (d) => { const m = {}; for (const e of ents(d)) m[e.type] = (m[e.type] || 0) + 1; return m; };
  assert.deepEqual(count(again), count(back));
  const a2 = ents(again);
  assert.equal(a2.find((e) => e.type === 'TEXT' && e.layer === 'E-LINYE')._circuitLabel, 'TP-1/3');
  assert.equal(a2.find((e) => e.type === 'INSERT' && e.insertionPoint.x === 1500).name, 'DIN_BLOK_1');
  assert.equal(again.layouts.find((l) => l.name === 'PAFTA-01').entities[0]._autoScale, '1:50');
});

test('Başka CAD\'de değiştirilmiş nesnede eski VoltCAD verisi uygulanmaz', () => {
  const doc = sampleDoc();
  let txt = writeDxf2004(doc);
  // etiket yazısı ve dinamik ekleme bloğu dışarıda değiştirilmiş gibi
  txt = txt.replace('TP-1/3  NYM 3x2,5', 'TP-2/1  NYM 3x2,5').replace(/(\r\n  2\r\n)VC_DIN_PRIZ_\\U\+00C7ift(\r\n 10\r\n500\.0)/, '$1DIN_BLOK_1_\\U+0130kinci$2');
  const back = reload(txt);
  const all = ents(back);
  assert.equal(all.find((e) => e.type === 'TEXT' && e.layer === 'E-LINYE')._circuitLabel, undefined);
  const pr = all.find((e) => e.type === 'INSERT' && e.insertionPoint.x === 500);
  assert.equal(pr.name, 'DIN_BLOK_1_İkinci');
  assert.equal(pr._state, undefined);
  assert.equal(all.find((e) => e.type === 'LWPOLYLINE' && e.layer === 'E-LINYE')._circuit, 'TP-1/3', 'değişmeyen nesnenin verisi yine gelir');
});

// ---------------------------------------------------------------- tablolar

test('ACAD_TABLE (DWG) → anonim blok + INSERT: görünür, ezdxf 0 hata, LibreDWG ile geri okunur', { skip: !ez && 'ezdxf yok' }, () => {
  const doc = new CadDocument();
  doc.load(readDwg('samples/example_2018.dwg'), 'x.dwg');
  assert.ok(!ents(doc).some((e) => e.type === 'ACAD_TABLE'));
  const it = [...doc.items.values()].find((x) => x.e.type === 'INSERT' && /^\*U\d+$/.test(x.e.name) && x.e.layer === 'Tavolo 3');
  assert.ok(it, 'tablo INSERT olarak');
  assert.ok(!doc.blocks.has('*T13'));
  const b = doc.blocks.get(it.e.name);
  assert.equal(b.entities.length, 39); // 7 MTEXT + 32 LINE
  // tablo bloğu tabloya göre yerel (0..571,5 × −182..0); ekleme noktası (3298,79; 839,61)
  const [x0, y0, x1, y1] = it.bbox;
  assert.ok(Math.abs(x0 - 3298.795) < 1 && Math.abs(y1 - 839.613) < 1 && Math.abs(x1 - (3298.795 + 571.5)) < 1 && Math.abs(y0 - (839.613 - 182)) < 1, it.bbox.join(','));
  const file = path.join(tmp, 'table.dxf');
  const txt = writeDxf2004(doc);
  fs.writeFileSync(file, txt, 'latin1');
  const r = py(`import ezdxf,sys,json
from ezdxf import recover
d,a=recover.readfile(sys.argv[1])
i=[e for e in d.modelspace().query('INSERT') if e.dxf.layer=='Tavolo 3' and e.dxf.name.startswith('*')][0]
b=d.blocks.get(i.dxf.name)
print(json.dumps({"err":[x.message for x in a.errors],"name":i.dxf.name,"anon":b.block.is_anonymous,"n":len(b),"ins":list(i.dxf.insert)[:2]}))`, file);
  assert.deepEqual(r.err, []);
  assert.ok(r.name.startsWith('*U') && r.anon);
  assert.equal(r.n, 39);
  assert.ok(Math.abs(r.ins[0] - 3298.795) < 1e-3 && Math.abs(r.ins[1] - 839.613) < 1e-3);
  const back = reload(txt);
  const t2 = [...back.items.values()].find((x) => x.e.type === 'INSERT' && x.e.layer === 'Tavolo 3' && x.e.name.startsWith('*'));
  assert.ok(t2 && back.blocks.get(t2.e.name)?.entities.length === 39);
  assert.ok(Math.abs(t2.bbox[0] - x0) < 1e-6 && Math.abs(t2.bbox[3] - y1) < 1e-6);
});

test('Dönüştürülmemiş ACAD_TABLE (eski .vcad) yazımda INSERT + anonim bloğa çevrilir (taşıma/döndürme korunur)', { skip: !ez && 'ezdxf yok' }, () => {
  const doc = new CadDocument();
  doc.blocks.set('*T1', { name: '*T1', handle: '4F3', basePoint: { x: 0, y: 0, z: 0 }, entities: [
    { type: 'LINE', layer: '0', colorIndex: 0, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 100, y: 0, z: 0 } },
    { type: 'LINE', layer: '0', colorIndex: 0, startPoint: { x: 0, y: -20, z: 0 }, endPoint: { x: 100, y: -20, z: 0 } }] });
  const [id] = doc.addEntities('t', [{ type: 'ACAD_TABLE', layer: 'TABLO', colorIndex: 256, blockRecordHandle: '4F3', startPoint: { x: 1000, y: 500, z: 0 }, directionVector: { x: 1, y: 0, z: 0 } }]);
  doc.transformIds('döndür', [id], mul(translate(10, 0), rotate(Math.PI / 2)));
  assert.equal(compatSummary(doc).tables, 1);
  const file = path.join(tmp, 'table2.dxf');
  fs.writeFileSync(file, writeDxf2004(doc), 'latin1');
  const r = py(`import ezdxf,sys,json
from ezdxf import recover
d,a=recover.readfile(sys.argv[1])
i=d.modelspace().query('INSERT')[0]
b=d.blocks.get(i.dxf.name)
print(json.dumps({"err":[x.message for x in a.errors],"name":i.dxf.name,"anon":b.block.is_anonymous,"n":len(b),"ins":list(i.dxf.insert)[:2],"rot":i.dxf.rotation,"layer":i.dxf.layer}))`, file);
  assert.deepEqual(r.err, []);
  assert.ok(r.name.startsWith('*U') && r.anon && r.n === 2);
  assert.equal(r.layer, 'TABLO');
  // (1000, 500) → 90° döndür → (−500, 1000) → +10 x → (−490, 1000)
  assert.ok(Math.abs(r.ins[0] + 490) < 1e-6 && Math.abs(r.ins[1] - 1000) < 1e-6, JSON.stringify(r.ins));
  assert.ok(Math.abs(r.rot - 90) < 1e-9);
});

test('boşluklu pano adı: devre etiketi ilişkisi kaydet/aç sonrasında korunur', () => {
  const doc = new CadDocument(); doc.addLayer('E-LINYE', '#ff5050');
  const p = { x: 0, y: 5, z: 0 };
  doc.addEntities('x', [{ type: 'TEXT', layer: 'E-LINYE', colorIndex: 256, text: 'Zemin Kat/3  NYM 3x2,5', _circuitLabel: 'Zemin Kat/3', startPoint: p, endPoint: p, textHeight: 2, rotation: 0, xScale: 1, halign: 0, valign: 0 }]);
  assert.equal(ents(reload(writeDxf2004(doc))).find((e) => e.type === 'TEXT')._circuitLabel, 'Zemin Kat/3');
});
