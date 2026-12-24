// Büyük çizimde ekran yüzeyi: tam çizim ana iş parçacığını kilitlemez (dilimlere bölünür), seçim ve küçük düzenleme
// bütün çizimi yeniden çizdirmez. Çizimi yapan kod aynıdır (renderer.js drawGen); burada yalnız ZAMANLAMA vardır.
// Ayrıntı: docs/features/perf.md
//
// Üç katman (tuval):
//   base  : çizim (seçili yazılar seçim renginde), seçim çizgisi YOK
//   shown : base + seçim çizgisi — ekrana basılan
//   back  : sürmekte olan dilimli iş buraya çizer; bitince yer değiştirir (yarım çizim hiç görünmez)
// İstek türleri:
//   request()           neden bilinmiyor → base baştan, dilim dilim; o ana kadar eski görüntü durur. Belgenin ızgarasında
//                       biriken değişen kutular (SpatialGrid.takeDirty) hemen o bölgede yamalanır: çizilen/silinen nesne ilk karede görünür
//   requestSelection()  yalnız seçim/kaplama → base aynı kalır, seçim çizgisi yenilenir
// Sonuç güvencesi: iş bitince görüntü tek geçişli çizimle aynı işlemlerin aynı sırayla uygulanmış halidir.

export const HEAVY_ITEMS = 5000;   // bu sayının altında eski yol: her istekte tek geçişte çizim
const SLICE_MS = 40, SLICE_BUSY_MS = 10, SLICE_FIRST_MS = 200; // dilim süresi: boşta / imleç oynarken / ekranda henüz bir şey yokken
const PATCH_RECTS = 24, PATCH_AREA = 0.6, PATCH_ITEMS = 6000;
const REFINE_MS = 180;             // yama sonrası kesin çizime başlama gecikmesi (art arda düzenlemede boşuna başlamaz)
const RESTART_MS = 400;            // iş bu kadar sürdüyse yeni istek onu kesmez, ardından bir daha çizilir (hiç bitmeme önlenir)
const SEL_CHUNK = 4000;            // seçim çizgisinde bir yola giren en çok ilkel
const STASH = 2;                   // sekme / pafta değişiminde saklanan görüntü sayısı

const now = () => performance.now();
const sameView = (a, b) => !!a && !!b && a.cx === b.cx && a.cy === b.cy && a.s === b.s && a.W === b.W && a.H === b.H && a.dpr === b.dpr;

/** Yalnız seçim / kaplama değişti: büyük çizimde tam çizim istenmez */
export const softRequest = (r) => { if (r.requestSelection) r.requestSelection(); else r.request(); };

export class Surface {
  /** r: Renderer; mk(): yeni tuval */
  constructor(r, mk) {
    this.r = r; this.mk = mk;
    this.base = null; this.shown = null; this.back = null; // {c: tuval, view, key}
    this.job = null;      // {gen, kind: 'body'|'sel', slot, view, key, sig, t0, spent}
    this.wantBody = 0;    // 0: yok; >0: bu andan sonra base baştan çizilecek
    this.wantSel = false;
    this.redo = null;     // iş sürerken değişen kutular (iş bitince yeniden yamalanır)
    this.stash = new WeakMap(); this.stashRefs = [];
    this.stats = { body: 0, bodyStart: 0, patch: 0, sel: 0, slices: 0 }; // testler: süre yerine iş sayılır
  }

  key() { const r = this.r; return { doc: r.doc, layout: r.layout || null, grid: r.doc.grid }; }
  sameKey(k) { const r = this.r; return !!k && k.doc === r.doc && k.layout === (r.layout || null) && k.grid === r.doc.grid; }
  viewNow() { const r = this.r, v = r.view; return { cx: v.cx, cy: v.cy, s: v.s, W: r.W, H: r.H, dpr: r.dpr }; }

  slot(old = null) {
    const { width, height } = this.r.canvas;
    const s = old || { c: this.mk(), view: null, key: null };
    if (s.c.width !== width || s.c.height !== height || s.open) { s.c.width = width; s.c.height = height; } // open: yarım kalan iş kırpma/durum bırakmış olabilir
    s.view = null; s.open = false;
    return s;
  }
  ctxOf(slot) { const x = slot.c.getContext('2d'), d = this.r.dpr; x.setTransform(d, 0, 0, d, 0, 0); return x; }

