// BLOKLAŞTIR (BLOCKIFY) — patlatılmış sembol gruplarını bulup INSERT'e çevirme: saf mantık, DOM yok.
// Kayıt ve arayüz: src/ext/blockify.js · Belge: docs/features/blockify.md
//
// Yöntem (ayrıntı belgede):
//   1) Şablon: kullanıcının seçtiği örnek grup (ya da kütüphanedeki bir blok tanımı) nesne nesne "öğelere" ayrılır
//      (count.js entityFeatures: doğru parçası, daire, yay, yazı). Dönüşümden bağımsız imza çıkarılır: nesne sınıfı sayıları,
//      kenar boyu histogramı (RMS yarıçapa bölünmüş), birleşim açıları dizisi, merkezden uzaklık momentleri (μ3, μ4).
//   2) Varsayım: şablonun "çapa" öğesi (en uzun kenar / yay kirişi / daire + ikinci nokta / tek daire) çizimdeki aynı türden
//      her öğeye eşlenir → benzerlik dönüşümü H (öteleme + dönme + eşit ölçek, isteğe bağlı ayna). Uzunluk/yarıçap sıralı
//      dizinlerden ikili aramayla, aday küme uzamsal ızgaradan (öğe anahtar noktaları) alınır; küme sınıf sayıları imzayı
//      karşılamıyorsa varsayım atılır.
//   3) Doğrulama: şablonun her nesnesi H ile taşınır ve çizimde aynı sınıftan, öğeleri tolerans içinde birebir tutan
//      kullanılmamış bir nesneye eşlenir (birebir eşleme: bir çizim nesnesi iki şablon nesnesini karşılayamaz).
//   4) Onay: eşlenen nokta çiftleriyle 2B Procrustes / Kabsch (Umeyama; yansıma dahil) en küçük kareler benzerlik
//      dönüşümü; artık RMS ≤ tolerans. Ekleme noktası, açı, ölçek ve ayna bu dönüşümden okunur.
//   5) Şüpheli: kısmi eşleşme (nesnelerin ≥ yarısı), içinde fazladan geometri olan eşleşme, kütüphanedeki daha büyük bir
//      sembolün parçası olan eşleşme (ör. "Vavien" içindeki "Adi anahtar") ve çakışan eşleşmeler ayrı listelenir.
//   6) Yakındaki TEXT → ATTRIB; tüm dönüşüm tek geri alma adımı (planConversion → doc.commit).
import { mul, translate, rotate, scale, apply } from './geometry.js';
import { entityFeatures, blockLabel } from './count.js';
import { transformEntity } from './document.js';
import { SYMBOLS } from './symbols.js';
import { t, tn } from './i18n.js';
import { cellRange } from './gridrange.js';

const TAU = Math.PI * 2;
/** Desteklenen nesne türleri → eşleştirme sınıfı (aynı sınıftan nesneler birbirine eşlenir) */
export const CLASS_OF = { LINE: 'L', LWPOLYLINE: 'P', POLYLINE2D: 'P', CIRCLE: 'C', ARC: 'A', SOLID: 'S', TRACE: 'S', TEXT: 'T', MTEXT: 'M' };
const CLASS_LABEL = { L: t('çizgi'), P: t('polyline'), C: t('daire'), A: 'yay', S: t('dolu alan'), T: t('yazı'), M: t('çok satırlı yazı') };
/** Varsayılan ayarlar */
export const DEFAULTS = Object.freeze({
  tol: 0.002, // göreli tolerans (şablon RMS yarıçapı × ölçek)
  tolAbs: 1e-9, // mutlak alt sınır (çizim birimi)
  angTol: 0.02, // yazı açısı toleransı [rad]
  mirror: true, // aynalı kopyalar aranır
  scaleMin: 0, scaleMax: Infinity, // ölçek aralığı (serbest)
  partial: 0.5, // kısmi eşleşme eşiği (nesne oranı); en az 2 nesne
  attrs: true, // yakındaki yazılar öznitelik olur
  attrRadius: 1, // yazı arama yarıçapı: sembol sınır yarıçapı × (1 + attrRadius)
  sampleTextsAsAttr: false, // örnekteki yazılar sabit geometri değil, öznitelik tanımı (ATTDEF) olur
  interior: true, // eşleşmenin içinde kalan fazladan nesne → şüpheli
  competitors: true, // kütüphanedeki daha büyük sembolün parçası → şüpheli
  maxHypotheses: 3000000,
});
const MAX_ANCHORS = 3;

// ---------------------------------------------------------------- küçük geometri yardımcıları

const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const near = (p, q, t) => Math.abs(p[0] - q[0]) <= t && Math.abs(p[1] - q[1]) <= t && dist(p, q) <= t;
const angDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const r12 = (v) => +(+v).toPrecision(12);
/** Benzerlik matrisinin tersi */
export function invert(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}
/** Matrisin ölçeği, dönmesi (rad) ve aynası: H = T · R(rot) · diag(s, ±s) */
export function decompose(H) {
  const det = H[0] * H[3] - H[1] * H[2];
  return { s: Math.sqrt(Math.abs(det)), rot: Math.atan2(H[1], H[0]), mir: det < 0 };
}
/** İki nokta çiftinden benzerlik dönüşümü (P1→Q1, P2→Q2); mir: önce y aynası */
export function similarityFrom2(P1, P2, Q1, Q2, mir = false) {
  const my = mir ? -1 : 1;
  const dpx = P2[0] - P1[0], dpy = (P2[1] - P1[1]) * my, dqx = Q2[0] - Q1[0], dqy = Q2[1] - Q1[1];
  const lp = Math.hypot(dpx, dpy), lq = Math.hypot(dqx, dqy);
  if (!(lp > 0) || !(lq > 0)) return null;
  const s = lq / lp, th = Math.atan2(dqy, dqx) - Math.atan2(dpy, dpx);
  return mul(translate(Q1[0], Q1[1]), mul(rotate(th), mul(scale(s, my * s), translate(-P1[0], -P1[1]))));
}

/**
 * 2B Procrustes / Kabsch (Umeyama) — X noktalarını Y'ye en küçük karelerle taşıyan benzerlik dönüşümü.
 * Karmaşık sayı biçimi: yansımasız y ≈ z·x + w, yansımalı y ≈ z·x̄ + w; z = Σ x̃ᶜ·ỹ / Σ|x̃|² (x̃: merkezlenmiş).
 * @param {number[][]} X  şablon noktaları  @param {number[][]} Y  çizim noktaları
 * @param {boolean|null} mir  null: ikisi de denenir, küçük artıklı olan seçilir
 * @returns {{H, s, rot, mir, rms}|null}
 */
export function procrustes(X, Y, mir = null) {
  const n = Math.min(X.length, Y.length);
  if (n < 2) return null;
  let mx = 0, my = 0, nx = 0, ny = 0;
  for (let i = 0; i < n; i++) { mx += X[i][0]; my += X[i][1]; nx += Y[i][0]; ny += Y[i][1]; }
  mx /= n; my /= n; nx /= n; ny /= n;
  const fit = (refl) => {
    let sr = 0, si = 0, sxx = 0;
    for (let i = 0; i < n; i++) {
      const xr = X[i][0] - mx, xi = (X[i][1] - my) * (refl ? -1 : 1);
      const yr = Y[i][0] - nx, yi = Y[i][1] - ny;
      sr += xr * yr + xi * yi; si += xr * yi - xi * yr; // conj(x)·y
      sxx += xr * xr + xi * xi;
    }
    if (!(sxx > 0)) return null;
    const zr = sr / sxx, zi = si / sxx;
    const H = refl ? [zr, zi, zi, -zr, 0, 0] : [zr, zi, -zi, zr, 0, 0];
    const [cx, cy] = apply(H, mx, my);
    H[4] = nx - cx; H[5] = ny - cy;
    let e = 0;
    for (let i = 0; i < n; i++) { const [x, y] = apply(H, X[i][0], X[i][1]); e += (x - Y[i][0]) ** 2 + (y - Y[i][1]) ** 2; }
    const s = Math.hypot(zr, zi);
    if (!(s > 0)) return null;
    return { H, s, rot: Math.atan2(zi, zr), mir: refl, rms: Math.sqrt(e / n) };
  };
  if (mir === true) return fit(true);
  if (mir === false) return fit(false);
  const a = fit(false), b = fit(true);
  if (!a) return b; if (!b) return a;
  return b.rms < a.rms * 0.999 - 1e-15 ? b : a;
}

// ---------------------------------------------------------------- öğeler

