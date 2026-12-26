// AGGORUNUM tek hat paftası: trafo gücü, şebeke ya da kablo değişince paftadaki eski değer bildirilir; paralel kablo sayısı bir kez yazılır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { dxfRoundtrip } from './_senaryo-denetim.js';
import { setHost, getHost } from '../src/ext-api.js';
import { newPanel } from '../src/panel.js';
import { normalizeNet } from '../src/net/model.js';
import { commitNet } from '../src/ext/netmodel.js';
import { generateViews, stalePages } from '../src/ext/agtasarim.js';
import { evaluate } from '../src/rules.js';

const dev = (no, P, n) => ({ no, desc: `Üretim ${no}`, kind: 'diger', phase: '3F', P, cos: 0.9, L: 20, cable: n > 1 ? `${n}x(NYY 4x240)` : 'NYY 4x240', n, S: 240, curve: 'C', In: 0, rcd: false });
function ortam() {
  const c = cizim(), P = { cur: 0, ext: {}, source: { SkQ: 500, Sr: 1600, uk: 6, Pk: 14, Ur: 400, c: 1.1 }, list: [{ ...newPanel(), name: 'ADP', supply: 'trafo', ks: 1, Icn: 100, feeder: { cable: '6x(4x240)', n: 6, L: 10, S: 240, Spe: 240, mat: 'Cu' }, circuits: [dev('1', 300, 2), dev('2', 100, 1)] }] };
  setHost({ ...getHost(), modelDoc: c.doc, doc: c.doc, project: () => P, saveProject() {} });
  commitNet(normalizeNet({ system: 'TN-S', sources: [{ id: 'TR2', kind: 'mvtrafo', name: 'TR2', bus: 'ADP', role: 'normal', params: { Ur: 400, SkQmax: 500, Sr: 1600, uk: 6, Pk: 14 } }] }), 'kaynak');
  return { c, P, yaz: (doc = c.doc) => doc.order.map((id) => doc.items.get(id).e).filter((e) => e.type === 'TEXT').map((e) => e.text), kod: () => evaluate({ doc: c.doc, project: P }).findings.filter((f) => f.code === 'NET.PAFTA') };
}

test('paftadaki eski değer bildirilir; yenilenince, geri alınınca susar', async () => {
  const O = ortam(), ciz = () => assert.equal(generateViews({ views: ['device', 'sc'], all: true }, { apply: true }).ok, true);
  assert.deepEqual(O.kod(), [], 'pafta yokken');
  ciz(); assert.deepEqual(stalePages(), []);
  assert.ok(O.yaz().includes('2×NYY 4x240 20 m'), O.yaz().filter((s) => /4x240/.test(s)).join(' | ')); assert.ok(O.yaz().includes('NYY 4x240 20 m'));
  for (const [ad, yap, geri] of [
    ['trafo 2000 kVA', () => { O.P.source.Sr = 2000; }, () => { O.P.source.Sr = 1600; }],
    ['S"kQ yarılandı', () => { O.P.source.SkQ = 250; }, () => { O.P.source.SkQ = 500; }],
    ['kablo boyu', () => { O.P.list[0].circuits[1].L = 45; }, () => { O.P.list[0].circuits[1].L = 20; }],
    ['yeni devre', () => { O.P.list[0].circuits.push(dev('3', 10, 1)); }, () => { O.P.list[0].circuits.pop(); }],
  ]) { yap(); assert.equal(O.kod().length, 1, ad); assert.equal(O.kod()[0].severity, 'warning'); geri(); assert.deepEqual(O.kod(), [], `${ad} geri`); }
  const n = O.c.doc.net; commitNet(normalizeNet({ ...n, sources: [] }), 'TR2 kalktı'); assert.equal(O.kod().length, 1); O.c.go('U'); assert.deepEqual(O.kod(), []);
  O.P.source.Sr = 2000; ciz(); assert.deepEqual(O.kod(), []); assert.ok(O.yaz().some((s) => /2\.000 kVA/.test(s)));
  // DXF'ten geri açılan paftada da bulunur
  const back = await dxfRoundtrip(O.c.doc); assert.deepEqual(stalePages(back), []); O.P.source.Sr = 1000; assert.equal(stalePages(back).length, 1);
});
