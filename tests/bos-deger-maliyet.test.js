// Keşif / maliyet: boş KDV oranı %0 sayılmaz (sahte DOM, gerçek pencere kodu)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, yaz } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { newPanel, exampleCircuits } from '../src/panel.js';
import '../src/ext/boqcost.js';

const pano = () => { const p = newPanel(); p.name = 'P1'; p.circuits = exampleCircuits(); return p; };
const uyari = (H, re) => assert.ok(H.toasts.some(([m, e]) => e && re.test(m)), JSON.stringify(H.toasts));

test('MALIYET: boşaltılan KDV oranı %0 olmaz, eski oran kalır ve değer istenir; 0 yazılabilir', async () => {
  const project = { list: [pano()], cur: 0, source: null, ext: {} }, H = kur({ project });
  const el = H.h('div'); document.body.append(el);
  const tab = registry.tabs.find((x) => /cost|maliyet/i.test(x.key + x.label)); tab.render(el);
  const kdv = () => el.querySelectorAll('input').find((x) => /^KDV oranı/.test(x.title)), st = () => Object.values(project.ext).find((x) => x && 'vatPct' in x);
  assert.equal(st().vatPct, 20);
  yaz(kdv(), '');
  assert.equal(st().vatPct, 20); assert.equal(String(kdv().value), '20'); uyari(H, /değer girin/);
  yaz(kdv(), '0'); assert.equal(st().vatPct, 0);
});
