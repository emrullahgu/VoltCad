// Bozuk / yarım DXF onarımı (r6 bozuk-dosya). Saf modül (DOM yok), ayrıştırma işçisinde LibreDWG'den ÖNCE çalışır.
//
// Neden: LibreDWG DXF okuyucusu ilk tutarsız satırda ya da dosya sonunda durur ve o ana dek okuduğunu "başarılı" döndürür:
// yarım kopyalanmış ya da ortasından bozulmuş DXF, eksik nesnelerle UYARISIZ açılıyordu. Burada grup kodu / değer satırları
// denetlenir (bayt düzeyinde; kod sayfasına dokunulmaz):
//   - Satır kayması (silinen / eklenen satır, çöp baytlar): bozuk kayıt atlanır, sonraki "0 / ad" satırından sürdürülür.
//   - Okunamayan sayı: 0 yazılır, nesne sayılıp bildirilir.
//   - Dosya kesik: yarım kalan son nesne atlanır; açık bölüm / tablo / blok kapatılır, EOF eklenir.
// Sağlam dosyada özgün baytların kendisi döner. İkili DXF (AutoCAD Binary DXF) aynı değerlerle metin DXF'e çevrilir.
// Sınamalar: tests/dxf-repair.test.js · Belge: docs/features/bozuk-dosya.md

const enc = new TextEncoder();
const NL = 10, CR = 13, SP = 32, TAB = 9;
/** Bozulunca atılmayan, okunabilen kısmı tutulan yapı kayıtları (atılırsa ardındaki sağlam içerik sahipsiz kalır) */
const STRUCT = new Set(['SECTION', 'ENDSEC', 'TABLE', 'ENDTAB', 'BLOCK', 'ENDBLK', 'POLYLINE', 'SEQEND', 'EOF']);

/** Grup kodu satırı → sayı | NaN (yalnız boşluk + isteğe bağlı eksi + 1–4 rakam) */
function codeOf(b, s, e) {
  while (s < e && (b[s] === SP || b[s] === TAB)) s++;
  while (e > s && (b[e - 1] === SP || b[e - 1] === TAB)) e--;
  let neg = false; if (b[s] === 45) { neg = true; s++; }
  if (e <= s || e - s > 4) return NaN;
  let v = 0;
  for (; s < e; s++) { const d = b[s] - 48; if (d < 0 || d > 9) return NaN; v = v * 10 + d; }
  if (neg) v = -v;
  return v >= -5 && v <= 1071 ? v : NaN;
}
/** Kayıt adı satırı → ad | '' (harf, * ya da _ ile başlar; 3DFACE gibi tek rakam önek olabilir) */
function nameOf(b, s, e) {
  while (s < e && (b[s] === SP || b[s] === TAB)) s++;
  while (e > s && (b[e - 1] === SP || b[e - 1] === TAB)) e--;
  if (e <= s || e - s > 128) return '';
  let r = '';
  for (let i = s; i < e; i++) { const c = b[i]; if (c < 33 && c !== SP || c === 127) return ''; r += String.fromCharCode(c); }
  return /^\d?[A-Za-z_*]/.test(r) ? r : '';
}
/** Sayı bekleyen kodlarda değerin geçerli olup olmadığı (ilk karakterler; ağır düzenli ifade yok) */
const isReal = (c) => (c >= 10 && c < 60) || (c >= 110 && c < 150) || (c >= 210 && c < 240) || (c >= 460 && c < 470) || (c >= 1010 && c < 1060);
function numOk(b, s, e) {
  while (s < e && (b[s] === SP || b[s] === TAB)) s++;
  while (e > s && (b[e - 1] === SP || b[e - 1] === TAB)) e--;
  if (e <= s) return false;
  let digits = 0;
  for (let i = s; i < e; i++) { const c = b[i]; if (c >= 48 && c <= 57) digits++; else if (!(c === 43 || c === 45 || c === 46 || c === 101 || c === 69 || c === 68 || c === 100)) return false; }
  return digits > 0;
}

/**
 * @param {Uint8Array} b metin DXF (satır sonu \n ya da \r\n)
 * @returns {{status: 'clean'|'repaired', bytes: Uint8Array, dropped: number, badNumbers: number, truncated: boolean, resync: number}}
 */
