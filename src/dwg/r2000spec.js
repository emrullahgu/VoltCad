// DWG R2000 nesne/varlık alan tanımları — TEK tanımdan hem yazma hem okuma (simetrik "spec" deseni).
// Her tür için fields(io, o): io bir Enc (o → bitler) ya da Dec (bitler → o) bağdaştırıcısıdır; koşullar o'daki
// değerlere bakar (okumada değer bir önceki satırda doldurulmuştur). Bu sayede tanım, gerçek bir R2000 dosyasını
// (samples/example_2000.dwg) çözerek bit bit sınanabilir (tests/dwgwrite-spec.test.js).
// Alan sırası: ODA Open Design Specification v5.4.1 §20 "OBJECTS" (R2000 dalı) yeniden çıkarılmış; açı alanları radyan.
// Saf modül.
import { BitWriter, BitReader } from './bits.js';

/** Yazma bağdaştırıcısı: veri akışı w, tutamaç akışı hw */
export class Enc {
  constructor() { this.w = new BitWriter(512); this.hw = new BitWriter(64); this.dec = false; }
  B(o, k) { const v = o[k] ? 1 : 0; this.w.B(v); return v; }
  BB(o, k) { const v = (o[k] | 0) & 3; this.w.BB(v); return v; }
  BS(o, k) { const v = o[k] | 0; this.w.BS(v); return v; }
  BL(o, k) { const v = o[k] | 0; this.w.BL(v); return v; }
  BD(o, k) { const v = +o[k] || 0; this.w.BD(v); return v; }
  RC(o, k) { const v = (o[k] | 0) & 0xFF; this.w.RC(v); return v; }
  RS(o, k) { const v = o[k] | 0; this.w.RS(v); return v; }
  RL(o, k) { const v = o[k] | 0; this.w.RL(v); return v; }
  RD(o, k) { const v = +o[k] || 0; this.w.RD(v); return v; }
  TV(o, k) { const v = o[k] ?? ''; this.w.TV(v); return v; }
  CMC(o, k) { const v = o[k] ?? 256; this.w.CMC(v); return v; }
  BT(o, k) { const v = +o[k] || 0; this.w.BT(v); return v; }
  BE(o, k) { const v = o[k] || { x: 0, y: 0, z: 1 }; this.w.BE(v); return v; }
  DD(o, k, def) { const v = o[k] == null ? def : +o[k]; this.w.DD(v, def); return v; }
  P2RD(o, k) { const v = o[k] || { x: 0, y: 0 }; this.w.P2RD(v); return v; }
  P2BD(o, k) { const v = o[k] || { x: 0, y: 0 }; this.w.P2BD(v); return v; }
  P3BD(o, k) { const v = o[k] || { x: 0, y: 0, z: 0 }; this.w.P3BD(v); return v; }
  P3RD(o, k) { const v = o[k] || { x: 0, y: 0, z: 0 }; this.w.RD(v.x); this.w.RD(v.y); this.w.RD(v.z); return v; }
  /** P2DD: varsayılan noktaya göre 2DD */
  P2DD(o, k, def) { const v = o[k] || def; this.w.DD(v.x, def.x); this.w.DD(v.y, def.y); return v; }
  P3DD(o, k, def) { const v = o[k] || def; this.w.DD(v.x, def.x); this.w.DD(v.y, def.y); this.w.DD(v.z, def.z); return v; }
  bytes(o, k, n) { const a = o[k] || []; for (let i = 0; i < n; i++) this.w.RC(a[i] | 0); return a; }
  H(code, o, k) { const v = o[k] || 0; this.hw.H(code, v); return v; }
  /** dizi: yazmada o[k] gezilir; okumada n öğe üretilir */
  arr(o, k, n, fn) { const a = o[k] || []; for (let i = 0; i < n; i++) fn(a[i] || {}, i); return a; }
}

/** Okuma bağdaştırıcısı */
export class Dec {
  constructor(r, hr) { this.r = r; this.hr = hr; this.dec = true; }
  B(o, k) { return (o[k] = this.r.B()); }
  BB(o, k) { return (o[k] = this.r.BB()); }
  BS(o, k) { return (o[k] = this.r.BS()); }
  BL(o, k) { return (o[k] = this.r.BL()); }
  BD(o, k) { return (o[k] = this.r.BD()); }
  RC(o, k) { return (o[k] = this.r.RC()); }
  RS(o, k) { return (o[k] = this.r.RS()); }
  RL(o, k) { return (o[k] = this.r.RL()); }
  RD(o, k) { return (o[k] = this.r.RD()); }
  TV(o, k) { return (o[k] = this.r.TV()); }
  CMC(o, k) { return (o[k] = this.r.CMC()); }
  BT(o, k) { return (o[k] = this.r.BT()); }
  BE(o, k) { return (o[k] = this.r.BE()); }
  DD(o, k, def) { return (o[k] = this.r.DD(def)); }
  P2RD(o, k) { return (o[k] = { x: this.r.RD(), y: this.r.RD() }); }
  P2BD(o, k) { return (o[k] = { x: this.r.BD(), y: this.r.BD() }); }
  P3BD(o, k) { return (o[k] = { x: this.r.BD(), y: this.r.BD(), z: this.r.BD() }); }
  P3RD(o, k) { return (o[k] = { x: this.r.RD(), y: this.r.RD(), z: this.r.RD() }); }
  P2DD(o, k, def) { return (o[k] = { x: this.r.DD(def.x), y: this.r.DD(def.y) }); }
  P3DD(o, k, def) { return (o[k] = { x: this.r.DD(def.x), y: this.r.DD(def.y), z: this.r.DD(def.z) }); }
  bytes(o, k, n) { const a = []; for (let i = 0; i < n; i++) a.push(this.r.RC()); return (o[k] = a); }
  H(code, o, k) { const h = this.hr.H(); o[k] = h.value; if (o._hc) o._hc.push(h.code); return h.value; }
  arr(o, k, n, fn) { const a = []; for (let i = 0; i < n; i++) { const it = {}; fn(it, i); a.push(it); } return (o[k] = a); }
}

