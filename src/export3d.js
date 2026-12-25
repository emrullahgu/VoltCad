// 3B dışa aktarma (saf, DOM'suz): glTF 2.0 (.gltf tek dosya / .glb), STL (ikili / ASCII), Wavefront OBJ (+ MTL), 3MF.
// Kaynak geometri, 3B görüntüleyicinin kullandığı collect3D (src/view3d.js): 3DFACE, kalınlıklı (thickness) 2B nesneler,
// EXTRUDE yüzleri, SOLID/TRACE, bloklar (MINSERT dahil) ve yükseklikteki 2B/3B eğriler.
//
// Biçim kaynakları (kod alınmadı, belgeye göre yazıldı):
//   glTF 2.0  — Khronos glTF 2.0 Specification (CC-BY 4.0): GLB başlığı/parçaları, accessor min/max, LINES (mode 1),
//               normal verilmezse istemci düz (flat) normal hesaplar, baseColorFactor doğrusal (linear) renk uzayındadır.
//   STL       — 3D Systems "StereoLithography Interface Specification" (1989): 80 bayt başlık + uint32 üçgen sayısı +
//               50 bayt/üçgen (normal, 3 köşe float32 LE, uint16 öznitelik); ASCII: solid/facet/outer loop/vertex.
//   OBJ / MTL — Wavefront Technologies "Object Files (.obj)" / "MTL material format": v, f, l, o, usemtl, mtllib, newmtl, Kd.
//   3MF       — 3MF Consortium "3MF Core Specification" 1.3 (BSD-2): OPC paketi ([Content_Types].xml, _rels/.rels,
//               3D/3dmodel.model), <basematerials>, <object type="model">, <mesh>, <build>.
// ZIP sıkıştırma: fflate (MIT, 101arrowz) — three.js ile birlikte gelen three/examples/jsm/libs/fflate.module.js.
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { collect3D } from './view3d.js';
import { cutNote3D, skipNote3D } from './model3d.js';
import { t, tn } from './i18n.js';
import { materialFor, toGltfMaterial } from './render/materials.js';

/** DXF $INSUNITS → metre (AutoCAD DXF Reference, HEADER $INSUNITS). 0 (birimsiz) → null */
export const INSUNITS_M = {
  1: 0.0254, 2: 0.3048, 3: 1609.344, 4: 0.001, 5: 0.01, 6: 1, 7: 1000, 8: 2.54e-8, 9: 2.54e-5, 10: 0.9144,
  11: 1e-10, 12: 1e-9, 13: 1e-6, 14: 0.1, 15: 10, 16: 100, 17: 1e9, 18: 1.495978707e11, 19: 9.4607304725808e15,
  20: 3.0856775814913673e16, 21: 1200 / 3937,
};
/** Çizim biriminin metre karşılığı; tanımsız/birimsiz çizimde (uygulamanın geri kalanı gibi) mm kabul edilir */
export function unitMeters(units) { return INSUNITS_M[units] ?? 0.001; }

/** Çıktı birimleri: metre karşılığı ve 3MF birim adı */
export const OUT_UNITS = {
  mm: { m: 0.001, label: 'mm', mf: 'millimeter' },
  cm: { m: 0.01, label: 'cm', mf: 'centimeter' },
  m: { m: 1, label: 'm', mf: 'meter' },
  in: { m: 0.0254, label: t('inç'), mf: 'inch' },
  ft: { m: 0.3048, label: 'ft', mf: 'foot' },
};

/** Desteklenen biçimler. unit: varsayılan çıktı birimi; fixedUnit: değiştirilemez (glTF: metre) */
export const FORMATS = {
  glb: { label: 'glTF ikili (.glb)', ext: 'glb', mime: 'model/gltf-binary', unit: 'm', fixedUnit: true, lines: true },
  gltf: { label: t('glTF (.gltf, gömülü tek dosya)'), ext: 'gltf', mime: 'model/gltf+json', unit: 'm', fixedUnit: true, lines: true },
  stl: { label: 'STL ikili (.stl)', ext: 'stl', mime: 'model/stl', unit: 'mm', lines: false },
  stla: { label: 'STL ASCII (.stl)', ext: 'stl', mime: 'model/stl', unit: 'mm', lines: false },
  obj: { label: 'Wavefront OBJ + MTL (.obj)', ext: 'obj', mime: 'model/obj', unit: 'mm', lines: true },
  '3mf': { label: t('3MF — 3B baskı (.3mf)'), ext: '3mf', mime: 'model/3mf', unit: 'mm', lines: false },
};

