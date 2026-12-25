// ACIS B-rep modelinin üçgenlenmesi (düzlem, koni/silindir, küre, tor) — saf mantık, DOM yok.
//
// Yaklaşım (docs/features/acis3d.md "Üçgenleme"):
//  1) Kenarlar 3B'de bir kez örneklenir (doğru: iki uç; elips/daire: açı adımı ≤ ACISTESS açısı ve kiriş toleransı),
//     böylece komşu yüzler aynı sınır noktalarını paylaşır. intcurve (spline kesişim eğrisi) kenarlar uçları arasında
//     doğru parçasıyla yaklaşılır ve "yaklaşık kenar" olarak sayılır.
//  2) Halka (coedge zinciri) noktaları yüzeyin (u, v) parametre düzlemine taşınır; periyodik yönlerde süreklilik için
//     açı açılır (unwrap), kutup / tepe gibi tekil noktalar iki komşu u değeriyle çoğaltılır. Halkanın sarım sayısı
//     (ku, kv) sıfırsa "büzülebilir" (iç / dış sınır), değilse "çevresel" halkadır (silindir şeridi, küre kuşağı).
//  3) Çevresel halkalar bir dikiş çizgisinde (u = u_s) kesilip şerit çokgenine birleştirilir; tek çevresel halka yüzeyin
//     sınır kotuna (koni tepesi, küre kutbu) kapatılır. Kapalı yüzeyde (küre, tor) yalnız delikler varsa dış sınır tüm
//     parametre alanıdır. Yüz yönü ACIS kuralıyla: yüz normali (yüzey normali × yüz yönü) izleyiciye bakarken yüz
//     halkanın solundadır.
//  4) Çokgen Earcut ile üçgenlenir (three.js), üçgenler kiriş hatası toleransın altına inene dek en hatalı kenarından
//     ikiye bölünür (eğri yüzeyler), sonra yüz normaline göre yönlenir. Gövde dönüşümü (transform) en son uygulanır.
// Desteklenmeyen yüzeyler (spline/NURBS, meshsurf, …) çizilmez; türüne göre sayılır.
import { Earcut } from 'three/src/extras/Earcut.js';
import { sampleBs3 } from './bs3.js';
import { N_ } from '../i18n.js'; // nedenler rapor anahtarıdır: gösterimde çevrilir (acis/doc.js kindsText)

