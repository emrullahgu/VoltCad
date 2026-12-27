// IFC4 dışa aktarma (Dalga 3D, ifcout): IDS (Information Delivery Specification) 1.0 okuma ve IFC dosyasını doğrulama.
// Saf mantık (DOM yok). Belge: docs/features/ifcout.md §7
//
// IDS biçimi buildingSMART'ın yayımladığı XML şemasıdır (ids.xsd, CC BY-ND 4.0): şema DEPOYA KOPYALANMAZ ve
// DEĞİŞTİRİLMEZ, yalnız belgelenen öğe ve öznitelik adları okunur. Bu modül bir "ifctester"ın alt kümesidir; referans
// doğrulayıcı IfcOpenShell ifctester'dır (tools/validate/ids/, yalnız geliştirici).
//
// Desteklenen yüzeyler (facet) ve anlamları (IDS 1.0 belgesindeki kurallar, kendi ifademizle):
//   entity        IFC sınıf adı (büyük harf, alt sınıflar dahil DEĞİL) + isteğe bağlı PredefinedType (USERDEFINED ise ObjectType;
//                 örnekte NOTDEFINED / boşsa tip nesnesinin PredefinedType'ı / ElementType'ı)
//   attribute     öznitelik adı (desen olabilir) + değer; boş dizgi ve $ "değer yok" sayılır
//   property      özellik kümesi + özellik adı (desen olabilir) + değer + dataType; tip nesnesinin kümeleri devralınır, örnekteki
//                 aynı ad önceliklidir; IfcElementQuantity miktarları da özellik sayılır; uzunluk / alan / hacim SI'ya çevrilir
//   classification sistem (IfcClassification.Name) + değer (IfcClassificationReference.Identification)
//   material      malzeme adı ya da kategorisi (IfcMaterial, liste, katman kümesi, bileşen kümesi)
//   partOf        ilişki (IFCRELAGGREGATES, IFCRELNESTS, IFCRELCONTAINEDINSPATIALSTRUCTURE, IFCRELASSIGNSTOGROUP,
//                 IFCRELVOIDSELEMENT, IFCRELFILLSELEMENT) üzerinden üst nesne entity yüzeyine uymalı (zincir boyunca)
// Değer kısıtı: simpleValue ya da xs:restriction (enumeration, pattern, min/maxInclusive, min/maxExclusive, length,
// minLength, maxLength). Gerçek sayılar 1e-6 göreli toleransla karşılaştırılır.
// Kardinalite: gereksinimlerde required (varsayılan) / optional / prohibited; uygulanabilirlikte minOccurs / maxOccurs
// (minOccurs ≥ 1: en az bir uygulanabilir nesne olmalı; maxOccurs = 0: uygulanabilir nesne olmamalı).
import { parseStep, isRef, num, str, enumOf } from './step.js';
import { unitsOf } from './model.js';
import { compilePattern, PatternBudgetError } from './xsdpattern.js'; // Ü7
import { t, tOut } from '../i18n.js'; // XML hataları arayüz (t); doğrulama nedenleri / notları rapora ve CSV'ye yazılır (tOut)
import { csvRow, csvCellQ } from '../csvout.js';

// ---------------------------------------------------------------- küçük XML okuyucu

const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const unesc = (s) => s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (m, k) => { if (k[0] !== '#') return ENT[k]; const c = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10); return c <= 0x10FFFF ? String.fromCodePoint(c) : m; });
const local = (n) => { const i = n.indexOf(':'); return i >= 0 ? n.slice(i + 1) : n; };

/**
 * XML → ağaç {name (önek atılmış), attrs, children, text}. Bildirimler, yorumlar, DOCTYPE ve işleme talimatları atlanır.
 * @param {string} xml
 */
