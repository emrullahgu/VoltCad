// Katı çekirdeği (kernel3d) — istemci API'si ve VSOLID varlık modeli. Saf mantık, DOM yok.
// İşçi: src/kernel3d/worker.js · İşlemler: src/kernel3d/manifold-backend.js · Belge: docs/features/kernel3d.md
//
// VSOLID varlığı (VoltCAD'in kendi katısı; ACIS değildir):
//   { type: 'VSOLID', layer, colorIndex, …ortak özellikler, uid (document.js damgalar),
//     mesh: 'vcm1:<base64>' (sıkıştırılmış üçgen ağı, mesh.js encodeMesh; köşeler Float64 — kayıpsız),
//     history: {op: 'extrude'|'revolve'|'union'|'subtract'|'intersect'|'import', operands: [uid…], params?}  — YALNIZ KAYIT
//              (parametrik yeniden hesap yoktur; işlenen silinse de kayıt kalır),
//     _xf?: [a,b,c,d,e,f] (TAŞI/DÖNDÜR/ÖLÇEKLE/AYNALA birikimi; document.js transformEntity),
//     brep?, brepInfo?: isteğe bağlı kesin B-rep (brep-solid-model, Dalga 4B; src/brep/entity.js) — varsa `mesh` onun görüntü
//              önbelleğidir; OCCT modülü yüklü olmasa da katı ağla çizilir, solidInfo kesin önbellek değerlerini verir }
// Dünya ağı = _xf uygulanmış yerel ağ (Z, düzlemsel benzerlik ölçeğiyle ölçeklenir; bkz. mesh.js xfMesh).
//
//   const K = createKernel();                         // tarayıcı/Electron: modül işçisi; Node (testler): satır içi
//   const r = await K.run('boolean', {kind: 'subtract', meshes: [a, b]});
import { decodeMesh, encodeMesh, xfMesh, meshVolume, meshArea, meshBBox, meshCentroid, checkClosed, triCount, vertCount, makeMesh, concatMeshes } from './mesh.js';
import { solidProfileOf, isSolidProfile } from './profile.js';
import { t } from '../i18n.js';
import { brepState, stripBrepFields } from '../brep/entity.js'; // brep-solid-model
import { exactProps } from '../brep/massprop.js'; // brep-solid-model

export const VSOLID = 'VSOLID';
export const isSolid = (e) => e?.type === VSOLID && typeof e.mesh === 'string';
export { isSolidProfile };

let inlineOps = null;
const loadInline = () => (inlineOps ||= import('./manifold-backend.js'));

/** Satır içi (ana iş parçacığı) çalıştırma */
export async function runInline(op, payload) {
  const m = await loadInline();
  try { return await m.runOp(op, payload); } catch (err) { throw trErr(err); }
}

// Çekirdek modülleri (mesh/csg/manifold-backend) işçide de çalışır: iletileri N_ ile işaretli Türkçe taşınır,
// burada (ana iş parçacığı) arayüz diline çevrilir
const trMsg = (msg, params) => t(msg, params);
function trErr(err) {
  if (err && typeof err.message === 'string') { try { err.message = trMsg(err.message); } catch { /* yok say */ } }
  return err;
}

/**
 * Çekirdek istemcisi (src/net/solver.js createSolver ile aynı desen).
 * @param {{worker?: boolean|'auto', WorkerImpl?: Function, timeout?: number}} o
 *   worker: false → her zaman satır içi · WorkerImpl: test / özel ortam için Worker yapıcısı
 * İşçi çökerse ya da kurulamazsa bekleyen istekler satır içi yedekle yeniden çalıştırılır (aynı kod).
 */
