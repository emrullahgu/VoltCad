// Sanal kablolama (P4) + imalat tel listesi (P6) — Dalga 3B "vwire". Saf mantık, DOM yok.
// Arayüz: src/ext/vwire.js (SANALKABLO, TELLISTESI) · Testler: tests/vwire.test.js · Belge: docs/features/vwire.md
// Kaynak plan: docs/arastirma/2026-12-02-dalga-3-plani.md §2.3 "vwire"; SIMARIS/EPLAN araştırması §5.3 P4, P6.
//
// Model (2,5B pano):
//   - Güzergâh grafiği: kablo kanallarının orta çizgileri (src/cabinet.js ductGeometry). Yatay ve dikey kanalların
//     değdiği / kesiştiği yerler kavşaktır; uç uca duran aynı eksenli kanallar birleştirilir. Ray kenarı: aynı rayda,
//     aynı yüzde (üst/alt) duran iki uç arasında kısa köprü teli (≤ jumperMax) kanal dışından ray kenarı boyunca gider.
//   - Uç (pin) erişimi: üst yüzdeki uç yukarıdaki en yakın yatay kanala, alt yüzdeki uç aşağıdakine dik iner (yüzü
//     bilinmeyen uç iki yönü de dener; yatay kanal yoksa yandaki dikey kanala yatay gider). Erişim mesafesi maxReach'i
//     aşarsa ya da kanal yoksa TEL.YOL bulgusu.
//   - En kısa yol: Dijkstra; durum = (düğüm, geliş kenarı), böylece kıvrım ve kanal geçişi payları yol seçimine girer.
//   - Tel boyu L = Σ plan uzunluğu + Σ |z_uç − z_kanal| (2,5B; z_kanal = kanal derinliğinin yarısı)
//                + n_erişim · entry + n_kıvrım · bend + n_geçiş · transition + 2 · endReserve   (→ roundTo'ya yukarı yuvarlanır)
//     Paylar EPLAN sanal kablolama ayarlarındaki fikirle aynıdır (kanal payı, kesit geçişi payı, kıvrım düzeltmesi);
//     değerler proje kabulüdür, standart değeri değildir.
//   - Tel nitelikleri: kesit (şemadaki _wire.cs → potansiyel türüne göre varsayılan), renk (şema → IEC 60204-1:2016
//     md. 13.2.4 önerisi), yüksük (DIN 46228-1/-4; iki tel aynı uçta → ikiz yüksük), uç tipi (yüksük / çıplak / pabuç).
// Standart metni gömülmez; yalnız madde numaraları ve kendi sözlerimizle açıklamalar. Örnek veriler jeneriktir.
import { ductGeometry, terminalPosition, pinSide, plateOrigin } from '../cabinet.js';
import { t, tn, tOut, N_, numLocale } from '../i18n.js';

export const VWIRE_SCHEMA = 'voltcad.vwire/1';
export const LAYER = 'E-PANO-TEL';
export const XKEY = 'vwire';

/** Varsayılan ayarlar (mm) — proje kabulü; arayüzden değiştirilir */
export const DEFAULTS = Object.freeze({
  entry: 15, // uç → kanal girişi / kanaldan çıkış payı (her erişimde)
  bend: 5, // kıvrım (yön değişimi) başına düzeltme
  transition: 2, // kanaldan kanala geçiş başına pay
  endReserve: 20, // uç başına bağlantı payı (soyma, halka, yeniden bağlama)
  maxReach: 200, // uçtan kanal kenarına en büyük erişim
  jumperMax: 30, // ray kenarından köprü teli için en büyük uç aralığı (0: kapalı)
  roundTo: 0, // tel boyu yuvarlama adımı (0: yuvarlama yok; ör. 10 → yukarı 10 mm)
  zMode: '2.5d', // '2.5d': derinlik bacağı eklenir; '2d': yalnız plan
  powerCs: 1.5, // güç devresi varsayılan kesiti (mm²) — cihazın devre kesiti biliniyorsa o kullanılır
  controlCs: 0.75, // kumanda devresi varsayılan kesiti (mm²)
  controlColor: 'RD', // AC kumanda devresi rengi (IEC 60204-1 md. 13.2.4: kırmızı); DC kumanda mavi
  conductor: 'esnek', // 'esnek' (sınıf 5/6 → yüksük) | 'tek' (sınıf 1/2 → çıplak uç)
  lugFrom: 25, // bu kesitten (mm²) itibaren uç tipi pabuç
  location: '', // boş değilse yalnız bu konum (+) özelliğindeki şema işlevleri
});
export const REFS = {
  color: t('IEC 60204-1:2016 md. 13.2.2 (PE yeşil-sarı), 13.2.3 (N açık mavi), 13.2.4 (önerilen renkler: güç siyah, AC kumanda kırmızı, DC kumanda mavi, dış kaynaklı kilitleme turuncu)'),
  ferrule: t('DIN 46228-1 (yalıtımsız yüksük) ve DIN 46228-4 (yalıtımlı yüksük; renk kodu)'),
  pins: t('IEC 60947-1 Ek L (uç işaretleme)'),
  route: t('Güzergâh: kanal orta çizgisi grafiğinde Dijkstra en kısa yolu (jenerik VoltCAD yöntemi)'),
};
/** Bulgu kodları */
export const CODES = {
  YOL: { code: 'TEL.YOL', severity: 'warning', title: t('Uç bir kablo kanalına ulaşamıyor ya da kanallar arasında yol yok'), fix: t('Uca yakın kanal ekleyin, maxReach değerini büyütün ya da cihazı kanala yaklaştırın'), fixCmd: 'SANALKABLO' },
  UC: { code: 'TEL.UC', severity: 'warning', title: t('Bir uca ikiden çok tel bağlanıyor (ikiz yüksük en çok iki tel alır)'), fix: t('Ara klemens, köprü tarağı ya da dağıtım bloğu kullanın; ya da bağlantıyı zincirleyin'), fixCmd: 'SANALKABLO' },
  YERSIZ: { code: 'TEL.YERSIZ', severity: 'info', title: t('Şema bağlantısının cihazı pano yerleşiminde yok'), fix: t('Cihazı pano yerleşimine ekleyin (PANOYERLESIM → ek cihaz) ya da DT\'yi eşleyin'), fixCmd: 'PANOYERLESIM' },
};