// ---------------------------------------------------------------- sabit tür numaraları (R2000)
export const T = {
  TEXT: 1, ATTRIB: 2, ATTDEF: 3, BLOCK: 4, ENDBLK: 5, SEQEND: 6, INSERT: 7, MINSERT: 8,
  VERTEX_2D: 10, VERTEX_3D: 11, VERTEX_MESH: 12, VERTEX_PFACE: 13, VERTEX_PFACE_FACE: 14,
  POLYLINE_2D: 15, POLYLINE_3D: 16, ARC: 17, CIRCLE: 18, LINE: 19, POINT: 27, '3DFACE': 28,
  POLYLINE_PFACE: 29, POLYLINE_MESH: 30, SOLID: 31, TRACE: 32, ELLIPSE: 35, SPLINE: 36, RAY: 40, XLINE: 41,
  VIEWPORT: 34, DICTIONARY: 42, MTEXT: 44, LEADER: 45,
  BLOCK_CONTROL: 48, BLOCK_HEADER: 49, LAYER_CONTROL: 50, LAYER: 51, STYLE_CONTROL: 52, STYLE: 53,
  LTYPE_CONTROL: 56, LTYPE: 57, VIEW_CONTROL: 60, UCS_CONTROL: 62, VPORT_CONTROL: 64, VPORT: 65,
  APPID_CONTROL: 66, APPID: 67, DIMSTYLE_CONTROL: 68, DIMSTYLE: 69, VX_CONTROL: 70,
  LWPOLYLINE: 77, HATCH: 78, XRECORD: 79,
};
/** sınıf numarasıyla (500+) yazılan nesneler: DXF adı → C++ sınıf adı */
export const CLASS_DEFS = {
  ACDBDICTIONARYWDFLT: { cpp: 'AcDbDictionaryWithDefault', entity: false },
  ACDBPLACEHOLDER: { cpp: 'AcDbPlaceHolder', entity: false },
  LAYOUT: { cpp: 'AcDbLayout', entity: false },
  DICTIONARYVAR: { cpp: 'AcDbDictionaryVar', entity: false },
  // Ü2.4: raster resim (ISM = AutoCAD'in resim uygulaması adı, DXF CLASSES 3 grubu)
  IMAGE: { cpp: 'AcDbRasterImage', app: 'ISM', entity: true },
  WIPEOUT: { cpp: 'AcDbWipeout', app: 'WipeOut', entity: true },
  IMAGEDEF: { cpp: 'AcDbRasterImageDef', app: 'ISM', entity: false },
  IMAGEDEF_REACTOR: { cpp: 'AcDbRasterImageDefReactor', app: 'ISM', entity: false },
  RASTERVARIABLES: { cpp: 'AcDbRasterVariables', app: 'ISM', entity: false },
  WIPEOUTVARIABLES: { cpp: 'AcDbWipeoutVariables', app: 'WipeOut', entity: false },
  PLOTSETTINGS: { cpp: 'AcDbPlotSettings', entity: false },
  SORTENTSTABLE: { cpp: 'AcDbSortentsTable', entity: false },
};

// ---------------------------------------------------------------- ortak bölümler
/** EED (genişletilmiş varlık verisi): [{app: tutamaç, data: bayt dizisi}] */
export function eedSpec(io, o) {
  if (io.dec) {
    o.eed = [];
    for (;;) {
      const n = io.r.BS(); if (!n) break;
      const app = io.r.H().value; const data = []; for (let i = 0; i < n; i++) data.push(io.r.RC());
      o.eed.push({ app, data });
    }
    return;
  }
  for (const x of o.eed || []) {
    if (!x.data.length || x.data.length > 0x7FFF) continue;
    io.w.BS(x.data.length); io.w.H(5, x.app); io.w.bytes(x.data);
  }
  io.w.BS(0);
}

/** Ortak varlık verisi (R2000) — tür + bit boyu + tutamaç ayrı yazılır */
export function entityCommon(io, o) {
  eedSpec(io, o);
  io.B(o, 'picture'); if (o.picture) { if (io.dec) { const n = io.r.RL(); io.r.pos += n * 8; } }
  io.BB(o, 'entmode');
  io.BL(o, 'numReactors');
  io.B(o, 'nolinks');
  io.CMC(o, 'color');
  io.BD(o, 'ltscale');
  io.BB(o, 'ltflags');
  io.BB(o, 'psflags');
  io.BS(o, 'invisible');
  io.RC(o, 'lw');
}
export function entityHandles(io, o) {
  if ((o.entmode | 0) === 0) io.H(4, o, 'owner');
  io.arr(o, 'reactors', o.numReactors | 0, (it) => io.H(4, it, 'h'));
  io.H(3, o, 'xdic');
  if (!o.nolinks) { io.H(4, o, 'prev'); io.H(4, o, 'next'); }
  io.H(5, o, 'layer');
  if ((o.ltflags | 0) === 3) io.H(5, o, 'ltype');
  if ((o.psflags | 0) === 3) io.H(5, o, 'plotstyle');
}
export function objectCommon(io, o) { eedSpec(io, o); io.BL(o, 'numReactors'); }
export function objectHandles(io, o) {
  io.H(4, o, 'owner');
  io.arr(o, 'reactors', o.numReactors | 0, (it) => io.H(4, it, 'h'));
  io.H(3, o, 'xdic');
}
/** Tablo kaydı ortak verisi */
function tableCommon(io, o) { io.TV(o, 'name'); io.B(o, 'flag64'); io.BS(o, 'xrefIndex'); io.B(o, 'xdep'); }
function tableHandles(io, o) { objectHandles(io, o); io.H(5, o, 'xrefBlock'); }