export function parseXml(xml) {
  const s = String(xml || '').replace(/^﻿/, '');
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  let i = 0;
  const N = s.length;
  while (i < N) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { stack[stack.length - 1].text += unesc(s.slice(i)); break; }
    if (lt > i) stack[stack.length - 1].text += unesc(s.slice(i, lt));
    if (s.startsWith('<!--', lt)) { const e = s.indexOf('-->', lt + 4); i = e < 0 ? N : e + 3; continue; }
    if (s.startsWith('<![CDATA[', lt)) { const e = s.indexOf(']]>', lt + 9); stack[stack.length - 1].text += s.slice(lt + 9, e < 0 ? N : e); i = e < 0 ? N : e + 3; continue; }
    if (s.startsWith('<?', lt)) { const e = s.indexOf('?>', lt + 2); i = e < 0 ? N : e + 2; continue; }
    if (s.startsWith('<!', lt)) { const e = s.indexOf('>', lt + 2); i = e < 0 ? N : e + 1; continue; }
    if (s[lt + 1] === '/') {
      const e = s.indexOf('>', lt);
      if (e < 0) throw new Error(t('XML: kapanmamış bitiş etiketi'));
      const nm = local(s.slice(lt + 2, e).trim());
      const top = stack.length > 1 ? stack.pop() : null;
      if (!top || top.name !== nm) throw new Error(top ? t('XML: beklenmeyen bitiş etiketi </{tag}> (<{open}> açık)', { tag: nm, open: top.name }) : t('XML: beklenmeyen bitiş etiketi </{tag}>', { tag: nm }));
      i = e + 1;
      continue;
    }
    // başlangıç etiketi
    let j = lt + 1;
    while (j < N && !/[\s/>]/.test(s[j])) j++;
    const el = { name: local(s.slice(lt + 1, j)), attrs: {}, children: [], text: '' };
    for (;;) {
      while (j < N && /\s/.test(s[j])) j++;
      if (s[j] === '/' && s[j + 1] === '>') { j += 2; stack[stack.length - 1].children.push(el); break; }
      if (s[j] === '>') { j++; stack[stack.length - 1].children.push(el); stack.push(el); break; }
      if (j >= N) throw new Error(t('XML: kapanmamış etiket'));
      let k = j;
      while (k < N && !/[\s=/>]/.test(s[k])) k++;
      if (k === j) throw new Error(t('XML: geçersiz etiket <{tag}>', { tag: el.name })); // Ü7 fuzz: "<a/b>" ya da "<a =" ilerlemeden sonsuz döngüdeydi
      const an = s.slice(j, k);
      while (k < N && /\s/.test(s[k])) k++;
      if (s[k] !== '=') { el.attrs[local(an)] = ''; j = k; continue; }
      k++;
      while (k < N && /\s/.test(s[k])) k++;
      const q = s[k];
      if (q !== '"' && q !== "'") throw new Error(t('XML: öznitelik değeri tırnaksız ({name})', { name: an }));
      const e = s.indexOf(q, k + 1);
      if (e < 0) throw new Error(t('XML: kapanmamış öznitelik değeri'));
      if (!/^xmlns(:|$)/.test(an)) el.attrs[local(an)] = unesc(s.slice(k + 1, e));
      j = e + 1;
    }
    i = j;
  }
  if (stack.length > 1) throw new Error(t('XML: kapanmamış öğe <{tag}>', { tag: stack[stack.length - 1].name }));
  return root;
}
const kids = (el, name) => (el?.children || []).filter((c) => c.name === name);
const kid = (el, name) => kids(el, name)[0] || null;
const textOf = (el) => (el ? (el.text + el.children.map(textOf).join('')).trim() : '');

// ---------------------------------------------------------------- IDS modeli

/** IDS değer öğesi (simpleValue | restriction) → kısıt ya da null */
function parseValue(el) {
  if (!el) return null;
  const sv = kid(el, 'simpleValue');
  if (sv) return { simple: textOf(sv) };
  const r = kid(el, 'restriction');
  if (!r) return null;
  const v = { base: local(r.attrs.base || '') };
  for (const c of r.children) {
    const val = c.attrs.value ?? '';
    if (c.name === 'enumeration') (v.enumeration ||= []).push(val);
    else if (c.name === 'pattern') { (v.pattern ||= []).push(val); if (!patternOf(val)) (v.unsupported ||= []).push('pattern'); } // Ü7: derlenemeyen desen "uymadı" değil "değerlendirilemedi"
    else if (['minInclusive', 'maxInclusive', 'minExclusive', 'maxExclusive'].includes(c.name)) v[c.name] = +val;
    else if (['length', 'minLength', 'maxLength'].includes(c.name)) v[c.name] = parseInt(val, 10);
    else if (c.name !== 'annotation') (v.unsupported ||= []).push(c.name); // ör. totalDigits / fractionDigits: değerlendirilemez
  }
  return v;
}
const card = (el) => { const c = String(el.attrs.cardinality || 'required').toLowerCase(); return c === 'optional' || c === 'prohibited' ? c : 'required'; };

function parseFacet(el, inReq) {
  switch (el.name) {
    case 'entity': return { kind: 'entity', name: parseValue(kid(el, 'name')), predefinedType: parseValue(kid(el, 'predefinedType')) };
    case 'attribute': return { kind: 'attribute', name: parseValue(kid(el, 'name')), value: parseValue(kid(el, 'value')), cardinality: inReq ? card(el) : 'required' };
    case 'property': return { kind: 'property', propertySet: parseValue(kid(el, 'propertySet')), baseName: parseValue(kid(el, 'baseName')), value: parseValue(kid(el, 'value')), dataType: el.attrs.dataType ? String(el.attrs.dataType).toUpperCase() : null, cardinality: inReq ? card(el) : 'required' };
    case 'classification': return { kind: 'classification', system: parseValue(kid(el, 'system')), value: parseValue(kid(el, 'value')), cardinality: inReq ? card(el) : 'required' };
    case 'material': return { kind: 'material', value: parseValue(kid(el, 'value')), cardinality: inReq ? card(el) : 'required' };
    case 'partOf': {
      const en = kid(el, 'entity');
      return { kind: 'partOf', relation: el.attrs.relation ? String(el.attrs.relation).toUpperCase() : null, entity: en ? parseFacet(en, false) : null, cardinality: inReq ? card(el) : 'required' };
    }
    default: return { kind: 'unknown', tag: el.name };
  }
}

/**
 * IDS XML → {title, version, specs: [{name, identifier, description, instructions, ifcVersion: string[], minOccurs, maxOccurs, applicability, requirements}]}
 */