const SEP = '\u0001';
const normHex = (c) => {
  let s = String(c ?? '').trim();
  if (s.includes(SEP)) s = s.split(SEP)[1]; // ByBlock: üst blok anahtarı (katman␁renk) devralınmış olabilir
  if (/^#[0-9a-f]{3}$/i.test(s)) s = '#' + [...s.slice(1)].map((ch) => ch + ch).join('');
  return /^#[0-9a-f]{6}$/i.test(s) ? s.toLowerCase() : '#ffffff';
};

/**
 * Model geometrisini katman + renk gruplarına toplar.
 * @param doc CadDocument (Model)
 * @param opts.ids  yalnız bu nesneler (seçim); null/undefined: tümü (kapalı/donuk katmanlar zaten atlanır)
 * @returns {groups: [{layer, color, faces: number[], lines: number[]}], stats}
 */
export function gather3D(doc, { ids = null, materials = null } = {}) {
  let src = doc;
  if (ids) {
    const want = new Set(ids);
    src = Object.create(doc, { order: { value: doc.order.filter((id) => want.has(id)), enumerable: true } });
  }
  const assigned = new Map();
  const colorOf = (p) => {
    const layer = p.layer ?? '0';
    const col = p.color || doc.layers.get(p.cl ?? layer)?.color;
    const key = layer + SEP + normHex(col);
    if (!materials || !p.e) return key;
    const r = materialFor(p.e, materials, { block: p.block, insertUid: p.insertUid, insertLayer: layer });
    if (r.source === 'fallback') return key;
    assigned.set(r.id, r.material);
    return key + SEP + r.id;
  };
  const data = collect3D(src, colorOf, { infinite: false }); // yapı çizgileri 3B dosyaya yazılmaz
  const byKey = new Map();
  const grp = (key) => {
    let g = byKey.get(key);
    if (!g) {
      const [layer, color, id] = key.split(SEP);
      g = { layer, color: normHex(color), faces: [], lines: [] };
      if (assigned.has(id)) g.material = assigned.get(id);
      byKey.set(key, g);
    }
    return g;
  };
  for (const [k, arr] of data.faces) { const g = grp(k); for (let i = 0; i < arr.length; i++) g.faces.push(arr[i]); }
  for (const [k, arr] of data.lines) { const g = grp(k); for (let i = 0; i < arr.length; i++) g.lines.push(arr[i]); }
  return { groups: [...byKey.values()], stats: data.stats };
}

/** Grupların sınır kutusu (çizim birimi) [minx,miny,minz,maxx,maxy,maxz]; boşsa null */
export function groupsBox(groups, { lines = true } = {}) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  const add = (arr) => { for (let i = 0; i + 2 < arr.length; i += 3) for (let k = 0; k < 3; k++) { const v = arr[i + k]; if (v < b[k]) b[k] = v; if (v > b[k + 3]) b[k + 3] = v; } };
  for (const g of groups) { add(g.faces); if (lines) add(g.lines); }
  return b[0] <= b[3] ? b : null;
}

/**
 * Gruplardan indeksli ağlar üretir: birim ölçeği, orijin kaydırma, eksen dönüşümü, köşe kaynaştırma, bozuk üçgen ayıklama.
 * Dönüşüm: p' = (p − origin) · scale; yUp ise (x, y, z) → (x, z, −y) (glTF/OBJ Y-yukarı kuralı).
 * @returns {meshes: [{layer, color, pos: Float64Array, tris: Uint32Array, segs: Uint32Array}], tris, segs, dropped}
 */