// ---------------------------------------------------------------- metin ortak
function textData(io, o) {
  io.RC(o, 'df');
  const df = o.df | 0;
  if (!(df & 1)) io.RD(o, 'elevation');
  io.P2RD(o, 'ins');
  if (!(df & 2)) io.P2DD(o, 'align', o.ins || { x: 0, y: 0 });
  io.BE(o, 'extrusion');
  io.BT(o, 'thickness');
  if (!(df & 4)) io.RD(o, 'oblique');
  if (!(df & 8)) io.RD(o, 'rotation');
  io.RD(o, 'height');
  if (!(df & 16)) io.RD(o, 'widthFactor');
  io.TV(o, 'text');
  if (!(df & 32)) io.BS(o, 'generation');
  if (!(df & 64)) io.BS(o, 'halign');
  if (!(df & 128)) io.BS(o, 'valign');
}

// ---------------------------------------------------------------- tür tanımları: {data(io,o), handles(io,o), kind}
export const SPECS = {};
const ent = (type, data = () => {}, handles = () => {}) => { SPECS[type] = { kind: 'entity', data, handles }; };
const obj = (type, data = () => {}, handles = objectHandles, kind = 'object') => { SPECS[type] = { kind, data, handles }; };

ent(T.TEXT, textData, (io, o) => io.H(5, o, 'style'));
ent(T.ATTRIB, (io, o) => { textData(io, o); io.TV(o, 'tag'); io.BS(o, 'fieldLength'); io.RC(o, 'flags'); }, (io, o) => io.H(5, o, 'style'));
ent(T.ATTDEF, (io, o) => { textData(io, o); io.TV(o, 'tag'); io.BS(o, 'fieldLength'); io.RC(o, 'flags'); io.TV(o, 'prompt'); }, (io, o) => io.H(5, o, 'style'));
ent(T.BLOCK, (io, o) => io.TV(o, 'name'));
ent(T.ENDBLK);
ent(T.SEQEND);
function insertData(io, o, minsert) {
  io.P3BD(o, 'ins');
  // ölçek: BB veri bayrağı (3 → 1,1,1; 1 → x=1; 2 → y=z=x; 0 → tam)
  if (io.dec) {
    const f = io.r.BB(); o.scaleFlag = f;
    if (f === 3) o.scale = { x: 1, y: 1, z: 1 };
    else if (f === 1) { const y = io.r.DD(1), z = io.r.DD(1); o.scale = { x: 1, y, z }; } else if (f === 2) { const x = io.r.RD(); o.scale = { x, y: x, z: x }; } else { const x = io.r.RD(); o.scale = { x, y: io.r.DD(x), z: io.r.DD(x) }; }
  } else {
    const s = o.scale || { x: 1, y: 1, z: 1 };
    if (s.x === 1 && s.y === 1 && s.z === 1) io.w.BB(3);
    else if (s.x === 1) { io.w.BB(1); io.w.DD(s.y, 1); io.w.DD(s.z, 1); } else if (s.y === s.x && s.z === s.x) { io.w.BB(2); io.w.RD(s.x); } else { io.w.BB(0); io.w.RD(s.x); io.w.DD(s.y, s.x); io.w.DD(s.z, s.x); }
  }
  io.BD(o, 'rotation');
  io.P3BD(o, 'extrusion');
  io.B(o, 'hasAttribs');
  if (minsert) { io.BS(o, 'cols'); io.BS(o, 'rows'); io.BD(o, 'colSpacing'); io.BD(o, 'rowSpacing'); }
}
function insertHandles(io, o) {
  io.H(5, o, 'block');
  if (o.hasAttribs) { io.H(4, o, 'firstAttrib'); io.H(4, o, 'lastAttrib'); io.H(3, o, 'seqend'); }
}
ent(T.INSERT, (io, o) => insertData(io, o, false), insertHandles);
ent(T.MINSERT, (io, o) => insertData(io, o, true), insertHandles);
ent(T.VERTEX_2D, (io, o) => {
  io.RC(o, 'flags'); io.P3BD(o, 'pt');
  if (io.dec) { const s = io.r.BD(); if (s < 0) { o.startWidth = o.endWidth = -s; } else { o.startWidth = s; o.endWidth = io.r.BD(); } } else {
    const s = +o.startWidth || 0, e = +o.endWidth || 0;
    if (s !== 0 && s === e) io.w.BD(-s); else { io.w.BD(s); io.w.BD(e); }
  }
  io.BD(o, 'bulge'); io.BD(o, 'tangent');
});
const vtx3 = (io, o) => { io.RC(o, 'flags'); io.P3BD(o, 'pt'); };
ent(T.VERTEX_3D, vtx3); ent(T.VERTEX_MESH, vtx3); ent(T.VERTEX_PFACE, vtx3);
ent(T.VERTEX_PFACE_FACE, (io, o) => { io.BS(o, 'v1'); io.BS(o, 'v2'); io.BS(o, 'v3'); io.BS(o, 'v4'); });
const plHandles = (io, o) => { io.H(4, o, 'firstVertex'); io.H(4, o, 'lastVertex'); io.H(3, o, 'seqend'); };
ent(T.POLYLINE_2D, (io, o) => { io.BS(o, 'flags'); io.BS(o, 'curveType'); io.BD(o, 'startWidth'); io.BD(o, 'endWidth'); io.BT(o, 'thickness'); io.BD(o, 'elevation'); io.BE(o, 'extrusion'); }, plHandles);
ent(T.POLYLINE_3D, (io, o) => { io.RC(o, 'curveFlags'); io.RC(o, 'flags'); }, plHandles);
ent(T.POLYLINE_PFACE, (io, o) => { io.BS(o, 'numVerts'); io.BS(o, 'numFaces'); }, plHandles);
ent(T.POLYLINE_MESH, (io, o) => { io.BS(o, 'flags'); io.BS(o, 'curveType'); io.BS(o, 'mCount'); io.BS(o, 'nCount'); io.BS(o, 'mDensity'); io.BS(o, 'nDensity'); }, plHandles);
ent(T.ARC, (io, o) => { io.P3BD(o, 'center'); io.BD(o, 'radius'); io.BT(o, 'thickness'); io.BE(o, 'extrusion'); io.BD(o, 'start'); io.BD(o, 'end'); });
ent(T.CIRCLE, (io, o) => { io.P3BD(o, 'center'); io.BD(o, 'radius'); io.BT(o, 'thickness'); io.BE(o, 'extrusion'); });
ent(T.LINE, (io, o) => {
  if (!io.dec) o.zZero = (o.p1?.z || 0) === 0 && (o.p2?.z || 0) === 0 ? 1 : 0;
  io.B(o, 'zZero');
  if (io.dec) {
    const r = io.r; const x1 = r.RD(), x2 = r.DD(x1), y1 = r.RD(), y2 = r.DD(y1);
    let z1 = 0, z2 = 0; if (!o.zZero) { z1 = r.RD(); z2 = r.DD(z1); }
    o.p1 = { x: x1, y: y1, z: z1 }; o.p2 = { x: x2, y: y2, z: z2 };
  } else {
    const w = io.w, a = o.p1 || {}, b = o.p2 || {};
    w.RD(a.x || 0); w.DD(b.x || 0, a.x || 0); w.RD(a.y || 0); w.DD(b.y || 0, a.y || 0);
    if (!o.zZero) { w.RD(a.z || 0); w.DD(b.z || 0, a.z || 0); }
  }
  io.BT(o, 'thickness'); io.BE(o, 'extrusion');
});
ent(T.POINT, (io, o) => { io.P3BD(o, 'pt'); io.BT(o, 'thickness'); io.BE(o, 'extrusion'); io.BD(o, 'xAngle'); });
ent(T['3DFACE'], (io, o) => {
  if (!io.dec) { o.noFlags = (o.invis | 0) === 0 ? 1 : 0; o.zZero = [o.c1, o.c2, o.c3, o.c4].every((p) => !(p?.z)) ? 1 : 0; }
  io.B(o, 'noFlags'); io.B(o, 'zZero');
  if (io.dec) { const r = io.r; const x = r.RD(), y = r.RD(), z = o.zZero ? 0 : r.RD(); o.c1 = { x, y, z }; } else { const w = io.w, c = o.c1 || {}; w.RD(c.x || 0); w.RD(c.y || 0); if (!o.zZero) w.RD(c.z || 0); }
  io.P3DD(o, 'c2', o.c1); io.P3DD(o, 'c3', o.c2); io.P3DD(o, 'c4', o.c3);
  if (!o.noFlags) io.BS(o, 'invis');
});
const solidData = (io, o) => { io.BT(o, 'thickness'); io.BD(o, 'elevation'); io.P2RD(o, 'c1'); io.P2RD(o, 'c2'); io.P2RD(o, 'c3'); io.P2RD(o, 'c4'); io.BE(o, 'extrusion'); };
ent(T.SOLID, solidData); ent(T.TRACE, solidData);
ent(T.ELLIPSE, (io, o) => { io.P3BD(o, 'center'); io.P3BD(o, 'major'); io.P3BD(o, 'extrusion'); io.BD(o, 'ratio'); io.BD(o, 'start'); io.BD(o, 'end'); });
ent(T.SPLINE, (io, o) => {
  io.BS(o, 'scenario'); io.BS(o, 'degree');
  if ((o.scenario | 0) === 2) {
    io.BD(o, 'fitTol'); io.P3BD(o, 'begTan'); io.P3BD(o, 'endTan');
    io.BL(o, 'numFit'); io.arr(o, 'fit', o.numFit | 0, (p) => io.P3BD(p, 'p'));
  } else {
    io.B(o, 'rational'); io.B(o, 'closed'); io.B(o, 'periodic'); io.BD(o, 'knotTol'); io.BD(o, 'ctrlTol');
    io.BL(o, 'numKnots'); io.BL(o, 'numCtrl'); io.B(o, 'weighted');
    io.arr(o, 'knots', o.numKnots | 0, (k) => io.BD(k, 'v'));
    io.arr(o, 'ctrl', o.numCtrl | 0, (p) => { io.P3BD(p, 'p'); if (o.weighted) io.BD(p, 'w'); });
  }
});
const rayData = (io, o) => { io.P3BD(o, 'pt'); io.P3BD(o, 'vec'); };
ent(T.RAY, rayData); ent(T.XLINE, rayData);
ent(T.MTEXT, (io, o) => {
  io.P3BD(o, 'ins'); io.P3BD(o, 'extrusion'); io.P3BD(o, 'xdir'); io.BD(o, 'rectWidth'); io.BD(o, 'height');
  io.BS(o, 'attach'); io.BS(o, 'drawDir'); io.BD(o, 'extHeight'); io.BD(o, 'extWidth'); io.TV(o, 'text');
  io.BS(o, 'lsStyle'); io.BD(o, 'lsFactor'); io.B(o, 'unknownBit');
}, (io, o) => io.H(5, o, 'style'));
ent(T.LEADER, (io, o) => {
  io.B(o, 'unknownBit'); io.BS(o, 'annotType'); io.BS(o, 'pathType'); io.BL(o, 'numPts');
  io.arr(o, 'pts', o.numPts | 0, (p) => io.P3BD(p, 'p'));
  io.P3BD(o, 'origin'); io.P3BD(o, 'extrusion'); io.P3BD(o, 'xdir'); io.P3BD(o, 'blockOffset'); io.P3BD(o, 'annotOffset');
  io.BD(o, 'boxHeight'); io.BD(o, 'boxWidth'); io.B(o, 'hookOnX'); io.B(o, 'arrowOn');
  io.BS(o, 'unknownShort'); io.B(o, 'unknownBit2'); io.B(o, 'unknownBit3');
}, (io, o) => { io.H(5, o, 'annotation'); io.H(5, o, 'dimstyle'); });
ent(T.LWPOLYLINE, (io, o) => {
  io.BS(o, 'flag'); const f = o.flag | 0;
  if (f & 4) io.BD(o, 'constWidth');
  if (f & 8) io.BD(o, 'elevation');
  if (f & 2) io.BD(o, 'thickness');
  if (f & 1) io.P3BD(o, 'extrusion');
  if (!io.dec) { o.numPts = (o.pts || []).length; o.numBulges = (f & 16) ? o.numPts : 0; o.numWidths = (f & 32) ? o.numPts : 0; }
  io.BL(o, 'numPts');
  if (f & 16) io.BL(o, 'numBulges');
  if (f & 32) io.BL(o, 'numWidths');
  let prev = null;
  io.arr(o, 'pts', o.numPts | 0, (p, i) => { if (i === 0) io.P2RD(p, 'p'); else io.P2DD(p, 'p', prev); prev = p.p; });
  if (io.dec) {
    for (let i = 0; i < (o.numBulges | 0); i++) (o.pts[i] || (o.pts[i] = {})).bulge = io.r.BD();
    for (let i = 0; i < (o.numWidths | 0); i++) { const p = o.pts[i] || (o.pts[i] = {}); p.sw = io.r.BD(); p.ew = io.r.BD(); }
  } else {
    if (f & 16) for (const p of o.pts) io.w.BD(p.bulge || 0);
    if (f & 32) for (const p of o.pts) { io.w.BD(p.sw || 0); io.w.BD(p.ew || 0); }
  }
});
ent(T.HATCH, (io, o) => {
  io.BD(o, 'elevation'); io.P3BD(o, 'extrusion'); io.TV(o, 'name'); io.B(o, 'solid'); io.B(o, 'assoc');
  if (!io.dec) o.numPaths = (o.paths || []).length;
  io.BL(o, 'numPaths');
  let derived = false;
  io.arr(o, 'paths', o.numPaths | 0, (p) => {
    io.BL(p, 'flag');
    if ((p.flag | 0) & 4) derived = true;
    if (!((p.flag | 0) & 2)) {
      if (!io.dec) p.numSegs = (p.segs || []).length;
      io.BL(p, 'numSegs');
      io.arr(p, 'segs', p.numSegs | 0, (s) => {
        io.RC(s, 't');
        if (s.t === 1) { io.P2RD(s, 'p1'); io.P2RD(s, 'p2'); } else if (s.t === 2) { io.P2RD(s, 'c'); io.BD(s, 'r'); io.BD(s, 'a0'); io.BD(s, 'a1'); io.B(s, 'ccw'); } else if (s.t === 3) { io.P2RD(s, 'c'); io.P2RD(s, 'major'); io.BD(s, 'ratio'); io.BD(s, 'a0'); io.BD(s, 'a1'); io.B(s, 'ccw'); } else if (s.t === 4) {
          io.BL(s, 'degree'); io.B(s, 'rational'); io.B(s, 'periodic');
          if (!io.dec) { s.numKnots = (s.knots || []).length; s.numCtrl = (s.ctrl || []).length; }
          io.BL(s, 'numKnots'); io.BL(s, 'numCtrl');
          io.arr(s, 'knots', s.numKnots | 0, (k) => io.BD(k, 'v'));
          io.arr(s, 'ctrl', s.numCtrl | 0, (c) => { io.P2RD(c, 'p'); if (s.rational) io.BD(c, 'w'); });
        }
      });
    } else {
      io.B(p, 'bulges'); io.B(p, 'closed');
      if (!io.dec) p.numVerts = (p.verts || []).length;
      io.BL(p, 'numVerts');
      io.arr(p, 'verts', p.numVerts | 0, (v) => { io.P2RD(v, 'p'); if (p.bulges) io.BD(v, 'bulge'); });
    }
    if (!io.dec) p.numBoundary = (p.boundary || []).length;
    io.BL(p, 'numBoundary');
  });
  io.BS(o, 'style'); io.BS(o, 'patType');
  if (!o.solid) {
    io.BD(o, 'angle'); io.BD(o, 'scale'); io.B(o, 'double');
    if (!io.dec) o.numLines = (o.lines || []).length;
    io.BS(o, 'numLines');
    io.arr(o, 'lines', o.numLines | 0, (L) => {
      io.BD(L, 'angle'); io.P2BD(L, 'base'); io.P2BD(L, 'offset');
      if (!io.dec) L.numDashes = (L.dashes || []).length;
      io.BS(L, 'numDashes'); io.arr(L, 'dashes', L.numDashes | 0, (d) => io.BD(d, 'v'));
    });
  }
  if (derived) io.BD(o, 'pixelSize');
  if (!io.dec) o.numSeeds = (o.seeds || []).length;
  io.BL(o, 'numSeeds');
  io.arr(o, 'seeds', o.numSeeds | 0, (s) => io.P2RD(s, 'p'));
}, (io, o) => { for (const p of o.paths || []) io.arr(p, 'boundary', p.numBoundary | 0, (b) => io.H(4, b, 'h')); });

