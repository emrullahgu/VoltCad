// r6 denetim düzeltmeleri: yabancı tanım tutamacı, ayırma sonrası kalan tanımlar, XDATA sınırı, yavaşlıklar, dolgulu açık yol, PDF okuma sayısı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as X from './raster-fixture.js';
import { underlayDxf, makePdf } from './pdf-fixture.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { CadDocument, transformEntity } from '../src/document.js';
import { makePdfUnderlay, isPdfUnderlay, underlayFromRaw, underlayGroups, fitPage } from '../src/raster/pdfunder.js';
import { restoreFrame } from '../src/raster/pdfdwg.js';
import { detachDef } from '../src/raster/edit.js';
import { clipPatch, clipPixels, pixelToWorld } from '../src/raster/image.js';
import { createImageLoader } from '../src/raster/store.js';
import { snapIndex, underShapes } from '../src/raster/pdfsnap.js';
import { vectorize } from '../src/raster/vectorize.js';
import { importPdfDoc } from '../src/pdfimport2.js';
import * as R from '../src/raster/pdfrender.js';

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
pdfjs.GlobalWorkerOptions.workerSrc = new URL('../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).href;
const cv = await import('@napi-rs/canvas').catch(() => null), skip = cv ? false : '@napi-rs/canvas yok';
Object.assign(R.env, { lib: async () => pdfjs, canvas: (w, h) => cv.createCanvas(w, h), blob: async (c) => new Blob([await c.encode('png')], { type: 'image/png' }) });

const mk = (p, key, h0) => { const e = makePdfUnderlay({ path: p, key, wpt: 200, hpt: 100, x: 0, y: 0, scale: 1 }); if (h0) e._idef.h0 = h0; return e; };
/** Dosya tutarlı mı: her 340 bir tanımı gösterir, tutamaç yinelenmez → [altlığın gösterdiği yol] */
function paths(txt) {
  const recs = X.recsOf(txt), by = new Map();
  for (const r of recs) if (r.h) { assert.ok(!by.has(r.h), `yinelenen tutamaç ${r.h} (${r.type})`); by.set(r.h, r); }
  return recs.filter((r) => r.type === 'PDFUNDERLAY').map((r) => { const d = by.get(X.val(r, 340)); assert.equal(d?.type, 'PDFDEFINITION', 'boşta tanım işaretçisi'); return X.val(d, 1); }).sort();
}
const P0 = '.\\pdf\\plan.pdf';

test('başka çizimden gelen altlığın tutamacı / adı bu çizimin tanımıyla çakışsa da iki altlık kendi dosyasını gösterir', () => {
  for (const key of ['other - 1', 'plan - 1']) for (const patch of [true, false]) {
    const d = X.open(underlayDxf());
    d.addEntities('x', [mk('other.pdf', key, 'D10')]);
    assert.deepEqual(paths(writeDxf2004(d, { patch })), [P0, P0, 'other.pdf'], `${key} ${patch}`);
    const b = X.open(underlayDxf()); // blok içinde: modelden önce yazılır
    b.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0, z: 0 }, entities: [mk('other.pdf', key, 'D10')] });
    b.addEntities('x', [{ type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
    assert.deepEqual(paths(writeDxf2004(b, { patch })), [P0, P0, 'other.pdf'], `blok ${key} ${patch}`);
  }
});

test('ayırma: başka tanımlar ve ham taşınan altlığın tanımı dosyada kalır', () => {
  const tilt = [[10, 0], [20, 0], [30, 0], [41, 1], [42, 1], [43, 1], [50, 0], [210, 0], [220, 0], [230, -1], [280, 2], [281, 100], [282, 0]];
  const d = X.open(underlayDxf({ body: tilt, body2: tilt }));
  d._raster = { vars: null, unused: [], removed: ['FFF'] }; // başka bir resim ayrılmış
  for (const patch of [true, false]) assert.deepEqual(paths(writeDxf2004(d, { patch })), [P0, P0]);
  const e = X.open(underlayDxf());
  for (const k of [1, 2]) detachDef(e, e, { key: `plan - ${k}`, path: P0, pdf: true }, 'a');
  for (const patch of [true, false]) assert.deepEqual(X.recsOf(writeDxf2004(e, { patch })).filter((r) => r.type === 'PDFDEFINITION').map((r) => X.val(r, 1)), ['eski.pdf']);
  // aynı tanımı biri yerel, biri ham iki altlık kullanıyorsa ayırma tanımı silmez
  const m = X.open(underlayDxf({ body2: tilt })), raw = [...m.items.values()].find((i) => i.e._pass?.raw).e;
  raw._pass.raw.find((p) => p[0] === 340)[1] = 'D10';
  detachDef(m, m, { key: 'plan - 1', path: P0, pdf: true }, 'a');
  assert.deepEqual(m._raster.removed, []);
});

test('çok köşeli kırpma DWG R2000 XDATA sınırını aşmaz, altlık geri kurulur', () => {
  for (const [n, invert] of [[200, false], [3000, false], [3000, true]]) {
    const d = new CadDocument(), e = makePdfUnderlay({ path: 'C:\\İş\\a.pdf', key: 'a - 1', wpt: 842, hpt: 595, x: 1000, y: 2000, scale: 2540, rotation: 0.3, lay: ['-Mobilya'] });
    Object.assign(e, clipPatch(e, Array.from({ length: n }, (_, i) => [9000 + 5000 * Math.cos((i * 2 * Math.PI) / n), 12000 + 5000 * Math.sin((i * 2 * Math.PI) / n)]), { invert }));
    d.addEntities('x', [e]);
    const s = X.quiet(() => writeDxf2004(d, DWG_DXF_OPTS)), xd = X.recsOf(s).find((r) => r.type === 'LWPOLYLINE').P.filter((p) => p[0] === 1000);
    assert.ok(xd.reduce((a, p) => a + p[1].length + 3, 0) < 16383, `XDATA ${n}`);
    const w = X.quiet(() => writeDwgFromDxf(s, { lib: X.lib })); assert.ok(w.check.ok);
    const g = [...X.open(w.bytes, 'a.dwg').items.values()][0].e;
    assert.ok(isPdfUnderlay(g)); assert.deepEqual(g._und.lay, ['-Mobilya']); assert.equal(g.clipMode, invert ? 1 : 0);
    const ring = clipPixels(g).map(([x, y]) => pixelToWorld(g, x, y)), dev = Math.max(...ring.map(([x, y]) => Math.abs(Math.hypot(x - 9000, y - 12000) - 5000)));
    if (!invert) { assert.equal(ring.length, n); assert.ok(dev < 1e-4, String(dev)); } else assert.ok(ring.length > 60 && dev < 10, `${ring.length} ${dev}`); // 1:100'de 0,1 mm
    if (n === 3000 && !invert) { // çerçeve başka programda taşınıp döndürülmüş
      const m = X.parse(s), pl = m.entities.find((q) => q.type === 'LWPOLYLINE'), M = [0, 2, -2, 0, 500, 600];
      pl._pass = { xd: m.pass.ents[pl.handle].xd }; transformEntity(pl, M);
      assert.ok(restoreFrame(pl)); const want = structuredClone(e); transformEntity(want, M);
      for (const k of ['position', 'uPixel', 'vPixel']) for (const c of ['x', 'y']) assert.ok(Math.abs(pl[k][c] - want[k][c]) < 0.05, `${k}.${c}`);
    }
  }
});
test('kenarı yaya çevrilmiş çerçeve altlığa dönüştürülmez (değişiklik kaybolmasın)', () => {
  const d = new CadDocument(); d.addEntities('x', [mk('a.pdf', 'a - 1')]);
  const m = X.parse(X.quiet(() => writeDxf2004(d, DWG_DXF_OPTS))), pl = m.entities.find((q) => q.type === 'LWPOLYLINE');
  pl._pass = { xd: m.pass.ents[pl.handle].xd }; pl.vertices[1].bulge = 0.5;
  assert.equal(restoreFrame(pl), false); assert.equal(pl.vertices.length, 4);
});
test('ters kırpmanın türetilmiş köşeleri (12/22) sınır değişince yazılmaz', () => {
  const raw = [[100, 'AcDbUnderlayReference'], [340, 'D10'], [10, 0], [20, 0], [30, 0], [41, 1], [42, 1], [43, 1], [50, 0], [280, 19], [281, 100], [282, 0], [11, 1], [21, 1], [11, 3], [21, 4], [12, 0], [22, 0], [12, 9], [22, 9]];
  const e = { type: 'PDFUNDERLAY', ...underlayFromRaw(raw, [{ h0: 'D10', key: 'k', path: 'a.pdf', page: '1' }]) }, n = () => underlayGroups(e).filter((p) => p[0] === 12).length;
  assert.equal(n(), 2); fitPage(e, 595, 842); assert.equal(n(), 2);
  Object.assign(e, clipPatch(e, [[0, 0], [1, 1]])); assert.equal(n(), 0);
});

test('yoğun PDF uzaktan bakarken yakalamayı yavaşlatmaz; en yakın çizgi yine bulunur', () => {
  const E = []; let s = 1; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 60000; i++) { const x = r() * 1000, y = r() * 800; E.push({ type: 'LINE', startPoint: { x, y }, endPoint: { x: x + r() * 5, y: y + r() * 5 } }); }
  const I = snapIndex(E, 1000, 800), e = makePdfUnderlay({ path: 'a.pdf', key: 'a - 1', wpt: 1000, hpt: 800, x: 0, y: 0, scale: 72 });
  assert.ok(I.near(500, 400, 900).length < 6000, 'taranan şekil sınırlı');
  for (const [x, y] of [[500, 400], [3, 790], [1020, 400]]) {
    const d0 = Math.min(...E.map((q) => { const [ax, ay, bx, by] = [q.startPoint.x, q.startPoint.y, q.endPoint.x, q.endPoint.y], t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2))); return Math.hypot(ax + t * (bx - ax) - x, ay + t * (by - ay) - y); }));
    assert.ok(Math.abs(underShapes(I, e, x, y, 300)[0].d - d0) < 1e-9);
  }
});
test('büyük dolu alan inceltmesi alanla orantılı sürer', () => {
  const w = 1500, rgba = new Uint8Array(w * w * 4).fill(255);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) if ((x - 750) ** 2 + (y - 750) ** 2 < 600 ** 2 && !(y > 740 && y < 760)) { const j = (y * w + x) * 4; rgba[j] = rgba[j + 1] = rgba[j + 2] = 0; }
  const t = performance.now(), v = vectorize({ w, h: w, rgba });
  assert.ok(v.ink > 0.4); assert.ok(performance.now() - t < 20000); // eskisi dakikalar sürüyordu
});

