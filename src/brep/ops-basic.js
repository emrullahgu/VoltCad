// Kesin temel işlemler (kernel3d-occt-backend, Dalga 4C): OCCT ile boolean, ağ ↔ B-rep köprüsü, kesin yay/daire kenarlı
// profilden ekstrüzyon ve döndürme. Saf mantık, DOM yok; OCCT çağrıları yalnız çalışma zamanı (src/brep/runtime.js) ya da
// onun withScope kapsamı (`s`) üzerinden yapılır. Belge: docs/features/kernel3d-occt.md
//
// Modül indirme burada YAPILMAZ: ensureOcct() yalnız yerel önbellekten yükler (rt.tryEnsure({interactive: false})). Modül
// kurulu değilse ExactOpError('UNAVAILABLE') atılır; çağıran (src/ext/solid3d.js, kernel3d 'occt' motoru) ağ (mesh)
// çekirdeğine düşer ve kullanıcıyı OCCT komutuna yönlendirir.
//
// Hassasiyet: işlenenler önce ortak, TAMSAYIYA yuvarlanmış bir merkeze (c) ötelenir; işlem orijin çevresinde yapılır ve sonuç
// +c ile geri taşınır (OCCT konum dönüşümü, kayıpsız). Tamsayı merkez sayesinde x − c ve (x − c) + c çıkarmaları UTM ölçeğinde
// (X ≈ 500000) de kesindir (Sterbenz); OCCT'nin mutlak toleransları (1e-7) koordinat büyüklüğünden etkilenmez.
import { N_ } from '../i18n.js';
import { solidFromShape, loadShape, hasBrep } from './entity.js';
import { bulgeArcMid } from '../kernel3d/profile.js';
import { meshBBox, checkClosed, makeMesh, decodeMesh } from '../kernel3d/mesh.js';

export const OPS_ERR = Object.freeze({
  UNAVAILABLE: 'UNAVAILABLE', // OCCT modülü kurulu değil / yüklenemedi
  BOOLEAN_FAILED: 'BOOLEAN_FAILED', // OCCT işlemi hata verdi ya da geçersiz şekil üretti
  TOO_LARGE: 'TOO_LARGE', // ağ → B-rep köprüsü için üçgen sayısı sınırı aşıldı
  BAD_PROFILE: 'BAD_PROFILE', // profilden yüz kurulamadı
  BAD_KIND: 'BAD_KIND',
});

const MESSAGES = {
  UNAVAILABLE: N_('B-rep modülü (OCCT) kurulu değil'),
  BOOLEAN_FAILED: N_('OCCT işlemi başarısız: {detail}'),
  TOO_LARGE: N_('ağ çok büyük ({n} üçgen; sınır {max})'),
  BAD_PROFILE: N_('profilden kesin yüz kurulamadı: {detail}'),
  BAD_KIND: N_('Bilinmeyen boolean işlemi: {detail}'),
};

/** Ağdan B-rep'e çevrilebilecek en çok üçgen (üçgen başına bir yüz; dikiş süresi üçgen sayısıyla büyür) */
export const MAX_MESH_TRIS = 20000;
/** Ağ → B-rep dikiş toleransı (göreli: ağ köşegeni × bu değer; en az 1e-9) */
export const SEW_REL_TOL = 1e-9;

export class ExactOpError extends Error {
  constructor(code, params = {}, cause = null) {
    super(fill(MESSAGES[code] || MESSAGES.BOOLEAN_FAILED, params));
    this.name = 'ExactOpError';
    this.code = code;
    this.params = params;
    if (cause) this.cause = cause;
  }
}
function fill(s, p) { return String(s).replace(/\{(\w+)\}/g, (m, k) => (p && p[k] != null ? String(p[k]) : m)); }

/** Hata → kısa neden metni (arayüz dilinde; tr verilmezse Türkçe) */
export function describeExactError(err, tr = null) {
  if (err?.name === 'ExactOpError' && MESSAGES[err.code]) return tr ? tr(MESSAGES[err.code], err.params || {}) : fill(MESSAGES[err.code], err.params || {});
  if (err?.name === 'BrepRuntimeError' && typeof err.describe === 'function') return err.describe(tr);
  return String(err?.message || err);
}