export function parseIds(xml) {
  const root = parseXml(xml);
  const ids = kid(root, 'ids');
  if (!ids) throw new Error(t('IDS dosyası değil (<ids> kök öğesi yok)'));
  const info = kid(ids, 'info');
  const specsEl = kid(ids, 'specifications');
  const specs = [];
  for (const sp of kids(specsEl, 'specification')) {
    const ap = kid(sp, 'applicability');
    const rq = kid(sp, 'requirements');
    const minO = ap?.attrs.minOccurs ?? sp.attrs.minOccurs ?? '0';
    const maxO = ap?.attrs.maxOccurs ?? sp.attrs.maxOccurs ?? 'unbounded';
    specs.push({
      name: sp.attrs.name || `Belirtim ${specs.length + 1}`, identifier: sp.attrs.identifier || '', description: sp.attrs.description || '', instructions: sp.attrs.instructions || '',
      ifcVersion: String(sp.attrs.ifcVersion || '').split(/\s+/).filter(Boolean).map((v) => v.toUpperCase()),
      minOccurs: parseInt(minO, 10) || 0, maxOccurs: maxO === 'unbounded' ? Infinity : parseInt(maxO, 10),
      applicability: (ap?.children || []).map((c) => parseFacet(c, false)),
      requirements: (rq?.children || []).map((c) => parseFacet(c, true)),
    });
  }
  return { title: textOf(kid(info, 'title')), version: textOf(kid(info, 'version')), author: textOf(kid(info, 'author')), specs };
}

// ---------------------------------------------------------------- değer eşleme

const isNumStr = (s) => /^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$/.test(String(s));
const numEq = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
const patCache = new Map();
/** Derlenmiş xs:pattern (src/ifc/xsdpattern.js: geri izlemesiz, süresi sınırlı) ya da null */
function patternOf(p) {
  let c = patCache.get(p);
  if (c === undefined) {
    if (patCache.size > 500) patCache.clear();
    const P = compilePattern(p);
    c = P && { P, memo: new Map() };
    patCache.set(p, c);
  }
  return c;
}
/** Bir doğrulamadaki bütün desen eşlemelerinin toplam adımı (≈ 10 sn); aşılırsa belirtim "değerlendirilemedi" olur */
export const PATTERN_BUDGET = 5e8;
let budget = null; // validateIds sırasında ortak bütçe
function patternTest(p, v) {
  const c = patternOf(p);
  if (!c) return false;
  const s = String(v);
  let r = s.length <= 200 ? c.memo.get(s) : undefined; // aynı ad binlerce nesnede yinelenir
  if (r === undefined) {
    r = c.P.test(s, budget || undefined);
    if (s.length <= 200) { if (c.memo.size > 5000) c.memo.clear(); c.memo.set(s, r); }
  }
  return r;
}
function eqOne(expect, v) {
  if (typeof v === 'boolean') return String(expect).toLowerCase() === String(v);
  if (typeof v === 'number') return isNumStr(expect) && numEq(+expect, v);
  return String(expect) === String(v);
}
/** Kısıt (simple / restriction) gerçek değere uyuyor mu */
export function matchValue(V, v) {
  if (!V) return true;
  if (v == null || v === '') return false;
  if ('simple' in V) return eqOne(V.simple, v);
  if (V.enumeration && !V.enumeration.some((x) => eqOne(x, v))) return false;
  if (V.pattern && !V.pattern.every((p) => patternTest(p, v))) return false;
  const n = typeof v === 'number' ? v : isNumStr(v) ? +v : NaN;
  if (V.minInclusive != null && !(n >= V.minInclusive - 1e-9 * Math.abs(V.minInclusive))) return false;
  if (V.maxInclusive != null && !(n <= V.maxInclusive + 1e-9 * Math.abs(V.maxInclusive))) return false;
  if (V.minExclusive != null && !(n > V.minExclusive)) return false;
  if (V.maxExclusive != null && !(n < V.maxExclusive)) return false;
  const L = String(v).length;
  if (V.length != null && L !== V.length) return false;
  if (V.minLength != null && L < V.minLength) return false;
  if (V.maxLength != null && L > V.maxLength) return false;
  return true;
}
const nameMatch = (V, name) => (V ? matchValue(V, name) : true);
const vText = (V) => (!V ? '*' : 'simple' in V ? V.simple : V.enumeration ? V.enumeration.join(' | ') : V.pattern ? `/${V.pattern.join('/')}/` : tOut('kısıt'));

// ---------------------------------------------------------------- IFC görünümü

