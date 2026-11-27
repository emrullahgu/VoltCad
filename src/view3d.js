// 3B görüntüleyici (three.js): 3DFACE, 3B çizgi/polyline, kalınlık (thickness) ile yükseltilmiş 2B nesneler, yükseklik (elevation)
// Not: 3DSOLID/REGION/BODY (ACIS) geometrisi DWG içinde şifreli SAT olarak tutulur; okunamaz, sayılıp bildirilir.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mul, translate, rotate, scale, apply, bulgePts, tess, I } from './geometry.js';
import { displayColor } from './colors.js';

const TAU = Math.PI * 2;
const arcPts = (cx, cy, r, a0, a1) => { let sw = a1 - a0; while (sw <= 1e-9) sw += TAU; if (sw > TAU) sw = TAU; const n = Math.max(12, Math.ceil((sw / TAU) * 64)); const o = []; for (let i = 0; i <= n; i++) { const a = a0 + (sw * i) / n; o.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } return o; };

/** Model nesnelerinden 3B çizgi ve yüz verisi toplar */
export function collect3D(doc, colorOf) {
  const lines = new Map(); // renk -> [x,y,z,...] (segment çiftleri)
  const faces = new Map(); // renk -> [x,y,z,...] (üçgenler)
  const stats = { faces: 0, segs: 0, solids: 0 };
  const L = (col) => { let a = lines.get(col); if (!a) lines.set(col, (a = [])); return a; };
  const F = (col) => { let a = faces.get(col); if (!a) faces.set(col, (a = [])); return a; };
  const seg = (col, p, q) => { L(col).push(p[0], p[1], p[2], q[0], q[1], q[2]); stats.segs++; };
  const tri = (col, a, b, c) => { F(col).push(...a, ...b, ...c); stats.faces++; };
  const quad = (col, a, b, c, d) => { tri(col, a, b, c); tri(col, a, c, d); };
  const polyline = (col, pts, closed) => { for (let i = 0; i + 1 < pts.length; i++) seg(col, pts[i], pts[i + 1]); if (closed && pts.length > 2) seg(col, pts[pts.length - 1], pts[0]); };
  const extrude = (col, pts2, z, h, closed) => {
    if (closed && pts2.length > 2) { const a = pts2[0], b = pts2[pts2.length - 1]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9) pts2 = pts2.slice(0, -1); }
    const lo = pts2.map(([x, y]) => [x, y, z]), hi = pts2.map(([x, y]) => [x, y, z + h]);
    polyline(col, lo, closed); polyline(col, hi, closed);
    const n = pts2.length, m = closed ? n : n - 1;
    for (let i = 0; i < m; i++) { const j = (i + 1) % n; quad(col, lo[i], lo[j], hi[j], hi[i]); }
    for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 16))) seg(col, lo[i], hi[i]);
  };

  const visit = (e, m, zOff, layer, color, depth) => {
    if (depth > 12 || e.isVisible === false) return;
    const lay = e.layer === '0' && layer ? layer : e.layer || '0';
    const L0 = doc.layers.get(lay);
    if (L0 && (L0.off || L0.frozen)) return;
    const col = colorOf({ layer: lay, color: e.colorIndex === 0 ? color : null, e });
    const P2 = (x, y) => apply(m, x, y);
    const th = e.thickness || 0;
    switch (e.type) {
      case 'LINE': {
        const a = P2(e.startPoint.x, e.startPoint.y), b = P2(e.endPoint.x, e.endPoint.y);
        const za = (e.startPoint.z || 0) + zOff, zb = (e.endPoint.z || 0) + zOff;
        if (th) extrude(col, [a, b], Math.min(za, zb), th, false); else seg(col, [...a, za], [...b, zb]);
        return;
      }
      case 'LWPOLYLINE': case 'POLYLINE2D': {
        const z = (e.elevation || 0) + zOff;
        const raw = bulgePts((e.vertices || []).filter((v) => !(v.flag & 16)), (e.flag & 1) === 1);
        const pts = []; for (let i = 0; i < raw.length; i += 2) pts.push(P2(raw[i], raw[i + 1]));
        if (th) extrude(col, pts, z, th, (e.flag & 1) === 1); else polyline(col, pts.map((p) => [...p, z]), (e.flag & 1) === 1);
        return;
      }
      case 'POLYLINE3D': polyline(col, (e.vertices || []).map((v) => [...P2(v.x, v.y), (v.z || 0) + zOff]), (e.flag & 1) === 1); return;
      case 'CIRCLE': case 'ARC': {
        const z = (e.center.z || 0) + zOff;
        const fl = e.extrusionDirection?.z < -0.5 ? -1 : 1;
        const pts = (e.type === 'CIRCLE' ? arcPts(e.center.x * fl, e.center.y, e.radius, 0, TAU) : arcPts(e.center.x * fl, e.center.y, e.radius, e.startAngle, e.endAngle)).map(([x, y]) => P2(x, y));
        if (th) extrude(col, pts, z, th, e.type === 'CIRCLE'); else polyline(col, pts.map((p) => [...p, z]), false);
        return;
      }
      case '3DFACE': {
        const c = [e.corner1, e.corner2, e.corner3, e.corner4 || e.corner3].map((p) => [...P2(p.x, p.y), (p.z || 0) + zOff]);
        quad(col, c[0], c[1], c[2], c[3]);
        polyline(col, c, true);
        return;
      }
      case 'SOLID': case 'TRACE': {
        const z = (e.elevation || e.corner1?.z || 0) + zOff;
        const c = [e.corner1, e.corner2, e.corner4 || e.corner3, e.corner3].map((p) => P2(p.x, p.y));
        if (th) { extrude(col, c, z, th, true); quad(col, ...c.map((p) => [...p, z + th])); }
        quad(col, ...c.map((p) => [...p, z]));
        return;
      }
      case 'INSERT': {
        const blk = doc.blocks.get(e.name);
        if (!blk) return;
        const bp = blk.basePoint || { x: 0, y: 0 };
        const ip = e.insertionPoint;
        const lm = mul(translate(ip.x, ip.y), mul(rotate(e.rotation || 0), mul(scale(e.xScale ?? 1, e.yScale ?? 1), translate(-bp.x, -bp.y))));
        const zs = e.zScale ?? 1;
        let ents = blk.entities || [];
        if (blk._vis?.states?.length) { const st = blk._vis.states.find((s) => s.name === e._state) || blk._vis.states[0]; const k = new Set(st.idx); ents = ents.filter((_, i) => k.has(i)); }
        for (const be of ents) visit(zs !== 1 ? scaleZ(be, zs) : be, mul(m, lm), zOff + (ip.z || 0) - (bp.z || 0) * zs, lay, col, depth + 1);
        return;
      }
      case '3DSOLID': case 'REGION': case 'BODY': stats.solids++; return;
      default: {
        // diğer 2B nesneler (yazı, tarama, ölçü...): tesselasyonla, yükseklikte düz
        const prims = []; tess(e, { m, layer, color: null, blocks: doc.blocks, depth }, prims);
        const z = (e.elevation || e.insertionPoint?.z || e.startPoint?.z || 0) + zOff;
        for (const p of prims) if (p.t === 'pl' && !p.infinite) { const pts = []; for (let i = 0; i < p.pts.length; i += 2) pts.push([p.pts[i], p.pts[i + 1], z]); polyline(colorOf(p), pts, p.closed); }
      }
    }
  };
  for (const id of doc.order) { const it = doc.items.get(id); if (it) visit(it.e, I, 0, null, null, 0); }
  return { lines, faces, stats };
}
function scaleZ(e, k) {
  const c = structuredClone(e);
  for (const key of ['startPoint', 'endPoint', 'center', 'corner1', 'corner2', 'corner3', 'corner4', 'insertionPoint']) if (c[key]?.z) c[key].z *= k;
  if (c.vertices) for (const v of c.vertices) if (v.z) v.z *= k;
  if (c.thickness) c.thickness *= k;
  if (c.elevation) c.elevation *= k;
  return c;
}

