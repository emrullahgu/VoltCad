// Rapor PDF'lerinde Latin dışı metin (Lehçe, Kiril, Arapça, Çince, Japonca, Korece …): src/pdftext.js'e yazı tipi sağlar.
// Masaüstü: sistem yazı tipleri (electron/ipc/fonts.cjs) gömülür, metin seçilebilir ve aranabilir kalır.
// Web'de ya da uygun yazı tipi yoksa metin tarayıcıda çizilip görüntü olarak basılır (okunur, ama seçilemez).
// Bilerek yazı tipi dağıtılmaz. Belge: docs/features/reports.md § Yazı tipleri
import { registerInit, getHost } from '../ext-api.js';
import { t } from '../i18n.js';
import { setPdfFontProvider, setPdfTextRasterizer, setPdfMissingListener, isolateRuns } from '../pdftext.js';
import { chooseFonts } from '../reportfonts.js';

let lastFonts = []; // son seçilen yazı tipleri (yeniden okunmasın; bellekte en çok 4)
async function provide(needed, { lang }) {
  const dk = typeof window !== 'undefined' ? window.desktop : null;
  if (!dk?.call) return [];
  let list = [];
  try { list = (await dk.call('fonts', 'list', null)) || []; } catch { return []; }
  const { fonts } = await chooseFonts(list, needed, async (e) => (await dk.call('fonts', 'read', { id: e.id }))?.bytes || null, { lang, first: lastFonts.filter((x) => x.lang === lang).map((x) => x.font) });
  lastFonts = fonts.map((font) => ({ lang, font }));
  return fonts;
}

/** Metni tuvalde çizer → {w, h, rgba, base} (px: piksel / em) */
export function rasterizeText({ text: raw, bold, color, rtl, px }) {
  const text = rtl ? isolateRuns(raw) : raw; // Arapça satırda "400 V (3-ph)" bölünmesin
  const make = (w, h) => { if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h); const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const font = `${bold ? '700 ' : ''}${px}px Arial, "Liberation Sans", "Segoe UI", "Noto Sans", "Microsoft YaHei", "Yu Gothic", "Malgun Gothic", "Noto Sans CJK SC", sans-serif`;
  let ctx = make(1, 1).getContext('2d');
  ctx.font = font;
  const w = Math.min(8192, Math.ceil(ctx.measureText(text).width) + 2), h = Math.ceil(px * 1.4), base = Math.round(px * 0.35);
  const c = make(w, h);
  ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.font = font;
  ctx.textBaseline = 'alphabetic';
  if (rtl != null) ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textAlign = 'left';
  ctx.fillStyle = color ? `rgb(${color.split(/\s+/).map((v) => Math.round(+v * 255)).join(',')})` : '#000';
  ctx.fillText(text, 1, h - base);
  return { w, h, base, rgba: new Uint8Array(ctx.getImageData(0, 0, w, h).data.buffer) };
}

registerInit(() => {
  setPdfFontProvider(provide);
  if (typeof OffscreenCanvas !== 'undefined' || typeof document !== 'undefined') setPdfTextRasterizer((o) => { try { return rasterizeText(o); } catch { return null; } });
  setPdfMissingListener((chars) => getHost()?.toast?.(t('PDF\'e basılamayan karakterler "?" oldu: {chars}', { chars: chars.slice(0, 20).join(' ') }), true));
});
