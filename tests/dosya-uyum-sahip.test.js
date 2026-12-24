// Dosya uyumu: sahibi (330) yazılmayan blok üyeleri bloğunda kalır (src/dxf/blockowners.js); R12'nin kâğıt uzayı nesneleri (67) paftaya
// alınır (src/dxf/paperspace.js). Aç → kaydet → yeniden aç da denetlenir.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import * as PW from '../src/dxf/patchwriter.js';
import { audit } from './fixtures/uyum3.mjs';

const env = await createEnv();
const open = (t, n = 'k.dxf') => openDocument(env, n, typeof t === 'string' ? new TextEncoder().encode(t) : t).doc;
const dxf = (...b) => [...b.flat(Infinity), '0', 'EOF', ''].join('\n');
const sec = (n, ...b) => ['0', 'SECTION', '2', n, b, '0', 'ENDSEC'];
const y = (e) => +(+(e.type === 'INSERT' ? e.insertionPoint : e.center || e.vertices?.[0] || e.startPoint || e.viewportCenter || {}).y).toFixed(6);
const list = (es) => es.map((e) => `${e.type.replace(/^(LW)?POLYLINE\w*/, 'PL')}@${y(e)}${e.type === 'INSERT' ? ':' + e.name : ''}`);
const model = (d) => list(d.order.map((id) => d.items.get(id).e));
const block = (d, n) => list(d.blocks.get(n)?.entities || []);

/** rec: BLOCK_RECORD tablosu ('hepsi' | 'eksik' | null) · h: tutamaç · own: blok üyelerinin 330'u (null: yok) · ms: *Model_Space bloğu · eown: ENTITIES'teki nesnelerin 330'u */
function sample(ver, { rec = 'hepsi', h = true, own = null, ms = true, eown = null } = {}) {
  let n = 0x30;
  const H = () => (h ? ['5', (n++).toString(16).toUpperCase()] : []);
  const ent = (t, sub, ...b) => ['0', t, H(), '102', '{ACAD_REACTORS', '330', 'F1', '102', '}', own && (own === '0' || !/^(VERTEX|SEQEND|ATTRIB)$/.test(t)) ? ['330', own] : [], '100', 'AcDbEntity', '8', '0', sub ? ['100', sub] : [], b];
  const line = (v) => ent('LINE', 'AcDbLine', '10', '0', '20', v, '30', '0', '11', '9', '21', v, '31', '0');
  const ins = (nm, v, ...a) => ent('INSERT', 'AcDbBlockReference', a.length ? ['66', '1'] : [], '2', nm, '10', '0', '20', v, '30', '0', a);
  const vert = (x, v) => ent('VERTEX', 'AcDbVertex', '100', 'AcDb2dVertex', '10', x, '20', v, '30', '0');
  const poly = (v) => [ent('POLYLINE', 'AcDb2dPolyline', '66', '1', '10', '0', '20', '0', '30', '0', '70', '1'), vert('0', v), vert('4', v), vert('4', '8'), ent('SEQEND', '')];
  const att = ent('ATTRIB', 'AcDbText', '10', '1', '20', '4', '30', '0', '40', '1', '1', 'F5', '100', 'AcDbAttribute', '2', 'TAG', '70', '0');
  const blk = (nm, ...b) => ['0', 'BLOCK', H(), '100', 'AcDbEntity', '8', '0', '100', 'AcDbBlockBegin', '2', nm, '70', '0', '10', '0', '20', '0', '30', '0', '3', nm, '1', '', b, '0', 'ENDBLK', H(), '100', 'AcDbEntity', '8', '0', '100', 'AcDbBlockEnd'];
  const names = [...(ms ? ['*Model_Space', '*Paper_Space'] : []), 'PRİZ', ...(rec === 'eksik' ? [] : ['İÇ'])];
  const tab = rec ? sec('TABLES', '0', 'TABLE', '2', 'BLOCK_RECORD', '5', '1', '100', 'AcDbSymbolTable', '70', String(names.length), names.map((nm) => ['0', 'BLOCK_RECORD', H(), '330', '1', '100', 'AcDbSymbolTableRecord', '100', 'AcDbBlockTableRecord', '2', nm]), '0', 'ENDTAB') : [];
  return dxf(sec('HEADER', '9', '$ACADVER', '1', ver, '9', '$DWGCODEPAGE', '3', 'ANSI_1254'), tab,
    sec('BLOCKS', ms ? [blk('*Model_Space'), blk('*Paper_Space')] : [], blk('PRİZ', line('1'), poly('2')), blk('İÇ', line('3'), ins('PRİZ', '4', att, ent('SEQEND', '')))),
    (own = eown, sec('ENTITIES', line('50'), ins('PRİZ', '60'), ins('İÇ', '70'))));
}
const checkBlocks = (d, m) => {
  assert.deepEqual(model(d), ['LINE@50', 'INSERT@60:PRİZ', 'INSERT@70:İÇ'], m + ' model');
  assert.deepEqual(block(d, 'PRİZ'), ['LINE@1', 'PL@2'], m); assert.deepEqual(block(d, 'İÇ'), ['LINE@3', 'INSERT@4:PRİZ'], m);
};
const bytes = (t, ver) => (ver >= 'AC1021' ? new TextEncoder().encode(t) : Uint8Array.from(t, (c) => (c === 'İ' ? 0xdd : c.charCodeAt(0))));

