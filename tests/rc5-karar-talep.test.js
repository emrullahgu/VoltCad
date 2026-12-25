// rc5 denemesi (karar): TALEP'te boşaltılan alanın 0 olarak saklanması (βmax = 0 hesapta sessizce 1 sayılıyordu).
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, openTab, change, settle } from './_diyalog.js';
import { newPanel, exampleCircuits } from '../src/panel.js';
import { normalizeState } from '../src/ext/demand.js';

test('TALEP: boşaltılan alan 0 değil varsayılan olur; βmax = 0 sessizce 1 sayılmaz', async () => {
  const H = setup([{ ...newPanel(), circuits: exampleCircuits() }]);
  for (const [k, def] of [['maxLoading', '100'], ['reserve', '20'], ['n', '1']]) {
    let el = await openTab('demand');
    const at = () => el.querySelector(`[data-k="${k}"]`);
    await change(at(), '60'); assert.equal(at().value, '60', k);
    await change(at(), ''); assert.equal(at().value, def, k);
    await change(at(), '0'); assert.equal(at().value, k === 'reserve' ? '0' : def, `${k} = 0`);
    await change(at(), ''); await settle();
  }
  assert.equal(H.bad.length, 0);
  assert.equal(normalizeState({ maxLoading: 0 }).maxLoading, 100); // eski sürümün yazdığı 0
});
