// Dosyadan gelen (blok grafikli) ölçü → VoltCAD ölçüsü: DIMSTYLE uygulama, DIMOVERRIDE, DIMEDIT, tutamaç ve yazı düzenleme
// DWG / DXF'ten açılan ölçülerde de çalışsın. Değerler stil kaydından + DSTYLE geçersiz kılmalarından alınır.
// SPDX-License-Identifier: GPL-3.0-or-later
import { dsState, findName, normalizeStyle, propsFromStyle, DXF_CODES, DS_VARS, RESERVED_RE } from '../dimstyle.js';
import { dstyleOverrides } from '../dxf/nativerec.js';
import { varsFromPairs } from './dxfref.js';
import { LATE_VARS } from './vars.js';
import { transformEntity } from '../document.js';
import { restoreNative } from '../dimassoc.js';

const R2D = 180 / Math.PI;
const P = (p) => (p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y, z: 0 } : null);
const near = (p, q) => p && q && Math.hypot(p.x - q.x, p.y - q.y) <= 1e-6 * Math.max(1, Math.abs(p.x), Math.abs(p.y));

/** Ham kayıttan ölçü alanları (alt sınıf başına ilk değer) — nokta uyuşmuyorsa (nesne düzenlendi) null */
function rawOf(e) {
  const rec = e._pass?.rec;
  if (!Array.isArray(rec)) return null;
  const v = {};
  let sub = '';
  for (const [c, x] of rec) {
    if (c === 100) { sub = String(x).trim(); continue; }
    if (c >= 1000) break;
    if (!/^AcDb.*Dimension/.test(sub)) continue;
    if (v[c] === undefined) v[c] = x;
  }
  const pt = (c) => (v[c] !== undefined && v[c + 10] !== undefined ? { x: +v[c], y: +v[c + 10], z: 0 } : null);
  if (e.definitionPoint && !near(pt(10), e.definitionPoint)) return null;
  return { v, pt, sub };
}
const cross = (a, b, c, d) => {
  const ux = b.x - a.x, uy = b.y - a.y, wx = d.x - c.x, wy = d.y - c.y, den = ux * wy - uy * wx;
  if (Math.abs(den) < 1e-12 * (Math.hypot(ux, uy) * Math.hypot(wx, wy) || 1)) return null;
  const t = ((c.x - a.x) * wy - (c.y - a.y) * wx) / den;
  return { x: a.x + ux * t, y: a.y + uy * t, z: 0 };
};
/** XDATA'dan ACAD DSTYLE bölümünü çıkarır (değerler ölçünün kendi alanlarına geçti) */
export function stripDstyle(xd) {
  const out = [];
  let acad = false, on = false;
  for (const p of xd || []) {
    if (p[0] === 1001) { acad = String(p[1]).trim().toUpperCase() === 'ACAD'; on = false; }
    else if (acad && !on && p[0] === 1000 && String(p[1]).trim().toUpperCase() === 'DSTYLE') { on = true; continue; }
    if (on) { if (p[0] === 1002 && String(p[1]).includes('}')) on = false; continue; }
    out.push([...p]);
  }
  return out.filter((p, i) => !(p[0] === 1001 && String(p[1]).trim().toUpperCase() === 'ACAD' && (i === out.length - 1 || out[i + 1][0] === 1001)));
}
/** İki doğrulu açı: X merkezden, konumun bulunduğu bölgeyi sınırlayan uçlar */
function twoLine(a, b, c, d, loc) {
  const X = cross(a, b, c, d);
  if (!X) return null;
  const dir = (p, q) => { const f = Math.hypot(p.x - X.x, p.y - X.y) >= Math.hypot(q.x - X.x, q.y - X.y) ? p : q; return { x: f.x - X.x, y: f.y - X.y }; };
  const u = dir(a, b), w = dir(c, d), l = { x: loc.x - X.x, y: loc.y - X.y }, den = u.x * w.y - u.y * w.x;
  const s = Math.sign((l.x * w.y - l.y * w.x) / den) || 1, t = Math.sign((u.x * l.y - u.y * l.x) / den) || 1; // konum = s·u + t·w bölgesi
  let p = { x: X.x + u.x * s, y: X.y + u.y * s, z: 0 }, q = { x: X.x + w.x * t, y: X.y + w.y * t, z: 0 };
  if ((p.x - X.x) * (q.y - X.y) - (p.y - X.y) * (q.x - X.x) < 0) [p, q] = [q, p]; // CCW
  return { centerPoint: X, firstPoint: p, arcPoint: q };
}

