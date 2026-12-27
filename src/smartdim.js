// Akıllı ölçü (DIM), DIMBASELINE / DIMCONTINUE ve QDIM hesapları — DOM yok.
// Üretilen nesneler VoltCAD'in mevcut ölçü biçimindedir (editor.js DLI/DAL/DRA/DDI/DAN/DAR/DOR ile aynı alanlar);
// dxf2004.js bunları gerçek DIMENSION + anonim *D bloğu olarak yazar (yay uzunluğu hariç — o patlatılarak yazılır).
//
// Bağıntılar (düzlem analitik geometri):
//   döndürülmüş doğrusal ölçü: u = (cos θ, sin θ), n = (−sin θ, cos θ); ölçü = |(p2 − p1)·u|
//   ölçü çizgisinin konumu yalnız normal koordinatıyla belirlenir: s = L·n (L: ölçü çizgisi üzerindeki herhangi nokta)
//   DXF 10 (definitionPoint) AutoCAD kabulüyle 2. uzatma çizgisinin ölçü çizgisini kestiği noktadır: d = p2 + n·(s − p2·n)
//   taban çizgisi (DIMBASELINE): sₖ = s₀ + k·σ·DIMDLI (σ: ölçülen noktalardan ölçü çizgisine doğru yön işareti)
//   sürekli ölçü (DIMCONTINUE): aynı s, yeni ölçünün 1. uzatma çizgisi öncekinin 2. uzatma çizgisi
//   açısal zincir: merkez c, ok yayı yarıçapı R; taban modunda Rₖ = R₀ + k·DIMDLI, yön (CCW/CW) taban ölçüsünden alınır
// Kaynak notu: ölçü noktası kabulleri DXF başvurusu (Autodesk, DIMENSION grup kodları 10/13/14/15/50) ve
// ezdxf `render/dim_linear.py` (MIT) belgelendirmesindeki tanımlarla aynıdır; kod alınmamıştır, burada yazılmıştır.
import { isTiltedOcs, ocsMatrix, ocsApply, planeCopy } from './ocs.js';
import { t } from './i18n.js';
import { dimString } from './dim/format.js';
import { rawMeasure, isAngularDim } from './dim/measure.js';

export const TAU = Math.PI * 2;
/** AutoCAD varsayılanı: DIMDLI 3,75 / DIMTXT 2,5 = 1,5 */
export const DLI_FACTOR = 1.5;

