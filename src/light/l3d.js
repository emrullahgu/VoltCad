// L3D armatür geometrisi okuyucu — saf mantık, DOM / three.js yok (Dalga 2d — L4).
// .l3d = ZIP kabı: kökte structure.xml + her geometri tanımı için kendi klasöründe OBJ (+ MTL) dosyası.
// Biçim: github.com/globallightingdata/l3d (MIT lisanslı). Öğe adları açık şema/belgeden alınmıştır; kod kopyalanmamıştır.
//
// Kabuller (belgeden; doğrulanmamış noktalar ayrıca işaretli):
//   • Position x, y, z metre; üst parçaya (Joint / Geometry) ya da ekleme noktasına göredir.
//   • Rotation x, y, z derece; sıra "ZXY" (belge). Bu modülde M = T(pos) · Rz(z) · Rx(x) · Ry(y) uygulanır (KABUL:
//     yerel eksenlerde önce Z, sonra X, sonra Y dönüşü). Tek eksenli dönüşlerde sıra sonucu etkilemez.
//   • GeometryFileDefinition units: m, dm, cm, mm, in, ft, yd → OBJ köşeleri metreye çevrilir.
//   • LightEmittingObject: yerel XY düzleminde dikdörtgen (sizeX × sizeY, m) ya da daire (diameter, m); ışık yerel −Z
//     yönünde yayılır (KABUL — belge yayılma yönünü tanımlamaz; VoltCAD tip C çerçevesiyle aynı: nadir −Z, C0 +X).
//   • FaceAssignment faceIndex sıfır tabanlıdır; groupIndex verilmişse indeks o OBJ grubunun ("g") içindeki yüz sırasıdır,
//     verilmemişse dosyadaki tüm yüzlerin sırasıdır (KABUL).
import { deflateSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { inflateLimited, INFLATE_LIMITS } from '../inflatesafe.js';
import { parseXml } from '../catalog-import.js';
import { unzipEntries, decodeBytes } from './gldf.js';
import { bytesToBase64, base64ToBytes } from '../vcadfile.js';
import { t } from '../i18n.js';

const D2R = Math.PI / 180;
const kids = (n, name) => (n?.children || []).filter((c) => c.name === name);
const kid = (n, name) => (n?.children || []).find((c) => c.name === name) || null;
const txt = (n) => (n ? (n.text + n.children.map(txt).join('')).trim() : '');
const num = (s, d = 0) => { const v = +String(s ?? '').trim().replace(',', '.'); return Number.isFinite(v) ? v : d; };

/** Birim → metre çarpanı */
export const UNIT_SCALE = { m: 1, dm: 0.1, cm: 0.01, mm: 0.001, in: 0.0254, ft: 0.3048, yd: 0.9144 };

// ------------------------------------------------------------------ 4×4 matris (sütun öncelikli değil: satır öncelikli, 16 eleman)

const ident = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export function mat4Mul(A, B) {
  const o = new Array(16);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) o[i * 4 + j] = A[i * 4] * B[j] + A[i * 4 + 1] * B[4 + j] + A[i * 4 + 2] * B[8 + j] + A[i * 4 + 3] * B[12 + j];
  return o;
}
const tr = (x, y, z) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z, 0, 0, 0, 1];
const rx = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1]; };
const ry = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1]; };
const rz = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; };
/** L3D yerel dönüşüm: T(pos) · Rz · Rx · Ry (açılar derece) */
export function localMatrix(pos = { x: 0, y: 0, z: 0 }, rot = { x: 0, y: 0, z: 0 }) {
  return mat4Mul(tr(pos.x, pos.y, pos.z), mat4Mul(rz(rot.z * D2R), mat4Mul(rx(rot.x * D2R), ry(rot.y * D2R))));
}
export const applyPt = (M, x, y, z) => [M[0] * x + M[1] * y + M[2] * z + M[3], M[4] * x + M[5] * y + M[6] * z + M[7], M[8] * x + M[9] * y + M[10] * z + M[11]];
const applyDir = (M, x, y, z) => { const v = [M[0] * x + M[1] * y + M[2] * z, M[4] * x + M[5] * y + M[6] * z, M[8] * x + M[9] * y + M[10] * z]; const l = Math.hypot(...v) || 1; return v.map((c) => c / l); };

