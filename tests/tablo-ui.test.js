// r5/tablo — düzenleyici, stil penceresi ve komutlar (sahte DOM; görünüm gerçek tarayıcıda denenmedi)
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, makeHost, h, El } from './_dom.js';
const { body } = installDom();
El.prototype.setSelectionRange = () => {}; El.prototype.setRangeText = () => {};
const fire0 = El.prototype.fire; // sahte DOM on… özelliklerini çağırmaz
El.prototype.fire = function (ty, o) { const r = fire0.call(this, ty, o); this['on' + ty]?.(r); return r; };
document.createElementNS = (_, t) => new El(t);
const { setHost, registry: EXT, getSysvar, setSysvar } = await import('../src/ext-api.js');
await import('../src/ext/table.js');
const { CadDocument } = await import('../src/document.js');
const { createDialogs } = await import('../src/ui/dialogs.js');
const { editTable, pasteTable, buildTable, tableLike } = await import('../src/ext/table.js');
const { cellAt, cellPlain, nRows, nCols, newTable, setText, styleTable } = await import('../src/table/model.js');
const { tableInsert } = await import('../src/table/geom.js');
const { editTextEntity } = await import('../src/ext/textedit.js');

const dlg = new El('dialog'); body.append(dlg);
dlg.showModal = () => { dlg.open = true; }; dlg.close = () => { dlg.open = false; dlg.onclose?.(); };
const D = createDialogs(h, () => dlg);
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
function env() {
  const doc = new CadDocument(), runs = [], saved = [];
  const ed = { doc, sel: new Set(), app: null, cursor: [0, 0], tol: () => 1, selectionChanged() {}, newEntityProps: () => ({ layer: '0' }), defaultTextHeight: () => 2.5, finishTool(m) { ed.tool = null; ed.done = m; },
    hitTest: (x, y, tol, f) => [...doc.items.values()].find((it) => f(it))?.id ?? null, run(n) { runs.push(n); const N = EXT.commands[n] || n; ed.tool = EXT.tools[N]?.(ed) || null; if (!ed.tool) return EXT.actions[N]?.(ed, ed.app); } };
  const H = makeHost(doc, ed, {}); ed.app = H.app;
  Object.assign(H, { openDlg: D.openDlg, saveBlob: (...a) => { saved.push(a); return true; }, renderer: { request() {}, requestOverlay() {} } });
  setHost(H);
  return { doc, ed, H, runs, saved };
}
const add = (doc, T) => doc.addEntities('t', [tableInsert(doc, T, [0, 0])])[0];
const sink = () => dlg.querySelector('.sink'), box = () => dlg.querySelector('.tbl-edit').querySelector('textarea');
const btn = (s) => [...dlg.querySelectorAll('button')].find((b) => b.textContent === s), sel = (title) => [...dlg.querySelectorAll('select')].find((s) => s.title === title);
const key = (k, o) => sink().fire('keydown', { key: k, ...o });
const type = (s) => { sink().value = s; sink().fire('input'); box().value = s; box().fire('keydown', { key: 'Enter' }); };
const choose = (title, v) => { const s = sel(title); assert.ok(s, title); s.value = v; s.fire('change'); };

test('düzenleyici: yaz, formül, satır ekle, birleştir, biçim, geri al; tek geri alma adımı', async () => {
  const { doc, H } = env(), id = add(doc, newTable({ rows: 4, cols: 3 }));
  const p = editTable(H, id, [1, -14]); await tick();
  assert.equal(dlg.querySelector('.ref').textContent, 'A2', 'tıklanan hücre açılır');
  type('Ad'); type('5'); type('7'); // Enter aşağı iner
  assert.equal(document.activeElement, sink(), 'odak ızgarada');
  choose('Satır', 'b');
  key('ArrowDown'); type('=SUM(A3:A4)');
  key('ArrowRight', {}); key('ArrowUp', { shiftKey: true }); choose('Hücreleri birleştir', 'all'); choose('Zemin rengi (ByBlock: zemin yok)', '3');
  btn('↶').click(); btn('↷').click();
  btn('Tamam').click();
  assert.equal(await p, true);
  const T = doc.items.get(id).e._tbl;
  assert.equal(nRows(T), 5); assert.equal(cellPlain(cellAt(T, 1, 0)), 'Ad');
  const f = T.cells.flat().find((x) => x?.f); assert.ok(f, 'formül'); assert.equal(cellPlain(f), '12');
  assert.ok(T.cells.flat().some((x) => x?.ms && x.ms[0] === 2), 'birleşik hücre'); assert.ok(T.cells.flat().some((x) => x?.bg === 3));
  doc.undo(); assert.equal(nRows(doc.items.get(id).e._tbl), 4); assert.equal(cellPlain(cellAt(doc.items.get(id).e._tbl, 1, 0)), '');
});

