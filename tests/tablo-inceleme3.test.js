// r5/tablo üçüncü inceleme — iş akışı gerileme testleri: sütun başlığından seçim birleşik başlığı aşmaz, TABLE geçerli stili ve
// stilin yazı yüksekliğini kullanır, stil ölçüsü değişince tablo yeni ölçüyü alır, Σ dolu hücrenin üstüne yazmaz, büyük tabloda kopyala / birleştir hızlıdır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, makeHost, h, El } from './_dom.js';
const { body } = installDom();
El.prototype.setSelectionRange = () => {};
const fire0 = El.prototype.fire; // sahte DOM on… özelliklerini çağırmaz
El.prototype.fire = function (ty, o) { const r = fire0.call(this, ty, o); this['on' + ty]?.(r); return r; };
const { setHost, registry: EXT } = await import('../src/ext-api.js');
const { editTable, pasteTable, buildTable, styleTextHeight } = await import('../src/ext/table.js');
const { CadDocument } = await import('../src/document.js');
const { createDialogs } = await import('../src/ui/dialogs.js');
const { applyTableStyles } = await import('../src/table/hooks.js');
const { cellAt, cellPlain, nRows, newTable, setText, styleTable, defaultTableStyle, lineParts, mergeCells, copyCells, covered } = await import('../src/table/model.js');
const { tableInsert } = await import('../src/table/geom.js');

const dlg = new El('dialog'); body.append(dlg);
dlg.showModal = () => { dlg.open = true; }; dlg.close = () => { dlg.open = false; dlg.onclose?.(); };
const D = createDialogs(h, () => dlg), tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
function env() {
  const doc = new CadDocument(), ed = { doc, sel: new Set(), cursor: [0, 0], tol: () => 1, selectionChanged() {}, newEntityProps: () => ({ layer: '0' }), defaultTextHeight: () => 2.5, finishTool() { ed.tool = null; }, run(n) { ed.tool = EXT.tools[n]?.(ed) || null; } };
  const H = makeHost(doc, ed, {}); ed.app = H.app; H.app.textHeight = 2.5;
  Object.assign(H, { openDlg: D.openDlg, renderer: { request() {}, requestOverlay() {} } }); setHost(H);
  return { doc, ed, H };
}
const add = (doc, T) => doc.addEntities('t', [tableInsert(doc, T, [0, 0])])[0];
const ref = () => dlg.querySelector('.ref').textContent, btn = (s) => [...dlg.querySelectorAll('button')].find((b) => b.textContent === s);
const pick = (title, v) => { const s = [...dlg.querySelectorAll('select')].find((x) => x.title === title); s.value = v; s.fire('change'); };
const num = (title, v) => { const s = [...dlg.querySelectorAll('input')].find((x) => x.title === title); s.value = v; s.fire('change'); };
const head = (s, o) => [...dlg.querySelectorAll('th')].find((x) => x.textContent === s).fire('click', o);
const td = (r, c) => [...dlg.querySelectorAll('td')].find((x) => x.dataset.r === String(r) && x.dataset.c === String(c));
const heights = (doc) => [...doc.items.values()].map((it) => doc.blocks.get(it.e.name).entities.filter((x) => x.type === 'MTEXT').map((x) => x.textHeight));

