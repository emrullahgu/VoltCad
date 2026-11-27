// DXF 2004 (AC1018) yazıcı — MTEXT, LWPOLYLINE, HATCH, SPLINE, ELLIPSE, çizgi kalınlığı, gerçek renk korunur.
// İskelet (tablolar, sözlükler, yerleşimler) ezdxf ile üretilmiş şablondan gelir; bu modül kayıtları ve varlıkları ekler.
// Ölçü (DIMENSION), MLEADER, TABLE, LEADER blok/ilkel geometri olarak patlatılarak yazılır.
import { DXF2004_TEMPLATE } from './dxf-template.js';
import { nearestAci, hexToRgb, ACI } from './colors.js';
import { tess, I } from './geometry.js';
import { primsToEntities } from './modify.js';
import { staticBlockFor } from './symbols.js';
import { lwValue, LW_TABLE } from './geometry.js';

const R2D = 180 / Math.PI;
const enc = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7e]/g, (c) => '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
const num = (v) => { const n = Number(v) || 0; return Number.isInteger(n) ? n.toFixed(1) : String(+n.toPrecision(15)); };

function parseTemplate(txt) {
  const lines = txt.split(/\r?\n/);
  const out = [];
  for (let i = 0; i + 1 < lines.length; i += 2) out.push([parseInt(lines[i].trim(), 10), lines[i + 1]]);
  return out;
}

class Pairs {
  constructor() { this.a = []; }
  s(c, v) { this.a.push([c, enc(v)]); }
  raw(c, v) { this.a.push([c, String(v)]); }
  f(c, v) { this.a.push([c, num(v)]); }
  i(c, v) { this.a.push([c, String(Math.round(v))]); }
  pt(c, p, z = true) { this.f(c, p?.x || 0); this.f(c + 10, p?.y || 0); if (z) this.f(c + 20, p?.z || 0); }
}

// DXF 370 değerleri (mm*100) -> en yakın standart
function lwCode(idx) {
  const v = lwValue(idx);
  if (idx === 30) return -2;
  if (v == null) return -1;
  let best = LW_TABLE[0];
  for (const x of LW_TABLE) if (Math.abs(x - v) < Math.abs(best - v)) best = x;
  return best;
}

