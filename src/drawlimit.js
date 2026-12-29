// Ü7 O-2: blok açılımı sınırında kesilen (EKSİK çizilen) nesnelerin özeti. Saf mantık, DOM yok.
// Kaynak: CadDocument.truncated (src/document.js). Kullananlar: src/ext/tesslimit.js (kalıcı uyarı, PDF onayı),
// src/pdf.js ve src/exporters.js (çıktının üzerine basılan not). Ayrıntı: docs/features/guvenlik-sertlestirme.md
import { tn, tOut } from './i18n.js';

const NAMES_MAX = 5;

/** Belgelerdeki kesilmiş öğeler (null belge atlanır, aynı belge bir kez). visible: kapalı / donuk katmandakiler sayılmaz */
export function truncatedItems(docs, { visible = false } = {}) {
  const out = [];
  for (const d of new Set([].concat(docs || []))) for (const it of d?.truncated || []) if (!visible || !d.isVisible || d.isVisible(it)) out.push(it);
  return out;
}

/** {n, names: ilk birkaç blok adı (yinelenmesiz), more: listelenmeyen ad sayısı} */
export function truncationInfo(docs, opts) {
  const items = truncatedItems(docs, opts);
  const names = [...new Set(items.map((it) => String(it.e?.name || it.e?.type || '?')))];
  return { n: items.length, names: names.slice(0, NAMES_MAX), more: Math.max(0, names.length - NAMES_MAX) };
}
export const namesText = (info) => info.names.join(', ') + (info.more ? ' … +' + info.more : '');

/** Ekran uyarısı metni; kesilme yoksa '' */
export function truncationMessage(info) {
  if (!info.n) return '';
  return tn('Çizim EKSİK gösteriliyor: blokların içindeki nesne sayısı sınırı aştığı için {n} blok tam çizilmedi ({names}).', info.n, { names: namesText(info) });
}
/** Çıktı (PDF / SVG / PNG) üzerine basılan not; kesilme yoksa '' */
export function outputNote(docs) {
  const n = truncatedItems(docs, { visible: true }).length;
  return n ? tOut('EKSİK ÇIKTI: {n} blok çok fazla nesne içerdiği için tam basılmadı', { n }) : '';
}
