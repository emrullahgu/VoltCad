// Ek açıklamalı ATTDEF, blok başvurusu (INSERT) ve tarama (HATCH) — kâğıt boyutu ↔ geometri (saf mantık, DOM yok).
// Kullanan: src/annoscale.js (annoKind / readSizes / writeSizes). Belge: docs/features/annoscale.md · testler: tests/r5-annotative.test.js
//   'att'     ATTDEF                      {h}           sabit nokta: ekleme / hizalama noktası
//   'insert'  açıklayıcı (annotative) blok {s, sy, sz}   blok ölçekleri; sabit nokta: ekleme noktası; öznitelikler birlikte ölçeklenir
//   'atts'    bloğun yalnız öznitelikleri  {'t:ETİKET'}  özniteliklerin yazı yüksekliği (_anno.att = 1); blok geometrisi değişmez
//   'hatch'   desenli tarama               {s}           desen ölçeği; sabit nokta: desen orijini (sınır değişmez)
import { attBody } from './reps.js';

const EPS = 1e-12;
const okN = (v) => Number.isFinite(v) && v > 0;
/** Desenli (dolu ve gradyan olmayan) tarama */
export const patterned = (e) => e.solidFill !== 1 && !(e.gradientFlag > 0) && !/^SOLID$/i.test(e.patternName || '');
const single = (e) => !(e.columnCount > 1) && !(e.rowCount > 1); // MINSERT açıklayıcı olamaz (AutoCAD)

export function kindX(e) {
  switch (e.type) {
    case 'ATTDEF': return attBody(e)?.startPoint ? 'att' : null;
    case 'HATCH': return patterned(e) ? 'hatch' : null;
    case 'INSERT':
      if (!e.insertionPoint) return null;
      if (e._anno?.att) return e.attribs?.length ? 'atts' : null;
      return single(e) && Math.abs(e.xScale ?? 1) > EPS ? 'insert' : null;
    default: return null;
  }
}

/** Özniteliğin boyut anahtarları: aynı etiket yinelenirse #2, #3 … eklenir */
function attKeys(e) {
  const n = new Map();
  return (e.attribs || []).map((a) => { const g = String(a?.tag ?? '').toUpperCase(), i = (n.get(g) || 0) + 1; n.set(g, i); return `t:${g}${i > 1 ? '#' + i : ''}`; });
}
export const isAttPaper = (p) => !!p && Object.keys(p).some((k) => k.startsWith('t:'));

export function readX(e, kind) {
  switch (kind) {
    case 'att': return { h: +attBody(e).textHeight || 2.5 };
    case 'hatch': return { s: okN(+e.patternScale) ? +e.patternScale : 1 };
    case 'insert': return { s: +(e.xScale ?? 1), sy: +(e.yScale ?? 1), sz: +(e.zScale ?? 1) };
    case 'atts': {
      const only = isAttPaper(e._anno?.paper) ? e._anno.paper : null, o = {};
      attKeys(e).forEach((k, i) => { if (!only || k in only) o[k] = +attBody(e.attribs[i])?.textHeight || 2.5; });
      return o;
    }
    default: return null;
  }
}

/** Desen çizgilerini orijin çevresinde f katı yapar */
function scaleHatch(e, f) {
  const ox = e._hatchOrigin?.x || 0, oy = e._hatchOrigin?.y || 0;
  for (const L of e.definitionLines || []) {
    if (L.base) L.base = { ...L.base, x: ox + (L.base.x - ox) * f, y: oy + (L.base.y - oy) * f };
    if (L.offset) L.offset = { ...L.offset, x: L.offset.x * f, y: L.offset.y * f };
    for (const k of ['dashLengths', 'dashes']) if (Array.isArray(L[k])) L[k] = L[k].map((v) => v * f);
  }
}

export function writeX(e, s, kind) {
  switch (kind) {
    case 'att': attBody(e).textHeight = s.h; break;
    case 'hatch': {
      const f = s.s / (okN(+e.patternScale) ? +e.patternScale : 1);
      if (Math.abs(f - 1) > EPS) scaleHatch(e, f);
      e.patternScale = s.s;
      break;
    }
    case 'insert': {
      const f = Math.abs(s.s / (e.xScale ?? 1)), c = e.insertionPoint;
      e.xScale = s.s; e.yScale = s.sy; e.zScale = s.sz;
      if (Math.abs(f - 1) <= EPS) break;
      const pt = (p, always) => { if (p && (always || p.x || p.y)) { p.x = c.x + (p.x - c.x) * f; p.y = c.y + (p.y - c.y) * f; } };
      for (const a of e.attribs || []) {
        const b = attBody(a);
        if (!b) continue;
        for (const p of new Set([b.startPoint, b.endPoint, b !== a ? a.alignmentPoint : null])) pt(p, p === b.startPoint); // (0,0) hizalama noktası "yok" demektir, ekleme noktası gerçek konum olabilir
        b.textHeight = (+b.textHeight || 2.5) * f;
      }
      break;
    }
    case 'atts': attKeys(e).forEach((k, i) => { if (k in s) attBody(e.attribs[i]).textHeight = s[k]; }); break;
    default: break;
  }
  return e;
}
