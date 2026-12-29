// Çizimdeki arazi kaynağını toplama: kural (katman + tür) → noktalar, kısıt kenarları, yüzler ve iz. Saf, DOM'suz; dönen
// uzunluklar METRE. Hiçbir nesne sessizce düşmez: alınmayanlar `zero`, `inBlock`, `badText`, `farText` ve `count` alanlarında
// sayılır. Belge: docs/features/pvterrain.md
import { parseNum } from '../i18n.js';
import { wcsPoint, normalOf } from '../ocs.js';
import { bulgePts } from '../geometry.js';
import { splinePts3 } from '../model3d.js';
import { isAcisEntity, isPolyMeshEntity, polyMeshWorld } from '../acis/doc.js';
import { mtextPlain } from '../text/mtext.js';
import { isProxyType } from '../proxy/data.js';
import { hashStr } from '../light/scenes.js';

export const KIND = { point: 1, contour: 2, brk: 3, text: 4, face: 5 };
/** Sayım alanı → kayıttaki tür adı (T.rule.kinds) */
const RULE_KIND = { point: 'point', insert: 'insert', contour: 'contour', brk: 'break', face: 'face', text: 'text' };

const layerKey = (s) => String(s ?? '0').replace(/ı/g, '\uE001').replace(/İ/g, '\uE002').toUpperCase(); // src/layerstates.js ile aynı kural
/** Aynı adı art arda soran döngüler için (50.000 nesne, birkaç katman) */
const keyMemo = () => { const m = new Map(); return (s) => { let k = m.get(s); if (k === undefined) m.set(s, k = layerKey(s)); return k; }; };
const z0 = (z) => Math.abs(z) < 1e-12;
const n0 = (v) => (v == null ? 0 : +v); // yazılmamış koordinat 0'dır; okunamayan (NaN) 0 yapılmaz → badGeom

/** wcsPoint, okunamayan (NaN) koordinatı 0 yapmadan */
const BAD = { x: NaN, y: NaN, z: NaN };
const toWcs = (e, p) => (Number.isFinite(n0(p?.x) + n0(p?.y) + n0(p?.z)) ? wcsPoint(e, p) : BAD);

/** Arazi kaynağı olabilecek nesnenin sınıfı: 'point' | 'insert' | 'line' | 'face' | 'text' | null (VoltCAD'in kendi çıktısı: null) */
function classOf(e) {
  if (!e || e.pvLayout || e.pvTerrain) return null;
  switch (e.type) {
    case 'POINT': return 'point';
    case 'INSERT': return 'insert';
    case 'LINE': case 'LWPOLYLINE': case 'POLYLINE2D': case 'POLYLINE3D': case 'SPLINE': return 'line';
    case '3DFACE': return 'face';
    case 'TEXT': case 'MTEXT': return 'text';
    default: return isPolyMeshEntity(e) ? 'face' : null;
  }
}
/** Çizginin dünya noktaları [[x, y, z]…] ve kapalılığı (çizim birimi). arcs false: yaylar kırılmaz (yalnız kot sınıfı için) */
function linePts(e, arcs = true) {
  const v = (e.vertices || []).filter((q) => !(q.flag & 16)), P = (p) => [n0(p?.x), n0(p?.y), n0(p?.z)];
  switch (e.type) {
    case 'LINE': return { pts: [P(e.startPoint), P(e.endPoint)], closed: false };
    case 'SPLINE': return { pts: splinePts3(e), closed: false };
    case 'POLYLINE3D': return { pts: v.map(P), closed: (e.flag & 1) === 1 };
    default: {
      const closed = (e.flag & 1) === 1, h = n0(e.elevation), q = [], n = v.length;
      for (let i = 0; i < n; i++) {
        q.push([n0(v[i].x), n0(v[i].y)]);
        if (!arcs || !v[i].bulge || (i === n - 1 && !closed)) continue;
        const a = bulgePts([v[i], { ...v[(i + 1) % n], bulge: 0 }], false);
        for (let j = 2; j < a.length - 2; j += 2) q.push([a[j], a[j + 1]]); // uçlar gerçek köşedir
      }
      return { pts: normalOf(e) ? q.map(([x, y]) => P(toWcs(e, { x, y, z: h }))) : q.map(([x, y]) => [x, y, h]), closed };
    }
  }
}
/** Kotları aynı olan çizgi eşyükselti eğrisidir, değilse kırık hat */
function lineClass(pts) {
  let a = Infinity, b = -Infinity;
  for (const p of pts) { if (p[2] < a) a = p[2]; if (p[2] > b) b = p[2]; }
  return b - a <= 1e-6 ? 'contour' : 'brk';
}
const facePts = (e) => ['corner1', 'corner2', 'corner3', 'corner4'].map((c) => e[c]).filter(Boolean).map((p) => [n0(p.x), n0(p.y), n0(p.z)]);
const textOf = (e) => (e.type === 'MTEXT' ? mtextPlain(e.text) : String(e.text ?? '')).trim();
/** Kot yazısının değeri; bütün metin tek sayı değilse NaN ("12 951.23" ya da iki satır: nokta no + kot, tek sayı değildir). Dil "tr"
 *  sabittir: aynı çizim her arayüz dilinde aynı kotu verir */
