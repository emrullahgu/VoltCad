// KATI (VSOLID) eklentisi — komutlar, 2B/3B çizim, parçalama, DXF/.vcad gidiş-dönüşü (çekirdek: src/kernel3d/*).
//   KATIEXTRUDE (KATIEXT, KEXT, EXTRUDESOLID)   : kapalı polyline / daire / elips / bölge → ekstrüzyon katısı
//   DONDUR3B (REVOLVE, REV)                      : kapalı profil → eksen etrafında döndürme katısı (açı varsayılan 360°)
//   UNION (BIRLESIM) · SUBTRACT (CIKAR) · INTERSECT (KESISIM): seçimde VSOLID varsa katı boolean'ı, yoksa bölge (REGION)
//       boolean'ı (src/ext/region.js) çalışır; ayrıca yalnız katı için KATIBIRLESIM, KATICIKAR, KATIKESISIM
//   MASSPROP (KUTLEOZ)                           : seçimde VSOLID varsa hacim, alan, kütle merkezi, sınır kutusu; B-rep'li
//       katıda kesin değerler ve atalet (brep-solid-model: OCCT önbelleği ya da yüklüyse canlı OCCT ölçümü; src/brep/massprop.js)
//   KATIBREP (BREPBILGI, BREPINFO)               : B-rep durumu (sayı, boyut) ve isteğe bağlı B-rep silme (ağ katısı yap)
//   X / EXPLODE                                  : VSOLID → 3DFACE'ler (eş düzlemli iç kenarlar görünmez)
// Her komut TEK geri alma adımıdır. Geçmiş (history {op, operands}) yalnız kayıttır.
// Sistem değişkenleri: VCSOLIDSEG (eğri bölüm sayısı, tam tur), VCSOLIDKERNEL (auto|manifold|js), DELOBJ (kaynak silinsin mi).
// DXF 2004: POLYFACE MESH (dxf2004.js) + VOLTCAD XDATA "_vsolid" = "S<n>|<parça>|<parça sayısı>" işareti; ilk parçada
//   UID ve geçmiş (_vsop, _vsopr). Yeniden açılışta (src/dxfpass.js ham POLYFACE saklar) tek VSOLID olarak geri kurulur.
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerLoadHook, registerXdataField, registerEntityTess,
  registerExploder, registerSysvar, getSysvar, registerInit, registerView3dProvider, getHost, registry,
} from '../ext-api.js';
import { newId, linePath, drawLabel } from '../editor.js';
import { entityXdataItems, dynamicIndex } from '../dxfcompat.js';
import { TYPE_TR } from '../qprops.js';
import {
  VSOLID, isSolid, isSolidProfile, solidMesh, solidWorldMesh, makeSolidEntity, styleProps, solidInfo,
  extrudeSolid, revolveSolid, booleanSolids, sharedKernel, setAnalytic,
} from '../kernel3d/api.js';
import { featureEdges, chainEdges, polyfaceChunks, makeMesh, makeWelder, orientOutward, checkClosed, meshVolume, triCount } from '../kernel3d/mesh.js';
import { separateSheets } from '../kernel3d/localcsg.js';
import { t, tn, numLocale, parseNum } from '../i18n.js';
import { brepState, hasBrep, dropBrep, countBrep } from '../brep/entity.js'; // brep-solid-model
import { runSolidJob, cancelled, isAborted, checkedResult } from '../solidjob.js';
import { promptTool, prompt } from '../prompt.js';
import { pickType } from '../commands/util.js';
import { ocsSign } from '../model3d.js';
import { exactProps, measureExact, inertiaSummary } from '../brep/massprop.js'; // brep-solid-model
import { xf3Mesh } from '../kernel3d/solids.js';
import { isAcisSolid, isSolidLike, solidOf, acisNote, acisProps } from '../acis/solid.js'; // 3DSOLID / BODY katı işlemlerinde
import { getBrepRuntime } from '../brep/runtime.js'; // brep-solid-model (yükleme yalnız önbellekten; indirme sorulmaz)

const clone = (o) => structuredClone(o);
const TAU = Math.PI * 2;
if (!TYPE_TR.VSOLID) TYPE_TR.VSOLID = t('Katı (VSOLID)');
export const VSOLID_XKEY = '_vsolid';
const f3 = (v, d = 3) => (+(+v).toFixed(d) || 0).toLocaleString(numLocale(), { maximumFractionDigits: d });
const num = (s) => { const v = parseNum(s); return Number.isFinite(v) ? v : null; };

// ---------------------------------------------------------------- sistem değişkenleri
if (!registry.sysvars?.DELOBJ) {
  registerSysvar('DELOBJ', {
    init: 3, type: 'int', desc: t('Kaynak nesneler silinsin mi (0: korunur, 1–3: silinir; AutoCAD varsayılanı 3)'),
    normalize: (v) => { const n = Math.round(+v); if (!Number.isFinite(n) || n < -3 || n > 3) throw new Error(t('DELOBJ −3…3 arası tamsayı olmalı')); return n; },
  });
}
registerSysvar('VCSOLIDSEG', {
  init: 64, type: 'int', desc: t('Katı: daire/yay/elips profillerinin ve döndürmenin tam tur bölüm sayısı (8–512)'),
  normalize: (v) => { const n = Math.round(+v); if (!Number.isFinite(n) || n < 8 || n > 512) throw new Error(t('VCSOLIDSEG 8…512 olmalı')); return n; },
});
registerSysvar('VCSOLIDKERNEL', {
  init: 'auto', type: 'string', desc: t('Katı boolean çekirdeği: auto (Manifold varsa o, yoksa js) | manifold | js'),
  normalize: (v) => { const s = String(v).trim().toLowerCase(); if (!['auto', 'manifold', 'js'].includes(s)) throw new Error(t('VCSOLIDKERNEL: auto, manifold ya da js')); return s; },
});
const seg = () => getSysvar('VCSOLIDSEG', 64);
const engine = () => getSysvar('VCSOLIDKERNEL', 'auto');

// ---------------------------------------------------------------- 2B çizim (plan görünüşü)
const edgeCache = new Map(); // ağ dizgisi → {plan: [[x,y,…]…], e3: Uint32Array}
function edgesOf(e) {
  let c = edgeCache.get(e.mesh);
  if (c) return c;
  const m = solidMesh(e), P = m.pos;
  // plan: özellik kenarlarının XY izdüşümü; noktaya inen (düşey) ve çakışan izdüşümler atılır, zincirlenir
  const fe = featureEdges(m, 1);
  let L = 1e-12;
  for (let i = 0; i < P.length; i++) { const a = Math.abs(P[i]); if (a > L) L = a; }
  L *= 1e-9;
  const W = makeWelder(L);
  const map = new Map(), seen = new Set(), flat = [];
  const id2 = (v) => { let k = map.get(v); if (k === undefined) { k = W.add(P[v * 3], P[v * 3 + 1], 0); map.set(v, k); } return k; };
  for (let i = 0; i < fe.length; i += 2) {
    const a = id2(fe[i]), b = id2(fe[i + 1]);
    if (a === b) continue;
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    if (seen.has(key)) continue;
    seen.add(key); flat.push(a, b);
  }
  const Q = W.pos;
  const plan = chainEdges(flat).map((ch) => ch.flatMap((k) => [Q[k * 3], Q[k * 3 + 1]]));
  c = { plan, e3: Uint32Array.from(featureEdges(m, 20)) };
  edgeCache.set(e.mesh, c);
  if (edgeCache.size > 64) edgeCache.delete(edgeCache.keys().next().value);
  return c;
}