const ROOT = ['GlobalId', 'OwnerHistory', 'Name', 'Description'];
const OBJ = [...ROOT, 'ObjectType'];
const PROD = [...OBJ, 'ObjectPlacement', 'Representation'];
const ELEM = [...PROD, 'Tag', 'PredefinedType'];
const SPAT = [...PROD, 'LongName', 'CompositionType'];
const TYPE = [...ROOT, 'ApplicableOccurrence', 'HasPropertySets', 'RepresentationMaps', 'Tag', 'ElementType', 'PredefinedType'];
/** Öznitelik adları (IFC4 sırası); bilinmeyen sınıfta eleman / tip / nesne varsayılır */
const ATTRS = {
  IFCPROJECT: [...OBJ, 'LongName', 'Phase', 'RepresentationContexts', 'UnitsInContext'],
  IFCSITE: [...SPAT, 'RefLatitude', 'RefLongitude', 'RefElevation', 'LandTitleNumber', 'SiteAddress'],
  IFCBUILDING: [...SPAT, 'ElevationOfRefHeight', 'ElevationOfTerrain', 'BuildingAddress'],
  IFCBUILDINGSTOREY: [...SPAT, 'Elevation'],
  IFCSPACE: [...SPAT, 'PredefinedType', 'ElevationWithFlooring'],
  IFCDISTRIBUTIONCIRCUIT: [...OBJ, 'LongName', 'PredefinedType'],
  IFCDISTRIBUTIONSYSTEM: [...OBJ, 'LongName', 'PredefinedType'],
  IFCPROPERTYSET: [...ROOT, 'HasProperties'],
  IFCELEMENTQUANTITY: [...ROOT, 'MethodOfMeasurement', 'Quantities'],
};
function attrNames(type, n) {
  if (ATTRS[type]) return ATTRS[type];
  if (/TYPE$/.test(type) && n >= 9) return TYPE.slice(0, n);
  if (n >= 8) return ELEM.slice(0, n);
  return OBJ.slice(0, n);
}
const GUID_RE = /^[0-3][0-9A-Za-z_$]{21}$/;
const QTY_TYPE = { IFCQUANTITYLENGTH: 'IFCLENGTHMEASURE', IFCQUANTITYAREA: 'IFCAREAMEASURE', IFCQUANTITYVOLUME: 'IFCVOLUMEMEASURE', IFCQUANTITYCOUNT: 'IFCCOUNTMEASURE', IFCQUANTITYWEIGHT: 'IFCMASSMEASURE', IFCQUANTITYTIME: 'IFCTIMEMEASURE' };
const LEN_T = new Set(['IFCLENGTHMEASURE', 'IFCPOSITIVELENGTHMEASURE', 'IFCNONNEGATIVELENGTHMEASURE']);

/** STEP değeri → IDS karşılaştırma değeri ({type, value}); başvuru ve liste için {ref: true} */
function plain(v) {
  if (v == null) return { value: null };
  if (typeof v === 'string' || typeof v === 'number') return { value: v === '' ? null : v };
  const e = enumOf(v);
  if (e != null) return { value: e === 'T' ? true : e === 'F' ? false : e === 'U' ? null : e };
  if (typeof v === 'object' && v.type && 'value' in v) { const p = plain(v.value); return { type: String(v.type).toUpperCase(), value: p.value }; }
  if (Array.isArray(v) || isRef(v)) return { value: v, ref: true };
  return { value: null };
}

/**
 * IFC modelinden IDS görünümü (tembel; nesne başına önbellekli).
 * @param {string|Uint8Array|object} input IFC metni / baytları ya da parseStep çıktısı
 */
export function ifcView(input) {
  const M = typeof input?.byType === 'function' ? input : parseStep(input);
  const U = unitsOf(M);
  const scaleOf = (t) => (LEN_T.has(t) ? U.length : t === 'IFCAREAMEASURE' ? U.area : t === 'IFCVOLUMEMEASURE' ? U.volume : 1);
  const relBy = (types, objIdx, tgtIdx) => {
    const m = new Map();
    for (const t of types) for (const rid of M.byType(t)) {
      const a = M.get(rid)?.args || [];
      const tgt = a[tgtIdx];
      const objs = Array.isArray(a[objIdx]) ? a[objIdx] : [a[objIdx]];
      for (const o of objs) if (isRef(o) && isRef(tgt)) { let l = m.get(o.ref); if (!l) m.set(o.ref, (l = [])); l.push(tgt.ref); }
    }
    return m;
  };
  const defProps = relBy(['IFCRELDEFINESBYPROPERTIES'], 4, 5);
  const defType = relBy(['IFCRELDEFINESBYTYPE'], 4, 5);
  const classif = relBy(['IFCRELASSOCIATESCLASSIFICATION'], 4, 5);
  const mats = relBy(['IFCRELASSOCIATESMATERIAL'], 4, 5);
  const parents = {
    IFCRELAGGREGATES: relBy(['IFCRELAGGREGATES'], 5, 4),
    IFCRELNESTS: relBy(['IFCRELNESTS'], 5, 4),
    IFCRELCONTAINEDINSPATIALSTRUCTURE: relBy(['IFCRELCONTAINEDINSPATIALSTRUCTURE'], 4, 5),
    IFCRELASSIGNSTOGROUP: relBy(['IFCRELASSIGNSTOGROUP'], 4, 6),
    IFCRELVOIDSELEMENT: relBy(['IFCRELVOIDSELEMENT'], 5, 4),
    IFCRELFILLSELEMENT: relBy(['IFCRELFILLSELEMENT'], 5, 4),
  };
  const cache = new Map();
  const attrsOf = (id) => {
    const e = M.get(id);
    if (!e) return {};
    const names = attrNames(e.type, e.args.length);
    const o = {};
    names.forEach((n, i) => { o[n] = plain(e.args[i]); });
    return o;
  };
  const psetMap = (setIds, out) => {
    for (const sid of setIds || []) {
      const s = M.get(sid);
      if (!s) continue;
      const nm = str(s.args[2]);
      if (!nm) continue;
      let ps = out.get(nm);
      if (!ps) out.set(nm, (ps = new Map()));
      const list = s.type === 'IFCPROPERTYSET' ? s.args[4] : s.type === 'IFCELEMENTQUANTITY' ? s.args[5] : null;
      for (const r of list || []) {
        const p = isRef(r) ? M.get(r.ref) : null;
        if (!p) continue;
        const pn = str(p.args[0]);
        if (!pn || ps.has(pn)) continue;
        let vals = [], type = null;
        if (p.type === 'IFCPROPERTYSINGLEVALUE') { const q = plain(p.args[2]); type = q.type || null; if (q.value != null) vals = [q.value]; }
        else if (p.type === 'IFCPROPERTYENUMERATEDVALUE' || p.type === 'IFCPROPERTYLISTVALUE') { for (const x of p.args[2] || []) { const q = plain(x); type = type || q.type || null; if (q.value != null) vals.push(q.value); } }
        else if (p.type === 'IFCPROPERTYBOUNDEDVALUE') { for (const k of [2, 3, 5]) { const q = plain(p.args[k]); type = type || q.type || null; if (q.value != null) vals.push(q.value); } }
        else if (QTY_TYPE[p.type]) { type = QTY_TYPE[p.type]; const v = num(p.args[3], null); if (v != null) vals = [v]; }
        else continue;
        const f = scaleOf(type);
        if (f !== 1) vals = vals.map((v) => (typeof v === 'number' ? v * f : v));
        ps.set(pn, { type, values: vals });
      }
    }
    return out;
  };
  const typeOf = (id) => (defType.get(id) || [])[0] ?? null;
  const obj = (id) => {
    let o = cache.get(id);
    if (o) return o;
    const e = M.get(id);
    const tId = typeOf(id);
    o = { id, type: e?.type || '', get attrs() { return (this._a ||= attrsOf(id)); } };
    o.typeId = tId;
    Object.defineProperty(o, 'psets', {
      get() {
        if (this._p) return this._p;
        const m = psetMap(defProps.get(id), new Map());
        if (tId != null) {
          const te = M.get(tId);
          const tp = psetMap((te?.args?.[5] || []).filter(isRef).map((r) => r.ref).concat(defProps.get(tId) || []), new Map());
          for (const [n, props] of tp) { let ps = m.get(n); if (!ps) m.set(n, (ps = new Map())); for (const [pn, v] of props) if (!ps.has(pn)) ps.set(pn, v); }
        }
        return (this._p = m);
      },
    });
    cache.set(id, o);
    return o;
  };
  const roots = [];
  for (const [t] of M.types()) {
    if (!/^IFC/.test(t)) continue;
    for (const id of M.byType(t)) { const a = M.get(id)?.args; if (typeof a?.[0] === 'string' && GUID_RE.test(a[0]) && (a[1] == null || isRef(a[1]))) roots.push(id); }
  }
  roots.sort((a, b) => a - b);
  return { M, schema: M.schema, units: U, obj, roots, parents, classif, mats, typeOf };
}