export const heightText = (s) => (/^[-+\u2212]?\s*[\d.,]+$/.test(s) ? parseNum(s, { lang: 'tr' }) : NaN);
function textPoint(e) {
  const p = e.type === 'MTEXT' ? e.insertionPoint : (e.halign || e.valign) && e.endPoint ? e.endPoint : e.startPoint;
  return e.type === 'MTEXT' ? { x: n0(p?.x), y: n0(p?.y) } : toWcs(e, p);
}

/** Nesnenin sayım türü ve kotunun 0 olup olmadığı: {kind: 'point'|'insert'|'contour'|'brk'|'face'|'text', zero} | null */
export function terrainKind(e) {
  const c = classOf(e);
  if (!c) return null;
  if (c === 'text') return { kind: 'text', zero: false };
  if (c === 'point') return { kind: c, zero: z0(n0(e.position?.z)) };
  if (c === 'insert') return { kind: c, zero: z0(wcsPoint(e, e.insertionPoint).z) };
  if (c === 'line') { const { pts } = linePts(e, false); return pts.length ? { kind: lineClass(pts), zero: pts.every((p) => z0(p[2])) } : null; }
  if (e.type === '3DFACE') return { kind: c, zero: facePts(e).every((p) => z0(p[2])) };
  const m = polyMeshWorld(e);
  if (!m) return { kind: c, zero: false };
  for (let i = 2; i < m.pos.length; i += 3) if (!z0(m.pos[i])) return { kind: c, zero: false };
  return { kind: c, zero: true };
}

/** POINT / INSERT kot yazısı taşıyıcısı mı: türü seçili, ya da ikisi de seçilmemiş (yalnız "Kot yazısı") */
const isCarrier = (c, kinds, R) => kinds.includes('text') && !!R.textLayer && (kinds.includes(c) || !(kinds.includes('point') || kinds.includes('insert')));
/** Okunamayan özel nesne (proxy, Civil 3D / Map AEC sınıfları) */
const isCustom = (e) => isProxyType(e.type) || /^AEC/i.test(e.type || '');
/** Arazi kaynağı olarak okunmayan ama kot taşıyan nesne: yay, daire, elips, dolu alan, katı / yüzey */
const isOther = (e) => !e.pvLayout && !e.pvTerrain && (isAcisEntity(e) || !z0(n0((e.center || e.corner1)?.z)));

