// GLDF / L3D armatür verisi içe aktarma (Dalga 2d — L4). Ayrıntı: docs/features/gldf.md
//   GLDFIMPORT / GLDFAL / GLDFICEAKTAR: .gldf kabını okur, varyant seçim diyaloğu açar; seçilen her varyant FOTOMETRİ
//     armatür tipi kitaplığına (extData('photometry').types, src/light/phfile.js) yeni tip olarak eklenir. Tip kaydı
//     `gldf` alanında güç, sürücü, acil durum, sensör, IP/IK ve geometri bilgisini taşır.
//   L3DEKLE / L3DATTACH: bağımsız .l3d dosyasını mevcut bir tipe geometri olarak bağlar.
//   GLDFBILGI / GLDFINFO: GLDF kaynaklı tiplerin veri sayfası, 3B gösterim aç/kapa, geometri silme.
//   3B görünüm: registerView3DAddon — tipi L3D (ya da basit GLDF geometrisi) taşıyan armatürler montaj yüksekliğinde,
//     armatürün dönüş / eğim / ayna duruşuyla çizilir; ışık yayan yüzeyler parlak renkle gösterilir.
// Saf kod: src/light/gldf.js, src/light/l3d.js. Saklama: .vcad proje verisi (extData 'photometry' ve 'gldf').
import { registerCommand, registerAction, registerMenuItem, registerFileImporter, registerView3DAddon, getHost, extData } from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { readGldf, resolveVariant, variantLabel, gldfMeta, isZip } from '../light/gldf.js';
import { l3dToRecord, unpackMesh, packedChars, placementMatrix, boxTris } from '../light/l3d.js';
import { parsePhotometryEx, addFile, pruneFiles, typesFromLibrary, hashText } from '../light/phfile.js';
import { resolveInstances, prepareInstance } from '../light/illum.js';
import { luminairesFromInserts } from '../photometry.js';
import { symbolInfo } from '../electrical.js';
import { ARRAY_BLOCK_RE } from '../arrays.js';
import { t, tn, tc, numLocale } from '../i18n.js';
import { sayi } from '../karar.js';
import { isLegend } from '../diagsym.js';

const KEY = 'gldf';
/** Projede saklanan geometri verisinin toplam sınırı (karakter; .vcad ve tarayıcı yerel deposu birlikte düşünülür) */
export const MAX_GEO_CHARS = 1200000;

function phStore() {
  const s = extData('photometry', { params: {}, runs: [], calc: {} });
  s.params = s.params || {}; s.calc = s.calc || {}; s.runs = s.runs || [];
  s.files = s.files || {}; s.types = s.types || []; s.blockMap = s.blockMap || {};
  return s;
}
function geoStore() {
  const g = extData(KEY, { geoms: {}, show3d: true });
  g.geoms = g.geoms || {};
  if (g.show3d == null) g.show3d = true;
  return g;
}
registerExtBlank(KEY, geoStore);
const save = () => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } };
function nextTypeId(s) {
  const used = new Set(s.types.map((tl) => String(tl.id).toUpperCase()));
  for (let n = 0; n < 1000; n++) { const id = n < 26 ? String.fromCharCode(65 + n) : `T${n - 25}`; if (!used.has(id)) return id; }
  return `T${Date.now()}`;
}
const geoChars = (g) => Object.values(g.geoms).reduce((s, r) => s + packedChars(r), 0);
/** Hiçbir tipin kullanmadığı geometrileri siler */
export function pruneGeoms() {
  const g = geoStore(), used = new Set(phStore().types.map((tl) => tl.gldf?.geometry?.hash).filter(Boolean));
  let n = 0;
  for (const h of Object.keys(g.geoms)) if (!used.has(h)) { delete g.geoms[h]; n++; }
  return n;
}

