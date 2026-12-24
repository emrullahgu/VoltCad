// Dosya uyumu: tam yeniden yazımda (DWG kaynağı, R12, kaynak yaması yapılamayan DXF) başlık değişkenleri şablona dönüyordu.
//  - pickHeader(h)            okuyucunun başlığından korunacak değişkenler (belgede doc._srcHdr; .vcad'de docExt.srcHdr)
//  - keepHeader(doc, P, set)  bu değerleri şablon başlığına işler (VoltCAD'in yönettiği değişkenler sonradan üstüne yazar)
//  - syncDimHeader(w)         $DIM…: geçerli ölçü stilinin kaydı + geçersiz kılmalar. Başlık stilden farklıysa AutoCAD farkı "stil
//                             geçersiz kılması" sayar ve yeni ölçüleri yanlış boyda çizerdi.
import { DXF_CODES, dsState } from '../dimstyle.js';

const NUMS = ['ANGBASE', 'ANGDIR', 'ATTMODE', 'AUNITS', 'AUPREC', 'CMLJUST', 'CMLSCALE', 'DISPSILH', 'ELEVATION', 'FILLMODE', 'LIMCHECK', 'LUNITS', 'LUPREC',
  'LWDISPLAY', 'MAXACTVP', 'MEASUREMENT', 'ORTHOMODE', 'PELEVATION', 'PLIMCHECK', 'PLINEGEN', 'PROXYGRAPHICS', 'PSVPSCALE', 'QTEXTMODE', 'REGENMODE', 'SHADEDGE',
  'SHADEDIF', 'SKETCHINC', 'SKPOLY', 'SURFTAB1', 'SURFTAB2', 'SURFTYPE', 'SURFU', 'SURFV', 'TDCREATE', 'TDUCREATE', 'TDINDWG', 'TDUSRTIMER', 'TEXTSIZE', 'THICKNESS',
  'TRACEWID', 'UNITMODE', 'USRTIMER', 'VISRETAIN'];
const PTS = ['INSBASE', 'LIMMIN', 'LIMMAX', 'PINSBASE', 'PLIMMIN', 'PLIMMAX'];
const NAMES = ['CLAYER', 'TEXTSTYLE', 'HYPERLINKBASE', 'PROJECTNAME'];
const ok = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e19;

export function pickHeader(h) {
  const o = {};
  for (const k of NUMS) if (ok(h?.[k])) o[k] = h[k];
  for (const k of PTS) { const p = h?.[k]; if (p && ok(p.x) && ok(p.y)) o[k] = { x: p.x, y: p.y, ...(ok(p.z) && { z: p.z }) }; }
  for (const k of NAMES) if (typeof h?.[k] === 'string' && h[k] && h[k].length < 256) o[k] = h[k];
  if (!(o.TEXTSIZE > 0)) delete o.TEXTSIZE;
  if (!(o.TDCREATE > 0)) { delete o.TDCREATE; delete o.TDUCREATE; }
  for (const s of ['', 'P']) { const a = o[s + 'LIMMIN'], b = o[s + 'LIMMAX']; if (!a || !b || !(b.x > a.x && b.y > a.y)) { delete o[s + 'LIMMIN']; delete o[s + 'LIMMAX']; } }
  return Object.keys(o).length ? o : null;
}

const has = (map, n) => { const k = String(n).toUpperCase(); for (const x of map?.keys?.() || []) if (String(x).toUpperCase() === k) return true; return false; };
/** P: şablon çiftleri; o: {num, enc} */
export function keepHeader(doc, P, { num, enc }) {
  const h = { ...(doc?._srcHdr || {}) };
  if (!Object.keys(h).length && !doc?.header?.LIMMAX) return;
  for (const k of ['LIMMIN', 'LIMMAX']) if (doc.header?.[k] && ok(doc.header[k].x) && ok(doc.header[k].y)) h[k] = doc.header[k]; // LIMITS açılıştan sonra değişmiş olabilir
  if (h.CLAYER && !has(doc.layers, h.CLAYER)) delete h.CLAYER;
  if (h.TEXTSTYLE && !has(doc.textStyles, h.TEXTSTYLE)) delete h.TEXTSTYLE;
  for (let i = 0; i < P.length && !(P[i][0] === 0 && P[i][1] === 'ENDSEC'); i++) {
    if (P[i][0] !== 9) continue;
    const v = h[P[i][1].slice(1)];
    if (v === undefined) continue;
    for (let j = i + 1; j < P.length && P[j][0] !== 9 && P[j][0] !== 0; j++) {
      const c = P[j][0];
      if (typeof v === 'object') { const q = c === 10 ? v.x : c === 20 ? v.y : c === 30 ? v.z : undefined; if (ok(q)) P[j][1] = num(q); } else if (typeof v === 'string') P[j][1] = enc(v);
      else P[j][1] = c >= 60 && c < 100 || c >= 270 && c < 300 || c >= 370 && c < 390 ? String(Math.trunc(v)) : num(v);
    }
  }
}

