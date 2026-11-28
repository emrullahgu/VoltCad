// AUTODEVRE / TESISATDENETIM — gözden geçirme sırasında eklenen uç durum testleri (elle doğrulanabilir sayılar)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock, ensureDynamicSymbol } from '../src/symbols.js';
import { ensureAttdefs, setAttr, getAttr, syncPanel, polyLength, routeLengths, LINYE_LAYER } from '../src/electrical.js';
import { newPanel } from '../src/panel.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import {
  parseCircuitNo, circuitNumbers, routeEntities, planCircuits, circuitRoute, loadItems, autoCircuitChanges, applyCircuitKinds,
  unsyncedCircuits, auditInstallation, circuitCable, MAX_CIRCUIT_NO,
} from '../src/autocircuit.js';

let nid = 7e8;
const newId = () => ++nid;
const ins = (name, x, y, extra = {}) => ({ type: 'INSERT', layer: 'E-PRIZ', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 300, yScale: 300, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1, ...extra });
const PRIZ = 'VC_PRIZ_TOPRAKLI', LAMBA = 'VC_SPOT';
const item = (id, x, y, cat = 'priz', W = 300) => ({ id, cat, key: cat, label: cat, pt: [x, y], n: 1, unitW: W, W });
const deg = (r) => (r * 180) / Math.PI;
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;

test('devre numarası: çok büyük başlangıç numarası reddedilir (kayan noktada k++ ilerlemez, numara tekrar ederdi)', () => {
  assert.equal(parseCircuitNo('99999999999999999999'), null);
  assert.equal(parseCircuitNo('L10000000000'), null);
  assert.deepEqual(parseCircuitNo(String(MAX_CIRCUIT_NO)), { prefix: '', n: 1e9, width: 10 });
  assert.throws(() => circuitNumbers('99999999999999999999', 3), /aşmayan/);
  assert.deepEqual(circuitNumbers('999999999', 2), ['999999999', '1000000000']);
});

test('etiket: sıfır boylu parçaya konmaz (pano noktası ilk sembolle çakışık)', () => {
  // 'X/1' 3 karakter × 0,8 × 100 = 240 genişlik; uzun parçanın ¼, ½, ¾ adayları kaçınma kutusuna biner,
  // eski kodda sıfır boylu ilk parçanın (0, 40) adayı seçilirdi; şimdi yedek konum: en uzun parçanın ortası (500, 40)
  const [, t] = routeEntities('X/1', [[0, 0], [0, 0], [1000, 0]], { textHeight: 100, avoid: [[200, 0, 1000, 200]] });
  assert.deepEqual([t.startPoint.x, t.startPoint.y, t.rotation], [500, 40, 0]);
});

test('KKS (UCS) döndürülmüşse dik açılı güzergâh KKS eksenlerine paraleldir, sembol noktası korunur', () => {
  const a = Math.PI / 6; // 30°
  const r = (p) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
  const P = r([3000, 1000]); // KKS'de (3000, 1000)
  const rp = circuitRoute([0, 0], [item('p', P[0], P[1])], true, a);
  assert.equal(rp.length, 3);
  assert.deepEqual(rp[2], P, 'sembol noktası özgün koordinatıyla');
  // köşe KKS'de (3000, 0) → DKS (3000·cos30°, 3000·sin30°) = (2598,08; 1500)
  assert.ok(near(rp[1][0], 3000 * Math.cos(a), 1e-6) && near(rp[1][1], 1500, 1e-6));
  assert.ok(near(polyLength(rp), 4000, 1e-6), 'boy KKS\'de |dx|+|dy| = 3000 + 1000');
  assert.ok(near(deg(Math.atan2(rp[1][1], rp[1][0])), 30, 1e-9) && near(deg(Math.atan2(rp[2][1] - rp[1][1], rp[2][0] - rp[1][0])), 120, 1e-9));
  // açı 0: DKS eksenleri (DEVRE komutu ile aynı)
  assert.deepEqual(circuitRoute([0, 0], [item('p', 1000, 2000)], true, 0), [[0, 0], [1000, 0], [1000, 2000]]);
  // doğrudan güzergâhta açı etkisiz
  assert.deepEqual(circuitRoute([0, 0], [item('p', 1000, 2000)], false, a), [[0, 0], [1000, 2000]]);
});

