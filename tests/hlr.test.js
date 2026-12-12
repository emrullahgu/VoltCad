// hlr: ağ tabanlı gizli çizgi kaldırma (FLATSHOT / DUZGORUNUS), işçi istemcisi ve 2B çıktı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { box, cylinder } from '../src/kernel3d/mesh.js';
import { makeSolidEntity } from '../src/kernel3d/api.js';
import {
  computeHLR, candidateEdges, toViewCoords, hlrBasis, mergeSegments, chainSegments, flatshotEntities, hlrExtents, createHlrClient,
  handleHlrMessage, NAMED_VIEWS, FLAT_LAYER, HIDDEN_LAYER,
} from '../src/hlr.js';
import '../src/ext/solid3d.js';
import { flatshotCommand } from '../src/ext/section3d.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≠ ${b} (±${tol})`);
const soup = (m) => { const o = new Float64Array(m.tri.length * 3); for (let i = 0; i < m.tri.length; i++) { const v = m.tri[i] * 3; o[3 * i] = m.pos[v]; o[3 * i + 1] = m.pos[v + 1]; o[3 * i + 2] = m.pos[v + 2]; } return o; };
const cat = (...a) => { const o = new Float64Array(a.reduce((s, x) => s + x.length, 0)); let k = 0; for (const x of a) { o.set(x, k); k += x.length; } return o; };
const r3 = (s) => s.map((v) => Math.round(v * 1000) / 1000 + 0);
const key = (s) => { const q = r3(s); return q[0] < q[2] || (q[0] === q[2] && q[1] <= q[3]) ? q.join(',') : [q[2], q[3], q[0], q[1]].join(','); };

// küp [0,10]³ ve arkasında silindir (merkez (5, 20), r = 3, z 2…15; 48 kenar → x = 2 ve x = 8'de köşe)
const CUBE = soup(box(0, 0, 0, 10, 10, 10));
const CYL = soup(cylinder(5, 20, 2, 3, 13, 48));
const SCENE = cat(CUBE, CYL);

test('kabul: küp + silindir ön görünüş — 7 görünür, 3 gizli kenar', () => {
  const r = computeHLR({ tris: SCENE, dir: NAMED_VIEWS.front.dir, up: NAMED_VIEWS.front.up });
  assert.equal(r.stats.silhouette, 2, 'silindirin iki siluet kenarı');
  const vis = new Set(r.visible.map(key)), hid = new Set(r.hidden.map(key));
  assert.equal(r.visible.length, 7, JSON.stringify(r.visible.map(r3)));
  assert.equal(r.hidden.length, 3, JSON.stringify(r.hidden.map(r3)));
  // küp ön yüzü (arka yüz kenarları aynı yere düşer → görünürle birleşir, gizli sayılmaz)
  for (const s of [[0, 0, 10, 0], [10, 0, 10, 10], [0, 10, 10, 10], [0, 0, 0, 10]]) assert.ok(vis.has(key(s)), `görünür ${s}`);
  // silindir: üst çember (kenardan görünüş: çizgi), siluetlerin küp üstünde kalan kısmı
  for (const s of [[2, 15, 8, 15], [2, 10, 2, 15], [8, 10, 8, 15]]) assert.ok(vis.has(key(s)), `görünür ${s}`);
  // küpün arkasında kalan: alt çember ve siluetlerin alt kısmı
  for (const s of [[2, 2, 8, 2], [2, 2, 2, 10], [8, 2, 8, 10]]) assert.ok(hid.has(key(s)), `gizli ${s}`);
  // zincirler: küp karesi (kapalı) + silindir üst kısmı; gizli tek zincir (U biçimi)
  assert.equal(r.visibleChains.length, 2);
  assert.equal(r.visibleChains.filter((c) => c.closed).length, 1);
  assert.equal(r.hiddenChains.length, 1);
  assert.equal(r.hiddenChains[0].pts.length, 4);
});

test('gizli kapalı: yalnız görünür kenarlar; sarım yönü tutarsız ağda aynı sonuç', () => {
  const r = computeHLR({ tris: SCENE, dir: [0, 1, 0], hidden: false });
  assert.equal(r.visible.length, 7); assert.equal(r.hidden.length, 0);
  // her ikinci üçgenin sarımını çevir: siluet ve özellik kenarı sınaması yöne bağlı değil
  const flip = SCENE.slice();
  for (let t = 0; t < flip.length / 9; t += 2) for (let k = 0; k < 3; k++) { const a = flip[9 * t + 3 + k]; flip[9 * t + 3 + k] = flip[9 * t + 6 + k]; flip[9 * t + 6 + k] = a; }
  const f = computeHLR({ tris: flip, dir: [0, 1, 0] });
  assert.equal(f.visible.length, 7); assert.equal(f.hidden.length, 3);
});