/** OCCT hatasını BOOLEAN_FAILED'e sar (ExactOpError olduğu gibi geçer) */
function wrapOcct(err) {
  if (err?.name === 'ExactOpError') return err;
  if (err?.name === 'BrepRuntimeError' && ['NO_CONSENT', 'UNSUPPORTED', 'LOAD_FAILED', 'OFFLINE', 'INTEGRITY', 'SIGNATURE', 'TERMINATED'].includes(err.code)) {
    return new ExactOpError(OPS_ERR.UNAVAILABLE, {}, err);
  }
  return new ExactOpError(OPS_ERR.BOOLEAN_FAILED, { detail: String(err?.message || err) }, err);
}

// ---------------------------------------------------------------- çalışma zamanı
/**
 * OCCT hazır mı? İndirme SORULMAZ: yalnız yerel önbellekten yüklenir.
 * @returns {Promise<{ok: true}|{ok: false, error}>}
 */
export async function ensureOcct(rt) {
  if (!rt) return { ok: false, error: new ExactOpError(OPS_ERR.UNAVAILABLE) };
  if (rt.state === 'ready') return { ok: true };
  try {
    const r = await rt.tryEnsure({ interactive: false });
    return r?.ok ? { ok: true } : { ok: false, error: new ExactOpError(OPS_ERR.UNAVAILABLE, {}, r?.error || null) };
  } catch (err) { return { ok: false, error: new ExactOpError(OPS_ERR.UNAVAILABLE, {}, err) }; }
}

// ---------------------------------------------------------------- yardımcılar
const V3 = (x, y, z) => ({ x, y, z });
const ZDIR = V3(0, 0, 1);
const VALID_KINDS = new Set(['union', 'subtract', 'intersect']);

/** Sınır kutularının ortak merkezi, tamsayıya yuvarlanmış (öteleme çıkarmaları kesin kalsın) */
export function commonCenter(bboxes) {
  const bb = (bboxes || []).filter((b) => Array.isArray(b) && b.length === 6 && b.every(Number.isFinite));
  if (!bb.length) return [0, 0, 0];
  return [0, 1, 2].map((k) => Math.round((Math.min(...bb.map((b) => b[k])) + Math.max(...bb.map((b) => b[k + 3]))) / 2));
}
const isZero = (c) => !c || (c[0] === 0 && c[1] === 0 && c[2] === 0);

/**
 * Üçgen ağı → OCCT katısı (üçgen başına düzlemsel yüz, dikiş, katılaştırma; eş düzlemli komşu yüzler birleştirilir).
 * Ağ çokyüzlüsü kayıpsız temsil edilir: hacim ağ hacmiyle aynıdır (eğri yüzeyler kesinleşmez — onlar için B-rep'li katı).
 * @param {object} s     kapsam / çalışma zamanı
 * @param {{pos, tri}} mesh  Float64 köşeler (dünya)
 * @param {{offset?: number[], maxTris?: number}} [o]  offset: köşelerden çıkarılacak öteleme
 */
export async function meshToShape(s, mesh, { offset = null, maxTris = MAX_MESH_TRIS } = {}) {
  const P = mesh.pos, T = mesh.tri, n = T.length / 3;
  if (!n) throw new ExactOpError(OPS_ERR.BOOLEAN_FAILED, { detail: 'empty mesh' });
  if (n > maxTris) throw new ExactOpError(OPS_ERR.TOO_LARGE, { n, max: maxTris });
  const [ox, oy, oz] = offset || [0, 0, 0];
  const v = (i) => V3(P[i * 3] - ox, P[i * 3 + 1] - oy, P[i * 3 + 2] - oz);
  const bb = meshBBox(mesh);
  const diag = bb ? Math.hypot(bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]) : 1;
  const tol = Math.max(1e-9, diag * SEW_REL_TOL);
  const faces = [];
  for (let i = 0; i < T.length; i += 3) {
    const a = T[i], b = T[i + 1], c = T[i + 2];
    if (a === b || b === c || a === c) continue;
    try { faces.push(await s.call('buildTriFace', v(a), v(b), v(c))); } catch { /* yozlaşmış (sıfır alanlı) üçgen: atlanır */ }
  }
  let h = await s.call('sewAndSolidify', faces, tol);
  try { h = await s.call('unifySameDomain', h); } catch { /* birleştirilemezse üçgen yüzlerle sürer */ }
  return h;
}