export function repairDxfText(b) {
  const n = b.length;
  let at = b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF ? 3 : 0;
  let s1 = 0, e1 = 0, s2 = 0, e2 = 0, next = 0;
  /** at'tan bir satır: [baş, son) ve sonraki satır başı; dosya sonunda satır yoksa false. ended: satır sonu görüldü mü */
  let ls = 0, le = 0, ln = 0, ended = true;
  const line = (p) => { if (p >= n) return false; const i = b.indexOf(NL, p); ended = i >= 0; le = i < 0 ? n : i; ln = i < 0 ? n : i + 1; ls = p; if (le > ls && b[le - 1] === CR) le--; return true; };
  const parts = []; let keep = 0; // [keep, …) henüz yazılmamış sağlam aralık
  const cut = (from, to) => { if (from > keep) parts.push(b.subarray(keep, from)); keep = Math.max(keep, to); };
  const add = (at2, s) => { cut(at2, at2); parts.push(enc.encode(s)); };
  let sec = '', table = false, block = false, poly = false, rec = '', recAt = at, recBad = false, wantSec = false, eof = false;
  let dropped = 0, badNumbers = 0, truncated = false, resync = 0, closed = 0;
  const closeTo = (p, what) => { // açık kalan yapıları kapat (kapanış kaydı bozuk bölgede kalmış)
    let s = '';
    if (poly) { s += '  0\r\nSEQEND\r\n'; poly = false; }
    if (what !== 'SEQEND' && block) { s += '  0\r\nENDBLK\r\n'; block = false; }
    if (what !== 'SEQEND' && table) { s += '  0\r\nENDTAB\r\n'; table = false; }
    if (what === 'SECTION' && sec) { s += '  0\r\nENDSEC\r\n'; sec = ''; }
    if (s) { closed++; add(p, s); }
  };
  /** Kaymadan sonra: "0" + kayıt adı + geçerli kod satırı üçlüsünü ara. HEADER bölümünde "9" + "$AD" de olur */
  const sync = (p) => {
    let a0 = -1, prev = NaN, prevAt = -1;
    while (line(p)) {
      if (prev === 0 || (prev === 9 && sec === 'HEADER')) {
        const nm = prev === 0 ? nameOf(b, ls, le) : b[ls] === 36 ? '$' : '';
        if (nm) {
          const save = ln; let ok = nm === 'EOF';
          if (!ok && line(save)) ok = !Number.isNaN(codeOf(b, ls, le));
          if (ok) { a0 = prevAt; break; }
          p = save; prev = NaN; continue;
        }
      }
      prev = codeOf(b, ls, le); prevAt = ls; p = ln;
    }
    return a0;
  };
  while (line(at)) {
    s1 = ls; e1 = le; next = ln;
    if (s1 === e1 || (e1 - s1 < 8 && !b.subarray(s1, e1).some((c) => c !== SP && c !== TAB && c !== 0x1A))) { // boş satır: yalnız dosya sonunda olağan
      let p = next, blank = true; for (let i = p; i < n; i++) if (b[i] > SP && b[i] !== 0x1A) { blank = false; break; }
      if (blank) break;
    }
    const code = codeOf(b, s1, e1);
    let bad = Number.isNaN(code), half = false, name = '';
    if (!bad) { if (!line(next)) half = true; else { s2 = ls; e2 = le; if (code === 0) { name = nameOf(b, s2, e2); if (!name) bad = true; } else half = !ended && ln >= n; } }
    if (half && code !== 0) break; // son satır yarım: kesik dosya
    if (half) { recAt = s1; rec = ''; break; }
    if (bad) {
      resync++;
      const to = sync(s1);
      const drop = rec && !STRUCT.has(rec) && sec !== 'HEADER';
      if (drop) { if (!recBad) dropped++; cut(recAt, to < 0 ? n : to); } else { if (sec !== 'HEADER') dropped++; cut(s1, to < 0 ? n : to); }
      recBad = false; rec = ''; wantSec = false;
      if (to < 0) { recAt = n; at = n; break; }
      at = recAt = to; continue;
    }
    at = ln;
    if (code === 0) {
      if (name === 'EOF') { closeTo(s1, 'SECTION'); eof = true; break; }
      if (name === 'SECTION') { closeTo(s1, 'SECTION'); wantSec = true; } else if (name === 'ENDSEC') { closeTo(s1, 'ENDSEC'); if (!sec) { cut(s1, at); } sec = ''; }
      else if (name === 'TABLE') { closeTo(s1, 'TABLE'); table = true; } else if (name === 'ENDTAB') table = false;
      else if (name === 'BLOCK' && sec === 'BLOCKS') { closeTo(s1, 'BLOCK'); block = true; } else if (name === 'ENDBLK' && sec === 'BLOCKS') { if (poly) closeTo(s1, 'SEQEND'); block = false; }
      else if (name === 'POLYLINE') { if (poly) closeTo(s1, 'SEQEND'); poly = true; } else if (name === 'SEQEND') poly = false; else if (poly && name !== 'VERTEX') closeTo(s1, 'SEQEND');
      rec = name; recAt = s1; recBad = false;
    } else if (wantSec) { if (code === 2) sec = nameOf(b, s2, e2) || '?'; wantSec = false; }
    else if (isReal(code) && !numOk(b, s2, e2)) { // okunamayan sayı: 0 yazılır (LibreDWG burada okumayı bırakıyordu), nesne "geometrisi hatalı" sayılır
      cut(s2, e2); parts.push(enc.encode('0.0')); if (!recBad) { badNumbers++; recBad = true; }
    }
  }
  if (!eof) {
    truncated = true;
    if (recAt < n && rec && !STRUCT.has(rec)) { dropped++; cut(recAt, n); } else if (recAt < n && !rec) cut(recAt, n);
    else if (at < n) cut(at, n); // yarım çift
    // kesik dosyada son satır "\n" ile bitmeyebilir
    let tail = parts.length || keep ? null : b;
    if (keep < n) { parts.push(b.subarray(keep)); keep = n; }
    tail = parts[parts.length - 1] || tail;
    let s = tail && tail.length && tail[tail.length - 1] !== NL ? '\r\n' : '';
    if (poly) s += '  0\r\nSEQEND\r\n';
    if (block) s += '  0\r\nENDBLK\r\n';
    if (table) s += '  0\r\nENDTAB\r\n';
    if (sec || wantSec) s += '  0\r\nENDSEC\r\n';
    parts.push(enc.encode(s + '  0\r\nEOF\r\n'));
  } else if (parts.length || keep) { if (keep < n) parts.push(b.subarray(keep)); }
  if (!parts.length) return { status: 'clean', bytes: b, dropped: 0, badNumbers: 0, truncated: false, resync: 0 };
  let len = 0; for (const p of parts) len += p.length;
  const out = new Uint8Array(len); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return { status: 'repaired', bytes: out, dropped, badNumbers, truncated, resync, closed };
}

