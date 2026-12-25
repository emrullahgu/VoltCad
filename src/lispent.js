// AutoLISP nesne erişimi: entget / entmod / entmake / entdel, ssget süzgeçleri, seçim kümeleri, sembol tabloları, XDATA,
// getvar / setvar ve command. Yorumlayıcı çekirdeği: src/lisp.js. Ayrıntı: docs/features/autolisp.md
//
// Nesne adı (Ename.id): sayı → belge nesnesi; "A|id|k" öznitelik, "S|id" SEQEND, "V|id|k" 3B çoklu çizgi köşesi,
// "B|blok" blok kaydı, "E|blok|k" blok içeriği, "T|TABLO|ad" tablo kaydı.
import {
  Cons, Ename, PickSet, LispError, T, truthy, asList, bool, str, int, listOf, toNum, toPoint, car, cdr, equal, show, wcmatch, sym,
} from './lisp.js';
import { cleanMText, LW_TABLE } from './geometry.js';
import { ACI, nearestAci, setLayerColor } from './colors.js';
import { DEFAULT_STYLE_FONT } from './textltype.js';
import { SYSVARS, sysvarToLisp } from './sysvars.js';
import { t } from './i18n.js';
import { lastId } from './selectobj.js';
import { polySelect } from './selectgeom.js';
import { commitBlocks, blockContains } from './block/core.js';
import { nextHandle } from './dxfident.js';
import { LISP_VARS } from './lispvars.js';
import { dimMeasure } from './lispdim.js';
import { turn } from './lispfmt.js';
import { hatchFields, hatchSettingsOf } from './hatchpat.js';
import { LIBRARY_PATTERNS } from './hatchlib.js';

const DXF_TYPE = { POLYLINE2D: 'LWPOLYLINE', POLYLINE3D: 'POLYLINE', MLEADER: 'MULTILEADER' }; // eski 2B çoklu çizgi PLINETYPE 2'deki gibi LWPOLYLINE görünür
export const dxfType = (e) => DXF_TYPE[e.type] || e.type;
const SUB = { LINE: 'AcDbLine', CIRCLE: 'AcDbCircle', ARC: 'AcDbCircle', POINT: 'AcDbPoint', TEXT: 'AcDbText', MTEXT: 'AcDbMText', INSERT: 'AcDbBlockReference', LWPOLYLINE: 'AcDbPolyline', POLYLINE2D: 'AcDbPolyline',
  POLYLINE3D: 'AcDb3dPolyline', ELLIPSE: 'AcDbEllipse', SPLINE: 'AcDbSpline', DIMENSION: 'AcDbDimension', HATCH: 'AcDbHatch', LEADER: 'AcDbLeader', SOLID: 'AcDbTrace', TRACE: 'AcDbTrace', '3DFACE': 'AcDbFace',
  RAY: 'AcDbRay', XLINE: 'AcDbXline', ATTDEF: 'AcDbText', ATTRIB: 'AcDbText', IMAGE: 'AcDbRasterImage', VIEWPORT: 'AcDbViewport' };
const c = (code, v) => new Cons(BigInt(code), v);
const i = (code, v) => new Cons(BigInt(code), BigInt(Math.trunc(Number(v) || 0)));
const p3 = (code, p) => [BigInt(code), p?.x ?? 0, p?.y ?? 0, p?.z ?? 0];
const Z = { x: 0, y: 0, z: 1 };
const attBody = (a) => (a?.text && typeof a.text === 'object' ? a.text : a); // DWG'den gelen öznitelikte yazı alanları iç nesnededir
export const up = (s) => String(s ?? '').toUpperCase().replace(/İ/g, 'I');
/** Büyük/küçük harf duyarsız ada göre Map kaydı */
export function findKey(map, name) { if (map.has(name)) return name; const n = up(name); for (const k of map.keys()) if (up(k) === n) return k; return null; }

const lwOut = (v) => (v == null || v === 29 || v === -1 ? -1 : v === 30 || v === -2 ? -2 : v === 31 || v === -3 ? -3 : v >= 0 && v < LW_TABLE.length ? LW_TABLE[v] : v);
const lwIn = (w) => { const m = { '-1': 29, '-2': 30, '-3': 31 }[w]; if (m != null) return m; const k = LW_TABLE.indexOf(w); return k >= 0 ? k : 29; };
/** Çizgi kalınlığı grubu (370): -1, -2, -3 ya da standart kalınlık; başkası ByLayer sayılmaz, reddedilir */
const lwOk = (w) => { if (![-1, -2, -3].includes(w) && !LW_TABLE.includes(w)) throw new LispError(t('geçersiz çizgi kalınlığı: {v}', { v: w })); };

function textCodes(tx, valignCode) {
  const o = [p3(10, tx.startPoint), c(40, tx.textHeight || 2.5), c(1, String(tx.text ?? '')), c(50, turn(tx.rotation || 0)), c(41, tx.xScale || 1), c(51, tx.obliqueAngle || 0), c(7, tx.styleName || 'Standard'), i(71, tx.generationFlag || 0), i(72, tx.halign), p3(11, tx.halign || tx.valign ? tx.endPoint || tx.startPoint : { x: 0, y: 0 }), p3(210, tx.extrusionDirection || Z)];
  return valignCode ? [...o, i(valignCode, tx.valign)] : o;
}
/** Uygulama adı kalıbı: tam ad, "ÖNEK*" ya da "*" (genel wcmatch kalıbı değil: korumalı yorumlayıcıda maliyeti sınırsız olurdu) */
const appMatch = (v, a) => (a.endsWith('*') ? v.startsWith(a.slice(0, -1)) : v === a);
/** XDATA (DXF çiftleri) → (-3 ("APP" (1000 . "x") …)). apps: istenen uygulama adları ("*" hepsi) */
export function xdataList(e, apps) {
  const out = [], xd = e?._pass?.xd;
  if (!xd?.length || !apps?.length) return null;
  let g = null, skip = false;
  for (let k = 0; k < xd.length; k++) {
    const [code, v] = xd[k];
    if (code === 1001) { skip = !apps.some((a) => appMatch(up(v), up(a))); if (!skip) { g = [String(v)]; out.push(g); } continue; }
    if (skip || !g) continue;
    if (code >= 1010 && code <= 1013) { g.push([BigInt(code), Number(v) || 0, Number(xd[k + 1]?.[1]) || 0, Number(xd[k + 2]?.[1]) || 0]); k += 2; continue; }
    g.push(c(code, code >= 1040 && code <= 1042 ? Number(v) : code >= 1060 ? BigInt(Math.trunc(Number(v)) || 0) : String(v)));
  }
  return out.length ? [-3n, ...out] : null;
}
/** (-3 …) grubunu nesneye yazar: verilen uygulamaların verisi değişir, boş liste siler */
function putXdata(e, group) {
  const keep = [], names = new Set(), add = [];
  for (const g of asList(cdr(group))) {
    const app = str(car(g)); names.add(up(app));
    const rows = asList(cdr(g)); if (!rows.length) continue;
    add.push([1001, app]);
    for (const r of rows) {
      const code = Number(car(r)), v = cdr(r);
      if (!(code >= 1000 && code <= 1071)) throw new LispError(t('geçersiz XDATA grubu: {code}', { code }));
      if (code >= 1010 && code <= 1013) { const q = toPoint(v); q.forEach((x, k) => add.push([code + 10 * k, String(x)])); continue; }
      const val = Array.isArray(v) ? v[0] : v;
      if (code === 1000 && String(val).length > 255) throw new LispError(t('XDATA dizesi en çok 255 karakter'));
      if (code >= 1060) { const n = toNum(val), lim = code === 1071 ? 2147483648 : 32768; if (!(Number.isInteger(n) && n >= -lim && n < lim)) throw new LispError(t('geçersiz {code} grubu değeri: {v}', { code, v: show(val) })); } // 1070: 16 bit, 1071: 32 bit tam sayı
      add.push([code, typeof val === 'string' ? val : String(toNum(val))]);
    }
  }
  let on = true;
  for (const x of e._pass?.xd || []) { if (x[0] === 1001) on = !names.has(up(x[1])); if (on) keep.push(x); }
  const xd = [...keep, ...add];
  if (JSON.stringify(xd).length > 16384 * 2) throw new LispError(t('XDATA çok büyük (nesne başına en çok 16 KB)'));
  if (xd.length) e._pass = { ...(e._pass || {}), xd }; else if (e._pass) { delete e._pass.xd; if (!Object.keys(e._pass).length) delete e._pass; }
}