test('yan ve üst görünüş: küp + silindir', () => {
  // sağdan (−X yönüne bakış): küp önde değil, silindir (y 17…23) küpün (y 0…10) yanında — örtüşme yok
  const right = computeHLR({ tris: SCENE, dir: NAMED_VIEWS.right.dir, up: [0, 0, 1] });
  assert.equal(right.hidden.length, 0);
  // üstten: silindir üst çemberi tam görünür (48 parça → birleştirilmiş kapalı zincir), küp karesi görünür
  const top = computeHLR({ tris: SCENE, dir: NAMED_VIEWS.top.dir, up: NAMED_VIEWS.top.up });
  assert.equal(top.hidden.length, 0);
  assert.equal(top.visibleChains.filter((c) => c.closed).length, 2);
  const circle = top.visibleChains.find((c) => c.pts.length === 48);
  assert.ok(circle, 'çember 48 köşeli kapalı zincir');
});

test('tel parçaları örtülür ama örtmez', () => {
  // küpün arkasından geçen yatay çizgi: x −5…15, y = 30, z = 5 → orta kısmı (x 0…10) gizli
  const r = computeHLR({ tris: CUBE, lines: [-5, 30, 5, 15, 30, 5], dir: [0, 1, 0] });
  assert.equal(r.stats.wires, 1);
  const hid = r.hidden.map(r3);
  assert.deepEqual(hid, [[0, 5, 10, 5]]);
  const vis = new Set(r.visible.map(key));
  assert.ok(vis.has(key([-5, 5, 0, 5])) && vis.has(key([10, 5, 15, 5])));
  // önden geçen çizgi tamamen görünür ve küp kenarlarını gizlemez
  const f = computeHLR({ tris: CUBE, lines: [-5, -30, 5, 15, -30, 5], dir: [0, 1, 0] });
  assert.equal(f.hidden.length, 0);
  assert.equal(f.visible.length, 4 + 1);
});

test('kesişen yüzler: derinlik farkı kenar boyunca işaret değiştirince parça bölünür', () => {
  // eğik dörtgen: z = 0'da y = −5 (önde), z = 10'da y = +5 (arkada); arkasında x = 2..8 dikey çizgi (y = 0)
  const quad = [0, -5, 0, 10, -5, 0, 10, 5, 10, 0, -5, 0, 10, 5, 10, 0, 5, 10];
  const r = computeHLR({ tris: quad, lines: [5, 0, 1, 5, 0, 9], dir: [0, 1, 0] });
  const hid = r.hidden.map(r3), vis = r.visible.map(r3).filter((s) => s[0] === 5 && s[2] === 5);
  assert.deepEqual(hid, [[5, 1, 5, 5]]);
  assert.deepEqual(vis, [[5, 5, 5, 9]]);
});

test('doğrudaş birleştirme ve zincirleme', () => {
  const m = mergeSegments([[0, 0, 5, 0], [4, 0, 10, 0], [10, 0, 12, 0]], [[2, 0, 11, 0], [11, 0, 15, 0], [0, 1, 1, 1]], { tol: 1e-9 });
  assert.deepEqual(m.visible.map(r3), [[0, 0, 12, 0]]);
  assert.deepEqual(m.hidden.map(r3).sort(), [[0, 1, 1, 1], [12, 0, 15, 0]].sort());
  // ters yönlü ve düşey parçalar
  const v = mergeSegments([[0, 5, 0, 0], [0, 4, 0, 9]], [], { tol: 1e-9 });
  assert.deepEqual(v.visible.map(r3), [[0, 0, 0, 9]]);
  const sq = chainSegments([[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0], [5, 5, 6, 6]], 1e-9);
  assert.equal(sq.length, 2);
  assert.ok(sq.some((c) => c.closed && c.pts.length === 4));
  assert.ok(sq.some((c) => !c.closed && c.pts.length === 2));
});

test('aday kenarlar: küpte 12 özellik kenarı, köşegenler yok', () => {
  const B = hlrBasis([0, 1, 0]);
  const c = candidateEdges(toViewCoords(CUBE, B), { featureAngle: 30 });
  assert.equal(c.kinds.feature, 12); assert.equal(c.kinds.silhouette, 0); assert.equal(c.kinds.boundary, 0);
  assert.throws(() => hlrBasis([0, 0, 0]));
});

