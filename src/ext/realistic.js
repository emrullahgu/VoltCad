// "Gerçekçi" 3B görsel stil (WebGL raster): PBR malzemeler (render malzemeleri MALZEME), render sahnesi ışıkları (RSAHNE,
// fotometrik ışıklar; en yakın N), güneş, ortam aydınlatması (RoomEnvironment + PMREM), ortam kapatması (GTAO), gölge.
// Saf mantık ve three kurulumu: src/render/raster-setup.js. Belge: docs/features/realistic.md
//   GERCEKCI, GERÇEKÇİ, VSREALISTIC, REALISTIC          3B görünümü açar ve gerçekçi stili açar / kapatır
//   GERCEKCIAYAR, GERÇEKÇİAYAR, REALISTICOPTS            seçenekler ve güneş konumu diyaloğu
// view3d.js'e dokunulmaz: yalnız ext-api registerView3DAddon üzerinden çalışır. Görüntüleyicinin render() yöntemi örnek
// düzeyinde sarılır; stil gerçekçi değilse özgün yöntem aynen çağrılır. Ağ erişimi yoktur.
// Görselleştirmedir; fotometrik hesap değildir.
import { registerCommand, registerAction, registerMenuItem, registerView3DAddon, getHost } from '../ext-api.js';
import {
  STYLE_KEY, DEFAULT_OPTIONS, MAX_LIGHTS_LIMIT, normalizeOptions, sunFromScene, lightsToView, selectLights, lightSignature,
  exposureFor, backgroundLinear, makeKeyedColorOf, enterStyle, exitStyle, captureRenderState, restoreRenderState,
  buildRealisticGroup, disposeGroup, buildLightGroup,
} from '../render/raster-setup.js';
import { getMaterial } from '../render/materials.js';
import { sunPosition } from '../pv/sun.js';
import { sceneOf, sceneLights } from './renderscene.js';
import { materialsStateOf, materialForEntity } from './materials.js';
import { displayColor } from '../colors.js';
import { VISUAL_STYLES } from '../model3d.js';
import { t } from '../i18n.js';

const H_ = () => getHost();
const EDGE_DARK = 0x101418;

// ---------------------------------------------------------------- tercihler (kullanıcı başına, tarayıcıda)
const PREF_KEY = 'voltcad.realistic';
let prefs = (() => {
  try { return normalizeOptions(JSON.parse(globalThis.localStorage?.getItem(PREF_KEY) || 'null') || {}); } catch { return normalizeOptions({}); }
})();
function savePrefs(p) {
  prefs = normalizeOptions(p);
  try { globalThis.localStorage?.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* özel kip: yok say */ }
  for (const a of addons) a.reset();
}
export const realisticOptions = () => ({ ...prefs });

// ---------------------------------------------------------------- three modülleri (ilk kullanımda)
let modsP = null;
function loadMods() {
  modsP ||= Promise.all([
    import('three'),
    import('three/examples/jsm/environments/RoomEnvironment.js'),
    import('three/examples/jsm/postprocessing/EffectComposer.js'),
    import('three/examples/jsm/postprocessing/RenderPass.js'),
    import('three/examples/jsm/postprocessing/GTAOPass.js'),
    import('three/examples/jsm/postprocessing/OutputPass.js'),
  ]).then(([THREE, re, ec, rp, gt, op]) => ({ THREE, RoomEnvironment: re.RoomEnvironment, EffectComposer: ec.EffectComposer, RenderPass: rp.RenderPass, GTAOPass: gt.GTAOPass, OutputPass: op.OutputPass }));
  return modsP;
}

// ---------------------------------------------------------------- görüntüleyici eklentisi
const addons = new Set();

