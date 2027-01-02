// Harita dosyası okuyucularının (GeoJSON, KML, SHP) ortak sonucu, sorun listesi, sınırları ve halka denetimi (rc.9). Saf modül.
//
// Ortak sonuç:
//   { crs: sistem kimliği | null, crsReason: string, complete: boolean, features: [...], problems: [...] }
//   nesne:  { type: 'polygon' | 'line' | 'point', rings | lines | points, props, name, place }
//     rings:  [{ points: [[x, y(, z)], …], hole: boolean, part: number }]  — kapanış köşesi yinelenmez; part: çoklu çokgenin parçası
//     lines:  [[[x, y], …], …]      points: [[x, y], …]
//   sorun:  { level: 'error' | 'warn' | 'info', code, message, feature?: nesne sırası (0'dan) }
//   complete false: dosyanın bir bölümü okunamadı ya da atlandı; nedeni problems içinde 'error' düzeyindedir.
import { t } from '../i18n.js';
import { TURKEY_BOX, toGeodetic } from './crs.js';

const MB = 1024 * 1024;
/**
 * Sınırlar: dosya boyutu (bayt / karakter), iç içelik, bildirilen sorun sayısı; bellek için öğe sayıları (küçük dosya ya da
 * küçük arşiv milyonlarca boş öğeye açılabilir): maxItems GeoJSON dizi + nesne, maxNodes XML öğesi, maxPoints KML noktası,
 * maxCells DBF satır × alan; maxWork bir dosyanın halka denetimlerindeki toplam karşılaştırma.
 */
export const GEO_LIMITS = Object.freeze({ maxBytes: 100 * MB, maxDepth: 64, maxProblems: 500, maxItems: 1e7, maxNodes: 2e6, maxPoints: 5e6, maxCells: 2e7, maxWork: 5e8 });

/** Okuma sonucu toplayıcısı */
export function makeResult({ maxProblems = GEO_LIMITS.maxProblems } = {}) {
  const res = { crs: null, crsReason: '', complete: true, features: [], problems: [] };
  let dropped = 0;
  const say = (level, code, message, place = '', feature) => {
    if (level === 'error') res.complete = false;
    if (res.problems.length >= maxProblems) { dropped++; return; }
    res.problems.push({ level, code, message: place ? `${place}: ${message}` : message, ...(feature === undefined ? {} : { feature }) });
  };
  return {
    res,
    /** Kalan denetim işi; checkRings azaltır */
    work: GEO_LIMITS.maxWork,
    /** Nesne sonuca girmediyse: from sırasından sonraki sorunların nesne numarası silinir (numara sonraki nesneyi göstermesin) */
    unlink(from) { for (const p of res.problems.slice(from)) delete p.feature; },
    error: (code, message, place, feature) => say('error', code, message, place, feature),
    warn: (code, message, place, feature) => say('warn', code, message, place, feature),
    info: (code, message, place, feature) => say('info', code, message, place, feature),
    /** Dosyanın bütünü okunamadı: nesne verilmez */
    fail(code, message, place) { res.features = []; say('error', code, message, place); return this.done(); },
    done() {
      if (dropped) { res.problems.push({ level: 'warn', code: 'more', message: t('{n} sorun daha var, listelenmedi', { n: dropped }) }); dropped = 0; }
      return res;
    },
  };
}
export const tooBig = (size, max) => t('Dosya çok büyük ({size} MB); sınır {max} MB', { size: Math.ceil(size / MB), max: Math.round(max / MB) });
export const tooMany = (max) => t('Dosyada çok fazla öğe var (sınır {max})', { max });
/** Türün iletide yazılacak adı (dosyadan gelir: dizgi olmayabilir) */
export const typeName = (v) => (typeof v === 'string' ? v.slice(0, 40) : '?');
/** Metin → (konum → "satır …, sütun …") işlevi; satır başları ilk kullanımda bir kez taranır */
export function placer(text) {
  let nl = null;
  return (pos) => {
    if (!nl) { nl = [-1]; for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) nl.push(i); }
    let a = 0, b = nl.length - 1;
    while (a < b) { const m = (a + b + 1) >> 1; if (nl[m] < pos) a = m; else b = m - 1; }
    return t('satır {line}, sütun {col}', { line: a + 1, col: pos - nl[a] });
  };
}
/** Yinelenen alan adlarına ek: ilk ad olduğu gibi, sonra "ad_", "ad_2", "ad_3" …; sayaç ada bağlıdır, her yinelemede baştan aranmaz */
export function uniqueNamer() {
  const used = new Set(), next = new Map();
  return (name) => {
    let k = name, n = next.get(name) || 0;
    while (used.has(k)) { n++; k = n === 1 ? `${name}_` : `${name}_${n}`; }
    next.set(name, n); used.add(k);
    return k;
  };
}
const NAME_KEYS = ['name', 'ad', 'adi'];
/** Nesnenin adı: name / ad / adi özelliği (büyük küçük harf ayrımsız), yoksa null */
export function nameOf(props) {
  for (const k of Object.keys(props)) if (NAME_KEYS.includes(k.toLowerCase()) && typeof props[k] === 'string' && props[k].trim()) return props[k].trim();
  return null;
}
export const objectPlace = (n) => t('nesne {n}', { n });
export const recordPlace = (n) => t('kayıt {n}', { n });

