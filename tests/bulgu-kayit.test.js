// kayit bulguları: kaydetme ile açma arasında sessiz kayıp olmaz (docs/features/kayit-akisi.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, openDocument, sampleSources } from './roundtrip/harness.js';
import { CadDocument } from '../src/document.js';
import { registry as EXT, setHost, getSysvar, setSysvar, runSaveHandlers, savePathNeedsRewrite } from '../src/ext-api.js';
import { encodeVcad } from '../src/vcadfile.js';
import { readProject } from '../src/vcadrecover.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { createSaver } from '../src/savedrawing.js';
import { dxfDataLoss } from '../src/docdata.js';
import { saveReport } from '../src/lossreport.js';
import { wblockNative, wblockDxf } from '../src/block/wblock.js';
import { buildClip, encodeClip, decodeClip, planPaste, commitPaste } from '../src/clipboard/clip.js';
import { dsState, defaultStyle } from '../src/dimstyle.js';
import { styleTable as mlTable, normalizeStyle as mlStyle, buildMLeader } from '../src/mleader.js';
import { makeAssoc, boundaryPathOf } from '../src/hatchassoc.js';
import { styleTable as tableStyles } from '../src/table/model.js';
import { installFrom } from '../src/content.js';
import { tableTx } from '../src/tabletx.js';
import { world, line } from './_sekme-world.js';

const env = await createEnv({ fork: false });
const quiet = (f) => { const s = { ...console }; console.log = console.warn = console.info = console.error = () => {}; try { return f(); } finally { Object.assign(console, s); } };
const host = (doc) => { quiet(() => setHost({ app: { message() {} }, modelDoc: doc, doc, toast() {}, h: () => ({}), openDlg: async () => null })); return doc; };
const LN = (x = 100) => ({ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x, y: 0, z: 0 } });
const hook = (k) => EXT.nativeHooks.find((h) => h.key === k);
const reopen = (doc) => { const p = encodeVcad(doc.toNative()), u8 = typeof p.data === 'string' ? new TextEncoder().encode(p.data) : p.data, d = host(new CadDocument()); quiet(() => d.loadNative(readProject(u8.slice().buffer).obj, 'a.vcad')); return d; };

