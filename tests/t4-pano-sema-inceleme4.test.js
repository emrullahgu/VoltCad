// Pano / şema işinin dördüncü bağımsız incelemesinde bulunan hataların gerileme testleri (docs/features/vwire.md, refdes.md, schemnet.md, schemgen.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, h, El } from './_dom.js';

const { body } = installDom();
const { CadDocument } = await import('../src/document.js');
const { registry, setHost } = await import('../src/ext-api.js');
const { computeFor, exportWireList, stateOf } = await import('../src/ext/vwire.js');
const { runGenerate } = await import('../src/ext/schemgen.js');
await import('../src/ext/refdes.js');
await import('../src/ext/schemnet.js');
const { getTag, setTag } = await import('../src/devtag.js');
const { crossrefFindings } = await import('../src/crossref.js');
const { emptyData, upsertNode } = await import('../src/projstruct.js');

const panel = (name, circuits, o = {}) => ({ name, U: 400, U1: 230, ks: 0.8, x: 0.08, method: 'C', ambient: 30, group: 1, feeder: { cable: 'NYY 5x25', L: 20, S: 25, mat: 'Cu' }, circuits, ...o });
const mot = (no, o = {}) => ({ no, desc: `D${no}`, kind: 'motor', phase: '3F', P: 2.2, cos: 0.85, L: 10, S: 2.5, cable: 'NYY-J 4x2,5', curve: 'D', ...o });

/** Komut katmanı: gerçek pencere kodu sahte DOM üzerinde çalışır; fill(form) kullanıcının girdisidir */
function rig(list = [], doc = new CadDocument()) {
  const toasts = [], app = { inLayout: false, layoutIndex: -1 }, dlgEl = new El('dialog');
  app.setLayout = (i) => { app.inLayout = i >= 0; app.layoutIndex = i; ed.sel.clear(); };
  const ed = { sel: new Set(), selectionChanged() {}, run() {}, get doc() { return app.inLayout ? doc.paperDoc(doc.layouts[app.layoutIndex]) : doc; } };
  const project = { list, cur: 0, ext: {} };
  const R = { doc, app, ed, toasts, list, fill: null, form: null };
  R.H = {
    app, editor: ed, renderer: { request() {} }, h, $: () => dlgEl, get doc() { return ed.doc; }, modelDoc: doc, toast: (m) => toasts.push(m), project: () => project, saveProject() {}, saveBlob: async () => {}, renderLayers() {}, unitMm: () => 1,
    openDlg: (build) => new Promise((res) => { const f = new El('form'); body.append(f); build(f, res, () => f.remove()); R.form = f; R.fill?.(f); }),
  };
  setHost(R.H);
  R.ents = (d = ed.doc) => [...d.items.entries()].map(([id, it]) => [id, it.e]);
  R.of = (dt) => R.ents().filter(([, e]) => getTag(e, 'DT') === dt);
  R.coil = (dt) => R.of(dt).find(([, e]) => e.name === 'VC_BOBIN')[0];
  R.act = async (name, fill) => { R.fill = fill; registry.actions[name](ed, {}); await wait(); return toasts.at(-1); };
  return R;
}
const wait = () => new Promise((r) => { setTimeout(r, 20); });
const press = (f, text) => [...f.walk()].filter((e) => e.tagName === 'BUTTON' && e.textContent === text).at(-1).click();
const inputs = (f) => [...f.walk()].filter((e) => e.tagName === 'INPUT');
const wireText = (V) => V.R.wires.map((w) => `${w.from.tag}:${w.from.pin}→${w.to.tag}:${w.to.pin}`);
const warnings = (doc) => crossrefFindings(doc).filter((f) => f.severity !== 'info').map((f) => f.message);

test('tel listesi: şemada hiç cihazı olmayan panonun ana şalterine öteki panonun aynı etiketli kontaktörünün teli yazılmaz', () => {
  const R = rig([panel('MCC', [mot('1')]), panel('TP2', [mot('1')])]);
  runGenerate({ panels: ['MCC'] }, R.H);
  const B = computeFor(R.list[1], R.doc);
  assert.equal(B.A.schem, null);
  assert.ok(B.A.devices.some((d) => d.tag === '-Q1'), 'TP2 ana şalteri -Q1');
  assert.deepEqual(wireText(B), []);
  assert.ok(wireText(computeFor(R.list[0], R.doc)).includes('-Q1:14→-Q1:A1'));
});