// ---------------------------------------------------------------- yüzey değerlendirme

function predefOf(V, o) {
  const a = o.attrs;
  let p = a.PredefinedType?.value ?? null;
  if (p === 'USERDEFINED') p = a.ObjectType?.value || 'USERDEFINED';
  if ((p == null || p === 'NOTDEFINED') && o.typeId != null) {
    const t = V.obj(o.typeId).attrs;
    let tp = t.PredefinedType?.value ?? null;
    if (tp === 'USERDEFINED') tp = t.ElementType?.value || 'USERDEFINED';
    if (tp != null) p = tp;
  }
  return p;
}
function entityOk(V, f, o) {
  if (f.name && !matchValue(f.name, o.type)) return false;
  if (f.predefinedType && !matchValue(f.predefinedType, predefOf(V, o))) return false;
  return true;
}
const nonEmpty = (q) => q && q.value != null && q.value !== '' && !(Array.isArray(q.value) && !q.value.length);

/** Sınıflandırma referansları: [{system, value}] (tip nesnesininkiler dahil) */
function classRefs(V, o) {
  const out = [];
  for (const id of [o.id, o.typeId].filter((x) => x != null)) {
    for (const cr of V.classif.get(id) || []) {
      const e = V.M.get(cr);
      if (!e) continue;
      if (e.type === 'IFCCLASSIFICATIONREFERENCE') {
        let src = isRef(e.args[3]) ? V.M.get(e.args[3].ref) : null;
        for (let k = 0; k < 8 && src?.type === 'IFCCLASSIFICATIONREFERENCE'; k++) src = isRef(src.args[3]) ? V.M.get(src.args[3].ref) : null;
        out.push({ system: src?.type === 'IFCCLASSIFICATION' ? str(src.args[3]) : '', value: str(e.args[1]) });
      } else if (e.type === 'IFCCLASSIFICATION') out.push({ system: str(e.args[3]), value: null });
    }
  }
  return out;
}
/** Malzeme adları ve kategorileri */
function materialNames(V, o) {
  const out = [];
  const visit = (id, d = 0) => {
    const e = V.M.get(id);
    if (!e || d > 6) return;
    const refs = (v) => (Array.isArray(v) ? v : [v]).filter(isRef).forEach((r) => visit(r.ref, d + 1));
    switch (e.type) {
      case 'IFCMATERIAL': out.push(str(e.args[0])); if (e.args[2]) out.push(str(e.args[2])); break;
      case 'IFCMATERIALLIST': refs(e.args[0]); break;
      case 'IFCMATERIALLAYERSETUSAGE': refs(e.args[0]); break;
      case 'IFCMATERIALLAYERSET': if (e.args[1]) out.push(str(e.args[1])); refs(e.args[0]); break;
      case 'IFCMATERIALLAYER': refs(e.args[0]); break;
      case 'IFCMATERIALCONSTITUENTSET': if (e.args[0]) out.push(str(e.args[0])); refs(e.args[2]); break;
      case 'IFCMATERIALCONSTITUENT': refs(e.args[2]); break;
      case 'IFCMATERIALPROFILESETUSAGE': refs(e.args[0]); break;
      case 'IFCMATERIALPROFILESET': if (e.args[0]) out.push(str(e.args[0])); refs(e.args[2]); break;
      case 'IFCMATERIALPROFILE': refs(e.args[2]); break;
      default: break;
    }
  };
  for (const id of [o.id, o.typeId].filter((x) => x != null)) for (const m of V.mats.get(id) || []) visit(m);
  return out.filter(Boolean);
}
/** Başlangıç nesnesinin üstleri: verilen ilişkiler boyunca zincir (başlangıç hariç) */
function chainUp(V, start, rels, out = new Set()) {
  const stack = [[start, 0]];
  while (stack.length) {
    const [cur, d] = stack.pop();
    if (d > 32) continue;
    for (const r of rels) for (const p of V.parents[r]?.get(cur) || []) if (!out.has(p)) { out.add(p); stack.push([p, d + 1]); }
  }
  return out;
}
const AGG = ['IFCRELAGGREGATES', 'IFCRELNESTS'];
/**
 * partOf üst nesneleri. Birleşim / yuvalama: aynı ilişki zinciri (parça → bütün → bütünün bütünü). Kapsama: nesnenin (ya da
 * birleşim atalarının) doğrudan uzamsal kapsayıcısı ve o kapsayıcının uzamsal ataları (kat → bina → arsa). Grup, boşluk,
 * dolgu: doğrudan ilişki. İlişki verilmezse tüm ilişkiler boyunca zincir.
 */
