// Pano / şema işinin bağımsız incelemesinde bulunan hataların gerileme testleri (docs/features/cabinet.md, schemgen.md, refdes.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { setHost } from '../src/ext-api.js';
import { newUid } from '../src/uid.js';
import { generate, circuitsFromPanels, resolveMacro, normalizeCircuit } from '../src/schemgen.js';
import { normalizeMacro } from '../src/macros.js';
import { builtinMacros } from '../src/schemgen-macros.js';
import { computeProject } from '../src/panel.js';
import { collectDevices, checkDevices, planNumbering } from '../src/devtag.js';
import { buildSchemNet, netFindings } from '../src/schemnet.js';
import { crossrefFindings } from '../src/crossref.js';
import { ercFindings } from '../src/schemrules.js';
import { buildReport, normalizeForm } from '../src/reports.js';
import { analyzeCabinet } from '../src/cabinet.js';
import { schemForPanel, schemConsistency } from '../src/cabinet/schemdev.js';
import { plcBomRows } from '../src/schembom.js';
import { addCatalog, setOutLang, getOutLang } from '../src/i18n.js';
import '../src/ext/schemgen.js';
import { runWireNumbering } from '../src/ext/schemnet.js';
import { makeProject, INS } from './schemnet-fixture.js';

const panel = (name, circuits, o = {}) => ({ name, U: 400, U1: 230, ks: 0.8, x: 0.08, method: 'C', ambient: 30, group: 1, feeder: { cable: 'NYY 5x25', L: 20, S: 25, mat: 'Cu' }, circuits, ...o });
const cir = (no, o = {}) => ({ no, desc: `D${no}`, kind: 'priz', phase: 'L1', P: 2, cos: 0.9, L: 10, S: 2.5, cable: 'NYM 3x2,5', curve: 'C', ...o });
const mot = (no, o = {}) => cir(no, { kind: 'motor', phase: '3F', P: 2.2, cos: 0.85, cable: 'NYY-J 4x2,5', curve: 'D', ...o });
const gen = (list, o = {}) => { const doc = new CadDocument(); const g = generate(doc, { circuits: circuitsFromPanels(list), panels: '*', ...o }); return { doc, g }; };
const cab = (doc, list, pn, o = {}) => { const schem = schemForPanel(doc, pn, list); return { schem, A: analyzeCabinet({ pn, res: computeProject(list).get(pn.name), cab: {}, schem, ...o }) }; };
const cons = (doc, list, pn) => { const { schem, A } = cab(doc, list, pn); return schemConsistency({ md: doc, pn, schem, A }).filter((f) => f.code !== 'PANO.KAPIYOK'); };
const placed = (A) => A.pack.placed.map((p) => p.tag).filter((x) => !x.startsWith('-X')).sort();
const native = (doc) => { const d = new CadDocument(); d.loadNative(JSON.parse(JSON.stringify(doc.toNative())), 't.vcad'); return d; };

test('no\'su boş devrenin koruma cihazı panoda iki kez yer almaz', () => {
  const list = [panel('A', [cir('', { desc: 'Priz' }), cir('', { desc: 'Lamba' }), mot('3')])];
  const { doc } = gen(list), { A } = cab(doc, list, list[0]);
  assert.deepEqual(placed(A), ['-F1', '-F2', '-F3', '-Q0', '-Q1']);
  assert.deepEqual(cons(doc, list, list[0]), []);
});

test('"/" içeren ve Latin dışı pano adları cihaz alışverişi yapmaz', () => {
  const list = [panel('A', [mot('1')]), panel('A/B', [mot('1'), mot('2')])];
  const { doc } = gen(list);
  assert.equal(cab(doc, list, list[0]).schem.circuits.size, 1);
  assert.equal(cab(doc, list, list[1]).schem.circuits.size, 2);
  for (const pn of list) assert.deepEqual(cons(doc, list, pn), []);
  // elle çizilmiş cihaz: konum "+ЩИТ" yalnız ЩИТ panosunundur
  const k = [panel('ПАНЕЛЬ', []), panel('ЩИТ', [])], d2 = new CadDocument();
  d2.addEntities('x', [INS('VC_BOBIN', 0, 0, { DT: '-K1', KONUM: '+ЩИТ' })]);
  const own = k.filter((pn) => schemForPanel(d2, pn, k)).map((p) => p.name);
  assert.ok(!own.includes('ПАНЕЛЬ'), own.join());
});

