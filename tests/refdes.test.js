// IEC 81346 tanımlayıcıları (src/refdes.js), proje yapısı / sayfa / ızgara (src/projstruct.js) ve DT numaralama (src/devtag.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import {
  parseRefdes, formatRefdes, normalizeRefdes, validateRefdes, compareRefdes, sameRefdes, inherit, relativeTo, splitCode, classTable, classInfo,
  letterStatus, fromFields, toFields, aspectLevels, structurePart, upCode,
} from '../src/refdes.js';
import {
  emptyData, ensureData, normalizeData, upsertNode, removeNode, renameNode, renameInValue, structureTree, subtreeDevices, sheetMeta, setSheet,
  sheetStructure, pageDesignation, listPages, pageConflicts, orphanSheets, renameSheet, rowLabel, gridCell, gridRect, cellAddress, gridEntities,
  layoutRect, modelToPaper, pageOfModelPoint, nodeCode, MODEL_SHEET, GRID_LAYER,
} from '../src/projstruct.js';
import {
  deviceClass, setTag, getTag, collectDevices, planNumbering, assignmentChanges, checkDevices, applyDeviceTag, renameChanges, expandTemplate,
  productLevels, effectiveBlockName, deviceOrder, FORMATS, DT_TAG, FN_TAG, LOC_TAG,
} from '../src/devtag.js';

// ---------------------------------------------------------------- yardımcılar

const BLK = (name) => ({ name, basePoint: { x: 0, y: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: -0.4, y: -0.5 }, endPoint: { x: 0.4, y: 0.5 } }] });
const INS = (name, x, y, extra = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, rotation: 0, ...extra });
function makeDoc(ents = []) {
  const doc = new CadDocument();
  for (const n of ['VC_MCB', 'VC_KONTAKTOR', 'VC_MOTOR', 'VC_TALI_PANO', 'BENIM_BLOK', 'VC_DIN_KORUMA']) doc.blocks.set(n, BLK(n));
  const ids = ents.length ? doc.addEntities('ekle', ents) : [];
  return { doc, ids };
}
const dtOf = (doc, id) => getTag(doc.items.get(id).e, DT_TAG);
function applyPlan(plan, doc) {
  for (const [d, ch] of assignmentChanges(plan.assign, (e) => doc.blocks.get(e.name))) d.commit('DTNUM', ch);
}
/** 420×297 pafta, tam sayfa görünüm penceresi (model 0..420 × 0..297, ölçek 1) */
function addLayout(doc, name, tab, { model = null, paperEnts = [] } = {}) {
  const vp = model ? [{ type: 'VIEWPORT', viewportCenter: { x: 210, y: 148.5 }, width: 420, height: 297, viewHeight: 297 / model.s, displayCenter: { x: model.cx, y: model.cy } }] : [];
  const L = { name, tab, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: paperEnts, viewports: vp };
  doc.layouts.push(L);
  return L;
}

// ---------------------------------------------------------------- refdes.js

test('ayrıştırma: önekler, çok düzey, bağlantı noktası, iki yazım biçimi', () => {
  const p = parseRefdes('==p1=ayd.A2++B1+TP1-QA3:2');
  assert.ok(p.ok, JSON.stringify(p.errors));
  assert.deepEqual(p.aspects, { '==': ['P1'], '=': ['AYD', 'A2'], '++': ['B1'], '+': ['TP1'], '-': ['QA3'] });
  assert.equal(p.terminal, '2');
  assert.equal(formatRefdes(p), '==P1=AYD.A2++B1+TP1-QA3:2');
  assert.equal(formatRefdes(p, { style: 'prefix' }), '==P1=AYD=A2++B1+TP1-QA3:2');
  // aynı önek tekrarı ≡ noktalı yazım
  assert.ok(sameRefdes('=A1=B2-K1', '=A1.B2-K1'));
  // sıra: biçimlendirme yön sırasını uygular
  assert.equal(normalizeRefdes('-F3+TP1=AYD'), '=AYD+TP1-F3');
  assert.equal(normalizeRefdes('-F3+TP1=AYD', { order: ['-', '+', '='] }), '-F3+TP1=AYD');
  assert.equal(structurePart(parseRefdes('=AYD+TP1-F3:1')), '=AYD+TP1');
  // bağlantı noktası küçük harfi korur
  assert.equal(parseRefdes('-k1:a1').terminal, 'a1');
  assert.equal(upCode('ışık'), 'IŞIK');
});

