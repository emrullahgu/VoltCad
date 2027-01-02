// Sayı kutuları (<input type="number">) arayüz dilinin ondalık ayracını gösterir. Chromium ayracı işletim sisteminden alır; masaüstünde
// öğenin lang değerinden alması için pencere LangAttributeAwareFormControlUI ile açılır (electron/main.cjs). Tarayıcıda gösterim tarayıcınındır.
import { decimalSep, groupSep, t } from '../i18n.js';

/** Kutunun lang değeri: noktalı dillerde 'en' (lang="ar" Arap rakamı gösterir, uygulama Latin rakam yazar); virgüllü dilde null, sayfanınki geçerlidir */
export const numLang = () => (decimalSep() === '.' ? 'en' : null);

/** Noktalı kutuya virgülle yazılan ya da yapıştırılan ondalık → noktalı metin; dokunulmayacaksa null. "1,234.5" gibi iki ayraçlı metin belirsizdir, değiştirilmez.
 *  Noktalı dilde bütün gelen "12,500" parseNum'daki gibi binliktir (12500), 12.5 olmaz */
export function dotDecimal(data, sep = decimalSep()) {
  if (decimalSep() === '.' && /^\s*[+-]?[1-9]\d{0,2},\d{3}\s*$/.test(data)) return data.replace(',', '');
  return sep === '.' && typeof data === 'string' && /^[^.,٫]*[,٫][^.,٫]*$/.test(data) ? data.replace(/[,٫]/, '.') : null;
}

/** Virgüllü kutuya bütün gelen binlikli metin → binliği atılmış metin ("1.250,5" → "1250,5"; kutu onu 1,2505 okurdu); belirsizse ("1.600") ya da ayraçsızsa null */
export function groupedText(data) {
  const s = typeof data === 'string' ? data.trim() : '';
  if (/^[+-]?\d{1,3}(\.\d{3})+,\d*$/.test(s) || /^[+-]?\d{1,3}(\.\d{3}){2,}$/.test(s)) return s.replace(/\./g, '');
  return /^[+-]?\d{1,3}(,\d{3})+\.\d+$/.test(s) ? s.replace(/,/g, '').replace('.', ',') : null;
}
/** Birimsiz katsayı ve yüzde alanlarının fiziksel üst sınırı (alan adı → max): bu kutuda "1.000" binlik değil ondalıktır (cos φ 1000, uk %4000 olmaz). Bilinmeyen alanda null */
const BOX_MAX = { cos: 1, cosphi: 1, pf: 1, eta: 1, ks: 1, UF: 2, MF: 1, kgBuried: 1, ksoil: 10, x: 10, uk: 100, limit: 100, limitLight: 100, limitSocket: 100, limitMotor: 100, limitTotal: 100, routeExtra: 100, extra: 1000, minLoad: 1000, maxLoad: 1000 };
export const boxMax = (k) => (Object.hasOwn(BOX_MAX, k) ? BOX_MAX[k] : null);
const GROUP = /^[+-]?[1-9]\d{0,2}\.\d{3}$/; // kutunun değeri (her dilde noktalı): "1.600"

/**
 * Nokta gösteren kutu virgülü atar, "3,75" 375 olurdu: virgül yazılırken noktaya çevrilir (virgüllü kutu noktayı kendisi okur).
 * Dilin binlik ayracıyla yazılan "1.600" kutuda 1,6 okunuyordu (1000 kat küçük, uyarısız): alandan çıkarken 1600 yazılır ve söylenir (say).
 * "1.250,5" ve "1.250.000" yazılırken binlik olduğu anlaşılınca ayraç atılır. Kutunun üst sınırı binliği dışlıyorsa ondalık kalır.
 */
export function installNumberInput(root, desktop, say = () => {}) {
  // tarayıcıda kutunun ayracı bilinemez: ikisinden biri noktalıysa çevrilir (nokta her kutuda okunur)
  const sep = () => (decimalSep() === '.' || (!desktop && decimalSep(globalThis.navigator?.language || undefined) === '.') ? '.' : ',');
  const marks = new WeakMap(); // kutu → {g: binlik ayracı yazıldı, many: binlik olduğu kesinleşti}
  const put = (e, s, all = false) => { e.preventDefault(); if (all) e.target.select?.(); root.execCommand('insertText', false, s); }; // geri alma yığını ve input olayı korunur
  const leave = (e) => {
    const el = e.target, m = marks.get(el), v = String(el.value ?? '');
    marks.delete(el);
    if (!m?.g || m.many || !GROUP.test(v)) return;
    const n = v.replace('.', '');
    if (el.max !== '' && el.max != null && +n > +el.max && +v <= +el.max) return;
    el.value = n;
    el.dispatchEvent(new Event('input', { bubbles: true })); // yazarken 1,6 ile yapılan hesap yenilenir; ardından change gelir
    const d = decimalSep(), g = groupSep(), [a, b] = v.split('.');
    say(t('"{yazilan}" binlik ayırıcıyla yazılmış sayıldı: {n}. Ondalık sayı istiyorsanız {ondalik} yazın.', { yazilan: a + g + b, n, ondalik: a + d + (b.replace(/0+$/, '') || '0') }));
  };
  const watch = (el) => { let m = marks.get(el); if (!m) { marks.set(el, (m = {})); el.addEventListener?.('change', leave, { capture: true, once: true }); } return m; };
  root.addEventListener('beforeinput', (e) => {
    const el = e.target, x = e.data;
    if (el?.type !== 'number' || typeof x !== 'string') return;
    const D = decimalSep(), G = groupSep(), v = String(el.value ?? '');
    if ((G === '.' || G === ',') && G !== D) {
      if (x === G) {
        const m = watch(el);
        if (m.many) { e.preventDefault(); return; }
        if (m.g && GROUP.test(v)) { m.many = true; put(e, v.replace('.', ''), true); return; } // "1.250." → binlik
        m.g = true;
      } else if (x === D && marks.get(el)?.g && GROUP.test(v)) { marks.get(el).many = true; put(e, v.replace('.', '') + sep(), true); return; } // "1.250," → binlik
      else if (x.includes(D)) { const m = marks.get(el); if (m && !v.includes('.') && !el.validity?.badInput) m.g = false; } else if (x.length > 1 && x.includes(G)) watch(el).g = true;
    }
    const s = dotDecimal(x, sep()) ?? (sep() === ',' ? groupedText(x) : null);
    if (s != null) put(e, s);
  }, true);
}

/** Değer yazılıp bitince fn: aynı değer yeniden yazılınca "change" olayı gelmez, bu yüzden yazma "input" ile izlenir; bitiş change, Enter ya da alandan çıkıştır (tuş başına çalışmaz) */
export function onRetyped(el, fn) {
  let typed = false;
  const done = () => { if (typed) { typed = false; fn(); } };
  el.addEventListener('input', () => { typed = true; });
  for (const ev of ['change', 'blur']) el.addEventListener(ev, done);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(); });
  return el;
}
