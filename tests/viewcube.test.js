import { test } from 'node:test';
import assert from 'node:assert';
import * as THREE from 'three';
import {
  FACES, ALL_TARGETS, targetKey, targetInfo, viewDir, cameraBasis, basisFromMatrix, orbitAngles, dirFromAngles, interpDir,
  easeInOut, animDuration, dragOrbit, compassDir, COMPASS, nearestTarget, homePose, HOME_DIR, cubeLayout, hitTest, pointInPoly,
  angleBetween, isDarkRgb, viewCubeTheme, faceFill, POLE_EPS,
} from '../src/viewcube.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const nearV = (a, b, eps = 1e-9) => { for (let i = 0; i < b.length; i++) near(a[i], b[i], eps); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const SIZE = 120;
const center = (poly) => [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];

test('ViewCube: 26 hedef (6 yüz, 12 kenar, 8 köşe), Türkçe adlar', () => {
  assert.equal(ALL_TARGETS.length, 26);
  assert.equal(new Set(ALL_TARGETS).size, 26);
  const kinds = ALL_TARGETS.map((k) => targetInfo(k).kind);
  assert.equal(kinds.filter((k) => k === 'face').length, 6);
  assert.equal(kinds.filter((k) => k === 'edge').length, 12);
  assert.equal(kinds.filter((k) => k === 'corner').length, 8);
  assert.equal(targetInfo('0,0,1').label, 'ÜST');
  assert.equal(targetInfo('0,0,-1').label, 'ALT');
  assert.equal(targetInfo('0,-1,0').label, 'ÖN');
  assert.equal(targetInfo('0,1,0').label, 'ARKA');
  assert.equal(targetInfo('1,0,0').label, 'SAĞ');
  assert.equal(targetInfo('-1,0,0').label, 'SOL');
  assert.equal(targetInfo([1, -1, 0]).label, 'ÖN-SAĞ');
  const c = targetInfo('-1,-1,1');
  assert.equal(c.label, 'ÜST-ÖN-SOL'); assert.match(c.title, /GB izometrik/);
  assert.match(targetInfo('1,1,1').title, /KD izometrik/);
  assert.match(targetInfo('1,-1,-1').title, /GD alttan izometrik/);
  assert.equal(targetKey([0.9, -1.2, 0]), '1,-1,0');
  assert.equal(targetKey([-0, 0, 1]), '0,0,1');
});

test('ViewCube: hedef yönleri view3d.js hazır görünümleriyle aynı (Z yukarı, ÖN = −Y)', () => {
  nearV(viewDir('0,-1,0'), [0, -1, 0]);
  nearV(viewDir('0,1,0'), [0, 1, 0]);
  nearV(viewDir('1,0,0'), [1, 0, 0]);
  nearV(viewDir('-1,0,0'), [-1, 0, 0]);
  // üst: view3d 'top' = normalize(0, −0.0001, 1); alt da aynı sapmayla
  const top = new THREE.Vector3(0, -0.0001, 1).normalize();
  nearV(viewDir('0,0,1'), [top.x, top.y, top.z], 1e-12);
  nearV(viewDir('0,0,-1'), [0, -POLE_EPS / Math.hypot(POLE_EPS, 1), -1 / Math.hypot(POLE_EPS, 1)], 1e-12);
  const k = 1 / Math.sqrt(3);
  nearV(viewDir('-1,-1,1'), [-k, -k, k]);
  nearV(viewDir([1, -1, 0]), [Math.SQRT1_2, -Math.SQRT1_2, 0]);
  for (const key of ALL_TARGETS) near(Math.hypot(...viewDir(key)), 1, 1e-12);
});