/** geometry.js tess kancası: plan görünüşünde özellik kenarlarının izdüşümü (api.pl _xf'i uygular) */
export function solidTess(e, api) {
  if (!isSolid(e)) return;
  let c;
  try { c = edgesOf(e); } catch { return; }
  for (const pts of c.plan) if (pts.length >= 4) api.pl(pts, false);
}
registerEntityTess(VSOLID, solidTess);

// ---------------------------------------------------------------- 3B görüntüleyici (collect3D sağlayıcısı)
export const solidView3dProvider = {
  entity(e, api) {
    if (e?.type !== VSOLID) return false;
    if (!isSolid(e)) return true;
    let m;
    try { m = solidWorldMesh(e, api.m && !isIdent(api.m) ? api.m : null, api.zOff || 0); } catch { if (api.stats) api.stats.badSolids = (api.stats.badSolids || 0) + 1; return true; }
    // blok içinde Z ölçeği INSERT'in zScale'idir (e._zs: üst blokların birikmişi), XY ölçeği değil; eksi ise üçgen yönü döner
    const bm = api.m || [1, 0, 0, 1], zk = (e._zs ?? 1) / (Math.sqrt(Math.abs(bm[0] * bm[3] - bm[1] * bm[2])) || 1), z0 = api.zOff || 0;
    if (Math.abs(zk - 1) > 1e-12) m = xf3Mesh(m, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, zk, z0 - zk * z0]);
    const P = m.pos, T = m.tri, arr = new Array(T.length * 3);
    for (let i = 0; i < T.length; i++) { const v = T[i] * 3; arr[i * 3] = P[v]; arr[i * 3 + 1] = P[v + 1]; arr[i * 3 + 2] = P[v + 2]; }
    if (api.triArray) api.triArray(api.col, arr);
    else for (let i = 0; i < arr.length; i += 9) api.tri(api.col, arr.slice(i, i + 3), arr.slice(i + 3, i + 6), arr.slice(i + 6, i + 9));
    let c = null;
    try { c = edgesOf(e); } catch { c = null; }
    if (c) for (let i = 0; i < c.e3.length; i += 2) { const a = c.e3[i] * 3, b = c.e3[i + 1] * 3; api.edge(api.col, [P[a], P[a + 1], P[a + 2]], [P[b], P[b + 1], P[b + 2]]); }
    if (api.stats) api.stats.vsolids = (api.stats.vsolids || 0) + 1;
    return true;
  },
};
const isIdent = (m) => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;
registerView3dProvider(solidView3dProvider);

// ---------------------------------------------------------------- parçalama: 3DFACE
/** VSOLID → 3DFACE'ler (görünmez kenar bayrakları: eş düzlemli komşu kenarı) */
export function solidToFaces(e) {
  if (!isSolid(e)) return null;
  const st = styleProps(e), out = [];
  for (const c of polyfaceChunks(solidWorldMesh(e), Infinity, Infinity)) {
    for (const f of c.faces) {
      const p = f.map((i) => { const v = c.verts[Math.abs(i) - 1]; return { x: v[0], y: v[1], z: v[2] }; });
      let flag = 0;
      f.forEach((i, k) => { if (i < 0) flag |= 1 << k; });
      out.push({ type: '3DFACE', ...st, corner1: p[0], corner2: p[1], corner3: p[2], corner4: { ...p[2] }, ...(flag ? { flag } : {}) });
    }
  }
  return out;
}
registerExploder(VSOLID, (doc, e) => solidToFaces(e));

// ---------------------------------------------------------------- DXF 2004 yazımı / geri yükleme
const writeCounter = new WeakMap();
const opsOf = (e) => (Array.isArray(e?.history?.operands) ? e.history.operands.filter((u) => typeof u === 'string') : []);
/** DXF yazıcı: VSOLID → POLYFACE parçaları; her parçada "_vsolid" işareti, ilkinde nesnenin kendi XDATA alanları */
export function solidDxfWriter(e, owner, w) {
  if (e?.type !== VSOLID || e._pfChunk) return false;
  let chunks;
  try { chunks = polyfaceChunks(solidWorldMesh(e)); } catch { return true; } // okunamayan ağ yazılmaz
  if (!chunks.length) return true;
  const n = (writeCounter.get(w) || 0) + 1;
  writeCounter.set(w, n);
  let base = [];
  try { base = entityXdataItems(w.doc, e, dynamicIndex(w.doc), w); } catch { base = []; }
  chunks.forEach((c, i) => {
    const { mesh: _m, history: _h, _xf, brep: _b, brepInfo: _bi, ...rest } = e; // B-rep DXF'e yazılmaz (yalnız .vcad)
    const part = { ...rest, ...(i ? { handle: undefined, uid: undefined } : {}), _pfChunk: c };
    part._vcx = [[1000, VSOLID_XKEY], [1000, `S${n}|${i}|${chunks.length}`], ...(i === 0 ? base : [])];
    w.writeEnt(part, owner);
  });
  return true;
}
// dxfcompat'ın XDATA yazıcısından (writeWithXdata) ÖNCE (region.js ile aynı kural); GROUP gözlemcisi en başta kalır
{
  const Wr = registry.dxfWriters;
  const ix = Wr.findIndex((fn) => fn.name === 'writeWithXdata');
  if (ix >= 0) Wr.splice(ix, 0, solidDxfWriter);
  else { const g = Wr.findIndex((fn) => fn.name === 'groupDxfObserver'); Wr.splice(g + 1, 0, solidDxfWriter); }
}
registerXdataField({ key: VSOLID_XKEY, label: t('Katı parçası (VSOLID)'), get: () => undefined, set: (e, v) => { if (typeof v === 'string') e[VSOLID_XKEY] = v; } });
registerXdataField({ key: '_vsop', label: t('Katı geçmişi: işlem'), get: (e) => (e?.type === VSOLID && e.history?.op ? String(e.history.op) : undefined), set: (e, v) => { if (typeof v === 'string') e._vsop = v; } });
registerXdataField({
  key: '_vsopr', label: t('Katı geçmişi: işlenenler (UID)'),
  // XDATA dizgisi en çok 255 karakter: sığmayan işlenenler DXF'e yazılmaz (.vcad'de tam saklanır)
  get: (e) => { if (e?.type !== VSOLID) return undefined; let s = ''; for (const u of opsOf(e)) { const tq = s ? `${s},${u}` : u; if (tq.length > 240) break; s = tq; } return s || undefined; },
  set: (e, v) => { if (typeof v === 'string') e._vsopr = v; },
});