ent(T.VIEWPORT, (io, o) => {
  io.P3BD(o, 'center'); io.BD(o, 'width'); io.BD(o, 'height');
  io.P3BD(o, 'target'); io.P3BD(o, 'dir'); io.BD(o, 'twist'); io.BD(o, 'viewHeight'); io.BD(o, 'lens'); io.BD(o, 'frontClip'); io.BD(o, 'backClip');
  io.BD(o, 'snapAngle'); io.P2RD(o, 'viewCenter'); io.P2RD(o, 'snapBase'); io.P2RD(o, 'snapSpacing'); io.P2RD(o, 'gridSpacing'); io.BS(o, 'circleZoom');
  if (!io.dec) o.numFrozen = (o.frozen || []).length;
  io.BL(o, 'numFrozen'); io.BL(o, 'status'); io.TV(o, 'styleSheet'); io.RC(o, 'renderMode'); io.B(o, 'ucsAtOrigin'); io.B(o, 'ucsPerVp');
  io.P3BD(o, 'ucsOrigin'); io.P3BD(o, 'ucsX'); io.P3BD(o, 'ucsY'); io.BD(o, 'ucsElevation'); io.BS(o, 'ucsOrtho');
}, (io, o) => {
  io.arr(o, 'frozen', o.numFrozen | 0, (f) => io.H(5, f, 'h'));
  io.H(5, o, 'clip'); io.H(5, o, 'vpEntHeader'); io.H(5, o, 'namedUcs'); io.H(5, o, 'baseUcs');
});

