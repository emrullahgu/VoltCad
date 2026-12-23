// Birleştirme (p3-dosya): dosya yazıcılarına bağlanan tablo / nesne alanlarının gidiş-dönüşü.
//  katman 290 (çizdirilmez), saydamlık (AcCmTransparency), ikiz ACI · nesne saydamlığı 440 · blok birimi / parçalanamazlık / eşit ölçek /
//  açıklama · ölçü stili kaydı, ölçünün 3 grubu, DSTYLE farkları, $DIMSTYLE · LAYOUT / PLOTSETTINGS sayfa ayarları · XREF katman aci ·
//  tablo işareti · eşit olmayan ölçekli blokta OLE / resim patlatma. Her biri hem tam yazımda hem kaynak yamasında (src/dxf/patchwriter.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import * as PW from '../src/dxf/patchwriter.js';
import { parseSource, sourceTables, sourceLayouts, recVal, sectionOf, nameKey, decodeU } from '../src/dxf/sourcedoc.js';
import { layerAci, entityTrCode, scanDxfTableProps, pageUnset } from '../src/dxf/tableprops.js';
import { dsState, createStyle, renameStyle, setCurrent, propsFromStyle } from '../src/dimstyle.js';
import { defaultPageSetup, layoutDefault, setDocPageSetups, normalizePageSetup, pageSetupToPlotSettings } from '../src/plot/pagesetup.js';
import { layerFromDb, pickLayerProps } from '../src/xref.js';
import { tableToInsert } from '../src/dxfcompat.js';
import { explodeEntity } from '../src/modify.js';
import { writeDxf } from '../src/dxfwriter.js';

const env = await createEnv();
const open = (txt, name = 'k.dxf') => openDocument(env, name, typeof txt === 'string' ? new TextEncoder().encode(txt) : txt).doc;
const line = (o = {}) => ({ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 }, ...o });
const dim = (o = {}) => ({ type: 'DIMENSION', _native: true, layer: '0', dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: { x: 0, y: 0, z: 0 }, subDefinitionPoint2: { x: 40, y: 0, z: 0 }, definitionPoint: { x: 40, y: 15, z: 0 }, ...o });
const ents = (doc, type) => [...doc.items.values()].map((i) => i.e).filter((e) => e.type === type);
/** Kayıt: [[kod, değer]] (değer kırpılmamış) */
const recPairs = (S, i) => { const r = S.recs[i], o = []; for (let k = r.s; k < r.e; k++) o.push([S.code[k], S.vl[k]]); return o; };
const tableRec = (txt, table, name) => { const S = parseSource(txt), i = sourceTables(S).find((t) => t.name === table)?.byName.get(nameKey(name)); return i == null ? null : recPairs(S, i); };
const val = (rec, c) => rec?.find((p) => p[0] === c)?.[1]?.trim();
/** Yama kipinde yazım; çıktı tutarlı (yinelenen tutamaç, tanımsız işaretçi, yinelenen tablo adı yok) */
function patch(doc) {
  const txt = writeDxf2004(doc);
  assert.equal(PW.lastPatchReport.mode, 'patch', JSON.stringify(PW.lastPatchReport));
  audit(txt);
  return txt;
}
function audit(txt) {
  const S = parseSource(txt), h = new Set(), bad = [];
  for (const r of S.recs) if (r.h) { if (h.has(r.h)) bad.push('yinelenen ' + r.h); h.add(r.h); }
  for (const r of S.recs) for (let k = r.s + 1; k < r.e; k++) if (S.code[k] >= 320 && S.code[k] <= 369) { const v = S.vl[k].trim().toUpperCase(); if (v !== '0' && !h.has(v)) bad.push(`${r.type} ${S.code[k]} → ${v}`); }
  for (const t of sourceTables(S)) {
    if (t.recs.length !== t.byName.size) bad.push('yinelenen ad: ' + t.name);
    if (+recVal(S, S.recs[t.head], 70) !== t.recs.length && t.name !== 'VPORT') bad.push(`${t.name} sayısı ${recVal(S, S.recs[t.head], 70)} ≠ ${t.recs.length}`);
  }
  for (const r of S.recs) { // kayıt başına uygulama XDATA'sı tek
    const a = []; for (let k = r.s; k < r.e; k++) if (S.code[k] === 1001) a.push(S.vl[k]);
    if (new Set(a).size !== a.length) bad.push(`${r.type} yinelenen XDATA ${a}`);
  }
  assert.deepEqual(bad, []);
}
/** Kaynağın sürümünü değiştirir (R2007+ blok grupları için) */
const asVersion = (txt, v) => txt.replace(/(\$ACADVER\r?\n\s*1\r?\n)AC\d+/, `$1${v}`);

// ---------------------------------------------------------------- katman

