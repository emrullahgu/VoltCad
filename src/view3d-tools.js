// 3B görüntüleyici araç çubuğu: görsel stil, dik/perspektif, Z / keyfi kesit düzlemi (3 nokta, görünüşe dik, yüzeye) ve iki köşe arası 3B mesafe ölçümü.
// Viewer3D tarafından oluşturulur; viewer API'si: setStyle, setProjection, setClip, verts, camera, clip, box, scene, render.
import * as THREE from 'three';
import { VISUAL_STYLES, pickVertex, measure3 } from './model3d.js';
import { planeFrom3Points, planeFromView, planeFromFace, flipPlane, zPlane, keepsPoint, planeRange } from './section3d.js'; // d3b/section3d
import { t, tc, numLocale } from './i18n.js';
import { UNIT_NAMES } from './units.js';

// d3b/section3d: kesit düzlemi türleri (KESITDUZLEM ile aynı)
export const SECTION_MODES = { z: t('Z (yatay)'), p3: t('3 nokta'), view: t('Görünüşe dik'), face: t('Yüzeye'), plane: t('Özel düzlem') };

const UNIT = { 0: '', 1: t('inç'), 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm' };
const f = (v, d = 2) => (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d });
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
  const styleSel = el('select', { title: t('Görsel stil (VSCURRENT)'), style: 'width:auto;flex:none;font-size:12px;padding:3px 6px', onchange: () => v.setStyle(styleSel.value) },
    ...Object.entries(VISUAL_STYLES).map(([k, t]) => el('option', { value: k }, t)));
  const projBtn = el('button', { class: 'btn small', title: t('Dik (paralel) / perspektif izdüşüm'), onclick: () => v.setProjection(!v.isOrtho) });
  const clipChk = el('input', { type: 'checkbox', title: t('Z kesit düzlemini aç/kapat'), style: 'width:auto;margin:0', onchange: () => (v.clip.plane ? v.setSectionPlane(v.clip.plane, clipChk.checked) : v.setClip(clipChk.checked, +clipRng.value)) });
  const clipRng = el('input', { type: 'range', min: '0', max: '1', step: 'any', value: '1', title: t('Kesit düzlemi yüksekliği (Z): üstü gizlenir'), style: 'width:140px;flex:none', oninput: () => (v.clip.plane ? v.setSectionPlane({ n: v.clip.plane.n, c: +clipRng.value }, true) : v.setClip(true, +clipRng.value)) });
  // d3b/section3d: kesit türü (Z / 3 nokta / görünüşe dik / yüzeye) ve yön çevirme
  const secSel = el('select', { title: t('Kesit düzlemi türü (KESITDUZLEM): 3 nokta ve yüzeye modunda modelde tıklayın'), style: 'width:auto;flex:none;font-size:12px;padding:3px 6px', onchange: () => setSectionMode(secSel.value) },
    ...Object.entries(SECTION_MODES).map(([k, t]) => el('option', { value: k, hidden: k === 'plane' }, t)));
  const flipBtn = el('button', { class: 'btn small', title: t('Kesit yönünü ters çevir (gizlenen tarafı değiştir)'), onclick: () => flipSection() }, t('Ters'));
  const clipLbl = el('span', {}, 'Z kesit');
  const clipVal = el('span', { style: 'font:12px var(--font-mono);min-width:64px;display:inline-block' });
  const measBtn = el('button', { class: 'btn small', title: t('İki köşe arası 3B mesafe: köşelere tıklayın (12 px yakalama)'), onclick: () => setMeasure(!st.on) });
  const out = el('span', { class: 'view3d-measure', style: 'font:12px var(--font-mono);color:var(--symbol);white-space:nowrap' });
  const bar = el('div', { class: 'view3d-bar view3d-bar2', style: 'top:auto;bottom:8px;align-items:center;max-width:calc(100% - 16px)' },
    el('span', { style: lbl }, t('Stil')), styleSel, projBtn,
    el('label', { style: lbl + ';display:flex;align-items:center;gap:4px', title: t('Kesit düzlemi') }, clipChk, clipLbl), secSel, flipBtn, clipRng, clipVal,
    measBtn, out);
  const marker = el('div', { style: 'position:absolute;width:12px;height:12px;margin:-7px 0 0 -7px;border:2px solid #ffb020;pointer-events:none;display:none;z-index:3' });
  v.container.append(bar, marker);

  // ---- ölçüm katmanı (her zaman üstte çizilir)
  const meas = new THREE.Group(); meas.renderOrder = 999; v.scene.add(meas);
  const st = { on: false, a: null, hover: null, down: null, raf: 0, inited: false, sec: null, secMode: 'z' };
  const unit = () => UNIT[v.doc?.units ?? 4] ?? UNIT_NAMES[v.doc?.units] ?? '';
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
    const zMax = v.clip.on && !v.clip.plane ? v.clip.z + Math.abs(v.clip.z) * 1e-9 + 1e-9 : Infinity;
    const size = v.box && !v.box.isEmpty() ? v.box.getSize(new THREE.Vector3()).length() : 1;
    const keep = v.clip.on && v.clip.plane ? (p) => keepsPoint(v.sectionPlane, p, size * 1e-6) : null; // gizlenen taraftaki köşe seçilmez (pickFace ile aynı)
    return pickVertex(v.verts, matrix(), r.width, r.height, ev.clientX - r.left, ev.clientY - r.top, SNAP_PX, zMax, keep);
  };
  const showMarker = (p) => {
    if (!p) { marker.style.display = 'none'; return; }
    const r = v.canvas.getBoundingClientRect();
    const s = new THREE.Vector3(p.x, p.y, p.z).project(v.camera);
    marker.style.left = ((s.x + 1) / 2) * r.width + 'px'; marker.style.top = ((1 - s.y) / 2) * r.height + 'px';
    marker.style.display = Math.abs(s.z) <= 1 ? 'block' : 'none';
  };
  function setMeasure(on) {
    if (on && st.sec) { st.sec = null; } // d3b/section3d: kesit seçimi ile ölçüm birlikte çalışmaz
    st.on = on; st.a = null; st.hover = null; showMarker(null);
    v.canvas.style.cursor = on ? 'crosshair' : '';
    if (on) out.textContent = t('1. köşeyi seçin');
    else if (!v.lastMeasure) out.textContent = '';
    sync();
    v.render();
  }
  const P = (p) => ({ x: p.x, y: p.y, z: p.z });
  function click(ev) {
    const p = pick(ev);
    if (!p) { out.textContent = t('Köşe bulunamadı ({px} px içinde)', { px: SNAP_PX }); return; }
    const k = dec();
    if (!st.a) { st.a = P(p); drawMeas([st.a]); out.textContent = t('1. köşe: {x}; {y}; {z} — 2. köşeyi seçin', { x: f(p.x, k), y: f(p.y, k), z: f(p.z, k) }); v.render(); return; }
    const a = st.a, b = P(p), r = measure3(a, b), u = unit();
    v.lastMeasure = { a, b, ...r };
    drawMeas([a, b]);
    out.textContent = t('Mesafe {d} {u}   ΔX {dx}  ΔY {dy}  ΔZ {dz}  (XY {dxy})', { d: f(r.d, k), u, dx: f(r.dx, k), dy: f(r.dy, k), dz: f(r.dz, k), dxy: f(r.dxy, k) });
    st.a = null;
    v.render();
  }
  // ---- d3b/section3d: kesit düzlemi seçimi
  const camPos = () => [v.camera.position.x, v.camera.position.y, v.camera.position.z];
  const applyPlane = (pl, mode) => {
    if (!pl) { out.textContent = t('Kesit: düzlem tanımlanamadı (noktalar doğrusal / çakışık)'); return false; }
    st.secMode = mode; v.setSectionPlane(pl, true); return true;
  };
  function setSectionMode(mode) {
    st.sec = null; v.canvas.style.cursor = st.on ? 'crosshair' : '';
    if (mode === 'z') { st.secMode = 'z'; v.setClip(true, v.clip.z); out.textContent = ''; return; }
    if (mode === 'view') {
      const tg = v.controls.target, d = tg.clone().sub(v.camera.position);
      applyPlane(planeFromView([d.x, d.y, d.z], [tg.x, tg.y, tg.z]), 'view'); out.textContent = t('Kesit: görünüşe dik düzlem (hedef noktasından)'); return;
    }
    if (mode === 'p3' || mode === 'face') {
      if (st.on) setMeasure(false);
      st.sec = { mode, pts: [] };
      v.canvas.style.cursor = 'crosshair';
      out.textContent = mode === 'p3' ? t('Kesit: 1. köşeyi seçin (3 köşe)') : t('Kesit: bir yüze tıklayın');
      sync(); v.render(); return;
    }
    sync();
  }
  function flipSection() {
    st.secMode = v.clip.plane ? st.secMode : 'plane';
    v.setSectionPlane(flipPlane(v.clip.plane || zPlane(v.clip.z)), true);
  }
  const pickFace = (ev) => {
    const r = v.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), v.camera);
    const size = v.box && !v.box.isEmpty() ? v.box.getSize(new THREE.Vector3()).length() : 1;
    for (const h of ray.intersectObjects(v.meshes.filter((m) => m.visible), false)) {
      const p = [h.point.x, h.point.y, h.point.z];
      if (v.clip.on && !keepsPoint(v.sectionPlane, p, size * 1e-6)) continue; // gizlenen taraftaki yüz seçilmez
      if (!h.face) continue;
      return { p, n: [h.face.normal.x, h.face.normal.y, h.face.normal.z] };
    }
    return null;
  };
  function secClick(ev) {
    const S = st.sec;
    if (S.mode === 'face') {
      const f = pickFace(ev);
      if (!f) { out.textContent = t('Kesit: yüz bulunamadı'); return; }
      st.sec = null; v.canvas.style.cursor = '';
      if (applyPlane(planeFromFace(f.n, f.p, camPos()), 'face')) out.textContent = t('Kesit: yüze çakışık düzlem — kaydırıcıyla öteleyin');
      return;
    }
    const p = pick(ev);
    if (!p) { out.textContent = t('Kesit: köşe bulunamadı ({px} px içinde)', { px: SNAP_PX }); return; }
    S.pts.push([p.x, p.y, p.z]);
    drawMeas(S.pts.map(([x, y, z]) => ({ x, y, z }))); v.render();
    if (S.pts.length < 3) { out.textContent = t('Kesit: {n}. köşeyi seçin', { n: S.pts.length + 1 }); return; }
    st.sec = null; v.canvas.style.cursor = ''; clearMeas();
    if (applyPlane(planeFrom3Points(S.pts[0], S.pts[1], S.pts[2], camPos()), 'p3')) out.textContent = t('Kesit: 3 noktalı düzlem');
    v.render();
  }
  const onMove = (ev) => {
    if (!st.on && !(st.sec && st.sec.mode === 'p3')) return;
    if (st.raf) return;
    st.raf = requestAnimationFrame(() => { st.raf = 0; st.hover = pick(ev); showMarker(st.hover); });
  };
  const onDown = (ev) => { st.down = ev.button === 0 ? [ev.clientX, ev.clientY] : null; };
  const onUp = (ev) => {
    if ((!st.on && !st.sec) || !st.down || ev.button !== 0) return;
    const moved = Math.hypot(ev.clientX - st.down[0], ev.clientY - st.down[1]);
    st.down = null;
    if (moved < 5) { if (st.sec) secClick(ev); else click(ev); } // sürükleme: yörünge döndürme, tıklama: ölçüm / kesit seçimi
  };
  v.canvas.addEventListener('pointermove', onMove);
  v.canvas.addEventListener('pointerdown', onDown);
  v.canvas.addEventListener('pointerup', onUp);

  function sync() {
    styleSel.value = v.style;
    projBtn.textContent = v.isOrtho ? tc('3B izdüşüm', 'Dik') : t('Perspektif');
    projBtn.classList.toggle('primary', v.isOrtho);
    clipChk.checked = v.clip.on;
    const pl = v.clip.plane; // d3b/section3d
    if (pl) {
      const bx = v.box && !v.box.isEmpty() ? [v.box.min.x, v.box.min.y, v.box.min.z, v.box.max.x, v.box.max.y, v.box.max.z] : null;
      let [lo, hi] = planeRange(pl.n, bx);
      lo = Math.min(lo, pl.c); hi = Math.max(hi, pl.c); if (!(hi - lo > 1e-9)) hi = lo + 1;
      clipRng.min = String(lo); clipRng.max = String(hi); clipRng.step = String((hi - lo) / 200); clipRng.disabled = false; clipChk.disabled = false;
      if (Math.abs(+clipRng.value - pl.c) > 1e-9) clipRng.value = String(pl.c);
      clipVal.textContent = v.clip.on ? `n·x ≤ ${f(pl.c, dec() - 1)}` : '';
      clipLbl.textContent = tc('3B kesit düzlemi', 'Kesit');
    } else {
      if (st.zRange) { clipRng.min = st.zRange[0]; clipRng.max = st.zRange[1]; clipRng.step = st.zRange[2]; clipRng.disabled = st.zRange[3]; clipChk.disabled = st.zRange[3]; }
      if (Math.abs(+clipRng.value - v.clip.z) > 1e-9) clipRng.value = String(v.clip.z);
      clipVal.textContent = v.clip.on ? `Z ≤ ${f(v.clip.z, dec() - 1)}` : '';
      clipLbl.textContent = t('Z kesit');
    }
    secSel.value = st.sec ? st.sec.mode : pl ? (SECTION_MODES[st.secMode] && st.secMode !== 'z' ? st.secMode : 'plane') : 'z';
    measBtn.textContent = st.on ? t('Ölçümü bitir') : t('Ölç (3B)');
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
      st.zRange = [clipRng.min, clipRng.max, clipRng.step, flat]; // d3b/section3d: Z moduna dönüşte
      clipChk.title = flat ? t('Model düz (tüm Z aynı) — kesit uygulanamaz') : t('Z kesit düzlemini aç/kapat');
      // ilk kurulumda (veya aralık dışında) kesit yüksekliği modelin orta yüksekliği; sonraki yenilemelerde korunur
      let z = v.clip.z;
      if (!st.inited || !(z >= z0 && z <= z1)) z = (z0 + z1) / 2;
      st.inited = true;
      if (v.clip.plane) { v.clip.z = z; v.setSectionPlane(v.clip.plane, v.clip.on, false); } // d3b/section3d: keyfi düzlem korunur
      else v.setClip(flat ? false : v.clip.on, flat ? z0 : z, false);
      st.a = null; st.sec = null; v.lastMeasure = null; clearMeas(); showMarker(null);
      if (st.on) out.textContent = t('1. köşeyi seçin'); else out.textContent = '';
      sync();
    },
    sync,
    afterRender() { if (st.on && st.hover) showMarker(st.hover); },
    setMeasure,
    /** ölçüm ya da kesit seçimi tıklamaları kullanıyor mu (src/ext/pick3d.js seçim yapmaz) */
    get busy() { return st.on || !!st.sec; },
    setSectionMode, // d3b/section3d: 'z' | 'p3' | 'view' | 'face'
    flipSection,
    get sectionMode() { return st.sec ? st.sec.mode : v.clip.plane ? st.secMode : 'z'; },
    dispose() {
      v.canvas.removeEventListener('pointermove', onMove); v.canvas.removeEventListener('pointerdown', onDown); v.canvas.removeEventListener('pointerup', onUp);
      bar.remove(); marker.remove();
    },
  };
}
