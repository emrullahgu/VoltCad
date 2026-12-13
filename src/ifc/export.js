// IFC4 dışa aktarma (Dalga 3D, ifcout): yansız dışa aktarma modeli (src/ifc/collect.js) → IFC4 STEP metni. Saf mantık.
// Belge: docs/features/ifcout.md §2–6
//
// Yapı (ISO 16739-1:2018 IFC4 ADD2 TC1):
//   IfcProject ─(IfcRelAggregates)→ IfcSite → IfcBuilding → IfcBuildingStorey → IfcSpace…
//   IfcBuildingStorey ─(IfcRelContainedInSpatialStructure)→ elektrik elemanları
//   IfcElectricDistributionBoard ─(IfcRelAggregates)→ IfcProtectiveDevice… (pano cetveli)
//   eleman ─(IfcRelDefinesByType)→ IfcXxxType  (IfcRelDeclares ile projeye bildirilir)
//   eleman ─(IfcRelDefinesByProperties)→ IfcPropertySet / IfcElementQuantity
//   IfcDistributionCircuit ─(IfcRelAssignsToGroup)→ devre üyeleri; ─(IfcRelServicesBuildings)→ IfcBuilding
// Öznitelik sıraları IFC4 varlık tanımlarındaki sıradır (ör. IfcElement: GlobalId, OwnerHistory, Name, Description,
// ObjectType, ObjectPlacement, Representation, Tag, PredefinedType). Birimler SI: metre, m², m³, radyan, watt, amper, volt.
//
// web-ifc: plan yazmayı web-ifc ile öngörür; web-ifc bu dalda paketlenmediği için (package.json değişmez, ifcin §2.3)
// yazıcı yerleşiktir. Çıktı yerleşik okuyucu (src/ifc/step.js + model.js) ile ve — çalışma anında sağlanırsa — web-ifc
// ile yeniden açılarak doğrulanır (verifyExport, src/ifc/ids.js webIfcCounts).
import { StepWriter, stepStr, stepReal, stepInt, stepEnum, stepBool, ref, list, typed } from './stepwrite.js';
import { ifcGuid, validIfcGuid } from './guid.js';
import { IFC_CLASSES, psetsFor, CUSTOM_PSET } from './psets.js';
import { parseStep } from './step.js';
import { t, tOut } from '../i18n.js'; // IFC dosyasına yazılan varsayılan adlar: çıktı dili

export const IFC_SCHEMA = 'IFC4';
/** Dışa aktarılan ürün sınıfları (yeniden açma sayım karşılaştırmasında kullanılır) */
export const PRODUCT_CLASSES = [...Object.keys(IFC_CLASSES), 'IfcSpace'];

const UP = (s) => String(s).toUpperCase();
const LIGHTING_KINDS = new Set(['aydinlatma']);

/**
 * IFC4 metni üretir.
 * @param {{items: object[], circuits?: object[]}} model collectExport çıktısı
 * @param {object} o
 * @param {string} [o.seed] GlobalId tohumu (belge UID'si) — aynı tohum + aynı UID → aynı GlobalId
 * @param {string} [o.name] dosya adı · [o.time] zaman damgası (sn; belirlenimci çıktı için sabitlenebilir)
 * @param {string} [o.projectName] [o.siteName] [o.buildingName]
 * @param {{name?: string, elevation?: number, longName?: string}} [o.storey]
 * @param {string} [o.status] Pset_*.Status (NEW, EXISTING …) · [o.customPset] VoltCAD kümesi adı · [o.custom] VoltCAD kümesi yazılsın mı
 * @param {boolean} [o.types] tip nesneleri (varsayılan true) · [o.circuits] IfcDistributionCircuit (varsayılan true)
 * @param {string} [o.author] [o.org] [o.version]
 * @returns {{text: string, counts: object, products: object[], guids: Map<string, string>, warnings: string[]}}
 */
