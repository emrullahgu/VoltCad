// Etkileşim: gezinme, seçim, yakalama (OSNAP), çizim ve düzenleme komutları
import { translate, rotate, mul, apply, bulgePts, cleanMText } from './geometry.js';

const UNIT_NAMES = { 0: '', 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm', 7: 'km' };
const fmt = (v, d = 3) => (Math.abs(v) >= 1e6 ? v.toExponential(4) : (+v.toFixed(d)).toLocaleString('tr-TR', { maximumFractionDigits: d }));
const deg = (r) => ((r * 180) / Math.PI + 360) % 360;

export const COMMANDS = {
  L: 'line', LINE: 'line', CIZGI: 'line',
  PL: 'pline', PLINE: 'pline',
  REC: 'rect', RECT: 'rect', RECTANG: 'rect',
  C: 'circle', CIRCLE: 'circle', DAIRE: 'circle',
  T: 'text', TEXT: 'text', DT: 'text', MT: 'text', YAZI: 'text',
  RC: 'cloud', REVCLOUD: 'cloud', BULUT: 'cloud',
  N: 'note', NOT: 'note', NOTE: 'note', LE: 'note', QLEADER: 'note',
  M: 'move', MOVE: 'move', TASI: 'move',
  CO: 'copy', CP: 'copy', COPY: 'copy', KOPYA: 'copy',
  RO: 'rotate', ROTATE: 'rotate', DONDUR: 'rotate',
  E: 'erase', ERASE: 'erase', SIL: 'erase', DEL: 'erase',
  DI: 'dist', DIST: 'dist', OLC: 'dist',
  AA: 'area', AREA: 'area', ALAN: 'area',
  Z: 'zoomext', ZE: 'zoomext', ZOOM: 'zoomext',
  U: 'undo', UNDO: 'undo', REDO: 'redo',
  ESC: 'cancel',
};

export class Editor {
  constructor(app) {
    this.app = app;
    this.doc = app.doc;
    this.r = app.renderer;
    this.canvas = this.r.canvas;
    this.tool = null;
    this.osnap = true;
    this.ortho = false;
    this.gridSnap = false;
    this.cursor = [0, 0];
    this.cursorScreen = null;
    this.snap = null;
    this.currentLayer = '0';
    this.currentColor = 256;
    this.lastCommand = null;
    this.measure = null; // son ölçüm çizimi
    this.pendingCommand = null;
    this.drag = null;
    this.pointers = new Map();
    this.r.overlay = (ctx, r) => this.drawOverlay(ctx, r);
    this.bind();
  }

  get sel() { return this.r.selection; }
  unitName() { return UNIT_NAMES[this.doc.units] ?? ''; }
  tol(px = 7) { return px / this.r.view.s; }

  // ---------------- Olaylar ----------------
  bind() {
    const c = this.canvas;
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      const f = Math.exp(-(e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY) * 0.0015);
      this.r.zoomAt(e.clientX - rect.left, e.clientY - rect.top, f);
    }, { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => this.onDown(e));
    c.addEventListener('pointermove', (e) => this.onMove(e));
    c.addEventListener('pointerup', (e) => this.onUp(e));
    c.addEventListener('pointercancel', (e) => { this.pointers.delete(e.pointerId); this.drag = null; });
    c.addEventListener('pointerleave', () => { this.cursorScreen = null; this.r.hover = null; this.r.request(); });
    c.addEventListener('dblclick', (e) => this.onDblClick(e));
    let lastMid = 0;
    c.addEventListener('auxclick', (e) => { if (e.button === 1) { const t = performance.now(); if (t - lastMid < 400) this.r.zoomExtents(); lastMid = t; } });
  }

  local(e) { const rect = this.canvas.getBoundingClientRect(); return [e.clientX - rect.left, e.clientY - rect.top]; }

  onDown(e) {
    this.canvas.setPointerCapture?.(e.pointerId);
    const [sx, sy] = this.local(e);
    this.pointers.set(e.pointerId, [sx, sy]);
    if (this.pointers.size === 2) { // iki parmak: yakınlaştır / kaydır
      const [a, b] = [...this.pointers.values()];
      this.drag = { kind: 'pinch', d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
      return;
    }
    if (e.button === 1 || (e.button === 0 && (this.app.spaceDown || this.tool?.name === 'pan'))) {
      this.drag = { kind: 'pan', last: [sx, sy] };
      e.preventDefault();
      return;
    }
    if (e.button === 2) { this.enter(); return; }
    if (e.button !== 0) return;
    this.updateCursor(sx, sy);
    if (this.tool) {
      if (e.pointerType === 'touch') { this.drag = { kind: 'touchtool', start: [sx, sy], moved: false }; return; }
      this.tool.onPoint?.(this.point());
      this.r.request();
      return;
    }
    // seçim modu: tutamaç?
    const g = this.gripAt(sx, sy);
    if (g) { this.drag = { kind: 'grip', grip: g, start: [sx, sy] }; return; }
    this.drag = { kind: 'select', start: [sx, sy], cur: [sx, sy], shift: e.shiftKey, touch: e.pointerType === 'touch' };
  }

  onMove(e) {
    const [sx, sy] = this.local(e);
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, [sx, sy]);
    const d = this.drag;
    if (d?.kind === 'pinch' && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const nd = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      this.r.panBy(m[0] - d.m[0], m[1] - d.m[1]);
      if (d.d > 0) this.r.zoomAt(m[0], m[1], nd / d.d);
      d.d = nd; d.m = m;
      return;
    }
    if (d?.kind === 'pan') { this.r.panBy(sx - d.last[0], sy - d.last[1]); d.last = [sx, sy]; return; }
    if (d?.kind === 'select' && d.touch && Math.hypot(sx - d.start[0], sy - d.start[1]) > 6) {
      // dokunmatik: tek parmakla sürükleme = kaydırma
      this.drag = { kind: 'pan', last: [sx, sy] };
      return;
    }
    if (d?.kind === 'touchtool') {
      if (Math.hypot(sx - d.start[0], sy - d.start[1]) > 8) { d.moved = true; this.r.panBy(sx - (d.last?.[0] ?? d.start[0]), sy - (d.last?.[1] ?? d.start[1])); d.last = [sx, sy]; }
      return;
    }
    this.updateCursor(sx, sy);
    if (d?.kind === 'select') d.cur = [sx, sy];
    if (!this.tool && !d) {
      const id = this.hitTest(this.cursor[0], this.cursor[1], this.tol(6));
      this.r.hover = id;
    } else this.r.hover = null;
    this.app.onCursor?.(this.cursor, this.snap);
    this.r.request();
  }

  onUp(e) {
    const [sx, sy] = this.local(e);
    this.pointers.delete(e.pointerId);
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.kind === 'touchtool' && !d.moved) { this.updateCursor(sx, sy); this.tool?.onPoint?.(this.point()); }
    if (d.kind === 'grip') {
      if (Math.hypot(sx - d.start[0], sy - d.start[1]) > 2) { this.updateCursor(sx, sy); this.applyGrip(d.grip, this.point()); }
    }
    if (d.kind === 'select') {
      const moved = Math.hypot(sx - d.start[0], sy - d.start[1]) > 4;
      if (!moved) {
        const id = this.hitTest(this.cursor[0], this.cursor[1], this.tol(d.touch ? 14 : 6));
        if (!d.shift) this.sel.clear();
        if (id != null) { if (d.shift && this.sel.has(id)) this.sel.delete(id); else this.sel.add(id); }
      } else {
        const [x0, y0] = this.r.toWorld(Math.min(d.start[0], sx), Math.max(d.start[1], sy));
        const [x1, y1] = this.r.toWorld(Math.max(d.start[0], sx), Math.min(d.start[1], sy));
        const crossing = sx < d.start[0];
        if (!d.shift) this.sel.clear();
        for (const id of this.boxSelect([x0, y0, x1, y1], crossing)) this.sel.add(id);
      }
      this.selectionChanged();
    }
    this.r.request();
  }

  onDblClick(e) {
    if (this.tool) return;
    const [sx, sy] = this.local(e);
    const [wx, wy] = this.r.toWorld(sx, sy);
    const id = this.hitTest(wx, wy, this.tol(8));
    if (id == null) { return; }
    this.app.editEntity?.(id);
  }

  // ---------------- İmleç / yakalama ----------------
  updateCursor(sx, sy) {
    this.cursorScreen = [sx, sy];
    let [x, y] = this.r.toWorld(sx, sy);
    this.snap = null;
    if (this.osnap && (this.tool || this.drag?.kind === 'grip')) {
      const s = this.findSnap(x, y, this.tol(10));
      if (s) { this.snap = s; x = s.x; y = s.y; }
    }
    if (!this.snap && this.gridSnap) {
      const step = this.gridStep();
      x = Math.round(x / step) * step; y = Math.round(y / step) * step;
    }
    if (!this.snap && this.ortho) {
      const base = this.tool?.base?.() ?? (this.drag?.kind === 'grip' ? this.drag.grip.origin : null);
      if (base) { if (Math.abs(x - base[0]) > Math.abs(y - base[1])) y = base[1]; else x = base[0]; }
    }
    this.cursor = [x, y];
  }

  gridStep() { const s = this.r.view.s; let step = Math.pow(10, Math.ceil(Math.log10(25 / s))); if (step * s > 100) step /= 2; return step; }
  point() { return [...this.cursor]; }

  snapsOf(it) {
    if (it.snaps) return it.snaps;
    const out = [];
    const e = it.e;
    const add = (x, y, k) => out.push({ x, y, k });
    if (e.type === 'CIRCLE' || e.type === 'ARC') {
      add(e.center.x * (e.extrusionDirection?.z < -0.5 ? -1 : 1), e.center.y, 'center');
    }
    if (e.type === 'INSERT') add(e.insertionPoint.x, e.insertionPoint.y, 'ins');
    if (e.type === 'TEXT' && e.startPoint) add(e.startPoint.x, e.startPoint.y, 'ins');
    if (e.type === 'MTEXT') add(e.insertionPoint.x, e.insertionPoint.y, 'ins');
    if (e.type === 'POINT') add(e.position.x, e.position.y, 'node');
    let budget = 3000;
    for (const p of it.prims) {
      if (p.t !== 'pl' || p.infinite) continue;
      const pts = p.pts, n = pts.length;
      if (p.curve) {
        add(pts[0], pts[1], 'end'); add(pts[n - 2], pts[n - 1], 'end');
        if (e.type === 'ARC') { const k = (n / 2) | 0; add(pts[k - (k % 2)], pts[k - (k % 2) + 1], 'mid'); }
        continue;
      }
      for (let i = 0; i < n && budget > 0; i += 2, budget--) {
        add(pts[i], pts[i + 1], 'end');
        if (i + 3 < n) add((pts[i] + pts[i + 2]) / 2, (pts[i + 1] + pts[i + 3]) / 2, 'mid');
      }
      if (p.closed && n >= 4) add((pts[0] + pts[n - 2]) / 2, (pts[1] + pts[n - 1]) / 2, 'mid');
    }
    it.snaps = out;
    return out;
  }

  findSnap(x, y, tol) {
    let best = null, bd = tol;
    const skip = this.tool?.skipSnapIds;
    for (const id of this.doc.order) {
      const it = this.doc.items.get(id);
      const b = it?.bbox;
      if (!b || x < b[0] - tol || x > b[2] + tol || y < b[1] - tol || y > b[3] + tol) continue;
      if (!this.doc.isVisible(it) || skip?.has(id)) continue;
      for (const s of this.snapsOf(it)) {
        const d = Math.hypot(s.x - x, s.y - y) * (s.k === 'mid' ? 1.15 : 1);
        if (d < bd) { bd = d; best = s; }
      }
    }
    // çizilmekte olan şeklin kendi noktaları
    for (const p of this.tool?.pts || []) { const d = Math.hypot(p[0] - x, p[1] - y); if (d < bd) { bd = d; best = { x: p[0], y: p[1], k: 'end' }; } }
    return best;
  }

  // ---------------- Seçim ----------------
  hitTest(x, y, tol) {
    let best = null, bd = tol;
    for (let k = this.doc.order.length - 1; k >= 0; k--) {
      const id = this.doc.order[k];
      const it = this.doc.items.get(id);
      const b = it?.bbox;
      if (!b || x < b[0] - tol || x > b[2] + tol || y < b[1] - tol || y > b[3] + tol) continue;
      if (!this.doc.isVisible(it) || this.doc.isLocked(it)) continue;
      for (const p of it.prims) {
        if (!this.doc.primVisible(p)) continue;
        let d = Infinity;
        if (p.t === 'pl') d = distToPolyline(x, y, p.pts, p.closed);
        else if (p.t === 'text') d = textHit(p, x, y) ? tol * 0.5 : Infinity;
        else if (p.t === 'fill') {
          for (const r of p.rings) d = Math.min(d, distToPolyline(x, y, r, true));
          if (d > tol && p.rings.some((r) => pointInRing(x, y, r))) d = tol * 0.9;
        }
        if (d < bd) { bd = d; best = id; }
      }
    }
    return best;
  }

  boxSelect([x0, y0, x1, y1], crossing) {
    const out = [];
    for (const id of this.doc.order) {
      const it = this.doc.items.get(id);
      const b = it?.bbox;
      if (!b || !this.doc.isVisible(it) || this.doc.isLocked(it)) continue;
      const inside = b[0] >= x0 && b[2] <= x1 && b[1] >= y0 && b[3] <= y1;
      if (inside) { out.push(id); continue; }
      if (!crossing) continue;
      if (b[2] < x0 || b[0] > x1 || b[3] < y0 || b[1] > y1) continue;
      let hit = false;
      for (const p of it.prims) {
        const rings = p.t === 'pl' ? [p.pts] : p.t === 'fill' ? p.rings : [];
        for (const r of rings) {
          for (let i = 0; i + 3 < r.length && !hit; i += 2) if (segRect(r[i], r[i + 1], r[i + 2], r[i + 3], x0, y0, x1, y1)) hit = true;
          if (r.length === 2 || (r.length >= 2 && r[0] >= x0 && r[0] <= x1 && r[1] >= y0 && r[1] <= y1)) hit = true;
        }
        if (p.t === 'text') hit = true; // bbox kesişiyor
        if (hit) break;
      }
      if (hit) out.push(id);
    }
    return out;
  }

  selectionChanged() {
    this.app.onSelection?.();
    this.r.request();
  }

  selectAll() {
    this.sel.clear();
    for (const [id, it] of this.doc.items) if (this.doc.isVisible(it) && !this.doc.isLocked(it)) this.sel.add(id);
    this.selectionChanged();
  }

  // ---------------- Tutamaçlar (grip) ----------------
  gripsOf(id) {
    const it = this.doc.items.get(id);
    if (!it) return [];
    const e = it.e, g = [];
    const flip = e.extrusionDirection?.z < -0.5 ? -1 : 1;
    switch (e.type) {
      case 'LINE': g.push({ id, k: 'start', x: e.startPoint.x, y: e.startPoint.y }, { id, k: 'end', x: e.endPoint.x, y: e.endPoint.y },
        { id, k: 'move', x: (e.startPoint.x + e.endPoint.x) / 2, y: (e.startPoint.y + e.endPoint.y) / 2 }); break;
      case 'LWPOLYLINE': case 'POLYLINE2D': case 'POLYLINE3D':
        (e.vertices || []).slice(0, 500).forEach((v, i) => g.push({ id, k: 'v' + i, x: v.x * flip, y: v.y }));
        break;
      case 'CIRCLE': g.push({ id, k: 'move', x: e.center.x * flip, y: e.center.y }, { id, k: 'radius', x: e.center.x * flip + e.radius, y: e.center.y }); break;
      case 'ARC': g.push({ id, k: 'move', x: e.center.x * flip, y: e.center.y }); break;
      case 'TEXT': g.push({ id, k: 'move', x: e.startPoint.x, y: e.startPoint.y }); break;
      case 'MTEXT': g.push({ id, k: 'move', x: e.insertionPoint.x, y: e.insertionPoint.y }); break;
      case 'INSERT': g.push({ id, k: 'move', x: e.insertionPoint.x, y: e.insertionPoint.y }); break;
      case 'POINT': g.push({ id, k: 'move', x: e.position.x, y: e.position.y }); break;
      default: if (it.bbox) g.push({ id, k: 'move', x: (it.bbox[0] + it.bbox[2]) / 2, y: (it.bbox[1] + it.bbox[3]) / 2 });
    }
    for (const x of g) x.origin = [x.x, x.y];
    return g;
  }

  allGrips() {
    if (this.sel.size === 0 || this.sel.size > 30) return [];
    return [...this.sel].flatMap((id) => this.gripsOf(id));
  }

  gripAt(sx, sy) {
    for (const g of this.allGrips()) {
      const [x, y] = this.r.toScreen(g.x, g.y);
      if (Math.abs(x - sx) <= 6 && Math.abs(y - sy) <= 6) return g;
    }
    return null;
  }

  applyGrip(g, [x, y]) {
    const dx = x - g.x, dy = y - g.y;
    if (g.k === 'move') { this.doc.transformIds('Tutamaç ile taşı', [g.id], translate(dx, dy)); this.selectionChanged(); return; }
    this.doc.modifyIds('Tutamaç düzenleme', [g.id], (e) => {
      const flip = e.extrusionDirection?.z < -0.5 ? -1 : 1;
      if (g.k === 'start') { e.startPoint.x = x; e.startPoint.y = y; }
      else if (g.k === 'end') { e.endPoint.x = x; e.endPoint.y = y; }
      else if (g.k === 'radius') e.radius = Math.hypot(x - e.center.x * flip, y - e.center.y);
      else if (g.k.startsWith('v')) { const v = e.vertices[+g.k.slice(1)]; v.x = x * flip; v.y = y; }
    });
    this.selectionChanged();
  }

  // ---------------- Komutlar ----------------
  run(cmdRaw) {
    const name = COMMANDS[cmdRaw.toUpperCase()] || cmdRaw;
    const app = this.app;
    this.cancel(true);
    const needsSel = ['move', 'copy', 'rotate', 'erase'];
    if (needsSel.includes(name) && this.sel.size === 0) {
      this.pendingCommand = name;
      app.prompt('Nesneleri seçin, ardından Enter’a basın (Esc: iptal)');
      return;
    }
    this.lastCommand = name;
    switch (name) {
      case 'undo': { const l = this.doc.undo(); app.message(l ? `Geri alındı: ${l}` : 'Geri alınacak işlem yok'); this.sel.clear(); this.selectionChanged(); return; }
      case 'redo': { const l = this.doc.redo(); app.message(l ? `Yinelendi: ${l}` : 'Yinelenecek işlem yok'); return; }
      case 'zoomext': this.r.zoomExtents(); return;
      case 'erase': {
        const ids = [...this.sel];
        this.doc.deleteIds(`${ids.length} nesne silindi`, ids);
        this.sel.clear(); this.selectionChanged();
        app.message(`${ids.length} nesne silindi`);
        return;
      }
      case 'cancel': return;
      default: break;
    }
    const factory = TOOLS[name];
    if (!factory) { app.message(`Bilinmeyen komut: ${cmdRaw}`); return; }
    this.tool = factory(this);
    this.tool.name = name;
    app.prompt(this.tool.prompt);
    app.onTool?.(name);
    this.r.request();
  }

  setPrompt(p) { if (this.tool) this.tool.prompt = p; this.app.prompt(p); }

  finishTool(msg) {
    this.tool = null;
    this.app.onTool?.(null);
    this.app.prompt('Komut:');
    if (msg) this.app.message(msg);
    this.r.request();
  }

  cancel(silent = false) {
    if (this.tool) { this.tool.cancel?.(); this.tool = null; this.app.onTool?.(null); }
    this.pendingCommand = null;
    this.drag = null;
    if (!silent) {
      if (this.sel.size) { this.sel.clear(); this.selectionChanged(); }
      this.measure = null;
      this.app.prompt('Komut:');
    }
    this.r.request();
  }

  enter() {
    if (this.tool) { if (this.tool.finish) this.tool.finish(); else this.finishTool(); this.r.request(); return; }
    if (this.pendingCommand && this.sel.size) { const c = this.pendingCommand; this.pendingCommand = null; this.run(c); return; }
    if (this.lastCommand && !['undo', 'redo', 'zoomext', 'erase'].includes(this.lastCommand)) this.run(this.lastCommand);
  }

  /** Komut satırı girdisi: koordinat, sayı ya da komut */
  input(str) {
    str = str.trim();
    if (!str) { this.enter(); return; }
    if (this.tool) {
      if (this.tool.onValue?.(str)) { this.r.request(); return; }
      const p = this.parsePoint(str);
      if (p && this.tool.onPoint) { this.tool.onPoint(p); this.r.request(); return; }
      if (/^[a-zA-ZçğıöşüÇĞİÖŞÜ]+$/.test(str) && COMMANDS[str.toUpperCase()]) { this.run(str); return; }
      this.app.message('Geçersiz giriş: ' + str);
      return;
    }
    this.run(str);
  }

  parsePoint(str) {
    const s = str.replace(/\s+/g, '');
    const base = this.tool?.base?.();
    let m;
    if ((m = s.match(/^@(-?[\d.]+)<(-?[\d.]+)$/))) {
      const d = +m[1], a = (+m[2] * Math.PI) / 180; const b = base || [0, 0];
      return [b[0] + d * Math.cos(a), b[1] + d * Math.sin(a)];
    }
    if ((m = s.match(/^@(-?[\d.]+)[,;](-?[\d.]+)$/))) { const b = base || [0, 0]; return [b[0] + +m[1], b[1] + +m[2]]; }
    if ((m = s.match(/^(-?[\d.]+)[,;](-?[\d.]+)$/))) return [+m[1], +m[2]];
    if ((m = s.match(/^(-?[\d.]+)<(-?[\d.]+)$/))) { const d = +m[1], a = (+m[2] * Math.PI) / 180; return [d * Math.cos(a), d * Math.sin(a)]; }
    if ((m = s.match(/^([\d.]+)$/)) && base) {
      // doğrudan mesafe girişi: imleç yönünde
      const d = +m[1]; const a = Math.atan2(this.cursor[1] - base[1], this.cursor[0] - base[0]);
      return [base[0] + d * Math.cos(a), base[1] + d * Math.sin(a)];
    }
    return null;
  }

  newEntityProps() {
    const L = this.currentLayer;
    if (!this.doc.layers.has(L)) this.doc.addLayer(L);
    return { layer: L, colorIndex: this.currentColor, lineType: '', isVisible: true };
  }

  defaultTextHeight() {
    if (this.app.textHeight) return this.app.textHeight;
    return +(16 / this.r.view.s).toPrecision(2);
  }

  /** İşaretleme (revizyon) katmanı */
  markupLayer() {
    const name = this.app.markupLayer || 'REVİZYON';
    if (!this.doc.layers.has(name)) { this.doc.addLayer(name, '#ff0000'); this.app.onLayers?.(); }
    return { layer: name, colorIndex: 256, isVisible: true };
  }

  // ---------------- Kaplama (overlay) çizimi ----------------
  drawOverlay(ctx, r) {
    const d = this.drag;
    if (d?.kind === 'select' && d.cur && Math.hypot(d.cur[0] - d.start[0], d.cur[1] - d.start[1]) > 4) {
      const crossing = d.cur[0] < d.start[0];
      ctx.fillStyle = crossing ? 'rgba(60,200,90,.12)' : 'rgba(60,120,255,.12)';
      ctx.strokeStyle = crossing ? '#3cc85a' : '#3c78ff';
      if (crossing) ctx.setLineDash([5, 4]);
      const x = Math.min(d.start[0], d.cur[0]), y = Math.min(d.start[1], d.cur[1]);
      const w = Math.abs(d.cur[0] - d.start[0]), h = Math.abs(d.cur[1] - d.start[1]);
      ctx.fillRect(x, y, w, h); ctx.strokeRect(x + 0.5, y + 0.5, w, h);
      ctx.setLineDash([]);
    }
    // tutamaçlar
    if (!this.tool) {
      ctx.fillStyle = '#2f7cf6'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1;
      for (const g of this.allGrips()) {
        const [x, y] = r.toScreen(g.x, g.y);
        ctx.fillRect(x - 4, y - 4, 8, 8); ctx.strokeRect(x - 4.5, y - 4.5, 9, 9);
      }
    }
    if (d?.kind === 'grip') {
      const [ox, oy] = r.toScreen(d.grip.x, d.grip.y), [cx, cy] = r.toScreen(this.cursor[0], this.cursor[1]);
      ctx.strokeStyle = '#ffb020'; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(cx, cy); ctx.stroke(); ctx.setLineDash([]);
    }
    // araç önizlemesi
    if (this.tool?.preview) {
      ctx.strokeStyle = '#ffb020'; ctx.fillStyle = '#ffb020'; ctx.lineWidth = 1.5;
      this.tool.preview(ctx, r, this.cursor);
    }
    // son ölçüm
    if (this.measure) drawMeasure(ctx, r, this.measure);
    // yakalama işareti
    if (this.snap && this.cursorScreen) {
      const [x, y] = r.toScreen(this.snap.x, this.snap.y);
      ctx.strokeStyle = '#00e676'; ctx.lineWidth = 2; ctx.beginPath();
      if (this.snap.k === 'end' || this.snap.k === 'node') ctx.rect(x - 6, y - 6, 12, 12);
      else if (this.snap.k === 'mid') { ctx.moveTo(x, y - 7); ctx.lineTo(x + 7, y + 5); ctx.lineTo(x - 7, y + 5); ctx.closePath(); }
      else if (this.snap.k === 'center') ctx.arc(x, y, 6, 0, Math.PI * 2);
      else { ctx.rect(x - 6, y - 6, 12, 12); ctx.moveTo(x - 6, y); ctx.lineTo(x + 6, y); }
      ctx.stroke();
    }
    // artı imleci
    if (this.cursorScreen && (this.tool && this.tool.name !== 'pan')) {
      const [x, y] = r.toScreen(this.cursor[0], this.cursor[1]);
      ctx.strokeStyle = r.darkBg ? 'rgba(255,255,255,.7)' : 'rgba(0,0,0,.6)'; ctx.lineWidth = 1; ctx.beginPath();
      ctx.moveTo(x - 18, y + 0.5); ctx.lineTo(x + 18, y + 0.5); ctx.moveTo(x + 0.5, y - 18); ctx.lineTo(x + 0.5, y + 18); ctx.stroke();
    }
  }
}