// ---- nesneler
const control = (type, extra) => obj(type, (io, o) => { io.BL(o, 'num'); if (type === T.DIMSTYLE_CONTROL) io.RC(o, 'numMore'); }, (io, o) => {
  objectHandles(io, o);
  io.arr(o, 'entries', o.num | 0, (e) => io.H(2, e, 'h'));
  if (extra) extra(io, o);
  if (type === T.DIMSTYLE_CONTROL) io.arr(o, 'more', o.numMore | 0, (e) => io.H(5, e, 'h'));
}, 'control');
control(T.BLOCK_CONTROL, (io, o) => { io.H(3, o, 'modelSpace'); io.H(3, o, 'paperSpace'); });
control(T.LAYER_CONTROL); control(T.STYLE_CONTROL);
control(T.LTYPE_CONTROL, (io, o) => { io.H(3, o, 'byblock'); io.H(3, o, 'bylayer'); });
control(T.VIEW_CONTROL); control(T.UCS_CONTROL); control(T.VPORT_CONTROL); control(T.APPID_CONTROL);
control(T.DIMSTYLE_CONTROL); control(T.VX_CONTROL);

obj(T.LAYER, (io, o) => { tableCommon(io, o); io.BS(o, 'flags'); io.CMC(o, 'color'); },
  (io, o) => { tableHandles(io, o); io.H(5, o, 'plotstyle'); io.H(5, o, 'ltype'); }, 'table');