const P = (p) => (Array.isArray(p) ? { x: p[0], y: p[1], z: 0 } : { x: p.x, y: p.y, z: 0 });
const A = (p) => (Array.isArray(p) ? [p[0], p[1]] : [p.x, p.y]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const len = (v) => Math.hypot(v[0], v[1]);
const rotV = (p, a) => { const c = Math.cos(a), s = Math.sin(a); return [p[0] * c - p[1] * s, p[0] * s + p[1] * c]; };
/** açıyı [0, 2π) aralığına indirger */
export const norm = (a) => { a %= TAU; if (a < 0) a += TAU; return a >= TAU ? 0 : a; };
const angOf = (c, p) => Math.atan2(p[1] - c[1], p[0] - c[0]);
const EPS = 1e-9;

/** Ölçüye taşınan stil alanları (DIMSTYLE karşılıkları) — DIMCONTINUEMODE=1 gibi taban ölçüsünden kopyalanır */
export const STYLE_KEYS = ['layer', 'colorIndex', 'lineType', 'lineweight', 'styleName', '_dimTxt', '_dimAsz', '_dimExo', '_dimExe', '_prec', '_aprec', '_dsep', '_tick', '_lfac', '_suffix', '_dimGap', '_dv', '_dovr'];

const OPTIONAL = new Set(['_dimExo', '_dimExe', '_dimGap', '_dv', '_dovr']); // _dovr: yoksa ölçü sonraki değişiklikte stilden kurulur, değeri değişirdi
/** Taban ölçüsünün stil özellikleri; VoltCAD dışı (DWG'den gelen) ölçüde geçerli stil + taban katmanı/rengi */
export function styleOf(e, cur = {}) {
  if (!e) return { ...cur };
  if (!e._native) {
    const o = { ...cur };
    if (e.layer != null) o.layer = e.layer;
    if (e.colorIndex != null) o.colorIndex = e.colorIndex;
    return o;
  }
  const o = { ...cur };
  for (const k of STYLE_KEYS) if (e[k] !== undefined) o[k] = structuredClone(e[k]); else if (OPTIONAL.has(k)) delete o[k]; // taban ölçüsünde yoksa geçerli stilinki de karışmaz
  return o;
}

/** Taban çizgisi aralığı: DIMDLI > 0 ise o, değilse 1,5 × yazı yüksekliği */
export function dliOf(dli, txt) {
  const v = +dli;
  if (v > 0 && Number.isFinite(v)) return v;
  const t = +txt;
  return DLI_FACTOR * (t > 0 && Number.isFinite(t) ? t : 2.5);
}

// ---------------------------------------------------------------------------------------------
// Doğrusal ölçü yönü
// ---------------------------------------------------------------------------------------------

/**
 * DLI kuralı: imleç ölçülen noktaların UCS kutusunun yalnız solunda/sağında → düşey, yalnız üstünde/altında → yatay;
 * köşe bölgelerinde ve kutunun içinde büyük sapma yönü. ua: UCS X ekseni açısı. Dönüş: döndürme açısı (rad, dünya).
 */
export function autoRotation(p1, p2, c, ua = 0) {
  const [q1, q2, cc] = [p1, p2, c].map((p) => rotV(A(p), -ua));
  const mx = (q1[0] + q2[0]) / 2, my = (q1[1] + q2[1]) / 2;
  const outX = cc[0] < Math.min(q1[0], q2[0]) || cc[0] > Math.max(q1[0], q2[0]);
  const outY = cc[1] < Math.min(q1[1], q2[1]) || cc[1] > Math.max(q1[1], q2[1]);
  return (outX && !outY ? Math.PI / 2 : !outX && outY ? 0 : Math.abs(cc[1] - my) >= Math.abs(cc[0] - mx) ? 0 : Math.PI / 2) + ua;
}

/**
 * Seçilen çizgi için ölçü türü (AutoCAD DIM gibi imleç konumuna göre):
 *   çizgi UCS'ye göre yatay/düşey → döndürülmüş doğrusal (0° / 90°)
 *   imleç çizginin kutusunun içinde veya çizgiye dik şeridinde → hizalı (aligned)
 *   imleç kutunun yalnız üstünde/altında → yatay, yalnız solunda/sağında → düşey
 * Dönüş {aligned, rot}
 */
export function lineDimMode(a, b, c, ua = 0) {
  const [q1, q2, cc] = [a, b, c].map((p) => rotV(A(p), -ua));
  const d = sub(q2, q1), L = len(d);
  if (L < EPS) return { aligned: false, rot: autoRotation(a, b, c, ua) };
  const tol = L * 1e-9;
  if (Math.abs(d[1]) <= tol) return { aligned: false, rot: ua };
  if (Math.abs(d[0]) <= tol) return { aligned: false, rot: ua + Math.PI / 2 };
  const outX = cc[0] < Math.min(q1[0], q2[0]) || cc[0] > Math.max(q1[0], q2[0]);
  const outY = cc[1] < Math.min(q1[1], q2[1]) || cc[1] > Math.max(q1[1], q2[1]);
  if (!outX && !outY) return { aligned: true, rot: 0 };
  if (outX && !outY) return { aligned: false, rot: ua + Math.PI / 2 };
  if (!outX && outY) return { aligned: false, rot: ua };
  const t = dot(sub(cc, q1), d) / (L * L);
  if (t >= 0 && t <= 1) return { aligned: true, rot: 0 };
  return { aligned: false, rot: autoRotation(a, b, c, ua) };
}

// ---------------------------------------------------------------------------------------------
// Ölçü nesneleri
// ---------------------------------------------------------------------------------------------

/**
 * Doğrusal (döndürülmüş, DXF 70 = 0) veya hizalı (70 = 1) ölçü. loc: ölçü çizgisi üzerindeki nokta.
 * Ölçü değeri ~0 ise null.
 */
export function linearDim(p1, p2, loc, { aligned = false, rot = 0, props = {}, text = '' } = {}) {
  const a1 = A(p1), a2 = A(p2), l = A(loc);
  const d = sub(a2, a1);
  const ang = aligned ? Math.atan2(d[1], d[0]) : rot;
  const u = [Math.cos(ang), Math.sin(ang)], n = [-u[1], u[0]];
  const meas = Math.abs(dot(d, u));
  const scale = Math.max(1, Math.abs(a1[0]), Math.abs(a1[1]), Math.abs(a2[0]), Math.abs(a2[1]));
  if (!(meas > scale * 1e-12) || (aligned && len(d) < EPS)) return null;
  const s = dot(l, n);
  const def = [a2[0] + n[0] * (s - dot(a2, n)), a2[1] + n[1] * (s - dot(a2, n))];
  return {
    type: 'DIMENSION', _native: true, ...props, dimensionType: aligned ? 1 : 0, rotationAngle: aligned ? 0 : rot,
    subDefinitionPoint1: P(a1), subDefinitionPoint2: P(a2), definitionPoint: P(def), text: text || '',
  };
}

/** Yarıçap ('rad') / çap ('dia') ölçüsü: loc = ok/yazı konumu (çember dışındaysa kılavuz oraya uzar) */
export function radialDim(kind, center, radius, loc, { props = {}, text = '' } = {}) {
  const c = A(center), l = A(loc);
  if (!(radius > 0)) return null;
  let p = l;
  if (len(sub(l, c)) < radius * 1e-9) p = [c[0] + radius, c[1]]; // merkeze tıklama: yön tanımsız → 0°
  return { type: 'DIMENSION', _native: true, _kind: kind, ...props, text: text || '', centerPoint: P(c), arcPoint: P(p), radius };
}

/** Yay uzunluğu ölçüsü: yay CCW start→end (rad), loc: ölçü yayının konumu */
export function arcLengthDim(arc, loc, { props = {}, text = '' } = {}) {
  const c = A(arc.center), r = arc.radius;
  if (!(r > 0)) return null;
  return {
    type: 'DIMENSION', _native: true, _kind: 'arclen', ...props, text: text || '', centerPoint: P(c),
    firstPoint: P([c[0] + r * Math.cos(arc.start), c[1] + r * Math.sin(arc.start)]),
    arcPoint: P([c[0] + r * Math.cos(arc.end), c[1] + r * Math.sin(arc.end)]), textPoint: P(loc),
  };
}

/** 3 noktalı açısal ölçü: köşe, iki kol noktası, ölçü yayı konumu (konumun bulunduğu açı aralığı ölçülür) */
export function angular3Dim(vertex, p1, p2, loc, { props = {}, text = '' } = {}) {
  const c = A(vertex), a = A(p1), b = A(p2);
  if (len(sub(a, c)) < EPS || len(sub(b, c)) < EPS) return null;
  const sw = norm(angOf(c, b) - angOf(c, a));
  if (sw < 1e-12) return null; // kollar çakışık
  return { type: 'DIMENSION', _native: true, _kind: 'ang', ...props, text: text || '', centerPoint: P(c), firstPoint: P(a), arcPoint: P(b), textPoint: P(loc) };
}

/** Yayın açısı: konum yay aralığı dışındaysa ölçü yayı yay ortasına alınır (her zaman yayın kendi açısı ölçülür) */
export function arcAngleDim(arc, loc, opts = {}) {
  const c = A(arc.center), l = A(loc), r = arc.radius;
  const sw = norm(arc.end - arc.start) || TAU;
  if (sw >= TAU - 1e-12) return null;
  const R = len(sub(l, c)) || r;
  let t = l;
  const rel = norm(angOf(c, l) - arc.start);
  if (!(rel > 1e-9 && rel < sw - 1e-9)) { const m = arc.start + sw / 2; t = [c[0] + R * Math.cos(m), c[1] + R * Math.sin(m)]; }
  return angular3Dim(c, [c[0] + r * Math.cos(arc.start), c[1] + r * Math.sin(arc.start)], [c[0] + r * Math.cos(arc.end), c[1] + r * Math.sin(arc.end)], t, opts);
}

/**
 * İki çizgi arası açı (editor.js DAN ile aynı kabul): kollar kesişimden tıklanan noktaların bulunduğu tarafa,
 * boyları kesişime en uzak uç kadar. l = {a:[x,y], b:[x,y], pick:[x,y]}. Paralelse null.
 */
export function angularLinesDim(l1, l2, loc, opts = {}) {
  const a1 = A(l1.a), b1 = A(l1.b), a2 = A(l2.a), b2 = A(l2.b);
  const d1 = sub(b1, a1), d2 = sub(b2, a2);
  const den = d1[0] * d2[1] - d1[1] * d2[0];
  if (Math.abs(den) < 1e-12 * Math.max(1, len(d1) * len(d2))) return null;
  const u = ((a2[0] - a1[0]) * d2[1] - (a2[1] - a1[1]) * d2[0]) / den;
  const X = [a1[0] + d1[0] * u, a1[1] + d1[1] * u];
  const arm = (a, b, click) => {
    const fa = len(sub(a, X)), fb = len(sub(b, X));
    const far = fb >= fa ? b : a, dir = sub(far, X), dl = len(dir) || 1;
    const sg = dot(sub(A(click), X), dir) >= 0 ? 1 : -1, L = Math.max(fa, fb) || 1;
    return [X[0] + (dir[0] / dl) * L * sg, X[1] + (dir[1] / dl) * L * sg];
  };
  return angular3Dim(X, arm(a1, b1, l1.pick), arm(a2, b2, l2.pick), loc, opts);
}

/** Koordinat ölçüsü: axis 'X' (X değeri, kılavuz düşey) | 'Y'; leader: kılavuz ucu */
export function ordinateDim(feature, leader, origin, axis, { props = {}, text = '', ang = 0 } = {}) {
  return { type: 'DIMENSION', _native: true, _kind: 'ord', _axis: axis === 'Y' ? 'Y' : 'X', ...props, text: text || '', basePoint: P(origin || [0, 0]), firstPoint: P(feature), textPoint: P(leader), ...(ang ? { _ordA: ang } : {}) };
}
/** Koordinat ölçüsünün ölçtüğü X ekseninin açısı: _ordA; dosyadan gelen ölçüde ham kaydın DXF 51 değerinin eksisi */
export function ordAngle(e) {
  if (e._kind || e._native) return e._ordA || 0;
  const r = e._pass?.rec, i = Array.isArray(r) ? r.findIndex(([c]) => c === 51) : -1;
  return i < 0 ? 0 : -r[i][1] * Math.PI / 180 || 0;
}
/** Koordinat ölçüsünün orijini: DOR'un Orijin seçeneğiyle verilen nokta; UCS ya da alan (model / pafta) değiştiyse UCS orijini */
export function ordDatum(ed) {
  const g = ed.app?.ordOrigin, o = ed.ucs?.o;
  return g && g.doc === ed.doc && g.ucs === (ed.ucs || null) ? [g[0], g[1]] : o ? [o[0], o[1]] : [0, 0];
}
export const setOrdDatum = (ed, p) => { ed.app.ordOrigin = Object.assign([p[0], p[1]], { doc: ed.doc, ucs: ed.ucs || null }); };
/** DOR kuralı: kılavuz yatay yönde baskınsa Y, düşey yönde baskınsa X koordinatı */
export const ordinateAxis = (feature, leader, ang = 0) => { const [x, y] = rotV(sub(leader, feature), -ang); return Math.abs(x) >= Math.abs(y) ? 'Y' : 'X'; };

/** Ölçü değeri (çizim birimi; açısal: derece) — iletiler ve testler için */
export function dimValue(e) {
  if (e?.type === 'DIMENSION' && !e._native && !e._kind) { const v = rawMeasure(e); return isAngularDim(e) ? (v * 180) / Math.PI : v; } // dosyadan gelen ölçü: bekleyen ölçekle
  const info = dimInfo(e);
  if (e?._kind === 'rad' || e?._kind === 'jog') return e.radius;
  if (e?._kind === 'dia') return 2 * e.radius;
  if (e?._kind === 'arclen') { const c = A(e.centerPoint), f = A(e.firstPoint), b = A(e.arcPoint); return len(sub(f, c)) * (norm(angOf(c, b) - angOf(c, f)) || TAU); }
  if (!info) return null;
  if (info.kind === 'linear') { const u = [Math.cos(info.rot), Math.sin(info.rot)]; return Math.abs(dot(sub(info.p2, info.p1), u)); }
  if (info.kind === 'ang') return (info.sweep * 180) / Math.PI;
  if (info.kind === 'ord') return rotV(sub(info.f, info.o), -info.ang)[info.axis === 'X' ? 0 : 1];
  return null;
}

// ---------------------------------------------------------------------------------------------
// Seçilen nesnenin çözümlenmesi (akıllı DIM)
// ---------------------------------------------------------------------------------------------

/**
 * Nesnenin tıklanan parçası: {kind:'line', a, b} | {kind:'circle', center, radius} | {kind:'arc', center, radius, start, end}
 * (yay CCW start→end, rad). LWPOLYLINE/POLYLINE2D'de tıklanan parça (düz → çizgi, bulge'lı → yay).
 * segPoly: (e, p) => polySegmentAt sonucu (measuregeom.js) — bağımlılık dışarıdan verilir.
 */
export function analyzePick(e, p, segPoly = null) {
  if (!e) return null;
  if (isTiltedOcs(e)) { // eğik düzlem: yay üstten görünüşte yay değil; daire merkezi ve düz kenar çizildikleri yerde
    if (e.type === 'CIRCLE') return e.radius > 0 ? { kind: 'circle', center: ocsApply(ocsMatrix(e), [e.center.x, e.center.y]), radius: e.radius } : null;
    if (e.type === 'ARC' || segPoly?.(e, p)?.kind === 'arc') return null;
  }
  const fl = e.extrusionDirection?.z < -0.5 ? -1 : 1;
  switch (e.type) {
    case 'LINE': {
      const a = [e.startPoint.x, e.startPoint.y], b = [e.endPoint.x, e.endPoint.y];
      return len(sub(b, a)) > EPS ? { kind: 'line', a, b } : null;
    }
    case 'CIRCLE': return e.radius > 0 ? { kind: 'circle', center: [e.center.x * fl, e.center.y], radius: e.radius } : null;
    case 'ARC': {
      let a0 = e.startAngle, a1 = e.endAngle;
      if (fl < 0) { const s = Math.PI - a1; a1 = Math.PI - a0; a0 = s; }
      return e.radius > 0 ? { kind: 'arc', center: [e.center.x * fl, e.center.y], radius: e.radius, start: norm(a0), end: norm(a1) } : null;
    }
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      const s = segPoly?.(e, p);
      if (!s) return null;
      if (s.kind === 'line') return { kind: 'line', a: s.a, b: s.b, seg: s.i };
      const c = s.center, sa = angOf(c, s.a), sb = angOf(c, s.b);
      return s.theta > 0 ? { kind: 'arc', center: c, radius: s.r, start: norm(sa), end: norm(sb), seg: s.i } : { kind: 'arc', center: c, radius: s.r, start: norm(sb), end: norm(sa), seg: s.i };
    }
    default: return null;
  }
}

