// Ü5.5 — CUI (OZELLESTIR): klavye, fare düğmeleri, çift tık, sağ tık menüleri ve sol araç çubuğunun özelleştirilmesi.
// Model ve güvenli içe aktarma: src/options/cui.js · kullanıcı kısayolları ve makro çalıştırıcı: src/ext/palettes.js
// Belge: docs/features/cui.md.  CUIEXPORT / CUIIMPORT: dosyaya / dosyadan
import { registerCommand, registerAction, registerInit, registerMenuItem, registerPointerFilter, registry, getHost, getSysvar } from '../ext-api.js';
import { COMMANDS } from '../editor.js';
import { lookupDefault } from '../cmdline/pgp.js';
import * as P from '../palettes.js';
import * as C from '../options/cui.js';
import { shortcutApi } from './palettes.js';
import { pickText, injectStyle } from './options.js';
import { buildCanvasMenu } from '../cmdline/ctxmenu.js';
import { menuContext } from './ctxmenu.js';
import { t, tn } from '../i18n.js';

registerCommand(['CUI', 'OZELLESTIR', 'ÖZELLEŞTİR'], 'cui');
registerAction('cui', () => { openCui(); });
registerCommand(['CUIEXPORT', 'CUIDISAAKTAR'], 'cuiexport');
registerAction('cuiexport', () => { exportFile(); });
registerCommand(['CUIIMPORT', 'CUILOAD', 'CUIICEAKTAR'], 'cuiimport');
registerAction('cuiimport', () => { importFile(); });
registerMenuItem({ label: t('Arayüzü özelleştir…'), kbd: 'CUI', run: () => openCui() });

let state = null;
function S() {
  if (!state) { let raw = null; try { raw = JSON.parse(globalThis.localStorage?.getItem(C.CUI_KEY) || 'null'); } catch { /* bozuk kayıt */ } state = C.sanitizeCui(raw); }
  return state;
}
function save(next) {
  state = C.sanitizeCui(next);
  applyToolbar();
  try { globalThis.localStorage?.setItem(C.CUI_KEY, JSON.stringify(state)); return true; } catch { getHost()?.toast(t('Özelleştirme kaydedilemedi: tarayıcı deposu dolu ya da kapalı'), true); return false; }
}
/** Testler ve eklentiler için */
export const cuiState = () => S();
export const setCuiState = (x) => save(x);

const reviewing = () => !!globalThis.document?.body?.classList?.contains('review-mode');
const run = (macro, label) => shortcutApi.run(macro, label);
const commandId = (w) => { const up = String(w).toUpperCase(); const of = (n) => COMMANDS[n] || registry.commands[n] || ''; return of(up) || of(String(lookupDefault(up) || '')); }; // acad.pgp varsayılanı (PR) da yerleşiktir
/** Yalnız yerleşik komutlar: kullanıcının takma adı ve LISP C: komutu sayılmaz */
const importOpts = () => ({
  known: (w) => !!commandId(w) || /^(symbol|gc):[\w:.-]+$/i.test(w),
  idOf: (w) => { const a = getHost()?.app?.aliases?.[String(w).toUpperCase()]; return a && !commandId(w) ? a : commandId(w); },
});

// ---------------------------------------------------------------- çalışma anı
/** VoltCAD kısayolunun geçersiz kılınması. Modül değerlendirilirken kaydedilir: diğer dinleyicilerden önce çalışır */
export function onKey(e) {
  if (!S().keys.length || reviewing() || document.getElementById('dlg')?.open || document.querySelector?.('dialog[open]')) return false;
  const a = document.activeElement, focus = !a || !(/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable) ? null : a.id === 'cmdInput' ? 'cmd' : 'text';
  const k = C.findKey(S(), [P.typedComboFromEvent(e), P.comboFromEvent(e)].filter(Boolean));
  if (!k) return false;
  if (e.repeat && focus !== 'text') { e.preventDefault(); e.stopImmediatePropagation(); return true; } // tuş basılı kalınca yerleşik işlev araya girmesin
  if (!P.shortcutApplies(e, focus)) return false;
  e.preventDefault(); e.stopImmediatePropagation();
  if (k.macro) run(k.macro, k.combo);
  return true;
}
globalThis.window?.addEventListener?.('keydown', onKey, true);

