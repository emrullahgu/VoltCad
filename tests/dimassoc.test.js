// İlişkisel ölçü (DIMASSOC) — src/dimassoc.js, src/ext/annot.js (geri alma kancası, XDATA, kural paketi)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { translate, rotate, mul, dimGeometry } from '../src/geometry.js';
import { setSysvar, getSysvar } from '../src/ext-api.js';
import '../src/ext/dxfcompat.js'; // VOLTCAD XDATA yazıcısı (annot'tan önce)
import '../src/ext/vcad2.js'; // kalıcı UID'ler DXF'te (_uid)
import { afterLoad } from '../src/ext/annot.js';
import {
  refPoints, findRefAt, associateDim, recomputeDim, dimSlots, dimKind, reassociateIds, disassociateIds, brokenMarks, uidIndex,
  dassocXdataPart, dassocXdataSet, DASSOC_XKEYS, assocSummary, ANNOT_PACK, brokenCount,
} from '../src/dimassoc.js';
import { evaluate } from '../src/rules.js';

const props = { _dimTxt: 2.5, _dimAsz: 2.5, _prec: 2, _dsep: ',', styleName: 'VOLTCAD' };
const P = (x, y) => ({ x, y, z: 0 });
const line = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', startPoint: P(x1, y1), endPoint: P(x2, y2) });
const dimLin = (p1, p2, dl, rot = 0, aligned = false) => ({ type: 'DIMENSION', _native: true, layer: '0', dimensionType: aligned ? 1 : 0, rotationAngle: rot, subDefinitionPoint1: P(...p1), subDefinitionPoint2: P(...p2), definitionPoint: P(...dl), text: '', ...props });
const meas = (e) => dimGeometry(e).meas;
const get = (doc, id) => doc.items.get(id).e;

function setup() {
  const doc = new CadDocument();
  const [L] = doc.addEntities('çizgi', [line(0, 0, 100, 0)]);
  const [D] = doc.addEntities('ölçü', [dimLin([0, 0], [100, 0], [50, -10])]);
  return { doc, L, D };
}

test('yeni doğrusal ölçü uç noktalara kendiliğinden bağlanır (DIMASSOC = 2)', () => {
  const { doc, D } = setup();
  const a = get(doc, D)._dassoc;
  assert.ok(a, 'ilişki kaydı');
  assert.equal(a.r.length, 2);
  assert.deepEqual(a.r.map((r) => [r.s, r.i || 0]), [['end', 0], ['end', 1]]);
  assert.equal(doc.undoStack.length, 2, 'bağlama ekleme adımının içinde');
  assert.match(assocSummary(get(doc, D)), /uç.*uç/);
});

test('çizgi taşınınca DIMLINEAR güncellenir; ölçü çizgisi birlikte taşınır; tek geri alma adımı', () => {
  const { doc, L, D } = setup();
  const n0 = doc.undoStack.length;
  doc.transformIds('taşı', [L], translate(20, 30));
  assert.equal(doc.undoStack.length, n0 + 1, 'tek adım');
  const e = get(doc, D);
  assert.deepEqual([e.subDefinitionPoint1.x, e.subDefinitionPoint1.y, e.subDefinitionPoint2.x, e.subDefinitionPoint2.y], [20, 30, 120, 30]);
  assert.deepEqual([e.definitionPoint.x, e.definitionPoint.y], [70, 20], 'ölçü çizgisi aynı uzaklıkta');
  assert.equal(meas(e), 100);
  doc.undo();
  const u = get(doc, D);
  assert.deepEqual([u.subDefinitionPoint1.x, u.subDefinitionPoint2.x, u.definitionPoint.y], [0, 100, -10], 'geri al: çizgi ve ölçü birlikte döner');
  assert.equal(get(doc, L).startPoint.x, 0);
  doc.redo();
  assert.equal(get(doc, D).subDefinitionPoint1.x, 20);
});