// ------------------------------------------------------------------ structure.xml

const vec = (n) => ({ x: num(n?.attrs.x), y: num(n?.attrs.y), z: num(n?.attrs.z) });
function parseGeometryNode(g, warnings) {
  const node = {
    partName: g.attrs.partName || '', pos: vec(kid(g, 'Position')), rot: vec(kid(g, 'Rotation')),
    geometryId: kid(g, 'GeometryReference')?.attrs.geometryId || null, joints: [], leos: [], surfaces: [],
  };
  if (!node.geometryId) warnings.push(t('Geometri parçası "{partName}": GeometryReference yok', { partName: node.partName }));
  for (const j of kids(kid(g, 'Joints'), 'Joint')) {
    const axis = (k) => { const a = kid(j, k); return a ? { min: num(txt(kid(a, 'Min')), -180), max: num(txt(kid(a, 'Max')), 180), step: num(txt(kid(a, 'Step')), 1) } : null; };
    const dr = kid(j, 'DefaultRotation');
    node.joints.push({
      partName: j.attrs.partName || '', pos: vec(kid(j, 'Position')), rot: vec(kid(j, 'Rotation')),
      axes: { x: axis('XAxis'), y: axis('YAxis'), z: axis('ZAxis') }, defaultRotation: dr ? vec(dr) : { x: 0, y: 0, z: 0 },
      geometries: kids(kid(j, 'Geometries'), 'Geometry').map((c) => parseGeometryNode(c, warnings)),
    });
  }
  for (const o of kids(kid(g, 'LightEmittingObjects'), 'LightEmittingObject')) {
    const r = kid(o, 'Rectangle'), c = kid(o, 'Circle');
    node.leos.push({
      partName: o.attrs.partName || '', pos: vec(kid(o, 'Position')), rot: vec(kid(o, 'Rotation')),
      shape: r ? { type: 'rect', sizeX: num(r.attrs.sizeX), sizeY: num(r.attrs.sizeY) } : c ? { type: 'circle', diameter: num(c.attrs.diameter) } : null,
    });
  }
  for (const s of kids(kid(g, 'LightEmittingSurfaces'), 'LightEmittingSurface')) {
    const refs = kids(s, 'LightEmittingObjectReference').map((r) => ({ leo: r.attrs.lightEmittingPartName || '', intensity: r.attrs.intensity != null ? num(r.attrs.intensity, 1) : 1 }));
    const faces = [];
    for (const fa of kid(s, 'FaceAssignments')?.children || []) {
      const group = fa.attrs.groupIndex != null ? Math.round(num(fa.attrs.groupIndex)) : null;
      if (fa.name === 'FaceAssignment') { const k = Math.round(num(fa.attrs.faceIndex, -1)); if (k >= 0) faces.push({ begin: k, end: k, group }); } else if (fa.name === 'FaceRangeAssignment') {
        const b = Math.round(num(fa.attrs.faceIndexBegin, -1)), e = Math.round(num(fa.attrs.faceIndexEnd, -1));
        if (b >= 0 && e >= b) faces.push({ begin: b, end: e, group });
      }
    }
    node.surfaces.push({ partName: s.attrs.partName || '', refs, faces });
  }
  return node;
}