test('katman: 290, saydamlık, ikiz ACI, gerçek renk ve katman 0 özellikleri DXF 2004\'te gidip gelir', () => {
  const d = new CadDocument();
  Object.assign(d.addLayer('0'), { color: '#00ff00', plot: false });
  d.addLayer('İKİZ', '#ff0000', { aci: 10, plot: false, transparency: 50 });
  d.addLayer('SAYDAM', '#123456', { transparency: 90 });
  d.addLayer('ESKI', '#00ff00', { aci: 10 }); // renk sonradan değişmiş: eskimiş ipucu
  d.addEntities('x', [line(), line({ layer: 'İKİZ' })]);
  const txt = writeDxf2004(d);
  audit(txt);
  const r = tableRec(txt, 'LAYER', 'İKİZ');
  assert.equal(val(r, 62), '10'); assert.equal(val(r, 290), '0');
  assert.deepEqual(r.slice(-2), [[1001, 'AcCmTransparency'], [1071, '33554559']]); // 0x0200007F: AutoCAD'in %50'si
  assert.ok(tableRec(txt, 'APPID', 'AcCmTransparency'));
  assert.equal(val(tableRec(txt, 'LAYER', 'ESKI'), 62), '3', 'rengiyle tutarsız aci yok sayılır');
  assert.equal(val(tableRec(txt, 'LAYER', 'SAYDAM'), 290), undefined, 'çizdirilen katmanda grup yazılmaz');
  assert.equal(val(tableRec(txt, 'LAYER', 'Defpoints'), 290), '0');
  const o = open(txt), L = (n) => o.layers.get(n);
  assert.equal(L('İKİZ').aci, 10); assert.equal(L('İKİZ').plot, false); assert.equal(L('İKİZ').transparency, 50);
  assert.equal(L('SAYDAM').transparency, 90); assert.equal(L('SAYDAM').color, '#123456'); assert.notEqual(L('SAYDAM').plot, false);
  assert.equal(L('0').color, '#00ff00'); assert.equal(L('0').plot, false);
  assert.match(writeDxf(d), /LAYER\r?\n(?:.*\r?\n){1,12}?\s*62\r?\n\s*10\r?\n/, 'R12 yazıcısı da ikiz indeksi korur');
});

test('katman (yama): 290, saydamlık ve ikiz ACI değişikliği yalnız o kaydı değiştirir; geri alınınca gruplar kalkar', () => {
  const d = new CadDocument();
  d.addLayer('A', '#ff0000'); d.addLayer('B', '#ffff00'); d.addEntities('x', [line({ layer: 'A' }), line({ layer: 'B' })]);
  const src = writeDxf2004(d);
  const o = open(src);
  assert.ok(patch(o) === src, 'değişmeden kayıt aynen');
  Object.assign(o.layers.get('A'), { plot: false, transparency: 30, aci: 10 });
  const t1 = patch(o);
  assert.equal(PW.lastPatchReport.tabNotWritten, 0);
  assert.equal(val(tableRec(t1, 'LAYER', 'A'), 62), '10');
  assert.deepEqual(tableRec(t1, 'LAYER', 'B'), tableRec(src, 'LAYER', 'B'));
  const p = open(t1), A = p.layers.get('A');
  assert.equal(A.plot, false); assert.equal(A.transparency, 30); assert.equal(A.aci, 10);
  Object.assign(A, { plot: true, transparency: 0 }); delete A.aci;
  const t2 = patch(p), q = open(t2).layers.get('A');
  assert.notEqual(q.plot, false); assert.equal(q.transparency || 0, 0); assert.equal(q.aci, undefined);
  assert.equal(tableRec(t2, 'LAYER', 'A').some((x) => x[0] === 1001), false);
  // yeni katman da yama yolunda bütün alanlarıyla eklenir
  p.addLayer('YENI', '#ffff00', { aci: 50, plot: false, transparency: 20 });
  const n = open(patch(p)).layers.get('YENI');
  assert.deepEqual([n.aci, n.plot, n.transparency], [50, false, 20]);
});

test('katman (DWG R2000): çizdirme bayrağı ve ikiz ACI iki yazıcıda da korunur', async () => {
  const d = new CadDocument();
  d.addLayer('NP', '#ff0000', { aci: 10, plot: false, transparency: 40 }); d.addLayer('P', '#00ff00');
  d.addEntities('x', [line({ layer: 'NP' }), line({ layer: 'P' })]);
  const dxf = writeDxf2004(d, DWG_DXF_OPTS);
  for (const backend of env.hasFork ? ['js', 'wasm'] : ['js']) {
    const r = writeDwgFromDxf(dxf, { lib: env.lib, fork: backend === 'wasm' ? await env.newFork() : null, backend, dwgType: env.consts.Dwg_File_Type.DWG });
    assert.ok(r.check.ok, backend + ': ' + r.check.errors.join());
    const o = open(r.bytes, 'k.dwg');
    assert.equal(o.layers.get('NP').plot, false, backend); assert.equal(o.layers.get('NP').aci, 10, backend);
    assert.notEqual(o.layers.get('P').plot, false, backend);
  }
});

test('nesne saydamlığı: 440 grubu yazılır (açık alfa, ByBlock); katmandan gelen yazılmaz', () => {
  assert.equal(entityTrCode({}), null); assert.equal(entityTrCode({ transparency: 0, transparencyType: 0 }), null);
  assert.equal(entityTrCode({ transparency: 127, transparencyType: 3 }), 0x0200007f);
  assert.equal(entityTrCode({ transparency: 2, transparencyType: 3 }), null, 'eski ayrıştırıcının tür baytı alfa değildir');
  const d = new CadDocument();
  d.addEntities('x', [line({ transparency: 0x0200007f, transparencyType: 3 }), line({ transparency: 0, transparencyType: 1, endPoint: { x: 20, y: 0, z: 0 } }), line({ endPoint: { x: 30, y: 0, z: 0 } })]);
  const e = ents(open(writeDxf2004(d)), 'LINE').sort((a, b) => a.endPoint.x - b.endPoint.x);
  assert.deepEqual(e.map((x) => [x.transparency >>> 0, x.transparencyType]), [[0x0200007f, 3], [0, 1], [0, 0]]);
});

test('XREF katmanı: ikiz ACI taşınır; layerAci tutarsız ipucunu yok sayar', () => {
  assert.equal(layerFromDb({ colorIndex: 10, lineType: '' }).aci, 10);
  assert.equal('aci' in layerFromDb({ colorIndex: 1, lineType: '' }), false);
  assert.equal(pickLayerProps({ color: '#ff0000', aci: 10 }).aci, 10);
  assert.equal(layerAci({ color: '#ff0000', aci: 10 }), 10); assert.equal(layerAci({ color: '#ff0000' }), 1); assert.equal(layerAci({ color: '#ffff00', aci: 10 }), 2);
});

