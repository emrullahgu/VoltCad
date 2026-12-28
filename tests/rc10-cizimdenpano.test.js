// Çizimden pano (CIZIMDENPANO): bütün yol (proje → VoltCAD verisi olmayan DXF → oku → PANO → aynı yargılar), eksik işareti, karşılaştırma, geri al.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { panelSample, panelProject } from '../src/samples/panel.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { startCheck } from '../src/crosscheck/run.js';
import { computeProject, panelStatus, rowStatus, newPanel, exampleCircuits } from '../src/panel.js';
import { parseCableText } from '../src/cabletext.js';
import { buildProposal, buildPanels, compareBoard, pickAll, pickCell, setCell, parseCell, cellText, confirmCell, confirmColumn, sumCheck, emptyStart, HEAD_KEYS, ROW_KEYS } from '../src/readpanel.js';
import { lacks, readNotes } from '../src/readmark.js';
import { commitTakenPanels } from '../src/panelmerge.js';
import { buildNetModel } from '../src/net/model.js';

const CTX = { date: '2026-12-29', file: 'baska-program.dxf', place: () => [1, 2] };
/** Programın projesi → DXF 2004 → yeniden açılan çizim; VoltCAD'in nesne verisi yok */
async function foreign() {
  const { doc } = panelSample();
  for (const id of doc.order) { const e = doc.items.get(id).e; for (const k of Object.keys(e)) if (k[0] === '_') delete e[k]; }
  const txt = writeDxf2004(doc);
  assert.doesNotMatch(txt, /VOLTCAD/i, 'DXF VoltCAD verisi taşımaz');
  return openDocument(await createEnv(), 'x.dxf', new Uint8Array(Buffer.from(txt))).doc;
}
const docs = (await startCheck(await foreign(), { raw: true, spaces: [''] }).done).docs;
const fresh = () => buildProposal(structuredClone(docs));
const confirmAll = (P) => { for (const B of P.boards) { confirmCell(B.name); for (const k of HEAD_KEYS) confirmCell(B.head[k]); for (const k of ROW_KEYS) confirmColumn(B, k); } return P; };
const by = (list, n) => list.find((p) => p.name === n);
const same = (a, b, m) => { const p = parseCableText(a), q = parseCableText(b); assert.deepEqual([p.n, p.cores, p.S, p.extras], [q.n, q.cores, q.S, q.extras], m); };

test('bütün yol: aynı panolar, devreler, korumalar, kablolar, güçler ve besleme ağacı', () => {
  const orig = panelProject(), P = confirmAll(fresh()), { panels, error, stats } = buildPanels(P, [], CTX);
  assert.equal(error, null);
  assert.deepEqual(panels.map((p) => p.name).sort(), orig.list.map((p) => p.name).sort());
  assert.deepEqual([stats.numbered, stats.waiting, stats.circuits], [0, 0, orig.list.reduce((a, p) => a + p.circuits.length, 0)]);
  for (const o of orig.list) {
    const p = by(panels, o.name);
    assert.equal(p.parent || '', o.parent || ''); assert.deepEqual([p.U, p.U1, p.ks, p.mainIn], [o.U, o.U1, o.ks, o.mainIn]);
    same(p.feeder.cable, o.feeder.cable); assert.deepEqual([p.feeder.L, p.feeder.S, p.feeder.mat], [o.feeder.L, o.feeder.S, o.feeder.mat]);
    assert.deepEqual(p.circuits.map((c) => c.no), o.circuits.map((c) => c.no));
    for (const [i, a] of o.circuits.entries()) {
      const c = p.circuits[i], m = `${o.name}/${a.no}`;
      for (const k of ['desc', 'phase', 'P', 'cos', 'L', 'S', 'In', 'curve', 'rcd']) assert.equal(c[k], a[k], `${m} ${k}`);
      if (a.rcd) assert.deepEqual([c.rcdIdn, c.rcdType], [a.rcdIdn, a.rcdType], m);
      same(c.cable, a.cable, m);
      assert.ok(c.read.fields.P.text && c.read.file === CTX.file && c.read.fields.P.at, `${m} kaynağı`);
    }
  }
});