/** Temel değişkenler (DXF_CODES) çiftlerden; out'ta bulunanlar korunur */
function basicVars(m, out) {
  for (const [k, c] of Object.entries(DXF_CODES)) {
    if (!m.has(c) || out[k] !== undefined) continue;
    const v = m.get(c);
    if (k === 'DIMDSEP') { if (Number(v) > 0) out[k] = String.fromCharCode(Number(v)); } else out[k] = DS_VARS[k]?.kind === 'str' ? String(v) : Number(v);
  }
  return out;
}
/** Ölçünün etkin stil değişkenleri: tablo kaydı + kendi DSTYLE geçersiz kılmaları → {style, ovr} */
export function dimVarsOf(doc, e) {
  const s = dsState(doc), name = findName(s.tbl, e.styleName) || findName(s.tbl, 'Standard'), ovr = {};
  // VoltCAD'in stilsiz / adı tabloda olmayan ölçüsü: yazı boyu, renk, ok vb. dosyadaki VOLTCAD_n kaydındadır (Standard'ın değil)
  const own = [e._dsrec, e.styleName].find((n) => RESERVED_RE.test(n || '')), rec = own && doc._nat?.ds?.[String(own).toUpperCase()];
  const base = rec ? normalizeStyle(basicVars(new Map(rec.map(([c, v]) => [Number(c), v])), varsFromPairs(rec, doc._nat.syms || {})), name || 'Standard') : (name && s.tbl[name]) || normalizeStyle({});
  const m = dstyleOverrides(e._pass?.xd);
  if (m?.size) {
    const pairs = [...m].map(([c, v]) => [Number(c), String(v)]);
    Object.assign(ovr, varsFromPairs(pairs, doc._nat?.syms || {}, { dstyle: true }));
    basicVars(m, ovr);
  }
  const kept = rec && e.styleName && !RESERVED_RE.test(e.styleName) ? e.styleName : ''; // tabloda olmayan (başka çizimden yapıştırılmış) ad korunur
  // R2007+ değişkenleri AC1018 DSTYLE'ında yazılamaz: VOLTCAD XDATA'sındakiler (_dovr) eklenir; dosyanın DSTYLE'ında varsa o geçerlidir
  // (ölçünün kendi VOLTCAD_n kaydı varsa değerler ölçeğiyle birlikte zaten oradadır)
  if (e._dsrec && !rec) for (const k of LATE_VARS) if (e._dovr?.[k] !== undefined && ovr[k] === undefined) ovr[k] = k === 'DIMFXL' && e._dovr.DIMSCALE > 0 ? (e._dovr[k] * e._dovr.DIMSCALE) / (base.DIMSCALE || 1) : e._dovr[k]; // sabit boy ölçünün kendi DIMSCALE'iyle saklanır, ovr stilinkiyledir
  return { name: kept || base.name || name || 'Standard', style: base, ovr };
}

/** Bu ölçü VoltCAD ölçüsüne çevrilebilir mi */
export function canNativize(e) {
  if (!e || e._native || e.type !== 'DIMENSION') return !!e?._native;
  if (e.extrusionDirection && !(e.extrusionDirection.z > 0.999)) return false;
  const k = (e.dimensionType ?? 0) & 15;
  return k <= 6;
}

/**
 * Yabancı ölçüyü çevirir: yeni nesne (kopya) ya da null. Yazının yeri korunur (kullanıcı taşıdıysa ya da çap / yarıçapta).
 * @param {object} doc @param {object} e0
 */