/** Kesin halka → OCCT teli (z düzleminde; offset çıkarılır) */
export async function loopWire(s, loop, z, offset = null) {
  const [ox, oy, oz] = offset || [0, 0, 0];
  const zz = z - oz;
  if (loop.kind === 'circle') {
    if (!(loop.r > 0)) throw new ExactOpError(OPS_ERR.BAD_PROFILE, { detail: 'r' });
    return s.call('makeWire', [await s.call('makeCircleEdge', V3(loop.cx - ox, loop.cy - oy, zz), ZDIR, loop.r)]);
  }
  if (loop.kind === 'ellipse') {
    const major = Math.hypot(loop.mx, loop.my), ratio = Math.abs(loop.ratio || 1);
    if (!(major > 0) || !(ratio > 0)) throw new ExactOpError(OPS_ERR.BAD_PROFILE, { detail: 'ellipse' });
    const c = V3(loop.cx - ox, loop.cy - oy, zz);
    if (Math.abs(ratio - 1) < 1e-12) return s.call('makeWire', [await s.call('makeCircleEdge', c, ZDIR, major)]);
    const [M, m] = ratio > 1 ? [major * ratio, major] : [major, major * ratio];
    const xd = ratio > 1 ? V3(-loop.my / major, loop.mx / major, 0) : V3(loop.mx / major, loop.my / major, 0);
    return s.call('makeWire', [await s.call('makeEllipseArc', c, ZDIR, M, m, 0, 2 * Math.PI, xd)]);
  }
  const pts = loop.pts || [];
  const n = pts.length;
  if (n < 2 || (n === 2 && !pts[0].b && !pts[1].b)) throw new ExactOpError(OPS_ERR.BAD_PROFILE, { detail: 'loop' });
  const edges = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    const a = V3(p.x - ox, p.y - oy, zz), b = V3(q.x - ox, q.y - oy, zz);
    if (p.b) {
      const [mx, my] = bulgeArcMid(p, q, p.b);
      edges.push(await s.call('makeArcEdge', a, V3(mx - ox, my - oy, zz), b));
    } else edges.push(await s.call('makeLineEdge', a, b));
  }
  return s.call('makeWire', edges);
}

/** Kesin halkadan düzlemsel yüz */
export async function loopFace(s, loop, z, offset = null) {
  try { return await s.call('makeFace', await loopWire(s, loop, z, offset)); } catch (err) {
    throw err?.name === 'ExactOpError' ? err : new ExactOpError(OPS_ERR.BAD_PROFILE, { detail: String(err?.message || err) }, err);
  }
}

/** Bileşik içinde tek katı varsa o katı; yoksa şeklin kendisi */
export async function singleSolid(s, h) {
  try {
    if ((await s.call('getShapeType', h)) === 'compound') {
      const solids = await s.call('getSubShapes', h, 'solid');
      if (solids.length === 1) return solids[0];
    }
  } catch { /* olduğu gibi */ }
  return h;
}

/** Şekil boş mu (katısı yok ya da hacmi sıfır) */
export async function isEmptyShape(s, h) {
  try {
    const n = await s.call('subShapeCount', h, 'solid');
    if (!n) return true;
    return !(Math.abs(await s.call('getVolume', h)) > 0);
  } catch { return true; }
}

/** Sonuç geçerli mi; değilse bir kez onarmayı dener; olmazsa BOOLEAN_FAILED */
async function validated(s, h, what) {
  let ok = false;
  try { ok = await s.call('isValid', h); } catch { ok = false; }
  if (ok) return h;
  try {
    const f = await s.call('fixShape', h);
    if (await s.call('isValid', f)) return f;
  } catch { /* aşağıda */ }
  throw new ExactOpError(OPS_ERR.BOOLEAN_FAILED, { detail: `${what}: isValid = false` });
}

