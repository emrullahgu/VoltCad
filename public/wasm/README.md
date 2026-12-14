# public/wasm — ayrı, değiştirilebilir WASM modülleri

`libredwg-write.mjs` + `libredwg-write.wasm`: deneysel DWG (R2000) yazma için çatal LibreDWG 0.14 derlemesi
(GPL-3.0-or-later; yamalar, sarmalayıcı ve derleme betiği `tools/libredwg-web-build/`, kaynak bilgisi
`libredwg-write.SOURCE.txt`). Yalnız "DWG (deneysel)" kaydı seçildiğinde işçide yüklenir; ana pakete girmez.
Dosyalar silinir ya da yüklenemezse VoltCAD yerleşik JavaScript R2000 yazıcısını kullanır.
Yeniden derleme: `bash tools/libredwg-web-build/build.sh`. Ayrıntı: `docs/features/dwgwrite.md`.

`occt/<sürüm>/`: isteğe bağlı B-rep modülünün (occt-wasm, OCCT 8 Emscripten derlemesi) JS yapıştırıcısı (`occt-wasm.js`, Emscripten),
TypeScript cephesi (`index.js` ve yardımcıları; MIT OR Apache-2.0) ve lisans/kaynak dosyaları (`LICENSE_LGPL_21.txt`,
`OCCT_LGPL_EXCEPTION.txt`, `occt-wasm.SOURCE.txt` …). **WASM ikilisi burada değildir** (Dalga 4 K-B2): ilk kullanımda onayla
indirilir, SHA-256 ile doğrulanır ve kullanıcının makinesinde saklanır. Dosyalar `node tools/occt-kopyala.mjs` ile npm paketinden
değiştirilmeden kopyalanır; `--check` özetleri `src/brep/manifest.js` ile karşılaştırır. Electron'da `asarUnpack` ile diskte açık
durur. Ayrıntı: `docs/features/brep-runtime.md`.
