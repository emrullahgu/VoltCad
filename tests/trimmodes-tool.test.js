// KIRP/UZAT araç durum makinesi (K kenarlar, Ç çit, E kenar modu, G geri al, Shift+tık) — sahte düzenleyiciyle
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { registry } from '../src/ext-api.js';
import { trimExtendTool, trimSettings } from '../src/ext/trimmodes.js';

const near = (a, b, t = 1e-9) => Math.abs(a - b) <= t;
const L = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });

function segDist(x, y, a, b, c, d) {
  const dx = c - a, dy = d - b, l2 = dx * dx + dy * dy;
  const u = l2 ? Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / l2)) : 0;
  return Math.hypot(a + u * dx - x, b + u * dy - y);
}

/** Editor arayüzünün araçların kullandığı alt kümesi */
function fakeEditor(doc) {
  const ed = {
    doc, sel: new Set(), msgs: [], prompt: '', finished: false, tool: null,
    app: { message: (m) => ed.msgs.push(m) },
    tol: () => 0.5,
    setPrompt(p) { if (ed.tool) ed.tool.prompt = p; ed.prompt = p; },
    selectionChanged() {},
    finishTool() { ed.tool = null; ed.finished = true; },
    hitTest(x, y, tol, filter = null) {
      let best = null, bd = tol;
      for (const it of doc.items.values()) {
        if (filter && !filter(it)) continue;
        for (const p of it.prims) {
          if (p.t !== 'pl') continue;
          for (let i = 0; i + 3 < p.pts.length; i += 2) { const d = segDist(x, y, p.pts[i], p.pts[i + 1], p.pts[i + 2], p.pts[i + 3]); if (d < bd) { bd = d; best = it.id; } }
        }
      }
      return best;
    },
    boxSelect([x0, y0, x1, y1]) { return [...doc.items.values()].filter((it) => it.bbox[0] >= x0 && it.bbox[2] <= x1 && it.bbox[1] >= y0 && it.bbox[3] <= y1).map((it) => it.id); },
  };
  return ed;
}
const start = (ed, kind) => { ed.tool = trimExtendTool(ed, kind); return ed.tool; };
const lines = (doc) => [...doc.items.values()].filter((it) => it.e.type === 'LINE').map((it) => it.e);
const spans = (doc, y) => lines(doc).filter((e) => near(e.startPoint.y, y) && near(e.endPoint.y, y)).map((e) => [e.startPoint.x, e.endPoint.x].sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]);

test('araçlar eklenti kaydıyla tanımlı (TR/EX komutları trim/extend adlarına çözülür)', () => {
  assert.equal(typeof registry.tools.trim, 'function');
  assert.equal(typeof registry.tools.extend, 'function');
});

