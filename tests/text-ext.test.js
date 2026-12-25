// Ü3.7 Yazı eklentisi (src/ext/textedit.js): sahte DOM + sahte ana makineyle çift tık düzenleme (biçim kaybı yok),
// TEXT yerinde düzenleme, DTEXT satır akışı, MTEXT oluşturma, öznitelik / tablo / ölçü düzenleme, BUL/DEĞİŞTİR penceresi.
import { test } from 'node:test';
import assert from 'node:assert/strict';

// ---------------------------------------------------------------- en küçük sahte DOM
class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase(); this.nodeType = 1; this.children = []; this.parent = null; this.attrs = {};
    this.style = {}; this.dataset = {}; this.listeners = {}; this.className = ''; this._value = ''; this.checked = false;
    this.selectionStart = 0; this.selectionEnd = 0; this.spellcheck = true; this.isConnected = false;
    const self = this;
    this.classList = { add: (c) => { if (!self.className.split(' ').includes(c)) self.className = (self.className + ' ' + c).trim(); }, remove: (c) => { self.className = self.className.split(' ').filter((x) => x !== c).join(' '); }, toggle: (c, on) => { if (on ?? !self.classList.contains(c)) self.classList.add(c); else self.classList.remove(c); }, contains: (c) => self.className.split(' ').includes(c) };
  }
  get value() { return this._value; }
  set value(v) { this._value = String(v); }
  get textContent() { return this.children.map((c) => (c.nodeType === 3 ? c.text : c.textContent)).join(''); }
  set textContent(v) { this.children = [{ nodeType: 3, text: String(v) }]; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn); }
  fire(type, ev = {}) { const e = { target: this, preventDefault() {}, stopPropagation() {}, ...ev }; for (const f of this.listeners[type] || []) f(e); return e; }
  append(...kids) { for (const k of kids) { const n = typeof k === 'string' ? { nodeType: 3, text: k } : k; if (n.nodeType === 1) { n.parent = this; n.isConnected = this.isConnected; } this.children.push(n); } }
  replaceChildren(...kids) { this.children = []; this.append(...kids); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; this.isConnected = false; }
  contains(n) { for (let x = n; x; x = x.parent) if (x === this) return true; return false; }
  setAttribute(k, v) { this.attrs[k] = v; }
  getAttribute(k) { return this.attrs[k]; }
  focus() { globalThis.document.activeElement = this; }
  select() { this.selectionStart = 0; this.selectionEnd = this.value.length; }
  setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 300, height: 200 }; }
  closest() { return null; }
  all() { const out = []; const walk = (e) => { for (const c of e.children) if (c.nodeType === 1) { out.push(c); walk(c); } }; walk(this); return out; }
  querySelector(sel) { return this.all().find((e) => e.tagName === sel.toUpperCase()) || null; }
  find(tag, text) { return this.all().find((e) => e.tagName === tag.toUpperCase() && (text == null || e.textContent === text)); }
}
const body = new El('body'); body.isConnected = true;
const docListeners = {};
globalThis.document = {
  querySelector: () => null, getElementById: () => null, querySelectorAll: () => [], createElement: (t) => new El(t), head: new El('head'), body, activeElement: null,
  addEventListener: (t, f) => { (docListeners[t] ||= []).push(f); }, removeEventListener: (t, f) => { docListeners[t] = (docListeners[t] || []).filter((x) => x !== f); },
};
globalThis.window = { innerWidth: 1200, innerHeight: 800, addEventListener() {}, removeEventListener() {} };
globalThis.requestAnimationFrame = () => 0; globalThis.cancelAnimationFrame = () => {};
globalThis.Path2D ??= class { moveTo() {} lineTo() {} closePath() {} rect() {} };

const { registry, setHost } = await import('../src/ext-api.js');
const { CadDocument } = await import('../src/document.js');
const TE = await import('../src/ext/textedit.js');
const tick = () => new Promise((r) => setTimeout(r, 5));
const overlay = (cls) => body.children.find((c) => c.nodeType === 1 && c.className.split(' ').includes(cls));

