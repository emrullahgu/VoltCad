// Dokunmatik jestler: çift dokunma, uzun bas, büyüteç, iki/üç parmakla dokunma, kalem-parmak ayrımı (avuç reddi),
// tek işaretçili alternatif düğmeler. Ayrıntı: docs/features/touch-gestures.md
// Saf mantık src/touch/gestures.js ve src/touch/loupe.js'te (tests/touch-gestures.test.js). Editöre registerPointerFilter
// ile bağlanır (src/editor.js bind() süzgeci önce çağırır). Fare olaylarına hiç dokunulmaz.
//
// Komutlar: DOKUNJEST / TOUCHGEST (jestler aç/kapat), BUYUTEC / LOUPE (araçta her dokunuşta büyüteç),
//           YAKINLAS / ZOOMIN, UZAKLAS / ZOOMOUT (iki parmakla yakınlaştırmanın tek işaretçili karşılığı).
// Değişkenler: VCTOUCHGEST, VCTOUCHDTAP, VCTOUCHMULTI, VCTOUCHPEN, VCLOUPE, VCTOUCHBTN (kullanıcı tercihi, tarayıcıda saklanır).
import {
  registerCommand, registerAction, registerSysvar, getSysvar, setSysvar, registerInit, registerPointerFilter, getHost,
} from '../ext-api.js';
import { t, tn } from '../i18n.js';
import { runButton } from '../cmdundo.js';
import { regionOf } from '../layout/region.js'; // r6-pafta
import { createGestureRecognizer, toGestureEvent, gestureAction, pointerKind } from '../touch/gestures.js';
import { createLoupeSession, loupePlacement, loupeSource, LOUPE_DEFAULTS } from '../touch/loupe.js';

const HAS_DOM = typeof document !== 'undefined' && typeof window !== 'undefined';
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const sv = (name, def) => Number(getSysvar(name, def));

let refreshButtons = () => {};

registerSysvar('VCTOUCHGEST', {
  type: 'int', init: 1, values: [0, 1], scope: 'registry',
  desc: t('Dokunmatik jestler (çift dokunma, uzun bas, büyüteç, çok parmakla dokunma): 0 kapalı, 1 açık'),
});
registerSysvar('VCTOUCHDTAP', {
  type: 'int', init: 1, values: [0, 1, 2], scope: 'registry',
  desc: t('Boş alana çift dokunma: 0 hiçbir şey, 1 sığdır, 2 iki kat yakınlaştır (nesneye çift dokunma düzenler)'),
});
registerSysvar('VCTOUCHMULTI', {
  type: 'int', init: 1, values: [0, 1], scope: 'registry',
  desc: t('İki parmakla dokunma geri al, üç parmakla dokunma yinele: 0 kapalı, 1 açık'),
});
registerSysvar('VCTOUCHPEN', {
  type: 'int', init: 1, values: [0, 1], scope: 'registry',
  desc: t('Kalem kipi: 1 ise kalem kullanılınca parmak yalnız kaydırır/yakınlaştırır ve kalem değerken avuç dokunuşu yok sayılır'),
});
registerSysvar('VCLOUPE', {
  type: 'int', init: 0, values: [0, 1], scope: 'registry',
  desc: t('Büyüteç: 0 araçta uzun basınca, 1 araçta her dokunuşta (uzun bas gerekmez)'),
  onChange: () => refreshButtons(),
});
registerSysvar('VCTOUCHBTN', {
  type: 'int', init: 1, values: [0, 1], scope: 'registry',
  desc: t('Dokunmatik arayüzde yakınlaştır/uzaklaştır/sığdır/geri al/yinele/büyüteç düğmeleri: 0 gizli, 1 görünür'),
  onChange: () => refreshButtons(),
});

/** Salt okunur inceleme / web görüntüleyici: geri al ve yinele jestleri ile düğmeleri yoktur. */
const reviewing = () => sv('VCREVIEW', 0) === 1;

const toast = (msg) => getHost()?.toast?.(msg);

