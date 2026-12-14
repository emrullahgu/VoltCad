// Render sahnesi vcrender/1 (src/render/scene.js, src/render/camera.js, src/ext/renderscene.js):
// şema doğrulama, v0 → v1 göçü, kamera gidiş-dönüşü (view3d → vcrender → view3d), birim ölçekleri (mm / m / inç),
// .vcad kaydet / aç JSON eşitliği, ışık sahnesi karartmasının şiddete yansıması, EV hesapları.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyScene, validateScene, normalizeScene, serializeScene, parseScene, migrate, detectVersion, effectiveLights,
  addCameraFromView, removeCamera, setSceneUnit, unitFromInsunits, UNITS,
} from '../src/render/scene.js';
import {
  cameraFromView, viewFromCamera, captureViewState, applyViewState, lookRotation, basisFromQuat, quatFromBasis,
  ev100FromSettings, ev100FromLuminance, exposureScale, resolveExposure, toScenePoint, fromScenePoint,
} from '../src/render/camera.js';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { sceneOf, addCameraFromState, cameraViewState, sceneLights, loadIssues, hasContent } from '../src/ext/renderscene.js';
import { stateOf as lightScenesOf } from '../src/ext/scenes.js';
import { newScene } from '../src/light/scenes.js';

const TOL = 1e-9;
const close = (a, b, tol = TOL, msg = '') => {
  const s = Math.max(1, Math.abs(b));
  assert.ok(Math.abs(a - b) <= tol * s, `${msg} beklenen ${b}, bulunan ${a}`);
};
const closeV = (a, b, tol = TOL, msg = '') => { assert.equal(a.length, b.length); a.forEach((v, i) => close(v, b[i], tol, `${msg}[${i}]`)); };

const VIEWS = [
  { ortho: false, position: [-5000, -4000, 3500], target: [1200, 800, 0], up: [0, 0, 1], fovDeg: 45, aspect: 1.6, near: 10, far: 1e6 },
  { ortho: false, position: [123.456, -9876.5, 42], target: [0, 0, 0], up: [0, 0, 1], fovDeg: 30, aspect: 0.75, near: 0.5, far: 5e5 },
  { ortho: true, position: [10, 20, 9000], target: [10, 20.9, 0], up: [0, 0, 1], fovDeg: 45, aspect: 2, near: 5, far: 9e5, orthoH: 4200, zoom: 1.75 },
  { ortho: false, position: [0, -1000, 0], target: [0, 0, 0], up: [0, 0, 1], fovDeg: 60, aspect: 1, near: 1, far: 1e4 },
];

function sameView(a, b, msg) {
  assert.equal(a.ortho, b.ortho, msg);
  closeV(a.position, b.position, TOL, `${msg} position`);
  closeV(a.target, b.target, TOL, `${msg} target`);
  closeV(a.up, b.up, TOL, `${msg} up`);
  close(a.fovDeg, b.fovDeg, TOL, `${msg} fov`);
  close(a.aspect, b.aspect, TOL, `${msg} aspect`);
  close(a.near, b.near, TOL, `${msg} near`);
  close(a.far, b.far, TOL, `${msg} far`);
  if (a.ortho) { close(a.orthoH, b.orthoH, TOL, `${msg} orthoH`); close(a.zoom, b.zoom, TOL, `${msg} zoom`); }
}

// ------------------------------------------------------------------ kamera

test('dördey: taban ↔ dördey gidiş-dönüşü ve glTF kamera kuralı (−Z ileri)', () => {
  const q = lookRotation([1, -0.3, 2], [0, 1, 0]);
  close(Math.hypot(...q), 1);
  const { X, Y, Z } = basisFromQuat(q);
  const f = [1, -0.3, 2].map((v) => v / Math.hypot(1, -0.3, 2));
  closeV(Z.map((v) => -v), f, 1e-12);
  close(X[1], 0, 1e-12, 'yuvarlanma yok');
  closeV(quatFromBasis(X, Y, Z), q, 1e-12);
  // dik bakış (ileri ∥ yukarı) da tanımlı
  const qd = lookRotation([0, -1, 0], [0, 1, 0]);
  assert.ok(qd.every(Number.isFinite));
});

