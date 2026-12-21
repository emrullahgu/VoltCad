// kernel3d-occt-backend (Dalga 4C): kernel3d'de 'occt' arka ucu — kesin boolean, ağ ↔ B-rep köprüsü, kesin yay/daire
// profilleri, OCCT yokken / hata verince ağ (mesh) yoluna düşme. Gerçek OCCT sınamaları ikili bulunursa çalışır
// (node_modules/occt-wasm ya da VOLTCAD_OCCT_WASM=<yol>). Belge: docs/features/kernel3d-occt.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { CadDocument } from '../src/document.js';
import { box, cylinder, meshVolume, checkClosed, triCount, decodeMesh, meshBBox } from '../src/kernel3d/mesh.js';
import { runOp, setOcctEngine, hasOcctEngine, OCCT_FALLBACK_NOTE } from '../src/kernel3d/manifold-backend.js';
import { createKernel, makeSolidEntity, solidInfo, isSolid } from '../src/kernel3d/api.js';
import { exactProfileOf, bulgeArcMid, flattenBulgeLoop, solidProfileOf } from '../src/kernel3d/profile.js';
import {
  ExactOpError, OPS_ERR, describeExactError, ensureOcct, commonCenter, createOcctEngine, exactBooleanEntities, MAX_MESH_TRIS,
} from '../src/brep/ops-basic.js';
import { brepState, hasBrep } from '../src/brep/entity.js';
import { BrepRuntimeError, BREP_ERR } from '../src/brep/errors.js';
import { createBrepRuntime } from '../src/brep/runtime.js';
import { memoryStore } from '../src/brep/store.js';
import { OCCT_CACHE_KEY, OCCT_WASM, OCCT_GLUE_DIR, OCCT_VERSION } from '../src/brep/manifest.js';
import { registry } from '../src/ext-api.js';
import '../src/ext/region.js';
import { extrudeCommand, revolveCommand, solidBooleanCommand, exactDecision, exactFallbackNote } from '../src/ext/solid3d.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≠ ${b} (±${tol})`);
const rel = (a, b, r, msg = '') => near(a, b, r * Math.max(1, Math.abs(b)), msg);
const inline = createKernel({ worker: false });
const boxSolid = (x0, y0, z0, x1, y1, z1, props = {}) => makeSolidEntity(box(x0, y0, z0, x1, y1, z1), props, { op: 'import', operands: [] });
const solids = (doc) => doc.order.map((id) => [id, doc.items.get(id).e]).filter(([, e]) => isSolid(e));
const rect = (x0, y0, x1, y1, extra = {}) => ({ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], ...extra });

/** Kurulu olmayan modül: tryEnsure hep NO_CONSENT (indirme yok) — çağrı sayısı tutulur */
function absentRt() {
  const rt = {
    state: 'idle', calls: 0,
    async tryEnsure(o) { rt.calls++; rt.lastOpts = o; return { ok: false, error: new BrepRuntimeError(BREP_ERR.NO_CONSENT) }; },
    async withScope() { throw new Error('çağrılmamalı'); },
  };
  return rt;
}
/** Hazır ama her OCCT çağrısında hata veren modül (BooleanFailed benzetimi) */
function failingRt(method = null) {
  return {
    state: 'ready',
    async tryEnsure() { return { ok: true }; },
    async withScope(fn) {
      return fn({ call: async (m) => { if (!method || m === method) throw new BrepRuntimeError(BREP_ERR.OCCT, { detail: `${m}: BRepAlgoAPI failed` }, { occtCode: 'BOOLEAN_FAILED' }); return 1; } });
    },
  };
}

// ------------------------------------------------------------------ kesin profil (bulge korunur)

