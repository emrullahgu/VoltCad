// Dokunmatik jest tanıyıcı — saf (DOM'suz) mantık. Ayrıntı: docs/features/touch-gestures.md
//
// İşaretçi olaylarını (W3C Pointer Events 3 modeli: pointerdown / pointermove / pointerup / pointercancel, pointerId,
// pointerType, button, buttons) sırayla alır ve jest olayları üretir:
//   tap, doubletap, longpress → pressmove* → pressend | presscancel, panstart → pan* → panend,
//   pinchstart → pinch* → pinchend, twofingertap, threefingertap, cancel, rejected (avuç reddi).
// Yalnız parmak (pointerType 'touch') jestleri tanınır. Fare ve kalem editörde fare gibi işlenir; kalem yalnız avuç
// reddi için izlenir: kalem ekrana değerken (ve kalktıktan sonra penGraceMs boyunca) gelen parmak dokunuşları reddedilir.
//
// Zaman damgaları ms (PointerEvent.timeStamp ya da performance.now()). Uzun bas zaman aşımıyla oluştuğundan çağıran
// nextDeadline() anında tick(t) çağırır (tarayıcıda setTimeout, testte doğrudan). Bu modül DOM'a, window'a ya da
// i18n'e dokunmaz; src/ext/touchgest.js tarafından kullanılır, tests/touch-gestures.test.js ile sınanır.

/**
 * Varsayılan eşikler (CSS px, ms).
 * - longPressMs 500 ve longPressSlop 8: Dalga 4 planı §3.9 dokunmatik-jest kabul ölçütü ("uzun bas (500 ms, < 8 px)").
 * - tapSlop 8: dokunma ile sürüklemeyi ayıran eşik; uzun basla aynı tutulur (tutarlılık).
 * - doubleTapMs 300, doubleTapSlop 24: platform alışkanlığı (Android ViewConfiguration DOUBLE_TAP_TIMEOUT 300 ms);
 *   VoltCAD seçimi, standart değeri değildir — doğrulanmalı (cihazda kullanıcı denemesi).
 * - multiTapMs 350, multiTapSlop 12: iki/üç parmakla dokunmanın en uzun süresi ve en büyük kayması; VoltCAD seçimi,
 *   doğrulanmalı.
 * - penGraceMs 300: kalem kalktıktan sonra avuç dokunuşlarının reddedildiği süre; VoltCAD seçimi, doğrulanmalı.
 */
export const GESTURE_DEFAULTS = Object.freeze({
  longPressMs: 500,
  longPressSlop: 8,
  tapSlop: 8,
  doubleTapMs: 300,
  doubleTapSlop: 24,
  multiTapMs: 350,
  multiTapSlop: 12,
  palmRejection: true,
  penGraceMs: 300,
});

const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const num = (v, d = 0) => (Number.isFinite(v) ? v : d);

/**
 * İşaretçi türü: 'mouse' | 'pen' | 'eraser' | 'touch' | 'unknown'.
 * Silgi ucu Pointer Events'te button 5 / buttons bit 32 ile gelir (W3C Pointer Events 3, "button" ve "buttons" tablosu).
 */
export function pointerKind(e) {
  const t = String(e?.pointerType || '').toLowerCase();
  if (t === 'pen') return e.button === 5 || (num(e.buttons) & 32) ? 'eraser' : 'pen';
  if (t === 'touch' || t === 'mouse') return t;
  return 'unknown';
}

/**
 * PointerEvent'i tanıyıcı olayına çevirir. type: 'down' | 'move' | 'up' | 'cancel'. x, y: tuvale göre CSS px.
 * @returns {{type:string,id:number,x:number,y:number,t:number,pointerType:string,button:number,buttons:number}}
 */
export function toGestureEvent(type, e, x, y, t) {
  return {
    type, id: e.pointerId, x: num(x), y: num(y), t: num(t, num(e.timeStamp)),
    pointerType: String(e.pointerType || ''), button: num(e.button), buttons: num(e.buttons),
  };
}

/**
 * Jest tanıyıcı. feed(olay) ve tick(t) jest olayları dizisi döndürür.
 * @param {Partial<typeof GESTURE_DEFAULTS>} [cfg]
 */
