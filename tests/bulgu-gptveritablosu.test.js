// VERITABLO: pano devresi düzenlemesi bağlı alanları günceller, hesap sütunları bekleyen değere göredir, satır eşleme ve geri alma
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, settle, El } from './_diyalog.js';
import { GridModel } from '../src/ui/grid.js';
import { newPanel } from '../src/panel.js';
import { attributeSource } from '../src/datagrid.js';
import { diffTable, readTable } from '../src/xlsprofile.js';
import { writeXlsx } from '../src/xlsx.js';
import { buildSource, applyChanges, openDataGrid, attachFormulas, state } from '../src/ext/datagrid.js';

const devre = (o) => ({ no: '1', desc: 'Priz', kind: 'priz', phase: 'L1', P: 2, cos: 1, L: 10, S: 16, cable: 'NYM 3x16', curve: 'B', In: 63, method: 'C', ...o });
const pano = (...circuits) => ({ ...newPanel(), name: 'P1', circuits });
const modelOf = (src) => new GridModel({ columns: src.columns, rows: src.rows });
const duzenle = (src, ...items) => { const m = modelOf(src); m.applyBatch(items.map(([key, colKey, value]) => ({ key, colKey, value }))); return m; };
const V = Object.getOwnPropertyDescriptor(El.prototype, 'value'); // sahte listede seçili seçenek okunur (tarayıcı gibi)
Object.defineProperty(El.prototype, 'value', { ...V, get() { const o = this.tagName === 'SELECT' && this._v == null && this.querySelectorAll('option').find((x) => x.selected || x.getAttribute('selected') != null); return o ? o.value : V.get.call(this); } });
const pencere = async (H, o) => { H.renderLayers = () => {}; Object.assign(state(), { formulas: {}, calc: {}, layout: {}, profiles: {} }); openDataGrid({ onlySel: false, ...o }); await settle(); return { f: H.open, model: () => H.open.querySelector('.vgrid').vgrid.model, dugme: (re) => H.open.querySelectorAll('button').find((b) => re.test(b.textContent)) }; };

test('kesit küçülünce elle girilen Iz′ silinir, kablo adı ve PE yenilenir; tek geri almada hepsi döner', () => {
  const c = devre({ Iz: 100, cableCatalogId: 'x', phase: '3F', cable: 'NYY 3x95+50', S: 95, Spe: 50 }), once = structuredClone(c), H = setup([pano(c)]);
  const src = buildSource('circuits', {});
  const r = applyChanges(src, duzenle(src, ['0|0', 'S', 2.5]), H);
  assert.equal(r.ok, true, r.message);
  assert.equal(c.S, 2.5); assert.ok(!('Iz' in c)); assert.ok(!('cableCatalogId' in c)); assert.equal(c.cable, 'NYY 4x2,5'); assert.ok(!(c.Spe > 2.5));
  assert.match(r.message, /Iz′.*1 \(100 A\)/);
  H.modelDoc.undo(); assert.deepEqual(c, once);
  H.modelDoc.redo(); assert.equal(c.S, 2.5); assert.ok(!('Iz' in c));
});

test('kablo adı değişince kesit ve malzeme addan alınır; ikisi birlikte yazılırsa kesit sütunu geçerlidir', () => {
  const a = devre({}), b = devre({ no: '2' }), d = devre({ no: '3', Iz: 90 }), H = setup([pano(a, b, d)]), src = buildSource('circuits', {});
  applyChanges(src, duzenle(src, ['0|0', 'cable', 'NAYY 4x25'], ['0|1', 'cable', 'NYY 3x4'], ['0|1', 'S', 6], ['0|2', 'mat', 'Al']), H);
  assert.deepEqual([a.S, a.mat, a.cable], [25, 'Al', 'NAYY 4x25']);
  assert.deepEqual([b.S, b.cable], [6, 'NYY 3x6']);
  assert.deepEqual([d.mat, 'Iz' in d], ['Al', false], 'bakır kablonun Iz′ değeri alüminyuma taşınmaz');
});

