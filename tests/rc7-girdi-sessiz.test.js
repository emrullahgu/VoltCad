// Kullanıcının yazdığı ama komutun uygulamadığı girdi sessizce düşmez: ESNET'te Z farkı, -CIHAZSEC'te anlaşılmayan sözcük.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { parseRequirementText } from '../src/devselect.js';

function esnet(...yer) {
  const c = cizim(), L = []; c.doc.units = 4; Object.assign(c.ed.r.view, { s: 3, cx: 60, cy: 40 });
  const eski = c.ed.app.message; c.ed.app.message = (m, ...a) => { L.push(String(m)); return eski?.call(c.ed.app, m, ...a); };
  c.go('L', '0,0', '100,0', '', 'STRETCH', 'C', '90,-10', '110,10', '', ...yer);
  return { uc: c.last('LINE').endPoint, z: L.filter((m) => /Z farkı/.test(m)) };
}

test('ESNET: yazılan Z farkı uygulanmıyorsa söylenir; XY esnetmesi yapılır, Z yoksa ileti yoktur', () => {
  for (const yer of [['0,0', '10,0,5'], ['0,0', '@10,0,5'], ['10,0,5', '']]) {
    const r = esnet(...yer);
    assert.equal(Math.round(r.uc.x), 110, yer.join(' ')); assert.equal(r.z.length, 1, yer.join(' ')); assert.match(r.z[0], /: 5 birimlik/);
  }
  assert.deepEqual(esnet('0,0', '10,0').z, []);
});

test('-CIHAZSEC: anlaşılmayan sözcük ayrı bildirilir, anlaşılanlar aynı kalır', () => {
  const u = []; assert.deepEqual(parseRequirementText('3p c16 kontaktr 6ka', u), parseRequirementText('3p c16 6ka')); assert.deepEqual(u, ['KONTAKTR']);
  const v = []; parseRequirementText('kontaktör 3p ib=20 24vdc 1no 1nc', v); parseRequirementText('kak 4p 40 a 30ma tip a', v); parseRequirementText('şalter 100a 24 V DC', v); assert.deepEqual(v, []);
});
