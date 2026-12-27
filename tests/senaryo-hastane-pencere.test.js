// Klinik senaryosunun pencere tarafı: tıbbi mekân grubu seçimi ve devre silme (senaryo-hastane.test.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, change, settle } from './_diyalog.js';
import { panelDialog } from '../src/ui/panel-ui.js';
import { newPanel } from '../src/panel.js';
import { normalizeNet } from '../src/net/model.js';

const c = (no, desc) => ({ no, desc, kind: 'diger', phase: 'L1', P: 1, cos: 0.9, L: 10, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 0, rcd: true, rcdIdn: 30, rcdType: 'A' });

test('PANO: tıbbi mekân grubu seçilir, "oto" alanı kaldırır; sonuç kutusu 710 notunu yazar', async () => {
  const pn = { ...newPanel(), name: 'P1', circuits: [c('1', 'Isıtıcı')] }, H = setup([pn]), f = await openDialog(H, () => panelDialog());
  const s = f.querySelectorAll('select').find((x) => x.querySelectorAll('option').some((o) => o.value === 'no'));
  assert.ok(s, 'Tıbbi mekân alanı'); assert.doesNotMatch(f.textContent, /710/);
  await change(s, '2'); assert.equal(pn.med, '2'); assert.match(f.textContent, /60364-7-710/);
  await change(s, ''); assert.ok(!('med' in pn));
});

test('PANO: silinen devrenin ağ ayarı, aynı numarayı alan yeni devreye kalmaz; geri alınabilir', async () => {
  const pn = { ...newPanel(), name: 'P1', circuits: [c('1', 'Röntgen'), c('2', 'Isıtıcı')] }, H = setup([pn]);
  H.modelDoc.net = normalizeNet({ switches: { 'B:P1/1': { normal: 'open' }, 'B:P1/2': { poles: 4 } } });
  const f = await openDialog(H, () => panelDialog());
  f.querySelectorAll('button').find((b) => b.textContent === '×').fire('click'); await settle();
  assert.deepEqual(pn.circuits.map((x) => x.no), ['2']); assert.deepEqual(Object.keys(H.modelDoc.net.switches), ['B:P1/2']);
  f.querySelectorAll('button').find((b) => b.textContent.startsWith('+') && b.textContent.includes('Devre')).fire('click'); await settle();
  assert.equal(pn.circuits.at(-1).no, '1'); assert.equal(H.modelDoc.net.switches['B:P1/1'], undefined);
  H.modelDoc.undo(); assert.equal(H.modelDoc.net.switches['B:P1/1'].normal, 'open');
});