test('düzenleyici: yapıştırma tabloyu büyütür; Esc önce uyarır; değişmeyen tablo adım oluşturmaz', async () => {
  const { doc, H } = env(), id = add(doc, newTable({ rows: 3, cols: 2 }));
  let p = editTable(H, id, [1, -14]); await tick();
  sink().fire('paste', { clipboardData: { getData: () => 'a\tb\tc\r\nd\te\tf\r\ng\th\t"i\n2"\r\n' } });
  assert.equal(dlg.querySelector('.ref').textContent, 'A2:C4');
  const cp = {}; sink().fire('copy', { clipboardData: { setData: (k, v) => { cp[k] = v; } } });
  assert.equal(cp['text/plain'], 'a\tb\tc\r\nd\te\tf\r\ng\th\t"i\n2"');
  key('Escape'); assert.ok(dlg.open, 'ilk Esc kapatmaz'); btn('İptal').click();
  assert.equal(await p, false); assert.equal(nCols(doc.items.get(id).e._tbl), 2);
  p = editTable(H, id); await tick(); const before = doc.items.get(id).e; btn('Tamam').click(); assert.equal(await p, false); assert.equal(doc.items.get(id).e, before);
});

test('sekme satır sonunda alta geçer, son hücrede satır ekler', async () => {
  const { doc, H } = env(), id = add(doc, newTable({ rows: 3, cols: 2 })), p = editTable(H, id, [70, -25]); await tick();
  assert.equal(dlg.querySelector('.ref').textContent, 'B3'); key('Tab'); assert.equal(dlg.querySelector('.ref').textContent, 'A4');
  key('Tab', { shiftKey: true }); assert.equal(dlg.querySelector('.ref').textContent, 'B3'); btn('Tamam').click(); await p; assert.equal(nRows(doc.items.get(id).e._tbl), 4);
});

test('araç çubuğunda onaylanmamış sayı, başka hücreye tıklayınca eski seçime uygulanır', async () => {
  const { doc, H } = env(), id = add(doc, newTable({ rows: 3, cols: 2 }));
  const p = editTable(H, id, [1, -14]); await tick();
  const w = [...dlg.querySelectorAll('input')].find((i) => i.title === 'Sütun genişliği');
  w.addEventListener('blur', () => { if (w.isConnected) w.fire('change'); }); w.focus(); w.value = '100';
  const td = [...dlg.querySelectorAll('td')].find((x) => x.dataset.r === '1' && x.dataset.c === '1');
  w.blur(); td.fire('pointerdown', { button: 0 }); btn('Tamam').click(); await p;
  assert.deepEqual(doc.items.get(id).e._tbl.cols, [100, 63.5]);
});

test('Excel yapıştırma: yazı yüksekliği, başlık satırı, sütunlar içeriğe göre', () => {
  const { doc, ed, H } = env(); H.app.textHeight = 2.5;
  assert.ok(pasteTable(H, 'Ad\tGüç\r\nPompa istasyonu besleme kablosu\t5,5\r\n', [10, 20]));
  const e = [...doc.items.values()][0].e, T = e._tbl;
  assert.deepEqual([e.insertionPoint.x, e.insertionPoint.y], [10, 20]); assert.equal(T.nt, 1); assert.ok(T.cols[0] > T.cols[1] * 2);
  assert.ok(doc.blocks.get(e.name).entities.some((x) => x.type === 'MTEXT' && Math.abs(x.textHeight - 2.5) < 1e-9)); assert.ok(tableLike(doc, e));
  pasteTable(H, 'a\tb'); assert.ok(ed.tool, 'nokta yoksa yerleştirme aracı'); ed.tool.onPoint([5, 5]); assert.equal(doc.items.size, 2);
  assert.equal(nRows(buildTable(doc, { style: 'Standard', rows: 4, cols: 2, h: 5, colW: 50 })), 6);
});

