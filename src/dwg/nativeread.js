// DWG okuma eki (Ü2.10b): ölçü, LEADER ve MLINE'ın bütün alanları LibreDWG belleğinden (dynapi) DXF grup çiftlerine çevrilir;
// libredwg-web dönüştürücüsünün hiç vermediği ARC_DIMENSION / LARGE_RADIAL_DIMENSION için ortak özellikler de okunur.
// dwg_free'den ÖNCE çağrılmalı. Saf modül: lib dışarıdan verilir. Kullanan: src/parsecore.js → src/dxf/nativerec.js
import { pdfUnderlayRec, pdfDefinitionRec } from './nativepdf.js'; // r6
const R2D = 180 / Math.PI;
const MAX_VERTS = 200000;
const n2 = (v) => { const x = Number(v); return Number.isFinite(x) ? (Number.isInteger(x) ? x.toFixed(1) : String(+x.toPrecision(15))) : '0.0'; };
const hexOf = (v) => { if (v == null) return null; try { const s = (typeof v === 'bigint' ? v : BigInt(Math.round(Number(v)))).toString(16).toUpperCase(); return s === '0' ? null : s; } catch { return null; } };

const TABLES = new Set(['BLOCK_RECORD', 'STYLE', 'LTYPE', 'LAYER', 'DIMSTYLE']);
const ACIS = [['DWG_TYPE_3DSOLID', '3DSOLID'], ['DWG_TYPE_REGION', 'REGION'], ['DWG_TYPE_BODY', 'BODY']];
/** libredwg-web'in hiç vermediği, ham DXF gövdesiyle taşınan türler */
const RAW = new Set(['pface', 'mesh', 'tol', 'light', 'pdf', ...ACIS.map((a) => a[1])]);
const MAX_ACIS = 64 * 1024 * 1024;