test('K: kesici kenar seçimi → yalnız seçili kenarlara göre kırpma; G geri alır', () => {
  const doc = new CadDocument();
  const [h] = doc.addEntities('x', [L(0, 0, 100, 0)]);
  const [v1, v2, v3] = doc.addEntities('x', [L(30, -10, 30, 10), L(70, -10, 70, 10), L(50, -10, 50, 10)]);
  const ed = fakeEditor(doc);
  const t = start(ed, 'trim');
  assert.match(t.prompt, /^KIRP \(kenar: tümü, kenar modu: uzatma yok\) — .* veya \[Kenarlar\/keSişen\/Mod\/İzdüşüm\/siL\]:$/);
  assert.equal(t.onValue('k'), true);
  assert.match(ed.prompt, /Kesici kenarlarını seçin/);
  t.onPoint([30, 5]); t.onPoint([70, 5]);
  assert.deepEqual([...ed.sel].sort(), [v1, v2].sort()); // seçili kenarlar vurgulanır
  t.finish();
  assert.match(ed.prompt, /^KIRP \(kenar: 2 seçili/);
  t.onPoint([40, 0]);
  assert.deepEqual(spans(doc, 0), [[0, 30], [70, 100]]);
  assert.ok(doc.items.has(v3) && !doc.items.has(h));
  assert.equal(t.onValue('G'), true);
  assert.deepEqual(spans(doc, 0), [[0, 100]]);
  assert.ok(doc.items.has(h));
  t.onValue('G');
  assert.match(ed.msgs.at(-1), /Geri alınacak işlem yok/);
  t.finish();
  assert.ok(ed.finished && ed.sel.size === 0);
});

test('K: kenar seçilmeden Enter → tüm nesneler (hızlı mod); pencere ile kenar seçimi', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [L(0, 0, 100, 0)]);
  const [v1, v2] = doc.addEntities('x', [L(30, -10, 30, 10), L(70, -10, 70, 10)]);
  const ed = fakeEditor(doc);
  const t = start(ed, 'trim');
  t.onValue('K'); t.finish();
  assert.match(ed.msgs.at(-1), /tüm nesneler kesici/);
  t.onValue('K');
  t.onPoint([20, -20]); // boş alan: pencere ilk köşe
  assert.match(ed.prompt, /Karşı köşeyi belirtin/);
  t.onPoint([80, 20]);  // pencere: yalnız tamamen içeride kalanlar (iki dikey)
  assert.deepEqual([...ed.sel].sort(), [v1, v2].sort());
  t.finish();
  t.onPoint([50, 0]);
  assert.deepEqual(spans(doc, 0), [[0, 30], [70, 100]]);
});

test('kesici kenar kırpılınca yerine parçaları kenar kümesine girer', () => {
  const doc = new CadDocument();
  const [h] = doc.addEntities('x', [L(0, 0, 100, 0)]);
  const [v1] = doc.addEntities('x', [L(30, -10, 30, 10)]);
  doc.addEntities('x', [L(70, -10, 70, 10)]);
  const ed = fakeEditor(doc);
  const t = start(ed, 'trim');
  t.onValue('K'); t.onPoint([0.5, 0]); t.onPoint([30, 5]); t.finish(); // kenarlar: H ve x=30
  t.onPoint([30, -8]); // x=30 çizgisinin alt ucu H'ye göre kırpılır
  assert.equal(t.edges.size, 2);
  assert.ok(!t.edges.has(v1) && t.edges.has(h));
  t.onValue('G');
  assert.ok(t.edges.has(v1));
});

test('Ç: çit ile kırpma tek geri alma adımı; G son çit noktasını siler', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [L(0, 0, 100, 0), L(0, 20, 100, 20)]);
  doc.addEntities('x', [L(30, -10, 30, 30), L(70, -10, 70, 30)]);
  const ed = fakeEditor(doc);
  const t = start(ed, 'trim');
  assert.equal(t.onValue('ç'), true);
  assert.match(ed.prompt, /Çit — İlk çit noktasını belirtin/);
  t.onPoint([50, -5]); t.onPoint([90, 90]); t.onValue('G');
  assert.equal(t.pts.length, 1);
  assert.deepEqual(t.base(), [50, -5]);
  t.onPoint([50, 25]);
  const n0 = doc.undoStack.length;
  t.finish();
  assert.equal(doc.undoStack.length, n0 + 1);
  assert.deepEqual(spans(doc, 0), [[0, 30], [70, 100]]);
  assert.deepEqual(spans(doc, 20), [[0, 30], [70, 100]]);
  assert.match(ed.msgs.at(-1), /2 nesne kırpıldı/);
  assert.equal(t.phase, 'main');
  t.onValue('G');
  assert.deepEqual(spans(doc, 0), [[0, 100]]);
});

test('Ç (UZAT): çite değen uçlar uzar', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [L(0, 0, 10, 0), L(0, 5, 10, 5)]);
  doc.addEntities('x', [L(50, -10, 50, 20)]);
  const ed = fakeEditor(doc);
  const t = start(ed, 'extend');
  t.onValue('F'); t.onPoint([8, -2]); t.onPoint([8, 8]); t.finish();
  assert.deepEqual(spans(doc, 0), [[0, 50]]);
  assert.deepEqual(spans(doc, 5), [[0, 50]]);
});