/** L3D baytlarını projeye ekler (aynı içerik bir kez); {hash, emit, warnings} */
export function storeL3d(bytes, name = '') {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const r = l3dToRecord(u8);
  const g = geoStore();
  const hash = 'g' + hashText(JSON.stringify(r.rec)).slice(2);
  if (!g.geoms[hash]) {
    const total = geoChars(g) + packedChars(r.rec);
    if (total > MAX_GEO_CHARS) throw new Error(t('Projedeki armatür geometrisi sınırı aşılıyor ({total} kB > {MAX_GEO_CHARS} kB) — kullanılmayan geometrileri silin', { total: Math.round(total / 1000), MAX_GEO_CHARS: MAX_GEO_CHARS / 1000 }));
    g.geoms[hash] = { ...r.rec, name: String(name || '') };
  }
  return { hash, emit: r.emit, warnings: r.warnings };
}

/**
 * Seçilen GLDF varyantlarını armatür tipi olarak ekler.
 * @param {object} M readGldf modeli @param {string[]} ids varyant kimlikleri
 * @param {{sourceName?: string, useRatedFlux?: boolean, withGeometry?: boolean}} o
 * @returns {{added: {id, variant, name}[], errors: string[], warnings: string[]}}
 */
export function importVariants(M, ids, { sourceName = '', useRatedFlux = false, withGeometry = true } = {}) {
  const S = phStore();
  const added = [], errors = [], warnings = [];
  const geoCache = new Map(); // fileId → storeL3d sonucu (aynı kap içinde bir kez)
  for (const vid of ids) {
    let r;
    try { r = resolveVariant(M, vid); } catch (err) { errors.push(err.message); continue; }
    const tag = `${r.name} (${vid})`;
    if (!r.photometry?.text) { errors.push(t('{tag}: fotometri dosyası yok — eklenmedi', { tag })); continue; }
    let ph;
    try { ph = parsePhotometryEx(r.photometry.text, r.photometry.name); } catch (err) { errors.push(`${tag}: ${r.photometry.name}: ${err.message}`); continue; }
    let hash;
    try { hash = addFile(S, r.photometry.name, r.photometry.text); } catch (err) { errors.push(`${tag}: ${err.message}`); continue; }
    let geo = null;
    if (withGeometry && r.geometry?.kind === 'model' && r.geometry.bytes) {
      try {
        geo = geoCache.get(r.geometry.fileId) || storeL3d(r.geometry.bytes, r.geometry.fileName);
        geoCache.set(r.geometry.fileId, geo);
        for (const w of geo.warnings) warnings.push(`${tag}: ${w}`);
      } catch (err) { warnings.push(t('{tag}: geometri eklenmedi — {message}', { tag, message: err.message })); }
    }
    for (const w of r.warnings) warnings.push(`${tag}: ${w}`);
    const meta = gldfMeta(M, r, { geoHash: geo?.hash || null, sourceName });
    const emit = geo?.emit || r.emit;
    const id = nextTypeId(S);
    const rec = {
      id, hash, name: r.name, phi: useRatedFlux && !ph.absolute && r.mainFlux > 0 ? r.mainFlux : '', lampSet: 0, Hm: '', c0: 0,
      emitL: emit?.L > 0 ? +emit.L.toFixed(4) : '', emitW: emit?.W > 0 ? +emit.W.toFixed(4) : '', gldf: meta,
    };
    S.types.push(rec);
    if (!S.calc.type) S.calc.type = id;
    added.push({ id, variant: vid, name: r.name });
  }
  if (added.length) save();
  return { added, errors, warnings };
}

/** Bağımsız .l3d dosyasını tipe bağlar (önceki geometri kullanılmıyorsa silinir) */
export function attachL3d(typeId, bytes, name = '') {
  const S = phStore();
  const rec = S.types.find((tl) => String(tl.id) === String(typeId));
  if (!rec) throw new Error(t('Armatür tipi yok: {typeId}', { typeId }));
  const geo = storeL3d(bytes, name);
  rec.gldf = rec.gldf || { source: name, product: '', variant: '', manual: true };
  rec.gldf.geometry = { ...(rec.gldf.geometry || {}), kind: 'model', fileName: name, hash: geo.hash };
  if (geo.emit && (rec.emitL === '' || rec.emitL == null)) { rec.emitL = +geo.emit.L.toFixed(4); rec.emitW = +geo.emit.W.toFixed(4); }
  pruneGeoms();
  save();
  return geo;
}