const mtextRot = (e) => (e.direction && (e.direction.x || e.direction.y) ? Math.atan2(+e.direction.y || 0, +e.direction.x || 0) : +e.rotation || 0);
/** Nesnenin eşleştirme öğeleri (M dönüşümüyle): count.js entityFeatures + yazı açısı */
export function featuresOf(e, M) {
  const F = entityFeatures(e, M);
  if (e.type === 'TEXT' || e.type === 'MTEXT') {
    const d = M ? decompose(M) : { rot: 0, mir: false };
    const r0 = e.type === 'TEXT' ? +e.rotation || 0 : mtextRot(e);
    for (const f of F) f.rot = d.mir ? d.rot - r0 : r0 + d.rot;
  }
  return F;
}
const keyPt = (f) => (f.k === 's' ? [(f.a[0] + f.b[0]) / 2, (f.a[1] + f.b[1]) / 2] : f.k === 't' ? f.p : f.c);
const segLen = (f) => dist(f.a, f.b);
/** Öğenin noktaları (sınır kutusu / ağırlık merkezi için; dairede 4 uç) */
function featPts(f) {
  if (f.k === 's') return [f.a, f.b];
  if (f.k === 't') return [f.p];
  if (f.k === 'c') return [[f.c[0] - f.r, f.c[1]], [f.c[0] + f.r, f.c[1]], [f.c[0], f.c[1] - f.r], [f.c[0], f.c[1] + f.r]];
  return [f.p, f.q, f.c];
}
function textOk(pred, actual, mir, atol) {
  if (pred == null || actual == null) return true;
  if (angDiff(pred, actual) <= atol) return true;
  return mir && angDiff(pred + Math.PI, actual) <= atol; // aynada okunur yazı (MIRRTEXT=0) 180° çevrilmiş olabilir
}
function featEq(f, g, t, mir, atol) {
  if (f.k !== g.k) return false;
  if (f.k === 's') return (near(f.a, g.a, t) && near(f.b, g.b, t)) || (near(f.a, g.b, t) && near(f.b, g.a, t));
  if (f.k === 't') return f.str === g.str && near(f.p, g.p, t) && textOk(f.rot, g.rot, mir, atol);
  if (Math.abs(f.r - g.r) > t || !near(f.c, g.c, t)) return false;
  return f.k === 'c' || (near(f.p, g.p, t) && near(f.q, g.q, t)) || (near(f.p, g.q, t) && near(f.q, g.p, t));
}
/** Şablon öğesini (şablon çerçevesi) H ile çizime taşır */
function xfFeat(f, H, s, rot, mir) {
  const A = (p) => apply(H, p[0], p[1]);
  if (f.k === 's') return { k: 's', a: A(f.a), b: A(f.b) };
  if (f.k === 'c') return { k: 'c', c: A(f.c), r: f.r * s };
  if (f.k === 't') return { k: 't', p: A(f.p), str: f.str, rot: f.rot == null ? null : (mir ? rot - f.rot : f.rot + rot) };
  return { k: 'a', c: A(f.c), r: f.r * s, p: A(f.p), q: A(f.q) };
}
/** Eşleşen öğe çiftinden nokta çiftleri (şablon noktası, çizim noktası) */
function pointPairs(f, pf, g, t, out) {
  if (f.k === 's') { if (near(pf.a, g.a, t)) out.push([f.a, g.a], [f.b, g.b]); else out.push([f.a, g.b], [f.b, g.a]); return; }
  if (f.k === 't') { out.push([f.p, g.p]); return; }
  out.push([f.c, g.c]);
  if (f.k === 'a') { if (near(pf.p, g.p, t)) out.push([f.p, g.p], [f.q, g.q]); else out.push([f.p, g.q], [f.q, g.p]); }
}

// ---------------------------------------------------------------- imza

/**
 * Dönüşümden (öteleme, dönme, eşit ölçek, ayna) bağımsız şekil imzası.
 * @param {{cls:string, feats:object[]}[]} ents
 * @returns {{counts:Object<string,number>, n:number, lens:number[], radii:number[], angles:number[], moments:number[], R:number, c:number[]}}
 */
export function shapeSignature(ents) {
  const counts = {};
  const pts = [], segs = [], radii = [];
  for (const x of ents) {
    counts[x.cls] = (counts[x.cls] || 0) + 1;
    for (const f of x.feats) {
      for (const p of featPts(f)) pts.push(p);
      if (f.k === 's') segs.push(f);
      else if (f.k === 'c' || f.k === 'a') radii.push(f.r);
    }
  }
  let cx = 0, cy = 0;
  for (const p of pts) { cx += p[0]; cy += p[1]; }
  cx /= pts.length || 1; cy /= pts.length || 1;
  let R = 0;
  for (const p of pts) R += (p[0] - cx) ** 2 + (p[1] - cy) ** 2;
  R = Math.sqrt(R / (pts.length || 1)) || 1;
  // birleşim açıları: ortak uçlu iki kenarın uçtan dışa doğru yönleri arasındaki işaretsiz açı [0, π]
  const angles = [];
  const jt = R * 1e-4;
  for (let i = 0; i < segs.length && segs.length <= 400; i++) for (let j = i + 1; j < segs.length; j++) {
    const A = segs[i], B = segs[j];
    for (const [p, pa] of [[A.a, A.b], [A.b, A.a]]) for (const [q, qb] of [[B.a, B.b], [B.b, B.a]]) {
      if (!near(p, q, jt)) continue;
      const u = Math.atan2(pa[1] - p[1], pa[0] - p[0]), v = Math.atan2(qb[1] - q[1], qb[0] - q[0]);
      angles.push(angDiff(u, v));
    }
  }
  let m3 = 0, m4 = 0;
  for (const p of pts) { const d = Math.hypot(p[0] - cx, p[1] - cy) / R; m3 += d ** 3; m4 += d ** 4; }
  return {
    counts, n: ents.length, R, c: [cx, cy],
    lens: segs.map((f) => segLen(f) / R).sort((a, b) => a - b),
    radii: radii.map((r) => r / R).sort((a, b) => a - b),
    angles: angles.sort((a, b) => a - b),
    moments: [m3 / (pts.length || 1), m4 / (pts.length || 1)],
  };
}

/** İki imza aynı şekli mi gösteriyor? (sınıf sayıları eşit, diziler tolerans içinde) */
export function sameSignature(a, b, tol = 0.01) {
  if (!a || !b || a.n !== b.n) return false;
  const ka = Object.keys(a.counts), kb = Object.keys(b.counts);
  if (ka.length !== kb.length || ka.some((k) => a.counts[k] !== b.counts[k])) return false;
  const arr = (x, y, t) => x.length === y.length && x.every((v, i) => Math.abs(v - y[i]) <= t);
  return arr(a.lens, b.lens, tol * 4) && arr(a.radii, b.radii, tol * 4) && arr(a.angles, b.angles, 0.02)
    && Math.abs(a.moments[0] - b.moments[0]) <= tol * 10 && Math.abs(a.moments[1] - b.moments[1]) <= tol * 10;
}
/** a'nın sınıf sayıları b'ninkini kapsıyor mu (b ⊆ a) */
const coversCounts = (a, b) => Object.keys(b).every((k) => (a[k] || 0) >= b[k]);

// ---------------------------------------------------------------- şablon

/**
 * Şablon: örnek nesnelerden (ya da blok tanımından) eşleştirme modeli.
 * @param {object[]} ents  nesneler (dünya ya da blok koordinatı)
 * @param {{base?: number[], name?: string, label?: string, sampleTextsAsAttr?: boolean}} o
 *   base: şablon çerçevesinin orijini (blok taban noktası); şablon koordinatı = nesne koordinatı − base
 */
export function buildTemplate(ents, o = {}) {
  const base = o.base || [0, 0];
  const M = translate(-base[0], -base[1]);
  const items = [], skipped = [], attrs = [];
  ents.forEach((e, i) => {
    const cls = e && CLASS_OF[e.type];
    if (!cls) { if (e && e.type !== 'ATTDEF') skipped.push({ i, type: e?.type }); return; }
    if (o.sampleTextsAsAttr && cls === 'T') {
      const f = featuresOf(e, M)[0];
      if (f) attrs.push({ i, p: f.p, rot: f.rot, str: f.str, e });
      return;
    }
    const feats = featuresOf(e, M);
    if (!feats.length) { skipped.push({ i, type: e.type }); return; }
    items.push({ idx: items.length, src: i, cls, feats, e });
  });
  const geomN = items.filter((x) => x.cls !== 'T' && x.cls !== 'M').length;
  const sig = shapeSignature(items);
  let rmax = 0;
  const bb = [Infinity, Infinity, -Infinity, -Infinity];
  for (const x of items) for (const f of x.feats) for (const p of featPts(f)) {
    rmax = Math.max(rmax, dist(p, sig.c));
    bb[0] = Math.min(bb[0], p[0]); bb[1] = Math.min(bb[1], p[1]); bb[2] = Math.max(bb[2], p[0]); bb[3] = Math.max(bb[3], p[1]);
  }
  for (const a of attrs) {
    a.tag = `ETIKET${attrs.indexOf(a) ? attrs.indexOf(a) + 1 : ''}`;
  }
  const T = { name: o.name || '', label: o.label || o.name || '', base, items, n: items.length, geomN, skipped, attrs, sig, c: sig.c, size: sig.R, rmax: rmax || sig.R, bbox: bb, counts: sig.counts };
  T.anchors = pickAnchors(T);
  T.error = !items.length ? t('Örnekte eşleştirilebilir nesne yok (çizgi, polyline, daire, yay, dolu alan, yazı)')
    : !geomN ? t('Örnekte geometri yok (yalnız yazı)')
      : !T.anchors.length ? t('Örnekten dönüşüm kurulamıyor') : null;
  return T;
}

