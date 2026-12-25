import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { registry } from '../src/ext-api.js';
import { SYSVARS } from '../src/sysvars.js';

const val = (a) => a.text?.text ?? a.text;

test('-BLOCK / -INSERT: öznitelikli kapı bloğu yazılarak tanımlanır ve eklenir', () => {
  const c = cizim().go('REC', '0,0', '90,10', '-ATTDEF', '', 'KAPI_NO', 'Kapı numarası?', 'K1', '45,20', '10', '0', '-B', 'Kapi', '0,0', 'ALL', '');
  assert.equal(c.all().length, 0, '-BLOCK nesneleri kaldırır'); assert.equal(c.doc.blocks.get('Kapi').entities.length, 2);
  c.go('-I', 'kapi', '100,100', '', '', '', 'K 12');
  c.go('-I', '', 'S', '2', 'R', '90', '300,0', '');
  const [a, b] = c.all('INSERT');
  assert.equal(val(a.attribs[0]), 'K 12'); assert.equal(a.name, 'Kapi');
  assert.equal(val(b.attribs[0]), 'K1'); assert.equal(b.xScale, 2); assert.ok(Math.abs(b.rotation - Math.PI / 2) < 1e-9);
  c.go('-INSERT', '*Kapi', '0,300', '1', '0'); assert.equal(c.all('LWPOLYLINE').length, 1);
  c.go('U'); assert.equal(c.all('LWPOLYLINE').length, 0);
  assert.deepEqual(c.errs(), []);
});

test('-INSERT: X / Y ölçeği, karşı köşe ve olmayan blok', () => {
  const c = cizim().go('REC', '0,0', '10,10', '-B', 'KUTU', '', 'L', '', '-I', 'YOK');
  assert.match(c.msg, /YOK/);
  c.go('KUTU', '0,0', '2', '3', '30', '-I', '', '50,50', '#80,70', '');
  const [a, b] = c.all('INSERT');
  assert.deepEqual([a.xScale, a.yScale], [2, 3]); assert.deepEqual([b.xScale, b.yScale], [30, 20]);
});

test('-BLOCK var olan ada <Hayır> ile döner, Evet yeniden tanımlar', () => {
  const c = cizim().go('C', '0,0', '5', '-B', 'X1', '0,0', 'L', '', '-I', 'X1', '0,0', '', '', '', 'C', '0,0', '9', '-B', 'X1', '', 'X1', 'Y', '0,0', 'L', '');
  assert.equal(c.doc.blocks.get('X1').entities[0].radius, 9);
  c.go('U'); assert.equal(c.doc.blocks.get('X1').entities[0].radius, 5); assert.equal(c.all('CIRCLE').length, 1);
});

test('-HATCH: desen, ölçek, açı, iç nokta; ada boş kalır; tek geri alma', () => {
  const c = cizim().go('REC', '0,0', '100,100', 'C', '50,50', '20', '-H', 'P', 'ANSI31', '2', '45', '10,10', '');
  const h = c.last('HATCH') || c.all('HATCH')[0];
  assert.equal(h.patternName, 'ANSI31'); assert.equal(h.patternScale, 2); assert.equal(h.boundaryPaths.length, 2);
  c.go('U'); assert.equal(c.all('HATCH').length, 0);
  c.go('-H', 'P', 'S', 'S', 'L', '', ''); assert.equal(c.all('HATCH').length, 1);
  c.go('-H', '900,900'); assert.match(c.msg, /sınırı bulunamadı/); c.go('');
  assert.equal(c.all('HATCH').length, 1);
});

test('TEXT: Enter son yazının altına aynı ayarlarla sürer; açı anımsanır', () => {
  const c = cizim().go('TEXT', '0,0', '6', '90', 'Salon 1', '', 'TEXT', '', 'Mutfak', '', 'TEXT', '50,0', '', '', 'Oda', '');
  const [a, b, d] = c.all('TEXT');
  assert.equal(a.text, 'Salon 1'); assert.equal(b.textHeight, 6); assert.ok(Math.abs(b.startPoint.x - 10) < 1e-9);
  assert.ok(Math.abs(d.rotation - Math.PI / 2) < 1e-9);
  cizim().go('TEXT', '0,0', '3', '0', 'x', ''); // oturum varsayılanı öteki testlere taşınmasın
});

