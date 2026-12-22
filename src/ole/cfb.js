// Ü2.2 OLE önizleme — Compound File Binary (CFB / OLE2 yapılandırılmış depolama) okuyucu. Saf mantık, DOM yok.
// Biçim: [MS-CFB] (başlık 512 bayt; sektör 512 ya da 4096; DIFAT → FAT; dizin zinciri; 4096 bayttan küçük akışlar mini akışta).
// Bozuk/kötü niyetli dosyaya karşı: zincir döngüsü (ziyaret kümesi), sektör sınırı, akış boyutu ve dizin girdisi üst sınırı.
// Hata durumunda CfbError atılır; çağıran (src/ole/preview.js) yakalar ve yer tutucuya döner. Girdi baytları değiştirilmez.

export const CFB_SIG = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const FREESECT = 0xffffffff, ENDOFCHAIN = 0xfffffffe, MAXREGSECT = 0xfffffffa;

export class CfbError extends Error {}
const fail = (msg) => { throw new CfbError(msg); };

/** u8 içinde off konumunda CFB imzası var mı */
export function hasCfbSig(u8, off = 0) {
  if (!u8 || off < 0 || off + 8 > u8.length) return false;
  for (let i = 0; i < 8; i++) if (u8[off + i] !== CFB_SIG[i]) return false;
  return true;
}
/** İlk CFB imzasının konumu (limit bayta kadar aranır; yoksa -1) */
export function findCfb(u8, limit = u8?.length ?? 0) {
  if (!u8) return -1;
  const end = Math.min(u8.length - 8, limit);
  for (let i = 0; i <= end; i++) if (u8[i] === 0xd0 && hasCfbSig(u8, i)) return i;
  return -1;
}

/**
 * CFB dosyasını okur.
 * @param {Uint8Array} u8 dosya baytları (CFB imzasıyla başlamalı)
 * @param {object} [o]
 * @param {number} [o.maxStream] tek akış için üst sınır (bayt, varsayılan 32 MB)
 * @param {number} [o.maxEntries] dizin girdisi üst sınırı (varsayılan 8192)
 * @returns {{ entries: object[], root: object, children: (e:object)=>object[], read: (e:object)=>Uint8Array, find: (name:string, parent?:object)=>object|null }}
 */
