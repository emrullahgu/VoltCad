// Rastgele düzenleme oturumları (sabit tohumlar): her komuttan sonra belge tutarlı, geri al / yinele birebir, kilitli katman korunur,
// KIRP / UZAT / KOPAR / BİRLEŞTİR / PARÇALA sonucu kaynak geometrinin üstünde. Uzun arama: VOLTCAD_TOHUM=1-5000 node --test <bu dosya>
import test from 'node:test';
import assert from 'node:assert/strict';
import { session } from './senaryo/kos.mjs';
import { check, ENT, rig, rng, snap, TYPES } from './senaryo/surucu.mjs';

console.warn = () => {};
const [a, b] = (process.env.VOLTCAD_TOHUM || '1-60').split('-').map(Number);
const GEO = ['TRIM', 'BREAK', 'BREAKATPOINT', 'EXTEND', 'JOIN', 'REVERSE', 'EXPLODE', 'BURST', 'ERASE', 'OVERKILL', 'FILLET'];
const PANO = ['COPY', 'MIRROR', 'ARRAYRECT', 'GROUP', 'UNGROUP', 'COPYCLIP', 'PASTECLIP', 'PASTEORIG', 'PASTEBLOCK', 'CUTCLIP', 'ERASE', 'OOPS', 'TRIM', 'SPLINEDIT'];

test(`rastgele oturum: bütün komutlar (tohum ${a}–${b})`, async () => { for (let s = a; s <= b; s++) await session(s); });
test('rastgele oturum: geometri komutları', async () => { for (let s = a; s <= b; s++) await session(s, { cmds: GEO }); });
test('rastgele oturum: kopya, pano, grup, OOPS', async () => { for (let s = a; s <= b; s++) await session(s, { cmds: PANO }); });
// daha önce hata bulan tohumlar
test('rastgele oturum: bulunan hataların tohumları', async () => { for (const s of [283, 303, 798, 990, 1225, 2718, 2915, 10052, 10403, 20998]) { await session(s); await session(s, { cmds: GEO }); } await session(21037, { cmds: PANO }); });
test('rastgele oturum: geometrik kısıtlı nesneler', async () => { for (let s = a; s <= b; s++) await session(s, { cons: true, n: 10, types: ['line', 'line', 'line', 'arc', 'circle', 'pline', 'insert', 'dimLin'] }); });
// art arda kırpılan yay ve elips yayında açıklığı ~0 kalan parça tam elips / daire olarak çiziliyordu
test('rastgele oturum: art arda KIRP, kısalan yaylar', async () => {
  for (let s = 40; s <= 70; s++) await session(s, { cmds: ['TRIM', 'TRIM', 'TRIM', 'MIRROR', 'BREAK', 'OOPS', 'EXTEND', 'SCALE', 'ROTATE'], steps: 20, types: ['earc', 'ellipse', 'poly2d', 'line', 'arc', 'pline', 'spline', 'splineFit'], at: [0, 0] });
});

test('tohum 2026: bütün türler, döndürülmüş KKS ve büyük koordinatlarda her dönüşümden sonra U / REDO', () => {
  const r = rng(2026);
  const commands = [
    ['MOVE', '0,0', '@10,3'], ['COPY', '0,0', '@7,4', ''],
    ['ROTATE', '0,0', 'Copy', 'Reference', '10', '40'],
    ['SCALE', '0,0', 'Reference', '2', '3'], ['MIRROR', '0,0', '5,7', 'Yes'],
    ['STRETCH', '0,0', '@5,1'], ['ALIGN', '0,0', '3,2', '10,0', '3,17', '', 'Yes'],
  ];
  for (const inputs of commands) {
    const x = r.int(1e6, 1e7), y = r.int(-1e7, -1e6);
    const { doc, ed } = rig({ view: [x, y] });
    ed.setUcs({ o: [x, y], a: r.real(-Math.PI, Math.PI) });
    doc.header.MIRRTEXT = r.int(0, 1);
    const ids = doc.addEntities('ekle', TYPES.map((k, i) => ENT[k](x + i * 50, y + r.int(-20, 20))));
    const before = snap(doc);
    for (const id of ids) ed.sel.add(id);
    for (const input of inputs) ed.input(input);
    const after = snap(doc);
    assert.notEqual(after, before, inputs[0]);
    assert.equal(check(doc), null, inputs[0]);
    ed.input('U'); assert.equal(snap(doc), before, inputs[0]);
    ed.input('REDO'); assert.equal(snap(doc), after, inputs[0]);
  }
});
