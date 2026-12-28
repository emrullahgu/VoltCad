// Ortak BVH sorgu hizmeti (Dalga 3, bvhcommon): işçi protokolü (createBvhHandler) ve istemci (createBvhClient).
// İşçi giriş noktası: src/geom/bvhworker.js. Saf mantık (DOM yok); Node testlerinde işçi yoksa aynı işleyici ana iş
// parçacığında (satır içi) çalışır. Belge: docs/features/bvhcommon.md
//
// Protokol (tüm büyük veriler tipli dizidir ve transfer listesiyle kopyasız taşınır):
//   gelen {id, cmd:'build', key, positions, index?, ids?, opts?: {leafSize}, returnBVH?}
//         {id, cmd:'load', key, bvh}                     ana iş parçacığında kurulmuş BVH'yi önbelleğe koyar
//         {id, cmd:'raycast', key, rays: Float64Array(6k), opts?: {tmin, tmax, anyHit, side}}
//         {id, cmd:'closest', key, points: Float64Array(3k), opts?: {maxDist}}
//         {id, cmd:'plane', key, plane: {normal, point|constant}, opts?: {eps, weldTol}}
//         {id, cmd:'stats', key} | {id, cmd:'drop', key} | {id, cmd:'keys'}
//   giden {id, type:'done', result} | {id, type:'error', error: {name, message}}
//   Sonuçlar: raycast {t: Float64Array, tri: Int32Array, id: Int32Array}; closest {point: Float64Array(3k), dist: Float64Array,
//   tri, id: Int32Array}; plane {segments: Float64Array(6s), polylines: [{points: Float64Array(3n), closed, ids: Int32Array}],
//   closed, open, basis}; build {key, stats, bvh?}.
import { buildBVH, reviveBVH, raycastBatch, closestPoint, intersectPlane, bvhStats, bvhTransferables } from './bvh.js';
import { N_, t } from '../i18n.js';

// İşçide katalog yok: iletiler N_ ile işaretlenip Türkçe taşınır, istemci (ana iş parçacığı) gösterirken çevirir
const trMsg = (msg, params) => t(msg, params);

/** İletideki tipli dizileri Float64Array'e çevirir (dizi ya da tipli dizi kabul) */
const f64 = (a) => (a instanceof Float64Array ? a : Float64Array.from(a || []));

/**
 * İşçi ileti işleyicisi. post(msg, transfer) yanıtı gönderir. Önbellek: anahtar → BVH (işçi ömrü boyunca).
 * @param {(msg: object, transfer?: ArrayBuffer[]) => void} post
 */
