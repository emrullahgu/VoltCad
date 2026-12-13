// Yazı tipi yığınları — Windows, macOS ve Linux'ta Türkçe glif (ç ğ ı İ ö ş ü) kapsayan yedekler. İçe aktarma yok
// (işçi, düğüm testleri ve tuval kodu güvenle kullanır). Aile adları tek tırnaklı: CSS, tuval ctx.font ve çift tırnaklı
// SVG/HTML özniteliklerinin içinde kaçışsız kullanılabilir.
//
// Metrik uyumu (CAD yazısı genişliği/büyük harf yüksekliği ≈ 0.716 em Arial ölçüsüne göre hesaplanır):
//   Arial ≡ 'Liberation Sans' ≡ Arimo (metrik uyumlu), Times New Roman ≡ 'Liberation Serif' ≡ Tinos,
//   Courier New ≡ 'Liberation Mono' ≡ Cousine. Linux'ta Arial yoksa önce metrik eşleri denenir; Helvetica (macOS) da
//   Arial ile aynı ölçülere çok yakındır.

/** Arayüz metni: Windows'ta Segoe UI (eski görünüm korunur), macOS'ta San Francisco, Linux'ta masaüstünün yazı tipi */
export const UI_FONT = "'Segoe UI', system-ui, -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'SF Pro', 'Helvetica Neue', Ubuntu, Cantarell, 'Noto Sans', 'DejaVu Sans', 'Liberation Sans', Roboto, Arial, sans-serif";

/** Eş aralıklı arayüz metni (komut satırı, durum çubuğu, kod) */
export const MONO_FONT = "ui-monospace, 'SF Mono', Menlo, Monaco, Consolas, 'Cascadia Mono', 'Ubuntu Mono', 'DejaVu Sans Mono', 'Liberation Mono', 'Noto Sans Mono', 'Courier New', monospace";

/** CAD yazısı (SHX yaklaşımı ve arial.ttf): Arial ve metrik eşleri önce */
export const CAD_SANS = "Arial, 'Liberation Sans', Arimo, Helvetica, 'Helvetica Neue', 'Segoe UI', 'Noto Sans', 'DejaVu Sans', sans-serif";
export const CAD_SERIF = "'Times New Roman', Times, 'Liberation Serif', Tinos, 'Noto Serif', 'DejaVu Serif', serif";
export const CAD_MONO = "'Courier New', Courier, 'Liberation Mono', Cousine, 'Nimbus Mono PS', 'DejaVu Sans Mono', monospace";
export const CAD_SCRIPT = "'Segoe Script', 'Brush Script MT', 'Apple Chancery', 'URW Chancery L', cursive";
export const CAD_NARROW = "'Arial Narrow', 'Liberation Sans Narrow', 'Nimbus Sans Narrow', " + CAD_SANS;

/** Tuval yazı tipi dizesi: canvasFont(12) → "12px <arayüz yığını>"; canvasFont(11, 'bold') */
export function canvasFont(px, weight = '', family = UI_FONT) {
  return `${weight ? weight + ' ' : ''}${px}px ${family}`;
}

/** Yığının ilk ailesi (tırnaksız) — kullanıcıya gösterim için */
export function firstFamily(stack) {
  return String(stack || '').split(',')[0].trim().replace(/^['"]|['"]$/g, '');
}