/** structure.xml metni → {header, defs: Map<id, {id, filename, units, scale}>, roots: GeometryNode[], warnings} */
export function parseStructureXml(xml) {
  const doc = parseXml(String(xml));
  const root = doc.children.find((c) => c.name === 'Luminaire');
  if (!root) throw new Error(t('L3D: structure.xml kök öğesi "Luminaire" değil'));
  const warnings = [];
  const H = kid(root, 'Header'), fv = kid(H, 'FormatVersion');
  const header = {
    name: txt(kid(H, 'Name')), description: txt(kid(H, 'Description')), createdWith: txt(kid(H, 'CreatedWithApplication')),
    creationTime: txt(kid(H, 'CreationTimeCode')), formatVersion: fv ? `${fv.attrs.major ?? '?'}.${fv.attrs.minor ?? '?'}` : null,
  };
  const defs = new Map();
  for (const d of kids(kid(root, 'GeometryDefinitions'), 'GeometryFileDefinition')) {
    const units = String(d.attrs.units || 'm').toLowerCase();
    if (!(units in UNIT_SCALE)) warnings.push(t('Bilinmeyen birim "{units}" ({id}) — metre kabul edildi', { units: d.attrs.units, id: d.attrs.id }));
    defs.set(d.attrs.id, { id: d.attrs.id, filename: d.attrs.filename || '', units, scale: UNIT_SCALE[units] ?? 1 });
  }
  const roots = kids(kid(root, 'Structure'), 'Geometry').map((g) => parseGeometryNode(g, warnings));
  if (!roots.length) warnings.push(t('Structure içinde geometri yok'));
  return { header, defs, roots, warnings };
}

// ------------------------------------------------------------------ OBJ / MTL

/**
 * Wavefront OBJ (alt küme): v, f (v, v/vt, v//vn, v/vt/vn; negatif indeks), g/o (grup), usemtl, mtllib. Diğerleri yok sayılır.
 * @returns {{v: number[], faces: {idx: number[], mat: string|null, group: number, gi: number}[], groups: string[], mtllibs: string[], warnings: string[]}}
 *   gi: yüzün kendi grubu içindeki sırası
 */
export function parseObj(text) {
  const v = [], faces = [], groups = ['default'], mtllibs = [], warnings = [];
  let mat = null, group = 0, groupUsed = false;
  const groupCount = [0];
  const lines = String(text).split(/\r\n|\r|\n/);
  let bad = 0;
  for (let ln = 0; ln < lines.length; ln++) {
    let s = lines[ln];
    while (s.endsWith('\\') && ln + 1 < lines.length) s = s.slice(0, -1) + ' ' + lines[++ln];
    s = s.trim();
    if (!s || s[0] === '#') continue;
    const sp = s.split(/\s+/);
    const k = sp[0];
    if (k === 'v') { v.push(num(sp[1]), num(sp[2]), num(sp[3])); continue; }
    if (k === 'f') {
      const nv = v.length / 3;
      const idx = [];
      for (let i = 1; i < sp.length; i++) {
        let a = parseInt(sp[i].split('/')[0], 10);
        if (!Number.isFinite(a) || a === 0) { idx.length = 0; break; }
        a = a < 0 ? nv + a : a - 1;
        if (a < 0 || a >= nv) { idx.length = 0; break; }
        idx.push(a);
      }
      if (idx.length >= 3) { faces.push({ idx, mat, group, gi: groupCount[group]++ }); groupUsed = true; } else bad++;
      continue;
    }
    if (k === 'g' || k === 'o') {
      const name = sp.slice(1).join(' ') || `g${groups.length}`;
      if (!groupUsed && groups.length === 1 && group === 0) { groups[0] = name; continue; } // ilk yüzden önceki ad
      group = groups.length; groups.push(name); groupCount.push(0);
      continue;
    }
    if (k === 'usemtl') { mat = sp.slice(1).join(' ') || null; continue; }
    if (k === 'mtllib') { mtllibs.push(...sp.slice(1)); continue; }
  }
  if (bad) warnings.push(t('{bad} geçersiz yüz (f) satırı atlandı', { bad }));
  return { v, faces, groups, mtllibs, warnings };
}

/** MTL: malzeme adı → dağınık renk Kd [r, g, b] (0…1) */
export function parseMtl(text) {
  const out = {};
  let cur = null;
  for (const raw of String(text).split(/\r\n|\r|\n/)) {
    const sp = raw.trim().split(/\s+/);
    if (sp[0] === 'newmtl') { cur = sp.slice(1).join(' '); out[cur] = out[cur] || [0.8, 0.8, 0.8]; } else if (sp[0] === 'Kd' && cur) out[cur] = [num(sp[1], 0.8), num(sp[2], 0.8), num(sp[3], 0.8)].map((x) => Math.min(1, Math.max(0, x)));
  }
  return out;
}