/** POLYFACE ham kaydından (dxfpass _pass.raw + sub) ağ; değilse null */
export function polyfaceFromRaw(raw, sub) {
  if (!Array.isArray(raw) || !Array.isArray(sub)) return null;
  let flags = 0;
  for (const [c, v] of raw) if (c === 70) { flags = parseInt(v, 10) || 0; break; }
  if (!(flags & 64)) return null;
  const verts = [], faces = [];
  for (const r of sub) {
    if (!Array.isArray(r) || String(r[0]?.[1]).trim().toUpperCase() !== 'VERTEX') continue;
    let x = 0, y = 0, z = 0, fl = 0;
    const idx = [0, 0, 0, 0];
    for (let k = 1; k < r.length; k++) {
      const [c, v] = r[k];
      if (c === 10) x = parseFloat(v); else if (c === 20) y = parseFloat(v); else if (c === 30) z = parseFloat(v);
      else if (c === 70) fl = parseInt(v, 10) || 0;
      else if (c >= 71 && c <= 74) idx[c - 71] = parseInt(v, 10) || 0;
    }
    if (fl & 64) verts.push(x, y, z);
    else if (fl & 128) faces.push(idx.map((i) => Math.abs(i)).filter((i) => i > 0));
  }
  const nV = verts.length / 3, tri = [];
  for (const f of faces) {
    if (f.some((i) => i > nV)) return null;
    for (let k = 1; k + 1 < f.length; k++) if (f[0] !== f[k] && f[k] !== f[k + 1] && f[0] !== f[k + 1]) tri.push(f[0] - 1, f[k] - 1, f[k + 1] - 1);
  }
  return tri.length ? makeMesh(verts, tri) : null;
}

/** Parçaları tek ağda birleştirir (aynı konumdaki köşeler — parça sınırında yinelenenler — kaynaklanır) */
function mergeChunks(meshes) {
  const W = makeWelder(0), tri = [];
  for (const m of meshes) {
    const map = new Uint32Array(m.pos.length / 3);
    for (let i = 0; i < map.length; i++) map[i] = W.add(m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]);
    for (let i = 0; i < m.tri.length; i++) tri.push(map[m.tri[i]]);
  }
  return separateSheets(makeMesh(W.positions(), tri)); // bir çizgide değen gövdeler yeniden ayrılır
}

const tagOf = (e) => {
  if (e?.type !== 'POLYLINE' || typeof e[VSOLID_XKEY] !== 'string' || !e._pass?.raw) return null;
  const m = /^(.+)\|(\d+)\|(\d+)$/.exec(e[VSOLID_XKEY]);
  return m ? { key: m[1], i: +m[2], n: +m[3] } : null;
};
/** İşaretli ham POLYFACE grubundan VSOLID (keepUid = false: kopya — yeni UID alır) */
function solidFromGroup(items, keepUid) {
  items = items.slice().sort((a, b) => a.tag.i - b.tag.i);
  const meshes = items.map((x) => polyfaceFromRaw(x.e._pass.raw, x.e._pass.sub));
  if (meshes.some((m) => !m)) return null;
  const first = items[0].e;
  const { type: _t, handle, _pass, [VSOLID_XKEY]: _k, _vsop, _vsopr, uid, vertices: _v, ...rest } = first;
  const props = { ...styleProps(rest), ...(handle ? { handle } : {}) };
  for (const k of ['_circuit', '_circuitLabel']) if (rest[k] !== undefined) props[k] = rest[k];
  const hist = _vsop ? { op: _vsop, operands: typeof _vsopr === 'string' && _vsopr ? _vsopr.split(',') : [] } : null;
  const s = makeSolidEntity(mergeChunks(meshes), props, hist);
  if (keepUid && uid) s.uid = uid;
  // kaynak yaması (src/dxf/patchwriter.js) katıyı tutamacından tanır; tutamaçsız katı her kayıtta yeni nesne sayılıp çoğalırdı
  if (handle) { s.handle = handle; const parts = items.slice(1).map((x) => x.e.handle).filter(Boolean); if (parts.length) s._srcParts = parts; }
  return s;
}

/**
 * Yükleme kancası: "_vsolid" işaretli ham POLYFACE gruplarını VSOLID olarak geri kurar (model, paftalar, bloklar).
 * Aynı anahtar birden çok kez görülürse (başka CAD'de kopya) her kopya ayrı katı olur; UID yalnız ilkinde kalır.
 * @returns {number} geri kurulan katı sayısı
 */
export function restoreSolids(db, doc) {
  let count = 0;
  const plan = (list) => {
    const groups = new Map(); // anahtar → [{n, seen, items}]
    list.forEach((e, k) => {
      const tag = tagOf(e);
      if (!tag) return;
      if (!groups.has(tag.key)) groups.set(tag.key, []);
      const subs = groups.get(tag.key);
      let sub = subs.find((s) => s.n === tag.n && !s.seen.has(tag.i));
      if (!sub) { sub = { n: tag.n, seen: new Set(), items: [] }; subs.push(sub); }
      sub.seen.add(tag.i); sub.items.push({ e, tag, k });
    });
    const at = new Map(), drop = new Set();
    for (const subs of groups.values()) subs.forEach((s, j) => {
      if (s.items.length !== s.n) return; // eksik parça: ham POLYFACE'ler olduğu gibi kalır (veri kaybı yok)
      const solid = solidFromGroup(s.items, j === 0);
      if (!solid) return;
      for (const x of s.items) drop.add(x.k);
      at.set(Math.min(...s.items.map((x) => x.k)), solid);
      count++;
    });
    return { at, drop };
  };
  const order = doc.order.slice();
  const { at, drop } = plan(order.map((id) => doc.items.get(id)?.e));
  if (drop.size) {
    for (const k of drop) { const it = doc.items.get(order[k]); if (it) doc.grid?.remove(it); doc.items.delete(order[k]); }
    doc.order = [];
    order.forEach((id, k) => { if (at.has(k)) doc._insert(at.get(k)); else if (!drop.has(k)) doc.order.push(id); });
  }
  const inArray = (arr) => {
    if (!Array.isArray(arr)) return;
    const { at: a2, drop: d2 } = plan(arr);
    if (!d2.size) return;
    const rest = [];
    arr.forEach((e, k) => { if (a2.has(k)) rest.push(a2.get(k)); else if (!d2.has(k)) rest.push(e); });
    arr.length = 0; arr.push(...rest);
  };
  for (const L of doc.layouts || []) inArray(L.entities);
  for (const b of doc.blocks?.values?.() || []) inArray(b?.entities);
  return count;
}
registerLoadHook((db, doc) => {
  const n = restoreSolids(db, doc);
  const H = getHost();
  if (n && H?.app?.message) setTimeout(() => H.app.message(tn('DXF: {n} katı (VSOLID) geri kuruldu', n)), 0);
});

// ---------------------------------------------------------------- belge işlemleri (geri alınabilir, tek adım)
const solidIds = (doc, ids) => ids.filter((id) => isSolid(doc.items.get(id)?.e));
const bodyIds = (doc, ids) => ids.filter((id) => isSolidLike(doc.items.get(id)?.e)); // ACIS katıları dahil
/** Zaman uyumsuz işlem sırasında işlenen değişti mi (nesne nesnesi değiştiyse ya da silindiyse) */
const snapshot = (doc, ids) => ids.map((id) => [id, doc.items.get(id)?.e]);
const stale = (doc, snap) => snap.some(([id, e]) => doc.items.get(id)?.e !== e);

/**
 * KATIEXTRUDE / EXTRUDE: profillerden ekstrüzyon katıları. taper: koniklik açısı (derece; pozitif: uçta daralır).
 * @returns {Promise<{ok, msg, ids}>}
 */
