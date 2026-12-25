// Ölçü stili iletişim kutusunun sekmeleri (Çizgiler / Simgeler ve oklar / Yazı / Sığdırma / Birincil birim / İkinci birim /
// Toleranslar) ve canlı önizleme. Kullanan: src/ext/dimstyle.js · Belge: docs/features/dimstyle.md
// SPDX-License-Identifier: GPL-3.0-or-later
import { t } from '../i18n.js';
import { DS_VARS, normVar, propsFromStyle } from '../dimstyle.js';
import { ARROWS } from '../dim/vars.js';
import { tess, I, primsBBox } from '../geometry.js';

const LW = [-2, -1, -3, 0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
/** Sayı değişkenlerinin seçenek adları */
export const CHOICES = () => ({
  DIMTAD: [[0, t('Ortalı (çizgiyi böler)')], [1, t('Çizginin üstünde')], [2, t('Dış tarafta')], [3, 'JIS'], [4, t('Çizginin altında')]],
  DIMJUST: [[0, t('Ortada')], [1, t('1. uzatma çizgisinin yanında')], [2, t('2. uzatma çizgisinin yanında')], [3, t('1. uzatma çizgisinin üstünde')], [4, t('2. uzatma çizgisinin üstünde')]],
  DIMTFILL: [[0, t('Yok')], [1, t('Çizim zemini')], [2, t('Renk')]],
  DIMARCSYM: [[0, t('Yazının önünde')], [1, t('Yazının üstünde')], [2, t('Yok')]],
  DIMATFIT: [[3, t('En uygun olan')], [1, t('Önce oklar')], [2, t('Önce yazı')], [0, t('Yazı ve oklar birlikte')]],
  DIMTMOVE: [[0, t('Ölçü çizgisi de taşınır')], [1, t('Kılavuz çizgisi eklenir')], [2, t('Yalnız yazı taşınır')]],
  DIMLUNIT: [[2, t('Ondalık')], [1, t('Bilimsel')], [3, t('Mühendislik')], [4, t('Mimari')], [5, t('Kesirli')], [6, t('Windows masaüstü')]],
  DIMALTU: [[2, t('Ondalık')], [1, t('Bilimsel')], [3, t('Mühendislik')], [4, t('Mimari (yığılı)')], [5, t('Kesirli (yığılı)')], [6, t('Mimari')], [7, t('Kesirli')], [8, t('Windows masaüstü')]],
  DIMFRAC: [[0, t('Yatay')], [1, t('Çapraz')], [2, t('Yığılmamış')]],
  DIMAUNIT: [[0, t('Ondalık derece')], [1, t('Derece / dakika / saniye')], [2, t('Grad')], [3, t('Radyan')]],
  DIMTOLJ: [[0, t('Alt')], [1, t('Orta')], [2, t('Üst')]],
});
export const TABS = () => [
  ['lines', t('Çizgiler'), ['DIMCLRD', 'DIMLWD', 'DIMDLE', 'DIMDLI', 'DIMSD1', 'DIMSD2', '-', 'DIMCLRE', 'DIMLWE', 'DIMEXE', 'DIMEXO', 'DIMSE1', 'DIMSE2', 'DIMFXLON', 'DIMFXL']],
  ['arrows', t('Simgeler ve oklar'), ['DIMBLK', 'DIMSAH', 'DIMBLK1', 'DIMBLK2', 'DIMLDRBLK', 'DIMASZ', 'DIMTSZ', '-', 'DIMCEN', 'DIMARCSYM', 'DIMJOGANG']],
  ['text', t('Yazı'), ['DIMTXSTY', 'DIMTXT', 'DIMCLRT', 'DIMTFILL', 'DIMTFILLCLR', '-', 'DIMTAD', 'DIMJUST', 'DIMGAP', 'DIMTVP', 'DIMTIH', 'DIMTOH']],
  ['fit', t('Sığdırma'), ['DIMATFIT', 'DIMTIX', 'DIMSOXD', 'DIMTMOVE', 'DIMTOFL', 'DIMUPT', '-', 'DIMSCALE']],
  ['primary', t('Birincil birim'), ['DIMLUNIT', 'DIMDEC', 'DIMFRAC', 'DIMDSEP', 'DIMRND', 'DIMPOST', 'DIMLFAC', 'DIMZIN', '-', 'DIMAUNIT', 'DIMADEC', 'DIMAZIN']],
  ['alt', t('İkinci birim'), ['DIMALT', 'DIMALTU', 'DIMALTD', 'DIMALTF', 'DIMALTRND', 'DIMAPOST', 'DIMALTZ']],
  ['tol', t('Toleranslar'), ['DIMTOL', 'DIMLIM', 'DIMTP', 'DIMTM', 'DIMTDEC', 'DIMTFAC', 'DIMTOLJ', 'DIMTZIN', '-', 'DIMALTTD', 'DIMALTTZ']],
];
/** Bağlı değişkenin etkisiz olduğu durum (alan soluk gösterilir) */
export const idle = (k, s) => (/^DIMALTT/.test(k) ? !(s.DIMALT && (s.DIMTOL || s.DIMLIM)) : /^DIMALT./.test(k) || k === 'DIMAPOST' ? !s.DIMALT : /^DIMT(P|M|DEC|FAC|OLJ|ZIN)$/.test(k) ? !(s.DIMTOL || s.DIMLIM)
  : k === 'DIMFXL' ? !s.DIMFXLON : k === 'DIMBLK1' || k === 'DIMBLK2' ? !s.DIMSAH : k === 'DIMBLK' ? !!s.DIMSAH || s.DIMTSZ > 0 : k === 'DIMTFILLCLR' ? s.DIMTFILL !== 2 : k === 'DIMTVP' ? s.DIMTAD !== 0 : false);
/** DIMPOST girişi: <> yazılmamışsa yazılan sonektir */
export const postInput = (s) => (s && !String(s).includes('<>') ? `<>${s}` : String(s || ''));

/** Önizleme ölçüleri (kâğıt boyutunda, DIMSCALE uygulanmadan) */
export function previewDims(st, units = 4) {
  const p = propsFromStyle({ ...st, DIMSCALE: 1 }, { h0: 2.5, units }), P = (x, y) => ({ x, y, z: 0 }), k = Math.max(1, (p._dimTxt || 2.5) / 2.5);
  const b = { type: 'DIMENSION', _native: true, layer: '0', text: '', ...p }, s = (x, y) => P(x * k, y * k);
  return [
    { ...b, dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: s(0, 0), subDefinitionPoint2: s(42, 0), definitionPoint: s(0, -11) },
    { ...b, dimensionType: 0, rotationAngle: Math.PI / 2, subDefinitionPoint1: s(0, 0), subDefinitionPoint2: s(0, 24), definitionPoint: s(-11, 0) },
    { ...b, dimensionType: 1, subDefinitionPoint1: s(42, 0), subDefinitionPoint2: s(42, 5), definitionPoint: s(53, 0) },
    { ...b, _kind: 'rad', centerPoint: s(26, 14), arcPoint: s(26 + 13 * Math.SQRT1_2, 14 + 13 * Math.SQRT1_2), radius: 7 * k },
    { ...b, _kind: 'ang', centerPoint: s(0, 24), firstPoint: s(12, 24), arcPoint: s(10, 34), textPoint: s(14, 29) },
  ];
}
const NS = 'http://www.w3.org/2000/svg';
/** Önizlemeyi svg öğesine çizer */
export function drawPreview(svg, st, { units, blocks, styles } = {}) {
  const prims = [], ctx = { m: I, layer: null, color: null, blocks: blocks || new Map(), styles, depth: 0 }, D = previewDims(st, units);
  const k = D[0].subDefinitionPoint2.x / 42;
  const obj = [[0, 0, 42 * k, 0, 42 * k, 5 * k, 33 * k, 5 * k], [0, 0, 0, 24 * k, 12 * k, 24 * k], [0, 24 * k, 10 * k, 34 * k]];
  const c = []; for (let i = 0; i <= 48; i++) c.push(26 * k + 7 * k * Math.cos(i * Math.PI / 24), 14 * k + 7 * k * Math.sin(i * Math.PI / 24));
  obj.push(c);
  for (const e of D) try { tess(e, ctx, prims); } catch { /* geçersiz ara değer: öteki ölçüler çizilir */ }
  const bb = primsBBox([...prims, ...obj.map((pts) => ({ t: 'pl', pts }))]) || [0, 0, 42, 24], m = 2 * k;
  const el = (n, a, s) => { const x = document.createElementNS(NS, n); for (const [q, v] of Object.entries(a)) x.setAttribute(q, v); if (s != null) x.textContent = s; svg.append(x); };
  const path = (pts, z) => { let d = ''; for (let i = 0; i + 1 < pts.length; i += 2) d += `${i ? 'L' : 'M'}${pts[i].toFixed(3)} ${(-pts[i + 1]).toFixed(3)}`; return d + (z ? 'Z' : ''); };
  svg.replaceChildren();
  svg.setAttribute('viewBox', `${bb[0] - m} ${-bb[3] - m} ${bb[2] - bb[0] + 2 * m} ${bb[3] - bb[1] + 2 * m}`);
  const col = (p) => (typeof p.color === 'number' ? `#${p.color.toString(16).padStart(6, '0')}` : typeof p.color === 'string' && p.color ? p.color : 'currentColor');
  for (const pts of obj) el('path', { d: path(pts), fill: 'none', stroke: 'currentColor', 'stroke-width': 0.6 * k, opacity: 0.45 });
  for (const p of prims) {
    if (p.t === 'pl') el('path', { d: path(p.pts, p.closed), fill: 'none', stroke: p.aci ? col(p) : 'currentColor', 'stroke-width': Math.max(0.2, p.lw > 0 ? p.lw : 0) * k });
    else if (p.t === 'fill') el('path', { d: p.rings.map((r) => path(r, true)).join(''), fill: p.aci ? col(p) : 'currentColor', 'fill-rule': 'evenodd', stroke: 'none' });
    else if (p.t === 'text') el('text', { transform: `translate(${p.x} ${-p.y}) rotate(${-(p.rot || 0) * 180 / Math.PI}) scale(${p.wf || 1} 1)`, 'font-size': p.h * 1.39, 'font-family': `${p.ff ? `"${String(p.ff).replace(/"/g, '')}", ` : ''}Arial, sans-serif`, fill: p.aci ? col(p) : 'currentColor', 'text-anchor': p.ha === 'center' ? 'middle' : p.ha === 'right' ? 'end' : 'start', dy: p.va === 'middle' ? p.h / 2 : p.va === 'top' ? p.h : 0 }, p.str);
  }
}

/**
 * Sekmeler: { el, show(stil, geçersizKılmalar) }. onSet(değişken, değer) yalnız geçerli ve değişen değerle çağrılır.
 * parseNum: yerel sayı ayrıştırıcı; styles / blocks: çizimin yazı stilleri ve blok adları.
 */
export function dimStyleTabs(h, { onSet, parseNum, styles = [], blocks = [] }) {
  const CH = CHOICES(), F = {}, rows = {};
  let cur = null, ov = {}, active = 'lines';
  const opt = (v, l) => h('option', { value: String(v) }, l), sel = (o) => h('select', { style: 'width:100%' }, ...o.map(([v, l]) => opt(v, l)));
  const set = (k, v) => { const n = DS_VARS[k].kind === 'blk' || DS_VARS[k].kind === 'sty' || DS_VARS[k].kind === 'str' ? String(v ?? '') : normVar(k, v); if (n === undefined || n === cur?.[k]) { fill(k); return; } onSet(k, n); };
  const fill = (k) => { const f = F[k]; if (f && cur) f.put(cur[k]); };
  const simple = (k, el, put, get) => { el.addEventListener('change', () => set(k, get())); return { el, put }; };
  const flags = (k, bits, extra = null) => {
    const boxes = bits.map(([b, l]) => { const c = h('input', { type: 'checkbox', style: 'width:auto' }); c.addEventListener('change', go); return [b, c, h('label', { class: 'chk' }, c, ` ${l}`)]; });
    const low = extra && sel(extra); low?.addEventListener('change', go);
    function go() { set(k, boxes.reduce((s, [b, c]) => s + (c.checked ? b : 0), low ? +low.value : 0)); }
    return { el: h('div', {}, ...boxes.map((x) => x[2]), low), put: (v) => { for (const [b, c] of boxes) c.checked = !!(v & b); if (low) low.value = String(v & 3); } };
  };
  const make = (k) => {
    const d = DS_VARS[k];
    if (k === 'DIMZIN' || k === 'DIMALTZ' || k === 'DIMTZIN' || k === 'DIMALTTZ') return flags(k, [[4, t('Baştaki sıfırı yazma')], [8, t('Sondaki sıfırları yazma')]], [[0, t('0 fit ve 0 inç yazılmaz')], [1, t('0 fit ve 0 inç yazılır')], [2, t('0 fit yazılır, 0 inç yazılmaz')], [3, t('0 inç yazılır, 0 fit yazılmaz')]]);
    if (k === 'DIMAZIN') return flags(k, [[1, t('Baştaki sıfırı yazma')], [2, t('Sondaki sıfırları yazma')]]);
    if (d.kind === 'bool') { const c = h('input', { type: 'checkbox', style: 'width:auto' }); return simple(k, c, (v) => { c.checked = !!v; }, () => (c.checked ? 1 : 0)); }
    let list = CH[k];
    if (k === 'DIMDEC' || k === 'DIMADEC') list = [[-1, t('Otomatik')], ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, String(n)])];
    else if (k === 'DIMDSEP') list = [[',', t('Virgül (12,5)')], ['.', t('Nokta (12.5)')]];
    else if (d.kind === 'lw') list = LW.map((v) => [v, v === -2 ? 'ByBlock' : v === -1 ? 'ByLayer' : v === -3 ? t('Varsayılan') : `${(v / 100).toFixed(2)} mm`]);
    else if (d.kind === 'blk') list = [...Object.entries(ARROWS).map(([n, a]) => [n, a.label]), ...blocks.map((n) => [n, n])];
    else if (d.kind === 'sty') list = [['', 'Standard'], ...styles.filter((n) => !/^standard$/i.test(n)).map((n) => [n, n])];
    if (list) {
      const s = sel(list);
      return simple(k, s, (v) => { const x = String(v ?? ''); if (![...s.options].some((o) => o.value === x)) s.append(opt(x, x)); s.value = x; }, () => s.value);
    }
    if (d.kind === 'color') { const i = h('input', { type: 'text', list: 'dst-colors', style: 'width:100%', placeholder: 'ByBlock / ByLayer / 1–255' }); return simple(k, i, (v) => { i.value = v === 0 ? 'ByBlock' : v === 256 ? 'ByLayer' : String(v); }, () => i.value); }
    if (d.kind === 'str') { const i = h('input', { type: 'text', style: 'width:100%' }); return simple(k, i, (v) => { i.value = v || ''; }, () => (k === 'DIMPOST' ? postInput(i.value) : i.value)); }
    const i = h('input', { type: 'text', inputmode: 'decimal', style: 'width:100%' });
    return simple(k, i, (v) => { i.value = String(+Number(v).toPrecision(12)); }, () => parseNum(i.value));
  };
  const pages = {}, tabs = TABS();
  for (const [key, , vars] of tabs) {
    pages[key] = h('div', { role: 'tabpanel', id: `dst-${key}`, style: 'display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:4px 10px;align-items:center' }, ...vars.flatMap((k) => {
      if (k === '-') return [h('hr', { style: 'grid-column:1/-1;width:100%;margin:2px 0;opacity:.3' })];
      F[k] = make(k);
      const target = /^(INPUT|SELECT)$/.test(F[k].el.tagName || '') ? F[k].el : null;
      if (target) target.id = `dst-v-${k}`;
      rows[k] = [h('label', target ? { for: `dst-v-${k}`, style: 'margin:0' } : { style: 'margin:0' }, DS_VARS[k].label), F[k].el];
      return rows[k];
    }));
  }
  const btns = tabs.map(([key, label]) => h('button', { type: 'button', class: 'btn small', role: 'tab', 'aria-controls': `dst-${key}`, onclick: () => { active = key; pick(); } }, label));
  const pick = () => tabs.forEach(([key], i) => { pages[key].style.display = key === active ? 'grid' : 'none'; btns[i].setAttribute('aria-selected', String(key === active)); btns[i].classList.toggle('primary', key === active); });
  pick();
  return {
    el: h('div', {}, h('datalist', { id: 'dst-colors' }, opt('ByBlock', 'ByBlock'), opt('ByLayer', 'ByLayer'), ...[1, 2, 3, 4, 5, 6, 7].map((n) => opt(n, String(n)))),
      h('div', { role: 'tablist', style: 'display:flex;flex-wrap:wrap;gap:3px;margin-bottom:6px' }, ...btns),
      h('div', { style: 'height:300px;overflow:auto;padding-right:6px' }, ...tabs.map(([key]) => pages[key]))),
    show(st, over = {}) {
      cur = st; ov = over;
      for (const k of Object.keys(F)) { F[k].put(st[k]); for (const x of rows[k]) x.style.opacity = idle(k, st) ? 'max(.5, var(--dim-min))' : ''; F[k].el.style.outline = k in ov ? '2px solid #e8a33c' : ''; }
    },
  };
}
