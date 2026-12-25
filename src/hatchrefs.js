// Tarama ilişkileri: geometri modüllerini yüklemeden sınır başvurularını denetle.
// SPDX-License-Identifier: GPL-3.0-or-later

/** İlişkisi kaldırılmış kopya (tarama yerinde kalır) */
export function dropAssoc(e) {
  const x = structuredClone(e);
  delete x._hassoc; delete x._hsrc;
  x.associativity = 0;
  return x;
}

/** Taramanın sınırını oluşturan nesnelerin UID'leri (a.t: yazı adaları — sınır değildir) */
export const assocUids = (a) => (a ? (a.p ? [a.p] : [...(a.o || []), ...(a.b || [])]) : []);
