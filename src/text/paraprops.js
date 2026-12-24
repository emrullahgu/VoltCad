// MTEXT paragraf özellikleri (\pi…,l…,r…,q…,t…,b…,a…,s…;): girinti, sekme durakları, aralık. Saf modül.
// Değerler nesnenin yazı yüksekliğinin katıdır (1 = bir yazı yüksekliği). Belge: docs/features/text-editor.md
// SPDX-License-Identifier: GPL-3.0-or-later

export const DEFAULT_TAB = 4;
export const NO_PARA = Object.freeze({ i: 0, l: 0, r: 0, t: Object.freeze([]), b: 0, a: 0, s: null });
/** Önceki paragrafın özellikleri + bu paragrafın kodları → geçerli özellikler (kod yoksa öncekiler sürer) */
export function paraProps(prev, pp) {
  let o = prev || NO_PARA;
  for (const m of String(pp || '').matchAll(/\\p([^;]*);/g)) {
    o = { ...o };
    const parts = m[1].split(',');
    for (let k = 0; k < parts.length; k++) {
      const p = parts[k].trim().replace(/^x/, '');
      const c = p[0], v = p.slice(1);
      if (c === 't') { // t[c|r|d]değer,değer,… : sonraki başlıksız parçalar da duraktır
        const t = [], add = (s) => { const q = /^([crd]?)(-?[\d.]+)/.exec(s); if (q && +q[2] > 0) t.push({ at: +q[2], k: q[1] || 'l' }); };
        add(v);
        while (k + 1 < parts.length && /^\s*[crd]?-?[\d.]/.test(parts[k + 1])) add(parts[++k].trim());
        o.t = t.sort((a, b) => a.at - b.at);
      } else if ('ilrba'.includes(c)) { if (v === '*') o[c] = 0; else if (Number.isFinite(parseFloat(v))) o[c] = parseFloat(v); }
      else if (c === 's') { const q = /^([meax]?)([\d.]+)?/.exec(v); o.s = q && q[2] ? { k: q[1] || 'm', v: +q[2] } : null; }
    }
  }
  return o;
}
/** Paragraf kodlarına girinti / sekme yazar; hizalama ve öteki kodlar korunur. ind: {i,l,t:[…]} ya da null (kaldır) */
export function setIndent(pp, ind) {
  const keep = [];
  for (const m of String(pp || '').matchAll(/\\p([^;]*);/g)) {
    const parts = m[1].split(',');
    for (let k = 0; k < parts.length; k++) {
      const p = parts[k].trim().replace(/^x/, '');
      if (p[0] === 't') { while (k + 1 < parts.length && /^\s*[crd]?-?[\d.]/.test(parts[k + 1])) k++; continue; }
      if (p[0] === 'i' || p[0] === 'l' || !p) continue;
      keep.push(p);
    }
  }
  const x = ind || { i: 0, l: 0, t: [] };
  return `\\px${[`i${x.i}`, `l${x.l}`, ...keep, x.t.length ? `t${x.t.join(',')}` : 'tz'].join(',')};`;
}
/** Madde imi paragrafı: im 0'da, metin l girintisinde */
export const LIST_INDENT = Object.freeze({ i: -1.5, l: 1.5, t: Object.freeze([1.5]) });
const LIST_RE = /^(?:•|\d+[.)]|[A-Za-zÇĞİÖŞÜçğıöşü][.)])\t/;
export const listMark = (s) => LIST_RE.exec(String(s || ''))?.[0] || '';
/** Sıradaki madde: '3.\t' → '4.\t', '•\t' → '•\t', 'b)\t' → 'c)\t' */
export function nextMark(m) {
  const n = /^(\d+)([.)]\t)$/.exec(m);
  if (n) return `${+n[1] + 1}${n[2]}`;
  const a = /^([A-Ya-y])([.)]\t)$/.exec(m);
  return a ? String.fromCharCode(a[1].charCodeAt(0) + 1) + a[2] : m;
}
