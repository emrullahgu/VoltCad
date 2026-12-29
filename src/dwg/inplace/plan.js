// DWG yerinde kayıt (Ü2.6) — kayıt planı: VoltCAD belgesindeki değişiklikleri DWG nesne işlemlerine eşler.
// Açılışta (yükleme kancası, src/ext/dwginplace.js) belgenin anlık görüntüsü alınır: her model uzayı varlığı için özgün tutamaç +
// içerik imzası ve belgenin geri kalanının (katmanlar, bloklar, paftalar, stiller, başlık, gruplar, eklenti verisi) tek imzası;
// çizim sırası ayrıca tutulur. Kayıtta belge bununla karşılaştırılır:
//   değişmeyen varlık → dokunulmaz (DWG kaydı bayt bayt kalır)
//   yalnız uç noktaları değişen LINE → {op:'modify'}
//   yeni, sade LINE (var olan katman, ByLayer/ACI renk, ByLayer çizgi tipi/kalınlık) → {op:'add'}
//   silinen basit varlık → {op:'delete'}
//   başka HER değişiklik → plan reddedilir (reasons): kullanıcı verisi kaybolmasın diye yerinde kayıt yapılmaz, yedek yazıcı kullanılır.
// İmza dxfident.js contentHash DEĞİLDİR: o özet iki dosyayı karşılaştırmak içindir ve XDATA'yı, _pass'i atar, sayıları 12 haneye
// yuvarlar. Burada aynı bellekteki belge karşılaştırılır; '_' önekli alanlar da (_wire, _wno, _room, _cref… kalıcı kullanıcı verisidir)
// imzaya girer. Tanınmayan bir önbellek alanı en kötü durumda gereksiz ret üretir, sessiz kayıp üretmez.
// Saf modül (DOM yok). Testler: tests/dwg-inplace-prod.test.js, tests/dwg-inplace-fix.test.js
import { normHandle } from '../../dxfident.js';
import { registry as EXT } from '../../ext-api.js';
import { strictPrint } from '../../dxf/fingerprint.js';
import { underlayIdentity } from '../../raster/image.js';
import { textSizeOf } from '../../props/current.js';
import { RAW_KEY } from './source.js';
import { N_, interpolate } from '../../i18n.js';

export const PLAN_VERSION = 2;
/** Yerinde silinebilen VoltCAD varlık türleri (motor ayrıca DWG türünü ve tepki/uzantı sözlüğünü denetler) */
export const PLAN_DELETABLE = new Set(['LINE', 'POINT', 'CIRCLE', 'ARC', 'LWPOLYLINE', 'ELLIPSE', 'SPLINE', 'RAY', 'XLINE', 'SOLID', 'TRACE', '3DFACE', 'TEXT', 'MTEXT']);
/** Gerçekten geçici alanlar (veri değil): commit içi kopya kaynağı. Yeni alan eklemeden önce .vcad / DXF'e yazılmadığını doğrulayın. */
// _flds: antet alanının dosyadan gelen ilk yazısı; proje bilgisi olmayan bilgisayarda açılış onu görünen yazıya çevirir, görünen yazı (text, _fldv) değişmez
const TRANSIENT = new Set(['_srcUid', '_flds']);
// geçiş verisinin yükleme özeti (dxfident contentHash'in kendisi): açılıştan sonra gecikmeli damgalanır, içerik değildir; _pass'in kalanı imzadadır
const PASS_SKIP = new Set(['sig']);
// varlığın üst düzeyinde imzaya girmeyen kimlik alanları (tutamaç eşleme anahtarıdır; UID DWG'de tutulmaz)
const IDENTITY = new Set(['handle', 'uid']);
// yeni LINE'da izin verilen alanlar (değerleri newLineOp denetler)
const NEW_LINE_OK = new Set(['type', 'layer', 'colorIndex', 'color', 'colorName', 'lineType', 'lineweight', 'lineTypeScale', 'isVisible', 'transparency', 'transparencyType',
  'xdata', 'thickness', 'startPoint', 'endPoint', 'extrusionDirection', 'handle', 'uid', 'id', 'ownerBlockRecordSoftId', 'ownerDictionaryHardId', 'ownerHandle']);