test('kamera gidiş-dönüşü view3d → vcrender → view3d 1e-9 içinde', () => {
  for (const [i, v] of VIEWS.entries()) {
    for (const unitM of [0.001, 1, 0.0254]) {
      for (const origin of [[0, 0, 0], [500000, 4400000, 12]]) {
        const cam = cameraFromView(v, { unitM, origin });
        const back = viewFromCamera(cam, { unitM, origin });
        sameView(back, v, `görünüm ${i} birim ${unitM}`);
        // JSON üzerinden (vcad) de aynı
        const back2 = viewFromCamera(JSON.parse(JSON.stringify(cam)), { unitM, origin });
        sameView(back2, v, `JSON görünüm ${i}`);
      }
    }
  }
});

test('kamera gidiş-dönüşü normalize edilmiş sahne üzerinden (addCameraFromView)', () => {
  const S = emptyScene('mm');
  for (const v of VIEWS) addCameraFromView(S, v);
  const S2 = normalizeScene(JSON.parse(JSON.stringify(serializeScene(S))));
  S2.cameras.forEach((c, i) => sameView(viewFromCamera(c, { unitM: S2.unit.m, origin: S2.origin }), VIEWS[i], `kamera ${i}`));
});

test('yuvarlanmış (roll) kamerada yukarı yön kameranın kendi ekseniyle korunur', () => {
  const v = { ortho: false, position: [0, -100, 0], target: [0, 0, 0], up: [Math.sin(0.3), 0, Math.cos(0.3)], fovDeg: 45, aspect: 1, near: 1, far: 1000 };
  const back = viewFromCamera(cameraFromView(v, { unitM: 1 }), { unitM: 1 });
  closeV(back.up, v.up, TOL);
});

test('birim ölçekleri: mm, m ve inç aynı fiziksel kamerayı verir', () => {
  // 2 m uzaklıktan bakan kamera üç birimde
  const mk = (k) => ({ ortho: false, position: [2 * k, 0, 1.5 * k], target: [0, 0, 1.5 * k], up: [0, 0, 1], fovDeg: 45, aspect: 1, near: 0.01 * k, far: 100 * k });
  const mm = cameraFromView(mk(1000), { unitM: UNITS.mm });
  const m = cameraFromView(mk(1), { unitM: UNITS.m });
  const inch = cameraFromView(mk(1 / 0.0254), { unitM: UNITS.in });
  for (const c of [mm, m, inch]) {
    closeV(c.translation, [2, 1.5, 0], 1e-12, 'konum metre, Y yukarı');
    close(c.targetDistance, 2, 1e-12);
    close(c.perspective.znear, 0.01, 1e-12);
    close(c.perspective.zfar, 100, 1e-12);
  }
  closeV(mm.rotation, m.rotation, 1e-12); closeV(inch.rotation, m.rotation, 1e-12);
  // nokta dönüşümü: 100 inç = 2,54 m; Z-yukarı → Y-yukarı
  closeV(toScenePoint([100, 0, 0], { unitM: UNITS.in }), [2.54, 0, -0], 1e-12);
  closeV(toScenePoint([0, 1000, 0], { unitM: UNITS.mm }), [0, 0, -1], 1e-12);
  closeV(toScenePoint([0, 0, 3], { unitM: UNITS.m }), [0, 3, 0], 1e-12);
  closeV(fromScenePoint([2.54, 0, 0], { unitM: UNITS.in }), [100, 0, 0], 1e-12);
  // dik izdüşüm: görünen yükseklik metre
  const o = cameraFromView({ ortho: true, position: [0, 0, 10000], target: [0, 0.001, 0], orthoH: 3000, zoom: 2, aspect: 1.5 }, { unitM: UNITS.mm });
  close(o.orthographic.ymag, 0.75, 1e-12); close(o.orthographic.xmag, 1.125, 1e-12);
  // INSUNITS eşlemesi
  assert.equal(unitFromInsunits(1), 'in'); assert.equal(unitFromInsunits(4), 'mm'); assert.equal(unitFromInsunits(6), 'm'); assert.equal(unitFromInsunits(0), 'mm');
});