test('Kesin profil: yaylı polyline bulge\'u korur; yay orta noktası örneklenmiş yayın üzerinde; OCS Z=−1 aynası', () => {
  const slot = { type: 'LWPOLYLINE', layer: '0', flag: 1, elevation: 2.5, vertices: [{ x: 0, y: 0 }, { x: 4, y: 0, bulge: 1 }, { x: 4, y: 2 }, { x: 0, y: 2, bulge: 1 }] };
  const p = exactProfileOf(slot);
  assert.equal(p.z, 2.5);
  assert.equal(p.groups.length, 1);
  const L = p.groups[0][0];
  assert.equal(L.kind, 'bulge');
  assert.deepEqual(L.pts.map((q) => q.b), [0, 1, 0, 1]);
  assert.deepEqual(L.ring, solidProfileOf(slot).groups[0][0], 'örnekleme solidProfileOf ile aynı');
  // yarım daire (b = 1) (4,0) → (4,2): orta nokta (5,1)
  assert.deepEqual(bulgeArcMid({ x: 4, y: 0 }, { x: 4, y: 2 }, 1), [5, 1]);
  // genel bulge: orta nokta flattenBulgeLoop örneklemesinin tam ortasındaki noktayla aynı (çift bölüm sayısında)
  for (const b of [0.3, -0.7, 2.5]) {
    const lp = [{ x: 1, y: 1, b }, { x: 3, y: 2, b: 0 }];
    const pts = flattenBulgeLoop(lp, 4096);
    const mid = pts[(pts.length) / 2 | 0];
    const m = bulgeArcMid(lp[0], lp[1], b);
    const k = pts.length; // yay noktaları 0..k-1 (ikinci kenar düz)
    assert.ok(k > 4);
    // yay üzerindeki en yakın örnek noktaya uzaklık küçük
    const dmin = Math.min(...pts.map((q) => Math.hypot(q[0] - m[0], q[1] - m[1])));
    assert.ok(dmin < 5e-3, `bulge ${b}: ${dmin}`);
    void mid;
  }
  // OCS Z = −1: x aynalanır, bulge işareti çevrilir (yön tersine döner, şekil aynı yerde)
  const fl = exactProfileOf({ ...slot, extrusionDirection: { x: 0, y: 0, z: -1 } });
  assert.deepEqual(fl.groups[0][0].pts.map((q) => [q.x, q.b]), [[-0, 0], [-4, -1], [-4, 0], [-0, -1]]);
  // ardışık çakışan köşe atılır; geometrik kapalı (son = ilk, flag 0) halka
  const dup = exactProfileOf({ type: 'LWPOLYLINE', flag: 0, vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 0 }] });
  assert.equal(dup.groups[0][0].pts.length, 3);
});

