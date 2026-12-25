// Pano / şema işinin üçüncü bağımsız incelemesinde bulunan hataların gerileme testleri (docs/features/vwire.md, refdes.md, schemnet.md, schemgen.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom, h, El } from './_dom.js';
import { budget } from './_env.js';

const { body } = installDom();
const { CadDocument } = await import('../src/document.js');
const { registry, setHost } = await import('../src/ext-api.js');
const { computeFor } = await import('../src/ext/vwire.js');
const { runGenerate, toggleLock } = await import('../src/ext/schemgen.js');
const { runWireNumbering } = await import('../src/ext/schemnet.js');
await import('../src/ext/refdes.js');
const { getTag, collectDevices, checkDevices } = await import('../src/devtag.js');
const { crossrefFindings } = await import('../src/crossref.js');
const { connectionsFromSchemNet } = await import('../src/cabinet/vwire.js');
const { buildSchemNet } = await import('../src/schemnet.js');
const { schemModel, schemRows } = await import('../src/schemrules.js');
const { formatNo, planWireNumbers } = await import('../src/wirenum.js');
const { natural } = await import('../src/refdes.js');
const { parseVmac } = await import('../src/macros.js');
const { placeMacro } = await import('../src/ext/macros.js');
const { analyzeFor } = await import('../src/ext/cabinet.js');
const { addCatalog, setOutLang, getOutLang } = await import('../src/i18n.js');
const { analyzeCabinet } = await import('../src/cabinet.js');
const { computeProject } = await import('../src/panel.js');
const { makeProject } = await import('./schemnet-fixture.js');

const panel = (name, circuits, o = {}) => ({ name, U: 400, U1: 230, ks: 0.8, x: 0.08, method: 'C', ambient: 30, group: 1, feeder: { cable: 'NYY 5x25', L: 20, S: 25, mat: 'Cu' }, circuits, ...o });
const cir = (no, o = {}) => ({ no, desc: `D${no}`, kind: 'priz', phase: 'L1', P: 2, cos: 0.9, L: 10, S: 2.5, cable: 'NYM 3x2,5', curve: 'C', ...o });
const mot = (no, o = {}) => cir(no, { kind: 'motor', phase: '3F', P: 2.2, cos: 0.85, cable: 'NYY-J 4x2,5', curve: 'D', ...o });

/** Komut katmanı: gerçek diyalog kodu sahte DOM üzerinde çalışır; fill(form) kullanıcının girdisidir */
function rig(list = [], doc = new CadDocument()) {
  const toasts = [], app = { inLayout: false, layoutIndex: -1 }, dlgEl = new El('dialog');
  app.setLayout = (i) => { app.inLayout = i >= 0; app.layoutIndex = i; ed.sel.clear(); };
  const ed = { sel: new Set(), selectionChanged() {}, run() {}, get doc() { return app.inLayout ? doc.paperDoc(doc.layouts[app.layoutIndex]) : doc; } };
  const project = { list, cur: 0, ext: {} };
  const R = { doc, app, ed, toasts, list, fill: null };
  R.H = {
    app, editor: ed, renderer: { request() {} }, h, $: () => dlgEl, get doc() { return ed.doc; }, modelDoc: doc, toast: (m) => toasts.push(m), project: () => project, saveProject() {}, unitMm: () => 1,
    openDlg: (build) => new Promise((res) => { const f = new El('form'); body.append(f); build(f, res, () => f.remove()); R.fill?.(f); }),
  };
  setHost(R.H);
  R.ents = () => [...ed.doc.items.entries()].map(([id, it]) => [id, it.e]);
  R.act = async (name, fill) => { R.fill = fill; registry.actions[name](ed, {}); await new Promise((r) => { setTimeout(r, 20); }); return toasts.at(-1); };
  return R;
}
const press = (f, text) => [...f.walk()].filter((e) => e.tagName === 'BUTTON' && e.textContent === text).at(-1).click();
const inputs = (f) => [...f.walk()].filter((e) => e.tagName === 'INPUT');
const wireText = (V) => V.R.wires.map((w) => `${w.from.tag}:${w.from.pin}→${w.to.tag}:${w.to.pin}`);