registerCommand(['DOKUNJEST', 'TOUCHGEST'], 'touchgest');
registerAction('touchgest', () => {
  const v = sv('VCTOUCHGEST', 1) ? 0 : 1;
  setSysvar('VCTOUCHGEST', v);
  toast(v ? t('Dokunmatik jestler: açık') : t('Dokunmatik jestler: kapalı'));
});
registerCommand(['BUYUTEC', 'LOUPE'], 'loupe');
function toggleLoupe() {
  const v = sv('VCLOUPE', 0) ? 0 : 1;
  setSysvar('VCLOUPE', v);
  toast(v ? t('Büyüteç: araçta her dokunuşta') : t('Büyüteç: araçta uzun basınca'));
}
registerAction('loupe', toggleLoupe);
const zoomCenter = (f) => { const r = getHost()?.renderer; if (r) { const g = regionOf(r); r.zoomAt(g[0] + g[2] / 2, g[1] + g[3] / 2, f); } };
registerCommand(['YAKINLAS', 'ZOOMIN'], 'zoomin');
registerAction('zoomin', () => zoomCenter(2));
registerCommand(['UZAKLAS', 'ZOOMOUT'], 'zoomout');
registerAction('zoomout', () => zoomCenter(0.5));

// ------------------------------------------------------------------ jest durumu

const R = createGestureRecognizer();
let own = false;         // bu jest (ilk parmaktan son parmağa) bizde: editör olayları görmez
let loupe = null;        // createLoupeSession
let lastEd = null;
let timer = 0;
let penSeen = false;
let suppressDblUntil = 0;

const penMode = () => penSeen && sv('VCTOUCHPEN', 1) === 1;

/** Editörün bu işaretçi için tuttuğu durumu bırakır (dizi yarıda devralındı). */
function release(ed, ids) {
  for (const id of [].concat(ids)) ed.pointers?.delete(id);
  if (ed.drag) ed.drag = null;
}

function hitAt(ed, sx, sy) {
  const [wx, wy] = ed.r.toWorld(sx, sy);
  return ed.hitCandidates?.(wx, wy, ed.tol(14))?.[0]?.id ?? null;
}

function haptic() { try { navigator.vibrate?.(10); } catch { /* yok say */ } }

function act(a, g, ed) {
  const app = ed.app;
  switch (a) {
    case 'edit': { const id = hitAt(ed, g.x, g.y); if (id != null) app.editEntity?.(id); return; }
    case 'fit': ed.r.zoomExtents(); return;
    case 'zoomin': ed.r.zoomAt(g.x, g.y, 2); return;
    case 'undo': runButton(ed, 'U'); return;
    case 'redo': runButton(ed, 'REDO'); return;
    default:
  }
}

function toggleSelect(ed, sx, sy) {
  const id = hitAt(ed, sx, sy);
  if (id == null) return;
  const grp = ed.pickExpand?.([id]) || [id];
  if (ed.sel.has(id)) grp.forEach((x) => ed.sel.delete(x)); else grp.forEach((x) => ed.sel.add(x));
  ed.selectionChanged();
  ed.r.request();
  ed.app.message?.(tn('Seçim: {n} nesne (uzun bas: ekle / çıkar)', ed.sel.size));
}

// ------------------------------------------------------------------ büyüteç arayüzü

let ui = null;
let raf = 0;

function ensureUi(ed) {
  if (ui || !HAS_DOM) return ui;
  const wrap = ed.canvas.parentElement;
  if (!wrap) return null;
  const box = document.createElement('div');
  box.className = 'vc-loupe';
  box.setAttribute('aria-hidden', 'true');
  const cv = document.createElement('canvas');
  box.append(cv);
  wrap.append(box);
  ui = { box, cv, ctx: cv.getContext('2d'), wrap };
  return ui;
}

