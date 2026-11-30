// Kısıtlar 2: PlaneGCS adaptörü, yeni kısıt türleri, polyline, DOF/çelişki teşhisi, AUTOCONSTRAIN, kalıcılık, LISP, araç
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { uidTableFromLibredwg } from '../src/uiddxf.js';
import { CadDocument } from '../src/document.js';
import { translate } from '../src/geometry.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { Lisp, show } from '../src/lisp.js';
import { registry } from '../src/ext-api.js';
import { loadGcs, gcsReady, setGcsEnabled, solveSketch, gcsStatus } from '../src/gcs-adapter.js';
import {
  solve, solveLegacy, residuals, maxResidual, validConstraint, diagnose, diagnoseDoc, checkConstraint, workCopy, autoConstrain,
  addConstraintsToDoc, addConstraintRef, buildSketch, matrixRank, measure, refPoint, glyphAnchor, refineNumeric, syncConstraintIds, ensureDimNames,
} from '../src/constraints.js';
import { gcRecordPairs, parseGcRecords, gcFromLibredwg, GC_XRECORD } from '../src/gcdxf.js';
import { getParams, setParam, getParamValue } from '../src/params.js';
import '../src/ext/dxfcompat.js';
import { classifyRef, buildConstraint, tryAddConstraint, parseValueInput, diagSummary } from '../src/ext/constraints2.js';
import '../src/ext/vcad2.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)));
const GCS = await loadGcs();

const near = (a, b, t = 1e-6) => Math.abs(a - b) < t;
const L = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });
const C = (x, y, r) => ({ type: 'CIRCLE', layer: '0', center: { x, y }, radius: r });
const A = (x, y, r, a0, a1) => ({ type: 'ARC', layer: '0', center: { x, y }, radius: r, startAngle: a0, endAngle: a1 });
const PL = (pts, closed) => ({ type: 'LWPOLYLINE', layer: '0', flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
const len = (e) => Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y);
const ENGINES = ['planegcs', 'yedek'];
const withEngine = (eng, fn) => { setGcsEnabled(eng === 'planegcs'); try { return fn(); } finally { setGcsEnabled(true); } };

/** LibreDWG ile oku → CadDocument (parser.worker.js ile aynı veri biçimi; yükleme kancaları çalışır) */
function reload(txt) {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const doc = new CadDocument();
  doc.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries,
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: db.entities,
    layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })),
    uids: uidTableFromLibredwg(db.objects), gc: gcFromLibredwg(db.objects) }, 'geri.dxf');
  return doc;
}

test('PlaneGCS Node\'da tembel yüklenir; yedek çözücü devre dışı bırakılabilir', () => {
  assert.equal(GCS, true, gcsStatus().error || '');
  assert.ok(gcsReady());
  setGcsEnabled(false);
  assert.ok(!gcsReady());
  assert.equal(solveSketch([{ id: 'p', type: 'point', x: 0, y: 0, fixed: false }]), null);
  setGcsEnabled(true);
  assert.ok(gcsReady());
  const r = solveSketch([{ id: '1', type: 'point', x: 0, y: 0, fixed: true }, { id: '2', type: 'point', x: 3, y: 4, fixed: false }, { id: '3', type: 'p2p_distance', p1_id: '1', p2_id: '2', distance: 10 }]);
  assert.ok(r.ok);
  assert.ok(near(Math.hypot(r.values.get('2').x, r.values.get('2').y), 10, 1e-9));
  assert.equal(r.dof, 1);
});