/** DIN 46228-4 yalıtımlı yüksük: kesit (mm²) → [renk (DIN renk kodu), tipik kovan boyu mm] — tipik değerler, üretici verisiyle doğrulayın */
export const FERRULES = {
  0.5: [N_('beyaz'), 8], 0.75: [N_('gri'), 8], 1: [N_('kırmızı'), 8], 1.5: [N_('siyah'), 8], 2.5: [N_('mavi'), 8], 4: [N_('gri'), 10], 6: [N_('sarı'), 12],
  10: [N_('kırmızı'), 12], 16: [N_('mavi'), 12], 25: [N_('sarı'), 16], 35: [N_('kırmızı'), 16], 50: [N_('mavi'), 20],
};
/** Renk kodu → ACI (kaplama çizimi; siyah koyu zeminde görünsün diye gri) */
export const ACI = { BK: 8, BN: 34, RD: 1, OG: 30, YE: 2, GN: 3, BU: 5, VT: 6, GY: 9, WH: 7, PK: 221, TQ: 4, GNYE: 92 };
// Türkçe renk adları veri olarak kalır (N_ ile işaretli); gösterimde/çıktıda tOut ile çevrilir
const COLOR_TR = { BK: N_('siyah'), BN: N_('kahverengi'), RD: N_('kırmızı'), OG: N_('turuncu'), YE: N_('sarı'), GN: N_('yeşil'), BU: N_('mavi'), VT: N_('mor'), GY: N_('gri'), WH: N_('beyaz'), PK: N_('pembe'), TQ: N_('turkuaz'), GNYE: N_('yeşil-sarı') };

const EPS = 1e-6;
const num = (v, d = NaN) => (v === '' || v == null || isNaN(+v) ? d : +v);
const r1 = (v) => Math.round(v * 10) / 10;
const fmt = (v, d = 1) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(), { maximumFractionDigits: d }));

/** Ayarları doğrular ve tamamlar (bilinmeyen alanlar atılır) */
export function normalizeSettings(o = {}) {
  const s = { ...DEFAULTS };
  const src = o && typeof o === 'object' ? o : {};
  for (const k of ['entry', 'bend', 'transition', 'endReserve', 'maxReach', 'jumperMax', 'roundTo', 'powerCs', 'controlCs', 'lugFrom']) {
    const v = num(src[k]);
    if (isFinite(v) && v >= 0 && v <= 1e5) s[k] = v;
  }
  if (src.zMode === '2d' || src.zMode === '2.5d') s.zMode = src.zMode;
  if (src.conductor === 'tek' || src.conductor === 'esnek') s.conductor = src.conductor;
  if (typeof src.controlColor === 'string' && /^[A-Z]{2,4}$/i.test(src.controlColor.trim())) s.controlColor = src.controlColor.trim().toUpperCase();
  if (typeof src.location === 'string') s.location = src.location.trim().slice(0, 40);
  return s;
}

// ---------------------------------------------------------------- küçük öncelikli kuyruk

class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(k, v) {
    const a = this.a; a.push([k, v]);
    let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= k) break; a[i] = a[p]; i = p; }
    a[i] = [k, v];
  }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < (m === i ? last[0] : a[m][0])) m = l;
        if (r < a.length && a[r][0] < (m === i ? last[0] : a[m][0])) m = r;
        if (m === i) break;
        a[i] = a[m]; i = m;
      }
      a[i] = last;
    }
    return top;
  }
}

// ---------------------------------------------------------------- güzergâh grafiği

/**
 * Kanal orta çizgilerinden güzergâh grafiği.
 * @param {object[]} ducts ductGeometry çıktısı (ya da aynı biçimde {id, orient, x, y, w, h, x0, y0, x1, y1, depth})
 * @param {{points?: [{duct, x, y}], tol?: number}} o points: kanal üzerinde ek düğümler (uç izdüşümleri)
 * @returns {{nodes: [{x, y}], edges: [{a, b, len, dir:'x'|'y', duct}], adj: number[][], key(x, y), nodeAt(x, y), ducts}}
 */
export function buildRouteGraph(ducts, { points = [], tol = 1 } = {}) {
  const D = (ducts || []).filter((d) => d && (d.orient === 'h' || d.orient === 'v'));
  const pts = new Map(D.map((d) => [d.id, []])); // kanal → eksen üstü koordinatlar
  const span = new Map(D.map((d) => [d.id, d.orient === 'h' ? [Math.min(d.x0, d.x1), Math.max(d.x0, d.x1)] : [Math.min(d.y0, d.y1), Math.max(d.y0, d.y1)]]));
  const axis = (d) => (d.orient === 'h' ? d.y0 : d.x0);
  const extra = []; // kanal dışı birleştirme kenarları [düğüm1, düğüm2, kanal]
  const addPt = (id, t) => { pts.get(id).push(t); const s = span.get(id); if (t < s[0]) s[0] = t; if (t > s[1]) s[1] = t; };
  // kavşaklar: yatay × dikey (dikdörtgenler değiyor ya da kesişiyorsa; orta çizgiler gerekirse uzatılır)
  const hs = D.filter((d) => d.orient === 'h'), vs = D.filter((d) => d.orient === 'v');
  for (const H of hs) for (const V of vs) {
    const yc = axis(H), xc = axis(V);
    const hx0 = Math.min(H.x, H.x + H.w), hx1 = Math.max(H.x, H.x + H.w), vy0 = Math.min(V.y, V.y + V.h), vy1 = Math.max(V.y, V.y + V.h);
    const touchX = hx0 <= V.x + V.w + tol && hx1 >= V.x - tol;
    const touchY = yc >= vy0 - tol - H.h / 2 && yc <= vy1 + tol + H.h / 2;
    if (!touchX || !touchY) continue;
    addPt(H.id, xc); addPt(V.id, yc);
  }
  // aynı eksenli, uç uca kanallar
  for (const list of [hs, vs]) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const A = list[i], B = list[j];
    if (Math.abs(axis(A) - axis(B)) > tol) continue;
    const [a0, a1] = span.get(A.id), [b0, b1] = span.get(B.id);
    const gap = Math.max(b0 - a1, a0 - b1);
    if (gap > tol) continue;
    if (gap <= 0) { const t = Math.max(a0, b0); addPt(A.id, t); addPt(B.id, t); continue; } // örtüşen: ortak noktada bağlan
    const ta = a1 < b0 ? a1 : a0, tb = a1 < b0 ? b0 : b1;
    addPt(A.id, ta); addPt(B.id, tb);
    extra.push([A, ta, B, tb]);
  }
  for (const p of points) if (pts.has(p.duct)) addPt(p.duct, D.find((d) => d.id === p.duct).orient === 'h' ? p.x : p.y);
  const nodes = [], index = new Map(), edges = [], adj = [];
  const key = (x, y) => `${Math.round(x * 1e4)}|${Math.round(y * 1e4)}`;
  const node = (x, y) => {
    const k = key(x, y);
    let i = index.get(k);
    if (i == null) { i = nodes.length; nodes.push({ x, y }); index.set(k, i); adj.push([]); }
    return i;
  };
  const edge = (a, b, dir, duct) => {
    if (a === b) return;
    const len = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y);
    const i = edges.length;
    edges.push({ a, b, len, dir, duct });
    adj[a].push(i); adj[b].push(i);
  };
  const xyOf = (d, t) => (d.orient === 'h' ? [t, axis(d)] : [axis(d), t]);
  for (const d of D) {
    const s = span.get(d.id);
    const list = [...new Set([s[0], s[1], ...pts.get(d.id)].map((t) => Math.round(t * 1e6) / 1e6))].sort((a, b) => a - b);
    let prev = null;
    for (const t of list) {
      const i = node(...xyOf(d, t));
      if (prev != null) edge(prev, i, d.orient === 'h' ? 'x' : 'y', d.id);
      prev = i;
    }
  }
  for (const [A, ta, B, tb] of extra) edge(node(...xyOf(A, ta)), node(...xyOf(B, tb)), A.orient === 'h' ? 'x' : 'y', B.id);
  return { nodes, edges, adj, key, nodeAt: (x, y) => index.get(key(x, y)) ?? null, ducts: D };
}

