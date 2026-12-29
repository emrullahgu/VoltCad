// VoltCAD — koordinat ızgaralarının ortak yardımcıları (netgraph.js, schemnet.js)

/**
 * Koordinatın gösterilebildiği adıma göre en küçük anlamlı tolerans (4 adım): bundan küçük toleransla aynı nokta iki ayrı nokta görünür ve
 * koordinat / tolerans dizini 2^53'ü aşar (dizin + 1 aynı sayı kalır). Döngüler ayrıca adım sayar, dizini artırmaz: her koordinatta biter.
 */
export const coordTol = (maxAbs) => (Number.isFinite(maxAbs) ? maxAbs * 2 ** -50 : 0);
/** [i0, i1] hücreleri */
export function* cellRange(i0, i1) { for (let a = 0, n = i1 - i0; a <= n; a++) yield i0 + a; }