/** @returns {{ents: Object, syms: Object, ml: Array, scales: Array, canno: string|null}} */
export function readDwgNative(lib, ptr, T) {
  const out = { ents: {}, syms: {}, ds: {}, ml: [], scales: [], canno: null, objTypes: [], entTypes: [] };
  const N = lib.dwg_get_num_objects(ptr) || 0;
  const TYPES = new Map([[T.DWG_TYPE_DIMENSION_LINEAR, 'lin'], [T.DWG_TYPE_DIMENSION_ALIGNED, 'ali'], [T.DWG_TYPE_DIMENSION_ANG2LN, 'an2'], [T.DWG_TYPE_DIMENSION_ANG3PT, 'an3'],
    [T.DWG_TYPE_DIMENSION_RADIUS, 'rad'], [T.DWG_TYPE_DIMENSION_DIAMETER, 'dia'], [T.DWG_TYPE_DIMENSION_ORDINATE, 'ord'], [T.DWG_TYPE_ARC_DIMENSION, 'arc'],
    [T.DWG_TYPE_LARGE_RADIAL_DIMENSION, 'jog'], [T.DWG_TYPE_LEADER, 'leader'], [T.DWG_TYPE_MLINE, 'mline'], [T.DWG_TYPE_MLINESTYLE, 'mlstyle'], [T.DWG_TYPE_SCALE, 'scale'], [T.DWG_TYPE_DICTIONARYVAR, 'dvar'],
    [T.DWG_TYPE_POLYLINE_PFACE, 'pface'], [T.DWG_TYPE_POLYLINE_MESH, 'mesh'], [T.DWG_TYPE_VERTEX_PFACE, 'v'], [T.DWG_TYPE_VERTEX_PFACE_FACE, 'vf'], [T.DWG_TYPE_VERTEX_MESH, 'v'],
    [T.DWG_TYPE_TOLERANCE, 'tol'], [T.DWG_TYPE_LIGHT, 'light'], [T.DWG_TYPE_PDFUNDERLAY, 'pdf'], [T.DWG_TYPE_PDFDEFINITION, 'pdfdef'], ...ACIS.map(([a, b]) => [T[a], b]), [T.DWG_TYPE_BLOCK_HEADER, 'BLOCK_RECORD'], [T.DWG_TYPE_STYLE, 'STYLE'], [T.DWG_TYPE_LTYPE, 'LTYPE'], [T.DWG_TYPE_LAYER, 'LAYER'], [T.DWG_TYPE_DIMSTYLE, 'DIMSTYLE']]);
  TYPES.delete(undefined);
  const heads = new Map(); // blok kaydı tutamacı → nesne
  const verts = new Map(); // ağ POLYLINE tutamacı → alt kayıtlar (dosya sırasıyla)
  for (let i = 0; i < N; i++) {
    let o = 0, k = null;
    try { o = lib.dwg_get_object(ptr, i); k = o ? TYPES.get(lib.dwg_object_get_fixedtype(o)) : null; } catch { k = null; }
    try { if (o) (lib.dwg_object_get_supertype(o) === 1 ? out.objTypes : out.entTypes).push([hexOf(lib.dwg_object_get_handle_object(o).value), String(lib.dwg_object_get_dxfname(o) || '')]); } catch { /* sayılamadı */ } // kayıp raporu: OBJECTS ve varlık türleri
    if (!k) continue;
    try {
      const h = hexOf(lib.dwg_object_get_handle_object(o).value);
      if (!h) continue;
      const isObj = /^(mlstyle|scale|dvar|pdfdef)$/.test(k) || TABLES.has(k);
      const tio = isObj ? lib.dwg_object_to_object_tio(o) : lib.dwg_object_to_entity_tio(o);
      if (!tio) continue;
      const g = (f) => { try { return lib.dwg_dynapi_entity_data(tio, f); } catch { return undefined; } };
      const ref = (f) => { const r = g(f); try { return r ? hexOf(lib.dwg_ref_get_absref(r)) : null; } catch { return null; } };
      if (TABLES.has(k)) { const nm = g('name'); if (typeof nm === 'string' && nm) { out.syms[h] = [k, nm]; if (k === 'BLOCK_RECORD') heads.set(h, o); if (k === 'DIMSTYLE') out.ds[nm.trim().toUpperCase()] = dimStyleVars(g, ref); } continue; }
      if (k === 'dvar') { const v = g('strvalue'); if (typeof v === 'string' && v) (out.dvars ||= {})[h] = v; continue; }
      if (k === 'pdfdef') { (out.pdf ||= []).push(pdfDefinitionRec(h, g)); continue; } // r6
      if (k === 'scale') { const nm = g('name'); if (nm) { out.scales.push({ h, name: String(nm), paper: Number(g('paper_units')), drawing: Number(g('drawing_units')), unit: g('is_unit_scale') ? 1 : 0 }); out.syms[h] = ['SCALE', String(nm)]; } continue; }
      if (k === 'mlstyle') { const s = mlStyle(lib, g); if (s) { out.ml.push(s); out.syms[h] = ['MLINESTYLE', s.name]; } continue; }
      const c = commonOf(lib, lib.dwg_object_to_entity(o));
      if (k === 'v' || k === 'vf') { // köşe / yüz kaydı: sahibi ağ POLYLINE'ıdır (düz çoklu çizginin köşeleri başka türdedir)
        const v = k === 'v' ? vertexRec(g, h) : faceRec(lib, g, h, tio);
        if (v && c.own) { const a = verts.get(c.own); if (a) a.push(v); else verts.set(c.own, [v]); }
        continue;
      }
      if (RAW.has(k)) {
        const x = k === 'pdf' ? pdfUnderlayRec(lib, g, ref) : rawRec(lib, g, k, tio);
        if (!x) continue;
        let m = null; try { m = Number(lib.dwg_dynapi_common_data(tio, 'entmode')); } catch { /* yok */ }
        out.ents[h] = { ...x, own: c.own, mode: m, common: c };
        continue;
      }
      const rec = k === 'leader' ? leaderRec(lib, g, ref, tio) : k === 'mline' ? mlineRec(lib, g, ref) : dimRec(lib, g, k, tio);
      if (!rec) continue;
      let mode = null; try { mode = Number(lib.dwg_dynapi_common_data(tio, 'entmode')); } catch { /* yok */ }
      out.ents[h] = { t: rec[0][1], rec, own: c.own, mode, common: k === 'arc' || k === 'jog' ? c : null };
    } catch { /* tek nesne okunamadı: dönüştürücünün verdiği kadarıyla kalır */ }
  }
  for (const [h, x] of Object.entries(out.ents)) if (x.mesh) { // köşesi okunamayan ağ eklenmez (boş POLYLINE yazılmaz)
    const v = verts.get(h);
    if (!v || v.length < x.mesh) { delete out.ents[h]; continue; }
    x.sub = [...v, [[0, 'SEQEND'], [100, 'AcDbEntity']]]; delete x.mesh;
  }
  out.order = ownerOrder(lib, out, heads, N);
  for (const x of Object.values(out.ents)) if (x.common) { // tablo adları bütün nesneler gezildikten sonra çözülür
    const c = x.common;
    c.layer = out.syms[c.layerH]?.[1] || '0'; c.lineType = out.syms[c.ltH]?.[1] || '';
    delete c.layerH; delete c.ltH; delete c.own;
  }
  return out;
}

