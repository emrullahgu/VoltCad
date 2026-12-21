// Katı çekirdeği (kernel3d) — 2B nesneden katı profili (halkalar). Saf mantık, DOM yok.
//   Kapalı LWPOLYLINE / 2B POLYLINE (yaylı), CIRCLE: model3d.profileOf (OCS Z=−1 aynası dahil)
//   ELLIPSE (tam), REGION (yerel bölge; birden çok dış halka ve delik): halkalar dış + delik gruplarına ayrılır
// Dönüş: {groups: [[dış, delik…]…] ([x,y] dizileri), z: taban yüksekliği (WCS)} ya da null.
// Kesin profil (kernel3d-occt-backend, Dalga 4C): exactProfileOf aynı grupları yay (bulge), daire ve elips bilgisi
// KORUNARAK verir; OCCT arka ucu (src/brep/ops-basic.js) bunlardan kesin yay/daire kenarlı yüz kurar.
import { profileOf, isProfile, getElevation } from '../model3d.js';
import { isNativeRegion, regionLoops } from '../region.js';
import { ringArea } from './mesh.js';

const TAU = Math.PI * 2;

/** Yaylı halka ({x,y,b}) → [x,y] noktaları (tam daire başına seg bölüm) */
export function flattenBulgeLoop(loop, seg = 64) {
  const out = [];
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const p = loop[i], q = loop[(i + 1) % n], b = +(p.b ?? p.bulge ?? 0) || 0;
    out.push([p.x, p.y]);
    if (Math.abs(b) < 1e-12) continue;
    const th = 4 * Math.atan(b), dx = q.x - p.x, dy = q.y - p.y, ch = Math.hypot(dx, dy);
    if (ch < 1e-15) continue;
    const r = ch / (2 * Math.sin(th / 2)), h = r * Math.cos(th / 2);
    const cx = (p.x + q.x) / 2 - (h * dy) / ch, cy = (p.y + q.y) / 2 + (h * dx) / ch;
    const a0 = Math.atan2(p.y - cy, p.x - cx), R = Math.abs(r);
    const k = Math.max(2, Math.ceil((Math.abs(th) / TAU) * seg));
    for (let j = 1; j < k; j++) { const a = a0 + (th * j) / k; out.push([cx + R * Math.cos(a), cy + R * Math.sin(a)]); }
  }
  return out;
}

/** Nokta halkanın içinde mi (çift-tek kuralı) */
export function pointInRing(pt, r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/**
 * Halkaları dış halka + delik gruplarına ayırır: iç içelik derinliği çift olan halka dıştır, tek olan en yakın
 * kapsayıcısının deliğidir (yönden bağımsız; ada içinde ada desteklenir).
 */
export function groupRings(rings) {
  const rs = rings.filter((r) => r.length >= 3 && Math.abs(ringArea(r)) > 0);
  const area = rs.map((r) => Math.abs(ringArea(r)));
  const parent = rs.map((r, i) => {
    let best = -1;
    for (let j = 0; j < rs.length; j++) {
      if (j === i || area[j] <= area[i]) continue;
      if (pointInRing(probe(r), rs[j]) && (best < 0 || area[j] < area[best])) best = j;
    }
    return best;
  });
  const depth = rs.map((_, i) => { let d = 0; for (let p = parent[i]; p >= 0; p = parent[p]) d++; return d; });
  const groups = [];
  const gi = new Map();
  rs.forEach((r, i) => { if (depth[i] % 2 === 0) { gi.set(i, groups.length); groups.push([r]); } });
  rs.forEach((r, i) => { if (depth[i] % 2 === 1 && gi.has(parent[i])) groups[gi.get(parent[i])].push(r); });
  return groups;
}
/** Halkanın kesin iç noktası yerine kenar orta noktası yakınında bir nokta (kapsama testi için yeterli) */
function probe(r) { const a = r[0], b = r[1]; return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; }

/** Katı profili olabilir mi */
export const isSolidProfile = (e) => isProfile(e) || isNativeRegion(e) || (e?.type === 'ELLIPSE' && isFullEllipse(e));
function isFullEllipse(e) { const s = e.startAngle ?? 0, t = e.endAngle ?? TAU; return Math.abs(Math.abs(t - s) - TAU) < 1e-9 || (Math.abs(s) < 1e-12 && Math.abs(t) < 1e-12); }

/** Nesneden profil grupları ve taban Z'si */
export function solidProfileOf(e, { segments = 64 } = {}) {
  if (!e) return null;
  if (isProfile(e)) {
    const p = profileOf(e, { segments });
    if (!p) return null;
    return { groups: [[p.pts.map((q) => [q[0], q[1]])]], z: p.z || 0 };
  }
  if (isNativeRegion(e)) {
    const rings = regionLoops(e).map((lp) => flattenBulgeLoop(lp, segments));
    const groups = groupRings(rings);
    return groups.length ? { groups, z: +e.elevation || 0 } : null;
  }
  if (e.type === 'ELLIPSE' && isFullEllipse(e)) {
    // küçük eksen = N × büyük eksen · oran (N = ekstrüzyon yönü; Z = −1 ise yön döner)
    const c = e.center, M = e.majorAxisEndPoint, k = (e.axisRatio || 1) * (e.extrusionDirection?.z < -0.5 ? -1 : 1);
    const ring = [];
    const n = Math.max(8, Math.ceil(segments / 4) * 4);
    for (let i = 0; i < n; i++) { const t = (TAU * i) / n; ring.push([c.x + M.x * Math.cos(t) - M.y * k * Math.sin(t), c.y + M.y * Math.cos(t) + M.x * k * Math.sin(t)]); }
    return { groups: [[ring]], z: c.z || 0 };
  }
  return null;
}

// ---------------------------------------------------------------- kesin profil (bulge bilgisi korunur)
/**
 * Yaylı kenarın (p → q, bulge b = tan(θ/4); b > 0: saat yönü tersi) yay orta noktası. Merkez kirişin solunda (b > 0) olduğu
 * için yay orta noktası kirişin sağındadır: M + (dy, −dx)/|pq| · s, sagitta s = b·|pq|/2. (flattenBulgeLoop ile aynı geometri.)
 * @returns {[number, number]}
 */
export function bulgeArcMid(p, q, b) {
  const dx = q.x - p.x, dy = q.y - p.y, ch = Math.hypot(dx, dy);
  const s = (b * ch) / 2;
  return [(p.x + q.x) / 2 + (ch ? (dy / ch) * s : 0), (p.y + q.y) / 2 - (ch ? (dx / ch) * s : 0)];
}

/** Yaylı halkayı temizler: ardışık çakışan köşeler (tol içinde) atılır; düz sayılacak küçük bulge 0 olur */
function cleanBulgeLoop(loop, tol) {
  const out = [];
  for (const p of loop) {
    const q = { x: +p.x, y: +p.y, b: +(p.b ?? p.bulge ?? 0) || 0 };
    if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) return null;
    const last = out[out.length - 1];
    if (last && Math.hypot(q.x - last.x, q.y - last.y) <= tol) { if (!last.b) last.b = q.b; continue; }
    out.push(q);
  }
  while (out.length > 1 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) <= tol) {
    const l = out.pop();
    if (!out[out.length - 1].b && l.b) out[out.length - 1].b = l.b;
  }
  for (const p of out) if (Math.abs(p.b) < 1e-9) p.b = 0; // geometry.js bulgePts eşiği
  return out;
}

