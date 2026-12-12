# LibreDWG yazma WASM'ı — çatal derleme betikleri (deneysel DWG R2000)

Bu dizin, VoltCAD'in **deneysel DWG yazma** özelliği (`DWGOUT` / `DWGKAYDET`, "Dışa aktar ▾ → DWG (deneysel, R2000)…")
için LibreDWG'nin DXF okuma + DWG yazma (`dxf_read_file` → `dwg_write_file`) yolunu içeren **ayrı ve değiştirilebilir**
bir WebAssembly modülü üretir. Uygulamanın okuma için kullandığı `@mlightcad/libredwg-web` paketi (yalnız okuma
bağlamaları) değiştirilmez; `package.json`'a yeni bağımlılık eklenmez.

| Dosya | Görev |
|---|---|
| `build.sh` | LibreDWG kaynağını etiketten (varsayılan `0.14`) indirir, `patches/*.patch` yamalarını sırayla uygular, emsdk (varsayılan 7.0.1) ile statik kitaplık + sarmalayıcıyı derler; çıktı `public/wasm/libredwg-write.{mjs,wasm}` + `libredwg-write.SOURCE.txt` |
| `patches/0001-voltcad-libredwg-0.14.patch` | LibreDWG 0.14 düzeltmeleri (blok entmode, MTEXT 40/41/46, hizalı yazı 11, yalnız uydurma noktalı SPLINE, ordinat X bayrağı, DXF okumada karesel `strlen`); ayrıntı yamanın başında ve `docs/features/dwgwrite.md` |
| `src/voltcad_dxf2dwg.c` | `vc_dxf2dwg(girdi, çıktı, günlük)`: `dxf2dwg --as r2000` ile aynı sıra; `vc_last_read_error`, `vc_last_write_error`, `vc_libredwg_version` |
| `verify.mjs` | Derlenen modülü VoltCAD fikstür çizimiyle sınar (öz denetim raporu + `.work/voltcad_fikstur_r2000.dwg`) |

## Derleme

```bash
bash tools/libredwg-web-build/build.sh    # emcc PATH'te yoksa emsdk'yi .work/ altına kurar
node tools/libredwg-web-build/verify.mjs  # çatal ile öz denetim; --js ile yerleşik JS yazıcı sınanır
```

Ortam: `LIBREDWG_REPO`, `LIBREDWG_TAG`, `EMSDK_VERSION`, `JOBS`. Betik CI'da çalıştırılmaz; derleme geliştiricinin kendi
makinesinde yapılır, sonuç dosyaları `public/wasm/` altına konur ve `libredwg-write.SOURCE.txt` güncellenir.
Depodaki derleme: LibreDWG 0.14 (commit `d9468ae9`) + `0001` yaması, emcc 7.0.1 — sha256 değerleri `SOURCE.txt` içinde.

## Modül sözleşmesi (src/dwg/pipeline.js `adaptFork` / `forkWrite`)

- ES modülü; `default` dışa aktarımı Emscripten modül fabrikasıdır (`createDxf2Dwg`). İşçi `.wasm` dosyasını kendisi
  getirip bir kez derler ve `instantiateWasm` ile her dönüşümde **yeni bir örnek** açar.
- Örnek `FS` (MEMFS), `ccall`, `UTF8ToString` ve `_vc_dxf2dwg` / `_vc_last_read_error` / `_vc_last_write_error` /
  `_vc_libredwg_version` sunar. (`adaptFork` ayrıca embind biçimini — `dxf_to_dwg(girdi, çıktı, 'R2000')` — kabul eder.)
- Hata kodu `>= 128` (`DWG_ERR_CRITICAL`) kritik sayılır; WASM çökmesi (ör. `RuntimeError: unreachable`) de hata olarak
  yakalanır. Bu durumda işçi yerleşik JS yazıcıya geçer (`DWGYAZICI = 0`) ya da hata verir (`DWGYAZICI = 2`).
- Dosyalar yoksa yerleşik JavaScript R2000 yazıcısı (`src/dwg/r2000.js`) kullanılır; her iki durumda da çıktı **okuma için
  kullanılan aynı LibreDWG WASM** ile yeniden okunup kaynak DXF ile karşılaştırılır.

## Lisans ve kaynak yayımlama (GPL-3.0-or-later)

- LibreDWG GNU GPL v3 veya sonrasıyla lisanslıdır; VoltCAD de GPL-3.0-or-later'dır. `public/wasm/libredwg-write.wasm`
  dağıtıldığından **karşılık gelen kaynak** (bu dizin, yama, sarmalayıcı ve `SOURCE.txt` içinde yazan LibreDWG
  etiketi/commit'i) aynı sürümle birlikte yayımlanır (GPL-3 §6).
- LibreDWG düzeltmeleri `patches/` altında upstream'e gönderilmeye hazır tutulur; kabul edilenler `LIBREDWG_TAG`
  güncellenerek yamadan çıkarılır.

## Dış doğrulama (el ile, CI dışı)

ODA File Converter / ODA SDK **paketlenmez ve dağıtılmaz**. Geliştirici isterse kendi makinesinde `verify.mjs`
çıktısındaki `.dwg` dosyasını ODA File Converter veya bir CAD yazılımıyla açarak el ile kontrol edebilir. Bu kontrol
otomatik testlerin parçası değildir.