test('Blok üyelerinde sahip (330) yok: nesneler model uzayına düşmez, blok kaydı eksikse tamamlanır', () => {
  for (const ver of ['AC1012', 'AC1014', 'AC1015', 'AC1018', 'AC1021', 'AC1027', 'AC1032']) {
    for (const o of [{}, { rec: 'eksik' }, { rec: null }, { rec: null, ms: false }, { ms: false }, { h: false }, { own: '0' }, { own: 'ABC' }]) {
      const d = open(bytes(sample(ver, o), ver)), m = ver + ' ' + JSON.stringify(o);
      checkBlocks(d, m);
      assert.equal(d.blocks.get('PRİZ').entities[1].vertices.length, 3, m);
      assert.equal(d.blocks.get('İÇ').entities[1].attribs?.length, 1, m);
    }
  }
});

test("ENTITIES'teki sahip hiçbir blok kaydını göstermiyor: model boş açılmaz, 67 = 1 paftaya gider", () => {
  for (const ver of ['AC1015', 'AC1032']) for (const eown of ['1F', 'ABC', '0']) for (const o of [{}, { rec: 'eksik' }, { rec: null }, { rec: null, ms: false }, { rec: null, own: '1F' }]) {
    const src = sample(ver, { ...o, eown }), m = `${ver} ${eown} ${JSON.stringify(o)}`, d = open(bytes(src, ver));
    checkBlocks(d, m);
    checkBlocks(open(writeDxf2004(d)), m + ' kayıt');
    if (o.ms === false) continue;
    const i = src.lastIndexOf('AcDbEntity\n', src.lastIndexOf('AcDbLine')) + 11, p = open(bytes(src.slice(0, i) + '67\n1\n' + src.slice(i), ver)); // ENTITIES'teki çizgi kâğıtta
    assert.deepEqual([model(p), paper(p)], [['INSERT@60:PRİZ', 'INSERT@70:İÇ'], ['LINE@50']], m);
  }
});

test('Sahipsiz blok üyeleri: yama, tam yazım, R12 ve DWG kaydından sonra da bloğunda', async (t) => {
  for (const o of [{}, { rec: null }]) {
    const src = bytes(sample('AC1021', o), 'AC1021');
    for (const patch of [true, false]) {
      const d = open(src);
      d.commit('x', [{ id: 9001, before: null, after: { type: 'LINE', layer: '0', startPoint: { x: 0, y: 90, z: 0 }, endPoint: { x: 1, y: 90, z: 0 } } }]);
      const out = writeDxf2004(d, patch ? {} : { patch: false }), n = open(out), m = JSON.stringify(o) + ' ' + patch + ' ' + PW.lastPatchReport?.mode;
      assert.deepEqual(model(n), ['LINE@50', 'INSERT@60:PRİZ', 'INSERT@70:İÇ', 'LINE@90'], m);
      assert.deepEqual(block(n, 'PRİZ'), ['LINE@1', 'PL@2'], m); assert.deepEqual(block(n, 'İÇ'), ['LINE@3', 'INSERT@4:PRİZ'], m);
      if (!patch) assert.deepEqual(audit(out), [], m);
    }
    checkBlocks(open(writeDxf(open(src))), 'R12');
    if (!env.hasFork) { t.diagnostic('çatal WASM yok'); continue; }
    checkBlocks(open(writeDwgFromDxf(writeDxf2004(open(src), DWG_DXF_OPTS), { lib: env.lib, fork: await env.newFork(), backend: 'wasm', dwgType: 0 }).bytes, 'k.dwg'), 'DWG');
  }
});

