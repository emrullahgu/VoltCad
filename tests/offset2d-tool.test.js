// ÖTELE aracı durum makinesi (T Noktadan geçen, E Sil, L Katman, M Çoklu, U Geri al, OFFSETGAPTYPE) — sahte düzenleyiciyle
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { registry } from '../src/ext-api.js';
import { offsetTool, gapTypeTool, offsetSettings } from '../src/ext/offset2d.js';
import { entityDistance } from '../src/offset2d.js';

const near = (a, b, t = 1e-9) => Math.abs(a - b) <= t;
const L = (x1, y1, x2, y2, layer = 'A') => ({ type: 'LINE', layer, colorIndex: 256, startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });
const LW = (pts, closed = false, layer = 'A') => ({ type: 'LWPOLYLINE', layer, colorIndex: 256, flag: closed ? 1 : 0, vertices: pts.map(([x, y, bulge = 0]) => ({ x, y, bulge })) });

function fakeEditor(doc) {
  const ed = {
    doc, sel: new Set(), msgs: [], prompt: '', finished: false, tool: null, currentLayer: 'GECERLI',
    app: { message: (m) => ed.msgs.push(m), offsetDist: 1 },
    tol: () => 0.5,
    setPrompt(p) { if (ed.tool) ed.tool.prompt = p; ed.prompt = p; },
    selectionChanged() {},
    finishTool() { ed.tool = null; ed.finished = true; },
    newEntityProps() { if (!doc.layers.has(ed.currentLayer)) doc.addLayer(ed.currentLayer); return { layer: ed.currentLayer }; },
    hitTest(x, y, tol, filter = null) {
      let best = null, bd = tol;
      for (const it of doc.items.values()) {
        if (filter && !filter(it)) continue;
        const d = entityDistance(it.e, x, y);
        const dd = it.e.type === 'LINE' ? Math.min(...[it.e.startPoint, it.e.endPoint].map((p) => Math.hypot(p.x - x, p.y - y)), segD(it.e, x, y)) : d;
        if (dd < bd) { bd = dd; best = it.id; }
      }
      return best;
    },
  };
  return ed;
}
function segD(e, x, y) {
  const a = e.startPoint, b = e.endPoint, dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const u = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2));
  return Math.hypot(a.x + dx * u - x, a.y + dy * u - y);
}
const start = (ed) => { ed.tool = offsetTool(ed); return ed.tool; };
const ents = (doc, type) => [...doc.items.values()].filter((it) => !type || it.e.type === type).map((it) => it.e);
const reset = () => Object.assign(offsetSettings, { through: false, erase: false, layer: 'source', gapType: 0 });

test('araç eklenti kaydıyla tanımlı; OFFSETGAPTYPE komutu', () => {
  assert.equal(typeof registry.tools.offset, 'function');
  assert.equal(registry.commands.OFFSETGAPTYPE, 'offsetgaptype');
  const ed = fakeEditor(new CadDocument());
  const t = gapTypeTool(ed); ed.tool = t;
  assert.match(t.prompt, /OFFSETGAPTYPE/);
  t.onValue('1');
  assert.equal(offsetSettings.gapType, 1);
  assert.ok(ed.finished);
  reset();
});

test('mesafe + taraf: dikdörtgen polyline dışa, istem metinleri; Enter ile biter', () => {
  reset();
  const doc = new CadDocument();
  const [id] = doc.addEntities('x', [LW([[0, 0], [10, 0], [10, 10], [0, 10]], true)]);
  const ed = fakeEditor(doc);
  const t = start(ed);
  assert.match(t.prompt, /^ÖTELE \(Sil=Hayır, Katman=Kaynak, OFFSETGAPTYPE=0\) — Öteleme mesafesini belirtin veya \[Noktadan geçen\/Sil\/Katman\] <1>:$/);
  assert.equal(t.onValue('2,5'), true);
  assert.equal(ed.app.offsetDist, 2.5);
  assert.match(ed.prompt, /Ötelenecek nesneyi seçin/);
  t.onPoint([10, 5]);
  assert.deepEqual([...ed.sel], [id]);
  assert.match(ed.prompt, /Ötelenecek tarafta bir nokta/);
  t.onPoint([20, 5]);
  const out = ents(doc, 'LWPOLYLINE').find((e) => e.vertices[0].x < 0);
  assert.deepEqual(out.vertices.map((v) => [v.x, v.y]), [[-2.5, -2.5], [12.5, -2.5], [12.5, 12.5], [-2.5, 12.5]]);
  assert.equal(doc.items.size, 2);
  assert.match(ed.prompt, /Ötelenecek nesneyi seçin/); // Çoklu değil: yeni nesne seçimine döner
  t.finish();
  assert.ok(ed.finished);
});

test('iki noktayla mesafe ve Enter ile varsayılan mesafe', () => {
  reset();
  const doc = new CadDocument();
  doc.addEntities('x', [L(0, 0, 10, 0)]);
  const ed = fakeEditor(doc);
  const t = start(ed);
  t.onPoint([0, 0]);
  assert.match(ed.prompt, /İkinci noktayı belirtin/);
  assert.deepEqual(t.base(), [0, 0]);
  t.onPoint([3, 4]);
  assert.equal(ed.app.offsetDist, 5);
  t.onPoint([5, 0]); t.onPoint([5, -1]);
  const l = ents(doc, 'LINE').find((e) => e.startPoint.y !== 0);
  assert.ok(near(l.startPoint.y, -5));
  const t2 = start(ed);
  t2.finish(); // Enter: <5>
  assert.match(ed.prompt, /ÖTELE \(5\)/);
});

