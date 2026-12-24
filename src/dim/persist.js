// Ölçünün DXF'te karşılığı olmayan VoltCAD verisi (denetim çerçevesi, kırılma, kırık çizgi, kırıklı yarıçap): VOLTCAD XDATA'sı.
// Yüklemede ölçü VoltCAD ölçüsüne çevrilir ve bu alanlar geri konur; noktalar DXF alanlarından (dışarıda düzenlenmiş olabilir) gelir.
// SPDX-License-Identifier: GPL-3.0-or-later
import { asciiJson } from '../dimassoc.js';
import { nativizeDim } from './nativize.js';

const CH = 240, MAX = 8;
const KEYS = ['_insp', '_brk', '_jog', '_ovr', '_jogPt'];
export const DIMX_KEYS = Array.from({ length: MAX }, (_, i) => '_dimx' + i);
const round = (k, v) => (typeof v === 'number' ? +v.toPrecision(12) : v);

/** k. parça ya da undefined (ek veri yok / sığmaz) */
export function dimxPart(e, k) {
  if (e?.type !== 'DIMENSION' || !e._native || e._kind === 'arclen') return undefined;
  const o = {};
  for (const q of KEYS) if (e[q] != null && !(Array.isArray(e[q]) && !e[q].length)) o[q] = e[q];
  if (e._kind === 'jog') o.k = 'jog';
  if (!Object.keys(o).length) return undefined;
  const s = asciiJson(JSON.parse(JSON.stringify(o, round))), n = Math.ceil(s.length / CH);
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
  if (Array.isArray(o._brk)) x._brk = o._brk.filter((b) => pt(b) && b.r > 0);
  if (Number.isFinite(o._jog)) x._jog = o._jog;
  if (o.k === 'jog' && x._kind === 'rad' && pt(o._ovr)) { x._kind = 'jog'; x._ovr = o._ovr; if (pt(o._jogPt)) x._jogPt = o._jogPt; delete x._txtPt; }
  return x;
}
