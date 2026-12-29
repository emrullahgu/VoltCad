// rc.8 son deneme bulguları dosya-3 ve dosya-9 (sahte pencere kurulmadan: eklenti zamanlayıcıları açılmaz)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pollMonitored, monitorState } from '../src/ext/actrec.js';
import { dropNote } from '../src/ext/filetabs.js';

test('dosya-3: dosya açılınca gelen birim için SYSVARMONITOR bildirimi çıkmaz; kullanıcının değişikliği bildirilir', async () => {
  const { SYSVARS } = await import('../src/sysvars.js'), { CadDocument } = await import('../src/document.js'), dosya = (units, ltscale = 1) => { const d = new CadDocument(); Object.assign(d, { units, ltscale }); return structuredClone(d.toNative()); };
  const D = new CadDocument(), eski = SYSVARS.ctx, liste = monitorState().list; D.units = 4;
  try {
    SYSVARS.bindContext({ doc: D }); monitorState().list = [{ name: 'INSUNITS', value: 4 }, { name: 'LTSCALE', value: 1 }];
    pollMonitored();
    D.loadNative(dosya(5), 'Örnek.vcad'); assert.equal(D.units, 5); assert.deepEqual(pollMonitored(), []);
    D.loadNative(dosya(6, 10), 'g18.vcad'); assert.equal(D.units, 6); assert.deepEqual(pollMonitored(), []);
    D.ltscale = 20; assert.deepEqual(pollMonitored().map((e) => [e.name, e.old, e.value]), [['LTSCALE', 10, 20]]);
  } finally { SYSVARS.bindContext(eski); monitorState().list = liste; }
});

test('dosya-9: kapatma sorusunda "yalnız bu bilgisayarda saklanır" bildirimi kalkar, öbür uyarı kalır', async () => {
  const sil = [], satir = (text) => ({ text, node: { remove: () => sil.push(text) } }), on = new Set(['on']);
  const el = { _lines: [satir('disk dolu'), satir('saklanır')], classList: { remove: (k) => on.delete(k) } };
  dropNote(el, 'saklanır'); assert.deepEqual(sil, ['saklanır']); assert.equal(el._lines.length, 1); assert.ok(on.has('on'));
  dropNote(el, 'saklanır'); assert.equal(el._lines.length, 1); dropNote(el, 'disk dolu'); assert.ok(!on.has('on')); dropNote(null, 'x');
});
