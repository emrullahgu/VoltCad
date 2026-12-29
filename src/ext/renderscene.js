// Render sahnesi (vcrender/1): kameralar, pozlama, ışık sahnesi bağı, ortam ve çıktı ayarları. Saf mantık: src/render/scene.js,
// src/render/camera.js. Belge: docs/features/renderscene.md
//   RSAHNE, RENDER, RENDERSAHNE, RENDERSAHNESI, RENDERSCENE        render sahnesi diyaloğu
//   RKAMERA, RENDERKAMERA, RENDERCAM, RENDERCAMERA          geçerli 3B görünümü yeni render kamerası olarak ekler
// Kalıcılık: .vcad docExt.renderscene (registerNativeHook). Render görselleştirmedir; fotometrik hesap değildir.
// Ağ erişimi yoktur: sahne yalnız yerel belgeye yazılır.
import { registerCommand, registerAction, registerMenuItem, registerNativeHook, registerInit, getHost, onActiveDoc } from '../ext-api.js';
import {
  emptyScene, parseScene, serializeScene, normalizeScene, validateScene, addCameraFromView, removeCamera, effectiveLights,
  unitFromInsunits, unitSpec, setSceneUnit, EXPOSURE_MODES, ENV_KINDS, OUT_FORMATS, LIMITS,
} from '../render/scene.js';
import { viewFromCamera, captureViewState, applyViewState, resolveExposure } from '../render/camera.js';
import { stateOf as lightScenesOf } from './scenes.js';
import { t } from '../i18n.js';

const KEY = 'renderscene';

// ---------------- durum (belge kapsamlı) ----------------
const states = new WeakMap();
/** Belgenin render sahnesi (yoksa çizim birimiyle boş sahne kurulur) */
export function sceneOf(doc) {
  if (!doc || typeof doc !== 'object') return emptyScene();
  let s = states.get(doc);
  if (!s) { s = { scene: emptyScene(unitFromInsunits(doc.units)), fresh: false, issues: [] }; states.set(doc, s); }
  return s.scene;
}
/** Anahtar sırasından bağımsız derin eşitlik (düz JSON verisi) */
function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && same(a[k], b[k]));
}
/**
 * Sahnede kaydedilecek içerik var mı (boş sahne .vcad'e yazılmaz). Ortam ya da çıktı ayarları varsayılandan farklıysa
 * kamera / ışık olmasa da sahne kaydedilir.
 */
export function hasContent(S) {
  if (!S) return false;
  if (S.cameras?.length || S.lights?.length || S.lightScene || Object.keys(S.materials || {}).length || Object.keys(S.extras || {}).length) return true;
  const E = emptyScene();
  return !same(S.environment, E.environment) || !same(S.output, E.output);
}
/** Sayı alanını okur; boş ya da sayı olmayan değerde öncekini korur */
const numIn = (i, d) => (i.value !== '' && Number.isFinite(+i.value) ? +i.value : d);
/** Yükleme sırasında bulunan şema sorunları */
export const loadIssues = (doc) => states.get(doc)?.issues || [];

registerNativeHook({
  key: KEY,
  save: (doc) => { const s = states.get(doc); return s && hasContent(s.scene) ? serializeScene(s.scene) : undefined; },
  load: (doc, data) => {
    if (data === undefined) { states.delete(doc); return; }
    const { scene, errors } = parseScene(data, { unit: unitFromInsunits(doc?.units) });
    states.set(doc, { scene, fresh: true, issues: errors });
  },
});

registerInit((H) => {
  const m = H?.modelDoc;
  if (!m || typeof m.on !== 'function') return;
  onActiveDoc((k, info, m) => {
    if (k !== 'load' || info?.switch) return;
    const s = states.get(m);
    // .vcad kancası bu yüklemede sahne kurmadıysa (DXF / DWG / boş) önceki çizimin sahnesi temizlenir
    if (!s?.fresh) states.delete(m);
    else s.fresh = false;
  }, H);
});

const H_ = () => getHost();
const mdoc = (H = H_()) => H?.modelDoc || H?.doc || null;
const touch = (doc) => { if (doc) doc.dirty = true; };

/** Çizim birimi sahneninkinden farklıysa sahneyi uyarlar (metre uzunlukları ölçeklenir; kameralar geometriye göre yerinde kalır) */
export function syncUnit(doc) {
  const S = sceneOf(doc);
  const u = unitFromInsunits(doc?.units);
  if (S.unit.name !== u) setSceneUnit(S, u);
  return S;
}

