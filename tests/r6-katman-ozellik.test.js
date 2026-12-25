// R6 katman-ozellik: çizgi tipi yöneticisi (.lin, -LINETYPE), LIST, COLOR/CECOLOR, LWEIGHT, CHPROP, SETBYLAYER, FILTER, LAYERP,
// COPYTOLAYER, LAYVPI, katman açıklaması (docs/features/{textltype,ozellikler,katman-araclari}.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { setHost, getSysvar, setSysvar, registry } from '../src/ext-api.js';
import { SYSVARS } from '../src/sysvars.js';
import { keywordConflicts } from '../src/prompt.js';
import { CommandEngine, parseScript } from '../src/cmdengine.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import * as PW from '../src/dxf/patchwriter.js';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { parseLin, parsePattern, toLin, builtinLtypes, addLtypes, ltypeBlocker, ltypeUsage } from '../src/ltypelib.js';
import { listText } from '../src/props/list.js';
import { defsFor, ctxOf } from '../src/props/registry.js';
import { parseEntityColor, parseEntityLw, applyValues, byLayerChanges } from '../src/props/chprop.js';
import { filterIds, itemText, parseList } from '../src/props/filterlist.js';
import { patchLayers, applyLayerEdits, layerFrom, listLayers } from '../src/layertable.js';
import { setProps } from '../src/ext/layerpalette.js';
import { isVpFrozen } from '../src/vplayers.js';
import { buildMLeader } from '../src/mleader.js';
import { applyField } from '../src/props/model.js';
import { adoptCurrent, layerNamed, noteCurrent, vcadCurrent } from '../src/props/current.js';
import * as LS from '../src/layerstates.js';
import { ACI, setLayerColor } from '../src/colors.js';
import { makeAttdef } from '../src/block/core.js';
import { makeSolidEntity } from '../src/kernel3d/api.js';
import { makeMesh } from '../src/kernel3d/mesh.js';
import '../src/ext/laytools.js';
import '../src/ext/laytools2.js';
import '../src/ext/propspalette.js';
import { CHPROP_KEYS } from '../src/ext/propcmds.js';
import { previewSvg } from '../src/ext/linetypes.js';
import '../src/ext/listcmd.js';
import '../src/ext/filtercmd.js';
import { explodeEntity } from '../src/modify.js';
import { purgeScan } from '../src/hygiene.js';
import { rename as renameLayer } from '../src/ext/layerpalette.js';

const line = (y, layer, extra = {}) => ({ type: 'LINE', layer, colorIndex: 256, startPoint: { x: 0, y, z: 0 }, endPoint: { x: 100, y, z: 0 }, ...extra });
function mk() {
  const doc = new CadDocument();
  for (const n of ['A', 'B', 'C']) doc.addLayer(n);
  const ids = doc.addEntities('x', [line(0, 'A'), line(20, 'B'), line(40, 'C'), line(60, '0')]);
  const renderer = { canvas: { addEventListener() {}, focus() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1e3, -1e3, 1e3, 1e3], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {} };
  const msgs = [], shown = [];
  const app = { renderer, doc, message: (m) => msgs.push(m), prompt() {}, onTool() {}, aliases: {}, showText: (a, b) => shown.push(b) };
  const ed = new Editor(app);
  setHost({ app, editor: ed, renderer, get doc() { return ed.doc; }, modelDoc: doc, toast: (m) => msgs.push(m), renderLayers() {} });
  SYSVARS.bindContext({ doc, editor: ed, app });
  const sel = (...l) => { ed.sel.clear(); for (const i of l) ed.sel.add(ids[i]); };
  return { ed, doc, ids, msgs, shown, sel, app, L: (n) => doc.layers.get(n), E: (i) => doc.items.get(ids[i]).e, type: (...l) => { for (const x of l) if (x === '') ed.enter(); else ed.input(x); } };
}

test('.lin: basit, gömülü yazı, şekil, hatalı satır; yaz → oku aynı tanımı verir', () => {
  const r = parseLin('\uFEFF;; yorum\r\n*K1,Kesik __ __\r\nA,12.5,-3\r\n*GAZ,hat\r\nA,12,-2,["GAZ, X",STANDARD,S=2,U=90,X=-1,Y=-0.5],-6\r\n*SEK,şekil\r\nA,5,-1,[CIRC1,ltypeshp.shx,S=1],-1\r\n*BOZ,x\r\nA,abc\r\n*SON,eksik');
  assert.deepEqual(r.defs.map((d) => d.name), ['K1', 'GAZ', 'SEK']);
  assert.deepEqual(r.defs[0].pattern, [12.5, -3]); assert.equal(r.defs[0].total, 15.5);
  const g = r.defs[1].elems[1];
  assert.equal(g.text, 'GAZ, X'); assert.equal(g.s, 2); assert.equal(g.style, 'STANDARD'); assert.ok(Math.abs(g.r - Math.PI / 2) < 1e-12);
  assert.deepEqual(r.shapes.get('SEK'), ['CIRC1']); assert.deepEqual(r.defs[2].pattern, [5, -1, -1]);
  assert.deepEqual(r.errors.map((e) => e.name), ['BOZ', 'SON']);
  assert.deepEqual(parseLin(toLin(r.defs)).defs, r.defs);
  for (const bad of ['12,-3', 'A,0,0', 'A,-3', 'A,1,-1,[ "x",', 'A,1,1,1,1,1,1,1,1,1,1,1,1,1']) assert.throws(() => parsePattern(bad), undefined, bad);
});

test('yerleşik kitaplık: adlar benzersiz, desenler geçerli, .lin olarak gidip gelir', () => {
  const l = builtinLtypes();
  assert.equal(new Set(l.map((d) => d.name)).size, l.length);
  assert.deepEqual(parseLin(toLin(l)).errors, []);
  for (const n of ['HIDDEN2', 'CENTERX2', 'ISO_04', 'HAT_YG']) assert.ok(l.some((d) => d.name === n), n);
  for (const d of l) assert.ok(d.pattern.length <= 12 && d.total > 0);
  assert.match(previewSvg({ ...l.find((d) => d.name === 'HAT_AG'), elems: [{ len: 24, flag: 2, text: '<b>', x: 0, y: 0 }] }), /&lt;b&gt;/);
});

test('-LINETYPE: yükle, geçerli yap, oluştur; geri alma; kullanılan tip silinemez', () => {
  const { ed, doc, type, msgs } = mk();
  ed.run('-LINETYPE'); type('L', 'CENTER2');
  assert.ok(doc.ltypes.has('CENTER2')); type('S', 'CENTER2'); assert.equal(getSysvar('CELTYPE'), 'CENTER2');
  type('C', 'OZEL', 'ozel tip', '10,-2,0,-2', '');
  assert.deepEqual(doc.ltypes.get('OZEL').pattern, [10, -2, 0, -2]);
  doc.undo(); assert.ok(!doc.ltypes.has('OZEL')); doc.redo(); assert.ok(doc.ltypes.has('OZEL'));
  assert.match(ltypeBlocker(doc, 'CENTER2'), /kullanılıyor/); // CELTYPE
  assert.equal(ltypeBlocker(doc, 'OZEL'), null);
  doc.layers.get('A').lt = 'OZEL'; assert.equal(ltypeUsage(doc).get('OZEL'), 1);
  assert.deepEqual(addLtypes(doc, [{ name: 'ozel', pattern: [1, -1], total: 2 }]).kept, ['OZEL']);
  ed.run('-LINETYPE'); type('S', 'YOK'); assert.match(msgs.at(-1), /yüklü değil/); ed.cancel();
});

