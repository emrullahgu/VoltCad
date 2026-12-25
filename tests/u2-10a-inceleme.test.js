// Ü2.10a bağımsız inceleme: bulunan hataların gerileme testleri (sentetik fikstür: tests/fixtures/u2-10a.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import * as PW from '../src/dxf/patchwriter.js';
import { DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { setVpFrozen, setVpOverride, vpLayerSnapshot, restoreVpLayers } from '../src/vplayers.js';
import { pruneDynRecord } from '../src/dxf/x2prune.js';
import { removeLayers } from '../src/laytools.js';
import { purgePreview, purgeApply } from '../src/block/purge.js';
import { openDxf, pairsOf, textOf, recsOf, typ, g, hOf, audit, LN, FX, full } from './fixtures/u2-10a.mjs';

const patch = (doc) => { const t = writeDxf2004(doc); assert.equal(PW.lastPatchReport.mode, 'patch', JSON.stringify(PW.lastPatchReport)); return t; };
const MODES = { patch, full };
const vps = (doc) => doc.layouts[0].viewports;

test('blok içi çizim sırası gösterilen / çizdirilen geometriye de uygulanır', () => {
  const doc = openDxf(FX.txt);
  const it = [...doc.items.values()].find((i) => i.e.name === 'KAPI');
  const xs = it.prims.map((p) => (p.pts ? (p.pts[0].x ?? p.pts[0]) : p.x1 ?? p.a?.x)).filter((x) => x !== undefined);
  assert.deepEqual(doc.blocks.get('KAPI').entities.map((e) => e.startPoint.x), [1, 0]);
  assert.deepEqual(xs, [41, 40]);
});

for (const [m, save] of Object.entries(MODES)) {
  test(`pencereye özgü çizgi tipinin LTYPE kaydı yazılır (${m})`, () => {
    const doc = openDxf(FX.txt);
    setVpOverride(vps(doc)[1], 'B', { lt: 'DASHED' });
    const t = save(doc); audit(t);
    assert.ok(recsOf(t).some((r) => typ(r) === 'LTYPE' && g(r, 2) === 'DASHED'));
    assert.equal(vps(openDxf(t))[1].layerOvr.B.lt, 'DASHED');
  });

  test(`blok nesnesi silinince görünürlük listesinde boş işaretçi kalmaz, dinamik veri korunur (${m})`, () => {
    const doc = openDxf(FX.txt), ents = doc.blocks.get('KAPI').entities;
    ents.splice(ents.findIndex((e) => e.startPoint.x === 1), 1);
    const t = save(doc); audit(t);
    const p = recsOf(t).find((r) => typ(r) === 'BLOCKVISIBILITYPARAMETER');
    assert.ok(p, 'parametre korunur');
    assert.equal(p.some((x) => x[0] === 331), false);
    assert.equal(Number(g(p, 94)), 0);
  });
}

test('pruneDynRecord: yalnız ölü işaretçiler çıkar, sayı güncellenir; değişiklik yoksa null', () => {
  const p = [[0, 'BLOCKVISIBILITYPARAMETER'], [5, '1'], [100, 'AcDbBlockVisibilityParameter'], [94, '2'], [331, 'A'], [331, 'B']];
  assert.equal(pruneDynRecord(p, () => false), null);
  const r = pruneDynRecord(p, (h) => h === 'A');
  assert.deepEqual(r.filter((x) => x[0] === 331), [[331, 'B']]); assert.equal(Number(r.find((x) => x[0] === 94)[1]), 1);
});

test('pencere tutamacı genel pencereden küçükken de pencere kaybolmaz (69 numarası dosyadan)', () => {
  // genel pencerenin tutamacı en büyük olsun: LibreDWG numarayı tutamaç sırasına göre verir
  const P = pairsOf(FX.txt), all = recsOf(FX.txt).filter((r) => typ(r) === 'VIEWPORT');
  const over = hOf(all.find((r) => Number(g(r, 69)) === 1)), last = hOf(all.at(-1)), swap = { [over]: last, [last]: over };
  const txt = textOf(P.map(([c, v]) => [c, (c === 5 || (c >= 320 && c <= 369)) && swap[v.trim()] ? swap[v.trim()] : v]));
  audit(txt);
  const doc = openDxf(txt);
  assert.deepEqual(vps(doc).map((v) => v.viewportCenter.x).sort((a, b) => a - b), [100, 250]);
  for (const save of [patch, full]) assert.deepEqual(vps(openDxf(save(openDxf(txt)))).map((v) => v.viewportCenter.x).sort((a, b) => a - b), [100, 250]);
});

test('DWG hedefinde genel pencere en küçük tutamacı alır; geçersiz kılmalar yeni tutamacı izler', () => {
  const t = full(openDxf(FX.txt), DWG_DXF_OPTS); audit(t);
  const v = recsOf(t).filter((r) => typ(r) === 'VIEWPORT').map((r) => [Number(g(r, 69)), parseInt(hOf(r), 16)]);
  assert.ok(v.find((x) => x[0] === 1)[1] < Math.min(...v.filter((x) => x[0] !== 1).map((x) => x[1])));
  assert.equal(vps(openDxf(t))[0].layerOvr.A.aci, 5);
});

test('katman silinince pencere ayarları gider, geri alınınca döner', () => {
  const doc = openDxf(FX.txt), ed = { currentLayer: '0', selection: new Set(), clearSelection() {}, setCurrentLayer() {} };
  assert.deepEqual(vps(doc)[0].frozenLayers, ['B']);
  removeLayers({ model: doc, active: doc, ed }, ['B'], '0', 'sil');
  assert.equal(doc.layers.has('B'), false);
  assert.ok(!vps(doc)[0].frozenLayers?.length, 'aynı adla açılan katman donuk doğmaz');
  doc.undo();
  assert.deepEqual(vps(doc)[0].frozenLayers, ['B']);
});

test('PURGE: pencerede kullanılan çizgi tipi ve dinamik bloğun kaynağı temizlenmez; silinen katmanın pencere ayarı gider', () => {
  const doc = openDxf(FX.txt);
  const kapi = [...doc.items].find(([, i]) => i.e.name === 'KAPI');
  doc.commit('sil', [{ id: kapi[0], before: kapi[1].e, after: null }]);
  doc.ltypes.set('OZEL', { name: 'OZEL', desc: '', pattern: [1, -1] });
  setVpOverride(vps(doc)[1], 'A', { lt: 'OZEL' });
  let p = purgePreview(doc).purgeable;
  assert.ok(!p.blocks.includes('KAPI'), '*U5 KAPI örneğidir');
  assert.ok(!p.linetypes.includes('OZEL'));
  doc.addLayer('BOS', '#00ff00'); setVpFrozen(vps(doc)[1], 'BOS', true);
  p = purgePreview(doc).purgeable; assert.ok(p.layers.includes('BOS'));
  purgeApply(doc, { layers: ['BOS'] });
  assert.ok(!vps(doc)[1].frozenLayers?.length);
  doc.undo(); assert.deepEqual(vps(doc)[1].frozenLayers, ['BOS']);
});

test('pencere katman geri alması katman nesnesi değişse de çalışır', () => {
  const doc = openDxf(FX.txt), s = vpLayerSnapshot(doc);
  doc.layers.get('A').vpFrozenNew = true;
  doc.layers.set('A', structuredClone(doc.layers.get('A'))); // başka komut nesneyi yeniledi
  restoreVpLayers(s);
  assert.ok(!doc.layers.get('A').vpFrozenNew);
});

test('açılamayan pafta tam yazımda boş işaretçi bırakmaz; bozuk sayı (1e999) sayfa ayarına yazılmaz', () => {
  const P = recsOf(FX.txt), lo = P.find((r) => typ(r) === 'LAYOUT' && r.some((p) => p[0] === 1 && p[1] === 'P1'));
  lo.find((p) => p[0] === 72)[1] = '1e999';
  const mk = lo.find((p) => p[0] === 100 && p[1] === 'AcDbPlotSettings'), again = openDxf(textOf(P.flat())); // okunamayan sayı 0 yazılarak açılır: pafta yitmez
  assert.deepEqual(again.layouts.map((l) => l.name), openDxf(FX.txt).layouts.map((l) => l.name)); assert.ok(!/1e999|Infinity|NaN/.test(full(again)));
  mk[1] = '?'; // paftayı alt sınıf adı düşürür
  const doc = openDxf(textOf(P.flat())); mk[1] = 'AcDbPlotSettings';
  assert.deepEqual(doc.layouts.map((l) => [l.name, l.entities.length]), [['Layout1', 2]], 'ön koşul: P1 paftası okunamadı; kâğıt nesneleri yitmez, varsayılan paftaya alınır (src/dxf/paperspace.js)');
  const t = full(doc); audit(t);
  lo.find((p) => p[0] === 72)[1] = '1'; lo.find((p) => p[0] === 148)[1] = '1e999';
  const t2 = full(openDxf(textOf(P.flat()))); audit(t2); assert.ok(!/1e999|Infinity|NaN/.test(t2));
  assert.ok(!/1e999|Infinity|NaN/.test(t));
});

test('.vcad: bozuk uyumluluk verisi açılışı ve kaydı düşürmez', () => {
  const src = JSON.stringify(openDxf(FX.txt).toNative());
  const find = (q) => { if (!q || typeof q !== 'object') return null; if (q.x2) return q; for (const v of Object.values(q)) { const r = find(v); if (r) return r; } return null; };
  let seed = 11; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
  const bad = [null, 1, 'x', [], {}, [[1]], [null], true];
  for (let n = 0; n < 60; n++) {
    const c = JSON.parse(src), nodes = [], h = find(c); assert.ok(h);
    const walk = (q) => { for (const k of Object.keys(q)) { nodes.push([q, k]); if (q[k] && typeof q[k] === 'object') walk(q[k]); } }; walk(h.x2);
    for (let j = 0; j < 2; j++) { const [q, k] = nodes[rnd(nodes.length)]; q[k] = bad[rnd(bad.length)]; }
    const d = new CadDocument(); d.loadNative(c, 'a.vcad'); assert.ok(full(d).length > 1000);
  }
});

test('sıralı çok sayıda blok: her birinin tablosu yazılır, ikinci turda sıra korunur', () => {
  const d = new CadDocument(), N = 400;
  for (let i = 0; i < N; i++) {
    d.blocks.set('B' + i, { name: 'B' + i, basePoint: { x: 0, y: 0, z: 0 }, entities: [LN(0), LN(1), LN(2)] });
    d._insert({ type: 'INSERT', layer: '0', name: 'B' + i, insertionPoint: { x: i, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
  }
  d.reindex();
  const a = openDxf(full(d));
  for (let i = 0; i < N; i++) a.blocks.get('B' + i).entities.reverse();
  const t = full(a); audit(t);
  assert.equal(recsOf(t).filter((r) => typ(r) === 'SORTENTSTABLE').length >= N, true);
  const b = openDxf(t);
  for (let i = 0; i < N; i++) assert.deepEqual(b.blocks.get('B' + i).entities.map((e) => e.startPoint.x), [2, 1, 0]);
});
