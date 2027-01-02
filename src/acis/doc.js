// ACIS / POLYFACE belge hizmetleri — saf mantık, DOM yok (arayüz: src/ext/acis3d.js).
//   acisMesh(e, opts)        ACIS varlığının üçgen + kenar ağı (önbellekli; kaynak ve açı değişince yeniden)
//   acisEdges(e)             yalnız kenarlar (plan çizimi için ucuz yol)
//   polyMeshOf(e)            ham POLYFACE / M×N ağı (dxfpass) → {pos, tri, edges}
//   view3dEntity(e, api, o)  collect3D sağlayıcısı (registerView3dProvider entity işlevi)
//   planTess(e, api)         geometry.js tess kancası (registerEntityTess): kenarların XY izdüşümü
//   scanDocAcis(doc, o)      belge raporu: nesne başına yüz / çizilen / desteklenmeyen / üçgen / alan
import { ACIS_TYPES, acisSourceOf, acisToken } from './decrypt.js';
import { loadAcis } from './sat.js';
import { tessellateModel, emptyReport, TESS_DEFAULTS } from './tess.js';
import { polyMeshFromRaw, isPolyMeshRaw } from './polymesh.js';
import { subdMeshFromRaw } from './subdmesh.js';
import { t, tn, tOut } from '../i18n.js';

/** ACIS geometrili varlık mı (yerel VoltCAD REGION'u — loops dizisi — hariç) */
export const isAcisEntity = (e) => !!e && ACIS_TYPES.has(e.type) && !(e.type === 'REGION' && Array.isArray(e.loops));
const isSubd = (e) => e?.type === 'MESH' && Array.isArray(e._pass?.raw);
/** Ham POLYFACE / çokgen ağı POLYLINE'ı ya da MESH mi */
export const isPolyMeshEntity = (e) => isSubd(e) || (!!e && e.type === 'POLYLINE' && Array.isArray(e._pass?.raw) && isPolyMeshRaw(e._pass.raw));

// önbellek: varlık → {key, angle, res}; kopyalanmış varlıklar (blok Z ölçeği) için kaynak anahtarıyla ikinci önbellek
const meshCache = new WeakMap();
const keyCache = new Map(); // dizgi kaynağı → {angle, res} (en çok 64)
const edgeCache = new WeakMap();

function compute(src, opts) {
  try {
    const model = loadAcis(src);
    const r = tessellateModel(model, opts);
    r.format = model.format; r.version = model.version; r.counts = model.counts;
    return r;
  } catch (err) {
    return { tri: new Float64Array(0), edges: [], report: { ...emptyReport(), error: String(err?.message || err) }, error: String(err?.message || err) };
  }
}

/** ACIS ağı: {tri, edges, report, format, version} | null (kaynak yoksa) */
export function acisMesh(e, opts = {}) {
  if (!isAcisEntity(e)) return null;
  const tok = acisToken(e);
  if (!tok) return null;
  const angle = +opts.angle || TESS_DEFAULTS.angle;
  const c = meshCache.get(e);
  if (c && c.key === tok && c.angle === angle) return c.res;
  const src = acisSourceOf(e);
  if (!src) return null;
  const text = src.kind === 'sat' ? src.text : src.key; // içerik anahtarı (kopyalanmış varlık aynı ağı kullanır)
  let res = null;
  const k = keyCache.get(text);
  if (k && k.angle === angle) res = k.res;
  if (!res) {
    res = compute(src, { ...opts, angle });
    keyCache.set(text, { angle, res }); if (keyCache.size > 64) keyCache.delete(keyCache.keys().next().value);
  }
  meshCache.set(e, { key: tok, angle, res });
  return res;
}

/** Yalnız kenar çoklu çizgileri (yüz üçgenlemesi yapılmaz; ağ önbellekteyse oradan) */
export function acisEdges(e) {
  if (!isAcisEntity(e)) return null;
  const tok = acisToken(e);
  if (!tok) return null;
  const m = meshCache.get(e);
  if (m && m.key === tok) return m.res.edges;
  const c = edgeCache.get(e);
  if (c && c.key === tok) return c.edges;
  const src = acisSourceOf(e);
  if (!src) return null;
  const r = compute(src, { edgesOnly: true });
  edgeCache.set(e, { key: tok, edges: r.edges });
  return r.edges;
}

