// Tablo — DXF okuma / yazma (saf mantık). Belge: docs/features/tablo.md, docs/features/dxfcompat.md §(c)
//
// Okuma: ACAD_TABLE kaydı (dxfpass.js scanDxfPass → pass.tbl) → aynı tutamaçlı INSERT (*T grafik bloğu) + e._tbl modeli.
//   TABLESTYLE nesneleri → doc.tableStyles. e._tsrc: kaynak kayıt (taşınan ama içeriği değişmeyen tablo yine ACAD_TABLE yazılır).
// Yazma: değişmeyen kaynak tablo kaynak yamasında aynen kalır (src/dxf/patchwriter.js); yalnız yeri / dönüklüğü / katmanı değişen
//   tablo kendi kaydıyla yazılır; içeriği düzenlenen ya da yeni tablo INSERT + anonim blok olur, modeli VOLTCAD XDATA'sında kalır
//   (sıkıştırılmış, ≤ 255 baytlık parçalar) ve VoltCAD'de yeniden tablo olarak açılır. Kayıp raporu bunu "dönüştürülen" sayar.
import { deflateSync, strToU8, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { inflateLimited, INFLATE_LIMITS } from '../inflatesafe.js';
import { sanitizeTable, normalizeTableStyle, styleTable, tableStyleOf, isTable, covered } from './model.js';
import { cellRect, blockBox } from './geom.js';
import { attribsFor } from '../palettes.js';
import { hx, dec, up } from './scan.js';
import { contentHash } from '../dxfident.js';
import { voltcadXdata, tableToInsert } from '../dxfcompat.js';

const num = (v) => Number(v) || 0;
const int = (v) => parseInt(v, 10) || 0;

// ---------------------------------------------------------------- TABLESTYLE

/** AcDbTableStyle çiftleri → stil (R2004 düzeni: Veri, Başlık, Sütun başlığı grupları) */
export function tableStyleFromPairs(name, rec) {
  const i0 = rec.findIndex((p) => p[0] === 100 && String(p[1]).trim() === 'AcDbTableStyle');
  if (i0 < 0) return null;
  const S = { name, title: { b: {} }, header: { b: {} }, data: { b: {} } }, order = ['data', 'title', 'header'], B = ['top', 'inH', 'bottom', 'left', 'inV', 'right'];
  let g = -1;
  for (let i = i0 + 1; i < rec.length; i++) {
    const [c, v] = rec[i];
    if (c === 100 || c >= 1000) break;
    if (c === 7) { if (++g > 2) break; S[order[g]].st = dec(v); continue; }
    if (g < 0) {
      if (c === 3) S.desc = dec(v); else if (c === 70) S.up = int(v) === 1 ? 1 : 0; else if (c === 40) S.hm = num(v); else if (c === 41) S.vm = num(v);
      else if (c === 280 && S.nt == null) S.nt = int(v); else if (c === 281) S.nh = int(v);
      continue;
    }
    const k = S[order[g]], bd = (j) => (k.b[B[j]] ||= {});
    if (c === 140) k.h = num(v); else if (c === 170) k.al = int(v); else if (c === 62) k.c = int(v); else if (c === 63) k._bg = int(v); else if (c === 283) k._fill = int(v);
    else if (c >= 274 && c <= 279) bd(c - 274).w = int(v); else if (c >= 284 && c <= 289) bd(c - 284).v = int(v) ? 1 : 0; else if (c >= 64 && c <= 69) bd(c - 64).c = int(v);
  }
  if (g < 0) return null;
  for (const n of order) { const k = S[n]; k.bg = k._fill ? (k._bg === 257 ? 0 : k._bg) || 0 : 0; delete k._bg; delete k._fill; }
  return normalizeTableStyle(S, name);
}

// ---------------------------------------------------------------- ACAD_TABLE → model

/** 63 / 64 / 65… renk değeri: 257 "yok" */
const col = (v) => { const n = int(v); return n >= 0 && n <= 256 ? n : null; };
const SIDE = { 69: ['t', 'c'], 65: ['r', 'c'], 66: ['b', 'c'], 68: ['l', 'c'], 279: ['t', 'w'], 275: ['r', 'w'], 276: ['b', 'w'], 278: ['l', 'w'], 289: ['t', 'v'], 285: ['r', 'v'], 286: ['b', 'v'], 288: ['l', 'v'] };

/**
 * ACAD_TABLE kaydı → {T, name, br, styleH, ip, dir} ya da null. ctx: {styleName(tutamaç), blockName(tutamaç), attList(blok adı, [[ATTDEF tutamacı, değer] …]), drawn(tablo, model, r, c), formula(alan tutamacı)}
 * drawn: tutamacı tanınmayan bloğun, tablonun çizimindeki adı; o da yoksa sonuçta lost = 1 olur (içerik modele sığmadı)
 * Metin: 1 / 2 grupları; R2007+ kaydında yoksa CELL_VALUE bölümündeki değer.
 */
export function parseAcadTable(rec, ctx = {}) {
  const at = (n) => rec.findIndex((p) => p[0] === 100 && String(p[1]).trim() === n);
  const ir = at('AcDbBlockReference'), it = at('AcDbTable');
  if (it < 0) return null;
  const o = { name: null, br: null, styleH: null, ip: { x: 0, y: 0, z: 0 }, dir: { x: 1, y: 0 }, z: 1 };
  if (ir >= 0) for (let i = ir + 1; i < rec.length && rec[i][0] !== 100; i++) {
    const [c, v] = rec[i];
    if (c === 2) o.name = dec(v); else if (c === 10) o.ip.x = num(v); else if (c === 20) o.ip.y = num(v); else if (c === 30) o.ip.z = num(v); else if (c === 230) o.z = num(v);
  }
  let i = it + 1, nr = 0, nc = 0;
  const T = { v: 1, style: 'Standard', rows: [], cols: [], cells: [] };
  for (; i < rec.length && rec[i][0] !== 171 && rec[i][0] !== 100; i++) {
    const [c, v] = rec[i];
    if (c === 342) o.styleH = hx(v); else if (c === 343) o.br = hx(v); else if (c === 11) o.dir.x = num(v); else if (c === 21) o.dir.y = num(v);
    else if (c === 91 && !nr) nr = int(v); else if (c === 92 && !nc) nc = int(v); else if (c === 141) T.rows.push(num(v)); else if (c === 142) T.cols.push(num(v));
    else if (c === 70) { if (int(v) === 1) T.up = 1; } else if (c === 40) T.hm = num(v); else if (c === 41) T.vm = num(v);
    else if (c === 280 && o.styleH != null) { if (int(v)) T.nt = 1; } else if (c === 281) { if (int(v)) T.nh = 1; }
  }
  if (!nr || !nc || T.rows.length !== nr || T.cols.length !== nc) return null;
  const st = ctx.styleName?.(o.styleH);
  if (st) T.style = st;
  const cells = [];
  while (i < rec.length && rec[i][0] === 171) {
    const s = i++; let nest = false;
    while (i < rec.length && rec[i][0] !== 100 && (nest || rec[i][0] !== 171)) { if (rec[i][0] === 301 && /^CELL_VALUE/.test(String(rec[i][1]).trim())) nest = true; else if (rec[i][0] === 304 && /^ACVALUE_END/.test(String(rec[i][1]).trim())) nest = false; i++; }
    cells.push(parseCell(rec, s, i, ctx));
  }
  if (cells.length !== nr * nc) return null;
  for (let r = 0; r < nr; r++) T.cells.push(cells.slice(r * nc, (r + 1) * nc));
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
    const b = T.cells[r][c].blk;
    if (!b) continue;
    const nul = b.nul; // bloksuz blok hücresi: çizimde de yoksa boştur (öznitelik kaydı ya da _tlost işareti varsa tutamaç sonradan kaybolmuştur)
    delete b.nul;
    b.name ||= ctx.drawn?.(o, T, r, c) || '';
    if (!b.name) { delete T.cells[r][c].blk; if (!nul && !covered(T, r, c)) o.lost = 1; } else if (b.att) b.att = ctx.attList?.(b.name, b.att) || b.att.map(([, s]) => ['', s]);
  }
  o.T = sanitizeTable(T);
  return o.T ? o : null;
}
function parseCell(rec, s, e, ctx) {
  const x = {}, b = {};
  const att = [];
  let text = '', inner = '', shown = '', nest = false, type = 1, w = 1, h = 1, fill = null, bg = null, nul = false;
  for (let i = s; i < e; i++) {
    const [c, v] = rec[i];
    if (nest) { if (c === 304) nest = false; else if (c === 1 || c === 2) inner += v; else if (c === 302 || c === 303) shown += v; continue; }
    if (c === 301) { nest = true; continue; }
    if (c === 171) type = int(v); else if (c === 175) w = int(v); else if (c === 176) h = int(v); else if (c === 1 || c === 2 || c === 3) text += v;
    else if (c === 145) { const d = ((Math.round((num(v) * 180) / Math.PI) % 360) + 360) % 360; if (d) x.rot = d; } else if (c === 344) x.fd = hx(v);
    else if (c === 7) x.st = dec(v); else if (c === 140) x.h = num(v); else if (c === 170) x.al = int(v);
    else if (c === 64) { const k = col(v); if (k != null) x.c = k; } else if (c === 63) bg = col(v); else if (c === 283) fill = int(v);
    else if (c === 340) { x.blk = { name: ctx.blockName?.(hx(v)) || '', k: 1, auto: 0 }; nul = !hx(v); } else if (c === 144 && x.blk) x.blk.k = num(v);
    else if (c === 331) att.push([hx(v), '']); else if (c === 300 && att.length) att.at(-1)[1] += dec(v); // bloğun öznitelikleri: ATTDEF tutamacı + değer
    else if (SIDE[c]) { const [k, p] = SIDE[c]; (b[k] ||= {})[p] = p === 'v' ? (int(v) ? 1 : 0) : int(v); }
  }
  for (const k of Object.values(b)) k.v ??= 1;
  if (fill === 0) x.bg = 0; else if (bg != null) x.bg = bg;
  if (Object.keys(b).length) x.b = b;
  if (w > 1 || h > 1) x.ms = [Math.max(1, h), Math.max(1, w)];
  if (type === 2) { if (x.blk && att.length) x.blk.att = att; if (nul && !att.length && !ctx.lost) x.blk.nul = 1; } else {
    delete x.blk;
    x.t = dec(text || inner || shown);
    const f = x.fd && ctx.formula?.(x.fd);
    if (f) { x.f = f; const p = ctx.prec?.(x.fd); if (p != null) x.dec = p; const n = ctx.numFmt?.(x.fd); if (n) x.nf = { ...n }; }
  }
  if (!x.fd) delete x.fd;
  return x;
}

