// Visual LISP — uygulama, belge ve koleksiyon nesneleri ile yöntemler (ActiveX nesne modelinin sık kullanılan bölümü):
// vlax-get-acad-object → ActiveDocument → ModelSpace / Layers / Blocks / …, Add* yöntemleri, GetAttributes, GetBoundingBox,
// Move / Copy / Rotate / ScaleEntity / Mirror / Offset / Explode, vlax-for, vlax-invoke. Dış COM sunucusu AÇILMAZ:
// vlax-create-object / vlax-get-object her zaman nil döndürür. Ayrıntı: docs/features/vlisp.md
import { sym, Sym, Ename, LispError, T, truthy, asList, show, toNum } from './lisp.js';
import { VlaObject, SafeArray, Variant, VT, makeVariant, point3Variant, toLisp, PROPS, objectName } from './vlisp.js';
import { transformEntity, normalizeOcs } from './document.js';
import { translate, rotate, scale, mul, tess, I, LW_TABLE } from './geometry.js';
import { ACI, setLayerColor } from './colors.js';
import { offsetEntity, explodeEntity } from './modify.js';
import { commitBlocks, attdefList, planInsert, blockContains, blockNameError } from './block/core.js';
import { SYSVARS } from './sysvars.js';
import { findName, styleTable } from './dimstyle.js';
import { aciOfLayer, commitLayer, newLayer, findKey, up } from './lispent.js';
import { parseScript } from './cmdengine.js';
import { undoBegin, undoEnd } from './undomem.js';
import { itemShapes, extIntersectionsAll, onShape } from './snaps.js';
import { turn } from './lispfmt.js';
import { t } from './i18n.js';
import { vlaMore } from './vlamore.js';
import { dimMeasure } from './lispdim.js';

const TRUE = sym(':VLAX-TRUE'), FALSE = sym(':VLAX-FALSE');
const vb = (v) => (v ? TRUE : FALSE), fail = (m) => { throw new LispError(m); };
const val = (v) => (v instanceof Variant ? v.value : v);
const fin = (x) => (Number.isFinite(x) ? x : fail(t('sayı ya da boyut aralık dışında'))), size = (x) => (x > 0 ? x : fail(t('değer sıfırdan büyük olmalı')));
const num = (v) => fin(toNum(val(v))), str = (v) => { const x = val(v); return typeof x === 'string' ? x : fail(t('dize bekleniyordu: {x}', { x: show(x) })); }, on = (v) => { const x = val(v); return x === TRUE || (x !== FALSE && x !== 0n && truthy(x)); };
const nums = (v) => { const x = val(v); return x instanceof SafeArray ? x.data.map((y) => fin(toNum(y))) : asList(x).flatMap((y) => (Array.isArray(y) ? y : [y])).map((y) => fin(toNum(y))); };
const pt = (v) => { const a = nums(v); if (a.length < 2) fail(t('hatalı nokta: {value}', { value: show(val(v)) })); return [a[0], a[1], a[2] ?? 0]; };
const xyz = (p) => ({ x: p[0], y: p[1], z: p[2] || 0 });
const Z = { x: 0, y: 0, z: 1 };
const array = (type, data) => new Variant(VT.ARRAY | type, new SafeArray(type, [[0, data.length - 1]], data));
const clone = (x) => structuredClone(x);
const body = (a) => (a?.text && typeof a.text === 'object' ? a.text : a);
const nz = (k) => ({ get: (e) => e[k] ?? 0, set: (e, v) => { e[k] = num(v); } });

