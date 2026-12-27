// Komut istemi bulgularının komşu kodda aynı nedenle süren hâlleri (docs/features/undo.md). "tek işlemli ve boş grup" dışında hepsi düzeltmeden önce kırılıyordu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { setUndoControl, undoBegin, undoEnd } from '../src/undomem.js';
import { parseNum } from '../src/i18n.js';
import { parseNumber } from '../src/ui/grid.js';
import { parsePowerW } from '../src/electrical.js';
import { toNumber } from '../src/tcc/tables.js';
import { parseTierCsv } from '../src/net/sources.js';
import { parseLoadCsv } from '../src/pv/selfuse.js';
import { parseNumber as parsePrice } from '../src/prices.js';
import { evalArithmetic } from '../src/fields.js';
import { unitsOf, parseAngle } from '../src/units.js';

const control = async (m, fn) => { setUndoControl(m); try { return await fn(); } finally { setUndoControl('ALL'); } };
const xs = (R) => R.all('LINE').map((e) => [e.startPoint.x, e.endPoint.x]);
const near = (a, b) => assert.ok(a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-9), `${a} ≠ ${b}`);

test('Denetim Bir: LISP ve UNDO grubu tek adımdır, ilk parçaları geri alınamaz kalmaz', () => control('ONE', () => {
  const R = cizim().go('C', '50,50', '1');
  undoBegin(R.doc, 'LISP');
  R.go('L', '0,0', '1,0', '', 'L', '2,0', '3,0', '', 'L', '4,0', '5,0', '');
  undoEnd(R.doc);
  assert.equal(R.doc.undoStack.length, 1);
  R.go('U');
  assert.equal(R.all('LINE').length, 0);
  assert.equal(R.all('CIRCLE').length, 1);
  R.go('REDO');
  assert.equal(R.all('LINE').length, 3);
}));

test('Denetim Bir: tek işlemli ve boş grup kapanınca da yalnız bir adım kalır', () => control('ONE', () => {
  const R = cizim().go('C', '50,50', '1');
  undoBegin(R.doc); R.go('C', '0,0', '1'); undoEnd(R.doc);
  assert.equal(R.doc.undoStack.length, 1);
  undoBegin(R.doc); undoEnd(R.doc);
  assert.equal(R.doc.undoStack.length, 1);
  R.go('U');
  assert.equal(R.all('CIRCLE').length, 1);
}));

test('DÖNDÜR: baz noktasıyla çakışan nokta yön vermez', () => {
  let R = cizim().go('L', '0,0', '10,0', '', 'RO', 'ALL', '', '0,0', '_Reference', '30', '0,0');
  assert.equal(R.ed.tool?.name, 'rotate');
  near([R.all('LINE')[0].endPoint.x, R.all('LINE')[0].endPoint.y], [10, 0]);
  R.go('#0,5'); // 90 - 30 = 60°
  near([R.all('LINE')[0].endPoint.x, R.all('LINE')[0].endPoint.y], [5, 10 * Math.sin(Math.PI / 3)]);
  R = cizim().go('L', '0,0', '10,0', '', 'RO', 'ALL', '', '0,0', '_Copy', '0,0');
  assert.equal(R.all('LINE').length, 1); // üst üste gizli kopya yok
});

test('PLINE yay yönü: geçerli noktayla çakışan nokta yön vermez', () => {
  const R = cizim().go('PL', '0,0', '_Arc', '_Direction'), was = R.prompt;
  R.go('0,0');
  assert.equal(R.prompt, was);
  assert.equal(R.msgs.at(-1)[1], true);
});

test('boşluklu iki sayı tek sayı olmaz; binlik boşluk sürer', () => {
  for (const f of [parseNum, parseNumber]) {
    for (const s of ['1 2', '2 5', '12 34', '1 2,5', '1 23', '1234 567', '1 234 5', '1, 5']) assert.ok(Number.isNaN(f(s)), `${f.name} "${s}" → ${f(s)}`);
    for (const [s, v] of [['1 234', 1234], ['1 234,5', 1234.5], ['12 500 000', 12500000], ['1 234', 1234], ['1 234,5', 1234.5], ['- 5', -5], [' 7 ', 7]]) assert.equal(f(s), v, `${f.name} "${s}"`);
  }
  assert.equal(parsePowerW('1 2'), null);
  assert.equal(parsePowerW('1 200 W'), 1200);
  assert.equal(parsePowerW('1 200,5'), 1200.5);
  assert.equal(parsePowerW('1,2 kW'), 1200);
});

