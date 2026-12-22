// Belge damgası — saf mantık, DOM yok. "Bu sonuç hâlâ geçerli çizime mi ait?" sorusunu yanıtlar (testler: tests/u8a-ext.test.js).
// Uygulamada CadDocument tek örnektir; dosya açmak aynı nesneye yükler ve 'load' yayar. Bu yüzden yalnız başvuru karşılaştırması
// yetmez: damga = belge başvurusu + o belgenin kaçıncı yüklemesi.
const state = new WeakMap(); // doc → {gen, fns}

function track(doc) {
  let s = state.get(doc);
  if (!s) {
    state.set(doc, (s = { gen: 0, fns: new Set() }));
    doc.on?.((kind) => { if (kind === 'load') { s.gen++; for (const f of s.fns) f(); } });
  }
  return s;
}
/** Geçerli belgenin damgası (belge yoksa null) */
export const docStamp = (doc) => (doc ? { doc, gen: track(doc).gen } : null);
/** Damga hâlâ bu belgeye (ve aynı yüklemeye) mi ait? */
export const stampValid = (st, doc) => !!(st && doc && st.doc === doc && st.gen === track(doc).gen);
/** Belgeye yeni içerik yüklenince çağrılır (aynı işlev bir kez kaydedilir) */
export const onDocLoad = (doc, fn) => { if (doc) track(doc).fns.add(fn); };