const up = (s) => String(s ?? '').trim().toUpperCase();

// ---------------------------------------------------------------- imza

// Alan adları → sıralı [ad, "ad":]: varlıkların çoğu aynı birkaç biçimdedir (sıralama ve kaçış bir kez yapılır)
const shapes = new Map();
function shapeOf(names) {
  const id = names.length + ':' + names.join('\u0000'); // sayı: {} ile {"": …} ayrılır
  let sh = shapes.get(id);
  if (!sh) {
    sh = names.filter((k) => !TRANSIENT.has(k)).sort().map((k) => ({ k, q: JSON.stringify(k) + ':' }));
    if (shapes.size > 5000) shapes.clear();
    shapes.set(id, sh);
  }
  return sh;
}
/** Kayıpsız kanonik dizgi: anahtarlar sıralı, sayılar tam duyarlıkta; boş (null/undefined) ve işlev alanları yazılmaz */
function canon(v, skip, depth) {
  if (v == null) return 'n';
  switch (typeof v) {
    case 'number': return v === 0 ? '0' : String(v);
    case 'string': return JSON.stringify(v);
    case 'boolean': return v ? 't' : 'f';
    case 'bigint': return 'b' + v;
    case 'object': break;
    default: return 'n';
  }
  if (depth > 200) throw new Error('canon: derinlik'); // döngü / aşırı derinlik: imza alınamaz → yerinde kayıt yapılmaz
  if (v instanceof ArrayBuffer) v = new Uint8Array(v);
  if (ArrayBuffer.isView(v)) return '#' + Array.from(v instanceof DataView ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : v).join(',');
  if (v instanceof Date) return 'd' + v.getTime();
  if (Array.isArray(v)) return '[' + v.map((x) => canon(x, null, depth + 1)).join(',') + ']';
  if (v instanceof Set) return 's' + canon([...v], null, depth + 1);
  if (v instanceof Map) return 'm' + canon([...v], null, depth + 1);
  if (v.type === 'PDFUNDERLAY') v = underlayIdentity(v); // r6: PDF bulununca öğrenilen sayfa boyu değişiklik değildir
  let s = '{';
  for (const { k, q } of shapeOf(Object.keys(v))) {
    const x = v[k];
    if (x == null || typeof x === 'function' || skip?.has(k)) continue;
    s += q + canon(x, k === '_pass' ? PASS_SKIP : null, depth + 1) + ',';
  }
  return s + '}';
}

/** 2 × 53 bitlik özet (cyrb53, iki tohum) */
function hash(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57, c = 0xdeadbeef ^ 0x9e3779b9, d = 0x41c6ce57 ^ 0x9e3779b9; // iki tohum tek geçişte
  for (let i = 0; i < s.length; i++) {
    const x = s.charCodeAt(i);
    a = Math.imul(a ^ x, 2654435761); b = Math.imul(b ^ x, 1597334677); c = Math.imul(c ^ x, 2654435761); d = Math.imul(d ^ x, 1597334677);
  }
  const end = (p, q) => {
    p = Math.imul(p ^ (p >>> 16), 2246822507) ^ Math.imul(q ^ (q >>> 13), 3266489909);
    q = Math.imul(q ^ (q >>> 16), 2246822507) ^ Math.imul(p ^ (p >>> 13), 3266489909);
    return (4294967296 * (2097151 & q) + (p >>> 0)).toString(36);
  };
  return s.length.toString(36) + '.' + end(a, b) + '.' + end(c, d);
}

/** Eklentilerin DXF XDATA'sına yazacağı alanlar (registerXdataField get): varlık nesnesinin dışında tutulan veri de görülsün */
function fieldValues(e, doc) {
  const out = [];
  for (const f of EXT.xdataFields || []) {
    if (f.key === '_uid') continue; // kalıcı UID (src/uiddxf.js): kimliktir, her yeni varlıkta vardır; IDENTITY gibi imzaya girmez
    let v; try { v = f.get ? f.get(e, doc) : f.items(e, doc); if (Array.isArray(v) && !v.length) v = null; } catch { v = '!'; } // get'siz alan (_attv) XDATA çiftlerini items ile verir
    if (v != null && v !== '') out.push([f.key, v]);
  }
  return out;
}

