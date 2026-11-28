// Çok işlevli tutamaç (gripedit), Hızlı Özellikler (qprops) ve grup (groups) mantığı — elle doğrulanabilir sayılarla
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isEditablePoly, segCount, segMid, bulgeThrough, insertVertex, removeVertex, segmentToArc, segmentToLine,
  stretchSegment, stretchPolyGrip, polyGrips, polyLength, polyArea,
} from '../src/gripedit.js';
import { qpModel, setInsertScale, setInsertRotation } from '../src/qprops.js';
import { createGroup, removeGroups, ungroupIds, renameGroup, setGroupSelectable, expandPick, expandPicks, liveIds, nextGroupName, groupNameError, groupsOf, gkey } from '../src/groups.js';
import { CadDocument } from '../src/document.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const T22 = Math.SQRT2 - 1; // tan(22,5°) = √2 − 1 : çeyrek dairenin bulge değeri
const pl = (pts, closed = false) => ({ type: 'LWPOLYLINE', layer: '0', flag: closed ? 1 : 0, vertices: pts.map(([x, y, b = 0]) => ({ x, y, bulge: b })) });
const field = (m, key) => m.fields.find((f) => f.key === key);

// ---------------- gripedit ----------------
test('parça orta noktası ve üç noktadan bulge (yarım daire b=1, büyük yay b=−3)', () => {
  const semi = pl([[0, 0, 1], [2, 0]]);
  assert.deepEqual(segMid(semi, 0), [1, -1]); // saat yönü tersi yarım daire kirişin sağında (aşağıda)
  assert.deepEqual(segMid(pl([[0, 0], [2, 0]]), 0), [1, 0]);
  near(bulgeThrough([0, 0], [1, -1], [2, 0]), 1);
  near(bulgeThrough([0, 0], [1, 1], [2, 0]), -1);
  // (1,3)'ten geçen çember: merkez (1, 4/3), r = 5/3 → büyük yay 360° − 2·asin(0,6) = 286,26° → b = −tan(71,565°) = −3
  near(bulgeThrough([0, 0], [1, 3], [2, 0]), -3, 1e-12);
  assert.equal(bulgeThrough([0, 0], [1, 0], [2, 0]), 0); // kiriş üzerinde: düz
  assert.equal(bulgeThrough([0, 0], [3, 0], [2, 0]), null); // doğrultuda ama dışarıda: yay yok
  assert.equal(bulgeThrough([0, 0], [0, 0], [2, 0]), null);
});

test('köşe ekle: düz parça bölünür, yay parçada teğetler korunur (yay üzerinde nokta → aynı geometri)', () => {
  const e = pl([[0, 0], [10, 0], [10, 10]]);
  assert.equal(insertVertex(e, 0, [5, -2]), 1);
  assert.deepEqual(e.vertices.map((v) => [v.x, v.y, v.bulge]), [[0, 0, 0], [5, -2, 0], [10, 0, 0], [10, 10, 0]]);
  // açık uçtan uzatma (son köşe tutamacı)
  assert.equal(insertVertex(e, 3, [0, 10]), 4);
  assert.deepEqual(e.vertices.at(-1), { x: 0, y: 10, bulge: 0 });
  assert.equal(insertVertex(e, 4, [0, 10]), -1); // çakışık nokta reddedilir

  const semi = pl([[0, 0, 1], [2, 0]]);
  const L0 = polyLength(semi);
  near(L0, Math.PI); // r = 1 yarım daire
  assert.equal(insertVertex(semi, 0, [1, -1]), 1);
  near(semi.vertices[0].bulge, T22); near(semi.vertices[1].bulge, T22);
  near(polyLength(semi), Math.PI, 1e-12);
  // köşeyi silince aynı çembere ait iki çeyrek yay tekrar yarım daire olur (b = tan(180°/4) = 1)
  assert.ok(removeVertex(semi, 1));
  near(semi.vertices[0].bulge, 1, 1e-12);

  // yay dışındaki nokta: başlangıç teğeti (−90°) ve bitiş teğeti (+90°) korunur → α = 26,565° → b = tan(α/2) = √5 − 2
  const s2 = pl([[0, 0, 1], [2, 0]]);
  insertVertex(s2, 0, [1, -2]);
  near(s2.vertices[0].bulge, Math.sqrt(5) - 2, 1e-12);
  near(s2.vertices[1].bulge, Math.sqrt(5) - 2, 1e-12);
});

