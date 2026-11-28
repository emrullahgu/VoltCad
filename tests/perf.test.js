// Büyük dosya performansı: hızlı yolların özgün davranışla birebir aynı sonuç verdiğinin sınanması
import { test } from 'node:test';
import assert from 'node:assert';
import { selectK, robustExtents, extentsReference, removeFromOrder, orderedCandidates } from '../src/perf.js';
import { CadDocument } from '../src/document.js';
import { textWidth } from '../src/geometry.js';

// tekrarlanabilir sözde rastgele (mulberry32)
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

test('selectK: k. en küçük eleman sıralama ile aynı (yinelenen değerler, 600+ eleman dahil)', () => {
  const r = rng(1);
  for (const n of [1, 2, 7, 50, 601, 2000, 20000]) {
    for (const dup of [false, true]) {
      const a = Float64Array.from({ length: n }, () => (dup ? Math.floor(r() * 20) : r() * 1e6 - 5e5));
      const sorted = a.slice().sort();
      for (const p of [0, 0.01, 0.5, 0.9, 0.99, 1]) {
        const k = Math.floor(p * (n - 1));
        assert.strictEqual(selectK(a.slice(), k), sorted[k], `n=${n} k=${k}`);
      }
    }
  }
});

test('robustExtents: elle hesaplanan örnek — uzak aykırı kutu dışlanır', () => {
  // 10 birim kare yan yana (x: 0..10, y: 0..1) + (1e6, 1e6) konumunda tek aykırı kare
  const boxes = [];
  for (let i = 0; i < 10; i++) boxes.push([i, 0, i + 1, 1]);
  boxes.push([1e6, 1e6, 1e6 + 1, 1e6 + 1]);
  // p90 = √2, cx yüzdelikleri 0.5 / 9.5 → sx = 9; merkez penceresi [-17.5, 27.5] → aykırı dışarıda
  assert.deepStrictEqual(robustExtents(boxes), [0, 0, 10, 1]);
  assert.deepStrictEqual(extentsReference(boxes), [0, 0, 10, 1]);
  // 8'den az kutu: doğrudan birleşim (aykırı dahil)
  assert.deepStrictEqual(robustExtents([[0, 0, 1, 1], [5, 5, 6, 7]]), [0, 0, 6, 7]);
  assert.strictEqual(robustExtents([]), null);
});

test('robustExtents: rastgele çizimlerde başvuru algoritmasıyla birebir aynı', () => {
  const r = rng(7);
  for (let trial = 0; trial < 60; trial++) {
    const n = [8, 9, 30, 500, 5000][trial % 5];
    const boxes = [];
    for (let i = 0; i < n; i++) {
      const x = r() * 1000, y = r() * 600, w = r() < 0.05 ? r() * 1e5 : r() * 20, h = r() * 20;
      const far = r() < 0.02 ? 1e7 * (r() - 0.5) : 0;
      boxes.push([x + far, y, x + far + w, y + h]);
    }
    if (trial % 7 === 0) boxes.push([3, 3, 3, 3]); // sıfır boyutlu kutu
    assert.deepStrictEqual(robustExtents(boxes), extentsReference(boxes), `deneme ${trial}`);
  }
  // sonlu olmayan değer: başvuru algoritmasına düşer
  const bad = Array.from({ length: 12 }, (_, i) => [i, 0, i + 1, 1]);
  bad.push([Infinity, 0, Infinity, 1]);
  assert.deepStrictEqual(robustExtents(bad), extentsReference(bad));
});

