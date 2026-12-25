// DXF uyumluluğu (saf mantık, DOM yok — kayıt: src/ext/dxfcompat.js)
//  (a) VoltCAD'e özgü alanlar 'VOLTCAD' APPID'li XDATA olarak yazılır ve LibreDWG ile okunurken geri yüklenir:
//      _circuit (linye güzergâhı ↔ devre), _circuitLabel (devre etiketi), _state (+ dinamik blok adı), _autoScale (antet ölçeği).
//  (b) Yay uzunluğu ölçüsü (_kind 'arclen') yerel ARC_DIMENSION olarak yazılır (R2004: dimtype 5|32, *D bloğu, CLASS kaydı).
//      libredwg-web ARC_DIMENSION nesnesini okumadığından *D bloğuna 'Defpoints' katmanında bir işaret noktası (POINT) konur;
//      XDATA'sındaki tanımla ölçü yeniden yüklemede düzenlenebilir VoltCAD ölçüsü olarak geri kurulur.
//  (c) ACAD_TABLE nesneleri anonim blok (*U) + INSERT olarak taşınır (yerel ACAD_TABLE ezdxf ile doğrulanamıyor; bkz. docs).
import { tess, textWidth, fullTessPass, I, mul, translate, rotate } from './geometry.js';
import { primsToEntities } from './modify.js';
import { dimTextBox } from './dim/draw.js';
import { DYNAMIC_SYMBOLS, ensureDynamicSymbol } from './symbols.js';
import { registry as EXT } from './ext-api.js';
import { t } from './i18n.js';

export const APPID = 'VOLTCAD';
/** Varlık üzerinde XDATA ile taşınan VoltCAD alanları (XDATA anahtarı = alan adı) */
export const XDATA_FIELDS = ['_circuit', '_circuitLabel', '_state', '_autoScale'];
/** DXF başvurusu: XDATA 1000 dizgisi en çok 255 bayt */
export const MAX_XSTR = 255;
const R2D = 180 / Math.PI;
const TAU = Math.PI * 2;
const MODEL = '*MODEL';
const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
/** Geri kurulan ölçüde saklanmayan alanlar (dosyaya/okuyucuya özgü) */
const SKIP_PROPS = new Set(['type', 'handle', 'xdata', 'ownerBlockRecordSoftId', 'ownerDictionaryHardId', 'name', '_xf']);

// ---------------------------------------------------------------- okuma yardımcıları

/**
 * libredwg-web 0.9.x, R2004 ve öncesi (8 bit dizgili) dosyalarda XDATA uygulama adını UTF-16 olarak okuyor:
 * her kod birimi iki ASCII bayt taşır ('VOLTCAD' → '佖呌䅃D…'). Ad yazdırılabilir ASCII ise olduğu gibi döner;
 * değilse baytlar ilk sıfıra kadar sırayla çözülür.
 */
export function decodeAppName(s) {
  s = String(s ?? '');
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i), lo = c & 0xff, hi = c >> 8;
    if (!lo) break;
    out += String.fromCharCode(lo);
    if (!hi) break;
    out += String.fromCharCode(hi);
  }
  return out;
}

/** DXF \U+XXXX kaçışlarını çözer (libredwg XDATA dizgilerinde bunları çözmüyor) */
export const decodeDxfText = (s) => String(s ?? '').replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

const appIndex = (xdata) => (Array.isArray(xdata) ? xdata.findIndex((x) => decodeAppName(x?.appName).toUpperCase() === APPID) : -1);

/**
 * XDATA değer listesi → Map: '1000 anahtar' + tipli değer çiftleri.
 * 1000 dizgi, 1040 gerçel, 1070 mantıksal (VoltCAD 1070'i yalnız mantıksal için yazar), 1071 tamsayı, 1010/1011 nokta.
 * Biçim dışı ilk öğede durur; güvensiz anahtarlar atlanır.
 */
export function parseXdataValues(values) {
  const m = new Map();
  if (!Array.isArray(values)) return m;
  for (let i = 0; i + 1 < values.length; i += 2) {
    const k = values[i], v = values[i + 1];
    if (k?.code !== 1000 || !v) break;
    const key = decodeDxfText(k.value);
    let val;
    switch (v.code) {
      case 1000: val = decodeDxfText(v.value); break;
      case 1040: case 1041: case 1042: case 1071: val = Number(v.value); break;
      case 1070: val = !!v.value; break;
      case 1010: case 1011: { const p = v.value || {}; val = { x: +p.x || 0, y: +p.y || 0, z: +p.z || 0 }; break; }
      default: continue;
    }
    if (!KEY_RE.test(key) || BAD_KEYS.has(key)) continue;
    m.set(key, val);
  }
  return m;
}