test('betik: -LINETYPE Load ve CHPROP (tek geri alma adımı, yüklü olmayan tip reddedilir)', async () => {
  const { doc, ids, E } = mk();
  const eng = new CommandEngine({ doc, print() {}, evalLisp() {}, getSelection: async () => null });
  await eng.run(parseScript('-LINETYPE L HIDDEN2 acad.lin \n'));
  assert.ok(doc.ltypes.has('HIDDEN2'));
  const n = doc.undoStack.length;
  await eng.run(parseScript('CHPROP ALL  C 1 LT HIDDEN2 LW 0.50 TR 30 LA B \n'));
  assert.equal(doc.undoStack.length, n + 1);
  for (const i of [0, 3]) { assert.equal(E(i).colorIndex, 1); assert.equal(E(i).lineType, 'HIDDEN2'); assert.equal(E(i).layer, 'B'); assert.equal(E(i).transparencyType, 3); }
  await assert.rejects(eng.run(parseScript('CHPROP ALL  LT OLMAYAN \n')));
  assert.equal(doc.items.size, ids.length);
});

test('LIST: her kayıtlı tür için alanlar; 50 sınırı yok; UCS / köşeler', () => {
  const { ed, doc, shown } = mk();
  doc.addEntities('y', Array.from({ length: 60 }, (_, i) => line(100 + i, 'A')));
  doc.addEntities('p', [{ type: 'LWPOLYLINE', layer: 'B', colorIndex: 1, handle: 'ab', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 10, y: 0, bulge: 1 }, { x: 10, y: 5 }] }]);
  ed.selectAll(); ed.run('LIST');
  const s = shown.at(-1);
  assert.equal(s.match(/uzunluk 100/g).length, 64);
  assert.match(s, /tutamaç: AB/); assert.match(s, /3 köşe/); assert.match(s, /bulge 1/); assert.match(s, /Alan: /); assert.match(s, /alan: Model/);
  ed.run('DBLIST'); assert.equal(shown.at(-1), s);
  assert.match(listText([{ type: 'BILINMEYEN', layer: '0' }], {}), /BILINMEYEN/); // özel türde çökme yok
  for (const ty of ['CIRCLE', 'TEXT']) assert.ok(defsFor(ty, null, ctxOf()).length > 8);
});

test('COLOR / CECOLOR / LWEIGHT: girdiler ve yeni nesne özellikleri', () => {
  const { ed, type, msgs } = mk();
  assert.deepEqual(['ByLayer', '0', '256', '257', 'Mavi', 'kırmızı', '10,20,30', '#FF0000', '300,1,1', ''].map(parseEntityColor), [256, 0, 256, null, 5, 1, '#0a141e', '#ff0000', null, null]);
  assert.deepEqual(['ByLayer', 'varsayılan', '0,25', '.5', '0.26', 'x'].map((x) => parseEntityLw(x)), [29, 31, 7, 11, null, null]);
  ed.run('-COLOR'); type('1,2,3'); assert.equal(ed.currentColor, '#010203'); assert.equal(getSysvar('CECOLOR'), 'RGB:1,2,3'); assert.equal(getSysvar('CECOLOR'), 'RGB:1,2,3');
  setSysvar('CECOLOR', 'RED'); assert.equal(ed.currentColor, 1); assert.throws(() => setSysvar('CECOLOR', '999'));
  ed.run('-LWEIGHT'); type('abc'); assert.match(msgs.at(-1), /Geçersiz kalınlık/); type('0,5');
  const p = ed.newEntityProps(); assert.equal(p.colorIndex, 1); assert.equal(p.lineweight, 11);
});

test('CHPROP: birkaç özellik tek adımda; kilitli katman atlanır; seçenek harfleri çakışmaz', () => {
  const { ed, doc, sel, E, L, type, msgs } = mk();
  assert.deepEqual(keywordConflicts(CHPROP_KEYS), []);
  L('B').locked = true; sel(0, 1, 2);
  const n = doc.undoStack.length;
  ed.run('CHPROP'); type('_Color', '5', '_LAyer', 'yok', 'c', '_Thickness', '3', '');
  assert.equal(E(0).colorIndex, 5); assert.equal(E(0).layer, 'C'); assert.equal(E(0).thickness, 3); assert.equal(E(1).colorIndex, 256);
  assert.equal(doc.undoStack.length, n + 1); assert.match(msgs.at(-1), /2 nesne değişti · 1 nesne kilitli/);
  doc.undo(); assert.equal(E(0).colorIndex, 256); assert.equal(E(0).layer, 'A');
  assert.equal(applyValues(doc, [...doc.order], { color: 256 }).n, 0);
});

test('SETBYLAYER: nesne ve blok tanımı ByLayer olur, tek adımda geri alınır; ByBlock isteğe bağlı', () => {
  const { ed, doc, ids, type } = mk();
  doc.blocks.set('BLK', { name: 'BLK', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 'A', { colorIndex: 3 }), line(1, 'A', { colorIndex: 0 })] });
  const [id] = doc.addEntities('i', [{ type: 'INSERT', name: 'BLK', layer: 'A', colorIndex: 1, lineweight: 11, insertionPoint: { x: 0, y: 0, z: 0 } }]);
  assert.equal(byLayerChanges(doc, [id], 1).changes.length, 1);
  ed.sel.clear(); ed.sel.add(id); ed.run('SETBYLAYER'); type('_No', '_Yes');
  assert.equal(doc.items.get(id).e.colorIndex, 256); assert.equal(doc.items.get(id).e.lineweight, 29);
  assert.deepEqual(doc.blocks.get('BLK').entities.map((e) => e.colorIndex), [256, 0]);
  doc.undo();
  assert.equal(doc.items.get(id).e.colorIndex, 1); assert.deepEqual(doc.blocks.get('BLK').entities.map((e) => e.colorIndex), [3, 0]);
  assert.equal(doc.items.size, ids.length + 1);
});

test('FILTER: VE / VEYA / DEĞİL, tür + özellik, ayraç hataları', () => {
  const { doc, ids } = mk();
  const [c] = doc.addEntities('c', [{ type: 'CIRCLE', layer: 'A', colorIndex: 1, center: { x: 0, y: 0, z: 0 }, radius: 7 }]);
  const cr = (prop, op, value, type = '') => ({ k: 'c', type, prop, op, value }), run = (l) => filterIds(doc, new Set(), l, 'all');
  assert.deepEqual(run([cr('layer', '=', 'A')]), [ids[0], c]);
  assert.deepEqual(run([{ k: '(', op: 'OR' }, cr('layer', '=', 'B'), cr('radius', '>', 5, 'CIRCLE'), { k: ')' }]), [ids[1], c]);
  assert.deepEqual(run([cr('layer', '=', 'A'), { k: '(', op: 'NOT' }, { k: 'c', type: 'CIRCLE' }, { k: ')' }]), [ids[0]]);
  assert.throws(() => run([])); assert.throws(() => parseList([{ k: ')' }])); assert.throws(() => parseList([{ k: '(', op: 'OR' }])); assert.throws(() => parseList([{ k: '(', op: 'NOT' }, cr('layer', '=', 'A'), cr('layer', '=', 'B'), { k: ')' }]));
  assert.match(itemText(cr('radius', '>', 5, 'CIRCLE'), doc), /Yarıçap > 5/);
});

