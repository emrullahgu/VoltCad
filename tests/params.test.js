// Parametre tablosu ve güvenli ifade ayrıştırıcı (src/params.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  tokenize, parseExpr, evaluate, evaluateAll, refsOf, validName, ExprError, getParams, setParam, deleteParam, updateParams,
  getParamValue, evaluateDoc, newDimName, serializeParams, restoreParams, unitFactorMm,
} from '../src/params.js';
import { CadDocument } from '../src/document.js';

const near = (a, b, t = 1e-9) => Math.abs(a - b) < t;
const L = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });
const len = (e) => Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y);

test('ifade: işlem önceliği, üs sağdan birleşir, tekli eksi', () => {
  assert.equal(evaluate('1 + 2 * 3'), 7);
  assert.equal(evaluate('(1 + 2) * 3'), 9);
  assert.equal(evaluate('2 ^ 3 ^ 2'), 512);
  assert.equal(evaluate('-2 ^ 2'), -4);
  assert.equal(evaluate('2 ^ -1'), 0.5);
  assert.equal(evaluate('10 - 4 - 3'), 3);
  assert.equal(evaluate('12 / 4 / 3'), 1);
  assert.equal(evaluate('7 % 4'), 3);
  assert.equal(evaluate('--3'), 3);
  assert.equal(evaluate('1.5e2 + .5'), 150.5);
});

test('ifade: fonksiyonlar (trigonometri derece), sabitler, ; ayırıcı', () => {
  assert.ok(near(evaluate('sin(30)'), 0.5));
  assert.ok(near(evaluate('cos(60)'), 0.5));
  assert.ok(near(evaluate('tan(45)'), 1));
  assert.ok(near(evaluate('asin(0.5)'), 30));
  assert.ok(near(evaluate('acos(0)'), 90));
  assert.ok(near(evaluate('atan(1)'), 45));
  assert.ok(near(evaluate('atan2(1; -1)'), 135));
  assert.equal(evaluate('sqrt(16) + abs(-2)'), 6);
  assert.equal(evaluate('min(3, 1, 2) + max(4; 9)'), 10);
  assert.equal(evaluate('round(2.5) + round(-2.5) + floor(2.7) + ceil(2.1) + trunc(-2.7)'), 3 + -3 + 2 + 3 + -2);
  assert.ok(near(evaluate('pi'), Math.PI));
  assert.ok(near(evaluate('PI * 2'), 2 * Math.PI));
  assert.ok(near(evaluate('ln(e) + log(1000) + exp(0) + pow(2, 10)'), 1 + 3 + 1 + 1024));
});

test('ifade: birim sonekleri (uzunluk çizim birimine, açı dereceye)', () => {
  assert.equal(evaluate('10mm + 2cm'), 30);                       // mm çizim
  assert.equal(evaluate('2m', {}, { lenFactor: 1 }), 2000);
  assert.ok(near(evaluate('2m', {}, { lenFactor: 1 / unitFactorMm(6) }), 2)); // m çizim
  assert.ok(near(evaluate('1in'), 25.4));
  assert.ok(near(evaluate('1ft', {}, { lenFactor: 1 / unitFactorMm(1) }), 12)); // inç çizim
  assert.equal(evaluate('30deg + 15°'), 45);
  assert.ok(near(evaluate('0.5rad'), 0.5 * 180 / Math.PI));
  assert.ok(near(evaluate('sin(30deg)'), 0.5));
});

