// Büyük çizim performans yardımcıları (saf mantık, DOM yok).
// - robustExtents: "tümünü göster" için aykırı kutuları dışlayan sınırlar (CadDocument.extents ile aynı sonuç,
//   ancak sıralama yerine seçim (quickselect) ve tipli diziler: 300 bin kutuda ~10x hızlı)
// - orderedCandidates: görünüm dikdörtgenindeki varlıklar, ÇİZİM SIRASINDA (uzamsal ızgara + konum dizini)
// - removeFromOrder / placeInserted: toplu silme ve (geri alınan silmede) kayıtlı konumlara toplu ekleme,
//   tek tek indexOf+splice ile birebir aynı sonuç

/** Özgün (başvuru) algoritma: CadDocument.extents() gövdesinin aynısı. Sonlu olmayan değerlerde ve testlerde kullanılır. */
export function extentsReference(boxes) {
  if (!boxes.length) return null;
  const union = (arr) => arr.reduce((u, b) => [Math.min(u[0], b[0]), Math.min(u[1], b[1]), Math.max(u[2], b[2]), Math.max(u[3], b[3])], [Infinity, Infinity, -Infinity, -Infinity]);
  if (boxes.length < 8) return union(boxes);
  const diag = (b) => Math.hypot(b[2] - b[0], b[3] - b[1]);
  const ds = boxes.map(diag).sort((a, b) => a - b);
  const p90 = ds[Math.floor(0.9 * (ds.length - 1))] || 1;
  const core = boxes.filter((b) => diag(b) <= p90 * 25);
  const cx = core.map((b) => (b[0] + b[2]) / 2).sort((a, b) => a - b);
  const cy = core.map((b) => (b[1] + b[3]) / 2).sort((a, b) => a - b);
  const q = (arr, p) => arr[Math.floor(p * (arr.length - 1))];
  const lx = q(cx, 0.01), hx = q(cx, 0.99), ly = q(cy, 0.01), hy = q(cy, 0.99);
  const sx = Math.max(hx - lx, p90), sy = Math.max(hy - ly, p90);
  const inC = (b) => { const mx = (b[0] + b[2]) / 2, my = (b[1] + b[3]) / 2; return mx >= lx - 2 * sx && mx <= hx + 2 * sx && my >= ly - 2 * sy && my <= hy + 2 * sy; };
  const keep = boxes.filter((b) => inC(b) && diag(b) <= Math.max(sx, sy) * 20);
  const u = union(keep.length ? keep : boxes);
  return u[0] === Infinity ? null : [u[0], u[1], u[2], u[3]];
}

/** a[k] = (artan sıralamada) k. eleman olacak şekilde yerinde seçim (Floyd–Rivest). Yalnız NaN içermeyen diziler. */
export function selectK(a, k, left = 0, right = a.length - 1) {
  while (right > left) {
    if (right - left > 600) {
      // örneklemle daraltılmış aralıkta özyinelemeli seçim
      const n = right - left + 1, m = k - left + 1, z = Math.log(n);
      const s = 0.5 * Math.exp((2 * z) / 3);
      const sd = 0.5 * Math.sqrt((z * s * (n - s)) / n) * (m - n / 2 < 0 ? -1 : 1);
      selectK(a, k, Math.max(left, Math.floor(k - (m * s) / n + sd)), Math.min(right, Math.floor(k + ((n - m) * s) / n + sd)));
    }
    const t = a[k];
    let i = left, j = right, tmp;
    tmp = a[left]; a[left] = a[k]; a[k] = tmp;
    if (a[right] > t) { tmp = a[left]; a[left] = a[right]; a[right] = tmp; }
    while (i < j) {
      tmp = a[i]; a[i] = a[j]; a[j] = tmp;
      i++; j--;
      while (a[i] < t) i++;
      while (a[j] > t) j--;
    }
    if (a[left] === t) { tmp = a[left]; a[left] = a[j]; a[j] = tmp; } else { j++; tmp = a[j]; a[j] = a[right]; a[right] = tmp; }
    if (j <= k) left = j + 1;
    if (k <= j) right = j - 1;
  }
  return a[k];
}

/** Dizinin p yüzdeliği (özgün q(arr,p) = sıralı[floor(p·(n−1))] ile aynı değer); boş dizide undefined */
function quantile(a, p) {
  const n = a.length;
  if (!n) return undefined;
  return selectK(a, Math.floor(p * (n - 1)));
}

/**
 * Aykırı (aşırı büyük / çok uzak) kutuları dışlayan birleşik sınır: [x0, y0, x1, y1] | null.
 * boxes: [x0, y0, x1, y1] dizileri. Sonuç extentsReference ile birebir aynıdır; sonlu olmayan
 * değer (NaN / ±∞) görülürse başvuru algoritmasına düşülür.
 */
