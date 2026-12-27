// Ü3.7 Yazı — yerinde MTEXT düzenleyicisi ve DTEXT satır kutusu (DOM).
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Saf kısımlar (cellsToRuns, clampBox) DOM'suz sınanır; open* işlevleri tarayıcıda çalışır.
// Biçim modeli: src/text/mtext.js, arabellek: src/text/buffer.js. Ayrıntı: docs/features/text-editor.md
import { t, numLocale, tc } from '../i18n.js';
import { sayi } from '../karar.js';
import { isMod } from '../platform.js';
import { ACI, rgbIntToHex } from '../colors.js';
import { MTextBuffer, parseFontSpec } from './buffer.js';
import { inlineColorRgb } from './mtext.js';
import { numLang } from '../ui/numinput.js';

// ------------------------------------------------------------------ saf yardımcılar

/** ACI / gerçek renk → CSS rengi (yoksa null: katman rengi) */
export function cssColor(f) {
  const rgb = inlineColorRgb(f?.c);
  if (rgb != null) return rgbIntToHex(rgb);
  const n = f?.C != null ? +f.C : NaN;
  if (Number.isFinite(n) && n >= 1 && n <= 255) return n === 7 ? null : ACI[n];
  return null;
}

/** Yükseklik kodu → taban yüksekliğe göre çarpan ('0.7x' göreli, '2.5' mutlak) */
export function heightScale(H, baseH) {
  if (H == null || H === '') return 1;
  const s = String(H).trim();
  if (/x$/i.test(s)) { const v = parseFloat(s); return v > 0 ? v : 1; }
  const v = parseFloat(s);
  return v > 0 && baseH > 0 ? v / baseH : 1;
}

/**
 * Hücreleri önizleme parçalarına çevirir (DOM'suz). Her parça:
 *   { text, font, bold, italic, underline, overline, strike, color, scale } | { br: true } | { col: true } | { stack, ... }
 */
export function cellsToRuns(cells, { baseH = 1 } = {}) {
  const out = [];
  let cur = null, key = '';
  for (const c of cells) {
    if (c.para) { cur = null; key = ''; out.push({ br: true }); continue; }
    if (c.col) { cur = null; key = ''; out.push({ col: true }); continue; }
    const f = c.f || {};
    const fs = parseFontSpec(f.f || '');
    const r = { font: fs.name || null, bold: fs.b, italic: fs.i, underline: !!f.L, overline: !!f.O, strike: !!f.K, color: cssColor(f), scale: heightScale(f.H, baseH) };
    if (c.stack) { out.push({ ...r, stack: { top: c.stack.top.replace(/\\(.)/g, '$1'), bot: c.stack.bot.replace(/\\(.)/g, '$1'), kind: c.stack.kind } }); cur = null; key = ''; continue; }
    const k = JSON.stringify(r);
    if (cur && k === key) { cur.text += c.ch; continue; }
    cur = { ...r, text: c.ch }; key = k; out.push(cur);
  }
  return out;
}

/** Kutuyu görünüm alanına sığdırır */
export function clampBox(x, y, w, h, vw, vh, pad = 8) {
  return [Math.max(pad, Math.min(x, vw - w - pad)), Math.max(pad, Math.min(y, vh - h - pad))];
}

// ------------------------------------------------------------------ DOM