export function buildMeshes(groups, { scale = 1, origin = [0, 0, 0], yUp = false, lines = true, tol = 1e-6 } = {}) {
  const meshes = [];
  let nT = 0, nS = 0, dropped = 0;
  const inv = 1 / tol;
  for (const g of groups) {
    const pos = [], map = new Map();
    const vid = (arr, i) => {
      let x = (arr[i] - origin[0]) * scale, y = (arr[i + 1] - origin[1]) * scale, z = (arr[i + 2] - origin[2]) * scale;
      if (yUp) { const t = y; y = z; z = -t; }
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return -1;
      const key = `${Math.round(x * inv)},${Math.round(y * inv)},${Math.round(z * inv)}`;
      let k = map.get(key);
      if (k === undefined) { k = pos.length / 3; pos.push(x, y, z); map.set(key, k); }
      return k;
    };
    const tris = [];
    for (let i = 0; i + 8 < g.faces.length; i += 9) {
      const a = vid(g.faces, i), b = vid(g.faces, i + 3), c = vid(g.faces, i + 6);
      if (a < 0 || b < 0 || c < 0 || a === b || b === c || a === c || flat(pos, a, b, c)) { dropped++; continue; }
      tris.push(a, b, c);
    }
    const segs = [];
    if (lines) {
      const seen = new Set();
      for (let i = 0; i + 5 < g.lines.length; i += 6) {
        const a = vid(g.lines, i), b = vid(g.lines, i + 3);
        if (a < 0 || b < 0 || a === b) continue;
        const key = a < b ? a * 4294967296 + b : b * 4294967296 + a;
        if (seen.has(key)) continue;
        seen.add(key); segs.push(a, b);
      }
    }
    if (!tris.length && !segs.length) continue;
    // kullanılmayan köşeleri (yalnız bozuk üçgenlerde geçen) at, indeksleri sıkıştır
    const used = new Int32Array(pos.length / 3).fill(-1);
    const out = [];
    const re = (k) => { if (used[k] < 0) { used[k] = out.length / 3; out.push(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]); } return used[k]; };
    const t2 = new Uint32Array(tris.length), s2 = new Uint32Array(segs.length);
    for (let i = 0; i < tris.length; i++) t2[i] = re(tris[i]);
    for (let i = 0; i < segs.length; i++) s2[i] = re(segs[i]);
    meshes.push({ layer: g.layer, color: g.color, ...(g.material && { material: g.material }), pos: Float64Array.from(out), tris: t2, segs: s2 });
    nT += t2.length / 3; nS += s2.length / 2;
  }
  return { meshes, tris: nT, segs: nS, dropped };
}

/** Sıfır alanlı (doğrusal) üçgen: yükseklik ≤ 1e-9 × en uzun kenar */
function flat(p, a, b, c) {
  const ax = p[a * 3], ay = p[a * 3 + 1], az = p[a * 3 + 2];
  const ux = p[b * 3] - ax, uy = p[b * 3 + 1] - ay, uz = p[b * 3 + 2] - az;
  const vx = p[c * 3] - ax, vy = p[c * 3 + 1] - ay, vz = p[c * 3 + 2] - az;
  const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
  const cr2 = cx * cx + cy * cy + cz * cz;
  const wx = vx - ux, wy = vy - uy, wz = vz - uz;
  const L2 = Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz, wx * wx + wy * wy + wz * wz);
  // |u×v| = 2·alan = taban·yükseklik ≤ L·(1e-9·L)
  return !(cr2 > 1e-18 * L2 * L2);
}

/** Birim normal (bozuksa 0,0,0) */
function normalOf(p, a, b, c) {
  const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2];
  const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz);
  return l > 0 ? [nx / l, ny / l, nz / l] : [0, 0, 0];
}

/** Metin biçimleri için sayı: 6 ondalık, üstel gösterim ve −0 yok */
export function num6(v) {
  const r = Math.round(v * 1e6) / 1e6;
  if (r === 0) return '0';
  if (Math.abs(r) >= 1e21) return r.toFixed(0);
  return String(+r.toFixed(6));
}
const xmlEsc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const rgb01 = (hex) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255); };
const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
/** OBJ/MTL adları: boşluksuz */
const objName = (s) => String(s || '0').replace(/\s+/g, '_').replace(/[\u0000-\u001f]/g, '') || '_';

