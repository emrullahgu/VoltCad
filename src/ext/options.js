// Ü5.5 — OPTIONS (OP, SECENEKLER): AutoCAD sekmeli Seçenekler penceresi ve seçeneklerin canlı uygulanması.
// Model: src/options/schema.js · değişkenler: src/options/sysvars.js · belge: docs/features/options.md
//   +OPTIONS  sekme numarasıyla açar (AutoCAD: 0 Dosyalar …)
import { registerCommand, registerAction, registerTool, registerInit, registerMenuItem, registry, getHost, getSysvar } from '../ext-api.js';
import { SYSVARS } from '../sysvars.js';
import { COMMANDS, resolveCommand } from '../editor.js';
import { ACI } from '../colors.js';
import { rememberBits, rememberedBits } from './ctxmenu.js';
import * as O from '../options/schema.js';
import { parseColor } from '../options/sysvars.js';
import { t, tn } from '../i18n.js';

const LAST_TAB = 'voltcad.options.tab';
const store = {
  get(k) { try { return globalThis.localStorage?.getItem(k); } catch { return null; } },
  set(k, v) { try { globalThis.localStorage?.setItem(k, v); return true; } catch { return false; } },
};
const ctxOf = (H) => ({ editor: H.editor, app: H.app, doc: H.doc });
const reviewing = () => !!globalThis.document?.body?.classList?.contains('review-mode');

registerCommand(['OPTIONS', 'OP', 'PREFERENCES', 'SECENEKLER', 'SEÇENEKLER'], 'options');
registerAction('options', () => { openOptions(); });
registerCommand(['+OPTIONS', '+SECENEKLER'], 'optionstab');
registerTool('optionstab', (ed) => {
  const tabs = tabList();
  return {
    prompt: t('Sekme numarası [{list}]:', { list: tabs.map((x, i) => `${i} ${x.label}`).join(', ') }),
    onValue(s) {
      const tb = tabs[parseInt(s, 10)];
      if (!tb) { getHost()?.toast(t('0 ile {n} arasında bir sayı girin', { n: tabs.length - 1 }), true); return true; }
      ed.finishTool(); openOptions(tb.id); return true;
    },
    finish() { ed.finishTool(); },
  };
});
registerMenuItem({ label: t('Seçenekler…'), kbd: 'OP', run: () => openOptions() });

// ---------------------------------------------------------------- profil deposu
let profiles = null;
function P() {
  if (!profiles) { let raw = null; try { raw = JSON.parse(store.get(O.PROFILES_KEY) || 'null'); } catch { /* bozuk kayıt */ } profiles = O.normalizeProfiles(raw); }
  return profiles;
}
const saveProfiles = () => { if (!store.set(O.PROFILES_KEY, JSON.stringify(P()))) throw new Error(t('Profil kaydedilemedi: tarayıcı deposu dolu ya da kapalı')); };

/** Geçerli profili güncel değerlerle saklar, sonra adı verilen profili uygular */
export function activateProfile(name) {
  const H = getHost(), S = P(), q = O.findProfile(S, name);
  if (!q || !H) return;
  const cur = O.findProfile(S, S.current);
  if (cur && cur !== q) { cur.values = O.snapshotOptions(SYSVARS, ctxOf(H)); applyValues(q.values); }
  S.current = q.name;
  saveProfiles();
}
/** Profilde olmayan seçenek varsayılana döner (AutoCAD: her profil bütün ayarları taşır) */
function applyValues(raw) {
  const H = getHost(), { values } = O.cleanValues(raw), d = new O.OptionDraft({ ctx: ctxOf(H) });
  d.reset(O.profileVars());
  for (const [k, v] of Object.entries(values)) d.set(k, v);
  return d.apply('profile');
}

// ---------------------------------------------------------------- pencere
const hasCommand = (c) => { const id = resolveCommand(c) ?? registry.commands[c] ?? COMMANDS[c]; return !!id && (!!registry.actions[id] || !!registry.tools[id] || Object.values(COMMANDS).includes(id)); };
const tabList = () => [...O.availableTabs({ hasCommand, hasCall: (f) => !!getHost()?.app?.[f] }), { id: 'profiles', label: t('Profiller'), groups: [] }];