/**
 * Ucun kanal erişim adayları. Üst yüz → yukarıdaki en yakın yatay kanal; alt yüz → aşağıdaki; yüz bilinmiyorsa ikisi.
 * Yatay kanal yoksa yandaki en yakın dikey kanal (yatay erişim).
 * @returns {[{duct, x, y, dist, plan, dir:'x'|'y', depth}]} (x, y: kanal ekseni üstündeki izdüşüm)
 */
export function accessCandidates(pin, ducts, { maxReach = DEFAULTS.maxReach } = {}) {
  const out = [];
  const reach = num(maxReach, DEFAULTS.maxReach);
  const hs = ducts.filter((d) => d.orient === 'h' && pin.x >= Math.min(d.x0, d.x1) - EPS && pin.x <= Math.max(d.x0, d.x1) + EPS);
  const pick = (list, f) => { let best = null; for (const d of list) { const v = f(d); if (v != null && v <= reach + EPS && (!best || v < best.v - EPS)) best = { d, v }; } return best; };
  const up = pick(hs, (d) => { const lo = Math.min(d.y, d.y + d.h), hi = Math.max(d.y, d.y + d.h); if (pin.y > hi + EPS) return null; return Math.max(0, lo - pin.y); });
  const dn = pick(hs, (d) => { const lo = Math.min(d.y, d.y + d.h), hi = Math.max(d.y, d.y + d.h); if (pin.y < lo - EPS) return null; return Math.max(0, pin.y - hi); });
  const H = (b) => ({ duct: b.d.id, x: pin.x, y: b.d.y0, dist: b.v, plan: Math.abs(b.d.y0 - pin.y), dir: 'y', depth: b.d.depth });
  if (pin.side === 't' && up) out.push(H(up));
  else if (pin.side === 'b' && dn) out.push(H(dn));
  else if (pin.side !== 't' && pin.side !== 'b') { if (up) out.push(H(up)); if (dn && (!up || dn.d !== up.d)) out.push(H(dn)); }
  if (!out.length) {
    const vs = ducts.filter((d) => d.orient === 'v' && pin.y >= Math.min(d.y0, d.y1) - EPS && pin.y <= Math.max(d.y0, d.y1) + EPS);
    const b = pick(vs, (d) => { const lo = Math.min(d.x, d.x + d.w), hi = Math.max(d.x, d.x + d.w); return pin.x < lo ? lo - pin.x : pin.x > hi ? pin.x - hi : 0; });
    if (b) out.push({ duct: b.d.id, x: b.d.x0, y: pin.y, dist: b.v, plan: Math.abs(b.d.x0 - pin.x), dir: 'x', depth: b.d.depth });
  }
  return out;
}

// ---------------------------------------------------------------- tek bağlantı güzergâhı

const zLeg = (pin, depth, s) => (s.zMode === '2d' ? 0 : Math.abs(num(pin.z, 0) - num(depth, 0) / 2));

/**
 * İki uç arası en kısa yol (durum: düğüm + geliş kenarı). Erişim adayları önceden graf düğümlerine eşlenmiş olmalıdır.
 * @param {object} G buildRouteGraph
 * @param {{pin, acc: [{node, plan, dir, duct, depth}]}} A kaynak
 * @param {{pin, acc}} B hedef
 * @param {object} s normalizeSettings
 * @param {{jumper?: boolean}} o jumper: iki uç arası ray kenarı köprüsü serbest
 * @returns {null | {cost, kind:'kanal'|'ray', accA?, accB?, edges: number[], nodes: number[]}}
 */