const TAU = Math.PI * 2;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const nrm = (a) => { const l = len(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 1]; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const near = (a, ref) => a + TAU * Math.round((ref - a) / TAU);
/** n'ye dik birim vektör (u ipucu verilirse ona en yakın) */
function perp(n, hint) {
  let u = hint ? sub(hint, scl(n, dot(hint, n))) : null;
  if (!u || len(u) < 1e-12) u = Math.abs(n[0]) < 0.9 ? cross(n, [1, 0, 0]) : cross(n, [0, 1, 0]);
  return nrm(u);
}

// maxFaceTris: tek yüzün üçgen bütçesi (ince tor gibi yüzlerde ızgara bu bütçeye göre seyreltilir); maxTris: model bütçesi
export const TESS_DEFAULTS = Object.freeze({ angle: 5, tol: 0, maxDepth: 14, maxTris: 1500000, maxFaceTris: 120000 });
export const SUPPORTED_SURFACES = Object.freeze(['plane', 'cone', 'sphere', 'torus']);

// ---------------------------------------------------------------- yüzeyler

/**
 * Yüzey tanımı (sat.js readSurface) → değerlendirici:
 * {kind, pu, pv (periyodik), vMin, vMax, su, sv (üçgenleme ölçeği), fu, fv (açı ağırlığı), R (eğrilik yarıçapı),
 *  uv(p) → [u, v], ev(u, v) → p, nrm(u, v) → birim yüzey normali (yüzeyin kendi yön işaretiyle), sing(p) → tekil mi}
 */
export function makeSurface(d) {
  if (!d) return null;
  switch (d.kind) {
    case 'plane': {
      const n = nrm(d.normal), u0 = perp(n, d.uDir), v0 = cross(n, u0), o = d.origin;
      return { kind: 'plane', pu: false, pv: false, vMin: -Infinity, vMax: Infinity, su: 1, sv: 1, fu: 0, fv: 0, R: Infinity, n,
        uv: (p) => { const q = sub(p, o); return [dot(q, u0), dot(q, v0)]; },
        ev: (a, b) => [o[0] + u0[0] * a + v0[0] * b, o[1] + u0[1] * a + v0[1] * b, o[2] + u0[2] * a + v0[2] * b],
        nrm: () => n, sing: () => false };
    }
    case 'cone': {
      const c = d.center, n = nrm(d.normal), R = len(d.major);
      if (!(R > 0) || Math.abs(d.cos) < 1e-12) return null;
      const uh = scl(d.major, 1 / R), wh = cross(n, uh), rho = d.ratio || 1, tanA = d.sin / d.cos, sg = d.cos < 0 ? -1 : 1;
      const k = (h) => 1 + (h * tanA) / R;
      const ev = (u, h) => { const f = k(h), cu = Math.cos(u) * R * f, su = Math.sin(u) * rho * R * f;
        return [c[0] + n[0] * h + uh[0] * cu + wh[0] * su, c[1] + n[1] * h + uh[1] * cu + wh[1] * su, c[2] + n[2] * h + uh[2] * cu + wh[2] * su]; };
      const apex = Math.abs(tanA) > 1e-12 ? -R / tanA : null;
      return { kind: 'cone', pu: true, pv: false,
        vMin: apex !== null && tanA > 0 ? apex : -Infinity, vMax: apex !== null && tanA < 0 ? apex : Infinity,
        su: R * Math.sqrt((1 + rho * rho) / 2), sv: 1, fu: 1, fv: 0, R: R * Math.min(1, rho),
        uv: (p) => { const q = sub(p, c), h = dot(q, n), f = k(h) < 0 ? -1 : 1; return [Math.atan2((f * dot(q, wh)) / rho, f * dot(q, uh)), h]; },
        ev,
        nrm: (u, h) => {
          const f = k(h);
          const du = add(scl(uh, -Math.sin(u) * R * f), scl(wh, Math.cos(u) * rho * R * f));
          const dh = add(n, scl(add(scl(uh, Math.cos(u) * R), scl(wh, Math.sin(u) * rho * R)), tanA / R));
          return scl(nrm(cross(du, dh)), sg * (f < 0 ? -1 : 1));
        },
        sing: (p) => { const h = dot(sub(p, c), n); return Math.abs(k(h)) * R < 1e-9 * Math.max(1, R); } };
    }
    case 'sphere': {
      const c = d.center, r = Math.abs(d.radius), sg = d.radius < 0 ? -1 : 1;
      const P = nrm(d.pole), U = perp(P, d.uDir), W = cross(P, U);
      const ev = (u, v) => { const cv = Math.cos(v) * r, a = Math.cos(u) * cv, b = Math.sin(u) * cv, z = Math.sin(v) * r;
        return [c[0] + U[0] * a + W[0] * b + P[0] * z, c[1] + U[1] * a + W[1] * b + P[1] * z, c[2] + U[2] * a + W[2] * b + P[2] * z]; };
      return { kind: 'sphere', pu: true, pv: false, vMin: -Math.PI / 2, vMax: Math.PI / 2, su: r, sv: r, fu: 1, fv: 1, R: r,
        uv: (p) => { const q = sub(p, c), x = dot(q, U), y = dot(q, W), z = dot(q, P); return [Math.atan2(y, x), Math.atan2(z, Math.hypot(x, y))]; },
        ev, nrm: (u, v) => scl(nrm(sub(ev(u, v), c)), sg),
        sing: (p) => { const q = sub(p, c); return Math.hypot(dot(q, U), dot(q, W)) < 1e-9 * Math.max(1, r); } };
    }
    case 'torus': {
      const c = d.center, N = nrm(d.normal), Rm = d.major, r = Math.abs(d.minor), sg = d.minor < 0 ? -1 : 1;
      const U = perp(N, d.uDir), W = cross(N, U);
      const ev = (u, v) => { const f = Rm + r * Math.cos(v), a = Math.cos(u) * f, b = Math.sin(u) * f, z = Math.sin(v) * r;
        return [c[0] + U[0] * a + W[0] * b + N[0] * z, c[1] + U[1] * a + W[1] * b + N[1] * z, c[2] + U[2] * a + W[2] * b + N[2] * z]; };
      return { kind: 'torus', pu: true, pv: true, vMin: -Infinity, vMax: Infinity, su: Math.abs(Rm) + r, sv: r, fu: Math.sqrt((Math.abs(Rm) + r) / r), fv: 1, R: r,
        uv: (p) => { const q = sub(p, c), x = dot(q, U), y = dot(q, W), z = dot(q, N); return [Math.atan2(y, x), Math.atan2(z, Math.hypot(x, y) - Rm)]; },
        ev,
        nrm: (u, v) => { const tc = add(c, add(scl(U, Math.cos(u) * Rm), scl(W, Math.sin(u) * Rm))); return scl(nrm(sub(ev(u, v), tc)), sg); },
        sing: (p) => { const q = sub(p, c); return Math.hypot(dot(q, U), dot(q, W)) < 1e-9 * Math.max(1, Math.abs(Rm)); } };
    }
    default: return null;
  }
}

// ---------------------------------------------------------------- kenar örnekleme

/** Kenar → nokta dizisi (kenar yönünde: başlangıç köşesinden bitiş köşesine) */
function edgePoints(E, ctx) {
  const hit = ctx.edgeCache.get(E.idx);
  if (hit) return hit;
  const ps = E.sv, pe = E.ev, c = E.curve;
  let pts;
  if (!c) pts = ps ? [ps] : []; // dejenere kenar (koni tepesi, küre kutbu)
  else if (c.kind === 'straight') pts = ps && pe ? [ps, pe] : [];
  else if (c.kind === 'ellipse') {
    const n = nrm(c.normal), R = len(c.major);
    if (!(R > 0)) pts = ps && pe ? [ps, pe] : [];
    else {
      const uh = scl(c.major, 1 / R), wh = cross(n, uh), rho = c.ratio || 1, cc = c.center;
      const ang = (p) => { const q = sub(p, cc); return Math.atan2(dot(q, wh) / rho, dot(q, uh)); };
      const closed = !ps || !pe || E.svIdx === E.evIdx || dist(ps, pe) <= ctx.eps;
      const ts = ps ? ang(ps) : 0, te = pe ? ang(pe) : ts;
      let sw;
      if (closed) sw = E.reversed ? -TAU : TAU;
      else if (!E.reversed) { sw = te - ts; while (sw <= 1e-12) sw += TAU; while (sw > TAU) sw -= TAU; }
      else { sw = te - ts; while (sw >= -1e-12) sw -= TAU; while (sw < -TAU) sw += TAU; }
      const step = ctx.angleStep(R * Math.min(1, rho));
      const m = Math.max(1, Math.ceil(Math.abs(sw) / step));
      pts = [];
      for (let i = 0; i <= m; i++) {
        if (i === 0 && ps) { pts.push(ps); continue; }
        if (i === m && pe && !closed) { pts.push(pe); continue; }
        if (i === m && closed && ps) { pts.push(ps); continue; }
        const t = ts + (sw * i) / m, a = Math.cos(t) * R, b = Math.sin(t) * rho * R;
        pts.push([cc[0] + uh[0] * a + wh[0] * b, cc[1] + uh[1] * a + wh[1] * b, cc[2] + uh[2] * a + wh[2] * b]);
      }
    }
  } else if (c.bs3 && (pts = sampleBs3(c.bs3, ps, pe, { closed: !!ps && (!pe || E.svIdx === E.evIdx || dist(ps, pe) <= ctx.eps), reversed: E.reversed, step: ctx.angleRad }))) {
    // intcurve: kayıttaki yaklaşık B-spline (köşelerden geçtiği denetlenir)
  } else { // uçlar arası doğru (yaklaşık)
    ctx.rep.approxEdges++;
    pts = ps && pe ? [ps, pe] : ps ? [ps] : [];
  }
  ctx.edgeCache.set(E.idx, pts);
  return pts;
}

/** Halka → kapalı 3B nokta dizisi (son nokta ilkini tekrarlamaz) */
function loopPoints(loop, ctx) {
  const out = [];
  for (const ce of loop) {
    let p = edgePoints(ce.edge, ctx);
    if (ce.reversed) p = p.slice().reverse();
    for (const q of p) if (!out.length || dist(out[out.length - 1], q) > ctx.eps) out.push(q);
  }
  while (out.length > 1 && dist(out[0], out[out.length - 1]) <= ctx.eps) out.pop();
  return out;
}

// ---------------------------------------------------------------- 2B yardımcıları

const area2 = (P) => { let a = 0; for (let i = 0, j = P.length - 1; i < P.length; j = i++) a += P[j][0] * P[i][1] - P[i][0] * P[j][1]; return a / 2; };
function inPoly(pt, P) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const a = P[i], b = P[j];
    if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
const mean = (P, k) => P.reduce((s, p) => s + p[k], 0) / Math.max(1, P.length);

/** Periyodik eksende aralıkların (mod 2π) en büyük boşluğunun ortası; aralık yoksa null */
function gapCenter(ranges) {
  if (!ranges.length) return null;
  const iv = ranges.map(([a, b]) => { const s = ((a % TAU) + TAU) % TAU; return [s, s + Math.min(TAU, b - a)]; }).sort((x, y) => x[0] - y[0]);
  let best = -1, at = null, end = iv[0][1];
  for (let i = 1; i < iv.length; i++) {
    if (iv[i][0] > end && iv[i][0] - end > best) { best = iv[i][0] - end; at = (iv[i][0] + end) / 2; }
    end = Math.max(end, iv[i][1]);
  }
  const wrap = iv[0][0] + TAU - end;
  if (wrap > best) { best = wrap; at = end + wrap / 2; }
  return best > 1e-9 ? at : null;
}

// ---------------------------------------------------------------- halka → parametre düzlemi

/** 3B halka → {P: [[u, v]], ku, kv}; tekil noktalar komşu u değerleriyle çoğaltılır. Tümü tekilse null. */
function unwrapLoop(pts, S) {
  const n = pts.length;
  const raw = pts.map((p) => ({ uv: S.uv(p), s: S.sing(p) }));
  const k0 = raw.findIndex((r) => !r.s);
  if (k0 < 0) return null;
  const R = raw.slice(k0).concat(raw.slice(0, k0));
  const out = [];
  let pu = R[0].uv[0], pv = R[0].uv[1];
  for (let i = 0; i < n; i++) {
    const r = R[i];
    if (r.s) { out.push({ s: true, v: S.pv ? near(r.uv[1], pv) : r.uv[1] }); continue; }
    const u = S.pu && i ? near(r.uv[0], pu) : r.uv[0];
    const v = S.pv && i ? near(r.uv[1], pv) : r.uv[1];
    out.push({ u, v }); pu = u; pv = v;
  }
  const u0 = S.pu ? near(R[0].uv[0], pu) : R[0].uv[0];
  const v0 = S.pv ? near(R[0].uv[1], pv) : R[0].uv[1];
  const ku = S.pu ? Math.round((u0 - out[0].u) / TAU) : 0;
  const kv = S.pv ? Math.round((v0 - out[0].v) / TAU) : 0;
  const P = [];
  for (let i = 0; i < out.length; i++) {
    const o = out[i];
    if (!o.s) { P.push([o.u, o.v]); continue; }
    let a = i - 1; while (a >= 0 && out[a].s) a--;
    let b = i + 1; while (b < out.length && out[b].s) b++;
    const ua = out[a].u; // a ≥ 0 (ilk nokta tekil değil)
    const ub = b < out.length ? out[b].u : out[0].u + ku * TAU;
    P.push([ua, o.v]);
    if (Math.abs(ub - ua) > 1e-12) P.push([ub, o.v]);
  }
  return { P, ku, kv };
}

/** Çevresel halkayı a = aS (mod 2π) çizgisinde keser: açık çoklu çizgi, k = +1 ise aS → aS+2π, k = −1 ise aS+2π → aS */
function cutAround(L, aS) {
  const P = L.P, n = P.length, k = L.k, kb = L.kb || 0;
  const at = (i) => { const q = Math.floor(i / n); const p = P[i % n]; return [p[0] + q * k * TAU, p[1] + q * kb * TAU]; };
  let X = null, j0 = 0;
  for (let i = 0; i < n && !X; i++) {
    const A = at(i), B = at(i + 1);
    const fa = (A[0] - aS) / TAU, fb = (B[0] - aS) / TAU;
    if (Math.abs(fa - Math.round(fa)) < 1e-12) { X = A; j0 = i; break; }
    const lo = Math.min(fa, fb), hi = Math.max(fa, fb);
    const m = Math.ceil(lo);
    if (m < hi) { const t = (m - fa) / (fb - fa); X = [A[0] + t * (B[0] - A[0]), A[1] + t * (B[1] - A[1])]; X[0] = aS + m * TAU; j0 = i; }
  }
  if (!X) return null;
  const seq = [X];
  for (let i = j0 + 1; i <= j0 + n; i++) seq.push(at(i));
  seq.push([X[0] + k * TAU, X[1] + kb * TAU]);
  const base = k > 0 ? aS : aS + TAU, sh = base - X[0];
  const out = [];
  for (const p of seq) { const q = [p[0] + sh, p[1]]; if (!out.length || Math.abs(out[out.length - 1][0] - q[0]) + Math.abs(out[out.length - 1][1] - q[1]) > 1e-12) out.push(q); }
  return out;
}

/** Çokgen kenarlarını parametre adımıyla sıklaştırır (kapalı) */
function densify(P, fu, fv, step) {
  if (!(fu || fv)) return P;
  const out = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    out.push(a);
    const m = Math.ceil((Math.abs(b[0] - a[0]) * fu + Math.abs(b[1] - a[1]) * fv) / step);
    for (let k = 1; k < m; k++) out.push([a[0] + ((b[0] - a[0]) * k) / m, a[1] + ((b[1] - a[1]) * k) / m]);
  }
  return out;
}

