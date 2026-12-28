// brep-solid-model (Dalga 4B): VSOLID'in kesin B-rep alanı — saklama, görüntü önbelleği (ağ), .vcad brep girdisi, MASSPROP,
// OCCT modülü yokken ağla açılış, ağ boolean'ında B-rep düşürme. Gerçek OCCT sınamaları ikili bulunursa çalışır
// (node_modules/occt-wasm ya da VOLTCAD_OCCT_WASM=<yol>). Belge: docs/features/brep-model.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { unzipSync, zipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';

import { CadDocument } from '../src/document.js';
import { translate, rotate, mul } from '../src/geometry.js';
import { encodeVcad, decodeVcad, VCAD_ZIP_JSON, BREP_REF_PREFIX } from '../src/vcadfile.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { collect3D } from '../src/view3d.js';
import { box, xfMesh, meshVolume, meshArea, meshCentroid, meshBBox, checkClosed, decodeMesh } from '../src/kernel3d/mesh.js';
import { createKernel, makeSolidEntity, solidInfo, solidWorldMesh, isSolid } from '../src/kernel3d/api.js';
import {
  BREP_BIN_PREFIX, BREP_TEXT_PREFIX, encodeBrep, decodeBrep, isBrepString, brepByteLength, meshKey, brepState, hasBrep, cachedProps,
  attachBrep, dropBrep, stripBrepFields, normProps, countBrep, xfMatrix, displayDeflection, meshFromOcct, solidFromShape, loadShape,
  refreshDisplayMesh, measureShape, isSimilarityMatrix,
} from '../src/brep/entity.js';
import { xfKind, transformProps, exactProps, measureExact, symEigen3, inertiaSummary } from '../src/brep/massprop.js';
import { createBrepRuntime } from '../src/brep/runtime.js';
import { memoryStore } from '../src/brep/store.js';
import { OCCT_CACHE_KEY, OCCT_WASM, OCCT_GLUE_DIR, OCCT_VERSION } from '../src/brep/manifest.js';
import {
  solidBooleanCommand, solidMassProps, solidMassPropsLive, massPropsWantLive, dropBrepCommand, brepSummaryText, solidDxfWriter,
  wrapRegionActions,
} from '../src/ext/solid3d.js';
import '../src/ext/vcad2.js';
import { registry, setHost } from '../src/ext-api.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≠ ${b} (±${tol})`);
const rel = (a, b, r, msg = '') => near(a, b, r * Math.max(1, Math.abs(b)), msg);
const inline = createKernel({ worker: false });

/** Kutu: ağ + analitik kesin özellikler (OCCT'nin vereceği değerler) + sahte BRep baytları */
function boxProps(x0, y0, z0, x1, y1, z1) {
  const a = x1 - x0, b = y1 - y0, c = z1 - z0, V = a * b * c;
  return {
    volume: V, area: 2 * (a * b + b * c + c * a), centroid: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2],
    inertia: [V * (b * b + c * c) / 12, 0, 0, 0, V * (a * a + c * c) / 12, 0, 0, 0, V * (a * a + b * b) / 12], bbox: [x0, y0, z0, x1, y1, z1],
  };
}
function brepBox(x0, y0, z0, x1, y1, z1, props = {}) {
  const e = makeSolidEntity(box(x0, y0, z0, x1, y1, z1), { layer: '0', ...props }, { op: 'import', operands: [] });
  const fake = new Uint8Array(64).map((_, i) => (i * 37 + 11) & 255);
  return attachBrep(e, { brep: fake, props: boxProps(x0, y0, z0, x1, y1, z1), occt: OCCT_VERSION });
}
const solids = (doc) => doc.order.map((id) => [id, doc.items.get(id).e]).filter(([, e]) => isSolid(e));

// ------------------------------------------------------------------ saklama biçimi

test('B-rep dizgisi: ikili/metin kodlama gidiş-dönüşü, ön ek, boyut', () => {
  const bin = new Uint8Array(70000).map((_, i) => (i * 7) & 255);
  const s = encodeBrep(bin);
  assert.ok(s.startsWith(BREP_BIN_PREFIX) && isBrepString(s));
  const d = decodeBrep(s);
  assert.equal(d.fmt, 'bin'); assert.deepEqual(d.data, bin);
  assert.equal(brepByteLength(s), bin.length);
  assert.equal(brepByteLength(encodeBrep(bin.subarray(0, 5))), 5);
  const txt = 'CASCADE Topology V3, (c) Open Cascade\nLocations 0\nçğüşöı';
  const st = encodeBrep(txt);
  assert.ok(st.startsWith(BREP_TEXT_PREFIX));
  assert.deepEqual(decodeBrep(st), { fmt: 'text', data: txt });
  assert.deepEqual(decodeBrep(encodeBrep(bin.buffer.slice(0, 3))).data, bin.subarray(0, 3), 'ArrayBuffer kabul edilir');
  assert.equal(decodeBrep('vcm1:abc'), null);
  assert.equal(decodeBrep('ocb1:@@@'), null, 'bozuk base64');
  assert.equal(isBrepString(null), false);
  assert.equal(brepByteLength(42), 0);
});

