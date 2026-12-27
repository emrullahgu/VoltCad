// Tablo ve MTEXT düzenleyicisi: ondalık ayırıcı sabit kalır, boş satır yapışır, kilitli hücre değişmez, biçim ve liste numarası korunur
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
const { findInDoc, buildReplacePatch, applyTextPatch } = await import('../src/text/findreplace.js');
const { MTextBuffer } = await import('../src/text/buffer.js');
const { openMTextEditor } = await import('../src/text/editorui.js');
const plain = (T, r, c) => cellPlain(cellAt(T, r, c));
const paste = (s) => sink().fire('paste', { clipboardData: { getData: () => s } });
void [tableLike, nRows, nCols, newTable, styleTable, editTextEntity, EXT, getSysvar, setSysvar, key, buildTable, choose];

test('başka hücreye yazılan 0,5 tablodaki 1.250 değerini 1250 yapmaz', async () => {
  const { H, doc } = env();
  pasteTable(H, 'Length\tTotal\r\n1.250\t=A2*2\r\n2\t2\r\n', [0, 0]);
  const id = [...doc.items.keys()][0], T = () => doc.items.get(id).e._tbl;
  assert.equal(plain(T(), 1, 1), '2.5');
  const p = editTable(H, id); await tick();
  dlg.querySelectorAll('td').find((d) => d.dataset.r === '2' && d.dataset.c === '1').fire('pointerdown', { button: 0 });
  type('0,5'); btn('Tamam').fire('click'); await p;
  assert.equal(plain(T(), 2, 1), '0,5'); assert.equal(plain(T(), 1, 1), '2.5'); assert.equal(plain(T(), 1, 0), '1.250');
});

test('ayırıcısı saklanmamış eski tabloda ilk düzenleme de sonucu değiştirmez', async () => {
  const { H, doc } = env();
  pasteTable(H, 'L\tT\r\n1.250\t=A2*2\r\n2\t2\r\n', [0, 0]);
  const id = [...doc.items.keys()][0]; delete doc.items.get(id).e._tbl.ds;
  const p = editTable(H, id); await tick();
  dlg.querySelectorAll('td').find((d) => d.dataset.r === '2' && d.dataset.c === '1').fire('pointerdown', { button: 0 });
  type('0,5'); btn('Tamam').fire('click'); await p;
  assert.equal(plain(doc.items.get(id).e._tbl, 1, 1), '2.5');
});

test('TABLEDIT: kopyalanan aralığın sondaki boş satırı da yapışır, eski değer kalmaz', async () => {
  const { H, doc } = env();
  pasteTable(H, 'a\tb\r\nc\td\r\n1\t2\r\n3\t4\r\n', [0, 0]);
  const id = [...doc.items.keys()][0], p = editTable(H, id); await tick();
  dlg.querySelectorAll('td').find((d) => d.dataset.r === '2' && d.dataset.c === '0').fire('pointerdown', { button: 0 });
  paste('9\t8\r\n\t\r\n'); btn('Tamam').fire('click'); await p;
  const T = doc.items.get(id).e._tbl;
  assert.deepEqual([plain(T, 2, 0), plain(T, 2, 1), plain(T, 3, 0), plain(T, 3, 1)], ['9', '8', '', '']); assert.equal(nRows(T), 4);
});

test('BUL: aramadan sonra kilitlenen ya da formül yazılan hücre değişmez, atlandığı sayılır', () => {
  const { H, doc } = env();
  pasteTable(H, 'x\ty\r\n1.250\t=A2*2\r\n1.250\t5\r\n1.250\t6\r\n', [0, 0]);
  const id = [...doc.items.keys()][0], found = findInDoc(doc, '1.250');
  assert.equal(found.length, 3);
  const e = structuredClone(doc.items.get(id).e); e._tbl.cells[1][0].lk = 1; setText(e._tbl, 2, 0, '=1.250'); e._tbl.cells[2][0].t = '1.250';
  doc.commit('kilit', [{ id, before: structuredClone(doc.items.get(id).e), after: e }]);
  const live = doc.items.get(id).e._tbl; live.cells[2][0].t = '1.250'; // görünen metin aranan metinle aynı kalsa da formüldür
  const patch = buildReplacePatch(doc, found, '12', { query: '1.250' });
  assert.equal(patch.count, 1); assert.equal(patch.cells, 2);
  applyTextPatch(doc, patch, 'x');
  const T = doc.items.get(id).e._tbl; assert.equal(plain(T, 1, 0), '1.250'); assert.ok(cellAt(T, 2, 0).f); assert.equal(plain(T, 3, 0), '12');
});