test('FLATSHOT varlıkları: VC-FLATSHOT ve VC-GIZLI (HIDDEN), yerleştirme', () => {
  const r = computeHLR({ tris: SCENE, dir: [0, 1, 0] });
  const ents = flatshotEntities(r, { insert: [100, 200] });
  const vis = ents.filter((e) => e.layer === FLAT_LAYER), hid = ents.filter((e) => e.layer === HIDDEN_LAYER);
  assert.equal(vis.length, 2); assert.equal(hid.length, 1);
  assert.ok(hid.every((e) => e.lineType === 'HIDDEN' && e.lineTypeScale > 0));
  assert.ok(vis.every((e) => !e.lineType));
  const ext = hlrExtents(r);
  assert.deepEqual(ext.map((v) => Math.round(v * 1e6) / 1e6), [0, 0, 10, 15]);
  let x0 = Infinity, y0 = Infinity;
  for (const e of ents) for (const p of e.vertices) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); }
  near(x0, 100, 1e-9); near(y0, 200, 1e-9);
  assert.deepEqual(flatshotEntities({ visible: [], hidden: [], visibleChains: [], hiddenChains: [] }), []);
});

test('işçi istemcisi: satır içi, işçi iletisi ve çöken işçide yedek', async () => {
  const inline = createHlrClient({ worker: false });
  assert.equal(inline.mode, 'inline');
  const a = await inline.run({ tris: SCENE, dir: [0, 1, 0] });
  assert.equal(a.visible.length, 7);
  // ileti işleyicisi
  const msgs = [];
  handleHlrMessage({ id: 3, input: { tris: CUBE, dir: [0, 1, 0] } }, (m) => msgs.push(m));
  handleHlrMessage({ id: 4, input: { tris: CUBE, dir: [0, 0, 0] } }, (m) => msgs.push(m));
  assert.equal(msgs[0].ok, true); assert.equal(msgs[0].id, 3); assert.equal(msgs[0].result.visible.length, 4);
  assert.equal(msgs[1].ok, false); assert.match(msgs[1].error, /bakış yönü/);
  // sahte işçi: iletiyi aynı işleyiciyle yanıtlar
  class FakeWorker { constructor() { setTimeout(() => {}, 0); } postMessage(d) { setTimeout(() => handleHlrMessage(structuredClone(d), (m) => this.onmessage({ data: m })), 0); } terminate() {} }
  const w = createHlrClient({ WorkerImpl: FakeWorker });
  assert.equal(w.mode, 'worker');
  const b = await w.run({ tris: SCENE, dir: [0, 1, 0] });
  assert.equal(b.hidden.length, 3);
  // çöken işçi: bekleyen istek satır içi tamamlanır
  class Crash { postMessage() { setTimeout(() => this.onerror({ preventDefault() {} }), 0); } terminate() {} }
  const c = createHlrClient({ WorkerImpl: Crash });
  const r = await c.run({ tris: SCENE, dir: [0, 1, 0] });
  assert.equal(r.visible.length, 7);
  assert.equal(c.mode, 'inline');
});

test('FLATSHOT komutu: VSOLID sahnesi, katmanlar, tek geri alma adımı', async () => {
  const doc = new CadDocument();
  doc.addEntities('sahne', [makeSolidEntity(box(0, 0, 0, 10, 10, 10)), makeSolidEntity(cylinder(5, 20, 2, 3, 13, 48))]);
  const n0 = doc.items.size;
  const r = await flatshotCommand(doc, NAMED_VIEWS.front, { insert: [50, 0], hidden: true, featureAngle: 30, client: createHlrClient({ worker: false }) });
  assert.ok(r.ok, r.msg);
  assert.equal(r.res.visible.length, 7); assert.equal(r.res.hidden.length, 3);
  assert.ok(doc.layers.has(FLAT_LAYER) && doc.layers.has(HIDDEN_LAYER));
  assert.equal(doc.layers.get(HIDDEN_LAYER).lt, 'HIDDEN');
  assert.ok(doc.ltypes.has('HIDDEN'));
  assert.equal(doc.items.size, n0 + 3);
  doc.undo();
  assert.equal(doc.items.size, n0);
  const empty = await flatshotCommand(new CadDocument(), NAMED_VIEWS.front, { client: createHlrClient({ worker: false }) });
  assert.equal(empty.ok, false);
});