/** Işık sahnesi bağını SAHNE durumundan çözer: {study, scene} | null */
export function resolveLightScene(doc, ref) {
  if (!ref) return null;
  const st = lightScenesOf(doc);
  const study = st.studies.find((s) => s.id === ref.studyId);
  const scene = study?.scenes?.find((s) => s.id === ref.sceneId);
  return study && scene ? { study, scene } : null;
}

/** Etkin ışıklar (bağlı ışık sahnesinin karartma düzeyleriyle) */
export function sceneLights(doc) {
  const S = sceneOf(doc);
  return effectiveLights(S, resolveLightScene(doc, S.lightScene)?.scene || null);
}

/** Etkin 3B görüntüleyici (gerekirse 3B görünümü açar) */
async function viewer(H = H_(), open = true) {
  if (open && !H?.app?.in3D) await H?.app?.toggle3D?.(true);
  const { Viewer3D } = await import('../view3d.js');
  return Viewer3D.active || null;
}

/** Görüntüleyici durumundan kamera ekler; eklenen kamerayı döndürür */
export function addCameraFromState(doc, viewState, name = '') {
  const S = syncUnit(doc);
  const cam = addCameraFromView(S, viewState, { name });
  touch(doc);
  return cam;
}

/** Kamerayı görüntüleyici durumuna çevirir */
export function cameraViewState(doc, camId) {
  const S = sceneOf(doc);
  const cam = S.cameras.find((c) => c.id === camId);
  return cam ? viewFromCamera(cam, { unitM: S.unit.m, origin: S.origin }) : null;
}

async function captureCamera() {
  const H = H_();
  const doc = mdoc(H);
  const v = await viewer(H);
  if (!v || !doc) { H?.toast?.(t('3B görünüm açılamadı'), true); return null; }
  try {
    const cam = addCameraFromState(doc, captureViewState(v));
    H.toast?.(t('Render kamerası eklendi: {name}', { name: cam.name }));
    return cam;
  } catch (err) { H.toast?.(t('Kamera eklenemedi: {err}', { err: err.message }), true); return null; }
}

async function applyCamera(camId) {
  const H = H_();
  const s = cameraViewState(mdoc(H), camId);
  if (!s) return false;
  const v = await viewer(H);
  if (!v) return false;
  applyViewState(v, s);
  return true;
}

// ---------------- diyalog ----------------
const fmt = (v, d = 3) => String(+(+v).toFixed(d));

