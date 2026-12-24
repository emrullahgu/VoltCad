// Pafta penceresinin içinden model alanında çalışma (MSPACE / PSPACE, VPMAX / VPMIN). DOM yok.
// Model alanı bütün komutlarıyla olduğu gibi kullanılır: renderer.layout boştur, renderer.view modele aittir. Pafta görüntüsü (P)
// yerinde durur; pencerenin görüntü merkezi ve yüksekliği model görünümünden türetilir (sync). Kilitli pencerede tersine
// pafta görüntüsü modeli izler, ölçek değişmez. Belge: docs/features/pafta-pencere.md
import { withVpLayers } from '../vplayers.js';
import { estimateBytes } from '../undomem.js';
import { t } from '../i18n.js';

const KEYS = ['displayCenter', 'viewHeight'];
const snap = (vp) => structuredClone(Object.fromEntries(KEYS.map((k) => [k, vp[k]])));

/** Görünümü kilitli mi: VoltCAD ayarı, yoksa dosyadan gelen durum bayrağı (DXF 90, 0x4000) */
export const vpLocked = (vp) => vp.locked ?? !!((vp.statusBitFlags | 0) & 16384);

/** Pencerenin ekrandaki model görünümü (renderer.drawLayout ile aynı dönüşüm). P: pafta görünümü {s, cx, cy} */
export function modelView(vp, P) {
  const vs = vp.height / vp.viewHeight, c = vp.viewportCenter, d = vp.displayCenter;
  return { s: vs * P.s, cx: d.x - (c.x - P.cx) / vs, cy: d.y - (c.y - P.cy) / vs };
}
/** Pencereyi (kilitliyse pafta görünümünü) model görünümü v'ye uydurur */
export function syncViewport(vp, P, v, locked = vpLocked(vp)) {
  const c = vp.viewportCenter;
  if (locked) {
    const vs = vp.height / vp.viewHeight, d = vp.displayCenter;
    P.s = v.s / vs; P.cx = c.x - (d.x - v.cx) * vs; P.cy = c.y - (d.y - v.cy) * vs;
  } else {
    const vs = v.s / P.s;
    vp.viewHeight = vp.height / vs;
    vp.displayCenter = { ...vp.displayCenter, x: v.cx + (c.x - P.cx) / vs, y: v.cy + (c.y - P.cy) / vs };
  }
}

const VIEWS = new WeakMap(); // pencere → ZOOM Önceki görünümleri (pencere alanlarıyla: kâğıt görünümü değişse de geçerli)
const PROTO = ['hitCandidates', 'boxSelect', 'findSnap', 'selectAll'];

