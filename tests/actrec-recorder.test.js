// Eylem (makro) kaydedici (src/actrec.js + src/ext/actrec.js): olaylar → .scr / .lsp / palet makrosu, ssget benzeri seçim
// ölçütü, mevcut komut motoruyla (src/cmdengine.js) oynatma, makro deposu, düzenleyici izleme (kayıt)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Recorder, selectionCriteria, critTokens, critText, toScript, toLisp, scriptToLisp, toPaletteMacro, scriptForExport, wcEscape,
  sanitizeMacro, macroFromEvents, loadMacros, saveMacros, mergeMacros, findMacro, uniqueMacroName, lispCommandName, summarize,
  fmtNum, valueToken, STORAGE_KEY, CANCEL_TOKEN,
} from '../src/actrec.js';
import { CadDocument } from '../src/document.js';
import { Lisp } from '../src/lisp.js';
import { CommandEngine, parseScript } from '../src/cmdengine.js';
import * as P from '../src/palettes.js';
import { registry } from '../src/ext-api.js';
import { state, instrument, startRecording, stopRecording, playMacro, setMacros, macros } from '../src/ext/actrec.js';

const memStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

/** Gerçek LISP + komut motoru (main.js lispHost / cmdEngine gibi; düzenleyici başsız) */
function engineHost({ base = [100, 50, 0] } = {}) {
  const doc = new CadDocument();
  const editor = {
    currentLayer: '0', currentColor: 256, sel: new Set(),
    newEntityProps() { if (!doc.layers.has(this.currentLayer)) doc.addLayer(this.currentLayer); return { layer: this.currentLayer, colorIndex: this.currentColor, isVisible: true }; },
    defaultTextHeight: () => 2.5, tol: () => 0.5, selectionChanged() {}, hitTest: () => null, boxSelect: () => [],
  };
  const printed = [], alerts = [];
  const host = { doc, editor, app: {}, print: (s) => printed.push(s), alert: (s) => alerts.push(s), getPoint: async () => base, getString: async () => null, getSelection: async () => [] };
  const lisp = new Lisp(host);
  const eng = new CommandEngine({ ...host, evalLisp: (s) => lisp.evalString(s), runLispCommand: async (n) => (lisp.commandFn(n) ? lisp.runCommand(n) : false) });
  host.command = (a) => eng.run(a);
  for (const fn of registry.lispInstallers) fn(lisp, host); // eklenti LISP fonksiyonları (vc-sonn, vc-actplay …)
  return { doc, editor, host, lisp, eng, alerts, runScript: (text) => eng.run(parseScript(text)) };
}
const lines = (doc) => doc.order.map((id) => doc.items.get(id).e).filter((e) => e.type === 'LINE');

test('seçim ölçütü: tümü, son N, katman / tür süzgeci, UID listesi; betik ve LISP belirteçleri', () => {
  const all = [
    { id: 1, type: 'LINE', layer: 'A', uid: 'u1' }, { id: 2, type: 'CIRCLE', layer: 'A', uid: 'u2' },
    { id: 3, type: 'LINE', layer: 'B', uid: 'u3' }, { id: 4, type: 'LINE', layer: 'B', uid: 'u4' },
  ];
  assert.equal(selectionCriteria(all, []), null);
  assert.deepEqual(selectionCriteria(all, [1, 2, 3, 4]), { mode: 'all' });
  assert.deepEqual(selectionCriteria(all, [3, 4], { created: new Set(['u3', 'u4']) }), { mode: 'last', n: 2 });
  assert.deepEqual(selectionCriteria(all, [1, 2]), { mode: 'filter', layers: ['A'] });
  assert.deepEqual(selectionCriteria(all, [1, 3, 4]), { mode: 'filter', types: ['LINE'] });
  assert.deepEqual(selectionCriteria(all, [1, 3]), { mode: 'uids', uids: ['u1', 'u3'] });
  assert.deepEqual(selectionCriteria([{ id: 1, type: 'LINE', layer: 'A' }, { id: 2, type: 'LINE', layer: 'A' }], [1]), null, 'UID yoksa ölçüt yok');
  assert.deepEqual(critTokens({ mode: 'all' }), ['ALL']);
  assert.deepEqual(critTokens({ mode: 'last', n: 1 }), ['L']);
  assert.equal(critTokens({ mode: 'last', n: 3 })[0].lisp, '(vc-sonn 3)');
  assert.equal(critTokens({ mode: 'filter', types: ['LINE'], layers: ['E-AYD#1'] })[0].lisp, `(ssget "X" '((0 . "LINE") (8 . "E\`-AYD\`#1")))`);
  assert.equal(critTokens({ mode: 'uids', uids: ['a', 'b'] })[0].lisp, '(vc-uidsel "a" "b")');
  assert.equal(wcEscape('A,B'), null);
  assert.match(critText({ mode: 'filter', types: ['LINE'], layers: ['K'] }), /tür LINE ve katman K/);
});

