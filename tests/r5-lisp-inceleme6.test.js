// AutoLISP beşinci bağımsız inceleme: geçersiz değer başarı gibi dönmez, betikteki katman / stil komutları ekrandakilerle aynı sonucu verir, boş yanıt ayarı değiştirmez
import test from 'node:test';
import assert from 'node:assert/strict';
import { world, line, circ, pl, txt } from './r5-lisp-host.mjs';

const mod = async (e, g) => { const w = world(); w.add(e); const r = await w.ev(`(progn (setq d (entget (entlast))) (if (entmod (append d '(${g}))) T))`); return { w, r, e: w.ents()[0] }; };

test('entmod: ActiveX\'in reddettiği değerler entmod ile de reddedilir (nil döner, nesne değişmez)', async () => {
  const mt = { type: 'MTEXT', text: 'a', insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 2.5, rectWidth: 0, attachmentPoint: 1, rotation: 0, styleName: 'Standard' };
  const el = { type: 'ELLIPSE', center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 5, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: 2 * Math.PI };
  for (const [e, g] of [[line(0, 0, 9, 0), '(48 . 0.0)'], [line(0, 0, 9, 0), '(48 . -1.0)'], [line(0, 0, 9, 0), '(370 . 17)'], [line(0, 0, 9, 0), '(62 . 3.5)'], [txt('a', 0, 0), '(41 . 0.0)'], [txt('a', 0, 0), '(72 . 9)'], [txt('a', 0, 0), '(73 . 7)'], [mt, '(71 . 0)'], [el, '(11 0.0 0.0 0.0)'], [pl([[0, 0], [5, 0]]), '(43 . -1.0)']]) {
    const m = await mod(e, g); assert.equal(m.r, 'nil', g); assert.notEqual(m.w.text().trim(), '', g);
    for (const k of Object.keys(e)) assert.deepEqual(m.e[k], e[k], `${g} ${k}`); assert.equal(m.e.lineTypeScale, undefined); assert.equal(m.e.lineweight, undefined);
  }
  // geçerli değerler ve dosyadan gelen aykırı değerin dokunulmadan kalması
  assert.equal((await mod(line(0, 0, 9, 0), '(48 . 2.0) (370 . 50) (62 . 3)')).e.lineweight, 11);
  assert.equal((await mod(line(0, 0, 9, 0, { lineTypeScale: 0 }), '(62 . 3)')).r, 'T');
  assert.equal((await mod(txt('a', 0, 0, 2.5, { xScale: 0, halign: 9 }), '(1 . "b")')).e.text, 'b');
  assert.equal((await mod(circ(0, 0, 1), '(370 . -1) (62 . 256)')).r, 'T');
});

test('entmake / entmod LAYER ve STYLE: geçersiz renk, kalınlık, genişlik ve eğiklik nil döner; kayıt oluşmaz', async () => {
  for (const g of ['(62 . 300)', '(62 . 0)', '(62 . 256)', '(62 . 3.7)', '(370 . 17)', '(370 . 9999)']) {
    const w = world(); assert.equal(await w.ev(`(entmake '((0 . "LAYER") (2 . "K") (70 . 0) ${g}))`), 'nil', g); assert.equal(w.doc.layers.has('K'), false, g);
  }
  const w = world(); await w.ev('(entmake \'((0 . "LAYER") (2 . "K") (70 . 0) (62 . -3) (370 . 50)))');
  assert.deepEqual([w.doc.layers.get('K').color, w.doc.layers.get('K').off, w.doc.layers.get('K').lw], ['#00ff00', true, 50]);
  w.doc.layers.get('K').lw = 17; // dosyadan gelen aykırı kalınlık başka değişikliği engellemez
  assert.equal(await w.ev('(if (entmod (append (entget (tblobjname "LAYER" "K")) \'((62 . 5)))) T)'), 'T'); assert.equal(w.doc.layers.get('K').color, '#0000ff');
  for (const g of ['(41 . 0.0)', '(41 . -1.0)', '(50 . 9.0)']) { assert.equal(await w.ev(`(entmake '((0 . "STYLE") (2 . "S") (70 . 0) ${g}))`), 'nil', g); assert.equal(w.doc.textStyles.has('S'), false, g); }
});

test('-LAYER betikte: eşleşmeyen ad bildirilir, kalınlık ekrandaki komut gibi en yakın geçerli değere yuvarlanır, saydamlık 0–90', async () => {
  for (const o of ['"_C" 3 "yok"', '"_LO" "yok"', '"_F" "yok*"']) { const w = world(); await w.ev(`(command "_.-LAYER" ${o} "")`); assert.match(w.text(), /Eşleşen katman yok: yok/, o); }
  const w = world(); await w.ev('(command "_.-LAYER" "_N" "a" "_LW" 0.17 "a" "_LO" "a" "")'); assert.equal(w.doc.layers.get('a').lw, 18); assert.doesNotMatch(w.text(), /Eşleşen/);
  await assert.rejects(w.ev('(command "_.-LAYER" "_LW" 25 "a" "")'), /geçersiz çizgi kalınlığı/); assert.equal(w.doc.layers.get('a').lw, 18);
  for (const v of [-5, 95]) await assert.rejects(w.ev(`(command "_.-LAYER" "_TR" ${v} "a" "")`), /0 ile 90/); assert.equal(w.doc.layers.get('a').transparency, undefined);
  const q = world(); q.add(line(0, 0, 9, 0)); await q.ev('(command "_.CHPROP" (entlast) "" "_LW" 0.17 "")'); assert.equal(q.ents()[0].lineweight, 5); // LW_TABLE[5] = 0,18 mm
});