function drawLoupe() {
  raf = 0;
  if (!loupe?.active || !ui || !lastEd) return;
  const ed = lastEd, r = ed.r, st = loupe.state;
  const size = LOUPE_DEFAULTS.size, dpr = r.dpr || window.devicePixelRatio || 1;
  if (ui.cv.width !== Math.round(size * dpr)) { ui.cv.width = ui.cv.height = Math.round(size * dpr); }
  const ox = ed.canvas.offsetLeft || 0, oy = ed.canvas.offsetTop || 0;
  const pl = loupePlacement({ x: st.sx + ox, y: st.sy + oy, viewW: ui.wrap.clientWidth, viewH: ui.wrap.clientHeight, size });
  ui.box.style.left = pl.left + 'px';
  ui.box.style.top = pl.top + 'px';
  ui.box.dataset.side = pl.side;
  // merkez: yakalanan nokta (OSNAP) — kalkışta konacak nokta tam ortadadır
  const [cx, cy] = st.point ? r.toScreen(st.point[0], st.point[1]) : [st.sx, st.sy];
  const c = ui.ctx;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, ui.cv.width, ui.cv.height);
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const src = loupeSource({ x: cx, y: cy, size, zoom: LOUPE_DEFAULTS.zoom, dpr, canvasW: r.W, canvasH: r.H });
  if (src) { c.imageSmoothingEnabled = false; c.drawImage(ed.canvas, src.sx, src.sy, src.sw, src.sh, src.dx, src.dy, src.dw, src.dh); }
  c.strokeStyle = ed.snap ? '#ffd54a' : '#4fc3f7';
  c.lineWidth = 1;
  c.beginPath();
  c.moveTo(size / 2, size / 2 - 12); c.lineTo(size / 2, size / 2 - 3);
  c.moveTo(size / 2, size / 2 + 3); c.lineTo(size / 2, size / 2 + 12);
  c.moveTo(size / 2 - 12, size / 2); c.lineTo(size / 2 - 3, size / 2);
  c.moveTo(size / 2 + 3, size / 2); c.lineTo(size / 2 + 12, size / 2);
  c.stroke();
  raf = requestAnimationFrame(drawLoupe);
}

function startLoupe(ed, id, sx, sy, mode) {
  const r = ed.r;
  loupe = createLoupeSession({
    mode, bounds: { w: r.W, h: r.H },
    snap: (x, y) => { ed.updateCursor(x, y); return ed.point(); },
  });
  loupe.start(id, sx, sy);
  ed.app.onCursor?.(ed.cursor, ed.snap);
  r.requestOverlay();
  if (ensureUi(ed)) { ui.box.classList.add('on'); if (!raf) raf = requestAnimationFrame(drawLoupe); }
}

function moveLoupe(ed, sx, sy) {
  loupe.move(sx, sy);
  ed.app.onCursor?.(ed.cursor, ed.snap);
  ed.r.requestOverlay();
}

function stopLoupeUi() {
  if (raf) { cancelAnimationFrame(raf); raf = 0; }
  ui?.box.classList.remove('on');
}

function endLoupe(ed, sx, sy) {
  const res = loupe.end(sx, sy);
  loupe = null;
  stopLoupeUi();
  if (res.action === 'place' && ed.tool?.onPoint) { ed.tool.onPoint(res.point); ed.r.request(); }
  else if (res.action === 'cancel') ed.app.message?.(t('Büyüteç iptal edildi — nokta konmadı'));
}

function cancelLoupe(ed) {
  if (!loupe) return;
  loupe.cancel();
  loupe = null;
  stopLoupeUi();
  ed?.r?.requestOverlay?.();
}

// ------------------------------------------------------------------ jest olayları

function onLongPress(g, ed) {
  if (penMode() && own) return; // kalem kipinde parmak yalnız gezinir
  if (loupe && loupe.id === g.id) return; // VCLOUPE=1: büyüteç bu parmakta zaten açık
  // Editör bu parmağı kaydırmaya çevirdiyse (dokunmatik seçimde > 6 px, src/editor.js onMove) kullanıcı kaydırıyordu:
  // tanıyıcının 8 px eşiği altında kalsa da uzun bas eylemi yapılmaz.
  if (!own && ed.drag?.kind === 'pan') return;
  const tool = !!ed.tool;
  const hit = !tool && hitAt(ed, g.x, g.y) != null;
  const a = gestureAction(g, { tool, hit });
  own = true;
  release(ed, g.id);
  haptic();
  // Parmak zaten kalktı (ana iş parçacığı meşgulken zamanlayıcı geç kaldı; 'longpress' + 'pressend' aynı 'up'
  // olayında geldi): büyüteç açılmaz — açılsa onu kapatacak kalkış olmaz. Araçta yakalanan nokta hemen konur.
  const lifted = !R.isTracked(g.id);
  if (a === 'toggle-select') toggleSelect(ed, g.x, g.y);
  else if (a === 'loupe' && lifted) {
    if (tool && ed.tool.onPoint) { ed.updateCursor(g.x, g.y); ed.tool.onPoint(ed.point()); ed.r.request(); }
  } else if (a === 'loupe') startLoupe(ed, g.id, g.x, g.y, tool ? 'place' : 'inspect');
}

