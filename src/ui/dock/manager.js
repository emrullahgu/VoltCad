// Ü5.1 — Dock yöneticisi (DOM): paletleri bölgelere, yüzen pencerelere, kenar şeritlerine yerleştirir.
// Durum ve hesap: model.js (saf). Sürükleme: drag.js. Kayıt, komutlar ve kısayollar: src/ext/dock.js.
// Ayrıntı: docs/features/dock.md
//
// Palet gövdeleri main.js'in #tab-<ad> öğeleridir; taşınır, yeniden oluşturulmaz. Sözleşme (eklentiler buna dayanır):
//   - gövde her zaman belgededir (görünmeyen palet #panel içinde park edilir → getElementById / isConnected çalışır)
//   - görünmeyen gövdede .hidden sınıfı vardır; görünür olunca paletin çizimi (render) yeniden çağrılır
//   - .tab[data-tab] düğmeleri #panel'de gizli durur; tıklanınca main.js showTab → open()
import * as M from './model.js';
import { t } from '../../i18n.js';
import { el } from './views.js';
import { RAIL } from './palettes.js';
import { alphaOf, setAlpha, paintAlpha } from './alpha.js';
import { createDrag, trackPointer } from './drag.js';
import { arrowGroup } from '../focus.js';

const OPEN_DELAY = 180, CLOSE_DELAY = 450;
const CMD = M.HOME_ID;

/**
 * @param {object} o
 * @param {Map} o.catalog palet kataloğu (palettes.js buildCatalog)
 * @param {(pid: string) => void} o.render paletin içeriğini çizer
 * @param {(x, y, items, opts) => void} o.showMenu
 * @param {() => object|null} o.load @param {(L) => void} o.save
 * @param {(m: string) => void} o.toast
 * @param {() => Array} o.cmdLines komut satırı geçmişi  @param {() => void} o.openHistory F2 penceresi
 * @param {(pid: string) => void} o.narrow dar düzene (≤ 900 px) geçilince etkin sekme
 * @param {boolean} o.web tarayıcı (kısayol etiketleri Alt+rakam)
 */
