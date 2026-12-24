// 40 tipik AutoLISP rutini gerçek düzenleyici + yorumlayıcı + komut motoruyla çalıştırılır (tests/fixtures/r5-lisp/*.lsp)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { world, line, circ, pl, txt } from './r5-lisp-host.mjs';

const dir = new URL('./fixtures/r5-lisp/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.lsp')).map((f) => readFileSync(new URL(f, dir), 'utf8'));
async function load(inputs, ...ents) { const w = world(inputs); w.ids = w.add(...ents); for (const f of files) await w.lisp.evalString(f); w.out.length = 0; return w; }
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const at = (w, id) => w.doc.items.get(id).e;
/** Girdiler hazırlanan nesnelere bağlıysa: önce yükle, sonra kuyruğu doldur */
const run = async (w, n, ...inputs) => { w.inputs.push(...inputs); await w.run(n); assert.equal(w.inputs.length, 0, `${n}: kullanılmayan yanıt kaldı`); return w; };
const seed = (w, ...names) => names.forEach((n) => w.doc.addLayer(n));

test('dosyalarda tam 40 rutin var', () => assert.equal(files.join('\n').match(/^;; \d+ /gm).length, 40));

test('1 HEPSIAC', async () => {
  const w = await load([]); seed(w, 'A', 'B'); Object.assign(w.doc.layers.get('A'), { off: true, locked: true }); w.doc.layers.get('B').frozen = true;
  await run(w, 'HEPSIAC'); for (const l of w.doc.layers.values()) assert.deepEqual([!!l.off, !!l.frozen, !!l.locked], [false, false, false]);
  assert.match(w.text(), /acildi/);
});
test('2 KATIZOLE', async () => {
  const w = await load([], line(0, 0, 1, 1, { layer: 'B' })); seed(w, 'A', 'B');
  await run(w, 'KATIZOLE', w.ids[0]); assert.equal(w.editor.currentLayer, 'B'); assert.equal(!!w.doc.layers.get('B').off, false); assert.equal(w.doc.layers.get('A').off, true);
});
test('3 KATSAY', async () => { const w = await load([], line(0, 0, 1, 0), line(0, 0, 2, 0), circ(0, 0, 1)); await run(w, 'KATSAY'); assert.equal(w.text(), '\nCIRCLE: 1\nLINE: 2'); });
test('4 KATYAP', async () => { const w = await load([]); await run(w, 'KATYAP'); assert.equal(w.editor.currentLayer, 'PRIZ'); assert.ok(w.doc.layers.has('AYDINLATMA')); assert.equal(await w.ev('(cdr (assoc 62 (tblsearch "LAYER" "PRIZ")))'), '3'); });
test('5 KATDEG', async () => { const w = await load([], line(0, 0, 1, 0), circ(0, 0, 1, { layer: 'H' })); seed(w, 'H'); await run(w, 'KATDEG', [w.ids[0]], w.ids[1]); assert.equal(at(w, w.ids[0]).layer, 'H'); });
test('6 SIRANO', async () => { const w = await load([], txt('a', 0, 0), txt('b', 9, 0)); await run(w, 'SIRANO', '9', w.ids[1], w.ids[0], null); assert.deepEqual(w.ids.map((i) => at(w, i).text), ['L-010', 'L-009']); });
test('7 YAZIART', async () => { const w = await load([], txt('PANO9', 0, 0)); await run(w, 'YAZIART', w.ids[0], [0, -10], [0, -20], null); assert.deepEqual(w.ents('TEXT').map((e) => [e.text, e.startPoint.y]), [['PANO9', 0], ['PANO10', -10], ['PANO11', -20]]); });
test('8 ONEK', async () => { const w = await load([], txt('5', 0, 0), circ(0, 0, 1)); await run(w, 'ONEK', 'Q ', ' mm', 'ALL'); assert.equal(at(w, w.ids[0]).text, 'Q 5 mm'); });
test('9 BUYUK', async () => { const w = await load([], txt('pano', 0, 0)); await run(w, 'BUYUK', 'ALL'); assert.equal(at(w, w.ids[0]).text, 'PANO'); });
test('10 BUL', async () => { const w = await load([], txt('kablo NYY kablo', 0, 0), txt('x', 0, 0)); await run(w, 'BUL', 'kablo', 'hat'); assert.equal(at(w, w.ids[0]).text, 'hat NYY hat'); assert.match(w.text(), /1 yazi/); });
test('11 TOPLA', async () => { const w = await load([], txt('12.5', 0, 0), txt('abc', 0, 0), txt('7.25', 0, 0)); await run(w, 'TOPLA', 'ALL'); assert.match(w.text(), /= 19\.75/); });
test('12 YAZHIZA', async () => { const w = await load([], txt('a', 3, 0), txt('b', 8, -5)); await run(w, 'YAZHIZA', [...w.ids]); assert.deepEqual([at(w, w.ids[1]).startPoint.x, at(w, w.ids[1]).startPoint.y], [3, -5]); });
test('13 ALANYAZ', async () => { const w = await load([], pl([[0, 0], [400, 0], [400, 300], [0, 300]], true)); await run(w, 'ALANYAZ', w.ids[0]); const e = w.ents('TEXT')[0]; assert.equal(e.text, '12.00 m2'); assert.deepEqual([e.endPoint.x, e.endPoint.y, e.halign, e.valign], [200, 150, 1, 2]); });
test('14 PLUZ', async () => { const w = await load([], line(0, 0, 10, 0), pl([[0, 0], [3, 4]]), circ(0, 0, 1)); await run(w, 'PLUZ', 'ALL'); assert.match(w.text(), /21\.283/); });
const blk = (w, n, ents) => w.doc.blocks.set(n, { name: n, basePoint: { x: 0, y: 0, z: 0 }, entities: ents });
const ins = (name, x, o = {}) => ({ type: 'INSERT', name, insertionPoint: { x, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...o });
test('15 BLKSAY', async () => { const w = await load([]); blk(w, 'AR1', [circ(0, 0, 1)]); blk(w, 'PRZ', [circ(0, 0, 1)]); w.add(ins('PRZ', 0), ins('AR1', 5), ins('PRZ', 9)); await run(w, 'BLKSAY'); assert.equal(w.text(), '\nAR1.................1\nPRZ.................2'); });
test('16 OZNCSV', async () => {
  const w = await load([]); await run(w, 'BLKYAP'); await run(w, 'OZNCSV');
  assert.match(w.text(), /1 blok/); assert.equal(await w.ev('(progn (setq f (open "oznitelik.csv" "r") a (read-line f) b (read-line f) c (read-line f)) (close f) (list a (vl-string-search ";PRIZ1;NO;P7" b) c))').then((s) => /^\("?TUTAMAC;BLOK;ETIKET;DEGER"? \d+ nil\)$/.test(s)), true);
});
test('17 KOORTAB', async () => { const w = await load([], pl([[1, 2], [3.456, 4]])); await run(w, 'KOORTAB', w.ids[0], [100, 100]); assert.deepEqual(w.ents('TEXT').map((e) => e.text), ['No', 'X', 'Y', '1', '1.00', '2.00', '2', '3.46', '4.00']); assert.equal(w.ents('LINE').length, 1); });
test('18 DOSYAOKU', async () => { const w = await load([]); await w.ev('(progn (setq f (open "noktalar.txt" "w")) (foreach s (list "; baslik" "0,0" " 10,0 " "" "10,5.5") (write-line s f)) (close f))'); await run(w, 'DOSYAOKU'); const e = w.ents('LWPOLYLINE')[0]; assert.deepEqual(e.vertices.map((v) => [v.x, v.y]), [[0, 0], [10, 0], [10, 5.5]]); assert.equal(e.flag & 1, 1); });
test('19 RADSEC', async () => { const w = await load([], circ(0, 0, 1), circ(0, 0, 5), circ(0, 0, 9)); await run(w, 'RADSEC', '5'); assert.match(w.text(), /2 daire/); assert.deepEqual([...w.renderer.selection].sort(), w.ids.slice(1).sort()); });
test('20 SECRENK', async () => { const w = await load([], circ(0, 0, 1, { colorIndex: 1 }), circ(0, 0, 1), line(0, 0, 1, 0), line(0, 0, 1, 0, { layer: 'A' })); await run(w, 'SECRENK'); assert.equal(w.text(), '2'); });
test('21 BIRIM', async () => { const w = await load([]); await run(w, 'BIRIM'); assert.equal(w.text(), '\n1234.57|1\'-3 1/2"|1\'-3.50"|1.230E-04|30d0\'0"|45.00'.replace("30d0'0\"", "30d0'0\"")); });
test('22 TBLLIST', async () => { const w = await load([]); blk(w, 'AA', [circ(0, 0, 1), line(0, 0, 1, 1)]); await run(w, 'TBLLIST'); assert.match(w.text(), /\(\("AA" \. 2\)\)/); });
test('23 KUTU', async () => {
  let w = await load([]); w.lisp.sysvars.set('OSMODE', 37n); const os = await w.ev('(getvar "OSMODE")');
  await run(w, 'KUTU', [0, 0], [30, 20]); assert.deepEqual(w.ents('LWPOLYLINE')[0].vertices.map((v) => [v.x, v.y]), [[0, 0], [30, 0], [30, 20], [0, 20]]); assert.equal(await w.ev('(getvar "OSMODE")'), os);
  w = await load([]); await w.ev('(setvar "CMDECHO" 1)'); w.inputs.push([0, 0], 'ESC'); await w.run('KUTU').catch((e) => assert.ok(e.lispCancel || e.lispUser)); assert.equal(await w.ev('(getvar "CMDECHO")'), '1'); assert.doesNotMatch(w.text(), /Hata/); assert.equal(w.ents().length, 0);
});
test('24 BLKYAP', async () => { const w = await load([]); await run(w, 'BLKYAP'); const e = w.ents('INSERT')[0]; assert.equal(e.name, 'PRIZ1'); assert.equal(e.attribs.length, 1); assert.equal(e.attribs[0].tag, 'NO'); assert.equal(w.doc.blocks.get('PRIZ1').entities.length, 3); });
test('25 CIZPAUSE', async () => { const w = await load([]); await run(w, 'CIZPAUSE', [5, 5], '20'); const e = w.ents('CIRCLE')[0]; assert.deepEqual([e.center.x, e.radius, e.colorIndex], [5, 10, 1]); assert.match(w.text(), /10\.0/); });
test('26 PLCMD', async () => { const w = await load([]); await run(w, 'PLCMD', [0, 0], [10, 0], [10, 10], ''); assert.equal(w.ents('LWPOLYLINE')[0].vertices.length, 3); assert.match(w.text(), /Kose: 3/); });
test('27 OFSBOTH', async () => { const w = await load([], line(0, 0, 100, 0)); await run(w, 'OFSBOTH', '10', w.ids[0]); assert.deepEqual(w.ents('LINE').map((e) => e.startPoint.y).sort((a, b) => a - b), [-10, 0, 10]); });
test('28 SIFIRLA', async () => { const w = await load([], { ...line(0, 0, 5, 5), startPoint: { x: 0, y: 0, z: 7 }, endPoint: { x: 5, y: 5, z: 3 } }); await run(w, 'SIFIRLA'); const e = at(w, w.ids[0]); assert.deepEqual([e.startPoint.z, e.endPoint.z, e.endPoint.x], [0, 0, 5]); });
test('29 CIZTIP', async () => { const w = await load([]); await run(w, 'CIZTIP'); assert.match(w.text(), /^yakalandi: .+ \/ ab$/); });
test('30 BLKDEG', async () => { const w = await load([]); blk(w, 'ESKI1', [circ(0, 0, 1)]); blk(w, 'YENI', [circ(0, 0, 2)]); const [id] = w.add(ins('ESKI1', 3)); await run(w, 'BLKDEG', 'yeni'); assert.equal(at(w, id).name.toUpperCase(), 'YENI'); });
test('31 OZNDEG', async () => { const w = await load([]); await run(w, 'BLKYAP'); const id = w.doc.order.at(-1); await run(w, 'OZNDEG', id, 'no', 'P 12'); const a = at(w, id).attribs[0]; assert.equal(a.text?.text ?? a.text, 'P 12'); });
test('32 SONMESAFE', async () => { const w = await load([]); await run(w, 'SONMESAFE', ''); await run(w, 'SONMESAFE', '75'); await run(w, 'SONMESAFE', ''); assert.deepEqual(w.ents('LINE').map((e) => e.endPoint.x), [50, 75, 75]); assert.match(w.asked.at(-1), /<75\.0>/); });
test('33 XVERI', async () => { const w = await load([], circ(0, 0, 1)); await run(w, 'XVERI', w.ids[0]); assert.equal(w.text(), '\nDevre L1 16.0 A 3 faz'); });
test('34 ANAHTAR', async () => { const w = await load([]); await run(w, 'ANAHTAR', 'K', [0, 0]); const e = w.ents('LWPOLYLINE')[0]; near(Math.min(...e.vertices.map((v) => v.x)), -5); w.doc.undo(); assert.equal(w.ents().length, 0); await run(w, 'ANAHTAR', '', [1, 1]); assert.equal(w.ents('CIRCLE')[0].center.x, 6); });
test('35 VLAKAT', async () => { const w = await load([]); seed(w, 'A'); w.doc.layers.get('A').locked = true; await run(w, 'VLAKAT'); assert.equal(!!w.doc.layers.get('A').locked, false); assert.equal(w.text(), String(w.doc.layers.size)); });
test('36 VLACIZ', async () => { const w = await load([]); await run(w, 'VLACIZ'); assert.match(w.text(), /^\(100\.0 600\.0 \(50\.0 10\.0 0\.0\)\)$/); assert.deepEqual(w.ents().map((e) => e.type), ['LINE', 'CIRCLE', 'LWPOLYLINE', 'TEXT']); });
test('37 VLAATT', async () => { const w = await load([]); await run(w, 'BLKYAP'); await run(w, 'VLAATT', w.doc.order.at(-1)); assert.equal(w.text().trim(), 'NO=P7-A'); });
test('38 VLAUNDO', async () => { const w = await load([], line(0, 0, 1, 0), line(0, 1, 1, 1)); await run(w, 'VLAUNDO'); assert.equal(w.ents('LINE').length, 4); w.doc.undo(); assert.deepEqual(w.ents('LINE').map((e) => e.colorIndex), [256, 256]); });
test('39 REAK', async () => { const w = await load([], circ(0, 0, 1)); await run(w, 'REAK', w.ids[0]); await w.ev(`(vla-put-Radius (vlax-ename->vla-object (ssname (ssget "_X") 0)) 2.0)`); near(Number(await w.ev('*alan*')), 4 * Math.PI, 1e-4); await w.ev('(vlr-remove *rk*)'); w.out.length = 0; w.doc.modifyIds('x', w.ids, (e) => { e.radius = 3; }); await new Promise((r) => setTimeout(r, 20)); assert.equal(w.text(), ''); });
test('40 KOMREAK', async () => { const w = await load([]); await run(w, 'KOMREAK'); await w.ev('(command "_.CIRCLE" (list 0 0) 5)'); assert.equal(await w.ev('(list *olay* *bitti*)'), '(("CIRCLE") ("CIRCLE"))'); await w.ev('(vlr-remove-all)'); await w.ev('(command "_.CIRCLE" (list 0 0) 5)'); assert.equal(await w.ev('(length *olay*)'), '1'); });