export async function extrudeCommand(doc, ids, h, { taper = 0, signal = null, delobj = getSysvar('DELOBJ', 3), segments = seg(), kernel = sharedKernel() } = {}) {
  if (!(Math.abs(+h) > 0)) return { ok: false, msg: t('KATIEXTRUDE: yükseklik sıfır olamaz'), ids: [] };
  const prof = ids.filter((id) => isSolidProfile(doc.items.get(id)?.e));
  if (!prof.length) return { ok: false, msg: t('KATIEXTRUDE: kapalı polyline, daire, elips ya da bölge (REGION) seçilmedi'), ids: [] };
  const snap = snapshot(doc, prof);
  const made = [], errs = [];
  for (const id of prof) {
    if (isAborted(signal)) return cancelled('KATIEXTRUDE');
    const e = doc.items.get(id)?.e;
    try { made.push({ id, e, r: checkedResult(await extrudeSolid(e, +h, { segments, kernel, signal, taper: ((+taper || 0) * Math.PI) / 180 })) }); } catch (err) { errs.push(String(err?.message || err)); }
  }
  if (isAborted(signal)) return cancelled('KATIEXTRUDE');
  if (stale(doc, snap)) return { ok: false, msg: t('KATIEXTRUDE: işlem sırasında çizim değişti — yeniden deneyin'), ids: [] };
  if (!made.length) return { ok: false, msg: t('KATIEXTRUDE: katı oluşturulamadı ({v})', { v: [...new Set(errs)].join('; ') }), ids: [] };
  const changes = [], out = [];
  for (const { id, e, r } of made) {
    const nid = newId();
    out.push(nid);
    changes.push({ id: nid, before: null, after: setAnalytic(makeSolidEntity(r.mesh, styleProps(e), { op: 'extrude', operands: [e.uid], params: { h: +h, ...(taper ? { taper: +taper } : {}) } }), r.exact || null) });
    if (delobj) changes.push({ id, before: clone(e), after: null });
  }
  doc.commit(`KATIEXTRUDE ${+h}`, changes);
  const vol = made.reduce((s, x) => s + (x.r.exact?.volume ?? x.r.volume), 0);
  return { ok: true, ids: out, msg: t('KATIEXTRUDE: {n} katı, toplam hacim {vol}{v}{v1}', { n: made.length, vol: f3(vol, 6), v: errs.length ? tn(' — {n} profil atlandı ({v})', errs.length, { v: [...new Set(errs)].join('; ') }) : '', v1: '' }) };
}

/**
 * DONDUR3B / REVOLVE: profilleri p0→p1 ekseni (XY) etrafında angleDeg derece döndürür.
 * @returns {Promise<{ok, msg, ids}>}
 */
export async function revolveCommand(doc, ids, p0, p1, angleDeg = 360, { signal = null, delobj = getSysvar('DELOBJ', 3), segments = seg(), kernel = sharedKernel() } = {}) {
  const ang = (+angleDeg * Math.PI) / 180;
  if (!(Math.abs(ang) > 1e-9)) return { ok: false, msg: t('DONDUR3B: açı sıfır olamaz'), ids: [] };
  if (!(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) > 0)) return { ok: false, msg: t('DONDUR3B: eksenin iki noktası aynı'), ids: [] };
  const prof = ids.filter((id) => isSolidProfile(doc.items.get(id)?.e));
  if (!prof.length) return { ok: false, msg: t('DONDUR3B: kapalı polyline, daire, elips ya da bölge (REGION) seçilmedi'), ids: [] };
  const snap = snapshot(doc, prof);
  const made = [], errs = [];
  for (const id of prof) {
    if (isAborted(signal)) return cancelled('DONDUR3B');
    const e = doc.items.get(id)?.e;
    try { made.push({ id, e, r: checkedResult(await revolveSolid(e, p0, p1, Math.max(-TAU, Math.min(TAU, ang)), { segments, kernel, signal })) }); } catch (err) { errs.push(String(err?.message || err)); }
  }
  if (isAborted(signal)) return cancelled('DONDUR3B');
  if (stale(doc, snap)) return { ok: false, msg: t('DONDUR3B: işlem sırasında çizim değişti — yeniden deneyin'), ids: [] };
  if (!made.length) return { ok: false, msg: t('DONDUR3B: katı oluşturulamadı ({v})', { v: [...new Set(errs)].join('; ') }), ids: [] };
  const changes = [], out = [];
  for (const { id, e, r } of made) {
    const nid = newId();
    out.push(nid);
    changes.push({ id: nid, before: null, after: setAnalytic(makeSolidEntity(r.mesh, styleProps(e), { op: 'revolve', operands: [e.uid], params: { p0: [p0[0], p0[1]], p1: [p1[0], p1[1]], angle: +angleDeg } }), r.exact || null) });
    if (delobj) changes.push({ id, before: clone(e), after: null });
  }
  doc.commit(`DONDUR3B ${+angleDeg}°`, changes);
  return { ok: true, ids: out, msg: t('DONDUR3B: {n} katı, toplam hacim {v}{v1}{v2}', { n: made.length, v: f3(made.reduce((s, x) => s + (x.r.exact?.volume ?? x.r.volume), 0), 6), v1: '', v2: errs.length ? tn(' — {n} profil atlandı ({v})', errs.length, { v: [...new Set(errs)].join('; ') }) : '' }) };
}

const OP_TR = { union: t('BİRLEŞİM'), subtract: t('ÇIKAR'), intersect: t('KESİŞİM') };
/**
 * Katı boolean'ı. union / intersect: ids'deki tüm katılar; subtract: ids (çıkarılacağı katılar; birden çoksa önce
 * birleştirilir) − subIds. İşlenenler silinir, sonuç ilk işlenenin katman/renginde tek katıdır.
 * @returns {Promise<{ok, msg, id?}>}
 */
export async function solidBooleanCommand(doc, kind, ids, subIds = [], { signal = null, kernel = sharedKernel(), engine: eng = engine() } = {}) {
  const A = bodyIds(doc, ids);
  const B = kind === 'subtract' ? bodyIds(doc, subIds).filter((id) => !A.includes(id)) : [];
  const name = OP_TR[kind] || kind;
  if (isAborted(signal)) return cancelled(name);
  if (kind === 'subtract') {
    if (!A.length) return { ok: false, msg: t('{name}: çıkarılacağı katı seçilmedi', { name }) };
    if (!B.length) return { ok: false, msg: t('{name}: çıkarılacak katı seçilmedi', { name }) };
  } else if (A.length < 2) return { ok: false, msg: t('{name}: en az iki katı (VSOLID) seçin', { name }) };
  const all = [...A, ...B];
  const snap = snapshot(doc, all);
  const src = all.map((id) => doc.items.get(id).e);
  let r, ents;
  try {
    ents = src.map((e) => solidOf(e));
    if (ents.some((e) => !checkClosed(solidMesh(e)).closed)) return { ok: false, msg: t('Katı su geçirmez değil (açık yüzey); işlem yapılamadı') };
    if (kind === 'subtract') {
      let base = A.length > 1 ? checkedResult(await booleanSolids('union', ents.slice(0, A.length), { engine: eng, kernel })).mesh : solidWorldMesh(ents[0]);
      if (isAborted(signal)) return cancelled(name);
      r = await kernel.run('boolean', { kind: 'subtract', meshes: [base, ...ents.slice(A.length).map((e) => solidWorldMesh(e))], engine: eng });
      base = null;
    } else r = await booleanSolids(kind, ents, { engine: eng, kernel });
    if (r?.mesh?.tri?.length) checkedResult(r);
  } catch (err) { if (isAborted(signal)) return cancelled(name); return { ok: false, msg: t('{name}: işlem başarısız — {message}', { name, message: err?.message || err }) }; }
  if (isAborted(signal)) return cancelled(name);
  if (stale(doc, snap)) return { ok: false, msg: t('{name}: işlem sırasında çizim değişti — yeniden deneyin', { name }) };
  if (!r?.mesh?.tri?.length) return { ok: false, msg: t('{name}: sonuç boş (katılar örtüşmüyor) — çizim değiştirilmedi', { name }) };
  const id = newId();
  const solid = makeSolidEntity(r.mesh, styleProps(ents[0]), { op: kind, operands: ents.map((e) => e.uid) });
  const changes = [{ id, before: null, after: solid }, ...all.map((x) => ({ id: x, before: clone(doc.items.get(x).e), after: null }))];
  doc.commit(t('Katı {name}', { name }), changes);
  // brep-solid-model (K-B6): ağ boolean'ı kesin B-rep'i taşıyamaz → sonuç ağ katısıdır, kullanıcıya bildirilir
  const brepDropped = ents.filter(hasBrep).length;
  return { ok: true, id, brepDropped, msg: t('{name}: {n} katı → 1 katı, hacim {volume}, {mesh} üçgen (çekirdek: {backend}){r}', { name, n: all.length, volume: f3(r.volume, 6), mesh: triCount(r.mesh), backend: r.backend, r: '' }) + (brepDropped ? brepDropNote(brepDropped) : '') + acisNote(src) };
}