test('sütun başlığından seçim: birleşik başlık bütün tabloyu seçtirmez; hizalama, genişlik ve silme yalnız o sütunda', async () => {
  const { doc, H } = env(), T0 = newTable({ rows: 6, cols: 4 }); setText(T0, 0, 0, 'BAŞLIK'); setText(T0, 3, 0, 'ARA'); mergeCells(T0, { r1: 3, c1: 0, r2: 3, c2: 3 });
  const id = add(doc, T0), p = editTable(H, id); await tick();
  head('B'); assert.equal(ref(), 'B2:B6'); pick('Hizalama', '6'); num('Sütun genişliği', '50');
  head('D', { shiftKey: true }); assert.equal(ref(), 'B2:D6');
  head('C'); pick('Sütun', 'd'); head('3'); assert.equal(ref(), 'A3:C3');
  btn('Tamam').click(); assert.equal(await p, true);
  const T = doc.items.get(id).e._tbl;
  assert.deepEqual(T.cols, [63.5, 50, 63.5]); assert.deepEqual(T.cells.map((r) => r.map((x) => x?.al ?? 0)), [[0, 0, 0], [0, 6, 0], [0, 6, 0], [0, 0, 0], [0, 6, 0], [0, 6, 0]]);
  assert.deepEqual([cellAt(T, 0, 0).ms, cellAt(T, 3, 0).ms, cellPlain(cellAt(T, 3, 0))], [[1, 3], [1, 3], 'ARA']);
});

test('sütun seçiliyken tek hücre yapıştırma: sütunu aşan birleşik satırın metni kalır', async () => {
  const { doc, H } = env(), T0 = newTable({ rows: 6, cols: 3 }); setText(T0, 0, 0, 'BAŞLIK'); setText(T0, 3, 0, 'ARA'); setText(T0, 1, 1, 'Y'); mergeCells(T0, { r1: 3, c1: 0, r2: 3, c2: 2 });
  const id = add(doc, T0), p = editTable(H, id, [1, -14]), sink = () => dlg.querySelector('.sink'); await tick();
  const paste = (s) => sink().fire('paste', { clipboardData: { getData: () => s } });
  head('A'); paste('X');
  td(1, 1).fire('pointerdown', { button: 0 }); assert.equal(ref(), 'B2'); let s = ''; sink().fire('copy', { clipboardData: { setData: (_, v) => { s = v; } } }); assert.equal(s, 'Y');
  head('C'); paste(s);
  btn('Tamam').click(); assert.equal(await p, true);
  const T = doc.items.get(id).e._tbl;
  assert.deepEqual(T.cells.map((r, i) => [0, 1, 2].map((c) => cellPlain(cellAt(T, i, c)))), [['BAŞLIK', '', ''], ['X', 'Y', 'Y'], ['X', '', 'Y'], ['ARA', '', ''], ['X', '', 'Y'], ['X', '', 'Y']]);
});

test('başlıktan seçim parçaları: aşan birleşim dışarıda, içerideki kalır', () => {
  const T = newTable({ rows: 5, cols: 3, nt: 1, nh: 1 }); mergeCells(T, { r1: 1, c1: 0, r2: 1, c2: 2 }); mergeCells(T, { r1: 3, c1: 1, r2: 4, c2: 1 });
  assert.deepEqual(lineParts(T, { r1: 0, r2: 4, c1: 1, c2: 1 }, 'c'), [{ r1: 0, r2: 0, c1: 1, c2: 1 }, { r1: 2, r2: 4, c1: 1, c2: 1 }]);
  assert.deepEqual(lineParts(T, { r1: 3, r2: 3, c1: 0, c2: 2 }, 'r'), [{ r1: 3, r2: 3, c1: 0, c2: 0 }, { r1: 3, r2: 3, c1: 2, c2: 2 }]);
  assert.deepEqual(lineParts(T, { r1: 0, r2: 4, c1: 0, c2: 2 }, 'c'), [{ r1: 0, r2: 4, c1: 0, c2: 2 }]);
});

