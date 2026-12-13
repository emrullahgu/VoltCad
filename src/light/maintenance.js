// Bakım faktörü (CIE 97:2005 yöntemi) ve sabit aydınlık düzeyi kontrol faktörü FC — saf hesap modülü (DOM yok).
//
//   MF = LLMF · LSF · LMF · RSMF
//     LLMF  lamba ışık akısı bakım faktörü  — t çalışma saatinde kalan akı oranı (LED: Lx/By veri sayfası noktaları)
//     LSF   lamba sağ kalım faktörü          — t saatinde çalışır durumdaki lamba oranı (tekil değişimde 1)
//     LMF   armatür bakım faktörü            — armatür bakım kategorisi (A–F) × ortam × armatür temizlik aralığı
//     RSMF  oda yüzeyi bakım faktörü         — ışık dağılımı × ortam × yüzey temizlik aralığı × oda indeksi k
//
//   Tablolar KULLANICI JSON'udur. Dağıtılan varsayılan tablolar "kullanıcı doğrulamalı örnek"tir: değerleri kurgusal
//   bir parametrik modelden (aşağıdaki illus* işlevleri) üretilmiştir; CIE 97 tablo değerleri DEĞİLDİR ve
//   proje kullanımından önce yürürlükteki yayın ve üretici verisiyle değiştirilmelidir.
//
//   FC (sabit aydınlık düzeyi kontrolü, EN 15193-1 enerji hesabındaki F_C): yeni tesisatta fazla ışık akısı dimlenerek
//   bakım edilmiş değer korunur. Gereken bağıl akı r(τ) = MF_tasarım / MF(τ); güç p(τ) = p0 + (1 − p0)·r(τ);
//   FC = (1/T)·∫ p(τ) dτ  (T: bakım/değişim çevrimi). Burada sayısal integral olarak hesaplanır.
//   MF(τ) çevrim boyunca 1'den MF'ye doğrusal düşerse kapalı biçim: FC = MF·ln(1/MF)/(1 − MF).
//   Kaba yaklaşım (1 + MF)/2 yalnız karşılaştırma için verilir.

export const TABLE_SCHEMA = 'voltcad.bakim/1';
export const SAMPLE_LABEL = 'kullanıcı doğrulamalı örnek';
export const ENVS = ['VC', 'C', 'N', 'D'];
export const ENV_LABELS = { VC: 'Çok temiz', C: 'Temiz', N: 'Normal', D: 'Kirli' };
export const CATEGORIES = ['A', 'B', 'C', 'D', 'E', 'F'];
export const DISTS = ['direct', 'mixed', 'indirect'];
export const DIST_LABELS = { direct: 'Doğrudan', mixed: 'Doğrudan/dolaylı', indirect: 'Dolaylı' };

const r3 = (v) => Math.round(v * 1000) / 1000;
const trn = (v) => String(r3(v)).replace('.', ',');
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// ---------- Örnek tabloların kurgusal üretici modeli (CIE değeri değildir) ----------
// LMF: f(t) = p + (1 − p)·exp(−B·t), B = ortam kirlenme hızı × kategori çarpanı (t yıl). Parametreler kurgusaldır.
// Sıralama fiziksel olarak makul tutulur: toz korumalı gövde (E, IP5X) optiğini kapalı gövdeden (D, IP2X) iyi korur.
const ILL_LMF = {
  p: { A: 0.8, B: 0.76, C: 0.72, D: 0.68, E: 0.74, F: 0.6 },
  m: { A: 0.6, B: 0.8, C: 1.0, D: 1.1, E: 0.7, F: 1.45 },
  rate: { VC: 0.25, C: 0.4, N: 0.6, D: 0.9 },
};
// RSMF: f = 1 − d·g(k)·(1 − exp(−s·t)); d: dağılım duyarlılığı, g(k): oda indeksi etkisi, s: ortam hızı. Kurgusal.
const ILL_RSMF = { d: { direct: 0.1, mixed: 0.18, indirect: 0.35 }, g: [1, 0.85, 0.75], s: { VC: 0.6, C: 0.8, N: 1.0, D: 1.3 } };
const INTERVALS = [0.5, 1, 1.5, 2, 2.5, 3];
const ROOM_K = [0.7, 2.5, 5];

const CAT_LABELS = {
  A: 'A — açık, yansıtıcısız (çıplak lamba)',
  B: 'B — açık, üstü açık yansıtıcılı',
  C: 'C — açık, üstü kapalı yansıtıcılı',
  D: 'D — kapalı gövde (IP2X)',
  E: 'E — toz korumalı (IP5X)',
  F: 'F — yukarı doğru dolaylı ışık',
};

