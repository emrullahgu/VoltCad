// Bozuk dosya, dördüncü inceleme: geometrisi boş nesne, pafta denetimi, yarım pafta, tanımsız sahip, kayıtta geçersiz sayı
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CadDocument } from '../src/document.js';
import { readProject } from '../src/vcadrecover.js';
import { auditReport, auditFix } from '../src/block/audit.js';
import { makeAttdef } from '../src/block/core.js';
import { writeDxf2004, wroteBadNumbers } from '../src/dxf2004.js';
import { lossLines } from '../src/savefmt.js';
import { damageMessages, openGuardMessages } from '../src/ext/openguard.js';
import { recoverLines } from '../src/ext/recover.js';
import { parseDrawing } from '../src/parsecore.js';
import { fuzzLibreDwg } from './fuzz/targets.mjs';
import { writeDxf } from '../src/dxfwriter.js';
import { r12Report } from '../src/savefmt.js';
import { hasBadPoint, missingPoint } from '../src/entgeom.js';
import { dwgOutDoc } from '../src/ext/dwgout.js';

const P = (x, y) => ({ x, y, z: 0 });
const line = (x, layer = '0') => ({ type: 'LINE', layer, startPoint: P(x, 0), endPoint: P(x, 9) });
const ins = (name) => ({ type: 'INSERT', layer: '0', name, insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
const bytes = (o) => new TextEncoder().encode(typeof o === 'string' ? o : JSON.stringify(o)).buffer;
const project = (entities, x = {}) => ({ format: 'voltcad', version: 1, layers: [{ name: '0' }], blocks: [], entities, ...x });
const load = (o) => { const p = readProject(bytes(o)), d = new CadDocument(); d.loadNative(p.obj, 'x.vcad', { migrated: true }); return { p, d }; };

test('NaN koordinat .vcad kaydından sonra da bulunur: açılışta bildirilir, DENETLE nesneyi yakalar', () => {
  const a = new CadDocument(); a.addEntities('ç', [{ ...line(1), startPoint: P(NaN, 1) }, line(2)]);
  const { p, d } = load(a.toNative());
  assert.equal(p.damage.hollow, 1); assert.match(damageMessages(p.damage).join(' '), /1 nesnenin geometrisi eksik/);
  assert.equal(auditReport(d).total, 1);
  assert.ok(auditFix(d)); assert.equal(d.items.size, 1);
  assert.equal(load(d.toNative()).p.damage, undefined); // onarılan proje sağlamdır
});

test('zorunlu noktası olmayan nesne: DENETLE "sorun yok" demez', () => {
  for (const e of [{ type: 'LINE' }, { type: 'CIRCLE', radius: 3 }, { type: 'ELLIPSE', center: P(0, 0), axisRatio: 1, startAngle: 0, endAngle: 6 }, { type: 'LWPOLYLINE' }, { type: 'SPLINE' }, { type: 'POINT' }, { type: 'INSERT' }, { type: 'TEXT', text: 'a' }]) {
    const { p, d } = load(project([{ layer: '0', ...e }, line(1)]));
    assert.equal(p.damage?.hollow, 1, e.type); assert.equal(auditReport(d).total, 1, e.type);
  }
});

test('listesinde boş öğe olan ya da türü geçersiz nesne: denetim ve DXF kaydı durmaz', () => {
  const B = { blocks: [{ name: 'B', basePoint: P(0, 0), entities: [line(0)] }] };
  for (const e of [{ type: 'LWPOLYLINE', layer: '0', vertices: [null, P(1, 1), P(2, 2)] }, { type: 'HATCH', layer: '0', boundaryPaths: [null] }, { ...ins('B'), attribs: {} }, { type: 'constructor', layer: '0' }, { ...line(3), layer: 5 }]) {
    const { p, d } = load(project([e, line(1)], B));
    if (e.layer !== 5) assert.ok(p.damage, e.type);
    assert.equal(d.items.size, e.type === 'constructor' ? 1 : 2);
    assert.doesNotThrow(() => { auditReport(d); writeDxf2004(d); }, e.type);
  }
});

test('katman rengi metin olmayan proje: beyaz okunur ve bildirilir; denetim ve DXF kaydı durmaz', () => {
  for (const color of [-1, [], {}, true]) {
    const { p, d } = load(project([line(1)], { layers: [{ name: '0', color }] }));
    assert.equal(p.damage.broken, 1); assert.equal(d.layers.get('0').color, '#ffffff');
    assert.doesNotThrow(() => { auditReport(d); writeDxf2004(d); writeDxf(d); });
  }
  assert.equal(load(project([line(1)], { layers: [{ name: '0', color: '#ff0000' }] })).p.damage, undefined);
});

test('pafta içinde kesilen proje: son paftanın pencere listesi boş da olsa vardır', () => {
  const s = JSON.stringify(project([], { layouts: [{ name: 'P1', tab: 1, entities: [line(1), line(2)], viewports: [] }] }));
  const { d } = load(s.slice(0, s.lastIndexOf('{"type"') + 5));
  assert.equal(d.layouts[0].entities.length, 1); assert.deepEqual(d.layouts[0].viewports, []);
});

test('DENETLE paftaları da denetler; model ve pafta sekmesinde aynı sonuç, tek adımda geri alınır', () => {
  const make = () => {
    const d = new CadDocument();
    d.blocks.set('T', { name: 'T', basePoint: P(0, 0), entities: [makeAttdef({ tag: 'X', value: 'v', pt: [0, 0] })] });
    d.addEntities('ç', [line(1), ins('YOK')]);
    d.layouts = [1, 2].map((i) => ({ name: 'P' + i, tab: i, min: P(0, 0), max: P(420, 297), entities: [line(1), ins('YOK'), ins('T')], viewports: [] }));
    return d;
  };
  const totals = [];
  for (const pick of [(d) => d, (d) => d.paperDoc(d.layouts[1])]) {
    const d = make(), at = pick(d), docs = [d, ...d.layouts.map((L) => d.paperDoc(L))], rep = auditReport(at, d), n0 = at.undoStack.length;
    totals.push(rep.total);
    assert.equal(rep.rows.find((r) => r.fix === 'missingBlock').count, 3); assert.equal(rep.blocks.length, 2);
    assert.deepEqual(auditFix(at, { model: d }), { blocks: 2, entities: 3 });
    assert.equal(auditReport(at, d).total, 0); assert.deepEqual(docs.map((x) => x.items.size), [1, 2, 2]);
    assert.equal(at.undoStack.length, n0 + 1);
    at.undo(); assert.equal(auditReport(at, d).total, 5); assert.deepEqual(docs.map((x) => x.items.size), [2, 3, 3]);
    at.redo(); assert.equal(auditReport(at, d).total, 0);
  }
  assert.deepEqual(totals, [5, 5]);
  assert.match(recoverLines({ loss: [], found: 5, fixed: {}, n: 6, layers: 1 }).join(' '), /6 nesne/);
});

test('DXF kaydında geçersiz sayı 0 yazılırsa kayıttan önce söylenir; sonsuz değer dosyaya yazılmaz', () => {
  const d = new CadDocument(); d.addEntities('ç', [line(1)]);
  writeDxf2004(d); assert.equal(wroteBadNumbers(), false);
  d.addEntities('ç', [{ ...line(2), endPoint: P(Infinity, NaN) }]);
  assert.doesNotMatch(writeDxf2004(d), /NaN|Infinity/); assert.equal(wroteBadNumbers(), true);
  assert.match(lossLines({ badNums: true }).lost.join(), /0 yazılır/); assert.deepEqual(lossLines({}).lost, []);
});

test('sahibi (330) dosyada tanımlı olmayan nesne yerine konur ve bildirilir; hepsi böyleyse dışa aktarıcının yazımıdır', async () => {
  const { lib, consts } = await fuzzLibreDwg(), src = new CadDocument();
  src.addEntities('ç', Array.from({ length: 12 }, (_, i) => line(i)));
  const full = writeDxf2004(src), re = /(\nLINE\r?\n\s*5\r?\n[0-9A-F]+\r?\n\s*330\r?\n)[0-9A-F]+/g;
  const open = (s) => { const { log, warn, error } = console; console.log = console.warn = console.error = () => {}; try { return parseDrawing(lib, consts, 'x.dxf', new TextEncoder().encode(s).buffer); } finally { Object.assign(console, { log, warn, error }); } };
  assert.equal([...full.matchAll(re)].length, 12);
  assert.equal(open(full).damage, undefined);
  let k = 0; const one = open(full.replace(re, (m, a) => (k++ === 5 ? a + 'ABCDEF' : m)));
  assert.equal(one.entities.length, 12); assert.equal(one.damage.owners, 1);
  assert.match(openGuardMessages(one).join(' '), /1 nesnenin bağlı olduğu blok dosyada tanımlı değil/);
  const all = open(full.replace(re, '$1ABCDEF')); assert.equal(all.entities.length, 12); assert.equal(all.damage, undefined);
});

test('geçersiz yarıçap, köşe, ölçek, kot, eğri ve tarama noktası: açılışta, DENETLE ve DXF kaydında aynı sonuç', () => {
  const cases = [{ type: 'CIRCLE', center: P(0, 0), radius: NaN }, { type: 'LWPOLYLINE', vertices: [P(0, 0), P(NaN, 1), P(3, 3)] }, { type: 'LINE', startPoint: { x: 0, y: 0, z: NaN }, endPoint: P(1, 1) },
    { type: 'SPLINE', degree: 3, controlPoints: [P(0, 0), P(NaN, 1), P(2, 2), P(3, 3)], knots: [0, 0, 0, 0, 1, 1, 1, 1] }, { type: 'TEXT', text: 'a', startPoint: P(0, 0), textHeight: NaN }, { ...ins('B'), xScale: NaN },
    { type: 'HATCH', patternName: 'SOLID', solidFill: 1, boundaryPaths: [{ vertices: [P(0, 0), P(NaN, 1), P(2, 2)], isClosed: true }] }, { type: 'XLINE', position: P(NaN, 0), direction: P(1, 0) }];
  for (const e of cases) {
    const a = new CadDocument(); a.blocks.set('B', { name: 'B', basePoint: P(0, 0), entities: [line(0)] }); a.addEntities('ç', [{ layer: '0', ...e }, line(1)]);
    const { p, d } = load(a.toNative());
    assert.equal(p.damage?.hollow, 1, e.type);
    for (const x of [a, d]) { assert.equal(auditReport(x).total, 1, e.type); writeDxf2004(x); assert.equal(wroteBadNumbers(), true, e.type); assert.equal(r12Report(x).badNums, 1, e.type); }
  }
});

test('noktası eksik ya da çizgi tipi metin olmayan tek nesne kaydı durdurmaz (DXF ve R12); öteki nesneler yazılır', () => {
  for (const e of [...['LINE', 'CIRCLE', 'ARC', 'ELLIPSE', 'TEXT', 'MTEXT', 'POINT', 'SOLID', '3DFACE', 'ATTDEF', 'INSERT'].map((type) => ({ type, layer: '0' })), { ...line(3), lineType: -1 }]) {
    const { p, d } = load(project([e, line(1)])); assert.equal(p.damage.hollow, 1, e.type);
    for (const w of [writeDxf, writeDxf2004]) assert.match(w(d), /^LINE$/m, e.type);
  }
});

test('boş çizim ve yalnız paftası dolu çizim: denetim sorunsuz, kayıtta geçersiz sayı uyarısı çıkmaz', () => {
  const a = new CadDocument(), b = new CadDocument(); b.layouts = [{ name: 'P1', tab: 1, min: P(0, 0), max: P(420, 297), entities: [line(1)], viewports: [] }];
  for (const d of [a, b]) { assert.equal(auditReport(d).total, 0); assert.equal(auditFix(d), null); writeDxf2004(d); assert.equal(wroteBadNumbers(), false); assert.equal(r12Report(d).badNums, undefined); }
});

test('uygulama verisindeki null (bilinmeyen kot) bozuk geometri sayılmaz', () => {
  const e = { ...line(1), _uyg: { nokta: { x: 1, y: 2, z: null } } };
  assert.equal(missingPoint({ type: 'ATTDEF', text: { text: 'a', startPoint: P(1, 2) } }), ''); // DWG'den okunan öznitelik tanımı
  assert.equal(hasBadPoint(e), false); assert.equal(load(project([e])).p.damage, undefined);
});

test('DXF R12: sonsuz değer dosyaya yazılmaz, kayıt penceresi bildirir', () => {
  const d = new CadDocument(); d.addEntities('ç', [{ ...line(1), endPoint: P(Infinity, 0) }, { ...line(2), colorIndex: NaN }, { type: 'CIRCLE', layer: '0', center: P(0, 0), radius: Infinity }]);
  assert.doesNotMatch(writeDxf(d), /NaN|Infinity/); assert.match(lossLines(r12Report(d)).lost.join(), /0 yazılır/);
});

test('DWGOUT pafta sekmesinden de bütün çizimi yazar; yalnız paftası dolu çizim boş sayılmaz', () => {
  const d = new CadDocument(); d.layouts = [{ name: 'P1', tab: 1, min: P(0, 0), max: P(420, 297), entities: [line(1)], viewports: [] }];
  const paper = d.paperDoc(d.layouts[0]);
  assert.equal(dwgOutDoc({ doc: d, modelDoc: d }), d);
  d.addEntities('ç', [line(2), line(3)]);
  assert.equal(writeDxf2004(dwgOutDoc({ doc: paper, modelDoc: d })).match(/\nLINE\r?\n/g).length, 3);
  assert.equal(dwgOutDoc({ doc: new CadDocument(), modelDoc: new CadDocument() }), null);
});

// ---------------------------------------------------------------- DXF: satır düzeni bozulmayan sessiz kayıplar
const { lib, consts } = await fuzzLibreDwg();
const openDxf = (s) => { const { log, warn, error } = console; console.log = console.warn = console.error = () => {}; try { return parseDrawing(lib, consts, 'x.dxf', Uint8Array.from(Buffer.from(s, 'latin1')).buffer); } finally { Object.assign(console, { log, warn, error }); } };
const sample = (n) => fs.readFileSync(new URL('../samples/' + n, import.meta.url), 'latin1');

test('LAYOUT kaydı kayıp paftanın içeriği model uzayına düşmez, pencereleri silinmez; kayıp bildirilir', () => {
  const s = sample('layout_test.dxf'), read = (x) => { const db = openDxf(x), d = new CadDocument(); d.load(db, 'x.dxf'); return { db, model: d.items.size, sheets: d.layouts.map((L) => [L.entities.length, L.viewports.length]) }; };
  const full = read(s); assert.equal(full.db.damage, undefined); assert.deepEqual([full.model, full.sheets], [4, [[3, 2]]]);
  const cut = read(s.slice(0, s.search(/  0\r?\nSECTION\r?\n  2\r?\nOBJECTS/)) + '  0\nEOF\n');
  assert.deepEqual([cut.model, cut.sheets], [4, [[3, 2]]]);
  assert.match(openGuardMessages(cut.db).join(' '), /çizim eksik olabilir/);
});

test('birleşen iki nesne, boşlukla ezilen bölge, silinen ENTITIES başlığı ve birleşen tablo kaydı bildirilir', () => {
  const s = sample('test3d.dxf').replace(/\r\n/g, '\n'), count = (d) => d.entities.length, base = openDxf(s); assert.equal(base.damage, undefined);
  const a = s.indexOf('  0\n3DFACE\n'), b = s.indexOf('  0\n3DFACE\n', a + 5), body = s.indexOf(' 10\n', b); // ikinci yüzün başlığı silinir
  const merged = openDxf(s.slice(0, b) + s.slice(body)); assert.equal(count(merged), count(base) - 1); assert.ok(merged.damage);
  const v = s.indexOf('0.0\n', a) + 3, end = s.indexOf('\n', s.indexOf('  0\n3DFACE\n', v) + 200); // satır sonlarıyla birlikte boşluk
  assert.ok(openDxf(s.slice(0, v) + ' '.repeat(end - v) + s.slice(end)).damage);
  const h = s.indexOf('  0\nENDSEC\n  0\nSECTION\n  2\nENTITIES\n'); assert.ok(h > 0);
  assert.ok(openDxf(s.slice(0, h) + s.slice(h + '  0\nENDSEC\n  0\nSECTION\n  2\nENTITIES\n'.length)).damage);
  const L = sample('layout_test.dxf').replace(/\r\n/g, '\n'), x = L.indexOf('  0\nSTYLE\n', L.indexOf('  0\nSTYLE\n') + 5), y = L.indexOf('  2\n', x);
  const styles = openDxf(L.slice(0, x) + L.slice(y)); assert.equal(styles.styles.length, openDxf(L).styles.length - 1); assert.ok(styles.damage);
});