function doMouse(slot) {
  const a = S().mouse[slot];
  if (!a || reviewing()) return false;
  if (a.act === 'macro') run(a.macro, t('Fare düğmesi'));
  return true;
}
registerPointerFilter((type, e) => {
  if (type !== 'down' || e.pointerType !== 'mouse') return false;
  const slot = e.button === 1 ? (getSysvar('MBUTTONPAN', 1) === 0 ? 'middle' : '') : e.button === 3 ? 'b4' : e.button === 4 ? 'b5' : '';
  if (!slot || !doMouse(slot)) return false;
  e.preventDefault();
  return true;
}, { order: -10 });

/** Çift tık eylemi → true: işlendi, varsayılan düzenleme çalışmaz */
export function dblClick(id) {
  const H = getHost(), ed = H?.editor, en = ed?.doc?.items?.get?.(id)?.e;
  const a = en && !reviewing() ? C.dblAction(S(), en.type) : null;
  if (!a) return false;
  if (a.act === 'none') return true;
  ed.sel.clear(); ed.sel.add(id); ed.selectionChanged();
  if (a.act === 'props') ed.run('properties'); else run(a.macro, t('Çift tık'));
  return true;
}

let builtins = null, layout0 = []; // araç çubuğunun özgün düğmeleri [{id, el, title}] ve ayraçlarla birlikte özgün dizilimi
export function applyToolbar() {
  const bar = globalThis.document?.getElementById?.('toolbar'), H = getHost();
  if (!bar || !H) return;
  if (!builtins) builtins = [...bar.querySelectorAll('.tool[data-cmd]')].map((el) => ({ id: el.dataset.cmd, el, title: el.getAttribute('title') || el.dataset.cmd }));
  if (!layout0.length) layout0 = [...bar.children];
  const tb = S().toolbar;
  bar.querySelectorAll('.vc-cui-btn').forEach((b) => b.remove());
  const plan = C.toolbarPlan(builtins.map((x) => x.id), tb);
  if (!tb.order.length) { if (bar.dataset.cui) { bar.append(...layout0); delete bar.dataset.cui; } } // sıfırlandı: ayraçlar da özgün yerine döner
  else { // sıra değişince ayraçlar anlamsızlaşır: düğmeler art arda dizilir
    for (const p of plan) bar.append(builtins.find((x) => x.id === p.id).el);
    bar.dataset.cui = '1';
  }
  for (const s of bar.querySelectorAll('.sep')) s.style.display = tb.order.length ? 'none' : '';
  for (const p of plan) builtins.find((x) => x.id === p.id).el.style.display = p.hidden ? 'none' : '';
  for (const a of tb.add) {
    bar.append(H.h('button', { class: 'tool vc-cui-btn', type: 'button', title: `${a.label} — ${a.macro}`, 'aria-label': a.label, onclick: () => { if (!reviewing()) run(a.macro, a.label); H.renderer?.canvas?.focus?.(); } }, [...a.label].slice(0, 3).join('')));
  }
}

registerInit((H) => {
  if (!H?.app) return;
  H.app.openCui = openCui;
  H.app.dblClickAction = dblClick;
  H.app.mouseAction = (slot) => doMouse(slot) || (slot === 'middle2' && getSysvar('MBUTTONPAN', 1) === 0 && !!S().mouse.middle);
  H.app.customizeMenu = (items, mode) => (reviewing() ? items : C.customizeMenu(items, S().menu[mode]));
  H.app.runCuiMacro = run;
  if (!globalThis.document?.getElementById) return;
  // 4. ve 5. düğme tarayıcıda geri / ileri gider; tuval üstünde atanmışsa engellenir
  H.editor?.canvas?.addEventListener?.('mouseup', (e) => { if ((e.button === 3 && S().mouse.b4) || (e.button === 4 && S().mouse.b5)) e.preventDefault(); });
  setTimeout(applyToolbar, 0); // eklentilerin eklediği düğmelerden sonra
});