function setup() {
  const doc = new CadDocument();
  const msgs = [];
  const dialogs = [];
  let prevCalled = null;
  const ed = {
    doc, sel: new Set(), tool: null, currentLayer: '0', currentColor: 256, ucs: null,
    selectionChanged() {}, tol: (px) => px / 4, defaultTextHeight: () => 2.5, newEntityProps: () => ({ layer: '0', colorIndex: 256 }),
    finishTool(m) { this.tool = null; if (m) msgs.push(m); },
    hitTest(x, y, tol, filter) { for (const [id, it] of doc.items) { const b = it.bbox; if (b && x >= b[0] - tol && x <= b[2] + tol && y >= b[1] - tol && y <= b[3] + tol && (!filter || filter(it))) return id; } return null; },
    run(name) { const n = registry.commands[String(name).toUpperCase()] || name; if (registry.tools[n]) { this.tool = registry.tools[n](this); this.tool.name = n; } else registry.actions[n]?.(this, {}); },
  };
  const app = { message: (m) => msgs.push(m), prompt: () => {}, editEntity: (id) => { prevCalled = id; } };
  ed.app = app;
  const h = (tag, attrs, ...kids) => { const el = new El(tag); for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k === 'class') el.className = v; else el.setAttribute(k, v); } el.append(...kids.flat().filter((x) => x != null && x !== false).map((x) => (x.nodeType ? x : String(x)))); return el; };
  const H = {
    app, editor: ed, get doc() { return doc; },
    renderer: { toScreen: (x, y) => [x * 4, 600 - y * 4], view: { s: 4 }, canvas: { getBoundingClientRect: () => ({ left: 10, top: 20 }) }, request() {}, zoomBox() {} },
    h, toast: (m) => msgs.push(m),
    openDlg: (build) => new Promise((resolve) => { const f = new El('form'); build(f, resolve, () => {}); dialogs.push(f); }),
  };
  setHost(H);
  return { doc, ed, app, H, msgs, dialogs, prev: () => prevCalled };
}

test('çift tık MTEXT: yerinde düzenleyici biçimi korur; yükseklik ve sütunlar', async () => {
  const { doc, app } = setup();
  const [id] = doc.addEntities('x', [{ type: 'MTEXT', layer: '0', insertionPoint: { x: 0, y: 10, z: 0 }, textHeight: 2.5, rectWidth: 50, attachmentPoint: 1, text: '{\\fArial|b1;KALIN} normal\\P{\\C1;kırmızı}' }]);
  const p = app.editEntity(id);
  await tick();
  const box = overlay('vc-mte');
  assert.ok(box, 'düzenleyici açıldı');
  const ta = box.querySelector('textarea');
  assert.equal(ta.value, 'KALIN normal\nkırmızı');
  ta.value = 'KALIN normal metin\nkırmızı';
  ta.fire('input');
  // seçime alt çizgi: "metin"
  ta.setSelectionRange(13, 18);
  box.find('button', 'U').fire('click');
  const nums = box.all().filter((e) => e.tagName === 'INPUT' && e.attrs.type === 'number');
  nums[1].value = '2'; // sütun sayısı
  box.find('button', 'Tamam').fire('click');
  assert.equal(await p, true);
  const e = doc.items.get(id).e;
  assert.match(e.text, /\{\\fArial\|b1;KALIN\}/);
  assert.match(e.text, /\{\\C1;kırmızı\}/);
  assert.match(e.text, /\{\\Lmetin\}/);
  assert.equal(e.columnCount, 2); assert.equal(e.columnType, 1); assert.equal(e.columnWidth, 50);
  assert.equal(overlay('vc-mte'), undefined);
});