test('-STYLE ve PLINE: geçersiz yükseklik, genişlik, eğiklik sessizce başka değere çevrilmez', async () => {
  for (const a of ['-1 1 0', '0 0 0', '0 -2 0', '0 1 89']) { const w = world(); await assert.rejects(w.ev(`(command "_.-STYLE" "S" "arial.ttf" ${a} "_N" "_N")`), undefined, a); assert.equal(w.doc.textStyles.has('S'), false, a); }
  const w = world(); await w.ev('(command "_.-STYLE" "S" "arial.ttf" "" "" "" "_N" "_N")'); assert.equal(w.doc.textStyles.get('S').widthFactor, 1);
  for (const k of ['_W', '_H']) { const p = world(); await assert.rejects(p.ev(`(command "_.PLINE" "0,0" "${k}" -1 2 "5,5" "")`), /negatif/); assert.equal(p.ents().length, 0); }
});

test('boş yanıt ayarı değiştirmez: CHPROP, ORTHO, SNAP, GRID; ARC teğet yönü boşsa 0° sayılmaz', async () => {
  const w = world(); w.add(line(0, 0, 9, 0, { colorIndex: 3, lineTypeScale: 2, thickness: 1 }));
  await w.ev('(command "_.CHPROP" (entlast) "" "_C" "" "_LT" "" "_S" "" "_T" "" "_TR" "" "")');
  const e = w.ents()[0]; assert.deepEqual([e.colorIndex, e.lineTypeScale, e.thickness, e.transparency], [3, 2, 1, undefined]);
  w.editor.ortho = true; await w.ev('(command "_.ORTHO" "")'); assert.equal(w.editor.ortho, true);
  await assert.rejects(w.ev('(command "_.ORTHO" "abc")'), /ORTHO: abc/); assert.equal(w.editor.ortho, true);
  await w.ev('(command "_.ORTHO" "_OFF")'); assert.equal(w.editor.ortho, false);
  for (const n of ['SNAP', 'GRID']) { const m = `${n}MODE`, u = `${n}UNIT`, s = await w.ev(`(list (getvar "${m}") (getvar "${u}"))`); await w.ev(`(command "_.${n}" "")`); assert.equal(await w.ev(`(list (getvar "${m}") (getvar "${u}"))`), s); }
  const n = w.ents().length; await assert.rejects(w.ev('(command "_.ARC" "0,0" "_E" "10,5" "_D" "")'), /sayı bekleniyordu/); assert.equal(w.ents().length, n);
});

test('XDATA: 1070 / 1071 aralık dışı ya da kesirli değer dosyaya yazılmadan reddedilir', async () => {
  const w = world(); w.add(line(0, 0, 9, 0)); await w.ev('(regapp "A")');
  const put = (g) => w.ev(`(if (entmod (append (entget (entlast)) '((-3 ("A" ${g}))))) (cadr (cadr (assoc -3 (entget (entlast) '("A"))))))`);
  for (const g of ['(1070 . 99999)', '(1070 . -32769)', '(1070 . 5.5)', '(1071 . 3000000000.0)']) { assert.equal(await put(g), 'nil', g); assert.equal(w.ents()[0]._pass, undefined, g); }
  for (const g of ['(1070 . -32768)', '(1070 . 32767)', '(1071 . 99999)', '(1040 . 5.5)']) assert.equal(await put(g), g);
});

test('(entmake (entget …)) kopyası: SPLINE ağırlıkları korunur; dosyadan 0,0,0 gelen normal Z yönüdür', async () => {
  const w = world(), pt = (x, y) => ({ x, y, z: 0 });
  w.add({ type: 'SPLINE', degree: 3, flag: 4, controlPoints: [pt(0, 0), pt(1, 1), pt(2, 0), pt(3, 1)], knots: [0, 0, 0, 0, 1, 1, 1, 1], weights: [1, 2, 0.5, 1] });
  await w.ev('(entmake (entget (entlast)))'); const [a, b] = w.ents('SPLINE');
  assert.deepEqual(b.weights, [1, 2, 0.5, 1]); assert.deepEqual(b.knots, a.knots); assert.deepEqual(b.controlPoints, a.controlPoints); assert.equal(b.flag & 4, 4);
  w.add(circ(0, 0, 1, { extrusionDirection: { x: 0, y: 0, z: 0 } })); assert.equal(await w.ev('(assoc 210 (entget (entlast)))'), '(210 0.0 0.0 1.0)');
});
