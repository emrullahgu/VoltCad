// Ü1.8 (ürünleşme planı §8.1): polar izleme, nesne yakalama izleme (OTRACK), PolarSnap ve ızgara yakalaması —
// saf matematik, DOM yok. Arayüz bağlantısı: editor.js updateCursor / drawOverlay, durum düğmeleri main.js.
//
// AutoCAD eşliği:
//   POLARANG     artım açısı (90, 45, 30, 22.5, 18, 15, 10, 5 açılır listesi; başka değer de yazılabilir)
//   POLARADDANG  ek açılar ("7;33.5"; en çok 10) — artım katı değil, yalnız kendisi izlenir; POLARMODE 4 ile etkin
//   POLARMODE    1: açılar son parçaya göre (göreli), 2: OTRACK tüm polar açılarla (0: yalnız dik), 4: ek açılar,
//                8: iz noktası Shift ile edinilir (0: üzerinde beklemek yeter)
//   POLARDIST    PolarSnap adımı (0 → SNAPUNIT X)
//   SNAPMODE/SNAPTYPE/SNAPUNIT  F9 yakalama: 0 ızgara (dikdörtgen), 1 PolarSnap; aralık X,Y
//   GRIDMODE/GRIDUNIT           F7 yalnız ızgara görüntüsü; aralık 0 → yakalama aralığı; sıkışınca 5 katı (uyarlamalı)
//   Ortho (F8) ile Polar (F10) birbirini kapatır; Shift basılıyken Ortho geçici olarak tersine döner.

export const POLAR_INCS = Object.freeze([90, 45, 30, 22.5, 18, 15, 10, 5]); // AutoCAD durum çubuğu listesi sırası
export const POLARMODE_BITS = Object.freeze({ RELATIVE: 1, OTRACK_POLAR: 2, ADDANG: 4, SHIFT_ACQUIRE: 8 });
export const MAX_TRACKS = 7;   // AutoCAD: en çok yedi iz noktası
export const MAX_ADDANG = 10;  // AutoCAD: en çok on ek açı
export const GRID_MAJOR = 5;   // GRIDMAJOR varsayılanı
const TAU = Math.PI * 2, D2R = Math.PI / 180, EPS = 1e-9;

export const normAng = (a) => { const r = a % TAU; return r < 0 ? r + TAU : r; };
/** Birim yön; eksen doğrultularında tam 0/±1 (iz yolundaki x/y kayan nokta artığı taşımasın: 10, 10.000000000000002 değil) */
export function dir(a) {
  let c = Math.cos(a), s = Math.sin(a);
  if (Math.abs(c) < 1e-12) { c = 0; s = s > 0 ? 1 : -1; } else if (Math.abs(s) < 1e-12) { s = 0; c = c > 0 ? 1 : -1; }
  return [c, s];
}
const num = (s) => Number(String(s).trim().replace(',', '.'));

/**
 * POLARADDANG metnini (ya da dizisini) çözer: ";" ile ayrılmış derece değerleri, ondalık virgül kabul edilir.
 * Geçersiz değerde Error; yinelenenler atılır; [0, 360) aralığına indirgenir.
 * @returns {number[]}
 */
export function parseAddAng(v) {
  const parts = Array.isArray(v) ? v : String(v ?? '').split(';');
  const out = [];
  for (const p of parts) {
    if (String(p).trim() === '') continue;
    const n = typeof p === 'number' ? p : num(p);
    if (!Number.isFinite(n)) throw new Error(`POLARADDANG: ${p}`);
    const d = ((n % 360) + 360) % 360;
    if (!out.some((x) => Math.abs(x - d) < EPS)) out.push(+d.toFixed(9));
  }
  if (out.length > MAX_ADDANG) throw new Error(`POLARADDANG: > ${MAX_ADDANG}`);
  return out;
}
export const formatAddAng = (list) => (list || []).map((x) => String(+(+x).toFixed(6))).join(';');

/**
 * İzlenecek polar açılar (radyan, [0, 2π), sıralı, yinelenmesiz).
 * @param {{inc?: number, add?: number[], useAdd?: boolean, ref?: number}} o ref: 0° doğrultusu (UCS açısı ya da son parça)
 */
