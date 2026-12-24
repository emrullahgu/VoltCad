// Ü5.5 — Seçenekler penceresinin sistem değişkenleri: imleç, seçim kutusu, tekerlek, renkler, çizgi kalınlığı, çift tık.
// DOM yok. Tanım + saf yardımcılar; görüntüye uygulama src/ext/options.js. Ayrıntı: docs/features/options.md
//
// AutoCAD'de ortam (registry) ayarı olup sistem değişkeni olmayanlar VC önekiyle adlandırılır (VCMODELBG …).
// Renk değişkenleri '#rrggbb' ya da '' (otomatik: açık / koyu temaya göre) değerini alır.
import { SYSVARS } from '../sysvars.js';
import { t } from '../i18n.js';
import { isLightTheme, setLightTheme } from '../ui/theme.js';

const int = (init, extra, desc) => ({ type: 'int', scope: 'registry', init, ...extra, desc });
const onoff = (init, desc) => int(init, { values: [0, 1] }, desc);

/** '#abc', '#aabbcc', 'r,g,b' → '#aabbcc'; boş / otomatik → ''; geçersiz → null */
export function parseColor(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s || s === '.' || s === 'auto' || s === 'otomatik') return '';
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return '#' + [...s.slice(1)].map((c) => c + c).join('');
  const m = /^(\d{1,3})\s*[,;]\s*(\d{1,3})\s*[,;]\s*(\d{1,3})$/.exec(s);
  if (m && m.slice(1).every((x) => +x <= 255)) return '#' + m.slice(1).map((x) => (+x).toString(16).padStart(2, '0')).join('');
  return null;
}
const color = (name, desc) => ({
  type: 'string', scope: 'registry', init: '', desc, color: true,
  normalize: (v) => { const c = parseColor(v); if (c == null) throw new Error(t('{name}: #RRGGBB, R,G,B ya da boş (otomatik) bekleniyordu', { name })); return c; },
});

/** Çizgi kalınlığı değerleri (1/100 mm; ISO/ANSI dizisi) */
export const LINEWEIGHTS = Object.freeze([0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211]);

