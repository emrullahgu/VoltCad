// Kesin kütle özellikleri (B-rep'li VSOLID) — saf mantık, DOM yok, OCCT gerektirmez (async canlı ölçüm hariç).
// Belge: docs/features/brep-model.md
//
// Kaynak sırası (MASSPROP):
//   1) 'occt'  — OCCT modülü hazırsa dünya B-rep'i (yerel B-rep + _xf) canlı ölçülür: bütün değerler kesin.
//   2) 'cache' — modül yoksa brepInfo.props (oluşturma anında OCCT ile ölçülmüş yerel değerler) _xf ile dönüştürülür.
//                Hacim ve kütle merkezi HER afin dönüşümde kesindir. Alan ve atalet yalnız benzerlik dönüşümünde
//                (öteleme / döndürme / aynalama / eşit ölçek) dönüştürülebilir; sınır kutusu yalnız ötelemede (ve 90°
//                katlarında, eksen boyunca ölçekte). Dönüştürülemeyen değer null döner, arayüz ağ değerine düşer ve modülü önerir.
//   3) ağ    — B-rep yoksa / bayatsa kernel3d solidInfo (üçgen ağı üzerinden).
// Tanımlar (birim yoğunluk ρ = 1): V = ∫dV, C = (1/V)∫r dV, kütle merkezine göre atalet tensörü
//   I = ∫(|r−C|² E − (r−C)(r−C)ᵀ) dV  (OCCT GProp_GProps::MatrixOfInertia ile aynı tanım; köşegen: Ixx = ∫(y²+z²) dV).
import { cachedProps, hasBrep, loadShape, measureShape, applyMatrix } from './entity.js';

const IDENT = [1, 0, 0, 1, 0, 0];
const EPS = 1e-12;

/**
 * 2B afin _xf'in türü:
 *   'identity' | 'translate' | 'rot90' (90° katı döndürme/aynalama + öteleme, ölçeksiz) | 'similar' (benzerlik: döndürme,
 *   aynalama, eşit ölçek) | 'general' (eşit olmayan ölçek, kayma)
 */
export function xfKind(xf) {
  const [a, b, c, d, e, f] = xf || IDENT;
  const t0 = Math.abs(e) < EPS && Math.abs(f) < EPS;
  if (Math.abs(a - 1) < EPS && Math.abs(b) < EPS && Math.abs(c) < EPS && Math.abs(d - 1) < EPS) return t0 ? 'identity' : 'translate';
  // benzerlik: sütunlar dik ve eşit boylu
  const n1 = a * a + b * b, n2 = c * c + d * d, dot = a * c + b * d;
  const sc = Math.max(n1, n2, 1);
  if (Math.abs(n1 - n2) > 1e-12 * sc || Math.abs(dot) > 1e-12 * sc) return 'general';
  const axis = (Math.abs(a) < EPS && Math.abs(d) < EPS) || (Math.abs(b) < EPS && Math.abs(c) < EPS);
  if (axis && Math.abs(n1 - 1) < 1e-12) return 'rot90';
  return 'similar';
}

/** _xf'in 3×3 doğrusal kısmı (Z ekseni √|det| ile ölçeklenir; mesh.js xfMesh ile aynı) ve öteleme */
export function xfLinear(xf) {
  const [a, b, c, d, e, f] = xf || IDENT;
  const s = Math.sqrt(Math.abs(a * d - b * c)) || 1;
  return { L: [a, c, 0, b, d, 0, 0, 0, s], t: [e, f, 0], det: (a * d - b * c) * s, scale: s };
}

const mat3mul = (A, B) => {
  const R = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { let v = 0; for (let k = 0; k < 3; k++) v += A[i * 3 + k] * B[k * 3 + j]; R[i * 3 + j] = v; }
  return R;
};
const transpose = (A) => [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]];

/**
 * Yerel kesin özellikleri _xf ile dünya koordinatlarına taşır (OCCT'siz).
 * @param {{volume, area, centroid, inertia, bbox}} p   yerel (brepInfo.props)
 * @returns {{volume, area: number|null, centroid, inertia: number[]|null, bbox: number[]|null, kind}}
 */
export function transformProps(p, xf) {
  const kind = xfKind(xf);
  const { L, t, det, scale } = xfLinear(xf);
  const absDet = Math.abs(det);
  const c = p.centroid;
  const centroid = c ? [0, 1, 2].map((i) => L[i * 3] * c[0] + L[i * 3 + 1] * c[1] + L[i * 3 + 2] * c[2] + t[i]) : null;
  const volume = p.volume * absDet; // doğrusal dönüşüm hacmi |det| oranında ölçekler (Z: √|det|)
  let area = null, inertia = null, bbox = null;
  if (kind !== 'general') {
    const k = scale; // benzerlik oranı (2B ölçek = Z ölçeği = √|det|)
    area = p.area == null ? null : p.area * k * k;
    if (Array.isArray(p.inertia) && p.inertia.length === 9) {
      // I' = k⁵ · R I Rᵀ  (R = L/k dik; aynalamada da geçerli: I, r ↦ Rr altında R I Rᵀ dönüşür)
      const R = L.map((v) => v / k);
      inertia = mat3mul(mat3mul(R, p.inertia), transpose(R)).map((v) => v * k ** 5);
    }
  }
  // sınır kutusu: eksenlere hizalı dönüşümde (öteleme, 90° katı döndürme/aynalama, eksen boyunca — eşit olsun olmasın — ölçek)
  // köşeler köşelere gider, kutu kesindir; eğik döndürmede kesin kutu dönüştürülemez (null → OCCT ya da ağ)
  const [a, b, c2, d] = xf || IDENT;
  const axis = (Math.abs(b) < EPS && Math.abs(c2) < EPS) || (Math.abs(a) < EPS && Math.abs(d) < EPS);
  if (Array.isArray(p.bbox) && p.bbox.length === 6 && axis) {
    const [x0, y0, z0, x1, y1, z1] = p.bbox;
    const xs = [], ys = [];
    for (const x of [x0, x1]) for (const y of [y0, y1]) { xs.push(L[0] * x + L[1] * y + t[0]); ys.push(L[3] * x + L[4] * y + t[1]); }
    bbox = [Math.min(...xs), Math.min(...ys), z0 * scale, Math.max(...xs), Math.max(...ys), z1 * scale];
  }
  return { volume, area, centroid, inertia, bbox, kind };
}