// ------------------------------------------------------------------ kap

/**
 * .l3d kabını okur. @param {Uint8Array|ArrayBuffer} bytes
 * @returns {{structure, objs: Map<id, parsedObj>, mtl: Map<id, object>, warnings: string[]}}
 */
export function readL3d(bytes) {
  const entries = unzipEntries(bytes, 'L3D');
  const sk = [...entries.keys()].find((k) => k.toLowerCase() === 'structure.xml') || [...entries.keys()].find((k) => /(^|\/)structure\.xml$/i.test(k));
  if (!sk) throw new Error(t('L3D: structure.xml bulunamadı (L3D dosyası değil)'));
  const structure = parseStructureXml(decodeBytes(entries.get(sk)));
  const warnings = [...structure.warnings];
  const objs = new Map(), mtl = new Map();
  const keys = [...entries.keys()];
  for (const d of structure.defs.values()) {
    const want = `${d.id}/${d.filename}`.toLowerCase();
    const k = keys.find((x) => x.toLowerCase() === want) || keys.find((x) => x.toLowerCase().split('/').pop() === d.filename.toLowerCase());
    if (!k) { warnings.push(t('Geometri dosyası yok: {id}/{filename}', { id: d.id, filename: d.filename })); continue; }
    const o = parseObj(strFromU8(entries.get(k)));
    for (const w of o.warnings) warnings.push(`${d.filename}: ${w}`);
    objs.set(d.id, o);
    const dir = k.includes('/') ? k.slice(0, k.lastIndexOf('/') + 1) : '';
    const m = {};
    for (const lib of o.mtllibs) {
      const mk = keys.find((x) => x.toLowerCase() === (dir + lib).toLowerCase()) || keys.find((x) => x.toLowerCase().split('/').pop() === lib.toLowerCase());
      if (mk) Object.assign(m, parseMtl(strFromU8(entries.get(mk))));
    }
    mtl.set(d.id, m);
  }
  return { structure, objs, mtl, warnings };
}

/** Armatür çerçevesinde LEO çokgeni (metre): dikdörtgen 4 köşe, daire n köşe; yerel z = 0 düzleminde */
function leoOutline(shape, n = 24) {
  if (shape?.type === 'rect') { const a = shape.sizeX / 2, b = shape.sizeY / 2; return [[-a, -b], [a, -b], [a, b], [-a, b]]; }
  if (shape?.type === 'circle') { const r = shape.diameter / 2, o = []; for (let i = 0; i < n; i++) { const t = (2 * Math.PI * i) / n; o.push([r * Math.cos(t), r * Math.sin(t)]); } return o; }
  return [];
}

/** Gövde renkleri (MTL yoksa): açık gri */
const DEFAULT_RGB = [0.78, 0.8, 0.82];
const hex = (rgb) => '#' + rgb.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, '0')).join('');

/**
 * Hiyerarşiyi düzleştirir: tüm parçalar armatür çerçevesinde (m) üçgen dizilerine çevrilir.
 * Işık yayan yüzeyler (FaceAssignments) gövdeden ayrılıp `emissive` dizisine konur; yüzey ataması yoksa LEO şekli
 * (dikdörtgen / daire) yayılma yönünde 0,5 mm öne alınarak ışık yayan yüzey olarak eklenir.
 * @param {{jointAngles?: Record<string, {x?,y?,z?}>}} [o] eklem adına göre açı (derece; yoksa DefaultRotation, eksen sınırlarına kırpılır)
 * @returns {{parts: {color: string, tris: number[]}[], emissive: number[], leos: {partName, center, normal, outline, shape}[], bbox, triCount, joints: {partName, axes, angle}[], warnings: string[]}}
 */