function wholesOf(V, id, relation) {
  if (!relation) return [...chainUp(V, id, Object.keys(V.parents))];
  if (AGG.includes(relation)) return [...chainUp(V, id, [relation])];
  if (relation === 'IFCRELCONTAINEDINSPATIALSTRUCTURE') {
    const C = V.parents.IFCRELCONTAINEDINSPATIALSTRUCTURE;
    const out = new Set();
    for (const x of [id, ...chainUp(V, id, AGG)]) for (const c of C.get(x) || []) { out.add(c); chainUp(V, c, ['IFCRELAGGREGATES', 'IFCRELCONTAINEDINSPATIALSTRUCTURE'], out); }
    return [...out];
  }
  return [...(V.parents[relation]?.get(id) || [])];
}

/**
 * Bir yüzeyi nesne için değerlendirir.
 * @returns {{ok: boolean, why?: string}}
 */
export function evalFacet(V, f, o) {
  const c = f.cardinality || 'required';
  switch (f.kind) {
    case 'entity': {
      const ok = entityOk(V, f, o);
      return ok ? { ok } : { ok, why: f.predefinedType
        ? tOut('sınıf {cls} / tür {pre} ≠ {want} / {wantPre}', { cls: o.type, pre: predefOf(V, o) ?? '—', want: vText(f.name), wantPre: vText(f.predefinedType) })
        : tOut('sınıf {cls} ≠ {want}', { cls: o.type, want: vText(f.name) }) };
    }
    case 'attribute': {
      const hits = Object.entries(o.attrs).filter(([n, q]) => nameMatch(f.name, n) && nonEmpty(q));
      const good = hits.filter(([, q]) => (f.value ? !q.ref && matchValue(f.value, q.value) : true));
      if (c === 'prohibited') return good.length ? { ok: false, why: tOut('öznitelik {name} bulunmamalı', { name: vText(f.name) }) } : { ok: true };
      if (!hits.length) return c === 'optional' ? { ok: true } : { ok: false, why: tOut('öznitelik {name} boş / yok', { name: vText(f.name) }) };
      return good.length === hits.length ? { ok: true } : { ok: false, why: tOut('öznitelik {name} değeri {want} değil ({got})', { name: vText(f.name), want: vText(f.value), got: hits.map(([, q]) => q.ref ? tOut('başvuru') : String(q.value)).join(', ') }) };
    }
    case 'property': {
      const found = [];
      for (const [psn, props] of o.psets) {
        if (!nameMatch(f.propertySet, psn)) continue;
        for (const [pn, pv] of props) if (nameMatch(f.baseName, pn)) found.push({ psn, pn, pv });
      }
      const typeOk = (pv) => !f.dataType || (pv.type || '').toUpperCase() === f.dataType;
      const valOk = (pv) => pv.values.length > 0 && (!f.value || pv.values.some((v) => matchValue(f.value, v)));
      const label = `${vText(f.propertySet)}.${vText(f.baseName)}`;
      if (c === 'prohibited') {
        const bad = found.filter(({ pv }) => pv.values.length && typeOk(pv) && (!f.value || valOk(pv)));
        return bad.length ? { ok: false, why: tOut('{name} bulunmamalı', { name: label }) } : { ok: true };
      }
      if (!found.length) return c === 'optional' ? { ok: true } : { ok: false, why: tOut('{name} yok', { name: label }) };
      for (const { psn, pn, pv } of found) {
        if (!pv.values.length) { if (c === 'optional') continue; return { ok: false, why: tOut('{pset}.{prop} değeri boş', { pset: psn, prop: pn }) }; }
        if (!typeOk(pv)) return { ok: false, why: tOut('{pset}.{prop} veri türü {type} ≠ {want}', { pset: psn, prop: pn, type: pv.type || '—', want: f.dataType }) };
        if (!valOk(pv)) return { ok: false, why: tOut('{pset}.{prop} = {values} (beklenen {want})', { pset: psn, prop: pn, values: pv.values.join(', '), want: vText(f.value) }) };
      }
      return { ok: true };
    }
    case 'classification': {
      const refs = classRefs(V, o);
      const hit = refs.filter((r) => nameMatch(f.system, r.system) && (!f.value || matchValue(f.value, r.value)));
      if (c === 'prohibited') return hit.length ? { ok: false, why: tOut('sınıflandırma bulunmamalı') } : { ok: true };
      if (hit.length) return { ok: true };
      return c === 'optional' && !refs.length ? { ok: true } : { ok: false, why: (f.value ? tOut('sınıflandırma {system} {value} yok', { system: vText(f.system), value: vText(f.value) }) : tOut('sınıflandırma {system} yok', { system: vText(f.system) })) };
    }
    case 'material': {
      const ms = materialNames(V, o);
      const hit = ms.filter((n) => !f.value || matchValue(f.value, n));
      if (c === 'prohibited') return hit.length ? { ok: false, why: tOut('malzeme bulunmamalı') } : { ok: true };
      if (hit.length) return { ok: true };
      return c === 'optional' && !ms.length ? { ok: true } : { ok: false, why: tOut('malzeme {value} yok', { value: vText(f.value) }) };
    }
    case 'partOf': {
      const ws = wholesOf(V, o.id, f.relation);
      const hit = ws.filter((w) => !f.entity || entityOk(V, f.entity, V.obj(w)));
      if (c === 'prohibited') return hit.length ? { ok: false, why: tOut('{entity} parçası olmamalı', { entity: vText(f.entity?.name) }) } : { ok: true };
      if (hit.length) return { ok: true };
      return c === 'optional' ? { ok: true } : { ok: false, why: tOut('{relation} ile {entity} parçası değil', { relation: f.relation || tOut('ilişki'), entity: vText(f.entity?.name) }) };
    }
    default: return { ok: false, why: tOut('desteklenmeyen ölçüt türü (facet): {tag}', { tag: f.tag }) };
  }
}