test('doğrulama: hatalar ve uyarılar', () => {
  const codes = (s, o) => { const p = parseRefdes(s, o); return { e: p.errors.map((x) => x.code), w: p.warnings.map((x) => x.code), ok: p.ok }; };
  assert.deepEqual(codes('F3').e, ['ONEK_YOK']);
  assert.deepEqual(codes('').e.includes('BOS'), true);
  assert.deepEqual(codes('-O1').e, ['HARF_KULLANILMAZ']);
  assert.deepEqual(codes('-I2').e, ['HARF_KULLANILMAZ']);
  assert.deepEqual(codes('-Z1').w, ['HARF_AYRILMIS']);
  assert.ok(codes('-Z1').ok, 'ayrılmış harf yalnız uyarı');
  assert.deepEqual(codes('-K1::2').e, ['IKI_BAGLANTI']);
  assert.deepEqual(codes('-K1:').e, ['BOS_BAGLANTI']);
  assert.deepEqual(codes('=A1..B2').e, ['BOS_DUZEY']);
  assert.deepEqual(codes('-').e, ['BOS_DUZEY']);
  assert.deepEqual(codes('=A1+L1=B2').w, ['KARISIK_YON']);
  assert.deepEqual(codes('+TP1 -F 3').w, ['BOSLUK']);
  assert.deepEqual(codes('-K1#').e, ['KARAKTER']);
  assert.deepEqual(codes('=AYDINLATMAĞ').w, ['OZEL_KARAKTER']);
  assert.deepEqual(codes('=AYDINLATMAĞ', { strict: true }).e, ['OZEL_KARAKTER']);
  assert.deepEqual(codes('-QZ3').w, ['ALT_SINIF'], 'tabloda olmayan alt sınıf bilgi uyarısı');
  assert.deepEqual(codes('-QZ3', { classes: [{ kod: 'QZ', ad: 'proje' }] }).w, [], 'proje kodu uyarıyı kaldırır');
  assert.deepEqual(codes('-ABCD1').w, ['HARF_UZUN']);
  assert.ok(codes('-12').ok, 'yalnız sayı kabul');
  const v = validateRefdes('-O1');
  assert.equal(v.ok, false); assert.equal(v.errors.length, 1);
});

test('karşılaştırma doğal sıradır; miras ve göreli gösterim', () => {
  const list = ['-F10', '-F2', '=B-F1', '=A-F3', '-F1', '=A.B-F1'];
  list.sort((a, b) => compareRefdes(a, b));
  assert.deepEqual(list, ['-F1', '-F2', '-F10', '=A-F3', '=A.B-F1', '=B-F1']);
  const page = parseRefdes('=AYD+TP1'), dev = parseRefdes('+TP2-F3');
  assert.equal(formatRefdes(inherit(page, dev)), '=AYD+TP2-F3', 'cihazın konumu sayfanınkini geçersiz kılar');
  assert.equal(formatRefdes(inherit(page, parseRefdes('-F3'))), '=AYD+TP1-F3');
  assert.equal(relativeTo(parseRefdes('=AYD+TP1-F3'), page), '-F3');
  assert.equal(relativeTo(parseRefdes('=AYD+TP2-F3'), page), '+TP2-F3');
  assert.deepEqual(splitCode('QA12'), { letters: 'QA', number: 12, digits: '12', rest: '' });
  assert.deepEqual(splitCode('AYD'), { letters: 'AYD', number: null, digits: '', rest: '' });
  assert.deepEqual(fromFields({ fn: 'AYD', loc: '+TP1.K2', site: '' }).aspects, { '=': ['AYD'], '+': ['TP1', 'K2'] });
  assert.deepEqual(toFields(parseRefdes('==P=AYD+TP1-F3')), { fg: '==P', fn: '=AYD', loc: '+TP1', prod: '-F3' });
  assert.deepEqual(aspectLevels('+', 'TP1.K2'), ['TP1', 'K2']);
  assert.deepEqual(aspectLevels('=', '=A'), ['A']);
  assert.deepEqual(aspectLevels('==', 'P1'), ['P1']);
});

