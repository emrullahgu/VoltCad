// Pano / şema işinin ikinci bağımsız incelemesinde bulunan hataların gerileme testleri (docs/features/schemnet.md, schemgen.md, cabinet.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CadDocument } from '../src/document.js';
import { addCatalog, setOutLang, getOutLang } from '../src/i18n.js';
import { classTable, CLASS_NAMES } from '../src/refdes.js';
import { setHost } from '../src/ext-api.js';
import { newUid } from '../src/uid.js';
import { generate, circuitsFromPanels, busName } from '../src/schemgen.js';
import { computeProject } from '../src/panel.js';
import { collectDevices, checkDevices, planNumbering, assignmentChanges } from '../src/devtag.js';
import { buildSchemNet, netFindings, inferPotType } from '../src/schemnet.js';
import { crossrefFindings } from '../src/crossref.js';
import { schemModel, schemRows } from '../src/schemrules.js';
import { planWireNumbers } from '../src/wirenum.js';
import { buildReport, normalizeForm } from '../src/reports.js';
import { analyzeCabinet } from '../src/cabinet.js';
import { schemForPanel, schemConsistency } from '../src/cabinet/schemdev.js';
import { parseVmac } from '../src/macros.js';
import { placeMacro } from '../src/ext/macros.js';
import '../src/ext/schemgen.js';
import { runWireNumbering } from '../src/ext/schemnet.js';
import { makeProject, INS, LN, POTDEF } from './schemnet-fixture.js';

const panel = (name, circuits, o = {}) => ({ name, U: 400, U1: 230, ks: 0.8, x: 0.08, method: 'C', ambient: 30, group: 1, feeder: { cable: 'NYY 5x25', L: 20, S: 25, mat: 'Cu' }, circuits, ...o });
const cir = (no, o = {}) => ({ no, desc: `D${no}`, kind: 'priz', phase: 'L1', P: 2, cos: 0.9, L: 10, S: 2.5, cable: 'NYM 3x2,5', curve: 'C', ...o });
const mot = (no, o = {}) => cir(no, { kind: 'motor', phase: '3F', P: 2.2, cos: 0.85, cable: 'NYY-J 4x2,5', curve: 'D', ...o });
const gen = (list) => { const doc = new CadDocument(); const g = generate(doc, { circuits: circuitsFromPanels(list), panels: '*' }); return { doc, g }; };
const host = (doc, cur) => setHost({ modelDoc: doc, doc: cur, renderer: { request() {} }, toast() {}, editor: { sel: new Set(), run() {} }, app: {}, project: () => ({ list: [], ext: {} }), saveProject() {}, unitMm: () => 1 });
const potNames = (doc) => buildSchemNet(doc).potentials.map((p) => p.name).filter(Boolean).sort();

test('iki panonun baraları adları benzese de ayrı potansiyeldir', () => {
  const pairs = [['ÇATI', 'ŞATI'], ['ЩО', 'ЩС'], ['TP-1', 'TP1'], ['ELEKTRİK ODASI PANO 1', 'ELEKTRİK ODASI PANO 2'], ['!', '?']];
  for (const [a, b] of pairs) {
    const { doc } = gen([panel(a, [mot('1')]), panel(b, [mot('1')])]);
    const names = potNames(doc);
    assert.equal(names.length, 10, `${a} / ${b}: ${names.join()}`);
    assert.equal(new Set(names).size, 10);
    assert.deepEqual(crossrefFindings(doc).map((f) => f.message), []);
    for (const p of buildSchemNet(doc).potentials.filter((x) => x.name)) assert.equal(p.type, p.name.startsWith('L') ? 'L' : p.name.startsWith('PE') ? 'PE' : 'N', p.name);
  }
  // benzersiz Latin ad değişmez
  assert.equal(busName('L1', 'TP-1', true, ['TP-1', 'TP-2']), 'L1-TP1');
  assert.equal(inferPotType('PE-ЩИТ'), 'PE');
});

