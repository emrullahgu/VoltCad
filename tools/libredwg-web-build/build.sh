#!/usr/bin/env bash
# VoltCAD — LibreDWG yazma destekli, AYRI ve DEĞİŞTİRİLEBİLİR WASM derlemesi (deneysel DWG R2000 yazma için).
# Çıktı: public/wasm/libredwg-write.mjs + public/wasm/libredwg-write.wasm + libredwg-write.SOURCE.txt
#        (ES modülü, default export = Emscripten modül fabrikası createDxf2Dwg; sözleşme: README.md).
# Gereksinim: git, bash, python3, autoconf/automake/libtool, make. emcc PATH'te yoksa emsdk klonlanıp kurulur.
# Lisans: LibreDWG ve bu betikler GPL-3.0-or-later. Derlenen WASM dağıtılırsa bu dizin (yama + sarmalayıcı) ve
# kullanılan LibreDWG etiketi/commit'i birlikte yayımlanmalıdır (GPL-3 §6). Ayrıntı: tools/libredwg-web-build/README.md
#
# Kullanım:  bash tools/libredwg-web-build/build.sh [çalışma_dizini]
#   Ortam: LIBREDWG_REPO (upstream), LIBREDWG_TAG (0.14), LIBREDWG_COMMIT (etiketin beklenen tam commit'i),
#          EMSDK_REPO (upstream), EMSDK_VERSION (7.0.1), EMSDK_COMMIT (emsdk etiketinin beklenen tam commit'i),
#          EMSCRIPTEN_COMMIT (emcc --version'da beklenen commit), JOBS (2)
#   Sabitlenen değerler public/wasm/libredwg-write.SOURCE.txt'teki depodaki derlemeyle aynıdır; uyuşmazsa betik durur.
#   Etiket / sürüm değiştirilirse LIBREDWG_COMMIT, EMSDK_COMMIT ve EMSCRIPTEN_COMMIT de birlikte verilmelidir.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
WORK="${1:-$HERE/.work}"
LIBREDWG_REPO="${LIBREDWG_REPO:-https://github.com/LibreDWG/libredwg.git}"
LIBREDWG_TAG="${LIBREDWG_TAG:-0.14}"
LIBREDWG_COMMIT="${LIBREDWG_COMMIT:-d9468ae948b8f07a08efa756c19f8916052358c0}"
EMSDK_REPO="${EMSDK_REPO:-https://github.com/emscripten-core/emsdk.git}"
EMSDK_VERSION="${EMSDK_VERSION:-7.0.1}"
EMSDK_COMMIT="${EMSDK_COMMIT:-a7c808831a666cc903fedb906c171a718cd97341}"
EMSCRIPTEN_COMMIT="${EMSCRIPTEN_COMMIT:-ac0578743420bcbe9a4f77d0b6599c25f8d43702}"
JOBS="${JOBS:-2}"
OUT="$ROOT/public/wasm"
mkdir -p "$WORK" "$OUT"
WORK="$(cd "$WORK" && pwd)"

# 1) Emscripten
if ! command -v emcc > /dev/null 2>&1; then
  # emsdk betiği (ve kurduğu LLVM/binaryen) sürüm etiketinden alınır; commit doğrulanmadan çalıştırılmaz
  if [ ! -d "$WORK/emsdk" ]; then git clone --depth 1 --branch "$EMSDK_VERSION" "$EMSDK_REPO" "$WORK/emsdk"; fi
  EMSDK_GOT="$(git -C "$WORK/emsdk" rev-parse HEAD 2>/dev/null || echo yok)"
  if [ "$EMSDK_GOT" != "$EMSDK_COMMIT" ]; then
    echo "HATA: emsdk $EMSDK_VERSION commit'i $EMSDK_COMMIT bekleniyordu, bulunan: $EMSDK_GOT ($WORK/emsdk) — dizini silip yeniden çalıştırın" >&2
    exit 1
  fi
  "$WORK/emsdk/emsdk" install "$EMSDK_VERSION"
  "$WORK/emsdk/emsdk" activate "$EMSDK_VERSION"
  # shellcheck disable=SC1091
  source "$WORK/emsdk/emsdk_env.sh"
fi
EMCC_VERSION="$(emcc --version | head -1)"
echo "emcc: $EMCC_VERSION"
# Araç zinciri sabitlemesi: sürüm ve emscripten commit'i birebir tutmalı (PATH'teki hazır emcc dahil)
case "$EMCC_VERSION" in
  *" $EMSDK_VERSION ("*"$EMSCRIPTEN_COMMIT"*) ;;
  *) echo "HATA: emcc $EMSDK_VERSION ($EMSCRIPTEN_COMMIT) bekleniyordu, bulunan: $EMCC_VERSION" >&2; exit 1 ;;
esac

# 2) LibreDWG kaynağı (kararlı sürüm etiketi, commit doğrulanır) + VoltCAD yamaları (patches/*.patch, sırayla)
#    Kaynak geçici dizinde hazırlanır; yalnız TÜM yamalar uygulanınca "$SRC" adına taşınır ve işaret dosyası yazılır.
#    Böylece yarım kalmış / yaması uygulanamamış bir ağaç sonraki çalıştırmada yeniden kullanılmaz.
SRC="$WORK/libredwg-$LIBREDWG_TAG"
MARK="$SRC/.voltcad-patched"
if [ -d "$SRC" ] && [ ! -f "$MARK" ]; then
  echo "HATA: $SRC yamaları tamamlanmamış bir ağaç (işaret dosyası yok) — dizini silip yeniden çalıştırın" >&2
  exit 1