// ---------------------------------------------------------------- DXF'in taşımadığı veri
/** Kaydet akışı; pencere metinleri ve yazılanlar */
function saver(doc) {
  const A = { dialogs: [], saves: [], toasts: [] };
  const text = (e) => (typeof e === 'string' ? e : [e.textContent || '', ...(e.kids || []).map(text)].join(' '));
  const h = (tag, a = {}, ...kids) => ({ tag, ...a, kids: kids.flat().filter((x) => x != null), append(...q) { this.kids.push(...q.flat().filter((x) => x != null)); }, addEventListener() {} });
  A.app = { fileName: 'Yeni.dxf', filePath: null, savePath: null, version: '' };
  A.saver = createSaver({ doc, app: A.app, EXT, h, toast: (m) => A.toasts.push(m), openDlg: (b) => new Promise((res) => { const f = h('form'); b(f, res, () => {}); A.dialogs.push(text(f)); res(null); }),
    desktop: { async saveFile(o) { A.saves.push(o); return 'C:/is/' + o.defaultName; } }, writeDxf2004, writeDxf, vcadPack: () => encodeVcad(doc.toNative()), download() {}, getSysvar, setSysvar, runSaveHandlers, savePathNeedsRewrite, updateTitle() {}, untitled: () => true });
  return A;
}
test('DXF ağ modelini, revizyonları ve kısa devre ayarlarını taşımaz: yazmadan önce adıyla sorulur; .vcad sormaz', async () => {
  const d = host(new CadDocument()); d.addEntities('ç', [LN()]);
  hook('net').load(d, { modes: [{ id: 'm1', name: 'Jeneratör' }], sources: [{ id: 's1', name: 'Trafo', kind: 'grid' }] });
  hook('revisions').load(d, { v: 1, list: [{ id: 'r1', rev: '1', desc: 'İlk', date: '2026-01-01' }] });
  // kanıt: DXF gerçekten taşımıyor
  const back = quiet(() => openDocument(env, 'a.dxf', new TextEncoder().encode(writeDxf2004(d)))).doc;
  assert.equal(back.net ?? null, null); assert.equal(back.vcRevisions, undefined);
  host(d);
  for (const format of ['dxf2004', 'dxf2018', 'dxfr12']) {
    const A = saver(d); await quiet(() => A.saver.save({ format }));
    assert.equal(A.saves.length, 0, format + ': sorulmadan yazılmaz');
    assert.match(A.dialogs.join(), /ağ modeli ve işletme modları, revizyon kayıtları|revizyon kayıtları.*ağ modeli/, format);
  }
  const V = saver(d); await quiet(() => V.saver.save({ format: 'vcad' })); assert.equal(V.dialogs.length, 0); assert.equal(V.saves.length, 1);
  assert.equal(saver(d).saver.target().fmt, 'vcad', 'yeni çizimde önce kayıpsız biçim önerilir');
});
test('DXF verisi olmayan çizimde uyarı yok: yeni çizim ve örnek dosyalar', () => {
  assert.deepEqual(dxfDataLoss(host(new CadDocument()), EXT.nativeHooks), { lost: [], settings: [], states: [] });
  for (const s of sampleSources()) assert.deepEqual(dxfDataLoss(quiet(() => openDocument(env, s.name, s.bytes)).doc, EXT.nativeHooks), { lost: [], settings: [], states: [] }, s.name);
});
test('kullanılmayan blok görünürlük durumu DXF\'e yazılmaz: adıyla söylenir', () => {
  const d = host(new CadDocument());
  d.blocks.set('ANAHTAR', { name: 'ANAHTAR', basePoint: { x: 0, y: 0, z: 0 }, entities: [LN(1), LN(2), LN(3)], _vis: { param: 'Durum', states: [{ name: 'Açık', idx: [0, 1] }, { name: 'Kapalı', idx: [0, 2] }] } });
  const ins = (st) => ({ type: 'INSERT', layer: '0', name: 'ANAHTAR', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, _state: st });
  assert.deepEqual(dxfDataLoss(d, []).states, ['ANAHTAR: Kapalı']);
  d.addEntities('b', [ins('Kapalı')]); assert.deepEqual(dxfDataLoss(d, []).states, ['ANAHTAR: Açık']);
  d.addEntities('b', [ins('Açık')]); assert.deepEqual(dxfDataLoss(d, []).states, []);
});

// ---------------------------------------------------------------- kayıp raporu .vcad'den sonra da doğru
test('DWG\'den okunamayanlar .vcad kaydından sonra da DXF kayıp raporunda kalır', () => {
  const s = sampleSources().find((x) => x.name === 'example_2018.dwg'), d = quiet(() => openDocument(env, s.name, s.bytes)).doc;
  d.proxyLoss = { ent: 3, obj: 2 };
  const a = saveReport(d), b = saveReport(reopen(reopen(d)));
  assert.ok(a.tblLost > 0); assert.equal(b.tblLost, a.tblLost);
  assert.equal(b.lost.ACAD_PROXY_ENTITY, 3); assert.equal(b.lost.ACAD_PROXY_OBJECT, 2);
});

test('.vcad ile açılan çizimde değişmemiş tablo stili "dönüştürüldü" diye bildirilmez; değişen bildirilir', () => {
  const s = sampleSources().find((x) => x.name === 'example_2000.dxf'), d = quiet(() => openDocument(env, s.name, s.bytes)).doc;
  assert.equal(saveReport(d).converted.TABLESTYLE, undefined);
  const e = reopen(d); assert.equal(saveReport(e).converted.TABLESTYLE, undefined);
  const S = e.tableStyles.tbl[Object.keys(e._tblSrc)[0]]; S.hm += 1; assert.ok(saveReport(e).converted.TABLESTYLE || saveReport(e).lost.TABLESTYLE);
});
test('büyük proje: 3000 makro örneği, 300 oda çözümü ve 6000 test kaydı açılışta kırpılmaz', () => {
  const d = host(new CadDocument());
  hook('vmac').load(d, { inst: Array.from({ length: 3000 }, (_, i) => ({ id: 'i' + i, name: 'M' })) });
  hook('radiosity').load(d, { list: Array.from({ length: 300 }, (_, i) => ({ roomId: 'o' + i })) });
  hook('lightauto').load(d, { records: Array.from({ length: 6000 }, () => ({ date: '2026-01-01', kind: 'aylik' })) });
  const x = reopen(d).toNative().docExt;
  assert.deepEqual([x.vmac.inst.length, x.vmac.inst[0].id, x.radiosity.list.length, x.lightauto.records.length], [3000, 'i0', 300, 6000]);
});

