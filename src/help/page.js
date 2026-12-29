// Yardım sayfası: docs/features belgelerinin kullanıcı metni (tools/build-help-index.mjs helpPages) yardim/<ad>.md dosyasından istenince alınır,
// h() ile çizilir. Metinden HTML üretilmez: etiket gibi görünen yazı yazı olarak kalır. DOM'suz ayrıştırma: parsePage.
import { foldText } from '../agent/tools/help.js';

/** Başlık bağlantısı (tools/build-help-index.mjs slug ile aynı; girdi düz metin) */
export const pageSlug = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/g, '-');

const INLINE = /(`+)(.+?)\1|\[([^\]\n]+)\]\(([^)\s]*)\)|\*\*(.+?)\*\*|(?<![\w*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\w*])/s;
/** Satır içi biçim → [{t: 'text'|'code'|'b'|'i'|'link', s, to?, c?}] */
export function parseInline(text) {
  const out = [];
  let s = String(text);
  for (let m; s && (m = INLINE.exec(s)); s = s.slice(m.index + m[0].length)) {
    if (m.index) out.push({ t: 'text', s: s.slice(0, m.index) });
    if (m[1]) out.push({ t: 'code', s: m[2].trim() });
    else if (m[3] != null) out.push({ t: 'link', to: m[4], c: parseInline(m[3]) });
    else out.push({ t: m[5] != null ? 'b' : 'i', c: parseInline(m[5] ?? m[6]) });
  }
  if (s) out.push({ t: 'text', s });
  return out;
}
export const plain = (list) => list.map((x) => (x.c ? plain(x.c) : x.s)).join('');

const LIST = /^(\s*)(?:([-*+])|(\d+)[.)])\s+(.*)$/, RULE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const cells = (l) => l.trim().replace(/^\|/, '').replace(/(?<!\\)\|\s*$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
/** Markdown → [{t: 'h', n, s} | {t: 'p', s} | {t: 'code', s} | {t: 'table', head, rows} | {t: 'list', ordered, start, items: [{s, sub: blok[]}]}] */
export function parsePage(md) {
  const L = String(md).replace(/\r\n?/g, '\n').replace(/<!--[^]*?-->/g, '').split('\n');
  const list = (i, ind) => {
    const m0 = LIST.exec(L[i]), items = [], ordered = !!m0[3];
    while (i < L.length) {
      const l = L[i], m = LIST.exec(l);
      if (!l.trim()) { // boş satırdan sonra aynı listenin maddesi ya da maddenin girintili devamı gelirse liste sürer
        const n = LIST.exec(L[i + 1] || '');
        if (n ? n[1].length >= ind && (n[1].length > ind || !!n[3] === ordered) : /^\s{2,}\S/.test(L[i + 1] || '') && !/^\s*(?:\||```)/.test(L[i + 1])) { i++; continue; }
        break;
      }
      if (m && m[1].length > ind + 1) { const r = list(i, m[1].length); items.at(-1).sub.push(r.b); i = r.i; continue; }
      if (m && (m[1].length < ind || !!m[3] !== ordered)) break;
      if (m) { items.push({ s: m[4], sub: [] }); i++; continue; }
      if (/^(?:#{1,6}\s|\s*\||\s*```)/.test(l)) break;
      items.at(-1).s += ' ' + l.trim(); i++;
    }
    return { i, b: { t: 'list', ordered, start: +m0[3] || 1, items } };
  };
  const out = [];
  for (let i = 0; i < L.length;) {
    const l = L[i], h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l), f = /^\s*(```|~~~)/.exec(l);
    if (!l.trim()) i++;
    else if (h) { out.push({ t: 'h', n: h[1].length, s: h[2] }); i++; }
    else if (f) { const b = []; for (i++; i < L.length && !L[i].trim().startsWith(f[1]); i++) b.push(L[i]); i++; out.push({ t: 'code', s: b.join('\n') }); }
    else if (/^\s*\|/.test(l)) {
      const rows = []; let head = null;
      for (; i < L.length && /^\s*\|/.test(L[i]); i++) { if (RULE.test(L[i])) { if (rows.length === 1 && !head) head = rows.pop(); } else rows.push(cells(L[i])); }
      out.push({ t: 'table', head, rows });
    } else if (LIST.test(l)) { const r = list(i, LIST.exec(l)[1].length); out.push(r.b); i = r.i; }
    else if (/^\s*(?:-{3,}|\*{3,})\s*$/.test(l)) i++;
    else {
      const b = [];
      do b.push(L[i++].trim().replace(/^>\s?/, '')); while (i < L.length && L[i].trim() && !/^(?:#{1,6}\s|\s*\||\s*```)/.test(L[i]) && !LIST.test(L[i]));
      out.push({ t: 'p', s: b.join(' ') });
    }
  }
  return out;
}

