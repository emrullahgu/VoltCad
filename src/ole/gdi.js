// Ü2.2 OLE önizleme — WMF/EMF yorumlayıcılarının ortak parçaları: çizim toplayıcı, renk, elips/yay/Bezier, yazı hizası.
// Çıktı öğeleri "aygıt" koordinatındadır (GDI gibi y aşağı; çerçeve dikdörtgeni ayrıca verilir, src/ole/preview.js dünyaya eşler):
//   {k:'pl', pts:[x,y,…], closed, c:'#rrggbb', w}          çizgi (w: kalem kalınlığı, aygıt birimi; 0 = ince)
//   {k:'fill', rings:[[x,y,…],…], c}                       dolgu (çift-tek)
//   {k:'text', x, y, a, em, vOff, s, ha, c, ff, it, adv}   yazı (a: görsel saat yönü tersi açı, rad; em: yazı tipi em yüksekliği;
//                                                          vOff: taban çizgisine em cinsinden aşağı kaydırma; adv: toplam ilerleme ya da 0)
//   {k:'img', o:[x,y], u:[dx,dy], v:[dx,dy], img:{w,h,rgb}} resim (o sol üst köşe; u genişlik, v yükseklik vektörü)

// maxImagePixels: bir metadosyadaki tüm resimlerin çözülmüş piksel toplamı (u2-2-ole-onizleme-fix: küçük kayıtlarla bellek şişirme)
export const DEFAULT_LIMITS = { maxItems: 20000, maxRecords: 500000, maxPoints: 400000, maxImagePixels: 8 << 20 };

/** COLORREF (küçük sonlu 0x00BBGGRR) → '#rrggbb' */
export function colorRef(v) {
  const r = v & 255, g = (v >>> 8) & 255, b = (v >>> 16) & 255;
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
}

/** Sınırlı öğe toplayıcı (çok büyük/bozuk metadosya bellek tüketmesin) */
export class Sink {
  constructor(limits = {}) {
    this.lim = { ...DEFAULT_LIMITS, ...limits };
    this.items = [];
    this.points = 0;
    this.pixels = 0;
    this.truncated = false;
  }
  /** Öğe ya da nokta sınırı doldu mu (yorumlayıcı döngüsü durur) */
  get full() { return this.items.length >= this.lim.maxItems || this.points >= this.lim.maxPoints; }
  /**
   * Resim çözmeden önce: yer varsa çözülebilecek en çok piksel (yoksa 0 ve truncated). Çağıran parseDib'e maxPixels olarak verir.
   */
  imageBudget() {
    const left = this.lim.maxImagePixels - this.pixels;
    if (this.items.length >= this.lim.maxItems || this.points + 4 > this.lim.maxPoints || left < 1) { this.truncated = true; return 0; }
    return Math.min(left, 4 << 20);
  }
  _room(nPts) {
    if (this.items.length >= this.lim.maxItems || this.points + nPts > this.lim.maxPoints) { this.truncated = true; return false; }
    this.points += nPts;
    return true;
  }
  line(pts, closed, c, w = 0) {
    if (pts.length < 4 || !pts.every(Number.isFinite) || !this._room(pts.length / 2)) return;
    this.items.push({ k: 'pl', pts, closed: !!closed, c, w: w > 1 ? w : 0 });
  }
  fill(rings, c) {
    const rr = rings.filter((r) => r.length >= 6 && r.every(Number.isFinite));
    if (!rr.length || !this._room(rr.reduce((n, r) => n + r.length / 2, 0))) return;
    this.items.push({ k: 'fill', rings: rr, c });
  }
  text(t) {
    if (!t.s || !(t.em > 0) || ![t.x, t.y].every(Number.isFinite) || !this._room(1)) return;
    this.items.push({ k: 'text', ...t });
  }
  image(o, u, v, img) {
    if (!img || ![...o, ...u, ...v].every(Number.isFinite) || !this._room(4)) return;
    this.pixels += (img.w * img.h) || 0;
    this.items.push({ k: 'img', o, u, v, img });
  }
  /** Öğelerin sınır kutusu [x0,y0,x1,y1] (boşsa null) */
  extents() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (x, y) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
    for (const it of this.items) {
      if (it.k === 'pl') for (let i = 0; i < it.pts.length; i += 2) add(it.pts[i], it.pts[i + 1]);
      else if (it.k === 'fill') for (const r of it.rings) for (let i = 0; i < r.length; i += 2) add(r[i], r[i + 1]);
      else if (it.k === 'text') add(it.x, it.y);
      else if (it.k === 'img') { add(it.o[0], it.o[1]); add(it.o[0] + it.u[0] + it.v[0], it.o[1] + it.u[1] + it.v[1]); }
    }
    return x0 <= x1 && y0 <= y1 ? [x0, y0, x1, y1] : null;
  }
}

