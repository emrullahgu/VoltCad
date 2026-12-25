// İşçide geometri (src/perfworker.js): paketlenmiş ilkellerle doc.load sonucunun ana iş parçacığı yoluyla
// BİREBİR aynı olduğu (ilkel nesneleri anahtar sırasıyla, kutular, çizim sırası, uzamsal ızgara, sınırlar),
// yedek yolların (ölçüm farkı, süre sınırı, bozuk paket, yükleme kancası) doğru çalıştığı sınanır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import util from 'node:util';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { registry } from '../src/ext-api.js';
import { textWidth, textMeasureRaw, CAP } from '../src/geometry.js';
import {
  packGeometry, attachPrebuilt, releasePrebuilt, takePrebuilt, modelEntityMask, geomStats, F_PRIMS, F_MEASURE,
  onGeometryMessage, adoptWorkerGeometry, failGeometry, setGeomWorker, geomWorkerEnabled,
  GeomPacker, GeomAssembler, streamGeometry, stopGeometry, stopAllGeometry, geomStreamCount,
} from '../src/perfworker.js';
import { statsText } from '../src/ext/perfworker.js';
import { budget } from './_env.js';

const P = (x, y) => ({ x, y, z: 0 });

/** Çok türlü sentetik çizim (işçi çıktısı biçiminde) */
function syntheticDb() {
  const blocks = [
    { name: '*Model_Space', handle: 'MS', entities: [] },
    { name: '*Paper_Space', handle: 'PS', entities: [] },
    { name: 'SYM', basePoint: P(0, 0), entities: [
      { type: 'CIRCLE', layer: '0', center: P(0, 0), radius: 5 },
      { type: 'LINE', layer: '0', colorIndex: 0, startPoint: P(-5, 0), endPoint: P(5, 0) },
      { type: 'TEXT', layer: '0', text: 'S1', textHeight: 2, startPoint: P(6, -1) },
      { type: 'ATTDEF', layer: '0', tag: 'ETIKET', text: '', textHeight: 2, startPoint: P(6, -4) },
      { type: 'INSERT', layer: '0', name: 'INNER', insertionPoint: P(1, 1), xScale: 0.5, yScale: 0.5 },
    ] },
    { name: 'INNER', basePoint: P(0, 0), entities: [{ type: 'ARC', layer: '0', center: P(0, 0), radius: 3, startAngle: 0, endAngle: 2 }] },
  ];
  const ents = [];
  for (let i = 0; i < 40; i++) {
    const x = i * 37.5, y = (i % 7) * 21;
    ents.push({ type: 'LINE', layer: 'E-01', startPoint: P(x, y), endPoint: P(x + 10, y - 3), colorIndex: i % 3 ? 256 : 5, lineType: i % 4 ? '' : 'DASHED', lineweight: i % 5 });
    ents.push({ type: 'CIRCLE', layer: 'E-02', center: P(x, y + 5), radius: 2 + (i % 4), extrusionDirection: i % 6 ? undefined : { x: 0, y: 0, z: -1 } });
    ents.push({ type: 'ARC', layer: 'E-02', center: P(x, y), radius: 7, startAngle: i * 0.1, endAngle: i * 0.1 + 2.5 });
    ents.push({ type: 'LWPOLYLINE', layer: 'A-01', flag: i % 2, constantWidth: i % 9 ? 0 : 0.5, vertices: [{ x, y, bulge: i % 3 ? 0 : 0.4 }, { x: x + 5, y: y + 2 }, { x: x + 9, y: y - 1, bulge: -0.3 }] });
    ents.push({ type: 'LWPOLYLINE', layer: 'A-01', constantWidth: 0.8, vertices: [{ x, y: y + 9 }, { x: x + 6, y: y + 9 }] });
    ents.push({ type: 'TEXT', layer: 'T', text: `PRİZ ${i}`, textHeight: 2.5, rotation: (i % 4) * 0.5, startPoint: P(x, y + 12), halign: i % 3, valign: i % 2 ? 2 : 0, endPoint: P(x + 1, y + 12) });
    ents.push({ type: 'MTEXT', layer: 'T', text: 'Uzun açıklama {\\fArial|b1;kalın} satır\\Pikinci satır %%c25', textHeight: 1.8, rectWidth: i % 2 ? 20 : 0, insertionPoint: P(x, y + 20), attachmentPoint: 1 + (i % 9) });
    ents.push({ type: 'INSERT', layer: 'E-03', name: 'SYM', insertionPoint: P(x, y - 20), rotation: i * 0.3, xScale: 1 + (i % 2), yScale: 1 + (i % 2),
      attribs: i % 2 ? [{ type: 'ATTRIB', layer: 'E-03', tag: 'ETIKET', text: `D${i}`, textHeight: 2, startPoint: P(x + 6, y - 24) }] : undefined });
  }
  ents.push({ type: 'HATCH', layer: 'H', colorIndex: 3, solidFill: 0, patternName: 'ANSI31', boundaryPaths: [{ vertices: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 30 }, { x: 0, y: 30 }] }],
    definitionLines: [{ angle: Math.PI / 4, base: { x: 0, y: 0 }, offset: { x: -2.2, y: 2.2 }, dashLengths: [] }] });
  ents.push({ type: 'HATCH', layer: 'H', solidFill: 1, patternName: 'SOLID', boundaryPaths: [{ edges: [
    { type: 1, start: P(100, 0), end: P(150, 0) }, { type: 2, center: P(150, 15), radius: 15, startAngle: -Math.PI / 2, endAngle: Math.PI / 2, isCCW: true },
    { type: 1, start: P(150, 30), end: P(100, 30) }, { type: 3, center: P(100, 15), end: P(0, 15), lengthOfMinorAxis: 5, startAngle: Math.PI / 2, endAngle: 1.5 * Math.PI, isCCW: true }] }] });
  ents.push({ type: 'ELLIPSE', layer: 'G', center: P(300, 300), majorAxisEndPoint: P(40, 10), axisRatio: 0.4, startAngle: 0, endAngle: Math.PI * 2 });
  ents.push({ type: 'SPLINE', layer: 'G', degree: 3, fitPoints: [P(0, 400), P(30, 420), P(60, 390), P(90, 430)] });
  ents.push({ type: 'SPLINE', layer: 'G', degree: 2, controlPoints: [P(0, 450), P(30, 480), P(60, 440), P(90, 470)] });
  ents.push({ type: 'POINT', layer: 'G', position: P(-10, -10) });
  ents.push({ type: 'SOLID', layer: 'G', corner1: P(0, -50), corner2: P(10, -50), corner3: P(0, -40), corner4: P(10, -40) });
  ents.push({ type: '3DFACE', layer: 'G', flag: 2, corner1: P(20, -50), corner2: P(30, -50), corner3: P(30, -40), corner4: P(20, -40) });
  ents.push({ type: 'XLINE', layer: 'K', firstPoint: P(0, 0), unitDirection: P(1, 0) });
  ents.push({ type: 'RAY', layer: 'K', basePoint: P(0, 0), unitDirection: P(0, 1) });
  ents.push({ type: 'DIMENSION', layer: 'D', dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(80, 0), definitionPoint: P(80, 12), text: '<>' });
  ents.push({ type: 'LEADER', layer: 'D', isArrowheadEnabled: true, vertices: [P(0, 0), P(10, 10), P(20, 10)] });
  ents.push({ type: 'WIPEOUT', layer: 'W', position: P(200, 200), uVector: P(10, 0), vVector: P(0, 10), imageSize: P(1, 1) });
  ents.push({ type: 'IMAGE', layer: 'W', position: P(220, 200), uPixel: P(0.1, 0), vPixel: P(0, 0.1), imageSize: P(100, 50), _src: 'data:image/png;base64,AAAA', _opacity: 0.5 });
  ents.push({ type: 'MLINE', layer: 'W', flags: 2, vertices: [{ vertex: P(0, 600) }, { vertex: P(40, 600) }, { vertex: P(40, 640) }] });
  ents.push({ type: 'CIRCLE', layer: 'BOZUK', radius: 3 }); // merkez yok: tess hata verir → ana tarafta (uyarıyla) yeniden
  ents.push({ type: 'LINE', layer: 'X', isVisible: false, startPoint: P(0, 0), endPoint: P(1, 1) }); // ilkel yok, kutu yok
  ents.push({ type: 'VIEWPORT', layer: '0', viewportId: 2, status: 1 });
  ents.push({ type: 'LINE', layer: 'PAFTA', ownerBlockRecordSoftId: 'PS', startPoint: P(0, 0), endPoint: P(5, 5) });
  return {
    header: { INSUNITS: 4 },
    layers: [{ name: '0', colorIndex: 7 }, { name: 'E-01', colorIndex: 1 }],
    ltypes: [], styles: [{ name: 'Standard', font: 'arial.ttf', widthFactor: 1 }],
    blocks, layouts: [{ name: 'Model', br: 'MS' }, { name: 'Pafta1', br: 'PS', tab: 1 }],
    entities: ents,
  };
}