// ---------------------------------------------------------------- pencere
const TABS = [['keys', t('Klavye')], ['mouse', t('Fare')], ['dbl', t('Çift tık')], ['menu', t('Sağ tık menüsü')], ['toolbar', t('Araç çubuğu')], ['alias', t('Takma adlar ve aktarım')]];
const MODE_NAMES = { default: t('Boşta (seçim yok)'), edit: t('Nesne seçiliyken'), command: t('Komut sürerken') };
const SLOT_NAMES = { middle2: t('Orta düğme, çift tık'), middle: t('Orta düğme (kaydırma kapalıyken)'), b4: t('4. düğme (geri)'), b5: t('5. düğme (ileri)') };
const DBL_NAMES = { '*': t('Diğer bütün nesneler'), LINE: t('Çizgi'), LWPOLYLINE: 'Polyline', CIRCLE: t('Daire'), ARC: t('Yay'), ELLIPSE: t('Elips'), SPLINE: 'Spline', TEXT: t('Tek satırlı yazı'), MTEXT: t('Çok satırlı yazı'), INSERT: t('Blok'), HATCH: t('Tarama'), DIMENSION: t('Ölçü'), MULTILEADER: t('Çoklu kılavuz'), LEADER: t('Kılavuz'), TABLE: t('Tablo') };
const slotDefault = (s) => (s === 'middle2' ? t('Tümünü göster (yerleşik)') : t('Atanmamış'));

/** Çok satırlı makro tek satırlık alanda ' ⏎ ' ile gösterilir; düzenleyince satırlar korunur */
const showMac = (m) => m.replace(/\n/g, ' ⏎ '), readMac = (s) => s.replace(/[ \t]*⏎[ \t]*/g, '\n');