/** Dikdörtgene çizili elips noktaları (mantıksal); n parça */
export function ellipseRing(l, t, r, b, n = 48) {
  const cx = (l + r) / 2, cy = (t + b) / 2, rx = Math.abs(r - l) / 2, ry = Math.abs(b - t) / 2;
  const out = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; out.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a)); }
  return out;
}

/**
 * GDI yayı (Arc/Chord/Pie): sınır dikdörtgeni, başlangıç ve bitiş ışın noktaları; GDI varsayılan yönü saat yönü tersi
 * (y aşağı aygıtta görsel olarak). Dönüş: yay noktaları [x,y,…].
 */
export function arcPoints(l, t, r, b, xs, ys, xe, ye) {
  const cx = (l + r) / 2, cy = (t + b) / 2, rx = Math.abs(r - l) / 2, ry = Math.abs(b - t) / 2;
  if (!(rx > 0 && ry > 0)) return [];
  // y aşağı: görsel saat yönü tersi = açının azalması
  const a0 = Math.atan2((ys - cy) / ry, (xs - cx) / rx);
  let a1 = Math.atan2((ye - cy) / ry, (xe - cx) / rx);
  while (a1 >= a0) a1 -= Math.PI * 2;
  if (a0 - a1 < 1e-9) a1 = a0 - Math.PI * 2;
  const n = Math.max(4, Math.ceil(((a0 - a1) / (Math.PI * 2)) * 64));
  const out = [];
  for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; out.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a)); }
  return out;
}

/** Kübik Bezier düzleştirme: p0 ve [c1, c2, p3] üçlüleri; out'a eklenir (p0 hariç) */
export function bezierTo(out, x0, y0, x1, y1, x2, y2, x3, y3, n = 12) {
  for (let i = 1; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3);
  }
}

/** Yuvarlatılmış dikdörtgen halkası */
export function roundRectRing(l, t, r, b, w, h) {
  const x0 = Math.min(l, r), x1 = Math.max(l, r), y0 = Math.min(t, b), y1 = Math.max(t, b);
  const rx = Math.min(Math.abs(w) / 2, (x1 - x0) / 2), ry = Math.min(Math.abs(h) / 2, (y1 - y0) / 2);
  if (!(rx > 0 && ry > 0)) return [x0, y0, x1, y0, x1, y1, x0, y1];
  const out = [];
  const corner = (cx, cy, a0) => { for (let i = 0; i <= 6; i++) { const a = a0 + (i / 6) * (Math.PI / 2); out.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a)); } };
  corner(x1 - rx, y0 + ry, -Math.PI / 2); corner(x1 - rx, y1 - ry, 0); corner(x0 + rx, y1 - ry, Math.PI / 2); corner(x0 + rx, y0 + ry, Math.PI);
  return out;
}

/** TextAlign bayrakları → {ha, vOff}; vOff taban çizgisine em cinsinden aşağı kaydırma (Arial: çıkıntı 0.905, iniş 0.212) */
export function textAlign(flags) {
  const h = flags & 6, v = flags & 24;
  const ha = h === 6 ? 'center' : h === 2 ? 'right' : 'left';
  const vOff = v === 24 ? 0 : v === 8 ? -0.212 : 0.905;
  return { ha, vOff };
}

/** LOGFONT yüksekliği → em (negatif: karakter yüksekliği = em; pozitif: hücre yüksekliği ≈ 1.117 em) */
export const fontEm = (h) => (h < 0 ? -h : h > 0 ? h / 1.117 : 0);

/** Yazı tipi adı temizliği (yalnız yazdırılabilir; boşsa null) */
export function faceName(s) {
  const t = String(s ?? '').replace(/\0.*$/s, '').trim();
  return /^[\x20-\x7e\u00a0-\uffff]{1,32}$/.test(t) ? t : null;
}

/** Karakter kümesine göre 8 bit metin çözümü (WMF / EMR_EXTTEXTOUTA) */
export function decodeAnsi(bytes, charset = 0) {
  const label = { 162: 'windows-1254', 161: 'windows-1253', 238: 'windows-1250', 204: 'windows-1251', 186: 'windows-1257', 177: 'windows-1255', 178: 'windows-1256' }[charset] || 'windows-1252';
  try { return new TextDecoder(label).decode(bytes); } catch { return String.fromCharCode(...bytes); }
}