const pmCache = new WeakMap();
/** Ham POLYFACE / çokgen ağı → polyMeshFromRaw çıktısı | null */
export function polyMeshOf(e) {
  if (!isPolyMeshEntity(e)) return null;
  const p = e._pass;
  const c = pmCache.get(e);
  if (c && c.raw === p.raw && c.sub === p.sub) return c.m;
  let m = null;
  try { m = isSubd(e) ? subdMeshFromRaw(p.raw) : polyMeshFromRaw(p.raw, p.sub); } catch { m = null; }
  pmCache.set(e, { raw: p.raw, sub: p.sub, m });
  return m;
}

// ---------------------------------------------------------------- dönüşüm (2B afin _xf + blok matrisi, Z ölçeği)

const I2 = [1, 0, 0, 1, 0, 0];
const mul2 = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
/**
 * Varlık dönüşümü: m (blok, 2B) · e._xf. Z ölçeği = _xf'in benzerlik ölçeği (√|det|, kernel3d xfMesh ile aynı kural)
 * × e._zs (collect3D scaleZ'nin işlediği, üst INSERT'lerin birikmiş işaretli Z ölçeği; OCS ters bloklarda eksi).
 * Yön (aynalama) 3B determinantın işaretinden: det(M₂ₓ₂) · zs < 0.
 */
export function entityXf(e, m, zOff = 0) {
  const x = Array.isArray(e?._xf) && e._xf.length === 6 ? e._xf : null;
  const M = mul2(m || I2, x || I2);
  const bz = Number.isFinite(e?._zs) && e._zs !== 0 ? e._zs : 1;
  const zs = (x ? Math.sqrt(Math.abs(x[0] * x[3] - x[1] * x[2])) || 1 : 1) * bz;
  const det = M[0] * M[3] - M[1] * M[2];
  return { M, zs, zOff: zOff || 0, mirror: det * zs < 0, ident: M[0] === 1 && M[1] === 0 && M[2] === 0 && M[3] === 1 && M[4] === 0 && M[5] === 0 && zs === 1 && !zOff };
}
const P = (T, x, y, z) => [T.M[0] * x + T.M[2] * y + T.M[4], T.M[1] * x + T.M[3] * y + T.M[5], z * T.zs + T.zOff];

/**
 * collect3D sağlayıcısı: ACIS katıları (yüz üçgenleri + B-rep kenarları) ve ham POLYFACE / çokgen ağları.
 * true → çizildi. ACIS kaynağı okunamayan varlıkta false (yerleşik "okunamayan katı" sayımı sürer).
 */
