// rc.8 eğimli arazi, paket 2: çizimdeki arazi kaynağının toplanması (src/pv/terrainsrc.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { setLang } from '../src/i18n.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { openDxf } from './fixtures/u2-10a.mjs';
import { collectTerrain, layerCensus, isSourceEntity, terrainKind, heightText, KIND } from '../src/pv/terrainsrc.js';
import { pointEntities, faceEntities, readLandXml } from '../src/pv/terrainio.js';

const close = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const ALL = ['point', 'insert', 'contour', 'break', 'face', 'text'];
const rec = (o = {}, rule = {}) => ({ id: 'ar-1', name: 'Mevcut', rule: { layers: ['KOT'], kinds: ALL, textLayer: null, textDist: null, ...rule }, zUnit: 'dwg', maxEdge: null, zErr: null, zeroZ: '', dupRule: '', outK: 8, accept: null, tol: 0.01, file: null, ...o });
const docOf = (ents, blocks = {}) => { const d = new CadDocument(); d.units = 6; for (const [n, entities] of Object.entries(blocks)) d.blocks.set(n, { name: n, basePoint: { x: 0, y: 0, z: 0 }, entities }); d.addEntities('x', ents); return d; };
const X = 482000.123, Y = 4420000.456;
const pt = (x, y, z, layer = 'KOT') => ({ type: 'POINT', layer, colorIndex: 256, position: { x, y, z } });
const ins = (x, y, z, o = {}) => ({ type: 'INSERT', layer: 'KOT', colorIndex: 256, name: 'NOKTA', insertionPoint: { x, y, z }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...o });
const txt = (x, y, text, layer = 'KOTYAZI') => ({ type: 'TEXT', layer, colorIndex: 256, text, startPoint: { x, y }, endPoint: { x: 0, y: 0 }, textHeight: 1, rotation: 0, xScale: 1 });
const lw = (v, z, o = {}) => ({ type: 'LWPOLYLINE', layer: 'KOT', colorIndex: 256, flag: 0, constantWidth: 0, elevation: z, vertices: v.map(([x, y, bulge = 0]) => ({ x, y, bulge })), ...o });
const p3 = (v, o = {}) => ({ type: 'POLYLINE3D', layer: 'KOT', colorIndex: 256, flag: 8, vertices: v.map(([x, y, z, flag = 32]) => ({ x, y, z, flag })), ...o });
const face = (a, b, c, d = c) => { const q = ([x, y, z]) => ({ x, y, z }); return { type: '3DFACE', layer: 'KOT', colorIndex: 256, corner1: q(a), corner2: q(b), corner3: q(c), corner4: q(d) }; };
const rows = (r) => Array.from({ length: r.kind.length }, (_, i) => [...r.pts.slice(3 * i, 3 * i + 3)]);
const SYMBOL = { NOKTA: [pt(0, 0, 0, '0'), { type: 'CIRCLE', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 0.3 }] };