test('setSceneUnit: birim yalnız etikettir; kameralar ve ışıklar geometriye göre yerinde kalır', () => {
  // mm çizimde (5000, 0, 1500)'den (0, 0, 1500)'e bakan kamera; INSUNITS m olunca sayılar aynı kalır, geometri x=5000'de
  const S = emptyScene('mm');
  S.origin = [1000, 2000, 0];
  const views = [{ ortho: false, position: [5000, 0, 1500], target: [0, 0, 1500], up: [0, 0, 1], fovDeg: 45, aspect: 1.5, near: 10, far: 1e6 }, ...VIEWS];
  for (const v of views) addCameraFromView(S, v);
  S.lights.push({ id: 'l1', name: 'A1', type: 'point', color: [1, 1, 1], intensity: 900, dim: 1, translation: [1, 2.8, -3], direction: [0, -1, 0], range: 4, group: null, ref: null });
  const before = S.cameras.map((c) => viewFromCamera(c, { unitM: S.unit.m, origin: S.origin }));
  setSceneUnit(S, 'm');
  assert.deepEqual(S.unit, { name: 'm', m: 1 });
  assert.deepEqual(S.origin, [1000, 2000, 0]);
  S.cameras.forEach((c, i) => sameView(viewFromCamera(c, { unitM: S.unit.m, origin: S.origin }), before[i], `m kamera ${i}`));
  closeV(viewFromCamera(S.cameras[0], { unitM: 1, origin: S.origin }).position, [5000, 0, 1500], TOL);
  closeV(S.lights[0].translation, [1000, 2800, -3000], TOL);
  close(S.lights[0].range, 4000, TOL);
  // inç'e ve geri mm'ye: aynı çizim birimi görünümü
  setSceneUnit(S, 'in');
  setSceneUnit(S, 'mm');
  S.cameras.forEach((c, i) => sameView(viewFromCamera(c, { unitM: S.unit.m, origin: S.origin }), before[i], `mm kamera ${i}`));
  closeV(S.lights[0].translation, [1, 2.8, -3], TOL);
  // şema hâlâ geçerli
  assert.equal(validateScene(S).ok, true);
});

test('kamera hataları çevrilebilir iletiyle atılır (iç kod değil)', () => {
  assert.throws(() => cameraFromView({ position: [1, 2, 3], target: [1, 2, 3] }), { message: 'Kamera konumu ile hedefi aynı' });
  assert.throws(() => cameraFromView({ position: [1, 2, 3], target: [0, 0, 0] }, { unitM: 0 }), { message: 'Çizim birimi geçersiz' });
  assert.throws(() => cameraFromView({ position: null, target: [0, 0, 0] }), { message: '3B görünümün kamera konumu ya da hedefi okunamadı' });
});

test('captureViewState / applyViewState sahte görüntüleyiciyle gidiş-dönüş', () => {
  const V3 = (x = 0, y = 0, z = 0) => ({ x, y, z, set(a, b, c) { this.x = a; this.y = b; this.z = c; } });
  const mkCam = () => ({ position: V3(), up: V3(0, 0, 1), near: 1, far: 1e7, fov: 45, zoom: 1, aspect: 1.25, updateProjectionMatrix() {} });
  const v = {
    persp: mkCam(), ortho: mkCam(), orthoH: 100, controls: { target: V3(), update() {} }, renders: 0,
    get isOrtho() { return this.camera === this.ortho; },
    setProjection(o) { this.camera = o ? this.ortho : this.persp; }, _fitOrtho() {}, render() { this.renders++; },
  };
  v.camera = v.persp;
  for (const s of [VIEWS[0], VIEWS[2]]) {
    applyViewState(v, s);
    const got = captureViewState(v);
    assert.equal(got.ortho, s.ortho);
    closeV(got.position, s.position); closeV(got.target, s.target); closeV(got.up, s.up);
    if (s.ortho) { close(got.orthoH, s.orthoH); close(got.zoom, s.zoom); } else close(got.fovDeg, s.fovDeg);
  }
  assert.equal(v.renders, 2);
});

// ------------------------------------------------------------------ şema ve göç