// ------------------------------------------------------------------ 3B yerleşim (saf: test edilebilir)

const isLum = (name) => symbolInfo(name)?.cat === 'aydinlatma';
function classifyFor(doc, S) {
  const hasLum = (name, depth = 0, seen = new Set()) => {
    if (depth > 8 || seen.has(name)) return false;
    seen.add(name);
    return !!doc.blocks?.get(name)?.entities?.some((e) => e?.type === 'INSERT' && e.name && (isLum(e.name) || hasLum(e.name, depth + 1, seen)));
  };
  return (e) => {
    if (e?.type !== 'INSERT' || !e.name || e.name.startsWith('*')) return null;
    if (isLegend(e, doc.blocks)) return null;
    const cat = symbolInfo(e.name)?.cat;
    if (cat) return cat === 'aydinlatma' ? 'leaf' : null;
    if (ARRAY_BLOCK_RE.test(e.name)) return 'container';
    if (/^VC_/i.test(e.name)) return null;
    if (hasLum(e.name)) return 'container';
    // VoltCAD dışı blok: yalnız armatür olduğu açıkça belliyse (tip ataması ya da blok eşlemesi)
    return e._illum?.t || S.blockMap?.[e.name]?.type ? 'leaf' : null;
  };
}

/**
 * Model çizimindeki armatürlerden geometrisi olan tiplerin 3B yerleşimleri.
 * @returns {{geo: object, M: number[], typeId: string, simple?: object}[]} M: 4×4 satır öncelikli (armatür m → çizim birimi)
 */
export function gldfPlacements(doc, toM) {
  const S = phStore(), G = geoStore();
  if (!doc?.items || !(toM > 0)) return [];
  const withGeo = S.types.filter((tl) => (tl.gldf?.geometry?.hash && G.geoms[tl.gldf.geometry.hash]) || tl.gldf?.geometry?.simple?.shape);
  if (!withGeo.length) return [];
  const { types } = typesFromLibrary(S);
  if (!types.length) return [];
  const ents = [];
  for (const id of doc.order || doc.items.keys()) { const e = doc.items.get(id)?.e; if (e?.type === 'INSERT' && e.isVisible !== false) ents.push(e); }
  const lums = luminairesFromInserts(ents, +S.params?.c0 || 0, { blocks: doc.blocks, classify: classifyFor(doc, S) });
  const R = resolveInstances(lums, { types, blockMap: S.blockMap, defaultType: S.params?.defType, Hm: sayi(S.params?.Hm ?? 2.8) ?? NaN, toM, useElev: S.params?.useElev !== false });
  const recById = new Map(withGeo.map((tl) => [String(tl.id), tl]));
  const out = [];
  for (const inst of R.instances) {
    const rec = recById.get(String(inst.typeId));
    if (!rec) continue;
    let prep;
    try { prep = prepareInstance(inst, inst.type); } catch { continue; }
    const M = placementMatrix(prep.R, { x: inst.dx, y: inst.dy, z: inst.z / toM }, toM, prep.s);
    const h = rec.gldf.geometry.hash;
    out.push({ typeId: rec.id, geoHash: h && G.geoms[h] ? h : null, simple: h && G.geoms[h] ? null : rec.gldf.geometry.simple, M });
  }
  return out;
}