test('MTEXT: ikizinden ilki silinince kalan harfin rengi korunur', () => {
  const b = new MTextBuffer('A{\\C1;A}\\PNext'); b.setPlain('A\nNext', 0); assert.equal(b.toMText(), '{\\C1;A}\\PNext');
  const c = new MTextBuffer('A{\\C1;A}\\PNext'); c.setPlain('A\nNext', 1); assert.equal(c.toMText(), 'A\\PNext');
  const d = new MTextBuffer('A{\\C1;A}'); d.setPlain('AAA', 1); assert.equal(d.toMText(), 'AA{\\C1;A}');
  const f = new MTextBuffer('ab{\\C1;ab}c'); f.setPlain('abc', 0); assert.equal(f.toMText(), '{\\C1;ab}c');
  const g = new MTextBuffer('A{\\C1;A}B'); g.setPlain('AXB', 0); assert.equal(g.plain(), 'AXB', 'tutarsız imleç metni bozmaz');
});

test('MTEXT penceresi imleci arabelleğe geçirir', async () => {
  Object.assign(El.prototype, { selectionStart: 0, selectionEnd: 0, setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; } });
  const p = openMTextEditor({ src: 'A{\\C1;A}\\PNext', height: 2.5 }); await tick();
  const box_ = document.querySelector('.vc-mte'), ta = box_.querySelector('textarea');
  ta.value = 'A\nNext'; ta.setSelectionRange(0, 0); ta.fire('input');
  [...box_.querySelectorAll('button')].find((b) => b.textContent === 'Tamam').fire('click');
  assert.equal((await p).text, '{\\C1;A}\\PNext');
});

const liste = (...s) => { const b = new MTextBuffer(s.join('\\P')); b.toggleList(0, b.plain().length, '1.'); return b; };
test('numaralı listede araya giren / çıkan madde sonrakileri yeniden numaralar', () => {
  const b = liste('A', 'B', 'C'); assert.equal(b.plain(), '1.\tA\n2.\tB\n3.\tC');
  const p = b.listEnter(4); assert.equal(b.plain(), '1.\tA\n2.\t\n3.\tB\n4.\tC');
  b.setPlain('1.\tA\n2.\tX\n3.\tB\n4.\tC', p + 1); assert.equal(b.plain(), '1.\tA\n2.\tX\n3.\tB\n4.\tC');
  b.setPlain('1.\tA\n3.\tB\n4.\tC', 5); assert.equal(b.plain(), '1.\tA\n2.\tB\n3.\tC', 'madde satırı silindi');
  b.setPlain('2.\tB\n3.\tC', 0); assert.equal(b.plain(), '1.\tB\n2.\tC', 'ilk madde silindi');
  const u = b.toMText(); assert.match(u, /1\.(\^I|\t)B.*2\.(\^I|\t)C/s);
  const e = liste('A', 'B'); e.listEnter(4); e.listEnter(8); assert.equal(e.plain(), '1.\tA\n\n2.\tB', 'boş maddede Enter listeyi böler');
  const k = liste(...Array(10).fill('m')); k.listEnter(4); assert.match(k.plain(), /\n10\.\tm\n11\.\tm$/);
});

test('ardışık olmayan (elle verilmiş) numara ve düz metin değişmez', () => {
  const b = new MTextBuffer('1.\tA\\P5.\tB\\P6.\tC'); b.listEnter(4); assert.equal(b.plain(), '1.\tA\n2.\t\n5.\tB\n6.\tC');
  const c = new MTextBuffer('A\\PB'); c.setPlain('A\nX\nB', 3); assert.equal(c.plain(), 'A\nX\nB');
});