test('LAYERP: yalnız katman ayarını geri alır, çizim kalır; U ile uyumlu', () => {
  const { ed, doc, L, msgs } = mk();
  setProps(['A'], { off: true, color: 3 }, 'x');
  const n = doc.items.size; doc.addEntities('yeni', [line(80, '0')]);
  setProps(['B'], { locked: true }, 'x');
  ed.run('LAYERP'); assert.ok(!L('B').locked); assert.ok(L('A').off);
  ed.run('LAYERP'); assert.ok(!L('A').off); assert.equal(L('A').color, '#ffffff'); assert.equal(doc.items.size, n + 1);
  ed.run('LAYERP'); assert.match(msgs.at(-1), /Geri alınacak katman/);
  doc.undo(); assert.ok(L('A').off); // LAYERP'in kendisi geri alındı
  setProps(['C'], { frozen: true }, 'x'); doc.undo(); assert.ok(!L('C').frozen);
  ed.run('LAYERP'); assert.ok(!L('C').frozen); // U ile geri alınan adım yeniden uygulanmaz
});

test('COPYTOLAYER: yerinde ve kaydırarak; özgün nesne değişmez', () => {
  const { ed, doc, sel, E, type } = mk();
  sel(0); ed.run('COPYTOLAYER'); type('_Name', 'c'); type('');
  let e = [...doc.items.values()].at(-1).e; assert.equal(e.layer, 'C'); assert.equal(E(0).layer, 'A'); assert.equal(e.startPoint.x, 0);
  sel(0); ed.run('COPYTOLAYER'); ed.tool.onPoint([50, 20]); ed.tool.onPoint([0, 0]); ed.tool.onPoint([5, 7]);
  e = [...doc.items.values()].at(-1).e; assert.equal(e.layer, 'B'); assert.equal(e.startPoint.x, 5); assert.equal(e.startPoint.y, 7);
  const n = doc.items.size; doc.undo(); assert.equal(doc.items.size, n - 1);
});

test('LAYVPI: katman öteki pencerelerde donar; geri alınır; modelde çalışmaz', async () => {
  const { ed, doc, app, type, msgs } = mk();
  const vps = [{ id: 1 }, { id: 2 }, { id: 3 }];
  doc.layouts = [{ name: 'P1', viewports: vps.slice(0, 2), entities: [] }, { name: 'P2', viewports: vps.slice(2), entities: [] }];
  ed.run('LAYVPI'); assert.match(msgs.at(-1), /pafta sekmesinde/); await null; assert.equal(ed.tool, null);
  app.inLayout = true; app.layoutIndex = 0; ed.viewportAt = () => vps[0];
  ed.run('LAYVPI'); ed.tool.onPoint([0, 0]); type('A,B');
  assert.deepEqual(vps.map((v) => isVpFrozen(v, 'A')), [false, true, false]);
  doc.undo(); assert.equal(isVpFrozen(vps[1], 'A'), false);
});

test('katman açıklaması ve "yeni pencerelerde dondur": tablo düzenlemesi, sıralama, DXF tam yazım ve kaynak yaması', async () => {
  const d = new CadDocument();
  d.addLayer('A'); d.addLayer('İKİ');
  const { edits } = patchLayers(d, ['A', 'İKİ'], (L) => (L.name === 'A' ? { desc: ' Aydınlatma\nlinyesi ', vpFrozenNew: true } : { desc: 'priz şğı' }));
  assert.equal(d.layers.get('A').desc, 'Aydınlatma linyesi'); assert.equal(layerFrom(d.layers.get('A')).desc, 'Aydınlatma linyesi');
  applyLayerEdits(d, edits, 'before'); assert.equal(d.layers.get('A').desc, undefined); applyLayerEdits(d, edits, 'after');
  assert.deepEqual(listLayers(d, { sort: { key: 'desc', dir: 1 } }).slice(0, 2), ['A', 'İKİ']);
  addLtypes(d, builtinLtypes().filter((x) => ['HAT_AG', 'ISO_04'].includes(x.name)));
  d.addEntities('x', [line(0, 'A', { lineType: 'HAT_AG', colorIndex: 257, color: 0x102030, colorName: 'KITAP$MAVI' }), line(5, 'İKİ', { lineType: 'ISO_04' })]);
  const env = await createEnv(), open = (s) => openDocument(env, 'k.dxf', new TextEncoder().encode(s)).doc;
  const txt = writeDxf2004(d); assert.match(txt, /\n430\r?\nKITAP\$MAVI/);
  const r = open(txt);
  assert.equal(r.layers.get('A').desc, 'Aydınlatma linyesi'); assert.equal(r.layers.get('İKİ').desc, 'priz şğı'); assert.equal(r.layers.get('A').vpFrozenNew, true);
  assert.equal(r.ltypes.get('HAT_AG').elems.find((e) => e.flag & 2).text, 'AG'); assert.deepEqual(r.ltypes.get('ISO_04').pattern, [24, -3, 0, -3]);
  patchLayers(r, ['A'], { desc: 'yeni çğ' }); patchLayers(r, ['İKİ'], { desc: '' });
  const t2 = writeDxf2004(r); assert.equal(PW.lastPatchReport.mode, 'patch', JSON.stringify(PW.lastPatchReport));
  const r2 = open(t2); assert.equal(r2.layers.get('A').desc, 'yeni çğ'); assert.equal(r2.layers.get('İKİ').desc, undefined);
});

test('renk kitabı adı DXF gidiş-dönüşünde kalır; renk değişince eski ad dosyada kalmaz', async () => {
  const d = new CadDocument();
  d.addEntities('x', [line(0, '0', { colorIndex: 257, color: 0x102030, colorName: 'KITAP$MAVI' }), line(5, '0', { colorIndex: 257, color: 0x102030, colorName: 'KITAP$MAVI' })]);
  const env = await createEnv(), open = (s) => openDocument(env, 'k.dxf', new TextEncoder().encode(s)).doc;
  const r = open(writeDxf2004(d)), [a, b] = [...r.order];
  assert.equal(r.items.get(a).e.colorName, 'KITAP$MAVI');
  applyValues(r, [a], { color: '#ff0000' });
  const s = writeDxf2004(r); assert.equal((s.match(/KITAP\$MAVI/g) || []).length, 1);
  const r2 = open(s), [x, y] = [...r2.order].map((i) => r2.items.get(i).e);
  assert.equal(x.color, 0xff0000); assert.ok(!x.colorName); assert.equal(y.colorName, 'KITAP$MAVI'); assert.ok(b);
});

test('palet: yerel çoklu kılavuzun yazısı ve yüksekliği düzenlenir; dosyadan gelen de (r5), yerel modele çevrilemeyen salt okunur', () => {
  const { doc } = mk(), c = ctxOf({ doc });
  const m = buildMLeader({ leaders: [[[0, 0]]], landing: [10, 10], text: 'Eski', props: { layer: '0', colorIndex: 256 } });
  const [i, k] = doc.addEntities('m', [m, { ...structuredClone(m), _ml: undefined, contentType: 3 }]), [r] = doc.addEntities('m', [{ ...structuredClone(m), _ml: undefined }]);
  const f = (key) => defsFor('MULTILEADER', null, c).find((d) => d.key === key), e = (id) => doc.items.get(id).e;
  assert.ok(applyField(doc, [k], f('contents'), 'x', c).error);
  applyField(doc, [i], f('contents'), 'Yeni\nsatır', c); applyField(doc, [i], f('height'), 5, c);
  assert.equal(e(i).textContent, 'Yeni\\Psatır'); assert.equal(e(i).textHeight, 5); assert.equal(e(k).textContent, 'Eski');
  applyField(doc, [r], f('contents'), 'Okunan', c); assert.equal(e(r).textContent, 'Okunan'); assert.ok(e(r)._ml, 'ilk düzenlemede yerel olur');
  assert.equal(defsFor('MULTILEADER', null, c).filter((d) => d.label === 'Ok boyu').length, 1, 'alanlar tek modülde (src/ext/mleaderui.js)');
  assert.equal(f('mlcount').get(e(i)), 1);
});