for (const eng of ENGINES) {
  test(`[${eng}] ilk sürüm senaryosu: yatay + çakışık + dik + uzunluk; taşıma ilişkiyi korur; tek adım geri al`, () => withEngine(eng, () => {
    const doc = new CadDocument();
    const [a, b] = doc.addEntities('x', [L(0, 0, 100, 7), L(100, 7, 103, 60)]);
    doc.addConstraint({ type: 'HOR', a: { id: a } });
    assert.ok(near(doc.items.get(a).e.endPoint.y, 0) && near(doc.items.get(a).e.startPoint.y, 0), 'yatay; ilk uç yerinde');
    doc.addConstraint({ type: 'COIN', a: { id: a, k: 'p1' }, b: { id: b, k: 'p0' } });
    doc.addConstraint({ type: 'PERP', a: { id: a }, b: { id: b } });
    doc.addConstraint({ type: 'LEN', a: { id: b }, value: 50 });
    let ea = doc.items.get(a).e, eb = doc.items.get(b).e;
    assert.ok(near(eb.startPoint.x, ea.endPoint.x) && near(eb.startPoint.y, ea.endPoint.y));
    assert.ok(near(eb.endPoint.x, eb.startPoint.x) && near(len(eb), 50));
    doc.transformIds('taşı', [a], translate(10, 20));
    ea = doc.items.get(a).e; eb = doc.items.get(b).e;
    assert.ok(near(ea.startPoint.x, 10) && near(ea.startPoint.y, 20), 'taşınan nesne yerinde kalır');
    assert.ok(near(eb.startPoint.x, ea.endPoint.x) && near(eb.startPoint.y, ea.endPoint.y), 'diğeri izler');
    doc.undo();
    assert.ok(near(doc.items.get(a).e.startPoint.x, 0) && near(doc.items.get(b).e.startPoint.x, 100));
  }));

  test(`[${eng}] sabit çizgi taşınınca geri döner; paralel + eşit`, () => withEngine(eng, () => {
    const doc = new CadDocument();
    const [a, b] = doc.addEntities('x', [L(0, 0, 100, 0), L(0, 20, 30, 50)]);
    doc.addConstraint({ type: 'FIX', a: { id: a }, value: { p0: { x: 0, y: 0 }, p1: { x: 100, y: 0 } } });
    doc.addConstraint({ type: 'PAR', a: { id: a }, b: { id: b } });
    doc.addConstraint({ type: 'EQ', a: { id: a }, b: { id: b } });
    const eb = doc.items.get(b).e;
    assert.ok(near(eb.endPoint.y, 20) && near(eb.endPoint.x - eb.startPoint.x, 100));
    doc.transformIds('taşı', [a], translate(5, 5));
    assert.ok(near(doc.items.get(a).e.startPoint.x, 0) && near(doc.items.get(a).e.startPoint.y, 0));
  }));

  test(`[${eng}] yeni türler: teğet, eşdoğrusal, orta nokta, simetrik, nesne üzerinde nokta, açı, DX/DY, çap`, () => withEngine(eng, () => {
    const doc = new CadDocument();
    const [l1, c1, c2, l2, l3, l4, a1, l5, l6] = doc.addEntities('x', [
      L(0, 0, 100, 0), C(50, 13, 10), C(80, 40, 5), L(0, 50, 40, 52), L(10, 70, 50, 75), L(5, 100, 45, 130), A(0, 200, 30, 0, Math.PI / 2), L(300, 0, 340, 10), L(300, 50, 320, 90)]);
    doc.addConstraint({ type: 'FIX', a: { id: l1 }, value: { p0: { x: 0, y: 0 }, p1: { x: 100, y: 0 } } });
    const add = (c) => { const r = checkConstraint(doc, c); assert.ok(r.ok, `${c.type}: ${r.reason}`); doc.addConstraint(c); };
    add({ type: 'TAN', a: { id: l1 }, b: { id: c1 } });
    add({ type: 'TAN', a: { id: c1 }, b: { id: c2 } });
    add({ type: 'COL', a: { id: l2 }, b: { id: l3 } });
    add({ type: 'MID', a: { id: c2, k: 'c' }, b: { id: l2 } });
    add({ type: 'ANG', a: { id: l1 }, b: { id: l4 }, value: 45 });
    add({ type: 'SYM', a: { id: l3, k: 'p0' }, b: { id: l3, k: 'p1' }, m: { id: l4 } });
    add({ type: 'PON', a: { id: a1, k: 'p1' }, b: { id: l4 } });
    add({ type: 'ANG', a: { id: a1 }, value: 60 });
    add({ type: 'DIA', a: { id: a1 }, value: 80 });
    add({ type: 'DX', a: { id: l5 }, value: 25 });
    add({ type: 'DY', a: { id: l6, k: 'p0' }, b: { id: l6, k: 'p1' }, value: 15 });
    const E = (id) => doc.items.get(id).e;
    assert.ok(maxResidual(workCopy(doc), doc.constraints) < 1e-6, 'tüm kısıtlar sağlanır');
    assert.ok(near(Math.abs(E(c1).center.y), E(c1).radius), 'çizgi–daire teğet');
    const d12 = Math.hypot(E(c2).center.x - E(c1).center.x, E(c2).center.y - E(c1).center.y);
    assert.ok(near(d12, E(c1).radius + E(c2).radius) || near(d12, Math.abs(E(c1).radius - E(c2).radius)), 'daire–daire teğet');
    assert.ok(near(E(c2).center.x, (E(l2).startPoint.x + E(l2).endPoint.x) / 2) && near(E(c2).center.y, (E(l2).startPoint.y + E(l2).endPoint.y) / 2), 'orta nokta');
    const ang = Math.atan2(E(l4).endPoint.y - E(l4).startPoint.y, E(l4).endPoint.x - E(l4).startPoint.x) * 180 / Math.PI;
    assert.ok(near(Math.abs(ang) % 180, 45, 1e-5) || near(Math.abs(ang) % 180, 135, 1e-5), `açı ${ang}`);
    const span = ((E(a1).endAngle - E(a1).startAngle) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
    assert.ok(near(span * 180 / Math.PI, 60, 1e-5) && near(E(a1).radius, 40));
    assert.ok(near(Math.abs(E(l5).endPoint.x - E(l5).startPoint.x), 25) && near(Math.abs(E(l6).endPoint.y - E(l6).startPoint.y), 15));
    assert.equal(measure(workCopy(doc), doc.constraints.at(-1)), 15);
  }));

  test(`[${eng}] polyline köşeleri ve parçaları: dikdörtgen kısıtlanır, köşe başka nesneye çakışır`, () => withEngine(eng, () => {
    const doc = new CadDocument();
    const [p, l] = doc.addEntities('x', [PL([[0, 0], [60, 3], [58, 40], [1, 38]], true), L(100, 100, 150, 120)]);
    const add = (c) => { const r = checkConstraint(doc, c); assert.ok(r.ok, `${c.type}: ${r.reason}`); doc.addConstraint(c); };
    add({ type: 'FIX', a: { id: p, k: 'v0' }, value: { v0: { x: 0, y: 0 } } });
    add({ type: 'HOR', a: { id: p, s: 0 } });
    add({ type: 'PERP', a: { id: p, s: 0 }, b: { id: p, s: 1 } });
    add({ type: 'PAR', a: { id: p, s: 0 }, b: { id: p, s: 2 } });
    add({ type: 'PAR', a: { id: p, s: 1 }, b: { id: p, s: 3 } });
    add({ type: 'LEN', a: { id: p, s: 0 }, value: 80 });
    add({ type: 'LEN', a: { id: p, s: 3 }, value: 30 });
    const V = doc.items.get(p).e.vertices;
    assert.deepEqual(V.map((v) => [Math.round(v.x * 1e6) / 1e6 + 0, Math.round(v.y * 1e6) / 1e6 + 0]), [[0, 0], [80, 0], [80, 30], [0, 30]]);
    const d = diagnoseDoc(doc);
    assert.equal(d.components[0].dof, 0);
    assert.equal(d.components[0].status, 'full', 'tam kısıtlı');
    // fazladan kısıt: gereksiz / çelişkili
    assert.equal(checkConstraint(doc, { type: 'HOR', a: { id: p, s: 2 } }).reason, 'redundant');
    assert.equal(checkConstraint(doc, { type: 'LEN', a: { id: p, s: 2 }, value: 99 }).reason, 'conflict');
    assert.equal(checkConstraint(doc, { type: 'VER', a: { id: p, s: 0 } }).reason, 'conflict');
    // köşe → başka çizginin ucu
    add({ type: 'COIN', a: { id: p, k: 'v2' }, b: { id: l, k: 'p0' } });
    assert.ok(near(doc.items.get(l).e.startPoint.x, 80) && near(doc.items.get(l).e.startPoint.y, 30));
    // polyline taşınınca sabit köşe geri döner (bütün şekil tam kısıtlı)
    doc.transformIds('taşı', [p], translate(7, 7));
    assert.ok(near(doc.items.get(p).e.vertices[0].x, 0) && near(doc.items.get(p).e.vertices[2].y, 30));
    // yaylı parça çizgi kısıtı alamaz
    const [q] = doc.addEntities('x', [{ ...PL([[0, 0], [10, 0], [10, 10]], false), vertices: [{ x: 0, y: 0, bulge: 0.5 }, { x: 10, y: 0, bulge: 0 }, { x: 10, y: 10, bulge: 0 }] }]);
    assert.ok(!validConstraint(workCopy(doc, [{ type: 'HOR', a: { id: q, s: 0 } }]), { type: 'HOR', a: { id: q, s: 0 } }));
    assert.ok(validConstraint(workCopy(doc, [{ type: 'HOR', a: { id: q, s: 1 } }]), { type: 'HOR', a: { id: q, s: 1 } }));
  }));

  test(`[${eng}] teşhis: DOF, çelişkili ve gereksiz kısıtlar`, () => withEngine(eng, () => {
    const ents = new Map([[1, L(0, 0, 10, 1)], [2, C(30, 0, 5)], [3, A(0, 50, 10, 0, 1)]]);
    let d = diagnose(ents, [{ id: 1, type: 'HOR', a: { id: 1 } }]);
    assert.equal(d.dof, 3);
    d = diagnose(ents, [{ id: 1, type: 'RAD', a: { id: 2 }, value: 5 }, { id: 2, type: 'RAD', a: { id: 3 }, value: 10 }]);
    assert.equal(d.dof, 2 + 4, 'daire 3−1, yay 5−1');
    const h1 = { id: 1, type: 'HOR', a: { id: 1 } }, h2 = { id: 2, type: 'HOR', a: { id: 1, k: 'p0' } }; // eski kayıt: k'li çizgi başvurusu
    d = diagnose(ents, [h1, h2]);
    assert.ok(d.redundant.size >= 1 && !d.conflicting.size, 'aynı kısıt iki kez gereksiz');
    const r1 = { id: 1, type: 'RAD', a: { id: 2 }, value: 5 }, r2 = { id: 2, type: 'RAD', a: { id: 2 }, value: 7 };
    d = diagnose(ents, [r1, r2]);
    assert.ok(d.conflicting.has(r1) || d.conflicting.has(r2), 'farklı yarıçap çelişir');
    assert.equal(d.components[0].status, 'conflict');
    const fx = { id: 1, type: 'FIX', a: { id: 1 }, value: { p0: { x: 0, y: 0 }, p1: { x: 10, y: 1 } } };
    d = diagnose(ents, [fx]);
    assert.equal(d.dof, 0); assert.equal(d.status.get(fx), 'full'); assert.equal(d.entityStatus.get(1), 'full');
    const bad = { id: 9, type: 'TAN', a: { id: 1 }, b: { id: 77 } };
    d = diagnose(ents, [fx, bad]);
    assert.equal(d.status.get(bad), 'broken');
    assert.ok(diagSummary(d).includes('geçersiz'));
  }));

  test(`[${eng}] AUTOCONSTRAIN: dikdörtgen + teğet daire; gereksiz kısıt üretmez; tek geri alma adımı`, () => withEngine(eng, () => {
    const doc = new CadDocument();
    const ids = doc.addEntities('x', [L(0, 0, 100, 0.02), L(100, 0.02, 100.01, 50), L(100.01, 50, 0, 50), L(0, 50, 0, 0), C(50, 60, 10.01), C(50, 60, 4)]);
    const ents = new Map(ids.map((id) => [id, doc.items.get(id).e]));
    const list = autoConstrain(ents, ids, [], { dist: 0.05, angle: 1 });
    const count = (t) => list.filter((c) => c.type === t).length;
    assert.equal(count('COIN'), 4, JSON.stringify(list.map((c) => c.type)));
    assert.equal(count('PAR'), 2);
    assert.equal(count('PERP'), 1);
    assert.equal(count('HOR'), 1);
    assert.equal(count('VER'), 0, 'dikey kenar diklikten çıkar');
    assert.equal(count('TAN'), 1, 'üst kenar + büyük daire');
    assert.equal(count('CONC'), 1);
    assert.equal(count('EQ'), 0);
    const steps = doc.undoStack.length;
    addConstraintsToDoc(doc, list, 'AUTOCONSTRAIN');
    assert.equal(doc.undoStack.length, steps + 1);
    const d = diagnoseDoc(doc);
    assert.equal(d.redundant.size + d.conflicting.size, 0);
    assert.ok(maxResidual(workCopy(doc), doc.constraints) < 1e-6);
    assert.ok(near(doc.items.get(ids[0]).e.endPoint.y, doc.items.get(ids[0]).e.startPoint.y), 'yatay düzeltildi');
    // dikdörtgen: 16 − (8 + 2 + 1 + 1) = 4; daireler: 6 − 1 (teğet) − 2 (eşmerkezli) = 3
    assert.equal(d.dof, 7);
    // ikinci çalıştırma yeni kısıt üretmez
    assert.equal(autoConstrain(new Map(ids.map((id) => [id, doc.items.get(id).e])), ids, doc.constraints).length, 0);
    doc.undo();
    assert.equal(doc.constraints.length, 0);
  }));
}

test('PlaneGCS ve yedek çözücü aynı DOF\'u verir; yedek: Gauss–Seidel + sayısal en az normlu Newton', () => {
  const mk = () => {
    const ents = new Map([[1, L(0, 0, 100, 0)], [2, C(50, 13, 10)], [3, C(80, 40, 5)], [4, L(0, 50, 40, 52)]]);
    const cons = [{ id: 1, type: 'TAN', a: { id: 1 }, b: { id: 2 } }, { id: 2, type: 'TAN', a: { id: 2 }, b: { id: 3 } }, { id: 3, type: 'MID', a: { id: 3, k: 'c' }, b: { id: 4 } }, { id: 4, type: 'HOR', a: { id: 4 } }];
    return { ents, cons };
  };
  const g = mk(); const dg = diagnose(g.ents, g.cons);
  setGcsEnabled(false);
  try {
    const y = mk(); const dy = diagnose(y.ents, y.cons);
    assert.equal(dy.dof, dg.dof);
    assert.equal(dy.engine, 'yedek');
    const err = solve(y.ents, y.cons, new Set([1]));
    assert.ok(err < 1e-8, `yedek çözüm hatası ${err}`);
    // yalnız Gauss–Seidel yakınsamayabilir; sayısal aşama tamamlar
    const z = mk(); solveLegacy(z.ents, z.cons, new Set(), 3);
    assert.ok(refineNumeric(z.ents, z.cons) < 1e-8);
  } finally { setGcsEnabled(true); }
  assert.equal(matrixRank([[1, 2], [2, 4], [0, 1]]), 2);
});

test('buildSketch: PlaneGCS ilkel nesneleri ve sahiplik eşlemesi', () => {
  const ents = new Map([[1, L(0, 0, 10, 0)], [2, A(0, 0, 5, 0, Math.PI)], [3, PL([[0, 0], [5, 0], [5, 5]], false)]]);
  const c = { id: 7, type: 'TAN', a: { id: 3, s: 1 }, b: { id: 2 } };
  const sk = buildSketch(ents, [c]);
  const types = sk.prims.map((p) => p.type);
  assert.ok(types.includes('arc') && types.includes('arc_rules') && types.includes('tangent_la'));
  assert.equal(sk.owner.get('k7.0'), c);
  // geometri kısıtlardan önce
  assert.ok(types.lastIndexOf('line') < types.indexOf('tangent_la'));
});

test('checkConstraint: AutoCAD gibi aşırı kısıtlama reddedilir; tryAddConstraint ad verir ve iletir', () => {
  const doc = new CadDocument();
  const [a, b] = doc.addEntities('x', [L(0, 0, 100, 3), L(0, 10, 100, 12)]);
  assert.ok(tryAddConstraint(doc, { type: 'HOR', a: { id: a } }).ok);
  const r = tryAddConstraint(doc, { type: 'HOR', a: { id: a } });
  assert.ok(!r.ok && r.message.includes('gereksiz'));
  const v = tryAddConstraint(doc, { type: 'VER', a: { id: a } });
  assert.ok(!v.ok && v.message.includes('çelişiyor'));
  const d = tryAddConstraint(doc, { type: 'LEN', a: { id: b }, value: 40 });
  assert.ok(d.ok && d.c.name === 'd1' && d.message.includes('d1'));
  const d2 = tryAddConstraint(doc, { type: 'DX', a: { id: b }, value: 30 });
  assert.equal(d2.c.name, 'd2');
  assert.ok(!tryAddConstraint(doc, { type: 'TAN', a: { id: a }, b: { id: b } }).ok, 'iki çizgi teğet olamaz');
  assert.equal(doc.constraints.length, 3);
});

test('kimlik sayacı ve boyutsal ad üretimi', () => {
  const doc = new CadDocument();
  doc.constraints = [{ id: 5, type: 'LEN', a: { id: 1 }, value: 1 }, { id: 2, type: 'ANG', a: { id: 1 }, b: { id: 2 }, value: 3 }, { id: 3, type: 'RAD', a: { id: 3 }, value: 1, name: 'rad1' }];
  assert.equal(syncConstraintIds(doc), 5);
  assert.equal(ensureDimNames(doc), 2);
  assert.deepEqual(doc.constraints.map((c) => c.name), ['d1', 'ang1', 'rad1']);
});

test('.vcad: yeni türler, simetri çizgisi, ad/ifade ve parametreler korunur', () => {
  const doc = new CadDocument();
  const [a, b, m, c1] = doc.addEntities('x', [L(-10, 0, -5, 10), L(10, 1, 6, 9), L(0, -20, 0, 20), C(40, 0, 5)]);
  doc.addConstraint({ type: 'SYM', a: { id: a }, b: { id: b }, m: { id: m }, swap: false });
  doc.addConstraint({ type: 'DIA', a: { id: c1 }, value: 10, name: 'dia1' });
  setParam(doc, 'cap', '24');
  setParam(doc, 'dia1', 'cap / 2');
  assert.ok(near(doc.items.get(c1).e.radius, 6));
  const o = JSON.parse(JSON.stringify(doc.toNative()));
  const d2 = new CadDocument();
  d2.loadNative(o, 'x.vcad');
  const sym = d2.constraints.find((c) => c.type === 'SYM');
  assert.ok(sym && d2.items.get(sym.m.id).e.uid === doc.items.get(m).e.uid, 'simetri çizgisi eşlendi');
  assert.equal(getParamValue(d2, 'cap'), 24);
  assert.equal(d2.constraints.find((c) => c.type === 'DIA').expr, 'cap / 2');
  assert.ok(d2._cid >= 2, 'kimlik sayacı yüklemeden sonra güncel');
  const n = d2.addConstraint({ type: 'VER', a: { id: d2.order[2] } });
  assert.ok(n.id > Math.max(...d2.constraints.filter((c) => c !== n).map((c) => c.id)));
  setParam(d2, 'cap', '30');
  assert.ok(near(d2.items.get(d2.constraints.find((c) => c.type === 'DIA').a.id).e.radius, 7.5));
  // simetri çizgisi silinince kısıt da gider, geri alınca döner
  d2.constraints = d2.constraints.filter((c) => c !== n);
  const before = d2.constraints.length;
  d2.commit('sil', [{ id: sym.m.id, before: structuredClone(d2.items.get(sym.m.id).e), after: null }]);
  assert.equal(d2.constraints.length, before - 1);
  d2.undo();
  assert.equal(d2.constraints.length, before);
});

test('DXF 2004: VOLTCAD_GC XRECORD — kısıtlar (polyline parçası, simetri, FIX yay) ve parametreler gidiş-dönüş', () => {
  const doc = new CadDocument();
  const [p, l, m, arc] = doc.addEntities('x', [PL([[0, 0], [50, 0], [50, 30]], false), L(-10, 0, -5, 10), L(-20, -20, -20, 20), A(0, 100, 10, 0.5, 2)]);
  doc.addConstraint({ type: 'HOR', a: { id: p, s: 0 } });
  doc.addConstraint({ type: 'LEN', a: { id: p, s: 0 }, value: 50, name: 'd1' });
  doc.addConstraint({ type: 'COIN', a: { id: p, k: 'v0' }, b: { id: l, k: 'p0' } });
  doc.addConstraint({ type: 'PON', a: { id: l, k: 'p1' }, b: { id: m } });
  const fixA = buildConstraint(doc, 'FIX', [{ id: arc, kind: 'obj' }]);
  assert.deepEqual(Object.keys(fixA.value).sort(), ['c', 'ea', 'r', 'sa']);
  assert.ok(checkConstraint(doc, fixA).ok, 'yay sabitleme gereksiz değil');
  doc.addConstraint(fixA);
  setParam(doc, 'boy', '80');
  setParam(doc, 'd1', 'boy - 10');
  setParam(doc, 'açıklamalı', '2*boy', { desc: 'Türkçe açıklama ğüşıöç' });
  const txt = writeDxf2004(doc);
  assert.ok(txt.includes(GC_XRECORD));
  const back = reload(txt);
  assert.equal(back.constraints.length, 5);
  const byType = (t) => back.constraints.find((c) => c.type === t);
  assert.equal(byType('HOR').a.s, 0);
  assert.equal(byType('LEN').name, 'd1');
  assert.equal(byType('LEN').expr, 'boy - 10');
  assert.equal(byType('COIN').a.k, 'v0');
  const pe = back.items.get(byType('HOR').a.id).e;
  assert.equal(pe.type, 'LWPOLYLINE');
  assert.equal(back.items.get(byType('COIN').b.id).e.type, 'LINE');
  assert.ok(near(byType('FIX').value.r, 10) && near(byType('FIX').value.sa, 0.5));
  assert.deepEqual(getParams(back).map((q) => q.name), ['boy', 'açıklamalı']);
  assert.equal(getParams(back)[1].desc, 'Türkçe açıklama ğüşıöç');
  assert.equal(getParamValue(back, 'açıklamalı'), 160);
  assert.ok(maxResidual(workCopy(back), back.constraints) < 1e-6, 'geometri kısıtları sağlıyor');
  // yüklenen belgede çözüm ve parametre değişikliği çalışır
  setParam(back, 'boy', '100');
  assert.ok(near(len({ startPoint: pe.vertices[0], endPoint: back.items.get(byType('HOR').a.id).e.vertices[1] }), 90, 1e-6));
  // kısıtsız çizimde XRECORD yazılmaz; yükleme önceki kısıtları temizler
  const plain = new CadDocument();
  plain.addEntities('x', [L(0, 0, 1, 1)]);
  assert.ok(!writeDxf2004(plain).includes(GC_XRECORD));
  assert.equal(reload(writeDxf2004(plain)).constraints.length, 0);
});

test('XRECORD ayrıştırma: uzun ifade parçalanır, bozuk kayıtlar atlanır', () => {
  const doc = new CadDocument();
  const [a] = doc.addEntities('x', [L(0, 0, 10, 0)]);
  const long = Array.from({ length: 120 }, (_, i) => `p${i}`).join('+');
  doc.constraints = [{ id: 1, type: 'LEN', a: { id: a }, value: 10, name: 'd1', expr: long }, { id: 2, type: 'HOR', a: { id: 999 } }];
  doc.vcParams = [{ name: 'p', expr: '1', unit: 'len', desc: '' }];
  const pairs = gcRecordPairs(doc);
  assert.ok(pairs.filter(([c]) => c === 303).length >= 2);
  assert.ok(pairs.every(([c, v]) => typeof v !== 'string' || v.length <= 255));
  const rec = parseGcRecords(pairs.map(([code, value]) => ({ code, value })));
  assert.equal(rec.cons.length, 1, 'başvurusu olmayan kısıt yazılmaz');
  assert.equal(rec.cons[0].expr, long);
  assert.equal(rec.params[0].unit, 'len');
  assert.deepEqual(parseGcRecords([{ code: 300, value: 'CON' }, { code: 301, value: 'YOK' }]).cons, []);
  assert.equal(gcFromLibredwg(null), null);
});

test('araç yardımcıları: tıklamadan rol başvurusu, kısıt kurma, değer/ifade girişi', () => {
  const pl = PL([[0, 0], [10, 0], [10, 10]], false);
  assert.deepEqual(classifyRef(pl, 5, [10.1, 0.1], 'point', 0.5), { id: 5, k: 'v1', kind: 'point' });
  assert.deepEqual(classifyRef(pl, 5, [10.1, 5], 'line', 0.5), { id: 5, s: 1, kind: 'line' });
  assert.deepEqual(classifyRef(pl, 5, [9.9, 0.1], 'lp', 0.5), { id: 5, k: 'v1', kind: 'point' });
  assert.deepEqual(classifyRef(pl, 5, [5, 0.1], 'lp', 0.5), { id: 5, s: 0, kind: 'line' });
  assert.equal(classifyRef(pl, 5, [5, 0], 'circ', 0.5), null);
  assert.deepEqual(classifyRef(C(0, 0, 5), 6, [5, 0], 'point', 0.5), { id: 6, k: 'c', kind: 'point' });
  assert.deepEqual(classifyRef(A(0, 0, 5, 0, 1), 7, [5, 0], 'point', 0.5), { id: 7, k: 'p0', kind: 'point' });
  assert.deepEqual(classifyRef(A(0, 0, 5, 0, 3), 7, [0, 5], 'la', 0.5), { id: 7, kind: 'circ' });
  assert.deepEqual(classifyRef(L(0, 0, 9, 0), 8, [4, 0], 'any', 0.5), { id: 8, kind: 'obj' });
  const doc = new CadDocument();
  const [a, b, m] = doc.addEntities('x', [L(-10, 0, -5, 10), L(6, 9, 10, 1), L(0, -20, 0, 20)]);
  const sym = buildConstraint(doc, 'SYM', [{ id: a, kind: 'line' }, { id: b, kind: 'line' }, { id: m, kind: 'line' }]);
  assert.equal(sym.swap, true, 'uçlar çapraz eşlendi');
  assert.ok(checkConstraint(doc, sym).ok);
  addConstraintRef(doc, sym);
  assert.ok(near(doc.items.get(b).e.endPoint.x, 10) && near(doc.items.get(b).e.endPoint.y, 0));
  assert.equal(buildConstraint(doc, 'COIN', [{ id: a, k: 'p0', kind: 'point' }, { id: m, kind: 'line' }], 'obj').type, 'PON');
  setParam(doc, 'w', '12');
  assert.deepEqual(parseValueInput(doc, 'LEN', '25'), { value: 25 });
  assert.deepEqual(parseValueInput(doc, 'LEN', 'w*2'), { value: 24, expr: 'w*2' });
  assert.throws(() => parseValueInput(doc, 'LEN', '-5'), /Geçersiz/);
  assert.throws(() => parseValueInput(doc, 'LEN', 'yok+1'), /Tanımsız/);
  assert.deepEqual(parseValueInput(doc, 'DX', '0'), { value: 0 });
  assert.equal(glyphAnchor(PL([[0, 0], [10, 0]], false), { s: 0 }).x, 5);
  assert.equal(refPoint(A(0, 0, 2, Math.PI / 2, Math.PI), 'p1').x, -2);
});

test('etkileşimli araç: GCTANGENT ve DCLINEAR değer/ifade istemi (sahte düzenleyici)', () => {
  const doc = new CadDocument();
  const [l, c, k] = doc.addEntities('x', [L(0, 0, 100, 0), C(50, 20, 8), L(0, 50, 30, 50)]);
  const msgs = [];
  const ed = {
    doc, sel: new Set(), app: { message: (s) => msgs.push(s) }, tool: null, tol: (px) => px * 0.1,
    setPrompt(p) { this.prompt = p; }, finishTool() { this.tool = null; }, selectionChanged() {},
    hitCandidates(x, y, tol) {
      const out = [];
      for (const [id, it] of doc.items) {
        const e = it.e;
        let d = Infinity;
        if (e.type === 'LINE') { const dx = e.endPoint.x - e.startPoint.x, dy = e.endPoint.y - e.startPoint.y, t = Math.max(0, Math.min(1, ((x - e.startPoint.x) * dx + (y - e.startPoint.y) * dy) / (dx * dx + dy * dy))); d = Math.hypot(x - e.startPoint.x - t * dx, y - e.startPoint.y - t * dy); }
        if (e.type === 'CIRCLE') d = Math.abs(Math.hypot(x - e.center.x, y - e.center.y) - e.radius);
        if (d <= tol) out.push({ id, d });
      }
      return out.sort((p, q) => p.d - q.d);
    },
  };
  const tan = registry.constraintTool(ed, 'TAN');
  ed.tool = tan;
  assert.ok(tan.prompt.includes('TEĞET'));
  tan.onPoint([30, 0]);
  tan.onPoint([50, 28]);
  assert.equal(doc.constraints.length, 1);
  assert.ok(near(doc.items.get(c).e.center.y, 8), 'daire çizgiye teğet');
  assert.ok(msgs.at(-1).includes('Teğet kısıtı eklendi'));
  setParam(doc, 'boy', '45');
  const len1 = registry.constraintTool(ed, 'LEN');
  len1.onPoint([15, 50]);
  assert.ok(len1.prompt.includes('d1') && len1.prompt.includes('<30>'));
  assert.equal(len1.onValue('boy - 5'), true);
  assert.ok(near(len(doc.items.get(k).e), 40));
  assert.equal(doc.constraints.at(-1).expr, 'boy - 5');
  setParam(doc, 'boy', '65');
  assert.ok(near(len(doc.items.get(k).e), 60));
  // Enter ile ölçülen değer kabul edilir (iki yatay çizgi: 0°)
  const ang = registry.constraintTool(ed, 'ANG');
  ang.onPoint([30, 0]);
  ang.onPoint([15, 50]);
  assert.ok(ang.prompt.includes('ang1'));
  ang.finish();
  assert.equal(doc.constraints.at(-1).type, 'ANG', msgs.at(-1));
  assert.ok(near(doc.constraints.at(-1).value, 0));
  // 2Nokta seçeneği: iki noktayı yatay hizala (k'nin başı l'nin başıyla aynı yüksekliğe gelir)
  const kp = doc.items.get(k).e.startPoint;
  const hor = registry.constraintTool(ed, 'HOR');
  assert.equal(hor.onValue('2'), true);
  assert.ok(hor.prompt.includes('noktayı'));
  hor.onPoint([0, 0.1]);
  hor.onPoint([kp.x + 0.2, kp.y]);
  assert.ok(msgs.at(-1).includes('Yatay kısıtı eklendi'), msgs.at(-1));
  assert.ok(near(doc.items.get(k).e.startPoint.y, doc.items.get(l).e.startPoint.y));
  // uygun olmayan tıklama iletisi, aracın sürmesi
  const tan2 = registry.constraintTool(ed, 'TAN');
  tan2.onPoint([500, 500]);
  assert.ok(msgs.at(-1).includes('Uygun öğe yok'));
  assert.equal(tan2.refs.length, 0);
});

test('LISP: (getparam "ad") ve (setparam "ad" değer|"ifade")', async () => {
  const doc = new CadDocument();
  const [a] = doc.addEntities('x', [L(0, 0, 10, 0)]);
  doc.addConstraint({ type: 'LEN', a: { id: a }, value: 10, name: 'd1' });
  const out = [];
  const host = { doc, editor: { sel: new Set(), currentLayer: '0' }, print: (s) => out.push(s) };
  const lisp = new Lisp(host);
  for (const fn of registry.lispInstallers) fn(lisp, host);
  const ev = async (s) => show(await lisp.evalString(s));
  assert.equal(await ev('(getparam "d1")'), '10.0');
  assert.equal(await ev('(getparam "yok")'), 'nil');
  assert.equal(await ev('(setparam "en" 4)'), '4.0');
  assert.equal(await ev('(setparam "d1" "en * 5")'), '20.0');
  assert.ok(near(len(doc.items.get(a).e), 20));
  assert.equal(await ev('(setparam "en" 2.5)'), '2.5');
  assert.ok(near(len(doc.items.get(a).e), 12.5));
  assert.equal(await ev('(setparam "en" "d1 + 1")'), 'nil');
  assert.ok(out.join('').includes('Döngüsel'));
  assert.equal(await ev('(setparam "1x" 3)'), 'nil');
  assert.equal(await ev('(vc:constraint-dof)'), '3');
});

test('yerleşik araçtan eklenen eski biçim kısıtlar (k\'li çizgi, k:"c" daire) çözülür', () => {
  const doc = new CadDocument();
  const [a, b, c1, c2] = doc.addEntities('x', [L(0, 0, 100, 0), L(0, 20, 30, 50), C(0, 0, 5), C(3, 4, 9)]);
  doc.addConstraint({ type: 'PAR', a: { id: a, k: 'p0' }, b: { id: b, k: 'p1' } });
  doc.addConstraint({ type: 'EQ', a: { id: c1, k: 'c' }, b: { id: c2, k: 'c' } });
  assert.ok(near(doc.items.get(b).e.endPoint.y, doc.items.get(b).e.startPoint.y));
  assert.ok(near(doc.items.get(c2).e.radius, 5));
});

test('gösterim: kaplama çizer (durum renkleri), teşhis önbelleği değişince yenilenir; AUTOCONSTRAIN eylemi', async () => {
  const { diagFor, runAutoConstrain } = await import('../src/ext/constraints2.js');
  const doc = new CadDocument();
  const [a, b] = doc.addEntities('x', [L(0, 0, 100, 0.01), L(100, 0.01, 100, 50)]);
  doc.addConstraint({ type: 'FIX', a: { id: a }, value: { p0: { x: 0, y: 0 }, p1: { x: 100, y: 0 } } });
  const calls = [];
  const PROPS = new Set(['fillStyle', 'strokeStyle', 'font', 'lineWidth', 'globalAlpha', 'textBaseline', 'lineJoin']);
  const ctx = new Proxy({ measureText: (s) => ({ width: s.length * 6 }) }, {
    get: (t, k) => (k in t ? t[k] : typeof k === 'string' && !PROPS.has(k) ? (...args) => calls.push([k, ...args]) : undefined),
    set: (t, k, v) => { t[k] = v; if (k === 'fillStyle' || k === 'strokeStyle') calls.push([k, v]); return true; },
  });
  const r = { toScreen: (x, y) => [x, -y] };
  const ed = { doc, sel: new Set([a, b]), app: { message() {} }, selectionChanged() {} };
  assert.equal(registry.constraintOverlay(ctx, r, ed), true);
  assert.ok(calls.some(([k, v]) => k === 'fillStyle' && v === '#2e7d32'), 'sabit çizgi tam kısıtlı: yeşil');
  const d1 = diagFor(doc);
  assert.equal(diagFor(doc), d1, 'değişiklik yokken önbellek');
  const list = runAutoConstrain(ed);
  assert.ok(list.some((c) => c.type === 'COIN') && list.some((c) => c.type === 'PERP'), JSON.stringify(list));
  assert.notEqual(diagFor(doc), d1, 'belge değişince yeniden hesaplanır');
  assert.ok(diagSummary(diagFor(doc)).includes('serbestlik derecesi'));
  // çelişki kırmızı
  doc.constraints.push({ id: 99, type: 'LEN', a: { id: a }, value: 50 });
  doc.emit('change');
  calls.length = 0;
  registry.constraintOverlay(ctx, r, ed);
  assert.ok(calls.some(([k, v]) => k === 'fillStyle' && v === '#d32f2f'), 'çelişkili: kırmızı');
});
