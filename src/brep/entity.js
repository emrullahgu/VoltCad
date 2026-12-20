// VSOLID'in kesin B-rep alanı (brep-solid-model, Dalga 4B). Saf mantık, DOM yok; OCCT çağrıları yalnız async yardımcılarda
// ve çağıranın verdiği çalışma zamanı / kapsam (src/brep/runtime.js withScope içindeki `s`) üzerinden yapılır.
// Belge: docs/features/brep-model.md
//
// VSOLID'e iki isteğe bağlı alan eklenir (karar K-B4: ayrı VBREP türü yok):
//   brep:     'ocb1:<base64>'  OCCT ikili BRep (BinTools; kernel.toBREPBinary) — kayıpsız, yerel (dönüşümsüz) koordinatlarda
//             'oct1:<base64>'  OCCT metin BRep ("CASCADE Topology"; kernel.toBREP, UTF-8) — yalnız okunur/yazılabilir, varsayılan değil
//   brepInfo: { v: 1, occt: '<occt-wasm sürümü>', mk: '<ağ anahtarı>',
//               props: { volume, area, centroid: [x,y,z], inertia: [9], bbox: [xmin,ymin,zmin,xmax,ymax,zmax] } }
// `mesh` alanı GÖRÜNTÜ ÖNBELLEĞİDİR (B-rep'in üçgenlenmiş hâli). OCCT modülü yüklü olmasa da katı bu ağla çizilir,
// seçilir, DXF'e yazılır; brepInfo.props sayesinde MASSPROP kesin değerleri modülsüz gösterebilir.
//
// Tutarlılık kuralı: brepInfo.mk, oluşturulduğu andaki `mesh` dizgisinin özetidir. Ağı B-rep'ten geçmeden değiştiren her
// işlem (ağ boolean'ı, eski sürüm / eklenti düzenlemesi) bu eşleşmeyi bozar; o zaman B-rep "bayat" sayılır ve YOK SAYILIR
// (yanlış kesin değer göstermektense ağa düşülür). _xf (TAŞI/DÖNDÜR/ÖLÇEKLE/AYNALA) ağı değiştirmez: B-rep geçerli kalır,
// dünya B-rep'i = yerel B-rep + _xf (bkz. xfMatrix).
import { encodeMesh, makeMesh, makeWelder } from '../kernel3d/mesh.js';
import { OCCT_VERSION } from './manifest.js';

export const BREP_BIN_PREFIX = 'ocb1:';
export const BREP_TEXT_PREFIX = 'oct1:';
export const BREP_INFO_VERSION = 1;
/** Görüntü ağı için varsayılan bölüm sayısı (tam tur; VCSOLIDSEG ile aynı anlam) */
export const DISPLAY_SEGMENTS = 64;

// ---------------------------------------------------------------- base64 (tarayıcı + Node: atob/btoa)
function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Dizgi bir B-rep verisi mi (ön ek denetimi; içerik çözülmez) */
export const isBrepString = (s) => typeof s === 'string' && (s.startsWith(BREP_BIN_PREFIX) || s.startsWith(BREP_TEXT_PREFIX));

/** OCCT çıktısı → saklama dizgisi. Uint8Array: ikili BRep; string: metin BRep */
export function encodeBrep(data) {
  if (typeof data === 'string') return BREP_TEXT_PREFIX + b64(new TextEncoder().encode(data));
  const u = data instanceof Uint8Array ? data : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
  return BREP_BIN_PREFIX + b64(u);
}

/** Saklama dizgisi → {fmt: 'bin', data: Uint8Array} | {fmt: 'text', data: string}; tanınmazsa null */
export function decodeBrep(s) {
  if (!isBrepString(s)) return null;
  try {
    if (s.startsWith(BREP_BIN_PREFIX)) return { fmt: 'bin', data: unb64(s.slice(BREP_BIN_PREFIX.length)) };
    return { fmt: 'text', data: new TextDecoder().decode(unb64(s.slice(BREP_TEXT_PREFIX.length))) };
  } catch { return null; }
}