test('kayıt → .scr: mutlak noktalar "*x,y", değerler, Enter, ZOOM yorum satırı; komut motoruyla oynatılır', async () => {
  const r = new Recorder();
  r.command('LINE', 'line');
  r.point([0, 0, 0]); r.point([10, 0, 0]); r.value('@0,5'); r.enter();
  r.toolEnded();
  r.command('ZOOM', 'zoom'); r.value('E'); r.toolEnded();          // görünüm: yorum, değerleri kaydedilmez
  r.command('CIRCLE', 'circle'); r.point([20.123456789, 3, 0]); r.value('2,5');
  const ev = r.finish();
  assert.deepEqual(ev.map((e) => e.k), ['cmd', 'pt', 'pt', 'val', 'enter', 'cmt', 'cmd', 'pt', 'val']);
  const scr = toScript(ev, { name: 'Deneme' });
  assert.match(scr, /^; VoltCAD eylem makrosu: Deneme/);
  assert.match(scr, /\nLINE\n\*0,0\n\*10,0\n@0,5\n\n; ZOOM \(görünüm/);
  assert.match(scr, /\*20\.12345679,3\n/);
  const { doc, runScript } = engineHost();
  await runScript(scr.replace('2,5', '2.5'));
  const ls = lines(doc);
  assert.equal(ls.length, 2);
  assert.deepEqual([ls[1].endPoint.x, ls[1].endPoint.y], [10, 5]);
  const c = doc.order.map((id) => doc.items.get(id).e).find((e) => e.type === 'CIRCLE');
  close(c.center.x, 20.12345679); close(c.radius, 2.5);
  assert.equal(fmtNum(1e-12), '0');
  assert.deepEqual(valueToken('a b'), { lisp: '(strcat "a b")' });
});

test('göreli kip: taban noktası istemi (actbase) ve göreli noktalar oynatmada yeni tabana göre', async () => {
  const r = new Recorder();
  r.setBase([5, 5, 0]);
  r.command('LINE', 'line'); r.point([6, 5, 0]); r.point([6, 8, 0]); r.enter();
  const ev = r.finish();
  assert.deepEqual(ev[2], { k: 'pt', d: [1, 0, 0] });
  const scr = toScript(ev);
  assert.match(scr, /\(setq actbase \(getpoint "\\nTaban noktası: "\)\)/);
  assert.match(scr, /\(mapcar '\+ actbase '\(1\.0 0\.0 0\.0\)\)/);
  const { doc, runScript } = engineHost({ base: [100, 50, 0] });
  await runScript(scr);
  const [l] = lines(doc);
  assert.deepEqual([l.startPoint.x, l.startPoint.y, l.endPoint.x, l.endPoint.y], [101, 50, 101, 53]);
});

test('seçim ölçütü oynatmada: ssget "X" süzgeci, son N (vc-sonn), Esc (^C) ve kullanıcı iletisi', async () => {
  const { doc, runScript, alerts } = engineHost();
  doc.addLayer('K');
  doc.addEntities('t', [
    { type: 'LINE', layer: 'K', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } },
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: 1, z: 0 }, endPoint: { x: 1, y: 1, z: 0 } },
    { type: 'CIRCLE', layer: 'K', center: { x: 0, y: 0, z: 0 }, radius: 1 },
  ]);
  const r = new Recorder();
  r.command('ERASE', 'erase', { sel: { mode: 'filter', types: ['LINE'], layers: ['K'] } });
  r.message('Bitti');
  r.command('LINE', 'line'); r.point([0, 0, 0]); r.point([3, 0, 0]); r.enter();
  r.command('LINE', 'line'); r.point([0, 0, 0]); r.cancel();       // yarıda Esc
  r.command('MOVE', 'move', { sel: { mode: 'last', n: 1 } }); r.point([0, 0, 0]); r.point([0, 10, 0]);
  const scr = toScript(r.finish());
  assert.match(scr, /; seçim: tür LINE ve katman K\n\(ssget "X" '\(\(0 \. "LINE"\) \(8 \. "K"\)\)\)\n\n/);
  assert.match(scr, /\n\^C\n/);
  assert.doesNotMatch(scriptForExport(scr), /\^C/);               // dışa aktarılan .scr'de Esc → Enter
  await runScript(scr);
  const es = doc.order.map((id) => doc.items.get(id).e);
  assert.deepEqual(es.map((e) => `${e.type}:${e.layer}`), ['LINE:0', 'CIRCLE:K', 'LINE:0']);
  assert.equal(es[2].startPoint.y, 10, 'son nesne taşındı');
  assert.deepEqual(alerts, ['Bitti']);
});

