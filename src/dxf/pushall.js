// Büyük dizi ekleme: a.push(...b) ve a.splice(i, n, ...b) yaklaşık 120 bin öğede yığını taşırır (RangeError) ve kayıt düşer.
/** src'yi dst'nin sonuna ekler */
export const pushAll = (dst, src) => { for (let i = 0; i < src.length; i++) dst.push(src[i]); };
/** src'yi P'nin at konumuna ekler */
export const insertAll = (P, at, src) => { const tail = P.splice(at); pushAll(P, src); pushAll(P, tail); };
