// rc.8 birleştirme denetimi: elle yazılmış boy, yük akışı akımı (PNL.INLF), yerleştirilmiş çizimlerin güncelliği ve MESAJLAR birlikte
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, settle } from './_diyalog.js';
import { CadDocument } from '../src/document.js';
import { newPanel, computeProject, panelStatus, rowStatus, panelEntities } from '../src/panel.js';
import { panelDialog } from '../src/ui/panel-ui.js';
import { runCheck, R } from '../src/ext/rules.js';
import '../src/ext/sc2.js';
import '../src/ext/loadflow.js';
import { runDimension } from '../src/ext/dimension.js';
import { placeFrontView } from '../src/ext/cabinet.js';
import { refreshPlaced } from '../src/ext/placed.js';
import { syncPanel, ensureAttdefs, setAttr, LINYE_LAYER } from '../src/electrical.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { normalizeNet } from '../src/net/model.js';

const P = (x, y) => ({ x, y, z: 0 }), SRC = { Sr: 1000, uk: 6, Pk: 10, SkQ: 500, Ur: 400, c: 1.1 };
const kodlar = (k) => { runCheck({ quiet: true }); return R.findings.filter((f) => f.code === k && f.state === 'open'); };

/** 22 kW, 40 A: güzergâh 10 m; elle 300 m yazılınca hat sonunda akım 42 A'i aşar (el hesabı: tests/avmdenetim.test.js) */
function proje() {
  const doc = new CadDocument(), name = 'VC_PRIZ_TOPRAKLI'; ensureSymbolBlock(doc, name); ensureAttdefs(doc, name);
  const e = { type: 'INSERT', name, layer: 'E-PRIZ', insertionPoint: P(10000, 0), xScale: 300, yScale: 300, zScale: 1, rotation: 0 }; for (const [k, v] of [['PANO', 'P1'], ['DEVRE', '1'], ['GUC', '22000']]) setAttr(doc, e, k, v);
  doc.addEntities('x', [e, { type: 'LWPOLYLINE', layer: LINYE_LAYER, flag: 0, _circuit: 'P1/1', vertices: [{ x: 0, y: 0 }, { x: 10000, y: 0 }] }]);
  const pn = { ...newPanel(), name: 'P1', ks: 1, Icn: 50, supply: 'trafo', limit: 20, limitTotal: 30, feeder: { cable: 'NYY 4x150', S: 150, L: 10, mat: 'Cu' }, circuits: [] };
  syncPanel(pn, doc, 0.001); Object.assign(pn.circuits[0], { phase: '3F', cos: 0.8, cable: 'NYY 4x16', S: 16, In: 40, curve: 'B', kind: 'diger', rcd: false, P: 22 });
  return { doc, pn };
}

test('elle yazılmış boy "Çizimden güncelle"de korununca yeni akım denetimi de o boyla yapılır; çizimdeki alınınca bulgu kalkar', async () => {
  for (const [yanit, L, asar] of [[true, 300, true], ['alt', 10, false]]) {
    const { doc, pn } = proje(), H = setup([pn], doc), Q = H.project(); Q.ext = {}; Q.source = SRC; pn.circuits[0].L = 300;
    assert.equal(kodlar('PNL.INLF').length, 1); H.confirm = async () => yanit;
    const f = await openDialog(H, () => panelDialog()); f.querySelectorAll('button').find((x) => x.textContent === 'Çizimden güncelle').click(); await settle(); assert.deepEqual(H.bad, []);
    const r = computeProject(Q.list, Q.source).get('P1').rows[0]; assert.equal(Q.list[0].circuits[0].L, L);
    assert.equal(r.ILf > 42, asar); assert.equal(rowStatus(pn, r) === 'ok', !asar); assert.equal(kodlar('PNL.INLF').length, asar ? 1 : 0);
  }
});

test('boy değişip akım "kontrol edilemedi" olunca yerleştirilmiş cetvel eski sayılır, cihazları değişmeyen ön görünüş sayılmaz; SEMAGUNCELLE tek adımdır', async () => {
  const { doc, pn } = proje(), H = setup([pn], doc), Q = H.project(); Q.ext = {}; Q.source = SRC;
  placeFrontView(doc, pn, [50000, 0]); doc.addEntities('cetvel', panelEntities(doc, pn, [0, 50000], 250, Q.list, Q.source).entities);
  const eski = () => kodlar('PANO.CIZIMESKI'); assert.deepEqual(eski(), []);
  pn.circuits[0].L = 300; let e = eski(); assert.equal(e.length, 1); assert.doesNotMatch(e[0].message, /ön görünüş/); assert.equal(kodlar('PNL.INLF').length, 1);
  const n = doc.undoStack.length, r = refreshPlaced(); assert.deepEqual([r.done.length, r.left.length, doc.undoStack.length], [1, 0, n + 1]); assert.deepEqual(eski(), []);
  assert.ok([...doc.items.values()].some((x) => x.e._cizim && /KONTROL EDİLEMEDİ/i.test(x.e.text || '')), 'çizilen cetvel de pencere ile aynı sonucu yazar');
  pn.circuits[0].In = 50; e = eski(); assert.equal(e.length, 2, 'cihaz değişince ikisi de eskir'); refreshPlaced(); assert.deepEqual(eski(), []);
});

test('kilitli şalteri çeviren (olamaz) işletme modunun yük akışı akımı devreye bulgu yazmaz: PANO ve BOYUTLANDIR', () => {
  const c = (no, P, L) => ({ no, desc: `Yük ${no}`, kind: 'diger', phase: '3F', P, cos: 0.8, L, cable: 'NYY 4x16', S: 16, curve: 'B', In: 40, rcd: false });
  for (const locked of [false, true]) {
    const pano = (name, circuits) => ({ ...newPanel(), name, ks: 1, Icn: 50, supply: 'trafo', limit: 20, limitTotal: 30, feeder: { cable: 'NYY 4x150', S: 150, L: 10, mat: 'Cu' }, circuits });
    const list = [pano('A', [c('1', 22, 150)]), pano('B', Array.from({ length: 12 }, (_, i) => c(String(i + 1), 20, 20)))], H = setup(list), Q = H.project(); Q.ext = {}; Q.source = SRC;
    H.doc.net = normalizeNet({ sources: [{ id: 'T2', kind: 'mvtrafo', name: 'T2', bus: 'B', params: { SkQmax: 500, Sr: 400, uk: 6, Pk: 5 } }], couplings: [{ id: 'K', a: 'A', b: 'B', poles: 4, locked }], modes: [{ id: 'N', name: 'N', kind: 'normal', sw: {} }, { id: 'X', name: 'A dışı', kind: 'coupling', sw: { 'M:A': 'open', 'Q:K': 'closed' } }] });
    const r = computeProject(list, SRC).get('A'); assert.equal(r.rows[0].ILf > 42, !locked);
    assert.equal(runDimension({ checkOnly: true }).rows.find((x) => x.pano === 'A').criteria.c1.status, locked ? 'ok' : 'unchecked');
    if (locked) assert.equal(panelStatus(list[0], r).status, 'unchecked', 'kilitli mod ayrıca bildirilir');
  }
});
