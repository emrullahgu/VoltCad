// AutoCAD R12 (AC1009) ASCII DXF yazıcı — tüm AutoCAD / BricsCAD / ZWCAD / DraftSight sürümleri açar.
// Doğal yazılan: LINE, CIRCLE, ARC, POLYLINE (bulge), TEXT, POINT, SOLID, 3DFACE, INSERT(+ATTRIB), ATTDEF
// Patlatılarak (çizgi + yazı) yazılan: MTEXT, ELLIPSE, SPLINE, HATCH sınırı, DIMENSION, LEADER, MLEADER, TABLE
import { textSizeOf } from './props/current.js';
import { polyWidths } from './dxf/polywidth.js';
import { fillQuads } from './fillquads.js';
import { nearestAci } from './colors.js';
import { layerAci } from './dxf/tableprops.js';
import { tess, I, fullTessPass } from './geometry.js';
import { hatchSegments } from './pdf.js';
import { staticBlockFor, allStateRefs } from './symbols.js';
import { isTilted } from './ocs.js';
import { drawingLimits } from './plot/plotcalc.js';
import { writeR12Mesh } from './dxf/r12poly.js'; // dosya uyumu: çokgen ağı / çok yüzlü ağ
import { r12Tables, r12TableRecords, unusedBlocks, R12_UNIT_NOTE, isHidden, R12_HIDDEN_LAYER } from './dxf/r12tables.js';
import { registry as EXT, blockWriteInfo } from './ext-api.js';

const R2D = 180 / Math.PI;
const enc = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7e]/g, (c) => '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
const num = (v) => { const n = Number(v) || 0; return Number.isInteger(n) ? n.toFixed(1) : String(+n.toPrecision(15)); };

class W {
  constructor() { this.out = []; }
  g(code, v) { this.out.push(String(code).padStart(3, ' '), typeof v === 'number' ? num(v) : String(v)); }
  i(code, v) { this.out.push(String(code).padStart(3, ' '), String(Math.round(v)).padStart(6, ' ')); }
  s(code, v) { this.out.push(String(code).padStart(3, ' '), enc(v)); }
  toString() { return this.out.join('\r\n') + '\r\n'; }
}

function colorCode(e) {
  const ci = e.colorIndex;
  if (ci === 0) return 0;
  if (ci >= 1 && ci <= 255) return ci;
  if (e._hex) return nearestAci(e._hex);
  if (ci > 256 && e.color != null && e.color >= 0) return nearestAci('#' + (e.color & 0xffffff).toString(16).padStart(6, '0'));
  return 256;
}

function common(w, type, e, layerOverride) {
  w.g(0, type);
  w.s(8, w.hide || (layerOverride ?? e.layer ?? '0')); // hide: gizli nesnenin dondurulmuş katmanı
  const lt = w.T?.entity(e);
  if (lt) w.s(6, lt);
  const c = colorCode(e);
  if (c !== 256) w.i(62, c);
}

function extr(w, e) {
  const z = e.extrusionDirection;
  if (isTilted(z)) { w.g(210, z.x); w.g(220, z.y); w.g(230, z.z); } else if (z && z.z < -0.5) { w.g(210, 0); w.g(220, 0); w.g(230, -1); }
}

/** 3B kalınlık (39): LINE, CIRCLE, ARC, POLYLINE — ekstrüzyon yönünde yükseltme */
function thick(w, e) { if (e.thickness) w.g(39, e.thickness); }

function writePolyline(w, e, verts, closed, flag3d = false) {
  common(w, 'POLYLINE', e);
  if (!flag3d) thick(w, e);
  w.i(66, 1); w.g(10, 0); w.g(20, 0); w.g(30, e.elevation || 0);
  w.i(70, (closed ? 1 : 0) | (flag3d ? 8 | ((e.flag || 0) & 4) : 0) | (!flag3d && e.flag & 128 ? 128 : 0)); // 128: çizgi tipi köşelerden kesintisiz geçer
  if (flag3d && e.flag & 4 && e.smoothType) w.i(75, e.smoothType);
  const W = flag3d ? {} : polyWidths(e, verts);
  if (W.constant) { w.g(40, W.constant); w.g(41, W.constant); }
  extr(w, e);
  for (const [i, v] of verts.entries()) {
    common(w, 'VERTEX', e);
    w.g(10, v.x); w.g(20, v.y); w.g(30, flag3d ? v.z || 0 : e.elevation || 0);
    if (W.per) { w.g(40, W.per[i][0]); w.g(41, W.per[i][1]); }
    if (v.bulge) w.g(42, v.bulge);
    if (flag3d) w.i(70, 32 | ((v.flag || 0) & 24)); // 8 / 16: uydurma köşesi, çerçeve noktası
  }
  common(w, 'SEQEND', e);
}