const verdicts = (list, source) => { const R = computeProject(list, source); return Object.fromEntries(list.flatMap((p) => { const r = R.get(p.name); return [[p.name, panelStatus(p, r).status], ...r.rows.map((x) => [`${p.name}/${x.no}`, rowStatus(p, x)])]; }).sort()); };

test('bütün yol: girilmeden hiçbir yargı özgünle çelişmez; çizimde olmayanlar girilince yargılar aynı', () => {
  const o = panelProject(), want = verdicts(o.list, o.source), { panels } = buildPanels(confirmAll(fresh()), [], CTX);
  for (const src of [null, o.source]) for (const [k, v] of Object.entries(verdicts(panels, src))) assert.ok(v === 'unchecked' || v === want[k], `${k}: ${v} / ${want[k]}`);
  for (const [k, v] of Object.entries(verdicts(panels, null))) assert.equal(v, 'unchecked', `${k} kaynaksız "uygun" olamaz`);
  // çizimin söyleyemediği: döşeme, sıcaklık, gruplama, kesme kapasitesi, besleme şekli, ana şalter cinsi, η ve kalkış oranı, devre türü
  for (const p of panels) {
    const a = by(o.list, p.name);
    for (const k of ['supply', 'method', 'ambient', 'group', 'Icn', 'mainCurve', 'mainKind', 'mainRcd']) p[k] = a[k] ?? (k === 'mainRcd' ? 0 : k === 'mainCurve' ? 'C' : 'MCB');
    p.circuits.forEach((c, i) => { for (const k of ['kind', 'eta', 'kst']) if (a.circuits[i][k] != null) c[k] = a.circuits[i][k]; });
  }
  assert.deepEqual(verdicts(panels, o.source), want);
  assert.ok(new Set(Object.values(want)).has('ok'));
});

test('sorunlu tasarımda da aynı yargı: küçük kesit "uygun değil" kalır, bilinmeyenle "uygun" olmaz', () => {
  const P = confirmAll(fresh()), B = P.boards.find((x) => x.name.v === 'TP-1'), r = B.rows.find((x) => x.cells.no.v === '5');
  assert.ok(setCell(r.cells.breaker, 'breaker', 'B63'));
  const { panels } = buildPanels(P, [], CTX), o = panelProject();
  by(o.list, 'TP-1').circuits[4].In = 63;
  const want = verdicts(o.list, o.source)['TP-1/5'];
  assert.equal(want, 'bad');
  for (const p of panels) { const a = by(o.list, p.name); for (const k of ['supply', 'method', 'ambient', 'group', 'Icn']) p[k] = a[k]; }
  assert.equal(verdicts(panels, o.source)['TP-1/5'], 'bad');
  assert.equal(by(panels, 'TP-1').circuits[4].read.fields.In.edited, true);
});

test('onaylanmayan olası değer boş kalır ve sayılır; hesap onun için varsayılan kullanmaz', () => {
  const P = fresh(), B = P.boards.find((x) => x.name.v === 'TP-1'); // ks ve gerilim olası
  assert.equal(B.head.ks.state, 'ask');
  const { panels, stats } = buildPanels(P, [], CTX), p = by(panels, 'TP-1');
  assert.ok(stats.waiting >= 2); assert.equal(p.ks, ''); assert.ok(lacks(p, 'ks')); assert.equal(p.U, '');
  assert.equal(panelStatus(p, computeProject(panels, null).get('TP-1')).status, 'unchecked');
});