function handle(out, ed) {
  for (const g of out) {
    switch (g.type) {
      case 'longpress': onLongPress(g, ed); break;
      case 'presscancel': case 'pinchstart': cancelLoupe(ed); break;
      case 'pressend': if (loupe && loupe.id === g.id) endLoupe(ed, g.x, g.y); break; // güvenlik: büyüteç kalkışsız kalmasın
      case 'pan': if (own && !loupe) ed.r.panBy(g.dx, g.dy); break;
      case 'pinch': if (own) { ed.r.panBy(g.dx, g.dy); ed.r.zoomAt(g.cx, g.cy, g.ds); } break;
      case 'doubletap': case 'twofingertap': case 'threefingertap': {
        if (g.type === 'doubletap') suppressDblUntil = now() + 600; // tarayıcının dblclick'i ikinci kez düzenleme açmasın
        const tool = !!ed.tool;
        const hit = g.type === 'doubletap' && !tool && !(own && penMode()) ? hitAt(ed, g.x, g.y) != null : false;
        const a = gestureAction(g, { tool, hit, dtap: sv('VCTOUCHDTAP', 1), multiTap: reviewing() ? 0 : sv('VCTOUCHMULTI', 1) });
        if (a) setTimeout(() => act(a, g, ed), 0); // editör bu dokunuşu işledikten sonra
        break;
      }
      case 'cancel':
        cancelLoupe(ed);
        if (g.reason === 'pen' && !own) release(ed, g.ids || []);
        break;
      default:
    }
  }
}

function schedule() {
  if (timer) { clearTimeout(timer); timer = 0; }
  const dl = R.nextDeadline();
  if (dl == null) return;
  timer = setTimeout(() => {
    timer = 0;
    if (!lastEd) return;
    handle(R.tick(now()), lastEd);
  }, Math.max(0, dl - now()) + 1);
}

/** Ekran dönünce eski koordinatlarla nokta konmasın. Etkin ölçüm komutu yeni dokunuşu bekler. */
export function cancelTouchForRotation() {
  if (R.touchCount && lastEd) {
    const ids = [...lastEd.pointers.keys()].filter((id) => R.isTracked(id));
    release(lastEd, ids);
    cancelLoupe(lastEd);
  }
  R.reset();
  own = false;
  schedule();
}

/** İşaretçi süzgeci (src/editor.js bind). true: olay tüketildi. */
export function touchPointerFilter(type, e, ed) {
  const kind = pointerKind(e);
  if (kind === 'mouse' || kind === 'unknown') return false;
  if (sv('VCTOUCHGEST', 1) === 0) {
    if (loupe) cancelLoupe(ed);
    if (R.touchCount || own) { R.reset(); own = false; }
    return false;
  }
  lastEd = ed;
  const [x, y] = ed.local(e);
  const ev = toGestureEvent(type, e, x, y, now());

  if (kind === 'pen' || kind === 'eraser') {
    if (type === 'down') penSeen = true;
    handle(R.feed(ev), ed);
    return false; // kalem editörde fare gibi işlenir (kesin nokta, üzerinde gezinme)
  }

  // parmak
  const out = R.feed(ev);
  schedule();
  const rejected = out.some((g) => g.type === 'rejected');
  let loupeEnded = false;
  if (loupe && loupe.id === e.pointerId) {
    if (type === 'move') moveLoupe(ed, x, y);
    else if (type === 'up') { endLoupe(ed, x, y); loupeEnded = true; }
  }
  // Büyüteç bu kalkışta nokta koyduysa aynı parmağın geç gelen uzun bas / bırakış olayları ikinci kez işlenmez.
  handle(loupeEnded ? out.filter((g) => !(g.id === e.pointerId && (g.type === 'longpress' || g.type === 'pressend'))) : out, ed);
  if (type === 'down' && !rejected && !own && R.touchCount === 1) {
    if (penMode()) own = true;
    else if (ed.tool && sv('VCLOUPE', 0) === 1) { own = true; startLoupe(ed, e.pointerId, x, y, 'place'); }
  }
  const consumed = rejected || own;
  if (R.touchCount === 0 && (type === 'up' || type === 'cancel')) own = false;
  if (type === 'cancel') return false; // editör kendi temizliğini yapar
  return consumed;
}

registerPointerFilter(touchPointerFilter);

// ------------------------------------------------------------------ tek işaretçili düğmeler + stil