test('IEC 81346-2 sınıf tablosu: harfler, ayrılmışlar, alt sınıflar', () => {
  const t = classTable();
  const letters = t.classes.map((c) => c.kod).join('');
  assert.equal(letters, 'ABCEFGHKMPQRSTUVWX');
  for (const c of t.classes) assert.ok(c.ad && c.not, `${c.kod} açıklaması`);
  assert.ok(!t.classes.some((c) => ['I', 'O'].includes(c.kod)));
  for (const s of t.subclasses) { assert.equal(s.kod.length, 2); assert.equal(s.ust, s.kod[0]); assert.ok(letters.includes(s.ust)); }
  assert.equal(letterStatus('Q'), 'ok'); assert.equal(letterStatus('O'), 'unused'); assert.equal(letterStatus('Y'), 'reserved'); assert.equal(letterStatus('1'), 'unknown');
  assert.equal(classInfo('qa').ust, 'Q');
  assert.equal(classInfo('KX'), null);
  assert.equal(classInfo('KX', [{ kod: 'KX', ad: 'Özel' }]).project, true);
});

// ---------------------------------------------------------------- projstruct.js

test('yapı verisi: düğüm ekle / yeniden adlandır / sil, ağaç ve tanımsız kullanımlar', () => {
  const d = emptyData();
  assert.ok(upsertNode(d, '=', 'AYD', 'Aydınlatma').ok);
  assert.ok(upsertNode(d, '=', '=AYD.A1', 'Kat 1').ok);
  assert.ok(upsertNode(d, '+', 'tp1', 'Tali pano 1').ok);
  assert.equal(d.nodes.find((n) => n.p === '+').code, 'TP1');
  assert.equal(upsertNode(d, '-', 'F1').ok, false, 'ürün yönü yapı düğümü olamaz');
  assert.equal(upsertNode(d, '=', 'A#').ok, false);
  setSheet(d, 'P1', { fn: '=AYD.A1', loc: '+TP1', pageNo: '3' });
  const r = renameNode(d, '=', 'AYD', 'ILK');
  assert.ok(r.ok); assert.deepEqual(r.sheets, ['P1']);
  assert.deepEqual(d.nodes.filter((n) => n.p === '=').map((n) => n.code).sort(), ['ILK', 'ILK.A1']);
  assert.equal(d.sheets.P1.fn, '=ILK.A1');
  assert.equal(renameNode(d, '=', 'ILK.A1', 'ILK').ok, false, 'çakışan ad');
  assert.equal(renameInValue('==P=ILK.A1', '=', 'ILK', 'X'), '==P=X.A1');
  assert.equal(renameInValue('=ILKX', '=', 'ILK', 'X'), null, 'önek eşleşmesi düzey sınırında');
  const tree = structureTree(d, [{ p: '+', code: 'TP2', kind: 'device', n: 3 }, { p: '=', code: 'ILK.A1', kind: 'device' }, { p: '=', code: 'ILK.A1', kind: 'sheet', name: 'P1' }, { p: '=', code: 'YENI.B', kind: 'sheet', name: 'P9' }]);
  assert.deepEqual(tree['='].map((n) => n.code), ['ILK', 'YENI']);
  const ilk = tree['='][0];
  assert.equal(ilk.children[0].code, 'ILK.A1'); assert.equal(subtreeDevices(ilk), 1); assert.deepEqual(ilk.children[0].sheets, ['P1']);
  assert.equal(tree['='][1].declared, false); assert.equal(tree['='][1].children[0].sheets[0], 'P9');
  assert.equal(tree['+'].find((n) => n.code === 'TP2').devices, 3);
  assert.equal(removeNode(d, '=', 'ILK'), 2);
  assert.equal(nodeCode('+', '++B1'), '', 'yanlış önek');
});

