// Tablo stili yöneticisi (TABLESTYLE). Pencere stillerin kopyası üzerinde çalışır; Tamam tek geri alma adımıdır (src/table/hooks.js applyTableStyles).
import { t, tc } from '../i18n.js';
import { defaultTableStyle, normalizeTableStyle, STYLE_BORDERS, newTable, setText, edgeStyle, cellFormat, nRows, nCols, covered, cellPlain, cellAt } from '../table/model.js';
import { cellRect, tableWidth, tableHeight } from '../table/geom.js';
import { alignNames, colorSelect, option, LWS, lwLabel } from './tableeditor.js';
import { enterRuns } from './dialogs.js';
import { keepFocus } from './keepfocus.js';

const up = (s) => String(s ?? '').trim().toUpperCase();
const NS = 'http://www.w3.org/2000/svg';
const el = (n, a, txt) => { const e = document.createElementNS(NS, n); for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v)); if (txt != null) e.textContent = txt; return e; };
const ACI = { 1: '#ff0000', 2: '#ffff00', 3: '#00ff00', 4: '#00ffff', 5: '#0000ff', 6: '#ff00ff', 8: '#808080', 9: '#c0c0c0' };
const css = (c, d) => (typeof c === 'string' ? c : ACI[c] || d);

/** Örnek tablo (stilin görünümü) */
export function stylePreview(S) {
  const T = newTable({ rows: 5, cols: 3, st: S, colW: Math.max(S.data.h, 1e-6) * 9 });
  let r = 0;
  if (!S.nt) setText(T, r++, 0, t('Başlık'));
  if (!S.nh) { for (let c = 0; c < 3; c++) setText(T, r, c, t('Sütun')); r++; }
  for (; r < 5; r++) for (let c = 0; c < 3; c++) setText(T, r, c, t('Veri'));
  const W = tableWidth(T), H = tableHeight(T), sg = S.up ? -1 : 1, svg = el('svg', { viewBox: `${-W * 0.03} ${S.up ? -H * 1.05 : -H * 0.05} ${W * 1.06} ${H * 1.1}`, role: 'img', 'aria-label': t('Stil önizlemesi') });
  for (let i = 0; i < nRows(T); i++) for (let c = 0; c < nCols(T); c++) {
    if (covered(T, i, c)) continue;
    const m = cellAt(T, i, c)?.ms || [1, 1], q = cellFormat(T, S, i, c), a = cellRect(T, i, c), x1 = a.x1, x2 = a.x2, y1 = -Math.max(a.y1, a.y2), y2 = -Math.min(a.y1, a.y2);
    if (q.bg) svg.append(el('rect', { x: x1, y: y1, width: x2 - x1, height: y2 - y1, fill: css(q.bg, '#888') }));
    const hz = (q.al - 1) % 3, vt = Math.floor((q.al - 1) / 3), tx = hz === 0 ? x1 + S.hm : hz === 1 ? (x1 + x2) / 2 : x2 - S.hm, ty = vt === 0 ? y1 + S.vm + q.h : vt === 1 ? (y1 + y2) / 2 + q.h / 2 : y2 - S.vm;
    svg.append(el('text', { x: tx, y: ty, 'font-size': q.h * 1.35, 'text-anchor': ['start', 'middle', 'end'][hz], fill: css(q.c, 'currentColor') }, cellPlain(cellAt(T, i, c))));
    const L = (s, p) => { const b = edgeStyle(T, S, s === 'b' ? i + m[0] - 1 : i, s === 'r' ? c + m[1] - 1 : c, s); if (b.v) svg.append(el('line', { ...p, stroke: css(b.c, 'currentColor'), 'stroke-width': b.w > 35 ? 3 : 1, 'vector-effect': 'non-scaling-stroke' })); };
    const topS = sg > 0 ? 't' : 'b', botS = sg > 0 ? 'b' : 't';
    L(topS, { x1, y1, x2, y2: y1 }); L(botS, { x1, y1: y2, x2, y2 }); L('l', { x1, y1, x2: x1, y2 }); L('r', { x1: x2, y1, x2, y2 });
  }
  return svg;
}