export function shortestRoute(G, A, B, s, { jumper = false } = {}) {
  const accCost = (pin, a) => a.plan + s.entry + zLeg(pin, a.depth, s);
  const bendC = (d1, d2) => (d1 && d2 && d1 !== d2 ? s.bend : 0);
  const transC = (u1, u2) => (u1 != null && u2 != null && u1 !== u2 ? s.transition : 0);
  const adir = (a) => (a.plan > EPS ? a.dir : null); // izdüşümü uçla çakışan erişimde yön değişimi yok
  let best = null;
  if (jumper) {
    const dx = Math.abs(A.pin.x - B.pin.x), dy = Math.abs(A.pin.y - B.pin.y);
    const dz = s.zMode === '2d' ? 0 : Math.abs(num(A.pin.z, 0) - num(B.pin.z, 0));
    best = { cost: dx + dy + dz + (dx > EPS && dy > EPS ? s.bend : 0), kind: 'ray', edges: [], nodes: [] };
  }
  if (!A.acc.length || !B.acc.length) return best;
  const tgt = new Map();
  for (const b of B.acc) { if (!tgt.has(b.node)) tgt.set(b.node, []); tgt.get(b.node).push(b); }
  const dist = new Map();
  const done = new Set();
  const H = new Heap();
  // durum: {n: düğüm, e: geliş kenarı (-1: erişim), dir, duct, acc: kaynak erişimi, prev, k}
  A.acc.forEach((a, ai) => {
    const st = { n: a.node, e: -1, dir: adir(a), duct: a.duct, acc: a, prev: null, k: `${a.node}:-1:${ai}` };
    const c = accCost(A.pin, a);
    if (!dist.has(st.k) || c < dist.get(st.k) - EPS) { dist.set(st.k, c); H.push(c, st); }
  });
  while (H.size) {
    const [c, st] = H.pop();
    if (done.has(st.k)) continue;
    done.add(st.k);
    if (best && c >= best.cost - EPS) break;
    for (const b of tgt.get(st.n) || []) {
      const tc = c + bendC(adir(b), st.dir) + transC(b.duct, st.duct) + accCost(B.pin, b);
      if (!best || tc < best.cost - EPS) best = { cost: tc, kind: 'kanal', last: st, accB: b };
    }
    for (const ei of G.adj[st.n]) {
      if (ei === st.e) continue;
      const E = G.edges[ei];
      const m = E.a === st.n ? E.b : E.a;
      const nc = c + E.len + bendC(E.dir, st.dir) + transC(E.duct, st.duct);
      const k = `${m}:${ei}`;
      if (done.has(k) || (dist.has(k) && dist.get(k) <= nc + EPS)) continue;
      dist.set(k, nc);
      H.push(nc, { n: m, e: ei, dir: E.dir, duct: E.duct, acc: st.acc, prev: st, k });
    }
  }
  if (best?.kind !== 'kanal') return best;
  const edges = [], nodes = [];
  let st = best.last;
  for (; st; st = st.prev) { nodes.push(st.n); if (st.e >= 0) edges.push(st.e); }
  edges.reverse(); nodes.reverse();
  return { cost: best.cost, kind: 'kanal', accA: best.last.acc, accB: best.accB, edges, nodes };
}

/** Yol çoklu çizgisi → gereksiz ara köşeler atılmış; kıvrım sayısı (yön değişimi) */
export function simplify(path) {
  const out = [];
  for (const p of path) {
    if (out.length && Math.abs(out[out.length - 1][0] - p[0]) < EPS && Math.abs(out[out.length - 1][1] - p[1]) < EPS) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2], b = out[out.length - 1];
      const cross = (b[0] - a[0]) * (p[1] - b[1]) - (b[1] - a[1]) * (p[0] - b[0]);
      const dot = (b[0] - a[0]) * (p[0] - b[0]) + (b[1] - a[1]) * (p[1] - b[1]);
      if (Math.abs(cross) < 1e-6 && dot >= 0) { out[out.length - 1] = p; continue; }
    }
    out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------- tel nitelikleri

/** Renk: şemadaki renk kodu; yoksa potansiyel türüne göre IEC 60204-1 md. 13.2 önerisi */
export function wireColor(potType, given = '', s = DEFAULTS) {
  const g = String(given || '').trim().toUpperCase();
  if (g) return { code: g, src: 'şema' };
  const t = String(potType || '').toUpperCase();
  if (t === 'PE' || t === 'PEN') return { code: 'GNYE', src: REFS.color };
  if (t === 'N') return { code: 'BU', src: REFS.color };
  if (t === 'L') return { code: 'BK', src: REFS.color };
  if (t === 'DCP' || t === 'DCM') return { code: 'BU', src: REFS.color };
  return { code: s.controlColor || 'RD', src: REFS.color };
}
export const colorName = (code) => (COLOR_TR[code] ? tOut(COLOR_TR[code]) : String(code || '').toLowerCase());

/**
 * Kesit: şema değeri; yoksa güç potansiyelinde — tel besleme cihazının (ana şalter, feed iletkenli) çıkış ucuyla aynı
 * dağıtım düğümündeyse besleme kesiti (bu iletkenler yalnız besleme koruma cihazıyla korunur: IEC 60364-4-43 md. 433.1 fikri,
 * birden çok giden devrenin akımını taşır) — ya da cihazların devre kesiti (en büyüğü) ya da powerCs; kumandada controlCs.
 */
export function wireSection(potType, given, deviceS, s = DEFAULTS, { feedS = null } = {}) {
  const g = num(String(given ?? '').replace(',', '.'));
  if (isFinite(g) && g > 0) return { cs: g, src: 'şema' };
  const power = ['L', 'N', 'PE', 'PEN'].includes(String(potType || '').toUpperCase());
  if (power) {
    const d = num(deviceS);
    const f = num(feedS);
    if (isFinite(f) && f > 0) return { cs: Math.max(f, isFinite(d) && d > 0 ? d : 0), src: tOut('besleme kesiti (dağıtım)') };
    if (isFinite(d) && d > 0) return { cs: d, src: tOut('devre kesiti') };
    return { cs: s.powerCs, src: tOut('varsayılan (güç)') };
  }
  return { cs: s.controlCs, src: tOut('varsayılan (kumanda)') };
}

/**
 * Yüksük ve uç tipi (DIN 46228). n: aynı uçtaki tel sayısı (twin: eski arayüz, n = 2). n = 2 → ikiz yüksük;
 * n > 2 → ikiz yüksük iki teli alır, uç "uygun değil" işaretlenir (over: true; TEL.UC bulgusu routeAll'da üretilir).
 */
export function ferruleFor(cs, { conductor = 'esnek', lugFrom = 25, twin = false, n = null } = {}) {
  const S = num(cs, 1.5);
  const cnt = Number.isFinite(+n) && +n > 0 ? Math.floor(+n) : twin ? 2 : 1;
  if (S >= num(lugFrom, 25) - EPS) return { end: tOut('pabuç'), ferrule: '', strip: null, note: tOut('Sıkıştırmalı kablo pabucu (cıvatalı bağlantı)') };
  if (conductor === 'tek') return { end: tOut('çıplak'), ferrule: '', strip: S <= 2.5 ? 10 : 12, note: tOut('Tek telli iletken: yüksüksüz') };
  if (cnt > 2) {
    return { end: tOut('uygun değil ({cnt} tel)', { cnt }), ferrule: '', strip: null, over: true, n: cnt, note: tOut('Bir uca {cnt} tel: ikiz yüksük en çok iki tel alır — ara klemens / köprü / dağıtım bloğu gerekir', { cnt }) };
  }
  twin = cnt === 2;
  const keys = Object.keys(FERRULES).map(Number).sort((a, b) => a - b);
  const k = keys.find((x) => x >= S - EPS) ?? keys[keys.length - 1];
  const [col, len] = FERRULES[k];
  const sz = String(k).replace('.', ',');
  return { end: twin ? tOut('ikiz yüksük') : tOut('yüksük'), ferrule: `${twin ? '2×' : ''}${sz} mm² / ${len} mm (${tOut(col)})`, strip: len + (twin ? 1 : 0), note: REFS.ferrule };
}

