// Ü5.1 — Palet yerleşimi (dock) durum modeli: saf mantık, DOM ve i18n yok. Ayrıntı: docs/features/dock.md
//
// Yerleşim: { v, zones: {left,right,top,bottom: {size, hidden, stacks[]}}, floats[], home[], last{}, noDock[], pins[], … }
// Yığın (stack): { id, tabs: [paletKimliği], active, mode, weight, rect? }  — sekmeler halinde yığılmış paletler
//   mode: 'pin'  sabit (yer kaplar) · 'auto' otomatik gizle (şeritte; üstüne gelince kayarak açılır)
//         'min'  küçültülmüş (şeritte; tıklayınca açılır). Yüzen yığında 'auto'/'min' yalnız başlık çubuğunu bırakır.
// home: durum çubuğunun üstündeki sabit yerinde duran paletler (yalnız komut satırı, 'cmd').
// last: kapatılan paletin son yeri (yeniden açılınca oraya döner — AutoCAD).
//
// İşlevler yerleşimi yerinde değiştirir; kalıcılık ve çizim src/ui/dock/manager.js'tedir.

import { normAlpha } from './alpha.js';

export const LAYOUT_VERSION = 1;
export const ZONES = Object.freeze(['left', 'right', 'top', 'bottom']);
export const MODES = Object.freeze(['pin', 'auto', 'min']);
export const HOME_ID = 'cmd';
export const LIMITS = Object.freeze({ minW: 200, minH: 90, maxSize: 1600, canvasW: 240, canvasH: 160, floatW: 200, floatH: 90, title: 28 });
export const DEFAULT_SIZE = Object.freeze({ left: 300, right: 310, top: 160, bottom: 160 });
export const DEFAULT_PINS = Object.freeze(['calc', 'find']);

export const isVertical = (zone) => zone === 'left' || zone === 'right';
const clamp = (v, lo, hi) => Math.min(Math.max(lo, hi), Math.max(lo, v));
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const strs = (a) => (Array.isArray(a) ? [...new Set(a.filter((x) => typeof x === 'string' && x))] : []);

const SID = /^s\d{1,6}$/;
const emptyZones = () => Object.fromEntries(ZONES.map((z) => [z, { size: DEFAULT_SIZE[z], hidden: false, stacks: [] }]));

/** Yeni yığın kimliği (yerleşimde kullanılmayan en küçük numara) */
export function newStackId(L) {
  const used = new Set(allStacks(L).map((s) => s.id));
  for (const l of Object.values(L.last || {})) if (l?.sid) used.add(l.sid); // kapatılan paletin eski yığını başkasına verilmesin
  let n = 1;
  while (used.has('s' + n)) n++;
  return 's' + n;
}
const mkStack = (L, tabs, extra = {}) => ({ id: newStackId(L), tabs: [...tabs], active: tabs[0], mode: 'pin', weight: 1, ...extra });

/** Varsayılan düzen: çekirdek paletler tek yığında (sağda; sağdan sola dillerde solda), komut satırı yerinde */
export function defaultLayout({ rtl = false } = {}) {
  const L = {
    v: LAYOUT_VERSION, zones: emptyZones(), floats: [], home: [HOME_ID], last: {}, noDock: [],
    pins: [...DEFAULT_PINS], railLabels: true, selProps: true, closedGroups: [], alpha: {}, alphaOff: false,
  };
  const z = rtl ? 'left' : 'right';
  L.zones[z].size = DEFAULT_SIZE.right;
  L.zones[z].stacks.push(mkStack(L, ['layers', 'props', 'x-modules']));
  return L;
}

export function allStacks(L) { return [...ZONES.flatMap((z) => L.zones?.[z]?.stacks || []), ...(L.floats || [])]; }

/** Yığının yeri: { stack, zone (yüzende null), index } | null */
export function findStack(L, sid) {
  for (const zone of ZONES) { const index = L.zones[zone].stacks.findIndex((s) => s.id === sid); if (index >= 0) return { stack: L.zones[zone].stacks[index], zone, index }; }
  const index = L.floats.findIndex((s) => s.id === sid);
  return index >= 0 ? { stack: L.floats[index], zone: null, index } : null;
}
/** Paletin yeri: { where: 'home' } | { where: 'zone'|'float', stack, zone, index, tab } | null (kapalı) */
export function findPalette(L, pid) {
  if (L.home.includes(pid)) return { where: 'home' };
  for (const s of allStacks(L)) {
    const tab = s.tabs.indexOf(pid);
    if (tab >= 0) { const f = findStack(L, s.id); return { ...f, where: f.zone ? 'zone' : 'float', tab }; }
  }
  return null;
}