/** Dönüştürücünün vermediği nesne içeren kapsayıcıların varlık sırası: {blok kaydı tutamacı → [tutamaç]} (model uzayı ayrıca ''); addDwgNative nesneyi dosyadaki yerine koyar */
function ownerOrder(lib, out, heads, N) {
  const ms = Object.keys(out.syms).find((h) => out.syms[h][0] === 'BLOCK_RECORD' && /^\*model_space$/i.test(out.syms[h][1])), res = {};
  for (const x of Object.values(out.ents)) {
    const h = !x.common ? null : x.mode === 2 ? ms : x.own;
    if (!h || res[h] || !heads.has(h)) continue;
    const l = [];
    try {
      const b = heads.get(h);
      for (let o = lib.get_first_owned_entity(b); o && l.length <= N; o = lib.get_next_owned_entity(b, o)) { const q = hexOf(lib.dwg_object_get_handle_object(o).value); if (q) l.push(q); }
    } catch { /* sıra okunamadı: okunan kadarı geçerli, kalanı sonda */ }
    res[h] = l;
  }
  if (res[ms]) res[''] = res[ms];
  return res;
}

// DIMSTYLE değişkenleri → DXF grup kodları (AutoCAD DXF başvurusu, DIMSTYLE bölümü)
const DIM_REAL = { DIMSCALE: 40, DIMASZ: 41, DIMEXO: 42, DIMDLI: 43, DIMEXE: 44, DIMRND: 45, DIMDLE: 46, DIMTP: 47, DIMTM: 48, DIMTXT: 140, DIMCEN: 141, DIMTSZ: 142, DIMALTF: 143, DIMLFAC: 144, DIMTVP: 145, DIMTFAC: 146, DIMGAP: 147, DIMALTRND: 148 };
const DIM_INT = { DIMTOL: 71, DIMLIM: 72, DIMTIH: 73, DIMTOH: 74, DIMSE1: 75, DIMSE2: 76, DIMTAD: 77, DIMZIN: 78, DIMAZIN: 79, DIMALT: 170, DIMALTD: 171, DIMTOFL: 172, DIMSAH: 173, DIMTIX: 174, DIMSOXD: 175, DIMADEC: 179, DIMDEC: 271, DIMTDEC: 272, DIMALTU: 273, DIMALTTD: 274, DIMAUNIT: 275, DIMFRAC: 276, DIMLUNIT: 277, DIMDSEP: 278, DIMTMOVE: 279, DIMJUST: 280, DIMSD1: 281, DIMSD2: 282, DIMTOLJ: 283, DIMTZIN: 284, DIMALTZ: 285, DIMALTTZ: 286, DIMUPT: 288, DIMATFIT: 289 };
const DIM_COL = { DIMCLRD: 176, DIMCLRE: 177, DIMCLRT: 178 };
const DIM_REF = { DIMTXSTY: 340, DIMLDRBLK: 341, DIMBLK: 342, DIMBLK1: 343, DIMBLK2: 344 };
function dimStyleVars(g, ref) {
  const o = [[70, '0']];
  for (const [k, c] of [['DIMPOST', 3], ['DIMAPOST', 4]]) { const v = g(k); if (typeof v === 'string') o.push([c, v]); }
  for (const [k, c] of Object.entries(DIM_REAL)) { const v = Number(g(k)); if (g(k) != null && Number.isFinite(v)) o.push([c, n2(v)]); }
  for (const [k, c] of Object.entries(DIM_INT)) { const v = Number(g(k)); if (g(k) != null && Number.isFinite(v)) o.push([c, String(Math.round(v))]); }
  for (const [k, c] of Object.entries(DIM_COL)) { const v = g(k); if (v && typeof v === 'object') o.push([c, String(aciOf(v))]); }
  for (const [k, c] of Object.entries(DIM_REF)) { const h = ref(k); if (h) o.push([c, h]); }
  for (const [k, c] of [['DIMLWD', 371], ['DIMLWE', 372]]) { const v = Number(g(k)); if (g(k) != null && Number.isFinite(v)) o.push([c, String(v > 32767 ? v - 65536 : v)]); }
  return o;
}
/** Dönüştürücünün getCommonAttrs çıktısıyla aynı alanlar (yalnız dönüştürücünün vermediği türler için) */
const aciOf = (col) => (col?.method === 0xc0 ? 256 : col?.method === 0xc1 ? 0 : Number.isInteger(col?.index) ? col.index : 256);
function commonOf(lib, tio) {
  const tryF = (fn, d) => { try { return fn() ?? d; } catch { return d; } };
  const color = tryF(() => lib.dwg_object_entity_get_color_object(tio), {});
  const own = tryF(() => hexOf(lib.dwg_object_entity_get_ownerhandle_object(tio).absolute_ref), null);
  const c = {
    own, handle: tryF(() => hexOf(lib.dwg_object_entity_get_handle_object(tio).value), null),
    layerH: tryF(() => hexOf(lib.dwg_object_entity_get_layer_object_ref(tio).handleref.value), null), ltH: tryF(() => hexOf(lib.dwg_object_entity_get_ltype_object_ref(tio).handleref.value), null),
    colorIndex: aciOf(color),
    lineweight: tryF(() => lib.dwg_object_entity_get_line_weight(tio), 29), lineTypeScale: tryF(() => lib.dwg_object_entity_get_ltype_scale(tio), 1) || 1,
    isVisible: !tryF(() => lib.dwg_object_entity_get_invisible(tio), false), xdata: tryF(() => lib.dwg_object_entity_get_xdata(tio), undefined),
  };
  if (color.method === 0xc2 || ((color.rgb >>> 24) & 0xff) === 0xc2) { c.color = color.rgb & 0xffffff; c.colorIndex = 257; }
  return c;
}