// ---------------- Araçlar ----------------
function linePath(ctx, r, pts) {
  ctx.beginPath();
  pts.forEach((p, i) => { const [x, y] = r.toScreen(p[0], p[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.stroke();
}

function drawMeasure(ctx, r, m) {
  ctx.save();
  ctx.strokeStyle = '#ff4fd8'; ctx.fillStyle = 'rgba(255,79,216,.12)'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 3]);
  ctx.beginPath();
  m.pts.forEach((p, i) => { const [x, y] = r.toScreen(p[0], p[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  if (m.closed) { ctx.closePath(); ctx.fill(); }
  ctx.stroke(); ctx.setLineDash([]);
  if (m.label) {
    const [x, y] = r.toScreen(m.at[0], m.at[1]);
    ctx.font = '12px system-ui, sans-serif';
    const lines = m.label.split('\n');
    const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 12;
    ctx.fillStyle = 'rgba(20,20,28,.88)'; ctx.fillRect(x + 10, y - 8, w, lines.length * 16 + 8);
    ctx.fillStyle = '#fff'; lines.forEach((l, i) => ctx.fillText(l, x + 16, y + 10 + i * 16));
  }
  ctx.restore();
}

function polyArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return Math.abs(a) / 2;
}
const perim = (pts, closed) => { let s = 0; for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; s += Math.hypot(q[0] - p[0], q[1] - p[1]); } return s; };

function cloudVerts(x0, y0, x1, y1, arc) {
  const corners = [[Math.min(x0, x1), Math.min(y0, y1)], [Math.max(x0, x1), Math.min(y0, y1)], [Math.max(x0, x1), Math.max(y0, y1)], [Math.min(x0, x1), Math.max(y0, y1)]];
  const v = [];
  for (let i = 0; i < 4; i++) {
    const a = corners[i], b = corners[(i + 1) % 4];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.round(L / arc));
    for (let k = 0; k < n; k++) v.push({ x: a[0] + ((b[0] - a[0]) * k) / n, y: a[1] + ((b[1] - a[1]) * k) / n, bulge: 0.55 });
  }
  return v;
}

const TOOLS = {
  pan: () => ({ prompt: 'Kaydır: sürükleyin (Esc: çıkış)' }),

  line: (ed) => {
    const t = {
      prompt: 'ÇİZGİ — İlk noktayı belirtin', pts: [],
      base: () => t.pts.at(-1),
      onPoint(p) {
        if (t.pts.length) {
          const a = t.pts.at(-1);
          ed.doc.addEntities('Çizgi', [{ type: 'LINE', ...ed.newEntityProps(), startPoint: { x: a[0], y: a[1], z: 0 }, endPoint: { x: p[0], y: p[1], z: 0 } }]);
        }
        t.pts.push(p);
        ed.setPrompt('ÇİZGİ — Sonraki nokta [K=Kapat] (Enter: bitir, @dx,dy / @L<açı / uzunluk)');
      },
      onValue(s) { if (/^[KkCc]$/.test(s) && t.pts.length > 2) { t.onPoint(t.pts[0]); ed.finishTool(); return true; } return false; },
      preview(ctx, r, c) { if (t.pts.length) { linePath(ctx, r, [t.pts.at(-1), c]); lenLabel(ctx, r, t.pts.at(-1), c, ed); } },
    };
    return t;
  },

  pline: (ed) => {
    const t = {
      prompt: 'POLYLINE — İlk noktayı belirtin', pts: [],
      base: () => t.pts.at(-1),
      onPoint(p) { t.pts.push(p); ed.setPrompt('POLYLINE — Sonraki nokta [K=Kapat] (Enter: bitir)'); },
      onValue(s) { if (/^[KkCc]$/.test(s) && t.pts.length > 2) { t.commit(true); return true; } return false; },
      commit(closed) {
        if (t.pts.length >= 2) ed.doc.addEntities('Polyline', [{ type: 'LWPOLYLINE', ...ed.newEntityProps(), flag: closed ? 1 : 0, constantWidth: 0, vertices: t.pts.map(([x, y]) => ({ x, y, bulge: 0 })) }]);
        ed.finishTool(t.pts.length >= 2 ? 'Polyline oluşturuldu' : '');
      },
      finish() { t.commit(false); },
      preview(ctx, r, c) { if (t.pts.length) { linePath(ctx, r, [...t.pts, c]); lenLabel(ctx, r, t.pts.at(-1), c, ed); } },
    };
    return t;
  },

  rect: (ed) => {
    const t = {
      prompt: 'DİKDÖRTGEN — İlk köşe', pts: [],
      base: () => t.pts[0],
      onPoint(p) {
        if (!t.pts.length) { t.pts.push(p); ed.setPrompt('DİKDÖRTGEN — Karşı köşe (@en,boy)'); return; }
        const [a] = t.pts;
        ed.doc.addEntities('Dikdörtgen', [{ type: 'LWPOLYLINE', ...ed.newEntityProps(), flag: 1, constantWidth: 0, vertices: [[a[0], a[1]], [p[0], a[1]], [p[0], p[1]], [a[0], p[1]]].map(([x, y]) => ({ x, y, bulge: 0 })) }]);
        ed.finishTool(`Dikdörtgen: ${fmt(Math.abs(p[0] - a[0]))} × ${fmt(Math.abs(p[1] - a[1]))} ${ed.unitName()}`);
      },
      preview(ctx, r, c) { if (t.pts.length) { const a = t.pts[0]; linePath(ctx, r, [a, [c[0], a[1]], c, [a[0], c[1]], a]); } },
    };
    return t;
  },

  circle: (ed) => {
    const t = {
      prompt: 'DAİRE — Merkez noktası', pts: [],
      base: () => t.pts[0],
      make(rad) {
        const c = t.pts[0];
        ed.doc.addEntities('Daire', [{ type: 'CIRCLE', ...ed.newEntityProps(), center: { x: c[0], y: c[1], z: 0 }, radius: rad, thickness: 0, extrusionDirection: { x: 0, y: 0, z: 1 } }]);
        ed.finishTool(`Daire: R=${fmt(rad)} ${ed.unitName()}`);
      },
      onPoint(p) {
        if (!t.pts.length) { t.pts.push(p); ed.setPrompt('DAİRE — Yarıçap (sayı girin veya nokta tıklayın; Ç=çap için "D20")'); return; }
        t.make(Math.hypot(p[0] - t.pts[0][0], p[1] - t.pts[0][1]));
      },
      onValue(s) {
        if (!t.pts.length) return false;
        let m = s.match(/^[DdÇç]\s*([\d.]+)$/); if (m) { t.make(+m[1] / 2); return true; }
        m = s.match(/^([\d.]+)$/); if (m) { t.make(+m[1]); return true; }
        return false;
      },
      preview(ctx, r, c) {
        if (!t.pts.length) return;
        const [x, y] = r.toScreen(t.pts[0][0], t.pts[0][1]);
        const rad = Math.hypot(c[0] - t.pts[0][0], c[1] - t.pts[0][1]) * r.view.s;
        ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.stroke();
        lenLabel(ctx, r, t.pts[0], c, ed, 'R=');
      },
    };
    return t;
  },

  text: (ed) => ({
    prompt: 'YAZI — Yerleştirme noktası',
    async onPoint(p) {
      const res = await ed.app.askText({ title: 'Yazı ekle', text: '', height: ed.defaultTextHeight(), rotation: 0 });
      if (res && res.text) {
        ed.app.textHeight = res.height;
        const lines = res.text.split('\n');
        const ents = lines.length > 1
          ? [{ type: 'MTEXT', ...ed.newEntityProps(), insertionPoint: { x: p[0], y: p[1], z: 0 }, textHeight: res.height, rectWidth: 0, attachmentPoint: 1, text: lines.join('\\P'), rotation: (res.rotation * Math.PI) / 180, styleName: 'Standard', lineSpacing: 1 }]
          : [{ type: 'TEXT', ...ed.newEntityProps(), text: res.text, startPoint: { x: p[0], y: p[1] }, endPoint: { x: 0, y: 0 }, textHeight: res.height, rotation: (res.rotation * Math.PI) / 180, xScale: 1, halign: 0, valign: 0, styleName: 'Standard' }];
        ed.doc.addEntities('Yazı', ents);
      }
      ed.finishTool();
    },
  }),

  cloud: (ed) => {
    const t = {
      prompt: 'REVİZYON BULUTU — İlk köşe', pts: [],
      base: () => t.pts[0],
      onPoint(p) {
        if (!t.pts.length) { t.pts.push(p); ed.setPrompt('REVİZYON BULUTU — Karşı köşe'); return; }
        const a = t.pts[0];
        const arc = Math.max(Math.abs(p[0] - a[0]), Math.abs(p[1] - a[1])) / 8;
        ed.doc.addEntities('Revizyon bulutu', [{ type: 'LWPOLYLINE', ...ed.markupLayer(), flag: 1, constantWidth: 0, vertices: cloudVerts(a[0], a[1], p[0], p[1], arc) }]);
        ed.finishTool('Revizyon bulutu eklendi (katman: ' + ed.markupLayer().layer + ')');
      },
      preview(ctx, r, c) {
        if (!t.pts.length) return;
        const a = t.pts[0];
        const arc = Math.max(Math.abs(c[0] - a[0]), Math.abs(c[1] - a[1])) / 8 || 1;
        const v = cloudVerts(a[0], a[1], c[0], c[1], arc);
        const pts = bulgePts(v, true);
        const P = []; for (let i = 0; i < pts.length; i += 2) P.push([pts[i], pts[i + 1]]);
        linePath(ctx, r, P);
      },
    };
    return t;
  },

  note: (ed) => {
    const t = {
      prompt: 'NOT — Ok ucu noktası', pts: [],
      base: () => t.pts.at(-1),
      onPoint(p) {
        t.pts.push(p);
        if (t.pts.length === 1) ed.setPrompt('NOT — Yazı konumu (kırılma noktası)');
        else t.finish();
      },
      async finish() {
        if (t.pts.length < 2) { ed.finishTool(); return; }
        const [tip, elbow] = t.pts;
        const h = ed.defaultTextHeight();
        const res = await ed.app.askText({ title: 'Revizyon notu', text: '', height: h, rotation: 0 });
        if (!res || !res.text) { ed.finishTool(); return; }
        const L = ed.markupLayer();
        const dir = elbow[0] >= tip[0] ? 1 : -1;
        const land = [elbow[0] + dir * res.height * 1.5, elbow[1]];
        const a = Math.atan2(elbow[1] - tip[1], elbow[0] - tip[0]);
        const s = res.height * 1.2, w = 0.3;
        const p1 = [tip[0] + s * Math.cos(a - w), tip[1] + s * Math.sin(a - w)], p2 = [tip[0] + s * Math.cos(a + w), tip[1] + s * Math.sin(a + w)];
        const lines = res.text.split('\n');
        const textEnt = lines.length > 1
          ? { type: 'MTEXT', ...L, insertionPoint: { x: land[0] + dir * res.height * 0.4, y: land[1] + res.height * 0.5 * lines.length * 1.667 }, textHeight: res.height, rectWidth: 0, attachmentPoint: dir > 0 ? 4 : 6, text: lines.join('\\P'), rotation: 0, lineSpacing: 1 }
          : { type: 'TEXT', ...L, text: res.text, startPoint: { x: land[0] + dir * res.height * 0.4, y: land[1] }, endPoint: { x: land[0] + dir * res.height * 0.4, y: land[1] }, textHeight: res.height, rotation: 0, xScale: 1, halign: dir > 0 ? 0 : 2, valign: 2 };
        if (lines.length > 1) textEnt.insertionPoint.y = land[1];
        ed.doc.addEntities('Revizyon notu', [
          { type: 'LWPOLYLINE', ...L, flag: 0, constantWidth: 0, vertices: [tip, elbow, land].map(([x, y]) => ({ x, y, bulge: 0 })) },
          { type: 'SOLID', ...L, corner1: { x: tip[0], y: tip[1] }, corner2: { x: p1[0], y: p1[1] }, corner3: { x: p2[0], y: p2[1] }, corner4: { x: p2[0], y: p2[1] }, extrusionDirection: { x: 0, y: 0, z: 1 } },
          textEnt,
        ]);
        ed.app.textHeight = res.height;
        ed.finishTool('Not eklendi');
      },
      preview(ctx, r, c) { if (t.pts.length) linePath(ctx, r, [...t.pts, c]); },
    };
    return t;
  },

  move: (ed) => transformTool(ed, false),
  copy: (ed) => transformTool(ed, true),

  rotate: (ed) => {
    const ids = [...ed.sel];
    const t = {
      prompt: 'DÖNDÜR — Dönme merkezi (baz nokta)', pts: [], skipSnapIds: new Set(),
      base: () => t.pts[0],
      apply(angle) {
        const [bx, by] = t.pts[0];
        const m = mul(translate(bx, by), mul(rotate(angle), translate(-bx, -by)));
        ed.doc.transformIds(`Döndür ${fmt(deg(angle), 2)}°`, ids, m);
        ed.selectionChanged();
        ed.finishTool(`${ids.length} nesne ${fmt((angle * 180) / Math.PI, 2)}° döndürüldü`);
      },
      onPoint(p) {
        if (!t.pts.length) { t.pts.push(p); ed.setPrompt('DÖNDÜR — Açı (derece) yazın veya nokta tıklayın'); return; }
        t.apply(Math.atan2(p[1] - t.pts[0][1], p[0] - t.pts[0][0]));
      },
      onValue(s) { if (t.pts.length && /^-?[\d.]+$/.test(s)) { t.apply((+s * Math.PI) / 180); return true; } return false; },
      preview(ctx, r, c) {
        if (!t.pts.length) return;
        const [bx, by] = t.pts[0];
        const a = Math.atan2(c[1] - by, c[0] - bx);
        linePath(ctx, r, [t.pts[0], c]);
        previewPrims(ctx, r, ed, ids, mul(translate(bx, by), mul(rotate(a), translate(-bx, -by))));
        label(ctx, r, c, `${fmt(deg(a), 2)}°`);
      },
    };
    return t;
  },

  dist: (ed) => {
    const t = {
      prompt: 'ÖLÇ — Birinci nokta', pts: [],
      base: () => t.pts[0],
      onPoint(p) {
        if (!t.pts.length) { t.pts.push(p); ed.setPrompt('ÖLÇ — İkinci nokta'); return; }
        const a = t.pts[0], dx = p[0] - a[0], dy = p[1] - a[1], d = Math.hypot(dx, dy);
        const u = ed.unitName();
        const lbl = `Mesafe: ${fmt(d)} ${u}\nΔX: ${fmt(dx)}  ΔY: ${fmt(dy)}\nAçı: ${fmt(deg(Math.atan2(dy, dx)), 2)}°`;
        ed.measure = { pts: [a, p], label: lbl, at: p };
        ed.app.message(lbl.replace(/\n/g, '  |  '));
        ed.finishTool();
      },
      preview(ctx, r, c) { if (t.pts.length) { linePath(ctx, r, [t.pts[0], c]); lenLabel(ctx, r, t.pts[0], c, ed); } },
    };
    return t;
  },

  area: (ed) => {
    // seçili kapalı nesne varsa doğrudan alanı hesapla
    if (ed.sel.size) {
      let A = 0, P = 0, n = 0;
      for (const id of ed.sel) {
        const e = ed.doc.items.get(id)?.e;
        if (!e) continue;
        if (e.type === 'CIRCLE') { A += Math.PI * e.radius ** 2; P += 2 * Math.PI * e.radius; n++; }
        else if ((e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') && e.vertices?.length > 2) {
          const pts = bulgePts(e.vertices, true); const arr = []; for (let i = 0; i < pts.length; i += 2) arr.push([pts[i], pts[i + 1]]);
          A += polyArea(arr); P += perim(arr, (e.flag & 1) === 1); n++;
        }
      }
      if (n) {
        const u = ed.unitName();
        const msg = `${n} nesne — Alan: ${fmt(A)} ${u}²${u === 'mm' ? ` (${fmt(A / 1e6, 4)} m²)` : u === 'cm' ? ` (${fmt(A / 1e4, 4)} m²)` : ''} | Çevre: ${fmt(P)} ${u}`;
        ed.app.message(msg);
        return { prompt: msg, onPoint() { ed.finishTool(); } };
      }
    }
    const t = {
      prompt: 'ALAN — Köşe noktalarını tıklayın (Enter: hesapla)', pts: [],
      base: () => t.pts.at(-1),
      onPoint(p) { t.pts.push(p); },
      finish() {
        if (t.pts.length < 3) { ed.finishTool('En az 3 nokta gerekli'); return; }
        const A = polyArea(t.pts), P = perim(t.pts, true), u = ed.unitName();
        const lbl = `Alan: ${fmt(A)} ${u}²${u === 'mm' ? `\n= ${fmt(A / 1e6, 4)} m²` : u === 'cm' ? `\n= ${fmt(A / 1e4, 4)} m²` : ''}\nÇevre: ${fmt(P)} ${u}`;
        const cx = t.pts.reduce((s, p) => s + p[0], 0) / t.pts.length, cy = t.pts.reduce((s, p) => s + p[1], 0) / t.pts.length;
        ed.measure = { pts: t.pts, closed: true, label: lbl, at: [cx, cy] };
        ed.finishTool(lbl.replace(/\n/g, '  |  '));
      },
      preview(ctx, r, c) {
        if (!t.pts.length) return;
        const pts = [...t.pts, c];
        ctx.fillStyle = 'rgba(255,176,32,.15)';
        ctx.beginPath(); pts.forEach((p, i) => { const [x, y] = r.toScreen(p[0], p[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.closePath(); ctx.fill(); ctx.stroke();
        if (pts.length >= 3) label(ctx, r, c, `${fmt(polyArea(pts))} ${ed.unitName()}²`);
      },
    };
    return t;
  },
};

function transformTool(ed, copy) {
  const ids = [...ed.sel];
  const name = copy ? 'KOPYALA' : 'TAŞI';
  const t = {
    prompt: `${name} — Baz noktası`, pts: [], skipSnapIds: copy ? null : new Set(ids),
    base: () => t.pts[0],
    onPoint(p) {
      if (!t.pts.length) { t.pts.push(p); ed.setPrompt(`${name} — Hedef nokta (@dx,dy${copy ? '; Enter: bitir' : ''})`); return; }
      const m = translate(p[0] - t.pts[0][0], p[1] - t.pts[0][1]);
      const newIds = ed.doc.transformIds(copy ? 'Kopyala' : 'Taşı', ids, m, copy);
      if (!copy) { ed.selectionChanged(); ed.finishTool(`${ids.length} nesne taşındı`); }
      else ed.app.message(`${newIds.length} nesne kopyalandı`);
    },
    preview(ctx, r, c) {
      if (!t.pts.length) return;
      linePath(ctx, r, [t.pts[0], c]);
      previewPrims(ctx, r, ed, ids, translate(c[0] - t.pts[0][0], c[1] - t.pts[0][1]));
      lenLabel(ctx, r, t.pts[0], c, ed);
    },
  };
  return t;
}

function previewPrims(ctx, r, ed, ids, m) {
  if (ids.length > 3000) return;
  ctx.save(); ctx.strokeStyle = 'rgba(255,176,32,.8)'; ctx.lineWidth = 1;
  const path = new Path2D();
  let budget = 200000;
  for (const id of ids) {
    const it = ed.doc.items.get(id);
    if (!it) continue;
    for (const p of it.prims) {
      const rings = p.t === 'pl' ? [p.pts] : p.t === 'fill' ? p.rings : [];
      for (const rg of rings) {
        for (let i = 0; i < rg.length && budget > 0; i += 2, budget--) {
          const [wx, wy] = apply(m, rg[i], rg[i + 1]); const [x, y] = r.toScreen(wx, wy);
          i ? path.lineTo(x, y) : path.moveTo(x, y);
        }
      }
      if (p.t === 'text') { const [wx, wy] = apply(m, p.x, p.y); const [x, y] = r.toScreen(wx, wy); path.moveTo(x, y); path.lineTo(x + Math.max(4, p.str.length * p.h * 0.6 * r.view.s), y); }
    }
  }
  ctx.stroke(path); ctx.restore();
}

function label(ctx, r, p, s) {
  const [x, y] = r.toScreen(p[0], p[1]);
  ctx.save(); ctx.font = '12px system-ui, sans-serif';
  const w = ctx.measureText(s).width + 10;
  ctx.fillStyle = 'rgba(20,20,28,.85)'; ctx.fillRect(x + 14, y + 10, w, 18);
  ctx.fillStyle = '#ffd27a'; ctx.fillText(s, x + 19, y + 23); ctx.restore();
}
function lenLabel(ctx, r, a, b, ed, pre = '') {
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
  label(ctx, r, b, `${pre}${fmt(d)} ${ed.unitName()}  ∠${fmt(deg(Math.atan2(b[1] - a[1], b[0] - a[0])), 1)}°`);
}

// ---------------- Geometrik yardımcılar ----------------
function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  let t = L ? ((px - ax) * dx + (py - ay) * dy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function distToPolyline(x, y, pts, closed) {
  let d = Infinity;
  if (pts.length === 2) return Math.hypot(x - pts[0], y - pts[1]);
  for (let i = 0; i + 3 < pts.length; i += 2) d = Math.min(d, distToSeg(x, y, pts[i], pts[i + 1], pts[i + 2], pts[i + 3]));
  if (closed && pts.length >= 4) d = Math.min(d, distToSeg(x, y, pts[pts.length - 2], pts[pts.length - 1], pts[0], pts[1]));
  return d;
}
function pointInRing(x, y, r) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function textHit(p, x, y) {
  const c = Math.cos(-p.rot), s = Math.sin(-p.rot);
  const dx = x - p.x, dy = y - p.y;
  const u = dx * c - dy * s, v = dx * s + dy * c;
  const w = p.str.length * p.h * 0.62 * (p.wf || 1);
  const u0 = p.ha === 'center' ? -w / 2 : p.ha === 'right' ? -w : 0;
  const v0 = p.va === 'middle' ? -p.h / 2 : p.va === 'top' ? -p.h : -p.h * 0.25;
  return u >= u0 && u <= u0 + w && v >= v0 && v <= v0 + p.h * 1.25;
}
function segRect(x0, y0, x1, y1, rx0, ry0, rx1, ry1) {
  // Liang–Barsky
  let t0 = 0, t1 = 1;
  const dx = x1 - x0, dy = y1 - y0;
  const p = [-dx, dx, -dy, dy], q = [x0 - rx0, rx1 - x0, y0 - ry0, ry1 - y0];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return false; continue; }
    const t = q[i] / p[i];
    if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}

export { cleanMText, fmt };