/** Saklama dizgisinin ikili boyutu (bayt, yaklaşık; base64 çözülmeden) */
export function brepByteLength(s) {
  if (!isBrepString(s)) return 0;
  const body = s.length - 5;
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((body * 3) / 4) - pad);
}

// ---------------------------------------------------------------- ağ anahtarı (B-rep ↔ görüntü ağı eşleşmesi)
const mkCache = new Map(); // ağ dizgisi → anahtar (son 64)
/** Ağ dizgisinin 64 bit özeti (iki bağımsız FNV-1a 32; kriptografik değil, yalnız eşleşme denetimi) */
export function meshKey(meshStr) {
  if (typeof meshStr !== 'string') return null;
  const c = mkCache.get(meshStr);
  if (c) return c;
  let h1 = 0x811c9dc5, h2 = 0x9747b28c;
  for (let i = 0; i < meshStr.length; i++) {
    const ch = meshStr.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ ch, 0x01000193) ^ (h2 >>> 15);
  }
  const k = (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0') + ':' + meshStr.length.toString(36);
  mkCache.set(meshStr, k);
  if (mkCache.size > 64) mkCache.delete(mkCache.keys().next().value);
  return k;
}

const isVsolid = (e) => e?.type === 'VSOLID' && typeof e.mesh === 'string';

/**
 * B-rep durumu:
 *   'none'  — B-rep alanı yok (ağ katısı)
 *   'ok'    — geçerli (ağ anahtarı eşleşiyor)
 *   'stale' — ağ B-rep'ten bağımsız değişmiş: B-rep yok sayılır
 *   'bad'   — alan var ama okunamıyor (eski/ileri sürüm, eksik zip girdisi başvurusu)
 */
export function brepState(e) {
  if (!isVsolid(e) || e.brep == null) return 'none';
  if (!isBrepString(e.brep)) return 'bad';
  const mk = e.brepInfo?.mk;
  if (!mk || mk !== meshKey(e.mesh)) return 'stale';
  return 'ok';
}
/** Geçerli B-rep var mı */
export const hasBrep = (e) => brepState(e) === 'ok';

/** Önbellekteki kesin (yerel) özellikler; geçerli B-rep yoksa null */
export function cachedProps(e) {
  if (!hasBrep(e)) return null;
  const p = e.brepInfo?.props;
  return p && Number.isFinite(p.volume) ? p : null;
}

/** B-rep alanları olmadan kopya (ağ katısı) — ağ boolean'ı ya da açık düşürme sonrası */
export function dropBrep(e) {
  if (!e || (e.brep === undefined && e.brepInfo === undefined)) return e;
  const { brep: _b, brepInfo: _i, ...rest } = e;
  return rest;
}

/** Ortak özelliklerden B-rep alanlarını ayıklar (yeni katıya sızmasın: makeSolidEntity) */
export function stripBrepFields(props) {
  if (!props || (props.brep === undefined && props.brepInfo === undefined)) return props;
  const { brep: _b, brepInfo: _i, ...rest } = props;
  return rest;
}

/**
 * Var olan VSOLID'e B-rep ekler (yeni nesne döner; e değiştirilmez). mk, e.mesh'ten hesaplanır: çağıran ağın gerçekten
 * bu B-rep'in üçgenlenmesi olduğunu garanti eder (solidFromShape / refreshDisplayMesh).
 */
export function attachBrep(e, { brep, props = null, occt = null }) {
  const s = typeof brep === 'string' ? brep : encodeBrep(brep);
  if (!isBrepString(s)) throw new TypeError('brep');
  const info = { v: BREP_INFO_VERSION, ...(occt ? { occt } : {}), mk: meshKey(e.mesh) };
  if (props) info.props = normProps(props);
  return { ...e, brep: s, brepInfo: info };
}