/** Tam girilmiş, "uygun" pano: priz, motor, aydınlatma */
const good = () => { const p = structuredClone(by(panelProject().list, 'TP-1')); p.parent = ''; p.mainCurve = 'C'; p.circuits.push({ ...structuredClone(by(panelProject().list, 'MP-1').circuits[0]), no: '8' }); return p; };
const SRC = panelProject().source;
const status = (p) => { const r = computeProject([p], SRC).get(p.name); return { all: panelStatus(p, r).status, row: Object.fromEntries(r.rows.map((x) => [x.no, rowStatus(p, x)])) }; };

test('eksik işareti: devrede her alan için "kontrol edilemedi"; işaret yoksa eski varsayılan sonuç', () => {
  assert.equal(status(good()).all, 'ok');
  for (const [no, k, clear] of [['5', 'In'], ['5', 'mat', (c) => { c.cable = '3x2,5'; }], ['5', 'rcd'], ['5', 'rcdType'], ['5', 'curve'], ['5', 'phase'], ['8', 'eta'], ['8', 'kst'], ['8', 'curve']]) {
    const p = good(), c = p.circuits.find((x) => x.no === no), q = good(), d = q.circuits.find((x) => x.no === no);
    for (const x of [c, d]) { clear?.(x); x[k] = ''; }
    c.read = { date: '', file: '', fields: {}, lack: [k] };
    assert.equal(status(p).row[no], 'unchecked', `${no} ${k}`); assert.notEqual(status(p).all, 'ok', k);
    if (['mat', 'rcdType'].includes(k)) assert.equal(status(q).row[no], status(good()).row[no], `işaretsiz ${k} eskisi gibi`);
    c[k] = good().circuits.find((x) => x.no === no)[k] ?? 'Cu';
    assert.equal(status(p).row[no], 'ok', `${k} girilince`);
  }
});

test('eksik işareti: panoda döşeme, eşzamanlılık, ana KAK ve eğri', () => {
  for (const k of ['method', 'ks']) { const p = good(); p[k] = ''; p.read = { lack: [k], fields: {} }; assert.notEqual(status(p).all, 'ok', k); }
  const p = good(); p.mainRcd = ''; p.read = { lack: ['mainRcd'], fields: {} };
  assert.deepEqual(readNotes(p).lack, [{ no: null, k: 'mainRcd' }]);
  p.mainRcd = 0; assert.deepEqual(readNotes(p).lack, []);
});

test('işaret yoksa hesap aynen eskisi: boş alanlı ve örnek devreli projede işaretli boş liste de sonucu değiştirmez', () => {
  const p = { ...newPanel(), circuits: exampleCircuits() };
  for (const c of p.circuits) { c.curve = ''; c.rcdType = ''; c.eta = ''; c.kst = ''; }
  const q = structuredClone(p); q.read = { lack: [], fields: {} }; for (const c of q.circuits) c.read = { lack: [], fields: {} };
  const strip = (r) => JSON.stringify({ ...r, rows: r.rows.map(({ read, ...x }) => x) });
  assert.equal(strip(computeProject([p], SRC).get(p.name)), strip(computeProject([q], SRC).get(q.name)));
});

test('türü anlaşılmayan devre: tür seçilene kadar yargı yok', () => {
  const P = confirmAll(fresh()), r = P.boards.find((x) => x.name.v === 'TP-1').rows[0];
  setCell(r.cells.desc, 'desc', 'Hat 17');
  const { panels } = buildPanels(P, [], CTX), c = by(panels, 'TP-1').circuits[0], row = () => computeProject(panels, SRC).get('TP-1').rows[0];
  assert.ok(row().missing.includes('kind')); c.kind = 'diger'; assert.ok(!row().missing.includes('kind'));
});

