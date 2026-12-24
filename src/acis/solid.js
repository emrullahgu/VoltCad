// ACIS katısından (3DSOLID / BODY) kapalı üçgen ağı: MASSPROP, CONVTOSOLID ve katı işlemleri (saf mantık, DOM yok).
// Görüntü ağı (doc.js acisMesh) yüzler arasında ince yarıklar bırakabilir; burada bütün yüzler ortak kenar noktalarını kullanır
// (tess.js solid kipi) ve ağ kaynaklanıp T-kavşakları onarılır. Bir yüz bile çözülemezse (spline / NURBS) katı üretilmez:
// eksik yüzlü katının hacmi yanlış olurdu. Belge: docs/features/acis3d.md
import { acisSourceOf, acisToken } from './decrypt.js';
import { loadAcis } from './sat.js';
import { tessellateModel } from './tess.js';
import { entityXf, isAcisEntity } from './doc.js';
import { makeMesh, checkClosed, meshVolume, meshArea, meshMass, meshBBox } from '../kernel3d/mesh.js';
import { isSolid, makeSolidEntity, styleProps } from '../kernel3d/api.js';
import { getSysvar } from '../ext-api.js';
import { healMesh, toleranceOf } from '../kernel3d/csg.js';
import { separateSheets } from '../kernel3d/localcsg.js';
import { t, tn } from '../i18n.js';

/** Hacmi olan ACIS türü mü (bölge ve yüzeyler değil) */
export const isAcisSolid = (e) => (e?.type === '3DSOLID' || e?.type === 'BODY') && isAcisEntity(e);

/** Aynı üç köşeli, ters yönlü üçgen çiftlerini atar (ortak kirişin üstünde iki yüzün de kestiği sıfır kalınlıklı kulak) */
function dropFlaps(m) {
  const T = m.tri, seen = new Map(), dead = new Set();
  for (let i = 0; i < T.length; i += 3) {
    const v = [T[i], T[i + 1], T[i + 2]], k = v.indexOf(Math.min(...v)), a = v[k], b = v[(k + 1) % 3], c = v[(k + 2) % 3];
    const L = seen.get(`${a},${c},${b}`);
    if (L?.length) { dead.add(L.pop()); dead.add(i); continue; }
    const q = `${a},${b},${c}`; if (seen.has(q)) seen.get(q).push(i); else seen.set(q, [i]);
  }
  if (!dead.size) return m;
  const tri = [];
  for (let i = 0; i < T.length; i += 3) if (!dead.has(i)) tri.push(T[i], T[i + 1], T[i + 2]);
  return makeMesh(m.pos, tri);
}

/** Üçgen çorbası → kapalı ağ; kapanmazsa toleransı kademeli büyütür */
export function closeSoup(tri) {
  const m = makeMesh(tri, Uint32Array.from({ length: tri.length / 3 }, (_, i) => i));
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tri.length; i++) { const k = i % 3; if (tri[i] < lo[k]) lo[k] = tri[i]; if (tri[i] > hi[k]) hi[k] = tri[i]; }
  const tol = toleranceOf([...lo, ...hi]);
  let best = null;
  for (const k of [1, 30, 1000]) {
    const r = separateSheets(dropFlaps(healMesh(m, tol * k))), check = checkClosed(r);
    if (!best || check.boundary + check.nonManifold < best.check.boundary + best.check.nonManifold) best = { mesh: r, check };
    if (check.closed) break;
  }
  return best;
}

const cache = new WeakMap(); // varlık → {tok, angle, r}
/**
 * ACIS katısının dünya ağı (_xf uygulanmış). angle: açı adımı, derece.
 * @returns {{mesh, volume, approx: number} | {error: string}}  approx: doğru parçasıyla yaklaşılan kenar sayısı
 */
