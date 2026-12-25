// Başka adla kaydedilen çizimde DENETLE, HİJYEN ve STANDART pencereleri yeni dosya adını gösterir (doc.name açılış adıdır)
import test from 'node:test';
import assert from 'node:assert/strict';
import { drawingName, registry } from '../src/ext-api.js';
import { setup, openDialog } from './_diyalog.js';

test('DENETLE ve HİJYEN penceresi farklı kaydedilen adı gösterir; blok/pafta belgesi kendi adını korur', async () => {
  await import('../src/ext/blocks.js'); await import('../src/ext/hygiene.js');
  const H = setup([]);
  H.modelDoc.name = 'Eski.dxf'; H.app.fileName = 'Yeni.dxf'; H.editor.app = H.app;
  for (const k of ['audit', 'hygiene']) {
    await openDialog(H, () => { registry.actions[k](H.editor, H.app); });
    assert.match(H.open.textContent, /Yeni\.dxf/, k); assert.doesNotMatch(H.open.textContent, /Eski/, k);
  }
  assert.equal(drawingName(), 'Yeni.dxf');
  assert.equal(drawingName({ name: 'Pafta1' }), 'Pafta1');
  H.app.fileName = ''; assert.equal(drawingName(), 'Eski.dxf');
});