const pt = (out, c, p) => { if (p) out.push([c, n2(p.x)], [c + 10, n2(p.y)], [c + 20, n2(p.z ?? 0)]); };
const ext = (out, e) => { if (e && (Math.abs(e.x) > 1e-12 || Math.abs(e.y) > 1e-12 || e.z < 0)) pt(out, 210, e); };

function dimRec(lib, g, k, tio) {
  const type = k === 'arc' ? 'ARC_DIMENSION' : k === 'jog' ? 'LARGE_RADIAL_DIMENSION' : 'DIMENSION';
  const o = [[0, type], [100, 'AcDbEntity'], [100, 'AcDbDimension']];
  const name = lib.dwg_entity_get_block_name(tio, 'block');
  if (name) o.push([2, String(name)]);
  const def = g('def_pt');
  if (!def) return null;
  pt(o, 10, def); pt(o, 11, g('text_midpt') || { x: 0, y: 0 });
  const ci = g('clone_ins_pt'); if (ci && (ci.x || ci.y)) pt(o, 12, ci);
  o.push([70, String(Number(g('flag')) | 32)]);
  const txt = g('user_text');
  o.push([1, String(txt ?? '')], [71, String(g('attachment') || 5)]);
  if (g('lspace_style')) o.push([72, String(g('lspace_style'))]);
  if (g('lspace_factor') && g('lspace_factor') !== 1) o.push([41, n2(g('lspace_factor'))]);
  const m = Number(g('act_measurement')); if (Number.isFinite(m)) o.push([42, n2(m)]);
  if (g('flip_arrow1')) o.push([74, '1']);
  if (g('flip_arrow2')) o.push([75, '1']);
  if (g('text_rotation')) o.push([53, n2(g('text_rotation') * R2D)]);
  if (g('horiz_dir')) o.push([51, n2(g('horiz_dir') * R2D)]);
  ext(o, g('extrusion'));
  o.push([3, String(lib.dwg_entity_get_dimstyle_name(tio) || 'Standard')]);
  const P = (c, f) => pt(o, c, g(f));
  if (k === 'lin' || k === 'ali') {
    o.push([100, 'AcDbAlignedDimension']); P(13, 'xline1_pt'); P(14, 'xline2_pt');
    if (k === 'lin' && g('dim_rotation')) o.push([50, n2(g('dim_rotation') * R2D)]);
    if (g('oblique_angle')) o.push([52, n2(g('oblique_angle') * R2D)]);
    if (k === 'lin') o.push([100, 'AcDbRotatedDimension']);
  } else if (k === 'an2') { o.push([100, 'AcDb2LineAngularDimension']); P(13, 'xline1start_pt'); P(14, 'xline1end_pt'); P(15, 'xline2start_pt'); P(16, 'xline2end_pt'); } // LibreDWG adları: def_pt = DXF 10 (2. kolun ucu), xline2end_pt = DXF 16 (ölçü yayının yeri); aynı çizimin AutoCAD DXF'iyle doğrulandı
  else if (k === 'an3') { o.push([100, 'AcDb3PointAngularDimension']); P(13, 'xline1_pt'); P(14, 'xline2_pt'); P(15, 'center_pt'); }
  else if (k === 'rad' || k === 'dia') { o.push([100, k === 'rad' ? 'AcDbRadialDimension' : 'AcDbDiametricDimension']); P(15, 'first_arc_pt'); o.push([40, n2(g('leader_len') || 0)]); }
  else if (k === 'ord') { o.push([100, 'AcDbOrdinateDimension']); P(13, 'feature_location_pt'); P(14, 'leader_endpt'); }
  else if (k === 'arc') {
    o.push([100, 'AcDbArcDimension']); P(13, 'xline1_pt'); P(14, 'xline2_pt'); P(15, 'center_pt');
    o.push([70, g('is_partial') ? '1' : '0'], [40, n2(g('arc_start_param') || 0)], [41, n2(g('arc_end_param') || 0)], [71, g('has_leader') ? '1' : '0']);
    P(16, 'leader1_pt'); P(17, 'leader2_pt');
  } else { o.push([100, 'AcDbRadialDimensionLarge']); P(13, 'ovr_center'); P(14, 'jog_point'); P(15, 'first_arc_pt'); o.push([40, n2(g('leader_len') || 0)]); }
  return o;
}