export function openOptions(tab = null) {
  const H = getHost();
  if (!H) return null;
  injectStyle();
  const { h } = H, tabs = tabList(), draft = new O.OptionDraft({ ctx: ctxOf(H) });
  const known = (id) => tabs.some((x) => x.id === id);
  let active = [tab, store.get(LAST_TAB), 'display', tabs[0].id].find(known);
  const dlg = () => globalThis.document?.getElementById('dlg');
  dlg()?.classList.add('vc-opt-dlg');
  return H.openDlg((f, resolve, close) => {
    const body = h('div', { class: 'vc-opt-body', role: 'tabpanel', id: 'vc-opt-panel' });
    const err = h('p', { class: 'vc-opt-err', role: 'alert' });
    const bad = new Map(); // değişken → hata: geçersiz alan varken Uygula çalışmaz
    const apply = h('button', { class: 'btn', type: 'button', onclick: () => { if (commit()) render(); } }, t('Uygula'));
    const reset = h('button', { class: 'btn', type: 'button', title: t('Bu sekmedeki seçenekleri varsayılana döndürür; Uygula ya da Tamam ile kaydedilir'), onclick: () => {
      const vars = O.tabVars(tabs.find((x) => x.id === active)).filter(writable);
      draft.reset(vars); for (const v of vars) bad.delete(v); render();
    } }, t('Sekmeyi sıfırla'));
    const search = h('input', { type: 'search', class: 'vc-opt-q', placeholder: t('Seçenek ya da değişken ara…'), 'aria-label': t('Seçenek ara'), autocomplete: 'off', oninput: () => render(), onkeydown: (e) => {
      if (e.key === 'Enter') e.preventDefault();
      if (e.key === 'Escape' && search.value) { e.preventDefault(); e.stopPropagation(); search.value = ''; render(); }
    } });
    const btns = tabs.map((x) => h('button', { type: 'button', role: 'tab', class: 'vc-ds-tab', 'aria-controls': 'vc-opt-panel', 'data-tab': x.id, onclick: () => show(x.id) }, x.label));
    const bar = h('div', { class: 'vc-ds-tabs', role: 'tablist', 'aria-label': t('Seçenek sekmeleri'), onkeydown: (e) => {
      const i = tabs.findIndex((x) => x.id === active), n = tabs.length;
      const j = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i + n - 1) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
      if (j >= 0) { e.preventDefault(); show(tabs[j].id); btns[j].focus(); }
    } }, ...btns);
    const current = h('span', { class: 'muted' });

    const writable = (sv) => { const e = SYSVARS.entry(sv); return !!e && !e.readOnly && !(e.scope === 'drawing' && reviewing()); };
    const sync = () => { apply.disabled = !draft.dirty && !bad.size; err.textContent = [...bad.values()][0] || ''; };
    const set = (sv, v) => { try { draft.set(sv, v); bad.delete(sv); } catch (x) { bad.set(sv, x.message); } sync(); };
    function commit() {
      if (bad.size) { sync(); return false; }
      try { draft.apply(); sync(); return true; } catch (x) { err.textContent = x.message; return false; }
    }
    function open(o) { // başka pencere: bekleyen değişiklikler önce uygulanır (uygulamada tek pencere vardır)
      if ((draft.dirty || bad.size) && !commit()) return;
      resolve(null); close();
      setTimeout(() => (o.call ? H.app[o.call](true) : H.editor.run(o.cmd)), 0);
    }
    function field(o) {
      if (o.kind === 'link') return h('div', { class: 'vc-opt-row' }, h('button', { class: 'btn', type: 'button', onclick: () => open(o) }, o.label));
      const e = SYSVARS.entry(o.sv), v = draft.get(o.sv), off = !writable(o.sv);
      const title = `${o.sv} — ${e.desc}`;
      const badge = e.scope === 'drawing' ? h('small', { class: 'vc-opt-dwg', title: t('Çizimle birlikte saklanır') }, t('çizim')) : null;
      const row = (...k) => h('label', { class: 'vc-opt-row', title }, ...k, badge);
      if (o.kind === 'info') return h('div', { class: 'vc-opt-row', title }, h('span', {}, o.label), h('output', { class: 'vc-opt-path' }, String(v || '—')));
      if (o.kind === 'check' || o.kind === 'bit') {
        const i = h('input', { type: 'checkbox', 'data-sv': o.sv, checked: o.kind === 'bit' ? !!(v & o.mask) : !!v, disabled: off, onchange: () => {
          if (o.kind === 'bit') set(o.sv, i.checked ? draft.get(o.sv) | o.mask : draft.get(o.sv) & ~o.mask);
          else if (o.rmb) { if (!i.checked && SYSVARS.get(o.sv)) rememberBits(SYSVARS.get(o.sv)); set(o.sv, i.checked ? SYSVARS.get(o.sv) || rememberedBits() : 0); } // Ü1.9: önceki sağ tık seçimi korunur
          else set(o.sv, i.checked ? o.on ?? 1 : 0);
        } });
        return row(i, h('span', {}, o.label));
      }
      if (o.kind === 'select') {
        const list = O.optionChoices(o), cur = list.some(([k]) => k === v) ? list : [[v, String(v)], ...list];
        const i = h('select', { 'data-sv': o.sv, disabled: off, onchange: () => set(o.sv, i.value) }, ...cur.map(([k, l]) => h('option', { value: String(k), selected: k === v }, l)));
        return row(h('span', {}, o.label), i);
      }
      if (o.kind === 'range') {
        const out = h('output', {}, String(v)), pv = previewBox(o.sv, +v);
        const i = h('input', { type: 'range', 'data-sv': o.sv, min: String(o.min), max: String(o.max), step: String(o.step || 1), value: String(v), disabled: off, oninput: () => { out.textContent = i.value; set(o.sv, i.value); pv?.size(+i.value); } });
        return row(h('span', {}, o.label), i, out, pv?.el);
      }
      if (o.kind === 'color') {
        const auto = e.default === '';
        const i = h('input', { type: 'color', 'data-sv': o.sv, value: v || autoColor(H, o.sv), disabled: off, oninput: () => { set(o.sv, i.value); if (a) a.checked = false; } });
        const a = auto ? h('input', { type: 'checkbox', checked: !v, disabled: off, 'data-auto': o.sv, onchange: () => set(o.sv, a.checked ? '' : i.value) }) : null;
        return h('div', { class: 'vc-opt-row', title }, h('label', {}, h('span', {}, o.label), i), a ? h('label', {}, a, ' ', t('Otomatik')) : null);
      }
      if (o.kind === 'aci') {
        const sw = h('span', { class: 'vc-opt-sw' }), paint = (n) => { sw.style.background = aciHex(n) || 'transparent'; };
        const i = h('input', { type: 'number', 'data-sv': o.sv, min: String(e.min ?? 0), max: String(e.max ?? 255), step: '1', value: String(v), disabled: off, oninput: () => { set(o.sv, i.value); paint(+i.value); } });
        paint(+v);
        return row(h('span', {}, o.label), i, sw);
      }
      const lim = o.kind === 'num' ? { min: String(e.min ?? 0), ...(e.max != null ? { max: String(e.max) } : {}), step: e.type === 'real' ? 'any' : '1' } : {};
      const i = h('input', { type: o.kind === 'num' ? 'number' : 'text', 'data-sv': o.sv, value: String(v ?? ''), disabled: off, ...lim, oninput: () => set(o.sv, i.value) });
      return row(h('span', {}, o.label), i);
    }
    function render() {
      bad.clear(); sync(); // alanlar taslaktan yeniden çizilir: geçersiz metin kalmaz
      current.textContent = t('Geçerli profil: {name}', { name: P().current });
      const q = search.value.trim();
      btns.forEach((b, i) => { const here = tabs[i].id === active, on = !q && here; b.className = on ? 'vc-ds-tab on' : 'vc-ds-tab'; b.setAttribute('aria-selected', String(on)); b.setAttribute('tabindex', here ? '0' : '-1'); });
      reset.disabled = !!q || active === 'profiles';
      if (q) {
        const hits = O.searchOptions(tabs, q);
        body.replaceChildren(...(hits.length ? hits.map((x) => h('div', { class: 'vc-opt-hit' }, h('button', { type: 'button', class: 'link', onclick: () => show(x.tab) }, `${x.tabLabel} › ${x.group}`), field(x.o))) : [h('p', { class: 'muted' }, t('Eşleşen seçenek yok.'))]));
        return;
      }
      if (active === 'profiles') { body.replaceChildren(profileTab()); return; }
      body.replaceChildren(...tabs.find((x) => x.id === active).groups.map(([l, items]) => h('fieldset', {}, h('legend', {}, l), ...items.map(field))));
    }
    function show(id) { active = id; search.value = ''; store.set(LAST_TAB, id); render(); }

    function profileTab() {
      const S = P();
      const list = h('select', { size: '8', 'aria-label': t('Kullanılabilir profiller') }, ...S.items.map((p) => h('option', { value: p.name, selected: p.name === S.current }, p.name === S.current ? t('{name} (geçerli)', { name: p.name }) : p.name)));
      const picked = () => list.value || S.current;
      const name = h('input', { type: 'text', maxlength: '80', placeholder: t('Profil adı'), 'aria-label': t('Profil adı'), onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); act(add); } } });
      const fail = (x) => { err.textContent = x.message; };
      const act = (fn) => { try { const r = fn(); if (r?.then) r.then(render, fail); else render(); } catch (x) { fail(x); } };
      const add = () => { if (draft.dirty && !commit()) throw new Error(err.textContent); O.addProfile(S, name.value, O.snapshotOptions(SYSVARS, ctxOf(H))); saveProfiles(); };
      const b = (label, fn) => h('button', { class: 'btn', type: 'button', onclick: () => act(fn) }, label);
      return h('div', { class: 'vc-opt-prof' }, list, h('div', { class: 'vc-opt-pb' },
        b(t('Geçerli yap'), () => { draft.clear(); activateProfile(picked()); }),
        name, b(t('Listeye ekle'), add),
        b(t('Yeniden adlandır'), () => { O.renameProfile(S, picked(), name.value); saveProfiles(); }),
        b(t('Sil'), () => { O.removeProfile(S, picked()); saveProfiles(); }),
        b(t('Dışa aktar…'), () => {
          const p = O.findProfile(S, picked()), values = p.name === S.current ? O.snapshotOptions(SYSVARS, ctxOf(H)) : p.values;
          H.saveBlob(`${p.name}.voltcad-options.json`, O.exportProfileText({ name: p.name, values }), 'application/json', [{ name: t('Seçenek profili'), extensions: ['json'] }]);
        }),
        b(t('İçe aktar…'), () => pickText().then((txt) => {
          if (txt == null) return;
          const r = importProfile(txt);
          H.toast(t('"{name}" profili eklendi; "Geçerli yap" ile uygulayın.', { name: r.name }) + (r.skipped ? ' ' + tn(r.skipped, '{n} bilinmeyen ya da geçersiz ayar atlandı.', '{n} bilinmeyen ya da geçersiz ayar atlandı.') : ''));
        })),
        b(t('Profili sıfırla'), () => { draft.clear(); const p = O.findProfile(S, picked()); p.values = {}; if (p.name === S.current) applyValues({}); saveProfiles(); }),
        h('p', { class: 'muted' }, t('Profil bütün seçenekleri saklar; çizimde saklananlar ve otomatik kayıt ayarları hariç. Klavye ve fare atamaları CUI penceresinden aktarılır.'))));
    }

    f.append(
      h('h2', {}, t('Seçenekler')),
      h('div', { class: 'vc-opt-top' }, current, search),
      bar, body, err,
      h('div', { class: 'actions' }, reset, h('span', { style: 'flex:1' }),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { if (commit()) { resolve(true); close(); } } }, t('Tamam')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), apply),
    );
    render();
  }).then((v) => { if (!dlg()?.querySelector?.('.vc-opt-body') || !dlg()?.open) dlg()?.classList.remove('vc-opt-dlg'); return v; });
}

