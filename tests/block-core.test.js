// Ü3.9 blok çekirdeği (src/block/core.js): BLOCK planı, INSERT, ATTDEF, BATTMAN, ATTSYNC, EATTEDIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { parseNum, setLang, getLang } from '../src/i18n.js';
import { TESS_LIMITS } from '../src/geometry.js';
import {
  planBlock, planInsert, commitBlocks, makeAttdef, tagError, attdefList, reorderAttdefs, updateAttdef, removeAttdef, syncChanges,
  insertAttribs, editAttribs, blockNameError, suggestName, blockUsage, blockContains, explodeGuard, withBlockProps, belowPoint,
  findBlockName, syncAllChanges, changeCount, trackTag, insertValuesFor, editNum, userBlocks, attributedBlocks, blockDeps, flagsOf, modesOf,
} from '../src/block/core.js';

const line = (x0, y0, x1, y1, layer = '0') => ({ type: 'LINE', layer, startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
function docWith(ents) { const d = new CadDocument(); const ids = d.addEntities('t', ents); return { d, ids }; }
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

test('BLOCK: nesneleri dönüştür — tanım baz noktasına göre, seçim silinir, tek ekleme gelir; tek geri alma adımı', () => {
  const att = makeAttdef({ tag: 'no', prompt: 'Numara', value: 'A1', pt: [12, 10], height: 2 });
  const { d, ids } = docWith([line(10, 10, 20, 10), line(20, 10, 20, 20), att]);
  const p = planBlock(d, { name: 'KUTU', base: [10, 10], ids, objects: 'convert', description: 'Deneme', units: 4, explodable: false, props: { layer: '0' } });
  assert.equal(p.error, undefined);
  assert.deepEqual(p.def.entities[0].startPoint, { x: 0, y: 0, z: 0 });
  assert.equal(p.def.description, 'Deneme');
  assert.equal(p.def.units, 4);
  assert.equal(p.def.explodable, false);
  assert.equal(p.insert.attribs.length, 1);
  assert.equal(p.insert.attribs[0].text, 'A1');
  assert.ok(near(p.insert.attribs[0].startPoint.x, 12));
  const n0 = d.undoStack.length;
  commitBlocks(d, 'Blok', [{ name: 'KUTU', before: null, after: p.def }], p.changes);
  assert.equal(d.undoStack.length, n0 + 1);
  assert.ok(d.blocks.has('KUTU'));
  assert.equal(d.items.size, 1);
  d.undo();
  assert.ok(!d.blocks.has('KUTU'));
  assert.equal(d.items.size, 3);
  d.redo();
  assert.ok(d.blocks.has('KUTU'));
  assert.equal([...d.items.values()][0].e.type, 'INSERT');
});

test('BLOCK: koru / sil kipleri, ad denetimi, kendine başvuru ve yeniden tanımlama', () => {
  const { d, ids } = docWith([line(0, 0, 1, 0)]);
  assert.equal(planBlock(d, { name: 'A', base: [0, 0], ids, objects: 'retain' }).changes.length, 0);
  const del = planBlock(d, { name: 'A', base: [0, 0], ids, objects: 'delete' });
  assert.equal(del.changes.length, 1);
  assert.equal(del.insert, null);
  assert.ok(blockNameError(d, ''));
  assert.ok(blockNameError(d, 'a<b'));
  assert.ok(blockNameError(d, '*U1'));
  assert.equal(blockNameError(d, 'İyi Ad'), null);
  commitBlocks(d, 'A', [{ name: 'A', before: null, after: planBlock(d, { name: 'A', base: [0, 0], ids, objects: 'retain' }).def }]);
  assert.ok(blockNameError(d, 'A'));
  assert.equal(blockNameError(d, 'A', { redefine: true }), null);
  assert.equal(suggestName(d), 'BLOK_1');
  // A'nın eklemesini A'ya katmak döngü olur
  const [insId] = d.addEntities('i', [planInsert(d, 'A', { pt: [5, 5] }).insert]);
  assert.match(planBlock(d, { name: 'A', base: [0, 0], ids: [insId], redefine: true }).error, /kendisine/);
  // yeniden tanımlama: eski ek alanlar (ör. _vis dışı özel alan) korunur, tanım özellikleri yenilenir
  d.blocks.get('A').custom = 1;
  const r = planBlock(d, { name: 'A', base: [0, 0], ids, redefine: true, objects: 'retain' });
  assert.equal(r.def.custom, 1);
  assert.equal(r.before, d.blocks.get('A'));
});

test('INSERT: ölçek / dönme / birim çevirme / eşit ölçek zorunluluğu / öznitelik değerleri', () => {
  const d = new CadDocument(); d.units = 4; // mm
  d.blocks.set('M', { name: 'M', basePoint: { x: 0, y: 0, z: 0 }, units: 6, entities: [line(0, 0, 1, 0), makeAttdef({ tag: 'AD', value: 'x', pt: [0, 1] })] });
  const r = planInsert(d, 'M', { pt: [100, 50], sx: 2, rotation: Math.PI / 2, values: { AD: 'Pano-1' } });
  assert.equal(r.factor, 1000); // m → mm
  assert.equal(r.insert.xScale, 2000);
  assert.equal(r.insert.yScale, 2000);
  assert.equal(r.insert.attribs[0].text, 'Pano-1');
  // öznitelik konumu: (0,1)·2000 döndürülmüş 90° → (-2000, 0) + (100,50)
  assert.ok(near(r.insert.attribs[0].startPoint.x, -1900, 1e-6));
  assert.ok(near(r.insert.attribs[0].startPoint.y, 50, 1e-6));
  const nu = planInsert(d, 'M', { pt: [0, 0], sx: 2, sy: 3, unitScale: false });
  assert.equal(nu.insert.yScale, 3);
  d.blocks.get('M').scaleUniform = true;
  assert.equal(planInsert(d, 'M', { pt: [0, 0], sx: 2, sy: -3, unitScale: false }).insert.yScale, -2);
  assert.match(planInsert(d, 'YOK', { pt: [0, 0] }).error, /YOK/);
});

test('INSERT parçala ve parçalanamaz blok (explodable=false) — X kancası', () => {
  const d = new CadDocument();
  d.blocks.set('P', { name: 'P', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0, 10, 0), line(0, 0, 0, 10)] });
  const r = planInsert(d, 'P', { pt: [5, 5], explode: true });
  assert.equal(r.entities.length, 2);
  assert.equal(r.entities[0].type, 'LINE');
  assert.ok(near(r.entities[0].startPoint.x, 5));
  assert.equal(explodeGuard(d, r.insert), null);
  d.blocks.get('P').explodable = false;
  assert.match(planInsert(d, 'P', { pt: [0, 0], explode: true }).error, /parçalanamaz/);
  assert.deepEqual(explodeGuard(d, r.insert), []);
});