/** Akıllı DIM'in önizleme etiketi */
export function pickLabel(pk) {
  return pk?.kind === 'line' ? t('Doğrusal / hizalı ölçü') : pk?.kind === 'circle' ? t('Çap ölçüsü (R: yarıçap)') : pk?.kind === 'arc' ? t('Yarıçap ölçüsü (D: çap, L: yay boyu, A: açı)') : '';
}

// ---------------------------------------------------------------------------------------------
// DIMBASELINE / DIMCONTINUE
// ---------------------------------------------------------------------------------------------

/**
 * Ölçünün zincir için çözümlemesi:
 *   doğrusal/hizalı (VoltCAD veya DWG/DXF 70 = 0/1) → {kind:'linear', p1, p2, rot, s, aligned}
 *   açısal (VoltCAD 'ang' veya DXF 70 = 5)          → {kind:'ang', c, f, a, A1, A2, dir, sweep, R}
 *   koordinat (VoltCAD 'ord' veya DXF 70 = 6)       → {kind:'ord', o, f, t, axis}
 * Diğerleri (yarıçap, çap, yay boyu, 2 doğrulu açı) → null
 */
export function dimInfo(e) {
  if (!e || e.type !== 'DIMENSION') return null;
  const raw = !e._native && !e._kind ? (e.dimensionType ?? 0) & 15 : null;
  const k = e._kind || (raw === 5 ? 'ang' : raw === 6 ? 'ord' : null);
  if (!k) {
    if (raw != null && raw > 1) return null;
    if (!e.subDefinitionPoint1 || !e.subDefinitionPoint2) return null;
    const p1 = A(e.subDefinitionPoint1), p2 = A(e.subDefinitionPoint2);
    const aligned = ((e.dimensionType ?? 0) & 15) === 1;
    const d = sub(p2, p1);
    if (aligned && len(d) < EPS) return null;
    const rot = aligned ? Math.atan2(d[1], d[0]) : +e.rotationAngle || 0;
    const n = [-Math.sin(rot), Math.cos(rot)];
    const dl = A(e.definitionPoint || e.subDefinitionPoint2);
    return { kind: 'linear', p1, p2, rot, s: dot(dl, n), aligned };
  }
  if (k === 'ang') {
    // VoltCAD: centerPoint, firstPoint, arcPoint, textPoint · DXF 5: 15 merkez, 13/14 kollar, 10 yay konumu
    const native = !!e._kind;
    const c = A(native ? e.centerPoint : e.centerPoint), f = A(native ? e.firstPoint : e.subDefinitionPoint1 || {}), a = A(native ? e.arcPoint : e.subDefinitionPoint2 || {});
    const t = A((native ? e.textPoint : e.definitionPoint) || (native ? e.arcPoint : e.subDefinitionPoint2));
    if (![...c, ...f, ...a, ...t].every(Number.isFinite)) return null;
    const A1 = angOf(c, f), A2 = angOf(c, a);
    const sw = norm(A2 - A1);
    if (sw < 1e-12) return null;
    const rel = norm(angOf(c, t) - A1);
    // konum f→a (CCW) aralığındaysa o açı, değilse bütünleyeni (a→f CCW = f→a CW) ölçülür (geometry.js dimSpecial ile aynı)
    const dir = rel > sw ? -1 : 1, sweep = dir > 0 ? sw : TAU - sw;
    return { kind: 'ang', c, f, a, A1, A2, dir, sweep, R: len(sub(t, c)) || len(sub(f, c)) };
  }
  if (k === 'ord') {
    if (e._kind) return { kind: 'ord', o: A(e.basePoint || { x: 0, y: 0 }), f: A(e.firstPoint), t: A(e.textPoint), axis: e._axis === 'Y' ? 'Y' : 'X', ang: e._ordA || 0 };
    if (!e.subDefinitionPoint1 || !e.subDefinitionPoint2) return null;
    return { kind: 'ord', o: A(e.definitionPoint || { x: 0, y: 0 }), f: A(e.subDefinitionPoint1), t: A(e.subDefinitionPoint2), axis: (e.dimensionType ?? 0) & 64 ? 'X' : 'Y', ang: ordAngle(e) };
  }
  return null;
}