export function readCfb(u8, { maxStream = 32 << 20, maxEntries = 8192 } = {}) {
  if (!(u8 instanceof Uint8Array) || u8.length < 512 || !hasCfbSig(u8, 0)) fail('CFB imzası yok');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const u32 = (o) => dv.getUint32(o, true);
  const major = dv.getUint16(26, true);
  const shift = dv.getUint16(30, true), miniShift = dv.getUint16(32, true);
  if (dv.getUint16(28, true) !== 0xfffe) fail('bayt sırası işareti geçersiz');
  if (!((major === 3 && shift === 9) || (major === 4 && shift === 12))) fail('desteklenmeyen sürüm/sektör boyu');
  if (miniShift !== 6) fail('mini sektör boyu geçersiz');
  const SS = 1 << shift, MS = 1 << miniShift;
  const nSect = Math.max(0, Math.ceil((u8.length - SS) / SS)); // son sektör kısa olabilir (eksik kısmı sıfır sayılır)
  const sectOff = (s) => (s + 1) * SS;
  const validSect = (s) => s <= MAXREGSECT && s < nSect;
  const cutoff = u32(56) || 4096;

  // ---- DIFAT → FAT sektör listesi
  const nFat = u32(44);
  if (nFat > nSect) fail('FAT sektör sayısı dosyadan büyük');
  const fatSects = [];
  for (let i = 0; i < 109 && fatSects.length < nFat; i++) { const s = u32(76 + i * 4); if (s === FREESECT) break; fatSects.push(s); }
  let dif = u32(68), nDif = u32(72);
  const seenDif = new Set();
  while (fatSects.length < nFat && dif !== ENDOFCHAIN && dif !== FREESECT && nDif-- > 0) {
    if (!validSect(dif) || seenDif.has(dif)) fail('DIFAT zinciri bozuk');
    seenDif.add(dif);
    const o = sectOff(dif), per = SS / 4 - 1;
    for (let i = 0; i < per && fatSects.length < nFat; i++) { const s = u32(o + i * 4); if (s === FREESECT) break; fatSects.push(s); }
    dif = u32(o + per * 4);
  }
  const perFat = SS / 4;
  const fat = new Uint32Array(fatSects.length * perFat);
  fatSects.forEach((s, k) => {
    if (!validSect(s)) fail('FAT sektörü dosya dışında');
    const o = sectOff(s);
    for (let i = 0; i < perFat; i++) fat[k * perFat + i] = o + i * 4 + 4 <= u8.length ? u32(o + i * 4) : FREESECT;
  });

  /** Sektör zinciri (döngü ve sınır denetimli); maxLen sektörden uzun zincir kesilir */
  const chain = (start, table, limitCount, okSect) => {
    const out = [];
    const seen = new Set();
    let s = start;
    while (s !== ENDOFCHAIN && s !== FREESECT && out.length < limitCount) {
      if (!okSect(s) || seen.has(s)) fail('sektör zinciri bozuk');
      seen.add(s); out.push(s);
      s = s < table.length ? table[s] : ENDOFCHAIN;
    }
    return out;
  };
  const copySects = (sects, size, sectorSize, offOf) => {
    const out = new Uint8Array(Math.min(size, sects.length * sectorSize));
    let p = 0;
    for (const s of sects) {
      if (p >= out.length) break;
      const o = offOf(s), n = Math.min(sectorSize, out.length - p, Math.max(0, u8.length - o));
      if (n > 0) out.set(u8.subarray(o, o + n), p);
      p += sectorSize;
    }
    return out;
  };

  // ---- dizin
  const dirSects = chain(u32(48), fat, Math.ceil((maxEntries * 128) / SS) + 1, validSect);
  if (!dirSects.length) fail('dizin yok');
  const dirBytes = copySects(dirSects, dirSects.length * SS, SS, sectOff);
  const ddv = new DataView(dirBytes.buffer);
  const entries = [];
  const nEnt = Math.min(maxEntries, dirBytes.length / 128);
  for (let i = 0; i < nEnt; i++) {
    const o = i * 128;
    const type = dirBytes[o + 66];
    const nameLen = ddv.getUint16(o + 64, true);
    let name = '';
    if (nameLen >= 2 && nameLen <= 64) for (let k = 0; k < nameLen / 2 - 1; k++) name += String.fromCharCode(ddv.getUint16(o + k * 2, true));
    const lo = ddv.getUint32(o + 120, true), hi = ddv.getUint32(o + 124, true);
    const size = major === 3 ? lo : hi ? Infinity : lo; // v3: üst 32 bit anlamsız olabilir
    entries.push({ id: i, name, type, left: ddv.getUint32(o + 68, true), right: ddv.getUint32(o + 72, true), child: ddv.getUint32(o + 76, true),
      start: ddv.getUint32(o + 116, true), size });
  }
  const root = entries[0];
  if (!root || root.type !== 5) fail('kök girdi yok');

  // ---- mini akış (kökün akışı) ve mini FAT
  let miniFat = null, miniStream = null;
  const loadMini = () => {
    if (miniStream) return;
    const nMini = u32(64);
    const mfs = chain(u32(60), fat, Math.min(nMini || 0, nSect) + 1, validSect);
    const mfb = copySects(mfs, mfs.length * SS, SS, sectOff);
    miniFat = new Uint32Array(mfb.buffer, 0, mfb.length >> 2);
    if (!(root.size <= maxStream * 4)) fail('mini akış çok büyük');
    const rs = chain(root.start, fat, Math.ceil(root.size / SS) + 1, validSect);
    miniStream = copySects(rs, root.size, SS, sectOff);
  };

  const read = (e) => {
    if (!e || e.type !== 2) fail('akış değil');
    if (!(e.size <= maxStream)) fail('akış çok büyük');
    if (e.size === 0) return new Uint8Array(0);
    if (e.size < cutoff) {
      loadMini();
      const nMs = Math.floor(miniStream.length / MS);
      const ms = chain(e.start, miniFat, Math.ceil(e.size / MS) + 1, (s) => s <= MAXREGSECT && s < nMs);
      const out = new Uint8Array(Math.min(e.size, ms.length * MS));
      let p = 0;
      for (const s of ms) { if (p >= out.length) break; const n = Math.min(MS, out.length - p); out.set(miniStream.subarray(s * MS, s * MS + n), p); p += MS; }
      return out;
    }
    const ss = chain(e.start, fat, Math.ceil(e.size / SS) + 1, validSect);
    return copySects(ss, e.size, SS, sectOff);
  };

  /** Depolamanın doğrudan çocukları (kırmızı-siyah ağaç gezilir; döngü korumalı) */
  const children = (st) => {
    const out = [];
    if (!st || (st.type !== 1 && st.type !== 5)) return out;
    const seen = new Set();
    const stack = [st.child];
    while (stack.length) {
      const id = stack.pop();
      if (id === FREESECT || id >= entries.length || seen.has(id)) continue;
      seen.add(id);
      const e = entries[id];
      out.push(e);
      stack.push(e.left, e.right);
    }
    return out.sort((a, b) => a.id - b.id);
  };
  const find = (name, parent = root) => children(parent).find((e) => e.name === name) || null;
  return { entries, root, children, read, find };
}