/** Nesne → DXF grup listesi. o: {ename, layout, apps, owner} */
export function entToList(id, e, o = {}) {
  const out = [c(-1, o.ename || new Ename(id)), c(0, dxfType(e))];
  if (o.owner) out.push(c(330, o.owner));
  if (e.handle) out.push(c(5, e.handle));
  out.push(c(100, 'AcDbEntity'), i(67, o.layout && o.layout !== 'Model' ? 1 : 0), c(410, o.layout || 'Model'), c(8, e.layer || '0'));
  if (e.lineType && !/^bylayer$/i.test(e.lineType)) out.push(c(6, e.lineType));
  const ci = e.colorIndex;
  if (ci > 256 && e.color >= 0) { const rgb = e.color & 0xffffff; out.push(i(62, nearestAci('#' + rgb.toString(16).padStart(6, '0'))), i(420, rgb)); }
  else if (ci != null && ci !== 256 && ci <= 256 && ci >= 0) out.push(i(62, ci));
  const lw = lwOut(e.lineweight); if (lw !== -1) out.push(i(370, lw));
  if (e.lineTypeScale && e.lineTypeScale !== 1) out.push(c(48, e.lineTypeScale));
  if (e.isVisible === false) out.push(i(60, 1));
  if (SUB[e.type]) out.push(c(100, SUB[e.type]));
  if (e.thickness && !/POLYLINE/.test(e.type)) out.push(c(39, e.thickness));
  const ext = () => { const n = e.extrusionDirection; out.push(p3(210, n && (n.x || n.y || n.z) ? n : Z)); }; // dosyadan 0,0,0 gelen normal Z'dir
  switch (e.type) {
    case 'LINE': out.push(p3(10, e.startPoint), p3(11, e.endPoint)); ext(); break;
    case 'CIRCLE': out.push(p3(10, e.center), c(40, e.radius)); ext(); break;
    case 'ARC': out.push(p3(10, e.center), c(40, e.radius)); ext(); out.push(c(100, 'AcDbArc'), c(50, turn(e.startAngle)), c(51, turn(e.endAngle))); break;
    case 'POINT': out.push(p3(10, e.position)); ext(); out.push(c(50, 0)); break;
    case 'TEXT': out.push(...textCodes(e, 0), c(100, 'AcDbText'), i(73, e.valign)); break;
    case 'ATTRIB': case 'ATTDEF': {
      out.push(...textCodes(attBody(e), 0), c(100, e.type === 'ATTRIB' ? 'AcDbAttribute' : 'AcDbAttributeDefinition'));
      if (e.type === 'ATTDEF') out.push(c(3, e.prompt || ''));
      out.push(c(2, e.tag || ''), i(70, e.flags || 0), i(74, attBody(e).valign));
      break;
    }
    case 'MTEXT': {
      const s = String(e.text ?? ''); let k = 0;
      out.push(p3(10, e.insertionPoint), c(40, e.textHeight || 2.5), c(41, e.rectWidth || 0), i(71, e.attachmentPoint || 1), i(72, e.drawingDirection || 5));
      for (; k + 250 < s.length; k += 250) out.push(c(3, s.slice(k, k + 250)));
      out.push(c(1, s.slice(k)), c(7, e.styleName || 'Standard')); ext();
      out.push(p3(11, e.direction || { x: Math.cos(e.rotation || 0), y: Math.sin(e.rotation || 0) }), c(50, turn(e.direction && (e.direction.x || e.direction.y) ? Math.atan2(e.direction.y, e.direction.x) : e.rotation || 0)), i(73, 1), c(44, e.lineSpacing || 1));
      break;
    }
    case 'INSERT':
      if (e.attribs?.length) out.push(i(66, 1));
      out.push(c(2, e.name), p3(10, e.insertionPoint), c(41, e.xScale ?? 1), c(42, e.yScale ?? 1), c(43, e.zScale ?? 1), c(50, turn(e.rotation || 0)), i(70, e.columnCount || 0), i(71, e.rowCount || 0), c(44, e.columnSpacing || 0), c(45, e.rowSpacing || 0)); ext(); break;
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      const v = (e.vertices || []).filter((q) => !(q.flag & 16)), w = e.constantWidth || 0, varies = v.some((q) => q.startWidth || q.endWidth);
      out.push(i(90, v.length), i(70, e.flag & 129));
      if (!varies) out.push(c(43, w));
      out.push(c(38, e.elevation || 0), c(39, e.thickness || 0));
      for (const q of v) out.push([10n, q.x, q.y], c(40, q.startWidth ?? w), c(41, q.endWidth ?? w), c(42, q.bulge || 0));
      ext(); break;
    }
    case 'POLYLINE3D': out.push(i(66, 1), p3(10, null), i(70, 8 | (e.flag & 1))); ext(); break;
    case 'VERTEX': out.push(c(100, 'AcDbVertex'), c(100, 'AcDb3dPolylineVertex'), p3(10, e), c(40, 0), c(41, 0), c(42, 0), i(70, 32)); break;
    case 'ELLIPSE': out.push(p3(10, e.center), p3(11, e.majorAxisEndPoint)); ext(); out.push(c(40, e.axisRatio), c(41, e.startAngle), c(42, e.endAngle)); break;
    case 'SPLINE': {
      const cp = e.controlPoints || [], fp = e.fitPoints || [], kn = e.knots || [], ws = e.weights?.length === cp.length && e.weights.some((x) => x !== 1) ? e.weights : []; // ağırlıklar (41): (entmake (entget …)) kopyası eğriyi değiştirmesin
      out.push(i(70, 8 | (e.flag || 0) | (ws.length ? 4 : 0)), i(71, e.degree || 3), i(72, kn.length), i(73, cp.length), i(74, fp.length), ...kn.map((x) => c(40, x)), ...ws.map((x) => c(41, x)), ...cp.map((q) => p3(10, q)), ...fp.map((q) => p3(11, q))); break;
    }
    case 'SOLID': case 'TRACE': case '3DFACE': [e.corner1, e.corner2, e.corner3, e.corner4 || e.corner3].forEach((q, k) => out.push(p3(10 + k, q))); if (e.type === '3DFACE') out.push(i(70, e.flag)); else ext(); break;
    case 'RAY': case 'XLINE': out.push(p3(10, e.firstPoint || e.basePoint || e.position), p3(11, e.unitDirection || e.direction)); break;
    case 'LEADER': out.push(c(3, e.styleName || 'Standard'), i(71, e.arrowheadFlag ?? 1), i(76, (e.vertices || []).length), ...(e.vertices || []).map((q) => p3(10, q))); break;
    case 'DIMENSION': {
      out.push(c(2, e.name || ''), p3(10, e.definitionPoint), p3(11, e.textPoint), i(70, (e.dimensionType || 0) | 32), c(1, e.text || ''), c(3, e.styleName || 'Standard'), c(42, dimMeasure(e)));
      for (const [code, k] of [[13, 'subDefinitionPoint1'], [14, 'subDefinitionPoint2'], [15, 'centerPoint'], [16, 'arcPoint']]) if (e[k]) out.push(p3(code, e[k]));
      out.push(c(50, e.rotationAngle || 0)); break;
    }
    case 'HATCH': out.push(p3(10, null)); ext(); out.push(c(2, e.solidFill === 1 ? 'SOLID' : e.patternName || ''), i(70, e.solidFill === 1 ? 1 : 0), i(71, 0), i(91, (e.boundaryPaths || []).length), i(75, e.hatchStyle || 0), i(76, e.patternType ?? 1), c(52, e.patternAngle || 0), c(41, e.patternScale || 1)); break;
    default: break;
  }
  const xd = xdataList(e, o.apps); if (xd) out.push(xd);
  return out;
}

/** Tarama deseninin ölçeği / açısı (derece): tanım çizgileri yeniden kurulur */
export function rescaleHatch(e, ch) {
  const s = hatchSettingsOf(e, [LIBRARY_PATTERNS]);
  if (s.kind === 'solid' || s.kind === 'gradient') { if (ch.angle != null) e.patternAngle = ch.angle * Math.PI / 180; if (ch.scale) e.patternScale = ch.scale; return; }
  const f = hatchFields({ ...s, ...ch, paths: e.boundaryPaths || [], pattern: s.kind === 'pattern' ? s.drawn || s.pattern : null });
  for (const q of ['patternAngle', 'patternScale', 'numberOfDefinitionLines', 'definitionLines']) e[q] = f[q];
}
/** Türe özgü grubu değiştirilemeyen nesne: istenen değişiklik sessizce yok sayılmaz */
function refuseChanged(base, items, codes = null) {
  const own = entToList(0, base), k0 = own.findLastIndex((x) => Number(car(x)) === 100), seen = new Map(), all = (l, code) => l.filter((v) => Number(car(v)) === code);
  for (const x of own.slice(k0 + 1)) {
    const code = Number(car(x)); if (code < 0 || [6, 8, 39, 48, 60, 62, 67, 370, 410, 420].includes(code) || (codes && !codes.includes(code))) continue;
    const n = seen.get(code) || 0; seen.set(code, n + 1);
    // tek grupta sonuncusu geçerlidir (sona eklenen); yinelenen grupta (köşeler) sıra ve sayı aynı kalmalı
    const ys = all(items, code), many = all(own.slice(k0 + 1), code).length, y = many > 1 ? ys[n] : ys.at(-1);
    if ((y !== undefined && !equal(cdr(x), cdr(y), 1e-9)) || (many > 1 && ys.length > many)) throw new LispError(t('entmod: {type} nesnesinin {code} grubu değiştirilemez', { type: dxfType(base), code }));
  }
}

