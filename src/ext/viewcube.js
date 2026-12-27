// Görünüm küpü (ViewCube) eklentisi: 3B görüntüleyicinin sağ üst köşesinde tıklanabilir küp (6 yüz, 12 kenar,
// 8 köşe; Türkçe etiketler ÜST/ALT/ÖN/ARKA/SAĞ/SOL), yüz-dik görünümde komşu yüz okları, pusula (K/D/G/B),
// ana görünüm düğmesi, sürükleyerek serbest döndürme, sağ tık menüsü. Kamera geçişleri yumuşak (OrbitControls ile
// uyumlu: hedef ve uzaklık korunur, Z yukarı). Komut: NAVVCUBE (AutoCAD) / GORUNUMKUPU.
// Saf hesaplar: src/viewcube.js. 2B görünüme dokunmaz; yalnız ext-api registerView3DAddon üzerinden çalışır.
import { registerCommand, registerTool, registerMenuItem, registerView3DAddon, getHost } from '../ext-api.js';
import {
  viewDir, targetInfo, basisFromMatrix, cubeLayout, hitTest, interpDir, easeInOut, animDuration, dragOrbit, compassDir,
  nearestTarget, homePose, viewCubeTheme, faceFill, isDarkRgb, COMPASS,
} from '../viewcube.js';
import { t, tc } from '../i18n.js';

// ---------------------------------------------------------------- tercihler (kullanıcı başına, tarayıcıda)
const PREF_KEY = 'voltcad.viewcube';
const SIZES = { S: { px: 96, name: t('Küçük') }, M: { px: 120, name: t('Orta') }, L: { px: 150, name: t('Büyük') } };
const prefs = (() => {
  const def = { on: true, compass: true, size: 'M' };
  try { const p = JSON.parse(localStorage.getItem(PREF_KEY) || 'null'); if (p && typeof p === 'object') return { ...def, ...p, size: SIZES[p.size] ? p.size : 'M' }; } catch { /* yok say */ }
  return def;
})();
const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* yok say */ } };
const instances = new Set();
const applyPrefs = () => { for (const i of instances) i.applyPrefs(); };
/** Oturum boyunca çizim adına göre kullanıcı ana görünümü ("Geçerli görünümü ana görünüm yap") */
const homes = new Map();

const FROM = { K: t('Kuzeyden'), D: t('Doğudan'), G: t('Güneyden'), B: t('Batıdan') };
const DEFAULT_TIP = t('Görünüm küpü — yüz, kenar veya köşeye tıklayın; sürükleyerek döndürün; sağ tık: seçenekler');
const ICON_HOME = '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 7.5 8 2.5l6 5M3.8 6.3V13.5h3v-4h2.4v4h3V6.3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/></svg>';
const ICON_MENU = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const CSS = `
.vc-root{position:absolute;top:8px;right:8px;z-index:3;user-select:none;-webkit-user-select:none;touch-action:none}
.vc-root.vc-hidden{display:none}
.vc-root canvas{display:block;cursor:pointer;touch-action:none}
.vc-root canvas.vc-drag{cursor:grabbing}
.vc-root .vc-btn{position:absolute;width:22px;height:22px;padding:0;margin:0;display:flex;align-items:center;justify-content:center;border-radius:6px;border:1px solid transparent;background:transparent;color:var(--vc-fg);opacity:.7;cursor:pointer}
.vc-root .vc-btn:hover,.vc-root .vc-btn:focus-visible{opacity:1;background:var(--vc-mhov);border-color:var(--vc-line);outline:none}
.vc-root .vc-home{left:0;top:0}
.vc-root .vc-more{right:0;bottom:0}
.vc-menu{position:absolute;right:0;top:calc(100% + 4px);min-width:236px;padding:4px;border-radius:8px;border:1px solid var(--vc-line);background:var(--vc-mbg);color:var(--vc-mfg);box-shadow:0 6px 20px rgba(0,0,0,.28);font:12.5px var(--font-ui);z-index:4}
.vc-menu button{white-space:nowrap;display:flex;align-items:center;gap:6px;width:100%;margin:0;padding:5px 8px;border:0;border-radius:5px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.vc-menu button:hover:not(:disabled),.vc-menu button:focus-visible{background:var(--vc-mhov);outline:none}
.vc-menu button:disabled{opacity:.45;cursor:default}
.vc-menu .vc-chk{display:inline-block;width:14px;text-align:center}
.vc-menu hr{border:0;border-top:1px solid var(--vc-line);margin:4px 2px}
.vc-menu .vc-sub{padding:4px 8px 2px;opacity:.65;font-size:11.5px}
.view3d-wrap.vc-on>.view3d-bar:not(.view3d-bar2){max-width:calc(100% - var(--vc-w,120px) - 28px)}
`;
function injectStyle(D) {
  if (D.getElementById('vc-style')) return;
  const s = D.createElement('style'); s.id = 'vc-style'; s.textContent = CSS; D.head.append(s);
}

