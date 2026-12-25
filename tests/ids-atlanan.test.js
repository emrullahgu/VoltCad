// IDS doğrulama: atlanan belirtim varken sonuç GEÇTİ değildir
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, bekle } from './_bosdeger.js';
import { validateIds } from '../src/ifc/ids.js';
import { sampleIfc } from '../src/ifc/sample.js';
import { runIds } from '../src/ext/ifcout.js';

test('IDS: belirtim atlandıysa ya da hiç yoksa GEÇTİ denmez', async () => {
  const x = (v, ad = 'IFCWALL') => `<specification name="A" ifcVersion="${v}"><applicability minOccurs="0"><entity><name><simpleValue>${ad}</simpleValue></name></entity></applicability></specification>`;
  const ids = (...s) => `<ids><specifications>${s.join('')}</specifications></ids>`, ifc = sampleIfc({ schema: 'IFC4' }).text;
  assert.equal(validateIds(ids(x('IFC4')), ifc).verdict, 'pass');
  for (const s of [ids(x('IFC2X3')), ids(x('IFC4'), x('IFC2X3')), ids()]) { const r = validateIds(s, ifc); assert.equal(r.ok, false); assert.equal(r.verdict, 'unchecked'); }
  const H = kur(); H.app.message = (m, e) => H.toasts.push([m, !!e]);
  runIds({ H, idsText: ids(x('IFC2X3')), ifcText: ifc, ifcName: 'a.ifc' }); await bekle();
  assert.match(H.form.textContent, /KONTROL EDİLEMEDİ/); assert.doesNotMatch(H.form.textContent, /— GEÇTİ/); assert.ok(H.toasts.some(([m]) => /1 atlandı/.test(m)), JSON.stringify(H.toasts));
});
