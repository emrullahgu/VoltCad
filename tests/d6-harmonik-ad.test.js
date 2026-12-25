// HARMONIK: yükün adı değişince kablo denetimi listesi de hemen değişir; üstteki yük silinince seçim aynı yükte kalır
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, registry, change } from './_diyalog.js';
import '../src/ext/harmonics.js';
import { DEFAULTS } from '../src/harmonics.js';
import { newPanel } from '../src/panel.js';

const yuk = (name) => ({ name, n: 1, mode: 'I', I1: 32, P: '', cos: 1, spec: 'table', pct: { 3: 60 } });
const ac = async (st) => { const H = setup([newPanel()]); H.project().ext = { harmonics: { ...structuredClone(DEFAULTS), ...st } }; await openDialog(H, () => { registry.actions.harmonics(); }); return H; };
const by = (H, tag, k) => H.open.querySelectorAll(tag).filter((x) => x.getAttribute('data-k') === k);
const names = (H) => by(H, 'select', 'cableOf')[0].querySelectorAll('option').map((o) => o.textContent);

test('ad yazılınca liste yenilenir, seçim ve öteki adlar durur; ad silinince sıra adı görünür', async () => {
  const H = await ac({ loads: [yuk('A'), yuk('B')], cableOf: 1 });
  assert.deepEqual(names(H).slice(1), ['A', 'B']);
  await change(by(H, 'input', 'name')[1], 'ADP/2');
  assert.deepEqual(names(H).slice(1), ['A', 'ADP/2']); assert.equal(H.project().ext.harmonics.cableOf, 1);
  await change(by(H, 'input', 'name')[0], ''); assert.equal(names(H)[1], 'Yük 1');
});

test('yük silinince kablo denetimi başka yüke kaymaz', async () => {
  for (const [sil, once, sonra] of [[0, 1, 0], [1, 1, 'total'], [2, 1, 1], [0, 'total', 'total']]) {
    const H = await ac({ loads: [yuk('A'), yuk('B'), yuk('C')], cableOf: once });
    H.open.querySelectorAll('button').filter((b) => b.textContent === '✕')[sil].fire('click');
    assert.equal(H.project().ext.harmonics.cableOf, sonra, `${sil}`);
  }
});
