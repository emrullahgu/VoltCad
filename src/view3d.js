// 3B görüntüleyici (three.js): 3DFACE, 3B çizgi/polyline, kalınlık (thickness) ile yükseltilmiş 2B nesneler, yükseklik (elevation)
// Görsel stiller (tel kafes / gölgeli / gölgeli+kenar / gizli çizgi yaklaşımı), dik/perspektif izdüşüm, Z / keyfi kesit düzlemi (kapaklı; src/section3d.js), 3B ölçüm.
// Not: 3DSOLID/REGION/BODY (ACIS) geometrisini src/acis (registerView3dProvider) çizer; verisi çözülemeyen katı burada sayılıp bildirilir.
import { tameAngle } from './angle.js'; // Ü7
import * as THREE from 'three';
import { setThree } from './three-late.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mul, translate, rotate, scale, apply, bulgePts, tess, I, entColor, FLIP_OCS, inBlockChain, minsertGrid, wholeTessPass, budgetShare, TESS_LIMITS } from './geometry.js';
import { displayColor } from './colors.js';
import { layerShown } from './document.js';
import { clipInfs, isInf, infBase } from './infline.js'; // XLINE / RAY
import { getElevation, ocsSign, splinePts3, uniqueVertices, VISUAL_STYLES } from './model3d.js';
import { attachViewerTools } from './view3d-tools.js';
import { registry } from './ext-api.js';
import { isTilted, isTiltedOcs, normalOf, ocsAxes, planeCopy } from './ocs.js'; // eğik düzlem
import { activePlane, bodiesOf, clipPlaneParams, makePlane, sectionBasis, sectionCaps, triangleComponents } from './section3d.js'; // d3b/section3d
import { buildBVH } from './geom/bvh.js'; // d3b/section3d
import { ownedArray } from './pick3d.js'; // 3B seçim: parça → nesne kimliği
setThree(THREE); // src/ext/pick3d.js, src/grip3d.js