test('B-rep durumu: none / ok / stale / bad; ağ anahtarı; düşürme; makeSolidEntity B-rep sızdırmaz', () => {
  const plain = makeSolidEntity(box(0, 0, 0, 1, 1, 1));
  assert.equal(brepState(plain), 'none');
  assert.equal(cachedProps(plain), null);
  const e = brepBox(0, 0, 0, 2, 1, 3);
  assert.equal(brepState(e), 'ok'); assert.ok(hasBrep(e));
  assert.equal(e.brepInfo.v, 1); assert.equal(e.brepInfo.occt, OCCT_VERSION);
  assert.equal(e.brepInfo.mk, meshKey(e.mesh));
  assert.equal(meshKey(e.mesh), meshKey(String(e.mesh)), 'anahtar içerikten');
  assert.notEqual(meshKey(e.mesh), meshKey(plain.mesh));
  assert.equal(cachedProps(e).volume, 6);
  // ağ B-rep'ten geçmeden değişirse B-rep yok sayılır (yanlış kesin değer gösterilmez)
  const st = { ...e, mesh: plain.mesh };
  assert.equal(brepState(st), 'stale'); assert.equal(cachedProps(st), null);
  assert.equal(solidInfo(st).volume, 1, 'bayat B-rep: ağ değeri');
  assert.equal(brepState({ ...e, brep: 'vcad-brep:brep/9.brep#bin' }), 'bad', 'eksik zip girdisi');
  assert.equal(brepState({ ...e, brepInfo: undefined }), 'stale');
  // düşürme / ayıklama
  const d = dropBrep(e);
  assert.equal(d.brep, undefined); assert.equal(d.brepInfo, undefined); assert.equal(d.mesh, e.mesh);
  assert.equal(dropBrep(plain), plain);
  assert.deepEqual(stripBrepFields({ layer: 'A', brep: 'x', brepInfo: {} }), { layer: 'A' });
  const n = makeSolidEntity(box(0, 0, 0, 5, 5, 5), e);
  assert.equal(n.brep, undefined, 'yeni ağdan katı eski B-rep\'i taşımaz'); assert.equal(n.brepInfo, undefined);
  assert.throws(() => attachBrep(plain, { brep: 'vcm1:x' }), TypeError);
  // OCCT nesne biçimleri düz JSON'a
  assert.deepEqual(normProps({ volume: '2', area: 3, centroid: { x: 1, y: 2, z: 3 }, inertia: [1, 0, 0, 0, 1, 0, 0, 0, 1], bbox: { xmin: 0, ymin: 1, zmin: 2, xmax: 3, ymax: 4, zmax: 5 } }),
    { volume: 2, area: 3, centroid: [1, 2, 3], inertia: [1, 0, 0, 0, 1, 0, 0, 0, 1], bbox: [0, 1, 2, 3, 4, 5] });
  // proje taraması
  const c = countBrep({ entities: [e, plain, st, { type: 'LINE' }], blocks: [{ entities: [e] }], layouts: [{ entities: [{ ...e, brep: 'oct1:' }] }] });
  assert.deepEqual({ ...c, bytes: undefined }, { solids: 5, brep: 3, stale: 1, bad: 0, bytes: undefined });
  assert.equal(c.bytes, 128);
});

test('xfMatrix: VSOLID _xf (ve blok m, zOff) → OCCT 3×4 matrisi xfMesh ile aynı noktaları verir', () => {
  const pts = [[1, 2, 3], [-4, 0.5, 7], [100, -3, -2]];
  const cases = [
    [null, null, 0], [translate(10, -5), null, 0], [mul(translate(3, 4), rotate(0.7, 0, 0)), null, 0], [[-1, 0, 0, 1, 0, 0], null, 0],
    [[2, 0, 0, 2, 1, 1], null, 0], [[3, 0, 0, 0.5, 0, 0], null, 0], [rotate(0.3, 0, 0), mul(translate(100, 0), [2, 0, 0, 2, 0, 0]), 5],
  ];
  for (const [xf, m, z] of cases) {
    const M = xfMatrix(xf, m, z);
    let ref = xfMesh({ pos: Float64Array.from(pts.flat()), tri: new Uint32Array(0) }, xf, 0);
    if (m || z) ref = xfMesh(ref, m, z);
    if (!M) { assert.ok(!xf && !m && !z); continue; }
    pts.forEach((p, i) => {
      for (let r = 0; r < 3; r++) near(M[r * 4] * p[0] + M[r * 4 + 1] * p[1] + M[r * 4 + 2] * p[2] + M[r * 4 + 3], ref.pos[i * 3 + r], 1e-9, `${JSON.stringify(xf)} ${r}`);
    });
  }
  assert.equal(xfMatrix([1, 0, 0, 1, 0, 0]), null);
  // OCCT transform yalnız benzerlikte; eşit olmayan ölçek / kayma generalTransform'a gider
  assert.equal(isSimilarityMatrix(xfMatrix(mul(translate(3, 4), rotate(0.7, 0, 0)))), true);
  assert.equal(isSimilarityMatrix(xfMatrix([-2, 0, 0, 2, 5, 5])), true, 'ayna + eşit ölçek');
  assert.equal(isSimilarityMatrix(xfMatrix([3, 0, 0, 0.5, 0, 0])), false);
  assert.equal(isSimilarityMatrix(xfMatrix([1, 0.3, 0, 1, 0, 0])), false, 'kayma');
});