export function polarAngles({ inc = 90, add = [], useAdd = false, ref = 0 } = {}) {
  const out = [];
  const push = (a) => { const n = normAng(a); if (!out.some((x) => Math.abs(x - n) < 1e-9 || Math.abs(x - n) > TAU - 1e-9)) out.push(n); };
  if (inc > 0) for (let k = 0; k * inc < 360 - 1e-9; k++) push(ref + k * inc * D2R);
  if (useAdd) for (const a of add || []) push(ref + a * D2R);
  return out.sort((a, b) => a - b);
}

/** Bir noktanın taban noktasından açılar boyunca uzanan ışınlara en yakın izdüşümü (dik uzaklık ≤ tol) */
export function polarTrack(base, p, angles, tol) {
  const dx = p[0] - base[0], dy = p[1] - base[1];
  if (Math.hypot(dx, dy) < EPS) return null;
  let best = null;
  for (const a of angles) {
    const [ux, uy] = dir(a), d = dx * ux + dy * uy;
    if (d <= 0) continue;
    const perp = Math.abs(dx * uy - dy * ux);
    if (perp <= tol && (!best || perp < best.perp)) best = { a, d, perp, x: base[0] + d * ux, y: base[1] + d * uy };
  }
  return best;
}

/** PolarSnap: uzaklığı adım katına yuvarlar (en az bir adım); adım yoksa aynen */
export function snapDist(d, step) {
  if (!(step > 0)) return d;
  const sg = d < 0 ? -1 : 1, n = Math.round(Math.abs(d) / step);
  return sg * Math.max(1, n) * step;
}

/** Dikdörtgen yakalama (SNAPUNIT): UCS koordinatında [ux, uy] adımlarına yuvarlar; base = SNAPBASE */
export function gridSnap(u, unit, base = [0, 0]) {
  const sx = unit?.[0], sy = unit?.[1] ?? unit?.[0];
  return [
    sx > 0 ? base[0] + Math.round((u[0] - base[0]) / sx) * sx : u[0],
    sy > 0 ? base[1] + Math.round((u[1] - base[1]) / sy) * sy : u[1],
  ];
}

/**
 * Izgara çizgi aralığı (dünya birimi): GRIDUNIT; ekranda minPx'ten sıkışıksa GRIDMAJOR katlarına çıkar (uyarlamalı).
 * unit ≤ 0 → null (çağıran eski otomatik aralığı kullanır).
 */
export function gridSpacing(unit, s, { minPx = 6, major = GRID_MAJOR } = {}) {
  if (!(unit > 0) || !(s > 0)) return null;
  let st = unit;
  for (let n = 0; st * s < minPx && n < 40; n++) st *= major > 1 ? major : 5;
  return st;
}

/** Ortho (F8) Shift ile geçici tersine döner (AutoCAD) */
export const orthoActive = (ortho, shift) => !!ortho !== !!shift;

/**
 * İz yolları: edinilmiş her noktadan geçen sonsuz doğrular. angles yön kümesidir (π modülünde tekilleşir):
 * OTRACK yalnız dik → [ua, ua + π/2]; POLARMODE 2 → polar açıların tümü.
 * @returns {{o: number[], a: number, src: 'track', pt: object}[]}
 */
export function trackLines(tracks, angles) {
  const dirs = [];
  for (const a of angles) { const n = normAng(a) % Math.PI; if (!dirs.some((x) => Math.abs(x - n) < 1e-9 || Math.abs(x - n) > Math.PI - 1e-9)) dirs.push(n); }
  const out = [];
  for (const t of tracks || []) for (const a of dirs) out.push({ o: [t.x, t.y], a, src: 'track', pt: t });
  return out;
}
/** Polar ışınları: tabandan çıkan yarı doğrular */
export const polarRays = (base, angles) => (base ? angles.map((a) => ({ o: [base[0], base[1]], a, src: 'polar', ray: true })) : []);

/** İki doğrunun (o + t·u) kesişimi; paralelse null. Dönüş: {x, y, t1, t2} */
export function lineX(l1, l2) {
  const u1 = dir(l1.a), u2 = dir(l2.a);
  const den = u1[0] * u2[1] - u1[1] * u2[0];
  if (Math.abs(den) < 1e-9) return null;
  const dx = l2.o[0] - l1.o[0], dy = l2.o[1] - l1.o[1];
  const t1 = (dx * u2[1] - dy * u2[0]) / den, t2 = (dx * u1[1] - dy * u1[0]) / den;
  let x = l1.o[0] + t1 * u1[0], y = l1.o[1] + t1 * u1[1];
  // eksen doğrultulu yolda koordinat tam kökeninkidir
  if (u1[0] === 0) x = l1.o[0]; else if (u2[0] === 0) x = l2.o[0];
  if (u1[1] === 0) y = l1.o[1]; else if (u2[1] === 0) y = l2.o[1];
  return { x, y, t1, t2 };
}
const samePt = (a, b) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;

