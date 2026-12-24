import { decodeU } from './dxf/sourcedoc.js';

// libredwg çıktısının normalleştirilmesi (çalışan iş parçacığı ve testler ortak kullanır)
// LWPOLYLINE bayrağı (DWG biti → DXF 70): 512 kapalı → 1, 256 çizgi tipi üretimi → 128. Ham bit 1 'kapalı' DEĞİL, 'ekstrüzyonu var' demektir.
// Model alanı nesneleri hem db.entities hem blok kaydında aynı nesnedir: ikinci dönüşüm bayrağı bozmasın diye her nesne bir kez işlenir.
const mapped = new WeakSet();
export function normalizeLibredwg(db) {
  // LWPOLYLINE ham bayrağı: 512 kapalı, 256 çizgi tipi üretimi; bit 1 kapalılık değil "ekstrüzyon var"dır (açık −Z polyline kapanıyordu)
  const normLw = (e) => {
    if (e && e.type === 'LWPOLYLINE' && typeof e.flag === 'number' && !mapped.has(e)) { mapped.add(e); e.flag = (e.flag & 512 ? 1 : 0) | (e.flag & 256 ? 128 : 0); }
    if (e?.type === 'ATTDEF' && typeof e.text?.text === 'string') e.text.text = decodeU(e.text.text); // dönüştürücü yalnız bu alanda \U+XXXX'i çözmez
    // gerçek renk (420): libredwg yanında en yakın ACI'yi de verir; indeks geçerli sayılırsa nesne yaklaşık renkte görünür ve gerçek rengi kaybolur
    if (e && e.color >= 0 && e.color <= 0xffffff && Number.isInteger(e.colorIndex) && e.colorIndex <= 256) e.colorIndex = 257;
    if (e?.attribs) e.attribs.forEach(normLw);
  };
  (db.entities || []).forEach(normLw);
  for (const b of db.tables?.BLOCK_RECORD?.entries || []) (b.entities || []).forEach(normLw);
  // libredwg-web (DWG ve DXF) INSERT'e bağlı ATTRIB'leri hem INSERT.attribs içinde hem de üst düzey varlık olarak veriyor
  // (aynı tutamaç). Ayrı kopya yazıyı iki kez çizdirir, INSERT taşınınca geride kalır ve her DXF gidiş-dönüşünde
  // ek TEXT olarak çoğalır → sahibi olan INSERT'in attribs listesinde aynı tutamaçla bulunan bağımsız ATTRIB'ler atılır.
  const owned = new Set();
  const scan = (list) => { for (const e of list || []) if (e?.type === 'INSERT') for (const a of e.attribs || []) if (a?.handle != null) owned.add(String(a.handle)); };
  const drop = (list) => (owned.size && Array.isArray(list) ? list.filter((e) => !(e?.type === 'ATTRIB' && e.handle != null && owned.has(String(e.handle)))) : list);
  scan(db.entities);
  for (const b of db.tables?.BLOCK_RECORD?.entries || []) scan(b.entities);
  if (owned.size) {
    db.entities = drop(db.entities);
    for (const b of db.tables?.BLOCK_RECORD?.entries || []) if (b.entities) b.entities = drop(b.entities);
  }
  return db;
}