test('hücre: yazılan değer okunur, anlaşılmayan değişmez, boş siler, yazılış geri okunur', () => {
  for (const [k, s, v] of [['P', '2,5', 2.5], ['P', '1500 W', 1.5], ['L', '26 m', 26], ['L', '26', 26], ['cos', '0,9', 0.9], ['cos', '9', null], ['P', 'abc', null], ['no', '7', '7'], ['volt', '400/230 V', { U: 400, U1: 230 }], ['volt', '400', { U: 400, U1: 230 }]]) assert.deepEqual(parseCell(k, s), v, `${k} ${s}`);
  assert.deepEqual([parseCell('breaker', 'C16').In, parseCell('breaker', 'C16').curve, parseCell('breaker', '16').curve], [16, 'C', null]);
  for (const s of ['-', 'yok']) assert.equal(parseCell('rcd', s).idn, 0, s);
  assert.equal(parseCell('rcd', '30 mA A').idn, 30); assert.equal(parseCell('cable', 'NYM 3x2,5').S, 2.5);
  for (const B of fresh().boards) for (const r of B.rows) for (const k of ROW_KEYS) if (r.cells[k].v != null) assert.notEqual(parseCell(k, cellText(k, r.cells[k])), null, `${k}: ${cellText(k, r.cells[k])}`);
  const c = { v: 5, text: '5', conf: 'certain', state: 'ok', ids: [] };
  assert.equal(setCell(c, 'P', 'xx'), false); assert.equal(c.v, 5);
  assert.equal(setCell(c, 'P', '7'), true); assert.deepEqual([c.v, c.state, c.read], [7, 'edit', '5']);
  assert.equal(setCell(c, 'P', ''), true); assert.equal(c.state, 'none');
});

const cell = (v, text = String(v), conf = 'certain') => ({ v, text, conf, ids: ['1'] });
const mkDoc = (o = {}) => ({ kind: 'schedule', space: '', name: cell('DP-1'), box: [0, 0, 1, 1], badRows: 0, rows: [
  { no: cell('1'), desc: cell('Priz'), P: cell(1), cos: cell(0.9), L: cell(20), breaker: cell({ In: 16, curve: 'B' }, 'B16'), cable: cell({ n: 1, cores: 3, S: 2.5, red: [], codes: ['NYM'], mat: 'Cu', at: [4, 9] }, 'NYM 3x2,5'), rcd: cell({ idn: 30, type: 'A' }, '30 mA A'), phase: cell({ n: 1, ph: 'L1' }, 'L1') },
  { no: cell('2'), desc: cell('Aydınlatma'), P: cell(0.5), breaker: cell({ In: 10, curve: null }, '10 A') }], ...o });

test('çizimde bulunmayan alan: boş ve işaretli; "10 A" yazısında eğri yok', () => {
  const { panels: [p] } = buildPanels(buildProposal([mkDoc()]), [], CTX), c = p.circuits[1];
  assert.deepEqual([c.In, c.curve, c.rcd, c.cable, c.cos], [10, '', '', '', '']);
  for (const k of ['curve', 'rcd', 'S', 'mat', 'cos', 'L', 'phase']) assert.ok(c.read.lack.includes(k), k);
  assert.deepEqual([p.method, p.ambient, p.Icn, p.supply, p.ks], ['', '', '', '', '']);
  assert.equal(p.circuits[0].cable, 'NYM 3x2,5');
});

test('cetvel ile tek hat çelişirse değer onay ister, ötekinin yazısı durur; eğri tek hattan tamamlanır', () => {
  const D = mkDoc({ kind: 'diagram' });
  D.rows[0] = { ...D.rows[0], breaker: cell({ In: 20, curve: 'B' }, 'B20') }; D.rows[1] = { ...D.rows[1], breaker: cell({ In: 10, curve: 'C' }, 'C10') };
  const P = buildProposal([mkDoc(), D]), [a, b] = P.boards[0].rows;
  assert.equal(P.boards.length, 1); assert.equal(a.cells.breaker.state, 'ask'); assert.equal(a.cells.breaker.v.In, 16); assert.equal(a.cells.breaker.alt.text, 'B20');
  assert.deepEqual([b.cells.breaker.state, b.cells.breaker.v.curve], ['ok', 'C']);
});