/** Makro denetimi (kullanıcının kendi yazdığı): sözdizimi hatası ya da bilinmeyen komut uyarısı */
function macroNote(m) {
  if (!m.trim()) return { bad: true, text: t('Komut boş') };
  const { steps, errors } = P.parseMacro(m);
  if (errors.length) return { bad: true, text: errors[0].msg };
  const first = steps.find((s) => s.t !== 'cancel'), w = first?.t === 'word' ? first.text : first?.t === 'script' ? first.tokens[0] : '';
  if (typeof w === 'string' && w && !P.isValueWord(w) && !commandId(w.replace(/^[_.'-]+/, '')) && !commandId(w) && !getHost()?.app?.aliases?.[w.toUpperCase()]) return { bad: false, text: t('Uyarı: "{w}" adlı komut bulunamadı', { w }) };
  return { bad: false, text: P.describeMacro(m).steps.join(' → ') };
}

export function openCui(tab = 'keys') {
  const H = getHost();
  if (!H) return null;
  injectStyle(); injectCss();
  const { h } = H;
  let d = structuredClone(S()), list = shortcutApi.list(), active = TABS.some(([k]) => k === tab) ? tab : 'keys', q = '';
  const dlg = () => document.getElementById('dlg');
  dlg()?.classList.add('vc-opt-dlg');
  return H.openDlg((f, resolve, close) => {
    const body = h('div', { class: 'vc-opt-body vc-cui', role: 'tabpanel', id: 'vc-cui-panel' }), note = h('p', { class: 'vc-opt-err', role: 'status' });
    const say = (s = '') => { note.textContent = s; };
    const commit = () => { const ok = shortcutApi.set(list); return save(d) && ok; };
    const cmds = h('datalist', { id: 'vc-cui-cmds' }, ...[...new Set([...Object.keys(COMMANDS), ...Object.keys(registry.commands)])].sort().map((c) => h('option', { value: c })));
    const macroIn = (v, on) => {
      const m = h('small', { class: 'muted' }), i = h('input', { type: 'text', class: 'vc-cui-mac', list: 'vc-cui-cmds', spellcheck: 'false', value: showMac(v), placeholder: t('komut ya da makro (ör. PL ya da ^C^CLINE; satır arası ⏎)'), 'aria-label': t('Komut ya da makro'), maxlength: '2000', oninput: () => { const n = macroNote(readMac(i.value)); m.textContent = n.text; m.className = n.bad ? 'vc-cui-bad' : 'muted'; on(readMac(i.value)); } });
      return { el: h('span', { class: 'vc-cui-m' }, i, m), input: i };
    };
    /** Eylem seçimi + makro alanı; default seçilince kayıt silinir */
    const actionRow = (label, map, key, acts, defText) => {
      const cur = map[key], mac = macroIn(cur?.macro || '', (v) => { if (v.trim() && !macroNote(v).bad) map[key] = { act: 'macro', macro: v }; else delete map[key]; });
      const names = { default: defText, props: t('Özellikler paletini aç'), none: t('Hiçbir şey yapma'), macro: t('Komut / makro çalıştır') };
      const s = h('select', { 'aria-label': label, 'data-key': key, onchange: () => { mac.el.hidden = s.value !== 'macro'; if (s.value === 'default') delete map[key]; else if (s.value === 'macro') { if (mac.input.value.trim()) map[key] = { act: 'macro', macro: readMac(mac.input.value) }; else delete map[key]; mac.input.focus(); } else map[key] = { act: s.value }; } }, ...acts.map((a) => h('option', { value: a, selected: a === (cur?.act || 'default') }, names[a])));
      mac.el.hidden = cur?.act !== 'macro';
      return h('div', { class: 'vc-opt-row' }, h('span', {}, label), s, mac.el);
    };
    const adder = (items, redraw) => { // özel öğe listesi + ekleme satırı
      const lbl = h('input', { type: 'text', maxlength: String(P.LIMITS.label), placeholder: t('Ad'), 'aria-label': t('Ad') });
      let v = ''; const mac = macroIn('', (x) => { v = x; });
      return h('div', {}, ...items.map((a, i) => h('div', { class: 'vc-opt-row' }, h('span', {}, h('b', {}, a.label), ' — ', a.macro), h('button', { class: 'btn small danger', type: 'button', 'aria-label': t('{name} öğesini sil', { name: a.label }), onclick: () => { items.splice(i, 1); redraw(); } }, t('Sil')))),
        h('div', { class: 'vc-opt-row' }, lbl, mac.el, h('button', { class: 'btn small', type: 'button', onclick: () => { const n = macroNote(v); if (n.bad) { say(n.text); return; } items.push({ label: lbl.value.trim() || v.trim().slice(0, 30), macro: v }); say(); redraw(); } }, t('Ekle'))));
    };

    // ---- klavye
    function keysTab() {
      let combo = '', editing = null, item = null;
      const cap = h('input', { type: 'text', class: 'vc-cui-key', readOnly: true, placeholder: t('tıklayıp tuşlara basın (ör. Ctrl+Shift+X)'), 'aria-label': t('Tuş birleşimi'), onkeydown: (e) => {
        const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
        if (plain && (e.key === 'Tab' || e.key === 'Escape')) return; // odak geçişi / pencereyi kapat
        e.preventDefault(); e.stopPropagation();
        if (e.getModifierState?.('AltGraph')) { say(t('AltGr birleşimleri kullanılamaz')); return; }
        const typed = P.typedComboFromEvent(e), c = typed && P.RESERVED_SHORTCUTS[typed] ? typed : P.comboFromEvent(e);
        if (!c) return;
        if (plain && !e.shiftKey && (e.key === 'Backspace' || e.key === 'Delete')) { combo = ''; cap.value = ''; status(); return; }
        combo = c; cap.value = c; status();
      } });
      const lbl = h('input', { type: 'text', maxlength: String(P.LIMITS.label), placeholder: t('açıklama (isteğe bağlı)'), 'aria-label': t('Açıklama') });
      let macro = ''; const mac = macroIn('', (v) => { macro = v; item = null; });
      const over = h('button', { class: 'btn small', type: 'button', hidden: true, onclick: () => put(true) }, t('Üzerine yaz'));
      const add = h('button', { class: 'btn small primary', type: 'button', onclick: () => put(false) }, t('Ata'));
      const check = () => C.checkCombo(combo, list, d.keys, editing);
      function status() {
        const v = combo ? check() : null;
        over.hidden = !v?.conflict; add.disabled = !v?.ok;
        say(!v ? '' : v.ok ? (v.builtin ? t('Dikkat: VoltCAD kısayolu "{name}" değiştirilecek', { name: v.builtin }) : t('{c}: uygun', { c: v.combo })) : `${v.combo || combo}: ${v.reason}`);
      }
      function put(force) {
        const v = check();
        if (!v.ok && !(force && v.conflict)) { say(v.reason); return; }
        const n = item ? { bad: false } : macroNote(macro);
        if (n.bad && !(v.builtin && !macro.trim())) { say(n.text); return; } // yerleşik tuşta boş komut: tuşu kapatır
        if (editing) { list = list.filter((b) => b.combo !== editing); d.keys = d.keys.filter((k) => k.combo !== editing); }
        list = list.filter((b) => b.combo !== v.combo); d.keys = d.keys.filter((k) => k.combo !== v.combo);
        if (v.builtin) d.keys.push({ combo: v.combo, macro: macro.trim() ? macro : '' });
        else if (list.length < P.LIMITS.shortcuts) list.push({ combo: v.combo, label: lbl.value.trim(), ...(item ? { itemId: item } : { macro }) });
        else { say(t('En çok {n} kısayol saklanabilir', { n: P.LIMITS.shortcuts })); return; }
        render(); say(t('{c} atandı; Uygula ya da Tamam ile kaydedilir.', { c: v.combo }));
      }
      const load = (r) => {
        const b = list.find((x) => x.combo === r.combo), k = d.keys.find((x) => x.combo === r.combo);
        editing = b || k ? r.combo : null; combo = r.combo; cap.value = r.combo; lbl.value = b?.label || ''; item = b?.itemId || null; macro = b?.macro || k?.macro || '';
        mac.input.value = item ? shortcutApi.itemText(item) : showMac(macro); status(); mac.input.focus();
      };
      const drop = (r) => { list = list.filter((b) => b.combo !== r.combo); d.keys = d.keys.filter((k) => k.combo !== r.combo); render(); };
      const tb = h('tbody');
      const fill = () => {
        const words = P.normalizeCombo(q) ? [q] : q.split(/\s+/).filter(Boolean), low = (s) => String(s).toLocaleLowerCase('tr-TR');
        const rows = C.keyRows(list, d, (b) => (b.itemId ? shortcutApi.itemText(b.itemId) : b.macro)).filter((r) => words.every((w) => low(`${r.combo} ${r.label} ${r.target}`).includes(low(w))));
        tb.replaceChildren(...rows.map((r) => h('tr', { class: r.kind }, h('td', {}, r.combo), h('td', {}, r.label), h('td', {}, r.target), h('td', {},
          r.editable ? h('button', { class: 'btn small', type: 'button', 'aria-label': t('{c} kısayolunu değiştir', { c: r.combo }), onclick: () => load(r) }, t('Değiştir')) : null,
          r.kind === 'user' ? h('button', { class: 'btn small danger', type: 'button', onclick: () => drop(r) }, t('Sil')) : r.kind === 'override' ? h('button', { class: 'btn small', type: 'button', onclick: () => drop(r) }, t('Geri al')) : null))));
      };
      const find = h('input', { type: 'search', class: 'vc-opt-q', value: q, placeholder: t('Kısayol ya da komut ara…'), 'aria-label': t('Kısayol ara'), oninput: () => { q = find.value.trim(); fill(); }, onkeydown: (e) => { if (e.key === 'Enter') e.preventDefault(); } });
      fill(); add.disabled = true;
      return [h('div', { class: 'vc-cui-wide' }, h('div', { class: 'vc-opt-row' }, cap, mac.el, lbl, add, over), h('p', { class: 'muted' }, t('Yerleşik bir kısayolu boş komutla atarsanız tuş kapatılır.')), find, h('div', { class: 'vc-cui-scroll' }, h('table', {}, tb)))];
    }
    const mouseTab = () => [h('div', { class: 'vc-cui-wide' }, ...C.MOUSE_SLOTS.map((s) => actionRow(SLOT_NAMES[s], d.mouse, s, ['default', 'none', 'macro'], slotDefault(s))), h('p', { class: 'muted' }, t('Orta düğmeyle kaydırma, tekerlek hızı ve yönü Seçenekler › Kullanıcı tercihleri sekmesindedir (MBUTTONPAN, ZOOMFACTOR, ZOOMWHEEL).')))];
    const dblTab = () => [h('div', { class: 'vc-cui-wide' }, ...C.DBL_TYPES.map((ty) => actionRow(DBL_NAMES[ty], d.dbl, ty, ['default', 'props', 'none', 'macro'], ty === '*' ? t('Düzenle (yerleşik)') : t('Genel ayarı izle'))), h('p', { class: 'muted' }, t('Makro, çift tıklanan nesne seçiliyken çalışır. Çift tıklayınca düzenlemeyi tümüyle kapatmak için DBLCLKEDIT 0 yapın.')))];
    function menuTab() {
      const ctx = { ...menuContext(H), last: 'LINE', selCount: 1, toolItems: [], options: [] };
      return C.MENU_MODES.map((m) => {
        const x = d.menu[m] ||= { hide: [], add: [] };
        let items = []; try { items = buildCanvasMenu(m, ctx).filter((i) => i !== '-' && i.id && !/^(opt|recent):/.test(i.id)); } catch { /* bağlam yok */ }
        const fixed = C.FIXED_MENU[m] || [];
        return h('fieldset', {}, h('legend', {}, MODE_NAMES[m]), ...items.map((i) => { const c = h('input', { type: 'checkbox', checked: !x.hide.includes(i.id), disabled: fixed.includes(i.id), 'data-id': i.id, onchange: () => { x.hide = x.hide.filter((k) => k !== i.id); if (!c.checked) x.hide.push(i.id); } }); return h('label', { class: 'vc-opt-row' }, c, h('span', {}, i.id === 'repeat' ? t('Son komutu tekrarla') : i.label)); }), adder(x.add, render));
      });
    }
    function toolbarTab() {
      const tb = d.toolbar, all = builtins || [], plan = C.toolbarPlan(all.map((x) => x.id), tb);
      const move = (i, by) => { const o = plan.map((p) => p.id), [x] = o.splice(i, 1); o.splice(i + by, 0, x); tb.order = o; render(); body.querySelector(`[data-mv="${x}:${by}"]`)?.focus?.(); };
      return [h('div', { class: 'vc-cui-wide' }, h('h3', {}, t('Özel düğmeler')), adder(tb.add, render), h('h3', {}, t('Yerleşik düğmeler')),
        h('div', { class: 'vc-cui-scroll' }, ...plan.map((p, i) => { const c = h('input', { type: 'checkbox', checked: !p.hidden, 'data-id': p.id, onchange: () => { tb.hide = tb.hide.filter((k) => k !== p.id); if (!c.checked) tb.hide.push(p.id); } }), title = all.find((x) => x.id === p.id)?.title || p.id;
          return h('div', { class: 'vc-opt-row' }, h('label', {}, c, h('span', {}, title)), h('button', { class: 'btn small', type: 'button', disabled: i === 0, 'data-mv': `${p.id}:-1`, 'aria-label': t('{name}: yukarı taşı', { name: title }), onclick: () => move(i, -1) }, '↑'), h('button', { class: 'btn small', type: 'button', disabled: i === plan.length - 1, 'data-mv': `${p.id}:1`, 'aria-label': t('{name}: aşağı taşı', { name: title }), onclick: () => move(i, 1) }, '↓')); })))];
    }
    const leave = (fn) => () => { if (!commit()) return; resolve(null); close(); setTimeout(fn, 0); };
    const aliasTab = () => [h('div', { class: 'vc-cui-wide' },
      h('div', { class: 'vc-opt-row' }, h('button', { class: 'btn', type: 'button', onclick: leave(() => H.editor.run('ALIASEDIT')) }, t('Komut takma adları (PGP)…')), h('span', { class: 'muted' }, t('Takma adların kendi içe / dışa aktarması vardır (.pgp).'))),
      h('div', { class: 'vc-opt-row' }, h('button', { class: 'btn', type: 'button', onclick: () => exportFile(d, list) }, t('Özelleştirmeyi dışa aktar…')), h('button', { class: 'btn', type: 'button', onclick: leave(importFile) }, t('Özelleştirmeyi içe aktar…'))),
      h('p', { class: 'muted' }, t('İçe aktarılan dosya yalnız var olan komutlara bağlanabilir; LISP ifadesi ve kod yükleyen komutlar alınmaz.')),
      h('div', { class: 'vc-opt-row' }, h('button', { class: 'btn danger', type: 'button', onclick: () => { d = C.emptyCui(); list = list.filter((b) => b.itemId); render(); say(t('Bütün özelleştirmeler varsayılana döndü; Uygula ya da Tamam ile kaydedilir.')); } }, t('Hepsini sıfırla'))))];

    const VIEWS = { keys: keysTab, mouse: mouseTab, dbl: dblTab, menu: menuTab, toolbar: toolbarTab, alias: aliasTab };
    const btns = TABS.map(([k, l]) => h('button', { type: 'button', role: 'tab', 'data-tab': k, 'aria-controls': 'vc-cui-panel', onclick: () => { active = k; render(); } }, l));
    const bar = h('div', { class: 'vc-ds-tabs', role: 'tablist', 'aria-label': t('Özelleştirme sekmeleri'), onkeydown: (e) => {
      const i = TABS.findIndex(([k]) => k === active), n = TABS.length, j = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i + n - 1) % n : -1;
      if (j >= 0) { e.preventDefault(); active = TABS[j][0]; render(); btns[j].focus(); }
    } }, ...btns);
    function render() {
      say();
      btns.forEach((b, i) => { const on = TABS[i][0] === active; b.className = on ? 'vc-ds-tab on' : 'vc-ds-tab'; b.setAttribute('aria-selected', String(on)); b.setAttribute('tabindex', on ? '0' : '-1'); });
      body.replaceChildren(...VIEWS[active]());
    }
    f.append(h('h2', {}, t('Kullanıcı arayüzünü özelleştir')), cmds, bar, body, note, h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { commit(); resolve(true); close(); } }, t('Tamam')),
      h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
      h('button', { class: 'btn', type: 'button', onclick: () => { if (commit()) say(t('Kaydedildi.')); } }, t('Uygula'))));
    render();
  }).then((v) => { if (!dlg()?.open) dlg()?.classList.remove('vc-opt-dlg'); return v; });
}