test('tel listesi: iki panonun kontaktörüne de elle -Q1 verilmişse her pano yalnız kendi devresinin telini alır', () => {
  const R = rig([panel('MCC', [mot('1')]), panel('TP2', [mot('1')])]);
  runGenerate({}, R.H);
  const before = [0, 1].map((i) => computeFor(R.list[i], R.doc).conns.length);
  for (const L of R.doc.layouts) for (const [, e] of R.ents(R.doc.paperDoc(L))) if (e.type === 'INSERT' && getTag(e, 'DT') === '-Q2') setTag(e, 'DT', '-Q1');
  const uids = new Map();
  for (const L of R.doc.layouts) for (const [, e] of R.ents(R.doc.paperDoc(L))) if (e.uid && e._sg) uids.set(e.uid, e._sg.includes('TP2') ? 'TP2' : 'MCC');
  for (const [i, name] of [[0, 'MCC'], [1, 'TP2']]) {
    const owners = new Set(computeFor(R.list[i], R.doc).conns.flatMap((c) => [c.from.uid, c.to.uid]).map((u) => uids.get(u)));
    assert.deepEqual([...owners], [name]);
    assert.ok(computeFor(R.list[i], R.doc).conns.length >= before[i] - 2);
  }
});

test('DTATA çoklu seçim: konum verilince seçilmeyen kontaklar da bobinlerini izler; tek geri alma', async () => {
  const R = rig([panel('MCC', [mot('1'), mot('2')])]);
  runGenerate({}, R.H);
  R.app.setLayout(0);
  const snap = () => JSON.stringify(R.ents().map(([id, e]) => [id, getTag(e, 'DT'), getTag(e, 'KONUM')])), s0 = snap();
  for (const q of ['-Q1', '-Q2']) R.ed.sel.add(R.coil(q));
  await R.act('refdesTag', (f) => { inputs(f)[2].value = '+MCC'; press(f, 'Tamam'); });
  for (const q of ['-Q1', '-Q2']) assert.deepEqual(R.of(q).map(([, e]) => getTag(e, 'KONUM')), Array(5).fill('+MCC'), q);
  assert.deepEqual(warnings(R.doc), []);
  R.ed.doc.undo();
  assert.equal(snap(), s0);
});

test('DTATA: kilitli olduğu için eski etikette kalan kontak bildirilir', async () => {
  const R = rig([panel('MCC', [mot('1')])]);
  runGenerate({}, R.H);
  R.app.setLayout(0);
  R.of('-Q1').find(([, e]) => e.name !== 'VC_BOBIN')[1]._dtLock = true;
  R.ed.sel.add(R.coil('-Q1'));
  const msg = await R.act('refdesTag', (f) => { inputs(f)[0].value = '-Q9'; press(f, 'Tamam'); });
  assert.equal(msg, 'Etiket: -Q9 · 1 kilitli kontak / öğe eski etiketinde kaldı');
  assert.equal(R.of('-Q1').length, 1);
});

test('DTATA çoklu seçim: farklı sınıf harfleri, alan boş bırakılınca silinmez', async () => {
  const R = rig([panel('MCC', [mot('1'), mot('2')])]);
  runGenerate({}, R.H);
  R.app.setLayout(0);
  const ids = ['-Q1', '-Q2'].map(R.coil), cls = () => ids.map((id) => R.ed.doc.items.get(id).e._dtClass);
  R.ed.doc.items.get(ids[0]).e._dtClass = 'QA';
  for (const id of ids) R.ed.sel.add(id);
  await R.act('refdesTag', (f) => { inputs(f)[1].value = '=KUM'; press(f, 'Tamam'); });
  assert.deepEqual(cls(), ['QA', undefined]);
  for (const id of ids) R.ed.sel.add(id);
  await R.act('refdesTag', (f) => { inputs(f)[3].value = 'K'; press(f, 'Tamam'); });
  assert.deepEqual(cls(), ['K', 'K']);
  for (const id of ids) R.ed.sel.add(id);
  await R.act('refdesTag', (f) => { inputs(f)[3].value = ''; press(f, 'Tamam'); });
  assert.deepEqual(cls(), [undefined, undefined], 'ortak değer silinebilir');
});

test('YAPI: konum kodu yeniden adlandırılınca kontaklar bobinle birlikte yeni kodu alır', async () => {
  const R = rig([panel('MCC', [mot('1')])]);
  runGenerate({}, R.H);
  for (const [, e] of R.ents(R.doc.paperDoc(R.doc.layouts[0]))) if (getTag(e, 'DT') === '-Q1') setTag(e, 'KONUM', '+TP1');
  R.doc.vcRefdes = { ...emptyData(), ...(R.doc.vcRefdes || {}) };
  upsertNode(R.doc.vcRefdes, '+', 'TP1', '');
  assert.deepEqual(warnings(R.doc), []);
  const tab = new El('div'); body.append(tab);
  registry.tabs.find((x) => x.key === 'refdes').render(tab);
  R.fill = (f) => { inputs(f)[0].value = 'TP9'; press(f, 'Tamam'); };
  [...tab.walk()].find((e) => e.tagName === 'CODE' && e.textContent === '+TP1').parentNode.click();
  await wait();
  R.app.setLayout(0);
  assert.deepEqual(R.of('-Q1').map(([, e]) => getTag(e, 'KONUM')), Array(5).fill('+TP9'));
  assert.deepEqual(warnings(R.doc), []);
});