// ---------------------------------------------------------------- yükleme

const KEEP = ['uid', 'handle', 'layer', 'color', 'colorIndex', 'colorName', 'lineType', 'lineweight', 'lineTypeScale', 'isVisible', 'transparency', 'transparencyType', 'ownerBlockRecordSoftId', '_pass'];
/** Yükleme kancası: tablo stilleri ve ACAD_TABLE nesneleri. @returns {{tables, styles, failed}} */
export function loadTables(db, doc) {
  const rep = { tables: 0, styles: 0, failed: 0 }, P = db?.pass;
  delete doc.tableStyles; delete doc._tblSrc;
  const names = new Map();
  if (P?.tblObj?.styles?.length) {
    const tbl = {};
    for (const s of P.tblObj.styles) { const S = tableStyleFromPairs(s.name, s.rec); if (S) { tbl[S.name] = S; names.set(s.h, S.name); rep.styles++; } }
    if (rep.styles) doc._tblSrc = structuredClone(tbl); // kaynaktaki halleri: değişen stil DXF'te TABLESTYLE'a yazılmaz
    if (rep.styles) doc.tableStyles = { cur: Object.keys(tbl).find((k) => up(k) === 'STANDARD') || Object.keys(tbl)[0], tbl };
  }
  if (!P?.tbl) return rep;
  const syms = P.nat?.syms || {}, byBr = new Map();
  for (const b of doc.blocks.values()) if (b.handle) byBr.set(hx(b.handle), b.name);
  const blockName = (h) => (syms[h]?.[0] === 'BLOCK_RECORD' ? syms[h][1] : byBr.get(h)) || null;
  let refs = null; // çözülemeyen tablo: blok + INSERT (dxfcompat.js); başka nesnenin kullandığı blok silinmez
  const plain = (e) => { refs ||= new Set([...(db.entities || []), ...(db.blocks || []).flatMap((b) => b.entities || [])].filter((x) => x?.name && x !== e && hx(x.handle) !== hx(e.handle)).map((x) => x.name)); return tableToInsert(doc, e, refs); };
  /** ATTDEF tutamacı + değer → etiket + değer, blok tanımındaki sırayla (aynı etiketliler sırayla eşlenir: yazılmamış olanı varsayılanıyla araya girer). Tutamaç tanınmazsa bloğun i. (sabit olmayan) tanımı */
  const attList = (name, att) => {
    const b = doc.blocks.get(name), D = (b?.entities || []).filter((x) => x.type === 'ATTDEF' && !(x.flags & 2)), val = new Map(), rest = [];
    const at = att.map(([h]) => D.findIndex((x) => x.handle && hx(x.handle) === h)), fixed = (h) => (b?.entities || []).some((x) => x.type === 'ATTDEF' && x.flags & 2 && x.handle && hx(x.handle) === h);
    att.forEach(([h, s], i) => { if (at[i] < 0 && fixed(h)) return; const n = at[i] >= 0 ? at[i] : at.includes(i) ? -1 : i; if (D[n] && !val.has(n)) val.set(n, s); else rest.push(['', s]); }); // sabit özniteliğin değeri bloktadır
    const def = attribsFor(b, { insertionPoint: { x: 0, y: 0 } });
    return [...D.flatMap((d, i) => (val.has(i) ? [[d.tag || '', val.get(i)]] : D.some((x, k) => k > i && val.has(k) && up(x.tag) === up(d.tag)) ? [[d.tag || '', def[i].text]] : [])), ...rest];
  };
  /** Hücrenin içinde çizilmiş tek blok eklemesinin adı */
  const drawn = (o, T, r, c) => {
    const g = [o.name, blockName(o.br)].map((n) => doc.blocks.get(n)).find((b) => b?.entities?.length), q = cellRect(T, r, c), bp = g?.basePoint || { x: 0, y: 0 };
    const L = (g?.entities || []).filter((e) => { const x = e.type === 'INSERT' && doc.blocks.has(e.name) && (blockBox(doc, [e]) || blockBox(doc, e.attribs)); if (!x) return false; const X = (x[0] + x[2]) / 2 - bp.x, Y = (x[1] + x[3]) / 2 - bp.y; return X > q.x1 && X < q.x2 && Y > q.y1 && Y < q.y2; });
    return L.length === 1 ? L[0].name : null;
  };
  const cellBlock = (h) => { const n = blockName(h); return doc.blocks.has(n) ? n : null; };
  const ctx = { attList, drawn, styleName: (h) => names.get(h), blockName: cellBlock, formula: (h) => P.tblObj?.fx?.[h], prec: (h) => P.tblObj?.pr?.[h], numFmt: (h) => P.tblObj?.nf?.[h] };
  const conv = (e) => {
    const rec = e?.type === 'ACAD_TABLE' && P.tbl[hx(e.handle)];
    if (!rec) return null;
    const o = parseAcadTable(rec, { ...ctx, lost: e._tlost }), name = o && [o.name, blockName(o.br)].find((n) => n && doc.blocks.get(n)?.entities?.length);
    if (!o || !name || o.z < 0) { rep.failed++; return plain(e); }
    const ins = { type: 'INSERT' };
    for (const k of KEEP) if (e[k] !== undefined) ins[k] = e[k];
    if (ins._pass?.xdict || ins._pass?.objs) { ins._pass = { ...ins._pass }; delete ins._pass.xdict; delete ins._pass.objs; if (!Object.keys(ins._pass).length) delete ins._pass; } // sözlükteki eski içerik (ACAD_XREC_ROUNDTRIP) bloğa taşınmaz; yama yolu kaynaktan yazar
    Object.assign(ins, { name, insertionPoint: o.ip, xScale: 1, yScale: 1, zScale: 1, rotation: Math.atan2(o.dir.y, o.dir.x), columnCount: 1, rowCount: 1, columnSpacing: 0, rowSpacing: 0, _table: true });
    // bloğu bulunamayan hücre: model kurulmaz, tablo çizimi ve kaynak kaydıyla kalır (düzenleme hücreyi silerdi)
    Object.assign(ins, o.lost ? { _tlost: true } : { _tbl: o.T });
    ins._tsrc = { rec, h: hx(e.handle), key: o.lost ? blockSig(doc.blocks.get(name)) : contentHash({ t: o.T }), name, nid: doc._nat?.id ?? null };
    if (o.lost) { rep.failed++; return ins; }
    rep.tables++;
    return ins;
  };
  for (const it of doc.items.values()) { const e = conv(it.e); if (e) { it.e = e; doc._build(it); } }
  for (const L of doc.layouts || []) (L.entities || []).forEach((x, i) => { const e = conv(x); if (e) L.entities[i] = e; });
  return rep;
}

