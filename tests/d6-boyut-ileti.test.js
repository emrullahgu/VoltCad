// BOYUTLANDIR iletisi değişen cihazı yazar; girilmemiş PE kesitini "2,5/—" diye göstermez
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, registry, settle } from './_diyalog.js';
import { changeText } from '../src/ext/dimension.js';
import { newPanel } from '../src/panel.js';

const pano = (c) => ({ ...newPanel(), name: 'TP-1', method: 'C', Ze: 0.05, Ik3: 6, Icn: 10, supply: 'trafo', feeder: { cable: 'NYY 5x120', L: 20, S: 120, mat: 'Cu' }, circuits: [{ no: '1', desc: 'Yük', kind: 'diger', phase: '3F', P: 20, cos: 0.9, L: 30, curve: 'C', rcd: false, ...c }] });
async function uygula(c) {
  const H = setup([pano(c)]), said = []; H.toast = (m) => said.push(m);
  H.project().ext = { dimension: { dim: { sizeDevice: true } } };
  await openDialog(H, () => { registry.actions.dimdialog(); });
  const b = H.open.querySelectorAll('button').find((x) => x.textContent === 'Uygula'); b.onclick?.() ?? b.fire('click'); await settle();
  return [said.at(-1), H.project().list[0].circuits[0]];
}

test('kesit ve cihaz birlikte, yalnız cihaz ve yalnız kesit değişince ileti', async () => {
  // Ib = 20 kW / (√3 · 400 V · 0,9) = 32,1 A → In 40 A
  let [m, c] = await uygula({ cable: 'NYY 5x2.5', S: 2.5, In: 16 });
  assert.equal(c.In, 40); assert.match(m, new RegExp(`TP-1/1 2,5→${String(c.S).replace('.', ',')}, In 16→40 A`)); assert.doesNotMatch(m, /—/);
  [m, c] = await uygula({ cable: 'NYY 5x16', S: 16, In: 16 });
  assert.equal(c.S, 16); assert.match(m, /TP-1\/1 In 16→40 A/);
  [m, c] = await uygula({ cable: 'NYY 5x2.5', S: 2.5, In: 40 });
  assert.equal(c.In, 40); assert.match(m, /TP-1\/1 2,5→/); assert.doesNotMatch(m, /In |—/);
  assert.equal(changeText({ pano: 'P', no: 2, from: { S: 35, n: 1, Spe: 16 }, to: { S: 50, n: 1, Spe: 25 } }), 'P/2 35/16→50/25', 'girilmiş PE yazılır');
});