const vec = (v) => (Array.isArray(v) ? v.map(Number) : v && typeof v === 'object' ? [+v.x, +v.y, +v.z] : null);
/** OCCT ölçüm sonuçlarını düz JSON'a çevirir (Vec3 → dizi, BoundingBox → 6 sayı) */
export function normProps(p) {
  const bb = p.bbox;
  const bbox = Array.isArray(bb) ? bb.map(Number) : bb ? [bb.xmin, bb.ymin, bb.zmin, bb.xmax, bb.ymax, bb.zmax].map(Number) : null;
  return {
    volume: +p.volume,
    area: p.area == null ? null : +p.area,
    centroid: vec(p.centroid),
    inertia: Array.isArray(p.inertia) ? p.inertia.map(Number) : null,
    bbox,
  };
}

// ---------------------------------------------------------------- proje taraması
/** Proje / belge nesnesindeki VSOLID'lerin B-rep sayımı: {solids, brep, stale, bad, bytes} (model, bloklar, paftalar) */
export function countBrep(obj) {
  const r = { solids: 0, brep: 0, stale: 0, bad: 0, bytes: 0 };
  const scan = (list) => {
    if (!Array.isArray(list)) return;
    for (const e of list) {
      if (!isVsolid(e)) continue;
      r.solids++;
      const st = brepState(e);
      if (st === 'ok') { r.brep++; r.bytes += brepByteLength(e.brep); } else if (st === 'stale') r.stale++; else if (st === 'bad') r.bad++;
    }
  };
  scan(obj?.entities);
  for (const b of obj?.blocks || []) scan(b?.entities);
  for (const l of obj?.layouts || []) scan(l?.entities);
  return r;
}

