// SEMAURET inceleme düzeltmeleri: pano kapsamı (seçilmeyen panonun sayfası silinmez), sekme sırası (kilitli sayfa ortada),
// boş üretimde geri alma adımı yok, frekans dönüştürücü makrosunda çalıştırma girişi (src/schemgen.js, src/schemgen-macros.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { setHost } from '../src/ext-api.js';
import { getTag, DT_TAG } from '../src/devtag.js';
import { buildSchemNet, netFindings } from '../src/schemnet.js';
import { crossrefFindings } from '../src/crossref.js';
import { examplePanel } from '../src/panel.js';
import { generate, circuitsFromPanels, scanGenerated, setPageLock } from '../src/schemgen.js';
import { builtinMacros } from '../src/schemgen-macros.js';
import * as X from '../src/ext/schemgen.js';
import '../src/ext/refdes.js';

const SIX = [
  { panel: 'MCC-1', no: '1', name: 'Pompa 1', load: 'motor', pKw: 5.5 },
  { panel: 'MCC-1', no: '2', name: 'Pompa 2', load: 'motor', pKw: 7.5 },
  { panel: 'MCC-1', no: '3', name: 'Fan', load: 'motor', pKw: 11 },
  { panel: 'MCC-1', no: '4', name: 'Kompresör', load: 'motor', pKw: 15 },
  { panel: 'MCC-1', no: '5', name: 'Karıştırıcı', load: 'motor', pKw: 2.2 },
  { panel: 'MCC-1', no: '6', name: 'Besleme pompası', load: 'motor', pKw: 30, vfd: true },
];
const twoPanels = () => {
  const a = examplePanel(); a.name = 'TP-1';
  const b = examplePanel(); b.name = 'TP-2'; b.circuits = [{ no: '1', desc: 'Pompa', kind: 'motor', P: 7.5 }];
  return [a, b];
};
const names = (md) => md.layouts.map((L) => L.name);

test('kapsam: yalnız bir pano yeniden üretilince öteki panonun sayfası silinmez', () => {
  const [a, b] = twoPanels();
  const md = new CadDocument();
  generate(md, { circuits: circuitsFromPanels([a, b]) });
  assert.deepEqual(names(md), ['SEMA-1', 'SEMA-2']);
  const L2 = md.layouts[1];
  const r = generate(md, { circuits: circuitsFromPanels([a, b], { only: ['TP-1'] }) }, { lead: md });
  assert.deepEqual(r.removed, ['SEMA-1']);
  assert.deepEqual(r.kept, ['SEMA-2']);
  assert.ok(md.layouts.includes(L2), 'TP-2 paftası aynı nesne');
  assert.deepEqual(names(md), ['SEMA-1', 'SEMA-2']);
  assert.ok(r.pages.every((p) => p.group === 'TP-1'));
  // korunan sayfa kilitlenmez: bütün panolarla üretimde yenilenir
  assert.equal(md.vcSchemgen.pages.find((p) => p.name === 'SEMA-2').locked, false);
  assert.deepEqual(crossrefFindings(md).map((f) => f.code), []);
  const r2 = generate(md, { circuits: circuitsFromPanels([a, b]) }, { lead: md });
  assert.deepEqual(r2.removed.sort(), ['SEMA-1', 'SEMA-2']);
  assert.deepEqual(r2.kept, []);
  // '*' kapsamı: devre listesinde olmayan panonun sayfası da kalkar (eski davranış)
  const r3 = generate(md, { circuits: circuitsFromPanels([a]), panels: '*' }, { lead: md });
  assert.deepEqual(r3.removed.sort(), ['SEMA-1', 'SEMA-2']);
  assert.deepEqual(names(md), ['SEMA-1']);
  // açık kapsam dizisi: TP-2 seçili ama devresi yok → sayfası kalkar
  const md2 = new CadDocument();
  generate(md2, { circuits: circuitsFromPanels([a, b]) });
  const r4 = generate(md2, { circuits: circuitsFromPanels([a]), panels: ['TP-1', 'TP-2'] }, { lead: md2 });
  assert.deepEqual(r4.removed.sort(), ['SEMA-1', 'SEMA-2']);
});

test('kapsam: karışık sayfa (her pano yeni sayfadan kapalı) korunur, seçilen devreleri yinelenmez', () => {
  const [a, b] = twoPanels();
  a.circuits = a.circuits.slice(0, 1);
  const md = new CadDocument();
  const s = { byPanel: false };
  generate(md, { circuits: circuitsFromPanels([a, b]), settings: s });
  assert.equal(md.layouts.length, 1);
  const L = md.layouts[0];
  const r = generate(md, { circuits: circuitsFromPanels([a, b], { only: ['TP-1'] }), settings: s }, { lead: md });
  assert.deepEqual(r.kept, [L.name]);
  assert.equal(r.pages.length, 0);
  assert.ok(r.skipped.every((x) => x.reason === 'kapsam dışı sayfada'));
  assert.ok(r.warnings.some((w) => /ortak sayfa korundu/.test(w)));
  assert.deepEqual(md.layouts, [L]);
});