test('yıldız / üçgen ve ileri / geri yol vermede fazlar ayrı potansiyel kalır; gerçek kısa devre yine bildirilir', () => {
  const { doc } = gen([panel('A', [mot('1', { P: 15 }), mot('2')])]);
  assert.deepEqual(potNames(doc), ['L1', 'L2', 'L3', 'N', 'PE']);
  const rows = schemRows(schemModel(doc));
  // elle: motor koruma şalterinin (-F1) çıkış teli bara fazını taşır
  const out = (ref) => rows.wires.filter((r) => r.from === ref || r.to === ref).map((r) => r.potential);
  assert.deepEqual([...out('-F1:2'), ...out('-F1:4'), ...out('-F1:6')], ['L1', 'L2', 'L3']);

  const K = (x, y, dt, bn, kind = 'VC_KONTAK_GUC') => INS(kind, x, y, { DT: dt, BN: bn });
  const doc2 = new CadDocument(), ents = [];
  ['L1', 'L2', 'L3'].forEach((n, i) => {
    const x = i * 20, x2 = 100 + i * 20, src = (2 - i) * 20; // -Q2: L3, L2, L1 (iki faz yer değiştirir)
    ents.push(POTDEF(x, 100, n), LN(x, 100, x, 65), K(x, 60, '-Q1', `${2 * i + 1}-${2 * i + 2}`), LN(x, 55, x, 20), INS('VC_KLEMENS', x, 15, { DT: '-X1', BN: String(i + 1) }),
      LN(src, 90 - i * 5, x2, 90 - i * 5), LN(x2, 90 - i * 5, x2, 65), K(x2, 60, '-Q2', `${2 * i + 1}-${2 * i + 2}`), LN(x2, 55, x2, 45 - i * 5), LN(x2, 45 - i * 5, x, 45 - i * 5));
  });
  doc2.addEntities('x', ents);
  const sn = buildSchemNet(doc2);
  assert.deepEqual(sn.potentials.map((p) => p.name).sort(), ['L1', 'L2', 'L3']);
  assert.ok(!netFindings(sn).some((f) => f.code === 'SCHEM.KISADEVRE'));

  const short = (ents2) => { const d = new CadDocument(); d.addEntities('x', ents2); return netFindings(buildSchemNet(d)).filter((f) => f.code === 'SCHEM.KISADEVRE').length; };
  assert.equal(short([POTDEF(0, 100, 'L1'), LN(0, 100, 0, 65), K(0, 60, '-S1', '13-14', 'VC_KONTAK_NO'), LN(0, 55, 0, 45), K(0, 40, '-K1', '13-14', 'VC_KONTAK_NO'), LN(0, 35, 0, 0), POTDEF(0, 0, 'N')]), 1, 'yüksüz L – N yolu');
  assert.equal(short([POTDEF(0, 100, 'L1'), LN(0, 100, 0, 65), K(0, 60, '-S1', '13-14', 'VC_KONTAK_NO'), LN(0, 55, 0, 0), POTDEF(0, 0, 'L2')]), 1, 'iki fazı bağlayan tek kontak');
  assert.equal(short([POTDEF(0, 100, 'L1'), LN(0, 100, 50, 100), POTDEF(50, 100, 'L2')]), 1, 'telle kısa devre');
});

