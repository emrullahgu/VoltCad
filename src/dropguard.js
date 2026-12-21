// Ü0 güvenlik Y-1 (docs/arastirma/2026-12-21-urunlesme-plani.md §6): belge düzeyinde bırakma (drop) engeli.
// Tarayıcının varsayılan davranışı, işlenmeyen bir yere bırakılan dosyaya GEZİNMEKTİR: kenar çubuğuna bırakılan HTML/SVG
// masaüstünde file:// kökeninde açılıp preload köprüsüne erişebilirdi. Uygulamanın kendi bırakma alanları (tuval, palet)
// olayı zaten preventDefault ile işler; burada yalnız işlenmemiş bırakmalar durdurulur. Metin kutusuna düz metin
// sürüklemek (dosya değil) eskisi gibi çalışır. Ana süreçteki will-navigate kilidi (electron/security.cjs) ikinci settir.

/** Hedef düzenlenebilir alan mı (input / textarea / contenteditable) */
export function isEditable(el) {
  if (!el || typeof el !== 'object') return false;
  const tag = String(el.tagName || '').toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const ty = String(el.type || 'text').toLowerCase();
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'image', 'color', 'range', 'hidden'].includes(ty);
  }
  return !!el.isContentEditable;
}
/** Sürüklenen veri dosya ya da adres taşıyor mu (gezinmeye yol açanlar) */
export function carriesFiles(dt) {
  if (!dt) return false;
  try {
    const types = Array.from(dt.types || []);
    if (types.includes('Files') || types.includes('text/uri-list')) return true;
    return !!(dt.files && dt.files.length);
  } catch { return true; }
}
/**
 * Olay için karar: 'pass' (uygulama işledi ya da metin kutusuna metin) | 'block' (varsayılanı durdur, bırakma yok).
 * e: {defaultPrevented, target, dataTransfer}
 */
export function dropDecision(e) {
  if (!e || e.defaultPrevented) return 'pass';
  if (isEditable(e.target) && !carriesFiles(e.dataTransfer)) return 'pass';
  const tg = e.target;
  if (tg && String(tg.tagName || '').toUpperCase() === 'INPUT' && String(tg.type || '').toLowerCase() === 'file') return 'pass'; // dosya seçici: bırakılan dosya alana yazılır, gezinme yok
  return 'block';
}

/** Pencereye kurar (balon evresi: uygulamanın kendi işleyicileri önce çalışır). Dönüş: kaldırma işlevi. */
export function installDropGuard(win = typeof window !== 'undefined' ? window : null) {
  if (!win || typeof win.addEventListener !== 'function') return () => {};
  if (win.__vcDropGuard) return win.__vcDropGuard;
  const onOver = (e) => {
    if (dropDecision(e) !== 'block') return;
    e.preventDefault();
    try { if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'; } catch { /* salt okunur */ }
  };
  const onDrop = (e) => { if (dropDecision(e) === 'block') e.preventDefault(); };
  win.addEventListener('dragover', onOver, false);
  win.addEventListener('dragenter', onOver, false);
  win.addEventListener('drop', onDrop, false);
  const off = () => {
    win.removeEventListener('dragover', onOver, false);
    win.removeEventListener('dragenter', onOver, false);
    win.removeEventListener('drop', onDrop, false);
    win.__vcDropGuard = null;
  };
  win.__vcDropGuard = off;
  return off;
}