// ---------------------------------------------------------------- pano modeli ve uç çözümleme

/** Etiket normalleştirme ("-k1" → "-K1", boşluklar atılır) */
export const normTag = (t) => String(t ?? '').trim().replace(/\s+/g, '').toLocaleUpperCase('tr');

/**
 * Pano modeli. A: analyzeCabinet sonucu (src/cabinet.js) ya da {layout, pack:{placed}, railRec?}.
 * Elle model de verilebilir: {ducts: [ductGeometry biçimi], devices: [{tag, x, y, w, h, d, rail, poles, pins?}], railH?}
 */
export function cabinetModel(A, { lookup = null, railH = null } = {}) {
  const manual = !A?.layout && Array.isArray(A?.ducts);
  const ducts = manual ? A.ducts : ductGeometry(A?.layout);
  const devices = manual ? A.devices || [] : A?.pack?.placed || [];
  const rh = num(railH ?? A?.railH ?? A?.railRec?.mech?.H, 7.5);
  const byTag = new Map();
  for (const p of devices) { const k = normTag(p.tag); if (k && !byTag.has(k)) byTag.set(k, p); }
  return { ducts, devices, byTag, railH: rh, lookup: typeof lookup === 'function' ? lookup : null, origin: manual ? { x: num(A.origin?.x, 0), y: num(A.origin?.y, 0) } : plateOrigin(A), plate: A?.layout?.plate || A?.plate || null };
}

/** Bağlantı ucu → {dev, pin} | null. Klemens ucu: önce "DT:klemensno" etiketli cihaz, sonra DT */
export function resolveEnd(M, end) {
  if (!end) return null;
  const tag = normTag(end.tag);
  let dev = null;
  if (end.term != null && String(end.term).trim()) dev = M.byTag.get(`${tag}:${normTag(end.term)}`) || null;
  if (!dev) dev = M.byTag.get(tag) || null;
  if (!dev) return null;
  const rec = M.lookup && dev.catalogId ? (() => { try { return M.lookup(dev.catalogId); } catch { return null; } })() : null;
  const pin = terminalPosition(dev, end.pin, { rec, railH: M.railH });
  return { dev, pin };
}

// ---------------------------------------------------------------- şema → bağlantılar

const PHYS_SKIP = new Set(['interrupt', 'pe']);
const pinTag = (f) => (f?.dt && String(f.dt).trim()) || '';
const locOf = (f) => (Array.isArray(f?.struct?.aspects?.['+']) ? f.struct.aspects['+'].join('.') : '');
/** Şema ağı ucu → bağlantı ucu */
export function endOfNode(n) {
  const f = n.fn;
  return { ref: n.ref, tag: pinTag(f), pin: String(n.name ?? ''), term: f?.def?.terminal ? String(f.pins?.[0] ?? '') : null, location: locOf(f), uid: f?.uid || null };
}
const endKey = (e) => `${e.ref}#${e.pin}`;
const natural = (a, b) => String(a).localeCompare(String(b), 'tr', { numeric: true, sensitivity: 'base' });

/**
 * Şema ağından (src/schemnet.js buildSchemNet) uç → uç bağlantıları.
 *   - Teli iki ucunda da cihaz ucu olan bağlantılar doğrudan alınır (tel verisi: no, renk, kesit, kablo).
 *   - Bir sinyalde bu yolla birbirine bağlanmamış uç kümeleri doğal sıraya göre zincirlenir (derived: true).
 * Sembol yerine geçen işaretler (kesinti noktası, PE sembolü) ve potansiyel tanım noktaları fiziksel uç sayılmaz.
 * @param {{skip?: (fn) => boolean}} o  skip: pano dışı işlev (başka panonun ya da sahanın cihazı): ucu yok sayılır, zincir onu atlar
 * @returns {[{key, from, to, no, color, cs, cable, core, potential, potType, signal, derived, wireUid}]}
 */
export function connectionsFromSchemNet(sn, { skip = null } = {}) {
  const out = [];
  const isPhys = (n) => n.t === 'pin' && !PHYS_SKIP.has(n.fn?.kind) && !skip?.(n.fn);
  for (const s of sn?.signals || []) {
    const phys = s.pins.filter(isPhys);
    if (phys.length < 2) continue;
    const ends = new Map();
    for (const n of phys) { const e = endOfNode(n); const k = endKey(e); if (!ends.has(k)) ends.set(k, e); }
    if (ends.size < 2) continue;
    const parent = new Map([...ends.keys()].map((k) => [k, k]));
    const find = (k) => { while (parent.get(k) !== k) { parent.set(k, parent.get(parent.get(k))); k = parent.get(k); } return k; };
    const pot = s.potential || {};
    const base = { potential: pot.name || s.name || '', potType: pot.type || '', signal: s.key || '' };
    const seen = new Set();
    for (const w of s.wires || []) {
      const a = (w.ends?.[0] || []).filter(isPhys);
      const b = (w.ends?.[1] || []).filter(isPhys);
      if (!a.length || !b.length) continue;
      const ea = endOfNode(a[0]), eb = endOfNode(b[0]);
      const ka = endKey(ea), kb = endKey(eb);
      if (ka === kb) continue;
      const pk = [ka, kb].sort().join('|');
      if (seen.has(pk)) continue;
      seen.add(pk);
      parent.set(find(ka), find(kb));
      const d = w.data || {};
      out.push({ ...base, key: `${ka}→${kb}`, from: ea, to: eb, no: String(d.no ?? ''), color: String(d.color ?? ''), cs: d.cs ?? '', cable: String(d.cable ?? ''), core: String(d.core ?? ''), derived: false, wireUid: w.uid || null });
    }
    // bağlanmamış kümeler: doğal sırada zincir
    const comps = new Map();
    for (const k of [...ends.keys()].sort((x, y) => natural(x, y))) { const r = find(k); if (!comps.has(r)) comps.set(r, []); comps.get(r).push(k); }
    if (comps.size > 1) {
      const list = [...comps.values()];
      const nos = [...new Set((s.wires || []).map((w) => String(w.data?.no ?? '').trim()).filter(Boolean))];
      const cols = [...new Set((s.wires || []).map((w) => String(w.data?.color ?? '').trim()).filter(Boolean))];
      const css = [...new Set((s.wires || []).map((w) => w.data?.cs).filter((v) => v != null && v !== ''))];
      for (let i = 1; i < list.length; i++) {
        const ka = list[i - 1][list[i - 1].length - 1], kb = list[i][0];
        out.push({ ...base, key: `${ka}→${kb}`, from: ends.get(ka), to: ends.get(kb), no: nos.length === 1 ? nos[0] : '', color: cols.length === 1 ? cols[0] : '', cs: css.length === 1 ? css[0] : '', cable: '', core: '', derived: true, wireUid: null });
      }
    }
  }
  return out;
}