/** Güvenilmeyen profil metni → listeye eklenir (uygulanmaz); ad çakışırsa numaralanır */
export function importProfile(txt) {
  const p = O.parseProfileText(txt), S = P();
  let name = p.name;
  for (let i = 2; O.findProfile(S, name); i++) name = `${p.name.slice(0, 74)} (${i})`;
  O.addProfile(S, name, p.values);
  saveProfiles();
  return { name, skipped: p.skipped };
}
/** Dosya seçtirip metnini verir; vazgeçilirse null */
export function pickText(accept = '.json,application/json') {
  return new Promise((res, rej) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.addEventListener('change', () => { const f = i.files?.[0]; if (!f) res(null); else if (f.size > 2 * 1024 * 1024) rej(new Error(t('Dosya çok büyük'))); else f.text().then(res, rej); });
    i.addEventListener('cancel', () => res(null));
    i.click();
  });
}

function aciHex(n) {
  const c = n > 0 ? ACI[n] : null;
  if (c == null) return '';
  return typeof c === 'number' ? '#' + c.toString(16).padStart(6, '0') : Array.isArray(c) ? '#' + c.map((x) => x.toString(16).padStart(2, '0')).join('') : String(c);
}
function autoColor(H, sv) {
  const d = H.renderer?.themeDark !== false;
  return { VCMODELBG: d ? '#1b1f24' : '#ffffff', VCPAPERBG: d ? '#1b1f24' : '#ffffff', VCLAYOUTBG: d ? '#121418' : '#d9dde3', VCCURSORCOLOR: d ? '#ffffff' : '#000000', VCGRIDCOLOR: d ? '#2a2f36' : '#eeeeee', VCTRACKCOLOR: '#00e676' }[sv] || '#808080';
}
// Küçük önizleme: seçim kutusu, tutamaç, işaretçi ve açıklık boyu
const PREVIEW = { PICKBOX: (v) => 2 * v, GRIPSIZE: (v) => 2 * v, VCSNAPSIZE: (v) => 2 * (v + 1), APERTURE: (v) => 2 * v };
function previewBox(sv, v) {
  if (!PREVIEW[sv]) return null;
  const s = getHost().h('i', { class: 'vc-opt-pv', 'aria-hidden': 'true' });
  const size = (n) => { s.style.width = s.style.height = `${Math.min(60, PREVIEW[sv](n))}px`; };
  size(v);
  return { el: s, size };
}