export function createKernel({ worker = 'auto', WorkerImpl = null, timeout = 0 } = {}) {
  let w = null, seq = 0, dead = false;
  const pend = new Map();
  const Impl = WorkerImpl || (typeof Worker !== 'undefined' ? Worker : null);
  if (worker !== false && Impl) {
    try {
      w = WorkerImpl ? new WorkerImpl('worker.js', { type: 'module', name: 'voltcad-kernel3d' })
        : new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: 'voltcad-kernel3d' });
    } catch { w = null; }
  }
  const fallbackAll = () => {
    const list = [...pend.values()];
    pend.clear(); w = null;
    for (const p of list) { clearTimeout(p.t); runInline(p.op, p.payload).then(p.resolve, p.reject); }
  };
  if (w) {
    w.onmessage = (e) => {
      const { id, ok, result, error } = e.data || {};
      const p = pend.get(id);
      if (!p) return;
      pend.delete(id); clearTimeout(p.t);
      if (ok) p.resolve(result);
      else { const err = new Error(error?.message ? trMsg(error.message) : t('Katı çekirdeği hatası')); err.name = error?.name || 'Error'; p.reject(err); }
    };
    w.onerror = (e) => { try { e?.preventDefault?.(); } catch { /* yok say */ } try { w?.terminate?.(); } catch { /* yok say */ } fallbackAll(); };
  }
  return {
    get mode() { return w ? 'worker' : 'inline'; },
    get pending() { return pend.size; },
    run(op, payload = {}) {
      if (dead) return Promise.reject(new Error(t('Katı çekirdeği kapatıldı')));
      if (!w) return runInline(op, payload);
      return new Promise((resolve, reject) => {
        const id = ++seq;
        const p = { op, payload, resolve, reject, t: null };
        if (timeout > 0) p.t = setTimeout(() => { pend.delete(id); reject(new Error(t('Katı çekirdeği zaman aşımı ({ms} ms): {op}', { ms: timeout, op }))); }, timeout);
        pend.set(id, p);
        // girdi ağları kopyalanır (aktarılmaz): çağıranın önbellekteki ağları geçerli kalmalı
        try { w.postMessage({ id, op, payload }); } catch { pend.delete(id); clearTimeout(p.t); runInline(op, payload).then(resolve, reject); }
      });
    },
    terminate() {
      dead = true;
      try { w?.terminate?.(); } catch { /* yok say */ }
      w = null;
      for (const p of pend.values()) { clearTimeout(p.t); p.reject(new Error(t('Katı çekirdeği kapatıldı'))); }
      pend.clear();
    },
  };
}

let shared = null;
/** Paylaşılan çekirdek (ilk çağrıda kurulur) */
export function sharedKernel() { return (shared ||= createKernel()); }
/** Test / eklenti: paylaşılan çekirdeği değiştirir (null: sonraki çağrıda yeniden kurulur) */
export function setSharedKernel(k) { shared = k; }

// ---------------------------------------------------------------- VSOLID varlığı
/** Yerel (dönüşümsüz) ağ — önbellekli; değiştirilmemelidir */
export function solidMesh(e) { return decodeMesh(e.mesh); }

/** Dünya ağı: _xf, isteğe bağlı üst dönüşüm m (2B afin; blok ekleme) ve Z ötelemesi uygulanmış */
export function solidWorldMesh(e, m = null, zOff = 0) {
  let mesh = xfMesh(solidMesh(e), e._xf || null, 0);
  if (m || zOff) mesh = xfMesh(mesh, m, zOff);
  return mesh;
}

/** Ağdan VSOLID varlığı. props: ortak özellikler (layer, colorIndex, lineType, lineweight…) */
export function makeSolidEntity(mesh, props = {}, history = null) {
  // yeni ağ → eski katının B-rep'i bu ağa ait değildir (brep-solid-model: ağ boolean'ı B-rep'i düşürür)
  const { type: _t, mesh: _m, history: _h, uid: _u, handle: _hd, _xf, ...rest } = stripBrepFields(props) || {};
  const e = { type: VSOLID, layer: '0', colorIndex: 256, ...rest, mesh: encodeMesh(makeMesh(mesh.pos, mesh.tri)) };
  if (history) e.history = { op: history.op, operands: (history.operands || []).filter(Boolean), ...(history.params ? { params: history.params } : {}) };
  return e;
}

/** Ortak özellikler (yeni katıya aktarılacak): katman, renk, çizgi tipi/kalınlığı */
export function styleProps(e) {
  const o = { layer: e?.layer || '0' };
  for (const k of ['colorIndex', 'color', '_hex', 'lineType', 'lineweight', 'lineTypeScale', 'transparency']) if (e?.[k] !== undefined) o[k] = e[k];
  if (o.colorIndex === undefined) o.colorIndex = 256;
  return o;
}