/** Dağıtılan örnek tablolar (her çağrıda yeni nesne). Değerler KURGUSALDIR — "kullanıcı doğrulamalı örnek". */
export function defaultTables() {
  const lmfCats = {};
  for (const c of CATEGORIES) {
    const values = {};
    for (const e of ENVS) values[e] = INTERVALS.map((t) => r3(ILL_LMF.p[c] + (1 - ILL_LMF.p[c]) * Math.exp(-ILL_LMF.rate[e] * ILL_LMF.m[c] * t)));
    lmfCats[c] = { label: CAT_LABELS[c], values };
  }
  const dists = {};
  for (const d of DISTS) {
    const values = {};
    for (const e of ENVS) values[e] = ROOM_K.map((_, ki) => INTERVALS.map((t) => r3(1 - ILL_RSMF.d[d] * ILL_RSMF.g[ki] * (1 - Math.exp(-ILL_RSMF.s[e] * t)))));
    dists[d] = { label: DIST_LABELS[d], values };
  }
  return {
    schema: TABLE_SCHEMA,
    label: SAMPLE_LABEL,
    verified: false,
    note: 'Örnek değerler kurgusal bir parametrik modelden üretilmiştir; CIE 97 tablo değerleri değildir. '
      + 'Proje kullanımından önce yürürlükteki yayın ve üretici veri sayfalarıyla değiştirilmeli ve "verified": true yapılmalıdır.',
    environments: Object.fromEntries(ENVS.map((e) => [e, { label: ENV_LABELS[e] }])),
    lmf: { intervals: INTERVALS.slice(), categories: lmfCats },
    rsmf: { intervals: INTERVALS.slice(), roomIndex: ROOM_K.slice(), distributions: dists },
    lamps: [
      { id: 'led-l80b50', label: 'Örnek LED modül (kurgusal) — L90B50 25 000 h, L80B50 50 000 h, C10 50 000 h', type: 'led',
        lx: [{ x: 90, y: 50, h: 25000 }, { x: 80, y: 50, h: 50000 }], cz: { z: 10, h: 50000 } },
      { id: 'led-l70b10', label: 'Örnek LED modül (kurgusal) — L80B10 35 000 h, L70B10 60 000 h', type: 'led',
        lx: [{ x: 80, y: 10, h: 35000 }, { x: 70, y: 10, h: 60000 }], cz: null },
      { id: 'tablo-ornek', label: 'Örnek tablo lamba (kurgusal) — LLMF/LSF saat tablosu', type: 'table',
        llmf: [[0, 1], [2000, 0.96], [4000, 0.93], [8000, 0.9], [12000, 0.87], [16000, 0.85]],
        lsf: [[0, 1], [4000, 1], [8000, 0.99], [12000, 0.95], [16000, 0.85]] },
    ],
  };
}

// ---------- Yardımcılar ----------
/** Doğrusal ara değer; aralık dışında uç değere kenetlenir. → {v, out: -1|0|1} */
export function interp1(xs, ys, x) {
  const n = xs.length;
  if (!n) return { v: NaN, out: 0 };
  if (x <= xs[0]) return { v: ys[0], out: x < xs[0] - 1e-12 ? -1 : 0 };
  if (x >= xs[n - 1]) return { v: ys[n - 1], out: x > xs[n - 1] + 1e-12 ? 1 : 0 };
  let i = 1;
  while (xs[i] < x) i++;
  const t = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
  return { v: ys[i - 1] + t * (ys[i] - ys[i - 1]), out: 0 };
}

/** Oda indeksi k = L·W / (hm·(L + W)) */
export function roomIndex(L, W, hm) {
  if (!(L > 0 && W > 0 && hm > 0)) return NaN;
  return (L * W) / (hm * (L + W));
}

// ---------- Doğrulama ----------
const okFactor = (v) => isNum(v) && v > 0 && v <= 1;
const ascending = (a) => Array.isArray(a) && a.length > 0 && a.every((v, i) => isNum(v) && v > 0 && (i === 0 || v > a[i - 1]));

/** Tablonun ortam anahtarları: environments varsa onun anahtarları, yoksa LMF/RSMF satırlarında geçenlerin birleşimi */
function envKeysOf(t) {
  if (t.environments && typeof t.environments === 'object') return Object.keys(t.environments);
  const set = new Set();
  for (const c of Object.values(t.lmf?.categories || {})) for (const e of Object.keys(c?.values || {})) set.add(e);
  for (const d of Object.values(t.rsmf?.distributions || {})) for (const e of Object.keys(d?.values || {})) set.add(e);
  return [...set];
}