test('iki panolu projede imalat tel listesi: bir panonun telleri ötekinin aynı etiketli cihazına bağlanmaz', () => {
  for (const byPanel of [true, false]) { // ayrı bara zinciri ve ortak bara
    const list = [panel('MCC', [mot('1'), cir('4')]), panel('TP2', [cir('1'), mot('2')], { parent: 'MCC' })];
    const R = rig(list);
    runGenerate({ settings: { byPanel } }, R.H);
    const [A, B] = list.map((pn) => computeFor(pn, R.doc));
    // elle: TP2'de priz (-F3, -X2) ve motor (-F4, -Q2) devresi vardır; -Q1 MCC'nin kontaktörüdür
    assert.deepEqual(wireText(B).filter((x) => /-(Q1|F1|F2|X1|S1|S2|M1):/.test(x)), [], `byPanel ${byPanel}`);
    assert.ok(wireText(B).includes('-Q2:14→-Q2:A1') && wireText(B).includes('-F3:1→-F4:1'), wireText(B).join(' | '));
    assert.deepEqual(wireText(A).filter((x) => /-(Q2|F3|F4|X2):/.test(x)), []);
    assert.ok(wireText(A).includes('-Q1:14→-Q1:A1'));
    for (const V of [A, B]) assert.ok(V.R.findings.every((f) => /^-S\d/.test(f.message)), V.R.findings.map((f) => f.message).join('\n')); // yalnız kendi kapı butonları
    // ana şalterin etiketi öteki panonun şemadaki kontaktörüyle aynı olamaz
    const main = analyzeFor(list[1]).devices.find((d) => d.key === 'main');
    assert.equal(main.tag, '-Q0');
  }
});

test('connectionsFromSchemNet skip: atlanan işlev zinciri koparmaz', () => {
  const { doc } = makeProject(), sn = buildSchemNet(doc);
  const skip = (f) => f.dt === '-H1';
  const all = connectionsFromSchemNet(sn), some = connectionsFromSchemNet(sn, { skip });
  assert.ok(all.some((c) => [c.from.tag, c.to.tag].includes('-H1')));
  assert.ok(!some.some((c) => [c.from.tag, c.to.tag].includes('-H1')));
  assert.ok(some.length > 0 && some.length < all.length);
});

test('DTATA: bobine konum verilince kontakları da izler; DT ile birlikte değişince de kopmaz; tek geri alma', async () => {
  const R = rig([panel('MCC', [mot('1'), mot('2')])]);
  runGenerate({}, R.H);
  R.app.setLayout(0);
  const of = (dt) => R.ents().filter(([, e]) => getTag(e, 'DT') === dt);
  const tags = () => R.ents().filter(([, e]) => e.type === 'INSERT').map(([id, e]) => `${id}|${getTag(e, 'DT') || ''}|${getTag(e, 'KONUM') || ''}|${getTag(e, 'ISLEV') || ''}`).join();
  const s0 = tags();
  for (const [dt, loc] of [['-Q50', '+MCC'], ['-Q1', '+MCC'], ['-Q50', '']]) {
    R.ed.sel.clear(); R.ed.sel.add(of('-Q1').find(([, e]) => e.name === 'VC_BOBIN')[0]);
    await R.act('refdesTag', (f) => { const i = inputs(f); i[0].value = dt; i[2].value = loc; press(f, 'Tamam'); });
    assert.equal(R.toasts.at(-1), `Etiket: ${dt}`);
    assert.deepEqual(of(dt).map(([, e]) => getTag(e, 'KONUM') || ''), Array(5).fill(loc), '3 ana kontak + yardımcı kontak + bobin');
    assert.deepEqual(crossrefFindings(R.doc).filter((f) => f.severity !== 'info').map((f) => f.message), []);
    R.ed.doc.undo();
    assert.equal(tags(), s0);
  }
});

