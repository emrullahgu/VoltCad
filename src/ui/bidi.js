// Sağdan sola arayüzde (Arapça) sayı, birim ve bağıntıların yönünü ayırır: "Ze = 0,35 Ω" cümle içinde bölünüp yer değiştirmez.
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/, LTR_RUN = /[^\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\u2066-\u2069]+/g;
const LRI = '\u2066', PDI = '\u2069', OPEN = '([', CLOSE = ')]';

/** Parçayı eşi olmayan ayraçlardan ve çoklu boşluktan böler; harf ya da rakam taşıyan her parça yalıtılır */
function wrap(run) {
  const cut = new Set(), st = [];
  [...run].forEach((c, i) => { if (OPEN.includes(c)) st.push(i); else if (CLOSE.includes(c)) { if (st.length) st.pop(); else cut.add(i); } });
  st.forEach((i) => cut.add(i));
  let out = '', cur = '';
  const flush = () => {
    const m = /^([\s:;,.،؛—–·-]*)([^]*?)([\s:;,.،؛—–·]*)$/.exec(cur);
    out += /[\p{L}\p{N}]/u.test(m[2]) ? m[1] + LRI + m[2] + PDI + m[3] : cur;
    cur = '';
  };
  [...run].forEach((c, i, a) => {
    if (cut.has(i)) { flush(); out += c; } else if (c === ' ' && (a[i + 1] === ' ' || a[i - 1] === ' ')) { flush(); out += c; } else cur += c;
  });
  flush();
  return out;
}
/** Metin (saf): Arapça/İbranice harf içeriyorsa soldan sağa parçalar yalıtılır */
export const isolateText = (s) => (RTL.test(s) ? s.replace(LTR_RUN, wrap) : s);

/** İpucu (title) metni: yön özniteliği alamaz, her satır kendi yalıtımını taşır */
export const isolateTitle = (s) => String(s).split('\n').map((l) => (l.includes(LRI) ? l : RTL.test(l) ? isolateText(l) : /[\p{L}\p{N}]/u.test(l) ? LRI + l + PDI : l)).join('\n');

/** "… %e = " + değer: sondaki simge, eşittir ve değer tek yön kutusunda kalır → [önceki metin, öğe] */
export function valueGroup(h, label, ...val) {
  const m = /^([^]*?)(\S+\s*=\s*)$/.exec(label);
  return m ? [m[1], h('span', { dir: 'ltr' }, m[2], ...val)] : [label, ...val];
}

/** Öğedeki metin düğümleri (yalnız sayfa sağdan solaysa) */
export function isolateLtr(root, rtl = typeof document !== 'undefined' && document.documentElement?.dir === 'rtl') {
  if (!rtl || !root) return;
  for (const n of [...root.childNodes]) {
    if (n.nodeType === 1 && n.getAttribute?.('title')) n.setAttribute('title', isolateTitle(n.getAttribute('title')));
    if (n.nodeType === 3) { const s = isolateText(n.data); if (s !== n.data) n.data = s; } else if (n.nodeType === 1) {
      // yalnız sayı / bağıntı taşıyan öğe kendi yönünü alır
      if (!RTL.test(n.textContent) && /[\p{L}\p{N}]/u.test(n.textContent)) {
        n.setAttribute('dir', 'ltr'); if (n.tagName === 'DIV' || n.tagName === 'P') n.style.textAlign = 'right';
      } else isolateLtr(n, rtl);
    }
  }
}