function leaderRec(lib, g, ref, tio) {
  const n = Number(g('num_points')) || 0, p = g('points');
  if (n < 2 || n > MAX_VERTS || !p) return null;
  const pts = lib.dwg_ptr_to_point3d_array(p, n);
  const o = [[0, 'LEADER'], [100, 'AcDbEntity'], [100, 'AcDbLeader'], [3, String(lib.dwg_entity_get_dimstyle_name(tio) || 'Standard')],
    [71, g('arrowhead_on') ? '1' : '0'], [72, g('path_type') ? '1' : '0'], [73, String(g('annot_type') ?? 3)], [74, g('hookline_dir') ? '1' : '0'], [75, g('hookline_on') ? '1' : '0'],
    [40, n2(g('box_height') || 0)], [41, n2(g('box_width') || 0)], [76, String(n)]];
  for (const q of pts) pt(o, 10, q);
  const a = ref('associated_annotation'); if (a) o.push([340, a]);
  pt(o, 210, g('extrusion') || { x: 0, y: 0, z: 1 }); pt(o, 211, g('x_direction') || { x: 1, y: 0, z: 0 }); pt(o, 212, g('inspt_offset') || { x: 0, y: 0, z: 0 }); pt(o, 213, g('endptproj') || { x: 0, y: 0, z: 0 });
  return o;
}

function mlineRec(lib, g, ref) {
  const nv = Number(g('num_verts')) || 0, nl = Number(g('num_lines')) || 0, p = g('verts');
  if (nv < 2 || nv > MAX_VERTS || nl < 1 || nl > 16 || !p) return null;
  const V = lib.dwg_ptr_to_mline_vertex_array(p, nv);
  const o = [[0, 'MLINE'], [100, 'AcDbEntity'], [100, 'AcDbMline'], [2, ''], [340, ref('mlinestyle') || '0'], [40, n2(g('scale'))], [70, String(g('justification') | 0)],
    [71, String(g('flags') | 0)], [72, String(nv)], [73, String(nl)]];
  pt(o, 10, g('base_point')); pt(o, 210, g('extrusion') || { x: 0, y: 0, z: 1 });
  for (const v of V) {
    pt(o, 11, v.vertex); pt(o, 12, v.vertex_direction ?? v.vertexDirection); pt(o, 13, v.miter_direction ?? v.miterDirection);
    for (const L of v.lines || []) {
      const s = L.segparms ?? L.segmentParams ?? [], a = L.areafillparms ?? L.areaFillParams ?? [];
      o.push([74, String(s.length)], ...s.map((x) => [41, n2(x)]), [75, String(a.length)], ...a.map((x) => [42, n2(x)]));
    }
  }
  return o;
}