test('köşe sil: açık uçlar, kapalı birleşim, yay+düz → düz, en az 2 köşe', () => {
  const a = pl([[0, 0], [10, 0], [10, 10]]);
  assert.ok(removeVertex(a, 1));
  assert.deepEqual(a.vertices.map((v) => [v.x, v.y, v.bulge]), [[0, 0, 0], [10, 10, 0]]);
  assert.equal(removeVertex(a, 0), false); // 2 köşe kaldı

  const b = pl([[0, 0], [10, 0, 0.5], [10, 10]]);
  assert.ok(removeVertex(b, 2)); // son köşe: önceki parçanın yayı kalkar
  assert.deepEqual(b.vertices.map((v) => [v.x, v.y, v.bulge]), [[0, 0, 0], [10, 0, 0]]);

  const c = pl([[0, 0], [10, 0], [10, 10]]);
  assert.ok(removeVertex(c, 0));
  assert.deepEqual(c.vertices.map((v) => [v.x, v.y]), [[10, 0], [10, 10]]);

  const sq = pl([[0, 0], [10, 0], [10, 10], [0, 10]], true);
  near(polyArea(sq), 100);
  assert.ok(removeVertex(sq, 0)); // (0,0) silinir: üçgen (10,0)-(10,10)-(0,10)
  near(polyArea(sq), 50);
  assert.equal(sq.vertices[2].bulge, 0);

  const mix = pl([[0, 0, 0.4], [10, 0], [20, 0]]); // yay + düz → birleşim düz
  assert.ok(removeVertex(mix, 1));
  assert.equal(mix.vertices[0].bulge, 0);
});

test('yaya / doğruya dönüştür ve parça esnetme; alan ve uzunluk (bulge dahil, tam)', () => {
  const sq = pl([[0, 0], [10, 0], [10, 10], [0, 10]], true);
  assert.ok(segmentToArc(sq, 0, [5, -5])); // alt kenar dışa yarım daire (r = 5)
  near(sq.vertices[0].bulge, 1);
  { const [mx, my] = segMid(sq, 0); near(mx, 5, 1e-12); near(my, -5, 1e-12); }
  near(polyArea(sq), 100 + (Math.PI * 25) / 2, 1e-9); // 139,2699
  near(polyLength(sq), 30 + 5 * Math.PI, 1e-9); // 45,7080
  assert.ok(segmentToLine(sq, 0));
  near(polyArea(sq), 100);
  assert.equal(segmentToArc(sq, 0, [20, 0]), false); // doğrultuda, dışarıda

  // düz parça orta tutamacı: iki uç birlikte ötelenir
  assert.ok(stretchSegment(sq, 1, [15, 5]));
  assert.deepEqual([sq.vertices[1].x, sq.vertices[2].x], [15, 15]);
  near(polyArea(sq), 150);
  // yay parça orta tutamacı: yay yeni noktadan geçer
  segmentToArc(sq, 0, [7.5, -2]);
  assert.ok(stretchPolyGrip(sq, 'm0', [7.5, -7.5])); // kiriş 15, sehim 7,5 → yarım daire, b = 1
  near(sq.vertices[0].bulge, 1, 1e-12);
  assert.ok(stretchPolyGrip(sq, 'v3', [0, 12]));
  assert.deepEqual([sq.vertices[3].x, sq.vertices[3].y], [0, 12]);

  // iki yarım daireden tam çember: alan π r², çevre 2π r (r = 1); saat yönünde işaret ters
  const circ = pl([[0, 0, 1], [2, 0, 1]], true);
  near(polyArea(circ), Math.PI, 1e-12);
  near(polyLength(circ), 2 * Math.PI, 1e-12);
  near(polyArea(pl([[0, 0, -1], [2, 0, -1]], true)), -Math.PI, 1e-12);
});

