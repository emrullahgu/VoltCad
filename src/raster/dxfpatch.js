// Ü2.4: resim nesnelerinin kaynak yamasındaki (src/dxf/patchwriter.js) özel kuralları — saf mantık.
// Kaynaktaki IMAGEDEF / RASTERVARIABLES kaydı yerinde kalır (tutamaç, reaktörler, uzantı sözlüğü, XDATA); yalnız değişen grup değeri yazılır.
import { decodeU, normH, recVal } from '../dxf/sourcedoc.js';

export const RASTER_OBJ = new Set(['IMAGEDEF', 'RASTERVARIABLES', 'PDFDEFINITION']);
const CODES = { IMAGEDEF: [1, 10, 20, 11, 21, 280, 281], RASTERVARIABLES: [70, 71, 72], PDFDEFINITION: [1, 2] };
const same = (c, a, b) => (c <= 2 ? decodeU(a) === decodeU(b) : Number(a) === Number(b) || Math.abs(a - b) <= 1e-12 * Math.max(Math.abs(a), Math.abs(b)));

/** Değişen gruplar pe'ye (kaynak satır düzenlemeleri) yazılır; değişiklik varsa true */
export function patchRasterObj(S, si, F, fi, pe) {
  const s = S.recs[si], f = F.recs[fi];
  if (s.type !== f.type) return false;
  let k0 = s.s + 1, ch = false;
  while (k0 < s.e && S.code[k0] !== 100) k0++;
  for (const c of CODES[f.type]) {
    let v; for (let k = f.s + 1, on = false; k < f.e; k++) { if (F.code[k] === 100) on = true; else if (on && F.code[k] === c) { v = F.vl[k]; break; } }
    if (v === undefined) continue;
    for (let k = k0; k < s.e; k++) {
      if (S.code[k] !== c) continue;
      if (!same(c, S.vl[k], v)) { pe.set(k, { to: k + 1, pairs: [[S.cl[k], v]] }); ch = true; }
      break;
    }
  }
  return ch;
}

/** Ayrılan tanım yeniden kullanılıyor mu (ör. ayırdıktan sonra yapıştırılan aynı resim) */
export const defInUse = (F, M, h) => F.recs.some((r) => (r.type === 'IMAGEDEF' || r.type === 'PDFDEFINITION') && r.h && M.get(r.h) === h);

/** Kaydı kaynaktan aynen kalan IMAGE başka tanıma geçtiyse (aynı adlı iki resim) yalnız 340 grubu değişir */
export function relinkImages({ S, F, M, mapH, pe, drop, repl }) {
  for (const f of F.recs) {
    if (f.type !== 'IMAGE' || !f.h) continue;
    const si = S.byHandle.get(M.get(f.h)), s = si == null ? null : S.recs[si], d = normH(recVal(F, f, 340));
    if (!s || s.type !== 'IMAGE' || !d || drop.has(si) || repl.has(si)) continue;
    const want = mapH(d);
    for (let k = s.s + 1; k < s.e; k++) if (S.code[k] === 340) { if (normH(S.vl[k]) !== want) pe.set(k, { to: k + 1, pairs: [[S.cl[k], want]] }); break; }
  }
}

/** Yeni IMAGEDEF_REACTOR'lar korunan (kaynaktaki) IMAGEDEF'in {ACAD_REACTORS listesine girer */
export function linkImageReactors({ S, F, imported, M, mapH, pe, drop }) {
  const by = new Map();
  for (const fi of imported) {
    const r = F.recs[fi];
    if (r.type !== 'IMAGEDEF_REACTOR' || !r.own) continue;
    const ii = F.byHandle.get(r.own), dh = ii != null ? normH(recVal(F, F.recs[ii], 340)) : null, sh = dh && M.get(dh), si = sh ? S.byHandle.get(sh) : null;
    if (si == null || drop.has(si) || S.recs[si].type !== 'IMAGEDEF') continue;
    if (!by.has(si)) by.set(si, []);
    by.get(si).push([330, mapH(r.h)]);
  }
  for (const [si, list] of by) {
    const r = S.recs[si];
    let on = false, close = -1, k5 = -1;
    for (let k = r.s + 1; k < r.e && S.code[k] !== 100; k++) {
      if (S.code[k] === 5 && k5 < 0) k5 = k;
      if (S.code[k] !== 102) continue;
      const v = S.vl[k].trim();
      if (v === '{ACAD_REACTORS') on = true; else if (v === '}' && on) { close = k; break; }
    }
    if (close >= 0) pe.set(close, { to: close + 1, pairs: [...list, [S.cl[close], '}']] });
    else if (k5 >= 0) pe.set(k5, { to: k5 + 1, pairs: [[S.cl[k5], S.vl[k5]], [102, '{ACAD_REACTORS'], ...list, [102, '}']] });
  }
}
