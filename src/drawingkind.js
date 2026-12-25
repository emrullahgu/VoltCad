// Çizim dosyasının gerçek türü (r6 bozuk-dosya). Saf modül. Uzantısı elle değiştirilmiş dosyalar (DWG içerikli .dxf ve tersi) sık görülür:
// uzantıya göre okununca anlamsız "bozuk dosya" iletisi çıkıyordu. Açılamayacak içerik için nedeni de burada söylenir.
// Belge: docs/features/bozuk-dosya.md · Sınamalar: tests/drawing-kind.test.js
import { N_ } from './i18n.js';

const headOf = (b, n = 4096) => { let s = ''; for (let i = 0; i < n && i < b.length; i++) s += String.fromCharCode(b[i]); return s; };

/** @returns {'dwg'|'dxf'} içerik kesin bir şey söylemiyorsa uzantıya göre */
export function drawingKind(bytes, name) {
  const byName = /\.dxf$/i.test(name) ? 'dxf' : 'dwg', head = headOf(bytes, 512);
  if (/^AC(1\.\d|2\.\d|10\d\d)/.test(head)) return 'dwg';
  if (byName === 'dxf' || head.startsWith('AutoCAD Binary DXF')) return 'dxf';
  return /^(\xEF\xBB\xBF)?\s*(999\s*[\r\n][^]*?[\r\n]\s*)?0[ \t]*(\r\n|\r|\n)[ \t]*SECTION[ \t]*[\r\n]/.test(head) ? 'dxf' : byName;
}

/** Çizim olması olanaksız içerik için ileti (N_ anahtarı), değilse '' */
export function notDrawingReason(bytes) {
  if (!bytes.length) return N_('Dosya boş (0 bayt). Kopyalama ya da buluttan indirme yarım kalmış olabilir; varsa .bak yedeğini KURTAR komutuyla açın.');
  let i = 0; while (i < bytes.length && !bytes[i]) i++;
  if (i === bytes.length) return N_('Dosyanın içi boş (yalnız sıfırlardan oluşuyor): kayıt ya da kopyalama yarıda kalmış. Varsa .bak yedeğini KURTAR komutuyla açın.');
  const h = headOf(bytes, 256);
  if (/^(%PDF|PK\x03\x04|Rar!|7z\xBC\xAF|\x89PNG|\xFF\xD8\xFF|\xD0\xCF\x11\xE0|MZ)/.test(h) || /^(\xEF\xBB\xBF)?\s*<(!doctype|html|\?xml)/i.test(h)) return N_('Dosyanın içeriği DWG ya da DXF çizimi değil (başka bir dosyanın uzantısı değiştirilmiş ya da indirme sayfası kaydedilmiş olabilir).');
  if (/^AC10(3[3-9]|[4-9]\d)/.test(h)) return N_('DWG sürümü tanınmıyor: çizim daha yeni bir programla kaydedilmiş ya da dosyanın başı bozulmuş olabilir. Çizimi AutoCAD 2018 ya da daha eski bir biçimde kaydettirip yeniden açın.');
  return '';
}