// ------------------------------------------------------------------ STL
/** İkili STL (Uint8Array). Başlık "solid" ile BAŞLAMAZ (ASCII sanılmasın). */
export function toStlBinary(meshes, { header = 'VoltCAD STL' } = {}) {
  let n = 0;
  for (const m of meshes) n += m.tris.length / 3;
  const buf = new ArrayBuffer(84 + 50 * n), dv = new DataView(buf), u8 = new Uint8Array(buf);
  let h = String(header).replace(/[^\x20-\x7e]/g, '_');
  if (/^solid/i.test(h)) h = 'VoltCAD ' + h;
  for (let i = 0; i < Math.min(80, h.length); i++) u8[i] = h.charCodeAt(i);
  dv.setUint32(80, n, true);
  let o = 84;
  for (const m of meshes) {
    const p = m.pos, t = m.tris;
    for (let i = 0; i < t.length; i += 3) {
      const nrm = normalOf(p, t[i], t[i + 1], t[i + 2]);
      for (let k = 0; k < 3; k++) { dv.setFloat32(o, nrm[k], true); o += 4; }
      for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) { dv.setFloat32(o, p[t[i + j] * 3 + k], true); o += 4; }
      dv.setUint16(o, 0, true); o += 2;
    }
  }
  return u8;
}

/** ASCII STL (metin) */
export function toStlAscii(meshes, { name = 'VoltCAD' } = {}) {
  const nm = objName(name);
  const e = (v) => (Math.abs(v) < 1e-300 ? 0 : v).toExponential(6);
  const out = [`solid ${nm}`];
  for (const m of meshes) {
    const p = m.pos, t = m.tris;
    for (let i = 0; i < t.length; i += 3) {
      const n = normalOf(p, t[i], t[i + 1], t[i + 2]);
      out.push(`  facet normal ${e(n[0])} ${e(n[1])} ${e(n[2])}`, '    outer loop');
      for (let j = 0; j < 3; j++) { const k = t[i + j] * 3; out.push(`      vertex ${e(p[k])} ${e(p[k + 1])} ${e(p[k + 2])}`); }
      out.push('    endloop', '  endfacet');
    }
  }
  out.push(`endsolid ${nm}`, '');
  return out.join('\n');
}

// ------------------------------------------------------------------ OBJ
/** Wavefront OBJ + MTL. Katman → "o", renk → "usemtl"; serbest çizgiler "l". */
export function toObj(meshes, { mtlFile = 'model.mtl', comment = '' } = {}) {
  const mats = new Map();
  const matOf = (hex) => { let n = mats.get(hex); if (!n) mats.set(hex, (n = 'renk_' + hex.slice(1))); return n; };
  const out = ['# VoltCAD — Wavefront OBJ', ...(comment ? String(comment).split('\n').map((l) => '# ' + l) : []), `mtllib ${objName(mtlFile)}`];
  let base = 1;
  for (const [layer, list] of byLayer(meshes)) {
    out.push(`o ${objName(layer)}`);
    for (const m of list) {
      const p = m.pos;
      for (let i = 0; i < p.length; i += 3) out.push(`v ${num6(p[i])} ${num6(p[i + 1])} ${num6(p[i + 2])}`);
      out.push(`g ${objName(layer)}`, `usemtl ${matOf(m.color)}`);
      for (let i = 0; i < m.tris.length; i += 3) out.push(`f ${m.tris[i] + base} ${m.tris[i + 1] + base} ${m.tris[i + 2] + base}`);
      for (let i = 0; i < m.segs.length; i += 2) out.push(`l ${m.segs[i] + base} ${m.segs[i + 1] + base}`);
      base += p.length / 3;
    }
  }
  out.push('');
  const mtl = ['# VoltCAD — MTL'];
  for (const [hex, name] of mats) {
    const [r, g, b] = rgb01(hex);
    mtl.push('', `newmtl ${name}`, 'Ka 0 0 0', `Kd ${num6(r)} ${num6(g)} ${num6(b)}`, 'Ks 0 0 0', 'd 1', 'illum 1');
  }
  mtl.push('');
  return { obj: out.join('\n'), mtl: mtl.join('\n') };
}

