// Ü3.6 — Geçerli özelliklerin (CELTYPE, CELTSCALE, CELWEIGHT) DXF gidiş-dönüşü. DOM yok. Ayrıntı: docs/features/ozellikler.md
//   okuma  dxfCurrentProps(tampon)   HEADER metninden (LibreDWG başlıkta bu değerleri vermiyor) → src/parsecore.js
//   yazma  celFinalize(w)            registerDxfFinalizer: başlık değerleri + kullanılmayan geçerli çizgi tipinin LTYPE kaydı
import { LW_TABLE } from '../geometry.js';
import { readDxfText } from '../dxfpass.js';
import { ltypeDxfRecord } from '../textltype.js';
import { currentVar, BYLAYER, BYBLOCK } from './common.js';

/** İlk ENDSEC'e kadarki baytlar (başlık bölümü); en çok 4 MB */
function headerBytes(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf), n = Math.min(u8.length, 4 * 1024 * 1024) - 5;
  for (let i = 0; i < n; i++) if (u8[i] === 69 && u8[i + 1] === 78 && u8[i + 2] === 68 && u8[i + 3] === 83 && u8[i + 4] === 69 && u8[i + 5] === 67) return u8.subarray(0, i);
  return u8.subarray(0, 0);
}

/** DXF tamponu → {CELTYPE?, CELTSCALE?, CELWEIGHT?} (doc.header alanları; geçersiz değer atlanır) */
export function dxfCurrentProps(buf) {
  const text = readDxfText(headerBytes(buf)) || '', out = {};
  const get = (name, code) => new RegExp(`\\$${name}[ \\t]*\\r?\\n[ \\t]*${code}[ \\t]*\\r?\\n([^\\r\\n]*)`).exec(text)?.[1].trim();
  const lt = get('CELTYPE', 6), s = Number(get('CELTSCALE', 40)), w = get('CELWEIGHT', 370);
  if (lt) out.CELTYPE = lt.replace(/\\U\+([0-9A-Fa-f]{4})/g, (m, x) => String.fromCharCode(parseInt(x, 16))).toUpperCase();
  if (Number.isFinite(s) && s > 0) out.CELTSCALE = s;
  const ts = get('TEXTSTYLE', 7);
  if (ts) out.TEXTSTYLE = ts.replace(/\\U\+([0-9A-Fa-f]{4})/g, (m, x) => String.fromCharCode(parseInt(x, 16))); // r5: geçerli yazı stili
  if (w && [-1, -2, -3, ...LW_TABLE].includes(Number(w))) out.CELWEIGHT = Number(w);
  return out;
}

/** registerDxfFinalizer: varsayılandan farklı geçerli özellikler başlığa yazılır */
export function celFinalize(w) {
  const { doc, P } = w;
  const put = (name, code, v) => { const i = P.findIndex((p) => p[0] === 9 && p[1] === name); if (i >= 0 && P[i + 1]?.[0] === code) P[i + 1][1] = v; };
  const s = +currentVar(doc, 'CELTSCALE'), lw = +currentVar(doc, 'CELWEIGHT'), lt = String(currentVar(doc, 'CELTYPE')).toUpperCase();
  if (s > 0 && s !== 1) put('$CELTSCALE', 40, String(s));
  if (lw !== -1) put('$CELWEIGHT', 370, String(lw));
  if (lt === BYLAYER) return;
  if (lt === BYBLOCK) { put('$CELTYPE', 6, 'ByBlock'); return; }
  if (lt === 'CONTINUOUS') { put('$CELTYPE', 6, 'Continuous'); return; }
  // başlık yalnız LTYPE tablosundaki bir ada başvurabilir; yazıcı tabloya yalnız çizimde kullanılan tipleri koyar
  const T = w.tableRange('LTYPE');
  let rec = null;
  for (let i = T.s + 1; i < T.e && !rec; i++) if (P[i][0] === 2 && P[i][1].toUpperCase() === w.enc(lt).toUpperCase()) rec = P[i][1];
  if (!rec) {
    const def = doc.ltypes?.get(lt);
    if (!def || def.elems?.some((e) => (e.flag | 0) & 6)) return; // gömülü yazı/şekil STYLE kaydı ister: kullanılmıyorsa ByLayer kalır
    w.addRecords('LTYPE', [ltypeDxfRecord(lt, def, { H: w.H, owner: T.h, num: w.num, enc: w.enc })]);
    rec = w.enc(lt);
  }
  put('$CELTYPE', 6, rec);
}
