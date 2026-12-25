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

import { isUtf8 } from './utf8in.js';

const enc = new TextEncoder();
const NL = 10, CR = 13, SP = 32, TAB = 9;
/** Bozulunca atılmayan, okunabilen kısmı tutulan yapı kayıtları (atılırsa ardındaki sağlam içerik sahipsiz kalır) */
const STRUCT = new Set(['SECTION', 'ENDSEC', 'TABLE', 'ENDTAB', 'BLOCK', 'ENDBLK', 'POLYLINE', 'SEQEND', 'EOF']);

const SECTIONS = new Set(['HEADER', 'CLASSES', 'TABLES', 'BLOCKS', 'ENTITIES', 'OBJECTS', 'THUMBNAILIMAGE', 'ACDSDATA']);
const TABLES = new Set(['TABLE', 'ENDTAB', 'ENDSEC', 'VPORT', 'LTYPE', 'LAYER', 'STYLE', 'VIEW', 'UCS', 'APPID', 'DIMSTYLE', 'BLOCK_RECORD', 'VX_TABLE_RECORD', 'VPORT_ENTITY_HEADER']);
const ENTS = new Set(('3DFACE 3DLINE 3DSOLID ACAD_PROXY_ENTITY ACAD_TABLE ARC ARCALIGNEDTEXT ARC_DIMENSION ATTDEF ATTRIB BLOCK BODY CAMERA CIRCLE COORDINATIONMODEL DGNUNDERLAY DIMENSION DWFUNDERLAY ELLIPSE ENDBLK ENDSEC '
  + 'EXTRUDEDSURFACE GEOPOSITIONMARKER HATCH HELIX IMAGE INSERT JUMP LARGE_RADIAL_DIMENSION LAYOUTPRINTCONFIG LEADER LIGHT LINE LOAD LOFTEDSURFACE LWPOLYLINE MESH MLEADER MLINE MPOLYGON MTEXT MULTILEADER NURBSURFACE OLE2FRAME '
  + 'OLEFRAME PDFUNDERLAY PLANESURFACE POINT POINTCLOUD POINTCLOUDEX POLYLINE RAY REGION REPEAT ENDREP REVOLVEDSURFACE RTEXT SECTION SECTIONOBJECT SEQEND SHAPE SOLID SPLINE SURFACE SWEPTSURFACE TEXT TOLERANCE TRACE UNDERLAY VERTEX '
  + 'VIEWPORT WIPEOUT XLINE').split(' '));
const CODEPAGE = /^(ANSI_\d{3,5}|DOS\d{3}|ISO[-_]?8859[-_]?\d+|UTF-?(8|16)|MACINTOSH|BIG5|KSC5601|JOHAB|GB2312|ASCII|US_ASCII|CP\d+)$/i;
/** Okunabilen $ACADVER değerleri; ötekilerde LibreDWG hiçbir nesneyi okumaz */
const VERSIONS = /^AC(1[.]|2[.]|10(0[0-9]|12|14|15|18|21|24|27|32)$)/;
const markText = (b, s, e) => { let r = ''; for (let i = s; i < e && i < s + 64; i++) r += String.fromCharCode(b[i]); return r.trim(); };
const upText = (b, s, e) => { let r = ''; for (let i = s; i < e && i < s + 260; i++) r += String.fromCharCode(b[i]); return r.trim().toUpperCase(); };
/** Bilinen bir varlık adının bir-iki harfi bozulmuş hâli mi (eklenti nesnesinin adı değildir; CLASSES kaydı olmayan eklenti nesnesi olağandır) */
const nearName = (nm) => {
  for (const k of ENTS) { if (k.length !== nm.length) continue; let d = 0; for (let i = 0; i < k.length; i++) if (k.charCodeAt(i) !== nm.charCodeAt(i)) d++; if (d <= (k.length > 5 ? 2 : 1)) return true; }
  return !/^[\w$*. -]+$/.test(nm);
};
/** Nesnenin türünü / yerini belirleyen alt sınıf adları: tek harfi bozulanı LibreDWG tanımaz, nesneyi başka türe ya da bloğa koyar */
const MARKS = 'AcDbEntity AcDbSymbolTable AcDbSymbolTableRecord AcDbLayerTableRecord AcDbBlockTableRecord AcDbLinetypeTableRecord AcDbTextStyleTableRecord AcDbDimStyleTableRecord AcDbBlockBegin AcDbBlockEnd AcDbLine AcDbCircle AcDbArc AcDbText AcDbMText AcDbPolyline AcDb2dPolyline AcDb3dPolyline AcDbVertex AcDb2dVertex AcDb3dPolylineVertex AcDbFace AcDbTrace AcDbBlockReference AcDbHatch AcDbSpline AcDbEllipse AcDbDimension AcDbViewport'
  .split(' ').map((x) => [...x].map((c) => c.charCodeAt(0)));