/** Metin çözücü: BOM, sonra bildirilen kodlama, yoksa UTF-8 (geçersiz bayt varsa hata). Dönüş { text } | { problem } */
export function decodeText(bytes, declared = null) {
  if (typeof bytes === 'string') return { text: bytes.charCodeAt(0) === 0xFEFF ? bytes.slice(1) : bytes };
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let label = declared || 'utf-8';
  if (u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) label = 'utf-8';
  else if (u8[0] === 0xFF && u8[1] === 0xFE) label = 'utf-16le';
  else if (u8[0] === 0xFE && u8[1] === 0xFF) label = 'utf-16be';
  let dec;
  try { dec = new TextDecoder(label, { fatal: true }); } catch { return { problem: t('Tanınmayan metin kodlaması: {name}', { name: label }) }; }
  try { return { text: dec.decode(u8) }; } catch { return { problem: t('Metin {name} olarak çözülemiyor: geçersiz bayt', { name: label }) }; }
}

const samePt = (a, b) => a[0] === b[0] && a[1] === b[1];
/**
 * Dosyadaki halkayı ortak biçime getirir: kapanış köşesi atılır; kapanmamış ve az köşeli halka bildirilir.
 * Yinelenen köşe silinmez, yalnız bildirilir (checkRings). Dönüş: nokta dizisi ya da null (alan oluşturmuyor)
 */
export function closeRing(pts, out, place, feature) {
  let p = pts;
  if (p.length > 1 && samePt(p[0], p[p.length - 1])) p = p.slice(0, -1);
  else out.warn('unclosed', t('halka kapanmamış; son köşe ilk köşeye bağlandı'), place, feature);
  const distinct = [];
  for (let i = 0; i < p.length && distinct.length < 3; i++) if (!distinct.some((q) => samePt(q, p[i]))) distinct.push(p[i]);
  if (distinct.length < 3) { out.error('few-points', t('halkada en az 3 farklı köşe gerekir; atlandı'), place, feature); return null; }
  return p;
}

// ------------------------------------------------------------------ halka geometrisi

