import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SCALES, parseScale, scaleN, formatN, defaultName, sanitizeList, scaleListOf, isCustomList, findByN, resolveScale, fmtNum,
} from '../src/scalelist.js';
import { scaleText } from '../src/titleblock.js';
import { plotPdf } from '../src/pdf.js';
import { CadDocument } from '../src/document.js';

test('ölçek ayrıştırma: 1:50, 1/50, 1=50, 50, Türkçe ondalık, büyütme', () => {
  assert.deepEqual(parseScale('1:50'), { paper: 1, drawing: 50 });
  assert.deepEqual(parseScale('1/50'), { paper: 1, drawing: 50 });
  assert.deepEqual(parseScale(' 1 = 50 '), { paper: 1, drawing: 50 });
  assert.deepEqual(parseScale('75'), { paper: 1, drawing: 75 });
  assert.deepEqual(parseScale('1:33,3'), { paper: 1, drawing: 33.3 });
  assert.deepEqual(parseScale('2:1'), { paper: 2, drawing: 1 });
  for (const bad of ['', 'abc', '1:0', '0:5', '-1:50', '1:50:2', '1:', ':5', '1e12']) assert.equal(parseScale(bad), null, bad);
});

test('N değeri ve görüntü biçimi', () => {
  assert.equal(scaleN({ paper: 1, drawing: 50 }), 50);
  assert.equal(scaleN({ paper: 2, drawing: 1 }), 0.5);
  assert.equal(formatN(50), '1:50');
  assert.equal(formatN(33.3), '1:33,3');
  assert.equal(formatN(0.5), '2:1');
  assert.equal(formatN(0.1), '10:1');
  assert.equal(formatN(0.3), '1:0,3');
  assert.equal(formatN(100, '-'), '1-100');
  assert.equal(defaultName({ paper: 1, drawing: 33.3 }), '1:33,3');
  assert.equal(fmtNum(1 / 3), '0,333333');
});

test('liste temizleme: geçersiz/yinelenen ad atılır, ad boşsa orandan', () => {
  const l = sanitizeList([{ name: '1:75', paper: 1, drawing: 75 }, { name: '1:75', paper: 1, drawing: 80 }, { paper: '1', drawing: '33,3' }, { name: 'x', paper: 0, drawing: 5 }, null, 'a']);
  assert.deepEqual(l, [{ name: '1:75', paper: 1, drawing: 75 }, { name: '1:33,3', paper: 1, drawing: 33.3 }]);
  assert.equal(sanitizeList(Array.from({ length: 500 }, (_, i) => ({ paper: 1, drawing: i + 1 }))).length, 200);
});

test('belgenin listesi: tanımsızsa varsayılan, varsayılanla aynıysa özel sayılmaz', () => {
  assert.equal(scaleListOf({}).length, DEFAULT_SCALES.length);
  assert.equal(isCustomList(DEFAULT_SCALES), false);
  const doc = { _scaleList: [...DEFAULT_SCALES, { name: 'Detay 1:7,5', paper: 1, drawing: 7.5 }] };
  assert.equal(isCustomList(doc._scaleList), true);
  assert.equal(scaleListOf(doc).at(-1).name, 'Detay 1:7,5');
  assert.equal(findByN(scaleListOf(doc), 7.5).name, 'Detay 1:7,5');
  assert.equal(findByN(scaleListOf(doc), 7.6), null);
  assert.deepEqual(resolveScale(scaleListOf(doc), 'detay 1:7,5'), { name: 'Detay 1:7,5', paper: 1, drawing: 7.5 });
  assert.deepEqual(resolveScale([], '1:40'), { name: '1:40', paper: 1, drawing: 40 });
});

test('.vcad yerel kancası: özel liste kaydedilir/yüklenir, varsayılan liste kaydedilmez', async () => {
  const { registry } = await import('../src/ext-api.js');
  await import('../src/ext/scalelist.js');
  const hook = registry.nativeHooks.find((k) => k.key === 'scalelist');
  assert.ok(hook);
  assert.equal(hook.save({}), undefined);
  assert.equal(hook.save({ _scaleList: DEFAULT_SCALES.map((s) => ({ ...s })) }), undefined);
  const data = hook.save({ _scaleList: [{ name: '1:75', paper: 1, drawing: 75 }] });
  assert.deepEqual(data, { v: 1, list: [{ name: '1:75', paper: 1, drawing: 75 }] });
  const d2 = {}; hook.load(d2, JSON.parse(JSON.stringify(data)));
  assert.deepEqual(d2._scaleList, [{ name: '1:75', paper: 1, drawing: 75 }]);
  const d3 = { _scaleList: [{ name: 'eski', paper: 1, drawing: 3 }] }; hook.load(d3, undefined);
  assert.equal(d3._scaleList, undefined);
});

test('antet ve PDF ölçek metni: büyütme 2:1 olarak yazılır', async () => {
  assert.equal(scaleText([{ viewHeight: 100, height: 200 }], 1), '2/1');
  assert.equal(scaleText([{ viewHeight: 10, height: 200 }], 1000), '1/50');
  const doc = new CadDocument();
  doc.addEntities('t', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 50, y: 20 } }]);
  const a = await plotPdf(doc, { window: [0, 0, 50, 20], paper: 'A4', landscape: true, scaleN: 0.5, mono: true, lineMm: 0.18, useLw: false, title: null });
  assert.equal(a.scaleText, '2:1');
  const b = await plotPdf(doc, { window: [0, 0, 50, 20], paper: 'A4', landscape: true, scaleN: 33.3, mono: true, lineMm: 0.18, useLw: false, title: null });
  assert.equal(b.scaleText, '1:33,3');
});
