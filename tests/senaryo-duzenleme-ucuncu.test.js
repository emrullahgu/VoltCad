// Üçüncü bağımsız incelemede bulunan düzenleme kusurları (yaygın AutoCAD iş akışları).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rig, snap, check, ENT } from './senaryo/surucu.mjs';
import { curveOf } from '../src/curves.js';
import { fitSpline } from '../src/cmdgeom.js';
import { offsetEntities } from '../src/offset2d.js';

test('AYNALA: düşey eksende aynalanan yatay yazı, metin ve öznitelik açısı 360° değil 0 kalır (MIRRTEXT 0)', () => {
  const P = (x, y) => ({ x, y, z: 0 });
  const { doc, ed } = rig();
  const ids = doc.addEntities('yazı', [
    { type: 'TEXT', layer: '0', text: 'ABC', startPoint: P(2, 2), endPoint: P(0, 0), textHeight: 2.5, rotation: 0, xScale: 1, halign: 0, valign: 0, styleName: 'Standard' },
    { type: 'MTEXT', layer: '0', text: 'AB', insertionPoint: P(3, 9), textHeight: 2.5, rectWidth: 20, attachmentPoint: 1, rotation: 0, styleName: 'Standard' },
    ENT.insertAtt(5, 20)]);
  const before = snap(doc);
  for (const id of ids) ed.sel.add(id);
  for (const x of ['MIRROR', '40,0', '40,10', 'Y']) ed.input(x);
  const [t, m, b] = [...doc.items.values()].map((it) => it.e);
  for (const a of [t.rotation, m.rotation, b.attribs[0].rotation ?? b.attribs[0].text.rotation]) assert.ok(Math.abs(a) < 1e-9, String(a));
  assert.equal(check(doc), null);
  ed.input('U'); assert.equal(snap(doc), before);
});

/** Bağımsız uzaklık: noktanın sık örneklenmiş kaynağa (kirişlerine) uzaklığı */
function distTo(S, x, y) {
  let m = Infinity;
  for (let i = 1; i < S.length; i++) { const [a, b] = S[i - 1], dx = S[i][0] - a, dy = S[i][1] - b, u = Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy || 1))); m = Math.min(m, Math.hypot(a + dx * u - x, b + dy * u - y)); }
  return m;
}
const sample = (e, n) => { const C = curveOf(e); return Array.from({ length: n + 1 }, (_, i) => C.ev(C.t0 + ((C.t1 - C.t0) * i) / n)); };
/** n noktadan geçen kıvrımlı spline (AutoCAD SPLINE: uydurma) */
const wavy = (n) => ({ type: 'SPLINE', layer: '0', flag: 8, degree: 3, ...fitSpline(Array.from({ length: n }, (_, i) => [i * 10, (i % 2) * 12 + (i % 3) * 2])), fitPoints: [] });

test('ÖTELE: çok noktalı spline ötelemesi her yerde istenen uzaklıktadır', () => {
  for (const [n, d] of [[30, 1], [60, 1], [60, 3], [150, 1]]) {
    const e = wavy(n), src = sample(e, n * 60), r = offsetEntities(e, d, n * 5, 1000);
    assert.equal(r.length, 1, `${n} nokta, ${d}`);
    for (const [x, y] of sample(r[0], 400)) { const g = distTo(src, x, y); assert.ok(Math.abs(g - d) < 0.005 * d, `${n} nokta: uzaklık ${g}, beklenen ${d}`); }
  }
});

test('ÖTELE önizlemesi: ilmekli spline ötelemesi fare kıpırdadıkça yeniden hesaplanmaz, taraf değişince değişir', () => {
  const { doc, ed, ctx, renderer } = rig();
  doc.addEntities('eğri', [wavy(60)]);
  for (const x of ['OFFSET', '3']) ed.input(x);
  const p = curveOf(doc.items.get(doc.order[0]).e).ev(0);
  ed.tool.onPoint(p, {});
  const t0 = performance.now();
  for (let i = 0; i < 100; i++) ed.tool.preview(ctx, renderer, [300 + i, 200]);
  assert.ok(performance.now() - t0 < 5000, `100 önizleme ${performance.now() - t0} ms`); // eskiden yaklaşık 35 s
  ed.tool.preview(ctx, renderer, [300, -200]);
  ed.tool.onPoint([300, -200], {});
  ed.input('');
  const got = sample(doc.items.get(doc.order.at(-1)).e, 50);
  assert.ok(Math.min(...got.map((q) => q[1])) < -2 && Math.max(...got.map((q) => q[1])) < 16, 'öteleme alt tarafta');
  assert.equal(check(doc), null);
});
