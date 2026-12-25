// Ek açıklama, 4. inceleme: boş alan / boş değer, atlanan nesnelerin bildirilmesi, ayarsız çizim, ölçek adı yuvarlaması, NOT aracı
import test from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { loadExtensions } from './roundtrip/harness.js';
import { registry, setHost } from '../src/ext-api.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import * as A from '../src/annoscale.js';
import { saveReport, saveHasIssues } from '../src/lossreport.js';
import { lossLines } from '../src/savefmt.js';
import { applyScaleList } from '../src/anno/scales.js';
import { DEFAULT_SCALES, sanitizeList } from '../src/scalelist.js';
import { planInsert, makeAttdef, syncChanges } from '../src/block/core.js';
import { Editor } from '../src/editor.js';
import { buildMLeader } from '../src/mleader.js';

await loadExtensions();
const X = await import('../src/ext/annoscale.js');
const P = (x, y) => ({ x, y, z: 0 });
const text = (x = 0, h = 250) => ({ type: 'TEXT', layer: '0', text: 'YAZI', startPoint: P(x, 0), textHeight: h, rotation: 0, styleName: 'Standard' });
const line = () => ({ type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(10, 0) });
const E = (d) => [...d.items.values()][0].e;

/** En küçük sahte arayüz */
function el(tag, attrs, ...kids) {
  const e = { tag, attrs: attrs || {}, kids: [], style: {}, on: {}, value: attrs?.value ?? '', checked: !!attrs?.checked, textContent: '',
    append(...k) { this.kids.push(...k.flat()); }, replaceChildren(...k) { this.kids = k; }, addEventListener(n, f) { this.on[n] = f; }, focus() {}, classList: { toggle() {}, add() {}, remove() {} } };
  e.append(...kids);
  return e;
}
const walk = (e, out = []) => { if (e && typeof e === 'object') { out.push(e); for (const k of e.kids || []) walk(k, out); } return out; };
function host(doc) {
  const msgs = [], forms = [];
  const H = { h: el, modelDoc: doc, doc, app: { message: (m, bad) => msgs.push([m, !!bad]) }, editor: { doc, sel: new Set(), tool: null },
    openDlg: (build) => new Promise((res) => { const f = el('form'); f.closed = false; build(f, res, () => { f.closed = true; }); forms.push(f); }) };
  setHost(H);
  return { H, msgs, forms };
}
const button = (f, s) => walk(f).find((e) => e.tag === 'button' && e.kids.includes(s));

test('0/1 sistem değişkenleri boş ya da kesirli değeri 0 saymaz', () => {
  for (const n of ['ANNOAUTOSCALE', 'ANNOALLVISIBLE', 'VCANNONEW', 'SELECTIONANNODISPLAY']) {
    const f = registry.sysvars[n].normalize;
    for (const v of ['', '  ', 0.4, '0,4', null]) assert.throws(() => f(v), /0 ya da 1/, `${n} ${JSON.stringify(v)}`);
    assert.deepEqual([f('0'), f('1'), f(1), f(0n)], [0, 1, 1, 0]);
  }
});

test('Ayarı yazılmamış çizim: açıklayıcı blok eklenince geçerli ölçek çizime yazılır; 1:100 listeden silinince geçerli ölçek değişmez', () => {
  const d = new CadDocument(), blk = { name: 'B', basePoint: P(0, 0), annotative: true, entities: [line()] };
  d.blocks.set('B', blk);
  d.addEntities('ekle', planInsert(d, 'B', { pt: [0, 0] }).entities);
  assert.equal(d.annoscale?.cur, '1:100');
  assert.match(writeDxf2004(d), /CANNOSCALE/);
  const d2 = new CadDocument(); d2.blocks.set('B', blk);
  d2.addEntities('ekle', planInsert(d2, 'B', { pt: [0, 0] }).entities); delete d2.annoscale; // eski dosya
  const l = sanitizeList([{ paper: 1, drawing: 1 }, { paper: 1, drawing: 50 }]);
  applyScaleList(d2, l, l.map((s) => [s.name, s.name]));
  assert.equal(A.curN(d2), 100); assert.equal(E(d2).xScale, 100);
});

