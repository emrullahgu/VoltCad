// CRDT adaptörü — ortak çalışma modelinin (src/collab/model.js) CRDT kütüphanesine dokunan TEK dosyası. Saf, DOM yok.
//
// Neden adaptör: Yjs 13 bugün olgun ve MIT lisanslı; Yjs 14 (@y/y) ön sürümde, Loro/Automerge alternatif (plan §6 K-C4).
// Model ve sonraki birimler (binding, aktarım, çevrimdışı birleştirme) Yjs nesnelerini doğrudan değil, aşağıdaki küçük
// arayüzü kullanır; motor değişirse yalnız bu dosya yeniden yazılır.
//
// Veri düzeni (motor bağımsız):
//   belge   = adlandırılmış kökler (koleksiyon)
//   koleksiyon = anahtar → kayıt (eşzamanlı ekleme/silme; aynı anahtarda son yazan kazanır, silme düzenlemeyi yener)
//   kayıt   = alan adı → JSON değeri (RFC 8259). Her alan BÜTÜN olarak yazılır (son yazan kazanır, LWW): alan grubunun
//             içindeki dizi/nesne eşler arasında asla karışmaz (ör. polyline köşeleri). Farklı alanlar bağımsız birleşir.
//   ikili   = koleksiyona doğrudan Uint8Array değer (içerik adresli blob deposu, src/collab/blobs.js).
// Eşzamanlı çakışmada kazanan Yjs'in belirlenimci kuralıyla seçilir (istemci kimliği): bütün eşlerde aynı sonuç.
//
// Lisans: yjs 13.6.33 (MIT), lib0 0.2.121 (MIT), isomorphic.js 0.2.5 (MIT) — GPL-3.0-or-later ile uyumlu.
import * as Y from 'yjs';
import { canonicalJson } from '../plugin-host.js';
import { t } from '../i18n.js';

export const CRDT_ENGINE = 'yjs-13';

/** Yeni CRDT belgesi. clientId: sınama/benzetim için sabit istemci kimliği (32 bit, belirlenimci çakışma çözümü) */
export function createCrdtDoc({ clientId } = {}) {
  const doc = new Y.Doc({ gc: true });
  if (clientId != null) doc.clientID = clientId >>> 0;
  return doc;
}

const isRecord = (v) => v instanceof Y.Map;
const same = (a, b) => {
  if (a === b) return true;
  if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (a instanceof Uint8Array || b instanceof Uint8Array) return a instanceof Uint8Array && b instanceof Uint8Array && a.length === b.length && a.every((x, i) => x === b[i]);
  return canonicalJson(a) === canonicalJson(b);
};

// Düz JSON kopyası: kayda konan değer çağıranın nesnesine bağlı kalmasın (yerinde değişiklik CRDT'yi sessizce bozmasın)
const plain = (v) => (v === undefined ? undefined : v === null || typeof v !== 'object' ? v : v instanceof Uint8Array ? v.slice() : JSON.parse(JSON.stringify(v)));