test('komut adları birbirini ezmez', () => {
  const want = { LINETYPE: 'ltypeinfo', COLOR: 'color', LWEIGHT: 'lweight', CHPROP: 'chprop', FILTER: 'filter', LAYERP: 'layerp', LAYVPI: 'layvpi', DBLIST: 'dblist' };
  for (const [k, v] of Object.entries(want)) assert.equal(registry.commands[k], v);
});

test('CLAYER / CECOLOR / CEL*: çizimle açılır, DXF tam yazım ve yamada saklanır; değişmeyen başlık aynen kalır', async () => {
  const { ed, doc } = mk();
  doc.addLayer('Duvar ĞŞ'); doc.addLayer('Donuk').frozen = true;
  addLtypes(doc, builtinLtypes().filter((x) => x.name === 'HIDDEN2'));
  ed.currentLayer = 'Duvar ĞŞ'; ed.currentColor = 3; doc.header.CELTSCALE = 2;
  assert.deepEqual(vcadCurrent(ed), { layer: 'Duvar ĞŞ', color: 3 });
  const env = await createEnv(), open = (s) => openDocument(env, 'k.dxf', new TextEncoder().encode(s)).doc;
  const r = open(writeDxf2004(doc));
  assert.equal(r.header.CLAYER, 'Duvar ĞŞ'); assert.equal(r.header.CECOLOR, 3); assert.equal(r.header.CELTSCALE, 2);
  const e2 = {}; adoptCurrent(e2, r, r.header); assert.deepEqual(e2, { currentLayer: 'Duvar ĞŞ', currentColor: 3 });
  adoptCurrent(e2, r, { layer: 'Donuk', color: '#010203' }); assert.deepEqual(e2, { currentLayer: '0', currentColor: '#010203' });
  adoptCurrent(e2, r, { layer: 'duvar ğş' }); assert.equal(e2.currentLayer, 'Duvar ĞŞ');
  // yama: değişmedi → aynı metin; değişti → yalnız başlık
  const src = writeDxf2004(r); assert.equal(PW.lastPatchReport.mode, 'patch');
  const again = open(src); assert.equal(writeDxf2004(again), src);
  noteCurrent(again, 'layer', 'A'); noteCurrent(again, 'color', '#ff0000');
  Object.assign(again.header, { CELTSCALE: 7, CELWEIGHT: 25, CELTYPE: 'HIDDEN2' }); addLtypes(again, builtinLtypes().filter((x) => x.name === 'HIDDEN2'));
  const t2 = writeDxf2004(again); assert.equal(PW.lastPatchReport.mode, 'patch', JSON.stringify(PW.lastPatchReport));
  const b = open(t2);
  assert.deepEqual(['CLAYER', 'CECOLOR', 'CELTSCALE', 'CELWEIGHT', 'CELTYPE'].map((k) => b.header[k]), ['A', 1, 7, 25, 'HIDDEN2']);
  assert.ok(b.ltypes.has('HIDDEN2')); // geçerli tipin LTYPE kaydı da yazıldı
  assert.equal(b.items.size, again.items.size);
});

test('DWG: geçerli katman, renk ve çizgi tipi başlıktan okunur', async () => {
  const env = await createEnv();
  for (const f of ['example_2000.dwg', 'example_2018.dwg']) {
    const { doc: d } = openDocument(env, f, new Uint8Array(fs.readFileSync(new URL('../samples/' + f, import.meta.url))));
    assert.ok(d.layers.has(d.header.CLAYER), f); assert.equal(d.header.CECOLOR, 256); assert.equal(d.header.CELTYPE, 'BYLAYER');
  }
});

test('özellikler: öznitelik tanımının alanları düzenlenir (düz ve iç içe yazı) ve DXF\'te korunur', async () => {
  const doc = new CadDocument();
  const flat = makeAttdef({ tag: 'NO', prompt: 'Numara', value: '1', height: 2.5, pt: [10, 20], layer: '0' });
  const nested = { type: 'ATTDEF', layer: '0', colorIndex: 256, tag: 'AD', prompt: 'Ad', flags: 1, text: { startPoint: { x: 1, y: 2 }, endPoint: { x: 0, y: 0 }, textHeight: 3, rotation: 0, styleName: 'Standard', halign: 0, valign: 0 } };
  const ids = doc.addEntities('x', [flat, nested]);
  const c = ctxOf({ doc }), defs = defsFor('ATTDEF', null, c), D = (k) => defs.find((d) => d.key === k);
  const set = (k, v, on = ids) => applyField(doc, on, D(k), v, c);
  assert.equal(set('height', 5).n, 2);
  assert.equal(set('prompt', 'Yeni istem').n, 2);
  assert.equal(set('contents', 'varsayılan').n, 2);
  assert.equal(set('attconstant', true).n, 2);
  assert.equal(set('attinvisible', false).n, 1);
  assert.equal(set('posX', 100).n, 2);
  assert.ok(set('tag', 'BOŞ LUK').error);
  assert.equal(set('tag', 'pano', [ids[0]]).n, 1);
  const get = (id, k) => D(k).get(doc.items.get(id).e, c);
  for (const id of ids) assert.deepEqual(['height', 'prompt', 'contents', 'attconstant', 'attinvisible', 'posX'].map((k) => get(id, k)), [5, 'Yeni istem', 'varsayılan', true, false, 100]);
  assert.equal(typeof doc.items.get(ids[1]).e.text, 'object');
  const env = await createEnv({ fork: false });
  const back = [...openDocument(env, 'a.dxf', new TextEncoder().encode(writeDxf2004(doc))).doc.items.values()].map((i) => i.e).filter((e) => e.type === 'ATTDEF');
  assert.deepEqual(back.map((e) => ['tag', 'prompt', 'contents', 'height', 'attconstant', 'posX'].map((k) => D(k).get(e, c))),
    [['PANO', 'Yeni istem', 'varsayılan', 5, true, 100], ['AD', 'Yeni istem', 'varsayılan', 5, true, 100]]);
  doc.undo(); assert.equal(get(ids[0], 'tag'), 'NO');
});

