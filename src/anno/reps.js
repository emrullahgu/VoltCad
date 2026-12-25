// Ek açıklamalı nesnenin ölçek başına ayrı konumu (AutoCAD "scale representation" konumları) — saf mantık, DOM yok.
// Belge: docs/features/annoscale.md · testler: tests/r5-annotative.test.js
//   e._anno.off = [[k, dx, dy], …]   k ölçeğindeki temsilin, listenin ilk (varsayılan) temsiline göre kayması (dünya koordinatı).
// Nesnenin geometrisi her zaman _anno.k ölçeğindeki temsildir. off yoksa bütün temsiller aynı yerdedir.
// Kayan nokta türe göre: yazı / öznitelik tanımı / blok → ekleme noktası; doğrusal ölçü → ölçü çizgisi; çoklu kılavuz → iniş noktası (ok ucu
// ortaktır). Tarama ve öteki ölçü türlerinde ölçek başına konum yoktur.
import { isNativeML } from '../mleader.js';

const EPS = 1e-9;
const same = (a, b) => Math.abs(a / b - 1) <= 1e-6;
const okN = (v) => Number.isFinite(v) && v > 0;
/** ATTDEF / ATTRIB'in yazı alanlarını taşıyan nesne (libredwg'de iç içe text nesnesi olabilir) */
export const attBody = (e) => (e?.text && typeof e.text === 'object' ? e.text : e);
const nz = (p) => !!p && (p.x !== 0 || p.y !== 0);
const linearDim = (e) => e.type === 'DIMENSION' && e._native && !e._kind && [0, 1].includes((+e.dimensionType || 0) & 7) && !!e.definitionPoint;

/** Temsille birlikte kayan noktalar (nesnenin kendi nokta nesneleri); ölçek başına konum desteklenmiyorsa null */
export function repPoints(e) {
  switch (e?.type) {
    case 'TEXT': case 'ATTDEF': {
      const b = e.type === 'TEXT' ? e : attBody(e);
      return b.startPoint ? [b.startPoint, nz(b.endPoint) ? b.endPoint : null, b !== e ? e.alignmentPoint : null].filter(Boolean) : null;
    }
    case 'MTEXT': return e.insertionPoint ? [e.insertionPoint] : null;
    case 'INSERT': {
      if (e._anno?.att || !e.insertionPoint || e.extrusionDirection?.z < -0.5) return null;
      const out = [e.insertionPoint];
      for (const a of e.attribs || []) { const b = attBody(a); if (b?.startPoint) out.push(b.startPoint); if (b && nz(b.endPoint)) out.push(b.endPoint); if (b && b !== a && nz(a.alignmentPoint)) out.push(a.alignmentPoint); }
      return out;
    }
    case 'DIMENSION': return linearDim(e) ? [e.definitionPoint, e._textMoved ? e.textPoint : null].filter(Boolean) : null;
    default: return isNativeML(e) ? (e.leaderSections || []).map((s) => s.lastLeaderLinePoint).filter(Boolean) : null;
  }
}
const uniq = (l) => [...new Set(l)];

/** k ölçeğinin kayması: kayıt yoksa varsayılan (ilk) temsilinki */
export function offOf(off, k) { const o = off?.find((x) => same(x[0], k)) || off?.[0]; return o ? [o[1], o[2]] : [0, 0]; }

/** Nesneyi k ölçeğindeki temsilin yerine taşır (boyut değişmez); taşındıysa true */
export function shiftToRep(e, k) {
  const off = e._anno?.off;
  if (!off?.length) return false;
  const a = offOf(off, e._anno.k), b = offOf(off, k), dx = b[0] - a[0], dy = b[1] - a[1];
  if (!dx && !dy) return false;
  const pts = repPoints(e);
  if (!pts?.length) return false;
  for (const p of uniq(pts)) { p.x += dx; p.y += dy; }
  return true;
}

/** Bütün temsiller aynı yerdeyse kayma listesi kaldırılır */
function tidy(a) { if (a.off && a.off.every((o) => Math.abs(o[1] - a.off[0][1]) <= EPS && Math.abs(o[2] - a.off[0][2]) <= EPS)) delete a.off; }