export function view3dEntity(e, api, opts = {}) {
  if (isPolyMeshEntity(e)) {
    const pm = polyMeshOf(e);
    if (!pm) return false;
    const T = entityXf(e, api.m, api.zOff);
    const V = [];
    for (let i = 0; i < pm.pos.length; i += 3) V.push(P(T, pm.pos[i], pm.pos[i + 1], pm.pos[i + 2]));
    const arr = [];
    for (let i = 0; i < pm.tri.length; i += 3) {
      const a = V[pm.tri[i]], b = V[pm.tri[i + 1]], c = V[pm.tri[i + 2]];
      if (T.mirror) arr.push(...a, ...c, ...b); else arr.push(...a, ...b, ...c);
    }
    if (arr.length) { if (api.triArray) api.triArray(api.col, arr); else for (let i = 0; i < arr.length; i += 9) api.tri(api.col, arr.slice(i, i + 3), arr.slice(i + 3, i + 6), arr.slice(i + 6, i + 9)); }
    for (let i = 0; i < pm.edges.length; i += 2) (arr.length ? api.edge : api.seg)(api.col, V[pm.edges[i]], V[pm.edges[i + 1]]);
    if (api.stats) { api.stats.polyfaces = (api.stats.polyfaces || 0) + 1; }
    return true;
  }
  if (!isAcisEntity(e)) return false;
  const r = acisMesh(e, opts);
  if (!r || r.error) return false;
  const T = entityXf(e, api.m, api.zOff);
  const t = r.tri;
  let arr;
  if (T.ident) arr = Array.from(t);
  else {
    arr = new Array(t.length);
    for (let i = 0; i < t.length; i += 9) {
      const a = P(T, t[i], t[i + 1], t[i + 2]), b = P(T, t[i + 3], t[i + 4], t[i + 5]), c = P(T, t[i + 6], t[i + 7], t[i + 8]);
      const [q, s] = T.mirror ? [c, b] : [b, c];
      arr[i] = a[0]; arr[i + 1] = a[1]; arr[i + 2] = a[2]; arr[i + 3] = q[0]; arr[i + 4] = q[1]; arr[i + 5] = q[2]; arr[i + 6] = s[0]; arr[i + 7] = s[1]; arr[i + 8] = s[2];
    }
  }
  if (arr.length) { if (api.triArray) api.triArray(api.col, arr, true); else for (let i = 0; i < arr.length; i += 9) api.tri(api.col, arr.slice(i, i + 3), arr.slice(i + 3, i + 6), arr.slice(i + 6, i + 9)); }
  const fn = arr.length ? api.edge : api.seg; // yüzsüz (yalnız kenar) gövde: tel çizgi
  for (const pl of r.edges) {
    let prev = P(T, pl[0], pl[1], pl[2]);
    for (let i = 3; i < pl.length; i += 3) { const q = P(T, pl[i], pl[i + 1], pl[i + 2]); fn(api.col, prev, q); prev = q; }
  }
  if (api.stats) {
    api.stats.acis = (api.stats.acis || 0) + 1;
    const bad = r.report.unsupported + r.report.failed;
    if (bad) api.stats.acisUnsupported = (api.stats.acisUnsupported || 0) + bad;
  }
  return true;
}

/** geometry.js tess kancası: ACIS kenarlarının ya da POLYFACE / ağ kenarlarının XY izdüşümü (api.pl _xf'i uygular) */
export function planTess(e, api) {
  if (isPolyMeshEntity(e)) {
    const pm = polyMeshOf(e);
    if (!pm) return false;
    const p = pm.pos;
    for (let i = 0; i < pm.edges.length; i += 2) { const a = pm.edges[i] * 3, b = pm.edges[i + 1] * 3; api.pl([p[a], p[a + 1], p[b], p[b + 1]], false); }
    return true;
  }
  const E = acisEdges(e);
  if (!E || !E.length) return false;
  for (const pl of E) {
    const pts = [];
    for (let i = 0; i < pl.length; i += 3) pts.push(pl[i], pl[i + 1]);
    if (pts.length >= 4) api.pl(pts, false);
  }
  return true;
}

/** Ağ nesnesinin (POLYFACE, M×N, MESH) dünya ağı: _xf uygulanmış {pos, tri} | null */
export function polyMeshWorld(e) {
  const pm = polyMeshOf(e);
  if (!pm?.tri.length) return null;
  const T = entityXf(e, null, 0), pos = new Float64Array(pm.pos.length), tri = Uint32Array.from(pm.tri);
  for (let i = 0; i < pos.length; i += 3) pos.set(P(T, pm.pos[i], pm.pos[i + 1], pm.pos[i + 2]), i);
  if (T.mirror) for (let i = 0; i < tri.length; i += 3) [tri[i + 1], tri[i + 2]] = [tri[i + 2], tri[i + 1]];
  return { pos, tri };
}

// ---------------------------------------------------------------- belge raporu

/** Belgedeki ACIS / POLYFACE varlıkları: [{e, where}] (model, paftalar, blok tanımları) */
export function acisEntities(doc) {
  const out = [], seen = new Set();
  const add = (e, where) => { if (!e || seen.has(e)) return; if (isAcisEntity(e) || isPolyMeshEntity(e)) { seen.add(e); out.push({ e, where }); } };
  if (!doc) return out;
  for (const id of doc.order || []) add(doc.items.get(id)?.e, 'Model');
  for (const L of doc.layouts || []) for (const e of (L._doc ? [...L._doc.items.values()].map((x) => x.e) : L.entities || [])) add(e, tOut('Pafta: {name}', { name: L.name }));
  for (const [name, b] of doc.blocks || []) for (const e of b?.entities || []) add(e, tOut('Blok: {name}', { name }));
  return out;
}