/**
 * Nesneden KESİN profil grupları: solidProfileOf ile aynı seçim ve gruplama, ama halkalar örneklenmez.
 *   halka: {kind: 'bulge', pts: [{x, y, b}…]} (kenar i: pts[i] → pts[i+1], bulge pts[i].b; kapalı)
 *        | {kind: 'circle', cx, cy, r}
 *        | {kind: 'ellipse', cx, cy, mx, my, ratio}   (mx, my: büyük yarı eksen vektörü; ratio = küçük/büyük, işaretsiz)
 *   ring:  aynı halkanın [x,y] örneklemesi (gruplama ve ağ yedeği için; solidProfileOf ile aynı)
 * OCS Z = −1 (aynalı) daire / polyline: x aynalanır ve bulge işareti çevrilir (model3d.profileOf ile aynı WCS geometrisi).
 * @returns {{groups: Array<Array<{kind, ring}>>, z: number}|null}
 */
export function exactProfileOf(e, { segments = 64 } = {}) {
  if (!e) return null;
  if (isProfile(e)) {
    const base = profileOf(e, { segments });
    if (!base) return null;
    const fx = e.extrusionDirection && e.extrusionDirection.z < -0.5 ? -1 : 1;
    const ring = base.pts.map((q) => [q[0], q[1]]);
    if (e.type === 'CIRCLE') return { groups: [[{ kind: 'circle', cx: fx * e.center.x, cy: e.center.y, r: +e.radius, ring }]], z: base.z || 0 };
    let v = (e.vertices || []).filter((q) => !(q.flag & 16));
    if (!(e.flag & 1)) v = v.slice(0, -1);
    const ext = ring.reduce((m, q) => Math.max(m, Math.abs(q[0]), Math.abs(q[1])), 1e-12);
    const pts = cleanBulgeLoop(v.map((q) => ({ x: fx * q.x, y: q.y, b: fx * (+q.bulge || 0) })), ext * 1e-12);
    if (!pts || pts.length < 2) return null;
    return { groups: [[{ kind: 'bulge', pts, ring }]], z: getElevation(e) || 0 };
  }
  if (isNativeRegion(e)) {
    const loops = regionLoops(e);
    const rings = loops.map((lp) => flattenBulgeLoop(lp, segments));
    const byRing = new Map(rings.map((r, i) => [r, i]));
    const groups = groupRings(rings).map((g) => g.map((r) => {
      const lp = loops[byRing.get(r)];
      const ext = r.reduce((m, q) => Math.max(m, Math.abs(q[0]), Math.abs(q[1])), 1e-12);
      return { kind: 'bulge', pts: cleanBulgeLoop(lp, ext * 1e-12), ring: r };
    }).filter((l) => l.pts && l.pts.length >= 2));
    const ok = groups.filter((g) => g.length);
    return ok.length ? { groups: ok, z: +e.elevation || 0 } : null;
  }
  if (e.type === 'ELLIPSE' && isFullEllipse(e)) {
    const base = solidProfileOf(e, { segments });
    if (!base) return null;
    const c = e.center, M = e.majorAxisEndPoint;
    return { groups: [[{ kind: 'ellipse', cx: c.x, cy: c.y, mx: M.x, my: M.y, ratio: Math.abs(e.axisRatio || 1), ring: base.groups[0][0] }]], z: c.z || 0 };
  }
  return null;
}