/**
 * Hizalama çözümü: imlece dik uzaklığı ≤ tol olan yollar; iki yolun (farklı kökenli) kesişimi imlece tol·1,5'ten
 * yakınsa o seçilir (AutoCAD: iki iz yolunun / iz ile polar ışınının kesişimi), yoksa en yakın tek yol.
 * @param {number[]} p imleç (dünya)
 * @param {{o: number[], a: number, src: string, ray?: boolean}[]} lines
 * @returns {{x: number, y: number, kind: 'int'|'path', paths: object[], t: number[]}|null} t: her yolun kökeninden işaretli uzaklık
 */
export function resolveAlignment(p, lines, tol) {
  const near = [];
  for (const l of lines) {
    const [ux, uy] = dir(l.a), dx = p[0] - l.o[0], dy = p[1] - l.o[1];
    const t = dx * ux + dy * uy;
    if (l.ray && t <= EPS) continue;
    const perp = Math.abs(dx * uy - dy * ux);
    if (perp <= tol) near.push({ l, t, perp });
  }
  if (!near.length) return null;
  let best = null;
  for (let i = 0; i < near.length; i++) {
    for (let j = i + 1; j < near.length; j++) {
      const A = near[i].l, B = near[j].l;
      if (samePt(A.o, B.o)) continue; // aynı noktadan geçen iki yol kökende kesişir: anlamsız
      const X = lineX(A, B);
      if (!X || (A.ray && X.t1 <= EPS) || (B.ray && X.t2 <= EPS)) continue;
      const dist = Math.hypot(X.x - p[0], X.y - p[1]);
      if (dist <= tol * 1.5 && (!best || dist < best.dist)) best = { X, A, B, dist };
    }
  }
  if (best) return { x: best.X.x, y: best.X.y, kind: 'int', paths: [best.A, best.B], t: [best.X.t1, best.X.t2] };
  near.sort((a, b) => a.perp - b.perp || (a.l.src === 'polar' ? -1 : 1));
  const n = near[0], [ux, uy] = dir(n.l.a);
  return { x: n.l.o[0] + n.t * ux, y: n.l.o[1] + n.t * uy, kind: 'path', paths: [n.l], t: [n.t] };
}

/**
 * Yol üzerinde kökenden işaretli uzaklıktaki nokta; PolarSnap için adım yuvarlaması.
 * @returns {number[]}
 */
export function pointOnPath(l, t, step = 0) {
  const d = step > 0 ? snapDist(t, step) : t, [ux, uy] = dir(l.a);
  return [l.o[0] + d * ux, l.o[1] + d * uy];
}

/**
 * Doğrudan mesafe girişi iz yolundayken: AutoCAD mesafeyi edinilen noktadan (polar ışınında tabandan) yol boyunca,
 * imlecin bulunduğu yöne ölçer.
 */
export function alongPath(l, cursor, dist) {
  const [ux, uy] = dir(l.a);
  const t = (cursor[0] - l.o[0]) * ux + (cursor[1] - l.o[1]) * uy;
  const sg = l.ray || t >= 0 ? 1 : -1;
  return [l.o[0] + sg * dist * ux, l.o[1] + sg * dist * uy];
}

/** Yolun imlece bakan yönü (derece, [0, 360)) — ipucu metni için */
export function pathAngleDeg(l, t) { return +((normAng(t < 0 ? l.a + Math.PI : l.a) / D2R).toFixed(6)) % 360; }

/**
 * İz noktası edinimi (bekleme ya da Shift): aynı noktada yeniden bekleme/Shift edinilmiş noktayı bırakır (AutoCAD).
 * TT ile eklenen geçici noktalar (tmp) sayılmaz ve korunur; kalıcılar en çok MAX_TRACKS (en eskisi düşer).
 * @returns {object[]} yeni liste
 */