/** Ağ boolean'ında düşen B-rep iletisi (OCCT komutuna yönlendirir) */
export const brepDropNote = (n) => tn(' — Uyarı: {n} katının kesin B-rep verisi düştü (ağ boolean\'ı); sonuç ağ katısıdır. Kesin işlemler için B-rep modülü: OCCT komutu.', n);

/** Atalet satırları (kesin ya da ağ değerleri) */
function inertiaLines(inertia, volume) {
  const L = [], p = { inertia };
  const s = inertiaSummary(inertia, volume);
  if (s) {
    const I = p.inertia;
    L.push(t('  Atalet momentleri (kütle merkezine göre, ρ = 1): Ixx {xx}, Iyy {yy}, Izz {zz}', { xx: f3(I[0], 4), yy: f3(I[4], 4), zz: f3(I[8], 4) }));
    // OCCT tensörünün köşe dışı terimleri −∫xy dV'dir (src/brep/massprop.js); atalet çarpımı olarak (AutoCAD MASSPROP
    // "Products of inertia" gibi) Pxy = ∫xy dV yazılır → işaret çevrilir (−0 yazılmasın diye `|| 0`)
    const P = (v) => -v || 0;
    L.push(t('  Atalet çarpımları: Ixy {xy}, Iyz {yz}, Izx {zx}', { xy: f3(P(I[1]), 4), yz: f3(P(I[5]), 4), zx: f3(P(I[2]), 4) }));
    L.push(t('  Asal momentler: {v}', { v: s.principal.map((v) => f3(v, 4)).join('; ') }));
    L.push(t('  Dönme yarıçapları: {v}', { v: s.gyration.map((v) => f3(v, 4)).join('; ') }));
  }
  return L;
}

/** B-rep'li katının kesin özellik satırları (p: {volume, area, centroid, inertia, bbox, source}) */
function exactLines(p, m) {
  const L = [p.source === 'analytic' ? t('Kesin (analitik):') : t('Kesin (B-rep, {src}):', { src: p.source === 'occt' ? t('OCCT ölçümü') : t('OCCT önbelleği') })];
  L.push(t('  Hacim: {v} (ağ: {m})', { v: f3(p.volume, 6), m: f3(m.volume, 6) }));
  L.push(p.area != null ? t('  Yüzey alanı: {v} (ağ: {m})', { v: f3(p.area, 6), m: f3(m.area, 6) }) : t('  Yüzey alanı: kesin değer bu dönüşümde önbellekten çıkarılamıyor (ağ: {m})', { m: f3(m.area, 6) }));
  if (p.centroid) L.push(t('  Kütle merkezi: {v}', { v: p.centroid.map((v) => f3(v, 4)).join('; ') }));
  L.push(...inertiaLines(p.inertia, p.volume));
  return L.join('\n');
}

/** ACIS katısının (3DSOLID / BODY) özellik metni; çözülemeyen katı nedeniyle bildirilir */
function acisText(e) {
  let p;
  try { p = acisProps(e); } catch (err) { return { volume: null, text: t('{type}: özellikler hesaplanamadı — {message}', { type: e.type, message: err?.message || err }) }; }
  const b = p.bbox;
  return { volume: p.volume, text: [
    t('{type} (ACIS katısı; eğri yüzlerde bağıl hata ~1e-4):', { type: e.type }),
    t('Hacim: {volume}\nYüzey alanı: {area}', { volume: f3(p.volume, 6), area: f3(p.area, 6) }),
    t('Sınır kutusu: X {v} – {v1}, Y {v2} – {v3}, Z {v4} – {v5}\n', { v: f3(b[0]), v1: f3(b[3]), v2: f3(b[1]), v3: f3(b[4]), v4: f3(b[2]), v5: f3(b[5]) }) + t('Kütle merkezi (birim yoğunluk): {v}\n', { v: p.centroid.map((v) => f3(v, 4)).join('; ') }).trimEnd(),
    ...inertiaLines(p.inertia, p.volume),
    ...(p.approx ? [tn('Uyarı: {n} kenar doğru parçasıyla yaklaşıldı; değerler sapabilir (ACISRAPOR)', p.approx)] : []),
  ].join('\n') };
}

/**
 * MASSPROP (katı): seçimdeki VSOLID'lerin özellikleri (metin) ya da null.
 * live: Map<id, kesin özellikler> — canlı OCCT ölçümü (solidMassPropsLive); yoksa B-rep önbelleği kullanılır.
 * @returns {string|null}
 */
