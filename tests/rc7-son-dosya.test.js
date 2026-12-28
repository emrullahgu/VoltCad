// rc.7 paket denemesi, dosya bulguları: DWG'de blok ölçeği, sessiz düşen nesne, göreli yol; sekme / geri alma; yanlış kayıp sorusu
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { kur, bekle } from './_bosdeger.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { CadDocument } from '../src/document.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { compareInventories, addLost } from '../src/dwg/selfcheck.js';
import { copyPaths, rewriteDxfPaths } from '../src/copypaths.js';
import { registry } from '../src/ext-api.js';

const env = await createEnv();
const P = (x, y, z = 0) => ({ x, y, z });
const LN = (x = 0) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(x, 0), endPoint: P(x + 5, 5) });
const INS = (name, o = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...o });
const block = (name, entities, o = {}) => ({ name, basePoint: P(0, 0), entities, ...o });
const dwg = async (dxf, backend) => writeDwgFromDxf(dxf, { lib: env.lib, backend, dwgType: 0, fork: backend === 'wasm' ? await env.newFork() : null });
const BACK = env.hasFork ? ['js', 'wasm'] : ['js'];

test('DWG: aynalı ve tek yönde ölçekli blok, blok içinde de, yerini ve ölçeklerini korur', async () => {
  const S = [[-1, 1, 1], [1, -1, 1], [-1, -1, 1], [2, 1, 1], [1, 2, 1], [1, 1, 2], [2, 2, 1], [-1, 1, -1], [0.5, 1, 0.5], [1, 1, 1], [3, 3, 3]];
  const list = () => S.map(([xScale, yScale, zScale], i) => INS('IC', { insertionPoint: P(500 + i, 150 + i, 7), xScale, yScale, zScale, rotation: i / 10 }));
  const d = new CadDocument();
  d.blocks.set('IC', block('IC', [LN()])); d.blocks.set('DIS', block('DIS', list()));
  d.addEntities('x', [...list(), INS('DIS'), INS('IC', { insertionPoint: P(9, 250, 3), xScale: -1, columnCount: 2, columnSpacing: 20 })]);
  const oku = (e) => [e.xScale, e.yScale, e.zScale, e.insertionPoint.x, e.insertionPoint.y, e.insertionPoint.z, e.rotation].map((v) => +v.toFixed(6));
  const dxf = writeDxf2004(d, DWG_DXF_OPTS);
  for (const b of BACK) {
    const r = await dwg(dxf, b), n = openDocument(env, 'k.dwg', r.bytes).doc, all = [...n.items.values()].map((i) => i.e);
    assert.ok(r.check.ok, r.check.errors.join());
    assert.deepEqual(all.slice(0, S.length).map(oku), list().map(oku), b);
    assert.deepEqual(n.blocks.get('DIS').entities.map(oku), list().map(oku), b + ' blok içi');
    assert.deepEqual(oku(all.at(-1)), [-1, 1, 1, 9, 250, 3, 0]); assert.equal(all.at(-1).columnCount, 2);
  }
});

test('DWG öz denetimi: blok eklemesinin yeri / ölçeği / açısı farklı okunursa "geçti" demez', () => {
  const inv = (q) => ({ types: { INSERT: 1 }, handles: new Map([['A1', 'INSERT']]), layers: new Set(['0']), blocks: new Set(), unsupported: {}, plines: new Map(), inserts: new Map([['A1', q]]) });
  const a = [500, 150, 0, -1, 1, 1, 0.5];
  assert.ok(compareInventories(inv(a), inv([500, 150, 0, -1, 1, 1, 0.5 + 2 * Math.PI])).ok);
  for (const [i, v] of [[4, 150], [0, 501], [6, 0.6]]) { const c = compareInventories(inv(a), inv(a.with(i, v))); assert.equal(c.ok, false); assert.match(c.errors.join(), /1 blok eklemesinin .*A1/); }
});

