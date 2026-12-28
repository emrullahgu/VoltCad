// Dış referans (XREF) yönetimi — saf mantık (DOM yok). Arayüz ve komutlar: src/ext/xref.js.
//
// Veri modeli (AutoCAD ile aynı yapı):
//   doc.blocks.get(AD) = { name, basePoint, entities, _xref: {...} }   dış referans bloğu (DXF BLOCK 70 bayrağı 4, bindirme 8)
//     _xref = { path        kayıtlı yol (DXF BLOCK grup kodu 1; tam / göreli / yalnız dosya adı)
//               pathType    'full' | 'relative' | 'none'
//               found       en son bulunduğu mutlak yol (masaüstü) — null: bulunamadı / web
//               file        dosya adı, overlay (bindirme), status (XREF_STATUS), hash (FNV-1a), size, loadedAt, units
//               nested      içerdiği iç içe dış referans blok adları, parents: bu referansı içeren üst referanslar
//               via         {üst referans: bu dosyanın o üst dosyada kayıtlı yolu}; yalnız iç içe kullanılan referansta path ilk üstünkidir
//               saved       UNLOAD sırasında saklanan bağımlı katman durumları (VISRETAIN) }
//   Bağımlı katman, blok, çizgi tipi ve yazı stilleri "AD|X" (DXF 70 bayrağı 16 + 32). Katman 0 ve Defpoints ile
//   Continuous / ByLayer / ByBlock önek almaz. Yeniden adlandırma ve tek tek XBIND: src/xrefsym.js.
//   İç içe dış referans (referans dosyasının içindeki XREF) ayrı bir dış referans bloğu olur (AutoCAD gibi; katmanları "ALT|KATMAN").
//
// BIND ad çakışma politikası ezdxf.xref ConflictPolicy'den (ezdxf, src/ezdxf/xref.py, MIT lisansı) uyarlanmıştır — kod
// kopyalanmadı, yalnız kural tanımları alındı:
//   KEEP        aynı adlı kaynak varsa mevcut olan kullanılır, gelen yok sayılır (yoksa ad aynen alınır)
//   XREF_PREFIX her zaman "<xref>$N$<ad>" (N: benzersiz olana dek 0, 1, 2…) — AutoCAD BIND (Bağla) davranışı
//   NUM_PREFIX  yalnız çakışmada "$N$<ad>"
// Bağlama türleri (AutoCAD -XREF Bind / XBIND iletişim kutusu): 'bind' (Bağla) varsayılan XREF_PREFIX,
// 'insert' (Ekle — sıradan blok gibi) varsayılan KEEP.

import { UNIT_METERS } from './units.js';
import { ACI, ACI_TWIN, rgbIntToHex } from './colors.js';
import { blockRefName } from './blockref.js';
import { lwValue } from './geometry.js';
import { ltypeDef, parseStyles } from './textltype.js';
import { layerPlotProps } from './plot/layerprops.js'; // Ü4.6
import { commitAcross } from './multicommit.js';
import { nfc } from './filename.js';
import { t, N_ } from './i18n.js';
import { registry as EXT } from './ext-api.js';

export const XREF_STATUS = { LOADED: 'loaded', UNLOADED: 'unloaded', NOTFOUND: 'notfound', RELOAD: 'reload', UNRESOLVED: 'unresolved' };
// Etiket tabloları worker'ın da içe aktardığı modülde: N_ ile işaretli Türkçe kaynak, gösterimde t() ile çevrilir.
export const STATUS_LABEL = {
  loaded: N_('Yüklü'), unloaded: N_('Yüklenmedi (boşaltıldı)'), notfound: N_('Bulunamadı'), reload: N_('Yeniden yüklenmeli'), unresolved: N_('Çözülmedi'),
};
export const CONFLICT = { KEEP: 'keep', XREF_PREFIX: 'xref_prefix', NUM_PREFIX: 'num_prefix' };
export const CONFLICT_LABEL = {
  keep: N_('Mevcut olanı koru (KEEP)'), xref_prefix: N_('Her zaman AD$0$ öneki (XREF_PREFIX)'), num_prefix: N_('Çakışmada $0$ öneki (NUM_PREFIX)'),
};
export const PATH_LABEL = { full: N_('Tam yol'), relative: N_('Göreli yol'), none: N_('Yol yok') };

// ---------------------------------------------------------------- yollar

const DRIVE = /^[A-Za-z]:[\\/]/;
/** Mutlak yol mu (Windows sürücü / UNC / POSIX) */
export const isAbsPath = (p) => typeof p === 'string' && (DRIVE.test(p) || /^[\\/]{2}[^\\/]/.test(p) || p.startsWith('/'));
/** Yolun ayırıcısı: Windows biçimi ise "\", değilse "/" */
export const sepOf = (p) => (/\\/.test(p || '') || DRIVE.test(p || '') ? '\\' : '/');
const parts = (p) => String(p || '').split(/[\\/]+/).filter((s) => s !== '');
const winLike = (p) => DRIVE.test(p) || /^[\\/]{2}/.test(p) || /\\/.test(p);