test('Silinen 3:5 ölçeği 1:N adına çevrilince nesne geçerli ölçeğini desteklemeye devam eder', () => {
  const d = new CadDocument();
  d._scaleList = sanitizeList([...DEFAULT_SCALES, { name: 'Özel', paper: 3, drawing: 5 }]);
  A.setCannoscale(d, 'Özel'); const [id] = d.addEntities('x', [text()]); X.setAnnotative(d, [id], true);
  applyScaleList(d, DEFAULT_SCALES.map((s) => ({ ...s })), DEFAULT_SCALES.map((s) => [s.name, s.name]));
  A.setAllVis(d, null, 0);
  assert.ok(d.isVisible(d.items.get(id)));
  assert.equal(A.nameOfN(d, 37), '1:37'); assert.equal(A.nameOfN(d, 1 / 3), '3:1');
  for (const N of [5 / 3, 1000 / 7, 0.123456789]) assert.ok(Math.abs(A.nOfName(d, A.nameOfN(d, N)) / N - 1) < 1e-8, String(N));
});

test('Ek açıklamalı öznitelikleri kalmayan ekleme ek açıklamalı sayılmaz (kâğıt yüksekliği NaN olmaz, öteki öznitelik büyümez)', () => {
  const d = new CadDocument(); A.setCannoscale(d, '1:100');
  const a = makeAttdef({ tag: 'A', pt: [1, 1], height: 250, value: 'v' }), b = makeAttdef({ tag: 'B', pt: [1, 500], height: 250, value: 'w' });
  A.makeAnno(d, a);
  d.blocks.set('B', { name: 'B', basePoint: P(0, 0), entities: [line(), a, b] });
  d.addEntities('ekle', planInsert(d, 'B', { pt: [0, 0] }).entities);
  assert.ok(A.paperHeight(E(d)) > 0);
  a.flags = 2; // A sabit yapıldı: ATTSYNC eklemeden kaldırır
  d.commit('ATTSYNC', syncChanges(d, 'B'));
  assert.deepEqual(E(d).attribs.map((x) => x.tag), ['B']);
  assert.equal(E(d)._anno, undefined);
  A.setCannoscale(d, '1:50');
  const h = (x) => x.textHeight ?? x.text.textHeight;
  assert.equal(h(E(d).attribs[0]), 250);
});

test('CANNOSCALE diyaloğu: boş kâğıt yüksekliği kabul edilmez; değişiklik yapılmadan Tamam nesneleri değiştirmez', () => {
  const d = new CadDocument(), { msgs, forms } = host(d);
  A.setCannoscale(d, '3:5'); const [id] = d.addEntities('x', [text()]); X.setAnnotative(d, [id], true);
  const steps = d.undoStack.length, before = JSON.stringify(d.items.get(id).e);
  X.annoScaleDialog();
  const nums = walk(forms[0]).filter((e) => e.attrs?.type === 'number');
  const old = nums[0].value; nums[0].value = '';
  button(forms[0], 'Tamam').attrs.onclick();
  assert.equal(forms[0].closed, false); assert.ok(msgs.at(-1)[1]); assert.equal(A.cfgOf(d).textH, 2.5);
  nums[0].value = old; button(forms[0], 'Tamam').attrs.onclick();
  assert.equal(forms[0].closed, true);
  assert.equal(d.undoStack.length, steps); assert.equal(JSON.stringify(d.items.get(id).e), before);
});

