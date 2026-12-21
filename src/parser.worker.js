// DWG/DXF ayrıştırma işçisi: libredwg (WASM) arayüzü kilitlenmeden arka planda çalışır.
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from './parsecore.js'; // ayrıştırma çekirdeği (testler de aynı yolu kullanır)
import { streamGeometry, stopGeometry, stopAllGeometry } from './perfworker.js'; // d2/perfworker: işçide tesselasyon + kutu + sınırlar

let libPromise = null;
function getLib() {
  // WASM yolu Vite tarafından (import.meta.url) çözülür
  if (!libPromise) libPromise = LibreDwg.create();
  return libPromise;
}

self.onmessage = async (ev) => {
  if (ev.data?.geomStop !== undefined) { stopGeometry(ev.data.geomStop, ev.data.force === true); return; } // d2/perfworker: ana taraf hazır
  const { id, name, buffer } = ev.data;
  if (id === 0) { getLib().catch(() => {}); return; } // önden yükleme
  stopAllGeometry(); // d2/perfworker: önceki açılışın süren geometri akışı (varsa) durur
  try {
    const lib = await getLib();
    const out = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, buffer);
    const geom = ev.data.geom | 0; // d2/perfworker: önce çizim, ardından (ana taraf onu açarken) parça parça geometri
    const ts = performance.now();
    self.postMessage({ id, ok: true, db: out, geom: geom ? 'pending' : undefined, geomMode: geom || undefined });
    if (geom) streamGeometry(id, out, (g, transfer) => self.postMessage({ id, geom: g }, transfer), { wait: geom === 2, ser: performance.now() - ts });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