test('LISP (.lsp) dışa aktarma: (defun c:AD …) yüklenip çalıştırılınca aynı çizim; düzenlenmiş betikten .lsp', async () => {
  const r = new Recorder();
  r.command('LINE', 'line'); r.point([0, 0, 0]); r.point([4, 0, 0]); r.enter();
  r.comment('PAN (görünüm)');
  r.command('CIRCLE', 'circle'); r.point([4, 0, 0]); r.value('1');
  const src = toLisp(r.finish(), { name: 'Kablo Çiz' });
  assert.match(src, /\(defun c:KABLO_CIZ \( \/ actbase\)/);
  assert.match(src, /\(command "LINE" '\(0\.0 0\.0 0\.0\) '\(4\.0 0\.0 0\.0\) ""\)/);
  const a = engineHost();
  await a.lisp.evalString(src);
  await a.lisp.runCommand('KABLO_CIZ');
  assert.deepEqual(a.doc.order.map((id) => a.doc.items.get(id).e.type), ['LINE', 'CIRCLE']);
  const src2 = scriptToLisp('LINE\n0,0\n2,0\n\n^C\n\nCIRCLE\n5,5\n2\n', parseScript, { name: 'elle' });
  assert.match(src2, /\(command "LINE" "0,0" "2,0" ""\)\n {2}\(command\) ; Esc\n {2}\(command "CIRCLE" "5,5" "2"\)\n/);
  assert.equal(scriptForExport('LINE\n0,0\n^C\nC\n1,1\n\n^C\n'), 'LINE\n0,0\n\nC\n1,1\n\n');
  const b = engineHost();
  await b.lisp.evalString(src2);
  await b.lisp.runCommand('ELLE');
  assert.deepEqual(b.doc.order.map((id) => b.doc.items.get(id).e.type), ['LINE', 'CIRCLE']);
  assert.equal(lispCommandName('ığüşöç makro!'), 'IGUSOC_MAKRO');
});

test('ACTPLAY: makro komut motoruyla oynatılır (playMacro), betikte "ACTPLAY ad" ve palet makrosu (vc-actplay-script)', async () => {
  const H = engineHost();
  const ev = (() => { const r = new Recorder(); r.command('LINE', 'line'); r.point([0, 0, 0]); r.point([1, 1, 0]); r.enter(); return r.finish(); })();
  const m = macroFromEvents(ev, { name: 'Köşegen', list: [] });
  setMacros([m]);
  await playMacro(m, { ed: null });
  assert.equal(lines(H.doc).length, 1);
  assert.equal(state.playing, false);
  // betikten ada göre
  await H.runScript('ACTPLAY\nköşegen\n');
  assert.equal(lines(H.doc).length, 2);
  await assert.rejects(() => H.runScript('ACTPLAY\nYokBöyle\n'), /makro bulunamadı/);
  // araç paleti makrosu: palettes.js ayrıştırıcısı tek LISP adımı görür
  const pm = toPaletteMacro(m);
  const parsed = P.parseMacro(pm);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.steps.map((s) => s.t), ['lisp']);
  await H.lisp.evalString(parsed.steps[0].src);
  assert.equal(lines(H.doc).length, 3);
  assert.match(toPaletteMacro({ name: 'Uzun', script: 'x'.repeat(30000) }), /\(vc-actplay "Uzun"\)/);
  // makro içinde makro: hata
  const nested = sanitizeMacro({ name: 'İç', script: 'ACTPLAY\nKöşegen\n' });
  await assert.rejects(() => playMacro(nested, { ed: null }), /başka makro/);
  assert.equal(state.playing, false);
  setMacros([]);
});