fi
if [ ! -d "$SRC" ]; then
  TMP_SRC="$SRC.tmp.$$"
  rm -rf "$TMP_SRC"
  trap 'rm -rf "$TMP_SRC"' EXIT
  git clone --depth 1 --branch "$LIBREDWG_TAG" "$LIBREDWG_REPO" "$TMP_SRC"
  GOT="$(git -C "$TMP_SRC" rev-parse HEAD)"
  if [ "$GOT" != "$LIBREDWG_COMMIT" ]; then
    echo "HATA: LibreDWG $LIBREDWG_TAG commit'i $LIBREDWG_COMMIT bekleniyordu, bulunan: $GOT" >&2
    exit 1
  fi
  git -C "$TMP_SRC" submodule update --init --depth 1
  PATCHES=""
  for p in "$HERE"/patches/*.patch; do
    [ -e "$p" ] || continue
    if ! git -C "$TMP_SRC" apply --check "$p" || ! git -C "$TMP_SRC" apply "$p"; then
      echo "HATA: yama uygulanamadı: $(basename "$p")" >&2
      exit 1
    fi
    echo "yama uygulandı: $(basename "$p")"
    PATCHES="$PATCHES $(basename "$p")"
  done
  echo "commit $GOT; yamalar:$PATCHES" > "$TMP_SRC/.voltcad-patched"
  mv "$TMP_SRC" "$SRC"
  trap - EXIT
fi
COMMIT="$(git -C "$SRC" rev-parse HEAD)"
if [ "$COMMIT" != "$LIBREDWG_COMMIT" ]; then
  echo "HATA: $SRC commit'i $COMMIT, beklenen $LIBREDWG_COMMIT — dizini silip yeniden çalıştırın" >&2
  exit 1
fi
echo "LibreDWG: $LIBREDWG_TAG ($COMMIT)"

# 3) Kitaplık (yalnız src/): JSON / Python / SWIG / belgeler kapalı; DXF okuma + DWG yazma açık
cd "$SRC"
[ -f configure ] || sh autogen.sh
if [ ! -f src/.libs/libredwg.a ]; then
  emconfigure ./configure --host=wasm32-unknown-emscripten \
    --disable-shared --enable-static --enable-release \
    --disable-bindings --disable-python --disable-docs --disable-json --disable-werror \
    CFLAGS="-O2 -DNDEBUG"
  emmake make -C src -j"$JOBS"
fi

# 4) Sarmalayıcı + bağlama: ES modülü, MEMFS, büyüyebilir bellek; yalnız dönüştürücü işlevleri dışa açılır
emcc -O2 -DVC_LIBREDWG_VERSION="\"$LIBREDWG_TAG\"" -I"$SRC/include" -I"$SRC/src" \
  "$HERE/src/voltcad_dxf2dwg.c" "$SRC/src/.libs/libredwg.a" \
  -o "$OUT/libredwg-write.mjs" \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createDxf2Dwg \
  -sENVIRONMENT=web,worker,node \
  -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=64MB -sMAXIMUM_MEMORY=2GB -sSTACK_SIZE=1MB \
  -sFILESYSTEM=1 -sEXIT_RUNTIME=0 \
  -sEXPORTED_FUNCTIONS=_vc_dxf2dwg,_vc_last_read_error,_vc_last_write_error,_vc_libredwg_version \
  -sEXPORTED_RUNTIME_METHODS=FS,ccall,UTF8ToString

# 5) Kaynak/lisans notu — özet üretilemezse betik başarısız olur (SOURCE.txt özetsiz yazılmaz)
if command -v sha256sum > /dev/null 2>&1; then SHA256="sha256sum"
elif command -v shasum > /dev/null 2>&1; then SHA256="shasum -a 256"
else echo "HATA: sha256sum / shasum bulunamadı" >&2; exit 1; fi
HASHES="$(cd "$OUT" && $SHA256 libredwg-write.mjs libredwg-write.wasm)"
[ -n "$HASHES" ] || { echo "HATA: SHA-256 özetleri üretilemedi" >&2; exit 1; }
{
  echo "libredwg-write.mjs / libredwg-write.wasm — VoltCAD çatal derlemesi (deneysel DWG R2000 yazma)"
  echo "LibreDWG: $LIBREDWG_REPO etiket $LIBREDWG_TAG commit $COMMIT (GPL-3.0-or-later)"
  echo "Yamalar: tools/libredwg-web-build/patches/ — sarmalayıcı: tools/libredwg-web-build/src/voltcad_dxf2dwg.c"
  echo "Derleme: tools/libredwg-web-build/build.sh — $EMCC_VERSION"
  echo "Tarih: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "$HASHES"
} > "$OUT/libredwg-write.SOURCE.txt.tmp"
mv "$OUT/libredwg-write.SOURCE.txt.tmp" "$OUT/libredwg-write.SOURCE.txt"
cat "$OUT/libredwg-write.SOURCE.txt"
echo "Doğrulama: node tools/libredwg-web-build/verify.mjs"