/** Basit GLDF geometrisi (mm) → armatür çerçevesinde (m) gövde ve ışık yayan yüzey üçgenleri; gövde montaj noktasının altında */
export function simpleMesh(simple) {
  const s = simple?.shape, em = simple?.emitter;
  if (!s) return null;
  const m = (x) => (x > 0 ? x / 1000 : 0.01);
  const H = m(s.height);
  let body;
  if (s.type === 'cylinder') {
    const r = m(s.diameter) / 2, n = 24; body = [];
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n, b = (2 * Math.PI * (i + 1)) / n;
      const p = [r * Math.cos(a), r * Math.sin(a)], q = [r * Math.cos(b), r * Math.sin(b)];
      body.push(p[0], p[1], 0, q[0], q[1], 0, q[0], q[1], -H, p[0], p[1], 0, q[0], q[1], -H, p[0], p[1], -H);
      body.push(0, 0, 0, q[0], q[1], 0, p[0], p[1], 0, 0, 0, -H, p[0], p[1], -H, q[0], q[1], -H);
    }
  } else {
    const a = m(s.width) / 2, b = m(s.length) / 2; // Width: C0–C180 (x), Length: C90–C270 (y)
    body = boxTris([-a, -b, -H], [a, b, 0]);
  }
  const e = [], z = -H - 0.0005;
  if (em?.type === 'rect') { const a = m(em.width) / 2, b = m(em.length) / 2; e.push(-a, -b, z, a, -b, z, a, b, z, -a, -b, z, a, b, z, -a, b, z); } else if (em?.type === 'circle') {
    const r = m(em.diameter) / 2, n = 24;
    for (let i = 0; i < n; i++) { const t0 = (2 * Math.PI * i) / n, t1 = (2 * Math.PI * (i + 1)) / n; e.push(0, 0, z, r * Math.cos(t0), r * Math.sin(t0), z, r * Math.cos(t1), r * Math.sin(t1), z); }
  }
  return { parts: [{ color: '#c7ccd1', tris: new Float32Array(body) }], emissive: new Float32Array(e) };
}

// ------------------------------------------------------------------ 3B görünüm eklentisi

const EMIT_COLOR = 0xfff3c4;
// three.js 3B görüntüleyiciyle birlikte (dinamik) yüklenir; ana pakete statik olarak girmez
let THREE = null;
const liveAddons = new Set();
/** Açık 3B görüntüleyicilerde armatür geometrisini yeniden kurar (kamera korunur) */
export function refresh3d() { for (const a of liveAddons) Promise.resolve(a.onBuild()).catch((err) => console.warn('GLDF 3B', err)); }
registerView3DAddon((viewer) => {
  let group = null, buildToken = 0, disposed = false;
  const geoCache = new Map();
  const clear = () => {
    if (!group) return;
    viewer.scene?.remove(group);
    for (const g of geoCache.values()) for (const x of g) { x.geometry.dispose(); x.material.dispose(); }
    geoCache.clear();
    group = null;
  };
  const meshesFor = (key, src) => {
    let list = geoCache.get(key);
    if (list) return list;
    list = [];
    const mk = (arr, mat) => { if (!arr?.length) return; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); g.computeVertexNormals(); list.push({ geometry: g, material: mat }); };
    for (const p of src.parts) mk(p.tris, new THREE.MeshLambertMaterial({ color: p.color, side: THREE.DoubleSide }));
    mk(src.emissive, new THREE.MeshBasicMaterial({ color: EMIT_COLOR, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    geoCache.set(key, list);
    return list;
  };
  const addon = {
    /** Yerleşimi kurar; Promise döner (three.js dinamik yüklenir; görüntüleyici dönüş değerini kullanmaz) */
    async onBuild() {
      const token = ++buildToken;
      clear();
      if (!geoStore().show3d || !viewer.doc || !viewer.scene) return;
      if (!THREE) { try { THREE = await import('three'); } catch (err) { console.warn('GLDF 3B: three.js yüklenemedi', err); return; } }
      if (token !== buildToken || disposed) return;
      const H = getHost();
      const G = geoStore();
      if (!G.show3d || !viewer.doc || !viewer.scene) return;
      const toM = (H?.unitMm?.() || 1) / 1000;
      let pl;
      try { pl = gldfPlacements(viewer.doc, toM); } catch (err) { console.warn('GLDF 3B yerleşimi', err); return; }
      if (!pl.length) return;
      group = new THREE.Group();
      group.name = 'gldf-armatur';
      for (const p of pl) {
        const key = p.geoHash || `simple:${JSON.stringify(p.simple)}`;
        let list;
        try { list = meshesFor(key, p.geoHash ? unpackMesh(G.geoms[p.geoHash]) : simpleMesh(p.simple)); } catch (err) { console.warn('GLDF geometri', err); continue; }
        const m4 = new THREE.Matrix4().set(...p.M);
        for (const x of list) {
          const mesh = new THREE.Mesh(x.geometry, x.material);
          mesh.matrixAutoUpdate = false; mesh.matrix.copy(m4);
          group.add(mesh);
        }
      }
      viewer.scene.add(group);
      viewer.render?.();
    },
    dispose() { disposed = true; clear(); liveAddons.delete(addon); },
  };
  liveAddons.add(addon);
  return addon;
});

// ------------------------------------------------------------------ arayüz

const fmtN = (v, d = 0) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(), { maximumFractionDigits: d }));
/** Dosya seç (masaüstü: desktop.openFile; tarayıcı: gizli input) → {name, data: Uint8Array} */
function pickFile(exts, label) {
  const desk = typeof window !== 'undefined' ? window.desktop : null;
  if (desk?.openFile) return desk.openFile([{ name: label, extensions: exts }]).then((f) => (f ? { name: f.name, data: new Uint8Array(f.data) } : null));
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = exts.map((e) => '.' + e).join(',');
    inp.onchange = async () => { const f = inp.files?.[0]; resolve(f ? { name: f.name, data: new Uint8Array(await f.arrayBuffer()) } : null); };
    inp.click();
  });
}