/** Zincire uygun ölçü mü (DIMBASELINE/DIMCONTINUE taban ölçüsü) */
export const isChainable = (e) => !!dimInfo(e);

/**
 * Zincir başlangıcı. mode: 'baseline' | 'continue'. pick: taban ölçüsü tıklanarak seçildiyse tıklama noktası —
 * en yakın uzatma çizgisi (açısalda en yakın kol) başlangıç alınır; yoksa taban modunda 1., sürekli modda 2. uzatma çizgisi.
 * style: yeni ölçülerin stil/katman özellikleri (styleOf ile).
 */
export function startChain(e, mode, pick = null, style = {}) {
  const info = dimInfo(e);
  if (!info) return null;
  const base = mode === 'baseline';
  if (info.kind === 'linear') {
    const u = [Math.cos(info.rot), Math.sin(info.rot)], n = [-u[1], u[0]];
    let first = base; // true: 1. uzatma çizgisi
    if (pick) { const q = A(pick); first = Math.abs(dot(sub(q, info.p1), u)) <= Math.abs(dot(sub(q, info.p2), u)); }
    const from = first ? info.p1 : info.p2, other = first ? info.p2 : info.p1;
    // σ: ölçülen noktalardan ölçü çizgisine doğru; ölçü çizgisi noktalar arasında/üzerindeyse uzak noktaya göre, o da yoksa +n
    const sf = info.s - dot(from, n), so = info.s - dot(other, n);
    const sgn = Math.abs(sf) >= Math.abs(so) ? Math.sign(sf) || Math.sign(so) || 1 : Math.sign(so) || Math.sign(sf) || 1;
    return { kind: 'linear', mode, rot: info.rot, from, s: info.s, sgn, n: 0, style };
  }
  if (info.kind === 'ang') {
    let first = base;
    if (pick) { const ap = angOf(info.c, A(pick)); const d1 = Math.abs(Math.atan2(Math.sin(ap - info.A1), Math.cos(ap - info.A1))), d2 = Math.abs(Math.atan2(Math.sin(ap - info.A2), Math.cos(ap - info.A2))); first = d1 <= d2; }
    // taban: başlangıç kolundan tabanın diğer koluna doğru; sürekli: tabanın uzağındaki yöne devam
    const dir = base ? (first ? info.dir : -info.dir) : (first ? -info.dir : info.dir);
    const fromA = first ? info.A1 : info.A2, fromP = first ? info.f : info.a;
    return { kind: 'ang', mode, c: info.c, fromA, fromP, dir, R: info.R, n: 0, style };
  }
  // koordinat: aynı orijin ve eksen; kılavuz uçları taban ölçüsününkiyle hizalı
  return { kind: 'ord', mode, o: info.o, axis: info.axis, ang: info.ang, t: info.t, n: 0, style };
}