export function createBvhHandler(post) {
  const cache = new Map();
  const need = (key) => {
    const B = cache.get(String(key));
    if (!B) throw new Error(`BVH bulunamadı: ${key}`);
    return B;
  };
  const handler = function onmessage(e) {
    const msg = e?.data ?? e ?? {};
    const { id, cmd } = msg;
    try {
      let result = null, transfer = [];
      switch (cmd) {
        case 'build': {
          const B = buildBVH(msg.positions, { index: msg.index || null, ids: msg.ids || null, leafSize: msg.opts?.leafSize ?? 4 });
          cache.set(String(msg.key), B);
          result = { key: String(msg.key), stats: bvhStats(B) };
          if (msg.returnBVH) {
            // ana iş parçacığına kopya gönderilir; işçinin önbelleği kendi tamponlarını korur
            const copy = structuredCloneBVH(B);
            result.bvh = copy;
            transfer = bvhTransferables(copy);
          }
          break;
        }
        case 'load': {
          const B = reviveBVH(msg.bvh);
          cache.set(String(msg.key), B);
          result = { key: String(msg.key), stats: bvhStats(B) };
          break;
        }
        case 'raycast': {
          const r = raycastBatch(need(msg.key), f64(msg.rays), msg.opts || {});
          result = r; transfer = [r.t.buffer, r.tri.buffer, r.id.buffer];
          break;
        }
        case 'closest': {
          const B = need(msg.key), P = f64(msg.points), k = Math.floor(P.length / 3);
          const point = new Float64Array(3 * k), dist = new Float64Array(k), tri = new Int32Array(k), oid = new Int32Array(k);
          for (let i = 0; i < k; i++) {
            const h = closestPoint(B, [P[3 * i], P[3 * i + 1], P[3 * i + 2]], msg.opts || {});
            if (!h) { point[3 * i] = point[3 * i + 1] = point[3 * i + 2] = NaN; dist[i] = Infinity; tri[i] = oid[i] = -1; continue; }
            point.set(h.point, 3 * i); dist[i] = h.dist; tri[i] = h.tri; oid[i] = h.id;
          }
          result = { point, dist, tri, id: oid }; transfer = [point.buffer, dist.buffer, tri.buffer, oid.buffer];
          break;
        }
        case 'plane': {
          const r = intersectPlane(need(msg.key), msg.plane, msg.opts || {});
          const polylines = r.polylines.map((p) => ({ points: Float64Array.from(p.points.flat()), closed: p.closed, ids: Int32Array.from(p.ids) }));
          result = { segments: r.segments, polylines, closed: r.closed, open: r.open, basis: r.basis };
          transfer = [r.segments.buffer, ...polylines.flatMap((p) => [p.points.buffer, p.ids.buffer])];
          break;
        }
        case 'stats': result = bvhStats(need(msg.key)); break;
        case 'drop': result = cache.delete(String(msg.key)); break;
        case 'keys': result = [...cache.keys()]; break;
        default: throw new Error(`Bilinmeyen BVH komutu: ${cmd}`);
      }
      post({ id, type: 'done', result }, transfer);
    } catch (err) {
      post({ id, type: 'error', error: { name: err?.name || 'Error', message: String(err?.message || err) } });
    }
  };
  handler.cache = cache;
  return handler;
}

/** Satır içi kip için iletinin bağımsız kopyası (structuredClone yoksa tipli diziler tek tek kopyalanır) */
function inlineCopy(msg) {
  if (typeof structuredClone === 'function') return structuredClone(msg);
  const o = { ...msg };
  for (const k of ['positions', 'index', 'ids', 'rays', 'points']) if (o[k] && typeof o[k].slice === 'function') o[k] = o[k].slice();
  if (o.bvh) o.bvh = structuredCloneBVH(o.bvh);
  return o;
}

/** BVH'nin bağımsız kopyası (tipli diziler kopyalanır) */
function structuredCloneBVH(B) {
  const o = { ...B };
  for (const k of ['tris', 'ids', 'order', 'bounds', 'left', 'right', 'start', 'count']) if (B[k]) o[k] = B[k].slice();
  delete o._weld;
  return o;
}

/**
 * BVH sorgu istemcisi: tarayıcı / Electron'da modül işçisi (src/geom/bvhworker.js), yoksa ana iş parçacığında aynı
 * işleyici (satır içi, bir sonraki görevde). Tüm yöntemler Promise döndürür.
 *   const C = createBvhClient();
 *   await C.build('sahne', positions);           // positions tamponu varsayılan olarak işçiye devredilir (transfer)
 *   const { t, id } = await C.raycast('sahne', rays);
 * Not: transfer:true ile gönderilen dizilerin tamponu çağıran tarafta boşalır (byteLength 0); satır içi kipte boşalmaz,
 * ancak ileti kopyalanır: her iki kipte de önbellek çağıranın tamponundan bağımsızdır.
 * İşçi çökerse bekleyen istekler hata ile reddedilir, istemci satır içi kipe geçer (önbellek yeniden kurulmalıdır).
 * @param {{worker?: boolean|'auto', WorkerImpl?: Function}} o WorkerImpl: test / özel ortam için Worker yapıcısı
 */