/** Nesne T kaydının arazi kaynağı mı (kotu 0 olup araziye alınmayan nesne kaynak değildir: parsel sınırı aynı katmanda olabilir) */
export function isSourceEntity(e, T) {
  const c = classOf(e), R = T?.rule;
  if (!c || !R) return false;
  const kinds = R.kinds || [];
  if (c === 'text') return kinds.includes('text') && !!R.textLayer && layerKey(e.layer) === layerKey(R.textLayer);
  if (!(R.layers || []).some((l) => layerKey(l) === layerKey(e.layer))) return false;
  if ((c === 'point' || c === 'insert') && isCarrier(c, kinds, R)) return true; // kotu yazıdan gelebilir
  const q = terrainKind(e);
  return !!q && kinds.includes(RULE_KIND[q.kind]) && (!q.zero || T.zeroZ === 'use');
}

/** Blok tanımının içindeki arazi nesnelerinin katmanları (iç içe bloklar dahil). Tek, kotsuz POINT nokta sembolüdür, sayılmaz */
function blockTerrain(doc, name, memo, depth = 0) {
  if (memo.has(name)) return memo.get(name);
  const out = new Set(), flat = new Set();
  memo.set(name, out); // döngülü tanımda boş küme döner
  let nPoint = 0;
  for (const e of doc.blocks?.get(name)?.entities || []) {
    const c = classOf(e);
    if (c === 'insert') { if (depth < 16) for (const l of blockTerrain(doc, e.name, memo, depth + 1)) out.add(l); continue; }
    if (!c || c === 'text') continue;
    const q = terrainKind(e);
    if (c === 'face' || (q && !q.zero)) out.add(layerKey(e.layer));
    else if (c === 'point') { nPoint++; flat.add(layerKey(e.layer)); }
  }
  if (nPoint > 1) for (const l of flat) out.add(l);
  return out;
}

/**
 * Katman başına arazi kaynağı olabilecek nesne sayıları (pencere listesi).
 * @returns {{layer: string, point: number, insert: number, contour: number, brk: number, face: number, text: number, zero: number, inBlock: number}[]}
 *   point … face: KOTLU nesneler; zero: kotu 0 olanlar; text: tek sayı olan yazılar; inBlock: arazi nesnesi içeren blok başvurusu
 */
export function layerCensus(doc) {
  const m = new Map(), memo = new Map();
  const row = (l) => { const k = layerKey(l); let r = m.get(k); if (!r) m.set(k, r = { layer: String(l ?? '0'), point: 0, insert: 0, contour: 0, brk: 0, face: 0, text: 0, zero: 0, inBlock: 0 }); return r; };
  for (const id of doc?.order || []) {
    const e = doc.items.get(id)?.e, q = terrainKind(e);
    if (!q) continue;
    if (q.kind === 'text') { if (Number.isFinite(heightText(textOf(e)))) row(e.layer).text++; continue; }
    row(e.layer)[q.zero ? 'zero' : q.kind]++;
    if (q.kind === 'insert' && blockTerrain(doc, e.name, memo).size) row(e.layer).inBlock++;
  }
  return [...m.values()].sort((a, b) => a.layer.localeCompare(b.layer, 'tr'));
}

// ---------------------------------------------------------------- iz

const mix = (h, v) => { h = Math.imul(h ^ v, 0x5bd1e995); return h ^ (h >>> 15); };
/**
 * Çizim değeri → metre. DXF 15 anlamlı hane yazar: 1 µm'lik izde (ptHash) tam yarıya düşen değer önce o haneye indirilir, yoksa kaydedip açınca
 * öbür yana yuvarlanır ve arazi "değişti" sayılır. Oynama en çok 0,00001 mm'dir.
 */