/** Kayıtlı (güvenilmeyen) düzeni doğrular: bilinmeyen / yinelenen paletler atılır, ölçüler sınırlanır */
export function normalizeLayout(raw, { known = null, rtl = false } = {}) {
  if (!raw || typeof raw !== 'object' || raw.v !== LAYOUT_VERSION || !raw.zones || typeof raw.zones !== 'object') return defaultLayout({ rtl });
  const L = { ...defaultLayout({ rtl }), zones: emptyZones(), floats: [], home: [], last: {} };
  const ok = (p) => !known || known.has(p);
  const seen = new Set(), ids = new Set();
  const stack = (s, float) => {
    if (!s || typeof s !== 'object') return null;
    const tabs = strs(s.tabs).filter((p) => ok(p) && !seen.has(p));
    if (!tabs.length) return null;
    tabs.forEach((p) => seen.add(p));
    let id = typeof s.id === 'string' && SID.test(s.id) && !ids.has(s.id) ? s.id : null;
    if (!id) { let n = 1; while (ids.has('s' + n)) n++; id = 's' + n; }
    ids.add(id);
    const o = { id, tabs, active: tabs.includes(s.active) ? s.active : tabs[0], mode: MODES.includes(s.mode) ? s.mode : 'pin', weight: clamp(num(s.weight, 1), 0.05, 20) };
    if (float) o.rect = normRect(s.rect);
    return o;
  };
  for (const z of ZONES) {
    const r = raw.zones[z] || {};
    L.zones[z].size = clamp(num(r.size, DEFAULT_SIZE[z]), isVertical(z) ? LIMITS.minW : LIMITS.minH, LIMITS.maxSize);
    L.zones[z].hidden = !!r.hidden;
    for (const s of Array.isArray(r.stacks) ? r.stacks : []) { const o = stack(s, false); if (o) L.zones[z].stacks.push(o); }
  }
  for (const s of Array.isArray(raw.floats) ? raw.floats : []) { const o = stack(s, true); if (o) L.floats.push(o); }
  if (Array.isArray(raw.home) && raw.home.includes(HOME_ID) && !seen.has(HOME_ID)) L.home.push(HOME_ID);
  for (const [p, l] of Object.entries(raw.last && typeof raw.last === 'object' ? raw.last : {})) {
    if (!ok(p) || !l || typeof l !== 'object') continue;
    const o = {};
    if (l.home) o.home = p === HOME_ID;
    if (ZONES.includes(l.zone)) { o.zone = l.zone; o.index = Math.max(0, num(l.index, 0) | 0); }
    if (typeof l.sid === 'string' && SID.test(l.sid)) o.sid = l.sid;
    if (Number.isFinite(l.tab)) o.tab = Math.max(0, l.tab | 0);
    if (l.rect) o.rect = normRect(l.rect);
    if (MODES.includes(l.mode)) o.mode = l.mode;
    L.last[p] = o;
  }
  L.noDock = strs(raw.noDock).filter(ok);
  L.pins = Array.isArray(raw.pins) ? strs(raw.pins).filter(ok) : [...DEFAULT_PINS];
  L.railLabels = raw.railLabels !== false;
  L.selProps = raw.selProps !== false;
  L.closedGroups = strs(raw.closedGroups);
  L.alpha = normAlpha(raw.alpha, ok);
  L.alphaOff = raw.alphaOff === true;
  return L;
}
function normRect(r) {
  return {
    x: num(r?.x, 120), y: num(r?.y, 120),
    w: clamp(num(r?.w, 320), LIMITS.floatW, 4000), h: clamp(num(r?.h, 420), LIMITS.floatH, 4000),
  };
}
/** Yüzen pencere ekran içinde kalsın (başlık çubuğu her zaman tutulabilir) */
export function clampRect(rect, vw, vh) {
  const r = normRect(rect);
  r.w = Math.min(r.w, Math.max(LIMITS.floatW, vw - 8)); r.h = Math.min(r.h, Math.max(LIMITS.floatH, vh - 8));
  r.x = Math.round(clamp(r.x, 60 - r.w, vw - 60)); r.y = Math.round(clamp(r.y, 0, vh - LIMITS.title));
  return r;
}

