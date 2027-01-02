// Pano denetimleri (Dalga 3C "cabcheck"): 2,5B çakışma (P3), tel güzergâhına dayalı kanal doluluğu (P5) ve ısıl
// entegrasyon girdileri (P11 / S28). Saf mantık — DOM yok, bu modül başka VoltCAD modülü içe aktarmaz (döngü yok).
// Arayüz: src/ext/cabcheck.js (PANODENETIM) · Kurallar: src/rules/cabinet.js · Testler: tests/cabcheck.test.js
// Belge: docs/features/cabcheck.md · Kaynak plan: docs/arastirma/2026-12-02-dalga-3-plani.md §2.3 "cabcheck";
// SIMARIS/EPLAN araştırması §5.3 P3, P5, P11 ve §2 S28.
//
// Koordinatlar (mm): plaka koordinatları (plaka sol alt köşesi 0,0; x sağa, y yukarı) — src/cabinet.js ile aynı.
// z: montaj plakası yüzeyinden kapıya doğru. Plaka muhafaza arka iç yüzünden plateOffset kadar öndedir; kapı iç yüzü
// z_kapı = D − plateOffset'tedir (D: muhafaza iç derinliği). Ray cihazının arkası ray yüksekliğinde (railH), önü railH + d'dedir.
// Kapıya takılan cihazlar (ölçü aleti, buton, sinyal lambası…) kapı iç yüzünden içeri doğru d kadar uzanır.
//
// Standart metni gömülmez; yalnız bağıntılar ve madde numaraları. Sınırlar proje kabulüdür ("doğrulanmalı").
import { t, numLocale } from '../i18n.js';

const EPS = 1e-6;
const num = (v, d = NaN) => (v === '' || v == null || isNaN(+v) ? d : +v);
const pos = (v) => { const x = num(v); return isFinite(x) && x > 0 ? x : null; };
const r1 = (v) => Math.round(v * 10) / 10;
const r3 = (v) => Math.round(v * 1000) / 1000;
const fmt = (v, d = 1) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(), { maximumFractionDigits: d }));

/**
 * Ek cihaz adedi: {n, ok}. Kesirli, sıfır, eksi, yazı ya da 200'den büyük adet sessizce yuvarlanmaz: ok false (src/cabinet.js bulgu yazar),
 * yerleşim ve kayıp en yakın büyük tam sayıyla sürer. Hiç yazılmamış adet 1'dir.
 */
export function extraQty(x) {
  const bos = x?.qty == null || x.qty === '', q = bos ? 1 : num(x.qty), n = Math.max(1, Math.min(EXTRA_MAX, Math.ceil(isFinite(q) ? q : 1)));
  return { n, ok: q === n };
}
/** Bir ek cihaz satırının en çok adedi (pano yerleşiminin olabilirlik sınırı) */
export const EXTRA_MAX = 200;

/** Varsayılanlar (proje kabulü; arayüzden ve pano ayarlarından değiştirilir) */
export const CHECK_DEFAULTS = Object.freeze({
  plateOffset: 20, // muhafaza arka iç yüzü → plaka yüzeyi (mm)
  doorGap: 25, // cihaz önü ↔ kapı iç yüzü en küçük boşluk (mm) — cihazın ön montaj açıklığı (clearance.f) büyükse o alınır
  railH: 7.5, // TH35 ray yüksekliği (mm)
  doorDevGap: 10, // kapı cihazının arkası ↔ plaka cihazının önü en küçük boşluk (mm)
  fillLimit: 0.5, // kanal doluluk sınırı (oran) — yaygın uygulama %40–50, "doğrulanmalı"
  fillWarn: 0.4, // bilgi eşiği (oran)
});

export const REFS = {
  clash: t('Montaj açıklığı ve çakışma (2,5B sınır kutusu + derinlik): üretici montaj talimatı (cihaz ön/yan açıklığı); IEC 61439-1:2011 md. 8.5.4 (cihazların üretici talimatına uygun yerleştirilmesi; madde no. doğrulanmalı)'),
  fill: t('Kanal doluluğu = Σ π·d²/4 ÷ A_iç (tel güzergâhından; en dolu kesit). Sınır proje girdisidir — yaygın uygulama %40–50, DOĞRULANMALI (standart sınırı değildir)'),
  thermal: t('IEC TR 60890:2014 (IEC 61439-1:2011 md. 10.10.4.2 / 10.10.4.3 hesapla doğrulama): Δt(h) profili; cihaz çevre sıcaklığı = Ta + Δt(cihaz üst kenarı yüksekliği)'),
  pv: t('Cihaz kaybı P = n·Pv·(Ib/In)² (Pv: katalog kutup başına kayıp, In\'de — üretici verisi; yoksa IEC 60898-1 Tablo 15 üst sınırı)'),
};