// ---------------------------------------------------------------- ikili DXF

const BIN_SIG = 'AutoCAD Binary DXF\r\n\x1a\0';
export function isBinaryDxf(b) { if (b.length < BIN_SIG.length) return false; for (let i = 0; i < 18; i++) if (b[i] !== BIN_SIG.charCodeAt(i)) return false; return true; }
/** Değer türü: 's' metin, 'd' çift, 'w' 16 bit, 'l' 32 bit, 'q' 64 bit, 'b' bayt, 'x' ikili parça */
function binType(c) {
  if (c < 10 && c >= 0) return 's'; if (c < 60) return 'd'; if (c < 80) return 'w';
  if (c >= 90 && c < 100) return 'l'; if (c < 110) return 's'; if (c < 150) return 'd';
  if (c >= 160 && c < 170) return 'q'; if (c >= 170 && c < 180) return 'w'; if (c >= 210 && c < 240) return 'd';
  if (c >= 270 && c < 290) return 'w'; if (c >= 290 && c < 300) return 'b'; if (c >= 300 && c < 310) return 's';
  if (c >= 310 && c < 320) return 'x'; if (c >= 320 && c < 370) return 's'; if (c >= 370 && c < 390) return 'w';
  if (c >= 390 && c < 400) return 's'; if (c >= 400 && c < 410) return 'w'; if (c >= 410 && c < 420) return 's';
  if (c >= 420 && c < 430) return 'l'; if (c >= 430 && c < 440) return 's'; if (c >= 440 && c < 460) return 'l';
  if (c >= 460 && c < 470) return 'd'; if (c >= 470 && c < 490) return 's'; if (c === 999) return 's';
  if (c === 1004) return 'x'; if (c >= 1000 && c < 1010) return 's'; if (c >= 1010 && c < 1060) return 'd';
  if (c >= 1060 && c < 1071) return 'w'; if (c === 1071) return 'l';
  return '';
}
/**
 * İkili DXF → metin DXF (aynı değerler; çift duyarlıklı sayılar tam). Kesik ya da çözülemeyen yerde durur: kalan kısmı repairDxfText
 * yarım dosya olarak ele alır (EOF yazılmaz).
 */