const CSS = `
.vc-mte{position:fixed;z-index:60;background:var(--bg2,#1b1f26);color:var(--fg,#e6e9ef);border:1px solid var(--accent,#2f7cf6);border-radius:8px;box-shadow:0 12px 40px rgba(0,0,0,.55);padding:6px;display:flex;flex-direction:column;gap:6px;min-width:320px;max-width:min(720px,calc(100vw - 16px))}
.vc-mte-bar{display:flex;flex-wrap:wrap;gap:3px;align-items:center}
.vc-mte-bar button{min-width:28px;height:28px;border:1px solid var(--line,#2e3542);background:var(--bg3,#232833);border-radius:5px;cursor:pointer;padding:0 6px}
.vc-mte-bar button.on{background:var(--primary);color:var(--on-primary)}
.vc-mte-bar input,.vc-mte-bar select{width:auto;padding:0 6px;font-size:12px;height:28px;background:var(--bg,#14171c);color:inherit;border:1px solid var(--line,#2e3542);border-radius:5px}
.vc-mte-bar .sep{width:1px;height:22px;background:var(--line,#2e3542);margin:0 3px}
.vc-mte textarea{width:100%;min-height:90px;resize:vertical;background:var(--bg,#14171c);color:inherit;border:1px solid var(--line,#2e3542);border-radius:6px;padding:6px;font:inherit;line-height:1.35}
.vc-mte-prev{max-height:160px;overflow:auto;background:#fff;color:#000;border-radius:6px;padding:6px;line-height:1.4;white-space:pre-wrap;word-break:break-word}
.vc-mte-prev .col{display:block;border-top:1px dashed #999;margin:4px 0;font-size:10px;color:#666}
.vc-mte-prev .stk{display:inline-flex;flex-direction:column;vertical-align:middle;text-align:center;font-size:.7em;line-height:1}
.vc-mte-prev .stk.frac>span:first-child{border-bottom:1px solid currentColor}
.vc-mte-foot{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;font-size:12px}
.vc-mte-foot label{display:flex;gap:4px;align-items:center}
.vc-mte-foot select{height:26px;width:auto;padding:0 4px;font-size:12px;background:var(--bg,#14171c);color:inherit;border:1px solid var(--line,#2e3542);border-radius:5px}
.vc-mte-foot input{width:64px;height:26px;background:var(--bg,#14171c);color:inherit;border:1px solid var(--line,#2e3542);border-radius:5px}
.vc-dt{position:fixed;z-index:60;transform-origin:0 100%;background:var(--overlay);color:var(--accent2);border:1px dashed var(--accent2);border-radius:3px;padding:0 3px;font:inherit;outline:none;min-width:4em}
`;
let cssDone = false;
export function ensureCss() {
  if (cssDone || typeof document === 'undefined') return;
  cssDone = true;
  const s = document.createElement('style'); s.dataset.vc = 'text-editor'; s.textContent = CSS; document.head.append(s);
}
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  if (attrs?.type === 'number') { const l = numLang(); if (l) el.lang = l; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}

/** Önizleme DOM'u */
function renderPreview(box, cells, baseH, basePx) {
  box.replaceChildren();
  for (const r of cellsToRuns(cells, { baseH })) {
    if (r.br) { box.append('\n'); continue; }
    if (r.col) { box.append(h('span', { class: 'col' }, t('— sütun sonu —'))); continue; }
    const st = [`font-size:${Math.max(6, basePx * r.scale).toFixed(1)}px`];
    if (r.font) st.push(`font-family:"${r.font.replace(/"/g, '')}",var(--font-ui)`);
    if (r.bold) st.push('font-weight:700');
    if (r.italic) st.push('font-style:italic');
    const deco = [r.underline && 'underline', r.overline && 'overline', r.strike && 'line-through'].filter(Boolean);
    if (deco.length) st.push(`text-decoration:${deco.join(' ')}`);
    if (r.color) st.push(`color:${r.color};text-shadow:0 0 1px #000`);
    if (r.stack) {
      const cls = r.stack.kind === '/' ? 'stk frac' : 'stk';
      box.append(h('span', { class: cls, style: st.join(';') }, h('span', {}, r.stack.top), h('span', {}, r.stack.bot)));
    } else box.append(h('span', { style: st.join(';') }, r.text));
  }
}

const openEditors = new Set();
/** Açık yazı kutularını Tamam gibi bitirir (sekme değişirken yazı kendi çizimine işlenir) → bitirilen kutu sayısı */
export function finishTextEditors() { const l = [...openEditors]; for (const f of l) f(); return l.length; }

