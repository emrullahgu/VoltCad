// SPDX-License-Identifier: GPL-3.0-or-later
/** %< ile başlayan iç içe alanın sonu. Kapanış yoksa -1. */
export function fieldEnd(s, k) {
  let depth = 0;
  for (let j = k; j < s.length - 1; j++) {
    if (s[j] === '%' && s[j + 1] === '<') { depth++; j++; }
    else if (s[j] === '>' && s[j + 1] === '%') { depth--; j++; if (depth === 0) return j + 1; }
  }
  return -1;
}
