// AYD aynı odada yeniden: eski yerleşim tek adımda değişir, kullanıcının dokunduğu armatür kalır; fotometri tipi yüklenmesi AYD'yi
// bayatlatmaz; GESDC otomatik AC kesiti akımı ve gerilim düşümünü birlikte sağlar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { addFile } from '../src/light/phfile.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr } from '../src/electrical.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/photometry.js';
import '../src/ext/scenes.js';
import * as LA from '../src/ext/lightauto.js';
import { acSide, normalizeElec } from '../src/pv/elecdesign.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const LDT = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? 300 * Math.cos((g * Math.PI) / 180) + 50 : 0))], flux: 4000 });
const box = (x0, y0, x1, y1) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, constantWidth: 0, vertices: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => ({ x, y, bulge: 0 })) });
const ins = (x, y) => ({ type: 'INSERT', layer: 'E-AYDINLATMA', colorIndex: 256, name: 'VC_ARMATUR_PANEL', insertionPoint: { x, y, z: 0 }, xScale: 0.6, yScale: 0.6, zScale: 0.6, rotation: 0, columnCount: 1, rowCount: 1 });
const not = (x, y) => ({ type: 'MTEXT', layer: 'E-HESAP', colorIndex: 256, text: 'A=24 m²  Ē=500 lx', insertionPoint: { x, y, z: 0 }, textHeight: 0.18 });
function setup() {
  const doc = new CadDocument(); doc.units = 6; doc.addLayer('E-AYDINLATMA', '#ffff00'); ensureSymbolBlock(doc, 'VC_ARMATUR_PANEL'); ensureAttdefs(doc, 'VC_ARMATUR_PANEL');
  const S = { params: { Hm: 2.8, MF: 0.8 }, runs: [], calc: {}, files: {}, types: [], blockMap: {} };
  setHost({ app: {}, editor: {}, doc, modelDoc: doc, project: () => ({ ext: { photometry: S } }), saveProject() {}, unitMm: () => 1000 });
  return { doc, yukle: () => S.types.push({ id: 'A', hash: addFile(S, 'a.ldt', LDT), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 }) };
}
const RING = [0, 0, 6, 0, 6, 4, 0, 4];
/** AYD'nin yazdığı gibi: armatürler + özet, kayıt; pre: silinecek eski sonuç */
function ayd(doc, ring, xy, pre) {
  const ids = doc.addEntities('AYD', [...xy.map(([x, y]) => ins(x, y)), not((ring[0] + ring[2]) / 2, 2)], pre);
  assert.equal(registry.lightLabel(doc, ids.at(-1), ids.slice(0, -1), ring, { cmd: 'AYD', name: 'Ofis' }), true);
  return ids;
}
const XY = [[1, 1], [3, 1], [5, 1], [1, 3], [3, 3], [5, 3]];
const say = (doc) => [...doc.items.values()].filter((i) => i.e.type === 'INSERT').length;

test('AYD aynı odada yeniden: eski armatürler ve özet tek geri alma adımında değişir', () => {
  const { doc } = setup(); doc.addEntities('o', [box(0, 0, 6, 4), box(10, 0, 16, 4)]);
  assert.equal(LA.previousAyd(doc, RING), null, 'ilk yerleşim: soru yok');
  ayd(doc, RING, XY); ayd(doc, [10, 0, 16, 0, 16, 4, 10, 4], [[13, 2]]);
  LA.loadNative(doc, structuredClone(LA.saveNative(doc))); // .vcad gidiş-dönüşü
  const p = LA.previousAyd(doc, RING);
  assert.deepEqual([p.n, p.kept, p.changes.length], [6, [], 7], 'komşu odanın sonucuna dokunulmaz');
  ayd(doc, RING, XY.slice(0, 4), p.changes);
  assert.equal(say(doc), 4 + 1); assert.deepEqual(LA.staleLabels(doc), []);
  doc.undo(); assert.equal(say(doc), 6 + 1); assert.deepEqual(LA.staleLabels(doc), []);
  assert.equal(LA.previousAyd(doc, RING).n, 6, 'geri alınca eski sonuç yine tanınır');
});

test('AYD yeniden: devreye atanan, tipi, yeri ya da verisi değişen armatür kalır ve adıyla bildirilir', () => {
  const { doc } = setup(), ids = ayd(doc, RING, XY);
  doc.addEntities('kullanıcı', [ins(2, 2)]);
  doc.modifyIds('d', [ids[0]], (e) => { setAttr(doc, e, 'PANO', 'P1'); setAttr(doc, e, 'DEVRE', 'L3'); });
  doc.modifyIds('t', [ids[1]], (e) => { e._illum = { t: 'A' }; });
  doc.modifyIds('s', [ids[2]], (e) => { e.name = 'VC_SPOT'; });
  doc.modifyIds('y', [ids[3]], (e) => { e.insertionPoint.x += 0.1; });
  doc.modifyIds('g', [ids[4]], (e) => { e._lgrp = { g: 'G1' }; });
  const p = LA.previousAyd(doc, RING);
  assert.equal(p.n, 1); assert.deepEqual(p.changes.map((c) => c.id).sort(), [ids[5], ids[6]].sort());
  assert.equal(p.kept.length, 5); assert.match(p.kept[0], /^.+ \(devreye atanmış: P1\/L3\)$/);
  assert.deepEqual(p.kept.slice(1).map((k) => /\(([^()]*)\)$/.exec(k)[1]), ['tipi değiştirilmiş', 'tipi değiştirilmiş', 'yeri değiştirilmiş', 'verisi değiştirilmiş']);
  doc.modifyIds('n', [ids[6]], (e) => { e.text += ' — onaylandı'; });
  assert.match(LA.previousAyd(doc, RING).kept.at(-1), /^özet yazısı/, 'elle yazılan not silinmez');
  doc.layers.get('E-AYDINLATMA').locked = true; assert.equal(LA.previousAyd(doc, RING).n, 0, 'kilitli katman');
});