test('DWG raporu: yazılamayan REGION adıyla ve sayısıyla söylenir, denetim geçmiş sayılmaz', async () => {
  const d = new CadDocument(), H = kur({ doc: d });
  d.addEntities('x', [LN(), { type: 'REGION', layer: '0', colorIndex: 256, _pass: { noData: true } }, { type: 'REGION', layer: '0', colorIndex: 256, _pass: { noData: true } }]);
  const { runDwgOut } = await import('../src/ext/dwgout.js');
  globalThis.Worker = class { async postMessage(m) { const res = await dwg(m.dxf, 'js'); this.onmessage({ data: { id: m.id, ok: true, res } }); } };
  const p = runDwgOut(); await bekle();
  H.form.querySelectorAll('button').find((x) => /Dönüştür ve denetle/.test(x.textContent)).click();
  for (let i = 0; i < 200 && !/öz denetim raporu/.test(H.form?.textContent || ''); i++) await new Promise((r) => setTimeout(r, 20));
  const s = H.form.textContent;
  assert.doesNotMatch(s, /Öz denetim geçti/); assert.match(s, /dosyada yok: REGION ×2/); assert.match(s, /yazılmadı/);
  H.form.querySelectorAll('button').find((x) => /Vazgeç/.test(x.textContent)).click(); await p;
  const c = { ok: true, rows: [], errors: [], warnings: [] }; assert.equal(addLost(c, {}).ok, true);
});

test('DWG / DXF kopyası başka klasöre yazılınca göreli dış referans ve resim yolu oraya göre; çizimin kendisi değişmez', async () => {
  const d = new CadDocument();
  d.blocks.set('ref', block('ref', [LN()], { _xref: { path: '.\\ref.dxf', pathType: 'relative', found: 'D:\\x1\\ref.dxf', status: 'loaded', file: 'ref.dxf' } }));
  d.blocks.set('TAM', block('TAM', [LN()], { _xref: { path: 'D:\\x1\\tam.dxf', pathType: 'full', found: 'D:\\x1\\tam.dxf', status: 'loaded', file: 'tam.dxf' } }));
  d.addEntities('x', [INS('ref'), INS('TAM')]);
  const maps = copyPaths(d, 'D:\\şema\\d.dwg', 'D:\\x1\\ana.dxf');
  assert.equal(maps.size, 1);
  assert.equal(copyPaths(d, 'D:\\x1\\d.dwg', 'D:\\x1\\ana.dxf').size, 0, 'aynı klasör');
  const out = rewriteDxfPaths(writeDxf2004(d, DWG_DXF_OPTS), maps);
  for (const b of BACK) {
    const n = openDocument(env, 'k.dwg', (await dwg(out, b)).bytes).doc;
    assert.equal(n.blocks.get('ref')._xref.path, '..\\x1\\ref.dxf', b); assert.equal(n.blocks.get('TAM')._xref.path, 'D:\\x1\\tam.dxf');
  }
  assert.equal(d.blocks.get('ref')._xref.path, '.\\ref.dxf');
  const t = ['  0', 'IMAGEDEF', '  5', '1F', '100', 'AcDbRasterImageDef', '  1', 'a\\U+015F.png', '  0', 'EOF', ''].join('\r\n');
  assert.equal(rewriteDxfPaths(t, { xrefs: new Map(), files: new Map([['aş.png', '..\\x\\aş.png']]) }), t.replace('a\\U+015F.png', '..\\x\\a\\U+015F.png'));
});

// ---------------------------------------------------------------- ad değişince sekmeler ve geri alma
const { renameInDrawing } = await import('../src/block/rename.js');
const { renameLayer, removeLayers } = await import('../src/laytools.js');
const TXT = (o) => ({ type: 'TEXT', layer: '0', colorIndex: 256, text: 'a', styleName: 'Not', startPoint: P(0, 0), textHeight: 1, ...o });
/** Modelde ve açılmamış paftada aynı blok, katman ve yazı stili */
function ciz() {
  const m = new CadDocument();
  m.addLayer?.('K', '#ff0000'); if (!m.layers.has('K')) m.layers.set('K', { name: 'K', color: '#ff0000' });
  m.blocks.set('KUTU', block('KUTU', [LN()])); m.textStyles.set('NOT', { name: 'Not', font: 'txt' });
  const E = () => [INS('KUTU', { layer: 'K' }), TXT({ layer: 'K' })];
  m.layouts = [{ name: 'A3-1', entities: E(), viewports: [], min: P(0, 0), max: P(420, 297) }];
  m.addEntities('x', E());
  return m;
}
const adlar = (d) => { const e = [...d.items.values()].map((i) => i.e); return [e.filter((x) => x.type === 'INSERT').map((x) => x.name), e.find((x) => x.type === 'TEXT').styleName, [...new Set(e.map((x) => x.layer))]].flat(2).join(); };
const YAP = [
  (m, a) => renameInDrawing({ model: m, active: a }, 'blocks', 'KUTU', 'YENI'),
  (m, a) => renameInDrawing({ model: m, active: a }, 'textStyles', 'Not', 'Yazi'),
  (m, a) => renameLayer({ model: m, active: a, ed: { currentLayer: '0' } }, 'K', 'L', 'ad'),
];
const YENI = ['YENI,Not,K', 'KUTU,Yazi,K', 'KUTU,Not,L'], ESKI = 'KUTU,Not,K';