export function injectStyle() {
  if (!globalThis.document?.head || document.getElementById('vc-opt-css')) return;
  const s = document.createElement('style');
  s.setAttribute('id', 'vc-opt-css');
  s.textContent = `
.vc-opt-dlg { width: min(820px, calc(100vw - 24px)); }
.vc-opt-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.vc-opt-q { width: min(280px, 100%); padding: 6px 10px; background: var(--bg); color: var(--fg); border: 1px solid var(--control); border-radius: 7px; }
.vc-opt-body { height: min(calc(56vh / var(--vc-ui-zoom, 1)), 460px); overflow: auto; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr)); gap: 8px 12px; align-content: start; }
.vc-opt-body fieldset { border: 1px solid var(--line); border-radius: 6px; padding: 6px 10px 10px; margin: 0; min-width: 0; }
.vc-opt-row { display: flex; align-items: center; gap: 8px; padding: 3px 0; min-height: 26px; }
.vc-opt-row > span, .vc-opt-row label > span { flex: 1; min-width: 0; }
.vc-opt-row label { display: flex; align-items: center; gap: 8px; }
.vc-opt-row label:first-child { flex: 1; }
.vc-opt-row input[type=number] { width: 6em; }
.vc-opt-row input[type=text] { width: 11em; }
.vc-opt-row select { max-width: 60%; }
.vc-opt-row input[type=range] { width: 110px; }
.vc-opt-row output { min-width: 2.2em; text-align: end; }
.vc-opt-row .vc-opt-path { overflow-wrap: anywhere; font: 11.5px var(--font-mono); user-select: text; max-width: 60%; }
.vc-opt-dwg { color: var(--accent2); border: 1px solid var(--line); border-radius: 4px; padding: 0 4px; }
.vc-opt-row > .vc-opt-sw { flex: 0 0 18px; height: 18px; border: 1px solid var(--line); border-radius: 3px; }
.vc-opt-pv { flex: none; border: 1px solid currentColor; box-sizing: border-box; }
.vc-opt-err { color: var(--danger, #ff6b6b); margin: 0; min-height: 1.2em; }
.vc-opt-hit { border-bottom: 1px solid var(--line); padding-bottom: 4px; }
.vc-opt-prof { grid-column: 1 / -1; display: flex; gap: 12px; flex-wrap: wrap; }
.vc-opt-prof select { flex: 1 1 260px; }
.vc-opt-pb { display: flex; flex-direction: column; gap: 6px; flex: 0 1 260px; }
.canvas-wrap.vc-cross:not(.panning) #cad { cursor: none; }
.canvas-wrap.vc-arrow:not(.panning) #cad { cursor: default; }
.canvas-wrap.vc-mpan:not(.panning) #cad { cursor: grabbing; }
.vc-uiz .tab-body, .vc-uiz .status, .vc-uiz #dlg > form { zoom: var(--vc-ui-zoom); }
.vc-cmdz .cmdline label, .vc-cmdz .cmdline input { font-size: var(--vc-cmd-font); }
`;
  document.head.append(s);
}