// ---------------------------------------------------------------- yazma

/** Tablo kaynak kaydıyla (ACAD_TABLE) yazılabilir mi: kaynak yaması sürüyor, içerik ve blok kaynaktaki gibi, ölçeksiz ve aynasız */
export function keepsNative(e, doc, patch) {
  const s = e?._tsrc;
  // kopya kaynak kaydını kullanmaz: iki ACAD_TABLE aynı *T bloğunu paylaşmasın
  return !!(patch && s && Array.isArray(s.rec) && s.h && hx(e.handle) === s.h && s.nid === (doc?._nat?.id ?? null) && e.name === s.name && (e._tlost ? blockSig(doc.blocks.get(e.name)) : isTable(e) && contentHash({ t: e._tbl })) === s.key
    && Math.abs((e.xScale ?? 1) - 1) < 1e-9 && Math.abs((e.yScale ?? 1) - 1) < 1e-9 && !(e.extrusionDirection?.z < 0) && !((e.columnCount || 1) > 1 || (e.rowCount || 1) > 1));
}
const COMMON = new Set([5, 6, 8, 48, 60, 62, 67, 100, 330, 370, 420, 440, 92, 160, 310]);
/** registerDxfWriter: yeri / özellikleri değişen kaynak tablo kendi kaydıyla */
export function writeTable(e, owner, w) {
  if (e?.type !== 'INSERT' || !e._tsrc || w.inBlockDef || !keepsNative(e, w.doc, w.srcPtr)) return false;
  const rec = e._tsrc.rec, ai = rec.findIndex((p) => p[0] === 100 && String(p[1]).trim() === 'AcDbEntity');
  let k = ai + 1; while (k < rec.length && rec[k][0] !== 100) k++;
  if (ai < 0 || k >= rec.length) return false;
  const a = w.out.a, start = a.length, put = (c, v) => {
    if ((c >= 320 && c <= 369) || (c >= 390 && c <= 399)) { const h = hx(v), n = h ? w.H() : '0'; if (h) w.srcPtr.set(hx(n), h); a.push([c, n]); return; }
    a.push([c, w.enc(String(v))]);
  };
  w.common('ACAD_TABLE', e, owner, null);
  for (let i = ai + 1; i < k; i++) if (!COMMON.has(rec[i][0]) && rec[i][0] !== 102) put(...rec[i]);
  const p = e.insertionPoint, r = e.rotation || 0, P = { 10: p.x, 20: p.y, 30: p.z || 0 }, D = { 11: Math.cos(r), 21: Math.sin(r), 31: 0 };
  let sub = '', seen = new Set();
  for (let i = k; i < rec.length; i++) {
    const [c, v] = rec[i];
    if (c === 100) sub = String(v).trim();
    const m = sub === 'AcDbBlockReference' ? P : sub === 'AcDbTable' ? D : null;
    if (m && m[c] !== undefined && !seen.has(c)) { seen.add(c); a.push([c, w.num(m[c])]); } else put(c, v);
  }
  (w.tail ||= new WeakSet()).add(a[start]);
  return true;
}