/** Uç etiketi: "-K1:A1"; klemenste yüz de yazılır: "-X1:3 (üst)" / "(alt)" */
export function endLabel(e) {
  const ref = e?.ref || `${e?.tag ?? "?"}:${e?.pin ?? "?"}`;
  if (e?.term == null || e.term === "") return ref;
  const sd = pinSide(e.pin);
  return sd ? `${ref} (${sd === "b" ? tOut("alt") : tOut("üst")})` : `${ref} (${e.pin})`;
}

// ---------------------------------------------------------------- tüm bağlantıların güzergâhı

/**
 * Bağlantıları panoda yönlendirir.
 * @param {object} M cabinetModel
 * @param {object[]} conns connectionsFromSchemNet biçiminde bağlantılar ({key?, from:{tag, pin, term?}, to, no?, color?, cs?, potType?…})
 * @param {object} settings normalizeSettings girdisi
 * @returns {{wires: object[], findings: object[], skipped: object[], external: object[], summary, settings}}
 */
export function routeAll(M, conns, settings = {}) {
  const s = normalizeSettings(settings);
  const findings = [], skipped = [], external = [];
  const F = (C, message, extra = {}) => findings.push({ code: C.code, severity: C.severity, message, fix: C.fix, fixCmd: C.fixCmd, clause: REFS.route, ...extra });
  const locOk = (e) => !s.location || !e?.location || normTag(e.location) === normTag(s.location);
  // 1) uçları çöz
  const jobs = [];
  for (const [i, c] of (conns || []).entries()) {
    if (!locOk(c.from) || !locOk(c.to)) continue;
    const a = resolveEnd(M, c.from), b = resolveEnd(M, c.to);
    if (!a && !b) continue; // bu panoya ait değil
    if (!a || !b) {
      const miss = !a ? c.from : c.to;
      const ref = endLabel(miss);
      const present = !a ? c.to : c.from;
      external.push({ conn: c, missing: ref, field: !!(present?.term) });
      // klemens ucu → pano dışı cihaz: saha kablosudur (pano içi tel değil), bulgu üretilmez
      if (present?.term) continue;
      F(CODES.YERSIZ, t('{ref}: cihaz pano yerleşiminde yok — {key} teli yönlendirilmedi', { ref, key: c.key || ref }), { key: c.key || `#${i}`, data: { conn: c.key || null, missing: ref } });
      continue;
    }
    jobs.push({ c, a, b, i });
  }
  // 2) erişim adayları ve grafik
  const cand = new Map();
  const accOf = (r) => {
    const k = `${r.dev.key ?? r.dev.tag}|${r.pin.name}`;
    if (!cand.has(k)) cand.set(k, accessCandidates(r.pin, M.ducts, { maxReach: s.maxReach }));
    return cand.get(k);
  };
  const points = [];
  for (const j of jobs) for (const r of [j.a, j.b]) for (const a of accOf(r)) points.push(a);
  const G = buildRouteGraph(M.ducts, { points });
  const mapAcc = (list) => list.map((a) => ({ ...a, node: G.nodeAt(a.x, a.y) })).filter((a) => a.node != null);
  // uç başına tel sayısı (ikiz yüksük)
  const perPin = new Map();
  const pinKey = (r) => `${normTag(r.dev.tag)}|${r.pin.name}`;
  for (const j of jobs) for (const r of [j.a, j.b]) perPin.set(pinKey(r), (perPin.get(pinKey(r)) || 0) + 1);
  // dağıtım düğümleri: güç telleriyle birbirine bağlı uç kümeleri (birleşim-bul). Kümede besleme cihazının (feed
  // iletkenli) bir ucu varsa kümedeki tüm teller besleme kesitini alır (ör. -Q1:2 → -F1:1 → -F2:1 zinciri).
  const isPower = (t) => ['L', 'N', 'PE', 'PEN'].includes(String(t || '').toUpperCase());
  const par = new Map();
  const find = (k) => { let r = k; while (par.has(r) && par.get(r) !== r) r = par.get(r); par.set(k, r); return r; };
  const feedOf = (d) => Math.max(0, ...(d.wires || []).filter((w) => w.feed).map((w) => +w.S || 0));
  for (const j of jobs) {
    if (!isPower(j.c.potType)) continue;
    const ka = find(pinKey(j.a)), kb = find(pinKey(j.b));
    if (ka !== kb) par.set(ka, kb);
  }
  const nodeFeed = new Map();
  for (const j of jobs) {
    if (!isPower(j.c.potType)) continue;
    for (const r of [j.a, j.b]) { const f = feedOf(r.dev); if (f > 0) { const k = find(pinKey(r)); nodeFeed.set(k, Math.max(nodeFeed.get(k) || 0, f)); } }
  }
  const overPins = new Set();
  // 3) yönlendirme
  const wires = [];
  for (const j of jobs) {
    const { c, a, b } = j;
    const A = { pin: a.pin, acc: mapAcc(accOf(a)) }, B = { pin: b.pin, acc: mapAcc(accOf(b)) };
    const sameFace = a.dev.rail != null && a.dev.rail === b.dev.rail && a.pin.side && a.pin.side === b.pin.side && Math.abs(a.pin.y - b.pin.y) <= 1 + EPS;
    const jumper = s.jumperMax > 0 && sameFace && Math.abs(a.pin.x - b.pin.x) <= s.jumperMax + EPS;
    const fromRef = endLabel(c.from), toRef = endLabel(c.to);
    const R = shortestRoute(G, A, B, s, { jumper });
    if (!R) {
      const which = !A.acc.length && !B.acc.length ? t('{fromRef} ve {toRef}', { fromRef, toRef }) : !A.acc.length ? fromRef : !B.acc.length ? toRef : null;
      F(CODES.YOL, which ? t('{which}: uç bir kablo kanalına ulaşamıyor (erişim ≤ {maxReach} mm)', { which, maxReach: fmt(s.maxReach, 0) }) : t('{fromRef} → {toRef}: kanallar arasında yol yok', { fromRef, toRef }), { key: c.key || `#${j.i}`, data: { conn: c.key || null } });
      skipped.push({ conn: c, reason: which ? 'erişim' : 'yol' });
      continue;
    }
    // geometri ve dökümü
    let path, plan = 0, zsum = 0, entries = 0, ducts = [];
    if (R.kind === 'ray') {
      path = simplify([[a.pin.x, a.pin.y], [b.pin.x, a.pin.y], [b.pin.x, b.pin.y]]);
      plan = Math.abs(a.pin.x - b.pin.x) + Math.abs(a.pin.y - b.pin.y);
      zsum = s.zMode === '2d' ? 0 : Math.abs(num(a.pin.z, 0) - num(b.pin.z, 0));
    } else {
      const nodes = R.nodes.map((n) => [G.nodes[n].x, G.nodes[n].y]);
      path = simplify([[a.pin.x, a.pin.y], ...nodes, [b.pin.x, b.pin.y]]);
      plan = R.accA.plan + R.accB.plan + R.edges.reduce((t, e) => t + G.edges[e].len, 0);
      zsum = zLeg(a.pin, R.accA.depth, s) + zLeg(b.pin, R.accB.depth, s);
      entries = 2;
      ducts = [R.accA.duct];
      for (const e of R.edges) { const d = G.edges[e].duct; if (ducts[ducts.length - 1] !== d) ducts.push(d); }
      if (ducts[ducts.length - 1] !== R.accB.duct) ducts.push(R.accB.duct);
    }
    const bends = Math.max(0, path.length - 2);
    const transitions = Math.max(0, ducts.length - 1);
    const raw = plan + zsum + entries * s.entry + bends * s.bend + transitions * s.transition + 2 * s.endReserve;
    const length = s.roundTo > 0 ? Math.ceil(raw / s.roundTo - 1e-9) * s.roundTo : r1(raw);
    const devS = Math.max(...[a.dev, b.dev].map((d) => Math.max(0, ...(d.wires || []).filter((w) => !w.feed).map((w) => +w.S || 0))));
    const feedS = isPower(c.potType) ? nodeFeed.get(find(pinKey(a))) || null : null;
    const sec = wireSection(c.potType, c.cs, devS > 0 ? devS : null, s, { feedS });
    const col = wireColor(c.potType, c.color, s);
    const fa = ferruleFor(sec.cs, { conductor: s.conductor, lugFrom: s.lugFrom, n: perPin.get(pinKey(a)) });
    const fb = ferruleFor(sec.cs, { conductor: s.conductor, lugFrom: s.lugFrom, n: perPin.get(pinKey(b)) });
    for (const [f, r, ref] of [[fa, a, fromRef], [fb, b, toRef]]) {
      const pk = pinKey(r);
      if (!f.over || overPins.has(pk)) continue;
      overPins.add(pk);
      findings.push({ code: CODES.UC.code, severity: CODES.UC.severity, message: t('{ref}: uca {n} tel bağlanıyor — ikiz yüksük en çok iki tel alır', { ref, n: f.n }), fix: CODES.UC.fix, fixCmd: CODES.UC.fixCmd, clause: REFS.ferrule, key: `uc|${pk}`, data: { pin: ref, n: f.n } });
    }
    wires.push({
      key: c.key || `${fromRef}→${toRef}`, no: c.no || '', derived: !!c.derived, kind: R.kind,
      from: { ref: fromRef, tag: a.dev.tag, pin: a.pin.name, x: r1(a.pin.x), y: r1(a.pin.y), z: r1(a.pin.z), side: a.pin.side, src: a.pin.src, ferrule: fa },
      to: { ref: toRef, tag: b.dev.tag, pin: b.pin.name, x: r1(b.pin.x), y: r1(b.pin.y), z: r1(b.pin.z), side: b.pin.side, src: b.pin.src, ferrule: fb },
      potential: c.potential || '', potType: c.potType || '', cable: c.cable || '', core: c.core || '',
      cs: sec.cs, csSrc: sec.src, color: col.code, colorSrc: col.src,
      length, raw: r1(raw), parts: { plan: r1(plan), z: r1(zsum), entries, bends, transitions, ends: 2 }, path, ducts,
    });
  }
  wires.sort((x, y) => natural(x.no || '~', y.no || '~') || natural(x.from.ref, y.from.ref) || natural(x.to.ref, y.to.ref));
  const total = wires.reduce((t, w) => t + w.length, 0);
  const bySec = new Map();
  for (const w of wires) { const k = `${w.cs}|${w.color}`; const o = bySec.get(k) || { cs: w.cs, color: w.color, n: 0, length: 0 }; o.n++; o.length += w.length; bySec.set(k, o); }
  const summary = { count: wires.length, total: r1(total), skipped: skipped.length, external: external.length, bySection: [...bySec.values()].sort((p, q) => p.cs - q.cs || natural(p.color, q.color)).map((o) => ({ ...o, length: r1(o.length) })) };
  return { wires, findings, skipped, external, summary, settings: s };
}