test('şema doğrulama: geçerli sahne ve hatalı alanlar', () => {
  const S = emptyScene('mm');
  addCameraFromView(S, VIEWS[0]);
  S.lights.push({ id: 'l1', name: '', type: 'spot', color: [1, 1, 1], intensity: 500, dim: 1, translation: [0, 3, 0], direction: [0, -1, 0], group: null, ref: null, spot: { innerConeAngle: 0.2, outerConeAngle: 0.5 } });
  assert.deepEqual(validateScene(S), { ok: true, errors: [] });
  const bad = JSON.parse(JSON.stringify(S));
  bad.format = 'x'; bad.v = 7; bad.unit = { name: 'mm', m: 1 };
  bad.cameras.push({ ...bad.cameras[0] });                 // yinelenen kimlik
  bad.cameras[0].rotation = [0, 0, 0, 2];                  // birim değil
  bad.cameras[0].perspective.yfov = 4;                     // > π
  bad.lights[0].dim = 1.5; bad.lights[0].spot.innerConeAngle = 0.9; bad.lights[0].intensity = -1;
  bad.output.width = 0; bad.output.format = 'jpg'; bad.environment.kind = 'hdri';
  bad.activeCamera = 'yok';
  const r = validateScene(bad);
  assert.equal(r.ok, false);
  const paths = r.errors.map((e) => e.path);
  for (const p of ['format', 'v', 'unit.m', 'cameras[1].id', 'cameras[0].rotation', 'cameras[0].perspective.yfov', 'lights[0].dim', 'lights[0].spot', 'lights[0].intensity', 'output.width', 'output.format', 'environment.kind', 'activeCamera']) {
    assert.ok(paths.includes(p), `${p} hatası bekleniyordu: ${paths.join(', ')}`);
  }
  assert.ok(r.errors.every((e) => typeof e.msg === 'string' && e.msg.length > 0));
  assert.equal(validateScene(null).ok, false);
  // normalleştirme bozuk sahneyi geçerli kılar
  assert.equal(validateScene(normalizeScene({ ...bad, format: 'vcrender', v: 1 })).ok, true);
});

test('v0 → v1 göçü', () => {
  const v0 = {
    version: 0, units: 'in',
    camera: { eye: [0, -100, 50], target: [0, 0, 50], fovDeg: 40, ev: 9.5 },
    lights: [
      { pos: [10, 20, 100], cd: 800, dimPct: 50, group: 'C:TP1/3', uid: 'U1' },
      { pos: [0, 0, 100], dir: [0, 0, -1], cd: 1200, angleDeg: 60 },
      { bozuk: true },
    ],
    size: [800, 600], samples: 64,
  };
  assert.equal(detectVersion(v0), 0);
  const m = migrate(v0);
  assert.equal(detectVersion(m), 1);
  const { scene: S, errors } = parseScene(v0);
  assert.deepEqual(errors, []);
  assert.deepEqual(validateScene(S), { ok: true, errors: [] });
  assert.deepEqual(S.unit, { name: 'in', m: 0.0254 });
  assert.equal(S.cameras.length, 1); assert.equal(S.activeCamera, 'cam1');
  assert.deepEqual(S.cameras[0].exposure.mode, 'ev'); assert.equal(S.cameras[0].exposure.ev100, 9.5);
  const back = viewFromCamera(S.cameras[0], { unitM: S.unit.m, origin: S.origin });
  closeV(back.position, [0, -100, 50]); closeV(back.target, [0, 0, 50]); close(back.fovDeg, 40);
  close(back.aspect, 800 / 600);
  assert.equal(S.lights.length, 2);
  const [a, b] = S.lights;
  assert.equal(a.type, 'point'); assert.equal(a.intensity, 800); assert.equal(a.dim, 0.5); assert.equal(a.group, 'C:TP1/3'); assert.equal(a.ref, 'U1');
  closeV(a.translation, [10 * 0.0254, 100 * 0.0254, -20 * 0.0254], 1e-12);
  assert.equal(b.type, 'spot'); closeV(b.direction, [0, -1, 0], 1e-12); close(b.spot.outerConeAngle, Math.PI / 6, 1e-12);
  assert.deepEqual([S.output.width, S.output.height, S.output.samples], [800, 600, 64]);
  // tanınmayan girdi
  assert.equal(migrate({ format: 'baska' }), null);
  assert.equal(parseScene({ format: 'baska' }).errors.length, 1);
  assert.deepEqual(normalizeScene('çöp').cameras, []);
});