test('ifade: başvurular ve hatalar (eval yok, prototip adları güvenli)', () => {
  assert.equal(evaluate('a * 2 + b', { a: 3, b: 4 }), 10);
  assert.deepEqual([...refsOf(parseExpr('d1 * 2 + max(uzunluk, genişlik_2)'))].sort(), ['d1', 'genişlik_2', 'uzunluk']);
  const bad = ['', '1 +', '(1 + 2', '1 2', 'foo(1)', 'sin(1, 2)', 'max()', '1 / 0', '2 $ 3', 'a.b', '5 % 0', 'sqrt(-1)', 'x', 'constructor', '__proto__', 'toString'];
  for (const s of bad) assert.throws(() => evaluate(s, {}), ExprError, s);
  assert.throws(() => evaluate('1'.repeat(1001)), /uzun/);
  assert.throws(() => evaluate('('.repeat(80) + '1' + ')'.repeat(80)), /derin/);
  // kaynakta eval / Function kullanılmaz
  const src = readFileSync(new URL('../src/params.js', import.meta.url), 'utf8');
  assert.ok(!/\beval\s*\(|new Function|Function\s*\(/.test(src));
  assert.equal(tokenize('2mm*a').length, 3);
});

test('ad doğrulama: harfle başlar, Türkçe harf, ayrılmış adlar yasak', () => {
  for (const n of ['d1', 'uzunluk', 'Genişlik_2', '_x', 'çap']) assert.ok(validName(n), n);
  for (const n of ['', '1a', 'a b', 'sin', 'PI', 'e', 'a-b', 'x'.repeat(65)]) assert.ok(!validName(n), n);
});

test('evaluateAll: bağımlılık sırası, döngü tespiti ve yol', () => {
  const r = evaluateAll([{ name: 'c', expr: 'a + b' }, { name: 'a', expr: '2' }, { name: 'b', expr: 'a * 3' }]);
  assert.equal(r.values.get('c'), 8);
  assert.deepEqual(r.order, ['a', 'b', 'c']);
  const cyc = evaluateAll([{ name: 'x', expr: 'y + 1' }, { name: 'y', expr: 'z * 2' }, { name: 'z', expr: 'x' }, { name: 'w', expr: '5' }, { name: 'v', expr: 'x + w' }]);
  assert.equal(cyc.values.get('w'), 5);
  assert.ok(cyc.errors.get('x').includes('Döngüsel'));
  assert.ok(cyc.errors.has('y') && cyc.errors.has('z') && cyc.errors.has('v'));
  assert.deepEqual(cyc.cycles[0], ['x', 'y', 'z', 'x']);
  const self = evaluateAll([{ name: 'k', expr: 'k + 1' }]);
  assert.ok(self.errors.get('k').includes('k → k'));
  const und = evaluateAll([{ name: 'q', expr: 'yok * 2' }]);
  assert.ok(und.errors.get('q').includes('Tanımsız'));
});

test('belge: parametre tablosu formüllü uzunluk kısıtını sürer; geri al / yinele tek adım', () => {
  const doc = new CadDocument();
  const [a] = doc.addEntities('x', [L(0, 0, 100, 0)]);
  doc.addConstraint({ type: 'LEN', a: { id: a }, value: 100, name: 'd1' });
  setParam(doc, 'genislik', '40');
  assert.equal(getParamValue(doc, 'genislik'), 40);
  setParam(doc, 'd1', 'genislik * 2 + 5');
  assert.ok(near(len(doc.items.get(a).e), 85, 1e-6));
  assert.equal(doc.constraints[0].expr, 'genislik * 2 + 5');
  assert.ok(near(doc.items.get(a).e.startPoint.x, 0) && near(doc.items.get(a).e.startPoint.y, 0), 'çizginin başı yerinde kalır');
  setParam(doc, 'genislik', 50);
  assert.ok(near(len(doc.items.get(a).e), 105, 1e-6));
  doc.undo();
  assert.ok(near(len(doc.items.get(a).e), 85, 1e-6));
  assert.equal(getParams(doc).find((p) => p.name === 'genislik').expr, '40');
  doc.redo();
  assert.ok(near(len(doc.items.get(a).e), 105, 1e-6));
  assert.equal(getParamValue(doc, 'd1'), 105);
  assert.equal(newDimName(doc, 'LEN'), 'd2');
  assert.equal(newDimName(doc, 'ANG'), 'ang1');
});

test('belge: hatalı formül, döngü, geçersiz değer ve kullanılan parametre silme reddedilir (hiçbir şey değişmez)', () => {
  const doc = new CadDocument();
  const [a] = doc.addEntities('x', [L(0, 0, 50, 0)]);
  doc.addConstraint({ type: 'LEN', a: { id: a }, value: 50, name: 'd1' });
  setParam(doc, 'p', '10');
  setParam(doc, 'd1', 'p * 5');
  const steps = doc.undoStack.length;
  assert.throws(() => setParam(doc, 'p', 'd1 / 5'), /Döngüsel/);
  assert.throws(() => setParam(doc, 'p', '1 +'), ExprError);
  assert.throws(() => setParam(doc, 'p', '-3'), /geçersiz değer/);
  assert.throws(() => setParam(doc, 'sin', '3'), /Geçersiz ad/);
  assert.throws(() => setParam(doc, 'D1', '3'), /zaten kullanılıyor/);
  assert.throws(() => deleteParam(doc, 'p'), /kullanılıyor/);
  assert.equal(doc.undoStack.length, steps);
  assert.equal(getParamValue(doc, 'p'), 10);
  assert.ok(near(len(doc.items.get(a).e), 50, 1e-6));
  assert.equal(doc.constraints[0].expr, 'p * 5');
  // updateParams içinde atılan hata da durumu geri yükler
  assert.throws(() => updateParams(doc, 'x', (d) => { getParams(d).push({ name: 'q', expr: '2' }); throw new Error('dur'); }), /dur/);
  assert.equal(getParams(doc).length, 1);
  setParam(doc, 'd1', '60');
  deleteParam(doc, 'p');
  assert.equal(getParams(doc).length, 0);
});

test('belge: serileştirme ve geri yükleme', () => {
  const doc = new CadDocument();
  setParam(doc, 'a', '2', { unit: 'none', desc: 'katsayı' });
  setParam(doc, 'b', 'a * 3m');
  const ser = serializeParams(doc);
  assert.deepEqual(ser, [{ name: 'a', expr: '2', unit: 'none', desc: 'katsayı' }, { name: 'b', expr: 'a * 3m', unit: 'len', desc: '' }]);
  const d2 = new CadDocument();
  restoreParams(d2, JSON.parse(JSON.stringify(ser)));
  assert.equal(getParamValue(d2, 'b'), 6000);
  assert.equal(evaluateDoc(d2).errors.size, 0);
  restoreParams(d2, [{ name: 'x' }, null, { name: 'y', expr: '1', unit: 'kötü' }]);
  assert.deepEqual(getParams(d2).map((p) => [p.name, p.unit]), [['y', 'none']]);
});