// ---------------------------------------------------------------- 2,5B model

/**
 * Pano yerleşim analizinden (src/cabinet.js analyzeCabinet sonucu) 2,5B kutu modeli.
 * @param {object} A analyzeCabinet sonucu ({enc, layout:{plate, ducts}, pack:{placed}, railRec?, cab?})
 * @param {{door?: object[], plateOffset?, doorGap?, railH?, doorDevGap?}} o door: kapı cihazları
 *   [{key?, tag, name?, x, y, W, H, D}] — x, y muhafaza ön görünüş koordinatı (muhafaza sol alt köşesi 0,0; cihaz sol alt köşesi)
 * @returns {{enc, plate, zDoor, plateOffset, doorGap, doorDevGap, railH, devices, ducts, door}}
 */
export function modelFromAnalysis(A, o = {}) {
  const s = A?.cab?.settings || A?.layout?.settings || {};
  const plate = A?.layout?.plate || { W: 0, H: 0, x0: 0, y0: 0 };
  const enc = A?.enc || { W: 0, H: 0, D: 0 };
  const plateOffset = num(o.plateOffset ?? s.plateOffset, CHECK_DEFAULTS.plateOffset);
  const railH = num(o.railH ?? A?.railRec?.mech?.H, CHECK_DEFAULTS.railH);
  const devices = (A?.pack?.placed || []).map((p) => ({
    key: p.key, tag: p.tag, label: p.label, x: +p.x, y: +p.y, w: +p.w, h: +p.h, d: num(p.d, 70), mount: p.mount === 'plate' ? 'plate' : 'rail',
    clearance: p.clearance || {}, rail: p.rail,
  }));
  const ducts = (A?.layout?.ducts || []).map((d) => ({ id: d.id, orient: d.orient, x: d.x, y: d.y, w: d.w, h: d.h, depth: pos(d.duct?.h) ?? 60 }));
  const doorList = o.door ?? A?.cab?.door ?? [];
  const door = (Array.isArray(doorList) ? doorList : []).map((x, i) => ({
    key: x.key || `k:${i}`, tag: x.tag || `-P${i + 1}`, label: x.name || t('Kapı cihazı'),
    // ön görünüş → plaka koordinatı
    x: num(x.x, 0) - num(plate.x0, 0), y: num(x.y, 0) - num(plate.y0, 0), w: pos(x.W) ?? 48, h: pos(x.H) ?? 48, d: pos(x.D) ?? 60,
    fx: num(x.x, 0), fy: num(x.y, 0),
  }));
  return {
    enc: { W: +enc.W || 0, H: +enc.H || 0, D: +enc.D || 0 }, plate: { W: +plate.W || 0, H: +plate.H || 0, x0: num(plate.x0, 0), y0: num(plate.y0, 0) },
    zDoor: (+enc.D || 0) - plateOffset, plateOffset, railH,
    doorGap: num(o.doorGap ?? s.doorGap, CHECK_DEFAULTS.doorGap), doorDevGap: num(o.doorDevGap ?? s.doorDevGap, CHECK_DEFAULTS.doorDevGap),
    devices, ducts, door,
  };
}

/** Cihazın z aralığı [z0, z1] (plaka yüzeyinden) */
export function zSpan(dev, railH = CHECK_DEFAULTS.railH) {
  const z0 = dev.mount === 'plate' ? 0 : num(railH, CHECK_DEFAULTS.railH);
  return [z0, z0 + num(dev.d, 0)];
}
const planOverlap = (a, b, e = 0.01) => a.x < b.x + b.w - e && b.x < a.x + a.w - e && a.y < b.y + b.h - e && b.y < a.y + a.h - e;