const SPACES = ['*MODEL_SPACE', '*PAPER_SPACE'];
const oneOff = (k, v) => { if (k.length !== v.length) return false; let d = 0; for (let i = 0; i < k.length; i++) if (k[i] !== v[i]) d++; return d === 1; };
/** Tek harfi bozulmuş bilinen ad → doğrusu (baytlar), değilse null */
function badMark(b, s, e) {
  while (s < e && (b[s] === SP || b[s] === TAB)) s++;
  while (e > s && (b[e - 1] === SP || b[e - 1] === TAB)) e--;
  let near = null;
  for (const m of MARKS) { if (m.length !== e - s) continue; let d = 0; for (let i = 0; i < m.length && d < 2; i++) if (m[i] !== b[s + i]) d++; if (!d) return null; if (d === 1) near = m; }
  return near;
}
/** Geçerli görünen alt sınıf adı (RText: Express Tools yazısı, AcDb ile başlamaz) */
const MARK = /^(AcDb[A-Za-z0-9]|RText$)/;
/** Tablo bölümünde görülebilen alt sınıf adları (bölüm eklentilere kapalıdır) */
const TABLE_MARKS = new Set('AcDbSymbolTable AcDbSymbolTableRecord AcDbDimStyleTable AcDbViewportTableRecord AcDbLinetypeTableRecord AcDbLayerTableRecord AcDbTextStyleTableRecord AcDbViewTableRecord AcDbUCSTableRecord AcDbRegAppTableRecord AcDbDimStyleTableRecord AcDbBlockTableRecord'.split(' '));
/** Adı zorunlu tablo kayıtları */
const NAMED = new Set(['LTYPE', 'LAYER', 'STYLE', 'APPID', 'DIMSTYLE', 'BLOCK_RECORD']);
/** Tutamaç / tutamaç başvurusu taşıyan kodlar (onaltılık olmalı) */
const isHandle = (c) => c === 5 || c === 105 || (c >= 320 && c < 370) || (c >= 390 && c < 400) || c === 480 || c === 481 || c === 1005;
function hexOk(b, s, e) {
  while (s < e && (b[s] === SP || b[s] === TAB)) s++;
  while (e > s && (b[e - 1] === SP || b[e - 1] === TAB)) e--;
  for (let i = s; i < e; i++) { const c = b[i]; if (!((c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102))) return false; }
  return e - s <= 16;
}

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
function numOk(b, s, e, integer = false) {
  while (s < e && (b[s] === SP || b[s] === TAB)) s++;
  while (e > s && (b[e - 1] === SP || b[e - 1] === TAB)) e--;
  if (e <= s || e - s > 512) return false;
  // olağan biçim (işaret, rakamlar, tek nokta) baytlardan: milyonlarca sayıda dizgi ve düzenli ifade kurulmaz; üslü / uzun sayı aşağıda
  if (e - s < (integer ? 16 : 300)) {
    let p = b[s] === 43 || b[s] === 45 ? s + 1 : s, digits = 0, dots = 0;
    for (; p < e; p++) { const c = b[p]; if (c >= 48 && c <= 57) digits++; else if (c === 46 && !integer && !dots) dots = 1; else break; }
    if (p === e) return digits > 0;
  }
  const token = String.fromCharCode(...b.subarray(s, e));
  if (integer) return /^[+-]?\d+$/.test(token) && Number.isSafeInteger(Number(token));
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[EeDd][+-]?\d+)?$/.test(token) && Number.isFinite(Number(token.replace(/[Dd]/, 'E')));
}

