// BOUNDARY (BO): iç noktadan kapalı sınır ve adalar (iç kapalı halkalar) — DOM yok.
// Yöntem: görünür çizim ilkelleri (çizgi/yay/polyline parçaları) kesişim ve çakışık uç noktalarından bölünür,
// düzlemsel graf kurulur, sarkan (tek uçlu) kenarlar budanır ve grafın tüm yüz çevrimleri izlenir
// (her köşede en sola dönüş: yüz her zaman yönlü kenarın solunda kalır). Bu durumda
//   • saat yönü tersi (CCW, alan > 0) çevrimler sınırlı yüzlerin dış sınırıdır,
//   • saat yönü (CW, alan < 0) çevrimler bağlı bileşenlerin dış konturudur.
// Noktayı içeren en küçük CCW çevrim dış sınırdır; dış sınırla aynı bileşende olmayan, dış sınırın içinde kalan ve
// başka bir adanın içinde olmayan CW çevrimler adadır (AutoCAD BOUNDARY "ada algılama" davranışı).
// boundary.js/findBoundary tarama (HATCH) için olduğu gibi korunur; bu modül adaları da veren ayrı bir çözücüdür.
import { bulgePolyInfo } from './measuregeom.js';
import { clipInfs, infRegion } from './infline.js'; // XLINE / RAY

/** Düz halka [x0,y0,x1,y1,...] işaretli alanı (CCW > 0). Ayakkabı bağı ilk köşeye göre (öteleme değişmez) hesaplanır:
 *  büyük mutlak koordinatlarda (ör. UTM, x·y ≈ 10¹²) çarpımların sadeleşme hatası önlenir. */
export function ringArea(r) {
  let a = 0;
  const x0 = r[0], y0 = r[1];
  for (let i = 0, n = r.length; i < n; i += 2) { const j = (i + 2) % n; a += (r[i] - x0) * (r[j + 1] - y0) - (r[j] - x0) * (r[i + 1] - y0); }
  return a / 2;
}

/** Kapalı halkanın çevresi */
export function ringPerimeter(r) {
  let s = 0;
  for (let i = 0, n = r.length; i < n; i += 2) { const j = (i + 2) % n; s += Math.hypot(r[j] - r[i], r[j + 1] - r[i + 1]); }
  return s;
}

/** Nokta halkanın içinde mi (çift-tek kuralı) */
export function pointInRing(x, y, r) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const ringBoxOf = (r) => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (let i = 0; i < r.length; i += 2) { if (r[i] < a) a = r[i]; if (r[i] > c) c = r[i]; if (r[i + 1] < b) b = r[i + 1]; if (r[i + 1] > d) d = r[i + 1]; } return [a, b, c, d]; };
const reverseRing = (r) => { const o = []; for (let i = r.length - 2; i >= 0; i -= 2) o.push(r[i], r[i + 1]); return o; };

/** Belgedeki görünür ilkellerden doğru parçaları (region: [x0,y0,x1,y1] dünya dikdörtgeni) */
export function collectSegments(doc, region, maxSegs = 40000) {
  const segs = [], wide = infRegion(region);
  for (const id of doc.query(region[0], region[1], region[2], region[3])) {
    const it = doc.items.get(id);
    if (!(it?.bbox || it?.inf) || !doc.isVisible(it)) continue;
    for (const p of clipInfs(it.prims, wide)) {
      if (!doc.primVisible(p)) continue;
      const rings = p.t === 'pl' && !p.point ? [[p.pts, p.closed]] : p.t === 'fill' && !p.hatch ? p.rings.map((r) => [r, true]) : [];
      for (const [r, closed] of rings) {
        const n = r.length;
        for (let i = 0; i + 3 < n; i += 2) segs.push([r[i], r[i + 1], r[i + 2], r[i + 3]]);
        if (p.art) segs[segs.length - 1].art = p.art; // XLINE / RAY'in kırpma uçları (gaptol.js serbest uç saymaz)
        if (closed && n >= 6) segs.push([r[n - 2], r[n - 1], r[0], r[1]]);
      }
      if (segs.length > maxSegs) return null;
    }
  }
  return segs;
}

/**
 * Parçalardan düzlemsel graf: kesişimlerde ve çakışık (aynı doğru üzerinde üst üste binen) parçaların uçlarında bölünür.
 * @returns {{V: number[][], adj: Map<number, number[]>, raw: Map<number, number>}} adj: açıya göre (CCW) sıralı komşular;
 *   sarkan kenarlar budanmış; raw: köşe → budamadan ÖNCEKİ bağlı bileşen numarası; segV: parça → ilk köşesi
 */