/**
 * Eğri yüzün parametre düzlemindeki bölgeleri: [{ring, holes}] ya da {fail: neden}.
 * loops: unwrapLoop çıktıları; s: parametre yönü işareti ((Su × Sv) · yüz normali)
 */
function curvedRegions(loops, S, s, ctx) {
  const AU = loops.filter((L) => L.ku), AV = loops.filter((L) => L.kv && !L.ku), C = loops.filter((L) => !L.ku && !L.kv);
  if (AU.length && AV.length) return { fail: N_('çift periyodik halka') };
  if (AU.length || AV.length) {
    const swap = AV.length > 0;
    const cv = (p) => (swap ? [p[1], p[0]] : p);
    const sAB = swap ? -s : s;
    const bPer = swap ? S.pu : S.pv;
    const bMin = swap ? -Infinity : S.vMin, bMax = swap ? Infinity : S.vMax;
    const A = (swap ? AV : AU).map((L) => ({ P: L.P.map(cv), k: Math.sign(swap ? L.kv : L.ku), kb: swap ? L.ku : L.kv }));
    const Cab = C.map((L) => L.P.map(cv));
    let aS = gapCenter(Cab.map((P) => { let lo = Infinity, hi = -Infinity; for (const p of P) { lo = Math.min(lo, p[0]); hi = Math.max(hi, p[0]); } return [lo, hi]; }));
    if (aS === null) aS = A[0].P[0][0];
    for (const L of A) { L.cut = cutAround(L, aS); if (!L.cut) return { fail: N_('dikiş kesilemedi') }; L.sig = L.k * sAB; L.mb = mean(L.cut, 1); }
    let ring;
    const vline = (a, b0, b1) => [[a, b0], [a, b1]]; // dikiş / sınır çizgisi uçları (densify sıklaştırır)
    if (A.length === 2) {
      let [L, U] = A;
      const pos = A.filter((x) => x.sig > 0);
      if (pos.length === 1) { L = pos[0]; U = A.find((x) => x !== L); }
      else if (L.mb > U.mb) [L, U] = [U, L];
      if (bPer) { const m = Math.ceil((L.mb - U.mb) / TAU + 1e-12); if (m) { U.cut = U.cut.map((p) => [p[0], p[1] + m * TAU]); U.mb += m * TAU; } if (U.mb - L.mb > TAU) { const d = Math.floor((U.mb - L.mb) / TAU); U.cut = U.cut.map((p) => [p[0], p[1] - d * TAU]); } }
      const Lc = L.k > 0 ? L.cut : L.cut.slice().reverse(); // aS → aS+2π
      const Uc = U.k < 0 ? U.cut : U.cut.slice().reverse(); // aS+2π → aS
      ring = Lc.concat(Uc);
    } else if (A.length === 1) {
      const X = A[0];
      if (bPer) return { fail: N_('tek çevresel halka (periyodik)') };
      let lim = X.sig > 0 ? bMax : bMin;
      if (!Number.isFinite(lim)) lim = X.sig > 0 ? bMin : bMax; // yön tutarsızsa sonlu sınır
      if (!Number.isFinite(lim)) return { fail: N_('sınırsız yüz') };
      const Xc = X.k > 0 ? X.cut : X.cut.slice().reverse(); // aS → aS+2π
      ring = Xc.concat(vline(aS + TAU, lim, lim).slice(0, 1), [[aS, lim]]);
    } else return { fail: N_('çok sayıda çevresel halka') };
    // delikler: pencereye kaydır
    const bLo = Math.min(...ring.map((p) => p[1])), bHi = Math.max(...ring.map((p) => p[1]));
    const holes = Cab.map((P) => {
      const da = TAU * Math.round((aS + Math.PI - mean(P, 0)) / TAU);
      const db = bPer ? TAU * Math.round(((bLo + bHi) / 2 - mean(P, 1)) / TAU) : 0;
      return P.map((p) => [p[0] + da, p[1] + db]);
    });
    const back = (P) => P.map(cv);
    return [{ ring: back(ring), holes: holes.map(back) }];
  }
  // yalnız büzülebilir halkalar
  const closed = S.pu && (S.pv || (Number.isFinite(S.vMin) && Number.isFinite(S.vMax)));
  const domain = (holes) => {
    const uS = gapCenter(holes.map((P) => [Math.min(...P.map((p) => p[0])), Math.max(...P.map((p) => p[0]))])) ?? 0;
    let v0 = S.vMin, v1 = S.vMax;
    if (S.pv) { v0 = gapCenter(holes.map((P) => [Math.min(...P.map((p) => p[1])), Math.max(...P.map((p) => p[1]))])) ?? 0; v1 = v0 + TAU; }
    const ring = [[uS, v0], [uS + TAU, v0], [uS + TAU, v1], [uS, v1]];
    const hs = holes.map((P) => {
      const du = TAU * Math.round((uS + Math.PI - mean(P, 0)) / TAU);
      const dv = S.pv ? TAU * Math.round(((v0 + v1) / 2 - mean(P, 1)) / TAU) : 0;
      return P.map((p) => [p[0] + du, p[1] + dv]);
    });
    return { ring, holes: hs };
  };
  if (!C.length) return closed ? [domain([])] : { fail: N_('sınırsız yüz') };
  const sc = (P) => P.map((p) => [p[0] * S.su, p[1] * S.sv]);
  const items = C.map((L) => ({ P: L.P, a: area2(sc(L.P)) }));
  items.sort((x, y) => Math.abs(y.a) - Math.abs(x.a));
  const ref = items[0];
  const cu = mean(ref.P, 0), cvv = mean(ref.P, 1);
  for (const it of items.slice(1)) {
    const du = S.pu ? TAU * Math.round((cu - mean(it.P, 0)) / TAU) : 0, dv = S.pv ? TAU * Math.round((cvv - mean(it.P, 1)) / TAU) : 0;
    if (du || dv) it.P = it.P.map((p) => [p[0] + du, p[1] + dv]);
  }
  let outers, holes;
  if (closed) {
    outers = items.filter((it) => it.a * s > 0); holes = items.filter((it) => it.a * s <= 0);
    if (!outers.length) return [domain(holes.map((h) => h.P))];
  } else { outers = [ref]; holes = items.slice(1); } // açık yüzey: en büyük halka dış sınır (yön hatasına dayanıklı)
  const regs = outers.map((o) => ({ ring: o.P, holes: [] }));
  for (const h of holes) {
    const pt = h.P[0];
    const r = regs.find((g) => inPoly(pt, g.ring)) || regs[0];
    r.holes.push(h.P);
  }
  return regs;
}