test('KKS açısı gruplama sırasını da belirler (|dx|+|dy| KKS eksenlerinde)', () => {
  const a = Math.PI / 6;
  const r = (p) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
  const A = r([3000, 0]), B = r([2000, 2000]); // KKS uzaklığı A 3000, B 4000; DKS'de A (2598; 1500) → 4098, B (732; 2732) → 3464
  const items = [item('A', ...A), item('B', ...B)];
  const lim = { limits: { priz: { maxCount: 1 } } };
  assert.deepEqual(planCircuits(items, [0, 0], { ...lim, angle: a }).map((c) => c.ids[0]), ['A', 'B']);
  assert.deepEqual(planCircuits(items, [0, 0], { ...lim, angle: 0 }).map((c) => c.ids[0]), ['B', 'A']);
  // doğrudan ölçüde açı etkisiz: √ — A 3000, B 2000·√2 = 2828 → önce B
  assert.deepEqual(planCircuits(items, [0, 0], { ...lim, angle: a, ortho: false }).map((c) => c.ids[0]), ['B', 'A']);
});

test('cetvel faz türü: dolu numarası kullanılan satırda tek fazlı / trifaze uyuşmazlığı düzeltilir', () => {
  const pn = newPanel();
  pn.circuits = [
    { no: '4', phase: '3F', P: 5.5, cable: 'NYY 4x4', S: 4 },
    { no: '5', phase: 'L2', P: 1, cable: 'NYM 3x2,5', S: 2.5 },
    { no: '6', phase: 'L1', P: 3, cable: 'NYM 3x2,5', S: 2.5 },
    { no: '7', phase: 'L3', P: 0.6, cable: 'NYM 3x2,5', S: 2.5 },
  ];
  const plan = [{ cat: 'priz', no: '4' }, { cat: 'priz3f', no: '5' }, { cat: 'priz3f', no: '6' }, { cat: 'priz', no: '7' }];
  const fixed = applyCircuitKinds(pn, plan, ['6']);
  assert.deepEqual(fixed, [{ no: '4', from: '3F', to: 'L1' }, { no: '5', from: 'L2', to: '3F' }]);
  assert.deepEqual(pn.circuits.map((c) => [c.no, c.phase, c.cable]), [['4', 'L1', 'NYY 3x4'], ['5', '3F', 'NYM 5x2,5'], ['6', '3F', 'NYM 5x2,5'], ['7', 'L3', 'NYM 3x2,5']]);
  // etiket kablosu (çizim, cetvel güncellenmeden önce) düzeltilmiş satırla aynı
  assert.equal(circuitCable({ no: '4', phase: '3F', cable: 'NYY 4x4', S: 4 }, 'priz'), 'NYY 3x4');
  assert.equal(circuitCable({ no: '5', phase: 'L2', cable: 'NYM 3x2,5', S: 2.5 }, 'priz3f'), 'NYM 5x2,5');
  assert.equal(circuitCable({ no: '7', phase: 'L3', cable: 'NYM 3x4', S: 4 }, 'priz'), 'NYM 3x4');
  assert.equal(circuitCable(null, 'aydinlatma'), 'NYM 3x1,5');
});

test('dolu numara: çizilen etiket, faz türü düzeltilen cetvel satırının kablosunu yazar', () => {
  const doc = new CadDocument();
  for (const n of [PRIZ, 'VC_TALI_PANO']) ensureSymbolBlock(doc, n);
  const ids = doc.addEntities('s', [ins(PRIZ, 1000, 0), ins(PRIZ, 2000, 0)]);
  const { items } = loadItems(doc, ids, { [PRIZ]: 300 });
  const pn = newPanel(); pn.name = 'TP-1'; // 4: Motor / pompa, 3F, NYY 4x4
  const plan = [{ cat: 'priz', items, ids, n: 2, W: 600, no: '4' }];
  const rowOf = (pano, no) => pn.circuits.find((r) => r.no === no) || null;
  doc.commit('a', autoCircuitChanges(doc, plan, { pano: 'TP-1', start: [0, 0], newId, textHeight: 100, rowOf }).changes);
  const label = [...doc.items.values()].find((it) => it.e._circuitLabel === 'TP-1/4').e.text;
  const r = syncPanel(pn, doc, 0.001);
  assert.deepEqual(applyCircuitKinds(pn, plan, r.added), [{ no: '4', from: '3F', to: 'L1' }]);
  const row = pn.circuits.find((c) => c.no === '4');
  assert.deepEqual([label, row.phase, row.cable, row.P, row.L], ['TP-1/4  NYY 3x4', 'L1', 'NYY 3x4', 0.6, 2]);
});