/**
 * Boolean (tutamaçlar). union: A ∪ (B…) · subtract: (A birleşimi) − B… · intersect: A ∩ … (sırayla)
 * Hata ve geçersiz sonuç → ExactOpError(BOOLEAN_FAILED).
 */
export async function booleanShapes(s, kind, A, B = []) {
  if (!VALID_KINDS.has(kind)) throw new ExactOpError(OPS_ERR.BAD_KIND, { detail: kind });
  try {
    let r;
    if (kind === 'union') {
      const all = [...A, ...B];
      r = all.length === 1 ? all[0] : all.length === 2 ? await s.call('fuse', all[0], all[1]) : await s.call('fuseAll', all);
    } else if (kind === 'subtract') {
      const base = A.length === 1 ? A[0] : await s.call('fuseAll', A);
      r = B.length === 1 ? await s.call('cut', base, B[0]) : await s.call('cutAll', base, B);
    } else {
      const all = [...A, ...B];
      r = all[0];
      for (let i = 1; i < all.length; i++) r = await s.call('common', r, all[i]);
    }
    if (await isEmptyShape(s, r)) return { shape: r, empty: true };
    r = await validated(s, await singleSolid(s, r), kind);
    return { shape: r, empty: false };
  } catch (err) { throw wrapOcct(err); }
}

/**
 * Kesin profil (kernel3d/profile.js exactProfileOf) → ekstrüzyon katısı. Delikler kendi halkalarından taşırılmış prizmalarla
 * çıkarılır (eş düzlemli kapak yüzü olmasın); birden çok dış halka birleştirilir.
 */
export async function extrudeProfileShape(s, prof, h, offset = null) {
  if (!(Math.abs(h) > 0)) throw new ExactOpError(OPS_ERR.BAD_PROFILE, { detail: 'h = 0' });
  const z = prof.z || 0, H = Math.abs(h);
  const parts = [];
  try {
    for (const g of prof.groups) {
      let solid = await s.call('extrude', await loopFace(s, g[0], z, offset), 0, 0, h);
      const tools = [];
      for (const hole of g.slice(1)) tools.push(await s.call('extrude', await loopFace(s, hole, z - H, offset), 0, 0, 3 * H));
      if (tools.length) solid = await singleSolid(s, tools.length === 1 ? await s.call('cut', solid, tools[0]) : await s.call('cutAll', solid, tools));
      parts.push(solid);
    }
    const r = parts.length === 1 ? parts[0] : await singleSolid(s, await s.call('fuseAll', parts));
    return await validated(s, r, 'extrude');
  } catch (err) { throw err?.name === 'ExactOpError' ? err : wrapOcct(err); }
}

/**
 * Kesin profil → döndürme katısı. Eksen p0 + t·d (XY düzleminde, profil yüksekliğinde), açı radyan (sağ el kuralı).
 * Delikler de döndürülüp çıkarılır (ağ yolunun aksine yok sayılmaz); kısmi açıda delik katısı iki uçtan taşırılır.
 */
export async function revolveProfileShape(s, prof, p0, d, angle, offset = null) {
  const [ox, oy, oz] = offset || [0, 0, 0];
  const z = prof.z || 0;
  const len = Math.hypot(d[0], d[1]);
  if (!(len > 0)) throw new ExactOpError(OPS_ERR.BAD_PROFILE, { detail: 'axis' });
  const axis = { point: V3(p0[0] - ox, p0[1] - oy, z - oz), direction: V3(d[0] / len, d[1] / len, 0) };
  const TAU = 2 * Math.PI, full = Math.abs(angle) >= TAU - 1e-12;
  const a = full ? TAU : angle;
  const delta = 1e-3, sg = Math.sign(angle) || 1;
  const parts = [];
  try {
    for (const g of prof.groups) {
      let solid = await s.call('revolve', await loopFace(s, g[0], z, offset), axis, a);
      const tools = [];
      for (const hole of g.slice(1)) {
        let f = await loopFace(s, hole, z, offset), ha = a;
        if (!full) {
          if (Math.abs(a) + 2 * delta < TAU) { f = await s.call('rotate', f, axis, -sg * delta); ha = a + 2 * sg * delta; } else ha = TAU;
        }
        tools.push(await s.call('revolve', f, axis, ha));
      }
      if (tools.length) solid = await singleSolid(s, tools.length === 1 ? await s.call('cut', solid, tools[0]) : await s.call('cutAll', solid, tools));
      parts.push(solid);
    }
    const r = parts.length === 1 ? parts[0] : await singleSolid(s, await s.call('fuseAll', parts));
    if (await isEmptyShape(s, r)) throw new ExactOpError(OPS_ERR.BAD_PROFILE, { detail: 'empty' });
    return await validated(s, r, 'revolve');
  } catch (err) { throw err?.name === 'ExactOpError' ? err : wrapOcct(err); }
}

