// Geri alma bellek bütçesi (UNDOMEM) ve UNDO seçenekleri (BEgin/End, Mark/Back, sayı, Control):
// 200 adım sınırı kalktı; en eski adımlar yalnız bütçe aşılınca atılır; geri al / yinele anlamı değişmez.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CadDocument, translate } from '../src/document.js';
import { Lisp, show } from '../src/lisp.js';
import { CommandEngine } from '../src/cmdengine.js';
import { createGroup } from '../src/groups.js';
import {
  MB, UNDOMEM_DEFAULT_MB, SAMPLE_LIMIT, undoSettings, estimateBytes, opBytes, trimUndo, undoStats, parseUndoMem, setUndoBudget,
  formatBytes, undoBegin, undoEnd, isGroupOpen, undoMark, undoBack, hasMark, undoNumber, setUndoControl, undoCtl,
  parseUndoOption, parseControlOption, parseOnOff, runUndoTokens,
} from '../src/undomem.js';
import { budget } from './_env.js';

// tüm eklentiler main.js'teki gibi yüklü (src/ext/undo.js dahil)
const EXT_DIR = new URL('../src/ext/', import.meta.url);
for (const f of fs.readdirSync(EXT_DIR).filter((x) => x.endsWith('.js')).sort()) await import(new URL(f, EXT_DIR));
const { undoTool, undoMemTool, installUndoLisp, statusText } = await import('../src/ext/undo.js');

afterEach(() => { undoSettings.budget = UNDOMEM_DEFAULT_MB * MB; undoSettings.control = 'ALL'; undoSettings.auto = true; });

const line = (x, y, len = 10, extra = {}) => ({ type: 'LINE', layer: '0', startPoint: { x, y, z: 0 }, endPoint: { x: x + len, y, z: 0 }, ...extra });
const snap = (doc) => JSON.stringify({ order: doc.order.map((id) => [id, doc.items.get(id).e]), styles: [...doc.textStyles.entries()], groups: [...doc.groups.values()].map((g) => [g.name, [...g.ids]]) });
/** n adım işlem yapar, her adımdan sonraki durumu döner (snaps[0] = başlangıç) */
function steps(doc, n, mk = (i) => line(i * 20, 0)) {
  const snaps = [snap(doc)];
  for (let i = 0; i < n; i++) {
    if (i % 3 === 2 && doc.order.length) doc.transformIds(`Taşı ${i}`, [doc.order[doc.order.length - 1]], translate(1, 1));
    else doc.addEntities(`Ekle ${i}`, [mk(i)]);
    snaps.push(snap(doc));
  }
  return snaps;
}

// ---------------- 200 adım sınırı kalktı ----------------
test('200 adımdan fazlası geri alınır ve yinelenir (varsayılan 256 MB bütçe)', () => {
  const doc = new CadDocument();
  const snaps = steps(doc, 650);
  assert.equal(doc.undoStack.length, 650, 'hiçbir adım atılmadı');
  assert.equal(undoStats(doc).evicted, 0);
  for (let k = 650; k > 0; k--) { assert.equal(snap(doc), snaps[k], `geri al öncesi ${k}`); assert.ok(doc.undo()); }
  assert.equal(snap(doc), snaps[0]);
  assert.equal(doc.undo(), null);
  for (let k = 1; k <= 650; k++) { assert.ok(doc.redo()); assert.equal(snap(doc), snaps[k], `yinele ${k}`); }
  assert.equal(doc.redo(), null);
  // ortada yeni işlem yinele yığınını boşaltır (değişmeyen anlam)
  for (let i = 0; i < 10; i++) doc.undo();
  doc.addEntities('yeni', [line(0, 500)]);
  assert.equal(doc.redoStack.length, 0);
  assert.equal(doc.undoStack.length, 641);
});

// ---------------- Bellek kestirimi ----------------
test('estimateBytes: türler, paylaşılan başvuru, döngü, typed dizi', () => {
  assert.equal(estimateBytes(1.5), 8);
  assert.equal(estimateBytes('abcd'), 16 + 8);
  const p = { x: 1, y: 2, z: 3 };
  assert.equal(estimateBytes(p), 24 + 3 * 16);
  const shared = estimateBytes({ a: p, b: p });
  assert.equal(shared, 24 + 2 * 8 + estimateBytes(p) + 8, 'paylaşılan nesne bir kez sayılır');
  const cyc = { n: 1 }; cyc.self = cyc;
  assert.ok(Number.isFinite(estimateBytes(cyc)));
  assert.equal(estimateBytes(new Float64Array(1000)), 64 + 8000);
  assert.ok(estimateBytes([1, 2, 3]) === 16 + 3 * 8 + 3 * 8);
  assert.ok(estimateBytes(new Map([['a', 1]])) > 32);
  assert.ok(estimateBytes({ big: 'x'.repeat(100000) }) > 200000);
  assert.ok(estimateBytes(() => 1) === 64);
  assert.equal(estimateBytes(null), 8);
  assert.ok(estimateBytes(10n) >= 16);
});