test('tutamaç listesi: köşe + parça ortası; düzenlenemeyen polyline', () => {
  const sq = pl([[0, 0], [10, 0], [10, 10], [0, 10]], true);
  const g = polyGrips(7, sq);
  assert.equal(g.length, 8);
  assert.deepEqual(g.filter((x) => x.mid).map((x) => [x.k, x.x, x.y]), [['m0', 5, 0], ['m1', 10, 5], ['m2', 5, 10], ['m3', 0, 5]]);
  assert.equal(polyGrips(7, pl([[0, 0], [10, 0], [10, 10]])).length, 3 + 2);
  assert.deepEqual(polyGrips(1, pl([[2, 0], [4, 0]]), -1).map((x) => x.x), [-2, -4, -3]); // OCS z<0: x aynalanır
  assert.equal(segCount(sq), 4);
  assert.equal(isEditablePoly({ ...pl([[0, 0], [1, 0]]), flag: 2 }), false); // eğri uydurmalı
  assert.equal(isEditablePoly({ type: 'LWPOLYLINE', vertices: [{ x: 0, y: 0 }, { x: 1, y: 0, flag: 16 }] }), false);
  assert.equal(polyGrips(1, { type: 'POLYLINE2D', flag: 4, vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }).length, 2);
});

// ---------------- qprops ----------------
test('Hızlı özellikler: çizgi uzunluk/açı, daire alan → yarıçap, farklı değerler', () => {
  const L = { type: 'LINE', layer: '0', colorIndex: 1, startPoint: { x: 0, y: 0 }, endPoint: { x: 3, y: 4 } };
  let m = qpModel([L]);
  assert.equal(m.title, 'Çizgi');
  assert.equal(field(m, 'len').value, 5);
  near(field(m, 'ang').value, 53.13010235415598);
  assert.equal(field(m, 'color').value, 1);
  const L2 = structuredClone(L); field(m, 'len').set(L2, 10);
  assert.deepEqual([L2.endPoint.x, L2.endPoint.y], [6, 8]);
  field(m, 'ang').set(L2, 90);
  near(L2.endPoint.x, 0); near(L2.endPoint.y, 10);
  assert.equal(field(m, 'len').valid(0), false);

  m = qpModel([L, { ...L, colorIndex: 256, endPoint: { x: 6, y: 8 } }]);
  assert.equal(m.title, '2 × Çizgi');
  assert.equal(field(m, 'len').value, undefined); // *Farklı*
  assert.equal(field(m, 'color').value, undefined);
  assert.equal(field(m, 'tlen').value, 15);

  const C = { type: 'CIRCLE', layer: 'E', center: { x: 0, y: 0 }, radius: 2 };
  m = qpModel([C]);
  near(field(m, 'a').value, 4 * Math.PI);
  near(field(m, 'c').value, 4 * Math.PI);
  const C2 = structuredClone(C);
  field(m, 'a').set(C2, 100 * Math.PI); near(C2.radius, 10);
  field(m, 'd').set(C2, 6); near(C2.radius, 3);
  field(m, 'c').set(C2, 2 * Math.PI); near(C2.radius, 1);

  m = qpModel([L, C]); // karma seçim: kablo metrajı için toplam boy
  assert.match(m.title, /^2 nesne/);
  assert.equal(field(m, 'tlen').value, 5);
  near(field(m, 'ta').value, 4 * Math.PI);
});