const metre = (v, k) => { const g = v * k * 1e6; return Math.abs(g - Math.floor(g) - 0.5) < 0.02 ? +v.toPrecision(15) * k : v * k; };
/** Noktanın 1 µm'ye yuvarlanmış koordinat özeti (iki bağımsız 32 bit) */
function ptHash(P, i, kind, A, B, j) {
  let a = 0x9747b28c ^ kind, b = 0x3c6ef372 ^ kind;
  for (let c = 0; c < 3; c++) {
    const v = Math.round(P[i + c] * 1e6), hi = Math.floor(v / 4294967296), lo = v - hi * 4294967296;
    a = mix(mix(a, lo), hi); b = mix(mix(b, hi + 0x51ed27), lo ^ 0x2545f491);
  }
  A[j] = a; B[j] = b;
}
/** Toplama özeti: nesne sırasından bağımsızdır (sil + geri al nesneyi listenin sonuna koyabilir) */
function sourceKey(pts, kind, segs, faces, T) {
  const n = kind.length, A = new Int32Array(n), B = new Int32Array(n);
  let a = n | 0, b = segs.length ^ (faces.length << 8);
  for (let i = 0; i < n; i++) { ptHash(pts, 3 * i, kind[i], A, B, i); a = (a + A[i]) | 0; b = (b + B[i]) | 0; }
  for (let i = 0; i < segs.length; i += 2) { const p = segs[i], q = segs[i + 1]; a = (a + mix(0x1b873593, (A[p] + A[q]) | 0)) | 0; b = (b + mix(0x1b873593, (B[p] + B[q]) | 0)) | 0; }
  for (let i = 0; i < faces.length; i += 3) { const p = faces[i], q = faces[i + 1], r = faces[i + 2]; a = (a + mix(0x2f3a91d7, (A[p] + A[q] + A[r]) | 0)) | 0; b = (b + mix(0x2f3a91d7, (B[p] + B[q] + B[r]) | 0)) | 0; }
  const R = T.rule || {}, low = (x) => [...(x || [])].map(String).sort();
  const set = [T.zUnit ?? null, T.maxEdge ?? null, T.zeroZ ?? '', T.dupRule ?? '', T.tol ?? null, T.outK ?? null, T.zErr ?? null, low((R.layers || []).map(layerKey)), low(R.kinds), R.textLayer ? layerKey(R.textLayer) : null, R.textDist ?? null];
  return hashStr(`${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}.${JSON.stringify(set)}`);
}

// ---------------------------------------------------------------- toplama

/** Aynı koordinatlı yüz köşelerini birleştiren açık adresli tablo (yüz ağı komşuluğu korunur) */
function vertexTable(out, add) {
  let cap = 1 << 12, tab = new Int32Array(cap).fill(-1), n = 0;
  const f = new Float64Array(3), u = new Uint32Array(f.buffer);
  const slot = (x, y, z) => { f[0] = x; f[1] = y; f[2] = z; let h = 0; for (let i = 0; i < 6; i++) h = mix(h, u[i]); return h & (cap - 1); };
  const put = (j) => { let s = slot(out[3 * j], out[3 * j + 1], out[3 * j + 2]); while (tab[s] >= 0) s = (s + 1) & (cap - 1); tab[s] = j; };
  return (x, y, z) => {
    x += 0; y += 0; z += 0; // −0 → 0
    let s = slot(x, y, z);
    for (; tab[s] >= 0; s = (s + 1) & (cap - 1)) { const j = tab[s]; if (out[3 * j] === x && out[3 * j + 1] === y && out[3 * j + 2] === z) return j; }
    const j = add(x, y, z); tab[s] = j;
    if (++n * 2 > cap) { const old = tab; cap *= 2; tab = new Int32Array(cap).fill(-1); for (const q of old) if (q >= 0) put(q); }
    return j;
  };
}

/**
 * En yakın iki nokta araması (k-d ağacı): süre, noktaların dizilişinden (ızgara, tek doğru, uzak aykırı nokta) ve uzaklık sınırından
 * bağımsız olarak nokta başına logaritmiktir. → (q) => {hit: en yakının dizini | −1, d1, d2: en yakın iki uzaklık (dist içinde), yoksa ∞}
 */