/** Varyant seçim diyaloğu; kullanıcının seçtiği varyantları ekler */
export function variantDialog(M, sourceName) {
  const H = getHost(), { h } = H;
  const rows = M.variants.map((v) => { try { return { v, r: resolveVariant(M, v) }; } catch (err) { return { v, r: null, err: err.message }; } });
  return H.openDlg((f, resolve, close) => {
    const checks = [];
    const list = h('div', { style: 'max-height:340px;overflow:auto' });
    for (const { v, r, err } of rows) {
      const ok = !!r?.photometry?.text;
      const cb = h('input', { type: 'checkbox', checked: ok && rows.length === 1, disabled: !ok });
      checks.push({ cb, id: v.id });
      list.append(h('div', { class: 'result', style: 'margin:4px 0' },
        h('label', {}, cb, ' ', h('b', {}, r?.name || v.name || v.id), ` (${v.id})`),
        r ? h('div', { class: 'muted' }, variantLabel(r, fmtN) || '—') : null,
        r?.photometry ? h('div', { class: 'muted' }, t('Fotometri: {name}', { name: r.photometry.name }) + (r.geometry?.kind === 'model' ? t(' · geometri: {fileName} ({lod})', { fileName: r.geometry.fileName, lod: r.geometry.lod || '—' }) : r.geometry?.kind === 'simple' ? t(' · basit geometri') : '')) : null,
        r?.emergency ? h('div', {}, t('Acil: {behaviour}{v}{v2}{v3}', { behaviour: r.emergency.behaviour || '—', v: r.emergency.blf != null ? ` · BLF ${fmtN(r.emergency.blf, 2)}` : '', v2: r.emergency.emFlux != null ? ` · ${fmtN(r.emergency.emFlux)} lm` : '', v3: r.emergency.durations.length ? ` · ${r.emergency.durations.map((d) => `${d.hours} sa: ${fmtN(d.flux)} lm`).join(', ')}` : '' })) : null,
        r?.sensors.length ? h('div', {}, t('Sensör: {v}', { v: r.sensors.map((s) => `${s.name}${s.detectorTypes.length ? ` (${s.detectorTypes.join(', ')})` : ''}`).join('; ') })) : null,
        r?.driver ? h('div', {}, t('Sürücü: {v}{v2}{v3}', { v: r.driver.name || r.driver.id, v2: r.driver.interfaces?.length ? ` · ${r.driver.interfaces.join(', ')}` : '', v3: r.driver.standbyPower != null ? t(' · bekleme {standbyPower} W', { standbyPower: fmtN(r.driver.standbyPower, 2) }) : '' })) : null,
        ...(r?.warnings || (err ? [err] : [])).map((w) => h('div', { class: 'bad' }, '⚠ ' + w))));
    }
    const rated = h('input', { type: 'checkbox' });
    const geom = h('input', { type: 'checkbox', checked: true });
    const all = h('button', { class: 'btn small', type: 'button', onclick: () => { for (const c of checks) if (!c.cb.disabled) c.cb.checked = true; } }, t('Tümünü seç'));
    const run = () => {
      const ids = checks.filter((c) => c.cb.checked).map((c) => c.id);
      if (!ids.length) { H.toast(t('Varyant seçilmedi'), true); return; }
      const res = importVariants(M, ids, { sourceName, useRatedFlux: rated.checked, withGeometry: geom.checked });
      for (const e of res.errors) H.toast(e, true);
      if (res.added.length) {
        H.app?.message?.(tn('GLDF: {n} armatür tipi eklendi ({v}){v2}', res.added.length, { v: res.added.map((a) => `${a.id} = ${a.name}`).join(', '), v2: res.warnings.length ? tn(' — {n} uyarı', res.warnings.length) : '' }));
        refresh3d();
      }
      resolve(res); close();
    };
    f.append(h('h2', {}, t('GLDF içe aktar — {v}', { v: M.product.name || sourceName })),
      h('p', { class: 'muted' }, tn('{manufacturer} · biçim {formatVersion} · {n} varyant', M.variants.length, { manufacturer: M.header.manufacturer || '—', formatVersion: M.header.formatVersion || '?' })),
      h('div', { class: 'row' }, all), list,
      h('label', {}, rated, t(' Φ olarak GLDF anma ışık akısını kullan (boş: fotometri dosyasındaki değer)')),
      h('br'), h('label', {}, geom, t(' L3D geometrisini projeye ekle (3B görünüm)')),
      h('p', { class: 'note' }, t('Her varyant FOTOMETRİ armatür tipi kitaplığına ayrı tip olarak eklenir. Üretici verisi kullanım koşullarına tabidir; VoltCAD yalnız projenize gömer.')),
      ...M.warnings.map((w) => h('div', { class: 'bad' }, '⚠ ' + w)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: run }, t('Tip olarak ekle'))));
  });
}

