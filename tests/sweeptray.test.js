// Dalga 3C sweeptray — SWEEP (süpürme): döndürmesiz çerçeve (RMF, çift yansıma), gönye köşeleri, hacim, burulma / ölçek,
// yol nesneleri, SUPUR komutu (VSOLID, tek geri alma adımı).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sweepProfile, rmfFrames, cleanPath, pathOfEntity, isSweepPath, ringsCentroid } from '../src/model3d.js';
import { meshVolume, checkClosed } from '../src/kernel3d/mesh.js';
import { createKernel, isSolid, solidInfo, VSOLID } from '../src/kernel3d/api.js';
import { CadDocument } from '../src/document.js';
import { registry } from '../src/ext-api.js';
import { sweepCommand, sweepEntities, earcutCaps } from '../src/ext/sweeptray.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} ≠ ${b} (±${tol})`);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b) / Math.hypot(...a) / Math.hypot(...b))));
const RECT = [[-50, -25], [50, -25], [50, 25], [-50, 25]]; // 100 × 50 → A = 5000
/** Düz – 90° yay (R, n bölüm) – düz: plane 'xy' yatay, 'xz' düşey dirsek */
function elbow(plane = 'xy', R = 500, n = 64) {
  const P = (u, v) => (plane === 'xy' ? [u, v, 0] : [u, 0, v]);
  const pts = [P(0, 0)];
  for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + (Math.PI / 2) * (i / n); pts.push(P(1000 + R * Math.cos(a), R + R * Math.sin(a))); }
  pts.push(P(1000 + R, 1500 + R));
  return pts;
}

test('SWEEP: düz yolda hacim = profil alanı × boy (kabul ölçütü), su geçirmez, dışa dönük', () => {
  const r = sweepProfile([RECT], [[0, 0, 0], [1000, 0, 0]]);
  near(meshVolume(r.mesh), 5000 * 1000, 1e-6, 'hacim');
  assert.ok(checkClosed(r.mesh).closed);
  assert.equal(r.length, 1000); assert.equal(r.area, 5000); assert.deepEqual(r.warnings, []);
  // eğik 3B doğru: aynı hacim
  const d = [300, -400, 1200], L = Math.hypot(...d);
  const r2 = sweepProfile([RECT], [[10, 20, 30], [10 + d[0], 20 + d[1], 30 + d[2]]]);
  near(meshVolume(r2.mesh), 5000 * L, 1e-6 * 5000 * L, 'eğik hacim');
  // daire profili (64 kenar): A_çokgen × L
  const circ = []; for (let i = 0; i < 64; i++) { const a = (2 * Math.PI * i) / 64; circ.push([40 * Math.cos(a), 40 * Math.sin(a)]); }
  const Ac = 0.5 * 64 * 40 * 40 * Math.sin((2 * Math.PI) / 64);
  near(meshVolume(sweepProfile([circ], [[0, 0, 0], [0, 0, 2000]]).mesh), Ac * 2000, 1e-6 * Ac * 2000, 'daire hacim');
});

