// VERITABLO: pano devresi düzenlemesi bağlı alanları günceller, hesap sütunları bekleyen değere göredir, satır eşleme ve geri alma
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, settle } from './_diyalog.js';
import { GridModel } from '../src/ui/grid.js';
import { buildSource, applyChanges, openDataGrid, attachFormulas, state } from '../src/ext/datagrid.js';

const devre = (o) => ({ no: '1', desc: 'Priz', kind: 'priz', phase: 'L1', P: 2, cos: 1, L: 10, S: 16, cable: 'NYM 3x16', curve: 'B', In: 63, method: 'C', ...o });
const pano = (...circuits) => ({ name: 'P1', system: 'TN-S', Ze: 0.3, circuits });
const modelOf = (src) => new GridModel({ columns: src.columns, rows: src.rows });
const duzenle = (src, ...items) => { const m = modelOf(src); m.applyBatch(items.map(([key, colKey, value]) => ({ key, colKey, value }))); return m; };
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
  const m = k.model(), v = (key) => m.rowValue(m.rows[0], m.columns[m.colIndex(key)]), I0 = v('calc:I');
  assert.equal(v('calc:okIz'), 'uygun');
  m.applyBatch([{ key: '0|0', colKey: 'S', value: 1.5 }, { key: '0|0', colKey: 'P', value: 4 }]);
  assert.equal(v('calc:okIz'), 'YETERSİZ', '1,5 mm² 63 A sigortada uygun kalamaz'); assert.ok(Math.abs(v('calc:I') - 2 * I0) < 1e-6);
  m.undo(); assert.equal(v('calc:okIz'), 'uygun'); assert.equal(v('calc:I'), I0); assert.deepEqual(c, once);
});

test('hesap sütununa bakan formül bekleyen değişiklikle yeniden hesaplanır; yakınsamayan döngüde "uygun" yazmaz', () => {
  setup([pano(devre({}), devre({ no: '2' }))]);
  const src = buildSource('circuits', {}), m = modelOf(src); attachFormulas(m, src, { formulas: {} });
  const v = (i, key) => m.rowValue(m.rows[i], m.columns[m.colIndex(key)]);
  m.applyBatch([{ key: '0|1', colKey: 'L', text: '=[P1/1.Ib]*10' }]); const L0 = v(1, 'L');
  m.applyBatch([{ key: '0|0', colKey: 'P', value: 4 }]); assert.ok(Math.abs(v(1, 'L') - 2 * L0) < 1e-6);
  m.undo(); assert.ok(Math.abs(v(1, 'L') - L0) < 1e-6);
  m.applyBatch([{ key: '0|0', colKey: 'P', text: '=[Ib]*3' }]); assert.equal(v(0, 'calc:okIz'), 'kontrol edilemedi');
});