test('TABLE penceresi → yerleştir → düzenleyici; TABLEEXPORT CSV; kilitli katman', async () => {
  const { doc, ed, H, saved } = env();
  const p = H.app.tableDialog(); btn('Yerleştir').click(); await p; assert.ok(ed.tool);
  ed.tool.onPoint([0, 0]); await tick(10); assert.ok(dlg.open, 'boş tablo düzenlemeye açılır'); type('Pano'); btn('Tamam').click(); await tick();
  const id = [...doc.items.keys()][0]; assert.equal(cellPlain(cellAt(doc.items.get(id).e._tbl, 0, 0)), 'Pano');
  ed.sel = new Set([id]); ed.run('TABLEEXPORT'); await tick(10);
  assert.equal(saved.length, 1); assert.match(saved[0][1], /^\ufeffPano/);
  doc.isLocked = () => true; assert.equal(await editTable(H, id), false);
});

test('çift tık tabloyu, tanınmayan tabloyu ise metin listesini açar; eski TABLO bloğu çevrilir', async () => {
  const { doc, ed, H } = env(), T = newTable({ rows: 3, cols: 2 }); setText(T, 1, 0, 'x');
  const e = tableInsert(doc, T, [0, 0]); delete e._tbl; const [id] = doc.addEntities('t', [e]);
  const p = editTextEntity(H, id); await tick(); assert.ok(sink(), 'hücre düzenleyicisi'); btn('İptal').click(); assert.equal(await p, false); assert.ok(!doc.items.get(id).e._tbl);
  ed.sel = new Set([id]); ed.run('TABLOCEVIR'); assert.equal(cellPlain(cellAt(doc.items.get(id).e._tbl, 1, 0)), 'x');
});

test('TABLESTYLE: yeni stil, yazı yüksekliği, yeniden adlandırma, geçerli stil ve CTABLESTYLE', async () => {
  const { doc, ed } = env(); add(doc, newTable({ rows: 3, cols: 2 }));
  const p = ed.run('TABLESTYLE'); await tick(); const list = dlg.querySelector('.list'), name = list.querySelector('input');
  name.value = 'Pano'; btn('Yeni').click(); assert.ok(dlg.querySelector('svg'), 'önizleme'); btn('Geçerli yap').click();
  list.querySelector('select').value = 'Standard'; list.querySelector('select').fire('change'); btn('Sil').click(); assert.match(dlg.querySelector('.tbl-msg').textContent, /kullanılıyor/);
  name.value = 'Genel'; btn('Yeniden adlandır').click(); btn('Tamam').click(); await p;
  assert.deepEqual(Object.keys(styleTable(doc).tbl).sort(), ['Genel', 'Pano']); assert.equal([...doc.items.values()][0].e._tbl.style, 'Genel');
  assert.equal(getSysvar('CTABLESTYLE'), 'Pano'); setSysvar('CTABLESTYLE', 'genel'); assert.equal(styleTable(doc).cur, 'Genel'); assert.throws(() => setSysvar('CTABLESTYLE', 'yok'));
  doc.undo(); assert.deepEqual(Object.keys(styleTable(doc).tbl), ['Standard']);
});