test('makro deposu: doğrulama, yineleyen ad / kimlik, bozuk olaylar atlanır, içe aktarma birleştirme', () => {
  const st = memStorage();
  const m1 = macroFromEvents([{ k: 'cmd', raw: 'LINE' }, { k: 'pt', p: [0, 0] }, { k: 'enter' }], { name: 'A', list: [] });
  const bad = { name: 'B', events: [{ k: 'cmd', raw: 'X Y' }, { k: 'pt', p: [NaN, 1] }, { k: 'zzz' }, { k: 'val', s: '5' }, { k: 'sel', crit: { mode: 'filter', layers: ['a,b'] } }] };
  const b = sanitizeMacro(bad);
  assert.deepEqual(b.events, [{ k: 'val', s: '5' }]);
  assert.equal(sanitizeMacro({ name: '', script: 'L' }), null);
  assert.equal(sanitizeMacro({ name: 'boş', script: '  ' }), null);
  assert.equal(saveMacros(st, [m1, { ...m1 }]).ok, true);
  const back = loadMacros(st);
  assert.equal(back.length, 2);
  assert.notEqual(back[0].id, back[1].id);
  assert.deepEqual(back.map((m) => m.name), ['A', 'A (2)']);
  assert.deepEqual(loadMacros({ getItem: () => '{bozuk' }), []);
  assert.deepEqual(loadMacros({ getItem: (k) => (k === STORAGE_KEY ? JSON.stringify({ format: 'baska', macros: [m1] }) : null) }), []);
  const r = mergeMacros([m1], [{ name: 'A', script: 'LINE\n0,0\n1,1\n\n', edited: true }, null, { name: 'C', script: 'L' }]);
  assert.equal(r.added, 2);
  assert.deepEqual(r.list.map((m) => m.name), ['A', 'A (2)', 'C']);
  assert.equal(r.list[1].events, null);
  assert.equal(findMacro(r.list, 'c'), r.list[2]);
  assert.equal(uniqueMacroName('A (2)', r.list), 'A (3)');
  assert.match(summarize(m1.events).text, /1 komut, 1 nokta/);
});

test('kaydedici: seçim beklenirken Esc komutu atar; ACTUSERINPUT duraklaması "\\"; olay sınırı', () => {
  const r = new Recorder();
  r.command('MOVE', 'move', { pending: true });
  r.cancel();
  assert.equal(r.finish(), null, 'seçimsiz vazgeçilen komut kaydedilmez');
  r.command('MOVE', 'move', { pending: true });
  r.selection({ mode: 'all' });
  r.requestInput(); r.point([1, 2, 0]);
  r.point([3, 4, 0]);
  const scr = toScript(r.finish());
  assert.match(scr, /MOVE\n; seçim: tüm nesneler\nALL\n\n\\\n\*3,4\n/);
  assert.equal(CANCEL_TOKEN, '^C');
});

test('düzenleyici izleme: ACTRECORD … ACTSTOP komutları, tıklamaları, yazılanları ve seçimi kaydeder', async () => {
  const doc = new CadDocument();
  doc.addLayer('E');
  doc.addEntities('t', [{ type: 'LINE', layer: 'E', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }, { type: 'CIRCLE', layer: '0', center: { x: 5, y: 5, z: 0 }, radius: 1 }]);
  // editor.js'in kayıtta kullanılan yüzeyi (run / input / enter / cancel / tool.onPoint / pendingCommand)
  const pts = [];
  const ed = {
    doc, sel: new Set(), tool: null, pendingCommand: null, lispSelect: null, app: {},
    run(cmd) {
      const n = String(cmd).toUpperCase();
      if (n === 'ERASE' && !this.sel.size) { this.pendingCommand = cmd; return; }
      if (n === 'ERASE') { doc.deleteIds('Sil', [...this.sel]); this.sel.clear(); return; }
      if (n === 'LINE' || n === 'ZOOM') this.tool = { name: n.toLowerCase(), onPoint: (p) => pts.push(p) };
    },
    input(s) { if (this.tool) return; this.run(s); },
    enter() { if (this.tool) { this.tool = null; return; } if (this.pendingCommand) { const c = this.pendingCommand; this.pendingCommand = null; this.run(c); } },
    cancel() { this.tool = null; this.pendingCommand = null; },
    selectionChanged() {},
  };
  instrument(ed);
  assert.equal(await startRecording(ed, { relative: false }), true);
  assert.equal(state.rec != null, true);
  ed.run('LINE'); ed.tool.onPoint([0, 0, 0]); ed.input('@5,0'); ed.tool.onPoint([5, 5, 0]); ed.enter();
  ed.run('ZOOM'); ed.tool.onPoint([1, 1, 0]); ed.enter();
  ed.run('ERASE'); ed.sel.add(doc.order[0]); ed.enter();         // sonradan seçim + Enter
  ed.run('BILINMEYEN');                                           // tanınmayan komut kaydedilmez
  const n0 = macros().length;
  const m = await stopRecording(ed, { name: 'İzleme', ask: false });
  assert.ok(m);
  assert.equal(macros().length, n0 + 1);
  assert.deepEqual(m.events.map((e) => e.k), ['cmd', 'pt', 'val', 'pt', 'enter', 'cmt', 'cmd', 'sel']);
  assert.deepEqual(m.events.at(-1).crit, { mode: 'filter', layers: ['E'] });
  assert.match(m.script, /LINE\n\*0,0\n@5,0\n\*5,5\n\n; ZOOM/);
  assert.equal(doc.order.length, 1, 'ERASE gerçekten çalıştı');
  assert.equal(state.rec, null);
  assert.equal(await stopRecording(ed, { ask: false }), null, 'kayıt yokken ACTSTOP');
  setMacros([]);
});