export function acisSolidMesh(e, { angle = 5 } = {}) {
  if (!isAcisSolid(e)) return { error: t('ACIS katısı değil') };
  const tok = acisToken(e), c = cache.get(e);
  let r = c && c.tok === tok && c.angle === angle ? c.r : null;
  if (!r) {
    r = build(e, angle);
    cache.set(e, { tok, angle, r });
  }
  if (r.error) return r;
  const T = entityXf(e, null, 0);
  if (T.ident) return r;
  const P = r.mesh.pos, pos = new Float64Array(P.length), tri = Uint32Array.from(r.mesh.tri), M = T.M;
  for (let i = 0; i < P.length; i += 3) { pos[i] = M[0] * P[i] + M[2] * P[i + 1] + M[4]; pos[i + 1] = M[1] * P[i] + M[3] * P[i + 1] + M[5]; pos[i + 2] = P[i + 2] * T.zs + T.zOff; }
  if (T.mirror) for (let i = 0; i < tri.length; i += 3) [tri[i + 1], tri[i + 2]] = [tri[i + 2], tri[i + 1]];
  const mesh = { pos, tri };
  return { ...r, mesh, volume: meshVolume(mesh) };
}
function build(e, angle) {
  const src = tryNull(() => acisSourceOf(e));
  if (!src) return { error: t('ACIS verisi bulunamadı') };
  let s;
  try { s = tessellateModel(loadAcis(src), { angle, solid: true }); } catch (err) { return { error: t('ACIS verisi okunamadı ({message})', { message: err?.message || err }) }; }
  const bad = s.report.unsupported + s.report.failed;
  if (bad) return { error: tn('{n} yüz çözülemedi (spline / NURBS yüzey; ayrıntı: ACISRAPOR)', bad) };
  if (!s.tri.length) return { error: t('ACIS verisinde yüz yok') };
  const r = closeSoup(s.tri);
  if (!r.check.closed) return { error: t('yüzler kapalı bir hacim oluşturmuyor ({n} açık kenar)', { n: r.check.boundary + r.check.nonManifold }) };
  return { mesh: r.mesh, volume: meshVolume(r.mesh), approx: s.report.approxEdges };
}
const tryNull = (fn) => { try { return fn(); } catch { return null; } };

// ---------------------------------------------------------------- katı komutlarında ACIS katısı
/** Katı işlemlerinin alabildiği nesne: VSOLID ya da ACIS katısı */
export const isSolidLike = (e) => isSolid(e) || isAcisSolid(e);
const conv = new WeakMap(); // ACIS varlığı → {tok, xf, seg, s}
/**
 * Nesnenin VSOLID karşılığı: VSOLID kendisi, ACIS katısı ağa çevrilmiş geçici varlık (belgeye eklenmez; uid korunur).
 * ACIS verisi çözülemiyorsa nedeniyle hata atar.
 */
export function solidOf(e, segments = getSysvar('VCSOLIDSEG', 64)) {
  if (isSolid(e)) return e;
  const tok = acisToken(e), xf = JSON.stringify(e._xf || null), c = conv.get(e);
  if (c && c.tok === tok && c.xf === xf && c.seg === segments) return c.s;
  const r = acisSolidMesh(e, { angle: Math.min(30, 360 / segments) });
  if (r.error) throw new Error(t('{type} katıya çevrilemedi: {error}', { type: e.type, error: r.error }));
  const s = makeSolidEntity(r.mesh, styleProps(e), { op: 'import', operands: [e.uid] });
  if (e.uid) s.uid = e.uid;
  conv.set(e, { tok, xf, seg: segments, s });
  return s;
}
/** Sonuç iletisi eki: kaç ACIS katısı ağa çevrildi */
export const acisNote = (ents) => { const n = ents.filter(isAcisSolid).length; return n ? tn(' — {n} ACIS katısı üçgen ağına çevrildi (eğri yüzeyler çokgenle yaklaşık)', n) : ''; };

/**
 * ACIS katısının kütle özellikleri. İki açı adımındaki ağ değerleri açının karesiyle azalan hatayı götürecek biçimde birleştirilir
 * (Richardson: (4·P(θ/2) − P(θ)) / 3); düz yüzlü katıda ağ zaten kesindir.
 * @returns {{volume, area, centroid, inertia, bbox, closed: true, approx}}  çözülemezse hata atar
 */
export function acisProps(e, angle = 9) {
  const of = (a) => { const r = acisSolidMesh(e, { angle: a }); if (r.error) throw new Error(r.error); return { r, v: meshVolume(r.mesh), a: meshArea(r.mesh), m: meshMass(r.mesh), b: meshBBox(r.mesh) }; };
  const A = of(angle), B = of(angle / 2), mix = (x, y) => (4 * y - x) / 3, V = mix(A.v, B.v);
  const centroid = [0, 1, 2].map((k) => B.m.centroid[k] + (B.m.centroid[k] - A.m.centroid[k]) / 3);
  return { volume: V, area: mix(A.a, B.a), centroid, inertia: B.m.inertia.map((v, i) => mix(A.m.inertia[i], v)), bbox: B.b, closed: true, approx: B.r.approx };
}