test('opBytes: önbellekli, JSON\'a girmez, büyük adım örneklemesi tam ölçüme yakın', () => {
  const doc = new CadDocument();
  doc.addEntities('a', [line(0, 0)]);
  const op = doc.undoStack[0];
  const b = opBytes(op);
  assert.ok(b > 100 && b < 5000, `küçük adım ${b}`);
  assert.equal(opBytes(op), b);
  assert.ok(!JSON.stringify(op).includes('undoBytes'));
  assert.deepEqual(Object.keys(op).sort(), ['changes', 'hooks', 'label']);
  // örnekleme: farklı boyutlu nesneler (her 7.'si büyük polyline)
  const mk = (i) => (i % 7 === 0 ? { type: 'LWPOLYLINE', layer: '0', vertices: Array.from({ length: 40 }, (_, k) => ({ x: k, y: i })) } : line(i, i));
  const N = SAMPLE_LIMIT * 3 + 17;
  const big = { label: 'büyük', changes: Array.from({ length: N }, (_, i) => ({ id: i, before: null, after: mk(i) })), hooks: null };
  const exact = 64 + estimateBytes('büyük') + estimateBytes(big.changes);
  const t = performance.now();
  const est = opBytes(big);
  const ms = performance.now() - t;
  assert.ok(Math.abs(est - exact) / exact < 0.1, `örnek ${est} / tam ${exact}`);
  assert.ok(ms < budget(500), `kestirim süresi ${ms.toFixed(0)} ms`);
  // kanca ipucu
  const withHint = { label: 'x', changes: [], hooks: { bytes: 5 * MB, undo() {}, redo() {} } };
  assert.ok(opBytes(withHint) > 5 * MB);
});

// ---------------- Bütçe ve atma ----------------
test('bütçe aşılınca en eski adımlar atılır; kalanlar geri alınır, yinele çalışır', () => {
  const doc = new CadDocument();
  // ~10 KB'lık adımlar: uzun metin özelliği
  const mk = (i) => line(i * 20, 0, 10, { _note: `${i}:`.padEnd(5000, '#') });
  const per = (() => { const d = new CadDocument(); d.addEntities('ölç', [mk(0)]); return opBytes(d.undoStack[0]); })();
  doc.undoBudget = Math.floor(per * 30.5);
  const snaps = steps(doc, 120, mk);
  const st = undoStats(doc);
  assert.ok(st.undoBytes <= doc.undoBudget, `toplam ${st.undoBytes} ≤ bütçe ${doc.undoBudget}`);
  assert.ok(doc.undoStack.length >= 15 && doc.undoStack.length < 120, `kalan ${doc.undoStack.length}`);
  assert.equal(st.evicted + doc.undoStack.length, 120, 'atılan + kalan = toplam');
  assert.equal(doc.undoStack.at(-1).label, 'Taşı 119', 'en yeni korunur');
  const kept = doc.undoStack.length;
  for (let k = 120; k > 120 - kept; k--) { assert.equal(snap(doc), snaps[k]); assert.ok(doc.undo()); }
  assert.equal(snap(doc), snaps[120 - kept], 'en eski kalan adımın öncesine dönüldü');
  assert.equal(doc.undo(), null, 'atılan adımlar geri alınamaz');
  for (let k = 120 - kept + 1; k <= 120; k++) { assert.ok(doc.redo()); assert.equal(snap(doc), snaps[k]); }
});

test('tek başına bütçeden büyük adım tutulur; UNDOMEM küçülünce mevcut geçmiş kırpılır', () => {
  const doc = new CadDocument();
  doc.undoBudget = 1000;
  doc.addEntities('a', [line(0, 0, 10, { s: 'x'.repeat(4000) })]);
  doc.addEntities('b', [line(0, 10, 10, { s: 'y'.repeat(4000) })]);
  assert.equal(doc.undoStack.length, 1);
  assert.equal(doc.undoStack[0].label, 'b');
  assert.equal(doc.undo(), 'b');
  assert.equal(doc.redo(), 'b');
  delete doc.undoBudget;
  for (let i = 0; i < 50; i++) doc.addEntities('c' + i, [line(i, 20, 5, { s: 'z'.repeat(20000) })]); // ≈40 KB/adım
  assert.equal(doc.undoStack.length, 51);
  assert.equal(setUndoBudget(1 * MB, doc), true);
  assert.ok(doc.undoStack.length < 51 && doc.undoStack.length >= 20, `kırpıldı: ${doc.undoStack.length}`);
  assert.ok(undoStats(doc).undoBytes <= 1 * MB);
  assert.equal(doc.undoStack.at(-1).label, 'c49');
  assert.equal(setUndoBudget(0, doc), false);
  assert.equal(setUndoBudget(1e15, doc), false);
  assert.equal(undoSettings.budget, 1 * MB);
});