test('faz ve KAK düzenlemesi pano penceresiyle aynı alanları tamamlar', () => {
  const c = devre({ Iz: 80 }), H = setup([pano(c)]), src = buildSource('circuits', {});
  applyChanges(src, duzenle(src, ['0|0', 'phase', '3F'], ['0|0', 'rcd', true]), H);
  assert.equal(c.cable, 'NYM 5x16'); assert.ok(!('Iz' in c)); assert.deepEqual([c.rcdIdn, c.rcdType], [30, 'A']);
});

test('hesap sütunları bekleyen düzenlemeye göredir; geri alınca eski değer döner, proje değişmez', async () => {
  const c = devre({ S: 16, In: 63 }), H = setup([pano(c)]), once = structuredClone(c), k = await pencere(H, { kind: 'circuits', params: {} });
  const m = k.model(), v = (key) => m.rowValue(m.rows[0], m.columns[m.colIndex(key)]), I0 = v('calc:I'); assert.ok(I0 > 8 && I0 < 9, '2 kW / 230 V = 8,7 A');
  assert.equal(v('calc:okIz'), 'uygun');
  m.applyBatch([{ key: '0|0', colKey: 'S', value: 1.5 }, { key: '0|0', colKey: 'P', value: 4 }]);
  assert.equal(v('calc:okIz'), 'YETERSİZ', '1,5 mm² 63 A sigortada uygun kalamaz'); assert.ok(Math.abs(v('calc:I') - 2 * I0) < 1e-6);
  m.undo(); assert.equal(v('calc:okIz'), 'uygun'); assert.equal(v('calc:I'), I0); assert.deepEqual(c, once);
});

test('hesap sütununa bakan formül bekleyen değişiklikle yeniden hesaplanır; yakınsamayan döngüde "uygun" yazmaz', () => {
  setup([pano(devre({}), devre({ no: '2' }))]);
  const src = buildSource('circuits', {}), m = modelOf(src); attachFormulas(m, src, { formulas: {} });
  const v = (i, key) => m.rowValue(m.rows[i], m.columns[m.colIndex(key)]);
  m.applyBatch([{ key: '0|1', colKey: 'L', text: '=[P1/1.Ib]*10' }]); const L0 = v(1, 'L'); assert.ok(L0 > 80);
  m.applyBatch([{ key: '0|0', colKey: 'P', value: 4 }]); assert.ok(Math.abs(v(1, 'L') - 2 * L0) < 1e-6);
  m.undo(); assert.ok(Math.abs(v(1, 'L') - L0) < 1e-6);
  m.applyBatch([{ key: '0|0', colKey: 'P', text: '=[Ib]*3' }]); assert.equal(v(0, 'calc:okIz'), 'kontrol edilemedi');
});

const C = (r, o = {}) => ({ type: 'CIRCLE', layer: '0', center: { x: r, y: 0, z: 0 }, radius: r, ...o });
const ciz = (H, ...ents) => { const ids = H.doc.addEntities('x', ents); return { ids, uid: ids.map((i) => H.doc.items.get(i).e.uid), e: (k) => H.doc.items.get(ids[k]).e }; };
const blok = (name, handle, LABEL) => ({ type: 'INSERT', layer: '0', name, handle, insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: [{ type: 'ATTRIB', layer: '0', tag: 'LABEL', text: LABEL, startPoint: { x: 0, y: 0, z: 0 }, textHeight: 2.5 }] });
const kilitle = (doc, ad) => { doc.layers.set(ad, { ...(doc.layers.get(ad) || { name: ad }), locked: true }); };

