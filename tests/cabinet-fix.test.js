// Pano yerleşimi v1 (2c-13) gözden geçirme düzeltmeleri: çoklu klemens rayı, kilitli yerleşimde muhafaza seçimi,
// uid'siz panoda yeniden adlandırma, blok adı çakışması, plaka bölgesi çizgi tipi (lineType).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { examplePanel, computePanel } from '../src/panel.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { analyzeCabinet, layoutCabinet, frontViewEntities, blockName, frontBlockName, enclosureOf, genericRecords } from '../src/cabinet.js';
import '../src/ext/dxfcompat.js';

const ext = await import('../src/ext/cabinet.js');

const mk = (n, o = {}) => { const pn = examplePanel(); pn.circuits = Array.from({ length: n }, (_, i) => ({ ...pn.circuits[1], no: String(i + 1), ...o })); return pn; };
const pinsOf = (A) => { const R = new Map(A.layout.rails.map((r) => [r.id, r])); const o = {}; for (const p of A.pack.placed) o[p.key] = { rail: p.rail, x: p.x - R.get(p.rail).x0 }; return o; };

function setup(list = [examplePanel()], extObj = undefined) {
  const doc = new CadDocument();
  const project = { list, cur: 0, source: null };
  if (extObj) project.ext = extObj;
  const ed = { doc, tool: null, app: { message() {} }, finishTool() {}, run(name) { const n = registry.commands[String(name).toUpperCase()] || name; registry.actions[n]?.(this, {}); } };
  setHost({ app: ed.app, editor: ed, doc, modelDoc: doc, h: () => ({}), fmt: String, toast() {}, saveBlob() {}, project: () => project, saveProject() {}, unitMm: () => 1, renderLayers() {}, openDlg: () => Promise.resolve(null) });
  ext._test.setCur(null);
  return { doc, project };
}

test('klemensler tek raya sığmazsa alttan ek klemens rayları ayrılır; orta büyüklükte pano için muhafaza bulunur', () => {
  for (const [n, o] of [[35, { phase: '3F', cable: 'NYY 5x4', S: 4 }], [90, { phase: 'L1', cable: 'NYM 3x2,5', S: 2.5 }]]) {
    const pn = mk(n, o);
    const A = analyzeCabinet({ pn, res: computePanel(pn), cab: {} });
    assert.ok(A.selection.enc, `${n} devre: muhafaza seçilmeli`);
    assert.equal(A.pack.unplaced.length, 0, `${n} devre`);
    assert.ok(!A.findings.some((f) => f.code === 'PANO.YERLESIM'), `${n} devre: yanlış YERLESIM hatası`);
    const rails = A.layout.rails.filter((r) => r.kind === 'rail');
    const k = rails.filter((r) => r.role === 'X').length;
    assert.ok(k >= 2, `${n} devre: birden çok klemens rayı (${k})`);
    // klemens rayları en altta, bitişik; en az bir cihaz rayı kalır
    assert.ok(rails.slice(-k).every((r) => r.role === 'X') && rails[0].role !== 'X');
    // her klemens klemens rayında, hiçbir cihaz klemens rayında değil
    const role = new Map(A.layout.rails.map((r) => [r.id, r.role]));
    for (const p of A.pack.placed) if (p.mount !== 'plate') assert.equal(role.get(p.rail) === 'X', p.role === 'X', p.tag);
  }
  // az klemens: yine yalnız son ray klemens rayı (önceki davranış)
  const pn = examplePanel();
  const A = analyzeCabinet({ pn, res: computePanel(pn), cab: {} });
  assert.equal(A.layout.rails.filter((r) => r.kind === 'rail' && r.role === 'X').length, 1);
  assert.equal(A.layout.rails.filter((r) => r.kind === 'rail').at(-1).role, 'X');
});

test('layoutCabinet: aynı muhafazada klemens taşması ek raylara yayılır (ray dolu değilse yerleşemeyen kalmaz)', () => {
  const pn = mk(35, { phase: '3F', cable: 'NYY 5x4', S: 4 });
  const A = analyzeCabinet({ pn, res: computePanel(pn), cab: { mode: 'catalog', enclosureId: 'gen-pano-dikili-1200x2000x500' } });
  assert.equal(A.pack.unplaced.length, 0);
  const enc = enclosureOf(genericRecords().find((r) => r.id === 'gen-pano-dikili-1200x2000x500'));
  const L = layoutCabinet(enc, A.devices, {});
  assert.equal(L.pack.unplaced.length, 0);
});

test('otomatik seçim kilitli (sabitlenmiş) konumları gözetir: küçük muhafazaya geçip RAYDISI üretmez', () => {
  const pn = mk(30, { phase: 'L1' });
  const A0 = analyzeCabinet({ pn, res: computePanel(pn), cab: {} });
  const pins = pinsOf(A0);
  pn.circuits = pn.circuits.slice(0, 12);
  const free = analyzeCabinet({ pn, res: computePanel(pn), cab: {} });
  const A = analyzeCabinet({ pn, res: computePanel(pn), cab: { pins } });
  assert.equal(A.findings.filter((f) => f.code === 'PANO.CAKISMA').length, 0, A.findings.map((f) => f.message).join('\n'));
  assert.ok(A.selection.enc);
  assert.ok(A.enc.W * A.enc.H >= free.enc.W * free.enc.H);
  // elenen adaylarda gerekçe yazılır
  if (A.enc.id !== free.enc.id) assert.ok(A.selection.tried.some((t) => /sabitlenmiş cihaz/.test(t.reason || '')));
});