// ---------------------------------------------------------------- canlı uygulama
const COLOR_KEYS = { VCMODELBG: 'model', VCPAPERBG: 'paper', VCLAYOUTBG: 'sheet', VCGRIDCOLOR: 'grid', VCCURSORCOLOR: 'cursor', VCTRACKCOLOR: 'track' };
export function applyDisplay(H = getHost()) {
  const r = H?.renderer;
  if (!r) return;
  const c = {};
  for (const [sv, k] of Object.entries(COLOR_KEYS)) c[k] = parseColor(getSysvar(sv, '')) || '';
  c.sel = aciHex(getSysvar('SELECTIONEFFECTCOLOR', 0));
  r.colors = c;
  r.lwDefault = getSysvar('LWDEFAULT', 25); r.lwScale = getSysvar('VCLWSCALE', 100) / 100;
  const root = globalThis.document?.documentElement;
  if (root?.classList && root.style?.setProperty) {
    const z = getSysvar('VCUIFONT', 100), cf = getSysvar('VCCMDFONT', 0);
    root.classList.toggle('vc-uiz', z !== 100); root.style.setProperty('--vc-ui-zoom', String(z / 100));
    root.classList.toggle('vc-cmdz', cf > 0); root.style.setProperty('--vc-cmd-font', `${Math.max(8, cf)}px`);
  }
  r.request?.();
}
const LIVE = new Set([...Object.keys(COLOR_KEYS), 'SELECTIONEFFECTCOLOR', 'LWDEFAULT', 'VCLWSCALE', 'VCUIFONT', 'VCCMDFONT', 'CURSORSIZE', 'CURSORTYPE', 'PICKBOX', 'GRIPSIZE', 'GRIPCOLOR', 'TRACKPATH']);