test('tel numarası "koru": potansiyel şemasında kopya devre ve "{POT}.{n}" alt sayacı numara yinelemez', () => {
  const run = (opt, extra) => {
    const { doc, pd1 } = makeProject();
    host(doc, pd1);
    runWireNumbering({ ...opt, place: 'wire' });
    const sn0 = buildSchemNet(doc), s = sn0.signals.find((x) => x.wires.length && !x.potential.named);
    const src = s.wires[0].doc.items.get(s.wires[0].id).e;
    pd1.addEntities('kopya', extra(src));
    return planWireNumbers(buildSchemNet(doc), { ...opt, keep: true });
  };
  const p = run({ scheme: 'potential' }, (src) => [LN(1000, 1000, 1000, 1050, { _wire: structuredClone(src._wire), uid: newUid() })]);
  const un = [...p.numbers].filter(([s]) => !s.potential.named).map(([, n]) => n).sort();
  assert.deepEqual(un, ['1', '2']);
  assert.equal(p.renewed, 1);
  const q = [...run({ scheme: 'potential', format: '{POT}.{n}' }, () => [POTDEF(1000, 1000, 'L1'), LN(1000, 1000, 1000, 1050)]).numbers.values()];
  assert.equal(new Set(q).size, q.length, q.join());
  assert.ok(q.includes('L1.5'), 'korunan L1.1 – L1.4 atlanır');
});

const form = (options = {}) => normalizeForm({ name: 'b', source: 'bom', columns: [{ field: 'description' }, { field: 'qty' }], options }).form;

test('malzeme listesi: çok öğeli cihazın ayrı katalog parçaları kaybolmaz', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [
    INS('VC_BUTON_NO', 0, 0, { DT: '-S1', BN: '13-14' }), INS('VC_LAMBA', 0, 40, { DT: '-S1', BN: 'X1-X2' }, { catalogId: 'lamba' }),
    INS('VC_BUTON_NO', 100, 0, { DT: '-S2', BN: '13-14' }, { catalogId: 'a' }), INS('VC_BUTON_NC', 100, 40, { DT: '-S2', BN: '21-22' }, { catalogId: 'b' }),
    INS('VC_BUTON_NO', 200, 0, { DT: '-S3', BN: '13-14' }, { catalogId: 'a' }), INS('VC_BUTON_NC', 200, 40, { DT: '-S3', BN: '21-22' }, { catalogId: 'a' }),
  ]);
  const rows = buildReport(form(), { doc, data: doc.vcRefdes }).rows;
  assert.deepEqual(rows.map((r) => [r.catalogId, r.qty]).sort(), [['a', 2], ['b', 1], ['lamba', 1]]);
});

test('malzeme listesi: kopyalanıp numaralanan üretilmiş devrenin koruma cihazı da sayılır', () => {
  const list = [panel('A', [cir('1', { catalogId: 'm1' }), cir('2', { catalogId: 'm1' })])];
  const { doc } = gen(list), pd = doc.paperDoc(doc.layouts[0]);
  const qty = (o) => buildReport(form(o), { doc, data: doc.vcRefdes, project: { list } }).rows.find((r) => r.catalogId === 'm1').qty;
  const opts = [{ panels: true }, { panels: true, panelMerge: 'sum' }, { panels: false }];
  assert.deepEqual(opts.map(qty), [2, 2, 2]);
  const shift = (e) => { const c = structuredClone(e); if (c.insertionPoint) c.insertionPoint.y -= 150; return { ...c, uid: newUid() }; };
  pd.commit('KOPYALA', [...pd.items.values()].filter((it) => it.e.type === 'INSERT' && /:A\/1/.test(it.e._sg || '')).map((it, i) => ({ id: 7e8 + i, before: null, after: shift(it.e) })));
  const devs = collectDevices(doc, doc.vcRefdes);
  for (const [d, ch] of assignmentChanges(planNumbering(devs, { mode: 'dupes', scope: 'project' }).assign)) d.commit('DTNUM', ch);
  assert.deepEqual(opts.map(qty), [3, 3, 3]);
  pd.undo(); pd.undo();
  assert.deepEqual(opts.map(qty), [2, 2, 2]);
});