test('eklenti: diyalogda tek pano seçilince öteki panonun sayfası kalır; hepsi seçilince hepsi yenilenir', () => {
  const panels = twoPanels();
  const md = new CadDocument();
  const app = { inLayout: false, layoutIndex: -1, setLayout(i) { this.inLayout = i >= 0; this.layoutIndex = i; }, renderLayoutTabs() {} };
  const H = { app, modelDoc: md, get doc() { return md; }, editor: { sel: new Set() }, renderer: { request() {} }, toast() {}, project: () => ({ list: panels }) };
  setHost(H);
  X.runGenerate({}, H);
  assert.deepEqual(names(md), ['SEMA-1', 'SEMA-2']);
  const r = X.runGenerate({ panels: ['TP-1'] }, H);
  assert.deepEqual(r.removed, ['SEMA-1']);
  assert.match(r.text, /seçilmeyen panoların 1 sayfasına dokunulmadı/);
  assert.doesNotMatch(r.text, /kilitli sayfa/);
  assert.deepEqual(names(md), ['SEMA-1', 'SEMA-2']);
  const r2 = X.runGenerate({ panels: ['TP-2', 'TP-1'] }, H);
  assert.deepEqual(r2.removed.sort(), ['SEMA-1', 'SEMA-2']);
});

test('sekme sırası: kilitli sayfa zincirin ortasında kalınca paftalar sayfa numarasıyla sıralanır', () => {
  const EIGHT = [...SIX, { panel: 'MCC-1', no: '7', name: 'Fan 2', load: 'motor', pKw: 3 }, { panel: 'MCC-1', no: '8', name: 'Fan 3', load: 'motor', pKw: 3 }];
  const md = new CadDocument();
  generate(md, { circuits: EIGHT });
  assert.deepEqual(names(md), ['SEMA-1', 'SEMA-2', 'SEMA-3']);
  // kullanıcı paftası (yerinde kalmalı)
  md.layouts.push({ name: 'KAPAK', tab: 4, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [] });
  const L2 = md.layouts[1];
  assert.equal(setPageLock(md, L2, true), true);
  const r = generate(md, { circuits: EIGHT }, { lead: md });
  assert.deepEqual(r.pages.map((p) => p.name), ['SEMA-1', 'SEMA-3']);
  assert.deepEqual(names(md), ['SEMA-1', 'SEMA-2', 'SEMA-3', 'KAPAK']);
  assert.equal(md.layouts[1], L2);
  assert.deepEqual(md.layouts.map((L) => L.tab), [1, 2, 3, 4]);
  assert.deepEqual(crossrefFindings(md).map((f) => f.code), []);
});

test('boş üretim: devre atlanırsa ve kaldırılacak sayfa yoksa geri alma adımı açılmaz', () => {
  const md = new CadDocument();
  const r = generate(md, { circuits: [{ panel: 'A', no: '1', load: 'motor', pKw: 2, start: 'skip' }] });
  assert.equal(r.noop, true);
  assert.equal(md.undoStack.length, 0);
  assert.equal(md.layouts.length, 0);
  assert.equal(md.vcSchemgen, undefined);
  // hepsi kilitli sayfada: yine adım yok
  const md2 = new CadDocument();
  generate(md2, { circuits: SIX.slice(0, 2) });
  setPageLock(md2, md2.layouts[0], true);
  const n = md2.undoStack.length;
  const r2 = generate(md2, { circuits: SIX.slice(0, 2) }, { lead: md2 });
  assert.equal(r2.noop, true);
  assert.deepEqual(r2.kept, ['SEMA-1']);
  assert.equal(md2.undoStack.length, n);
  assert.equal(scanGenerated(md2).length, 1);
});

test('frekans dönüştürücü makrosu: -K1 kontağı sürücünün çalıştırma girişine bağlı', () => {
  const m = builtinMacros().vfd;
  const ins = m.entities.map((x) => x.e || x).filter((e) => e.type === 'INSERT');
  const tag = (e, t) => String(getTag(e, t) ?? '');
  const k1 = ins.filter((e) => e.name.startsWith('VC_KONTAK'));
  assert.ok(k1.some((e) => tag(e, 'BN') === '33-34'), 'çalıştırma kontağı');
  const coil = ins.find((e) => e.name === 'VC_BOBIN');
  assert.equal(tag(coil, 'KONTAKLAR'), '3NO');
  const tIn = ins.filter((e) => e.name === 'VC_KLEMENS').map((e) => tag(e, 'BN'));
  assert.deepEqual(tIn.sort(), ['24V', 'DI1']);
  // üretilmiş sayfada: kapasite / çapraz referans temiz, açık uç ya da boşta tel yok; kontak iki sürücü klemensi arasında
  const md = new CadDocument();
  generate(md, { circuits: [SIX[5]] });
  assert.deepEqual(crossrefFindings(md).map((f) => `${f.code} ${f.message}`), []);
  const sn = buildSchemNet(md);
  assert.deepEqual(netFindings(sn).filter((f) => f.severity !== 'info').map((f) => `${f.code} ${f.message}`), []);
  const pd = md.paperDoc(md.layouts[0]);
  const all = [...pd.items.values()].map((it) => it.e).filter((e) => e.type === 'INSERT');
  const run = all.find((e) => e.name === 'VC_KONTAK_NO' && tag(e, 'BN') === '33-34');
  const terms = all.filter((e) => e.name === 'VC_KLEMENS' && ['24V', 'DI1'].includes(tag(e, 'BN')));
  assert.ok(run && terms.length === 2);
  assert.equal(tag(run, DT_TAG), '-K1');
  for (const t of terms) {
    assert.equal(tag(t, DT_TAG), '-T1');
    assert.ok(Math.abs(t.insertionPoint.x - run.insertionPoint.x) < 1e-6);
    assert.ok(Math.abs(Math.abs(t.insertionPoint.y - run.insertionPoint.y) - 15) < 1e-6);
  }
});