/** Grup kodu listesinden varlık güncelle/oluştur. base null → yeni nesne (layer: listede yoksa katman) */
export function listToEnt(list, base = null, { layer = '0' } = {}) {
  const items = asList(list).filter((x) => x != null);
  const val = (it) => (it instanceof Cons ? it.cdr : cdr(it));
  // aynı kod birden çok verilmişse sonuncusu geçerlidir: (entmod (append liste '((62 . 3))))
  const get = (code) => { const it = items.findLast((x) => Number(car(x)) === code); return it == null ? undefined : val(it); };
  const fin = (v) => { if (!Number.isFinite(v)) throw new LispError(t('sayı ya da boyut aralık dışında')); return v; }, num = (v) => fin(toNum(v)), pnt = (v) => { const q = toPoint(v); q.forEach(fin); return q; };
  const P = (code) => { const v = get(code); if (v === undefined) return undefined; const q = pnt(v); return { x: q[0], y: q[1], z: q[2] }; };
  const N = (code) => { const v = get(code); return v === undefined ? undefined : num(v); };
  const S = (code) => { const v = get(code); return v === undefined ? undefined : v == null ? '' : str(v); };
  let type = base ? base.type : up(S(0) ?? '');
  if (!base && !type) throw new LispError(t('entmake: nesne türü (0) yok'));
  if (base && S(0) && ![base.type, dxfType(base), base.type === 'POLYLINE2D' ? 'POLYLINE' : ''].includes(up(S(0)))) throw new LispError(t('entmod: nesne türü değiştirilemez ({a} → {b})', { a: dxfType(base), b: S(0) }));
  const e = base ? structuredClone(base) : { type, colorIndex: 256, layer, isVisible: true };
  const put = (o, k, v) => { if (v !== undefined) o[k] = v; };
  put(e, 'layer', S(8));
  const aci = N(62), rgb = N(420);
  if (rgb !== undefined && !(base && aci !== undefined && aci !== nearestAci('#' + ((base.color ?? 0) & 0xffffff).toString(16).padStart(6, '0')) && base.colorIndex > 256)) { e.colorIndex = 257; e.color = rgb & 0xffffff; delete e._hex; }
  else if (aci !== undefined) { if (!(aci >= 0 && aci <= 256 && Number.isInteger(aci))) throw new LispError(t('geçersiz renk: {v}', { v: aci })); e.colorIndex = aci; delete e.color; delete e._hex; }
  put(e, 'lineType', S(6)); put(e, 'lineTypeScale', N(48)); if (N(370) !== undefined && !(base && N(370) === lwOut(base.lineweight))) { lwOk(N(370)); e.lineweight = lwIn(N(370)); }
  if (e.lineTypeScale !== base?.lineTypeScale && !(e.lineTypeScale > 0)) throw new LispError(t('ölçek sıfırdan büyük olmalı'));
  if (N(60) !== undefined) e.isVisible = N(60) !== 1;
  if (N(39) !== undefined && (N(39) || base?.thickness)) e.thickness = N(39);
  const nz = (code) => { const v = P(code); if (v && (base?.extrusionDirection || v.z !== 1 || v.x || v.y)) e.extrusionDirection = v; };
  nz(210);
  const need = (code) => { if (!base && get(code) === undefined) throw new LispError(t('entmake: {type} için {code} grubu gerekli', { type, code })); };
  const textIn = (o, valign) => {
    const own = o === e;
    put(o, 'startPoint', P(10)); put(o, 'textHeight', N(40)); if (S(1) !== undefined) o.text = S(1); put(o, 'rotation', N(50)); put(o, 'xScale', N(41)); if (N(51) !== undefined && (N(51) || o.obliqueAngle)) o.obliqueAngle = N(51); put(o, 'styleName', S(7));
    if (N(71) !== undefined && (N(71) || o.generationFlag)) o.generationFlag = N(71);
    put(o, 'halign', N(72)); put(o, 'valign', N(valign)); put(o, 'endPoint', P(11));
    if (!base && own) { o.textHeight ??= 2.5; o.text ??= ''; o.rotation ??= 0; o.xScale ??= 1; o.halign ??= 0; o.valign ??= 0; o.styleName ??= 'Standard'; }
    if (!o.endPoint) o.endPoint = o.halign || o.valign ? { ...o.startPoint } : { x: 0, y: 0 };
  };
  switch (type) {
    case 'LINE': need(10); need(11); put(e, 'startPoint', P(10)); put(e, 'endPoint', P(11)); break;
    case 'CIRCLE': need(10); need(40); put(e, 'center', P(10)); put(e, 'radius', N(40)); break;
    case 'ARC': need(10); need(40); need(50); need(51); put(e, 'center', P(10)); put(e, 'radius', N(40)); put(e, 'startAngle', N(50)); put(e, 'endAngle', N(51)); break;
    case 'POINT': need(10); put(e, 'position', P(10)); break;
    case 'TEXT': need(10); need(1); textIn(e, 73); break;
    case 'ATTRIB': case 'ATTDEF': need(10); need(2); textIn(attBody(e), 74); put(e, 'tag', S(2)); put(e, 'flags', N(70)); if (type === 'ATTDEF') put(e, 'prompt', S(3)); break;
    case 'MTEXT': {
      need(10); need(1);
      put(e, 'insertionPoint', P(10)); put(e, 'textHeight', N(40)); put(e, 'rectWidth', N(41)); put(e, 'attachmentPoint', N(71)); put(e, 'styleName', S(7)); put(e, 'lineSpacing', N(44));
      if (S(1) !== undefined) e.text = items.filter((x) => Number(car(x)) === 3).map((x) => str(val(x))).join('') + S(1);
      const d0 = base && turn(base.direction && (base.direction.x || base.direction.y) ? Math.atan2(base.direction.y, base.direction.x) : base.rotation || 0);
      const dir = P(11), rot = N(50); // hangisi değiştiyse o geçerli
      if (rot !== undefined && (!base || Math.abs(turn(rot) - d0) > 1e-12 || !dir)) { e.rotation = rot; delete e.direction; } else if (dir) { e.rotation = Math.atan2(dir.y, dir.x); if (base?.direction) e.direction = dir; }
      if (!base) { e.textHeight ||= 2.5; e.rectWidth ??= 0; e.attachmentPoint ??= 1; e.rotation ??= 0; e.styleName ??= 'Standard'; }
      break;
    }
    case 'INSERT':
      need(2); need(10);
      put(e, 'name', S(2)); put(e, 'insertionPoint', P(10)); put(e, 'xScale', N(41)); put(e, 'yScale', N(42)); put(e, 'zScale', N(43)); put(e, 'rotation', N(50));
      if (N(70) !== undefined) e.columnCount = N(70) || 1; if (N(71) !== undefined) e.rowCount = N(71) || 1; put(e, 'columnSpacing', N(44)); put(e, 'rowSpacing', N(45));
      if (!base) { e.xScale ??= 1; e.yScale ??= 1; e.zScale ??= 1; e.rotation ??= 0; e.columnCount ??= 1; e.rowCount ??= 1; }
      break;
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      if (N(70) !== undefined) e.flag = ((base?.flag || 0) & ~129) | (N(70) & 129);
      const cw = N(43); if (N(38) !== undefined && (N(38) || base?.elevation)) e.elevation = N(38);
      const verts = [];
      for (const it of items) {
        const code = Number(car(it));
        if (code === 10) { const a = pnt(val(it)); verts.push({ x: a[0], y: a[1], bulge: 0 }); continue; }
        const q = verts[verts.length - 1]; if (!q) continue;
        if (code === 42) q.bulge = num(val(it)); else if (code === 40) q.startWidth = num(val(it)); else if (code === 41) q.endWidth = num(val(it));
      }
      if (verts.length) {
        const old = (base?.vertices || []).filter((q) => !(q.flag & 16));
        const w0 = base?.constantWidth || 0, eq = (a, b) => Math.abs((a ?? 0) - (b ?? 0)) < 1e-12;
        let w = cw ?? w0;
        // köşe genişlikleri (40/41) hepsi eşitse sabit genişliktir; 43 değiştiyse o geçerli
        const per = verts.filter((q) => q.startWidth != null || q.endWidth != null);
        if (per.length && !(cw !== undefined && base && !eq(cw, w0))) {
          const f = per[0].startWidth ?? per[0].endWidth ?? 0;
          if (per.length === verts.length && per.every((q) => eq(q.startWidth, f) && eq(q.endWidth, f))) { w = f || (cw ?? 0); for (const q of verts) { delete q.startWidth; delete q.endWidth; } } else w = 0;
        } else for (const q of verts) { delete q.startWidth; delete q.endWidth; }
        e.constantWidth = w;
        e.vertices = verts.map((q, k) => (old.length === verts.length ? { ...Object.fromEntries(Object.entries(old[k]).filter(([n]) => !['startWidth', 'endWidth'].includes(n))), ...q } : q));
      } else if (cw !== undefined) e.constantWidth = cw;
      if (!base) { need(10); if (verts.length < 2) throw new LispError(t('entmake: LWPOLYLINE için en az 2 köşe gerekli')); e.type = 'LWPOLYLINE'; e.flag ??= 0; }
      break;
    }
    case 'ELLIPSE': need(10); need(11); need(40); put(e, 'center', P(10)); put(e, 'majorAxisEndPoint', P(11)); put(e, 'axisRatio', N(40)); put(e, 'startAngle', N(41)); put(e, 'endAngle', N(42)); if (!base) { e.startAngle ??= 0; e.endAngle ??= 2 * Math.PI; } break;
    case 'SOLID': case 'TRACE': case '3DFACE': need(10); need(11); need(12); [10, 11, 12, 13].forEach((code, k) => put(e, 'corner' + (k + 1), P(code))); e.corner4 ??= { ...e.corner3 }; if (type === '3DFACE') put(e, 'flag', N(70)); break;
    case 'RAY': case 'XLINE': {
      need(10); need(11);
      const p = P(10), d = P(11), L = d && Math.hypot(d.x, d.y, d.z);
      if (d && !(L > 0)) throw new LispError(t('{type}: 10 (nokta) ve 11 (yön) grupları gerekli', { type }));
      if (p) e[base?.basePoint ? 'basePoint' : 'firstPoint'] = p;
      if (d) e[base?.direction ? 'direction' : 'unitDirection'] = { x: d.x / L, y: d.y / L, z: d.z / L };
      break;
    }
    case 'SPLINE': {
      const all = (code) => items.filter((x) => Number(car(x)) === code).map((x) => val(x)), pts = (code) => all(code).map((v) => { const q = pnt(v); return { x: q[0], y: q[1], z: q[2] }; });
      if (pts(10).length) e.controlPoints = pts(10); if (pts(11).length) e.fitPoints = pts(11); if (all(40).length) e.knots = all(40).map(num); if (all(41).length) e.weights = all(41).map(num);
      put(e, 'degree', N(71)); if (N(70) !== undefined) e.flag = N(70) & 7;
      if (!base && !((e.controlPoints?.length || 0) > 1 || (e.fitPoints?.length || 0) > 1)) throw new LispError(t('entmake: {type} için {code} grubu gerekli', { type, code: 10 }));
      if (!base) e.degree ??= 3;
      break;
    }
    case 'DIMENSION':
      if (!base) throw new LispError(t('entmake: desteklenmeyen tür {type}', { type }));
      put(e, 'text', S(1)); put(e, 'definitionPoint', P(10)); if (base.textPoint) put(e, 'textPoint', P(11)); put(e, 'subDefinitionPoint1', P(13)); put(e, 'subDefinitionPoint2', P(14)); if (base.centerPoint) put(e, 'centerPoint', P(15)); if (base.arcPoint) put(e, 'arcPoint', P(16)); if (N(50) !== undefined && N(50) !== (base.rotationAngle || 0)) e.rotationAngle = N(50); if (S(3)) e.styleName = S(3); break;
    case 'HATCH': {
      if (!base) throw new LispError(t('entmake: desteklenmeyen tür {type}', { type }));
      refuseChanged(base, items, [2, 70, 75]);
      const sc = N(41), an = N(52), ch = {};
      if (sc !== undefined && Math.abs(sc - (base.patternScale || 1)) > 1e-12) { if (!(sc > 0)) throw new LispError(t('ölçek sıfırdan büyük olmalı')); ch.scale = sc; }
      if (an !== undefined && Math.abs(an - (base.patternAngle || 0)) > 1e-12) ch.angle = an * 180 / Math.PI;
      if (ch.scale != null || ch.angle != null) rescaleHatch(e, ch);
      break;
    }
    default: if (!base) throw new LispError(t('entmake: desteklenmeyen tür {type}', { type })); refuseChanged(base, items);
  }
  if ((type === 'ARC' || type === 'CIRCLE') && !(e.radius > 0) && e.radius !== base?.radius) throw new LispError(t('yarıçap sıfırdan büyük olmalı'));
  { const h = attBody(e).textHeight; if (/^(TEXT|MTEXT|ATTRIB|ATTDEF)$/.test(type) && !(h > 0) && h !== (base ? attBody(base).textHeight : undefined)) throw new LispError(t('yazı yüksekliği sıfırdan büyük olmalı')); }
  /** Değişen alan aralık dışındaysa kayıt reddedilir; dosyadan gelen aykırı değer başka düzenlemeyi engellemez */
  const within = (code, k, max, o = e, b = base) => { if (o[k] !== undefined && o[k] !== b?.[k] && !(Number.isInteger(o[k]) && o[k] >= (code === 71 ? 1 : 0) && o[k] <= max)) throw new LispError(t('geçersiz {code} grubu değeri: {v}', { code, v: o[k] })); };
  if (/^(TEXT|ATTRIB|ATTDEF)$/.test(type)) {
    const o = attBody(e), b = base && attBody(base); within(72, 'halign', 5, o, b); within(type === 'TEXT' ? 73 : 74, 'valign', 3, o, b);
    if (o.xScale !== b?.xScale && !(o.xScale > 0) && o.xScale !== undefined) throw new LispError(t('ölçek sıfırdan büyük olmalı'));
  }
  if (type === 'MTEXT') within(71, 'attachmentPoint', 9);
  const zero = (q) => !!q && !(Math.hypot(q.x, q.y, q.z || 0) > 0); if (type === 'ELLIPSE' && zero(e.majorAxisEndPoint) && !zero(base?.majorAxisEndPoint)) throw new LispError(t('değer sıfırdan büyük olmalı'));
  { const neg = (o) => o?.constantWidth < 0 || !!o?.vertices?.some((q) => q.startWidth < 0 || q.endWidth < 0); if (/^(LWPOLYLINE|POLYLINE2D)$/.test(type) && neg(e) && !neg(base)) throw new LispError(t('değer negatif olamaz')); }
  if (type === 'INSERT') for (const k of ['xScale', 'yScale', 'zScale']) if (e[k] === 0 && base?.[k] !== 0) throw new LispError(t('ölçek sıfır olamaz'));
  if (type === 'ELLIPSE' && e.axisRatio !== base?.axisRatio && !(e.axisRatio > 0 && e.axisRatio <= 1 + 1e-9)) throw new LispError(t('elips eksen oranı 0 ile 1 arasında olmalı'));
  if (!base && (type === 'ARC' || type === 'CIRCLE')) e.extrusionDirection ??= { ...Z };
  for (const xd of items) if (Number(car(xd)) === -3) putXdata(e, xd); // sona eklenen -3 grubu da geçerlidir
  return e;
}

