// Ü4.3 (u4-plot): yazdırma cihazları — oluşturucu tarafı. Ayrıntı: docs/features/plot.md
// Cihaz kimlikleri (sayfa ayarı 'device' alanı):
//   'pdf'               VoltCAD PDF (vektörel dosya)
//   'svg'               VoltCAD SVG (vektörel dosya)
//   'system'            işletim sistemi yazdırma diyaloğu (masaüstü) / tarayıcı yazdırması (web)
//   'printer:<ad>'      sistem yazıcısı (yalnız masaüstü; Electron getPrintersAsync listesinden)
// Ağ erişimi yoktur; yazdırma yerel işletim sistemi kuyruğuna gider.
import { t } from '../i18n.js';
import { printHtml, isSafePlotSvg } from './svg.js';

export const FILE_DEVICES = Object.freeze(['pdf', 'svg']);

const desk = (env) => (env && env.desktop) || (typeof window !== 'undefined' ? window.desktop : null);

/** Sistem yazıcıları (masaüstü). Web'de / hata durumunda boş dizi. */
export async function systemPrinters(env) {
  const d = desk(env);
  if (!d?.isDesktop || typeof d.call !== 'function') return [];
  try { const l = await d.call('plot', 'printers', null); return Array.isArray(l) ? l : []; } catch { return []; }
}

/** Cihaz listesi: [{id, label, kind: 'file'|'system'|'printer', isDefault?}] */
export async function deviceList(env) {
  const list = [
    { id: 'pdf', label: t('VoltCAD PDF (vektörel dosya)'), kind: 'file' },
    { id: 'svg', label: t('VoltCAD SVG (vektörel dosya)'), kind: 'file' },
    { id: 'system', label: desk(env)?.isDesktop ? t('Sistem yazdırma diyaloğu') : t('Tarayıcı ile yazdır'), kind: 'system' },
  ];
  for (const p of await systemPrinters(env)) {
    if (!p?.name) continue;
    list.push({ id: 'printer:' + p.name, label: (p.displayName || p.name) + (p.isDefault ? t(' (varsayılan)') : ''), kind: 'printer', isDefault: !!p.isDefault });
  }
  return list;
}

export const deviceKind = (id) => (id === 'pdf' || id === 'svg' ? 'file' : id === 'system' ? 'system' : String(id || '').startsWith('printer:') ? 'printer' : 'file');

/**
 * SVG'yi yazdırır. Masaüstü: ana süreç (electron/ipc/plot.cjs); web: gizli iframe + print().
 * opts: {device, widthMm, heightMm, copies, title}. Dönüş Promise<{ok, how}>.
 */
export async function printSvg(svg, opts, env) {
  const d = desk(env);
  const printer = String(opts.device || '').startsWith('printer:') ? opts.device.slice(8) : null;
  if (d?.isDesktop && typeof d.call === 'function') {
    const r = await d.call('plot', 'print', { svg, widthMm: opts.widthMm, heightMm: opts.heightMm, printer, copies: opts.copies || 1, title: opts.title || 'VoltCAD' });
    return { ok: !r?.canceled, how: printer ? 'printer' : 'system' };
  }
  return browserPrint(svg, opts, env);
}

/** Web: yazdırma belgesini gizli iframe'de açıp tarayıcı yazdırmasını başlatır */
export function browserPrint(svg, opts, env = {}) {
  const doc = env.document || (typeof document !== 'undefined' ? document : null);
  if (!doc) return Promise.reject(new Error(t('Buradan yazıcıya gönderilemiyor. Aygıt olarak PDF seçip dosyayı yazdırın.')));
  if (!isSafePlotSvg(svg)) return Promise.reject(new Error(t('Yazdırma görüntüsü hazırlanamadı. PLOT penceresinde "VoltCAD PDF" aygıtını seçip PDF olarak kaydedin.'))); // yalnız src/plot/svg.js çıktısı
  return new Promise((resolve, reject) => {
    const fr = doc.createElement('iframe');
    fr.setAttribute('aria-hidden', 'true');
    fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    doc.body.appendChild(fr);
    try {
      const w = fr.contentWindow;
      w.document.open();
      w.document.write(printHtml(svg, opts.widthMm, opts.heightMm, opts.title));
      w.document.close();
      const done = () => { setTimeout(() => fr.remove(), 1000); resolve({ ok: true, how: 'browser' }); };
      setTimeout(() => { try { w.focus(); w.print(); done(); } catch (err) { fr.remove(); reject(err); } }, 50);
    } catch (err) { fr.remove(); reject(err); }
  });
}
