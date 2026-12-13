// ACIS verisinin DXF/DWG kaplarından çıkarılması — saf mantık, DOM yok.
//
// Uyarlama kaynağı: ezdxf src/ezdxf/tools/crypt.py ve src/ezdxf/acis/{dxf,const}.py (MIT lisansı,
// © 2022-2024 Manfred Moitzi). Kod kopyalanmadı; aynı çözüm tablosu ve kap düzeni JS'te yeniden yazıldı.
//
// Kaplar:
//  1) DXF R2000–R2010 (AC1015–AC1024): AcDbModelerGeometry altında 1 (satır başı) ve 3 (satır devamı, >255 karakter)
//     grupları; her satır AutoCAD'in basit "şifrelemesiyle" yazılır: boşluk aynen, diğer bayt c → 159 − c
//     (0x41…0x5E aralığında 0x41 + (0x5E − c), geri kalanında c XOR 0x5F — ikisi de 159 − c ile aynıdır). Çözümde
//     '^' (0x5E → 'A') ardından gelen boşluk atlanır (DXF dizgi kuralı: "^ " = tek '^').
//  2) DXF R2013+ (AC1027+): varlıkta veri yoktur; ikili SAB, ACDSDATA bölümündeki ACDSRECORD kaydında
//     ("AcDbDs::ID" → 320 varlık tutamacı, "ASM_Data" → 94 bayt sayısı + 310 onaltılık parçalar) tutulur.
//  3) DWG (libredwg-web): src/dxfpass.js extractDwgAcis SAT metnini (ACIS sürüm 1) e.acisSat'a, yükleme kancası _pass.sat'a koyar.
// Bu modül kaplardan {kind: 'sat', text} ya da {kind: 'sab', bytes} üretir; ayrıştırma src/acis/sat.js'tedir.

export const ACIS_TYPES = new Set(['3DSOLID', 'REGION', 'BODY', 'SURFACE', 'EXTRUDEDSURFACE', 'LOFTEDSURFACE', 'REVOLVEDSURFACE',
  'SWEPTSURFACE', 'PLANESURFACE', 'NURBSURFACE']);

/** Tek satırın şifresini çözer (ezdxf crypt.decode ile aynı tablo) */
export function decodeLine(s) {
  let o = '';
  const t = String(s ?? '');
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c === 0x20) { o += ' '; continue; }
    if (c === 0x5e && t.charCodeAt(i + 1) === 0x20) i++; // "^ " → '^' → 'A'
    o += String.fromCharCode((159 - c) & 0xff);
  }
  return o;
}

/** Satır dizisi → SAT metni (satır satır çözülür) */
export function decodeLines(lines) { return Array.from(lines || [], decodeLine).join('\n'); }

const SAT_HEAD = /^\s*\d+\s+-?\d+\s+-?\d+\s+-?\d+/;
/** Metin SAT başlığıyla mı başlıyor (sürüm, kayıt, varlık, bayrak) */
export const looksLikeSat = (s) => typeof s === 'string' && SAT_HEAD.test(s);

/**
 * Ham DXF grup çiftlerinden (dxfpass _pass.raw) SAT metni: AcDbModelerGeometry sonrası 1/3 grupları.
 * 3 grubu bir önceki satırın devamıdır. Şifreli değilse (bazı üçüncü taraf yazıcılar) olduğu gibi kullanılır.
 * @returns {string|null}
 */
export function satFromTags(body) {
  if (!Array.isArray(body)) return null;
  const mi = body.findIndex((t) => t && t[0] === 100 && String(t[1]).trim() === 'AcDbModelerGeometry');
  const lines = [];
  for (let k = mi < 0 ? 0 : mi + 1; k < body.length; k++) {
    const [c, v] = body[k] || [];
    if (c === 1) lines.push(String(v ?? ''));
    else if (c === 3 && lines.length) lines[lines.length - 1] += String(v ?? '');
    else if (c === 100 && lines.length) break; // AcDb3dSolid vb. sonraki alt sınıf
  }
  if (!lines.length) return null;
  if (looksLikeSat(lines[0])) return lines.join('\n'); // şifresiz
  const dec = decodeLines(lines);
  return looksLikeSat(dec) ? dec : null;
}

/** Onaltılık dizgi → bayt dizisi (geçersiz karakterler atlanır) */
export function hexToBytes(hex) {
  const s = String(hex ?? '').replace(/[^0-9a-fA-F]/g, '');
  const out = new Uint8Array(s.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}

/**
 * ACDSDATA bölümündeki ACDSRECORD kaydı (grup çiftleri [[0,'ACDSRECORD'], …]) → {handle, hex} | null.
 * Düzen (ezdxf acis/dxf.py ile aynı okuma): 2 "AcDbDs::ID" → 280 → 320 tutamaç; 2 "ASM_Data" → 280 → 94 bayt → 310…
 */
export function acdsRecord(rec) {
  if (!Array.isArray(rec)) return null;
  let handle = null, hex = '', size = -1, sec = '';
  for (let i = 1; i < rec.length; i++) {
    const [c, v] = rec[i] || [];
    if (c === 2) { sec = String(v ?? '').trim(); continue; }
    if (sec === 'AcDbDs::ID' && c === 320 && handle == null) handle = String(v ?? '').trim().toUpperCase().replace(/^0+(?=.)/, '');
    else if (sec === 'ASM_Data') {
      if (c === 94) size = parseInt(v, 10);
      else if (c === 310) hex += String(v ?? '').trim();
    }
  }
  if (!handle || !hex) return null;
  if (size > 0 && hex.length > size * 2) hex = hex.slice(0, size * 2);
  return { handle, hex };
}

/** Önbellek kimliği: ACIS verisini taşıyan nesne / dizgi (değişmediyse aynı başvuru) | null */
export function acisToken(e) {
  const p = e?._pass && typeof e._pass === 'object' ? e._pass : null;
  return (p && (p.sat || p.raw || p.sab)) || e?.acisSat || e?._acisSat || null;
}

/**
 * Varlığın ACIS kaynağı: {kind: 'sat', text} | {kind: 'sab', bytes} | null.
 * Arama sırası: _pass.sat (DWG SAT), _pass.raw (DXF 1/3 grupları), _pass.sab (DXF R2013+ ACDSDATA, onaltılık),
 * e.acisSat (DWG, yükleme kancası öncesi), e._acisSat (sınama / başka kaynak).
 */
export function acisSourceOf(e) {
  if (!e || typeof e !== 'object') return null;
  const p = e._pass && typeof e._pass === 'object' ? e._pass : null;
  if (p && looksLikeSat(p.sat)) return { kind: 'sat', text: p.sat, key: p.sat };
  if (p && Array.isArray(p.raw)) { const t = satFromTags(p.raw); if (t) return { kind: 'sat', text: t, key: p.raw }; }
  if (p && typeof p.sab === 'string' && p.sab.length > 32) return { kind: 'sab', bytes: hexToBytes(p.sab), key: p.sab };
  if (looksLikeSat(e.acisSat)) return { kind: 'sat', text: e.acisSat, key: e.acisSat };
  if (looksLikeSat(e._acisSat)) return { kind: 'sat', text: e._acisSat, key: e._acisSat };
  return null;
}