export function planarGraph(segs, minEps = 0, maxCross = Infinity, trackId = undefined) {
  segs = segs.filter((s) => Math.abs(s[2] - s[0]) + Math.abs(s[3] - s[1]) > 0);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of segs) { x0 = Math.min(x0, s[0], s[2]); y0 = Math.min(y0, s[1], s[3]); x1 = Math.max(x1, s[0], s[2]); y1 = Math.max(y1, s[1], s[3]); }
  const diag = Math.hypot(x1 - x0, y1 - y0) || 1;
  // birleştirme toleransı: bölge boyutunun 10⁻⁹'u, ama koordinatların kendi yuvarlama hatasından (büyük mutlak koordinatta,
  // ör. UTM'de ulp ≈ 10⁻⁹ m) küçük olmamalı — yoksa aynı noktada buluşan uçlar ayrı köşe sayılır
  const M = Math.max(Math.abs(x0), Math.abs(y0), Math.abs(x1), Math.abs(y1));
  const eps = Math.max(diag * 1e-9, M * 64 * Number.EPSILON, minEps); // minEps: yerel aramada görünümün toleransı (gaptol.js)
  const N = segs.length;
  // ızgara kovaları: yalnız yakın parçalar sınanır
  const cell = diag / Math.max(8, Math.sqrt(N));
  const grid = new Map(), big = [];
  segs.forEach((s, i) => {
    const i0 = Math.floor((Math.min(s[0], s[2]) - x0) / cell), i1 = Math.floor((Math.max(s[0], s[2]) - x0) / cell);
    const j0 = Math.floor((Math.min(s[1], s[3]) - y0) / cell), j1 = Math.floor((Math.max(s[1], s[3]) - y0) / cell);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4096) { big.push(i); return; }
    for (let a = i0; a <= i1; a++) for (let b = j0; b <= j1; b++) { const k = a * 1e6 + b; (grid.get(k) || grid.set(k, []).get(k)).push(i); }
  });
  const params = segs.map(() => [0, 1]);
  const done = new Set();
  const onSeg = (s, x, y) => { // x,y parçanın üzerindeyse parametresi, değilse null
    const dx = s[2] - s[0], dy = s[3] - s[1], L2 = dx * dx + dy * dy;
    const t = ((x - s[0]) * dx + (y - s[1]) * dy) / L2;
    if (t < -1e-12 || t > 1 + 1e-12) return null;
    const d = Math.abs((x - s[0]) * dy - (y - s[1]) * dx) / Math.sqrt(L2);
    return d <= eps * 4 ? Math.min(1, Math.max(0, t)) : null;
  };
  const bx = segs.map((s) => [Math.min(s[0], s[2]) - eps * 4, Math.min(s[1], s[3]) - eps * 4, Math.max(s[0], s[2]) + eps * 4, Math.max(s[1], s[3]) + eps * 4]);
  let cross = 0;
  const testPair = (i, j) => {
    if (i === j || cross > maxCross) return;
    const p = bx[i], q = bx[j]; // kutuları değmeyen çift kesişmez (kalabalık çizimde asıl kazanç)
    if (p[0] > q[2] || q[0] > p[2] || p[1] > q[3] || q[1] > p[3]) return;
    const key = i < j ? i * N + j : j * N + i;
    if (done.has(key)) return; done.add(key);
    const a = segs[i], b = segs[j];
    const d1x = a[2] - a[0], d1y = a[3] - a[1], d2x = b[2] - b[0], d2y = b[3] - b[1];
    const den = d1x * d2y - d1y * d2x;
    const L1 = Math.hypot(d1x, d1y), L2 = Math.hypot(d2x, d2y);
    if (Math.abs(den) <= 1e-12 * L1 * L2) {
      // paralel: aynı doğru üzerindeyse birbirinin uçlarında bölünür (üst üste binen duvar çizgileri)
      for (const [s, o, pi] of [[a, b, i], [b, a, j]]) for (const [x, y] of [[o[0], o[1]], [o[2], o[3]]]) { const t = onSeg(s, x, y); if (t != null) params[pi].push(t); }
      return;
    }
    const u = ((b[0] - a[0]) * d2y - (b[1] - a[1]) * d2x) / den, v = ((b[0] - a[0]) * d1y - (b[1] - a[1]) * d1x) / den;
    const tu = 1e-9;
    if (u < -tu || u > 1 + tu || v < -tu || v > 1 + tu) return;
    cross++;
    params[i].push(Math.min(1, Math.max(0, u))); params[j].push(Math.min(1, Math.max(0, v)));
  };
  for (const list of grid.values()) {
    if (cross > maxCross) break;
    for (let x = 0; x < list.length; x++) { for (let y = x + 1; y < list.length; y++) testPair(list[x], list[y]); for (const b of big) testPair(list[x], b); }
  }
  for (let x = 0; x < big.length; x++) for (let y = x + 1; y < big.length; y++) testPair(big[x], big[y]);

  if (cross > maxCross) return { V: [], adj: new Map(), eps, raw: new Map(), segV: new Map(), tooMany: true }; // yarım graf yanlış yüz verir

  // köşeler: eps içindeki noktalar birleştirilir (komşu hücreler de aranır)
  const vid = new Map(), V = [];
  const NEAR = [[0, 0], [-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
  const cellKey = (a, b) => Math.imul(a, 73856093) ^ Math.imul(b, 19349663);
  const vertex = (x, y) => {
    const kx = Math.round(x / eps), ky = Math.round(y / eps);
    for (let q = 0; q < 9; q++) { // önce kendi hücresi (dizgi anahtar yerine sayı karması: çok adalı bölgede asıl süre buydu)
      const l = vid.get(cellKey(kx + NEAR[q][0], ky + NEAR[q][1]));
      if (l) for (const id of l) if (Math.abs(V[id][0] - x) <= eps && Math.abs(V[id][1] - y) <= eps) return id;
    }
    const id = V.length, k = cellKey(kx, ky), l = vid.get(k);
    if (l) l.push(id); else vid.set(k, [id]);
    V.push([x, y]);
    return id;
  };
  const nb = new Map();
  // Sadeleştirme öncesinde her gerçek kenarın kaynak nesnesini sakla (uzun duvarın yalnız bir bölümü kullanılsa da).
  const sources = new Map();
  const edgeKey = (p, q) => p < q ? `${p},${q}` : `${q},${p}`;
  const addEdge = (p, q, id) => {
    if (p === q) return;
    if (id != null) sources.set(edgeKey(p, q), id);
    (nb.get(p) || nb.set(p, new Set()).get(p)).add(q);
    (nb.get(q) || nb.set(q, new Set()).get(q)).add(p);
  };
  const segV = new Map(), track = []; // track: trackId nesnesinin yönlü kenarları [u, v] (tarama kırpma, src/hatchtrim.js)
  segs.forEach((s, i) => {
    const ts = [...new Set(params[i])].sort((p, q) => p - q);
    let prev = vertex(s[0] + (s[2] - s[0]) * ts[0], s[1] + (s[3] - s[1]) * ts[0]);
    segV.set(s, prev);
    for (let k = 1; k < ts.length; k++) {
      const cur = vertex(s[0] + (s[2] - s[0]) * ts[k], s[1] + (s[3] - s[1]) * ts[k]);
      if (trackId !== undefined && s.id === trackId && prev !== cur) track.push([prev, cur]);
      addEdge(prev, cur, s.id); prev = cur;
    }
  });
  const raw = components(nb);
  // sarkan kenarları buda (derecesi 1 olan köşeler; kapı yayı çizgisi, yarım kalmış duvar ucu vb.)
  const stack = [...nb.keys()].filter((v) => nb.get(v).size <= 1);
  while (stack.length) {
    const v = stack.pop();
    const s = nb.get(v);
    if (!s) continue;
    for (const w of s) { const t = nb.get(w); t.delete(v); if (t.size <= 1) stack.push(w); }
    nb.delete(v);
  }
  const adj = new Map();
  for (const [v, set] of nb) {
    if (!set.size) continue;
    const [vx, vy] = V[v];
    adj.set(v, [...set].map((w) => ({ w, a: Math.atan2(V[w][1] - vy, V[w][0] - vx) })).sort((p, q) => p.a - q.a).map((o) => o.w));
  }
  return { V, adj, eps, raw, segV, track, sourceOf: (p, q) => sources.get(edgeKey(p, q)) };
}

/** Komşuluk → köşe başına bağlı bileşen numarası */
function components(nb) {
  const comp = new Map();
  let nc = 0;
  for (const v of nb.keys()) {
    if (comp.has(v)) continue;
    const st = [v]; comp.set(v, nc);
    while (st.length) { const x = st.pop(); for (const w of nb.get(x)) if (!comp.has(w)) { comp.set(w, nc); st.push(w); } }
    nc++;
  }
  return comp;
}

/** Tüm yüz çevrimleri: [{ring, area, comp}] (yüz, yönlü kenarın solundadır) */
export function faceCycles(G, maxSteps = 2e6) {
  const { V, adj } = G;
  // bağlı bileşenler
  const comp = components(adj);
  const used = new Map(); // v -> Set(w): izlenmiş yönlü kenarlar v→w
  const isUsed = (v, w) => used.get(v)?.has(w);
  const mark = (v, w) => (used.get(v) || used.set(v, new Set()).get(v)).add(w);
  const out = [];
  let steps = 0;
  for (const [s, list] of adj) {
    for (const t of list) {
      if (isUsed(s, t)) continue;
      const ring = [];
      const sources = new Set();
      let u = s, v = t;
      while (!isUsed(u, v)) {
        mark(u, v);
        const id = G.sourceOf?.(u, v);
        if (id != null) sources.add(id);
        ring.push(V[u][0], V[u][1]);
        const l = adj.get(v);
        const next = l[(l.indexOf(u) - 1 + l.length) % l.length];
        u = v; v = next;
        if (++steps > maxSteps) return out;
      }
      if (ring.length >= 6) out.push({ ring, area: ringArea(ring), comp: comp.get(s), v0: s, sources });
    }
  }
  return out;
}

/** Ardışık doğrusal köşeleri, sıfır uzunluklu parçaları ve 180° geri dönüşleri temizler
 *  (eps: köşe birleştirme toleransı; ayrıca komşu köşeleri birleştiren doğruya uzaklığı ≤ 4·eps olan köşe doğrusal sayılır) */
export function simplifyRing(r, eps = 0) {
  let pts = [];
  for (let i = 0; i < r.length; i += 2) {
    const p = [r[i], r[i + 1]], q = pts[pts.length - 1];
    if (!q || Math.abs(q[0] - p[0]) > eps || Math.abs(q[1] - p[1]) > eps) pts.push(p);
  }
  if (pts.length > 1) { const a = pts[0], b = pts[pts.length - 1]; if (Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps) pts.pop(); }
  let changed = true;
  while (changed && pts.length >= 3) {
    changed = false;
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = out.length ? out[out.length - 1] : pts[pts.length - 1], b = pts[i], c = pts[(i + 1) % pts.length];
      const abx = b[0] - a[0], aby = b[1] - a[1], bcx = c[0] - b[0], bcy = c[1] - b[1];
      const lab = Math.hypot(abx, aby), lbc = Math.hypot(bcx, bcy), cr = abx * bcy - aby * bcx, L = lab * lbc;
      if (L === 0 || Math.abs(cr) <= Math.max(1e-12 * L, 4 * eps * (lab + lbc))) { changed = true; continue; }
      out.push(b);
    }
    pts = out;
  }
  return pts.flat();
}