test('XLSX: uygulanmamış yük, kendi akımı ve denetimiyle yazılır; kablo adı kesitle birlikte', async () => {
  const c = devre({ S: 16, In: 63 }), H = setup([pano(c)]), k = await pencere(H, { kind: 'circuits', params: {} }); let out;
  H.saveBlob = async (n, b) => { out = new Uint8Array(await b.arrayBuffer()); };
  k.model().applyBatch([{ key: '0|0', colKey: 'S', value: 1.5 }, { key: '0|0', colKey: 'P', value: 10 }]);
  k.dugme(/^XLSX/).fire('click'); for (let i = 0; i < 20 && !out; i++) await settle();
  const [head, row] = readTable('a.xlsx', out).sheets[0].rows, v = (h) => row[head.indexOf(h)];
  assert.equal(v('P [kW]'), 10); assert.equal(v('S [mm²]'), 1.5); assert.equal(v('Kablo'), 'NYM 3x1,5'); assert.equal(v('Iz denetimi'), 'YETERSİZ');
  assert.ok(Math.abs(v('Ib [A]') - 10000 / 230) < 0.01, '10 kW / 230 V = 43,48 A'); assert.equal(c.P, 2);
});

test('listeden seçilen blok adı kalıp sayılmaz', () => {
  const H = setup(); ciz(H, blok('PUMP#1', 'A1', 'a'), blok('PUMP21', 'A2', 'b'));
  assert.deepEqual(attributeSource(H.doc, { block: 'PUMP#1' }).rows.map((r) => r.e.name), ['PUMP#1']);
  assert.equal(attributeSource(H.doc, { block: 'PUMP*' }).rows.length, 2);
});

test('ATTIN: eşleşmeyen UID başka nesneye yönelmez; UID saklamayan dosyada tutamaç blok adıyla doğrulanır', () => {
  const H = setup(), { uid } = ciz(H, blok('PUMP', 'A1', 'p'), blok('VALVE', 'A2', 'v'), blok('PUMP', 'A3', 'q')), src = attributeSource(H.doc), head = ['HANDLE', 'BLOCKNAME', 'UID', 'LABEL'];
  let d = diffTable(src, [head, ['A2', 'PUMP', uid[0] + 'stale', 'NEW']]); assert.equal(d.edits.length, 0); assert.equal(d.errors.length, 1); assert.match(d.errors[0].message, /VALVE/);
  d = diffTable(src, [head, ['A1', 'PUMP', uid[0], 'p'], ['A3', 'PUMP', 'yok', 'NEW']]); assert.equal(d.edits.length, 0); assert.equal(d.unknownKeys.length, 1, 'tablodaki öbür UID bu çizimin: bu satır silinmiş nesnedir');
  d = diffTable(src, [head, ['A1', 'PUMP', 'eski1', 'NEW'], ['A2', 'VALVE', 'eski2', 'v']]); assert.deepEqual(d.edits.map((x) => [x.key, x.value]), [[uid[0], 'NEW']], 'yeniden açılan DXF');
  d = diffTable(src, [['HANDLE', 'LABEL'], ['A2', 'NEW']]); assert.equal(d.edits[0].key, uid[1]);
});

test('yalnız seçili nesneler gösterilirken formülün F2 başvurusu aynı satırda kalır; seçilmeyen nesne değişmez', async () => {
  const H = setup(), z = ciz(H, C(2), C(5), C(3)); Object.assign(state(), { formulas: {}, calc: {}, layout: {}, profiles: {} });
  H.editor.sel = new Set([z.ids[1], z.ids[2]]);
  const k = await pencere(H, { kind: 'entities', params: { type: 'CIRCLE' } }), m = k.model(), F = String.fromCharCode(65 + m.colIndex('qp:r'));
  m.applyBatch([{ key: z.uid[2], colKey: 'qp:r', text: `=${F}2*2` }]); k.dugme(/^Uygula/).onclick(); assert.equal(z.e(2).radius, 4);
  openDataGrid({ kind: 'entities', params: { type: 'CIRCLE' }, onlySel: true }); await settle();
  const m2 = H.open.querySelector('.vgrid').vgrid.model; assert.equal(m2.rows.length, 2); assert.equal(m2.editCount, 0);
  m2.applyBatch([{ key: z.uid[1], colKey: 'color', value: 3 }]);
  H.open.querySelectorAll('button').find((b) => /^Uygula/.test(b.textContent)).onclick();
  assert.deepEqual([z.e(0).radius, z.e(1).radius, z.e(2).radius, z.e(1).colorIndex], [2, 5, 4, 3]);
});