test('çift tık MTEXT: değişiklik yoksa commit yok; Esc vazgeçer', async () => {
  const { doc, app } = setup();
  const [id] = doc.addEntities('x', [{ type: 'MTEXT', layer: '0', insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 2.5, text: '\\pxqc;{\\H2x;Başlık}' }]);
  const n0 = doc.undoStack.length;
  let p = app.editEntity(id); await tick();
  overlay('vc-mte').find('button', 'Tamam').fire('click');
  assert.equal(await p, false);
  p = app.editEntity(id); await tick();
  const box = overlay('vc-mte');
  box.querySelector('textarea').value = 'değişti'; box.querySelector('textarea').fire('input');
  box.fire('keydown', { key: 'Escape' });
  assert.equal(await p, false);
  assert.equal(doc.undoStack.length, n0);
  assert.equal(doc.items.get(id).e.text, '\\pxqc;{\\H2x;Başlık}');
});

test('çift tık TEXT: yerinde satır kutusu, %% kodları korunur; diğer türler önceki işleyiciye', async () => {
  const { doc, app, prev } = setup();
  const [id, lineId] = doc.addEntities('x', [
    { type: 'TEXT', layer: '0', text: '%%uNYY%%u %%c20', startPoint: { x: 0, y: 0 }, textHeight: 2.5, rotation: 0 },
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 5, y: 0, z: 0 } },
  ]);
  const p = app.editEntity(id); await tick();
  const inp = overlay('vc-dt');
  assert.equal(inp.value, 'NYY Ø20');
  inp.value = 'NYM Ø20';
  inp.fire('keydown', { key: 'Enter' });
  assert.equal(await p, true);
  assert.equal(doc.items.get(id).e.text, '%%uNYM%%u %%c20');
  await app.editEntity(lineId);
  assert.equal(prev(), lineId);
});

test('DTEXT: yaslama, yükseklik, açı, Enter ile satırlar, tıklamayla yeni yer, boş Enter bitirir', async () => {
  const { doc, ed } = setup();
  ed.run('DTEXT');
  const tool = ed.tool;
  assert.ok(tool.onValue('J'));
  assert.ok(tool.onValue('MC'));
  tool.onPoint([10, 10]);
  assert.ok(tool.onValue('3'));
  tool.finish(); // açı varsayılan (0)
  await tick();
  const inp = overlay('vc-dt');
  assert.ok(inp, 'satır kutusu');
  inp.value = 'Satır 1'; inp.fire('keydown', { key: 'Enter' });
  inp.value = 'Satır 2'; inp.fire('keydown', { key: 'Enter' });
  inp.value = 'Yarım';
  tool.onPoint([100, 100]); // yazılan satır eklenir, sonraki satır buraya
  inp.value = 'Satır 4'; inp.fire('keydown', { key: 'Enter' });
  inp.value = ''; inp.fire('keydown', { key: 'Enter' });
  const texts = [...doc.items.values()].map((it) => it.e).filter((e) => e.type === 'TEXT');
  assert.deepEqual(texts.map((e) => e.text), ['Satır 1', 'Satır 2', 'Yarım', 'Satır 4']);
  assert.equal(texts[0].halign, 1); assert.equal(texts[0].valign, 2); assert.equal(texts[0].textHeight, 3);
  assert.ok(Math.abs(texts[1].startPoint.y - 5) < 1e-9);
  assert.equal(texts[3].startPoint.x, 100);
  assert.equal(ed.tool, null);
  assert.equal(overlay('vc-dt'), undefined);
  assert.equal(doc.undoStack.length, 4); // satır başına bir geri alma adımı
});

test('MTEXT komutu: iki köşe → düzenleyici → yeni MTEXT (genişlik)', async () => {
  const { doc, ed } = setup();
  ed.run('MTEXT');
  ed.tool.onPoint([0, 20]);
  const done = ed.tool.onPoint([40, 0]);
  await tick();
  const box = overlay('vc-mte');
  const ta = box.querySelector('textarea');
  ta.value = 'Satır A\nSatır B'; ta.fire('input');
  box.fire('keydown', { key: 'Enter', ctrlKey: true });
  await done; await tick();
  const m = [...doc.items.values()].map((it) => it.e).find((e) => e.type === 'MTEXT');
  assert.equal(m.text, 'Satır A\\PSatır B');
  assert.equal(m.rectWidth, 40);
  assert.deepEqual([m.insertionPoint.x, m.insertionPoint.y], [0, 20]);
  assert.equal(ed.tool, null);
});