test('aynı adlı iki farklı cetvel birleşmez, işaretsiz gelir; ikisi birden alınamaz; kopya tekrar sayılmaz', () => {
  const other = mkDoc(); other.rows[0] = { ...other.rows[0], P: cell(3) };
  const P = buildProposal([mkDoc(), other]);
  assert.deepEqual(P.boards.map((B) => [B.twin, B.take]), [[true, false], [true, false]]);
  assert.match(buildPanels(P, [], CTX).error, /seçilmedi/);
  for (const B of P.boards) B.take = true;
  const r = buildPanels(P, [], CTX); assert.match(r.error, /Aynı adlı iki pano/); assert.deepEqual(r.panels, []);
  assert.equal(buildProposal([mkDoc(), mkDoc()]).boards.length, 1);
});

test('adı okunamayan pano alınmaz; besleme döngüsü alınmaz; satır toplamı çizimdekiyle karşılaştırılır', () => {
  assert.match(buildPanels(buildProposal([mkDoc({ name: { v: null, text: '', conf: 'unreadable', ids: [] } })]), [], CTX).error, /[Aa]dı/);
  const P = buildProposal([mkDoc({ parent: cell('DP-2') }), mkDoc({ name: cell('DP-2'), parent: cell('DP-1') })]);
  assert.match(buildPanels(P, [], CTX).error, /döngü/);
  assert.equal(sumCheck(buildProposal([mkDoc({ sumP: cell(1.5) })]).boards[0]).ok, true); assert.equal(sumCheck(buildProposal([mkDoc({ sumP: cell(2.5) })]).boards[0]).ok, false);
});

test('tali pano çıkışı: ikisi de alınınca devre değil besleme; tali pano alınmazsa yük olarak kalır', () => {
  const up = mkDoc({ name: cell('ADP') });
  up.rows.push({ no: cell('3'), desc: cell('DP-1 besleme'), P: cell(5), breaker: cell({ In: 40, curve: 'C' }, 'C40'), feed: { v: 'DP-1', text: 'DP-1 besleme', conf: 'certain' } });
  const P = buildProposal([up, mkDoc()]); let r = buildPanels(P, [], CTX), dp = by(r.panels, 'DP-1');
  assert.deepEqual([dp.parent, dp.feeder.In, dp.feeder.curve], ['ADP', 40, 'C']); assert.equal(by(r.panels, 'ADP').circuits.length, 2);
  P.boards.find((B) => B.name.v === 'DP-1').take = false;
  r = buildPanels(P, [], CTX); assert.equal(by(r.panels, 'ADP').circuits.length, 3);
});

/** PANO'da DP-1: 1. devre 20 A, 2. devre güçsüz, 9. devre yalnız burada */
const have = () => ({ ...newPanel(), name: 'DP-1', method: 'E', circuits: [
  { no: '1', uid: 'u1', desc: 'Priz', kind: 'priz', phase: 'L1', P: 1, cos: 0.9, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 20, rcd: true, rcdIdn: 30, rcdType: 'A' },
  { no: '2', desc: 'Aydınlatma', phase: 'L2', P: '', cos: 0.95, L: 12, cable: 'NYM 3x1,5', S: 1.5, curve: 'B', In: 10, rcd: true }, { no: '9', desc: 'Klima', phase: 'L3', P: 2, In: 16 }] });