test('çizgi uzatılınca (uç taşınınca) DIMLINEAR değeri güncellenir', () => {
  const { doc, L, D } = setup();
  doc.modifyIds('uzat', [L], (e) => { e.endPoint.x = 160; });
  const e = get(doc, D);
  assert.equal(e.subDefinitionPoint2.x, 160);
  assert.equal(meas(e), 160);
  assert.equal(e.definitionPoint.y, -10, 'döndürülmüş ölçü: ölçü çizgisi yerinde');
  // döndürme: yatay ölçü x farkını ölçer
  doc.transformIds('döndür', [L], mul(translate(0, 0), rotate(Math.PI / 2)));
  const r = get(doc, D);
  assert.ok(Math.abs(r.subDefinitionPoint2.y - 160) < 1e-9 && Math.abs(r.subDefinitionPoint2.x) < 1e-9);
  assert.ok(Math.abs(meas(r)) < 1e-9, 'yatay ölçü düşey çizgide 0');
});

test('STRETCH benzeri düzenleme: ölçü ve çizgi aynı adımda değişince tutarlı kalır', () => {
  const { doc, L, D } = setup();
  const before = [structuredClone(get(doc, L)), structuredClone(get(doc, D))];
  const l2 = structuredClone(before[0]); l2.endPoint.x = 130;
  const d2 = structuredClone(before[1]); d2.subDefinitionPoint2.x = 130;
  doc.commit('esnet', [{ id: L, before: before[0], after: l2 }, { id: D, before: before[1], after: d2 }]);
  const e = get(doc, D);
  assert.equal(meas(e), 130);
  assert.ok(e._dassoc.r.every((r) => r && !r.k), 'ilişki korunur');
});

test('hizalı ölçü: uç taşınınca ölçü çizgisinin dik uzaklığı korunur', () => {
  const doc = new CadDocument();
  const [L] = doc.addEntities('ç', [line(0, 0, 30, 40)]);
  const [D] = doc.addEntities('ö', [dimLin([0, 0], [30, 40], [22, 46], 0, true)]); // ölçülen doğruya 10 birim dik
  doc.modifyIds('uzat', [L], (e) => { e.endPoint.x = 60; e.endPoint.y = 80; });
  const e = get(doc, D);
  assert.ok(Math.abs(meas(e) - 100) < 1e-9);
  const n = [-0.8, 0.6];
  const off = (e.definitionPoint.x - 60) * n[0] + (e.definitionPoint.y - 80) * n[1];
  assert.ok(Math.abs(off - 10) < 1e-9, `dik uzaklık ${off}`);
});

test('nesne silinince ölçü "kopuk" olur (turuncu işaret + OLCU.KOPUK); geri alma tek adım', () => {
  const { doc, L, D } = setup();
  const n0 = doc.undoStack.length;
  let broken = 0;
  doc.deleteIds('sil', [L]);
  assert.equal(doc.undoStack.length, n0 + 1);
  const e = get(doc, D);
  assert.ok(e._dassoc.r.every((r) => r.k === 1), 'iki yuva kopuk');
  assert.equal(brokenCount(e._dassoc), 2);
  assert.equal(meas(e), 100, 'ölçü yerinde kalır');
  const marks = brokenMarks(doc);
  assert.equal(marks.length, 2);
  assert.deepEqual(marks.map((m) => [m.x, m.y]), [[0, 0], [100, 0]]);
  const R = evaluate({ doc, project: { list: [] } }, { packs: ['annot'] });
  const f = R.findings.filter((x) => x.code === 'OLCU.KOPUK');
  assert.equal(f.length, 1);
  assert.match(f[0].message, /kopuk: 2\/2/);
  assert.equal(f[0].fixCmd, 'DIMREASSOCIATE');
  assert.deepEqual(f[0].refs.uids, [e.uid]);
  doc.undo();
  assert.ok(get(doc, D)._dassoc.r.every((r) => !r.k), 'geri al: kopukluk kalkar');
  assert.equal(brokenMarks(doc).length, 0);
  void broken;
});

