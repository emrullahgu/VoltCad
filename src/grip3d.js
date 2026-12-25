// 3B görünümde eksen boyunca taşıma. Ekran uzaklığı perspektifte doğrusal değildir.
import { THREE } from './three-late.js';
import { getSysvar, registerCommitHook } from './ext-api.js';
import { translate3 } from './kernel3d/solids.js';
import { transform3Command } from './xform3d.js';
import { t } from './i18n.js';

/** Dünya ekseninin ekrandaki yönü, piksel / çizim birimi ve perspektif katsayısı. */
export function projectGrips(camera, center, width, height) {
  camera.updateMatrixWorld();
  const m = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
  const [x, y, z] = center;
  const w = m[3] * x + m[7] * y + m[11] * z + m[15];
  if (!(w > 0)) return null;
  const p = new THREE.Vector3(x, y, z).project(camera);
  if (Math.abs(p.z) > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1) return null;
  const minRate = height * Math.hypot(m[1], m[5], m[9]) / (2 * w) * 0.08;
  const axes = [0, 1, 2].map((i) => {
    const j = 4 * i, k = m[j + 3] / w;
    const dx = width * (m[j] / w - p.x * k) / 2;
    const dy = -height * (m[j + 1] / w - p.y * k) / 2;
    const rate = Math.hypot(dx, dy);
    // Bakış doğrultusundaki eksen ekranda güvenilir bir uzaklık vermez.
    if (!(rate > minRate)) return null;
    return { x: dx / rate, y: dy / rate, rate, k };
  });
  return { x: width * (1 + p.x) / 2, y: height * (1 - p.y) / 2, axes };
}

export function gripDistance(axis, dx, dy) {
  const pixels = dx * axis.x + dy * axis.y;
  const rate = axis.rate - pixels * axis.k;
  return rate > axis.rate * 0.01 ? pixels / rate : null;
}

const movable = new Set(['VSOLID', 'LINE', '3DFACE', 'POLYLINE3D', 'SPLINE', 'INSERT']);

/** Yalnız bütünüyle taşınabilir seçimler. Sürükleme boyunca nesne kimliği de denetlenir. */
export function gripSelection(ed, doc) {
  if (!ed || ed.doc !== doc || ed.tool || !ed.sel.size || getSysvar('VCREVIEW', 0) || !getSysvar('GRIPS', 2)) return null;
  const limit = getSysvar('GRIPOBJLIMIT', 100);
  if (limit && ed.sel.size > limit) return null;
  const selection = new Map();
  for (const id of ed.sel) {
    const it = doc.items.get(id);
    if (!it || !movable.has(it.e.type) || doc.isLocked(it) || !doc.isVisible(it)) return null;
    selection.set(id, it.e);
  }
  return selection;
}

export function moveGrip(ed, doc, selection, delta) {
  if (!delta.every(Number.isFinite) || !delta.some(Boolean)) return null;
  const current = gripSelection(ed, doc);
  if (!current || current.size !== selection.size) return null;
  for (const [id, e] of selection) if (current.get(id) !== e) return null;
  return transform3Command(doc, t('3B tutamaçla taşı'), [...selection.keys()], translate3(...delta));
}

