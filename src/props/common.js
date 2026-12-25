// Ü3.6 — Ortak nesne özellikleri (renk, çizgi kalınlığı, saydamlık, geçerli özellikler). DOM yok.
// Ayrıntı: docs/features/ozellikler.md
//
// Saydamlık libredwg alanlarıyla saklanır: transparencyType 0 = ByLayer, 1 = ByBlock, 3 = değer (transparency = alfa, 0–255;
// 255 opak; DXF'ten paketli gelir: 0x02000000 | alfa, bu yüzden & 255 ile okunur). Arayüzde AutoCAD gibi yüzde (0–90) gösterilir.
import { LW_TABLE, lwValue } from '../geometry.js';
import { t } from '../i18n.js';

export const BYLAYER = 'BYLAYER', BYBLOCK = 'BYBLOCK';

/** Renk değeri: 256 (ByLayer) · 0 (ByBlock) · 1–255 (ACI) · '#rrggbb' (gerçek renk) */
export function colorValue(e) {
  const ci = e.colorIndex;
  if (ci >= 0 && ci <= 256) return ci;
  if (ci != null && e.color != null && e.color >= 0) return '#' + (e.color & 0xffffff).toString(16).padStart(6, '0');
  return e._hex || 256;
}
export const colorOk = (v) => (Number.isInteger(v) && v >= 0 && v <= 256) || /^#[0-9a-f]{6}$/i.test(String(v));
export function setColor(e, v) {
  delete e._hex; delete e.colorName;
  if (typeof v === 'string') { e.colorIndex = 257; e.color = parseInt(v.slice(1), 16); } // 257: gerçek renk (geometry.js entColor)
  else { e.colorIndex = v; delete e.color; }
}
/** Geçerli rengin (sayı ya da '#rrggbb') yeni nesneye yazılacak alanları */
export function colorProps(v) { const o = {}; setColor(o, v); return o; }
export function colorText(v) { return v === 256 ? 'ByLayer' : v === 0 ? 'ByBlock' : String(v); }

/** Çizgi kalınlığı: DWG indeksi (0–23), 29 ByLayer, 30 ByBlock, 31 Varsayılan */
export function lwIndex(e) {
  const v = e.lineweight;
  if (v == null || v === 29 || v === -1) return 29;
  if (v === 30 || v === -2) return 30;
  if (v === 31 || v === -3) return 31;
  if (v >= 0 && v < LW_TABLE.length) return v;
  const i = LW_TABLE.indexOf(lwValue(v));
  return i >= 0 ? i : 29;
}
export const LW_OPTIONS = () => [[29, 'ByLayer'], [30, 'ByBlock'], [31, t('Varsayılan')], ...LW_TABLE.map((v, i) => [i, (v / 100).toFixed(2) + ' mm'])];

/** 'BYLAYER' | 'BYBLOCK' | 0–90 (yüzde) */
export function transValue(e) {
  if (e.transparencyType === 3) return Math.max(0, Math.min(90, Math.round((1 - ((e.transparency ?? 255) & 255) / 255) * 100)));
  return e.transparencyType === 1 ? BYBLOCK : BYLAYER;
}
export const transOk = (v) => v === BYLAYER || v === BYBLOCK || (Number.isInteger(v) && v >= 0 && v <= 90);
export function setTrans(e, v) {
  if (v === BYLAYER) { delete e.transparency; delete e.transparencyType; return; }
  if (v === BYBLOCK) { e.transparencyType = 1; e.transparency = 0; return; }
  e.transparencyType = 3; e.transparency = Math.round((1 - v / 100) * 255);
}
/** Yazılan saydamlık (ByLayer, ByBlock, 0–90) → değer | null */
export function parseTrans(s) {
  const u = String(s ?? '').trim().toUpperCase();
  if (u === BYLAYER || u === 'KATMANDAN') return BYLAYER;
  if (u === BYBLOCK || u === 'BLOKTAN') return BYBLOCK;
  const n = u === '' ? NaN : Number(u.replace('%', ''));
  return transOk(n) ? n : null;
}

// ------------------------------------------------------------------ yeni nesnelerin geçerli özellikleri (CEL*)
/** AutoCAD CELTYPE / CELTSCALE / CELWEIGHT / CETRANSPARENCY: çizim başlığında (doc.header) tutulur */
export const CURRENT_DEFAULTS = Object.freeze({ CELTYPE: BYLAYER, CELTSCALE: 1, CELWEIGHT: -1, CETRANSPARENCY: BYLAYER });
export function currentVar(doc, k) { const v = doc?.header?.[k]; return v === undefined || v === '' ? CURRENT_DEFAULTS[k] : v; }
/** CELWEIGHT (AutoCAD: −1 ByLayer, −2 ByBlock, −3 Varsayılan, 0–211 mm/100) ↔ DWG indeksi */
export const lwFromCel = (v) => (v === -2 ? 30 : v === -3 ? 31 : LW_TABLE.includes(v) ? LW_TABLE.indexOf(v) : 29);
export const celFromLw = (i) => (i === 30 ? -2 : i === 31 ? -3 : LW_TABLE[i] ?? -1);

/** Yeni nesneye yazılacak, varsayılandan farklı geçerli özellikler (editor.newEntityProps) */
export function currentProps(doc) {
  const out = {};
  if (!doc?.header) return out;
  const lt = String(currentVar(doc, 'CELTYPE')).toUpperCase();
  if (lt !== BYLAYER && (lt === BYBLOCK || lt === 'CONTINUOUS' || doc.ltypes?.has(lt))) out.lineType = lt;
  const s = +currentVar(doc, 'CELTSCALE');
  if (s > 0 && s !== 1) out.lineTypeScale = s;
  const lw = lwFromCel(+currentVar(doc, 'CELWEIGHT'));
  if (lw !== 29) out.lineweight = lw;
  const tr = parseTrans(currentVar(doc, 'CETRANSPARENCY'));
  if (tr != null && tr !== BYLAYER) setTrans(out, tr);
  return out;
}
