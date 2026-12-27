// Model ve paftanın geri alma yığınları ayrı, tanım tabloları ortaktır: geri alma ne yarım kalır ne de öteki sekmede sonradan açılan tanımı siler.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { prepared, release, settle } from './_geri-duzenek.js';
import { settleSide } from '../src/sidestate.js';
import { CadDocument } from '../src/document.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { cizim } from './_senaryo.js';
import { putTable, putDimState } from '../src/tablemerge.js';
import { runHygiene, commitHygiene } from '../src/hygiene.js';
import { checkStandards, fixProblems, commitFix, parseStandard, builtinStandard } from '../src/standards.js';
import { commitStyles } from '../src/ext/dimstyle.js';
import { dsState, defaultStyle } from '../src/dimstyle.js';

after(release);
const P = (x, y) => ({ x, y, z: 0 }), tick = () => new Promise((r) => setTimeout(r, 15));
const ins = (name, x) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: P(x, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
const block = (name) => ({ name, basePoint: P(0, 0), entities: [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(0, 0), endPoint: P(30, 0) }] });

/** Açılan dosya: ANTET modelde iki kez, paftada bir kez */
async function acilan(pafta) {
  const src = new CadDocument(); src.blocks.set('ANTET', block('ANTET')); src.addEntities('m', [ins('ANTET', 5), ins('ANTET', 50)]);
  src.layouts.push({ name: 'A3', tab: 1, min: P(0, 0), max: P(420, 297), entities: [ins('ANTET', 100)], viewports: [] });
  const file = encodeVcad(src.toNative({})).data, W = cizim(), { doc } = W;
  await tick(); const o = decodeVcad(file); doc.loadNative(o.obj || o, 'proje.vcad'); await tick(); settleSide(doc);
  const pd = doc.paperDoc(doc.layouts[0]); if (pafta) W.app.setLayout(0);
  return { W, doc, pd, names: () => [[...doc.blocks.keys()].filter((k) => /ANTET/.test(k)), W.all('INSERT').map((e) => e.name), pd.order.map((i) => pd.items.get(i).e.name)] };
}
for (const pafta of [false, true]) test(`dosya açılınca ilk iş blok adını değiştirmekse geri alma iki alanı da geri alır (${pafta ? 'pafta' : 'model'} etkin)`, async () => {
  const { W, names } = await acilan(pafta), once = [['ANTET'], ['ANTET', 'ANTET'], ['ANTET']], sonra = [['ANTET-B'], ['ANTET-B', 'ANTET-B'], ['ANTET-B']];
  W.go('-RENAME', '_Block', 'ANTET', 'ANTET-B'); await tick(); W.ed.cancel(true); assert.deepEqual(names(), sonra);
  W.ed.input('U'); await tick(); assert.deepEqual(names(), once);
  W.ed.input('REDO'); await tick(); assert.deepEqual(names(), sonra);
  W.ed.input('U'); await tick(); assert.deepEqual(names(), once);
});

test('paftada PURGE geri alınınca modelde sonradan açılan blok, katman ve stil kalır; yinelenince sonradan kullanılan tanım silinmez', async () => {
  const W = await prepared(), { doc } = W;
  doc.blocks.set('ESKI', block('ESKI')); doc.layers.set('BOS', { name: 'BOS', color: '#ff0000' }); settleSide(doc);
  W.app.setLayout(0); const pd = W.ed.doc; assert.notEqual(pd, doc);
  W.go('-PURGE', '_All', '*', '_No'); await settle(); W.ed.cancel(true); assert.ok(!doc.blocks.has('ESKI') && !doc.layers.has('BOS'));
  W.app.setLayout(-1);
  doc.blocks.set('KAZAN', block('KAZAN')); doc.addLayer('YENI', '#123456'); doc.textStyles.set('NEWS', { name: 'NEWS', font: 'arial.ttf' }); doc.addEntities('ekle', [ins('KAZAN', 7)]); settleSide(doc);
  const kaldi = () => doc.blocks.has('KAZAN') && doc.layers.has('YENI') && doc.textStyles.has('NEWS');
  pd.undo(); assert.ok(kaldi()); assert.ok(doc.blocks.has('ESKI') && doc.layers.has('BOS'));
  doc.addEntities('ekle', [ins('ESKI', 9)]);
  pd.redo(); assert.ok(kaldi()); assert.ok(doc.blocks.has('ESKI'), 'sonradan eklenen blok'); assert.equal(doc.layers.has('BOS'), false);
});