test('normalizeData bozuk kayıtları ayıklar', () => {
  const d = normalizeData({ order: ['+', 'x', '='], style: 'prefix', nodes: [{ p: '=', code: 'A' }, { p: '=', code: 'A' }, { p: '-', code: 'F1' }, null, { p: '+', code: '!!' }],
    classes: [{ kod: 'kx', ad: 'Özel' }, { kod: '12' }], classMap: { VC_MCB: 'q', X: '' }, sheets: { P1: { pageNo: 7, fn: 'AYD', type: 'yok', grid: { cols: 500, rows: 0, rect: [10, 10, 0, 0] } }, bad: 3 } });
  assert.deepEqual(d.order.slice(0, 2), ['+', '=']);
  assert.equal(d.order.length, 6);
  assert.equal(d.style, 'prefix');
  assert.deepEqual(d.nodes, [{ p: '=', code: 'A', desc: '' }]);
  assert.deepEqual(d.classes, [{ kod: 'KX', ust: 'K', ad: 'Özel' }]);
  assert.deepEqual(d.classMap, { VC_MCB: 'Q', X: '' });
  assert.deepEqual(d.sheets.P1, { pageNo: '7', desc: '', type: 'multi', rev: '', fn: '=AYD', grid: { cols: 99, rows: 1, rect: [0, 0, 10, 10] } });
  assert.equal(d.sheets.bad, undefined);
  assert.deepEqual(normalizeData(null), emptyData());
});

test('sayfalar: varsayılan no, yapıya göre sıra, çakışma, yetim kayıt, yeniden adlandırma', () => {
  const { doc } = makeDoc();
  for (const [i, n] of ['A', 'B', 'C'].entries()) addLayout(doc, n, i + 1);
  const d = ensureData(doc);
  assert.equal(sheetMeta(d, 'B', 1).pageNo, '2');
  setSheet(d, 'A', { fn: '=Y', pageNo: '1' });
  setSheet(d, 'B', { fn: '=X', pageNo: '10' });
  setSheet(d, 'C', { fn: '=X', pageNo: '9' });
  assert.deepEqual(listPages(doc, d).map((p) => p.name), ['A', 'B', 'C']);
  assert.deepEqual(listPages(doc, d, 'structure').map((p) => p.name), ['C', 'B', 'A']);
  assert.equal(pageDesignation(d.sheets.C), '=X/9');
  setSheet(d, 'C', { pageNo: '10' });
  assert.deepEqual(pageConflicts(doc, d), [{ key: '=X/10', names: ['B', 'C'] }]);
  setSheet(d, 'C', { fn: '' });
  assert.equal(d.sheets.C.fn, undefined, 'boş alan silinir');
  setSheet(d, 'ESKI', { pageNo: '1' });
  assert.deepEqual(orphanSheets(doc, d), ['ESKI']);
  assert.ok(renameSheet(d, 'ESKI', null));
  assert.deepEqual(orphanSheets(doc, d), []);
  assert.equal(sheetStructure({ fn: '=X', loc: '+L' }).aspects['+'][0], 'L');
});

test('ızgara: hücre, sınırlar, adres, kenar etiketleri', () => {
  assert.equal(rowLabel(0), 'A'); assert.equal(rowLabel(5), 'F'); assert.equal(rowLabel(7), 'H'); assert.equal(rowLabel(8), 'J'); assert.equal(rowLabel(13), 'P'); assert.equal(rowLabel(23), 'Z'); assert.equal(rowLabel(24), 'AA'); assert.equal(rowLabel(25), 'AB');
  const g = { cols: 8, rows: 6 }, R = [0, 0, 400, 300];
  assert.deepEqual(gridCell(g, R, 10, 290), { col: 1, row: 1, rowLabel: 'A' });
  assert.deepEqual(gridCell(g, R, 399, 1), { col: 8, row: 6, rowLabel: 'F' });
  assert.deepEqual(gridCell(g, R, 400, 0), { col: 8, row: 6, rowLabel: 'F' }, 'sağ-alt köşe son hücre');
  assert.deepEqual(gridCell(g, R, 50, 250), { col: 2, row: 2, rowLabel: 'B' }, 'sütun sınırı sağdaki sütuna');
  assert.equal(gridCell(g, R, -1, 10), null);
  assert.equal(gridCell(g, null, 1, 1), null);
  assert.deepEqual(gridRect({ cols: 8, rows: 6, margin: 10 }, R), [10, 10, 390, 290]);
  assert.deepEqual(gridRect({ cols: 8, rows: 6, rect: [1, 2, 3, 4] }, R), [1, 2, 3, 4]);
  assert.deepEqual(gridRect({ margin: 500 }, R), R, 'aşırı kenar payı yok sayılır');
  const meta = { pageNo: '3', fn: '=AYD' };
  assert.equal(cellAddress(meta, { col: 4, rowLabel: 'B' }), '/3.4B');
  assert.equal(cellAddress(meta, { col: 4, rowLabel: 'B' }, '{Y}/{S}.{C}'), '=AYD/3.4');
  assert.equal(cellAddress(meta, null), '');
  const ents = gridEntities(R, g);
  assert.equal(ents.filter((e) => e.type === 'TEXT').length, 2 * 8 + 2 * 6);
  assert.equal(ents.filter((e) => e.type === 'LINE').length, 2 * 7 + 2 * 5);
  assert.ok(ents.every((e) => e.layer === GRID_LAYER));
  const t1 = ents.find((e) => e.type === 'TEXT' && e.text === '1');
  assert.ok(Math.abs(t1.startPoint.x - 25) < 1e-9, 'ilk sütun etiketi sütun ortasında');
});