test('ViewCube: kamera tabanı three.js lookAt ile aynı; üstte kuzey yukarı, altta −Y yukarı', () => {
  const cam = new THREE.PerspectiveCamera();
  cam.up.set(0, 0, 1);
  for (const key of ALL_TARGETS) {
    const d = viewDir(key);
    cam.position.set(d[0] * 50 + 3, d[1] * 50 - 7, d[2] * 50 + 11);
    cam.lookAt(3, -7, 11); cam.updateMatrixWorld(true);
    const b3 = basisFromMatrix(cam.matrixWorld.elements), b = cameraBasis(d);
    nearV(b.x, b3.x, 1e-6); nearV(b.y, b3.y, 1e-6); nearV(b.z, b3.z, 1e-6);
  }
  const front = cameraBasis(viewDir('0,-1,0'));
  nearV(front.x, [1, 0, 0]); nearV(front.y, [0, 0, 1]);
  const top = cameraBasis(viewDir('0,0,1'));
  nearV(top.x, [1, 0, 0], 1e-6); nearV(top.y, [0, 1, 0], 1e-3);
  const bottom = cameraBasis(viewDir('0,0,-1'));
  nearV(bottom.x, [1, 0, 0], 1e-6); nearV(bottom.y, [0, -1, 0], 1e-3);
  // tam paralel (sapmasız) yön de geçerli taban verir
  const p = cameraBasis([0, 0, 1]);
  near(dot(p.x, p.y), 0); near(dot(p.x, p.z), 0); near(Math.hypot(...p.x), 1);
});

test('ViewCube: yüz etiketleri kendi görünümünde dik ve aynasız okunur', () => {
  for (const f of FACES) {
    nearV(cross(f.r, f.d), f.n.map((c) => -c)); // r × d = −n
    const lay = cubeLayout(cameraBasis(viewDir(f.n)), SIZE);
    assert.equal(lay.faces.length, 1, f.key);
    const F = lay.faces[0];
    assert.equal(F.face.key, f.key);
    assert.ok(F.aligned);
    // yazının sağı ekran sağı, aşağısı ekran aşağısı
    near(F.ux, 1, 1e-6); near(F.uy, 0, 1e-6); near(F.vx, 0, 1e-6); near(F.vy, 1, 1e-6);
  }
  // izometrikte görünen her yüzde etiket aynasız (afin determinant > 0)
  for (const key of ALL_TARGETS) {
    for (const F of cubeLayout(cameraBasis(viewDir(key)), SIZE).faces) assert.ok(F.ux * F.vy - F.uy * F.vx > 0, `${key} ${F.face.key}`);
  }
});

test('ViewCube: ÖN yüz-dik görünüm — 9 hücre, 4 ok, isabet testi', () => {
  const lay = cubeLayout(cameraBasis(viewDir('0,-1,0')), SIZE);
  const F = lay.faces[0];
  assert.equal(F.cells.length, 9);
  assert.equal(lay.arrows.length, 4);
  assert.deepEqual(lay.arrows.map((a) => a.key).sort(), ['-1,0,0', '0,0,-1', '0,0,1', '1,0,0']);
  const h = lay.h, c = SIZE / 2;
  assert.deepEqual(hitTest(lay, c, c), { type: 'target', key: '0,-1,0' });
  // sağ üst köşe hücresi → ÜST-ÖN-SAĞ köşesi; üst kenar → ÜST-ÖN kenarı; sol kenar → ÖN-SOL
  assert.deepEqual(hitTest(lay, c + 0.85 * h, c - 0.85 * h), { type: 'target', key: '1,-1,1' });
  assert.deepEqual(hitTest(lay, c, c - 0.85 * h), { type: 'target', key: '0,-1,1' });
  assert.deepEqual(hitTest(lay, c - 0.85 * h, c), { type: 'target', key: '-1,-1,0' });
  // oklar: yukarı → ÜST, sağ → SAĞ
  assert.deepEqual(hitTest(lay, c, c - 1.35 * h), { type: 'target', key: '0,0,1' });
  assert.deepEqual(hitTest(lay, c + 1.35 * h, c), { type: 'target', key: '1,0,0' });
  assert.equal(hitTest(lay, 2, SIZE - 2), null);
  // yatay bakışta pusula küpün alt kenarının altında kalır; alt kenar hücresi (ÖN-ALT) pusula harfine kaptırılmaz
  for (const l of lay.letters) assert.ok(l.y > c + h + 1, l.letter);
  assert.deepEqual(hitTest(lay, c, c + 0.85 * h), { type: 'target', key: '0,-1,-1' });
  assert.deepEqual(hitTest(lay, c + 0.85 * h, c + 0.85 * h), { type: 'target', key: '1,-1,-1' });
});