/**
 * 2,5B çakışma denetimi: (1) cihaz önü + gereken boşluk > kapı iç yüzü (kapı arkası derinliği aşılıyor),
 * (2) kanal önü kapıya değiyor, (3) kapı cihazı ↔ plaka cihazı / kanal (plan örtüşmesi + z örtüşmesi ya da boşluk eksik),
 * (4) kapı cihazı muhafaza ön yüzü dışında. Plaka düzlemindeki cihaz–cihaz / cihaz–kanal örtüşmesi src/cabinet.js
 * detectClashes'tadır (burada yinelenmez).
 * @returns {[{code:'PANO.CAKISMA'|'PANO.ACIKLIK', kind:'KAPI'|'KAPIKANAL'|'KAPICIHAZ'|'KAPIDISI', a, b?, msg, data}]}
 */
export function collisions25d(M) {
  const out = [];
  const zDoor = M.zDoor;
  const add = (code, kind, a, b, msg, data = {}) => out.push({ code, kind, a, b: b ?? null, msg, data });
  // (1) cihaz ↔ kapı iç yüzü
  for (const p of M.devices) {
    const [, z1] = zSpan(p, M.railH);
    const need = Math.max(num(M.doorGap, 0), num(p.clearance?.f, 0));
    if (z1 > zDoor + EPS) {
      add('PANO.CAKISMA', 'KAPI', p.key, null, t('{tag}: cihaz önü kapı iç yüzünü {over} mm aşıyor — kapı kapanmaz (cihaz önü {front} mm, kapı {door} mm, plakadan)', { tag: p.tag, over: fmt(z1 - zDoor, 1), front: fmt(z1, 1), door: fmt(zDoor, 1) }), { front: r1(z1), door: r1(zDoor), need: r1(need), over: r1(z1 - zDoor) });
    } else if (z1 + need > zDoor + EPS) {
      add('PANO.CAKISMA', 'KAPI', p.key, null, t('{tag}: kapı arkası derinliği yetersiz — cihaz önü ile kapı arası {gap} mm < gereken {need} mm', { tag: p.tag, gap: fmt(zDoor - z1, 1), need: fmt(need, 1) }), { front: r1(z1), door: r1(zDoor), need: r1(need), over: r1(z1 + need - zDoor) });
    }
  }
  // (2) kanal ↔ kapı
  for (const d of M.ducts) {
    if (d.depth > zDoor + EPS) add('PANO.CAKISMA', 'KAPIKANAL', d.id, null, t('Kanal {id}: kanal yüksekliği {depth} mm kapı iç yüzüne ({zDoor} mm) sığmıyor', { id: d.id, depth: fmt(d.depth, 0), zDoor: fmt(zDoor, 1) }), { depth: d.depth, door: r1(zDoor) });
  }
  // (3) kapı cihazları: x'e göre süpürme (kapı cihazı sayısı az; plaka nesneleri sıralı listede ikili arama yerine doğrusal tarama)
  const others = [
    ...M.devices.map((p) => ({ id: p.key, tag: p.tag, r: p, z1: zSpan(p, M.railH)[1], kind: 'cihaz' })),
    ...M.ducts.map((d) => ({ id: d.id, tag: `kanal ${d.id}`, r: d, z1: d.depth, kind: 'kanal' })),
  ].sort((a, b) => a.r.x - b.r.x);
  for (const k of M.door) {
    const zBack = zDoor - k.d;
    if (k.fx < -0.01 || k.fy < -0.01 || k.fx + k.w > M.enc.W + 0.01 || k.fy + k.h > M.enc.H + 0.01) {
      add('PANO.CAKISMA', 'KAPIDISI', k.key, null, t('{tag}: kapı cihazı muhafaza ön yüzü dışına taşıyor', { tag: k.tag }), { x: k.fx, y: k.fy });
    }
    if (zBack < -EPS) add('PANO.CAKISMA', 'KAPICIHAZ', k.key, null, t('{tag}: kapı cihazı derinliği {d} mm muhafaza derinliğini aşıyor', { tag: k.tag, d: fmt(k.d, 0) }), { back: r1(zBack) });
    for (const o of others) {
      if (o.r.x > k.x + k.w) break;
      if (!planOverlap(k, o.r)) continue;
      const gap = zBack - o.z1;
      if (gap < -EPS) add('PANO.CAKISMA', 'KAPICIHAZ', k.key, o.id, t('{tag} (kapı) ile {tag2} çakışıyor: derinlikte {gap} mm örtüşme', { tag: k.tag, tag2: o.tag, gap: fmt(-gap, 1) }), { gap: r1(gap) });
      else if (o.kind === 'cihaz' && gap < num(M.doorDevGap, 0) - EPS) add('PANO.ACIKLIK', 'KAPICIHAZ', k.key, o.id, t('{tag} (kapı) / {tag2}: arada {gap} mm < {doorDevGap} mm', { tag: k.tag, tag2: o.tag, gap: fmt(gap, 1), doorDevGap: fmt(M.doorDevGap, 0) }), { gap: r1(gap) });
    }
  }
  return out;
}