test('Hızlı özellikler: polyline, yay, yazı, blok', () => {
  const sq = pl([[0, 0], [10, 0], [10, 10], [0, 10]], true);
  let m = qpModel([sq]);
  assert.equal(field(m, 'plen').value, 40);
  assert.equal(field(m, 'parea').value, 100);
  assert.equal(field(m, 'closed').value, true);
  assert.equal(field(m, 'nv').value, 4);
  const s2 = structuredClone(sq); field(m, 'closed').set(s2, false); assert.equal(s2.flag & 1, 0);
  m = qpModel([sq, pl([[0, 0], [1, 0]])]);
  assert.equal(field(m, 'parea'), undefined); // hepsi kapalı değil
  assert.equal(field(m, 'closed').value, undefined);

  m = qpModel([{ type: 'ARC', layer: '0', center: { x: 0, y: 0 }, radius: 1, startAngle: 0, endAngle: Math.PI / 2 }]);
  near(field(m, 'alen').value, Math.PI / 2);
  near(field(m, 'sweep').value, 90);

  m = qpModel([{ type: 'MTEXT', layer: '0', text: 'PANO A\\PLinye 3', textHeight: 2.5, insertionPoint: { x: 0, y: 0 } }]);
  assert.equal(field(m, 'text').value, 'PANO A\nLinye 3');
  const mt = { text: '' }; field(m, 'text').set(mt, 'x\ny'); assert.equal(mt.text, 'x\\Py');
  m = qpModel([{ type: 'MTEXT', layer: '0', text: '{\\fArial|b1;KALIN}', textHeight: 2.5 }]);
  assert.equal(field(m, 'text').kind, 'ro'); // biçim kodlu MTEXT yalnız gösterilir

  const ins = { type: 'INSERT', layer: '0', name: 'VC_PRIZ', xScale: 2, yScale: -2, zScale: 2, rotation: Math.PI / 2, insertionPoint: { x: 0, y: 0 } };
  m = qpModel([ins]);
  assert.equal(field(m, 'sc').value, 2);
  near(field(m, 'rot').value, 90);
  setInsertScale(ins, 3);
  assert.deepEqual([ins.xScale, ins.yScale, ins.zScale], [3, -3, 3]); // aynalama korunur
  assert.equal(qpModel([{ ...ins, yScale: 1 }]).fields.find((f) => f.key === 'sc').value, undefined);
});

// ---------------- groups ----------------
function docWith(n = 3) {
  const doc = new CadDocument();
  const ids = doc.addEntities('ekle', Array.from({ length: n }, (_, i) => ({ type: 'LINE', layer: '0', startPoint: { x: i * 10, y: 0 }, endPoint: { x: i * 10 + 5, y: 0 } })));
  return { doc, ids };
}