obj(T.STYLE, (io, o) => {
  tableCommon(io, o); io.B(o, 'vertical'); io.B(o, 'shapeFile'); io.BD(o, 'fixedHeight'); io.BD(o, 'widthFactor');
  io.BD(o, 'oblique'); io.RC(o, 'generation'); io.BD(o, 'lastHeight'); io.TV(o, 'font'); io.TV(o, 'bigFont');
}, tableHandles, 'table');
obj(T.LTYPE, (io, o) => {
  tableCommon(io, o); io.TV(o, 'desc'); io.BD(o, 'patternLen'); io.RC(o, 'align');
  if (!io.dec) o.numDashes = (o.dashes || []).length;
  io.RC(o, 'numDashes');
  io.arr(o, 'dashes', o.numDashes | 0, (d) => { io.BD(d, 'len'); io.BS(d, 'shape'); io.RD(d, 'dx'); io.RD(d, 'dy'); io.BD(d, 'scale'); io.BD(d, 'rot'); io.BS(d, 'flags'); });
  io.bytes(o, 'strings', 256);
}, (io, o) => { tableHandles(io, o); for (const d of o.dashes || []) io.H(5, d, 'styleH'); }, 'table');
obj(T.APPID, (io, o) => { tableCommon(io, o); io.RC(o, 'unknown'); }, tableHandles, 'table');
obj(T.BLOCK_HEADER, (io, o) => {
  tableCommon(io, o); io.B(o, 'anon'); io.B(o, 'hasAttribs'); io.B(o, 'isXref'); io.B(o, 'overlaid'); io.B(o, 'loaded');
  io.P3BD(o, 'base'); io.TV(o, 'xrefPath');
  if (io.dec) { let n = 0; while (io.r.RC()) n++; o.numInserts = n; } else { for (let i = 0; i < (o.inserts || []).length; i++) io.w.RC(1); io.w.RC(0); o.numInserts = (o.inserts || []).length; }
  io.TV(o, 'desc'); io.BL(o, 'previewSize');
  if (io.dec) { io.r.pos += (o.previewSize | 0) * 8; }
}, (io, o) => {
  tableHandles(io, o);
  io.H(3, o, 'blockEnt');
  if (!o.isXref && !o.overlaid) { io.H(4, o, 'firstEnt'); io.H(4, o, 'lastEnt'); }
  io.H(3, o, 'endblkEnt');
  io.arr(o, 'inserts', o.numInserts | 0, (e) => io.H(4, e, 'h'));
  io.H(5, o, 'layout');
}, 'table');

