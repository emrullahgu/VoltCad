// Devre güzergâhı: eksik ölçüm kayıtlı boyun üzerine sessizce yazılmaz
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur } from './_bosdeger.js';
import { line } from './_sekme-world.js';
import { CadDocument } from '../src/document.js';
import * as hesap from '../src/ui/calc-panel.js';

test('güzergâhtan boy: ölçülemeyen nesne varken kayıtlı boy onaysız değişmez', async () => {
  const doc = new CadDocument(); kur({ doc }); doc.units = 4;
  doc.addEntities('x', [line(1000), { type: 'TEXT', layer: '0', text: 'a', startPoint: { x: 0, y: 0 }, textHeight: 1 }]);
  const ids = [...doc.items.keys()], sor = [], ask = (v) => async (m) => { sor.push(m); return v; };
  assert.equal(await hesap.routeLength(ids, 42, ask(false)), null); assert.match(sor[0], /1 nesne ölçülemedi/);
  assert.equal((await hesap.routeLength(ids, 42, ask(true))).m, 1);
  assert.deepEqual(await hesap.routeLength(ids, '', ask(false)), { m: 1, n: 1, skipped: 1 }, 'boy yoksa sorulmaz, atlanan sayısı döner');
  assert.equal((await hesap.routeLength(ids.slice(0, 1), 42, ask(false))).m, 1);
  assert.equal(sor.length, 2);
});
