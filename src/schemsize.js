// Plana yerleştirilen şema ve tabloların (tek hat, kolon şeması, metraj) yazı yüksekliği: yakınlaştırmaya değil çizimin ölçeğine ve
// birimine göre. DOM yok. Belge: docs/features/ozellikler.md
import { cfgOf, unitMmOf } from './annoscale.js';
import { UNIT_METERS, spaceUnits } from './units.js';

const OWN = new Set(['E-TEK-HAT', 'E-CETVEL', 'E-KOLON', 'E-METRAJ', 'E-HARMONIK', 'E-HESAP', 'FV-TEKHAT', 'FV-TEKHAT-HAT', 'FV-TEKHAT-YAZI',
  'YK-KORUMA', 'YK-KORUNMAYAN', 'YK-KESIT', 'YK-KESIT-IZ', 'YK-KESIT-TEMAS', 'YK-AG-HATA', 'YK-NOT']); // önceki şemalar plan boyutuna sayılmaz: art arda konan şemalar eşit boyda çıkar
const PAPER_H = 2.5; // kâğıtta yazı yüksekliği [mm]
const A0 = [1189, 841], A1 = [800, 550]; // A1: kenar payı düşülmüş
const SCALES = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
const BUILDING = 4000; // [mm] bundan büyük çizim plandır: 1:50'den büyük ölçekte basılmaz
const TINY = 100; // [mm] bundan küçük çizimin birimi yanlıştır (metreyle çizilmiş, birimi mm ya da yok) ya da büyütülerek basılır: seçilmiş ölçeğe bakılmaz

/** Çizimin [uzun, kısa] kenarı, çizim biriminde; uçlardaki %1 (uzakta unutulmuş nesne) atılır. Şemalar dışında nesne yoksa null */
function planSize(doc) {
  const B = [[], [], [], []];
  for (const it of doc.items.values()) { const b = it.inf ? null : it.bbox; if (b && !OWN.has(it.e.layer) && b.every(Number.isFinite)) for (let i = 0; i < 4; i++) B[i].push(b[i]); }
  const n = B[0].length, k = Math.floor(n / 100);
  if (!n) return null;
  for (const a of B) a.sort((p, q) => p - q);
  const w = B[2][n - 1 - k] - B[0][k], h = B[3][n - 1 - k] - B[1][k];
  return w > 0 || h > 0 ? [Math.max(w, h), Math.max(0, Math.min(w, h))] : null;
}

/** Programın kendi yazdığı not, etiket ve simgelerin yazı yüksekliği: TEXTSIZE verilmişse o, yoksa çizim ölçeğine göre; boş çizimde görünüme göre */
export const noteHeight = (ed, doc = ed.doc) => ed.app?.textHeight || planTextHeight(doc) || ed.defaultTextHeight();

/** Yazı yüksekliği (çizim birimi): kâğıtta 2,5 mm. Ölçek, seçilmiş ek açıklama ölçeğidir; seçilmemişse ya da plan o ölçekte A0'a sığmıyorsa planı A1'e sığdıran standart ölçek. Paftada kâğıdın kendisi: ölçek 1:1. Plan yoksa null */
export function planTextHeight(doc) {
  if (doc.isPaper) return +(PAPER_H / ((UNIT_METERS[spaceUnits(doc)] ?? 0.001) * 1000)).toPrecision(3);
  const s = planSize(doc), mm = unitMmOf(doc);
  if (!s) return null;
  const need = (sheet) => Math.max((s[0] * mm) / sheet[0], (s[1] * mm) / sheet[1]);
  const tiny = s[0] * mm < TINY, set = doc.annoscale?.cur && !tiny ? cfgOf(doc).n : 0, fit = Math.max(need(A1), s[0] * mm > BUILDING ? 50 : tiny ? 0 : 1);
  const N = set >= need(A0) ? set : SCALES.find((x) => x >= fit * 0.999) ?? Math.ceil(fit);
  return +((PAPER_H * N) / mm).toPrecision(3);
}