function nearestTwo(C, dist) {
  const n = C.length, X = Float64Array.from(C, (c) => c.x), Y = Float64Array.from(C, (c) => c.y), I = Int32Array.from(C, (_, i) => i), wide = new Uint8Array(n);
  for (const st = [[0, n]]; st.length;) {
    const [a, b] = st.pop();
    if (b - a < 2) continue;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = a; i < b; i++) { const c = I[i]; x0 = Math.min(x0, X[c]); x1 = Math.max(x1, X[c]); y0 = Math.min(y0, Y[c]); y1 = Math.max(y1, Y[c]); }
    const m = (a + b) >> 1, V = x1 - x0 >= y1 - y0 ? X : Y;
    I.subarray(a, b).sort((p, q) => V[p] - V[q]);
    wide[m] = V === X ? 0 : 1;
    st.push([a, m], [m + 1, b]);
  }
  return (q) => {
    let d1 = Infinity, d2 = Infinity, hit = -1;
    const go = (a, b) => {
      if (a >= b) return;
      const m = (a + b) >> 1, c = I[m], d = Math.hypot(X[c] - q.x, Y[c] - q.y), s = wide[m] ? q.y - Y[c] : q.x - X[c];
      if (d <= dist + 1e-9) { if (d < d1) { d2 = d1; d1 = d; hit = c; } else if (d < d2) d2 = d; }
      if (s < 0) go(a, m); else go(m + 1, b);
      if (Math.abs(s) <= Math.min(dist, d2) + 1e-6) { if (s < 0) go(m + 1, b); else go(a, m); }
    };
    go(0, n);
    return { hit, d1, d2 };
  };
}

/** Kot yazılarını taşıyıcı noktalara bağlar. C0: [{x, y, zero}], X: [{x, y, v}] (m) → taşıyıcı no → yazı no; sayımlar cnt'ye */
function matchTexts(C0, X, dist, cnt) {
  if (!X.length) return new Map();
  const spot = new Map(); // aynı yerdeki POINT + sembol tek noktadır (1 mm)
  C0.forEach((c, i) => { const q = `${Math.round(c.x * 1000)},${Math.round(c.y * 1000)}`, g = spot.get(q); if (g) { g.all.push(i); if (!c.zero) g.zero = false; } else spot.set(q, { x: c.x, y: c.y, zero: c.zero, all: [i] }); });
  const C = [...spot.values()];
  const best = new Map();
  if (!(dist > 0) || !C.length) { cnt.far += X.length; return best; }
  const near = nearestTwo(C, dist);
  const same = (a, b) => Math.abs(a - b) <= 1e-6;
  X.forEach((q, n) => {
    const { hit, d1, d2 } = near(q);
    if (hit < 0) { cnt.far++; return; }
    if (same(d1, d2)) { cnt.far++; cnt.tie++; return; } // iki noktaya eşit uzak: hangisinin kotu bilinemez
    if (!C[hit].zero) { cnt.far++; cnt.hasZ++; return; } // en yakın noktanın kendi kotu var: yazı onundur, komşusuna verilmez
    const b = best.get(hit);
    if (!b) best.set(hit, { n, d: d1, tied: 0, bad: false });
    else if (same(b.d, d1)) { if (X[b.n].v === q.v) { cnt.far++; cnt.second++; } else { b.bad = true; b.tied++; } }
    else if (d1 < b.d) { cnt.far += 1 + b.tied; if (b.bad) cnt.tie += 1 + b.tied; else cnt.second++; best.set(hit, { n, d: d1, tied: 0, bad: false }); }
    else { cnt.far++; cnt.second++; }
  });
  const out = new Map();
  for (const [c, b] of best) if (b.bad) { cnt.far += 1 + b.tied; cnt.tie += 1 + b.tied; } else for (const i of C[c].all) out.set(i, b.n);
  return out;
}

