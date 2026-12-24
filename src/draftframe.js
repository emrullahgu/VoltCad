// r6 — Çizim yardımcılarının çerçevesi: izometrik kip (SNAPSTYL 1, SNAPISOPAIR), SNAPANG ve SNAPBASE. Saf matematik, DOM yok.
// Izgara (F7), ızgara yakalaması (F9), Ortho (F8), OTRACK dik yolları ve artı imleci aynı eksen çiftini kullanır.
// Arayüz: src/ext/isodraft.js (ISODRAFT, ISOPLANE, F5 / Ctrl+E), kancalar: editor.js aidAxes / gridSnapAt, renderer.gridFrame.
//
// ed.snapStyl 0 dikdörtgen, 1 izometrik · ed.isoPair 0 sol (90°/150°), 1 üst (30°/150°), 2 sağ (30°/90°)
// ed.snapAng radyan (UCS'ye göre) · ed.snapBase UCS koordinatı
import { dir, gridSnap } from './tracking.js';

const D2R = Math.PI / 180, C30 = Math.sqrt(3) / 2;
export const ISO_AXES = Object.freeze([[90, 150], [30, 150], [30, 90]].map((p) => Object.freeze(p.map((a) => a * D2R))));
/** İzometrik dairenin büyük eksen doğrultusu: düzlemin normaline dik (sol 120°, üst 0°, sağ 60°) */
const ISO_MAJOR = [120 * D2R, 0, 60 * D2R];
/** İzometrik polar doğrultuları (derece) */
export const ISO_DIRS = Object.freeze([30, 90, 150, 210, 270, 330]);

export const isIso = (ed) => ed.snapStyl === 1;
const pairOf = (ed) => (ISO_AXES[ed.isoPair] ? ed.isoPair : 0);
/** F5 sırası (AutoCAD): sol → üst → sağ */
export const nextIsoPair = (p) => ((p | 0) + 1) % 3;

/** Etkin eksen çifti (dünya, radyan) */
export function aidAxes(ed) {
  const r = (ed.ucs?.a || 0) + (ed.snapAng || 0);
  return isIso(ed) ? ISO_AXES[pairOf(ed)].map((a) => a + r) : [r, r + Math.PI / 2];
}
/** Dikdörtgen, dönmemiş, tabanı orijinde: çağıran eski yolu kullanabilir */
export const plainFrame = (ed) => !isIso(ed) && !ed.snapAng && !ed.snapBase?.[0] && !ed.snapBase?.[1];

/** Ortho: p'nin tabandan geçen eksenlerden yakın olanına izdüşümü → {p, a} */
export function orthoOn(base, p, axes) {
  let best = null;
  const dx = p[0] - base[0], dy = p[1] - base[1];
  for (const a of axes) {
    const [c, s] = dir(a), k = dx * c + dy * s, perp = Math.abs(dx * s - dy * c);
    if (!best || perp < best.perp) best = { perp, a, p: [base[0] + k * c, base[1] + k * s] };
  }
  return best;
}

/**
 * Izgara yakalaması (UCS noktası → UCS noktası). İzometrikte düğümler (cos30·s, s/2) ve (0, s) adımlarının katlarıdır
 * (s = SNAPUNIT Y; AutoCAD izometrikte yalnız düşey aralığı kullanır); üç düzlemde de aynı düğümlerdir.
 */
export function frameSnap(ed, u) {
  const unit = ed.snapUnit, base = ed.snapBase || [0, 0];
  if (plainFrame(ed)) return gridSnap(u, unit);
  const a = ed.snapAng || 0, c = Math.cos(a), s = Math.sin(a);
  const dx = u[0] - base[0], dy = u[1] - base[1], q = a ? [dx * c + dy * s, -dx * s + dy * c] : [dx, dy];
  const v = isIso(ed) ? isoSnap(q, unit?.[1] ?? unit?.[0]) : gridSnap(q, unit);
  return a ? [base[0] + v[0] * c - v[1] * s, base[1] + v[0] * s + v[1] * c] : [base[0] + v[0], base[1] + v[1]];
}
export function isoSnap(q, st) {
  if (!(st > 0)) return [q[0], q[1]];
  const i0 = Math.floor(q[0] / (st * C30));
  let best = null;
  for (const i of [i0, i0 + 1]) { // komşu iki sütun: en yakın düğüm bunlardan birindedir
    const j2 = 2 * Math.round(q[1] / st - i / 2) + i, p = [i * st * C30, (j2 * st) / 2], d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (!best || d < best.d) best = { d, p };
  }
  return best.p;
}

/** Izgara çizimi için çerçeve: {o: dünya orijini, axes, iso} | null (eski dikdörtgen ızgara yeter) */
export function gridFrameOf(ed) {
  if (plainFrame(ed)) return null;
  return { o: ed.toW(ed.snapBase || [0, 0]), axes: aidAxes(ed), iso: isIso(ed) };
}
/**
 * Eğik/dönmüş ızgara çizgileri: her eksen boyunca doğru parçaları [[x1,y1,x2,y2], …] (dünya). box: görünen dünya kutusu.
 * Çizgi sayısı max'ı aşarsa boş.
 */
export function gridLines(fr, step, stepY, box, max = 600) {
  const u = dir(fr.axes[0]), v = dir(fr.axes[1]), su = fr.iso ? stepY : step, sv = stepY;
  const den = u[0] * v[1] - u[1] * v[0], out = [];
  if (Math.abs(den) < 1e-9 || !(su > 0) || !(sv > 0)) return out;
  // dünya → (i, j) düğüm koordinatı
  const cs = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map(([x, y]) => {
    const dx = x - fr.o[0], dy = y - fr.o[1];
    return [(dx * v[1] - dy * v[0]) / den / su, (u[0] * dy - u[1] * dx) / den / sv];
  });
  const lo = (k) => Math.floor(Math.min(...cs.map((c) => c[k]))), hi = (k) => Math.ceil(Math.max(...cs.map((c) => c[k])));
  const i0 = lo(0), i1 = hi(0), j0 = lo(1), j1 = hi(1);
  if (!(i1 - i0 <= max && j1 - j0 <= max) || Math.abs(i1) > 1e14 || Math.abs(j1) > 1e14) return out;
  const at = (i, j) => [fr.o[0] + i * su * u[0] + j * sv * v[0], fr.o[1] + i * su * u[1] + j * sv * v[1]];
  for (let i = i0; i <= i1; i++) out.push([...at(i, j0), ...at(i, j1)]);
  for (let j = j0; j <= j1; j++) out.push([...at(i0, j), ...at(i1, j)]);
  return out;
}

/** İzometrik daire (yarıçap r, etkin düzlemde): elipsin büyük yarı ekseni ve oranı */
export function isoCircle(ed, r) {
  const [c, s] = dir(ISO_MAJOR[pairOf(ed)] + (ed.ucs?.a || 0) + (ed.snapAng || 0)), L = r * Math.sqrt(1.5);
  return { major: [c * L, s * L], ratio: 1 / Math.sqrt(3), swap: false };
}