test('boş bırakılan alan 0 sayılmaz: SAYFA ızgarası, DTNUM, TELNUM ve KLEMENS başlangıcı', async () => {
  const R = rig([panel('MCC', [mot('1'), mot('2', { kind: 'priz', phase: 'L1', cable: 'NYM 3x2,5', curve: 'C' })])]);
  runGenerate({}, R.H);
  R.app.setLayout(0);
  const num = (f) => inputs(f).filter((i) => i.getAttribute('type') === 'number');
  await R.act('refdesSheet', (f) => { const [cols, rows] = num(f); cols.value = ''; rows.value = ''; press(f, 'Tamam'); });
  const g = R.doc.vcRefdes.sheets[R.doc.layouts[0].name].grid;
  assert.deepEqual([g.cols, g.rows], [8, 6]);

  await R.act('schemWireNum', (f) => { num(f)[0].value = ''; press(f, 'Numarala'); });
  const nos = new Set(R.ents().map(([, e]) => e._wire?.no).filter(Boolean));
  assert.ok(nos.has('1') && !nos.has('0'), [...nos].join());

  await R.act('schemTerminals', (f) => { num(f)[0].value = ''; press(f, 'Diziyi numarala'); });
  const bn = R.ents().filter(([, e]) => e.name === 'VC_KLEMENS').map(([, e]) => getTag(e, 'BN'));
  assert.ok(bn.includes('1') && !bn.includes('0'), bn.join());

  await R.act('refdesNumber', (f) => { const m = [...f.walk()].filter((e) => e.tagName === 'SELECT').find((s) => [...s.walk()].some((o) => o.getAttribute('value') === 'dupes')); m.value = 'all'; num(f)[0].value = ''; num(f)[0].fire('input'); press(f, 'Uygula'); });
  assert.equal(R.doc.vcRefdes.dt.start, 1);
  assert.equal(R.of('-Q0').length, 0);
});

test('TELNUM penceresi: {n} belirteci sinyal sayısıyla değiştirilmez', async () => {
  const R = rig([panel('MCC', [mot('1')])]);
  runGenerate({}, R.H);
  await R.act('schemWireNum', (f) => press(f, 'Vazgeç'));
  assert.match(R.form.textContent, /^Tel numaralama \(TELNUM\)\d+ sinyal · \d+ tel\. Belirteçler: \{N\} sayaç, \{n\} alt sayaç,/);
});

test('TELOZELLIK: anlaşılmayan kesit kayıtlı kesiti silmez; 0 siler', async () => {
  const R = rig([panel('MCC', [mot('1')])]);
  runGenerate({}, R.H);
  R.app.setLayout(0);
  const [id] = R.ents().find(([, e]) => ['LINE', 'LWPOLYLINE'].includes(e.type) && e._wire !== undefined) || R.ents().find(([, e]) => ['LINE', 'LWPOLYLINE'].includes(e.type) && /KUMANDA|GUC|GÜÇ/.test(e.layer));
  const run = async (v) => { R.ed.sel.add(id); await R.act('schemWireProp', (f) => { inputs(f)[0].value = v; press(f, 'Uygula'); }); return R.ed.doc.items.get(id).e._wire?.cs; };
  assert.equal(await run('2,5'), 2.5);
  assert.equal(await run('2.5mm'), 2.5);
  assert.match(R.toasts.at(-1), /Kesit anlaşılamadı: "2\.5mm"/);
  assert.equal(await run('-1'), 2.5);
  assert.equal(await run('0'), undefined);
});

test('SEMAURET özeti: çapraz referans denetimi çalışmadıysa "temiz" yazmaz', () => {
  const R = rig([panel('MCC', [mot('1')])]);
  let broken = false;
  R.app.renderLayoutTabs = () => { broken = true; };
  const real = R.doc.vcCrossref;
  Object.defineProperty(R.doc, 'vcCrossref', { configurable: true, get() { if (broken) throw new Error('bozuk ayar'); return real; }, set() {} });
  const warn = console.warn; console.warn = () => {};
  let r;
  try { r = runGenerate({}, R.H); } finally { console.warn = warn; }
  assert.match(r.text, /çapraz referans kontrol edilemedi/);
  assert.doesNotMatch(r.text, /temiz/);
});

test('TELLISTESI: SANALKABLO açılmamış pano boş çıkmaz; listeye giremeyen teller söylenir', async () => {
  const R = rig([panel('MCC', [mot('1')]), panel('TP2', [mot('1')])]);
  runGenerate({}, R.H);
  stateOf(R.list[0]);
  const want = computeFor(R.list[1], R.doc, {}).R.wires.length;
  assert.ok(want > 0);
  const rep = await exportWireList('xlsx', 'TP2', R.H);
  assert.equal(rep.rows.length, want);
  assert.doesNotMatch(R.toasts.at(-1), /TEL\.YOL/);
  Object.assign(stateOf(R.list[1]).settings, { maxReach: 0, jumperMax: 0 });
  await exportWireList('xlsx', 'TP2', R.H);
  assert.match(R.toasts.at(-1), /\d+ tel yönlendirilemedi \(TEL\.YOL\)$/);
});