/** @param {{cur, tbl}} src  @returns {Promise<{cur, tbl, ren: Map}|null>} */
export function openTableStyles(H, src, { textStyles = ['Standard'], used = new Set(), fmt = String, k = 1 } = {}) {
  const { h } = H;
  return H.openDlg((f, resolve, close) => {
    const D = structuredClone(src), from = new Map(Object.keys(D.tbl).map((n) => [n, n])); // geçerli ad → belgedeki ad
    let sel = D.cur in D.tbl ? D.cur : Object.keys(D.tbl)[0], cls = 'data';
    const list = h('select', { size: '10', 'aria-label': t('Tablo stilleri') }), side = h('div', {}), msg = h('div', { class: 'tbl-msg', role: 'status' }), say = (s = '', bad = true) => { msg.textContent = s; msg.classList.toggle('bad', bad && !!s); };
    const name = h('input', { type: 'text', maxlength: '255', 'aria-label': t('Stil adı') });
    const newName = () => { const n = name.value.trim(); if (!n) say(t('Stil adı yazın')); else if (/[<>/\\":;?*|,=`]/.test(n)) say(t('Ad şu karakterleri içeremez: < > / \\ " : ; ? * | , = `')); else if (Object.keys(D.tbl).some((x) => up(x) === up(n))) say(t('Bu adda stil var')); else return n; name.focus(); return null; };
    list.onchange = () => { sel = list.value; say(); draw(); };
    const S = () => D.tbl[sel], keep = keepFocus(f), redraw = () => keep(draw), set = (fn) => { fn(S()); redraw(); };
    const num = (label, v, run) => { const i = h('input', { type: 'number', step: 'any', min: '0', value: fmt(v) }); i.onchange = () => { if (i.value !== '' && +i.value >= 0) run(+i.value); else redraw(); }; return h('label', {}, label, i); };
    const pick = (label, opts, cur, run) => { const s = h('select', {}, ...opts.map(([v, l]) => option(h, v, l, cur))); s.onchange = () => run(s.value); return h('label', {}, label, s); };
    const check = (label, v, run) => { const i = h('input', { type: 'checkbox', ...(v ? { checked: true } : {}) }); i.onchange = () => run(i.checked); return h('label', { class: 'chk' }, i, label); };
    const BN = { top: t('Üst'), inH: t('Yatay iç'), bottom: t('Alt'), left: tc('hizalama', 'Sol'), inV: t('Dikey iç'), right: tc('hizalama', 'Sağ') };
    function draw() {
      list.replaceChildren(...Object.keys(D.tbl).sort((a, b) => a.localeCompare(b)).map((n) => option(h, n, (n === D.cur ? '• ' : '') + n, sel)));
      name.value = sel;
      const s = S(), c = s[cls];
      side.replaceChildren(stylePreview(s),
        h('div', { class: 'cls' }, num(t('Yatay hücre boşluğu'), s.hm, (v) => set((z) => { z.hm = v; })), num(t('Dikey hücre boşluğu'), s.vm, (v) => set((z) => { z.vm = v; })), pick(t('Tablo yönü'), [[0, t('Aşağı')], [1, t('Yukarı')]], s.up, (v) => set((z) => { z.up = +v; })),
          check(t('Üst başlık satırı yok'), s.nt, (v) => set((z) => { z.nt = v ? 1 : 0; })), check(t('Sütun başlıkları yok'), s.nh, (v) => set((z) => { z.nh = v ? 1 : 0; }))),
        h('div', { class: 'cls' }, pick(t('Hücre türü'), [['data', t('Veri')], ['header', t('Sütun başlığı')], ['title', t('Başlık')]], cls, (v) => { cls = v; redraw(); }),
          pick(t('Yazı stili'), [...new Set([...textStyles, c.st])].map((n) => [n, n]), c.st, (v) => set((z) => { z[cls].st = v; })), num(t('Yazı yüksekliği'), c.h, (v) => { if (v > 0) set((z) => { z[cls].h = v; }); else redraw(); }),
          pick(t('Hizalama'), alignNames().map((a, i) => [i + 1, a]), c.al, (v) => set((z) => { z[cls].al = +v; })),
          h('label', {}, t('Yazı rengi'), colorSelect(h, c.c, (v) => set((z) => { z[cls].c = v; }))), h('label', {}, t('Zemin rengi'), colorSelect(h, c.bg, (v) => set((z) => { z[cls].bg = v; }), { none: [0, t('Yok')] }))),
        h('div', { class: 'cls' }, ...STYLE_BORDERS.map((b) => { const q = c.b[b]; return h('div', { class: 'tbl-bar' }, check(BN[b], q.v, (v) => set((z) => { z[cls].b[b].v = v ? 1 : 0; })), pick('', LWS.map((w) => [w, lwLabel(w)]), q.w, (v) => set((z) => { z[cls].b[b].w = +v; })), colorSelect(h, q.c, (v) => set((z) => { z[cls].b[b].c = v; }))); })));
    }
    let bNew = null;
    const B = (l, run) => h('button', { class: 'btn', type: 'button', onclick: () => { say(); run(); } }, l);
    f.classList.add('tbl-form');
    f.addEventListener('submit', (e) => e.preventDefault());
    f.append(h('h2', {}, t('Tablo stilleri')), h('div', { class: 'tbl-sty' }, h('div', { class: 'list' }, list, h('label', {}, t('Stil adı'), name),
      bNew = B(t('Yeni'), () => { const n = newName(); if (!n) return; D.tbl[n] = normalizeTableStyle(S() || defaultTableStyle(n, k), n); sel = n; draw(); }),
      B(t('Yeniden adlandır'), () => { if (up(name.value) === up(sel) && name.value.trim() !== sel && name.value.trim()) { /* yalnız harf büyüklüğü */ } else if (!newName()) return; const n = name.value.trim(), o = from.get(sel); D.tbl[n] = { ...S(), name: n }; delete D.tbl[sel]; from.delete(sel); if (o) from.set(n, o); if (D.cur === sel) D.cur = n; sel = n; draw(); }),
      B(t('Geçerli yap'), () => { D.cur = sel; draw(); }),
      B(t('Sil'), () => { if (Object.keys(D.tbl).length < 2) { say(t('Son stil silinemez')); return; } if (used.has(up(from.get(sel)))) { say(t('Stil bir tabloda kullanılıyor; silinemez')); return; } if (D.cur === sel) { say(t('Geçerli stil silinemez')); return; } delete D.tbl[sel]; from.delete(sel); sel = D.cur; draw(); })), side), msg,
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
      h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ cur: D.cur, tbl: D.tbl, ren: new Map([...from].filter(([n, o]) => n !== o).map(([n, o]) => [o, n])) }); close(); } }, t('Tamam'))));
    enterRuns(() => bNew.click(), name);
    draw();
  });
}