// ---------------------------------------------------------------- üçgenleme + inceltme

function earcut(ring, holes, su, sv) {
  const pts = [ring, ...holes].flat();
  const flat = new Array(pts.length * 2), hi = [];
  let k = ring.length;
  for (const h of holes) { hi.push(k); k += h.length; }
  for (let i = 0; i < pts.length; i++) { flat[i * 2] = pts[i][0] * su; flat[i * 2 + 1] = pts[i][1] * sv; }
  return { pts, idx: Earcut.triangulate(flat, hi.length ? hi : null, 2) };
}

/** Sutherland–Hodgman: çokgeni eksen hizalı yarı düzleme kırpar (k: 0 → u, 1 → v; keep(x) içeride mi) */
function clipAxis(P, k, c, above) {
  const out = [];
  const n = P.length;
  if (!n) return out;
  const inside = (p) => (above ? p[k] >= c : p[k] <= c);
  for (let i = 0; i < n; i++) {
    const a = P[i], b = P[(i + 1) % n], ia = inside(a), ib = inside(b);
    if (ia) out.push(a);
    if (ia !== ib) { const t = (c - a[k]) / (b[k] - a[k]); const q = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]; q[k] = c; out.push(q); }
  }
  return out;
}
/**
 * Izgara üçgenleme: bölge (dış halka + delikler) parametre ızgarasının hücrelerine kırpılır (Sutherland–Hodgman; dışbükey
 * hücreye kırpma içbükey çokgende de alanı doğru verir), her hücre Earcut ile üçgenlenir. Böylece üçgenler bir açı adımından
 * büyük olmaz (ince uzun yelpaze üçgenlerinin "Schwarz feneri" alan hatası oluşmaz). fv = 0 (silindir / koni doğruları):
 * yalnız u şeritleri.
 */