test('özellikler: 3B katıda hacim, alan ve boyut; toleransta içerik ve konum', () => {
  const pos = [0, 0, 0, 2, 0, 0, 2, 3, 0, 0, 3, 0, 0, 0, 4, 2, 0, 4, 2, 3, 4, 0, 3, 4];
  const tri = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  const e = makeSolidEntity(makeMesh(pos, tri), { layer: '0' }), c = ctxOf();
  const v = Object.fromEntries(defsFor('VSOLID', e, c).filter((d) => d.cat === 'geometry').map((d) => [d.key, d.get(e, c)]));
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-4, `${a} ≠ ${b}`);
  near(v.volume, 24); near(v.sarea, 52); near(v.sizeX, 2); near(v.sizeY, 3); near(v.sizeZ, 4);
  const tol = { type: 'TOLERANCE', layer: '0', styleName: 'ISO-25', insertionPoint: { x: 5, y: 6, z: 0 }, text: '{\\Fgdt;j}%%v0.1%%vA', _xf: [1, 0, 0, 1, 10, 0] };
  const T = Object.fromEntries(defsFor('TOLERANCE', tol, c).map((d) => [d.key, d]));
  assert.equal(T.contents.get(tol, c), 'j | 0.1 | A'); assert.equal(T.contents.set, undefined);
  assert.deepEqual([T.posX.get(tol, c), T.posY.get(tol, c)], [15, 6]);
});

test('katman durumu: renkten bulunamayan ACI (10, 50 …) geri yüklemede korunur, renk değişince eskisi kalmaz', () => {
  const doc = new CadDocument();
  setLayerColor(doc.addLayer('A'), ACI[10], 10);
  assert.equal(doc.layers.get('A').aci, 10);
  const s = LS.captureState(doc, '0', { name: 'D' });
  setLayerColor(doc.layers.get('A'), ACI[3], 3);
  const r = LS.computeRestore(doc, s);
  LS.applyEdits(doc, r.edits, 'after'); assert.equal(doc.layers.get('A').aci, 10); assert.equal(doc.layers.get('A').color, ACI[10]);
  LS.applyEdits(doc, r.edits, 'before'); assert.equal(doc.layers.get('A').aci, undefined); assert.equal(doc.layers.get('A').color, ACI[3]);
  assert.equal([LS.parseLas(LS.exportLas([s]))].flat().map((x) => x.states?.[0] ?? x)[0].layers.find((L) => L.name === 'A').aci, 10);
});

test('katman süzgeci: çizdir ve açıklama koşulu; ad eşleşmesi i/I ayrımı yapmaz', () => {
  const doc = new CadDocument();
  doc.addLayer('WIRING').plot = false; doc.addLayer('B').desc = 'Kuvvet tesisatı';
  const m = (rules) => [...doc.layers.values()].filter((L) => LS.filterMatch(L, LS.normalizeFilter({ type: 'prop', name: 'F', rules }))).map((L) => L.name);
  assert.deepEqual(m({ plot: false }), ['WIRING']);
  assert.deepEqual(m({ desc: 'Kuvvet*' }), ['B']);
  assert.equal(layerNamed(doc, 'wiring'), 'WIRING');
});

// ------------------------------------------------------------------ bağımsız inceleme düzeltmeleri
const sample = (env, f) => openDocument(env, f, new Uint8Array(fs.readFileSync(new URL('../samples/' + f, import.meta.url)))).doc;
const reopen = (env, text) => openDocument(env, 'k.dxf', new TextEncoder().encode(text)).doc;

test('gerçek renk (62 + 420): açılışta en yakın ACI değerine düşmez, yeniden kaydedince kalır', async () => {
  const env = await createEnv(), { doc, ids } = mk();
  applyValues(doc, [ids[0]], { color: '#123456' });
  const a = reopen(env, writeDxf2004(doc)), e = [...a.items.values()].find((i) => i.e.layer === 'A').e;
  assert.equal(e.colorIndex, 257); assert.equal(e.color, 0x123456);
  assert.equal(defsFor('LINE', e, ctxOf({ doc: a })).find((d) => d.key === 'color').get(e), '#123456');
  applyValues(a, [[...a.items].find(([, i]) => i.e === e || i.e.layer === 'A')[0]], { ltscale: 2 }); // kayıt yeniden yazılır
  const b = [...reopen(env, writeDxf2004(a)).items.values()].find((i) => i.e.layer === 'A').e;
  assert.equal(b.color, 0x123456); assert.equal(b.colorIndex, 257); assert.equal(b.lineTypeScale, 2);
});

test('tablo ve çoklu kılavuzun genel özellikleri kaynak kayıtta yerinde değişir: kayıp ve patlatma yok', async () => {
  const env = await createEnv(), d = sample(env, 'example_2000.dxf');
  const ids = [...d.items.values()].filter((i) => i.e._tbl || i.e.type === 'MULTILEADER').map((i) => i.id);
  assert.equal(ids.length, 2);
  addLtypes(d, builtinLtypes().filter((x) => x.name === 'HIDDEN2')); d.addLayer('Çığ Ş');
  assert.equal(applyValues(d, ids, { color: '#0a0b0c', layer: 'Çığ Ş', ltype: 'HIDDEN2', lweight: 7, ltscale: 3 }).n, 2);
  const out = writeDxf2004(d), srcTable = (s) => /ACAD_TABLE\r?\n\s*5\r?\n4F2[\s\S]*?AcDbTable\r?\n([\s\S]*?)\r?\n\s*0\r?\n[A-Z]/.exec(s)[1].replace(/\r/g, '');
  assert.equal(PW.lastPatchReport.mode, 'patch'); assert.equal(PW.lastPatchReport.notWritten, 0);
  assert.equal(srcTable(out), srcTable(d._srcDxf.text)); // tablo gövdesi aynen
  const r = reopen(env, out);
  assert.ok(r.ltypes.has('HIDDEN2'));
  for (const t of ['ACAD_TABLE', 'MULTILEADER']) {
    const e = [...r.items.values()].find((i) => (t === 'ACAD_TABLE' ? i.e._tbl : i.e.type === t)).e;
    assert.deepEqual([e.color, e.layer, e.lineType.toUpperCase(), e.lineweight, e.lineTypeScale], [0x0a0b0c, 'Çığ Ş', 'HIDDEN2', 7, 3], t);
  }
});

test('kaynaktaki geçerli katman silinince DXF yaması $CLAYER\'ı 0 yapar ve katman kaydını bırakmaz', async () => {
  const env = await createEnv(), { doc } = mk(); doc.header = { ...doc.header };
  noteCurrent(doc, 'layer', 'A');
  const src = writeDxf2004(doc); assert.match(src, /\$CLAYER\s+8\s+A\s/);
  const d = reopen(env, src);
  d.deleteIds('x', [...d.items.values()].filter((i) => i.e.layer === 'A').map((i) => i.id)); d.layers.delete('A');
  const out = writeDxf2004(d);
  assert.equal(PW.lastPatchReport.mode, 'patch'); assert.match(out, /\$CLAYER\s+8\s+0\s/);
  assert.ok(!reopen(env, out).layers.has('A'));
});

test('LAYERP: LAYERPMODE = 0 iken yapılan değişiklik geri alınmaz; ad değişen katmanın özelliği geri gelir', () => {
  const { ed, L } = mk();
  try {
    setProps(['A'], { color: ACI[1], aci: 1 }, 'x');
    setSysvar('LAYERPMODE', 0); setProps(['B'], { off: true }, 'x');
    setSysvar('LAYERPMODE', 1); setProps(['C'], { off: true }, 'x');
    ed.run('LAYERP'); assert.equal(!!L('C').off, false); assert.equal(L('B').off, true);
  } finally { setSysvar('LAYERPMODE', 1); }
  setProps(['C'], { locked: true }, 'x');
  assert.ok(renameLayer('C', 'YENİ C') !== false); assert.ok(L('YENİ C').locked);
  ed.run('LAYERP'); assert.equal(!!L('YENİ C').locked, false);
});

