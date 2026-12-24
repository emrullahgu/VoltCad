// Bir komut = bir geri alma adımı (AutoCAD U), Ctrl+Z komut içinde, nokta/sayı ayrımı, PLINE Kapat, BREAK tıklama
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { undoKey } from '../src/cmdundo.js';
import { parseZoomInput } from '../src/cmdline/zoom.js';
import { setLang, getLang } from '../src/i18n.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);

test('çok parçalı ÇİZGİ tek U ile geri alınır, REDO hepsini getirir', () => {
  const R = cizim().go('L', '0,0', '10,0', '10,10', '0,10', 'C');
  assert.equal(R.all('LINE').length, 4);
  R.go('U'); assert.equal(R.all('LINE').length, 0);
  R.go('REDO'); assert.equal(R.all('LINE').length, 4);
  R.go('L', '50,50', '60,50', ''); R.go('U');
  assert.equal(R.all('LINE').length, 4, 'yalnız son komut geri alınır');
});

test('komut içi Geri al parça parça kalır; Esc ile kesilen komut da tek adımdır', () => {
  const R = cizim().go('L', '0,0', '10,0', '10,10', 'U', '20,0');
  assert.equal(R.all('LINE').length, 2);
  R.ed.cancel();
  assert.equal(R.all('LINE').length, 2, 'Esc çizilenleri silmez');
  R.go('U'); assert.equal(R.all('LINE').length, 0);
});

test('KOPYALA ve ÖTELE yinelenen sonuçları tek adımdır', () => {
  const R = cizim().go('L', '0,0', '100,0', '', 'CO', 'L', '', '0,0', '0,10', '0,20', '0,30', '');
  assert.equal(R.all('LINE').length, 4);
  R.go('U'); assert.equal(R.all('LINE').length, 1);
  R.go('O', '10', [50, 0], [50, 40], [50, 10], [50, 40], '');
  assert.equal(R.all('LINE').length, 3);
  R.go('U'); assert.equal(R.all('LINE').length, 1);
});

test('UNDO sayısı komut sayar; BE/E grubu ve M/B işareti bozulmaz', () => {
  const R = cizim().go('L', '0,0', '10,0', '10,10', '', 'C', '0,0', '5', 'L', '0,0', '1,1', '2,0', '');
  R.go('UNDO', '2');
  assert.deepEqual(R.all().map((e) => e.type), ['LINE', 'LINE']);
  R.go('UNDO', 'BE', 'L', '0,0', '5,5', '6,6', '', 'C', '0,0', '9', 'UNDO', 'E', 'U');
  assert.equal(R.all().length, 2);
  R.go('UNDO', 'M', 'L', '0,0', '5,5', '6,6', '', 'C', '0,0', '9', 'UNDO', 'B');
  assert.equal(R.all().length, 2);
});

test('betikte de bir komut bir adımdır', async () => {
  const R = cizim();
  await R.script('LINE 0,0 10,0 10,10 C\nCIRCLE 0,0 5\n');
  assert.equal(R.all().length, 4);
  R.go('U'); assert.equal(R.all().length, 3);
  R.go('U'); assert.equal(R.all().length, 0);
});

test('Ctrl+Z: komut içinde son parçayı, boşta son komutu geri alır', () => {
  const R = cizim().go('L', '0,0', '10,0', '10,10');
  undoKey(R.ed);
  assert.equal(R.all('LINE').length, 1);
  assert.equal(R.ed.tool?.name, 'line', 'komut sürer');
  R.go('0,10', '');
  assert.deepEqual([R.last('LINE').startPoint.x, R.last('LINE').startPoint.y], [10, 0]);
  undoKey(R.ed); assert.equal(R.all('LINE').length, 0);
});

test('açı/mesafe isteminde yazılan 0,0 noktadır (DÖNDÜR Referans)', () => {
  const R = cizim().go('L', '0,0', '10,0', '', 'RO', 'L', '', '0,0', 'R', '0,0', '10,0', '90');
  near(R.last('LINE').endPoint.x, 0); near(R.last('LINE').endPoint.y, 10);
});

test('yarıçapta a,b: Türkçede ondalık + uyarı, #a,b nokta; İngilizcede nokta', () => {
  const R = cizim().go('C', '0,0', '2,5');
  near(R.last('CIRCLE').radius, 2.5);
  near(cizim().go('C', '0,0', '#30,40').last('CIRCLE').radius, 50);
  const l = getLang();
  try { setLang('en'); near(cizim().go('C', '0,0', '30,40').last('CIRCLE').radius, 50); near(cizim().go('C', '0,0', '2.5').last('CIRCLE').radius, 2.5); } finally { setLang(l); }
});

