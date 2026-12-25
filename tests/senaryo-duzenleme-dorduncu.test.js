// Dördüncü bağımsız incelemede bulunan düzenleme kusurları.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { createGroup } from '../src/groups.js';
import { translate } from '../src/geometry.js';
import { matchProps } from '../src/matchprop.js';
import { ENT, rig, check } from './senaryo/surucu.mjs';
import { kur, yaz, dugme, alan } from './_bosdeger.js';
import { hatchDialog } from '../src/ext/hatch2.js';

const lib = await LibreDwg.create();
const quiet = (fn) => { const k = ['log', 'warn', 'error'], s = k.map((x) => console[x]); for (const x of k) console[x] = () => {}; try { return fn(); } finally { k.forEach((x, i) => { console[x] = s[i]; }); } };
const read = (name, bytes) => quiet(() => { const d = new CadDocument(); d.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, new Uint8Array(bytes).slice().buffer), name); return d; });
const dxf = (doc) => quiet(() => writeDxf2004(doc)), open = (text) => read('a.dxf', new TextEncoder().encode(text));
const viaDwg = (doc) => read('a.dwg', quiet(() => writeDwgFromDxf(writeDxf2004(doc, DWG_DXF_OPTS), { lib, fork: null, backend: 'js', dwgType: Dwg_File_Type.DWG })).bytes);
const list = (doc) => doc.order.map((id) => doc.items.get(id).e).map((e) => (e._kind === 'arclen' ? 'YAY' + Math.round(e.centerPoint.x) : e.type));
const handles = (doc) => doc.order.map((id) => String(doc.items.get(id).e.handle));
/** Yay ölçüleri: 0, 20 (çizimin başında art arda), 50 (iki nesne arasında) */
const sample = () => {
  const { doc } = rig();
  const ids = doc.addEntities('ekle', [ENT.dimArc(0, 0), ENT.dimArc(20, 0), ENT.line(0, 0), ENT.dimArc(50, 0), ENT.circle(90, 0)]);
  createGroup(doc, { name: 'G1', ids: ids.slice(0, 4) });
  return doc;
};

test('kaydet/aç: yay uzunluğu ölçüsü grubunu, tutamacını ve çizim sırasını korur', () => {
  const doc = sample(), was = handles(doc);
  for (const [name, back] of [['DXF', open(dxf(doc))], ['DWG', viaDwg(doc)]]) {
    assert.deepEqual(list(back), ['YAY0', 'YAY20', 'LINE', 'YAY50', 'CIRCLE'], name);
    assert.deepEqual(handles(back), was, name);
    assert.equal(check(back), null, name);
  }
  const g = open(dxf(doc)).groups.get('G1');
  assert.equal(g.ids.length, 4);
});

test('aç/kaydet yinelenince yay uzunluğu ölçüsü çoğalmaz; taşınan yerinde, kopyalanan bir tane, silinen dönmez', () => {
  let doc = open(dxf(sample()));
  for (let i = 0; i < 2; i++) { doc = open(dxf(doc)); assert.deepEqual(list(doc), ['YAY0', 'YAY20', 'LINE', 'YAY50', 'CIRCLE'], `değişmeden ${i}`); }
  doc.transformIds('taşı', [doc.order[3]], translate(5, 0));
  doc = open(dxf(doc)); assert.deepEqual(list(doc), ['YAY0', 'YAY20', 'LINE', 'YAY55', 'CIRCLE'], 'taşındı');
  doc.transformIds('kopyala', [doc.order[3]], translate(100, 0), true);
  doc = open(dxf(doc)); assert.deepEqual(list(doc), ['YAY0', 'YAY20', 'LINE', 'YAY55', 'CIRCLE', 'YAY155'], 'kopyalandı');
  assert.equal(new Set(handles(doc)).size, 6);
  doc.deleteIds('sil', [doc.order[3]]);
  const text = dxf(doc);
  doc = open(text); assert.deepEqual(list(doc), ['YAY0', 'YAY20', 'LINE', 'CIRCLE', 'YAY155'], 'silindi');
  assert.equal((text.match(/_restore/g) || []).length, 3, 'silinen ölçünün eski bloğu dosyada kalmaz');
  assert.equal(doc.groups.get('G1').ids.length, 3);
});