test('PURGE: geçerli çizgi tipi, katman durumunun ve çoklu çizgi stilinin tipi silinmez', () => {
  const { doc } = mk(), lib = builtinLtypes().filter((d) => ['HIDDEN2', 'CENTERX2', 'DASHDOT2', 'DOT2'].includes(d.name));
  assert.equal(lib.length, 4); addLtypes(doc, lib); setSysvar('CELTYPE', 'HIDDEN2');
  doc.layerStates = new Map([['S', { name: 'S', layers: [{ name: 'A', lt: 'CENTERX2' }] }]]);
  doc.addEntities('x', [{ type: 'MLINE', layer: '0', colorIndex: 256, vertices: [], _mls: { els: [{ off: 0, color: 256, lt: 'DASHDOT2' }] } }]);
  assert.deepEqual(purgeScan(doc).linetypes, ['DOT2']);
  assert.ok(ltypeUsage(doc).has('DASHDOT2'));
});

test('betik: -LINETYPE Set yüklü olmayan tipi kitaplıktan yükler; CHPROP Color Truecolor', async () => {
  const { doc, E } = mk(), eng = new CommandEngine({ doc, print() {}, evalLisp() {}, getSelection: async () => null });
  await eng.run(parseScript('-LINETYPE S CENTERX2 \n'));
  assert.ok(doc.ltypes.has('CENTERX2')); assert.equal(doc.header.CELTYPE, 'CENTERX2');
  await assert.rejects(eng.run(parseScript('-LINETYPE S OLMAYAN \n')));
  await eng.run(parseScript('CHPROP ALL  C T 10,20,30 \n'));
  assert.equal(E(0).color, 0x0a141e); assert.equal(E(0).colorIndex, 257);
  await assert.rejects(eng.run(parseScript('CHPROP ALL  C T 300,0,0 \n')));
});

test('parçalama: ByBlock çocuk bloğun gerçek rengini alır; aynı değeri vermek değişiklik sayılmaz', () => {
  const { doc, ids } = mk();
  doc.blocks.set('K', { name: 'K', basePoint: { x: 0, y: 0 }, entities: [line(0, '0', { colorIndex: 0 }), line(1, '0', { colorIndex: 1 })] });
  const p = explodeEntity(doc, { type: 'INSERT', name: 'K', layer: 'A', colorIndex: 257, color: 0x123456, insertionPoint: { x: 0, y: 0 }, xScale: 1, yScale: 1 });
  assert.equal(p[0].colorIndex, 257); assert.equal(p[0].color, 0x123456); assert.equal(p[1].colorIndex, 1); assert.equal(p[1].color, undefined);
  const n = doc.undoStack.length;
  assert.equal(applyValues(doc, ids, { color: 256, ltype: 'BYLAYER', thickness: 0, ltscale: 1 }).n, 0); assert.equal(doc.undoStack.length, n);
});

// ------------------------------------------------------------------ ikinci bağımsız inceleme
test('ortak özellikler her türde iki kayıt boyunca kalır: Türkçe katman, varsayılan kalınlık, saydamlık, ByLayer\'a dönüş', async () => {
  const env = await createEnv();
  const sig = (e) => { const D = (k) => defsFor(e.type, e, ctxOf()).find((d) => d.key === k).get(e); return [e.type, e.layer, ...['color', 'ltype', 'lweight', 'transp'].map(D)].join('|'); };
  const all = (d) => new Map([...d.items.values()].map((i) => [String(i.e.handle).toUpperCase(), sig(i.e)]));
  let d = sample(env, 'example_2000.dxf');
  d.addLayer('Çığ Ş');
  for (const v of [{ layer: 'Çığ Ş', color: '#0a0b0c', lweight: 31, transp: 40 }, { color: 0, lweight: 30, transp: 'BYBLOCK' }, { color: 3, lweight: 7, transp: 0 }, { color: 256, lweight: 29, transp: 'BYLAYER' }]) {
    applyValues(d, [...d.order], v);
    const want = all(d);
    d = reopen(env, writeDxf2004(d));
    assert.equal(PW.lastPatchReport.mode, 'patch');
    assert.deepEqual(all(d), want);
    assert.ok(![...d.layers.keys()].some((n) => n.includes('U+')));
  }
});

test('yalnız 440 taşıyan (başka programın) saydamlığı palette doğru okunur', () => {
  const e = { type: 'LINE', layer: '0', transparency: 0x02000099, transparencyType: 3 };
  assert.equal(defsFor('LINE', e, ctxOf()).find((d) => d.key === 'transp').get(e), 40); // 0x99 = 153 → 1 − 153/255
});

test('Türkçe çizgi tipi: katmana atanır, gömülü yazısıyla DXF tam yazım ve yamada kalır', async () => {
  const env = await createEnv(), d = new CadDocument();
  addLtypes(d, parseLin('*KESİK_Ş,x\nA,12,-2,["Şİ",STANDARD,S=2],-6').defs); d.addLayer('A'); d.addLayer('B');
  patchLayers(d, ['A'], { lt: 'KESİK_Ş' }); assert.equal(d.layers.get('A').lt, 'KESİK_Ş');
  d.addEntities('x', [line(0, 'A'), line(1, 'B')]);
  const r = reopen(env, writeDxf2004(d));
  assert.equal(r.layers.get('A').lt, 'KESİK_Ş'); assert.equal(r.ltypes.get('KESİK_Ş').elems.find((e) => e.flag & 2).text, 'Şİ');
  patchLayers(r, ['B'], { lt: 'KESİK_Ş' });
  const q = reopen(env, writeDxf2004(r)); assert.equal(PW.lastPatchReport.mode, 'patch');
  assert.equal(q.layers.get('B').lt, 'KESİK_Ş');
});

test('katman durumu: KABLO_I ile KABLO_İ karışmaz (geri yükleme, DXF, yeniden adlandırma)', async () => {
  const env = await createEnv(), d = new CadDocument();
  setLayerColor(d.addLayer('KABLO_I'), ACI[1], 1); setLayerColor(d.addLayer('KABLO_İ'), ACI[3], 3);
  d.addEntities('x', [line(0, 'KABLO_I'), line(1, 'KABLO_İ')]);
  LS.saveState(d, LS.captureState(d, 'D'));
  const r = reopen(env, writeDxf2004(d));
  for (const x of [d, r]) assert.deepEqual(LS.computeRestore(x, LS.getState(x, 'D')).edits.filter((e) => e.before.color !== e.after.color), []);
  d.layers.set('YENİ', { ...d.layers.get('KABLO_I'), name: 'YENİ' }); d.layers.delete('KABLO_I'); LS.renameLayerRefs(d, 'KABLO_I', 'YENİ');
  assert.deepEqual(LS.getState(d, 'D').layers.map((L) => L.name).sort(), ['0', 'KABLO_İ', 'YENİ']);
});

test('yazılan katman adı desenden önce gelir: KAT.1 yalnız kendisini, E#1 kendisini bulur', () => {
  const n = ['KAT.1', 'KAT-1', 'E#1', 'E11', 'KABLO_I', 'KABLO_İ', 'a'];
  assert.deepEqual(LS.namesMatching(n, 'KAT.1'), ['KAT.1']);
  assert.deepEqual(LS.namesMatching(n, 'e#1, A'), ['E#1', 'a']);
  assert.deepEqual(LS.namesMatching(n, 'KABLO_İ'), ['KABLO_İ']);
  assert.deepEqual(LS.namesMatching(n, 'KAT*'), ['KAT.1', 'KAT-1']);
  assert.deepEqual(LS.namesMatching(n, 'E.1'), []);
});