/**
 * IFC dosyasını IDS'e göre doğrular.
 * @param {string|object} ids IDS XML metni ya da parseIds çıktısı
 * @param {string|Uint8Array|object} ifc IFC metni / baytları / parseStep çıktısı / ifcView çıktısı
 * @param {{maxFailures?: number}} o belirtim başına raporlanan en çok hatalı nesne
 * @returns {{ok: boolean, verdict: 'pass'|'fail'|'unchecked' (atlanan belirtim var ya da belirtim yok), title, schema, specs: [{name, status: 'pass'|'fail'|'skip', applicable, passed, failed: number,
 *   failures: [{id, guid, type, name, reasons}], note}]}}
 */
export function validateIds(ids, ifc, opts = {}) {
  budget = { steps: opts.patternBudget ?? PATTERN_BUDGET };
  try { return validateAll(ids, ifc, opts); } finally { budget = null; }
}
function validateAll(ids, ifc, { maxFailures = 200 }) {
  const D = typeof ids === 'string' ? parseIds(ids) : ids;
  const V = ifc?.obj && ifc?.roots ? ifc : ifcView(ifc);
  const schema = String(V.schema || '').toUpperCase();
  const specs = [];
  for (const sp of D.specs) {
    const r = { name: sp.name, identifier: sp.identifier, description: sp.description, status: 'pass', applicable: 0, passed: 0, failed: 0, failures: [], note: '' };
    if (sp.ifcVersion.length && !sp.ifcVersion.some((v) => v === schema || (v === 'IFC4X3_ADD2' && schema.startsWith('IFC4X3')))) {
      r.status = 'skip'; r.note = tOut('IFC sürümü {schema} belirtimde yok ({list})', { schema, list: sp.ifcVersion.join(', ') }); specs.push(r); continue;
    }
    // Değerlendirilemeyen yüzey ya da kısıt maddesi varsa belirtim GEÇTİ sayılmaz (uygulanabilirlik boş kalıp yanlış
    // "geçti" ya da yok sayılan kısıt yüzünden uymayan değer "geçerli" görünebilirdi): ATLANDI + gerekçe.
    const unsup = unsupportedOf([...sp.applicability, ...sp.requirements]);
    if (unsup.length) { r.status = 'skip'; r.note = tOut('desteklenmeyen {list} — belirtim değerlendirilemedi', { list: unsup.join(', ') }); specs.push(r); continue; }
    try { for (const id of V.roots) {
      const o = V.obj(id);
      if (!sp.applicability.length || !sp.applicability.every((f) => evalFacet(V, f, o).ok)) continue;
      r.applicable++;
      if (sp.maxOccurs === 0) { r.failed++; if (r.failures.length < maxFailures) r.failures.push(failRec(o, [tOut('belirtim bu nesneleri yasaklıyor (maxOccurs = 0)')])); continue; }
      const reasons = [];
      for (const f of sp.requirements) { const e = evalFacet(V, f, o); if (!e.ok) reasons.push(e.why); }
      if (reasons.length) { r.failed++; if (r.failures.length < maxFailures) r.failures.push(failRec(o, reasons)); } else r.passed++;
    } } catch (err) {
      if (!(err instanceof PatternBudgetError)) throw err;
      Object.assign(r, { status: 'skip', applicable: 0, passed: 0, failed: 0, failures: [], note: tOut('desen eşlemesi çok uzun sürdü — belirtim değerlendirilemedi') });
      specs.push(r); continue;
    }
    if (r.failed) r.status = 'fail';
    if (Number.isFinite(sp.maxOccurs) && sp.maxOccurs > 0 && r.applicable > sp.maxOccurs) { r.status = 'fail'; r.note = [r.note, tOut('en çok {max} uygulanabilir nesne bekleniyordu, {n} bulundu', { max: sp.maxOccurs, n: r.applicable })].filter(Boolean).join('; '); }
    if (sp.minOccurs > 0 && r.applicable < sp.minOccurs) { r.status = 'fail'; r.note = [r.note, tOut('en az {min} uygulanabilir nesne bekleniyordu, {n} bulundu', { min: sp.minOccurs, n: r.applicable })].filter(Boolean).join('; '); }
    specs.push(r);
  }
  // atlanan belirtim ya da hiç belirtim yokken sonuç GEÇTİ değildir
  const verdict = specs.some((s) => s.status === 'fail') ? 'fail' : !specs.length || specs.some((s) => s.status === 'skip') ? 'unchecked' : 'pass';
  return { ok: verdict === 'pass', verdict, title: D.title, schema, specs };
}
/** Yüzey listesindeki desteklenmeyen yüzey / kısıt maddesi adları (partOf içindeki varlık dahil) */
function unsupportedOf(facets) {
  const out = [];
  const val = (v, where) => { for (const n of v?.unsupported || []) out.push(tOut('kısıt {name} ({where})', { name: n, where })); };
  const walk = (f) => {
    if (!f) return;
    if (f.kind === 'unknown') { out.push(tOut('ölçüt türü {tag}', { tag: f.tag })); return; }
    for (const [k, v] of Object.entries(f)) if (v && typeof v === 'object' && !Array.isArray(v) && k !== 'entity') val(v, `${f.kind}.${k}`);
    if (f.kind === 'partOf') walk(f.entity);
  };
  facets.forEach(walk);
  return [...new Set(out)];
}
function failRec(o, reasons) {
  const a = o.attrs;
  return { id: o.id, guid: typeof a.GlobalId?.value === 'string' ? a.GlobalId.value : '', type: o.type, name: typeof a.Name?.value === 'string' ? a.Name.value : '', reasons };
}