test('ölçü tek başına taşınırsa ilişkisi kalkar; ölçü çizgisi konumu (definitionPoint) değişince korunur', () => {
  const { doc, D } = setup();
  doc.modifyIds('ölçü çizgisi', [D], (e) => { e.definitionPoint.y = -25; });
  assert.ok(get(doc, D)._dassoc, 'yalnız ölçü çizgisi: ilişki kalır');
  doc.transformIds('ölçüyü taşı', [D], translate(5, 5));
  assert.equal(get(doc, D)._dassoc, undefined, 'tanım noktaları geometriden ayrıldı');
});

test('kopyalanan çizgi + ölçü: kopya ölçü kopya çizgiye bağlanır; yalnız ölçü kopyalanınca ilişkisiz', () => {
  const { doc, L, D } = setup();
  const [Lc, Dc] = doc.transformIds('kopyala', [L, D], translate(0, 50), true);
  const ec = get(doc, Dc), lc = get(doc, Lc);
  assert.ok(ec._dassoc);
  assert.ok(ec._dassoc.r.every((r) => r.u === lc.uid), 'kopya çizgiye');
  doc.modifyIds('uzat', [Lc], (e) => { e.endPoint.x = 70; });
  assert.equal(meas(get(doc, Dc)), 70);
  assert.equal(meas(get(doc, D)), 100, 'özgün ölçü değişmez');
  const [Dc2] = doc.transformIds('kopyala', [D], translate(0, 200), true);
  assert.equal(get(doc, Dc2)._dassoc, undefined);
});

test('DIMASSOC = 1: yeni ölçü bağlanmaz', () => {
  const prev = getSysvar('DIMASSOC');
  setSysvar('DIMASSOC', 1);
  try {
    const { doc, D } = setup();
    assert.equal(get(doc, D)._dassoc, undefined);
  } finally { setSysvar('DIMASSOC', prev); }
});

test('nesne noktaları ve parametreli bağlama (orta, merkez, yakın, kesişim)', () => {
  const doc = new CadDocument();
  const [A, B, C, Pl] = doc.addEntities('g', [
    line(0, 0, 100, 0), line(50, -50, 50, 50),
    { type: 'CIRCLE', layer: '0', center: P(200, 0), radius: 20 },
    { type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: [{ x: 0, y: 100, bulge: 0 }, { x: 100, y: 100, bulge: 0 }, { x: 100, y: 200, bulge: 0 }] },
  ]);
  const uid = (id) => get(doc, id).uid;
  assert.deepEqual(refPoints(get(doc, A)).map((q) => q.s), ['end', 'end', 'mid']);
  const mid = findRefAt(doc, [50, 0]);
  assert.ok(mid.s === 'mid' || mid.s === 'int', 'orta nokta da kesişim de olabilir: öncelik orta');
  assert.equal(mid.s, 'mid');
  assert.deepEqual([findRefAt(doc, [200, 0]).s, findRefAt(doc, [200, 0]).u], ['cen', uid(C)]);
  const near = findRefAt(doc, [25, 0]);
  assert.equal(near.s, 'nea'); assert.equal(near.t, 0.25);
  const iv = findRefAt(doc, [50, 30]);
  assert.equal(iv.s, 'nea');
  assert.deepEqual(findRefAt(doc, [100, 150]).s, 'mid');
  assert.equal(findRefAt(doc, [100, 150]).i, 1);
  void B; void Pl;
  // polyline köşesine bağlı ölçü: köşe taşınınca güncellenir
  const [D] = doc.addEntities('ö', [dimLin([0, 100], [100, 200], [120, 150], Math.PI / 2)]);
  assert.deepEqual(get(doc, D)._dassoc.r.map((r) => [r.s, r.i || 0]), [['end', 0], ['end', 2]]);
  doc.modifyIds('köşe', [Pl], (e) => { e.vertices[2].y = 260; });
  assert.equal(meas(get(doc, D)), 160);
  // nea parametresi: çizgi uzayınca oran korunur
  const [D2] = doc.addEntities('ö', [dimLin([25, 0], [100, 0], [60, -20])]);
  assert.equal(get(doc, D2)._dassoc.r[0].s, 'nea');
  doc.modifyIds('uzat', [A], (e) => { e.endPoint.x = 200; });
  const e2 = get(doc, D2);
  assert.equal(e2.subDefinitionPoint1.x, 50);
  assert.equal(e2.subDefinitionPoint2.x, 200);
});