test('nesne seçim istemi: CHPROP / SETBYLAYER / LAYMCH ALL, Last, Previous, pencere; LAYISO ALL ve kilitli katman', () => {
  const { ed, doc, type, E, L, ids } = mk();
  ed.run('CHPROP'); type('ALL', 'R', '0,0', '', '_C', '1', ''); // R: seçimden çıkar
  assert.deepEqual([0, 1, 2, 3].map((i) => E(i).colorIndex), [256, 1, 1, 1]);
  ed.sel.clear(); ed.run('CHPROP'); type('W', '-5,15', '105,45', '', '_LW', '0.50', '');
  assert.deepEqual([0, 1, 2, 3].map((i) => E(i).lineweight), [undefined, 11, 11, undefined]);
  ed.sel.clear(); ed.run('CHPROP'); type('P', '', '_S', '3', '');
  assert.deepEqual([0, 1, 2, 3].map((i) => E(i).lineTypeScale || 1), [1, 3, 3, 1]);
  ed.sel.clear(); L('B').locked = true;
  ed.run('SETBYLAYER'); type('all', '', '', '');
  assert.deepEqual([1, 2, 3].map((i) => E(i).colorIndex), [1, 256, 256]); assert.equal(E(2).lineweight, 29); // kilitli katman atlanır
  ed.sel.clear(); ed.run('LAYMCH'); type('L', '', 'N', 'a'); assert.equal(E(3).layer, 'A');
  ed.sel.clear(); L('C').frozen = true;
  ed.run('LAYISO'); type('ALL', ''); // kilitli katmandaki seçilir, donuk olan seçilmez
  assert.deepEqual(['0', 'A', 'B', 'C'].map((n) => L(n).locked), [true, false, true, true]);
  assert.equal(doc.items.size, ids.length);
});

test('CLAYER harf duyarsız eşleşir ve donuk katmanı reddeder; CECOLOR BYLAYER / BYBLOCK döndürür', () => {
  const { ed, L } = mk();
  setSysvar('CLAYER', 'b'); assert.equal(ed.currentLayer, 'B');
  L('A').frozen = true;
  assert.throws(() => setSysvar('CLAYER', 'A'), /Donmuş/); assert.throws(() => setSysvar('CLAYER', 'yok'), /yok/);
  assert.equal(ed.currentLayer, 'B');
  ed.currentColor = 256; assert.equal(getSysvar('CECOLOR'), 'BYLAYER');
  setSysvar('CECOLOR', 'byblock'); assert.equal(getSysvar('CECOLOR'), 'BYBLOCK'); assert.equal(ed.currentColor, 0);
});

test('betik: COLOR ve LWEIGHT pencere açmadan değeri okur', async () => {
  const { ed, doc, app } = mk();
  const eng = new CommandEngine({ doc, editor: ed, app, print() {}, evalLisp() {}, getSelection: async () => null });
  await eng.run(parseScript('_.COLOR 3\n')); assert.equal(ed.currentColor, 3);
  await eng.run(parseScript('-COLOR T 1,2,3\n')); assert.equal(ed.currentColor, '#010203'); assert.equal(getSysvar('CECOLOR'), 'RGB:1,2,3');
  await eng.run(parseScript('COLOR _BYLAYER\n')); assert.equal(ed.currentColor, 256);
  await eng.run(parseScript('LWEIGHT 0.5\n')); assert.equal(getSysvar('CELWEIGHT'), 50);
  await assert.rejects(eng.run(parseScript('COLOR 999\n')), /eçersiz renk/);
});

test('palet: aynı değeri yazmak geri alma adımı oluşturmaz', () => {
  const { doc, ids } = mk(), n = doc.undoStack.length, c = ctxOf({ doc });
  for (const d of defsFor('LINE', doc.items.get(ids[0]).e, c)) if (d.set) assert.equal(applyField(doc, [ids[0]], d, d.get(doc.items.get(ids[0]).e, c), { doc }).n, 0, d.key);
  assert.equal(doc.undoStack.length, n);
});

test('yükselme (thickness) ve nesnenin ByBlock / Continuous çizgi tipi açılışta okunur; nesne değişince dosyadan düşmez', async () => {
  const env = await createEnv(), { SAVERS } = await import('./roundtrip/harness.js');
  const doc = new CadDocument(), P = (x, y) => ({ x, y, z: 0 }), o = { layer: 'H', colorIndex: 256, thickness: 5 };
  doc.addLayer('H'); doc.layers.get('H').lt = 'HIDDEN';
  doc.addEntities('x', [line(0, 'H', { thickness: 5 }), { type: 'CIRCLE', ...o, center: P(0, 0), radius: 4 }, { type: 'ARC', ...o, center: P(0, 0), radius: 4, startAngle: 0, endAngle: 1 }, { type: 'POINT', ...o, position: P(1, 1) },
    line(1, 'H', { lineType: 'CONTINUOUS' }), line(2, 'H', { lineType: 'BYBLOCK' }), line(3, 'H')]);
  for (const id of ['dxf2004', 'dwg2000-js', 'dwg2000-wasm']) {
    const s = SAVERS.find((x) => x.id === id);
    if (s.available && !s.available(env)) continue;
    const r = openDocument(env, 't.' + s.ext, await s.save({ env, doc })).doc, es = r.order.map((i) => r.items.get(i).e);
    assert.deepEqual(es.map((e) => e.thickness || 0), [5, 5, 5, 5, 0, 0, 0], id);
    assert.deepEqual(es.map((e) => String(e.lineType || '').toUpperCase()), ['', '', '', '', 'CONTINUOUS', 'BYBLOCK', ''], id);
    r.modifyIds('renk', [...r.order], (e) => { e.colorIndex = 3; }); // kayıt yeniden yazılır
    const b = openDocument(env, 'u.dxf', new TextEncoder().encode(writeDxf2004(r))).doc;
    assert.deepEqual(b.order.map((i) => b.items.get(i).e.thickness || 0), [5, 5, 5, 5, 0, 0, 0], id);
  }
});

test('DWG: katman saydamlığı ve açıklaması okunur', async () => {
  const env = await createEnv(), { SAVERS } = await import('./roundtrip/harness.js');
  // AutoCAD'in yazdığı örnek dosya
  const f = openDocument(env, 'a.dwg', new Uint8Array(fs.readFileSync(new URL('../samples/example_2000.dwg', import.meta.url)))).doc;
  assert.equal(f.layers.get('ADSK_SYSTEM_LIGHTS').desc, 'Special layer for Autodesk lights, do not use');
  const doc = new CadDocument();
  doc.addLayer('ŞEFFAF'); Object.assign(doc.layers.get('ŞEFFAF'), { transparency: 50, desc: 'açıklama ğ' }); doc.addLayer('YARI'); doc.layers.get('YARI').transparency = 20;
  doc.addEntities('x', [line(0, 'ŞEFFAF'), line(1, 'YARI')]);
  for (const s of SAVERS.filter((x) => /^dwg2000/.test(x.id) && (!x.available || x.available(env)))) {
    const r = openDocument(env, 't.dwg', await s.save({ env, doc })).doc, L = r.layers.get('ŞEFFAF');
    assert.deepEqual([L.transparency, L.desc, r.layers.get('YARI').transparency, r.layers.get('YARI').desc], [50, 'açıklama ğ', 20, undefined], s.id);
  }
});