/** Kullanıcı tablosunu denetler → {ok, errors[], warnings[]} */
export function validateTables(t) {
  const errors = [], warnings = [];
  if (!t || typeof t !== 'object') return { ok: false, errors: ['Tablo nesnesi bekleniyor'], warnings };
  if (t.schema && t.schema !== TABLE_SCHEMA) warnings.push(`Şema "${t.schema}" (beklenen ${TABLE_SCHEMA})`);
  if (!t.verified) warnings.push(`Tablolar doğrulanmamış (${t.label || SAMPLE_LABEL}): değerler proje öncesi yürürlükteki yayın ve üretici verisiyle kontrol edilmelidir`);
  if (t.environments != null && (typeof t.environments !== 'object' || Array.isArray(t.environments) || !Object.keys(t.environments).length)) errors.push('environments: {anahtar: {label}} nesnesi olmalı');
  const envs = envKeysOf(t);
  // Her kategori / dağılım her ortamı kapsamalı; aksi hâlde diyalogda seçilebilen bir birleşim hesapta hata verir
  const cover = (what, values) => {
    for (const e of envs) if (!values || !(e in values)) errors.push(`${what}: "${e}" ortamı için değer yok`);
    for (const e of Object.keys(values || {})) if (!envs.includes(e)) warnings.push(`${what}: "${e}" ortamı environments içinde tanımlı değil`);
  };
  // LMF
  const L = t.lmf;
  if (!L || !ascending(L.intervals)) errors.push('lmf.intervals: artan, pozitif yıl dizisi olmalı');
  else if (!L.categories || !Object.keys(L.categories).length) errors.push('lmf.categories boş');
  else {
    for (const [c, cat] of Object.entries(L.categories)) {
      if (!cat?.values) { errors.push(`lmf.categories.${c}.values yok`); continue; }
      cover(`lmf ${c}`, cat.values);
      for (const [e, row] of Object.entries(cat.values)) {
        if (!Array.isArray(row) || row.length !== L.intervals.length) errors.push(`lmf ${c}/${e}: ${L.intervals.length} değer olmalı`);
        else if (!row.every(okFactor)) errors.push(`lmf ${c}/${e}: değerler 0 < f ≤ 1 olmalı`);
        else if (row.some((v, i) => i && v > row[i - 1] + 1e-9)) warnings.push(`lmf ${c}/${e}: temizlik aralığı uzadıkça değer artıyor`);
      }
    }
  }
  // RSMF
  const R = t.rsmf;
  if (!R || !ascending(R.intervals)) errors.push('rsmf.intervals: artan, pozitif yıl dizisi olmalı');
  else if (!ascending(R.roomIndex)) errors.push('rsmf.roomIndex: artan, pozitif oda indeksi dizisi olmalı');
  else if (!R.distributions || !Object.keys(R.distributions).length) errors.push('rsmf.distributions boş');
  else {
    for (const [d, dist] of Object.entries(R.distributions)) {
      if (!dist?.values) { errors.push(`rsmf.distributions.${d}.values yok`); continue; }
      cover(`rsmf ${d}`, dist.values);
      for (const [e, rows] of Object.entries(dist.values)) {
        if (!Array.isArray(rows) || rows.length !== R.roomIndex.length) { errors.push(`rsmf ${d}/${e}: ${R.roomIndex.length} satır (oda indeksi başına) olmalı`); continue; }
        rows.forEach((row, ki) => {
          if (!Array.isArray(row) || row.length !== R.intervals.length) errors.push(`rsmf ${d}/${e}/k=${R.roomIndex[ki]}: ${R.intervals.length} değer olmalı`);
          else if (!row.every(okFactor)) errors.push(`rsmf ${d}/${e}/k=${R.roomIndex[ki]}: değerler 0 < f ≤ 1 olmalı`);
        });
      }
    }
  }
  // Lambalar
  if (!Array.isArray(t.lamps) || !t.lamps.length) errors.push('lamps: en az bir lamba tanımı olmalı');
  else {
    const ids = new Set();
    for (const [i, lp] of t.lamps.entries()) {
      const nm = `lamps[${i}]${lp?.id ? ` (${lp.id})` : ''}`;
      if (!lp?.id) errors.push(`${nm}: id yok`);
      else if (ids.has(lp.id)) errors.push(`${nm}: yinelenen id`);
      else ids.add(lp.id);
      errors.push(...lampErrors(lp).map((m) => `${nm}: ${m}`));
    }
  }
  return { ok: !errors.length, errors, warnings };
}

