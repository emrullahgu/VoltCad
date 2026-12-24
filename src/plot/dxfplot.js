// Ü4.1 (u4-plot): DXF LAYER "Yazdırma" bayrağı (grup 290) — saf mantık, DOM yok. Ayrıntı: docs/features/plot.md
// LibreDWG'nin DXF okuyucusu grup 290 YOKSA da plotFlag = 0 verir; oysa DXF'te 290 yalnız kapalıyken yazılır ve yokluğu
// "yazdırılır" demektir. Bayrağa olduğu gibi güvenilirse DXF'teki bütün katmanlar yazdırılmaz görünür. Burada bayrak
// dosyanın kendisinden (TABLES bölümü) okunur; DWG'de LibreDWG değeri doğrudur (R2000 öncesi: 1).

const DEC = () => new TextDecoder('latin1');
const u8 = (b) => (b instanceof Uint8Array ? b : new Uint8Array(b));
function findBytes(a, word, from = 0) {
  const w = [...word].map((c) => c.charCodeAt(0)), end = a.length - w.length;
  for (let i = from; i <= end; i++) { if (a[i] !== w[0]) continue; let j = 1; while (j < w.length && a[i + j] === w[j]) j++; if (j === w.length) return i; }
  return -1;
}

/**
 * Yazdırılmayan (290 = 0) katmanların tutamaç ve adları. Dönüş {handles: Set, names: Set} ya da null (metin DXF değil /
 * TABLES bölümü yok). Adlar latin1 çözülür; eşleştirmede önce tutamaç kullanılır.
 */
export function dxfNoPlotLayers(buffer) {
  const a = u8(buffer);
  if (/^AutoCAD Binary DXF/.test(DEC().decode(a.subarray(0, 22)))) return null;
  let s = -1;
  for (let p = 0; (p = findBytes(a, 'TABLES', p)) >= 0; p += 6) {
    if (/SECTION\s+2\s+$/.test(DEC().decode(a.subarray(Math.max(0, p - 40), p))) && (a[p + 6] === 10 || a[p + 6] === 13)) { s = p; break; }
  }
  if (s < 0) return null;
  const e = findBytes(a, 'ENDSEC', s);
  const lines = DEC().decode(a.subarray(s, e < 0 ? a.length : e)).split(/\r\n|\n|\r/);
  const handles = new Set(), names = new Set();
  let rec = null;
  const flush = () => { if (rec && rec.plot === 0) { if (rec.h) handles.add(rec.h); if (rec.name != null) names.add(rec.name); } rec = null; };
  for (let i = 1; i + 1 < lines.length; i += 2) {
    const c = +lines[i], v = lines[i + 1];
    if (c === 0) { flush(); if (v.trim() === 'LAYER') rec = { h: '', name: null, plot: 1 }; continue; }
    if (!rec) continue;
    if (c === 5) rec.h = v.trim().toUpperCase(); else if (c === 2) rec.name = v; else if (c === 290) rec.plot = +v ? 1 : 0;
  }
  flush();
  return { handles, names };
}

/** Ayrıştırıcı çıktısındaki (db.layers) plotFlag değerlerini DXF metnine göre düzeltir; db.dxfPlotFlags = true işareti koyar */
export function applyDxfPlotFlags(buffer, db) {
  let r = null;
  try { r = dxfNoPlotLayers(buffer); } catch { /* okunamadı: hepsi yazdırılır */ }
  for (const l of db?.layers || []) l.plotFlag = r && (r.handles.has(String(l.handle ?? '').toUpperCase()) || r.names.has(l.name)) ? 0 : 1;
  if (db) db.dxfPlotFlags = true;
  return db;
}