export function writeDxf2004(doc) {
  const P = parseTemplate(DXF2004_TEMPLATE);
  const find = (pred, from = 0) => { for (let i = from; i < P.length; i++) if (pred(P[i], i)) return i; return -1; };
  const hsIdx = find((p) => p[0] === 9 && p[1] === '$HANDSEED') + 1;
  let seed = parseInt(P[hsIdx][1], 16);
  const H = () => (seed++).toString(16).toUpperCase();

  const setHeader = (name, pairs) => {
    const i = find((p) => p[0] === 9 && p[1] === name);
    if (i < 0) return;
    let j = i + 1; while (j < P.length && P[j][0] !== 9 && P[j][0] !== 0) j++;
    P.splice(i + 1, j - i - 1, ...pairs);
  };
  const ext = doc.extents(false) || [0, 0, 100, 100];
  setHeader('$DWGCODEPAGE', [[3, 'ANSI_1254']]);
  setHeader('$INSUNITS', [[70, String(doc.units ?? 4)]]);
  setHeader('$LTSCALE', [[40, num(doc.ltscale || 1)]]);
  setHeader('$EXTMIN', [[10, num(ext[0])], [20, num(ext[1])], [30, '0.0']]);
  setHeader('$EXTMAX', [[10, num(ext[2])], [20, num(ext[3])], [30, '0.0']]);

  const tableRange = (name) => {
    const s = find((p, i) => p[0] === 0 && p[1] === 'TABLE' && P[i + 1][1] === name);
    const e = find((p) => p[0] === 0 && p[1] === 'ENDTAB', s);
    const h = P[s + 2][1];
    return { s, e, h };
  };
  const tableNames = (name) => {
    const { s, e } = tableRange(name);
    const set = new Set();
    for (let i = s + 1; i < e; i++) if (P[i][0] === 0) { const j = find((p) => p[0] === 2, i); if (j < e) set.add(P[j][1].toUpperCase()); }
    return set;
  };
  const addRecords = (name, recs) => {
    if (!recs.length) return;
    const { s, e } = tableRange(name);
    P.splice(e, 0, ...recs.flat());
    const ci = find((p) => p[0] === 70, s);
    P[ci][1] = String(+P[ci][1] + recs.length);
  };

  // ---------- Çizgi tipleri ----------
  const ltT = tableRange('LTYPE');
  const haveLt = tableNames('LTYPE');
  const usedLt = new Set();
  const scanLt = (e) => { const n = (e.lineType || '').toUpperCase(); if (n && !['BYLAYER', 'BYBLOCK', 'CONTINUOUS'].includes(n)) usedLt.add(n); };
  for (const L of doc.layers.values()) if (L.lt && !['BYLAYER', 'BYBLOCK', 'CONTINUOUS', ''].includes(L.lt)) usedLt.add(L.lt);
  const ltRecs = [];
  const ltName = (n) => (n === 'BYLAYER' ? 'ByLayer' : n === 'BYBLOCK' ? 'ByBlock' : n === 'CONTINUOUS' ? 'Continuous' : n);

  // ---------- Blok kullanımı ----------
  const ents = doc.order.map((id) => doc.items.get(id)?.e).filter(Boolean).map((e) => (e.type === 'INSERT' && doc.blocks.get(e.name)?._vis ? { ...e, name: staticBlockFor(doc, e) } : e));
  const used = [];
  const usedSet = new Set();
  const visit = (list) => {
    for (const e of list) {
      scanLt(e);
      if (e.type === 'INSERT' && !e._xf && doc.blocks.has(e.name) && !usedSet.has(e.name)) {
        usedSet.add(e.name);
        visit(doc.blocks.get(e.name).entities || []);
        used.push(e.name);
      }
    }
  };
  visit(ents);
  for (const n of usedLt) {
    if (haveLt.has(n)) continue;
    const def = doc.ltypes.get(n);
    const pat = def?.pattern || [];
    const r = [[0, 'LTYPE'], [5, H()], [330, ltT.h], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbLinetypeTableRecord'], [2, enc(n)], [70, '0'], [3, enc(def?.name || n)], [72, '65'], [73, String(pat.length)], [40, num(def?.total || 0)]];
    for (const v of pat) r.push([49, num(v)], [74, '0']);
    ltRecs.push(r);
  }
  addRecords('LTYPE', ltRecs);

  // ---------- Katmanlar ----------
  const lyT = tableRange('LAYER');
  const haveLy = tableNames('LAYER');
  const plotStyle = (() => { const i = find((p, k) => p[0] === 0 && p[1] === 'LAYER'); const j = find((p) => p[0] === 390, i); return j > 0 ? P[j][1] : null; })();
  const lyRecs = [];
  for (const L of doc.layers.values()) {
    if (haveLy.has(L.name.toUpperCase())) {
      // katman 0'ın rengini güncelle
      continue;
    }
    const hex = L.color === '#000000' ? '#ffffff' : L.color;
    const aci = nearestAci(hex);
    const r = [[0, 'LAYER'], [5, H()], [330, lyT.h], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbLayerTableRecord'], [2, enc(L.name)],
      [70, String((L.frozen ? 1 : 0) | (L.locked ? 4 : 0))], [62, String(L.off ? -aci : aci)]];
    const [rr, gg, bb] = hexToRgb(hex);
    if (ACI[aci].toLowerCase() !== hex.toLowerCase()) r.push([420, String((rr << 16) | (gg << 8) | bb)]);
    r.push([6, ltName(L.lt || 'CONTINUOUS')], [370, String(L.lw != null ? L.lw : -3)]);
    if (plotStyle) r.push([390, plotStyle]);
    lyRecs.push(r);
  }
  addRecords('LAYER', lyRecs);

  // ---------- Blok kayıtları ----------
  const brT = tableRange('BLOCK_RECORD');
  const msIdx = find((p, i) => p[0] === 2 && p[1] === '*Model_Space' && i > brT.s && i < brT.e);
  let msHandle = null;
  for (let i = msIdx; i > brT.s; i--) if (P[i][0] === 5) { msHandle = P[i][1]; break; }
  const brHandles = new Map();
  const brRecs = used.map((name) => {
    const h = H(); brHandles.set(name, h);
    return [[0, 'BLOCK_RECORD'], [5, h], [330, brT.h], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbBlockTableRecord'], [2, enc(name)], [340, '0']];
  });
  addRecords('BLOCK_RECORD', brRecs);

  // ---------- Varlık yazımı ----------
  const out = new Pairs();
  const common = (type, e, owner, sub) => {
    const h = H();
    out.raw(0, type); out.raw(5, h); out.raw(330, owner); out.raw(100, 'AcDbEntity');
    out.s(8, e.layer || '0');
    const lt = (e.lineType || '').toUpperCase();
    if (lt && lt !== 'BYLAYER') out.s(6, ltName(lt));
    const ci = e.colorIndex;
    if (ci === 0) out.i(62, 0);
    else if (ci >= 1 && ci <= 255) out.i(62, ci);
    else if (ci > 256 && e.color != null && e.color >= 0) { out.i(62, nearestAci('#' + (e.color & 0xffffff).toString(16).padStart(6, '0'))); out.i(420, e.color & 0xffffff); }
    else if (e._hex) { out.i(62, nearestAci(e._hex)); out.i(420, parseInt(e._hex.slice(1), 16)); }
    const lw = lwCode(e.lineweight);
    if (lw !== -1) out.i(370, lw);
    if (e.lineTypeScale && e.lineTypeScale !== 1) out.f(48, e.lineTypeScale);
    if (sub) out.raw(100, sub);
    return h;
  };
  const extr = (e) => { const z = e.extrusionDirection; if (z && z.z < -0.5) { out.f(210, 0); out.f(220, 0); out.f(230, -1); } };

  const textBody = (t) => {
    out.pt(10, t.startPoint); out.f(40, t.textHeight || 2.5); out.s(1, t.text ?? '');
    if (t.rotation) out.f(50, t.rotation * R2D);
    if (t.xScale && t.xScale !== 1) out.f(41, t.xScale);
    out.s(7, 'Standard');
    if (t.halign) out.i(72, t.halign);
    if (t.halign || t.valign) { const p = t.endPoint && (t.endPoint.x || t.endPoint.y) ? t.endPoint : t.startPoint; out.pt(11, p); }
  };

  function writeEnt(e, owner) {
    if (e._src) return; // altlık resim DXF'e gömülemez (.vcad ile saklanır)
    if (e._xf) return writeExploded(e, owner);
    switch (e.type) {
      case 'LINE': common('LINE', e, owner, 'AcDbLine'); out.pt(10, e.startPoint); out.pt(11, e.endPoint); return;
      case 'CIRCLE': common('CIRCLE', e, owner, 'AcDbCircle'); out.pt(10, e.center); out.f(40, e.radius); extr(e); return;
      case 'ARC': common('ARC', e, owner, 'AcDbCircle'); out.pt(10, e.center); out.f(40, e.radius); extr(e); out.raw(100, 'AcDbArc'); out.f(50, e.startAngle * R2D); out.f(51, e.endAngle * R2D); return;
      case 'ELLIPSE': common('ELLIPSE', e, owner, 'AcDbEllipse'); out.pt(10, e.center); out.pt(11, e.majorAxisEndPoint); extr(e); out.f(40, e.axisRatio); out.f(41, e.startAngle); out.f(42, e.endAngle); return;
      case 'LWPOLYLINE': case 'POLYLINE2D': {
        const v = (e.vertices || []).filter((q) => !(q.flag & 16));
        common('LWPOLYLINE', e, owner, 'AcDbPolyline');
        out.i(90, v.length); out.i(70, (e.flag & 1) ? 1 : 0);
        if (e.constantWidth) out.f(43, e.constantWidth);
        if (e.elevation) out.f(38, e.elevation);
        for (const q of v) { out.f(10, q.x); out.f(20, q.y); if (q.bulge) out.f(42, q.bulge); }
        extr(e);
        return;
      }
      case 'POLYLINE3D': {
        const ph = common('POLYLINE', e, owner, 'AcDb3dPolyline');
        out.i(66, 1); out.f(10, 0); out.f(20, 0); out.f(30, 0); out.i(70, 8 | ((e.flag & 1) ? 1 : 0));
        for (const q of e.vertices || []) { common('VERTEX', e, ph, 'AcDbVertex'); out.raw(100, 'AcDb3dPolylineVertex'); out.pt(10, q); out.i(70, 32); }
        common('SEQEND', e, ph);
        return;
      }
      case 'SPLINE': {
        const cps = e.controlPoints || [], fps = e.fitPoints || [];
        if (cps.length < 2 && fps.length < 2) return;
        common('SPLINE', e, owner, 'AcDbSpline');
        out.f(210, 0); out.f(220, 0); out.f(230, 1);
        const rational = e.weights?.length === cps.length && e.weights.some((w) => w !== 1);
        out.i(70, 8 | ((e.flag & 1) ? 1 : 0) | (rational ? 4 : 0));
        out.i(71, e.degree || 3);
        const knots = cps.length >= 2 ? (e.knots?.length === cps.length + (e.degree || 3) + 1 ? e.knots : uniformKnots(cps.length, e.degree || 3)) : [];
        out.i(72, knots.length); out.i(73, cps.length); out.i(74, fps.length);
        out.f(42, 1e-10); out.f(43, 1e-10); out.f(44, 1e-10);
        for (const k of knots) out.f(40, k);
        if (rational) for (const w of e.weights) out.f(41, w);
        for (const p of cps) out.pt(10, p);
        for (const p of fps) out.pt(11, p);
        return;
      }
      case 'POINT': common('POINT', e, owner, 'AcDbPoint'); out.pt(10, e.position); return;
      case 'SOLID': case 'TRACE': {
        common(e.type, e, owner, 'AcDbTrace');
        const c4 = e.corner4 || e.corner3;
        [e.corner1, e.corner2, e.corner3, c4].forEach((p, k) => out.pt(10 + k, p));
        extr(e); return;
      }
      case '3DFACE': {
        common('3DFACE', e, owner, 'AcDbFace');
        const c4 = e.corner4 || e.corner3;
        [e.corner1, e.corner2, e.corner3, c4].forEach((p, k) => out.pt(10 + k, p));
        return;
      }
      case 'TEXT': common('TEXT', e, owner, 'AcDbText'); textBody(e); extr(e); out.raw(100, 'AcDbText'); if (e.valign) out.i(73, e.valign); return;
      case 'MTEXT': {
        common('MTEXT', e, owner, 'AcDbMText');
        out.pt(10, e.insertionPoint); out.f(40, e.textHeight || 2.5); out.f(41, e.rectWidth || 0);
        out.i(71, e.attachmentPoint || 1); out.i(72, 1);
        const s = enc(e.text || '');
        for (let k = 0; k + 250 < s.length; k += 250) out.raw(3, s.slice(k, k + 250));
        out.raw(1, s.slice(Math.floor(Math.max(0, s.length - 1) / 250) * 250));
        out.s(7, 'Standard');
        if (e.direction && (e.direction.x || e.direction.y)) out.pt(11, e.direction); else if (e.rotation) out.f(50, e.rotation * R2D);
        if (e.lineSpacing && e.lineSpacing !== 1) { out.i(73, 1); out.f(44, e.lineSpacing); }
        return;
      }
      case 'ATTDEF': {
        const t = typeof e.text === 'object' ? e.text : e;
        common('ATTDEF', e, owner, 'AcDbText'); textBody({ ...t, text: t.text || '' }); out.raw(100, 'AcDbAttributeDefinition');
        out.s(3, e.prompt || e.tag || ''); out.s(2, e.tag || 'TAG'); out.i(70, e.flags || 0); if (t.valign) out.i(74, t.valign);
        return;
      }
      case 'INSERT': {
        if (!doc.blocks.has(e.name)) return writeExploded(e, owner);
        const atts = (e.attribs || []).filter((a) => a.type === 'ATTRIB');
        const ih = common('INSERT', e, owner, 'AcDbBlockReference');
        if (atts.length) out.i(66, 1);
        out.s(2, e.name); out.pt(10, e.insertionPoint);
        if ((e.xScale ?? 1) !== 1) out.f(41, e.xScale);
        if ((e.yScale ?? 1) !== 1) out.f(42, e.yScale);
        if ((e.zScale ?? 1) !== 1) out.f(43, e.zScale);
        if (e.rotation) out.f(50, e.rotation * R2D);
        if ((e.columnCount || 1) > 1) { out.i(70, e.columnCount); out.f(44, e.columnSpacing || 0); }
        if ((e.rowCount || 1) > 1) { out.i(71, e.rowCount); out.f(45, e.rowSpacing || 0); }
        extr(e);
        if (atts.length) {
          for (const a of atts) {
            const t = typeof a.text === 'object' ? a.text : a;
            common('ATTRIB', a, ih, 'AcDbText'); textBody({ ...t, text: t.text || '' });
            out.raw(100, 'AcDbAttribute'); out.s(2, a.tag || 'TAG'); out.i(70, a.flags || 0); if (t.valign) out.i(74, t.valign);
          }
          common('SEQEND', e, ih);
        }
        return;
      }
      case 'HATCH': return writeHatch(e, owner);
      case 'VIEWPORT': case 'XLINE': case 'RAY': case '3DSOLID': case 'REGION': case 'BODY': case 'OLE2FRAME': case 'OLEFRAME':
        return;
      default: return writeExploded(e, owner);
    }
  }

  function writeHatch(e, owner) {
    const prims = [];
    tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0 }, prims);
    const rings = prims.find((p) => p.t === 'fill')?.rings || [];
    const paths = e.boundaryPaths || [];
    if (!paths.length) return;
    common('HATCH', e, owner, 'AcDbHatch');
    out.f(10, 0); out.f(20, 0); out.f(30, 0);
    const z = e.extrusionDirection && e.extrusionDirection.z < -0.5 ? -1 : 1;
    out.f(210, 0); out.f(220, 0); out.f(230, z);
    const solid = e.solidFill === 1 || /^SOLID$/i.test(e.patternName || '');
    out.s(2, solid ? 'SOLID' : e.patternName || 'ANSI31'); out.i(70, solid ? 1 : 0); out.i(71, 0);
    out.i(91, paths.length);
    paths.forEach((bp, k) => {
      if (bp.vertices) {
        out.i(92, (bp.boundaryPathTypeFlag || 1) | 2);
        const hasB = bp.vertices.some((v) => v.bulge);
        out.i(72, hasB ? 1 : 0); out.i(73, 1); out.i(93, bp.vertices.length);
        for (const v of bp.vertices) { out.f(10, v.x); out.f(20, v.y); if (hasB) out.f(42, v.bulge || 0); }
      } else {
        // kenar tipli sınır: tesselasyondan çokgen olarak
        const r = rings[k] || [];
        out.i(92, ((bp.boundaryPathTypeFlag || 1) & ~2) | 2);
        out.i(72, 0); out.i(73, 1); out.i(93, r.length / 2);
        for (let i = 0; i < r.length; i += 2) { out.f(10, r[i]); out.f(20, r[i + 1]); }
      }
      out.i(97, 0);
    });
    out.i(75, e.hatchStyle || 0); out.i(76, 1);
    if (!solid) {
      out.f(52, ((e.patternAngle || 0) * R2D)); out.f(41, e.patternScale || 1); out.i(77, 0);
      const lines = e.definitionLines || [];
      out.i(78, lines.length);
      for (const L of lines) {
        out.f(53, L.angle * R2D); out.f(43, L.base?.x || 0); out.f(44, L.base?.y || 0); out.f(45, L.offset?.x || 0); out.f(46, L.offset?.y || 0);
        const d = L.dashLengths || [];
        out.i(79, d.length); for (const x of d) out.f(49, x);
      }
    }
    out.i(98, 0);
  }

  function writeExploded(e, owner) {
    const prims = [];
    tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0 }, prims);
    for (const x of primsToEntities(prims)) {
      if (x.colorIndex === undefined && x.color == null) x.colorIndex = 256;
      writeEnt(x, owner);
    }
  }

  // Bloklar
  const blk = new Pairs();
  const saveOut = out.a;
  for (const name of used) {
    const b = doc.blocks.get(name);
    const bh = brHandles.get(name);
    const bp = b.basePoint || { x: 0, y: 0, z: 0 };
    blk.raw(0, 'BLOCK'); blk.raw(5, H()); blk.raw(330, bh); blk.raw(100, 'AcDbEntity'); blk.s(8, '0'); blk.raw(100, 'AcDbBlockBegin');
    blk.s(2, name); blk.i(70, name.startsWith('*') ? 1 : (b.entities || []).some((x) => x.type === 'ATTDEF') ? 2 : 0); blk.pt(10, bp); blk.s(3, name); blk.raw(1, '');
    out.a = [];
    for (const be of b.entities || []) writeEnt(be, bh);
    blk.a.push(...out.a);
    blk.raw(0, 'ENDBLK'); blk.raw(5, H()); blk.raw(330, bh); blk.raw(100, 'AcDbEntity'); blk.s(8, '0'); blk.raw(100, 'AcDbBlockEnd');
  }
  out.a = saveOut;
  for (const e of ents) writeEnt(e, msHandle);

  // Bölümlere yerleştir
  const bs = find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1][1] === 'BLOCKS');
  const be = find((p) => p[0] === 0 && p[1] === 'ENDSEC', bs);
  P.splice(be, 0, ...blk.a);
  const es = find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1][1] === 'ENTITIES');
  const ee = find((p) => p[0] === 0 && p[1] === 'ENDSEC', es);
  P.splice(ee, 0, ...out.a);
  const hs = find((p) => p[0] === 9 && p[1] === '$HANDSEED') + 1;
  P[hs][1] = (seed + 1).toString(16).toUpperCase();
  return P.map(([c, v]) => `${String(c).padStart(3, ' ')}\r\n${v}`).join('\r\n') + '\r\n';
}

function uniformKnots(n, deg) {
  const k = [];
  for (let i = 0; i <= n + deg; i++) k.push(i <= deg ? 0 : i >= n ? n - deg : i - deg);
  return k;
}