test('-MTEXT: karşı köşe seçenekleri', () => {
  const c = cizim().go('-MTEXT', '0,0', 'H', '3', 'J', 'MC', 'R', '90', 'L', 'E', '1.5x', '100,-50', 'Genel notlar', '2. satır', '');
  const e = c.last('MTEXT');
  assert.deepEqual([e.insertionPoint.x, e.insertionPoint.y, e.textHeight, e.attachmentPoint, e.rectWidth, e.lineSpacing, e.lineSpacingStyle], [50, -25, 3, 5, 100, 1.5, 2]);
  assert.equal(e.text, 'Genel notlar\\P2. satır'); assert.ok(Math.abs(e.rotation - Math.PI / 2) < 1e-9);
});

test('TRIM: cuTting edges isteminde Last / ALL', () => {
  const c = cizim().go('L', '0,0', '100,0', '', 'L', '50,-10', '50,10', '', 'L', '70,-10', '70,10', '', 'TR', 'T', 'L', '', [60, 0], '');
  const h = c.all('LINE').filter((e) => e.startPoint.y === 0 && e.endPoint.y === 0);
  assert.equal(h.length, 1); assert.deepEqual([h[0].startPoint.x, h[0].endPoint.x], [70, 100]);
});

test('CHPROP / CHANGE / COLOR / SETBYLAYER', () => {
  const c = cizim().go('L', '0,0', '100,0', '', '-LAYER', 'M', 'DUVAR', '', 'CHPROP', 'L', '', 'C', 'red', 'LA', 'duvar', 'LW', '0.5', 'S', '2', '');
  let e = c.last('LINE'); assert.deepEqual([e.colorIndex, e.layer, e.lineTypeScale], [1, 'DUVAR', 2]); assert.ok(e.lineweight >= 0 && e.lineweight < 24);
  c.go('U'); assert.equal(c.last('LINE').layer, '0'); c.go('REDO');
  c.go('SETBYLAYER', 'ALL', '', '', ''); e = c.last('LINE'); assert.equal(e.colorIndex, 256); assert.equal(e.lineweight, 29);
  c.go('CHANGE', 'L', '', '0,20'); assert.equal(c.last('LINE').startPoint.y, 20);
  c.go('COLOR', '3', 'C', '0,0', '5'); assert.equal(c.last('CIRCLE').colorIndex, 3);
  c.go('CECOLOR', '12,200,3', 'C', '0,0', '6'); assert.equal(c.last('CIRCLE').color, 0x0cc803);
  c.go('CECOLOR', 'BYLAYER', 'SELECT', 'L', '', 'E', 'P', ''); assert.equal(c.all('CIRCLE').length, 1);
  assert.deepEqual(c.errs(), []);
});

test('-ARRAY: dikdörtgen ve polar ayrı kopyalar (AutoCAD: satır, sütun, satır aralığı, sütun aralığı)', () => {
  const c = cizim().go('C', '0,0', '2', '-AR', 'L', '', 'R', '2', '3', '25', '30');
  const xy = () => c.all('CIRCLE').map((e) => `${Math.round(e.center.x)},${Math.round(e.center.y)}`).sort();
  assert.deepEqual(xy(), ['0,0', '0,25', '30,0', '30,25', '60,0', '60,25']);
  c.go('U'); assert.equal(c.all().length, 1); c.go('U');
  c.go('C', '100,0', '2', '-ARRAY', 'L', '', 'P', '0,0', '3', '180', '');
  assert.deepEqual(xy(), ['-100,0', '0,100', '100,0']);
  c.go('U', '-ARRAY', 'L', '', 'P', '0,0', '4', '', 'N'); assert.deepEqual(xy(), ['-100,0', '0,-100', '0,100', '100,0']);
  c.go('-ARRAY', 'L', '', '', '1', '1'); assert.match(c.msg, /Tek öğeli/);
});

test('nesne seçin istemlerinde L: PEDIT, DIVIDE; altta daha yakın nesne olsa da son nesne', () => {
  const c = cizim().go('L', '0,0', '50,0', '50,50', '', 'PE', 'L', '', 'J', 'ALL', '', 'W', '2', '');
  assert.equal(c.all().length, 1); assert.equal(c.all()[0].constantWidth, 2);
  c.go('C', '0,0', '20', 'DIV', 'L', '4'); assert.equal(c.all('POINT').length, 4);
  assert.equal(Object.hasOwn(c.ed, 'hitCandidates'), false);
});

