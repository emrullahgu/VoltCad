// rc5 denemesi (karar): YK ve ODA pencerelerinde "null" yazısı, ODA'da noktalı ondalık.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, registry } from './_diyalog.js';
import { CadDocument } from '../src/document.js';
import '../src/ext/lightning.js';
import '../src/ext/room.js';

test('YK: risk analizi yokken pencerede "null" yazmaz', async () => {
  const H = setup(), f = await openDialog(H, () => registry.actions.lps_hub(H.editor, H.app));
  assert.match(f.textContent, /IEC 62305-3/); assert.doesNotMatch(f.textContent, /null/);
});

test('ODA: "null" yok; varsayılanlar ve not ondalık virgüllü', async () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('oda', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 4 }, { x: 0, y: 4 }] }]);
  const H = setup([], doc); H.editor.sel.add(id);
  const f = await openDialog(H, () => registry.actions.room(H.editor, H.app));
  assert.ok(f, 'pencere açılmadı'); assert.doesNotMatch(f.textContent, /null/);
  const ph = f.querySelectorAll('input').map((i) => i.getAttribute('placeholder') || '').join(' ');
  assert.match(ph, /0,85/); assert.match(ph, /0,8\b/);
  assert.doesNotMatch(`${ph} ${f.textContent}`, /\d\.\d/);
  assert.match(f.textContent, /0,85 m/);
});
