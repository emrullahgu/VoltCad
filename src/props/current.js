// R6 — Geçerli katman, geçerli renk ve yazı yüksekliği (CLAYER, CECOLOR, TEXTSIZE): çizimle açılır ve saklanır. DOM yok. Ayrıntı: docs/features/ozellikler.md
//   editor.currentLayer / currentColor (editor.js erişimcileri) her değişikliği belgeye not eder; dosya yazıcıları buradan okur.
//   Belge içeriği (toNative, doc.header) değişmez: yerinde DWG kaydı bozulmaz. Erişimci çizimi "değişti" yapmaz (açılış, sekme geçişi,
//   araçların geçici katmanı); kullanıcının seçimi pickCurrent ya da CLAYER / CECOLOR ile yapılır ve kapanışta sorulur.
import { fold } from '../layerstates.js';
import { colorOk } from './common.js';
import { registry as EXT } from '../ext-api.js';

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

/** TEXTSIZE: verilen yazı yüksekliği | null (verilmemiş: yükseklik görünüme göre seçilir) */
export const textSizeOf = (doc) => { const v = live.get(doc)?.textSize; return v > 0 && Number.isFinite(v) ? v : null; };
/** Şablonların dokunulmamış varsayılanı mı (metrik 2,5 / inç 0,2) */
export const isTemplateSize = (v) => v === 2.5 || v === 0.2;
/** Dosyadaki "TEXTSIZE'ı kullanıcı verdi" bilgisi: givenSize açılışta kullanılır, savedSize kaynak yamasında karşılaştırılır */
export function noteGivenSize(doc, v) { const n = v > 0 ? +v : null; noteCurrent(doc, 'givenSize', n); noteCurrent(doc, 'savedSize', n); }
/** Verilmiş TEXTSIZE şablon varsayılanına eşit ve dosyada bu bilgi yok: yalnız başlık karşılaştırması değişikliği göremez */
export const sizeNoteDue = (doc) => isTemplateSize(textSizeOf(doc)) && live.get(doc)?.savedSize !== textSizeOf(doc);
/** Dosyadaki TEXTSIZE. Şablon varsayılanı verilmiş yükseklik sayılmaz (görünüme göre seçim sürer); given: VoltCAD'in kaydettiği "kullanıcı verdi" bilgisi (src/uiddxf.js) */
const fileTextSize = (v, given) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && (!isTemplateSize(v) || v === given) ? v : null);
/** app.textHeight her değişimde belgeye not edilir (dosya yazıcıları belgeden okur) */
export function bindTextSize(app) {
  let v = app.textHeight ?? null;
  Object.defineProperty(app, 'textHeight', { configurable: true, enumerable: true, get: () => v, set(x) { v = x; noteCurrent(app.doc, 'textSize', x); } });
  return app;
}

/** Açılan çizimin geçerli katmanı, rengi ve yazı yüksekliği. src: {layer, color, textSize} (.vcad `current`) ya da DWG/DXF başlığı {CLAYER, CECOLOR} */
export function adoptCurrent(ed, doc, src) {
  const n = layerNamed(doc, src?.layer ?? src?.CLAYER), L = n && doc.layers.get(n), c = src?.color ?? src?.CECOLOR;
  // donuk ve dış referansa bağlı katman geçerli olamaz (AutoCAD)
  ed.currentLayer = L && !L.frozen && !n.includes('|') ? n : doc.layers.has('0') ? '0' : [...doc.layers.keys()][0];
  ed.currentColor = c != null && colorOk(c) ? c : 256;
  const s = Number(src?.textSize), c0 = live.get(doc), given = c0?.givenSize;
  if (c0) c0.givenSize = null; // yalnız bu açılış için
  if (ed.app) ed.app.textHeight = s > 0 && Number.isFinite(s) ? s : src ? fileTextSize(doc?._srcHdr?.TEXTSIZE ?? src.TEXTSIZE, given) : null;
  EXT.sideState?.accept(doc); // dosyadan gelen değer değişiklik değildir: açılan çizim adımsız ve kaydedilmiş kalır
}
/** .vcad'e yazılan alan. ed: düzenleyici ya da sekmenin saklanan durumu; app: textHeight alanını taşıyan nesne */
export const vcadCurrent = (ed, app = ed?.app) => ({ layer: ed?.currentLayer ?? '0', color: ed?.currentColor ?? 256, ...(app?.textHeight > 0 && { textSize: app.textHeight }) });
