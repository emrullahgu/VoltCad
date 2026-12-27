// d6 birleştirmesinin denetimi: ağdaki ikinci kaynakla ilgili sınır durumları. Beklenen değerler el bağıntısıyladır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject, panelStatus, setPanelNet, setPanelSc } from '../src/panel.js';
import { icnStatus } from '../src/rules/panel-level.js';
import { normalizeNet, buildNetModel } from '../src/net/model.js';
import { suggestModes } from '../src/net/opmodes.js';
import { panelNetSc } from '../src/net/shortcircuit.js';
import { renameNet } from '../src/panelkeys.js';
import { freezeContract, mergeContract } from '../src/progress/contract.js';
import { computeAll, normalizeProgress, defaultProgress, setLocked } from '../src/progress/model.js';
import { CadDocument } from '../src/document.js';
import { routeLengths } from '../src/electrical.js';

const SRC = { SkQ: 500, Sr: 400, uk: 4, Pk: 4.6, Ur: 400, c: 1.1 };
const row = (o) => ({ no: '1', desc: 'D', kind: 'diger', phase: '3F', P: 5, cos: 0.9, L: 20, cable: 'NYY 4x16', S: 16, curve: 'C', In: 32, ...o });
const pano = (o, ...circuits) => Object.assign(newPanel(), { name: 'ADP', Icn: 50, mainIn: 63, supply: 'trafo', circuits, feeder: { cable: 'NYY 4x120', L: 10, S: 120, mat: 'Cu' } }, o);
const agla = (list, net, sc = (l, s) => panelNetSc(l, s, net)) => {
  const off = [setPanelNet(() => net), setPanelSc(sc)];
  try { return computeProject(list, SRC); } finally { off.reverse().forEach((f) => f()); }
};
const tr2 = (Sr, role) => normalizeNet({ system: 'TN-S', sources: [{ id: 'TR2', kind: 'mvtrafo', name: 'TR2', bus: 'ADP', role, params: { Ur: 400, SkQmax: 500, SkQmin: 500, Sr, uk: 4, Pk: (4.6 * Sr) / 400 } }] });
/** Dyn trafonun faz-PE döngüsü [Ω]: |2·(ZQ + ZT) + ZT| / 3 = |ZT + 2/3·ZQ| */
const elZ = (Sr) => { const s = Sr * 1000, Z = (0.04 * 400 ** 2) / s, R = (4600 * (Sr / 400) * 400 ** 2) / s ** 2, X = Math.sqrt(Z * Z - R * R), q = (1.1 * 400 ** 2) / 500e6; return Math.hypot(R + (2 / 3) * 0.1 * 0.995 * q, X + (2 / 3) * 0.995 * q); };

test('yedek trafonun döngüsü proje kaynağından %5\'ten az büyükse de otomatik kesme onunla denetlenir', () => {
  const kesme = (Sr, L, o = {}) => {
    const p = pano(o, row({ L, S: 16 })), n0 = tr2(Sr, 'backup'), net = Sr ? { ...n0, modes: suggestModes(buildNetModel({ project: { list: [p], source: SRC }, net: n0 })) } : null;
    const r = agla([p], net).get('ADP'); return { r, x: r.rows[0], net, p };
  };
  // proje trafosu 10 m kabloyla, yedek trafo doğrudan baraya bağlı: yedeğin döngüsü %1–5 büyük olacak güç
  const Z1 = kesme(0, 20).r.Ze; let Sr = 400; while (elZ(Sr) < 1.03 * Z1) Sr -= 1;
  const a = kesme(Sr, 20), Zn = (0.9 * 230) / panelNetSc([a.p], SRC, a.net).get('ADP').Ik1min;
  assert.ok(Math.abs(Zn / elZ(Sr) - 1) < 0.02, `ağ ${Zn} / el ${elZ(Sr)}`); assert.ok(Zn > 1.005 * Z1 && Zn < 1.05 * Z1, `${Zn / Z1}`);
  // Zs·Ia = 230 V sınırı: proje kaynağıyla sağlanan, yedekle sağlanmayan boy (R = 1,2·2·L/(56·S))
  const hat = (L) => kesme(0, L).x.loop.Zs - Z1, Ia = 320;
  let L = 20; while ((Z1 + hat(L)) * Ia < 229.9) L += 0.05;
  assert.ok((Z1 + hat(L)) * Ia <= 230.1 && (Zn + hat(L)) * Ia > 230);
  for (const o of [{}, { Ze: Z1 }]) { // hesaplanan ve elle girilen Ze
    const b = kesme(Sr, L - 0.1, o); assert.equal(kesme(0, L - 0.1, o).x.loop.ok, true, 'yalnız proje kaynağı: sağlanır');
    assert.ok(Math.abs(b.x.loop.Zs - (Zn + hat(L - 0.1))) < 2e-4 * b.x.loop.Zs, `${b.x.loop.Zs}`); assert.equal(b.x.loop.ok, false);
    assert.equal(b.r.zeNet ?? null, null, 'uyuşmazlık uyarısı %5 eşiğinde kalır');
  }
});

