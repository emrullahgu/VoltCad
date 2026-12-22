// DWG yerinde kayıt (Ü2.6) — kayıt planı: VoltCAD belgesindeki değişiklikleri DWG nesne işlemlerine eşler.
// Açılışta (yükleme kancası, src/ext/dwginplace.js) belgenin anlık görüntüsü alınır: her model uzayı varlığı için özgün tutamaç +
// normalleştirilmiş içerik özeti (src/dxfident.js contentHash) ve belgenin geri kalanının (katmanlar, bloklar, paftalar, stiller,
// başlık, gruplar, eklenti verisi, çizim sırası) tek özeti. Kayıtta belge bununla karşılaştırılır:
//   değişmeyen varlık → dokunulmaz (DWG kaydı bayt bayt kalır)
//   yalnız uç noktaları değişen LINE → {op:'modify'}
//   yeni, sade LINE (var olan katman, ByLayer/ACI renk, ByLayer çizgi tipi/kalınlık) → {op:'add'}
//   silinen basit varlık → {op:'delete'}
//   başka HER değişiklik → plan reddedilir (reasons): kullanıcı verisi kaybolmasın diye yerinde kayıt yapılmaz, yedek yazıcı kullanılır.
// Saf modül (DOM yok). Testler: tests/dwg-inplace-prod.test.js
import { contentHash, normHandle } from '../../dxfident.js';
import { N_, interpolate } from '../../i18n.js';

export const PLAN_VERSION = 1;
/** Yerinde silinebilen VoltCAD varlık türleri (motor ayrıca DWG türünü ve tepki/uzantı sözlüğünü denetler) */
export const PLAN_DELETABLE = new Set(['LINE', 'POINT', 'CIRCLE', 'ARC', 'LWPOLYLINE', 'ELLIPSE', 'SPLINE', 'RAY', 'XLINE', 'SOLID', 'TRACE', '3DFACE', 'TEXT', 'MTEXT']);
// içerik sayılmayan alanlar (dxfident.js VOLATILE ile uyumlu) + yeni LINE'da izin verilen alanlar
const NEW_LINE_OK = new Set(['type', 'layer', 'colorIndex', 'color', 'colorName', 'lineType', 'lineweight', 'lineTypeScale', 'isVisible', 'transparency', 'transparencyType',
  'xdata', 'thickness', 'startPoint', 'endPoint', 'extrusionDirection', 'handle', 'uid', 'id', 'ownerBlockRecordSoftId', 'ownerDictionaryHardId', 'ownerHandle']);
const up = (s) => String(s ?? '').trim().toUpperCase();

/** Derin kopya: '_' önekli (önbellek / iç) alanlar atılır, Map → nesne, Set → dizi (özet kararlılığı için) */
function plain(v, depth = 0) {
  if (depth > 40 || v == null || typeof v !== 'object') return v;
  if (ArrayBuffer.isView(v)) return Array.from(v);
  if (v instanceof Map) { const o = {}; for (const [k, x] of v) o[String(k)] = plain(x, depth + 1); return o; }
  if (v instanceof Set) return [...v].map((x) => plain(x, depth + 1)).sort();
  if (Array.isArray(v)) return v.map((x) => plain(x, depth + 1));
  const o = {};
  for (const k of Object.keys(v)) { if (k.startsWith('_') || typeof v[k] === 'function') continue; o[k] = plain(v[k], depth + 1); }
  return o;
}

const geoFree = (e) => contentHash(plain({ ...e, startPoint: undefined, endPoint: undefined }));
const sigOf = (e) => contentHash(plain(e));

/** Belgenin varlık dışı kısmının özeti (toNative varsa onu kullanır; yoksa temel alanlar) */
export function docRestSig(doc) {
  let o;
  if (typeof doc.toNative === 'function') { o = doc.toNative(); o = { ...o, entities: undefined, idMap: undefined, saved: undefined }; }
  else o = { layers: [...(doc.layers?.values?.() || [])], blocks: [...(doc.blocks?.values?.() || [])], layouts: doc.layouts, header: doc.header, units: doc.units, groups: doc.groups };
  return contentHash(plain(o));
}

/** Var olan (tutamaçlı) varlıkların çizim sırası */
function orderSeq(doc, known) {
  const seq = [];
  for (const id of doc.order || [...doc.items.keys()]) { const h = normHandle(doc.items.get(id)?.e?.handle); if (h && known.has(h)) seq.push(h); }
  return seq;
}

/**
 * Açılış anlık görüntüsü.
 * @param {object} doc CadDocument
 * @param {{version: string, layers?: {name, handle}[]}} src  açılan DWG'nin sürümü ve katman tutamaçları (libredwg tablosu)
 */
export function snapshotDoc(doc, src) {
  const ents = new Map();
  for (const it of doc.items.values()) {
    const e = it?.e; const h = normHandle(e?.handle);
    if (!h || ents.has(h)) continue;
    ents.set(h, { type: e.type, sig: sigOf(e), geo: e.type === 'LINE' ? geoFree(e) : null });
  }
  const layers = new Map();
  for (const l of src?.layers || []) { const h = normHandle(l?.handle); if (h && l?.name != null) layers.set(up(l.name), parseInt(h, 16)); }
  return { v: PLAN_VERSION, version: src?.version || '', name: doc.name, ents, rest: docRestSig(doc), order: orderSeq(doc, ents), layers };
}

