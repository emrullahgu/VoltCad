// Arayüz teması (COLORTHEME: 0 koyu, 1 açık). Renkler: src/ui/theme.css · belge: docs/features/options.md
// Tema <html data-theme="light"> ile seçilir; tuval zemini ayrıdır (AÇIK ZEMİN düğmesi / VCLIGHTBG → body.light).
// Kayıt bu cihazdadır. Açılışta boot.js dil kataloğunu beklemeden applyTheme() çağırır.

export const THEME_KEY = 'voltcad.theme';
export const THEME_COLOR = Object.freeze({ dark: '#14171c', light: '#f3f5f8' }); // tarayıcı / PWA başlık çubuğu
const root = () => globalThis.document?.documentElement;

let light = false;
try { light = globalThis.localStorage?.getItem(THEME_KEY) === 'light'; } catch { /* depo kapalı: koyu */ }

export const isLightTheme = () => light;

/** Geçerli temayı sayfaya uygular */
export function applyTheme() {
  const r = root();
  if (!r) return;
  if (light) r.setAttribute('data-theme', 'light'); else r.removeAttribute?.('data-theme');
  globalThis.document.querySelector?.('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[light ? 'light' : 'dark']);
}

const listeners = new Set();
/** Tema değişince çağrılır (grafikler yeniden çizilsin) */
export function onThemeChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** Temayı değiştirir, saklar ve hemen uygular */
export function setLightTheme(v, save = true) {
  v = !!v;
  if (v === light) return;
  light = v;
  if (save) try { globalThis.localStorage?.setItem(THEME_KEY, v ? 'light' : 'dark'); } catch { /* yalnız bu oturum */ }
  applyTheme();
  for (const fn of listeners) fn(v);
}
// Başka VoltCAD penceresinde / sekmesinde değişen tema burada da geçerli olur
globalThis.addEventListener?.('storage', (e) => { if (e.key === THEME_KEY) setLightTheme(e.newValue === 'light', false); });
