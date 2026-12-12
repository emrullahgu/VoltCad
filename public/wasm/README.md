# public/wasm — ayrı, değiştirilebilir WASM modülleri

`libredwg-write.mjs` + `libredwg-write.wasm`: deneysel DWG (R2000) yazma için çatal LibreDWG 0.14 derlemesi
(GPL-3.0-or-later; yamalar, sarmalayıcı ve derleme betiği `tools/libredwg-web-build/`, kaynak bilgisi
`libredwg-write.SOURCE.txt`). Yalnız "DWG (deneysel)" kaydı seçildiğinde işçide yüklenir; ana pakete girmez.
Dosyalar silinir ya da yüklenemezse VoltCAD yerleşik JavaScript R2000 yazıcısını kullanır.
Yeniden derleme: `bash tools/libredwg-web-build/build.sh`. Ayrıntı: `docs/features/dwgwrite.md`.
