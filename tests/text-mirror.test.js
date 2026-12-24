// Ters / baş aşağı yazı (DXF 71), MIRRTEXT, aynadaki yaslama
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument, transformEntity } from '../src/document.js';
import { tess, I, primsBBox } from '../src/geometry.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { reopen } from './_dimrt.mjs';

const tx = (o = {}) => ({ type: 'TEXT', layer: '0', text: 'ABC', startPoint: { x: 10, y: 0, z: 0 }, endPoint: { x: 0, y: 0, z: 0 }, textHeight: 2, rotation: 0, halign: 0, valign: 0, ...o });
const mt = (o = {}) => ({ type: 'MTEXT', layer: '0', text: 'ABC', insertionPoint: { x: 10, y: 0, z: 0 }, textHeight: 2, rectWidth: 0, attachmentPoint: 1, ...o });
const prim = (e) => { const out = []; tess(e, { m: I, layer: null, color: null, blocks: new Map(), depth: 0 }, out); return out; };
// primsBBox düşey yaslamayı saymaz (kaba kutu): tek satırlı yazının kutusu yaslama payı kadar kaydırılır
const box = (e) => { const P = prim(e), b = primsBBox(P), p = P[0], dy = e.type === 'TEXT' && p.t === 'text' ? ({ top: -p.h, middle: -p.h / 2 }[p.va] || 0) * Math.cos(p.rot) : 0; return [b[0], b[1] + dy, b[2], b[3] + dy]; };
const near = (a, b, d = 1e-6) => assert.ok(Math.abs(a - b) <= d, `${a} ≠ ${b}`);
const MX = [-1, 0, 0, 1, 0, 0], MY = [1, 0, 0, -1, 0, 0];

test('üretim bayrakları: ters yazı ekleme noktasının soluna, baş aşağı yazı altına çizilir', () => {
  const back = prim(tx({ generationFlag: 2 }))[0], up = prim(tx({ generationFlag: 4 }))[0], both = prim(tx({ generationFlag: 6 }))[0];
  assert.ok(back.wf < 0); near(back.rot, 0); assert.ok(box(tx({ generationFlag: 2 }))[2] <= 10 + 1e-6);
  assert.ok(up.wf < 0); near(Math.abs(up.rot), Math.PI); assert.ok(box(tx({ generationFlag: 4 }))[0] >= 10 - 1e-6 && box(tx({ generationFlag: 4 }))[1] < -1.9);
  assert.ok(both.wf > 0); near(Math.abs(both.rot), Math.PI);
});

test('DXF 71 yazılır ve geri okunur', async () => {
  const doc = new CadDocument(); doc.addEntities('y', [tx({ generationFlag: 2 }), tx({ generationFlag: 4, startPoint: { x: 10, y: 9, z: 0 } })]);
  assert.match(writeDxf2004(doc).replaceAll('\r', ''), /\n\s*71\n2\n/);
  const back = await reopen(doc);
  assert.deepEqual([...back.items.values()].map((it) => it.e.generationFlag), [2, 4]);
});

test('MIRRTEXT 0: yazı aynadaki bölgesinde okunur kalır; iki kez aynalama başa döner', () => {
  for (const [M, want] of [[MX, (b) => [-b[2], b[1], -b[0], b[3]]], [MY, (b) => [b[0], -b[3], b[2], -b[1]]]]) {
    for (const e0 of [tx(), tx({ halign: 2, endPoint: { x: 10, y: 0, z: 0 } }), tx({ halign: 1, endPoint: { x: 10, y: 0, z: 0 } }), tx({ valign: 3, endPoint: { x: 10, y: 0, z: 0 } }), mt(), mt({ attachmentPoint: 6 })]) {
      const e = structuredClone(e0);
      transformEntity(e, M, { mirrText: false });
      const got = box(e), exp = want(box(e0));
      near(Math.cos(e.rotation || 0), 1);
      near(got[0], exp[0]); near(got[2], exp[2]); near(got[1], exp[1], 1.5); near(got[3], exp[3], 1.5); // düşeyde kuyruk payı
      transformEntity(e, M, { mirrText: false });
      const b2 = box(e), b0 = box(e0);
      for (let i = 0; i < 4; i++) near(b2[i], b0[i]);
      assert.equal(e.halign, e0.halign); assert.equal(e.attachmentPoint, e0.attachmentPoint);
    }
  }
});

test('MIRRTEXT 1: düşey eksende ters, yatay eksende baş aşağı görünür; seçenek verilmezse yazı okunur kalır', () => {
  const a = tx(); transformEntity(a, MX, { mirrText: true });
  assert.equal(a.generationFlag, 2); near(Math.cos(a.rotation), 1);
  const b0 = box(tx()), b = box(a); near(b[2], -b0[0]); near(b[0], -b0[2]);
  const c = tx(); transformEntity(c, MY, { mirrText: true });
  const pc = prim(c)[0]; assert.ok(pc.wf < 0); near(Math.cos(pc.rot), -1);
  const d = tx(); transformEntity(d, MX);
  near(box(d)[2], -b0[0]); near(box(d)[0], -b0[2]); assert.ok(!d.generationFlag);
});

test('TEXT %%k: üstü çizili çizgi çizilir, kod metinde görünmez ve düzenlemede korunur', async () => {
  const { parseText, serializeText, textPlain, editTextPlain } = await import('../src/text/textcodes.js');
  const p = prim(tx({ text: 'a%%kB%%kc' }));
  assert.equal(p.filter((q) => q.t === 'text')[0].str, 'aBc');
  const l = p.filter((q) => q.t === 'pl'); assert.equal(l.length, 1); near(l[0].pts[1], 1); assert.ok(l[0].pts[0] > 10);
  assert.equal(textPlain('%%kX%%k'), 'X'); assert.equal(serializeText(parseText('a%%kB%%kc')), 'a%%kB%%kc');
  assert.equal(editTextPlain('a%%kB%%kc', 'aBcd'), 'a%%kB%%kcd');
});