// ---------------------------------------------------------------- tel güzergâhından kanal doluluğu

/** Tel dış çapı yedeği (katalog / tablo verilmezse): d ≈ 1,6·√S + 1,4 mm — KABA yaklaşım (H07V-K benzeri tek damar) */
export const odFallback = (S) => 1.6 * Math.sqrt(Math.max(0, +S || 0)) + 1.4;

/** Aralık listesini birleştirir ([[a,b],…] → sıralı, örtüşmesiz) */
export function mergeIntervals(list) {
  const s = list.filter(([a, b]) => b - a > EPS).sort((p, q) => p[0] - q[0]);
  const out = [];
  for (const [a, b] of s) { const l = out[out.length - 1]; if (l && a <= l[1] + EPS) l[1] = Math.max(l[1], b); else out.push([a, b]); }
  return out;
}

/** Kanal ekseni ve açıklığı: {axis:'x'|'y', c (eksen koordinatı), lo, hi, half (yarı genişlik)} */
function ductAxis(d) {
  const hz = d.orient === 'h';
  return hz ? { axis: 'x', c: d.y + d.h / 2, lo: Math.min(d.x, d.x + d.w), hi: Math.max(d.x, d.x + d.w), half: Math.abs(d.h) / 2 }
    : { axis: 'y', c: d.x + d.w / 2, lo: Math.min(d.y, d.y + d.h), hi: Math.max(d.y, d.y + d.h), half: Math.abs(d.w) / 2 };
}

/** Telin kanal içindeki eksen aralıkları (yolun kanal ekseni üstündeki parçaları, kanal boyuna kırpılmış) */
export function wireIntervals(path, d, tol = 1) {
  const A = ductAxis(d);
  const out = [];
  for (let i = 1; i < (path?.length || 0); i++) {
    const [x0, y0] = path[i - 1], [x1, y1] = path[i];
    const along = A.axis === 'x' ? Math.abs(y0 - A.c) <= tol && Math.abs(y1 - A.c) <= tol : Math.abs(x0 - A.c) <= tol && Math.abs(x1 - A.c) <= tol;
    if (!along) continue;
    const a = A.axis === 'x' ? Math.min(x0, x1) : Math.min(y0, y1), b = A.axis === 'x' ? Math.max(x0, x1) : Math.max(y0, y1);
    const lo = Math.max(a, A.lo), hi = Math.min(b, A.hi);
    if (hi - lo > EPS) out.push([lo, hi]);
  }
  return mergeIntervals(out);
}

/**
 * Tel güzergâhlarından (src/cabinet/vwire.js routeAll → wires) kanal doluluğu. Her kanal boyunca kesit kesit Σ π·d²/4
 * toplanır (süpürme); en dolu kesit kanalın doluluğudur: doluluk = max_s Σ_{tel ∋ s} π·d_tel²/4 ÷ A_iç.
 * Kanalı kullandığı bilinen (wire.ducts) ama yolu eksen üstünde bulunamayan tel kanalın tüm boyunca sayılır (güvenli taraf).
 * @param {object[]} ducts kanal geometrisi ({id, orient, x, y, w, h, area} — src/cabinet.js ductGeometry ya da layout.ducts + duct.area)
 * @param {object[]} wires vwire telleri ({key, cs, kind, path, ducts})
 * @param {{limit?, warn?, odOf?: (S)=>mm, tol?}} o limit: proje sınırı (oran)
 * @returns {[{id, orient, n, Awires, Anet, fill, at, status:'ok'|'info'|'over'|'unchecked', limit, wires: string[]}]}
 */