test('parseUndoMem / formatBytes', () => {
  assert.equal(parseUndoMem('256'), 256 * MB);
  assert.equal(parseUndoMem('512MB'), 512 * MB);
  assert.equal(parseUndoMem(' 1,5 GB '), 1536 * MB);
  assert.equal(parseUndoMem('2g'), 2048 * MB);
  assert.equal(parseUndoMem('2048K'), 2 * MB);
  assert.equal(parseUndoMem(128), 128 * MB);
  assert.equal(parseUndoMem(64n), 64 * MB);
  for (const bad of ['0', '-5', 'abc', '', '100000', '0.5', '1TB', null, undefined, NaN]) assert.equal(parseUndoMem(bad), null, String(bad));
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1,5 KB');
  assert.equal(formatBytes(256 * MB), '256 MB');
  assert.equal(formatBytes(1.5 * 1024 * MB), '1,5 GB');
});

// ---------------- BEgin / End ----------------
test('UNDO BEgin/End: aradaki işlemler (kancalı adımlar dahil) tek adımda geri alınır ve yinelenir', () => {
  const doc = new CadDocument();
  const [a] = doc.addEntities('ilk', [line(0, 0)]);
  const s0 = snap(doc);
  undoBegin(doc);
  assert.ok(isGroupOpen(doc));
  const [b] = doc.addEntities('ekle', [line(0, 50)]);
  doc.transformIds('Taşı', [a, b], translate(5, 5));
  const old = new Map(doc.textStyles), after = new Map(old); after.set('ROMANS', { name: 'ROMANS', font: 'romans.shx' });
  const set = (m) => { doc.textStyles.clear(); for (const [k, v] of m) doc.textStyles.set(k, { ...v }); };
  set(after); doc.commit('Yazı stilleri', [], { undo: () => set(old), redo: () => set(after) });
  createGroup(doc, { name: 'G1', ids: [a, b] });
  doc.deleteIds('Sil', [a]);
  const s1 = snap(doc);
  const op = undoEnd(doc);
  assert.ok(!isGroupOpen(doc));
  assert.equal(doc.undoStack.length, 2, 'ilk + grup');
  assert.equal(op, doc.undoStack[1]);
  assert.match(op.label, /^Grup: ekle, Taşı, Yazı stilleri \(\+2\)$/);
  assert.equal(op.ops.length, 5);
  assert.ok(opBytes(op) >= op.ops.reduce((s, o) => s + opBytes(o), 0));
  assert.equal(doc.undo(), op.label);
  assert.equal(snap(doc), s0);
  assert.equal(doc.redo(), op.label);
  assert.equal(snap(doc), s1);
  assert.equal(doc.undo(), op.label);
  assert.equal(doc.undo(), 'ilk');
  assert.equal(doc.redo(), 'ilk');
  assert.equal(doc.redo(), op.label);
  assert.equal(snap(doc), s1);
});

test('BEgin/End kenar durumları: boş grup, tek adım, iç içe Begin, grup içinde geri al, yeniden yükleme', () => {
  const doc = new CadDocument();
  undoBegin(doc); assert.equal(undoEnd(doc), null); assert.equal(doc.undoStack.length, 0);
  assert.equal(undoEnd(doc), null, 'açık grup yokken End');
  undoBegin(doc); doc.addEntities('tek', [line(0, 0)]);
  const one = undoEnd(doc); assert.equal(one.label, 'tek'); assert.equal(one.ops, undefined, 'tek adım sarılmaz');
  // iç içe Begin: önceki grup kapanır
  undoBegin(doc); doc.addEntities('a1', [line(0, 10)]); doc.addEntities('a2', [line(0, 20)]);
  undoBegin(doc); doc.addEntities('b1', [line(0, 30)]); doc.addEntities('b2', [line(0, 40)]);
  undoEnd(doc);
  assert.deepEqual(doc.undoStack.map((o) => o.label), ['tek', 'Grup: a1, a2', 'Grup: b1, b2']);
  // grup içinde grup öncesi adımı geri al, sonra yeni işlem: yalnız yeni işlemler gruplanır
  undoBegin(doc);
  doc.addEntities('c1', [line(0, 50)]);
  doc.undo(); doc.undo(); // c1 ve grup öncesi "Grup: b1, b2"
  const sBefore = snap(doc);
  doc.addEntities('c2', [line(0, 60)]); doc.addEntities('c3', [line(0, 70)]);
  const g = undoEnd(doc);
  assert.equal(g.label, 'Grup: c2, c3');
  assert.deepEqual(doc.undoStack.map((o) => o.label), ['tek', 'Grup: a1, a2', 'Grup: c2, c3']);
  doc.undo(); assert.equal(snap(doc), sBefore);
  // yükleme: açık grup geçersizleşir
  undoBegin(doc);
  doc.load({ layers: [], blocks: [], entities: [], header: {} }, 'yeni');
  assert.equal(isGroupOpen(doc), false);
  doc.addEntities('x', [line(0, 0)]);
  assert.equal(undoEnd(doc), null);
  assert.equal(doc.undoStack.length, 1);
});