test('DWG (çatal yazıcı): birden çok uygulamanın XDATA\'sı kendi uygulamasında kalır; katman açıklaması saydamlığa karışmaz', async (tc) => {
  const env = await createEnv();
  if (!env.hasFork) { tc.skip('çatal WASM yok'); return; }
  const { writeDwgFromDxf } = await import('../src/dwg/pipeline.js'), { InplaceR2000 } = await import('../src/dwg/inplace/edit.js'), { splitEed } = await import('../src/dwg/forkxdata.js');
  const doc = new CadDocument();
  doc.addLayer('A'); Object.assign(doc.layers.get('A'), { transparency: 50, desc: 'x' });
  doc.addEntities('x', [{ type: 'CIRCLE', layer: 'A', colorIndex: 256, center: { x: 0, y: 0, z: 0 }, radius: 1 }]);
  const app = (n, h) => `  0\nAPPID\n  5\n${h}\n330\n9\n100\nAcDbSymbolTableRecord\n100\nAcDbRegAppTableRecord\n  2\n${n}\n 70\n0\n`;
  let txt = writeDxf2004(doc).replace(/\r\n/g, '\n');
  const at = txt.search(/ *0\nENDTAB\n/g) < 0 ? -1 : txt.indexOf('ENDTAB', txt.search(/TABLE\n\s*2\nAPPID\n/)), cut = txt.lastIndexOf('\n', txt.lastIndexOf('\n', at) - 1) + 1;
  txt = txt.slice(0, cut) + app('ZED1', 'FA1') + app('ZED2', 'FA2') + txt.slice(cut);
  const had = txt;
  txt = txt.replace(/(AcDbCircle\n(?:\s*\d+\n[^\n]*\n)*?)(\s*0\n)/, '$11001\nZED1\n1000\nbir\n1010\n1.0\n1020\n2.0\n1030\n3.0\n1070\n5\n1001\nZED2\n1002\n{\n1040\n2.5\n1002\n}\n$2');
  assert.notEqual(txt, had);
  const r = writeDwgFromDxf(txt, { lib: env.lib, fork: await env.newFork(), backend: 'wasm' });
  assert.ok(r.check.ok); assert.ok(!r.notes.some((n) => /XDATA/.test(n)), String(r.notes));
  const S = new InplaceR2000(r.bytes), eed = [...S.doc.objects.keys()].map((h) => { try { return S.open(h).o; } catch { return null; } }).filter((o) => o?.eed?.length > 1);
  assert.deepEqual(eed.find((o) => o.name === 'A').eed.map((x) => x.data[0]), [71, 0]); // AcCmTransparency 1071 · AcAecLayerStandard 1000
  const c = openDocument(env, 't.dwg', r.bytes).doc, back = writeDxf2004(c).replace(/\r\n/g, '\n');
  assert.match(back, /1001\nZED1\n\s*1000\nbir\n/); assert.match(back, /1001\nZED2\n\s*1002\n\{\n\s*1040\n2\.5\n/);
  assert.deepEqual([c.layers.get('A').transparency, c.layers.get('A').desc], [50, 'x']);
  assert.equal(splitEed([70, 1, 0, 99], [{ app: 1, codes: [70] }, { app: 2, codes: [70] }]), null); // örtüşmeyen veri ayrılmaz
});

test('nesneler dış referans katmanına konamaz (LAYMCH, LAYMRG, COPYTOLAYER, CHPROP, betik); kilitli katmandaki atlanan nesne bildirilir', async () => {
  const { ed, doc, type, E, L, app, msgs, sel } = mk();
  doc.addLayer('REF|K');
  const none = () => assert.ok([...doc.items.values()].every((i) => !i.e.layer.includes('|')));
  sel(0); ed.run('-LAYMCH'); type('N', 'REF|K'); assert.match(msgs.at(-1), /REF\|K/); ed.finishTool(); none();
  ed.sel.clear(); ed.run('-LAYMRG'); type('N', 'A', '', 'N', 'REF|K'); ed.finishTool(); assert.ok(L('A')); none();
  sel(0); ed.run('COPYTOLAYER'); type('N', 'REF|K'); assert.match(msgs.at(-1), /REF\|K/); ed.finishTool(); assert.equal(doc.items.size, 4);
  sel(0); ed.run('CHPROP'); type('LA', 'REF|K'); assert.match(msgs.at(-1), /REF\|K/); ed.finishTool(); none();
  const eng = new CommandEngine({ doc, editor: ed, app, print() {}, evalLisp() {}, getSelection: async () => null });
  await assert.rejects(eng.run(parseScript('CHPROP ALL  LA REF|K \n')), /REF\|K/); none();
  L('B').locked = true;
  sel(0, 1); ed.run('LAYCUR'); assert.equal(E(0).layer, '0'); assert.equal(E(1).layer, 'B'); assert.match(msgs.at(-1), /1 nesne kilitli katmanda/);
});

test('betik ve komut satırı aynı renk ve kalınlık yazımlarını kabul eder', async () => {
  const { ed, doc, app, E } = mk();
  const eng = new CommandEngine({ doc, editor: ed, app, print() {}, evalLisp() {}, getSelection: async () => null });
  await eng.run(parseScript('COL eflatun\n')); assert.equal(ed.currentColor, 6);
  await eng.run(parseScript('COLOR #0A0b0C\n')); assert.equal(ed.currentColor, '#0a0b0c');
  await eng.run(parseScript('LW 0.22\nCHPROP ALL  LW 0.22 \n')); assert.equal(getSysvar('CELWEIGHT'), 20);
  assert.equal(E(0).lineweight, parseEntityLw('0.22', true));
  await assert.rejects(eng.run(parseScript('LWEIGHT kalin\n')), /kalınlığı: kalin/); assert.equal(getSysvar('CELWEIGHT'), 20);
});

test('DXF: kalınlığı yazılmamış katman (370 yok, R12) Varsayılan kalınlıkta açılır, 0,00 mm sayılmaz', async () => {
  const env = await createEnv(), { writeDxf } = await import('../src/dxfwriter.js'), open = (s) => openDocument(env, 'k.dxf', new TextEncoder().encode(s)).doc;
  const doc = new CadDocument(); doc.addLayer('A'); doc.addLayer('İNCE').lw = 0; doc.addLayer('K').lw = 35; doc.addEntities('x', [line(0, 'A')]);
  const full = writeDxf2004(doc), lw = (d) => ['0', 'A', 'İNCE', 'K'].map((n) => d.layers.get(n).lw);
  assert.deepEqual(lw(open(full)), [null, null, 0, 35]); // yazılmış 0 mm aynen kalır
  assert.deepEqual(lw(open(full.replace(/^ *370\r?\n[^\n]*\n/gm, ''))), [null, null, null, null]);
  const r12 = open(writeDxf(doc)); assert.deepEqual([...r12.layers.values()].map((L) => L.lw), [null, null, null, null]);
  const out = [...writeDxf2004(r12).matchAll(/AcDbLayerTableRecord[\s\S]*?\n *370\r?\n([^\r\n]*)/g)].map((m) => m[1].trim());
  assert.ok(out.length > 3 && out.every((v) => v === '-3'), String(out)); // yeniden kayıtta 0 mm'ye dönüşmez
});