export function createGestureRecognizer(cfg = {}) {
  const c = { ...GESTURE_DEFAULTS, ...cfg };
  const touches = new Map(); // id → {x0, y0, x, y, t0}
  const rejected = new Set(); // avuç reddiyle izlenmeyen parmaklar
  const pens = new Set();
  let penUpAt = -Infinity;
  let mode = 'idle'; // idle | pending | pan | press | pinch | done
  let start = 0; // jestin ilk dokunuş zamanı
  let maxTouches = 0;
  let maxMoved = 0; // jest boyunca herhangi bir parmağın en büyük kayması
  let startCenter = null;
  let pinch = null; // {a, b, d0, d, cx, cy}
  let lastTap = null; // {x, y, t} — son dokunmanın kalkışı

  const centerOf = () => {
    let sx = 0, sy = 0;
    for (const p of touches.values()) { sx += p.x; sy += p.y; }
    const n = touches.size || 1;
    return [sx / n, sy / n];
  };
  const pinchGeom = () => {
    const pa = touches.get(pinch.a), pb = touches.get(pinch.b);
    return { d: dist(pa.x, pa.y, pb.x, pb.y), cx: (pa.x + pb.x) / 2, cy: (pa.y + pb.y) / 2 };
  };
  const beginPinch = (out) => {
    const ids = [...touches.keys()];
    pinch = { a: ids[0], b: ids[1], d0: 0, d: 0, cx: 0, cy: 0 };
    const g = pinchGeom();
    Object.assign(pinch, { d0: g.d, d: g.d, cx: g.cx, cy: g.cy });
    mode = 'pinch';
    out.push({ type: 'pinchstart', cx: g.cx, cy: g.cy, d: g.d });
  };
  const endPinch = (out) => {
    if (!pinch) return;
    out.push({ type: 'pinchend', scale: pinch.d0 > 0 ? pinch.d / pinch.d0 : 1 });
    pinch = null;
  };
  const finish = (out, t) => { // bütün parmaklar kalktı
    if (maxTouches >= 2 && maxTouches <= 3 && maxMoved <= c.multiTapSlop && t - start <= c.multiTapMs && mode !== 'cancelled') {
      out.push({ type: maxTouches === 2 ? 'twofingertap' : 'threefingertap', x: startCenter[0], y: startCenter[1], t });
    }
    mode = 'idle'; maxTouches = 0; maxMoved = 0; startCenter = null; pinch = null;
  };
  const penActive = (t) => pens.size > 0 || t - penUpAt < c.penGraceMs;

  function feedPen(ev, out) {
    if (ev.type === 'down') {
      pens.add(ev.id);
      if (c.palmRejection && touches.size) { // kalem değdi: süren parmak jesti avuçtur → iptal
        if (mode === 'press') out.push({ type: 'presscancel', reason: 'pen' });
        if (mode === 'pan') out.push({ type: 'panend', reason: 'pen' });
        endPinch(out);
        out.push({ type: 'cancel', reason: 'pen', ids: [...touches.keys()] });
        for (const id of touches.keys()) rejected.add(id);
        touches.clear();
        mode = 'idle'; maxTouches = 0; maxMoved = 0; startCenter = null; lastTap = null;
      }
    } else if (ev.type === 'up' || ev.type === 'cancel') {
      if (pens.delete(ev.id)) penUpAt = ev.t;
    }
    return out;
  }

  function feed(ev) {
    const out = [];
    const kind = pointerKind(ev);
    if (kind === 'pen' || kind === 'eraser') return feedPen(ev, out);
    if (kind !== 'touch') return out;
    const { id, x, y, t } = ev;

    if (rejected.has(id)) {
      if (ev.type === 'up' || ev.type === 'cancel') rejected.delete(id);
      out.push({ type: 'rejected', id });
      return out;
    }

    if (ev.type === 'down') {
      if (c.palmRejection && penActive(t)) { rejected.add(id); out.push({ type: 'rejected', id }); return out; }
      if (touches.has(id)) return out; // yinelenen down
      touches.set(id, { x0: x, y0: y, x, y, t0: t });
      if (touches.size === 1 && (mode === 'idle' || mode === 'cancelled')) {
        mode = 'pending'; start = t; maxTouches = 1; maxMoved = 0; startCenter = [x, y];
        return out;
      }
      maxTouches = Math.max(maxTouches, touches.size);
      if (touches.size === 2) startCenter = centerOf();
      if (mode === 'pending') beginPinch(out);
      else if (mode === 'pan') { out.push({ type: 'panend' }); beginPinch(out); }
      else if (mode === 'press') { out.push({ type: 'presscancel', reason: 'multitouch' }); beginPinch(out); } // 2.5.2: ikinci parmak iptal eder
      else if (mode === 'done' && touches.size === 2 && !pinch) { /* bekleme: yeni jest yok */ }
      lastTap = null;
      return out;
    }

    const p = touches.get(id);
    if (!p) return out; // bilinmeyen işaretçi (ör. süzgeç kurulmadan önce başlamış)

    if (ev.type === 'move') {
      const lx = p.x, ly = p.y;
      p.x = x; p.y = y;
      const moved = dist(x, y, p.x0, p.y0);
      if (moved > maxMoved) maxMoved = moved;
      if (mode === 'pending') {
        if (moved > c.tapSlop) {
          mode = 'pan';
          out.push({ type: 'panstart', x0: p.x0, y0: p.y0, x, y });
          out.push({ type: 'pan', dx: x - p.x0, dy: y - p.y0, x, y });
        }
      } else if (mode === 'pan') out.push({ type: 'pan', dx: x - lx, dy: y - ly, x, y });
      else if (mode === 'press') out.push({ type: 'pressmove', id, x, y });
      else if (mode === 'pinch' && pinch && (id === pinch.a || id === pinch.b)) {
        const g = pinchGeom();
        const ds = pinch.d > 0 && g.d > 0 ? g.d / pinch.d : 1;
        out.push({ type: 'pinch', scale: pinch.d0 > 0 ? g.d / pinch.d0 : 1, ds, dx: g.cx - pinch.cx, dy: g.cy - pinch.cy, cx: g.cx, cy: g.cy });
        Object.assign(pinch, g);
      }
      return out;
    }

    if (ev.type === 'up') {
      touches.delete(id);
      if (mode === 'pending') {
        if (t - p.t0 >= c.longPressMs && maxMoved <= c.longPressSlop) {
          // tick hiç gelmediyse bile süre dolmuş: uzun bas + bırakış
          out.push({ type: 'longpress', id, x: p.x, y: p.y, t: p.t0 + c.longPressMs });
          out.push({ type: 'pressend', id, x: p.x, y: p.y });
          lastTap = null;
        } else {
          out.push({ type: 'tap', id, x: p.x, y: p.y, t });
          if (lastTap && p.t0 - lastTap.t <= c.doubleTapMs && dist(p.x, p.y, lastTap.x, lastTap.y) <= c.doubleTapSlop) {
            out.push({ type: 'doubletap', id, x: p.x, y: p.y, t });
            lastTap = null;
          } else lastTap = { x: p.x, y: p.y, t };
        }
        mode = 'idle'; maxTouches = 0; maxMoved = 0; startCenter = null;
      } else if (mode === 'pan') {
        out.push({ type: 'panend', x: p.x, y: p.y });
        mode = 'idle'; maxTouches = 0; maxMoved = 0; startCenter = null; lastTap = null;
      } else if (mode === 'press') {
        out.push({ type: 'pressend', id, x: p.x, y: p.y });
        mode = 'idle'; maxTouches = 0; maxMoved = 0; startCenter = null; lastTap = null;
      } else if (mode === 'pinch' || mode === 'done') {
        if (pinch && (id === pinch.a || id === pinch.b)) {
          endPinch(out);
          if (touches.size >= 2) beginPinch(out); // üçüncü parmak kaldıysa yeni çift
          else mode = 'done';
        }
        if (!touches.size) finish(out, t);
      }
      return out;
    }

    if (ev.type === 'cancel') { // pointercancel: tarayıcı/OS dokunuşu aldı → jest iptal, eylem yok
      touches.delete(id);
      if (mode === 'press') out.push({ type: 'presscancel', reason: 'cancel' });
      if (mode === 'pan') out.push({ type: 'panend', reason: 'cancel' });
      endPinch(out);
      out.push({ type: 'cancel', reason: 'cancel', ids: [id] });
      lastTap = null;
      if (touches.size) mode = 'done';
      else { mode = 'idle'; maxTouches = 0; maxMoved = 0; startCenter = null; }
      if (mode === 'done') maxTouches = 99; // kalan parmaklar çok parmaklı dokunma üretmesin
      return out;
    }
    return out;
  }

  /** Zaman ilerledi: uzun bas süresi dolduysa 'longpress' üretir. */
  function tick(t) {
    const out = [];
    if (mode !== 'pending' || touches.size !== 1) return out;
    const [id, p] = touches.entries().next().value;
    if (t - p.t0 >= c.longPressMs && maxMoved <= c.longPressSlop) {
      mode = 'press';
      lastTap = null;
      out.push({ type: 'longpress', id, x: p.x, y: p.y, t });
    }
    return out;
  }

  /** Bir sonraki tick zamanı (uzun bas bekleniyorsa), yoksa null. */
  function nextDeadline() {
    if (mode !== 'pending' || touches.size !== 1) return null;
    return touches.values().next().value.t0 + c.longPressMs;
  }

  function reset() {
    touches.clear(); rejected.clear(); pens.clear();
    penUpAt = -Infinity; mode = 'idle'; maxTouches = 0; maxMoved = 0; startCenter = null; pinch = null; lastTap = null;
  }

  return {
    feed, tick, nextDeadline, reset,
    get mode() { return mode; },
    get touchCount() { return touches.size; },
    get cfg() { return c; },
    penActive: (t) => penActive(num(t, Infinity)),
    isTracked: (id) => touches.has(id),
    isRejected: (id) => rejected.has(id),
  };
}