  /** Üzerinde çalışılan (düzenlenen, seçilen) belge: paftada kâğıt alanı */
  target() { return this.r.layout?.paperDoc || this.r.doc; }

  /** Seçimin özeti: [bütün seçim, içinde yazı olanlar] — küme yerinde değiştiği için içerikten */
  selSig() {
    const r = this.r, items = this.target()?.items;
    let n = 0, h = 0, tn = 0, th = 0;
    for (const id of r.selection) {
      const k = Math.imul((id % 4294967296) | 0, 0x9e3779b1), m = (k ^ (k >>> 15)) >>> 0;
      n++; h = (h + m) % 9007199254740881;
      const it = items?.get(id);
      if (it?.prims?.some((p) => p.t === 'text' || (p.t === 'pl' && r.hasLtypeText(p)))) { tn++; th = (th + m) % 9007199254740881; }
    }
    return { all: `${n}:${h}`, text: `${tn}:${th}` };
  }

  /** Neden bilinmeyen istek: base geçersiz */
  invalidate() { this.wantBody = 1; this.wantSel = true; }
  drop() { this.job = null; clearTimeout(this._t); }

  /** Sekme / pafta değişti: önceki görüntü saklanır, yenisininki (varsa) hemen gösterilir; kesin çizim ardından gelir */
  switchKey() {
    const old = this.shown, r = this.r;
    this.job = null;
    if (old?.key && old.view && old.key.doc.grid === old.key.grid) {
      const o = old.key.layout || old.key.doc;
      this.stash.set(o, old); this.stashRefs = this.stashRefs.filter((w) => { const d = w.deref(); return d && d !== o; });
      this.stashRefs.push(new WeakRef(o));
      while (this.stashRefs.length > STASH) { const d = this.stashRefs.shift().deref(); if (d) this.stash.delete(d); }
      this.shown = null;
    }
    const o = r.layout || r.doc, st = this.stash.get(o);
    if (st) { this.stash.delete(o); this.stashRefs = this.stashRefs.filter((w) => w.deref() !== o); }
    if (st && this.sameKey(st.key)) this.shown = st; else if (this.shown) this.shown.view = null;
    if (this.base) this.base.view = null;
    this.invalidate();
  }

  /** Bir kare. full: request() geldi; fast: etkileşim sürüyor (iş yapılmaz, eldeki görüntü dönüştürülür) */
  frame({ full, sel, fast }) {
    const r = this.r;
    if (this.shown?.key && !this.sameKey(this.shown.key)) this.switchKey();
    else if (this.base?.key && !this.sameKey(this.base.key)) { this.base.view = null; this.job = null; this.invalidate(); }
    if (this.job && !this.sameKey(this.job.key)) this.job = null;
    const v = this.viewNow(), baseOk = this.base && sameView(this.base.view, v) && this.base.c.width === r.canvas.width;
    if (sel) this.wantSel = true;
    // ---- değişen kutular (çizilen, silinen, taşınan nesneler)
    const dirty = this.target().grid?.takeDirty?.() || null;
    if (dirty && this.job?.kind === 'body') this.redo = this.redo === 'all' || dirty === 'all' ? 'all' : [...(this.redo || []), ...dirty];
    let patched = false;
    if (dirty && dirty !== 'all' && baseOk && !fast) patched = this.patch(dirty, v);
    if (dirty) full = true; // istek "yalnız seçim" olsa da çizim değişmiş
    if (full) {
      this.wantSel = true;
      if (this.job?.kind === 'body' && sameView(this.job.view, v) && now() - this.job.t0 > RESTART_MS) this.wantBody = now(); // bitsin, sonra yeniden
      else { this.job = null; this.wantBody = patched ? now() + REFINE_MS : 1; }
    }
    if (!baseOk && !(this.job?.kind === 'body' && sameView(this.job.view, v)) && !fast) { if (this.job) { r.lastFullMs = Math.max(r.lastFullMs, this.job.spent); this.job = null; } if (!this.wantBody || this.wantBody > now()) this.wantBody = 1; }
    if (fast) { if (this.job?.kind === 'body' && !sameView(this.job.view, v)) { r.lastFullMs = Math.max(r.lastFullMs, this.job.spent); this.job = null; this.wantBody = 1; } this.present(v); return; }
    // ---- seçim: base geçerliyken
    if (this.wantSel && baseOk && (this.job?.kind !== 'body' || r.selection.size <= SEL_CHUNK)) {
      const sig = this.selSig();
      if (sig.text !== this.base.sig?.text) {
        const boxes = this.textDiff();
        if (!boxes || !this.patch(boxes, v, false)) this.wantBody ||= 1; else { this.wantBody ||= now() + REFINE_MS; patched = true; }
        this.base.sig = { ...sig, near: true };
      }
      if (patched || !this.shown || !sameView(this.shown.view, v) || this.shown.sig !== sig.all) this.startSel(sig, v);
      this.wantSel = false;
    }
    if (!this.job && this.wantBody && this.wantBody <= now()) this.startBody(v);
    if (this.job) this.step(!this.shown?.view ? SLICE_FIRST_MS : r.pointerBusy() ? SLICE_BUSY_MS : SLICE_MS);
    this.present(v);
    if (this.job || this.wantSel) r.schedule();
    else if (this.wantBody) this.later(this.wantBody - now());
  }