export function createBvhClient({ worker = 'auto', WorkerImpl = null } = {}) {
  let w = null, seq = 0, dead = false;
  const pending = new Map();
  const Impl = WorkerImpl || (typeof Worker !== 'undefined' ? Worker : null);
  if (worker !== false && Impl) {
    try {
      // Vite yalnız "new Worker(new URL(...), …)" kalıbını paketler; özel yapıcıya düz ad verilir
      w = WorkerImpl ? new WorkerImpl('bvhworker.js', { type: 'module', name: 'voltcad-bvh' })
        : new Worker(new URL('./bvhworker.js', import.meta.url), { type: 'module', name: 'voltcad-bvh' });
    } catch { w = null; }
  }
  const settle = (m) => {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.type === 'done') p.resolve(m.result);
    else { const err = new Error(trMsg(m.error?.message || N_('Görünürlük hesabında hata'))); err.name = m.error?.name || 'Error'; p.reject(err); }
  };
  let local = null;
  const inlineHandler = () => local || (local = createBvhHandler((msg) => settle(msg)));
  if (w) {
    w.onmessage = (e) => settle(e.data || {});
    w.onerror = (e) => {
      try { e?.preventDefault?.(); } catch { /* yok say */ }
      try { w?.terminate?.(); } catch { /* yok say */ }
      w = null;
      const list = [...pending.values()];
      pending.clear();
      for (const p of list) p.reject(new Error(trMsg(N_('Görünürlük hesabı yarıda kaldı; hesabı yeniden başlatın'))));
    };
  }
  function send(msg, transfer = []) {
    if (dead) return Promise.reject(new Error(trMsg(N_('Görünürlük hesabı kapatıldı'))));
    const id = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      const full = { ...msg, id };
      if (w) {
        try { w.postMessage(full, transfer); return; } catch (err) { pending.delete(id); reject(err); return; }
      }
      // satır içi kip işçi kipiyle aynı anlamı taşısın: ileti yapısal kopyayla verilir (postMessage gibi). Aksi halde
      // önbellekteki BVH çağıranın tamponunu paylaşır; çağıran tamponu yeniden kullanınca BVH sessizce bozulur.
      const data = inlineCopy(full);
      setTimeout(() => inlineHandler()({ data }), 0);
    });
  }
  const buf = (a, on) => (on && a && ArrayBuffer.isView(a) ? [a.buffer] : []);
  return {
    get mode() { return w ? 'worker' : 'inline'; },
    get pending() { return pending.size; },
    /** Ağ kurar ve anahtarla önbelleğe alır → {key, stats, bvh?} */
    build(key, positions, { index = null, ids = null, leafSize = 4, transfer = true, returnBVH = false } = {}) {
      return send({ cmd: 'build', key, positions, index, ids, opts: { leafSize }, returnBVH }, [...new Set([...buf(positions, transfer), ...buf(index, transfer), ...buf(ids, transfer)])]);
    },
    /** Ana iş parçacığında kurulmuş BVH'yi işçiye yükler (tamponlar devredilir) */
    load(key, bvh, { transfer = true } = {}) { return send({ cmd: 'load', key, bvh }, transfer ? bvhTransferables(bvh) : []); },
    raycast(key, rays, opts = {}, { transfer = true } = {}) { return send({ cmd: 'raycast', key, rays, opts }, buf(rays, transfer)); },
    closest(key, points, opts = {}, { transfer = true } = {}) { return send({ cmd: 'closest', key, points, opts }, buf(points, transfer)); },
    plane(key, plane, opts = {}) { return send({ cmd: 'plane', key, plane, opts }); },
    stats(key) { return send({ cmd: 'stats', key }); },
    drop(key) { return send({ cmd: 'drop', key }); },
    keys() { return send({ cmd: 'keys' }); },
    terminate() {
      dead = true;
      try { w?.terminate?.(); } catch { /* yok say */ }
      w = null;
      for (const p of pending.values()) p.reject(new Error(trMsg(N_('Görünürlük hesabı kapatıldı'))));
      pending.clear();
    },
  };
}
