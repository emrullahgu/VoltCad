// Geçerli yazı stili (TEXTSTYLE): yeni TEXT / MTEXT / alan / MLEADER nesnelerinin stili. Çizimle saklanır (doc.header.TEXTSTYLE).
// Belge: docs/features/text-editor.md
// SPDX-License-Identifier: GPL-3.0-or-later

/** Stil adı tabloda var mı (büyük / küçük harf duyarsız) → tablodaki ad; STANDARD her zaman vardır */
export function findTextStyle(doc, name) {
  const k = String(name ?? '').trim().toUpperCase();
  if (!k) return null;
  const s = doc?.textStyles?.get(k);
  return s ? s.name || k : k === 'STANDARD' ? 'Standard' : null;
}
/** Geçerli stil adı; tabloda olmayan (silinmiş) ad Standard sayılır */
export const currentTextStyle = (doc) => findTextStyle(doc, doc?.header?.TEXTSTYLE) || 'Standard';
/** Geçerli stilin kaydı (yoksa null) */
export const currentStyleRec = (doc) => doc?.textStyles?.get(currentTextStyle(doc).toUpperCase()) || null;
/** Yeni TEXT'e stilden kopyalanan alanlar (AutoCAD: genişlik ve eğiklik nesnede durur) */
export function textFromStyle(doc) {
  const s = currentStyleRec(doc);
  return { styleName: currentTextStyle(doc), xScale: s?.widthFactor > 0 ? s.widthFactor : 1, ...(Number(s?.obliqueAngle) ? { obliqueAngle: Number(s.obliqueAngle) } : {}) };
}

/** DXF sonlandırıcı: $TEXTSTYLE yalnız STYLE tablosundaki bir ada başvurur */
export function textStyleFinalize(w) {
  if (!w?.doc || !w.P || !w.tableRange) return;
  const d = w.doc, name = d.header?.TEXTSTYLE != null ? currentTextStyle(d) : findTextStyle(d, d._srcHdr?.TEXTSTYLE) || 'Standard'; // seçilmemişse kaynağınki; Standard da yazılır
  const { s, e } = w.tableRange('STYLE'), P = w.P, enc = String(w.enc(name)).toUpperCase();
  let rec = null;
  for (let i = s + 1; i < e && !rec; i++) if (P[i][0] === 2 && String(P[i][1]).toUpperCase() === enc) rec = P[i][1];
  const k = rec ? P.findIndex((p) => p[0] === 9 && p[1] === '$TEXTSTYLE') : -1;
  if (k >= 0 && P[k + 1]?.[0] === 7) P[k + 1][1] = rec;
}