/** Tam sayı bekleyen kodlar */
const isInt = (c) => (c >= 60 && c < 100) || (c >= 160 && c < 180) || (c >= 270 && c < 300) || (c >= 370 && c < 390) || (c >= 400 && c < 410) || (c >= 420 && c < 430) || (c >= 440 && c < 460) || (c >= 1060 && c < 1072);
/** 160–169 grupları 64 bittir: JavaScript'in tam gösteremediği büyük değer de geçerlidir, baytlarına dokunulmaz */
const intOk = (b, s, e, code) => numOk(b, s, e, true) || (code >= 160 && code < 170 && /^[+-]?\d{1,20}$/.test(markText(b, s, e)));
/** Metin DXF'te bulunamayacak baytlar: denetim karakterleri (sekme, satır sonu, Ctrl-Z dışında), DEL ve art arda dört 0xFF (boş disk sektörü) */
export function hasJunk(b) {
  let ff = 0;
  for (let i = 0; i < b.length; i++) { const c = b[i]; if (c > 126) { if (c === 127) return true; ff = c === 255 ? ff + 1 : 0; if (ff > 3) return true; } else { ff = 0; if (c < 32 && c !== NL && c !== CR && c !== TAB && c !== 0x1A && c !== 27) return true; } }
  return false;
}
/**
 * Basit nesnelerde olması gerekenler: [alt sınıf, zorunlu kodlar]. Arada silinen baytlar iki nesneyi tek nesnede birleştirir ya da
 * koordinatını yok eder; dosyanın satır düzeni bozulmadığından başka türlü anlaşılmaz.
 */
const SHAPE = { LINE: ['AcDbLine', [10, 20, 11, 21]], CIRCLE: ['AcDbCircle', [10, 20, 40]], ARC: ['AcDbCircle AcDbArc', [10, 20, 40, 50, 51]], POINT: ['AcDbPoint', [10, 20]],
  TEXT: ['AcDbText', [10, 20, 40]], LWPOLYLINE: ['AcDbPolyline', [10, 20]], ELLIPSE: ['AcDbEllipse', [10, 20, 11, 21, 40]], INSERT: ['AcDbBlockReference AcDbMInsertBlock', [2, 10, 20]],
  VIEWPORT: ['AcDbViewport', [10, 20, 40, 41]], MTEXT: ['AcDbMText', [10, 20]], SOLID: ['AcDbTrace', [10, 20]], TRACE: ['AcDbTrace', [10, 20]], '3DFACE': ['AcDbFace', [10, 20]], SPLINE: ['AcDbSpline AcDbHelix', []], HATCH: ['AcDbHatch', [10, 20]] };

/** Konum grupları (10–59) bir kez yazılan türler: ikinci kez görülürse arada silinen baytlar iki nesneyi birleştirmiştir */
const ONCE = new Set(['LINE', 'CIRCLE', 'ARC', 'POINT', 'ELLIPSE', 'SOLID', 'TRACE', '3DFACE']);
/** Satır içinde boşlukla ezilmiş bölge (sayı, kod ya da tutamaç bu kadar boşlukla yazılmaz): satır sonları da gitmiş, kayıtlar birleşmiştir */
const padded = (b, s, e) => { if (e - s > 64) for (let run = 0; s < e; s++) if (b[s] !== SP) run = 0; else if (++run > 39) return true; return false; };
const freeText = (c, sec) => c === 1 || c === 3 || (c === 4 && sec !== 'TABLES') || (c >= 300 && c < 320) || c >= 999;
const HATCH_COUNTS = new Set([78, 79, 91, 92, 93, 95, 96, 97, 98]); // sınır, köşe, düğüm, kaynak, desen, çizgi parçası ve tohum sayıları; ötekiler (renk, biçem, desen türü) 0 yazılınca nesne okunur
/**
 * @param {Uint8Array} b metin DXF (satır sonu \n ya da \r\n)
 * @returns {{status: 'clean'|'repaired', bytes: Uint8Array, dropped: number, badNumbers: number, truncated: boolean, resync: number, odd: number}}
 *   'clean' iken bytes yalnız bölüm içi açıklamalar (999) çıkarıldıysa özgün dizi değildir
 *   odd: yapısı düzgün ama içeriği bozuk satır (tanınmayan kayıt / bölüm adı, onaltılık olmayan tutamaç): baytlara dokunulmaz, okuyucu o
 *   kaydı atlayabileceği için çizim "eksik olabilir" diye bildirilir
 */