function mlStyle(lib, g) {
  const name = g('name'); if (!name) return null;
  const n = Number(g('num_lines')) || 0, p = g('lines');
  const s = { name: String(name), flags: 0, desc: String(g('description') || ''), fill: 256, sa: (Number(g('start_angle')) || Math.PI / 2) * R2D, ea: (Number(g('end_angle')) || Math.PI / 2) * R2D, els: [] };
  // DWG bayrak bitleri DXF 70 ile farklı sıradadır (LibreDWG dwg.spec MLINESTYLE): 1 gönye, 2 dolgu, 16 baş çizgi, 32 baş dış yay, 64 baş iç yay, 256/512/1024 son
  const f = Number(g('flag')) | 0;
  s.flags = (f & 2 ? 1 : 0) | (f & 1 ? 2 : 0) | (f & 16) | (f & 32 ? 64 : 0) | (f & 64 ? 32 : 0) | (f & 256) | (f & 512 ? 1024 : 0) | (f & 1024 ? 512 : 0);
  if (n > 0 && n <= 16 && p) {
    for (let i = 0; i < n; i++) {
      const v = (field) => { try { const r = lib.dwg_dynapi_subclass_data?.(p + i * lib.dwg_dynapi_subclass_size('MLINESTYLE_line'), 'MLINESTYLE_line', field); return r; } catch { return undefined; } };
      const o = Number(v('offset'));
      if (!Number.isFinite(o)) return null;
      const col = v('color');
      const el = { o, c: aciOf(col), lt: 'BYLAYER' };
      if (col?.method === 0xc2) el.tc = col.rgb & 0xffffff;
      s.els.push(el);
    }
  }
  return s.els.length ? s : null;
}