function byLayer(meshes) {
  const m = new Map();
  for (const x of meshes) { let l = m.get(x.layer); if (!l) m.set(x.layer, (l = [])); l.push(x); }
  return m;
}

// ------------------------------------------------------------------ 3MF
/** 3MF paketi (ZIP, Uint8Array). Katman → nesne (object), renk → basematerials. Yalnız üçgenler. */
export function to3mf(meshes, { unit = 'millimeter', title = 'VoltCAD', date = null } = {}) {
  const colors = [], cidx = new Map();
  const ci = (hex) => { let k = cidx.get(hex); if (k === undefined) { k = colors.length; colors.push(hex); cidx.set(hex, k); } return k; };
  const objs = [];
  let id = 2;
  for (const [layer, list] of byLayer(meshes)) {
    const parts = list.filter((m) => m.tris.length);
    if (!parts.length) continue;
    const v = [], t = [];
    let base = 0;
    for (const m of parts) {
      const p = m.pos, k = ci(m.color);
      for (let i = 0; i < p.length; i += 3) v.push(`<vertex x="${num6(p[i])}" y="${num6(p[i + 1])}" z="${num6(p[i + 2])}"/>`);
      for (let i = 0; i < m.tris.length; i += 3) t.push(`<triangle v1="${m.tris[i] + base}" v2="${m.tris[i + 1] + base}" v3="${m.tris[i + 2] + base}" pid="1" p1="${k}"/>`);
      base += p.length / 3;
    }
    objs.push({ id: id++, layer, pindex: ci(parts[0].color), v, t });
  }
  const meta = [`<metadata name="Title">${xmlEsc(title)}</metadata>`, '<metadata name="Application">VoltCAD</metadata>'];
  if (date) meta.push(`<metadata name="CreationDate">${xmlEsc(date)}</metadata>`);
  const model = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<model unit="${unit}" xml:lang="tr-TR" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">`,
    ...meta,
    '<resources>',
    `<basematerials id="1">${colors.map((c) => `<base name="${c.toUpperCase()}" displaycolor="${c.toUpperCase()}FF"/>`).join('')}</basematerials>`,
    ...objs.map((o) => `<object id="${o.id}" type="model" name="${xmlEsc(o.layer)}" pid="1" pindex="${o.pindex}"><mesh><vertices>\n${o.v.join('\n')}\n</vertices><triangles>\n${o.t.join('\n')}\n</triangles></mesh></object>`),
    '</resources>',
    `<build>${objs.map((o) => `<item objectid="${o.id}"/>`).join('')}</build>`,
    '</model>', '',
  ].join('\n');
  const types = '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>\n';
  const rels = '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>\n';
  return zipSync({
    '[Content_Types].xml': strToU8(types),
    '_rels/.rels': strToU8(rels),
    '3D/3dmodel.model': strToU8(model),
  }, { level: 6 });
}

// ------------------------------------------------------------------ glTF 2.0
/** Uint8Array → base64 (tarayıcı ve Node'da aynı) */
export function base64(u8) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const out = [];
  let i = 0;
  for (; i + 2 < u8.length; i += 3) { const n = (u8[i] << 16) | (u8[i + 1] << 8) | u8[i + 2]; out.push(A[n >> 18] + A[(n >> 12) & 63] + A[(n >> 6) & 63] + A[n & 63]); }
  if (i < u8.length) {
    const n = (u8[i] << 16) | ((i + 1 < u8.length ? u8[i + 1] : 0) << 8);
    out.push(A[n >> 18] + A[(n >> 12) & 63] + (i + 1 < u8.length ? A[(n >> 6) & 63] : '=') + '=');
  }
  return out.join('');
}