/** GLDF / L3D baytlarını içe aktarma akışına sokar */
export async function importBytes(name, data) {
  const H = getHost();
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (/\.l3d$/i.test(name)) return l3dAttachDialog(name, u8);
  if (!isZip(u8)) throw new Error(t('{name}: GLDF dosyası değil (ZIP imzası yok)', { name }));
  const M = readGldf(u8);
  if (!M.variants.length) throw new Error(t('{name}: ürün varyantı yok', { name }));
  H.app?.message?.(tn('GLDF: {v} — {n} varyant okundu', M.variants.length, { v: M.product.name || name }));
  return variantDialog(M, name);
}

function l3dAttachDialog(name, u8) {
  const H = getHost(), { h } = H;
  const S = phStore();
  if (!S.types.length) { H.toast(t('Önce bir armatür tipi ekleyin (FOTOMETRİ ya da GLDFIMPORT); L3D geometrisi bir tipe bağlanır'), true); return Promise.resolve(null); }
  return H.openDlg((f, resolve, close) => {
    const sel = h('select', {}, ...S.types.map((tl) => h('option', { value: tl.id }, `${tl.id} — ${tl.name || tl.gldf?.variant || ''}`)));
    f.append(h('h2', {}, t('L3D geometrisi — {name}', { name })), h('div', { class: 'row' }, h('label', {}, t('Armatür tipi ')), sel),
      h('p', { class: 'note' }, t('Geometri armatürün montaj noktasına (L3D başlangıç noktası) yerleşir; ışık yayan yüzeyler 3B görünümde parlak gösterilir. Işık yayan alan boyutu tipte boşsa L3D\'den alınır.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => {
          try {
            const g = attachL3d(sel.value, u8, name);
            H.app?.message?.(t('L3D: {name} → tip {value}{v}', { name, value: sel.value, v: g.warnings.length ? tn(' ({n} uyarı: {v})', g.warnings.length, { v: g.warnings[0] }) : '' }));
            refresh3d();
            resolve(g); close();
          } catch (err) { H.toast(err.message, true); }
        } }, tc('atama', 'Bağla'))));
  });
}