/** Yüzen pencerenin kenardan / köşeden boyutlandırılması; k: 'n','s','e','w','ne'… Karşı kenar yerinde kalır */
export function resizeRect(r0, k, dx, dy) {
  const r = { ...r0 }, { floatW, floatH } = LIMITS;
  if (k.includes('e')) r.w = Math.max(floatW, r0.w + dx);
  if (k.includes('s')) r.h = Math.max(floatH, r0.h + dy);
  if (k.includes('w')) { r.w = Math.max(floatW, r0.w - dx); r.x = r0.x + r0.w - r.w; }
  if (k.includes('n')) { r.h = Math.max(floatH, Math.min(r0.h - dy, r0.y + r0.h)); r.y = r0.y + r0.h - r.h; }
  return r;
}

/** Paleti yerinden ayırır (boşalan yığın silinir); remember: son yeri saklanır */
export function detach(L, pid, { remember = true } = {}) {
  const f = findPalette(L, pid);
  if (!f) return null;
  if (f.where === 'home') {
    L.home = L.home.filter((p) => p !== pid);
    if (remember) L.last[pid] = { home: true };
    return f;
  }
  const s = f.stack;
  if (remember) {
    // tab: kapatılmış kardeşler de sayılarak ilk sıra (yığın hangi sırayla kapatılıp açılırsa açılsın sekme sırası korunur)
    const gone = new Set(closedTabs(L, s.id));
    let tab = 0;
    for (let left = f.tab; gone.has(tab) || left > 0; tab++) if (!gone.has(tab)) left--;
    const at = { sid: s.id, tab, mode: s.mode };
    L.last[pid] = f.where === 'zone' ? { zone: f.zone, index: f.index, ...at } : { rect: { ...s.rect }, ...at };
  }
  s.tabs.splice(f.tab, 1);
  if (s.active === pid) s.active = s.tabs[Math.min(f.tab, s.tabs.length - 1)] ?? null;
  if (!s.tabs.length) (f.zone ? L.zones[f.zone].stacks : L.floats).splice(f.index, 1);
  return f;
}
/** Yığından kapatılmış paletlerin sekme sıraları */
const closedTabs = (L, sid) => Object.values(L.last).filter((l) => l.sid === sid && Number.isFinite(l.tab)).map((l) => l.tab);
export function closePalette(L, pid) { return !!detach(L, pid); }

/**
 * Paletleri hedefe yerleştirir.
 * hedef: {type:'home'} · {type:'float', rect} · {type:'zone', zone, index?} · {type:'tab', sid, index?} · {type:'split', sid, before}
 * @returns {string|null} yerleşilen yığının kimliği ('home' yerleşiminde null)
 */
export function place(L, pids, target) {
  const list = strs(pids);
  if (!list.length || !target) return null;
  if (target.type === 'home') {
    if (list.includes(HOME_ID)) { detach(L, HOME_ID, { remember: false }); L.home = [HOME_ID]; delete L.last[HOME_ID]; }
    return null;
  }
  // hedef yığın taşınan paletlerden ibaretse (kendi üstüne bırakma) yer değişmez
  if (target.sid) {
    const own = findStack(L, target.sid);
    if (!own) return null;
    if (own.stack.tabs.every((p) => list.includes(p)) && target.type !== 'tab') return own.stack.id;
  }
  const from = findPalette(L, list[0]);
  const srcActive = from?.stack && list.includes(from.stack.active) ? from.stack.active : list[0];
  // hedefin sırası, ayırma sırasında dizinler kayabileceği için komşu yığın kimliğiyle tutulur
  if (target.type === 'tab') {
    const dst = findStack(L, target.sid).stack;
    let at = target.index ?? dst.tabs.length;
    at -= dst.tabs.slice(0, at).filter((p) => list.includes(p)).length;
    const keep = dst.tabs.filter((p) => !list.includes(p));
    for (const p of list) if (!dst.tabs.includes(p)) detach(L, p, { remember: false });
    dst.tabs = [...keep.slice(0, at), ...list, ...keep.slice(at)];
    dst.active = srcActive;
    forget(L, list);
    return dst.id;
  }
  if (target.type === 'float') {
    for (const p of list) detach(L, p, { remember: false });
    const s = mkStack(L, list, { active: srcActive, rect: normRect(target.rect) });
    L.floats.push(s);
    forget(L, list);
    return s.id;
  }
  let zone, before = null; // before: bu yığından önce (null: sona)
  if (target.type === 'split') {
    const f = findStack(L, target.sid);
    if (!f.zone) return null; // yüzen yığın bölünmez
    zone = f.zone;
    before = target.before ? f.stack.id : L.zones[zone].stacks[f.index + 1]?.id ?? null;
  } else if (target.type === 'zone' && ZONES.includes(target.zone)) {
    zone = target.zone;
    before = target.index == null ? null : L.zones[zone].stacks[target.index]?.id ?? null;
  } else return null;
  const beforeIdx = before ? L.zones[zone].stacks.findIndex((s) => s.id === before) : -1;
  for (const p of list) detach(L, p, { remember: false });
  const st = L.zones[zone].stacks;
  let at = before ? st.findIndex((s) => s.id === before) : st.length;
  if (at < 0) at = Math.min(Math.max(0, beforeIdx), st.length); // komşu yığın taşınanın kendisiydi
  const pinned = st.filter((s) => s.mode === 'pin');
  const weight = pinned.length ? pinned.reduce((a, s) => a + s.weight, 0) / pinned.length : 1;
  const s = mkStack(L, list, { active: srcActive, weight });
  st.splice(at, 0, s);
  L.zones[zone].hidden = false;
  forget(L, list);
  return s.id;
}
function forget(L, list) { for (const p of list) delete L.last[p]; }