/** İşçi → ana iş parçacığı: postMessage gibi (structured clone + Transferable) */
function viaWorker(db, opts) {
  const { g, transfer } = packGeometry(structuredClone(db), opts);
  return structuredClone(g, { transfer });
}

function loadPlain(db) { const d = new CadDocument(); d.load(structuredClone(db), 'a.dxf'); return d; }
function loadPre(db, g) {
  const d = new CadDocument();
  const copy = structuredClone(db);
  const st = attachPrebuilt(copy, g);
  d.load(copy, 'a.dxf');
  return { d, st };
}

/** İki belgenin geometri durumu aynı mı: ilkel nesneleri (anahtar sırası dahil), kutular, sıra, ızgara */
function assertSameDoc(a, b, label = '') {
  assert.equal(a.items.size, b.items.size, label + ' öğe sayısı');
  const ia = [...a.items.values()], ib = [...b.items.values()];
  for (let i = 0; i < ia.length; i++) {
    const x = ia[i], y = ib[i];
    assert.ok(util.isDeepStrictEqual(x.prims, y.prims), `${label} ilkeller farklı: ${x.e.type} #${i}`);
    assert.ok(util.isDeepStrictEqual(x.bbox, y.bbox), `${label} kutu farklı: ${x.e.type} #${i}`);
    for (let k = 0; k < x.prims.length; k++) assert.deepEqual(Object.keys(y.prims[k]), Object.keys(x.prims[k]), `${label} anahtar sırası ${x.e.type}`);
    // sayılar bit düzeyinde (−0 dahil)
    for (let k = 0; k < x.prims.length; k++) for (const key of Object.keys(x.prims[k])) {
      const u = x.prims[k][key], v = y.prims[k][key];
      if (typeof u === 'number') assert.ok(Object.is(u, v), `${label} ${key}: ${u} ≠ ${v}`);
      if (Array.isArray(u) && typeof u[0] === 'number') assert.ok(u.every((n, j) => Object.is(n, v[j])), `${label} ${key} dizi`);
    }
  }
  assert.deepEqual(b.order.map((id) => b.items.get(id).e.uid ? 1 : 0).length, a.order.length);
  assert.equal(a.grid.size, b.grid.size, label + ' ızgara hücre boyu');
  assert.deepEqual([...a.grid.cells.keys()], [...b.grid.cells.keys()], label + ' ızgara hücreleri');
  const norm = (d) => [...d.grid.cells.values()].map((s) => [...s].map((id) => d.order.indexOf(id)));
  assert.deepEqual(norm(b), norm(a), label + ' ızgara içerikleri');
  assert.deepEqual(b.extents(false), a.extents(false), label + ' sınırlar');
  assert.deepEqual(b.extents(), a.extents(), label + ' görünür sınırlar');
}