export function solidMassProps(doc, ids, { live = null, needOcct = null } = {}) {
  const S = bodyIds(doc, ids);
  if (!S.length) return null;
  const parts = [];
  let V = 0, measured = 0;
  for (const [k, id] of S.entries()) {
    const e = doc.items.get(id).e;
    const title = S.length > 1 ? t('Katı {k}\n', { k: k + 1 }) : '';
    if (isAcisSolid(e)) {
      const a = acisText(e);
      if (a.volume != null) { V += a.volume; measured++; }
      parts.push(title + a.text);
      continue;
    }
    let i;
    try { i = solidInfo(e); } catch (err) { parts.push(title + t('{type}: özellikler hesaplanamadı — {message}', { type: e.type, message: err?.message || err })); continue; }
    if (!i.closed || !(i.volume > 0 && Number.isFinite(i.volume))) {
      parts.push(title + t('Yüzey alanı: {area}', { area: f3(i.area, 6) }) + '\n'
        + (i.closed ? t('Katı hacmi geçersiz') : t('Katı su geçirmez değil (açık yüzey); işlem yapılamadı')));
      continue;
    }
    measured++;
    V += i.volume;
    const b = i.bbox || [0, 0, 0, 0, 0, 0];
    let txt = t('{v}Hacim: {volume}\nYüzey alanı: {area}\n', { v: title, volume: f3(i.volume, 6), area: f3(i.area, 6) })
      + t('Sınır kutusu: X {v} – {v1}, Y {v2} – {v3}, Z {v4} – {v5}\n', { v: f3(b[0]), v1: f3(b[3]), v2: f3(b[1]), v3: f3(b[4]), v4: f3(b[2]), v5: f3(b[5]) })
      + t('Kütle merkezi (birim yoğunluk): {v}\n', { v: i.centroid.map((v) => f3(v, 4)).join('; ') })
      + t('Üçgen / köşe: {tris} / {verts} · su geçirmez: {v}', { tris: i.tris, verts: i.verts, v: i.closed ? t('evet') : t('HAYIR') });
    // brep-solid-model: kesin değerler (OCCT modülü yoksa önbellekten; eksik kalan değer için modül önerilir)
    const p = live?.get(id) || i.exact;
    if (p) txt += '\n' + exactLines(p, i.mesh);
    else if (i.brep === 'stale' || i.brep === 'bad') txt += '\n' + t('B-rep verisi bu ağa ait değil ya da okunamadı: ağ değerleri gösteriliyor.');
    else txt += '\n' + t('B-rep: yok (ağ katısı; değerler üçgen ağından)') + (i.closed ? '\n' + inertiaLines(i.mesh.inertia, i.mesh.volume).join('\n') : '');
    if (needOcct?.has(id)) txt += '\n' + t('Bu dönüşümde alan/atalet önbellekten çıkarılamıyor. Kesin değer için B-rep modülünü kurun: OCCT komutu.');
    parts.push(txt);
  }
  if (measured < S.length && S.length > 1) parts.unshift(t('Hacmi hesaplanan katılar: {n}/{total}', { n: measured, total: S.length }));
  if (S.length > 1 && measured) parts.unshift(t('Toplam ({n} katı; örtüşen hacim iki kez sayılır)\nHacim: {V}', { n: measured, V: f3(V, 6) }));
  return parts.join('\n\n');
}

/**
 * MASSPROP, OCCT'yi gerekirse kullanarak: önbellekteki kesin değer eksikse (ör. eşit olmayan ölçek) ve modül KURULUYSA
 * (indirme sorulmaz; yalnız yerel önbellekten yüklenir) dünya B-rep'i canlı ölçülür. Modül yoksa önbellek + ağ değerleri ve
 * OCCT komutuna yönlendiren not.
 * @returns {Promise<{text: string|null, needOcct: boolean}>}
 */
const wantsLive = (e) => { if (!hasBrep(e)) return false; const x = exactProps(e); return !x || x.area == null || !x.inertia; };
/** Seçimde önbellekten tam çıkarılamayan B-rep'li katı var mı (MASSPROP canlı ölçüm ister) */
export const massPropsWantLive = (doc, ids) => solidIds(doc, ids).some((id) => wantsLive(doc.items.get(id).e));

export async function solidMassPropsLive(doc, ids, { rt = getBrepRuntime() } = {}) {
  const S = solidIds(doc, ids);
  const want = S.filter((id) => wantsLive(doc.items.get(id).e));
  const live = new Map(), needOcct = new Set();
  if (want.length && rt) {
    const ok = rt.state === 'ready' || (await rt.tryEnsure({ interactive: false })).ok;
    for (const id of want) {
      const e = doc.items.get(id)?.e;
      if (ok) { try { live.set(id, await measureExact(rt, e)); continue; } catch { /* önbelleğe düş */ } }
      needOcct.add(id);
    }
  } else for (const id of want) needOcct.add(id);
  return { text: solidMassProps(doc, ids, { live, needOcct }), needOcct: needOcct.size > 0 };
}

/**
 * KATIBREP "B-rep sil": seçimdeki katıların B-rep alanlarını kaldırır (ağ katısı kalır; dosya küçülür). Tek geri alma adımı.
 * @returns {{ok, msg, n}}
 */
export function dropBrepCommand(doc, ids) {
  const S = solidIds(doc, ids).filter((id) => brepState(doc.items.get(id).e) !== 'none');
  if (!S.length) return { ok: false, n: 0, msg: t('KATIBREP: seçimde B-rep verili katı yok') };
  const changes = S.map((id) => { const e = doc.items.get(id).e; return { id, before: clone(e), after: dropBrep(clone(e)) }; });
  doc.commit(t('B-rep verisini sil'), changes);
  return { ok: true, n: S.length, msg: tn('KATIBREP: {n} katının B-rep verisi silindi (ağ katısı olarak kaldı)', S.length) };
}

/** KATIBREP özeti: seçim (yoksa bütün çizim) için B-rep sayımı metni */
export function brepSummaryText(doc, ids) {
  const list = (ids?.length ? solidIds(doc, ids) : solidIds(doc, doc.order)).map((id) => doc.items.get(id).e);
  const c = countBrep({ entities: list });
  const kb = (n) => (n / 1024).toLocaleString(numLocale(), { maximumFractionDigits: 1 });
  const L = [t('Katı: {n} · B-rep verili: {b} ({kb} KiB)', { n: c.solids, b: c.brep, kb: kb(c.bytes) })];
  if (c.stale || c.bad) L.push(t('Kullanılamayan B-rep: {n} (ağ değiştirilmiş ya da veri okunamıyor; ağ kullanılır)', { n: c.stale + c.bad }));
  const st = getBrepRuntime().status?.()?.state;
  L.push(st === 'ready' ? t('B-rep modülü (OCCT): yüklü') : t('B-rep modülü (OCCT): yüklü değil — katılar ağla çizilir, MASSPROP önbellekteki kesin değerleri kullanır. Kurmak için: OCCT komutu.'));
  return L.join('\n');
}

// ---------------------------------------------------------------- komutlar
registerCommand(['EXTRUDE', 'EXT', 'EXTR', 'KATIEXTRUDE', 'KATIEXT', 'KEXT', 'EXTRUDESOLID', 'KATIYUKSELT', 'KATIYÜKSELT'], 'solidExtrude');
registerCommand(['DONDUR3B', 'REVOLVE', 'REV', 'DÖNDÜR3B'], 'solidRevolve');
registerCommand(['KATIBIRLESIM', 'SOLIDUNION', 'KATIBİRLEŞİM'], 'solidUnion');
registerCommand(['KATICIKAR', 'SOLIDSUBTRACT', 'KATIÇIKAR'], 'solidSubtract');
registerCommand(['KATIKESISIM', 'SOLIDINTERSECT', 'KATIKESİŞİM'], 'solidIntersect');
registerMenuItem({ label: t('3B katı: Profili ekstrüzyonla katı yap (EXTRUDE)'), kbd: 'EXTRUDE', run: () => getHost().editor.run('EXTRUDE') });
registerMenuItem({ label: t('3B katı: Profili döndür (DONDUR3B / REVOLVE)'), kbd: 'REVOLVE', run: () => getHost().editor.run('REVOLVE') });
registerMenuItem({ label: t('3B katı: Birleşim (UNION)'), kbd: 'UNI', run: () => getHost().editor.run('KATIBIRLESIM') });
registerMenuItem({ label: t('3B katı: Fark (SUBTRACT)'), kbd: 'SU', run: () => getHost().editor.run('KATICIKAR') });
registerMenuItem({ label: t('3B katı: Kesişim (INTERSECT)'), kbd: 'IN', run: () => getHost().editor.run('KATIKESISIM') });
registerCommand(['KATIBREP', 'BREPBILGI', 'BREPBİLGİ', 'BREPINFO'], 'solidBrepInfo');
registerMenuItem({ label: t('3B katı: B-rep durumu (KATIBREP)'), kbd: 'KATIBREP', run: () => getHost().editor.run('KATIBREP') });

