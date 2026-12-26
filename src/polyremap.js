// Polyline'ın köşe / parça sırası değişince (YUVARLA, PAH, köşe ekle / sil, ters çevir, KIRP) sıra numarasıyla tutulan başvurular — saf mantık.
// Başvuru tutanlar: ilişkisel ölçü (src/dimassoc.js, src/layout/transdim.js) ve kısıtlar (src/document.js).
// Köşe sayısı aynı ve sıra bozulmamışsa sıra numarası geçerlidir (ESNET, TAŞI, tutamaç); yoksa köşe ve parça yerinden bulunur.
// SPDX-License-Identifier: GPL-3.0-or-later

export const isPoly = (e) => /^(LWPOLYLINE|POLYLINE[23]D)$/.test(e?.type || '');
const vert = (v) => v.vertex || v;
const verts = (e) => (e?.vertices || []).map((v) => ({ x: vert(v).x, y: vert(v).y, b: +v.bulge || 0, f: v.flag & 16 }));
const eps = (p) => 1e-9 + 64 * Number.EPSILON * Math.max(Math.abs(p.x), Math.abs(p.y)) + 1e-7;
const same = (p, q) => Math.abs(p.x - q.x) <= eps(p) && Math.abs(p.y - q.y) <= eps(p);

/** Aynı köşeler ve aynı parçalar (yay dâhil) başka sırada mı: ters çevrilmiş ya da başlangıcı kaymış; yerleri değişmemiş */
function reordered(a, b, closed) {
  const n = a.length, segs = closed ? n : n - 1;
  for (let j = 0; j < n; j++) if (same(a[0], b[j])) for (const d of [1, -1]) {
    if (!closed && !(d < 0 ? j === n - 1 : j === 0)) continue;
    const at = (i) => (((j + d * i) % n) + n) % n;
    let ok = !(d > 0 && j === 0);
    for (let i = 0; ok && i < n; i++) ok = same(a[i], b[at(i)]) && (i >= segs || Math.abs(a[i].b - d * b[d > 0 ? at(i) : at(i + 1)].b) < 1e-9);
    if (ok) return true;
  }
  return false;
}
const shown = (e) => verts(e).filter((v) => !v.f), isClosed = (e) => (e.flag & 1) === 1; // spline çerçevesi ayrı dizidir

/**
 * before → after değişince sıra numaraları geçersiz mi: 'cut' köşe sayısı değişti ya da kapalı polyline kesilip açıldı (KIRP, KOPAR; geri alınca kapandı);
 * 'turn' aynı şekil başka sırada (ters çevir; ama kendi üzerine düşen ayna / dönme de böyle görünür, bkz. reindexed); '' geçerli
 */
function reindexKind(before, after) {
  if (before?.type === 'LINE' && after?.type === 'LINE') {
    const { startPoint: a, endPoint: b } = before, { startPoint: c, endPoint: d } = after;
    return a && b && c && d && same(a, d) && same(b, c) && !same(a, c) ? 'turn' : '';
  }
  if (!isPoly(before) || !isPoly(after)) return '';
  const a = shown(before), b = shown(after);
  if (a.length !== b.length || before.vertices.length !== after.vertices.length) return 'cut';
  if (a.every((p, i) => same(p, b[i]))) return '';
  if (isClosed(before) !== isClosed(after)) return a.some((p, i) => same(p, b[i]) || b.some((q) => same(p, q))) ? 'cut' : ''; // hiçbir köşe yerinde değilse dönüşümdür
  return reordered(a, b, isClosed(before)) ? 'turn' : '';
}
export const polyReindexed = (before, after) => !!reindexKind(before, after);

const pts = (e) => [...(e.controlPoints || []), ...(e.fitPoints || [])].map((p) => `${p.x},${p.y}`).sort().join(' ');
function moved(b, a) {
  if (b.type !== a.type) return true;
  if (b.type === 'DIMENSION') return false;
  if (b.type === 'SPLINE') return pts(b) !== pts(a);
  if (b.type === 'LINE') return !(same(b.startPoint, a.startPoint) && same(b.endPoint, a.endPoint));
  if (isPoly(b)) { const v = verts(b), w = verts(a); return v.length === w.length && !v.every((p, i) => same(p, w[i])); }
  return JSON.stringify(b) !== JSON.stringify(a);
}
/**
 * Bir adımda sıra numarası geçersizleşen nesneler: Map(anahtar → [önce, sonra]). list: [{key, before, after}]. Aynı adımda başka nesne yer
 * değiştirdiyse adım bir dönüşümdür (AYNALA, DÖNDÜR): kendi üzerine düşen çizgi / dikdörtgen ters çevrilmiş sayılmaz, köşeleri ötekilerle taşınır.
 */
export function reindexed(list) {
  const out = new Map(), turn = [];
  for (const c of list) { const k = reindexKind(c.before, c.after); if (k === 'cut') out.set(c.key, [c.before, c.after]); else if (k) turn.push(c); }
  if (!turn.length) return out;
  const T = new Set(turn);
  if (!list.some((c) => !T.has(c) && moved(c.before, c.after))) for (const c of turn) out.set(c.key, [c.before, c.after]);
  return out;
}

/**
 * Sırası değişen polyline'da eski köşe ve parçaların yeni yeri. seg: {i, exact}; exact değilse parça kısalmış ya da uzamıştır.
 * Karşılığı olmayan (yuvarlanan köşe, silinen parça) → null
 */
export function polyMap(before, after) {
  const a = verts(before), b = verts(after), n = b.length, last = (after.flag & 1) === 1 ? n : n - 1;
  const v = (i) => { const p = a[i], j = p ? b.findIndex((q) => same(p, q)) : -1; return j < 0 ? null : j; };
  const seg = (i) => {
    const p = a[i], q = a[(i + 1) % a.length];
    if (!p || !q) return null;
    const L = Math.hypot(q.x - p.x, q.y - p.y);
    let part = null, len = 0;
    for (let j = 0; j < last; j++) {
      const r = b[j], s = b[(j + 1) % n];
      if ((same(p, r) && same(q, s) && Math.abs(p.b - r.b) < 1e-9) || (same(p, s) && same(q, r) && Math.abs(p.b + r.b) < 1e-9)) return { i: j, exact: true };
      if (Math.abs(p.b) > 1e-9 || Math.abs(r.b) > 1e-9 || !(L > 0)) continue;
      const ux = (q.x - p.x) / L, uy = (q.y - p.y) / L, off = (w) => Math.abs((w.x - p.x) * uy - (w.y - p.y) * ux), at = (w) => (w.x - p.x) * ux + (w.y - p.y) * uy;
      if (off(r) > 10 * eps(p) || off(s) > 10 * eps(p)) continue;
      const lap = Math.min(L, Math.max(at(r), at(s))) - Math.max(0, Math.min(at(r), at(s)));
      if (lap > len + eps(p)) { len = lap; part = { i: j, exact: false }; } // aynı doğru üzerinde en uzun ortak parça
    }
    return part;
  };
  return { v, seg };
}