/** Orijine ötelenmiş sonuç şeklini +c ile geri taşıyıp B-rep'li VSOLID'e çevirir */
async function toEntity(s, h, c, props, history, segments) {
  const hh = isZero(c) ? h : await s.call('translate', h, c[0], c[1], c[2]);
  return solidFromShape(s, hh, props, history, { segments });
}

const profBBox = (prof) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const g of prof.groups) for (const l of g) for (const q of l.ring || []) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
  return Number.isFinite(x0) ? [x0, y0, prof.z || 0, x1, y1, prof.z || 0] : null;
};

// ---------------------------------------------------------------- yüksek düzey (rt)
/**
 * VSOLID varlıkları arasında kesin boolean. B-rep'li işlenen kayıtlı B-rep'iyle (dünya: _xf uygulanmış), B-rep'siz işlenen
 * dünya ağından çevrilerek girer. subtract: A (birden çoksa birleşimi) − B.
 * @param {object} rt   OCCT çalışma zamanı
 * @param {'union'|'subtract'|'intersect'} kind
 * @param {object[]} A  varlıklar
 * @param {object[]} B  (subtract) çıkarılacaklar
 * @param {{props?, history?, segments?, worldMesh: (e)=>{pos,tri}}} o  worldMesh: kernel3d/api.js solidWorldMesh
 * @returns {Promise<{entity: object|null, empty: boolean, volume: number, backend: 'occt', converted: number}>}
 */
export async function exactBooleanEntities(rt, kind, A, B = [], { props = {}, history = null, segments, worldMesh, maxTris = MAX_MESH_TRIS } = {}) {
  if (!VALID_KINDS.has(kind)) throw new ExactOpError(OPS_ERR.BAD_KIND, { detail: kind });
  const ready = await ensureOcct(rt);
  if (!ready.ok) throw ready.error;
  const all = [...A, ...B];
  const meshes = all.map((e) => (hasBrep(e) ? null : worldMesh(e)));
  const boxes = all.map((e, i) => (meshes[i] ? meshBBox(meshes[i]) : worldBBoxOf(e, worldMesh)));
  const c = commonCenter(boxes);
  try {
    return await rt.withScope(async (s) => {
      const load = async (e, i) => {
        if (!meshes[i]) {
          let h = await loadShape(s, e, { world: true });
          if (!isZero(c)) h = await s.call('translate', h, -c[0], -c[1], -c[2]);
          return h;
        }
        return meshToShape(s, meshes[i], { offset: c, maxTris });
      };
      const hA = [], hB = [];
      for (let i = 0; i < all.length; i++) (i < A.length ? hA : hB).push(await load(all[i], i));
      const r = await booleanShapes(s, kind, hA, hB);
      if (r.empty) return { entity: null, empty: true, volume: 0, backend: 'occt', converted: meshes.filter(Boolean).length };
      const entity = await toEntity(s, r.shape, c, props, history, segments);
      return { entity, empty: false, volume: entity.brepInfo.props.volume, backend: 'occt', converted: meshes.filter(Boolean).length };
    });
  } catch (err) { throw wrapOcct(err); }
}
function worldBBoxOf(e, worldMesh) {
  try { return meshBBox(worldMesh(e)); } catch { return null; }
}

