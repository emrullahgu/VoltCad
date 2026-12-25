// R6 — Geçerli katman ve geçerli renk (CLAYER, CECOLOR): çizimle açılır ve saklanır. DOM yok. Ayrıntı: docs/features/ozellikler.md
//   editor.currentLayer / currentColor (editor.js erişimcileri) her değişikliği belgeye not eder; dosya yazıcıları buradan okur.
//   Belge içeriği (toNative, doc.header) değişmez: yerinde DWG kaydı bozulmaz. Erişimci çizimi "değişti" yapmaz (açılış, sekme geçişi,
//   araçların geçici katmanı); kullanıcının seçimi pickCurrent ya da CLAYER / CECOLOR ile yapılır ve kapanışta sorulur.
import { fold } from '../layerstates.js';
import { colorOk } from './common.js';

const live = new WeakMap(); // belge → {layer?, color?}
export function noteCurrent(doc, key, v) {
  if (!doc || typeof doc !== 'object') return;
  let c = live.get(doc);
  if (!c) live.set(doc, (c = {}));
  c[key] = v;
}
/** Kullanıcının geçerli katman / renk seçimi (key: 'currentLayer' | 'currentColor'): dosyaya yazıldığı için değişirse çizim kaydedilmemiş sayılır */
export function pickCurrent(ed, key, v) {
  const old = ed[key], d = ed.app?.doc || ed.doc;
  ed[key] = v;
  if (d && old !== v) d.dirty = true;
}
/** Belgedeki katman adı (harf duyarsız, dosyadaki yazımıyla) | null */
export function layerNamed(doc, name) {
  const s = String(name ?? '').trim();
  if (!s || !doc?.layers) return null;
  if (doc.layers.has(s)) return s;
  const f = fold(s);
  for (const k of doc.layers.keys()) if (fold(k) === f) return k;
  return null;
}
/** Geçerli katman: düzenleyicideki, yoksa dosyadan okunan (_srcHdr: .vcad'de saklanan kaynak başlığı); bilinmiyorsa null */
export const currentLayerOf = (doc) => layerNamed(doc, live.get(doc)?.layer ?? doc?.header?.CLAYER ?? doc?._srcHdr?.CLAYER);
/** Geçerli renk: 0–256 | '#rrggbb'; bilinmiyorsa null */
export function currentColorOf(doc) { const v = live.get(doc)?.color ?? doc?.header?.CECOLOR; return v != null && colorOk(v) ? v : null; }

/** Açılan çizimin geçerli katmanı ve rengi. src: {layer, color} (.vcad `current`) ya da DWG/DXF başlığı {CLAYER, CECOLOR} */
export function adoptCurrent(ed, doc, src) {
  const n = layerNamed(doc, src?.layer ?? src?.CLAYER), L = n && doc.layers.get(n), c = src?.color ?? src?.CECOLOR;
  // donuk ve dış referansa bağlı katman geçerli olamaz (AutoCAD)
  ed.currentLayer = L && !L.frozen && !n.includes('|') ? n : doc.layers.has('0') ? '0' : [...doc.layers.keys()][0];
  ed.currentColor = c != null && colorOk(c) ? c : 256;
}
/** .vcad'e yazılan alan. ed: düzenleyici ya da sekmenin saklanan durumu */
export const vcadCurrent = (ed) => ({ layer: ed?.currentLayer ?? '0', color: ed?.currentColor ?? 256 });