export function buildMesh(l3d, { jointAngles = {} } = {}) {
  const { structure, objs, mtl } = l3d;
  const warnings = [...(l3d.warnings || [])];
  const parts = new Map(); // renk → tris
  const emissive = [];
  const leos = [], joints = [];
  const bmin = [Infinity, Infinity, Infinity], bmax = [-Infinity, -Infinity, -Infinity];
  const grow = (p) => { for (let i = 0; i < 3; i++) { if (p[i] < bmin[i]) bmin[i] = p[i]; if (p[i] > bmax[i]) bmax[i] = p[i]; } };
  let triCount = 0;
  const pushTri = (arr, a, b, c) => { arr.push(...a, ...b, ...c); grow(a); grow(b); grow(c); triCount++; };
  const clampAxis = (ax, v) => (ax ? Math.min(ax.max, Math.max(ax.min, v)) : 0);
  const visit = (node, P, depth) => {
    if (depth > 32) { warnings.push(t('L3D hiyerarşisi çok derin (> 32) — kesildi')); return; }
    const M = mat4Mul(P, localMatrix(node.pos, node.rot));
    const def = structure.defs.get(node.geometryId);
    const obj = objs.get(node.geometryId);
    const leoByName = new Map();
    let emitCount = 0;
    for (const L of node.leos) {
      const LM = mat4Mul(M, localMatrix(L.pos, L.rot));
      const outline = leoOutline(L.shape).map(([x, y]) => applyPt(LM, x, y, 0));
      const info = { partName: L.partName, center: applyPt(LM, 0, 0, 0), normal: applyDir(LM, 0, 0, -1), outline, shape: L.shape };
      leos.push(info); leoByName.set(L.partName, info);
    }
    if (def && obj) {
      const k = def.scale;
      const S = (i) => applyPt(M, obj.v[i * 3] * k, obj.v[i * 3 + 1] * k, obj.v[i * 3 + 2] * k);
      // ışık yayan yüz kümesi
      const emit = new Set();
      let byGroup = null;
      for (const s of node.surfaces) {
        for (const f of s.faces) {
          const end = Math.min(f.end, obj.faces.length - 1); // Ü7 fuzz: faceIndexEnd="2147483647" milyarlarca tur
          for (let x = f.begin; x <= end; x++) {
            if (f.group == null) { if (x < obj.faces.length) emit.add(x); continue; }
            if (!byGroup) { byGroup = new Map(); obj.faces.forEach((q, i) => byGroup.set(`${q.group}:${q.gi}`, i)); }
            const gi = byGroup.get(`${f.group}:${x}`);
            if (gi != null) emit.add(gi);
          }
        }
      }
      const M3 = mtl.get(node.geometryId) || {};
      obj.faces.forEach((f, fi) => {
        const pts = f.idx.map(S);
        const target = emit.has(fi) ? emissive : (() => { const c = hex(M3[f.mat] || DEFAULT_RGB); let a = parts.get(c); if (!a) parts.set(c, (a = [])); return a; })();
        for (let i = 1; i + 1 < pts.length; i++) pushTri(target, pts[0], pts[i], pts[i + 1]);
      });
      emitCount = emit.size;
    } else if (node.geometryId) warnings.push(t('Geometri "{geometryId}" yüklenemedi (parça "{partName}")', { geometryId: node.geometryId, partName: node.partName }));
    // yüzey ataması olmayan LEO'lar: şekil ışık yayan yüzey olarak
    if (!emitCount) {
      for (const L of node.leos) {
        const info = leoByName.get(L.partName);
        if (!info || info.outline.length < 3) continue;
        const off = info.normal.map((c) => c * 0.0005);
        const o = info.outline.map((p) => [p[0] + off[0], p[1] + off[1], p[2] + off[2]]);
        for (let i = 1; i + 1 < o.length; i++) pushTri(emissive, o[0], o[i], o[i + 1]);
      }
    }
    for (const J of node.joints) {
      const want = jointAngles[J.partName] || J.defaultRotation || {};
      const ang = { x: clampAxis(J.axes.x, num(want.x)), y: clampAxis(J.axes.y, num(want.y)), z: clampAxis(J.axes.z, num(want.z)) };
      joints.push({ partName: J.partName, axes: J.axes, angle: ang });
      const JM = mat4Mul(mat4Mul(M, localMatrix(J.pos, J.rot)), localMatrix({ x: 0, y: 0, z: 0 }, ang));
      for (const g of J.geometries) visit(g, JM, depth + 1);
    }
  };
  for (const r of structure.roots) visit(r, ident(), 0);
  const bbox = Number.isFinite(bmin[0]) ? { min: bmin, max: bmax } : null;
  return { parts: [...parts].map(([color, tris]) => ({ color, tris })), emissive, leos, bbox, triCount, joints, warnings };
}

