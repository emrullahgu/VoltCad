// DWG/DXF ayrıştırma işçisi: libredwg (WASM) arayüzü kilitlenmeden arka planda çalışır.
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing, parseErrorInfo } from './parsecore.js'; // ayrıştırma çekirdeği (testler de aynı yolu kullanır)
import { readProject } from './vcadrecover.js';
import { withMessageTrace } from './i18n.js';
import { streamGeometry, stopGeometry, stopAllGeometry } from './perfworker.js'; // d2/perfworker: işçide tesselasyon + kutu + sınırlar

let libPromise = null;
function getLib() {
  // WASM yolu Vite tarafından (import.meta.url) çözülür
  if (!libPromise) libPromise = LibreDwg.create();
  return libPromise;
}

// mobil-bellek (Dalga 4C): istek `reclaim: true` taşıyorsa, ayrıştırma ve geometri akışı bitip işçi boşta kalınca
// `{idle: true, id}` bildirilir. Ana taraftaki koruyucu (src/mobile/parserguard.js) arada yeni iş göndermediyse işçiyi
// sonlandırır: WASM belleği büyür ama küçülmez, ancak işçiyle birlikte geri verilir. Bayrak yoksa davranış değişmez.
let active = 0; // süren ayrıştırma + geometri akışı sayısı
function done(id, reclaim) {
  active--;
  if (reclaim && active === 0) self.postMessage({ id, idle: true });
}

self.onmessage = async (ev) => {
  if (ev.data?.geomStop !== undefined) { stopGeometry(ev.data.geomStop, ev.data.force === true); return; } // d2/perfworker: ana taraf hazır
  const { id, name, buffer } = ev.data;
  if (id === 0) { getLib().catch(() => {}); return; } // önden yükleme
  const reclaim = ev.data.reclaim === true;
  active++;
  stopAllGeometry(); // d2/perfworker: önceki açılışın süren geometri akışı (varsa) durur
  try {
    if (ev.data.project) {
      self.postMessage(withMessageTrace((m) => { // iletiler ana tarafta çevrilir (src/i18n.js unpackMessage)
        try { const pack = readProject(buffer); pack.warnings = pack.warnings.map((w) => m(w)); return { id, ok: true, pack }; } catch (err) {
          const e = m(String(err?.message || err)); return { id, ok: false, error: e.msg, params: e.params, code: err?.code };
        }
      }));
      return;
    }
    const lib = await getLib();
    const out = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, buffer, { viewer: ev.data.viewer === true });
    const geom = ev.data.geom | 0; // d2/perfworker: önce çizim, ardından (ana taraf onu açarken) parça parça geometri
    const ts = performance.now();
    self.postMessage({ id, ok: true, db: out, geom: geom ? 'pending' : undefined, geomMode: geom || undefined });
    if (geom) await streamGeometry(id, out, (g, transfer) => self.postMessage({ id, geom: g }, transfer), { wait: geom === 2, ser: performance.now() - ts });
  } catch (err) {
    const { fresh, text } = parseErrorInfo(err);
    if (fresh) { console.warn('Okuyucu', err); libPromise = null; } // Ü7: WASM kapanından sonra örnek güvenilmez; sonraki açılış yenisini kurar
    self.postMessage({ id, ok: false, error: text });
  } finally {
    done(id, reclaim);
  }
};