test('ATTDEF: etiket denetimi, kip bayrakları, altına hizalama', () => {
  assert.ok(tagError(''));
  assert.ok(tagError('İKİ SÖZ'));
  assert.equal(tagError('PANO_NO'), null);
  const a = makeAttdef({ tag: 'pano', prompt: '', modes: { invisible: true, preset: true }, pt: [1, 2], height: 3.5, lockPosition: true });
  assert.equal(a.tag, 'PANO');
  assert.equal(a.prompt, 'PANO');
  assert.equal(a.flags, 1 | 8);
  assert.deepEqual(modesOf(a.flags), { invisible: true, constant: false, verify: false, preset: true });
  assert.equal(flagsOf({ constant: true, verify: true }), 6);
  assert.equal(a.lockPosition, true);
  const [x, y] = belowPoint(a);
  assert.ok(near(x, 1) && near(y, 2 - 3.5 * 1.5));
  assert.throws(() => makeAttdef({ tag: 'a b', pt: [0, 0] }));
});

test('BATTMAN: sıra, düzenleme (etiket yeniden adlandırma), kaldırma; ATTSYNC değerleri korur', () => {
  const d = new CadDocument();
  const blk = { name: 'S', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0, 5, 0), makeAttdef({ tag: 'A', value: '1', pt: [0, 1] }), line(0, 0, 0, 5), makeAttdef({ tag: 'B', value: '2', pt: [0, 2] }), makeAttdef({ tag: 'K', value: 'sabit', pt: [0, 3], modes: { constant: true } })] };
  d.blocks.set('S', blk);
  const [id] = d.addEntities('i', [planInsert(d, 'S', { pt: [10, 0], values: { A: 'elle', B: 'iki' } }).insert]);
  assert.equal(d.items.get(id).e.attribs.length, 2, 'sabit öznitelik eklemeye girmez');
  const r = reorderAttdefs(blk, ['B', 'A']);
  assert.deepEqual(attdefList(r).map((x) => x.tag), ['B', 'A', 'K']);
  assert.equal(r.entities[0].type, 'LINE');
  assert.equal(r.entities[2].type, 'LINE', 'diğer nesnelerin yeri değişmez');
  let nb = updateAttdef(r, 'A', { tag: 'A2', prompt: 'Yeni', height: 5, modes: { invisible: true } });
  assert.throws(() => updateAttdef(nb, 'B', { tag: 'A2' }), /zaten/);
  nb = removeAttdef(nb, 'B');
  nb = updateAttdef(nb, 'K', { modes: { constant: false } });
  const ch = syncChanges(d, 'S', { blk: nb, renames: { A: 'A2' } });
  assert.equal(ch.length, 1);
  const at = ch[0].after.attribs;
  assert.deepEqual(at.map((a) => a.tag), ['A2', 'K']);
  assert.equal(at[0].text, 'elle', 'yeniden adlandırılan etiketin değeri korunur');
  assert.equal(at[0].flags & 1, 1);
  assert.equal(at[0].textHeight, 5);
  assert.equal(at[1].text, 'sabit', 'yeni öznitelik varsayılan değerle');
  commitBlocks(d, 'battman', [{ name: 'S', before: blk, after: nb }], ch);
  assert.equal(d.items.get(id).e.attribs[0].text, 'elle');
  d.undo();
  assert.equal(d.items.get(id).e.attribs.length, 2);
  assert.equal(d.blocks.get('S'), blk);
  assert.equal(syncChanges(d, 'S').length, 0, 'eşit eklemede değişiklik yok');
});