// ------------------------------------------------------------------ MASSPROP (önbellek, OCCT'siz)

test('Kesin özellikler önbellekten: TAŞI/DÖNDÜR/AYNALA/ÖLÇEKLE sonrası hacim ağ hacmine 1e-6 içinde; alan, kütle merkezi, atalet, kutu', () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('katı', [brepBox(0, 0, 0, 2, 1, 3)]);
  const steps = [
    ['taşı', translate(10, -4)], ['döndür', rotate(0.6, 1, 2)], ['ayna', [-1, 0, 0, 1, 0, 0]], ['ölçek', [2.5, 0, 0, 2.5, 0, 0]], ['döndür90', rotate(Math.PI / 2, 0, 0)],
  ];
  for (const [name, m] of steps) {
    doc.transformIds(name, [id], m);
    const e = doc.items.get(id).e;
    assert.equal(brepState(e), 'ok', `${name}: dönüşüm B-rep'i bayatlatmaz (_xf)`);
    const w = solidWorldMesh(e);
    const x = exactProps(e);
    assert.equal(x.source, 'cache');
    rel(x.volume, meshVolume(w), 1e-6, `${name} hacim`);
    rel(x.area, meshArea(w), 1e-9, `${name} alan`);
    meshCentroid(w).forEach((v, k) => near(x.centroid[k], v, 1e-9 * Math.max(1, Math.abs(v)), `${name} kütle merkezi`));
    const i = solidInfo(e);
    assert.equal(i.brep, 'ok'); assert.equal(i.volume, x.volume); assert.equal(i.exact, x === null ? null : i.exact);
    near(i.mesh.volume, meshVolume(w), 0);
  }
  // son durum: 2,5 ölçek, ayna, 0,6 + 90° döndürme → atalet R I Rᵀ · k⁵
  const e = doc.items.get(id).e, x = exactProps(e);
  const k = 2.5, I0 = boxProps(0, 0, 0, 2, 1, 3).inertia;
  const tr = (I0[0] + I0[4] + I0[8]) * k ** 5;
  near(x.inertia[0] + x.inertia[4] + x.inertia[8], tr, 1e-9 * tr, 'iz dönüşümde korunur (k⁵ ölçekli)');
  near(x.inertia[8], I0[8] * k ** 5, 1e-9 * tr, 'Z ekseni etrafındaki moment düzlemsel dönüşümde değişmez');
  near(x.inertia[1], x.inertia[3], 1e-12 * tr, 'simetrik');
  // kutu: eğik döndürmede kesin kutu çıkarılamaz
  assert.equal(x.bbox, null);
  assert.equal(xfKind(e._xf), 'similar');
  // eksen hizalı dönüşümde kutu kesin
  const doc2 = new CadDocument();
  const [id2] = doc2.addEntities('k', [brepBox(1, 2, 3, 4, 6, 8)]);
  doc2.transformIds('ö', [id2], [2, 0, 0, 0.5, 10, 0]); // eşit olmayan ölçek (ÖLÇEKLE değil; _xf genel afin olabilir)
  const g = exactProps(doc2.items.get(id2).e), w2 = solidWorldMesh(doc2.items.get(id2).e);
  assert.equal(g.kind, 'general');
  rel(g.volume, meshVolume(w2), 1e-9, 'genel afin: hacim kesin');
  meshCentroid(w2).forEach((v, k2) => near(g.centroid[k2], v, 1e-9 * Math.max(1, Math.abs(v)), 'genel afin: kütle merkezi kesin'));
  assert.equal(g.area, null, 'genel afin: alan önbellekten çıkarılamaz');
  assert.equal(g.inertia, null);
  meshBBox(w2).forEach((v, k2) => near(g.bbox[k2], v, 1e-9, 'eksen boyunca ölçek: kutu kesin'));
  assert.equal(solidInfo(doc2.items.get(id2).e).area, meshArea(w2), 'alan ağdan');
  assert.deepEqual(['identity', 'translate', 'rot90', 'similar', 'general'], [xfKind(null), xfKind(translate(1, 2)), xfKind(rotate(Math.PI / 2, 0, 0)), xfKind([2, 0, 0, 2, 0, 0]), xfKind([1, 0.2, 0, 1, 0, 0])]);
  assert.equal(transformProps(boxProps(0, 0, 0, 1, 1, 1), null).kind, 'identity');
});

test('Asal atalet momentleri (Jacobi) ve dönme yarıçapları', () => {
  const I = [3, 1, 0, 1, 3, 0, 0, 0, 5];
  const { values, vectors } = symEigen3(I);
  values.forEach((v, k) => near(v, [2, 4, 5][k], 1e-12));
  for (let k = 0; k < 3; k++) {
    const v = vectors[k];
    const Av = [0, 1, 2].map((r) => I[r * 3] * v[0] + I[r * 3 + 1] * v[1] + I[r * 3 + 2] * v[2]);
    Av.forEach((x, r) => near(x, values[k] * v[r], 1e-12));
    near(Math.hypot(...v), 1, 1e-12);
  }
  const s = inertiaSummary(boxProps(0, 0, 0, 2, 1, 3).inertia, 6);
  near(s.gyration[2], Math.sqrt((4 + 1) / 12), 1e-12);
  assert.equal(inertiaSummary(null, 1), null);
  assert.equal(inertiaSummary([1, 0, 0, 0, 1, 0, 0, 0, 1], 0), null);
});

