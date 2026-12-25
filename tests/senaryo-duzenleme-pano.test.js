// Düzenleme senaryoları — iki çizim (sekme) arasında pano: rastgele içerik, çakışan katman/blok adları, büyük koordinat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { segments, shapeDiff } from './senaryo/nesneler.mjs';
import { I } from '../src/geometry.js';
import { check, firstDiff, randomDoc, rng, snap } from './senaryo/surucu.mjs';
import { buildClip, encodeClip, decodeClip, planPaste, commitPaste, commitPasteBlock } from '../src/clipboard/clip.js';

console.warn = () => {};
const [a, b] = (process.env.VOLTCAD_TOHUM || '1-60').split('-').map(Number);
const drawn = (doc, ids) => segments(ids.flatMap((id) => doc.items.get(id).prims), I);

test(`pano: A sekmesinden B sekmesine (tohum ${a}–${b}); görünüş aynı, geri al / yinele birebir, kaynak değişmez`, () => {
  for (let s = a; s <= b; s++) {
    const r = rng(s), at = r.pick([[0, 0], [4.5e5, 4.42e6], [-9.5e6, 1e7]]), to = r.pick([[0, 0], [4.6e5, 4.4e6]]);
    const A = randomDoc(r, { at }).doc, B = randomDoc(r, { at: to }).doc, w = `tohum ${s}`;
    if (r.chance(0.5)) { A.addLayer('duvar 2', '#123456', { lt: 'DASHED' }); for (const id of A.order.slice(0, 2)) A.items.get(id).e.layer = 'duvar 2'; }
    const ids = A.order.filter(() => r.chance(0.6)); if (!ids.length) continue;
    const srcSnap = snap(A), before = snap(B), had = new Set(B.order);
    const dec = decodeClip(encodeClip(buildClip(A, ids)).text), clip = dec.clip || dec;
    assert.ok(clip.entities?.length, w);
    const plan = planPaste(B, clip), base = plan.base, d = [to[0] + r.int(-20, 20) - base[0], to[1] + r.int(-20, 20) - base[1]];
    let add;
    if (s % 4) add = commitPaste(B, plan, d, 'yapıştır'); else add = [commitPasteBlock(B, plan, [base[0] + d[0], base[1] + d[1]], { layer: '0' }, 'blok').id];
    assert.equal(check(B), null, w);
    assert.deepEqual(B.order.filter((id) => !had.has(id)).length, add.length, w);
    const after = snap(B), x = segments(ids.flatMap((id) => A.items.get(id).prims), [1, 0, 0, 1, ...d]), h = shapeDiff(x, drawn(B, add));
    assert.ok(h < 0.12 + 1e-8 * Math.abs(at[1]), `${w}: görünüş farkı ${h}`);
    assert.equal(snap(A), srcSnap, `${w}: kaynak değişti`);
    B.undo(); assert.equal(firstDiff(before, snap(B)), null, w);
    B.redo(); assert.equal(firstDiff(after, snap(B)), null, w);
  }
});