const report = (ed, r) => {
  if (r.ok) { ed.sel.clear(); for (const id of r.ids || (r.id != null ? [r.id] : [])) ed.sel.add(id); ed.selectionChanged(); }
  ed.app.message(r.msg, !r.ok);
};

/**
 * KATIEXTRUDE iki nokta yüksekliği (işaretli): büyüklük = iki nokta arası mesafe; yön = Z farkının işareti, Z farkı yoksa
 * (plan görünüşünde gösterilen noktalar) ikinci nokta birincinin altındaysa (dy < 0) aşağı (negatif), değilse yukarı.
 */
export function extrudeHeightFromPoints(p0, p1) {
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = (p1[2] || 0) - (p0[2] || 0);
  const d = Math.hypot(dx, dy, dz);
  const s = Math.abs(dz) > 1e-12 * Math.max(1, d) ? Math.sign(dz) : dy < 0 ? -1 : 1;
  return s * d;
}

export const KW_TAPER = { key: 'Taper', en: 'Taper angle', tr: 'kOniklik' };
export const KW_THICK = { key: 'tHickness', tr: 'Kalınlık', id: 'thickness' };
export const KW_MESH = { key: 'Mesh', en: 'Mesh faces', tr: 'yüz Ağı', id: 'mesh' };
// KATIEXTRUDE / EXTRUDE: seçili profiller → yükseklik (sayı ya da iki nokta) [Koniklik / Kalınlık / Ağ]
registerTool('solidExtrude', (ed) => {
  const doc = ed.doc;
  const ids = [...ed.sel].filter((id) => isSolidProfile(doc.items.get(id)?.e));
  const skipped = ed.sel.size - ids.length;
  if (!ids.length) {
    queueMicrotask(() => { ed.finishTool(); ed.app.message(t('KATIEXTRUDE: kapalı polyline, daire, elips ya da bölge (REGION) seçilmedi'), true); });
    return { prompt: 'KATIEXTRUDE' };
  }
  let p0 = null, taper = 0;
  const run = (h) => {
    if (!(Math.abs(h) > 1e-12)) { ed.app.message(t('KATIEXTRUDE: yükseklik sıfır olamaz'), true); ask(tq); return; }
    runSolidJob(ed, tq, 'KATIEXTRUDE', (signal) => extrudeCommand(doc, ids, h, { taper, signal }), report);
  };
  const ask = (tl) => {
    p0 = null;
    prompt(ed, tl, tn('Yükseklik yazın ya da iki nokta gösterin ({n} profil{v})', ids.length, { v: skipped ? t(', {skipped} uygun olmayan atlandı', { skipped }) : '' }) + (taper ? t(' · koniklik {a}°', { a: f3(taper) }) : ''), {
      title: 'KATIEXTRUDE', keywords: [KW_TAPER, KW_THICK, KW_MESH], inputKind: 'distance', points: true,
      onValue: run,
      onPoint: (p) => { p0 = p; prompt(ed, tl, t('İkinci nokta (yükseklik = iki nokta arası mesafe; aşağıdaki nokta: negatif)'), { title: 'KATIEXTRUDE', onPoint: (q) => run(extrudeHeightFromPoints(p, q)) }); },
      onKeyword: (id) => {
        if (id !== 'taper') { handOver(id); return; }
        prompt(ed, tl, t('Koniklik açısını belirtin (derece; pozitif: uçta daralır)'), {
          title: 'KATIEXTRUDE', inputKind: 'real', default: taper,
          onValue: (v) => { if (!(Math.abs(v) < 90)) { ed.app.message(t('Koniklik açısı −90° ile 90° arasında olmalı'), true); return true; } taper = v; ask(tl); return true; },
        });
      },
    });
  };
  // DXF 39 kalınlığı ve 3DFACE ağı seçenekleri eski araçtadır (src/ext/model3d.js)
  const handOver = (mode) => { const keep = ids.slice(); ed.finishTool(); ed.sel.clear(); for (const id of keep) ed.sel.add(id); ed.selectionChanged(); ed.run('EXTRUDEAG'); ed.tool?.onValue?.(mode === 'thickness' ? 'K' : 'A'); };
  const tq = promptTool(ed, {
    base: () => p0,
    start: ask,
    preview(ctx, r, c) {
      if (!p0) return;
      linePath(ctx, r, [p0, c]);
      drawLabel(ctx, r, c, `h = ${f3(extrudeHeightFromPoints(p0, c))} ${ed.unitName()}`);
    },
  });
  return tq;
}, { needsSel: true });

/** Nesneden dönme ekseni: çizgi ya da polyline'ın p'ye en yakın düz parçası; yön p'ye yakın uçtan uzak uca. [p0, p1] | null */
export function axisOf(e, p, tol = Infinity) {
  let best = null, bd = Infinity;
  const add = (a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
    if (!(L > 0)) return;
    const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)), d = Math.hypot(a[0] + k * dx - p[0], a[1] + k * dy - p[1]);
    if (d < bd) { bd = d; best = k <= 0.5 ? [a, b] : [b, a]; }
  };
  if (e?.type === 'LINE') add([e.startPoint.x, e.startPoint.y], [e.endPoint.x, e.endPoint.y]);
  else if (e?.type === 'LWPOLYLINE') {
    const s = ocsSign(e), V = e.vertices || [], n = V.length;
    for (let i = 0; i < (e.flag & 1 ? n : n - 1); i++) { const a = V[i], b = V[(i + 1) % n]; if (!a.bulge) add([a.x * s, a.y], [b.x * s, b.y]); }
  }
  return bd <= tol ? best : null; // yay parçasına tıklanmışsa eksen yok
}
// DONDUR3B: seçili profiller → eksen başlangıç/bitiş noktası (X / Y: etkin UCS ekseni; Nesne: çizgi) → açı (Enter: 360)
registerTool('solidRevolve', (ed) => {
  const doc = ed.doc;
  const ids = [...ed.sel].filter((id) => isSolidProfile(doc.items.get(id)?.e));
  const skipped = ed.sel.size - ids.length;
  if (!ids.length) {
    queueMicrotask(() => { ed.finishTool(); ed.app.message(t('DONDUR3B: kapalı polyline, daire, elips ya da bölge (REGION) seçilmedi'), true); });
    return { prompt: 'DONDUR3B' };
  }
  const o = { p0: null, p1: null, busy: false, object: false };
  const askObject = () => { o.object = true; ed.setPrompt(t('DONDUR3B — Eksen olacak çizgiyi ya da polyline\'ın düz parçasını seçin')); };
  const tq = {
    prompt: tn('DONDUR3B ({n} profil{v}) — Eksen başlangıç noktası [Nesne / X / Y: etkin UCS ekseni] <Nesne>', ids.length, { v: skipped ? t(', {skipped} uygun olmayan atlandı', { skipped }) : '' }),
    base: () => (o.p1 ? null : o.p0),
    onValue(s) {
      if (o.busy) return false;
      const u = s.trim().toLocaleUpperCase('tr-TR');
      if (!o.p0 && (u === 'X' || u === 'Y')) { o.object = false; o.p0 = ed.toW([0, 0]); const d = ed.rotU(u === 'X' ? [1, 0] : [0, 1]); o.p1 = [o.p0[0] + d[0], o.p0[1] + d[1]]; tq.askAngle(); return true; }
      if (!o.p0 && !o.object && ['N', 'NESNE', 'O', 'OBJECT', '_O', '_OBJECT'].includes(u)) { askObject(); return true; }
      if (o.p1) { const v = num(s); if (v == null) return false; tq.run(v); return true; }
      return false;
    },
    onPoint(p) {
      if (o.busy) return;
      if (o.object && !o.p1) {
        const a = axisOf(doc.items.get(pickType(ed, p, ['LINE', 'LWPOLYLINE']))?.e, p, ed.tol(8));
        if (!a) { ed.app.message(t('Burada uygun nesne yok'), true); return; }
        [o.p0, o.p1] = a; tq.askAngle(); return;
      }
      if (!o.p0) { o.p0 = [p[0], p[1]]; ed.setPrompt(t('DONDUR3B — Eksen bitiş noktası')); return; }
      if (!o.p1) {
        if (!(Math.hypot(p[0] - o.p0[0], p[1] - o.p0[1]) > 0)) { ed.app.message(t('DONDUR3B: eksenin iki noktası aynı olamaz'), true); return; }
        o.p1 = [p[0], p[1]]; tq.askAngle(); return;
      }
    },
    askAngle() { ed.setPrompt(t('DONDUR3B — Dönme açısı (derece, sağ el kuralı) <360>')); },
    finish() { if (o.p1 && !o.busy) tq.run(360); else if (!o.p0 && !o.object && !o.busy) askObject(); else if (!o.busy) ed.finishTool(t('DONDUR3B iptal edildi')); },
    run(deg) {
      o.busy = true;
      runSolidJob(ed, tq, 'DONDUR3B', (signal) => revolveCommand(doc, ids, o.p0, o.p1, deg, { signal }), report);
    },
    preview(ctx, r, c) { if (o.p0 && !o.p1) linePath(ctx, r, [o.p0, c]); },
  };
  return tq;
}, { needsSel: true });