export async function sceneDialog() {
  const H = H_();
  const doc = mdoc(H);
  if (!H || !doc) return;
  const { h } = H;
  const S = syncUnit(doc);
  await H.openDlg((f, resolve, close) => {
    const camSel = h('select', { title: t('Render kamerası') });
    const nameIn = h('input', { type: 'text', maxlength: String(LIMITS.name) });
    const expSel = h('select', {}, ...EXPOSURE_MODES.map((k) => h('option', { value: k }, { auto: t('Otomatik (ortalama parlaklık)'), ev: t('EV100 değeri'), manual: t('Elle: diyafram / enstantane / ISO') }[k])));
    const evIn = h('input', { type: 'number', step: '0.1' });
    const apIn = h('input', { type: 'number', step: '0.1', min: '0.5' });
    const shIn = h('input', { type: 'number', step: 'any', min: '0' });
    const isoIn = h('input', { type: 'number', step: '1', min: '1' });
    const compIn = h('input', { type: 'number', step: '0.1' });
    const evInfo = h('span', { class: 'muted' });
    const lsSel = h('select', {});
    const envSel = h('select', {}, ...ENV_KINDS.map((k) => h('option', { value: k, selected: S.environment.kind === k }, { none: t('Yok'), color: t('Düz renk'), sky: t('Gökyüzü') }[k])));
    const wIn = h('input', { type: 'number', min: '1', max: String(LIMITS.size), step: '1', value: String(S.output.width) });
    const hIn = h('input', { type: 'number', min: '1', max: String(LIMITS.size), step: '1', value: String(S.output.height) });
    const spIn = h('input', { type: 'number', min: '1', max: String(LIMITS.samples), step: '1', value: String(S.output.samples) });
    const ofSel = h('select', {}, ...OUT_FORMATS.map((k) => h('option', { value: k, selected: S.output.format === k }, k.toUpperCase())));
    const issues = h('div', { class: 'muted' });
    const lightInfo = h('p', { class: 'muted' });

    const cur = () => S.cameras.find((c) => c.id === camSel.value) || null;
    const fillCams = () => {
      camSel.replaceChildren(...(S.cameras.length ? S.cameras.map((c) => h('option', { value: c.id, selected: c.id === S.activeCamera }, `${c.name || c.id} — ${c.type === 'orthographic' ? t('dik') : t('perspektif')}`)) : [h('option', { value: '' }, t('(kamera yok)'))]));
      camSel.value = S.activeCamera || '';
      fillCam();
    };
    const fillCam = () => {
      const c = cur();
      for (const i of [nameIn, expSel, evIn, apIn, shIn, isoIn, compIn]) i.disabled = !c;
      if (!c) { evInfo.textContent = ''; return; }
      const E = c.exposure;
      nameIn.value = c.name; expSel.value = E.mode; evIn.value = fmt(E.ev100, 2); apIn.value = fmt(E.aperture, 2);
      shIn.value = fmt(E.shutter, 6); isoIn.value = String(E.iso); compIn.value = fmt(E.compensation, 2);
      showEv();
    };
    const showEv = () => {
      const c = cur();
      if (!c) return;
      evIn.disabled = expSel.value !== 'ev';
      for (const i of [apIn, shIn, isoIn]) i.disabled = expSel.value !== 'manual';
      const r = resolveExposure(c.exposure);
      evInfo.textContent = c.exposure.mode === 'auto' ? t('Otomatik: render sırasında sahne parlaklığından hesaplanır') : t('EV100 = {ev}', { ev: fmt(r.ev100, 2) });
    };
    const readCam = () => {
      const c = cur();
      if (!c) return;
      c.name = String(nameIn.value || '').slice(0, LIMITS.name);
      c.exposure = { mode: expSel.value, ev100: numIn(evIn, c.exposure.ev100), aperture: numIn(apIn, c.exposure.aperture), shutter: numIn(shIn, c.exposure.shutter), iso: numIn(isoIn, c.exposure.iso), compensation: numIn(compIn, 0) };
      touch(doc);
      showEv();
    };
    const fillLs = () => {
      const st = lightScenesOf(doc);
      const opts = [h('option', { value: '' }, t('(bağ yok — ışıklar tam güçte)'))];
      for (const s of st.studies) for (const sc of s.scenes || []) opts.push(h('option', { value: `${s.id}|${sc.id}` }, `${s.name} — ${sc.name}`));
      lsSel.replaceChildren(...opts);
      lsSel.value = S.lightScene ? `${S.lightScene.studyId}|${S.lightScene.sceneId}` : '';
      if (S.lightScene && !resolveLightScene(doc, S.lightScene)) { lsSel.append(h('option', { value: `${S.lightScene.studyId}|${S.lightScene.sceneId}` }, t('(bağlı sahne bulunamadı)'))); lsSel.value = `${S.lightScene.studyId}|${S.lightScene.sceneId}`; }
      const L = sceneLights(doc);
      lightInfo.textContent = t('Işıklar: {n} tanımlı, {on} açık.', { n: L.length, on: L.filter((x) => x.on).length });
    };
    const check = () => {
      const r = validateScene(S);
      issues.replaceChildren(...(r.ok ? [t('Şema geçerli (vcrender/1).')] : r.errors.slice(0, 8).map((e) => h('div', {}, `${e.path}: ${e.msg}`))));
      const li = loadIssues(doc);
      if (li.length) issues.append(h('div', {}, t('Açılışta düzeltilen sorun sayısı: {n}', { n: li.length })));
    };
    camSel.addEventListener('change', () => { S.activeCamera = camSel.value || null; touch(doc); fillCam(); });
    for (const i of [nameIn, evIn, apIn, shIn, isoIn, compIn]) i.addEventListener('change', readCam);
    expSel.addEventListener('change', readCam);
    lsSel.addEventListener('change', () => {
      const [studyId, sceneId] = String(lsSel.value || '').split('|');
      S.lightScene = studyId && sceneId ? { studyId, sceneId } : null;
      touch(doc); fillLs(); check();
    });
    const addBtn = h('button', { class: 'btn', type: 'button', onclick: async () => { if (await captureCamera()) { fillCams(); check(); } } }, t('Görünümden kamera ekle'));
    const goBtn = h('button', { class: 'btn', type: 'button', onclick: async () => { const c = cur(); if (c && !(await applyCamera(c.id))) H.toast(t('3B görünüm açılamadı'), true); } }, t('Görünüme uygula'));
    const delBtn = h('button', { class: 'btn', type: 'button', onclick: () => { const c = cur(); if (c && removeCamera(S, c.id)) { touch(doc); fillCams(); check(); } } }, t('Kamerayı sil'));
    const ok = () => {
      readCam();
      S.environment.kind = envSel.value;
      // Boş / geçersiz alan önceki değeri korur; aralık dışı değer reddedilir (sessizce 1'e kırpılmaz)
      const outIn = (i, d, max, label) => {
        const v = numIn(i, d);
        if (!(Number.isInteger(v) && v >= 1 && v <= max)) { bad.push(t('{field}: 1–{max} arası tam sayı olmalı', { field: label, max })); return d; }
        return v;
      };
      const bad = [];
      const w = outIn(wIn, S.output.width, LIMITS.size, t('Genişlik (piksel)'));
      const hh = outIn(hIn, S.output.height, LIMITS.size, t('Yükseklik (piksel)'));
      const sp = outIn(spIn, S.output.samples, LIMITS.samples, t('Örnek sayısı'));
      if (bad.length) { H.toast?.(bad.join(' '), true); wIn.value = String(w); hIn.value = String(hh); spIn.value = String(sp); return; }
      S.output.width = w; S.output.height = hh; S.output.samples = sp; S.output.format = ofSel.value;
      const n = normalizeScene(S);
      Object.assign(S, n);
      touch(doc);
      resolve(true); close();
    };
    f.append(
      h('h2', {}, t('Render sahnesi (RSAHNE)')),
      h('p', { class: 'muted' }, t('Görselleştirme — fotometrik hesap değildir. Hesap değerleri FOTOMETRİ / radyozite sonuçlarından gelir.')),
      h('div', { class: 'row' }, h('label', {}, t('Kamera'), camSel), h('label', {}, t('Ad'), nameIn)),
      h('div', { class: 'row' }, addBtn, goBtn, delBtn),
      h('div', { class: 'row' }, h('label', {}, t('Pozlama'), expSel), h('label', {}, 'EV100', evIn)),
      h('div', { class: 'row' }, h('label', {}, t('Diyafram (f/N)'), apIn), h('label', {}, t('Enstantane (s)'), shIn), h('label', {}, 'ISO', isoIn)),
      h('div', { class: 'row' }, h('label', {}, t('Pozlama düzeltmesi (EV)'), compIn), evInfo),
      h('div', { class: 'row' }, h('label', {}, t('Işık sahnesi (SAHNE)'), lsSel)),
      lightInfo,
      h('div', { class: 'row' }, h('label', {}, t('Ortam'), envSel), h('label', {}, t('Çıktı biçimi'), ofSel)),
      h('div', { class: 'row' }, h('label', {}, t('Genişlik (piksel)'), wIn), h('label', {}, t('Yükseklik (piksel)'), hIn), h('label', {}, t('Örnek sayısı'), spIn)),
      h('p', { class: 'muted' }, t('Birim: {unit} (sahne koordinatları metre, Y yukarı — glTF 2.0)', { unit: unitSpec(S.unit.name).name })),
      issues,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Tamam'))));
    fillCams(); fillLs(); check();
  });
}

// ---------------- komutlar ----------------
registerCommand(['RSAHNE', 'RENDER', 'RENDERSAHNE', 'RENDERSAHNESI', 'RENDERSAHNESİ', 'RENDERSCENE'], 'renderscene');
registerCommand(['RKAMERA', 'RENDERKAMERA', 'RENDERCAM', 'RENDERCAMERA'], 'rendercam');
registerAction('renderscene', () => { sceneDialog().catch((err) => { console.error(err); H_()?.toast?.(t('RSAHNE başarısız: {err}', { err: err.message }), true); }); });
registerAction('rendercam', () => { captureCamera().catch((err) => { console.error(err); }); });
registerMenuItem({ label: t('Render sahnesi — kamera, pozlama, ışık sahnesi (RSAHNE)…'), kbd: 'RSAHNE', run: () => getHost().editor.run('renderscene') });
registerMenuItem({ label: t('3B görünümü render kamerası olarak ekle (RKAMERA)'), kbd: 'RKAMERA', run: () => getHost().editor.run('rendercam') });