test('TABLE: geçerli stil ve stilin yazı yüksekliği; el değmemiş Standard çizimin yazı yüksekliğiyle gelir', async () => {
  const { doc, ed, H } = env();
  const chosen = () => dlg.querySelector('select').querySelectorAll('option').find((o) => o.hasAttribute('selected') || o.selected === true)?.value, height = () => dlg.querySelector('input').value;
  H.app.tableDialog(); assert.equal(chosen(), 'Standard'); assert.equal(height(), '2.5'); btn('Yerleştir').click(); ed.tool.onPoint([0, 0]); await tick(10); btn('İptal').click(); await tick();
  const s = styleTable(doc); s.tbl.Pano = defaultTableStyle('Pano'); s.tbl.Pano.data.h = 3.5; s.cur = 'Pano';
  H.app.tableDialog(); assert.equal(chosen(), 'Pano', 'önceki tablonun stili değil, geçerli stil'); assert.equal(height(), '3.5');
  const q = dlg.querySelector('select'); q.value = 'Standard'; q.fire('change'); assert.equal(height(), '2.5'); btn('İptal').click();
  pasteTable(H, 'Ad\tGüç\nPompa\t5', [0, 0]); const e = [...doc.items.values()].at(-1).e; assert.equal(e._tbl.style, 'Pano'); assert.equal(e._tbl.k, undefined);
  s.tbl.Standard.data.h = 3; assert.equal(styleTextHeight(doc, 'Standard', 2.5), 3);
});

test('TABLESTYLE\'da yazı yüksekliği değişince tablo o yüksekliği alır; geri alınınca eski ölçeği döner; yalnız renk değişince ölçek kalır', () => {
  const { doc } = env(), T = buildTable(doc, { style: 'Standard', rows: 2, cols: 2, h: 2.5, colW: 30 }); setText(T, 2, 0, 'x'); add(doc, T);
  const next = (fn) => { const s = structuredClone(styleTable(doc)); fn(s.tbl.Standard); return s; };
  applyTableStyles(doc, next((s) => { s.data.c = 1; }), 'renk'); assert.deepEqual(heights(doc), [[2.5]]);
  applyTableStyles(doc, next((s) => { s.data.h = 3; }), 'boy'); assert.deepEqual(heights(doc), [[3]]);
  doc.undo(); assert.deepEqual(heights(doc), [[2.5]]); doc.redo(); assert.deepEqual(heights(doc), [[3]]);
});

test('Σ seçimin altındaki dolu hücrenin üstüne yazmaz', async () => {
  const { doc, H } = env(), T0 = newTable({ rows: 4, cols: 2, nt: 1, nh: 1 }); ['1', '2', 'not'].forEach((s, r) => setText(T0, r, 0, s));
  const id = add(doc, T0), p = editTable(H, id); await tick();
  td(0, 0).fire('pointerdown', { button: 0 }); td(1, 0).fire('pointerover', { buttons: 1 }); assert.equal(ref(), 'A1:A2'); pick('Formül ekle', 'SUM'); btn('Tamam').click(); await p;
  const T = doc.items.get(id).e._tbl; assert.equal(nRows(T), 4); assert.equal(cellPlain(cellAt(T, 2, 0)), 'not'); assert.equal(cellAt(T, 3, 0).f, '=SUM(A1:A2)'); assert.equal(cellPlain(cellAt(T, 3, 0)), '3');
});

test('5000 × 10 tabloda kopyala ve satır satır birleştir dondurmaz; var olan birleşimler korunur', () => {
  const T = newTable({ rows: 5000, cols: 10 }); for (let r = 1; r < 5000; r++) for (let c = 0; c < 10; c++) setText(T, r, c, String(r));
  let t = performance.now(); const k = copyCells(T, { r1: 0, c1: 0, r2: 4999, c2: 9 }); assert.equal(k.cells[4999][9].t, '4999'); assert.equal(k.cells[0][3], null);
  assert.ok(performance.now() - t < 4000, 'kopyala'); // eskiden 20 sn'nin üstü
  mergeCells(T, { r1: 10, c1: 1, r2: 11, c2: 1 }); t = performance.now(); assert.equal(mergeCells(T, { r1: 2, c1: 0, r2: 4999, c2: 1 }, 'row'), true); assert.ok(performance.now() - t < 4000, 'birleştir');
  assert.deepEqual([cellAt(T, 2, 0).ms, cellAt(T, 10, 0).ms, cellAt(T, 12, 0).ms], [[1, 2], [2, 2], [1, 2]]); assert.ok(covered(T, 11, 0));
});