/** Kök ("C:", "\\\\sunucu\\pay", "/" ya da "") ve kalan parçalar */
export function splitPath(p) {
  p = String(p || '');
  if (DRIVE.test(p)) return { root: p.slice(0, 2).toUpperCase(), parts: parts(p.slice(3)), unc: false };
  if (/^[\\/]{2}[^\\/]/.test(p)) { const q = parts(p); return { root: `\\\\${q[0]}\\${q[1] || ''}`, parts: q.slice(2), unc: true }; }
  if (p.startsWith('/')) return { root: '/', parts: parts(p) };
  return { root: '', parts: parts(p) };
}
/** "." ve ".." çözülmüş yol (kök korunur) */
export function normalizePath(p) {
  const s = splitPath(p), sep = sepOf(p);
  const out = [];
  for (const q of s.parts) {
    if (q === '.') continue;
    if (q === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else if (!s.root) out.push('..'); continue; }
    out.push(q);
  }
  if (!s.root) return out.join(sep) || '.';
  if (s.root === '/') return '/' + out.join('/');
  return s.root + sep + out.join(sep);
}
export const baseName = (p) => { const q = parts(p); return q.length ? q[q.length - 1] : ''; };
export function dirName(p) {
  const s = splitPath(p), sep = sepOf(p);
  const q = s.parts.slice(0, -1);
  if (!s.root) return q.join(sep);
  if (s.root === '/') return '/' + q.join('/');
  return s.root + sep + q.join(sep);
}
/** Kayıtlı yolun türü: yalnız dosya adı → 'none', mutlak → 'full', diğerleri → 'relative' */
export function pathTypeOf(p) {
  if (!p) return 'none';
  if (isAbsPath(p)) return 'full';
  return /[\\/]/.test(p) ? 'relative' : 'none';
}
export function joinPath(dir, rel) {
  if (!dir) return normalizePath(rel);
  if (isAbsPath(rel)) return normalizePath(rel);
  const sep = sepOf(dir);
  return normalizePath(dir.replace(/[\\/]+$/, '') + sep + String(rel).replace(/[\\/]+/g, sep));
}
const keyOf = (p, win) => { const t = nfc(p); return win ? t.toLowerCase() : t; }; // NFC: macOS iletişim kutuları NFD yol verir
/** İki mutlak yol aynı dosyayı mı gösteriyor (Windows'ta büyük/küçük harf duyarsız) */
export function samePath(a, b) {
  if (!a || !b) return false;
  const w = winLike(a) || winLike(b);
  return keyOf(normalizePath(a).replace(/\//g, w ? '\\' : '/'), w) === keyOf(normalizePath(b).replace(/\//g, w ? '\\' : '/'), w);
}
/** fromDir klasöründen to dosyasına göreli yol (farklı sürücü / kök → null) */
export function relativePath(fromDir, to) {
  if (!fromDir || !to || !isAbsPath(fromDir) || !isAbsPath(to)) return null;
  const a = splitPath(normalizePath(fromDir)), b = splitPath(normalizePath(to));
  const w = winLike(fromDir) || winLike(to);
  if (keyOf(a.root.replace(/\//g, '\\'), w) !== keyOf(b.root.replace(/\//g, '\\'), w)) return null;
  let i = 0;
  while (i < a.parts.length && i < b.parts.length - 1 && keyOf(a.parts[i], w) === keyOf(b.parts[i], w)) i++;
  const up = a.parts.length - i;
  const sep = w ? '\\' : '/';
  const rest = b.parts.slice(i);
  return (up ? Array(up).fill('..') : ['.']).concat(rest).join(sep);
}
/** Kaydedilecek yol: istenen türe göre (göreli yapılamıyorsa tam yol) */
export function makeStoredPath(abs, hostPath, type = 'full') {
  if (!abs) return '';
  if (type === 'none') return baseName(abs);
  if (type === 'relative') { const r = hostPath ? relativePath(dirName(hostPath), abs) : null; if (r) return r; }
  return normalizePath(abs);
}
/**
 * Dosyanın aranacağı mutlak yollar (AutoCAD arama sırası): kayıtlı tam yol → ana çizim klasörüne göre göreli yol →
 * ana çizim klasöründe dosya adı → son bulunan yol. Yinelenenler atılır.
 */
export function candidatePaths(stored, hostPath, found = null) {
  const out = [];
  const add = (p) => { if (p && isAbsPath(p) && !out.some((q) => samePath(q, p))) out.push(normalizePath(p)); };
  const hostDir = hostPath && isAbsPath(hostPath) ? dirName(hostPath) : null;
  if (stored && isAbsPath(stored)) add(stored);
  else if (stored && hostDir) add(joinPath(hostDir, stored));
  if (stored && hostDir) add(joinPath(hostDir, baseName(stored)));
  add(found);
  return out;
}

// ---------------------------------------------------------------- adlar, birimler, özet

const BAD_NAME = /[<>\\/":;?*|,=`\x00-\x1f]/g;
/** Blok/katman adı için geçersiz karakterleri "_" yapar (AutoCAD sembol adı kuralları) */
export const sanitizeName = (s) => String(s || '').replace(BAD_NAME, '_').replace(/^\s+|\s+$/g, '').slice(0, 255) || 'XREF';
/** Dosya adından dış referans adı (uzantısız) */
export const xrefNameFromFile = (f) => sanitizeName(baseName(f).replace(/\.(dwg|dxf)$/i, ''));
const hasCI = (map, n) => { const u = String(n).toUpperCase(); for (const k of map.keys()) if (String(k).toUpperCase() === u) return true; return false; };
/** Belgede kullanılmayan blok adı (base, base_2, base_3 …) */
export function uniqueBlockName(doc, base) {
  let n = sanitizeName(base), k = 2;
  const b = n;
  while (hasCI(doc.blocks, n) || [...doc.layers.keys()].some((l) => l.toUpperCase().startsWith(n.toUpperCase() + '|'))) n = `${b}_${k++}`;
  return n;
}

/** 32 bit FNV-1a özeti (dosya değişikliği algılama — "yeniden yüklenmeli" durumu) */
export function fnv1a(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let h = 0x811c9dc5;
  for (let i = 0; i < u8.length; i++) { h ^= u8[i]; h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0') + ':' + u8.length;
}

/** INSUNITS → metre (DXF başvurusu $INSUNITS; 0 = birimsiz) */
export const INSUNITS_M = UNIT_METERS;
/** Kaynak birimden hedef birime ölçek çarpanı (biri birimsiz/bilinmiyorsa 1 — AutoCAD INSUNITS kuralı) */
export function unitFactor(src, dst) {
  const a = INSUNITS_M[src], b = INSUNITS_M[dst];
  return a && b ? a / b : 1;
}

// ---------------------------------------------------------------- sorgular

/**
 * Gerçek dış referans bloğu mu: yeni meta verisi (status) şart. Eski XATTACH'ın (main.js, app.xattachLegacy) gömülü
 * "XREF_<dosya>" blokları yalnız `_xref: {file, time}` taşır — onlar sıradan bloktur (içerik DXF'e yazılır, palette listelenmez).
 */
export const isXrefBlock = (b) => !!b?._xref && typeof b._xref.status === 'string';
/** Belgedeki dış referans blokları (ad → blok) */
export function xrefBlocks(doc) {
  const m = new Map();
  for (const [n, b] of doc.blocks) if (isXrefBlock(b)) m.set(n, b);
  return m;
}
/** "AD|..." biçimli bağımlı sembolün sahibi olan dış referans adı (yoksa null) */
export function xrefOfDependent(doc, name) {
  const s = String(name || '');
  const i = s.indexOf('|');
  if (i <= 0) return null;
  const x = s.slice(0, i);
  for (const [n, b] of doc.blocks) if (isXrefBlock(b) && n.toUpperCase() === x.toUpperCase()) return n;
  return null;
}
const isDep = (n, x) => String(n).toUpperCase().startsWith(String(x).toUpperCase() + '|');
const depLayers = (doc, x) => [...doc.layers.keys()].filter((k) => isDep(k, x));
const depBlocks = (doc, x) => [...doc.blocks.keys()].filter((k) => isDep(k, x));
const depKeys = (map, x) => (map ? [...map.keys()].filter((k) => isDep(k, x)) : []);
const up = (s) => String(s || '').toUpperCase();
const LT_FREE = new Set(['', 'BYLAYER', 'BYBLOCK', 'CONTINUOUS']);
const TEXT_TYPES = new Set(['TEXT', 'MTEXT', 'ATTRIB', 'ATTDEF']);
/** Yazı nesnesinin yazı stili adı (yazı değilse null; boş ad = Standard) */
const textStyleOf = (e) => (!TEXT_TYPES.has(e?.type) ? null : (e.text && typeof e.text === 'object' ? e.text.styleName : e.styleName) || 'Standard');
const setTextStyle = (x, n) => { if (x.text && typeof x.text === 'object') x.text = { ...x.text, styleName: n }; else x.styleName = n; };
/** Dış referansın bağımlı sembolleri: {layers, blocks, ltypes, styles} (tablo anahtarları) */
export const dependentsOf = (doc, x) => ({ layers: depLayers(doc, x), blocks: depBlocks(doc, x), ltypes: depKeys(doc.ltypes, x), styles: depKeys(doc.textStyles, x) });

/** Varlık listesinde (attribs dahil) INSERT/DIMENSION başvurularını gezer */
function eachRef(list, fn) {
  for (const e of list || []) {
    if (!e) continue;
    if (blockRefName(e)) fn(e);
  }
}
/** Bu dış referansı kullanan yerler: {model: [id], layouts: [{L, ids|idx}], blocks: Set(ad)} */
export function referencesOf(doc, name) {
  const model = [];
  for (const id of doc.order) { const e = doc.items.get(id)?.e; if (e?.type === 'INSERT' && e.name === name) model.push(id); }
  const layouts = [];
  for (const L of doc.layouts || []) {
    if (L._doc) { const ids = L._doc.order.filter((id) => { const e = L._doc.items.get(id)?.e; return e?.type === 'INSERT' && e.name === name; }); if (ids.length) layouts.push({ L, ids }); }
    else { const idx = (L.entities || []).map((e, i) => (e?.type === 'INSERT' && e.name === name ? i : -1)).filter((i) => i >= 0); if (idx.length) layouts.push({ L, idx }); }
  }
  const blocks = new Set();
  for (const [bn, b] of doc.blocks) { if (bn === name) continue; eachRef(b.entities, (e) => { if (e.type === 'INSERT' && e.name === name) blocks.add(bn); }); }
  return { model, layouts, blocks, count: model.length + layouts.reduce((s, x) => s + (x.ids || x.idx).length, 0) };
}

/** Yalnız başka bir dış referansın içinden kullanılıyor mu (ana çizimin kendi eklemesi / bloğu yok): yolu üst dosyaya göredir */
export function isNestedOnly(doc, name) {
  if (!doc.blocks.get(name)?._xref?.parents?.length) return false;
  const r = referencesOf(doc, name);
  return !r.count && r.blocks.size > 0 && [...r.blocks].every((p) => isXrefBlock(doc.blocks.get(p)) || doc.blocks.get(p)?._xdep || xrefOfDependent(doc, p));
}
/** Kayıtlı yolun göreli olduğu dosya: iç içe referansta üst referansın dosyası, değilse ana çizim */
export function xrefHostPath(doc, name, host) {
  if (isNestedOnly(doc, name)) for (const p of doc.blocks.get(name)._xref.parents) { const f = doc.blocks.get(p)?._xref?.found; if (f) return f; }
  return host;
}
/** Dış referansın aday yolları (iç içe olan önce üst dosyanın klasörüne göre) */
export function xrefCandidates(doc, name, host) {
  const x = doc.blocks.get(name)._xref, base = xrefHostPath(doc, name, host), out = candidatePaths(x.path, base, x.found);
  if (base !== host) for (const p of candidatePaths(x.path, host)) if (!out.some((q) => samePath(q, p))) out.push(p);
  return out;
}

/** Palet satırları: dış referanslar (iç içe olanlar üstlerinin altında) */
export function listXrefs(doc) {
  const xs = xrefBlocks(doc);
  const rows = [];
  for (const [name, b] of xs) {
    const x = b._xref, refs = referencesOf(doc, name);
    const parents = [...refs.blocks].filter((p) => xs.has(p) || [...xs.keys()].some((q) => isDep(p, q)));
    rows.push({
      kind: 'xref', name, status: x.status || XREF_STATUS.UNRESOLVED, statusLabel: STATUS_LABEL[x.status] ? t(STATUS_LABEL[x.status]) : x.status,
      overlay: !!x.overlay, path: x.path || '', pathType: x.pathType || pathTypeOf(x.path), found: x.found || null, file: x.file || baseName(x.path),
      size: x.size || 0, loadedAt: x.loadedAt || null, units: x.units ?? null, count: refs.count, nestedIn: parents, nested: x.nested || [],
      layers: depLayers(doc, name).length, blocks: depBlocks(doc, name).length, ltypes: depKeys(doc.ltypes, name).length, styles: depKeys(doc.textStyles, name).length,
    });
  }
  // üst düzey önce, iç içe olanlar üstlerinin ardından
  const top = rows.filter((r) => !r.nestedIn.length || r.count);
  const out = [];
  const seen = new Set();
  const visit = (r, depth) => {
    if (seen.has(r.name)) return;
    seen.add(r.name); out.push({ ...r, depth });
    for (const n of r.nested) { const c = rows.find((q) => q.name === n); if (c) visit(c, depth + 1); }
  };
  top.sort((a, b) => a.name.localeCompare(b.name, 'tr')).forEach((r) => visit(r, 0));
  rows.forEach((r) => visit(r, 0));
  return out;
}

/** Aynı paletteki altlıklar: gömülü resim / taranmış PDF (IMAGE + _src) */
export function listUnderlays(doc) {
  const m = new Map();
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (e?.type !== 'IMAGE' || !e._src) continue;
    let g = m.get(e._src);
    if (!g) { g = { kind: 'image', name: e._name || t('Resim'), type: /\.pdf$/i.test(e._name || '') ? 'PDF' : t('Resim'), ids: [], hidden: 0, size: Math.round((e._src.length * 3) / 4), w: e.imageSize?.x || 0, h: e.imageSize?.y || 0 }; m.set(e._src, g); }
    g.ids.push(id);
    if (e.isVisible === false) g.hidden++;
  }
  return [...m.values()].map((g) => ({ ...g, count: g.ids.length, status: g.hidden === g.ids.length ? 'unloaded' : 'loaded', statusLabel: g.hidden === g.ids.length ? N_('Gizli (boşaltıldı)') : g.hidden ? N_('Kısmen gizli ({n})') : N_('Gömülü'), statusParams: { n: g.hidden } }));
}

// ---------------------------------------------------------------- içerik kurma

const LAYER_KEYS = ['color', 'aci', 'off', 'frozen', 'locked', 'lt', 'lw', 'transparency', 'plot', 'desc'];
export const pickLayerProps = (L) => { const o = {}; for (const k of LAYER_KEYS) if (L && L[k] !== undefined) o[k] = L[k]; return o; };
/** libredwg katman kaydı → VoltCAD katman özellikleri (document.load ile aynı kural) */
export function layerFromDb(l) {
  let color = l.colorIndex >= 1 && l.colorIndex <= 255 ? ACI[l.colorIndex] : '#ffffff';
  if (l.color != null && l.color >= 0 && !(l.colorIndex >= 1 && l.colorIndex <= 255)) color = rgbIntToHex(l.color);
  return { color, off: !!l.off || l.colorIndex < 0, frozen: !!l.frozen, locked: !!l.locked, lt: (l.lineType || '').toUpperCase(), lw: lwValue(l.lineweight), ...layerPlotProps(l), ...(ACI_TWIN.has(l.colorIndex) ? { aci: l.colorIndex } : {}) }; // aci: ikiz ACI (CTB araması)
}
const KEEP_LAYER = (n) => n === '0' || String(n).toUpperCase() === 'DEFPOINTS';
const MS_RE = /^\*model_space$/i, SPACE_RE = /^\*(model|paper)_space/i;

const sameBase = (a, b) => !!a && !!b && up(nfc(baseName(a))) === up(nfc(baseName(b)));
/** İki iç içe referans kaydı aynı dosya mı: ilk aday yolları karşılaştırılır; yol yoksa (web) dosya adı */
const sameNested = (q, path, cands) => sameBase(q.path, path) && (q.cands.length && cands.length ? samePath(q.cands[0], cands[0]) : true);
/** Ana çizimdeki dış referans bloğu, parent dosyasının içindeki path başvurusuyla aynı dosya mı */
function sameNestedBlock(b, path, cands, parent, doc, bn) {
  const x = b._xref;
  if (!sameBase(x.path || x.file, path) && !sameBase(x.found, path)) return false;
  if (!x.found || !cands.length) return true;
  if (cands.some((p) => samePath(p, x.found))) return true;
  if (!(x.parents || []).includes(parent)) return false;
  // üst dosyada yol değişmiş: eski dosyayı başkası da (öteki üst referans, ana çizim) kullanıyorsa ayrı referans gerekir
  return (x.via?.[parent] ?? x.path) === path || (x.parents.length === 1 && isNestedOnly(doc, bn));
}

/**
 * Ayrıştırılmış referans dosyasından (parser.worker çıktısı) dış referans içeriği kurar.
 * @param {object} db     {header, layers, blocks, entities, xrefs?}
 * @param {string} name   dış referans (blok) adı
 * @param {object} [o]    {doc: ana belge — iç içe referans adları için, parentPath: okunan dosyanın yolu, takenNames,
 *                         shared: aynı okuma işleminde görülen iç içe referanslar [{name, path, cands}] (ortak dosya bir kez)}
 * @returns {{entities, layers:[{name, src, props}], blocks:[{name, src, basePoint, entities}], nested:[{src, name, path, overlay}], units, ltypes, basePoint}}
 */
export function buildXrefContent(db, name, { doc = null, takenNames = new Set(), parentPath = null, shared = [] } = {}) {
  const pre = (n) => `${name}|${n}`;
  // iç içe dış referanslar (dosyadaki BLOCK 70 bayrağı 4)
  const xtab = new Map();
  for (const x of db.xref?.table || db.xrefs || []) xtab.set(String(x.name).toUpperCase(), x);
  for (const b of db.blocks || []) if ((b.flags & 4) && !xtab.has(String(b.name).toUpperCase())) xtab.set(String(b.name).toUpperCase(), { name: b.name, path: b.xrefPath || '', overlay: !!(b.flags & 8) });
  const nested = [];
  const foreign = (n) => { const i = String(n).indexOf('|'); return i > 0 && xtab.has(up(String(n).slice(0, i))); }; // iç içe referansın bağımlı sembolü
  const nestedName = new Map(); // dosyadaki ad (büyük harf) → ana çizimdeki ad ('' : bindirme, gösterilmez)
  for (const [k, x] of xtab) {
    if (x.overlay) { nestedName.set(k, ''); continue; } // iç içe bindirme (overlay) taşınmaz (AutoCAD kuralı)
    // aynı dosya zaten bağlıysa o referans paylaşılır; yalnız dosya ADI aynı olan başka dosya ayrı referans olur
    const cands = candidatePaths(x.path, parentPath);
    let host = shared.find((q) => sameNested(q, x.path, cands))?.name || null;
    if (!host && doc) for (const [bn, b] of doc.blocks) if (isXrefBlock(b) && bn !== name && (!takenNames.has(up(bn)) || cands.some((p) => samePath(p, b._xref.found))) && sameNestedBlock(b, x.path, cands, name, doc, bn)) { host = bn; break; }
    if (!host) {
      host = sanitizeName(x.name);
      let i = 2;
      const base = host;
      while ((doc && hasCI(doc.blocks, host)) || host.toUpperCase() === name.toUpperCase() || takenNames.has(host.toUpperCase())) host = `${base}_${i++}`;
    }
    takenNames.add(host.toUpperCase());
    if (!shared.some((q) => q.name === host)) shared.push({ name: host, path: x.path || '', cands });
    nestedName.set(k, host);
    nested.push({ src: x.name, name: host, path: x.path || '', overlay: false });
  }
  const blockMap = new Map(); // dosyadaki blok adı → ana çizimdeki ad
  for (const b of db.blocks || []) {
    if (SPACE_RE.test(b.name)) continue;
    const k = String(b.name).toUpperCase();
    if (nestedName.has(k) || foreign(b.name)) continue;
    blockMap.set(b.name, pre(b.name));
  }
  /** Dosyanın kendi dış referansına bağlı "ALT|X" sembolü: ana çizimdeki adı (bindirme / bilinmeyen: tek parça ad) */
  const depName = (n) => {
    const i = String(n).indexOf('|');
    if (i <= 0) return pre(n);
    const h = nestedName.get(up(String(n).slice(0, i)));
    return h ? `${h}|${String(n).slice(i + 1)}` : pre(String(n).replace(/\|/g, '$0$'));
  };
  const layerName = (l) => { const n = l || '0'; return KEEP_LAYER(n) ? (String(n).toUpperCase() === 'DEFPOINTS' ? 'Defpoints' : '0') : depName(n); };
  // çizgi tipleri ve yazı stilleri: dosyada tanımlı olan "AD|X" olur; tanımsız ad olduğu gibi kalır (ana çizimin tanımı kullanılır)
  const srcLt = new Map(), srcSt = parseStyles((db.styles || []).filter((q) => q?.name));
  for (const lt of db.ltypes || []) { try { const d = lt?.name && !LT_FREE.has(up(lt.name)) && ltypeDef(lt); if (d) srcLt.set(up(lt.name), d); } catch { /* bozuk kayıt */ } }
  const ltName = (n) => (LT_FREE.has(up(n)) || !srcLt.has(up(n)) ? n : depName(srcLt.get(up(n)).name));
  const stName = (n) => { const q = srcSt.get(up(n || 'Standard')); return q ? depName(q.name) : n; };
  const usedLayers = new Set();
  const ren = (e) => {
    const x = structuredClone(e);
    delete x.ownerBlockRecordSoftId; delete x.imageDefReactorHandle; if (x._idef) delete x._idef.h0; // Ü2.4: başka dosyanın tutamaçları
    x.layer = layerName(x.layer);
    usedLayers.add(x.layer);
    if (x.lineType) x.lineType = ltName(x.lineType);
    const st = textStyleOf(x);
    if (st != null) { const nn = stName(st); if (nn !== st) setTextStyle(x, nn); }
    if (blockRefName(x)) {
      const k = String(x.name).toUpperCase();
      if (nestedName.has(k)) { const nn = nestedName.get(k); if (!nn) return null; x.name = nn; }
      else x.name = blockMap.get(x.name) || pre(x.name);
    }
    if (x.attribs) x.attribs = x.attribs.map(ren).filter(Boolean);
    return x;
  };
  const ms = (db.blocks || []).find((b) => MS_RE.test(b.name))?.handle;
  const entities = (db.entities || [])
    .filter((e) => e && !e.isInPaperSpace && e.type !== 'VIEWPORT' && (!ms || !e.ownerBlockRecordSoftId || e.ownerBlockRecordSoftId === ms))
    .map(ren).filter(Boolean);
  const blocks = [];
  for (const b of db.blocks || []) {
    const hn = blockMap.get(b.name);
    if (!hn) continue;
    blocks.push({ name: hn, src: b.name, basePoint: b.basePoint || { x: 0, y: 0, z: 0 }, entities: (b.entities || []).map(ren).filter(Boolean) });
  }
  const layers = [];
  const seen = new Set();
  const propsOf = (l) => { const p = layerFromDb(l); return { ...p, lt: up(ltName(p.lt)) }; };
  for (const l of db.layers || []) {
    const hn = layerName(l.name);
    if (foreign(l.name)) { // üst dosyada saklanan iç içe katman durumu (VISRETAIN): iç içe referans yüklenirken uygulanır
      const nx = nested.find((q) => isDep(hn, q.name));
      if (nx) (nx.layerStates ||= {})[hn] = propsOf(l);
      if (!usedLayers.has(hn) || nx) continue;
    }
    if (KEEP_LAYER(l.name) && hn === '0') continue;
    if (seen.has(hn.toUpperCase())) continue;
    seen.add(hn.toUpperCase());
    layers.push({ name: hn, src: l.name, props: propsOf(l) });
  }
  for (const n of usedLayers) if (!seen.has(n.toUpperCase()) && n !== '0' && !nested.some((q) => isDep(n, q.name))) { seen.add(n.toUpperCase()); layers.push({ name: n, src: n.includes('|') ? n.slice(n.indexOf('|') + 1) : n, props: { color: '#ffffff', off: false, frozen: false, locked: false, lt: '', lw: null } }); }
  const ins = db.xref?.insbase || db.header?.INSBASE;
  const ltypeDefs = new Map(), textStyleDefs = new Map();
  for (const [k, d] of srcLt) if (!foreign(k)) { const n = depName(d.name); ltypeDefs.set(up(n), { ...d, name: n, ...(d.elems ? { elems: d.elems.map((q) => (q.style ? { ...q, style: stName(q.style) } : q)) } : {}) }); }
  for (const [k, d] of srcSt) if (!foreign(k)) { const n = depName(d.name); textStyleDefs.set(up(n), { ...d, name: n }); }
  return { entities, layers, blocks, nested, units: db.header?.INSUNITS ?? null, ltypeDefs, textStyleDefs, basePoint: ins && Number.isFinite(ins.x) ? { x: ins.x, y: ins.y, z: ins.z || 0 } : null };
}

// ---------------------------------------------------------------- belgeye uygulama (dönüşüm geri alınabilir: xrefTransaction)

/** Belgenin blok/katman/pafta durumunun hafif kopyası (blok nesneleri değiştirilmez, yerine yenisi konur) */
export function snapshot(doc) {
  return {
    blocks: [...doc.blocks.entries()],
    layers: [...doc.layers.entries()].map(([k, L]) => [k, { ...L }]),
    layouts: (doc.layouts || []).map((L) => [L, L.entities]),
    ltypes: [...(doc.ltypes || [])], styles: [...(doc.textStyles || [])],
  };
}
/** Kopyadaki duruma döner (Map nesneleri yerinde güncellenir: pafta belgeleri aynı Map'leri paylaşır) */
export function restoreSnapshot(doc, s) {
  doc.blocks.clear(); for (const [k, b] of s.blocks) doc.blocks.set(k, b);
  doc.layers.clear(); for (const [k, L] of s.layers) doc.layers.set(k, { ...L });
  for (const [L, ents] of s.layouts) L.entities = ents;
  for (const [map, rows] of [[doc.ltypes, s.ltypes], [doc.textStyles, s.styles]]) if (map && rows) { map.clear(); for (const [k, v] of rows) map.set(k, v); }
}
const sameLayer = (a, b) => {
  if (a === b) return true;
  if (!a || !b) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => a[k] === b[k]);
};
/**
 * İki kopya arasındaki fark: yalnız işlemin dokunduğu bloklar, katmanlar ve pafta varlık listeleri.
 * Geri al / yinele yalnız bunları geri yazar — işlemden SONRA kayıtsız değişen bloklar (BLOCK, sembol ekleme) ve
 * katman özellikleri (renk, aç/kapa…) korunur (arrays.js'teki dokunulan-blok yaklaşımı gibi).
 */
export function diffSnapshots(a, b) {
  const ba = new Map(a.blocks), bb = new Map(b.blocks), la = new Map(a.layers), lb = new Map(b.layers);
  const blocks = [], layers = [], layouts = [];
  for (const k of new Set([...ba.keys(), ...bb.keys()])) if (ba.get(k) !== bb.get(k)) blocks.push([k, ba.get(k), bb.get(k)]);
  for (const k of new Set([...la.keys(), ...lb.keys()])) if (!sameLayer(la.get(k), lb.get(k))) layers.push([k, la.get(k), lb.get(k)]);
  const pa = new Map(a.layouts);
  for (const [L, ents] of b.layouts) if (pa.has(L) && pa.get(L) !== ents) layouts.push([L, pa.get(L), ents]);
  const byRef = (x = [], y = []) => { const p = new Map(x), q = new Map(y); return { rows: [...new Set([...p.keys(), ...q.keys()])].filter((k) => p.get(k) !== q.get(k)).map((k) => [k, p.get(k), q.get(k)]), before: x.map(([k]) => k), after: y.map(([k]) => k) }; };
  return {
    blocks, layers, layouts, ltypes: byRef(a.ltypes, b.ltypes), styles: byRef(a.styles, b.styles),
    blockOrder: { before: a.blocks.map(([k]) => k), after: b.blocks.map(([k]) => k) },
    layerOrder: { before: a.layers.map(([k]) => k), after: b.layers.map(([k]) => k) },
  };
}
/** Map'e (yerinde) dokunulan anahtarları yazar; yeniden eklenen anahtar olursa sıra hedef kopyadaki sıraya göre kurulur */
function patchMap(map, rows, idx, order, copy) {
  let readd = false;
  for (const r of rows) {
    const v = r[idx];
    if (v === undefined) map.delete(r[0]);
    else { if (!map.has(r[0])) readd = true; map.set(r[0], copy ? { ...v } : v); }
  }
  if (!readd) return;
  const pos = new Map(order.map((k, i) => [k, i]));
  const cur = [...map.entries()];
  const known = cur.filter(([k]) => pos.has(k)).sort((x, y) => pos.get(x[0]) - pos.get(y[0]));
  const rest = cur.filter(([k]) => !pos.has(k));
  map.clear();
  for (const [k, v] of known.concat(rest)) map.set(k, v);
}
/** Farkı belgeye uygular: dir 'before' (geri al) ya da 'after' (yinele) */
export function applyDiff(doc, d, dir) {
  const i = dir === 'before' ? 1 : 2;
  patchMap(doc.blocks, d.blocks, i, d.blockOrder[dir], false);
  patchMap(doc.layers, d.layers, i, d.layerOrder[dir], true);
  if (doc.ltypes && d.ltypes) patchMap(doc.ltypes, d.ltypes.rows, i, d.ltypes[dir], false);
  if (doc.textStyles && d.styles) patchMap(doc.textStyles, d.styles.rows, i, d.styles[dir], false);
  for (const r of d.layouts) r[0].entities = r[i];
}
/** İki kopya arasında değişen blok adları */
export function changedBlocks(a, b) {
  const ma = new Map(a.blocks), mb = new Map(b.blocks), out = new Set();
  for (const [k, v] of ma) if (mb.get(k) !== v) out.add(k);
  for (const k of mb.keys()) if (!ma.has(k)) out.add(k);
  return out;
}
/** Verilen blokları (doğrudan / dolaylı) kullanan tüm blok adları dahil kapanış */
export function blockClosure(doc, names) {
  const set = new Set(names);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [bn, b] of doc.blocks) {
      if (set.has(bn)) continue;
      let hit = false;
      eachRef(b.entities, (e) => { if (set.has(e.name)) hit = true; });
      if (hit) { set.add(bn); grew = true; }
    }
  }
  return set;
}
/** Değişen blokları kullanan çizim öğelerini (model + paftalar) yeniden kurar */
export function rebuildRefs(doc, names) {
  if (!names || !names.size) return 0;
  const set = blockClosure(doc, names);
  let n = 0;
  const run = (d) => {
    let k = 0;
    for (const it of d.items.values()) { if (set.has(blockRefName(it.e))) { d._build(it); k++; } }
    if (k) d.emit('change');
    n += k;
  };
  run(doc);
  for (const L of doc.layouts || []) if (L._doc) run(L._doc);
  return n;
}
/**
 * Dış referans işlemini tek geri alınabilir adım olarak uygular.
 * mutate() blok/katman tablolarını değiştirir ve isteğe bağlı {changes} (model varlık değişiklikleri) ile
 * {linked} (açık pafta belgesi → değişiklikler; Map ya da [belge, değişiklikler] dizisi) döndürür. Pafta değişiklikleri
 * o belgelerin kendi commit hattından geçer ve model adımına bağlanır (commitAcross): model geri alınınca/yinelenince
 * onlar da geri alınır/yinelenir.
 * lead: geri al adımının (blok/katman farkı kancalarıyla) yazılacağı belge — etkin belge (pafta açıkken pafta belgesi);
 * düzenleyicinin Ctrl+Z'si etkin belgenin yığınını kullandığından tek geri al tüm işlemi döndürür. Varsayılan: doc.
 * onSide(ileri mi, sonuç): katman adını izleyen öteki durumlar (pencere katman ayarları, filtreler…); yap / geri al / yinele.
 */
export function xrefTransaction(doc, label, mutate, { onRefresh = null, lead = null, onSide = null } = {}) {
  const before = snapshot(doc);
  let res;
  try { res = mutate() || {}; } catch (err) { restoreSnapshot(doc, before); throw err; }
  const diff = diffSnapshots(before, snapshot(doc));
  const names = new Set(diff.blocks.map(([k]) => k));
  const refresh = () => { rebuildRefs(doc, names); onRefresh?.(); };
  // yalnız dokunulan bloklar/katmanlar geri yazılır (tam kopya geri yüklemesi sonraki kayıtsız blok/katman değişikliklerini silerdi)
  const per = new Map();
  const add = (d, ch) => { if (d && ch?.length) per.set(d, [...(per.get(d) || []), ...ch]); };
  add(doc, res.changes);
  for (const [d, ch] of res.linked || []) add(d, ch);
  commitAcross(lead || doc, per, label, { undo: () => { applyDiff(doc, diff, 'before'); onSide?.(false, res); refresh(); }, redo: () => { applyDiff(doc, diff, 'after'); onSide?.(true, res); refresh(); } });
  onSide?.(true, res);
  refresh();
  return res;
}
/** Geri al kaydı olmadan uygular (açılışta otomatik çözümleme): kirli bayrağı korunur */
export function applySilently(doc, mutate) { return EXT.sideState ? EXT.sideState.quietly(doc, () => silent(doc, mutate)) : silent(doc, mutate); }
function silent(doc, mutate) {
  const before = snapshot(doc), dirty = doc.dirty;
  const res = mutate() || {};
  rebuildRefs(doc, changedBlocks(before, snapshot(doc)));
  doc.dirty = dirty;
  return res;
}

/** Ana çizimin (bağımlı içerik dışında) kullandığı semboller: {layers, ltypes, styles} (çizgi tipi ve stil BÜYÜK harf) */
function hostUses(doc) {
  const u = { layers: new Set(), ltypes: new Set(), styles: new Set() };
  const visit = (e) => {
    if (!e) return;
    if (e.layer) u.layers.add(e.layer);
    if (e.lineType) u.ltypes.add(up(e.lineType));
    const st = textStyleOf(e); if (st) u.styles.add(up(st));
    if (Array.isArray(e.attribs)) e.attribs.forEach(visit);
  };
  for (const it of doc.items.values()) visit(it.e);
  for (const L of doc.layouts || []) {
    if (L._doc) for (const it of L._doc.items.values()) visit(it.e); else (L.entities || []).forEach(visit);
    for (const vp of L.viewports || []) for (const o of Object.values(vp.layerOvr || {})) if (o?.lt) u.ltypes.add(up(o.lt));
  }
  for (const b of doc.blocks.values()) if (!isXrefBlock(b) && !b._xdep) (b.entities || []).forEach(visit);
  for (const [n, L] of doc.layers) if (L.lt && (!String(n).includes('|') || u.layers.has(n))) u.ltypes.add(up(L.lt));
  for (const [k, d] of doc.ltypes || []) if (!k.includes('|') || u.ltypes.has(k)) for (const q of d?.elems || []) if (q.style) u.styles.add(up(q.style));
  return u;
}
/** Bağımlı sembolleri kaldırır; ana çizimde kullanılan katman / çizgi tipi / stil kalır. onLayer(ad, katman): silinmeden önce */
function dropDependents(doc, x, uses, onLayer = null) {
  for (const k of depLayers(doc, x)) { onLayer?.(k, doc.layers.get(k)); if (!uses.layers.has(k)) doc.layers.delete(k); }
  for (const k of depBlocks(doc, x)) doc.blocks.delete(k);
  for (const k of depKeys(doc.ltypes, x)) if (!uses.ltypes.has(k)) doc.ltypes.delete(k);
  for (const k of depKeys(doc.textStyles, x)) if (!uses.styles.has(k)) doc.textStyles.delete(k);
}

/**
 * Dış referans içeriğini yükler / yeniden yükler (XATTACH ve XRELOAD).
 * VISRETAIN = 1: önceden var olan bağımlı katmanların ana çizimdeki durumu (renk, açık/kapalı, dondur, kilit, çizgi tipi,
 * kalınlık) korunur; 0: dosyadaki değerlere döner (AutoCAD VISRETAIN).
 */
export function loadXref(doc, name, content, meta = {}, { visretain = true } = {}) {
  const old = doc.blocks.get(name);
  if (old && !isXrefBlock(old)) throw new Error(t('"{name}" dış referans değil (sıradan blok)', { name }));
  const x0 = old?._xref || {};
  const saved = x0.saved || {};
  const prev = new Map();
  const prevCI = new Map(Object.entries(saved).map(([k, v]) => [up(k), v])); // dosyada yalnız harf büyüklüğü değişen katmanın durumu da korunur
  for (const k of depLayers(doc, name)) { prev.set(k, doc.layers.get(k)); prevCI.set(up(k), doc.layers.get(k)); }
  const uses = hostUses(doc);
  for (const k of depBlocks(doc, name)) doc.blocks.delete(k);
  for (const [map, defs, used] of [[doc.ltypes, content.ltypeDefs, uses.ltypes], [doc.textStyles, content.textStyleDefs, uses.styles]]) {
    for (const k of depKeys(map, name)) if (!defs?.has(k) && !used.has(k)) map.delete(k);
    if (map && defs) for (const [k, d] of defs) map.set(k, d);
  }
  for (const b of content.blocks) doc.blocks.set(b.name, { name: b.name, basePoint: b.basePoint, ...(b.annotative ? { annotative: true } : {}), entities: b.entities, _xdep: name });
  const keep = new Set();
  for (const { name: ln, props } of content.layers) {
    if (ln === '0') continue;
    keep.add(ln);
    if (ln === 'Defpoints') { if (!hasCI(doc.layers, 'Defpoints')) doc.layers.set('Defpoints', { name: 'Defpoints', ...props }); continue; }
    const p = prev.get(ln) || saved[ln] || prevCI.get(up(ln));
    const base = { name: ln, off: false, frozen: false, locked: false, ...props, _xdep: name };
    const L = visretain && p ? { ...base, ...pickLayerProps(p) } : base;
    if (L !== base && L.lt && String(L.lt).includes('|') && !doc.ltypes?.has(up(L.lt))) L.lt = base.lt; // saklanan çizgi tipi dosyadan kalkmış
    doc.layers.set(ln, L);
  }
  for (const k of prev.keys()) if (!keep.has(k) && !uses.layers.has(k)) doc.layers.delete(k);
  const x = { ...x0, ...meta, status: XREF_STATUS.LOADED, nested: content.nested.map((n) => n.name), units: content.units };
  delete x.saved; delete x.note; // önceki "bulunamadı" açıklaması
  doc.blocks.set(name, { name, basePoint: content.basePoint || old?.basePoint || { x: 0, y: 0, z: 0 }, entities: content.entities, _xref: x });
  // iç içe referans yer tutucuları (içerikleri ayrıca yüklenir)
  for (const n of content.nested) {
    const b = doc.blocks.get(n.name);
    const parents = new Set(b?._xref?.parents || []); parents.add(name);
    if (isXrefBlock(b)) { setXrefMeta(doc, n.name, { parents: [...parents], via: { ...b._xref.via, [name]: n.path } }); followParentPath(doc, n.name); }
    else doc.blocks.set(n.name, { name: n.name, basePoint: { x: 0, y: 0, z: 0 }, entities: [], _xref: { path: n.path, pathType: pathTypeOf(n.path), file: baseName(n.path), overlay: false, status: XREF_STATUS.UNRESOLVED, parents: [name], via: { [name]: n.path }, found: null, ...(n.layerStates ? { saved: n.layerStates } : {}) } });
  }
  return x;
}

/** Yalnız iç içe kullanılan referansın yolu ilk üst referansının dosyasındaki yolu izler; yeni yol başka dosyayı gösteriyorsa eski yer (found) unutulur */
function followParentPath(doc, name) {
  const x = doc.blocks.get(name)?._xref, p = x?.parents?.[0], path = x?.via?.[p];
  if (!path || path === x.path || !isNestedOnly(doc, name)) return;
  const at = candidatePaths(path, doc.blocks.get(p)?._xref?.found)[0];
  setXrefMeta(doc, name, { path, pathType: pathTypeOf(path), file: baseName(path), ...(!at || samePath(at, x.found) ? {} : { found: null }) });
}
/** Üst referans artık bu referansı göstermiyor */
function dropParent(doc, name, parent) {
  const x = doc.blocks.get(name)._xref, via = { ...x.via };
  delete via[parent];
  setXrefMeta(doc, name, { parents: (x.parents || []).filter((q) => q !== parent), via });
  followParentPath(doc, name);
}

/** Döngü kuran iç içe eklemeleri çıkarır: names içindeki referans, kendisine geri dönen bir referansı göstermez → çıkarılan adlar */
export function breakXrefCycles(doc, names) {
  const kids = (n) => doc.blocks.get(n)?._xref?.nested || [], cut = [];
  const reaches = (from, to, seen = new Set()) => from === to || (!seen.has(from) && (seen.add(from), kids(from).some((k) => reaches(k, to, seen))));
  for (const n of names) for (const k of [...kids(n)]) {
    if (!reaches(k, n)) continue;
    const keep = (e) => !(e?.type === 'INSERT' && e.name === k);
    for (const bn of [n, ...depBlocks(doc, n)]) { const b = doc.blocks.get(bn); if (!(b.entities || []).every(keep)) doc.blocks.set(bn, { ...b, entities: b.entities.filter(keep) }); }
    setXrefMeta(doc, n, { nested: kids(n).filter((q) => q !== k) });
    const c = doc.blocks.get(k);
    if (isXrefBlock(c)) dropParent(doc, k, n);
    cut.push(k);
  }
  return cut;
}
/** Yeniden yüklenen üst dosyadan kalkmış iç içe referanslar: başka kullanan yoksa bağımlı sembolleriyle silinir. rows: [üst, iç içe ad][] */
export function dropStaleNested(doc, rows) {
  const gone = [];
  for (const [p, n] of rows) {
    const b = doc.blocks.get(n);
    if (!isXrefBlock(b) || doc.blocks.get(p)?._xref?.nested?.includes(n)) continue;
    const parents = (b._xref.parents || []).filter((q) => q !== p), refs = referencesOf(doc, n);
    const uses = hostUses(doc), D = dependentsOf(doc, n);
    const used = D.layers.some((k) => uses.layers.has(k)) || D.ltypes.some((k) => uses.ltypes.has(k)) || D.styles.some((k) => uses.styles.has(k)); // ana çizimde kullanılan sembolü sahipsiz kalmasın
    if (parents.length || refs.count || refs.blocks.size || used) { dropParent(doc, n, p); continue; }
    doc.blocks.delete(n);
    dropDependents(doc, n, uses);
    gone.push(n, ...dropStaleNested(doc, (b._xref.nested || []).map((k) => [n, k])));
  }
  return gone;
}

/** Yeni dış referans bloğu (içerikle) — ad çakışırsa hata */
export function attachXref(doc, name, content, meta = {}, opts = {}) {
  if (doc.blocks.has(name)) throw new Error(t('"{name}" adında blok zaten var', { name }));
  return loadXref(doc, name, content, meta, opts);
}

/** Durum/meta günceller (blok nesnesi yenilenir) */
export function setXrefMeta(doc, name, patch) {
  const b = doc.blocks.get(name);
  if (!isXrefBlock(b)) throw new Error(t('"{name}" dış referansı yok', { name }));
  doc.blocks.set(name, { ...b, _xref: { ...b._xref, ...patch } });
  return doc.blocks.get(name)._xref;
}

/** Bu referansın iç içe çocuklarından yalnız ona ait olanlar (başka yerde kullanılmayan) */
function ownedNested(doc, name) {
  const out = [];
  const b = doc.blocks.get(name);
  for (const n of b?._xref?.nested || []) {
    const c = doc.blocks.get(n);
    if (!isXrefBlock(c)) continue;
    const refs = referencesOf(doc, n);
    const others = [...refs.blocks].filter((p) => p !== name && !isDep(p, name));
    if (!refs.count && !others.length) out.push(n);
  }
  return out;
}

/** UNLOAD: içerik ve bağımlı semboller kaldırılır, eklemeler ve yol kalır; katman durumları saklanır */
export function unloadXref(doc, name) {
  const b = doc.blocks.get(name);
  if (!isXrefBlock(b)) throw new Error(t('"{name}" dış referansı yok', { name }));
  const kids = ownedNested(doc, name);
  const saved = { ...(b._xref.saved || {}) };
  dropDependents(doc, name, hostUses(doc), (k, L) => { saved[k] = pickLayerProps(L); });
  doc.blocks.set(name, { ...b, entities: [], _xref: { ...b._xref, status: XREF_STATUS.UNLOADED, saved } });
  for (const k of kids) if (doc.blocks.get(k)?._xref?.status !== XREF_STATUS.UNLOADED) unloadXref(doc, k);
  return { nested: kids };
}

/**
 * DETACH: dış referans, eklemeleri, bağımlı katman/blokları ve yalnız ona ait iç içe referanslar kaldırılır.
 * @returns {{changes, linked: Map, paperDeletes:[{pd, ids}], removed:[ad], newLayers, ltypeMap}}  changes: model eklemelerinin silinmesi ve ad
 *   değişiklikleri; linked: açık paftalardaki ad değişiklikleri; paperDeletes: açık paftalarda silinecek eklemeler
 */
export function detachXref(doc, name) {
  const b = doc.blocks.get(name);
  if (!isXrefBlock(b)) throw new Error(t('"{name}" dış referansı yok', { name }));
  const refs = referencesOf(doc, name);
  const xparents = [...refs.blocks].filter((p) => isXrefBlock(doc.blocks.get(p)) || xrefOfDependent(doc, p));
  if (xparents.length) throw new Error(t('"{name}" iç içe dış referanstır ({parents} içinde) — üst referansı ayırın ya da bağlayın', { name, parents: xparents.join(', ') }));
  const removed = [];
  const changes = refs.model.map((id) => ({ id, before: structuredClone(doc.items.get(id).e), after: null }));
  const paperDeletes = [];
  for (const r of refs.layouts) {
    if (r.ids) paperDeletes.push({ pd: r.L._doc, ids: r.ids });
    else { const drop = new Set(r.idx); r.L.entities = r.L.entities.filter((_, i) => !drop.has(i)); }
  }
  // sıradan blokların içindeki eklemeler (kullanıcı XREF eklemesini bloğa almış olabilir)
  for (const bn of refs.blocks) { const pb = doc.blocks.get(bn); if (pb && !isXrefBlock(pb) && !pb._xdep) doc.blocks.set(bn, { ...pb, entities: pb.entities.filter((e) => !(e?.type === 'INSERT' && e.name === name)) }); }
  const gone = new Set(refs.model);
  const layouts = (doc.layouts || []).map((L) => { // açık paftada silinecek eklemeler de kullanım sayılmaz
    const ids = new Set(paperDeletes.filter((q) => q.pd === L._doc).flatMap((q) => q.ids));
    return ids.size ? { ...L, _doc: { items: new Map([...L._doc.items].filter(([id]) => !ids.has(id))) } } : L;
  });
  const uses = hostUses({ items: new Map([...doc.items].filter(([id]) => !gone.has(id))), layouts, blocks: doc.blocks, layers: doc.layers, ltypes: doc.ltypes });
  const rm = (x) => {
    const kids = ownedNested(doc, x);
    doc.blocks.delete(x);
    removed.push(x);
    dropDependents(doc, x, uses);
    for (const k of kids) if (isXrefBlock(doc.blocks.get(k))) {
      // çocuğun başka üstü kalmadıysa o da ayrılır
      const r2 = referencesOf(doc, k);
      if (!r2.count && ![...r2.blocks].some((p) => doc.blocks.has(p))) rm(k);
      else dropParent(doc, k, x);
    }
  };
  rm(name);
  // ana çizimin kullandığı bağımlı semboller kalır; referans gidince "AD|X" geçersiz ad olur → "AD$0$X"
  const maps = { layers: new Map(), blocks: new Map(), ltypes: new Map(), styles: new Map() };
  for (const x of removed) {
    const D = dependentsOf(doc, x), to = (map, k) => bindTargetName(k.slice(x.length + 1), x, { exists: (n) => hasCI(map, n) }).name;
    for (const [map, keys, m] of [[doc.textStyles, D.styles, maps.styles], [doc.ltypes, D.ltypes, maps.ltypes]]) for (const k of keys) {
      const d = map.get(k), n = to(map, d.name || k);
      map.delete(k); map.set(up(n), { ...d, name: n }); m.set(k, n);
    }
    for (const k of D.layers) { const n = to(doc.layers, k), { _xdep, ...L } = doc.layers.get(k); doc.layers.delete(k); doc.layers.set(n, { ...L, name: n }); maps.layers.set(k, n); }
  }
  const linked = new Map();
  if (maps.layers.size || maps.ltypes.size || maps.styles.size) {
    const r = renameHostRefs(doc, maps, { skipBlocks: (bn, q) => isXrefBlock(q) || q._xdep });
    changes.push(...r.changes.filter((c) => !gone.has(c.id)));
    for (const [d, ch] of r.linked) { const del = new Set(paperDeletes.filter((q) => q.pd === d).flatMap((q) => q.ids)), l = ch.filter((c) => !del.has(c.id)); if (l.length) linked.set(d, l); }
  }
  return { changes, linked, paperDeletes, removed, newLayers: [...maps.layers], ltypeMap: maps.ltypes };
}
/** detachXref paperDeletes → xrefTransaction {linked}: açık pafta belgesi başına silme değişiklikleri */
export function paperDeleteChanges(paperDeletes) {
  const per = new Map();
  for (const { pd, ids } of paperDeletes || []) {
    const ch = per.get(pd) || [];
    for (const id of ids) { const it = pd.items.get(id); if (it && !ch.some((c) => c.id === id)) ch.push({ id, before: structuredClone(it.e), after: null }); }
    per.set(pd, ch);
  }
  return per;
}

/** Bağlanabilir mi: yüklü ya da içeriği bellekte olan (yeniden yüklenmeli / bulunamadı) referans */
export const isBindable = (b) => isXrefBlock(b) && (b._xref.status === XREF_STATUS.LOADED || ((b._xref.status === XREF_STATUS.RELOAD || b._xref.status === XREF_STATUS.NOTFOUND) && (b.entities || []).length > 0));

/** Adlar üst referans önce olacak sırada: "*" ile ayırma / bağlamada iç içe referans üstünden önce işlenmez */
export function parentsFirst(doc, names) {
  const want = new Set(names), out = new Set(), seen = new Set();
  const visit = (n) => { if (seen.has(n)) return; seen.add(n); for (const p of doc.blocks.get(n)?._xref?.parents || []) if (want.has(p)) visit(p); out.add(n); };
  want.forEach(visit);
  return [...out];
}

/** Bağlama hedef adı (ConflictPolicy). anon: anonim adların son numarası (Map) — çok bloklu referansta baştan aranmasın */
export function bindTargetName(src, xname, { exists, type = 'bind', policy = null, anon: last = null }) {
  const pol = policy || (type === 'insert' ? CONFLICT.KEEP : CONFLICT.XREF_PREFIX);
  const anon = src.startsWith('*');
  if (anon) { const L = src.slice(1).replace(/\d+$/, '') || 'U'; let n = last?.get(L) || 1; while (exists(`*${L}${n}`)) n++; last?.set(L, n); return { name: `*${L}${n}`, reuse: false }; }
  if (pol === CONFLICT.KEEP) return { name: src, reuse: exists(src) };
  if (pol === CONFLICT.NUM_PREFIX && !exists(src)) return { name: src, reuse: false };
  for (let n = 0; ; n++) {
    const cand = pol === CONFLICT.NUM_PREFIX ? `$${n}$${src}` : `${xname}$${n}$${src}`;
    if (!exists(cand)) return { name: cand, reuse: false };
  }
}

/**
 * Varlığın katman / blok / çizgi tipi / yazı stili adlarını eşlemeye göre değiştirir; değişiklik yoksa aynı nesneyi döndürür.
 * maps: {layers, blocks, ltypes, styles} — çizgi tipi ve stil anahtarları BÜYÜK harf.
 */
export function renameRefs(e, maps) {
  if (!e) return e;
  let x = e;
  const w = () => (x === e ? (x = { ...e }) : x);
  if (e.layer && maps.layers?.has(e.layer)) w().layer = maps.layers.get(e.layer);
  if (maps.blocks?.has(blockRefName(e))) w().name = maps.blocks.get(e.name);
  if (e.lineType && maps.ltypes?.has(up(e.lineType))) w().lineType = maps.ltypes.get(up(e.lineType));
  const st = maps.styles?.size ? textStyleOf(e) : null;
  if (st && maps.styles.has(up(st))) setTextStyle(w(), maps.styles.get(up(st)));
  if (Array.isArray(e.attribs)) { const a = e.attribs.map((q) => renameRefs(q, maps)); if (a.some((q, i) => q !== e.attribs[i])) w().attribs = a; }
  return x;
}
/** Çizgi tipi tanımının gömülü yazı stili adları */
export const renameLtypeStyles = (d, styles) => (d?.elems?.some((q) => q.style && styles.has(up(q.style))) ? { ...d, elems: d.elems.map((q) => (q.style && styles.has(up(q.style)) ? { ...q, style: styles.get(up(q.style)) } : q)) } : d);
/**
 * Ana çizimdeki başvuruları yeni adlara taşır: model ve açık paftalar değişiklik listesi olarak döner (commit çağıranda),
 * açılmamış pafta listeleri, bloklar, katmanların çizgi tipi ve çizgi tiplerinin yazı stili yerinde güncellenir.
 * @returns {{changes: object[], linked: Map<object, object[]>}}
 */
export function renameHostRefs(doc, maps, { skipBlocks = () => false } = {}) {
  const list = (d) => {
    const out = [];
    for (const id of d.order) { const e = d.items.get(id)?.e; if (!e) continue; const ne = renameRefs(e, maps); if (ne !== e) out.push({ id, before: structuredClone(e), after: structuredClone(ne) }); }
    return out;
  };
  const changes = list(doc), linked = new Map();
  for (const L of doc.layouts || []) {
    if (L._doc) { const ch = list(L._doc); if (ch.length) linked.set(L._doc, ch); continue; }
    const ents = (L.entities || []).map((e) => renameRefs(e, maps));
    if (ents.some((e, i) => e !== L.entities[i])) L.entities = ents;
  }
  for (const [bn, b] of doc.blocks) {
    if (skipBlocks(bn, b)) continue;
    const ents = (b.entities || []).map((e) => renameRefs(e, maps));
    if (ents.some((e, i) => e !== b.entities[i])) doc.blocks.set(bn, { ...b, entities: ents });
  }
  if (maps.ltypes?.size) for (const [n, L] of doc.layers) if (L.lt && maps.ltypes.has(up(L.lt))) doc.layers.set(n, { ...L, lt: up(maps.ltypes.get(up(L.lt))) });
  if (maps.styles?.size) for (const [k, d] of doc.ltypes || []) { const r = renameLtypeStyles(d, maps.styles); if (r !== d) doc.ltypes.set(k, r); }
  return { changes, linked };
}

/**
 * BIND: dış referansı (ve iç içe referanslarını) çizime kalıcı olarak katar. Blok adı aynı kalır, _xref kalkar.
 * type 'bind': bağımlı "AD|X" → "AD$0$X"; 'insert': "X" (çakışma politikasına göre). Yüklü olmayan referans bağlanamaz.
 * @returns {{changes, linked: Map, layerMap: Map, blockMap: Map, newLayers: [eski, yeni][], bound: [ad]}}
 */
export function bindXref(doc, name, { type = 'bind', policy = null } = {}) {
  const r = bindTables(doc, name, { type, policy });
  // ana çizimde bağımlı sembol kullanan nesneler (ör. bağımlı katmana çizilmiş) de yeni adlara taşınır
  const ref = renameHostRefs(doc, r.maps, { skipBlocks: (bn, b) => isXrefBlock(b) || b._xdep });
  return { ...ref, layerMap: r.maps.layers, blockMap: r.maps.blocks, ltypeMap: r.maps.ltypes, newLayers: r.newLayers, bound: r.bound };
}
function bindTables(doc, name, { type, policy }) {
  const b = doc.blocks.get(name);
  if (!isXrefBlock(b)) throw new Error(t('"{name}" dış referansı yok', { name }));
  if (!isBindable(b)) throw new Error(t('"{name}" yüklü değil — bağlamadan önce yeniden yükleyin', { name }));
  const bound = [], newLayers = [];
  const all = { layers: new Map(), blocks: new Map(), ltypes: new Map(), styles: new Map() };
  // önce iç içe referanslar
  for (const n of b._xref.nested || []) {
    const c = doc.blocks.get(n);
    if (!isXrefBlock(c)) continue;
    if (!isBindable(c)) throw new Error(t('İç içe "{name}" yüklü değil — önce yükleyin ya da ayırın', { name: n }));
    const r = bindTables(doc, n, { type, policy });
    bound.push(...r.bound); newLayers.push(...r.newLayers);
    for (const k of Object.keys(all)) r.maps[k].forEach((v, q) => all[k].set(q, v));
  }
  const src = (k) => k.slice(name.length + 1);
  const m = { layers: new Map(), blocks: new Map(), ltypes: new Map(), styles: new Map() };
  const D = dependentsOf(doc, name);
  // stil → çizgi tipi → katman → blok (her biri öncekilere başvurur)
  for (const k of D.styles) {
    const S = doc.textStyles.get(k), tgt = bindTargetName(src(S.name || k), name, { exists: (n) => hasCI(doc.textStyles, n), type, policy });
    m.styles.set(k, tgt.name);
    doc.textStyles.delete(k);
    if (!tgt.reuse) doc.textStyles.set(up(tgt.name), { ...S, name: tgt.name });
  }
  for (const k of D.ltypes) {
    const d = doc.ltypes.get(k), tgt = bindTargetName(src(d.name || k), name, { exists: (n) => hasCI(doc.ltypes, n), type, policy });
    m.ltypes.set(k, tgt.name);
    doc.ltypes.delete(k);
    if (!tgt.reuse) doc.ltypes.set(up(tgt.name), renameLtypeStyles({ ...d, name: tgt.name }, m.styles));
  }
  for (const k of D.layers) {
    const tgt = bindTargetName(src(k), name, { exists: (n) => hasCI(doc.layers, n), type, policy });
    const L = { ...doc.layers.get(k), name: tgt.name };
    delete L._xdep;
    if (m.ltypes.has(up(L.lt))) L.lt = up(m.ltypes.get(up(L.lt)));
    m.layers.set(k, tgt.reuse ? realKey(doc.layers, tgt.name) : tgt.name);
    if (!tgt.reuse) { doc.layers.set(tgt.name, L); newLayers.push([k, tgt.name]); }
  }
  const have = new Set([...doc.blocks.keys()].map(up)), anon = new Map(), reuseB = new Set(), exists = (n) => have.has(up(n));
  const users = D.blocks.length ? blockClosure(doc, [name]) : null; // bu referansı içeren (ve kendi) blokları: yerlerine geçerlerse çizim kendini içerir
  for (const k of D.blocks) {
    let tgt = bindTargetName(src(k), name, { exists, type, policy, anon });
    if (tgt.reuse) { const own = realKey(doc.blocks, tgt.name); if (users.has(own)) tgt = bindTargetName(src(k), name, { exists }); else { tgt.name = own; reuseB.add(k); } }
    m.blocks.set(k, tgt.name); have.add(up(tgt.name));
  }
  for (const k of D.blocks) {
    const db = doc.blocks.get(k);
    doc.blocks.delete(k);
    if (reuseB.has(k)) continue; // KEEP: mevcut tanım kullanılır
    const tgt = m.blocks.get(k);
    doc.blocks.set(tgt, { name: tgt, basePoint: db.basePoint, ...(db.annotative ? { annotative: true } : {}), entities: (db.entities || []).map((e) => ({ ...settleImage(renameRefs(e, m)) })) });
  }
  const x = doc.blocks.get(name);
  doc.blocks.set(name, { name, basePoint: x.basePoint, entities: (x.entities || []).map((e) => ({ ...settleImage(renameRefs(e, m)) })) });
  for (const k of m.layers.keys()) doc.layers.delete(k);
  for (const k of Object.keys(all)) m[k].forEach((v, q) => all[k].set(q, v));
  bound.push(name);
  return { maps: all, newLayers, bound };
}
/** Çizime katılan (bağlanan) içerikteki resim: yolu artık ana çizime göre okunacağından referans dosyasının klasöründen tam yola çevrilir */
export const settleImage = (e) => { if (!e?._idef?.own) return e; const { own, ...d } = e._idef; return { ...e, _idef: { ...d, path: joinPath(own, d.path) } }; };
const realKey = (map, n) => { if (map.has(n)) return n; const u = up(n); for (const k of map.keys()) if (up(k) === u) return k; return n; };

// ---------------------------------------------------------------- DXF okuma / yazma

/**
 * libredwg nesnelerinden dış referans tablosu (parser.worker içinde, dwg_free öncesi çağrılır):
 * BLOCK_HEADER bayrağı 4 (blkisxref) olan kayıtların adı, yolu (xref_pname = BLOCK grup kodu 1) ve bindirme bayrağı (8).
 */
export function xrefTableFromLibredwg(lib, ptr, T) {
  return xrefInfoFromLibredwg(lib, ptr, T).table;
}
/** Ayrıştırıcı çıktısının 'xref' alanı: {table, insbase} — insbase: dosyanın $INSBASE değeri (dış referans taban noktası) */
export function xrefInfoFromLibredwg(lib, ptr, T, db = null) {
  const ib = db?.header?.INSBASE;
  return { table: xrefList(lib, ptr, T), insbase: ib && Number.isFinite(+ib.x) ? { x: +ib.x, y: +ib.y || 0, z: +ib.z || 0 } : null, clips: clipsFromLibredwg(db) };
}
const hx = (h) => String(h ?? '').toUpperCase().replace(/^0+(?=.)/, '');
/** Kırpma süzgeçleri (XCLIP): [{ins: ekleme tutamacı | null, xdict, pts, on, inverse, transform}]; SPATIAL → ACAD_FILTER → uzantı sözlüğü → INSERT */
export function clipsFromLibredwg(db) {
  const list = db?.objects?.SPATIAL_FILTER || [];
  if (!list.length) return [];
  const own = new Map((db.objects.DICTIONARY || []).map((d) => [hx(d.handle), hx(d.ownerHandle)])), out = [];
  for (const f of list) {
    const x = own.get(hx(f.ownerHandle));
    if (x) out.push({ xdict: x, ins: own.get(x) || null, pts: (f.vertices || []).flatMap((v) => [v.x, v.y]), on: !!f.clipBoundaryVisible, inverse: [...(f.invertBlockMatrix || [])], transform: [...(f.matrix || [])] });
  }
  return out;
}
function xrefList(lib, ptr, T) {
  const out = [];
  const n = lib.dwg_get_num_objects(ptr);
  for (let i = 0; i < n; i++) {
    try {
      const obj = lib.dwg_get_object(ptr, i);
      if (!obj || lib.dwg_object_get_fixedtype(obj) !== T.DWG_TYPE_BLOCK_HEADER) continue;
      const tio = lib.dwg_object_to_object_tio(obj);
      if (!tio) continue;
      const g = (k) => { try { return lib.dwg_dynapi_entity_data(tio, k); } catch { return undefined; } };
      const flag = Number(g('flag')) || 0;
      const isX = (flag & 4) || Number(g('blkisxref')) === 1;
      if (!isX) continue;
      let name = '';
      try { name = lib.dwg_entity_block_header_get_block(tio)?.name || ''; } catch { /* yok say */ }
      if (!name) name = g('name') || '';
      if (!name) continue;
      out.push({ name: String(name), path: String(g('xref_pname') || ''), overlay: !!((flag & 8) || Number(g('xrefoverlaid')) === 1) });
    } catch { /* tek kayıt okunamadı */ }
  }
  return out;
}

/**
 * Yüklenen DWG/DXF'teki dış referans bloklarını işaretler (document.load sonrası, yükleme kancası).
 * İçeriği boş olanlar "çözülmedi" durumundadır; arayüz dosyayı bulup yükler.
 * @returns {string[]} işaretlenen dış referans adları
 */
export function markXrefsFromDb(doc, db) {
  const list = new Map();
  for (const x of db?.xref?.table || db?.xrefs || []) list.set(x.name, x);
  for (const b of db?.blocks || []) if ((b.flags & 4) && !list.has(b.name)) list.set(b.name, { name: b.name, path: b.xrefPath || '', overlay: !!(b.flags & 8) });
  const names = [];
  for (const x of list.values()) {
    const b = doc.blocks.get(x.name);
    if (!b) continue;
    const has = (b.entities || []).length > 0;
    doc.blocks.set(x.name, { name: b.name, basePoint: b.basePoint || { x: 0, y: 0, z: 0 }, entities: b.entities || [], _xref: { path: x.path, pathType: pathTypeOf(x.path), file: baseName(x.path), overlay: !!x.overlay, status: has ? XREF_STATUS.LOADED : XREF_STATUS.UNRESOLVED, found: null } });
    names.push(x.name);
  }
  // iç içe ilişkiler: dış referans içeriğindeki başka dış referans eklemeleri
  for (const n of names) {
    const b = doc.blocks.get(n);
    const kids = new Set();
    eachRef(b.entities, (e) => { if (e.type === 'INSERT' && list.has(e.name)) kids.add(e.name); });
    if (kids.size) doc.blocks.set(n, { ...b, _xref: { ...b._xref, nested: [...kids] } });
    for (const k of kids) { const c = doc.blocks.get(k); doc.blocks.set(k, { ...c, _xref: { ...c._xref, parents: [...new Set([...(c._xref.parents || []), n])] } }); }
  }
  return names;
}

/** DXF BLOCK yazımı: dış referans bloğu bayrakları, yolu ve içeriksiz yazım (AutoCAD içeriği dosyadan okur) */
export function xrefBlockWriteInfo(b, name, doc) {
  if (isXrefBlock(b)) return { flags: 4 | (b._xref.overlay ? 8 : 0), path: b._xref.path || b._xref.file || '', noEntities: true };
  if (b?._xdep || (doc && xrefOfDependent(doc, name))) return { flags: 16 | 32, path: '', noEntities: true };
  return null;
}

/** DXF sembol tablosu (LAYER / LTYPE / STYLE): bağımlı kayıtlara 16 (dış referansa bağımlı) + 32 (çözülmüş) bayrakları */
export function markDependentLayers(P, range, doc, type = 'LAYER') {
  let n = 0;
  for (let i = range.s + 1; i < range.e; i++) {
    if (P[i][0] !== 0 || P[i][1] !== type) continue;
    let j = i + 1, nameIdx = -1, flagIdx = -1;
    while (j < range.e && P[j][0] !== 0) { if (P[j][0] === 2 && nameIdx < 0) nameIdx = j; if (P[j][0] === 70 && flagIdx < 0 && nameIdx >= 0) flagIdx = j; j++; }
    if (nameIdx < 0 || flagIdx < 0) continue;
    const nm = String(P[nameIdx][1]).replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, hx) => String.fromCharCode(parseInt(hx, 16)));
    const x = xrefOfDependent(doc, nm);
    if (!x) continue;
    P[flagIdx][1] = String((+P[flagIdx][1] || 0) | (doc.blocks.get(x)._xref.status === XREF_STATUS.UNLOADED ? 16 : 48));
    n++;
  }
  return n;
}