test('removeFromOrder: tek tek indexOf + splice ile aynı konumlar ve sonuç', () => {
  const r = rng(3);
  for (let trial = 0; trial < 40; trial++) {
    const n = 50 + Math.floor(r() * 500);
    const order = Array.from({ length: n }, (_, i) => i * 3 + 1);
    const ids = [];
    for (let k = 0; k < Math.floor(r() * n); k++) { const id = order[Math.floor(r() * n)]; if (!ids.includes(id)) ids.push(id); }
    if (trial % 4 === 0) ids.push(-5); // sırada olmayan kimlik → -1
    const ref = order.slice(), refIdx = [];
    for (const id of ids) { const i = ref.indexOf(id); refIdx.push(i); if (i >= 0) ref.splice(i, 1); }
    const got = order.slice();
    const idx = removeFromOrder(got, ids);
    assert.deepStrictEqual([...idx], refIdx);
    assert.deepStrictEqual(got, ref);
  }
  // yinelenen kimlik: dokunmadan null
  const o = [1, 2, 3];
  assert.strictEqual(removeFromOrder(o, [2, 2]), null);
  assert.deepStrictEqual(o, [1, 2, 3]);
  // küçük elle örnek: [a,b,c,d] → önce c (konum 2), sonra a (konum 0)
  const o2 = ['a', 'b', 'c', 'd'];
  assert.deepStrictEqual([...removeFromOrder(o2, ['c', 'a'])], [2, 0]);
  assert.deepStrictEqual(o2, ['b', 'd']);
  const o3 = ['a', 'b', 'c', 'd'];
  assert.deepStrictEqual([...removeFromOrder(o3, ['a', 'c'])], [0, 1]); // a silinince c bir sola kayar
});

const line = (x, y, L = 8, layer = '0') => ({ type: 'LINE', layer, colorIndex: 256, startPoint: { x, y }, endPoint: { x: x + L, y: y + L / 2 } });
function gridDoc(n, seed = 5) {
  const r = rng(seed);
  const doc = new CadDocument();
  const ents = [];
  for (let i = 0; i < n; i++) ents.push(i % 50 === 0 ? { type: 'CIRCLE', layer: '0', colorIndex: 256, center: { x: r() * 2000, y: r() * 1000 }, radius: 5 + r() * 40 } : line(r() * 2000, r() * 1000, 2 + r() * 30));
  ents.push(line(-5000, -5000, 12000)); // ızgarada "büyük" sınıfına düşen uzun çizgi
  doc.load({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: ents, header: { INSUNITS: 4 } }, 'test');
  return doc;
}
const hits = (doc, ids, x0, y0, x1, y1) => ids.filter((id) => { const b = doc.items.get(id)?.bbox; return b && !(b[2] < x0 || b[0] > x1 || b[3] < y0 || b[1] > y1); });

test('orderedCandidates: görünüme değen öğeler doc.order sırasıyla, düz döngüyle aynı', () => {
  const doc = gridDoc(9000);
  const r = rng(11);
  const check = (label) => {
    for (let k = 0; k < 40; k++) {
      const w = 5 + r() * 300, x0 = r() * 2100 - 50, y0 = r() * 1100 - 50;
      const v = [x0, y0, x0 + w, y0 + w * 0.6];
      assert.deepStrictEqual(hits(doc, orderedCandidates(doc, ...v), ...v), hits(doc, doc.order, ...v), `${label} #${k}`);
    }
  };
  check('ilk');
  const near = orderedCandidates(doc, 100, 100, 150, 130);
  assert.notStrictEqual(near, doc.order, 'yakın görünümde ızgara yolu kullanılır');
  assert.ok(near.length < doc.order.length / 10);
  // çizim sırası değişince (reorder yeni dizi atar) ve silme/ekleme sonrası dizin yenilenir
  doc.reorder(doc.order.filter((_, i) => i % 3 === 0), 'front');
  check('öne al');
  doc.deleteIds('sil', doc.order.filter((_, i) => i % 7 === 0));
  doc.addEntities('ekle', Array.from({ length: 200 }, (_, i) => line(i * 9, 500 - i)));
  check('sil/ekle');
  doc.undo(); doc.undo();
  check('geri al');
  // görünüm çizimin çoğunu kapsıyorsa (veya çizim küçükse) doc.order'ın kendisi döner
  assert.strictEqual(orderedCandidates(doc, -100, -100, 3000, 2000), doc.order);
  const small = gridDoc(100);
  assert.strictEqual(orderedCandidates(small, 0, 0, 10, 10), small.order);
});

test('doc.load: ızgara tek seferde kurulur; her öğe kendi kutusuyla bulunur, extents aynı', () => {
  const doc = gridDoc(6000);
  assert.ok(doc.grid && doc.grid.size > 0 && doc.grid.size < 1000, 'ızgara hücresi çizim sınırlarından');
  for (const it of doc.items.values()) {
    const b = it.bbox;
    assert.ok(doc.query(b[0], b[1], b[2], b[3]).has(it.id));
  }
  const boxes = [...doc.items.values()].map((it) => it.bbox);
  assert.deepStrictEqual(doc.extents(false), extentsReference(boxes));
});

