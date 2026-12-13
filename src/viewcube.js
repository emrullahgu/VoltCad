// Görünüm küpü (ViewCube) — saf (DOM'suz) hesaplar: hedef (yüz/kenar/köşe) → kamera yönü, kamera tabanı,
// küpün ekrana dik izdüşümü (yüzler 3×3 hücre), isabet testi, pusula, yörünge (azimut/yükseklik) ara değerlemesi.
// Arayüz: src/ext/viewcube.js. Dünya Z yukarıdır; yönler AutoCAD ile aynıdır: ÖN = −Y'den bakış (Front),
// ARKA = +Y, SAĞ = +X, SOL = −X, ÜST = +Z (kuzey yukarıda), ALT = −Z. Varsayılan ana görünüm GB izometriktir
// (view3d.js 'iso'). Yöntem three.js examples/jsm/helpers/ViewHelper.js (MIT) fikrinden esinlenmiştir; kod
// bağımsız yazılmıştır: ViewHelper Y-yukarı varsayar ve kuaterniyon slerp'i kullanır, burada OrbitControls ile
// uyumlu olması için (kamera "up" = +Z, yuvarlanma yok) azimut/yükseklik uzayında ara değerleme yapılır.
import { t, tc } from './i18n.js';

/** Kutup (tam üst/alt) görünümlerinde küçük Y sapması: OrbitControls azimutu kaybetmez, kuzey yukarıda kalır
 *  (view3d.js 'top' yönü [0, −0.0001, 1] ile aynı). */
export const POLE_EPS = 1e-4;
/** Yüzün iç (merkez) bölgesinin yarı genişliği; dış bantlar kenar/köşe hücreleridir (yüz yarı genişliği = 1). */
export const BAND = 0.6;
/** Küp yarı kenarının pencere boyutuna oranı; köşegen (√3·0,24 ≈ 0,42) pencerenin yarısına sığar. */
export const CUBE_SCALE = 0.24;
/** Pusula halkası yarıçapı, harf yarıçapı ve düzlemi (küp yarı kenarı birimiyle): küp tabanının biraz altında, yatay
 *  bakışta halka küpün alt kenarının altında kalsın, kenar hücreleriyle çakışmasın. */
export const RING_R = 1.42, LETTER_R = 1.66, RING_Z = -1.2;
const ARROW_IN = 1.18, ARROW_OUT = 1.58, ARROW_HALF = 0.26;

// ---------------------------------------------------------------- vektör yardımcıları
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mulS = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const clean = (x) => (Math.abs(x) < 1e-12 ? 0 : x); // −0 ve kayan nokta kırıntısı

/**
 * Küp yüzleri: n = dış normal, r = yazının sağ yönü, d = yazının aşağı yönü (dünya koordinatında).
 * r × d = −n seçilir: yüz kameraya bakarken etiket ayna görüntüsü olmadan, o yüzün görünümündeki
 * "yukarı" yönüne göre dik okunur (ÜST: kuzey yukarıda; ALT: önden aşağı devrilmiş, −Y yukarıda).
 */
export const FACES = [
  { key: 'top', label: t('ÜST'), n: [0, 0, 1], r: [1, 0, 0], d: [0, -1, 0] },
  { key: 'bottom', label: t('ALT'), n: [0, 0, -1], r: [1, 0, 0], d: [0, 1, 0] },
  { key: 'front', label: t('ÖN'), n: [0, -1, 0], r: [1, 0, 0], d: [0, 0, -1] },
  { key: 'back', label: t('ARKA'), n: [0, 1, 0], r: [-1, 0, 0], d: [0, 0, -1] },
  { key: 'right', label: t('SAĞ'), n: [1, 0, 0], r: [0, 1, 0], d: [0, 0, -1] },
  { key: 'left', label: t('SOL'), n: [-1, 0, 0], r: [0, -1, 0], d: [0, 0, -1] },
];

