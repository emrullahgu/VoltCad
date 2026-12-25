// Açılamayan dosya için "ne yapmalı" metni: dosyanın ilk baytlarından nedeni ayırır (saf mantık, DOM yok).
import { t } from '../i18n.js';
import { drawingKind, notDrawingReason } from '../drawingkind.js';

/** Arabellek işçiye aktarılmadan önce alınır */
export const fileHead = (buffer) => ({ size: buffer?.byteLength || 0, bytes: new Uint8Array((buffer || new ArrayBuffer(0)).slice(0, 32)) });

const headText = (head) => String.fromCharCode(...(head?.bytes || [])).replace(/^\xEF\xBB\xBF/, '');
const isDxf = (s) => /^\s*(0|999)\r?\n/.test(s) || s.startsWith('AutoCAD Binary DXF');

/** Tanınmayan uzantı (.bak, .sv$, .dwt …): içerik açılabilir bir çizimse uzantının neye çevrileceği, değilse boş */
export function unsupportedAdvice(name, head) {
  const s = headText(head);
  if (/^AC\d{4}/.test(s)) return t('Dosyanın içeriği DWG: uzantısını .dwg yapıp yeniden açın.');
  if (isDxf(s)) return t('Dosyanın içeriği DXF: uzantısını .dxf yapıp yeniden açın.');
  if (/^\s*\{\s*"format"\s*:\s*"voltcad"/.test(s) || (s.startsWith('PK') && /\.vcad\.[^.]+$/i.test(name))) return t('Dosyanın içeriği VoltCAD projesi: uzantısını .vcad yapıp yeniden açın.');
  return '';
}

/** @returns {string} kullanıcının yapabileceği iş. err.code 'newer': dosya sağlam, program eski */
export function openAdvice(name, head, err = null) {
  if (err?.code === 'newer') return t('Dosya sağlam: programı güncelleyip (GUNCELLEME) yeniden açın.');
  const ext = /\.([^.]+)$/.exec(String(name))?.[1]?.toLowerCase() || '';
  const s = headText(head);
  if (!head?.size) return t('Dosya boş (0 bayt). Bulut klasöründeyse eşitlenmesini bekleyin ya da dosyayı yeniden alın; yanında .bak varsa onu deneyin.');
  if (/^\s*<(!doctype|html)/i.test(s)) return t('Dosyanın içeriği bir web sayfası: indirme yarım kalmış ya da oturum istemiş. Dosyayı yeniden indirin.');
  if (s.startsWith('PK')) return ext === 'vcad' ? t('Arşiv yarım kalmış olabilir: yanındaki .bak kopyasını deneyin.') : t('Dosya bir zip arşivi: önce arşivi çıkarın, içindeki çizimi açın.');
  const dwg = /^(?:AC(\d{4})|AC\d\.\d|MC0\.0)/.exec(s); // AC1.50 … AC2.10: R12 öncesi
  if ((ext === 'dxf' || ext === 'vcad') && dwg) return t('Dosyanın içeriği DWG: uzantısını .dwg yapıp yeniden açın.');
  if (ext === 'dwg' && isDxf(s)) return t('Dosyanın içeriği DXF: uzantısını .dxf yapıp yeniden açın.');
  if (ext === 'dwg') {
    const v = dwg && (dwg[1] || '0');
    if (!v) return t('Dosya DWG içeriği taşımıyor (uzantısı değişmiş ya da bozulmuş). Dosyayı gönderenden yeniden isteyin.');
    if (+v < 1014) return t('Dosya R14 öncesi bir DWG sürümünde. AutoCAD ya da DWG dönüştürücüyle 2000 veya daha yeni sürüme kaydedip yeniden deneyin.');
    return t('AutoCAD\'de RECOVER ile onarıp DXF olarak kaydedin ve DXF dosyasını açın; yanında .bak varsa KURTAR komutuyla açın.');
  }
  if (ext === 'vcad') return t('Yanındaki .bak kopyasını ya da DRAWINGRECOVERY ile otomatik kaydı deneyin.');
  return t('Dosyayı kaynak programdan yeniden DXF 2000 veya daha yeni sürümde kaydedin; yanında .bak varsa onu deneyin.');
}

/** Okuyucunun iletisi nedeni zaten söylüyorsa '' (boş dosya, başka tür, parola), değilse openAdvice. DWG / DXF'te uzantı değil içerik esastır */
export function failAdvice(name, head, err = null) {
  const dwgDxf = /\.(dwg|dxf)$/i.test(name), msg = err?.message, why = dwgDxf && head ? notDrawingReason(head.size ? head.bytes : new Uint8Array(0)) : '';
  if ((why && msg === t(why)) || msg === t('Çizim parolayla korunuyor. Parolayı AutoCAD içinde kaldırıp yeniden kaydedin, sonra açın.')) return '';
  return openAdvice(dwgDxf && head?.size ? 'x.' + drawingKind(head.bytes, name) : name, head, err);
}