test('model ↔ kâğıt: görünüm penceresi ve pafta sınırı', () => {
  const vp = { viewportCenter: { x: 100, y: 100 }, width: 100, height: 50, viewHeight: 500, displayCenter: { x: 1000, y: 2000 } };
  assert.deepEqual(modelToPaper(vp, 1000, 2000), [100, 100]);
  assert.deepEqual(modelToPaper(vp, 1100, 2000), [110, 100]);
  const L1 = { name: 'P1', viewports: [vp] }, L2 = { name: 'P2', viewports: [{ ...vp, displayCenter: { x: 0, y: 0 } }] };
  assert.equal(pageOfModelPoint([L1, L2], 1100, 2050).layout.name, 'P1');
  assert.equal(pageOfModelPoint([L1, L2], 10, 10).layout.name, 'P2');
  assert.equal(pageOfModelPoint([L1, L2], 5000, 5000), null);
  assert.deepEqual(layoutRect({ min: { x: 0, y: 0 }, max: { x: 420, y: 297 } }), [0, 0, 420, 297]);
  assert.deepEqual(layoutRect({ min: { x: 0, y: 0 }, max: { x: 0, y: 0 }, viewports: [vp] }), [50, 75, 150, 125]);
  assert.equal(layoutRect({}), null);
});

// ---------------------------------------------------------------- devtag.js

test('sınıf önceliği: nesne alanı → proje eşlemesi → DT → sembol varsayılanı; dinamik blok durumu', () => {
  const d = emptyData();
  assert.equal(deviceClass(INS('VC_MCB', 0, 0), d), 'F');
  assert.equal(deviceClass(INS('VC_MCB', 0, 0), d, 2), 'FC');
  assert.equal(deviceClass(INS('VC_TALI_PANO', 0, 0), d), null, 'pano konumdur, cihaz değil');
  assert.equal(deviceClass(INS('BENIM_BLOK', 0, 0), d), null);
  const withDt = INS('BENIM_BLOK', 0, 0); setTag(withDt, DT_TAG, '-K7');
  assert.equal(deviceClass(withDt, d), 'K', 'mevcut DT harfi');
  d.classMap.BENIM_BLOK = 'P'; d.classMap.VC_MCB = '';
  assert.equal(deviceClass(INS('BENIM_BLOK', 0, 0), d), 'P');
  assert.equal(deviceClass(INS('VC_MCB', 0, 0), d), null, "'' = cihaz değil");
  assert.equal(deviceClass(INS('VC_MCB', 0, 0, { _dtClass: 'q' }), d), 'Q');
  assert.equal(deviceClass({ type: 'LINE' }, d), null);
  const dyn = INS('VC_DIN_KORUMA', 0, 0, { _state: 'Kontaktör' });
  assert.equal(effectiveBlockName(dyn), 'VC_KONTAKTOR');
  assert.equal(deviceClass(dyn, emptyData()), 'Q');
});

