// Bloklar dördüncü bağımsız inceleme, ikinci bölüm: dosyaya yazma, dosyadan alma ve gidiş dönüşte sessiz kayıplar; kilitli katman.
// Belge: docs/features/blocks.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, h, El } from './_dom.js';
installDom();
const { createEnv, openDocument } = await import('./roundtrip/harness.js');
const env = await createEnv({ ext: false, fork: false });
const { CadDocument } = await import('../src/document.js');
const { Editor } = await import('../src/editor.js');
const { setHost } = await import('../src/ext-api.js');
const { SYSVARS } = await import('../src/sysvars.js');
const { makeAttdef, planInsert } = await import('../src/block/core.js');
const { wblockNative, wblockDxf, docFromNative } = await import('../src/block/wblock.js');
const { wholeAsBlock } = await import('../src/block/refops.js');
const { installFrom } = await import('../src/content.js');
const { openData } = await import('../src/ext/contentsrc.js');
const { placeWhole } = await import('../src/ext/blockedit.js');
for (const m of ['dxfcompat', 'dxfpass', 'dimstyle', 'blockcmds', 'blocks', 'filecmds']) await import(`../src/ext/${m}.js`);
const { stageTables } = await import('../src/tabletx.js');
const { dsState, createStyle } = await import('../src/dimstyle.js');
const { styleTable: mlStyles } = await import('../src/mleader.js');
const { styleTable: tableStyles } = await import('../src/table/model.js');
const { writeDxf2004 } = await import('../src/dxf2004.js');

const P = (x, y) => ({ x, y, z: 0 }), enc = (s) => new TextEncoder().encode(s);
const line = (a, b, c, d, x = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(a, b), endPoint: P(c, d), ...x });
const blk = (name, entities, x = {}) => ({ name, basePoint: P(0, 0), entities, ...x });
const ins = (name, x = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...x });
const dim = (styleName) => ({ type: 'DIMENSION', layer: '0', colorIndex: 256, styleName, _native: true, subclassMarker: 'AcDbRotatedDimension', dimensionType: 0, definitionPoint: P(0, 10), subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(20, 0), textPoint: P(10, 10), rotationAngle: 0 });
const wait = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
/** OZEL ölçü stilli çizim: stilin kendi yazı stili ve ok bloğu var */
function styled() {
  const d = new CadDocument();
  const s = dsState(d); createStyle(s.tbl, 'OZEL'); Object.assign(s.tbl.OZEL, { DIMTXT: 7, DIMTXSTY: 'DAR', DIMBLK: 'OKUM' });
  d.textStyles.set('DAR', { name: 'DAR', font: 'arial.ttf', widthFactor: 0.7 });
  d.blocks.set('OKUM', blk('OKUM', [line(-1, 0, 0, 0)]));
  return d;
}
function rig(blocks = [], ents = []) {
  const doc = new CadDocument();
  for (const b of blocks) doc.blocks.set(b.name, b);
  const ids = ents.length ? doc.addEntities('x', ents) : [];
  const renderer = { canvas: { addEventListener() {}, focus() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1e3, -1e3, 1e3, 1e3], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {} };
  const r = { doc, ids, msgs: [], files: [], form: null }, say = (m) => r.msgs.push(String(m));
  const app = { renderer, doc, message: say, prompt() {}, onTool() {}, onSelection() {}, showText: () => true };
  const ed = r.ed = new Editor(app);
  setHost({ editor: ed, get doc() { return ed.doc; }, modelDoc: doc, app, h, $: () => null, toast: say, renderer, renderLayers() {}, updateTitle() {}, confirm: async () => true, saveBlob: async (n, d) => { r.files.push([n, d]); return true; },
    openDlg: (fn) => new Promise((res) => { r.form = new El('form'); fn(r.form, res, () => {}); }) });
  SYSVARS.ctx = { editor: ed, app, doc };
  r.go = (...s) => { for (const x of s) ed.input(x); return wait(); };
  r.btn = (re) => { const b = r.form.querySelectorAll('button').find((x) => re.test(x.textContent)); assert.ok(b, `düğme yok: ${re}`); b.click(); return wait(); };
  r.field = (re) => r.form.querySelectorAll('label').filter((x) => re.test(x.textContent)).map((x) => x.querySelector('input')).find(Boolean);
  r.layers = () => doc.order.map((id) => doc.items.get(id).e.layer);
  return r;
}