/**
 * Zincirde sonraki ölçü: {ent, chain} (chain: güncellenmiş zincir durumu) ya da geçersiz noktada null.
 * dli: taban çizgisi aralığı (DIMDLI). text: yazı geçersiz kılma ('<>' ölçü değeri).
 */
export function chainNext(chain, pick, { dli = 0, text = '' } = {}) {
  if (!chain) return null;
  const p = A(pick);
  const props = chain.style || {};
  if (chain.kind === 'linear') {
    const n = [-Math.sin(chain.rot), Math.cos(chain.rot)];
    const s = chain.mode === 'baseline' ? chain.s + chain.sgn * dli : chain.s;
    const loc = [n[0] * s, n[1] * s];
    const ent = linearDim(chain.from, p, loc, { rot: chain.rot, props, text });
    if (!ent) return null;
    const next = chain.mode === 'baseline' ? { ...chain, s, n: chain.n + 1 } : { ...chain, from: p, n: chain.n + 1 };
    return { ent, chain: next };
  }
  if (chain.kind === 'ang') {
    const c = chain.c, ap = angOf(c, p);
    if (len(sub(p, c)) < EPS) return null;
    const sweep = norm((ap - chain.fromA) * chain.dir);
    if (sweep < 1e-9) return null;
    const R = chain.mode === 'baseline' ? chain.R + dli : chain.R;
    const m = chain.fromA + chain.dir * sweep / 2;
    const t = [c[0] + R * Math.cos(m), c[1] + R * Math.sin(m)];
    const ent = angular3Dim(c, chain.fromP, p, t, { props, text });
    if (!ent) return null;
    const next = chain.mode === 'baseline' ? { ...chain, R, n: chain.n + 1 } : { ...chain, fromA: ap, fromP: p, n: chain.n + 1 };
    return { ent, chain: next };
  }
  const q = rotV(p, -chain.ang), t0 = rotV(chain.t, -chain.ang);
  const lead = rotV(chain.axis === 'X' ? [q[0], t0[1]] : [t0[0], q[1]], chain.ang);
  const ent = ordinateDim(p, lead, chain.o, chain.axis, { props, text, ang: chain.ang });
  return { ent, chain: { ...chain, n: chain.n + 1 } };
}