/**
 * Paleti açar: açıksa öne getirir; kapalıysa son yerine, o da yoksa varsayılan yan bölgeye (ilk sabit yığına sekme olarak).
 * @returns {{sid: string|null, opened: boolean}} sid null: home
 */
export function openPalette(L, pid, { side = 'right' } = {}) {
  const f = findPalette(L, pid);
  if (f) {
    if (f.where === 'home') return { sid: null, opened: false };
    f.stack.active = pid;
    if (f.zone && f.stack.mode === 'pin') L.zones[f.zone].hidden = false;
    return { sid: f.stack.id, opened: false };
  }
  const l = L.last[pid];
  if (l?.home || (!l && pid === HOME_ID)) { place(L, [pid], { type: 'home' }); return { sid: null, opened: true }; }
  if (l?.sid && findStack(L, l.sid)) {
    const index = l.tab == null ? undefined : Math.max(0, l.tab - closedTabs(L, l.sid).filter((n) => n < l.tab).length);
    const sid = place(L, [pid], { type: 'tab', sid: l.sid, index });
    unhide(L, sid);
    return { sid, opened: true };
  }
  if (l?.rect || l?.zone) { // yığın kalmamış: eski yerinde, eski kimliği ve kipiyle yeniden kurulur; öteki kapalı sekmeleri de ona döner
    const s = findStack(L, place(L, [pid], l.rect ? { type: 'float', rect: l.rect } : { type: 'zone', zone: l.zone, index: l.index })).stack;
    if (l.sid) s.id = l.sid;
    if (l.mode) s.mode = l.mode;
    return { sid: s.id, opened: true };
  }
  const base = L.zones[side].stacks.find((s) => s.mode === 'pin');
  const sid = place(L, [pid], base ? { type: 'tab', sid: base.id } : { type: 'zone', zone: side });
  unhide(L, sid);
  return { sid, opened: true };
}
function unhide(L, sid) { const f = findStack(L, sid); if (f?.zone) L.zones[f.zone].hidden = false; }

export function setMode(L, sid, mode) {
  const f = findStack(L, sid);
  if (!f || !MODES.includes(mode)) return false;
  f.stack.mode = mode;
  if (f.zone && mode === 'pin') L.zones[f.zone].hidden = false;
  return true;
}
export function setDockable(L, pid, on) { L.noDock = on ? L.noDock.filter((p) => p !== pid) : strs([...L.noDock, pid]); }
export function togglePin(L, pid) { L.pins = L.pins.includes(pid) ? L.pins.filter((p) => p !== pid) : [...L.pins, pid]; return L.pins.includes(pid); }

/** Komşu iki yığın arasındaki ayırıcı d piksel sürüklenir (a büyür, b küçülür); sizes: o anki piksel ölçüleri */
export function resizePair(a, b, d, sizes, min = LIMITS.minH) {
  const sum = sizes.a + sizes.b, w = a.weight + b.weight;
  if (sum <= 0) return;
  const lo = Math.min(min, sum / 2);
  const na = clamp(sizes.a + d, lo, sum - lo);
  a.weight = (w * na) / sum; b.weight = w - a.weight;
}

