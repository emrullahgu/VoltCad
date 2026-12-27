// Yazı düzenleyicisi ve BUL penceresi: sekme değişince yazı kendi çizimine gider, Esc ve araç çubuğu alanları, görülmeyen eşleşme değişmez
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, h, El } from './_dom.js';

installDom();
const every = globalThis.setInterval; globalThis.setInterval = (...a) => { const x = every(...a); x.unref?.(); return x; }; // eklentilerin saatleri testi bekletmesin
const docLs = {};
Object.assign(globalThis.document, { addEventListener: (k, f) => { (docLs[k] ||= new Set()).add(f); }, removeEventListener: (k, f) => { docLs[k]?.delete(f); } });
Object.assign(El.prototype, { selectionStart: 0, selectionEnd: 0, setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; } });
// tarayıcı gibi: değeri değişen alan odağını yitirince önce 'change' gelir
const blur0 = El.prototype.blur, focus0 = El.prototype.focus;
const changed = (el) => { if (el && el !== document.body && el.v0 !== undefined && el.v0 !== el.value) { el.v0 = el.value; el.fire('change'); } };
El.prototype.blur = function () { if (document.activeElement === this) changed(this); blur0.call(this); };
El.prototype.focus = function () { if (document.activeElement !== this) changed(document.activeElement); const was = document.activeElement; focus0.call(this); if (was !== this) { this.v0 = this.value; this.fire('focusin'); } };
const type = (el, v) => { el.focus(); el.value = v; el.fire('input'); };

const { setHost, registry } = await import('../src/ext-api.js');
const { world } = await import('./_sekme-world.js');
const FT = (await import('../src/ext/filetabs.js'))._test;
const { editTextEntity } = await import('../src/ext/textedit.js');
await import('../src/ext/annot.js');
const { openMTextEditor } = await import('../src/text/editorui.js');
const { openFindDialog } = await import('../src/text/findui.js');
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const box = () => document.querySelector('.vc-mte'), button = (b, s) => b.querySelectorAll('button').find((x) => x.textContent === s);
const outside = () => { for (const f of [...(docLs.pointerdown || [])]) f({ target: document.body }); };
const texts = (doc) => [...doc.items.values()].map((x) => x.e.text ?? x.e.textContent).filter((x) => x != null);

async function iki() {
  document.body.replaceChildren();
  const w = world({ over: { commitEdits: () => FT.commitEdits() } });
  await w.open('A.dxf', 'C:/A.dxf'); const A = w.tabs.active; await w.open('B.dxf', 'C:/B.dxf'); const B = w.tabs.active; await w.tabs.switchTo(A);
  Object.assign(w.renderer, { toScreen: (x, y) => [x, y], canvas: { getBoundingClientRect: () => ({ left: 0, top: 0 }) } });
  Object.assign(w.app, { message() {}, prompt() {} });
  Object.assign(w.editor, { app: w.app, defaultTextHeight: () => 2.5, selectionChanged() {}, setPrompt() {}, newEntityProps: () => ({ layer: w.doc === A.doc ? 'KATMAN_A' : 'KATMAN_B' }), finishTool() { this.tool = null; } });
  Object.assign(w.H, { h, toast() {} }); setHost(w.H);
  return { w, A, B };
}

test('MTEXT yazılırken sekme değişirse yazı başladığı çizime eklenir', async () => {
  const { w, A, B } = await iki();
  const tool = w.editor.tool = registry.tools.mtextnew(w.editor);
  await tool.onPoint([0, 0]); tool.onPoint([50, 20]); await tick();
  type(box().querySelector('textarea'), 'A çizimi notu');
  assert.equal(await w.tabs.switchTo(B), true);
  assert.ok(!box(), 'düzenleyici B üzerinde açık kalmaz');
  outside(); await tick();
  assert.deepEqual([texts(A.doc), texts(B.doc)], [['A çizimi notu'], []]);
  assert.equal([...A.doc.items.values()].at(-1).e.layer, 'KATMAN_A');
});

test('çoklu kılavuz yazısı yazılırken sekme değişirse not başladığı çizime eklenir', async () => {
  const { w, A, B } = await iki();
  const tool = w.editor.tool = registry.tools.mleader(w.editor);
  tool.onPoint([0, 0]); tool.onPoint([20, 20]); const n = A.doc.items.size; tool.finish(); await tick(20);
  type(box().querySelector('textarea'), 'NOT');
  assert.equal(await w.tabs.switchTo(B), true); await tick(20);
  assert.ok(!box());
  assert.deepEqual([A.doc.items.size, B.doc.items.size], [n + 1, 1]);
  assert.equal([...A.doc.items.values()].at(-1).e.layer, 'KATMAN_A');
});