function quietly(fn) { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } }

test('modelEntityMask: doc.load\'un model alanına eklediği nesnelerle aynı', () => {
  const db = syntheticDb();
  const mask = modelEntityMask(db);
  const d = quietly(() => loadPlain(db));
  const inserted = [...d.items.values()].map((it) => it.e.layer);
  const expected = db.entities.filter((_, i) => mask[i]).map((e) => e.layer);
  assert.deepEqual(inserted, expected);
  assert.equal(mask[db.entities.length - 1], 0); // pafta nesnesi
  assert.equal(mask[db.entities.length - 2], 0); // VIEWPORT
});

test('İşçi geometrisi: sentetik karma çizimde ana iş parçacığı yoluyla birebir aynı (ilkeller, kutular, ızgara, sınırlar)', () => {
  const db = syntheticDb();
  const g = viaWorker(db);
  assert.equal(g.failed, 1); // merkezi olmayan CIRCLE
  assert.ok(g.f64 instanceof Float64Array && g.offs instanceof Uint32Array);
  const a = quietly(() => loadPlain(db));
  const { d: b, st } = quietly(() => loadPre(db, g));
  assertSameDoc(a, b, 'sentetik');
  assert.equal(st.accepted, g.built);
  assert.equal(geomStats().taken, g.built);
  assert.equal(geomStats().extentsReused, false); // bozuk nesne ana tarafta kuruldu → sınırlar yeniden hesaplanır
  assert.ok(g.measuredEnts > 0 && st.measureOk);
  // hatalı nesne çıkarılınca sınırlar da işçiden alınır
  const db2 = syntheticDb(); db2.entities = db2.entities.filter((e) => e.layer !== 'BOZUK');
  const g2 = viaWorker(db2);
  const a2 = loadPlain(db2);
  const { d: b2 } = loadPre(db2, g2);
  assertSameDoc(a2, b2, 'sentetik-2');
  assert.equal(geomStats().extentsReused, true);
  // doc.load sonrası bağ çözülür: aynı nesne yeniden kurulursa tess kullanılır
  assert.equal(takePrebuilt(db2.entities[0]), null);
});

