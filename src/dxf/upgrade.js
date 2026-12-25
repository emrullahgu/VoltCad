// DXF 2007 / 2010 / 2013 / 2018 (AC1021 … AC1032) — tam yazımın son adımı (src/dxf2004.js).
// Yazıcı ve eklentileri kaydı DXF 2004 (AC1018) düzeninde kurar; bu modül bitmiş çift dizisini hedef sürümün düzenine çevirir:
// UTF-8 metin, sürümle gelen gruplar (blok birimi, öznitelik / ölçü sürüm numarası, katman malzemesi, proxy boyları…).
// Tutamaç eklenmez, kayıt silinmez. Saf JS, DOM yok. Belge: docs/features/dxf-surumleri.md
import { recodeBody, isProxyType } from '../proxy/data.js';
import { BLOCK_X } from './tableprops.js';
import { invertedClip } from '../raster/dxfimage.js';

/** Yazılabilen sürümler: AC kodu → AutoCAD yılı */
export const DXF_VERSIONS = Object.freeze({ AC1018: '2004', AC1021: '2007', AC1024: '2010', AC1027: '2013', AC1032: '2018' });

/** Grup kodu metin mi (UTF-8'e açılır); tutamaç, ikili ve sayı grupları dışarıda */
export const isTextCode = (c) => (c >= 0 && c <= 4) || (c >= 6 && c <= 9) || (c >= 300 && c <= 309) || (c >= 410 && c <= 419) || (c >= 430 && c <= 439) || (c >= 470 && c <= 479) || c === 999 || (c >= 1000 && c <= 1003);

// Satır yapısını bozabilecek ya da XML/UTF-8'de geçersiz karakterler kaçışlı kalır
const unsafe = (n) => n < 0x20 || (n >= 0x7f && n < 0xa0) || n === 0x2028 || n === 0x2029 || n === 0xfeff || n === 0xfffe || n === 0xffff;
const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const hexU = (c) => '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');
/** \U+XXXX kaçışlarını aç. mtext: '\\' çifti (yazılan ters eğik çizgi) atlanır: "\\U+00C7" metni harfe dönüşmez */
export function decodeU(s, mtext = false) {
  if (!s.includes('\\U+') && !s.includes('\\u+')) return s;
  const r = s.replace(mtext ? /\\\\|\\U\+([0-9a-f]{4})/gi : /\\U\+([0-9a-f]{4})/gi, (m, h) => { if (!h) return m; const n = parseInt(h, 16); return unsafe(n) ? m : String.fromCharCode(n); });
  return r.replace(LONE, hexU); // eşi olmayan vekil UTF-8'e yazılamaz
}
/** MTEXT metnini 250 karakterlik parçalara böl (3…3, 1); vekil çifti ve kaçış dizisi bölünmez */
export function mtextChunks(s) {
  const out = [];
  let k = 0;
  while (s.length - k > 250) {
    let e = k + 250;
    const hi = s.charCodeAt(e - 1); if (hi >= 0xd800 && hi < 0xdc00) e--;
    const u = s.lastIndexOf('\\U+', e - 1); if (u > k && u + 7 > e) e = u;
    out.push([3, s.slice(k, e)]); k = e;
  }
  out.push([1, s.slice(k)]);
  return out;
}