// ---------------------------------------------------------------- ssget süzgeci
const STR_CODES = new Set([0, 1, 2, 3, 6, 7, 8, 410]);
const DEFAULTS = { 62: 256n, 6: 'BYLAYER', 370: -1n, 48: 1, 60: 0n, 39: 0, 66: 0n };
const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
/** Süzgeç ağacını bir kez derler: (nesne listesi) → bool. Bozuk -4 yapısında LispError */
export function compileFilter(filter) {
  const list = asList(filter); let k = 0;
  const bad = () => { throw new LispError(t('ssget: hatalı süzgeç listesi')); };
  const value = (f) => (f instanceof Cons ? f.cdr : cdr(f));
  const group = (end) => {
    const parts = [];
    while (k < list.length) {
      const f = list[k++];
      if (Number(car(f)) !== -4) { parts.push(test(f, '=')); continue; }
      const op = up(str(value(f))).trim();
      if (op[0] === '<' && /^<(AND|OR|XOR|NOT)$/.test(op)) {
        const name = op.slice(1), sub = group(name + '>');
        if ((name === 'NOT' && sub.length !== 1) || (name === 'XOR' && sub.length !== 2) || !sub.length) bad();
        parts.push(name === 'AND' ? (x) => sub.every((g) => g(x)) : name === 'OR' ? (x) => sub.some((g) => g(x)) : name === 'NOT' ? (x) => !sub[0](x) : (x) => sub[0](x) !== sub[1](x));
      } else if (/^(AND|OR|XOR|NOT)>$/.test(op)) { if (op !== end) bad(); return parts; }
      else { if (k >= list.length) bad(); parts.push(test(list[k++], op)); }
    }
    if (end) bad();
    return parts;
  };
  const rel = (op, a, b) => {
    switch (op) {
      case '*': return true; case '=': return near(a, b); case '!=': case '/=': case '<>': return !near(a, b);
      case '<': return a < b && !near(a, b); case '<=': return a <= b || near(a, b); case '>': return a > b && !near(a, b); case '>=': return a >= b || near(a, b);
      case '&': return (Math.trunc(a) & Math.trunc(b)) !== 0; case '&=': return (Math.trunc(a) & Math.trunc(b)) === Math.trunc(b);
      default: return bad();
    }
  };
  function test(f, op) {
    const code = Number(car(f)), v = value(f);
    if (code === -3) { const apps = asList(v).map((g) => up(car(g))); return (l, e) => apps.every((a) => !!xdataList(e || l.e, [a])); }
    const ops = op.split(',').map((s) => s.trim());
    for (const o of ops) rel(o, 1, 1);
    // aynı metnin / tür adının seçenekleri: olumlu eşleşme herhangi biriyle aranır, olumsuzluk (/=, "~kalıp") sonuca bir kez uygulanır
    const ne = ['!=', '/=', '<>'].includes(op), pats = typeof v === 'string' && (code === 0 || code === 1) ? v.split(/(?<!`),/) : null;
    const alt = (vals) => pats.some((p) => { const neg = p[0] === '~', q = neg ? p.slice(1).replace(/^~/, '`~') : p; return vals.some((a) => typeof a === 'string' && wcmatch(a, q, true)) !== neg; }) !== ne;
    return (x) => {
      const vals = x.list.filter((g) => Number(car(g)) === code).map(value);
      if (!vals.length && code in DEFAULTS) vals.push(DEFAULTS[code]);
      if (code === 0 && x.e.type === 'POLYLINE2D') vals.push('POLYLINE');
      if (code === 1 && x.e.type === 'MTEXT') vals.push(cleanMText(String(x.e.text || '')));
      if (code === 2 && x.e.type !== 'INSERT' && x.e.type !== 'HATCH' && x.e.type !== 'ATTDEF') return op === '!=' || op === '/=' || op === '<>';
      if (pats && vals.length) return alt(vals);
      const one = (a) => {
        if (typeof v === 'string') { const m = typeof a === 'string' && (STR_CODES.has(code) ? wcmatch(a, v, true) : a === v); return ['!=', '/=', '<>'].includes(op) ? !m : m; }
        if (Array.isArray(v)) { const isN = (n) => typeof n === 'number' || typeof n === 'bigint'; return Array.isArray(a) && v.every((n, j) => a[j] == null || (isN(n) && isN(a[j]) && rel(ops[Math.min(j, ops.length - 1)], Number(a[j]), Number(n)))); }
        if (typeof v === 'bigint' || typeof v === 'number') return (typeof a === 'bigint' || typeof a === 'number') && rel(ops[0], Number(a), Number(v));
        return v instanceof Ename ? a instanceof Ename && a.id === v.id : false;
      };
      return vals.some(one);
    };
  }
  const all = group(null);
  return (x) => all.every((g) => g(x));
}

// ---------------------------------------------------------------- sembol tabloları
export function aciOfLayer(L) {
  if (L.aci > 0) return L.aci;
  const k = ACI.indexOf(L.color); return k > 0 ? k : nearestAci(L.color || '#ffffff');
}
const layerRec = (L) => {
  const aci = aciOfLayer(L), out = [c(0, 'LAYER'), c(2, L.name), i(70, (L.frozen ? 1 : 0) | (L.locked ? 4 : 0)), i(62, L.off ? -aci : aci)];
  if (String(ACI[aci] || '').toLowerCase() !== String(L.color || '').toLowerCase()) out.push(i(420, parseInt(String(L.color || '#ffffff').slice(1), 16)));
  out.push(c(6, !L.lt || /^continuous$/i.test(L.lt) ? 'Continuous' : L.lt), i(290, L.plot === false ? 0 : 1), i(370, L.lw ?? -3));
  return out;
};
const styleRec = (s) => [c(0, 'STYLE'), c(2, s.name), i(70, (s.shape ? 1 : 0) | (s.vertical ? 4 : 0)), c(40, s.fixedHeight || 0), c(41, s.widthFactor || 1), c(50, s.obliqueAngle || 0), i(71, s.generation || 0), c(42, s.lastHeight || 2.5), c(3, s.font || ''), c(4, s.bigFont || '')];
export const MAX_OBLIQUE = 85 * Math.PI / 180 + 1e-9;
const DEF_STYLE = { name: 'Standard', font: DEFAULT_STYLE_FONT, widthFactor: 1, fixedHeight: 0, obliqueAngle: 0, lastHeight: 2.5 };

/** Tablo → [{key, rec()}]; tanınmayan tabloda null */
export function tableRecords(doc, tbl, host) {
  switch (up(tbl)) {
    case 'LAYER': return [...doc.layers].map(([k, L]) => ({ key: L.name || k, rec: () => layerRec(L) }));
    case 'BLOCK': return [...doc.blocks].filter(([k]) => !/^\*(Model|Paper)_Space/i.test(k)).map(([k, B]) => ({ key: k, rec: () => blockRec(k, B) }));
    case 'LTYPE': { const l = [...doc.ltypes].map(([k, v]) => ({ key: v?.name || k, rec: () => ltypeRec(v?.name || k, v) })); if (!l.some((x) => up(x.key) === 'CONTINUOUS')) l.unshift({ key: 'Continuous', rec: () => ltypeRec('Continuous', null) }); return l; }
    case 'STYLE': { const l = [...(doc.textStyles?.values() || [])].filter((s) => s?.name).map((s) => ({ key: s.name, rec: () => styleRec(s) })); if (!l.some((x) => up(x.key) === 'STANDARD')) l.unshift({ key: 'Standard', rec: () => styleRec(DEF_STYLE) }); return l; }
    case 'DIMSTYLE': { const n = Object.keys(doc._dimStyles?.tbl || {}); return (n.length ? n : ['Standard']).map((k) => ({ key: k, rec: () => { const s = doc._dimStyles?.tbl?.[k] || {}; const o = [c(0, 'DIMSTYLE'), c(2, k), i(70, 0)]; for (const [code, v] of [[40, 'DIMSCALE'], [41, 'DIMASZ'], [42, 'DIMEXO'], [44, 'DIMEXE'], [140, 'DIMTXT'], [147, 'DIMGAP'], [144, 'DIMLFAC']]) if (typeof s[v] === 'number') o.push(c(code, s[v])); if (s.DIMDEC != null) o.push(i(271, s.DIMDEC)); return o; } })); }
    case 'APPID': return [...host.appids()].map((n) => ({ key: n, rec: () => [c(0, 'APPID'), c(2, n), i(70, 0)] }));
    case 'UCS': case 'VIEW': case 'VPORT': return [];
    default: return null;
  }
}
const blockRec = (k, B) => {
  const o = [c(0, 'BLOCK'), c(2, k), i(70, (/^\*/.test(k) ? 1 : 0) | ((B.entities || []).some((x) => x?.type === 'ATTDEF' && !(x.flags & 2)) ? 2 : 0) | (B.xref || B._xref ? 4 : 0)), p3(10, B.basePoint)];
  if (B.entities?.length) o.push(c(-2, new Ename(`E|${k}|0`)));
  if (B.description) o.push(c(4, B.description));
  return o;
};
const ltypeRec = (n, v) => { const p = v?.pattern || v?.dashes || (Array.isArray(v) ? v : []), d = Array.isArray(p) ? p.filter((x) => typeof x === 'number') : []; return [c(0, 'LTYPE'), c(2, n), i(70, 0), c(3, v?.desc || v?.description || ''), i(72, 65), i(73, d.length), c(40, d.reduce((s, x) => s + Math.abs(x), 0)), ...d.map((x) => c(49, x))]; };

/** Yeni katman, geri alınabilir: U katmanı (üstünde nesne kalmadıysa) ve etkin katman seçimini eski hâline getirir */
export function newLayer(doc, host, name) {
  const ed = host?.editor, prev = ed?.currentLayer, L = doc.addLayer(name), show = () => { host?.app?.onLayers?.(); };
  doc.commit(t('Yeni katman'), [], {
    undo: () => { if ([...doc.items.values()].some((it) => it.e.layer === name)) return; doc.layers.delete(name); if (ed?.currentLayer === name) ed.currentLayer = prev !== name && doc.layers.has(prev) ? prev : '0'; show(); },
    redo: () => { if (!doc.layers.has(name)) doc.layers.set(name, L); show(); },
  });
  return L;
}

/** Katman özelliğini tek geri alma adımıyla değiştirir */
export function commitLayer(doc, host, label, L, fn) {
  const before = { ...L };
  try { fn(L); } catch (err) { for (const k of Object.keys(L)) if (!(k in before)) delete L[k]; Object.assign(L, before); throw err; } // yarım kalan değişiklik bırakma
  const after = { ...L };
  const set = (o) => { for (const k of Object.keys(L)) if (!(k in o)) delete L[k]; Object.assign(L, o); host.app?.onLayers?.(); host.app?.renderer?.request?.(); };
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  doc.commit(label, [], { undo: () => set(before), redo: () => set(after) });
  host.app?.onLayers?.(); host.app?.renderer?.request?.();
}

// ---------------------------------------------------------------- kurulum
export function installEntityFns(ip) {
  const host = ip.host || {};
  const d = (n, f) => ip.def(n, f);
  const doc = () => host.doc;
  const apps = new Set(['ACAD']);
  const hosts = { appids: () => { for (const it of doc().items.values()) for (const x of it.e._pass?.xd || []) if (x[0] === 1001) apps.add(String(x[1])); return apps; } };
  const layoutName = ip.layoutName = () => 'Model';
  const errno = (n) => ip.sysvars.set('ERRNO', BigInt(n));
  const noTables = () => { if (host.noTableWrites) throw new LispError(t('Korumalı LISP: tablo kaydı oluşturulamaz')); };
  const locked = (it) => { if (doc().isLocked?.(it)) throw new LispError(t('nesne kilitli katmanda: {layer}', { layer: it.e.layer })); };

  /** Tablo başvuruları: katman adı var olan kayda bağlanır (AutoCAD harf ayırmaz), yüklü olmayan çizgi tipi / yazı stili reddedilir; kâğıt uzayına yazılmaz */
  const checked = (l, base = null, o = {}) => {
    const e = listToEnt(l, base, o), D = doc(), tx = attBody(e), bx = base ? attBody(base) : {};
    for (const x of asList(l)) if (x instanceof Cons && ((Number(x.car) === 67 && Number(x.cdr) === 1) || (Number(x.car) === 410 && up(String(x.cdr)) !== 'MODEL'))) throw new LispError(t('LISP yalnız model uzayına yazar'));
    if (e.layer !== base?.layer) { const k = findKey(D.layers, e.layer); if (k != null) e.layer = k; else if (!e.layer || /[<>/\\":;?*|,=`]/.test(e.layer)) throw new LispError(t('geçersiz katman adı: {name}', { name: e.layer })); }
    if (e.lineType && e.lineType !== base?.lineType) { const u = up(e.lineType); if (!/^(BYLAYER|BYBLOCK|CONTINUOUS)$/.test(u) && !D.ltypes.has(u)) throw new LispError(t('çizgi tipi yüklü değil: {name}', { name: e.lineType })); e.lineType = u === 'BYLAYER' ? '' : u; }
    if (tx.styleName && tx.styleName !== bx.styleName && /TEXT|ATTRIB|ATTDEF/.test(e.type) && up(tx.styleName) !== 'STANDARD') { const st = D.textStyles.get(up(tx.styleName)); if (!st) throw new LispError(t('yazı stili yok: {name}', { name: tx.styleName })); tx.styleName = st.name || tx.styleName; }
    return e;
  };

  /** Ename → {kind, …}; silinmiş / bulunamayan → null */
  const resolve = ip.resolveEname = (en) => {
    if (!(en instanceof Ename)) throw new LispError(t('hatalı nesne adı: {x}', { x: show(en) }));
    const id = en.id, D = doc();
    if (typeof id !== 'string') { const it = D.items.get(id); return it ? { kind: 'item', it, e: it.e, id } : null; }
    const [k, a, b] = [id[0], id.slice(2, id.lastIndexOf('|') > 1 ? id.lastIndexOf('|') : undefined), id.slice(id.lastIndexOf('|') + 1)];
    if (k === 'A' || k === 'S' || k === 'V') {
      const own = Number(k === 'S' ? b : a), it = D.items.get(own); if (!it) return null;
      if (k === 'S') return { kind: 'seqend', it, e: { type: 'SEQEND', layer: it.e.layer } };
      const e = k === 'A' ? it.e.attribs?.[Number(b)] : it.e.vertices?.[Number(b)];
      return e ? { kind: k === 'A' ? 'attrib' : 'vertex', it, k: Number(b), e: k === 'A' ? { ...e, type: 'ATTRIB' } : { ...e, type: 'VERTEX', layer: it.e.layer } } : null;
    }
    if (k === 'B') { const n = id.slice(2), B = D.blocks.get(n); return B ? { kind: 'block', name: n, B } : null; }
    if (k === 'E') { const B = D.blocks.get(a), e = B?.entities?.[Number(b)]; return e ? { kind: 'blockent', name: a, B, k: Number(b), e } : null; }
    if (k === 'D') return ip.dictNode?.(en) ?? null; // sözlük / XRECORD: src/lispdict.js
    if (k === 'T') { const s = id.indexOf('|', 2), tbl = id.slice(2, s), key = id.slice(s + 1), r = tableRecords(D, tbl, hosts)?.find((x) => x.key === key); return r ? { kind: 'table', tbl, key, rec: r.rec } : null; } // ad '|' içerebilir (XREF|KATMAN)
    return null;
  };
  const getList = ip.entList = (en, ap = null) => {
    const r = resolve(en); if (!r) return null;
    const o = { ename: en, apps: ap, layout: layoutName() };
    switch (r.kind) {
      case 'item': return entToList(r.id, r.e, o);
      case 'attrib': case 'vertex': case 'seqend': return entToList(en.id, r.e, { ...o, owner: new Ename(r.it.id) });
      case 'blockent': return entToList(en.id, r.e, o);
      case 'block': return [c(-1, en), ...blockRec(r.name, r.B)];
      case 'table': case 'dict': return [c(-1, en), ...r.rec()];
      default: return null;
    }
  };
  d('ENTGET', ([en, a]) => getList(en, a == null ? null : asList(a).map(str)));
  d('ENTLAST', () => { let best = null; for (const id of doc().items.keys()) if (best == null || id > best) best = id; return best == null ? null : new Ename(best); });
  // sıradaki nesne: dizin önbelleği (uzun entnext döngüsü karesel olmasın)
  let idx = { order: null, map: new Map() }, near0 = 0;
  const posOf = (id) => {
    const o = doc().order; let k = idx.order === o ? idx.map.get(id) : undefined;
    if (k !== undefined && o[k] === id) return (near0 = k);
    for (let j = Math.max(0, near0 - 8), e = Math.min(o.length, near0 + 9); j < e; j++) if (o[j] === id) return (near0 = j); // gezerken silme / ekleme: sıra dizisi her adımda yenilenir, nesne son bulunan yerin yanındadır
    if (k === undefined || o[k] !== id) { idx = { order: o, map: new Map(o.map((x, j) => [x, j])) }; k = idx.map.get(id); }
    if (k !== undefined) near0 = k;
    return k ?? -1;
  };
  d('ENTNEXT', ([en]) => {
    const o = doc().order;
    if (en == null) return o.length ? new Ename(o[0]) : null;
    const r = resolve(en); if (!r) return null;
    const after = (id) => { const k = posOf(id); return k >= 0 && k + 1 < o.length ? new Ename(o[k + 1]) : null; };
    switch (r.kind) {
      case 'item':
        if (r.e.type === 'INSERT' && r.e.attribs?.length) return new Ename(`A|${r.id}|0`);
        if (r.e.type === 'POLYLINE3D' && r.e.vertices?.length) return new Ename(`V|${r.id}|0`);
        return after(r.id);
      case 'attrib': return new Ename(r.k + 1 < r.it.e.attribs.length ? `A|${r.it.id}|${r.k + 1}` : `S|${r.it.id}`);
      case 'vertex': return new Ename(r.k + 1 < r.it.e.vertices.length ? `V|${r.it.id}|${r.k + 1}` : `S|${r.it.id}`);
      case 'seqend': return after(r.it.id);
      case 'block': return r.B.entities?.length ? new Ename(`E|${r.name}|0`) : null;
      case 'blockent': return r.k + 1 < r.B.entities.length ? new Ename(`E|${r.name}|${r.k + 1}`) : null;
      default: return null;
    }
  });
  const erased = new Map(); // id → {e: son hâli, doc} (entdel ikinci çağrıda geri getirir)
  // AutoCAD kuralı: geçersiz ya da kilitli katmandaki kayıt hata fırlatmaz; nil döner, ERRNO ayarlanır (neden yazdırılır). Korumalı ajan yorumlayıcısında hata açıkça görünür
  const soft = (n, code, f) => d(n, (a) => { try { return f(a); } catch (err) { if (host.noTableWrites || !(err instanceof LispError) || err.lispCancel || err.hard) throw err; errno(code); host.print?.(`\n${n.toLowerCase()}: ${err.message.replace(/^ent(mod|make|del): /, '')}`); return null; } });
  const list = (l, n) => { if (!Array.isArray(l)) throw Object.assign(new LispError(t('{fn}: hatalı bağımsız değişken tipi: liste bekleniyordu: {x}', { fn: n, x: show(l) })), { hard: true }); return l; };
  soft('ENTDEL', 4, ([en]) => {
    if (!(en instanceof Ename)) throw Object.assign(new LispError(t('hatalı nesne adı: {x}', { x: show(en) })), { hard: true });
    const r = resolve(en);
    if (r?.kind === 'dict') return r.del() ? en : null;
    if (r?.kind === 'item') { locked(r.it); erased.set(r.id, { e: structuredClone(r.e), doc: doc() }); doc().deleteIds('LISP entdel', [r.id]); return en; }
    if (r) throw new LispError(t('entdel: yalnız ana nesneler silinebilir'));
    const { e, doc: from } = erased.get(en.id) || {}; if (!e || from !== doc()) return null; // başka çizimde silinen nesne buraya geri gelmez
    erased.delete(en.id); doc().commit('LISP entdel', [{ id: en.id, before: null, after: e }]);
    return en;
  });
  /** INSERT adı var olan bloğa bağlanır */
  const blockName = (e) => { if (e.type !== 'INSERT' || doc().blocks.has(e.name)) return; const k = findKey(doc().blocks, e.name); if (!k) throw new LispError(t('blok bulunamadı: {name}', { name: e.name })); e.name = k; };
  /** Blok kendisini (dolaylı da olsa) içeremez */
  const noCycle = (name, ents) => { for (const e of ents) if (e.type === 'INSERT' && blockContains(doc().blocks, e.name, name)) throw new LispError(t('"{name}" bloğu kendisini içeremez (döngüsel başvuru)', { name })); };
  soft('ENTMOD', 78, ([l]) => {
    list(l, 'entmod');
    const g = asList(l).find((x) => x != null && Number(car(x)) === -1), en = g && (g instanceof Cons ? g.cdr : car(cdr(g)));
    const r = en instanceof Ename ? resolve(en) : null;
    if (!r) throw new LispError(t('entmod: geçersiz nesne'));
    switch (r.kind) {
      case 'item': {
        locked(r.it);
        const ne = checked(l, r.e);
        blockName(ne);
        doc().modifyIds('LISP entmod', [r.id], (e) => { for (const k of Object.keys(e)) if (!(k in ne)) delete e[k]; Object.assign(e, ne); });
        break;
      }
      case 'attrib': locked(r.it); { const na = checked(l, r.e); doc().modifyIds('LISP entmod', [r.it.id], (e) => { e.attribs[r.k] = { ...na, type: e.attribs[r.k].type || 'ATTRIB' }; }); } break;
      case 'vertex': { locked(r.it); const q = asList(l).findLast((x) => x != null && Number(car(x)) === 10); if (q) { const p = toPoint(cdr(q)); doc().modifyIds('LISP entmod', [r.it.id], (e) => { Object.assign(e.vertices[r.k], { x: p[0], y: p[1], z: p[2] }); }); } break; }
      case 'blockent': {
        noTables();
        const ents = [...r.B.entities], ne = ents[r.k] = checked(l, r.e); blockName(ne); noCycle(r.name, [ne]);
        commitBlocks(doc(), 'LISP entmod', [{ name: r.name, before: r.B, after: { ...r.B, entities: ents } }]); break;
      }
      case 'table': if (!putTable(l, r)) { // LTYPE, DIMSTYLE, APPID kaydı yazılamaz: değişiklik sessizce yok sayılmaz
        const rec = r.rec(), x = asList(l).find((y) => y != null && ![-1, 5, 330, 100].includes(Number(car(y))) && !rec.some((z) => equal(y, z, 1e-9)));
        if (x) throw new LispError(t('entmod: {type} nesnesinin {code} grubu değiştirilemez', { type: r.tbl, code: Number(car(x)) }));
      } break;
      case 'dict': r.put(l); break;
      default: return null;
    }
    return l;
  });
  d('ENTUPD', ([en]) => (resolve(en) ? en : null));

  /** Listedeki grubun değeri; aynı kod birden çoksa sonuncusu geçerlidir (listToEnt gibi) */
  const lastGroup = (l) => { const items = asList(l); return (code) => { const it = items.findLast((x) => x != null && Number(car(x)) === code); return it == null ? undefined : it instanceof Cons ? it.cdr : cdr(it); }; };
  /** LAYER / STYLE kaydı oluşturur ya da günceller */
  function putTable(l, r = null) {
    const get = lastGroup(l);
    const tbl = r ? r.tbl : up(str(get(0) ?? '')), name = str(get(2) ?? ''); if (!name) throw new LispError(t('entmake: {type} için {code} grubu gerekli', { type: tbl, code: 2 }));
    const D = doc();
    if (tbl === 'LAYER') {
      if (/[<>/\\":;?*|,=`]/.test(name) && !findKey(D.layers, name)) throw new LispError(t('geçersiz katman adı: {name}', { name }));
      const key = findKey(D.layers, r ? r.key : name);
      if (r && up(name) !== up(r.key)) throw new LispError(t('entmod: katman yeniden adlandırılamaz; -RENAME kullanın'));
      const lt6 = get(6) === undefined ? null : str(get(6)); if (lt6 != null && !/^continuous$/i.test(lt6) && !D.ltypes.has(up(lt6))) throw new LispError(t('çizgi tipi yüklü değil: {name}', { name: lt6 })); // katman yaratılmadan önce
      const [aci, rgb, fl, lw, plot] = [62, 420, 70, 370, 290].map((code) => (get(code) === undefined ? undefined : toNum(get(code)))); // hatalı değer: katman yaratılmadan hata
      const L0 = key && D.layers.get(key);
      if (aci !== undefined && !(Number.isInteger(aci) && Math.abs(aci) >= 1 && Math.abs(aci) <= 255) && !(L0 && Math.abs(aci) === aciOfLayer(L0))) throw new LispError(t('geçersiz renk: {v}', { v: aci }));
      if (lw !== undefined && !(L0 && lw === (L0.lw ?? -3))) lwOk(lw);
      if (fl & 1 && key && key === host.editor?.currentLayer && !D.layers.get(key).frozen) throw new LispError(t('Geçerli katman dondurulamaz.'));
      const L = key ? D.layers.get(key) : newLayer(D, host, name);
      commitLayer(D, host, 'LISP LAYER', L, (x) => {
        const hex = rgb === undefined ? null : '#' + (rgb & 0xffffff).toString(16).padStart(6, '0'), a = Math.abs(aci ?? 0), newAci = a >= 1 && a <= 255 && a !== aciOfLayer(x);
        const oldRgb = key && hex === String(x.color || '').toLowerCase(); // entget'ten gelen eski gerçek renk yeni ACI'yi ezmez
        if (aci !== undefined) { x.off = aci < 0; if (newAci) setLayerColor(x, ACI[a], a); }
        if (hex && !(newAci && oldRgb)) setLayerColor(x, hex);
        if (fl !== undefined) { x.frozen = !!(fl & 1); x.locked = !!(fl & 4); }
        if (lt6 != null) x.lt = up(lt6);
        if (lw !== undefined) x.lw = lw < 0 ? null : lw;
        if (plot !== undefined) { if (plot === 0) x.plot = false; else delete x.plot; }
      });
      host.app?.onLayers?.();
      return true;
    }
    if (tbl === 'STYLE') {
      noTables();
      if (r && up(name) !== up(r.key)) throw new LispError(t('entmod: {type} nesnesinin {code} grubu değiştirilemez', { type: tbl, code: 2 })); // yeni ad ikinci bir stil oluşturmasın
      const k = up(name), old = D.textStyles.get(k), n = (code, v) => (get(code) === undefined ? v : toNum(get(code))), s = (code, v) => (get(code) === undefined ? v : str(get(code)));
      if (get(41) !== undefined && !(n(41) > 0)) throw new LispError(t('değer sıfırdan büyük olmalı')); if (Math.abs(n(50, 0)) > MAX_OBLIQUE && n(50) !== old?.obliqueAngle) throw new LispError(t('eğiklik açısı -85° ile 85° arasında olmalı'));
      const st = { ...(old || { ...DEF_STYLE, bigFont: '', generation: 0, shape: false, vertical: false }), name: old?.name || name, font: s(3, old?.font || DEFAULT_STYLE_FONT), bigFont: s(4, old?.bigFont || ''), fixedHeight: n(40, old?.fixedHeight || 0), widthFactor: n(41, old?.widthFactor || 1) || 1, obliqueAngle: n(50, old?.obliqueAngle || 0), generation: n(71, old?.generation || 0) & 6, lastHeight: n(42, old?.lastHeight || 2.5) || 2.5 };
      if (get(70) !== undefined) st.vertical = !!(n(70, 0) & 4);
      if (st.fixedHeight < 0) throw new LispError(t('değer negatif olamaz')); if (!(st.widthFactor > 0)) throw new LispError(t('değer sıfırdan büyük olmalı'));
      const set = (v) => { if (v) D.textStyles.set(k, v); else D.textStyles.delete(k); if (old) D.rebuildAll?.(); }; // stili kullanan yazılar yeniden kurulur (STYLE komutu gibi)
      set(st); D.commit('LISP STYLE', [], { undo: () => set(old), redo: () => set(st) });
      return true;
    }
    return false;
  }

  // çok kayıtlı entmake: BLOCK … ENDBLK, INSERT + ATTRIB … SEQEND, POLYLINE + VERTEX … SEQEND
  let blk = null, seq = null;
  const finish = (e) => { if (blk) { blk.entities.push(e); return new Ename(`E|${blk.name}|${blk.entities.length - 1}`); } const [id] = doc().addEntities('LISP entmake', [e]); return new Ename(id); };
  /** Dönüş: {en, value} — value entmake'in, en entmakex'in sonucu */
  const make = (l) => {
    const D = doc(), items = asList(l), get = lastGroup(l), v0 = get(0), type = up(v0 === undefined ? '' : str(v0));
    if (type === 'LAYER' || type === 'STYLE') { putTable(l); return { en: new Ename(`T|${type}|${str(get(2))}`), value: l }; }
    if ((type === 'DICTIONARY' || type === 'XRECORD') && ip.dictMake) return { en: ip.dictMake(type, l), value: l };
    if (type === 'BLOCK') {
      noTables();
      let name = str(get(2) ?? ''); if (!name) throw new LispError(t('entmake: {type} için {code} grubu gerekli', { type, code: 2 }));
      if (/^\*U/i.test(name)) { let n = 1; while (D.blocks.has('*U' + n)) n++; name = '*U' + n; } else name = findKey(D.blocks, name) ?? name;
      const q = toPoint(get(10) ?? [0, 0, 0]);
      blk = { name, basePoint: { x: q[0], y: q[1], z: q[2] }, entities: [] }; seq = null;
      return { en: null, value: l };
    }
    if (type === 'ENDBLK') {
      if (!blk) throw new LispError(t('entmake: BLOCK olmadan ENDBLK'));
      const b = blk; blk = null; noCycle(b.name, b.entities);
      commitBlocks(D, 'LISP BLOCK', [{ name: b.name, before: D.blocks.get(b.name) || null, after: b }]);
      return { en: new Ename(`B|${b.name}`), value: b.name };
    }
    if (type === 'SEQEND') {
      const s = seq; seq = null; if (!s) throw new LispError(t('entmake: SEQEND beklenmiyordu'));
      if (s.vertices && s.vertices.length < 2) throw new LispError(t('entmake: POLYLINE için en az 2 köşe gerekli')); // köşesiz çoklu çizgi çizime girmez
      return { en: finish(s), value: l };
    }
    if (type === 'VERTEX') {
      if (!seq?.vertices) throw new LispError(t('entmake: POLYLINE olmadan VERTEX'));
      const p = toPoint(get(10)); seq.vertices.push({ x: p[0], y: p[1], ...(seq.type === 'POLYLINE3D' ? { z: p[2] } : { bulge: get(42) == null ? 0 : toNum(get(42)), ...(get(40) != null && toNum(get(40)) ? { startWidth: toNum(get(40)) } : {}), ...(get(41) != null && toNum(get(41)) ? { endWidth: toNum(get(41)) } : {}) }) });
      return { en: null, value: l };
    }
    if (type === 'ATTRIB') {
      if (seq?.type !== 'INSERT') throw new LispError(t('entmake: INSERT (66 . 1) olmadan ATTRIB'));
      (seq.attribs ||= []).push(checked(l, null, { layer: seq.layer })); return { en: null, value: l };
    }
    const layer = host.editor?.currentLayer || '0';
    if (type === 'POLYLINE') {
      const f = toNum(get(70) ?? 0), h = checked([c(0, 'POINT'), [10n, 0, 0, 0], ...items.filter((x) => x != null && [8, 6, 62, 67, 370, 48, 410, 420, -3].includes(Number(car(x))))], null, { layer });
      delete h.position; seq = { ...h, type: f & 8 ? 'POLYLINE3D' : 'LWPOLYLINE', flag: f & 1, vertices: [], ...(f & 8 ? {} : { constantWidth: 0 }) };
      return { en: null, value: l };
    }
    const e = checked(l, null, { layer });
    if (e.type === 'INSERT') {
      const k = findKey(D.blocks, e.name); if (!k) throw new LispError(t('entmake: blok tanımlı değil: {name}', { name: e.name }));
      e.name = k; if (toNum(get(66) ?? 0) === 1) { seq = e; return { en: null, value: l }; }
    }
    return { en: finish(e), value: l };
  };
  soft('ENTMAKE', 78, ([l]) => (l == null ? ((blk = null), (seq = null)) : make(list(l, 'entmake')).value)); // (entmake) yarım kalan kaydı bırakır
  soft('ENTMAKEX', 78, ([l]) => make(list(l, 'entmakex')).en);
  d('HANDENT', ([h]) => { const H = up(str(h)); if (!H) return null; for (const it of doc().items.values()) { const x = it.e.handle; if (x != null && (x === H || (String(x).length === H.length && up(x) === H))) return new Ename(it.id); } return null; });
  d('REGAPP', ([n]) => { const s = str(n); for (const a of hosts.appids()) if (up(a) === up(s)) return null; apps.add(s); return s; });
  ip.handleOf = (it) => { if (!it.e.handle) it.e.handle = nextHandle(doc()); return String(it.e.handle); };

  // --- entsel
  const pick = async (msg) => {
    const g = ip.takeInitget();
    const p = await host.getPoint(msg ?? t('Nesne seçin: '), null, { ...g, kw: g.kw.map((k) => k.ret), local: g.kw }, false, true); // r6: seçim kutusu, yakalama yok
    if (typeof p === 'string') { const k = ip.matchKw(g.kw, p); if (k) return k; errno(7); return null; }
    if (!Array.isArray(p)) { errno(52); return null; }
    const id = host.editor.hitTest(p[0], p[1], host.editor.tol(8));
    if (id == null) { errno(7); return null; }
    return [new Ename(id), p];
  };
  d('ENTSEL', ([msg]) => pick(msg));
  /** İç içe seçim: ekleme üzerinde öznitelik ya da blok içeriği (matris: blok → dünya) */
  const nested = (r, x4) => {
    if (!Array.isArray(r)) return r;
    const it = doc().items.get(r[0].id), p = r[1]; if (it?.e.type !== 'INSERT') return r;
    const e = it.e, B = doc().blocks.get(e.name), tol = host.editor.tol(8);
    const near = (a) => { const tx = attBody(a), h = tx.textHeight || 1, w = h * 0.8 * String(tx.text || ' ').length * (tx.xScale || 1), q = tx.halign || tx.valign ? tx.endPoint : tx.startPoint, ca = Math.cos(-(tx.rotation || 0)), sa = Math.sin(-(tx.rotation || 0)), dx = p[0] - q.x, dy = p[1] - q.y, u = dx * ca - dy * sa, v = dx * sa + dy * ca, ox = tx.halign === 1 || tx.halign === 4 ? w / 2 : tx.halign === 2 ? w : 0; return u >= -ox - tol && u <= w - ox + tol && v >= -h * 0.6 - tol && v <= h * 1.2 + tol; };
    const a = (e.attribs || []).findIndex((x) => !(x.flags & 1) && near(x));
    if (a >= 0) return [new Ename(`A|${it.id}|${a}`), p];
    if (!B?.entities?.length || !doc()._build) return r;
    const ca = Math.cos(e.rotation || 0), sa = Math.sin(e.rotation || 0), sx = e.xScale ?? 1, sy = e.yScale ?? 1, bp = B.basePoint || { x: 0, y: 0 };
    const dx = p[0] - e.insertionPoint.x, dy = p[1] - e.insertionPoint.y, q = [(dx * ca + dy * sa) / (sx || 1) + (bp.x || 0), (-dx * sa + dy * ca) / (sy || 1) + (bp.y || 0)], tl = tol / Math.max(1e-9, Math.min(Math.abs(sx), Math.abs(sy)));
    let best = -1, bd = Infinity;
    B.entities.forEach((x, k) => {
      if (!x || x.type === 'ATTDEF') return;
      const tmp = { id: -1, e: x }; try { doc()._build(tmp); doc()._uncost?.(tmp); } catch { return; }
      const dd = primDist(tmp.prims || [], q); if (dd < bd && dd <= tl * 2) { bd = dd; best = k; }
    });
    if (best < 0) return r;
    const tr = [e.insertionPoint.x - ((bp.x || 0) * sx * ca - (bp.y || 0) * sy * sa), e.insertionPoint.y - ((bp.x || 0) * sx * sa + (bp.y || 0) * sy * ca), 0];
    const m = x4 ? [[sx * ca, -sy * sa, 0, tr[0]], [sx * sa, sy * ca, 0, tr[1]], [0, 0, 1, 0], [0, 0, 0, 1]] : [[sx * ca, sx * sa, 0], [-sy * sa, sy * ca, 0], [0, 0, 1], tr];
    return [new Ename(`E|${e.name}|${best}`), p, m, [new Ename(it.id)]];
  };
  d('NENTSEL', async ([msg]) => nested(await pick(msg), false));
  d('NENTSELP', async (a) => {
    const p = a.find((x) => Array.isArray(x)); if (!p) return nested(await pick(a[0]), true);
    const q = toPoint(p), id = host.editor.hitTest(q[0], q[1], host.editor.tol(8)); return id == null ? null : nested([new Ename(id), q], true);
  });

  // --- seçim kümeleri
  d('SSGET', async (a) => {
    const ed = host.editor;
    const raw = typeof a[0] === 'string' ? up(a[0]).replace(/_/g, '') : null;
    let rest = raw != null ? a.slice(1) : [...a], filter = null;
    const isFilter = (x) => Array.isArray(x) && x.length && x.every((y) => y instanceof Cons || (Array.isArray(y) && typeof y[0] === 'bigint' && y[0] > -5n && (Array.isArray(y[1]) || y.length > 2 || typeof y[1] !== 'number' && typeof y[1] !== 'bigint')));
    // kip + ":S" ":E" ":L" ":N" ekleri: "+.:E:S", "_:L", "X", "WP" …
    const [mode, ...flags] = raw == null ? [''] : raw.replace(/^[+.-]+/, '').split(':');
    for (const f of flags) if (!/^(S|E|L|N|D|P|U|V|R|A)$/.test(f)) throw new LispError(t('ssget: desteklenmeyen kip "{mode}"', { mode: a[0] }));
    if (rest.length > (/^(F|WP|CP)$/.test(mode) ? 1 : 0) && isFilter(rest[rest.length - 1])) filter = rest.pop();
    else if (rest.length && rest[rest.length - 1] == null) rest.pop();
    const one = flags.includes('S'), noLock = flags.includes('L');
    const D = doc(); let ids;
    const P = () => { if (!rest.length || !Array.isArray(rest[0])) throw new LispError(t('ssget: nokta bekleniyordu')); return toPoint(rest.shift()); };
    const poly = (k) => polySelect(D, asList(rest[0]).map(toPoint), k);
    switch (mode) {
      case 'X': ids = [...D.order]; break;
      case 'A': ids = D.order.filter((id) => { const L = D.layers.get(D.items.get(id).e.layer); return !L?.frozen && !L?.locked; }); break;
      case 'I': ids = [...ed.sel]; break;
      case 'L': { const l = lastId(D, { locked: true }); ids = l == null ? [] : [l]; break; }
      case 'P': ids = [...(host.prevSelection || [])]; break;
      case 'F': ids = poly('fence'); break; case 'WP': ids = poly('window'); break; case 'CP': ids = poly('crossing'); break;
      case 'W': case 'C': case 'BOX': { const p = P(), q = P(), cr = mode === 'C' || (mode === 'BOX' && q[0] < p[0]); ids = ed.boxSelect([Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])], cr); break; }
      case '':
        if (Array.isArray(rest[0]) && !Array.isArray(rest[0][0])) {
          const p = toPoint(rest[0]);
          if (Array.isArray(rest[1])) { const q = toPoint(rest[1]); ids = ed.boxSelect([Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])], q[0] < p[0]); }
          else { const id = ed.hitTest(p[0], p[1], ed.tol(8)); ids = id == null ? [] : [id]; }
        } else if (flags.includes('E') && one) { // tek tıklama: boşa tıklamada nil, ERRNO 7
          const r = await pick(t('Nesne seçin: ')); if (!Array.isArray(r)) return null; ids = [r[0].id];
        } else ids = await host.getSelection(t('Nesneleri seçin (Enter: bitir): '));
        break;
      default: throw new LispError(t('ssget: desteklenmeyen kip "{mode}"', { mode: a[0] }));
    }
    if (!ids) return null;
    if (noLock) ids = ids.filter((id) => !D.isLocked?.(D.items.get(id)));
    if (filter) {
      const f = compileFilter(filter), layout = layoutName();
      ids = ids.filter((id) => { const it = D.items.get(id); return it && f({ e: it.e, list: entToList(id, it.e, { layout }) }); });
    }
    if (one && ids.length > 1) ids = ids.slice(0, 1);
    if (mode !== 'I' && ids.length) host.prevSelection = ids; // boş sonuç Previous kümesini silmez
    return ids.length ? new PickSet(ids) : null;
  });
  const set = (s) => { if (!(s instanceof PickSet)) throw new LispError(t('hatalı bağımsız değişken tipi: seçim kümesi bekleniyordu: {x}', { x: show(s) })); return s; };
  d('SSLENGTH', ([s]) => BigInt(set(s).ids.length));
  d('SSNAME', ([s, k]) => { const n = Math.trunc(toNum(k)), id = n >= 0 ? set(s).ids[n] : null; return id == null ? null : new Ename(id); });
  d('SSADD', ([en, s]) => { // küme yerinde değişir; (ssadd) boş küme
    if (en == null) return new PickSet([]);
    if (!(en instanceof Ename)) throw new LispError(t('hatalı nesne adı: {x}', { x: show(en) }));
    const out = s == null ? new PickSet([]) : set(s); if (!has(out, en.id)) { out.ids.push(en.id); out._idx?.add(en.id); }
    return out;
  });
  const has = (s, id) => { if (s.ids.length < 32) return s.ids.includes(id); if (!s._idx || s._idx.size !== s.ids.length) s._idx = new Set(s.ids); return s._idx.has(id); };
  d('SSDEL', ([en, s]) => { const k = set(s).ids.indexOf(en?.id); if (k < 0) return null; s.ids.splice(k, 1); s._idx = null; return s; });
  d('SSMEMB', ([en, s]) => (has(set(s), en?.id) ? en : null));
  d('SSSETFIRST', ([g, s]) => { const ed = host.editor; ed.sel.clear(); if (s instanceof PickSet) for (const id of s.ids) if (doc().items.has(id)) ed.sel.add(id); ed.selectionChanged?.(); return [g ?? null, s ?? null]; });
  d('SSGETFIRST', () => { const ids = [...host.editor.sel]; return [null, ids.length ? new PickSet(ids) : null]; });
  d('SSNAMEX', ([s, k]) => listOf((k == null ? set(s).ids : [set(s).ids[Number(int(k))]]).filter((x) => x != null).map((id) => [0n, new Ename(id), 0n, null])));

  // --- tablolar
  const recs = (tbl) => tableRecords(doc(), str(tbl), hosts);
  d('TBLSEARCH', ([tbl, name]) => { const n = up(str(name)); return recs(tbl)?.find((x) => up(x.key) === n)?.rec() ?? null; });
  const cursor = new Map();
  d('TBLNEXT', ([tbl, rew]) => { const k = up(str(tbl)), l = recs(tbl) || [], n = truthy(rew) ? 0 : cursor.get(k) ?? 0; cursor.set(k, n + 1); return l[n]?.rec() ?? null; });
  d('TBLOBJNAME', ([tbl, name]) => { const k = up(str(tbl)), r = recs(tbl)?.find((x) => up(x.key) === up(str(name))); return r ? new Ename(k === 'BLOCK' ? `B|${r.key}` : `T|${k}|${r.key}`) : null; });
  d('LAYOUTLIST', () => { return listOf((doc().layouts || []).map((x) => x.name)); });
  d('SNVALID', ([s, f]) => bool(str(s).length > 0 && str(s).length <= 255 && !(f != null && toNum(f) === 1 ? /[<>/\\":;?*,=`]/ : /[<>/\\":;?*|,=`]/).test(s)));

  // --- sistem değişkenleri. Tek kaynak src/sysvars.js; AutoLISP'e özgü ek değişkenler src/lispvars.js; tabloda olmayan adlar yorumlayıcıya özel
  const sysvars = ip.sysvars = new Map();
  const vctx = ip.varCtx = { get doc() { return doc(); }, get editor() { return host.editor; }, get app() { return host.app; }, get host() { return host; }, get lisp() { return ip; }, get lastPoint() { return host.lastPoint; }, set lastPoint(v) { host.lastPoint = v; } };
  const jsv = (v) => (typeof v === 'bigint' ? Number(v) : Array.isArray(v) ? v.map(jsv) : v);
  const lv = (v) => (typeof v === 'string' || v == null ? v ?? null : v);
  d('GETVAR', ([n]) => {
    const k = up(n && typeof n === 'object' && 'name' in n ? n.name : str(n)), e = SYSVARS.entry(k);
    if (e) return sysvarToLisp(e, SYSVARS.get(k, vctx));
    if (sysvars.has(k)) return sysvars.get(k);
    const x = LISP_VARS[k]; return x ? lv(x.get ? x.get(vctx) : x.init) : null;
  });
  d('SETVAR', ([n, v]) => {
    const k = up(n && typeof n === 'object' && 'name' in n ? n.name : str(n));
    if (!SYSVARS.has(k)) {
      const x = LISP_VARS[k];
      if (x?.readOnly) throw new LispError(t('{name} salt okunurdur', { name: k }));
      if (x) { const w = typeof x.init === 'number' && typeof v === 'bigint' ? Number(v) : v; if (w == null || (x.init != null && typeof w !== typeof x.init && !(typeof x.init === 'bigint' && Number.isInteger(w)))) throw new LispError(t('setvar: {name} için geçersiz değer: {v}', { name: k, v: show(v) })); if (x.set) x.set(w, vctx); else sysvars.set(k, typeof x.init === 'bigint' ? BigInt(w) : w); return v; }
      sysvars.set(k, v); return v;
    }
    try { SYSVARS.set(k, jsv(v), { ctx: vctx, source: 'lisp' }); } catch (err) { throw new LispError(err.message); }
    return v;
  });
  ip.unitVar = (k) => (sysvars.has(k) ? sysvars.get(k) : SYSVARS.has(k) ? SYSVARS.get(k, vctx) : LISP_VARS[k]?.init);

  // --- komut çalıştırma
  const cmd = (a) => (host.lispCommand || host.command)(a);
  d('COMMAND', async (a) => { await cmd(a); return null; });
  d('VL-CMDF', async (a) => { await cmd(a); return T; });
  d('COMMAND-S', async (a) => { await host.command(a); return null; }); // tek seferde, istemsiz
}

/** Ekran ilkellerine uzaklık (blok içi seçim) */
function primDist(prims, q) {
  let best = Infinity;
  const seg = (x0, y0, x1, y1) => { const dx = x1 - x0, dy = y1 - y0, l = dx * dx + dy * dy, u = l ? Math.max(0, Math.min(1, ((q[0] - x0) * dx + (q[1] - y0) * dy) / l)) : 0; best = Math.min(best, Math.hypot(x0 + u * dx - q[0], y0 + u * dy - q[1])); };
  for (const p of prims) {
    if (p.t === 'text') { const h = p.h || 1, w = h * 0.8 * String(p.str || '').length; if (q[0] >= p.x - w * 0.1 && q[0] <= p.x + w && q[1] >= p.y - h * 0.3 && q[1] <= p.y + h) best = 0; continue; }
    for (const r of p.rings || (p.pts ? [p.pts] : [])) { if (r.length === 2) seg(r[0], r[1], r[0], r[1]); for (let k = 0; k + 3 < r.length; k += 2) seg(r[k], r[k + 1], r[k + 2], r[k + 3]); if ((p.closed || p.rings) && r.length > 4) seg(r[r.length - 2], r[r.length - 1], r[0], r[1]); }
  }
  return best;
}