test('Hatch ilkeli: desen satırları (extras) ve desen matrisi korunur; görüntü ilkeli (img) sayı dizileriyle', () => {
  const db = syntheticDb(); db.entities = db.entities.filter((e) => e.layer !== 'BOZUK');
  const g = viaWorker(db);
  const { d: b } = loadPre(db, g);
  const h = [...b.items.values()].find((it) => it.e.type === 'HATCH');
  const f = h.prims[0];
  assert.equal(f.t, 'fill'); assert.equal(f.hatch, true);
  assert.deepEqual(f.lines, [{ angle: Math.PI / 4, base: { x: 0, y: 0 }, offset: { x: -2.2, y: 2.2 }, dashes: [] }]); // dashes: d2/hatch2 desen kesikleri
  assert.deepEqual(f.patternM, [1, 0, 0, 1, 0, 0]);
  const img = [...b.items.values()].find((it) => it.e.type === 'IMAGE').prims[0];
  assert.equal(img.t, 'img'); assert.deepEqual(img.o, [220, 200]);
  const wipe = [...b.items.values()].find((it) => it.e.type === 'WIPEOUT').prims[0];
  assert.equal(wipe.t, 'wipe');
  const x = [...b.items.values()].find((it) => it.e.type === 'XLINE').prims[0];
  assert.equal(x.infinite, true);
});

test('Yazı ölçümü farklıysa ölçüme bağlı nesneler ana iş parçacığında yeniden hesaplanır (sonuç yine aynı)', () => {
  const db = syntheticDb(); db.entities = db.entities.filter((e) => e.layer !== 'BOZUK');
  const g = viaWorker(db);
  assert.ok(g.mstr.length > 0);
  g.mw[0] += 1; // işçide farklı yazı tipi ölçümü benzetimi
  const a = loadPlain(db);
  const { d: b, st } = loadPre(db, g);
  assert.equal(st.measureOk, false);
  assert.equal(st.accepted, g.built - g.measuredEnts);
  assertSameDoc(a, b, 'ölçüm farkı');
  assert.equal(geomStats().extentsReused, false);
  // bayraklar: ölçüme bağlı her nesne F_PRIMS|F_MEASURE
  let m = 0; for (const fl of g.flags) if (fl & F_MEASURE) { m++; assert.ok(fl & F_PRIMS); }
  assert.equal(m, g.measuredEnts);
});

test('textMeasureRaw / textWidth: ham ölçüm ölçeklenmiş genişlikle tutarlı', () => {
  for (const s of ['', 'A', 'PRİZ 12', 'Ø25 ±0,1']) {
    assert.equal(textWidth(s, CAP), textMeasureRaw(s) / 100);
    assert.equal(textWidth(s, 2.5), (textMeasureRaw(s) / 100) * (2.5 / CAP));
  }
});

test('Süre sınırı: yalnız önek işçide, kalan ana tarafta; sonuç aynı, sınırlar ana tarafta', () => {
  const db = syntheticDb(); db.entities = db.entities.filter((e) => e.layer !== 'BOZUK');
  // çok küçük bütçe: ilk 512 nesneden sonra durur (sentetik çizim ~360 nesne → büyütülür)
  const big = structuredClone(db);
  for (let k = 0; k < 4; k++) big.entities.push(...structuredClone(db.entities.filter((e) => e.type !== 'VIEWPORT' && !e.ownerBlockRecordSoftId)));
  const g = viaWorker(big, { budgetMs: 1e-9 });
  assert.ok(g.to > 0 && g.to < big.entities.length, `to=${g.to}`);
  assert.equal(g.ext, null);
  assert.equal(g.last, true);
  assert.equal(g.flags.length, g.to);
  assert.equal(g.offs.length, g.to + 1);
  const a = loadPlain(big);
  const { d: b } = loadPre(big, g);
  assertSameDoc(a, b, 'bütçe');
  assert.equal(geomStats().extentsReused, false);
});

/** Akış: streamGeometry iletilerini postMessage gibi (structured clone + Transferable) toplar */
async function viaStream(db, opts = {}, onPost) {
  const msgs = [];
  await streamGeometry(opts.id ?? 1, structuredClone(db), (g, transfer) => {
    msgs.push(g === null ? null : structuredClone(g, { transfer }));
    onPost?.(msgs.length);
  }, opts);
  return msgs;
}
function assemble(msgs) { const A = new GeomAssembler(); for (const m of msgs) A.add(m); return A; }
function bigDb() {
  const db = syntheticDb(); db.entities = db.entities.filter((e) => e.layer !== 'BOZUK');
  const big = structuredClone(db);
  for (let k = 0; k < 3; k++) big.entities.push(...structuredClone(db.entities.filter((e) => e.type !== 'VIEWPORT' && !e.ownerBlockRecordSoftId)));
  return big;
}

