// birlesim/d5-e: birleştirme sırasında bulunan kusurların gerileme testleri
// Koordinat ölçüsü tek düzenekle (_ordA ↔ DXF 51) çalışır: komut, zincir, QDIM, LISP ölçümü, çizim, DXF, yeniden açma, döndür / aynala.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { reopen, dims } from './_dimrt.mjs';
import { CadDocument, transformEntity } from '../src/document.js';
import { tess, I } from '../src/geometry.js';
import { dimValue } from '../src/smartdim.js';
import { dimMeasure } from '../src/lispdim.js';
import { nativizeDim } from '../src/dim/nativize.js';
import { fmtLength } from '../src/dim/format.js';
import { chainTool } from '../src/ext/smartdim.js';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≈ ${b}`);
const A = Math.PI / 6, W = (x, y) => [100 + x * Math.cos(A) - y * Math.sin(A), x * Math.sin(A) + y * Math.cos(A)];
const shown = (e, doc) => { const o = []; tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, styles: doc.textStyles, depth: 0 }, o); return o.filter((p) => p.t === 'text').map((p) => p.str)[0]; };
/** Üç yol da aynı değeri verir: ekrandaki yazı, dimValue, LISP / vla ölçümü */
const same = (e, doc, v) => { assert.equal(shown(e, doc), String(v)); near(dimValue(e), v); near(dimMeasure(e), v); };
const ucsDrawing = () => { const c = cizim(); c.ed.ucs = { o: [100, 0], a: A }; c.go('DOR', '30,40', 'X', '30,60', 'DOR', '30,40', '50,40'); return c; };

test('döndürülmüş KKS: DIMORDINATE ve DIM aynı değeri çizer, ölçer ve LISP\'e verir', () => {
  const c = ucsDrawing(), [x, y] = c.all('DIMENSION');
  assert.deepEqual([x._axis, y._axis], ['X', 'Y']); same(x, c.doc, 30); same(y, c.doc, 40);
  c.go('DIM', 'O', '35,10', '35,30', ''); same(c.last('DIMENSION'), c.doc, 35);
});

test('koordinat ölçüsü: kaydet, aç, yeniden kaydet, zincirle, döndür, aynala; değer değişmez', async () => {
  const c = ucsDrawing(), rot = [Math.cos(0.4), Math.sin(0.4), -Math.sin(0.4), Math.cos(0.4), 5, 7];
  let d = c.doc;
  for (let i = 0; i < 2; i++) { d = await reopen(d); const l = dims(d); assert.equal(l.length, 2); same(l[0], d, 30); same(l[1], d, 40); }
  const id = d.order.find((q) => d.items.get(q).e.type === 'DIMENSION');
  // açılan dosyadaki ölçüden zincir: DXF 51 ekseni
  const chain = (doc, q, p) => {
    const ed = Object.create(c.ed, { doc: { value: doc }, hitTest: { value: () => q }, setPrompt: { value() {} } }), tool = chainTool(ed, 'continue');
    tool.st = 'sel'; tool.onPoint(W(30, 60)); assert.equal(tool.st, 'pick');
    tool.onPoint(p); return doc.items.get(doc.order.at(-1)).e;
  };
  same(chain(d, id, W(55, 8)), d, 55);
  // açılan ölçü (ham kayıt) döndürülüp kaydedilir
  const r = await reopen(c.doc), ids = r.order.filter((q) => r.items.get(q).e.type === 'DIMENSION');
  r.transformIds('d', ids, rot, false);
  const n = nativizeDim(r, r.items.get(ids[0]).e); same(n, r, 30);
  const P = W(55, 8), q = [rot[0] * P[0] + rot[2] * P[1] + 5, rot[1] * P[0] + rot[3] * P[1] + 7];
  same(chain(r, ids[0], q), r, 55);
  const r2 = await reopen(r); assert.deepEqual(dims(r2).map((e) => shown(e, r2)), ['30', '40', '55']);
  for (const [i, v] of [30, 40, 55].entries()) near(dimValue(nativizeDim(r2, dims(r2)[i])), v);
  // yerel ölçü aynalanır
  const m = structuredClone(c.all('DIMENSION')[0]); transformEntity(m, [-1, 0, 0, 1, 0, 0]); same(m, c.doc, 30);
  const md = new CadDocument(); md.addEntities('m', [m]); const mo = await reopen(md); same(nativizeDim(mo, dims(mo)[0]), mo, 30);
});

test('yarım değere yuvarlama payı büyük sayılarda yarımın altını yukarı çekmez', () => {
  assert.equal(fmtLength(100000000.4999, { dec: 0 }), '100000000');
  assert.equal(fmtLength(4500112.6 - 4500100.1, { dec: 0 }), '13');
});

test('başka sekmede silinmiş pafta (yeni ya da kopya), oluşturma adımı geri alınıp yinelenince geri gelmez', () => {
  const names = (c) => c.doc.layouts.map((l) => l.name), run = (...a) => cizim().go('LO', 'N', 'A', ...a, 'MODEL', 'LO', 'D', 'B', 'LO', 'S', 'A', 'U');
  for (const mk of [['LO', 'S', 'A', 'LO', 'N', 'B'], ['LO', 'S', 'A', 'LO', 'C', 'A', 'B']]) {
    const c = run(...mk); assert.deepEqual(names(c), ['A']);
    c.go('REDO'); assert.deepEqual(names(c), ['A']);
  }
  const d = cizim().go('LO', 'N', 'A', 'MODEL', 'U'); assert.deepEqual(names(d), []); d.go('REDO'); assert.deepEqual(names(d), ['A']);
});

test('dosyadan gelen koordinat ölçüsü: aynala / döndür, kaydet, aç; Y ölçüsü de işaretini korur (DXF 51)', async () => {
  const base = ucsDrawing().doc, c2 = cizim(); c2.go('DOR', '30,40', 'X', '30,60', 'DOR', '30,40', '50,40'); // KKS'li ve 51'siz kayıt
  const s = Math.SQRT1_2;
  for (const src of [base, c2.doc]) for (const m of [[-1, 0, 0, 1, 0, 0], [1, 0, 0, -1, 0, 0], [0, 1, 1, 0, 3, 4], [s, s, -s, s, 5, 7]]) {
    const r = await reopen(src); r.transformIds('m', r.order.filter((q) => r.items.get(q).e.type === 'DIMENSION'), m, false);
    const d = await reopen(r), l = dims(d); assert.equal(l.length, 2);
    for (const [i, v] of [30, 40].entries()) { assert.equal(shown(l[i], d), String(v)); near(dimValue(l[i]), v); same(nativizeDim(d, l[i]), d, v); }
  }
});
