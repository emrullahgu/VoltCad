// Eylem kaydedici inceleme düzeltmeleri: doğrudan mesafe girişi nokta olarak kaydedilir (fare konumundan bağımsız oynatma),
// yoklama (poll) değişiklikleri işlem günlüğüne SETVAR diye yazılmaz ve belge değişimi izleyici bildirimi üretmez,
// ölçütle ifade edilemeyen önceden seçim oynatmada kullanıcıya sorulur ("\").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Recorder } from '../src/actrec.js';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { Lisp } from '../src/lisp.js';
import { CommandEngine, parseScript } from '../src/cmdengine.js';
import { registry } from '../src/ext-api.js';
import { SYSVARS } from '../src/sysvars.js';
import { state, instrument, startRecording, stopRecording, playMacro, setMacros, pollMonitored, monitorState } from '../src/ext/actrec.js';
import { journal } from '../src/ext/journal.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
const lineEnts = (doc) => doc.order.map((id) => doc.items.get(id).e).filter((e) => e.type === 'LINE');
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

/** Gerçek Editor: tuval/çizici yalnız olay bağlama ve istek için taklit edilir */
function realEditor(doc) {
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 50, cy: 30 },
    viewRect: () => [-10, -10, 110, 70], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y],
    request() {}, requestOverlay() {},
  };
  const app = { renderer, doc, message() {}, prompt() {}, onTool() {} };
  return new Editor(app);
}
/** Başsız LISP + komut motoru (oynatma için; eklenti LISP kurucuları bağlanır) */
function engineHost() {
  const doc = new CadDocument();
  const editor = {
    currentLayer: '0', currentColor: 256, sel: new Set(),
    newEntityProps() { return { layer: this.currentLayer, colorIndex: this.currentColor, isVisible: true }; },
    defaultTextHeight: () => 2.5, tol: () => 0.5, selectionChanged() {}, hitTest: () => null, boxSelect: () => [],
  };
  const host = { doc, editor, app: {}, print() {}, alert() {}, getPoint: async () => [0, 0, 0], getString: async () => null, getSelection: async () => [] };
  const lisp = new Lisp(host);
  const eng = new CommandEngine({ ...host, evalLisp: (s) => lisp.evalString(s), runLispCommand: async (n) => (lisp.commandFn(n) ? lisp.runCommand(n) : false) });
  host.command = (a) => eng.run(a);
  for (const fn of registry.lispInstallers) fn(lisp, host);
  return { doc, eng, runScript: (t) => eng.run(parseScript(t)) };
}

test('Recorder.valueToPoint: son değer olayını noktaya çevirir; başka olayda dokunmaz', () => {
  const r = new Recorder();
  r.command('LINE', 'line'); r.point([0, 0, 0]); r.value('50');
  assert.equal(r.valueToPoint('50', [50, 0, 0]), true);
  assert.equal(r.valueToPoint('50', [50, 0, 0]), false, 'son olay artık değer değil');
  assert.deepEqual(r.finish().map((e) => e.k), ['cmd', 'pt', 'pt']);
  const g = new Recorder();
  g.setBase([10, 10, 0]); g.command('LINE', 'line'); g.value('5'); g.valueToPoint('5', [15, 10, 0]);
  assert.deepEqual(g.finish().at(-1), { k: 'pt', d: [5, 0, 0] }, 'göreli kipte tabana göre');
});

test('doğrudan mesafe girişi (imleç yönünde "50") nokta olarak kaydedilir; oynatma fare konumundan bağımsız', async () => {
  const doc = new CadDocument();
  const ed = realEditor(doc);
  instrument(ed);
  assert.equal(await startRecording(ed, { relative: false }), true);
  ed.run('LINE');
  ed.tool.onPoint([0, 0, 0]);
  ed.cursor = [100, 0];
  ed.input('50');
  ed.enter();
  const m = await stopRecording(ed, { name: 'dd', ask: false });
  assert.ok(m);
  const rec = lineEnts(doc);
  assert.equal(rec.length, 1);
  close(rec[0].endPoint.x, 50); close(rec[0].endPoint.y, 0);
  assert.ok(!m.events.some((e) => e.k === 'val' && e.s === '50'), 'çıplak sayı değer olarak kalmamalı');
  assert.deepEqual(m.events.filter((e) => e.k === 'pt').at(-1).p, [50, 0, 0]);
  assert.match(m.script, /\nLINE\n\*0,0\n\*50,0\n\n/);
  // oynatma: imleç artık dikey yönde — çizgi yine yatay olmalı
  ed.cursor = [0, 100];
  const H = engineHost();
  await playMacro(m, { ed: null });
  const ls = lineEnts(H.doc);
  assert.equal(ls.length, 1);
  close(ls[0].endPoint.x, 50); close(ls[0].endPoint.y, 0);
  // seçenek / uzunluk olarak tüketilen sayı (CIRCLE yarıçapı) değer olarak kalır
  assert.equal(await startRecording(ed, { relative: false }), true);
  ed.run('CIRCLE'); ed.tool.onPoint([10, 10, 0]); ed.input('3');
  const m2 = await stopRecording(ed, { name: 'yaricap', ask: false });
  assert.ok(m2.events.some((e) => e.k === 'val' && e.s === '3'), 'yarıçap değer olarak kaydedilir');
  setMacros([]);
});

