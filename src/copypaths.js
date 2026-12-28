// Başka klasöre yazılan KOPYADA (DWG R2000 dönüşümü, DXF dışa aktarımı) göreli dosya yolları (saf mantık, DOM yok).
// Kopyanın içeriği hedef klasör bilinmeden üretilir ve açık çizim yerinde kalır: çizimin kendi yolları değiştirilmez, yalnız yazılan
// metindeki yollar yeni klasöre göre düzeltilir. Çizimin kendisi taşınırken: src/ext/xref.js relocate, src/ext/images.js relinkPaths.
import { xrefBlocks, isNestedOnly, joinPath, dirName, isAbsPath, makeStoredPath, XREF_STATUS } from './xref.js';
import { imageList } from './raster/store.js';
import { pathKind } from './raster/paths.js';
import { decodeDxfText } from './dwg/selfcheck.js';
import { frameData, framePairs } from './raster/pdfdwg.js';

const same = (a, b) => String(a).replace(/^\.[\\/]/, '').replace(/\//g, '\\') === String(b).replace(/^\.[\\/]/, '').replace(/\//g, '\\');
const enc = (s) => String(s).replace(/[^\x20-\x7e]/g, (c) => '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));

/**
 * Kopyada değişecek yollar.
 * @param {object} doc çizim · target: kopyanın tam yolu · from: çizimin kendi dosyası
 * @returns {{xrefs: Map<string,string>, files: Map<string,string>, size: number}} xrefs: BÜYÜK harf blok adı → yeni yol; files: resim / PDF eski → yeni yol
 */
export function copyPaths(doc, target, from = null) {
  const xrefs = new Map(), files = new Map();
  if (isAbsPath(target)) {
    for (const [name, b] of xrefBlocks(doc)) {
      const x = b._xref;
      if (x.pathType !== 'relative' || isNestedOnly(doc, name)) continue;
      const at = x.found || (x.status === XREF_STATUS.UNLOADED && isAbsPath(from) ? joinPath(dirName(from), x.path) : null);
      const np = at ? makeStoredPath(at, target, 'relative') : '';
      if (np && !same(np, x.path)) xrefs.set(name.toUpperCase(), np);
    }
    for (const r of imageList(doc)) {
      if (r.own || !r.found || r.st !== 'ok' || pathKind(r.path) !== 'rel') continue;
      const np = makeStoredPath(r.found, target, 'relative');
      if (np && !same(np, r.path)) files.set(r.path, np);
    }
  }
  return { xrefs, files, size: xrefs.size + files.size };
}

/** DXF metninde yolları değiştirir: dış referans BLOCK'u, IMAGEDEF / PDFDEFINITION, DWG yolundaki PDF çerçevesi */
export function rewriteDxfPaths(text, { xrefs, files }) {
  if (!xrefs.size && !files.size) return text;
  const L = text.split(/\r\n|\n/), eol = text.includes('\r\n') ? '\r\n' : '\n', out = [];
  const one = (a, b) => { // [a, b): bir kayıt (satır dizini, "0" satırından)
    const type = L[a + 1]?.trim(), val = (c) => { for (let i = a + 2; i + 1 < b; i += 2) if (Number(L[i]) === c) return i + 1; return -1; };
    if (type === 'BLOCK' && xrefs.size) {
      const f = val(70), n = val(2), p = val(1);
      if (f > 0 && Number(L[f]) & 4 && n > 0 && p > 0) { const np = xrefs.get(decodeDxfText(L[n]).toUpperCase()); if (np) L[p] = enc(np); }
    } else if ((type === 'IMAGEDEF' || type === 'PDFDEFINITION') && files.size) {
      const p = val(1), np = p > 0 && files.get(decodeDxfText(L[p])); if (np) L[p] = enc(np);
    } else if (type === 'LWPOLYLINE' && files.size) {
      let x = -1; for (let i = a + 2; i + 1 < b && x < 0; i += 2) if (Number(L[i]) === 1001) x = i;
      const xd = []; if (x > 0) for (let i = x; i + 1 < b; i += 2) xd.push([Number(L[i]), L[i + 1]]);
      const d = x > 0 ? frameData(xd) : null, np = d && files.get(d.d?.path);
      if (np) { d.d.path = np; const q = framePairs(xd, d); out.push(...L.slice(a, x)); for (const [c, v] of q) out.push(String(c).padStart(3, ' '), v); return; }
    }
    for (let i = a; i < b; i++) out.push(L[i]);
  };
  let a = 0;
  const end = L.length - (L.length % 2); // sondaki boş satır
  for (let i = 0; i < end; i += 2) if (i > a && L[i].trim() === '0') { one(a, i); a = i; }
  one(a, end);
  for (let i = end; i < L.length; i++) out.push(L[i]);
  return out.join(eol);
}