export const XKEY = '_tbl', CHUNK = 250, MAX_CHUNKS = 48, ENT_CHUNKS = 40; // XDATA nesne başına 16 KB ile sınırlıdır
const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
/** Tablo bloğunun metin özeti: başka CAD'de blok değiştirildiyse kayıtlı model geçersizdir */
export const blockSig = (b) => contentHash({ t: (b?.entities || []).flatMap((x) => (x.type === 'MTEXT' || x.type === 'TEXT' ? [x.text] : x.type === 'INSERT' ? (x.attribs || []).map((a) => (a.text && typeof a.text === 'object' ? a.text.text : a.text)) : [])).map((s) => dec(s).replace(/\^[ -~]/g, '').replace(/[\s^]+/g, '')) });
/** Stil, DXF kaynağındaki TABLESTYLE'dan (kaynakta yoksa varsayılandan) farklı mı */
export function styleChanged(doc, name) {
  const main = doc._model || doc, src = main._tblSrc, S = tableStyleOf(main, name), k = src && Object.keys(src).find((n) => up(n) === up(S.name));
  if (k) return JSON.stringify(src[k]) !== JSON.stringify(normalizeTableStyle(S, S.name));
  return !(up(S.name) === 'STANDARD' && JSON.stringify(normalizeTableStyle(S, S.name)) === JSON.stringify(normalizeTableStyle(styleTable({ units: main.units }).tbl.Standard, S.name)));
}
/** Yeni / değişen stiller: used → tabloların XDATA'sıyla taşınır (dönüştürülen), unused → DXF'te kaybolur */
export function styleLoss(doc) {
  const main = doc._model || doc, r = { used: 0, unused: 0 }, names = new Set();
  if (!main.tableStyles?.tbl) return r;
  const see = (e) => { if (isTable(e) && tableChunks(main, e).length) names.add(up(tableStyleOf(main, e._tbl.style).name)); };
  const L = Object.keys(main.tableStyles.tbl).filter((n) => styleChanged(main, n));
  if (!L.length) return r;
  for (const it of main.items.values()) see(it.e);
  for (const x of main.layouts || []) for (const e of x._doc ? [...x._doc.items.values()].map((i) => i.e) : x.entities || []) see(e);
  for (const n of L) r[names.has(up(n)) ? 'used' : 'unused']++;
  return r;
}
/** Model + stil → XDATA parçaları ([] sığmıyorsa). Aynı bloğu paylaşan tablolarda bayt bayt aynıdır (alan sırası sabitlenir): taşan parçalar blokta ortaktır */
export function tableChunks(doc, e) {
  const { fd, ...S } = tableStyleOf(doc, e._tbl.style);
  const s = b64(deflateSync(strToU8(JSON.stringify({ T: sanitizeTable(e._tbl), S: normalizeTableStyle(S, S.name), g: blockSig(doc.blocks.get(e.name)) })), { level: 9 }));
  const out = [];
  for (let i = 0; i < s.length; i += CHUNK) out.push(s.slice(i, i + CHUNK));
  return out.length <= MAX_CHUNKS + ENT_CHUNKS * (doc.blocks.get(e.name)?.entities?.length || 0) ? out : [];
}
/** Eklemeye sığmayan parçalar tablo bloğundaki nesnelerin XDATA'sına dağıtılır: blok nesnesi → [ilk parça no, parçalar]. Yazım başına bir kez kurulur. */
const spills = new WeakMap();
function spillOf(doc, w) {
  let m = spills.get(w);
  if (m) return m;
  spills.set(w, (m = new Map()));
  const main = doc._model || doc, see = (e) => {
    if (!isTable(e) || keepsNative(e, w.doc, w.srcPtr)) return;
    const L = tableChunks(main, e), E = L.length > MAX_CHUNKS ? main.blocks.get(e.name).entities : [];
    for (let i = MAX_CHUNKS, k = 0; i < L.length; i += ENT_CHUNKS, k++) m.set(E[k], [i, L.slice(i, i + ENT_CHUNKS)]);
  };
  for (const it of main.items.values()) see(it.e);
  for (const x of main.layouts || []) for (const e of x._doc ? [...x._doc.items.values()].map((i) => i.e) : x.entities || []) see(e);
  return m;
}
/** VOLTCAD XDATA'sına yazılacak alanlar (registerXdataField.items) */
export function tableXdata(e, doc, w) {
  if (w?.inBlockDef) { const s = spillOf(doc, w).get(e); if (s) return s[1].map((v, i) => [`${XKEY}${s[0] + i}`, v]); }
  if (!isTable(e) || (w && keepsNative(e, w.doc, w.srcPtr))) return [];
  const L = tableChunks(doc, e);
  if (w?.inBlockDef && L.length > MAX_CHUNKS) return []; // bloktaki çok büyük tablo yalnız çizim olarak kalır
  const c = L.length && styleChanged(doc, tableStyleOf(doc, e._tbl.style).name) ? 'c' : '';
  return L.slice(0, MAX_CHUNKS).map((s, i) => [`${XKEY}${i}`, i ? s : `${L.length}${c}:${s}`]);
}
/** XDATA → e._tbl (ve belgede olmayan stil) */
export function tableFromXdata(e, d, doc) {
  const s0 = d.get(`${XKEY}0`);
  if (typeof s0 !== 'string' || e.type !== 'INSERT') return false;
  const m = /^(\d+)(c?):(.*)$/s.exec(s0);
  if (!m || +m[1] > 20000) return false;
  let s = m[3];
  if (+m[1] > MAX_CHUNKS) { d = new Map(d); for (const be of doc.blocks.get(e.name)?.entities || []) { const x = voltcadXdata(be); for (const [k, v] of x || []) if (k.startsWith(XKEY) && !d.has(k)) d.set(k, v); } }
  for (let i = 1; i < +m[1]; i++) { const x = d.get(`${XKEY}${i}`); if (typeof x !== 'string') return false; s += x; }
  let o; try { o = JSON.parse(strFromU8(inflateLimited(unb64(s), INFLATE_LIMITS.table))); } catch { return false; }
  const T = sanitizeTable(o?.T);
  if (!T || (o.g && blockSig(doc.blocks.get(e.name)) !== o.g)) return false;
  e._table = true; e._tbl = T;
  if (o.S?.name) (doc._tblS ||= {})[o.S.name] = m[2] || o.c ? { ...o.S, _c: 1 } : o.S; // stiller dosyanın kendi stilleri okunduktan sonra eklenir
  return true;
}
/** XDATA ile gelen stiller: dosyada aynı adlı stil yoksa ya da VoltCAD'de değiştirilmişse (c) eklenir */
export function mergeXdataStyles(doc) {
  for (const b of doc.blocks.values()) for (const e of b.entities || []) if (e?.type === 'INSERT' && !e._tbl && e.xdata) { const d = voltcadXdata(e); if (d) tableFromXdata(e, d, doc); } // blok içindeki tablolar
  const L = doc._tblS; delete doc._tblS;
  if (!L) return;
  if (!doc.tableStyles) doc.tableStyles = { cur: Object.keys(L)[0], tbl: {} };
  for (const [n, S] of Object.entries(L)) { const k = Object.keys(doc.tableStyles.tbl).find((x) => up(x) === up(n)); if (!k || S._c) doc.tableStyles.tbl[k || n] = normalizeTableStyle(S, k || n); }
  styleTable(doc);
}