/**
 * glTF 2.0. Sahne: kök düğüm (translation = orijin) → katman başına düğüm → renk başına primitive (üçgen: mode 4, çizgi: mode 1).
 * Normaller yazılmaz (istemci düz gölgeleme hesaplar); malzemeler çift yüzlü (CAD yüz yönü tutarsız olabilir).
 * @returns binary ? Uint8Array (GLB) : string (JSON, tampon data: URI olarak gömülü)
 */
export function toGltf(meshes, { binary = true, name = 'VoltCAD', translation = null, extras = null } = {}) {
  const chunks = [];
  let byteLen = 0;
  const bufferViews = [], accessors = [];
  const view = (u8, target) => {
    const pad = (4 - (byteLen % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); byteLen += pad; }
    bufferViews.push({ buffer: 0, byteOffset: byteLen, byteLength: u8.byteLength, target });
    chunks.push(u8); byteLen += u8.byteLength;
    return bufferViews.length - 1;
  };
  const materials = [], matIdx = new Map(), extensions = new Set();
  const surface = (m) => {
    if (!m.material) return mat(m.color);
    const key = m.material;
    if (!matIdx.has(key)) {
      const { material, extensionsUsed } = toGltfMaterial(key);
      for (const ext of extensionsUsed) extensions.add(ext);
      matIdx.set(key, materials.push({ ...material, doubleSided: true }) - 1);
    }
    return matIdx.get(key);
  };
  const mat = (hex) => {
    let k = matIdx.get(hex);
    if (k === undefined) {
      const [r, g, b] = rgb01(hex).map(srgbToLinear);
      k = materials.length; matIdx.set(hex, k);
      materials.push({ name: 'renk_' + hex.slice(1), pbrMetallicRoughness: { baseColorFactor: [r, g, b, 1], metallicFactor: 0, roughnessFactor: 0.9 }, doubleSided: true });
    }
    return k;
  };
  const gmeshes = [], nodes = [{ name, children: [] }];
  if (translation && translation.some((v) => v !== 0)) nodes[0].translation = translation.slice(0, 3);
  for (const [layer, list] of byLayer(meshes)) {
    const prims = [];
    for (const m of list) {
      const f32 = Float32Array.from(m.pos);
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < f32.length; i += 3) for (let k = 0; k < 3; k++) { const v = f32[i + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; }
      const nv = f32.length / 3;
      const posAcc = accessors.push({ bufferView: view(new Uint8Array(f32.buffer), 34962), componentType: 5126, count: nv, type: 'VEC3', min: mn, max: mx }) - 1;
      const idx = (arr) => {
        const small = nv <= 65535;
        const data = small ? Uint16Array.from(arr) : Uint32Array.from(arr);
        return accessors.push({ bufferView: view(new Uint8Array(data.buffer), 34963), componentType: small ? 5123 : 5125, count: arr.length, type: 'SCALAR' }) - 1;
      };
      if (m.tris.length) prims.push({ attributes: { POSITION: posAcc }, indices: idx(m.tris), material: surface(m), mode: 4 });
      if (m.segs.length) prims.push({ attributes: { POSITION: posAcc }, indices: idx(m.segs), material: mat(m.color), mode: 1 });
    }
    if (!prims.length) continue;
    gmeshes.push({ name: layer, primitives: prims });
    nodes.push({ name: layer, mesh: gmeshes.length - 1 });
    nodes[0].children.push(nodes.length - 1);
  }
  if (!nodes[0].children.length) delete nodes[0].children;
  const bin = new Uint8Array(byteLen + ((4 - (byteLen % 4)) % 4));
  { let o = 0; for (const c of chunks) { bin.set(c, o); o += c.byteLength; } }
  const json = {
    asset: { version: '2.0', generator: 'VoltCAD 3DEXPORT', ...(extras ? { extras } : {}) },
    scene: 0, scenes: [{ name, nodes: [0] }], nodes,
    ...(gmeshes.length ? { meshes: gmeshes } : {}),
    ...(materials.length ? { materials } : {}),
    ...(extensions.size ? { extensionsUsed: [...extensions] } : {}),
    ...(accessors.length ? { accessors, bufferViews, buffers: [{ byteLength: bin.byteLength }] } : {}),
  };
  if (!binary) {
    if (accessors.length) json.buffers[0].uri = 'data:application/octet-stream;base64,' + base64(bin);
    return JSON.stringify(json);
  }
  // GLB: 12 bayt başlık + JSON parçası (boşlukla 4'e tamamlanır) + BIN parçası (sıfırla 4'e tamamlanır)
  const jb = strToU8(JSON.stringify(json));
  const jpad = (4 - (jb.length % 4)) % 4;
  const jlen = jb.length + jpad;
  const total = 12 + 8 + jlen + (accessors.length ? 8 + bin.byteLength : 0);
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jlen, true); dv.setUint32(16, 0x4e4f534a, true);
  out.set(jb, 20); out.fill(0x20, 20 + jb.length, 20 + jlen);
  if (accessors.length) {
    const o = 20 + jlen;
    dv.setUint32(o, bin.byteLength, true); dv.setUint32(o + 4, 0x004e4942, true);
    out.set(bin, o + 8);
  }
  return out;
}

