// Dış referans dosyasında LibreDWG'nin vermediği nesneler (REGION, ağ POLYLINE, yay uzunluğu ölçüsü, özel sınıflar): dosya normal açılınca yükleme
// kancaları (dxfpass.js applyPassthrough) bunları ham kayıttan kurar. Referans içeriği db'den kurulduğundan aynı adımlar geçici bir belgede çalışır,
// kurulan nesneler dosyadaki yerleriyle db'ye eklenir. DOM yok. Testler: tests/d6-yay-olcusu-xref.test.js
import { CadDocument } from './document.js';
import { contentLoadSteps, loadQuiet } from './quietload.js';
import { normHandle } from './dxfident.js';

const listsOf = (db) => [db.entities, ...(db.blocks || []).map((b) => b?.entities)].filter(Array.isArray);
const known = (db) => { const s = new Set(); for (const l of listsOf(db)) for (const e of l) if (e?.handle != null) s.add(normHandle(e.handle)); return s; };

/** db'de olmayıp ham kaydı bulunan nesne var mı (yoksa geçici belge kurulmaz) */
export function hasRawOnly(db) {
  const ents = [db?.pass?.ents, db?.nat?.ents].filter(Boolean);
  if (!ents.length) return false;
  const have = known(db);
  return ents.some((m) => Object.entries(m).some(([h, x]) => x && (x.raw || x.rec || x.sat || x.sab) && !have.has(normHandle(h))));
}

/** out listesine, geçici belgedeki sırayla, db'de bulunmayan nesneleri ekler */
function mergeInto(list, full, have) {
  const after = new Map(), head = []; // önceki nesnenin tutamacı → ardından gelenler
  let prev = null, n = 0;
  for (const e of full) {
    const h = e?.handle != null ? normHandle(e.handle) : null;
    if (!h || have.has(h)) { if (h) prev = h; continue; }
    const c = structuredClone(e);
    delete c.uid;
    if (prev == null) head.push(c); else after.set(prev, [...(after.get(prev) || []), c]);
    n++;
  }
  if (!n) return null;
  const out = [...head];
  for (const e of list) { out.push(e); const h = e?.handle != null ? normHandle(e.handle) : null, a = h && after.get(h); if (a) { out.push(...a); after.delete(h); } }
  for (const a of after.values()) out.push(...a);
  return out;
}

/** @returns {Promise<object>} db ya da eksik nesneleri eklenmiş kopyası (verilen db değişmez) */
export async function completeXrefDb(db, name) {
  if (!hasRawOnly(db)) return db;
  const have = known(db), d = new CadDocument();
  loadQuiet(d, structuredClone(db), name, await contentLoadSteps());
  const model = mergeInto(db.entities || [], d.order.map((id) => d.items.get(id)?.e), have);
  const blocks = (db.blocks || []).map((b) => {
    if (/^\*(model|paper)_space/i.test(b?.name)) return b;
    const m = mergeInto(b?.entities || [], d.blocks.get(b?.name)?.entities || [], have);
    return m ? { ...b, entities: m } : b;
  });
  return { ...db, ...(model ? { entities: model } : {}), blocks };
}