/** İç nokta aramasında çözülecek en çok kesişim (binlerce uzun çizginin birbirini kestiği çizimde dakikalarca donmasın) */
const MAX_CROSS = 400000;

/**
 * Parçalardan iç noktanın bölgesi.
 * nested: adaların içindeki halkalar da döner (DXF 75 = 0 Normal: iç içe adalar sırayla boş/dolu; ring.depth 1, 2, …)
 * @returns {{outer:number[], islands:number[][], area:number, G:object}|null} halkalar CCW; area = dış − (birinci derinlik) adalar
 */
export function regionFromSegments(segs, px, py, { islands = true, nested = false, minEps = 0, trackId = undefined } = {}) {
  if (!segs || segs.length < 3) return null;
  const G = planarGraph(segs, minEps, MAX_CROSS, trackId);
  if (G.tooMany) return { tooMany: true };
  if (!G.adj.size) return null;
  const cycles = faceCycles(G);
  const tiny = (G.eps * 1e3) ** 2;
  let outer = null;
  for (const c of cycles) {
    if (c.area <= tiny) continue;
    if (outer && c.area >= outer.area) continue;
    if (pointInRing(px, py, c.ring)) outer = c;
  }
  if (!outer) return null;
  const outRing = simplifyRing(outer.ring, G.eps);
  if (outRing.length < 6) return null;
  Object.defineProperty(outRing, 'sources', { value: outer.sources });
  const isl = [], rawRings = [outer.ring]; // rawRings: sadeleşmemiş yönlü halkalar (bölge solda)
  if (islands) {
    const cand = cycles.filter((c) => c.area < -tiny && c.comp !== outer.comp && pointInRing(c.ring[0], c.ring[1], outer.ring));
    const box = cand.map((c) => ringBoxOf(c.ring));
    cand.forEach((c, i) => {
      const [x, y] = c.ring;
      let depth = 1; // başka adaların içinde kaçıncı derinlikte
      for (let k = 0; k < cand.length; k++) {
        const b = box[k];
        if (k === i || x < b[0] || x > b[2] || y < b[1] || y > b[3] || -cand[k].area <= -c.area || !pointInRing(x, y, cand[k].ring)) continue;
        depth++;
        if (!nested) return;
      }
      const r = simplifyRing(reverseRing(c.ring), G.eps);
      if (depth === 1) rawRings.push(c.ring);
      if (r.length >= 6) {
        r.depth = depth;
        Object.defineProperty(r, 'sources', { value: c.sources });
        isl.push(r);
      }
    });
  }
  const area = ringArea(outRing) - isl.reduce((s, r) => s + (r.depth === 1 ? ringArea(r) : 0), 0);
  return { outer: outRing, islands: isl, area, G, outerV: outer.v0, rawRings };
}