// ------------------------------------------------------------------ üst düzey
/**
 * Çizimi seçilen biçime aktarır.
 * @param doc CadDocument (Model)
 * @param format FORMATS anahtarı: glb | gltf | stl | stla | obj | 3mf
 * @param opts {ids: seçim (yalnız bunlar), lines: serbest çizgiler (glTF/OBJ), origin: 'wcs' | 'center',
 *              unit: OUT_UNITS anahtarı (glTF'de yok sayılır: daima m), yUp: OBJ'de Y-yukarı (varsayılan true), name: dosya adı kökü}
 * @returns {files: [{name, data, mime}], stats, warnings} ya da {error, stats, warnings}
 */
export function export3D(doc, format, opts = {}) {
  const F = FORMATS[format];
  if (!F) return { error: t('Bilinmeyen biçim: {format}', { format }), warnings: [], stats: {} };
  const name = String(opts.name || 'cizim').replace(/[\\/:*?"<>|]+/g, '_') || 'cizim';
  const unitKey = F.fixedUnit ? F.unit : (OUT_UNITS[opts.unit] ? opts.unit : F.unit);
  const U = OUT_UNITS[unitKey];
  const warnings = [];
  if (!INSUNITS_M[doc.units]) warnings.push(t('Çizim birimi (INSUNITS) tanımsız — milimetre kabul edildi'));
  const scale = unitMeters(doc.units) / U.m;
  const withLines = F.lines && opts.lines !== false;
  const gl = format === 'glb' || format === 'gltf';
  const { groups, stats: cs } = gather3D(doc, { ids: opts.ids || null, materials: gl ? opts.materials : null });
  const boxAll = groupsBox(groups, { lines: true });
  const box = withLines ? boxAll : groupsBox(groups, { lines: false });
  const stats = { tris: 0, segs: 0, layers: 0, colors: 0, dropped: 0, solids: cs.solids || 0, unit: U.label, scale, box: null };
  if (cs.solids) warnings.push(t('{n} 3DSOLID/REGION/BODY atlandı (ACIS verisi okunamıyor)', { n: cs.solids }));
  if (cs.acisUnsupported) warnings.push(tn('{n} ACIS yüzü çözülemedi (spline / NURBS): dosyada bu yüzlerin yeri açık kalır (ACISRAPOR)', cs.acisUnsupported));
  if (cs.badSolids) warnings.push(skipNote3D({ badSolids: cs.badSolids }));
  if (cs.truncated) warnings.push(cutNote3D(cs)); // Ü7
  const noFaces = () => ({ error: opts.ids ? t('{fmt} yalnız yüz (üçgen) taşır; seçimde yüz yok (3DFACE, kalınlık veya EXTRUDE gerekir)', { fmt: F.label }) : t('{fmt} yalnız yüz (üçgen) taşır; çizimde yüz yok (3DFACE, kalınlık veya EXTRUDE gerekir)', { fmt: F.label }), stats, warnings });
  if (!boxAll || (!box && F.lines)) return { error: opts.ids ? t('Seçimde dışa aktarılabilir 3B geometri yok') : t('Dışa aktarılabilir 3B geometri yok'), stats, warnings };
  if (!box) return noFaces();
  const yUp = format === 'glb' || format === 'gltf' ? true : format === 'obj' ? opts.yUp !== false : false;
  // orijin: 'center' → XY sınır kutusu ortası ve en alt Z (model tablaya oturur); 'wcs' → çizim orijini
  const center = [(box[0] + box[3]) / 2, (box[1] + box[4]) / 2, box[2]];
  const useCenter = opts.origin === 'center';
  // glTF: WCS konumu korunurken köşeler float32 hassasiyeti için merkeze göre yazılır, kayma kök düğümde (float64) tutulur
  const origin = useCenter || gl ? center : [0, 0, 0];
  const built = buildMeshes(groups, { scale, origin, yUp, lines: withLines, tol: 1e-6 });
  stats.tris = built.tris; stats.segs = built.segs; stats.dropped = built.dropped;
  stats.layers = new Set(built.meshes.map((m) => m.layer)).size;
  stats.colors = new Set(built.meshes.map((m) => m.color)).size;
  const o = useCenter ? center : [0, 0, 0];
  stats.box = [box[0] - o[0], box[1] - o[1], box[2] - o[2], box[3] - o[0], box[4] - o[1], box[5] - o[2]].map((v) => v * scale);
  if (built.dropped) warnings.push(t('{n} bozuk (sıfır alanlı) üçgen atlandı', { n: built.dropped }));
  if (!F.lines && !built.tris) return noFaces();
  if (!built.tris && !built.segs) return { error: t('Dışa aktarılabilir 3B geometri yok'), stats, warnings };
  if (format === 'stl' && !useCenter && Math.max(...stats.box.map(Math.abs)) > 1e6) warnings.push(t('Koordinatlar çok büyük: STL float32 hassasiyeti düşer — "Orijin: model merkezi" önerilir'));
  const extras = { voltcad: { insunits: doc.units ?? 0, unit: U.label, upAxis: yUp ? 'Y' : 'Z' } };
  let files;
  switch (format) {
    case 'glb': case 'gltf': {
      if (built.meshes.some((m) => m.tris.length && Object.keys(m.material?.maps || {}).length)) {
        warnings.push(t('Malzeme dokuları aktarılmadı. Renk ve yüzey özellikleri yazıldı.'));
      }
      let tr = null;
      if (!useCenter) { const c = center.map((v) => v * scale); tr = [c[0], c[2], -c[1]]; } // Y-yukarı
      const data = toGltf(built.meshes, { binary: format === 'glb', name, translation: tr, extras });
      files = [{ name: `${name}.${F.ext}`, data, mime: F.mime }];
      break;
    }
    case 'stl': files = [{ name: `${name}.stl`, data: toStlBinary(built.meshes, { header: `VoltCAD STL ${U.label} Z-yukari` }), mime: F.mime }]; break;
    case 'stla': files = [{ name: `${name}.stl`, data: toStlAscii(built.meshes, { name }), mime: F.mime }]; break;
    case 'obj': {
      // mtllib satırı boşluk içeremez: .obj/.mtl dosya adları da aynı temizlenmiş adla yazılır ki başvuru tutsun
      const base = objName(name);
      const r = toObj(built.meshes, { mtlFile: `${base}.mtl`, comment: `birim: ${U.label}, yukari ekseni: ${yUp ? 'Y' : 'Z'}` });
      files = [{ name: `${base}.obj`, data: r.obj, mime: F.mime }];
      if (opts.mtl !== false) files.push({ name: `${base}.mtl`, data: r.mtl, mime: 'model/mtl' });
      break;
    }
    case '3mf': files = [{ name: `${name}.3mf`, data: to3mf(built.meshes, { unit: U.mf, title: name, date: opts.date || null }), mime: F.mime }]; break;
  }
  return { files, stats, warnings };
}