test('açık grup içinde bütçe atması grubu bozmaz', () => {
  const doc = new CadDocument();
  const mk = (i) => line(i, 0, 5, { s: 'q'.repeat(3000) });
  for (let i = 0; i < 10; i++) doc.addEntities('ön' + i, [mk(i)]);
  doc.undoBudget = opBytes(doc.undoStack[0]) * 6.5;
  undoBegin(doc);
  for (let i = 0; i < 4; i++) doc.addEntities('g' + i, [mk(100 + i)]);
  const op = undoEnd(doc);
  assert.equal(op.label, 'Grup: g0, g1, g2 (+1)');
  assert.equal(doc.undoStack.at(-1), op);
  assert.ok(doc.undoStack.every((o) => o === op || /^ön/.test(o.label)));
});

// ---------------- Mark / Back / sayı ----------------
test('UNDO Mark/Back: işarete kadar geri alır; işaret yoksa tümü; boş yığında işaret', () => {
  const doc = new CadDocument();
  const snaps = steps(doc, 3);
  undoMark(doc);
  assert.ok(hasMark(doc));
  steps(doc, 5);
  let r = undoBack(doc);
  assert.equal(r.count, 5); assert.equal(r.mark, true);
  assert.equal(snap(doc), snaps[3]);
  assert.ok(!hasMark(doc), 'işaret tüketildi');
  r = undoBack(doc);
  assert.equal(r.count, 3); assert.equal(r.mark, false);
  assert.equal(snap(doc), snaps[0]);
  // yinele işaretlerden bağımsız çalışır
  for (let i = 0; i < 3; i++) assert.ok(doc.redo());
  assert.equal(snap(doc), snaps[3]);
  // boş yığın işareti
  const d2 = new CadDocument();
  undoMark(d2); assert.ok(hasMark(d2));
  steps(d2, 4);
  r = undoBack(d2); assert.equal(r.count, 4); assert.equal(r.mark, true);
  assert.ok(!hasMark(d2));
  // iki işaret: Back en yakınına döner
  const d3 = new CadDocument();
  steps(d3, 1); undoMark(d3); steps(d3, 2); undoMark(d3); steps(d3, 2);
  assert.equal(undoBack(d3).count, 2); assert.equal(undoBack(d3).count, 2); assert.equal(d3.undoStack.length, 1);
  // sayı
  const d4 = new CadDocument();
  steps(d4, 6);
  assert.deepEqual(undoNumber(d4, 4), ['Taşı 5', 'Ekle 4', 'Ekle 3', 'Taşı 2']);
  assert.equal(undoNumber(d4, 100).length, 2);
  assert.deepEqual(undoNumber(d4, 1), []);
});

// ---------------- Control ----------------
test('UNDO Control: One yalnız son adımı tutar, None geçmişi siler ve kaydetmez, All geri getirir', () => {
  const doc = new CadDocument();
  steps(doc, 5);
  assert.equal(undoCtl(doc), 1 | 4);
  setUndoControl('ONE', doc);
  assert.equal(doc.undoStack.length, 1);
  assert.equal(undoCtl(doc) & 2, 2);
  doc.addEntities('x', [line(0, 0)]); doc.addEntities('y', [line(0, 0)]);
  assert.deepEqual(doc.undoStack.map((o) => o.label), ['y']);
  setUndoControl('NONE', doc);
  assert.equal(undoCtl(doc), 0);
  assert.equal(doc.undoStack.length, 0);
  doc.addEntities('z', [line(0, 0)]);
  assert.equal(doc.undoStack.length, 0);
  assert.equal(doc.undo(), null);
  setUndoControl('ALL', doc);
  doc.addEntities('w', [line(0, 0)]);
  assert.equal(doc.undo(), 'w');
  assert.equal(setUndoControl('XYZ', doc), false);
  undoBegin(doc); assert.equal(undoCtl(doc) & 8, 8); undoEnd(doc);
});