// ---------------------------------------------------------------- WBLOCK ve pano
const DIM = { type: 'DIMENSION', layer: '0', _native: true, _kind: 'lin', styleName: 'ÖZEL', subDefinitionPoint1: { x: 0, y: 0, z: 0 }, subDefinitionPoint2: { x: 100, y: 0, z: 0 }, definitionPoint: { x: 100, y: 20, z: 0 }, textPoint: { x: 50, y: 20, z: 0 }, rotationAngle: 0, dimensionType: 0, _dimTxt: 7 };
function rich() {
  const d = host(new CadDocument());
  dsState(d).tbl['ÖZEL'] = { ...defaultStyle('ÖZEL'), DIMTXT: 7, DIMTXSTY: 'YAZI', DIMBLK: 'OKUM' };
  mlTable(d).NOT = mlStyle({ h: 4, tstyle: 'YAZI' }, 'NOT');
  d.textStyles.set('YAZI', { name: 'YAZI', font: 'arial.ttf', widthFactor: 1 });
  d.blocks.set('OKUM', { name: 'OKUM', basePoint: { x: 0, y: 0, z: 0 }, entities: [LN(1)] });
  const [pl] = d.addEntities('a', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }, { x: 0, y: 50 }] }]);
  const ml = buildMLeader({ leaders: [[[0, 0]]], landing: [20, 20], text: 'not', style: mlTable(d).NOT, props: { layer: '0' } });
  const rest = d.addEntities('b', [{ type: 'HATCH', layer: '0', patternName: 'SOLID', solidFill: 1, associative: 1, boundaryPaths: [boundaryPathOf(d.items.get(pl).e)], _hassoc: makeAssoc(d, { ids: [pl] }) }, structuredClone(DIM), ml]);
  return { d, ids: [pl, ...rest] };
}
const find = (d, type) => [...d.items.values()].find((i) => i.e.type === type)?.e;
test('WBLOCK: ölçü ve kılavuz stili, stilin yazı stili ve ok bloğu yazılır; tarama yeni sınırına bağlı kalır', () => {
  const { d, ids } = rich(), w = wblockNative(d, { source: 'objects', ids }).native;
  const n = host(new CadDocument()); n.loadNative(structuredClone(w), 'n.vcad');
  assert.equal(dsState(n).tbl['ÖZEL']?.DIMTXT, 7); assert.equal(mlTable(n).NOT?.h, 4); assert.ok(n.textStyles.has('YAZI')); assert.ok(n.blocks.has('OKUM'));
  assert.deepEqual(find(n, 'HATCH')._hassoc.o, [find(n, 'LWPOLYLINE').uid]);
  assert.notEqual(find(n, 'LWPOLYLINE').uid, d.items.get(ids[0]).e.uid);
  assert.match(wblockDxf(w), /AcDbDimStyleTableRecord\r?\n\s*2\r?\n(ÖZEL|\\U\+00D6ZEL)/);
  assert.equal(find(d, 'HATCH')._hassoc.o[0], d.items.get(ids[0]).e.uid, 'kaynak çizim değişmez');
  // sınır yazılmadıysa bağ kopar, başka nesneye gitmez
  const h = wblockNative(d, { source: 'objects', ids: [ids[1]] }).native.entities[0]; assert.equal(h._hassoc, undefined);
});
test('WBLOCK: tablo stili ölçek listesinin üzerine yazılmaz', () => {
  const d = host(new CadDocument());
  d._scaleList = [{ name: 'Plan 1:33', paper: 1, drawing: 33 }, { name: '1:1', paper: 1, drawing: 1 }];
  tableStyles(d).tbl.Pano = { ...structuredClone(tableStyles(d).tbl.Standard), name: 'Pano' };
  const ids = d.addEntities('t', [LN(), { type: 'INSERT', layer: '0', name: '*T1', insertionPoint: { x: 0, y: 0 }, _table: true, _tbl: { v: 1, style: 'Pano', rows: [8], cols: [20], cells: [[{ t: 'a' }]] } }]);
  const x = wblockNative(d, { source: 'objects', ids }).native.docExt;
  assert.ok(x.tablestyles?.tbl.Pano); assert.equal(x.scalelist?.list[0].name, 'Plan 1:33');
});
test('kopyala / yapıştır: kullanılan ölçü ve kılavuz stili hedefe gelir, birime ölçeklenir, geri alınınca gider; hedefin stili korunur', () => {
  const { d, ids } = rich(), clip = decodeClip(encodeClip(buildClip(d, ids)).text);
  const m = host(new CadDocument()); m.units = 6; // mm → m
  commitPaste(m, planPaste(m, clip), [0, 0], 'yapıştır');
  assert.ok(Math.abs(dsState(m).tbl['ÖZEL'].DIMTXT - 0.007) < 1e-12); assert.ok(Math.abs(mlTable(m).NOT.h - 0.004) < 1e-12);
  assert.ok(m.textStyles.has('YAZI')); assert.ok(m.blocks.has('OKUM'));
  m.undo(); assert.equal(dsState(m).tbl['ÖZEL'], undefined); assert.equal(mlTable(m).NOT, undefined);
  m.redo(); assert.ok(dsState(m).tbl['ÖZEL']); assert.ok(mlTable(m).NOT);
  const t = host(new CadDocument()); dsState(t).tbl['özel'] = { ...defaultStyle('özel'), DIMTXT: 3 };
  commitPaste(t, planPaste(t, clip), [0, 0], 'yapıştır'); assert.deepEqual(Object.keys(dsState(t).tbl).sort(), ['Standard', 'özel']); assert.equal(dsState(t).tbl['özel'].DIMTXT, 3);
});

