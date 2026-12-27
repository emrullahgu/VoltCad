// IFC içe aktarma (Dalga 3, ifcin): işçi protokolü (createIfcHandler) ve istemci (createIfcClient). Saf mantık (DOM yok).
// İşçi giriş noktası: src/ifc/worker.js. İşçi yoksa (Node testleri, eski ortam) aynı işleyici ana iş parçacığında ZAMAN
// DİLİMLİ çalışır: her ~16 ms'de olay döngüsüne döner, böylece büyük dosyada da arayüz donmaz. Belge: docs/features/ifcin.md §2
//
// Protokol:
//   gelen {id, cmd:'load', key, data: ArrayBuffer|Uint8Array|string, name?, opts?: {engine?: 'builtin'|'web-ifc', spaces3d?}}
//         {id, cmd:'cut', key, opts: {z, cats?, storey?, onlyStorey?}}
//         {id, cmd:'cancel', target} | {id, cmd:'drop', key} | {id, cmd:'keys'}
//   giden {id, type:'progress', p: {phase, frac}} (yalnız load)
//         {id, type:'done', result} | {id, type:'error', error: {name, message}}
//   load sonucu {key, summary, meshes: [{cat, color, positions: Float32Array (summary.origin'e göre, metre)}], engine, warnings}
//   cut sonucu  storeyCut çıktısı (src/ifc/model.js)
import { loadModelSteps, meshGroups, storeyCut } from './model.js';
import { webIfcGeometry, findWebIfc } from './webifc.js';
import { N_, t, interpolate } from '../i18n.js';

// İşçide katalog yok: iletiler N_ ile işaretlenip Türkçe taşınır, istemci (ana iş parçacığı) gösterirken çevirir
const trMsg = (msg, params) => t(msg, params);

/** STEP dosyası "END-ISO-10303-21;" ile biter; sonda yoksa dosya yarımdır (saf) */
export function isCut(data) {
  const tail = typeof data === 'string' ? data.slice(-4096) : new TextDecoder('latin1').decode(ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength).subarray(-4096) : new Uint8Array(data).subarray(-4096));
  return /\S/.test(tail) && !/END-ISO-10303-21\s*;/i.test(tail);
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const tick = () => new Promise((r) => setTimeout(r, 0));

/**
 * İleti işleyicisi. post(msg, transfer) yanıt gönderir. Önbellek: anahtar → işçi modeli (eleman ağlarıyla).
 * @param {(msg: object, transfer?: ArrayBuffer[]) => void} post
 * @param {{slice?: number}} o slice: zaman dilimi (ms); dilim sonunda olay döngüsüne dönülür
 */
export function createIfcHandler(post, { slice = 16, webIfc = findWebIfc } = {}) {
  const cache = new Map();
  const cancelled = new Set();
  const handler = async function onmessage(e) {
    const msg = e?.data ?? e ?? {};
    const { id, cmd } = msg;
    try {
      switch (cmd) {
        case 'load': {
          const warnings = [], warnMeta = [];
          const warn = (tpl, params) => { warnings.push(params ? interpolate(tpl, params) : tpl); warnMeta.push({ msg: tpl, params }); };
          let geometry = null, engine = 'builtin';
          const data = msg.data;
          if (msg.opts?.engine === 'web-ifc') {
            const mod = await webIfc();
            if (mod) {
              try {
                geometry = await webIfcGeometry(typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data.buffer ? data.buffer : data, data.byteOffset || 0, data.byteLength), mod);
                engine = 'web-ifc';
              } catch (err) { warn(N_('web-ifc geometrisi alınamadı ({err}); yerleşik değerlendirici kullanıldı'), { err: err.message }); }
            } else warn(N_('web-ifc bulunamadı (paketlenmedi); yerleşik değerlendirici kullanıldı'));
          }
          if (isCut(data)) warn(N_('Dosyanın sonu eksik (yarım kopyalanmış olabilir): model eksik yüklendi')); // r6
          const it = loadModelSteps(data, { name: msg.name || '', geometry });
          let t0 = now(), W;
          for (;;) {
            const r = it.next();
            if (r.done) { W = r.value; break; }
            if (now() - t0 > slice) {
              post({ id, type: 'progress', p: r.value });
              await tick();
              if (cancelled.has(id)) { cancelled.delete(id); throw Object.assign(new Error(N_('IFC yüklemesi iptal edildi')), { name: 'AbortError' }); }
              t0 = now();
            }
          }
          if (W.M.damaged) warn(N_('IFC dosyasında {n} bozuk kayıt var. Model eksik olabilir.'), { n: W.M.damaged });
          cache.set(String(msg.key), W);
          const meshes = meshGroups(W, { spaces: !!msg.opts?.spaces3d });
          post({ id, type: 'done', result: { key: String(msg.key), summary: W.summary, meshes, engine, warnings, _warnMeta: warnMeta } }, meshes.map((m) => m.positions.buffer));
          break;
        }
        case 'cut': {
          const W = cache.get(String(msg.key));
          if (!W) throw new Error(`IFC modeli bellekte yok: ${msg.key} (dosyayı yeniden yükleyin)`);
          post({ id, type: 'done', result: storeyCut(W, msg.opts || {}) });
          break;
        }
        case 'cancel': cancelled.add(msg.target); post({ id, type: 'done', result: true }); break;
        case 'drop': post({ id, type: 'done', result: cache.delete(String(msg.key)) }); break;
        case 'keys': post({ id, type: 'done', result: [...cache.keys()] }); break;
        default: throw new Error(`Bilinmeyen IFC komutu: ${cmd}`);
      }
    } catch (err) {
      post({ id, type: 'error', error: { name: err?.name || 'Error', message: err?.message || String(err) } });
    }
  };
  handler.cache = cache;
  return handler;
}