registerView3DAddon((v) => {
  const proto = Object.getPrototypeOf(v).render; // Viewer3D.prototype.render (özgün)
  const R = {
    mods: null, active: false, saved: null, rstate: null, group: null, builtFor: null, matState: null, lights: null, lightSig: '',
    env: null, pmrem: null, composer: null, gtao: null, compSig: '', noComposer: false, lastDropped: 0, info: null, failed: false,
  };
  const box = () => (v.box && !v.box.isEmpty?.() ? v.box : null);
  const diag = () => { const b = box(); return b ? Math.hypot(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z) || 100 : 100; };

  function disposeComposer() {
    try { R.gtao?.dispose?.(); R.composer?.dispose?.(); } catch { /* yok say */ }
    R.composer = null; R.gtao = null; R.compSig = '';
  }
  function dropLights() { if (R.lights) { R.lights.removeFromParent(); R.lights = null; } R.lightSig = ''; }
  function dropGroup() { disposeGroup(R.group); R.group = null; R.builtFor = null; R.matState = null; }

  /** Malzeme anahtarlı geometri (collect3D yeniden çalışır; yalnız model ya da malzeme değişince) */
  async function geometryFaces(doc) {
    const { collect3D } = await import('../view3d.js');
    const dark = !!v.r2?.darkBg;
    const hex = (p) => displayColor(p.color || doc.layers?.get?.(p.layer)?.color || '#ffffff', dark);
    const colorOf = makeKeyedColorOf(doc, (ent, ctx) => materialForEntity(doc, ent, ctx), hex);
    return collect3D(doc, colorOf).faces;
  }
  let building = null;
  function rebuildGroup() {
    const doc = v.doc;
    if (!doc || building) return;
    const forMeshes = v.meshes, st = materialsStateOf(doc);
    building = geometryFaces(doc).then((faces) => {
      building = null;
      if (!R.active || v.meshes !== forMeshes) return; // bu arada stil kapandı ya da model yeniden kuruldu
      dropGroup();
      for (const m of v.meshes || []) m.visible = false;
      R.group = buildRealisticGroup(R.mods.THREE, faces, (id) => getMaterial(st, id), { shadows: prefs.shadows });
      v.scene.add(R.group);
      R.builtFor = forMeshes; R.matState = st;
      v.render();
    }).catch((err) => { building = null; console.error(err); fail(err); });
  }

  function enter() {
    const { THREE, RoomEnvironment } = R.mods;
    R.rstate = captureRenderState(v.gl, v.scene);
    R.saved = enterStyle(v, { edges: prefs.edges });
    // gerçekçi grup kurulana kadar Lambert yüzeyler gerçekçi ışıkla görünür kalır (boş ekran olmasın); kurulunca gizlenir
    for (const m of v.meshes || []) m.visible = true;
    for (const l of v.edgeLines || []) l.material?.color?.set?.(EDGE_DARK);
    if (!R.env) {
      R.pmrem = new THREE.PMREMGenerator(v.gl);
      R.env = R.pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    }
    v.scene.environment = R.env;
    v.gl.toneMapping = THREE.NeutralToneMapping ?? THREE.ACESFilmicToneMapping;
    v.gl.toneMappingExposure = 1;
    v.gl.shadowMap.enabled = !!prefs.shadows;
    R.active = true;
  }
  function exit() {
    building = null;
    dropGroup(); dropLights(); disposeComposer();
    exitStyle(v, R.saved, v.style);
    restoreRenderState(v.gl, v.scene, R.rstate);
    R.saved = null; R.rstate = null; R.active = false; R.info = null;
  }
  function fail(err) {
    if (R.failed) return;
    R.failed = true;
    H_()?.toast?.(t('Gerçekçi stil açılamadı: {err}', { err: err?.message || String(err) }), true);
    try { if (R.active) exit(); } catch { /* yok say */ }
    v.setStyle('shadedEdges');
  }

  /** Işıklar, güneş, pozlama, arka plan (her çizimde; three ışıkları yalnız imza değişince kurulur) */
  function syncScene() {
    const { THREE } = R.mods;
    const doc = v.doc;
    if (v.meshes !== R.builtFor) {
      // model yeniden kuruldu (build → setStyle yüzeyleri gösterdi): gerçekçi grup yeniden kurulur, kurulunca yüzeyler gizlenir
      for (const l of v.edgeLines || []) { l.visible = !!prefs.edges; l.material?.color?.set?.(EDGE_DARK); }
      rebuildGroup();
    } else if (doc && materialsStateOf(doc) !== R.matState) rebuildGroup();
    const S = doc ? sceneOf(doc) : null;
    const tg = v.controls?.target ? [v.controls.target.x, v.controls.target.y, v.controls.target.z] : [0, 0, 0];
    const unitM = S?.unit?.m || 0.001;
    const all = S ? lightsToView(sceneLights(doc), { unitM, origin: S.origin }) : [];
    const sel = selectLights(all, tg, prefs.maxLights);
    const sun = S ? sunFromScene(S, { northDeg: prefs.northDeg }) : { on: false };
    const cam = S?.cameras?.find((c) => c.id === S.activeCamera) || null;
    const ex = exposureFor({ lights: sel.selected, sun, camera: cam, target: tg, unitM, envStrength: prefs.envStrength });
    const b = box();
    const sig = [lightSignature(sel.selected), sun.on ? sun.dir.map((x) => x.toFixed(6)).join() : '-', ex.mode, ex.gain.toPrecision(6), prefs.shadows, b ? [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z].join() : ''].join('|');
    if (sig !== R.lightSig) {
      dropLights();
      R.lights = buildLightGroup(THREE, sel.selected, { sun, studio: ex.mode === 'studio', box: b, shadows: prefs.shadows, gain: ex.gain });
      v.scene.add(R.lights);
      R.lightSig = sig;
    }
    v.scene.environmentIntensity = ex.envIntensity;
    const bg = backgroundLinear(S?.environment, ex);
    v.scene.background = bg ? new THREE.Color().setRGB(bg[0], bg[1], bg[2], THREE.LinearSRGBColorSpace) : R.rstate?.background ?? null;
    if (sel.dropped > 0 && sel.dropped !== R.lastDropped) H_()?.toast?.(t('Gerçekçi stil: {n} ışıktan kamera hedefine en yakın {k} tanesi çiziliyor', { n: sel.total, k: sel.selected.length }));
    R.lastDropped = sel.dropped;
    R.info = { mode: ex.mode, ev100: ex.ev100, lights: sel.selected.length, total: sel.total, sun: sun.on, E: ex.E };
  }

  /** Ortam kapatması için birleştirici (boyut / kamera / kırpma düzlemleri değişince yeniden kurulur) */
  function ensureComposer() {
    if (!prefs.ao || R.noComposer) return null;
    const { THREE, EffectComposer, RenderPass, GTAOPass, OutputPass } = R.mods;
    const sz = v.gl.getSize(new THREE.Vector2());
    const pr = v.gl.getPixelRatio();
    const c = v.camera;
    const sig = [sz.x, sz.y, pr, c.uuid, c.near, c.far].join('|');
    if (sig === R.compSig && R.composer) return R.composer;
    disposeComposer();
    try {
      const comp = new EffectComposer(v.gl);
      comp.setPixelRatio(pr);
      comp.setSize(sz.x, sz.y);
      comp.addPass(new RenderPass(v.scene, c));
      const g = new GTAOPass(v.scene, c, Math.max(1, Math.round(sz.x * pr)), Math.max(1, Math.round(sz.y * pr)));
      const r = diag() * 0.02;
      g.updateGtaoMaterial({ radius: r, thickness: r, distanceExponent: 1, scale: 1 });
      g.blendIntensity = 1;
      comp.addPass(g);
      comp.addPass(new OutputPass());
      R.composer = comp; R.gtao = g; R.compSig = sig;
      return comp;
    } catch (err) {
      console.warn('Gerçekçi stil: ortam kapatması kullanılamıyor', err);
      R.noComposer = true; disposeComposer();
      H_()?.toast?.(t('Gerçekçi stil: ortam kapatması bu grafik sürücüsünde kullanılamıyor; onsuz çiziliyor'), true);
      return null;
    }
  }

  v.render = function render() {
    if (v.style !== STYLE_KEY || R.failed) {
      if (R.active) exit();
      if (v.style !== STYLE_KEY) R.failed = false;
      return proto.call(v);
    }
    if (!R.mods) { // three modülleri yüklenene kadar Lambert ile çizilir
      loadMods().then((m) => { R.mods = m; v.render(); }).catch(fail);
      return proto.call(v);
    }
    try {
      if (!R.active) enter();
      syncScene();
      const comp = ensureComposer();
      if (comp) comp.render(); else v.gl.render(v.scene, v.camera);
    } catch (err) { console.error(err); fail(err); return proto.call(v); }
    v.tools?.afterRender?.();
    v._addon?.('afterRender');
  };

  const api = {
    /** seçenekler değişti: stil açıksa baştan kur */
    reset() { if (R.active) { exit(); v.render(); } },
    get info() { return R.info; },
    get active() { return R.active; },
    dispose() {
      addons.delete(api);
      try { if (R.active) exit(); R.env?.dispose?.(); R.pmrem?.dispose?.(); } catch { /* yok say */ }
      R.env = null; R.pmrem = null;
    },
  };
  addons.add(api);
  v.realistic = api; // test / betik erişimi
  return api;
});