export function robustExtents(boxes) {
  const n = boxes.length;
  if (n < 8) return extentsReference(boxes);
  const diag = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const b = boxes[i];
    const d = Math.hypot(b[2] - b[0], b[3] - b[1]);
    if (d !== d) return extentsReference(boxes); // NaN: özgün sıralamanın davranışı korunur
    diag[i] = d;
  }
  const p90 = quantile(diag.slice(), 0.9) || 1;
  const lim = p90 * 25;
  if (!Number.isFinite(lim)) return extentsReference(boxes);
  let m = 0;
  for (let i = 0; i < n; i++) if (diag[i] <= lim) m++;
  const cx = new Float64Array(m), cy = new Float64Array(m);
  for (let i = 0, k = 0; i < n; i++) {
    if (!(diag[i] <= lim)) continue;
    const b = boxes[i];
    cx[k] = (b[0] + b[2]) / 2; cy[k] = (b[1] + b[3]) / 2; k++;
  }
  const lx = quantile(cx, 0.01), hx = quantile(cx, 0.99), ly = quantile(cy, 0.01), hy = quantile(cy, 0.99);
  const sx = Math.max(hx - lx, p90), sy = Math.max(hy - ly, p90);
  const ax = lx - 2 * sx, bx = hx + 2 * sx, ay = ly - 2 * sy, by = hy + 2 * sy, dmax = Math.max(sx, sy) * 20;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, kept = 0;
  for (let i = 0; i < n; i++) {
    const b = boxes[i];
    const mx = (b[0] + b[2]) / 2, my = (b[1] + b[3]) / 2;
    if (!(mx >= ax && mx <= bx && my >= ay && my <= by && diag[i] <= dmax)) continue;
    x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); kept++;
  }
  if (!kept) {
    for (let i = 0; i < n; i++) { const b = boxes[i]; x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); }
  }
  return x0 === Infinity ? null : [x0, y0, x1, y1];
}

// ---------- Görünüm kırpma: ızgara adayları çizim sırasında ----------
const posCache = new WeakMap(); // doc -> {order, pos: Int32Array | Map}

/** Kimlik → doc.order konumu. Yoğun aralıkta Int32Array; seyrek aralıkta Map (düzenleyici/eklenti kimlikleri 1e9 üstünden
 *  başlar — editor.newId, arrays; tek düzenleme sonrası hızlı yol devre dışı kalmasın diye) */
function buildPos(order) {
  let max = 0;
  for (let i = 0; i < order.length; i++) {
    const id = order[i];
    if (typeof id !== 'number' || !(id >= 0) || !Number.isInteger(id)) return null; // tamsayı olmayan kimlik: dizin kurulmaz
    if (id > max) max = id;
  }
  if (max > 8 * order.length + 1048576) { const m = new Map(); for (let i = 0; i < order.length; i++) m.set(order[i], i); return m; }
  const pos = new Int32Array(max + 1).fill(-1);
  for (let i = 0; i < order.length; i++) pos[order[i]] = i;
  return pos;
}
const posOf = (pos, id) => (pos instanceof Map ? pos.get(id) ?? -1 : typeof id === 'number' && id >= 0 && id < pos.length ? pos[id] : -1);

/**
 * Görünüm dikdörtgenine (x0,y0)-(x1,y1) değebilecek varlık kimlikleri, doc.order sırasında.
 * Görünüm çizimin küçük bir bölümünü kapsıyorsa uzamsal ızgaradan aday alınır ve konum dizini ile
 * sıralanır (her aday için order[konum] === kimlik doğrulanır, eskimişse dizin yeniden kurulur);
 * aksi halde doc.order olduğu gibi döner. Döndürülen küme, kutusu görünümle kesişen her öğeyi içerir
 * (çağıran yine kutu testi yapar), yani çizim sonucu düz döngüyle birebir aynıdır.
 */
export function orderedCandidates(doc, x0, y0, x1, y1) {
  const order = doc.order, n = order.length;
  const g = doc.grid;
  if (n < 4096 || !g || !(g.size > 0) || !g.cells || typeof doc.query !== 'function') return order;
  const s = g.size;
  const nc = (Math.floor(x1 / s) - Math.floor(x0 / s) + 1) * (Math.floor(y1 / s) - Math.floor(y0 / s) + 1);
  if (!(nc > 0) || nc * 4 > g.cells.size) return order; // görünüm çizimin büyük kısmını kapsıyor
  const cand = doc.query(x0, y0, x1, y1);
  if (cand.size * 3 > n) return order;
  let st = posCache.get(doc);
  if (!st || st.order !== order) { st = { order, pos: buildPos(order) }; posCache.set(doc, st); }
  if (!st.pos) return order;
  const idx = new Int32Array(cand.size);
  let k = 0, rebuilt = false;
  for (const id of cand) {
    let p = posOf(st.pos, id);
    if (p < 0 || order[p] !== id) {
      if (!rebuilt) { st.pos = buildPos(order); rebuilt = true; if (!st.pos) return order; }
      p = posOf(st.pos, id);
      if (p < 0 || order[p] !== id) continue; // sırada olmayan öğe: düz döngü de çizmez
    }
    idx[k++] = p;
  }
  const sorted = idx.subarray(0, k).sort();
  const out = new Array(k);
  for (let i = 0; i < k; i++) out[i] = order[sorted[i]];
  return out;
}