/**
 * Çapalar (varsayım kaynakları), öncelik sırasıyla; kısmen silinmiş kopyaları da bulmak için farklı nesnelerden en çok 3 çapa.
 *   seg: kenar (a, b)  ·  arc: yay kirişi (p, q)  ·  cpair: daire merkezi + ikinci nokta (başka daire merkezi / yazı)
 *   c0: dönmeden bağımsız tek daire (eş merkezli daireler; açı varsa yazıdan)
 */
function pickAnchors(T) {
  const A = [];
  const usedEnt = new Set();
  const segs = [];
  for (const x of T.items) for (const f of x.feats) if (f.k === 's' && segLen(f) > T.size * 1e-6) segs.push({ x, f, l: segLen(f) });
  segs.sort((a, b) => b.l - a.l);
  for (const s of segs) {
    if (A.length >= MAX_ANCHORS) break;
    if (usedEnt.has(s.x.idx)) continue;
    usedEnt.add(s.x.idx);
    A.push({ kind: 'seg', ent: s.x.idx, cls: s.x.cls, f: s.f, P1: s.f.a, P2: s.f.b, len: s.l });
  }
  const arcs = [];
  for (const x of T.items) for (const f of x.feats) if (f.k === 'a' && dist(f.p, f.q) > T.size * 1e-6) arcs.push({ x, f, l: dist(f.p, f.q) });
  arcs.sort((a, b) => b.f.r - a.f.r);
  for (const s of arcs) {
    if (A.length >= MAX_ANCHORS) break;
    if (usedEnt.has(s.x.idx)) continue;
    usedEnt.add(s.x.idx);
    A.push({ kind: 'arc', ent: s.x.idx, cls: s.x.cls, f: s.f, P1: s.f.p, P2: s.f.q, r: s.f.r });
  }
  // daire merkezi + ikinci ayırt edici nokta (başka daire merkezi, yazı noktası, kenar ortası): ölçek dairenin yarıçapından
  const circles = [];
  for (const x of T.items) for (const f of x.feats) if (f.k === 'c') circles.push({ x, f });
  circles.sort((a, b) => b.f.r - a.f.r);
  const pairs = [];
  for (const c1 of circles) for (const x of T.items) for (const f of x.feats) {
    if (x === c1.x || f.k === 'a') continue;
    const d = dist(keyPt(f), c1.f.c);
    if (d > T.size * 1e-3) pairs.push({ c1, x, f, d });
  }
  pairs.sort((a, b) => b.c1.f.r - a.c1.f.r || b.d - a.d);
  for (const p of pairs) {
    if (A.length >= MAX_ANCHORS) break;
    if (usedEnt.has(p.c1.x.idx) && usedEnt.has(p.x.idx)) continue;
    usedEnt.add(p.c1.x.idx); usedEnt.add(p.x.idx);
    A.push({ kind: 'cpair', ent: p.c1.x.idx, cls: 'C', f: p.c1.f, P1: p.c1.f.c, P2: keyPt(p.f), d: p.d, partner: p.f, partnerEnt: p.x.idx, partnerCls: p.x.cls });
  }
  // iki farklı yazı (ör. motor "M" + "3~"): daire silinmiş kopyalar için
  const texts = T.items.filter((x) => x.cls === 'T' || x.cls === 'M');
  for (let i = 0; i < texts.length && A.length < MAX_ANCHORS; i++) for (let j = i + 1; j < texts.length && A.length < MAX_ANCHORS; j++) {
    const f1 = texts[i].feats[0], f2 = texts[j].feats[0];
    const d = dist(f1.p, f2.p);
    if (!(d > T.size * 1e-3) || (usedEnt.has(texts[i].idx) && usedEnt.has(texts[j].idx))) continue;
    usedEnt.add(texts[i].idx); usedEnt.add(texts[j].idx);
    A.push({ kind: 'tpair', ent: texts[i].idx, cls: texts[i].cls, f: f1, P1: f1.p, P2: f2.p, d, partner: f2, partnerEnt: texts[j].idx, partnerCls: texts[j].cls });
  }
  // dönmeden bağımsız daire (eş merkezli daireler / tek daire; açı varsa yazıdan): başka çapa yoksa ya da yalnız bir çapa varsa yedek
  if (circles.length && A.length < 2) {
    const text = T.items.find((x) => (x.cls === 'T' || x.cls === 'M') && dist(x.feats[0].p, circles[0].f.c) <= T.size * 1e-3);
    A.push({ kind: 'c0', ent: circles[0].x.idx, cls: 'C', f: circles[0].f, text: text ? { ent: text.idx, f: text.feats[0], cls: text.cls } : null });
  }
  for (const a of A) if (a.kind === 'seg' || a.kind === 'arc') { a.junc = anchorJunctions(T, a); a.wit = anchorWitnesses(T, a); }
  return A;
}

/**
 * Çapa çerçevesinde tanıklar: çapaya en yakın (en çok 2) başka nesnenin birer öğesi. Konum çapa çerçevesinde
 * (orijin P1, x ekseni P1→P2, birim |P1P2|) u, v ile tutulur → çizimde dönüşüm kurmadan öngörülebilir (aynada v → −v).
 */
function anchorWitnesses(T, a) {
  const L = dist(a.P1, a.P2);
  const dx = (a.P2[0] - a.P1[0]) / L, dy = (a.P2[1] - a.P1[1]) / L;
  const mid = [(a.P1[0] + a.P2[0]) / 2, (a.P1[1] + a.P2[1]) / 2];
  const cands = [];
  for (const x of T.items) {
    if (x.idx === a.ent) continue;
    let best = null;
    for (const f of x.feats) {
      const p = keyPt(f), d = dist(p, mid);
      if (!best || d < best.d) best = { f, p, d };
    }
    if (best) cands.push({ x, ...best });
  }
  cands.sort((p, q) => p.d - q.d);
  return cands.slice(0, 2).map(({ x, f, p }) => {
    const rx = (p[0] - a.P1[0]) / L, ry = (p[1] - a.P1[1]) / L;
    return { ent: x.idx, cls: x.cls, kind: f.k, u: rx * dx + ry * dy, v: -rx * dy + ry * dx,
      len: f.k === 's' ? segLen(f) / L : null, r: f.k === 'c' || f.k === 'a' ? f.r / L : null, str: f.k === 't' ? f.str : null };
  });
}

/** Öğenin "kiriş" uçları: kenarda a–b, yayda p–q (birleşim ön süzgeci için) */
const chordOf = (f) => (f.k === 's' ? [f.a, f.b] : f.k === 'a' ? [f.p, f.q] : null);
/**
 * Çapa kenarının (ya da yay kirişinin) uçlarında birleşen öğeler — dönüşümden bağımsız ön süzgeç verisi:
 * her uç için [{ent, cls, ang, lr}] — ang: çapanın o uçtan dışa yönü ile ortağın dışa yönü arasındaki işaretsiz açı,
 * lr: ortak kiriş boyu / çapa boyu. Çizimdeki gerçek kopyada bu ortaklar aynı açı ve boy oranıyla bulunmak zorundadır.
 */
function anchorJunctions(T, a) {
  const L = dist(a.P1, a.P2);
  const jt = T.size * 1e-4;
  const out = [[], []];
  [[a.P1, a.P2], [a.P2, a.P1]].forEach(([P, O], k) => {
    const u = Math.atan2(O[1] - P[1], O[0] - P[0]);
    for (const x of T.items) for (const f of x.feats) {
      if (f === a.f) continue;
      const ch = chordOf(f);
      if (!ch) continue;
      for (const [E, F] of [[ch[0], ch[1]], [ch[1], ch[0]]]) {
        if (!near(E, P, jt)) continue;
        const lp = dist(E, F);
        if (!(lp > jt)) continue;
        out[k].push({ ent: x.idx, cls: x.cls, kind: f.k, ang: angDiff(u, Math.atan2(F[1] - E[1], F[0] - E[0])), lr: lp / L, lp });
      }
    }
  });
  return out;
}

// ---------------------------------------------------------------- çizim dizini (uzamsal ızgara)

/**
 * Çizimdeki üst düzey nesnelerin eşleştirme dizini.
 * @param {object} doc  CadDocument
 * @param {{ids?: Iterable, filter?: (it) => boolean}} o
 */