test('yeniden adlandırma: uid\'siz panoya uid damgalanır, durum yeni ada taşınır (oturumda ve .vcad gidiş-dönüşünde)', () => {
  const { project } = setup();
  const pn = project.list[0];
  assert.equal(pn.uid, undefined);
  const cab = ext.cabinetOf(pn);
  assert.ok(typeof pn.uid === 'string' && pn.uid.length > 0);
  assert.equal(cab.uid, pn.uid);
  cab.mode = 'manual'; cab.extra = [{ id: 'x' }]; cab.report = true;
  pn.name = 'ANA';
  assert.equal(ext.cabinetOf(pn, false), cab);
  assert.deepEqual(Object.keys(project.ext.cabinet.panels), ['ANA']);
  // kaydet / aç: proje JSON'u; açılıştan sonra yeniden adlandırma
  const p2 = JSON.parse(JSON.stringify(project));
  const { project: q } = setup(p2.list, p2.ext);
  q.list[0].name = 'ANA-2';
  const c2 = ext.cabinetOf(q.list[0]);
  assert.equal(c2.mode, 'manual'); assert.equal(c2.report, true);
  assert.deepEqual(Object.keys(q.ext.cabinet.panels), ['ANA-2']);
});

test('kopyalanan pano (aynı uid) asıl panonun durumunu çalmaz; kopya yeni uid alır', () => {
  const a = examplePanel();
  const { project } = setup([a]);
  const cab = ext.cabinetOf(a);
  cab.mode = 'manual';
  const b = structuredClone(a); b.name = 'TP-2';
  project.list.push(b);
  const cb = ext.cabinetOf(b);
  assert.notEqual(cb, cab);
  assert.notEqual(b.uid, a.uid);
  assert.equal(ext.cabinetOf(a), cab);
  assert.deepEqual(Object.keys(project.ext.cabinet.panels).sort(), ['TP-1', 'TP-2']);
});

test('blok adı çakışması: TP-1 / TP 1 / TP_1 ayrı bloklara yerleşir, birbirinin görünüşünü ezmez', () => {
  assert.equal(blockName('TP-1'), blockName('TP 1'));
  assert.equal(frontBlockName('TP 1', (n) => (n === 'VC_PANO_TP_1' ? 'TP-1' : undefined)), 'VC_PANO_TP_1_2');
  assert.equal(frontBlockName('TP-1', (n) => (n === 'VC_PANO_TP_1' ? 'TP-1' : undefined)), 'VC_PANO_TP_1');
  assert.equal(frontBlockName('TP-1', (n) => (n === 'VC_PANO_TP_1' ? null : undefined)), 'VC_PANO_TP_1');
  const a = examplePanel(); const b = examplePanel(); b.name = 'TP 1'; const c = examplePanel(); c.name = 'TP_1';
  b.circuits.push({ ...b.circuits[0], no: '9' });
  const { doc } = setup([a, b, c]);
  const ra = ext.placeFrontView(doc, a, [0, 0]);
  const rb = ext.placeFrontView(doc, b, [2000, 0]);
  const rc = ext.placeFrontView(doc, c, [4000, 0]);
  assert.deepEqual([ra.name, rb.name, rc.name], ['VC_PANO_TP_1', 'VC_PANO_TP_1_2', 'VC_PANO_TP_1_3']);
  assert.equal(rb.updated, false);
  assert.ok(!doc.blocks.get(ra.name).entities.some((x) => x.type === 'TEXT' && x.text === '-F9'));
  assert.ok(doc.blocks.get(rb.name).entities.some((x) => x.type === 'TEXT' && x.text === '-F9'));
  // aynı panonun yeniden yerleştirilmesi kendi bloğunu günceller
  const ra2 = ext.placeFrontView(doc, a, [0, 3000]);
  assert.equal(ra2.name, 'VC_PANO_TP_1'); assert.equal(ra2.updated, true);
  const ins = [...doc.items.values()].map((it) => it.e).filter((e) => e.type === 'INSERT');
  assert.deepEqual(ins.map((e) => [e.name, e.cabinetPanel]), [['VC_PANO_TP_1', 'TP-1'], ['VC_PANO_TP_1_2', 'TP 1'], ['VC_PANO_TP_1_3', 'TP_1'], ['VC_PANO_TP_1', 'TP-1']]);
});

test('plaka bölgesi (MCCB sırası) kesikli: lineType DASHED, DXF grup 6', () => {
  const pn = examplePanel(); pn.mainKind = 'MCCB';
  const A = analyzeCabinet({ pn, res: computePanel(pn), cab: {} });
  assert.ok(A.layout.rails.some((r) => r.kind === 'plate'), 'plaka bölgesi olmalı');
  const { entities } = frontViewEntities(A);
  const pl = entities.filter((e) => e.lineType === 'DASHED');
  assert.equal(pl.length, A.layout.rails.filter((r) => r.kind === 'plate').length);
  assert.ok(!entities.some((e) => 'linetype' in e));
  const { doc } = setup([pn]);
  ext.placeFrontView(doc, pn, [0, 0]);
  const txt = writeDxf2004(doc);
  assert.match(txt, /\n\s*6\r?\nDASHED\r?\n/);
});