/** Tutamaçla taşımada temsile ait öteleme: nesnenin bütünü değil, yalnız kayan noktalar aynı kadar değiştiyse [dx, dy]; değilse null */
export function repDelta(before, after) {
  if (before.type !== after.type) return null;
  const p = repPoints(before), q = repPoints(after);
  if (!p?.length || p.length !== q?.length) return null;
  const dx = q[0].x - p[0].x, dy = q[0].y - p[0].y;
  const tol = 1e-7 * Math.max(1, Math.abs(p[0].x), Math.abs(p[0].y));
  if (Math.hypot(dx, dy) <= EPS) return null;
  if (p.some((a, i) => Math.abs(q[i].x - a.x - dx) > tol || Math.abs(q[i].y - a.y - dy) > tol)) return null;
  const eq = (a, b) => !a || !b || (Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol);
  if (before.type === 'DIMENSION') return eq(before.subDefinitionPoint1, after.subDefinitionPoint1) && eq(before.subDefinitionPoint2, after.subDefinitionPoint2) ? [dx, dy] : null;
  if (isNativeML(before)) {
    const tip = (e) => e.leaderSections?.[0]?.leaderLines?.[0]?.vertices?.[0];
    return eq(tip(before), tip(after)) ? [dx, dy] : null;
  }
  // döndürme / ölçekleme / aynalama: yalnız öteleme bir temsile özgüdür
  const sz = (e) => { const b = attBody(e); return [b.rotation || 0, b.textHeight || 0, e.xScale ?? 1, e.yScale ?? 1, e.direction?.x || 0, e.direction?.y || 0]; };
  const s0 = sz(before), s1 = sz(after);
  return s0.every((v, i) => Math.abs(v - s1[i]) <= 1e-9 * Math.max(1, Math.abs(v))) ? [dx, dy] : null;
}

/**
 * Tutamaçla taşınan nesne: yalnız geçerli ölçeğin temsili taşınır, ötekiler dünyadaki yerinde kalır (AutoCAD). kOf(ad) → k (çözülemezse NaN).
 * after yerinde değişir; kayıt yapıldıysa true. Geçerli ölçek nesnenin listesinde değilse bütün temsiller birlikte taşınır.
 */
export function noteRepMove(before, after, kOf) {
  const a = after?._anno;
  if (!a || !before?._anno || !okN(a.k) || (a.scales || []).length < 2) return false;
  const ks = uniq(a.scales.map(kOf).filter(okN));
  if (ks.length < 2 || !ks.some((k) => same(k, a.k))) return false;
  const d = repDelta(before, after);
  if (!d) return false;
  const off = (a.off || []).map((o) => [...o]);
  const at = (k) => { let o = off.find((x) => same(x[0], k)); if (!o) { o = [k, ...offOf(off, k)]; off.push(o); } return o; };
  for (const k of ks) at(k);
  const cur = at(a.k);
  cur[1] += d[0]; cur[2] += d[1];
  a.off = off;
  tidy(a);
  return true;
}

/** Listeye eklenen ölçek, eklendiği anda görünen (geçerli) temsilin yerinde başlar */
export function addRep(a, k) {
  if (!a?.off?.length || !okN(k)) return;
  const v = [k, ...offOf(a.off, a.k)], i = a.off.findIndex((o) => same(o[0], k));
  if (i < 0) a.off.push(v); else if (!same(k, a.k)) a.off[i] = v;
}
/** Ölçeğin 1:N değeri değişti: eski k'deki kayma yeni k'ye taşınır */
export function rekeyRep(a, k0, k1) { for (const o of a?.off || []) if (same(o[0], k0)) o[0] = k1; }

/** ANNORESET: bütün temsiller geçerli temsilin yerine gelir; değiştiyse true */
export function resetReps(e) { if (!e?._anno?.off) return false; delete e._anno.off; return true; }
/** Temsiller ayrı yerlerde mi */
export const hasOwnPositions = (e) => !!e?._anno?.off?.length;

/** Dosyadan gelen kayma listesi: geçerli kayıtlar, en çok 200 */
export function sanitizeOff(v) {
  const out = (Array.isArray(v) ? v : []).filter((o) => Array.isArray(o) && okN(+o[0]) && Number.isFinite(+o[1]) && Number.isFinite(+o[2])).slice(0, 200).map((o) => [+o[0], +o[1], +o[2]]);
  return out.length ? out : null;
}