test('öznitelik, tablo bloğu ve ölçü metni pencereleri (tek geri alma adımı, geri alınabilir)', async () => {
  const { doc, app, dialogs } = setup();
  doc.blocks.set('*T3', { name: '*T3', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'MTEXT', layer: '0', insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 2, text: '{\\C1;A1}' }] });
  const [ins, tab, dim] = doc.addEntities('x', [
    { type: 'INSERT', layer: '0', name: 'PRIZ', insertionPoint: { x: 0, y: 0, z: 0 }, attribs: [{ type: 'ATTRIB', tag: 'DEVRE', text: 'B16' }, { type: 'ATTRIB', tag: 'KABLO', text: { text: 'NYY' } }] },
    { type: 'INSERT', layer: '0', name: '*T3', insertionPoint: { x: 0, y: 0, z: 0 } },
    { type: 'DIMENSION', layer: '0', text: '', subDefinitionPoint1: { x: 0, y: 0 }, subDefinitionPoint2: { x: 10, y: 0 }, definitionPoint: { x: 10, y: 5 } },
  ]);
  let p = app.editEntity(ins); await tick();
  let f = dialogs.at(-1);
  const inputs = f.all().filter((e) => e.tagName === 'INPUT');
  assert.deepEqual(inputs.map((i) => i.value), ['B16', 'NYY']);
  inputs[0].value = 'C20';
  f.find('button', 'Tamam').fire('click');
  assert.equal(await p, true);
  assert.equal(doc.items.get(ins).e.attribs[0].text, 'C20');
  assert.deepEqual(doc.items.get(ins).e.attribs[1].text, { text: 'NYY' });

  p = app.editEntity(tab); await tick();
  f = dialogs.at(-1);
  f.all().find((e) => e.tagName === 'INPUT').value = 'B2';
  f.find('button', 'Tamam').fire('click');
  assert.equal(await p, true);
  assert.equal(doc.blocks.get('*T3').entities[0].text, '{\\C1;B2}');
  doc.undo();
  assert.equal(doc.blocks.get('*T3').entities[0].text, '{\\C1;A1}');
  doc.redo();
  assert.equal(doc.blocks.get('*T3').entities[0].text, '{\\C1;B2}');

  p = app.editEntity(dim); await tick();
  f = dialogs.at(-1);
  const di = f.all().find((e) => e.tagName === 'INPUT');
  assert.equal(di.value, '<>');
  di.value = '<> (tip.)';
  f.find('button', 'Tamam').fire('click');
  assert.equal(await p, true);
  assert.equal(doc.items.get(dim).e.text, '<> (tip.)');
});

test('BUL penceresi: arama, işaretli eşleşmeleri değiştirme, tümünü değiştirme (biçim korunur)', async () => {
  const { doc, ed, msgs } = setup();
  const [a, b] = doc.addEntities('x', [
    { type: 'MTEXT', layer: '0', insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 2.5, text: '{\\C1;NYY} 3x2,5' },
    { type: 'TEXT', layer: '0', text: 'nyy', startPoint: { x: 0, y: 10 }, textHeight: 2.5 },
  ]);
  ed.run('FIND');
  const box = overlay('vc-mte');
  assert.ok(box);
  const [q, rep] = box.all().filter((e) => e.tagName === 'INPUT' && !e.attrs.type);
  q.value = 'NYY';
  box.find('button', 'Bul').fire('click');
  const rows = box.all().filter((e) => e.className === 'vc-find-row');
  assert.equal(rows.length, 2);
  rows[1].all().find((e) => e.tagName === 'INPUT').checked = false; // ikinci eşleşmeyi değiştirme
  rep.value = 'NYM';
  box.find('button', 'İşaretlileri değiştir').fire('click');
  assert.equal(doc.items.get(a).e.text, '{\\C1;NYM} 3x2,5');
  assert.equal(doc.items.get(b).e.text, 'nyy');
  box.find('button', 'Tümünü değiştir').fire('click');
  assert.equal(doc.items.get(b).e.text, 'NYM');
  assert.ok(msgs.some((m) => /değiştirildi/.test(m)));
  box.fire('keydown', { key: 'Escape' });
  assert.equal(overlay('vc-mte'), undefined);
});

