// rc.5 denetimi (çizim): FARK'ın iki kez sorması, kayıtsız paftanın kâğıdı, VoltCAD DWG'sinin çizgi kalınlığı, *U örneğinde GATTE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './_dom.js';
installDom();
const { CadDocument } = await import('../src/document.js');
const { Editor } = await import('../src/editor.js');
const { setHost } = await import('../src/ext-api.js');
const { SYSVARS } = await import('../src/sysvars.js');
const { commitPick } = await import('../src/selection.js');
const { makeAttdef, planInsert } = await import('../src/block/core.js');
await import('../src/ext/region.js');
await import('../src/ext/blockcmds.js');
await import('../src/ext/blockedit.js');
const PS = await import('../src/plot/pagesetup.js');
const { DWG_DXF_OPTS, writeDwgFromDxf } = await import('../src/dwg/pipeline.js');
const F = await import('./fixtures/u2-10a.mjs');

const C = (x, y, r) => ({ type: 'CIRCLE', layer: '0', colorIndex: 256, center: { x, y }, radius: r });
const R = (a, b, c, d) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, vertices: [{ x: a, y: b }, { x: c, y: b }, { x: c, y: d }, { x: a, y: d }] });
const line = (a, b, c, d) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 } });
const flush = () => new Promise((r) => setTimeout(r, 5));
function editor(doc) {
  const msgs = [], prompts = [];
  const renderer = { canvas: { addEventListener() {}, style: {} }, selection: new Set(), view: { s: 4, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-500, -500, 1500, 1500], toScreen: (x, y) => [x * 4, y * 4], toWorld: (x, y) => [x / 4, y / 4], request() {}, requestOverlay() {} };
  const app = { renderer, doc, aliases: {}, message: (m) => msgs.push(m), prompt: (p) => prompts.push(p), onTool() {}, onSelection() {}, showText: () => true };
  const ed = new Editor(app);
  const at = (x, y) => { const id = ed.hitTest(x, y, 1); assert.ok(id != null); return id; };
  return { ed, app, msgs, prompts, pick: (x, y) => commitPick(ed, [at(x, y)]), enter: async () => { ed.enter(); await flush(); }, run: async (c) => { ed.run(c); await flush(); }, clear: () => { ed.sel.clear(); ed.selectionChanged(); } };
}
const regionsOf = (d) => [...d.items.values()].filter((i) => i.e.type === 'REGION');
/** İki dikdörtgen + daire → bölge; dikdörtgenler birleşik ve (UNION sonucu) seçili */
async function merged() {
  const doc = new CadDocument(); doc.addEntities('x', [R(0, 0, 100, 100), R(50, 0, 200, 100), C(100, 50, 20)]);
  const X = editor(doc);
  for (const id of doc.items.keys()) X.ed.sel.add(id);
  await X.run('REGION'); X.ed.cancel();
  X.pick(0, 50); X.pick(200, 50); await X.run('UNION');
  assert.equal(regionsOf(doc).length, 2); assert.equal(X.ed.sel.size, 1);
  return { doc, ...X };
}

test('FARK: önceki komutun sonucu elle seçildiyse yeniden sorulmaz (istemde, ön seçimle, üstüne tıklayınca)', async () => {
  const ways = {
    istem: async (X) => { X.ed.cancel(); await X.run('SUBTRACT'); X.pick(0, 50); await X.enter(); },
    'ön seçim': async (X) => { X.clear(); X.pick(0, 50); await X.run('SUBTRACT'); },
    'seçiliyken tık': async (X) => { X.pick(0, 50); await X.run('SUBTRACT'); },
  };
  for (const [name, way] of Object.entries(ways)) {
    const X = await merged(); await way(X);
    assert.match(X.prompts.at(-1), /1 bölgeden çıkarılacak/, name);
    X.pick(120, 50); await X.enter();
    assert.equal(regionsOf(X.doc).length, 1, name); assert.match(X.msgs.at(-1), /1 bölgeden 1 bölge çıkarıldı/, name);
  }
});
test('FARK: seçilmemiş sonuç için önce kalacak bölge sorulur; sonuçlardan yalnız birine tıklamak bütün sonuçları seçim yapmaz', async () => {
  const X = await merged(); X.ed.selectionChanged(); // panel yenilemesi seçimi değiştirmez
  await X.run('SUBTRACT'); assert.match(X.prompts.at(-1), /Önce çıkarılacağı/);
  const doc = new CadDocument(); doc.addEntities('x', [R(0, 0, 100, 100), C(100, 50, 20), C(0, 50, 10)]);
  const Y = editor(doc); for (const id of doc.items.keys()) Y.ed.sel.add(id);
  await Y.run('REGION'); assert.equal(Y.ed.sel.size, 3);
  Y.pick(50, 0); await Y.run('SUBTRACT');
  assert.match(Y.prompts.at(-1), /Önce çıkarılacağı/);
});
test('BİRLEŞİM: tek sonuç seçiliyken seçim sorulur, elle seçilen tek bölgede uyarı verilir', async () => {
  const X = await merged(); await X.run('UNION'); assert.match(X.prompts.at(-1), /BİRLEŞİM/);
  X.pick(0, 50); X.pick(120, 50); await X.enter(); assert.equal(regionsOf(X.doc).length, 1);
  const Y = await merged(); Y.clear(); Y.pick(0, 50); await Y.run('UNION'); assert.match(Y.msgs.at(-1), /En az 2 bölge/);
});