// ---------------------------------------------------------------- ek nesne özellikleri (PROPS ile aynı biçim)
let extended = false;
const nonZero = (v) => num(v) || fail(t('ölçek sıfır olamaz'));
/** Eklemenin konumu / dönüşü ActiveX ile değişince öznitelikleri de birlikte gider (AutoCAD; entmod yalnız eklemeyi değiştirir) */
const withAttribs = (P, m) => ({ ...P, set: (e, v, c) => { const a = e.type === 'INSERT' && e.attribs?.length ? clone({ p: e.insertionPoint, r: e.rotation || 0 }) : null; P.set(e, v, c); if (a) for (const at of e.attribs) transformEntity(at, m(a, e)); } });
function extendProps() { if (extended) return; extended = true; Object.assign(PROPS, {
  InsertionPoint: withAttribs(PROPS.InsertionPoint, (a, e) => translate(e.insertionPoint.x - a.p.x, e.insertionPoint.y - a.p.y)),
  Rotation: withAttribs(PROPS.Rotation, (a, e) => mul(translate(a.p.x, a.p.y), mul(rotate(e.rotation - a.r), translate(-a.p.x, -a.p.y)))),
  Visible: { types: null, get: (e) => vb(e.isVisible !== false), set: (e, v) => { e.isVisible = on(v); } },
  LinetypeScale: { types: null, get: (e) => e.lineTypeScale ?? 1, set: (e, v) => { const s = num(v); if (!(s > 0)) fail(t('ölçek sıfırdan büyük olmalı')); e.lineTypeScale = s; } },
  Name: { types: ['INSERT'], get: (e) => e.name },
  EffectiveName: { types: ['INSERT'], get: (e) => e._dynName || e.name },
  HasAttributes: { types: ['INSERT'], get: (e) => vb(e.attribs?.length) },
  IsDynamicBlock: { types: ['INSERT'], get: (e, c) => vb(c.doc.blocks.get(e.name)?._vis) },
  XScaleFactor: { types: ['INSERT'], get: (e) => e.xScale ?? 1, set: (e, v) => { e.xScale = nonZero(v); } },
  YScaleFactor: { types: ['INSERT'], get: (e) => e.yScale ?? 1, set: (e, v) => { e.yScale = nonZero(v); } },
  ZScaleFactor: { types: ['INSERT'], get: (e) => e.zScale ?? 1, set: (e, v) => { e.zScale = nonZero(v); } },
  StyleName: { types: ['TEXT', 'MTEXT', 'DIMENSION'], get: (e) => e.styleName || 'Standard', set: (e, v, c) => { const n = str(v); if (e.type === 'DIMENSION') { const k = findName(styleTable(c.doc), n); if (!k) fail(t('ölçü stili yok: {name}', { name: n })); e.styleName = k; return; } const st = c.doc.textStyles?.get(up(n)); if (!st && up(n) !== 'STANDARD') fail(t('yazı stili yok: {name}', { name: n })); e.styleName = st?.name || 'Standard'; } },
  ScaleFactor: { types: ['TEXT'], get: (e) => e.xScale ?? 1, set: (e, v) => { const s = num(v); if (!(s > 0)) fail(t('ölçek sıfırdan büyük olmalı')); e.xScale = s; } },
  ObliqueAngle: { types: ['TEXT'], ...nz('obliqueAngle') },
  Alignment: {
    types: ['TEXT'], get: (e) => BigInt(e.valign ? 6 + (3 - e.valign) * 3 + (e.halign || 0) : e.halign || 0),
    set: (e, v) => { const a = Number(val(v)); if (!(a >= 0 && a <= 14)) fail(t('Alignment: 0..14 bekleniyordu')); const row = a >= 6 ? 3 - Math.floor((a - 6) / 3) : 0; e.valign = row; e.halign = a >= 6 ? (a - 6) % 3 : a; if (a) e.endPoint = clone(e.startPoint); },
  },
  TextAlignmentPoint: { types: ['TEXT'], get: (e) => point3Variant([e.endPoint?.x ?? 0, e.endPoint?.y ?? 0, 0]), set: (e, v) => { const p = pt(v), o = e.endPoint || e.startPoint, dx = p[0] - o.x, dy = p[1] - o.y; e.startPoint = { ...e.startPoint, x: e.startPoint.x + dx, y: e.startPoint.y + dy }; e.endPoint = { x: p[0], y: p[1] }; } },
  AttachmentPoint: { types: ['MTEXT'], get: (e) => BigInt(e.attachmentPoint || 1), set: (e, v) => { e.attachmentPoint = num(v); } },
  Width: { types: ['MTEXT'], get: (e) => e.rectWidth || 0, set: (e, v) => { e.rectWidth = num(v); } },
  ConstantWidth: { types: ['LWPOLYLINE', 'POLYLINE2D'], get: (e) => e.constantWidth || 0, set: (e, v) => { e.constantWidth = num(v); for (const q of e.vertices || []) { delete q.startWidth; delete q.endWidth; } } },
  Elevation: { types: ['LWPOLYLINE', 'POLYLINE2D'], ...nz('elevation') },
  Thickness: { types: ['LINE', 'CIRCLE', 'ARC', 'LWPOLYLINE', 'TEXT', 'POINT'], ...nz('thickness') },
  Diameter: { types: ['CIRCLE'], get: (e) => e.radius * 2, set: (e, v) => { const d = num(v); if (!(d > 0)) fail(t('Radius: pozitif olmalı')); e.radius = d / 2; } },
  StartAngle: { types: ['ARC'], ...nz('startAngle'), get: (e) => turn(e.startAngle || 0) }, EndAngle: { types: ['ARC'], ...nz('endAngle'), get: (e) => turn(e.endAngle || 0) },
  TotalAngle: { types: ['ARC'], get: (e) => { const s = (e.endAngle - e.startAngle) % (2 * Math.PI); return s <= 0 ? s + 2 * Math.PI : s; } },
  Angle: { types: ['LINE'], get: (e) => { const a = Math.atan2(e.endPoint.y - e.startPoint.y, e.endPoint.x - e.startPoint.x); return a < 0 ? a + 2 * Math.PI : a; } },
  Delta: { types: ['LINE'], get: (e) => point3Variant([e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y, (e.endPoint.z || 0) - (e.startPoint.z || 0)]) },
  Normal: { types: null, get: (e) => { const n = e.extrusionDirection || Z; return point3Variant([n.x, n.y, n.z]); } },
  Measurement: { types: ['DIMENSION'], get: (e) => dimMeasure(e) },
  TextOverride: { types: ['DIMENSION'], get: (e) => e.text || '', set: (e, v) => { e.text = str(v); } },
  PatternName: { types: ['HATCH'], get: (e) => (e.solidFill === 1 ? 'SOLID' : e.patternName || '') },
  TagString: { types: ['TEXT'], when: (e) => e._tag != null, get: (e) => e._tag }, Invisible: { types: ['TEXT'], when: (e) => e._tag != null, get: (e) => vb(e._flags & 1), set: (e, v) => { e._flags = on(v) ? e._flags | 1 : e._flags & ~1; } },
});
PROPS.Coordinates.types = ['LWPOLYLINE', 'POLYLINE2D', 'POINT'];
}

const LTN = { BYLAYER: 'ByLayer', BYBLOCK: 'ByBlock', CONTINUOUS: 'Continuous' };
/** Koleksiyon ve kapsayıcı arabirim adları */
const IFACE = { APP: 'IAcadApplication', DOC: 'IAcadDocument', MS: 'IAcadModelSpace', LAYERS: 'IAcadLayers', BLOCKS: 'IAcadBlocks', LINETYPES: 'IAcadLineTypes', TEXTSTYLES: 'IAcadTextStyles', LAYOUTS: 'IAcadLayouts', UTIL: 'IAcadUtility', SS: 'IAcadSelectionSet' };