const CSS = `
.vc-loupe { position: absolute; z-index: 30; width: ${LOUPE_DEFAULTS.size}px; height: ${LOUPE_DEFAULTS.size}px; border-radius: 50%;
  overflow: hidden; border: 2px solid #4fc3f7; box-shadow: 0 4px 16px rgba(0,0,0,.5); pointer-events: none; display: none; background: #1b1f24; }
.vc-loupe.on { display: block; }
.vc-loupe canvas { width: 100%; height: 100%; display: block; }
.vc-touchnav { position: absolute; z-index: 25; top: calc(8px + env(safe-area-inset-top, 0px)); right: calc(8px + env(safe-area-inset-right, 0px));
  display: none; flex-direction: column; gap: 6px; }
body.touch-ui .vc-touchnav.on { display: flex; }
.vc-touchnav button { min-width: 44px; min-height: 44px; border-radius: 10px; border: 1px solid rgba(255,255,255,.18);
  background: rgba(30,34,40,.82); color: #e8eaed; font-size: 20px; line-height: 1; display: grid; place-items: center; touch-action: manipulation; }
.vc-touchnav button[aria-pressed="true"] { background: #1565c0; border-color: #4fc3f7; }
body.light .vc-touchnav button { background: rgba(255,255,255,.9); color: #222; border-color: rgba(0,0,0,.2); }
/* inceleme çubuğu (.rv-bar, 44 px düğmeler) telefonda bütün genişliği kaplar: düğmeler onun altında başlar */
body.review-mode .vc-touchnav { top: calc(68px + env(safe-area-inset-top, 0px)); }
body.review-mode .vc-touchnav .vc-edit { display: none; }
@media (max-height: 480px) { body.review-mode .vc-touchnav { flex-direction: row; } }
[dir="rtl"] .vc-touchnav { right: auto; left: calc(8px + env(safe-area-inset-left, 0px)); }
`;

registerInit((host) => {
  if (!HAS_DOM) return;
  window.addEventListener('orientationchange', cancelTouchForRotation);
  window.screen?.orientation?.addEventListener?.('change', cancelTouchForRotation);
  if (!document.getElementById('touchgest-css')) {
    const st = document.createElement('style');
    st.id = 'touchgest-css';
    st.textContent = CSS;
    document.head.append(st);
  }
  // Tarayıcının dokunmayla ürettiği dblclick'i, kendi çift dokunma eylemimizden hemen sonra yut (çift düzenleme olmasın).
  window.addEventListener('dblclick', (e) => {
    if (now() < suppressDblUntil && e.target === host.editor?.canvas) { e.stopImmediatePropagation(); e.preventDefault(); }
  }, true);
  // Esc yalnız büyüteci iptal eder; etkin komut (LINE vb.) sürer — src/main.js genel Esc işleyicisine ulaşmaz.
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !loupe) return;
    e.stopImmediatePropagation(); e.preventDefault();
    cancelLoupe(lastEd); own = false;
  }, true);

  const wrap = host.editor?.canvas?.parentElement;
  if (!wrap || wrap.querySelector('.vc-touchnav')) return;
  const nav = document.createElement('div');
  nav.className = 'vc-touchnav';
  nav.setAttribute('role', 'toolbar');
  nav.setAttribute('aria-label', t('Dokunmatik gezinme'));
  // Gezinme düğmeleri etkin aracı iptal etmez (renderer doğrudan); geri al / yinele komut yolundan gider.
  const run = (cmd) => () => { const ed = host.editor; if (ed) runButton(ed, cmd); };
  const btn = (glyph, label, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = glyph;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', fn);
    nav.append(b);
    return b;
  };
  btn('+', t('Yakınlaştır'), () => zoomCenter(2));
  btn('−', t('Uzaklaştır'), () => zoomCenter(0.5));
  btn('⤢', t('Sığdır'), () => host.renderer?.zoomExtents());
  btn('↶', t('Geri al'), run('U')).classList.add('vc-edit');
  btn('↷', t('Yinele'), run('REDO')).classList.add('vc-edit');
  const lb = btn('⌕', t('Büyüteç: araçta her dokunuşta'), toggleLoupe);
  wrap.append(nav);
  refreshButtons = () => {
    nav.classList.toggle('on', sv('VCTOUCHBTN', 1) === 1);
    lb.setAttribute('aria-pressed', String(sv('VCLOUPE', 0) === 1));
  };
  refreshButtons();
});