test('dosyada ölçüsü olmayan yay ölçüsü bloğu (eski sürümün bıraktığı) ölçü olarak dirilmez', () => {
  const lines = dxf(sample()).split(/\r?\n/), out = [];
  let drop = false;
  for (let i = 0; i + 1 < lines.length; i += 2) { // ilk ARC_DIMENSION kaydı çıkarılır, bloğu kalır
    if (lines[i].trim() === '0') drop = lines[i + 1].trim() === 'ARC_DIMENSION' && !out.includes('#');
    if (drop) { if (!out.includes('#')) out.push('#'); continue; }
    out.push(lines[i], lines[i + 1]);
  }
  const doc = open(out.filter((x) => x !== '#').join('\n') + '\n');
  assert.deepEqual(list(doc).filter((x) => x.startsWith('YAY')).sort(), ['YAY20', 'YAY50']);
});

test('ESNET: pencerenin kestiği ama yerinde kalan nesne sayılmaz; hiçbiri kaymadıysa boş geri alma adımı olmaz', () => {
  const run = (ents) => {
    const R = rig(), n = (R.doc.addEntities('ekle', ents), R.doc.undoStack.length);
    R.ed.run('STRETCH'); for (const x of ['C', '6,-20', '40,20', '', '0,0', '5,0']) R.ed.input(x);
    return { steps: R.doc.undoStack.length - n, last: R.msgs.at(-1)[0], doc: R.doc };
  };
  const a = run([ENT.circle(0, 0)]); // yarıçap 8, merkez pencerenin dışında
  assert.deepEqual([a.steps, a.last], [0, 'Değişiklik yok']);
  const b = run([ENT.circle(0, 0), ENT.line(0, 0)]);
  assert.deepEqual([b.steps, b.last], [1, '1 nesne uzatıldı/taşındı']);
  assert.equal(b.doc.items.get(b.doc.order[1]).e.endPoint.x, 25);
});

test('ÖTELE: sonsuza taşan mesafe reddedilir, istem sürer', () => {
  const { doc, ed } = rig();
  doc.addEntities('ekle', [ENT.line(0, 0)]);
  ed.run('OFFSET');
  assert.doesNotThrow(() => ed.input('1e999'));
  assert.equal(ed.tool.phase, 'dist');
  ed.input('2'); assert.equal(ed.tool.phase, 'pick');
});

test('ÖZELLİK EŞLE: genişlik sivrilen polyline’a da bütünüyle geçer (0 olan uçlar dahil)', () => {
  const { e } = matchProps(ENT.plineWide(0, 0), ENT.plineTaper(50, 0));
  assert.equal(e.constantWidth, 1.5);
  for (const v of e.vertices) assert.deepEqual([v.startWidth, v.endWidth], [1.5, 1.5]);
});

test('TARAMA DÜZENLE penceresi: 0 ya da eksi ölçek sessizce 1 olmaz, pencere açık kalır', () => {
  for (const [kind, label] of [['pattern', /^Ölçek/], ['user', /^Çizgi aralığı/]]) for (const v of ['0', '-2']) {
    const H = kur(); hatchDialog({ kind, patternName: 'ANSI31', angle: 30, scale: 2 }, { edit: true });
    yaz(alan(H.form, label), v, 'input'); dugme(H.form, /^Tamam$/).click();
    assert.equal(H.kapandi, false, `${kind} ${v}`);
    assert.ok(H.toasts.some(([m, e]) => e && /Sıfırdan büyük/.test(m)));
    yaz(alan(H.form, label), '3', 'input'); dugme(H.form, /^Tamam$/).click();
    assert.equal(H.sonuc.scale, 3);
  }
});