// ---------------------------------------------------------------- tel listesi (rapor kaynağı "wirelist")

export const WIRELIST_FIELDS = [
  ['panel', t('Pano')], ['no', t('Tel no')], ['from', t('Kaynak')], ['to', t('Hedef')], ['length', t('Boy (mm)')], ['cs', t('Kesit (mm²)')], ['color', t('Renk')],
  ['colorName', t('Renk adı')], ['endFrom', t('Uç tipi (kaynak)')], ['ferruleFrom', t('Yüksük (kaynak)')], ['stripFrom', t('Soyma (kaynak) mm')],
  ['endTo', t('Uç tipi (hedef)')], ['ferruleTo', t('Yüksük (hedef)')], ['stripTo', t('Soyma (hedef) mm')], ['route', t('Güzergâh')], ['potential', t('Potansiyel')],
  ['bends', t('Kıvrım')], ['note', t('Not')],
].map(([key, label]) => ({ key, label }));

/** Güzergâh sonucu → tel listesi satırları */
export function wireListRows(result, { panel = '' } = {}) {
  return (result?.wires || []).map((w) => ({
    panel, no: w.no, from: w.from.ref, to: w.to.ref, length: w.length, cs: w.cs, color: w.color, colorName: colorName(w.color),
    endFrom: w.from.ferrule.end, ferruleFrom: w.from.ferrule.ferrule, stripFrom: w.from.ferrule.strip ?? '',
    endTo: w.to.ferrule.end, ferruleTo: w.to.ferrule.ferrule, stripTo: w.to.ferrule.strip ?? '',
    route: w.kind === 'ray' ? tOut('ray kenarı') : w.ducts.join(' → '), potential: w.potential, bends: w.parts.bends,
    note: [w.derived ? tOut('bağlantı sırası otomatik') : '', w.csSrc !== 'şema' ? tOut('kesit: {src}', { src: w.csSrc }) : '', w.from.src === 'kural' || w.to.src === 'kural' ? tOut('uç konumu kuraldan') : ''].filter(Boolean).join('; '),
    key: w.key,
  }));
}