export function binaryDxfToText(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), n = b.length;
  const parts = []; let buf = new Uint8Array(1 << 16), o = 0;
  const room = (k) => { if (o + k > buf.length) { parts.push(buf.subarray(0, o)); buf = new Uint8Array(Math.max(1 << 16, k)); o = 0; } };
  const put = (s) => { room(s.length); for (let i = 0; i < s.length; i++) buf[o++] = s.charCodeAt(i); };
  let p = 22; const wide = !(b[22] === 0 && b[23] !== 0);
  while (p < n) {
    let c;
    if (wide) { if (p + 2 > n) break; c = dv.getUint16(p, true); p += 2; } else { c = b[p++]; if (c === 255) { if (p + 2 > n) break; c = dv.getUint16(p, true); p += 2; } }
    const ty = binType(c);
    if (!ty) { put('?\r\n'); break; } // tanınmayan kod: dizi kaymış
    if (ty === 's') {
      const e = b.indexOf(0, p); if (e < 0) break;
      put(String(c).padStart(3) + '\r\n'); room(e - p + 2);
      for (let i = p; i < e; i++) buf[o++] = b[i] === NL || b[i] === CR ? SP : b[i];
      buf[o++] = CR; buf[o++] = NL; 
      if (c === 0 && e - p === 3 && b[p] === 69 && b[p + 1] === 79 && b[p + 2] === 70) break;
      p = e + 1; continue;
    }
    const size = { d: 8, w: 2, l: 4, q: 8, b: 1, x: 1 + (b[p] || 0) }[ty];
    if (p + size > n) break;
    let v;
    if (ty === 'd') { v = dv.getFloat64(p, true); v = Number.isFinite(v) ? (Number.isInteger(v) && Math.abs(v) < 1e15 ? v.toFixed(1) : String(v)) : '?'; }
    else if (ty === 'w') v = String(dv.getInt16(p, true)); else if (ty === 'l') v = String(dv.getInt32(p, true));
    else if (ty === 'q') v = String(dv.getBigInt64(p, true)); else if (ty === 'b') v = String(b[p]);
    else { v = ''; for (let i = 1; i < size; i++) v += b[p + i].toString(16).padStart(2, '0').toUpperCase(); }
    put(String(c).padStart(3) + '\r\n' + v + '\r\n'); p += size;
  }
  parts.push(buf.subarray(0, o));
  let len = 0; for (const x of parts) len += x.length;
  const out = new Uint8Array(len); let k = 0; for (const x of parts) { out.set(x, k); k += x.length; }
  return out;
}

/** DXF'i denetle, gerekiyorsa onar; ikiliyse metne çevir. Hiç hata atmaz. Dönüş repairDxfText + {binary} */
export function repairDxf(bytes) {
  try {
    const binary = isBinaryDxf(bytes);
    const r = repairDxfText(binary ? binaryDxfToText(bytes) : bytes);
    return binary ? { ...r, binary: true } : r;
  } catch (err) { return { status: 'failed', bytes, dropped: 0, badNumbers: 0, truncated: false, error: String(err?.message || err) }; }
}