// ---------------------------------------------------------------- blok

const blockDoc = (props) => {
  const d = new CadDocument();
  d.blocks.set('KUTU', { name: 'KUTU', basePoint: { x: 0, y: 0, z: 0 }, entities: [line()], ...props });
  d.blocks.set('DUZ', { name: 'DUZ', basePoint: { x: 0, y: 0, z: 0 }, entities: [line()] });
  d.addEntities('x', ['KUTU', 'DUZ'].map((name) => ({ type: 'INSERT', layer: '0', name, insertionPoint: { x: 0, y: 0, z: 0 } })));
  return d;
};
const propsOf = (b) => ({ units: b.units, explodable: b.explodable, scaleUniform: b.scaleUniform, description: b.description });
const FULL = { units: 6, explodable: false, scaleUniform: true, description: 'Şalt kutusu 4×16' };
const NONE = { units: undefined, explodable: undefined, scaleUniform: undefined, description: undefined };

test('blok: birim, parçalanamazlık, eşit ölçek, açıklama DXF 2004\'te; R2007 grupları AC1018\'e yazılmaz', () => {
  const txt = writeDxf2004(blockDoc(FULL));
  audit(txt);
  const r = tableRec(txt, 'BLOCK_RECORD', 'KUTU');
  for (const c of [70, 280, 281]) assert.equal(val(r, c), undefined, `AC1018'de ${c} yok`);
  assert.deepEqual(r.slice(r.findIndex((p) => p[0] === 1001), -4).map((p) => p[1]), ['ACAD', 'DesignCenter Data', '{', '1', '6', '}']);
  const o = open(txt);
  assert.deepEqual(propsOf(o.blocks.get('KUTU')), FULL);
  assert.deepEqual(propsOf(o.blocks.get('DUZ')), NONE, 'varsayılan blokta alan yok');
});

test('blok (yama): özellik değişikliği AC1018 ve AC1021 kaynakta yazılır; geri alınınca izi kalmaz', () => {
  for (const ver of ['AC1018', 'AC1021', 'AC1032']) {
    const src = asVersion(writeDxf2004(blockDoc({})), ver);
    const o = open(src);
    assert.ok(patch(o) === src, ver + ' değişmeden aynen');
    Object.assign(o.blocks.get('KUTU'), FULL);
    const t1 = patch(o), r = tableRec(t1, 'BLOCK_RECORD', 'KUTU');
    if (ver >= 'AC1021') assert.deepEqual([70, 280, 281].map((c) => val(r, c)), ['6', '0', '1'], ver);
    const p = open(t1);
    assert.deepEqual(propsOf(p.blocks.get('KUTU')), FULL, ver); assert.deepEqual(propsOf(p.blocks.get('DUZ')), NONE, ver);
    const b = p.blocks.get('KUTU'); for (const k of Object.keys(FULL)) delete b[k];
    assert.deepEqual(propsOf(open(patch(p)).blocks.get('KUTU')), NONE, ver);
    // yeni blok
    p.blocks.set('YENI', { name: 'YENI', basePoint: { x: 0, y: 0, z: 0 }, entities: [line()], ...FULL });
    p.addEntities('y', [{ type: 'INSERT', layer: '0', name: 'YENI', insertionPoint: { x: 1, y: 0, z: 0 } }]);
    const t3 = patch(p), y = tableRec(t3, 'BLOCK_RECORD', 'YENI');
    assert.equal(val(y, 280), ver >= 'AC1021' ? '0' : undefined);
    assert.deepEqual(propsOf(open(t3).blocks.get('YENI')), FULL, ver);
  }
});

test('blok (yama): kaynaktaki diğer ACAD XDATA\'sı ve birim kaydı yerinde güncellenir', () => {
  const src = writeDxf2004(blockDoc({ units: 4 })).replace(/(1000\r\nDesignCenter Data)/, '1000\r\nBASKA\r\n1070\r\n7\r\n$1');
  const o = open(src);
  assert.equal(o.blocks.get('KUTU').units, 4);
  o.blocks.get('KUTU').units = 5;
  const r = tableRec(patch(o), 'BLOCK_RECORD', 'KUTU');
  assert.equal(r.filter((p) => p[0] === 1001).length, 1);
  assert.ok(r.some((p) => p[1] === 'BASKA'));
  assert.equal(r.filter((p) => p[1] === 'DesignCenter Data').length, 1);
  assert.equal(open(patch(o)).blocks.get('KUTU').units, 5);
});

test('blok (DWG R2018 okuma): birim R2007+ alanından gelir, R2000\'de parçalanabilirlik bilinmiyor sayılır', () => {
  const rd = (f) => open(new Uint8Array(fs.readFileSync(new URL(`../samples/${f}`, import.meta.url))), f);
  assert.equal(rd('example_2018.dwg').blocks.get('bloko').units, 4);
  const b = rd('example_2000.dwg').blocks.get('bloko');
  assert.equal(b.explodable, undefined); assert.equal(b.units, undefined);
  assert.equal(rd('example_2000.dxf').blocks.get('bloko').explodable, undefined);
});

// ---------------------------------------------------------------- ölçü stili