test('AYD yeniden: duvar biraz kayınca aynı oda, içindeki ya da dışındaki başka oda değil', () => {
  const { doc } = setup(); ayd(doc, RING, XY);
  assert.equal(LA.previousAyd(doc, [0, 0, 6.5, 0, 6.5, 4, 0, 4]).n, 6);
  assert.equal(LA.previousAyd(doc, [0, 0, 30, 0, 30, 20, 0, 20]), null, 'çevreleyen salon');
  assert.equal(LA.previousAyd(doc, [0, 0, 2, 0, 2, 4, 0, 4]), null, 'iç bölme');
});

test('AYD yeniden, rc.6 kaydı (armatür başına iz yok): üst üste binmiş iki sonuç da tanınır; bütünün izi tutmuyorsa armatür silinmez', () => {
  const { doc } = setup(), ids = ayd(doc, RING, XY); ayd(doc, RING, XY);
  const eski = structuredClone(LA.saveNative(doc)); for (const x of Object.values(eski.labels)) { delete x.lum; delete x.txt; }
  LA.loadNative(doc, eski); assert.deepEqual([LA.previousAyd(doc, RING).n, LA.previousAyd(doc, RING).kept], [12, []]);
  doc.modifyIds('y', [ids[0]], (e) => { e.insertionPoint.x += 0.1; });
  const p = LA.previousAyd(doc, RING); assert.equal(p.n, 0); assert.match(p.kept[0], /bilinmiyor/);
});

test('AYD: yalnız fotometri tipi yüklenince BAYAT olmaz; armatürün tipi, kotu ya da oda değişince olur', () => {
  const { doc, yukle } = setup(), [oda] = doc.addEntities('o', [box(0, 0, 6, 4)]), ids = ayd(doc, RING, XY), neden = () => LA.staleLabels(doc).map((x) => x.why);
  yukle(); assert.deepEqual(neden(), []);
  for (const f of [(e) => { e._illum = { t: 'A' }; }, (e) => { e.insertionPoint.z = 1; }, (e) => { e.columnCount = 2; }]) { doc.modifyIds('t', [ids[0]], f); assert.deepEqual(neden(), ['armatürler değişti']); doc.undo(); assert.deepEqual(neden(), []); }
  doc.modifyIds('o', [oda], (e) => { e.vertices[1].x = 5.9; }); assert.deepEqual(neden(), ['hesap alanı değişti']);
});

test('GESDC otomatik AC kesiti: akım ve gerilim düşümünü birlikte sağlayan en küçük kesit, belirleyen yazılır', () => {
  // Elle hesap: 20 kW, 400 V → I = 20000/(√3·400) = 28,8675 A, In = 32 A. XLPE, yöntem C, 3 yüklü: Iz(2,5) = 30 < 32 ≤ Iz(4) = 40 → akım 4 mm².
  // L = 60 m, √3·I = 50 A → ΔU% = 100·50·R/400 = 12,5·R; R = 60/(56·S)·[1 + 0,00393·(θ − 20)], θ = 30 + 60·(I/Iz)²
  //   4 mm²: θ = 61,25 → R = 0,31128 → %3,891;  6: Iz 52, θ = 48,49 → %2,482;  10: Iz 71, θ = 39,92 → %1,444;  16: Iz 96, θ = 35,43 → R = 0,071024 → %0,888 ≤ %1
  const inv = { Pac_nom_W: 20000, Vac_V: 400 }, ac = (o) => acSide(inv, 1, { ...normalizeElec({}).ac, ...o });
  const a = ac({ L: 60 }); assert.equal(a.S, 16); assert.ok(Math.abs(a.vd - 0.888) < 0.001, a.vd);
  assert.ok(a.notes.some((n) => /16 mm²: gerilim düşümü belirledi .*4 mm².*3,89/.test(n)), a.notes.join('|'));
  const b = ac({ L: 60, S: 10 }); assert.ok(Math.abs(b.vd - 1.444) < 0.001); assert.equal(b.S, 10, 'elle seçilen kesit değişmez');
  const c = ac({ L: 10 }); assert.equal(c.S, 4); assert.ok(Math.abs(c.vd - 0.6485) < 0.001); assert.ok(c.notes.some((n) => /4 mm²: akım belirledi/.test(n)));
  const d = ac({ L: null }); assert.equal(d.S, 4); assert.equal(d.vd, null); assert.ok(d.notes.some((n) => /boyu girilmedi/.test(n)));
  const e = ac({ L: 60, vdLimit: 0.01 }); assert.equal(e.S, 4); assert.ok(e.notes.some((n) => /300 mm² bile sağlamıyor/.test(n)));
  assert.equal(ac({ L: 60, vdLimit: null }).S, 4, 'sınır girilmemiş');
  assert.equal(ac({ L: 60, Tamb: null }).S, 4, 'eksik girdiyle gerilim düşümüne göre seçilmez');
});