/** Pencereye girer. o: {max: true} pencereyi ekrana sığdırır, çıkışta pencerenin görünümü değişmeden kalır (VPMAX) */
export function enterViewport(ed, vp, { max = false } = {}) {
  const app = ed.app, r = ed.r;
  if (app.floating) app.floating.leave();
  const layout = r.layout, index = app.layoutIndex;
  if (!layout || !vp || !(vp.viewHeight > 0) || !(vp.height > 0)) return null;
  ed.cancel(true);
  ed.sel.clear();
  const L = app.doc.layouts?.[index], paperView = { ...r.view };
  let before = snap(vp);
  if (max) r.zoomBox([vp.viewportCenter.x - vp.width / 2, vp.viewportCenter.y - vp.height / 2, vp.viewportCenter.x + vp.width / 2, vp.viewportCenter.y + vp.height / 2], 0.02);
  const P = { ...r.view };
  let last = null, seen = null; // seen: pencerenin son yazılan görünümü (dışarıdan değiştiyse adopt)
  const own0 = Object.fromEntries(['zoomBox', 'zoomExtents'].map((k) => [k, Object.hasOwn(r, k) ? r[k] : null]));
  const model = () => app.doc;
  const px = () => ({ x: (vp.viewportCenter.x - P.cx) * P.s, y: (vp.viewportCenter.y - P.cy) * P.s });
  const F = {
    vp, index, layout, max,
    views: max || vpLocked(vp) ? [] : (VIEWS.get(vp) || []).map((s) => modelView({ ...vp, ...s }, P)), // ZOOM Önceki yığını (editor.js viewStack)
    get H() { return vp.height * P.s; }, // pencerenin ekrandaki yüksekliği (ZOOM Merkez)
    get paperScale() { return P.s; },
    inside: (x, y) => { const vs = vp.height / vp.viewHeight, d = vp.displayCenter; return Math.abs(x - d.x) * vs <= vp.width / 2 && Math.abs(y - d.y) * vs <= vp.height / 2; },
    /** Pencerenin ortasına göre görünüm */
    view() { const v = r.view, o = px(); return { s: v.s, cx: v.cx + o.x / v.s, cy: v.cy + o.y / v.s }; },
    setView(v) { const o = px(); r.view = { s: v.s, cx: v.cx - o.x / v.s, cy: v.cy - o.y / v.s }; F.sync(); },
    sync() {
      const v = r.view;
      if (last && v.s === last.s && v.cx === last.cx && v.cy === last.cy) return;
      syncViewport(vp, P, v, max || vpLocked(vp));
      last = { ...v }; seen = JSON.stringify(snap(vp));
    },
    /** Geri al / yinele / uzak değişiklik pencereyi değiştirdiyse model görünümü pencereye uyar; pencere kalktıysa paftaya dönülür */
    adopt() {
      if (app.floating !== F) return;
      if (!L?.viewports?.includes(vp) || !app.doc.layouts.includes(L)) { F.leave({ record: false }); return; }
      if (JSON.stringify(snap(vp)) === seen || !(vp.viewHeight > 0) || !(vp.height > 0)) return;
      before = snap(vp); seen = JSON.stringify(before);
      r.view = modelView(vp, P); last = { ...r.view }; r.request();
    },
    /** renderer.draw: pafta kâğıt görünümüyle çizilir, etkin pencerenin çerçevesi ve seçim üstüne */
    draw(rr, ctx, W, H) {
      F.sync();
      rr.layout = layout;
      const dark = rr.darkBg;
      try { rr.drawLayout(ctx, W, H, P); } finally { rr.layout = null; }
      const X = (x) => (x - P.cx) * P.s + W / 2, Y = (y) => H / 2 - (y - P.cy) * P.s, c = vp.viewportCenter;
      ctx.save();
      ctx.beginPath(); ctx.rect(X(c.x - vp.width / 2), Y(c.y + vp.height / 2), vp.width * P.s, vp.height * P.s);
      ctx.lineWidth = 3; ctx.setLineDash([]); ctx.strokeStyle = dark ? '#e8eaed' : '#202124'; ctx.stroke();
      ctx.clip();
      ctx.strokeStyle = '#ffb020'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]); ctx.beginPath();
      for (const id of rr.selection) for (const p of model().items.get(id)?.prims || []) for (const q of p.t === 'pl' ? [p.pts] : p.t === 'fill' ? p.rings : []) {
        for (let i = 0; i < q.length; i += 2) { const s = rr.toScreen(q[i], q[i + 1]); if (i) ctx.lineTo(s[0], s[1]); else ctx.moveTo(s[0], s[1]); }
      }
      ctx.stroke(); ctx.restore();
    },
    /** Paftaya döner. Görünüm değişikliği tek geri alma adımıdır; geri al / yinele sürerken record: false (yığına yazılmaz) */
    leave({ record = true } = {}) {
      if (app.floating !== F) return;
      ed.cancel(true);
      F.sync();
      if (!max && !vpLocked(vp)) VIEWS.set(vp, F.views.map((q) => { const s = { ...vp }; syncViewport(s, P, q, false); return snap(s); }));
      app.floating = null; r.floating = null;
      for (const k of PROTO) delete ed[k];
      for (const k of ['zoomBox', 'zoomExtents']) if (own0[k]) r[k] = own0[k]; else delete r[k];
      ed.sel.clear();
      const after = snap(vp), at = L ? (app.doc.layouts || []).indexOf(L) : -1;
      if (max) Object.assign(vp, structuredClone(before));
      if (at < 0) { if (app.setLayout) app.setLayout(-1); return; }
      app.inLayout = true; app.layoutIndex = at; r.layout = layout; r.view = max ? paperView : { ...P };
      if (record && !max && JSON.stringify(after) !== JSON.stringify(before)) {
        Object.assign(vp, structuredClone(before));
        changeViewports(app, ed, t('Pencere görünümü'), () => Object.assign(vp, structuredClone(after)));
      }
      app.renderLayoutTabs?.(); app.updateStatus?.();
      ed.selectionChanged(); r.request();
    },
  };
  app.floating = F; r.floating = F;
  app.inLayout = false; app.layoutIndex = -1; r.layout = null;
  r.view = modelView(vp, P); last = { ...r.view }; seen = JSON.stringify(before);
  // seçim ve yakalama yalnız pencerede görünenlerle: pencere dışındaki ya da bu pencerede donuk nesneler seçilmez
  const base = Object.getPrototypeOf(ed), own = (k) => (Object.hasOwn(ed, k) ? null : base[k]);
  const inVp = (fn) => { let out; withVpLayers(model(), vp, () => { out = fn(); }); return out; };
  if (own('hitCandidates')) ed.hitCandidates = (x, y, ...a) => (F.inside(x, y) ? inVp(() => base.hitCandidates.call(ed, x, y, ...a)) : []);
  if (own('findSnap')) ed.findSnap = (...a) => inVp(() => base.findSnap.apply(ed, a));
  if (own('selectAll')) ed.selectAll = () => inVp(() => base.selectAll.call(ed));
  if (own('boxSelect')) {
    ed.boxSelect = (b, crossing) => {
      const vs = vp.height / vp.viewHeight, d = vp.displayCenter, w = vp.width / vs / 2, h = vp.height / vs / 2;
      const q = [Math.max(b[0], d.x - w), Math.max(b[1], d.y - h), Math.min(b[2], d.x + w), Math.min(b[3], d.y + h)];
      return q[0] < q[2] && q[1] < q[3] ? inVp(() => base.boxSelect.call(ed, crossing ? q : b, crossing)) : [];
    };
  }
  r.zoomBox = (b, pad = 0.05) => {
    const free = !max && !vpLocked(vp), w = free ? vp.width * P.s : r.W, h = free ? vp.height * P.s : r.H;
    const s = Math.min(w / (Math.max(b[2] - b[0], 1e-6) * (1 + 2 * pad)), h / (Math.max(b[3] - b[1], 1e-6) * (1 + 2 * pad)));
    const v = { cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2, s: s > 0 && isFinite(s) ? s : 1 };
    if (free) F.setView(v); else { r.view = v; F.sync(); }
    r.request();
  };
  r.zoomExtents = () => { const e = model().extents(); if (e) r.zoomBox(e); };
  app.renderLayoutTabs?.(); app.updateStatus?.();
  ed.selectionChanged(); r.request();
  return F;
}

/** Etkin paftanın pencerelerinde geri alınabilir değişiklik (uygulamada main.js vpChange: antet ölçeğini de günceller) */
export function changeViewports(app, ed, label, mutate) {
  if (app.vpChange) { app.vpChange(label, mutate); return; }
  const L = app.doc.layouts[app.layoutIndex];
  const take = () => L.viewports.map((ref) => ({ ref, st: structuredClone(ref) }));
  const put = (l) => { L.viewports.length = 0; for (const { ref, st } of l) { for (const k of Object.keys(ref)) delete ref[k]; Object.assign(ref, structuredClone(st)); L.viewports.push(ref); } };
  const a = take(); mutate(); const b = take();
  ed.doc.commit(label, [], { undo: () => put(a), redo: () => put(b), bytes: estimateBytes([a.map((x) => x.st), b.map((x) => x.st)]) });
  app.doc.dirty = true;
}
