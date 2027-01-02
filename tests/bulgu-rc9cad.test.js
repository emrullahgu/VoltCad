// İkinci göz incelemesi (bulgular18): LISP seçimi, ENTDEL, betik INSERT ölçeği, VLA özelliği, değişken tepkisi, makro geri alma
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { world, line } from './r5-lisp-host.mjs';
import { CadDocument } from '../src/document.js';
import { SYSVARS } from '../src/sysvars.js';
import { parseVmac } from '../src/macros.js';
import { SCHEM_SYMBOLS, ensureSymbolBlock } from '../src/symbols.js';
import * as M from '../src/ext/macros.js';
import { plotSteps, initialState, applyAnswer } from '../src/plot/cmdline.js';
import { normalizePageSetup } from '../src/plot/pagesetup.js';

test('ENTSEL, NENTSEL ve ssget "_:E:S": istemde yazılan anahtar sözcük döner', async () => {
  const w = world(['a', 'CIKIS', 'zzz', 'a']);
  assert.equal(await w.ev('(progn (initget "Ayar Cikis") (entsel "\\nNesne [Ayar/Cikis]: "))'), '"Ayar"');
  assert.equal(await w.ev('(progn (initget "Ayar Cikis") (nentsel "\\nNesne: "))'), '"Cikis"');
  assert.equal(await w.ev('(progn (initget "Ayar Cikis") (entsel))'), 'nil');
  assert.equal(await w.ev('(getvar "ERRNO")'), '7');
  assert.equal(await w.ev('(progn (initget "Ayar") (ssget "_:E:S"))'), 'nil');
});

test('ENTDEL: silinen nesne başka çizime ya da yeni açılan dosyaya geri gelmez, kilitli katmana dönmez', async () => {
  const w = world(); w.add(line(0, 0, 5, 0, { layer: 'L1' })); w.doc.layers.set('L1', { name: 'L1', color: '#fff' });
  await w.ev('(setq e (entlast))'); await w.ev('(entdel e)');
  const other = new CadDocument(), first = w.host.doc;
  w.host.doc = other;
  assert.equal(await w.ev('(entdel e)'), 'nil'); assert.equal(other.items.size, 0);
  w.host.doc = first;
  first.layers.get('L1').locked = true;
  assert.equal(await w.ev('(entdel e)'), 'nil'); assert.equal(first.items.size, 0, 'kilitli katman');
  first.layers.get('L1').locked = false;
  await w.ev('(entdel e)'); assert.equal(first.items.size, 1, 'kilit açılınca geri gelir');
  await w.ev('(entdel e)'); first.undoStack = []; first.redoStack = []; // yeni dosya aynı belge nesnesine yüklenir
  assert.equal(await w.ev('(entdel e)'), 'nil'); assert.equal(first.items.size, 0);
});

test('betikte INSERT: Z ve XYZ seçeneğinin Z ölçeği eklenir', async () => {
  const w = world(); w.doc.blocks.set('BLK', { name: 'BLK', basePoint: { x: 0, y: 0 }, entities: [{ type: 'LINE', layer: '0', ...line(0, 0, 1, 0) }] });
  await w.ev('(command "_INSERT" "BLK" "0,0" "_XYZ" 1 3 2 0)');
  await w.ev('(command "_INSERT" "BLK" "_Z" 2 "0,0" 1 3 0)');
  await w.ev('(command "_INSERT" "BLK" "_S" 4 "0,0" 0)');
  await w.ev('(command "_INSERT" "BLK" "0,0" 5 6 0)');
  assert.deepEqual(w.ents('INSERT').map((e) => [e.xScale, e.yScale, e.zScale]), [[1, 3, 2], [1, 3, 2], [4, 4, 4], [5, 6, 5]]);
});