export const OPTION_SYSVARS = {
  CURSORSIZE: int(5, { min: 1, max: 100 }, t('Artı imlecin boyu (ekranın yüzdesi, 1–100; 100: tam ekran)')),
  CURSORTYPE: onoff(0, t('Çizim alanındaki imleç (0 artı imleç, 1 işletim sistemi oku)')),
  PICKBOX: int(3, { min: 0, max: 50 }, t('Seçim kutusunun yarı boyu (piksel, 0–50)')),
  ZOOMFACTOR: int(60, { min: 3, max: 100 }, t('Tekerleğin her adımındaki yakınlaştırma miktarı (3–100)')),
  ZOOMWHEEL: onoff(0, t('Tekerlek yönü (0: ileri yakınlaştırır, 1: ileri uzaklaştırır)')),
  MBUTTONPAN: onoff(1, t('Orta düğme (1: basılı tutup sürükleyince kaydırır, 0: CUI\'de atanan eylem)')),
  DBLCLKEDIT: onoff(1, t('Nesneye çift tıklayınca düzenle (0 kapalı, 1 açık)')),
  TRACKPATH: int(0, { min: 0, max: 3 }, t('Hizalama yolları: 0 tam ekran, 1 nesne izleme yolu yalnız imlece kadar, 2 polar yolu gizli, 3 ikisi')),
  LWDEFAULT: int(25, { values: [...LINEWEIGHTS] }, t('Varsayılan çizgi kalınlığı (1/100 mm)')),
  VCLWSCALE: int(100, { min: 25, max: 400 }, t('Çizgi kalınlığının ekrandaki ölçeği (%)')),
  INSUNITSDEFSOURCE: int(0, { min: 0, max: 20 }, t('Birimsiz blok ve kaynak çizim için varsayılan birim (INSUNITS kodu; 0: birimsiz)')),
  INSUNITSDEFTARGET: int(0, { min: 0, max: 20 }, t('Birimsiz hedef çizim için varsayılan birim (INSUNITS kodu; 0: birimsiz)')),
  STARTMODE: onoff(1, t('Açılışta başlangıç ekranını göster (0: boş çizimle başla)')),
  SELECTIONEFFECTCOLOR: int(0, { min: 0, max: 255 }, t('Seçim vurgusunun rengi (ACI; 0: varsayılan)')),
  VCMODELBG: color('VCMODELBG', t('Model alanı arka plan rengi (#RRGGBB; boş: temaya göre)')),
  VCPAPERBG: color('VCPAPERBG', t('Pafta kâğıdının rengi (#RRGGBB; boş: temaya göre)')),
  VCLAYOUTBG: color('VCLAYOUTBG', t('Pafta sekmesinde kâğıdın dışındaki alanın rengi (#RRGGBB; boş: temaya göre)')),
  VCCURSORCOLOR: color('VCCURSORCOLOR', t('Artı imlecin rengi (#RRGGBB; boş: arka plana göre)')),
  VCGRIDCOLOR: color('VCGRIDCOLOR', t('Izgara rengi (#RRGGBB; boş: arka plana göre)')),
  VCTRACKCOLOR: color('VCTRACKCOLOR', t('İzleme yolu ve AutoTrack rengi (#RRGGBB; boş: yeşil)')),
  VCUIFONT: int(100, { min: 80, max: 150 }, t('Arayüz yazı boyutu (%)')),
  VCCMDFONT: int(0, { min: 0, max: 24 }, t('Komut satırı yazı boyutu (piksel; 0: arayüzle aynı)')),
};
for (const [k, spec] of Object.entries(OPTION_SYSVARS)) if (!SYSVARS.has(k)) SYSVARS.define(k, { ...spec, default: spec.init });
if (!SYSVARS.has('LWDISPLAY')) {
  SYSVARS.define('LWDISPLAY', { // AutoCAD çizimde saklar; burada kullanıcı tercihidir (main.js voltcad.prefs.lwt)
    type: 'int', scope: 'registry', values: [0, 1], default: 0, desc: t('Çizgi kalınlıklarını göster (0 kapalı, 1 açık; durum çubuğunda LWT)'),
    get: (c) => (c.app?.renderer ? (c.app.renderer.showLw ? 1 : 0) : undefined),
    set: (v, c) => { const r = c.app?.renderer; if (r) { r.showLw = !!v; r.request?.(); } c.app?.onDraftingChange?.(); },
  });
}
if (!SYSVARS.has('COLORTHEME')) {
  SYSVARS.define('COLORTHEME', { // yalnız arayüz (AutoCAD); kalıcılık: src/ui/theme.js
    type: 'int', scope: 'registry', values: [0, 1], default: 0, desc: t('Arayüz teması (0 koyu, 1 açık)'),
    get: () => (isLightTheme() ? 1 : 0), set: (v) => setLightTheme(v),
  });
  SYSVARS.define('VCLIGHTBG', { // kalıcılık: main.js voltcad.prefs.dark
    type: 'int', scope: 'registry', values: [0, 1], default: 0, desc: t('Çizim alanı zemini (0 koyu, 1 beyaz)'),
    get: (c) => (c.app?.canvasBg ? (c.app.canvasBg.light ? 1 : 0) : undefined),
    set: (v, c) => { c.app?.canvasBg?.set(!!v); },
  });
}

const val = (n) => SYSVARS.get(n) ?? OPTION_SYSVARS[n].init;

/** Tıklama isabet payı (piksel): kutunun yarısı + 3 px pay. Varsayılan 3 → 6 px (Ü5.5 öncesi değer) */
export const pickPx = () => val('PICKBOX') + 3;

/** Tekerlek çarpanı: ZOOMFACTOR 60 = eski hız; kıstırma hareketinde yön (ZOOMWHEEL) değişmez */
export function wheelFactor(f, pinch = false, zf = val('ZOOMFACTOR'), rev = val('ZOOMWHEEL')) {
  const k = (zf / 60) * (rev && !pinch ? -1 : 1);
  return k === 1 ? f : f ** k;
}

/** Birimsiz (0) kaynak / hedef için INSUNITSDEF* karşılığı. Verilen birim doluysa aynen döner */
export const srcUnits = (u) => u || val('INSUNITSDEFSOURCE') || u;
export const dstUnits = (u) => u || val('INSUNITSDEFTARGET') || u;

/** Bağıl parlaklık 0,5'in altında mı: beyaz çizgi okunur (WCAG göreli parlaklığı; eşik iki kontrastın eşit olduğu 0,179) */
export function isDarkColor(hex) {
  const n = parseInt(String(hex).slice(1), 16);
  const f = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255) < 0.179;
}