const sheet = (W, H, entities = [], viewports = [], units = 4) => {
  const d = new CadDocument(); d.units = units;
  d.layouts = [{ name: 'P', tab: 1, min: { x: 0, y: 0 }, max: { x: W, y: H }, entities, viewports }];
  return d;
};
const vp = (cx, cy, width, height) => ({ type: 'VIEWPORT', layer: '0', status: 2, viewportId: 2, statusBitFlags: 0, viewportCenter: { x: cx, y: cy }, width, height, displayCenter: { x: 0, y: 0 }, viewHeight: height });
const paper = (d) => { const s = PS.currentPageSetup(d, 'P'); return [s.paper, s.landscape, s.units].join(' '); };

test('Kayıtsız paftanın kâğıdı içerikle değişmez: taşan pencere, kenarda unutulmuş nesne', () => {
  assert.equal(paper(sheet(420, 297, [], [vp(210, 148, 424, 300)])), 'A3 true mm');
  assert.equal(paper(sheet(420, 297, [line(10, 10, 410, 10), line(3000, 10, 3010, 10)])), 'A3 true mm');
  assert.equal(paper(sheet(841, 594, [line(-5, 0, 900, 0)])), 'A1 true mm');
  assert.equal(paper(sheet(297, 420, [line(-1, 0, 20, 0)])), 'A3 false mm');
});
test('Kayıtsız paftada güvenilir boyut yoksa önceki varsayılan A3 kalır; dosyanın söylediği boyut kullanılır', () => {
  for (const [w, h] of [[0, 0], [12, 9], [1, 1], [100, 60]]) {
    assert.equal(paper(sheet(w, h)), 'A3 true mm', `${w}×${h}`);
    assert.equal(paper(sheet(w, h, [line(0, 0, 50, 30)])), 'A3 true mm', `${w}×${h} içerikli`);
  }
  assert.equal(paper(sheet(0, 0, [line(0, 0, 3000, 10)])), 'A3 true mm');
  assert.equal(paper(sheet(12, 9, [line(0, 0, 420, 297)], [], 1)), 'A3 true mm');
  const d = sheet(1, 1); delete d.layouts[0].min; delete d.layouts[0].max; assert.equal(paper(d), 'A3 true mm');
  for (const [w, h, u, e] of [[210, 148, 4, 'A5 true mm'], [1189, 841, 4, 'A0 true mm'], [412.7, 288, 4, 'A3 true mm'], [17, 11, 1, 'ANSI_B true in'], [36, 24, 1, 'ARCH_D true in']]) assert.equal(paper(sheet(w, h, [], [], u)), e);
});

