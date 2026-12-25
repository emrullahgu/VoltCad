// Elektrik üçüncü inceleme: gücü bilinmeyen semboller, blok / dizi içindeki yükler
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr, syncPanel, nestedCircuits } from '../src/electrical.js';
import { newPanel, computeProject, rowStatus, panelStatus } from '../src/panel.js';
import { auditInstallation, usedNumbers, commitWithPanels } from '../src/autocircuit.js';
import { electricalAudit } from '../src/agent/tools/elec-audit.js';
import { createRectArray } from '../src/arrays.js';

const ins = (doc, x, no, W) => {
  const name = 'VC_PRIZ_TOPRAKLI'; ensureSymbolBlock(doc, name); ensureAttdefs(doc, name);
  const e = { type: 'INSERT', layer: '0', name, insertionPoint: { x, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 };
  setAttr(doc, e, 'PANO', 'D1'); setAttr(doc, e, 'DEVRE', no); if (W != null) setAttr(doc, e, 'GUC', W);
  return e;
};
const add = (doc, id, x, no, W) => ({ id, before: null, after: ins(doc, x, no, W) });
const panel = (circuits = []) => ({ ...newPanel(), name: 'D1', ks: 1, Ze: 0.2, Ik3: 4, feeder: { cable: 'NYY 5x16', L: 5, S: 16, mat: 'Cu' }, circuits });
const priz = (o) => ({ no: '1', desc: '', kind: 'priz', phase: 'L1', P: 1, L: 5, cos: 0.9, S: 2.5, In: 16, curve: 'B', cable: 'NYM 3x2,5', rcd: true, rcdIdn: 30, rcdType: 'A', ...o });
const st = (pn) => { const r = computeProject([pn]).get('D1'); return [rowStatus(pn, r.rows[0]), panelStatus(pn, r).status]; };

test('GUC boş ya da okunamıyor: 0 W sayılmaz, P küçülmez, devre "Uygun" değil "kontrol edilemedi" olur', () => {
  const doc = new CadDocument(), pn = panel([priz({ P: 1.5 })]);
  doc.commit('x', [add(doc, 'a', 0, '1', '300'), add(doc, 'b', 1, '1', ''), add(doc, 'c', 2, '1', null)]);
  assert.equal(st(pn)[0], 'ok');
  const r = syncPanel(pn, doc, 0.001);
  assert.equal(pn.circuits[0].P, 1.5); assert.ok(r.changes.some((s) => /2 sembolün gücü boş ya da okunamadı/.test(s)), r.changes.join());
  assert.deepEqual(st(pn), ['unchecked', 'unchecked']);
  const A = auditInstallation(doc, { list: [pn] });
  assert.deepEqual(A.unsynced, []); assert.deepEqual([A.powerGaps[0].bad, A.powerGaps[0].nested, A.powerGaps[0].ids], [2, 0, ['b', 'c']]);
  assert.equal(electricalAudit(doc, { list: [pn] }).counts.power_gaps, 1);
  // P elle yazılınca kullanıcının değeri geçerlidir; .vcad gidiş dönüşünde durum korunur
  const kayit = JSON.parse(JSON.stringify(pn)); assert.equal(st(kayit)[0], 'unchecked');
  kayit.circuits[0].P = 1.4; assert.equal(st(kayit)[0], 'ok');
  // eksik giderilince: 300 + 200 + 100 W
  const dol = (id, W) => { const b = doc.items.get(id).e, e = structuredClone(b); setAttr(doc, e, 'GUC', W); return { id, before: b, after: e }; };
  doc.commit('y', [dol('b', '200'), dol('c', '100')]); syncPanel(pn, doc, 0.001);
  assert.equal(pn.circuits[0].P, 0.6); assert.equal(st(pn)[0], 'ok'); assert.equal(auditInstallation(doc, { list: [pn] }).powerGaps.length, 0);
});

test('bilinen toplam cetveldekinden büyükse P alt sınıra çıkar; sağlanmayan koşul kesin uygunsuzluktur; geri alma tam', () => {
  const doc = new CadDocument(), pn = panel([priz({ P: 1.5 })]), once = structuredClone(pn);
  doc.commit('x', [add(doc, 'a', 0, '1', '6000'), add(doc, 'b', 1, '1', '')]);
  commitWithPanels({ project: () => ({ list: [pn] }), saveProject() {} }, doc, 's', [], ['D1'], (p) => p.map((q) => syncPanel(q, doc, 0.001)));
  assert.equal(pn.circuits[0].P, 6);
  assert.equal(st(pn)[0], 'bad', 'Ib ≥ 6000/(230·0,9) = 29 A > In = 16 A');
  doc.undo(); assert.deepEqual(pn.circuits, once.circuits);
});

test('ilişkili dizi ve blok içindeki yükler: P sessizce küçülmez, devre denetlenemedi sayılır, parçalanınca toplanır', () => {
  const doc = new CadDocument(), pn = panel();
  doc.commit('x', ['a', 'b', 'c'].map((id, i) => add(doc, id, i * 1000, '1', '300')));
  syncPanel(pn, doc, 0.001); assert.equal(pn.circuits[0].P, 0.9);
  Object.assign(pn.circuits[0], { L: 5, In: 16 }); assert.equal(st(pn)[0], 'ok');
  createRectArray(doc, ['a', 'b'], { rows: 2, cols: 3, rowSpacing: 1000, colSpacing: 3000, angle: 0 }, { assoc: true });
  const r = syncPanel(pn, doc, 0.001);
  assert.equal(pn.circuits[0].P, 0.9, 'çizimde 13 priz var; 0,3 kW yazılmaz'); assert.ok(r.changes.some((s) => /12 sembol blok ya da ilişkili dizi/.test(s)));
  assert.equal(st(pn)[0], 'unchecked');
  const A = auditInstallation(doc, { list: [pn] }); assert.equal(A.powerGaps[0].nested, 12); assert.deepEqual(A.staleRows, []);
  // bütün semboller dizide: satır "sembolü kalmamış" sayılmaz, numara yeniden verilmez
  doc.commit('sil', [{ id: 'c', before: doc.items.get('c').e, after: null }]);
  const r2 = syncPanel(pn, doc, 0.001); assert.deepEqual(r2.stale, []); assert.equal(st(pn)[0], 'unchecked'); assert.ok(usedNumbers(doc, pn, 'D1').hard.has('1'));
  doc.undo(); doc.undo(); assert.equal(nestedCircuits(doc).size, 0); syncPanel(pn, doc, 0.001); assert.equal(pn.circuits[0].P, 0.9); assert.equal(st(pn)[0], 'ok');
  // dış referanstaki semboller başka çizimindir
  doc.blocks.set('ALT', { name: 'ALT', _xref: { path: 'alt.dxf' }, basePoint: { x: 0, y: 0 }, entities: [structuredClone(doc.items.get('a').e)] });
  doc.commit('y', [{ id: 'z', before: null, after: { type: 'INSERT', layer: '0', name: 'ALT', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 } }]);
  assert.equal(nestedCircuits(doc).size, 0);
});

test('eksiğin nedeni olan semboller silinince, taşınınca ya da blok kaldırılınca "kontrol edilemedi" işareti kalkar', () => {
  const kur = () => { const doc = new CadDocument(), pn = panel([priz({ P: 1.5 })]); doc.commit('x', [add(doc, 'a', 0, '1', '300'), add(doc, 'b', 1, '1', '')]); syncPanel(pn, doc, 0.001); assert.deepEqual(st(pn), ['unchecked', 'unchecked']); return { doc, pn }; };
  { const { doc, pn } = kur(); doc.commit('sil', ['a', 'b'].map((id) => ({ id, before: doc.items.get(id).e, after: null })));
    const r = syncPanel(pn, doc, 0.001); assert.deepEqual(r.stale, ['1']); assert.deepEqual(st(pn), ['ok', 'ok']); assert.ok(!Object.keys(pn.circuits[0]).some((k) => k.startsWith('_guc'))); }
  { const { doc, pn } = kur(); doc.commit('taşı', ['a', 'b'].map((id) => ({ id, before: doc.items.get(id).e, after: ins(doc, 5, '2', id === 'a' ? '300' : '') })));
    syncPanel(pn, doc, 0.001); const r = computeProject([pn]).get('D1'); assert.deepEqual(r.rows.map((x) => x.missing.includes('guc')), [false, true], 'işaret sembolle birlikte 2. devreye geçer'); }
  // elle açılmış satır, yük yalnız blok içinde
  const doc = new CadDocument(), pn = panel([priz({ P: 2 })]);
  doc.blocks.set('KAT', { name: 'KAT', basePoint: { x: 0, y: 0 }, entities: [ins(doc, 0, '1', '300')] });
  doc.commit('x', [{ id: 'k', before: null, after: { type: 'INSERT', layer: '0', name: 'KAT', insertionPoint: { x: 0, y: 0 }, xScale: 1, yScale: 1, rotation: 0 } }]);
  syncPanel(pn, doc, 0.001); assert.equal(st(pn)[0], 'unchecked');
  doc.commit('sil', [{ id: 'k', before: doc.items.get('k').e, after: null }]);
  syncPanel(pn, doc, 0.001); assert.deepEqual([st(pn)[0], pn.circuits[0].P], ['ok', 2]);
});

test('elle yazılan P aynı eksikte sonraki aktarımlarda geçerli kalır; eksik değişirse yeniden denetlenemez olur', () => {
  const doc = new CadDocument(); let pn = panel([priz({ P: 1.5 })]);
  doc.commit('x', [add(doc, 'a', 0, '1', '300'), add(doc, 'b', 1, '1', '')]);
  syncPanel(pn, doc, 0.001); syncPanel(pn, doc, 0.001); assert.equal(st(pn)[0], 'unchecked', 'elle yazılmadıkça kalır');
  pn.circuits[0].P = 2; assert.equal(st(pn)[0], 'ok');
  doc.commit('y', [add(doc, 'c', 9, '2', '300')]);
  for (let i = 0; i < 2; i++) { const r = syncPanel(pn, doc, 0.001); assert.deepEqual([st(pn)[0], pn.circuits[0].P], ['ok', 2]); assert.ok(!r.changes.some((s) => /^1:/.test(s)), r.changes.join()); pn = JSON.parse(JSON.stringify(pn)); }
  // aynı devreye gücü bilinmeyen bir sembol daha
  doc.commit('z', [add(doc, 'd', 2, '1', '')]); syncPanel(pn, doc, 0.001); assert.equal(st(pn)[0], 'unchecked');
  // bilinen toplamdan (0,3 kW) küçük değer onay değildir
  pn.circuits[0].P = 0.1; syncPanel(pn, doc, 0.001); assert.deepEqual([pn.circuits[0].P, st(pn)[0]], [0.3, 'unchecked']);
  // bilinen güç değişirse onay düşer
  pn.circuits[0].P = 1; syncPanel(pn, doc, 0.001); assert.equal(st(pn)[0], 'ok');
  doc.commit('w', [{ id: 'a', before: doc.items.get('a').e, after: ins(doc, 0, '1', '500') }]); syncPanel(pn, doc, 0.001); assert.deepEqual([pn.circuits[0].P, st(pn)[0]], [1, 'unchecked']);
  // yalnız blok içinde kalan yük
  const d2 = new CadDocument(), p2 = panel([priz({ P: 2 })]); d2.blocks.set('KAT', { name: 'KAT', basePoint: { x: 0, y: 0 }, entities: [ins(d2, 0, '1', '300')] });
  const kat = (id) => ({ id, before: null, after: { type: 'INSERT', layer: '0', name: 'KAT', insertionPoint: { x: 0, y: 0 }, xScale: 1, yScale: 1, rotation: 0 } });
  d2.commit('x', [kat('k')]); syncPanel(p2, d2, 0.001); p2.circuits[0].P = 1; syncPanel(p2, d2, 0.001); assert.equal(st(p2)[0], 'ok');
  d2.commit('y', [kat('m')]); syncPanel(p2, d2, 0.001); assert.equal(st(p2)[0], 'unchecked');
});
