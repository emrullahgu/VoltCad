// Web görüntüleyici: DXF yama yazıcısı (src/dxf/patchwriter.js) ilk yüklemede inmez. Derleme (src/viewer/manifest.js
// VIEWER_IMPORTS) dosya uyumluluk raporunun, dxfpatch.js'in ve savedrawing.js'in içe aktarmasını buraya yönlendirir.
// Görüntüleyici yazmaz; yazıcıyı yalnız DOSYARAPORU kullanır (kayıtta neyin aynen korunacağı). Komut önce loadPatch()'i bekler
// (src/viewer/app.js). Belge kilitlidir, değişmez: durum görüntüsü açılışta değil, rapor istenince alınır.
let real = null;
let enabled = true;

/** Değiştirilebilir yükleyici (testler) */
export const loader = { load: () => import('../dxf/patchwriter.js') };

export const patchOptions = {
  get enabled() { return real ? real.patchOptions.enabled : enabled; },
  set enabled(v) { enabled = !!v; if (real) real.patchOptions.enabled = enabled; },
};
/** Görüntüleyicide kayıt yoktur: yazım raporu da olmaz */
export const lastPatchReport = null;
export const takeSnapshot = (doc) => (real ? real.takeSnapshot(doc) : null);
export const patchActive = (doc, opts) => (real ? real.patchActive(doc, opts) : false);
export const patchUnchanged = (doc, opts, known) => (real ? real.patchUnchanged(doc, opts, known) : new Set());

/** Yazıcıyı yükler ve açık DXF'in açılışta alınmamış durum görüntüsünü alır */
export async function loadPatch(doc) {
  if (!real) { const m = await loader.load(); m.patchOptions.enabled = enabled; real = m; }
  if (doc?._srcDxf && !doc._srcSnap) doc._srcSnap = real.takeSnapshot(doc);
}