/** İşaretli düzlem alanı (saat yönünün tersi artı); ilk köşeye indirgenmiş çapraz çarpım formülü */
export function signedArea(p) {
  let s = 0;
  const [ox, oy] = p[0] || [0, 0];
  for (let i = 1; i + 1 < p.length; i++) s += (p[i][0] - ox) * (p[i + 1][1] - oy) - (p[i + 1][0] - ox) * (p[i][1] - oy);
  return s / 2;
}
/** Nokta halkanın içinde mi: 1 iç, 0 sınırda, −1 dış (ışın yöntemi) */
export function pointInRing([x, y], p) {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const ax = p[j][0] - x, ay = p[j][1] - y, bx = p[i][0] - x, by = p[i][1] - y, c = ax * by - bx * ay;
    if (c === 0 && ax * bx <= 0 && ay * by <= 0) return 0;
    if ((ay > 0) !== (by > 0) && (c > 0) === (by > ay)) inside = !inside;
  }
  return inside ? 1 : -1;
}
/**
 * Halkanın içinde, sınırından uzakça bir nokta: köşe yüksekliklerinin en geniş boşluğunun ortasındaki yatay doğrunun en uzun
 * iç parçasının ortası. Alanı olmayan halkada null.
 */
export function interiorPoint(p) {
  const ys = Float64Array.from(p, (q) => q[1]).sort();
  let y = NaN, gap = 0;
  for (let i = 1; i < ys.length; i++) if (ys[i] - ys[i - 1] > gap) { gap = ys[i] - ys[i - 1]; y = ys[i - 1] + gap / 2; }
  const xs = [];
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[j], b = p[i];
    if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]));
  }
  xs.sort((a, b) => a - b);
  let best = null, w = 0;
  for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > w) { w = xs[i + 1] - xs[i]; best = [xs[i] + w / 2, y]; }
  return best;
}
/** Halkanın sınır kutusu [minX, minY, maxX, maxY] */
export function boxOf(p) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const q of p) { if (q[0] < b[0]) b[0] = q[0]; if (q[1] < b[1]) b[1] = q[1]; if (q[0] > b[2]) b[2] = q[0]; if (q[1] > b[3]) b[3] = q[1]; }
  return b;
}
/** Halkaların iç içelik bilgisi: { points, area (mutlak), box, inner: iç nokta } */
export const ringInfo = (points) => ({ points, area: Math.abs(signedArea(points)), box: boxOf(points), inner: interiorPoint(points) });
/**
 * a halkası b'nin içinde mi (kesişmeyen halkalar; değme serbest). Köşeye değil iç noktaya bakılır: eğik kenara değen köşe
 * yuvarlama yüzünden 1e-10 m dışarıda çıkabilir.
 */
export function ringInside(a, b) {
  const tol = 32 * Number.EPSILON * Math.max(1, Math.abs(b.box[0]), Math.abs(b.box[1]), Math.abs(b.box[2]), Math.abs(b.box[3]));
  if (!(a.area <= b.area) || a.box[0] < b.box[0] - tol || a.box[1] < b.box[1] - tol || a.box[2] > b.box[2] + tol || a.box[3] > b.box[3] + tol) return false;
  return !!a.inner && pointInRing(a.inner, b.points) >= 0;
}
/**
 * Alanı olan halka yapısı: her deliğin hemen dışında bir dış sınır, her dış sınırın hemen dışında ya bir delik ya da hiçbir şey olmalı.
 * Dışarıda kalan delikte ve aynı türden iç içe halkalarda false. Kesişme aranmaz (findCrossings).
 * @param {{points, hole}[]} rings
 */
export function ringsNested(rings) {
  if (rings.length < 2) return rings.every((r) => !r.hole);
  const info = rings.map((r) => ringInfo(r.points)), around = rings.map(() => -1);
  let active = []; // sol kenarı geçilmiş, sağ kenarı geçilmemiş halkalar: saran halka bunlardan biridir
  const x = (i) => info[i].box, wide = rings.map((_, i) => i).sort((a, b) => x(a)[0] - x(b)[0]);
  const tol = 1e-12 * info.reduce((m, q) => Math.max(m, Math.abs(q.box[0]), Math.abs(q.box[2])), 1); // ringInside payından geniş
  for (const a of wide) {
    active = active.filter((b) => x(b)[2] >= x(a)[0] - tol);
    for (const b of active) for (const [i, j] of [[a, b], [b, a]]) if ((around[i] < 0 || info[j].area < info[around[i]].area) && ringInside(info[i], info[j])) around[i] = j;
    active.push(a);
  }
  return rings.every((r, i) => (around[i] < 0 ? !r.hole : !rings[around[i]].hole !== !r.hole));
}
/** Halkadaki ardışık yinelenen köşelerin sıraları (0'dan; ikinci köşenin sırası) */
export function duplicateVertices(p) {
  const out = [];
  for (let i = 0; i < p.length; i++) if (p.length > 1 && samePt(p[i], p[(i + p.length - 1) % p.length])) out.push(i);
  return out;
}