// ---------------------------------------------------------------- komutlar
async function viewer() {
  const H = H_();
  if (!H?.app?.in3D) await H?.app?.toggle3D?.(true);
  const { Viewer3D } = await import('../view3d.js');
  return Viewer3D.active || null;
}

/** Gerçekçi stili açar / kapatır (kapatınca önceki stile döner) */
let prevStyle = 'shadedEdges';
async function toggleRealistic() {
  const v = await viewer();
  if (!v) { H_()?.toast?.(t('3B görünüm açılamadı'), true); return; }
  if (v.style === STYLE_KEY) {
    const back = VISUAL_STYLES[prevStyle] && prevStyle !== STYLE_KEY ? prevStyle : 'shadedEdges';
    v.setStyle(back);
    H_()?.app?.message?.(t('3B görsel stil: {style}', { style: VISUAL_STYLES[back] }));
    return;
  }
  prevStyle = v.style;
  v.setStyle(STYLE_KEY);
  H_()?.app?.message?.(t('3B görsel stil: {style}', { style: VISUAL_STYLES[STYLE_KEY] }));
}

/** Güneş ayarını render sahnesine yazar (tek geri alma adımı) */
export function commitSun(doc, sun) {
  const S = sceneOf(doc);
  const before = structuredClone(S.environment.sun);
  const after = { on: !!sun.on, azimuthDeg: ((+sun.azimuthDeg % 360) + 360) % 360, elevationDeg: Math.max(-90, Math.min(90, +sun.elevationDeg)) };
  if (!Number.isFinite(after.azimuthDeg) || !Number.isFinite(after.elevationDeg)) return false;
  if (JSON.stringify(before) === JSON.stringify(after)) return false;
  S.environment.sun = after;
  const ed = H_()?.editor;
  const target = ed?.doc && typeof ed.doc.commit === 'function' ? ed.doc : (typeof doc.commit === 'function' ? doc : null);
  if (target) target.commit(t('Render güneşi'), [], { undo: () => { S.environment.sun = before; redraw(); }, redo: () => { S.environment.sun = after; redraw(); } });
  doc.dirty = true;
  return true;
}
function redraw() { for (const a of addons) if (a.active) a.reset(); }