test('ViewCube: izometrikte 3 yüz; ortak köşe her yüzden aynı hedefi verir', () => {
  const lay = cubeLayout(cameraBasis(viewDir('-1,-1,1')), SIZE);
  assert.equal(lay.faces.length, 3);
  assert.deepEqual(lay.faces.map((f) => f.face.key).sort(), ['front', 'left', 'top']);
  assert.equal(lay.arrows.length, 0);
  // ekran merkezi = ortak köşe; çevresindeki her nokta köşe hedefi
  for (let a = 0; a < 6; a++) {
    const r = 3, x = lay.cx + r * Math.cos(a + 0.3), y = lay.cy + r * Math.sin(a + 0.3);
    assert.deepEqual(hitTest(lay, x, y), { type: 'target', key: '-1,-1,1' });
  }
  for (const F of lay.faces) assert.deepEqual(hitTest(lay, ...F.center), { type: 'target', key: targetKey(F.face.n) });
  // her hücre merkezinin hedefi hücrenin anahtarı (hücreler örtüşmez)
  for (const F of lay.faces) for (const cell of F.cells) assert.deepEqual(hitTest(lay, ...center(cell.poly)), { type: 'target', key: cell.key });
});

test('ViewCube: rastgele yönlerde görünür hücreler örtüşmez, hepsi pencereye sığar', () => {
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let n = 0; n < 60; n++) {
    const d = dirFromAngles(rnd() * 2 * Math.PI - Math.PI, (rnd() - 0.5) * 3.1);
    const lay = cubeLayout(cameraBasis(d), SIZE);
    assert.ok(lay.faces.length >= 1 && lay.faces.length <= 3);
    const cells = lay.faces.flatMap((F) => F.cells);
    for (let k = 0; k < 40; k++) {
      const x = rnd() * SIZE, y = rnd() * SIZE;
      assert.ok(cells.filter((c) => pointInPoly(x, y, c.poly)).length <= 1);
    }
    for (const c of cells) for (const [x, y] of c.poly) assert.ok(x > 0 && x < SIZE && y > 0 && y < SIZE);
    for (const l of lay.letters) assert.ok(l.x > 0 && l.x < SIZE && l.y > 0 && l.y < SIZE);
  }
});

test('ViewCube: pusula — üstten bakışta K yukarıda, D sağda; harf tıklaması yüksekliği korur', () => {
  const lay = cubeLayout(cameraBasis(viewDir('0,0,1')), SIZE);
  const L = Object.fromEntries(lay.letters.map((l) => [l.letter, l]));
  assert.ok(L.K.y < lay.cy && Math.abs(L.K.x - lay.cx) < 0.05);
  assert.ok(L.D.x > lay.cx && Math.abs(L.D.y - lay.cy) < 0.05);
  assert.ok(L.G.y > lay.cy); assert.ok(L.B.x < lay.cx);
  assert.deepEqual(hitTest(lay, L.D.x, L.D.y), { type: 'compass', az: 0, letter: 'D' });
  const cur = viewDir('-1,-1,1');
  const nd = compassDir(COMPASS.find((c) => c.letter === 'K').az, cur);
  near(orbitAngles(nd).el, orbitAngles(cur).el, 1e-12);
  nearV(nd.slice(0, 2).map(Math.sign), [0, 1]);
  assert.equal(cubeLayout(cameraBasis(cur), SIZE, { compass: false }).letters.length, 0);
});

test('ViewCube: ara değerleme uçlarda kesin, azimut en kısa yoldan, Z-yukarı korunur', () => {
  const a = viewDir('0,-1,0'), b = viewDir('1,0,0');
  nearV(interpDir(a, b, 0), a); nearV(interpDir(a, b, 1), b);
  nearV(interpDir(a, b, 0.5), [Math.SQRT1_2, -Math.SQRT1_2, 0]);
  // 170° → −170°: 180° üzerinden (20°'lik yol)
  const p = dirFromAngles((170 * Math.PI) / 180, 0.2), q = dirFromAngles((-170 * Math.PI) / 180, 0.2);
  const m = orbitAngles(interpDir(p, q, 0.5));
  near(Math.abs(m.az), Math.PI, 1e-9);
  // her ara adımda yükseklik doğrusal, birim uzunluk
  const top = viewDir('0,0,1');
  for (let t = 0; t <= 1; t += 0.125) {
    const d = interpDir(a, top, t);
    near(Math.hypot(...d), 1, 1e-12);
    assert.ok(Math.abs(orbitAngles(d).az - -Math.PI / 2) < 1e-6); // ÖN → ÜST: azimut sabit (−Y), saf eğilme
  }
  near(easeInOut(0), 0); near(easeInOut(1), 1); near(easeInOut(0.5), 0.5);
  assert.ok(easeInOut(0.25) < 0.25 && easeInOut(0.75) > 0.75);
  assert.equal(animDuration(a, a), 0);
  assert.ok(animDuration(a, b) >= 220 && animDuration(a, b) < animDuration(a, viewDir('0,1,0')));
  assert.ok(animDuration(a, viewDir('0,1,0')) <= 600);
});

