// SHX (derlenmiş AutoCAD şekil / yazı tipi) ayrıştırıcısı ve şekil yorumlayıcısı — saf mantık, DOM yok, içe aktarma yok
// (işçi, düğüm testleri ve tuval kodu güvenle kullanır). Ayrıntı: docs/features/shx-fonts.md
//
// Desteklenen dosya türleri (imza, 0x1A baytına kadar ASCII):
//   "AutoCAD-86 shapes 1.0" / "1.1"  normal şekil / yazı tipi dosyası (txt, simplex, romans …)
//     u16 ilk no, u16 son no, u16 adet; adet × {u16 şekil no, u16 tanım uzunluğu}; ardından tanımlar sırayla.
//   "AutoCAD-86 unifont 1.0"         Unicode yazı tipi
//     u32 adet (yazı tipi bilgisi dâhil), u16 bilgi uzunluğu, bilgi (ad\0, above, below, modes, encoding, type, 0);
//     ardından (adet − 1) × {u16 kod, u16 uzunluk, tanım}.
//   "AutoCAD-86 bigfont 1.0"         büyük yazı tipi (çift baytlı Asya karakterleri)
//     u16 kayıt uzunluğu, u16 adet, u16 aralık sayısı; aralık × {u16 baş, u16 son} (öncü bayt aralıkları);
//     adet × {u16 kod, u16 uzunluk, u32 dosya ofseti} (boş girdiler 0); kod 0 yazı tipi bilgisidir
//     (ad\0, yükseklik, 0, modes, genişlik, 0).
// Her tanım: ad (\0 ile biten) + şekil belirtim baytları (0 ile biter). Tamsayılar küçük-endian; belirtim içindeki
// iki baytlık değerler (7 alt şekil no'su, 11 yarıçap) yüksek bayt önce.
//
// Belirtim baytları (AutoCAD Customization Guide, "Shape Descriptions"):
//   0xLD vektör (L uzunluk 1–15, D 16 yönden biri) · 0 son · 1 kalem indir · 2 kalem kaldır · 3 böl · 4 çarp ·
//   5 konumu sakla · 6 konumu geri al · 7 alt şekil · 8 (dx,dy) · 9 (dx,dy)… (0,0) · 10 sekizlik yay (r, ±0SC) ·
//   11 kesirli yay (baş, son, r yüksek, r düşük, ±0SC) · 12 şişkinlikli yay (dx, dy, şişkinlik) · 13 çoklu şişkinlikli
//   yay (… (0,0)) · 14 sonraki komut yalnız dikey yazıda.
// Güvenlik (§6): girdi güvenilmez kabul edilir — boyut, şekil sayısı, adım, nokta ve alt şekil derinliği sınırlıdır;
// bozuk dosya ShxError fırlatır, bozuk tanım yarıda kesilir (sonsuz döngü / yığın taşması yok).

export const SHX_LIMITS = Object.freeze({ maxBytes: 16 << 20, maxShapes: 70000, maxSteps: 200000, maxPoints: 60000, maxDepth: 10, maxStack: 32 });

/** decodeShape önbelleğinde yazı tipi başına tutulan en çok nokta (≈ 2M nokta, birkaç on MB) */
export const SHX_CACHE_POINTS = 2000000;

export class ShxError extends Error {
  constructor(code, message) { super(message || code); this.code = code; this.name = 'ShxError'; }
}