async function runBoolean(ed, kind) {
  const doc = ed.doc;
  const sel = [...ed.sel];
  const start = (job) => runSolidJob(ed, null, OP_TR[kind], job, report);
  if (kind === 'subtract') {
    const from = bodyIds(doc, sel);
    if (!from.length) { ed.app.message(t('ÇIKAR: önce çıkarılacağı katıları seçin (seçimde VSOLID yok)'), true); return; }
    ed.sel.clear(); ed.selectionChanged();
    const sub = ed.askSelection ? await ed.askSelection(t('ÇIKAR — {n} katıdan çıkarılacak katıları seçin, ardından Enter (Esc: iptal)', { n: from.length })) : null;
    if (!sub) { ed.app.message(t('ÇIKAR iptal edildi')); return; }
    await start((signal) => solidBooleanCommand(doc, 'subtract', from, [...sub], { signal }));
  } else await start((signal) => solidBooleanCommand(doc, kind, sel, [], { signal }));
}
registerAction('solidUnion', (ed) => runBoolean(ed, 'union'), { needsSel: true });
registerAction('solidSubtract', (ed) => runBoolean(ed, 'subtract'), { needsSel: true });
registerAction('solidIntersect', (ed) => runBoolean(ed, 'intersect'), { needsSel: true });
// KATIBREP: B-rep durumu; seçimde B-rep'li katı varsa B-rep silme, her zaman OCCT komutuna bağlantı
registerAction('solidBrepInfo', (ed) => {
  const ids = [...ed.sel];
  const text = brepSummaryText(ed.doc, ids);
  const H = getHost();
  if (!H?.openDlg || !H.h) { ed.app.message(text.split('\n')[0]); return; }
  const { h } = H;
  const canDrop = solidIds(ed.doc, ids).some((id) => brepState(ed.doc.items.get(id).e) !== 'none');
  H.openDlg((fEl, resolve, close) => {
    fEl.append(h('h3', {}, t('Katı B-rep durumu')), h('pre', { style: 'white-space:pre-wrap;user-select:text' }, text),
      h('div', { class: 'row' },
        canDrop ? h('button', { class: 'btn', type: 'button', 'data-act': 'drop', onclick: () => { close(); const r = dropBrepCommand(ed.doc, ids); ed.app.message(r.msg, !r.ok); } }, t('Seçimin B-rep verisini sil')) : null,
        h('button', { class: 'btn', type: 'button', 'data-act': 'occt', onclick: () => { close(); getHost().editor.run('OCCT'); } }, t('B-rep modülü (OCCT)…')),
        h('button', { class: 'btn', type: 'button', onclick: () => close() }, t('Kapat'))));
  });
});

/**
 * UNION / SUBTRACT / INTERSECT / MASSPROP bölge eylemlerini (src/ext/region.js) katı farkında yapar: seçimde VSOLID varsa
 * katı işlemi, yoksa özgün bölge işlemi. Tüm eklentiler yüklendikten sonra (registerInit) bir kez sarılır.
 */
function showMassProps(ed, text, needOcct) {
  const H = getHost();
  if (H?.openDlg && H.h) {
    const { h } = H;
    H.openDlg((fEl, resolve, close) => {
      fEl.append(h('h3', {}, t('Kütle özellikleri (katı)')), h('pre', { style: 'white-space:pre-wrap;user-select:text;max-height:60vh;overflow:auto' }, text),
        h('div', { class: 'row' },
          needOcct ? h('button', { class: 'btn', type: 'button', 'data-act': 'occt', onclick: () => { close(); getHost().editor.run('OCCT'); } }, t('B-rep modülü (OCCT)…')) : null,
          h('button', { class: 'btn', type: 'button', onclick: () => close() }, t('Kapat'))));
    });
  } else ed.app.message(text.split('\n').slice(0, 2).join(' · '));
}

/** getRt: MASSPROP canlı ölçümünün çalışma zamanı (sınamada sahte rt verilir) */
export function wrapRegionActions({ getRt = getBrepRuntime } = {}) {
  const A = registry.actions;
  const wrap = (name, fn) => {
    const orig = A[name];
    if (!orig || orig._vsolid) return;
    const w = (ed, app) => (bodyIds(ed.doc, [...ed.sel]).length ? fn(ed, app) : orig(ed, app));
    w._vsolid = true;
    A[name] = w;
  };
  wrap('regunion', (ed) => runBoolean(ed, 'union'));
  wrap('regsubtract', (ed) => runBoolean(ed, 'subtract'));
  wrap('regintersect', (ed) => runBoolean(ed, 'intersect'));
  wrap('massprop', (ed) => {
    const ids = [...ed.sel];
    // canlı OCCT ölçümü yalnız önbellekteki kesin değer eksikse (çoğu durumda eşzamanlı, ağ/önbellek değerleriyle)
    if (!massPropsWantLive(ed.doc, ids)) { showMassProps(ed, solidMassProps(ed.doc, ids), false); return; }
    return solidMassPropsLive(ed.doc, ids, { rt: getRt() }).then((res) => showMassProps(ed, res.text, res.needOcct), () => showMassProps(ed, solidMassProps(ed.doc, ids), false));
  });
  // bölge eylemi yoksa (region.js yüklenmemiş) komut adları doğrudan katı eylemlerine bağlanır
  for (const [cmd, act] of [['UNION', 'solidUnion'], ['SUBTRACT', 'solidSubtract'], ['INTERSECT', 'solidIntersect']]) if (!registry.commands[cmd]) registerCommand([cmd], act);
}
registerInit(() => wrapRegionActions());

export { solidInfo, meshVolume, checkClosed, orientOutward };