test('SWEEP: 90° dirsekte çerçeve dönmesi < 1e-6 rad (yatay ve düşey dirsek, eğik düzlem)', () => {
  // yatay dirsek: yukarı vektör +Z kalmalı (düzlemsel yolda RMF = dönmesiz)
  const F = rmfFrames(cleanPath(elbow('xy')).pts);
  assert.ok(angle(F.U.at(-1), [0, 0, 1]) < 1e-6, `yatay: ${angle(F.U.at(-1), [0, 0, 1])}`);
  for (const u of F.U) assert.ok(angle(u, [0, 0, 1]) < 1e-6);
  // son teğet +Y
  assert.ok(angle(F.T.at(-1), [0, 1, 0]) < 1e-12);
  // düşey dirsek (XZ): sağ vektör B = T × U sabit −Y; U +Z'den −X'e döner
  const G = rmfFrames(cleanPath(elbow('xz')).pts);
  assert.ok(angle(G.B.at(-1), [0, -1, 0]) < 1e-6, `düşey: ${angle(G.B.at(-1), [0, -1, 0])}`);
  assert.ok(angle(G.U.at(-1), [-1, 0, 0]) < 1e-6);
  // kırık köşe (yay yok, gönye): aynı sonuç
  const K = rmfFrames(cleanPath([[0, 0, 0], [1000, 0, 0], [1000, 0, 800]]).pts);
  assert.ok(angle(K.B.at(-1), [0, -1, 0]) < 1e-9);
  // eğik düzlemdeki dirsek: yol ve yukarı vektör aynı dönüşle döndürülürse çerçeveler de aynı dönüşle döner (eşdeğişirlik)
  const rot = (p) => { const [x, y, z] = p, c = Math.cos(0.7), s = Math.sin(0.7), c2 = Math.cos(0.4), s2 = Math.sin(0.4); const a = [x, c * y - s * z, s * y + c * z]; return [c2 * a[0] + s2 * a[2], a[1], -s2 * a[0] + c2 * a[2]]; };
  const pts = elbow('xy');
  const R = rmfFrames(cleanPath(pts.map(rot)).pts, { up: rot([0, 0, 1]) });
  assert.ok(angle(R.U.at(-1), rot(F.U.at(-1))) < 1e-6, 'eğik düzlem');
});

test('SWEEP: döndürmesiz özellik — sarmalda çerçeve, Frenet çerçevesine göre −∫τ ds döner', () => {
  // sarmal r = a, adım 2πc: τ = c / (a² + c²); 2 tur, 720 bölüm
  const a = 1000, c = 300, n = 720, turns = 2, pts = [];
  for (let i = 0; i <= n; i++) { const t = (2 * Math.PI * turns * i) / n; pts.push([a * Math.cos(t), a * Math.sin(t), c * t]); }
  const F = rmfFrames(cleanPath(pts).pts, { up: [-1, 0, 0] }); // başlangıçta U = Frenet normali (merkeze doğru)
  const tau = c / (a * a + c * c), L = 2 * Math.PI * turns * Math.hypot(a, c);
  const i = n; const t = (2 * Math.PI * turns * i) / n;
  const N = [-Math.cos(t), -Math.sin(t), 0];
  const Bf = (() => { const T = F.T[i]; return [T[1] * N[2] - T[2] * N[1], T[2] * N[0] - T[0] * N[2], T[0] * N[1] - T[1] * N[0]]; })();
  // U'nun Frenet (N, Bf) düzlemindeki açısı
  const phi = Math.atan2(dot(F.U[i], Bf), dot(F.U[i], N));
  const expect = -tau * L;
  const wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x));
  near(wrap(phi - expect), 0, 2e-3, 'RMF dönme açısı');
  // her adımda T etrafında dönme yok: U_{i+1}·B_i ≈ 0 (yalnız eğrilik kaynaklı ikinci derece)
  let mx = 0;
  for (let k = 0; k + 1 < F.U.length; k++) mx = Math.max(mx, Math.abs(dot(F.U[k + 1], F.B[k])));
  assert.ok(mx < 1e-3, `adım dönmesi ${mx}`);
});