/**
 * Halkaların kendisiyle ve birbiriyle kesişmesi. Kenarlar x'e göre sıralanır, x aralığı örtüşen çiftler denetlenir.
 * @param {number[][][]} rings nokta dizileri (kapanış köşesi yok)
 * @returns {{hits: {kind: 'cross'|'touch'|'overlap', a: [halka, köşe], b: [halka, köşe], x, y}[], finished: boolean, tests: number}}
 *   köşe: kenarın başladığı köşe (0'dan). finished false: iş sınırı ya da kayıt sınırı aşıldı, denetim bitmedi.
 */
export function findCrossings(rings, { maxTests = 2e8, maxHits = 200 } = {}) {
  let n = 0, big = 0;
  for (const r of rings) n += r.length;
  const [ox, oy] = rings.find((r) => r.length)?.[0] || [0, 0];
  const X1 = new Float64Array(n), Y1 = new Float64Array(n), X2 = new Float64Array(n), Y2 = new Float64Array(n), R = new Int32Array(n), V = new Int32Array(n), next = new Int32Array(n);
  let m = 0;
  rings.forEach((r, ri) => {
    const first = m;
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      big = Math.max(big, Math.abs(a[0]), Math.abs(a[1]));
      if (samePt(a, b)) continue; // sıfır uzunluklu kenar: yinelenen köşe ayrıca bildirilir
      X1[m] = a[0] - ox; Y1[m] = a[1] - oy; X2[m] = b[0] - ox; Y2[m] = b[1] - oy; R[m] = ri; V[m] = i; next[m] = m + 1; m++;
    }
    if (m > first) next[m - 1] = first;
  });
  const tol = 8 * Number.EPSILON * big; // koordinatın kendi yuvarlama hatası
  const minX = new Float64Array(m), maxX = new Float64Array(m), order = new Uint32Array(m);
  for (let i = 0; i < m; i++) { minX[i] = Math.min(X1[i], X2[i]) - tol; maxX[i] = Math.max(X1[i], X2[i]) + tol; order[i] = i; }
  order.sort((a, b) => minX[a] - minX[b]);
  const hits = [], seen = new Set();
  const hit = (kind, p, q, x, y) => {
    const i = Math.min(p, q), j = Math.max(p, q); // dosyadaki sıra: önce küçük numaralı kenar
    const key = kind === 'cross' ? `${i} ${j}` : `${kind} ${Math.min(R[i], R[j])} ${Math.max(R[i], R[j])} ${x} ${y}`;
    if (seen.has(key)) return;
    seen.add(key); hits.push({ kind, a: [R[i], V[i]], b: [R[j], V[j]], x: x + ox, y: y + oy });
  };
  // (px, py) noktasının i kenarına uzaklığı tol içinde mi
  const on = (px, py, i) => {
    const dx = X2[i] - X1[i], dy = Y2[i] - Y1[i], l2 = dx * dx + dy * dy, u = Math.max(0, Math.min(1, ((px - X1[i]) * dx + (py - Y1[i]) * dy) / l2));
    return Math.hypot(px - X1[i] - u * dx, py - Y1[i] - u * dy) <= tol;
  };
  const test = (i, j) => {
    const shared = next[i] === j ? 1 : next[j] === i ? 2 : 0;
    const contacts = [];
    const push = (x, y) => { if (!contacts.some((c) => Math.hypot(c[0] - x, c[1] - y) <= 2 * tol)) contacts.push([x, y]); };
    if (on(X1[i], Y1[i], j)) push(X1[i], Y1[i]);
    if (on(X2[i], Y2[i], j)) push(X2[i], Y2[i]);
    if (on(X1[j], Y1[j], i)) push(X1[j], Y1[j]);
    if (on(X2[j], Y2[j], i)) push(X2[j], Y2[j]);
    if (contacts.length > 1) { hit('overlap', i, j, contacts[0][0], contacts[0][1]); return; }
    if (contacts.length) { if (!shared) hit('touch', i, j, contacts[0][0], contacts[0][1]); return; }
    if (shared) return;
    const rx = X2[i] - X1[i], ry = Y2[i] - Y1[i], sx = X2[j] - X1[j], sy = Y2[j] - Y1[j], qx = X1[j] - X1[i], qy = Y1[j] - Y1[i];
    const den = rx * sy - ry * sx, u = (qx * sy - qy * sx) / den, w = (qx * ry - qy * rx) / den;
    if (u > 0 && u < 1 && w > 0 && w < 1) hit('cross', i, j, X1[i] + u * rx, Y1[i] + u * ry);
  };
  const active = new Uint32Array(m);
  let na = 0, tests = 0;
  for (let k = 0; k < m; k++) {
    const i = order[k], lo = Math.min(Y1[i], Y2[i]) - tol, hi = Math.max(Y1[i], Y2[i]) + tol, x = minX[i];
    let w = 0;
    tests += na;
    for (let q = 0; q < na; q++) {
      const j = active[q];
      if (maxX[j] < x) continue;
      active[w++] = j;
      if ((Y1[j] < lo && Y2[j] < lo) || (Y1[j] > hi && Y2[j] > hi)) continue;
      test(i, j);
    }
    na = w; active[na++] = i;
    if (tests > maxTests || hits.length >= maxHits) return { hits, finished: k === m - 1, tests };
  }
  return { hits, finished: true, tests };
}