/** Belgede iç noktanın bölgesi (region: aranacak dünya dikdörtgeni, genelde görünür ekran) */
export function regionAt(doc, px, py, region, opts = {}) {
  const segs = collectSegments(doc, region, opts.maxSegs ?? 40000);
  if (!segs) return { tooMany: true };
  return regionFromSegments(segs, px, py, opts);
}

// ---------------- Halka → LWPOLYLINE köşeleri (yay geri kazanımı) ----------------
function circle3(a, b, c) {
  const bx = b[0] - a[0], by = b[1] - a[1], cx = c[0] - a[0], cy = c[1] - a[1];
  const d = 2 * (bx * cy - by * cx);
  if (!d) return null;
  const b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
  const ux = (cy * b2 - by * c2) / d, uy = (bx * c2 - cx * b2) / d;
  return { x: a[0] + ux, y: a[1] + uy, r: Math.hypot(ux, uy) };
}
const angAt = (c, p, q) => { const ax = p[0] - c.x, ay = p[1] - c.y, bx = q[0] - c.x, by = q[1] - c.y; return Math.atan2(ax * by - ay * bx, ax * bx + ay * by); };

/**
 * Kapalı halkayı LWPOLYLINE köşelerine çevirir; ekranda yay/daireden (parçalı) gelen ardışık noktalar
 * tek bir yay parçasına (bulge = tan(Δθ/4)) dönüştürülür.
 * Yay ölçütü: köşedeki dönüş açısı ≤ maxTurnDeg (çizim motoru yayları ≤ 3,75° adımla parçalar) ve en az 4 ardışık
 * noktanın aynı çember üzerinde olması (bağıl tolerans tol).
 * @returns {{x:number,y:number,bulge:number}[]}
 */
