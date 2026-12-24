// R6 — Kaynak DXF kaydında yalnız genel özellikleri (katman, renk, çizgi tipi, kalınlık, tip ölçeği, saydamlık) yerinde değiştirir. DOM yok.
// VoltCAD'in bütünüyle yeniden yazamadığı türlerde kullanılır: çoklu kılavuz patlamaz, tablo ve ışık değişikliği kaybolmaz.
import { contentHash } from '../dxfident.js';
import { nearestAci } from '../colors.js';
import { LW_TABLE } from '../geometry.js';
import { lwIndex } from '../props/common.js';
import { entityTrCode } from './tableprops.js';

export const RECOMMON_TYPES = new Set(['MULTILEADER', 'MLEADER', 'ACAD_TABLE', 'LIGHT']);
const FIELDS = ['layer', 'color', 'colorIndex', 'colorName', '_hex', 'lineType', 'lineweight', 'lineTypeScale', 'transparency', 'transparencyType'];
const CODES = new Set([6, 8, 48, 62, 370, 420, 430, 440]);

/** Genel özellikleri dışındaki içeriğin özeti; bu yolu kullanmayan türde null */
export function bareHash(e) {
  if (!RECOMMON_TYPES.has(e?.type) && !(e?.type === 'INSERT' && e._tbl)) return null; // _tbl: tabloya çözülmüş ACAD_TABLE (src/table/dxf.js)
  const x = { ...e };
  for (const k of FIELDS) delete x[k];
  return contentHash(x);
}

/** Varlığın genel özellik grupları (AcDbEntity) */
export function commonPairs(e) {
  const o = [[8, e.layer || '0']], lt = String(e.lineType || '').toUpperCase(), ci = e.colorIndex;
  if (lt && lt !== 'BYLAYER') o.push([6, lt === 'BYBLOCK' ? 'ByBlock' : lt === 'CONTINUOUS' ? 'Continuous' : lt]);
  if (ci >= 0 && ci <= 255) o.push([62, String(ci)]);
  else if (ci > 256 && e.color >= 0) {
    const rgb = e.color & 0xffffff;
    o.push([62, String(nearestAci('#' + rgb.toString(16).padStart(6, '0')))], [420, String(rgb)]);
    if (typeof e.colorName === 'string' && e.colorName.trim()) o.push([430, e.colorName]);
  }
  const lw = lwIndex(e);
  if (lw !== 29) o.push([370, String(lw === 30 ? -2 : lw === 31 ? -3 : LW_TABLE[lw])]);
  if (e.lineTypeScale > 0 && e.lineTypeScale !== 1) o.push([48, String(e.lineTypeScale)]);
  const tr = entityTrCode(e);
  if (tr != null) o.push([440, String(tr)]);
  return o;
}

/** Kaynak kaydın AcDbEntity bölümünü yamalar (pe: çift dizini → {to, pairs}); bölüm bulunamazsa false */
export function patchCommon(S, i, e, pe) {
  const r = S.recs[i], at = [];
  let on = false;
  for (let k = r.s + 1; k < r.e; k++) {
    if (S.code[k] === 100) { if (on) break; on = /^AcDbEntity$/i.test(S.vl[k].trim()); continue; }
    if (on && CODES.has(S.code[k])) at.push(k);
  }
  const k8 = at.find((k) => S.code[k] === 8);
  if (k8 === undefined) return false;
  for (const k of at) pe.set(k, { to: k + 1, pairs: k === k8 ? commonPairs(e) : [] });
  // VOLTCAD XDATA'sındaki eski saydamlık (anahtar, değer): artık 440 geçerlidir, kalırsa ByLayer yapılan nesne açılışta eski değere dönerdi
  let own = false;
  for (let k = r.s + 1; k + 1 < r.e; k++) {
    if (S.code[k] === 1001) own = /^VOLTCAD$/i.test(S.vl[k].trim());
    else if (own && S.code[k] === 1000 && S.code[k + 1] === 1000) { if (S.vl[k] === 'transp') pe.set(k, { to: k + 2, pairs: [] }); k++; }
  }
  return true;
}