test('SWEEP: gönye köşesi — ağırlık merkezi yoldaysa hacim = A × yol boyu; yay dirseği, kapalı yol (holonomi düzeltmesi)', () => {
  const L1 = sweepProfile([RECT], [[0, 0, 0], [1000, 0, 0], [1000, 800, 0]]);
  near(meshVolume(L1.mesh), 5000 * 1800, 1e-6, 'yatay L');
  const L2 = sweepProfile([RECT], [[0, 0, 0], [1000, 0, 0], [1000, 0, 800], [1000, 600, 800]]);
  near(meshVolume(L2.mesh), 5000 * 2400, 1e-5, 'düşey + yatay köşe');
  assert.ok(checkClosed(L2.mesh).closed);
  const pts = cleanPath(elbow('xy')).pts;
  let len = 0; for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const E = sweepProfile([RECT], pts);
  near(meshVolume(E.mesh), 5000 * len, 1e-6 * 5000 * len, 'yay dirseği');
  near(E.length, len, 1e-9, 'boy');
  // kapalı, düzlemsel olmayan yol: holonomi açısı dağıtılır, dikiş kapanır (su geçirmez), hacim = A × L
  const ring = []; for (let i = 0; i < 96; i++) { const t = (2 * Math.PI * i) / 96; ring.push([1000 * Math.cos(t), 1000 * Math.sin(t), 300 * Math.sin(2 * t)]); }
  const C = sweepProfile([RECT], ring, { closed: true });
  assert.ok(checkClosed(C.mesh).closed);
  near(meshVolume(C.mesh), 5000 * C.length, 1e-6 * 5000 * C.length, 'kapalı yol');
  // yolun ilk noktası sonda tekrarlanırsa da kapalı sayılır
  const C2 = sweepProfile([RECT], [...ring, ring[0]]);
  assert.ok(C2.frames.closure !== undefined && checkClosed(C2.mesh).closed);
});

test('SWEEP: burulma ve son ölçek; delikli profil (earcut kapak); profil oturma noktası', () => {
  const S = sweepProfile([RECT], [[0, 0, 0], [1000, 0, 0]], { scale: 0.5 });
  // kesik piramit: V = L/3 · (A0 + A1 + √(A0·A1))
  near(meshVolume(S.mesh), (1000 / 3) * (5000 + 1250 + Math.sqrt(5000 * 1250)), 1e-6, 'ölçek');
  const T = sweepProfile([RECT], [[0, 0, 0], [1000, 0, 0]], { twist: Math.PI / 2 });
  assert.ok(T.sections >= 46, 'burulmada yol bölünür (≤ 2° / kesit, çift aralık)');
  near(meshVolume(T.mesh), 5e6, 1e-3 * 5e6, 'burulma hacmi ≈ A·L (helisel burulmada kesit alanı değişmez)');
  assert.ok(checkClosed(T.mesh).closed);
  // son kesit 90° dönmüş: son kesitteki ilk köşe (−50,−25) → B·u + U·v ile (u,v) = (25,−50)
  const P = T.mesh.pos, nr = 4, last = (T.sections - 1) * nr * 3;
  const fr = T.frames, Bq = fr.B.at(-1), Uq = fr.U.at(-1);
  const exp = [1000 + Bq[0] * 25 + Uq[0] * -50, Bq[1] * 25 + Uq[1] * -50, Bq[2] * 25 + Uq[2] * -50];
  near(Math.hypot(P[last] - exp[0], P[last + 1] - exp[1], P[last + 2] - exp[2]), 0, 1e-9, 'burulma son kesit');
  // delikli profil
  const hole = [[-20, -10], [20, -10], [20, 10], [-20, 10]];
  assert.throws(() => sweepProfile([RECT, hole], [[0, 0, 0], [500, 0, 0]]), /uç yüzeyi oluşturulamadı/);
  const H = sweepProfile([RECT, hole], [[0, 0, 0], [500, 0, 0], [500, 500, 0]], { capTris: earcutCaps });
  near(meshVolume(H.mesh), (5000 - 800) * 1000, 1e-6, 'delikli');
  assert.ok(checkClosed(H.mesh).closed);
  // oturma noktası: profil tabanı (v = 0) yola gelir → tüm köşeler yolun üstünde (z ≥ 0)
  const B = sweepProfile([RECT], [[0, 0, 0], [1000, 0, 0]], { base: [0, -25] });
  let zmin = Infinity; for (let i = 2; i < B.mesh.pos.length; i += 3) zmin = Math.min(zmin, B.mesh.pos[i]);
  near(zmin, 0, 1e-9, 'taban');
  assert.deepEqual(ringsCentroid([RECT]).map((v) => Math.abs(v)), [0, 0]);
  // profil yönü (+X sağ, +Y yukarı): +X yönündeki yolda profil +u köşesi y < 0 (sağ taraf)
  const ori = sweepProfile([[[0, 0], [10, 0], [10, 1], [0, 1]]], [[0, 0, 0], [100, 0, 0]]);
  let ymin = Infinity; for (let i = 1; i < ori.mesh.pos.length; i += 3) ymin = Math.min(ymin, ori.mesh.pos[i]);
  near(ymin, -10, 1e-9, 'sağ el kuralı');
});