export function buildIndex(doc, o = {}) {
  const ents = new Map();
  const ids = o.ids || doc.order;
  const segs = [], arcs = [], circles = [], texts = new Map();
  const sizes = [];
  for (const id of ids) {
    const it = doc.items.get(id);
    const e = it?.e;
    const cls = e && CLASS_OF[e.type];
    if (!cls) continue;
    if (o.filter && !o.filter(it)) continue;
    const feats = featuresOf(e);
    if (!feats.length) continue;
    const rec = { id, cls, feats, e };
    ents.set(id, rec);
    for (const f of feats) {
      f.id = id;
      if (f.k === 's') { const l = segLen(f); segs.push({ v: l, f }); sizes.push(l); }
      else if (f.k === 'a') { arcs.push({ v: f.r, f }); sizes.push(f.r * 2); }
      else if (f.k === 'c') { circles.push({ v: f.r, f }); sizes.push(f.r * 2); }
      else { const a = texts.get(f.str); if (a) a.push(f); else texts.set(f.str, [f]); }
    }
  }
  const byV = (a, b) => a.v - b.v;
  segs.sort(byV); arcs.sort(byV); circles.sort(byV);
  sizes.sort((a, b) => a - b);
  const q = Math.max(sizes.length ? sizes[sizes.length >> 1] * 2 : 1, 1e-9);
  const grid = new Map();
  const cellKey = (i, j) => `${i},${j}`;
  for (const rec of ents.values()) for (const f of rec.feats) {
    const [x, y] = keyPt(f);
    const k = cellKey(Math.floor(x / q), Math.floor(y / q));
    const c = grid.get(k); if (c) c.push(f); else grid.set(k, [f]);
  }
  /** (x, y) çevresinde t içinde anahtar noktası olan öğeler */
  const around = (x, y, t, cb) => {
    const i0 = Math.floor((x - t) / q), i1 = Math.floor((x + t) / q), j0 = Math.floor((y - t) / q), j1 = Math.floor((y + t) / q);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4096) { for (const rec of ents.values()) for (const f of rec.feats) { const p = keyPt(f); if (Math.abs(p[0] - x) <= t && Math.abs(p[1] - y) <= t) cb(f); } return; }
    for (const i of cellRange(i0, i1)) for (const j of cellRange(j0, j1)) for (const f of grid.get(cellKey(i, j)) || []) cb(f);
  };
  // kiriş uçları ızgarası (birleşim ön süzgeci): ilk çağrıda kurulur
  let ends = null;
  const endsAround = (x, y, t, cb) => {
    if (!ends) {
      ends = new Map();
      for (const rec of ents.values()) for (const f of rec.feats) {
        const ch = chordOf(f);
        if (!ch) continue;
        for (const [E, F] of [[ch[0], ch[1]], [ch[1], ch[0]]]) {
          const k = cellKey(Math.floor(E[0] / q), Math.floor(E[1] / q));
          const c = ends.get(k), v = { E, F, f };
          if (c) c.push(v); else ends.set(k, [v]);
        }
      }
    }
    const i0 = Math.floor((x - t) / q), i1 = Math.floor((x + t) / q), j0 = Math.floor((y - t) / q), j1 = Math.floor((y + t) / q);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4096) { for (const c of ends.values()) for (const v of c) cb(v); return; }
    for (const i of cellRange(i0, i1)) for (const j of cellRange(j0, j1)) for (const v of ends.get(cellKey(i, j)) || []) cb(v);
  };
  /** sıralı dizide [lo, hi] aralığı */
  const range = (arr, lo, hi) => {
    let a = 0, b = arr.length;
    while (a < b) { const m = (a + b) >> 1; if (arr[m].v < lo) a = m + 1; else b = m; }
    const out = [];
    for (let i = a; i < arr.length && arr[i].v <= hi; i++) out.push(arr[i].f);
    return out;
  };
  return { ents, segs, arcs, circles, texts, q, around, endsAround, range, size: ents.size };
}

// ---------------------------------------------------------------- arama

const tolOf = (T, s, o) => Math.max(o.tolAbs, o.tol * T.size * s);

/** Şablon nesnesine karşılık gelen çizim nesnesi (aynı sınıf, öğeler birebir) */
function findEntity(X, te, pfs, t, used, mir, atol) {
  const p0 = keyPt(pfs[0]);
  let hit = null;
  X.around(p0[0], p0[1], t, (g) => {
    if (hit || used.has(g.id) || !featEq(pfs[0], g, t, mir, atol)) return;
    const rec = X.ents.get(g.id);
    if (!rec || rec.cls !== te.cls || rec.feats.length !== pfs.length) return;
    // öğe çoklukları birebir (açgözlü; tolerans öğe aralığından çok küçük)
    const taken = new Array(rec.feats.length).fill(false);
    const pairs = [];
    for (let i = 0; i < pfs.length; i++) {
      let k = -1;
      for (let j = 0; j < rec.feats.length; j++) if (!taken[j] && featEq(pfs[i], rec.feats[j], t, mir, atol)) { k = j; break; }
      if (k < 0) return;
      taken[k] = true;
      pointPairs(te.feats[i], pfs[i], rec.feats[k], t, pairs);
    }
    hit = { id: g.id, pairs };
  });
  return hit;
}

/**
 * Bir varsayımı (H: şablon → çizim) doğrular.
 * @returns {{ids:(string|number|null)[], matched:number, pairs, missing:number[]}|null}  ids[i]: şablon nesnesi i'nin çizim karşılığı
 */
function verify(T, X, H, o, order, maxMiss, exclude = null) {
  const { s, rot, mir } = decompose(H);
  const t = tolOf(T, s, o);
  const used = new Set(exclude || []);
  const ids = new Array(T.n).fill(null);
  const pairs = [], missing = [];
  for (const i of order) {
    const te = T.items[i];
    const pfs = te.feats.map((f) => xfFeat(f, H, s, rot, mir));
    const hit = findEntity(X, te, pfs, t, used, mir, o.angTol);
    if (!hit) { missing.push(i); if (missing.length > maxMiss) return null; continue; }
    used.add(hit.id); ids[i] = hit.id;
    for (const p of hit.pairs) pairs.push(p);
  }
  return { ids, matched: T.n - missing.length, pairs, missing, t, s };
}

/** Şablon nesnelerinin doğrulama sırası: çapa nesnesi önce, sonra çapaya yakınlık */
function orderFor(T, a) {
  const k0 = keyPt(T.items[a.ent].feats[0]);
  return T.items.map((x) => x.idx).sort((i, j) => (i === a.ent ? -1 : j === a.ent ? 1 : dist(keyPt(T.items[i].feats[0]), k0) - dist(keyPt(T.items[j].feats[0]), k0)));
}

/**
 * Birleşim ön süzgeci (varsayım kurulmadan, dönüşümden bağımsız): çapa uçlarındaki ortak öğeler çizimde de aynı uçta,
 * aynı sınıf/türde, aynı işaretsiz açı ve boy oranıyla bulunmalı. Karşılanmayan ortakların nesne sayısı maxMiss'i
 * aşarsa (ya da çapa nesnesinin kendi ortağı eksikse — ör. çoklu çizginin komşu kenarı) varsayım üretilmez.
 * Gerekli koşuldur: gerçek bir kopya bu süzgeçten her zaman geçer (toleranslar doğrulamadakinden geniş).
 */
function junctionOk(T, X, a, g, Q1, Q2, o, maxMiss) {
  if (!a.junc || (!a.junc[0].length && !a.junc[1].length)) return true;
  const lg = dist(Q1, Q2), s = lg / dist(a.P1, a.P2);
  if (!(s > 0)) return false;
  const t = tolOf(T, s, o);
  let missEnts = null;
  for (let k = 0; k < 2; k++) {
    const J = a.junc[k];
    if (!J.length) continue;
    const Q = k ? Q2 : Q1, O = k ? Q1 : Q2;
    const u = Math.atan2(O[1] - Q[1], O[0] - Q[0]);
    const cand = [];
    X.endsAround(Q[0], Q[1], t, (v) => { if (v.f !== g && near(v.E, Q, t)) cand.push(v); });
    for (const pr of J) {
      const lp = pr.lp * s;
      const at = 3 * (t / lg + t / lp) + 1e-9;
      const ok = cand.some((v) => v.f.k === pr.kind && X.ents.get(v.f.id)?.cls === pr.cls && Math.abs(dist(v.E, v.F) - lp) <= 4 * t
        && Math.abs(angDiff(u, Math.atan2(v.F[1] - v.E[1], v.F[0] - v.E[0])) - pr.ang) <= at);
      if (ok) continue;
      if (pr.ent === a.ent || maxMiss <= 0) return false;
      (missEnts ||= new Set()).add(pr.ent);
      if (missEnts.size > maxMiss) return false;
    }
  }
  return true;
}

/**
 * Tanık ön süzgeci: çapa çerçevesinden öngörülen konumda (aynasız/aynalı) tanığın türünde, sınıfında ve boyunda bir öğe var mı.
 * Karşılanmayan tanık nesnesi sayısı maxMiss'i aşan ayna seçeneği elenir. @returns {boolean} bu ayna için geçer mi
 */
function witnessOk(T, X, a, Q1, Q2, mir, o, maxMiss) {
  if (!a.wit?.length || maxMiss >= a.wit.length) return true;
  const Lq = dist(Q1, Q2), s = Lq / dist(a.P1, a.P2);
  const t = tolOf(T, s, o);
  const Dx = (Q2[0] - Q1[0]) / Lq, Dy = (Q2[1] - Q1[1]) / Lq, sg = mir ? -1 : 1;
  let miss = 0;
  for (const w of a.wit) {
    const px = Q1[0] + Lq * (w.u * Dx - sg * w.v * Dy), py = Q1[1] + Lq * (w.u * Dy + sg * w.v * Dx);
    const tw = t * (2 + 2 * (Math.abs(w.u) + Math.abs(w.v)));
    let hit = false;
    X.around(px, py, tw, (f) => {
      if (hit || f.k !== w.kind) return;
      const p = keyPt(f);
      if (Math.abs(p[0] - px) > tw || Math.abs(p[1] - py) > tw || X.ents.get(f.id)?.cls !== w.cls) return;
      if (w.len != null && Math.abs(segLen(f) - w.len * Lq) > 4 * t) return;
      if (w.r != null && Math.abs(f.r - w.r * Lq) > 2 * t) return;
      if (w.str != null && f.str !== w.str) return;
      hit = true;
    });
    if (!hit && ++miss > maxMiss) return false;
  }
  return true;
}