test('MASSPROP: B-rep\'li katıda kesin değerler + atalet; ağ katısında eski çıktı; modül yoksa OCCT komutuna yönlendirme', async () => {
  const doc = new CadDocument();
  const [b, m] = doc.addEntities('k', [brepBox(0, 0, 0, 2, 1, 3), makeSolidEntity(box(0, 0, 0, 1, 1, 1))]);
  const txt = solidMassProps(doc, [b]);
  assert.match(txt, /^Hacim: 6\b/);
  assert.match(txt, /Kesin \(B-rep, OCCT önbelleği\):/);
  assert.match(txt, /Atalet momentleri[^\n]*Ixx 5\b/);
  assert.match(txt, /Asal momentler/);
  assert.match(solidMassProps(doc, [m]), /B-rep: yok/);
  assert.match(solidMassProps(doc, [m]), /Hacim: 1\b[\s\S]*kapalı hacim: evet/);
  assert.equal(massPropsWantLive(doc, [b, m]), false, 'benzerlik dönüşümünde önbellek yeter');
  // eşit olmayan ölçek: alan/atalet önbellekten çıkarılamaz → modül kurulu değilse not + OCCT bağlantısı
  doc.transformIds('ö', [b], [2, 0, 0, 1, 0, 0]);
  assert.equal(massPropsWantLive(doc, [b]), true);
  const calls = [];
  const noRt = { state: 'idle', tryEnsure: async (o) => { calls.push(o); return { ok: false, error: new Error('yok') }; } };
  const r = await solidMassPropsLive(doc, [b], { rt: noRt });
  assert.deepEqual(calls, [{ interactive: false }], 'indirme SORULMAZ (yalnız önbellekten yükleme denenir)');
  assert.equal(r.needOcct, true);
  assert.match(r.text, /OCCT komutu/);
  assert.match(r.text, /Yüzey alanı: kesin değer bu dönüşümde önbellekten çıkarılamıyor/);
  assert.match(r.text, /Kesin \(B-rep, OCCT önbelleği\):\n  Hacim: 16,970563 /, 'hacim yine kesin (12·√2: Z, √|det| ile ölçeklenir)');
});

test('MASSPROP atalet çarpımları: Pxy = ∫xy dV (OCCT tensörünün köşe dışı teriminin tersi; AutoCAD "Products of inertia")', () => {
  // 4×1×1 kutu Z etrafında 45°: ∫xy dV = (Sxx − Syy)·sinθ·cosθ = (16/3 − 1/3)·0,5 = +2,5; OCCT tensöründe I[1] = −2,5
  const doc = new CadDocument();
  const [b] = doc.addEntities('k', [brepBox(0, 0, 0, 4, 1, 1)]);
  doc.transformIds('d', [b], rotate(Math.PI / 4, 0, 0));
  const x = exactProps(doc.items.get(b).e);
  near(x.inertia[1], -2.5, 1e-12, 'tensör terimi −∫xy dV');
  const txt = solidMassProps(doc, [b]);
  assert.match(txt, /Atalet çarpımları: Ixy 2,5\b/);
  assert.doesNotMatch(txt, /Atalet çarpımları: Ixy -/);
  assert.match(txt, /Atalet momentleri[^\n]*Ixx 3,1667, Iyy 3,1667, Izz 5,6667\n/, 'köşegen: (2/3 + 17/3)/2 = 19/6; Izz = 17/3');
  assert.match(txt, /Asal momentler: 0,6667; 5,6667; 5,6667/);
  // eksenlere hizalı kutuda −0 yazılmaz
  assert.match(solidMassProps(doc, [doc.addEntities('k', [brepBox(0, 0, 0, 2, 1, 3)])[0]]), /Atalet çarpımları: Ixy 0, Iyz 0, Izx 0/);
});