test('dosyadan blok ekleme (INSERT / DesignCenter): blok içindeki ölçü, kılavuz ve tablo stili gelir; geri alınca gider', () => {
  const { d, ids } = rich();
  tableStyles(d).tbl.Pano = { ...structuredClone(tableStyles(d).tbl.Standard), name: 'Pano' };
  d.blocks.set('DETAY', { name: 'DETAY', basePoint: { x: 0, y: 0, z: 0 }, entities: [...ids.map((id) => structuredClone(d.items.get(id).e)), { type: 'INSERT', layer: '0', name: '*T1', insertionPoint: { x: 0, y: 0 }, _table: true, _tbl: { v: 1, style: 'Pano', rows: [8], cols: [20], cells: [[{ t: 'a' }]] } }] });
  const n = host(new CadDocument());
  tableTx({ doc: n }, 'ekle', () => installFrom(n, d, 'DETAY'));
  const has = () => [!!dsState(n).tbl['ÖZEL'], !!mlTable(n).NOT, !!tableStyles(n).tbl.Pano, n.blocks.has('OKUM'), n.textStyles.has('YAZI')];
  assert.deepEqual(has(), [true, true, true, true, true]); n.undo(); assert.deepEqual(has(), [false, false, false, false, false]); n.redo(); assert.deepEqual(has(), [true, true, true, true, true]);
});

// ---------------------------------------------------------------- arka plandaki sekmenin kurtarma kaydı
test('arka plandaki çizimin kurtarma kaydı DIMASSOC, CELTYPE ve CELTSCALE değerlerini de taşır', async () => {
  const w = world(); quiet(() => setHost({ ...w.H, get modelDoc() { return w.doc; }, get doc() { return w.doc; }, toast() {}, h: () => ({}) }));
  await w.open('A.dwg', 'C:/A.dwg', 1); const A = w.tabs.active, dA = w.doc;
  setSysvar('DIMASSOC', 1); dA.header.CELTYPE = 'HIDDEN'; dA.header.CELTSCALE = 3; dA.addEntities('x', [line(3)]);
  await w.open('B.dwg', 'C:/B.dwg', 1); assert.equal(getSysvar('DIMASSOC'), 2, 'öbür çizim kendi değerinde');
  await w.tabs.tick();
  const rec = JSON.parse([...w.idb.m.values()].find((r) => r.name === 'A.dwg').vcad), v = rec.docExt.actrec.sysvars;
  assert.equal(v.DIMASSOC, 1); assert.equal(v.CELTYPE, 'HIDDEN'); assert.equal(v.CELTSCALE, 3); assert.ok(A);
});
