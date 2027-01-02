// Türkiye'deki bürolarda çizildiği biçimiyle on pano düzeni: her hücre çizilen doğru değerle karşılaştırılır.
// "kesin" denen hücre yanlış olamaz; yazıların onda biri silinmiş ve yerinden oynamış çizimde de.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rng, board, LAYOUTS, damage, measure } from './_cizimpano10-duzen.js';

const names = ['DP-1', 'TP-2', 'ADP', 'ZK-DP'], of = (s) => { const r = rng(s * 7919); return board(r, names[s % 4], 5 + Math.floor(r() * 12)); };
for (const k of Object.keys(LAYOUTS)) test(`düzen ${k}: temiz çizimde bütün satırlar ve doğru değerler, hasarlı çizimde "kesin" yanlış yok`, async () => {
  for (const s of [1, 2, 3, 4]) {
    const o = await measure(k, of(s));
    assert.equal(o.boards, 1);
    assert.deepEqual([o.wrong, o.doubt, o.lost, o.ghost], [[], [], [], []], `çizim ${s}`);
    assert.deepEqual(Object.keys(o.miss).filter((f) => f !== 'phase'), [], `çizim ${s}: okunmayan alan`);
  }
  for (const s of [100, 103, 104, 105, 111]) assert.deepEqual((await measure(k, of(s), damage(rng(s * 31 + 1), 0.1, 0.8))).wrong, [], `hasarlı çizim ${s}`);
});
