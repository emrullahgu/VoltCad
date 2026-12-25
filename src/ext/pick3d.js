// 3B görünümde seçim ve nokta verme (docs/features/model3d.md). Komut yokken ya da "Nesneleri seçin" isteminde tıklama nesneyi
// seçer (Shift: çıkarır); komut nokta istiyorsa tıklama imlece en yakın 3B köşeyi (12 px) x, y, z olarak verir.
import { THREE } from '../three-late.js';
import { registerView3DAddon, getHost } from '../ext-api.js';
import { pickVertex } from '../model3d.js';
import { keepsPoint } from '../section3d.js';
import { pickObject, highlightLines, rayFaces } from '../pick3d.js';
import { isSelecting, pickId } from '../selection.js';
import { t } from '../i18n.js';
import { attachGrips } from '../grip3d.js';

export const VERTEX_PX = 12;
const HILITE = 0x2f9bff;

/** Tıklamanın anlamı: 'point' (komut nokta bekliyor), 'face' (yüz bekliyor), 'select' ya da null */
export function clickMode(ed) {
  if (!ed) return null;
  if (ed.tool?.onFace) return 'face'; // PRESSPULL: yüz seçimi
  if (isSelecting(ed) || !ed.tool) return ed.selWin ? null : 'select';
  return ed.tool.onPoint && !ed.tool.realtime && ed.tool.name !== 'pan' ? 'point' : null;
}
/** Köşeyi etkin komuta verir (komut satırına x,y,z yazılmış gibi) */
export function givePoint(ed, p, ev = {}) {
  ed.tool.onPoint([p.x, p.y, p.z], ev);
  ed.pointDone?.(); ed.refreshCursor?.(); ed.r.request?.();
}

registerView3DAddon((v) => {
  const ed = () => getHost()?.editor;
  const D = v.container.ownerDocument, marker = D.createElement('div');
  marker.style.cssText = 'position:absolute;width:12px;height:12px;margin:-7px 0 0 -7px;border:2px solid #35d07f;pointer-events:none;display:none;z-index:3';
  v.container.append(marker);
  const hi = new THREE.Group(); hi.renderOrder = 998; v.scene.add(hi);
  const grips = attachGrips(v, ed, hi);
  let down = null, raf = 0, sig = null;

  const view = (ev) => {
    const r = v.canvas.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top, cam = v.camera;
    cam.updateMatrixWorld();
    const PV = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const x = (mx / r.width) * 2 - 1, y = 1 - (my / r.height) * 2;
    const a = new THREE.Vector3(x, y, -1).unproject(cam), b = new THREE.Vector3(x, y, 0.5).unproject(cam);
    const size = v.box && !v.box.isEmpty() ? v.box.getSize(new THREE.Vector3()).length() : 1;
    return { m: PV.elements, W: r.width, H: r.height, mx, my, o: a.toArray(), d: b.sub(a).normalize().toArray(), keep: v.clip.on ? (p) => keepsPoint(v.sectionPlane, p, size * 1e-6) : null };
  };
  const vertexAt = (ev) => {
    const q = view(ev);
    const p = pickVertex(v.verts, q.m, q.W, q.H, q.mx, q.my, VERTEX_PX);
    return p && (!q.keep || q.keep([p.x, p.y, p.z])) ? p : null;
  };
  const hide = () => { marker.style.display = 'none'; };
  const onMove = (ev) => {
    if (raf || ev.buttons || v.tools?.busy || clickMode(ed()) !== 'point') { if (!raf) hide(); return; }
    raf = requestAnimationFrame(() => {
      raf = 0;
      const p = vertexAt(ev);
      if (!p) { hide(); return; }
      marker.style.left = p.sx + 'px'; marker.style.top = p.sy + 'px'; marker.style.display = 'block';
    });
  };
  const onDown = (ev) => { down = ev.button === 0 ? [ev.clientX, ev.clientY] : null; };
  const onUp = (ev) => {
    const s = down; down = null;
    if (!s || ev.button !== 0 || v.tools?.busy || Math.hypot(ev.clientX - s[0], ev.clientY - s[1]) >= 5) return; // sürükleme: yörünge
    const E = ed(), mode = clickMode(E);
    if (!mode || E.doc !== v.doc) return;
    if (mode === 'point') {
      const p = vertexAt(ev);
      if (p) { hide(); givePoint(E, p, ev); } else E.app.message?.(t('Köşe bulunamadı ({px} px içinde)', { px: VERTEX_PX }), true);
      return;
    }
    if (mode === 'face') {
      const q = view(ev), f = v.data ? rayFaces(v.data.faces, q.o, q.d, q.keep) : null;
      if (f && f.id != null) E.tool.onFace(f); else E.app.message?.(t('Bu noktada katı yüzü yok'), true);
      return;
    }
    const hit = v.data ? pickObject(v.data, { ...view(ev), wire: v.style === 'wire' }) : null;
    if (hit) pickId(E, hit.id, { shift: !!ev.shiftKey });
  };
  v.canvas.addEventListener('pointermove', onMove);
  v.canvas.addEventListener('pointerdown', onDown);
  v.canvas.addEventListener('pointerup', onUp);

  /** Seçili nesneleri mavi çizgiyle gösterir; seçim değişmediyse dokunmaz */
  function sync(force = false) {
    const E = ed(), ids = E && E.doc === v.doc ? E.sel : new Set(), s = [...ids].join();
    if (!force && s === sig) return false;
    sig = s;
    for (const o of hi.children) { o.geometry.dispose(); o.material.dispose(); }
    hi.clear();
    if (!v.data || !ids.size) { grips.sync([], false); return true; }
    const { pts, ids: drawn } = highlightLines(v.data, ids);
    grips.sync(pts, drawn.size === ids.size && pts.length < 6e5);
    if (!pts.length) return true;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', v._rel(pts));
    const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: HILITE, depthTest: false })); l.renderOrder = 998;
    l.position.set(...v.origin); hi.add(l);
    return true;
  }
  const app = getHost()?.app;
  if (app) app.on3DSelection = () => { if (app.in3D && sync()) v.render(); };
  return {
    onBuild: () => sync(true),
    afterRender: grips.draw,
    dispose() { grips.dispose(); v.canvas.removeEventListener('pointermove', onMove); v.canvas.removeEventListener('pointerdown', onDown); v.canvas.removeEventListener('pointerup', onUp); marker.remove(); if (app) app.on3DSelection = null; },
  };
});