function lampErrors(lp) {
  const e = [];
  if (!lp || typeof lp !== 'object') return ['lamba nesnesi bekleniyor'];
  if (lp.type === 'led') {
    if (!Array.isArray(lp.lx) || !lp.lx.length) e.push('lx: en az bir {x, y, h} noktası olmalı (ör. L80B50 50000 h → {x:80, y:50, h:50000})');
    else for (const p of lp.lx) if (!(isNum(p?.x) && p.x > 0 && p.x <= 100 && isNum(p?.h) && p.h > 0 && (p.y == null || (isNum(p.y) && p.y > 0 && p.y < 100)))) e.push(`lx noktası geçersiz: ${JSON.stringify(p)}`);
    if (lp.cz != null && !(isNum(lp.cz.z) && lp.cz.z >= 0 && lp.cz.z < 100 && isNum(lp.cz.h) && lp.cz.h > 0)) e.push('cz: {z: arıza yüzdesi, h: saat} olmalı');
  } else if (lp.type === 'table') {
    for (const k of ['llmf', 'lsf']) {
      const a = lp[k];
      if (a == null && k === 'lsf') continue;
      if (!Array.isArray(a) || !a.length) { e.push(`${k}: [[saat, değer], …] olmalı`); continue; }
      if (!a.every((p, i) => Array.isArray(p) && isNum(p[0]) && p[0] >= 0 && okFactor(p[1]) && (i === 0 || p[0] > a[i - 1][0]))) e.push(`${k}: saatler artan, değerler 0 < f ≤ 1 olmalı`);
    }
  } else e.push('type "led" ya da "table" olmalı');
  return e;
}

/** JSON metninden tablo (geçersizse ayrıntılı hata) */
export function parseTablesJson(text) {
  let t;
  try { t = JSON.parse(text); } catch (err) { throw new Error('JSON okunamadı: ' + err.message); }
  const v = validateTables(t);
  if (!v.ok) throw new Error('Tablo hatalı:\n' + v.errors.join('\n'));
  return t;
}

// ---------- Bileşenler ----------
function findLamp(tables, lamp) {
  if (lamp && typeof lamp === 'object') return lamp;
  const lp = (tables.lamps || []).find((x) => x.id === lamp);
  if (!lp) throw new Error(`Lamba tanımı bulunamadı: ${lamp}`);
  return lp;
}

/**
 * LED Lx noktalarının seçimi: istenen By (ör. 50 = medyan) varsa yalnız o noktalar; yoksa tüm noktalar (uyarıyla).
 * → {pts: [{h, f}], basis, warn}
 */
export function ledPoints(lp, basis = null) {
  let pts = lp.lx.slice();
  let warn = null, used = basis;
  if (basis != null) {
    const sel = pts.filter((p) => p.y === basis);
    if (sel.length) pts = sel;
    else { warn = `İstenen B${basis} verisi yok; mevcut Lx noktaları kullanıldı`; used = null; }
  }
  const ys = [...new Set(pts.map((p) => p.y ?? null))];
  if (used == null && ys.length > 1) warn = (warn ? warn + '; ' : '') + `Farklı By değerleri karışık kullanıldı (${ys.map((y) => (y == null ? '—' : 'B' + y)).join(', ')})`;
  if (used == null && ys.length === 1) used = ys[0];
  const byH = new Map();
  for (const p of pts) { const f = p.x / 100; byH.set(p.h, Math.min(byH.get(p.h) ?? 1, f)); }
  const out = [...byH].sort((a, b) => a[0] - b[0]).map(([h, f]) => ({ h, f }));
  return { pts: out, basis: used, warn };
}

/**
 * LLMF(t): LED için noktalar arasında üstel (ln f doğrusal) ara değer, (0 h, 1) başlangıçlı; son noktanın ötesinde
 * son aralığın azalma hızıyla dışdeğer (uyarı). Tablo lamba için doğrusal ara değer.
 * → {v, warn[], basis}
 */
