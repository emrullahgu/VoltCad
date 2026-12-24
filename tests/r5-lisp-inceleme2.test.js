// AutoLISP ikinci inceleme bulguları: ölçü yönü, son nesne sırası, dosya konumu, tarama entmod, betikte !değişken ve boşluklu öznitelik
import test from 'node:test';
import assert from 'node:assert/strict';
import { world, line, pl, attdef } from './r5-lisp-host.mjs';
import { newId } from '../src/editor.js';
import * as P from '../src/palettes.js';
import { valueToken } from '../src/actrec.js';
import { parseScript } from '../src/cmdengine.js';

const eqs = async (w, rows) => { for (const [s, r] of rows) assert.equal(await w.ev(s), r, s); };

test('DIMLINEAR yönü: konum ölçülen aralığın hangi yanındaysa (ölçü çizgisi ilk noktanın tam üstünde)', async () => {
  const w = world(), val = async (a, b, c) => { await w.ev(`(command "_.DIMLINEAR" '${a} '${b} '${c})`); return Number(await w.ev('(cdr (assoc 42 (entget (entlast))))')); };
  assert.equal(await val('(0 0)', '(100 0)', '(0 10)'), 100); assert.equal(await val('(0 0)', '(100 5)', '(100 15)'), 100);
  assert.equal(await val('(0 0)', '(0 100)', '(10 100)'), 100); assert.equal(await val('(0 0)', '(100 5)', '(120 3)'), 5);
});

test('(entlast) ve "Last": düzenleyici komutunun ürettiği nesneden sonra çizilen nesne sondur', async () => {
  const w = world();
  await w.ev(`(progn (setvar "FILLETRAD" 2) (command "_.LINE" '(0 0) '(10 0) "") (setq a (entlast)) (command "_.LINE" '(10 0) '(10 10) "") (command "_.FILLET" (list a '(1 0)) (list (entlast) '(10 9))))`);
  assert.equal(await w.ev('(cdr (assoc 0 (entget (entlast))))'), '"ARC"');
  await w.ev(`(command "_.LINE" '(50 50) '(60 60) "")`); await eqs(w, [['(cdr (assoc 10 (entget (entlast))))', '(50.0 50.0 0.0)']]);
  await w.ev('(command "_.ERASE" "_L" "")'); assert.deepEqual(w.ents().map((e) => e.type), ['LINE', 'LINE', 'ARC']);
  const a = newId(), [b] = w.doc.addEntities('x', [{ ...line(0, 0, 1, 1), layer: '0', colorIndex: 256, isVisible: true }]); assert.ok(b > a, 'tek kimlik sırası');
});

test('dil: tek değerli bölme; READ-CHAR ve READ-LINE aynı dosya konumunu kullanır', async () => {
  const w = world(); w.host.vfs.set('a.txt', 'bir\r\niki\n\nson');
  await eqs(w, [['(/ 5)', '5'], ['(/ 2.5)', '2.5'],
    ['(progn (setq f (open "a.txt" "r")) (list (read-line f) (read-char f) (read-line f) (read-line f) (read-char f) (read-line f) (read-line f) (read-char f)))', '("bir" 105 "ki" "" 115 "on" nil nil)']]);
});

test('entmod: tarama ölçeği ve açısı desen çizgileriyle değişir; değiştirilemeyen grup sessizce yok sayılmaz', async () => {
  const w = world(); w.add(pl([[0, 0], [100, 0], [100, 100], [0, 100]], true));
  await w.ev('(progn (command "_.-HATCH" "_P" "ANSI31" 1 0 "_S" (entlast) "" "") (setq h (entlast)))');
  const step = () => { const o = w.ents('HATCH')[0].definitionLines[0].offset; return Math.hypot(o.x, o.y); }, s0 = step();
  await w.ev("(progn (setq d (entget h)) (entmod (subst '(41 . 3.0) (assoc 41 d) d)))"); assert.ok(Math.abs(step() / s0 - 3) < 1e-6);
  await w.ev("(progn (setq d (entget h)) (entmod (subst '(52 . 0.5) (assoc 52 d) d)))"); assert.ok(Math.abs(w.ents('HATCH')[0].definitionLines[0].angle - (Math.PI / 4 + 0.5)) < 1e-6);
  const b = JSON.stringify(w.ents());
  await eqs(w, [["(progn (setq d (entget h)) (entmod (subst '(2 . \"ANSI37\") (assoc 2 d) d)))", 'nil'], ["(entmod (subst '(41 . 0.0) (assoc 41 d) d))", 'nil']]); assert.equal(JSON.stringify(w.ents()), b);
  await w.ev(`(progn (command "_.LEADER" '(0 0) '(5 5) "" "not bir" "") (setq d (entget (entlast))))`); await w.ev("(entmod (subst '(8 . \"LL\") (assoc 8 d) d))"); assert.equal(w.ents().at(-1).layer, 'LL');
  await w.ev(`(progn (command "_.DIMLINEAR" '(0 0) '(10 5) '(5 20)) (setq d (entget (entlast))) (entmod (subst (cons 50 (/ pi 2)) (assoc 50 d) d)))`); assert.equal(await w.ev('(cdr (assoc 42 (entget (entlast))))'), '5.0');
});

test('betik: !değişken değeri, boşluklu öznitelik ve ölçü metni; -LAYER ara kısaltması', async () => {
  const w = world(); w.doc.blocks.set('AB', { name: 'AB', basePoint: { x: 0, y: 0, z: 0 }, entities: [attdef('T1', 'd1', 0, 0), attdef('T2', 'd2', 0, 5)] });
  await w.script('(setq r 7)\nCIRCLE 0,0 !r\nTEXT 0,0 2 0 !r\n-INSERT AB 0,0 1 1 0\nAna Pano\n\nCIRCLE 0,0 5\nDIMLINEAR 0,0 10,0 T\nboy = <>\n5,5\n');
  assert.deepEqual(w.ents().map((e) => e.attribs?.map((a) => a.text?.text ?? a.text) ?? e.radius ?? e.text), [7, '!r', ['Ana Pano', 'd2'], 5, 'boy = <>']);
  await w.ev('(command "_.-LAYER" "_N" "K" "_CO" 3 "K" "")'); assert.equal(await w.ev('(cdr (assoc 62 (tblsearch "LAYER" "K")))'), '3');
  assert.deepEqual(parseScript(`TEXT 0,0 ${valueToken('!x').lisp}`).at(-1), { lisp: '(strcat "!x")' }, 'kaydedilen düz metin değişken sayılmaz');
});

test('DIESEL: sistem değişkeninin değeri, aynı makroda LISP yazılmış olsa da LISP olarak çalışmaz', () => {
  const run = (src, v) => P.expandDieselStep(P.parseMacro(src).steps.find((s) => s.t === 'diesel'), { getvar: () => v });
  const toks = run('^C^C(princ);-LAYER;S;$M=$(getvar,clayer);;', '(command "ERASE" "ALL" "")')[0].tokens;
  assert.deepEqual(toks.filter((x) => x?.lisp), [{ lisp: '(princ)' }]); assert.ok(toks.includes('(command'));
  assert.deepEqual(run('^C^C(princ);-LAYER;S;$M=$(getvar,clayer);;', 'A(1)')[0].tokens.slice(1, 4), ['-LAYER', 'S', 'A(1)']);
  assert.equal(run('^C^C$M=$(eq,$(getvar,clayer),"A(1)")', 'A(1)')[0].text, '1');
});