test('EATTEDIT: değer ve metin seçenekleri', () => {
  const d = new CadDocument();
  d.blocks.set('E', { name: 'E', basePoint: { x: 0, y: 0, z: 0 }, entities: [makeAttdef({ tag: 'T1', prompt: 'Birinci', value: 'a', pt: [0, 0], modes: { verify: true } })] });
  const ins = planInsert(d, 'E', { pt: [0, 0] }).insert;
  const L = insertAttribs(d, ins);
  assert.equal(L.length, 1);
  assert.equal(L[0].prompt, 'Birinci');
  assert.equal(L[0].verify, true);
  const e2 = editAttribs(ins, [{ i: L[0].i, value: 'b', height: 4, layer: 'X', colorIndex: 1, invisible: true }]);
  assert.equal(e2.attribs[0].text, 'b');
  assert.equal(e2.attribs[0].textHeight, 4);
  assert.equal(e2.attribs[0].layer, 'X');
  assert.equal(e2.attribs[0].flags & 1, 1);
  assert.equal(ins.attribs[0].text, 'a', 'girdi değişmez');
});

test('Kullanım sayımı, döngü denetimi, bağımlılıklar, listeler, tanım özellikleri', () => {
  const d = new CadDocument();
  d.blocks.set('İÇ', { name: 'İÇ', basePoint: { x: 0, y: 0 }, entities: [line(0, 0, 1, 1)] });
  d.blocks.set('DIŞ', { name: 'DIŞ', basePoint: { x: 0, y: 0 }, entities: [{ type: 'INSERT', layer: '0', name: 'İÇ', insertionPoint: { x: 0, y: 0 } }, makeAttdef({ tag: 'Q', pt: [0, 0] })] });
  d.blocks.set('*U1', { name: '*U1', entities: [] });
  d.addEntities('i', [{ type: 'INSERT', layer: '0', name: 'DIŞ', insertionPoint: { x: 0, y: 0 } }]);
  const u = blockUsage(d);
  assert.equal(u.get('DIŞ').model, 1);
  assert.equal(u.get('İÇ').nested, 1);
  assert.ok(blockContains(d.blocks, 'DIŞ', 'İÇ'));
  assert.ok(!blockContains(d.blocks, 'İÇ', 'DIŞ'));
  assert.deepEqual([...blockDeps(d.blocks, ['DIŞ'])].sort(), ['DIŞ', 'İÇ']);
  assert.deepEqual(userBlocks(d), ['DIŞ', 'İÇ']);
  assert.deepEqual(attributedBlocks(d), ['DIŞ']);
  const b = withBlockProps(d.blocks.get('İÇ'), { description: '  açıklama ', units: 5, explodable: true, annotative: true });
  assert.equal(b.description, 'açıklama');
  assert.equal(b.units, 5);
  assert.equal('explodable' in b, false);
  assert.equal(b.annotative, true);
  assert.equal(withBlockProps(b, {}).units, undefined);
});