test('editableKind ve komut kayıtları', () => {
  const { doc } = setup();
  assert.equal(TE.editableKind(doc, { type: 'TEXT' }), 'text');
  assert.equal(TE.editableKind(doc, { type: 'INSERT', name: 'X', attribs: [] }), null);
  assert.equal(TE.editableKind(doc, { type: 'ACAD_TABLE' }), 'table');
  doc.blocks.set('*D1', { name: '*D1', entities: [{ type: 'LINE' }] });
  assert.equal(TE.editableKind(doc, { type: 'DIMENSION', name: '*D1' }), null);
  for (const [k, v] of [['DTEXT', 'dtext'], ['MTEXT', 'mtextnew'], ['DDEDIT', 'textedit'], ['ED', 'textedit'], ['ATTEDIT', 'attedit'], ['FIND', 'findreplace'], ['BUL', 'findreplace']]) assert.equal(registry.commands[k], v);
});

test('boşaltılan yazı silinir (geri alınabilir); kilitli katmanda düzenleyici açılmaz', async () => {
  const { doc, app, msgs } = setup();
  const [t1, m1] = doc.addEntities('x', [
    { type: 'TEXT', layer: '0', text: 'NYY', startPoint: { x: 0, y: 0 }, textHeight: 2.5, rotation: 0 },
    { type: 'MTEXT', layer: '0', insertionPoint: { x: 0, y: 20, z: 0 }, textHeight: 2.5, text: '{\\C1;not}' },
  ]);
  let p = app.editEntity(t1); await tick();
  const inp = overlay('vc-dt'); inp.value = ''; inp.fire('keydown', { key: 'Enter' });
  assert.equal(await p, true);
  assert.equal(doc.items.has(t1), false);
  doc.undo();
  assert.equal(doc.items.get(t1).e.text, 'NYY');
  p = app.editEntity(m1); await tick();
  const ta = overlay('vc-mte').querySelector('textarea'); ta.value = ''; ta.fire('input');
  overlay('vc-mte').find('button', 'Tamam').fire('click');
  assert.equal(await p, true);
  assert.equal(doc.items.has(m1), false);
  doc.layers.set('0', { ...(doc.layers.get('0') || { name: '0' }), locked: true });
  assert.equal(await app.editEntity(t1), false);
  assert.equal(overlay('vc-dt'), undefined);
  assert.ok(msgs.some((m) => /kilitli/.test(m)));
});

test('boş öznitelikler listelenir ve doldurulur', async () => {
  const { doc, app, dialogs } = setup();
  const A = (tag, text) => ({ type: 'ATTRIB', tag, text });
  const [x, y] = doc.addEntities('x', [
    { type: 'INSERT', layer: '0', name: 'PANO', insertionPoint: { x: 0, y: 0, z: 0 }, attribs: [A('NO', ''), A('AD', 'x')] },
    { type: 'INSERT', layer: '0', name: 'PANO', insertionPoint: { x: 9, y: 0, z: 0 }, attribs: [A('NO', ''), A('AD', { text: '' })] },
  ]);
  for (const [id, want] of [[x, ['', 'x']], [y, ['', '']]]) {
    const p = app.editEntity(id); await tick();
    const f = dialogs.at(-1), inputs = f.all().filter((e) => e.tagName === 'INPUT');
    assert.deepEqual(inputs.map((i) => i.value), want);
    inputs[0].value = '12';
    f.find('button', 'Tamam').fire('click');
    assert.equal(await p, true);
    assert.equal(doc.items.get(id).e.attribs[0].text, '12');
  }
});