// anahtarlar tess.js'teki N_() işaretli nedenler / yüzey türleri: gösterimde çevrilir (rapor satırı tOut, özet t)
const kindsText = (o, tr = tOut) => Object.entries(o || {}).map(([k, n]) => `${tr(k)} ×${n}`).join(', ');

/**
 * Belge raporu: {rows, total}. Satır: {where, type, handle, layer, format, version, faces, drawn, unsupported,
 * unsupportedKinds (metin), failed, failedReasons (metin), approxEdges, tris, area, status}
 */
export function scanDocAcis(doc, opts = {}) {
  const rows = [];
  const total = { entities: 0, acis: 0, polyfaces: 0, unread: 0, faces: 0, drawn: 0, unsupported: 0, failed: 0, approxEdges: 0, tris: 0, kinds: {} };
  for (const { e, where } of acisEntities(doc)) {
    total.entities++;
    const base = { where, type: e.type, handle: e.handle || '', layer: e.layer || '0' };
    if (isPolyMeshEntity(e)) {
      const pm = polyMeshOf(e);
      total.polyfaces++;
      rows.push({ ...base, type: isSubd(e) ? 'MESH' : pm?.kind === 'mesh' ? tOut('POLYLINE (M×N ağ)') : 'POLYLINE (POLYFACE)', format: 'DXF', version: '', faces: pm?.faces || 0, drawn: pm ? pm.faces : 0,
        unsupported: 0, unsupportedKinds: '', failed: pm ? 0 : 1, failedReasons: pm ? '' : tOut('okunamadı'), approxEdges: 0, tris: pm ? pm.tri.length / 3 : 0, area: 0, status: pm ? tOut('çizildi') : tOut('okunamadı') });
      if (pm) { total.faces += pm.faces; total.drawn += pm.faces; total.tris += pm.tri.length / 3; } else total.unread++;
      continue;
    }
    total.acis++;
    const r = acisMesh(e, opts);
    if (!r) {
      total.unread++;
      rows.push({ ...base, format: e._pass?.noData ? tOut('veri yok') : '—', version: '', faces: 0, drawn: 0, unsupported: 0, unsupportedKinds: '', failed: 0, failedReasons: '', approxEdges: 0, tris: 0, area: 0,
        status: e._pass?.noData ? tOut('ACIS verisi yok (kayıt boş ya da okunamadı)') : tOut('ACIS verisi bulunamadı') });
      continue;
    }
    const R = r.report;
    if (r.error) total.unread++;
    total.faces += R.faces; total.drawn += R.drawn; total.unsupported += R.unsupported; total.failed += R.failed; total.approxEdges += R.approxEdges; total.tris += R.tris;
    for (const [k, n] of Object.entries(R.unsupportedKinds)) total.kinds[k] = (total.kinds[k] || 0) + n;
    rows.push({ ...base, format: (r.format || '').toUpperCase(), version: r.version ?? '', faces: R.faces, drawn: R.drawn, unsupported: R.unsupported, unsupportedKinds: kindsText(R.unsupportedKinds),
      failed: R.failed, failedReasons: kindsText(R.failedReasons), approxEdges: R.approxEdges, tris: R.tris, area: +R.area.toFixed(6),
      status: r.error ? tOut('okunamadı: {error}', { error: r.error }) : R.unsupported || R.failed ? tOut('kısmen çizildi') : tOut('çizildi') });
  }
  return { rows, total };
}

/** Rapor özeti (tek satır, Türkçe) */
export function summaryText(total) {
  if (!total.entities) return t('Çizimde ACIS katısı ya da POLYFACE/ağ yok.');
  const parts = [tn('{n} ACIS nesnesi', total.acis), tn('{n} POLYFACE/ağ', total.polyfaces), t('{drawn}/{faces} yüz çizildi', { drawn: total.drawn, faces: total.faces })];
  if (total.unsupported) parts.push(tn('{n} desteklenmeyen yüz ({kinds})', total.unsupported, { kinds: kindsText(total.kinds, t) }));
  if (total.failed) parts.push(tn('{n} yüz üçgenlenemedi', total.failed));
  if (total.approxEdges) parts.push(tn('{n} yaklaşık kenar', total.approxEdges));
  if (total.unread) parts.push(tn('{n} nesne okunamadı', total.unread));
  return parts.join(' · ');
}