test('setTag: ATTDEF olmadan öznitelik; konum dönüşümlü; boş değer siler; DT görünür, yapı görünmez', () => {
  const blk = BLK('X');
  const e = INS('X', 100, 50, { rotation: Math.PI / 2, xScale: 2, yScale: 2 });
  setTag(e, DT_TAG, '-F1', { block: blk });
  setTag(e, FN_TAG, '=AYD', { block: blk });
  const a = e.attribs.find((x) => x.tag === 'DT');
  assert.equal(a.flags, 0); assert.equal(e.attribs.find((x) => x.tag === 'ISLEV').flags, 1);
  // yerel sağ üst (0.5, 0.5) → 90° dönmüş ve 2 kat: x = 100 − 2·0.5 ≈ 99, y = 50 + 2·0.5 = 51
  assert.ok(Math.abs(a.startPoint.y - (50 + 2 * 0.5)) < 1e-9, JSON.stringify(a.startPoint));
  assert.ok(a.startPoint.x < 100);
  setTag(e, 'dt', '-F2');
  assert.equal(getTag(e, 'DT'), '-F2', 'etiket harf duyarsız, var olan güncellenir');
  assert.equal(e.attribs.filter((x) => x.tag === 'DT').length, 1);
  e.attribs[0].text = { text: '-F2' }; setTag(e, DT_TAG, '-F3'); assert.equal(getTag(e, DT_TAG), '-F3', 'nesne biçimli metin');
  setTag(e, FN_TAG, '');
  assert.equal(getTag(e, FN_TAG), null);
  assert.deepEqual(productLevels('F3'), ['F3']);
  assert.deepEqual(productLevels('-A1.K2'), ['A1', 'K2']);
  assert.equal(productLevels('=A-F1'), null);
  assert.equal(productLevels('-O1'), null);
});

test('numaralama: yalnız yeni (boşluk doldurma), sütun yönü sırası, yapı başına sayaç', () => {
  const { doc, ids } = makeDoc([INS('VC_MCB', 30, 10), INS('VC_MCB', 10, 10), INS('VC_KONTAKTOR', 20, 5), INS('VC_MCB', 50, 10), INS('VC_MCB', 70, 10)]);
  const pre = doc.items.get(ids[3]).e; setTag(pre, DT_TAG, '-F2');
  const d = emptyData();
  let devs = collectDevices(doc, d);
  assert.equal(devs.length, 5);
  const plan = planNumbering(devs, { mode: 'new' });
  assert.deepEqual(plan.assign.map((a) => [a.dev.id, a.dt]), [[ids[1], '-F1'], [ids[2], '-Q1'], [ids[0], '-F3'], [ids[4], '-F4']]);
  applyPlan(plan, doc);
  assert.equal(dtOf(doc, ids[3]), '-F2', 'mevcut korunur');
  // fillGaps=false: en büyükten sonra devam
  const { doc: d2, ids: i2 } = makeDoc([INS('VC_MCB', 10, 10), INS('VC_MCB', 20, 10)]);
  setTag(d2.items.get(i2[0]).e, DT_TAG, '-F5');
  const p2 = planNumbering(collectDevices(d2, d), { mode: 'new', fillGaps: false, step: 2 });
  assert.deepEqual(p2.assign.map((a) => a.dt), ['-F7']);
  // yapı başına sayaç: farklı konumdaki cihazlar yeniden 1'den başlar
  const { doc: d3, ids: i3 } = makeDoc([INS('VC_MCB', 10, 10), INS('VC_MCB', 20, 10), INS('VC_MCB', 30, 10)]);
  applyDeviceTag(d3.items.get(i3[1]).e, { loc: '+TP2' });
  const p3 = planNumbering(collectDevices(d3, d), { mode: 'new', scope: 'structure' });
  assert.deepEqual(p3.assign.map((a) => a.dt), ['-F1', '-F1', '-F2']);
  const p4 = planNumbering(collectDevices(d3, d), { mode: 'new', scope: 'project' });
  assert.deepEqual(p4.assign.map((a) => a.dt), ['-F1', '-F2', '-F3']);
});