export function nativizeDim(doc, e0) {
  if (e0?._native) return structuredClone(e0);
  if (!canNativize(e0)) return null;
  const raw = rawOf(e0), type = e0.dimensionType ?? 0, kind = type & 15;
  const src = structuredClone(e0), e = { type: 'DIMENSION' };
  for (const k of ['uid', 'handle', 'layer', 'color', 'colorIndex', 'colorName', 'trueColor', 'lineType', 'lineweight', 'lineTypeScale', 'isVisible', 'transparency', 'transparencyType', 'ownerBlockRecordSoftId']) if (src[k] !== undefined) e[k] = src[k];
  const def = P(src.definitionPoint), txt = P(src.textPoint), p13 = P(src.subDefinitionPoint1) || raw?.pt(13), p14 = P(src.subDefinitionPoint2) || raw?.pt(14), p15 = raw?.pt(15) || P(src.centerPoint), p16 = raw?.pt(16) || P(src.arcPoint);
  const moved = !!(type & 128) && !!txt;
  if (!def) return null;
  if (kind <= 1) {
    if (!p13 || !p14) return null;
    e.dimensionType = kind; e.subDefinitionPoint1 = p13; e.subDefinitionPoint2 = p14; e.definitionPoint = def;
    let rot = src.rotationAngle || 0, obl = src.obliqueAngle || 0;
    if (raw) { rot = raw.v[50] !== undefined ? +raw.v[50] / R2D : 0; obl = raw.v[52] !== undefined ? +raw.v[52] / R2D : 0; } else if (kind === 0 && !rot && obl) { rot = obl; obl = 0; } // libredwg-web DXF 50'yi eğikliğe yazar
    e.rotationAngle = kind === 0 ? rot : 0;
    if (Math.abs(Math.sin(obl)) > 1e-6) e._obl = obl - (kind === 0 ? rot : Math.atan2(p14.y - p13.y, p14.x - p13.x)); // DXF 52 X eksenine göredir
    if (moved) { e.textPoint = txt; e._textMoved = true; }
  } else if (kind === 2 || kind === 5) {
    const g = kind === 5 ? (p13 && p14 && p15 ? { centerPoint: p15, firstPoint: p13, arcPoint: p14 } : null) : (p13 && p14 && p15 && p16 ? twoLine(p13, p14, p15, def, p16) : null);
    if (!g) return null;
    Object.assign(e, g, { _kind: 'ang', textPoint: kind === 2 ? p16 : def });
    if (kind === 5 && !src.__dassocNative) { // dış dosyada küçük açı CCW; VoltCAD'de yuva sırası korunur
      const c = g.centerPoint, x = (g.firstPoint.x - c.x) * (g.arcPoint.y - c.y) - (g.firstPoint.y - c.y) * (g.arcPoint.x - c.x);
      if (x < 0) { e.firstPoint = g.arcPoint; e.arcPoint = g.firstPoint; }
    }
    if (moved) e._txtPt = txt;
  } else if (kind === 3 || kind === 4) {
    if (!p15) return null;
    const c = kind === 4 ? def : { x: (def.x + p15.x) / 2, y: (def.y + p15.y) / 2, z: 0 }, r = Math.hypot(p15.x - c.x, p15.y - c.y);
    if (!(r > 0)) return null;
    const u = { x: (p15.x - c.x) / r, y: (p15.y - c.y) / r }, out = txt ? Math.max(0, (txt.x - c.x) * u.x + (txt.y - c.y) * u.y - r) : 0;
    const ll = +src.leaderLength || 0, L = out > 0 ? r + Math.max(ll, r * 1e-3) : ll > 0 && ll < r ? r - ll : r * 0.7;
    Object.assign(e, { _kind: kind === 4 ? 'rad' : 'dia', centerPoint: c, radius: r, arcPoint: { x: c.x + u.x * L, y: c.y + u.y * L, z: 0 } });
    if (txt && (moved || !src._dsrec)) e._txtPt = txt; // kendi ölçümüzde yazı ancak taşındıysa sabittir (128)
  } else {
    if (!p13 || !p14) return null;
    Object.assign(e, { _kind: 'ord', _axis: type & 64 ? 'X' : 'Y', basePoint: def, firstPoint: p13, textPoint: p14 });
    if (moved) e._txtPt = txt;
  }
  e._native = true;
  const s = String(src.text ?? '');
  e.text = s === '<>' ? '' : s;
  const { name, style, ovr } = dimVarsOf(doc, src);
  Object.assign(e, propsFromStyle(normalizeStyle({ ...style, ...ovr, DIMTXT: ovr.DIMTXT || style.DIMTXT || 2.5 }, name), { h0: 2.5, units: doc.units }));
  e.styleName = name;
  if (Object.keys(ovr).some((k) => !LATE_VARS.includes(k))) e._dovr = ovr;
  else if (src._dsrec && src._dovr) {
    e._dovr = { ...structuredClone(src._dovr), ...ovr };
    if (ovr.DIMFXL !== undefined && src._dovr.DIMSCALE > 0) e._dovr.DIMFXL = (ovr.DIMFXL * (style.DIMSCALE || 1)) / src._dovr.DIMSCALE; // DIMSCALE de korunduğundan: yoksa stil güncellemesi ikinci kez ölçekler
  }
  else if (Object.keys(ovr).length) e._dovr = ovr;
  const tr = raw?.v[53] !== undefined ? +raw.v[53] / R2D : +src.textRotation || 0;
  if (tr) e._txtRot = tr;
  if (src._dassoc) e._dassoc = src._dassoc;
  if (src.__dassocNative) {
    e.dimensionType = type;
    if (!restoreNative(e, src.__dassocNative)) return null;
    if (src._dovr) e._dovr = src._dovr;
    if (src.styleName) e.styleName = src.styleName;
  }
  if (src.xdata) e.xdata = src.xdata;
  if (src._xf) transformEntity(e, src._xf);
  // ölçünün kendi XDATA'sı (başka uygulamalar) korunur; ham kayıt ve DSTYLE artık VoltCAD verisidir
  if (src._pass?.xd) { const xd = stripDstyle(src._pass.xd); if (xd.length) e._pass = { xd, ...(src._pass.nid ? { nid: src._pass.nid } : {}) }; }
  return e;
}

/** Seçili kimliklerden değişiklik listesi: her ölçü gerekirse çevrilir, fn(e) uygulanır; fn false → atlanır */
export function dimChanges(doc, ids, fn) {
  const changes = [], skipped = [];
  for (const id of ids) {
    const before = doc.items.get(id)?.e;
    if (!before || !/DIMENSION$/.test(before.type)) continue;
    const after = nativizeDim(doc, before);
    if (!after || fn(after, before, id) === false) { skipped.push(id); continue; }
    changes.push({ id, before: structuredClone(before), after });
  }
  return { changes, skipped };
}