test('TEXT yerinde boşaltılırken sekme değişirse yazı kendi çiziminden silinir', async () => {
  const { w, A, B } = await iki();
  const [id] = A.doc.addEntities('x', [{ type: 'TEXT', layer: '0', startPoint: { x: 0, y: 0 }, textHeight: 2.5, text: 'eski' }]);
  editTextEntity(w.H, id); await tick(); type(document.querySelector('.vc-dt'), '');
  await w.tabs.switchTo(B); await tick(20);
  assert.equal(A.doc.items.has(id), false); assert.ok(!document.querySelector('.vc-dt'));
});

test('yazı kutusu açıkken sekme kapatılırsa yazılan değişiklik sorulmadan atılmaz', async () => {
  const { w, A } = await iki();
  const [id] = A.doc.addEntities('x', [{ type: 'TEXT', layer: '0', startPoint: { x: 0, y: 0 }, textHeight: 2.5, text: 'eski' }]); A.doc.dirty = false;
  let asked = 0; w.opt.ask = () => { asked++; return null; };
  editTextEntity(w.H, id); await tick(); type(document.querySelector('.vc-dt'), 'yeni');
  assert.equal(await w.tabs.closeTab(A), false); assert.equal(asked, 1); assert.equal(A.doc.items.get(id).e.text, 'yeni');
});

test('BUL: arama metni ya da çizim değişince görülmemiş eşleşme değiştirilmez, önce sonuçlar gösterilir', async () => {
  const { w, A, B } = await iki();
  const add = (d, ...l) => d.addEntities('x', l.map((text) => ({ type: 'TEXT', layer: '0', startPoint: { x: 0, y: 0 }, textHeight: 2.5, text })));
  add(A.doc, 'elma', 'armut', 'armut 2'); add(B.doc, 'armut B');
  const b = openFindDialog(w.H), [q, rep] = b.querySelectorAll('input'), rows = () => b.querySelectorAll('.vc-find-row'), go = button(b, 'İşaretlileri değiştir');
  type(q, 'elma'); button(b, 'Bul').click(); assert.equal(rows().length, 1);
  type(q, 'armut'); assert.equal(rows().length, 0, 'eski liste durmaz');
  type(rep, 'kiraz'); go.click();
  assert.deepEqual(texts(A.doc), ['elma', 'armut', 'armut 2']); assert.equal(rows().length, 2);
  rows()[1].querySelector('input').checked = false; go.click();
  assert.deepEqual(texts(A.doc), ['elma', 'kiraz', 'armut 2']);
  await w.tabs.switchTo(B); go.click(); // liste A çiziminin
  assert.deepEqual([texts(A.doc), texts(B.doc)], [['elma', 'kiraz', 'armut 2'], ['armut B']]); assert.equal(rows().length, 1);
  go.click(); assert.deepEqual(texts(B.doc), ['kiraz B']);
  type(q, 'kiraz'); button(b, 'Tümünü değiştir').click(); // tümü: gösterme beklenmez
  assert.deepEqual(texts(B.doc), ['kiraz B']);
});

const mt = async (o = {}) => { document.body.replaceChildren(); const p = openMTextEditor({ src: 'uzun not', height: 2.5, ...o }); let r; p.then((v) => { r = v; }); await tick(); const b = box(); return { b, ta: b.querySelector('textarea'), hIn: b.querySelectorAll('input')[1], res: async () => { await tick(); return r; } }; };
const esc = (el) => el.fire('keydown', { key: 'Escape' });

test('MTEXT araç çubuğu alanında Esc yazıya döner, yazı atılmaz', async () => {
  const { b, ta, hIn, res } = await mt();
  type(ta, 'uzun not değişti'); type(hIn, '5');
  const e = esc(hIn);
  assert.ok(e.defaultPrevented); assert.equal(await res(), undefined); assert.ok(b.isConnected);
  assert.ok(document.activeElement === ta); assert.equal(hIn.value, '');
  ta.fire('keydown', { key: 'Enter', ctrlKey: true }); const r = await res();
  assert.equal(r.text, 'uzun not değişti', 'vazgeçilen yükseklik uygulanmaz');
  const c = await mt(); type(c.ta, 'x'); esc(c.ta); assert.equal(await c.res(), null, 'yazıda Esc vazgeçer (belgelenmiş davranış)');
});

test('MTEXT: araç çubuğuna yazılıp onaylanmamış yükseklik kayıtta uygulanır', async () => {
  for (const son of ['ctrl', 'dış', 'tamam']) {
    const { b, ta, hIn, res } = await mt();
    ta.setSelectionRange(0, 4); ta.fire('select'); type(hIn, '5');
    if (son === 'ctrl') hIn.fire('keydown', { key: 'Enter', ctrlKey: true }); else if (son === 'dış') outside(); else button(b, 'Tamam').click();
    const r = await res(); assert.match(r?.text ?? '', /\H5;/, son);
  }
});