test('serileştirme kararlı: serialize ∘ normalize sabit noktadır, malzeme / ek alanları korunur', () => {
  const S = emptyScene('m');
  for (const v of VIEWS) addCameraFromView(S, v);
  S.lights.push({ id: 'a', type: 'directional', color: [1, 0.9, 0.8], intensity: 100000, direction: [0.3, -1, 0.2] });
  S.materials = { assign: [{ layer: 'E-AYD*', mat: 'beyaz-boya' }] };
  S.extras = { not: 'deneme', f: () => 1 };
  const a = JSON.stringify(serializeScene(S));
  const b = JSON.stringify(serializeScene(JSON.parse(a)));
  assert.equal(a, b);
  const o = JSON.parse(a);
  assert.deepEqual(o.materials, S.materials);
  assert.deepEqual(o.extras, { not: 'deneme' });
  close(Math.hypot(...o.lights[0].direction), 1, 1e-12);
});

// ------------------------------------------------------------------ ışık sahnesi

test('ışık sahnesinde %50 kısma şiddete yansır', () => {
  const S = emptyScene('mm');
  S.lights = [
    { id: 'a', type: 'point', color: [1, 1, 1], intensity: 1000, dim: 1, translation: [0, 3, 0], group: 'G1' },
    { id: 'b', type: 'point', color: [1, 1, 1], intensity: 1000, dim: 1, translation: [1, 3, 0], group: 'G2' },
    { id: 'c', type: 'point', color: [1, 1, 1], intensity: 400, dim: 0.5, translation: [2, 3, 0], group: null },
  ];
  const ls = newScene('Yarım', 1, { G1: 0.5, G2: 0 });
  const L = effectiveLights(normalizeScene(S), ls);
  close(L[0].effective, 500, 1e-12); assert.equal(L[0].level, 0.5); assert.equal(L[0].on, true);
  close(L[1].effective, 0, 1e-12); assert.equal(L[1].on, false);
  close(L[2].effective, 200, 1e-12, 'grupsuz ışık: yalnız kendi kısması');
  // sahne yoksa tam güç (yalnız ışığın kendi dim'i)
  const F = effectiveLights(normalizeScene(S), null);
  assert.deepEqual(F.map((x) => x.effective), [1000, 1000, 200]);
  // tanımsız grup sahne varsayılanını alır
  const L2 = effectiveLights(normalizeScene(S), newScene('Gece', 0.5, {}));
  assert.deepEqual(L2.map((x) => x.effective), [500, 500, 200]);
});

// ------------------------------------------------------------------ pozlama

test('EV100: ISO 12232 / ISO 2720 bağıntıları', () => {
  close(ev100FromSettings({ aperture: 1, shutter: 1, iso: 100 }), 0, 1e-12);
  close(ev100FromSettings({ aperture: 16, shutter: 1 / 100, iso: 100 }), Math.log2(25600), 1e-12); // "güneşli 16" ≈ 14,6
  close(ev100FromSettings({ aperture: 16, shutter: 1 / 100, iso: 200 }), Math.log2(25600) - 1, 1e-12);
  assert.ok(Number.isNaN(ev100FromSettings({ aperture: 0 })));
  close(ev100FromLuminance(12.5), 6.643856189774724, 1e-12); // log2(100)
  close(ev100FromLuminance(0.125), 0, 1e-12);
  close(exposureScale(0), 1 / 1.2, 1e-12);
  close(exposureScale(1), 1 / 2.4, 1e-12);
  const r = resolveExposure({ mode: 'manual', aperture: 8, shutter: 1 / 60, iso: 400, compensation: 1 });
  close(r.ev100, Math.log2(64 * 60) - 2 - 1, 1e-12);
  assert.equal(resolveExposure({ mode: 'auto' }).ev100, 0);
  close(resolveExposure({ mode: 'auto' }, { avgLuminance: 0.125 }).ev100, 0, 1e-12);
  close(resolveExposure({ mode: 'ev', ev100: 7 }).scale, 1 / (1.2 * 128), 1e-12);
});

// ------------------------------------------------------------------ eklenti ve .vcad