test('WBLOCK: ölçü ve çoklu kılavuz stilleri, stilin yazı stili ve ok bloğu dosyayla gider', () => {
  const d = styled();
  mlStyles(d).KILAVUZ = { ...mlStyles(d).Standard, name: 'KILAVUZ', h: 9 };
  d.blocks.set('B', blk('B', [dim('ozel')]));
  const ids = d.addEntities('x', [ins('B'), { type: 'MULTILEADER', layer: '0', colorIndex: 256, leaderSections: [], textContent: 'a', textAnchor: P(0, 0), textHeight: 2.5, _ml: { v: 1, style: 'KILAVUZ', kind: 'mtext' } }]);
  for (const o of [{ source: 'objects', ids }, { source: 'block', name: 'B' }]) {
    const { native } = wblockNative(d, o), back = docFromNative(native);
    assert.equal(back._dimStyles.tbl.OZEL.DIMTXT, 7, o.source);
    assert.ok(back.blocks.has('OKUM') && back.textStyles.has('DAR'), o.source);
    if (o.ids) assert.equal(back._mlStyles.KILAVUZ.h, 9);
    const dxf = openDocument(env, 'w.dxf', enc(wblockDxf(native)));
    assert.equal(dxf.doc._dimStyles?.tbl?.OZEL?.DIMTXT, 7, `${o.source} DXF`);
  }
  assert.equal(wblockNative(d, { source: 'objects', ids: d.addEntities('x', [line(0, 0, 1, 0)]) }).native.docExt?.dimstyle, undefined, 'kullanılmayan stil yazılmaz');
});

test('WBLOCK: tablo varken ek açıklama ölçekleri düşmez', () => {
  const d = new CadDocument();
  tableStyles(d);
  d.annoscale = { cur: '1:50' };
  d.blocks.set('*T1', blk('*T1', [line(0, 0, 1, 0)]));
  const ids = d.addEntities('x', [ins('*T1', { _tbl: { style: 'Standard', rows: [1], cols: [1], cells: [[null]] } })]);
  const x = wblockNative(d, { source: 'objects', ids }).native.docExt;
  assert.ok(x.tablestyles); assert.equal(x.annoscale?.cur, '1:50');
});

test('Dosyadan / tasarım merkezinden alınan blok ölçü stiliyle gelir; vazgeçince iz kalmaz, var olan stil korunur', () => {
  const src = styled(), dst = new CadDocument();
  src.addEntities('x', [dim('OZEL')]);
  wholeAsBlock(src, 'DOSYA');
  const st = stageTables({ doc: dst }, () => installFrom(dst, src, 'DOSYA'));
  assert.equal(dst._dimStyles.tbl.OZEL.DIMTXT, 7); assert.ok(dst.textStyles.has('DAR') && dst.blocks.has('OKUM'));
  st.revert();
  assert.ok(!dst._dimStyles?.tbl?.OZEL && !dst.textStyles.has('DAR') && !dst.blocks.size);
  createStyle(dsState(dst).tbl, 'ozel'); dst._dimStyles.tbl.ozel.DIMTXT = 3;
  installFrom(dst, src, 'DOSYA');
  assert.deepEqual([dst._dimStyles.tbl.ozel.DIMTXT, 'OZEL' in dst._dimStyles.tbl], [3, false]);
});

test('BATTMAN: listeden başka bloğa geçmek önceki bloğun değişikliklerini yitirmez; tek geri alma adımı', async () => {
  const r = rig([blk('A', [makeAttdef({ tag: 'NO', value: '1', pt: [0, 0] })]), blk('B', [makeAttdef({ tag: 'GUC', value: '2', pt: [0, 0] })])]);
  const [a] = r.doc.addEntities('x', [planInsert(r.doc, 'A', { pt: [0, 0] }).insert]), steps = r.doc.undoStack.length;
  const put = (re, v) => { const f = r.field(re); f.value = v; f.fire('change'); };
  await r.go('BATTMAN'); put(/^Etiket/, 'KOD');
  const s = r.form.querySelector('select'); s.value = 'B'; s.fire('change');
  assert.equal(r.field(/^Etiket/).value, 'GUC'); put(/^Varsayılan/, '9');
  s.value = 'A'; r.form.querySelector('select').value = 'A'; r.form.querySelector('select').fire('change');
  assert.equal(r.field(/^Etiket/).value, 'KOD', 'geri dönünce taslak duruyor');
  await r.btn(/^Tamam$/);
  assert.equal(r.doc.blocks.get('A').entities[0].tag, 'KOD'); assert.equal(r.doc.blocks.get('B').entities[0].text, '9');
  assert.deepEqual(r.doc.items.get(a).e.attribs.map((x) => [x.tag, x.text]), [['KOD', '1']]);
  assert.equal(r.doc.undoStack.length, steps + 1); r.doc.undo();
  assert.equal(r.doc.blocks.get('A').entities[0].tag, 'NO'); assert.equal(r.doc.blocks.get('B').entities[0].text, '2');
});