/**
 * Tek-çift kuralıyla alan (bir noktayı tek sayıda halka sarıyorsa içeridedir). Kenarlar köşeler dışında kesişmemelidir;
 * iş sınırı aşılırsa NaN.
 */
function evenOddArea(rings, maxWork = 5e7) {
  const [ox, oy] = rings[0][0], E = [], ys = [];
  for (const r of rings) r.forEach((a, i) => {
    const b = r[(i + 1) % r.length], [p, q] = a[1] < b[1] ? [a, b] : [b, a];
    ys.push(a[1] - oy);
    if (p[1] < q[1]) E.push([p[1] - oy, q[1] - oy, p[0] - ox, (q[0] - p[0]) / (q[1] - p[1])]);
  });
  E.sort((a, b) => a[0] - b[0]); ys.sort((a, b) => a - b);
  let active = [], k = 0, sum = 0, work = 0;
  for (let i = 0; i + 1 < ys.length; i++) {
    const y0 = ys[i], y1 = ys[i + 1];
    if (!(y1 > y0)) continue;
    while (k < E.length && E[k][0] <= y0) active.push(E[k++]);
    active = active.filter((e) => e[1] > y0);
    if ((work += active.length) > maxWork) return NaN;
    const y = (y0 + y1) / 2, xs = active.map((e) => e[2] + (y - e[0]) * e[3]).sort((a, b) => a - b);
    for (let j = 0; j + 1 < xs.length; j += 2) sum += (xs[j + 1] - xs[j]) * (y1 - y0);
  }
  return sum;
}
/**
 * Halkaların sınırı kesişiyor mu: 'cross' (kesişiyor ya da bir bölgeyi iki kez sarıyor: alan belirsiz), 'unfinished' (denetim bitmedi), null.
 * Köşede kesişme findCrossings'te yalnız değmedir; değme varsa işaretli alan, tek-çift kuralının alanıyla karşılaştırılır.
 * @param {{points, hole}[]} rings   @param {{hits, finished}} found findCrossings sonucu
 */
