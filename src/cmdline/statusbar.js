// Ü1.9 — Durum çubuğu (AutoCAD düzeni): saf mantık, DOM yok. Ayrıntı: docs/features/context-menus.md
// Arayüz: src/ext/statusbar.js. Testler: tests/u1-menu.test.js.
//
//   STATUS_ITEMS                 AutoCAD sırasıyla durum çubuğu öğeleri (koordinat, ızgara, yakalama, DYN, Ortho, Polar,
//                                OTRACK, OSNAP, LWT, seçim döngüsü, grup seçimi, çalışma alanı, hızlı özellikler; VoltCAD'e özgü açık zemin en sonda)
//   orderStatus(keys)            var olan düğme anahtarlarını AutoCAD sırasına dizer (bilinmeyenler sonda, gelen sırayla)
//   loadStatusPrefs / saveStatusPrefs   özelleştirme menüsünde (☰) gizlenen öğeler; localStorage 'voltcad.statusbar'
//   osnapMenuModel(mask)         OSNAP düğmesi sağ tık listesi (AutoCAD sırası), işaretli olanlar OSMODE'da açık
//   toggleOsnapBit(mask, kind)   tek türü aç/kapat
import { N_ } from '../i18n.js';
import { OSMODE_BITS, SNAP_NAMES } from '../snaps.js';

export const STATUS_PREF_KEY = 'voltcad.statusbar';

/** AutoCAD durum çubuğu sırası. label: özelleştirme menüsündeki ad (N_: çevrilerek gösterilir) */
export const STATUS_ITEMS = Object.freeze([
  { id: 'coords', label: N_('Koordinatlar') },
  { id: 'grid', label: N_('Izgara') },
  { id: 'snap', label: N_('Yakalama modu') },
  { id: 'dyn', label: N_('Dinamik giriş') },
  { id: 'ortho', label: N_('Dik mod') },
  { id: 'polar', label: N_('Polar izleme') },
  { id: 'otrack', label: N_('Nesne yakalama izleme') },
  { id: 'osnap', label: N_('2B nesne yakalama') },
  { id: 'lwt', label: N_('Çizgi kalınlığı') },
  { id: 'cycle', label: N_('Seçim döngüsü') },
  { id: 'pick', label: N_('Grup seçimi') },
  { id: 'ws', label: N_('Çalışma alanı') },
  { id: 'qp', label: N_('Hızlı özellikler') },
  { id: 'bg', label: N_('Beyaz zemin') },
]);
const ORDER = new Map(STATUS_ITEMS.map((it, i) => [it.id, i]));

/** Düğme anahtarlarını AutoCAD sırasına dizer; listede olmayanlar (eklenti düğmeleri) sonda, geliş sırasıyla */
export function orderStatus(keys) {
  return [...keys].map((k, i) => [k, ORDER.has(k) ? ORDER.get(k) : 1000 + i]).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
}

/** Gizlenen öğeler. Varsayılan: hepsi görünür (AutoCAD'de gizli olan koordinat ve DYN, VoltCAD kullanıcıları için açık) */
export function loadStatusPrefs(storage = globalThis.localStorage) {
  try {
    const p = JSON.parse(storage?.getItem(STATUS_PREF_KEY) || '{}');
    const hidden = Array.isArray(p.hidden) ? p.hidden.filter((x) => typeof x === 'string' && x.length < 40).slice(0, 64) : [];
    return { hidden };
  } catch { return { hidden: [] }; }
}
export function saveStatusPrefs(prefs, storage = globalThis.localStorage) {
  try { storage?.setItem(STATUS_PREF_KEY, JSON.stringify({ hidden: [...new Set(prefs.hidden || [])] })); } catch { /* yok say */ }
}
export function isVisible(prefs, id) { return !(prefs?.hidden || []).includes(id); }
/** Öğeyi göster/gizle; yeni tercih nesnesi döner */
export function setVisible(prefs, id, on) {
  const hidden = new Set(prefs?.hidden || []);
  if (on) hidden.delete(id); else hidden.add(id);
  return { ...prefs, hidden: [...hidden] };
}

/** AutoCAD durum çubuğu OSNAP menüsü sırası */
export const OSNAP_MENU_ORDER = Object.freeze(['end', 'mid', 'center', 'gcen', 'node', 'quad', 'int', 'ext', 'ins', 'per', 'tan', 'nea', 'app', 'par']);

/** @returns {Array<{kind, label, bit, on}>} */
export function osnapMenuModel(mask) {
  const m = Number(mask) | 0;
  return OSNAP_MENU_ORDER.map((k) => ({ kind: k, label: SNAP_NAMES[k], bit: OSMODE_BITS[k], on: !!(m & OSMODE_BITS[k]) }));
}
export function toggleOsnapBit(mask, kind) {
  const b = OSMODE_BITS[kind] || 0;
  return ((Number(mask) | 0) ^ b) & 16383;
}
