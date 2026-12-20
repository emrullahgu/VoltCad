// Dokunmatik büyüteç — saf (DOM'suz) mantık. Ayrıntı: docs/features/touch-gestures.md
//
// Parmak ekranı örttüğünden kesin nokta seçimi zordur. Büyüteç parmağın altındaki bölgeyi büyütüp parmağın üstünde
// gösterir; imleç (ve OSNAP yakalaması) parmakla birlikte gezer, parmak KALKINCA yakalanan nokta konur
// (WCAG 2.2 2.5.2 İşaretçi iptali: eylem "up" olayında; parmağı tuvalin dışına çıkarıp kaldırmak ya da ikinci parmakla
// dokunmak iptal eder).
//
// İçerik: yerleşim (parmağın üstü, sığmazsa yanı), kaynak dikdörtgeni (drawImage için kırpılmış), oturum durum makinesi.
// Bu modül DOM'a, window'a ya da i18n'e dokunmaz; src/ext/touchgest.js kullanır, tests/touch-gestures.test.js sınar.

/**
 * Varsayılanlar (CSS px). size 120 ≥ 2 × 44 px dokunma hedefi; offset parmak ucu ile büyüteç arası boşluk (parmak
 * yarıçapı ≈ 22 px kabulüyle, VoltCAD seçimi). Değerler kullanıcı denemesiyle ayarlanmalı (doğrulanmalı).
 */
export const LOUPE_DEFAULTS = Object.freeze({
  size: 120,
  zoom: 2.5,
  offset: 32,
  margin: 8,
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);

/**
 * Büyütecin ekran yeri. Tercih parmağın üstüdür; üstte yer yoksa parmağın yanına (ekranın geniş tarafına) geçer.
 * @param {{x:number,y:number,viewW:number,viewH:number,size?:number,offset?:number,margin?:number,insetTop?:number}} o
 * @returns {{left:number, top:number, size:number, side:'above'|'left'|'right'}}
 */
export function loupePlacement(o) {
  const size = fin(o.size, LOUPE_DEFAULTS.size), off = fin(o.offset, LOUPE_DEFAULTS.offset), m = fin(o.margin, LOUPE_DEFAULTS.margin);
  const W = Math.max(0, fin(o.viewW)), H = Math.max(0, fin(o.viewH)), x = fin(o.x), y = fin(o.y);
  const top0 = m + Math.max(0, fin(o.insetTop));
  const maxLeft = Math.max(m, W - size - m), maxTop = Math.max(top0, H - size - m);
  const aboveTop = y - off - size;
  if (aboveTop >= top0) return { left: clamp(x - size / 2, m, maxLeft), top: aboveTop, size, side: 'above' };
  const side = x > W / 2 ? 'left' : 'right';
  const left = side === 'left' ? x - off - size : x + off;
  return { left: clamp(left, m, maxLeft), top: clamp(y - size / 2, top0, maxTop), size, side };
}

/**
 * drawImage kaynak/hedef dikdörtgenleri. (x, y) büyüteç merkezine düşen tuval noktası (CSS px). Kaynak tuval
 * sınırına kırpılır; hedef aynı oranda kaydırılır, böylece merkez her zaman (x, y) kalır.
 * @param {{x:number,y:number,size?:number,zoom?:number,dpr?:number,canvasW:number,canvasH:number}} o canvasW/H CSS px
 * @returns {null | {sx:number,sy:number,sw:number,sh:number,dx:number,dy:number,dw:number,dh:number}} s*: cihaz px, d*: büyüteç CSS px
 */
export function loupeSource(o) {
  const size = fin(o.size, LOUPE_DEFAULTS.size), zoom = Math.max(1e-6, fin(o.zoom, LOUPE_DEFAULTS.zoom)), dpr = Math.max(1e-6, fin(o.dpr, 1));
  const W = Math.max(0, fin(o.canvasW)), H = Math.max(0, fin(o.canvasH));
  const half = size / (2 * zoom);
  const x0 = fin(o.x) - half, y0 = fin(o.y) - half;
  const cx0 = clamp(x0, 0, W), cy0 = clamp(y0, 0, H), cx1 = clamp(x0 + 2 * half, 0, W), cy1 = clamp(y0 + 2 * half, 0, H);
  if (cx1 - cx0 <= 0 || cy1 - cy0 <= 0) return null;
  return {
    sx: cx0 * dpr, sy: cy0 * dpr, sw: (cx1 - cx0) * dpr, sh: (cy1 - cy0) * dpr,
    dx: (cx0 - x0) * zoom, dy: (cy0 - y0) * zoom, dw: (cx1 - cx0) * zoom, dh: (cy1 - cy0) * zoom,
  };
}

/**
 * Büyüteç oturumu. snap(sx, sy) → dünya noktası ([x, y]) ya da null: çağıran editörün imleç/OSNAP hesabını verir.
 * mode 'place': kalkışta nokta konur; 'inspect': yalnız bakılır (araç yokken).
 * bounds: {w, h} — tuval boyutu; kalkış tuval dışındaysa iptal (WCAG 2.5.2).
 */
export function createLoupeSession({ snap, mode = 'place', bounds = null } = {}) {
  const st = { active: false, mode, id: null, sx: 0, sy: 0, point: null };
  const inside = (sx, sy) => !bounds || (sx >= 0 && sy >= 0 && sx <= fin(bounds.w, Infinity) && sy <= fin(bounds.h, Infinity));
  const pick = (sx, sy) => { st.sx = sx; st.sy = sy; const p = snap ? snap(sx, sy) : [sx, sy]; st.point = Array.isArray(p) ? [p[0], p[1]] : null; return st.point; };
  return {
    get state() { return { ...st, point: st.point && [...st.point] }; },
    get active() { return st.active; },
    get id() { return st.id; },
    /** Parmak basılı kalınca (uzun bas) başlar. */
    start(id, sx, sy) { st.active = true; st.id = id; pick(sx, sy); return st.point; },
    /** Parmak gezdikçe imleç ve yakalama güncellenir. */
    move(sx, sy) { if (!st.active) return null; return pick(sx, sy); },
    /** Parmak kalktı: {action:'place', point} | {action:'none'} | {action:'cancel'} */
    end(sx, sy) {
      if (!st.active) return { action: 'none' };
      st.active = false;
      if (!inside(sx, sy)) return { action: 'cancel' };
      const p = pick(sx, sy);
      if (st.mode !== 'place') return { action: 'none' };
      return p ? { action: 'place', point: p } : { action: 'cancel' };
    },
    /** İkinci parmak, pointercancel ya da Esc: nokta konmaz. */
    cancel() { const was = st.active; st.active = false; return { action: was ? 'cancel' : 'none' }; },
  };
}