  later(ms) { clearTimeout(this._t); this._t = setTimeout(() => this.r.schedule(), Math.max(1, ms)); }

  startBody(v) {
    const r = this.r;
    this.wantBody = 0; this.redo = null; this.stats.bodyStart++;
    const slot = (this.back = this.slot(this.back)), ctx = this.ctxOf(slot);
    const sel = new Set(r.selection);
    slot.open = true;
    this.job = { kind: 'body', slot, view: v, key: this.key(), sig: this.selSig(), selIds: sel, t0: now(), spent: 0, gen: r.bodyGen(ctx, v, { sel }) };
  }

  startSel(sig, v) {
    const r = this.r;
    this.stats.sel++;
    if (this.job?.kind === 'sel') this.job = null; // eski seçimin işi: sonucu geçersiz
    const small = r.selection.size <= SEL_CHUNK;
    let slot;
    if (small || !this.shown || !sameView(this.shown.view, v)) { // hemen: eldeki görüntü zaten bu görünümün değil ya da seçim küçük
      slot = this.slot(this.shown);
    } else slot = (this.back = this.slot(this.back));
    const x = slot.c.getContext('2d');
    x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'copy'; x.drawImage(this.base.c, 0, 0); x.globalCompositeOperation = 'source-over';
    const gen = r.selectionGen(this.ctxOf(slot), v, SEL_CHUNK);
    if (slot !== this.back) { this.shown = slot; this.finishSel(slot, sig.all, v, gen, small); return; }
    this.job = { kind: 'sel', slot, view: v, key: this.key(), sig, t0: now(), spent: 0, gen };
  }
  finishSel(slot, all, v, gen, small) {
    slot.view = v; slot.key = this.key(); slot.sig = all;
    if (small) { gen.next(); while (!gen.next(Infinity).done); return; }
    this.job = { kind: 'sel', slot, view: v, key: slot.key, sig: { all }, t0: now(), spent: 0, gen };
  }

  step(ms) {
    const j = this.job, t = now();
    this.stats.slices++;
    let q;
    do q = j.gen.next(t + ms); while (!q.done && now() < t + ms);
    j.spent += now() - t;
    if (!q.done) return;
    this.job = null;
    j.slot.open = false;
    if (j.kind === 'body') {
      this.stats.body++;
      this.r.lastFullMs = j.spent;
      const old = this.base;
      this.base = Object.assign(j.slot, { view: j.view, key: j.key, sig: j.sig, selIds: j.selIds });
      this.back = old;
      if (this.redo) { // iş sürerken değişenler: önce yama, sonra yeniden kesin çizim
        const d = this.redo; this.redo = null;
        if (d === 'all' || !this.patch(d, j.view)) this.wantBody = 1; else this.wantBody = now() + REFINE_MS;
      }
      this.startSel(this.selSig(), j.view);
      this.wantSel = true; // iş sürerken seçim değiştiyse sonraki karede farkı görülür
      return;
    }
    Object.assign(j.slot, { view: j.view, key: j.key, sig: j.sig.all });
    if (j.slot === this.back) { this.back = this.shown; this.shown = j.slot; }
  }