// ---------- Toplu silme: doc.order'dan çok sayıda kimliği tek geçişte çıkarma ----------
/**
 * order dizisinden ids kimliklerini YERİNDE çıkarır ve her kimlik için, silmeler sırayla tek tek
 * yapılsaydı (indexOf + splice) bulunacak konumu döndürür (yoksa -1). Böylece 20 bin silme
 * O(m·N) yerine O(N + m log N) sürer. Yinelenen kimlik (ids içinde ya da order içinde) varsa
 * hiçbir şey değiştirmeden null döner (çağıran tek tek yöntemi kullanır).
 */
export function removeFromOrder(order, ids) {
  const m = ids.length, n = order.length;
  const want = new Map();
  for (let k = 0; k < m; k++) { if (want.has(ids[k])) return null; want.set(ids[k], k); }
  const pos = new Int32Array(m).fill(-1);
  for (let i = 0; i < n; i++) {
    const k = want.get(order[i]);
    if (k === undefined) continue;
    if (pos[k] >= 0) return null;
    pos[k] = i;
  }
  // sıralı silme konumu: p_k − (daha önce silinen ve p_k'dan önce duran öğe sayısı) — Fenwick ağacı
  const bit = new Int32Array(n + 1), idx = new Int32Array(m);
  for (let k = 0; k < m; k++) {
    const p = pos[k];
    if (p < 0) { idx[k] = -1; continue; }
    let c = 0;
    for (let i = p; i > 0; i -= i & -i) c += bit[i];
    idx[k] = p - c;
    for (let i = p + 1; i <= n; i += i & -i) bit[i]++;
  }
  let w = 0;
  for (let i = 0; i < n; i++) { const id = order[i]; if (!want.has(id)) order[w++] = id; }
  order.length = w;
  return idx;
}

// ---------- Toplu ekleme: geri alınan SİL'in nesnelerini kayıtlı konumlarına tek geçişte yerleştirme ----------
/**
 * order[base..] bölümüne art arda push edilmiş m kimliği, sırayla tek tek
 * `idx < 0 || idx > order.length ? push : splice(idx, 0, id)` ile eklenseydi duracakları yerlere
 * YERİNDE taşır (idxs[k]: k. eklemenin istenen konumu). O(m·N) yerine O((N+m) log(N+m)).
 * Yöntem: son eklenen öğeden geriye doğru, her öğe nihai dizideki boş yuvalar arasında idx. yuvayı
 * alır (sonraki eklemeler önceki öğelerin göreli sırasını değiştirmez); özgün öğeler kalan yuvaları
 * kendi sıralarıyla doldurur.
 */
export function placeInserted(order, base, idxs) {
  const m = idxs.length, T = base + m;
  if (order.length !== T || !m) return;
  let append = true; // hepsi sona ekleme (yeni çizim, kopya): sıra zaten doğru
  for (let k = 0; k < m && append; k++) { const x = idxs[k]; append = x < 0 || x >= base + k; }
  if (append) return;
  const bit = new Int32Array(T + 1); // Fenwick: boş yuva sayıları
  for (let i = 1; i <= T; i++) { bit[i]++; const j = i + (i & -i); if (j <= T) bit[j] += bit[i]; }
  let top = 1; while (top * 2 <= T) top *= 2;
  const at = new Int32Array(T).fill(-1);
  for (let k = m - 1; k >= 0; k--) {
    const len = base + k, x = idxs[k];
    const e = x < 0 || x > len ? len : Math.trunc(x) || 0; // splice'ın konum yorumu (NaN → 0)
    let pos = 0, rem = e + 1;
    for (let step = top; step; step >>= 1) { const nx = pos + step; if (nx <= T && bit[nx] < rem) { pos = nx; rem -= bit[nx]; } }
    at[pos] = k;
    for (let i = pos + 1; i <= T; i += i & -i) bit[i]--;
  }
  const ins = order.slice(base), orig = order.slice(0, base);
  for (let s = 0, oi = 0; s < T; s++) order[s] = at[s] >= 0 ? ins[at[s]] : orig[oi++];
}