const styled = (over = {}) => {
  const d = new CadDocument(), s = dsState(d);
  createStyle(s.tbl, 'Ölçü 1'); Object.assign(s.tbl['Ölçü 1'], { DIMTXT: 3, DIMASZ: 2, DIMDEC: 1, DIMSCALE: 2, DIMPOST: '<> mm' });
  createStyle(s.tbl, 'Kesit'); s.tbl.Kesit.DIMTXT = 5;
  setCurrent(d, 'Ölçü 1');
  const st = s.tbl['Ölçü 1'];
  d.addEntities('x', [dim(propsFromStyle(st)), dim({ ...propsFromStyle({ ...st, DIMTXT: 4, DIMDEC: 3 }), _dovr: { DIMTXT: 4, DIMDEC: 3 }, definitionPoint: { x: 40, y: 30, z: 0 } }), dim({ _dimTxt: 7, styleName: 'VOLTCAD', definitionPoint: { x: 40, y: 50, z: 0 } })]);
  Object.assign(d, over);
  return d;
};
const dimRecs = (txt) => { const S = parseSource(txt), s = sectionOf(S, 'ENTITIES'), o = []; for (let i = s.a; i < s.b; i++) if (S.recs[i].type === 'DIMENSION') o.push(recPairs(S, i)); return o; };

test('ölçü: 3 grubu gerçek stil adıdır; yalnız stilden farklar DSTYLE olur; tablo dışı ad VOLTCAD kaydında kalır', () => {
  const txt = writeDxf2004(styled());
  audit(txt);
  const R = dimRecs(txt);
  assert.deepEqual(R.map((r) => val(r, 3)), ['\\U+00D6l\\U+00E7\\U+00FC 1', '\\U+00D6l\\U+00E7\\U+00FC 1', 'VOLTCAD']);
  assert.equal(R[0].some((p) => p[1] === 'DSTYLE'), false, 'stile uyan ölçüde fark yok');
  const i = R[1].findIndex((p) => p[1] === 'DSTYLE');
  // DIMSCALE ile bölünmüş boylar; stilde otomatik olan uzatma / boşluk değerleri yazı boyunu izler
  assert.deepEqual(R[1].slice(i - 1, i + 13).map((p) => p[1]), ['ACAD', 'DSTYLE', '{', '140', '4', '42', '1', '44', '2', '147', '1', '271', '3', '}']);
  const o = open(txt);
  assert.equal(dsState(o).cur, 'Ölçü 1'); assert.deepEqual(ents(o, 'DIMENSION').map((e) => e.styleName), ['Ölçü 1', 'Ölçü 1', 'VOLTCAD']);
  // ikinci kuşak: DSTYLE yinelenmez, içerik kararlı
  const t2 = writeDxf2004(o, { patch: false });
  audit(t2);
  assert.deepEqual(dimRecs(t2).map((r) => [val(r, 3), r.filter((p) => p[1] === 'DSTYLE').length]), [[val(R[0], 3), 0], [val(R[1], 3), 1], ['VOLTCAD', 0]]); // Ü2.10b: dosyadan gelen ölçü kendi stil adını ve kaydını korur
  assert.equal(val(tableRec(t2, 'DIMSTYLE', 'VOLTCAD'), 140), '7.0');
  // taşınan ölçüde stil adı kaldığı için stilden farkları da kalır
  const it = [...o.items.values()].filter((x) => x.e.type === 'DIMENSION')[1];
  it.e = { ...it.e, text: 'elle' };
  const t3 = dimRecs(writeDxf2004(o, { patch: false }));
  assert.equal(val(t3[1], 3), val(R[1], 3)); assert.equal(t3[1].filter((p) => p[1] === 'DSTYLE').length, 1);
});

test('ölçü stili (yama): değişen değişken yerinde yamanır, yeni / silinen / yeniden adlandırılan stil ve geçerli stil yazılır', () => {
  const src = writeDxf2004(styled()).replace(/(DIMSTYLE\r\n105\r\n[\s\S]*?\r\n  2\r\nKesit\r\n[\s\S]*?\r\n 71\r\n)0/, '$11'); // DIMTOL: VoltCAD'in modellemediği grup
  assert.equal(val(tableRec(src, 'DIMSTYLE', 'Kesit'), 71), '1');
  const o = open(src);
  assert.ok(patch(o) === src, 'değişmeden aynen (geçerli stil dahil)');
  const s = dsState(o);
  s.tbl.Kesit.DIMTXT = 6;
  createStyle(s.tbl, 'Yeni'); s.tbl.Yeni.DIMTXT = 9;
  setCurrent(o, 'Yeni');
  const t1 = patch(o), k = tableRec(t1, 'DIMSTYLE', 'Kesit'), k0 = tableRec(src, 'DIMSTYLE', 'Kesit');
  assert.deepEqual(k.filter((p, i) => String(p) !== String(k0[i])), [[140, '6.0']], 'yalnız DIMTXT değişti');
  assert.match(t1, /\$DIMSTYLE\r\n\s*2\r\nYeni/);
  const p = open(t1), q = dsState(p);
  assert.equal(q.cur, 'Yeni'); assert.equal(q.tbl.Yeni.DIMTXT, 9); assert.equal(q.tbl.Kesit.DIMTXT, 6);
  // yeniden adlandırma: tutamaç ve modellenmeyen gruplar kalır; silme
  renameStyle(q.tbl, 'Kesit', 'Kesit 2');
  setCurrent(p, 'Ölçü 1'); delete q.tbl.Yeni;
  const t2 = patch(p), k2 = tableRec(t2, 'DIMSTYLE', 'Kesit 2');
  assert.equal(val(k2, 105), val(k, 105)); assert.equal(val(k2, 71), '1');
  assert.equal(tableRec(t2, 'DIMSTYLE', 'Kesit'), null); assert.equal(tableRec(t2, 'DIMSTYLE', 'Yeni'), null);
  assert.deepEqual(Object.keys(dsState(open(t2)).tbl).sort(), ['Kesit 2', 'Standard', 'Ölçü 1'].sort());
});