export function repairDxfText(b) {
  const n = b.length;
  let at = b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF ? 3 : 0;
  let s1 = 0, e1 = 0, s2 = 0, e2 = 0, next = 0;
  /** at'tan bir satır: [baş, son) ve sonraki satır başı; dosya sonunda satır yoksa false. ended: satır sonu görüldü mü */
  let ls = 0, le = 0, ln = 0, ended = true;
  const line = (p) => { if (p >= n) return false; const i = b.indexOf(NL, p); ended = i >= 0; le = i < 0 ? n : i; ln = i < 0 ? n : i + 1; ls = p; if (le > ls && b[le - 1] === CR) le--; return true; };
  /** Biten nesnenin denetimi: shape (SHAPE kaydı), got (görülen kodlar), alien (başka türün alt sınıfı ya da ikinci tutamaç) */
  let last = 0, stuck = false; // stuck: LibreDWG'yi sonsuz döngüye sokan ya da ardındakileri okutmayan kayıt
  let shape = null; const got = new Set(); let alien = false, app = false;
  /** Biten kaydın genel denetimi: own (kendi tutamacı: 5 sayısı), named (ad görüldü), odd nesne adı (strange). İki tutamaç = arada silinen baytlar iki kaydı birleştirmiş */
  let own = 0, named = true, strange = false, marks = 0; // marks: kayıttaki 100 grubu sayısı
  const checkShape = () => {
    if ((own > 1 && rec !== 'DIMSTYLE') || !named || (strange && !own && recNames.size)) odd++;
    own = 0; named = true; strange = false; marks = 0;
    if (shape && (alien || shape[1].some((c) => !got.has(c)))) odd++; shape = null; };
  const parts = []; let keep = 0, edits = 0; // [keep, …) henüz yazılmamış sağlam aralık; edits: hasar yüzünden yapılan değişiklik
  const cut = (from, to) => { edits++; if (from > keep) parts.push(b.subarray(keep, from)); keep = Math.max(keep, to); };
  /** Kaydı baştan sona at: içinde daha önce yapılan düzeltmeler (0 yazılan sayı) de geri alınır, yoksa yarım kayıt satır düzenini kaydırır */
  let recParts = 0, recKeep = 0;
  const cutRec = (to) => { parts.length = recParts; keep = recKeep; cut(recAt, to); dropped++; if (recBad) { badNumbers--; recBad = false; } };
  const add = (at2, s) => { cut(at2, at2); parts.push(enc.encode(s)); };
  let sec = '', table = false, block = false, poly = false, rec = '', recAt = at, recBad = false, wantSec = false, eof = false;
  let dropped = 0, badNumbers = 0, truncated = false, resync = 0, closed = 0, odd = 0, codepage = false, layerRec = false, acad = false, verAt = -1, anyMark = false, modern = false; const classes = new Set(), recNames = new Set(), blkNames = new Set();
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
      resync++; shape = null;
      const to = sync(s1);
      const drop = rec && !STRUCT.has(rec) && sec !== 'HEADER';
      if (drop) { cutRec(to < 0 ? n : to); } else { if (sec !== 'HEADER') dropped++; cut(s1, to < 0 ? n : to); }
      recBad = false; rec = ''; wantSec = false;
      if (to < 0) { recAt = n; at = n; break; }
      at = recAt = to; continue;
    }
    at = ln;
    if (padded(b, s1, e1) || (!freeText(code, sec) && padded(b, s2, e2))) odd++;
    // Açıklama satırı her yerde geçerlidir; LibreDWG bölüm içinde görünce o bölümün kalanını okumaz. Çıkarılır, hasar sayılmaz
    if (code === 999 && sec) { cut(s1, at); edits--; continue; }
    if (code === 0) {
      if (stuck) { cutRec(s1); stuck = false; }
      last = 0; checkShape(); app = false;
      if (name === 'EOF') {
        closeTo(s1, 'SECTION'); eof = true;
        // Birleşmiş dosyada ilk EOF'tan sonraki kayıtlar okuyucuya ulaşmaz.
        for (let i = at; i < n; i++) if (b[i] > SP && b[i] !== 0x1A) { odd++; break; }
        break;
      }
      if (name === 'SECTION') { closeTo(s1, 'SECTION'); wantSec = true; } else if (name === 'ENDSEC') { closeTo(s1, 'ENDSEC'); if (!sec) { cut(s1, at); } sec = ''; }
      else if (name === 'TABLE') { closeTo(s1, 'TABLE'); table = true; } else if (name === 'ENDTAB') table = false;
      else if (name === 'BLOCK' && sec === 'BLOCKS') { closeTo(s1, 'BLOCK'); block = true; } else if (name === 'ENDBLK' && sec === 'BLOCKS') { if (poly) closeTo(s1, 'SEQEND'); block = false; }
      else if (name === 'POLYLINE') { if (poly) closeTo(s1, 'SEQEND'); poly = true; } else if (name === 'SEQEND') poly = false; else if (poly && name !== 'VERTEX') closeTo(s1, 'SEQEND');
      if (name !== 'SECTION' && name !== 'ENDSEC' && (!sec || sec === 'HEADER' || (sec === 'CLASSES' && name !== 'CLASS'))) odd++; // bölüm başı silinmiş: kayıtlar yanlış bölümde
      if (sec === 'BLOCKS' && !block && !wantSec && name !== 'ENDBLK') odd++; // blok dışında nesne: ENTITIES başlığı ya da BLOCK kaydı silinmiş
      if (!wantSec && ((sec === 'TABLES' && !TABLES.has(name)) || ((sec === 'ENTITIES' || sec === 'BLOCKS') && !ENTS.has(name) && !classes.has(name) && nearName(name)))) odd++;
      recParts = parts.length; recKeep = keep; rec = name; recAt = s1; recBad = false; named = !(sec === 'TABLES' && NAMED.has(name)); strange = (sec === 'ENTITIES' || sec === 'BLOCKS') && !ENTS.has(name) && !classes.has(name);
      if (sec === 'ENTITIES' || sec === 'BLOCKS') { shape = Object.hasOwn(SHAPE, name) ? SHAPE[name] : null; if (shape) { got.clear(); alien = false; app = false; } }
      continue;
    }
    // Görsel stilde sayım alanının (70) hemen ardından 176 gelirse LibreDWG okuyucusu ilerlemeden döner (askı): kayıt okuyucuya verilmez
    if (code === 176 && last === 70 && rec === 'VISUALSTYLE') stuck = true;
    last = code;
    if (code >= 1000) app = true; else if (code === 5 && !app && sec !== 'OBJECTS' && sec !== 'HEADER') own++;
    else if (code === 2 && sec === 'TABLES' && named && NAMED.has(rec) && !app) odd++; // ikinci ad: iki tablo kaydı birleşmiş
    else if (code === 2 && !named) { named = true; if (rec === 'LAYER') layerRec = true; }
    if (shape && !app) { // XDATA'dan önce
      if (code >= 1000) app = true;
      else if (code === 5 && got.has(5)) alien = true;
      else if (code === 100) { const f = badMark(b, s2, e2), m = f ? String.fromCharCode(...f) : markText(b, s2, e2); if (m !== 'AcDbEntity' && !shape[0].split(' ').includes(m)) alien = true; }
      else if (code >= 10 && code < 60 && got.has(code) && ONCE.has(rec)) alien = true;
      got.add(code);
    }
    if (wantSec) { if (code === 2) sec = nameOf(b, s2, e2) || '?'; if (!SECTIONS.has(sec)) odd++; wantSec = false; }
    else if (isHandle(code)) { if (!hexOk(b, s2, e2) && sec !== 'HEADER') odd++; }
    else if (code === 2 && ((rec === 'BLOCK_RECORD' && sec === 'TABLES') || (rec === 'BLOCK' && sec === 'BLOCKS'))) {
      let nm = upText(b, s2, e2);
      const sp = rec === 'BLOCK' && !recNames.has(nm) ? SPACES.find((k) => recNames.has(k) && oneOff(k, nm)) : null; // uzay bloğunun tek harfi bozuk: bütün çizim sıradan bir bloğa düşüyordu
      if (sp) { odd++; cut(s2, e2); parts.push(enc.encode(sp === SPACES[0] ? '*Model_Space' : '*Paper_Space')); nm = sp; }
      (rec === 'BLOCK' ? blkNames : recNames).add(nm);
    }
    else if (code === 100) { // tanınmayan adda LibreDWG ardındaki nesneleri de atlar: tek harfi bozulan düzeltilir, basit nesnede okunamayanın kaydı çıkarılır
      let fix = sec === 'OBJECTS' ? null : badMark(b, s2, e2);
      const known = (sec === 'ENTITIES' || sec === 'BLOCKS') && ENTS.has(rec) && !classes.has(rec) && !app;
      if (known && !marks++ && !fix && !MARK.test(markText(b, s2, e2))) fix = MARKS[0]; // varlığın ilk alt sınıfı budur
      if (marks) anyMark = true;
      if (fix) { odd++; cut(s2, e2); parts.push(Uint8Array.from(fix)); } else if (sec === 'TABLES') { if (!TABLE_MARKS.has(markText(b, s2, e2))) odd++; } else if (known && !STRUCT.has(rec) && !MARK.test(markText(b, s2, e2))) stuck = true; }
    else if (sec === 'HEADER' && code === 9) {
      const v = upText(b, s2, e2), K = '$DWGCODEPAGE'; codepage = v === K; acad = v === '$ACADVER'; if (v === '$CMATERIAL') modern = true; // R2007+
      if (!codepage && v.length === 12) { let d = 0; for (let i = 0; i < 12; i++) if (v[i] !== K[i]) d++; if (d === 1) { odd++; cut(s2, e2); parts.push(enc.encode(K)); codepage = true; } }
    }
    else if (acad && code === 1) { acad = false; if (!VERSIONS.test(upText(b, s2, e2))) { odd++; cut(s2, e2); verAt = parts.length; parts.push(MARKS[0]); } } // sürüm dosya bitince belirlenir
    else if (codepage && code === 3) { // tanınmayan kod sayfasıyla LibreDWG bütün adları bozuk çözer
      codepage = false; if (!CODEPAGE.test(upText(b, s2, e2))) { odd++; cut(s2, e2); parts.push(enc.encode('ANSI_1254')); }
    } else if (code === 1 && rec === 'CLASS') classes.add(nameOf(b, s2, e2));
    else if (isInt(code) && !intOk(b, s2, e2, code)) { // LibreDWG tam sayı olmayan değerde durur, ardındaki her şey kaybolurdu
      const x = numOk(b, s2, e2) ? Number(markText(b, s2, e2).replace(/[Dd]/, 'E')) : NaN, whole = Number.isSafeInteger(x);
      cut(s2, e2); parts.push(enc.encode(whole ? String(x) : '0'));
      if (whole) edits--; // "7.0", "1E2" (başka programların yazımı): değer aynı, hasar değil
      else { if (!recBad) { badNumbers++; recBad = true; } if ((rec === 'HATCH' && HATCH_COUNTS.has(code)) || rec === 'MLINE') stuck = true; } // öğe sayısı bozuk: LibreDWG ardındaki nesneleri de atlar
    }
    else if (isReal(code) && !numOk(b, s2, e2)) { // okunamayan sayı: 0 yazılır (LibreDWG burada okumayı bırakıyordu), nesne "geometrisi hatalı" sayılır
      cut(s2, e2); parts.push(enc.encode('0.0')); if (!recBad) { badNumbers++; recBad = true; }
    }
  }
  if (eof) checkShape();
  if (verAt >= 0) parts[verAt] = enc.encode(!anyMark ? 'AC1009' : modern || isUtf8(b) ? 'AC1027' : 'AC1015');
  if (!odd && hasJunk(b)) odd++;
  if (recNames.size && !layerRec) odd++; // R13+ dosyada en az "0" katmanı bulunur: katman tablosu silinmiş
  if (recNames.size) for (const k of blkNames) if (!recNames.has(k)) { odd++; break; } // blok ile tablo kaydının adı tutmuyor: içerik yanlış bloğa düşer
  if (!eof) {
    truncated = true;
    if (recAt < n && rec && !STRUCT.has(rec)) { cutRec(n); } else if (recAt < n && !rec) cut(recAt, n);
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
  if (!parts.length) return { status: 'clean', bytes: b, dropped: 0, badNumbers: 0, truncated: false, resync: 0, odd };
  let len = 0; for (const p of parts) len += p.length;
  const out = new Uint8Array(len); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return { status: edits || truncated ? 'repaired' : 'clean', bytes: out, dropped, badNumbers, truncated, resync, closed, odd };
}