const vis = (states) => ({ states: states.map((idx, i) => ({ name: 'D' + i, idx })) });

test('INSERT parçala: görünür öznitelik değeri bir kez yazı olur', () => {
  const d = new CadDocument();
  d.blocks.set('A', { name: 'A', basePoint: { x: 0, y: 0 }, entities: [line(0, 0, 1, 0), makeAttdef({ tag: 'NO', value: '5', pt: [0, 1] }), makeAttdef({ tag: 'GIZLI', value: 'x', pt: [0, 2], modes: { invisible: true } })] });
  const r = planInsert(d, 'A', { pt: [0, 0], explode: true, values: { NO: '7' } });
  assert.deepEqual(r.entities.map((e) => [e.type, e.text]), [['LINE', undefined], ['TEXT', '7']]);
});

test('Görünürlük durumlu blok: yeniden tanımlama _vis taşımaz; tanım kaldırma / sıralama dizinleri eşler', () => {
  const { d, ids } = docWith([line(0, 0, 1, 0)]);
  const A = makeAttdef({ tag: 'A', pt: [0, 0] }), B = makeAttdef({ tag: 'B', pt: [0, 1] });
  const blk = { name: 'V', basePoint: { x: 0, y: 0 }, entities: [A, line(0, 0, 1, 0), B, line(0, 0, 2, 0)], _vis: vis([[0, 1], [2, 3]]) };
  d.blocks.set('V', blk);
  const r = removeAttdef(blk, 'A');
  assert.deepEqual(r._vis.states.map((s) => s.idx), [[0], [1, 2]]);
  assert.deepEqual(blk._vis.states[0].idx, [0, 1], 'girdi değişmez');
  const o = reorderAttdefs(blk, ['B', 'A']);
  assert.deepEqual([o.entities[0].tag, o.entities[2].tag], ['B', 'A']);
  assert.deepEqual(o._vis.states.map((s) => s.idx), [[1, 2], [0, 3]], 'A hâlâ ilk durumda');
  const [insId] = d.addEntities('i', [{ type: 'INSERT', layer: '0', name: 'V', insertionPoint: { x: 0, y: 0 }, xScale: 1, yScale: 1 }]);
  const p = planBlock(d, { name: 'V', base: [0, 0], ids, objects: 'retain', redefine: true });
  assert.equal(p.def._vis, undefined);
  commitBlocks(d, 'V', [{ name: 'V', before: p.before, after: p.def }]);
  assert.equal(d.items.get(insId).prims.length, 1, 'ekleme yeni içeriği çizer');
});