test('haritacı çizimi: nokta, sembol, eğri, kırık hat, yüz; metre ve milimetre aynı metre sonucunu verir', () => {
  const at = (s) => docOf([pt(X * s, Y * s, 951.23 * s), ins((X + 5) * s, Y * s, 952.5 * s), lw([[X * s, Y * s], [(X + 10) * s, Y * s], [(X + 10) * s, (Y + 10) * s]], 955 * s),
    p3([[X * s, Y * s, 960 * s], [(X + 1) * s, Y * s, 961 * s], [0, 0, 0, 16]]), { type: 'LINE', layer: 'KOT', startPoint: { x: X * s, y: Y * s, z: 1 * s }, endPoint: { x: (X + 1) * s, y: Y * s, z: 2 * s } }], SYMBOL);
  const r = collectTerrain(at(1), rec(), 1), m = collectTerrain(at(1000), rec(), 0.001);
  assert.deepEqual([...r.kind], [KIND.point, KIND.point, KIND.contour, KIND.contour, KIND.contour, KIND.brk, KIND.brk, KIND.brk, KIND.brk]);
  assert.deepEqual([...r.segs], [2, 3, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual([r.count.point, r.count.insert, r.count.contour, r.count.brk], [1, 1, 1, 2]);
  assert.deepEqual([r.zero, r.inBlock, r.badText, r.farText], [0, 0, 0, 0]); // tek noktalı sembol "blok içinde arazi" değildir
  assert.deepEqual([...r.ids], [0, 1, 2, 2, 2, 3, 3, 4, 4]);
  m.pts.forEach((v, i) => close(v, r.pts[i], 1e-6));
  assert.equal(m.key, r.key);
  const zm = collectTerrain(docOf([pt(X * 1000, Y * 1000, 951.23)]), rec({ zUnit: 'm' }), 0.001);
  close(zm.pts[2], 951.23); close(zm.pts[0], X, 1e-6);
});

test('eğri: ters ve eğik normal, yay, kapalı çizgi, aynı kotlu 3B çizgi, SPLINE', () => {
  const inv = collectTerrain(docOf([lw([[-10, 5], [-20, 5]], -950, { extrusionDirection: { x: 0, y: 0, z: -1 } })]), rec(), 1);
  assert.deepEqual(rows(inv), [[10, 5, 950], [20, 5, 950]]);
  const tilt = collectTerrain(docOf([lw([[0, 0], [0, 10]], 5, { extrusionDirection: { x: 0.6, y: 0, z: 0.8 } })]), rec(), 1); // OCS X = +Y
  assert.deepEqual([tilt.count.brk, tilt.count.contour], [1, 0]);
  close(tilt.pts[0], 3); close(tilt.pts[2], 4); close(Math.hypot(...[0, 1, 2].map((i) => tilt.pts[3 + i] - tilt.pts[i])), 10);
  const arc = collectTerrain(docOf([lw([[0, 0, 1], [10, 0], [10, 20]], 950)]), rec(), 1); // yarım daire r 5
  assert.ok(arc.kind.length > 10); assert.equal(arc.segs.length / 2, arc.kind.length - 1);
  for (const [x, y, z] of rows(arc).slice(0, -1)) { close(Math.hypot(x - 5, y), 5); assert.equal(z, 950); }
  assert.deepEqual(rows(arc).at(-2), [10, 0, 950]); // gerçek köşe tam
  const ring = collectTerrain(docOf([lw([[0, 0], [10, 0], [10, 10]], 950, { flag: 1 }), lw([[0, 0], [10, 0], [10, 10], [0, 0]], 951)]), rec(), 1);
  assert.deepEqual([...ring.segs], [0, 1, 1, 2, 2, 0, 3, 4, 4, 5, 5, 3]);
  assert.equal(collectTerrain(docOf([p3([[0, 0, 950], [5, 0, 950]])]), rec(), 1).count.contour, 1);
  assert.equal(collectTerrain(docOf([p3([[0, 0, 950], [5, 0, 950]])]), rec({}, { kinds: ['break'] }), 1).kind.length, 0);
  const sp = { type: 'SPLINE', layer: 'KOT', flag: 8, degree: 3, knots: [0, 0, 0, 0, 1, 1, 1, 1], controlPoints: [0, 1, 2, 3].map((i) => ({ x: X + i, y: Y + i * i, z: 958 })), fitPoints: [] };
  const s = collectTerrain(docOf([sp]), rec(), 1);
  assert.equal(s.count.contour, 1); assert.ok(s.kind.length > 4); close(s.pts[2], 958, 1e-6);
});

test('yüz: dörtgen iki, üçgen bir üçgen; ortak köşe birleşir; sıfır alan sayılır; düşey yüz kalır', () => {
  const r = collectTerrain(docOf([face([0, 0, 1], [10, 0, 2], [10, 10, 3], [0, 10, 4]), face([10, 0, 2], [20, 0, 5], [10, 10, 3]), face([0, 0, 1], [5, 0, 1], [10, 0, 1]), face([0, 0, 1], [0, 0, 9], [10, 0, 1])]), rec(), 1);
  assert.deepEqual([...r.faces.slice(0, 9)], [0, 1, 2, 0, 2, 3, 1, 4, 2]);
  assert.equal(r.faces.length, 12); assert.equal(r.count.zeroFace, 1); assert.equal(r.count.face, 4);
  assert.ok([...r.kind].every((k) => k === KIND.face)); assert.equal(r.segs.length, 0);
  // büyük ağ: köşe tablosu büyür, köşe sayısı ızgaranınkidir
  const F = []; for (let i = 0; i < 60; i++) for (let j = 0; j < 60; j++) { const q = (a, b) => [X + a, Y + b, 950 + 0.1 * a * b]; F.push(face(q(i, j), q(i + 1, j), q(i + 1, j + 1), q(i, j + 1))); }
  const g = collectTerrain(docOf(F), rec(), 1);
  assert.equal(g.kind.length, 61 * 61); assert.equal(g.faces.length, 3 * 7200);
});

test('kot 0: sayılır, karar yoksa alınmaz; tümü 0 ayrıca bildirilir', () => {
  const d = docOf([pt(0, 0, 0), pt(5, 0, 950), lw([[0, 0], [9, 0]], 0), face([0, 0, 0], [1, 0, 0], [0, 1, 0]), p3([[0, 0, 0], [5, 5, 950]])]);
  for (const zeroZ of ['', 'skip']) { const r = collectTerrain(d, rec({ zeroZ }), 1); assert.deepEqual([r.zero, r.count.zeroContour, r.count.zeroVertex, r.kind.length, r.count.point], [3, 1, 1, 3, 1]); }
  const u = collectTerrain(d, rec({ zeroZ: 'use' }), 1);
  assert.deepEqual([u.zero, u.kind.length, u.allZero], [3, 9, false]);
  assert.equal(collectTerrain(docOf([pt(0, 0, 0), pt(1, 0, 0)]), rec({ zeroZ: 'use' }), 1).allZero, true);
  assert.equal(collectTerrain(docOf([]), rec(), 1).allZero, false);
});

test('kot yazısı: yalnız seçilen katman, tek sayı, uzaklık sınırı', () => {
  const T = (o) => rec({}, { textLayer: 'KOTYAZI', textDist: 2, ...o });
  const E = [pt(0, 0, 0), ins(20, 0, 0), pt(40, 0, 0), pt(60, 0, 950), txt(0.5, 0.3, '951,23'), txt(20.5, 0, '+952.10'), txt(45, 0, '953.00'), txt(60.5, 0, '954.00'), txt(1, 0, '1024 A'), txt(1, 0, '951.23 m'), txt(0.1, 0, '999.00', 'NOKTA-NO')];
  const r = collectTerrain(docOf(E, SYMBOL), T(), 1);
  assert.deepEqual(rows(r), [[0, 0, 951.23], [20, 0, 952.1], [60, 0, 950]]);
  assert.deepEqual([...r.kind], [KIND.text, KIND.text, KIND.point]);
  assert.deepEqual([r.zero, r.badText, r.farText, r.count.text, r.count.textHasZ], [1, 2, 2, 2, 1]);
  assert.equal(collectTerrain(docOf(E, SYMBOL), T({ textDist: null }), 1).farText, 4); // sınır girilmedi: yazı kullanılmaz
  assert.equal(collectTerrain(docOf(E, SYMBOL), T({ kinds: ['point', 'insert'] }), 1).count.text, 0);
  assert.deepEqual(rows(collectTerrain(docOf(E, SYMBOL), T({ kinds: ['text'] }), 1)), [[0, 0, 951.23], [20, 0, 952.1]]);
  const mt = { type: 'MTEXT', layer: 'KOTYAZI', text: '{\\fArial|b1;951,50}', insertionPoint: { x: 0.2, y: 0, z: 0 }, textHeight: 1 };
  assert.deepEqual(rows(collectTerrain(docOf([pt(0, 0, 0), mt]), T(), 1)), [[0, 0, 951.5]]);
});

test('kot yazısı: iki yazı, iki nokta ve üst üste nokta + sembol', () => {
  const T = rec({}, { textLayer: 'KOTYAZI', textDist: 3 }), go = (E) => collectTerrain(docOf(E, SYMBOL), T, 1);
  const near = go([pt(0, 0, 0), txt(1, 0, '951'), txt(0.5, 0, '952')]);
  assert.deepEqual([rows(near), near.farText, near.count.textSecond, near.count.textInt], [[[0, 0, 952]], 1, 1, 1]);
  const tie = go([pt(0, 0, 0), txt(1, 0, '951'), txt(-1, 0, '952')]);
  assert.deepEqual([tie.kind.length, tie.zero, tie.farText, tie.count.textTie], [0, 1, 2, 2]);
  assert.deepEqual(rows(go([pt(0, 0, 0), txt(1, 0, '951'), txt(-1, 0, '952'), txt(0.5, 0, '953')])), [[0, 0, 953]]);
  assert.deepEqual(rows(go([pt(0, 0, 0), txt(1, 0, '951'), txt(1, 0, '951')])), [[0, 0, 951]]); // üst üste aynı yazı kararsız değildir
  const mid = go([pt(0, 0, 0), pt(2, 0, 0), txt(1, 0, '951')]);
  assert.deepEqual([mid.kind.length, mid.zero, mid.farText], [0, 2, 1]);
  const both = go([pt(0, 0, 0), ins(0, 0, 0), txt(1, 0, '951')]);
  assert.deepEqual([rows(both), both.zero, both.count.text], [[[0, 0, 951], [0, 0, 951]], 0, 1]);
  const own = go([pt(0, 0, 950), pt(2.5, 0, 0), txt(0.5, 0, '950')]); // yazı kotlu noktanındır, komşusuna verilmez
  assert.deepEqual([rows(own), own.zero, own.count.textHasZ], [[[0, 0, 950]], 1, 1]);
});

test('kot yazısının değeri arayüz diline bağlı değildir', () => {
  const V = { '951.23': 951.23, '951,230': 951.23, '+951.23': 951.23, '-3,5': -3.5, '1.234,5': 1234.5, '1E3': NaN, '951.23 m': NaN, '1024 A': NaN, '%%u951': NaN, '': NaN };
  for (const l of ['en', 'tr']) { setLang(l); for (const [s, v] of Object.entries(V)) assert.equal(heightText(s), v, `${l} ${s}`); }
  setLang('tr');
});

test('dışlananlar ve blok içi: VoltCAD çıktısı alınmaz, içinde arazi olan blok sayılır', () => {
  const B = { ...SYMBOL, YUZEY: [face([0, 0, 1], [9, 0, 2], [0, 9, 3])], SARMAL: [ins(0, 0, 0, { name: 'YUZEY', layer: '0' })], NOKTALAR: [pt(0, 0, 0), pt(5, 5, 0)], DONGU: [ins(0, 0, 0, { name: 'DONGU' })] };
  const d = docOf([{ ...pt(0, 0, 900), pvLayout: 'gy-1' }, { ...face([0, 0, 1], [9, 0, 2], [0, 9, 3]), pvTerrain: 'ar-1' }, pt(0, 0, 950, 'kot'), pt(0, 0, 951, 'BAŞKA'),
    ins(0, 0, 0, { name: 'SARMAL', layer: '0' }), ins(0, 0, 950, { name: 'NOKTALAR' }), ins(9, 0, 950), ins(0, 0, 950, { name: 'DONGU' })], B);
  const r = collectTerrain(d, rec({}, { kinds: ['point'] }), 1);
  assert.deepEqual([r.kind.length, r.inBlock], [1, 2]); // katman adı büyük-küçük harf duyarsız
  const L = layerCensus(d), row = (n) => L.find((q) => q.layer === n);
  assert.deepEqual([row('kot').point, row('kot').insert, row('kot').inBlock, row('BAŞKA').point, row('0').zero, row('0').inBlock], [1, 3, 1, 1, 1, 1]); // KOT = kot
  assert.equal(collectTerrain(d, rec({}, { layers: [] }), 1).kind.length, 0);
  assert.equal(collectTerrain(null, rec(), 1).kind.length, 0);
});

test('katman sayımı ve kaynak nesne sınaması', () => {
  const d = docOf([pt(0, 0, 950), pt(1, 0, 0), lw([[0, 0], [1, 1]], 950), p3([[0, 0, 1], [1, 1, 2]]), lw([[0, 0], [9, 0], [9, 9]], 0, { flag: 1 }), txt(0, 0, '951,2'), txt(0, 0, 'Direk')]);
  const [k, y] = layerCensus(d);
  assert.deepEqual(k, { layer: 'KOT', point: 1, insert: 0, contour: 1, brk: 1, face: 0, text: 0, zero: 2, inBlock: 0 });
  assert.deepEqual([y.layer, y.text], ['KOTYAZI', 1]);
  const E = d.order.map((id) => d.items.get(id).e);
  assert.deepEqual(E.map((e) => isSourceEntity(e, rec())), [true, false, true, true, false, false, false]); // kotsuz parsel sınırı kaynak değildir
  assert.equal(isSourceEntity(E[4], rec({ zeroZ: 'use' })), true);
  assert.equal(isSourceEntity(E[5], rec({}, { textLayer: 'KOTYAZI' })), true);
  assert.equal(terrainKind({ type: 'CIRCLE' }), null);
});

test('iz: kot, kısıt ve ayar değişince değişir; ad, onay, sıra ve sil + geri al değiştirmez', () => {
  const E = [pt(X, Y, 951.23), pt(X + 10, Y, 952), lw([[X, Y + 5], [X + 9, Y + 5], [X + 9, Y + 9]], 955)], key = (e, T = rec()) => collectTerrain(docOf(e), T, 1).key, k0 = key(E);
  assert.equal(key([...E].reverse()), k0);
  assert.equal(key(E, rec({ name: 'Başka', accept: 'x', file: { name: 'a' } })), k0);
  const M = [[pt(X, Y, 951.24), E[1], E[2]], [pt(X + 0.001, Y, 951.23), E[1], E[2]], [...E, pt(1, 1, 1)], E.slice(1), [E[0], E[1], { ...E[2], flag: 1 }], [pt(X + 10, Y, 951.23), pt(X, Y, 952), E[2]]];
  assert.equal(new Set([k0, ...M.map((e) => key(e))]).size, M.length + 1);
  const S = [{ zUnit: 'm' }, { maxEdge: 50 }, { zeroZ: 'skip' }, { dupRule: 'mean' }, { tol: 0.02 }, { outK: 5 }, { zErr: 0.1 }];
  assert.equal(new Set([k0, ...S.map((o) => key(E, rec(o))), key(E, rec({}, { textDist: 2 })), key(E, rec({}, { layers: ['KOT', 'B'] }))]).size, S.length + 3);
  const d = docOf(E); d.deleteIds('sil', [d.order[0]]);
  assert.notEqual(collectTerrain(d, rec(), 1).key, k0);
  d.undo(); assert.equal(collectTerrain(d, rec(), 1).key, k0);
});

test('dosyadan alınan nokta ve LandXML yüzeyi DXF gidiş-dönüşünde aynı izi verir', () => {
  const P = [], F = [], N = 6;
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) P.push(`<P id="${i * (N + 1) + j + 1}">${4420000.456 + 5 * i} ${482000.123 + 5 * j} ${(950 + 0.37 * i - 0.21 * j).toFixed(3)}</P>`);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { const a = i * (N + 1) + j + 1; F.push(`<F>${a} ${a + 1} ${a + N + 2}</F><F${i ? '' : ' i="1"'}>${a} ${a + N + 2} ${a + N + 1}</F>`); }
  const s = readLandXml(`<LandXML><Units><Metric linearUnit="meter"/></Units><Surfaces><Surface name="Z"><Definition surfType="TIN"><Pnts>${P.join('')}</Pnts><Faces>${F.join('')}</Faces></Definition></Surface></Surfaces></LandXML>`).surfaces[0];
  assert.equal(s.hidden, N);
  const d = docOf(faceEntities(s, { k: 1, layer: 'KOT' })), r = collectTerrain(d, rec(), 1);
  assert.equal(r.faces.length, s.tri.length);
  const back = (doc) => openDxf(writeDxf2004(doc));
  assert.equal(collectTerrain(back(d), rec(), 1).key, r.key);
  const q = docOf([...pointEntities([{ no: '1', x: X, y: Y, z: 951.23, desc: '' }], { k: 1, layer: 'KOT', labels: true }), ins(X + 5, Y, 952.5), lw([[X, Y], [X + 3, Y + 1]], 955), p3([[X, Y, 1], [X + 1, Y, 2]])], SYMBOL);
  const a = collectTerrain(q, rec(), 1), b = collectTerrain(back(q), rec(), 1);
  assert.equal(a.kind.length, 6); assert.equal(b.key, a.key);
});

// ---------------------------------------------------------------- bağımsız denetim (rc.8)
const TY = (o) => rec({}, { textLayer: 'KOTYAZI', textDist: 3, ...o });

test('iki sayılı yazı tek kot sayılmaz: nokta no + kot, iki satırlı MTEXT; olanaksız kot okunmaz', () => {
  for (const s of ['12 951.23', '12\n951.23', '1 234,5']) assert.ok(Number.isNaN(heightText(s)), s);
  assert.equal(heightText('- 3,5'), -3.5);
  const mt = { type: 'MTEXT', layer: 'KOTYAZI', text: '12\\P951.23', insertionPoint: { x: 0.2, y: 0, z: 0 }, textHeight: 1 };
  const r = collectTerrain(docOf([pt(0, 0, 0), mt, pt(50, 0, 0), txt(50, 0, '482000.12')]), TY(), 1);
  assert.deepEqual([r.kind.length, r.zero, r.badText], [0, 2, 2]);
});

test('okunamayan koordinat 0 yapılmaz, sayılır', () => {
  const r = collectTerrain(docOf([pt(NaN, 5, 950), pt(5, 5, NaN), ins(1, NaN, 950), { type: 'LINE', layer: 'KOT', startPoint: { x: 0, y: 0, z: 950 }, endPoint: { x: 1, y: 1, z: NaN } }, face([0, 0, 1], [9, 0, NaN], [0, 9, 1]), pt(1, 1, 950)], SYMBOL), rec(), 1);
  assert.deepEqual([r.kind.length, r.count.badGeom, r.zero], [1, 5, 0]);
  const up = { extrusionDirection: { x: 0, y: 0, z: -1 } }; // normali yazılı nesnede de
  const q = collectTerrain(docOf([lw([[0, 0], [NaN, 5]], 950, up), lw([[0, 0], [5, 5]], NaN, up), pt(0, 0, 0), { ...txt(NaN, 0, '951'), ...up }]), TY(), 1);
  assert.deepEqual([q.kind.length, q.count.badGeom, q.badText], [0, 2, 1]);
});

test('okunmayan kotlu nesne ve Civil 3D yüzeyi sayılır', () => {
  const c = (z) => ({ type: 'CIRCLE', layer: 'KOT', center: { x: 0, y: 0, z }, radius: 1 });
  const r = collectTerrain(docOf([pt(0, 0, 950), { type: 'AECC_TIN_SURFACE', layer: 'KOT' }, { type: 'ARC', layer: 'KOT', center: { x: 0, y: 0, z: 955 }, radius: 5, startAngle: 0, endAngle: 1 }, c(0), c(950), { ...c(950), pvLayout: 'gy-1' }]), rec(), 1);
  assert.deepEqual([r.count.proxy, r.count.other], [1, 2]);
});

test('kapanış parçası düşeyse kısıt kenarı yazılmaz', () => {
  const r = collectTerrain(docOf([p3([[0, 0, 1], [5, 0, 2], [5, 5, 3], [0, 0, 5]], { flag: 9 })]), rec(), 1);
  assert.deepEqual([...r.segs], [0, 1, 1, 2, 2, 3]);
});

test('yazıdan kot alabilen kotsuz sembol arazi kaynağıdır, kotsuz çizgi değildir', () => {
  assert.equal(isSourceEntity(ins(0, 0, 0), TY()), true);
  assert.equal(isSourceEntity(ins(0, 0, 0), TY({ kinds: ['text'] })), true);
  assert.equal(isSourceEntity(ins(0, 0, 0), TY({ kinds: ['point', 'text'] })), false);
  assert.equal(isSourceEntity(ins(0, 0, 0), rec()), false);
  assert.equal(isSourceEntity(lw([[0, 0], [9, 0]], 0, { flag: 1 }), TY()), false);
});

test('yazı eşleme kaba kuvvetle aynıdır; sınır sahadan büyükken ve tek doğru üstünde süre büyümez', () => {
  let s = 7; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let q = 0; q < 200; q++) {
    const at = () => Math.round(rnd() * 20) / 2, dist = q % 4 ? 3 : 1000, C = [...new Map(Array.from({ length: 15 }, () => { const x = at(), y = at(); return [`${x},${y}`, { x, y, z: rnd() < 0.2 ? 5 : 0 }]; })).values()], N = Array.from({ length: 15 }, (_, i) => ({ x: at(), y: at(), v: 900 + (i % 4) }));
    const own = C.map(() => []);
    for (const n of N) { const d = C.map((c, i) => [Math.hypot(c.x - n.x, c.y - n.y), i]).filter((a) => a[0] <= dist).sort((a, b) => a[0] - b[0]); if (d.length && !(d[1] && d[1][0] - d[0][0] < 1e-6) && !C[d[0][1]].z) own[d[0][1]].push([d[0][0], n.v]); }
    const want = C.flatMap((c, i) => { if (c.z) return [[c.x, c.y, c.z]]; const o = own[i].sort((a, b) => a[0] - b[0]); return o.length && new Set(o.filter((a) => a[0] - o[0][0] < 1e-6).map((a) => a[1])).size === 1 ? [[c.x, c.y, o[0][1]]] : []; });
    const r = collectTerrain(docOf([...C.map((c) => pt(c.x, c.y, c.z)), ...N.map((n) => txt(n.x, n.y, String(n.v)))]), TY({ textDist: dist }), 1);
    assert.deepEqual(rows(r).map(String).sort(), want.map(String).sort());
    assert.equal(r.count.text + r.farText, N.length);
  }
  const t0 = performance.now();
  for (const [dx, dy] of [[5, 0], [0, 5], [-5 * Math.sin(1), 5 * Math.cos(1)]]) { const E = []; for (let i = 0; i < 20000; i++) E.push(pt(dx * i, dy * i, 0), txt(dx * i + 0.3, dy * i, '951,2')); assert.equal(collectTerrain(docOf(E), TY({ textDist: 1e6 }), 1).count.text, 20000); }
  assert.ok(performance.now() - t0 < 5000);
});