function drawn() {
  const doc = new CadDocument();
  for (const n of [PRIZ, LAMBA, 'VC_TALI_PANO']) ensureSymbolBlock(doc, n);
  const pano = ins('VC_TALI_PANO', 0, 0, { layer: 'E-PANO' });
  ensureAttdefs(doc, 'VC_TALI_PANO'); setAttr(doc, pano, 'PANO', 'TP-1');
  const ids = doc.addEntities('s', [pano, ins(PRIZ, 1000, 0), ins(PRIZ, 2000, 0), ins(LAMBA, 0, 3000, { layer: 'E-AYDINLATMA' }), ins(PRIZ, 3000, 0)]);
  const { items } = loadItems(doc, ids.slice(1), { [PRIZ]: 300, [LAMBA]: 40 });
  const by = (id) => items.find((i) => i.id === id);
  const mk = (cat, its, no) => ({ cat, items: its, ids: its.map((i) => i.id), n: its.length, W: its.reduce((s, i) => s + i.W, 0), no });
  const plan = [mk('priz', [by(ids[1]), by(ids[2])], '1'), mk('aydinlatma', [by(ids[3])], '2'), mk('priz', [by(ids[4])], '3')];
  doc.commit('AUTODEVRE', autoCircuitChanges(doc, plan, { pano: 'TP-1', start: [0, 0], newId, textHeight: 100 }).changes);
  return { doc, ids };
}

test('denetim: çizimde olup cetvelde satırı olmayan ve P / L değeri güncel olmayan devreler (syncPanel ile aynı hesap)', () => {
  const { doc } = drawn();
  // güzergâhlar: TP-1/1 2000, TP-1/2 3000, TP-1/3 3000 birim (mm)
  assert.deepEqual([...routeLengths(doc)].sort(), [['TP-1/1', 2000], ['TP-1/2', 3000], ['TP-1/3', 3000]]);
  const pn = newPanel(); pn.name = 'TP-1'; pn.routeExtra = 10; pn.vertical = 3;
  // L = 2 m × 1,10 + 3 = 5,2 m (güncel); TP-1/3: P çizimde 0,3 kW, L = 3 × 1,10 + 3 = 6,3 m
  pn.circuits = [{ no: '1', phase: 'L1', P: 0.6, L: 5.2, cable: 'NYM 3x2,5', S: 2.5 }, { no: '3', phase: 'L2', P: 0.5, L: 9, cable: 'NYM 3x2,5', S: 2.5 }];
  const u = unsyncedCircuits(doc, [pn], { unitM: 0.001 });
  assert.deepEqual(u.map((x) => [x.key, x.missing, x.diffs]), [
    ['TP-1/2', true, [{ field: 'P', drawing: 0.04, panel: null }]],
    ['TP-1/3', false, [{ field: 'P', drawing: 0.3, panel: 0.5 }, { field: 'L', drawing: 6.3, panel: 9 }]],
  ]);
  assert.equal(u[1].ids.length, 3, 'sembol + güzergâh + etiket');
  // birim verilmezse yalnız P karşılaştırılır
  assert.deepEqual(unsyncedCircuits(doc, [pn]).map((x) => x.diffs.map((d) => d.field)), [['P'], ['P']]);
  const A = auditInstallation(doc, { list: [pn] }, { unitM: 0.001 });
  assert.equal(A.unsynced.length, 2);
  // "Çizimden güncelle" (syncPanel) sonrası fark kalmaz
  syncPanel(pn, doc, 0.001, { extraPct: 10, vertical: 3 });
  assert.deepEqual(unsyncedCircuits(doc, [pn], { unitM: 0.001 }), []);
  assert.deepEqual(pn.circuits.map((c) => [c.no, c.P, c.L]), [['1', 0.6, 5.2], ['2', 0.04, 6.3], ['3', 0.3, 6.3]]);
});