export class Viewer3D {
  constructor(container, renderer2d) {
    this.r2 = renderer2d;
    this.container = container;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'view3d';
    container.append(this.canvas);
    this.gl = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, preserveDrawingBuffer: true });
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 1, 1e7);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.addEventListener('change', () => this.render());
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.55));
    const d = new THREE.DirectionalLight(0xffffff, 0.9); d.position.set(1, -1.4, 2); this.scene.add(d);
    this.group = new THREE.Group(); this.scene.add(this.group);
    new ResizeObserver(() => this.resize()).observe(container);
  }
  resize() {
    const r = this.container.getBoundingClientRect();
    this.gl.setPixelRatio(window.devicePixelRatio || 1);
    this.gl.setSize(r.width, r.height, false);
    this.canvas.style.width = r.width + 'px'; this.canvas.style.height = r.height + 'px';
    this.camera.aspect = r.width / Math.max(1, r.height); this.camera.updateProjectionMatrix();
    this.render();
  }
  build(doc) {
    this.group.clear();
    const dark = this.r2.darkBg;
    this.scene.background = new THREE.Color(dark ? 0x1b1f24 : 0xf4f6f8);
    const colorOf = (p) => {
      const hex = p.color || doc.layers.get(p.layer)?.color || '#ffffff';
      return displayColor(hex, dark);
    };
    const data = collect3D(doc, colorOf);
    for (const [col, arr] of data.lines) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      this.group.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: col })));
    }
    for (const [col, arr] of data.faces) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); g.computeVertexNormals();
      this.group.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: col, side: THREE.DoubleSide, transparent: true, opacity: 0.85, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
    }
    this.box = new THREE.Box3().setFromObject(this.group);
    this.stats = data.stats;
    this.view('iso');
    return data.stats;
  }
  view(kind) {
    const b = this.box && !this.box.isEmpty() ? this.box : new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(100, 100, 100));
    const c = b.getCenter(new THREE.Vector3()), size = b.getSize(new THREE.Vector3()).length() || 100;
    const dir = { iso: [-1, -1, 0.9], top: [0, -0.0001, 1], front: [0, -1, 0], back: [0, 1, 0], right: [1, 0, 0], left: [-1, 0, 0], isoNE: [1, 1, 0.9], isoSE: [1, -1, 0.9], isoNW: [-1, 1, 0.9] }[kind] || [-1, -1, 0.9];
    const v = new THREE.Vector3(...dir).normalize();
    this.camera.near = size / 1000; this.camera.far = size * 100; this.camera.updateProjectionMatrix();
    this.camera.position.copy(c.clone().add(v.multiplyScalar(size * 1.1)));
    this.controls.target.copy(c);
    this.controls.update();
    this.render();
  }
  render() { this.gl.render(this.scene, this.camera); }
  dispose() { this.gl.dispose(); this.canvas.remove(); }
}