test('ölçütle ifade edilemeyen önceden seçim: komuttan sonra "pause" seçim olayı (oynatmada kullanıcıya sorulur)', async () => {
  const doc = new CadDocument();
  doc.addEntities('t', [0, 1, 2].map((i) => ({ type: 'LINE', layer: '0', startPoint: { x: i, y: 0, z: 0 }, endPoint: { x: i, y: 1, z: 0 } })));
  for (const id of doc.order) delete doc.items.get(id).e.uid;                // UID'siz nesneler
  const ed = {
    doc, sel: new Set(doc.order.slice(0, 2)), tool: null, pendingCommand: null, lispSelect: null, app: {},
    run(cmd) { if (String(cmd).toUpperCase() === 'MOVE') this.tool = { name: 'move', onPoint() {} }; },
    input() {}, enter() { this.tool = null; }, cancel() { this.tool = null; }, selectionChanged() {},
  };
  instrument(ed);
  assert.equal(await startRecording(ed, { relative: false }), true);
  ed.run('MOVE'); ed.tool.onPoint([0, 0, 0]); ed.tool.onPoint([5, 0, 0]);
  const m = await stopRecording(ed, { name: 'secim', ask: false });
  assert.deepEqual(m.events.map((e) => e.k), ['cmd', 'sel', 'pt', 'pt']);
  assert.deepEqual(m.events[1].crit, { mode: 'pause' });
  assert.match(m.script, /MOVE\n; seçim: [^\n]*\n\\\n\n\*0,0\n\*5,0\n/);
  setMacros([]);
});

test('yoklama (poll) değişikliği günlüğe SETVAR diye yazılmaz; belge değişimi izleyici olayı üretmez, gerçek değişiklik üretir', async () => {
  journal.enabled = true;
  const A = new CadDocument(), B = new CadDocument();
  A.ltscale = 1; A.units = 4; B.ltscale = 10; B.units = 6;
  const prev = SYSVARS.ctx;
  const ctx = { doc: A };
  SYSVARS.bindContext(ctx);
  try {
    monitorState().list = [{ name: 'LTSCALE', value: 1 }, { name: 'INSUNITS', value: 4 }];
    const n0 = journal.entries.length;
    // doğrudan SYSVARS.poll (inceleme senaryosu): olay yayılır ama günlüğe SETVAR girdisi yazılmaz
    const last = {};
    SYSVARS.poll(['LTSCALE', 'INSUNITS'], last);
    ctx.doc = B;
    const evs = SYSVARS.poll(['LTSCALE', 'INSUNITS'], last);
    assert.equal(evs.length, 2);
    await tick();
    assert.equal(journal.entries.slice(n0).filter((e) => e.kind === 'setvar').length, 0);
    // uygulamanın yoklayıcısı: belge değişimi sessizce yeniden temellenir
    ctx.doc = A;
    pollMonitored();
    ctx.doc = B;
    assert.deepEqual(pollMonitored(), [], 'başka belgeye geçmek değişiklik değildir');
    assert.deepEqual(pollMonitored(), []);
    // aynı belgede dışarıdan değişiklik (ör. geri alma) yine fark edilir
    B.ltscale = 20;
    const ch = pollMonitored();
    assert.equal(ch.length, 1);
    assert.equal(ch[0].name, 'LTSCALE');
    assert.equal(ch[0].value, 20);
    await tick();
    assert.equal(journal.entries.slice(n0).filter((e) => e.kind === 'setvar').length, 0);
  } finally {
    SYSVARS.bindContext(prev);
  }
});