export function routeDuctFill(ducts, wires, o = {}) {
  const limit = num(o.limit, CHECK_DEFAULTS.fillLimit), warn = num(o.warn, CHECK_DEFAULTS.fillWarn);
  const odOf = typeof o.odOf === 'function' ? o.odOf : odFallback;
  const tol = num(o.tol, 1);
  const out = [];
  for (const d of ducts || []) {
    const Anet = pos(d.area ?? d.duct?.area);
    const A = ductAxis(d);
    const ev = [];
    const keys = [];
    for (const w of wires || []) {
      if (w.kind === 'ray') continue;
      const listed = Array.isArray(w.ducts) && w.ducts.includes(d.id);
      let iv = wireIntervals(w.path, d, tol);
      if (!iv.length && listed) iv = [[A.lo, A.hi]];
      if (!iv.length) continue;
      if (Array.isArray(w.ducts) && w.ducts.length && !listed) continue; // eksen çakışması ama bu kanal kullanılmıyor
      const od = odOf(+w.cs || 0);
      const a = Math.PI * od * od / 4;
      for (const [lo, hi] of iv) { ev.push([lo, a, 1]); ev.push([hi, -a, -1]); }
      keys.push(w.key);
    }
    // aynı noktada önce çıkanlar (uç uca değen iki tel aynı kesitte sayılmaz)
    ev.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    let cur = 0, n = 0, best = 0, bestN = 0, at = null;
    for (const [t, a, k] of ev) { cur += a; n += k; if (cur > best + 1e-9) { best = cur; bestN = n; at = t; } }
    const fill = Anet ? best / Anet : null;
    const status = fill == null ? 'unchecked' : fill > limit + 1e-9 ? 'over' : fill > warn + 1e-9 ? 'info' : 'ok';
    out.push({ id: d.id, orient: d.orient, n: bestN, Awires: r1(best), Anet: Anet ? r1(Anet) : null, fill: fill == null ? null : r3(fill), at: at == null ? null : r1(at), status, limit, warn, wires: keys });
  }
  return out;
}

// ---------------------------------------------------------------- ısıl entegrasyon girdileri

/**
 * Cihaz yükseklikleri (ısıl profil için): her yerleşen cihazın üst kenarının muhafaza tabanından yüksekliği.
 * @returns {[{key, tag, label, zTop, zMid, rail}]}  zTop/zMid: mm, muhafaza iç tabanından (ön görünüş y)
 */
export function deviceHeights(A) {
  const P = A?.layout?.plate || {};
  const y0 = num(P.y0, 0);
  return (A?.pack?.placed || []).map((p) => ({ key: p.key, tag: p.tag, label: p.label, zTop: r1(y0 + +p.y + +p.h), zMid: r1(y0 + +p.y + +p.h / 2), rail: p.rail, kind: p.kind }));
}

/** Katalog kaydından cihazın sabit kaybı [W] (P_W; yoksa n·Pv — In'de, güvenli taraf) ya da null */
export function recordFixedLoss(rec, poles = 1) {
  const L = rec?.losses;
  if (!L) return null;
  if (isFinite(+L.P_W) && L.P_W !== null && L.P_W !== '') return { P: Math.max(0, +L.P_W), basis: 'P_W' };
  const pv = Array.isArray(L.table) && L.table.length ? null : L.Pv_W_per_pole_at_In;
  if (pv != null && isFinite(+pv)) return { P: Math.max(1, poles) * Math.max(0, +pv), basis: t('n·Pv (In\'de)') };
  if (Array.isArray(L.table) && L.table.length) { const tb = [...L.table].sort((a, b) => b[0] - a[0]); return { P: Math.max(1, poles) * Math.max(0, +tb[0][1]), basis: t('n·Pv (tablo üst)') }; }
  return null;
}

/**
 * Elle eklenen pano cihazlarının (cab.extra) ısıl kayıp satırları: katalog kaydı (losses.P_W ya da n·Pv) ya da öğedeki Pv [W].
 * Satır anahtarı yerleşim öğesiyle aynıdır (e:i:q) — ısı yoğunluğu haritası bununla eşleşir.
 * @returns {[{key, label, P, src}]}
 */
export function extraLossRows(extra, lookup = () => null) {
  const out = [];
  (Array.isArray(extra) ? extra : []).forEach((x, i) => {
    const rec = x?.catalogId ? (() => { try { return lookup(x.catalogId); } catch { return null; } })() : null;
    const fromRec = rec ? recordFixedLoss(rec, Math.round(num(x.poles, 1)) || 1) : null;
    const man = num(x.Pv, NaN);
    const P = isFinite(man) && man >= 0 ? man : fromRec?.P;
    if (P == null) return;
    const qty = extraQty(x).n;
    const src = isFinite(man) && man >= 0 ? 'elle' : `katalog ${rec.id} (${fromRec.basis})`;
    for (let q = 0; q < qty; q++) {
      const tag = x.tag ? `${x.tag}${qty > 1 ? '.' + (q + 1) : ''}` : `-K${i + 1}${qty > 1 ? '.' + (q + 1) : ''}`;
      out.push({ key: `e:${i}:${q}`, label: `${tag} ${x.name || t('Ek cihaz')}`, P, src });
    }
  });
  return out;
}