/** Hedef anahtarı: işaret üçlüsü "sx,sy,sz" (−1/0/1). Yüz: 1, kenar: 2, köşe: 3 sıfırdan farklı bileşen. */
export const targetKey = (s) => s.map((c) => Math.sign(Math.round(c)) || 0).join(',');
export const parseKey = (k) => String(k).split(',').map(Number);

/** 26 hedef: 6 yüz, 12 kenar, 8 köşe */
export const ALL_TARGETS = (() => {
  const o = [];
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (x || y || z) o.push(targetKey([x, y, z]));
  return o;
})();

/** Hedefin Türkçe adı ve türü: {key, s, kind: 'face'|'edge'|'corner', label: 'ÜST-ÖN-SOL', title} */
export function targetInfo(keyOrS) {
  const s = Array.isArray(keyOrS) ? parseKey(targetKey(keyOrS)) : parseKey(keyOrS);
  const [x, y, z] = s;
  const parts = [];
  if (z) parts.push(z > 0 ? t('ÜST') : t('ALT'));
  if (y) parts.push(y < 0 ? t('ÖN') : t('ARKA'));
  if (x) parts.push(x > 0 ? t('SAĞ') : t('SOL'));
  const n = parts.length;
  const kind = n === 1 ? 'face' : n === 2 ? 'edge' : 'corner';
  const label = parts.join('-');
  let title = kind === 'face' ? t('{label} görünüm', { label }) : kind === 'edge' ? t('{label} kenar', { label }) : t('{label} köşe', { label });
  // köşeler: AutoCAD izometrik adları (GB = Güneybatı ...); alt köşeler alttan izometrik
  if (kind === 'corner') {
    const dir = (y < 0 ? tc('pusula', 'G') : tc('pusula', 'K')) + (x < 0 ? tc('pusula', 'B') : tc('pusula', 'D'));
    title += ' — ' + (z > 0 ? t('{dir} izometrik', { dir }) : t('{dir} alttan izometrik', { dir }));
  }
  return { key: targetKey(s), s, kind, label, title };
}

/** Hedeften kamera yönü (hedef noktadan kameraya birim vektör). Tam üst/alt görünümde kutup sapması uygulanır. */
export function viewDir(keyOrS) {
  const s = Array.isArray(keyOrS) ? keyOrS : parseKey(keyOrS);
  if (!s[0] && !s[1]) return norm([0, -POLE_EPS, Math.sign(s[2]) || 1]);
  return norm(s);
}

/**
 * Kamera tabanı (three.js Object3D.lookAt ile aynı): z = yön (kameraya doğru), x = up × z (ekran sağı), y = z × x (ekran üstü).
 * Yön up'a paralelse x = +X alınır.
 */
export function cameraBasis(dir, up = [0, 0, 1]) {
  const z = norm(dir);
  let x = cross(up, z);
  if (len(x) < 1e-12) { const a = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]; x = add(a, mulS(z, -dot(a, z))); }
  x = norm(x);
  const y = cross(z, x);
  return { x, y, z };
}

/** three.js kamerasından taban (matrixWorld sütunları: x, y, z) */
export function basisFromMatrix(e) {
  return { x: norm([e[0], e[1], e[2]]), y: norm([e[4], e[5], e[6]]), z: norm([e[8], e[9], e[10]]) };
}

/** Yörünge açıları: az = atan2(y, x) (XY düzleminde), el = yükseklik açısı (−π/2…π/2) */
export function orbitAngles(dir) {
  const d = norm(dir);
  return { az: Math.atan2(d[1], d[0]), el: Math.asin(clamp(d[2], -1, 1)) };
}
export function dirFromAngles(az, el) {
  const c = Math.cos(el);
  return [clean(c * Math.cos(az)), clean(c * Math.sin(az)), clean(Math.sin(el))];
}
const wrapPi = (a) => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };

