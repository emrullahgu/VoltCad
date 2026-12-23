// Ü2.10a: dinamik blok örneğinin gösterilecek adı — saf mantık. AutoCAD parametresi değiştirilmiş örneği anonim bir blokla
// (*U12) çizer; kaynak bloğun adı doc._x2.eff içindedir (src/dxf/x2scan.js). Liste, metraj ve Özellikler kaynak adı gösterir.
import { keyOf } from './x2scan.js';
import { normHandle } from '../dxfident.js';

const x2Of = (doc) => doc?._x2 || doc?._model?._x2 || null; // pafta belgesi (document.js paperDoc) → model belgesi

/** Yükleme anındaki blok adı → bugünkü ad (yeniden adlandırıldıysa blok kaydı tutamacından); yoksa null */
export function currentBlockName(doc, name) {
  const k = keyOf(name);
  if (doc?.blocks?.has(name)) return name;
  let h = null;
  for (const n of doc?.blocks?.keys?.() || []) if (keyOf(n) === k) return n;
  for (const [q, n] of Object.entries(x2Of(doc)?.bh || {})) if (keyOf(n) === k) { h = q; break; }
  if (h) for (const [n, b] of doc.blocks) if (normHandle(b?.handle) === h) return n;
  return null;
}
/** Bloğun gösterilecek (etkin) adı: anonim dinamik blok örneğinde kaynak bloğun adı, değilse kendi adı */
export function effectiveBlockName(doc, name) {
  if (!String(name ?? '').startsWith('*')) return name;
  const e = x2Of(doc)?.eff?.[keyOf(name)];
  return e ? currentBlockName(doc, e) || e : name;
}
/** Blok dinamik mi: tanımın kendisi ya da örneği (VoltCAD parametreleri düzenlemez, veri korunur) */
export function dynamicBlockKind(doc, name) { const k = keyOf(name), x = x2Of(doc); return x?.eff?.[k] ? 'instance' : x?.dyn?.includes(k) ? 'definition' : null; }
