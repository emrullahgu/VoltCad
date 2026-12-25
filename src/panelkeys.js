// Pano adıyla anahtarlanan proje verisi (project.ext.<bölüm>.panels[ad]): bara, ısıl hesap, yerleşim, sanal kablolama…
import { own } from './safeobj.js';

const stores = (project) => Object.values(project?.ext || {}).map((x) => x?.panels).filter((m) => m && typeof m === 'object' && !Array.isArray(m));

/** Pano yeniden adlandırıldı: ayarları yeni ada taşınır (yeni adın sahipsiz eski kaydı varsa yerini alır) */
export function renamePanelData(project, from, to) {
  if (!from || !to || from === to) return;
  for (const m of stores(project)) {
    const v = own(m, from);
    if (v === undefined) continue;
    delete m[from];
    Object.defineProperty(m, to, { value: v, enumerable: true, configurable: true, writable: true }); // "__proto__" adı da güvenli
  }
}
/** Pano silindi: ayarları da silinir (yoksa raporda sahipsiz kalır) */
export function dropPanelData(project, name) { for (const m of stores(project)) if (own(m, name) !== undefined) delete m[name]; }
