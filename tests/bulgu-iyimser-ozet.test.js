// Denetlenecek bir şey yokken "hepsi uygun" özeti yazılmaz
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, El, bekle } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newPanel, computeProject } from '../src/panel.js';
import { buildNetModel } from '../src/net/model.js';
import { runMotorStart } from '../src/net/motorstart.js';
import '../src/ext/atex.js';
El.prototype.showModal ||= () => {};

test('EXLISTE: bölge var, ekipman yok → "tümü uygun" değil', async () => {
  const doc = new CadDocument(), H = kur({ doc });
  doc.addEntities('b', [{ type: 'LWPOLYLINE', layer: 'EX-BOLGE-1', flag: 1, vertices: [[0, 0], [9, 0], [9, 9], [0, 9]].map(([x, y]) => ({ x, y })) }]);
  H.app.inLayout = false; registry.actions[registry.commands.EXLISTE](H.editor, H.app); await bekle();
  const s = H.form.textContent; assert.match(s, /1 bölge, 0 ekipman/); assert.doesNotMatch(s, /tümü uygun/); assert.match(s, /denetlenecek ekipman yok/);
});

test('sıralı kalkış: adımlardaki motorların hiçbiri modelde yoksa sonuç "uygun" değil', () => {
  const p = { list: [{ ...newPanel(), name: 'AP', supply: 'trafo', feeder: { L: 10, S: 95, cable: 'NYY', mat: 'Cu' }, circuits: [{ no: '1', desc: 'Motor', kind: 'motor', phase: '3F', P: 5, cos: 0.85, eta: 0.9, kst: 6, L: 15, S: 6, cable: 'NYY', In: 20, curve: 'D' }] }], source: { kind: 'trafo', Sr: 400, uk: 4, Pk: 4.6, SkQ: 250 } };
  const kos = (motors) => runMotorStart({ M: buildNetModel({ project: p, net: null }), panelRes: computeProject(p.list, p.source), settings: { sequence: { on: true, steps: [{ t: 0, motors }] } } }).sequence;
  assert.equal(kos(['AP/1']).ok, true); assert.equal(kos(['AP/9']).ok, null);
});