test('yeniden numaralama: tümü / kilitli / yalnız çakışanlar / seçim; geri al tek adım', () => {
  const { doc, ids } = makeDoc([INS('VC_MCB', 10, 10), INS('VC_MCB', 20, 10), INS('VC_MCB', 30, 10), INS('VC_MCB', 40, 10)]);
  const dts = ['-F9', '-F9', '-F1', '-O1'];
  ids.forEach((id, i) => setTag(doc.items.get(id).e, DT_TAG, dts[i]));
  doc.items.get(ids[2]).e._dtLock = true;
  const d = emptyData();
  let devs = collectDevices(doc, d);
  const chk = checkDevices(devs);
  assert.equal(chk.duplicates.length, 1); assert.equal(chk.duplicates[0].full, '-F9');
  assert.equal(chk.invalid.length, 1, '-O1 geçersiz');
  const dup = planNumbering(devs, { mode: 'dupes' });
  assert.deepEqual(dup.assign.map((a) => [a.dev.id, a.old, a.dt]), [[ids[1], '-F9', '-F2'], [ids[3], '-O1', '-F3']], 'ilk -F9 korunur, -F1 kilitli/dolu');
  const all = planNumbering(devs, { mode: 'all', tpl: '{L}{N:2}' });
  assert.deepEqual(all.assign.map((a) => a.dt), ['-F01', '-F02', '-F03'], 'kilitli -F1 dokunulmaz');
  assert.equal(all.skipped.length, 1); assert.equal(all.skipped[0].why, 'kilitli');
  const only = planNumbering(devs, { mode: 'all', only: (x) => x.id === ids[3] });
  assert.deepEqual(only.assign.map((a) => [a.dev.id, a.dt]), [[ids[3], '-F2']], 'seçim dışındakiler dolu sayılır');
  const onlySet = planNumbering(devs, { mode: 'all', only: new Set([ids[0]]) });
  assert.deepEqual(onlySet.assign.map((a) => a.dt), ['-F2']);
  const n0 = doc.undoStack.length;
  applyPlan(dup, doc);
  assert.equal(doc.undoStack.length, n0 + 1);
  devs = collectDevices(doc, d);
  assert.equal(checkDevices(devs).duplicates.length, 0);
  doc.undo();
  assert.equal(dtOf(doc, ids[1]), '-F9');
});

test('sayfa-sütun biçimleri ve paftalar: kâğıt alanı ile görünüm penceresindeki model cihazları', () => {
  const { doc, ids } = makeDoc([INS('VC_MCB', 60, 250), INS('VC_MCB', 70, 200), INS('VC_KONTAKTOR', 300, 100), INS('VC_MCB', 5000, 5000)]);
  // P1: model 0..420 × 0..297 görünüyor; P2: kâğıt alanında iki cihaz
  addLayout(doc, 'P1', 1, { model: { cx: 210, cy: 148.5, s: 1 } });
  addLayout(doc, 'P2', 2, { paperEnts: [INS('VC_MCB', 200, 200), INS('VC_MCB', 380, 20)] });
  const d = ensureData(doc);
  setSheet(d, 'P1', { pageNo: '3', fn: '=AYD', grid: { cols: 8, rows: 6 } });
  setSheet(d, 'P2', { pageNo: '4', fn: '=KUV', grid: { cols: 4, rows: 4 } });
  const devs = collectDevices(doc, d);
  assert.equal(devs.length, 6);
  const m0 = devs.find((x) => x.doc === doc && x.id === ids[0]);
  assert.equal(m0.page.name, 'P1'); assert.deepEqual(m0.cell, { col: 2, row: 1, rowLabel: 'A' }); assert.equal(m0.structKey, '=AYD');
  assert.equal(devs.find((x) => x.doc === doc && x.id === ids[3]).page, null, 'hiçbir pencerede görünmeyen model cihazı');
  const pd = doc.layouts[1]._doc;
  assert.ok(pd, 'pafta belgesi açıldı');
  const p2 = devs.filter((x) => x.doc === pd);
  assert.deepEqual(p2.map((x) => [x.page.no, x.cell.col, x.cell.rowLabel]), [['4', 2, 'B'], ['4', 4, 'D']]);
  // {S}{L}{C}: aynı sütunda iki F → nokta eki
  const pc = planNumbering(devs, { mode: 'new', tpl: FORMATS.pageCol.tpl });
  const byId = (doc0, id) => pc.assign.find((a) => a.dev.doc === doc0 && a.dev.id === id)?.dt;
  assert.equal(byId(doc, ids[0]), '-3F2');
  assert.equal(byId(doc, ids[1]), '-3F2.1');
  assert.equal(byId(doc, ids[2]), '-3Q6');
  assert.equal(byId(doc, ids[3]), '-F', 'sayfasız cihazda sayfa/sütun boş kalır');
  // {L}{S}{N:2}: sayaç sayfa başına
  const lp = planNumbering(devs, { mode: 'new', tpl: FORMATS.letterPageCounter.tpl, scope: 'project' });
  assert.deepEqual(lp.assign.filter((a) => a.dev.letters === 'F').map((a) => a.dt), ['-F301', '-F302', '-F401', '-F402', '-F01']);
  // sıra: sayfa → sütun
  const sorted = [...devs].sort(deviceOrder('col')).map((x) => (x.page ? x.page.name : '-'));
  assert.deepEqual(sorted, ['P1', 'P1', 'P1', 'P2', 'P2', '-']);
  // çok belgeli değişiklik: her belge kendi değişikliğini alır
  const per = assignmentChanges(pc.assign, (e) => doc.blocks.get(e.name));
  assert.equal(per.size, 2);
  for (const [dd, ch] of per) dd.commit('DTNUM', ch);
  assert.equal(getTag(pd.items.get(p2[0].id).e, DT_TAG), '-4F2');
  // model alanı sayfası (ızgara alanı ile)
  setSheet(d, MODEL_SHEET, { pageNo: '90', grid: { cols: 2, rows: 2, rect: [4000, 4000, 6000, 6000] } });
  const m3 = collectDevices(doc, d).find((x) => x.doc === doc && x.id === ids[3]);
  assert.equal(m3.page.name, MODEL_SHEET); assert.deepEqual(m3.cell, { col: 2, row: 2, rowLabel: 'B' }, 'orta nokta sağ-alt hücreye');
});

