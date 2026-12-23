// DWG R2013+ veri deposu bölümü (AcDb:AcDsPrototype_1b): varlık tutamacı → ikili veri (Ü2.10b) — saf mantık, yalnız okuma.
// 3DSOLID / REGION / BODY / SURFACE'in SAB verisi varlık kaydında değil burada durabilir. Düzen: ODA Open Design Specification §24
// (dosya başlığı, segidx, datidx, _data_, blob01 parçaları); samples/example_2018.dwg'nin bölümüyle doğrulandı (orada yalnız küçük resim var).
// Yazım yoktur: DWG yerinde kayıt bölümü bayt bayt taşır (src/dwg/inplace). Bütün konum ve sayılar bölüm uzunluğuyla sınanır.
import { parseR2004 } from './inplace/r2004file.js';
import { isSab } from '../acis/sat.js';

const HEAD = 0x30, MAX_ENTRIES = 200000, BLOB = 0xbb106bb1;

/**
 * @param {Uint8Array} b bölümün açılmış baytları
 * @param {(bytes: Uint8Array) => boolean} [want] yalnız kabul edilen veriler döner
 * @returns {Map<string, Uint8Array>} tutamaç (onaltılık) → veri
 */
export function parseAcds(b, want = null) {
  const out = new Map();
  if (!(b instanceof Uint8Array) || b.length < 0x80 || String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'jard') return out;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), L = b.length;
  const u32 = (o) => (o >= 0 && o + 4 <= L ? dv.getUint32(o, true) : 0);
  const u64 = (o) => u32(o) + u32(o + 4) * 2 ** 32;
  /** parça: {at, end, idx, obj} | null */
  const seg = (at, name) => {
    if (!(at >= 0x80) || at + HEAD > L || b[at] !== 0xac || b[at + 1] !== 0xd5) return null;
    if (name && String.fromCharCode(...b.subarray(at + 2, at + 8)) !== name) return null;
    const size = u32(at + 0x10);
    return size < HEAD ? null : { at, end: Math.min(L, at + size), obj: u32(at + 0x24) * 16 };
  };
  const si = seg(u32(0x18), 'segidx'), n = Math.min(u32(0x20), MAX_ENTRIES);
  if (!si) return out;
  const offs = [];
  for (let k = 0; k < n && si.at + HEAD + k * 12 + 12 <= si.end; k++) offs.push(u64(si.at + HEAD + k * 12));
  const di = seg(offs[u32(0x28)], 'datidx');
  if (!di) return out;
  const nd = Math.min(u32(di.at + HEAD), MAX_ENTRIES);
  let blobs = 0, budget = L * 2; // aynı blob'u gösteren çok sayıda kayıt belleği şişirmesin
  for (let k = 0; k < nd; k++) {
    const p = di.at + HEAD + 8 + k * 12;
    if (p + 12 > di.end) break;
    const ds = seg(offs[u32(p)], '_data_');
    if (!ds || u32(p) === 0) continue;
    const r = ds.at + HEAD + u32(p + 4);
    if (r + 20 > ds.end) continue;
    const h = u64(r + 8), at = ds.at + ds.obj + u32(r + 16);
    if (!h || at + 4 > ds.end) continue;
    const size = u32(at);
    let data = null;
    if (size === BLOB) data = blob(at + 4);
    else if (size > 0 && at + 4 + size <= ds.end) data = b.subarray(at + 4, at + 4 + size);
    if (!data || (want && !want(data))) continue;
    budget -= data.length;
    if (budget < 0) break;
    out.set(h.toString(16).toUpperCase(), data);
  }
  return out;

  function blob(q) {
    const total = u64(q), pages = u32(q + 8);
    if (!(total > 0) || total > L || pages < 1 || pages > MAX_ENTRIES || q + 32 + pages * 8 > L) return null;
    if ((blobs += total + pages * 8) > L * 2) return null; // tamamlanamayan blob'lar da ayırma / gezinme bütçesinden düşer
    const res = new Uint8Array(total);
    let got = 0;
    for (let i = 0; i < pages; i++) {
      const s = seg(offs[u32(q + 32 + i * 8)], 'blob01');
      if (!s) return null;
      const o = s.at + HEAD, start = u64(o + 8), len = u64(o + 24);
      if (u64(o) !== total || start + len > total || o + 32 + len > s.end) return null;
      res.set(b.subarray(o + 32, o + 32 + len), start);
      got += len;
    }
    return got === total ? res : null;
  }
}

/** DWG baytları → tutamaç → SAB (yalnız AC1027 / AC1032; bölüm yoksa ya da okunamazsa boş) */
export function readAcdsSab(buffer) {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const v = String.fromCharCode(...u8.subarray(0, 6));
  if (v !== 'AC1027' && v !== 'AC1032') return new Map();
  try { const s = parseR2004(u8).section('AcDb:AcDsPrototype_1b'); return s?.data ? parseAcds(s.data, isSab) : new Map(); } catch { return new Map(); }
}