/**
 * Arazi kaydının kuralına giren çizim nesnelerini toplar.
 * @param {object} doc CadDocument (model)  @param {object} T arazi kaydı (rule, zUnit, zeroZ …)  @param {number} k metre / çizim birimi
 * @returns {{pts: Float64Array, kind: Uint8Array, segs: Int32Array, faces: Int32Array, count: object, zero: number, inBlock: number,
 *   badText: number, farText: number, ids: Int32Array, key: string}}
 *   pts: x, y, z (m); segs: kısıt kenarı uç nokta çiftleri; faces: üçgen köşe üçlüleri; ids: nokta → doc.order dizini.
 *   count: alınan nesneler {point, insert, contour, brk, face, text}, ayrıca {zeroContour: kotu 0 olan çizgi; zeroVertex: yalnız bazı
 *   köşeleri 0 kotlu alınan nesne; zeroFace: sıfır alanlı üçgen; badGeom: koordinatı ya da ağı okunamayan nesne; proxy: okunamayan özel
 *   nesne; other: okunmayan ama kot taşıyan nesne (yay, daire, elips, dolu alan, katı); textTie, textSecond, textHasZ: farText'in dökümü (kararsız / aynı noktanın ikinci yazısı / noktanın kotu zaten var);
 *   textInt: kullanılan tam sayı yazı}. allZero: alınan kotların tümü 0
 */