test('SWEEP: hatalar ve uyarılar (geri dönen yol, keskin köşe, dar büküm, geçersiz profil)', () => {
  assert.throws(() => sweepProfile([RECT], [[0, 0, 0], [0, 0, 0]]), /iki farklı nokta/);
  assert.throws(() => sweepProfile([[[0, 0], [1, 0], [2, 0]]], [[0, 0, 0], [1, 0, 0]]), /Profil geçersiz/);
  assert.throws(() => sweepProfile([RECT], [[0, 0, 0], [100, 0, 0], [50, 0, 0]]), /geri dönüyor/);
  assert.throws(() => sweepProfile([RECT], [[0, 0, 0], [100, 0, 0], [0, 5, 0]]), /keskin/);
  // 100 genişlikli profil, 30 birimlik iki dirsek arası parça: iç taraf kesişir → uyarı
  const w = sweepProfile([RECT], [[0, 0, 0], [500, 0, 0], [500, 30, 0], [0, 30, 0]], { maxTurnDeg: 179 });
  assert.ok(w.warnings.some((s) => /kendini kesebilir/.test(s)), w.warnings.join());
  const c = sweepProfile([RECT], [[0, 0, 0], [100, 0, 0], [100, 100, 0], [0, 100, 0]], { closed: true, twist: 1 });
  assert.ok(c.warnings.some((s) => /Kapalı yolda/.test(s)));
});

test('SWEEP: yol nesneleri (LINE, yaylı LWPOLYLINE + yükseklik, OCS Z=−1, POLYLINE3D, ARC, CIRCLE)', () => {
  assert.deepEqual(pathOfEntity({ type: 'LINE', startPoint: { x: 1, y: 2, z: 3 }, endPoint: { x: 4, y: 5, z: 6 } }), { pts: [[1, 2, 3], [4, 5, 6]], closed: false });
  const lw = { type: 'LWPOLYLINE', elevation: 250, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 1000, y: 0, bulge: Math.tan(Math.PI / 8) }, { x: 1500, y: 500 }] };
  const p = pathOfEntity(lw, { segments: 64 });
  assert.ok(p.pts.every((q) => q[2] === 250));
  assert.equal(p.pts.length, 2 + 16); // 90° yay: 64/4 bölüm
  assert.deepEqual(p.pts.at(-1).map((v) => +v.toFixed(9)), [1500, 500, 250]);
  const fl = pathOfEntity({ ...lw, extrusionDirection: { x: 0, y: 0, z: -1 } });
  assert.equal(fl.pts[1][0], -1000); // OCS aynası
  const p3 = pathOfEntity({ type: 'POLYLINE3D', flag: 1, vertices: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 1 }, { x: 1, y: 1, z: 2 }] });
  assert.equal(p3.closed, true); assert.equal(p3.pts[2][2], 2);
  const arc = pathOfEntity({ type: 'ARC', center: { x: 0, y: 0, z: 0 }, radius: 100, startAngle: 0, endAngle: Math.PI }, { segments: 32 });
  assert.equal(arc.pts.length, 17); near(arc.pts.at(-1)[0], -100, 1e-9, 'yay sonu');
  const ci = pathOfEntity({ type: 'CIRCLE', center: { x: 0, y: 0, z: 0 }, radius: 100 }, { segments: 32 });
  assert.equal(ci.closed, true); assert.equal(ci.pts.length, 32);
  assert.equal(isSweepPath({ type: 'TEXT' }), false); assert.equal(pathOfEntity({ type: 'TEXT' }), null);
});