// ---------------- Seçenek ayrıştırma ----------------
test('parseUndoOption / parseControlOption / parseOnOff: AutoCAD harfleri ve Türkçe karşılıklar', () => {
  const k = (s) => parseUndoOption(s)?.kind ?? null;
  assert.deepEqual(parseUndoOption(''), { kind: 'number', n: 1 });
  assert.deepEqual(parseUndoOption(undefined), { kind: 'number', n: 1 });
  assert.deepEqual(parseUndoOption('5'), { kind: 'number', n: 5 });
  assert.deepEqual(parseUndoOption(3n), { kind: 'number', n: 3 });
  assert.deepEqual(parseUndoOption(0), { kind: 'number', n: 1 });
  for (const s of ['BE', '_BE', 'begin', '_.Begin', 'BAŞLA', 'basla']) assert.equal(k(s), 'begin', s);
  for (const s of ['E', '_E', 'END', 'bitir', 'SON']) assert.equal(k(s), 'end', s);
  for (const s of ['M', '_M', 'mark', 'İŞARET', 'isaret']) assert.equal(k(s), 'mark', s);
  for (const s of ['B', '_B', 'back', 'GERİ', 'geri']) assert.equal(k(s), 'back', s);
  for (const s of ['A', 'AUTO', 'otomatik']) assert.equal(k(s), 'auto', s);
  for (const s of ['C', 'CONTROL', 'denetim']) assert.equal(k(s), 'control', s);
  for (const s of ['X', 'LINE', '1.5.2']) assert.equal(parseUndoOption(s), null, s);
  assert.equal(parseControlOption('A'), 'ALL'); assert.equal(parseControlOption(''), 'ALL');
  assert.equal(parseControlOption('_N'), 'NONE'); assert.equal(parseControlOption('hiçbiri'), 'NONE');
  assert.equal(parseControlOption('O'), 'ONE'); assert.equal(parseControlOption('C'), 'COMBINE'); assert.equal(parseControlOption('L'), 'LAYER');
  assert.equal(parseControlOption('Q'), null);
  assert.equal(parseOnOff('ON'), true); assert.equal(parseOnOff('evet'), true); assert.equal(parseOnOff('_OFF'), false); assert.equal(parseOnOff('H'), false); assert.equal(parseOnOff('?'), null);
});

// ---------------- LISP (command "UNDO" ...) ----------------
function lispHost() {
  const doc = new CadDocument();
  const editor = {
    currentLayer: '0', currentColor: 256, osnap: true, ortho: false, sel: new Set(),
    newEntityProps() { return { layer: this.currentLayer, colorIndex: this.currentColor }; },
    defaultTextHeight: () => 2.5, tol: () => 0.5, selectionChanged() {}, hitTest: () => null, boxSelect: () => [],
  };
  const host = { doc, editor, print() {}, getPoint: async () => null, getString: async () => null, getSelection: async () => [] };
  const lisp = new Lisp(host);
  const eng = new CommandEngine({ ...host, evalLisp: (s) => lisp.evalString(s), runLispCommand: (n) => lisp.runCommand(n), get lastPoint() { return host.lastPoint; }, set lastPoint(v) { host.lastPoint = v; } });
  host.command = (a) => eng.run(a);
  installUndoLisp(lisp, host);
  return { doc, lisp, eng };
}

test('LISP: (command "_.UNDO" "_BE") … "_E" tek adım; sayı; Mark/Back; bilinmeyen seçenek hata (eskiden 1 adım siliyordu)', async () => {
  const { doc, lisp } = lispHost();
  await lisp.evalString('(command "LINE" \'(0 0) \'(10 0) "")');
  const s1 = snap(doc);
  await lisp.evalString('(command "_.UNDO" "_BE") (command "LINE" \'(0 5) \'(10 5) "") (command "LINE" \'(0 9) \'(10 9) "") (command "_.UNDO" "_E")');
  assert.equal(doc.order.length, 3);
  assert.equal(doc.undoStack.length, 2);
  await lisp.evalString('(command "UNDO" 1)');
  assert.equal(snap(doc), s1);
  await lisp.evalString('(command "REDO")');
  assert.equal(doc.order.length, 3);
  await lisp.evalString('(command "UNDO" "M") (command "LINE" \'(0 20) \'(10 20) "" "LINE" \'(0 30) \'(10 30) "") (command "UNDO" "B")');
  assert.equal(doc.order.length, 3);
  await lisp.evalString('(command "UNDO" 2)');
  assert.equal(doc.order.length, 0);
  await assert.rejects(() => lisp.evalString('(command "UNDO" "XYZ")'), /geçersiz seçenek/);
  await lisp.evalString('(command "UNDO" "_C" "_O")');
  assert.equal(undoSettings.control, 'ONE');
  await lisp.evalString('(command "UNDO" "_C" "_A")');
  assert.equal(undoSettings.control, 'ALL');
  // .scr: UNDO <Enter> = 1 adım (eski davranış)
  await lisp.evalString('(command "LINE" \'(0 0) \'(1 1) "")');
  const n = doc.order.length;
  await lisp.evalString('(command "UNDO" "")');
  assert.equal(doc.order.length, n - 1);
});