/**
 * Katı bilgileri (dünya koordinatlarında): hacim, alan, üçgen/köşe sayısı, sınır kutusu, kütle merkezi, su geçirmezlik.
 * brep-solid-model: geçerli B-rep varsa hacim / alan / kütle merkezi / sınır kutusu OCCT'nin oluşturma anında ölçtüğü kesin
 * değerlerden (_xf ile dönüştürülmüş; OCCT modülü gerekmez) gelir, `exact` alanında kaynağı ve ataleti durur; dönüştürülemeyen
 * değer (ör. eşit olmayan ölçekte alan) ağdan kalır. Ağ değerleri her zaman `mesh` alanındadır. `brep`: 'none'|'ok'|'stale'|'bad'.
 */
export function solidInfo(e) {
  const m = solidWorldMesh(e);
  const c = checkClosed(m);
  const mesh = { volume: meshVolume(m), area: meshArea(m), bbox: meshBBox(m), centroid: meshCentroid(m) };
  const out = { ...mesh, tris: triCount(m), verts: vertCount(m), closed: c.closed, check: c, mesh, brep: brepState(e), exact: null };
  if (out.brep === 'ok') {
    const x = exactProps(e);
    if (x) {
      out.exact = x;
      out.volume = x.volume;
      if (x.area != null) out.area = x.area;
      if (x.centroid) out.centroid = x.centroid;
      if (x.bbox) out.bbox = x.bbox;
    }
  }
  return out;
}

// ---------------------------------------------------------------- yüksek düzey işlemler (söz döner)
/**
 * Profil nesnesinden ekstrüzyon ağı (REGION'da birden çok dış halka: ayrık katılar tek ağda).
 * @returns {Promise<{mesh, volume, closed, backend}>}
 */
export async function extrudeSolid(e, h, { segments = 64, kernel = sharedKernel() } = {}) {
  const pr = solidProfileOf(e, { segments });
  if (!pr) throw new Error(t('Profil kapalı polyline, daire, elips ya da bölge (REGION) olmalı'));
  const parts = [];
  for (const rings of pr.groups) parts.push(await kernel.run('extrude', { rings, z0: pr.z, h }));
  if (parts.length === 1) return parts[0];
  const mesh = concatMeshes(parts.map((p) => p.mesh));
  const c = checkClosed(mesh);
  return { mesh, volume: meshVolume(mesh), closed: c.closed, check: c, backend: parts[0].backend };
}

/**
 * Profil nesnesinden döndürme ağı. Eksen: p0 → p1 (XY düzleminde), açı radyan (sağ el kuralı).
 * Bölgede yalnız ilk dış halka (deliksiz) döndürülür; delikler için önce ayrı döndürüp CIKAR kullanılmalı.
 */
export async function revolveSolid(e, p0, p1, angle = Math.PI * 2, { segments = 48, kernel = sharedKernel() } = {}) {
  const pr = solidProfileOf(e, { segments: Math.max(16, segments) });
  if (!pr) throw new Error(t('Profil kapalı polyline, daire, elips ya da bölge (REGION) olmalı'));
  const ring = pr.groups[0][0];
  const r = await kernel.run('revolve', { ring, p0: [p0[0], p0[1]], d: [p1[0] - p0[0], p1[1] - p0[1]], angle, seg: segments });
  if (pr.z) { const pos = Float64Array.from(r.mesh.pos); for (let i = 2; i < pos.length; i += 3) pos[i] += pr.z; r.mesh = { pos, tri: r.mesh.tri }; }
  return { ...r, holesIgnored: pr.groups[0].length - 1 + (pr.groups.length - 1) };
}

/** VSOLID varlıkları arasında boolean (dünya ağları). subtract: ilk varlıktan diğerleri çıkarılır. */
export async function booleanSolids(kind, ents, { engine = 'auto', kernel = sharedKernel() } = {}) {
  const meshes = ents.map((e) => solidWorldMesh(e));
  return kernel.run('boolean', { kind, meshes, engine });
}