test('kesişim (int): iki çizginin kesişimine bağlı nokta çizgiler değişince izler', () => {
  const doc = new CadDocument();
  const [A, B] = doc.addEntities('g', [line(0, 0, 120, 120), line(0, 100, 80, 20)]);
  const [D] = doc.addEntities('ö', [dimLin([50, 50], [120, 120], [80, 140])]);
  const r0 = get(doc, D)._dassoc.r[0];
  assert.equal(r0.s, 'int');
  assert.deepEqual(new Set([r0.u, r0.u2]), new Set([get(doc, A).uid, get(doc, B).uid]));
  doc.modifyIds('taşı', [B], (e) => { e.startPoint.y = 60; e.endPoint.y = 60; e.startPoint.x = 0; e.endPoint.x = 100; });
  const e = get(doc, D);
  assert.ok(Math.abs(e.subDefinitionPoint1.x - 60) < 1e-9 && Math.abs(e.subDefinitionPoint1.y - 60) < 1e-9);
});

test('yarıçap ölçüsü daireye bağlanır: yarıçap değişince ölçü güncellenir', () => {
  const doc = new CadDocument();
  const [C] = doc.addEntities('c', [{ type: 'CIRCLE', layer: '0', center: P(0, 0), radius: 10 }]);
  const [D] = doc.addEntities('r', [{ type: 'DIMENSION', _native: true, _kind: 'rad', layer: '0', centerPoint: P(0, 0), arcPoint: P(15, 0), radius: 10, text: '', ...props }]);
  assert.equal(dimKind(get(doc, D)), 'rad');
  assert.equal(dimSlots(get(doc, D)).length, 1);
  assert.equal(get(doc, D)._dassoc.r[0].s, 'cen');
  doc.modifyIds('büyüt', [C], (e) => { e.radius = 25; e.center.x = 5; });
  const e = get(doc, D);
  assert.equal(e.radius, 25);
  assert.equal(e.centerPoint.x, 5);
  assert.ok(Math.abs(e.arcPoint.x - 35) < 1e-9, 'ok ucu dışarıda aynı uzaklıkta');
});

test('açı ölçüsü: köşe kesişime, kollar çizgilere bağlanır', () => {
  const doc = new CadDocument();
  const [A, B] = doc.addEntities('g', [line(0, 0, 100, 0), line(0, 0, 0, 100)]);
  const [D] = doc.addEntities('a', [{ type: 'DIMENSION', _native: true, _kind: 'ang', layer: '0', centerPoint: P(0, 0), firstPoint: P(100, 0), arcPoint: P(0, 100), textPoint: P(30, 30), text: '', ...props }]);
  const a = get(doc, D)._dassoc;
  assert.equal(a.r.length, 3);
  assert.ok(a.r.every(Boolean));
  doc.transformIds('taşı', [A, B], translate(10, 10));
  const e = get(doc, D);
  assert.deepEqual([e.centerPoint.x, e.centerPoint.y, e.textPoint.x], [10, 10, 40]);
});

test('DIMREASSOCIATE: kopuk ölçü yeni nesneye bağlanır (seçilen noktalarla ya da otomatik); tek adım', () => {
  const { doc, L, D } = setup();
  doc.deleteIds('sil', [L]);
  const [L2] = doc.addEntities('yeni', [line(0, 20, 120, 20)]);
  const n0 = doc.undoStack.length;
  const r = reassociateIds(doc, [D], { picks: new Map([[D, [[0, 20], [120, 20]]]]), tol: 1e-6 });
  assert.equal(r.linked, 2);
  doc.commit('ilişkilendir', r.changes);
  assert.equal(doc.undoStack.length, n0 + 1);
  const e = get(doc, D);
  assert.ok(e._dassoc.r.every((x) => x.u === get(doc, L2).uid && !x.k));
  assert.equal(meas(e), 120, 'ölçü seçilen noktalara taşındı');
  assert.equal(brokenMarks(doc).length, 0);
  doc.modifyIds('uzat', [L2], (x) => { x.endPoint.x = 150; });
  assert.equal(meas(get(doc, D)), 150);
  // otomatik: ölçünün şimdiki noktalarındaki nesne
  const ch = disassociateIds(doc, [D]);
  doc.commit('çöz', ch);
  assert.equal(get(doc, D)._dassoc, undefined);
  const r2 = reassociateIds(doc, [D]);
  doc.commit('otomatik', r2.changes);
  assert.equal(r2.linked, 2);
  assert.ok(get(doc, D)._dassoc);
});