test('verisi eksik ikinci kaynak: proje kaynağının akımı bile Icn\'i aşıyorsa sonuç kesin uygunsuzdur', () => {
  const net = normalizeNet({ system: 'TN-S', sources: [{ id: 'G2', kind: 'grid', name: 'G2', bus: 'ADP', role: 'normal', params: { Un: 400, SkQmax: null } }] });
  const alt = (L) => pano({ name: 'TP', parent: 'ADP', Icn: 6, feeder: { cable: 'NYY 4x70', L, S: 70, mat: 'Cu' } }, row({}));
  for (const L of [2, 10]) {
    const p = alt(L), list = [pano({}, row({})), p]; p.Icn = +(0.95 * agla(list, null).get('TP').Ik3).toFixed(2);
    const tek = agla(list, null).get('TP'), r = agla(list, net).get('TP');
    assert.ok(tek.IkLow / 1000 < p.Icn && p.Icn < tek.Ik3, `${tek.IkLow} ${p.Icn} ${tek.Ik3}`); assert.equal(icnStatus(p, tek).ok, false);
    assert.equal(icnStatus(p, r).ok, false, `L = ${L} m, Ik3 = ${r.Ik3}`);
  }
});

test('ağ kısa devre hesabı yapılamazsa kesme kapasitesi yalnız proje kaynağıyla "uygun" sayılmaz', () => {
  const p = pano({}, row({ rcd: true, rcdIdn: 30 })), net = tr2(400, 'normal'), warn = console.warn; console.warn = () => {};
  try {
    const r = agla([p], net, () => { throw new Error('deneme'); }).get('ADP');
    assert.equal(icnStatus(p, r).ok, null); assert.equal(panelStatus(p, r).status, 'unchecked');
  } finally { console.warn = warn; }
});

test('pano adına ok işareti eklenince ağdaki şalter başvurusu bir kez çevrilir', () => {
  const net = { modes: [{ sw: { 'M:ADP': 'open', 'B:ADP/1': 'open', 'B:ADP/→TP': 'open' } }], sources: [{ bus: 'ADP' }] };
  const n = renameNet(net, 'ADP', '→ADP', ['ADP', 'TP']);
  assert.deepEqual(Object.keys(n.modes[0].sw).sort(), ['B:→ADP/1', 'B:→ADP/→TP', 'M:→ADP'].sort()); assert.equal(n.sources[0].bus, '→ADP');
  assert.deepEqual(renameNet(n, '→ADP', 'ADP', ['→ADP', 'TP']), net);
});

test('"D1" değişirken "D1/2" adlı pano varsa D1\'in 2 numaralı devresinin şalteri de çevrilir', () => {
  const net = { switches: { 'B:D1/2': { state: 'open' }, 'B:D1/2/1': { state: 'open' }, 'M:D1/2': { state: 'closed' } } };
  assert.deepEqual(Object.keys(renameNet(net, 'D1', 'DP', ['D1', 'D1/2']).switches).sort(), ['B:D1/2/1', 'B:DP/2', 'M:D1/2']);
  assert.deepEqual(Object.keys(renameNet(net, 'D1/2', 'X', ['D1', 'D1/2']).switches).sort(), ['B:D1/2', 'B:X/1', 'M:X']);
});