test('eklenti: komutlar kayıtlı, .vcad kaydet / aç sonrası JSON eşit, ışık sahnesi bağı', () => {
  assert.equal(registry.commands.RSAHNE, 'renderscene');
  assert.equal(registry.commands.RENDERSCENE, 'renderscene');
  assert.equal(registry.commands.RKAMERA, 'rendercam');
  assert.equal(registry.commands.RENDERCAM, 'rendercam');
  assert.ok(registry.actions.renderscene && registry.actions.rendercam);

  const doc = new CadDocument();
  doc.units = 4;
  setHost({ get doc() { return doc; }, get modelDoc() { return doc; }, toast() {} });
  // boş sahne .vcad'e yazılmaz
  assert.equal(doc.toNative().docExt.renderscene, undefined);

  for (const v of VIEWS) addCameraFromState(doc, v);
  const S = sceneOf(doc);
  S.cameras[1].exposure = { mode: 'manual', ev100: 0, aperture: 5.6, shutter: 1 / 30, iso: 800, compensation: -0.5 };
  S.lights.push({ id: 'l1', name: 'A1', type: 'point', color: [1, 1, 1], intensity: 900, dim: 1, translation: [0, 2.8, 0], direction: [0, -1, 0], group: 'G1', ref: null });
  // SAHNE durumu: çalışma + %50 sahnesi
  const ls = lightScenesOf(doc);
  const sc = newScene('Toplantı', 1, { G1: 0.5 });
  ls.studies.push({ id: 'st1', name: 'Ofis', scenes: [sc], groups: [] });
  S.lightScene = { studyId: 'st1', sceneId: sc.id };
  close(sceneLights(doc)[0].effective, 450, 1e-12);

  const nat = JSON.parse(JSON.stringify(doc.toNative()));
  const saved = nat.docExt.renderscene;
  assert.equal(saved.format, 'vcrender'); assert.equal(saved.v, 1); assert.equal(saved.cameras.length, VIEWS.length);
  const d2 = new CadDocument();
  d2.loadNative(nat, 'kopya.vcad');
  assert.deepEqual(loadIssues(d2), []);
  const nat2 = JSON.parse(JSON.stringify(d2.toNative()));
  assert.equal(JSON.stringify(nat2.docExt.renderscene), JSON.stringify(saved));
  // kameralar yeniden açıldıktan sonra da aynı görünümü verir
  VIEWS.forEach((v, i) => sameView(cameraViewState(d2, sceneOf(d2).cameras[i].id), v, `vcad kamera ${i}`));
  // v0 verisi de açılır
  const d3 = new CadDocument();
  d3.loadNative({ ...nat, docExt: { renderscene: { version: 0, units: 'mm', camera: { eye: [0, -10, 0], target: [0, 0, 0] } } } }, 'eski.vcad');
  assert.equal(sceneOf(d3).cameras.length, 1);
  // yalnız ortam / çıktı ayarı değişmiş sahne de kaydedilir ve yeniden açılınca korunur
  const d4 = new CadDocument();
  d4.units = 4;
  assert.equal(hasContent(sceneOf(d4)), false);
  assert.equal(d4.toNative().docExt.renderscene, undefined);
  Object.assign(sceneOf(d4).output, { width: 3840, height: 2160, format: 'exr' });
  sceneOf(d4).environment.kind = 'sky';
  assert.equal(hasContent(sceneOf(d4)), true);
  const nat4 = JSON.parse(JSON.stringify(d4.toNative()));
  const d5 = new CadDocument();
  d5.loadNative(nat4, 'cikti.vcad');
  assert.deepEqual({ w: sceneOf(d5).output.width, h: sceneOf(d5).output.height, f: sceneOf(d5).output.format, e: sceneOf(d5).environment.kind }, { w: 3840, h: 2160, f: 'exr', e: 'sky' });
  // yalnız çıktı boyutu
  const d6 = new CadDocument();
  sceneOf(d6).output.width = 1280;
  const d7 = new CadDocument();
  d7.loadNative(JSON.parse(JSON.stringify(d6.toNative())), 'boyut.vcad');
  assert.equal(sceneOf(d7).output.width, 1280);
  // kamera silme
  assert.equal(removeCamera(S, S.activeCamera), true);
  assert.equal(S.activeCamera, S.cameras[0].id);
});
