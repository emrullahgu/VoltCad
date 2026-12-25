import { decodeU } from './dxf/sourcedoc.js';

// libredwg çıktısının normalleştirilmesi (çalışan iş parçacığı ve testler ortak kullanır)
// LWPOLYLINE bayrağı (DWG biti → DXF 70): 512 kapalı → 1, 256 çizgi tipi üretimi → 128. Ham bit 1 'kapalı' DEĞİL, 'ekstrüzyonu var' demektir.
// Model alanı nesneleri hem db.entities hem blok kaydında aynı nesnedir: ikinci dönüşüm bayrağı bozmasın diye her nesne bir kez işlenir.
const mapped = new WeakSet();

/**
 * Kenar tipli tarama sınırı (DXF 92 = 1; 72 = 2 yay, 3 elips, 4 spline) → çizim motorunun gösterimi. libredwg ham değerleri verir:
 *   isCCW 0/1 (sayı) → true/false: saat yönündeki yaylar ters yönde okunuyordu
 *   elipsin 40 grubu küçük/büyük eksen ORANIDIR → küçük yarı eksen uzunluğu
 *   elipsin 50/51'i açı olarak yazılmışsa (komşu kenarların uçlarına oturan yorum seçilir) → eksen parametresi
 *   rasyonel spline ağırlığı `w` → `weight`
 * Sayı olan isCCW ham kaydın imidir: ikinci çağrıda (eski .vcad dahil) aynı kenara yeniden uygulanmaz.
 */
export function normalizeHatchEdges(e) {
  for (const bp of e?.boundaryPaths || []) {
    if (!bp?.edges?.length) continue;
    const raw3 = [];
    for (const ed of bp.edges) {
      if (ed.type === 4) {
        const c = ed.controlPoints || [];
        if (ed.isRational && c.length && c.every((p) => p.w > 0)) for (const p of c) p.weight = p.w;
      }
      if ((ed.type !== 2 && ed.type !== 3) || typeof ed.isCCW !== 'number') continue;
      ed.isCCW = ed.isCCW !== 0;
      if (ed.type === 3 && ed.end) { ed.lengthOfMinorAxis *= Math.hypot(ed.end.x, ed.end.y); raw3.push(ed); }
    }
    const part = raw3.filter((ed) => Math.abs(Math.abs(ed.endAngle - ed.startAngle) - 2 * Math.PI) > 1e-6);
    if (!part.length) continue;
    const ends = [];
    for (const ed of bp.edges) {
      if (ed.type === 1) ends.push(ed.start, ed.end);
      else if (ed.type === 2) for (const a of [ed.startAngle, ed.endAngle]) { const t = ed.isCCW === false ? -a : a; ends.push({ x: ed.center.x + ed.radius * Math.cos(t), y: ed.center.y + ed.radius * Math.sin(t) }); }
      else if (ed.type === 4 && ed.controlPoints?.length) ends.push(ed.controlPoints[0], ed.controlPoints[ed.controlPoints.length - 1]);
    }
    if (!ends.length) continue;
    for (const ed of part) {
      const L = Math.hypot(ed.end.x, ed.end.y), r = ed.lengthOfMinorAxis / L;
      if (!(r > 0)) continue;
      const par = (a) => { const t = Math.atan2(Math.sin(a) / r, Math.cos(a)); return t + 2 * Math.PI * Math.round((a - t) / (2 * Math.PI)); };
      const gap = (a) => { const t = ed.isCCW ? a : -a, x = ed.center.x + ed.end.x * Math.cos(t) - ed.end.y * r * Math.sin(t), y = ed.center.y + ed.end.y * Math.cos(t) + ed.end.x * r * Math.sin(t); return ends.reduce((m, p) => Math.min(m, Math.hypot(p.x - x, p.y - y)), Infinity); };
      const a = [ed.startAngle, ed.endAngle], b = a.map(par), ga = gap(a[0]) + gap(a[1]), gb = gap(b[0]) + gap(b[1]);
      if (ga > 1e-6 * L && gb < ga * 0.1) [ed.startAngle, ed.endAngle] = b;
    }
  }
}

export function normalizeLibredwg(db) {
  // LWPOLYLINE ham bayrağı: 512 kapalı, 256 çizgi tipi üretimi; bit 1 kapalılık değil "ekstrüzyon var"dır (açık −Z polyline kapanıyordu)
  const normLw = (e) => {
    if (e && e.type === 'LWPOLYLINE' && typeof e.flag === 'number' && !mapped.has(e)) { mapped.add(e); e.flag = (e.flag & 512 ? 1 : 0) | (e.flag & 256 ? 128 : 0); }
    if (e?.type === 'ATTDEF' && typeof e.text?.text === 'string') e.text.text = decodeU(e.text.text); // dönüştürücü yalnız bu alanda \U+XXXX'i çözmez
    // gerçek renk (420): libredwg yanında en yakın ACI'yi de verir; indeks geçerli sayılırsa nesne yaklaşık renkte görünür ve gerçek rengi kaybolur
    if (e && e.color >= 0 && e.color <= 0xffffff && Number.isInteger(e.colorIndex) && e.colorIndex <= 256) e.colorIndex = 257;
    if (e?.type === 'HATCH') normalizeHatchEdges(e);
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