export function crossState(rings, found = findCrossings(rings.map((r) => r.points))) {
  if (found.hits.some((h) => h.kind === 'cross')) return 'cross';
  if (!found.finished) return 'unfinished';
  if (!found.hits.length) return null;
  let net = 0, sum = 0, size = 0, len = 0;
  for (const { points: p, hole } of rings) {
    const a = Math.abs(signedArea(p));
    net += hole ? -a : a; sum += a;
    p.forEach((q, i) => { const o = p[(i + 1) % p.length]; len += Math.hypot(o[0] - q[0], o[1] - q[1]); size = Math.max(size, Math.abs(q[0]), Math.abs(q[1])); });
  }
  const area = evenOddArea(rings.map((r) => r.points));
  return Number.isNaN(area) ? 'unfinished' : Math.abs(area - net) > 1e-9 * sum + 32 * Number.EPSILON * size * len ? 'cross' : null;
}

/** Çokgen nesnesinin denetimi: yinelenen köşe, kesişme, değme, dışarıda kalan delik, iç içe aynı tür halka. Sorunları out'a yazar, veriyi değiştirmez. */
export function checkRings(rings, out, place, feature) {
  const pts = rings.map((r) => r.points);
  pts.forEach((p, k) => {
    const d = duplicateVertices(p);
    if (d.length) out.warn('duplicate', t('{ring}. halkada {n} yinelenen köşe (ilki: köşe {v})', { ring: k + 1, n: d.length, v: d[0] + 1 }), place, feature);
  });
  const { hits, finished, tests } = findCrossings(pts, { maxTests: Math.min(2e8, out.work) });
  out.work = Math.max(0, out.work - tests);
  for (const h of hits) {
    const v = { a: `${h.a[0] + 1}.${h.a[1] + 1}`, b: `${h.b[0] + 1}.${h.b[1] + 1}`, x: +h.x.toFixed(7), y: +h.y.toFixed(7) };
    if (h.kind === 'cross') out.warn('crossing', t('sınır kendini kesiyor: kenar {a} ile {b} (halka.köşe), yer {x}, {y}', v), place, feature);
    else if (h.kind === 'overlap') out.warn('overlap', t('kenarlar üst üste: {a} ile {b} (halka.köşe), yer {x}, {y}', v), place, feature);
    else out.info('touch', t('sınır kendine değiyor: kenar {a} ile {b} (halka.köşe), yer {x}, {y}', v), place, feature);
  }
  // Kesişen kenar yokken sınır bir köşede kendini kesebilir
  if (finished && hits.length && !hits.some((h) => h.kind === 'cross') && crossState(rings, { hits, finished }) && ringsNested(rings)) out.warn('crossing', t('sınır bir köşede kendini kesiyor; alan belirsiz'), place, feature);
  if (!finished) out.warn('check-stopped', t('Kesişme denetimi bitirilemedi: çok fazla kenar ya da kesişme var'), place, feature);
  if (rings.length < 2) return;
  const info = pts.map(ringInfo), parts = new Map(); // parça → { outer, holes } (halka sıraları)
  rings.forEach((r, k) => { let q = parts.get(r.part); if (!q) parts.set(r.part, q = { outer: -1, holes: [] }); if (r.hole) q.holes.push(k); else if (q.outer < 0) q.outer = k; });
  const inside = (a, b) => { out.work -= 1 + pts[b].length; return ringInside(info[a], info[b]); };
  // Aynı türden iç içe halka: alan iki kez toplanır ya da düşülür. Deliğin içindeki ada olağandır.
  const nested = (a, b) => out.warn('nested', t('{a}. halka {b}. halkanın içinde: alan iki kez sayılmış olabilir', { a: a + 1, b: b + 1 }), place, feature);
  const pairs = (list, fn) => { // x aralığı örtüşen çiftler
    const s = [...list].sort((a, b) => info[a].box[0] - info[b].box[0]);
    let active = [];
    for (const a of s) {
      active = active.filter((b) => info[b].box[2] >= info[a].box[0]); out.work -= active.length;
      for (const b of active) { if (out.work <= 0) return; if (info[a].box[1] <= info[b].box[3] && info[b].box[1] <= info[a].box[3]) { if (inside(a, b)) fn(a, b); else if (inside(b, a)) fn(b, a); } }
      active.push(a);
    }
  };
  for (const { outer, holes } of parts.values()) {
    for (const k of holes) if (out.work > 0 && (outer < 0 || !inside(k, outer))) out.warn('hole-outside', t('{ring}. halka (delik) dış sınırın dışında', { ring: k + 1 }), place, feature);
    pairs(holes, nested);
  }
  pairs([...parts.values()].map((q) => q.outer).filter((k) => k >= 0), (a, b) => { if (!parts.get(rings[b].part).holes.some((h) => inside(a, h))) nested(a, b); });
  if (out.work <= 0 && finished) out.warn('check-stopped', t('Kesişme denetimi bitirilemedi: çok fazla kenar ya da kesişme var'), place, feature);
}