// ---------------------------------------------------------------- görüntüleyici eklentisi
registerView3DAddon((v) => {
  const D = v.container.ownerDocument, W = D.defaultView || window;
  injectStyle(D);
  const el = (tag, attrs = {}, ...kids) => {
    const e = D.createElement(tag);
    for (const [k, val] of Object.entries(attrs)) {
      if (k.startsWith('on')) e.addEventListener(k.slice(2), val);
      else if (k === 'html') e.innerHTML = val;
      else if (val !== false && val != null) e.setAttribute(k, val === true ? '' : val);
    }
    for (const c of kids) if (c != null) e.append(c);
    return e;
  };
  const canvas = el('canvas', { role: 'img', 'aria-label': t('Görünüm küpü'), title: DEFAULT_TIP });
  const ctx = canvas.getContext('2d');
  // fare tıklaması odağı almaz: sonraki Enter (AutoCAD "son komutu yinele") düğmeyi yeniden tetiklemesin
  const noFocus = (e) => e.preventDefault();
  const homeBtn = el('button', { class: 'vc-btn vc-home', type: 'button', title: t('Ana görünüm'), 'aria-label': t('Ana görünüm'), html: ICON_HOME, onmousedown: noFocus, onclick: () => home() });
  const moreBtn = el('button', { class: 'vc-btn vc-more', type: 'button', title: t('Görünüm küpü seçenekleri'), 'aria-label': t('Görünüm küpü seçenekleri'), html: ICON_MENU, onmousedown: noFocus, onclick: (e) => { e.stopPropagation(); toggleMenu(); } });
  const root = el('div', { class: 'vc-root' }, canvas, homeBtn, moreBtn);
  // küp düğmelerindeki Enter/Boşluk yalnız düğmeyi tetikler: genel klavye işleyicisine (main.js: editor.enter(),
  // boşlukla kaydırma) ulaşmaz, gizli 2B çizimde son komut yinelenmez
  root.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target !== root && e.target?.tagName === 'BUTTON' && root.contains(e.target)) e.stopPropagation();
  });
  v.container.append(root);

  const st = { hover: null, down: null, drag: false, anim: null, lay: null, dark: null, menu: null, menuFocus: null, px: 0, dpr: 0 };
  const reduceMotion = () => { try { return !!W.matchMedia?.('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
  const isDark = () => { const b = v.scene?.background; return b && b.isColor ? isDarkRgb(b.r, b.g, b.b) : v.r2?.darkBg !== false; };

  // ---- kamera durumu
  const tgt = () => v.controls.target;
  const curDist = () => v.camera.position.distanceTo(tgt());
  const curDir = () => {
    const p = v.camera.position, tt = tgt(), d = [p.x - tt.x, p.y - tt.y, p.z - tt.z], l = Math.hypot(...d);
    return l > 0 ? d.map((c) => c / l) : [0, 0, 1];
  };
  const visH = () => (v.isOrtho ? v.orthoH / Math.max(1e-12, v.ortho.zoom) : curDist() * 2 * Math.tan((v.persp.fov * Math.PI) / 360));
  /** Kamerayı yerleştir: dir (birim), isteğe bağlı target [x,y,z], dist, zoom (yalnız dik izdüşüm) */
  function setPose({ dir, target, dist, zoom }) {
    const tt = tgt();
    const d = dist ?? curDist();
    if (target) tt.set(target[0], target[1], target[2]);
    v.camera.position.set(tt.x + dir[0] * d, tt.y + dir[1] * d, tt.z + dir[2] * d);
    if (zoom != null && v.isOrtho) { v.ortho.zoom = zoom; v.ortho.updateProjectionMatrix(); }
    if (!v.controls.update()) v.render(); // değişiklik varsa 'change' → render
  }
  function cancelAnim() { if (st.anim) { W.cancelAnimationFrame(st.anim.raf); st.anim = null; } }
  /** Yumuşak geçiş: yön azimut/yükseklik uzayında, hedef doğrusal, uzaklık ve dik zoom geometrik */
  function animate(toDir, { target, dist, zoom, done } = {}) {
    cancelAnim();
    closeMenu();
    const from = curDir(), t0 = [tgt().x, tgt().y, tgt().z], d0 = curDist(), z0 = v.isOrtho ? v.ortho.zoom : null;
    const t1 = target || t0, d1 = dist ?? d0, z1 = zoom ?? z0;
    const moves = Math.hypot(t1[0] - t0[0], t1[1] - t0[1], t1[2] - t0[2]) > 1e-9 * (d0 + 1) || Math.abs(d1 - d0) > 1e-9 * d0 || (z0 != null && Math.abs(z1 - z0) > 1e-9 * z0);
    const dur = animDuration(from, toDir, moves ? 120 : 0);
    const finalPose = { dir: toDir, target: t1, dist: d1, zoom: z1 };
    if (!dur || reduceMotion()) { setPose(finalPose); done?.(); return; }
    const geo = (a, b, k) => (a > 0 && b > 0 ? a * Math.pow(b / a, k) : a + (b - a) * k);
    const pos = () => [v.camera.position.x, v.camera.position.y, v.camera.position.z];
    const a = { raf: 0, start: null, cam: v.camera, last: pos() };
    const step = (now) => {
      if (st.anim !== a) return;
      // kullanıcı ya da başka bir komut kamerayı değiştirdiyse (araç çubuğu görünümleri, izdüşüm) geçiş bırakılır
      const p = v.camera.position;
      if (v.camera !== a.cam || Math.hypot(p.x - a.last[0], p.y - a.last[1], p.z - a.last[2]) > 1e-9 * (d0 + d1 + 1)) { st.anim = null; return; }
      if (a.start == null) a.start = now;
      const k = easeInOut(Math.min(1, (now - a.start) / dur));
      if (k >= 1) { st.anim = null; setPose(finalPose); done?.(); return; }
      setPose({ dir: interpDir(from, toDir, k), target: t0.map((c, i) => c + (t1[i] - c) * k), dist: geo(d0, d1, k), zoom: z0 == null ? null : geo(z0, z1, k) });
      a.last = pos();
      a.raf = W.requestAnimationFrame(step);
    };
    st.anim = a;
    a.raf = W.requestAnimationFrame(step);
  }
  const goTarget = (key) => animate(viewDir(key));
  function home() {
    const h = homes.get(v.doc?.name);
    if (h) {
      // kullanıcı ana görünümü: görünen yükseklik (vis) izdüşüm türünden bağımsız korunur
      const k = 2 * Math.tan((v.persp.fov * Math.PI) / 360);
      if (v.isOrtho) animate(h.dir, { target: h.target, zoom: v.orthoH / h.vis });
      else animate(h.dir, { target: h.target, dist: h.vis / k });
      return;
    }
    const fb = v.fitBox || v.box;
    const box = fb && !fb.isEmpty() ? { min: [fb.min.x, fb.min.y, fb.min.z], max: [fb.max.x, fb.max.y, fb.max.z] } : null;
    const p = homePose(box, v.persp.fov);
    // dik izdüşümde: görünen yükseklik orthoH/zoom → p.orthoH; sonda view('iso') aynı durumu kesinleştirir (yakın/uzak düzlemler dahil)
    animate(p.dir, { target: p.target, dist: p.dist, zoom: v.isOrtho ? v.orthoH / p.orthoH : null, done: () => v.view('iso') });
  }
  function setHome() {
    if (!v.doc) return;
    const tt = tgt();
    homes.set(v.doc.name, { dir: curDir(), target: [tt.x, tt.y, tt.z], vis: visH() });
    flash(t('Ana görünüm: geçerli görünüm'));
  }
  function resetHome() { homes.delete(v.doc?.name); flash(t('Ana görünüm: GB izometrik (varsayılan)')); }
  const flash = (msg) => { try { getHost()?.toast?.(msg); } catch { /* yok say */ } };

  // ---- çizim
  function draw() {
    if (!prefs.on) return;
    const S = SIZES[prefs.size].px, dpr = W.devicePixelRatio || 1;
    if (st.px !== S || st.dpr !== dpr) {
      st.px = S; st.dpr = dpr;
      canvas.width = Math.round(S * dpr); canvas.height = Math.round(S * dpr);
      canvas.style.width = S + 'px'; canvas.style.height = S + 'px';
      v.container.style.setProperty('--vc-w', S + 'px');
    }
    const dark = isDark();
    const th = viewCubeTheme(dark);
    if (st.dark !== dark) {
      st.dark = dark;
      for (const [k, val] of Object.entries({ '--vc-fg': th.text, '--vc-line': th.menuLine, '--vc-mbg': th.menuBg, '--vc-mfg': th.menuFg, '--vc-mhov': th.menuHover })) root.style.setProperty(k, val);
    }
    v.camera.updateMatrixWorld();
    const lay = cubeLayout(basisFromMatrix(v.camera.matrixWorld.elements), S, { compass: prefs.compass });
    st.lay = lay;
    const active = nearestTarget(curDir(), 0.004);
    const hk = st.hover?.type === 'target' ? st.hover.key : null, hl = st.hover?.type === 'compass' ? st.hover.letter : null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, S, S);
    ctx.lineJoin = 'round';
    // pusula: küpün arkasında kalan halka parçaları ve harfler küpten önce, öndekiler sonra çizilir
    const compass = (front) => {
      if (!lay.ring) return;
      ctx.beginPath();
      for (let i = 1; i < lay.ring.length; i++) {
        if ((lay.ringDepth[i - 1] + lay.ringDepth[i] > 0) !== front) continue;
        ctx.moveTo(...lay.ring[i - 1]); ctx.lineTo(...lay.ring[i]);
      }
      ctx.strokeStyle = th.ring; ctx.lineWidth = Math.max(2, lay.h * 0.12); ctx.lineCap = 'butt'; ctx.stroke();
      ctx.font = `600 ${Math.max(9, Math.round(lay.h * 0.36))}px system-ui,"Segoe UI",sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const l of lay.letters) if ((l.depth > 0) === front) { ctx.fillStyle = l.letter === hl ? th.ringTextHover : th.ringText; ctx.fillText(l.letter, l.x, l.y); }
    };
    compass(false);
    for (const F of lay.faces) {
      const path = (poly) => { ctx.beginPath(); poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); };
      path(F.outline); ctx.fillStyle = faceFill(th, F.facing); ctx.fill();
      if (hk) for (const c of F.cells) if (c.key === hk) { path(c.poly); ctx.fillStyle = th.hover; ctx.fill(); }
      path(F.outline); ctx.strokeStyle = th.line; ctx.lineWidth = 1; ctx.stroke();
      // etiket: yüz düzlemine afin (dik izdüşümde kesin); 1 birim = 1 px yüz-dik bakışta
      const det = F.ux * F.vy - F.uy * F.vx;
      if (det > 0.04) {
        const label = F.face.label;
        let fs = lay.h * 0.5;
        ctx.save();
        ctx.setTransform(dpr * F.ux, dpr * F.uy, dpr * F.vx, dpr * F.vy, dpr * F.center[0], dpr * F.center[1]);
        ctx.font = `700 ${fs}px system-ui,"Segoe UI",sans-serif`;
        const w = ctx.measureText(label).width;
        if (w > lay.h * 1.6) { fs *= (lay.h * 1.6) / w; ctx.font = `700 ${fs}px system-ui,"Segoe UI",sans-serif`; }
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = active && active === hkFace(F) ? th.textActive : th.text;
        ctx.fillText(label, 0, fs * 0.04);
        ctx.restore();
      }
    }
    compass(true);
    for (const a of lay.arrows) {
      ctx.beginPath(); a.poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath();
      ctx.fillStyle = a.key === hk ? th.arrowHover : th.arrow; ctx.fill();
    }
  }
  const hkFace = (F) => F.face.n.join(',');

  // ---- fare / dokunmatik
  const local = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const tipOf = (hit) => {
    if (!hit) return DEFAULT_TIP;
    if (hit.type === 'compass') { const c = COMPASS.find((q) => q.letter === hit.letter); return t('{v} bak ({letter}) — yükseklik açısı korunur', { v: FROM[c.letter], letter: c.letter }); }
    return targetInfo(hit.key).title;
  };
  const sameHit = (a, b) => (a?.type === b?.type && a?.key === b?.key && a?.letter === b?.letter);
  function onDown(e) {
    if (e.button !== 0) return;
    closeMenu();
    st.down = { x: e.clientX, y: e.clientY, dir: curDir(), id: e.pointerId };
    st.drag = false;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* yok say */ }
    e.preventDefault();
  }
  function onMove(e) {
    if (st.down) {
      const dx = e.clientX - st.down.x, dy = e.clientY - st.down.y;
      if (!st.drag && Math.hypot(dx, dy) > 4) { st.drag = true; cancelAnim(); canvas.classList.add('vc-drag'); st.hover = null; }
      if (st.drag) setPose({ dir: dragOrbit(st.down.dir, dx, dy) });
      return;
    }
    if (!st.lay) return;
    const hit = hitTest(st.lay, ...local(e));
    if (!sameHit(hit, st.hover)) { st.hover = hit; canvas.title = tipOf(hit); draw(); }
  }
  function onUp(e) {
    if (!st.down || e.pointerId !== st.down.id) return;
    const wasDrag = st.drag;
    st.down = null; st.drag = false; canvas.classList.remove('vc-drag');
    try { canvas.releasePointerCapture(e.pointerId); } catch { /* yok say */ }
    if (wasDrag || !st.lay) return;
    const hit = hitTest(st.lay, ...local(e));
    if (!hit) return;
    if (hit.type === 'compass') animate(compassDir(hit.az, curDir()));
    else goTarget(hit.key);
  }
  function onCancel() { st.down = null; st.drag = false; canvas.classList.remove('vc-drag'); }
  function onLeave() { if (!st.down && st.hover) { st.hover = null; canvas.title = DEFAULT_TIP; draw(); } }
  function onContext(e) { e.preventDefault(); toggleMenu(true); }
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('contextmenu', onContext);
  root.addEventListener('contextmenu', (e) => e.preventDefault());
  v.controls.addEventListener('start', cancelAnim); // ana görünümde sürükleme/teker geçişi keser

  // ---- seçenekler menüsü
  function closeMenu() {
    if (!st.menu) return;
    const hadFocus = root.contains(D.activeElement), back = st.menuFocus;
    st.menu.remove(); st.menu = null; st.menuFocus = null;
    D.removeEventListener('pointerdown', outside, true); D.removeEventListener('keydown', onKey, true);
    // odak menüdeyse menü açılmadan önceki öğeye (ör. komut satırı) döner; yoksa küp düğmesinde kalmaz
    if (hadFocus) { if (back && back !== D.body && back.isConnected !== false && !root.contains(back)) back.focus?.({ preventScroll: true }); else D.activeElement?.blur?.(); }
  }
  const outside = (e) => { if (st.menu && !root.contains(e.target)) closeMenu(); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); } };
  function toggleMenu(forceOpen) {
    if (st.menu && !forceOpen) { closeMenu(); return; }
    closeMenu();
    const item = (label, fn, { checked = null, disabled = false } = {}) => el('button', { type: 'button', role: 'menuitem', disabled, onclick: () => { closeMenu(); fn(); } },
      el('span', { class: 'vc-chk' }, checked ? '✓' : ''), label);
    const hasHome = homes.has(v.doc?.name);
    const m = el('div', { class: 'vc-menu', role: 'menu' },
      item(t('Ana görünüme git'), home),
      item(t('Geçerli görünümü ana görünüm yap'), setHome),
      item(t('Ana görünümü sıfırla (GB izometrik)'), resetHome, { disabled: !hasHome }),
      el('hr'),
      item(t('Perspektif izdüşüm'), () => v.setProjection(false), { checked: !v.isOrtho }),
      item(t('Dik (paralel) izdüşüm'), () => v.setProjection(true), { checked: v.isOrtho }),
      el('hr'),
      item(t('Pusulayı göster'), () => { prefs.compass = !prefs.compass; savePrefs(); applyPrefs(); }, { checked: prefs.compass }),
      el('div', { class: 'vc-sub' }, t('Boyut')),
      ...Object.entries(SIZES).map(([k, s]) => item(s.name, () => { prefs.size = k; savePrefs(); applyPrefs(); }, { checked: prefs.size === k })),
      el('hr'),
      item(t('Görünüm küpünü gizle (NAVVCUBE ile açılır)'), () => { prefs.on = false; savePrefs(); applyPrefs(); }));
    st.menuFocus = root.contains(D.activeElement) ? st.menuFocus : D.activeElement;
    root.append(m);
    st.menu = m;
    D.addEventListener('pointerdown', outside, true); D.addEventListener('keydown', onKey, true);
    m.querySelector('button')?.focus({ preventScroll: true });
  }

  const inst = {
    viewer: v,
    home, setHome, resetHome, goTarget,
    applyPrefs() {
      root.classList.toggle('vc-hidden', !prefs.on);
      v.container.classList.toggle('vc-on', !!prefs.on);
      if (!prefs.on) { cancelAnim(); closeMenu(); }
      st.lay = null; st.hover = null;
      draw();
    },
    onBuild() { cancelAnim(); st.hover = null; draw(); },
    sync() { cancelAnim(); draw(); },
    afterRender() { draw(); },
    dispose() {
      cancelAnim(); closeMenu(); instances.delete(inst);
      v.controls.removeEventListener('start', cancelAnim);
      v.container.classList.remove('vc-on');
      root.remove();
    },
  };
  instances.add(inst);
  inst.applyPrefs();
  return inst;
});

/** Etkin (son oluşturulan) görüntüleyicinin görünüm küpü */
const activeCube = () => [...instances].pop() || null;

// ---------------------------------------------------------------- komut: NAVVCUBE
registerCommand(['NAVVCUBE', 'VIEWCUBE', 'GORUNUMKUPU', 'GÖRÜNÜMKÜPÜ', 'GKUP'], 'navvcube');
registerMenuItem({ label: t('3B: Görünüm küpü (NAVVCUBE)'), kbd: 'NAVVCUBE', run: () => getHost()?.editor.run('NAVVCUBE') });

registerTool('navvcube', (ed) => {
  const text = () => t('NAVVCUBE — Görünüm küpü {v}:  A=Aç (ON) / K=Kapat (OFF) / P=Pusula: {v1}', { v: prefs.on ? t('AÇIK') : t('KAPALI'), v1: prefs.compass ? t('Açık') : tc('ayar', 'Kapalı') })
    + t(' / B=Boyut: {v} / H=Ana görünüm / G=Geçerli görünümü ana görünüm yap', { v: SIZES[prefs.size].name });
  const set = (fn, msg) => { fn(); savePrefs(); applyPrefs(); ed.finishTool(msg()); };
  const withViewer = async (fn) => {
    ed.finishTool();
    // 3B zaten açıksa yeniden kurulmaz: toggle3D → build() kamerayı GB izometriğe sıfırlar (G geçerli görünümü kaybederdi)
    if (!ed.app.in3D) await ed.app.toggle3D?.(true);
    const c = activeCube();
    if (c) fn(c); else ed.app.message(t('3B görünüm açılamadı'), true);
  };
  return {
    prompt: text(),
    onValue(s) {
      const u = s.trim().toLocaleUpperCase('tr-TR');
      if (['A', 'AÇ', 'AC', 'ON', 'AÇIK'].includes(u)) { set(() => { prefs.on = true; }, () => t('Görünüm küpü açık (3B görünümün sağ üst köşesi)')); return true; }
      if (['K', 'KAPAT', 'OFF', 'KAPALI'].includes(u)) { set(() => { prefs.on = false; }, () => t('Görünüm küpü kapalı — NAVVCUBE → A ile yeniden açılır')); return true; }
      if (u === 'P' || u === 'PUSULA') { set(() => { prefs.compass = !prefs.compass; }, () => t('Görünüm küpü pusulası {v}', { v: prefs.compass ? t('açık') : t('kapalı') })); return true; }
      const sz = { KÜÇÜK: 'S', KUCUK: 'S', ORTA: 'M', BÜYÜK: 'L', BUYUK: 'L', B1: 'S', B2: 'M', B3: 'L' }[u.replace(/\s+/g, '')];
      if (u === 'B' || sz) { set(() => { prefs.size = sz || { S: 'M', M: 'L', L: 'S' }[prefs.size]; }, () => t('Görünüm küpü boyutu: {v} ({v1} px)', { v: SIZES[prefs.size].name, v1: SIZES[prefs.size].px })); return true; }
      if (u === 'H' || u === 'HOME') { withViewer((c) => c.home()); return true; }
      if (u === 'G') { withViewer((c) => c.setHome()); return true; }
      return false;
    },
  };
});