const GEO = new Set([...IDENTITY, 'startPoint', 'endPoint']);
const print = strictPrint(TRANSIENT, { key: '_pass', skip: PASS_SKIP }); // canon ile aynı kurallar, dizgi kurmadan
const both = (v, skip, fv) => (fv.length ? `${print(v, skip)}.${print(fv)}` : print(v, skip));
const sigOf = (e, doc) => both(e, IDENTITY, fieldValues(e, doc));
const geoFree = (e, doc) => both(e, GEO, fieldValues(e, doc));

/** Belgenin model uzayı varlıkları dışındaki kısmının imzası (toNative varsa .vcad'e yazılan her şey; yoksa temel alanlar) */
export function docRestSig(doc) {
  let o;
  // toNative eksik UID'leri atar: imzadan önce çağrıldığı için açılış ve kayıt imzaları aynı UID'leri görür
  if (typeof doc.toNative === 'function') { o = doc.toNative(); o = { ...o, entities: undefined, idMap: undefined, saved: undefined, docHeader: doc.header };
    if (o.docExt?.time) o.docExt = { ...o.docExt, time: undefined }; // TIME sayacı saatle ilerler ve DWG'ye yazılmaz: belge değişikliği değildir
  }
  else o = { layers: [...(doc.layers?.values?.() || [])], blocks: [...(doc.blocks?.values?.() || [])], layouts: doc.layouts, header: doc.header, units: doc.units, groups: doc.groups };
  const fields = [];
  for (const g of [...(o.blocks || []), ...(o.layouts || [])]) (g?.entities || []).forEach((e, i) => { const v = fieldValues(e, doc); if (v.length) fields.push([g.name, i, v]); });
  return hash(canon(o, null, 0) + canon(fields, null, 0));
}

// ---------------------------------------------------------------- anlık görüntü

/** Belgenin çizim sırasındaki öğe kimlikleri (sırada olmayan öğe sona) */
function orderedIds(doc) {
  const ids = (doc.order || []).filter((id) => doc.items.has(id));
  if (ids.length === doc.items.size) return ids;
  const s = new Set(ids);
  return [...ids, ...[...doc.items.keys()].filter((id) => !s.has(id))];
}
const freshKey = (id) => '#' + id;

/**
 * Anlık görüntü (açılışta; kayıtta, yazım başlamadan önce sonraki kayıt için).
 * @param {object} doc CadDocument
 * @param {{version: string, layers?: {name, handle}[]}} src  açılan DWG'nin sürümü ve katman tutamaçları (libredwg tablosu)
 * @param {Iterable<number>} fresh  DWG tutamacı henüz bilinmeyen (bu kayıtta eklenecek) öğeler; yazımdan sonra bindFresh ile bağlanır
 */
export function snapshotDoc(doc, src, fresh = []) {
  const rest = docRestSig(doc);
  const ents = new Map(); const order = []; const isFresh = new Set(fresh);
  let ambiguous = 0;
  for (const id of orderedIds(doc)) {
    const e = doc.items.get(id)?.e; if (!e) continue;
    const h = isFresh.has(id) ? freshKey(id) : normHandle(e.handle);
    if (!h || ents.has(h)) { ambiguous++; continue; } // tutamaçsız / yinelenen: DWG nesnesiyle eşlenemez
    const fv = fieldValues(e, doc);
    ents.set(h, { type: e.type, sig: both(e, IDENTITY, fv), geo: e.type === 'LINE' ? both(e, GEO, fv) : null });
    order.push(h);
  }
  const layers = new Map();
  for (const l of src?.layers || []) { const h = normHandle(l?.handle); if (h && l?.name != null) layers.set(up(l.name), parseInt(h, 16)); }
  return { v: PLAN_VERSION, version: src?.version || '', textSize: src?.textSize ?? null, name: doc.name, ents, rest, order, layers, ambiguous };
}

