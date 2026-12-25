// DXF karakter kodlaması (dosya uyumu). Saf modül, işçide çalışır.
// R2007+ (AC1021) DXF UTF-8'dir; ama AutoCAD başlığa yine sistemin kod sayfasını ($DWGCODEPAGE = ANSI_1254) yazar ve LibreDWG metni o
// sayfayla çözer: "ŞALT" → "ÅALT". Bütün Türkçe katman, blok, pafta adları ve yazılar bozuk açılıyor, düzenlenen nesne bozuk hâliyle
// kaydediliyordu. LibreDWG'ye verilen kopyada metin \U+XXXX kaçışına (utf8in.js) çevrilir; kaynak metin (yama) olduğu gibi kalır.
import { utf8ToEscapes, dxfForLibredwg, isUtf8 } from './utf8in.js';

const CP = { ANSI_874: 'windows-874', ANSI_932: 'shift_jis', ANSI_936: 'gbk', ANSI_949: 'euc-kr', ANSI_950: 'big5', ANSI_1361: 'euc-kr', 'UTF-8': 'utf-8', UTF8: 'utf-8' };
/** $DWGCODEPAGE → TextDecoder etiketi */
export function codepageLabel(cp) {
  const s = String(cp ?? '').trim().toUpperCase();
  if (CP[s]) return CP[s];
  const m = /^ANSI_(125\d)$/.exec(s);
  return m ? `windows-${m[1]}` : 'windows-1252';
}
const decoder = (label, fatal = false) => { try { return new TextDecoder(label, { fatal }); } catch { return new TextDecoder('windows-1252'); } };

/**
 * DXF baytları → {text, label, odd}. R2007+: UTF-8; geçersiz UTF-8 ise (kod sayfasıyla yazan çeviriciler) $DWGCODEPAGE. Öncesi:
 * $DWGCODEPAGE; başlıkta yoksa UTF-8 dener, değilse Türkçe (1254). odd: LibreDWG metni bu etiketle çözemez (metin yeniden kodlanır). bad: UTF-8 metinde çözülemeyen bayt var.
 */
export function decodeDxfBytes(u8, ver = '', cp = '') {
  const wide = ver >= 'AC1021', named = cp ? codepageLabel(cp) : '';
  if (wide || !named || named === 'utf-8') { try { const text = decoder('utf-8', true).decode(u8); return { text, label: 'utf-8', odd: !wide }; } catch { /* UTF-8 değil */ } }
  if (wide && isUtf8(u8)) return { text: decoder('utf-8').decode(u8), label: 'utf-8', odd: false, bad: true }; // tek bozuk bayt öteki bütün Türkçe harfleri bozmasın
  const lost = !named || named === 'utf-8', d = decoder(lost ? 'windows-1254' : named);
  return { text: d.decode(u8), label: d.encoding, odd: wide || lost };
}

const ascii = (u8) => { for (let i = u8[0] === 0xef && u8[1] === 0xbb ? 3 : 0; i < u8.length; i++) if (u8[i] > 127) return false; return true; };
/** Başlıkta $DWGCODEPAGE değerini ANSI_1252 yapar (yoksa $ACADVER'in ardına ekler); bulunamazsa null */
function plainHeader(u8) {
  const n = Math.min(u8.length, 65536); let s = '';
  for (let i = 0; i < n; i += 2048) s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(n, i + 2048)));
  const put = (at, to, t) => { const o = new Uint8Array(u8.length - (to - at) + t.length); o.set(u8.subarray(0, at)); for (let i = 0; i < t.length; i++) o[at + i] = t.charCodeAt(i); o.set(u8.subarray(to), at + t.length); return o; };
  const m = /\$DWGCODEPAGE[ \t]*\r?\n[ \t]*3[ \t]*\r?\n/.exec(s);
  if (m) { const at = m.index + m[0].length; let to = at; while (to < n && s[to] !== '\r' && s[to] !== '\n') to++; return put(at, to, 'ANSI_1252'); }
  const a = /\$ACADVER[ \t]*\r?\n[ \t]*1[ \t]*\r?\n[^\r\n]*\r?\n/.exec(s);
  return a ? put(a.index + a[0].length, a.index + a[0].length, '  9\r\n$DWGCODEPAGE\r\n  3\r\nANSI_1252\r\n') : null;
}
/** LibreDWG'ye verilecek baytlar. info: readDxfText'in doldurduğu {ver, label, cp, odd} */
export function readerBytes(u8, info) {
  // R2007+ dosyada kod sayfası hiç yoksa LibreDWG blok adlarını UTF-16 sanıp *Model_Space'i bulamıyor (çizim boş açılıyordu): başlığa eklenir
  if (!info?.label || (ascii(u8) && (info.ver < 'AC1021' || info.cp))) return u8;
  if (info.ver >= 'AC1021') {
    const b = info.label === 'utf-8' ? u8 : new TextEncoder().encode(decoder(info.label).decode(u8));
    return plainHeader(utf8ToEscapes(b)) || dxfForLibredwg(b); // \U+XXXX her alanda çözülür; başlık UTF-8 kalırsa sözlük adlarındaki kaçış çözülmüyor
  }
  if (!info.odd) return u8;
  const t = decoder(info.label).decode(u8).replace(/[^\x00-\x7f]/g, (c) => '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
  return new TextEncoder().encode(t);
}
