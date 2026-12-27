// Ajan çekirdeği — belge bağlamı (saf mantık, DOM yok). Ayrıntı: docs/features/agent-core.md
//
//  - docHash(doc): belgenin içerik karması (nesneler çizim sırasıyla + katmanlar + bloklar + belge değişkenleri).
//    İç sayısal kimliklerden bağımsızdır: geri alındıktan sonra karma başlangıçla aynı olmalıdır.
//  - entityHash(e): tek nesnenin karması (öneri bayatlık denetimi için).
//  - summarizeDrawing(doc, opts): modele gönderilecek KÜÇÜK özet (geometri yok: sayımlar, katmanlar, kapsam, seçim).
//    Gizlilik: özet, araç sonuçları gibi sağlayıcıya gider; gizleme (redact) agent-keys-privacy biriminin işidir,
//    burada opts.redact kancası ile uygulanır.
//  - makeDocView(doc, opts): araçlara verilen SALT OKUNUR görünüm (sorgu, nesne, katman, değişken, dryRun).
//  - limitResult(value, maxBytes): araç sonucunu modele dönecek boyuta kırpar.
import { queryEntities, entityByUid, applyOps, makeVarAdapter, describe } from '../ops.js';
import { safeJson } from '../histstore.js';
import { UNIT_NAMES } from '../units.js';
import { t } from '../i18n.js';

/** cyrb53 (genel kullanımlı 53 bit karma; kriptografik değildir) → 14 haneli onaltılık dizgi */
export function hashString(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/** Anahtar sırasından bağımsız kararlı JSON (karma için) */
function stable(v) {
  const json = safeJson(v);
  if (json === undefined) return 'null';
  return JSON.stringify(JSON.parse(json), (k, x) => {
    if (x && typeof x === 'object' && !Array.isArray(x)) {
      const o = {};
      for (const key of Object.keys(x).sort()) o[key] = x[key];
      return o;
    }
    return x;
  });
}

/** Tek nesnenin içerik karması (null → 'yok') */
export function entityHash(e) { return e == null ? 'yok' : hashString(stable(e)); }

/** Belge içerik karması: nesneler (çizim sırasıyla), katmanlar, bloklar, LTSCALE / INSUNITS / PSLTSCALE */
export function docHash(doc) {
  const parts = [];
  for (const id of doc.order) { const e = doc.items.get(id)?.e; if (e) parts.push(entityHash(e)); }
  const layers = [...doc.layers.keys()].sort().map((n) => `${n}:${hashString(stable(doc.layers.get(n)))}`);
  const blocks = [...doc.blocks.keys()].sort().map((n) => `${n}:${hashString(stable(doc.blocks.get(n)))}`);
  return hashString(JSON.stringify({ n: doc.items.size, e: parts, l: layers, b: blocks, v: [doc.ltscale ?? 1, doc.units ?? 4, doc.psltscale ?? 1] }));
}

const INSUNITS_NAME = { 0: 'birimsiz', 1: 'inç', 2: 'fit', 4: 'mm', 5: 'cm', 6: 'm', 7: 'km' };

/**
 * Çizim özeti (modelin bağlamı). opts: {selection: uid[] | id[], maxLayers=60, maxTypes=40, redact?: (özet) => özet}
 * Dönüş: {name, units, unitName, entityCount, types:{TİP: n}, layers:[{name, count, off?, frozen?, locked?}], layersTotal,
 *         blocks, extents:[x0,y0,x1,y1] | null, selection: {count, types} | null}
 */
export function summarizeDrawing(doc, opts = {}) {
  const maxLayers = opts.maxLayers ?? 60, maxTypes = opts.maxTypes ?? 40;
  const types = new Map(), perLayer = new Map();
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (!e) continue;
    types.set(e.type, (types.get(e.type) || 0) + 1);
    const ly = e.layer ?? '0';
    perLayer.set(ly, (perLayer.get(ly) || 0) + 1);
  }
  const topTypes = [...types].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, maxTypes);
  const layers = [...doc.layers.values()].map((L) => {
    const o = { name: L.name, count: perLayer.get(L.name) || 0 };
    if (L.off) o.off = true; if (L.frozen) o.frozen = true; if (L.locked) o.locked = true;
    return o;
  }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  let extents = null;
  try {
    const ex = doc.extents?.(true);
    if (ex && Number.isFinite(ex.minX ?? ex[0])) extents = Array.isArray(ex) ? ex.slice(0, 4) : [ex.minX, ex.minY, ex.maxX, ex.maxY];
    else if (ex && ex.min && ex.max) extents = [ex.min.x, ex.min.y, ex.max.x, ex.max.y];
  } catch { extents = null; }
  if (extents) extents = extents.map((v) => Math.round(v * 1000) / 1000);
  let selection = null;
  if (Array.isArray(opts.selection) && opts.selection.length) {
    const set = new Set(opts.selection);
    const st = new Map();
    let count = 0;
    for (const [id, it] of doc.items) {
      if (!it?.e || !(set.has(id) || set.has(it.e.uid))) continue;
      count++; st.set(it.e.type, (st.get(it.e.type) || 0) + 1);
    }
    selection = { count, types: Object.fromEntries(st) };
  }
  const units = doc.units ?? 4;
  let out = {
    name: doc.name || '', units, unitName: INSUNITS_NAME[units] || UNIT_NAMES[units] || String(units),
    entityCount: doc.items.size, types: Object.fromEntries(topTypes),
    layers: layers.slice(0, maxLayers), layersTotal: layers.length, blocks: doc.blocks.size, extents, selection,
  };
  if (typeof opts.redact === 'function') out = opts.redact(out) ?? out;
  return out;
}

