// Ölçünün DXF'te karşılığı olmayan VoltCAD verisi (denetim çerçevesi, kırılma, kırık çizgi, kırıklı yarıçap): VOLTCAD XDATA'sı.
// Yüklemede ölçü VoltCAD ölçüsüne çevrilir ve bu alanlar geri konur; noktalar DXF alanlarından (dışarıda düzenlenmiş olabilir) gelir.
// SPDX-License-Identifier: GPL-3.0-or-later
import { asciiJson } from '../dimassoc.js';
import { nativizeDim } from './nativize.js';
import { dv } from './vars.js';

const CH = 240, MAX = 24; // 24 × 240 karakter ≈ 200 kırılma (XDATA nesne sınırı 16 KB)
const KEYS = ['_insp', '_brk', '_jog', '_ovr', '_jogPt'];
export const DIMX_KEYS = Array.from({ length: MAX }, (_, i) => '_dimx' + i);
const RADIAL = new Set(['rad', 'dia', 'jog']);
const round = (k, v) => (typeof v === 'number' ? +v.toPrecision(12) : v);

/** k. parça ya da undefined (ek veri yok / sığmaz) */
export function dimxPart(e, k) {
  if (e?.type !== 'DIMENSION' || !e._native || e._kind === 'arclen') return undefined;
  const o = {};
  for (const q of KEYS) if (e[q] != null && !(Array.isArray(e[q]) && !e[q].length)) o[q] = e[q];
  if (o._brk) { // kısa yazım: ilk kırılmaya göre farklar (boyun milyonda biri duyarlık)
    const [f] = o._brk, q = (v, r) => +v.toFixed(Math.min(12, Math.max(0, 6 - Math.floor(Math.log10(r)))));
    o.b = [f.x, f.y, ...o._brk.flatMap((b) => [q(b.x - f.x, b.r), q(b.y - f.y, b.r), +b.r.toPrecision(8)])];
    delete o._brk;
  }
  if (e._kind === 'jog') o.k = 'jog';
  const free = RADIAL.has(e._kind) && !!e._txtPt && dv(e, 'DIMTMOVE') > 0; // yazı kılavuzdan ayrı: DXF 40 ucun içeride mi dışarıda mı olduğunu söylemez
  if (!Object.keys(o).length && !free) return undefined;
  if (RADIAL.has(e._kind) && e.centerPoint && e.arcPoint) o.L = Math.hypot(e.arcPoint.x - e.centerPoint.x, e.arcPoint.y - e.centerPoint.y); // kılavuzun ucu DXF alanlarından tam çıkmaz
  if (e._kind) o.m = e._txtPt ? 1 : 0; // yazı elle mi taşındı (DXF 11 her zaman doludur)
  const pack = () => asciiJson(JSON.parse(JSON.stringify(o, round)));
  let s = pack();
  if (s.length > CH * MAX && o.b) { delete o.b; s = pack(); } // sığmayan kırılma listesi öbür verileri de götürmesin
  const n = Math.ceil(s.length / CH);
  return n > MAX || k >= n ? undefined : `${n}|${s.slice(k * CH, (k + 1) * CH)}`;
}
/** Parçayı toplar; tamamlanınca e.__dimx = veri */
export function dimxSet(e, k, v) {
  const m = /^(\d+)\|([\s\S]*)$/.exec(String(v || ''));
  if (!m) return;
  const parts = (e.__dimxParts ||= []);
  parts[k] = m[2];
  for (let i = 0; i < +m[1]; i++) if (parts[i] == null) return;
  delete e.__dimxParts;
  try { e.__dimx = JSON.parse(parts.slice(0, +m[1]).join('')); } catch { /* bozuk veri: ölçü blokla çizilir */ }
}
/** Bekleyen veriyi uygular: yeni nesne ya da null */
export function dimxRestore(doc, e) {
  const o = e?.__dimx;
  if (e) { delete e.__dimx; delete e.__dimxParts; }
  if (!o || typeof o !== 'object') return null;
  const x = nativizeDim(doc, e);
  if (!x) return null;
  const pt = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);
  if (o._insp && typeof o._insp === 'object') x._insp = { shape: String(o._insp.shape || 'round'), label: String(o._insp.label || ''), rate: String(o._insp.rate || '') };
  if (Array.isArray(o.b)) { const a = o.b.map(Number), l = []; for (let i = 2; i + 2 < a.length; i += 3) l.push({ x: a[0] + a[i], y: a[1] + a[i + 1], r: a[i + 2] }); o._brk = l; }
  if (Array.isArray(o._brk)) x._brk = o._brk.filter((b) => pt(b) && b.r > 0);
  if (Number.isFinite(o._jog)) x._jog = o._jog;
  if (o.k === 'jog' && x._kind === 'rad' && pt(o._ovr)) { x._kind = 'jog'; x._ovr = o._ovr; if (pt(o._jogPt)) x._jogPt = o._jogPt; if (o.m === undefined) delete x._txtPt; }
  if (o.L > 0 && RADIAL.has(x._kind)) {
    const c = x.centerPoint, f = o.L / Math.hypot(x.arcPoint.x - c.x, x.arcPoint.y - c.y);
    if (Number.isFinite(f)) x.arcPoint = { x: c.x + (x.arcPoint.x - c.x) * f, y: c.y + (x.arcPoint.y - c.y) * f, z: 0 };
  }
  if (o.m === 0 && !(e.dimensionType & 128)) delete x._txtPt; // 128: yazı bu arada başka programda taşınmış
  return x;
}