test('tek pano gösterilirken Uygula öbür panonun formüllerini silmez, satır numarası kaymaz', async () => {
  const a = devre({}), b = devre({ L: 7 }), H = setup([pano(a), { ...pano(b), name: 'P2' }]);
  const k = await pencere(H, { kind: 'circuits', params: {} }); k.model().applyBatch([{ key: '0|0', colKey: 'L', text: '=2+3' }, { key: '1|0', colKey: 'L', text: '=J2*2' }]);
  assert.equal(k.model().columns[9].key, 'L'); k.dugme(/^Uygula/).onclick(); assert.deepEqual([a.L, b.L], [5, 10]);
  openDataGrid({ kind: 'circuits', params: { panels: ['P2'] } }); await settle();
  const m = H.open.querySelector('.vgrid').vgrid.model; assert.equal(m.rows.length, 1); assert.equal(m.editCount, 0);
  m.applyBatch([{ key: '1|0', colKey: 'desc', value: 'x' }]); H.open.querySelectorAll('button').find((x) => /^Uygula/.test(x.textContent)).onclick();
  assert.deepEqual(state().formulas.circuits, { '0|0': { L: '=2+3' }, '1|0': { L: '=J2*2' } }); assert.equal(b.L, 10);
});

test('kilitli katmandaki nesne salt okunurdur; sonradan kilitlenen de yazılmaz; içe aktarma bildirir', () => {
  const H = setup(), z = ciz(H, C(5), blok('P', 'A1', 'a')), src = buildSource('entities', { type: 'CIRCLE' }), m = duzenle(src, [z.uid[0], 'qp:r', 10]);
  kilitle(H.doc, '0');
  const r = applyChanges(src, m, H); assert.equal(r.ok, false); assert.match(r.message, /kilitli/); assert.equal(z.e(0).radius, 5);
  assert.equal(duzenle(buildSource('entities', { type: 'CIRCLE' }), [z.uid[0], 'qp:r', 10]).editCount, 0);
  const d = diffTable(attributeSource(H.doc), [['UID', 'LABEL'], [z.uid[1], 'NEW']]); assert.equal(d.edits.length, 0); assert.match(d.errors[0].message, /kilitli/);
  assert.equal(diffTable(attributeSource(H.doc), [['UID', 'LABEL'], [z.uid[1], 'a']]).errors.length, 0, 'değişmeyen satır hata değildir');
  const F = modelOf(buildSource('entities', { type: 'CIRCLE' })); attachFormulas(F, src, { formulas: { [z.uid[0]]: { 'qp:r': '=4*4' } } }); assert.equal(F.editCount, 0, 'kayıtlı formül kilitli nesneye yazmaz');
});

test('geri alma formülü de geri alır, yinele geri getirir', async () => {
  const c = devre({ P: 0.8 }), H = setup([pano(c)]), k = await pencere(H, { kind: 'circuits', params: {} });
  k.model().applyBatch([{ key: '0|0', colKey: 'P', text: '=2+3' }]); k.dugme(/^Uygula/).onclick(); assert.equal(c.P, 5); assert.equal(H.modelDoc.undoStack.length, 1);
  H.modelDoc.undo(); assert.equal(c.P, 0.8); assert.equal(state().formulas.circuits, undefined);
  H.modelDoc.redo(); assert.equal(c.P, 5); assert.deepEqual(state().formulas.circuits, { '0|0': { P: '=2+3' } });
  k.model().applyBatch([{ key: '0|0', colKey: 'P', text: '=5' }]); k.dugme(/^Uygula/).onclick(); assert.equal(H.modelDoc.undoStack.length, 2, 'değeri değiştirmeyen formül de bir adımdır');
  H.modelDoc.undo(); assert.deepEqual(state().formulas.circuits, { '0|0': { P: '=2+3' } });
});