test('çok yüzlü ağ, M×N ağ ve MESH: DXF’ten okunan köşeler, alan ve birim', () => {
  const g = (...a) => a.map(String), z = (x, y) => 950 + 0.1 * x - 0.05 * y + 0.01 * x * y; let h = 0xc0;
  const V = (x, y, sub, f) => g(0, 'VERTEX', 5, (h++).toString(16), 100, 'AcDbEntity', 8, 'KOT', 100, 'AcDbVertex', 100, sub, 10, x, 20, y, 30, z(x, y), 70, f), end = () => g(0, 'SEQEND', 5, (h++).toString(16), 8, 'KOT');
  const pl = (sub, id, f, m, n) => g(0, 'POLYLINE', 5, id, 100, 'AcDbEntity', 8, 'KOT', 100, sub, 66, 1, 10, 0, 20, 0, 30, 0, 70, f, 71, m, 72, n);
  const out = [...g(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1021', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES'), ...pl('AcDbPolygonMesh', 'B1', 16, 4, 3)];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) out.push(...V(i * 5, j * 5, 'AcDbPolygonMeshVertex', 64));
  out.push(...end(), ...pl('AcDbPolyFaceMesh', 'B2', 64, 4, 2));
  for (const [x, y] of [[100, 0], [110, 0], [110, 10], [100, 10]]) out.push(...V(x, y, 'AcDbPolyFaceMeshVertex', 192));
  for (const f of [[1, 2, -3], [1, 3, 4]]) out.push(...g(0, 'VERTEX', 5, (h++).toString(16), 100, 'AcDbEntity', 8, 'KOT', 100, 'AcDbFaceRecord', 10, 0, 20, 0, 30, 0, 70, 128, 71, f[0], 72, f[1], 73, f[2]));
  out.push(...end(), ...g(0, 'MESH', 5, 'B3', 100, 'AcDbEntity', 8, 'KOT', 100, 'AcDbSubDMesh', 71, 2, 72, 0, 91, 0, 92, 4));
  for (const [x, y] of [[200, 0], [210, 0], [210, 10], [200, 10]]) out.push(...g(10, x, 20, y, 30, z(x, y)));
  out.push(...g(93, 5, 90, 4, 90, 0, 90, 1, 90, 2, 90, 3, 94, 0, 95, 0, 90, 0), ...g(0, 'ENDSEC', 0, 'EOF'));
  const d = openDxf(out.join('\r\n'));
  for (const [k, zUnit, kz] of [[1, 'dwg', 1], [0.001, 'm', 1], [0.01, 'dwg', 0.01]]) {
    const r = collectTerrain(d, rec({ zUnit }), k), P = rows(r).map(([x, y, w]) => [x / k, y / k, w / kz]);
    for (const [x, y, w] of P) close(w, z(x, y), 1e-9);
    let A = 0; for (let i = 0; i < r.faces.length; i += 3) { const [a, b, c] = [0, 1, 2].map((j) => P[r.faces[i + j]]); A += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2; }
    close(A, 350, 1e-6); assert.deepEqual([r.count.face, r.faces.length / 3, r.count.badGeom], [3, 16, 0]);
  }
});
