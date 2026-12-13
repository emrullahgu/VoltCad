// IFC4 dışa aktarma (Dalga 3D, ifcout): belirlenimci IFC GlobalId. Saf mantık (DOM yok). Belge: docs/features/ifcout.md §3
//
// GlobalId (ISO 16739-1:2018, IfcUtilityResource şemasındaki IfcGloballyUniqueId tip tanımı) 128 bitlik bir GUID'in 22 karakterlik base64
// gösterimidir. Alfabe "0-9 A-Z a-z _ $"; ilk hane yalnız 2 bit taşır (0–3), kalan 21 hane 6'şar bit (2 + 21·6 = 128).
// Sıkıştırma kuralı (buildingSMART'ın yayımladığı yöntemle aynı bit düzeni, kod yeniden yazıldı): GUID'in kanonik 16 baytı
// b0 … b15 olmak üzere b0 → 2 hane, ardından (b1 b2 b3), (b4 b5 b6) … (b13 b14 b15) üçlüleri → 4'er hane.
//
// Belirlenimcilik: GUID = UUID sürüm 5 (RFC 9562 §5.5; SHA-1, ad tabanlı) — ad alanı VoltCAD'e özgü sabit bir UUID, ad
// "<tohum>|<nesne UID'si>|<rol>". Aynı çizim (aynı UID'ler) her dışa aktarmada aynı GlobalId'leri verir; nesne silinip
// yeniden çizilirse (yeni UID) GlobalId de değişir. SHA-1 burada güvenlik için değil, standart ve sınanabilir bir karma
// olarak kullanılır (ad tabanlı UUID'ler gizlilik sağlamaz; aynı ad herkes için aynı UUID'yi verir).

const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
const IDX = new Map([...B64].map((c, i) => [c, i]));

/** VoltCAD IFC ad alanı (sabit, rastgele üretilmiş bir UUID; değiştirilirse tüm GlobalId'ler değişir) */
export const VOLTCAD_NS = '8f3c2a6e-1d4b-4e7a-9c55-0b6f2d91a7e3';

const utf8 = (s) => new TextEncoder().encode(String(s));

/** SHA-1 (FIPS 180-4 §6.1) — 20 baytlık özet */
export function sha1(input) {
  const bytes = typeof input === 'string' ? utf8(input) : input instanceof Uint8Array ? input : new Uint8Array(input);
  const ml = bytes.length;
  const total = (((ml + 9) + 63) >> 6) << 6;
  const buf = new Uint8Array(total);
  buf.set(bytes);
  buf[ml] = 0x80;
  const dv = new DataView(buf.buffer);
  const bits = ml * 8;
  dv.setUint32(total - 4, bits >>> 0);
  dv.setUint32(total - 8, Math.floor(bits / 0x100000000));
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 80; i++) { const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = (x << 1) | (x >>> 31); }
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let i = 0; i < 80; i++) {
      let f, k;
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999; } else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; } else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; } else { f = b ^ c ^ d; k = 0xca62c1d6; }
      const t = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) >>> 0;
      e = d; d = c; c = ((b << 30) | (b >>> 2)) >>> 0; b = a; a = t;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
  }
  const out = new Uint8Array(20);
  const ov = new DataView(out.buffer);
  [h0, h1, h2, h3, h4].forEach((h, i) => ov.setUint32(i * 4, h));
  return out;
}

/** UUID dizgisi ("xxxxxxxx-xxxx-…") → 16 bayt */
export function uuidBytes(u) {
  const hex = String(u).replace(/[^0-9a-fA-F]/g, '');
  if (hex.length !== 32) throw new Error(`Geçersiz UUID: ${u}`);
  const b = new Uint8Array(16);
  for (let i = 0; i < 16; i++) b[i] = parseInt(hex.substr(i * 2, 2), 16);
  return b;
}
const hexOf = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
/** 16 bayt → kanonik UUID dizgisi */
export function uuidString(b) {
  const h = hexOf(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Ad tabanlı UUID sürüm 5 (RFC 9562 §5.5): 16 bayt */
export function uuidV5Bytes(name, ns = VOLTCAD_NS) {
  const nb = uuidBytes(ns), mb = utf8(name);
  const all = new Uint8Array(16 + mb.length);
  all.set(nb); all.set(mb, 16);
  const h = sha1(all).slice(0, 16);
  h[6] = (h[6] & 0x0f) | 0x50; // sürüm 5
  h[8] = (h[8] & 0x3f) | 0x80; // RFC 4122 / 9562 varyantı
  return h;
}
export const uuidV5 = (name, ns = VOLTCAD_NS) => uuidString(uuidV5Bytes(name, ns));

/** 16 bayt → 22 karakterlik IFC GlobalId */
export function compressGuid(b) {
  if (!(b instanceof Uint8Array) || b.length !== 16) b = uuidBytes(b);
  let s = B64[b[0] >> 6] + B64[b[0] & 63];
  for (let i = 1; i < 16; i += 3) {
    const n = (b[i] << 16) | (b[i + 1] << 8) | b[i + 2];
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  return s;
}

/** 22 karakterlik IFC GlobalId → 16 bayt (geçersizse null) */
export function expandGuid(g) {
  if (!validIfcGuid(g)) return null;
  const v = [...g].map((c) => IDX.get(c));
  const b = new Uint8Array(16);
  b[0] = (v[0] << 6) | v[1];
  for (let i = 0, k = 2; i < 5; i++, k += 4) {
    const n = (v[k] << 18) | (v[k + 1] << 12) | (v[k + 2] << 6) | v[k + 3];
    b[1 + i * 3] = (n >> 16) & 255; b[2 + i * 3] = (n >> 8) & 255; b[3 + i * 3] = n & 255;
  }
  return b;
}

/** Biçimce geçerli IFC GlobalId mi (22 karakter, alfabe, ilk hane 0–3) */
export const validIfcGuid = (g) => typeof g === 'string' && /^[0-3][0-9A-Za-z_$]{21}$/.test(g);

/**
 * Belirlenimci GlobalId: UUIDv5(ad alanı, "tohum|anahtar|rol") → 22 karakter.
 * @param {string} key nesne UID'si (ya da türetilmiş anahtar)
 * @param {string} [role] aynı nesneden türeyen ikinci kayıtlar için (ör. 'pset:Pset_LightFixtureTypeCommon', 'rel:type')
 * @param {string} [seed] belge tohumu (belge UID'si); farklı projelerde aynı UID'nin çakışmasını önler
 */
export function ifcGuid(key, role = '', seed = '') {
  return compressGuid(uuidV5Bytes(`${seed}|${key}|${role}`));
}