test('SOLID ve MREDO, -BOUNDARY', () => {
  const c = cizim().go('SO', '0,0', '10,0', '0,10', '10,10', '', 'SO', '20,0', '30,0', '20,10', '');
  assert.equal(c.ed.tool, null);
  assert.deepEqual(c.all('SOLID').map((e) => [e.corner3.x, e.corner4.x, e.corner4.y]), [[0, 10, 10], [20, 20, 10]]);
  c.go('U', 'U', 'MREDO', '2'); assert.equal(c.all('SOLID').length, 2);
  c.go('REC', '100,0', '130,30', '-BO', '105,5', ''); assert.equal(c.all('LWPOLYLINE').length, 2);
});

test('-ARRAY polar: öğe sayısı yerine aralarındaki açı', () => {
  const xy = (...s) => cizim().go('C', '10,0', '2', '-AR', 'L', '', 'P', '0,0', ...s, '').all('CIRCLE').map((e) => `${Math.round(e.center.x)},${Math.round(e.center.y)}`);
  assert.deepEqual(xy('', '90', '30'), ['10,0', '9,5', '5,9', '0,10']);
  assert.deepEqual(xy('3', '0', '-90'), ['10,0', '0,-10', '-10,0']);
  assert.equal(xy('', '', '90').length, 4);
});

test('OOPS: son SİL ve -BLOCK nesneleri, aradaki işlemler korunarak geri gelir', async () => {
  const c = cizim().go('L', '0,0', '10,0', '', 'E', 'L', '', 'C', '5,5', '1', 'OOPS');
  assert.deepEqual(c.all().map((e) => e.type), ['LINE', 'CIRCLE']);
  c.go('OOPS'); assert.match(c.msg, /yok/); c.go('U'); assert.deepEqual(c.all().map((e) => e.type), ['CIRCLE']);
  c.go('-B', 'A1', '5,5', 'L', '', 'OOPS'); assert.equal(c.all('CIRCLE').length, 1); assert.ok(c.doc.blocks.has('A1'));
  const d = cizim(); await d.script('LINE 0,0 1,0 \nERASE L \nOOPS\n'); assert.equal(d.all('LINE').length, 1);
  await d.script('CIRCLE 5,5 1\n-BLOCK A2 0,0 L \n'); assert.ok(d.doc.blocks.has('A2')); assert.equal(d.all('CIRCLE').length, 0);
  await d.script('OOPS\n'); assert.equal(d.all('CIRCLE').length, 1, 'betikteki -BLOCK');
});

test('-MTEXT Tam satır aralığı DXF grup 73 = 2 yazılır', () => {
  const c = cizim().go('-MTEXT', '0,0', 'L', 'E', '1x', '100,-50', 'a', '');
  assert.match(writeDxf2004(c.doc).toString('latin1').replace(/\r/g, ''), /AcDbMText[^]*?\n *73\n *2\n *44\n *1\.0/);
});

test('-ARRAY: satır ve sütun aralığı iki noktayla gösterilir; birim hücre yalnız çok sütunda', () => {
  const xy = (...s) => cizim().go('C', '0,0', '1', '-AR', 'L', '', 'R', ...s).all('CIRCLE').map((e) => [e.center.x, e.center.y]);
  assert.deepEqual(xy('3', '1', '0,0', '#0,10'), [[0, 0], [0, 10], [0, 20]]);
  assert.deepEqual(xy('1', '3', '0,0', '#5,0'), [[0, 0], [5, 0], [10, 0]]);
  assert.deepEqual(xy('2', '2', '0,0', '#5,8').sort(), [[0, 0], [0, 8], [5, 0], [5, 8]]);
});

test('-ARRAY polar: aşırı öğe sayısı kurulmadan reddedilir, istem sürer', () => {
  const c = cizim().go('C', '10,0', '1', '-AR', 'L', '', 'P', '0,0', '', '360', '0.000000001');
  assert.match(c.msg, /çok büyük/); c.go('90', ''); assert.equal(c.all('CIRCLE').length, 4);
  c.go('-AR', 'L', '', 'P', '0,0', '5000000000'); assert.match(c.msg, /çok büyük/);
  c.go('2', '180', ''); assert.equal(c.all('CIRCLE').length, 5);
});

test('OOPS, @ ve TEXT Enter: belgeye başka dosya yüklenince önceki çizimin nesnesi ve noktası gelmez', () => {
  const c = cizim().go('TEXT', '50,50', '5', '0', 'a', '', 'L', '70,70', '80,80', '', 'E', 'L', '');
  c.doc.load({ layers: [], blocks: [], entities: [], header: {} }, 'yeni');
  c.go('OOPS'); assert.match(c.msg, /yok/); assert.equal(c.all().length, 0);
  c.go('L', '@1,1', '@1,1', ''); assert.deepEqual([c.last().startPoint.x, c.last().endPoint.x], [1, 2]);
  c.go('TEXT', ''); assert.equal(c.ed.tool, null);
});