/** snapshotDoc(…, fresh) ile alınan görüntüde yeni öğeleri DWG'de aldıkları tutamaçlara bağla: pairs [[öğe kimliği, tutamaç]] */
export function bindFresh(snap, pairs) {
  const m = new Map(pairs.map(([id, h]) => [freshKey(id), normHandle(h)]));
  snap.ents = new Map([...snap.ents].map(([k, v]) => [m.get(k) || k, v]));
  snap.order = snap.order.map((k) => m.get(k) || k);
  return snap;
}

const isPt = (p) => p && Number.isFinite(+p.x) && Number.isFinite(+p.y) && (p.z == null || Number.isFinite(+p.z));
const pt = (p) => ({ x: +p.x, y: +p.y, z: +(p.z || 0) });

/** Yeni LINE yerinde eklenebilir mi → {ok, op?, reason?} */
function newLineOp(e, snap, doc) {
  // DWG kaydında yerinde yazıcının üretemediği özellik olan varlığın kopyası / geri alınan silinmişi (audit.js damgası)
  if (e[RAW_KEY]) return { ok: false, reason: interpolate(N_('yeni çizgi DWG\'deki bir nesneden geliyor ve o nesnede yerinde yazılamayan özellik var: {list}'), { list: e[RAW_KEY] }) };
  for (const k of Object.keys(e)) if (!NEW_LINE_OK.has(k) && e[k] != null && !TRANSIENT.has(k)) return { ok: false, reason: interpolate(N_('yeni çizgide desteklenmeyen özellik: {key}'), { key: k }) };
  const layer = snap.layers.get(up(e.layer || '0'));
  if (!layer) return { ok: false, reason: interpolate(N_('yeni çizginin katmanı DWG\'de yok: {layer}'), { layer: e.layer }) };
  const ci = e.colorIndex == null ? 256 : e.colorIndex;
  if (!(Number.isInteger(ci) && ci >= 0 && ci <= 256)) return { ok: false, reason: N_('yeni çizgide gerçek renk / renk kitabı') };
  // gerçek renkli DWG varlığında LibreDWG hem color (RGB) hem sıradan bir colorIndex verir: RGB varsa indeks yeterli değildir
  if ((e.color != null && e.color !== -1) || (e.colorName && String(e.colorName).trim())) return { ok: false, reason: N_('yeni çizgide gerçek renk / renk kitabı') };
  if (e.lineType && !/^(BYLAYER)?$/i.test(String(e.lineType).trim())) return { ok: false, reason: N_('yeni çizgide çizgi tipi (yalnız ByLayer desteklenir)') };
  if (e.lineweight != null && ![29, -1].includes(e.lineweight)) return { ok: false, reason: N_('yeni çizgide çizgi kalınlığı (yalnız ByLayer desteklenir)') };
  if (e.lineTypeScale != null && e.lineTypeScale !== 1) return { ok: false, reason: N_('yeni çizgide çizgi tipi ölçeği') };
  if (e.isVisible === false) return { ok: false, reason: N_('yeni çizgi görünmez') };
  if (e.transparency || e.transparencyType) return { ok: false, reason: N_('yeni çizgide saydamlık') };
  if (e.thickness) return { ok: false, reason: N_('yeni çizgide kalınlık (thickness)') };
  if (Array.isArray(e.xdata) ? e.xdata.length : e.xdata) return { ok: false, reason: N_('yeni çizgide XDATA') };
  const fv = fieldValues(e, doc); if (fv.length) return { ok: false, reason: interpolate(N_('yeni çizgide desteklenmeyen özellik: {key}'), { key: fv[0][0] }) };
  const x = e.extrusionDirection; if (x && (+x.x || +x.y || (x.z != null && +x.z !== 1))) return { ok: false, reason: N_('yeni çizgide ekstrüzyon yönü') };
  if (!isPt(e.startPoint) || !isPt(e.endPoint)) return { ok: false, reason: N_('yeni çizginin uç noktaları geçersiz') };
  return { ok: true, op: { op: 'add', type: 'LINE', p1: pt(e.startPoint), p2: pt(e.endPoint), layer, color: ci } };
}