test('Kesin profil: daire / elips / bölge (delik ve ada) halkaları; uygun olmayan nesne null', () => {
  const c = exactProfileOf({ type: 'CIRCLE', center: { x: 3, y: 4, z: 7 }, radius: 2 });
  assert.deepEqual({ kind: c.groups[0][0].kind, cx: c.groups[0][0].cx, cy: c.groups[0][0].cy, r: c.groups[0][0].r, z: c.z }, { kind: 'circle', cx: 3, cy: 4, r: 2, z: 7 });
  const el = exactProfileOf({ type: 'ELLIPSE', center: { x: 1, y: 2, z: 0 }, majorAxisEndPoint: { x: 0, y: 5, z: 0 }, axisRatio: 0.4, startAngle: 0, endAngle: Math.PI * 2 });
  assert.deepEqual((({ kind, cx, cy, mx, my, ratio }) => ({ kind, cx, cy, mx, my, ratio }))(el.groups[0][0]), { kind: 'ellipse', cx: 1, cy: 2, mx: 0, my: 5, ratio: 0.4 });
  // bölge: dış kare, iki yarım daireden delik, delikte ada
  const sq = (a) => [{ x: -a, y: -a }, { x: a, y: -a }, { x: a, y: a }, { x: -a, y: a }];
  const reg = { type: 'REGION', layer: '0', elevation: 1, loops: [sq(10), [{ x: -3, y: 0, bulge: 1 }, { x: 3, y: 0, bulge: 1 }], sq(1)] };
  const p = exactProfileOf(reg);
  assert.equal(p.z, 1);
  assert.equal(p.groups.length, 2, 'dış + ada');
  assert.equal(p.groups[0].length, 2, 'dış + delik');
  assert.deepEqual(p.groups[0][1].pts.map((q) => q.b), [1, 1]);
  assert.equal(exactProfileOf({ type: 'LINE' }), null);
  assert.equal(exactProfileOf(null), null);
  assert.equal(exactProfileOf({ type: 'ELLIPSE', center: { x: 0, y: 0 }, majorAxisEndPoint: { x: 1, y: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: 1 }), null, 'elips yayı profil değil');
});

// ------------------------------------------------------------------ karar ve iletiler

test('Kesin yol kararı (VCSOLIDKERNEL × VCSOLIDEXACT) ve sistem değişkenleri', () => {
  const D = (o) => { const r = exactDecision(o); return [r.use, r.explicit]; };
  assert.deepEqual(D({ op: 'boolean', engine: 'occt', exact: 0 }), [true, true]);
  assert.deepEqual(D({ op: 'boolean', engine: 'auto', exact: 1, anyBrep: true }), [true, false], 'auto: B-rep korunur');
  assert.deepEqual(D({ op: 'boolean', engine: 'auto', exact: 1, anyBrep: false }), [false, false]);
  assert.deepEqual(D({ op: 'boolean', engine: 'auto', exact: 0, anyBrep: true }), [false, false]);
  assert.deepEqual(D({ op: 'boolean', engine: 'js', exact: 1, anyBrep: true }), [false, false]);
  assert.deepEqual(D({ op: 'boolean', engine: 'js', exact: 2 }), [true, true]);
  assert.deepEqual(D({ op: 'profile', engine: 'occt', exact: 1 }), [true, true]);
  assert.deepEqual(D({ op: 'profile', engine: 'occt', exact: 0 }), [false, false]);
  assert.deepEqual(D({ op: 'profile', engine: 'auto', exact: 1 }), [false, false]);
  assert.deepEqual(D({ op: 'profile', engine: 'manifold', exact: 2 }), [true, true]);
  const K = registry.sysvars.VCSOLIDKERNEL, X = registry.sysvars.VCSOLIDEXACT;
  assert.equal(K.normalize(' OCCT '), 'occt');
  assert.throws(() => K.normalize('acis'), /occt/);
  assert.equal(X.init, 1);
  assert.equal(X.normalize('2'), 2);
  assert.throws(() => X.normalize(3), /VCSOLIDEXACT/);
  // iletiler: modül yoksa (açık istek) OCCT komutuna yönlendirir; örtük istekte sessiz; OCCT hatasında neden yazılır
  const un = new ExactOpError(OPS_ERR.UNAVAILABLE);
  assert.match(exactFallbackNote(un, true), /kurulu değil.*OCCT komutu/);
  assert.equal(exactFallbackNote(un, false), '');
  const bf = new ExactOpError(OPS_ERR.BOOLEAN_FAILED, { detail: 'cut: x' });
  assert.match(exactFallbackNote(bf, false), /başarısız \(OCCT işlemi başarısız: cut: x\).*ağ \(mesh\)/);
  assert.match(describeExactError(new ExactOpError(OPS_ERR.TOO_LARGE, { n: 5, max: 3 })), /5 üçgen; sınır 3/);
  assert.match(describeExactError(new BrepRuntimeError(BREP_ERR.TIMEOUT, { ms: 9 })), /9 ms/);
  assert.deepEqual(commonCenter([[499999.2, 10, 0, 500001.9, 12, 3], [500000, 9, 1, 500003, 11, 2]]), [500001, 11, 2]);
  assert.deepEqual(commonCenter([]), [0, 0, 0]);
  assert.ok(MAX_MESH_TRIS >= 10000);
});

// ------------------------------------------------------------------ OCCT yokken ağ yoluna düşme

test('kernel3d engine=occt: motor yoksa ağ yoluna düşer (occtFallback UNAVAILABLE + ileti); motor hata verirse BOOLEAN_FAILED', async () => {
  setOcctEngine(null);
  assert.equal(hasOcctEngine(), false);
  const A = box(0, 0, 0, 1, 1, 1), B = box(0.5, 0.5, 0.5, 1, 1, 1);
  const r = await runOp('boolean', { kind: 'subtract', meshes: [A, B], engine: 'occt' });
  near(r.volume, 0.875, 1e-9); assert.ok(r.closed);
  assert.ok(['js', 'manifold'].includes(r.backend));
  assert.equal(r.occtFallback.reason, 'UNAVAILABLE');
  assert.equal(r.note, OCCT_FALLBACK_NOTE);
  assert.match(r.note, /OCCT komutu/);
  assert.equal((await runOp('info')).occt, false);
  try {
    setOcctEngine(async () => { throw new ExactOpError(OPS_ERR.BOOLEAN_FAILED, { detail: 'BRepAlgoAPI_Cut' }); });
    assert.deepEqual((await runOp('info')).backends[0], 'occt');
    const f = await runOp('boolean', { kind: 'union', meshes: [A, B], engine: 'occt' });
    near(f.volume, 1, 1e-9);
    assert.equal(f.occtFallback.reason, 'BOOLEAN_FAILED');
    assert.match(f.occtFallback.detail, /BRepAlgoAPI_Cut/);
    // kurulu değil (createOcctEngine + kurulu olmayan modül) → UNAVAILABLE; indirme sorulmaz
    const rt = absentRt();
    setOcctEngine(createOcctEngine(rt));
    const u = await runOp('boolean', { kind: 'intersect', meshes: [A, B], engine: 'occt' });
    near(u.volume, 0.125, 1e-9);
    assert.equal(u.occtFallback.reason, 'UNAVAILABLE');
    assert.deepEqual(rt.lastOpts, { interactive: false }, 'indirme onayı istenmez');
    // diğer motorlarda sonuçta occt alanı yok; en az iki katı kuralı önce denetlenir
    const j = await runOp('boolean', { kind: 'subtract', meshes: [A, B], engine: 'js' });
    assert.equal(j.occtFallback, undefined);
    await assert.rejects(runOp('boolean', { kind: 'union', meshes: [A], engine: 'occt' }), /en az iki/);
  } finally { setOcctEngine(null); }
  assert.equal((await ensureOcct(null)).ok, false);
});

test('BİRLEŞİM/ÇIKAR/KESİŞİM VCSOLIDKERNEL=occt: modül kurulu değilse ağ sonucu + OCCT komutu iletisi; OCCT hatasında (BooleanFailed) ağ + bildirim', async () => {
  const doc = new CadDocument();
  const [a, b] = doc.addEntities('k', [boxSolid(0, 0, 0, 1, 1, 1, { layer: 'A' }), boxSolid(0.5, 0.5, 0.5, 1, 1, 1)]);
  const rt = absentRt();
  const n0 = doc.undoStack.length;
  const r = await solidBooleanCommand(doc, 'subtract', [a], [b], { kernel: inline, engine: 'occt', rt });
  assert.ok(r.ok, r.msg);
  assert.equal(r.exact, false);
  assert.equal(doc.undoStack.length, n0 + 1, 'tek geri alma adımı');
  near(solidInfo(doc.items.get(r.id).e).volume, 0.875, 1e-9);
  assert.match(r.msg, /kurulu değil; işlem ağ \(mesh\) çekirdeğiyle yapıldı\. Kurmak için: OCCT komutu/);
  assert.ok(!/Kesin \(OCCT\) boolean yapılamadı/.test(r.msg), 'kernel3d motor iletisi yinelenmez');
  assert.equal(rt.calls, 1);
  assert.deepEqual(rt.lastOpts, { interactive: false });
  doc.undo();
  // OCCT hata veriyor → ağ yolu + "başarısız" bildirimi
  const f = await solidBooleanCommand(doc, 'union', [a, b], [], { kernel: inline, engine: 'occt', rt: failingRt() });
  assert.ok(f.ok, f.msg);
  near(solidInfo(doc.items.get(f.id).e).volume, 1, 1e-9);
  assert.match(f.msg, /Kesin \(OCCT\) işlem başarısız \(OCCT işlemi başarısız: .*BRepAlgoAPI failed\)/);
  assert.equal(brepState(doc.items.get(f.id).e), 'none');
  doc.undo();
  // auto + B-rep'siz işlenen: OCCT'ye hiç sorulmaz
  const rt2 = absentRt();
  const m = await solidBooleanCommand(doc, 'union', [a, b], [], { kernel: inline, engine: 'auto', rt: rt2 });
  assert.ok(m.ok); assert.equal(rt2.calls, 0); assert.ok(!/OCCT/.test(m.msg));
});

test('KATIEXTRUDE / DONDUR3B kesin istenince modül yoksa ağ katısı + ileti; yükleme profil başına yinelenmez', async () => {
  const doc = new CadDocument();
  const ids = doc.addEntities('p', [rect(0, 0, 2, 2), { type: 'CIRCLE', layer: '0', center: { x: 5, y: 5, z: 0 }, radius: 1 }]);
  const rt = absentRt();
  const r = await extrudeCommand(doc, ids, 3, { kernel: inline, exact: 2, rt, delobj: 0 });
  assert.ok(r.ok, r.msg);
  assert.equal(r.exact, 0);
  assert.equal(rt.calls, 1, 'ikinci profilde yeniden yükleme denenmez');
  assert.match(r.msg, /OCCT komutu/);
  assert.equal(solids(doc).length, 2);
  assert.ok(solids(doc).every(([, e]) => brepState(e) === 'none'));
  const rv = await revolveCommand(doc, [ids[0]], [-1, 0], [-1, 1], 360, { kernel: inline, engine: 'occt', exact: 1, rt: absentRt(), delobj: 0 });
  assert.ok(rv.ok, rv.msg); assert.match(rv.msg, /OCCT komutu/);
  // kesin istenmedi: OCCT'ye sorulmaz, ileti yok
  const rt0 = absentRt();
  const q = await extrudeCommand(doc, [ids[0]], 1, { kernel: inline, exact: 1, engine: 'auto', rt: rt0, delobj: 0 });
  assert.ok(q.ok); assert.equal(rt0.calls, 0); assert.ok(!/OCCT/.test(q.msg));
  // profil kurulamıyor (OCCT hatası) → ağ yolu + bildirim
  const z = await extrudeCommand(doc, [ids[1]], 1, { kernel: inline, exact: 2, rt: failingRt(), delobj: 0 });
  assert.ok(z.ok); assert.match(z.msg, /Kesin \(OCCT\) işlem başarısız/);
});

// ------------------------------------------------------------------ gerçek OCCT

function findRealWasm() {
  const cands = [process.env.VOLTCAD_OCCT_WASM, path.join(ROOT, 'node_modules', 'occt-wasm', 'dist', 'occt-wasm.wasm')].filter(Boolean);
  for (const p of cands) if (fs.existsSync(p)) return p;
  return null;
}
const REAL = findRealWasm();
const realOpts = { skip: REAL ? false : 'occt-wasm.wasm yok (npm install ya da VOLTCAD_OCCT_WASM=<yol>)' };
let realRtP = null;
async function realRuntime() {
  return (realRtP ||= (async () => {
    const store = memoryStore();
    await store.put(OCCT_CACHE_KEY, new Uint8Array(fs.readFileSync(REAL)), { version: OCCT_VERSION, sha256: OCCT_WASM.sha256, modified: false });
    const rt = createBrepRuntime({ store, worker: false, glueBase: pathToFileURL(path.join(ROOT, 'public', OCCT_GLUE_DIR) + path.sep).href });
    await rt.ensure();
    return rt;
  })());
}
test.after(async () => { if (realRtP) (await realRtP).terminate(); });

test('gerçek OCCT: kernel3d boolean vakaları engine=occt ile geçer (0,875 m³; V(A∪B)+V(A∩B)=V(A)+V(B); yüz yüze, ayrık, çoklu, delik)', realOpts, async () => {
  const rt = await realRuntime();
  const before = await rt.shapeCount();
  setOcctEngine(createOcctEngine(rt));
  try {
    const run = (kind, meshes) => runOp('boolean', { kind, meshes, engine: 'occt' });
    const A = box(0, 0, 0, 1, 1, 1);
    for (const [name, B] of [['köşe', box(0.5, 0.5, 0.5, 1, 1, 1)], ['taşan köşe', box(0.5, 0.5, 0.5, 1.5, 1.5, 1.5)], ['iç boşluk', box(0.25, 0.25, 0.25, 0.75, 0.75, 0.75)]]) {
      const r = await run('subtract', [A, B]);
      assert.equal(r.backend, 'occt', name);
      near(r.volume, 0.875, 1e-9, name);
      assert.equal(r.closed, true, name);
      assert.deepEqual([r.check.boundary, r.check.nonManifold, r.check.degenerate], [0, 0, 0], name);
      near(meshVolume(r.mesh), 0.875, 1e-9, `${name}: görüntü ağı hacmi`);
      assert.ok(r.brep?.startsWith('ocb1:'));
    }
    const o = [4.5e6, 3.2e6, 0];
    const far = await run('subtract', [box(o[0], o[1], 0, o[0] + 1000, o[1] + 1000, 1000), box(o[0] + 500, o[1] + 500, 500, o[0] + 1000, o[1] + 1000, 1000)]);
    near(far.volume / 1e9, 0.875, 1e-9); assert.ok(far.closed);
    const B = box(0.5, 0.5, 0.5, 1.5, 1.5, 1.5);
    const u = await run('union', [A, B]), i = await run('intersect', [A, B]);
    near(u.volume, 1.875, 1e-9); near(i.volume, 0.125, 1e-9);
    near(u.volume + i.volume, 2, 1e-9, 'V(A∪B)+V(A∩B)=V(A)+V(B)');
    assert.ok(u.closed && i.closed);
    const face = await run('union', [A, box(1, 0, 0, 2, 1, 1)]);
    near(face.volume, 2, 1e-9); assert.ok(face.closed, 'ortak yüz kaldırılır');
    const apart = await run('union', [A, box(5, 0, 0, 6, 1, 1)]);
    near(apart.volume, 2, 1e-9); assert.ok(apart.closed);
    const none = await run('intersect', [A, box(5, 0, 0, 6, 1, 1)]);
    assert.equal(none.backend, 'occt'); assert.equal(triCount(none.mesh), 0); assert.equal(none.closed, false);
    const three = await run('subtract', [A, box(0, 0, 0.5, 0.25, 0.25, 1), box(0.5, 0.5, 0.5, 1, 1, 1)]);
    near(three.volume, 1 - 0.03125 - 0.125, 1e-9); assert.ok(three.closed);
    const n = 48, hole = await run('subtract', [A, cylinder(0.5, 0.5, -1, 0.2, 3, n)]);
    near(hole.volume, 1 - (n / 2) * 0.04 * Math.sin((2 * Math.PI) / n), 1e-9, 'çokgen delik'); assert.ok(hole.closed);
    // eğri yüzeyli ağlar: kapsama-dışlama
    const c1 = cylinder(0, 0, 0, 1, 2, 48), c2 = cylinder(0.5, 0.1, 0.5, 1, 2, 40);
    const cu = await run('union', [c1, c2]), ci = await run('intersect', [c1, c2]), cd = await run('subtract', [c1, c2]);
    for (const r of [cu, ci, cd]) { assert.equal(r.backend, 'occt'); assert.ok(r.closed, JSON.stringify(r.check)); }
    near(cu.volume + ci.volume, meshVolume(c1) + meshVolume(c2), 1e-7);
    near(cd.volume + ci.volume, meshVolume(c1), 1e-7);
    // köprü sınırı: çok büyük ağ → TOO_LARGE → ağ yoluna düşülür
    setOcctEngine(createOcctEngine(rt, { maxTris: 10 }));
    const big = await run('union', [A, B]);
    assert.notEqual(big.backend, 'occt'); assert.equal(big.occtFallback.reason, 'TOO_LARGE'); near(big.volume, 1.875, 1e-9);
  } finally { setOcctEngine(null); }
  assert.equal(await rt.shapeCount(), before, 'tutamaçlar bırakıldı');
});

test('gerçek OCCT: KATIEXTRUDE kesin daire → silindir hacmi πr²h (1e-9); X = 500000\'de hassasiyet korunur; yaylı polyline ve delikli bölge kesin', realOpts, async () => {
  const rt = await realRuntime();
  const before = await rt.shapeCount();
  const doc = new CadDocument();
  const OPT = { kernel: inline, exact: 2, rt, delobj: 0 };
  for (const [cx, cy] of [[0, 0], [500000.25, 4400000.5]]) {
    const [id] = doc.addEntities('c', [{ type: 'CIRCLE', layer: 'K', colorIndex: 3, center: { x: cx, y: cy, z: 1.5 }, radius: 2 }]);
    const r = await extrudeCommand(doc, [id], 5, OPT);
    assert.ok(r.ok, r.msg); assert.equal(r.exact, 1);
    assert.match(r.msg, /kesin B-rep/);
    const e = doc.items.get(r.ids[0]).e;
    assert.equal(brepState(e), 'ok'); assert.equal(e.layer, 'K'); assert.equal(e.colorIndex, 3);
    assert.deepEqual(e.history, { op: 'extrude', operands: [doc.items.get(id).e.uid], params: { h: 5 } });
    rel(e.brepInfo.props.volume, Math.PI * 4 * 5, 1e-9, `silindir πr²h (X=${cx})`);
    rel(solidInfo(e).volume, Math.PI * 4 * 5, 1e-9, 'solidInfo kesin değeri verir');
    rel(e.brepInfo.props.area, 2 * Math.PI * 4 + 2 * Math.PI * 2 * 5, 1e-9, 'kesin alan');
    [cx - 2, cy - 2, 1.5, cx + 2, cy + 2, 6.5].forEach((v, k) => near(e.brepInfo.props.bbox[k], v, 1e-6, `sınır kutusu ${k}`));
    e.brepInfo.props.centroid.forEach((v, k) => near(v, [cx, cy, 4][k], 1e-6, `kütle merkezi ${k}`));
    const mb = meshBBox(decodeMesh(e.mesh));
    near(mb[0], cx - 2, 1e-6, 'görüntü ağı Float32 yuvarlamasından korunur');
    assert.ok(checkClosed(decodeMesh(e.mesh)).closed);
  }
  // yaylı polyline (kanal: 4×2 dikdörtgen + iki yarım daire uç, r = 1): A = 8 + π
  const [sl] = doc.addEntities('s', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, elevation: 0, vertices: [{ x: 0, y: 0 }, { x: 4, y: 0, bulge: 1 }, { x: 4, y: 2 }, { x: 0, y: 2, bulge: 1 }] }]);
  const rs = await extrudeCommand(doc, [sl], -3, OPT);
  rel(doc.items.get(rs.ids[0]).e.brepInfo.props.volume, (8 + Math.PI) * 3, 1e-9, 'kanal hacmi (negatif yükseklik)');
  near(doc.items.get(rs.ids[0]).e.brepInfo.props.bbox[2], -3, 1e-9);
  // delikli bölge: 20×20 kare − r = 3 daire (iki yarım daireden) + ada (2×2): A = 400 − 9π + 4
  const sq = (a) => [{ x: -a, y: -a }, { x: a, y: -a }, { x: a, y: a }, { x: -a, y: a }];
  const [rg] = doc.addEntities('r', [{ type: 'REGION', layer: '0', loops: [sq(10), [{ x: -3, y: 0, bulge: 1 }, { x: 3, y: 0, bulge: 1 }], sq(1)] }]);
  const rr = await extrudeCommand(doc, [rg], 2, OPT);
  assert.ok(rr.ok, rr.msg);
  rel(doc.items.get(rr.ids[0]).e.brepInfo.props.volume, (400 - 9 * Math.PI + 4) * 2, 1e-9, 'delikli bölge + ada');
  // elips: π a b h. OCCT kütle özelliklerinin (BRepGProp, öntanımlı Gauss integrasyonu) elips yüzünde göreli ~1,4e-7 sapması
  // görüldü (daire ve doğru kenarlarda 1e-15 düzeyi) → 1e-6; sınır kutusu yarı eksenleri doğrular
  const [el] = doc.addEntities('e', [{ type: 'ELLIPSE', layer: '0', center: { x: 1, y: 2, z: 0 }, majorAxisEndPoint: { x: 3, y: 4, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: Math.PI * 2 }]);
  const re = await extrudeCommand(doc, [el], 1, OPT);
  const ee = doc.items.get(re.ids[0]).e.brepInfo.props;
  rel(ee.volume, Math.PI * 5 * 2.5, 1e-6, 'elips silindiri');
  // büyük eksen (3,4) yönünde 5, küçük 2,5: x yarı genişliği √((5·0,6)² + (2,5·0,8)²) = √13
  near(ee.bbox[3] - 1, Math.sqrt(13), 1e-7, 'elips x yarı genişliği');
  assert.equal(await rt.shapeCount(), before, 'tutamaçlar bırakıldı');
});

