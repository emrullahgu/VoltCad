// DXF eksiksizlik denetimi (r6 bozuk-dosya). DXF'te sağlama toplamı yoktur; tek karakteri bozulmuş bir tutamaç, alt sınıf adı ya da
// kayıt adı LibreDWG'nin o nesneyi, bazen de ardındaki bütün bölümü SESSİZCE atlamasına yol açar. Burada dosyadaki nesne, katman ve
// blok kayıtları sayılır, okuyucunun kurduğu nesnelerle karşılaştırılır. Yalnız AutoCAD'in kendi nesneleri sayılır: eklenti nesneleri
// (CLASSES'ta bildirilen ya da tanınmayan adlar) ayrı yoldan korunur ve bildirilir (src/dxfpass.js, src/proxy).
// Belge: docs/features/bozuk-dosya.md · Sınamalar: tests/dxf-repair.test.js

/** DXF adı → LibreDWG tür adı deseni aynı olanlar; ölçü ve çoklu çizgi türleri LibreDWG'de alt türlere ayrılır */
const CORE = new Set(['LINE', 'CIRCLE', 'ARC', 'POINT', 'TEXT', 'MTEXT', 'LWPOLYLINE', 'POLYLINE', 'SPLINE', 'ELLIPSE', 'HATCH', 'SOLID', 'TRACE', '3DFACE', 'RAY', 'XLINE', 'INSERT', 'DIMENSION',
  'LEADER', 'ATTDEF', 'MLINE', 'TOLERANCE', '3DSOLID', 'REGION', 'BODY', 'SHAPE', 'IMAGE', 'WIPEOUT']);
/** Dönüştürücünün bire bir aynı adla verdiği türler: sahibi (bloğu) kaybolan nesne okunur ama hiçbir blokta görünmez */
const PLAIN = new Set(['LINE', 'CIRCLE', 'ARC', 'POINT', 'TEXT', 'MTEXT', 'LWPOLYLINE', 'SPLINE', 'ELLIPSE', 'HATCH', 'SOLID', 'INSERT']);
/** Dönüştürülmüş çizimde bir bloğa bağlı PLAIN nesne sayısı (model ve kâğıt uzayı da bloktur) */
export function placedPlain(db) {
  let n = 0;
  for (const b of db?.tables?.BLOCK_RECORD?.entries || []) for (const e of b.entities || []) if (PLAIN.has(e?.type)) n++;
  return n;
}
/** Okuyucu tür adı → DXF adı (sayılmıyorsa '') */
export function coreType(t) {
  if (/^DIMENSION_/.test(t)) return 'DIMENSION';
  if (/^POLYLINE_/.test(t)) return 'POLYLINE';
  if (t === 'MINSERT') return 'INSERT';
  if (t === '_3DFACE' || t === '_3DSOLID') return t.slice(1);
  return CORE.has(t) ? t : '';
}

/** Metin DXF'teki kayıtlar: {ents: nesne sayısı (ENTITIES + BLOCKS), plain: bunların PLAIN olanları, layers: katman adı sayısı, blocks: blok sayısı} */
export function dxfRecords(b) {
  let ents = 0, plain = 0, blocks = 0, sec = '', prev = false, want = false, layer = false, at = 0;
  const layers = new Set(), n = b.length;
  const str = (s, e) => { while (s < e && b[s] <= 32) s++; while (e > s && b[e - 1] <= 32) e--; let r = ''; if (e - s < 256) for (; s < e; s++) r += String.fromCharCode(b[s]); return r; };
  const line = () => { const s = at; let e = b.indexOf(10, at); if (e < 0) e = n; at = e + 1; return [s, e]; };
  while (at < n) {
    const [cs, ce] = line(); if (at >= n) break;
    let c0 = cs; while (c0 < ce && b[c0] <= 32) c0++;
    let c1 = ce; while (c1 > c0 && b[c1 - 1] <= 32) c1--;
    const [vs, ve] = line();
    if (c1 - c0 !== 1) continue; // yalnız 0 ve 2 kodları gerekir
    if (b[c0] === 48) {
      const v = str(vs, ve); prev = v === 'SECTION'; layer = sec === 'TABLES' && v === 'LAYER';
      if (v === 'ENDSEC') sec = ''; else if (v === 'EOF') break;
      else if (sec === 'BLOCKS' && v === 'BLOCK') blocks++;
      else if ((sec === 'ENTITIES' || sec === 'BLOCKS') && CORE.has(v)) { ents++; if (PLAIN.has(v)) plain++; }
    } else if (b[c0] === 50) {
      if (prev) { sec = str(vs, ve); prev = false; } else if (layer) { layers.add(str(vs, ve).toUpperCase()); layer = false; }
    }
  }
  return { ents, plain, layers: layers.size, blocks };
}

/** Okuyucunun kurduğu nesneler (dwg_free'den önce) */
export function readRecords(lib, ptr, types) {
  const inv = readRecords.inv ??= (() => { const m = new Map(); for (const k of Object.keys(types)) if (typeof types[k] === 'number' && !m.has(types[k])) m.set(types[k], k.replace('DWG_TYPE_', '')); return m; })();
  let ents = 0, layers = 0, blocks = 0; const N = lib.dwg_get_num_objects(ptr);
  for (let i = 0; i < N; i++) {
    const t = inv.get(lib.dwg_object_get_fixedtype(lib.dwg_get_object(ptr, i)) & 0xFFFF);
    if (!t) continue;
    if (t === 'LAYER') layers++; else if (t === 'BLOCK') blocks++; else if (coreType(t)) ents++;
  }
  return { ents, layers, blocks };
}

/** Dosyada olup okunmayan kayıt sayısı; 0: eksiksiz */
export const missingRecords = (inFile, read) => Math.max(0, inFile.ents - read.ents) + Math.max(0, inFile.layers - read.layers) + Math.max(0, inFile.blocks - read.blocks);