/** Doğrulama raporu → CSV (belirtim; durum; nesne; GlobalId; ad; neden) */
export function idsReportCsv(rep) {
  const rows = [csvRow([tOut('Belirtim'), tOut('Durum'), tOut('Uygulanabilir'), tOut('Geçen'), tOut('Kalan'), tOut('IFC sınıfı'), 'GlobalId', tOut('Ad'), tOut('Neden')], csvCellQ)];
  for (const s of rep.specs) {
    const st = s.status === 'pass' ? tOut('GEÇTİ') : s.status === 'skip' ? tOut('ATLANDI') : tOut('KALDI');
    if (!s.failures.length) rows.push(csvRow([s.name, st, s.applicable, s.passed, s.failed, '', '', '', s.note], csvCellQ));
    for (const f of s.failures) rows.push(csvRow([s.name, st, s.applicable, s.passed, s.failed, f.type, f.guid, f.name, f.reasons.join(' · ')], csvCellQ));
  }
  return rows.join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- web-ifc ile yeniden açma (isteğe bağlı)

/**
 * IFC baytlarını web-ifc ile açıp tür başına örnek sayısını döndürür (web-ifc paketlenmez; modül çalışma anında verilir —
 * src/ifc/webifc.js findWebIfc). Sözleşme: new IfcAPI(); Init(); OpenModel(u8); GetLineIDsWithType(model, kod) →
 * {size(), get(i)}; tür kodları modülün dışa aktardığı büyük harfli sabitlerdir (ör. mod.IFCLIGHTFIXTURE).
 * @param {Uint8Array} bytes
 * @param {object} mod web-ifc modülü
 * @param {string[]} types büyük harfli IFC tür adları
 * @returns {Promise<object>} tür → sayı (modülde kodu olmayan türler atlanır)
 */
export async function webIfcCounts(bytes, mod, types) {
  const Api = mod?.IfcAPI;
  if (typeof Api !== 'function') throw new Error(t('web-ifc modülü geçersiz (IfcAPI yok)'));
  const api = new Api();
  await api.Init();
  const id = api.OpenModel(bytes instanceof Uint8Array ? bytes : new TextEncoder().encode(String(bytes)));
  const out = {};
  try {
    for (const t of types) {
      const code = mod[String(t).toUpperCase()];
      if (code == null) continue;
      const v = api.GetLineIDsWithType(id, code);
      out[String(t).toUpperCase()] = typeof v?.size === 'function' ? v.size() : v?.length ?? 0;
    }
  } finally { try { api.CloseModel(id); } catch { /* yok say */ } }
  return out;
}