export function llmfAt(lp, t, { basis = 50 } = {}) {
  const warn = [];
  if (!(t >= 0)) throw new Error('Çalışma süresi t ≥ 0 olmalı');
  if (lp.type === 'table') {
    const xs = lp.llmf.map((p) => p[0]), ys = lp.llmf.map((p) => p[1]);
    if (xs[0] > 0) { xs.unshift(0); ys.unshift(1); }
    const r = interp1(xs, ys, t);
    if (r.out > 0) warn.push(`LLMF tablosu ${xs[xs.length - 1]} h'e kadar; ${Math.round(t)} h için son değer kullanıldı`);
    return { v: r.v, warn, basis: null };
  }
  const { pts, basis: used, warn: w } = ledPoints(lp, basis);
  if (w) warn.push(w);
  const P = [{ h: 0, f: 1 }, ...pts.filter((p) => p.h > 0)];
  let i = 1;
  while (i < P.length - 1 && P[i].h < t) i++;
  const a = P[i - 1], b = P[i];
  const rate = Math.log(b.f / a.f) / (b.h - a.h); // ≤ 0
  const v = a.f * Math.exp(rate * (t - a.h));
  if (t > P[P.length - 1].h + 1e-9) warn.push(`LLMF: ${Math.round(t)} h, veri sayfası aralığının (${P[P.length - 1].h} h) dışında — üstel dışdeğer`);
  return { v: Math.min(1, v), warn, basis: used };
}

/** LSF(t): tekil (anında) değişimde 1; LED Cz için (0,1)–(h, 1 − z/100) doğrusal; tablo için doğrusal ara değer */
export function lsfAt(lp, t, { spot = false } = {}) {
  const warn = [];
  if (spot) return { v: 1, warn };
  if (lp.type === 'table') {
    if (!lp.lsf) { warn.push('LSF verisi yok — 1 kabul edildi'); return { v: 1, warn }; }
    const xs = lp.lsf.map((p) => p[0]), ys = lp.lsf.map((p) => p[1]);
    if (xs[0] > 0) { xs.unshift(0); ys.unshift(1); }
    const r = interp1(xs, ys, t);
    if (r.out > 0) warn.push(`LSF tablosu ${xs[xs.length - 1]} h'e kadar; son değer kullanıldı`);
    return { v: r.v, warn };
  }
  if (!lp.cz) { warn.push('LED ani arıza (Cz) verisi yok — LSF = 1 kabul edildi'); return { v: 1, warn }; }
  const v = 1 - (lp.cz.z / 100) * (t / lp.cz.h);
  if (t > lp.cz.h + 1e-9) warn.push(`LSF: ${Math.round(t)} h, C${lp.cz.z} verisinin (${lp.cz.h} h) dışında — doğrusal dışdeğer`);
  return { v: Math.max(0.01, Math.min(1, v)), warn };
}

/** LMF: armatür kategorisi × ortam × temizlik aralığı (yıl); (0 yıl, 1) başlangıçlı doğrusal ara değer */
export function lmfOf(tables, category, env, years) {
  const cat = tables.lmf?.categories?.[category];
  if (!cat) throw new Error(`LMF tablosunda kategori yok: ${category}`);
  const row = cat.values?.[env];
  if (!row) throw new Error(`LMF tablosunda ortam yok: ${category}/${env}`);
  const xs = [0, ...tables.lmf.intervals], ys = [1, ...row];
  const r = interp1(xs, ys, Math.max(0, years));
  const warn = r.out > 0 ? [`LMF: ${years} yıl, tablo aralığının (${xs[xs.length - 1]} yıl) dışında — son değer kullanıldı`] : [];
  return { v: r.v, warn };
}

/** RSMF: dağılım × ortam × temizlik aralığı × oda indeksi; çift doğrusal ara değer, k tablo dışında kenetlenir */
export function rsmfOf(tables, dist, env, years, k) {
  const D = tables.rsmf?.distributions?.[dist];
  if (!D) throw new Error(`RSMF tablosunda dağılım yok: ${dist}`);
  const rows = D.values?.[env];
  if (!rows) throw new Error(`RSMF tablosunda ortam yok: ${dist}/${env}`);
  const warn = [];
  const xs = [0, ...tables.rsmf.intervals];
  const perK = rows.map((row) => interp1(xs, [1, ...row], Math.max(0, years)));
  if (perK[0].out > 0) warn.push(`RSMF: ${years} yıl, tablo aralığının (${xs[xs.length - 1]} yıl) dışında — son değer kullanıldı`);
  const ks = tables.rsmf.roomIndex;
  if (!isNum(k)) { warn.push(`Oda indeksi bilinmiyor — k = ${ks[Math.floor(ks.length / 2)]} kabul edildi`); k = ks[Math.floor(ks.length / 2)]; }
  const r = interp1(ks, perK.map((p) => p.v), k);
  if (r.out) warn.push(`RSMF: k = ${r3(k)} tablo aralığının (${ks[0]}…${ks[ks.length - 1]}) dışında — uç değer kullanıldı`);
  return { v: r.v, warn, k };
}