/**
 * Isıl hesabın ek satırları: elle eklenen cihazlar (cab.extra) + şemadaki kontaktör, röle, sürücü ve PLC. Kaybı katalogda ya da öğede
 * yazılı olmayan cihaz `eksik` işaretli satırdır (0 W sayılmaz: sonuç "uygun" olamaz); kayıp PANOISI tablosunda elle yazılır ya da satır kapatılır.
 * @param {{extra?: object[], settings?: object}} cab  @param {object|null} schem  src/cabinet/schemdev.js schemForPanel
 * @returns {{key, label, P?, src?, eksik?: true, tag?}[]}
 */
export function lossExtras(cab, schem, lookup = () => null) {
  const own = Array.isArray(cab?.extra) ? cab.extra : [], out = extraLossRows(own, lookup), have = new Set(out.map((x) => x.key.split(':')[1]));
  own.forEach((x, i) => {
    if (have.has(String(i))) return;
    const qty = extraQty(x).n; // kaybı bilinenlerle aynı: her cihaz ayrı satır (tek satıra yazılan kayıp bütün adedin sayılmasın)
    for (let q = 0; q < qty; q++) out.push({ key: `e:${i}:${q}`, tag: x.tag || '', label: `${x.tag || `-K${i + 1}`}${qty > 1 ? '.' + (q + 1) : ''} ${x.name || t('Ek cihaz')}`, eksik: true });
  });
  if (!schem || cab?.settings?.schem === false) return out;
  const tags = new Set(own.map((x) => x.tag).filter(Boolean)), seen = new Map();
  for (const x of [...schem.devices, ...(schem.plc || [])]) {
    if (tags.has(x.tag)) continue;
    // anahtar etikettir: şema yeniden üretilince (yeni UID) elle yazılmış kayıp kaybolmaz; at: yerleşim anahtarı (ısı yoğunluğu)
    const n = (seen.get(x.tag) || 0) + 1, id = { key: `s:${x.tag}${n > 1 ? `#${n}` : ''}`, at: x.key, label: `${x.tag} ${x.name}` };
    seen.set(x.tag, n);
    const [r] = extraLossRows([x], lookup);
    out.push(r ? { ...r, ...id } : { ...id, tag: x.tag, eksik: true });
  }
  return out;
}

/**
 * Isı yoğunluğu haritası (P11): her ray / plaka sırası için Σ P ÷ sıra alanı [W/dm²]. P: ısıl kayıp satırlarından
 * (anahtar eşleşmesi: main, c:<devre>, r:<devre>, e:i:q). Eşleşmeyen kayıplar (iletken, bara, elle) "dağıtılmamış" toplanır.
 * @returns {{rows: [{rail, kind, y, P, area, density, n}], unassigned, total}}
 */
export function heatDensity(A, lossRows) {
  const byKey = new Map();
  for (const r of lossRows || []) if (r && !r.off && r.key) byKey.set(r.at || r.key, (byKey.get(r.at || r.key) || 0) + (+r.P || 0));
  const used = new Set();
  const rows = (A?.layout?.rails || []).map((rl) => {
    let P = 0, n = 0;
    for (const p of A?.pack?.placed || []) {
      if (p.rail !== rl.id) continue;
      const k = byKey.has(p.key) ? p.key : null;
      if (k && !used.has(k)) { P += byKey.get(k); used.add(k); n++; }
    }
    const area = Math.max(1e-9, (rl.x1 - rl.x0) * rl.h) / 1e4; // dm²
    return { rail: rl.id, kind: rl.kind, role: rl.role || '', y: rl.y, P: r1(P), area: r3(area), density: r3(P / area), n };
  });
  let unassigned = 0;
  for (const [k, P] of byKey) if (!used.has(k)) unassigned += P;
  const total = [...byKey.values()].reduce((a, b) => a + b, 0);
  return { rows, unassigned: r1(unassigned), total: r1(total) };
}