/** base: {vla(id)} — installVlisp'in nesne önbelleği */
export function installVlaApp(lisp, host, base) {
  extendProps();
  const d = (n, f) => lisp.def(n, f), doc = () => host.doc;
  const O = (id) => base.vla(id), X = (k) => O('X|' + k);
  const kindOf = (o) => (typeof o.id !== 'string' ? 'ent' : o.id.startsWith('X|') ? o.id.slice(2) : o.id.startsWith('T|') ? 'REC' : o.id.startsWith('B|') ? 'BLOCK' : 'ent');
  const rec = (o) => { const m = /^T\|(\w+)\|(.*)$/s.exec(o.id); return { tbl: m[1], name: m[2] }; };
  const layer = (o) => doc().layers.get(rec(o).name) || fail(t('katman yok: {name}', { name: rec(o).name }));
  const known = (name) => fail(t('ActiveX sunucusu hata döndürdü: bilinmeyen ad: {name} ({object})', { name, object: 'VLA-OBJECT' }));

  /** Nesne kaydı: {e, write(fn), id} — belge nesnesi, öznitelik ("A|id|k") ya da blok içeriği ("E|blok|k") */
  const ref = (o) => {
    if (typeof o.id !== 'string') { const it = doc().items.get(o.id) || fail(t('{fn}: nesne silinmiş ya da bulunamadı', { fn: 'vla' })); const write = (label, fn) => { if (doc().isLocked?.(it)) fail(t('nesne kilitli katmanda: {layer}', { layer: it.e.layer })); doc().modifyIds(label, [it.id], fn); }; return { e: it.e, id: it.id, it, write }; }
    const r = lisp.resolveEname(new Ename(o.id)) || fail(t('{fn}: nesne silinmiş ya da bulunamadı', { fn: 'vla' }));
    if (r.kind === 'attrib') {
      const view = (a) => ({ ...body(a), type: 'TEXT', layer: a.layer, colorIndex: a.colorIndex, color: a.color, lineType: a.lineType, lineweight: a.lineweight, isVisible: a.isVisible, handle: a.handle, _tag: a.tag ?? '', _flags: a.flags || 0 });
      return { e: view(r.it.e.attribs[r.k]), id: o.id, it: { id: o.id, e: r.it.e.attribs[r.k] }, write: (label, fn) => { if (doc().isLocked?.(r.it)) fail(t('nesne kilitli katmanda: {layer}', { layer: r.it.e.layer })); doc().modifyIds(label, [r.it.id], (ins) => { const a = ins.attribs[r.k], v = view(a); fn(v); const { _tag, _flags, type, layer: ly, colorIndex, color, lineType, lineweight, isVisible, handle, ...tx } = v; Object.assign(body(a), tx); Object.assign(a, { layer: ly, colorIndex, isVisible, flags: _flags }); if (color !== undefined) a.color = color; else delete a.color; if (lineType !== undefined) a.lineType = lineType; if (lineweight !== undefined) a.lineweight = lineweight; void _tag; void type; void handle; }); } };
    }
    if (r.kind === 'blockent') return { e: r.e, id: o.id, it: { id: o.id, e: r.e }, write: (label, fn) => { const ents = [...r.B.entities], e = clone(ents[r.k]); fn(e); ents[r.k] = e; commitBlocks(doc(), label, [{ name: r.name, before: doc().blocks.get(r.name), after: { ...doc().blocks.get(r.name), entities: ents } }]); } };
    return fail(t('{fn}: nesne silinmiş ya da bulunamadı', { fn: 'vla' }));
  };

  // ------------------------------------------------------------ kapsayıcıların öğeleri
  const items = (o) => {
    const D = doc();
    switch (kindOf(o)) {
      case 'MS': return D.order.map(O);
      case 'BLOCK': return (D.blocks.get(o.id.slice(2))?.entities || []).map((_, k) => O(`E|${o.id.slice(2)}|${k}`));
      case 'LAYERS': return [...D.layers.keys()].map((k) => O(`T|LAYER|${k}`));
      case 'BLOCKS': return [X('MS'), ...[...D.blocks.keys()].filter((k) => !/^\*(Model|Paper)_Space/i.test(k)).map((k) => O(`B|${k}`))];
      case 'LINETYPES': return ['ByBlock', 'ByLayer', ...new Set(['Continuous', ...[...D.ltypes].map(([k, v]) => LTN[k] || v?.name || k)])].map((k) => O(`T|LTYPE|${k}`));
      case 'TEXTSTYLES': return [...new Set(['Standard', ...[...D.textStyles.values()].map((s) => s.name)])].map((k) => O(`T|STYLE|${k}`));
      case 'LAYOUTS': return [...(D.layouts || []).map((l) => O(`T|LAYOUT|${l.name}`)), O('T|LAYOUT|Model')];
      case 'SS': return more.SS.items();
      default: return null;
    }
  };
  const nameOf = (o) => (kindOf(o) === 'MS' ? '*Model_Space' : kindOf(o) === 'BLOCK' ? o.id.slice(2) : rec(o).name);

  // ------------------------------------------------------------ özellikler
  const LAYER = {
    Name: { get: (L) => L.name }, Color: { get: (L) => BigInt(aciOfLayer(L)), set: (L, v) => { const c = num(v); if (!(c >= 1 && c <= 255)) fail(t('geçersiz renk: {v}', { v: c })); setLayerColor(L, ACI[c], c); } },
    Linetype: { get: (L) => LTN[up(L.lt || 'CONTINUOUS')] || doc().ltypes.get(up(L.lt))?.name || L.lt, set: (L, v) => { const u = up(str(v)); if (u !== 'CONTINUOUS' && !doc().ltypes.has(u)) fail(t('çizgi tipi yüklü değil: {name}', { name: str(v) })); L.lt = u; } },
    Lineweight: { get: (L) => BigInt(L.lw ?? -3), set: (L, v) => { const w = num(v); if (w >= 0 && !LW_TABLE.includes(w)) fail(t('geçersiz çizgi kalınlığı: {v}', { v: w })); L.lw = w < 0 ? null : w; } },
    LayerOn: { get: (L) => vb(!L.off), set: (L, v) => { L.off = !on(v); } }, Freeze: { get: (L) => vb(L.frozen), set: (L, v) => { if (on(v) && L.name === host.editor?.currentLayer) fail(t('Geçerli katman dondurulamaz.')); L.frozen = on(v); } },
    Lock: { get: (L) => vb(L.locked), set: (L, v) => { L.locked = on(v); } }, Plottable: { get: (L) => vb(L.plot !== false), set: (L, v) => { if (on(v)) delete L.plot; else L.plot = false; } },
  };
  const appName = 'VoltCAD';
  const DOCP = {
    Name: () => doc().name || 'Adsız.dwg', FullName: () => host.app?.fileName || '', Path: () => '', Application: () => X('APP'), ModelSpace: () => X('MS'), Layers: () => X('LAYERS'), Blocks: () => X('BLOCKS'), Linetypes: () => X('LINETYPES'), TextStyles: () => X('TEXTSTYLES'), Layouts: () => X('LAYOUTS'),
    ActiveLayer: () => O(`T|LAYER|${findKey(doc().layers, host.editor?.currentLayer || '0') ?? '0'}`), ActiveSpace: () => 1n, ActiveLayout: () => O('T|LAYOUT|Model'), Utility: () => X('UTIL'), ActiveSelectionSet: () => X('SS'), Saved: () => vb(!doc().dirty), ReadOnly: () => FALSE,
    PaperSpace: () => fail(t('PaperSpace desteklenmiyor (LISP model uzayında çalışır)')),
  };
  const APPP = { Name: () => appName, Caption: () => appName, Version: () => String(SYSVARS.has('ACADVER') ? SYSVARS.get('ACADVER') : ''), ActiveDocument: () => X('DOC'), Visible: () => TRUE, Path: () => '' };
  const BLK = { Name: (o) => nameOf(o), Count: (o) => BigInt(items(o).length), Origin: (o) => { const p = doc().blocks.get(nameOf(o))?.basePoint; return point3Variant([p?.x || 0, p?.y || 0, p?.z || 0]); }, IsLayout: (o) => vb(kindOf(o) === 'MS'), IsXRef: (o) => { const b = doc().blocks.get(nameOf(o)); return vb(b?.xref || b?._xref); }, IsDynamicBlock: (o) => vb(doc().blocks.get(nameOf(o))?._vis) };
  const by = (T0, name) => { const k = Object.keys(T0).find((x) => x.toUpperCase() === name.toUpperCase()); return k && T0[k]; };
  /** Kapsayıcı özelliği; ilgisizse undefined */
  const getX = (o, name) => {
    const k = kindOf(o), n = name.toUpperCase(); let f;
    if (n === 'OBJECTNAME') return { REC: { LAYER: 'AcDbLayerTableRecord', LTYPE: 'AcDbLinetypeTableRecord', STYLE: 'AcDbTextStyleTableRecord', LAYOUT: 'AcDbLayout' }[k === 'REC' ? rec(o).tbl : ''], BLOCK: 'AcDbBlockTableRecord', MS: 'AcDbBlockTableRecord' }[k] ?? known(name);
    if (n === 'COUNT' && items(o)) return BigInt(items(o).length);
    if (n === 'DOCUMENT') return X('DOC'); if (n === 'APPLICATION') return X('APP');
    switch (k) {
      case 'APP': return (f = by(APPP, n)) ? f() : known(name);
      case 'DOC': return (f = by(DOCP, n)) ? f() : known(name);
      case 'MS': case 'BLOCK': return (f = by(BLK, n)) ? f(o) : known(name);
      case 'REC': if (rec(o).tbl === 'LAYER') return (f = by(LAYER, n)) ? f.get(layer(o)) : known(name); if (rec(o).tbl === 'LAYOUT' && n === 'BLOCK' && rec(o).name === 'Model') return X('MS'); return n === 'NAME' ? rec(o).name : known(name);
      default: return known(name);
    }
  };
  const putX = (o, name, v) => {
    const k = kindOf(o), n = name.toUpperCase();
    if (k === 'DOC' && n === 'ACTIVELAYER') { const l = val(v); if (!(l instanceof VlaObject) || !String(l.id).startsWith('T|LAYER|')) fail(t('dize bekleniyordu: {x}', { x: show(l) })); if (layer(l).frozen) fail(t('Donuk katman geçerli yapılamaz: {name}', { name: layer(l).name })); if (layer(l).name.includes('|')) fail(t('Dış referans katmanı geçerli yapılamaz: {name}', { name: layer(l).name })); host.editor.currentLayer = layer(l).name; return null; }
    if (k === 'REC' && rec(o).tbl === 'LAYER') { const f = by(LAYER, n); if (!f?.set) known(name); commitLayer(doc(), host, `VLA ${name}`, layer(o), (L) => f.set(L, v)); return null; }
    return known(name);
  };

  // ------------------------------------------------------------ yöntemler
  const props = () => ({ layer: '0', colorIndex: 256, isVisible: true, ...(host.editor?.newEntityProps?.() || {}) });
  /** Nesneyi model uzayına ya da blok tanımına ekler */
  const put = (o, e) => {
    if (kindOf(o) === 'MS') { const [id] = doc().addEntities(`VLA Add${e.type}`, [{ ...props(), ...e }]); return O(id); }
    const n = nameOf(o), B = doc().blocks.get(n) || fail(t('blok bulunamadı: {name}', { name: n }));
    commitBlocks(doc(), `VLA Add${e.type}`, [{ name: n, before: B, after: { ...B, entities: [...(B.entities || []), { ...props(), ...e }] } }]);
    return O(`E|${n}|${B.entities?.length || 0}`);
  };
  const sysv = (n) => lisp.globals.get(sym('GETVAR'))([n], lisp); // çizimin geçerli değeri (SYSVARS), LISP'e özel tablo değil
  const styleName = () => { const s = sysv('TEXTSTYLE'), st = typeof s === 'string' ? doc().textStyles?.get(up(s)) : null; return st?.name || 'Standard'; };
  const styleBody = () => { const st = doc().textStyles?.get(up(styleName())); return { xScale: st?.widthFactor || 1, ...(st?.obliqueAngle ? { obliqueAngle: st.obliqueAngle } : {}) }; };
  const verts = (v, n) => { const a = nums(v); if (a.length < 2 * n || a.length % n) fail(t('Coordinates: LWPOLYLINE için çift sayıda (en az 4) değer bekleniyordu')); const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
  const ADD = {
    AddLine: (o, a, b) => put(o, { type: 'LINE', startPoint: xyz(pt(a)), endPoint: xyz(pt(b)) }),
    AddCircle: (o, c, r) => { if (!(num(r) > 0)) fail(t('Radius: pozitif olmalı')); return put(o, { type: 'CIRCLE', center: xyz(pt(c)), radius: num(r), extrusionDirection: { ...Z } }); },
    AddArc: (o, c, r, a, b) => { if (!(num(r) > 0)) fail(t('Radius: pozitif olmalı')); return put(o, { type: 'ARC', center: xyz(pt(c)), radius: num(r), startAngle: num(a), endAngle: num(b), extrusionDirection: { ...Z } }); },
    AddPoint: (o, p) => put(o, { type: 'POINT', position: xyz(pt(p)) }),
    AddText: (o, s, p, h) => put(o, { type: 'TEXT', text: str(s), startPoint: { x: pt(p)[0], y: pt(p)[1] }, endPoint: { x: 0, y: 0 }, textHeight: size(num(h)), rotation: 0, ...styleBody(), halign: 0, valign: 0, styleName: styleName() }),
    AddMText: (o, p, w, s) => put(o, { type: 'MTEXT', insertionPoint: xyz(pt(p)), rectWidth: num(w), text: str(s), textHeight: Number(sysv('TEXTSIZE')) || host.editor?.defaultTextHeight?.() || 2.5, attachmentPoint: 1, rotation: 0, styleName: styleName(), lineSpacing: 1 }),
    AddLightWeightPolyline: (o, v) => put(o, { type: 'LWPOLYLINE', flag: 0, constantWidth: 0, vertices: verts(v, 2).map(([x, y]) => ({ x, y, bulge: 0 })) }),
    AddPolyline: (o, v) => put(o, { type: 'LWPOLYLINE', flag: 0, constantWidth: 0, vertices: verts(v, 3).map(([x, y]) => ({ x, y, bulge: 0 })) }),
    Add3DPoly: (o, v) => put(o, { type: 'POLYLINE3D', flag: 0, vertices: verts(v, 3).map(([x, y, z]) => ({ x, y, z })) }),
    AddEllipse: (o, c, m, r) => (num(r) > 0 && num(r) <= 1 && Math.hypot(...pt(m)) > 0 ? null : fail(t('elips eksen oranı 0 ile 1 arasında olmalı'))) ?? put(o, { type: 'ELLIPSE', center: xyz(pt(c)), majorAxisEndPoint: xyz(pt(m)), axisRatio: num(r), startAngle: 0, endAngle: 2 * Math.PI }),
    AddXline: (o, a, b) => { const p = pt(a), q = pt(b), l = Math.hypot(q[0] - p[0], q[1] - p[1]) || fail(t('hatalı nokta: {value}', { value: show(val(b)) })); return put(o, { type: 'XLINE', firstPoint: xyz(p), unitDirection: { x: (q[0] - p[0]) / l, y: (q[1] - p[1]) / l, z: 0 } }); },
    AddRay: (o, a, b) => { const p = pt(a), q = pt(b), l = Math.hypot(q[0] - p[0], q[1] - p[1]) || fail(t('hatalı nokta: {value}', { value: show(val(b)) })); return put(o, { type: 'RAY', firstPoint: xyz(p), unitDirection: { x: (q[0] - p[0]) / l, y: (q[1] - p[1]) / l, z: 0 } }); },
    InsertBlock: (o, p, n, sx, sy, sz, r) => { const k = findKey(doc().blocks, str(n)) ?? fail(t('blok bulunamadı: {name}', { name: str(n) })), q = pt(p), pl = planInsert(doc(), k, { pt: q, sx: num(sx), sy: num(sy), sz: num(sz), rotation: num(r), unitScale: false, props: props() }); if (pl.error) fail(pl.error); if (!num(sx) || !num(sy) || !num(sz)) fail(t('ölçek sıfır olamaz')); if (kindOf(o) === 'BLOCK' && blockContains(doc().blocks, k, nameOf(o))) fail(t('"{name}" bloğu kendisini içeremez (döngüsel başvuru)', { name: nameOf(o) })); pl.insert.insertionPoint.z = q[2]; return put(o, pl.insert); },
  };
  const names = (list, kind, n) => list().find((x) => up(nameOf(x)) === up(n)) || fail(t('Anahtar bulunamadı: {name}', { name: n }));
  const COLL = {
    Item: (o, k) => { const x = val(k), l = items(o); if (typeof x === 'string') return names(() => l, null, x); const i = num(x); return l[i] || fail(t('dizin sınır dışında: {i}', { i })); },
  };
  const tr = (o, label, m) => { const r = ref(o); r.write(label, (e) => { normalizeOcs(e); transformEntity(e, m); }); return null; };
  const about = (p, m) => mul(translate(p[0], p[1]), mul(m, translate(-p[0], -p[1])));
  const own = (o) => { const r = ref(o); if (typeof r.id === 'string') fail(t('Yöntem yalnız çizimdeki nesnelerde kullanılabilir')); return r; };
  const copyOf = (o, m = I, label = 'VLA Copy') => { const r = own(o), e = clone(r.e); delete e.uid; delete e.handle; normalizeOcs(e); transformEntity(e, m); const [id] = doc().addEntities(label, [e]); return O(id); };
  const setOut = (q, v) => { if (!(q instanceof Sym)) fail(t('sembol bekleniyordu: {x}', { x: show(q) })); lisp.assign(q, v); };
  const box = (r) => {
    let b = r.it?.bbox;
    if (!b) { const o = []; tess(r.e, { m: I, layer: null, color: null, blocks: doc().blocks, depth: 0, styles: doc().textStyles }, o); b = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of o) for (const q of p.rings || [p.pts || (p.t === 'text' ? [p.x, p.y, p.x + (p.h || 0) * 0.8 * String(p.str || '').length, p.y + (p.h || 0)] : [])]) for (let i = 0; i + 1 < q.length; i += 2) { b[0] = Math.min(b[0], q[i]); b[1] = Math.min(b[1], q[i + 1]); b[2] = Math.max(b[2], q[i]); b[3] = Math.max(b[3], q[i + 1]); } }
    return Number.isFinite(b[0]) ? b : fail(t('Nesnenin sınır kutusu yok'));
  };
  const vert = (e, i) => (e.vertices || []).filter((q) => !(q.flag & 16))[num(i)] || fail(t('dizin sınır dışında: {i}', { i: num(i) }));
  const ENT = {
    Delete: (o) => { const r = own(o); if (doc().isLocked?.(r.it)) fail(t('nesne kilitli katmanda: {layer}', { layer: r.e.layer })); doc().deleteIds('VLA Delete', [r.id]); return null; },
    Erase: (o) => ENT.Delete(o), Update: () => null, Highlight: () => null,
    Move: (o, a, b) => { const p = pt(a), q = pt(b); return tr(o, 'VLA Move', translate(q[0] - p[0], q[1] - p[1])); },
    Rotate: (o, p, a) => tr(o, 'VLA Rotate', about(pt(p), rotate(num(a)))),
    ScaleEntity: (o, p, k) => { if (!(num(k) > 0)) fail(t('ölçek sıfırdan büyük olmalı')); return tr(o, 'VLA Scale', about(pt(p), scale(num(k), num(k)))); },
    Copy: (o) => copyOf(o),
    Mirror: (o, a, b) => { const p = pt(a), q = pt(b); if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-12) fail(t('hatalı nokta: {value}', { value: show(val(b)) })); const g = 2 * Math.atan2(q[1] - p[1], q[0] - p[0]); return copyOf(o, about(p, [Math.cos(g), Math.sin(g), Math.sin(g), -Math.cos(g), 0, 0]), 'VLA Mirror'); },
    /** ActiveX kuralı: daire/yayda artı uzaklık yarıçapı büyütür; çizgi ve çoklu çizgide artı → çizim yönünün sağı */
    Offset: (o, k) => {
      const r = own(o), dist = num(k), e = clone(r.e); normalizeOcs(e); if (!dist) fail(t('Uzaklık sıfır olamaz'));
      let p; if (e.type === 'CIRCLE' || e.type === 'ARC') { const a = e.type === 'ARC' ? (e.startAngle + (e.endAngle <= e.startAngle ? e.endAngle + 2 * Math.PI : e.endAngle)) / 2 : 0, R = e.radius + dist; if (!(R > 0)) fail(t('Ötelenemedi')); p = [e.center.x + (dist > 0 ? R * 2 : R / 2) * Math.cos(a), e.center.y + (dist > 0 ? R * 2 : R / 2) * Math.sin(a)]; }
      else { const C = base.curveFor(e) || fail(t('Ötelenemedi')), u = C.paramAt(C.length * 1e-3), q = C.point(u), v = C.deriv(u), l = Math.hypot(v[0], v[1]) || 1, s = Math.sign(dist), h = Math.min(Math.abs(dist), C.length) * 1e-3; p = [q[0] + (s * v[1] / l) * h, q[1] - (s * v[0] / l) * h]; }
      const n = offsetEntity(e, Math.abs(dist), p[0], p[1]); const l = (Array.isArray(n) ? n : [n]).filter(Boolean); if (!l.length) fail(t('Ötelenemedi'));
      for (const x of l) { delete x.uid; delete x.handle; } return array(VT.OBJECT, doc().addEntities('VLA Offset', l).map(O));
    },
    Explode: (o) => { const r = own(o), l = explodeEntity(doc(), r.e); if (!l?.length) fail(t('Nesne parçalanamadı')); for (const x of l) { delete x.uid; delete x.handle; } return array(VT.OBJECT, doc().addEntities('VLA Explode', l).map(O)); },
    GetBoundingBox: (o, a, b) => { const q = box(ref(o)), P = (x, y) => new SafeArray(VT.DOUBLE, [[0, 2]], [x, y, 0]); setOut(a, P(q[0], q[1])); setOut(b, P(q[2], q[3])); return null; },
    GetAttributes: (o) => { const r = own(o); return array(VT.OBJECT, (r.e.attribs || []).map((_, k) => O(`A|${r.id}|${k}`))); },
    GetConstantAttributes: (o) => { const r = own(o), n = r.e.name; return array(VT.OBJECT, attdefList(doc().blocks.get(n)).filter((x) => x.modes?.constant).map((x) => O(`E|${n}|${x.index}`))); },
    GetBulge: (o, i) => vert(ref(o).e, i).bulge || 0,
    SetBulge: (o, i, v) => { ref(o).write('VLA SetBulge', (e) => { vert(e, i).bulge = num(v); }); return null; },
    GetWidth: (o, i, a, b) => { const e = ref(o).e, q = vert(e, i); setOut(a, q.startWidth ?? e.constantWidth ?? 0); setOut(b, q.endWidth ?? e.constantWidth ?? 0); return null; },
    SetWidth: (o, i, a, b) => { ref(o).write('VLA SetWidth', (e) => { for (const q of e.vertices) { q.startWidth ??= e.constantWidth || 0; q.endWidth ??= e.constantWidth || 0; } e.constantWidth = 0; Object.assign(vert(e, i), { startWidth: num(a), endWidth: num(b) }); }); return null; },
    AddVertex: (o, i, p) => { const q = nums(p); ref(o).write('VLA AddVertex', (e) => { const k = num(i); if (!(k >= 0 && k <= e.vertices.length)) fail(t('dizin sınır dışında: {i}', { i: k })); e.vertices.splice(k, 0, { x: q[0], y: q[1], bulge: 0 }); }); return null; },
    IntersectWith: (o, other, ext) => { // 0 yok, 1 bu nesne, 2 öteki, 3 ikisi uzatılır
      const A = ref(o), B = ref(val(other)), m = num(ext), out = [];
      for (const x of itemShapes(A.e, doc().blocks) || []) for (const y of itemShapes(B.e, doc().blocks) || []) for (const p of extIntersectionsAll(x.sh, y.sh)) { if (!(m & 1) && !onShape(x.sh, p, 1e-8)) continue; if (!(m & 2) && !onShape(y.sh, p, 1e-8)) continue; if (!out.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-8)) out.push(p); }
      return array(VT.DOUBLE, out.flatMap((p) => [p[0], p[1], 0]));
    },
  };
  const more = vlaMore(lisp, host, { put, ref, own, pt, num, nums, str, val, copyOf, tr, about, setOut, O, array, doc, curveFor: base.curveFor, PROPS });
  Object.assign(ADD, more.ADD); Object.assign(ENT, more.ENT);
  const DOCM = {
    StartUndoMark: () => { undoBegin(doc(), 'LISP'); return null; }, EndUndoMark: () => { undoEnd(doc()); return null; }, Regen: () => { host.app?.renderer?.request?.(); return null; },
    GetVariable: (o, n) => makeVariant(lisp.globals.get(sym('GETVAR'))([str(n)], lisp)), SetVariable: (o, n, v) => { lisp.globals.get(sym('SETVAR'))([str(n), val(v)], lisp); return null; },
    HandleToObject: (o, h) => { const e = lisp.globals.get(sym('HANDENT'))([str(h)], lisp); return e ? O(e.id) : fail(t('Anahtar bulunamadı: {name}', { name: str(h) })); },
    ObjectIdToObject: (o, i) => { const id = Number(val(i)); return doc().items.has(id) ? O(id) : fail(t('Anahtar bulunamadı: {name}', { name: id })); },
    SendCommand: async (o, s) => { await host.command(parseScript(str(s))); return null; }, // (command …) ile aynı yol ve aynı izinler
    PurgeAll: async () => { await host.command(['-PURGE', 'A', '*', 'N']); return null; },
    Save: async () => { await host.command(['QSAVE']); return null; },
  };
  const TABLE = {
    LAYERS: { Add: (o, n) => { const s = str(n); if (!s || /[<>/\\":;?*|,=`]/.test(s)) fail(t('geçersiz katman adı: {name}', { name: s })); const k = findKey(doc().layers, s) ?? (newLayer(doc(), host, s), host.app?.onLayers?.(), s); return O(`T|LAYER|${k}`); } },
    BLOCKS: { Add: (o, p, n) => { let s = str(n); if (/^\*U$/i.test(s)) { let i = 1; while (doc().blocks.has('*U' + i)) i++; s = '*U' + i; } const k = findKey(doc().blocks, s), q = pt(p); if (k) return O(`B|${k}`); const bad = /^\*U\d+$/.test(s) ? null : blockNameError(doc(), s); if (bad) fail(bad); commitBlocks(doc(), 'VLA AddBlock', [{ name: s, before: null, after: { name: s, basePoint: xyz(q), entities: [] } }]); return O(`B|${s}`); } },
  };
  const REC = { Delete: (o) => fail(t('{name}: tablo kaydı LISP ile silinemez; PURGE kullanın', { name: rec(o).name })) };
  const APPM = { ZoomExtents: () => { host.app?.renderer?.zoomExtents?.(); return null; }, ZoomAll: () => { host.app?.renderer?.zoomExtents?.(); return null; }, ZoomPrevious: () => null, Update: () => null, ZoomWindow: (o, a, b) => { const p = pt(a), q = pt(b); host.app?.renderer?.zoomBox?.([Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])], 0); return null; } };
  const UTILM = { Prompt: (o, s) => { host.print?.(str(s)); return null; }, AngleFromXAxis: (o, a, b) => { const p = pt(a), q = pt(b), g = Math.atan2(q[1] - p[1], q[0] - p[0]); return g < 0 ? g + 2 * Math.PI : g; }, PolarPoint: (o, p, a, l) => { const q = pt(p); return point3Variant([q[0] + num(l) * Math.cos(num(a)), q[1] + num(l) * Math.sin(num(a)), q[2]]); } };
  const tables = (o) => { const k = kindOf(o); return k === 'ent' ? [ENT] : k === 'MS' ? [ADD, COLL] : k === 'BLOCK' ? [ADD, COLL, REC] : k === 'DOC' ? [DOCM] : k === 'APP' ? [APPM] : k === 'UTIL' ? [UTILM] : k === 'REC' ? [REC] : k === 'SS' ? [more.SS.methods, COLL] : [TABLE[k] || {}, COLL]; };
  const method = (o, name) => { for (const T0 of tables(o)) { const f = by(T0, name); if (f) return f; } return null; };
  const call = (o, name, args) => { if (!(o instanceof VlaObject)) fail(t('{fn}: hatalı bağımsız değişken tipi: VLA-OBJECT bekleniyordu: {value}', { fn: 'vla-' + name, value: show(o) })); const f = method(o, name) || known(name); return f(o, ...args); };

  for (const n of new Set([ENT, ADD, COLL, DOCM, APPM, UTILM, TABLE.LAYERS, more.SS.methods].flatMap(Object.keys))) d('VLA-' + n.toUpperCase(), ([o, ...a]) => call(o, n, a));
  for (const n of new Set(['Block', ...Object.keys(DOCP), ...Object.keys(APPP), ...Object.keys(BLK), ...Object.keys(LAYER)])) { const u = 'VLA-GET-' + n.toUpperCase(); if (!lisp.globals.has(sym(u))) d(u, ([o]) => lisp.vlaGet(o, n)); }
  for (const n of ['LayerOn', 'Freeze', 'Lock', 'Plottable', 'ActiveLayer']) d('VLA-PUT-' + n.toUpperCase(), ([o, v]) => lisp.vlaPut(o, n, v));

  const nm = (m) => (m instanceof Sym ? m.name : str(m));
  d('VLAX-INVOKE-METHOD', ([o, m, ...a]) => call(o, nm(m), a));
  d('VLAX-INVOKE', async ([o, m, ...a]) => toLisp(await call(o, nm(m), a)));
  d('VLAX-METHOD-APPLICABLE-P', ([o, m]) => (o instanceof VlaObject && method(o, nm(m)) ? T : null));
  d('VLAX-GET-ACAD-OBJECT', () => X('APP'));
  for (const n of ['VLAX-CREATE-OBJECT', 'VLAX-GET-OBJECT', 'VLAX-GET-OR-CREATE-OBJECT', 'VLAX-IMPORT-TYPE-LIBRARY', 'VLAX-OBJECT-RELEASED-P', 'VLAX-TYPEINFO-AVAILABLE-P']) d(n, () => null); // dış COM sunucusu yok (güvenlik)
  const list = (o) => items(o instanceof VlaObject ? o : fail(t('koleksiyon bekleniyordu: {x}', { x: show(o) }))) || fail(t('koleksiyon bekleniyordu: {x}', { x: show(o) }));
  d('VLAX-MAP-COLLECTION', async ([o, f], ip) => { for (const x of list(o)) await ip.apply(f, [x]); return o; });
  lisp.specials.set(sym('VLAX-FOR'), async (x, ip) => {
    const s = x[1]; if (!(s instanceof Sym)) fail(t('foreach: sembol bekleniyordu'));
    const l = list(await ip.eval(x[2], null)), fr = {}; let r = null;
    for (const it of l) { ip.bind(s, it, fr); try { for (let i = 3; i < x.length; i++) r = await ip.eval(x[i], null); } finally { ip.unbind(s, fr); } }
    return r;
  });
  d('VLAX-DUMP-OBJECT', ([o]) => { const e = kindOf(o) === 'ent' ? ref(o).e : null; if (e) for (const [k, P] of Object.entries(PROPS)) if ((!P.types || P.types.includes(e.type)) && (!P.when || P.when(e))) { let v; try { v = lisp.vlaGet(o, k); } catch { continue; } host.print?.(`\n;   ${k} = ${show(toLisp(v))}`); } return T; });
  for (const [k, v] of Object.entries({ acHatchPatternTypeUserDefined: 0, acHatchPatternTypePreDefined: 1, acHatchPatternTypeCustomDefined: 2, acExtendNone: 0, acExtendThisEntity: 1, acExtendOtherEntity: 2, acExtendBoth: 3, acActiveViewport: 0, acAllViewports: 1, acModelSpace: 1, acPaperSpace: 0, acAlignmentLeft: 0, acAlignmentCenter: 1, acAlignmentRight: 2, acAlignmentAligned: 3, acAlignmentMiddle: 4, acAlignmentFit: 5, acAlignmentTopLeft: 6, acAlignmentTopCenter: 7, acAlignmentTopRight: 8, acAlignmentMiddleLeft: 9, acAlignmentMiddleCenter: 10, acAlignmentMiddleRight: 11, acAlignmentBottomLeft: 12, acAlignmentBottomCenter: 13, acAlignmentBottomRight: 14 })) lisp.globals.set(sym(k), BigInt(v));

  return { kindOf, ref, getX, putX, isRef: (o) => o instanceof VlaObject && typeof o.id === 'string', isEnt: (o) => kindOf(o) === 'ent', objectName, ifaceOf: (id) => (id.startsWith('X|') ? IFACE[id.slice(2)] : id.startsWith('T|LAYER') ? 'IAcadLayer' : id.startsWith('B|') ? 'IAcadBlock' : id.startsWith('A|') ? 'IAcadAttributeReference' : 'IAcadObject') };
}
