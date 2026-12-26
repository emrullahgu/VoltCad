// rc.6 birleştirmesi: iki kolun aynı yere koyduğu kurallar birlikte çalışır. Beklenen değerler el hesabıdır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject, setPanelNet, setPanelSc } from '../src/panel.js';
import { icnStatus } from '../src/rules/panel-level.js';
import { normalizeNet } from '../src/net/model.js';
import { CadDocument } from '../src/document.js';
import { syncPanel, drawingSnap } from '../src/electrical.js';
import { freezeContract, mergeContract } from '../src/progress/contract.js';
import { computeAll, normalizeProgress, defaultProgress, progressCsv } from '../src/progress/model.js';

const SRC = { SkQ: 500, Sr: 400, uk: 4, Pk: 4.6, Ur: 400, c: 1.1 };
const pano = (o) => Object.assign(newPanel(), { name: 'ADP', Icn: 50, mainIn: 63, supply: 'trafo', feeder: { cable: 'NYY 4x120', L: 10, S: 120, mat: 'Cu' },
  circuits: [{ no: '1', desc: 'D', kind: 'diger', phase: '3F', P: 5, cos: 0.9, L: 20, cable: 'NYY 4x16', S: 16, curve: 'C', In: 32, rcd: true, rcdIdn: 30 }] }, o);
const NET = normalizeNet({ system: 'TN-S', sources: [{ id: 'G2', kind: 'grid', name: 'G2', bus: 'ADP', role: 'normal', params: { Un: 400, SkQmax: null } }] });
const agla = (p, sc) => { const off = [setPanelNet(() => NET), setPanelSc(sc)], warn = console.warn; console.warn = () => {}; try { return computeProject([p], SRC).get('ADP'); } finally { console.warn = warn; off.reverse().forEach((f) => f()); } };
const ag = (o) => () => new Map([['ADP', { Ik3max: 245000, ipmax: 5e5, Ik1min: 5000, unk: true, srcOk: new Set(), mode: 'Normal', conv: null, ...o }]]);

test('elle girilen Ik3 + verisi eksik ikinci kaynak: ne kesin uygunsuz ne uygun; Icn girilen değere yetmiyorsa kesin uygunsuz', () => {
  for (const sc of [ag({}), ag({ Ik3max: 90000 }), () => { throw new Error('deneme'); }]) {
    const p = pano({ Ik3: 20 }), r = agla(p, sc);
    assert.equal(icnStatus(p, r).ok, null); assert.equal(r.ik3Mode, undefined, 'üst sınır işletme modunun sonucu gibi yazılmaz');
    const q = pano({ Ik3: 20, Icn: 15 }); assert.equal(icnStatus(q, agla(q, sc)).ok, false);
  }
  // üst sınır bile Icn'in altında: uygun
  const p = pano({ Ik3: 20 }); assert.equal(icnStatus(p, agla(p, ag({ Ik3max: 40000 }))).ok, true);
});

test('ek kaynak yalnız evirici: katkısı girilen Ik3\'e eklenir (20 + 1,5 = 21,5 kA)', () => {
  const p = pano({ Ik3: 20, Icn: 21 }), r = agla(p, ag({ conv: 1500 }));
  assert.equal(r.Ik3, 21.5); assert.equal(icnStatus(p, r).ok, false);
});

test('hesaplanan Ik3: ağdaki en elverişsiz mod kullanılır ve adı yazılır; üst sınırda proje kaynağı Icn\'i aşıyorsa mod adı yazılmaz', () => {
  const p = pano({ Icn: 50 }), r = agla(p, ag({ Ik3max: 64000, unk: false, mode: 'Kuplaj kapalı' }));
  assert.equal(r.Ik3, 64); assert.equal(r.ik3Mode, 'Kuplaj kapalı'); assert.equal(icnStatus(p, r).ok, false);
  const q = pano({ Icn: 6 }), s = agla(q, ag({}));
  assert.equal(icnStatus(q, s).ok, false); assert.equal(s.ik3Mode, undefined); assert.ok(s.Ik3 > 6 && s.Ik3 < 20, `${s.Ik3}`);
});

test('birimsiz çizimde hazır okunmuş çizim tarafıyla da (snap) güzergâh boyu cetvele yazılmaz', () => {
  for (const [units, L] of [[0, 25], [6, 60]]) {
    const doc = new CadDocument(); doc.units = units; doc.addLayer('E-LINYE');
    doc.addEntities('g', [{ type: 'LWPOLYLINE', layer: 'E-LINYE', colorIndex: 256, isVisible: true, flag: 0, _circuit: 'ADP/1', vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 60, y: 0, bulge: 0 }] }]);
    const p = pano({}); p.circuits[0].L = 25;
    const snap = drawingSnap(doc, ['ADP']); snap.circuits.set('ADP/1', { pano: 'ADP', devre: '1', cats: new Set(), keys: new Set(), types: new Map(), W: 5000, ids: [] });
    const r = syncPanel(p, doc, units === 6 ? 1 : 0.001, { snap });
    assert.equal(p.circuits[0].L, L); assert.equal(r.changes.some((x) => /birimi belirtilmemiş/.test(x)), units === 0);
  }
});

test('hak ediş: 6 haneli ölçüm birim büyüyünce de korunur (1234,567891 m = 1,234567891 km), CSV aynı haneyi yazar', () => {
  const dondur = (price, pu, k) => freezeContract({ currency: 'TRY', lines: [{ key: 'K|NYM', cat: 'K', item: 'NYM', unit: 'm', qty: 1500, qtyGross: 1500, status: 'ok', poz: '35', pozDesc: 'NYM', priceUnit: pu, unitPrice: price, rate: 1, factor: k, wastePct: 0, currency: 'TRY' }] }).contract;
  const c = dondur(4000, 'm', 1), id = c.items[0].id;
  let st = normalizeProgress({ ...defaultProgress(), contract: c, periods: [{ id: 'd1', no: 1, cum: { [id]: 1234.567891 } }, { id: 'd2', no: 2, lines: [] }] });
  const oku = () => computeAll(st).q.map((x) => [x.work.now, x.work.cum]);
  assert.deepEqual(oku(), [[4938271.56, 4938271.56], [0, 4938271.56]]); // 1234,567891 × 4000
  st.contract = mergeContract(st.contract, dondur(4e6, 'km', 0.001), new Set([id]), st.periods); st = normalizeProgress(JSON.parse(JSON.stringify(st)));
  assert.equal(st.contract.items[0].qd, 9); assert.deepEqual(oku(), [[4938271.56, 4938271.56], [0, 4938271.56]]);
  assert.match(progressCsv(st, computeAll(st), 0), /1,234567891/);
  st.contract = mergeContract(st.contract, dondur(4000, 'm', 1), new Set([id]), st.periods); st = normalizeProgress(st);
  assert.equal(st.contract.items[0].qd, undefined); assert.deepEqual(oku(), [[4938271.56, 4938271.56], [0, 4938271.56]]);
});
