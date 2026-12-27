// Sayı kutuları (<input type="number">) arayüz dilinin ondalık ayracını gösterir. Chromium ayracı işletim sisteminden alır; masaüstünde
// öğenin lang değerinden alması için pencere LangAttributeAwareFormControlUI ile açılır (electron/main.cjs). Tarayıcıda gösterim tarayıcınındır.
import { decimalSep } from '../i18n.js';

/** Kutunun lang değeri: noktalı dillerde 'en' (lang="ar" Arap rakamı gösterir, uygulama Latin rakam yazar); virgüllü dilde null, sayfanınki geçerlidir */
export const numLang = () => (decimalSep() === '.' ? 'en' : null);

/** Noktalı kutuya virgülle yazılan ya da yapıştırılan ondalık → noktalı metin; dokunulmayacaksa null. "1,234.5" gibi iki ayraçlı metin belirsizdir, değiştirilmez.
 *  Noktalı dilde bütün gelen "12,500" parseNum'daki gibi binliktir (12500), 12.5 olmaz */
export function dotDecimal(data, sep = decimalSep()) {
  if (decimalSep() === '.' && /^\s*[+-]?[1-9]\d{0,2},\d{3}\s*$/.test(data)) return data.replace(',', '');
  return sep === '.' && typeof data === 'string' && /^[^.,٫]*[,٫][^.,٫]*$/.test(data) ? data.replace(/[,٫]/, '.') : null;
}

/** Nokta gösteren kutu virgülü atar, "3,75" 375 olurdu: virgül yazılırken noktaya çevrilir (virgüllü kutu noktayı kendisi okur) */
export function installNumberInput(root, desktop) {
  // tarayıcıda kutunun ayracı bilinemez: ikisinden biri noktalıysa çevrilir (nokta her kutuda okunur)
  const sep = () => (decimalSep() === '.' || (!desktop && decimalSep(globalThis.navigator?.language || undefined) === '.') ? '.' : ',');
  root.addEventListener('beforeinput', (e) => {
    const s = e.target?.type === 'number' ? dotDecimal(e.data, sep()) : null;
    if (s == null) return;
    e.preventDefault();
    root.execCommand('insertText', false, s); // geri alma yığını ve input olayı korunur
  }, true);
}
