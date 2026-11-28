// libredwg çıktısının normalleştirilmesi (çalışan iş parçacığı ve testler ortak kullanır)
export function normalizeLibredwg(db) {
  const normLw = (e) => {
    if (e && e.type === 'LWPOLYLINE' && typeof e.flag === 'number') e.flag = ((e.flag & 512) || (e.flag & 1) ? 1 : 0) | (e.flag & 256 ? 128 : 0);
    if (e?.attribs) e.attribs.forEach(normLw);
  };
  (db.entities || []).forEach(normLw);
  for (const b of db.tables?.BLOCK_RECORD?.entries || []) (b.entities || []).forEach(normLw);
  // libredwg-web convert(): INSERT'e ait ATTRIB'ler hem INSERT.attribs içinde hem de ayrı (bağımsız) nesne olarak gelir.
  // Ayrı kopya yazıyı iki kez çizdirir, INSERT taşınınca geride kalır ve DXF'e ek TEXT olarak yazılır → sahibi olan
  // INSERT'in attribs listesinde aynı tutamaçla bulunan bağımsız ATTRIB'ler atılır.
  const dropOwnedAttribs = (list) => {
    if (!list?.some((e) => e?.type === 'ATTRIB')) return list;
    const owned = new Set();
    for (const e of list) if (e?.type === 'INSERT') for (const a of e.attribs || []) if (a?.handle != null) owned.add(String(a.handle));
    return owned.size ? list.filter((e) => !(e?.type === 'ATTRIB' && e.handle != null && owned.has(String(e.handle)))) : list;
  };
  if (db.entities) db.entities = dropOwnedAttribs(db.entities);
  for (const b of db.tables?.BLOCK_RECORD?.entries || []) if (b.entities) b.entities = dropOwnedAttribs(b.entities);
  return db;
}