// 16 standart yön (0 → doğu, saat yönünün tersine 22,5° adımlarla; uzunluklar kutu noktalarıdır, birim çember değil)
const DIRS = [[1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [-0.5, 1], [-1, 1], [-1, 0.5], [-1, 0], [-1, -0.5], [-1, -1], [-0.5, -1], [0, -1], [0.5, -1], [1, -1], [1, -0.5]];
const D2R = Math.PI / 180;
const ARC_STEP = 15 * D2R; // yay örnekleme adımı (yazı boyunda yeterince düzgün)

function toU8(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new ShxError('NOT_SHX', 'bytes expected');
}
const s8 = (b) => (b & 0x80 ? b - 256 : b);

/** İmza satırı: {kind: 'shapes'|'unifont'|'bigfont', version, start (verinin başladığı ofset)} ya da null */
export function shxSignature(bytes) {
  const u = toU8(bytes);
  const n = Math.min(u.length, 48);
  let end = -1, txt = '';
  for (let i = 0; i < n; i++) {
    if (u[i] === 0x1a) { end = i; break; }
    if (u[i] > 0x7e || (u[i] < 0x20 && u[i] !== 13 && u[i] !== 10)) return null;
    txt += String.fromCharCode(u[i]);
  }
  if (end < 0) return null;
  const m = /^AutoCAD-86 (shapes|unifont|bigfont) (\d+\.\d+)/i.exec(txt.trim());
  return m ? { kind: m[1].toLowerCase(), version: m[2], start: end + 1 } : null;
}

const NAME_MAX = 255;

/** Tanım baytı dizisi → {name, spec} (ad \0 ile biter; adsız tanımda ad boş) */
function splitDef(def) {
  let z = def.indexOf(0);
  if (z < 0) z = -1;
  // Ad uzunluğu sınırlı: hasım dosyada aynı uzun (sıfırsız) baytlara işaret eden binlerce dizin girdisi her seferinde
  // 64 KB'lık dize kurdurmasın. Gerçek şekil adları kısadır (AutoCAD birkaç on karakter).
  let name = '';
  for (let i = 0, n = Math.min(z, NAME_MAX); i < n; i++) name += String.fromCharCode(def[i]);
  return { name, spec: def.subarray(z + 1) };
}

/**
 * SHX baytlarını ayrıştırır. Dönüş (yazı tipi nesnesi):
 *   {kind, version, name, above, below, modes, encoding, width, ranges, defs: Map(kod → belirtim baytları),
 *    names: Map(kod → şekil adı), isFont, cache: Map}
 * above: büyük harf yüksekliği (yazı yüksekliği bu değere ölçeklenir); below: alt uzantı.
 */
export function parseShx(input, opts = {}) {
  const L = { ...SHX_LIMITS, ...opts };
  const src = toU8(input);
  if (src.length > L.maxBytes) throw new ShxError('TOO_LARGE', 'file too large');
  // Girdi bir kez kopyalanır; tanımlar bu kopyanın alt görünümleri (subarray) olarak saklanır. Tanım başına kopya
  // yapılmaz: büyük yazı tipi dizininde girdiler aynı baytlara işaret edebilir (65535 × 64 KB ≈ 4 GB bellek saldırısı).
  // Tutulan bellek her durumda dosya boyutuyla sınırlıdır; çağıranın tamponu sonradan değişse de yazı tipi etkilenmez.
  const u = Uint8Array.prototype.slice.call(src); // Buffer.slice görünüm döndürür; her zaman gerçek kopya
  const sig = shxSignature(u);
  if (!sig) throw new ShxError('NOT_SHX', 'not an SHX file');
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  let p = sig.start;
  const need = (n) => { if (p + n > u.length) throw new ShxError('TRUNCATED', 'truncated SHX file'); };
  const u16 = () => { need(2); const v = dv.getUint16(p, true); p += 2; return v; };
  const u32 = () => { need(4); const v = dv.getUint32(p, true); p += 4; return v; };
  const font = { kind: sig.kind, version: sig.version, name: '', above: 0, below: 0, modes: 0, encoding: 0, width: 0, ranges: [], defs: new Map(), names: new Map(), isFont: false, cache: new Map() };
  const put = (code, def, split) => {
    const { name, spec } = split || splitDef(def);
    if (code === 0) return info(name, spec);
    if (font.defs.size >= L.maxShapes) throw new ShxError('TOO_MANY', 'too many shapes');
    font.defs.set(code, spec); // görünüm, kopya değil (yukarıdaki not)
    if (name) font.names.set(code, name);
  };
  const info = (name, spec) => {
    font.name = name; font.isFont = true;
    if (sig.kind === 'bigfont') { font.above = spec[0] || 0; font.below = 0; font.modes = spec[2] || 0; font.width = spec[3] || 0; }
    else { font.above = spec[0] || 0; font.below = spec[1] || 0; font.modes = spec[2] || 0; if (sig.kind === 'unifont') font.encoding = spec[3] || 0; }
  };
  if (sig.kind === 'shapes') {
    u16(); u16(); // ilk / son şekil no (bilgi amaçlı)
    const n = u16();
    if (n > L.maxShapes) throw new ShxError('TOO_MANY', 'too many shapes');
    const idx = [];
    for (let i = 0; i < n; i++) idx.push([u16(), u16()]);
    for (const [code, len] of idx) { need(len); put(code, u.subarray(p, p + len)); p += len; }
  } else if (sig.kind === 'unifont') {
    const n = u32();
    if (n > L.maxShapes + 1) throw new ShxError('TOO_MANY', 'too many shapes');
    const il = u16();
    need(il); put(0, u.subarray(p, p + il)); p += il;
    for (let i = 1; i < n && p < u.length; i++) {
      const code = u16(), len = u16();
      need(len); put(code, u.subarray(p, p + len)); p += len;
    }
  } else {
    u16(); // kayıt uzunluğu
    const n = u16(), nr = u16();
    if (n > L.maxShapes) throw new ShxError('TOO_MANY', 'too many shapes');
    for (let i = 0; i < nr; i++) font.ranges.push([u16(), u16()]);
    const idx = [];
    for (let i = 0; i < n; i++) { const code = u16(), len = u16(), off = u32(); if (len) idx.push([code, len, off]); }
    const seen = new Map(); // aynı (ofset, uzunluk) tanımı bir kez ayrıştırılır (örtüşen dizin girdileri)
    for (const [code, len, off] of idx) {
      if (off + len > u.length) throw new ShxError('TRUNCATED', 'truncated SHX file');
      const k = off * 65536 + len;
      let sp = seen.get(k);
      if (!sp) { sp = splitDef(u.subarray(off, off + len)); seen.set(k, sp); }
      put(code, null, sp);
    }
  }
  if (!font.above) font.above = 1; // yazı tipi bilgisi yok: şekil dosyası (birim ölçek)
  return font;
}

/** Bir sonraki komutun bayt uzunluğu (14 koşullu komutu atlamak için) */
function cmdLength(font, spec, i0) {
  let i = i0;
  while (spec[i] === 14) i++; // ardışık 14'ler (Ü7 fuzz: özyineleme 64 KB'lık 14 dizisinde yığını taşırıyordu)
  return i - i0 + plainLength(font, spec, i);
}
function plainLength(font, spec, i) {
  const b = spec[i];
  if (b === undefined) return 0;
  if (b >= 0x10) return 1;
  switch (b) {
    case 3: case 4: return 2;
    case 7: if (font.kind === 'unifont') return 3; return spec[i + 1] === 0 && font.kind === 'bigfont' ? 8 : 2;
    case 8: return 3;
    case 9: { let j = i + 1; while (j + 1 < spec.length && (spec[j] || spec[j + 1])) j += 2; return j + 2 - i; }
    case 10: return 3;
    case 11: return 6;
    case 12: return 4;
    case 13: { let j = i + 1; while (j + 1 < spec.length && (spec[j] || spec[j + 1])) j += 3; return j + 2 - i; }
    default: return 1;
  }
}

/**
 * Şekil kodunu çizgilere çevirir: {paths: [[x0,y0,x1,y1,…]], adv: [dx, dy]} (yazı tipi birimleri; kalem sonu = ilerleme)
 * ya da tanım yoksa null. Sonuç yazı tipi nesnesinde önbelleklenir. opts.vertical: dikey yazı (14 komutları çalışır).
 * opts.resolve(kod) → başka yazı tipinden alt şekil (ör. büyük yazı tipi ana yazı tipinin şekline başvurursa).
 */
export function decodeShape(font, code, opts = {}) {
  if (font.glyphFn) return font.glyphFn(code);
  const key = opts.vertical ? -code - 1 : code;
  if (font.cache.has(key)) return font.cache.get(key);
  const spec = font.defs.get(code);
  if (!spec) return null;
  const L = { ...SHX_LIMITS, ...(opts.limits || {}) };
  const st = { x: 0, y: 0, pen: true, scale: 1, stack: [], paths: [], cur: null, steps: 0, points: 0, L };
  try { run(font, spec, st, 0, opts); } catch (e) { if (!(e instanceof ShxError)) throw e; /* sınır aşıldı: o ana kadar çizilen korunur */ }
  endPath(st);
  const g = { paths: st.paths, adv: [st.x, st.y] };
  // Önbellek bütçesi: glif sayısı ve toplam nokta sınırlı (hasım yazı tipi + çok sayıda farklı karakter belleği şişirmesin)
  const pts = st.points;
  if (font.cache.size < 20000 && (font.cachePts || 0) + pts <= SHX_CACHE_POINTS) { font.cache.set(key, g); font.cachePts = (font.cachePts || 0) + pts; }
  return g;
}

function endPath(st) { if (st.cur && st.cur.length >= 4) st.paths.push(st.cur); st.cur = null; }
function addPt(st, x, y) {
  if (++st.points > st.L.maxPoints) throw new ShxError('LIMIT', 'too many points');
  if (!st.cur) st.cur = [st.x, st.y];
  st.cur.push(x, y);
}
function moveTo(st, x, y) {
  if (st.pen) addPt(st, x, y);
  st.x = x; st.y = y;
}
function arcPoints(st, cx, cy, r, a0, sweep) {
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / ARC_STEP));
  for (let k = 1; k <= n; k++) {
    const a = a0 + (sweep * k) / n;
    moveTo(st, cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
}
function bulgeArc(st, dx, dy, bulge) {
  const x1 = st.x + dx, y1 = st.y + dy;
  if (!bulge) return moveTo(st, x1, y1);
  const b = bulge / 127; // tan(θ/4) = 2h/D
  const theta = 4 * Math.atan(b);
  const d = Math.hypot(dx, dy);
  if (!(d > 0)) return;
  const r = (d * (1 + b * b)) / (4 * Math.abs(b));
  // merkez: kirişin ortasından sola (b > 0, saat yönünün tersi) uzaklık
  const mx = st.x + dx / 2, my = st.y + dy / 2;
  const h = r - Math.abs(b) * d / 2;
  const sgn = b > 0 ? 1 : -1;
  const cx = mx - (sgn * h * dy) / d, cy = my + (sgn * h * dx) / d;
  const a0 = Math.atan2(st.y - cy, st.x - cx);
  const n = Math.max(1, Math.ceil(Math.abs(theta) / ARC_STEP));
  for (let k = 1; k < n; k++) { const a = a0 + (theta * k) / n; moveTo(st, cx + r * Math.cos(a), cy + r * Math.sin(a)); }
  moveTo(st, x1, y1); // uç nokta tam (yuvarlama birikmesin)
}

function run(font, spec, st, depth, opts) {
  let i = 0;
  const L = st.L;
  const sub = (code, tx = null) => {
    if (depth + 1 > L.maxDepth) throw new ShxError('LIMIT', 'subshape too deep');
    let f = font, s = font.defs.get(code);
    if (!s && opts.resolve) { const r = opts.resolve(code); if (r) { f = r.font; s = r.font.defs?.get(r.code); } }
    if (!s) return;
    if (tx) {
      // genişletilmiş büyük yazı tipi alt şekli: (x0, y0) kayması ve yükseklik ölçeği
      const save = st.scale;
      moveTo(st, st.x + tx.x * st.scale, st.y + tx.y * st.scale);
      if (tx.h && f.above) st.scale = (st.scale * tx.h) / f.above;
      run(f, s, st, depth + 1, opts);
      st.scale = save;
    } else run(f, s, st, depth + 1, opts);
  };
  while (i < spec.length) {
    if (++st.steps > L.maxSteps) throw new ShxError('LIMIT', 'too many steps');
    const b = spec[i++];
    if (b >= 0x10) {
      const len = b >> 4, d = DIRS[b & 15];
      moveTo(st, st.x + d[0] * len * st.scale, st.y + d[1] * len * st.scale);
      continue;
    }
    switch (b) {
      case 0: return;
      case 1: st.pen = true; break;
      case 2: st.pen = false; endPath(st); break;
      case 3: { const v = spec[i++]; if (v) st.scale /= v; break; }
      case 4: { const v = spec[i++]; if (v) st.scale *= v; break; }
      case 5: if (st.stack.length < L.maxStack) st.stack.push([st.x, st.y]); break;
      case 6: { const q = st.stack.pop(); if (q) { endPath(st); st.x = q[0]; st.y = q[1]; } break; }
      case 7: {
        if (font.kind === 'unifont') { const c = ((spec[i] << 8) | spec[i + 1]) >>> 0; i += 2; sub(c); }
        else if (font.kind === 'bigfont' && spec[i] === 0) {
          const c = (spec[i + 1] << 8) | spec[i + 2];
          const tx = { x: s8(spec[i + 3] | 0), y: s8(spec[i + 4] | 0), w: spec[i + 5] | 0, h: spec[i + 6] | 0 };
          i += 7; sub(c, tx);
        } else sub(spec[i++]);
        break;
      }
      case 8: { const dx = s8(spec[i] | 0), dy = s8(spec[i + 1] | 0); i += 2; moveTo(st, st.x + dx * st.scale, st.y + dy * st.scale); break; }
      case 9: {
        while (i + 1 < spec.length) {
          const dx = s8(spec[i]), dy = s8(spec[i + 1]); i += 2;
          if (!dx && !dy) break;
          if (++st.steps > L.maxSteps) throw new ShxError('LIMIT', 'too many steps');
          moveTo(st, st.x + dx * st.scale, st.y + dy * st.scale);
        }
        break;
      }
      case 10: { // sekizlik yay: r, ±0SC (S başlangıç sekizliği, C kapsanan sekizlik sayısı; 0 = tam çember)
        const r = (spec[i] | 0) * st.scale, o = s8(spec[i + 1] | 0); i += 2;
        const cw = o < 0, v = Math.abs(o), s = (v >> 4) & 7, c = (v & 7) || 8;
        const a0 = s * 45 * D2R, sweep = (cw ? -c : c) * 45 * D2R;
        const cx = st.x - r * Math.cos(a0), cy = st.y - r * Math.sin(a0);
        arcPoints(st, cx, cy, r, a0, sweep);
        break;
      }
      case 11: { // kesirli yay: başlangıç / bitiş ofseti (sekizliğin 1/256'sı), r (yüksek, düşük bayt), ±0SC
        const so = spec[i] | 0, eo = spec[i + 1] | 0, r = (((spec[i + 2] | 0) << 8) | (spec[i + 3] | 0)) * st.scale, o = s8(spec[i + 4] | 0);
        i += 5;
        const cw = o < 0, v = Math.abs(o), s = (v >> 4) & 7, c = (v & 7) || 8;
        const dir = cw ? -1 : 1;
        const a0 = (s * 45 + dir * (so * 45) / 256) * D2R;
        const a1 = ((s + dir * (c - 1)) * 45 + dir * ((eo || 256) * 45) / 256) * D2R;
        const cx = st.x - r * Math.cos(a0), cy = st.y - r * Math.sin(a0);
        let sweep = a1 - a0;
        if (dir > 0 && sweep < 0) sweep += 2 * Math.PI;
        if (dir < 0 && sweep > 0) sweep -= 2 * Math.PI;
        arcPoints(st, cx, cy, r, a0, sweep);
        break;
      }
      case 12: { const dx = s8(spec[i] | 0), dy = s8(spec[i + 1] | 0), bu = s8(spec[i + 2] | 0); i += 3; bulgeArc(st, dx * st.scale, dy * st.scale, bu); break; }
      case 13: {
        while (i + 1 < spec.length) {
          const dx = s8(spec[i]), dy = s8(spec[i + 1]);
          if (!dx && !dy) { i += 2; break; }
          const bu = s8(spec[i + 2] | 0); i += 3;
          if (++st.steps > L.maxSteps) throw new ShxError('LIMIT', 'too many steps');
          bulgeArc(st, dx * st.scale, dy * st.scale, bu);
        }
        break;
      }
      case 14: if (!opts.vertical) i += cmdLength(font, spec, i); break;
      default: break; // 15: tanımsız, yok sayılır
    }
  }
}

/** Yazı tipinde bu kod için şekil var mı */
export const hasShape = (font, code) => (font.glyphFn ? !!font.glyphFn(code) : font.defs.has(code));