test('DXF R12: güzergâhın etiketsiz kolu da devrenin boyuna girer; iki devreye değen ya da panodan ayrıca çıkan kol girmez', async () => {
  const { createEnv, openDocument, SAVERS } = await import('./roundtrip/harness.js'), env = await createEnv();
  const doc = new CadDocument(), pl = (pts, c) => ({ type: 'LWPOLYLINE', layer: 'E-LINYE', colorIndex: 256, isVisible: true, flag: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), ...(c ? { _circuit: c } : {}) });
  const tx = (s, x, y) => ({ type: 'TEXT', layer: 'E-LINYE', colorIndex: 256, isVisible: true, text: s, startPoint: { x, y }, textHeight: 100, rotation: 0, _circuitLabel: s.split('  ')[0] });
  doc.addLayer('E-LINYE');
  doc.addEntities('g', [
    pl([[0, 0], [10000, 0]], 'D/1'), tx('D/1  NYM 3x2,5', 5000, 40), pl([[4000, 0], [4000, 3000]], 'D/1'), pl([[4000, 3000], [6000, 3000]], 'D/1'), // 10 + 3 + 2 m
    pl([[0, 6000], [8000, 6000]], 'D/2'), tx('D/2  NYM 3x2,5', 5000, 6040), // 8 m
    pl([[9000, 0], [9000, 6000], [8000, 6000]]), pl([[0, 0], [0, -5000]]), // iki devreye değen çizgi; panodan çıkan etiketsiz ayrı hat
  ]);
  const boy = (d) => Object.fromEntries([...routeLengths(d, ['D'])].map(([k, v]) => [k, Math.round(v)]));
  assert.deepEqual(boy(doc), { 'D/1': 15000, 'D/2': 8000 });
  const d = openDocument(env, 'x.dxf', await SAVERS.find((s) => s.id === 'dxf-r12').save({ env, doc })).doc;
  assert.ok(d.order.every((id) => !d.items.get(id).e._circuit)); assert.deepEqual(boy(d), { 'D/1': 15000, 'D/2': 8000 });
});

test('poz birimi büyüyünce (m → 100 m, km) ölçüm yuvarlanmaz: miktarsız dönemde tutar doğmaz', () => {
  const satir = (qty, price, pu, k) => ({ key: 'K|NYM', cat: 'K', item: 'NYM', unit: 'm', qty, qtyGross: qty, status: 'ok', poz: '35.140', pozDesc: 'NYM', priceUnit: pu, unitPrice: price, rate: 1, factor: k, wastePct: 0, currency: 'TRY' });
  const dondur = (...a) => freezeContract({ currency: 'TRY', lines: [satir(...a)] }).contract;
  for (const [pu, k] of [['100 m', 0.01], ['km', 0.001]]) for (const onay of [true, false]) {
    const c = dondur(1500, 40, 'm', 1), id = c.items[0].id;
    let st = normalizeProgress({ ...defaultProgress(), contract: c, periods: [{ id: 'd1', no: 1, cum: { [id]: 1234.567 } }, { id: 'd2', no: 2, lines: [] }, { id: 'd3', no: 3, lines: [{ id: 's', itemId: id, expr: '10' }] }] });
    if (onay) setLocked(st, st.periods[0], true);
    const oku = () => computeAll(st).q.map((x) => [x.work.now, x.work.cum]);
    const once = oku(); assert.deepEqual(once[0], [49382.68, 49382.68]); assert.deepEqual(once[1], [0, 49382.68]); assert.deepEqual(once[2], [400, 49782.68]); // 1244,567 m × 40
    st.contract = mergeContract(st.contract, dondur(1500, 40 / k, pu, k), new Set([id]), st.periods); st = normalizeProgress(JSON.parse(JSON.stringify(st)));
    assert.equal(st.contract.items[0].unit, pu); assert.deepEqual(oku(), once, `${pu} onay ${onay}`);
    st.contract = mergeContract(st.contract, dondur(1500, 40, 'm', 1), new Set([id]), st.periods); st = normalizeProgress(st);
    assert.deepEqual(oku(), once, `${pu} → m`);
  }
});