  /** Seçimi değişen yazılı nesnelerin kutuları (çoksa null) */
  textDiff() {
    const r = this.r, items = this.target()?.items, was = this.base.selIds || new Set(), out = [];
    const add = (id) => { const it = items?.get(id); if (it?.bbox && it.prims.some((p) => p.t === 'text' || (p.t === 'pl' && r.hasLtypeText(p)))) out.push(it.bbox); };
    for (const id of r.selection) if (!was.has(id)) { add(id); if (out.length > PATCH_RECTS) return null; }
    for (const id of was) if (!r.selection.has(id)) { add(id); if (out.length > PATCH_RECTS) return null; }
    this.base.selIds = new Set(r.selection);
    return out;
  }

  /** Dünya kutularının ekrandaki bölgelerini base üzerinde yeniden çizer; bölge ya da aday çoksa false (iş baştan çizer) */
  patch(boxes, v) {
    const r = this.r;
    if (r.layout) return false; // pafta: pencere kırpmaları nedeniyle baştan
    let rects = [];
    for (const b of boxes) {
      const pad = 4 + r.patchPad();
      const x0 = Math.floor((b[0] - v.cx) * v.s + v.W / 2 - pad), x1 = Math.ceil((b[2] - v.cx) * v.s + v.W / 2 + pad);
      const y0 = Math.floor(v.H / 2 - (b[3] - v.cy) * v.s - pad), y1 = Math.ceil(v.H / 2 - (b[1] - v.cy) * v.s + pad);
      const q = [Math.max(0, x0), Math.max(0, y0), Math.min(v.W, x1), Math.min(v.H, y1)];
      if (q[2] > q[0] && q[3] > q[1]) rects.push(q);
      if (rects.length > PATCH_RECTS) rects = [rects.reduce((u, a) => [Math.min(u[0], a[0]), Math.min(u[1], a[1]), Math.max(u[2], a[2]), Math.max(u[3], a[3])])];
    }
    if (!rects.length) return true; // görünümün dışında
    if (rects.reduce((s, q) => s + (q[2] - q[0]) * (q[3] - q[1]), 0) > PATCH_AREA * v.W * v.H) return false;
    let n = 0;
    for (const q of rects) { n += r.countIn(q, v); if (n > PATCH_ITEMS) return false; }
    const ctx = this.ctxOf(this.base);
    for (const q of rects) {
      ctx.save(); ctx.beginPath(); ctx.rect(q[0], q[1], q[2] - q[0], q[3] - q[1]); ctx.clip(); // tuval pikseline hizalı
      const g = r.bodyGen(ctx, v, { q }); g.next(); while (!g.next(Infinity).done);
      ctx.restore();
    }
    this.stats.patch++;
    return true;
  }

  /** Eldeki görüntüyü ekrana basar; görünüm değiştiyse kaydırıp ölçekler */
  present(v) {
    const r = this.r, ctx = r.ctx, S = this.shown;
    r.cacheView = v;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (S?.view && sameView(S.view, v) && S.c.width === r.canvas.width) { ctx.drawImage(S.c, 0, 0); return; }
    ctx.fillStyle = r.backColor(); ctx.fillRect(0, 0, r.canvas.width, r.canvas.height);
    if (!S?.view || !(v.s > 0) || !(S.view.s > 0)) return;
    // görüntüdeki (x, y) → dünya → yeni görünüm (tuval boyu değişmiş olabilir)
    const o = S.view, k = v.s / o.s, d = v.dpr;
    const ox = v.W / 2 + (o.cx - v.cx) * v.s - (o.W / 2) * k, oy = v.H / 2 - (o.cy - v.cy) * v.s - (o.H / 2) * k;
    ctx.setTransform((k * d) / o.dpr, 0, 0, (k * d) / o.dpr, ox * d, oy * d);
    ctx.drawImage(S.c, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Bekleyen bütün işi bitirir (ekran görüntüsü, test) */
  finish() {
    let k = 0;
    while ((this.job || this.wantBody || this.wantSel) && k++ < 1e6) { if (this.wantBody) this.wantBody = 1; this.frame({ full: false, sel: false, fast: false }); }
  }
}
