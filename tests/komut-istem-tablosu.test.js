// Bütün komutların istemleri: Ctrl+Z / Geri al düğmesi komuttan önceki çizime dokunmaz ve komutu kesmez;
// alt istemde boş Enter, Esc'in bıraktığından az nesne bırakmaz.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { registry } from '../src/ext-api.js';
import { COMMANDS } from '../src/editor.js';
import { undoKey, runButton } from '../src/cmdundo.js';
import { undoSettings } from '../src/undomem.js';
import { isSelecting } from '../src/selectobj.js';

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
// reviewmode oturumu salt okunur yapar, sonrakiler sınanamazdı; ötekiler istem değil pencere açar (başsız ortamda reddedilir)
const SKIP = new Set(['reviewmode', 'overkill', 'purge', 'patload', 'arccsv', 'export3d', 'harmonics', 'pwainstall']);
const FIRST_ONLY = new Set(['mtextnew', 'hatchpath']); // ilk noktadan sonra pencere açar
process.on('unhandledRejection', () => {});
// ertelenen işler (panel, dizin, bulut penceresi) çalışmaz: yoksa testten sonra pencere arar ve süreci açık tutarlar
for (const k of ['setTimeout', 'setInterval', 'setImmediate']) globalThis[k] = () => 0;
globalThis.fetch = () => Promise.reject(new Error('ağ yok'));
const NAMES = [...new Set([...Object.values(COMMANDS), ...Object.keys(registry.tools), ...Object.keys(registry.actions)])]
  .filter((n) => !SKIP.has(n) && !n.startsWith('sv_') && !/^(undo|redo|cancel|new|quit|close|exit|save|qsave|open)/.test(n));
const live = (ed) => !!ed.tool || isSelecting(ed);

/** Küçük çizim + komut + girdiler; açılamıyorsa null */
function at(name, path) {
  undoSettings.control = 'ALL';
  const R = cizim();
  const line = (a, b) => ({ type: 'LINE', layer: '0', startPoint: { x: a[0], y: a[1], z: 0 }, endPoint: { x: b[0], y: b[1], z: 0 } });
  R.doc.addEntities('taban', [line([0, 0], [100, 0]), line([20, 0], [20, 50]),
    { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [[40, 20], [80, 20], [80, 60], [40, 60]].map(([x, y]) => ({ x, y, bulge: 0 })) }]);
  const s = { R, ed: R.ed, doc: R.doc, base: [...R.doc.items.keys()], op: R.doc.undoStack.at(-1) };
  try { R.ed.run(name); for (const p of path) R.go(p); } catch { R.ed.cancel(); return null; }
  return live(R.ed) ? s : null;
}

/** Geri al tuşu/düğmesi: önceki çizim ve komut durmalı. Dönüş: hata metni | null */
function undoFault(s, press) {
  if (s.ed.tool && !s.ed.tool.onPoint && !s.ed.tool.onValue) return null; // KAYDIR: girdi beklemez, U çalışır
  const had = s.base.filter((id) => s.doc.items.has(id)).length;
  press(s.ed);
  if (!s.doc.undoStack.includes(s.op) || s.base.filter((id) => s.doc.items.has(id)).length < had) return 'önceki çizim geri alındı';
  return live(s.ed) ? null : 'komut kesildi';
}

// İlk sınama doldurur (eşzamanlı: başsız ortamda açılamayan pencerelerin reddi sınamayı düşürmez). Tarama: her komutun ilk istemi, seçenekleri ve ilk nokta/seçimden sonraki istemleri (komut başına en çok 6 farklı istem)
const states = [], faults = []; // [komut, girdiler]
const shape = (p) => String(p || '').replace(/[\d.,;]+/g, '#');