function gridTriangulate(ring, holes, S, step) {
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const p of ring) { u0 = Math.min(u0, p[0]); u1 = Math.max(u1, p[0]); v0 = Math.min(v0, p[1]); v1 = Math.max(v1, p[1]); }
  const du = S.fu > 0 ? step / S.fu : (u1 - u0) || 1;
  const dv = S.fv > 0 ? step / S.fv : (v1 - v0) || 1;
  const nu = Math.max(1, Math.min(4096, Math.ceil((u1 - u0) / du - 1e-9))), nv = Math.max(1, Math.min(4096, Math.ceil((v1 - v0) / dv - 1e-9)));
  const pts = [], idx = [];
  const bb = (P) => { let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity; for (const p of P) { a = Math.min(a, p[0]); b = Math.max(b, p[0]); c = Math.min(c, p[1]); d = Math.max(d, p[1]); } return [a, b, c, d]; };
  const hb = holes.map(bb);
  const cellA = ((u1 - u0) / nu) * S.su * ((v1 - v0) / nv) * S.sv;
  for (let i = 0; i < nu; i++) {
    const ua = i ? u0 + ((u1 - u0) * i) / nu : u0, ub = i + 1 < nu ? u0 + ((u1 - u0) * (i + 1)) / nu : u1;
    const colR = clipAxis(clipAxis(ring, 0, ua, true), 0, ub, false);
    if (colR.length < 3) continue;
    const colH = holes.map((h, k) => (hb[k][1] < ua || hb[k][0] > ub ? null : clipAxis(clipAxis(h, 0, ua, true), 0, ub, false)));
    for (let j = 0; j < nv; j++) {
      const va = j ? v0 + ((v1 - v0) * j) / nv : v0, vb = j + 1 < nv ? v0 + ((v1 - v0) * (j + 1)) / nv : v1;
      const R = nv > 1 ? clipAxis(clipAxis(colR, 1, va, true), 1, vb, false) : colR;
      if (R.length < 3 || Math.abs(area2(R)) * S.su * S.sv < cellA * 1e-12) continue;
      const H = [];
      colH.forEach((h, k) => {
        if (!h || h.length < 3 || hb[k][3] < va || hb[k][2] > vb) return;
        const c = nv > 1 ? clipAxis(clipAxis(h, 1, va, true), 1, vb, false) : h;
        if (c.length >= 3 && Math.abs(area2(c)) * S.su * S.sv > cellA * 1e-12) H.push(c);
      });
      if (H.length) { // hücre tümüyle delikte mi
        const aR = Math.abs(area2(R)), aH = H.reduce((s, h) => s + Math.abs(area2(h)), 0);
        if (aH >= aR * (1 - 1e-9)) continue;
      }
      const r = earcut(R, H, S.su, S.sv), base = pts.length;
      for (const p of r.pts) pts.push(p);
      for (const x of r.idx) idx.push(base + x);
    }
  }
  return { pts, idx };
}

