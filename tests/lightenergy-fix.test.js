// Aydınlatma enerjisi inceleme düzeltmeleri: SURUCU özniteliğindeki çarpan ayracı ("ID*2") yalnız '*' / '×' ya da
// iki yanı boşluklu ' x ' olabilir; sürücü kimlikleri yerel ayardan bağımsız büyük harfe çevrilir. Veriler sentetiktir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leafDriver } from '../src/ext/lightenergy.js';
import { normDriver, driverKey, parseDriversJson } from '../src/light/energy.js';

const leaf = (text) => ({ path: [{ type: 'INSERT', attribs: [{ type: 'ATTRIB', tag: 'SURUCU', text }] }] });

test('SURUCU: x+rakamla biten kimlik bölünmez', () => {
  assert.deepEqual(leafDriver(leaf('LCA-1X36'), null), { id: 'LCA-1X36', n: 1 });
  assert.deepEqual(leafDriver(leaf('DRV-MAX2'), null), { id: 'DRV-MAX2', n: 1 });
  assert.deepEqual(leafDriver(leaf('lca-1x36'), null), { id: 'LCA-1X36', n: 1 });
});

test('SURUCU: belgelenen çarpan biçimleri', () => {
  assert.deepEqual(leafDriver(leaf('D1*2'), null), { id: 'D1', n: 2 });
  assert.deepEqual(leafDriver(leaf('D1 * 3'), null), { id: 'D1', n: 3 });
  assert.deepEqual(leafDriver(leaf('D1×4'), null), { id: 'D1', n: 4 });
  assert.deepEqual(leafDriver(leaf('LCA-1X36 x 2'), null), { id: 'LCA-1X36', n: 2 });
  assert.deepEqual(leafDriver(leaf('LCA-1X36*2'), null), { id: 'LCA-1X36', n: 2 });
  assert.deepEqual(leafDriver(leaf('D1'), null), { id: 'D1', n: 1 });
});

test('Sürücü kimliği: JSON\'daki küçük i ile öznitelikteki düz I eşleşir', () => {
  const { drivers } = parseDriversJson(JSON.stringify([{ id: 'drv-i1', Ipeak: 20, tw: 200 }]));
  assert.equal(drivers[0].id, 'DRV-I1');
  assert.equal(normDriver({ id: 'lca-1x36', Ipeak: 20 }).driver.id, 'LCA-1X36');
  assert.equal(leafDriver(leaf('DRV-I1'), null).id, drivers[0].id);
  assert.equal(leafDriver(leaf('drv-i1*2'), null).id, drivers[0].id);
  // eski kayıtlarda tr-TR büyük harfle oluşmuş 'İ' de aynı anahtara iner
  assert.equal(driverKey('DRV-İ1'), 'DRV-I1');
  assert.equal(driverKey('  drv-ı1 '), 'DRV-I1');
});