/** Coğrafi aralık ve eksen sırası denetimi: sistemi değiştirmez, yalnız uyarır */
export function checkRange(out, sys) {
  if (!sys) return;
  const each = (f, fn) => { for (const r of f.rings || []) for (const p of r.points) fn(p); for (const l of f.lines || []) for (const p of l) fn(p); for (const p of f.points || []) fn(p); };
  const B = TURKEY_BOX, inTurkey = (lon, lat) => lon >= B.minLon && lon <= B.maxLon && lat >= B.minLat && lat <= B.maxLat;
  // Sistemin beklenen enlemleri: TUREF Türkiye'nin, ED50 Avrupa'nın datumudur; WGS84 dilimleri kuzey yarımküre içindir
  const lats = { TUREF: [B.minLat - 2, B.maxLat + 2], ED50: [20, 84], WGS84: [0, 84] }[sys.datum];
  const usual = (p) => { // birim (mm, km), dilim ya da sistem yanlışı: dilimin 1°'den çok dışı
    const [lat, lon] = toGeodetic(sys, p[0], p[1]);
    return Number.isFinite(lat) && (sys.kind !== 'tm' || (Math.abs(lon - sys.cm) <= sys.width / 2 + 1 && lat >= lats[0] && lat <= lats[1]));
  };
  out.res.features.forEach((f, i) => {
    if (![f.rings?.map((r) => r.points), f.lines, [f.points]].some((l) => l?.some((p) => p?.length))) return; // noktası olmayan nesne: denetlenecek değer yok
    let bad = null, swap = false, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    each(f, (p) => {
      if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
      if (sys.kind === 'geographic') { if (!bad && !(Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90)) bad = p; }
      else if (sys.kind === 'tm' && (sys.prefixed ? p[0] < 5e6 && p[1] > 8e6 : p[0] > 3e6 && p[1] < 1.2e6)) swap = true;
    });
    if (sys.kind === 'geographic') {
      if (!bad && inTurkey(y0, x0) && inTurkey(y1, x1) && !(inTurkey(x0, y0) && inTurkey(x1, y1))) out.warn('axis', t('Eksen sırası ters olabilir: değerler, önce enlemi yazılmış Türkiye koordinatlarına benziyor'), f.place, i);
    } else if (!swap) {
      const p = [[x0, y0], [x1, y1]].find((q) => !usual(q));
      if (p) out.warn('range', t('koordinat bildirilen sistemin olağan alanının dışında ({x}, {y}): sistem, dilim ya da birim (metre olmalı) yanlış olabilir', { x: p[0], y: p[1] }), f.place, i);
    }
    if (bad) out.warn('range', t('koordinat derece aralığında değil ({x}, {y}): bildirilen sistem yanlış olabilir', { x: bad[0], y: bad[1] }), f.place, i);
    if (swap) out.warn('axis', t('Eksen sırası ters: önce yukarı değer (ya da enlem) yazılmış'), f.place, i);
  });
}