test('vlax-property-available-p: kapsayıcıda yazılabilirlik sorusu salt okunur özellikte nil', async () => {
  const w = world();
  await w.ev('(setq d (vla-get-ActiveDocument (vlax-get-acad-object)) l (vla-get-ActiveLayer d))');
  const q = (o, p, w2 = '') => w.ev(`(vlax-property-available-p ${o} '${p}${w2})`);
  assert.deepEqual([await q('l', 'Name'), await q('l', 'Name', ' T'), await q('l', 'Color', ' T'), await q('d', 'ModelSpace'), await q('d', 'ModelSpace', ' T'), await q('d', 'ActiveLayer', ' T'), await q('d', 'Yok', ' T')],
    ['T', 'nil', 'T', 'T', 'nil', 'T', 'nil']);
});

test('değişken tepkisi: yeni değişken tanımlanınca değil, değeri değişince çalışır', async () => {
  const w = world();
  await w.ev('(progn (setq n 0) (defun cb (r a) (setq n (1+ n))) (vlr-sysvar-reactor nil (list (cons :vlr-sysVarChanged (quote cb)))))');
  const settle = () => new Promise((r) => { setTimeout(r, 20); });
  SYSVARS.define('VCDENEMERC9', { type: 'int', scope: 'session', init: 0 }); await settle();
  assert.equal(await w.ev('n'), '0');
  SYSVARS.set('VCDENEMERC9', 1); await settle();
  assert.equal(await w.ev('n'), '1');
});

test('paftadaki makro yerleştirmesini geri almak başka sekmede eklenen makroyu ve örneği silmez', () => {
  const doc = new CadDocument(); for (const s of SCHEM_SYMBOLS) ensureSymbolBlock(doc, s.name);
  for (const n of ['P1', 'P2']) doc.layouts.push({ name: n, tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [], entities: [] });
  const [p1, p2] = doc.layouts.map((L) => doc.paperDoc(L));
  const H = (d) => ({ modelDoc: doc, doc: d, toast() {}, editor: null });
  const m = parseVmac(readFileSync(new URL('../data/macros/generic/dol-yolverme.vmac', import.meta.url), 'utf8')), at = { x: 60, y: 250 };
  const a = M.placeMacro(m, { at }, H(p1)).plan.inst.instance;
  M.addToProject({ ...m, name: 'Sonradan' }, H(doc));
  const b = M.placeMacro(m, { at }, H(p2)).plan.inst.instance;
  const ids = () => M.store(doc).inst.map((r) => r.id);
  p1.undo();
  assert.deepEqual(ids(), [b]); assert.deepEqual(M.store(doc).lib.map((x) => x.name), ['Sonradan']);
  doc.undo();
  assert.deepEqual(ids(), [b], 'kütüphane adımı örnekleri etkilemez'); assert.equal(M.store(doc).lib.length, 0);
  p1.redo(); doc.redo();
  assert.deepEqual(ids().sort(), [a, b].sort()); assert.equal(M.store(doc).lib.length, 1);
});

test('PEDIT Köşe düzenle: imleç denetim çerçevesinin gizli köşesinde başlamaz', () => {
  const w = world(), v = (x, y, flag) => ({ x, y, bulge: 0, flag });
  const [id] = w.add({ type: 'POLYLINE2D', flag: 4, vertices: [v(0, 9, 16), v(5, 9, 16), v(0, 0, 8), v(10, 0, 8), v(20, 0, 8)] });
  w.editor.hitTest = () => id; w.editor.run('pedit'); w.editor.tool.onPoint([0, 0]);
  w.editor.input('E');
  assert.equal(w.editor.tool.edit.i, 2);
});

test('-PLOT: pafta ve sayfa ayarı adı Türkçe ve İngilizce büyük harf kuralıyla bulunur', () => {
  const steps = plotSteps(), pick = (key, value, c) => { const s = initialState(normalizePageSetup({}), 'Model'), r = applyAnswer(steps.find((x) => x.key === key), s, { type: 'value', value }, c); return r.error ? null : key === 'layout' ? s.layout : s.setup.name; };
  const c = { layouts: ['ISO A4', 'İŞLİK'], pageSetups: [normalizePageSetup({ name: 'ISO A4' })] };
  assert.deepEqual([pick('layout', 'iso a4', c), pick('layout', 'işlik', c), pick('layout', 'yok', c), pick('pageSetup', 'iso a4', c)], ['ISO A4', 'İŞLİK', null, 'ISO A4']);
});