test('MASSPROP eylemi (bölge eylemi sarılır): katı yoksa özgün eylem; önbellek yeterse eşzamanlı diyalog; değilse canlı yol + OCCT düğmesi', async () => {
  const savedAct = registry.actions.massprop;
  const orig = [];
  registry.actions.massprop = (ed) => { orig.push(ed); }; // region.js bu süreçte yüklü değil → sahte bölge eylemi
  const rtCalls = [];
  const fakeRt = { state: 'idle', tryEnsure: async (o) => { rtCalls.push(o); return { ok: false, error: new Error('yok') }; } };
  wrapRegionActions({ getRt: () => fakeRt });
  const act = registry.actions.massprop;
  assert.equal(act._vsolid, true, 'massprop sarıldı');
  const dlgs = [];
  const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null) });
  const textOf = (n) => (typeof n === 'string' ? n : n ? n.kids.map(textOf).join('') : '');
  setHost({ h, openDlg: (fn) => { const els = []; fn({ append: (...a) => els.push(...a) }, () => {}, () => {}); dlgs.push(els); } });
  try {
    const doc = new CadDocument();
    const [b, m] = doc.addEntities('k', [brepBox(0, 0, 0, 2, 1, 3), makeSolidEntity(box(0, 0, 0, 1, 1, 1))]);
    const msgs = [];
    const ed = (sel) => ({ doc, sel: new Set(sel), app: { message: (x) => msgs.push(x) } });
    // 1) seçimde katı yok → özgün bölge eylemi
    act(ed([]));
    assert.equal(orig.length, 1);
    // 2) önbellek yeterli → eşzamanlı (Promise dönmez), diyalog kesin değerlerle, OCCT düğmesi yok, rt'ye dokunulmaz
    assert.equal(act(ed([b, m])), undefined);
    assert.equal(dlgs.length, 1);
    const pre1 = dlgs[0].find((n) => n.tag === 'pre');
    assert.match(textOf(pre1), /Kesin \(B-rep, OCCT önbelleği\):[\s\S]*Atalet çarpımları/);
    const btns1 = dlgs[0].find((n) => n.tag === 'div').kids;
    assert.ok(!btns1.some((n) => n.attrs['data-act'] === 'occt'));
    assert.equal(rtCalls.length, 0);
    // 3) eşit olmayan ölçek → canlı yol (Promise), modül yok → not + OCCT düğmesi
    doc.transformIds('ö', [b], [2, 0, 0, 1, 0, 0]);
    const p = act(ed([b]));
    assert.ok(p && typeof p.then === 'function', 'canlı yol Promise döner');
    await p;
    assert.deepEqual(rtCalls, [{ interactive: false }]);
    assert.equal(dlgs.length, 2);
    assert.match(textOf(dlgs[1].find((n) => n.tag === 'pre')), /OCCT komutu/);
    assert.ok(dlgs[1].find((n) => n.tag === 'div').kids.some((n) => n.attrs['data-act'] === 'occt'), 'OCCT düğmesi');
    assert.equal(orig.length, 1);
    assert.equal(msgs.length, 0, 'diyalog varken ileti satırı kullanılmaz');
  } finally {
    setHost(null);
    if (savedAct) registry.actions.massprop = savedAct; else delete registry.actions.massprop;
  }
});

// ------------------------------------------------------------------ .vcad

test('.vcad gidiş-dönüşü: B-rep bayt bayt aynı, hacim bit düzeyinde aynı (JSON ve zip / brep/<n>.brep girdisi)', () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('k', [brepBox(0, 0, 0, 2, 1, 3, { layer: 'K' })]);
  doc.transformIds('t', [id], mul(translate(1000, 2000), rotate(0.4, 0, 0)));
  doc.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0, z: 0 }, entities: [brepBox(0, 0, 0, 1, 1, 1)] });
  const src = doc.items.get(id).e, i0 = solidInfo(src);
  for (const opt of [{}, { zip: true }, { meshZipMin: 0 }]) {
    const enc = encodeVcad(doc.toNative({ app: 'VoltCAD' }), opt);
    if (enc.zip) {
      assert.equal(enc.breps, 2); assert.equal(enc.meshes, 2);
      const files = unzipSync(enc.data);
      assert.deepEqual(Object.keys(files).sort(), ['brep/1.brep', 'brep/2.brep', 'mesh/1.vcm', 'mesh/2.vcm', VCAD_ZIP_JSON]);
      const json = strFromU8(files[VCAD_ZIP_JSON]);
      assert.ok(!json.includes(BREP_BIN_PREFIX) && json.includes(`${BREP_REF_PREFIX}brep/1.brep#bin`), 'JSON\'da base64 B-rep kalmaz');
      assert.deepEqual(files['brep/1.brep'], decodeBrep(src.brep).data, 'ham BRep baytları');
    } else assert.equal(typeof enc.data, 'string');
    const dec = decodeVcad(enc.data);
    assert.deepEqual(dec.warnings, []);
    const back = new CadDocument();
    back.loadNative(dec.obj, 'geri.vcad');
    const [[, e]] = solids(back);
    assert.equal(e.brep, src.brep, 'B-rep dizgisi bayt bayt aynı');
    assert.deepEqual(e.brepInfo, src.brepInfo);
    assert.equal(e.mesh, src.mesh);
    assert.equal(brepState(e), 'ok');
    const i1 = solidInfo(e);
    assert.equal(i1.volume, i0.volume, 'hacim bit düzeyinde aynı');
    assert.deepEqual(i1.centroid, i0.centroid);
    assert.equal(brepState(back.blocks.get('B').entities[0]), 'ok', 'blok içindeki B-rep');
  }
  // metin BRep de girdiye yazılır
  const tdoc = new CadDocument();
  tdoc.addEntities('k', [attachBrep(makeSolidEntity(box(0, 0, 0, 1, 1, 1)), { brep: encodeBrep('CASCADE Topology V3\nçğü'), props: boxProps(0, 0, 0, 1, 1, 1) })]);
  const tenc = encodeVcad(tdoc.toNative(), { zip: true });
  assert.ok(strFromU8(unzipSync(tenc.data)[VCAD_ZIP_JSON]).includes('#txt'));
  const tback = decodeVcad(tenc.data).obj.entities.find((x) => x.type === 'VSOLID');
  assert.deepEqual(decodeBrep(tback.brep), { fmt: 'text', data: 'CASCADE Topology V3\nçğü' });
  // eksik girdi: uyarı, katı ağıyla açılır (B-rep 'bad' → yok sayılır)
  const enc = encodeVcad(doc.toNative(), { meshZipMin: 0 });
  const files = unzipSync(enc.data);
  delete files['brep/1.brep']; delete files['brep/2.brep'];
  const dec = decodeVcad(zipSync(files));
  assert.ok(dec.warnings.some((w) => /B-rep verisi bulunamadı/.test(w)));
  const back = new CadDocument();
  back.loadNative(dec.obj, 'eksik.vcad');
  const [[, e]] = solids(back);
  assert.equal(brepState(e), 'bad');
  assert.equal(solidInfo(e).exact, null);
  near(solidInfo(e).volume, 6, 1e-9, 'ağ hacmi');
});