/** İki yön arasındaki açı (radyan) */
export const angleBetween = (a, b) => Math.acos(clamp(dot(norm(a), norm(b)), -1, 1));

/**
 * Yön ara değerlemesi (t ∈ [0,1]): azimut en kısa yoldan, yükseklik doğrusal. Kamera "up" = +Z korunur
 * (OrbitControls'ün döndürme modeliyle aynı; yuvarlanma olmaz). Uçlarda tam olarak a ve b döner.
 */
export function interpDir(a, b, t) {
  if (t <= 0) return norm(a);
  if (t >= 1) return norm(b);
  const A = orbitAngles(a), B = orbitAngles(b);
  // kutupta azimut belirsizdir: karşı ucun azimutu kullanılır (gereksiz dönme olmasın)
  const pole = (q) => Math.abs(q.el) > Math.PI / 2 - 1e-6;
  const az0 = pole(A) ? B.az : A.az, az1 = pole(B) ? az0 : B.az;
  return dirFromAngles(az0 + wrapPi(az1 - az0) * t, A.el + (B.el - A.el) * t);
}

/** Yumuşak geçiş eğrisi (kübik giriş-çıkış) */
export const easeInOut = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Geçiş süresi (ms): dönme açısıyla 220–600 ms; aynı yönde 0 */
export function animDuration(a, b, extra = 0) {
  const ang = angleBetween(a, b);
  if (ang < 1e-6 && !extra) return 0;
  return Math.round(clamp(220 + (380 * ang) / Math.PI + extra, 220, 600));
}

/** Küp üzerinde sürükleme ile serbest yörünge: sağa sürükleme modeli sağa döndürür (OrbitControls gibi) */
export function dragOrbit(dir, dx, dy, k = 0.012) {
  const { az, el } = orbitAngles(dir);
  const lim = Math.PI / 2 - 1e-3;
  return dirFromAngles(az - dx * k, clamp(el + dy * k, -lim, lim));
}

/** Pusula harfi: o yönden bakış (K: +Y, D: +X, G: −Y, B: −X); mevcut yükseklik açısı korunur */
export const COMPASS = [
  { letter: tc('pusula', 'K'), title: t('Kuzey'), az: Math.PI / 2, p: [0, 1] },
  { letter: tc('pusula', 'D'), title: t('Doğu'), az: 0, p: [1, 0] },
  { letter: tc('pusula', 'G'), title: t('Güney'), az: -Math.PI / 2, p: [0, -1] },
  { letter: tc('pusula', 'B'), title: t('Batı'), az: Math.PI, p: [-1, 0] },
];
export function compassDir(az, curDir) {
  const { el } = orbitAngles(curDir);
  const lim = Math.PI / 2 - POLE_EPS;
  return dirFromAngles(az, clamp(el, -lim, lim));
}

/** Yöne en yakın hedef (açı ≤ tol, radyan) ya da null */
export function nearestTarget(dir, tol = 0.01) {
  let best = null, bd = Infinity;
  for (const k of ALL_TARGETS) { const a = angleBetween(dir, viewDir(k)); if (a < bd) { bd = a; best = k; } }
  return bd <= tol ? best : null;
}

/**
 * Ana görünüm (Viewer3D.view('iso') ile aynı bağıntı): sığdırma kutusu merkezi hedef, uzaklık = köşegen·1,1,
 * dik izdüşüm yüksekliği = uzaklık·2·tan(FOV/2), yön (−1, −1, 0,9) (GB izometrik).
 */
export const HOME_DIR = norm([-1, -1, 0.9]);
export function homePose(box, fovDeg = 45) {
  const ok = box && box.min && box.max && box.max[0] >= box.min[0] && box.max[1] >= box.min[1] && box.max[2] >= box.min[2];
  const b = ok ? box : { min: [0, 0, 0], max: [100, 100, 100] };
  const target = [0, 1, 2].map((i) => (b.min[i] + b.max[i]) / 2);
  const size = Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) || 100;
  const dist = size * 1.1;
  return { dir: HOME_DIR.slice(), target, dist, orthoH: dist * 2 * Math.tan((fovDeg * Math.PI) / 360) };
}