/** Çapa → varsayım dönüşümleri (geri çağırmayla) */
function hypotheses(T, X, a, o, emit, maxMiss = 0) {
  const mirs = o.mirror ? [false, true] : [false];
  const smin = o.scaleMin > 0 ? o.scaleMin : 0, smax = o.scaleMax > 0 ? o.scaleMax : Infinity;
  const rel = 1 + Math.max(o.tol * 4, 1e-9);
  if (a.kind === 'seg' || a.kind === 'arc') {
    const arr = a.kind === 'seg' ? X.segs : X.arcs;
    const v0 = a.kind === 'seg' ? a.len : a.r;
    for (const g of X.range(arr, v0 * smin / rel, Math.min(v0 * smax * rel, Number.MAX_VALUE))) {
      if (X.ents.get(g.id)?.cls !== a.cls) continue;
      const Q = a.kind === 'seg' ? [g.a, g.b] : [g.p, g.q];
      for (const [Q1, Q2] of [[Q[0], Q[1]], [Q[1], Q[0]]]) for (const mir of mirs) {
        if (mir === mirs[0] && !junctionOk(T, X, a, g, Q1, Q2, o, maxMiss)) break;
        if (!witnessOk(T, X, a, Q1, Q2, mir, o, maxMiss)) continue;
        const H = similarityFrom2(a.P1, a.P2, Q1, Q2, mir);
        if (H && emit(H, g) === false) return false;
      }
    }
    return true;
  }
  if (a.kind === 'tpair') {
    const A1 = X.texts.get(a.f.str) || [], A2 = X.texts.get(a.partner.str) || [];
    if (A1.length * A2.length > 250000) return true; // çok sık geçen yazı: çapa kullanılmaz
    for (const g of A1) {
      if (X.ents.get(g.id)?.cls !== a.cls) continue;
      for (const g2 of A2) {
        if (g2.id === g.id || X.ents.get(g2.id)?.cls !== a.partnerCls) continue;
        const s = dist(g.p, g2.p) / a.d;
        if (!(s >= smin / rel && s <= smax * rel)) continue;
        for (const mir of mirs) { const H = similarityFrom2(a.P1, a.P2, g.p, g2.p, mir); if (H && emit(H, g) === false) return false; }
      }
    }
    return true;
  }
  for (const g of X.range(X.circles, a.f.r * smin / rel, Math.min(a.f.r * smax * rel, Number.MAX_VALUE))) {
    if (X.ents.get(g.id)?.cls !== 'C') continue;
    const s = g.r / a.f.r;
    if (a.kind === 'cpair') {
      const D = a.d * s, t = Math.max(o.tolAbs, o.tol * T.size * s) * 2;
      const cands = [];
      const pk = a.partner.k;
      if (pk === 't') { for (const f of X.texts.get(a.partner.str) || []) if (Math.abs(dist(f.p, g.c) - D) <= t) cands.push(f.p); }
      else {
        X.around(g.c[0], g.c[1], D + t, (f) => {
          if (f.k !== pk || f.id === g.id || X.ents.get(f.id)?.cls !== a.partnerCls) return;
          if (pk === 'c' && Math.abs(f.r - a.partner.r * s) > t) return;
          if (pk === 's' && Math.abs(segLen(f) - segLen(a.partner) * s) > t) return;
          const p = keyPt(f);
          if (Math.abs(dist(p, g.c) - D) <= t) cands.push(p);
        });
      }
      for (const Q2 of cands) for (const mir of mirs) {
        const H = similarityFrom2(a.P1, a.P2, g.c, Q2, mir);
        if (H && emit(H, g) === false) return false;
      }
      continue;
    }
    // c0: dönme yazıdan (varsa), yoksa 0
    const base = (th, mir) => mul(translate(g.c[0], g.c[1]), mul(rotate(th), mul(scale(s, mir ? -s : s), translate(-a.f.c[0], -a.f.c[1]))));
    if (a.text) {
      const tf = a.text.f, t = Math.max(o.tolAbs, o.tol * T.size * s) * 2;
      const seen = [];
      for (const f of X.texts.get(tf.str) || []) {
        if (dist(f.p, apply(base(0, false), tf.p[0], tf.p[1])) > t + dist(tf.p, a.f.c) * s * 2) continue;
        const cands = [[f.rot - tf.rot, false]];
        if (o.mirror) cands.push([f.rot + tf.rot, true]);
        for (const [th, mir] of cands) {
          if (seen.some(([x, m]) => m === mir && angDiff(x, th) < 1e-9)) continue;
          seen.push([th, mir]);
          if (emit(base(th, mir), g) === false) return false;
        }
      }
    } else if (emit(base(0, false), g) === false) return false;
  }
  return true;
}

/** Aday nokta kümesinin (dairesel ayak izi) sınıf sayıları imzayı karşılıyor mu — uzamsal ızgaradan */
function clusterCounts(X, center, R) {
  const seen = new Set(), counts = {};
  X.around(center[0], center[1], R, (f) => {
    if (seen.has(f.id)) return;
    const p = keyPt(f);
    if (dist(p, center) > R) return;
    seen.add(f.id);
    const c = X.ents.get(f.id).cls;
    counts[c] = (counts[c] || 0) + 1;
  });
  return { counts, ids: seen };
}

const preferScore = (m) => (m.mir ? 1 : 0) * 10 + Math.min(Math.abs(Math.atan2(Math.sin(m.rot), Math.cos(m.rot))), TAU) / TAU;

/**
 * Şablonun çizimdeki tam ve kısmi eşleşmeleri.
 * @param {object} T  buildTemplate
 * @param {object} X  buildIndex
 * @param {object} opts  DEFAULTS üzerine yama
 * @returns {{full: object[], partial: object[], hypotheses: number, truncated: boolean}}
 */
export function matchTemplate(T, X, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const full = new Map(), partial = new Map();
  if (T.error || !X.size) return { full: [], partial: [], hypotheses: 0, truncated: false };
  const minPart = Math.max(2, Math.ceil(T.n * o.partial));
  const wantPartial = o.findPartial !== false && T.n >= 3 && minPart < T.n;
  let budget = o.maxHypotheses, hyps = 0, truncated = false;
  // birleşim ön süzgecinde izin verilen eksik ortak nesne sayısı (strictAnchors: kütüphane kipi — kısmi kopya yalnız
  // çapasının komşuları duruyorsa aranır; büyük çizimlerde varsayım sayısını kısar)
  const anchorMiss = wantPartial && !o.strictAnchors ? T.n - minPart : 0;
  /** tam eşleşme kaydı (Procrustes / Kabsch onayıyla); onaylanmazsa false */
  const addFull = (r, H0, d0) => {
    let key = r.ids.filter((x) => x != null).map(String).sort().join('|');
    if (o.allTransforms) key += `|${d0.mir ? 1 : 0}|${Math.round(((d0.rot % TAU) + TAU) % TAU * 1e4) % Math.round(TAU * 1e4)}`; // simetrik şekillerde her dönüşüm ayrı
    // nokta çiftlerinden en küçük kareler benzerliği (yansıma varsayımdaki gibi)
    const P = procrustes(r.pairs.map((p) => p[0]), r.pairs.map((p) => p[1]), d0.mir);
    let H = H0, rms = 0;
    if (P) { if (P.rms > r.t) return false; H = P.H; rms = P.rms; }
    const d = decompose(H);
    const m = { name: T.name, label: T.label, ids: r.ids.slice(), H, s: d.s, rot: d.rot, mir: d.mir, rms, t: r.t, n: T.n };
    const prev = full.get(key);
    if (!prev || preferScore(m) < preferScore(prev) - 1e-9) full.set(key, m);
    return true;
  };
  for (const a of T.anchors) {
    const order = orderFor(T, a);
    const ok = hypotheses(T, X, a, o, (H0) => {
      if (++hyps > budget) { truncated = true; return false; }
      const d0 = decompose(H0);
      if (!(d0.s > 0) || !Number.isFinite(d0.s)) return true;
      if (d0.s < (o.scaleMin || 0) * (1 - o.tol * 4) || d0.s > (o.scaleMax || Infinity) * (1 + o.tol * 4)) return true;
      // çapa nesnesi tutmuyorsa hemen bırak (ucuz)
      const t0 = tolOf(T, d0.s, o);
      const te = T.items[a.ent];
      if (!findEntity(X, te, te.feats.map((f) => xfFeat(f, H0, d0.s, d0.rot, d0.mir)), t0, new Set(), d0.mir, o.angTol)) return true;
      // aday küme (ayak izi) sınıf sayıları: imzanın sınıf histogramı karşılanmalı
      const cl = clusterCounts(X, apply(H0, T.c[0], T.c[1]), T.rmax * d0.s + t0 * 2);
      const enough = coversCounts(cl.counts, T.counts);
      if (!enough && !wantPartial) return true;
      const r = verify(T, X, H0, o, order, enough ? (wantPartial ? T.n - minPart : 0) : T.n - minPart);
      if (!r) return true;
      if (r.matched === T.n) {
        if (!addFull(r, H0, d0)) return true;
        // birebir üst üste binmiş (iki kez patlatılmış/kopyalanmış) kopyalar: aynı dönüşümle, bulunan nesneler dışında yeniden ara
        const ex = new Set(r.ids);
        for (let k = 0; k < 16; k++) {
          const r2 = verify(T, X, H0, o, order, 0, ex);
          if (!r2 || r2.matched !== T.n || !addFull(r2, H0, d0)) break;
          for (const id of r2.ids) ex.add(id);
        }
      } else if (wantPartial) {
        const key = r.ids.filter((x) => x != null).map(String).sort().join('|');
        const d = decompose(H0);
        const m = { name: T.name, label: T.label, ids: r.ids.slice(), H: H0, s: d.s, rot: d.rot, mir: d.mir, matched: r.matched, n: T.n, missing: r.missing.slice() };
        const prev = partial.get(key);
        if (!prev || m.matched > prev.matched) partial.set(key, m);
      }
      return true;
    }, anchorMiss);
    if (!ok) break;
  }
  return { full: [...full.values()], partial: [...partial.values()], hypotheses: hyps, truncated };
}