/**
 * Bir olay dizisini tanıyıcıdan geçirir; ticks: tick zamanları (uzun bas için). Test ve hata ayıklama yardımcısı.
 * @returns {object[]} üretilen bütün jest olayları
 */
export function recognize(events, cfg = {}) {
  const r = createGestureRecognizer(cfg);
  const out = [];
  for (const ev of events) {
    if (ev.type === 'tick') { out.push(...r.tick(ev.t)); continue; }
    const dl = r.nextDeadline();
    if (dl != null && ev.t >= dl) out.push(...r.tick(dl)); // zaman aşımı olaydan önce dolmuştu
    out.push(...r.feed(ev));
  }
  return out;
}

/**
 * Jest → VoltCAD eylemi kararı (saf). Ayarlar src/ext/touchgest.js sistem değişkenlerinden gelir.
 * @param {object} g jest olayı
 * @param {{tool:boolean, hit:boolean, dtap:number, multiTap:number, loupeSticky?:boolean}} ctx
 *   dtap: 0 kapalı, 1 sığdır, 2 yakınlaştır; multiTap: 0 kapalı, 1 iki parmak geri al / üç parmak yinele
 * @returns {string|null} 'edit' | 'fit' | 'zoomin' | 'undo' | 'redo' | 'loupe' | 'toggle-select' | null
 */
export function gestureAction(g, ctx) {
  switch (g?.type) {
    case 'doubletap':
      if (ctx.tool) return null; // araçta her dokunma nokta koyar; çift dokunma ayrıca eylem yapmaz
      if (ctx.hit) return 'edit';
      return ctx.dtap === 1 ? 'fit' : ctx.dtap === 2 ? 'zoomin' : null;
    case 'longpress':
      if (ctx.tool) return 'loupe';
      return ctx.hit ? 'toggle-select' : 'loupe';
    case 'twofingertap': return !ctx.tool && ctx.multiTap === 1 ? 'undo' : null;
    case 'threefingertap': return !ctx.tool && ctx.multiTap === 1 ? 'redo' : null;
    default: return null;
  }
}