const TAU = Math.PI * 2;
/** Bloğu tess() ile açılan türler (2B tesselasyon yolu) */
const TESSBLK = new Set(['DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'ACAD_TABLE']);
/** Nesnenin geometrisi blok tanımından mı geliyor (tess ile aynı koşullar: yerel ölçü ve bloğu bulunmayan nesne kendi verisinden çizilir) */
const fromBlock = (e, blocks) => (e.type === 'INSERT' ? true : TESSBLK.has(e.type) ? !e._native && !!blocks?.has?.(e.name)
  : (e.type === 'MULTILEADER' || e.type === 'MLEADER') && !!e._ml?.ins?.name && !!blocks?.has?.(e._ml.ins.name));
const arcPts = (cx, cy, r, a0, a1) => { let sw = tameAngle(a1 - a0); while (sw <= 1e-9) sw += TAU; if (sw > TAU) sw = TAU; const n = Math.max(12, Math.ceil((sw / TAU) * 64)); const o = []; for (let i = 0; i <= n; i++) { const a = a0 + (sw * i) / n; o.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } return o; };
const same = (p, q) => Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9 && Math.abs(p[2] - q[2]) < 1e-9;

/**
 * Ü7 O-2: 3B açılım bütçesi (2B'deki TESS_LIMITS'in karşılığı; aynı pay kuralı: budgetShare). visits / parts: tek üst düzey
 * nesnenin blok içinde gezebileceği nesne (MINSERT kopyası dahil) ve üretebileceği parça (çizgi + üçgen); docVisits / docParts:
 * belge toplamı; restVisits / restParts: belge bütçesinin son onda birinde nesne başına pay. Parça sınırı 2B'dekinden büyüktür
 * (bir çember 64 parçadır; bütün çizimi tek blokta taşıyan dosya kesilmesin). Blok dışındaki nesneler sınırlanmaz ve bütçeden
 * düşmez. Aşan nesne sayısı stats.truncated'dadır.
 */
export const VIEW3D_LIMITS = { visits: 1_500_000, parts: 5_000_000, docVisits: 4_000_000, docParts: 6_000_000, restVisits: 200, restParts: 3000 };
/** Z ölçekli blok nesnesi kopyasının ziyaret karşılığı */
const CLONE_COST = 10;

/** Sıfır boylu çizgilerin (nokta nesneleri) yerleri [x,y,z,…] */
export function dotsOf(arr) {
  const out = [];
  for (let i = 0; i + 5 < arr.length; i += 6) if (arr[i] === arr[i + 3] && arr[i + 1] === arr[i + 4] && arr[i + 2] === arr[i + 5]) out.push(arr[i], arr[i + 1], arr[i + 2]);
  return out;
}
/**
 * Model nesnelerinden 3B çizgi ve yüz verisi toplar.
 * lines: bağımsız tel geometrisi (2B/3B eğriler), edges: yüz / kalınlık kenarları (görsel stile göre gösterilir),
 * faces: üçgenler. Her biri renk → [x,y,z,...] eşlemi.
 * hidden: ISOLATEOBJECTS / HIDEOBJECTS ile gizlenenler de toplanır (dosyaya aktarma eksik kalmasın).
 * stats.truncated (Ü7, O-2): blok açılımı bütçeyi aştığı için eksik toplanan üst düzey nesne sayısı.
 */
export function collect3D(doc, colorOf, { infinite = true, hidden = false } = {}) {
  const lines = new Map(); // renk -> [x,y,z,...] (segment çiftleri)
  const edges = new Map(); // renk -> [x,y,z,...] (yüz/kalınlık kenarları)
  const faces = new Map(); // renk -> [x,y,z,...] (üçgenler)
  const stats = { faces: 0, segs: 0, solids: 0, truncated: 0 };
  const V = VIEW3D_LIMITS;
  let docVisits = V.docVisits, docParts = V.docParts; // belgede kalan ziyaret / parça (blok dışındaki nesneler harcamaz)
  let visits = 0, maxParts = 0, cut = false;          // bu üst düzey nesnede kalan ziyaret, toplam parça tavanı, kesildi mi
  /** n blok içi nesne gezilecek; bütçe aşıldıysa true (açılım durur) */
  const over = (n = 0) => {
    visits -= n;
    if (visits >= 0 && stats.faces + stats.segs < maxParts) return false;
    return (cut = true);
  };
  const infBox = (infinite && doc.extents?.(false)) || null; // XLINE / RAY çizim kapsamına kırpılır (3B sığdırmayı büyütmez)
  const scaled = new Map(); // blok nesnesi → Map(Z ölçeği → kopya): MINSERT / yinelenen başvuru aynı kopyayı kullanır
  const zCopy = (e, k) => {
    let m = scaled.get(e); if (!m) scaled.set(e, (m = new Map()));
    let c = m.get(k); if (!c) { m.set(k, (c = scaleZ(e, k))); visits -= CLONE_COST; }
    return c;
  };
  let cur = null; // o anda toplanan üst düzey nesnenin kimliği
  const get = (m, col) => { let a = m.get(col); if (!a) m.set(col, (a = ownedArray())); if (a._o !== cur) { a._o = cur; a._s.push(a.length, cur); } return a; };
  const seg = (col, p, q) => { get(lines, col).push(p[0], p[1], p[2], q[0], q[1], q[2]); stats.segs++; };
  const edge = (col, p, q) => { get(edges, col).push(p[0], p[1], p[2], q[0], q[1], q[2]); stats.segs++; };
  const tri = (col, a, b, c) => { get(faces, col).push(...a, ...b, ...c); stats.faces++; };
  const quad = (col, a, b, c, d) => { tri(col, a, b, c); if (!same(c, d)) tri(col, a, c, d); };
  const polyline = (col, pts, closed, fn = seg) => { for (let i = 0; i + 1 < pts.length; i++) fn(col, pts[i], pts[i + 1]); if (closed && pts.length > 2) fn(col, pts[pts.length - 1], pts[0]); };
  // d3a/kernel3d: 3B geometri sağlayıcıları (ext-api registerView3dProvider; ör. VSOLID katıları)
  const pv3 = registry.view3dProviders || [];
  let bodyNo = 0;
  const triArray = (col, arr, solid = false) => { const a = get(faces, col); if (solid) a._b.push([a.length, a.length + arr.length, ++bodyNo]); for (let i = 0; i < arr.length; i++) a.push(arr[i]); stats.faces += Math.floor(arr.length / 9); };
  const papi = { tri, quad, edge, seg, triArray, doc, colorOf, stats };
  const extrude = (col, pts2, z, h, closed) => {
    if (closed && pts2.length > 2) { const a = pts2[0], b = pts2[pts2.length - 1]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9) pts2 = pts2.slice(0, -1); }
    const lo = pts2.map(([x, y]) => [x, y, z]), hi = pts2.map(([x, y]) => [x, y, z + h]);
    polyline(col, lo, closed, edge); polyline(col, hi, closed, edge);
    const n = pts2.length, m = closed ? n : n - 1;
    for (let i = 0; i < m; i++) { const j = (i + 1) % n; quad(col, lo[i], lo[j], hi[j], hi[i]); }
    for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 16))) edge(col, lo[i], hi[i]);
  };

  /** Eğik düzlem (normal ne +Z ne −Z): draw() düzlemin kendi koordinatlarında çizer; eklenen noktalar OCS → üst blok (m, zk, zOff) → WCS taşınır */
  const onPlane = (n, m, zk, zOff, draw) => {
    const maps = [lines, edges, faces], from = maps.map((q) => new Map([...q].map(([k, a]) => [k, a.length]))), o = ocsAxes(n);
    draw();
    maps.forEach((q, i) => {
      for (const [k, a] of q) for (let j = from[i].get(k) ?? 0; j < a.length; j += 3) {
        const [u, v, w] = [a[j], a[j + 1], a[j + 2]], c = (t) => o.x[t] * u + o.y[t] * v + o.n[t] * w;
        [a[j], a[j + 1]] = apply(m, c('x'), c('y')); a[j + 2] = c('z') * zk + zOff;
      }
    });
  };
  const visit = (e, m, zOff, layer, color, depth, chain = null) => { // chain: ata blok adları (döngüsel INSERT, src/geometry.js inBlockChain)
    if (depth > 12 || e.isVisible === false) return;
    const lay = e.layer === '0' && layer ? layer : e.layer || '0';
    if (!layerShown(doc.layers, lay)) return;
    // nesne rengi (ACI 1–255 / gerçek renk / ByBlock: üst bloktan); ByLayer ise katman rengi (colorOf)
    const col = colorOf({ layer: lay, color: entColor(e, color) ?? null, e, block: chain?.name, insertUid: chain?.uid });
    if (pv3.length) for (const pv of pv3) { try { if (pv.entity?.(e, { ...papi, m, zOff, col, layer: lay, depth })) return; } catch (err) { console.warn('3B sağlayıcı', err); } } // d3a/kernel3d
    const P2 = (x, y) => apply(m, x, y);
    if (isTilted(normalOf(e))) {
      const src = e._zsrc ?? e, zk = e._zs ?? 1, n = normalOf(e); // Z ölçekli kopyada özgün nesne: ölçek düzleme değil WCS Z'ye uygulanır
      if (isTiltedOcs(e)) { onPlane(n, m, zk, zOff, () => visit(planeCopy(src), I, 0, layer, color, depth, chain)); return; }
      if (e.type === 'ELLIPSE') { // merkez ve büyük eksen WCS'de, küçük eksen = normal × büyük eksen
        const { center: c, majorAxisEndPoint: a, axisRatio: r = 1 } = src, N = ocsAxes(n).n, az = a.z || 0;
        const b = [(N.y * az - N.z * a.y) * r, (N.z * a.x - N.x * az) * r, (N.x * a.y - N.y * a.x) * r];
        polyline(col, arcPts(0, 0, 1, src.startAngle || 0, src.endAngle ?? TAU).map(([p, q]) => [...P2(c.x + a.x * p + b[0] * q, c.y + a.y * p + b[1] * q), ((c.z || 0) + az * p + b[2] * q) * zk + zOff]), false);
        return;
      }
      if (e.type === 'LINE' && src.thickness) { // noktalar WCS'de, kalınlık normal yönünde
        const N = ocsAxes(n).n, h = src.thickness, at = (p, k) => [...P2(p.x + N.x * k, p.y + N.y * k), ((p.z || 0) + N.z * k) * zk + zOff];
        const q = [at(src.startPoint, 0), at(src.endPoint, 0), at(src.endPoint, h), at(src.startPoint, h)];
        polyline(col, q, true, edge); quad(col, ...q);
        return;
      }
    }
    // OCS'si ters (ekstrüzyon 0,0,−1) nesneler: keyfi eksen algoritması → WCS (x, y, z) = (−x, y, −z); kalınlık ekstrüzyon yönünde
    const s = ocsSign(e);
    const th = (e.thickness || 0) * s;
    switch (e.type) {
      case 'LINE': { // LINE noktaları WCS'de; kalınlık her uçtan ekstrüzyon yönünde (eğik çizgi korunur)
        const a = P2(e.startPoint.x, e.startPoint.y), b = P2(e.endPoint.x, e.endPoint.y);
        const A = [...a, (e.startPoint.z || 0) + zOff], B = [...b, (e.endPoint.z || 0) + zOff];
        if (th) {
          const A2 = [A[0], A[1], A[2] + th], B2 = [B[0], B[1], B[2] + th];
          edge(col, A, B); edge(col, A2, B2); edge(col, A, A2); edge(col, B, B2); quad(col, A, B, B2, A2);
        } else seg(col, A, B);
        return;
      }
      case 'LWPOLYLINE': case 'POLYLINE2D': {
        const z = s * (e.elevation || 0) + zOff;
        const raw = bulgePts((e.vertices || []).filter((v) => !(v.flag & 16)), (e.flag & 1) === 1);
        const pts = []; for (let i = 0; i < raw.length; i += 2) pts.push(P2(s * raw[i], raw[i + 1]));
        if (th) extrude(col, pts, z, th, (e.flag & 1) === 1); else polyline(col, pts.map((p) => [...p, z]), (e.flag & 1) === 1);
        return;
      }
      case 'POLYLINE3D': polyline(col, (e.vertices || []).map((v) => [...P2(v.x, v.y), (v.z || 0) + zOff]), (e.flag & 1) === 1); return;
      case 'SPLINE': polyline(col, splinePts3(e).map(([x, y, z]) => [...P2(x, y), z + zOff]), false); return;
      case 'CIRCLE': case 'ARC': {
        const z = s * (e.center.z || 0) + zOff;
        // OCS'de örneklenip aynalanır (aynalı yayda açılar da aynalanır: WCS açı = π − OCS açı)
        const pts = (e.type === 'CIRCLE' ? arcPts(e.center.x, e.center.y, e.radius, 0, TAU) : arcPts(e.center.x, e.center.y, e.radius, e.startAngle, e.endAngle)).map(([x, y]) => P2(s * x, y));
        if (th) extrude(col, pts, z, th, e.type === 'CIRCLE'); else polyline(col, pts.map((p) => [...p, z]), false);
        return;
      }
      case '3DFACE': {
        const c = [e.corner1, e.corner2, e.corner3, e.corner4 || e.corner3].map((p) => [...P2(p.x, p.y), (p.z || 0) + zOff]);
        quad(col, c[0], c[1], c[2], c[3]);
        // görünmez kenar bayrakları (DXF 70): 1,2,4,8 → 1.–4. kenar
        const fl = e.flag | 0;
        for (let k = 0; k < 4; k++) if (!(fl & (1 << k)) && !same(c[k], c[(k + 1) % 4])) edge(col, c[k], c[(k + 1) % 4]);
        return;
      }
      case 'SOLID': case 'TRACE': {
        const z = s * (e.elevation || e.corner1?.z || 0) + zOff;
        const c = [e.corner1, e.corner2, e.corner4 || e.corner3, e.corner3].map((p) => P2(s * p.x, p.y));
        if (th) { extrude(col, c, z, th, true); quad(col, ...c.map((p) => [...p, z + th])); }
        quad(col, ...c.map((p) => [...p, z]));
        polyline(col, c.map((p) => [...p, z]), true, edge);
        return;
      }
      case 'INSERT': {
        const blk = doc.blocks.get(e.name);
        if (!blk || inBlockChain(chain, e.name)) return; // döngüsel blok başvurusu: geri kenar atlanır (aksi halde üstel açılım)
        if (over()) return;
        const sub = { name: e.name, uid: e.uid, up: chain };
        const bp = blk.basePoint || { x: 0, y: 0 };
        const ip = e.insertionPoint;
        // OCS'si ters blok: 2B'deki gibi x aynalanır; Z (ekleme noktası, içerik, kalınlık) işaret değiştirir
        const zs = (e.zScale ?? 1) * s * (e._zs ?? 1); // _zs: üst blokların birikmiş Z ölçeği (iç içe blok)
        let ents = blk.entities || [];
        if (blk._vis?.states?.length) { const st = blk._vis.states.find((q) => q.name === e._state) || blk._vis.states[0]; const k = new Set(st.idx); const n0 = ents.length; ents = ents.filter((_, i) => k.has(i)); if (over(n0 - ents.length)) return; }
        // MINSERT (ilişkili dizi): her satır/sütun öğesi — geometry.js ile aynı bağıntı (DXF INSERT 70/71/44/45)
        const { cols, rows, clamped } = minsertGrid(e);
        if (clamped) cut = true;
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
          if (over(1)) return; // kopya başına bir ziyaret: boş bloklu dev MINSERT de sınırlı
          const lm = mul(translate(ip.x, ip.y), mul(rotate(e.rotation || 0), mul(translate(c * (e.columnSpacing || 0), r * (e.rowSpacing || 0)), mul(scale(e.xScale ?? 1, e.yScale ?? 1), translate(-bp.x, -bp.y)))));
          const mm = mul(m, s < 0 ? mul(FLIP_OCS, lm) : lm);
          for (const be of ents) {
            if (over(1)) return;
            visit(zs !== 1 ? zCopy(be, zs) : be, mm, zOff + s * (ip.z || 0) - (bp.z || 0) * zs, lay, col, depth + 1, sub);
          }
        }
        return;
      }
      case '3DSOLID': case 'REGION': case 'BODY': if (!(e.type === 'REGION' && Array.isArray(e.loops))) { stats.solids++; return; } // yerel bölge: sınırı aşağıda çizilir
      // falls through
      default: {
        // diğer 2B nesneler (yazı, tarama, ölçü...): tesselasyonla, yükseklikte düz
        // blok içindeki ya da kendi bloğu olan nesne (ölçü, tablo) tess içinde kalan 3B bütçesiyle açılır
        // (bir birim birden çok parça verebilir: parça tavanı ayrıca aşağıda, çıkarken denetlenir)
        const pass = wholeTessPass(Math.min(TESS_LIMITS.ref, visits, maxParts - stats.faces - stats.segs));
        const prims = []; tess(e, { m, layer, color: null, blocks: doc.blocks, depth, pass }, prims);
        visits -= pass.used;
        if (pass.truncated) cut = true;
        const z = (getElevation(e) ?? (e.elevation || e.insertionPoint?.z || e.startPoint?.z || (isInf(e) && infBase(e)?.z) || 0)) + zOff;
        for (const p of infBox ? clipInfs(prims, infBox) : prims) if (p.t === 'pl' && !p.infinite) { if (over()) break; const pts = []; for (let i = 0; i < p.pts.length; i += 2) pts.push([p.pts[i], p.pts[i + 1], z]); polyline(colorOf(p), pts, p.closed); }
      }
    }
  };
  for (const id of doc.order) {
    const it = doc.items.get(id);
    if (!it || (!hidden && doc._isoHidden?.has(id))) continue;
    cur = id;
    const blk = fromBlock(it.e, doc.blocks), n0 = stats.segs + stats.faces;
    const vis0 = budgetShare(docVisits, V.visits, V.restVisits, V.docVisits);
    cut = false; visits = vis0;
    maxParts = blk ? n0 + budgetShare(docParts, V.parts, V.restParts, V.docParts) : Infinity;
    visit(it.e, I, 0, null, null, 0);
    if (blk) { docVisits -= vis0 - Math.max(0, visits); docParts = Math.max(0, docParts - (stats.segs + stats.faces - n0)); }
    if (cut) stats.truncated++;
  }
  cur = null;
  for (const pv of pv3) { try { pv.scene?.({ ...papi }); } catch (err) { console.warn('3B sağlayıcı', err); } } // d3a/kernel3d
  return { lines, edges, faces, stats };
}
function scaleZ(e, k) {
  const c = structuredClone(e);
  for (const key of ['startPoint', 'endPoint', 'center', 'corner1', 'corner2', 'corner3', 'corner4', 'insertionPoint', 'position', 'firstPoint']) if (c[key]?.z) c[key].z *= k;
  for (const key of ['controlPoints', 'fitPoints']) if (c[key]) for (const p of c[key]) if (p.z) p.z *= k;
  if (c.vertices) for (const v of c.vertices) if (v.z) v.z *= k;
  if (c.thickness) c.thickness *= k;
  if (c.elevation) c.elevation *= k;
  c._zsrc = e;
  c._zs = (e._zs ?? 1) * k; // birikmiş Z ölçeği (işaretli): 3B sağlayıcılar (ör. ACIS katısı) yerel Z'yi bununla ölçekler
  return c;
}