// ---------------------------------------------------------------- kütüphane

/**
 * Kütüphane şablonları: çizimdeki blok tanımları (anonim, dış referans, dinamik, sayım tablosu ve desteklenmeyen nesne
 * içerenler hariç) + yerleşik 36 sembol (aynı adla tanım yoksa).
 * @returns {{name, label, ents, base, builtin}[]}
 */
export function libraryBlocks(doc, { builtins = true, userBlocks = true } = {}) {
  const out = [];
  const okBlock = (b) => {
    if (!b || b._countTable || b._vis?.states?.length || b._xref) return false;
    const ents = (b.entities || []).filter((e) => e && e.type !== 'ATTDEF');
    return ents.length > 0 && ents.every((e) => CLASS_OF[e.type]);
  };
  if (userBlocks && doc?.blocks) {
    for (const [name, b] of doc.blocks) {
      if (!name || name.startsWith('*') || /^\*?(MODEL|PAPER)_SPACE/i.test(name) || !okBlock(b)) continue;
      out.push({ name, label: blockLabel(name), ents: b.entities.filter((e) => e.type !== 'ATTDEF'), base: [+b.basePoint?.x || 0, +b.basePoint?.y || 0], builtin: false });
    }
  }
  if (builtins) for (const s of SYMBOLS) if (!out.some((x) => x.name === s.name)) out.push({ name: s.name, label: s.label, ents: s.ents, base: [0, 0], builtin: true });
  return out;
}
/** Nesne listesinden küçük (yalnız eşleştirme için) dizin */
function miniIndex(ents) {
  const doc = { items: new Map(), order: [] };
  ents.forEach((e, i) => { doc.items.set(i, { id: i, e }); doc.order.push(i); });
  return buildIndex(doc);
}
const libTemplateCache = new WeakMap();
function libTemplate(L, o) {
  let m = libTemplateCache.get(L.ents);
  if (!m) { m = new Map(); libTemplateCache.set(L.ents, m); }
  const k = `${L.base[0]},${L.base[1]},${L.name}`;
  let T = m.get(k);
  if (!T) { T = buildTemplate(L.ents, { base: L.base, name: L.name, label: L.label }); m.set(k, T); }
  return T;
}

/**
 * Örnek şablon kütüphanedeki bir blokla aynı mı (imza ön süzgeci + birebir eşleme).
 * @returns {{name, label, builtin, T, E}|null}  E: örnek çerçevesi → blok çerçevesi
 */
export function identifyTemplate(T, library, opts = {}) {
  const o = { ...DEFAULTS, ...opts, findPartial: false, scaleMin: 0, scaleMax: Infinity };
  if (T.error || T.attrs.length) return null;
  for (const L of library) {
    const B = libTemplate(L, o);
    if (B.error || B.n !== T.n || !sameSignature(B.sig, T.sig, Math.max(o.tol, 0.002) * 5)) continue;
    const X = miniIndex(B.items.map((x) => x.e));
    // B'yi kendi koordinatında aramak: X, blok koordinatında (taban dahil) nesneler; T örnek çerçevesinde
    const r = matchTemplate(T, X, o);
    const m = r.full.find((x) => x.ids.every((id) => id != null) && new Set(x.ids).size === B.n);
    if (!m) continue;
    // m.H: örnek çerçevesi → blok nesne koordinatı; blok çerçevesine (taban çıkarılmış) çevir
    const E = mul(translate(-B.base[0], -B.base[1]), m.H);
    if (Math.abs(decompose(E).s - 1) > 0.05) continue; // ilk tur: aynı ölçekteki blok tercih edilir (benzer şekilli kullanıcı blokları)
    return { name: L.name, label: L.label, builtin: L.builtin, T: B, E };
  }
  for (const L of library) { // ölçekten bağımsız ikinci tur (ör. 1 birimlik yerleşik sembol, 250 ölçekli örnek)
    const B = libTemplate(L, o);
    if (B.error || B.n !== T.n || !sameSignature(B.sig, T.sig, Math.max(o.tol, 0.002) * 5)) continue;
    const r = matchTemplate(T, miniIndex(B.items.map((x) => x.e)), o);
    const m = r.full.find((x) => new Set(x.ids).size === B.n);
    if (m) return { name: L.name, label: L.label, builtin: L.builtin, T: B, E: mul(translate(-B.base[0], -B.base[1]), m.H) };
  }
  return null;
}

/**
 * T'nin içine gömülebildiği daha büyük kütüphane şablonları: [{C, ratios}] — ratios: T → C ölçek oranları (gömülme ölçekleri).
 * Simetrik şablonlarda (ör. tek daire) gömülme dönüşümü tek değildir; bu yüzden yalnız ölçek oranı tutulur ve C, eşleşmenin
 * çevresinde yerel olarak aranır (bkz. blockify).
 */
function embeddings(T, library, o) {
  const out = [];
  for (const L of library) {
    const C = libTemplate(L, o);
    if (C.error || C.n <= T.n || !coversCounts(C.counts, T.counts)) continue;
    const r = matchTemplate(T, miniIndex(C.items.map((x) => x.e)), { ...o, findPartial: false, scaleMin: 0, scaleMax: Infinity });
    const ratios = [];
    for (const m of r.full) if (!ratios.some((x) => Math.abs(x - m.s) <= m.s * 1e-6)) ratios.push(m.s);
    if (ratios.length) out.push({ C, ratios });
  }
  return out.sort((a, b) => b.C.n - a.C.n); // en büyük ev sahibi önce (rapordaki "parçası" adı en kapsayıcı sembol)
}
/** X dizininin merkez çevresindeki nesnelerinden yerel dizin */
function localIndex(X, c, R) {
  const doc = { items: new Map(), order: [] };
  X.around(c[0], c[1], R, (f) => {
    if (doc.items.has(f.id) || dist(keyPt(f), c) > R) return;
    doc.items.set(f.id, { id: f.id, e: X.ents.get(f.id).e }); doc.order.push(f.id);
  });
  return buildIndex(doc);
}

// ---------------------------------------------------------------- tam arama + sınıflandırma

function footprintExtras(T, X, m, claimed, textsAreAttrs = false) {
  const Hi = invert(m.H);
  const t = m.t ?? tolOf(T, m.s, DEFAULTS);
  const tt = t / (m.s || 1);
  const bb = T.bbox;
  const own = new Set(m.ids);
  const out = [];
  const R = T.rmax * m.s + t * 2;
  const c = apply(m.H, T.c[0], T.c[1]);
  const seen = new Set();
  X.around(c[0], c[1], R, (f) => {
    if (seen.has(f.id) || own.has(f.id)) return;
    seen.add(f.id);
    const rec = X.ents.get(f.id);
    if (!rec || claimed?.has(f.id)) return;
    // tek satır yazı öznitelik olacaksa (ATTRIB: etiket, devre adı) fazla değildir; öznitelik kapalıysa ya da MTEXT ise
    // sembolün sınır kutusunun içinde kalan yazı da fazla sayılır
    if (textsAreAttrs && rec.cls === 'T') return;
    const inside = rec.feats.every((g) => featPts(g).every((p) => { const [x, y] = apply(Hi, p[0], p[1]); return x >= bb[0] - tt && x <= bb[2] + tt && y >= bb[1] - tt && y <= bb[3] + tt; }));
    if (inside) out.push(f.id);
  });
  return out;
}