export function toggleTrack(tracks, pt) {
  const list = tracks || [];
  if (list.some((q) => !q.tmp && q.k === pt.k)) return list.filter((q) => q.tmp || q.k !== pt.k);
  const all = [...list, pt], perm = all.filter((q) => !q.tmp);
  return all.filter((q) => q.tmp || perm.indexOf(q) >= perm.length - MAX_TRACKS);
}

// ---------------------------------------------------------------- komut seçenekleri (SNAP / GRID / ORTHO)
const fold = (s) => String(s ?? '').trim().toLocaleUpperCase('tr-TR').replace(/Ç/g, 'C').replace(/Ğ/g, 'G').replace(/[İI]/g, 'I').replace(/Ö/g, 'O').replace(/Ş/g, 'S').replace(/Ü/g, 'U').replace(/^_/, '');
/** ON/OFF ve Türkçe karşılıkları (AÇ/KAPAT); tanınmazsa null */
export function parseOnOff(s) {
  const k = fold(s);
  if (['ON', 'AC', 'ACIK', '1'].includes(k)) return true;
  if (['OFF', 'KAPAT', 'KAPALI', 'KAP', 'K', '0'].includes(k)) return false;
  return null;
}
/**
 * SNAP / GRID istemi yanıtı: {kind: 'on'|'off'|'spacing'|'aspect'|'type'|'snap'|'unsupported'|'bad', value?, times?}
 * GRID'de "2X" yakalama aralığının katıdır (times). Türkçe: AÇ, KAPAT, ENBOY (E), TÜR (T), YAKALAMA (Y).
 */
export function parseSnapGridOpt(s, cmd = 'SNAP') {
  const raw = String(s ?? '').trim();
  const oo = parseOnOff(raw);
  if (oo != null && !/^[01]$/.test(raw)) return { kind: oo ? 'on' : 'off' };
  const m = raw.replace(',', '.').match(/^(\d+(?:\.\d*)?|\.\d+)\s*(X)?$/i);
  if (m) {
    const v = +m[1];
    if (m[2]) return cmd === 'GRID' && v >= 0 ? { kind: 'spacing', times: v } : { kind: 'bad' };
    return cmd === 'GRID' ? (v >= 0 ? { kind: 'spacing', value: v } : { kind: 'bad' }) : v > 0 ? { kind: 'spacing', value: v } : { kind: 'bad' };
  }
  const k = fold(raw);
  if (['A', 'ASPECT', 'E', 'ENBOY', 'EN-BOY'].includes(k)) return { kind: 'aspect' };
  if (cmd === 'SNAP' && ['T', 'TYPE', 'TUR'].includes(k)) return { kind: 'type' };
  if (cmd === 'GRID' && ['S', 'SNAP', 'Y', 'YAKALAMA'].includes(k)) return { kind: 'snap' };
  if (cmd === 'SNAP' && ['S', 'STYLE', 'STIL'].includes(k)) return { kind: 'style' };
  if (cmd === 'SNAP' && ['L', 'LEGACY', 'ESKI'].includes(k)) return { kind: 'unsupported' };
  if (cmd === 'GRID' && ['M', 'MAJOR', 'ANA', 'D', 'ADAPTIVE', 'UYARLAMALI', 'L', 'LIMITS', 'SINIRLAR', 'F', 'FOLLOW', 'IZLE'].includes(k)) return { kind: 'unsupported' };
  return { kind: 'bad' };
}
/** SNAP Stil seçeneği: Standard (S/DIKDORTGEN) → 0, Isometric (I/IZOMETRIK) → 1, tanınmazsa null */
export function parseSnapStyle(s) {
  const k = fold(s);
  if (['I', 'ISOMETRIC', 'IZOMETRIK', 'ISO', 'IZO'].includes(k)) return 1;
  if (['S', 'STANDARD', 'STANDART', 'D', 'DIKDORTGEN'].includes(k)) return 0;
  return null;
}
/** SNAP Tür seçeneği: Polar (P/KUTUPSAL) → 1, Grid (G/IZGARA) → 0, tanınmazsa null */
export function parseSnapType(s) {
  const k = fold(s);
  if (['P', 'POLAR', 'KUTUPSAL', 'PS', 'POLARSNAP'].includes(k)) return 1;
  if (['G', 'GRID', 'I', 'IZGARA', 'R', 'RECTANGULAR', 'DIKDORTGEN'].includes(k)) return 0;
  return null;
}