test('LISP: (getvar "UNDOMEM") / (setvar "UNDOMEM" 512) / UNDOCTL salt okunur', async () => {
  const { lisp } = lispHost();
  assert.equal(await lisp.evalString('(getvar "UNDOMEM")'), 256n);
  await lisp.evalString('(setvar "UNDOMEM" 512)');
  assert.equal(undoSettings.budget, 512 * MB);
  assert.equal(await lisp.evalString('(getvar "undomem")'), 512n);
  await lisp.evalString('(setvar "UNDOMEM" "1GB")');
  assert.equal(undoSettings.budget, 1024 * MB);
  await assert.rejects(() => lisp.evalString('(setvar "UNDOMEM" 0)'), /UNDOMEM/);
  assert.equal(await lisp.evalString('(getvar "UNDOCTL")'), 5n);
  await assert.rejects(() => lisp.evalString('(setvar "UNDOCTL" 0)'), /salt okunur/);
  // diğer değişkenler eskisi gibi
  await lisp.evalString('(setvar "USERI1" 7)');
  assert.equal(show(await lisp.evalString('(getvar "USERI1")')), '7');
  assert.equal(await lisp.evalString('(getvar "CLAYER")'), '0');
});

test('runUndoTokens: Auto ON/OFF, Control Combine yok sayılır', async () => {
  const doc = new CadDocument();
  const q = (arr) => () => arr.shift();
  assert.match(await runUndoTokens(doc, q(['A', 'OFF'])), /kapalı/);
  assert.equal(undoSettings.auto, false);
  assert.match(await runUndoTokens(doc, q(['C', 'C', 'Y'])), /karşılığı yok/);
  assert.equal(undoSettings.control, 'ALL');
  await assert.rejects(() => runUndoTokens(doc, q(['C', 'ZZ'])), /Control/);
  assert.match(await runUndoTokens(doc, q([])), /Geri alınacak işlem yok/);
});

// ---------------- Etkileşimli UNDO / UNDOMEM istemi (eklenti) ----------------
function fakeEd(doc) {
  const msgs = [];
  const ed = {
    doc, sel: new Set([1]), tool: null, finished: 0,
    app: { message: (m, err) => msgs.push([m, !!err]), prompt() {} },
    setPrompt(p) { if (ed.tool) ed.tool.prompt = p; },
    finishTool() { ed.tool = null; ed.finished++; },
    selectionChanged() {},
  };
  return { ed, msgs };
}