/**
 * Işık yayan alan boyutu (m): ilk dikdörtgen LEO → {L: sizeX (C0 yönü), W: sizeY}; daire → çap × çap. Yoksa null.
 * Hesap çekirdeğindeki emitL / emitW (alan kaynak bölme) için.
 */
export function emitDimsOf(mesh) {
  const L = mesh?.leos?.find((x) => x.shape);
  if (!L) return null;
  if (L.shape.type === 'rect') return { L: L.shape.sizeX, W: L.shape.sizeY };
  return { L: L.shape.diameter, W: L.shape.diameter };
}

// ------------------------------------------------------------------ projede saklama (sıkıştırılmış, nicemlenmiş)

/** Saklanan ağdaki en çok üçgen; aşılırsa yalnız sınır kutusu + ışık yayan yüzeyler saklanır */
export const MAX_STORED_TRIS = 20000;
/** Saklanan ışık yayan üçgen sınırı; aşılırsa ışık yayan yüzeyler kendi sınır kutularıyla (12 üçgen) saklanır */
export const MAX_STORED_EMISSIVE_TRIS = 4000;

/** Üçgen dizisinin (düz xyz) sınır kutusu */
function trisBox(t) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i++) { const a = i % 3; if (t[i] < mn[a]) mn[a] = t[i]; if (t[i] > mx[a]) mx[a] = t[i]; }
  return { min: mn, max: mx };
}

const q16 = (arr, mn, mx) => {
  const out = new Uint16Array(arr.length);
  for (let i = 0; i < arr.length; i++) { const a = i % 3, d = mx[a] - mn[a]; out[i] = d > 0 ? Math.round(((arr[i] - mn[a]) / d) * 65535) : 0; }
  return out;
};
const dq16 = (u16, mn, mx) => { const out = new Float32Array(u16.length); for (let i = 0; i < u16.length; i++) { const a = i % 3; out[i] = mn[a] + (u16[i] / 65535) * (mx[a] - mn[a]); } return out; };
const pack = (u16) => bytesToBase64(deflateSync(new Uint8Array(u16.buffer, u16.byteOffset, u16.byteLength), { level: 9 }));
const unpack = (s) => { const b = inflateLimited(base64ToBytes(s), INFLATE_LIMITS.luminaire); return new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };

/** Kutu (12 üçgen) — çok büyük ağlar için yer tutucu */
export function boxTris(mn, mx) {
  const [a, b, c] = mn, [d, e, f] = mx;
  const P = [[a, b, c], [d, b, c], [d, e, c], [a, e, c], [a, b, f], [d, b, f], [d, e, f], [a, e, f]];
  const F = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const out = [];
  for (const [i, j, k] of F) out.push(...P[i], ...P[j], ...P[k]);
  return out;
}