/**
 * Kayıt planı.
 * @returns {{ok, ops, reasons: string[], newItems: {opIndex, id}[], counts: {modify, add, delete}}}
 */
export function planInplace(doc, snap) {
  const reasons = []; const ops = []; const newItems = [];
  const R = (tpl, p) => { if (reasons.length < 20) reasons.push(p ? interpolate(tpl, p) : tpl); };
  if (!snap || snap.v !== PLAN_VERSION) { R(N_('çizim DWG\'den açılmadı ya da açılış görüntüsü yok')); return { ok: false, ops, reasons, newItems }; }
  let rest = null; try { rest = docRestSig(doc); } catch { /* imza alınamadı: değişmiş say */ }
  if (rest !== snap.rest) R(N_('katman, blok, pafta, stil ya da başlık değişikliği var (yerinde kayıt yalnız model alanı nesnelerini kapsar)'));
  if (snap.ambiguous) R(N_('çizimde nesne kimliği (handle) olmayan ya da aynı kimlikli nesneler var; DWG nesneleriyle güvenle eşlenemiyor'));
  const seen = new Set(); const now = []; // now: var olan varlıkların geçerli sırası
  let unsupported = 0, moved = false;
  const left = orderedIds(doc).reduce((n, id) => { const h = normHandle(doc.items.get(id)?.e?.handle); return h && snap.ents.has(h) ? n + 1 : n; }, 0);
  for (const id of orderedIds(doc)) {
    const e = doc.items.get(id)?.e; if (!e) continue;
    const h = normHandle(e.handle);
    const old = h && !seen.has(h) ? snap.ents.get(h) : null;
    if (old) {
      seen.add(h); now.push(h);
      const sig = sigOf(e, doc);
      if (sig === old.sig) continue;
      if (e.type === 'LINE' && old.type === 'LINE' && geoFree(e, doc) === old.geo && isPt(e.startPoint) && isPt(e.endPoint)) {
        ops.push({ op: 'modify', type: 'LINE', h: parseInt(h, 16), p1: pt(e.startPoint), p2: pt(e.endPoint) });
        continue;
      }
      if (unsupported++ < 10) R(N_('{type} {h} değişti (yerinde yalnız LINE uç noktaları değiştirilebilir)'), { type: e.type, h });
      continue;
    }
    if (now.length < left) moved = true; // yeni varlık DWG'de sona yazılır: var olan bir varlığın altında kalamaz
    if (e.type !== 'LINE') { if (unsupported++ < 10) R(N_('yeni {type} (yerinde yalnız LINE eklenebilir)'), { type: e.type }); continue; }
    const r = newLineOp(e, snap, doc);
    if (!r.ok) { if (unsupported++ < 10) R(r.reason); continue; }
    newItems.push({ opIndex: ops.length, id });
    ops.push(r.op);
  }
  for (const [h, old] of snap.ents) {
    if (seen.has(h)) continue;
    if (!PLAN_DELETABLE.has(old.type)) { if (unsupported++ < 10) R(N_('{type} {h} silindi (bu türün yerinde silinmesi desteklenmiyor)'), { type: old.type, h }); continue; }
    ops.push({ op: 'delete', h: parseInt(h, 16) });
  }
  // çizim sırası: hâlâ var olan özgün varlıkların göreli sırası değişmemeli, yeniler onların üstünde olmalı
  const was = snap.order.filter((h) => seen.has(h));
  if (moved || now.length !== was.length || now.some((h, i) => h !== was[i])) R(N_('çizim sırası değişti'));
  if (unsupported > 10) R(N_('… ve {n} değişiklik daha'), { n: unsupported - 10 });
  const counts = { modify: 0, add: 0, delete: 0 };
  for (const o of ops) counts[o.op]++;
  const ts = textSizeOf(doc); // TEXTSIZE belge imzasında değildir (açılış ve sekme geçişi değiştirir): ayrıca karşılaştırılır
  if (ts != null && ts !== snap.textSize) ops.push({ op: 'header', name: 'TEXTSIZE', value: ts });
  return { ok: !reasons.length, ops, reasons, newItems, counts };
}