/**
 * Önbellekten dünya kesin özellikleri (OCCT gerekmez). Geçerli B-rep / önbellek yoksa null.
 * @returns {{volume, area, centroid, inertia, bbox, kind, source: 'cache'}|null}
 */
export function exactProps(e) {
  const p = cachedProps(e);
  if (!p) return null;
  return { ...transformProps(p, e._xf || null), source: 'cache' };
}

/**
 * Canlı kesin ölçüm (OCCT). rt: çalışma zamanı (withScope kullanılır, tutamaçlar bırakılır).
 * Hassasiyet: dünya şekli x ↦ L·x + t, OCCT'ye L·(x − c₀) olarak (c₀: yerel kütle merkezi) yani orijin çevresinde verilir;
 * öteleme (L·c₀ + t) kütle merkezine ve kutuya Float64'te sonradan eklenir. Aksi hâlde UTM ölçeğinde (X ≈ 500000) OCCT'nin
 * orijine göre integralleri atalet tensöründe göreli ~1e-4 sapma üretir (sınamada görüldü). Hacim, alan ve kütle merkezine
 * göre atalet ötelemeden bağımsızdır.
 * @returns {Promise<{volume, area, centroid, inertia, bbox, source: 'occt'}>}
 */
export async function measureExact(rt, e) {
  if (!hasBrep(e)) throw new TypeError('brep');
  return rt.withScope(async (s) => {
    let h = await loadShape(s, e, { world: false });
    const c0 = cachedProps(e)?.centroid || (await measureShape(s, h)).centroid || [0, 0, 0];
    const { L, t } = xfLinear(e._xf || null);
    const Lc = [0, 1, 2].map((i) => L[i * 3] * c0[0] + L[i * 3 + 1] * c0[1] + L[i * 3 + 2] * c0[2]);
    h = await applyMatrix(s, h, [L[0], L[1], L[2], -Lc[0], L[3], L[4], L[5], -Lc[1], L[6], L[7], L[8], -Lc[2]]);
    const p = await measureShape(s, h);
    const off = [Lc[0] + t[0], Lc[1] + t[1], Lc[2] + t[2]];
    return {
      ...p,
      centroid: p.centroid ? p.centroid.map((v, i) => v + off[i]) : null,
      bbox: p.bbox ? p.bbox.map((v, i) => v + off[i % 3]) : null,
      source: 'occt',
    };
  });
}

/**
 * Simetrik 3×3 matrisin özdeğerleri ve özvektörleri (Jacobi dönüşleri). Asal atalet momentleri ve eksenleri için.
 * @returns {{values: number[], vectors: number[][]}}  values artan; vectors[i] birim vektör (values[i]'ninki)
 */
export function symEigen3(M) {
  const A = [[M[0], M[1], M[2]], [M[3], M[4], M[5]], [M[6], M[7], M[8]]];
  const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = Math.abs(A[0][1]) + Math.abs(A[0][2]) + Math.abs(A[1][2]);
    const scale = Math.abs(A[0][0]) + Math.abs(A[1][1]) + Math.abs(A[2][2]) || 1;
    if (off <= 1e-15 * scale) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(A[p][q]) <= 1e-300) continue;
      const theta = (A[q][q] - A[p][p]) / (2 * A[p][q]);
      const tt = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const cs = 1 / Math.sqrt(tt * tt + 1), sn = tt * cs;
      for (let k = 0; k < 3; k++) { const akp = A[k][p], akq = A[k][q]; A[k][p] = cs * akp - sn * akq; A[k][q] = sn * akp + cs * akq; }
      for (let k = 0; k < 3; k++) { const apk = A[p][k], aqk = A[q][k]; A[p][k] = cs * apk - sn * aqk; A[q][k] = sn * apk + cs * aqk; }
      for (let k = 0; k < 3; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = cs * vkp - sn * vkq; V[k][q] = sn * vkp + cs * vkq; }
    }
  }
  const idx = [0, 1, 2].sort((i, j) => A[i][i] - A[j][j]);
  return { values: idx.map((i) => A[i][i]), vectors: idx.map((i) => [V[0][i], V[1][i], V[2][i]]) };
}

/**
 * Atalet tensöründen türetilen değerler: asal momentler/eksenler, dönme yarıçapları (k = √(I/V), ρ = 1).
 * @returns {{principal: number[], axes: number[][], gyration: number[]}|null}
 */
export function inertiaSummary(inertia, volume) {
  if (!Array.isArray(inertia) || inertia.length !== 9 || !(volume > 0)) return null;
  const { values, vectors } = symEigen3(inertia);
  return { principal: values, axes: vectors, gyration: [inertia[0], inertia[4], inertia[8]].map((I) => Math.sqrt(Math.max(0, I) / volume)) };
}