test('BLOCKDLG, -BLOCK ve WBLOCK kilitli katmandaki nesneyi çizimden silmez, sayısını bildirir', async () => {
  const mk = () => { const r = rig([], [line(0, 0, 5, 0), line(0, 0, 5, 5, { layer: 'KIL' })]); r.doc.layers.get('KIL').locked = true; for (const id of r.ids) r.ed.sel.add(id); return r; };
  const told = (r) => assert.ok(r.msgs.some((m) => /1 nesne kilitli katmanda/.test(m)), r.msgs.join(' | '));
  let r = mk(); await r.go('BLOCKDLG'); await r.btn(/^Tamam$/); assert.deepEqual(r.layers(), ['KIL', '0']); told(r);
  r = mk(); await r.go('-BLOCK', 'K', '0,0'); assert.deepEqual(r.layers(), ['KIL']); assert.equal(r.doc.blocks.get('K').entities.length, 1); told(r);
  r = mk(); await r.go('WBLOCK');
  r.form.querySelectorAll('label').find((x) => /^\s*Çizimden sil/.test(x.textContent)).querySelector('input').fire('change');
  await r.btn(/^Kaydet/); assert.equal(r.files.length, 1); assert.deepEqual(r.layers(), ['KIL']); told(r);
});

test('INSERTFILE: bloğa alınamayan OLE nesnesi ve eksik okunan dosya bildirilir', async () => {
  const src = new CadDocument(); src.addEntities('x', [line(0, 0, 1, 0), { type: 'OLE2FRAME', layer: '0' }]);
  const r = rig();
  await placeWhole(r.ed, { id: 'x', name: 'dosya.dxf', path: null, doc: src });
  assert.ok(r.msgs.some((m) => /1 OLE nesnesi bloğa alınmadı/.test(m)), r.msgs.join(' | ')); r.ed.cancel(true);
  const only = new CadDocument(); only.addEntities('x', [{ type: 'OLE2FRAME', layer: '0' }]);
  assert.match(wholeAsBlock(only, 'D').error, /1 OLE/); assert.match(wholeAsBlock(new CadDocument(), 'D').error, /boş/);
  // yarım dosya: içerik kaynağındaki uyarı dosyanın tamamı eklenirken de verilir
  const seen = [], full = enc(writeDxf2004(src)), cut = full.slice(0, Math.floor(full.length * 0.9));
  const { parseDrawing } = await import('../src/parsecore.js'), { getHost } = await import('../src/ext-api.js');
  getHost().app.parseCad = async (n, b) => ({ db: parseDrawing(env.lib, env.consts, n, b) });
  getHost().openDlg = (fn) => new Promise((res) => { const f = new El('form'); fn(f, res, () => {}); seen.push(f.textContent); res(true); });
  await openData('tam.dxf', full, null, true); assert.equal(seen.length, 0);
  await openData('yarim.dxf', cut, null, true); assert.equal(seen.length, 1); assert.match(seen[0], /yarim\.dxf: /);
});

test('DXF 2007+: açıklayıcı + eşit ölçekli / parçalanamaz blokta XDATA uygulama adı kalır; öznitelik konum kilidi okunur', () => {
  const d = new CadDocument();
  d.blocks.set('A', blk('A', [line(0, 0, 1, 0), makeAttdef({ tag: 'KILIT', pt: [0, 0], lockPosition: true }), makeAttdef({ tag: 'SERBEST', pt: [0, 0] })], { annotative: true, scaleUniform: true, explodable: false }));
  d.blocks.set('S', blk('S', [line(0, 0, 1, 0)], { scaleUniform: true }));
  d.addEntities('x', [planInsert(d, 'A', { pt: [0, 0] }).insert, ins('S')]);
  for (const version of ['AC1018', 'AC1021', 'AC1024', 'AC1027', 'AC1032']) {
    const text = writeDxf2004(d, { version }), L = text.split(/\r?\n/);
    let app = false;
    for (let i = 0; i + 1 < L.length; i += 2) { // her XDATA öğesinden önce kaydında 1001 olmalı (yoksa AutoCAD dosyayı reddeder)
      const c = +L[i]; if (c < 1000) app = false; else if (c === 1001) app = true; else assert.ok(app, `${version}: 1001'siz XDATA ${c} ${L[i + 1]}`);
    }
    const o = openDocument(env, 'a.dxf', enc(text)).doc, b = o.blocks.get('A');
    assert.deepEqual([b.annotative, b.scaleUniform, b.explodable, o.blocks.get('S').scaleUniform], [true, true, false, true], version);
    if (version > 'AC1018') {
      assert.deepEqual(b.entities.filter((e) => e.type === 'ATTDEF').map((e) => !!e.lockPosition), [true, false], version);
      assert.deepEqual(o.items.get(o.order[0]).e.attribs.map((e) => !!e.lockPosition), [true, false], version);
    }
  }
});
