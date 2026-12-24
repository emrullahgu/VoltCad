// Çizim sekmeleri (Ü5.9) — saf liste mantığı (DOM yok; tests/u5-sekme.test.js). Arayüz: src/ext/filetabs.js
import { nameKey } from '../filename.js';

/** Yol karşılaştırma anahtarı: ayraç ve Unicode biçimi duyarsız; Windows yolunda büyük/küçük harf de duyarsız */
export function pathKey(p) {
  if (typeof p !== 'string' || !p) return '';
  const s = p.normalize('NFC').replace(/\\/g, '/');
  return /^([a-z]:\/|\/\/)/i.test(s) ? s.toLowerCase() : s;
}

/** Sıradaki / önceki sekme (sona gelince başa döner); tek sekmede aynı sekme */
export function neighbor(tabs, tab, step = 1) {
  const i = tabs.indexOf(tab), n = tabs.length;
  return i < 0 || !n ? tabs[0] || null : tabs[(i + step + n) % n];
}

/** Sekme kapanınca etkin olacak sekme: sağdaki, yoksa soldaki; başka sekme yoksa null */
export function afterClose(tabs, tab) {
  const i = tabs.indexOf(tab);
  return tabs[i + 1] || tabs[i - 1] || null;
}

/** Sekmeyi yeni sıraya taşır (yerinde); index: taşınan çıkarıldıktan sonraki yer. Değiştiyse true */
export function moveTab(tabs, tab, index) {
  const i = tabs.indexOf(tab);
  if (i < 0) return false;
  const j = Math.max(0, Math.min(tabs.length - 1, index));
  if (i === j) return false;
  tabs.splice(i, 1); tabs.splice(j, 0, tab);
  return true;
}

/** "Yeni çizim.dxf" → açık sekmelerde varsa "Yeni çizim 2.dxf", "Yeni çizim 3.dxf"… */
export function uniqueName(base, used) {
  const taken = new Set([...used].filter(Boolean).map(nameKey));
  if (!taken.has(nameKey(base))) return base;
  const m = /^(.*?)(\.[^.]+)?$/.exec(base);
  for (let n = 2; ; n++) { const c = `${m[1]} ${n}${m[2] || ''}`; if (!taken.has(nameKey(c))) return c; }
}

/** Aynı adlı sekmelerde üst klasör gösterilir: Map(sekme → etiket). info(tab) → {name, path} */
export function tabLabels(tabs, info) {
  const out = new Map(), groups = new Map();
  for (const x of tabs) { const { name } = info(x), k = nameKey(name || ''); out.set(x, name || ''); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    for (const x of g) { const { name, path } = info(x); const dir = path ? path.replace(/\\/g, '/').split('/').slice(-2, -1)[0] : ''; if (dir) out.set(x, `${name} (${dir})`); }
  }
  return out;
}

/**
 * Bellek uyarısı gerekli mi: açık çizimlerin toplam nesne sayısı ya da (varsa) tarayıcı bellek kullanımı eşiği geçti.
 * Çizim kendiliğinden kapatılmaz / boşaltılmaz (geri alma geçmişi ve kaydedilmemiş iş kaybolmasın).
 */
export const MEMORY_ITEMS = 1500000, MEMORY_TABS = 12;
export function memoryPressure({ items = [], used = 0, limit = 0 }) {
  if (items.length < 2) return null;
  if (limit > 0 && used / limit > 0.75) return 'heap';
  if (items.reduce((a, b) => a + b, 0) > MEMORY_ITEMS) return 'items';
  return items.length > MEMORY_TABS ? 'tabs' : null;
}

/**
 * Klavye kısayolu → 'next' | 'prev' | 'close' | 'new' | null.
 *   Masaüstü (AutoCAD): Ctrl+Tab / Ctrl+Shift+Tab, Ctrl+F6 / Ctrl+Shift+F6, Ctrl+F4, Ctrl+N
 *   Tarayıcı bu tuşları kendine ayırır (yüklü uygulama penceresinde bir kısmı gelir): Alt+PageDown / Alt+PageUp, Alt+W, Alt+N.
 *   AltGr (Ctrl+Alt) sayılmaz. macOS'ta Ctrl+Tab fiziksel Ctrl'dür; Ctrl+N yerine ⌘N.
 */
export function tabShortcut(e, { web = false, mac = false } = {}) {
  const k = e.key, ctrl = e.ctrlKey && !e.altKey && !e.metaKey, mod = ctrl || (mac && e.metaKey && !e.ctrlKey && !e.altKey);
  if (ctrl && (k === 'Tab' || k === 'F6')) return e.shiftKey ? 'prev' : 'next';
  if (e.shiftKey || e.repeat) return null;
  if (ctrl && k === 'F4') return 'close';
  if (mod && (e.code === 'KeyN' || String(k).toLowerCase() === 'n')) return 'new';
  const bareAlt = e.altKey && !e.ctrlKey && !e.metaKey;
  if (!web || !bareAlt) return null;
  if (k === 'PageDown') return 'next';
  if (k === 'PageUp') return 'prev';
  if (e.code === 'KeyW') return 'close';
  return e.code === 'KeyN' ? 'new' : null;
}
export const shortcutLabels = (web, mac = false) => (web ? { next: 'Alt+PageDown', prev: 'Alt+PageUp', close: 'Alt+W', new: 'Alt+N' } : { next: 'Ctrl+Tab', prev: 'Ctrl+Shift+Tab', close: 'Ctrl+F4', new: mac ? '⌘N' : 'Ctrl+N' });