const isPt = (p) => p && Number.isFinite(+p.x) && Number.isFinite(+p.y) && (p.z == null || Number.isFinite(+p.z));
const pt = (p) => ({ x: +p.x, y: +p.y, z: +(p.z || 0) });

/** Yeni LINE yerinde eklenebilir mi → {ok, op?, reason?} */
function newLineOp(e, snap) {
  for (const k of Object.keys(e)) if (!NEW_LINE_OK.has(k) && e[k] != null && !k.startsWith('_')) return { ok: false, reason: interpolate(N_('yeni çizgide desteklenmeyen özellik: {key}'), { key: k }) };
  const layer = snap.layers.get(up(e.layer || '0'));
  if (!layer) return { ok: false, reason: interpolate(N_('yeni çizginin katmanı DWG\'de yok: {layer}'), { layer: e.layer }) };
  const ci = e.colorIndex == null ? 256 : e.colorIndex;
  if (!(Number.isInteger(ci) && ci >= 0 && ci <= 256)) return { ok: false, reason: N_('yeni çizgide gerçek renk / renk kitabı') };
  if ((e.color != null && e.color !== -1 && e.colorIndex == null) || (e.colorName && String(e.colorName).trim())) return { ok: false, reason: N_('yeni çizgide gerçek renk / renk kitabı') };
  if (e.lineType && !/^(BYLAYER)?$/i.test(String(e.lineType).trim())) return { ok: false, reason: N_('yeni çizgide çizgi tipi (yalnız ByLayer desteklenir)') };
  if (e.lineweight != null && ![29, -1, -2].includes(e.lineweight)) return { ok: false, reason: N_('yeni çizgide çizgi kalınlığı (yalnız ByLayer desteklenir)') };
  if (e.lineTypeScale != null && e.lineTypeScale !== 1) return { ok: false, reason: N_('yeni çizgide çizgi tipi ölçeği') };
  if (e.isVisible === false) return { ok: false, reason: N_('yeni çizgi görünmez') };
  if (e.transparency || e.transparencyType) return { ok: false, reason: N_('yeni çizgide saydamlık') };
  if (e.thickness) return { ok: false, reason: N_('yeni çizgide kalınlık (thickness)') };
  if (Array.isArray(e.xdata) ? e.xdata.length : e.xdata) return { ok: false, reason: N_('yeni çizgide XDATA') };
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
  if (docRestSig(doc) !== snap.rest) R(N_('katman, blok, pafta, stil ya da başlık değişikliği var (yerinde kayıt yalnız model uzayı varlıklarını kapsar)'));
  const seen = new Set();
  let unsupported = 0;
  for (const [id, it] of doc.items) {
    const e = it?.e; if (!e) continue;
    const h = normHandle(e.handle);
    const old = h && !seen.has(h) ? snap.ents.get(h) : null;
    if (old) {
      seen.add(h);
      const sig = sigOf(e);
      if (sig === old.sig) continue;
      if (e.type === 'LINE' && old.type === 'LINE' && geoFree(e) === old.geo && isPt(e.startPoint) && isPt(e.endPoint)) {
        ops.push({ op: 'modify', type: 'LINE', h: parseInt(h, 16), p1: pt(e.startPoint), p2: pt(e.endPoint) });
        continue;
      }
      if (unsupported++ < 10) R(N_('{type} {h} değişti (yerinde yalnız LINE uç noktaları değiştirilebilir)'), { type: e.type, h });
      continue;
    }
    if (e.type !== 'LINE') { if (unsupported++ < 10) R(N_('yeni {type} (yerinde yalnız LINE eklenebilir)'), { type: e.type }); continue; }
    const r = newLineOp(e, snap);
    if (!r.ok) { if (unsupported++ < 10) R(r.reason); continue; }
    newItems.push({ opIndex: ops.length, id });
    ops.push(r.op);
  }
  for (const [h, old] of snap.ents) {
    if (seen.has(h)) continue;
    if (!PLAN_DELETABLE.has(old.type)) { if (unsupported++ < 10) R(N_('{type} {h} silindi (bu türün yerinde silinmesi desteklenmiyor)'), { type: old.type, h }); continue; }
    ops.push({ op: 'delete', h: parseInt(h, 16) });
  }
  // çizim sırası: hâlâ var olan özgün varlıkların göreli sırası değişmemeli (yeni varlıklar DWG'de sona eklenir)
  const now = orderSeq(doc, seen);
  const was = snap.order.filter((h) => seen.has(h));
  if (now.length !== was.length || now.some((h, i) => h !== was[i])) R(N_('çizim sırası değişti'));
  if (unsupported > 10) R(N_('… ve {n} değişiklik daha'), { n: unsupported - 10 });
  const counts = { modify: 0, add: 0, delete: 0 };
  for (const o of ops) counts[o.op]++;
  return { ok: !reasons.length, ops, reasons, newItems, counts };
}
