// 3B görüntüleyici araç çubuğu: görsel stil, dik/perspektif, Z kesit düzlemi kaydırıcısı ve iki köşe arası 3B mesafe ölçümü.
// Viewer3D tarafından oluşturulur; viewer API'si: setStyle, setProjection, setClip, verts, camera, clip, box, scene, render.
import * as THREE from 'three';
import { VISUAL_STYLES, pickVertex, measure3 } from './model3d.js';

const UNIT = { 0: '', 1: 'inç', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm' };
const f = (v, d = 2) => (+(+v).toFixed(d)).toLocaleString('tr-TR', { maximumFractionDigits: d });
const SNAP_PX = 12;

export function attachViewerTools(v) {
  const D = v.container.ownerDocument;
  const el = (tag, attrs = {}, ...kids) => {
    const e = D.createElement(tag);
    for (const [k, val] of Object.entries(attrs)) {
      if (k.startsWith('on')) e.addEventListener(k.slice(2), val);
      else if (k === 'style') e.style.cssText = val;
      else if (val !== false && val != null) e.setAttribute(k, val === true ? '' : val);
    }
    for (const c of kids) if (c != null) e.append(c);
    return e;
  };
  const lbl = 'color:var(--muted,#8b94a5);font-size:12px;white-space:nowrap';

  // ---- denetimler
  const styleSel = el('select', { title: 'Görsel stil (VSCURRENT)', style: 'width:auto;flex:none;font-size:12px;padding:3px 6px', onchange: () => v.setStyle(styleSel.value) },
    ...Object.entries(VISUAL_STYLES).map(([k, t]) => el('option', { value: k }, t)));
  const projBtn = el('button', { class: 'btn small', title: 'Dik (paralel) / perspektif izdüşüm', onclick: () => v.setProjection(!v.isOrtho) });
  const clipChk = el('input', { type: 'checkbox', title: 'Z kesit düzlemini aç/kapat', style: 'width:auto;margin:0', onchange: () => v.setClip(clipChk.checked, +clipRng.value) });
  const clipRng = el('input', { type: 'range', min: '0', max: '1', step: 'any', value: '1', title: 'Kesit düzlemi yüksekliği (Z): üstü gizlenir', style: 'width:140px;flex:none', oninput: () => v.setClip(true, +clipRng.value) });
  const clipVal = el('span', { style: 'font:12px ui-monospace,Consolas,monospace;min-width:64px;display:inline-block' });
  const measBtn = el('button', { class: 'btn small', title: 'İki köşe arası 3B mesafe: köşelere tıklayın (12 px yakalama)', onclick: () => setMeasure(!st.on) });
  const out = el('span', { class: 'view3d-measure', style: 'font:12px ui-monospace,Consolas,monospace;color:#ffd27a;white-space:nowrap' });
  const bar = el('div', { class: 'view3d-bar view3d-bar2', style: 'top:auto;bottom:8px;align-items:center;max-width:calc(100% - 16px)' },
    el('span', { style: lbl }, 'Stil'), styleSel, projBtn,
    el('label', { style: lbl + ';display:flex;align-items:center;gap:4px', title: 'Z kesit düzlemi' }, clipChk, 'Z kesit'), clipRng, clipVal,
    measBtn, out);
  const marker = el('div', { style: 'position:absolute;width:12px;height:12px;margin:-7px 0 0 -7px;border:2px solid #ffb020;pointer-events:none;display:none;z-index:3' });
  v.container.append(bar, marker);

  // ---- ölçüm katmanı (her zaman üstte çizilir)
  const meas = new THREE.Group(); meas.renderOrder = 999; v.scene.add(meas);
  const st = { on: false, a: null, hover: null, down: null, raf: 0, inited: false };
  const unit = () => UNIT[v.doc?.units ?? 4] ?? '';
  // ondalık basamak: mm/cm çizimlerde 2; m/ft/inç (büyük birim) 4, birimsiz 3 — küçük ölçüler sıfıra yuvarlanmasın
  const dec = () => ({ 0: 3, 1: 4, 2: 4, 6: 4 }[v.doc?.units ?? 4] ?? 2);
  const clearMeas = () => { for (const o of meas.children) { o.geometry?.dispose(); o.material?.dispose(); } meas.clear(); };
  const drawMeas = (pts) => {
    clearMeas();
    const g = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(p.x, p.y, p.z)));
    const pm = new THREE.PointsMaterial({ color: 0xffb020, size: 9, sizeAttenuation: false, depthTest: false });
    const pp = new THREE.Points(g, pm); pp.renderOrder = 999; meas.add(pp);
    if (pts.length > 1) { const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xffb020, depthTest: false })); l.renderOrder = 999; meas.add(l); }
  };
  const matrix = () => { v.camera.updateMatrixWorld(); return new THREE.Matrix4().multiplyMatrices(v.camera.projectionMatrix, v.camera.matrixWorldInverse).elements; };
  const pick = (ev) => {
    const r = v.canvas.getBoundingClientRect();
    const zMax = v.clip.on ? v.clip.z + Math.abs(v.clip.z) * 1e-9 + 1e-9 : Infinity;
    return pickVertex(v.verts, matrix(), r.width, r.height, ev.clientX - r.left, ev.clientY - r.top, SNAP_PX, zMax);
  };
  const showMarker = (p) => {
    if (!p) { marker.style.display = 'none'; return; }
    const r = v.canvas.getBoundingClientRect();
    const s = new THREE.Vector3(p.x, p.y, p.z).project(v.camera);
    marker.style.left = ((s.x + 1) / 2) * r.width + 'px'; marker.style.top = ((1 - s.y) / 2) * r.height + 'px';
    marker.style.display = Math.abs(s.z) <= 1 ? 'block' : 'none';
  };
  function setMeasure(on) {
    st.on = on; st.a = null; st.hover = null; showMarker(null);
    v.canvas.style.cursor = on ? 'crosshair' : '';
    if (on) out.textContent = '1. köşeyi seçin';
    else if (!v.lastMeasure) out.textContent = '';
    sync();
  }
  const P = (p) => ({ x: p.x, y: p.y, z: p.z });
  function click(ev) {
    const p = pick(ev);
    if (!p) { out.textContent = `Köşe bulunamadı (${SNAP_PX} px içinde)`; return; }
    const k = dec();
    if (!st.a) { st.a = P(p); drawMeas([st.a]); out.textContent = `1. köşe: ${f(p.x, k)}; ${f(p.y, k)}; ${f(p.z, k)} — 2. köşeyi seçin`; v.render(); return; }
    const a = st.a, b = P(p), r = measure3(a, b), u = unit();
    v.lastMeasure = { a, b, ...r };
    drawMeas([a, b]);
    out.textContent = `Mesafe ${f(r.d, k)} ${u}   ΔX ${f(r.dx, k)}  ΔY ${f(r.dy, k)}  ΔZ ${f(r.dz, k)}  (XY ${f(r.dxy, k)})`;
    st.a = null;
    v.render();
  }
  const onMove = (ev) => {
    if (!st.on) return;
    if (st.raf) return;
    st.raf = requestAnimationFrame(() => { st.raf = 0; st.hover = pick(ev); showMarker(st.hover); });
  };
  const onDown = (ev) => { st.down = ev.button === 0 ? [ev.clientX, ev.clientY] : null; };
  const onUp = (ev) => {
    if (!st.on || !st.down || ev.button !== 0) return;
    const moved = Math.hypot(ev.clientX - st.down[0], ev.clientY - st.down[1]);
    st.down = null;
    if (moved < 5) click(ev); // sürükleme: yörünge döndürme, tıklama: ölçüm
  };
  v.canvas.addEventListener('pointermove', onMove);
  v.canvas.addEventListener('pointerdown', onDown);
  v.canvas.addEventListener('pointerup', onUp);

  function sync() {
    styleSel.value = v.style;
    projBtn.textContent = v.isOrtho ? 'Dik' : 'Perspektif';
    projBtn.classList.toggle('primary', v.isOrtho);
    clipChk.checked = v.clip.on;
    if (Math.abs(+clipRng.value - v.clip.z) > 1e-9) clipRng.value = String(v.clip.z);
    clipVal.textContent = v.clip.on ? `Z ≤ ${f(v.clip.z, dec() - 1)}` : '';
    measBtn.textContent = st.on ? 'Ölçümü bitir' : 'Ölç (3B)';
    measBtn.classList.toggle('primary', st.on);
  }
  return {
    bar,
    /** model yeniden kurulunca: kaydırıcı aralığı ve ölçüm sıfırlanır */
    onBuild() {
      const b = v.box && !v.box.isEmpty() ? v.box : null;
      const z0 = b ? b.min.z : 0, z1 = b ? b.max.z : 0;
      const flat = !(z1 - z0 > 1e-9);
      clipRng.min = String(z0); clipRng.max = String(flat ? z0 + 1 : z1); clipRng.step = String(flat ? 1 : (z1 - z0) / 200);
      clipRng.disabled = flat; clipChk.disabled = flat;
      clipChk.title = flat ? 'Model düz (tüm Z aynı) — kesit uygulanamaz' : 'Z kesit düzlemini aç/kapat';
      // ilk kurulumda (veya aralık dışında) kesit yüksekliği modelin orta yüksekliği; sonraki yenilemelerde korunur
      let z = v.clip.z;
      if (!st.inited || !(z >= z0 && z <= z1)) z = (z0 + z1) / 2;
      st.inited = true;
      v.setClip(flat ? false : v.clip.on, flat ? z0 : z, false);
      st.a = null; v.lastMeasure = null; clearMeas(); showMarker(null);
      if (st.on) out.textContent = '1. köşeyi seçin'; else out.textContent = '';
      sync();
    },
    sync,
    afterRender() { if (st.on && st.hover) showMarker(st.hover); },
    setMeasure,
    dispose() {
      v.canvas.removeEventListener('pointermove', onMove); v.canvas.removeEventListener('pointerdown', onDown); v.canvas.removeEventListener('pointerup', onUp);
      bar.remove(); marker.remove();
    },
  };
}