const COLORS = [[null, 'ByLayer'], ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6'], ['7', '7'], ['8', '8'], ['9', '9']];

/**
 * Yerinde MTEXT düzenleyicisi.
 * opts: { src, height, screen: [x, y] (istemci koordinatı, yazının sol üstü), pxPerUnit, baseFont, fonts: [ad],
 *         columns: { type: 1 durağan | 2 devingen, count, gutter, width, height } | null, mask, title,
 *         style, styles: [ad], attachmentPoint, lineSpacing, lineSpacingStyle: 1 en az | 2 tam, fields: [[kod, etiket]],
 *         only: 'text' (MLEADER, ölçü: sütun, satır aralığı ve yaslama gösterilmez) }
 * @returns Promise<{ text, height, columns, columnsChanged, mask, style, attachmentPoint, lineSpacing, lineSpacingStyle, changed } | null>
 */
export function openMTextEditor(opts = {}) {
  ensureCss();
  const buf = new MTextBuffer(opts.src || '', { attachmentPoint: opts.attachmentPoint });
  const baseH = opts.height > 0 ? opts.height : 2.5;
  const basePx = Math.max(12, Math.min(28, baseH * (opts.pxPerUnit || 4)));
  const baseFont = opts.baseFont || 'Arial', only = opts.only === 'text';
  return new Promise((resolve) => {
    let done = false;
    const ta = h('textarea', { spellcheck: false, 'aria-label': t('Metin') });
    ta.value = buf.plain();
    ta.style.fontSize = `${Math.min(18, Math.max(13, basePx))}px`;
    const prev = h('div', { class: 'vc-mte-prev', 'aria-hidden': 'true' });
    const sel = () => [ta.selectionStart, ta.selectionEnd];
    /** Seçimin (seçim yoksa imlece yazılacak metnin) biçimi */
    const fmtOf = (a, b) => (a === b ? buf.caretFormat(a) : buf.formatAt(Math.min(a, b)));
    /** Seçim yokken alan / listeden biçim seçildi: imleç metne döner, yazılan bu biçimi alır */
    const back = (a, b) => { if (a !== b) return; ta.focus(); ta.setSelectionRange(a, b); };
    const refresh = () => { renderPreview(prev, buf.cells, baseH, basePx); syncBar(); };
    const keepSel = (fn) => (e) => { e?.preventDefault?.(); const [a, b] = sel(); fn(a, b); const v = buf.plain(); if (ta.value !== v) ta.value = v; ta.focus(); ta.setSelectionRange(a, b); refresh(); };
    const btn = (label, title, fn, cls = '') => {
      const b = h('button', { type: 'button', title, class: cls, onmousedown: (e) => e.preventDefault(), onclick: keepSel(fn) }, label);
      return b;
    };
    const bB = btn('B', t('Kalın (Ctrl+B)'), (a, b) => buf.toggleFontFlag(a, b, 'b', baseFont), 'b');
    const bI = btn('I', t('İtalik (Ctrl+I)'), (a, b) => buf.toggleFontFlag(a, b, 'i', baseFont));
    const toggle = (key) => (a, b) => { const on = !fmtOf(a, b)[key]; buf.format(a, b, { [key]: on }); };
    const bU = btn('U', t('Alt çizgi (Ctrl+U)'), toggle('L'));
    const bO = btn('Ō', t('Üst çizgi'), toggle('O'));
    const bK = btn('S̶', t('Üstü çizili'), toggle('K'));
    bB.style.fontWeight = '700'; bI.style.fontStyle = 'italic'; bU.style.textDecoration = 'underline';
    const fontIn = h('input', { list: 'vc-mte-fonts', placeholder: t('Yazı tipi'), size: 10, title: t('Seçime yazı tipi uygula (Enter)') });
    const fontList = h('datalist', { id: 'vc-mte-fonts' }, ...[...new Set([baseFont, 'Arial', 'Times New Roman', 'Courier New', 'Calibri', ...(opts.fonts || [])])].filter(Boolean).map((f) => h('option', { value: f })));
    fontIn.addEventListener('change', () => { const [a, b] = lastSel; buf.setFontName(a, b, fontIn.value.trim(), baseFont); back(a, b); refresh(); });
    const hIn = h('input', { type: 'text', size: 5, placeholder: t('Yükseklik'), title: t('Seçime yükseklik: 3.5 (mutlak) ya da 0.7x (göreli)') });
    hIn.addEventListener('change', () => { const [a, b] = lastSel; const v = hIn.value.trim().replace(',', '.'); if (v && !/^\d*\.?\d+x?$/i.test(v)) return; buf.format(a, b, { H: v || null }); back(a, b); refresh(); });
    const colSel = h('select', { title: t('Seçime renk uygula') }, ...COLORS.map(([v, l]) => h('option', { value: v ?? '' }, l === 'ByLayer' ? t('Katman rengi') : `ACI ${l}`)));
    colSel.addEventListener('change', () => { const [a, b] = lastSel; buf.format(a, b, { C: colSel.value || null, c: null }); back(a, b); refresh(); });
    const bStack = btn('a/b', t('Yığınla (seçili 1/2, x^y ya da a#b)'), (a, b) => { if (!buf.stack(a, b)) msg(t('Yığınlamak için "üst/alt" biçiminde metin seçin')); });
    const bUnstack = btn('a b', t('Yığını aç'), (a) => buf.unstack(a));
    const al = (x, label, title) => btn(label, title, (a) => buf.paraAlign(a, buf.paraAlignAt(a) === x ? null : x), 'al-' + x);
    const bL = al('l', '⯇', t('Paragrafı sola hizala')), bC = al('c', '≡', t('Paragrafı ortala')), bR = al('r', '⯈', t('Paragrafı sağa hizala'));
    const bCol = btn('⫼', t('Sütun sonu ekle (\\N)'), (a) => { buf.insertColumnBreak(a); });
    const list = (kind, label, title) => { const b = h('button', { type: 'button', title, onmousedown: (e) => e.preventDefault(), onclick: () => { const [x, y] = sel(); const d = buf.toggleList(x, y, kind); ta.value = buf.plain(); ta.focus(); const p = Math.max(0, x + d); ta.setSelectionRange(p, x === y ? p : Math.max(p, Math.min(ta.value.length, y + d))); refresh(); } }, label); return b; };
    const bBul = list('•', '•≡', t('Madde imleri')), bNum = list('1.', '1.≡', t('Numaralandırma'));
    const mask = h('input', { type: 'checkbox', style: 'width:auto', checked: !!opts.mask, title: t('Yazının arkasındaki çizimi örter') });
    const colH = h('input', { type: 'number', min: '0', step: 'any', value: String(opts.columns?.height || 0), title: t('Sütun yüksekliği (0: yalnız sütun sonu ile geçilir)') });
    const opt = (list, v) => list.map(([k, l]) => h('option', { value: String(k), selected: String(k) === String(v) }, l));
    const colT = h('select', { title: t('Sütun türü') }, opt([[0, t('Sütunsuz')], [1, t('Durağan')], [2, tc('sütun', 'Dinamik')]], opts.columns ? opts.columns.type || 1 : 0));
    const colW = h('input', { type: 'number', min: '0', step: 'any', value: String(opts.columns?.width || 0), title: t('Sütun genişliği (0: yazı kutusu genişliği)') });
    const styleSel = h('select', { title: t('Yazı stili') }, opt((opts.styles?.length ? opts.styles : [opts.style || 'Standard']).map((n) => [n, n]), opts.style || 'Standard'));
    const AP = [[1, t('Üst sol')], [2, t('Üst orta')], [3, t('Üst sağ')], [4, t('Orta sol')], [5, t('Tam orta')], [6, t('Orta sağ')], [7, t('Alt sol')], [8, t('Alt orta')], [9, t('Alt sağ')]];
    const apSel = h('select', { title: t('Yazı yaslaması') }, opt(AP, opts.attachmentPoint || 1));
    const ls = h('input', { type: 'number', min: '0.25', max: '4', step: 'any', value: String(opts.lineSpacing || 1), title: t('Satır aralığı çarpanı (0,25–4)') });
    const lsT = h('select', { title: t('Satır aralığı türü') }, opt([[1, t('En az')], [2, tc('satır aralığı', 'Tam')]], opts.lineSpacingStyle === 2 ? 2 : 1));
    colT.value = String(opts.columns ? opts.columns.type || 1 : 0); styleSel.value = opts.style || 'Standard'; apSel.value = String(opts.attachmentPoint || 1); lsT.value = opts.lineSpacingStyle === 2 ? '2' : '1';
    const caseSel = h('select', { title: t('Harf düzeni (seçim; seçim yoksa bütün metin)') }, opt([['', 'Aa'], ['upper', t('BÜYÜK HARF')], ['lower', t('küçük harf')], ['title', t('Başlık Biçimi')], ['sentence', t('Cümle biçimi')], ['toggle', t('Tersine çevir')]], ''));
    caseSel.addEventListener('change', () => { const [a, b] = lastSel, m = caseSel.value; caseSel.value = ''; if (!m) return; buf.setPlain(ta.value); buf.changeCase(a, b, m, numLocale()); ta.value = buf.plain(); ta.focus(); ta.setSelectionRange(a, b); refresh(); });
    const insert = (s) => { const [a, b] = lastSel; buf.setPlain(ta.value.slice(0, a) + s + ta.value.slice(b), a + s.length); ta.value = buf.plain(); ta.focus(); ta.setSelectionRange(a + s.length, a + s.length); refresh(); };
    const fldSel = opts.fields?.length ? h('select', { title: t('Alan ekle (kapanınca değeri hesaplanır)') }, opt([['', tc('veri', 'Alan')], ...opts.fields], '')) : null;
    fldSel?.addEventListener('change', () => { const s = fldSel.value; fldSel.value = ''; if (s) insert(s); });
    const sym = h('select', { title: t('Simge ekle') }, h('option', { value: '' }, t('Simge')), ...['Ø', '°', '±', '≈', '≤', '≥', '²', '³', 'Ω', 'µ', '∆', '√'].map((s) => h('option', { value: s }, s)));
    sym.addEventListener('change', () => { const [a, b] = lastSel; const s = sym.value; sym.value = ''; if (!s) return; buf.setPlain(ta.value.slice(0, a) + s + ta.value.slice(b), a + s.length); ta.value = buf.plain(); ta.focus(); ta.setSelectionRange(a + s.length, a + s.length); refresh(); });
    const info = h('span', { class: 'muted', style: 'font-size:11px' });
    const msg = (s) => { info.textContent = s; };
    const sep = () => h('span', { class: 'sep' });
    const bar = h('div', { class: 'vc-mte-bar' }, bB, bI, bU, bO, bK, sep(), fontIn, fontList, hIn, colSel, sep(), bStack, bUnstack, sep(), bL, bC, bR, sep(), bBul, bNum, only ? null : bCol, sym, caseSel, fldSel);
    let lastSel = [0, 0];
    const syncBar = () => {
      const [a, b] = sel(); lastSel = [a, b];
      buf.caretMoved(a, b);
      const f = fmtOf(a, b);
      const fs = parseFontSpec(f.f || '');
      bB.classList.toggle('on', fs.b); bI.classList.toggle('on', fs.i);
      bU.classList.toggle('on', !!f.L); bO.classList.toggle('on', !!f.O); bK.classList.toggle('on', !!f.K);
      const pa = buf.paraAlignAt(a);
      bL.classList.toggle('on', pa === 'l'); bC.classList.toggle('on', pa === 'c'); bR.classList.toggle('on', pa === 'r');
      if (document.activeElement !== fontIn) fontIn.value = fs.name || '';
      if (document.activeElement !== hIn) hIn.value = f.H || '';
      if (document.activeElement !== colSel) colSel.value = f.C && COLORS.some(([v]) => v === f.C) ? f.C : '';
    };
    // alt satır: yükseklik, sütunlar, Tamam / İptal
    const hgt = h('input', { type: 'number', step: 'any', min: '0', value: String(baseH) });
    const cc = h('input', { type: 'number', min: '1', max: '20', step: '1', value: String(opts.columns?.count || 1), title: t('Sütun sayısı (1: sütunsuz)') });
    const cg = h('input', { type: 'number', min: '0', step: 'any', value: String(opts.columns?.gutter ?? +(baseH * 1.25).toFixed(3)), title: t('Sütun aralığı') });
    const state = () => {
      const count = Math.max(1, Math.round(+cc.value || 1)), type = +colT.value || (count > 1 ? 1 : 0);
      const columns = type && (type === 2 || count > 1) ? { type, count, gutter: Math.max(0, sayi(cg.value) ?? opts.columns?.gutter ?? +(baseH * 1.25).toFixed(3)), ...(+colW.value > 0 ? { width: +colW.value } : {}), ...(+colH.value > 0 ? { height: +colH.value } : {}) } : null;
      const sp = +ls.value;
      return { columns, mask: !!mask.checked, style: styleSel.value, attachmentPoint: +apSel.value, lineSpacing: sp >= 0.25 && sp <= 4 ? sp : 1, lineSpacingStyle: +lsT.value };
    };
    const st0 = state();
    cc.addEventListener('change', () => { if (+cc.value > 1 && colT.value === '0') colT.value = '1'; });
    colT.addEventListener('change', () => { if (colT.value === '0') cc.value = '1'; else if (colT.value === '1' && !(+cc.value > 1)) cc.value = '2'; });
    const finish = (ok) => {
      if (done) return;
      const a = document.activeElement;
      if (ok && a !== ta && box.contains(a)) a.blur(); // araç çubuğuna yazılıp onaylanmamış değer ('change') kaybolmasın
      done = true;
      openEditors.delete(save);
      document.removeEventListener('pointerdown', outside, true);
      box.remove();
      if (!ok) { resolve(null); return; }
      buf.setPlain(ta.value);
      const height = +hgt.value > 0 ? +hgt.value : baseH;
      const text = buf.toMText(), now = state(), columnsChanged = JSON.stringify(now.columns) !== JSON.stringify(st0.columns);
      resolve({ text, height, ...now, columnsChanged, changed: text !== (opts.src || '') || height !== baseH || JSON.stringify(now) !== JSON.stringify(st0) });
    };
    let was = null;
    const save = () => finish(true);
    openEditors.add(save);
    const foot = h('div', { class: 'vc-mte-foot' },
      h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, h('label', {}, t('Stil'), styleSel), h('label', {}, t('Yükseklik'), hgt), ...(only ? [] : [h('label', {}, t('Sütun'), colT, cc), h('label', {}, tc('sütun', 'Aralık'), cg), h('label', {}, t('Sütun genişliği'), colW), h('label', {}, t('Sütun yüksekliği'), colH), h('label', {}, t('Yaslama'), apSel), h('label', {}, t('Satır aralığı'), ls, lsT)]), h('label', {}, mask, t('Zemin maskesi'))),
      info,
      h('div', { style: 'display:flex;gap:6px' },
        h('button', { type: 'button', class: 'btn', onclick: () => finish(false) }, t('İptal')),
        h('button', { type: 'button', class: 'btn primary', onclick: () => finish(true) }, t('Tamam'))));
    const box = h('div', { class: 'vc-mte', role: 'dialog', 'aria-label': opts.title || t('Çok satırlı yazı düzenleyicisi') }, bar, ta, prev, foot);
    ta.addEventListener('input', () => { const p = ta.selectionStart; buf.setPlain(ta.value, p); if (ta.value !== buf.plain()) { ta.value = buf.plain(); ta.setSelectionRange(p, p); } refresh(); }); // liste numaraları kaymış olabilir
    for (const ev of ['keyup', 'mouseup', 'select', 'focus']) ta.addEventListener(ev, syncBar);
    for (const ev of ['focusin', 'change']) box.addEventListener(ev, (e) => { if (e.target === document.activeElement) was = e.target.value; });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        const f = e.target;
        if (f === ta || !/^(INPUT|SELECT)$/.test(f.tagName)) { finish(false); return; }
        if (f.type !== 'checkbox' && was != null) f.value = was; // alanda Esc: eski değer, imleç yazıya döner
        ta.focus(); return;
      }
      if (e.key === 'Enter' && isMod(e)) { e.preventDefault(); e.stopPropagation(); finish(true); return; }
      if (e.target === ta && e.key === 'Tab' && !isMod(e) && !e.altKey && !e.shiftKey) { // sekme durağı (AutoCAD); odağı ilerletmek için Shift+Tab
        e.preventDefault(); const [x, y] = sel(); ta.value = `${ta.value.slice(0, x)}\t${ta.value.slice(y)}`; ta.setSelectionRange(x + 1, x + 1); buf.setPlain(ta.value, x + 1); refresh();
      } else if (e.target === ta && e.key === 'Enter' && !e.shiftKey && !isMod(e)) {
        const [x, y] = sel(); buf.setPlain(ta.value); const p = x === y ? buf.listEnter(x) : null;
        if (p != null) { e.preventDefault(); ta.value = buf.plain(); ta.setSelectionRange(p, p); refresh(); }
      }
      if (isMod(e) && !e.altKey && e.target === ta) {
        const k = e.key.toLowerCase();
        if (k === 'b') { e.preventDefault(); keepSel((a, b) => buf.toggleFontFlag(a, b, 'b', baseFont))(); }
        else if (k === 'i') { e.preventDefault(); keepSel((a, b) => buf.toggleFontFlag(a, b, 'i', baseFont))(); }
        else if (k === 'u') { e.preventDefault(); keepSel(toggle('L'))(); }
      }
      e.stopPropagation(); // çizim kısayolları (Sil, F tuşları dışı) yazarken çalışmasın
    });
    // AutoCAD gibi: düzenleyici dışına tıklamak değişikliği kaydeder
    const outside = (e) => { if (!box.contains(e.target)) finish(true); };
    document.body.append(box);
    const [sx, sy] = opts.screen || [80, 80];
    const r = box.getBoundingClientRect();
    const [x, y] = clampBox(sx, sy - 40, r.width, r.height, window.innerWidth, window.innerHeight);
    box.style.left = `${x}px`; box.style.top = `${y}px`;
    setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
    refresh();
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    setTimeout(() => { if (box.isConnected && !box.contains(document.activeElement)) ta.focus(); }, 0); // fareyle açıldıysa ardından gelen mousedown odağı tuvale geri verir
  });
}