/** buildMesh çıktısı → düz JSON kaydı {v:1, bbox, parts:[{c, p}], e, leos, triCount, simplified} */
export function packMesh(mesh) {
  if (!mesh?.bbox) throw new Error(t('L3D: geometri boş (üçgen yok)'));
  const { min, max } = mesh.bbox;
  const simplified = mesh.triCount > MAX_STORED_TRIS;
  const parts = simplified ? [{ color: '#c7ccd1', tris: boxTris(min, max) }] : mesh.parts;
  // ışık yayan yüzeyler de sınırlı: çok yoğunsa (ör. tüm yüzler atanmış ince ağ) yalnız kapsayan kutusu saklanır
  const emissiveTris = mesh.emissive.length / 9;
  const emissiveSimplified = emissiveTris > MAX_STORED_EMISSIVE_TRIS;
  let emissive = mesh.emissive;
  if (emissiveSimplified) { const eb = trisBox(mesh.emissive); emissive = boxTris(eb.min, eb.max); }
  return {
    v: 1, bbox: { min: [...min], max: [...max] }, simplified, triCount: mesh.triCount,
    ...(emissiveSimplified ? { emissiveSimplified: true, emissiveTriCount: emissiveTris } : {}),
    parts: parts.filter((p) => p.tris.length).map((p) => ({ c: p.color, p: pack(q16(p.tris, min, max)) })),
    e: emissive.length ? pack(q16(emissive, min, max)) : '',
    leos: mesh.leos.map((l) => ({ partName: l.partName, center: l.center.map((x) => +x.toFixed(6)), normal: l.normal.map((x) => +x.toFixed(6)), shape: l.shape })),
  };
}
/** packMesh kaydı → {parts: [{color, tris: Float32Array}], emissive: Float32Array, bbox, leos} (m) */
export function unpackMesh(rec) {
  if (!rec || rec.v !== 1 || !rec.bbox) throw new Error(t('L3D kaydı geçersiz'));
  const { min, max } = rec.bbox;
  return {
    bbox: rec.bbox, leos: rec.leos || [], simplified: !!rec.simplified,
    parts: (rec.parts || []).map((p) => ({ color: p.c, tris: dq16(unpack(p.p), min, max) })),
    emissive: rec.e ? dq16(unpack(rec.e), min, max) : new Float32Array(0),
  };
}
/** Saklanan kaydın yaklaşık boyu (karakter) */
export const packedChars = (rec) => (rec?.parts || []).reduce((s, p) => s + String(p.p || '').length, 0) + String(rec?.e || '').length;

/** .l3d baytları → {rec: packMesh kaydı, mesh, l3d, emit: {L, W}|null, warnings} */
export function l3dToRecord(bytes, o = {}) {
  const l3d = readL3d(bytes);
  const mesh = buildMesh(l3d, o);
  const rec = packMesh(mesh);
  const warnings = [...mesh.warnings];
  if (mesh.triCount > MAX_STORED_TRIS) warnings.push(t('Geometri {triCount} üçgen (> {MAX_STORED_TRIS}) — projede yalnız sınır kutusu ve ışık yayan yüzeyler saklandı', { triCount: mesh.triCount, MAX_STORED_TRIS }));
  if (rec.emissiveSimplified) warnings.push(t('Işık yayan yüzeyler {emissiveTriCount} üçgen (> {MAX_STORED_EMISSIVE_TRIS}) — projede yalnız kapsayan kutuları saklandı', { emissiveTriCount: rec.emissiveTriCount, MAX_STORED_EMISSIVE_TRIS }));
  return { rec, mesh, l3d, emit: emitDimsOf(mesh), warnings };
}

/**
 * Armatür çerçevesi (m, L3D) → çizim dünyası: p_dünya = pos + R·diag(1, s, 1)·p / toM.
 * @param {number[]} R illum.js poseMatrix (satır öncelikli 3×3), @param {{x,y,z}} posU çizim birimi, @param {number} toM çizim birimi → m
 * @returns {number[]} 4×4 satır öncelikli matris
 */
export function placementMatrix(R, posU, toM, s = 1) {
  const k = 1 / toM;
  return [
    R[0] * k, R[1] * s * k, R[2] * k, posU.x,
    R[3] * k, R[4] * s * k, R[5] * k, posU.y,
    R[6] * k, R[7] * s * k, R[8] * k, posU.z,
    0, 0, 0, 1,
  ];
}