/** sp: uzay bloklarının önü ('$' | '*' | null: uzay bloğu yok | '-': kâğıt bloğu yok) */
function r12(sp, h) {
  let n = 0x30;
  const H = () => (h ? ['5', (n++).toString(16)] : []), P = ['67', '1'];
  const line = (v, ...p) => ['0', 'LINE', H(), '8', '0', p, '10', '0', '20', v, '30', '0', '11', '9', '21', v, '31', '0'];
  const poly = (v, ...p) => ['0', 'POLYLINE', H(), '8', '0', p, '66', '1', '70', '1', ['0', '4', '8'].map((x) => ['0', 'VERTEX', H(), '8', '0', p, '10', x, '20', v]), '0', 'SEQEND', H(), '8', '0', p];
  const vp = (id, v, x) => ['0', 'VIEWPORT', H(), '8', '0', P, '10', '100', '20', v, '30', '0', '40', '80', '41', '60', '68', id, '69', id, '1001', 'ACAD', '1000', 'MVIEW', '1002', '{', '1070', '16', '1010', '1', '1020', '2', '1030', '0', '1010', '0', '1020', '0', '1030', '1', '1040', x, '1040', '600', '1040', '7', '1040', '9', '1040', '50', '1040', '0', '1040', '0', '1002', '{', '1003', 'DUVAR', '1002', '}', '1002', '}'];
  const blk = (nm, ...b) => ['0', 'BLOCK', H(), '8', '0', '2', nm, '70', '0', '10', '0', '20', '0', '30', '0', '3', nm, b, '0', 'ENDBLK', H(), '8', '0'];
  return dxf(sec('HEADER', '9', '$ACADVER', '1', 'AC1009', '9', '$PLIMMIN', '10', '0', '20', '0', '9', '$PLIMMAX', '10', '420', '20', '297'),
    sec('TABLES', '0', 'TABLE', '2', 'LAYER', '70', '2', ['0', 'DUVAR'].map((x) => ['0', 'LAYER', '2', x, '70', '0', '62', '7', '6', 'CONTINUOUS']), '0', 'ENDTAB'),
    sec('BLOCKS', sp ? blk((sp === '-' ? '$' : sp) + 'MODEL_SPACE') : [], !sp || sp === '-' ? [] : blk(sp + 'PAPER_SPACE'), blk('K', line('1', P), poly('2'))),
    sec('ENTITIES', line('50'), poly('51'), vp('1', '10', '0'), vp('2', '20', '0.5'), line('60', P), poly('61', P), line('52'), ['0', 'INSERT', H(), '8', '0', P, '2', 'K', '10', '0', '20', '62', '30', '0']));
}
const paper = (d) => { assert.equal(d.layouts.length, 1); return list(d.layouts[0].entities); };

test('R12: kâğıt uzayı nesneleri (67 = 1) modelde değil paftada; pencerenin görünümü MVIEW verisinden', () => {
  for (const sp of ['$', '*', null]) for (const h of [true, false]) {
    const d = open(r12(sp, h)), m = `${sp} ${h}`, L = d.layouts[0];
    assert.deepEqual(model(d), ['LINE@50', 'PL@51', 'LINE@52'], m);
    assert.deepEqual(paper(d), ['LINE@60', 'PL@61', 'INSERT@62:K'], m);
    assert.deepEqual([L.name, L.min.x, L.max.x, L.max.y], ['Layout1', 0, 420, 297], m);
    assert.equal(L.viewports.length, 1, m + JSON.stringify(L.viewports.map((v) => [v.viewportId, v.status, v.viewHeight]))); // 1 numara kâğıdın kendisidir
    const v = L.viewports[0];
    assert.deepEqual([v.viewHeight, v.displayCenter, v.targetPoint, v.frozenLayers], [600, { x: 7, y: 9 }, { x: 1, y: 2, z: 0 }, ['DUVAR']], m);
    assert.ok(Math.abs(v.twistAngle - 28.6479) < 1e-3, m);
    assert.deepEqual(block(d, 'K'), ['LINE@1', 'PL@2'], m);
    for (const n of [open(writeDxf2004(d)), open(writeDxf2004(d, { patch: false }))]) {
      assert.deepEqual(model(n), model(d), m); assert.deepEqual(paper(n), paper(d), m);
      assert.equal(n.layouts[0].viewports[0].viewHeight, 600, m);
    }
  }
  const eksik = open(r12('-', true)); // kâğıt bloğu hiç yok: nesne yine kaybolmaz
  assert.deepEqual([model(eksik).length, paper(eksik).length], [3, 3]);
});