/**
 * Bölge ölçüleri, çizim alanına en az canvasW × canvasH kalacak biçimde sınırlanır (kayıtlı ölçü değişmez).
 * @param {{w: number, h: number}} avail bölgeler + tuval için kullanılabilir alan
 * @param {(zone: string) => boolean} shown bölge yer kaplıyor mu
 */
export function zoneSizes(L, avail, shown) {
  const out = {};
  const fit = (a, b, total, min, keep) => {
    const sa = shown(a) ? L.zones[a].size : 0, sb = shown(b) ? L.zones[b].size : 0;
    const room = Math.max(0, total - keep);
    const k = sa + sb > room && sa + sb > 0 ? room / (sa + sb) : 1;
    out[a] = sa ? Math.round(Math.max(Math.min(min, sa), sa * k)) : 0;
    out[b] = sb ? Math.round(Math.max(Math.min(min, sb), sb * k)) : 0;
  };
  fit('left', 'right', avail.w, LIMITS.minW, LIMITS.canvasW);
  fit('top', 'bottom', avail.h, LIMITS.minH, LIMITS.canvasH);
  return out;
}
export function setZoneSize(L, zone, px) { L.zones[zone].size = Math.round(clamp(px, isVertical(zone) ? LIMITS.minW : LIMITS.minH, LIMITS.maxSize)); }

// ---------------------------------------------------------------- bırakma hedefleri (sürükleme)
const inside = (r, x, y) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
export const GUIDE = 38;
export const EDGE_BAND = 22;

/**
 * Sürüklerken gösterilen hedef düğmeleri.
 * env: { canvas: rect, work: rect, stacks: [{sid, rect, zone|null, own}], home?: rect, canHome, x, y }
 *   own: taşınan paletlerin tamamını oluşturan yığın (kendi üstüne bırakılmaz)
 * @returns {Array<{rect, target, kind}>} kind: 'left'|'right'|'top'|'bottom'|'tab'|'before'|'after'|'home'
 */