/** Bir yüzün üçgenleri: {status: 'ok'|'unsupported'|'failed', reason, tris: number[]} (yerel koordinatta) */
export function tessFace(face, ctx) {
  const sd = face.surface;
  if (!sd) return { status: 'unsupported', reason: face.surfaceName ? kindName(face.surfaceName) : N_('yüzeysiz') };
  if (!SUPPORTED_SURFACES.includes(sd.kind)) return { status: 'unsupported', reason: sd.kind === 'bad' ? kindName(sd.name) : sd.kind };
  const S = makeSurface(sd);
  if (!S) return { status: 'failed', reason: N_('yüzey dejenere') };
  if (face.bad) return { status: 'failed', reason: N_('topoloji okunamadı') };
  const fs = face.reversed ? -1 : 1;
  const loops3 = face.loops.map((lp) => loopPoints(lp, ctx)).filter((P) => P.length >= 2);
  const tris = [];
  const emit = (a, b, c, N) => {
    const n = cross(sub(b, a), sub(c, a));
    const A2 = len(n);
    if (!(A2 > ctx.minArea2)) return;
    if (dot(n, N) < 0) tris.push(...a, ...c, ...b); else tris.push(...a, ...b, ...c);
  };
  if (S.kind === 'plane') {
    const nf = scl(S.n, fs), u0 = perp(nf, null), v0 = cross(nf, u0);
    const polys = loops3.filter((P) => P.length >= 3).map((P) => ({ P, Q: P.map((p) => [dot(p, u0), dot(p, v0)]) }));
    if (!polys.length) return { status: 'failed', reason: N_('sınırsız düzlem') };
    polys.forEach((p) => { p.a = area2(p.Q); });
    polys.sort((x, y) => Math.abs(y.a) - Math.abs(x.a));
    // en büyük halka dış sınır; aynı yönlü ve dışında kalan halkalar ayrı dış sınır, diğerleri delik
    const outers = [polys[0]], holes = [];
    for (const p of polys.slice(1)) {
      if (Math.sign(p.a) === Math.sign(polys[0].a) && !outers.some((o) => inPoly(p.Q[0], o.Q))) outers.push(p); else holes.push(p);
    }
    const groups = outers.map((o) => ({ o, h: [] }));
    for (const h of holes) (groups.find((g) => inPoly(h.Q[0], g.o.Q)) || groups[0]).h.push(h);
    for (const g of groups) {
      const pts3 = [g.o.P, ...g.h.map((h) => h.P)].flat();
      const { idx } = earcut(g.o.Q, g.h.map((h) => h.Q), 1, 1);
      for (let i = 0; i < idx.length; i += 3) emit(pts3[idx[i]], pts3[idx[i + 1]], pts3[idx[i + 2]], nf);
    }
    return { status: tris.length ? 'ok' : 'failed', reason: tris.length ? '' : N_('üçgen yok'), tris };
  }
  // eğri yüzey
  const pl = [];
  for (const P of loops3) {
    const L = unwrapLoop(P, S);
    if (!L) continue; // yalnız tekil noktadan oluşan halka (tepe / kutup) — sınır kotu olarak ele alınır
    if (L.P.length < 2 || (L.P.length < 3 && !L.ku && !L.kv)) continue;
    pl.push(L);
  }
  // parametre yönü işareti
  let s = 1;
  const ref = pl.find((L) => L.P.length)?.P[0];
  if (ref) {
    const h = 1e-4, [u, v] = ref;
    const Su = sub(S.ev(u + h, v), S.ev(u - h, v)), Sv = sub(S.ev(u, v + h), S.ev(u, v - h));
    const t = dot(cross(Su, Sv), scl(S.nrm(u, v), fs));
    s = t < 0 ? -1 : 1;
  }
  const regs = curvedRegions(pl, S, s, ctx);
  if (regs.fail) return { status: 'failed', reason: regs.fail, tris };
  const tol0 = ctx.tolFor(S.R), step0 = ctx.angleRad;
  let budget = ctx.maxDepth;
  // yüz bütçesi: tek yüz ve modelin kalan bütçesi (ızgara hücresi ≈ 2 üçgen); aşılırsa adım büyütülür
  const faceLim = Math.max(64, Math.min(ctx.maxFaceTris, ctx.maxTris - ctx.tris));
  let est = 0;
  const ext = regs.map((g) => {
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of g.ring) { u0 = Math.min(u0, p[0]); u1 = Math.max(u1, p[0]); v0 = Math.min(v0, p[1]); v1 = Math.max(v1, p[1]); }
    const nu = S.fu > 0 ? Math.max(1, ((u1 - u0) * S.fu) / step0) : 1, nv = S.fv > 0 ? Math.max(1, ((v1 - v0) * S.fv) / step0) : 1;
    est += 2 * nu * nv;
    return [nu, nv];
  });
  let k = 1;
  if (est > faceLim) {
    const twoD = ext.some(([nu, nv]) => nu > 1 && nv > 1);
    k = twoD ? Math.sqrt(est / faceLim) : est / faceLim;
    ctx.rep.coarse++;
  }
  const step = step0 * k, tol = tol0 * k * k; // kiriş hatası adımın karesiyle büyür: inceltme seyreltilmiş ızgarayı geri sıklaştırmaz
  for (const g of regs) {
    const ring = densify(g.ring, S.fu, S.fv, step);
    const holes = g.holes.map((h) => densify(h, S.fu, S.fv, step));
    const { pts, idx } = gridTriangulate(ring, holes, S, step);
    const P3 = pts.map((p) => S.ev(p[0], p[1]));
    const refine = (A, B, C, a, b, c, depth) => {
      if (ctx.solid) { emit(a, b, c, scl(S.nrm((A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3), fs)); return; } // komşu üçgenler aynı kenarı paylaşsın
      // kenar kiriş hataları
      const e = [[A, B, a, b], [B, C, b, c], [C, A, c, a]].map(([X, Y, x, y]) => {
        const m = [(X[0] + Y[0]) / 2, (X[1] + Y[1]) / 2], pm = S.ev(m[0], m[1]);
        return { m, pm, err: dist(pm, scl(add(x, y), 0.5)) };
      });
      const g0 = [(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3];
      const cerr = dist(S.ev(g0[0], g0[1]), scl(add(add(a, b), c), 1 / 3));
      let w = 0; for (let i = 1; i < 3; i++) if (e[i].err > e[w].err) w = i;
      const worst = Math.max(e[w].err, cerr);
      if (worst <= tol * 2.2 || depth >= budget || tris.length / 9 > faceLim || ctx.tris + tris.length / 9 > ctx.maxTris) {
        emit(a, b, c, scl(S.nrm(g0[0], g0[1]), fs));
        return;
      }
      if (e[w].err < cerr) { // kenarlar düz, iç bükey: en uzun parametre kenarı
        const L2 = [[A, B], [B, C], [C, A]].map(([X, Y]) => Math.hypot((X[0] - Y[0]) * S.su, (X[1] - Y[1]) * S.sv));
        w = L2.indexOf(Math.max(...L2));
      }
      const { m, pm } = e[w];
      if (w === 0) { refine(A, m, C, a, pm, c, depth + 1); refine(m, B, C, pm, b, c, depth + 1); }
      else if (w === 1) { refine(A, B, m, a, b, pm, depth + 1); refine(A, m, C, a, pm, c, depth + 1); }
      else { refine(A, B, m, a, b, pm, depth + 1); refine(m, B, C, pm, b, c, depth + 1); }
    };
    for (let i = 0; i < idx.length; i += 3) {
      const i0 = idx[i], i1 = idx[i + 1], i2 = idx[i + 2];
      refine(pts[i0], pts[i1], pts[i2], P3[i0], P3[i1], P3[i2], 0);
    }
  }
  if (ctx.solid && tris.length) snapToChords(tris, loops3, ctx.eps);
  return { status: tris.length ? 'ok' : 'failed', reason: tris.length ? '' : N_('üçgen yok'), tris };
}
const kindName = (nm) => { const p = String(nm || '').split('-'); return p.length >= 2 ? p[p.length - 2] : String(nm || '?'); };

/**
 * Katı kipi (acis/solid.js): eğri yüzün sınır köşelerini komşu yüzle ortak kiriş zincirine oturtur. Izgara kesimi ve kırpma
 * sınırda yüzeyin üstünde, kirişin dışında nokta üretir; komşu yüzün düz kenarıyla arada ince yarık kalırdı.
 */
function snapToChords(tris, loops, eps) {
  const q = eps * 1e3 || 1e-12, keyOf = (i) => `${Math.round(tris[i] / q)},${Math.round(tris[i + 1] / q)},${Math.round(tris[i + 2] / q)}`;
  const K = [], E = new Map();
  for (let i = 0; i < tris.length; i += 3) K.push(keyOf(i));
  for (let i = 0; i < K.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = K[i + k], b = K[i + ((k + 1) % 3)], r = `${b}|${a}`;
    if (a === b) continue;
    if (E.has(r)) E.delete(r); else E.set(`${a}|${b}`, 1);
  }
  const rim = new Set();
  for (const e of E.keys()) { const [a, b] = e.split('|'); rim.add(a); rim.add(b); }
  const seg = [];
  for (const P of loops) for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], d = sub(b, a), L = len(d); if (L > 0) seg.push({ a, b, d, L }); }
  const to = new Map();
  for (let i = 0; i < K.length; i++) {
    if (!rim.has(K[i])) continue;
    let r = to.get(K[i]);
    if (r === undefined) {
      const p = [tris[i * 3], tris[i * 3 + 1], tris[i * 3 + 2]];
      let best = Infinity; r = null;
      for (const s of seg) {
        const t = Math.max(0, Math.min(1, dot(sub(p, s.a), s.d) / (s.L * s.L))), c = add(s.a, scl(s.d, t)), D = dist(p, c);
        if (D >= best || D > 0.1 * s.L + q) continue;
        best = D; r = t * s.L <= q || t < 1e-6 ? s.a : (1 - t) * s.L <= q || t > 1 - 1e-6 ? s.b : c;
      }
      to.set(K[i], r);
    }
    if (r) { tris[i * 3] = r[0]; tris[i * 3 + 1] = r[1]; tris[i * 3 + 2] = r[2]; }
  }
}