test('mevcut pano: yeni / aynı / farklı; boş alan dolar, farklıda PANO kalır, seçilince çizim; geri kalana dokunulmaz', () => {
  const D = mkDoc(); D.rows.push({ no: cell('4'), desc: cell('Kazan'), P: cell(3) });
  const P = buildProposal([D]), [B] = P.boards, list = [have()], C = compareBoard(B, list);
  assert.deepEqual(B.rows.map((r) => C.rows[r.id].status), ['diff', 'diff', 'new']); assert.deepEqual(C.only, ['9']);
  assert.equal(C.rows[B.rows[0].id].cells.breaker, 'diff'); assert.equal(C.rows[B.rows[0].id].cells.cable, 'same'); assert.equal(C.rows[B.rows[1].id].cells.P, 'fill');
  let [p] = buildPanels(P, list, CTX).panels;
  assert.deepEqual([p.circuits[0].In, p.circuits[1].P, p.circuits.length, p.method, p.ambient], [20, 0.5, 4, 'E', 30]);
  assert.equal(p.circuits[0].read, undefined); assert.equal(p.circuits[1].read.fields.P.v, 0.5); assert.deepEqual(p.circuits[2], have().circuits[2]);
  pickCell(B, `${B.rows[0].id}/breaker`, 'read'); [p] = buildPanels(P, list, CTX).panels; assert.deepEqual([p.circuits[0].In, p.circuits[0].uid], [16, 'u1']);
  pickAll(B, list, 'have'); assert.equal(buildPanels(P, list, CTX).panels[0].circuits[0].In, 20);
  assert.deepEqual(list, [have()], 'öneri projeyi değiştirmez');
});

test('alma tek geri alma adımı: boş açılış panosu yerini bırakır, U ve yinele tam döner, kayıtta notlar kalır', () => {
  const steps = [], project = { list: [newPanel()], cur: 0, ext: { crosscheck: { areas: [] } }, source: { Sr: 250 } }, doc = { order: [], items: new Map(), net: null, dirty: false, commit(label, ch, o) { steps.push({ label, ...o }); } };
  const was = structuredClone(project), { panels } = buildPanels(confirmAll(fresh()), project.list, CTX), blank = emptyStart(project), names = panels.map((p) => p.name);
  assert.equal(blank, 'TP-1');
  commitTakenPanels({ project: () => project, doc, other: { list: panels, ext: {} }, otherNet: null, names, label: 'Çizimden pano' });
  assert.equal(steps.length, 1); assert.equal(steps[0].label, 'Çizimden pano');
  const now = structuredClone(project); assert.deepEqual(project.list.map((p) => p.name).sort(), ['ADP', 'MP-1', 'TP-1']); assert.deepEqual(project.source, was.source);
  steps[0].undo(); assert.deepEqual(project.list, was.list); assert.deepEqual(project.ext, was.ext);
  steps[0].redo(); assert.deepEqual(project.list, now.list);
  const back = JSON.parse(JSON.stringify(project)); assert.deepEqual(readNotes(by(back.list, 'TP-1')), readNotes(by(project.list, 'TP-1'))); assert.ok(readNotes(by(back.list, 'TP-1')).notes.length > 50);
});

test('emptyStart: kullanıcının dokunduğu pano boş sayılmaz', () => {
  assert.equal(emptyStart({ list: [{ ...newPanel(), ks: 0.5 }] }), null); assert.equal(emptyStart({ list: [{ ...newPanel(), circuits: exampleCircuits() }] }), null);
  assert.equal(emptyStart({ list: [newPanel()], ext: { cabinet: { panels: { 'TP-1': {} } } } }), null);
});

test('ağ modeli: çizimden okunamayan iletken cinsi ve motor verisi uyarı olur; işaretsiz projede uyarı çıkmaz', () => {
  const run = (lack) => {
    const P = panelProject();
    for (const p of P.list) for (const c of p.circuits) { delete c.mat; delete c.cable; delete c.eta; delete c.kst; if (lack) c.read = { fields: {}, lack: ['mat', 'eta', 'kst'] }; }
    return buildNetModel({ project: P }).issues.map((x) => x.code ?? x.kind ?? x.type).filter((c) => /Unread$/.test(c));
  };
  assert.deepEqual(run(false), []);
  assert.deepEqual([...new Set(run(true))].sort(), ['matUnread', 'motorUnread']);
});