test('T Noktadan geçen: mesafe geçiş noktasından; Çoklu ile birden çok geçiş noktası', () => {
  reset();
  const doc = new CadDocument();
  doc.addEntities('x', [L(0, 0, 10, 0)]);
  const ed = fakeEditor(doc);
  const t = start(ed);
  t.onValue('t');
  assert.equal(offsetSettings.through, true);
  assert.match(ed.prompt, /ÖTELE \(Noktadan geçen\)/);
  t.onPoint([5, 0]);
  assert.match(ed.prompt, /Geçiş noktasını belirtin/);
  t.onValue('m');
  assert.match(ed.prompt, /Çoklu/);
  t.onPoint([20, 3]);  // sonsuz doğruya dik uzaklık 3
  t.onPoint([5, -7]);
  const ys = ents(doc, 'LINE').map((e) => e.startPoint.y).sort((a, b) => a - b);
  assert.deepEqual(ys.map((y) => Math.round(y * 1e9) / 1e9), [-7, 0, 3]);
  t.finish(); // Çoklu: Enter → sonraki nesne
  assert.match(ed.prompt, /Ötelenecek nesneyi seçin/);
  t.finish();
  assert.ok(ed.finished);
  // sonraki komutta varsayılan "Noktadan geçen"
  const t2 = start(ed);
  assert.match(t2.prompt, /<Noktadan geçen>/);
  reset();
});

test('M Çoklu (mesafe modunda): her öteleme son sonuçtan yapılır; U son ötelemeyi geri alır', () => {
  reset();
  const doc = new CadDocument();
  doc.addEntities('x', [LW([[0, 0], [10, 0], [10, 10], [0, 10]], true)]);
  const ed = fakeEditor(doc);
  const t = start(ed);
  t.onValue('1');
  t.onPoint([10, 5]);
  t.onValue('ç');
  t.onPoint([30, 5]); t.onPoint([30, 5]); t.onPoint([30, 5]);
  const mins = () => ents(doc, 'LWPOLYLINE').map((e) => Math.min(...e.vertices.map((v) => v.x))).sort((a, b) => a - b);
  assert.deepEqual(mins(), [-3, -2, -1, 0]);
  t.onValue('u');
  assert.deepEqual(mins(), [-2, -1, 0]);
  t.onPoint([30, 5]);
  assert.deepEqual(mins(), [-3, -2, -1, 0]);
  t.onValue('g'); t.onValue('g'); t.onValue('g'); t.onValue('g');
  assert.deepEqual(mins(), [0]);
  assert.ok(ed.msgs.includes('Geri alınacak öteleme yok'));
});

test('E Sil: kaynak silinir (tek geri alma adımında); L Katman: Geçerli', () => {
  reset();
  const doc = new CadDocument();
  const [id] = doc.addEntities('x', [LW([[0, 0], [10, 0], [10, 10]], false, 'KAYNAK')]);
  const ed = fakeEditor(doc);
  const t = start(ed);
  t.onValue('e');
  assert.match(ed.prompt, /kaynak nesne silinsin mi\? \[Evet\/Hayır\] <Hayır>:/);
  t.onValue('evet');
  assert.equal(offsetSettings.erase, true);
  t.onValue('l');
  assert.match(ed.prompt, /katman seçeneğini girin \[Geçerli\/Kaynak\] <Kaynak>:/);
  t.onValue('g');
  assert.equal(offsetSettings.layer, 'current');
  assert.match(ed.prompt, /\(Sil=Evet, Katman=Geçerli, OFFSETGAPTYPE=0\)/);
  t.onValue('1');
  t.onPoint([5, 0]);
  t.onPoint([5, 1]);
  assert.equal(doc.items.has(id), false);
  const all = ents(doc);
  assert.equal(all.length, 1);
  assert.equal(all[0].layer, 'GECERLI');
  assert.deepEqual(all[0].vertices.map((v) => [v.x, v.y]), [[0, 1], [9, 1], [9, 10]]);
  doc.undo();
  assert.equal(doc.items.has(id), true);
  assert.equal(ents(doc).length, 1);
  reset();
});

test('slot: tek tıklamayla iki parça eklenir; çok büyük mesafede ileti, desteklenmeyen tür', () => {
  reset();
  const doc = new CadDocument();
  doc.addEntities('x', [LW([[0, 0], [30, 0], [30, 4], [40, 4], [40, 0], [70, 0], [70, 10], [40, 10], [40, 6], [30, 6], [30, 10], [0, 10]], true)]);
  doc.addEntities('x', [{ type: 'TEXT', layer: 'A', text: 'x', startPoint: { x: 100, y: 100 }, textHeight: 1 }]);
  const ed = fakeEditor(doc);
  const t = start(ed);
  t.onValue('2');
  t.onPoint([0, 5]);
  t.onPoint([15, 5]);
  assert.equal(ents(doc, 'LWPOLYLINE').length, 3);
  assert.ok(ed.msgs.includes('Öteleme 2 parçaya ayrıldı'));
  const t2 = start(ed);
  t2.onValue('6');
  t2.onPoint([0, 5]);
  t2.onPoint([15, 5]);
  assert.equal(ents(doc, 'LWPOLYLINE').length, 3);
  assert.ok(ed.msgs.includes('Bu mesafede öteleme yapılamaz'));
});