test('toplu silme: SİL / geri al / yinele sıra ve ızgara tutarlı (tek tek yöntemle aynı)', () => {
  const doc = gridDoc(3000);
  const before = doc.order.slice();
  // ekle → öne al → geri al (silme, konum kaydı 'before' tarafında) → yinele (aynı konumlara ekleme)
  const ids = doc.addEntities('ekle', Array.from({ length: 150 }, (_, i) => line(i, i)));
  doc.reorder(ids, 'back');
  const withNew = doc.order.slice();
  doc.undo(); // reorder geri alınmaz (geri al yığınına girmez): ekleme geri alınır → 150 toplu silme
  assert.deepStrictEqual(doc.order, before);
  assert.ok(ids.every((id) => !doc.items.has(id) && !doc.query(-1, -1, 200, 200).has(id)));
  doc.redo();
  assert.deepStrictEqual(doc.order, withNew, 'yinele aynı konumlara ekler');
  // SİL: geri alınınca öğeler (özgün davranış) sona eklenir; içerik ve ızgara tutarlı
  const del = doc.order.filter((_, i) => i % 5 === 1);
  doc.deleteIds('sil', del);
  assert.strictEqual(doc.order.length, withNew.length - del.length);
  assert.ok(del.every((id) => !doc.items.has(id)));
  doc.undo();
  assert.deepStrictEqual([...doc.order].sort((a, b) => a - b), [...withNew].sort((a, b) => a - b));
  for (const id of del) { const b = doc.items.get(id).bbox; assert.ok(doc.query(b[0], b[1], b[2], b[3]).has(id)); }
});

test('toplu silme ölçeklenir: 90 bin öğeden 30 bin silme + geri al < 2 sn (eski yöntem O(m·N))', () => {
  const doc = new CadDocument();
  const ents = Array.from({ length: 90000 }, (_, i) => line((i % 300) * 10, Math.floor(i / 300) * 10, 5));
  doc.load({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: ents, header: {} }, 'büyük');
  const del = doc.order.filter((_, i) => i % 3 === 2);
  const t = performance.now();
  doc.deleteIds('sil', del);
  doc.undo();
  const ms = performance.now() - t;
  assert.strictEqual(doc.items.size, 90000);
  assert.ok(ms < 2000, `süre ${ms.toFixed(0)} ms`);
});

test('kopyala (transformIds copy): yeni kimlikler, taşınmış taze kopyalar, geri al', () => {
  const doc = new CadDocument();
  const [a, b] = doc.addEntities('ekle', [line(0, 0, 10), { ...line(5, 5, 2), handle: 'AB' }]);
  const ids = doc.transformIds('kopyala', [a, b], [1, 0, 0, 1, 100, 0], true);
  assert.strictEqual(ids.length, 2);
  assert.ok(ids.every((id) => id !== a && id !== b && doc.items.has(id)));
  const c = doc.items.get(ids[0]).e, c2 = doc.items.get(ids[1]).e;
  assert.deepStrictEqual([c.startPoint.x, c.endPoint.x], [100, 110]);
  assert.strictEqual(c2.handle, undefined, 'kopyanın tanıtıcısı silinir');
  c.startPoint.x = -1; // kopya özgünle paylaşılmaz
  assert.strictEqual(doc.items.get(a).e.startPoint.x, 0);
  assert.deepStrictEqual(doc.order, [a, b, ...ids]);
  doc.undo();
  assert.deepStrictEqual(doc.order, [a, b]);
  doc.redo();
  assert.deepStrictEqual(doc.items.get(ids[0]).e.startPoint.x, 100, 'yinele geri alma kaydındaki taze kopyayı kullanır');
});

test('yazı genişliği önbelleği: aynı dize aynı genişlik (Node yedek ölçümü: 0,6 em/karakter)', () => {
  // Node'da tuval yok: genişlik = karakter × 60 px / 100 px × (h / 0,716)
  const w = textWidth('ABC', 10);
  assert.ok(Math.abs(w - 1.8 * (10 / 0.716)) < 1e-9, String(w));
  assert.strictEqual(textWidth('ABC', 10), w);
  assert.ok(Math.abs(textWidth('ABC', 20) - 2 * w) < 1e-9);
});