// ---------------------------------------------------------------- izdüşüm ve yerleşim
/**
 * Küpün ekran yerleşimi (dik izdüşüm). basis: kamera tabanı; size: pencere kenarı (CSS px).
 * Dönen: {cx, cy, h, faces:[{face, facing, cells:[{key, poly}], center, ux, uy, vx, vy, aligned}], arrows:[{key, poly}],
 *  ring:[[x,y],...], ringDepth:[...], letters:[{letter, title, az, x, y, depth, r}]}
 * Harf merkezleri [r, size − r] aralığına kırpılır (r = isabet yarıçapı): harf ve isabet dairesi pencere içinde kalır.
 * depth > 0: küp merkezinden kameraya doğru (küpün önünde çizilir), depth ≤ 0: küpün arkasında.
 * faces yalnız kameraya bakan yüzlerdir (dışbükey küp: birbirleriyle örtüşmezler) ve uzaktan yakına sıralıdır.
 */
export function cubeLayout(basis, size, { compass = true, scale = CUBE_SCALE } = {}) {
  const cx = size / 2, cy = size / 2, h = size * scale;
  const { x: X, y: Y, z: Z } = basis;
  const scr = (p) => [cx + h * dot(p, X), cy - h * dot(p, Y)];
  const B = [-1, -BAND, BAND, 1];
  const faces = [];
  let alignedFace = null;
  for (const f of FACES) {
    const facing = dot(f.n, Z);
    if (facing <= 1e-3) continue; // kutup sapmasıyla oluşan alt-piksel şeritler (≈0,06°) gösterilmez
    const pt = (a, b) => scr(add(f.n, add(mulS(f.r, a), mulS(f.d, b))));
    const cells = [];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const a0 = B[i], a1 = B[i + 1], b0 = B[j], b1 = B[j + 1];
      const s = add(f.n, add(mulS(f.r, i - 1), mulS(f.d, j - 1)));
      cells.push({ key: targetKey(s), poly: [pt(a0, b0), pt(a1, b0), pt(a1, b1), pt(a0, b1)] });
    }
    const center = scr(f.n);
    // etiket afin dönüşümü: 1 birim = 1 px yüz-dik bakışta (canvas setTransform(ux, uy, vx, vy, center))
    const ux = dot(f.r, X), uy = -dot(f.r, Y), vx = dot(f.d, X), vy = -dot(f.d, Y);
    const aligned = facing > 0.9995;
    if (aligned) alignedFace = f;
    faces.push({ face: f, facing, cells, center, ux, uy, vx, vy, aligned, outline: [pt(-1, -1), pt(1, -1), pt(1, 1), pt(-1, 1)] });
  }
  faces.sort((a, b) => a.facing - b.facing);
  // yüz-dik görünümde komşu yüzlere dört ok (AutoCAD ViewCube üçgen okları)
  const arrows = [];
  if (alignedFace) {
    const f = alignedFace;
    for (const w of [f.r, mulS(f.r, -1), f.d, mulS(f.d, -1)]) {
      const side = Math.abs(dot(w, f.r)) > 0.5 ? f.d : f.r;
      const base = add(f.n, mulS(w, ARROW_IN));
      arrows.push({ key: targetKey(w), poly: [scr(add(f.n, mulS(w, ARROW_OUT))), scr(add(base, mulS(side, ARROW_HALF))), scr(add(base, mulS(side, -ARROW_HALF)))] });
    }
  }
  let ring = null, ringDepth = null; const letters = [];
  if (compass) {
    ring = []; ringDepth = [];
    for (let i = 0; i <= 72; i++) { const a = (i / 72) * 2 * Math.PI, p = [RING_R * Math.cos(a), RING_R * Math.sin(a), RING_Z]; ring.push(scr(p)); ringDepth.push(dot(p, Z)); }
    for (const c of COMPASS) {
      const p = [c.p[0] * LETTER_R, c.p[1] * LETTER_R, RING_Z];
      // harf (ve isabet dairesi) pencereye sığdırılır: alttan bakışta sabit yarıçap harfi kenara taşır, yarısı kesilirdi
      const r = Math.max(7, h * 0.28), [sx, sy] = scr(p);
      letters.push({ letter: c.letter, title: c.title, az: c.az, x: clamp(sx, r, size - r), y: clamp(sy, r, size - r), depth: dot(p, Z), r });
    }
  }
  return { cx, cy, h, size, faces, arrows, ring, ringDepth, letters };
}

