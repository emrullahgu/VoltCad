// Betik / LISP (command …): motorun kısa yolu yalnız düz çizimi bilir (LINE noktalar, CIRCLE merkez yarıçap …). Seçenek
// kullanılan satır düzenleyicinin gerçek komutuna yönlendirilir (src/ext/actrec.js driveCommand): istem sırası, seçenekler ve
// varsayılanlar yazılan komutla aynı olur. Karar yalnız sıradaki belirteçlere bakılarak, hiçbiri tüketilmeden verilir.
import { parseCoord } from './coord.js';

const WORD = /^[_.]*[a-zçğıöşü]/i; // anahtar sözcük ("C", "_CLOSE", "yaRıçap")
const DIGIT_KW = /^_?[23][PN]$/i;  // CIRCLE 3P / 2P
const word = (v) => typeof v === 'string' && (WORD.test(v) || DIGIT_KW.test(v)) && !/[,<]/.test(v);
const FULL = { L: 'LINE', PL: 'PLINE', C: 'CIRCLE', A: 'ARC', REC: 'RECTANG', RECTANGLE: 'RECTANG', POL: 'POLYGON', DLI: 'DIMLINEAR', DAL: 'DIMALIGNED', RO: 'ROTATE', SC: 'SCALE', Z: 'ZOOM' };

/** n: komut adı (büyük harf, öneksiz), q: sıradaki belirteçler → düzenleyici komutuyla mı sürülmeli */
export function needsEditorCommand(n, q) {
  const has = (i) => word(q[i]);
  switch (FULL[n] || n) {
    case 'LINE': case 'PLINE': { // kısa yol: noktalar, C/K (kapat), W <baş> <son>, Enter
      const pl = (FULL[n] || n) === 'PLINE';
      if (q[0] === '') return true; // Enter: son çizgiden / yaydan sürer
      for (let i = 0; i < q.length && q[i] !== '' && q[i] !== null; i++) {
        if (!word(q[i])) continue;
        if (/^[CK]$/i.test(q[i])) return false;
        if (pl && /^W$/i.test(q[i]) && Number(q[i + 1]) === Number(q[i + 2])) { i += 2; continue; }
        return true;
      }
      return false;
    }
    case 'CIRCLE': return has(0) || (has(1) && !/^[DÇ]$/i.test(q[1]));
    case 'ARC': return q[0] === '' || has(0) || has(1) || has(2);
    case 'RECTANG': return has(0) || has(1);
    case 'POLYGON': return true; // kenar / yarıçap yönü kuralı yalnız gerçek komutta
    case 'DIMLINEAR': case 'DIMALIGNED': return true;
    case 'ZOOM': return typeof q[0] !== 'string' || !/^[_.]*(|E|EXTENTS|A|ALL|W|WINDOW)$/i.test(q[0]); // nX, nXP, C, O, P, S, köşe noktası
    default: return false;
  }
}
/** ROTATE / SCALE: taban noktasından sonra Kopya / Referans */
export const isOptionWord = word;
/** MOVE / COPY, seçimden sonra (q: baz noktası, ikinci nokta …): seçenek, Enter ile yer değiştirme ya da birden çok kopya var mı */
export function moveNeedsEditor(q, copy) {
  if (word(q[0]) || word(q[1]) || (q.length > 1 && (q[1] === '' || q[1] === null))) return true;
  if (!copy) return false;
  // ikinci noktadan sonraki sözcük yeni komut olabilir (sondaki Enter'ı yazılmamış eski betikler): yalnız nokta kopyayı sürdürür
  return Array.isArray(q[2]) || (typeof q[2] === 'string' && !!parseCoord(q[2]));
}
