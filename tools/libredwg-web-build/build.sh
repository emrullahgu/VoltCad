#!/usr/bin/env bash
# VoltCAD — LibreDWG yazma destekli, AYRI ve DEĞİŞTİRİLEBİLİR WASM derlemesi (deneysel DWG R2000 yazma için).
# Çıktı: public/wasm/libredwg-write.mjs + public/wasm/libredwg-write.wasm + libredwg-write.SOURCE.txt
#        (ES modülü, default export = Emscripten modül fabrikası createDxf2Dwg; sözleşme: README.md).
# Gereksinim: git, bash, python3, autoconf/automake/libtool, make. emcc PATH'te yoksa emsdk klonlanıp kurulur.
# Lisans: LibreDWG ve bu betikler GPL-3.0-or-later. Derlenen WASM dağıtılırsa bu dizin (yama + sarmalayıcı) ve
# kullanılan LibreDWG etiketi/commit'i birlikte yayımlanmalıdır (GPL-3 §6). Ayrıntı: tools/libredwg-web-build/README.md
#
# Kullanım:  bash tools/libredwg-web-build/build.sh [çalışma_dizini]
#   Ortam: LIBREDWG_REPO (upstream), LIBREDWG_TAG (0.14), EMSDK_VERSION (7.0.1), JOBS (2)
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
WORK="${1:-$HERE/.work}"
LIBREDWG_REPO="${LIBREDWG_REPO:-https://github.com/LibreDWG/libredwg.git}"
LIBREDWG_TAG="${LIBREDWG_TAG:-0.14}"
EMSDK_VERSION="${EMSDK_VERSION:-7.0.1}"
JOBS="${JOBS:-2}"
OUT="$ROOT/public/wasm"
mkdir -p "$WORK" "$OUT"
WORK="$(cd "$WORK" && pwd)"

# 1) Emscripten
if ! command -v emcc > /dev/null 2>&1; then
  if [ ! -d "$WORK/emsdk" ]; then git clone --depth 1 https://github.com/emscripten-core/emsdk.git "$WORK/emsdk"; fi
  "$WORK/emsdk/emsdk" install "$EMSDK_VERSION"
  "$WORK/emsdk/emsdk" activate "$EMSDK_VERSION"
  # shellcheck disable=SC1091
  source "$WORK/emsdk/emsdk_env.sh"
fi
echo "emcc: $(emcc --version | head -1)"

# 2) LibreDWG kaynağı (kararlı sürüm etiketi) + VoltCAD yamaları (patches/*.patch, sırayla)
SRC="$WORK/libredwg-$LIBREDWG_TAG"
if [ ! -d "$SRC" ]; then
  git clone --depth 1 --branch "$LIBREDWG_TAG" "$LIBREDWG_REPO" "$SRC"
  git -C "$SRC" submodule update --init --depth 1
  for p in "$HERE"/patches/*.patch; do
    [ -e "$p" ] || continue
    git -C "$SRC" apply "$p" && echo "yama uygulandı: $(basename "$p")"
  done
fi
COMMIT="$(git -C "$SRC" rev-parse HEAD)"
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

# 5) Kaynak/lisans notu
{
  echo "libredwg-write.mjs / libredwg-write.wasm — VoltCAD çatal derlemesi (deneysel DWG R2000 yazma)"
  echo "LibreDWG: $LIBREDWG_REPO etiket $LIBREDWG_TAG commit $COMMIT (GPL-3.0-or-later)"
  echo "Yamalar: tools/libredwg-web-build/patches/ — sarmalayıcı: tools/libredwg-web-build/src/voltcad_dxf2dwg.c"
  echo "Derleme: tools/libredwg-web-build/build.sh — $(emcc --version | head -1)"
  echo "Tarih: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  ( cd "$OUT" && sha256sum libredwg-write.mjs libredwg-write.wasm 2>/dev/null || true )
} > "$OUT/libredwg-write.SOURCE.txt"
cat "$OUT/libredwg-write.SOURCE.txt"
echo "Doğrulama: node tools/libredwg-web-build/verify.mjs"