test('UNDO istemi: Enter = 1 adım, sayı, BE/E, M/B, B onayı (Hayır), C/O, A', () => {
  const doc = new CadDocument();
  steps(doc, 6);
  const { ed, msgs } = fakeEd(doc);
  const start = () => { ed.tool = undoTool(ed); return ed.tool; };
  let t = start();
  assert.match(t.prompt, /^UNDO — Geri alınacak işlem sayısı veya \[Otomatik\(A\)\/Denetim\(C\)\/Başla\(BE\)\/Bitir\(E\)\/İşaret\(M\)\/Geri\(B\)\] <1>:/);
  assert.match(t.prompt, /6 adım/);
  t.finish();
  assert.equal(doc.undoStack.length, 5); assert.equal(ed.sel.size, 0); assert.match(msgs.at(-1)[0], /^Geri alındı: Taşı 5/);
  t = start(); assert.equal(t.onValue('2'), true);
  assert.equal(doc.undoStack.length, 3); assert.match(msgs.at(-1)[0], /2 adım/);
  t = start(); t.onValue('BE'); assert.ok(isGroupOpen(doc));
  doc.addEntities('p', [line(0, 0)]); doc.addEntities('q', [line(0, 0)]);
  t = start(); t.onValue('E'); assert.match(msgs.at(-1)[0], /Grup: p, q/);
  assert.equal(doc.undoStack.length, 4);
  t = start(); t.onValue('E'); assert.match(msgs.at(-1)[0], /Açık geri alma grubu yok/);
  t = start(); t.onValue('M');
  doc.addEntities('r', [line(0, 0)]);
  t = start(); t.onValue('B'); assert.equal(doc.undoStack.length, 4); assert.match(msgs.at(-1)[0], /İşarete kadar geri alındı \(1 adım\)/);
  // işaret yok: onay istenir; Hayır → değişmez
  t = start(); t.onValue('B'); assert.ok(ed.tool, 'onay bekleniyor'); assert.match(t.prompt, /HER ŞEY/);
  assert.equal(t.onValue('?'), true); assert.equal(msgs.at(-1)[1], true);
  t.onValue('H'); assert.equal(doc.undoStack.length, 4); assert.equal(ed.tool, null);
  t = start(); t.onValue('C'); assert.match(t.prompt, /Denetim/); t.onValue('O');
  assert.equal(undoSettings.control, 'ONE'); assert.equal(doc.undoStack.length, 1);
  t = start(); t.onValue('C'); t.finish(); assert.equal(undoSettings.control, 'ALL');
  t = start(); t.onValue('A'); t.onValue('OFF'); assert.equal(undoSettings.auto, false);
  t = start(); assert.equal(t.onValue('LINE'), true); assert.equal(msgs.at(-1)[1], true, 'geçersiz seçenek hatası'); assert.ok(ed.tool, 'istem açık kalır');
  // işaret yok + Evet (Enter): tümü
  t.onValue('B'); t.finish(); assert.equal(doc.undoStack.length, 0);
  assert.match(statusText(doc), /^0 adım, /);
});

test('UNDOMEM istemi: değer, geçersiz değer, Enter', () => {
  const doc = new CadDocument();
  for (let i = 0; i < 40; i++) doc.addEntities('k' + i, [line(i, 0, 5, { s: 'w'.repeat(30000) })]); // ≈60 KB/adım
  const { ed, msgs } = fakeEd(doc);
  ed.tool = undoMemTool(ed);
  assert.match(ed.tool.prompt, /^UNDOMEM — Geri alma bellek bütçesi, MB .*<256>:/);
  assert.equal(ed.tool.onValue('sıfır'), true); assert.equal(msgs.at(-1)[1], true); assert.ok(ed.tool);
  ed.tool.onValue('1');
  assert.equal(undoSettings.budget, MB);
  assert.ok(doc.undoStack.length < 40);
  assert.match(msgs.at(-1)[0], /^UNDOMEM = 1 MB — en eski \d+ adım atıldı/);
  ed.tool = undoMemTool(ed); ed.tool.finish();
  assert.match(msgs.at(-1)[0], /^UNDOMEM = 1 MB/);
  // commit sonrası da bütçe uygulanır
  doc.addEntities('son', [line(0, 0, 5, { s: 'w'.repeat(30000) })]);
  assert.ok(undoStats(doc).undoBytes <= MB);
  assert.equal(doc.undoStack.at(-1).label, 'son');
});

test('trimUndo: dışarıdan değiştirilen yığınlarla güvenli; paylaşılan ayar pafta belgelerinde de geçerli', () => {
  const doc = new CadDocument();
  assert.equal(trimUndo(doc), 0);
  doc.undoStack = [{ label: 'elle', changes: [] }];
  assert.equal(trimUndo(doc), 0);
  const pd = doc.paperDoc({ entities: [], viewports: [] });
  undoSettings.budget = 1 * MB;
  for (let i = 0; i < 20; i++) pd.addEntities('pp' + i, [line(i, 0, 5, { s: 'v'.repeat(60000) })]);
  assert.ok(pd.undoStack.length < 20 && undoStats(pd).undoBytes <= MB);
});