/**
 * Yalnız ENTITIES (ya da başlık + ENTITIES) içeren DXF geçerlidir ve AutoCAD'de açılır; LibreDWG ise model uzayı bloğu tanımlı değilse
 * nesnelerin HİÇBİRİNİ okumaz. Boş *Model_Space / *Paper_Space tanımı eklenmiş kopya; gerekmiyorsa ya da ENTITIES yoksa null.
 */
export function withModelSpace(b) {
  const n = b.length, val = (s, e) => { while (s < e && b[s] <= SP) s++; while (e > s && b[e - 1] <= SP) e--; return e - s > 32 ? '' : String.fromCharCode(...b.subarray(s, e)); };
  let at = b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF ? 3 : 0, open = false, blocks = false, block = false, put = -1, whole = false;
  while (at < n && put < 0) {
    const start = at; let e = b.indexOf(NL, at); if (e < 0) break;
    const code = val(at, e); at = e + 1; e = b.indexOf(NL, at); if (e < 0) e = n;
    const v = val(at, e).toUpperCase(); at = Math.min(n, e + 1);
    if (code === '0') { if (blocks && (v === 'BLOCK' || v === 'ENDSEC')) { block = v === 'BLOCK'; if (!block) put = start; } else block = false; open = v === 'SECTION' ? start + 1 : 0; continue; }
    if (code !== '2') continue;
    if (block && /^[*$]MODEL_SPACE$/.test(v)) return null;
    if (open) { if (v === 'BLOCKS') blocks = true; else if (v === 'ENTITIES') { put = open - 1; whole = true; } open = 0; }
  }
  if (put < 0) return null;
  const def = (name) => ['0', 'BLOCK', '8', '0', '2', name, '70', '0', '10', '0.0', '20', '0.0', '30', '0.0', '3', name, '1', '', '0', 'ENDBLK', '8', '0'];
  const rows = [...(whole ? ['0', 'SECTION', '2', 'BLOCKS'] : []), ...def('*Model_Space'), ...def('*Paper_Space'), ...(whole ? ['0', 'ENDSEC'] : []), ''];
  const add = enc.encode(rows.join('\r\n'));
  const out = new Uint8Array(n + add.length); out.set(b.subarray(0, put)); out.set(add, put); out.set(b.subarray(put), put + add.length);
  return out;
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