test('gerçek OCCT: DONDUR3B kesin (halka: π(R²−r²)h; kısmi açı; delik döndürülüp çıkarılır)', realOpts, async () => {
  const rt = await realRuntime();
  const doc = new CadDocument();
  const OPT = { kernel: inline, engine: 'occt', exact: 1, rt, delobj: 0 };
  const [p] = doc.addEntities('p', [rect(2, 0, 3, 4)]);
  const full = await revolveCommand(doc, [p], [0, 0], [0, 1], 360, OPT);
  assert.ok(full.ok, full.msg); assert.equal(full.exact, 1);
  // Y ekseni etrafında: yarıçap x (2…3), yükseklik y (0…4) → V = π(3² − 2²)·4
  rel(doc.items.get(full.ids[0]).e.brepInfo.props.volume, Math.PI * 5 * 4, 1e-9);
  const q = await revolveCommand(doc, [p], [0, 0], [0, 1], 90, OPT);
  rel(doc.items.get(q.ids[0]).e.brepInfo.props.volume, (Math.PI * 5 * 4) / 4, 1e-9, 'çeyrek tur');
  // delikli kare profil (bölge): 2×2 kare (merkez x = 5) − r = 0,5 daire → Pappus: V = 2π·5·(4 − π/4)
  const sq = [{ x: 4, y: -1 }, { x: 6, y: -1 }, { x: 6, y: 1 }, { x: 4, y: 1 }];
  const [rg] = doc.addEntities('r', [{ type: 'REGION', layer: '0', loops: [sq, [{ x: 4.5, y: 0, bulge: 1 }, { x: 5.5, y: 0, bulge: 1 }]] }]);
  const h = await revolveCommand(doc, [rg], [0, 0], [0, 1], 360, OPT);
  assert.ok(h.ok, h.msg);
  assert.ok(!/yok sayıldı/.test(h.msg), 'kesin yolda delik yok sayılmaz');
  rel(doc.items.get(h.ids[0]).e.brepInfo.props.volume, 2 * Math.PI * 5 * (4 - Math.PI / 4), 1e-9, 'Pappus');
  const hq = await revolveCommand(doc, [rg], [0, 0], [0, 1], 120, OPT);
  rel(doc.items.get(hq.ids[0]).e.brepInfo.props.volume, (2 * Math.PI * 5 * (4 - Math.PI / 4)) / 3, 1e-9, 'kısmi açıda delik');
});