test('cetvel değişikliği: güç, kablo, faz ve KAK yakalanır; geri alınınca susar; kayıtla taşınır', () => {
  const list = [panel('A', [mot('1', { P: 15.5 }), cir('2')])];
  const { doc } = gen(list), pn = list[0];
  assert.deepEqual(cons(doc, list, pn), []);
  const chk = (i, ch, re) => {
    const old = { ...pn.circuits[i] };
    Object.assign(pn.circuits[i], ch);
    for (const d of [doc, native(doc)]) { const f = cons(d, list, pn); assert.deepEqual(f.map((x) => x.code), ['PANO.SEMAESKI'], JSON.stringify(ch)); assert.match(f[0].message, re); }
    pn.circuits[i] = old;
  };
  chk(0, { P: 5.5 }, /\b5,5 kW/); // "15,5 kW" içinde geçen "5,5 kW" güncel sayılmamalı
  chk(1, { cable: 'NYM 3x4' }, /NYM 3x4/);
  chk(1, { phase: 'L3' }, /L3/);
  chk(1, { rcd: true }, /L1 KAK/);
  chk(1, { desc: 'D' }, /A \/ 2 D/);
  assert.deepEqual(cons(doc, list, pn), []);
  // üretim kaydı olmayan belge (DXF / DWG): güç yine yakalanır
  const d3 = native(doc); d3.vcSchemgen = null;
  assert.deepEqual(cons(d3, list, pn), []);
  pn.circuits[0].P = 5.5;
  assert.match(cons(d3, list, pn)[0].message, /\b5,5 kW/);
  // sayfada elle düzeltilen yazı güncel sayılır
  const pd = doc.paperDoc(doc.layouts.find((L) => L._vcSchem));
  for (const [id, it] of [...pd.items]) if (it.e.type === 'TEXT' && it.e.text.includes('15,5 kW')) pd.commit('YAZI', [{ id, before: structuredClone(it.e), after: { ...structuredClone(it.e), text: it.e.text.replace('15,5 kW', '5,5 kW') } }]);
  assert.deepEqual(cons(doc, list, pn), []);
});

