// Tablo düzenleyici: toplamlar kilitli hücrede kaybolmaz, kesilen kilitli hücre iki kez sayılmaz (sahte DOM). Beklenen toplamlar elden.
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

const clipb = () => { const d = {}; return { d, clipboardData: { setData: (k, v) => { d[k] = v; }, getData: (k) => d[k] || '' } }; };
const msgOf = () => dlg.querySelector('.tbl-msg').textContent;
/** A2:A5 = v…, kilitli satırlar lk */
async function open(rows, cols, fill) {
  const { doc, H } = env(), T = newTable({ rows, cols }); fill(T);
  const id = add(doc, T), p = editTable(H, id, [1, -14]); await tick();
  assert.equal(dlg.querySelector('.ref').textContent, 'A2');
  return { save: async () => { btn('Tamam').click(); await p; return doc.items.get(id).e._tbl; } };
}
const plain = (T) => T.rows.map((_, r) => T.cols.map((__, c) => cellPlain(cellAt(T, r, c))));

test('Σ: altındaki kilitli boş hücre atlanır, toplam ilk serbest satıra yazılır', async () => {
  const x = await open(5, 2, (T) => { for (const [r, a, b] of [[1, '10', '1'], [2, '20', '2']]) { setText(T, r, 0, a); setText(T, r, 1, b); } T.cells[3][1] = { lk: 1 }; });
  key('ArrowDown', { shiftKey: true }); key('ArrowRight', { shiftKey: true }); assert.equal(dlg.querySelector('.ref').textContent, 'A2:B3');
  choose('Formül ekle', 'SUM');
  const T = await x.save(), P = plain(T);
  assert.deepEqual(P[3], ['', '']); assert.deepEqual(P[4], ['30', '3']); // 10+20, 1+2: iki sütunun toplamı aynı satırda
});

test('kilitli hücre kesilemez: pano ve tablo değişmez, toplam iki katına çıkmaz', async () => {
  const x = await open(5, 1, (T) => { setText(T, 1, 0, '10'); T.cells[1][0].lk = 1; setText(T, 4, 0, '=SUM(A2:A4)'); });
  const c = clipb(); sink().fire('cut', c); assert.deepEqual(c.d, {}); assert.match(msgOf(), /kilitli/);
  key('ArrowDown'); sink().fire('paste', c);
  assert.deepEqual(plain(await x.save()).slice(1).map((r) => r[0]), ['10', '', '', '10']);
});

test('kilitsiz hücre kesilip yapıştırılınca toplam aynı kalır; boş kilitli hücre kesmeyi engellemez', async () => {
  const x = await open(6, 1, (T) => { setText(T, 1, 0, '10'); T.cells[2][0] = { lk: 1 }; setText(T, 5, 0, '=SUM(A2:A5)'); });
  key('ArrowDown', { shiftKey: true }); const c = clipb(); sink().fire('cut', c); assert.equal(c.d['text/plain'], '10\r\n');
  key('ArrowDown'); key('ArrowDown'); assert.equal(dlg.querySelector('.ref').textContent, 'A4'); sink().fire('paste', c);
  assert.deepEqual(plain(await x.save()).slice(1).map((r) => r[0]), ['', '', '10', '', '10']);
});

test('sütun başlığından kesmede araya giren birleşik hücre yerinde kalır ve panoya girmez', async () => {
  const x = await open(5, 3, (T) => { setText(T, 1, 0, '1'); setText(T, 2, 0, '2'); T.cells[2][0].ms = [1, 2]; setText(T, 3, 0, '3'); });
  const th = [...dlg.querySelectorAll('th')].find((e) => e.textContent === 'A'); th.fire('click', {});
  const c = clipb(); sink().fire('cut', c);
  assert.deepEqual(c.d['text/plain'].split('\r\n').filter(Boolean), ['1', '3']);
  const P = plain(await x.save()); assert.deepEqual([P[1][0], P[2][0], P[3][0]], ['', '2', '']);
});

test('silme, doldurma ve tek değer yapıştırma kilitli hücreyi atladığını söyler', async () => {
  const x = await open(4, 1, (T) => { setText(T, 1, 0, '7'); setText(T, 2, 0, '8'); T.cells[2][0].lk = 1; setText(T, 3, 0, '9'); });
  key('ArrowDown', { shiftKey: true }); key('ArrowDown', { shiftKey: true });
  key('d', { ctrlKey: true }); assert.match(msgOf(), /Kilitli hücreler/);
  sink().fire('paste', { clipboardData: { getData: () => '5' } }); assert.match(msgOf(), /Kilitli hücreler/);
  key('Delete'); assert.match(msgOf(), /Kilitli hücreler/);
  assert.deepEqual(plain(await x.save()).slice(1).map((r) => r[0]), ['', '8', '']);
});