test('*U bloğu: tablo görünümlüyse tablo, değilse önceki işleyici; yazısız *T de önceki işleyici', async () => {
  const { doc, app, dialogs, prev } = setup();
  const Ln = (x0, y0, x1, y1) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
  const M = (x, y, text) => ({ type: 'MTEXT', layer: '0', insertionPoint: { x, y, z: 0 }, textHeight: 1, text });
  const set = (name, entities) => doc.blocks.set(name, { name, basePoint: { x: 0, y: 0, z: 0 }, entities });
  set('*U5', [Ln(0, 0, 5, 0)]);
  set('*U6', [Ln(0, 0, 5, 0), { type: 'TEXT', layer: '0', text: 'not', startPoint: { x: 1, y: 1 }, textHeight: 1 }]);
  set('*U7', [Ln(0, 0, 10, 0), Ln(0, 5, 10, 5), Ln(0, 10, 10, 10), Ln(0, 0, 0, 10), Ln(10, 0, 10, 10), M(1, 4, 'A1')]);
  set('*T8', [Ln(0, 0, 5, 0)]);
  const ins = (name) => ({ type: 'INSERT', layer: '0', name, insertionPoint: { x: 0, y: 0, z: 0 } });
  const [u5, u6, u7, t8] = doc.addEntities('x', ['*U5', '*U6', '*U7', '*T8'].map(ins));
  assert.deepEqual([u5, u6, u7].map((id) => TE.editableKind(doc, doc.items.get(id).e)), [null, null, 'table']);
  assert.equal(TE.editableKind(doc, { ...ins('*U6'), _table: true }), 'table');
  for (const id of [u5, u6, t8]) { await app.editEntity(id); assert.equal(prev(), id); }
  assert.equal(dialogs.length, 0);
});

test('DTEXT: stil genişlik / eğiklik kopyalanır, sabit yükseklik ve A yüksekliği sorulmaz', async () => {
  const { doc, ed } = setup();
  doc.textStyles = new Map([['DAR', { name: 'DAR', font: '', widthFactor: 0.7, obliqueAngle: 0.25, fixedHeight: 4 }]]);
  ed.run('DTEXT');
  let tool = ed.tool;
  tool.onValue('L'); tool.onValue('S'); tool.onValue('DAR');
  tool.onPoint([0, 0]); // yükseklik sorulmaz: doğrudan açı
  assert.match(tool.prompt, /açı/i);
  tool.finish(); await tick();
  let inp = overlay('vc-dt'); inp.value = 'dar'; inp.fire('keydown', { key: 'Enter' }); inp.value = ''; inp.fire('keydown', { key: 'Enter' });
  const e = [...doc.items.values()].at(-1).e;
  assert.deepEqual([e.styleName, e.textHeight, e.xScale, e.obliqueAngle], ['DAR', 4, 0.7, 0.25]);
  ed.run('DTEXT'); tool = ed.tool;
  tool.onValue('A'); tool.onPoint([10, 10]); tool.onPoint([10, 10]); // aynı nokta reddedilir
  tool.onPoint([110, 10]); await tick();
  inp = overlay('vc-dt'); assert.ok(inp, 'yükseklik ve açı sorulmadan satır kutusu');
  inp.value = 'HİZALI'; inp.fire('keydown', { key: 'Enter' }); inp.value = ''; inp.fire('keydown', { key: 'Enter' });
  const a = [...doc.items.values()].at(-1).e;
  assert.equal(a.halign, 3); assert.ok(a.textHeight > 2.5);
});