// ---------- Girdi ----------
/** Girdi sınırları: anlamsız girdide MF ≈ 0 / FC = NaN ve tuş başına yavaş yeniden hesap olmasın */
export const LIMITS = Object.freeze({ maxYears: 100, maxCleaningsPerCycle: 1000 });

export const DEFAULT_INPUT = Object.freeze({
  lamp: 'led-l80b50', basis: 50, hoursPerYear: 3000, years: 10, spot: false,
  category: 'C', env: 'N', lumClean: 1, roomClean: 3, dist: 'direct', k: null,
  cic: false, p0: 0,
});

function norm(input, tables) {
  const o = { ...DEFAULT_INPUT, ...(input || {}) };
  const num = (v) => (v === '' || v == null ? NaN : +v);
  o.hoursPerYear = num(o.hoursPerYear); o.years = num(o.years);
  o.lumClean = num(o.lumClean); o.roomClean = num(o.roomClean);
  o.k = o.k === '' || o.k == null ? null : +o.k;
  o.p0 = num(o.p0); if (!(o.p0 >= 0 && o.p0 < 1)) o.p0 = 0;
  o.basis = o.basis === '' || o.basis == null ? null : +o.basis;
  if (!(o.hoursPerYear > 0 && o.hoursPerYear <= 8760)) throw new Error('Yıllık çalışma süresi 0 < t ≤ 8760 h olmalı');
  if (!(o.years > 0)) throw new Error('Bakım (lamba değişimi) çevrimi > 0 yıl olmalı');
  if (!(o.years <= LIMITS.maxYears)) throw new Error(`Bakım (lamba değişimi) çevrimi en çok ${LIMITS.maxYears} yıl olabilir`);
  if (!(o.lumClean > 0)) throw new Error('Armatür temizlik aralığı > 0 yıl olmalı');
  if (!(o.roomClean > 0)) throw new Error('Oda yüzeyi temizlik aralığı > 0 yıl olmalı');
  for (const [v, nm] of [[o.lumClean, 'Armatür'], [o.roomClean, 'Oda yüzeyi']]) {
    if (o.years / v > LIMITS.maxCleaningsPerCycle) throw new Error(`${nm} temizlik aralığı çok kısa: çevrim başına en çok ${LIMITS.maxCleaningsPerCycle} temizlik (aralık ≥ ${r3(o.years / LIMITS.maxCleaningsPerCycle)} yıl)`);
  }
  o.lampObj = findLamp(tables, o.lamp);
  return o;
}

/** τ yıl (kurulumdan) anındaki bileşenler; temizlik anında LMF/RSMF tam geri kazanılır (testere dişi) */
function phase(tau, ci) {
  if (tau <= 0) return 0;
  const n = Math.ceil(tau / ci - 1e-9) - 1;
  return tau - n * ci; // (0, ci]
}
function factorsAt(o, tables, tau) {
  const t = o.hoursPerYear * tau;
  const L1 = llmfAt(o.lampObj, t, { basis: o.basis });
  const L2 = lsfAt(o.lampObj, t, { spot: o.spot });
  const L3 = lmfOf(tables, o.category, o.env, phase(tau, o.lumClean));
  const L4 = rsmfOf(tables, o.dist, o.env, phase(tau, o.roomClean), o.k);
  return { t, LLMF: L1.v, LSF: L2.v, LMF: L3.v, RSMF: L4.v, MF: L1.v * L2.v * L3.v * L4.v, warn: [...L1.warn, ...L2.warn, ...L3.warn, ...L4.warn], basis: L1.basis, k: L4.k };
}

/** τ yıl anındaki MF (grafik / FC için) */
export function mfAt(input, tables, tau) { return factorsAt(norm(input, tables), tables, tau).MF; }

/** Çevrim içindeki kritik anlar: her temizlikten hemen önce ve çevrim sonu */
function criticalTimes(o) {
  const T = o.years, set = new Set([T]);
  for (const ci of [o.lumClean, o.roomClean]) for (let k = 1; k * ci < T - 1e-9 && k < 10000; k++) set.add(k * ci);
  return [...set].sort((a, b) => a - b);
}