// ---------------- İnceleme düzeltmeleri ----------------
test('bütçe denetimi commit başına O(1): 50 bin commit doğrusal sürede, önbellekli toplam doğru', () => {
  const doc = new CadDocument();
  const t0 = performance.now();
  for (let i = 0; i < 20000; i++) doc.addEntities('e', [line(i, 0)]);
  const t20 = performance.now() - t0;
  const t1 = performance.now();
  for (let i = 20000; i < 50000; i++) doc.addEntities('e', [line(i, 0)]);
  const t30 = performance.now() - t1;
  assert.equal(doc.undoStack.length, 50000);
  // O(N²) olsaydı sonraki 30 bin commit ilk 20 binin ~5 katı sürerdi; doğrusal ≈ 1,5 kat
  assert.ok(t30 < 4 * t20 + budget(300), `doğrusal değil: ilk 20k ${t20.toFixed(0)} ms, sonraki 30k ${t30.toFixed(0)} ms`);
  const full = () => doc.undoStack.reduce((s, o) => s + opBytes(o), 0);
  assert.equal(undoStats(doc).undoBytes, full());
  // undo / redo / undo + yeni commit / dışarıdan pop sonrası önbellek tutarlı kalır
  for (let i = 0; i < 5; i++) doc.undo();
  assert.equal(undoStats(doc).undoBytes, full());
  doc.redo(); doc.redo();
  assert.equal(undoStats(doc).undoBytes, full());
  doc.addEntities('yeni', [line(0, 9, 10, { s: 'x'.repeat(5000) })]);
  assert.equal(undoStats(doc).undoBytes, full());
  doc.undoStack.pop();
  doc.addEntities('yeni2', [line(0, 8)]);
  assert.equal(undoStats(doc).undoBytes, full());
  // bütçe aşımında atma hâlâ doğru çalışır (önbellek atılan baytları düşer)
  const lim = Math.max(MB, Math.floor(full() / 2));
  setUndoBudget(lim, doc);
  assert.ok(doc.undoStack.length < 50000);
  assert.equal(undoStats(doc).undoBytes, full());
  assert.ok(full() <= lim);
  doc.addEntities('son', [line(0, 7)]);
  assert.equal(undoStats(doc).undoBytes, full());
});

test('ARRAYEDIT: kapanıştaki blok tanımları hooks.bytes ile bütçeye sayılır', async () => {
  const { createRectArray, editRectArray, rectParams } = await import('../src/arrays.js');
  const doc = new CadDocument();
  const src = [];
  for (let i = 0; i < 500; i++) src.push(line(i, i % 7, 3));
  const ids = doc.addEntities('kaynak', src);
  let n = 1e6;
  const r = createRectArray(doc, ids, rectParams({ rows: 2, cols: 2, rowSpacing: 50, colSpacing: 600 }), { assoc: true, newId: () => n++ });
  assert.ok(r.insertId != null, r.error);
  const e = editRectArray(doc, r.insertId, rectParams({ rows: 2, cols: 2, rowSpacing: 50, colSpacing: 600, angle: Math.PI / 4 }));
  assert.ok(e.ok, e.error);
  const op = doc.undoStack.at(-1);
  const blockBytes = estimateBytes(doc.blocks.get(e.name));
  assert.ok(op.hooks && op.hooks.bytes >= blockBytes && blockBytes > 500 * 100, `hooks.bytes = ${op.hooks?.bytes}`);
  assert.ok(opBytes(op) >= blockBytes, 'adım kestirimi en az blok tanımı kadar');
  assert.ok(doc.undo()); assert.ok(doc.redo());
});

test('UNDO Mark BEgin grubu içinde: Back işaretten sonraki grup işlemlerini geri alır', () => {
  const doc = new CadDocument();
  doc.addEntities('a', [line(0, 0)]);
  const s0 = snap(doc);
  undoBegin(doc);
  doc.addEntities('b', [line(0, 10)]);
  const sb = snap(doc);
  undoMark(doc);
  doc.addEntities('c', [line(0, 20)]);
  doc.addEntities('d', [line(0, 30)]);
  undoEnd(doc);
  assert.equal(doc.undoStack.length, 3, 'a + [b] (işaretli) + [c,d] (birleşik)');
  const r = undoBack(doc);
  assert.equal(r.count, 1); assert.equal(r.mark, true);
  assert.equal(snap(doc), sb, 'c ve d geri alındı, b duruyor');
  assert.ok(doc.undo());
  assert.equal(snap(doc), s0);
  assert.ok(doc.redo()); assert.ok(doc.redo());
  assert.equal(doc.order.length, 4);
  // inceleme örneği: BE, b, Mark, c, End, Back → c geri alınır
  const d1 = new CadDocument();
  undoBegin(d1); d1.addEntities('b', [line(0, 0)]); undoMark(d1); d1.addEntities('c', [line(0, 5)]); undoEnd(d1);
  assert.deepEqual(undoBack(d1), { count: 1, labels: ['c'], mark: true });
  assert.equal(d1.order.length, 1);
  // işaret grubun son adımındaysa grup tek adım kalır ve işaretlidir
  const d2 = new CadDocument();
  undoBegin(d2); d2.addEntities('x', [line(0, 0)]); d2.addEntities('y', [line(0, 5)]); undoMark(d2); undoEnd(d2);
  assert.equal(d2.undoStack.length, 1);
  d2.addEntities('z', [line(0, 9)]);
  assert.deepEqual(undoBack(d2), { count: 1, labels: ['z'], mark: true });
  assert.equal(d2.order.length, 2);
});