test('MTEXT düzenleyicisi: seçim yokken Kalın, sonra yazılan metin kalın', async () => {
  const { doc, app } = setup();
  const [id] = doc.addEntities('x', [{ type: 'MTEXT', layer: '0', insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 2.5, text: 'ab ' }]);
  const p = app.editEntity(id); await tick();
  const box = overlay('vc-mte'), ta = box.querySelector('textarea');
  box.find('button', 'B').fire('click');
  assert.ok(box.find('button', 'B').classList.contains('on'));
  ta.value = 'ab c'; ta.setSelectionRange(4, 4); ta.fire('input');
  box.find('button', 'Tamam').fire('click');
  assert.equal(await p, true);
  assert.equal(doc.items.get(id).e.text, 'ab {\\fArial|b1|i0;c}');
});

test('BUL penceresi: 1000 üstü eşleşmede işaretliler yalnız listelenenler', async () => {
  const { doc, ed } = setup();
  doc.addEntities('x', Array.from({ length: 1005 }, (_, i) => ({ type: 'TEXT', layer: '0', text: 'NYY', startPoint: { x: 0, y: i * 5 }, textHeight: 2.5 })));
  ed.run('FIND');
  const box = overlay('vc-mte');
  const [q, rep] = box.all().filter((e) => e.tagName === 'INPUT' && !e.attrs.type);
  q.value = 'NYY'; rep.value = 'NYM';
  box.find('button', 'Bul').fire('click');
  const cbs = box.all().filter((e) => e.className === 'vc-find-row').map((r) => r.all().find((e) => e.tagName === 'INPUT'));
  assert.equal(cbs.length, 1000);
  cbs.slice(1).forEach((c) => { c.checked = false; });
  box.find('button', 'İşaretlileri değiştir').fire('click');
  assert.equal([...doc.items.values()].filter((it) => it.e.text === 'NYM').length, 1);
  box.fire('keydown', { key: 'Escape' });
});

test('MTEXT düzenleyici: devingen sütun ve elle verilen yükseklikler metin düzenlemede korunur; stil, yaslama, satır aralığı', async () => {
  const { doc, app } = setup();
  doc.textStyles.set('NOTLAR', { name: 'Notlar', font: 'arial.ttf', widthFactor: 1 });
  const [id] = doc.addEntities('x', [{ type: 'MTEXT', layer: '0', insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 2.5, rectWidth: 40, attachmentPoint: 1, text: 'bir iki', columnType: 2, columnGutter: 5, columnWidth: 40, columnHeights: [30, 20] }]);
  let p = app.editEntity(id); await tick();
  let box = overlay('vc-mte'), ta = box.querySelector('textarea');
  ta.value = 'bir iki üç'; ta.fire('input');
  box.find('button', 'Tamam').fire('click');
  assert.equal(await p, true);
  let e = doc.items.get(id).e;
  assert.equal(e.text, 'bir iki üç');
  assert.equal(e.columnType, 2); assert.deepEqual(e.columnHeights, [30, 20]); assert.equal(e.columnWidth, 40);
  p = app.editEntity(id); await tick();
  box = overlay('vc-mte');
  const sel = (title) => box.all().find((x) => x.tagName === 'SELECT' && x.attrs.title === title);
  sel('Yazı stili').value = 'Notlar'; sel('Yazı yaslaması').value = '5'; sel('Satır aralığı türü').value = '2'; sel('Sütun türü').value = '0';
  box.find('button', 'Tamam').fire('click');
  assert.equal(await p, true);
  e = doc.items.get(id).e;
  assert.equal(e.styleName, 'Notlar'); assert.equal(e.attachmentPoint, 5); assert.equal(e.lineSpacingStyle, 2); assert.equal(e.columnType, undefined);
});