let nid = 7e8;
test('SUPUR komutu: VSOLID (kernel3d), geçmiş kaydı, DELOBJ, tek geri alma adımı; delikli bölge yerine iki halka', async () => {
  const K = createKernel({ worker: false });
  const doc = new CadDocument();
  const [prof, path] = doc.addEntities('x', [
    { type: 'LWPOLYLINE', layer: 'P', colorIndex: 3, flag: 1, vertices: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }] },
    { type: 'LWPOLYLINE', layer: 'Y', colorIndex: 256, flag: 0, vertices: [{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 1000 }] },
  ]);
  const n0 = doc.order.length, u0 = doc.undoStack.length;
  const r = await sweepCommand(doc, [prof, path], path, { kernel: K, delobj: 1, segments: 64 });
  assert.ok(r.ok, r.msg);
  assert.equal(r.ids.length, 1);
  const e = doc.items.get(r.ids[0]).e;
  assert.equal(e.type, VSOLID); assert.ok(isSolid(e));
  assert.equal(e.layer, 'P'); assert.equal(e.colorIndex, 3);
  assert.equal(e.history.op, 'sweep'); assert.equal(e.history.operands.length, 2);
  const info = solidInfo(e);
  assert.ok(info.closed);
  near(info.volume, 5000 * 3000, 1e-3, 'hacim (ağırlık merkezi yolda)');
  assert.equal(doc.items.has(prof), false, 'DELOBJ: profil silindi'); assert.ok(doc.items.has(path), 'yol korunur');
  assert.equal(doc.undoStack.length, u0 + 1);
  doc.undo();
  assert.equal(doc.order.length, n0); assert.ok(doc.items.has(prof));
  // alt orta oturma: hacim aynı, taban yolda (z ≥ 0)
  const r2 = await sweepCommand(doc, [prof], path, { kernel: K, delobj: 0, align: 'bottom' });
  const i2 = solidInfo(doc.items.get(r2.ids[0]).e);
  near(i2.volume, 5000 * 3000, 1e-3, 'alt orta hacim'); near(i2.bbox[2], 0, 1e-9, 'taban z');
  // hatalar
  assert.equal((await sweepCommand(doc, [prof], prof, { kernel: K })).ok, false);
  assert.equal((await sweepCommand(doc, [path], path, { kernel: K })).ok, false);
  // sweepEntities: daire profil + 3B polyline
  const s = sweepEntities({ type: 'CIRCLE', center: { x: 5, y: 5, z: 0 }, radius: 10 }, { type: 'POLYLINE3D', vertices: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1000 }, { x: 500, y: 0, z: 1000 }] }, { segments: 32 });
  assert.ok(checkClosed(s.mesh).closed);
  near(meshVolume(s.mesh), s.area * 1500, 1e-6 * s.area * 1500, 'daire × 3B polyline');
  void nid;
});

test('SUPUR / TAVA komutları kayıtlı (AutoCAD adı + Türkçe takma adlar)', () => {
  for (const c of ['SUPUR', 'SÜPÜR', 'SWEEP']) assert.equal(registry.commands[c], 'sweep3d');
  for (const c of ['TAVA3B', 'TRAY3D', 'TRAYROUTE']) assert.equal(registry.commands[c], 'tray3d');
  for (const c of ['TAVADOLULUK', 'TRAYFILL']) assert.equal(registry.commands[c], 'trayFill');
  for (const c of ['TAVATANIM', 'TRAYDEF']) assert.equal(registry.commands[c], 'trayDefine');
  for (const a of ['sweep3d', 'tray3d', 'trayFill', 'trayDefine']) assert.equal(typeof registry.actions[a], 'function');
});