/**
 * İstemci. İşçi kullanılabiliyorsa işçide, değilse satır içi (zaman dilimli) çalışır.
 *   const C = createIfcClient();
 *   const { summary, meshes } = await C.load('m1', buffer, { onProgress: (p) => … });
 *   const cut = await C.cut('m1', { z: 1.0 });
 * Not: transfer:true (varsayılan) ile ArrayBuffer işçiye devredilir (çağıranda byteLength 0 olur).
 * @param {{worker?: boolean|'auto', WorkerImpl?: Function}} o
 */
export function createIfcClient({ worker = 'auto', WorkerImpl = null, slice = 16 } = {}) {
  let w = null, seq = 0, dead = false;
  const pending = new Map();
  const Impl = WorkerImpl || (typeof Worker !== 'undefined' ? Worker : null);
  if (worker !== false && Impl) {
    try {
      w = WorkerImpl ? new WorkerImpl('worker.js', { type: 'module', name: 'voltcad-ifc' })
        : new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: 'voltcad-ifc' });
    } catch { w = null; }
  }
  const settle = (m) => {
    const p = pending.get(m.id);
    if (!p) return;
    if (m.type === 'progress') { try { p.onProgress?.(m.p); } catch { /* yok say */ } return; }
    pending.delete(m.id);
    if (m.type === 'done') {
      const r = m.result;
      if (r && Array.isArray(r._warnMeta)) { r.warnings = r._warnMeta.map((w) => trMsg(w.msg, w.params)); delete r._warnMeta; }
      p.resolve(r);
    } else { const err = new Error(trMsg(m.error?.message || N_('IFC hatası'))); err.name = m.error?.name || 'Error'; p.reject(err); }
  };
  let local = null;
  const inline = () => local || (local = createIfcHandler((msg) => settle(msg), { slice }));
  if (w) {
    w.onmessage = (e) => settle(e.data || {});
    w.onerror = (e) => {
      try { e?.preventDefault?.(); } catch { /* yok say */ }
      try { w?.terminate?.(); } catch { /* yok say */ }
      w = null;
      const list = [...pending.values()];
      pending.clear();
      for (const p of list) p.reject(new Error(trMsg(N_('IFC arka plan işlemi durdu; dosya yeniden yüklenmeli'))));
    };
  }
  function send(msg, transfer = [], onProgress = null) {
    if (dead) return Promise.reject(new Error(trMsg(N_('IFC istemcisi kapatıldı'))));
    const id = ++seq;
    const pr = new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, onProgress });
      const full = { ...msg, id };
      if (w) { try { w.postMessage(full, transfer); } catch (err) { pending.delete(id); reject(err); } return; }
      setTimeout(() => inline()({ data: full }), 0);
    });
    pr.requestId = id;
    return pr;
  }
  return {
    get mode() { return w ? 'worker' : 'inline'; },
    get pending() { return pending.size; },
    /** IFC dosyasını yükler → {key, summary, meshes, engine, warnings}; dönen sözün requestId'si cancel için */
    load(key, data, { name = '', engine = 'builtin', spaces3d = false, onProgress = null, transfer = true } = {}) {
      const buf = data && typeof data !== 'string' ? (data.buffer && ArrayBuffer.isView(data) ? data.buffer : data) : null;
      return send({ cmd: 'load', key, data, name, opts: { engine, spaces3d } }, transfer && buf instanceof ArrayBuffer ? [buf] : [], onProgress);
    },
    cut(key, opts) { return send({ cmd: 'cut', key, opts }); },
    cancel(requestId) { return send({ cmd: 'cancel', target: requestId }); },
    drop(key) { return send({ cmd: 'drop', key }); },
    keys() { return send({ cmd: 'keys' }); },
    terminate() {
      dead = true;
      try { w?.terminate?.(); } catch { /* yok say */ }
      w = null;
      for (const p of pending.values()) p.reject(new Error(trMsg(N_('IFC istemcisi kapatıldı'))));
      pending.clear();
    },
  };
}