test('ölçü stili (yama): VoltCAD\'in yüklemediği nesnenin kullandığı stil silinmez, bildirilir', () => {
  const tol = '  0\r\nTOLERANCE\r\n  5\r\nFFF0\r\n330\r\n17\r\n100\r\nAcDbEntity\r\n  8\r\n0\r\n100\r\nAcDbFcf\r\n  3\r\nKesit\r\n 10\r\n0.0\r\n 20\r\n0.0\r\n 30\r\n0.0\r\n  1\r\nx\r\n 11\r\n1.0\r\n 21\r\n0.0\r\n 31\r\n0.0\r\n';
  const i = (() => { const t = writeDxf2004(styled()); return { t, at: t.indexOf('  0\r\nENDSEC', t.indexOf('\r\nENTITIES')) }; })();
  const o = open(i.t.slice(0, i.at) + tol + i.t.slice(i.at));
  delete dsState(o).tbl.Kesit;
  const t = patch(o);
  assert.ok(tableRec(t, 'DIMSTYLE', 'Kesit')); assert.ok(PW.lastPatchReport.keptSymbols.includes('DIMSTYLE:Kesit'));
});

test('ölçü stili (yama): yazıcının VOLTCAD_n kaydı kaynaktaki aynı adlı farklı kaydı ezmez, ona da bağlanmaz', () => {
  const d = new CadDocument();
  d.addEntities('x', [dim({ _dimTxt: 3 }), dim({ _dimTxt: 8, definitionPoint: { x: 40, y: 40, z: 0 } })]);
  const src = writeDxf2004(d), o = open(src); // kaynakta VOLTCAD: 3, VOLTCAD_2: 8
  // yazıcı yeni ölçülere VOLTCAD (8) ve VOLTCAD_2 (9) adlarını verir
  o.addEntities('y', [dim({ _dimTxt: 8, definitionPoint: { x: 40, y: 60, z: 0 } }), dim({ _dimTxt: 9, definitionPoint: { x: 40, y: 80, z: 0 } })]);
  const t = patch(o), h = dimRecs(t).slice(-2).map((r) => val(tableRec(t, 'DIMSTYLE', val(r, 3)), 140));
  assert.equal(dimRecs(t).length, 4); assert.deepEqual(h, ['8.0', '9.0']);
  for (const n of ['VOLTCAD', 'VOLTCAD_2']) assert.deepEqual(tableRec(t, 'DIMSTYLE', n), tableRec(src, 'DIMSTYLE', n));
  assert.equal(val(dimRecs(t)[2], 3), 'VOLTCAD_2', 'aynı değerli kaynak kaydı yeniden kullanılır');
  assert.ok(patch(open(t)) === t, 'sonraki kayıt aynen');
});

test('dosyadan gelen ölçü değişince: adlandırılmış anonim blok kaynaktakiyle aynı tutamacı almaz', () => {
  const d = new CadDocument();
  d.addEntities('x', [dim(), dim({ definitionPoint: { x: 40, y: 40, z: 0 } })]);
  const o = open(writeDxf2004(d)); // *D1, *D2
  const [a, b] = [...o.items.values()].filter((x) => x.e.type === 'DIMENSION');
  o.commit('sil', [{ id: a.id, before: structuredClone(a.e), after: null }, { id: b.id, before: structuredClone(b.e), after: { ...structuredClone(b.e), text: 'X' } }]);
  assert.equal(dimRecs(patch(o)).length, 1); // yinelenen tutamaç denetimi patch() içinde
});

test('DXF R2007+: blok birimi (BLOCK_RECORD 70 = 4, mm) dış referans bayrağı sanılmaz; gerçek dış referans tanınır', () => {
  const txt = asVersion(writeDxf2004(blockDoc({})), 'AC1032').replace(/(\n  2\r\nKUTU\r\n340\r\n0\r\n)/, '$1 70\r\n4\r\n280\r\n1\r\n281\r\n0\r\n');
  const b = open(txt).blocks.get('KUTU');
  assert.equal(b.units, 4); assert.equal(b._xref, undefined); assert.equal(b.flags, 0); assert.equal(b.entities.length, 1);
  const x = txt.replace(/(AcDbBlockBegin\r\n  2\r\nKUTU\r\n 70\r\n)0([\s\S]*?\r\n  1\r\n)\r\n/, '$14$2ref.dwg\r\n');
  assert.equal(open(x).blocks.get('KUTU')._xref?.path, 'ref.dwg');
});

test('ölçü stili (DWG R2000): adlandırılmış stiller ve geçerli stil iki yazıcıda da DIMSTYLE kaydı olur', async () => {
  const dxf = writeDxf2004(styled(), DWG_DXF_OPTS);
  for (const backend of env.hasFork ? ['js', 'wasm'] : ['js']) {
    const r = writeDwgFromDxf(dxf, { lib: env.lib, fork: backend === 'wasm' ? await env.newFork() : null, backend, dwgType: env.consts.Dwg_File_Type.DWG });
    assert.ok(r.check.ok, backend + ': ' + r.check.errors.join());
    const s = dsState(open(r.bytes, 'k.dwg'));
    assert.equal(s.tbl['Ölçü 1'].DIMTXT, 3, backend); assert.equal(s.tbl['Ölçü 1'].DIMSCALE, 2, backend); assert.equal(s.tbl['Ölçü 1'].DIMPOST, '<> mm', backend);
    assert.equal(s.tbl.Kesit.DIMTXT, 5, backend); assert.equal(s.cur, 'Ölçü 1', backend);
  }
});