/** Tutamaçlar tuvalin üstünde. İşaretçi yakalama, yörünge denetiminden bağımsızdır. */
export function attachGrips(v, ed, highlight) {
  const D = v.container.ownerDocument;
  const root = D.createElement('div');
  root.style.cssText = 'position:absolute;pointer-events:none;z-index:3;display:none';
  v.container.append(root);
  const label = D.createElement('span');
  label.style.cssText = 'position:absolute;top:14px;left:14px;background:#20262e;color:white;padding:3px 6px;white-space:nowrap';
  root.append(label);
  let center = null, projection = null, drag = null;
  const unsubscribe = registerCommitHook(({ doc }) => {
    if (doc !== v.doc) return;
    center = null;
    root.style.display = 'none';
    cancel();
  });

  function cancel() {
    if (!drag) return;
    const { button, pointer } = drag;
    drag = null;
    if (button.hasPointerCapture(pointer)) button.releasePointerCapture(pointer);
    highlight.position.set(0, 0, 0);
    v.render();
  }
  function key(ev) {
    if (!drag || ev.key !== 'Escape') return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    cancel();
  }
  D.addEventListener('keydown', key, true);
  D.defaultView.addEventListener('blur', cancel);

  function update(ev) {
    if (!drag || ev.pointerId !== drag.pointer) return;
    const distance = gripDistance(drag.axis, ev.clientX - drag.x, ev.clientY - drag.y);
    const delta = [0, 0, 0];
    if (distance != null && Number.isFinite(distance)) delta[drag.index] = distance;
    drag.delta = delta;
    highlight.position.set(...delta);
    label.textContent = distance == null ? '—' : String(+distance.toPrecision(7));
    v.render();
  }
  const buttons = ['X', 'Y', 'Z'].map((axis, index) => {
    const button = D.createElement('button');
    const stem = D.createElement('span');
    stem.style.cssText = 'position:absolute;top:0;left:0;height:2px;transform-origin:left';
    button.type = 'button';
    button.textContent = axis;
    button.title = t('{axis} ekseninde taşı (Esc: iptal)', { axis });
    button.style.cssText = 'position:absolute;pointer-events:auto;touch-action:none;cursor:move;border:1px solid white;border-radius:3px;color:white;padding:0;font:bold 12px sans-serif;transform:translate(-50%,-50%);overflow:visible';
    button.style.background = ['#b63330', '#267c43', '#215bbb'][index];
    stem.style.background = button.style.background;
    root.append(button, stem);
    button.onpointerdown = (ev) => {
      if (ev.button !== 0 || drag || !center || !projection?.axes[index] || v.tools?.busy || !ed()?.app.in3D) return;
      const selection = gripSelection(ed(), v.doc);
      if (!selection) return;
      ev.preventDefault();
      button.setPointerCapture(ev.pointerId);
      drag = { button, selection, index, axis: projection.axes[index], pointer: ev.pointerId, x: ev.clientX, y: ev.clientY, delta: [0, 0, 0] };
      label.textContent = '0';
      v.render();
    };
    button.onpointermove = update;
    button.onpointerup = (ev) => {
      if (!drag || ev.pointerId !== drag.pointer) return;
      const { selection, delta } = drag;
      cancel();
      if (!ed()?.app.in3D || v.tools?.busy) return;
      const result = moveGrip(ed(), v.doc, selection, delta);
      if (!result?.ok) return;
      ed().app.message?.(t('3B tutamaçla taşı') + result.note);
      ed().r.request?.();
    };
    button.onpointercancel = button.onlostpointercapture = (ev) => {
      if (drag?.pointer === ev.pointerId) cancel();
    };
    return { button, stem };
  });

  function draw() {
    const E = ed();
    const active = center && !v.clip.on && !v.tools?.busy && gripSelection(E, v.doc);
    if (!active && drag) cancel();
    projection = active && projectGrips(v.camera, center, v.canvas.clientWidth, v.canvas.clientHeight);
    root.style.display = projection ? 'block' : 'none';
    if (!projection) return;
    const size = Math.max(18, Math.min(40, 2 * getSysvar('GRIPSIZE', 5)));
    root.style.left = projection.x + 'px';
    root.style.top = projection.y + 'px';
    label.style.display = drag ? 'block' : 'none';
    const offsets = [];
    for (const [i, { button, stem }] of buttons.entries()) {
      const a = projection.axes[i];
      stem.style.display = button.style.display = a && (!drag || drag.index === i) ? 'block' : 'none';
      if (!a) continue;
      // Aynı doğrultuya düşen eksenlerde düğmeleri birbirinden ayır.
      const r = 42 + offsets.filter((o) => o.x * a.x + o.y * a.y > 0.85).length * (size + 6);
      offsets.push(a);
      button.style.width = button.style.height = size + 'px';
      button.style.left = a.x * r + 'px';
      button.style.top = a.y * r + 'px';
      stem.style.width = r + 'px';
      stem.style.transform = `rotate(${Math.atan2(a.y, a.x)}rad)`;
    }
  }
  return {
    draw,
    sync(pts, complete) {
      cancel();
      center = null;
      if (complete && pts.length) {
        const box = new THREE.Box3().setFromArray(pts);
        center = box.getCenter(new THREE.Vector3()).toArray();
      }
      draw();
    },
    dispose() {
      unsubscribe();
      cancel();
      D.removeEventListener('keydown', key, true);
      D.defaultView.removeEventListener('blur', cancel);
      root.remove();
    },
  };
}