/** Nokta dışbükey (veya basit) çokgen içinde mi (çift-tek kuralı) */
export function pointInPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * İsabet testi (CSS px, pencere sol-üst köşesine göre). Öncelik: oklar, küp hücreleri, pusula harfleri (önce küpün
 * önündekiler). Küp hücreleri önceliklidir: kenar/köşe hücreleri her bakışta tıklanabilir kalır.
 * Dönen: {type: 'target', key} | {type: 'compass', az, letter} | null
 */
export function hitTest(lay, px, py) {
  for (const a of lay.arrows) if (pointInPoly(px, py, a.poly)) return { type: 'target', key: a.key };
  const letter = (front) => {
    let best = null, bd = Infinity;
    for (const l of lay.letters) if ((l.depth > 0) === front) { const d = Math.hypot(px - l.x, py - l.y); if (d <= l.r && d < bd) { bd = d; best = l; } }
    return best ? { type: 'compass', az: best.az, letter: best.letter } : null;
  };
  for (let i = lay.faces.length - 1; i >= 0; i--) for (const c of lay.faces[i].cells) if (pointInPoly(px, py, c.poly)) return { type: 'target', key: c.key };
  return letter(true) || letter(false);
}

// ---------------------------------------------------------------- tema
/** Arka plan rengi koyu mu (göreli parlaklık, sRGB 0–1) */
export const isDarkRgb = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5;

/** Koyu / açık tema renkleri (3B görünüm arka planı: koyu #1b1f24, açık #f4f6f8) */
export function viewCubeTheme(dark) {
  return dark
    ? { face: [62, 70, 82], text: '#e6ebf2', textActive: '#7fb2ff', line: 'rgba(170,182,200,.75)', hover: 'rgba(47,124,246,.72)', ring: 'rgba(150,162,180,.55)', ringText: '#c9d1dc', ringTextHover: '#7fb2ff', arrow: 'rgba(170,182,200,.7)', arrowHover: '#2f7cf6', menuBg: '#1f242b', menuFg: '#e6ebf2', menuLine: '#38404b', menuHover: '#2a3340' }
    : { face: [236, 239, 243], text: '#2a3038', textActive: '#1f63d6', line: 'rgba(90,100,115,.8)', hover: 'rgba(47,124,246,.55)', ring: 'rgba(100,110,125,.5)', ringText: '#4a525e', ringTextHover: '#1f63d6', arrow: 'rgba(90,100,115,.65)', arrowHover: '#2f7cf6', menuBg: '#ffffff', menuFg: '#20252c', menuLine: '#d5dae1', menuHover: '#e9eef6' };
}

/** Yüz dolgu rengi: kameraya bakma oranıyla hafif gölgeleme (tema yüz rengi × 0,78…1) */
export function faceFill(theme, facing) {
  const k = 0.78 + 0.22 * clamp(facing, 0, 1);
  const [r, g, b] = theme.face.map((c) => Math.round(clamp(c * k, 0, 255)));
  return `rgb(${r},${g},${b})`;
}