/** GLDF bilgi diyaloğu: GLDF/L3D'li tiplerin veri sayfası */
function infoDialog() {
  const H = getHost(), { h } = H;
  const S = phStore(), G = geoStore();
  const box = h('div', {});
  const render = () => {
    const list = S.types.filter((tl) => tl.gldf);
    const show = h('input', { type: 'checkbox', checked: !!G.show3d, onchange: (e) => { G.show3d = e.target.checked; save(); refresh3d(); } });
    box.replaceChildren(
      h('label', {}, show, t(' 3B görünümde armatür geometrisini göster')),
      h('div', { class: 'muted' }, tn('Projede {n} geometri, {v} kB (sınır {MAX_GEO_CHARS} kB)', Object.keys(G.geoms).length, { v: fmtN(geoChars(G) / 1000), MAX_GEO_CHARS: MAX_GEO_CHARS / 1000 })),
      list.length ? '' : h('div', { class: 'muted' }, t('GLDF / L3D kaynaklı armatür tipi yok — GLDFIMPORT ile ekleyin.')),
      ...list.map((tl) => {
        const g = tl.gldf, d = g.driver, em = g.emergency;
        return h('div', { class: 'result', style: 'margin:4px 0' },
          h('div', {}, h('b', {}, `${tl.id} — ${g.variant || tl.name || ''}`), g.number ? ` · ${g.number}` : '', g.manufacturer ? ` · ${g.manufacturer}` : ''),
          h('div', {}, `Φ ${fmtN(g.flux)} lm · P ${fmtN(g.power, 1)} W${g.efficacy ? ` · ${fmtN(g.efficacy, 1)} lm/W` : ''}${g.cct ? ` · ${fmtN(g.cct)} K` : ''}${g.cri ? ` · Ra ${fmtN(g.cri)}` : ''}${g.ip ? ` · ${g.ip}` : ''}${g.ik ? ` · ${g.ik}` : ''}${g.safetyClass ? t(' · sınıf {safetyClass}', { safetyClass: g.safetyClass }) : ''}${g.powerFactor != null ? t(' · cos φ {powerFactor}', { powerFactor: fmtN(g.powerFactor, 2) }) : ''}`),
          d ? h('div', {}, t('Sürücü: {name} ×{count}{v}{v2}{v3}{v4}', { name: d.name || '—', count: d.count || 1, v: d.interfaces?.length ? ` · ${d.interfaces.join(', ')}` : '', v2: d.dimmable != null ? ` · ${d.dimmable ? t('karartılabilir') : t('karartılamaz')}` : '', v3: d.standbyPower != null ? t(' · bekleme {standbyPower} W', { standbyPower: fmtN(d.standbyPower, 2) }) : '', v4: d.voltage ? ` · ${d.voltage.fixed ?? `${d.voltage.min ?? '?'}–${d.voltage.max ?? '?'}`} V ${d.voltage.type || ''}` : '' })) : null,
          em ? h('div', {}, t('Acil durum: {behaviour}{v}{v2}{v3}{v4}', { behaviour: em.behaviour || '—', v: em.blf != null ? ` · BLF ${fmtN(em.blf, 2)}` : '', v2: em.emFlux != null ? t(' · acil akı {emFlux} lm', { emFlux: fmtN(em.emFlux) }) : '', v3: em.durations?.length ? ` · ${em.durations.map((x) => t('{hours} sa → {flux} lm', { hours: x.hours, flux: fmtN(x.flux) })).join(', ')}` : '', v4: em.dedicatedType?.length ? ` · ${em.dedicatedType.join(', ')}` : '' })) : null,
          g.sensors?.length ? h('div', {}, t('Sensör: {v}', { v: g.sensors.map((s) => `${s.name}${s.detectorTypes?.length ? ` (${s.detectorTypes.join(', ')})` : ''}${s.detectionMethods?.length ? ` [${s.detectionMethods.join(', ')}]` : ''}`).join('; ') })) : null,
          g.usefulLife?.length ? h('div', {}, t('Ömür: {usefulLife}', { usefulLife: g.usefulLife.join(', ') })) : null,
          g.geometry ? h('div', {}, t('Geometri: {v}', { v: g.geometry.kind === 'model' ? `${g.geometry.fileName || 'L3D'}${g.geometry.hash && G.geoms[g.geometry.hash] ? tn(' · {triCount} üçgen{v}{v2}', G.geoms[g.geometry.hash].triCount, { triCount: fmtN(G.geoms[g.geometry.hash].triCount), v: G.geoms[g.geometry.hash].simplified ? t(' (yalnız sınır kutusu saklandı)') : '', v2: G.geoms[g.geometry.hash].emissiveSimplified ? t(' (ışık yayan yüzeyler kutu olarak saklandı)') : '' }) : t(' (projede yok)')}` : t('basit (GLDF)') }),
            g.geometry.hash ? h('button', { class: 'btn small', type: 'button', style: 'margin-left:8px', onclick: () => { delete g.geometry.hash; if (!g.geometry.simple) g.geometry = null; pruneGeoms(); save(); render(); refresh3d(); } }, t('Geometriyi sil')) : null) : null,
          g.emitters?.length > 1 ? h('div', { class: 'muted' }, t('Işık yayanlar: {v}', { v: g.emitters.map((e) => `${e.id}${e.externalName ? `/${e.externalName}` : ''} (${e.kind}${e.emergencyBehaviour && e.emergencyBehaviour !== 'None' ? `, ${e.emergencyBehaviour}` : ''})`).join(', ') })) : null);
      }));
  };
  render();
  H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('GLDF / L3D armatür verisi')), box,
      h('p', { class: 'note' }, t('Tipler FOTOMETRİ diyaloğundaki armatür tipi tablosunda da görünür (kod, Φ, Hm, ışık yayan alan orada düzenlenir). Tip silinirse kullanılmayan geometri bir sonraki içe aktarmada temizlenir.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { const n = pruneGeoms(); pruneFiles(S); save(); H.toast(tn('{n} kullanılmayan geometri silindi', n)); render(); } }, t('Kullanılmayanları temizle')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
}

registerCommand(['GLDFIMPORT', 'GLDFAL', 'GLDFICEAKTAR', 'GLDFİÇEAKTAR'], 'gldfImport');
registerCommand(['L3DATTACH', 'L3DEKLE', 'L3DBAGLA', 'L3DBAĞLA'], 'l3dAttach');
registerCommand(['GLDFINFO', 'GLDFBILGI', 'GLDFBİLGİ'], 'gldfInfo');

registerAction('gldfImport', async () => {
  const H = getHost();
  try {
    const f = await pickFile(['gldf', 'l3d'], t('GLDF armatür verisi / L3D geometri'));
    if (f) await importBytes(f.name, f.data);
  } catch (err) { H.toast(err.message || String(err), true); }
});
registerAction('l3dAttach', async () => {
  const H = getHost();
  try {
    const f = await pickFile(['l3d'], t('L3D armatür geometrisi'));
    if (f) await l3dAttachDialog(f.name, f.data);
  } catch (err) { H.toast(err.message || String(err), true); }
});
registerAction('gldfInfo', () => infoDialog());

registerFileImporter('gldf', async (name, buffer) => { try { await importBytes(name, buffer); } catch (err) { getHost().toast(err.message, true); } });
registerFileImporter('l3d', async (name, buffer) => { try { await importBytes(name, buffer); } catch (err) { getHost().toast(err.message, true); } });

registerMenuItem({ label: t('Armatür verisi içe aktar — GLDF (varyant, acil, sensör, L3D)…'), kbd: 'GLDFIMPORT', run: () => getHost().editor.run('GLDFIMPORT') });
registerMenuItem({ label: t('Armatür tipine L3D geometrisi bağla…'), kbd: 'L3DEKLE', run: () => getHost().editor.run('L3DEKLE') });
registerMenuItem({ label: t('GLDF / L3D armatür verisi (bilgi, 3B gösterim)…'), kbd: 'GLDFBILGI', run: () => getHost().editor.run('GLDFBILGI') });