test('ölçü stili: Standard\'ın DIMSCALE\'i tam yazımda ve DWG\'de de kalır; VOLTCAD_n kayıtları 1 ölçeklidir', () => {
  const d = new CadDocument(), s = dsState(d);
  Object.assign(s.tbl.Standard, { DIMTXT: 3, DIMASZ: 2, DIMSCALE: 50 });
  const p = propsFromStyle(s.tbl.Standard);
  assert.equal(p._dimTxt, 150);
  d.addEntities('x', [dim(p), dim({ ...p, _dimTxt: 200, _dovr: { DIMTXT: 4 }, definitionPoint: { x: 40, y: 400, z: 0 } }), dim({ _dimTxt: 7, styleName: 'yok', definitionPoint: { x: 40, y: 800, z: 0 } })]);
  const txt = writeDxf2004(d);
  audit(txt);
  assert.equal(+val(tableRec(txt, 'DIMSTYLE', 'Standard'), 40), 50);
  const v = tableRec(txt, 'DIMSTYLE', 'VOLTCAD');
  assert.equal(+val(v, 40), 1); assert.equal(+val(v, 140), 7);
  const R = dimRecs(txt);
  assert.deepEqual(R.map((r) => val(r, 3)), ['Standard', 'Standard', 'VOLTCAD']);
  assert.equal(R[0].some((q) => q[1] === 'DSTYLE'), false, 'stile uyan ölçüde fark yazılmaz');
  const i = R[1].findIndex((q) => q[0] === 1070 && q[1] === '140');
  assert.equal(+R[1][i + 1][1], 4, 'fark DIMSCALE\'e bölünür');
  const o = open(txt), st = dsState(o).tbl.Standard;
  assert.equal(st.DIMSCALE, 50); assert.equal(st.DIMTXT, 3); assert.equal(propsFromStyle(st)._dimTxt, 150, 'yeni ölçü aynı boyda');
  // yama yolu aynı değeri verir
  st.DIMSCALE = 100;
  assert.equal(+val(tableRec(patch(o), 'DIMSTYLE', 'Standard'), 40), 100);
  assert.equal(+val(tableRec(writeDxf2004(o, { patch: false }), 'DIMSTYLE', 'Standard'), 40), 100);
  const r = writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib: env.lib, fork: null, backend: 'js', dwgType: env.consts.Dwg_File_Type.DWG });
  assert.ok(r.check.ok, r.check.errors.join());
  assert.equal(dsState(open(r.bytes, 'k.dwg')).tbl.Standard.DIMSCALE, 50);
});

// ---------------------------------------------------------------- sayfa ayarı

const pageDoc = (store) => {
  const d = new CadDocument();
  d.addEntities('x', [line()]);
  d.layouts = [{ name: 'Pafta Ş', entities: [line({ endPoint: { x: 200, y: 100, z: 0 } })], viewports: [] }, { name: 'P2', entities: [line({ endPoint: { x: 100, y: 100, z: 0 } })], viewports: [] }];
  if (store) setDocPageSetups(d, store);
  return d;
};
const STORE = {
  named: { 'A1 çıktı': defaultPageSetup({ paper: 'A1', scale: 50, title: { project: 'Şalt', drawing: 'T-1', author: '' }, model: true }), Pafta: layoutDefault({ paper: 'A2', styleTable: 'grayscale.ctb', model: false }) },
  current: {
    Model: defaultPageSetup({ paper: 'A4', scale: 100, area: 'window', window: [0, 0, 1000, 500], landscape: false, lineMm: 0.25 }),
    'Pafta Ş': layoutDefault({ paper: 'A3', landscape: false, upsideDown: true, margins: [1, 2, 3, 4], center: false, offset: [5, 6] }),
    P2: layoutDefault({ units: 'in', paper: 'ANSI_B', scale: 2, plotLw: false, device: 'svg' }),
  },
};
const same = (a, b) => { for (const s of ['named', 'current']) { assert.deepEqual(Object.keys(a[s]).sort(), Object.keys(b[s]).sort()); for (const k of Object.keys(a[s])) assert.deepEqual(b[s][k], normalizePageSetup({ ...a[s][k], ...(s === 'named' ? { name: k } : {}) }), `${s}/${k}`); } };

test('sayfa ayarı: model, paftalar ve adlandırılmış ayarlar DXF\'te eksiksiz gidip gelir', () => {
  const txt = writeDxf2004(pageDoc(STORE));
  audit(txt);
  same(STORE, open(txt)._pageSetups);
  const S = parseSource(txt), r = recPairs(S, sourceLayouts(S).get('PAFTA Ş').rec);
  assert.equal(r.filter((p) => p[0] === 100).length, 2);
  assert.equal(val(r, 2), 'DWG To PDF.pc3'); assert.equal(val(r, 73), '3');
});

test('sayfa ayarı: kayıtlı ayar yoksa şablon değerleri içe alınmaz (VoltCAD varsayılanı geçerli kalır)', () => {
  assert.equal(open(writeDxf2004(pageDoc(null)))._pageSetups, undefined);
  assert.equal(pageUnset([[2, 'none_device']], true), true); assert.equal(pageUnset([[2, 'none_device']], false), false); assert.equal(pageUnset([[2, 'HP.pc3']], true), false);
  // AutoCAD dosyasındaki pafta ayarı okunur
  const s = open(new Uint8Array(fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url))), 'e.dxf')._pageSetups;
  assert.ok(s.current.Layout1); assert.equal(s.current.Layout1.device, 'pdf');
});

