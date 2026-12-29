// Dış inceleme bulgusu 12: VFD işareti kaldırılınca önceki kalkış yöntemi geri gelir (kaydet / aç, geri al ve sihirbaz dahil).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setVfd, setStartMethod, startMethodOf } from '../src/net/vfdload.js';
import { WIZ_SAMPLE, buildWizardProject, normalizeWizard } from '../src/net/agwizard.js';

const row = (o) => ({ no: '1', desc: 'Pompa', kind: 'motor', phase: '3F', P: 11, cos: 0.85, eta: 0.9, ...o });
test('aç / kapat: SS, YD, AT ve doğrudan yol verme geri gelir; ek alan kalmaz', () => {
  for (const s of ['SS', 'YD', 'AT', undefined]) {
    const r = row(s ? { start: s } : {}), ilk = structuredClone(r);
    assert.equal(setVfd(r, true), true); assert.equal(startMethodOf(r), 'VFD');
    assert.equal(setVfd(r, true), false, 'ikinci kez açmak eskiyi ezmez');
    const acilan = JSON.parse(JSON.stringify(r)); // kaydet / aç, geri al anlık görüntüsü
    for (const x of [r, acilan]) { assert.equal(setVfd(x, false), true); assert.deepEqual(x, ilk); assert.equal(startMethodOf(x), s || 'DOL'); }
  }
});
test('çelişkili satır, açık seçim ve bozuk değer', () => {
  const c = row({ start: 'SS', loadType: 'vfd' }); setVfd(c, true); setVfd(c, false); assert.deepEqual(c, row({ start: 'SS' }));
  const r = row({ start: 'YD' }); setVfd(r, true); setStartMethod(r, 'SS'); assert.ok(!('startPrev' in r)); setVfd(r, false); assert.equal(r.start, 'SS');
  const q = row({ start: 'YD' }); setStartMethod(q, 'VFD'); setVfd(q, false); assert.equal(q.start, 'YD');
  const b = row({ start: 'VFD', startPrev: 'xyz' }); setVfd(b, false); assert.deepEqual(b, row({}));
  const eski = row({ start: 'VFD' }); setVfd(eski, false); assert.deepEqual(eski, row({}), 'eski projede saklı yöntem yoktur');
});
test('AGTASARIM sihirbazı: seçilen yöntem adımlar arasında ve kurulan projede saklanır', () => {
  const W = normalizeWizard({ ...structuredClone(WIZ_SAMPLE), main: { ...structuredClone(WIZ_SAMPLE.main), circuits: [row({ start: 'YD' })] } });
  setVfd(W.main.circuits[0], true);
  const N = normalizeWizard(W); assert.equal(N.main.circuits[0].start, 'VFD');
  const c = JSON.stringify(buildWizardProject(N)); assert.match(c, /"startPrev":"YD"/);
  setVfd(N.main.circuits[0], false); assert.equal(N.main.circuits[0].start, 'YD'); assert.ok(!('startPrev' in N.main.circuits[0]));
});