/**
 * Sayfayı çizer. go(ad): "ad" sayfasına gider; has(ad) yanlışsa bağlantı düz yazı kalır (programda bulunmayan sayfa, dış adres).
 * @returns {{nodes: Node[], parts: {el, text: string}[], anchors: Map<string, Node>, title: string}} parts: sayfada arama birimleri
 */
export function renderPage(h, md, { go, has }) {
  const parts = [], anchors = new Map();
  let title = '';
  const inl = (s) => parseInline(s).map(function draw(x) {
    if (x.t === 'text') return x.s;
    if (x.t === 'code') return h('code', {}, x.s);
    const c = x.c.map(draw);
    if (x.t !== 'link') return h(x.t, {}, ...c);
    const to = /^#([\w-]+)$/.exec(x.to)?.[1];
    return to && has(to) ? h('a', { href: '#', onclick: (e) => { e.preventDefault(); go(to); } }, ...c) : h('span', {}, ...c);
  });
  const part = (tag, s, a = {}, kids = null) => { const el = h(tag, a, ...(kids || inl(s))); parts.push({ el, text: foldText(plain(parseInline(s))) }); return el; };
  const block = (b) => {
    if (b.t === 'h') {
      const s = plain(parseInline(b.s)), el = part(b.n === 1 ? 'h2' : b.n === 2 ? 'h3' : 'h4', b.s), k = pageSlug(s);
      if (b.n === 1 && !title) title = s; else if (!anchors.has(k)) anchors.set(k, el);
      return el;
    }
    if (b.t === 'p') return part('p', b.s);
    if (b.t === 'code') { const el = h('pre', {}, b.s); parts.push({ el, text: foldText(b.s) }); return el; }
    if (b.t === 'list') return h(b.ordered ? 'ol' : 'ul', b.ordered && b.start > 1 ? { start: String(b.start) } : {}, ...b.items.map((x) => h('li', {}, part('span', x.s), ...x.sub.map(block))));
    const row = (r, tag) => part('tr', r.join(' · '), {}, r.map((c) => h(tag, {}, ...inl(c))));
    return h('table', {}, ...(b.head ? [row(b.head, 'th')] : []), ...b.rows.map((r) => row(r, 'td')));
  };
  const nodes = parsePage(md).map(block);
  return { nodes, parts, anchors, title };
}

const cache = new Map();
/** Sayfanın metni; dosyalar derlemede yardim/ klasörüne yazılır (tools/vite-help-pages.mjs) */
export async function loadPage(name, get = fetch) {
  if (!/^[\w-]+$/.test(name)) throw new Error(name);
  if (!cache.has(name)) {
    const r = await get(`./yardim/${name}.md`), s = r.ok ? await r.text() : '';
    if (!s.startsWith('# ')) throw new Error(`yardim/${name}.md: ${r.status}`); // sunucu bulunmayan dosya için ana sayfayı döndürebilir
    cache.set(name, s);
  }
  return cache.get(name);
}