test('Ctrl+Z: istem açıkken önceki çizim ve komut korunur (bütün komutlar)', () => {
  for (const n of NAMES) {
    const seen = new Set(), q = [[]];
    for (let k = 0; q.length && seen.size < 6 && k < 12; k++) {
      const path = q.shift(), s = at(n, path);
      if (!s) continue;
      const key = shape(s.R.prompt);
      if (!seen.has(key)) {
        seen.add(key); states.push([n, path]);
        if (path.length < 2 && !FIRST_ONLY.has(n)) for (const a of isSelecting(s.ed) ? ['ALL', ''] : ['20,0', ...s.ed.promptOptions().filter((o) => o.kw?.id !== 'undo').map((o) => o.submit)]) q.push([...path, a]);
        const bad = undoFault(s, undoKey);
        if (bad) faults.push(`${n} [${path}] ${bad}`);
      }
      s.ed.cancel(); s.ed.cancel();
    }
  }
  assert.ok(new Set(states.map(([n]) => n)).size > 250, `${new Set(states.map(([n]) => n)).size} komut`);
  assert.deepEqual(faults, []);
});

test('Geri al düğmesi Ctrl+Z gibidir (bütün komutların ilk istemi)', () => {
  const bad = [];
  for (const [n, path] of states) {
    const s = path.length ? null : at(n, path);
    if (!s) continue;
    const b = undoFault(s, (ed) => runButton(ed, 'U'));
    if (b) bad.push(`${n} ${b}`);
    s.ed.cancel(); s.ed.cancel();
  }
  assert.deepEqual(bad, []);
});

test('alt istemde boş Enter girilenleri atmaz (bütün komutlar)', () => {
  const count = (n, path, enter) => {
    const s = at(n, path);
    if (!s) return null;
    try { if (enter) s.R.go(''); } catch { return null; } // Enter pencere açıyor
    s.ed.cancel(); s.ed.cancel();
    return s.doc.items.size;
  };
  const bad = [];
  for (const [n, path] of states) {
    if (!path.length || /_eRase/i.test(path.join())) continue; // KIRP → siL: Enter seçilenleri siler, işi budur
    const e = count(n, path, true), x = count(n, path, false);
    if (e != null && x != null && e < x) bad.push(`${n} [${path}] ${e} < ${x}`);
  }
  assert.deepEqual(bad, []);
});

test('PLINE: her alt istemde boş Enter komutu bitirmez, Esc çizilenleri yazar', () => {
  for (const arc of [false, true]) {
    const start = () => cizim().go('PL', '0,0', '10,0', '20,0', ...(arc ? ['_Arc'] : []));
    const opts = start().ed.promptOptions().filter((o) => !['undo', 'close', 'aClose', 'arc', 'line'].includes(o.kw.id) && !/^_CL/i.test(o.submit));
    assert.ok(opts.length >= 3);
    for (const o of opts) {
      const R = start().go(o.submit, '');
      assert.equal(R.ed.tool?.name, 'pline', o.submit);
      R.ed.cancel();
      assert.equal(R.all('LWPOLYLINE')[0]?.vertices.length, 3, o.submit);
    }
  }
});

test('Yinele komut sürerken önceki çizimi getirmez ve komutu kesmez; boşta yineler (bütün komutların ilk istemi)', () => {
  const bad = [];
  for (const [n, path] of states) {
    if (path.length) continue;
    const s = at(n, path);
    if (!s || (s.ed.tool && !s.ed.tool.onPoint && !s.ed.tool.onValue)) continue;
    const op = { label: 'x', changes: [{ id: 1e9, before: null, after: { type: 'POINT', layer: '0', position: { x: 5, y: 5, z: 0 } } }] };
    s.doc.redoStack.push(op);
    runButton(s.ed, 'REDO');
    if (s.doc.redoStack.at(-1) !== op || !live(s.ed)) bad.push(n);
    s.ed.cancel(); s.ed.cancel();
  }
  assert.deepEqual(bad, []);
  const R = cizim().go('L', '0,0', '10,0', '', 'U', 'C', '5,5');
  runButton(R.ed, 'redo');
  assert.equal(R.all('LINE').length, 0); assert.equal(R.ed.tool?.name, 'circle');
  R.go('3'); // yeni nesne yineleme yığınını siler
  assert.deepEqual(R.all().map((e) => e.type), ['CIRCLE']);
  R.go('U'); runButton(R.ed, 'redo');
  assert.deepEqual(R.all().map((e) => e.type), ['CIRCLE'], 'boşta yineler');
});
