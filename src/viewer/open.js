// Dosya seçici, bırakma, PWA dosya ilişkilendirmesi ve hazır baytlar aynı açılış yolunu kullanır.
import { t } from '../i18n.js';
import { deviceBudget, readDevice } from '../mobile/budget.js';
import { platform } from '../platform.js';
import { VIEWER_OPEN_EXT } from './manifest.js';

export function canOpenInViewer(name) {
  const m = String(name ?? '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return !!m && VIEWER_OPEN_EXT.includes(m[1]);
}

export function createViewerOpen(host, device = readDevice({ nav: globalThis.navigator, platform: platform() })) {
  let opening = false;
  const open = async (file, openByType) => {
    const { name, buffer } = file;
    if (!canOpenInViewer(name)) {
      host.toast(t('Görüntüleyici yalnız DWG, DXF ve PDF açar: {name}', { name }), true);
      return false;
    }
    if (opening) {
      host.toast(t('Önceki dosyanın açılması sürüyor. Bitince tekrar deneyin.'), true);
      return false;
    }
    opening = true;
    try {
      // PDF, DWG/DXF işçisinin bellek denetiminden geçmez. Okumadan önce sıkıştırılmış dosyaya pay ayır.
      const bytes = buffer?.byteLength ?? file.size;
      if (bytes === 0) throw new Error(t('Dosya boş'));
      if (/\.pdf$/i.test(name) && bytes > deviceBudget(device).budgetMB * 1048576 / 4) {
        const ok = await host.confirm(t('Çok büyük dosya: {name}', { name }),
          t('Bu PDF açılırken bellek yetersiz kalabilir ve sekme kapanabilir.'), t('Yine de aç'));
        if (!ok) return false;
      }
      const data = buffer ?? await file.arrayBuffer();
      if (!data.byteLength) throw new Error(t('Dosya boş'));
      return await openByType(name, data);
    } catch (err) {
      host.toast(t('Dosya açılamadı: {message}', { message: err.message }), true);
      return false;
    } finally {
      opening = false;
    }
  };
  open.exts = VIEWER_OPEN_EXT; // paylaşım hedefi de aynı türleri alır (src/ext/pwafiles.js)
  return open;
}