export function exportIfc(model, o = {}) {
  const seed = String(o.seed || 'voltcad');
  const time = Number.isFinite(+o.time) ? Math.floor(+o.time) : Math.floor(Date.now() / 1000);
  const W = new StepWriter();
  const warnings = [];
  const guids = new Map();
  const usedGuids = new Set();
  const G = (key, role = '') => {
    const g = ifcGuid(key, role, seed);
    if (usedGuids.has(g)) throw new Error(t('GlobalId çakışması: {key} {role}', { key, role }));
    usedGuids.add(g);
    if (!role) guids.set(key, g);
    return stepStr(g);
  };
  // ---- ortak kayıtlar
  const pt3 = (x, y, z) => { const k = `${stepReal(x)},${stepReal(y)},${stepReal(z)}`; return W.once(`p3:${k}`, 'IFCCARTESIANPOINT', [`(${k})`]); };
  const pt2 = (x, y) => { const k = `${stepReal(x)},${stepReal(y)}`; return W.once(`p2:${k}`, 'IFCCARTESIANPOINT', [`(${k})`]); };
  const dir3 = (x, y, z) => { const k = `${stepReal(x)},${stepReal(y)},${stepReal(z)}`; return W.once(`d3:${k}`, 'IFCDIRECTION', [`(${k})`]); };
  const ax3 = (x = 0, y = 0, z = 0, rot = 0) => {
    const r = Math.abs(rot) > 1e-12;
    return W.add('IFCAXIS2PLACEMENT3D', [ref(pt3(x, y, z)), r ? ref(dir3(0, 0, 1)) : '$', r ? ref(dir3(Math.cos(rot), Math.sin(rot), 0)) : '$']);
  };
  const ax2d = () => W.once('ax2d0', 'IFCAXIS2PLACEMENT2D', [ref(pt2(0, 0)), '$']);
  const person = W.add('IFCPERSON', ['$', stepStr(o.author || 'VoltCAD'), '$', '$', '$', '$', '$', '$']);
  const org = W.add('IFCORGANIZATION', ['$', stepStr(o.org || 'VoltCAD'), '$', '$', '$']);
  const po = W.add('IFCPERSONANDORGANIZATION', [ref(person), ref(org), '$']);
  const app = W.add('IFCAPPLICATION', [ref(org), stepStr(o.version || '1'), stepStr('VoltCAD'), stepStr('VoltCAD')]);
  const oh = ref(W.add('IFCOWNERHISTORY', [ref(po), ref(app), '$', '.ADDED.', '$', '$', '$', stepInt(time)]));
  // ---- birimler
  const si = (type, name, prefix = '$') => ref(W.add('IFCSIUNIT', ['*', `.${type}.`, prefix, `.${name}.`]));
  const units = W.add('IFCUNITASSIGNMENT', [list([
    si('LENGTHUNIT', 'METRE'), si('AREAUNIT', 'SQUARE_METRE'), si('VOLUMEUNIT', 'CUBIC_METRE'), si('PLANEANGLEUNIT', 'RADIAN'),
    si('POWERUNIT', 'WATT'), si('ELECTRICCURRENTUNIT', 'AMPERE'), si('ELECTRICVOLTAGEUNIT', 'VOLT'), si('FREQUENCYUNIT', 'HERTZ'),
  ])]);
  // ---- bağlamlar
  const ctx = W.add('IFCGEOMETRICREPRESENTATIONCONTEXT', ['$', stepStr('Model'), '3', stepReal(1e-5), ref(ax3()), ref(W.add('IFCDIRECTION', ['(0.,1.)']))]);
  const ctxBody = W.add('IFCGEOMETRICREPRESENTATIONSUBCONTEXT', [stepStr('Body'), stepStr('Model'), '*', '*', '*', '*', ref(ctx), '$', '.MODEL_VIEW.', '$']);
  const ctxAxis = W.add('IFCGEOMETRICREPRESENTATIONSUBCONTEXT', [stepStr('Axis'), stepStr('Model'), '*', '*', '*', '*', ref(ctx), '$', '.GRAPH_VIEW.', '$']);
  // ---- uzamsal yapı
  const project = W.add('IFCPROJECT', [G('project'), oh, stepStr(o.projectName || tOut('VoltCAD projesi')), stepStr(o.projectDesc || null), '$', '$', '$', list([ref(ctx)]), ref(units)]);
  const sitePl = W.add('IFCLOCALPLACEMENT', ['$', ref(ax3())]);
  const site = W.add('IFCSITE', [G('site'), oh, stepStr(o.siteName || tOut('Arsa')), '$', '$', ref(sitePl), '$', '$', '.ELEMENT.', '$', '$', '$', '$', '$']);
  const bldPl = W.add('IFCLOCALPLACEMENT', [ref(sitePl), ref(ax3())]);
  const building = W.add('IFCBUILDING', [G('building'), oh, stepStr(o.buildingName || tOut('Bina')), '$', '$', ref(bldPl), '$', '$', '.ELEMENT.', '$', '$', '$']);
  const st = o.storey || {};
  const elev = Number.isFinite(+st.elevation) ? +st.elevation : 0;
  const stPl = W.add('IFCLOCALPLACEMENT', [ref(bldPl), ref(ax3(0, 0, elev))]);
  const storey = W.add('IFCBUILDINGSTOREY', [G('storey'), oh, stepStr(st.name || tOut('Kat 1')), '$', '$', ref(stPl), '$', stepStr(st.longName || null), '.ELEMENT.', stepReal(elev)]);
  const relAgg = (key, whole, parts) => W.add('IFCRELAGGREGATES', [G(key, 'rel:agg'), oh, '$', '$', ref(whole), list(parts.map(ref))]);
  relAgg('project', project, [site]);
  relAgg('site', site, [building]);
  relAgg('building', building, [storey]);

  // ---- geometri
  const shape = (reps) => (reps.length ? ref(W.add('IFCPRODUCTDEFINITIONSHAPE', ['$', '$', list(reps.map(ref))])) : '$');
  const bodyRep = (b, it) => {
    if (!b) return null;
    if (b.kind === 'box') {
      if (!(b.dx > 0 && b.dy > 0 && b.dz > 0)) return null;
      const prof = W.add('IFCRECTANGLEPROFILEDEF', ['.AREA.', '$', ref(ax2d()), stepReal(b.dx), stepReal(b.dy)]);
      const solid = W.add('IFCEXTRUDEDAREASOLID', [ref(prof), ref(ax3(0, 0, b.z0 || 0)), ref(dir3(0, 0, 1)), stepReal(b.dz)]);
      return W.add('IFCSHAPEREPRESENTATION', [ref(ctxBody), stepStr('Body'), stepStr('SweptSolid'), list([ref(solid)])]);
    }
    if (b.kind === 'extrude') {
      const ring = b.ring || [];
      if (ring.length < 3 || !(b.depth > 0)) return null;
      const pts = [...ring, ring[0]].map((p) => ref(pt2(p[0], p[1])));
      const pl = W.add('IFCPOLYLINE', [list(pts)]);
      const prof = W.add('IFCARBITRARYCLOSEDPROFILEDEF', ['.AREA.', stepStr(it?.name || null), ref(pl)]);
      const solid = W.add('IFCEXTRUDEDAREASOLID', [ref(prof), ref(ax3()), ref(dir3(0, 0, 1)), stepReal(b.depth)]);
      return W.add('IFCSHAPEREPRESENTATION', [ref(ctxBody), stepStr('Body'), stepStr('SweptSolid'), list([ref(solid)])]);
    }
    if (b.kind === 'mesh') {
      const P = b.pos, T = b.tri;
      if (!P?.length || !T?.length) return null;
      const coords = [];
      for (let i = 0; i < P.length; i += 3) coords.push(`(${stepReal(P[i])},${stepReal(P[i + 1])},${stepReal(P[i + 2])})`);
      const idx = [];
      for (let i = 0; i < T.length; i += 3) idx.push(`(${T[i] + 1},${T[i + 1] + 1},${T[i + 2] + 1})`);
      const plist = W.add('IFCCARTESIANPOINTLIST3D', [list(coords)]);
      const fs = W.add('IFCTRIANGULATEDFACESET', [ref(plist), '$', stepBool(b.closed !== false), list(idx), '$']);
      return W.add('IFCSHAPEREPRESENTATION', [ref(ctxBody), stepStr('Body'), stepStr('Tessellation'), list([ref(fs)])]);
    }
    if (b.kind === 'disk') {
      if (!(b.pts?.length >= 2) || !(b.r > 0)) return null;
      const pl = W.add('IFCPOLYLINE', [list(b.pts.map((p) => ref(pt3(p[0], p[1], p[2]))))]);
      const solid = W.add('IFCSWEPTDISKSOLID', [ref(pl), stepReal(b.r), '$', '$', '$']);
      return W.add('IFCSHAPEREPRESENTATION', [ref(ctxBody), stepStr('Body'), stepStr('AdvancedSweptSolid'), list([ref(solid)])]);
    }
    return null;
  };
  const axisRep = (pts) => {
    if (!(pts?.length >= 2)) return null;
    const pl = W.add('IFCPOLYLINE', [list(pts.map((p) => ref(pt3(p[0], p[1], p[2]))))]);
    return W.add('IFCSHAPEREPRESENTATION', [ref(ctxAxis), stepStr('Axis'), stepStr('Curve3D'), list([ref(pl)])]);
  };

  // ---- özellik kümeleri
  const propValue = (p) => {
    if (p.enum) {
      const en = W.once(`enum:${p.enum.join(',')}`, 'IFCPROPERTYENUMERATION', [stepStr(`${p.name}Enum`), list(p.enum.map((v) => typed('IFCLABEL', v))), '$']);
      return W.add('IFCPROPERTYENUMERATEDVALUE', [stepStr(p.name), '$', list([typed('IFCLABEL', p.value)]), ref(en)]);
    }
    return W.add('IFCPROPERTYSINGLEVALUE', [stepStr(p.name), '$', typed(p.type, p.value), '$']);
  };
  const quantity = (q) => {
    const T = UP(q.type);
    return W.add(T, [stepStr(q.name), '$', '$', stepReal(q.value), '$']);
  };
  const defsByProps = (key, obj, sets) => {
    for (const s of sets) {
      let def;
      if (s.qto) def = W.add('IFCELEMENTQUANTITY', [G(key, `qto:${s.name}`), oh, stepStr(s.name), '$', '$', list(s.props.map((q) => ref(quantity(q))))]);
      else def = W.add('IFCPROPERTYSET', [G(key, `pset:${s.name}`), oh, stepStr(s.name), '$', list(s.props.map((p) => ref(propValue(p))))]);
      W.add('IFCRELDEFINESBYPROPERTIES', [G(key, `rel:${s.name}`), oh, '$', '$', list([ref(obj)]), ref(def)]);
    }
  };

  // ---- ürünler
  const items = model?.items || [];
  const products = [];
  const byKey = new Map();
  const contained = [];
  const spaces = [];
  const children = new Map(); // ana öğe anahtarı → alt ürün kimlikleri
  const typeGroups = new Map(); // typeKey → {cls, pre, name, block, members: []}
  for (const it of items) {
    const C = IFC_CLASSES[it.cls];
    if (!C && it.cls !== 'IfcSpace') { warnings.push(t('Desteklenmeyen sınıf atlandı: {cls}', { cls: it.cls })); continue; }
    const at = it.at || [0, 0, 0];
    const pl = W.add('IFCLOCALPLACEMENT', [ref(stPl), ref(ax3(at[0], at[1], at[2], it.rot || 0))]);
    const reps = [];
    const br = bodyRep(it.body, it);
    if (it.axis) { const a = axisRep(it.axis); if (a) reps.push(a); }
    if (br) reps.push(br);
    const shp = shape(reps);
    let id;
    if (it.cls === 'IfcSpace') {
      id = W.add('IFCSPACE', [G(it.key), oh, stepStr(it.name), stepStr(it.desc || null), '$', ref(pl), shp, stepStr(it.longName || null), '.ELEMENT.', stepEnum(it.pre || 'INTERNAL'), '$']);
      spaces.push(id);
    } else {
      const pre = it.pre || 'NOTDEFINED';
      id = W.add(UP(it.cls), [G(it.key), oh, stepStr(it.name), stepStr(it.desc || null), stepStr(pre === 'USERDEFINED' ? it.objectType || 'USERDEFINED' : null), ref(pl), shp, stepStr(it.tag || null), stepEnum(pre)]);
      if (it.parent && byKey.has(it.parent)) { let a = children.get(it.parent); if (!a) children.set(it.parent, (a = [])); a.push(id); } else contained.push(id);
      if (o.types !== false && it.typeKey) {
        let g = typeGroups.get(it.typeKey);
        if (!g) { g = { cls: it.cls, pre, name: it.typeName || tOut(C.label), block: it.p?.block || null, objectType: it.objectType || null, members: [] }; typeGroups.set(it.typeKey, g); }
        g.members.push(id);
      }
    }
    byKey.set(it.key, id);
    products.push({ key: it.key, id, guid: guids.get(it.key), cls: it.cls, name: it.name, pre: it.pre || null });
    defsByProps(it.key, id, psetsFor(it, { status: o.status, customName: o.customPset || CUSTOM_PSET, custom: o.custom !== false }));
  }
  if (spaces.length) relAgg('storey', storey, spaces);
  for (const [k, ids] of children) relAgg(k, byKey.get(k), ids);
  if (contained.length) W.add('IFCRELCONTAINEDINSPATIALSTRUCTURE', [G('storey', 'rel:contains'), oh, '$', '$', list(contained.map(ref)), ref(storey)]);

  // ---- tipler
  const typeIds = [];
  for (const [tk, g] of typeGroups) {
    const C = IFC_CLASSES[g.cls];
    const tid = W.add(UP(C.type), [G(`type:${tk}`), oh, stepStr(g.name), '$', '$', '$', '$', '$', stepStr(g.pre === 'USERDEFINED' ? g.objectType || g.block : g.block), stepEnum(g.pre)]);
    typeIds.push(tid);
    W.add('IFCRELDEFINESBYTYPE', [G(`type:${tk}`, 'rel:type'), oh, '$', '$', list(g.members.map(ref)), ref(tid)]);
  }
  if (typeIds.length) W.add('IFCRELDECLARES', [G('project', 'rel:declares'), oh, '$', '$', ref(project), list(typeIds.map(ref))]);

  // ---- devreler
  if (o.circuits !== false) {
    const sys = [];
    for (const c of model?.circuits || []) {
      const members = c.members.map((k) => byKey.get(k)).filter(Boolean);
      if (!members.length) continue;
      const pre = LIGHTING_KINDS.has(c.kind) ? 'LIGHTING' : 'ELECTRICAL';
      const cid = W.add('IFCDISTRIBUTIONCIRCUIT', [G(`circuit:${c.key}`), oh, stepStr(c.key), stepStr(c.desc || null), '$', stepStr(c.desc || null), stepEnum(pre)]);
      W.add('IFCRELASSIGNSTOGROUP', [G(`circuit:${c.key}`, 'rel:group'), oh, '$', '$', list(members.map(ref)), '$', ref(cid)]);
      sys.push([c.key, cid]);
    }
    // IfcRelServicesBuildings tek sistem (RelatingSystem) alır: her devre için ayrı ilişki
    sys.forEach(([ck, cid]) => W.add('IFCRELSERVICESBUILDINGS', [G(`circuit:${ck}`, 'rel:services'), oh, '$', '$', ref(cid), list([ref(building)])]));
  }

  const text = W.text({ schema: IFC_SCHEMA, name: o.name || 'voltcad.ifc', time, author: o.author || '', org: o.org || 'VoltCAD', app: `VoltCAD ${o.version || ''}`.trim() });
  return { text, counts: W.counts(), products, guids, warnings };
}