test('ad değiştir, paftayı sonra aç, modelde geri al: pafta da eski ada döner; yinele ikisini de çevirir', () => {
  YAP.forEach((yap, i) => {
    const m = ciz(); yap(m, m);
    const p = m.paperDoc(m.layouts[0]); assert.equal(adlar(p), YENI[i]);
    m.undo(); assert.equal(adlar(m), ESKI); assert.equal(adlar(p), ESKI);
    for (const it of p.items.values()) assert.ok(it.prims.length, 'blok paftada görünür');
    m.redo(); assert.equal(adlar(m), YENI[i]); assert.equal(adlar(p), YENI[i]);
  });
});

test('ad değiştir, paftada başka iş yap, modelde geri al: paftanın nesneleri ve adımları da eski ada döner', () => {
  YAP.forEach((yap, i) => {
    const m = ciz(), p = m.paperDoc(m.layouts[0]), ins = [...p.items.values()].find((x) => x.e.type === 'INSERT');
    yap(m, m);
    p.modifyIds('taşı', [ins.id], (e) => { e.insertionPoint.x = 40; });
    p.addEntities('ek', [{ ...structuredClone(ins.e), handle: undefined, uid: undefined }]);
    m.undo();
    assert.equal(adlar(p), ESKI.replace('KUTU', 'KUTU,KUTU')); assert.equal(p.items.get(ins.id).e.insertionPoint.x, 40, 'sonraki iş kalır');
    p.undo(); p.undo(); assert.equal(adlar(p), ESKI);
    p.redo(); m.redo(); p.redo(); assert.equal(adlar(p), YENI[i].replace(/^(\w+)/, '$1,$1'));
  });
});

test('paftada ad değiştir, Ctrl+Z model sekmesinde: yarım geri alma olmaz', () => {
  YAP.forEach((yap, i) => {
    const m = ciz(), p = m.paperDoc(m.layouts[0]), n = m.undoStack.length;
    yap(m, p); assert.equal(m.undoStack.length, n, 'adım yalnız paftada');
    assert.equal(adlar(m), YENI[i]); m.undo(); m.redo(); assert.equal(adlar(m), YENI[i]);
    p.undo(); assert.equal(adlar(m), ESKI); assert.equal(adlar(p), ESKI);
  });
});

test('katman sil / birleştir, paftayı sonra aç, geri al: paftanın nesneleri döner', () => {
  for (const hedef of [null, '0']) {
    const m = ciz(), ctx = { model: m, active: m, ed: { currentLayer: '0' } };
    removeLayers(ctx, ['K'], hedef, 'sil');
    const p = m.paperDoc(m.layouts[0]); assert.equal([...p.items.values()].filter((x) => x.e.layer === 'K').length, 0);
    m.undo(); assert.equal(adlar(p), ESKI); assert.equal(adlar(m), ESKI);
  }
});

test('aynı DXF ikinci kez açılınca kendiliğinden oluşan ayarlar "pano verisi" sayılmaz; kullanıcının verisi sayılır', async () => {
  const { storeProject, projectFor, projectSig, PROJECTS_KEY } = await import('../src/tabs/projects.js'), { memStore } = await import('./_sekme-world.js'), { extData, setHost } = await import('../src/ext-api.js');
  const yeni = () => ({ list: [{ name: 'P0' }], cur: 0 }), bos = projectSig(yeni()), store = memStore(), p = yeni(), K = ['d:/a.dxf'];
  setHost({ project: () => p });
  const { standardsState } = await import('../src/ext/standards.js').then(() => ({ standardsState: () => extData('standards', { files: [], builtin: true, live: false, ignored: {} }) }));
  standardsState(); extData('fields', { custom: {} }); extData('ornek', { mod: 3, liste: [] });
  assert.equal(projectSig(p), bos, 'ilk açılış');
  storeProject(store, K, p, { blank: JSON.stringify(yeni()) });
  const q = projectFor(store, K); assert.equal(projectSig(q), bos, 'ikinci açılış');
  q.ext.ornek.mod = 4; assert.notEqual(projectSig(q), bos, 'kullanıcı değiştirdi');
  storeProject(store, K, q, {}); assert.notEqual(projectSig(projectFor(store, K)), bos);
  store.setItem(PROJECTS_KEY, JSON.stringify({ v: 2, map: { [K[0]]: { t: 1, p: { ...yeni(), ext: { standards: { files: [], builtin: true, live: false, ignored: {} } } } } } })); // önceki sürümün kaydı
  assert.equal(projectSig(projectFor(store, K)), bos);
  assert.notEqual(projectSig({ ...yeni(), ext: { standards: { files: [{ name: 'a.dws' }], builtin: true } } }), bos);
});