test('teklik tam tanımla: aynı DT farklı yapıda çakışmaz; sınıf uyuşmazlığı; eksik', () => {
  const { doc, ids } = makeDoc([INS('VC_MCB', 10, 10), INS('VC_MCB', 20, 10), INS('VC_MCB', 30, 10), INS('VC_KONTAKTOR', 40, 10)]);
  applyDeviceTag(doc.items.get(ids[0]).e, { dt: 'F1', loc: '+TP1' });
  applyDeviceTag(doc.items.get(ids[1]).e, { dt: '-F1', loc: '+TP2' });
  applyDeviceTag(doc.items.get(ids[3]).e, { dt: '-F5' });
  const r = checkDevices(collectDevices(doc, emptyData()));
  assert.equal(r.duplicates.length, 0);
  assert.equal(r.missing.length, 1);
  assert.equal(r.mismatch.length, 1); assert.equal(r.mismatch[0].expected, 'Q');
  assert.equal(r.ok, 3);
});

test('applyDeviceTag doğrulaması ve yeniden adlandırma değişiklikleri', () => {
  const e = INS('VC_MCB', 0, 0);
  assert.equal(applyDeviceTag(e, { dt: '-O1' }).ok, false);
  assert.equal(applyDeviceTag(e, { fn: '+TP1' }).ok, false, 'işlev alanına konum yazılamaz');
  assert.equal(applyDeviceTag(e, { loc: '+TP1-F1' }).ok, false);
  assert.ok(applyDeviceTag(e, { dt: 'f3', fn: '==ayd', loc: '++b1+tp1', lock: true, cls: 'fc' }).ok);
  assert.equal(getTag(e, DT_TAG), '-F3'); assert.equal(getTag(e, FN_TAG), '==AYD'); assert.equal(getTag(e, LOC_TAG), '++B1+TP1');
  assert.equal(e._dtLock, true); assert.equal(e._dtClass, 'FC');
  assert.ok(applyDeviceTag(e, { dt: '', lock: false, cls: '' }).ok);
  assert.equal(getTag(e, DT_TAG), null); assert.equal(e._dtLock, undefined); assert.equal(e._dtClass, undefined);
  const { doc, ids } = makeDoc([INS('VC_MCB', 0, 0), INS('VC_MCB', 5, 0)]);
  applyDeviceTag(doc.items.get(ids[0]).e, { fn: '=AYD.A1' });
  const per = renameChanges(collectDevices(doc, emptyData()), '=', (v) => renameInValue(v, '=', 'AYD', 'ILK'));
  assert.equal(per.get(doc).length, 1);
  assert.equal(getTag(per.get(doc)[0].after, FN_TAG), '=ILK.A1');
  assert.equal(expandTemplate('{L}{S}{C:2}{R}', { L: 'F', S: '3', C: 4, R: 'B' }), 'F304B');
  assert.equal(expandTemplate('{L}{N:3}', { L: 'K', N: 7 }), 'K007');
});
