// DIMSTYLE kayıtlarının DXF/DWG tarafı: ok bloğu ve yazı stili tutamaçları, R2007+ değişkenleri, ham kayıt → stil değişkenleri.
// SPDX-License-Identifier: GPL-3.0-or-later
import { EXT_VARS, REF_TABLE, LATE_VARS, ARROWS, arrowKey, arrowEntities } from './vars.js';

const up = (s) => String(s ?? '').trim().toUpperCase();
const hx = (h) => up(h).replace(/^0+(?=.)/, '');
/** XDATA dizgisi içinde R2007+ değişkenleri (AC1018 tablosunda yeri yok): VOLTCAD → '_dslate' → JSON */
export const LATE_KEY = '_dslate';
/** natFromScan çiftlerinde LATE_KEY verisini taşıyan sanal grup kodu */
export const LATE_PAIR = 2999;

/** Yazılan dosyadaki tablo kaydının tutamacı; ok bloğu dosyada yoksa eklenir. w: dxf2004.js eklenti arayüzü */
export function dimRefHandle(w, k, name) {
  const tab = REF_TABLE[k], nu = up(name), key = tab + '|' + nu;
  if (!tab || !nu) return null;
  const memo = (w._dimRefs ||= new Map());
  if (memo.has(key)) return memo.get(key);
  const eu = up(w.enc ? w.enc(String(name)) : name), { s, e } = w.tableRange(tab);
  let r = null;
  for (let i = s + 1; s >= 0 && i < e && !r; i++) {
    if (w.P[i][0] !== 0 || w.P[i][1] !== tab) continue;
    let h = null, nm = null;
    for (let q = i + 1; q < e && w.P[q][0] !== 0 && nm == null; q++) { if (!h && w.P[q][0] === 5) h = w.P[q][1]; else if (w.P[q][0] === 2) nm = up(w.P[q][1]); }
    if (h && (nm === nu || nm === eu)) r = h;
  }
  const ak = arrowKey(name);
  if (!r && tab === 'BLOCK_RECORD' && ak && ak in ARROWS) r = w.addBlock(ak, arrowEntities(ak));
  memo.set(key, r);
  return r;
}
/** Stil tablosunun ve ölçülerin adını verdiği kullanıcı ok blokları (yazıcı bunları kullanılmıyor sanıp atmasın) */
export function dimBlockNames(doc) {
  const out = new Set(), byU = new Map();
  const add = (o) => { for (const k of ['DIMBLK', 'DIMBLK1', 'DIMBLK2', 'DIMLDRBLK']) if (o?.[k]) { if (!byU.size) for (const n of doc.blocks.keys()) byU.set(up(n), n); const n = byU.get(up(o[k])); if (n) out.add(n); } };
  for (const s of Object.values(doc._dimStyles?.tbl || {})) add(s);
  const list = (es) => { for (const e of es) if (e?.type === 'DIMENSION' && e._dv) add(e._dv); };
  list([...(doc.items?.values?.() || [])].map((x) => x.e));
  for (const L of doc.layouts || []) list(L._doc ? [...L._doc.items.values()].map((x) => x.e) : L.entities || []);
  for (const b of doc.blocks?.values?.() || []) list(b?.entities || []);
  return [...out];
}

/** Stil kaydına eklenecek VOLTCAD XDATA'sı (R2007+ değişkenlerinden varsayılandan farklı olanlar; sabit boy açıksa boyu hep yazılır) */
export function latePairs(rec) {
  const o = {};
  for (const k of LATE_VARS) if (rec[k] !== undefined && (rec[k] !== EXT_VARS[k].def || (k === 'DIMFXL' && rec.DIMFXLON))) o[k] = rec[k];
  return Object.keys(o).length ? [[1001, 'VOLTCAD'], [1000, LATE_KEY], [1000, JSON.stringify(o)]] : [];
}
/** DIMSTYLE kaydının XDATA'sından LATE_KEY değeri (dizge) ya da null */
export function lateOf(rec) {
  let on = false;
  for (let i = 0; i < rec.length; i++) {
    if (rec[i][0] === 1001) on = up(rec[i][1]) === 'VOLTCAD';
    else if (on && rec[i][0] === 1000 && rec[i][1] === LATE_KEY && rec[i + 1]?.[0] === 1000) return String(rec[i + 1][1]);
  }
  return null;
}

const BY_CODE = new Map(Object.entries(EXT_VARS).map(([k, d]) => [d.code, k]));
/**
 * Ham DIMSTYLE çiftleri (nat.ds) ya da DSTYLE geçersiz kılmaları → değişkenler (yalnız EXT_VARS). syms: tutamaç → [tablo, ad]
 * @param {[number, string][]} pairs
 */
export function varsFromPairs(pairs, syms = {}, { dstyle = false } = {}) {
  const o = {}, seen = new Set();
  let n70 = 0;
  for (const [c, v] of pairs || []) {
    if (c === LATE_PAIR) { try { Object.assign(o, JSON.parse(v)); } catch { /* bozuk veri yok sayılır */ } continue; }
    if (c === 70 && !dstyle && !n70++) continue; // tablo kaydının bayrağı; ikinci 70 DIMTFILLCLR
    const k = BY_CODE.get(c);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    if (REF_TABLE[k]) { const s = syms?.[hx(v)]; o[k] = s?.[0] === REF_TABLE[k] ? s[1] : ''; continue; }
    if (k === 'DIMAPOST') { o[k] = String(v); continue; }
    const x = Number(v);
    if (!Number.isFinite(x)) continue;
    o[k] = k === 'DIMJOGANG' && Math.abs(x) <= 2 ? (x * 180) / Math.PI : x;
  }
  return o;
}