/** Yazı stili (7) ve ters / baş aşağı bayrağı (71) */
function textStyle(w, t) {
  const st = t.styleName && w.T?.style(t.styleName);
  if (st) w.s(7, st);
  if (t.generationFlag) w.i(71, t.generationFlag);
}

function writeText(w, e, t, layer) {
  common(w, 'TEXT', e, layer);
  const el = t.startPoint.z || 0; // yazının kotu
  const ha = t.halign || 0, va = t.valign || 0;
  w.g(10, t.startPoint.x); w.g(20, t.startPoint.y); w.g(30, el);
  w.g(40, t.textHeight || 2.5);
  w.s(1, t.text);
  if (t.rotation) w.g(50, t.rotation * R2D);
  if (t.xScale && t.xScale !== 1) w.g(41, t.xScale);
  if (t.obliqueAngle) w.g(51, t.obliqueAngle * R2D); // eğiklik (derece)
  textStyle(w, t);
  if (ha) w.i(72, ha);
  if (ha || va) { const p = t.endPoint && (t.endPoint.x || t.endPoint.y) ? t.endPoint : t.startPoint; w.g(11, p.x); w.g(21, p.y); w.g(31, el); }
  if (va) w.i(73, va);
  extr(w, t);
}

/** İlkel öğelerden (tesselasyon) yazım — karmaşık varlıklar için */
function writeExploded(w, e, blocks) {
  const prims = [];
  tess(e, { m: I, layer: null, color: null, blocks, depth: 0, styles: w.styles, pass: fullTessPass() }, prims); // Ü7: kayıtta açılım kesilmez
  for (const p of prims) {
    if (p.ph) continue; // u2-1-ole-fix: OLE yer tutucusu (çerçeve/etiket) gerçek geometri değil — dosyaya yazılmaz
    const pe = { layer: p.layer, colorIndex: p.color ? undefined : 256, _hex: p.color, lineType: p.lt, lineTypeScale: p.lts };
    if (p.t === 'pl') {
      if (p.point) { common(w, 'POINT', pe); w.g(10, p.pts[0]); w.g(20, p.pts[1]); w.g(30, 0); continue; }
      const verts = []; for (let i = 0; i < p.pts.length; i += 2) verts.push({ x: p.pts[i], y: p.pts[i + 1] });
      if (verts.length === 2) { common(w, 'LINE', pe); w.g(10, verts[0].x); w.g(20, verts[0].y); w.g(30, 0); w.g(11, verts[1].x); w.g(21, verts[1].y); w.g(31, 0); }
      else writePolyline(w, pe, verts, p.closed);
    } else if (p.t === 'fill') {
      if (p.hatch) {
        // desen çizgileri sınır içine kırpılarak LINE olarak yazılır (R12'de HATCH yok)
        for (const [ax, ay, bx, by] of hatchSegments(p, 1, { minStep: 0, minPeriod: 0, maxSegs: 100000 })) { common(w, 'LINE', pe); w.g(10, ax); w.g(20, ay); w.g(30, 0); w.g(11, bx); w.g(21, by); w.g(31, 0); }
      } else if (p.rings.length === 1 && p.rings[0].length > 8) {
        // dolu tek halka: üçgenlere böl (SOLID)
        const tris = earClip(p.rings[0]);
        if (tris) {
          for (const [a, b, c] of tris) { common(w, 'SOLID', pe); w.g(10, a[0]); w.g(20, a[1]); w.g(30, 0); w.g(11, b[0]); w.g(21, b[1]); w.g(31, 0); w.g(12, c[0]); w.g(22, c[1]); w.g(32, 0); w.g(13, c[0]); w.g(23, c[1]); w.g(33, 0); }
        }
      } else if (p.rings.length > 1) { // delikli / adalı / çok parçalı dolgu
        for (const q of fillQuads(p.rings)) { common(w, 'SOLID', pe); q.forEach(([x, y], k) => { w.g(10 + k, x); w.g(20 + k, y); w.g(30 + k, 0); }); }
      }
      for (const r of p.rings) {
        if (!p.hatch && r.length === 8 && p.rings.length === 1) { // dolu dörtgen => SOLID
          common(w, 'SOLID', pe);
          w.g(10, r[0]); w.g(20, r[1]); w.g(30, 0); w.g(11, r[2]); w.g(21, r[3]); w.g(31, 0);
          w.g(12, r[6]); w.g(22, r[7]); w.g(32, 0); w.g(13, r[4]); w.g(23, r[5]); w.g(33, 0);
          continue;
        }
        const verts = []; for (let i = 0; i < r.length; i += 2) verts.push({ x: r[i], y: r[i + 1] });
        writePolyline(w, pe, verts, true);
      }
    } else if (p.t === 'text') {
      const ha = { left: 0, center: 1, right: 2 }[p.ha] ?? 0;
      const va = { alphabetic: 0, bottom: 1, middle: 2, top: 3 }[p.va] ?? 0;
      writeText(w, pe, { startPoint: { x: p.x, y: p.y }, endPoint: { x: p.x, y: p.y }, textHeight: p.h, rotation: p.rot, text: p.str, styleName: p.sn, halign: ha, valign: va, xScale: Math.abs(p.wf || 1), obliqueAngle: p.wf < 0 && p.obl ? -p.obl : p.obl, generationFlag: p.wf < 0 ? 2 : 0 }, p.layer);
    }
  }
}