test('Akış: çok parçalı geometri (ortak biçim/dize/extras tabloları) birleşince birebir aynı; sınırlar işçiden', async () => {
  const db = bigDb();
  const msgs = await viaStream(db, { partEnts: 97 });
  assert.ok(msgs.length > 5, `parça sayısı ${msgs.length}`);
  msgs.forEach((m, k) => assert.equal(m.seq, k));
  assert.equal(msgs.at(-1).last, true);
  assert.ok(msgs.slice(1).some((m) => m.shapes.length === 0), 'sonraki parçalar biçimleri yinelememeli');
  const A = assemble(msgs);
  assert.equal(A.bad, null); assert.equal(A.to, db.entities.length); assert.ok(A.ext);
  const a = loadPlain(db);
  const { d: b, st } = loadPre(db, A);
  assertSameDoc(a, b, 'akış');
  assert.equal(st.parts, msgs.filter((m) => m.to > m.from).length);
  assert.equal(geomStats().extentsReused, true);
  assert.equal(geomStats().taken, A.built);
  // tek parça ile aynı içerik
  const one = viaWorker(db);
  assert.equal(one.built, A.built); assert.deepEqual(one.ext, A.ext);
});

test('Akış: "dur" iletisi → işçi o ana kadarkini son parçayla kapatır; kalan ana tarafta, sonuç aynı', async () => {
  const db = bigDb();
  const msgs = await viaStream(db, { id: 41, partEnts: 50 }, (k) => { if (k === 3) stopGeometry(41); });
  const last = msgs.at(-1);
  assert.equal(last.last, true); assert.equal(last.to, last.from); // boş son parça
  assert.ok(last.to < db.entities.length && last.to >= 150);
  assert.equal(last.ext, null);
  const A = assemble(msgs);
  const a = loadPlain(db);
  const { d: b, st } = loadPre(db, A);
  assert.equal(st.done, last.to);
  assertSameDoc(a, b, 'dur');
  assert.equal(geomStats().extentsReused, false);
  // GEOMWORKER=2 (wait): "dur" yok sayılır, yeni ayrıştırma (stopAllGeometry) ise durdurur
  const all = await viaStream(db, { id: 42, partEnts: 50, wait: true }, (k) => { if (k === 2) stopGeometry(42); });
  assert.equal(all.at(-1).to, db.entities.length);
  const cut = await viaStream(db, { id: 43, partEnts: 50, wait: true }, (k) => { if (k === 2) stopAllGeometry(); });
  assert.ok(cut.at(-1).last && cut.at(-1).to < db.entities.length);
  // başka bir akışın kimliğiyle "dur": etkisiz
  const other = await viaStream(db, { id: 44, partEnts: 200 }, (k) => { if (k === 1) stopGeometry(999); });
  assert.equal(other.at(-1).to, db.entities.length);
});

test('Birleştirici: sıra dışı / eksik / bozuk parça → geçersiz (yedek yol)', async () => {
  const db = bigDb();
  const msgs = await viaStream(db, { partEnts: 120 });
  assert.ok(msgs.length >= 3);
  const swapped = [msgs[0], msgs[2], msgs[1], ...msgs.slice(3)];
  assert.ok(assemble(swapped).bad);
  assert.equal(attachPrebuilt(structuredClone(db), assemble(swapped)), null);
  assert.ok(assemble([msgs[0], ...msgs.slice(2)]).bad); // eksik parça
  assert.ok(assemble([null]).bad); // işçi hatası
  assert.ok(assemble([{ ...msgs[0], offs: new Uint32Array(3) }]).bad); // konum tablosu boyu
  assert.ok(assemble([{ ...msgs[0], v: 1 }]).bad); // eski sürüm
  const nonMono = structuredClone(msgs[0]); nonMono.offs[2] = nonMono.offs[1] + 1e6;
  assert.ok(assemble([nonMono]).bad);
  assert.ok(assemble([{ v: msgs[0].v, abandoned: true, seq: 0, last: true }]).bad); // bırakılmış akış
  // son parça gelmeden bağlanmaz
  assert.equal(attachPrebuilt(structuredClone(db), assemble(msgs.slice(0, 2))), null);
});

test('GeomPacker.step: parça sınırları ve bayraklar nesne sırasıyla', () => {
  const db = syntheticDb();
  const P = new GeomPacker(structuredClone(db));
  const r1 = P.step({ maxEnts: 10 }).msg;
  assert.equal(r1.from, 0); assert.equal(r1.to, 10); assert.equal(r1.flags.length, 10); assert.equal(r1.last, false);
  const r2 = P.step({ stop: true }).msg;
  assert.equal(r2.from, 10); assert.equal(r2.to, 10); assert.equal(r2.last, true); assert.equal(r2.ext, null);
});