// ---------------------------------------------------------------------------------------------
// QDIM
// ---------------------------------------------------------------------------------------------

/**
 * Seçimden ölçü noktaları: çizgi uçları, polyline köşeleri, daire merkezi, yay merkezi + uçları, blok (armatür) yerleştirme
 * noktası, nokta, elips merkezi, spline uçları. Daire/yaylar ayrıca yarıçap/çap için döner.
 * Dönüş {points: [[x,y]...], circles: [{center:[x,y], radius}]}
 */
export function qdimCollect(ents) {
  const points = [], circles = [];
  const add = (x, y) => { if (Number.isFinite(x) && Number.isFinite(y)) points.push([x, y]); };
  for (const e of ents) {
    if (!e) continue;
    if (isTiltedOcs(e) && e.type !== 'INSERT') {
      const M = ocsMatrix(e), Q = qdimCollect([planeCopy(e)]);
      for (const q of Q.points) add(...ocsApply(M, q));
      for (const c of Q.circles) circles.push({ center: ocsApply(M, c.center), radius: c.radius });
      continue;
    }
    const fl = e.extrusionDirection?.z < -0.5 ? -1 : 1;
    switch (e.type) {
      case 'LINE': add(e.startPoint.x, e.startPoint.y); add(e.endPoint.x, e.endPoint.y); break;
      case 'LWPOLYLINE': case 'POLYLINE2D': for (const v of e.vertices || []) if (!(v.flag & 16)) add(v.x * fl, v.y); break;
      case 'CIRCLE': add(e.center.x * fl, e.center.y); circles.push({ center: [e.center.x * fl, e.center.y], radius: e.radius }); break;
      case 'ARC': {
        const pk = analyzePick(e, null);
        if (!pk) break;
        add(pk.center[0], pk.center[1]);
        add(pk.center[0] + pk.radius * Math.cos(pk.start), pk.center[1] + pk.radius * Math.sin(pk.start));
        add(pk.center[0] + pk.radius * Math.cos(pk.end), pk.center[1] + pk.radius * Math.sin(pk.end));
        circles.push({ center: pk.center, radius: pk.radius });
        break;
      }
      case 'INSERT': if (e.insertionPoint) add(...ocsApply(ocsMatrix(e), [e.insertionPoint.x, e.insertionPoint.y])); break;
      case 'POINT': if (e.position) add(e.position.x, e.position.y); break;
      case 'ELLIPSE': if (e.center) add(e.center.x, e.center.y); break;
      case 'SPLINE': { const cp = e.fitPoints?.length ? e.fitPoints : e.controlPoints || []; if (cp.length) { add(cp[0].x, cp[0].y); add(cp.at(-1).x, cp.at(-1).y); } break; }
      default: break;
    }
  }
  return { points, circles };
}