test('Eski .vcad fikstürü (B-rep\'siz VSOLID) değişmeden açılır ve aynı baytlarla yazılır', () => {
  const file = path.join(ROOT, 'tests', 'fixtures', 'brep', 'eski-vsolid.vcad');
  const txt = fs.readFileSync(file, 'utf8');
  const dec = decodeVcad(txt);
  assert.deepEqual(dec.warnings, []);
  const doc = new CadDocument();
  doc.loadNative(dec.obj, 'eski.vcad');
  const S = solids(doc);
  assert.equal(S.length, 2);
  for (const [, e] of S) { assert.equal(brepState(e), 'none'); assert.equal(solidInfo(e).exact, null); }
  near(solidInfo(S[0][1]).volume, 6, 1e-12);
  near(solidInfo(S[1][1]).volume, 0.875, 1e-9);
  // proje nesnesi B-rep'siz: kodlayıcının çıktısı özgün JSON ile aynı (zip'e dönmez)
  const obj = JSON.parse(txt);
  const enc = encodeVcad(obj);
  assert.equal(enc.zip, false);
  assert.equal(enc.data, JSON.stringify(obj));
  assert.equal(countBrep(obj).brep, 0);
});

// ------------------------------------------------------------------ OCCT yokken

test('OCCT modülü yüklenmeden: ağ görüntülenir (3B, plan, DXF), çalışma zamanına dokunulmaz, uyarı çıkmaz', () => {
  const doc = new CadDocument();
  doc.addLayer('K', '#ff0000');
  doc.addEntities('k', [brepBox(0, 0, 0, 1, 1, 1, { layer: 'K' })]);
  const warn = console.warn, warns = [];
  console.warn = (...a) => warns.push(a);
  let r;
  try { r = collect3D(doc, (p) => doc.layers.get(p.layer)?.color || '#ffffff'); } finally { console.warn = warn; }
  assert.equal(r.stats.vsolids, 1);
  assert.equal(r.faces.get('#ff0000').length, 12 * 9);
  assert.deepEqual(warns, []);
  // DXF: POLYFACE (ağ) yazılır, B-rep yazılmaz
  const dxf = writeDxf2004(doc);
  assert.ok(/POLYLINE/.test(dxf));
  assert.ok(!dxf.includes('ocb1') && !dxf.includes('brepInfo'));
  assert.ok(registry.dxfWriters.includes(solidDxfWriter));
  assert.match(brepSummaryText(doc, []), /B-rep verili: 1/);
  assert.match(brepSummaryText(doc, []), /OCCT komutu/);
});

// ------------------------------------------------------------------ ağ boolean'ı B-rep'i düşürür

test('Ağ (Manifold/js) boolean sonrası B-rep düşer ve ileti gösterilir; B-rep silme komutu tek geri alma adımı', async () => {
  const doc = new CadDocument();
  const [a, b, c] = doc.addEntities('k', [brepBox(0, 0, 0, 1, 1, 1), brepBox(0.5, 0.5, 0.5, 1.5, 1.5, 1.5), makeSolidEntity(box(5, 5, 5, 6, 6, 6))]);
  const r = await solidBooleanCommand(doc, 'union', [a, b], [], { kernel: inline });
  assert.ok(r.ok, r.msg);
  assert.equal(r.brepDropped, 2);
  assert.match(r.msg, /2 katının kesin B-rep verisi korunamadı/);
  assert.match(r.msg, /OCCT komutu/);
  const e = doc.items.get(r.id).e;
  assert.equal(e.brep, undefined); assert.equal(e.brepInfo, undefined); assert.equal(brepState(e), 'none');
  // B-rep'siz işlenenlerde ileti yok
  const [d] = doc.addEntities('k', [makeSolidEntity(box(5.5, 5.5, 5.5, 7, 7, 7))]);
  const r2 = await solidBooleanCommand(doc, 'union', [c, d], [], { kernel: inline });
  assert.equal(r2.brepDropped, 0); assert.ok(!/B-rep/.test(r2.msg));
  // geri al (r2, d ekleme, r): B-rep'li işlenenler geri gelir
  doc.undo(); doc.undo(); doc.undo();
  assert.equal(brepState(doc.items.get(a).e), 'ok');
  // KATIBREP: B-rep silme
  const dr = dropBrepCommand(doc, [a, b]);
  assert.equal(dr.n, 2); assert.equal(brepState(doc.items.get(a).e), 'none');
  assert.equal(dropBrepCommand(doc, [a]).ok, false);
  doc.undo();
  assert.equal(brepState(doc.items.get(a).e), 'ok');
});

