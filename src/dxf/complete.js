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
const SPACE = /^[*$](MODEL|PAPER)_SPACE/i;
/** Dönüştürülmüş çizimdeki blok tanımı sayısı (model / kâğıt uzayı dışında): tanımı kaybolan bloğun nesneleri çizime dağılır */
export const definedBlocks = (db) => (db?.tables?.BLOCK_RECORD?.entries || []).filter((b) => !SPACE.test(b.name || '')).length;
/** Okuyucu tür adı → DXF adı (sayılmıyorsa '') */
export function coreType(t) {
  if (/^DIMENSION_/.test(t)) return 'DIMENSION';
  if (/^POLYLINE_/.test(t)) return 'POLYLINE';
  if (t === 'MINSERT') return 'INSERT';
  if (t === '_3DFACE' || t === '_3DSOLID') return t.slice(1);
  return CORE.has(t) ? t : '';
}

/** Sayılan öteki tanımlar: yazı, ölçü ve çizgi tipi stilleri (ada göre) */
const STYLES = ['STYLE', 'DIMSTYLE', 'LTYPE'];
/** Metin DXF'teki kayıtlar: {ents: nesne sayısı (ENTITIES + BLOCKS), plain: bunların PLAIN olanları, layers: katman adı sayısı, blocks: blok sayısı, defs: uzay blokları dışındaki farklı blok adı, visual: VISUALSTYLE kayıtlarının [baş, son) yerleri, codepageAt: eksik $DWGCODEPAGE'in ekleneceği yer (0: gerekmez), styles: {STYLE, DIMSTYLE, LTYPE}, layouts} */
export function dxfRecords(b) {
  let ents = 0, plain = 0, dims = 0, inserts = 0, blocks = 0, layouts = 0, style = null, sec = '', vs0 = -1, verAt = 0, cp = false, ver = false, def = false, prev = false, want = false, layer = false, at = 0;
  const visual = [], layers = new Set(), defs = new Set(), names = Object.fromEntries(STYLES.map((k) => [k, new Set()])), n = b.length;
  const str = (s, e) => { while (s < e && b[s] <= 32) s++; while (e > s && b[e - 1] <= 32) e--; let r = ''; if (e - s < 256) for (; s < e; s++) r += String.fromCharCode(b[s]); return r; };
  const line = () => { const s = at; let e = b.indexOf(10, at); if (e < 0) e = n; at = e + 1; return [s, e]; };
  while (at < n) {
    const [cs, ce] = line(); if (at >= n) break;
    let c0 = cs; while (c0 < ce && b[c0] <= 32) c0++;
    let c1 = ce; while (c1 > c0 && b[c1 - 1] <= 32) c1--;
    const [vs, ve] = line();
    if (c1 - c0 !== 1) continue; // yalnız 0 ve 2 (başlıkta 9 ve 1) kodları gerekir
    if (sec === 'HEADER') {
      if (b[c0] === 57) { const v = str(vs, ve); ver = v === '$ACADVER'; if (v === '$DWGCODEPAGE') cp = true; }
      else if (b[c0] === 49 && ver) { ver = false; if (/^AC10(2[1-9]|3\d)$/.test(str(vs, ve)) && at <= n) verAt = at; }
    }
    if (b[c0] === 48) {
      const v = str(vs, ve); if (vs0 >= 0) { visual.push([vs0, cs]); vs0 = -1; } if (v === 'VISUALSTYLE') vs0 = cs; prev = v === 'SECTION'; def = false; layer = sec === 'TABLES' && v === 'LAYER'; style = sec === 'TABLES' && STYLES.includes(v) ? names[v] : null;
      if (v === 'ENDSEC') sec = ''; else if (v === 'EOF') break;
      else if (sec === 'OBJECTS' && v === 'LAYOUT') layouts++;
      else if (sec === 'BLOCKS' && v === 'BLOCK') { blocks++; def = true; }
      else if ((sec === 'ENTITIES' || sec === 'BLOCKS') && CORE.has(v)) { ents++; if (PLAIN.has(v)) plain++; else if (v === 'DIMENSION') dims++; if (v === 'INSERT') inserts++; }
    } else if (b[c0] === 50) {
      if (prev) { sec = str(vs, ve); prev = false; } else if (layer) { layers.add(str(vs, ve).toUpperCase()); layer = false; }
      else if (def) { const nm = str(vs, ve).toUpperCase(); if (nm && !SPACE.test(nm)) defs.add(nm); def = false; }
      else if (style) { const nm = str(vs, ve).toUpperCase(); if (nm) style.add(nm); style = null; }
    }
  }
  return { codepageAt: cp ? 0 : verAt, ents, plain, dims, inserts, layers: layers.size, blocks, defs: defs.size, layouts, visual, styles: Object.fromEntries(STYLES.map((k) => [k, names[k].size])) };
}