test('XLSX: sonucu saklanmamış formül hücresi özniteliği silmez, hata olarak bildirilir', () => {
  const H = setup(), { uid } = ciz(H, blok('P', 'A1', 'Pump 1')), al = (v) => diffTable(attributeSource(H.doc), readTable('a.xlsx', writeXlsx([{ name: 'V', rows: [['UID', 'LABEL'], [uid[0], v]] }])).sheets[0].rows);
  const d = al({ f: '"X"' }); assert.equal(d.edits.length, 0); assert.equal(d.errors.length, 1);
  assert.equal(al({ f: '"X"', v: 'X' }).edits[0].value, 'X'); assert.equal(al({ f: '""', v: '' }).edits[0].value, '', 'saklanmış boş sonuç geçerlidir');
});

test('geçersiz yapıştırma kayıtlı formülü silmez', () => {
  setup([pano(devre({}))]); const src = buildSource('circuits', {}), m = modelOf(src), L = attachFormulas(m, src, { formulas: { '0|0': { P: '=2+3' } } });
  m.select(0, m.colIndex('P')); const r = m.paste('-1'); assert.equal(r.applied, 0); assert.equal(r.errors.length, 1); assert.equal(L.dirty, false); assert.deepEqual(L.serialize(), { '0|0': { P: '=2+3' } });
  m.paste('3'); assert.deepEqual(L.serialize(), {}); m.undo(); assert.deepEqual(L.serialize(), { '0|0': { P: '=2+3' } });
});

test('yarıçaptan sonra yazılan çap geçerlidir; bağlı alanlar ve formüller güncel değeri gösterir', () => {
  const H = setup(), z = ciz(H, C(4)), src = buildSource('entities', { type: 'CIRCLE' }), m = modelOf(src), L = attachFormulas(m, src, { formulas: {} }), v = (k) => m.value(0, m.colIndex('qp:' + k)), yaz = (k, o) => m.applyBatch([{ key: z.uid[0], colKey: 'qp:' + k, ...o }]);
  yaz('r', { value: 5 }); assert.equal(v('d'), 10); assert.ok(Math.abs(v('a') - Math.PI * 25) < 1e-9);
  yaz('d', { value: 8 }); assert.equal(v('r'), 4); assert.equal(m.editCount, 0); m.undo(); assert.equal(v('d'), 10);
  yaz('d', { text: '=6*2' }); assert.equal(v('r'), 6); yaz('r', { value: 7 }); assert.equal(v('d'), 14); assert.deepEqual(L.serialize(), {});
  m.undo(); assert.equal(v('d'), 12); assert.equal(v('r'), 6); m.redo();
  assert.equal(applyChanges(src, m, H).ok, true); assert.equal(z.e(0).radius, 7);
});

test('çok satırlı hücre metin alanında açılır; değişmeden kapanan hücre yazılmaz', async () => {
  const H = setup(), z = ciz(H, { type: 'MTEXT', layer: '0', insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 2.5, text: 'A\\PB' }, C(1.23456789012345));
  let k = await pencere(H, { kind: 'entities', params: { type: 'MTEXT' } }), g = k.f.querySelector('.vgrid').vgrid;
  g.model.select(0, g.model.colIndex('qp:text')); g.openEditor(); const el = k.f.querySelector('.vg-edit');
  assert.equal(el.tagName, 'TEXTAREA'); assert.equal(el.value, 'A\nB'); el.fire('keydown', { key: 'Enter' }); assert.equal(g.model.editCount, 0);
  k = await pencere(H, { kind: 'entities', params: { type: 'CIRCLE' } }); g = k.f.querySelector('.vgrid').vgrid;
  g.model.select(0, g.model.colIndex('qp:r')); g.openEditor(); k.f.querySelector('.vg-edit').fire('keydown', { key: 'Enter' }); assert.equal(g.model.editCount, 0, 'gösterim yuvarlaması değere yazılmaz'); void z;
});
