// vmac inceleme düzeltmeleri: elle verilen DT'ler otomatik numaradan önce ayrılır (src/macros.js assignDesignations)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignDesignations } from '../src/macros.js';

test('assignDesignations: sonraki yer tutucuya elle verilen DT, öncekinin otomatik numarasıyla çakışmaz', () => {
  const r = assignDesignations(['{=-K?}', '{=-K?:2}'], new Set(), { fixed: { '{=-K?:2}': '-K1' } });
  assert.deepEqual(r.dtMap, { '{=-K?}': '-K2', '{=-K?:2}': '-K1' });
  assert.deepEqual(r.warnings, [], 'boş projede uyarı yok');
});

test('assignDesignations: projede var olan elle DT uyarılır; aynı DT iki yer tutucuya verilirse ayrı uyarı', () => {
  const a = assignDesignations(['{=-K?}', '{=-K?:2}'], new Set(['-K1']), { fixed: { '{=-K?:2}': '-K1' } });
  assert.equal(a.dtMap['{=-K?}'], '-K2');
  assert.equal(a.warnings.length, 1);
  assert.match(a.warnings[0], /projede zaten var/);
  const b = assignDesignations(['{=-K?}', '{=-K?:2}'], new Set(), { fixed: { '{=-K?}': '-K5', '{=-K?:2}': '-K5' } });
  assert.match(b.warnings[0], /birden çok yer tutucuya/);
});

test('assignDesignations: geçersiz elle DT otomatiğe düşer ve geçerli sabitlerle çakışmaz', () => {
  const r = assignDesignations(['{=-K?}', '{=-K?:2}', '{=-K?:3}'], new Set(), { fixed: { '{=-K?}': '???', '{=-K?:3}': '-K1' } });
  assert.deepEqual(r.dtMap, { '{=-K?}': '-K2', '{=-K?:2}': '-K3', '{=-K?:3}': '-K1' });
  assert.match(r.warnings[0], /geçerli DT değil/);
});