test('PLINE iki noktadan sonra Kapat sunar', () => {
  const e = cizim().go('PL', '0,0', '10,0', 'C').last('LWPOLYLINE');
  assert.equal(e.vertices.length, 2); assert.ok(e.flag & 1);
});

test('BREAK: ikinci nokta daireye tıklanınca Merkez yakalaması kopmayı engellemez', () => {
  const R = cizim().go('C', '0,0', '50', 'BR', [50, 0], [0, 50]);
  assert.equal(R.all('CIRCLE').length, 0);
  near(R.last('ARC').startAngle, Math.PI / 2);
  near(R.last('ARC').endAngle % (2 * Math.PI), 0);
});

test('ZOOM ölçeği kesirli yazılır: 1/50XP', () => {
  assert.deepEqual(parseZoomInput('1/50xp'), { scale: 0.02, rel: true });
  assert.deepEqual(parseZoomInput('1/2'), { scale: 0.5, rel: false });
  assert.equal(parseZoomInput('1/0'), null);
});

test('-ATTDEF: kipler, etiket, istem, değer, yaslama, yükseklik, açı; Enter öncekinin altına', () => {
  const R = cizim().go('-ATTDEF', '', 'kapino', 'Kapı no', 'K1', 'MC', '100,50', '10', '90');
  const a = R.last('ATTDEF');
  assert.deepEqual([a.tag, a.prompt, a.text, a.textHeight, a.halign, a.valign, a.flags, a.lockPosition], ['KAPINO', 'Kapı no', 'K1', 10, 1, 2, 0, true]);
  near(a.rotation, Math.PI / 2);
  R.go('-ATTDEF', 'I', 'C', '', 'iki kelime', 'TIP', 'X', '');
  const b = R.last('ATTDEF');
  assert.deepEqual([b.tag, b.text, b.flags, b.halign], ['TIP', 'X', 3, 1], 'sabit: istem sorulmaz; boşluklu etiket reddedilir');
  near(b.startPoint.x, 115); near(b.startPoint.y, 50);
  R.go('-ATTDEF', 'I', 'C', '', 'UZUN', '', '', 'J', 'F', '0,0', '10,10', '2');
  const f = R.last('ATTDEF');
  assert.deepEqual([f.halign, f.endPoint.x, f.endPoint.y], [5, 10, 10]); near(f.rotation, Math.PI / 4);
  R.go('U'); assert.equal(R.all('ATTDEF').length, 2);
});

test('komutlar arasında yapılan bağımsız düzenlemeler (palet, tutamaç) birleşmez', () => {
  const R = cizim().go('L', '0,0', '10,0', '10,10', '', 'UNITMODE');
  const n = R.doc.undoStack.length;
  for (let i = 0; i < 3; i++) R.doc.addEntities('x', [{ type: 'CIRCLE', layer: '0', center: { x: i, y: 0, z: 0 }, radius: 1 }]);
  R.go('C', '0,0', '5');
  assert.equal(R.doc.undoStack.length, n + 4);
});

test('40 rastgele komut tam geri alınır ve yinelenir', () => {
  const R = cizim(); let s = 7; const rnd = (k) => { s = (s * 1103515245 + 12345) % 2147483648; return s % k; };
  const pt = () => `${rnd(400) - 200},${rnd(400) - 200}`;
  const states = [JSON.stringify(R.all())];
  for (let i = 0; i < 40; i++) {
    const before = R.doc.undoStack.length;
    switch (rnd(5)) {
      case 0: R.go('L', '-150,7', pt(), pt(), 'U', pt(), pt(), ''); break;
      case 1: R.go('C', pt(), String(5 + rnd(40))); break;
      case 2: if (R.all().length) R.go('CO', 'L', '', '0,0', '13,17', '26,34', '', ''); break;
      case 3: if (R.all().length) R.go('E', 'L', ''); break;
      default: R.go('PL', pt(), pt(), pt(), 'C');
    }
    R.ed.cancel();
    assert.ok(R.doc.undoStack.length - before <= 1, 'bir komut en çok bir adım');
    if (R.doc.undoStack.length > before) states.push(JSON.stringify(R.all()));
  }
  for (let i = states.length - 2; i >= 0; i--) { R.go('U'); assert.equal(JSON.stringify(R.all()), states[i], `geri ${i}`); }
  for (let i = 1; i < states.length; i++) { R.go('REDO'); assert.equal(JSON.stringify(R.all()), states[i], `yinele ${i}`); }
});