// DIMSTYLE (R2000): alan sırası başlık değişkenlerindeki ölçü bloğuyla aynıdır
export const DIMSTYLE_FIELDS = [
  ['TV', 'DIMPOST', 3], ['TV', 'DIMAPOST', 4],
  ['BD', 'DIMSCALE', 40], ['BD', 'DIMASZ', 41], ['BD', 'DIMEXO', 42], ['BD', 'DIMDLI', 43], ['BD', 'DIMEXE', 44], ['BD', 'DIMRND', 45],
  ['BD', 'DIMDLE', 46], ['BD', 'DIMTP', 47], ['BD', 'DIMTM', 48],
  ['B', 'DIMTOL', 71], ['B', 'DIMLIM', 72], ['B', 'DIMTIH', 73], ['B', 'DIMTOH', 74], ['B', 'DIMSE1', 75], ['B', 'DIMSE2', 76],
  ['BS', 'DIMTAD', 77], ['BS', 'DIMZIN', 78], ['BS', 'DIMAZIN', 79],
  ['BD', 'DIMTXT', 140], ['BD', 'DIMCEN', 141], ['BD', 'DIMTSZ', 142], ['BD', 'DIMALTF', 143], ['BD', 'DIMLFAC', 144], ['BD', 'DIMTVP', 145],
  ['BD', 'DIMTFAC', 146], ['BD', 'DIMGAP', 147], ['BD', 'DIMALTRND', 148],
  ['B', 'DIMALT', 170], ['BS', 'DIMALTD', 171], ['B', 'DIMTOFL', 172], ['B', 'DIMSAH', 173], ['B', 'DIMTIX', 174], ['B', 'DIMSOXD', 175],
  ['CMC', 'DIMCLRD', 176], ['CMC', 'DIMCLRE', 177], ['CMC', 'DIMCLRT', 178],
  ['BS', 'DIMADEC', 179], ['BS', 'DIMDEC', 271], ['BS', 'DIMTDEC', 272], ['BS', 'DIMALTU', 273], ['BS', 'DIMALTTD', 274], ['BS', 'DIMAUNIT', 275],
  ['BS', 'DIMFRAC', 276], ['BS', 'DIMLUNIT', 277], ['BS', 'DIMDSEP', 278], ['BS', 'DIMTMOVE', 279], ['BS', 'DIMJUST', 280],
  ['B', 'DIMSD1', 281], ['B', 'DIMSD2', 282], ['BS', 'DIMTOLJ', 283], ['BS', 'DIMTZIN', 284], ['BS', 'DIMALTZ', 285], ['BS', 'DIMALTTZ', 286],
  ['B', 'DIMUPT', 288], ['BS', 'DIMATFIT', 289], ['BS', 'DIMLWD', 371], ['BS', 'DIMLWE', 372],
];
obj(T.DIMSTYLE, (io, o) => {
  tableCommon(io, o);
  for (const [t, k] of DIMSTYLE_FIELDS) io[t](o, k);
  io.B(o, 'flag0');
}, (io, o) => { tableHandles(io, o); io.H(5, o, 'DIMTXSTY'); io.H(5, o, 'DIMLDRBLK'); io.H(5, o, 'DIMBLK'); io.H(5, o, 'DIMBLK1'); io.H(5, o, 'DIMBLK2'); }, 'table');
obj(T.VPORT, (io, o) => {
  tableCommon(io, o);
  io.BD(o, 'viewHeight'); io.BD(o, 'aspect'); io.P2RD(o, 'center'); io.P3BD(o, 'target'); io.P3BD(o, 'dir'); io.BD(o, 'twist');
  io.BD(o, 'lens'); io.BD(o, 'frontClip'); io.BD(o, 'backClip');
  io.B(o, 'vm0'); io.B(o, 'vm1'); io.B(o, 'vm2'); io.B(o, 'vm3'); // VIEWMODE 4 bit
  io.RC(o, 'renderMode');
  io.P2RD(o, 'lowerLeft'); io.P2RD(o, 'upperRight');
  io.B(o, 'ucsFollow'); io.BS(o, 'circleZoom'); io.B(o, 'fastZoom'); io.BB(o, 'ucsIcon'); io.B(o, 'gridOn'); io.P2RD(o, 'gridSpacing');
  io.B(o, 'snapOn'); io.B(o, 'snapStyle'); io.BS(o, 'snapIso'); io.BD(o, 'snapRot'); io.P2RD(o, 'snapBase'); io.P2RD(o, 'snapSpacing');
  io.B(o, 'unknownBit'); io.B(o, 'ucsPerVp'); io.P3BD(o, 'ucsOrigin'); io.P3BD(o, 'ucsX'); io.P3BD(o, 'ucsY'); io.BD(o, 'ucsElevation'); io.BS(o, 'ucsOrtho');
}, (io, o) => { tableHandles(io, o); io.H(5, o, 'baseUcs'); io.H(5, o, 'namedUcs'); }, 'table');

