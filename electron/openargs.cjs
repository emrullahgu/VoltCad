// İşletim sisteminin uygulamaya "bu dosyayı aç" diye verdiği yolların çözümlenmesi (ana süreç, Electron'dan bağımsız).
// - Windows / Linux .deb: dosya yolu komut satırı argümanı olarak gelir (ikinci örnekte 'second-instance' argv'si).
// - Linux AppImage (+ AppImageLauncher / Gear Lever / appimaged): masaüstü girdisi "AppRun --no-sandbox %U" olduğundan
//   argüman "file:///home/u/a.dwg" biçiminde bir adres olabilir → yerel yola çevrilir.
// - macOS: Finder çift tıklaması ve Dock'a bırakma 'open-file' olayıyla gelir (bkz. main.cjs), yine buradan süzülür.
const ASSOC_EXT = /\.(dwg|dxf|vcad|pdf|lsp|scr)$/i;

/** Tek bir argümanı açılabilir yerel yola çevirir; uygun değilse null. `toPath` file:// adresini yola çevirir. */
function openablePath(a, { exists, toPath }) {
  if (typeof a !== 'string' || !a) return null;
  let p = a;
  if (/^file:\/\//i.test(p)) {
    try { p = toPath(p); } catch { return null; }
    if (typeof p !== 'string' || !p) return null;
  }
  return ASSOC_EXT.test(p) && exists(p) ? p : null;
}

/** argv içindeki ilk açılabilir dosya. `skip`: uygulamanın kendi argümanları (paketli: 1, geliştirme: 2 — electron + betik). */
function fileFromArgv(argv, { skip, exists, toPath }) {
  if (!Array.isArray(argv)) return null;
  for (const a of argv.slice(skip)) {
    const p = openablePath(a, { exists, toPath });
    if (p) return p;
  }
  return null;
}

module.exports = { ASSOC_EXT, openablePath, fileFromArgv };