export { VISUAL_STYLES };
const FOV = 45;
const EDGE_DARK = 0x101418;

/** Tamponların yerel orijini: ilk dolu dizinin ilk köşesi (tam sayıya yuvarlı) */
export function originOf(maps) {
  for (const m of maps) for (const a of m.values()) if (a.length >= 3) return [Math.round(a[0]) || 0, Math.round(a[1]) || 0, Math.round(a[2]) || 0];
  return [0, 0, 0];
}

/** Yeniden kurulumda kamera korunur mu: eski kutu yenisiyle kesişiyor ya da önceki nesnelerden biri duruyor (uzağa taşınmış olabilir) */
export const keepsCamera = (old, box, order, items) => !!old && !box.isEmpty() && (old.intersectsBox(box) || !!order?.some((id) => items.has(id)));

export class Viewer3D {
  constructor(container, renderer2d) {
    this.r2 = renderer2d;
    this.container = container;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'view3d';
    container.append(this.canvas);
    this.gl = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, preserveDrawingBuffer: true });
    this.scene = new THREE.Scene();
    this.persp = new THREE.PerspectiveCamera(FOV, 1, 1, 1e7);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 1e7);
    this.persp.up.set(0, 0, 1); this.ortho.up.set(0, 0, 1);
    this.camera = this.persp;
    this.orthoH = 100; // dik izdüşümde zoom=1 iken görünen yükseklik
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.addEventListener('change', () => this.renderSoon());
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.55));
    const d = new THREE.DirectionalLight(0xffffff, 0.9); d.position.set(1, -1.4, 2); this.scene.add(d);
    const d2 = new THREE.DirectionalLight(0xffffff, 0.35); d2.position.set(-1.2, 1, -0.6); this.scene.add(d2);
    this.group = new THREE.Group(); this.scene.add(this.group);
    this.style = 'shadedEdges';
    this.clip = { on: false, z: 0, plane: null }; // d3b/section3d: plane {n, c} → keyfi kesit düzlemi; null → yatay Z kesiti
    this.sectionCaps = true; // d3b/section3d: kesit yüzü (kapak) dolgusu
    this.clipPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0); // z ≤ kesit korunur
    this.section = new THREE.Group(); this.section.visible = false; this.scene.add(this.section);
    this.meshes = []; this.edgeLines = []; this._verts = null; this._vsrc = null;
    this.tools = attachViewerTools(this);
    // eklenti katmanları (ör. src/ext/viewcube.js görünüm küpü): ext-api registerView3DAddon
    this.addons = (registry.view3dAddons || []).map((fn) => { try { return fn(this); } catch (err) { console.error(err); return null; } }).filter(Boolean);
    Viewer3D.active = this; // eklenti komutları (VSCURRENT) için
    if (typeof window !== 'undefined' && window.voltcad) window.voltcad.view3d = this; // test/betik erişimi
    new ResizeObserver(() => this.resize()).observe(container);
  }
  get isOrtho() { return this.camera === this.ortho; }
  /** Yakalanabilir benzersiz köşeler [x,y,z,...] (3B ölçüm) */
  get verts() {
    if (!this._verts) this._verts = this._vsrc ? uniqueVertices(this._vsrc.arrays, this._vsrc.tol) : new Float64Array(0);
    return this._verts;
  }
  resize() {
    const r = this.container.getBoundingClientRect();
    this.gl.setPixelRatio(window.devicePixelRatio || 1);
    this.gl.setSize(r.width, r.height, false);
    this.canvas.style.width = r.width + 'px'; this.canvas.style.height = r.height + 'px';
    this.persp.aspect = r.width / Math.max(1, r.height); this.persp.updateProjectionMatrix();
    this._fitOrtho();
    this.render();
  }
  _fitOrtho() {
    const a = this.persp.aspect || 1, h = this.orthoH / 2;
    Object.assign(this.ortho, { left: -h * a, right: h * a, top: h, bottom: -h });
    this.ortho.updateProjectionMatrix();
  }
  /** Çizim değişince modeli yeniden kurar; kamera, hedef ve yakınlaştırma korunur (src/ext/view3dcmds.js) */
  refresh(doc = this.doc) { return this.build(doc, { keep: true }); }
  /** GPU tamponlarının yerel orijini (build ayarlar) */
  get origin() { return this._origin || [0, 0, 0]; }
  /** arr (dünya, Float64) → GPU tamponu: köşeler this.origin'e göre yazılır (Float32 UTM ölçeğinde ~0,5 birim yuvarlardı) */
  _rel(arr) {
    const [ox, oy, oz] = this.origin, f = new Float32Array(arr.length);
    for (let i = 0; i < f.length; i += 3) { f[i] = arr[i] - ox; f[i + 1] = arr[i + 1] - oy; f[i + 2] = arr[i + 2] - oz; }
    return new THREE.BufferAttribute(f, 3);
  }
  build(doc, { keep = false } = {}) {
    const t0 = performance.now();
    const old = keep && this.doc === doc && this.box && !this.box.isEmpty() ? this.box : null;
    this.doc = doc;
    // önceki modelin GPU kaynaklarını bırak
    for (const o of this.group.children) { o.geometry?.dispose(); for (const m of new Set([o.material, o.userData?.lam, o.userData?.hid])) m?.dispose?.(); }
    this.group.clear();
    const dark = this.r2.darkBg;
    this.bg = new THREE.Color(dark ? 0x1b1f24 : 0xf4f6f8);
    this.scene.background = this.bg;
    const colorOf = (p) => {
      const hex = p.color || doc.layers.get(p.cl ?? p.layer)?.color || '#ffffff';
      return displayColor(hex, dark);
    };
    const data = this.data = collect3D(doc, colorOf);
    this._origin = originOf([data.faces, data.edges, data.lines]);
    this.group.position.set(...this.origin);
    const seg = (arr, col) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', this._rel(arr)); const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: col })); l.userData.col = col; this.group.add(l); return l; };
    for (const [col, arr] of data.lines) {
      seg(arr, col);
      const d = dotsOf(arr); // nokta sıfır boylu çizgidir, çizilmez: sabit ekran boyunda benek
      if (d.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', this._rel(d)); this.group.add(new THREE.Points(g, new THREE.PointsMaterial({ color: col, size: 4, sizeAttenuation: false }))); }
    }
    this.edgeLines = [...data.edges].map(([col, arr]) => seg(arr, col));
    this.meshes = [];
    const off = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, side: THREE.DoubleSide };
    this._secPrep(data.faces); // d3b/section3d
    for (const [col, arr] of data.faces) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', this._rel(arr)); g.computeVertexNormals();
      const mesh = new THREE.Mesh(g);
      mesh.userData = { col, lam: new THREE.MeshLambertMaterial({ color: col, ...off }), hid: new THREE.MeshBasicMaterial({ color: this.bg, ...off }) };
      this.group.add(mesh); this.meshes.push(mesh);
    }
    this.group.updateMatrixWorld(true);
    this.box = new THREE.Box3().setFromObject(this.group);
    keep = keepsCamera(old, this.box, this._order, doc.items); // başka çizim açıldıysa eski kamera boşluğa bakardı
    this._order = doc.order.slice();
    // görünüme sığdırma: XY'de 2B "tümünü göster" ile aynı aykırı-dışlamalı sınırlar (perf.robustExtents); çok uzaktaki
    // tek blok/nesne (ör. samples/example_2018.dwg 'bloko') modeli noktaya küçültmesin. Z aralığı tüm modelden.
    const ext = doc.extents?.();
    this.fitBox = this.box;
    if (ext && !this.box.isEmpty()) {
      const fb = new THREE.Box3(new THREE.Vector3(Math.max(this.box.min.x, ext[0]), Math.max(this.box.min.y, ext[1]), this.box.min.z), new THREE.Vector3(Math.min(this.box.max.x, ext[2]), Math.min(this.box.max.y, ext[3]), this.box.max.z));
      if (!fb.isEmpty()) this.fitBox = fb;
    }
    const size = this.box.isEmpty() ? 100 : this.box.getSize(new THREE.Vector3()).length() || 100;
    // ölçüm köşeleri ilk ihtiyaçta hesaplanır (büyük çizimlerde 3B açılışını yavaşlatmasın)
    this._vsrc = { arrays: [...data.lines.values(), ...data.edges.values(), ...data.faces.values()], tol: size * 1e-9 };
    this._verts = null;
    this.stats = data.stats;
    this.setStyle(this.style, false);
    this._applyClip(false); // d3b/section3d: Z ya da keyfi düzlem korunur (kesit dikdörtgeni/kapakları burada kurulur)
    this.tools?.onBuild();
    if (keep) this._clipDepth(size); else this.view('iso');
    this._addon('onBuild');
    this.render();
    this.buildMs = performance.now() - t0; // kendiliğinden yenileme kararı (src/ext/view3dcmds.js)
    return data.stats;
  }
  /** Görsel stil: wire | shaded | shadedEdges | hidden */
  setStyle(style, redraw = true) {
    if (!VISUAL_STYLES[style]) return false;
    this.style = style;
    for (const m of this.meshes) { m.visible = style !== 'wire'; m.material = style === 'hidden' ? m.userData.hid : m.userData.lam; }
    for (const l of this.edgeLines) {
      l.visible = style !== 'shaded';
      // gölgeli+kenar: kenarlar koyu (gölgeli yüz üzerinde okunur); diğer stillerde nesne rengi
      l.material.color.set(style === 'shadedEdges' ? EDGE_DARK : l.userData.col);
    }
    this.tools?.sync();
    if (redraw) this.render();
    return true;
  }
  /** Dik (orthographic) / perspektif izdüşüm; görünen boyut korunur */
  setProjection(ortho, redraw = true) {
    if (!!ortho === this.isOrtho) return;
    const t = this.controls.target, cur = this.camera;
    const dir = cur.position.clone().sub(t); const dist = dir.length() || 1; dir.normalize();
    const k = 2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const size = this.box && !this.box.isEmpty() ? this.box.getSize(new THREE.Vector3()).length() : 100;
    if (ortho) {
      this.orthoH = dist * k; this.ortho.zoom = 1;
      // dik izdüşümde uzaklık görüntüyü değiştirmez: kamerayı modelin dışına çek (yakın kırpma olmasın)
      this.ortho.position.copy(t).addScaledVector(dir, Math.max(dist, size * 1.5));
      this.ortho.near = Math.max(size, 1) / 1000; this.ortho.far = Math.max(dist, size * 1.5) + size * 100;
      this.camera = this.ortho; this._fitOrtho();
    } else {
      const d = this.orthoH / Math.max(1e-9, this.ortho.zoom) / k;
      this.persp.position.copy(t).addScaledVector(dir, d);
      this.camera = this.persp; this.persp.updateProjectionMatrix();
    }
    this.camera.up.set(0, 0, 1);
    this.controls.object = this.camera;
    this.controls.update();
    this.tools?.sync();
    this._addon('sync');
    if (redraw) this.render();
  }
  /** Z kesit düzlemi: on ise z > kesit kısmı gizlenir (keyfi düzlem modundan da Z moduna döner) */
  setClip(on, z = this.clip.z, redraw = true) {
    this.clip = { on: !!on, z: +z, plane: null };
    this._applyClip(redraw);
  }
  /**
   * d3b/section3d: keyfi kesit düzlemi {n, c} (n·x > c tarafı gizlenir; src/section3d.js düzlem modeli).
   * plane null → Z moduna döner (z korunur).
   */
  setSectionPlane(plane, on = true, redraw = true) {
    const pl = plane ? makePlane(plane) : null;
    this.clip = { on: !!on, z: this.clip.z, plane: pl };
    this._applyClip(redraw);
  }
  /** Etkin kesit düzlemi {n, c} (Z modunda n = +Z) */
  get sectionPlane() { return activePlane(this.clip); }
  _applyClip(redraw) {
    const cp = clipPlaneParams(this.clip); // Z modunda eskisiyle aynı: normal (0, 0, −1), sabit z
    this.clipPlane.normal.set(cp.normal[0], cp.normal[1], cp.normal[2]);
    this.clipPlane.constant = cp.constant;
    this.gl.clippingPlanes = this.clip.on ? [this.clipPlane] : [];
    const eps = (this.box && !this.box.isEmpty() ? this.box.getSize(new THREE.Vector3()).length() : 100) * 1e-6;
    this.section.visible = this.clip.on;
    this._buildSection();
    const n = this.sectionPlane.n;
    this.section.position.set(-n[0] * eps, -n[1] * eps, -n[2] * eps); // korunan tarafa (kırpılmasın)
    this.tools?.sync();
    this._addon('onSection');
    if (redraw) this.render();
  }
  /** d3b/section3d: kesit kapakları için üçgen çorbası ve üçgen başına renk */
  _secPrep(faces) {
    let total = 0;
    for (const a of faces.values()) total += a.length;
    const soup = new Float64Array(total), col = [];
    let o = 0;
    for (const [c, a] of faces) { soup.set(a, o); o += a.length; for (let i = 0; i < a.length / 9; i++) col.push(c); }
    this._sec = { soup, col, bodies: bodiesOf([...faces.values()], total), B: null, comp: null };
  }
  _buildSection() {
    for (const o of this.section.children) { o.geometry?.dispose(); o.material?.dispose(); }
    this.section.clear();
    clearTimeout(this._capTimer); this._capTimer = 0; this.sectionArea = null; // d3b/section3d: bekleyen kapak işi iptal
    const b = this.box && !this.box.isEmpty() ? this.box : new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(100, 100, 100));
    // düzlem dikdörtgeni: kutu köşelerinin düzlem tabanındaki izdüşümü + %6 pay (Z modunda eski XY dikdörtgeninin aynısı)
    const pl = this.sectionPlane, B = sectionBasis(pl);
    let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
      const u = x * B.u[0] + y * B.u[1] + z * B.u[2], v = x * B.v[0] + y * B.v[1] + z * B.v[2];
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const m = Math.max(u1 - u0, v1 - v0) * 0.06 || 5;
    u0 -= m; v0 -= m; u1 += m; v1 += m;
    const L = (u, v) => new THREE.Vector3(B.u[0] * u + B.v[0] * v + pl.n[0] * pl.c, B.u[1] * u + B.v[1] * v + pl.n[1] * pl.c, B.u[2] * u + B.v[2] * v + pl.n[2] * pl.c);
    const q = [L(u0, v0), L(u1, v0), L(u1, v1), L(u0, v1)];
    this.section.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(q), new THREE.LineBasicMaterial({ color: 0x2f7cf6 })));
    const pg = new THREE.BufferGeometry().setFromPoints([q[0], q[1], q[2], q[0], q[2], q[3]]);
    this.section.add(new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ color: 0x2f7cf6, transparent: true, opacity: 0.08, depthWrite: false, side: THREE.DoubleSide })));
    if (!this.clip.on || !this.sectionCaps) return;
    // kapaklar (su geçirmez bileşenlerin kesit yüzü) + kesit çizgileri. Kaydırıcı her oninput'ta buraya gelir: düzlem
    // dikdörtgeni ve kırpma hemen güncellenir; kapak küçük modelde (≤ 20 bin üçgen) eşzamanlı, büyükte kaydırma durunca
    // (150 ms sessizlik) kurulur; 400 bin üçgenden büyük modelde atlanır (yalnız kırpma)
    const S = this._sec;
    const nTri = S ? S.soup.length / 9 : 0;
    if (nTri < 1 || nTri > 4e5) return;
    if (nTri <= 2e4) { this._buildCaps(pl, B); return; }
    this._capTimer = setTimeout(() => { this._capTimer = 0; this._buildCaps(pl, B); this.render(); }, 150);
  }
  /** d3b/section3d: kesit kapaklarını ve kesit çizgilerini kurar (düzlem pl, taban B) */
  _buildCaps(pl, B) {
    const S = this._sec;
    if (!S || !this.clip.on || !this.sectionCaps) return;
    try {
      S.B ||= buildBVH(S.soup); S.comp ||= triangleComponents(S.soup, 0, S.bodies);
      const r = sectionCaps(S.soup, pl, { B: S.B, components: S.comp, basis: B });
      const byCol = new Map();
      for (const c of r.caps) { const col = S.col[c.tri] || '#888888'; let a = byCol.get(col); if (!a) byCol.set(col, (a = [])); for (const v of c.pos) a.push(v); }
      for (const [col, arr] of byCol) {
        const g = new THREE.BufferGeometry(); g.setAttribute('position', this._rel(arr));
        const c3 = new THREE.Color(col).lerp(new THREE.Color(0xd8452e), 0.45); // kesit yüzü: nesne rengi kırmızıya çekilir
        this.section.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: c3, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })));
        this.section.children.at(-1).position.set(...this.origin);
      }
      if (r.segments.length) {
        const g = new THREE.BufferGeometry(); g.setAttribute('position', this._rel(r.segments));
        this.section.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: EDGE_DARK })));
        this.section.children.at(-1).position.set(...this.origin);
      }
      this.sectionArea = r.area;
    } catch (err) { console.warn('Kesit kapağı', err); }
  }
  _clipDepth(size) {
    for (const c of [this.persp, this.ortho]) { c.near = size / 1000; c.far = size * 100; c.updateProjectionMatrix(); }
  }
  view(kind) {
    const fit = this.fitBox || this.box;
    const b = fit && !fit.isEmpty() ? fit : new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(100, 100, 100));
    const c = b.getCenter(new THREE.Vector3()), size = b.getSize(new THREE.Vector3()).length() || 100;
    const dir = { iso: [-1, -1, 0.9], top: [0, -0.0001, 1], bottom: [0, -0.0001, -1], front: [0, -1, 0], back: [0, 1, 0], right: [1, 0, 0], left: [-1, 0, 0], isoNE: [1, 1, 0.9], isoSE: [1, -1, 0.9], isoNW: [-1, 1, 0.9] }[kind] || (Array.isArray(kind) ? (kind[0] || kind[1] ? kind : [0, -0.0001, kind[2]]) : null) || [-1, -1, 0.9];
    const v = new THREE.Vector3(...dir).normalize();
    this._clipDepth(size); this.ortho.zoom = 1;
    this.orthoH = size * 1.1 * 2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    this._fitOrtho();
    this.camera.position.copy(c.clone().add(v.multiplyScalar(size * 1.1)));
    this.controls.target.copy(c);
    this.controls.update();
    this.render();
  }
  /** Fare olayı başına değil, ekran karesi başına bir çizim: büyük modelde döndürme birikmez */
  renderSoon() { this._raf ||= requestAnimationFrame(() => { this._raf = 0; this.render(); }); }
  render() { this.gl.render(this.scene, this.camera); this.tools?.afterRender(); this._addon('afterRender'); }
  _addon(m) { for (const a of this.addons || []) { try { a[m]?.(); } catch (err) { console.error(err); } } }
  dispose() { clearTimeout(this._capTimer); if (this._raf) cancelAnimationFrame(this._raf); this.tools?.dispose(); this._addon('dispose'); this.gl.dispose(); this.canvas.remove(); }
}