test('başlık ve gücü çizmeyen kullanıcı makrosu sürekli "eski" bulgusu vermez', () => {
  const m = structuredClone(builtinMacros().dol);
  delete m.sg; m.name = 'Sade';
  for (const x of m.entities || []) if (/\{\$/.test(x.e?.text || x.text || '')) (x.e || x).text = 'sabit';
  const lib = normalizeMacro(m);
  const list = [panel('A', [mot('1')])];
  const { doc, g } = gen(list, { library: [lib], rules: [{ id: 'k', when: { load: ['motor'] }, macro: 'Sade' }] });
  assert.deepEqual(g.warnings, []);
  assert.ok(!JSON.stringify([...doc.paperDoc(doc.layouts[0]).items.values()].map((x) => x.e.text)).includes('kW'));
  assert.deepEqual(cons(doc, list, list[0]), []);
});

test('RCBO: şemada, panoda ve malzeme listesinde tek cihaz', () => {
  const rec = { id: 'r1', kind: 'RCBO', description: 'RCBO C16', mech: { module: { count: 2 } }, source: { type: 'user' } };
  const lookup = (id) => (id === 'r1' ? rec : null);
  for (const phase of ['L1', '3F']) {
    const list = [panel('A', [cir('1', { phase, cable: phase === '3F' ? 'NYM 5x2,5' : 'NYM 3x2,5', rcd: true, catalogId: 'r1', rcdCatalogId: 'r1' })])];
    const { doc, g } = gen(list);
    assert.deepEqual(g.warnings, []);
    const devs = collectDevices(doc, doc.vcRefdes), ck = checkDevices(devs);
    assert.deepEqual([ck.duplicates.length, ck.mismatch.length, ck.missing.length], [0, 0, 0]);
    assert.equal(new Set(devs.filter((d) => d.letters === 'F').map((d) => d.full)).size, 1);
    assert.deepEqual(crossrefFindings(doc).map((f) => f.message), []);
    const sn = buildSchemNet(doc);
    assert.deepEqual([...netFindings(sn), ...ercFindings(sn)].filter((f) => f.severity === 'error').map((f) => f.message), []);
    const { A } = cab(doc, list, list[0], { lookup });
    assert.deepEqual(placed(A).filter((x) => x.startsWith('-F')), ['-F1']);
    assert.deepEqual(cons(doc, list, list[0]), []);
    const form = normalizeForm({ name: 'b', source: 'bom', columns: [{ field: 'description' }, { field: 'qty' }], options: { panels: true } }).form;
    const rows = buildReport(form, { doc, data: doc.vcRefdes, project: { list }, catalog: lookup, lookup }).rows;
    assert.ok(!rows.some((r) => /Devre kesici|Kaçak/.test(r.description)), rows.map((r) => r.description).join());
    assert.equal(rows.find((r) => r.catalogId === 'r1').qty, 1);
  }
  assert.match(resolveMacro(normalizeCircuit({ panel: 'P', no: '1', load: 'priz', phase: 'L1', rcd: true })).macro.name, /L1 KAK$/);
});

test('cetvelde katalog kaydı olan koruma cihazı malzeme listesinde ikinci kez "kaydı yok" diye sayılmaz', () => {
  const list = [panel('A', [cir('1', { rcd: true, catalogId: 'm1', rcdCatalogId: 'k1' }), cir('2')])];
  const { doc } = gen(list);
  for (const options of [{ panels: true }, { panels: true, panelMerge: 'sum' }, { panels: false }]) {
    const form = normalizeForm({ name: 'b', source: 'bom', columns: [{ field: 'description' }, { field: 'qty' }], options }).form;
    const rows = buildReport(form, { doc, data: doc.vcRefdes, project: { list } }).rows;
    assert.equal(rows.find((r) => r.catalogId === 'm1').qty, 1, JSON.stringify(options));
    assert.equal(rows.find((r) => r.catalogId === 'k1').qty, 1);
    assert.equal(rows.filter((r) => /Devre kesici/.test(r.description)).reduce((s, r) => s + r.qty, 0), 1, 'yalnız katalogsuz devre 2');
    assert.ok(!rows.some((r) => /Kaçak/.test(r.description)));
  }
});

test('etiketsiz ek cihaz şemadaki rölenin etiketini almaz', () => {
  const list = [panel('A', [mot('1', { vfd: true, P: 7.5 })])];
  const { doc } = gen(list), schem = schemForPanel(doc, list[0], list);
  const A = analyzeCabinet({ pn: list[0], res: computeProject(list).get('A'), cab: { extra: [{ name: 'Güç kaynağı', modules: 4 }] }, schem });
  const tags = A.pack.placed.map((p) => p.tag);
  assert.ok(tags.includes('-K1'));
  assert.equal(new Set(tags).size, tags.length);
});

test('ışıklı buton ve iki bobinli röle çapraz referansta "birden çok ana işlev" değildir; gerçek karışıklık bildirilir', () => {
  const codes = (ents) => { const doc = new CadDocument(); doc.addEntities('x', ents); return crossrefFindings(doc).filter((f) => /ana işlev \(/.test(f.message)).length; };
  assert.equal(codes([INS('VC_BUTON_NO', 0, 0, { DT: '-S1', BN: '13-14' }), INS('VC_LAMBA', 0, 50, { DT: '-S1', BN: 'X1-X2' })]), 0);
  assert.equal(codes([INS('VC_BOBIN', 0, 0, { DT: '-K1', BN: 'A1-A2' }), INS('VC_BOBIN', 50, 0, { DT: '-K1', BN: 'B1-B2' })]), 0);
  assert.equal(codes([INS('VC_BOBIN', 0, 0, { DT: '-K1', BN: 'A1-A2' }), INS('VC_BOBIN', 50, 0, { DT: '-K1', BN: 'A1-A2' })]), 1);
  assert.equal(codes([INS('VC_BOBIN', 0, 0, { DT: '-K1', BN: 'A1-A2' }), INS('VC_LAMBA', 50, 0, { DT: '-K1', BN: 'X1-X2' })]), 1);
});

test('DTNUM "yalnız seçim": cihazın herhangi bir öğesi seçiliyse cihaz numaralanır', () => {
  const doc = new CadDocument();
  const ids = doc.addEntities('x', [INS('VC_BUTON_NO', 0, 0, { DT: '-S1', BN: '13-14' }), INS('VC_BUTON_NC', 0, 40, { DT: '-S1', BN: '21-22' })]);
  for (const id of ids) {
    const p = planNumbering(collectDevices(doc, null), { mode: 'all', scope: 'project', start: 7, only: (d) => d.id === id });
    assert.deepEqual(p.assign.map((a) => a.dt), ['-S7', '-S7']);
  }
});

test('tel LINE → çoklu çizgi (PEDIT / JOIN) olunca etiketi kaybolmaz; bölmede eklenen etiketin kimliği vardır', () => {
  const { doc, pd1 } = makeProject();
  setHost({ modelDoc: doc, doc: pd1, renderer: { request() {} }, toast() {}, editor: { sel: new Set(), run() {} }, app: {}, project: () => ({ list: [], ext: {} }), saveProject() {}, unitMm: () => 1 });
  runWireNumbering({ scheme: 'sequential', place: 'wire' });
  const [wid, wit] = [...pd1.items.entries()].find(([, it]) => it.e.type === 'LINE' && it.e._wire?.no);
  const labels = () => [...pd1.items.values()].map((x) => x.e).filter((e) => e._wno === wit.e.uid);
  assert.equal(labels().length, 1);
  const { startPoint: a, endPoint: b, ...rest } = structuredClone(wit.e);
  pd1.commit('PEDIT', [{ id: wid, before: structuredClone(wit.e), after: null }, { id: 8e8, before: null, after: { ...rest, type: 'LWPOLYLINE', flag: 0, vertices: [{ x: a.x, y: a.y, bulge: 0 }, { x: b.x, y: b.y, bulge: 0 }] } }]);
  assert.equal(pd1.items.get(8e8).e.uid, wit.e.uid);
  assert.equal(labels().length, 1);
  pd1.undo();
  assert.equal(labels().length, 1);
  const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: 0 };
  pd1.commit('KES', [{ id: wid, before: structuredClone(wit.e), after: { ...structuredClone(wit.e), endPoint: m } }, { id: 9e8, before: null, after: { ...structuredClone(wit.e), startPoint: m, uid: newUid() } }]);
  const all = [...pd1.items.values()].map((x) => x.e.uid);
  assert.ok(all.every(Boolean)); assert.equal(new Set(all).size, all.length);
});

test('PLC kartının malzeme adı belgenin çıktı dilindedir', () => {
  const old = getOutLang();
  addCatalog('en', { 'PLC kartı': 'PLC card', 'Sayısal giriş': 'Digital input' });
  try {
    setOutLang('en');
    const [r] = plcBomRows({ stations: [], cards: [{ kind: 'DI', channels: 16, rack: 0, slot: 1 }] });
    assert.equal(r.description, 'PLC card DI 16 — Digital input');
  } finally { setOutLang(old === 'tr' ? null : old); }
});

test('malzeme listesi: uzunluğu yazılı kablolar metreyle toplanır, yazılmamış kablo adetle ayrı satırdır; kopya, silme ve geri almayı izler', () => {
  const doc = new CadDocument();
  const W = (n, len) => INS('VC_KABLO', n * 50, 0, { DT: `-W${n}`, KABLOTIP: 'NYM 3x2,5', ...(len ? { UZUNLUK: len } : {}) });
  doc.addEntities('x', [W(1, '12,5'), W(2, '7.5'), W(3)]);
  const form = normalizeForm({ name: 'b', source: 'bom', columns: [{ field: 'description' }, { field: 'qty' }, { field: 'unit' }] }).form;
  const rows = () => buildReport(form, { doc, data: doc.vcRefdes }).rows.map((r) => [r.description, r.qty, r.unit]).sort((a, b) => a[0].length - b[0].length);
  const R0 = rows();
  assert.deepEqual(R0, [['NYM 3x2,5', 20, 'm'], ['NYM 3x2,5 (uzunluk yok)', 1, 'adet']]);
  const [id] = doc.addEntities('kopya', [W(4, '5')]);
  assert.equal(rows()[0][1], 25);
  doc.commit('SİL', [{ id, before: structuredClone(doc.items.get(id).e), after: null }]);
  assert.deepEqual(rows(), R0);
  doc.undo();
  assert.equal(rows()[0][1], 25);
});

test('yanlışlıkla aynı DT verilen iki ayrı cihaz (uç adı yok) birleşmez: çakışma bildirilir, malzeme listesinde ikisi de sayılır', () => {
  const bom = (doc) => buildReport(normalizeForm({ name: 'b', source: 'bom', columns: [{ field: 'description' }, { field: 'qty' }] }).form, { doc, data: doc.vcRefdes }).rows.reduce((s, r) => s + r.qty, 0);
  const run = (...ents) => {
    const doc = new CadDocument(); doc.addEntities('x', ents);
    const devs = collectDevices(doc, null), ck = checkDevices(devs);
    return { doc, n: bom(doc), dup: ck.duplicates.length, dupes: planNumbering(devs, { mode: 'dupes' }).assign.length, multi: crossrefFindings(doc).filter((f) => f.code === 'CREF.COKANA' || /2 ana işlev/.test(f.message)).length };
  };
  const mcb = (x, y, o) => INS('VC_KORUMA_TETIK', x, y, { DT: '-F2', KONTAKLAR: '3P', ...o }), rcd = (x, y, o) => INS('VC_KAK_TETIK', x, y, { DT: '-F2', ...o });
  const size = Math.abs(mcb(0, 0).xScale ?? 1);
  const two = (r, m) => assert.deepEqual([r.n, r.dup, r.dupes, r.multi], [2, 1, 1, 1], m);
  const one = (r, m) => assert.deepEqual([r.n, r.dup, r.dupes, r.multi], [1, 0, 0, 0], m);
  two(run(mcb(0, 0), rcd(60 * size, 0, { KONTAKLAR: '4P' })), 'uzakta, kutup çelişir');
  two(run(mcb(0, 0), rcd(60 * size, 0)), 'uzakta');
  two(run(mcb(0, 0), rcd(0, -0.8 * size, { KONTAKLAR: '4P' })), 'bitişik ama kutup sayısı farklı');
  two(run(mcb(0, 0), rcd(0, -2 * size)), 'besleme şemasındaki ayrı KAK aralığı');
  one(run(mcb(0, 0), rcd(0, -0.8 * size)), 'elle çizilmiş RCBO');
  one(run(mcb(0, 0, { KONTAKLAR: '3P+N' }), rcd(0, -0.8 * size, { KONTAKLAR: '4P' })), '3P+N = 4P');
  // buton + lamba: uçları yazılı ışıklı buton her yerde tek; uçsuz ve uzakta iki cihaz
  const S = { DT: '-S1' };
  two(run(INS('VC_BUTON_NO', 0, 0, S), INS('VC_LAMBA', 60 * size, 0, S)), 'buton + lamba');
  one(run(INS('VC_BUTON_NO', 0, 0, S), INS('VC_LAMBA', size, 0, S)), 'bitişik ışıklı buton');
  one(run(INS('VC_BUTON_NO', 0, 0, { ...S, BN: '13-14' }), INS('VC_LAMBA', 60 * size, 0, { ...S, BN: 'X1-X2' })), 'uçları ayrık');
  // ayrı paftalarda aynı yerde
  const list = [panel('A', [cir('1', { phase: '3F', cable: 'NYM 5x2,5', rcd: true })])], { doc } = gen(list);
  const pd = doc.paperDoc(doc.layouts[0]);
  const it = [...pd.items.values()].find((x) => x.e.name === 'VC_KAK_TETIK'), f1 = [...pd.items.values()].find((x) => x.e.name === 'VC_KORUMA_TETIK');
  assert.notEqual(f1.e.attribs.find((a) => a.tag === 'DT').text, it.e.attribs.find((a) => a.tag === 'DT').text);
  const e = structuredClone(it.e); e.attribs.find((a) => a.tag === 'DT').text = f1.e.attribs.find((a) => a.tag === 'DT').text;
  pd.commit('DT', [{ id: it.id ?? it.e.id ?? [...pd.items].find(([, x]) => x === it)[0], before: structuredClone(it.e), after: e }]);
  assert.equal(checkDevices(collectDevices(doc, doc.vcRefdes)).duplicates.length, 1, 'üretilen devrede KAK\'a MCB etiketi verilirse bildirilir');
  // kutup sayıları eşitken de: aynı devrede olmak iki ayrı cihazı birleştirmez
  const poles = structuredClone(f1.e), pid = [...pd.items].find(([, x]) => x.e.name === 'VC_KORUMA_TETIK')[0];
  const before = structuredClone(poles); poles.attribs.find((a) => a.tag === 'KONTAKLAR').text = '4P';
  pd.commit('KUTUP', [{ id: pid, before, after: poles }]);
  assert.equal(checkDevices(collectDevices(doc, doc.vcRefdes)).duplicates.length, 1, 'aynı devrede 4P kesici + 4P KAK');
});

test('aynı DT\'li uzak kopya, bitişik çizilmiş RCBO öğelerinin birleşmesini engellemez (sıra bağımsız)', () => {
  const mcb = (x) => INS('VC_KORUMA_TETIK', x, 0, { DT: '-F2', KONTAKLAR: '3P' }), size = Math.abs(mcb(0).xScale ?? 1);
  const rcd = (x) => INS('VC_KAK_TETIK', x, -0.8 * size, { DT: '-F2' });
  for (const ents of [[mcb(0), mcb(60 * size), rcd(60 * size)], [mcb(60 * size), rcd(60 * size), mcb(0)], [rcd(60 * size), mcb(0), mcb(60 * size)]]) {
    const doc = new CadDocument(); doc.addEntities('x', ents);
    const devs = collectDevices(doc, null), el = devs.filter((d) => d.elementOf);
    assert.equal(el.length, 1); assert.equal(el[0].pt[0], el[0].elementOf.pt[0]);
    assert.equal(devs.length - el.length, 2);
  }
});
