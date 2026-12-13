// Formül motoru (ızgara katmanı) — inceleme düzeltmeleri:
//   1) "etiket [birim]" alan adlı özellik başvurusu ([L [m]]) sözdizimi hatası veriyordu (lexer ilk ']' de kesiyordu).
//   2) Büyüyen aralık deseni (=TOPLA($B$2:B2) aşağı doldurulmuş) 10⁴ satırda O(n²) yeniden hesapla saniyeler sürüyordu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GridModel } from '../src/ui/grid.js';
import { FormulaLayer } from '../src/formula/gridlayer.js';
import { parse, toText } from '../src/formula/parser.js';
import { tokenize, FormulaSyntaxError } from '../src/formula/lexer.js';
import { FormulaEngine, cellKey, evaluateFormula } from '../src/formula/deps.js';
import { Arr, ERR } from '../src/formula/values.js';
import { budget } from './_env.js';

// ---------------------------------------------------------------- 1) [etiket [birim]]

test('özellik başvurusu: iç köşeli ayraçlı "etiket [birim]" yolu ayrıştırılır, metne geri yazılır', () => {
  const ast = parse('=[Ib [A]]');
  assert.equal(ast.t, 'prop');
  assert.equal(ast.path, 'Ib [A]');
  assert.equal(toText(ast), '[Ib [A]]');
  assert.equal(parse(toText(parse('=[Devre.L [m]]*2'))).a.path, 'Devre.L [m]');
  const toks = tokenize('=[L [m]]+[P]');
  assert.deepEqual(toks.filter((t) => t.type === 'prop').map((t) => t.value), ['L [m]', 'P']);
  assert.throws(() => parse('=[L [m]'), FormulaSyntaxError);
  assert.throws(() => parse('=[]'), FormulaSyntaxError);
  assert.throws(() => parse('=[L] ]'), FormulaSyntaxError);
});

test('ızgara: =[L [m]]*2 ve =[Devre.L [m]] birimli sütun başlığına çözülür', () => {
  const m = new GridModel({
    columns: [{ key: 'l', label: 'L', unit: 'm', type: 'num' }, { key: 'x', label: 'X', type: 'num' }, { key: 'y', label: 'Y', type: 'num' }],
    rows: [{ key: 'a', l: 3, x: 0, y: 0 }, { key: 'b', l: 5, x: 0, y: 0 }],
  });
  const L = new FormulaLayer(m, {});
  const r = m.applyBatch([{ vr: 0, c: 1, text: '=[L [m]]*2' }, { vr: 1, c: 1, text: '=[l]*2' }, { vr: 1, c: 2, text: '=[Devre.L [m]]+1' }]);
  assert.deepEqual(r.errors, []);
  assert.equal(m.value(0, 1), 6);
  assert.equal(m.value(1, 1), 10);
  assert.equal(m.value(1, 2), 6);
  // girdi değişikliği bağımlılığa yayılır
  m.applyBatch([{ vr: 0, c: 0, text: '4' }]);
  assert.equal(m.value(0, 1), 8);
  assert.ok(L.engine.size >= 3);
});

// ---------------------------------------------------------------- 2) büyüyen aralık

test('birikimli toplam (10⁴ satır, =TOPLA($B$2:Bn)): doldurma ve tek girdi değişikliği hızlı ve doğru', () => {
  const N = 10000;
  const rows = []; for (let i = 0; i < N; i++) rows.push({ key: 'k' + i, a: i, b: 1, c: 0 });
  const m = new GridModel({ columns: [{ key: 'a', type: 'num' }, { key: 'b', type: 'num' }, { key: 'c', type: 'num' }], rows });
  const L = new FormulaLayer(m, {});
  const items = []; for (let i = 0; i < N; i++) items.push({ vr: i, c: 2, text: `=TOPLA($B$2:B${i + 2})` });
  let t = performance.now();
  let r = m.applyBatch(items);
  const fill = performance.now() - t;
  assert.deepEqual(r.errors, []);
  assert.equal(m.value(0, 2), 1);
  assert.equal(m.value(N - 1, 2), N);
  t = performance.now();
  r = m.applyBatch([{ vr: 0, c: 1, text: '100' }]);
  const edit = performance.now() - t;
  assert.equal(m.value(0, 2), 100);
  assert.equal(m.value(4999, 2), 5099);
  assert.equal(m.value(N - 1, 2), N + 99);
  assert.equal(L.engine.stats.lastCount, N);
  // önceden ~12 s / ~8 s; makine farkına pay bırakılır
  assert.ok(fill < budget(5000), `doldurma ${fill.toFixed(0)} ms`);
  assert.ok(edit < budget(1500), `düzenleme ${edit.toFixed(0)} ms`);
});

/** Basit sayfa: değerler Map'te, motor sınırlarla */
function sheet(rows) {
  const vals = new Map();
  const e = new FormulaEngine({ getValue: (s, r, c) => vals.get(cellKey(s, r, c)) ?? null, bounds: () => ({ rows, cols: 8 }) });
  return { vals, e, set: (r, c, v) => { vals.set(cellKey(0, r, c), v); e.touch([{ r, c }]); } };
}

