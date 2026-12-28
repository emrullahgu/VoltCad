// GPT incelemesi 7, 11, 12, 13: alan uzunluğu, FIELDEVAL / FIELDDISPLAY değişkenleri, tabloda kes-yapıştır ve boşluklu aralık
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, makeHost, h, El } from './_dom.js';
const { body } = installDom();
El.prototype.setSelectionRange = () => {}; El.prototype.setRangeText = () => {};
const fire0 = El.prototype.fire;
El.prototype.fire = function (ty, o) { const r = fire0.call(this, ty, o); this['on' + ty]?.(r); return r; };
document.createElementNS = (_, t) => new El(t);
const { setHost } = await import('../src/ext-api.js');
const { SYSVARS } = await import('../src/sysvars.js');
const { fieldPrefs } = await import('../src/ext/fields.js');
const { fieldEnv, objectProperty } = await import('../src/fields.js');
const { quickRows } = await import('../src/qprops.js').then((m) => ({ quickRows: m }));
const { CadDocument } = await import('../src/document.js');
const { createDialogs } = await import('../src/ui/dialogs.js');
const { editTable } = await import('../src/ext/table.js');
const M = await import('../src/table/model.js');
const { tableInsert } = await import('../src/table/geom.js');

const dlg = new El('dialog'); body.append(dlg);
dlg.showModal = () => { dlg.open = true; }; dlg.close = () => { dlg.open = false; dlg.onclose?.(); };
const D = createDialogs(h, () => dlg), tick = () => new Promise((r) => setTimeout(r, 5));

test('7: çizginin LENGTH alanı Z farkını da ölçer', () => {
  const L = { type: 'LINE', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 3, y: 4, z: 12 } }; // 3-4-12 → 13
  assert.equal(objectProperty(L, 'LENGTH'), 13); assert.equal(quickRows.entLength(L), 13);
  assert.equal(objectProperty({ ...L, startPoint: { x: 0, y: 0 }, endPoint: { x: 3, y: 4 } }, 'LENGTH'), 5, 'Z yoksa 0');
  const m = structuredClone(L); quickRows.setLineLength(m, 26); assert.deepEqual(m.endPoint, { x: 6, y: 8, z: 24 }, 'doğrultu korunur');
  const q = structuredClone(L); quickRows.setLineAngle(q, 0); assert.deepEqual([q.endPoint.x, Math.round(q.endPoint.y), q.endPoint.z], [5, 0, 12], 'açı değişince boy korunur');
});

test('11: FIELDEVAL ve FIELDDISPLAY sistem değişkeni alan ayarını değiştirir', () => {
  const m0 = fieldPrefs.mask, d0 = fieldPrefs.display;
  try {
    SYSVARS.set('FIELDEVAL', 0); assert.equal(fieldPrefs.mask, 0); assert.equal(fieldEnv.mask, 0); assert.equal(SYSVARS.get('FIELDEVAL'), 0);
    assert.throws(() => SYSVARS.set('FIELDEVAL', 32)); assert.equal(fieldEnv.mask, 0);
    SYSVARS.set('FIELDDISPLAY', 0); assert.equal(fieldPrefs.display, 0); assert.equal(SYSVARS.get('FIELDDISPLAY'), 0);
  } finally { SYSVARS.set('FIELDEVAL', m0); SYSVARS.set('FIELDDISPLAY', d0); }
});

test('13: aralıkta iki noktanın yanındaki boşluk satır/sütun değişikliğini bozmaz', () => {
  assert.equal(M.shiftRefs('=SUM(A1 : A3)', 'r', 2, -1), '=SUM(A1 : A2)');
  assert.equal(M.shiftRefs('=SUM(A1: A3)', 'r', 1, 1), '=SUM(A1: A4)');
  assert.equal(M.shiftRefs('=SUM(A : B)', 'c', 0, 1), '=SUM(B : C)');
  assert.equal(M.moveRefs('=SUM(A : B)', 0, 1), '=SUM(B : C)');
});