export function createDock(o) {
  const $ = (s) => document.querySelector(s);
  const ws = $('.workspace'), panel = $('#panel'), bottom = $('.bottom'), form = $('#cmdForm'), canvasWrap = $('#canvasWrap');
  const rtl = document.documentElement.dir === 'rtl';
  const side = rtl ? 'left' : 'right';
  const { catalog } = o;
  const known = new Set([...catalog.keys(), CMD]);
  const nameOf = (pid) => catalog.get(pid)?.label || pid;
  const shortOf = (pid) => catalog.get(pid)?.short || pid;
  const tip = (pid) => { const k = M.shortcutLabel(pid, { web: o.web }); return k ? `${nameOf(pid)} (${k})` : nameOf(pid); };

  let L = M.normalizeLayout(o.load(), { known, rtl });
  let on = false, saveT = 0, sizes = null;
  let clean = false, hideAll = false;
  const shown = new Set(); // temiz ekranda / tüm paletler gizliyken açılan paletler (yığın taşınsa da görünür kalır)
  let fly = null; // {sid, by} kayarak açılan şerit yığını
  let unrolled = null; // başlığından açılmış otomatik gizli / küçük yüzen yığın
  let front = null;
  let visible = new Set();
  let keyMove = null;
  const stackEls = new Map(); // sid → DOM

  // ---- sabit öğeler
  const zones = {}, strips = {};
  for (const z of M.ZONES) {
    zones[z] = el('div', { class: 'dock-zone', 'data-zone': z, hidden: true });
    zones[z].append(splitter(z));
    strips[z] = el('div', { class: 'dock-strip', 'data-zone': z, hidden: true, role: 'toolbar', 'aria-label': t('Gizlenen paletler') });
    strips[z].addEventListener('pointerleave', () => { if (fly) leave(fly.sid); }); // düğmeler yeniden çizilse de
  }
  const rail = el('nav', { class: 'dock-rail', 'aria-label': t('Paletler') });
  const floats = el('div', { class: 'dock-floats' });

  // ---- komut satırı paleti
  const cmdLog = el('pre', { class: 'dock-cmd-log', dir: 'ltr', tabindex: '0', 'aria-label': t('Komut geçmişi') });
  const cmdBody = el('div', { class: 'dock-cmd hidden' }, cmdLog);
  const grip = el('span', { class: 'cmd-grip', title: t('Komut satırını taşımak için sürükleyin') }, '⋮⋮');
  const hideCmd = t('Komut satırını gizle (Ctrl+9)');
  form.prepend(grip);
  form.append(el('button', { type: 'button', class: 'dock-ctl cmd-x', icon: 'close', title: hideCmd, 'aria-label': hideCmd, onclick: () => close(CMD) }));
  const bodyOf = (pid) => (pid === CMD ? cmdBody : document.getElementById('tab-' + pid));
  const cmdRect = () => ({ x: Math.round(innerWidth * 0.2), y: innerHeight - 260, w: Math.min(720, Math.round(innerWidth * 0.6)), h: 170 });

  // Fareyle tıklama odağı çalmasın (Boşluk/Enter komuta gitsin); klavyeyle odaklanan düğmede tuşlar düğmeye gider
  for (const root of [...Object.values(zones), ...Object.values(strips), rail, floats]) quiet(root);
  // ray ve kenar şeritleri tek Tab durağıdır, ok tuşlarıyla gezilir
  for (const root of [rail, ...Object.values(strips)]) {
    const g = arrowGroup({ root, items: () => [...root.querySelectorAll('button')] });
    root.addEventListener('keydown', (e) => g.key(e));
  }
  /** Düğmeleri yeniden kurar; klavye odağı aynı paletin (ya da aynı sıradaki) düğmesinde kalır */
  function rebuild(root, nodes) {
    const a = document.activeElement, had = !!a && a !== root && root.contains(a);
    const i = had ? [...root.querySelectorAll('button')].indexOf(a) : -1, pid = had ? a.getAttribute('data-pid') : null;
    root.replaceChildren(...nodes);
    if (!had) return;
    const L2 = [...root.querySelectorAll('button')];
    (L2.find((b) => pid && b.getAttribute('data-pid') === pid) || L2[Math.min(Math.max(i, 0), L2.length - 1)])?.focus();
  }
  function quiet(root) {
    root.addEventListener('mousedown', (e) => { if (e.target.closest('button, .dock-title, .dock-split') && !e.target.closest('.dock-body')) e.preventDefault(); });
    root.addEventListener('keydown', (e) => { if (e.target.matches?.('button, summary, .dock-split') && ['Enter', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && !e.ctrlKey) e.stopPropagation(); });
  }

  const drag = createDrag({
    layout: () => L, stackEls, active: () => on, front: () => front,
    inFlow: (s, z) => inFlow(s, z), hides: (s) => hides(s), shortOf,
    rects: () => ({ canvas: canvasWrap, work: ws, home: bottom, form }), cmdRect,
    onCancel: () => sync(),
    onDrop: (id) => { if (id && !M.findStack(L, id)?.zone) front = id; commit(); },
  });
  grip.addEventListener('pointerdown', (e) => drag.start(e, { pids: [CMD] }));
  grip.addEventListener('dblclick', () => { M.place(L, [CMD], { type: 'float', rect: cmdRect() }); commit(); });

  // ------------------------------------------------------------------ yığın DOM'u
  function ctl(ic, label, fn, cls = '') { return el('button', { type: 'button', class: 'dock-ctl ' + cls, icon: ic, title: label, 'aria-label': label, onclick: (e) => { e.stopPropagation(); fn(e); } }); }
  function stackEl(s) {
    const sid = s.id;
    let e = stackEls.get(sid);
    if (e) return e;
    const title = el('header', { class: 'dock-title' });
    const tabs = el('div', { class: 'dock-tabs', role: 'tablist' });
    const body = el('div', { class: 'dock-body' });
    e = el('section', { class: 'dock-stack', 'data-sid': sid, role: 'region' }, title, tabs, body);
    e._ = { title, tabs, body, key: '', t: 0 };
    quiet(e); // kayan yığın doğrudan çalışma alanındadır
    const get = () => M.findStack(L, sid);
    title.addEventListener('pointerdown', (ev) => { if (!ev.target.closest('button')) drag.start(ev, { sid }); });
    title.addEventListener('dblclick', (ev) => { if (!ev.target.closest('button')) toggleFloat(sid); });
    title.addEventListener('contextmenu', (ev) => { ev.preventDefault(); stackMenu(sid, ev.clientX, ev.clientY); });
    tabs.addEventListener('contextmenu', (ev) => { const b = ev.target.closest('.dock-tab'); if (b) { ev.preventDefault(); stackMenu(sid, ev.clientX, ev.clientY, b.dataset.pid); } });
    tabs.addEventListener('keydown', (ev) => {
      const d = { ArrowRight: 1, ArrowLeft: -1 }[ev.key], f = get(), end = { Home: 0, End: -1 }[ev.key];
      if ((!d && end == null) || !f) return;
      ev.preventDefault();
      const n = f.stack.tabs.length, i = (f.stack.tabs.indexOf(f.stack.active) + (rtl ? -d : d) + n) % n;
      activate(sid, d ? f.stack.tabs[i] : f.stack.tabs.at(end));
      tabs.querySelector('.active')?.focus();
    });
    e.addEventListener('pointerdown', () => { if (front !== sid && get()?.zone === null) { front = sid; syncFront(); } });
    e.addEventListener('pointerenter', () => clearTimeout(e._.t));
    e.addEventListener('pointerleave', () => leave(sid));
    title.addEventListener('pointerenter', () => { // yüzen + otomatik gizli: başlığa gelince açılır
      const f = get();
      if (f && !f.zone && f.stack.mode === 'auto' && unrolled !== sid && !drag.busy) { clearTimeout(e._.t); e._.t = setTimeout(() => { unrolled = sid; sync(); }, OPEN_DELAY); }
    });
    stackEls.set(sid, e);
    return e;
  }
  function paintStack(s, zone, isFly = false) {
    const e = stackEl(s), rolled = !zone && s.mode !== 'pin' && unrolled !== s.id;
    e.classList.toggle('float', !zone);
    e.classList.toggle('fly', isFly);
    e.classList.toggle('rolled', rolled);
    paintAlpha(e, L, s.active, !zone || isFly);
    e.setAttribute('aria-label', nameOf(s.active));
    if (!zone) {
      const r = M.clampRect(s.rect, innerWidth, innerHeight);
      Object.assign(e.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px', right: '', bottom: '', flexGrow: '' });
      if (!e.querySelector(':scope > .dock-rs')) for (const k of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) { const h = el('div', { class: 'dock-rs ' + k }); h.addEventListener('pointerdown', (ev) => floatResize(ev, s.id, k)); e.append(h); }
    } else {
      e.querySelectorAll(':scope > .dock-rs').forEach((x) => x.remove());
      if (!isFly) Object.assign(e.style, { left: '', top: '', width: '', height: '', right: '', bottom: '', flexGrow: String(s.weight) });
    }
    const grip = e.querySelector(':scope > .dock-split');
    if (isFly && grip?._z !== zone) { grip?.remove(); e.append(splitter(zone, () => stackEls.get(s.id)?.[M.isVertical(zone) ? 'offsetWidth' : 'offsetHeight'] || L.zones[zone].size)); } else if (!isFly) grip?.remove();
    const key = JSON.stringify([s.tabs, s.active, s.mode, !!zone]);
    if (e._.key === key) return e;
    e._.key = key;
    const { title, tabs } = e._, min = s.mode === 'min', auto = s.mode === 'auto';
    rebuild(title, [el('span', { icon: s.active, style: 'display:grid' }), el('span', { class: 'dock-name', title: tip(s.active) }, nameOf(s.active)),
      ctl('menu', t('Palet menüsü'), (ev) => { const r = ev.currentTarget.getBoundingClientRect(); stackMenu(s.id, r.left, r.bottom + 2); }),
      ctl(auto ? 'auto' : 'pin', auto ? t('Otomatik gizlemeyi kapat (sabitle)') : t('Otomatik gizle'), () => setMode(s.id, auto ? 'pin' : 'auto'), auto ? 'on' : ''),
      ctl(min ? 'max' : 'min', min ? t('Geri yükle') : t('Küçült'), () => setMode(s.id, min ? 'pin' : 'min')),
      ctl('close', t('Kapat'), () => close(s.active))]);
    tabs.classList.toggle('hidden', s.tabs.length < 2);
    rebuild(tabs, s.tabs.map((pid) => {
      const act = pid === s.active;
      const b = el('button', { type: 'button', role: 'tab', class: 'dock-tab' + (act ? ' active' : ''), 'aria-selected': String(act), tabindex: act ? '0' : '-1', 'data-pid': pid, title: tip(pid), icon: pid, onclick: () => activate(s.id, pid) }, el('span', {}, shortOf(pid)));
      b.addEventListener('pointerdown', (ev) => drag.start(ev, { sid: s.id, pids: [pid] }));
      b.addEventListener('auxclick', (ev) => { if (ev.button === 1) { ev.preventDefault(); close(pid); } });
      return b;
    }));
    return e;
  }
  function syncFront() { for (const s of L.floats) stackEls.get(s.id)?.classList.toggle('front', s.id === front); }

  // ------------------------------------------------------------------ eşitleme
  const kept = (s) => s.tabs.some((p) => shown.has(p));
  function hides(s) { return !kept(s) && (hideAll || (clean && !s.tabs.includes(CMD))); }
  /** Sabit yerindeki komut satırı gizli mi */
  const homeHidden = () => hideAll && !shown.has(CMD);
  /** Yığın bölgede yer kaplıyor mu (sabit ve gizlenmemiş) */
  function inFlow(s, z) { return s.mode === 'pin' && (!L.zones[z].hidden || kept(s)) && !hides(s); }
  /** Yalnız gerekiyorsa taşır; kaydırma konumu ve odak korunur */
  function move(node, parent, before = null) {
    if (node.parentNode === parent && node.nextSibling === before) return;
    const act = node.contains(document.activeElement) ? document.activeElement : null;
    const scroll = [node, ...node.querySelectorAll('.tab-body, .dock-cmd-log')].filter((n) => n.scrollTop).map((n) => [n, n.scrollTop]);
    parent.insertBefore(node, before);
    for (const [n, y] of scroll) n.scrollTop = y;
    if (act && act !== document.activeElement) act.focus?.({ preventScroll: true });
  }
  /** Kaldırılan yığının gövdeleri belgede kalsın */
  function park(e) { for (const b of [...e._.body.children]) move(b, panel); }

  function sync({ force = null } = {}) {
    if (!on) return;
    const up = [];
    const alive = new Set(M.allStacks(L).map((s) => s.id));
    if (fly) { const f = M.findStack(L, fly.sid); if (!f?.zone || f.stack.mode === 'pin' || hides(f.stack)) fly = null; }
    // bölgeler
    for (const z of M.ZONES) {
      const flow = L.zones[z].stacks.filter((s) => inFlow(s, z));
      zones[z].hidden = !flow.length;
      const want = [];
      flow.forEach((s, i) => { if (i) want.push(pairSplit(z, flow[i - 1].id, s.id)); want.push(paintStack(s, z)); up.push(s); });
      const edge = zones[z].firstElementChild;
      for (const c of [...zones[z].children]) if (c !== edge && !want.includes(c)) { if (c._) park(c); c.remove(); }
      want.forEach((n, i) => { const cur = zones[z].children[i + 1] ?? null; if (cur !== n) move(n, zones[z], cur); });
      paintStrip(z);
    }
    // kayan yığın
    for (const e of ws.querySelectorAll(':scope > .dock-stack')) if (e.dataset.sid !== fly?.sid) { park(e); e.remove(); }
    if (fly) { const f = M.findStack(L, fly.sid), e = paintStack(f.stack, f.zone, true); if (e.parentNode !== ws) ws.append(e); up.push(f.stack); }
    // yüzenler
    const fl = L.floats.filter((s) => !hides(s)), feet = fl.map((s) => paintStack(s, null));
    for (const c of [...floats.children]) if (!feet.includes(c)) { park(c); c.remove(); }
    feet.forEach((e) => { if (e.parentNode !== floats) floats.append(e); });
    syncFront();
    for (const s of fl) if (!stackEls.get(s.id).classList.contains('rolled')) up.push(s);
    // gövdeler
    const now = new Set(), placed = new Set();
    for (const s of up) {
      now.add(s.active);
      const host = stackEls.get(s.id)._.body;
      for (const pid of s.tabs) { placed.add(pid); const b = bodyOf(pid); if (b && b.parentNode !== host) move(b, host); }
    }
    for (const pid of known) {
      const b = bodyOf(pid);
      if (!b) continue;
      if (!placed.has(pid) && b.parentNode !== panel) move(b, panel);
      b.classList.toggle('hidden', !now.has(pid));
    }
    for (const [sid, e] of stackEls) if (!alive.has(sid)) { e.remove(); stackEls.delete(sid); }
    for (const k of pairs.keys()) if (!k.split('|').every((x) => alive.has(x))) pairs.delete(k);
    for (const b of panel.querySelectorAll('.tab[data-tab]')) b.classList.toggle('active', now.has(b.dataset.tab));
    paintRail(now);
    layoutSizes();
    syncCmd();
    const fresh = [...now].filter((p) => !visible.has(p) || p === force);
    visible = now;
    for (const p of fresh) { if (p === CMD) fillLog(); else o.render(p); }
    bodyOf('x-modules')?._mark?.(); // açık / raydaki işaretleri
  }

  function syncCmd() {
    const f = M.findPalette(L, CMD), docked = !!f && f.where !== 'home';
    if (docked) { if (form.parentNode !== cmdBody) move(form, cmdBody); } else if (form.parentNode !== bottom) move(form, bottom, bottom.firstChild);
    // paleti gizliyse (küçük, otomatik gizli, tüm paletler gizli) de yazılan kaybolmasın: form park yerinde görünmez → alta alınır
    const buried = docked && cmdBody.classList.contains('hidden');
    if (buried) move(form, bottom, bottom.firstChild);
    document.body.classList.toggle('cmd-closed', !f || buried || (!docked && homeHidden()));
    const r = docked && !buried ? cmdBody.getBoundingClientRect() : null;
    form.classList.toggle('ac-down', !!r && r.bottom < 330);
  }
  const logLine = (l) => el('div', { class: l.kind === 'err' ? 'err' : null }, l.text);
  function fillLog() { cmdLog.replaceChildren(...o.cmdLines().slice(-400).map(logLine)); cmdLog.scrollTop = cmdLog.scrollHeight; }
  function onCmdLine(l) {
    if (!visible.has(CMD)) return;
    const end = cmdLog.scrollTop + cmdLog.clientHeight >= cmdLog.scrollHeight - 6;
    cmdLog.append(logLine(l));
    while (cmdLog.childElementCount > 400) cmdLog.firstElementChild.remove();
    if (end) cmdLog.scrollTop = cmdLog.scrollHeight;
  }

  /** Bölge ölçüleri (pencere küçükse çizim alanı korunur) ve kayan yığının yeri */
  function layoutSizes() {
    const sum = (list, k) => list.reduce((a, e) => a + (e ? e[k] : 0), 0); // gizli öğede offsetWidth 0'dır
    const w = ws.clientWidth - sum([$('#toolbar'), strips.left, strips.right, rail], 'offsetWidth');
    const h = ws.clientHeight - sum([strips.top, strips.bottom], 'offsetHeight');
    sizes = M.zoneSizes(L, { w, h }, (z) => !zones[z].hidden);
    for (const z of M.ZONES) zones[z].style[M.isVertical(z) ? 'width' : 'height'] = sizes[z] + 'px';
    if (!fly) return;
    const f = M.findStack(L, fly.sid), e = stackEls.get(fly.sid), wr = ws.getBoundingClientRect();
    let sr = strips[f.zone].getBoundingClientRect();
    if (!sr.width) { const x = f.zone === 'right' ? wr.right : wr.left, y = f.zone === 'bottom' ? wr.bottom : wr.top; sr = { left: x, right: x, top: y, bottom: y, width: wr.width }; } // temiz ekranda şerit yok: pencere kenarı
    const v = M.isVertical(f.zone), px = Math.min(L.zones[f.zone].size, (v ? w : h) - 40) + 'px';
    const st = { left: '', top: '', right: '', bottom: '', width: '', height: '', flexGrow: '' };
    if (v) { st.top = '0'; st.bottom = '0'; st.width = px; if (f.zone === 'left') st.left = sr.right - wr.left + 'px'; else st.right = wr.right - sr.left + 'px'; } else { st.left = sr.left - wr.left + 'px'; st.width = sr.width + 'px'; st.height = px; if (f.zone === 'top') st.top = sr.bottom - wr.top + 'px'; else st.bottom = wr.bottom - sr.top + 'px'; }
    Object.assign(e.style, st);
  }

  // ------------------------------------------------------------------ kenar şeridi (otomatik gizli / küçük)
  let flyT = 0;
  function paintStrip(z) {
    const list = L.zones[z].stacks.filter((s) => s.mode !== 'pin' && !hides(s));
    const s = strips[z];
    s.hidden = !list.length;
    const openPid = fly ? M.findStack(L, fly.sid)?.stack.active : null;
    const key = JSON.stringify([list.map((x) => [x.id, x.tabs, x.mode]), fly?.sid, openPid]);
    if (s._key === key) return;
    s._key = key;
    const isUp = (st, pid) => fly?.sid === st.id && M.findStack(L, st.id)?.stack.active === pid;
    rebuild(s, list.flatMap((st, i) => [i ? el('i') : null, ...st.tabs.map((pid) => {
      const b = el('button', { type: 'button', class: isUp(st, pid) ? 'on' : '', 'data-pid': pid, title: tip(pid), icon: pid, 'aria-expanded': String(isUp(st, pid)) }, el('span', {}, shortOf(pid)));
      b.addEventListener('click', () => { clearTimeout(flyT); if (isUp(st, pid) && fly.by === 'click') { fly = null; sync(); } else openFly(st.id, pid, 'click'); });
      b.addEventListener('pointerenter', (e) => {
        clearTimeout(flyT);
        if (!drag.busy && e.pointerType !== 'touch' && st.mode === 'auto' && !isUp(st, pid)) flyT = setTimeout(() => openFly(st.id, pid, 'hover'), OPEN_DELAY);
      });
      b.addEventListener('pointerleave', () => { clearTimeout(flyT); leave(st.id); });
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); stackMenu(st.id, e.clientX, e.clientY, pid); });
      return b;
    })]).filter(Boolean));
  }
  function openFly(sid, pid, by) {
    const f = M.findStack(L, sid);
    if (!f) return;
    f.stack.active = pid;
    fly = { sid, by };
    commit();
  }
  /** İçinde yazılıyor ya da menü / diyalog açık: kapanmaz */
  function busyIn(e) {
    const a = document.activeElement;
    if (e.querySelector(':scope > .dock-split.drag')) return true;
    return (a && e.contains(a) && a.matches('input, select, textarea, [contenteditable]')) || !!document.querySelector('.vc-cm, #dlg[open]');
  }
  /** İmleç yığından ayrıldı: otomatik gizliyse gecikmeyle kapanır */
  function leave(sid) {
    const e = stackEls.get(sid), f = M.findStack(L, sid);
    if (!e || !f || f.stack.mode !== 'auto') return;
    clearTimeout(e._.t);
    e._.t = setTimeout(() => {
      if (!e.isConnected || !on) return;
      if (e.matches(':hover') || (f.zone && strips[f.zone].matches(':hover'))) return; // yeniden ayrılınca tekrar gelir
      if (busyIn(e) || drag.busy || keyMove) { leave(sid); return; }
      if (fly?.sid === sid && fly.by === 'hover') { fly = null; sync(); } else if (unrolled === sid) { unrolled = null; sync(); }
    }, CLOSE_DELAY);
  }
  document.addEventListener('pointerdown', (e) => {
    if (!on || (!fly && !unrolled)) return;
    if (e.target.closest?.('.dock-stack, .dock-strip, .dock-rail, .vc-cm, .menu-list, dialog')) return;
    fly = null; unrolled = null; sync();
  }, true);

  // ------------------------------------------------------------------ simge rayı
  function paintRail(now) {
    const key = JSON.stringify([L.pins, L.railLabels, [...now].sort()]);
    if (rail._key === key) return;
    rail._key = key;
    rail.classList.toggle('icons', !L.railLabels);
    const btn = (ic, label, title, fn, attrs = {}) => el('button', { type: 'button', icon: ic, title, 'aria-label': title, onclick: fn, ...attrs }, el('span', {}, label));
    const pal = (pid) => btn(pid, shortOf(pid), tip(pid), () => toggle(pid), { 'data-pid': pid, class: now.has(pid) ? 'on' : null, 'aria-pressed': String(now.has(pid)) });
    const pins = L.pins.filter((p) => catalog.has(p) && !RAIL.includes(p));
    rebuild(rail, [
      ...RAIL.filter((p) => catalog.has(p)).map(pal), btn('history', t('Geçmiş'), t('Komut geçmişi (F2)'), () => o.openHistory()), el('hr'),
      ...pins.map((p) => { const b = pal(p); b.addEventListener('contextmenu', (e) => { e.preventDefault(); o.showMenu(e.clientX, e.clientY, [{ label: t('Raydan kaldır'), run: () => { M.togglePin(L, p); commit(); } }]); }); return b; }),
      ...(pins.length ? [el('hr')] : []), pal('x-modules'), el('div', { class: 'sp' }),
      btn('menu', t('Yerleşim'), t('Palet düzeni seçenekleri'), (e) => { const r = e.currentTarget.getBoundingClientRect(); railMenu(rtl ? r.right : r.left, r.top); })]);
  }
  function railMenu(x, y) {
    o.showMenu(x, y, [
      { label: t('Etiketleri göster'), checked: L.railLabels, run: () => { L.railLabels = !L.railLabels; commit(); } },
      { label: t('Nesne seçilince Özellikler öne gelsin'), checked: L.selProps, run: () => { L.selProps = !L.selProps; commit(); } },
      '-',
      { label: t('Komut satırı'), kbd: M.shortcutLabel(CMD, { web: o.web }), checked: isOpen(CMD), run: () => toggle(CMD) },
      { label: t('Tüm paletleri gizle'), kbd: 'Ctrl+Shift+H', checked: hideAll, run: () => setHideAll(!hideAll) },
      { label: t('Temiz ekran'), kbd: 'Ctrl+0', checked: clean, run: () => setClean(!clean) },
      '-',
      { label: t('Varsayılan düzene dön'), run: () => reset() },
    ]);
  }

  // ------------------------------------------------------------------ yığın menüsü
  function stackMenu(sid, x, y, pid = null) {
    const f = M.findStack(L, sid);
    if (!f) return;
    const s = f.stack, pids = pid ? [pid] : [...s.tabs], one = pid || s.active;
    const can = !pids.some((p) => L.noDock.includes(p));
    const go = (target) => { M.place(L, pids, target); commit(); };
    const zone = (z, label) => ({ label, run: () => go({ type: 'zone', zone: z }) });
    o.showMenu(x, y, [
      { label: t('Yüzdür'), disabled: !f.zone && pids.length === s.tabs.length, run: () => go({ type: 'float', rect: floatRectOf(sid) }) },
      { label: t('Yapıştır'), disabled: !can, items: [
        zone('left', t('Sola')), zone('right', t('Sağa')), zone('top', t('Üste')), zone('bottom', t('Alta')),
        ...(pids.includes(CMD) ? ['-', { label: t('Durum çubuğunun üstüne'), run: () => go({ type: 'home' }) }] : []),
      ] },
      '-',
      { label: t('Taşı (ok tuşları)'), disabled: !!f.zone || pid != null, run: () => keyMode(sid, 'move') },
      { label: t('Boyutlandır (ok tuşları)'), disabled: !!f.zone || pid != null, run: () => keyMode(sid, 'size') },
      '-',
      { label: t('Yapıştırmaya izin ver'), checked: can, run: () => { pids.forEach((p) => M.setDockable(L, p, !can)); commit(); } },
      { label: t('Otomatik gizle'), checked: s.mode === 'auto', run: () => setMode(sid, s.mode === 'auto' ? 'pin' : 'auto') },
      { label: t('Küçült'), checked: s.mode === 'min', run: () => setMode(sid, s.mode === 'min' ? 'pin' : 'min') },
      { label: t('Saydamlık…'), run: () => transparency(pid ? [pid] : [...s.tabs], one) },
      '-',
      { label: t('Kapat: {name}', { name: shortOf(one) }), run: () => close(one) },
      ...(s.tabs.length > 1 && !pid ? [{ label: t('Yığındaki tüm paletleri kapat'), run: () => { [...s.tabs].forEach((p) => M.closePalette(L, p)); commit(); } }] : []),
    ]);
  }
  function floatRectOf(sid) {
    const r = stackEls.get(sid)?.getBoundingClientRect();
    if (!r?.width) return { x: innerWidth / 2 - 170, y: 120, w: 340, h: 460 };
    return { x: r.left + (r.left > innerWidth / 2 ? -40 : 40), y: r.top + 30, w: Math.min(r.width, 720), h: Math.max(160, Math.min(r.height - 60, innerHeight * 0.7)) };
  }
  /** Başlığa çift tık (AutoCAD): yapışık ↔ yüzen; önceki yerine döner */
  function toggleFloat(sid) {
    const f = M.findStack(L, sid);
    if (!f) return;
    const s = f.stack, tabs = [...s.tabs], back = s.back;
    if (f.zone) {
      const id = M.place(L, tabs, { type: 'float', rect: back?.rect || floatRectOf(sid) });
      M.findStack(L, id).stack.back = { zone: f.zone, index: f.index };
      front = id;
    } else {
      if (tabs.some((p) => L.noDock.includes(p))) return;
      if (!back?.zone && tabs.length === 1 && tabs[0] === CMD) M.place(L, tabs, { type: 'home' });
      else { const id = M.place(L, tabs, { type: 'zone', zone: back?.zone || side, index: back?.index }); M.findStack(L, id).stack.back = { rect: s.rect }; }
    }
    commit();
  }
  /** Menüden Taşı / Boyutlandır: ok tuşları (Shift: 1 px), Enter bitirir, Esc geri alır */
  function keyMode(sid, kind) {
    const f = M.findStack(L, sid), e = stackEls.get(sid);
    if (!f || f.zone || !e) return;
    keyMove?.(true);
    const old = { ...f.stack.rect };
    e.classList.add('keymove');
    const onKey = (ev) => {
      const v = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
      if (!v && ev.key !== 'Enter' && ev.key !== 'Escape') return;
      ev.preventDefault(); ev.stopImmediatePropagation();
      if (!v) { keyMove(ev.key === 'Enter'); return; }
      const st = ev.shiftKey ? 1 : 16, r = { ...f.stack.rect };
      if (kind === 'move') { r.x += v[0] * st; r.y += v[1] * st; } else { r.w += v[0] * st; r.h += v[1] * st; }
      f.stack.rect = M.clampRect(r, innerWidth, innerHeight);
      paintStack(f.stack, null);
    };
    const down = () => keyMove?.(true);
    keyMove = (ok) => {
      keyMove = null;
      window.removeEventListener('keydown', onKey, true); document.removeEventListener('pointerdown', down, true);
      e.classList.remove('keymove');
      if (!ok) f.stack.rect = old;
      commit();
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', down, true);
    o.toast(kind === 'move' ? t('Ok tuşlarıyla taşıyın; Enter bitirir, Esc geri alır') : t('Ok tuşlarıyla boyutlandırın; Enter bitirir, Esc geri alır'));
  }

  // ------------------------------------------------------------------ ayırıcılar ve boyutlandırma
  /** Bölge kenarı; kayarak açılan yığının tuvale bakan kenarında da kullanılır (base: o anki ölçü) */
  function splitter(z, base = () => sizes[z]) {
    const v = M.isVertical(z), sg = z === 'left' || z === 'top' ? 1 : -1;
    const s = el('div', { class: 'dock-split edge ' + (v ? 'v' : 'h'), role: 'separator', tabindex: '0', 'aria-orientation': v ? 'vertical' : 'horizontal', 'aria-label': t('Bölge boyutu (ok tuşları)') });
    s._z = z; s.dataset.zone = z;
    const set = (px) => { M.setZoneSize(L, z, px); layoutSizes(); };
    s.addEventListener('pointerdown', (e) => { if (e.button) return; const b0 = base(); trackPointer(e, (dx, dy) => set(b0 + sg * (v ? dx : dy)), save); });
    s.addEventListener('keydown', (e) => {
      const d = v ? { ArrowLeft: -1, ArrowRight: 1 }[e.key] : { ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (d) { e.preventDefault(); set(base() + sg * d * 16); save(); }
    });
    s.addEventListener('dblclick', () => { set(M.DEFAULT_SIZE[z]); save(); });
    return s;
  }
  const pairs = new Map();
  function pairSplit(z, a, b) {
    const k = `${a}|${b}`, v = M.isVertical(z);
    if (pairs.get(k)?._z === z) return pairs.get(k);
    const s = el('div', { class: 'dock-split pair ' + (v ? 'h' : 'v'), role: 'separator', tabindex: '0', 'aria-orientation': v ? 'horizontal' : 'vertical', 'aria-label': t('Palet boyutu (ok tuşları)') });
    s._z = z;
    const px = (sid) => { const r = stackEls.get(sid).getBoundingClientRect(); return v ? r.height : r.width; };
    const base = () => ({ a: px(a), b: px(b), wa: M.findStack(L, a).stack.weight, wb: M.findStack(L, b).stack.weight });
    const apply = (d, b0) => {
      const A = M.findStack(L, a)?.stack, B = M.findStack(L, b)?.stack;
      if (!A || !B) return;
      A.weight = b0.wa; B.weight = b0.wb;
      M.resizePair(A, B, d, b0, v ? M.LIMITS.minH : M.LIMITS.minW);
      stackEls.get(a).style.flexGrow = A.weight; stackEls.get(b).style.flexGrow = B.weight;
    };
    s.addEventListener('pointerdown', (e) => { if (e.button) return; const b0 = base(); trackPointer(e, (dx, dy) => apply(v ? dy : dx, b0), save); });
    s.addEventListener('keydown', (e) => { const d = v ? { ArrowUp: -1, ArrowDown: 1 }[e.key] : { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); apply(d * 16, base()); save(); } });
    pairs.set(k, s);
    return s;
  }
  function floatResize(e, sid, k) {
    if (e.button) return;
    const f = M.findStack(L, sid), r0 = M.clampRect(f.stack.rect, innerWidth, innerHeight);
    trackPointer(e, (dx, dy) => { f.stack.rect = M.resizeRect(r0, k, dx, dy); paintStack(f.stack, null); }, save);
  }

  // ------------------------------------------------------------------ eylemler
  function flush() { clearTimeout(saveT); saveT = 0; o.save(L); }
  function save() { clearTimeout(saveT); saveT = setTimeout(flush, 250); }
  function commit() { sync(); save(); }
  function isOpen(pid) { return M.findPalette(L, pid)?.where === 'home' ? !homeHidden() : visible.has(pid); }
  function open(pid, { focus = false } = {}) {
    if (!known.has(pid)) return false;
    const { sid } = M.openPalette(L, pid, { side });
    const f = sid ? M.findStack(L, sid) : null;
    if (clean || hideAll) for (const p of f ? f.stack.tabs : [pid]) shown.add(p); // yalnız istenen açılır, ötekiler gizli kalır (AutoCAD)
    if (f && f.stack.mode !== 'pin') { if (f.zone) fly = { sid, by: 'click' }; else unrolled = sid; }
    if (f && !f.zone) front = sid;
    sync({ force: pid }); save();
    if (focus) bodyOf(pid)?.querySelector('input, button')?.focus();
    return true;
  }
  function close(pid) {
    const held = !!document.activeElement?.closest?.('.dock-stack');
    if (!M.closePalette(L, pid)) return false;
    shown.delete(pid);
    commit();
    if (held && !(document.activeElement?.isConnected && document.activeElement.closest('.dock-stack'))) canvasWrap.querySelector('canvas')?.focus(); // kapanan paletle odak kaybolmasın
    if (pid === CMD) o.toast(t('Komut satırı gizlendi. Yeniden göstermek için {key} ya da COMMANDLINE.', { key: M.shortcutLabel(CMD, { web: o.web }) }));
    return true;
  }
  /** Kısayol / ray düğmesi: görünüyorsa kapatır, değilse açıp öne getirir (AutoCAD Ctrl+1) */
  function toggle(pid, opts) { return isOpen(pid) ? (close(pid), false) : open(pid, opts); }
  function activate(sid, pid) { const f = M.findStack(L, sid); if (!f) return; f.stack.active = pid; sync({ force: pid }); save(); }
  function setMode(sid, m) {
    if (!M.setMode(L, sid, m)) return;
    if (fly?.sid === sid) fly = null;
    if (unrolled === sid) unrolled = null;
    commit();
  }
  /** Kayarak açılmış paleti kapatır (Esc) */
  function dismiss() { if (fly || unrolled) { fly = null; unrolled = null; sync(); } }
  function setHideAll(v) { hideAll = !!v; shown.clear(); fly = null; unrolled = null; sync(); }
  /** Dar düzende (sökülüyken) de çağrılır: durum tek yerde tutulur, yeniden takılınca geçerli olur */
  function setClean(v) {
    clean = !!v; shown.clear(); fly = null; unrolled = null;
    document.body.classList.toggle('clean-screen', clean);
    sync();
  }
  /** Üst çubuktaki panel düğmesi: yan bölgeyi daralt / göster */
  function toggleSide() {
    const Z = L.zones[side];
    if (hideAll) { setHideAll(false); return; }
    if (!Z.stacks.some((s) => s.mode === 'pin')) { open('layers'); return; }
    Z.hidden = !Z.hidden;
    commit();
  }
  /** Saydamlık penceresi; pids null: tüm paletler (komut) */
  async function transparency(pids = null, one = null) {
    const old = { alpha: L.alpha, alphaOff: L.alphaOff }, layout = L;
    const put = (v) => { Object.assign(L, old); L.alphaOff = v.off; if (v.touched !== false || (pids && v.all)) setAlpha(L, v.all || !pids ? [...known] : pids, v); sync(); };
    const least = [...known].map((p) => alphaOf(L, p)).reduce((x, y) => (y.a < x.a ? y : x)); // komut: en saydam paletin değeri
    const v = await o.askAlpha?.({ name: one ? shortOf(one) : '', value: one ? alphaOf(L, one) : pids ? alphaOf(L, pids[0]) : least, off: L.alphaOff, all: !pids, preview: put });
    if (L !== layout) return; // pencere açıkken düzen değişti (çalışma alanı)
    if (v) put(v); else Object.assign(L, old);
    commit();
  }
  /** PALETTEOPAQUE: tüm saydamlıkları kapat / aç; palet başına değerler korunur */
  function setOpaque(v) { L.alphaOff = !!v; commit(); }
  /** Tema değişti: görünen paletler (grafik renkleri) yeniden çizilir; dar çekmecede de. İçine yazılan palete dokunulmaz (tema başka pencerede değişmiş olabilir) */
  function repaint() {
    const act = document.activeElement, typing = /^(INPUT|TEXTAREA)$/.test(act?.tagName || '');
    for (const p of on ? [...visible] : [...known].filter((x) => bodyOf(x)?.classList.contains('hidden') === false)) {
      if (p === CMD || (typing && bodyOf(p)?.contains(act))) continue;
      try { o.render(p); } catch (err) { console.warn('Palet çizimi', p, err); } // biri çizilemezse ötekiler ve tema ayarı etkilenmez
    }
  }
  function reset() { apply(M.defaultLayout({ rtl })); }
  /** Yerleşimi bütünüyle değiştirir (Ü5.2 çalışma alanı); temiz ekran ve "tüm paletleri gizle" kapanır */
  function apply(layout) {
    drag.cancel();
    keyMove?.(true);
    L = M.normalizeLayout(layout, { known, rtl });
    fly = null; unrolled = null; hideAll = false; shown.clear();
    if (clean) setClean(false);
    commit();
  }

  // ------------------------------------------------------------------ takma / sökme (≤ 900 px: main.js + touchui dar düzeni)
  function mount() {
    if (on) return;
    on = true;
    document.body.classList.add('dock-on');
    ws.append(...Object.values(zones), ...Object.values(strips), rail);
    document.body.append(floats);
    panel.append(cmdBody);
    visible = new Set();
    sync();
  }
  function unmount() {
    if (!on) return;
    drag.cancel();
    keyMove?.(true);
    const last = [...visible].find((p) => p !== CMD) || 'layers';
    on = false;
    for (const e of stackEls.values()) { park(e); e.remove(); }
    stackEls.clear(); pairs.clear(); fly = null; unrolled = null; visible = new Set();
    for (const s of Object.values(strips)) s._key = null;
    for (const e of [...Object.values(zones), ...Object.values(strips), rail, floats]) e.remove();
    if (form.parentNode !== bottom) move(form, bottom, bottom.firstChild);
    cmdBody.classList.add('hidden'); // dar çekmecenin sekmesi değil
    form.classList.remove('ac-down');
    document.body.classList.remove('dock-on', 'cmd-closed');
    o.narrow(last);
  }
  const mq = window.matchMedia('(max-width: 900px)');
  const fit = () => (mq.matches ? unmount() : mount());
  mq.addEventListener('change', fit);
  let raf = 0;
  window.addEventListener('resize', () => { raf ||= requestAnimationFrame(() => { raf = 0; if (!on) return; layoutSizes(); for (const s of L.floats) if (stackEls.has(s.id)) paintStack(s, null); }); });
  window.addEventListener('beforeunload', () => { if (saveT) flush(); });

  return {
    fit, dismiss, get on() { return on; }, get layout() { return L; }, get hidden() { return hideAll; },
    open, close, toggle, isOpen, toggleSide, setClean, setHideAll, reset, apply, transparency, setOpaque, repaint, onCmdLine, rtl,
    togglePin(pid) { const r = M.togglePin(L, pid); commit(); return r; },
    setGroup(id, op) { if (op === !L.closedGroups.includes(id)) return; L.closedGroups = op ? L.closedGroups.filter((g) => g !== id) : [...L.closedGroups, id]; save(); },
    /** Nesne seçilince Özellikler öne gelir; yalnız sabit yığında Katmanlar / Modüller öndeyken (çalışılan modülü kapatmaz) */
    onSelect() {
      const f = on && L.selProps ? M.findPalette(L, 'props') : null;
      if (f?.stack?.mode === 'pin' && ['layers', 'x-modules'].includes(f.stack.active) && visible.has(f.stack.active)) activate(f.stack.id, 'props');
    },
  };
}