/**
 * Tasarım bakım faktörü (formül değeri): LLMF ve LSF bakım çevriminin sonundaki (t = yıllık saat × çevrim yılı),
 * LMF ve RSMF kendi tam temizlik aralıklarının sonundaki değerle alınır. Temizlik aralığı çevrimi tam bölmüyorsa
 * bu birleşim zamanda hiç oluşmaz (çevrim sonunda armatür/oda daha yakın zamanda temizlenmiştir); değer yine de
 * muhafazakârdır ve öyle bildirilir: zamana bağlı gerçek en düşük MF (MFmin, tauMin) ayrıca verilir.
 * Tablolar monoton değilse (uyarılı durum) kritik anlardan daha düşük çıkan değer tasarım MF'si olur.
 * → {MF, MFdesign (2 haneye aşağı yuvarlanmış), LLMF, LSF, LMF, RSMF, t, tau, MFmin, tauMin, combined, k, basis, warnings[], input}
 */
export function maintenanceFactor(input, tables) {
  const o = norm(input, tables);
  const warnings = [];
  const end = factorsAt(o, tables, o.years);
  const lmf = lmfOf(tables, o.category, o.env, o.lumClean);
  const rsmf = rsmfOf(tables, o.dist, o.env, o.roomClean, o.k);
  const MFformula = end.LLMF * end.LSF * lmf.v * rsmf.v;
  // Formül birleşimi çevrim sonunda gerçekten oluşuyor mu? (her iki temizlik aralığı çevrimi tam bölüyorsa evet)
  const divides = (ci) => Math.abs(o.years / ci - Math.round(o.years / ci)) < 1e-9 * Math.max(1, o.years / ci);
  const combined = !(divides(o.lumClean) && divides(o.roomClean));
  let res = { tau: o.years, t: end.t, LLMF: end.LLMF, LSF: end.LSF, LMF: lmf.v, RSMF: rsmf.v, MF: MFformula };
  for (const w of [...end.warn, ...lmf.warn, ...rsmf.warn]) if (!warnings.includes(w)) warnings.push(w);
  let tmin = { tau: o.years, MF: end.MF };
  for (const tau of criticalTimes(o)) {
    const f = factorsAt(o, tables, tau);
    if (f.MF < tmin.MF - 1e-12) tmin = { tau, MF: f.MF };
    if (f.MF < res.MF - 1e-9) res = { tau, t: f.t, LLMF: f.LLMF, LSF: f.LSF, LMF: f.LMF, RSMF: f.RSMF, MF: f.MF };
  }
  if (res.tau !== o.years) warnings.push(`En düşük MF çevrim sonunda değil, ${r3(res.tau)}. yılda (tablo değerleri temizlik aralığıyla monoton azalmıyor)`);
  else if (combined && tmin.MF > res.MF + 1e-6) {
    warnings.push(`Tasarım MF muhafazakâr birleşimdir: LLMF·LSF çevrim sonundaki (${r3(o.years)}. yıl), LMF/RSMF tam temizlik aralığı sonundaki değerle alındı. `
      + `Temizlik aralıkları çevrimi tam bölmediğinden bu birleşim zamanda oluşmaz; zamana bağlı en düşük MF = ${trn(tmin.MF)} (τ = ${trn(tmin.tau)} yıl)`);
  }
  if (!tables.verified) warnings.push(`Tablolar "${tables.label || SAMPLE_LABEL}" — doğrulanmadan proje değeri olarak kullanılmamalı`);
  if (res.MF < 0.5) warnings.push('MF < 0,50: bakım planı gözden geçirilmeli (daha sık temizlik / değişim)');
  return {
    ...res, MFdesign: Math.floor(res.MF * 100 + 1e-9) / 100, MFmin: tmin.MF, tauMin: tmin.tau, combined: combined && res.tau === o.years,
    k: rsmf.k, basis: end.basis, warnings,
    input: { lamp: o.lamp, lampLabel: o.lampObj.label || o.lamp, basis: o.basis, hoursPerYear: o.hoursPerYear, years: o.years, spot: !!o.spot, category: o.category, env: o.env, lumClean: o.lumClean, roomClean: o.roomClean, dist: o.dist, k: o.k, cic: !!o.cic, p0: o.p0 },
  };
}

/** Çevrim boyunca MF(τ) örnekleri (temizlik süreksizliklerinde iki yan da örneklenir) → [{tau, MF}] */
export function mfCurve(input, tables, n = 120) {
  const o = norm(input, tables);
  const T = o.years, pts = new Set();
  for (let i = 0; i <= n; i++) pts.add((T * i) / n);
  for (const tau of criticalTimes(o)) { pts.add(tau); if (tau < T) pts.add(tau + 1e-6 * T); }
  return [...pts].sort((a, b) => a - b).map((tau) => ({ tau, MF: factorsAt(o, tables, tau).MF }));
}

