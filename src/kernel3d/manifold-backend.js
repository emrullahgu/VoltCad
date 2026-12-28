// Katı çekirdeği (kernel3d) — işlem katmanı ve Manifold arka ucu. Saf mantık, DOM yok; işçide (worker.js) ve satır içinde
// (api.js runInline; Node testleri) aynı kod çalışır.
//
// Arka uçlar:
//   'manifold' : manifold-3d (Apache-2.0, WASM). Bu dalda package.json'a EKLENMEDİ (dalga kuralı: yeni npm bağımlılığı yok);
//                kuruluysa ya da bir eklenti setManifoldModule(mod) ile modülü verirse kullanılır. Manifold her zaman
//                manifold çıktı verir (sembolik pertürbasyon); ağı Float32 tuttuğu için girdi ortak merkeze ötelenir.
//   'js'       : yerleşik BSP boolean (csg.js) + T-kavşak onarımı; Manifold yokken varsayılan, testler bunu sınar.
// Seçim: payload.engine = 'auto' (varsayılan: Manifold varsa o, yoksa js) | 'manifold' | 'js'.
// Manifold sonucu kapalı değilse ya da hata verirse işlem js çekirdeğiyle yinelenir (stats.fallback).
//
// İşlemler (runOp):
//   'boolean' {kind: 'union'|'subtract'|'intersect', meshes: [{pos, tri}], engine?}
//   'extrude' {rings: [[[x,y]…]…], z0, h, taper?}    'revolve' {ring | rings, p0, d, angle, seg}
//   'slice'   {mesh, n, c} → {pos, neg} (parça yoksa null)   'loft' {sections: [{rings, z} | {point, z}]}
//   'primitive' {kind, p, at, rot, seg} (solids.js primitive)
//   'heal'    {mesh}                                   'info' {} → {backends}
// Dönüş: {mesh: {pos: Float64Array, tri: Uint32Array}, volume, closed, check, backend, fallback?}
import { meshVolume, checkClosed, revolveRings, makeMesh, meshBBox, translateMesh, orientOutward, weld } from './mesh.js';
import { csgBoolean, healMesh } from './csg.js';
import { taperRings, sliceMesh, loftRings, primitive, xf3Mesh } from './solids.js';
import { N_ } from '../i18n.js';

let injected = null, wasm = null, tried = false, loadErr = null;

/** Eklenti / test: manifold-3d modülünü (ya da onun varsayılan dışa aktarımı olan fabrika işlevini) verir */
export function setManifoldModule(mod) { injected = mod; wasm = null; tried = false; loadErr = null; }

/** Manifold WASM'ı yükler (bir kez dener). Yoksa null. */
export async function loadManifold() {
  if (wasm || tried) return wasm;
  tried = true;
  try {
    let mod = injected;
    if (!mod) {
      const spec = 'manifold-3d'; // değişkenle: paketleyici çözmeye çalışmaz (bağımlılık değil)
      mod = await import(/* @vite-ignore */ spec);
    }
    const factory = typeof mod === 'function' ? mod : mod.default || mod.Module || mod;
    const w = typeof factory === 'function' ? await factory() : factory;
    w?.setup?.();
    if (!w?.Manifold || !w?.Mesh) throw new Error(N_('Katı modelleme bileşeni (manifold-3d) yüklenemedi'));
    wasm = w;
  } catch (err) { wasm = null; loadErr = String(err?.message || err); }
  return wasm;
}

