// Deneysel DWG (R2000) yazma işçisi — arayüz kilitlenmeden: DXF 2004 metni → DWG → aynı WASM ile yeniden okuma → fark raporu.
// Yazıcı seçimi (backend): 'auto' (çatal WASM varsa o, yoksa yerleşik JS), 'js', 'wasm'.
// Çatal WASM ayrı ve değiştirilebilir dosyadır: public/wasm/libredwg-write.mjs + .wasm (LibreDWG 0.14 + VoltCAD yamaları);
// yalnız ilk DWG kaydında indirilir, WebAssembly.Module bir kez derlenir ve her dönüşüm TEMİZ bir örnekte çalışır
// (LibreDWG'nin DXF okuyucusundaki küresel durum / bellek sonraki kayda taşınmaz). Dosya yoksa yerleşik JS yazıcı kullanılır.
// Derleme betikleri: tools/libredwg-web-build/. Ayrıntı: docs/features/dwgwrite.md
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { writeDwgFromDxf, adaptFork } from './dwg/pipeline.js';
import { saveInplace } from './dwg/inplace/save.js'; // Ü2.6: özgün DWG sürümüyle yerinde kayıt (+ LibreDWG doğrulaması)

let libPromise = null;
const getLib = () => (libPromise ||= LibreDwg.create());

const WASM_BASE = new URL(/* @vite-ignore */ '../wasm/', import.meta.url);
let forkPromise = null;
/** Çatal modülünü hazırla: {factory, module} ya da null (dosya yok / bozuk) */
function loadFork() {
  if (forkPromise) return forkPromise;
  forkPromise = (async () => {
    try {
      const r = await fetch(new URL('libredwg-write.wasm', WASM_BASE).href);
      if (!r.ok) return null;
      const buf = await r.arrayBuffer();
      const u8 = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
      if (u8.length < 4 || u8[0] !== 0 || u8[1] !== 0x61 || u8[2] !== 0x73 || u8[3] !== 0x6d) return null; // "\0asm" değil (ör. SPA geri dönüşü)
      const module = await WebAssembly.compile(buf);
      const mod = await import(/* @vite-ignore */ new URL('libredwg-write.mjs', WASM_BASE).href);
      const factory = mod.default || mod.createDxf2Dwg || mod.createModule;
      return typeof factory === 'function' ? { factory, module } : null;
    } catch (err) {
      console.warn('Çatal LibreDWG yazma WASM\'ı yüklenemedi:', err?.message || err);
      return null;
    }
  })();
  return forkPromise;
}

/** Her dönüşüm için temiz örnek */
async function freshFork(log) {
  const f = await loadFork();
  if (!f) return null;
  const M = await f.factory({
    print: (s) => { if (log.length < 200) log.push(String(s)); },
    printErr: (s) => { if (log.length < 200) log.push(String(s)); },
    instantiateWasm(imports, done) { WebAssembly.instantiate(f.module, imports).then((inst) => done(inst, f.module)); return {}; },
  });
  return adaptFork(M);
}

self.onmessage = async (ev) => {
  const { id, dxf, backend = 'auto', probe, lost } = ev.data || {};
  if (probe) { const f = await loadFork(); self.postMessage({ id, ok: true, probe: true, fork: !!f }); return; }
  if (ev.data?.inplace) { // Ü2.6: {src: Uint8Array, ops} → {ok, bytes, …} | {ok:false, stage, reason, problems}
    try {
      const lib = await getLib();
      const r = saveInplace(ev.data.inplace.src, ev.data.inplace.ops || [], { lib });
      if (r.ok) { const bytes = r.bytes.slice(); self.postMessage({ id, ok: true, inplace: { ...r, bytes } }, [bytes.buffer]); }
      else self.postMessage({ id, ok: true, inplace: r });
    } catch (err) { self.postMessage({ id, ok: true, inplace: { ok: false, stage: 'worker', reason: String(err?.message || err) } }); }
    return;
  }
  const log = [];
  try {
    const lib = await getLib();
    const fork = backend === 'js' ? null : await freshFork(log).catch(() => null);
    const res = writeDwgFromDxf(String(dxf || ''), { lib, fork, backend, dwgType: Dwg_File_Type.DWG, lost });
    const bytes = res.bytes.slice();
    self.postMessage({ id, ok: true, res: { ...res, bytes, log: log.slice(0, 50) } }, [bytes.buffer]);
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err), log: log.slice(0, 50) });
  }
};