/** QDIM ölçü yönü: noktaların UCS kutusuna göre DLI kuralı (dönüş: döndürme açısı, dünya) */
export function qdimRotation(points, loc, ua = 0) {
  if (!points.length) return ua;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) { const q = rotV(p, -ua); x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
  return autoRotation(rotV([x0, y0], ua), rotV([x1, y1], ua), loc, ua);
}

/**
 * Noktaları ölçü yönündeki koordinata göre gruplar (aynı aks/sıra tek nokta) ve sıralar.
 * Her grupta ölçü çizgisine en yakın nokta temsilci olur (uzatma çizgileri kısa kalır). Dönüş [{v, p}] (v artan)
 */
export function qdimStations(points, rot, s = null) {
  const u = [Math.cos(rot), Math.sin(rot)], n = [-u[1], u[0]];
  const vs = points.map((p) => ({ v: dot(p, u), w: dot(p, n), p }));
  if (!vs.length) return [];
  let lo = Infinity, hi = -Infinity, big = 0;
  for (const q of vs) { lo = Math.min(lo, q.v); hi = Math.max(hi, q.v); big = Math.max(big, Math.abs(q.p[0]), Math.abs(q.p[1])); }
  const tol = Math.max((hi - lo) * 1e-9, big * 1e-12, 1e-12);
  vs.sort((a, b) => a.v - b.v);
  const out = [];
  for (const q of vs) {
    const last = out.at(-1);
    if (last && q.v - last.v0 <= tol) {
      if (s != null && Math.abs(q.w - s) < Math.abs(last.w - s)) { last.p = q.p; last.w = q.w; }
      continue;
    }
    out.push({ v: q.v, v0: q.v, w: q.w, p: q.p });
  }
  return out.map(({ v, p }) => ({ v, p }));
}