/** Ürün sınıfı sayıları (büyük harfli IFC türü → sayı) — ürün listesinden */
export function productCounts(products) {
  const out = {};
  for (const p of products) { const T = UP(p.cls); out[T] = (out[T] || 0) + 1; }
  return out;
}

const ROOT_TYPES = new Set(['IFCPROJECT', 'IFCSITE', 'IFCBUILDING', 'IFCBUILDINGSTOREY', 'IFCSPACE', 'IFCPROPERTYSET', 'IFCELEMENTQUANTITY', 'IFCDISTRIBUTIONCIRCUIT',
  ...Object.keys(IFC_CLASSES).map(UP), ...Object.values(IFC_CLASSES).map((c) => UP(c.type))]);
/** IfcRoot alt türü mü (ilk öznitelik GlobalId) — yalnız bu yazıcının ürettiği türler için */
const isRootType = (t) => ROOT_TYPES.has(t) || /^IFCREL/.test(t);

/**
 * Dışa aktarılan metni yerleşik STEP okuyucusuyla yeniden açar ve denetler: tür sayıları, GlobalId biçimi ve tekliği,
 * çözülemeyen başvurular, şema.
 * @param {string} text
 * @param {object} [expected] beklenen tür sayıları (exportIfc().counts ya da productCounts)
 * @returns {{ok: boolean, schema, counts: object, mismatches: {type, expected, found}[], badGuids: string[], dupGuids: string[], danglingRefs: number}}
 */