test('Geri al sonrası "@" kalan uçtan ölçülür: SPLINE, REVCLOUD, 3DPOLY, POLYSOLID, MEASUREGEOM', () => {
  for (const seq of [['SPL', '0,0', '10,0', '20,5'], ['REVCLOUD', '_P', '0,0', '10,0', '20,5'], ['3DPOLY', '0,0', '10,0', '20,5'], ['POLYSOLID', '0,0', '10,0', '20,5'], ['MEASUREGEOM', 'AR', '0,0', '10,0', '20,5']]) {
    const R = cizim().go(...seq, 'U');
    near(R.ed.lastPoint.slice(0, 2), [10, 0]);
    R.ed.cancel();
  }
  const R = cizim().go('L', '3,3', '4,4', '', '3DPOLY', '0,0', 'U'); // ilk nokta da geri alındı
  near(R.ed.lastPoint.slice(0, 2), [4, 4]);
});

test('REVCLOUD önizlemesi katman açmaz; Esc çizimi değiştirmez', () => {
  const R = cizim(), n = R.doc.layers.size;
  const ctx = new Proxy({}, { get: () => () => {}, set: () => true });
  R.go('REVCLOUD', '_R', '0,0');
  R.ed.tool.preview(ctx, R.app.renderer, [100, 80]);
  R.ed.cancel();
  assert.equal(R.doc.layers.size, n);
  R.go('REVCLOUD', '_R', '0,0', '100,80');
  assert.ok(R.doc.layers.has(R.all('LWPOLYLINE')[0].layer));
});

test('betikte Geri al, geri alma kapalıyken alınmamış işi alınmış saymaz (COPY, OFFSET, TRIM)', () => control('NONE', async () => {
  let R = cizim().go('L', '0,0', '5,0', '');
  await R.script('COPY\nALL\n\nM\n0,0\n10,0\nU\n20,0\n\n');
  assert.deepEqual(xs(R).sort((a, b) => a[0] - b[0]), [[0, 5], [20, 25]]);
  const said = [];
  R = cizim().go('C', '0,0', '10');
  R.eng.host.print = (s) => said.push(s);
  await R.script('OFFSET\n2\n10,0\n20,0\nU\n\n');
  assert.ok(said.some((s) => /geri alma kapalı/.test(s)), said.join('|'));
  said.length = 0;
  R = cizim().go('L', '0,0', '100,0', '', 'L', '50,-10', '50,10', '');
  R.eng.host.print = (s) => said.push(s);
  await R.script('TRIM\n\n80,0\nU\n\n');
  assert.ok(said.some((s) => /geri alma kapalı/.test(s)), said.join('|'));
}));

test('hesap girdilerinde boşluklu iki sayı birleşmez: açma eğrisi, trafo kademesi, yük profili, fiyat, alan, açı', () => {
  assert.equal(toNumber('1 5'), null);
  assert.equal(toNumber('1 500'), 1500);
  assert.equal(parseTierCsv('400;4 30;4300').errors.length, 1);
  assert.deepEqual(parseTierCsv('1 000;430;4 300').rows.map((r) => [r.Sr, r.Pkmax]), [[1000, 4300]]);
  const csv = (v) => 'Tarih;kW\n' + Array.from({ length: 24 }, (_, i) => `2023-01-01 ${String(i).padStart(2, '0')}:00;${i === 5 ? v : '2,5'}`).join('\n');
  const total = (v) => { try { return JSON.stringify(parseLoadCsv(csv(v))); } catch (e) { return e.message; } };
  assert.equal(total('1 2'), total('x')); // okunamayan değerle aynı işlem görür, 12 kW sayılmaz
  assert.equal(total('1 234,5'), total('1234,5'));
  assert.equal(parsePrice('1 2'), null);
  assert.equal(parsePrice('₺ 1 234,00'), 1234);
  assert.equal(evalArithmetic('10 20'), null);
  assert.equal(evalArithmetic('10 + 2 * 3'), 16);
  const u = unitsOf({ header: { AUNITS: 1 } });
  assert.ok(Number.isNaN(parseAngle('45 30', u)));
  assert.equal(parseAngle("45d 30'", u), 45.5);
});
