// LibreDWG'nin DXF okuyucusu 4096 bayttan uzun satırı ikiye böler: grup kodu / değer sırası kayar, o satırdan sonraki BÜTÜN varlıklar
// sessizce kaybolur. Uzun değerler okumadan önce kısa bir işaretle değiştirilir, okunan veride geri konur. Saf JS, DOM yok.
import { codepageLabel } from '../dxfpass.js';

const LIMIT = 4000;
const MARK = /~VCUZUN(\d+)~/g;
/** LibreDWG'nin metin çözümü: \U+XXXX ve ^J / ^M / ^I denetim karakterleri */
const decode = (s) => s.replace(/\\U\+([0-9a-f]{4})/gi, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\^([JMI ])/g, (m, c) => ({ J: '\n', M: '\r', I: '\t', ' ': '^' })[c]);

/** @returns {{buffer, long: string[]}} uzun satır yoksa aynı tampon ve boş dizi */
export function shortenLines(buffer) {
  const u = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer), cuts = [];
  for (let p = 0; p + LIMIT < u.length;) {
    const nl = u.lastIndexOf(10, p + LIMIT);
    if (nl >= p) { p = nl + 1; continue; }
    let e = u.indexOf(10, p + LIMIT); if (e < 0) e = u.length;
    cuts.push([p, u[e - 1] === 13 ? e - 1 : e]);
    p = e + 1;
  }
  let head = ''; for (let i = 0, n = Math.min(u.length, 65536); i < n; i++) head += String.fromCharCode(u[i]);
  if (!cuts.length || head.startsWith('AutoCAD Binary DXF')) return { buffer, long: [] };
  let dec;
  try { dec = new TextDecoder(codepageLabel(/\$DWGCODEPAGE\s*\r?\n\s*3\s*\r?\n\s*(\S+)/.exec(head)?.[1] || '')); } catch { dec = new TextDecoder('windows-1252'); }
  const long = [], out = new Uint8Array(u.length);
  let p = 0, o = 0;
  for (const [a, b] of cuts) {
    out.set(u.subarray(p, a), o); o += a - p;
    for (const c of `~VCUZUN${long.length}~`) out[o++] = c.charCodeAt(0);
    long.push(decode(dec.decode(u.subarray(a, b)))); p = b;
  }
  out.set(u.subarray(p), o); o += u.length - p;
  return { buffer: out.slice(0, o), long };
}

/** Okunan verideki işaretleri özgün metinle değiştir (yerinde) */
export function restoreLines(root, long) {
  if (!long.length) return;
  const seen = new Set(), stack = [root];
  while (stack.length) {
    const x = stack.pop();
    if (!x || typeof x !== 'object' || ArrayBuffer.isView(x) || seen.has(x)) continue;
    seen.add(x);
    for (const k of Object.keys(x)) {
      const v = x[k];
      if (typeof v === 'string') { if (v.includes('~VCUZUN')) x[k] = v.replace(MARK, (m, n) => long[n] ?? m); } else if (v && typeof v === 'object') stack.push(v);
    }
  }
}