export function verifyExport(text, expected = null) {
  const M = parseStep(text);
  const counts = Object.fromEntries([...M.types()].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  const mismatches = [];
  if (expected) for (const [t, n] of Object.entries(expected)) { const f = counts[UP(t)] || 0; if (f !== n) mismatches.push({ type: UP(t), expected: n, found: f }); }
  const seen = new Set(), dup = new Set(), bad = [];
  let dangling = 0;
  for (const [t] of M.types()) {
    for (const id of M.byType(t)) {
      const e = M.get(id);
      const a = e?.args || [];
      // IfcRoot alt türleri: ilk öznitelik GlobalId (dizgi, 22 karakter)
      if (typeof a[0] === 'string' && isRootType(t)) {
        if (!validIfcGuid(a[0])) bad.push(a[0]);
        if (seen.has(a[0])) dup.add(a[0]); else seen.add(a[0]);
      }
      const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object' && typeof v.ref === 'number' && !M.get(v.ref)) dangling++; };
      a.forEach(walk);
    }
  }
  return { ok: !mismatches.length && !bad.length && !dup.size && !dangling && M.schema === IFC_SCHEMA, schema: M.schema, counts, mismatches, badGuids: bad, dupGuids: [...dup], danglingRefs: dangling, guidCount: seen.size };
}