test('alanlı yazı düzenlenince alan kaybolmaz: düzenleyici şablonu gösterir, değer hemen hesaplanır', async () => {
  const { doc, app } = setup();
  const [id] = doc.addEntities('x', [{ type: 'MTEXT', layer: '0', insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 2.5, attachmentPoint: 1, text: 'Sonuç: 5', _fld: 'Sonuç: %<HESAP:2+3>%', _fldv: 'Sonuç: 5' }]);
  const p = app.editEntity(id); await tick();
  const box = overlay('vc-mte'), ta = box.querySelector('textarea');
  assert.equal(ta.value, 'Sonuç: %<HESAP:2+3>%');
  ta.value = 'Toplam: %<HESAP:2+3>%'; ta.fire('input');
  box.find('button', 'Tamam').fire('click');
  assert.equal(await p, true);
  const e = doc.items.get(id).e;
  assert.equal(e._fld, 'Toplam: %<HESAP:2+3>%');
  assert.match(e.text, /^Toplam: 5/);
});

test('VCANNONEW: DTEXT ve MTEXT yüksekliği kâğıt mm sayılır; satır aralığı ve sütun genişliği yazılan boydadır', async () => {
  await import('../src/ext/annoscale.js');
  const A = await import('../src/annoscale.js');
  const { doc, ed, app } = setup();
  app.textHeight = 7; ed.defaultTextHeight = () => app.textHeight;
  A.setCannoscale(doc, '1:50'); A.cfgRef(doc).newAnno = 1;
  ed.run('DTEXT');
  const tool = ed.tool;
  tool.onValue('L'); tool.onPoint([0, 0]);
  assert.match(tool.prompt, /[Kk]âğıt.*<2.5>/);
  tool.onValue('5'); tool.finish(); await tick();
  const inp = overlay('vc-dt');
  for (const v of ['bir', 'iki', '']) { inp.value = v; inp.fire('keydown', { key: 'Enter' }); }
  const T = [...doc.items.values()].map((it) => it.e);
  assert.deepEqual(T.map((e) => [e.textHeight, e._anno.paper.h]), [[250, 5], [250, 5]]);
  assert.ok(Math.abs(T[0].startPoint.y - T[1].startPoint.y - 250 * 5 / 3) < 1e-6, 'satır aralığı 5/3 × yükseklik');
  assert.equal(A.cfgOf(doc).textH, 5); assert.equal(app.textHeight, 7, 'model yazı yüksekliği bozulmaz');
  ed.run('MTEXT');
  ed.tool.onPoint([0, 1000]); ed.tool.onPoint([2000, 0]); await tick();
  const box = overlay('vc-mte'), ta = box.querySelector('textarea');
  ta.value = 'not'; ta.fire('input'); box.find('button', 'Tamam').fire('click'); await tick();
  const m = [...doc.items.values()].at(-1).e;
  assert.deepEqual([m.type, m.textHeight, m.rectWidth, m._anno.paper], ['MTEXT', 250, 2000, { h: 5, w: 40 }]);
});

test('VCANNONEW: ADDSELECTED kaynağın yüksekliğini önerir; ölçek değişince DTEXT son yazının altına aynı kâğıt boyunda devam eder', async () => {
  await import('../src/ext/annoscale.js');
  const A = await import('../src/annoscale.js');
  const { doc, ed, app } = setup();
  app.textHeight = 7; ed.defaultTextHeight = Object.assign(() => 300, { fromSource: true });
  A.setCannoscale(doc, '1:50'); A.cfgRef(doc).newAnno = 1;
  const type = async (...v) => { const inp = overlay('vc-dt'); for (const x of [...v, '']) { inp.value = x; inp.fire('keydown', { key: 'Enter' }); } await tick(); };
  const last = () => [...doc.items.values()].at(-1).e;
  ed.run('DTEXT'); ed.tool.onValue('L'); ed.tool.onPoint([0, 0]);
  assert.match(ed.tool.prompt, /<6>/);
  ed.tool.finish(); ed.tool.finish(); await tick(); await type('bir');
  assert.equal(last().textHeight, 300);
  ed.defaultTextHeight = () => 7;
  A.setCannoscale(doc, '1:100');
  ed.run('DTEXT'); ed.tool.finish(); await tick(); await type('iki');
  assert.equal(last().textHeight, 600); assert.equal(last()._anno.paper.h, 6);
});