/**
 * Yalnız LibreDWG'ye verilen kopya (geçiş verisi ve kaynak belge asıl metinden okunur); gerekmiyorsa b'nin kendisi:
 *   - Görsel stil kayıtları çıkarılır: LibreDWG'nin özellik döngüsü alan sırası bozuk kayıtta (sayım alanı eksik, 176 beklenmedik yerde)
 *     hiç ilerlemeden sonsuza dek döner. VoltCAD okuyucunun kurduğu görsel stili kullanmaz.
 *   - R2007+ dosyada $DWGCODEPAGE yoksa eklenir (içerik zaten UTF-8, değeri önemsiz): yokken bütün adlar bozuk çözülüyor, model uzayı
 *     tanınmıyor ve çizim uyarısız BOŞ açılıyordu.
 */
export function readerCopy(b, { visual = [], codepageAt = 0 } = {}) {
  if (!visual.length && !codepageAt) return b;
  const add = codepageAt ? new TextEncoder().encode(['  9', '$DWGCODEPAGE', '  3', 'ANSI_1252', ''].join('\r\n')) : new Uint8Array(0);
  const parts = []; let p = 0;
  if (codepageAt) { parts.push(b.subarray(0, codepageAt), add); p = codepageAt; }
  for (const [x, y] of visual) if (x >= p) { parts.push(b.subarray(p, x)); p = y; }
  parts.push(b.subarray(p));
  const out = new Uint8Array(parts.reduce((k, x) => k + x.length, 0)); let o = 0;
  for (const x of parts) { out.set(x, o); o += x.length; }
  return out;
}

/** Okuyucunun kurduğu nesneler (dwg_free'den önce) */
export function readRecords(lib, ptr, types) {
  const inv = readRecords.inv ??= (() => { const m = new Map(); for (const k of Object.keys(types)) if (typeof types[k] === 'number' && !m.has(types[k])) m.set(types[k], k.replace('DWG_TYPE_', '')); return m; })();
  let ents = 0, layers = 0, blocks = 0, layouts = 0; const styles = { STYLE: 0, DIMSTYLE: 0, LTYPE: 0 }; const N = lib.dwg_get_num_objects(ptr);
  for (let i = 0; i < N; i++) {
    const t = inv.get(lib.dwg_object_get_fixedtype(lib.dwg_get_object(ptr, i)) & 0xFFFF);
    if (!t) continue;
    if (t === 'LAYER') layers++; else if (t === 'BLOCK') blocks++; else if (t === 'LAYOUT') layouts++; else if (Object.hasOwn(styles, t)) styles[t]++; else if (coreType(t)) ents++;
  }
  return { ents, layers, blocks, layouts, styles };
}

/** Dosyada olup okunmayan kayıt sayısı; 0: eksiksiz */
export const missingRecords = (inFile, read) => Math.max(0, inFile.ents - read.ents) + Math.max(0, inFile.layers - read.layers) + Math.max(0, inFile.blocks - read.blocks)
  + Math.max(0, (inFile.layouts || 0) - (read.layouts ?? Infinity)) + STYLES.reduce((n, k) => n + Math.max(0, (inFile.styles?.[k] || 0) - (read.styles?.[k] ?? Infinity)), 0);