test('sütun önbelleği: formül sütununun birikimli toplamı, ara hata / metin ve önbellek geçersizleşmesi', () => {
  const N = 300;
  const { vals, e, set } = sheet(N + 1);
  for (let r = 0; r < N; r++) vals.set(cellKey(0, r, 0), r % 7 === 3 ? 'metin' : r + 0.1);
  e.batch(() => {
    for (let r = 0; r < N; r++) {
      e.setFormula({ r, c: 1 }, `=A${r + 1}*2`); // B: formül sütunu (metinde #DEĞER!)
      e.setFormula({ r, c: 2 }, `=TOPLA($A$1:A${r + 1})`); // C: girdinin birikimli toplamı
      e.setFormula({ r, c: 3 }, `=EĞERHATA(TOPLA($B$1:B${r + 1});-1)`); // D: formül sütununun birikimli toplamı
    }
  });
  const check = () => {
    let sa = 0, sb = 0, errB = false;
    for (let r = 0; r < N; r++) {
      const a = vals.get(cellKey(0, r, 0));
      if (typeof a === 'number') { sa += a; sb += a * 2; } else errB = true;
      // bağımsız başvuru hesabı (önbelleksiz yol) ile karşılaştır
      const ref = evaluateFormula(`=TOPLA($A$1:A${r + 1})`, { getCell: (s, rr, c) => vals.get(cellKey(s, rr, c)) ?? null });
      assert.equal(e.value({ r, c: 2 }), ref, `C${r + 1}`);
      assert.ok(Math.abs(e.value({ r, c: 2 }) - sa) < 1e-6);
      if (errB) assert.equal(e.value({ r, c: 3 }), -1, `D${r + 1}`);
      else assert.ok(Math.abs(e.value({ r, c: 3 }) - sb) < 1e-6, `D${r + 1}`);
    }
  };
  check();
  assert.ok(Math.abs(e.value({ r: 2, c: 3 }) - (0.1 + 1.1 + 2.1) * 2) < 1e-9);
  assert.equal(e.value({ r: 3, c: 3 }), -1); // A4 metin → B4 #DEĞER! → D4'ten itibaren hata
  // metinleri sayıya çevir: B sütunu yeniden hesaplanırken D'nin sürdürülen toplamları geçersizleşmeli
  for (let r = 0; r < N; r++) if (r % 7 === 3) set(r, 0, 1);
  check();
  assert.notEqual(e.value({ r: N - 1, c: 3 }), -1);
  // ortadaki girdiyi hataya çevir: yalnız sonrası hata
  set(150, 0, ERR.DIV0);
  assert.equal(e.value({ r: 149, c: 2 }) > 0, true);
  assert.equal(e.value({ r: 150, c: 2 }), ERR.DIV0);
  assert.equal(e.value({ r: N - 1, c: 2 }), ERR.DIV0);
});

test('sütun önbelleği: kendini içeren uzun aralık döngü, döngüye bağlı toplam hata', () => {
  const { vals, e } = sheet(100);
  for (let r = 0; r < 100; r++) vals.set(cellKey(0, r, 0), 1);
  e.setFormula({ r: 50, c: 1 }, '=TOPLA(B1:B80)');
  e.setFormula({ r: 90, c: 1 }, '=TOPLA(B1:B80)+1');
  e.setFormula({ r: 0, c: 2 }, '=TOPLA(A1:A100)');
  assert.equal(e.value({ r: 50, c: 1 }), ERR.CYCLE);
  assert.equal(e.value({ r: 90, c: 1 }), ERR.CYCLE);
  assert.equal(e.value({ r: 0, c: 2 }), 100);
});

test('Arr.column: dizi davranışı satır dizili Arr ile aynı (at, values, data, örtük kesişim, alt aralık)', () => {
  const src = [10, 'x', null, true, 5, undefined, 7];
  const a = Arr.column(src, 1, 5, { sheet: 0, r0: 1, c0: 2 });
  const b = new Arr([['x'], [null], [true], [5], [null]], { sheet: 0, r0: 1, c0: 2 });
  assert.equal(a.h, 5); assert.equal(a.w, 1);
  for (let i = -1; i <= 5; i++) for (const j of [0, 1]) assert.equal(a.at(i, j), b.at(i, j), `at(${i},${j})`);
  assert.deepEqual([...a.values()], [...b.values()]);
  assert.deepEqual(a.data, b.data);
  assert.deepEqual([...a.values()], [...b.values()]); // data üretildikten sonra da aynı
  // işlevler sütun destekli diziyi doğru okur (önbellekli motor yolu)
  const { vals, e } = sheet(40);
  for (let r = 0; r < 40; r++) vals.set(cellKey(0, r, 0), r < 20 ? r : 'm' + r);
  e.setFormula({ r: 0, c: 1 }, '=EĞERSAY(A1:A40;"m*")');
  e.setFormula({ r: 1, c: 1 }, '=DÜŞEYARA(7;A1:A40;1;YANLIŞ)');
  e.setFormula({ r: 2, c: 1 }, '=ORTALAMA(A1:A40)');
  e.setFormula({ r: 3, c: 1 }, '=TOPLA.ÇARPIM((A1:A40>10)*1)');
  e.setFormula({ r: 25, c: 3 }, '=A1:A40'); // örtük kesişim → A26
  assert.equal(e.value({ r: 0, c: 1 }), 20);
  assert.equal(e.value({ r: 1, c: 1 }), 7);
  assert.equal(e.value({ r: 2, c: 1 }), 9.5);
  const getCell = (s, rr, c) => vals.get(cellKey(s, rr, c)) ?? null;
  for (let r = 0; r < 4; r++) assert.deepEqual(e.value({ r, c: 1 }), evaluateFormula(e.text({ r, c: 1 }), { getCell }), `B${r + 1}`);
  assert.equal(e.value({ r: 25, c: 3 }), 'm25');
});