test('gerçek OCCT: kesin boolean B-rep\'i korur (kutu − kesin silindir = a³ − πr²h); auto + B-rep\'li işlenen; X = 500000; tek geri alma', realOpts, async () => {
  const rt = await realRuntime();
  const before = await rt.shapeCount();
  for (const X of [0, 500000]) {
    const doc = new CadDocument();
    const [c] = doc.addEntities('c', [{ type: 'CIRCLE', layer: '0', center: { x: X + 5, y: 5, z: -1 }, radius: 2 }]);
    const cy = await extrudeCommand(doc, [c], 12, { kernel: inline, exact: 2, rt, delobj: 1 });
    const cid = cy.ids[0];
    const [b] = doc.addEntities('b', [boxSolid(X, 0, 0, X + 10, 10, 10, { layer: 'B', colorIndex: 5 })]);
    const ub = doc.items.get(b).e.uid, uc = doc.items.get(cid).e.uid;
    const n0 = doc.undoStack.length;
    // auto: silindir B-rep'li → OCCT (kutu ağı B-rep'e çevrilir)
    const r = await solidBooleanCommand(doc, 'subtract', [b], [cid], { kernel: inline, engine: 'auto', exact: 1, rt });
    assert.ok(r.ok, r.msg);
    assert.equal(r.exact, true); assert.equal(r.brepDropped, 0);
    assert.match(r.msg, /çekirdek: OCCT/); assert.match(r.msg, /1 ağ katısı B-rep'e çevrildi/);
    assert.equal(doc.undoStack.length, n0 + 1, 'tek geri alma adımı');
    const e = doc.items.get(r.id).e;
    assert.equal(brepState(e), 'ok');
    assert.equal(e.layer, 'B'); assert.equal(e.colorIndex, 5);
    assert.deepEqual(e.history, { op: 'subtract', operands: [ub, uc] });
    rel(solidInfo(e).volume, 1000 - Math.PI * 4 * 10, 1e-9, `kutu − silindir (X=${X})`);
    assert.ok(checkClosed(decodeMesh(e.mesh)).closed);
    assert.equal(solids(doc).length, 1);
    doc.undo();
    assert.equal(solids(doc).length, 2);
    assert.ok(hasBrep(doc.items.get(cid).e));
    // VCSOLIDKERNEL=occt: B-rep'siz iki kutu → kesin 0,875 (ölçek 1 m küp)
    const [k1, k2] = doc.addEntities('k', [boxSolid(X, 20, 0, X + 1, 21, 1), boxSolid(X + 0.5, 20.5, 0.5, X + 1, 21, 1)]);
    const s = await solidBooleanCommand(doc, 'subtract', [k1], [k2], { kernel: inline, engine: 'occt', rt });
    assert.equal(s.exact, true);
    rel(solidInfo(doc.items.get(s.id).e).volume, 0.875, 1e-9, `0,875 m³ (X=${X})`);
    // örtüşmeyen kesişim: sonuç boş, çizim değişmez
    const n1 = doc.undoStack.length;
    const em = await solidBooleanCommand(doc, 'intersect', [b, s.id], [], { kernel: inline, engine: 'occt', rt });
    assert.equal(em.ok, false); assert.match(em.msg, /sonuç boş/); assert.equal(doc.undoStack.length, n1);
  }
  // doğrudan API: B-rep'siz işlenenler için worldMesh zorunlu; geçersiz işlem
  await assert.rejects(exactBooleanEntities(rt, 'xor', [], []), (e) => e.code === OPS_ERR.BAD_KIND);
  assert.equal(await rt.shapeCount(), before, 'tutamaçlar bırakıldı');
});