test('DXF 2004: KKS 30° güzergâh, trifaze priz ve dizi ekleme — ezdxf recover hatasız, parçalar KKS eksenlerinde', () => {
  const doc = new CadDocument();
  for (const n of [PRIZ, LAMBA, 'VC_TALI_PANO', 'VC_PRIZ_TRIFAZE']) ensureSymbolBlock(doc, n);
  ensureDynamicSymbol(doc, 'VC_DIN_PRIZ');
  const a = Math.PI / 6;
  const r = (p) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
  const at = (u) => r(u);
  const ids = doc.addEntities('s', [
    ins(PRIZ, ...at([1000, 500])), ins(PRIZ, ...at([2500, 500])), ins('VC_PRIZ_TRIFAZE', ...at([4000, 2000])),
    ins(LAMBA, ...at([1500, 3000]), { layer: 'E-AYDINLATMA', columnCount: 2, rowCount: 2, columnSpacing: 1000, rowSpacing: 1000 }),
  ]);
  const { items } = loadItems(doc, ids, { [PRIZ]: 300, VC_PRIZ_TRIFAZE: 3500, [LAMBA]: 36 });
  const plan = planCircuits(items, [0, 0], { limits: { priz: { maxCount: 5 }, priz3f: { maxCount: 1 }, aydinlatma: { maxW: 1000 } }, angle: a });
  assert.deepEqual(plan.map((c) => [c.cat, c.n, c.W]), [['aydinlatma', 4, 144], ['priz', 2, 600], ['priz3f', 1, 3500]]);
  plan.forEach((c, i) => { c.no = String(i + 1); });
  doc.commit('AUTODEVRE', autoCircuitChanges(doc, plan, { pano: 'TP-1', start: [0, 0], newId, textHeight: 100, angle: a }).changes);
  // TP-1/2: KKS'de (0,0) → (1000,0) → (1000,500) → (2500,500): boy 1000 + 500 + 1500 = 3000
  assert.ok(near(routeLengths(doc).get('TP-1/2'), 3000, 1e-6));
  assert.equal(getAttr(doc.items.get(ids[2]).e, 'DEVRE'), '3');
  const dxf = writeDxf2004(doc);
  let ez = true; try { execFileSync('python3', ['-c', 'import ezdxf']); } catch { ez = false; }
  if (!ez) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-autocircuit-v-'));
  const f = path.join(dir, 'a.dxf');
  fs.writeFileSync(f, dxf);
  const py = `import ezdxf,json,sys,math
from ezdxf import recover
d,a=recover.readfile(sys.argv[1])
msp=d.modelspace()
angs=[]
for e in msp.query('LWPOLYLINE[layer=="${LINYE_LAYER}"]'):
    p=list(e.get_points('xy'))
    for i in range(1,len(p)):
        dx,dy=p[i][0]-p[i-1][0],p[i][1]-p[i-1][1]
        if math.hypot(dx,dy)>1e-6: angs.append(round(math.degrees(math.atan2(dy,dx))%90,6))
print(json.dumps({"err":[x.message for x in a.errors],"pl":len(msp.query('LWPOLYLINE[layer=="${LINYE_LAYER}"]')),"angs":sorted(set(angs)),"tx":sorted(t.dxf.text for t in msp.query('TEXT[layer=="${LINYE_LAYER}"]'))}))`;
  const res = JSON.parse(execFileSync('python3', ['-c', py, f]).toString());
  fs.rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(res.err, []);
  assert.equal(res.pl, 3);
  assert.deepEqual(res.angs, [30], 'tüm güzergâh parçaları KKS eksenlerine paralel (açı mod 90° = 30°)');
  assert.deepEqual(res.tx, ['TP-1/1  NYM 3x1,5', 'TP-1/2  NYM 3x2,5', 'TP-1/3  NYM 5x2,5']);
});