/**
 * DTEXT satır kutusu: yazının taban çizgisi başında, döndürülmüş. Enter → onEnter(text); Esc → onEscape(text).
 * onFinish(text): kutu dışarıdan bitirilir (finishTextEditors).
 * @returns { el, place(x, y, px, deg), get value, set value, focus(), close() }
 */
export function openLineInput({ screen = [100, 100], px = 14, deg = 0, onEnter, onEscape, onFinish } = {}) {
  ensureCss();
  const el = h('input', { class: 'vc-dt', spellcheck: false, 'aria-label': t('Yazı satırı') });
  const api = {
    el,
    place(x, y, p = px, d = deg) {
      const fs = Math.max(11, Math.min(64, p));
      el.style.fontSize = `${fs}px`; el.style.height = `${Math.round(fs * 1.35)}px`;
      el.style.left = `${x}px`; el.style.top = `${y - Math.round(fs * 1.35)}px`;
      el.style.transform = d ? `rotate(${-d}deg)` : '';
    },
    get value() { return el.value; },
    set value(v) { el.value = v; },
    focus() { el.focus(); },
    close() { openEditors.delete(done); el.remove(); },
  };
  const done = () => onFinish(el.value);
  if (onFinish) openEditors.add(done);
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); onEnter?.(el.value); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onEscape?.(el.value); return; }
    e.stopPropagation();
  });
  el.addEventListener('input', () => { el.style.width = `${Math.max(4, el.value.length + 2)}ch`; });
  document.body.append(el);
  api.place(screen[0], screen[1], px, deg);
  setTimeout(() => el.focus(), 0);
  return api;
}