test('SEMAURET özeti: elle değiştirilen sayfa "kilitli" diye, üzerindeki devre "atlandı" diye bildirilmez; silinen tel numaraları söylenir', () => {
  const R = rig([panel('A', [mot('1'), cir('2')]), panel('B', [mot('1')])]);
  const first = runGenerate({}, R.H).text;
  assert.doesNotMatch(first, /TELNUM|korundu|atlandı/);
  runWireNumbering({ scheme: 'sequential', place: 'wire' }, R.H);
  R.app.setLayout(0);
  R.ed.doc.addEntities('not', [{ type: 'TEXT', layer: '0', text: 'not', startPoint: { x: 50, y: 50, z: 0 }, textHeight: 3 }]);
  R.app.setLayout(-1);
  const edited = runGenerate({}, R.H).text;
  assert.match(edited, /elle değiştirilmiş 1 sayfa korundu \(SEMA-1\)/);
  assert.match(edited, /tel numarası kalmadı — TELNUM çalıştırın/);
  assert.doesNotMatch(edited, /kilitli|atlandı/);
  R.doc.undo();
  R.app.setLayout(1); toggleLock(true, R.H); R.app.setLayout(-1);
  assert.match(runGenerate({}, R.H).text, /1 kilitli sayfa korundu \(SEMA-2\) · elle değiştirilmiş 1 sayfa korundu \(SEMA-1\)/);
});

test('TELNUM biçimi: {N:3} DTNUM\'daki gibi başa sıfır ekler, tellere düz yazı olarak basılmaz', () => {
  assert.equal(formatNo('W{N:3}', { N: 7 }), 'W007');
  assert.equal(formatNo('{POT}.{n:2}', { POT: 'L1', n: 4 }), 'L1.04');
  assert.equal(formatNo('{N:2}-{S}', { N: 123, S: 5 }), '123-5');
  const { doc } = makeProject();
  const p = planWireNumbers(buildSchemNet(doc), { scheme: 'sequential', format: '{N:3}', keep: false });
  const nos = [...new Set(p.numbers.values())];
  assert.deepEqual(p.warnings, []);
  assert.ok(nos.every((n) => /^\d{3}$/.test(n)), nos.join());
  assert.equal(nos.length, [...p.numbers].length);
});

test('jenerik DOL makrosu yerleştirilince cihaz etiketi denetimi temizdir (lamba sınıf P)', () => {
  for (const file of ['dol-yolverme', 'yildiz-ucgen', 'priz-devresi']) {
    const R = rig();
    placeMacro(parseVmac(readFileSync(new URL(`../data/macros/generic/${file}.vmac`, import.meta.url), 'utf8')), { at: { x: 0, y: 0 } }, R.H);
    const ck = checkDevices(collectDevices(R.doc, null));
    assert.deepEqual([ck.mismatch.map((x) => x.dev.dt), ck.duplicates.length, ck.invalid.length], [[], 0, 0], file);
  }
});

test('pano malzeme adı bütünüyle belgenin çıktı dilindedir (katalog, ek cihaz)', () => {
  const old = getOutLang(), list = [panel('A', [cir('1', { catalogId: 'm1' })])];
  const lookup = (id) => (id === 'm1' ? { id, kind: 'MCB', mech: { module: { count: 1 } }, source: { type: 'user' } } : null);
  addCatalog('en', { 'katalog {id}': 'catalogue {id}', 'Ek cihaz': 'Additional device' });
  try {
    setOutLang('en');
    const A = analyzeCabinet({ pn: list[0], res: computeProject(list).get('A'), cab: { extra: [{ modules: 2 }] }, lookup });
    assert.match(A.devices.find((d) => d.key.startsWith('c:')).bom, / — catalogue m1$/);
    assert.equal(A.devices.find((d) => d.key.startsWith('e:')).label, 'Additional device');
  } finally { setOutLang(old === 'tr' ? null : old); }
});

test('tel listesi ve klemens planı: büyük projede doğal sıralama darboğaz değildir', () => {
  const list = Array.from({ length: 6 }, (_, p) => panel(`P${p}`, Array.from({ length: 40 }, (__, i) => (i % 2 ? mot(String(i + 1)) : cir(String(i + 1))))));
  const R = rig(list);
  runGenerate({}, R.H);
  const M = schemModel(R.doc), t0 = performance.now(), rows = schemRows(M), ms = performance.now() - t0;
  assert.ok(rows.wires.length > 1500);
  assert.ok(ms < budget(700), `${ms} ms`); // önce ~1,3 s, şimdi ~50 ms
  assert.deepEqual(['-F10', '-f2', '-İ1', '-I1', '-Ş1', '-S1', '-F2'].sort(natural), ['-F10', '-f2', '-İ1', '-I1', '-Ş1', '-S1', '-F2'].sort((a, b) => a.localeCompare(b, 'tr', { numeric: true, sensitivity: 'base' })));
});