// ------------------------------------------------------------------ gerçek OCCT

function findRealWasm() {
  const cands = [process.env.VOLTCAD_OCCT_WASM, path.join(ROOT, 'node_modules', 'occt-wasm', 'dist', 'occt-wasm.wasm')].filter(Boolean);
  for (const p of cands) if (fs.existsSync(p)) return p;
  return null;
}
const REAL = findRealWasm();
const realOpts = { skip: REAL ? false : 'occt-wasm.wasm yok (npm install ya da VOLTCAD_OCCT_WASM=<yol>)' };
async function realRuntime() {
  const store = memoryStore();
  await store.put(OCCT_CACHE_KEY, new Uint8Array(fs.readFileSync(REAL)), { version: OCCT_VERSION, sha256: OCCT_WASM.sha256, modified: false });
  const rt = createBrepRuntime({ store, worker: false, glueBase: pathToFileURL(path.join(ROOT, 'public', OCCT_GLUE_DIR) + path.sep).href });
  await rt.ensure();
  return rt;
}

test('gerçek OCCT: şekilden B-rep\'li VSOLID, .vcad gidiş-dönüşünde hacim bit düzeyinde aynı, dönüşüm sonrası kesin = ağ (1e-6)', realOpts, async () => {
  const rt = await realRuntime();
  try {
    const before = await rt.shapeCount();
    const e = await rt.withScope(async (s) => solidFromShape(s, await s.call('makeBox', 20, 10, 30), { layer: 'K', colorIndex: 3 }, { op: 'import' }));
    assert.equal(await rt.shapeCount(), before, 'tutamaçlar bırakıldı');
    assert.equal(brepState(e), 'ok'); assert.equal(e.layer, 'K'); assert.equal(e.brepInfo.occt, OCCT_VERSION);
    const m = decodeMesh(e.mesh);
    assert.ok(checkClosed(m).closed, 'görüntü ağı su geçirmez');
    near(meshVolume(m), 6000, 1e-9, 'ağ hacmi pozitif (dışa dönük üçgenler)');
    near(e.brepInfo.props.volume, 6000, 1e-9);
    // .vcad gidiş-dönüşü (JSON ve zip) → OCCT'de yeniden kurulan şeklin hacmi bit düzeyinde aynı
    const v0 = await rt.withScope(async (s) => s.call('getVolume', await loadShape(s, e)));
    for (const opt of [{}, { zip: true }]) {
      const doc = new CadDocument();
      doc.addEntities('k', [e]);
      const back = decodeVcad(encodeVcad(doc.toNative(), opt).data).obj.entities.find((x) => x.type === 'VSOLID');
      assert.equal(back.brep, e.brep);
      const v1 = await rt.withScope(async (s) => s.call('getVolume', await loadShape(s, back)));
      assert.equal(v1, v0, 'hacim bit düzeyinde aynı');
      assert.equal(solidInfo(back).volume, solidInfo(e).volume);
    }
    // TAŞI / DÖNDÜR / AYNALA / ÖLÇEKLE → canlı OCCT ölçümü ağ hacmine 1e-6 içinde; önbellek dönüşümü canlıyla aynı
    const doc = new CadDocument();
    const [id] = doc.addEntities('k', [e]);
    // (UTM ölçeğinde ağ hacmi orijine göre işaretli dört yüzlülerle hesaplandığı için ~1e-6 göreli sapar — kernel3d/mesh.js
    // meshVolume; o adımda yalnız önbellek ↔ canlı OCCT karşılaştırılır)
    for (const [name, M] of [['taşı', translate(1000, 2000)], ['döndür', rotate(0.9, 1010, 2005)], ['ayna', mul(translate(5000, 0), [-1, 0, 0, 1, 0, 0])], ['ölçek', [0.5, 0, 0, 0.5, 0, 0]], ['utm', translate(500000, 4400000)]]) {
      doc.transformIds(name, [id], M);
      const x = doc.items.get(id).e;
      const live = await measureExact(rt, x);
      const w = solidWorldMesh(x);
      if (name !== 'utm') rel(live.volume, meshVolume(w), 1e-6, `${name}: B-rep hacmi = ağ hacmi`);
      const c = exactProps(x);
      rel(c.volume, live.volume, 1e-9, `${name}: önbellek hacmi`);
      rel(c.area, live.area, 1e-9, `${name}: önbellek alanı`);
      c.centroid.forEach((v, k) => near(v, live.centroid[k], 1e-6, `${name}: kütle merkezi`));
      const tr = live.inertia[0] + live.inertia[4] + live.inertia[8];
      c.inertia.forEach((v, k) => near(v, live.inertia[k], 1e-7 * tr, `${name}: atalet ${k}`));
    }
    // eşit olmayan ölçek: önbellek alanı çıkaramaz → MASSPROP modül kuruluysa canlı ölçer
    doc.transformIds('genel', [id], [2, 0, 0, 1, 0, 0]);
    const g = doc.items.get(id).e;
    assert.equal(exactProps(g).area, null);
    const r = await solidMassPropsLive(doc, [id], { rt });
    assert.equal(r.needOcct, false);
    assert.match(r.text, /Kesin \(B-rep, OCCT ölçümü\)/);
    const live = await measureExact(rt, g);
    rel(live.area, meshArea(solidWorldMesh(g)), 1e-6, 'kutu alanı genel afin dönüşümde ağla aynı');
    assert.equal(await rt.shapeCount(), before);
  } finally { rt.terminate(); }
});

