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

/** CAD yazısı için hazır yığın (stil bilgisi olmayan yerler: önizleme, karşılaştırma, SVG simgeleri); Arial ve metrik eşleri önce */
export const CAD_SANS = "Arial, 'Liberation Sans', Arimo, Helvetica, 'Helvetica Neue', 'Segoe UI', 'Noto Sans', 'DejaVu Sans', sans-serif";

// Bilinen aileye özgü (çoğu metrik uyumlu) eşler: Linux'ta Microsoft yazı tipleri genellikle yoktur
const FAMILY_EQUIV = {
  arial: ['Liberation Sans', 'Arimo', 'Helvetica'],
  'arial narrow': ['Liberation Sans Narrow', 'Nimbus Sans Narrow'],
  'times new roman': ['Liberation Serif', 'Tinos', 'Times'],
  'courier new': ['Liberation Mono', 'Cousine', 'Courier'],
  calibri: ['Carlito'], cambria: ['Caladea'],
  consolas: ['Menlo', 'Cascadia Mono', 'DejaVu Sans Mono'],
  'segoe ui': ['system-ui', '-apple-system', 'Helvetica Neue'],
  tahoma: ['DejaVu Sans'], verdana: ['DejaVu Sans'],
};
// Genel aileden önce eklenecek son yedekler (Türkçe glif kapsamlı)
const GENERIC_TAIL = {
  'sans-serif': ['Helvetica Neue', 'Noto Sans', 'DejaVu Sans'],
  serif: ['Noto Serif', 'DejaVu Serif'],
  monospace: ['Menlo', 'DejaVu Sans Mono', 'Noto Sans Mono'],
  cursive: ['Apple Chancery', 'URW Chancery L'],
};
const GENERICS = new Set(['sans-serif', 'serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-monospace', '-apple-system']);
const famMemo = new Map();
const unq = (f) => f.trim().replace(/^['"]|['"]$/g, '');
// Genel aileler dışında her ad tırnaklanır: tırnaksız 'initial', 'inherit', 'unset', 'revert', 'default' gibi CSS
// anahtar sözcükleri ctx.font dizesini geçersiz kılar (tuval atamayı sessizce yok sayar).
const q = (f) => (GENERICS.has(f.toLowerCase()) ? f.toLowerCase() : `'${f.replace(/['"\\]/g, '')}'`);

/**
 * Belgedeki yazı tipi yığınını (ör. stil: 'Arial, "Segoe UI", sans-serif') tuvalde kullanılmak üzere macOS/Linux
 * yedekleriyle genişletir: her ailenin metrik eşi ardından, genel aileden önce son yedekler. Sıra ve ilk aile korunur
 * (Windows'ta görünüm değişmez); yinelenenler atılır. Önbellekli.
 */
export function withFallbacks(stack) {
  const key = String(stack || '');
  let out = famMemo.get(key);
  if (out) return out;
  const fams = key.split(',').map(unq).filter(Boolean);
  if (!fams.length) fams.push('sans-serif');
  const last = fams.at(-1).toLowerCase();
  let generic = GENERICS.has(last) && last !== 'system-ui' && last !== '-apple-system' && last !== 'ui-monospace' ? (fams.pop(), last) : null;
  const list = [], seen = new Set();
  const add = (f) => { const k = f.toLowerCase(); if (!seen.has(k)) { seen.add(k); list.push(f); } };
  for (const f of fams) { add(f); for (const e of FAMILY_EQUIV[f.toLowerCase()] || []) add(e); }
  if (!generic) generic = 'sans-serif';
  for (const f of GENERIC_TAIL[generic] || []) add(f);
  add(generic);
  out = list.map(q).join(', ');
  if (famMemo.size < 256) famMemo.set(key, out);
  return out;
}