export const QDIM_MODES = { C: 'continuous', S: 'staggered', B: 'baseline', O: 'ordinate', R: 'radius', D: 'diameter' };

/**
 * QDIM ölçüleri. sel = qdimCollect(...) sonucu; loc: ölçü çizgisi konumu (imleç).
 * o: {mode, ua (UCS açısı), dli, datum ([x,y] referans noktası | null), origin (koordinat ölçüsü orijini), props, text}
 * Dönüş: ölçü nesneleri dizisi (geçersizse boş)
 */
export function qdimBuild(sel, loc, o = {}) {
  const { mode = 'continuous', ua = 0, dli = 0, datum = null, origin = [0, 0], props = {}, text = '' } = o;
  const l = A(loc);
  if (mode === 'radius' || mode === 'diameter') {
    const cs = sel.circles || [];
    if (!cs.length) return [];
    const c0 = cs[0].center;
    const th = len(sub(l, c0)) > EPS ? angOf(c0, l) : 0;
    return cs.map((c) => radialDim(mode === 'radius' ? 'rad' : 'dia', c.center, c.radius, [c.center[0] + c.radius * Math.cos(th), c.center[1] + c.radius * Math.sin(th)], { props, text })).filter(Boolean);
  }
  const pts = sel.points || [];
  if (mode === 'ordinate') {
    // KKS eksenleri (DOR gibi; ua = 0: dünya): imleç noktaların yalnız üstünde/altında → X koordinatları, yanında → Y koordinatları
    const rot = qdimRotation(pts, l, ua);
    const axis = Math.abs(Math.sin(rot - ua)) < 0.5 ? 'X' : 'Y';
    // ölçü yönü X → normal koordinatı y; Y → n = (−1, 0), normal koordinatı −x (temsilci: kılavuz ucuna en yakın nokta)
    const lu = rotV(l, -ua), st = qdimStations(pts, ua + (axis === 'X' ? 0 : Math.PI / 2), axis === 'X' ? lu[1] : -lu[0]);
    const og = datum ? A(datum) : A(origin);
    return st.map(({ p }) => { const q = rotV(p, -ua); return ordinateDim(p, rotV(axis === 'X' ? [q[0], lu[1]] : [lu[0], q[1]], ua), og, axis, { props, text, ang: ua }); });
  }
  if (pts.length < 2 && !(mode === 'baseline' && datum && pts.length)) return [];
  const rot = qdimRotation(datum ? [...pts, A(datum)] : pts, l, ua);
  const u = [Math.cos(rot), Math.sin(rot)], n = [-u[1], u[0]];
  const s = dot(l, n);
  const st = qdimStations(pts, rot, s);
  // σ: noktaların ağırlık merkezinden ölçü çizgisine doğru
  const wm = pts.reduce((acc, p) => acc + dot(p, n), 0) / pts.length;
  const sgn = Math.sign(s - wm) || 1;
  const at = (k) => [n[0] * (s + sgn * dli * k), n[1] * (s + sgn * dli * k)];
  const lin = (a, b, k) => linearDim(a, b, at(k), { rot, props, text });
  const out = [];
  if (mode === 'continuous') {
    for (let i = 0; i + 1 < st.length; i++) out.push(lin(st[i].p, st[i + 1].p, 0));
  } else if (mode === 'baseline') {
    let d0;
    if (datum) d0 = { v: dot(A(datum), u), p: A(datum) };
    else d0 = st[0];
    const rest = st.filter((q) => Math.abs(q.v - d0.v) > Math.max(1e-9 * Math.abs(d0.v), 1e-12) && q !== d0)
      .sort((a, b) => Math.abs(a.v - d0.v) - Math.abs(b.v - d0.v));
    rest.forEach((q, k) => out.push(lin(d0.p, q.p, k)));
  } else if (mode === 'staggered') {
    const m = st.length;
    for (let i = Math.floor(m / 2) - 1, k = 0; i >= 0; i--, k++) out.push(lin(st[i].p, st[m - 1 - i].p, k));
  }
  return out.filter(Boolean);
}

/** Ölçünün "<>" yerine geçen değeri, komut satırında gösterilecek düz yazıyla (birim, hane, önek / sonek ölçüden) */
export function dimValueText(e) {
  const v = dimValue(e);
  if (v == null) return '';
  const angular = e._kind === 'ang';
  return dimString({ ...e, text: '' }, angular ? (v * Math.PI) / 180 : v, { angular }).replace(/\\S\uE000?([^;^/#]*)[/#^]([^;]*);/g, ' $1/$2').replace(/\\X/g, ' ');
}