// ---------------------------------------------------------------- içe / dışa aktarma
export function exportFile(d = S(), list = shortcutApi.list()) {
  getHost()?.saveBlob('voltcad-ozellestirme.voltcad-cui.json', C.exportCui(d, list), 'application/json', [{ name: t('VoltCAD özelleştirme'), extensions: ['json'] }]);
}
export async function importFile() {
  const H = getHost();
  try { const txt = await pickText(); if (txt != null) await importDialog(txt); } catch (err) { H?.toast(err.message, true); }
}
/** Önizleme: ne eklenecek, ne onay istiyor, ne reddedildi. Dosyadaki hiçbir şey çalıştırılmaz */
export function importDialog(txt) {
  const H = getHost(), { h } = H, plan = C.planImport(txt, importOpts()), ok = plan.entries.filter((e) => !e.multi), ask = plan.entries.filter((e) => e.multi), yes = new Set();
  const sec = (title, rows) => (rows.length ? h('fieldset', {}, h('legend', {}, title), h('div', { class: 'vc-cui-scroll' }, ...rows)) : null);
  return H.openDlg((f, resolve, close) => {
    injectStyle(); injectCss();
    const rep = h('input', { type: 'checkbox' });
    const parts = [
      h('h2', {}, t('Özelleştirmeyi içe aktar')),
      h('p', { class: 'muted' }, t('Bu dosyayı tanımadığınız birinden aldıysanız komutları okuyun. İçe aktarma sırasında hiçbir komut çalıştırılmaz.')),
      sec(tn(ok.length, 'Eklenecek ({n})', 'Eklenecek ({n})'), ok.map((e) => h('div', { class: 'vc-opt-row' }, h('b', {}, e.where), h('code', {}, e.macro)))),
      sec(tn(ask.length, 'Birden çok adımlı makro: onaylarsanız eklenir ({n})', 'Birden çok adımlı makrolar: onayladıklarınız eklenir ({n})'), ask.map((e) => h('label', { class: 'vc-opt-row' }, h('input', { type: 'checkbox', onchange: (ev) => { if (ev.target.checked) yes.add(e); else yes.delete(e); } }), h('b', {}, e.where), h('code', {}, e.macro)))),
      sec(tn(plan.rejected.length, 'Alınmayacak ({n})', 'Alınmayacak ({n})'), plan.rejected.map((e) => h('div', { class: 'vc-opt-row' }, h('b', {}, e.where), h('code', {}, e.macro), h('small', { class: 'vc-cui-bad' }, e.reason)))),
      sec(t('Diğer ayarlar'), C.baseRows(plan.base).map((e) => h('div', { class: 'vc-opt-row' }, h('b', {}, e.where), h('span', {}, e.text)))),
      h('label', { class: 'vc-opt-row' }, rep, h('span', {}, t('Mevcut özelleştirmenin yerine geçsin (işaretlenmezse eklenir; aynı tuşta dosyadaki kazanır)'))),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', autofocus: true, onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => {
          const r = C.applyImport(plan, S(), shortcutApi.list(), { replace: rep.checked, accept: (e) => !e.multi || yes.has(e) });
          shortcutApi.set(r.shortcuts); save(r.state);
          H.toast(tn(ok.length + yes.size, '{n} atama içe aktarıldı', '{n} atama içe aktarıldı')); resolve(true); close();
        } }, t('İçe aktar'))),
    ];
    f.append(...parts.filter(Boolean));
  });
}