test('sayfa ayarı (yama): yalnız değişen gruplar yazılır; modellenmeyen yazıcı adı ve bayrak kalır; adlandırılmış ayar eklenir / değişir / silinir', () => {
  const src = writeDxf2004(pageDoc(STORE)).replace(/(AcDbPlotSettings\r\n  1\r\n\r\n  2\r\n)DWG To PDF\.pc3([\s\S]*?\r\n 70\r\n)(\d+)/, (_, a, b, f) => `${a}Ofis \\U+00C7izici.pc3${b}${+f | 8192}`); // ilk LAYOUT: Model
  const o = open(src);
  assert.ok(decodeU(patch(o)) === decodeU(src), 'değişmeden aynen');
  const st = structuredClone(o._pageSetups);
  st.current.Model.scale = 200; st.current.P2.frame = true;
  st.named['A1 çıktı'].paper = 'A0'; delete st.named.Pafta; st.named['Yeni ayar'] = defaultPageSetup({ paper: 'A2', model: true });
  setDocPageSetups(o, st);
  const t1 = patch(o);
  assert.equal(PW.lastPatchReport.pages, 4);
  const S = parseSource(t1), m = recPairs(S, sourceLayouts(S).get('MODEL').rec);
  assert.equal(val(m, 2), 'Ofis \\U+00C7izici.pc3'); assert.ok(+val(m, 70) & 8192); assert.equal(+val(m, 143), 200);
  same(st, open(t1)._pageSetups);
  // hiç ayarı olmayan kaynağa ilk ayar
  const p = open(writeDxf2004(pageDoc(null)));
  setDocPageSetups(p, STORE);
  same(STORE, open(patch(p))._pageSetups);
});

/** Kaynak: adlandırılmış ayar kaydının (PLOTSETTINGS) grupları */
const namedRec = (txt, name) => { const S = parseSource(txt); for (let i = 0; i < S.recs.length; i++) if (S.recs[i].type === 'PLOTSETTINGS' && nameKey(decodeU(recVal(S, S.recs[i], 1) || '')) === nameKey(name)) return recPairs(S, i); return null; };
const modelRec = (txt) => { const S = parseSource(txt); return recPairs(S, sourceLayouts(S).get('MODEL').rec); };

test('sayfa ayarı (yama): çizim birimi değişince model ölçeği (143) yeni birimle yazılır; sığdır ve pafta ayarları aynen kalır', () => {
  const src = writeDxf2004(pageDoc({
    named: { M50: { ...defaultPageSetup({ scale: 50 }), model: true }, Sigdir: { ...defaultPageSetup(), model: true }, Pafta: { ...layoutDefault({ scale: 2 }), model: false } },
    current: { Model: defaultPageSetup({ scale: 50 }), P2: layoutDefault({ scale: 5 }) },
  }));
  const o = open(src);
  assert.equal(+val(modelRec(src), 143), 50);
  const before = structuredClone(o._pageSetups);
  o.units = 6; // mm → m
  const t = patch(o);
  assert.match(t, /\$INSUNITS\r\n\s*70\r\n\s*6\r\n/);
  assert.equal(PW.lastPatchReport.pages, 2, 'yalnız ölçekli model ayarları');
  for (const r of [modelRec(t), namedRec(t, 'M50')]) { assert.equal(+val(r, 143), 0.05); assert.equal(+val(r, 147), 20); }
  for (const n of ['Sigdir', 'Pafta']) assert.deepEqual(namedRec(t, n), namedRec(src, n));
  assert.deepEqual(open(t)._pageSetups, before, 'ölçekler 1:50 / 1:2 / 1:5 kalır');
  assert.deepEqual(open(writeDxf2004(o, { patch: false }))._pageSetups, before, 'tam yazım aynı sonucu verir');
  // birim ve ölçek birlikte
  o._pageSetups.current.Model.scale = 200;
  assert.equal(open(patch(o))._pageSetups.current.Model.scale, 200);
});

test('sayfa ayarı (yama): ölçek değişince kaynaktaki standart ölçek seçimi (70 bit 16, 75 = 28) kalkar; başka değişiklikte kalır', () => {
  const src = writeDxf2004(pageDoc({ named: {}, current: { Model: defaultPageSetup({ scale: 50 }) } }))
    .replace(/(\r\n143\r\n50(?:\.0)?\r\n 70\r\n)(\d+)([\s\S]*?\r\n 75\r\n)0/, (_, a, f, b) => `${a}${+f | 16}${b}28`);
  assert.equal(val(modelRec(src), 75), '28');
  const o = open(src);
  assert.equal(o._pageSetups.current.Model.scale, 50);
  o._pageSetups.current.Model.plotLw = false;
  const a = modelRec(patch(o));
  assert.equal(val(a, 75), '28'); assert.equal(+val(a, 70) & (16 | 128 | 1024), 16 | 1024);
  o._pageSetups.current.Model.scale = 100;
  const b = modelRec(patch(o));
  assert.equal(val(b, 75), '0'); assert.equal(+val(b, 70) & 16, 0); assert.equal(+val(b, 143), 100);
});

test('adlandırılmış sayfa ayarı türü (bayrak 1024): "tümü" basan pafta ayarı iki yazıcıda da pafta ayarı kalır, ölçeği birimle çarpılmaz', () => {
  const d = pageDoc({ named: { PT: { ...layoutDefault({ area: 'extents', scale: 2 }), model: false } }, current: {} });
  d.units = 6;
  const src = writeDxf2004(d);
  assert.equal(+val(namedRec(src, 'PT'), 70) & 1024, 0); assert.equal(+val(namedRec(src, 'PT'), 143), 2);
  const o = open(src);
  assert.equal(o._pageSetups.named.PT.model, false);
  o._pageSetups.named.PT.plotLw = false;
  for (const t of [patch(o), writeDxf2004(o, { patch: false })]) {
    const r = namedRec(t, 'PT');
    assert.equal(+val(r, 70) & (1024 | 128), 0); assert.equal(+val(r, 143), 2);
    assert.deepEqual(open(t)._pageSetups.named.PT, o._pageSetups.named.PT);
  }
  // tür işareti olmayan eski veri: kaynaktaki tür geçerlidir
  delete o._pageSetups.named.PT.model;
  assert.equal(+val(namedRec(patch(o), 'PT'), 70) & 1024, 0);
  // aynı ad modelden yeniden kaydedildi: tür ve ölçek birlikte değişir
  o._pageSetups.named.PT.model = true;
  const m = namedRec(patch(o), 'PT');
  assert.equal(+val(m, 70) & 1024, 1024); assert.equal(+val(m, 143), 0.002);
  // geçerli ayar tür taşımaz (türü sekme belirler)
  setDocPageSetups(o, { named: {}, current: { Model: { ...layoutDefault(), model: false } } });
  assert.equal('model' in o._pageSetups.current.Model, false);
});