/**
 * BLOKLAŞTIR araması.
 * @param {object} doc
 * @param {{template?: object, library?: object[], mode?: 'sample'|'library', ids?, filter?} & typeof DEFAULTS} opts
 *   sample: tek şablon (örnek ya da tanınan blok); library: kütüphanedeki tüm şablonlar birlikte, büyük olan önce
 * @returns {{matches: object[], suspicious: object[], templates: object[], hypotheses: number, truncated: boolean, index}}
 *   matches[i] = {key, name, label, ids, H, s, rot, mir, pt, layer}; suspicious[i] = {...eşleşme, reason, detail, convertible}
 */
export function blockify(doc, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const X = opts.index || buildIndex(doc, { ids: o.ids, filter: o.filter });
  const library = o.library || libraryBlocks(doc);
  const lib = o.mode === 'library';
  // kütüphane kipi: büyük şablon önce; bütçe şablonlar arasında adil paylaşılır (biri tüketse de sonrakiler aranır)
  const templates = lib ? library.map((L) => libTemplate(L, o)).filter((T) => !T.error).sort((a, b) => b.n - a.n) : [o.template];
  let hyps = 0, truncated = false;
  const fulls = [], partials = [];
  templates.forEach((T, i) => {
    if (!T || T.error) return;
    const share = lib ? Math.floor((o.maxHypotheses - hyps) / (templates.length - i)) : o.maxHypotheses - hyps;
    const r = matchTemplate(T, X, { ...o, strictAnchors: lib || o.strictAnchors, maxHypotheses: Math.max(1, share) });
    hyps += r.hypotheses; truncated ||= r.truncated;
    for (const m of r.full) fulls.push({ ...m, T });
    for (const m of r.partial) partials.push({ ...m, T });
  });
  // çakışma çözümü: çok nesneli şablon önce (ör. "Çift priz" "Topraklı priz"den önce), sonra küçük artık
  fulls.sort((a, b) => b.n - a.n || (a.rms || 0) - (b.rms || 0) || preferScore(a) - preferScore(b));
  const claimed = new Set();
  const matches = [], suspicious = [];
  const fin = (m) => {
    const ids = m.ids.filter((x) => x != null);
    const cnt = new Map();
    for (const id of ids) { const L = X.ents.get(id)?.e?.layer || '0'; cnt.set(L, (cnt.get(L) || 0) + 1); }
    const layer = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '0';
    const bp = [0, 0]; // şablon çerçevesinin orijini = blok taban noktası
    const pt = apply(m.H, bp[0], bp[1]);
    const c = apply(m.H, m.T.c[0], m.T.c[1]);
    return { key: `${m.name}|${ids.map(String).sort().join('|')}`, name: m.name, label: m.label, ids, H: m.H, s: m.s, rot: m.rot, mir: m.mir, rms: m.rms, pt, center: c, radius: m.T.rmax * m.s, layer, n: m.n, T: m.T };
  };
  for (const m of fulls) {
    const ids = m.ids.filter((x) => x != null);
    const nClaimed = ids.filter((id) => claimed.has(id)).length;
    if (nClaimed === ids.length) continue; // daha büyük bir eşleşmenin alt kümesi
    if (nClaimed) { suspicious.push({ ...fin(m), reason: 'cakisma', detail: t('başka bir eşleşmeyle ortak nesne'), convertible: false }); continue; }
    for (const id of ids) claimed.add(id);
    matches.push(fin(m));
  }
  // örnek kipinde: kütüphanedeki daha büyük sembolün parçası olan eşleşme şüphelidir
  if (o.mode !== 'library' && o.competitors && templates[0] && !templates[0].error) {
    const T = templates[0];
    const emb = embeddings(T, library.filter((L) => L.name !== T.name), o);
    if (emb.length) {
      for (let i = matches.length - 1; i >= 0; i--) {
        const m = matches[i];
        let host = null;
        for (const { C, ratios } of emb) {
          for (const k of ratios) {
            const sC = m.s / k, t = tolOf(C, sC, o);
            // C'nin tüm nesneleri eşleşme merkezinden en çok 2·rmax(C)·sC uzakta olabilir
            const Xl = localIndex(X, m.center, 2 * C.rmax * sC + 4 * t);
            const r = matchTemplate(C, Xl, { ...o, findPartial: false, scaleMin: sC / (1 + 1e-6), scaleMax: sC * (1 + 1e-6), maxHypotheses: 200000 });
            if (r.full.some((f) => m.ids.every((id) => f.ids.includes(id)))) { host = C; break; }
          }
          if (host) break;
        }
        if (host) {
          suspicious.push({ ...m, reason: 'buyuk', detail: t('daha büyük "{label}" sembolünün parçası', { label: host.label }), convertible: true, of: host.name });
          matches.splice(i, 1);
        }
      }
    }
  }
  // kütüphane kipinde tek nesneli şablon (ör. "Buat" = tek daire) her benzer nesneyle (kolon, delik, oda dairesi…) eşleşir:
  // geometriden ayırt edilemez → kendiliğinden dönüştürülmez, onaylanırsa dönüştürülebilir şüpheli
  if (lib) {
    for (let i = matches.length - 1; i >= 0; i--) {
      const m = matches[i];
      if (m.T.n > 1) continue;
      suspicious.push({ ...m, reason: 'tek', detail: t('tek nesneli sembol: aynı türdeki her nesneyle eşleşir — doğrulayın'), convertible: true });
      matches.splice(i, 1);
    }
  }
  // içinde fazladan geometri olan eşleşme; başka (kesin) eşleşmelere ait nesneler (ör. üst üste binmiş kopyalar) ve
  // öznitelik olacak yazılar (TEXT) fazla sayılmaz
  if (o.interior) {
    const others = new Set(matches.flatMap((m) => m.ids));
    for (let i = matches.length - 1; i >= 0; i--) {
      const m = matches[i];
      const extra = footprintExtras(m.T, X, m, others, o.attrs);
      if (extra.length) { suspicious.push({ ...m, reason: 'ic', detail: t('içinde {n} fazla nesne', { n: extra.length }), extra, convertible: true }); matches.splice(i, 1); }
    }
  }
  // kısmi eşleşmeler: tam eşleşmeyle ortak nesnesi olmayanlar; aynı nesnelerde en çok tutan şablon
  const taken = new Set([...matches, ...suspicious].flatMap((m) => m.ids));
  partials.sort((a, b) => b.matched / b.n - a.matched / a.n || b.matched - a.matched);
  const pc = new Set();
  for (const p of partials) {
    const ids = p.ids.filter((x) => x != null);
    if (ids.some((id) => taken.has(id) || pc.has(id))) continue;
    for (const id of ids) pc.add(id);
    suspicious.push({ ...fin(p), reason: 'parca', detail: t('kısmi: {matched}/{n} nesne', { matched: p.matched, n: p.n }), matched: p.matched, missing: p.missing, convertible: false });
  }
  matches.sort((a, b) => a.label.localeCompare(b.label, 'tr') || a.pt[0] - b.pt[0] || a.pt[1] - b.pt[1]);
  return { matches, suspicious, templates, hypotheses: hyps, truncated, index: X };
}

// ---------------------------------------------------------------- yazı → öznitelik

const textAnchor = (e) => {
  const p = (e.halign || e.valign) && e.endPoint && (e.endPoint.x || e.endPoint.y) ? e.endPoint : e.startPoint;
  return p ? [+p.x || 0, +p.y || 0] : null;
};
/**
 * Dönüştürülecek eşleşmelerin yakınındaki serbest TEXT'leri en yakın eşleşmeye atar.
 * @returns {Map<key, {id, e, d, tag}[]>}
 */
export function assignTexts(doc, list, o = {}) {
  const opt = { ...DEFAULTS, ...o };
  const out = new Map(list.map((m) => [m.key, []]));
  if (!opt.attrs || !list.length) return out;
  const used = new Set(list.flatMap((m) => m.ids));
  const pool = o.textIds || doc.order;
  // ızgara: eşleşme merkezleri
  let maxR = 0;
  for (const m of list) maxR = Math.max(maxR, m.radius * (1 + opt.attrRadius));
  const q = Math.max(maxR, 1e-9), grid = new Map();
  for (const m of list) { const k = `${Math.floor(m.center[0] / q)},${Math.floor(m.center[1] / q)}`; const c = grid.get(k); if (c) c.push(m); else grid.set(k, [m]); }
  for (const id of pool) {
    if (used.has(id)) continue;
    const it = doc.items.get(id);
    const e = it?.e;
    if (e?.type !== 'TEXT' || !String(e.text ?? '').trim() || e._circuitLabel || e._autoCable) continue; // devre etiketi devresine bağlı kalır
    if (opt.filter && !opt.filter(it)) continue;
    const p = textAnchor(e);
    if (!p) continue;
    const i = Math.floor(p[0] / q), j = Math.floor(p[1] / q);
    let best = null;
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) for (const m of grid.get(`${i + di},${j + dj}`) || []) {
      const d = dist(p, m.center);
      if (d <= m.radius * (1 + opt.attrRadius) && (!best || d < best.d)) best = { m, d };
    }
    if (best) out.get(best.m.key).push({ id, e, d: best.d, p });
  }
  for (const m of list) {
    const arr = out.get(m.key);
    const T = m.T;
    const tags = [];
    // örnek yazıları öznitelik tanımıysa: tanımın konumuna en yakın yazı o etiketi alır
    for (const a of T?.attrs || []) {
      const ap = apply(m.H, a.p[0], a.p[1]);
      let bi = -1, bd = Infinity;
      arr.forEach((x, k) => { if (!x.tag) { const d = dist(x.p, ap); if (d < bd) { bd = d; bi = k; } } });
      if (bi >= 0) { arr[bi].tag = a.tag; tags.push(a.tag); }
    }
    arr.sort((a, b) => (a.tag ? 0 : 1) - (b.tag ? 0 : 1) || a.d - b.d);
    let k = (T?.attrs || []).length;
    for (const x of arr) if (!x.tag) { x.tag = `ETIKET${k ? k + 1 : ''}`; k++; }
  }
  return out;
}

