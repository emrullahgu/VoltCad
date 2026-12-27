// Boş model alanlı çizimde kaydedilecek iş var mı — kurtarma kaydı (manager.js), .sv$ (ext/savesafe.js) ve sekmesiz yol (main.js) ortak kullanır.
// Model boş olsa da pafta, PLC kartı, IFC modeli, stil ya da "her şeyi sildim" bir iştir. Yeni açılıp dokunulmamış çizim için
// (bir modül yalnız dirty yazsa da) kayıt açılmaz: yükleme sonundaki içerik imzası saklanır ve onunla karşılaştırılır.
import { currentLayerOf, currentColorOf, textSizeOf } from '../props/current.js';

const START = new WeakMap(); // belge → dokunulmamış içeriğin imzası
const MAX_BLOCKS = 300; // büyük blok kitaplığı: imza tutulmaz, değişen çizim her durumda yazılır

// TIME sayaçları (docExt.time, src/ext/cmdparity.js) çizim açık durdukça ilerler: içerik değildir, imzaya girmez
// Geçerli katman, renk ve yazı yüksekliği belgenin içinde değildir ama dosyaya yazılır (CLAYER, CECOLOR, TEXTSIZE)
const sigOf = (doc) => { try { const n = doc.toNative({}); if (n.docExt) delete n.docExt.time; return JSON.stringify([n, currentLayerOf(doc), currentColorOf(doc), textSizeOf(doc)]); } catch { return null; } };

/** Belge yeni yüklendi / oluşturuldu: boşsa içeriğinin imzası alınır */
export function rememberStart(doc) {
  START.delete(doc);
  if (doc.items.size || doc.blocks?.size > MAX_BLOCKS) return;
  const s = sigOf(doc);
  if (s) START.set(doc, s);
}
/** Kaydedilmemiş çizimde korunacak içerik var mı. Bir kez dolu görülen çizim boşalınca da yazılır (silme de bir değişikliktir) */
export function hasWork(doc) {
  if (!doc) return false;
  if (doc.items.size) { START.delete(doc); return true; }
  const s = START.get(doc);
  if (s === undefined) return true;
  if (sigOf(doc) === s) return false;
  START.delete(doc);
  return true;
}