test('proje temizliği ve standart düzeltmesi geri alınınca sonradan açılan tanım kalır', () => {
  for (const is of ['hijyen', 'standart']) {
    const doc = new CadDocument(); doc.blocks.set('ESKI', block('ESKI')); doc.addLayer('LX', '#ff0000');
    doc.addEntities('m', [{ type: 'LINE', layer: is === 'standart' ? 'LX' : '0', colorIndex: 256, startPoint: P(0, 0), endPoint: P(9, 0) }]);
    if (is === 'hijyen') assert.ok(commitHygiene(doc, runHygiene(doc, { purge: true }, {}), {}));
    else {
      const std = parseStandard(JSON.stringify({ format: 'voltcad-standards', name: 's', layers: [{ name: 'LX', color: '#00ff00' }] }));
      const probs = checkStandards(doc, std, {}).problems.filter((p) => p.kind === 'layer' && p.name === 'LX'); assert.ok(probs.length, JSON.stringify(std).slice(0, 200));
      assert.ok(commitFix(doc, fixProblems(doc, std, probs.map((problem) => ({ problem, target: 'LX' })))));
      assert.equal(doc.layers.get('LX').color.toLowerCase(), '#00ff00');
    }
    const step = doc.undoStack.at(-1);
    doc.blocks.set('KAZAN', block('KAZAN')); doc.layers.set('YENI', { name: 'YENI', color: '#123456' });
    step.hooks.undo(); assert.ok(doc.blocks.has('KAZAN') && doc.layers.has('YENI'), is);
    if (is === 'hijyen') assert.ok(doc.blocks.has('ESKI')); else assert.equal(doc.layers.get('LX').color, '#ff0000');
    step.hooks.redo(); assert.ok(doc.blocks.has('KAZAN') && doc.layers.has('YENI'), is);
  }
});

test('ölçü stili adımı geri alınınca öteki sekmede açılan stil kalır', async () => {
  const W = await prepared(), { doc } = W, st = structuredClone(dsState(doc)); st.tbl.A = defaultStyle();
  commitStyles(W.ed, doc, st); const step = doc.undoStack.at(-1);
  dsState(doc).tbl.B = defaultStyle();
  step.hooks.undo(); assert.deepEqual(['A', 'B'].map((k) => k in doc._dimStyles.tbl), [false, true]);
  step.hooks.redo(); assert.deepEqual(['A', 'B'].map((k) => k in doc._dimStyles.tbl), [true, true]);
});

test('tablo farkı: dokunulmayan kayıt aynı nesne kalır, yalnız değişen alan yazılır, sıra korunur', () => {
  const a = { c: 1, d: 1 }, b = { c: 2 }, m = new Map([['A', a], ['B', b]]), once = [['A', { c: 1, d: 1 }], ['B', { c: 2 }]], sonra = [['A', { c: 5, d: 1 }], ['C', { c: 3 }]];
  putTable(m, once, sonra, { records: true }); assert.deepEqual([...m], sonra); assert.equal(m.get('A'), a);
  a.d = 9; m.set('Z', { c: 0 });
  putTable(m, sonra, once, { records: true, used: new Set(['C']) });
  assert.deepEqual([...m], [['A', { c: 1, d: 9 }], ['B', { c: 2 }], ['C', { c: 3 }], ['Z', { c: 0 }]]);
  const doc = { items: new Map(), blocks: new Map(), layers: new Map() }; putDimState(doc, null, { tbl: { S: { x: 1 } }, cur: 'S', ovr: {} }); assert.equal(doc._dimStyles.cur, 'S');
  putDimState(doc, { tbl: { S: { x: 1 } }, cur: 'S', ovr: {} }, null); assert.equal(doc._dimStyles, undefined);
});

test('-LAYER Baskı > Çizdirme kendi adımıdır; geri alma katmanı yeniden çizdirir, önceki işe dokunmaz', async () => {
  const W = await prepared(), { doc } = W, n = doc.items.size;
  W.go('C', '0,0', '5'); W.ed.cancel(true); settleSide(doc);
  for (const s of ['-LAYER', '_Plot', '_No', 'DUVAR', '']) W.go(s); W.ed.cancel(true); settleSide(doc); await settle();
  assert.equal(doc.layers.get('DUVAR').plot, false); assert.equal(doc.undoStack.length, 2);
  doc.undo(); assert.notEqual(doc.layers.get('DUVAR').plot, false); assert.equal(doc.items.size, n + 1);
  doc.redo(); assert.equal(doc.layers.get('DUVAR').plot, false);
  for (const s of ['-LAYER', '_Plot', '_Plot', 'DUVAR', '']) W.go(s); W.ed.cancel(true); settleSide(doc); await settle();
  assert.notEqual(doc.layers.get('DUVAR').plot, false); doc.undo(); assert.equal(doc.layers.get('DUVAR').plot, false);
});
