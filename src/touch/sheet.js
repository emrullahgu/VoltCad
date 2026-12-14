// Dokunmatik kabuk — saf (DOM'suz) mantık. Ayrıntı: docs/features/touch-shell.md
//
// İçerik:
//   - Alt sayfa (bottom sheet) durum makinesi: 3 tutunma noktası (peek / half / full) + kapalı.
//     Sürükleme, fırlatma (hız), dokunarak döngü, adım (klavye / tek işaretçi alternatifi, WCAG 2.2 2.5.7).
//   - Hız ölçer (son ~100 ms'lik örneklerden px/ms).
//   - VisualViewport'tan yazılım klavyesi payı (komut satırını örtmemek için).
//   - Düzen kipi (phone / tablet / desktop) ve dokunmatik arayüz tercihinin çözümü.
//   - Dokunma hedefi denetimi (≥ 44 px; WCAG 2.2 2.5.5 AAA / Apple HIG 44 pt / Material 48 dp).
//
// Bu modül DOM'a, window'a ya da i18n'e dokunmaz; src/ext/touchui.js tarafından kullanılır ve
// tests/touch-sheet.test.js ile doğrudan node --test altında sınanır.

/** En küçük dokunma hedefi (CSS px). WCAG 2.2 2.5.5 (AAA) ve Apple HIG 44 pt. */
export const MIN_TARGET_PX = 44;
/** Tutunma noktaları, alçaktan yükseğe. */
export const DETENTS = Object.freeze(['peek', 'half', 'full']);
/** Varsayılan ayarlar. peek: yalnız tutamak + sekme şeridi görünür. */
export const SHEET_DEFAULTS = Object.freeze({
  peek: 96,          // px — tutamak (≥ 44) + sekme şeridi (≥ 44)
  half: 0.5,         // kullanılabilir yüksekliğin oranı
  full: 1,           // kullanılabilir yüksekliğin oranı
  flingVelocity: 0.5, // px/ms — bunun üstünde bırakış "fırlatma" sayılır (yön belirleyici)
  dismissRatio: 0.5, // peek yüksekliğinin bu oranının altına inilirse sayfa kapanır
  tapSlop: 8,        // px — bundan az hareket dokunma sayılır (sürükleme değil)
  rubber: 0.25,      // sınır dışı sürüklemede direnç katsayısı
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const finite = (v, d = 0) => (Number.isFinite(v) ? v : d);

/**
 * Tutunma yükseklikleri (px). Monotonluk garanti: peek ≤ half ≤ full ≤ space.
 * @param {number} space kullanılabilir dikey alan (üst çubuk ile alt çubuk arası), px
 * @param {object} [cfg]
 */
export function detentHeights(space, cfg = {}) {
  const c = { ...SHEET_DEFAULTS, ...cfg };
  const s = Math.max(0, finite(space));
  const full = Math.round(clamp(c.full <= 1 ? s * c.full : c.full, 0, s));
  const peek = Math.round(clamp(c.peek <= 1 ? s * c.peek : c.peek, 0, full));
  const half = Math.round(clamp(c.half <= 1 ? s * c.half : c.half, peek, full));
  return { peek, half, full };
}

/** Yeni alt sayfa durumu (kapalı). */
export function createSheet(space = 0, cfg = {}) {
  const c = { ...SHEET_DEFAULTS, ...cfg };
  return { open: false, detent: 'half', space: Math.max(0, finite(space)), cfg: c, drag: null };
}

/** Sayfanın şu anki görünen yüksekliği (px). Kapalıysa 0; sürüklenirken parmağı izler. */
export function sheetHeight(state) {
  if (state.drag) return state.drag.h;
  if (!state.open) return 0;
  return detentHeights(state.space, state.cfg)[state.detent];
}

/** Sınır dışı sürüklemeye direnç (lastik bant) uygular. */
export function rubberBand(h, heights, k = SHEET_DEFAULTS.rubber) {
  if (h > heights.full) return heights.full + (h - heights.full) * k;
  if (h < 0) return h * k;
  return h;
}

/**
 * Bırakılan yüksekliğe ve hıza göre hedef tutunma noktası (ya da 'closed').
 * vy: px/ms, pozitif = aşağı (sayfa küçülür). Fırlatmada yön kazanır, aksi hâlde en yakın nokta.
 */
export function snapDetent(heights, h, vy = 0, cfg = {}) {
  const c = { ...SHEET_DEFAULTS, ...cfg };
  const order = DETENTS.map((d) => [d, heights[d]]);
  if (Math.abs(vy) >= c.flingVelocity) {
    if (vy < 0) { // yukarı fırlatma: şu anki yükseklikten büyük ilk nokta
      for (const [d, y] of order) if (y > h + 1) return d;
      return 'full';
    }
    for (let i = order.length - 1; i >= 0; i--) if (order[i][1] < h - 1) return order[i][0];
    return 'closed'; // peek'in altına aşağı fırlatma → kapat
  }
  if (h < heights.peek * c.dismissRatio) return 'closed';
  let best = 'peek', bd = Infinity;
  for (const [d, y] of order) { const dd = Math.abs(y - h); if (dd < bd) { bd = dd; best = d; } }
  return best;
}

/**
 * Durum makinesi. Olaylar:
 *   {type:'open', detent?}  {type:'close'}  {type:'toggle'}  {type:'snap', detent}
 *   {type:'cycle'}          peek → half → full → peek (tutamağa dokunma; tek işaretçi alternatifi)
 *   {type:'step', dir}      +1 büyüt / −1 küçült (peek'ten −1 → kapat); klavye ↑/↓
 *   {type:'resize', space}  kullanılabilir alan değişti
 *   {type:'dragStart', y}  {type:'dragMove', y}  {type:'dragEnd', y, vy}  {type:'dragCancel'}
 * Saf: yeni durum nesnesi döner, girdiyi değiştirmez.
 */
export function sheetReducer(state, ev) {
  const s = { ...state };
  const H = () => detentHeights(s.space, s.cfg);
  switch (ev?.type) {
    case 'open':
      s.open = true; s.drag = null;
      if (ev.detent && DETENTS.includes(ev.detent)) s.detent = ev.detent;
      return s;
    case 'close':
      s.open = false; s.drag = null; return s;
    case 'toggle':
      s.open = !s.open; s.drag = null; return s;
    case 'snap':
      if (ev.detent === 'closed') { s.open = false; s.drag = null; return s; }
      if (!DETENTS.includes(ev.detent)) return state;
      s.open = true; s.detent = ev.detent; s.drag = null; return s;
    case 'cycle': {
      if (!s.open) { s.open = true; return s; }
      const i = DETENTS.indexOf(s.detent);
      s.detent = DETENTS[(i + 1) % DETENTS.length];
      return s;
    }
    case 'step': {
      const dir = Math.sign(finite(ev.dir));
      if (!dir) return state;
      if (!s.open) { if (dir > 0) { s.open = true; s.detent = 'peek'; } return s; }
      const i = DETENTS.indexOf(s.detent) + dir;
      if (i < 0) { s.open = false; return s; }
      s.detent = DETENTS[Math.min(i, DETENTS.length - 1)];
      return s;
    }
    case 'resize':
      s.space = Math.max(0, finite(ev.space, s.space));
      if (s.drag) s.drag = { ...s.drag, h: clamp(s.drag.h, 0, H().full) };
      return s;
    case 'dragStart': {
      const h0 = sheetHeight(s);
      s.drag = { y0: finite(ev.y), h0, h: h0, moved: 0 };
      return s;
    }
    case 'dragMove': {
      if (!s.drag) return state;
      const dy = finite(ev.y) - s.drag.y0; // aşağı pozitif → sayfa küçülür
      s.drag = { ...s.drag, h: rubberBand(s.drag.h0 - dy, H(), s.cfg.rubber), moved: Math.max(s.drag.moved, Math.abs(dy)) };
      return s;
    }
    case 'dragEnd': {
      if (!s.drag) return state;
      const d = s.drag;
      const dy = Number.isFinite(ev.y) ? ev.y - d.y0 : d.h0 - d.h;
      const moved = Math.max(d.moved, Math.abs(dy));
      s.drag = null;
      if (moved < s.cfg.tapSlop) return sheetReducer(s, { type: 'cycle' }); // dokunma = döngü
      const h = Number.isFinite(ev.y) ? d.h0 - dy : d.h;
      const target = snapDetent(H(), h, finite(ev.vy), s.cfg);
      if (target === 'closed') { s.open = false; return s; }
      s.open = true; s.detent = target;
      return s;
    }
    case 'dragCancel':
      if (!s.drag) return state;
      s.drag = null; return s;
    default:
      return state;
  }
}

/**
 * Sekme değişince (showTab: araç çubuğu '@' düğmeleri, çift tıklamayla Özellik, Ctrl+F, APPLOAD) ya da
 * panel içindeki bir öğe odak alınca: telefon düzeninde sayfa küçük noktadaysa sekme gövdesi gizlidir →
 * yarıma açılır. Aksi hâlde null (durum değişmez).
 */
export function revealEvent({ mode, open, detent } = {}) {
  return mode === 'phone' && open && detent === 'peek' ? { type: 'snap', detent: 'half' } : null;
}

/**
 * Tutamak etkinleştirme bekçisi. İşaretçi dokunması pointerup'ta (dragEnd) işlenir; ardından gelen click
 * yutulur. İşaretçi olayı olmadan gelen her click (klavye Enter/Boşluk, VoiceOver/TalkBack çift dokunma,
 * Switch Control, sesle denetim) döngüyü çalıştırır (WCAG 2.2 2.5.7 tek işaretçi seçeneği).
 * pointerHandled(t): pointerup işlendi. shouldActivate(t): bu click döngüyü çalıştırmalı mı?
 */
export function createActivationGuard(windowMs = 700) {
  let last = -Infinity;
  return {
    pointerHandled(t) { last = finite(t, -Infinity); },
    shouldActivate(t) {
      const tt = finite(t, NaN);
      const swallow = Number.isFinite(last) && (!Number.isFinite(tt) || (tt >= last && tt - last <= windowMs));
      last = -Infinity; // bekçi yalnız bir click'i yutar
      return !swallow;
    },
  };
}

/**
 * Hız ölçer: push(tMs, y) ile örnek ekle, velocity() px/ms döner (son windowMs içindeki ilk ve son örnek).
 */
export function createVelocityTracker(windowMs = 100) {
  const pts = [];
  return {
    push(t, y) {
      if (!Number.isFinite(t) || !Number.isFinite(y)) return;
      pts.push([t, y]);
      while (pts.length > 2 && t - pts[0][0] > windowMs) pts.shift();
    },
    velocity() {
      if (pts.length < 2) return 0;
      const [t0, y0] = pts[0], [t1, y1] = pts[pts.length - 1];
      const dt = t1 - t0;
      return dt > 0 ? (y1 - y0) / dt : 0;
    },
    reset() { pts.length = 0; },
  };
}

/**
 * Yazılım klavyesinin düzen görünüm alanının altında kapladığı pay (px).
 * layoutHeight: window.innerHeight (düzen görünüm alanı), vv: {height, offsetTop, scale} (window.visualViewport).
 * İki parmakla yakınlaştırılmışken (scale > 1) görünür alan klavye yüzünden değil yakınlaştırma yüzünden küçülür → 0.
 */
export function keyboardInset(layoutHeight, vv) {
  if (!vv || !Number.isFinite(layoutHeight)) return 0;
  if (finite(vv.scale, 1) > 1.01) return 0;
  const inset = layoutHeight - finite(vv.height, layoutHeight) - finite(vv.offsetTop, 0);
  return inset > 0.5 ? Math.round(inset) : 0;
}

/** Klavye açık mı? Adres çubuğu daralması gibi küçük farkları ayıklar. */
export function isKeyboardOpen(inset, threshold = 120) {
  return finite(inset) >= threshold;
}

/**
 * Düzen kipi; style.css/touch.css kırılımlarıyla aynı. phone: ≤ 560 px genişlik (alt sayfa),
 * tablet: ≤ 900 px (yan çekmece), desktop: diğerleri (masaüstü düzeni değişmez).
 * Yön kilitlenmez (WCAG 1.3.4): kip her yeniden boyutlanmada yeniden hesaplanır.
 */
export function layoutMode({ width } = {}) {
  const w = finite(width, 1280);
  if (w <= 560) return 'phone';
  if (w <= 900) return 'tablet';
  return 'desktop';
}

/** Dokunmatik arayüz tercihi: 0 otomatik (birincil işaretçi kaba ise), 1 her zaman, 2 hiçbir zaman. */
export function resolveTouchUi(pref, coarse) {
  const p = Number(pref);
  if (p === 1) return true;
  if (p === 2) return false;
  return !!coarse;
}

/**
 * Dokunma hedefi denetimi. items: [{id, w, h}] (getBoundingClientRect boyutları).
 * Görünmeyen (0×0) öğeler atlanır. Dönen: {ok, checked, fails:[{id,w,h}]}.
 */
export function auditTargets(items, min = MIN_TARGET_PX) {
  const fails = [];
  let checked = 0;
  for (const it of items || []) {
    const w = finite(it?.w), h = finite(it?.h);
    if (w <= 0 || h <= 0) continue;
    checked++;
    // alt piksel yuvarlama payı: 43.5 px kabul
    if (w < min - 0.5 || h < min - 0.5) fails.push({ id: it.id, w, h });
  }
  return { ok: fails.length === 0, checked, fails };
}

/**
 * Alt sayfa için kullanılabilir dikey alan: görünür yükseklik − üst çubuk − alt çubuk − klavye payı.
 */
export function sheetSpace({ viewportHeight, topbar = 0, bottom = 0, keyboard = 0 } = {}) {
  return Math.max(0, Math.round(finite(viewportHeight) - finite(topbar) - finite(bottom) - finite(keyboard)));
}