/** ATTRIB / ATTDEF: genişlik, eğiklik, stil ve hizalama (tanımda hizalama yazılmayınca yeni örnekler sola kayıyordu) */
function attAlign(w, t) {
  if (t.xScale && t.xScale !== 1) w.g(41, t.xScale);
  if (t.obliqueAngle) w.g(51, t.obliqueAngle * R2D);
  textStyle(w, t);
  if (t.halign) w.i(72, t.halign);
  if (t.halign || t.valign) { const p = t.endPoint && (t.endPoint.x || t.endPoint.y) ? t.endPoint : t.startPoint; w.g(11, p.x); w.g(21, p.y); w.g(31, t.startPoint.z || 0); }
  if (t.valign) w.i(74, t.valign);
  extr(w, t);
}

function writeShown(w, e, blocks, lay) {
  if (!isHidden(e)) return writeEntity(w, e, blocks);
  w.hide = lay;
  try { writeEntity(w, { ...e, isVisible: true }, blocks); } finally { w.hide = ''; }
}

function writeEntity(w, e, blocks) {
  if (e._src) return; // altlık resim DXF'e gömülemez (.vcad ile saklanır)
  if (e.type === 'OLE2FRAME' || e.type === 'OLEFRAME') return; // u2-1-ole-fix: R12'de OLE yok; taşınmış (_xf) OLE de patlatılmaz
  if (e.type === 'POLYLINE' && writeR12Mesh(w, e, common)) return;
  if (e._xf) return writeExploded(w, e, blocks);
  switch (e.type) {
    case 'LINE':
      common(w, 'LINE', e); thick(w, e);
      w.g(10, e.startPoint.x); w.g(20, e.startPoint.y); w.g(30, e.startPoint.z || 0);
      w.g(11, e.endPoint.x); w.g(21, e.endPoint.y); w.g(31, e.endPoint.z || 0);
      extr(w, e);
      return;
    case 'CIRCLE':
      common(w, 'CIRCLE', e); thick(w, e); w.g(10, e.center.x); w.g(20, e.center.y); w.g(30, e.center.z || 0); w.g(40, e.radius); extr(w, e); return;
    case 'ARC':
      common(w, 'ARC', e); thick(w, e); w.g(10, e.center.x); w.g(20, e.center.y); w.g(30, e.center.z || 0); w.g(40, e.radius);
      w.g(50, e.startAngle * R2D); w.g(51, e.endAngle * R2D); extr(w, e); return;
    case 'LWPOLYLINE': case 'POLYLINE2D':
      writePolyline(w, e, (e.vertices || []).filter((v) => !(v.flag & 16)), (e.flag & 1) === 1); return;
    case 'POLYLINE3D':
      writePolyline(w, e, e.vertices || [], (e.flag & 1) === 1, true); return;
    case 'POINT':
      common(w, 'POINT', e); thick(w, e); w.g(10, e.position.x); w.g(20, e.position.y); w.g(30, e.position.z || 0); return;
    case 'SOLID': case 'TRACE': case '3DFACE': {
      common(w, e.type === '3DFACE' ? '3DFACE' : 'SOLID', e); if (e.type !== '3DFACE') thick(w, e);
      const c4 = e.corner4 || e.corner3;
      [e.corner1, e.corner2, e.corner3, c4].forEach((p, k) => { w.g(10 + k, p.x); w.g(20 + k, p.y); w.g(30 + k, p.z || 0); });
      if (e.type === '3DFACE' && (e.flag & 15)) w.i(70, e.flag & 15); // görünmez kenar bayrakları (1,2,4,8)
      extr(w, e); return;
    }
    case 'TEXT':
      writeText(w, e, e); return;
    case 'ATTDEF': {
      common(w, 'ATTDEF', e);
      const t = typeof e.text === 'object' ? e.text : e;
      w.g(10, t.startPoint.x); w.g(20, t.startPoint.y); w.g(30, t.startPoint.z || 0); w.g(40, t.textHeight || 2.5);
      w.s(1, t.text || ''); w.s(3, e.prompt || e.tag || ''); w.s(2, e.tag || 'TAG'); w.i(70, (e.flags || 0) | (e.isVisible === false ? 1 : 0));
      if (t.rotation) w.g(50, t.rotation * R2D);
      attAlign(w, t);
      return;
    }
    case 'INSERT': {
      if (!blocks.has(e.name)) return writeExploded(w, e, blocks);
      common(w, 'INSERT', e);
      const atts = (e.attribs || []).filter((a) => a.type === 'ATTRIB');
      if (atts.length) w.i(66, 1);
      w.s(2, e.name);
      w.g(10, e.insertionPoint.x); w.g(20, e.insertionPoint.y); w.g(30, e.insertionPoint.z || 0);
      if ((e.xScale ?? 1) !== 1) w.g(41, e.xScale);
      if ((e.yScale ?? 1) !== 1) w.g(42, e.yScale);
      if ((e.zScale ?? 1) !== 1) w.g(43, e.zScale);
      if (e.rotation) w.g(50, e.rotation * R2D);
      if ((e.columnCount || 1) > 1) { w.i(70, e.columnCount); w.g(44, e.columnSpacing || 0); }
      if ((e.rowCount || 1) > 1) { w.i(71, e.rowCount); w.g(45, e.rowSpacing || 0); }
      extr(w, e);
      if (atts.length) {
        for (const a of atts) {
          const t = typeof a.text === 'object' ? a.text : a;
          common(w, 'ATTRIB', a);
          w.g(10, t.startPoint.x); w.g(20, t.startPoint.y); w.g(30, t.startPoint.z || 0); w.g(40, t.textHeight || 2.5);
          w.s(1, t.text || ''); w.s(2, a.tag || 'TAG'); w.i(70, (a.flags || 0) | (a.isVisible === false ? 1 : 0));
          if (t.rotation) w.g(50, t.rotation * R2D);
          attAlign(w, t);
        }
        common(w, 'SEQEND', e);
      }
      return;
    }
    case 'VIEWPORT': case 'XLINE': case 'RAY': case '3DSOLID': case 'REGION': case 'BODY': case 'OLE2FRAME': case 'OLEFRAME':
      if (e.type === 'REGION' && Array.isArray(e.loops)) return writeExploded(w, e, blocks); // yerel bölge (src/region.js): sınır çizgileri
      return;
    default:
      return writeExploded(w, e, blocks);
  }
}