/** Manifold ile boolean (başarısızsa Error) */
async function manifoldBoolean(kind, meshes) {
  const W = await loadManifold();
  if (!W) throw new Error('Manifold yok: ' + (loadErr || 'yüklenmedi'));
  const bb = meshes.map(meshBBox).filter(Boolean);
  const c = [0, 1, 2].map((k) => (Math.min(...bb.map((b) => b[k])) + Math.max(...bb.map((b) => b[k + 3]))) / 2);
  const live = [];
  const toM = (m) => {
    const l = translateMesh(m, -c[0], -c[1], -c[2]);
    const mesh = new W.Mesh({ numProp: 3, vertProperties: Float32Array.from(l.pos), triVerts: Uint32Array.from(l.tri) });
    mesh.merge?.();
    const man = new W.Manifold(mesh);
    live.push(man);
    const st = typeof man.status === 'function' ? man.status() : 'NoError';
    if (st && st !== 'NoError' && st !== 0 && st?.value !== 0) throw new Error('Manifold girdi hatası: ' + (st?.constructor?.name || st));
    return man;
  };
  try {
    let acc = toM(meshes[0]);
    for (let i = 1; i < meshes.length; i++) {
      const b = toM(meshes[i]);
      acc = kind === 'union' ? (W.Manifold.union ? W.Manifold.union(acc, b) : acc.add(b))
        : kind === 'subtract' ? acc.subtract(b)
          : kind === 'intersect' ? (W.Manifold.intersection ? W.Manifold.intersection(acc, b) : acc.intersect(b))
            : (() => { throw new Error('Bilinmeyen boolean işlemi: ' + kind); })();
      live.push(acc);
    }
    const out = acc.getMesh();
    const np = out.numProp || 3, vp = out.vertProperties, n = vp.length / np;
    const pos = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) { pos[i * 3] = vp[i * np] + c[0]; pos[i * 3 + 1] = vp[i * np + 1] + c[1]; pos[i * 3 + 2] = vp[i * np + 2] + c[2]; }
    return makeMesh(pos, Uint32Array.from(out.triVerts));
  } finally { for (const m of live) { try { m.delete?.(); } catch { /* yok say */ } } }
}

function result(mesh, backend, extra = {}) {
  const check = checkClosed(mesh);
  return { mesh, volume: meshVolume(mesh), closed: check.closed, check, backend, ...extra };
}

/** Tek giriş noktası (işçi ve satır içi) */
export async function runOp(op, p = {}) {
  switch (op) {
    case 'info': {
      const W = await loadManifold();
      return { backends: W ? ['manifold', 'js'] : ['js'], manifold: !!W, error: W ? null : loadErr };
    }
    case 'boolean': {
      const meshes = (p.meshes || []).map((m) => makeMesh(m.pos, m.tri));
      if (meshes.length < 2) throw new Error(N_('Boolean için en az iki katı gerekir'));
      const engine = p.engine || 'auto';
      if (engine !== 'js') {
        try {
          const mm = await manifoldBoolean(p.kind, meshes);
          const r = result(mm, 'manifold');
          if (r.closed) return r;
          if (engine === 'manifold') return r;
        } catch (err) { if (engine === 'manifold') throw err; }
      }
      const r = csgBoolean(p.kind, meshes);
      return result(r.mesh, 'js', engine === 'auto' && wasm ? { fallback: true } : {});
    }
    case 'extrude': {
      let m = taperRings(p.rings, +p.z0 || 0, +p.h, +p.taper || 0);
      if (!checkClosed(m).closed) m = healMesh(m);
      return result(m, 'js');
    }
    case 'revolve': {
      let m = revolveRings(p.rings || [p.ring], p.p0, p.d, p.angle, p.seg || 48);
      if (!checkClosed(m).closed) m = healMesh(m);
      return result(m, 'js');
    }
    case 'slice': {
      const r = sliceMesh(makeMesh(p.mesh.pos, p.mesh.tri), p.n, +p.c);
      return { pos: r.pos && result(r.pos, 'js'), neg: r.neg && result(r.neg, 'js') };
    }
    case 'primitive': {
      const m = primitive(p.kind, p.p, p.seg || 64), [x, y, z] = p.at || [0, 0, 0], a = +p.rot || 0, c = Math.cos(a), s = Math.sin(a);
      return result(xf3Mesh(m, [c, -s, 0, x, s, c, 0, y, 0, 0, 1, z]), 'js');
    }
    case 'loft': return result(loftRings(p.sections), 'js');
    case 'heal': {
      const m = makeMesh(p.mesh.pos, p.mesh.tri);
      let h = orientOutward(weld(m, p.tol || 0));
      if (!checkClosed(h).closed) h = healMesh(h, p.tol || 0);
      return result(h, 'js');
    }
    default: throw new Error('Bilinmeyen katı işlemi: ' + op);
  }
}