function dictData(io, o) {
  if (!io.dec) o.num = (o.items || []).length;
  io.BL(o, 'num'); io.BS(o, 'cloning'); io.RC(o, 'hardOwner');
  io.arr(o, 'items', o.num | 0, (it) => io.TV(it, 'name'));
}
function dictHandles(io, o) { objectHandles(io, o); for (const it of o.items || []) io.H(it.hard ? 3 : 2, it, 'h'); }
obj(T.DICTIONARY, dictData, dictHandles);
obj('ACDBDICTIONARYWDFLT', dictData, (io, o) => { dictHandles(io, o); io.H(5, o, 'default'); });
obj('ACDBPLACEHOLDER');
// Ü2.4: IMAGE ve WIPEOUT aynı yapıdadır (WIPEOUT'ta tanım / reaktör tutamacı 0)
for (const t of ['IMAGE', 'WIPEOUT']) ent(t, (io, o) => {
  io.BL(o, 'classVersion'); io.P3BD(o, 'ins'); io.P3BD(o, 'u'); io.P3BD(o, 'v'); io.P2RD(o, 'size'); io.BS(o, 'props'); io.B(o, 'clipping');
  io.RC(o, 'brightness'); io.RC(o, 'contrast'); io.RC(o, 'fade'); io.BS(o, 'clipType');
  if ((o.clipType | 0) !== 1) io.BL(o, 'numVerts'); else o.numVerts = 2;
  io.arr(o, 'verts', o.numVerts | 0, (p) => io.P2RD(p, 'p'));
}, (io, o) => { io.H(5, o, 'def'); io.H(3, o, 'reactor'); });
obj('IMAGEDEF', (io, o) => { io.BL(o, 'classVersion'); io.P2RD(o, 'size'); io.TV(o, 'path'); io.B(o, 'loaded'); io.RC(o, 'units'); io.P2RD(o, 'pixel'); });
obj('IMAGEDEF_REACTOR', (io, o) => { io.BL(o, 'classVersion'); });
obj('RASTERVARIABLES', (io, o) => { io.BL(o, 'classVersion'); io.BS(o, 'frame'); io.BS(o, 'quality'); io.BS(o, 'units'); });
obj('WIPEOUTVARIABLES', (io, o) => { io.BS(o, 'frame'); });
obj('DICTIONARYVAR', (io, o) => { io.RC(o, 'schema'); io.TV(o, 'value'); });
obj(T.XRECORD, (io, o) => {
  io.BL(o, 'numBytes'); io.bytes(o, 'data', o.numBytes | 0); io.BS(o, 'cloning');
}, (io, o) => {
  objectHandles(io, o);
  if (io.dec) { o.objids = []; while (io.hr.pos < (o._hEnd ?? 0) - 8) { try { o.objids.push(io.hr.H().value); } catch { break; } } } else for (const h of o.objids || []) io.hw.H(5, h);
});
const plotData = (io, o) => {
  io.TV(o, 'pageName'); io.TV(o, 'printer'); io.BS(o, 'plotFlags');
  io.BD(o, 'mLeft'); io.BD(o, 'mBottom'); io.BD(o, 'mRight'); io.BD(o, 'mTop'); io.BD(o, 'paperW'); io.BD(o, 'paperH');
  io.TV(o, 'paperSize'); io.P2BD(o, 'plotOrigin'); io.BS(o, 'paperUnits'); io.BS(o, 'plotRotation'); io.BS(o, 'plotType');
  io.P2BD(o, 'winMin'); io.P2BD(o, 'winMax'); io.TV(o, 'plotView'); io.BD(o, 'realUnits'); io.BD(o, 'drawUnits');
  io.TV(o, 'styleSheet'); io.BS(o, 'scaleType'); io.BD(o, 'scaleFactor'); io.P2BD(o, 'paperImageOrigin');
};
obj('PLOTSETTINGS', plotData);
// SORTENTSTABLE: sıra tutamaçları ana bit akışındadır (kod 0), nesneler tutamaç akışında (ODA Open Design Specification)
obj('SORTENTSTABLE', (io, o) => {
  io.BL(o, 'num');
  if (io.dec) { o.sorts = []; for (let i = 0; i < o.num; i++) o.sorts.push({ h: io.r.H().value }); } else for (const s of o.sorts) io.w.H(0, s.h);
}, (io, o) => { objectHandles(io, o); io.H(4, o, 'blockOwner'); if (io.dec) o.ents = Array.from({ length: Math.min(o.num, o.sorts.length) }, () => ({})); for (const e of o.ents) io.H(4, e, 'h'); });
obj('LAYOUT', (io, o) => {
  plotData(io, o);
  io.TV(o, 'name'); io.BS(o, 'tab'); io.BS(o, 'flags'); io.P3BD(o, 'ucsOrigin'); io.P2RD(o, 'limMin'); io.P2RD(o, 'limMax');
  io.P3BD(o, 'insBase'); io.P3BD(o, 'ucsX'); io.P3BD(o, 'ucsY'); io.BD(o, 'elevation'); io.BS(o, 'orthoType');
  io.P3BD(o, 'extMin'); io.P3BD(o, 'extMax');
}, (io, o) => { objectHandles(io, o); io.H(4, o, 'blockRecord'); io.H(4, o, 'viewport'); io.H(5, o, 'baseUcs'); io.H(5, o, 'namedUcs'); });

/** Bir nesneyi baştan sona çöz (sınama/teşhis): bytes, MS'nin başladığı konum → {type, handle, o, dataBits, bitsize, handleEnd} */
export function decodeObject(bytes, loc, typeOf) {
  let size = 0, shift = 0, i = loc;
  for (;;) { const w = bytes[i] | (bytes[i + 1] << 8); i += 2; size += (w & 0x7FFF) * 2 ** shift; shift += 15; if (!(w & 0x8000)) break; }
  const base = i * 8;
  const r = new BitReader(bytes, base);
  const type = r.BS(); const bitsize = r.RL(); const handle = r.H().value;
  const key = typeOf ? typeOf(type) : type;
  const spec = SPECS[key];
  const o = { _hc: [] };
  if (!spec) return { type, key, handle, bitsize, size, o: null };
  const hr = new BitReader(bytes, base + bitsize);
  o._hEnd = base + size * 8;
  const io = new Dec(r, hr);
  if (spec.kind === 'entity') entityCommon(io, o); else objectCommon(io, o);
  spec.data(io, o);
  const dataBits = r.pos - base;
  if (spec.kind === 'entity') entityHandles(io, o);
  spec.handles(io, o);
  return { type, key, handle, bitsize, size, o, dataBits, handleEnd: hr.pos - base, kind: spec.kind };
}