test('Shift+tık: KIRP içinde uzatır, UZAT içinde kırpar', () => {
  const doc = new CadDocument();
  const [a] = doc.addEntities('x', [L(0, 0, 10, 0)]);
  doc.addEntities('x', [L(50, -10, 50, 10)]);
  const ed = fakeEditor(doc);
  const t = start(ed, 'trim');
  t.onPoint([9, 0], { shiftKey: true });
  assert.ok(near(doc.items.get(a).e.endPoint.x, 50));
  const u = start(ed, 'extend');
  const [h] = doc.addEntities('x', [L(40, 30, 60, 30), L(45, 25, 45, 35)]);
  u.onPoint([55, 30], { shiftKey: true }); // x=45 kesicisinin sağındaki parça silinir
  assert.ok(!doc.items.has(h));
  assert.deepEqual(spans(doc, 30), [[40, 45]]);
});

test('E: kenar modu TRIM ve EXTEND arasında ortak; Uzat modunda kısa sınırın uzantısına uzar', () => {
  trimSettings.edgeExtend = false;
  const doc = new CadDocument();
  const [a] = doc.addEntities('x', [L(0, 0, 10, 0)]);
  doc.addEntities('x', [L(50, 10, 50, 20)]);
  const ed = fakeEditor(doc);
  const t = start(ed, 'extend');
  t.onPoint([9, 0]);
  assert.match(ed.msgs.at(-1), /sınır bulunamadı/);
  assert.equal(t.onValue('e'), true); // AutoCAD: Edge seçeneği kip sorar
  assert.match(ed.prompt, /Örtük kenar uzatma modunu girin \[Uzat\/uzatMa\] <uzatMa>:$/);
  assert.equal(t.onValue('Uzat'), true);
  assert.equal(trimSettings.edgeExtend, true);
  assert.match(ed.prompt, /^UZAT \(sınır: tümü, kenar modu: uzat\)/);
  t.onPoint([9, 0]);
  assert.ok(near(doc.items.get(a).e.endPoint.x, 50));
  const t2 = start(ed, 'trim');
  assert.match(t2.prompt, /kenar modu: uzat\)/);
  t2.onValue('E'); t2.onValue('_No');
  assert.equal(trimSettings.edgeExtend, false);
});

test('UZAT: açık polyline yay ucu kendi çemberi üzerinde uzar (araç üzerinden)', () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('x', [{ type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: [{ x: 0, y: 100, bulge: 0 }, { x: 10, y: 100, bulge: Math.tan(Math.PI / 8) }, { x: 20, y: 110, bulge: 0 }] }]);
  doc.addEntities('x', [L(-50, 115, 50, 115)]);
  const ed = fakeEditor(doc);
  const t = start(ed, 'extend');
  t.onPoint([20, 110]);
  const v = doc.items.get(id).e.vertices;
  assert.ok(near(v[2].x, 10 + 5 * Math.sqrt(3), 1e-9) && near(v[2].y, 115, 1e-9));
  assert.ok(near(v[1].bulge, Math.tan(Math.PI / 6), 1e-12));
});

test('G: araç dışında yapılan değişiklik varsa geri alma reddedilir', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [L(0, 0, 100, 0)]);
  doc.addEntities('x', [L(30, -10, 30, 10), L(70, -10, 70, 10)]);
  const ed = fakeEditor(doc);
  const t = start(ed, 'trim');
  t.onPoint([50, 0]);
  doc.addEntities('başka', [L(0, 50, 1, 50)]);
  t.onValue('G');
  assert.match(ed.msgs.at(-1), /başka bir değişiklik/);
  assert.equal(doc.undoStack.at(-1).label, 'başka');
});