/** Metin grupları MTEXT biçim kodlu türler: '\\\\' ters eğik çizginin kendisidir */
const MTEXT_LIKE = new Set(['MTEXT', 'MULTILEADER', 'MLEADER', 'DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'ACAD_TABLE', 'TOLERANCE']);
const sub = (r, name) => r.findIndex((p) => p[0] === 100 && String(p[1]).trim() === name);
const xAt = (r) => { const i = r.findIndex((p) => p[0] >= 1000); return i < 0 ? r.length : i; };
/** from'dan sonraki alt sınıfın sonu (sonraki 100 / 101 ya da XDATA) */
const subEnd = (r, from) => { let i = from + 1; while (i < r.length && r[i][0] !== 100 && r[i][0] !== 101 && r[i][0] < 1000) i++; return i; };

function blockRecord(r) {
  let x = 1, s = 0, u = 0;
  const v = r.findIndex((p) => p[0] === 1001 && p[1] === 'VOLTCAD');
  if (v >= 0 && r[v + 1]?.[1] === BLOCK_X) { x = parseInt(r[v + 2]?.[1], 10) ? 1 : 0; s = parseInt(r[v + 3]?.[1], 10) ? 1 : 0; const more = r[v + 4]?.[0] >= 1000 && r[v + 4][0] !== 1001; r.splice(more ? v + 1 : v, more ? 3 : 4); } // ardında başka öğe (_blockanno) varsa 1001 başlığı kalır
  const d = r.findIndex((p) => p[0] === 1000 && p[1] === 'DesignCenter Data'); // XDATA kalır: AutoCAD da yeni sürümlerde yazar
  if (d >= 0) { const n = r.slice(d).filter((p) => p[0] === 1070); u = parseInt(n[1]?.[1], 10) || 0; }
  if (r.some((p) => p[0] === 280)) return;
  r.splice(xAt(r), 0, [70, String(u)], [280, String(x)], [281, String(s)]);
}
function attribute(r, ver) {
  const a = Math.max(sub(r, 'AcDbAttribute'), sub(r, 'AcDbAttributeDefinition'));
  if (a < 0) return;
  const e = subEnd(r, a), n = r.slice(a, e).filter((p) => p[0] === 280).length;
  if (!n) r.splice(e, 0, [280, '0']); // konum kilidi (R2007+)
  if (ver >= 'AC1024' && n < 2) r.splice(a + 1, 0, [280, '0']); // sürüm numarası (R2010+)
}
/** Alt sınıfın başına sürüm numarası (280 = 0, R2010+) */
function version(r, name) { const a = sub(r, name); if (a >= 0 && r[a + 1]?.[0] !== 280) r.splice(a + 1, 0, [280, '0']); }

function mtext(r) {
  const a = sub(r, 'AcDbMText'), e = a < 0 ? 0 : subEnd(r, a), at = r.findIndex((p, i) => i > a && i < e && (p[0] === 3 || p[0] === 1));
  if (a < 0 || at < 0) return;
  let b = at; while (b < e && r[b][0] === 3) b++;
  if (b < e && r[b][0] === 1) b++;
  r.splice(at, b - at, ...mtextChunks(decodeU(r.slice(at, b).map((p) => p[1]).join(''), true)));
}

/** Bir kaydın kaçışlı metinleri UTF-8'e (AC1021+). MTEXT parçaları (3…1) yeniden bölünmez: bkz. mtext() */
export function utf8Pairs(type, r) {
  const m = MTEXT_LIKE.has(type);
  if (r.some((p) => p[0] === 100 && String(p[1]).trim() === 'AcDbModelerGeometry')) return r.map((p) => (p[0] === 8 ? [8, decodeU(p[1])] : p)); // şifreli SAT metni açılmaz
  return r.map((p) => (isTextCode(+p[0]) && typeof p[1] === 'string' && p[1].includes('\\') ? [p[0], decodeU(p[1], m)] : p));
}
/** Kaynak yamasında (src/dxf/patchwriter.js) taze metin: kaynağın sürümü UTF-8 ise kaçışlar açılır */
export function freshText(type, r, ver) {
  if (ver < 'AC1021') return r;
  if (type === 'MTEXT') { r = r.map((p) => [...p]); mtext(r); }
  return utf8Pairs(type, r);
}
/** Kaynak yamasında bütün taze kayıt: kaynağın sürümünün grupları (tam yazımdaki gibi) + metin. material: kaynağın 'Global' malzemesi */
export function freshRecord(type, r, ver, material = null) {
  if (ver < 'AC1021') return r;
  r = r.map((p) => [...p]);
  versionGroups(type, r, ver, material);
  return freshText(type, r, ver);
}

/** Sürümle gelen, kaydın kendi içeriğinden üretilebilen gruplar (r yerinde değişir) */
function versionGroups(t, r, ver, material) {
  switch (t) {
    case 'LAYER': if (material && !r.some((p) => p[0] === 347)) { const k = r.findIndex((p) => p[0] === 390); r.splice(k < 0 ? xAt(r) : k + 1, 0, [347, material]); } break;
    case 'ATTRIB': case 'ATTDEF': attribute(r, ver); break;
    case 'DIMENSION': case 'ARC_DIMENSION': case 'LARGE_RADIAL_DIMENSION': if (ver >= 'AC1024') version(r, 'AcDbDimension'); break;
    case 'ACAD_TABLE': if (ver >= 'AC1024') version(r, 'AcDbTable'); break;
    case '3DSOLID': {
      let a = sub(r, 'AcDb3dSolid');
      if (a < 0) { a = xAt(r); r.splice(a, 0, [100, 'AcDb3dSolid']); } // R2000 kaynağının kaydında alt sınıf yok
      if (!r.some((p) => p[0] === 350)) r.splice(a + 1, 0, [350, '0']); // geçmiş nesnesi yok
      break;
    }
    default:
  }
}
/** 'Global' malzemenin tutamacı (yoksa null) */
export function globalMaterial(P) {
  for (let i = 0; i < P.length; i++) if (P[i][0] === 0 && P[i][1] === 'MATERIAL') {
    let h = null, k = i + 1;
    for (; k < P.length && P[k][0] !== 0; k++) { if (P[k][0] === 5) h ??= P[k][1]; if (P[k][0] === 1) { if (P[k][1] === 'Global') return h; break; } }
    i = k - 1;
  }
  return null;
}

/**
 * Bitmiş AC1018 çiftleri → hedef sürümün çiftleri (yeni dizi).
 * @param {Array<[number, string]>} P
 * @param {string} ver AC1021 | AC1024 | AC1027 | AC1032
 * @returns {Array<[number, string]>}
 */
export function upgradePairs(P, ver) {
  if (!DXF_VERSIONS[ver] || ver === 'AC1018') { classCounts(P); return P; }
  const out = [];
  const material = globalMaterial(P);
  let sec = '';
  for (let i = 0; i < P.length;) {
    let e = i + 1; while (e < P.length && P[e][0] !== 0) e++;
    let r = P.slice(i, e);
    const head = r[0], t = head[1];
    i = e;
    if (t === 'SECTION') sec = r[1]?.[1];
    if (t === 'SECTION' && sec === 'HEADER') header(r, ver);
    else if (sec === 'CLASSES') { if (t === 'CLASS' && !r.some((p) => p[0] === 91)) { const k = r.findIndex((p) => p[0] === 90); r.splice(k + 1, 0, [91, '0']); } }
    else switch (t) {
      case 'BLOCK_RECORD': blockRecord(r); break;
      case 'MTEXT': mtext(r); break;
      case 'IMAGE': case 'WIPEOUT': {
        const inv = ver >= 'AC1024' && invertedClip.get(head); // ters kırpma: DXF 2004'teki eşdeğer çokgen yerine kendi grubu (290)
        if (inv) { const a = r.findIndex((p) => p[0] === 71); let b = a; while (b < r.length && [71, 91, 14, 24].includes(r[b][0])) b++; if (a >= 0) r.splice(a, b - a, ...inv.map((p) => [...p])); }
        break;
      }
      default: versionGroups(t, r, ver, material);
    }
    if (sec === 'ENTITIES' || sec === 'BLOCKS' || isProxyType(t)) r = recodeBody(t, r, ver);
    for (const p of utf8Pairs(t, r)) out.push(p);
  }
  return out;
}

/** CLASS kayıtlarına örnek sayısı (91, R2004+): R2000 kaynağından gelen sınıflarda yoktur */
function classCounts(P) {
  let i = P.findIndex((p, k) => p[0] === 0 && p[1] === 'SECTION' && P[k + 1]?.[1] === 'CLASSES');
  if (i < 0) return;
  for (let at = -1, on = false; i < P.length; i++) {
    const [c, v] = P[i];
    if (c === 0) { if (on && at >= 0) { P.splice(at + 1, 0, [91, '0']); i++; } at = -1; on = v === 'CLASS'; if (v === 'ENDSEC') break; } else if (c === 90) at = i; else if (c === 91) on = false;
  }
}

function header(r, ver) {
  const v = (name) => r.findIndex((p) => p[0] === 9 && p[1] === name);
  let k = v('$ACADVER'); if (k >= 0) r[k + 1] = [1, ver];
  k = v('$ACADMAINTVER'); if (k >= 0) r[k + 1] = [ver >= 'AC1032' ? 90 : 70, '0'];
  k = v('$XCLIPFRAME'); if (k >= 0 && ver >= 'AC1024') r[k + 1] = [280, parseInt(r[k + 1][1], 10) ? '1' : '0']; // R2010: 290 → 280 (0/1/2)
}

/** Kaynak DXF'in $ACADVER'i (yama için saklanan metinden) */
export const srcDxfVersion = (doc) => /\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*(AC\d{4})/.exec(String(doc?._srcDxf?.text || '').slice(0, 8192))?.[1] || '';
/** Kaynak yaması hedef sürümü verir mi: aynı sürüm ya da DXF 2000 kaynağı DXF 2004 istenirken (sürüm yükseltmek için dosya baştan yazılmaz) */
export const patchKeeps = (doc, ver) => { const s = srcDxfVersion(doc); return s === ver || (ver === 'AC1018' && s === 'AC1015'); };

// Baştan yazımda yeniden kurulan ya da yalnız varsayılan görünüm taşıyan kayıtlar: eksilmeleri kayıp sayılmaz
const REBUILT = new Set(['DICTIONARY', 'ACDBDICTIONARYWDFLT', 'DICTIONARYVAR', 'XRECORD', 'VISUALSTYLE', 'SCALE', 'ACDBPLACEHOLDER', 'SORTENTSTABLE', 'IMAGEDEF_REACTOR', 'IDBUFFER', 'CELLSTYLEMAP', 'TABLECONTENT', 'TABLEGEOMETRY']);
/** Sürüm değişince (kaynak yaması yok) kaynakta olup yazılmayan adlı görünüm / UCS kayıtları ve OBJECTS nesneleri: {tür: adet}. Varlıklar kayıp raporundadır */
export function sourceDrops(src, out) {
  const count = (s) => {
    const m = new Map(), at = (n) => new RegExp('\\n[ \\t]*2[ \\t]*\\r?\\n' + n + '[ \\t]*\\r?\\n').exec(s)?.index ?? -1;
    for (const [a, re] of [[at('TABLES'), /\n[ \t]*0[ \t]*\r?\n(VIEW|UCS|ENDSEC)[ \t]*\r?(?=\n)/g], [at('OBJECTS'), /\n[ \t]*0[ \t]*\r?\n([A-Z_][^\s]*)[ \t]*\r?(?=\n)/g]]) {
      if (a < 0) continue;
      re.lastIndex = a;
      for (let x; (x = re.exec(s)) && x[1] !== 'ENDSEC';) m.set(x[1], (m.get(x[1]) || 0) + 1);
    }
    return m;
  };
  const o = count(out), r = {};
  for (const [k, n] of count(src)) { const d = n - (o.get(k) || 0); if (d > 0 && !REBUILT.has(k)) r[k] = d; }
  return r;
}

/** Yazılan DXF metninde SAT verisi (grup 1) taşıyan katı sayısı; R2013 öncesi sürümde 0. Kaynak yamasına eklenen katıyı da sayar */
export function satSolids(text) {
  if (!((/\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*(AC\d{4})/.exec(text.slice(0, 8192))?.[1] || '') >= 'AC1027')) return 0;
  const re = /\n[ \t]*0[ \t]*\r?\n(?:3DSOLID|REGION|BODY)[ \t]*\r?\n/g;
  let n = 0;
  while (re.exec(text)) {
    for (let i = re.lastIndex; i < text.length;) {
      const a = text.indexOf('\n', i), b = a < 0 ? -1 : text.indexOf('\n', a + 1), c = parseInt(text.slice(i, a < 0 ? text.length : a), 10);
      if (c === 1) n++;
      if (c === 0 || c === 1 || b < 0 || Number.isNaN(c)) break;
      i = b + 1;
    }
  }
  return n;
}