/** TEXT → ATTRIB (dünya koordinatında; INSERT.attribs biçimi) */
export function textToAttrib(e, tag) {
  const a = { type: 'ATTRIB', layer: e.layer || '0', colorIndex: e.colorIndex ?? 256, tag, text: String(e.text ?? ''),
    startPoint: { x: +e.startPoint?.x || 0, y: +e.startPoint?.y || 0, z: +e.startPoint?.z || 0 }, endPoint: { x: +(e.endPoint ?? e.startPoint)?.x || 0, y: +(e.endPoint ?? e.startPoint)?.y || 0, z: +(e.endPoint ?? e.startPoint)?.z || 0 },
    textHeight: e.textHeight || 2.5, rotation: e.rotation || 0, xScale: e.xScale || 1, halign: e.halign || 0, valign: e.valign || 0, flags: 0 };
  if (e.styleName) a.styleName = e.styleName;
  if (e.obliqueAngle) a.obliqueAngle = e.obliqueAngle;
  if (e.trueColor != null) a.trueColor = e.trueColor;
  return a;
}

// ---------------------------------------------------------------- blok tanımı + dönüşüm planı

/** Örnekten yeni blok tanımı (taban noktası 0,0 = şablon orijini); örnek yazıları öznitelikse ATTDEF olur */
export function blockFromTemplate(T, name) {
  const M = translate(-T.base[0], -T.base[1]);
  const entities = T.items.map((x) => { const e = structuredClone(x.e); delete e.handle; delete e.uid; transformEntity(e, M); return e; });
  for (const a of T.attrs) {
    const e = structuredClone(a.e); delete e.handle; delete e.uid; transformEntity(e, M);
    entities.push({ type: 'ATTDEF', layer: e.layer || '0', colorIndex: e.colorIndex ?? 256, tag: a.tag, prompt: a.tag, text: a.str,
      startPoint: e.startPoint, endPoint: e.endPoint || e.startPoint, textHeight: e.textHeight || 2.5, rotation: e.rotation || 0, xScale: e.xScale || 1,
      halign: e.halign || 0, valign: e.valign || 0, flags: 0, ...(e.styleName ? { styleName: e.styleName } : {}) });
  }
  return { name, basePoint: { x: 0, y: 0, z: 0 }, entities };
}

/** Eşleşmenin INSERT'i */
export function insertFor(m, name = m.name) {
  const { s, rot, mir } = decompose(m.H);
  // yuvarlama gürültüsü (ör. −2,2e-17) sıfıra: koordinat büyüklüğüne / sembol boyuna göre 1e-12 altı
  const ref = Math.max(Math.abs(m.pt[0]), Math.abs(m.pt[1]), m.radius || 0, s) * 1e-12;
  const snap = (v) => (Math.abs(v) <= ref ? 0 : r12(v));
  let rr = ((rot % TAU) + TAU) % TAU;
  if (rr < 1e-12 || TAU - rr < 1e-12) rr = 0;
  return { type: 'INSERT', layer: m.layer || '0', colorIndex: 256, name, insertionPoint: { x: snap(m.pt[0]), y: snap(m.pt[1]), z: 0 },
    xScale: r12(s), yScale: r12(mir ? -s : s), zScale: r12(s), rotation: r12(rr), columnCount: 1, rowCount: 1, extrusionDirection: { x: 0, y: 0, z: 1 } };
}

/**
 * Seçilen eşleşmeleri tek geri alma adımı için değişiklik listesine çevirir (belge değiştirilmez).
 * @param {object} doc
 * @param {object[]} list  dönüştürülecek eşleşmeler (matches + kullanıcının onayladığı şüpheliler)
 * @param {{name?: string, newId: () => any, attrs?: boolean, attrRadius?: number}} o  name: tüm eşleşmeler için blok adı (yoksa m.name)
 * @returns {{changes: {id, before, after}[], inserts: any[], texts: number, entities: number}}
 */
export function planConversion(doc, list, o) {
  const changes = [], inserts = [];
  const gone = new Set();
  const texts = assignTexts(doc, list, o);
  let nt = 0, ne = 0;
  const attdefs = new Map(); // blok adı → (etiket → ATTDEF, şablon çerçevesinde; ilk eşleşmenin yazısından)
  for (const m of list) {
    if (m.ids.some((id) => gone.has(id) || !doc.items.has(id))) continue;
    const name = o.name || m.name;
    const ins = insertFor(m, name);
    const atts = [];
    for (const x of texts.get(m.key) || []) {
      if (gone.has(x.id) || !doc.items.has(x.id)) continue;
      atts.push(textToAttrib(x.e, x.tag));
      gone.add(x.id); nt++;
      changes.push({ id: x.id, before: structuredClone(x.e), after: null });
      let defs = attdefs.get(name);
      if (!defs) attdefs.set(name, (defs = new Map()));
      if (!defs.has(x.tag)) defs.set(x.tag, attdefFromText(x.e, x.tag, invert(m.H)));
    }
    if (atts.length) ins.attribs = atts;
    for (const id of m.ids) { gone.add(id); ne++; changes.push({ id, before: structuredClone(doc.items.get(id).e), after: null }); }
    const nid = o.newId();
    inserts.push(nid);
    changes.push({ id: nid, before: null, after: ins });
  }
  return { changes, inserts, texts: nt, entities: ne, attdefs: new Map([...attdefs].map(([k, v]) => [k, [...v.values()]])) };
}

/** Dünya koordinatındaki yazıdan, şablon çerçevesinde (Hi: dünya → şablon) öznitelik tanımı; varsayılan değer boş */
function attdefFromText(e, tag, Hi) {
  const t = { type: 'TEXT', startPoint: { ...(e.startPoint || { x: 0, y: 0 }) }, endPoint: { ...(e.endPoint || e.startPoint || { x: 0, y: 0 }) },
    textHeight: e.textHeight || 2.5, rotation: e.rotation || 0, halign: e.halign || 0, valign: e.valign || 0, text: '' };
  transformEntity(t, Hi);
  const a = { type: 'ATTDEF', layer: e.layer || '0', colorIndex: e.colorIndex ?? 256, tag, prompt: tag, text: '',
    startPoint: { x: r12(t.startPoint.x), y: r12(t.startPoint.y), z: 0 }, endPoint: { x: r12(t.endPoint.x), y: r12(t.endPoint.y), z: 0 },
    textHeight: r12(t.textHeight), rotation: r12(t.rotation || 0), xScale: e.xScale || 1, halign: e.halign || 0, valign: e.valign || 0, flags: 0 };
  if (e.styleName) a.styleName = e.styleName;
  return a;
}

/**
 * Bloğa, eklemelerin ATTRIB etiketleri için eksik öznitelik tanımlarını (ATTDEF) ekler — yetim ATTRIB kalmasın
 * (DXF/ATTSYNC uyumu). defs şablon çerçevesindedir; blok taban noktası eklenir. Eksik yoksa null, varsa yeni blok nesnesi.
 */
export function withAttdefs(block, defs) {
  if (!block || !defs?.length) return null;
  const have = new Set((block.entities || []).filter((e) => e?.type === 'ATTDEF').map((e) => String(e.tag).toUpperCase()));
  const bx = +block.basePoint?.x || 0, by = +block.basePoint?.y || 0;
  const add = defs.filter((d) => !have.has(String(d.tag).toUpperCase())).map((d) => {
    const a = structuredClone(d);
    a.startPoint.x += bx; a.startPoint.y += by; a.endPoint.x += bx; a.endPoint.y += by;
    return a;
  });
  return add.length ? { ...block, entities: [...(block.entities || []), ...add] } : null;
}

/** Kullanıcıya şüphe nedeni */
export const REASON_LABEL = { tek: t('Tek nesneli sembol'), parca: t('Kısmi eşleşme'), buyuk: t('Daha büyük sembolün parçası'), ic: t('İçinde fazla nesne'), cakisma: t('Çakışma') };
/** Şablon özeti (arayüz) */
export function templateSummary(T) {
  if (!T) return '';
  const parts = Object.entries(T.counts).map(([k, v]) => `${v} ${CLASS_LABEL[k] || k}`);
  return tn('{n} nesne ({parts})', T.n, { parts: parts.join(', ') }) + (T.attrs.length ? ' + ' + tn('{n} öznitelik', T.attrs.length) : '');
}