/** Tel listesi .vform şablonu (src/reports.js normalizeForm girdisi; kaynak "wirelist") */
export const WIRELIST_FORM = Object.freeze({
  schema: 'voltcad.vform/1', id: 'imalat-tel-listesi', name: 'İmalat tel listesi (sanal kablolama)', title: 'İMALAT TEL LİSTESİ',
  description: 'Sanal kablolama (SANALKABLO) sonucu: tel boyu, kesit, renk, yüksük ve uç tipi. Jenerik VoltCAD şablonu.',
  source: 'wirelist',
  page: { paper: 'A4', landscape: true, margin: [10, 10, 10, 20], rowH: 5.5, fontPt: 7, headPt: 7, titlePt: 12 },
  header: { left: '%<PROJE>%', center: '%<OZEL:RAPOR>%', right: '%<TARIH>%' },
  footer: { left: '%<DOSYA>%', center: '', right: 'Sayfa %<PAFTANO>% / %<PAFTASAYISI>%' },
  frame: { border: true, titleBlock: [] },
  groupBy: { field: 'panel', label: 'Pano {value}', subtotal: ['length'] },
  sort: ['panel', 'no', 'from'],
  columns: [
    { field: 'no', header: 'Tel no', w: 14 }, { field: 'from', header: 'Kaynak', w: 30 }, { field: 'to', header: 'Hedef', w: 30 },
    { field: 'length', header: 'Boy', unit: 'mm', w: 14, align: 'right' }, { field: 'cs', header: 'Kesit', unit: 'mm²', w: 12, align: 'right' },
    { field: 'color', header: 'Renk', w: 11 }, { field: 'endFrom', header: 'Uç (K)', w: 16 }, { field: 'ferruleFrom', header: 'Yüksük (K)', w: 30 },
    { field: 'endTo', header: 'Uç (H)', w: 16 }, { field: 'ferruleTo', header: 'Yüksük (H)', w: 30 }, { field: 'route', header: 'Güzergâh', w: 34 },
  ],
  totals: { label: 'TOPLAM', fields: ['length'], count: true },
  export: ['pdf', 'layout', 'xlsx', 'csv'],
});

// ---------------------------------------------------------------- sanal tel kaplaması (çizim varlıkları)

/**
 * Kaplama varlıkları: her tel bir LWPOLYLINE (katman E-PANO-TEL, renk telin rengi). Koordinat: ön görünüş INSERT'inin
 * yerleşim noktası + (plaka ötelemesi + plaka koordinatı)·k. Varlıklar e._vwire = {panel, key} taşır (yeniden çizimde silinir).
 * @param {object} result routeAll sonucu
 * @param {{origin?: [x, y], plate?: {x, y}, k?: number, panel?: string}} o
 */
export function overlayEntities(result, { origin = [0, 0], plate = { x: 0, y: 0 }, k = 1, panel = '', matrix = null } = {}) {
  // matrix [a, b, c, d, e, f] verilirse (INSERT dönüşümü, blok yerel → dünya) yerel nokta (plaka + xy)·k bu matrisle taşınır:
  // döndürme, aynalama, x/y ölçeği ve blok taban noktası hesaba katılır; origin yok sayılır.
  const M = Array.isArray(matrix) && matrix.length === 6 && matrix.every(Number.isFinite) ? matrix : null;
  const P = (x, y) => {
    const lx = (plate.x + x) * k, ly = (plate.y + y) * k;
    return M ? { x: M[0] * lx + M[2] * ly + M[4], y: M[1] * lx + M[3] * ly + M[5] } : { x: origin[0] + lx, y: origin[1] + ly };
  };
  return (result?.wires || []).map((w) => ({
    type: 'LWPOLYLINE', layer: LAYER, colorIndex: ACI[w.color] ?? 7, flag: 0, constantWidth: 0,
    vertices: w.path.map(([x, y]) => ({ ...P(x, y), bulge: 0 })),
    _vwire: { panel: String(panel), key: w.key, no: w.no || '', len: w.length },
  }));
}

/** Kaplama varlığı mı (isteğe bağlı pano süzgeci) */
export const isOverlay = (e, panel = null) => !!(e && e._vwire && typeof e._vwire === 'object' && (panel == null || e._vwire.panel === String(panel)));

/** Özet metin satırları */
export function summaryText(result) {
  const S = result?.summary;
  if (!S) return [];
  const out = [tn('{n} tel, toplam {total} m{skipped}{external}', S.count, { total: fmt(S.total / 1000, 2), skipped: S.skipped ? tn('; {n} tel yönlendirilemedi (TEL.YOL)', S.skipped) : '', external: S.external ? tn('; {n} bağlantı pano dışı cihaza (TEL.YERSIZ)', S.external) : '' })];
  for (const g of S.bySection) out.push(tn('{cs} mm² {color}: {n} tel, {length} m', g.n, { cs: fmt(g.cs, 2), color: colorName(g.color), length: fmt(g.length / 1000, 2) }));
  return out;
}

export { pinSide };