// DIMSTYLE grup kodu → başlık değişkeni ve kodun kayıtta bulunmadığı durumdaki DXF varsayılanı
const DIMS = [[3, 'POST', ''], [4, 'APOST', ''], [40, 'SCALE', 1], [41, 'ASZ', 0.18], [42, 'EXO', 0.0625], [43, 'DLI', 0.38], [44, 'EXE', 0.18], [45, 'RND', 0], [46, 'DLE', 0],
  [47, 'TP', 0], [48, 'TM', 0], [71, 'TOL', 0], [72, 'LIM', 0], [73, 'TIH', 1], [74, 'TOH', 1], [75, 'SE1', 0], [76, 'SE2', 0], [77, 'TAD', 0], [78, 'ZIN', 0], [79, 'AZIN', 0],
  [140, 'TXT', 0.18], [141, 'CEN', 0.09], [142, 'TSZ', 0], [143, 'ALTF', 25.4], [144, 'LFAC', 1], [145, 'TVP', 0], [146, 'TFAC', 1], [147, 'GAP', 0.09], [148, 'ALTRND', 0],
  [170, 'ALT', 0], [171, 'ALTD', 2], [172, 'TOFL', 0], [173, 'SAH', 0], [174, 'TIX', 0], [175, 'SOXD', 0], [176, 'CLRD', 0], [177, 'CLRE', 0], [178, 'CLRT', 0], [179, 'ADEC', 0],
  [271, 'DEC', 4], [272, 'TDEC', 4], [273, 'ALTU', 2], [274, 'ALTTD', 4], [275, 'AUNIT', 0], [276, 'FRAC', 0], [277, 'LUNIT', 2], [278, 'DSEP', 46], [279, 'TMOVE', 0],
  [280, 'JUST', 0], [281, 'SD1', 0], [282, 'SD2', 0], [283, 'TOLJ', 1], [284, 'TZIN', 0], [285, 'ALTZ', 0], [286, 'ALTTZ', 0], [288, 'UPT', 0], [289, 'ATFIT', 3],
  [340, 'TXSTY', 'Standard'], [341, 'LDRBLK', ''], [342, 'BLK', ''], [343, 'BLK1', ''], [344, 'BLK2', ''], [371, 'LWD', -2], [372, 'LWE', -2]];
export const DIM_HEADER = DIMS.map((d) => '$DIM' + d[1]);

/** w: yazıcının eklenti arayüzü (P, doc, num, enc, tableRange). Sonlandırıcılardan sonra çağrılır. */
export function syncDimHeader(w) {
  const { doc, P } = w;
  if (!doc?._dimStyles) return;
  const s = dsState(doc), want = new Set([s.cur, w.enc(s.cur)].map((x) => String(x).toUpperCase()));
  const rec = (type, test) => {
    const { s: a, e: b } = w.tableRange(type);
    for (let i = a + 1; a >= 0 && i < b; i++) {
      if (P[i][0] !== 0 || P[i][1] !== type) continue;
      let j = i + 1; while (j < P.length && P[j][0] !== 0) j++;
      const r = P.slice(i + 1, j);
      if (test(r)) return r;
      i = j - 1;
    }
    return null;
  };
  const at = (r, c) => r?.find((p) => p[0] === c)?.[1];
  const r0 = rec('DIMSTYLE', (r) => want.has(String(at(r, 2)).toUpperCase()));
  if (!r0) return;
  const cut = r0.findIndex((p) => p[0] === 1001), r = cut < 0 ? r0 : r0.slice(0, cut), val = new Map();
  const byHandle = (type, h) => { const k = String(h ?? '').trim().toUpperCase(); return !k || /^0+$/.test(k) ? null : at(rec(type, (x) => String(at(x, 5)).toUpperCase() === k), 2); };
  for (const [c, n, def] of DIMS) {
    const v = at(r, c);
    val.set('$DIM' + n, c < 340 || c > 344 ? v ?? (typeof def === 'number' && (c < 60 || c >= 140 && c < 150) ? w.num(def) : String(def)) : v == null ? def : byHandle(c === 340 ? 'STYLE' : 'BLOCK_RECORD', v) ?? def);
  }
  for (const [k, v] of Object.entries(s.ovr || {})) { // yöneticide "geçersiz kıl" ile verilenler (0: otomatik)
    if (!DXF_CODES[k] || (['DIMTXT', 'DIMASZ', 'DIMEXO', 'DIMEXE', 'DIMGAP'].includes(k) ? !(v > 0) : k === 'DIMDEC' && v < 0)) continue;
    val.set('$' + k, k === 'DIMPOST' ? w.enc(String(v || '')) : k === 'DIMDSEP' ? String(String(v || ',').charCodeAt(0)) : k === 'DIMDEC' || k === 'DIMADEC' ? String(Math.round(v)) : w.num(v));
  }
  for (let i = 0; i + 1 < P.length && !(P[i][0] === 0 && P[i][1] === 'ENDSEC'); i++) if (P[i][0] === 9 && val.has(P[i][1]) && P[i + 1][0] !== 9) P[i + 1] = [P[i + 1][0], val.get(P[i][1])];
}