test('içe aktarma: dolgu + çizgi (B) açık yolu kapatmaz, b kapatır; kırpılınca da aynı', async () => {
  const imp = async (content) => { const pdf = await pdfjs.getDocument({ data: makePdf({ pages: [{ content, w: 200, h: 200 }] }), isEvalSupported: false, verbosity: 0 }).promise; const r = await importPdfDoc(pdf, { units: 4, scale: 72 / 25.4, join: false }, pdfjs); await pdf.destroy?.(); const p = r.entities.find((e) => e.type === 'LWPOLYLINE'); return [p.vertices.length, p.flag & 1]; };
  assert.deepEqual(await imp('20 60 m 80 60 l 80 90 l B'), [3, 0]);
  assert.deepEqual(await imp('20 60 m 80 60 l 80 90 l b'), [3, 1]);
  assert.deepEqual(await imp('20 60 60 40 re B'), [4, 1]);
  assert.deepEqual(await imp('q 50 50 100 100 re W n 20 60 60 40 re B Q'), [4, 0]);
});

test('çok sayfalı PDF diskten bir kez okunur', { skip }, async () => {
  const PDF = makePdf({ pages: [1, 2, 3, 4, 5].map(() => ({ w: 200, h: 100, content: '0 0 m 9 9 l S' })) }), d = new CadDocument(); let n = 0;
  d.addEntities('x', [1, 2, 3, 4, 5].map((page) => makePdfUnderlay({ path: 'C:\\p\\a.pdf', key: `a - ${page}`, page, wpt: 200, hpt: 100, x: 0, y: 0, scale: 1 })));
  const L = createImageLoader({ io: { read: async (q) => { n++; return { path: q.paths[0], bytes: PDF }; } }, docOf: () => d, hostOf: () => null });
  L.reset(d); await L.idle(d.blocks);
  const { rasterState } = await import('../src/raster/state.js');
  assert.deepEqual([...rasterState(d.blocks).files.values()].map((r) => r.st), Array(5).fill('ok')); assert.equal(n, 1);
  L.forget(d); L.dispose();
});
test('IPC: %PDF- imzasından önce başlık bulunan PDF okunur', async () => {
  const { createImageStore } = createRequire(import.meta.url)('../electron/ipc/images.cjs'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-pdf-'));
  try {
    const f = path.join(dir, 'a.pdf'), g = path.join(dir, 'b.pdf'); fs.writeFileSync(f, '\x1b%-12345X@PJL\n%PDF-1.4\nx'); fs.writeFileSync(g, 'PDF degil '.repeat(200));
    const s = createImageStore({ userData: dir });
    assert.ok((await s.picked(f)).bytes); assert.equal((await s.picked(g)).why, 'bad');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
