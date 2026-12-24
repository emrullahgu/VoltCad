// Açılamayan dosya için "ne yapmalı" metni: dosyanın ilk baytlarından nedeni ayırır (saf mantık, DOM yok).
import { t } from '../i18n.js';

/** Arabellek işçiye aktarılmadan önce alınır */
export const fileHead = (buffer) => ({ size: buffer?.byteLength || 0, bytes: new Uint8Array((buffer || new ArrayBuffer(0)).slice(0, 32)) });

/** @returns {string} kullanıcının yapabileceği iş */
export function openAdvice(name, head) {
  const ext = /\.([^.]+)$/.exec(String(name))?.[1]?.toLowerCase() || '';
  const s = String.fromCharCode(...(head?.bytes || []));
  if (!head?.size) return t('Dosya boş (0 bayt). Bulut klasöründeyse eşitlenmesini bekleyin ya da dosyayı yeniden alın; yanında .bak varsa onu deneyin.');
  if (/^\s*<(!doctype|html)/i.test(s)) return t('Dosyanın içeriği bir web sayfası: indirme yarım kalmış ya da oturum istemiş. Dosyayı yeniden indirin.');
  if (s.startsWith('PK')) return ext === 'vcad' ? t('Arşiv yarım kalmış olabilir: yanındaki .bak kopyasını deneyin.') : t('Dosya bir zip arşivi: önce arşivi çıkarın, içindeki çizimi açın.');
  if (ext === 'dwg') {
    const v = /^AC(\d{4})/.exec(s)?.[1];
    if (!v) return t('Dosya DWG içeriği taşımıyor (uzantısı değişmiş ya da bozulmuş). Dosyayı gönderenden yeniden isteyin.');
    if (+v < 1014) return t('Dosya R14 öncesi bir DWG sürümünde. AutoCAD ya da DWG dönüştürücüyle 2000 veya daha yeni sürüme kaydedip yeniden deneyin.');
    return t('AutoCAD\'de RECOVER ile onarıp DXF olarak kaydedin ve DXF dosyasını açın; yanında .bak varsa uzantısını .dwg yapıp deneyin.');
  }
  if (ext === 'vcad') return t('Yanındaki .bak kopyasını ya da DRAWINGRECOVERY ile otomatik kaydı deneyin.');
  return t('Dosyayı kaynak programdan yeniden DXF 2000 veya daha yeni sürümde kaydedin; yanında .bak varsa onu deneyin.');
}