export function collectTerrain(doc, T, k) {
  const R = T?.rule || {}, kinds = new Set(R.kinds || []), layers = new Set((R.layers || []).map(layerKey));
  const tl = kinds.has('text') && R.textLayer ? layerKey(R.textLayer) : null, kz = T?.zUnit === 'm' ? 1 : k, use = T?.zeroZ === 'use';
  const keyOf = keyMemo(), P = [], K = [], I = [], S = [], F = [], memo = new Map(), C = [], X = [];
  const count = { point: 0, insert: 0, contour: 0, brk: 0, face: 0, text: 0, zeroContour: 0, zeroVertex: 0, zeroFace: 0, badGeom: 0, proxy: 0, other: 0, textTie: 0, textSecond: 0, textHasZ: 0, textInt: 0 };
  let zero = 0, inBlock = 0, badText = 0, cur = 0;
  const push = (x, y, z, kd) => { P.push(x + 0, y + 0, z + 0); K.push(kd); I.push(cur); return K.length - 1; };
  const edge = (a, b) => { if (P[3 * a] !== P[3 * b] || P[3 * a + 1] !== P[3 * b + 1]) S.push(a, b); }; // düşey parçanın planda kenarı yoktur
  const vertex = vertexTable(P, (x, y, z) => push(x, y, z, KIND.face));
  const fin3 = (p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]);
  /** Kotu 0 olan nesne: alınacaksa true */
  const takeZero = (line) => { zero++; if (line) count.zeroContour++; return use; };
  const takePoint = (c, x, y, z) => { if (z0(z) && !takeZero(false)) return; count[c]++; push(x, y, z, KIND.point); };
  const order = doc?.order || [], both = !kinds.has('point') && !kinds.has('insert');
  for (cur = 0; cur < order.length; cur++) {
    const e = doc.items.get(order[cur])?.e;
    if (!e) continue;
    const lk = keyOf(e.layer), c = classOf(e);
    if (c === 'text') {
      if (lk !== tl) continue;
      const v = heightText(textOf(e)), p = textPoint(e);
      if (v * kz > -1000 && v * kz < 9000 && Number.isFinite(p.x) && Number.isFinite(p.y)) X.push({ x: metre(p.x, k), y: metre(p.y, k), v: v * kz, int: Number.isInteger(v) && !/[.,]/.test(textOf(e)) }); else badText++;
      continue;
    }
    if (c === 'insert' && layers.size) { const inner = blockTerrain(doc, e.name, memo); if (inner.size && (layers.has(lk) || [...inner].some((l) => layers.has(l)))) inBlock++; }
    if (!layers.has(lk)) continue;
    if (!c) { if (isCustom(e)) count.proxy++; else if (isOther(e)) count.other++; continue; }
    if (c === 'point' || c === 'insert') {
      if (!kinds.has(c) && !(tl && both)) continue;
      const o = c === 'point' ? e.position : e.insertionPoint;
      const w = c === 'point' ? o : toWcs(e, o), x = metre(n0(w?.x), k), y = metre(n0(w?.y), k), z = metre(n0(w?.z), kz);
      if (!Number.isFinite(x + y + z)) { count.badGeom++; continue; }
      if (tl) C.push({ x, y, z, zero: z0(z), c, i: cur }); // yazılar okununca karara bağlanır
      else takePoint(c, x, y, z);
      continue;
    }
    if (c === 'line') {
      const { pts, closed } = linePts(e), cls = pts.length ? lineClass(pts) : 'brk';
      if (!kinds.has(RULE_KIND[cls])) continue;
      const q = pts.map((p) => [metre(p[0], k), metre(p[1], k), metre(p[2], kz)]);
      if (q.length < 2 || !q.every(fin3)) { count.badGeom++; continue; }
      const nz = q.reduce((n, p) => n + z0(p[2]), 0);
      if (nz === q.length) { if (!takeZero(true)) continue; } else if (nz) count.zeroVertex++;
      count[cls]++;
      let first = -1, prev = -1;
      for (const p of q) {
        if (prev >= 0 && P[3 * prev] === p[0] && P[3 * prev + 1] === p[1] && P[3 * prev + 2] === p[2]) continue;
        if (prev >= 0 && prev !== first && p === q[q.length - 1] && P[3 * first] === p[0] && P[3 * first + 1] === p[1] && P[3 * first + 2] === p[2]) { edge(prev, first); prev = first; continue; } // son köşe ilk köşenin aynısı
        const j = push(p[0], p[1], p[2], KIND[cls]);
        if (prev >= 0) edge(prev, j);
        if (first < 0) first = j;
        prev = j;
      }
      if (closed && prev !== first && K.length - first > 2) edge(prev, first);
      continue;
    }
    if (!kinds.has('face')) continue;
    let v, tri;
    if (e.type === '3DFACE') { v = facePts(e); tri = v.length > 3 ? [0, 1, 2, 0, 2, 3] : v.length === 3 ? [0, 1, 2] : []; if (v.length > 3 && v[3].every((a, i) => a === v[2][i])) tri = [0, 1, 2]; }
    else { const m = polyMeshWorld(e); v = []; tri = m ? m.tri : []; for (let i = 0; m && i < m.pos.length; i += 3) v.push([m.pos[i], m.pos[i + 1], m.pos[i + 2]]); }
    v = v.map((p) => [metre(p[0], k), metre(p[1], k), metre(p[2], kz)]);
    if (!tri.length || !v.every(fin3)) { count.badGeom++; continue; }
    const nz = v.reduce((n, p) => n + z0(p[2]), 0);
    if (nz === v.length) { if (!takeZero(false)) continue; } else if (nz) count.zeroVertex++;
    count.face++;
    for (let i = 0; i < tri.length; i += 3) {
      const a = v[tri[i]], b = v[tri[i + 1]], d = v[tri[i + 2]], p = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], q = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
      if (!(Math.hypot(p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]) > 1e-12)) { count.zeroFace++; continue; } // 3B alan: düşey yüz burada düşmez
      F.push(vertex(...a), vertex(...b), vertex(...d));
    }
  }
  const cnt = { far: 0, tie: 0, second: 0, hasZ: 0 }, hit = matchTexts(C, X, R.textDist > 0 ? +R.textDist : 0, cnt), told = new Set();
  C.forEach((p, i) => {
    cur = p.i;
    const n = hit.get(i);
    if (n != null) { if (!told.has(n)) { told.add(n); count.text++; if (X[n].int) count.textInt++; } push(p.x, p.y, X[n].v, KIND.text); return; }
    if (!kinds.has(p.c)) return; // yalnız kot yazısı istendi
    takePoint(p.c, p.x, p.y, p.z);
  });
  count.textTie = cnt.tie; count.textSecond = cnt.second; count.textHasZ = cnt.hasZ;
  const pts = Float64Array.from(P), kind = Uint8Array.from(K), segs = Int32Array.from(S), faces = Int32Array.from(F);
  let allZero = kind.length > 0;
  for (let i = 2; allZero && i < pts.length; i += 3) if (!z0(pts[i])) allZero = false;
  return { pts, kind, segs, faces, count, zero, inBlock, badText, farText: cnt.far, ids: Int32Array.from(I), key: sourceKey(pts, kind, segs, faces, T || {}), allZero };
}