function injectCss() {
  if (!globalThis.document?.head || document.getElementById('vc-cui-css')) return;
  const s = document.createElement('style'); s.setAttribute('id', 'vc-cui-css');
  s.textContent = `
.vc-cui-wide { grid-column: 1 / -1; min-width: 0; }
.vc-cui-wide h3 { margin: 8px 0 4px; font-size: 13px; }
.vc-cui .vc-opt-row { flex-wrap: wrap; }
.vc-cui-m { display: flex; flex-direction: column; flex: 2 1 200px !important; }
.vc-cui-m[hidden] { display: none; }
.vc-opt-row input[type=text].vc-cui-mac { width: 100%; font-family: var(--font-mono); }
.vc-opt-row input[type=text].vc-cui-key { width: 15em; }
.vc-cui-scroll { max-height: 280px; overflow: auto; }
.vc-cui .vc-cui-scroll { max-height: none; overflow: visible; }
.vc-cui tr.override td:first-child { font-weight: 700; }
.vc-cui tr.builtin { color: var(--muted); }
.vc-cui-bad { color: var(--danger, #ff6b6b); }
.vc-opt-row code { overflow-wrap: anywhere; white-space: pre-wrap; flex: 1; }
.tool.vc-cui-btn { font-size: 11px; font-weight: 600; overflow: hidden; }
`;
  document.head.append(s);
}