/** Varlığın VOLTCAD XDATA'sı (Map) — take=true ise kayıt e.xdata'dan çıkarılır (diğer uygulamalarınki korunur) */
export function voltcadXdata(e, take = false) {
  const i = appIndex(e?.xdata);
  if (i < 0) return null;
  const d = parseXdataValues(e.xdata[i].value);
  if (take) e.xdata.splice(i, 1);
  return d;
}

/** Kaynak dosyadan gelen (DXF'e yeniden yazılmayan) diğer uygulama XDATA adları */
export const foreignAppNames = (e) => (Array.isArray(e?.xdata) ? e.xdata.map((x) => decodeAppName(x?.appName)).filter((n) => n && n.toUpperCase() !== APPID) : []);

// ---------------------------------------------------------------- yazma yardımcıları

/** Dinamik blok durumunun statik blok adı — symbols.js staticBlockFor ile aynı kural */
export const staticNameOf = (block, state) => `${block}_${state}`.replace(/[^A-Za-z0-9_\-$ÇĞİÖŞÜçğıöşü]/g, '_');

/** Statik blok adı → {block, state} eşlemesi (görünürlük durumlu bloklardan) */
export function dynamicIndex(doc) {
  const m = new Map();
  for (const b of doc.blocks.values()) for (const s of b._vis?.states || []) m.set(staticNameOf(b.name, s.name), { block: b.name, state: s.name });
  return m;
}

/** INSERT dinamik blok eklemesi mi? {block, state} (e.name dinamik blok ya da yazımda üretilen statik durum bloğu olabilir) */
export function dynamicInfo(doc, e, index = dynamicIndex(doc)) {
  if (e?.type !== 'INSERT') return null;
  const b = doc.blocks.get(e.name);
  if (b?._vis?.states?.length) return { block: b.name, state: (b._vis.states.find((s) => s.name === e._state) || b._vis.states[0]).name };
  return index.get(e.name) || null;
}

const strOf = (v) => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');

/** Varlığın DXF'e yazılacak VoltCAD verisi: [[kod, değer], ...] (anahtar/değer sırayla) */
export function entityXdataItems(doc, e, index, w = null) {
  const inBlockDef = !!w?.inBlockDef;
  const items = [];
  const put = (k, v) => { const s = strOf(v); if (s) items.push([1000, k], [1000, s]); };
  put('_circuit', e._circuit);
  put('_circuitLabel', e._circuitLabel);
  put('_autoScale', e._autoScale);
  const d = e.type === 'INSERT' ? dynamicInfo(doc, e, index) : null;
  if (d) { put('block', d.block); put('_state', d.state); } else put('_state', e._state);
  // eklenti alanları (registerXdataField, ör. kalıcı UID)
  for (const f of EXT.xdataFields || []) {
    if (inBlockDef && !f.inBlocks) continue;
    if (f.items) { try { for (const [k, v] of f.items(e, doc, w) || []) put(k, v); } catch { /* alan yazılamadı: atlanır */ } continue; }
    try { put(f.key, f.get(e, doc, w, put)); } catch { /* alan yazılamadı: atlanır */ }
  }
  return items;
}

/** Ölçünün nesne değerli alanları: JSON parçaları (anahtar__0, anahtar__1 …) */
const JSON_PROPS = new Set(['_dv', '_insp', '_brk', '_dovr', '_dassoc']);
function joinJsonProps(e) {
  for (const k of JSON_PROPS) {
    if (e[k + '__0'] === undefined) continue;
    let s = '';
    for (let i = 0; e[`${k}__${i}`] !== undefined; i++) { s += e[`${k}__${i}`]; delete e[`${k}__${i}`]; }
    try { e[k] = JSON.parse(s); } catch { /* bozuk veri yok sayılır */ }
  }
}