async function optionsDialog() {
  const H = H_();
  if (!H) return;
  const { h } = H;
  const doc = H.modelDoc || H.doc || null;
  const S = doc ? sceneOf(doc) : null;
  await H.openDlg((f, resolve, close) => {
    const chk = (on) => h('input', { type: 'checkbox', checked: on, style: 'width:auto' });
    const aoC = chk(prefs.ao), shC = chk(prefs.shadows), edC = chk(prefs.edges);
    const nIn = h('input', { type: 'number', min: '0', max: String(MAX_LIGHTS_LIMIT), step: '1', value: String(prefs.maxLights) });
    const envIn = h('input', { type: 'number', min: '0', max: '10', step: '0.1', value: String(prefs.envStrength) });
    const northIn = h('input', { type: 'number', step: '0.1', value: String(prefs.northDeg) });
    const sun = S?.environment?.sun || { on: false, azimuthDeg: 180, elevationDeg: 45 };
    const sunC = chk(!!sun.on);
    const azIn = h('input', { type: 'number', step: '0.1', value: String(+(+sun.azimuthDeg).toFixed(2)) });
    const elIn = h('input', { type: 'number', step: '0.1', min: '-90', max: '90', value: String(+(+sun.elevationDeg).toFixed(2)) });
    const now = new Date();
    const latIn = h('input', { type: 'number', step: 'any', value: '41.01' });
    const lonIn = h('input', { type: 'number', step: 'any', value: '28.98' });
    const dateIn = h('input', { type: 'date', value: now.toISOString().slice(0, 10) });
    const timeIn = h('input', { type: 'time', value: '12:00' });
    const tzIn = h('input', { type: 'number', step: '0.5', value: '3' });
    const info = h('p', { class: 'muted' });
    const calc = () => {
      const [y, mo, d] = String(dateIn.value || '').split('-').map(Number);
      const [hh, mm] = String(timeIn.value || '12:00').split(':').map(Number);
      try {
        const p = sunPosition({ year: y, month: mo, day: d, hour: hh, minute: mm, tz: +tzIn.value || 0 }, +latIn.value, +lonIn.value);
        azIn.value = String(+p.azimuth.toFixed(2)); elIn.value = String(+p.elevation.toFixed(2));
        info.textContent = p.elevation > 0 ? t('Güneş: azimut {az}°, yükseklik {el}° (Meeus, kırılma düzeltmeli)', { az: p.azimuth.toFixed(1), el: p.elevation.toFixed(1) }) : t('Güneş ufkun altında: gerçekçi stilde güneş ışığı yok');
      } catch (err) { info.textContent = err.message; }
    };
    const ok = () => {
      savePrefs({ maxLights: +nIn.value, ao: aoC.checked, shadows: shC.checked, edges: edC.checked, envStrength: +envIn.value, northDeg: +northIn.value });
      if (doc && S) commitSun(doc, { on: sunC.checked, azimuthDeg: +azIn.value, elevationDeg: +elIn.value });
      redraw();
      resolve(true); close();
    };
    f.append(
      h('h2', {}, t('Gerçekçi görsel stil (GERCEKCIAYAR)')),
      h('p', { class: 'muted' }, t('Görselleştirme — fotometrik hesap değildir. Malzemeler MALZEME, ışıklar ve pozlama RSAHNE ayarlarından gelir.')),
      h('div', { class: 'row' }, h('label', {}, t('En çok ışık (kamera hedefine en yakın)'), nIn), h('label', {}, t('Ortam aydınlatması gücü'), envIn)),
      h('div', { class: 'row' }, h('label', {}, aoC, ' ', t('Ortam kapatması (GTAO)')), h('label', {}, shC, ' ', t('Gölgeler')), h('label', {}, edC, ' ', t('Kenar çizgileri'))),
      h('h3', {}, t('Güneş')),
      h('div', { class: 'row' }, h('label', {}, sunC, ' ', t('Güneş açık')), h('label', {}, t('Azimut [°] (kuzeyden saat yönünde)'), azIn), h('label', {}, t('Yükseklik [°]'), elIn)),
      h('div', { class: 'row' }, h('label', {}, t('Kuzeyin çizim açısı [°]'), northIn)),
      h('p', { class: 'muted' }, t('+X ekseninden saat yönünün tersine; çizimde kuzey yukarıysa 90')),
      h('div', { class: 'row' }, h('label', {}, t('Enlem [°]'), latIn), h('label', {}, t('Boylam [°] (doğu +)'), lonIn), h('label', {}, t('Saat dilimi (UTC+)'), tzIn)),
      h('div', { class: 'row' }, h('label', {}, t('Tarih'), dateIn), h('label', {}, t('Saat'), timeIn), h('button', { class: 'btn', type: 'button', onclick: calc }, t('Güneş konumunu hesapla'))),
      info,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn', type: 'button', onclick: () => { savePrefs({ ...DEFAULT_OPTIONS }); resolve(true); close(); } }, t('Varsayılanlar')),
        h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Tamam'))));
  });
}

registerCommand(['GERCEKCI', 'GERÇEKÇİ', 'GERCEKCİ', 'VSREALISTIC', 'REALISTIC'], 'realisticstyle');
registerCommand(['GERCEKCIAYAR', 'GERÇEKÇİAYAR', 'REALISTICOPTS', 'REALISTICOPTIONS'], 'realisticopts');
registerAction('realisticstyle', () => { toggleRealistic().catch((err) => { console.error(err); H_()?.toast?.(t('GERCEKCI başarısız: {err}', { err: err.message }), true); }); });
registerAction('realisticopts', () => { optionsDialog().catch((err) => { console.error(err); H_()?.toast?.(t('GERCEKCIAYAR başarısız: {err}', { err: err.message }), true); }); });
registerMenuItem({ label: t('3B: Gerçekçi görsel stil aç / kapat (GERCEKCI)'), kbd: 'GERCEKCI', run: () => getHost().editor.run('realisticstyle') });
registerMenuItem({ label: t('3B: Gerçekçi stil seçenekleri ve güneş (GERCEKCIAYAR)…'), kbd: 'GERCEKCIAYAR', run: () => getHost().editor.run('realisticopts') });