test('SELECT / SEC / SEÇ tek işleyiciye gider (iki eklenti aynı adı farklı işleyiciyle kaydetmez)', () => {
  assert.deepEqual(['SELECT', 'SEC', 'SEÇ'].map((k) => registry.commands[k]), ['selectcmd', 'selectcmd', 'selectcmd']);
});

test('-ATTDEF: sabit yükseklikli yazı stilinde yükseklik sorulmaz', () => {
  const c = cizim(); c.doc.textStyles.set('SABIT', { name: 'SABIT', font: 'txt.shx', fixedHeight: 5, widthFactor: 1 });
  c.go('-ATTDEF', '', 'NO', '', 'A1', 'S', 'SABIT', '10,20', '0');
  const a = c.last('ATTDEF');
  assert.equal(a.text?.textHeight ?? a.textHeight, 5); assert.equal(c.ed?.tool ?? null, null);
});

test('-HATCH: Gelişmiş ve çizim sırası seçeneklerinde AutoCAD harfleri', () => {
  const c = cizim(), old = SYSVARS.get('HPDRAWORDER');
  try {
    c.go('REC', '0,0', '100,100', 'C', '50,50', '20', '-H', 'A', 'I', 'O', 'A', 'N', '', 'DR', 'B', 'S', 'ALL', '', '');
    const h = c.all('HATCH')[0]; assert.equal(h.hatchStyle, 1); assert.equal(h.associativity, 0);
    assert.equal(SYSVARS.get('HPDRAWORDER'), 1); assert.equal(c.all()[0].type, 'HATCH');
    c.go('-H', 'DR', 'F', 'DR', 'H', 'DR', 'D', 'DR', 'N', 'A', 'I', 'N', '', 'S', 'ALL', '', ''); // 0 numaralı seçenekler de geçer
    assert.equal(SYSVARS.get('HPDRAWORDER'), 0); assert.equal(c.last('HATCH').hatchStyle, 0);
    assert.deepEqual(c.errs(), []);
  } finally { SYSVARS.set('HPDRAWORDER', old); }
});

test('-ARRAY Polar, döndürmeden: baz noktası son seçilen nesnenin kendi noktasıdır (blok: ekleme, çizgi: başlangıç)', () => {
  const xy = (p) => [p.x, p.y].map((v) => Math.round(v) + 0);
  const c = cizim().go('L', '0,0', '10,0', '', '-B', 'B1', '0,0', 'L', '', '-I', 'B1', '20,0', '', '', '', '-AR', 'L', '', 'P', '0,0', '4', '360', 'N');
  assert.deepEqual(c.all('INSERT').map((e) => xy(e.insertionPoint)), [[20, 0], [0, 20], [-20, 0], [0, -20]]);
  c.go('L', '50,0', '60,0', '', '-AR', 'L', '', 'P', '0,0', '2', '360', 'N');
  assert.deepEqual([xy(c.last('LINE').startPoint), xy(c.last('LINE').endPoint)], [[-50, 0], [-40, 0]]);
});

test('Döndürülmüş UCS: MTEXT kutusu ve TEXT açısı UCS eksenlerine göredir', () => {
  const c = cizim(), near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);
  c.ed.ucs = { o: [100, 0], a: Math.PI / 2 };
  c.go('-T', '0,0', '@100,50', 'x', ''); const m = c.last('MTEXT'); // UCS sol üst (0,50) → dünya (50,0)
  near(m.insertionPoint.x, 50); near(m.insertionPoint.y, 0); near(m.rectWidth, 100); near(m.rotation, Math.PI / 2);
  c.go('TEXT', 'L', '0,0', '5', '0', 'a', '', 'TEXT', '10,10', '', '', 'b', '', 'TEXT', '', 'c', '');
  for (const e of c.all('TEXT')) near(e.rotation, Math.PI / 2);
  c.ed.ucs = null; c.go('TEXT', '', 'd', ''); near(c.last('TEXT').rotation, Math.PI / 2); // altına devam: aynı doğrultu
  c.go('TEXT', '0,0', '5', '0', 'e', ''); near(c.last('TEXT').rotation, 0);
});
