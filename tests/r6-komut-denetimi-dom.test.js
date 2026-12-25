// Komut denetimi pencereleri (sahte DOM): VIEW yöneticisi ve PTYPE. Görünüm gerçek tarayıcıda denenmedi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { El, h, installDom } from './_dom.js';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { setHost, registry } from '../src/ext-api.js';
import { gv } from '../src/cmdvars.js';
import '../src/ext/cmdparity.js';
import '../src/ext/cmdparity4.js';
import '../src/ext/views.js';

installDom();
document.createElementNS = (_, tag) => new El(tag);
function world() {
  const doc = new CadDocument(), boxes = [];
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 100, H: 50, viewRect: () => [-50, -25, 50, 25], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomBox: (b) => boxes.push(b) };
  const ed = new Editor({ renderer, doc, message() {}, prompt() {}, onTool() {} });
  let dlg = null;
  setHost({ editor: ed, app: ed.app, renderer, doc, modelDoc: doc, h, openDlg: (fn) => { dlg = new El('form'); fn(dlg, () => {}, () => { dlg.closed = true; }); return Promise.resolve(); } });
  const btn = (s) => dlg.querySelectorAll('button').find((b) => b.textContent === s);
  return { doc, ed, boxes, get dlg() { return dlg; }, btn };
}

test('VIEW yöneticisi: kaydet, yeniden adlandır, git, sil', () => {
  const W = world(); W.ed.run('VIEW');
  const name = W.dlg.querySelector('input');
  name.value = 'Kat 1'; W.btn('Geçerli ekranı kaydet').click(); assert.deepEqual([...W.doc.views.keys()], ['KAT 1']);
  W.btn('Geçerli ekranı kaydet').click(); assert.match(W.dlg.textContent, /zaten var/);
  W.dlg.querySelector('select').value = 'KAT 1'; name.value = 'Zemin'; W.btn('Yeniden adlandır').click(); assert.equal([...W.doc.views.values()][0].name, 'Zemin');
  W.doc.undo(); assert.equal([...W.doc.views.values()][0].name, 'Kat 1'); W.doc.redo();
  W.dlg.querySelector('select').value = [...W.doc.views.keys()][0]; W.btn('Görünüme git').click(); assert.deepEqual(W.boxes, [[-50, -25, 50, 25]]); assert.ok(W.dlg.closed);
  W.ed.run('VIEW'); W.btn('Sil').click(); assert.equal(W.doc.views.size, 0);
});

test('VIEW yöneticisi: boş ya da geçersiz yeni ad sessizce yok sayılmaz', () => {
  const W = world(); W.ed.run('VIEW');
  const name = W.dlg.querySelector('input'); name.value = 'Kat 1'; W.btn('Geçerli ekranı kaydet').click();
  for (const bad of ['', 'a/b']) {
    W.dlg.querySelector('select').value = 'KAT 1'; name.value = bad; W.btn('Yeniden adlandır').click();
    assert.match(W.dlg.textContent, /Geçersiz görünüm adı/); assert.deepEqual([...W.doc.views.keys()], ['KAT 1']);
    name.value = 'Kat 1'; W.btn('Yeniden adlandır').click(); W.dlg.querySelector('select').dispatchEvent?.({ type: 'change' });
  }
});

test('PTYPE: stil ve boyut değişkenlere yazılır; geçersiz boyut reddedilir', () => {
  const W = world(); W.ed.run('PTYPE');
  W.dlg.querySelectorAll('button').find((b) => b.dataset.mode === '35').click();
  const size = W.dlg.querySelector('input'), rel = W.dlg.querySelector('select');
  size.value = '0'; W.btn('Tamam').click(); assert.ok(!W.dlg.closed);
  size.value = '2,5'; rel.value = 'abs'; W.btn('Tamam').click(); assert.ok(W.dlg.closed);
  assert.equal(gv(W.ed, 'PDMODE'), 35); assert.equal(gv(W.ed, 'PDSIZE'), 2.5);
});

test('Ctrl + ok tuşu: seçimi kaydırır; yazı alanında, komut sürerken ve başka işleyici tuşu aldıysa dokunmaz', () => {
  const W = world(), was = globalThis.window, wasActive = document.activeElement, on = [];
  globalThis.window = { addEventListener: (k, fn) => { if (k === 'keydown') on.push(fn); } };
  try {
    for (const fn of registry.inits.slice(-2)) fn({ editor: W.ed });
    assert.equal(on.length, 1);
    const line = { type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } };
    const [id] = W.doc.addEntities('x', [line]), x = () => W.doc.items.get(id).e.startPoint.x;
    const press = (o = {}) => { const e = { key: 'ArrowRight', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...o }; on[0](e); return e; };
    W.ed.sel.add(id); document.activeElement = null;
    assert.ok(press().defaultPrevented); assert.equal(x(), 2);
    press({ ctrlKey: false }); press({ defaultPrevented: true }); press({ shiftKey: true }); assert.equal(x(), 2);
    document.activeElement = { id: 'not' }; press(); document.activeElement = { id: 'cmdInput', value: 'LI' }; press(); assert.equal(x(), 2);
    document.activeElement = { id: 'cmdInput', value: '' }; press(); assert.equal(x(), 4);
    W.ed.run('line'); assert.ok(!press().defaultPrevented); assert.equal(x(), 4); W.ed.cancel();
    W.doc.undo(); assert.equal(x(), 2, 'her basış ayrı adım');
  } finally { globalThis.window = was; document.activeElement = wasActive; }
});