test('gerçek OCCT: silindir kesin hacmi πr²h; büyük koordinatta görüntü ağı Float32 yuvarlamasından korunur; metin BRep; ağ yenileme', realOpts, async () => {
  const rt = await realRuntime();
  try {
    const cyl = await rt.withScope(async (s) => solidFromShape(s, await s.call('makeCylinder', 2, 5), {}, null, { segments: 32 }));
    rel(cyl.brepInfo.props.volume, Math.PI * 4 * 5, 1e-9, 'silindir kesin hacmi');
    const mv = solidInfo(cyl).mesh.volume;
    assert.ok(Math.abs(mv - Math.PI * 20) / (Math.PI * 20) > 1e-4, 'ağ hacmi yaklaşık (üçgenleme)');
    assert.equal(solidInfo(cyl).volume, cyl.brepInfo.props.volume, 'solidInfo kesin değeri verir');
    // daha ince görüntü ağı: B-rep aynı kalır, durum 'ok'
    const fine = await rt.withScope(async (s) => refreshDisplayMesh(s, cyl, { segments: 128 }));
    assert.equal(fine.brep, cyl.brep); assert.equal(brepState(fine), 'ok');
    assert.ok(decodeMesh(fine.mesh).tri.length > decodeMesh(cyl.mesh).tri.length);
    assert.ok(Math.abs(solidInfo(fine).mesh.volume - Math.PI * 20) < Math.abs(mv - Math.PI * 20));
    // UTM ölçeğinde kutu: köşeler tam (Float32'de 500000.3 → 500000.3125 olurdu)
    const far = await rt.withScope(async (s) => solidFromShape(s, await s.call('translate', await s.call('makeBox', 1.1, 2.2, 3.3), 500000.3, 4400000.7, 12.9), {}));
    const fb = meshBBox(decodeMesh(far.mesh));
    [500000.3, 4400000.7, 12.9, 500001.4, 4400002.9, 16.2].forEach((v, k) => near(fb[k], v, 1e-6, `kutu köşesi ${k}`));
    // önbelleğe alınan kesin özellikler de orijinde ölçülür: atalet analitik kutu tensörüne ~1e-9 göreli (eskiden Izz −%1,4,
    // sahte Ixy ≈ 0,002); kütle merkezi ve kutu Float64'te geri ötelenir
    const fp = far.brepInfo.props, an = boxProps(500000.3, 4400000.7, 12.9, 500001.4, 4400002.9, 16.2);
    rel(fp.volume, an.volume, 1e-9, 'uzak kutu hacmi');
    const ftr = an.inertia[0] + an.inertia[4] + an.inertia[8];
    [0, 4, 8].forEach((k) => rel(fp.inertia[k], an.inertia[k], 1e-9, `uzak kutu atalet ${k}`));
    [1, 2, 3, 5, 6, 7].forEach((k) => near(fp.inertia[k], 0, 1e-9 * ftr, `uzak kutu köşe dışı ${k}`));
    an.centroid.forEach((v, k) => near(fp.centroid[k], v, 1e-6, `uzak kutu kütle merkezi ${k}`));
    an.bbox.forEach((v, k) => near(fp.bbox[k], v, 1e-6, `uzak kutu sınır kutusu ${k}`));
    // metin BRep biçimi
    const te = await rt.withScope(async (s) => solidFromShape(s, await s.call('makeBox', 1, 2, 3), {}, null, { text: true }));
    assert.ok(te.brep.startsWith(BREP_TEXT_PREFIX));
    assert.match(decodeBrep(te.brep).data, /CASCADE Topology/);
    near(await rt.withScope(async (s) => s.call('getVolume', await loadShape(s, te))), 6, 1e-9);
    // ikili BRep biçim sürümü (belgede kayıtlı)
    const hdr = new TextDecoder('latin1').decode(decodeBrep(cyl.brep).data.subarray(0, 40));
    assert.match(hdr, /Open CASCADE Topology V\d/);
    const p = await rt.withScope(async (s) => measureShape(s, await loadShape(s, cyl, { world: false })));
    rel(p.volume, cyl.brepInfo.props.volume, 1e-12);
    assert.deepEqual(displayDeflection([0, 0, 0, 3, 4, 0], 64).linearDeflection, 5e-3);
    assert.equal(meshFromOcct({ positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0]), indices: new Uint32Array([0, 1, 2, 3, 1, 2]) }).pos.length, 9, 'yinelenen köşeler kaynaklanır');
  } finally { rt.terminate(); }
});