/**
 * Kesin profilden ekstrüzyon varlığı.
 * @param {object} prof  exactProfileOf sonucu
 */
export async function exactExtrudeEntity(rt, prof, h, { props = {}, history = null, segments } = {}) {
  const ready = await ensureOcct(rt);
  if (!ready.ok) throw ready.error;
  const bb = profBBox(prof);
  const c = commonCenter([bb]);
  try {
    return await rt.withScope(async (s) => {
      const shape = await extrudeProfileShape(s, prof, h, c);
      const entity = await toEntity(s, shape, c, props, history, segments);
      return { entity, volume: entity.brepInfo.props.volume, backend: 'occt' };
    });
  } catch (err) { throw err?.name === 'ExactOpError' ? err : wrapOcct(err); }
}

/** Kesin profilden döndürme varlığı (p0, p1: eksen noktaları [x,y]; angle radyan) */
export async function exactRevolveEntity(rt, prof, p0, p1, angle, { props = {}, history = null, segments } = {}) {
  const ready = await ensureOcct(rt);
  if (!ready.ok) throw ready.error;
  const bb = profBBox(prof);
  const c = commonCenter([bb]);
  c[2] = 0; // eksen profil yüksekliğinde; Z ötelemesi gerekmez
  try {
    return await rt.withScope(async (s) => {
      const shape = await revolveProfileShape(s, prof, p0, [p1[0] - p0[0], p1[1] - p0[1]], angle, c);
      const entity = await toEntity(s, shape, c, props, history, segments);
      return { entity, volume: entity.brepInfo.props.volume, backend: 'occt' };
    });
  } catch (err) { throw err?.name === 'ExactOpError' ? err : wrapOcct(err); }
}

// ---------------------------------------------------------------- kernel3d 'occt' motoru (ağ girdisi)
/**
 * Ağ girdili boolean (kernel3d runOp sözleşmesi): ağlar B-rep'e çevrilir, OCCT'de işlenir, sonuç üçgenlenir.
 * @returns {Promise<{mesh, volume, closed, check, backend: 'occt', brep: string|null, brepProps: object|null}>}
 */
export async function booleanMeshes(rt, kind, meshes, { segments, maxTris = MAX_MESH_TRIS } = {}) {
  if (!VALID_KINDS.has(kind)) throw new ExactOpError(OPS_ERR.BAD_KIND, { detail: kind });
  const ready = await ensureOcct(rt);
  if (!ready.ok) throw ready.error;
  const c = commonCenter(meshes.map(meshBBox));
  try {
    return await rt.withScope(async (s) => {
      const hs = [];
      for (const m of meshes) hs.push(await meshToShape(s, m, { offset: c, maxTris }));
      const r = await booleanShapes(s, kind, hs.slice(0, 1), hs.slice(1));
      if (r.empty) {
        const mesh = makeMesh(new Float64Array(0), new Uint32Array(0));
        const check = checkClosed(mesh);
        return { mesh, volume: 0, closed: false, check: { ...check, closed: false }, backend: 'occt', brep: null, brepProps: null };
      }
      const e = await toEntity(s, r.shape, c, {}, null, segments);
      const mesh = decodeMesh(e.mesh);
      const check = checkClosed(mesh);
      return { mesh: { pos: Float64Array.from(mesh.pos), tri: Uint32Array.from(mesh.tri) }, volume: e.brepInfo.props.volume, closed: check.closed, check, backend: 'occt', brep: e.brep, brepProps: e.brepInfo.props };
    });
  } catch (err) { throw wrapOcct(err); }
}

/**
 * kernel3d/manifold-backend.js setOcctEngine için motor işlevi: (op, payload) → sonuç. Yalnız 'boolean'.
 * @param {object|(() => object)} rt  çalışma zamanı ya da onu veren işlev
 */
export function createOcctEngine(rt, o = {}) {
  const get = typeof rt === 'function' ? rt : () => rt;
  return async (op, p) => {
    if (op !== 'boolean') throw new ExactOpError(OPS_ERR.BAD_KIND, { detail: op });
    return booleanMeshes(get(), p.kind, p.meshes, o);
  };
}
