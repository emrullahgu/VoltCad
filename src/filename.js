// Dosya adı ve metin satırı yardımcıları — platformdan bağımsız, saf mantık (DOM yok).
//
//  • macOS dosya seçici / sürükle-bırak adları NFD (ayrışık) Unicode verir: "Şalter" = "S" + U+0327. Görüntüleme,
//    karşılaştırma ve uzantı denetimi için NFC'ye getirilir.
//  • Yol ayırıcı: hem '/' (macOS/Linux/URL) hem '\' (Windows) kabul edilir.
//  • Uzantı denetimi büyük/küçük harf duyarsız (.DXF = .dxf).
//  • Satır sonları: \r\n (Windows), \n (Unix) ve tek \r (eski Mac) kabul edilir.

/** Unicode NFC (macOS NFD adları); string değilse String() */
export function nfc(s) {
  const t = String(s ?? '');
  try { return t.normalize('NFC'); } catch { return t; }
}

/** Yolun son bileşeni (her iki ayırıcı; sondaki ayırıcılar yok sayılır), NFC */
export function baseName(p) {
  const t = nfc(p).replace(/[\\/]+$/, '');
  const i = Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\'));
  return i >= 0 ? t.slice(i + 1) : t;
}

/** Yolun klasör kısmı (ayırıcı korunur, yoksa '') */
export function dirName(p) {
  const t = nfc(p).replace(/[\\/]+$/, '');
  const i = Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\'));
  return i >= 0 ? t.slice(0, i) : '';
}

/** Küçük harfli uzantı (noktasız): "Pano.DXF" → "dxf"; ".bashrc" gibi gizli adlar ve uzantısız ad → '' */
export function extOf(name) {
  const b = baseName(name);
  const m = /^.+\.([^.]+)$/.exec(b);
  return m ? m[1].toLowerCase() : '';
}

/** Uzantı listesinden biri mi? hasExt('A.DWG', 'dwg', 'dxf') */
export function hasExt(name, ...exts) {
  const e = extOf(name);
  return !!e && exts.flat().some((x) => String(x).replace(/^\./, '').toLowerCase() === e);
}

/** Uzantısız ad (son bileşen): "C:\\a\\Pano.Rev.dxf" → "Pano.Rev" */
export function stemOf(name, exts = null) {
  const b = baseName(name);
  const e = extOf(b);
  if (!e || (exts && !hasExt(b, exts))) return b;
  return b.slice(0, b.length - e.length - 1);
}

/** Dosya adı karşılaştırma anahtarı: NFC + küçük harf (Windows ve macOS dosya sistemleri varsayılan olarak harf duyarsız) */
export function nameKey(name) { return nfc(name).toLowerCase(); }

/** İki dosya adı aynı mı (NFC/NFD ve büyük/küçük harf farkı yok sayılır) */
export function sameName(a, b) { return nameKey(a) === nameKey(b); }

const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
/**
 * Her üç işletim sisteminde geçerli dosya adı: NFC; < > : " / \ | ? * ve denetim karakterleri '_'; sondaki nokta/boşluk
 * atılır; Windows ayrılmış adları (CON, NUL…) önüne '_' alır; boşsa fallback.
 */
export function safeFileName(name, fallback = 'cizim') {
  // eslint-disable-next-line no-control-regex
  let t = nfc(name).replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_').replace(/[. ]+$/, '').trim();
  if (!t || /^[_.\s]*$/.test(t)) t = fallback;
  if (WIN_RESERVED.test(t)) t = '_' + t;
  if (t.length > 200) { const e = extOf(t); t = t.slice(0, 200 - (e ? e.length + 1 : 0)) + (e ? '.' + e : ''); }
  return t;
}

// ---------------------------------------------------------------- satır sonları

/** Satır sonlarını '\n' yapar (\r\n ve tek \r) */
export function normalizeEol(text) { return String(text ?? '').replace(/\r\n?/g, '\n'); }

/** Metni satırlara böler: \r\n, \n ve tek \r */
export function splitLines(text) { return String(text ?? '').split(/\r\n|\r|\n/); }

/** UTF-8 BOM'u atar */
export function stripBom(text) { const t = String(text ?? ''); return t.charCodeAt(0) === 0xfeff ? t.slice(1) : t; }

/**
 * DXF baytlarında tek CR (\r, eski Mac) satır sonlarını LF'ye çevirir; \r\n ve \n olduğu gibi kalır. ASCII uyumlu tüm
 * kodlamalarda (UTF-8, Windows-125x) bayt düzeyinde güvenlidir (0x0D çok baytlı UTF-8 dizilerinin içinde bulunmaz).
 * İkili DXF ve tek CR içermeyen veri aynen (aynı nesne) döner.
 */
export function fixLoneCr(buf) {
  const u8 = buf instanceof Uint8Array ? buf : ArrayBuffer.isView(buf) ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : new Uint8Array(buf);
  const sig = 'AutoCAD Binary DXF';
  let bin = u8.length >= sig.length;
  for (let i = 0; bin && i < sig.length; i++) if (u8[i] !== sig.charCodeAt(i)) bin = false;
  if (bin) return buf;
  let lone = false;
  for (let i = 0; i < u8.length; i++) if (u8[i] === 13 && u8[i + 1] !== 10) { lone = true; break; }
  if (!lone) return buf;
  const out = new Uint8Array(u8.length);
  for (let i = 0; i < u8.length; i++) out[i] = u8[i] === 13 && u8[i + 1] !== 10 ? 10 : u8[i];
  return buf instanceof ArrayBuffer ? out.buffer : out;
}

/** Adresteki dosya adı; bozuk % dizisi ('%80 yük.dxf') olduğu gibi kalır (decodeURIComponent hata verip çizimi açtırmazdı) */
export function urlFileName(url, fallback = 'cizim.dxf') {
  const s = String(url ?? '').split(/[?#]/)[0].split('/').pop() || fallback;
  try { return decodeURIComponent(s); } catch { return s; }
}