// ---------------------------------------------------------------- gövdeler

const xf = (m, p) => [p[0] * m[0] + p[1] * m[3] + p[2] * m[6] + m[9], p[0] * m[1] + p[1] * m[4] + p[2] * m[7] + m[10], p[0] * m[2] + p[1] * m[5] + p[2] * m[8] + m[11]];
const det3 = (m) => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);

function modelScale(model) {
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], any = false;
  for (const b of model.bodies) for (const f of b.faces) for (const lp of f.loops) for (const ce of lp) for (const p of [ce.edge.sv, ce.edge.ev]) {
    if (!p) continue; any = true;
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  }
  for (const b of model.bodies) for (const f of b.faces) { const s = f.surface; if (s?.kind === 'sphere') any = true; }
  if (!any || !Number.isFinite(lo[0])) return 1;
  return Math.max(1e-9, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]));
}

/** Boş rapor */
export function emptyReport() {
  return { bodies: 0, faces: 0, drawn: 0, unsupported: 0, unsupportedKinds: {}, failed: 0, failedReasons: {}, approxEdges: 0, edges: 0, tris: 0, area: 0, coarse: 0 };
}

/**
 * Model → {tri: Float64Array (x, y, z × 3 / üçgen; DÜNYA değil, ACIS gövde dönüşümü uygulanmış model koordinatı),
 *          edges: [Float64Array çoklu çizgi], report}
 * opts: {solid: kapalı katı ağı için ortak sınırlı üçgenleme (acis/solid.js), angle (derece, 5), tol (mutlak kiriş toleransı; 0 → açıdan), maxDepth, maxTris, maxFaceTris, edgesOnly (yalnız kenarlar)}
 * report.coarse: bütçe nedeniyle ızgarası seyreltilen yüz sayısı
 */