async function open(rows) {
  const doc = new CadDocument(), ed = { doc, sel: new Set(), app: null, cursor: [0, 0], tol: () => 1, selectionChanged() {}, newEntityProps: () => ({ layer: '0' }), defaultTextHeight: () => 2.5, finishTool() {} };
  const H = makeHost(doc, ed, {}); ed.app = H.app; Object.assign(H, { openDlg: D.openDlg, renderer: { request() {}, requestOverlay() {} } }); setHost(H);
  const T = M.newTable({ rows: rows.length, cols: rows[0].length, nt: 1, nh: 1 }); rows.forEach((q, r) => q.forEach((s, c) => M.setText(T, r, c, s))); M.recalc(T);
  const id = doc.addEntities('t', [tableInsert(doc, T, [0, 0])])[0], p = editTable(H, id, [1, -1]); await tick();
  const sink = () => dlg.querySelector('.sink'), td = (r, c) => dlg.querySelectorAll('td').find((x) => +x.dataset.r === r && +x.dataset.c === c);
  let pano = '';
  const at = (r, c, r2 = r, c2 = c) => { td(r, c).fire('pointerdown', { button: 0 }); for (let k = r; k < r2; k++) sink().fire('keydown', { key: 'ArrowDown', shiftKey: true }); for (let k = c; k < c2; k++) sink().fire('keydown', { key: 'ArrowRight', shiftKey: true }); };
  return {
    at, cut: () => sink().fire('cut', { clipboardData: { setData: (_, v) => { pano = v; } } }), paste: () => sink().fire('paste', { clipboardData: { getData: () => pano } }),
    undo: () => sink().fire('keydown', { key: 'z', ctrlKey: true }),
    done: async () => { [...dlg.querySelectorAll('button')].find((b) => b.textContent === 'Tamam').click(); await p; const X = doc.items.get(id).e._tbl; return X.cells.map((q) => q.map((x) => x?.f || M.cellPlain(x))); },
  };
}

test('12: kesilip taşınan hücreye başvuran formül hücreyi izler', async () => {
  let w = await open([['5', '', '=A1*2'], ['1', '', '=SUM(A1:A2)'], ['', '', '']]);
  w.at(0, 0); w.cut(); w.at(0, 1); w.paste();
  let r = await w.done(); assert.equal(r[0][1], '5'); assert.equal(r[0][2], '=B1*2'); assert.equal(r[1][2], '=SUM(A1:A2)', 'bir ucu taşınan aralık değişmez');
  w = await open([['5', '', '=SUM(A1:A2)'], ['1', '', '=$A$2+1'], ['', '', '']]);
  w.at(0, 0, 1, 0); w.cut(); w.at(1, 1); w.paste();
  r = await w.done(); assert.equal(r[0][2], '=SUM(B2:B3)'); assert.equal(r[1][2], '=$B$3+1', 'taşımada sabit başvuru da izler');
  // ikinci yapıştırma başvuruları yeniden taşımaz
  w = await open([['5', '', '=A1*2'], ['', '', '']]); w.at(0, 0); w.cut(); w.at(0, 1); w.paste(); w.at(1, 1); w.paste();
  r = await w.done(); assert.equal(r[0][2], '=B1*2');
  // kesme geri alındıysa yapıştırma kopyadır: başvuru yerinde kalır
  w = await open([['5', '', '=A1*2'], ['', '', '']]); w.at(0, 0); w.cut(); w.undo(); w.at(0, 1); w.paste();
  r = await w.done(); assert.deepEqual(r[0], ['5', '5', '=A1*2']);
  // taşınan formül kendi taşınan hücresini izler
  w = await open([['5', '=A1*2', ''], ['', '', '']]); w.at(0, 0, 0, 1); w.cut(); w.at(1, 0); w.paste();
  r = await w.done(); assert.equal(r[1][1], '=A2*2');
});