test('blok özellikleri (yama, R2007+): 70/280/281 grupları yoksa ACAD XDATA değişse de eklenir', () => {
  const src = asVersion(writeDxf2004(blockDoc({ units: 4 })), 'AC1021');
  const r0 = tableRec(src, 'BLOCK_RECORD', 'KUTU');
  assert.equal(r0.find((p) => p[0] >= 1000)[1], 'ACAD'); assert.equal(val(r0, 70), undefined);
  const o = open(src), b = o.blocks.get('KUTU');
  Object.assign(b, { units: 6, explodable: false, scaleUniform: true });
  const t = patch(o), r = tableRec(t, 'BLOCK_RECORD', 'KUTU');
  assert.deepEqual([70, 280, 281].map((c) => val(r, c)), ['6', '0', '1']);
  assert.ok(r.findIndex((p) => p[0] === 281) < r.findIndex((p) => p[0] >= 1000), 'gruplar XDATA\'dan önce');
  const q = open(t).blocks.get('KUTU');
  assert.deepEqual([q.units, q.explodable, q.scaleUniform], [6, false, true]);
  // birim kaldırılınca ACAD XDATA'sı silinir, gruplar kalır
  b.units = 0;
  const z = tableRec(patch(o), 'BLOCK_RECORD', 'KUTU');
  assert.deepEqual([70, 280, 281].map((c) => val(z, c)), ['0', '0', '1']); assert.equal(z.some((p) => p[1] === 'DesignCenter Data'), false);
});

test('sayfa ayarı (yama): PLOTSETTINGS\'te eksik gruplar ilk XDATA\'dan önce eklenir, XDATA değişikliği onları silmez', () => {
  const src = writeDxf2004(pageDoc({ named: { N: { ...defaultPageSetup(), model: true } }, current: {} }))
    .replace(/(\r\n  0\r\nPLOTSETTINGS\r\n[\s\S]*?)\r\n 78\r\n300/, '$1');
  assert.equal(val(namedRec(src, 'N'), 78), undefined);
  const o = open(src);
  Object.assign(o._pageSetups.named.N, { dpi: 600, frame: false });
  const t = patch(o);
  assert.equal(val(namedRec(t, 'N'), 78), '600');
  assert.deepEqual(open(t)._pageSetups.named.N, o._pageSetups.named.N);
});

test('scanDxfTableProps: kısmi / bozuk metinde hata vermez', () => {
  const t = writeDxf2004(pageDoc(STORE));
  for (const cut of [0, 100, t.length >> 1, t.indexOf('PLOTSETTINGS\r\n  5') + 40, t.length - 10]) assert.ok(scanDxfTableProps(t.slice(0, cut)).blocks instanceof Map);
  assert.ok(pageSetupToPlotSettings(STORE.current.P2, { paperSpace: true }).length > 20);
});

// ---------------------------------------------------------------- tablo işareti, patlatma

test('ACAD_TABLE → INSERT: tablo işareti (Bul/Değiştir tablo hücresi sayar)', () => {
  const d = new CadDocument();
  d.blocks.set('*T1', { name: '*T1', basePoint: { x: 0, y: 0, z: 0 }, entities: [line()] });
  const ins = tableToInsert(d, { type: 'ACAD_TABLE', name: '*T1', layer: '0', startPoint: { x: 1, y: 2, z: 0 } });
  assert.equal(ins._table, true); assert.match(ins.name, /^\*U/);
  d.addEntities('x', [ins]);
  assert.equal(ents(open(writeDxf2004(d)), 'INSERT')[0]._table, true, 'işaret DXF gidiş-dönüşünde kalır');
});

test('EXPLODE: eşit olmayan ölçekli blokta OLE, resim ve maske kaybolmaz; dönüştürülmüş nesne kalır', () => {
  const d = new CadDocument();
  d.blocks.set('K', { name: 'K', basePoint: { x: 0, y: 0, z: 0 }, entities: [
    { type: 'OLE2FRAME', layer: '0', _pass: { raw: [[0, 'OLE2FRAME']] } },
    { type: 'IMAGE', layer: '0', position: { x: 1, y: 1, z: 0 }, uPixel: { x: 1, y: 0, z: 0 }, vPixel: { x: 0, y: 1, z: 0 }, imageSize: { x: 4, y: 3 }, _src: 'data:,' }, line()] });
  const parts = explodeEntity(d, { type: 'INSERT', layer: 'L', name: 'K', insertionPoint: { x: 10, y: 0, z: 0 }, xScale: 2, yScale: 3 });
  assert.deepEqual(parts.map((p) => p.type), ['OLE2FRAME', 'IMAGE', 'LINE']);
  assert.deepEqual(parts[0]._xf.map(Number), [2, 0, 0, 3, 10, 0]);
  assert.deepEqual([parts[1].position.x, parts[1].position.y, parts[1].uPixel.x, parts[1].vPixel.y], [12, 3, 2, 3]);
  assert.equal(parts[1]._src, 'data:,'); assert.equal(parts[1].layer, 'L');
});