/** Motor bağımsız işlemler. Kayıt ve koleksiyon tanıtıcıları opaktır (çağıran içlerine bakmaz). */
export const crdt = Object.freeze({
  engine: CRDT_ENGINE,
  /** Adlandırılmış kök koleksiyon */
  root: (doc, name) => doc.getMap(name),
  has: (coll, key) => coll.has(key),
  size: (coll) => coll.size,
  keys: (coll) => [...coll.keys()],
  /** Kayıt (yoksa undefined). Kayıt olmayan değer (ikili) için undefined. */
  record(coll, key) { const v = coll.get(key); return isRecord(v) ? v : undefined; },
  /**
   * Kaydı alanlarıyla birlikte yeniden oluşturur (eskisi varsa yerini alır). owned: değerler çağırana ait değil, yeni
   * üretilmiş düz JSON'dur (kopyalanmaz; çağıran bundan sonra onlara dokunmaz) — toplu yazımda kopyalama maliyeti olmaz.
   */
  putRecord(coll, key, fields, { owned = false } = {}) {
    const m = new Y.Map();
    for (const [f, v] of Object.entries(fields)) if (v !== undefined) m.set(f, owned ? v : plain(v));
    coll.set(key, m);
    return m;
  },
  /**
   * Mevcut kaydı alan alan günceller: yalnız değişen alanlar yazılır, verilmeyenler silinir (drop = true ise; keep(alan)
   * true dönen alan verilmese de korunur — ör. bu eşin bilmediği eklenti alanı). resolve(alan, eski, yeni) → yazılacak
   * değer: yalnız DEĞİŞEN (ya da silinecek) alan için çağrılır; undefined dönerse alan silinir.
   */
  patchRecord(coll, key, fields, { drop = true, owned = false, keep = null, resolve = null } = {}) {
    const m = coll.get(key);
    if (!isRecord(m)) { crdt.putRecord(coll, key, fields, { owned }); return Object.keys(fields).length; }
    let n = 0;
    for (const [f, v0] of Object.entries(fields)) {
      if (v0 === undefined) continue;
      const old = m.get(f);
      if (same(old, v0)) continue;
      const v = resolve ? resolve(f, old, v0) : v0;
      if (v === undefined) { if (m.has(f)) { m.delete(f); n++; } } else if (!same(old, v)) { m.set(f, owned && v === v0 ? v : plain(v)); n++; }
    }
    if (drop) {
      for (const f of [...m.keys()]) {
        if (fields[f] !== undefined || (keep && keep(f))) continue;
        const v = resolve ? resolve(f, m.get(f), undefined) : undefined;
        if (v === undefined) { m.delete(f); n++; } else if (!same(m.get(f), v)) { m.set(f, plain(v)); n++; }
      }
    }
    return n;
  },
  remove(coll, key) { coll.delete(key); },
  /** Kaydın alanları düz nesne olarak (değerler paylaşımlıdır: çağıran DEĞİŞTİRMEZ, gerekirse kopyalar) */
  fields(rec) { const o = {}; for (const [f, v] of rec.entries()) o[f] = v; return o; },
  getField: (rec, f) => rec.get(f),
  /** Kaydın alan adları */
  fieldNames: (rec) => [...rec.keys()],
  setField(rec, f, v) { if (!same(rec.get(f), v)) rec.set(f, plain(v)); },
  /** Koleksiyona doğrudan ikili değer (blob) */
  getBinary(coll, key) { const v = coll.get(key); return v instanceof Uint8Array ? v : undefined; },
  putBinary(coll, key, bytes) { if (!(bytes instanceof Uint8Array)) throw new TypeError(t('Ortak çalışma: ikili değer bekleniyordu')); coll.set(key, bytes.slice()); },
  /** Tek işlem (tek güncelleme, tek olay). origin: binding/aktarım ayrımı için etiket */
  transact(doc, fn, origin = null) { let r; doc.transact(() => { r = fn(); }, origin); return r; },
  clientId: (doc) => doc.clientID,
  stateVector: (doc) => Y.encodeStateVector(doc),
  /** Tam durum ya da sv'den sonraki fark (ikili güncelleme) */
  encodeState: (doc, sv) => (sv ? Y.encodeStateAsUpdate(doc, sv) : Y.encodeStateAsUpdate(doc)),
  /** Uzak güncellemeyi uygular. Bozuk veri: Error (belge değişmez). */
  applyUpdate(doc, update, origin = 'remote') {
    if (!(update instanceof Uint8Array)) throw new TypeError(t('Ortak çalışma: güncelleme ikili olmalı'));
    try { Y.applyUpdate(doc, update, origin); } catch (err) { throw new Error(t('Ortak çalışma: geçersiz güncelleme ({msg})', { msg: err?.message || String(err) })); }
  },
  mergeUpdates: (list) => Y.mergeUpdates(list),
  /** Yerel/uzak her işlem sonunda ikili güncelleme. Dönüş: aboneliği kaldıran işlev. */
  onUpdate(doc, cb) { const f = (u, origin) => cb(u, origin); doc.on('update', f); return () => doc.off('update', f); },
  /**
   * Verilen köklerdeki değişiklikler (işlem başına bir çağrı): cb([{coll, key, action: 'add'|'update'|'delete', fields?}], origin)
   * fields: kayıt içinde değişen alan adları (yalnız 'update' için).
   */
  observe(doc, names, cb) {
    const offs = names.map((name) => {
      const coll = doc.getMap(name);
      const f = (events, tr) => {
        const out = [];
        for (const ev of events) {
          if (ev.target === coll) {
            for (const [key, ch] of ev.changes.keys) out.push({ coll: name, key, action: ch.action });
          } else if (ev.path.length === 1) {
            out.push({ coll: name, key: String(ev.path[0]), action: 'update', fields: [...ev.changes.keys.keys()] });
          }
        }
        if (out.length) cb(out, tr.origin);
      };
      coll.observeDeep(f);
      return () => coll.unobserveDeep(f);
    });
    return () => offs.forEach((o) => o());
  },
  destroy: (doc) => doc.destroy(),
});