/**
 * Araçlara verilen salt okunur belge görünümü. opts: {vars (makeVarAdapter), selection: () => uid[], maxQuery=500}
 * Görünüm nesnenin kopyalarını döndürür; belgeye yazan bir yöntemi yoktur (dryRun belgeyi değiştirmez).
 */
export function makeDocView(doc, opts = {}) {
  const vars = opts.vars || makeVarAdapter(doc);
  const maxQuery = opts.maxQuery ?? 500;
  return Object.freeze({
    /** filter: ops.js queryEntities süzgeci; limit en çok maxQuery */
    query(filter = {}) {
      const f = { ...(filter || {}) };
      f.limit = Math.min(Number.isFinite(f.limit) ? f.limit : maxQuery, maxQuery);
      return queryEntities(doc, f);
    },
    count(filter = {}) { return queryEntities(doc, { ...(filter || {}), limit: Infinity }).length; },
    entity: (uid) => entityByUid(doc, uid),
    layers: () => [...doc.layers.values()].map((L) => structuredClone(L)),
    blockNames: () => [...doc.blocks.keys()],
    getvar: (name) => (vars.has(name) ? vars.get(name) : undefined),
    selection: () => (typeof opts.selection === 'function' ? [...(opts.selection() || [])] : []),
    summary: (o = {}) => summarizeDrawing(doc, { ...o, selection: typeof opts.selection === 'function' ? opts.selection() : undefined }),
    /** İşlem listesini belgeyi değiştirmeden doğrular: {ok, summary, text, errors?} */
    dryRun(ops) {
      const r = applyOps(doc, ops, { dryRun: true, vars });
      return r.ok ? { ok: true, summary: r.summary, text: describe(r.summary), noop: r.noop } : { ok: false, errors: r.errors };
    },
    hash: () => docHash(doc),
  });
}

/** Araç sonucunu modele gidecek metne çevirir ve kırpar. Dönüş: {text, truncated, bytes} */
export function limitResult(value, maxBytes = 32 * 1024) {
  let text;
  if (typeof value === 'string') text = value;
  else if (value === undefined) text = 'null';
  else { try { text = safeJson(value, { maxStr: 8192 }) ?? 'null'; } catch { text = String(value); } }
  const bytes = new TextEncoder().encode(text).length;
  if (bytes <= maxBytes) return { text, truncated: false, bytes };
  // UTF-8 sınırında güvenli kırpma (karakter sayısıyla yaklaşıp bayta göre küçült)
  let cut = Math.max(0, Math.floor(text.length * (maxBytes / bytes)) - 64);
  while (cut > 0 && new TextEncoder().encode(text.slice(0, cut)).length > maxBytes - 64) cut = Math.floor(cut * 0.9);
  return { text: text.slice(0, cut) + '\n…' + t('[sonuç kırpıldı: {bytes} bayt]', { bytes }), truncated: true, bytes };
}

/** Kaba token kestirimi (≈ 4 karakter/token; Türkçe metinde daha fazla token olabilir) */
export const estimateTokens = (s) => Math.ceil(String(s ?? '').length / 3.5);