test('Bozuk paket ya da uyumsuz çizim: yedek yol (tess) ve aynı sonuç', () => {
  const db = syntheticDb(); db.entities = db.entities.filter((e) => e.layer !== 'BOZUK');
  const a = loadPlain(db);
  // sürüm / nesne sayısı uyuşmazlığı: bağlanmaz
  const g0 = viaWorker(db);
  assert.equal(attachPrebuilt({ entities: [] }, g0), null);
  assert.equal(attachPrebuilt(structuredClone(db), { ...g0, v: 99 }), null);
  // biçim tablosu bozuk: bağlanamaz (adoptWorkerGeometry bunu yakalar)
  assert.throws(() => attachPrebuilt(structuredClone(db), { ...viaWorker(db), shapes: [[['__proto__', 'n']]] }));
  // akış bozuk: çözme hatası → kalan her şey tess ile
  const g = viaWorker(db);
  g.offs.fill(g.f64.length - 1, 5); // 5. nesneden sonrası anlamsız konum
  const { d: b } = quietly(() => loadPre(db, g));
  assertSameDoc(a, b, 'bozuk akış');
  assert.ok(geomStats().decodeError);
  releasePrebuilt();
});

test('Yükleme kancası nesne ekler / yeniden kurarsa sınırlar ana tarafta hesaplanır; sonuç aynı', () => {
  const db = syntheticDb(); db.entities = db.entities.filter((e) => e.layer !== 'BOZUK');
  const hook = (raw, doc) => { const it = doc.items.get(doc.order[0]); it.e.endPoint = P(5000, 5000); doc._build(it); };
  registry.loadHooks.push(hook);
  try {
    const a = loadPlain(db);
    const { d: b } = loadPre(db, viaWorker(db));
    assertSameDoc(a, b, 'kanca');
    assert.equal(geomStats().extentsReused, false);
    assert.equal(b.items.get(b.order[0]).bbox[2], 5000); // kancanın yeniden kurduğu nesne
  } finally { registry.loadHooks.splice(registry.loadHooks.indexOf(hook), 1); }
});

test('Mesajlaşma: geometri önce ya da sonra gelebilir; işçi çökerse geometrisiz sürer; bayrak', async () => {
  const db = syntheticDb(); db.entities = db.entities.filter((e) => e.layer !== 'BOZUK');
  // önce geometri gelir
  assert.equal(onGeometryMessage({ id: 7, ok: true, db: {} }), false); // çizim iletisi: dokunulmaz
  assert.equal(onGeometryMessage({ id: 7, geom: viaWorker(db) }), true);
  let res = { id: 7, geom: 'pending', db: structuredClone(db) };
  let st = await adoptWorkerGeometry(res);
  assert.ok(st && st.accepted > 0);
  const d = new CadDocument(); d.load(res.db, 'x'); // bağ doc.load sonunda çözülür
  assertSameDoc(loadPlain(db), d, 'mesaj');
  // sonra gelir
  res = { id: 8, geom: 'pending', db: structuredClone(db) };
  const p = adoptWorkerGeometry(res);
  setTimeout(() => onGeometryMessage({ id: 8, geom: viaWorker(db) }), 5);
  st = await p; assert.ok(st);
  releasePrebuilt();
  // işçi hata: null
  res = { id: 9, geom: 'pending', db: structuredClone(db) };
  const p2 = adoptWorkerGeometry(res);
  failGeometry();
  assert.equal(await p2, null);
  // paketleme hatası iletisi (geom: null)
  res = { id: 10, geom: 'pending', db: structuredClone(db) };
  const p3 = adoptWorkerGeometry(res);
  onGeometryMessage({ id: 10, geom: null });
  assert.equal(await p3, null);
  assert.match(statsText(null), /kullanılmadı/);
  // geometri istenmemiş yanıt
  assert.equal(await adoptWorkerGeometry({ id: 11, db: {} }), null);
  // bayrak
  assert.equal(geomWorkerEnabled(), 2); // varsayılan: tüm model işçide, ana taraf bekler
  assert.equal(setGeomWorker(0), 0); assert.equal(setGeomWorker(1), 1); assert.equal(setGeomWorker('x'), 2);
});