// ---- ham taşınan türler: gövde DXF'teki kaydın aynısıdır (dxfpass _pass.raw / sub / sat / sab)
const int = (v) => String(Number(v) | 0);
function vertexRec(g, h) {
  const p = g('point');
  if (!p) return null;
  const o = [[0, 'VERTEX'], [5, h], [100, 'AcDbEntity'], [100, 'AcDbVertex'], [100, Number(g('flag')) & 128 ? 'AcDbPolyFaceMeshVertex' : 'AcDbPolygonMeshVertex']];
  pt(o, 10, p);
  o.push([70, int(g('flag'))]);
  return o;
}
/** Yüz kaydı: vertind[4] dizisini dynapi vermez; yapı düzeni {üst işaretçi, RC flag, BS vertind[4]} bayrakla sınanarak bellekten okunur */
function faceRec(lib, g, h, tio) {
  const w = Array.from(lib.dwg_ptr_to_int16_t_array(tio + 4, 5)), f = Number(g('flag'));
  if ((w[0] & 0xff) !== f || !(f & 128)) return null;
  const o = [[0, 'VERTEX'], [5, h], [100, 'AcDbEntity'], [100, 'AcDbFaceRecord'], [10, '0.0'], [20, '0.0'], [30, '0.0'], [70, String(f)]];
  for (let k = 0; k < 4; k++) if (w[k + 1]) o.push([71 + k, String(w[k + 1])]);
  return o;
}
function rawRec(lib, g, k, tio) {
  if (k === 'pface') {
    const nv = Number(g('numverts')) || 0, nf = Number(g('numfaces')) || 0;
    if (nv < 1 || nv + nf > MAX_VERTS) return null;
    return { t: 'POLYLINE', mesh: nv + nf, raw: [[0, 'POLYLINE'], [100, 'AcDbEntity'], [100, 'AcDbPolyFaceMesh'], [66, '1'], [10, '0.0'], [20, '0.0'], [30, '0.0'], [70, '64'], [71, String(nv)], [72, String(nf)]] };
  }
  if (k === 'mesh') {
    const m = Number(g('num_m_verts')) || 0, n = Number(g('num_n_verts')) || 0;
    if (m < 1 || n < 1 || m * n > MAX_VERTS) return null;
    return { t: 'POLYLINE', mesh: m * n, raw: [[0, 'POLYLINE'], [100, 'AcDbEntity'], [100, 'AcDbPolygonMesh'], [66, '1'], [10, '0.0'], [20, '0.0'], [30, '0.0'], [70, String(Number(g('flag')) | 16)],
      [71, String(m)], [72, String(n)], [73, int(g('m_density'))], [74, int(g('n_density'))], [75, int(g('curve_type'))]] };
  }
  if (k === 'tol') {
    const p = g('ins_pt'), x = g('x_direction'), txt = g('text_value');
    if (!p || !x || typeof txt !== 'string') return null;
    let ds = null; try { ds = lib.dwg_entity_get_dimstyle_name(tio); } catch { /* stil başvurusu okunamadı */ }
    const o = [[0, 'TOLERANCE'], [100, 'AcDbEntity'], [100, 'AcDbFcf'], [3, String(ds || 'Standard')]];
    pt(o, 10, p); o.push([1, txt.replace(/\r?\n/g, '^J')]); ext(o, g('extrusion')); pt(o, 11, x);
    return { t: 'TOLERANCE', raw: o };
  }
  if (k === 'light') { // dönüştürücü hiç vermez: ışık, DWG'den açılan çizimin DXF kaydında sessizce kayboluyordu
    const p = g('position'), q = g('target'), name = g('name');
    if (!p || !q || typeof name !== 'string') return null;
    const col = g('light_color') || {}, deg = (f) => n2(+(Number(g(f) || 0) * R2D).toPrecision(12));
    // DXF 90 (renk): yöntem baytı + değer; R2000 kaydında yalnız ACI sırası vardır
    const rgb = col.rgb >>> 24 ? col.rgb | 0 : col.index === 256 ? 0xC0000000 | 0 : (0xC3000000 | (col.index & 255)) | 0;
    const o = [[0, 'LIGHT'], [100, 'AcDbEntity'], [100, 'AcDbLight'], [90, String(Number(g('class_version')) || 1)], [1, name], [70, int(g('type'))], [290, int(g('status'))], [90, String(rgb)],
      [291, int(g('plot_glyph'))], [40, n2(g('intensity'))]];
    pt(o, 10, p); pt(o, 11, q);
    o.push([72, int(g('attenuation_type'))], [292, int(g('use_attenuation_limits'))], [41, n2(g('attenuation_start_limit'))], [42, n2(g('attenuation_end_limit'))], [50, deg('hotspot_angle')], [51, deg('falloff_angle')],
      [293, int(g('cast_shadows'))], [73, int(g('shadow_type'))], [91, int(g('shadow_map_size'))], [280, int(g('shadow_map_softness'))]);
    return { t: 'LIGHT', raw: o };
  }
  // ACIS: sürüm 1 SAT metni, sürüm 2 (R2007+) SAB; veri AcDs bölümündeyse burada boştur (src/dwg/acds.js tamamlar)
  const p = Number(g('acis_data')) || 0, v = Number(g('version')), n = Number(g('sab_size')) || 0;
  if (p && v === 1) {
    const W = lib.wasmInstance || lib, s = typeof W.UTF8ToString === 'function' ? W.UTF8ToString(p) : '';
    if (/^\s*\d+\s+\d+\s+\d+\s+\d+/.test(s)) return { t: k, sat: s };
  } else if (p && v === 2 && n > 32 && n <= MAX_ACIS) {
    const sab = hexBytes(lib.dwg_ptr_to_unsigned_char_array(p, n));
    if (/^(41434953|41534d)/.test(sab)) return { t: k, sab };
  }
  return { t: k };
}
/** Bayt dizisi → onaltılık dizgi */
export function hexBytes(a) {
  const p = [];
  for (let i = 0; i < a.length; i += 4096) { let s = ''; for (let k = i, e = Math.min(a.length, i + 4096); k < e; k++) s += (a[k] & 255).toString(16).padStart(2, '0'); p.push(s); }
  return p.join('');
}