/** Basit kulak kırpma üçgenlemesi (delik yok) */
export function earClip(ring) {
  let pts = [];
  for (let i = 0; i < ring.length; i += 2) pts.push([ring[i], ring[i + 1]]);
  if (pts.length > 2 && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) < 1e-12) pts.pop();
  if (pts.length < 3 || pts.length > 4000) return null;
  let area = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length], o = pts[0]; area += (p[0] - o[0]) * (q[1] - o[1]) - (q[0] - o[0]) * (p[1] - o[1]); }
  if (area < 0) pts.reverse();
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inTri = (p, a, b, c) => cross(a, b, p) >= -1e-12 && cross(b, c, p) >= -1e-12 && cross(c, a, p) >= -1e-12;
  const tris = [];
  let guard = pts.length * pts.length;
  while (pts.length > 3 && guard-- > 0) {
    let cut = false;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i + pts.length - 1) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
      if (cross(a, b, c) <= 1e-14) continue;
      if (pts.some((p) => p !== a && p !== b && p !== c && inTri(p, a, b, c))) continue;
      tris.push([a, b, c]); pts.splice(i, 1); cut = true; break;
    }
    if (!cut) return tris.length ? tris : null;
  }
  if (pts.length === 3) tris.push(pts);
  return tris;
}