test('Mesajlaşma (akış): ana taraf hazır olunca "dur" gönderir, son parçayı bekler; geç parçalar atılır', async () => {
  const db = bigDb();
  const msgs = await viaStream(db, { partEnts: 100 });
  // GEOMWORKER=1: ilk iki parça gelmiş, ana taraf hazır → geomStop; işçi kalan parçaları + sonu gönderir
  onGeometryMessage({ id: 100, geom: msgs[0] });
  onGeometryMessage({ id: 100, geom: msgs[1] });
  const sent = [];
  const res = { id: 100, geom: 'pending', geomMode: 1, db: structuredClone(db) };
  const p = adoptWorkerGeometry(res, (m) => { sent.push(m); setTimeout(() => { for (const m2 of msgs.slice(2)) onGeometryMessage({ id: 100, geom: m2 }); }, 3); });
  const st = await p;
  assert.deepEqual(sent, [{ geomStop: 100 }]);
  assert.ok(st && st.accepted > 0 && st.waitMs >= 0);
  const d = new CadDocument(); d.load(res.db, 'x');
  assertSameDoc(loadPlain(db), d, 'akış mesajı');
  // aynı / eski kimliğe geç gelen parça: işlenmez (true döner, bellekte tutulmaz)
  assert.equal(onGeometryMessage({ id: 100, geom: msgs[0] }), true);
  assert.equal(onGeometryMessage({ id: 99, geom: msgs[0] }), true);
  // GEOMWORKER=2: "dur" gönderilmez, son parça beklenir
  const sent2 = [];
  const res2 = { id: 101, geom: 'pending', geomMode: 2, db: structuredClone(db) };
  const p2 = adoptWorkerGeometry(res2, (m) => sent2.push(m));
  setTimeout(() => { for (const m of msgs) onGeometryMessage({ id: 101, geom: m }); }, 3);
  const st2 = await p2;
  releasePrebuilt();
  assert.deepEqual(sent2, []);
  assert.equal(st2.done, db.entities.length);
});

test('GEOMWORKER sistem değişkeni ve PERFWORKER komutu kayıtlı', () => {
  assert.ok(registry.sysvars.GEOMWORKER);
  assert.equal(registry.commands.GEOMWORKER, 'geomworker');
  assert.equal(registry.commands.PERFWORKER, 'perfworkerinfo');
  assert.equal(registry.commands.ISCIBILGI, 'perfworkerinfo');
  assert.throws(() => registry.sysvars.GEOMWORKER.normalize('5'));
  assert.equal(registry.sysvars.GEOMWORKER.normalize('2'), 2);
});

// ---- gerçek dosyalar (libredwg) ----
const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
function parseSample(file) {
  const buf = fs.readFileSync(new URL('../samples/' + file, import.meta.url));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
  const ptr = lib.dwg_read_data(ab, /dxf$/i.test(file) ? Dwg_File_Type.DXF : Dwg_File_Type.DWG);
  const raw = lib.convert(ptr); lib.dwg_free(ptr);
  normalizeLibredwg(raw);
  return {
    header: raw.header, layers: raw.tables.LAYER.entries, ltypes: raw.tables.LTYPE.entries, styles: raw.tables.STYLE?.entries || [],
    blocks: raw.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })),
    layouts: (raw.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })),
    entities: raw.entities,
  };
}
for (const file of fs.readdirSync(new URL('../samples/', import.meta.url)).filter((f) => /\.(dxf|dwg)$/i.test(f))) {
  test(`Örnek dosya ${file}: işçi geometrisiyle yükleme birebir aynı`, () => {
    const db = parseSample(file);
    const a = quietly(() => loadPlain(db));
    const g = viaWorker(db);
    const { d: b, st } = quietly(() => loadPre(db, g));
    assertSameDoc(a, b, file);
    assert.equal(st.accepted + g.failed, modelEntityMask(db).reduce((s, v) => s + v, 0));
    // paftalar (paperDoc) etkilenmez
    for (let i = 0; i < a.layouts.length; i++) assertSameDoc(a.paperDoc(a.layouts[i]), b.paperDoc(b.layouts[i]), file + ' pafta');
  });
}

// ---- d2/perfworker-fix: inceleme bulguları için gerileme sınamaları ----
test('XATTACH vb. ayrıştırmalar işçiden geometri istemez; yalnız openBuffer ister (main.js)', () => {
  const src = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(src.includes('function parse(name, buffer, geom = 0)'), 'parse varsayılanı: geometri yok');
  assert.ok(src.includes('postMessage({ id, name, buffer, geom }'));
  assert.equal(src.split('geomWorkerEnabled()').length - 1, 1, 'geomWorkerEnabled yalnız openBuffer çağrısında');
  const ob = src.indexOf('async function loadBuffer');
  assert.ok(ob >= 0 && src.indexOf('await parse(name, buffer, geomWorkerEnabled())', ob) - ob < 900, 'openBuffer geometri ister');
  assert.ok(src.includes('await parse(f.name, f.data)'), 'XATTACH: geometrisiz ayrıştırma');
});