test('R2000+: sahibi yazılmayan kâğıt nesnesi (67) ve LAYOUT nesnesi olmayan dosya', () => {
  const L = (v, own, ps) => ['0', 'LINE', '5', 'A' + v, own ? ['330', own] : [], '100', 'AcDbEntity', ps ? ['67', '1'] : [], '8', '0', '100', 'AcDbLine', '10', '0', '20', v, '30', '0', '11', '9', '21', v, '31', '0'];
  const nm = ['*Model_Space', '*Paper_Space'];
  for (const own of [null, '11']) for (const ver of ['AC1014', 'AC1015', 'AC1032']) {
    const d = open(dxf(sec('HEADER', '9', '$ACADVER', '1', ver), sec('TABLES', '0', 'TABLE', '2', 'BLOCK_RECORD', '5', '1', '100', 'AcDbSymbolTable', '70', '2', nm.map((x, i) => ['0', 'BLOCK_RECORD', '5', '1' + i, '330', '1', '100', 'AcDbSymbolTableRecord', '100', 'AcDbBlockTableRecord', '2', x]), '0', 'ENDTAB'),
      sec('BLOCKS', nm.map((x, i) => ['0', 'BLOCK', '5', '2' + i, '330', '1' + i, '100', 'AcDbEntity', '8', '0', '100', 'AcDbBlockBegin', '2', x, '70', '0', '10', '0', '20', '0', '30', '0', '0', 'ENDBLK', '5', '3' + i, '330', '1' + i, '100', 'AcDbEntity', '8', '0', '100', 'AcDbBlockEnd'])),
      sec('ENTITIES', L('1', null), L('2', own, true))));
    assert.deepEqual([model(d), paper(d)], [['LINE@1'], ['LINE@2']], `${ver} ${own}`);
  }
});

test('Gerçek dosyadan sahipler silinince aynı çizim açılır; kaynak yamasıyla kayıtta da kalır', () => {
  for (const f of ['example_2000.dxf', 'layout_test.dxf', 'test3d.dxf']) {
    const L = fs.readFileSync(new URL('../samples/' + f, import.meta.url)).toString('latin1').split(/\r?\n/), out = [];
    let sec0 = '', type = '', sub = false, grp = false, n = 0;
    for (let i = 0; i + 1 < L.length; i += 2) {
      const c = +L[i], v = L[i + 1].trim();
      if (c === 0) { type = v; sub = false; grp = false; if (v === 'ENDSEC') sec0 = ''; } else if (c === 2 && type === 'SECTION') sec0 = v;
      if (c === 100) sub = true; if (c === 102) grp = v[0] === '{';
      if (c === 330 && !sub && !grp && (sec0 === 'BLOCKS' || (sec0 === 'ENTITIES' && f !== 'layout_test.dxf'))) { n++; continue; }
      out.push(L[i], L[i + 1]);
    }
    assert.ok(n > 5, f);
    const a = open(fs.readFileSync(new URL('../samples/' + f, import.meta.url))), src = Buffer.from(out.join('\r\n') + '\r\n', 'latin1'), b = open(src);
    const shape = (d) => ({ m: model(d), p: d.layouts.map((l) => [l.name, list(l.entities), l.viewports.length]), b: [...d.blocks.keys()].sort().map((k) => [k, block(d, k)]) });
    assert.deepEqual(shape(b), shape(a), f);
    const e = b.items.get(b.order[0]);
    b.commit('x', [{ id: e.id, before: structuredClone(e.e), after: { ...structuredClone(e.e), colorIndex: 3 } }]);
    const t = writeDxf2004(b);
    assert.equal(PW.lastPatchReport.mode, 'patch', f);
    const s = shape(open(t)); assert.deepEqual([s.m, s.p], [shape(a).m, shape(a).p], f);
  }
});