/** MF(τ), çevrimde 1'den MF'ye doğrusal düşerse FC = MF·ln(1/MF)/(1 − MF) */
export function fcLinear(MF) {
  if (!(MF > 0 && MF <= 1)) return NaN;
  if (MF > 1 - 1e-9) return 1;
  return (MF * Math.log(1 / MF)) / (1 - MF);
}

/**
 * Sabit aydınlık düzeyi kontrol faktörü FC.
 *   MF_t = tasarım MF'si (çevrimdeki en küçük değer); r(τ) = min(1, MF_t / MF(τ)); p(τ) = p0 + (1 − p0)·r(τ)
 *   FC = (1/T)·∫₀ᵀ p(τ) dτ  — temizlik anları arasında parça parça Simpson integrali.
 * Kontrol yoksa (cic = false) FC = 1.
 * p0: sürücünün akıdan bağımsız güç payı (0: güç akıyla orantılı). → {FC, FClinear, FCapprox, MF, p0, cic}
 */
export function constantIlluminanceFactor(input, tables, { segments = 64 } = {}) {
  const o = norm(input, tables);
  const mf = maintenanceFactor(input, tables);
  const MFt = mf.MF;
  const out = { MF: MFt, p0: o.p0, cic: !!o.cic, FClinear: fcLinear(MFt), FCapprox: (1 + MFt) / 2 };
  if (!o.cic) return { ...out, FC: 1 };
  const p = (tau) => { const m = factorsAt(o, tables, tau).MF; const r = Math.min(1, MFt / m); return o.p0 + (1 - o.p0) * r; };
  const cuts = [0, ...criticalTimes(o)];
  let I = 0;
  const eps = 1e-9 * o.years;
  // Çok parçalı çevrimde (sık temizlik) parça başına alt aralık sayısı azaltılır: toplam değerlendirme ~16 000 ile sınırlı
  const segN = Math.max(4, Math.min(segments, Math.floor(16000 / cuts.length)));
  for (let s = 1; s < cuts.length; s++) {
    const a = cuts[s - 1] + eps, b = cuts[s];
    if (!(b > a)) continue;
    const n = segN % 2 ? segN + 1 : segN, hS = (b - a) / n;
    let acc = p(a) + p(b);
    for (let i = 1; i < n; i++) acc += (i % 2 ? 4 : 2) * p(a + i * hS);
    I += (acc * hS) / 3;
  }
  return { ...out, FC: Math.min(1, I / o.years) };
}

/** Rapor / arayüz için Türkçe açıklama satırları */
export function explainLines(res, fc = null, fmt = (v, d = 3) => (+v).toFixed(d).replace('.', ',')) {
  const i = res.input;
  const lines = [
    `Lamba: ${i.lampLabel}${res.basis != null ? ` (B${res.basis} verisi)` : ''}`,
    `Çalışma: ${fmt(i.hoursPerYear, 0)} h/yıl × ${fmt(i.years, 2)} yıl çevrim → değerlendirme t = ${fmt(res.t, 0)} h${res.tau !== i.years ? ` (${fmt(res.tau, 2)}. yıl)` : ''}`,
    `LLMF = ${fmt(res.LLMF)}   LSF = ${fmt(res.LSF)}${i.spot ? ' (tekil değişim)' : ''}`,
    `LMF = ${fmt(res.LMF)} (kategori ${i.category}, ${ENV_LABELS[i.env] || i.env}, temizlik ${fmt(i.lumClean, 2)} yıl)`,
    `RSMF = ${fmt(res.RSMF)} (${DIST_LABELS[i.dist] || i.dist}, ${ENV_LABELS[i.env] || i.env}, temizlik ${fmt(i.roomClean, 2)} yıl, k = ${fmt(res.k, 2)})`,
    `MF = LLMF · LSF · LMF · RSMF = ${fmt(res.MF)} → tasarım MF = ${fmt(res.MFdesign, 2)}`,
  ];
  if (res.combined && res.MFmin > res.MF + 1e-6) lines.push(`Not: temizlik aralıkları çevrimi tam bölmüyor; yukarıdaki birleşim muhafazakârdır, zamana bağlı en düşük MF = ${fmt(res.MFmin)} (τ = ${fmt(res.tauMin, 2)} yıl)`);
  if (fc) lines.push(fc.cic
    ? `FC (sabit aydınlık düzeyi kontrolü, p0 = ${fmt(fc.p0, 2)}) = ${fmt(fc.FC)}   [doğrusal düşüş kapalı biçimi ${fmt(fc.FClinear)}; kaba (1 + MF)/2 = ${fmt(fc.FCapprox)}]`
    : 'FC = 1 (sabit aydınlık düzeyi kontrolü yok)');
  return lines;
}