export function guidesFor(env) {
  const g = GUIDE, m = 14, c = env.canvas, out = [];
  const cx = c.x + c.w / 2 - g / 2, cy = c.y + c.h / 2 - g / 2;
  out.push({ kind: 'left', rect: { x: c.x + m, y: cy, w: g, h: g }, target: { type: 'zone', zone: 'left' } });
  out.push({ kind: 'right', rect: { x: c.x + c.w - m - g, y: cy, w: g, h: g }, target: { type: 'zone', zone: 'right' } });
  out.push({ kind: 'top', rect: { x: cx, y: c.y + m, w: g, h: g }, target: { type: 'zone', zone: 'top' } });
  out.push({ kind: 'bottom', rect: { x: cx, y: c.y + c.h - m - g, w: g, h: g }, target: { type: 'zone', zone: 'bottom' } });
  const over = [...env.stacks].reverse().find((s) => !s.own && inside(s.rect, env.x, env.y)); // sonraki = üstteki (yüzenler)
  if (over) {
    const r = over.rect, ox = r.x + r.w / 2 - g / 2, oy = r.y + r.h / 2 - g / 2, d = g + 6;
    out.push({ kind: 'tab', rect: { x: ox, y: oy, w: g, h: g }, target: { type: 'tab', sid: over.sid } });
    if (over.zone) {
      const v = isVertical(over.zone);
      out.push({ kind: 'before', v, rect: { x: v ? ox : ox - d, y: v ? oy - d : oy, w: g, h: g }, target: { type: 'split', sid: over.sid, before: true } });
      out.push({ kind: 'after', v, rect: { x: v ? ox : ox + d, y: v ? oy + d : oy, w: g, h: g }, target: { type: 'split', sid: over.sid, before: false } });
    }
  }
  if (env.canHome && env.home) out.push({ kind: 'home', rect: env.home, target: { type: 'home' } });
  return out;
}
/** İmlecin altındaki hedef: düğmeler → yığının başlık çubuğu (sekme) → kenar bandı → null (yüzen) */
export function dropTarget(env) {
  const { x, y, work } = env;
  // sondakiler (yığın düğmeleri, home) tuval kenarı düğmelerinden önceliklidir
  const hit = guidesFor(env).reverse().find((g) => inside(g.rect, x, y));
  if (hit) return hit.target;
  const over = [...env.stacks].reverse().find((s) => inside(s.rect, x, y));
  if (over && !over.own && y <= over.rect.y + LIMITS.title) return { type: 'tab', sid: over.sid };
  if (over && !over.own && !over.zone) return null; // yüzen pencerenin gövdesi kenarı örter
  if (!inside(work, x, y)) return null;
  const d = { left: x - work.x, right: work.x + work.w - x, top: y - work.y, bottom: work.y + work.h - y };
  const z = ZONES.reduce((a, b) => (d[b] < d[a] ? b : a));
  return d[z] <= EDGE_BAND ? { type: 'zone', zone: z } : null;
}
/** Bırakılırsa kaplanacak alanın önizlemesi (istemci koordinatları) */
export function previewRect(target, env, sizeOf = (z) => DEFAULT_SIZE[z]) {
  if (!target) return null;
  if (target.type === 'home') return env.home || null;
  if (target.type === 'zone') {
    const own = env.stacks.filter((s) => s.zone === target.zone && !s.own);
    if (own.length) { // bölge doluysa yeni yığın sona eklenir
      const r = own.at(-1).rect;
      return isVertical(target.zone) ? { x: r.x, y: r.y + r.h / 2, w: r.w, h: r.h / 2 } : { x: r.x + r.w / 2, y: r.y, w: r.w / 2, h: r.h };
    }
    const c = env.canvas, s = Math.min(sizeOf(target.zone), (isVertical(target.zone) ? c.w : c.h) * 0.6);
    if (target.zone === 'left') return { x: c.x, y: env.work.y, w: s, h: env.work.h };
    if (target.zone === 'right') return { x: c.x + c.w - s, y: env.work.y, w: s, h: env.work.h };
    if (target.zone === 'top') return { x: c.x, y: c.y, w: c.w, h: s };
    return { x: c.x, y: c.y + c.h - s, w: c.w, h: s };
  }
  const st = env.stacks.find((s) => s.sid === target.sid);
  if (!st) return null;
  const r = st.rect;
  if (target.type === 'tab') return { ...r };
  const v = isVertical(st.zone);
  if (v) return { x: r.x, y: target.before ? r.y : r.y + r.h / 2, w: r.w, h: r.h / 2 };
  return { x: target.before ? r.x : r.x + r.w / 2, y: r.y, w: r.w / 2, h: r.h };
}

// ---------------------------------------------------------------- klavye
/** AutoCAD palet kısayolları → eylem */
export const SHORTCUTS = Object.freeze({ 0: 'clean', 1: 'props', 2: 'x-dc', 3: 'x-palettes', 8: 'x-quickcalc', 9: 'cmd' });
/**
 * Klavye olayı → eylem | null. Ctrl+rakam (macOS'ta ⌘ de); web'de tarayıcı Ctrl+1…9'u sekme geçişine ayırdığından
 * Alt+rakam da kabul edilir. Rakam fiziksel tuştan okunur (AZERTY'de Shift gerekmez). AltGr (Ctrl+Alt) sayılmaz.
 */
export function shortcutAction(e, { web = false, mac = false } = {}) {
  const ctrl = e.ctrlKey || (mac && e.metaKey);
  if (ctrl && e.shiftKey && !e.altKey && (e.code === 'KeyH' || String(e.key).toLowerCase() === 'h')) return 'hideall'; // HIDEPALETTES / SHOWPALETTES
  if (e.shiftKey || e.repeat) return null;
  const d = /^Digit(\d)$/.exec(e.code || '')?.[1] ?? (/^\d$/.test(e.key || '') && !/^Numpad/.test(e.code || '') ? e.key : null);
  if (d == null || !(d in SHORTCUTS)) return null;
  if (ctrl && !e.altKey) return SHORTCUTS[d];
  if (web && e.altKey && !e.ctrlKey && !e.metaKey) return SHORTCUTS[d];
  return null;
}
/** Kısayol etiketi (ipucu) */
export function shortcutLabel(pid, { web = false } = {}) {
  const d = Object.keys(SHORTCUTS).find((k) => SHORTCUTS[k] === pid);
  if (d == null) return '';
  return web && d !== '0' ? `Alt+${d}` : `Ctrl+${d}`;
}