test('tutamaç: döndürülmüş tabloda sütun ve satır çizgisi; tek geri alma, önizleme bloğu kalmaz', async () => {
  const { entityGrips, stretchByGrips, gripOptions, applyGripOption } = await import('../src/grips.js');
  const { doc } = env(), e0 = tableInsert(doc, newTable({ rows: 3, cols: 3, colW: 30 }), [100, 50]); e0.rotation = Math.PI / 2;
  const [id] = doc.addEntities('t', [e0]), e = doc.items.get(id).e, G = entityGrips(e, { doc, id });
  assert.deepEqual(G.map((g) => g.k), ['move', 'tc1', 'tc2', 'tc3', 'tr1', 'tr2', 'tr3']);
  const g = G[1]; assert.ok(Math.abs(g.x - 100) < 1e-9 && Math.abs(g.y - 80) < 1e-9, 'sütun çizgisi dünya koordinatında');
  const a = structuredClone(e); assert.equal(stretchByGrips(a, [{ ...g, id }], 0, 5), true);
  doc.commit('Esnet', [{ id, before: e, after: a }]);
  const n = doc.items.get(id).e; assert.deepEqual(n._tbl.cols, [35, 25, 30]); assert.ok(!doc.blocks.has('*U99999999')); assert.notEqual(n.name, e.name); assert.ok(doc.blocks.has(n.name));
  const b = structuredClone(n); assert.equal(gripOptions(b, 'tr2')[1].id, 'wide'); const r = entityGrips(b, { doc, id }).find((x) => x.k === 'tr2');
  assert.equal(applyGripOption(b, 'tr2', 'wide', [r.x + 4, r.y]), true); assert.ok(Math.abs(b._tbl.rows[1] - n._tbl.rows[1] - 4) < 1e-9);
  doc.undo(); assert.deepEqual(doc.items.get(id).e._tbl.cols, [30, 30, 30]);
  assert.equal(entityGrips({ type: 'INSERT', name: 'x', insertionPoint: { x: 0, y: 0 } }, { doc }).some((x) => x.k.startsWith('t')), false);
});

test('düzenleyicide kopyala / yapıştır formülü taşır; dışarıdan gelen metin değer olarak girer', async () => {
  const { doc, H } = env(), T0 = newTable({ rows: 4, cols: 2, nt: 1, nh: 1 }); setText(T0, 0, 0, '2'); setText(T0, 1, 0, '3'); setText(T0, 0, 1, '=A1*2');
  const id = add(doc, T0), p = editTable(H, id, [70, -1]); await tick();
  assert.equal(dlg.querySelector('.ref').textContent, 'B1');
  let s; sink().fire('copy', { clipboardData: { setData: (_, v) => { s = v; } } }); assert.equal(s, '4');
  key('ArrowDown'); sink().fire('paste', { clipboardData: { getData: () => s } });
  key('ArrowDown'); sink().fire('paste', { clipboardData: { getData: () => '99' } });
  btn('Tamam').click(); assert.equal(await p, true);
  const T = doc.items.get(id).e._tbl; assert.equal(cellAt(T, 1, 1).f, '=A2*2'); assert.equal(cellPlain(cellAt(T, 1, 1)), '6'); assert.equal(cellAt(T, 2, 1).f, undefined); assert.equal(cellPlain(cellAt(T, 2, 1)), '99');
});

test('düzenleyicide kopyalanan aralığın sondaki boş satırı da yapışır (hedefi boşaltır)', async () => {
  const { doc, H } = env(), T = newTable({ rows: 4, cols: 2, nt: 1, nh: 1 }); setText(T, 0, 0, 'a'); setText(T, 2, 1, 'x'); setText(T, 3, 1, 'eski');
  const id = add(doc, T), p = editTable(H, id); await tick();
  let s = ''; const cb = { setData: (_, v) => { s = v; }, getData: () => s };
  key('ArrowDown', { shiftKey: true }); sink().fire('copy', { clipboardData: cb });
  key('ArrowUp'); key('ArrowRight'); key('ArrowDown'); key('ArrowDown'); sink().fire('paste', { clipboardData: cb });
  btn('Tamam').click(); assert.equal(await p, true);
  const R = doc.items.get(id).e._tbl; assert.equal(cellPlain(cellAt(R, 2, 1)), 'a'); assert.equal(cellPlain(cellAt(R, 3, 1)), '');
});
