// Birleşim (Ü5.3 katman paleti + Ü2.10a pencere katmanları): katman yeniden adlandırılınca pencere ayarları yeni adla sürer
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renameLayer } from '../src/laytools.js';
import { CadDocument } from '../src/document.js';

test('katman yeniden adlandırma pencere dondurma ve renk ayarını taşır; geri alma eski haline döndürür', () => {
  const doc = new CadDocument();
  doc.load({ layers: [{ name: '0', colorIndex: 7 }, { name: 'DUVAR', colorIndex: 1 }], blocks: [], entities: [], header: {} }, '');
  const vp = { frozenLayers: ['DUVAR'], layerOvr: { DUVAR: { color: 3 } } };
  doc.layouts = [{ name: 'Pafta1', entities: [], viewports: [vp] }];
  let h = null;
  const active = { items: doc.items, commit: (_l, _o, hooks) => { h = hooks; } };
  const r = renameLayer({ model: doc, active, ed: { currentLayer: '0', doc } }, 'DUVAR', 'KOLON', 'ad');
  assert.ok(!r?.err, String(r?.err));
  const now = () => [doc.layers.has('DUVAR'), doc.layers.has('KOLON'), vp.frozenLayers, vp.layerOvr];
  const after = [false, true, ['KOLON'], { KOLON: { color: 3 } }];
  assert.deepEqual(now(), after);
  h.undo();
  assert.deepEqual(now(), [true, false, ['DUVAR'], { DUVAR: { color: 3 } }]);
  h.redo();
  assert.deepEqual(now(), after);
});