test('Bağlanmayan akışlar ana tarafta birikmez (eski kimliğin parçaları bırakılır)', async () => {
  const db = bigDb();
  const msgs = await viaStream(db, { partEnts: 100 });
  for (const id of [301, 302, 303]) {
    for (const m of msgs) onGeometryMessage({ id, geom: structuredClone(m) });
    assert.equal(geomStreamCount(), 1, 'yalnız en yeni akış tutulur: ' + id);
  }
  // eski kimliğin geç parçası yeniden kayıt açmaz
  assert.equal(onGeometryMessage({ id: 302, geom: msgs[0] }), true);
  assert.equal(geomStreamCount(), 1);
  // bekleyen eski bağlama: yeni akış başlayınca geometrisiz (null) ve hemen sürer
  const p = adoptWorkerGeometry({ id: 304, geom: 'pending', geomMode: 2, db: structuredClone(db) }, null, { idleMs: 60000 });
  onGeometryMessage({ id: 305, geom: msgs[0] });
  assert.equal(await p, null);
  failGeometry();
  assert.equal(geomStreamCount(), 0);
});

test('Parça süre sınırı her nesneden sonra denetlenir (yavaş INSERT dizisi tek parçada birikmez)', () => {
  const P = (x, y) => ({ x, y, z: 0 });
  const blk = { name: 'AGIR', basePoint: P(0, 0), entities: [] };
  for (let k = 0; k < 400; k++) blk.entities.push({ type: 'CIRCLE', layer: '0', center: P(k, k), radius: 1 + (k % 5) });
  const ents = [];
  for (let i = 0; i < 1500; i++) ents.push({ type: 'INSERT', layer: '0', name: 'AGIR', insertionPoint: P(i * 10, 0), rotation: i * 0.01 });
  const db = { blocks: [{ name: '*Model_Space', handle: 'MS', entities: [] }, blk], entities: ents, layouts: [], styles: [] };
  const pk = new GeomPacker(db);
  const t0 = performance.now();
  const { msg } = pk.step({ maxMs: 2 });
  const dt = performance.now() - t0;
  assert.ok(msg.to - msg.from >= 1, 'en az bir nesne');
  assert.ok(msg.to - msg.from < 512, 'eski 512 nesnelik denetim aralığı aşılmamalı: ' + (msg.to - msg.from));
  assert.equal(msg.last, false);
  assert.ok(dt < budget(500), 'parça süresi bütçeye yakın kalmalı: ' + dt.toFixed(1) + ' ms');
});

test('GEOMWORKER=2 bekleme süresi dolunca zorlamalı "dur": işçi akışı arka planda sürmez', async () => {
  const db = bigDb();
  // ana taraf: süre dolar → {geomStop, force} gönderilir, sonuç null (yedek yol)
  const sent = [];
  const st = await adoptWorkerGeometry({ id: 400, geom: 'pending', geomMode: 2, db: structuredClone(db) }, (m) => sent.push(m), { idleMs: 20 });
  assert.equal(st, null);
  assert.deepEqual(sent, [{ geomStop: 400, force: true }]);
  // işçi: wait akışı zorlamalı dur ile kesilir (zorlamasız "dur" yok sayılır — mevcut sınama)
  const cut = await viaStream(db, { id: 401, partEnts: 50, wait: true }, (k) => { if (k === 2) stopGeometry(401, true); });
  assert.ok(cut.at(-1).last && cut.at(-1).to < db.entities.length, 'akış durdu');
  // başka kimliğe zorlamalı dur: etkisiz
  const other = await viaStream(db, { id: 402, partEnts: 200, wait: true }, (k) => { if (k === 1) stopGeometry(999, true); });
  assert.equal(other.at(-1).to, db.entities.length);
});

test('GEOMWORKER: boş değer 0 (kapalı) sayılmaz, eski ayar korunur', async () => {
  await import('../src/ext/perfworker.js');
  const { setSysvar, getSysvar } = await import('../src/ext-api.js');
  const was = getSysvar('GEOMWORKER');
  try {
    setSysvar('GEOMWORKER', 2);
    for (const v of ['', '  ', null, undefined]) {
      assert.throws(() => setSysvar('GEOMWORKER', v), /GEOMWORKER/, JSON.stringify(v));
      assert.equal(getSysvar('GEOMWORKER'), 2);
    }
    assert.equal(setSysvar('GEOMWORKER', '0'), 0); // açıkça yazılan 0 geçerlidir
  } finally { setSysvar('GEOMWORKER', was); }
});
