// TCC penceresine panodan kopyalanan cihaz panodaki ayardan ayrılınca bu pencerede ve seçicilik sonucunun yanında söylenir; panoya yazılmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, settle } from './_diyalog.js';
import { newPanel } from '../src/panel.js';
import { openWindow, panelDrift, takePanelDevice, renderCalc } from '../src/ext/tccview.js';
import { renamePanel } from '../src/panelkeys.js';
import { applySetting, toOpenJson, fromOpenJson, normalizeTccDevice } from '../src/tcc/devices.js';

const si = globalThis.setInterval;
globalThis.setInterval = (...a) => { const q = si(...a); q.unref?.(); return q; };
const kur = () => { const p = Object.assign(newPanel(), { name: 'DP-1', Ik3: 8, Icn: 25, mainKind: 'MCCB', mainIn: 40, mainIi: 400, feeder: { cable: 'NYY 5x16', L: 10, S: 16, mat: 'Cu' }, circuits: [{ no: '9', desc: 'Klima', kind: 'diger', phase: 'L1', P: 2, cos: 0.9, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'C', In: 16 }] }); return { p, host: setup([p]) }; };
const btn = (b, s) => b.querySelectorAll('button').find((x) => x.textContent === s);

test('burada ya da panoda değişen kopya söylenir, "Panodaki değeri al" panodaki ayarı getirir; pano değişmez', async () => {
  const { p, host } = kur(), box = await openDialog(host, openWindow), st = host.project().ext.tcc;
  btn(box, 'Ana şalteri ekle').fire('click'); btn(box, 'Devreyi ekle').fire('click'); await settle();
  assert.deepEqual(st.devices.map((d) => d.panelRef), ['M:DP-1', 'C:DP-1/9']);
  assert.equal(panelDrift(st).length, 0); assert.doesNotMatch(box.textContent, /panodaki ayardan farklı/);
  const once = JSON.stringify(p);
  applySetting(st.devices[0], 'Ii', 6); // TCC penceresinde Ii 10 → 6
  const box2 = await openDialog(host, openWindow);
  assert.equal(box2.querySelectorAll('[data-pano-fark]').length, 1); assert.equal(box2.querySelectorAll('[data-fark="pano"]').length, 1, 'sonucun yanında');
  assert.match(renderCalc().textContent, /panodaki ayardan farklı/, 'Hesap sekmesi');
  btn(box2, 'Panodaki değeri al').fire('click'); await settle();
  assert.equal(st.devices[0].device.settings.Ii, 10); assert.equal(box2.querySelectorAll('[data-pano-fark]').length, 0); assert.equal(JSON.stringify(p), once);
  // panoda sonradan değişti
  p.circuits[0].curve = 'D';
  const q = panelDrift(st); assert.equal(q.length, 1); assert.match(q[0].text, /burada C16.*panoda D16/);
  const id = st.devices[1].id; assert.ok(takePanelDevice(st, id));
  assert.deepEqual([st.devices[1].id, st.devices[1].device.curve, st.devices[1].name], [id, 'D', 'DP-1 / 9 D16']); assert.equal(panelDrift(st).length, 0);
});

test('bağ pano adıyla birlikte taşınır; kaynağı silinen kopya da söylenir; JSON dışa aktarımı bağ taşımaz', async () => {
  const { p, host } = kur(), box = await openDialog(host, openWindow), P = host.project(), st = P.ext.tcc;
  btn(box, 'Devreyi ekle').fire('click'); await settle();
  renamePanel({ project: () => P, doc: host.modelDoc, pn: p, to: 'ADP' });
  assert.equal(P.ext.tcc.devices[0].panelRef, 'C:ADP/9'); assert.equal(panelDrift(P.ext.tcc).length, 0);
  assert.equal(normalizeTccDevice({ ...st.devices[0], schema: '' }).panelRef, 'C:ADP/9');
  assert.equal(fromOpenJson(toOpenJson(st.devices[0])).devices[0].panelRef, undefined);
  p.circuits = []; const q = panelDrift(P.ext.tcc);
  assert.equal(q[0].now, null); assert.match(q[0].text, /bulunamıyor/); assert.equal(takePanelDevice(st, q[0].dev.id), false);
});
