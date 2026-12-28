// Ü3.7 Yazı — BUL / DEĞİŞTİR penceresi (DOM; kalıcı olmayan, çizim görünür kalır).
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Arama/değiştirme mantığı src/text/findreplace.js'tedir; bu dosya yalnız arayüzdür. Ayrıntı: docs/features/text-editor.md
import { t, tn } from '../i18n.js';
import { findInDoc, buildReplacePatch, applyTextPatch, KINDS } from './findreplace.js';
import { clampBox, ensureCss } from './editorui.js';

const KIND_LABEL = () => ({ TEXT: t('Tek satırlı yazı'), MTEXT: t('Çok satırlı yazı'), ATTRIB: t('Öznitelik'), DIM: t('Ölçü metni'), MLEADER: t('Çoklu kılavuz'), TABLE: t('Tablo') });
const PREFS_KEY = 'vc.find.opts';

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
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

let openBox = null;

/**
 * BUL / DEĞİŞTİR penceresini açar (açıksa öne getirir).
 * H: eklenti ana makinesi (editor, renderer, toast). initial: başlangıç arama metni.
 */
export function openFindDialog(H, { initial = '' } = {}) {
  if (openBox?.isConnected) { const q = openBox.querySelector('input'); if (initial) q.value = initial; q.focus(); q.select(); return openBox; }
  ensureCss();
  const ed = H.editor;
  let prefs = {};
  try { prefs = JSON.parse(globalThis.localStorage?.getItem(PREFS_KEY) || '{}') || {}; } catch { prefs = {}; }
  const chk = (key, label, def = false) => { const c = h('input', { type: 'checkbox', checked: prefs[key] ?? def }); c.dataset.k = key; return [c, h('label', { class: 'chk' }, c, label)]; };
  const q = h('input', { placeholder: t('Aranacak metin'), value: initial, 'aria-label': t('Aranacak metin') });
  const rep = h('input', { placeholder: t('Yeni metin'), 'aria-label': t('Yeni metin') });
  const [cCase, lCase] = chk('matchCase', t('Büyük/küçük harf'));
  const [cWord, lWord] = chk('wholeWord', t('Tam sözcük'));
  const [cWild, lWild] = chk('wildcards', t('Joker (* ?)'));
  const [cRe, lRe] = chk('regex', t('Düzenli ifade'));
  const [cSel, lSel] = chk('selection', t('Yalnız seçim'));
  const labels = KIND_LABEL();
  const kindBoxes = KINDS.map((k) => { const c = h('input', { type: 'checkbox', checked: (prefs.kinds || KINDS).includes(k) }); c.dataset.kind = k; return [c, h('label', { class: 'chk' }, c, labels[k])]; });
  const list = h('div', { style: 'max-height:240px;overflow:auto;border:1px solid var(--line,#2e3542);border-radius:6px' });
  const info = h('div', { class: 'muted', style: 'font-size:12px' });
  let matches = [], from = null; // from: eşleşmelerin çizimi
  let selIds = null;
  const opts = () => {
    const o = { matchCase: cCase.checked, wholeWord: cWord.checked, wildcards: cWild.checked && !cRe.checked, regex: cRe.checked, kinds: kindBoxes.filter(([c]) => c.checked).map(([c]) => c.dataset.kind) };
    if (cSel.checked) o.ids = selIds || [...ed.sel];
    return o;
  };
  const save = () => { try { const o = opts(); delete o.ids; globalThis.localStorage?.setItem(PREFS_KEY, JSON.stringify(o)); } catch { /* depolama yok */ } };
  const zoomTo = (m) => {
    const id = m.entry.id;
    if (!ed.doc.items.has(id)) return; // arama sonrası silinmiş
    ed.sel.clear(); ed.sel.add(id); ed.selectionChanged();
    const b = ed.doc.items.get(id)?.bbox;
    if (b && H.renderer?.zoomBox) { const w = Math.max(b[2] - b[0], b[3] - b[1], 1e-6) * 4; const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2; H.renderer.zoomBox([cx - w / 2, cy - w / 2, cx + w / 2, cy + w / 2]); }
    H.renderer?.request?.();
  };
  const search = () => {
    save();
    if (from !== ed.doc) selIds = null;
    from = ed.doc;
    if (cSel.checked && !selIds) selIds = [...ed.sel];
    if (!cSel.checked) selIds = null;
    matches = q.value ? findInDoc(ed.doc, q.value, opts()) : [];
    list.replaceChildren();
    const shown = matches.slice(0, 1000);
    for (const m of shown) {
      const cb = h('input', { type: 'checkbox', checked: true, onclick: (e) => e.stopPropagation() });
      m._cb = cb;
      list.append(h('div', { class: 'vc-find-row', style: 'display:flex;gap:6px;align-items:center;padding:3px 6px;cursor:pointer;border-bottom:1px solid var(--line,#2e3542)', title: t('Çift tık: yakınlaştır'), onclick: () => zoomTo(m), ondblclick: () => zoomTo(m) },
        cb, h('span', { style: 'flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis' }, m.context),
        h('small', { class: 'muted' }, labels[m.entry.kind] || m.entry.kind)));
    }
    info.textContent = !q.value ? '' : matches.length > shown.length ? t('{n} sonuç; ilk {k} gösteriliyor, "İşaretlileri değiştir" yalnız bunları etkiler', { n: matches.length, k: shown.length }) : tn('{n} sonuç', '{n} sonuç', matches.length);
  };
  const replace = (onlyChecked) => {
    if (!q.value) { info.textContent = t('Önce arama yapın'); return; }
    const fresh = !matches.length || from !== ed.doc; // arama metni ya da çizim değişti
    if (fresh) search();
    if (fresh && onlyChecked && matches.length) { info.textContent += ` — ${t('işaretleri denetleyip düğmeye yeniden basın')}`; return; } // görülmeyen eşleşme değiştirilmez
    const pick = onlyChecked ? matches.filter((m) => m._cb?.checked) : matches;
    if (!pick.length) { info.textContent = t('Değiştirilecek eşleşme yok'); return; }
    const o = { ...opts(), query: q.value };
    const patch = buildReplacePatch(ed.doc, pick, rep.value, o);
    const n = applyTextPatch(ed.doc, patch, t('Değiştir: "{a}" → "{b}"', { a: q.value, b: rep.value }));
    H.toast?.(n ? t('{count} eşleşme değiştirildi (Ctrl+Z ile geri alınabilir)', { count: patch.count }) : t('Değiştirilecek eşleşme yok'));
    search();
    if (patch.locked) info.textContent += ` — ${tn('{n} eşleşme kilitli katmanda, değiştirilmedi', '{n} eşleşme kilitli katmanda, değiştirilmedi', patch.locked)}`;
    if (patch.cells) info.textContent += ` — ${tn('{n} eşleşme kilitli ya da formüllü tablo hücresinde, değiştirilmedi', '{n} eşleşme kilitli ya da formüllü tablo hücresinde, değiştirilmedi', patch.cells)}`;
    if (patch.skipped) info.textContent += ` — ${tn('{n} ölçü eşleşmesi değiştirilmedi (ölçü bloğundaki yazı farklı)', '{n} ölçü eşleşmesi değiştirilmedi (ölçü bloğundaki yazı farklı)', patch.skipped)}`;
    if (patch.tables) info.textContent += ` — ${t('{n} tablo eşleşmesi değiştirilmedi (tablonun bir hücresindeki blok bulunamadı)', { n: patch.tables })}`;
  };
  q.addEventListener('input', () => { matches = []; list.replaceChildren(); info.textContent = ''; });
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); search(); if (matches[0]) zoomTo(matches[0]); } });
  for (const c of [cCase, cWord, cWild, cRe, cSel, ...kindBoxes.map(([c]) => c)]) c.addEventListener('change', () => { if (q.value) search(); });
  let stopDrag = null;
  const close = () => { stopDrag?.(); box.remove(); openBox = null; };
  const head = h('div', { style: 'display:flex;justify-content:space-between;align-items:center;cursor:move' }, h('strong', {}, t('Bul ve değiştir')),
    h('button', { type: 'button', class: 'btn small', title: t('Kapat'), onclick: close }, '✕'));
  const box = h('div', { class: 'vc-mte', role: 'dialog', 'aria-label': t('Bul ve değiştir'), style: 'width:min(520px,calc(100vw - 16px))' },
    head,
    h('div', { class: 'row', style: 'display:flex;gap:6px' }, q, h('button', { type: 'button', class: 'btn', onclick: search }, t('Bul'))),
    h('div', { class: 'row', style: 'display:flex;gap:6px' }, rep,
      h('button', { type: 'button', class: 'btn', title: t('İşaretli eşleşmeleri değiştir'), onclick: () => replace(true) }, t('İşaretlileri değiştir')),
      h('button', { type: 'button', class: 'btn primary', onclick: () => replace(false) }, t('Tümünü değiştir'))),
    h('div', { style: 'display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px' }, lCase, lWord, lWild, lRe, lSel),
    h('div', { style: 'display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px' }, ...kindBoxes.map(([, l]) => l)),
    info, list);
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; } e.stopPropagation(); });
  // başlıktan sürükleme
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    const r = box.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    const mv = (ev) => { box.style.left = `${ev.clientX - dx}px`; box.style.top = `${ev.clientY - dy}px`; };
    stopDrag?.(); // önceki sürükleme bitmeden yeni basış
    const ends = ['pointerup', 'pointercancel', 'blur'];
    const stop = stopDrag = () => { window.removeEventListener('pointermove', mv); for (const k of ends) window.removeEventListener(k, stop); stopDrag = null; };
    window.addEventListener('pointermove', mv); for (const k of ends) window.addEventListener(k, stop);
  });
  document.body.append(box);
  const r = box.getBoundingClientRect();
  const [x, y] = clampBox(window.innerWidth - r.width - 24, 80, r.width, r.height, window.innerWidth, window.innerHeight);
  box.style.left = `${x}px`; box.style.top = `${y}px`;
  openBox = box;
  q.focus(); q.select();
  if (initial) search();
  return box;
}
