// "Sessiz" belge yükleme: geçerli çizim olmayan ikinci bir DWG/DXF'i (KARŞILAŞTIR karşı çizimi, PUBLISH'e eklenen çizim)
// genel yükleme kancalarını (registerLoadHook) ÇALIŞTIRMADAN yükler. O kancalar yüklenen belgeyi "geçerli çizim" sayar:
// standart denetimi izleme belgesi, dış başvuru çözümü, sayım tablosu, "DXF kayıpsızlığı / uyumluluğu" iletileri, son
// yükleme özetleri. Burada yalnız içeriği geri kuran saf işlevler çalışır (gerçek açılıştaki kanca sırasıyla:
// dxfcompat → dxfpass → region → vcad2). DOM yok.
import { registry } from './ext-api.js';
import { restoreFromDxf, parseXdataValues, voltcadXdata } from './dxfcompat.js';
import { applyPassthrough, tagsToXdataValues } from './dxfpass.js';
import { applyDxfUids } from './uiddxf.js';
import { loadTables, mergeXdataStyles } from './table/dxf.js';
import { rebuildProxies } from './proxy/display.js'; // Ü2.7

/** İçeriği geri kuran adımlar: [(db, doc) => void] */
export async function contentLoadSteps() {
  // bölge geri kurulumu eklenti modülünde; dinamik içe aktarım (main.js'teki eklenti yükleme sırası değişmesin)
  let restoreRegions = null;
  try { ({ restoreRegions } = await import('./ext/region.js')); } catch { /* bölge eklentisi yok */ }
  const voltcad = (doc) => (e, tags) => { // ext/dxfpass.js applyVoltcad ile aynı: VOLTCAD XDATA alanları nesneye
    const v = parseXdataValues(tagsToXdataValues(tags));
    for (const f of registry.xdataFields || []) if (v.has(f.key)) { try { f.set(e, v.get(f.key), doc); } catch { /* yok say */ } }
    for (const k of ['_circuit', '_circuitLabel', '_autoScale', '_state']) if (typeof v.get(k) === 'string') e[k] = v.get(k);
  };
  return [
    (db, doc) => restoreFromDxf(db, doc),
    (db, doc) => applyPassthrough(db, doc, { voltcad: voltcad(doc) }),
    (db, doc) => { loadTables(db, doc); mergeXdataStyles(doc); }, // r5/tablo
    (db, doc) => { rebuildProxies(doc); }, // Ü2.7: ham varlık taşıyan bloklar
    (db, doc) => restoreRegions?.(db, doc),
    (db, doc) => applyDxfUids(db, doc, (e) => voltcadXdata(e, false)),
  ];
}

/** doc.load, genel yükleme kancaları yerine verilen adımlarla (eşzamanlı; kanca listesi hemen geri konur) */
export function loadQuiet(doc, db, name, steps) {
  const saved = registry.loadHooks;
  registry.loadHooks = steps;
  try { doc.load(db, name); } finally { registry.loadHooks = saved; }
}