test('Blok adı büyük/küçük harf duyarsız: KAPI = kapi; Türkçe ı ayrı', () => {
  const { d, ids } = docWith([line(0, 0, 1, 0)]);
  d.blocks.set('KAPI', { name: 'KAPI', entities: [] });
  d.blocks.set('blok_1', { name: 'blok_1', entities: [] });
  assert.equal(findBlockName(d, 'kapi'), 'KAPI');
  assert.equal(findBlockName(d, 'kapı'), null);
  assert.match(blockNameError(d, 'kapi'), /KAPI/);
  assert.equal(suggestName(d), 'BLOK_2');
  const p = planBlock(d, { name: 'kapi', base: [0, 0], ids, redefine: true });
  assert.deepEqual([p.name, p.def.name, p.insert.name, p.before], ['KAPI', 'KAPI', 'KAPI', d.blocks.get('KAPI')]);
  d.blocks.set('XR', { name: 'XR', entities: [], _xref: { path: 'a.dwg' } });
  assert.match(planBlock(d, { name: 'xr', base: [0, 0], ids, redefine: true }).error, /dış referans/);
});

test('ATTSYNC: kaldırılan etiketin değeri yeniden adlandırılana geçmez', () => {
  const d = new CadDocument();
  const mk = (tag, y) => makeAttdef({ tag, value: 'vars', pt: [0, y] });
  const blk = { name: 'S', basePoint: { x: 0, y: 0 }, entities: [mk('A', 0), mk('B', 1)] };
  d.blocks.set('S', blk);
  d.addEntities('i', [planInsert(d, 'S', { pt: [0, 0], values: { A: 'oldA', B: 'valB' } }).insert]);
  let ren = trackTag({}, 'A', null);
  let nb = removeAttdef(blk, 'A');
  nb = updateAttdef(nb, 'B', { tag: 'A' }); ren = trackTag(ren, 'B', 'A');
  assert.deepEqual(ren, { A: null, B: 'A' });
  assert.deepEqual(syncChanges(d, 'S', { blk: nb, renames: ren })[0].after.attribs.map((a) => [a.tag, a.text]), [['A', 'valB']]);
  // eklemede B hiç yoksa yeni A eski A'nın değerini almaz
  const [id2] = d.addEntities('i', [{ ...planInsert(d, 'S', { pt: [9, 0] }).insert, attribs: [{ type: 'ATTRIB', tag: 'A', text: 'oldA', startPoint: { x: 0, y: 0 } }] }]);
  assert.equal(syncChanges(d, 'S', { blk: nb, renames: ren, ids: [id2] })[0].after.attribs[0].text, 'vars');
  // takas: A ↔ B
  let sw = trackTag(trackTag(trackTag({}, 'A', 'T'), 'B', 'A'), 'T', 'B');
  assert.deepEqual(sw, { A: 'B', B: 'A' });
});