function collectBlocks(ents, blocks, used, map = (x) => x, doc = null) {
  for (const e0 of ents) {
    const e = map(e0);
    if (e.type === 'INSERT' && !e._xf && blocks.has(e.name) && !used.has(e.name)) {
      used.add(e.name);
      if (!blockWriteInfo(blocks.get(e.name), e.name, doc)?.noEntities) collectBlocks(blocks.get(e.name).entities || [], blocks, used, map, doc);
    }
  }
}

/** @param doc CadDocument  @returns string (ASCII DXF) */
export function writeDxf(doc, view = false) {
  if (EXT.writeView && !view) return EXT.writeView(doc, () => writeDxf(doc, true)); // açık BEDIT oturumu (src/ext/blocks.js)
  const w = new W();
  w.T = r12Tables(doc); w.styles = doc.textStyles;
  // dinamik blok → duruma özel statik blok (blok tanımlarındaki eklemeler, ör. ilişkili dizi VC_ARRAY_n, dahil)
  const dynUsed = new Set();
  const dyn = (e) => (e.type === 'INSERT' && doc.blocks.get(e.name)?._vis ? (dynUsed.add(e.name), { ...e, name: staticBlockFor(doc, e) }) : e);
  const ents = doc.order.map((id) => doc.items.get(id)?.e).filter(Boolean).map(dyn);
  const ext = doc.extents(false) || [0, 0, 100, 100];
  let hidLay = ents.some(isHidden) || [...doc.blocks.values()].some((b) => b.entities?.some(isHidden)) ? R12_HIDDEN_LAYER : '';
  for (let n = 2; hidLay && doc.layers.has(hidLay) && !doc.layers.get(hidLay).frozen; n++) hidLay = `${R12_HIDDEN_LAYER}_${n}`;
  // HEADER
  if (doc.units > 0) w.s(999, R12_UNIT_NOTE + Math.round(doc.units)); // R12 başlığında birim yok: açıklama satırı (her okuyucu atlar), VoltCAD geri okur
  w.g(0, 'SECTION'); w.g(2, 'HEADER');
  w.g(9, '$ACADVER'); w.g(1, 'AC1009');
  w.g(9, '$DWGCODEPAGE'); w.g(3, 'ANSI_1254');
  if (doc.ltscale > 0) { w.g(9, '$LTSCALE'); w.g(40, doc.ltscale); }
  const ib = doc.header?.INSBASE; // BASE: R12 dosyası blok / dış başvuru olarak eklenince taban noktası
  w.g(9, '$INSBASE'); w.g(10, +ib?.x || 0); w.g(20, +ib?.y || 0); w.g(30, +ib?.z || 0);
  const ts = textSizeOf(doc) ?? doc._srcHdr?.TEXTSIZE; if (ts > 0) { w.g(9, '$TEXTSIZE'); w.g(40, ts); }
  if ([0, 2].includes(doc.header?.ATTMODE)) { w.g(9, '$ATTMODE'); w.i(70, doc.header.ATTMODE); } // 1: varsayılan
  w.g(9, '$EXTMIN'); w.g(10, ext[0]); w.g(20, ext[1]); w.g(30, 0);
  w.g(9, '$EXTMAX'); w.g(10, ext[2]); w.g(20, ext[3]); w.g(30, 0);
  const lim = drawingLimits(doc) || ext; // LIMITS (yoksa çizimin sınırları)
  w.g(9, '$LIMMIN'); w.g(10, lim[0]); w.g(20, lim[1]);
  w.g(9, '$LIMMAX'); w.g(10, lim[2]); w.g(20, lim[3]);
  w.g(0, 'ENDSEC');
  // TABLES
  w.g(0, 'SECTION'); w.g(2, 'TABLES');
  const ltAt = w.out.length; // LTYPE ve STYLE tabloları kullanım belli olunca (yazım sonunda) araya konur
  w.g(0, 'TABLE'); w.g(2, 'LAYER'); w.i(70, doc.layers.size + (hidLay && !doc.layers.has(hidLay) ? 1 : 0));
  for (const L of doc.layers.values()) {
    const aci = layerAci(L); // ikiz ACI indeksi (10, 50 …) korunur
    w.g(0, 'LAYER'); w.s(2, L.name); w.i(70, (L.frozen ? 1 : 0) | (L.locked ? 4 : 0) | (L.name.includes('|') && blockWriteInfo(null, L.name, doc) ? 48 : 0)); // 48: dış referansa bağımlı
    w.i(62, L.off ? -aci : aci); w.s(6, w.T.ltype(L.lt) || 'CONTINUOUS');
  }
  if (hidLay && !doc.layers.has(hidLay)) { w.g(0, 'LAYER'); w.s(2, hidLay); w.i(70, 1); w.i(62, 8); w.s(6, 'CONTINUOUS'); }
  w.g(0, 'ENDTAB');
  const stAt = w.out.length;
  w.g(0, 'ENDSEC');
  // BLOCKS
  const used = new Set();
  collectBlocks(ents, doc.blocks, used, dyn, doc);
  collectBlocks(unusedBlocks(doc, used, dynUsed).map((name) => dyn({ type: 'INSERT', name })), doc.blocks, used, dyn, doc); // eklemesi olmayan tanımlar da saklanır
  for (const n of dynUsed) collectBlocks(allStateRefs(doc, n), doc.blocks, used, dyn, doc); // dinamik bloğun kullanılmayan durumları
  w.g(0, 'SECTION'); w.g(2, 'BLOCKS');
  for (const name of used) {
    const b = doc.blocks.get(name);
    const bp = b.basePoint || { x: 0, y: 0, z: 0 }, xr = blockWriteInfo(b, name, doc); // dış referans: bayrak + yol, içeriksiz (dxf2004.js gibi)
    w.g(0, 'BLOCK'); w.s(8, '0'); w.s(2, name); w.i(70, xr ? xr.flags : name.startsWith('*') ? 1 : (b.entities || []).some((x) => x.type === 'ATTDEF') ? 2 : 0);
    w.g(10, bp.x); w.g(20, bp.y); w.g(30, bp.z || 0); w.s(3, name);
    if (xr?.path) w.s(1, xr.path);
    for (const be of xr?.noEntities ? [] : b.entities || []) writeShown(w, dyn(be), doc.blocks, hidLay);
    w.g(0, 'ENDBLK'); w.s(8, '0');
  }
  w.g(0, 'ENDSEC');
  // ENTITIES
  w.g(0, 'SECTION'); w.g(2, 'ENTITIES');
  for (const e of ents) writeShown(w, e, doc.blocks, hidLay);
  w.g(0, 'ENDSEC');
  w.g(0, 'EOF');
  const rec = (list) => { const r = new W(); for (const [c, v] of list) if (c >= 70 && c < 80) r.i(c, v); else if (typeof v === 'number') r.g(c, v); else r.s(c, v); return r.out; };
  const T = r12TableRecords(w.T, doc);
  w.out = [...w.out.slice(0, ltAt), ...rec(T.ltype)].concat(w.out.slice(ltAt, stAt), rec(T.style), w.out.slice(stAt));
  return w.toString();
}