const dwgOf = (d) => F.openBuf(Buffer.from(writeDwgFromDxf(F.full(d, DWG_DXF_OPTS), { lib: F.lib, backend: 'js' }).bytes), 'k.dwg');
test('VoltCAD\'in kaydettiği DWG: varsayılan kalınlık ve VoltCAD sayfa alanları yeniden açılınca aynıdır (pafta, model, adlandırılmış)', () => {
  for (const mm of [0.18, 0.35, 0.25]) {
    const d = new CadDocument(); d._insert(F.LN(1));
    d.layouts = [{ name: 'ŞEMA 1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [F.LN(5)], viewports: [] }]; d.reindex();
    const title = { project: 'Şantiye ' + 'ğ'.repeat(90), drawing: 'Tek hat', author: '' }; // XDATA'da birden çok parça
    PS.setCurrentPageSetup(d, 'ŞEMA 1', PS.layoutDefault({ lineMm: mm, title })); PS.setCurrentPageSetup(d, null, PS.defaultPageSetup({ lineMm: mm })); PS.putNamedPageSetup(d, 'Ayar', PS.layoutDefault({ lineMm: mm }));
    const b = dwgOf(d), L = PS.currentPageSetup(b, 'ŞEMA 1'), M = PS.currentPageSetup(b, null);
    assert.deepEqual([L.lineMm, M.lineMm, PS.namedPageSetups(b)[0].lineMm], [mm, mm, mm]);
    assert.deepEqual([L.paper, L.frame, L.title.project, M.frame, M.titleBlock, M.fitPad], ['A3', false, title.project, true, true, 0.04]);
    assert.equal(PS.currentPageSetup(dwgOf(b), 'ŞEMA 1').lineMm, mm, 'ikinci kayıt');
  }
});
test('DWG sayfa ayarı XDATA\'sı: yabancı dosyada boş; VoltCAD kaydının metni okunamıyorsa kalınlık 0,18 kalır', async () => {
  const { pageXFromLibredwg: px } = await import('../src/dxfpass.js'), { pageFromRecord } = await import('../src/dxf/tableprops.js');
  const x = (value, appName = 'VOLTCAD') => [{ appName, value }], s = (value) => ({ code: 1000, value });
  assert.equal(px(null), ''); assert.equal(px([]), ''); assert.equal(px(x([s('a')], 'ACAD')), '');
  const pairs = PS.pageSetupToPlotSettings(PS.layoutDefault(), { paperSpace: true });
  for (const v of [[], [s('')], [s('_pagesetup'), s('{"f":')]]) { const p = pageFromRecord({ pairs, x: px(x(v)) }); assert.deepEqual([p.lineMm, p.fitPad, p.frame], [0.18, 0, false]); }
  assert.equal(pageFromRecord({ pairs, x: px(null) }).lineMm, 0.25, 'AutoCAD dosyası');
});

function gatte({ src, srcAtt = true, pick = false }) {
  const doc = new CadDocument(), mk = (name, att = true) => ({ name, basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0, 10, 0), ...(att ? [makeAttdef({ tag: 'NO', value: 'v', pt: [0, 1] })] : [])] });
  for (const n of ['*U5', '*U6', '*U7']) doc.blocks.set(n, mk(n));
  if (src) doc.blocks.set('A', mk('A', srcAtt));
  doc._x2 = { eff: { '*U5': 'A', '*U6': 'A' }, dyn: ['A'], bh: {} };
  const ids = ['*U5', '*U5', '*U6', '*U7'].map((n, i) => doc.addEntities('x', [{ ...planInsert(doc, n, { pt: [i * 50, 0] }).insert, name: n }])[0]);
  const X = editor(doc); setHost({ editor: X.ed, get doc() { return X.ed.doc; }, modelDoc: doc, app: X.app, toast() {}, renderer: X.app.renderer }); SYSVARS.ctx = { editor: X.ed, app: X.app, doc };
  if (!pick) X.ed.sel.add(ids[0]);
  X.ed.run('GATTE'); if (pick) X.ed.tool.point ? X.ed.tool.point([5, 0]) : X.ed.input('5,0');
  X.ed.input('yeni'); X.ed.input('');
  return ids.map((id) => { const a = doc.items.get(id).e.attribs[0]; return a.text?.text ?? a.text; }).join(' ');
}
test('GATTE: *U örneğinde kaynak blok çizimde yoksa (ya da özniteliksizse) örneğin kendi tanımıyla çalışır', () => {
  try {
    assert.equal(gatte({ src: false }), 'yeni yeni v v');
    assert.equal(gatte({ src: false, pick: true }), 'yeni yeni v v');
    assert.equal(gatte({ src: true, srcAtt: false }), 'yeni yeni v v');
    assert.equal(gatte({ src: true }), 'yeni yeni yeni v', 'kaynak varken bütün örnekler');
  } finally { setHost(null); }
});