test('klemens rayı bilerek kapatılmış yerleşimde "şemadaki cihaz yerleşimde yok" bulgusu verilmez', () => {
  const list = [panel('A', [mot('1'), cir('2')])], pn = list[0];
  const { doc } = gen(list), schem = schemForPanel(doc, pn, list);
  const A = analyzeCabinet({ pn, res: computeProject(list).get('A'), cab: { settings: { terminals: false } }, schem });
  assert.deepEqual(schemConsistency({ md: doc, pn, schem, A }).filter((f) => f.code === 'PANO.CIHAZYOK'), []);
  // yerleşimden düşen gerçek cihaz yine bildirilir
  A.pack.placed = A.pack.placed.filter((p) => p.tag !== '-Q1');
  assert.match(schemConsistency({ md: doc, pn, schem, A }).find((f) => f.code === 'PANO.CIHAZYOK').message, /-Q1$/);
});

test('aynı etiketli binlerce kopya: öğe eşlemesi karesel yavaşlamaz ve kopyalar çiftler halinde ayrılır', () => {
  const doc = new CadDocument(), n = 3000;
  doc.addEntities('x', Array.from({ length: n }, (_, i) => [INS('VC_BUTON_NO', i * 50, 0, { DT: '-S1', BN: '13-14' }), INS('VC_BUTON_NC', i * 50, 20, { DT: '-S1', BN: '21-22' }), INS('VC_BOBIN', i * 50, 90, { DT: '-K1', BN: 'A1-A2' })]).flat());
  const t0 = performance.now();
  const devs = collectDevices(doc, null), ck = checkDevices(devs);
  const ms = performance.now() - t0;
  assert.ok(ms < 4000, `${ms} ms`); // önce: yalnız 3000 bobinde ~6,5 s
  assert.deepEqual(ck.duplicates.map((d) => [d.full, d.items.length]).sort(), [['-K1', n], ['-S1', n]]);
  assert.ok(devs.filter((d) => d.elementOf).every((d) => d.pt[0] === d.elementOf.pt[0]), 'NC kontağı kendi butonuna bağlı');
});

test('sınıf adları raporda belgenin çıktı dilindedir; tablodaki her adın çeviri anahtarı ve İngilizcesi vardır', () => {
  const tbl = classTable(), en = JSON.parse(readFileSync(new URL('../src/locales/en/u-r6-pano-sema.json', import.meta.url), 'utf8'));
  for (const c of [...tbl.classes, ...tbl.subclasses]) { assert.ok(CLASS_NAMES.includes(c.ad), c.ad); assert.ok(en[c.ad], c.ad); }
  const doc = new CadDocument();
  doc.addEntities('x', [INS('VC_BOBIN', 0, 0, { DT: '-K1', BN: 'A1-A2' })]);
  const old = getOutLang();
  addCatalog('en', en);
  const f = normalizeForm({ name: 'd', source: 'devices', columns: [{ field: 'clsName' }] }).form;
  const tr = buildReport(f, { doc, data: null }).rows[0].clsName;
  try { setOutLang('en'); assert.equal(buildReport(f, { doc, data: null }).rows[0].clsName, en[tr]); } finally { setOutLang(old === 'tr' ? null : old); }
});

test('eski sürümde kaydedilmiş makro (fazları birleşik başvuru ağı) yanlış "eş yapı değil" uyarısı vermez', () => {
  const m = parseVmac(readFileSync(new URL('../data/macros/generic/yildiz-ucgen.vmac', import.meta.url), 'utf8'));
  const v = m.variants[0].key;
  assert.deepEqual(m.net[v].map((p) => p.name).filter((n) => /^L\d$/.test(n)).sort(), ['L1', 'L2', 'L3']);
  const phases = m.net[v].filter((p) => /^L\d$/.test(p.name));
  const old = structuredClone(m);
  old.net[v] = [{ name: 'L1', type: 'L', pins: phases.flatMap((p) => p.pins).sort() }, ...m.net[v].filter((p) => !phases.includes(p))];
  for (const macro of [m, old]) {
    const doc = new CadDocument();
    host(doc, doc);
    const r = placeMacro(macro, { at: { x: 30, y: 270 } });
    assert.equal(r.check.same, true, r.text);
  }
});