test('ViewCube: sürükleme yörüngesi ve en yakın hedef', () => {
  const a = viewDir('0,-1,0');
  const r = dragOrbit(a, 50, 0);
  assert.ok(orbitAngles(r).az < orbitAngles(a).az); // sağa sürükleme: kamera sola (azimut azalır)
  const up = dragOrbit(a, 0, 10000);
  assert.ok(orbitAngles(up).el < Math.PI / 2 && orbitAngles(up).el > Math.PI / 2 - 0.01);
  assert.equal(nearestTarget(viewDir('1,1,1')), '1,1,1');
  assert.equal(nearestTarget(viewDir('0,0,1')), '0,0,1');
  assert.equal(nearestTarget(HOME_DIR), null); // GB izometrik (z = 0,9) köşeye tam oturmaz
  assert.equal(nearestTarget(HOME_DIR, 0.1), '-1,-1,1');
  near(angleBetween([1, 0, 0], [0, 1, 0]), Math.PI / 2);
});

test('ViewCube: ana görünüm Viewer3D.view("iso") bağıntısı', () => {
  const pose = homePose({ min: [0, 0, 0], max: [3000, 4000, 0] });
  nearV(pose.target, [1500, 2000, 0]);
  near(pose.dist, 5000 * 1.1, 1e-9);
  near(pose.orthoH, 5500 * 2 * Math.tan(Math.PI / 8), 1e-9);
  const iso = new THREE.Vector3(-1, -1, 0.9).normalize();
  nearV(pose.dir, [iso.x, iso.y, iso.z], 1e-12);
  const def = homePose(null);
  nearV(def.target, [50, 50, 50]);
});

test('ViewCube: tema — koyu/açık renkler, arka plan parlaklığı', () => {
  assert.ok(isDarkRgb(0x1b / 255, 0x1f / 255, 0x24 / 255));
  assert.ok(!isDarkRgb(0xf4 / 255, 0xf6 / 255, 0xf8 / 255));
  const d = viewCubeTheme(true), l = viewCubeTheme(false);
  assert.notEqual(d.text, l.text);
  assert.match(faceFill(d, 1), /^rgb\(62,70,82\)$/);
  assert.match(faceFill(l, 0), /^rgb\(\d+,\d+,\d+\)$/);
});

test('ViewCube: pusula harfleri her bakışta (alttan dahil) pencere içinde kalır', () => {
  // inceleme bulgusu: alttan bakışta (az = π, el = −54°) 'D' harfi 96 px pencerenin kenarına düşüyordu
  const lay = cubeLayout(cameraBasis(dirFromAngles(Math.PI, (-54 * Math.PI) / 180)), 96);
  for (const l of lay.letters) assert.ok(l.x - l.r >= 0 && l.x + l.r <= 96 && l.y - l.r >= 0 && l.y + l.r <= 96, `${l.letter}: ${l.x}, ${l.y}`);
  for (const S of [96, 120, 150]) for (let a = -180; a < 180; a += 5) for (let e = -89; e <= 89; e += 3) {
    const L = cubeLayout(cameraBasis(dirFromAngles((a * Math.PI) / 180, (e * Math.PI) / 180)), S);
    for (const l of L.letters) assert.ok(Math.min(l.x, l.y, S - l.x, S - l.y) >= l.r - 1e-9, `${S} ${a} ${e} ${l.letter}`);
  }
  // üstten bakışta kırpma gerekmez: konum değişmez (K, merkezin 1,66·h yukarısında)
  const top = cubeLayout(cameraBasis(viewDir('0,0,1')), SIZE);
  const K = top.letters.find((l) => l.letter === 'K');
  near(K.y, top.cy - 1.66 * top.h, 0.05);
});