registerInit((H) => {
  if (!H?.app || !H.renderer) return;
  H.app.openOptions = openOptions;
  applyDisplay(H);
  const ed = H.editor, cv = ed?.canvas, wrap = globalThis.document?.getElementById?.('canvasWrap');
  // imleç: tuvaldeki artı yalnız fare / kalemde; dokunmatikte ve ok seçiliyken (CURSORTYPE 1) işletim sistemi imleci
  const cls = (c, on) => wrap?.classList?.[on ? 'add' : 'remove'](c);
  const cross = () => { const m = ed?.pointerKind === 'mouse' || ed?.pointerKind === 'pen', arrow = getSysvar('CURSORTYPE', 0) === 1; cls('vc-cross', m && !arrow); cls('vc-arrow', m && arrow); };
  SYSVARS.on((ev) => { if (ev.type === 'change' && LIVE.has(ev.name)) { applyDisplay(H); cross(); } });
  if (!globalThis.document?.head) return;
  injectStyle();
  for (const type of ['pointermove', 'pointerdown']) cv?.addEventListener?.(type, (e) => { if (e.pointerType !== ed.pointerKind) { ed.pointerKind = e.pointerType; cross(); } }, true);
  cv?.addEventListener?.('pointerdown', (e) => { if (e.button === 1 && getSysvar('MBUTTONPAN', 1)) cls('vc-mpan', true); }); // orta düğmeyle kaydırırken el
  for (const type of ['pointerup', 'pointercancel']) globalThis.window?.addEventListener?.(type, () => cls('vc-mpan', false));
  // AÇIK ZEMİN düğmesi: kullanıcı zemini değiştirmek istiyor; özel zemin renkleri tema geçişini gizlemesin
  document.querySelector?.('[data-toggle="bg"]')?.addEventListener?.('click', () => {
    if (!getSysvar('VCMODELBG', '') && !getSysvar('VCPAPERBG', '')) return;
    for (const n of ['VCMODELBG', 'VCPAPERBG']) SYSVARS.set(n, '', { source: 'user' });
    H.toast?.(t('Özel arka plan renkleri kaldırıldı; tema renkleri kullanılıyor.'));
  });
  if (getSysvar('STARTMODE', 1) === 0) setTimeout(() => startBlank(H), 900); // kurtarma sorusundan (600 ms) sonra
});
/** STARTMODE 0: başlangıç ekranı yerine boş çizim. Dosya, kurtarma ya da açık pencere varsa karışmaz */
export function startBlank(H) {
  const empty = document.getElementById('empty');
  if (!empty || empty.classList.contains('hidden') || document.getElementById('dlg')?.open || document.getElementById('busy')?.classList.contains('on')) return false;
  if (H.modelDoc?.dirty || reviewing()) return false;
  document.getElementById('emptyNew')?.click();
  return true;
}