/** Ölçü tanımının XDATA öğeleri (geri kurma işareti için): dizgi, sayı, mantıksal ve nokta alanları */
export function propsXdataItems(e) {
  const items = [];
  for (const [k, v] of Object.entries(e)) {
    if (SKIP_PROPS.has(k) || !KEY_RE.test(k)) continue;
    if (typeof v === 'string') { if (v) items.push([1000, k], [1000, v]); } else if (typeof v === 'number') { if (Number.isFinite(v)) items.push([1000, k], [1040, v]); } else if (typeof v === 'boolean') items.push([1000, k], [1070, v]);
    else if (v && typeof v === 'object' && !Array.isArray(v) && Number.isFinite(v.x) && Number.isFinite(v.y) && Object.keys(v).every((q) => q === 'x' || q === 'y' || q === 'z')) items.push([1000, k], [1010, v]);
    else if (JSON_PROPS.has(k) && v) { const s = JSON.stringify(v).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')); for (let i = 0; i * 240 < s.length; i++) items.push([1000, `${k}__${i}`], [1000, s.slice(i * 240, (i + 1) * 240)]); }
  }
  return items;
}

/** XDATA öğeleri → DXF grup çiftleri ([[1001,'VOLTCAD'], ...]); 255 bayttan uzun dizgili çift atlanır */
export function xdataPairs(items, enc, num) {
  const out = [[1001, APPID]];
  for (let i = 0; i + 1 < items.length; i += 2) {
    const k = enc(items[i][1]);
    const [vc, v] = items[i + 1];
    let vp;
    if (vc === 1000) { const s = enc(v); if (!s || s.length > MAX_XSTR) continue; vp = [[1000, s]]; }
    else if (vc === 1040) vp = [[1040, num(v)]];
    else if (vc === 1070) vp = [[1070, v ? '1' : '0']];
    else if (vc === 1010) vp = [[1010, num(v.x)], [1020, num(v.y)], [1030, num(v.z || 0)]];
    else continue;
    if (k.length > MAX_XSTR) continue;
    out.push([1000, k], ...vp);
  }
  return out.length > 1 ? out : [];
}

// ---------------------------------------------------------------- yay uzunluğu ölçüsü

/**
 * VoltCAD yay uzunluğu ölçüsünün geometrisi (geometry.js dimSpecial ile aynı kabul):
 * centerPoint merkez, firstPoint yay başı (yarıçapı belirler), arcPoint yay sonu (CCW), textPoint ölçü yayının konumu.
 * Yay uzunluğu L = r·θ (r: yarıçap, θ: radyan cinsinden CCW yay açısı, 0 < θ ≤ 2π).
 */
export function arcLenGeom(e) {
  const c = e?.centerPoint, q = e?.firstPoint, p = e?.arcPoint;
  if (!c || !q || !p) return null;
  const r = Math.hypot(q.x - c.x, q.y - c.y);
  if (!(r > 0) || !Number.isFinite(r)) return null;
  const a1 = Math.atan2(q.y - c.y, q.x - c.x), a2 = Math.atan2(p.y - c.y, p.x - c.x);
  let sweep = a2 - a1; while (sweep <= 0) sweep += TAU;
  const loc = e.textPoint || p;
  const R = Math.hypot(loc.x - c.x, loc.y - c.y) || r;
  const txt = e._dimTxt || 2.5, mid = a1 + sweep / 2, rt = R + txt * 0.9;
  const at = (rad, a) => ({ x: c.x + rad * Math.cos(a), y: c.y + rad * Math.sin(a), z: 0 });
  return {
    c: { x: c.x, y: c.y, z: 0 }, r, a1, a2: a1 + sweep, sweep, length: r * sweep, R,
    p1: at(r, a1), p2: at(r, a1 + sweep), loc: e.textPoint ? { x: loc.x, y: loc.y, z: 0 } : at(R, mid), textMid: at(rt, mid),
  };
}
const norm2pi = (a) => ((a % TAU) + TAU) % TAU;

// ---------------------------------------------------------------- tablo (ACAD_TABLE)

/** ACAD_TABLE'ın grafik bloğu (*T): ad ya da libredwg'nin verdiği blok kaydı tutamacı ile */
export function tableBlockOf(doc, e) {
  const byName = e?.name && doc.blocks.get(e.name);
  if (byName?.entities?.length) return byName;
  const h = e?.blockRecordHandle;
  if (h) for (const b of doc.blocks.values()) if (b.handle === h && b.entities?.length) return b;
  return null;
}
const tableRotation = (e) => { const d = e.directionVector; return d && (d.x || d.y) ? Math.atan2(d.y, d.x) : 0; };

/** Benzerlik dönüşümü (eşit ölçek + dönme + öteleme ± ayna) → INSERT parametreleri */
export function matrixToInsert(m) {
  const sx = Math.hypot(m[0], m[1]) || 1, det = m[0] * m[3] - m[1] * m[2];
  return { insertionPoint: { x: m[4], y: m[5], z: 0 }, rotation: Math.atan2(m[1], m[0]), xScale: sx, yScale: det / sx, zScale: sx };
}

const COMMON_PROPS = ['handle', 'layer', 'color', 'colorIndex', 'colorName', 'lineType', 'lineweight', 'lineTypeScale', 'isVisible', 'transparency', 'transparencyType', 'ownerBlockRecordSoftId'];
const nextAnon = (doc, letter, taken = new Set()) => {
  const re = new RegExp(`^\\*${letter}(\\d+)$`, 'i');
  let n = 0;
  for (const k of [...doc.blocks.keys(), ...taken]) { const m = re.exec(k); if (m) n = Math.max(n, +m[1]); }
  let name; do name = `*${letter}${++n}`; while (doc.blocks.has(name) || taken.has(name));
  return name;
};

/** Yüklemede: ACAD_TABLE → anonim blok (*U) + INSERT (blok çözülemezse null) */
export function tableToInsert(doc, e, referenced = new Set()) {
  const b = tableBlockOf(doc, e);
  if (!b) return null;
  const name = nextAnon(doc, 'U');
  doc.blocks.set(name, { name, basePoint: b.basePoint || { x: 0, y: 0, z: 0 }, entities: b.entities, _table: true });
  if (b.name !== name && !referenced.has(b.name)) doc.blocks.delete(b.name);
  const ip = e.startPoint || e.insertionPoint || { x: 0, y: 0, z: 0 };
  const ins = { type: 'INSERT' };
  for (const k of COMMON_PROPS) if (e[k] !== undefined) ins[k] = e[k];
  Object.assign(ins, { name, insertionPoint: { x: ip.x || 0, y: ip.y || 0, z: ip.z || 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: tableRotation(e), columnCount: 1, rowCount: 1, columnSpacing: 0, rowSpacing: 0 });
  // taşınmış/döndürülmüş ACAD_TABLE (_xf): dönüşüm INSERT'e katlanır (taban noktası INSERT içinde uygulanır)
  if (e._xf) Object.assign(ins, matrixToInsert(mul(e._xf, mul(translate(ins.insertionPoint.x, ins.insertionPoint.y), rotate(ins.rotation)))));
  ins._table = true; // tablo kökenli ekleme: Bul/Değiştir tablo hücresi sayar (src/text/findreplace.js isTableInsert)
  return ins;
}

// ---------------------------------------------------------------- DXF yazıcı kancaları

const states = new WeakMap();
/** Her writeDxf2004 çağrısında yeni extW nesnesi oluşur: yazım durumu ona bağlanır */
function stateOf(w) {
  let s = states.get(w);
  if (!s) {
    const doc = w.doc;
    let dims = 0;
    const count = (list) => { for (const e of list) if (e?.type === 'DIMENSION') dims++; };
    count(doc.order.map((id) => doc.items.get(id)?.e));
    for (const L of doc.layouts || []) count(L._doc ? L._doc.order.map((id) => L._doc.items.get(id)?.e) : L.entities || []);
    s = { busy: new Set(), xdata: 0, arcDims: 0, tables: 0, dimNext: dims + 1, anon: new Set(), index: null, space: null };
    states.set(w, s);
  }
  return s;
}
const spaceOf = (st, doc, e) => {
  if (!st.space) {
    st.space = new Map();
    for (const L of doc.layouts || []) for (const x of (L._doc ? L._doc.order.map((id) => L._doc.items.get(id)?.e) : L.entities || [])) if (x) st.space.set(x, L.name);
  }
  return st.space.get(e) || MODEL;
};

/** XDATA yazıcı: varlığı (diğer yazıcılar/çekirdek ile) yazar, ardından kendi grup kodlarının sonuna VOLTCAD XDATA'sını ekler */
export function writeWithXdata(e, owner, w) {
  const st = stateOf(w);
  if (st.busy.has(e)) return false;
  if (!st.index) st.index = dynamicIndex(w.doc);
  const items = e._vcx || entityXdataItems(w.doc, e, st.index, w);
  if (!items.length) return false;
  const pairs = xdataPairs(items, w.enc, w.num);
  if (!pairs.length) return false;
  const arr = w.out.a, start = arr.length;
  st.busy.add(e);
  try { w.writeEnt(e, owner); } finally { st.busy.delete(e); }
  if (w.out.a !== arr || arr.length === start || arr[start][0] !== 0) return true;
  let j = start + 1;
  while (j < arr.length && arr[j][0] !== 0) j++; // ATTRIB/VERTEX/SEQEND'den önce: varlığın kendi kodlarının sonu
  arr.splice(j, 0, ...pairs);
  st.xdata++;
  return true;
}

/** Aynı alana en son yazılan üst düzey varlığın tutamacı ('0': ilk varlık) */
function prevHandle(a, owner) {
  for (let i = a.length - 1, end = a.length; i >= 0; i--) {
    if (a[i][0] !== 0) continue;
    let h = null, own = null, react = false;
    for (let j = i + 1; j < end && (h == null || own == null); j++) {
      const [c, v] = a[j];
      if (c === 102) react = String(v)[0] === '{'; else if (c === 5 && h == null) h = String(v); else if (c === 330 && !react && own == null) own = String(v);
    }
    if (h != null && own === String(owner)) return h;
    end = i;
  }
  return '0';
}
/** Yay uzunluğu ölçüsü → yerel ARC_DIMENSION (+ *D bloğu, geri kurma işareti) */
export function writeArcDimension(e, owner, w) {
  if (e.type !== 'DIMENSION' || e._kind !== 'arclen' || !e._native || e._xf || w.inBlockDef) return false;
  const g = arcLenGeom(e);
  if (!g) return false;
  const st = stateOf(w), doc = w.doc;
  const prims = [];
  tess({ ...e, layer: '0', colorIndex: 0, name: undefined, _native: true }, { m: I, layer: null, color: null, blocks: doc.blocks, styles: doc.textStyles, depth: 0, pass: fullTessPass() }, prims);
  const ents = primsToEntities(prims).map((x) => ({ ...x, layer: '0', colorIndex: x.colorIndex === 256 ? 0 : x.colorIndex, lineType: '' }));
  if (!ents.length) return false;
  // geri kurma işareti: AutoCAD'in ölçü bloklarındaki tanım noktaları gibi 'Defpoints' katmanında (çizdirilmez)
  const mark = [[1000, '_restore'], [1000, 'DIMENSION'], [1000, '_space'], [1000, spaceOf(st, doc, e)], ...propsXdataItems(e)];
  ents.push({ type: 'POINT', layer: 'Defpoints', colorIndex: 0, position: { ...g.c }, _vcx: mark });
  let name; do name = w.dimName ? w.dimName() : `*D${st.dimNext++}`; while (doc.blocks.has(name));
  w.addBlock(name, ents);
  const style = w.dimStyleFor(e);
  const o = w.out, prev = prevHandle(o.a, owner), h = w.common('ARC_DIMENSION', e, owner, 'AcDbDimension');
  mark.push([1000, '_handle'], [1000, String(h)], [1000, '_prev'], [1000, prev]); // yüklemede grup üyeliği tutamaçla, çizim sırası önceki varlıkla geri kurulur (blok sonradan yazılır)
  o.s(2, name); o.pt(10, g.loc); o.pt(11, dimTextBox(e, { measure: textWidth }) || g.textMid);
  o.i(70, 5 | 32 | (e._txtPt ? 128 : 0)); o.i(71, 5); // R2004–R2013: ARC_DIMENSION dimtype = 5, 32: blok yalnız bu ölçüye ait
  if (e._txtRot) o.f(53, e._txtRot * R2D);
  o.f(42, g.length);           // gerçek ölçü: L = r·θ (çizim birimi; DIMLFAC uygulanmamış)
  o.s(1, e.text && e.text !== '<>' ? e.text : '');
  o.s(3, style);
  o.raw(100, 'AcDbArcDimension');
  o.pt(13, g.p1); o.pt(14, g.p2); o.pt(15, g.c);
  o.f(40, norm2pi(g.a1)); o.f(41, norm2pi(g.a2)); // yay başlangıç/bitiş parametresi (rad)
  o.i(70, e._partial ? 1 : 0); o.i(71, 0); // kılavuz yok
  o.pt(16, { x: 0, y: 0, z: 0 }); o.pt(17, { x: 0, y: 0, z: 0 });
  w.dimXdata?.(e);
  st.arcDims++;
  return true;
}

/** ACAD_TABLE (yüklemede dönüştürülmemiş, ör. eski .vcad) → INSERT + anonim blok */
export function writeAcadTable(e, owner, w) {
  if (e.type !== 'ACAD_TABLE') return false;
  const doc = w.doc, b = tableBlockOf(doc, e);
  if (!b) return false;
  const st = stateOf(w);
  const name = nextAnon(doc, 'U', st.anon);
  st.anon.add(name);
  w.addBlock(name, structuredClone(b.entities));
  const ip = e.startPoint || e.insertionPoint || { x: 0, y: 0 }, bp = b.basePoint || { x: 0, y: 0 };
  const ins = matrixToInsert(mul(e._xf || I, mul(translate(ip.x || 0, ip.y || 0), mul(rotate(tableRotation(e)), translate(-(bp.x || 0), -(bp.y || 0))))));
  const o = w.out;
  w.common('INSERT', e, owner, 'AcDbBlockReference');
  o.s(2, name); o.pt(10, ins.insertionPoint);
  if (Math.abs(ins.xScale - 1) > 1e-12) o.f(41, ins.xScale);
  if (Math.abs(ins.yScale - 1) > 1e-12) o.f(42, ins.yScale);
  if (Math.abs(ins.zScale - 1) > 1e-12) o.f(43, ins.zScale);
  if (Math.abs(ins.rotation) > 1e-12) o.f(50, ins.rotation * R2D);
  st.tables++;
  return true;
}

/** Sıralama önemli: XDATA sarmalayıcısı önce (diğer yazıcıların çıktısının sonuna ekler) */
export const dxfWriters = [writeWithXdata, writeArcDimension, writeAcadTable];

/** Yazım sonu: APPID ve ARC_DIMENSION sınıf kaydı (yalnız gerektiğinde) */
export function dxfFinalize(w) {
  const st = stateOf(w);
  if (st.xdata || st.arcDims) {
    const t = w.tableRange('APPID');
    let have = false;
    for (let i = t.s; i < t.e; i++) if (w.P[i][0] === 2 && String(w.P[i][1]).toUpperCase() === APPID) have = true;
    if (!have) w.addRecords('APPID', [[[0, 'APPID'], [5, w.H()], [330, t.h], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbRegAppTableRecord'], [2, APPID], [70, '0']]]);
  }
  if (st.arcDims) {
    const P = w.P;
    const cs = w.find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'CLASSES');
    if (cs >= 0) {
      const ce = w.find((p) => p[0] === 0 && p[1] === 'ENDSEC', cs);
      let have = false;
      for (let i = cs; i < ce; i++) if (P[i][0] === 1 && P[i][1] === 'ARC_DIMENSION') have = true;
      if (!have) P.splice(ce, 0, [0, 'CLASS'], [1, 'ARC_DIMENSION'], [2, 'AcDbArcDimension'], [3, 'ObjectDBX Classes'], [90, '1025'], [91, String(st.arcDims)], [280, '0'], [281, '1']);
    }
  }
}

// ---------------------------------------------------------------- yükleme kancası

/**
 * LibreDWG ile okunan çizimde VoltCAD verisini geri yükler (document.load sonunda, reindex öncesi çağrılır).
 * @returns {{fields:number, dynamic:number, arcDims:number, tables:number}}
 */
export function restoreFromDxf(db, doc) {
  const rep = { fields: 0, dynamic: 0, arcDims: 0, tables: 0 };
  const rebuild = new Set();
  const refs = [];
  for (const it of doc.items.values()) refs.push({ e: it.e, it });
  for (const L of doc.layouts || []) (L.entities || []).forEach((e, i) => refs.push({ e, L, i }));
  const referenced = new Set();
  // tablonun kendi grafik bloğu (*T) başvuru sayılmaz (yoksa dönüşümden sonra eski kopya çizimde kalır); aynı bloğu gösteren ikinci tablo sayılır
  const tables = new Map(), refer = (e) => {
    if (!e?.name) return;
    if (e.type !== 'ACAD_TABLE') referenced.add(e.name);
    else if (!tables.has(e.name)) tables.set(e.name, e.handle);
    else if (tables.get(e.name) !== e.handle) referenced.add(e.name);
  };
  for (const e of db?.entities || []) refer(e);
  for (const b of db?.blocks || []) for (const e of b.entities || []) refer(e);
  const setE = (ref, e) => { ref.e = e; if (ref.it) { ref.it.e = e; rebuild.add(ref.it); } else ref.L.entities[ref.i] = e; };
  const touch = (ref) => { if (ref.it) rebuild.add(ref.it); };
  const derived = (name) => { const b = doc.blocks.get(name); if (b) b._derived = true; };

  // (a) varlık XDATA'sı
  const custom = new Map(); // özel dinamik blok → {states: Map(durum → statik blok), refs: []}
  for (const ref of refs) {
    const e = ref.e;
    const d = voltcadXdata(e, true);
    if (!d) continue;
    for (const f of EXT.xdataFields || []) if (f.items) { try { if (f.load(e, d, doc)) touch(ref); } catch { /* yok say */ } } else if (d.has(f.key)) { try { f.set(e, d.get(f.key), doc, d); if (f.geometry) touch(ref); } catch { /* yok say */ } }
    for (const k of ['_circuit', '_autoScale']) if (typeof d.get(k) === 'string') { e[k] = d.get(k); rep.fields++; }
    const lbl = d.get('_circuitLabel');
    if (typeof lbl === 'string') {
      // başka CAD'de yazı değiştirildiyse eski ilişki uygulanmaz (etiket devre anahtarıyla başlamalı)
      const t = typeof e.text === 'string' ? e.text : null;
      if (t == null || t === lbl || (t.startsWith(lbl) && /\s/.test(t[lbl.length]))) { e._circuitLabel = lbl; rep.fields++; }
    }
    const state = d.get('_state'), block = d.get('block');
    if (typeof state !== 'string') continue;
    if (e.type !== 'INSERT' || typeof block !== 'string') { e._state = state; rep.fields++; continue; }
    if (e.name !== staticNameOf(block, state)) continue; // ekleme başka bloğa çevrilmiş: eski durum bilgisi geçersiz
    if (DYNAMIC_SYMBOLS.some((s) => s.name === block)) {
      const blk = ensureDynamicSymbol(doc, block);
      if (!blk?._vis?.states?.some((s) => s.name === state)) continue;
      derived(e.name);
      e.name = block; e._state = state; touch(ref);
      rep.dynamic++; rep.fields++;
    } else {
      let g = custom.get(block);
      if (!g) custom.set(block, (g = { states: new Map(), refs: [] }));
      if (!g.states.has(state)) g.states.set(state, e.name);
      g.refs.push({ ref, state });
    }
  }
  // özel dinamik bloklar: dosyadaki statik durum bloklarından yeniden kurulur (yalnız çizimde kullanılan durumlar)
  for (const [block, g] of custom) {
    if (!doc.blocks.has(block)) buildVisibilityBlock(doc, block, g.states);
    const blk = doc.blocks.get(block);
    if (!blk?._vis) continue;
    for (const { ref, state } of g.refs) {
      if (!blk._vis.states.some((s) => s.name === state)) continue;
      derived(ref.e.name);
      ref.e.name = block; ref.e._state = state; touch(ref);
      rep.dynamic++; rep.fields++;
    }
  }

  // (b) yay uzunluğu ölçüleri: *D bloklarındaki işaretlerden
  let handles = null, recs; // recs: blok adı → ölçü kaydının tutamacı; null: ham metin yok (DWG)
  const prevOf = new Map(); // ölçü → yazılırken önünde duran varlığın tutamacı
  for (const [bname, b] of [...doc.blocks]) {
    if (!/^\*D/i.test(bname)) continue;
    const mk = (b.entities || []).find((x) => x?.type === 'POINT' && voltcadXdata(x)?.has('_restore'));
    if (!mk || referenced.has(bname)) continue; // okuyucu ölçüyü verdiyse (ileride) tekrar kurulmaz
    const d = voltcadXdata(mk, true);
    if (d.get('_restore') !== 'DIMENSION') continue;
    if (recs === undefined) recs = arcDimRecords(db?.srcDxf?.text);
    if (recs && !recs.has(upH(bname))) { doc.blocks.delete(bname); continue; } // taşınmış / silinmiş ölçünün dosyada kalmış eski bloğu: ölçü çoğalmaz
    const e = { type: 'DIMENSION' };
    for (const [k, v] of d) if (!['_restore', '_space', '_handle', '_prev'].includes(k)) e[k] = v;
    joinJsonProps(e);
    if (e._kind !== 'arclen' || !arcLenGeom(e)) continue;
    e._native = true;
    const space = d.get('_space'), h = recs?.get(upH(bname)) || upH(d.get('_handle'));
    handles ||= new Set(refs.map((r) => upH(r.e.handle)));
    if (h && !handles.has(h)) { e.handle = h; handles.add(h); } // başka programda çoğaltılmış blok: tutamacı ilk ölçü alır
    if (d.get('_prev')) prevOf.set(e, upH(d.get('_prev')));
    if (!space || space === MODEL) doc._insert(e);
    else {
      let L = doc.layouts.find((l) => l.name === space);
      if (!L) {
        const raw = (db?.layouts || []).find((l) => l.name === space);
        if (raw) { L = { name: raw.name, tab: raw.tab ?? 0, min: raw.min, max: raw.max, entities: [], viewports: [] }; doc.layouts.push(L); doc.layouts.sort((a, c) => a.tab - c.tab); }
      }
      if (L) L.entities.push(e); else doc._insert(e);
    }
    doc.blocks.delete(bname);
    rep.arcDims++;
  }

  // (c) tablolar: ACAD_TABLE → anonim blok + INSERT. Kaydı taranmış tabloyu src/table/dxf.js loadTables çözer (düzenlenebilir model;
  //     çözemezse aynı dönüşümü o yapar): grafik bloğu (*T) burada yeniden adlandırılmaz
  const own = (EXT.xdataFields || []).some((f) => f.key === '_tbl') ? db?.pass?.tbl : null;
  for (const ref of refs) {
    if (ref.e.type !== 'ACAD_TABLE' || own?.[String(ref.e.handle ?? '').trim().toUpperCase().replace(/^0+/, '')]) continue;
    const ins = tableToInsert(doc, ref.e, referenced);
    if (!ins) continue;
    setE(ref, ins);
    rep.tables++;
  }
  // Ü3.4: geometriyi etkileyen alanlar (spline ağırlıkları) blok tanımlarında da geri konur; çizilmiş eklemeler yenilenir
  const geo = (EXT.xdataFields || []).filter((f) => f.geometry && f.inBlocks);
  let blocksChanged = false;
  if (geo.length) for (const b of doc.blocks.values()) for (const e of b.entities || []) {
    const d = e?.xdata?.length ? voltcadXdata(e) : null; // silinmez: UID ve sayım tablosu da okur
    if (d) for (const f of geo) if (d.has(f.key)) { try { f.set(e, d.get(f.key), doc); blocksChanged = true; } catch { /* yok say */ } }
  }
  if (blocksChanged) { for (const it of doc.items.values()) if (it.e.type === 'INSERT') rebuild.add(it); }
  for (const it of rebuild) doc._build(it);
  if (prevOf.size) {
    doc.order = placeAfter(doc.order, (id) => doc.items.get(id)?.e, prevOf);
    for (const L of doc.layouts || []) L.entities = placeAfter(L.entities || [], (e) => e, prevOf);
  }
  return rep;
}
/** Ham DXF'teki ARC_DIMENSION kayıtları: Map(blok adı → tutamaç) | null */
function arcDimRecords(text) {
  if (typeof text !== 'string') return null;
  const out = new Map(), T = 'ARC_DIMENSION';
  for (let i = text.indexOf(T); i >= 0; i = text.indexOf(T, i + T.length)) {
    if (!/(^|[\r\n])[ \t]*0[ \t]*\r?\n[ \t]*$/.test(text.slice(Math.max(0, i - 24), i))) continue; // kayıt başı değil (CLASS)
    let p = text.indexOf('\n', i) + 1, name = '', h = '';
    while (p > 0 && !(name && h)) {
      const q = text.indexOf('\n', p), z = q < 0 ? -1 : text.indexOf('\n', q + 1);
      if (z < 0) break;
      const c = text.slice(p, q).trim(), v = text.slice(q + 1, z).trim();
      if (c === '0') break;
      if (c === '2') name ||= upH(v); else if (c === '5') h ||= upH(v);
      p = z + 1;
    }
    if (name) out.set(name, h);
  }
  return out;
}
const upH = (h) =>String(h ?? '').toUpperCase();
/** prevOf'taki nesneler kayıttaki yerine (önceki varlığın arkasına) konur; önceki varlık artık yoksa sonda kalır */
function placeAfter(list, get, prevOf) {
  const next = new Map(), rest = [], out = [], left = new Set();
  for (const x of list) {
    const p = prevOf.get(get(x));
    if (p == null) { rest.push(x); continue; }
    left.add(x);
    if (next.has(p)) next.get(p).push(x); else next.set(p, [x]);
  }
  if (!left.size) return list;
  const follow = (h) => { // art arda duran ölçüler zincir olur
    const st = [...(next.get(h) || [])].reverse();
    while (st.length) { const x = st.pop(), g = upH(get(x)?.handle); if (!left.delete(x)) continue; out.push(x); if (g && next.has(g)) st.push(...[...next.get(g)].reverse()); }
  };
  follow('0');
  for (const x of rest) { out.push(x); follow(upH(get(x)?.handle)); }
  return [...out, ...left];
}

/** Statik durum bloklarından görünürlük durumlu blok: öznitelik tanımları (ATTDEF) bir kez ve durum dışı tutulur */
export function buildVisibilityBlock(doc, name, stateMap) {
  const entities = [], vis = [], attdefs = new Map();
  let base = null;
  for (const [st, src] of stateMap) {
    const b = doc.blocks.get(src);
    if (!b) continue;
    base = base || b.basePoint;
    const idx = [];
    for (const x of b.entities || []) {
      if (x.type === 'ATTDEF') { if (!attdefs.has(x.tag || '')) attdefs.set(x.tag || '', structuredClone(x)); continue; }
      idx.push(entities.length); entities.push(structuredClone(x));
    }
    vis.push({ name: st, idx });
  }
  if (!vis.length) return null;
  entities.push(...attdefs.values());
  const blk = { name, basePoint: base ? { x: base.x || 0, y: base.y || 0, z: base.z || 0 } : { x: 0, y: 0, z: 0 }, entities, _vis: { states: vis } };
  doc.blocks.set(name, blk);
  return blk;
}

// ---------------------------------------------------------------- arayüz için özet

/** Nesnenin DXF 2004'te bu modülce nasıl yazılacağı (yalnız değiştirdiği türler; diğerleri null) */
export function dxfFormOf(doc, e) {
  if (e.type === 'DIMENSION' && e._kind === 'arclen' && e._native && !e._xf) return arcLenGeom(e) ? t('ARC_DIMENSION (yerel ölçü nesnesi)') : t('patlatılmış geometri (geçersiz yay tanımı)');
  if (e.type === 'ACAD_TABLE') return tableBlockOf(doc, e) ? t('INSERT + anonim blok (*U)') : t('yazılamıyor (tablo bloğu çözülemedi)');
  return null;
}

/** Çizim genelinde DXF uyumluluk sayımı (model + paftalar) */
export function compatSummary(doc) {
  const s = { _circuit: 0, _circuitLabel: 0, _state: 0, _autoScale: 0, objects: 0, arcDims: 0, arcInvalid: 0, tables: 0, tablesLost: 0, foreign: 0 };
  const index = dynamicIndex(doc);
  const scan = (e) => {
    if (!e) return;
    const items = entityXdataItems(doc, e, index);
    if (items.length) s.objects++;
    for (let i = 0; i < items.length; i += 2) if (items[i][1] in s) s[items[i][1]]++;
    if (e.type === 'DIMENSION' && e._kind === 'arclen' && e._native && !e._xf) { if (arcLenGeom(e)) s.arcDims++; else s.arcInvalid++; }
    if (e.type === 'ACAD_TABLE') { if (tableBlockOf(doc, e)) s.tables++; else s.tablesLost++; }
    if (foreignAppNames(e).length) s.foreign++;
  };
  for (const id of doc.order) scan(doc.items.get(id)?.e);
  for (const L of doc.layouts || []) for (const e of (L._doc ? L._doc.order.map((id) => L._doc.items.get(id)?.e) : L.entities || [])) scan(e);
  return s;
}
