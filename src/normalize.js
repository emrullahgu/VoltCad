// libredwg çıktısının normalleştirilmesi (çalışan iş parçacığı ve testler ortak kullanır)
export function normalizeLibredwg(db) {
  const normLw = (e) => {
    if (e && e.type === 'LWPOLYLINE' && typeof e.flag === 'number') e.flag = ((e.flag & 512) || (e.flag & 1) ? 1 : 0) | (e.flag & 256 ? 128 : 0);
    if (e?.attribs) e.attribs.forEach(normLw);
  };
  (db.entities || []).forEach(normLw);
  for (const b of db.tables?.BLOCK_RECORD?.entries || []) (b.entities || []).forEach(normLw);
  return db;
}