test('GROUP / UNGROUP: oluştur, geri al / yinele, ad kuralları, seçim genişletme', () => {
  const { doc, ids: [a, b, c] } = docWith();
  assert.equal(nextGroupName(doc), 'GRUP1');
  const g = createGroup(doc, { name: 'Pano-A', desc: 'linye 1', ids: [a, b, a] });
  assert.deepEqual(g.ids, [a, b]);
  assert.equal(doc.groups.get('PANO-A'), g);
  assert.throws(() => createGroup(doc, { name: 'pano-a', ids: [c] }), /zaten var/); // büyük/küçük harf duyarsız
  assert.throws(() => createGroup(doc, { name: 'A/B', ids: [c] }), /kullanılamaz/);
  assert.throws(() => createGroup(doc, { name: '  ', ids: [c] }), /boş/);
  assert.throws(() => createGroup(doc, { name: 'X', ids: [] }), /nesne yok/);
  assert.equal(groupNameError('*A3'), '"*" ile başlayan adlar adsız gruplara ayrılmıştır');

  assert.deepEqual(expandPick(doc, a).sort(), [a, b].sort());
  assert.deepEqual(expandPick(doc, c), [c]);
  doc.undo(); assert.equal(doc.groups.size, 0);
  doc.redo(); assert.equal(doc.groups.size, 1);

  const u = createGroup(doc, { unnamed: true, ids: [b, c] });
  assert.equal(u.name, '*A1');
  assert.deepEqual(expandPick(doc, b).sort(), [a, b, c].sort()); // iki grubun üyesi: ikisinin birleşimi

  setGroupSelectable(doc, 'PANO-A', false);
  assert.deepEqual(expandPick(doc, a), [a]);
  doc.undo(); assert.equal(doc.groups.get('PANO-A').selectable, true);

  // kilitli katmandaki üye genişletmeye girmez
  doc.addLayer('KILIT', '#ffffff', { locked: true });
  doc.modifyIds('katman', [b], (e) => { e.layer = 'KILIT'; });
  assert.deepEqual(expandPick(doc, a).sort(), [a]);
  doc.undo();

  // silinen üye sayılmaz, geri alınınca döner
  doc.deleteIds('sil', [b]);
  assert.deepEqual(liveIds(doc, g), [a]);
  doc.undo();
  assert.deepEqual(liveIds(doc, g), [a, b]);

  renameGroup(doc, 'Pano-A', 'PANO-B');
  assert.ok(doc.groups.has('PANO-B') && !doc.groups.has('PANO-A'));
  assert.deepEqual([...doc.groups.keys()], ['PANO-B', '*A1']); // sıra korunur
  doc.undo();
  assert.deepEqual([...doc.groups.keys()], ['PANO-A', '*A1']);
  assert.equal(doc.groups.get('PANO-A').name, 'Pano-A');

  assert.equal(ungroupIds(doc, [a]), 1);
  assert.deepEqual([...doc.groups.keys()], ['*A1']);
  doc.undo();
  assert.equal(doc.groups.size, 2);
  assert.equal(removeGroups(doc, ['*a1', 'yok']), 1);
  assert.equal(gkey(' pano-a '), 'PANO-A');
  assert.equal(groupsOf(doc).size, 1);
});

test('.vcad gidiş-dönüş: gruplar yeni kimliklere eşlenir, silinen üye yazılmaz', () => {
  const { doc, ids: [a, b, c] } = docWith();
  createGroup(doc, { name: 'AYDINLATMA-Ş', desc: 'Salon armatürleri', ids: [a, c] });
  createGroup(doc, { unnamed: true, selectable: false, ids: [b, c] });
  doc.deleteIds('sil', [b]);
  const o = JSON.parse(JSON.stringify(doc.toNative({ app: 'VoltCAD' })));
  assert.deepEqual(o.groups.map((g) => [g.name, g.ids.length]), [['AYDINLATMA-Ş', 2], ['*A1', 1]]);
  const d2 = new CadDocument();
  d2.loadNative(o, 'x.vcad');
  assert.deepEqual([...d2.groups.keys()], ['AYDINLATMA-Ş', '*A1']);
  const g = d2.groups.get('AYDINLATMA-Ş');
  assert.equal(g.desc, 'Salon armatürleri');
  assert.deepEqual(g.ids.map((id) => d2.items.get(id).e.startPoint.x), [0, 20]);
  const u = d2.groups.get('*A1');
  assert.equal(u.unnamed, true); assert.equal(u.selectable, false);
  assert.deepEqual(u.ids.map((id) => d2.items.get(id).e.startPoint.x), [20]);
  // yeni çizim yüklenince gruplar sıfırlanır
  d2.load({ layers: [], blocks: [], entities: [], header: {} }, 'bos.dxf');
  assert.equal(d2.groups.size, 0);
});