test('ANNOTATIVE ve ölçek çıkarma atlanan nesneleri bildirir', () => {
  const d = new CadDocument(), { msgs } = host(d);
  const ids = d.addEntities('x', [text(), text(10), line()]);
  const ed = { doc: d, sel: new Set(ids), setPrompt() {}, finishTool() {} };
  registry.tools.annotative(ed).finish();
  assert.match(msgs.at(-1)[0], /^2 nesne.*1 nesne atlandı/);
  X.editObjectScales(d, [ids[0]], { add: ['1:50'] });
  assert.equal(X.changeObjectScale(d, ids, '1:100', false), 1);
  assert.match(msgs.at(-1)[0], /1 nesneden çıkarıldı.*1 nesnede tek ölçek/);
});

test('NOT aracı (VCANNONEW) kâğıt yüksekliğini model yazı yüksekliğine sızdırmaz', async () => {
  const d = new CadDocument(), { H } = host(d);
  A.setCannoscale(d, '1:50'); A.cfgRef(d).newAnno = 1;
  const app = H.app; app.textHeight = 100; app.askText = async (o) => ({ text: 'not', height: o.height, rotation: 0 });
  X.wrapAskText(H);
  const canvas = { parentElement: el('div'), style: {}, clientWidth: 800, clientHeight: 600, addEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600 }), setPointerCapture() {}, focus() {} };
  const renderer = { canvas, selection: new Set(), W: 800, H: 600, view: { s: 1, cx: 0, cy: 0 }, scale: 1, ox: 0, oy: 0, request() {}, requestOverlay() {}, toWorld: (x, y) => [x, -y], toScreen: (x, y) => [x, -y], viewRect: () => [0, 0, 800, 600] };
  const ed = H.editor = new Editor(Object.assign(app, { doc: d, renderer, prompt() {}, onSelection() {}, onTool() {}, toggle() {} }));
  ed.run('note'); ed.tool.onPoint([0, 0]); ed.tool.pts.push([500, 500]);
  await ed.tool.finish();
  const e = E(d);
  assert.ok(A.isAnno(e)); assert.equal(e.textHeight, 125);
  assert.equal(app.textHeight, 100);
});

test('DXF kaydında ek açıklaması düşecek ölçü kayıp raporunda bildirilir; yazı bildirilmez', () => {
  const d = new CadDocument(); A.setCannoscale(d, '1:100');
  const dim = { type: 'DIMENSION', _native: true, layer: '0', dimensionType: 1, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(5000, 0), definitionPoint: P(5000, 800), text: '', _dimTxt: 250, _dimAsz: 250, _prec: 0 };
  const ids = d.addEntities('x', [text(), dim]);
  assert.equal(saveReport(d).anno, undefined);
  X.setAnnotative(d, ids, true);
  const r = saveReport(d);
  assert.equal(r.anno, 1); assert.ok(saveHasIssues(r));
  assert.match(lossLines(r).changed.at(-1), /ek açıklama.*1/);
});

test('Kayıp raporu yalnız gerçekten düşen ek açıklamayı sayar: ilişkili ölçü ve yerel MLEADER DXF\'te kalır, DWG R2000\'de düşer', () => {
  const d = new CadDocument(); A.setCannoscale(d, '1:100');
  const dim = { type: 'DIMENSION', _native: true, layer: '0', dimensionType: 1, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(5000, 0), definitionPoint: P(5000, 800), text: '', _dimTxt: 250, _dimAsz: 250, _prec: 0 };
  d.addEntities('l', [{ ...line(), endPoint: P(5000, 0) }]);
  const uid = E(d).uid, ref = (i) => ({ u: uid, s: 'e', i });
  const ml = buildMLeader({ landing: [1000, 1000], leaders: [[[0, 0]]], text: 'not', h0: 250, props: { layer: '0' } });
  X.setAnnotative(d, d.addEntities('x', [{ ...dim, _dassoc: { v: 1, r: [ref(0), ref(1)] } }, ml]), true);
  assert.equal(saveReport(d).anno, undefined);
  assert.equal(saveReport(d, { mleaderNative: false }).anno, 1);
  assert.equal(saveReport(d, { dwg: true }).anno, 2);
});
