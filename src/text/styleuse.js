// Yazı stilinin çizimdeki kullanımı: nesneler (PURGE ile aynı tarama), ölçü / MLEADER stilleri ve geçerli stil.
// SPDX-License-Identifier: GPL-3.0-or-later
import { purgeScan } from '../hygiene.js';
import { currentTextStyle } from './curstyle.js';

/** Nesneler dışında stile başvuranlar: geçerli stil, ölçü stilleri (DIMTXSTY), MLEADER stilleri */
export function styleRefs(doc) {
  const out = [currentTextStyle(doc)];
  for (const r of Object.values(doc?._dimStyles?.tbl || {})) if (typeof r?.DIMTXSTY === 'string' && r.DIMTXSTY) out.push(r.DIMTXSTY);
  for (const s of Object.values(doc?._mlStyles || {})) if (s?.tstyle) out.push(s.tstyle);
  return out;
}
/** Silinemeyen stil adları (büyük harf anahtarlarıyla) */
export function styleUsage(doc) {
  const free = new Set(purgeScan(doc, { keepStyles: styleRefs(doc) }).textStyles);
  return new Set([...(doc.textStyles?.keys() || [])].filter((k) => !free.has(k)));
}