// ---------------- gözden geçirme (v2) düzeltmeleri ----------------
test('pencere seçimi: toplu grup genişletme tek tek genişletmeyle aynı sonucu verir (Set ile, O(seçim + üye))', () => {
  const { doc, ids } = docWith(8);
  createGroup(doc, { name: 'A', ids: [ids[0], ids[1], ids[2]] });
  createGroup(doc, { name: 'B', selectable: false, ids: [ids[3], ids[4]] });
  createGroup(doc, { name: 'C', ids: [ids[2], ids[5]] });
  const hits = [ids[0], ids[3], ids[7]];
  const one = new Set(hits.flatMap((id) => expandPick(doc, id)));
  assert.deepEqual(new Set(expandPicks(doc, hits)), one);
  // yalnız seçilen üyenin seçilebilir grupları açılır (A); C'ye zincirleme yayılmaz, seçilemez B açılmaz
  assert.deepEqual(new Set(expandPicks(doc, hits)), new Set([ids[0], ids[1], ids[2], ids[3], ids[7]]));
  assert.deepEqual(expandPicks(doc, []), []);
  assert.deepEqual(expandPicks(docWith(2).doc, [5, 6]), [5, 6]); // grup yokken girdi aynen döner
});

test('Hızlı özellikler: spline uydurmalı POLYLINE2D çerçeve noktaları (bayrak 16) uzunluk/köşe sayısına girmez', () => {
  const sp = { type: 'POLYLINE2D', layer: '0', flag: 4, vertices: [
    { x: 0, y: 0, flag: 16 }, { x: 5, y: 10, flag: 16 }, { x: 10, y: 0, flag: 16 }, // çerçeve (çizilmez)
    { x: 0, y: 0, flag: 8 }, { x: 6, y: 8, flag: 8 }, { x: 10, y: 0, flag: 8 }] };
  const m = qpModel([sp]);
  near(field(m, 'plen').value, 10 + Math.hypot(4, 8)); // 10 + 8,944 (çerçeve dahil olsaydı 41,3)
  assert.equal(field(m, 'nv').value, 3);
});

test('Hızlı özellikler: blok açısı/ölçeği değişince öznitelikler (ATTRIB) ekleme noktası çevresinde birlikte döner/ölçeklenir', () => {
  const ins = { type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 100, y: 50, z: 0 }, xScale: 2, yScale: 2, zScale: 2, rotation: 0, columnSpacing: 7, rowSpacing: 9,
    attribs: [{ type: 'ATTRIB', tag: 'NO', text: 'S1', startPoint: { x: 110, y: 50, z: 0 }, textHeight: 2.5, rotation: 0 }] };
  const a = structuredClone(ins);
  setInsertRotation(a, 90);
  near(a.rotation, Math.PI / 2);
  near(a.attribs[0].startPoint.x, 100); near(a.attribs[0].startPoint.y, 60); near(a.attribs[0].rotation, Math.PI / 2);
  assert.deepEqual([a.insertionPoint.x, a.insertionPoint.y, a.xScale, a.yScale, a.columnSpacing, a.rowSpacing], [100, 50, 2, 2, 7, 9]);
  const b = structuredClone(ins);
  setInsertScale(b, 4); // ×2
  assert.deepEqual([b.xScale, b.yScale, b.zScale, b.columnSpacing, b.rowSpacing], [4, 4, 4, 7, 9]); // dizi aralıkları ayrı özellik
  near(b.attribs[0].startPoint.x, 120); near(b.attribs[0].textHeight, 5);
  const c = structuredClone(ins); field(qpModel([ins]), 'rot').set(c, 180); // QP alanı aynı işlevi kullanır
  near(c.attribs[0].startPoint.x, 90); near(c.attribs[0].startPoint.y, 50);
});

test('GROUP kısa adı G kayıtlı; eklenti komut adları çekirdek komutlarla çakışmaz', async () => {
  const { registry } = await import('../src/ext-api.js');
  await import('../src/ext/gripsqp.js');
  const { COMMANDS } = await import('../src/editor.js');
  for (const k of ['G', 'GROUP', 'GRUP', 'UNGROUP', 'UG', 'GRUPLAR', 'PICKSTYLE', 'QPROPS', 'QP']) {
    assert.ok(registry.commands[k], k);
    assert.equal(COMMANDS[k], undefined, `${k} çekirdek komutla çakışıyor`);
  }
  assert.equal(registry.commands.G, 'group');
});