test('XDATA: ilişki DXF 2004 VOLTCAD verisinde saklanır, LibreDWG ile geri okununca yerel ölçü olarak etkinleşir', async () => {
  const { doc, D } = setup();
  const e = get(doc, D);
  const parts = DASSOC_XKEYS.map((_, k) => dassocXdataPart(e, k)).filter(Boolean);
  assert.ok(parts.length >= 1);
  const back = { type: 'DIMENSION', subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(100, 0), definitionPoint: P(50, -10), name: '*D1', dimensionType: 32 };
  parts.forEach((v, k) => dassocXdataSet(back, k, v));
  assert.equal(back._native, true);
  assert.equal(back.name, undefined);
  assert.deepEqual(back._dassoc.r, e._dassoc.r);
  // gerçek gidiş-dönüş
  const { LibreDwg } = await import('@mlightcad/libredwg-web');
  const { Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const { normalizeLibredwg } = await import('../src/normalize.js');
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(writeDxf2004(doc));
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const d2 = new CadDocument();
  d2.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities }, 'y');
  afterLoad(d2);
  const dims = [...d2.items.values()].filter((i) => i.e.type === 'DIMENSION');
  const lines = [...d2.items.values()].filter((i) => i.e.type === 'LINE');
  assert.equal(dims.length, 1);
  const dd = dims[0].e;
  assert.ok(dd._dassoc, 'ilişki geri okundu');
  assert.equal(dd._native, true, 'yerel ölçü');
  assert.equal(dd._dassoc.r[0].u, lines[0].e.uid, 'UID ile aynı çizgiye');
  // geri okunan çizimde de ilişki çalışır
  d2.modifyIds('uzat', [lines[0].id], (x) => { x.endPoint.x = 140; });
  assert.ok(Math.abs(meas(d2.items.get(dims[0].id).e) - 140) < 1e-6);
});

let ez = true; try { execFileSync('python3', ['-c', 'import ezdxf']); } catch { ez = false; }
test('DXF: ilişkili ölçü + kopuk ölçü ezdxf ile 0 hata', { skip: !ez && 'ezdxf yok' }, () => {
  const { doc, L } = setup();
  doc.addEntities('ç2', [line(0, 50, 80, 50)]);
  doc.addEntities('ö2', [dimLin([0, 50], [80, 50], [40, 60])]);
  doc.deleteIds('sil', [L]);
  const f = path.join(os.tmpdir(), 'vc_dimassoc.dxf');
  fs.writeFileSync(f, writeDxf2004(doc));
  const r = JSON.parse(execFileSync('python3', ['-c', `import ezdxf,json,sys
from ezdxf import recover
d,a=recover.readfile(sys.argv[1])
print(json.dumps({"err":[x.message for x in a.errors],"dims":len(d.modelspace().query('DIMENSION')),"x":[len(e.get_xdata('VOLTCAD')) for e in d.modelspace().query('DIMENSION')]}))`, f]).toString());
  assert.deepEqual(r.err, []);
  assert.equal(r.dims, 2);
});

test('kural paketi geçerli ve uid index yardımcıları', () => {
  assert.equal(ANNOT_PACK.rules[0].code, 'OLCU.KOPUK');
  const { doc, D } = setup();
  assert.ok(uidIndex(doc).has(get(doc, D)._dassoc.r[0].u));
  assert.equal(associateDim(doc, { type: 'LINE' }), null);
  const e = get(doc, D);
  const rc = recomputeDim(e, uidIndex(doc));
  assert.equal(rc.changed, false);
});