test('ATTSYNC bütün alanlarda: model + açık + açılmamış pafta, tek geri alma adımı; bloklar her alanda yeniden çizilir', () => {
  const d = new CadDocument();
  const blk = { name: 'ANTET', basePoint: { x: 0, y: 0 }, entities: [line(0, 0, 1, 0), makeAttdef({ tag: 'NO', value: '1', pt: [0, 0] })] };
  d.blocks.set('ANTET', blk);
  const ins = () => ({ ...planInsert(d, 'ANTET', { pt: [0, 0], values: { NO: 'elle' } }).insert });
  d.addEntities('m', [ins()]);
  d.layouts = ['P1', 'P2', 'P3'].map((name, i) => ({ name, viewports: [], entities: i < 2 ? [ins()] : [line(0, 0, 1, 1)] }));
  const pd = d.paperDoc(d.layouts[0]);
  const nb = updateAttdef({ ...blk, entities: [...blk.entities, line(0, 0, 3, 3)] }, 'NO', { tag: 'PAFTA_NO' });
  const per = syncAllChanges(d, 'ANTET', { blk: nb, renames: { NO: 'PAFTA_NO' } });
  assert.equal(changeCount(per), 3);
  assert.equal(d.layouts[2]._doc, undefined, 'eklemesi olmayan pafta kurulmaz');
  commitBlocks(pd, 'BATTMAN', [{ name: 'ANTET', before: blk, after: nb }], per.get(pd), { model: d, linked: per });
  const all = () => [d, d.layouts[0]._doc, d.layouts[1]._doc].map((x) => [...x.items.values()][0]);
  assert.deepEqual(all().map((it) => [it.e.attribs[0].tag, it.e.attribs[0].text]), Array(3).fill(['PAFTA_NO', 'elle']));
  const n = all().map((it) => it.prims.length);
  assert.ok(n.every((x) => x === n[0]));
  pd.undo();
  assert.deepEqual(all().map((it) => it.e.attribs[0].tag), ['NO', 'NO', 'NO']);
  assert.ok(all().every((it) => it.prims.length === n[0] - 1), 'eski tanım her alanda çizilir');
  pd.redo();
  assert.deepEqual(all().map((it) => it.e.attribs[0].tag), ['PAFTA_NO', 'PAFTA_NO', 'PAFTA_NO']);
});

test('Düzenlenebilir sayı metni gidiş-dönüş (tr / en / fr): 1000 ve üstü', () => {
  const L0 = getLang();
  try {
    for (const lang of ['tr', 'en', 'fr']) {
      setLang(lang);
      for (const v of [0, 1000, 12500, -12500.5, 1234567.8912, 0.125, 12.6]) assert.equal(parseNum(editNum(v)), v, `${lang} ${v} "${editNum(v)}"`);
    }
    setLang('tr');
    assert.equal(editNum(12500), '12500');
    assert.equal(editNum(12500.5), '12500,5');
  } finally { setLang(L0); }
});

test('Öznitelik değerleri yalnız aynı blokta anımsanır', () => {
  assert.deepEqual(insertValuesFor({ name: 'PANO', values: { NO: 'P1' } }, 'PRIZ'), {});
  assert.deepEqual(insertValuesFor({ name: 'PANO', values: { NO: 'P1' } }, 'PANO'), { NO: 'P1' });
});

test('planInsert parçala: sınırı aşan blok sessizce boş dönmez, hata verir; boş blok hatasızdır', () => {
  const saved = { ...TESS_LIMITS };
  const d = new CadDocument();
  const L = (x) => ({ type: 'LINE', layer: '0', startPoint: { x, y: 0 }, endPoint: { x, y: 1 } });
  d.blocks.set('BUYUK', { name: 'BUYUK', basePoint: { x: 0, y: 0 }, entities: [0, 1, 2].map(L) });
  d.blocks.set('BOS', { name: 'BOS', basePoint: { x: 0, y: 0 }, entities: [] });
  try {
    TESS_LIMITS.explode = 2;
    const r = planInsert(d, 'BUYUK', { pt: [0, 0], explode: true });
    assert.match(r.error || '', /BUYUK/);
    assert.equal(r.entities, undefined);
    assert.equal(planInsert(d, 'BUYUK', { pt: [0, 0] }).entities.length, 1);
    const e = planInsert(d, 'BOS', { pt: [0, 0], explode: true });
    assert.equal(e.error, undefined);
    assert.deepEqual(e.entities, []);
  } finally { Object.assign(TESS_LIMITS, saved); }
  assert.equal(planInsert(d, 'BUYUK', { pt: [0, 0], explode: true }).entities.length, 3);
});