// ---------------------------------------------------------------- dönüşüm (VSOLID _xf → OCCT 3×4)
const IDENT = [1, 0, 0, 1, 0, 0];
/** İki 2B afin dönüşümün bileşkesi: önce b, sonra a (document.js mul ile aynı düzen) */
function mul2(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

/**
 * VSOLID'in dünya dönüşümü (kernel3d/mesh.js xfMesh ile birebir): x' = a·x + c·y + e, y' = b·x + d·y + f,
 * z' = z·√|ad − bc| (+ zOff). m: üst dönüşüm (blok ekleme), zOff: Z ötelemesi.
 * @returns {number[]|null} OCCT kernel.transform için 3×4 satır öncelikli matris; birim dönüşümse null
 */
export function xfMatrix(xf, m = null, zOff = 0) {
  let X = xf || IDENT;
  const s1 = Math.sqrt(Math.abs(X[0] * X[3] - X[1] * X[2])) || 1;
  let s = s1;
  if (m) { X = mul2(m, X); s = s1 * (Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1); }
  const [a, b, c, d, e, f] = X;
  const z = zOff || 0;
  if (a === 1 && b === 0 && c === 0 && d === 1 && e === 0 && f === 0 && s === 1 && z === 0) return null;
  return [a, c, 0, e, b, d, 0, f, 0, 0, s, z];
}

// ---------------------------------------------------------------- OCCT köprüsü (async; s = runtime ya da withScope kapsamı)
/**
 * 3×4 matrisin doğrusal kısmı benzerlik mi (dik sütunlar, eşit boy: döndürme / aynalama / eşit ölçek)?
 * occt-wasm 5.27 `transform` yalnız bunları doğru uygular: diag(2,1,1) verildiğinde hacmi koruyan EŞİT ölçek (2^(1/3)) yapar,
 * kaymayı yok sayar (sınamada görüldü). Eşit olmayan ölçek / kayma için `generalTransform` (yüzler B-spline'a çevrilir).
 */
export function isSimilarityMatrix(M) {
  const c = [[M[0], M[4], M[8]], [M[1], M[5], M[9]], [M[2], M[6], M[10]]];
  const n = c.map((v) => v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  const sc = Math.max(...n, 1e-300);
  const tol = 1e-12 * sc;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return Math.abs(n[0] - n[1]) <= tol && Math.abs(n[1] - n[2]) <= tol && Math.abs(dot(c[0], c[1])) <= tol && Math.abs(dot(c[0], c[2])) <= tol && Math.abs(dot(c[1], c[2])) <= tol;
}
/** Şekle 3×4 afin matris uygular (benzerlikte `transform`, değilse `generalTransform`) */
export async function applyMatrix(s, h, M) {
  return s.call(isSimilarityMatrix(M) ? 'transform' : 'generalTransform', h, M);
}

/** Saklanan B-rep'i çekirdeğe yükler; world → _xf (ve m/zOff) uygulanır. Dönen tutamaç kapsamındadır. */
export async function loadShape(s, e, { world = true, m = null, zOff = 0 } = {}) {
  const d = decodeBrep(e?.brep);
  if (!d) throw new TypeError('brep');
  let h = d.fmt === 'bin' ? await s.call('fromBREPBinary', d.data) : await s.call('fromBREP', d.data);
  const M = world ? xfMatrix(e._xf, m, zOff) : null;
  if (M) h = await applyMatrix(s, h, M);
  return h;
}

/**
 * Bir şeklin kesin kütle özellikleri (birim yoğunluk; OCCT BRepGProp).
 * Hassasiyet: şekil önce sınır kutusu merkezi c'ye göre orijine ötelenip ölçülür, c kütle merkezine ve kutuya Float64'te
 * geri eklenir. Orijinden uzak şekillerde (UTM X ≈ 500000) OCCT'nin orijine göre integralleri kütle merkezine göre atalet
 * tensöründe göreli ~1e-2'ye varan sapma ve sahte köşe dışı terimler üretir (sınamada görüldü). Hacim, alan ve kütle
 * merkezine göre atalet ötelemeden bağımsızdır.
 */
export async function measureShape(s, h) {
  const b0 = normProps({ volume: 0, bbox: await s.call('getBoundingBox', h) }).bbox;
  const c = Array.isArray(b0) ? [(b0[0] + b0[3]) / 2, (b0[1] + b0[4]) / 2, (b0[2] + b0[5]) / 2] : [0, 0, 0];
  const far = c.every(Number.isFinite) && Math.max(Math.abs(c[0]), Math.abs(c[1]), Math.abs(c[2])) > 0;
  const hh = far ? await s.call('translate', h, -c[0], -c[1], -c[2]) : h;
  const [volume, area, centroid, inertia, bbox] = [
    await s.call('getVolume', hh), await s.call('getSurfaceArea', hh), await s.call('getCenterOfMass', hh),
    await s.call('getInertia', hh), await s.call('getBoundingBox', hh),
  ];
  const p = normProps({ volume, area, centroid, inertia, bbox });
  if (far) {
    if (p.centroid) p.centroid = p.centroid.map((v, i) => v + c[i]);
    if (p.bbox) p.bbox = p.bbox.map((v, i) => v + c[i % 3]);
  }
  return p;
}

/** Görüntü ağı sapmaları: köşegene göre doğrusal (1e-3·köşegen), açısal 2π/segments (VCSOLIDSEG ile uyumlu) */
export function displayDeflection(bbox, segments = DISPLAY_SEGMENTS) {
  const b = Array.isArray(bbox) ? bbox : [0, 0, 0, 1, 1, 1];
  const diag = Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) || 1;
  return { linearDeflection: diag * 1e-3, angularDeflection: (2 * Math.PI) / Math.max(8, segments) };
}

/**
 * OCCT Mesh (yüz başına yinelenen köşeler, Float32) → kaynaklanmış kernel3d ağı (Float64, su geçirmezlik denetimine uygun).
 * origin: köşelere eklenecek öteleme (displayMesh şekli sınır kutusu merkezine taşıyıp üçgenler: Float32 yuvarlaması büyük
 * koordinatlarda — ör. UTM X = 500000 — santimetreleri bozmasın diye).
 */
export function meshFromOcct(om, origin = null) {
  const P = om.positions, I = om.indices;
  const [ox, oy, oz] = origin || [0, 0, 0];
  const W = makeWelder(0);
  const map = new Uint32Array(P.length / 3);
  for (let i = 0; i < map.length; i++) map[i] = W.add(P[i * 3] + ox, P[i * 3 + 1] + oy, P[i * 3 + 2] + oz);
  const tri = [];
  for (let i = 0; i + 2 < I.length; i += 3) {
    const a = map[I[i]], b = map[I[i + 1]], c = map[I[i + 2]];
    if (a !== b && b !== c && a !== c) tri.push(a, b, c);
  }
  return makeMesh(W.positions(), tri);
}

/**
 * Görüntü ağı: şekil sınır kutusu merkezine ötelenip üçgenlenir, merkez Float64'te geri eklenir. Yerel koordinatlarda.
 * @returns {Promise<{pos: Float64Array, tri: Uint32Array}>}
 */
export async function displayMesh(s, h, bbox, segments = DISPLAY_SEGMENTS) {
  const b = Array.isArray(bbox) ? bbox : [0, 0, 0, 0, 0, 0];
  const c = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
  const far = Math.max(Math.abs(c[0]), Math.abs(c[1]), Math.abs(c[2])) > 0;
  const hh = far ? await s.call('translate', h, -c[0], -c[1], -c[2]) : h;
  const om = await s.call('tessellate', hh, displayDeflection(b, segments));
  return meshFromOcct(om, far ? c : null);
}

/**
 * OCCT şeklinden B-rep'li VSOLID (yerel koordinatlarda; _xf yok). Sonraki birimler (kesin boolean, STEP, modelleme)
 * sonuçlarını bununla varlığa çevirir.
 * @param {object} s   runtime ya da withScope kapsamı
 * @param {number} h   şekil tutamacı (katı)
 * @param {object} [props]   ortak özellikler (layer, colorIndex …)
 * @param {object} [history] {op, operands, params}
 * @param {{segments?: number, occt?: string, text?: boolean}} [o]
 */
export async function solidFromShape(s, h, props = {}, history = null, { segments = DISPLAY_SEGMENTS, occt = OCCT_VERSION, text = false } = {}) {
  const meas = await measureShape(s, h);
  const mesh = await displayMesh(s, h, meas.bbox, segments);
  const data = text ? await s.call('toBREP', h) : await s.call('toBREPBinary', h);
  const { type: _t, mesh: _m, history: _h, uid: _u, handle: _hd, _xf, ...rest } = stripBrepFields(props) || {};
  const e = { type: 'VSOLID', layer: '0', colorIndex: 256, ...rest, mesh: encodeMesh(mesh) };
  if (history) e.history = { op: history.op, operands: (history.operands || []).filter(Boolean), ...(history.params ? { params: history.params } : {}) };
  return attachBrep(e, { brep: encodeBrep(data), props: meas, occt });
}

/** Görüntü ağını B-rep'ten yeniden üretir (ör. daha ince bölüm); props ve _xf korunur, yeni nesne döner */
export async function refreshDisplayMesh(s, e, { segments = DISPLAY_SEGMENTS } = {}) {
  if (!hasBrep(e)) throw new TypeError('brep');
  const h = await loadShape(s, e, { world: false });
  const props = e.brepInfo.props || (await measureShape(s, h));
  const next = { ...e, mesh: encodeMesh(await displayMesh(s, h, props.bbox, segments)) };
  return attachBrep(next, { brep: e.brep, props, occt: e.brepInfo.occt || OCCT_VERSION });
}
