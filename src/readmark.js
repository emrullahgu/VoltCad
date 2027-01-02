// Çizimden okunan pano verisinin işareti (CIZIMDENPANO, src/readpanel.js). Saf mantık, DOM yok.
// Devre, pano ve besleme kaydı: read = {date, file, fields: {In: {v, text, conf, ids}}, lack: ['In', 'mat', …]}.
// lack: çizimde bulunamayan alanlar. Alan boş kaldıkça hesap ona varsayılan (otomatik In, bakır, C döşeme, A tipi KAK, C eğrisi…) koymaz:
// sonuç "kontrol edilemedi" olur. İşaret yalnız çizimden alınan panolarda vardır; olmayan projede hiçbir sonuç değişmez.
// Belge: docs/features/cizimden-pano.md
import { materialOf } from './cabletext.js';

/** Alan çizimde bulunamadı ve hâlâ boş mu (0, false ve seçilmiş "oto" / "yok" girilmiş sayılır) */
export const lacks = (o, k) => !!o?.read?.lack?.includes?.(k) && (o[k] === '' || o[k] == null);
/** İletken cinsi bilinmiyor mu (kablo adındaki tip kodu söylüyorsa bilinir) */
export const matLacks = (o) => lacks(o, 'mat') && !materialOf(o.cable);
/** Ana şalterin yazılan açma eğrisi (boşken C) */
export const mainCurveShown = (pn) => pn?.mainCurve || (lacks(pn, 'mainCurve') ? '?' : 'C');
/** Yazılan açma eğrisi: çizimde bulunamadıysa '?', yoksa alan boşken hesabın kullandığı değer */
export const curveShown = (o, d = 'B') => o?.curve || (lacks(o, 'curve') ? '?' : d);

/** Yazılan KAK tipi (boşken A); k: 'rcdType' | 'mainRcdType' */
export const rcdTypeShown = (o, k = 'rcdType') => o?.[k] || (lacks(o, k) ? '?' : 'A');
/** Yazılan KAK anma kaçak akımı (boşken 30 mA) */
export const idnShown = (o) => (+o?.rcdIdn > 0 ? +o.rcdIdn : lacks(o, 'rcdIdn') ? '?' : 30);

/**
 * Panonun çizimden okunan değerleri ve çizimde bulunamayıp hâlâ boş duranlar.
 * notes: {no: devre no | null pano | '→' besleme, k, v, text, conf, confirmed?, edited?, at?, space?, file, date}; sonradan değiştirilen değer listeden düşer
 * @returns {{notes: object[], lack: {no, k}[]}}
 */
export function readNotes(pn) {
  const notes = [], lack = [];
  for (const [no, o] of [[null, pn], ['→', pn?.feeder], ...(pn?.circuits || []).map((c) => [String(c.no), c])]) {
    const R = o?.read;
    if (!R || typeof R !== 'object') continue;
    for (const [k, q] of Object.entries(R.fields || {})) if (q && o[k] === q.v) notes.push({ no, k, ...q, file: R.file || '', date: R.date || '' });
    for (const k of Array.isArray(R.lack) ? R.lack : []) if (lacks(o, k)) lack.push({ no, k });
  }
  return { notes, lack };
}