export function tessellateModel(model, opts = {}) {
  const o = { ...TESS_DEFAULTS, ...opts };
  const angleRad = Math.min(Math.PI / 2, Math.max(0.2, +o.angle || 5) * Math.PI / 180);
  const scale = modelScale(model);
  const rep = emptyReport();
  const ctx = {
    rep, solid: o.solid === true, edgeCache: new Map(), eps: scale * 1e-9, angleRad, maxDepth: o.maxDepth, maxTris: o.maxTris, maxFaceTris: o.maxFaceTris > 0 ? o.maxFaceTris : TESS_DEFAULTS.maxFaceTris, tris: 0,
    minArea2: (scale * 1e-12) ** 2,
    angleStep: (R) => { let a = angleRad; if (o.tol > 0 && R > o.tol) a = Math.min(a, 2 * Math.acos(1 - o.tol / R)); return Math.max(a, 1e-3); },
    tolFor: (R) => { const t = Number.isFinite(R) ? R * (1 - Math.cos(angleRad / 2)) : Infinity; return o.tol > 0 ? Math.min(o.tol, t) : t; },
  };
  const triOut = [], edges = [];
  for (const b of model.bodies) {
    if (!b.faces.length) continue;
    rep.bodies++;
    const m = b.transform;
    const flip = m ? det3(m) < 0 : false;
    const bodyEdges = new Map();
    for (const f of b.faces) {
      rep.faces++;
      for (const lp of f.loops) for (const ce of lp) if (!bodyEdges.has(ce.edge.idx)) bodyEdges.set(ce.edge.idx, ce.edge);
      if (o.edgesOnly) continue;
      let r;
      try { r = tessFace(f, ctx); } catch (err) { r = { status: 'failed', reason: 'hata: ' + (err?.message || err) }; }
      if (r.status === 'ok') {
        rep.drawn++;
        const t = r.tris;
        for (let i = 0; i < t.length; i += 9) {
          let a = [t[i], t[i + 1], t[i + 2]], bb = [t[i + 3], t[i + 4], t[i + 5]], c = [t[i + 6], t[i + 7], t[i + 8]];
          if (m) { a = xf(m, a); bb = xf(m, bb); c = xf(m, c); if (flip) [bb, c] = [c, bb]; }
          triOut.push(...a, ...bb, ...c);
          rep.area += len(cross(sub(bb, a), sub(c, a))) / 2;
        }
        ctx.tris += t.length / 9;
      } else if (r.status === 'unsupported') { rep.unsupported++; rep.unsupportedKinds[r.reason] = (rep.unsupportedKinds[r.reason] || 0) + 1; }
      else { rep.failed++; rep.failedReasons[r.reason] = (rep.failedReasons[r.reason] || 0) + 1; }
    }
    for (const E of bodyEdges.values()) {
      const P = edgePoints(E, ctx);
      if (P.length < 2) continue;
      const a = new Float64Array(P.length * 3);
      P.forEach((p, i) => { const q = m ? xf(m, p) : p; a[i * 3] = q[0]; a[i * 3 + 1] = q[1]; a[i * 3 + 2] = q[2]; });
      edges.push(a);
    }
    rep.edges += bodyEdges.size;
  }
  rep.tris = triOut.length / 9;
  return { tri: Float64Array.from(triOut), edges, report: rep };
}

/** Üçgen çorbasının alanı */
export function soupArea(tri) {
  let A = 0;
  for (let i = 0; i < tri.length; i += 9) {
    const ux = tri[i + 3] - tri[i], uy = tri[i + 4] - tri[i + 1], uz = tri[i + 5] - tri[i + 2];
    const vx = tri[i + 6] - tri[i], vy = tri[i + 7] - tri[i + 1], vz = tri[i + 8] - tri[i + 2];
    A += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return A;
}

/** Kapalı üçgen çorbasının hacmi (diverjans teoremi; yönlü üçgenler) */
export function soupVolume(tri) {
  let V = 0;
  for (let i = 0; i < tri.length; i += 9) {
    const a = [tri[i], tri[i + 1], tri[i + 2]], b = [tri[i + 3], tri[i + 4], tri[i + 5]], c = [tri[i + 6], tri[i + 7], tri[i + 8]];
    V += dot(a, cross(b, c)) / 6;
  }
  return V;
}