test('başlangıç ekranında ÇİZGİ: önce yeni çizim açılır; açık çizimde ve başka komutta açılmaz', async () => {
  const { Editor } = await import('../src/editor.js'), { setHost } = await import('../src/ext-api.js');
  let n = 0; const doc = new CadDocument(), renderer = { doc, canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [0, 0, 100, 100], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {} };
  const app = { renderer, doc, fileName: null, prompt() {}, message() {}, onTool() {}, ensureDrawing() { n++; this.fileName = 'Yeni çizim.dxf'; } }, ed = new Editor(app); setHost({ editor: ed, app, doc, modelDoc: doc, renderer });
  ed.run('ZE'); assert.equal(n, 0); ed.run('L'); assert.equal(n, 1); assert.equal(ed.tool?.name, 'line'); ed.cancel(true); ed.run('L'); assert.equal(n, 1);
});

test('Word grafiği: kesikli çizgi kendi kalınlığında parçalara bölünür', async () => {
  const { dashes, emf } = await import('../src/emf.js');
  const D = dashes([[0, 0], [10, 0], [10, 5]], [4, 2]); assert.deepEqual(D, [[[0, 0], [4, 0]], [[6, 0], [10, 0]], [[10, 2], [10, 5]]]);
  const kalem = (o) => { const u = emf(20, 20, [{ k: 'path', pts: [[0, 0], [10, 0]], w: 0.3, stroke: '1 0 0', ...o }]), v = new DataView(u.buffer); for (let i = 0; i < u.length; i += v.getUint32(i + 4, true)) if (v.getUint32(i, true) === 38) return [v.getUint32(i + 12, true), v.getInt32(i + 16, true)]; return null; };
  assert.deepEqual(kalem({ dash: [2, 1.2] }), [0, 30]); assert.deepEqual(kalem({}), [0, 30]);
});

test('yerinde DWG kaydı: açılışta yüklenen dış referans değişiklik sayılmaz; kullanıcının katmanı sayılır', async () => {
  const { planInplace } = await import('../src/dwg/inplace/plan.js');
  const ac = async () => { const d = new CadDocument(); d.addEntities('x', [LN()]); const b = (await dwg(writeDxf2004(d, DWG_DXF_OPTS), 'js')).bytes, o = openDocument(env, 'k.dwg', b).doc; assert.ok(o._dwgInplace, 'anlık görüntü'); assert.ok(planInplace(o, o._dwgInplace).ok); o.dirty = false; return o; };
  const yukle = (o) => { o.layers.set('ref|A', { name: 'ref|A', color: '#ffffff' }); o.blocks.set('ref', block('ref', [LN()])); };
  let o = await ac(), bitti = registry.dwgSameRest(o); yukle(o); assert.equal(planInplace(o, o._dwgInplace).ok, false); bitti(); assert.ok(planInplace(o, o._dwgInplace).ok);
  o.layers.set('YENI', { name: 'YENI', color: '#ffffff' }); assert.equal(planInplace(o, o._dwgInplace).ok, false); assert.equal(registry.dwgSameRest(o), null);
  o = await ac(); bitti = registry.dwgSameRest(o); yukle(o); o.dirty = true; bitti(); assert.equal(planInplace(o, o._dwgInplace).ok, false, 'arada düzenlendi');
});

test('iki sekmeyi değiştiren adım yarım geri alınırsa söylenir', async () => {
  const { commitAcross, undoneHalf } = await import('../src/multicommit.js');
  const kurul = () => { const a = new CadDocument(), b = new CadDocument(), [i] = a.addEntities('x', [LN()]), [j] = b.addEntities('x', [LN()]), ch = (d, id) => { const e = d.items.get(id).e; return [{ id, before: structuredClone(e), after: { ...structuredClone(e), layer: 'Z' } }]; }; commitAcross(a, new Map([[a, ch(a, i)], [b, ch(b, j)]]), 'ortak'); return [a, b]; };
  let [a, b] = kurul(); a.undo(); assert.equal(undoneHalf(a), false);
  [a, b] = kurul(); b.addEntities('sonra', [LN(9)]); a.undo(); assert.equal(undoneHalf(a), true, 'öteki sekmede iş yapılmış');
  [a, b] = kurul(); b.undo(); assert.equal(undoneHalf(b), true, 'yalnız bağlı parça'); a.undo(); assert.equal(undoneHalf(a), false);
});