export function ringToVertices(ring, { arcs = true, maxTurnDeg = 4.5, tol = 1e-6 } = {}) {
  if (arcs && ring.bv) return ring.bv.map((v) => ({ ...v })); // iç nokta araması kesin köşeleri verdi (src/exactbound.js)
  // hesap ilk köşeye göre yerel koordinatta (büyük mutlak koordinatta çember merkezi/açı hassasiyeti için); çıkışta geri ötelenir
  const ox = ring[0] || 0, oy = ring[1] || 0;
  const P = [];
  let M = 0;
  for (let i = 0; i < ring.length; i += 2) { P.push([ring[i] - ox, ring[i + 1] - oy]); M = Math.max(M, Math.abs(ring[i]), Math.abs(ring[i + 1])); }
  const n = P.length;
  const W = (x, y, bulge = 0) => ({ x: x + ox, y: y + oy, bulge });
  const plain = () => P.map(([x, y]) => W(x, y));
  if (!arcs || n < 5) return plain();
  const maxTurn = (maxTurnDeg * Math.PI) / 180;
  // girdi köşelerinin kendi yuvarlama hatası δ ≈ M·ε; üç noktadan çember merkezinde ~δ·2/Δθ² (Δθ = 3,75° → ≈470·δ) olur
  const tolAbs = 2000 * M * Number.EPSILON;
  const info = P.map((b, i) => {
    const a = P[(i - 1 + n) % n], c = P[(i + 1) % n];
    const t = Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]));
    // ≈doğrusal köşe (yuvarlama gürültüsü, ~10⁻¹⁰ rad) yay sayılmaz; çizim motorunun yay adımı (≤ 3,75°, en az 4–6 adım)
    // ancak toplam açısı ~10⁻⁵ rad'dan küçük, pratikte düz olan yaylarda bu eşiğin altına iner
    if (!(Math.abs(t) > 1e-6 && Math.abs(t) <= maxTurn)) return null;
    const ci = circle3(a, b, c);
    return ci ? { ...ci, s: Math.sign(t) } : null;
  });
  const same = (i, k) => {
    const p = info[i], q = info[k];
    if (!(p && q && p.s === q.s)) return false;
    const t = Math.max(tol * p.r, tolAbs);
    return Math.abs(p.r - q.r) <= t && Math.hypot(p.x - q.x, p.y - q.y) <= t;
  };
  // tam daire: tüm köşeler aynı çemberde
  if (info.every((_, i) => same(i, (i + 1) % n))) {
    const c = info[0], h = Math.floor(n / 2);
    let s1 = 0, s2 = 0;
    for (let i = 0; i < h; i++) s1 += angAt(c, P[i], P[i + 1]);
    for (let i = h; i < n; i++) s2 += angAt(c, P[i], P[(i + 1) % n]);
    return [W(P[0][0], P[0][1], Math.tan(s1 / 4)), W(P[h][0], P[h][1], Math.tan(s2 / 4))];
  }
  // başlangıç: yay içi olmayan köşe (yoksa bir önceki köşeyle aynı yay koşusunu sürdürmeyen köşe)
  let s = info.findIndex((x) => !x);
  if (s < 0) { s = 0; for (let i = 0; i < n; i++) if (!same((i - 1 + n) % n, i)) { s = i; break; } }
  // koşular (yürüyüş sırasında; konum 0 = s)
  const runs = [];
  let cur = null;
  for (let pos = 0; pos < n; pos++) {
    const i = (s + pos) % n;
    if (!info[i]) { cur = null; continue; }
    if (cur && same(cur.last, i)) { cur.end = pos; cur.last = i; } else { cur = { start: pos, end: pos, last: i, ci: i }; runs.push(cur); }
  }
  const kept = [];
  for (const r of runs) {
    const prev = kept[kept.length - 1];
    if (r.start === 0) continue; // başlangıç köşesi yay içi olamaz (yay başı önceki köşedir)
    if (prev && r.start <= prev.end + 1) r.start = prev.end + 2; // bitişik iki yay: ortak uç korunur
    if (r.end - r.start + 1 >= 2) kept.push(r);
  }
  if (!kept.length) return plain();
  const out = [];
  let pos = 0, ri = 0;
  while (pos < n) {
    const r = kept[ri];
    if (r && pos === r.start) {
      // yay: P[start-1] → P[end+1]; merkez koşunun ortasındaki köşenin çemberi
      const c = info[(s + Math.floor((r.start + r.end) / 2)) % n];
      let sw = 0;
      for (let k = r.start - 1; k <= r.end; k++) sw += angAt(c, P[(s + k) % n], P[(s + k + 1) % n]);
      out[out.length - 1].bulge = Math.tan(sw / 4);
      pos = r.end + 1; ri++;
      continue;
    }
    const p = P[(s + pos) % n];
    out.push(W(p[0], p[1]));
    pos++;
  }
  return out;
}

/**
 * Bölgenin LWPOLYLINE köşeleri ve bu köşelerden (yaylar dahil, tam) net alan.
 * @returns {{outer: object[], islands: object[][], area: number}}
 */
export function regionPolylines(region, opts = {}) {
  const outer = ringToVertices(region.outer, opts), islands = region.islands.map((r) => ringToVertices(r, opts));
  const A = (v) => bulgePolyInfo(v, true).area;
  return { outer, islands, area: A(outer) - islands.reduce((s, v) => s + A(v), 0) };
}
