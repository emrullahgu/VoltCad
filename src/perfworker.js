// Büyük dosya açılışı: geometri (tesselasyon) + sınır kutusu + çizim sınırlarının ayrıştırma işçisinde hazırlanması.
// Saf mantık (DOM yok). İki taraf:
//   İŞÇİ (src/parser.worker.js): ayrıştırılmış çizimi (db) ÖNCE gönderir; ana iş parçacığı onu açarken
//     (structured clone çözümü) streamGeometry ile model alanı nesnelerini geometry.js/tess ile aynı bağlamda
//     ilkellere çevirir ve PARÇALAR halinde gönderir. Her parça: ilkellerin yazıldığı tek Float64Array akışı +
//     nesne başına konum tablosu (Uint32Array) + bayraklar; arabellekler Transferable (kopyasız) aktarılır.
//     Parçalar arasında işçi olay döngüsüne döner; ana tarafın "dur" iletisini (geomStop) alınca son (boş) parçayı
//     gönderip durur. Böylece ana iş parçacığı hazır olduğu anda o ana kadar hazırlananı alır, bekleme olmaz.
//   ANA İŞ PARÇACIĞI: GeomAssembler parçaları sırayla birleştirir; attachPrebuilt(db, g) → doc.load sırasında
//     CadDocument._build her nesne için takePrebuilt(e) ile hazır ilkelleri alır (yoksa her zamanki gibi tess);
//     reindex, takePrebuiltExtents ile işçinin hesapladığı sınırları (robustExtents) doğrulayarak kullanır.
// Birebir aynılık: işçi aynı JS kodunu (geometry.js) aynı girdiyle çalıştırır; sayılar Float64Array'de bit
// düzeyinde korunur (−0 dahil), ilkel nesnelerinin anahtar sırası "biçim" tablosuyla aynen kurulur. Yazı
// ölçümüne (measureText) bağlı nesneler yalnız ana iş parçacığı aynı dizeler için AYNI genişliği ölçerse
// kabul edilir; aksi halde (ve işçide hata veren nesnelerde) ana iş parçacığında yeniden hesaplanır.
import { tess, primsBBox, newTessPass, I, textMeasureTally, textMeasureLog, textMeasureRaw } from './geometry.js';
import { parseStyles } from './textltype.js';
import { robustExtents } from './perf.js';

export const GEOM_VERSION = 3; // 3: nesne kaydında açılım harcaması + F_TRUNC (Ü7 O-2)
// nesne bayrakları
export const F_PRIMS = 1;   // ilkeller işçide üretildi
export const F_TRUNC = 4;   // blok açılımı bütçede kesildi: ilkeller EKSİK (Ü7 O-2; document.js truncated)
export const F_MEASURE = 2; // üretim yazı ölçümü kullandı (ana tarafta ölçüm doğrulaması gerekir)

// ---------------- Özellik bayrağı (GEOMWORKER sistem değişkeni, src/ext/perfworker.js) ----------------
// 0: kapalı (her şey ana iş parçacığında) · 1: açık, uyarlamalı (ana taraf hazır olunca hazır olanı alır)
// 2: açık, ana taraf işçinin tüm modeli bitirmesini bekler (varsayılan — tarayıcıda ana iş parçacığının
// tesselasyonu işçininkinden ≈2 kat yavaş ölçüldü; bkz. docs/features/perfworker.md)
let mode = 2;
export function setGeomWorker(v) { const n = Math.round(Number(v)); mode = n === 0 || n === 1 ? n : 2; return mode; }
export function geomWorkerEnabled() { return mode; }

/**
 * doc.load'un model alanına _insert ettiği nesneler (1) — CadDocument.load döngüsünün aynısı:
 * pafta (layout) sahibi ya da isInPaperSpace olanlar ve VIEWPORT atlanır.
 */
export function modelEntityMask(db) {
  const ents = db.entities || [];
  const mask = new Uint8Array(ents.length);
  const ms = (db.blocks || []).find((b) => /^\*model_space$/i.test(b.name))?.handle;
  const lays = new Set();
  for (const l of db.layouts || []) if (l.br && l.br !== ms) lays.add(l.br);
  for (let i = 0; i < ents.length; i++) {
    const e = ents[i];
    if (!e) continue;
    const own = e.ownerBlockRecordSoftId;
    if ((own && lays.has(own)) || e.isInPaperSpace) continue;
    if (e.type === 'VIEWPORT') continue;
    mask[i] = 1;
  }
  return mask;
}

// ---------------- Kodlayıcı (işçi) ----------------
// İlkel biçimi: Object.keys sırası + değer türü. Türler:
//   n sayı · s dize (dize tablosu) · t true · f false · z null · u undefined
//   a sayı dizisi · r sayı dizilerinin dizisi · x diğer (structured clone ile "extras" dizisinde)
const plainArray = (v) => Array.isArray(v) && Object.getPrototypeOf(v) === Array.prototype;

class F64Stream {
  constructor(n = 1 << 16) { this.a = new Float64Array(n); this.n = 0; }
  need(k) {
    if (this.n + k <= this.a.length) return;
    let m = this.a.length * 2; while (m < this.n + k) m *= 2;
    const b = new Float64Array(m); b.set(this.a.subarray(0, this.n)); this.a = b;
  }
  push(v) { if (this.n >= this.a.length) this.need(1); this.a[this.n++] = v; }
  /** Sayı dizisi: uzunluk + değerler. Sayı olmayan (ya da delik → undefined) öğede false (çağıran geri sarar) */
  tryArr(v) {
    const L = v.length; this.need(L + 1);
    const a = this.a; let n = this.n; a[n++] = L;
    for (let i = 0; i < L; i++) { const x = v[i]; if (typeof x !== 'number') return false; a[n++] = x; }
    this.n = n;
    return true;
  }
  /** Sayı dizilerinin dizisi (halkalar) */
  tryRings(v) {
    if (!v.length) return false;
    this.push(v.length);
    for (let i = 0; i < v.length; i++) { const r = v[i]; if (!plainArray(r) || !this.tryArr(r)) return false; }
    return true;
  }
  /** Dolu kısım (fazlalık kırpılır: ArrayBuffer.transfer(uzunluk) varsa kopyasız — ES2024 — yoksa kopya) */
  take() {
    const a = this.a, n = this.n;
    if (a.length === n) return a;
    return typeof a.buffer.transfer === 'function' ? new Float64Array(a.buffer.transfer(n * 8)) : a.slice(0, n);
  }
}

/** İlkel kodlayıcı: değerleri akışa yazar, biçimi (anahtar sırası + türler) tablodan bulur/ekler */
class PrimEncoder {
  constructor() {
    this.S = null; this.shapes = []; this.byT = new Map(); this.strIdx = new Map(); this.strs = []; this.extras = [];
    this.keys = []; this.kinds = []; this.lastS = []; this.lastI = []; // anahtar konumu başına son dize önbelleği
  }
  str(v) { let x = this.strIdx.get(v); if (x === undefined) { x = this.strs.length; this.strIdx.set(v, x); this.strs.push(v); } return x; }
  extra(v) { this.S.push(this.extras.length); this.extras.push(v); return 'x'; }
  /** false: düz nesne değil (paketlenemez) */
  encode(p) {
    if (!p || typeof p !== 'object' || Object.getPrototypeOf(p) !== Object.prototype) return false;
    const S = this.S, keys = this.keys, kinds = this.kinds;
    const slot = S.n; S.push(0); // biçim numarası sonradan yazılır
    let nk = 0;
    for (const key in p) { // düz nesne: for-in = Object.keys sırası (Object.prototype'ta sayılabilir özellik yok)
      const v = p[key];
      let kd;
      switch (typeof v) {
        case 'number': S.push(v); kd = 'n'; break;
        case 'string': {
          if (this.lastS[nk] !== v) { this.lastS[nk] = v; this.lastI[nk] = this.str(v); }
          S.push(this.lastI[nk]); kd = 's'; break;
        }
        case 'boolean': kd = v ? 't' : 'f'; break;
        case 'undefined': kd = 'u'; break;
        case 'object':
          if (v === null) { kd = 'z'; break; }
          if (plainArray(v)) {
            const mark = S.n;
            if (S.tryArr(v)) { kd = 'a'; break; }
            S.n = mark;
            if (S.tryRings(v)) { kd = 'r'; break; }
            S.n = mark;
          }
          kd = this.extra(v); break;
        default: kd = this.extra(v); break;
      }
      keys[nk] = key; kinds[nk] = kd; nk++;
    }
    const tv = typeof p.t === 'string' ? p.t : '';
    let list = this.byT.get(tv);
    if (!list) { list = []; this.byT.set(tv, list); }
    let si = -1;
    for (let c = 0; c < list.length && si < 0; c++) {
      const sh = list[c];
      if (sh.keys.length !== nk) continue;
      let eq = true;
      for (let j = 0; eq && j < nk; j++) eq = sh.keys[j] === keys[j] && sh.kinds[j] === kinds[j];
      if (eq) si = sh.idx;
    }
    if (si < 0) {
      si = this.shapes.length;
      const sh = { idx: si, keys: keys.slice(0, nk), kinds: kinds.slice(0, nk) };
      this.shapes.push(sh); list.push(sh);
    }
    S.a[slot] = si;
    return true;
  }
}

/** Ölçülen dizeler: ilk görülme sırasıyla (parçalara yalnız yeni dizeler eklenir) */
class MeasureLog {
  constructor() { this.seen = new Set(); this.list = []; }
  add(s) { if (!this.seen.has(s)) { this.seen.add(s); this.list.push(s); } }
}

/**
 * İşçi tarafı paketleyici: model nesnelerini sırayla parçalara paketler. Biçim / dize / extras / ölçüm
 * tabloları parçalar arasında ortaktır; her parça yalnız YENİ girdileri taşır (ana taraf sırayla birleştirir).
 * Parça: {v, n, seq, from, to, f64, offs (to−from+1), flags (to−from), shapes, strs, extras, mstr, mw,
 *         built, failed, measuredEnts, last, ext, extBoxes, ms}
 */
export class GeomPacker {
  constructor(db) {
    this.t0 = now();
    this.ents = db.entities || [];
    this.n = this.ents.length;
    this.mask = modelEntityMask(db);
    // doc.load ile aynı bağlam: blok adı → blok (sonraki aynı ad öncekini ezer), yazı stilleri
    this.blocks = new Map();
    for (const b of db.blocks || []) this.blocks.set(b.name, b);
    this.styles = parseStyles(db.styles);
    this.attmode = db.header?.ATTMODE;
    this.E = new PrimEncoder();
    this.mlog = new MeasureLog();
    this.boxes = [];
    this.pass = newTessPass(); // Ü7 O-2: çizim düzeyi açılım bütçesi (ana taraftaki CadDocument.tessUsed ile aynı sıra ve sınır)
    this.i = 0; this.seq = 0;
    this.sent = { shapes: 0, strs: 0, extras: 0, mstr: 0 };
    this.tot = { built: 0, failed: 0, measuredEnts: 0, tess: 0 };
  }
  get finished() { return this.i >= this.n; }
  /**
   * Bir sonraki parça: en çok maxEnts nesne ya da maxMs süre (her nesneden sonra denetlenir; en az bir nesne).
   * stop: true → nesne işlemeden son (boş) parça.
   * @returns {{msg: object, transfer: ArrayBuffer[]}}
   */
  step({ maxEnts = Infinity, maxMs = Infinity, stop = false } = {}) {
    const t0 = now();
    const { ents, mask, E, n } = this;
    const from = this.i;
    const S = new F64Stream(Math.min(1 << 24, Math.max(1 << 12, Math.min(n - from, maxEnts === Infinity ? n : maxEnts) * 48)));
    E.S = S;
    const offs = [];
    const flagsArr = [];
    let built = 0, failed = 0, measuredEnts = 0;
    const ctx = () => ({ m: I, layer: null, color: null, blocks: this.blocks, depth: 0, styles: this.styles, pass: this.pass, attmode: this.attmode });
    let i = from;
    const timed = maxMs !== Infinity;
    textMeasureLog(this.mlog);
    try {
      for (; !stop && i < n && i - from < maxEnts; i++) {
        // süre doldu: kalan sonraki parçada. Her nesneden sonra denetlenir (d2/perfworker-fix: 512 nesnede bir
        // denetim, INSERT ağırlıklı çizimde bir parçayı GEOMWORKER=2 bekleme sınırının ötesine taşıyabiliyordu)
        if (timed && i > from && now() - t0 > maxMs) break;
        offs.push(S.n); flagsArr.push(0);
        if (!mask[i]) continue;
        const prims = [];
        const m0 = textMeasureTally();
        this.pass.truncated = false;
        const u0 = this.pass.used;
        // hata: ana iş parçacığında (uyarısıyla) yeniden. Harcama geri ALINMAZ: ana taraf aynı nesne için aynı harcamayı yazar,
        // sonraki nesnelerin payı işçisiz yüklemeyle aynı kalır.
        try { tess(ents[i], ctx(), prims); } catch { failed++; continue; }
        const bbox = primsBBox(prims);
        let fl = F_PRIMS;
        const measured = textMeasureTally() !== m0;
        // kayıt: ilkel sayısı, kutu (var/yok + 4 değer), ilkeller
        const start = S.n;
        let ok = true;
        S.push(prims.length); S.push(this.pass.used - u0);
        if (bbox) { S.need(5); S.push(1); S.push(bbox[0]); S.push(bbox[1]); S.push(bbox[2]); S.push(bbox[3]); } else S.push(0);
        const x0 = E.extras.length;
        for (let k = 0; ok && k < prims.length; k++) ok = E.encode(prims[k]);
        if (!ok) { S.n = start; E.extras.length = x0; failed++; continue; }
        if (bbox) this.boxes.push(bbox);
        if (measured) { fl |= F_MEASURE; measuredEnts++; }
        if (this.pass.truncated) fl |= F_TRUNC;
        flagsArr[flagsArr.length - 1] = fl;
        built++;
      }
    } finally { textMeasureLog(null); E.S = null; }
    offs.push(S.n);
    this.i = i;
    const tTess = now() - t0;
    this.tot.built += built; this.tot.failed += failed; this.tot.measuredEnts += measuredEnts; this.tot.tess += tTess;
    const last = stop || i >= n;
    // çizim sınırları (CadDocument.extents(false) — reindex ızgara boyutu): yalnız tüm model paketlendiyse
    let ext = null, tExt = 0;
    if (last && i >= n) { const t1 = now(); ext = robustExtents(this.boxes); tExt = now() - t1; }
    const sent = this.sent;
    const mstr = this.mlog.list.slice(sent.mstr);
    const mw = new Float64Array(mstr.length);
    for (let k = 0; k < mstr.length; k++) mw[k] = textMeasureRaw(mstr[k]);
    const f64 = S.take();
    const offsU = Uint32Array.from(offs), flags = Uint8Array.from(flagsArr);
    const msg = {
      v: GEOM_VERSION, n, seq: this.seq++, from, to: i, f64, offs: offsU, flags,
      shapes: E.shapes.slice(sent.shapes).map((sh) => sh.keys.map((k, j) => [k, sh.kinds[j]])),
      strs: E.strs.slice(sent.strs), extras: E.extras.slice(sent.extras), mstr, mw,
      built, failed, measuredEnts, last, ext, extBoxes: this.boxes.length,
      ms: { tess: tTess, ext: tExt, total: now() - this.t0, tessAll: this.tot.tess },
    };
    sent.shapes = E.shapes.length; sent.strs = E.strs.length; sent.extras = E.extras.length; sent.mstr = this.mlog.list.length;
    return { msg, transfer: [f64.buffer, offsU.buffer, flags.buffer, mw.buffer] };
  }
}

/**
 * Tek parça paketleme (sınamalar ve araçlar): tüm model (ya da opts.budgetMs süresi dolana kadarki önek)
 * tek parçada, son parça olarak. Dönen msg doğrudan attachPrebuilt'e verilebilir.
 * @returns {{g: object, transfer: ArrayBuffer[]}}
 */
export function packGeometry(db, opts = {}) {
  const P = new GeomPacker(db);
  const { msg, transfer } = P.step({ maxMs: opts.budgetMs > 0 ? opts.budgetMs : Infinity });
  if (!msg.last) { msg.last = true; msg.ext = null; } // süre doldu: kalan nesneler ana tarafta
  return { g: msg, transfer };
}

// ---------------- Akış (işçi tarafı, src/parser.worker.js) ----------------
const PART_MS = 40;            // parça süresi: ana tarafın "dur" iletisine en geç bu kadar sonra yanıt
const PART_ENTS = 65536;       // parça başına en çok nesne (bellek tepe değeri)
const stopIds = new Set(), forceIds = new Set();
let streamId = null;
/**
 * Ana tarafın "dur" iletisi (geomStop: id) — sonraki parça sınırında son parça gönderilir.
 * force: true → GEOMWORKER=2 (wait) akışı da durur (ana taraf beklemeyi bıraktı; d2/perfworker-fix)
 */
export function stopGeometry(id, force = false) { if (id === streamId) { stopIds.add(id); if (force) forceIds.add(id); } }
/** Yeni ayrıştırma başlarken süren akış (varsa, GEOMWORKER=2 dahil) durdurulur */
export function stopAllGeometry() { if (streamId !== null) { stopIds.add(streamId); forceIds.add(streamId); } }
// görev sırası boşaltımı: MessageChannel (setTimeout iç içe çağrılarda ≥4 ms'ye kısılır)
function yieldTask() {
  if (typeof MessageChannel === 'function') {
    return new Promise((r) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => { ch.port1.close(); r(); };
      ch.port2.postMessage(null);
    });
  }
  return new Promise((r) => setTimeout(r, 0));
}
/**
 * İşçi: db'nin geometrisini parçalar halinde post(msg, transfer) ile gönderir. Her parçadan sonra olay
 * döngüsüne döner (geomStop iletisi alınabilsin). Hata olursa post(null) — ana taraf yedek yola geçer.
 * opts.wait: true → durdurulamaz (GEOMWORKER=2: ana taraf hepsini bekler)
 */
export async function streamGeometry(id, db, post, opts = {}) {
  streamId = id;
  try {
    const P = new GeomPacker(db);
    for (;;) {
      const stop = stopIds.has(id) && (!opts.wait || forceIds.has(id));
      const { msg, transfer } = P.step({ maxEnts: opts.partEnts ?? PART_ENTS, maxMs: opts.partMs ?? PART_MS, stop });
      if (opts.ser != null) msg.ms.ser = opts.ser;
      post(msg, transfer);
      if (msg.last) return;
      await yieldTask();
      if (streamId !== id) { // yeni ayrıştırma başladı: bu akış artık okunmayacak
        post({ v: GEOM_VERSION, abandoned: true, seq: P.seq, last: true }, []);
        return;
      }
    }
  } catch (err) {
    post(null, []);
  } finally {
    stopIds.delete(id); forceIds.delete(id);
    if (streamId === id) streamId = null;
  }
}

// ---------------- Birleştirici (ana iş parçacığı) ----------------
/** Parçaları sırayla birleştirir; sıra / süreklilik bozulursa geçersiz olur (yedek yol) */
export class GeomAssembler {
  constructor() {
    this.parts = []; this.shapes = []; this.strs = []; this.extras = []; this.mstr = []; this.mw = [];
    this.n = -1; this.to = 0; this.seq = 0; this.last = false; this.bad = null;
    this.built = 0; this.failed = 0; this.measuredEnts = 0; this.ext = null; this.extBoxes = 0; this.ms = null;
  }
  add(c) {
    if (this.bad || this.last) return;
    if (!c || typeof c !== 'object') { this.bad = 'işçi geometrisi yok'; return; }
    if (c.v !== GEOM_VERSION || c.seq !== this.seq) { this.bad = 'parça sırası/sürümü'; return; }
    this.seq++;
    if (c.abandoned) { this.bad = 'akış bırakıldı'; return; }
    if (this.n < 0) this.n = c.n;
    const L = c.to - c.from;
    if (c.n !== this.n || c.from !== this.to || !(L >= 0) || c.to > c.n || !(c.f64 instanceof Float64Array)
      || !(c.offs instanceof Uint32Array) || c.offs.length !== L + 1 || !(c.flags instanceof Uint8Array) || c.flags.length !== L
      || !Array.isArray(c.shapes) || !Array.isArray(c.strs) || !Array.isArray(c.extras) || !Array.isArray(c.mstr)
      || !(c.mw instanceof Float64Array) || c.mw.length !== c.mstr.length) { this.bad = 'parça biçimi'; return; }
    for (let k = 0; k < c.offs.length; k++) if (c.offs[k] > c.f64.length || (k && c.offs[k] < c.offs[k - 1])) { this.bad = 'parça konum tablosu'; return; }
    if (L) this.parts.push({ from: c.from, to: c.to, f64: c.f64, offs: c.offs, flags: c.flags });
    for (const s of c.shapes) this.shapes.push(s);
    for (const s of c.strs) this.strs.push(s);
    for (const x of c.extras) this.extras.push(x);
    for (let k = 0; k < c.mstr.length; k++) { this.mstr.push(c.mstr[k]); this.mw.push(c.mw[k]); }
    this.to = c.to;
    this.built += c.built | 0; this.failed += c.failed | 0; this.measuredEnts += c.measuredEnts | 0;
    this.ms = c.ms || this.ms;
    if (c.last) { this.last = true; this.ext = this.to === this.n && Array.isArray(c.ext) ? c.ext : null; this.extBoxes = c.extBoxes | 0; }
  }
}

// ---------------- Çözücü (ana iş parçacığı) ----------------
let active = null;
let lastStats = null;
/** Son açılışın işçi geometrisi istatistikleri (PERFWORKER bilgi komutu) */
export function geomStats() { return lastStats; }

const KIND_CODE = { n: 1, s: 2, t: 3, f: 4, z: 5, u: 6, a: 7, r: 8, x: 9 };
// geometry.js tess içindeki ilkel nesne değişmezlerinin anahtar sıraları (hızlı kurulum; sıra aynen korunur)
const LIT_PL = 1, LIT_TEXT = 2, LIT_FILL = 3;
const LITS = [[LIT_PL, ['t', 'pts', 'closed', 'curve', 'layer', 'color', 'lt', 'lw', 'lts']],
  [LIT_TEXT, ['t', 'x', 'y', 'h', 'rot', 'str', 'ha', 'va', 'wf', 'layer', 'color']],
  [LIT_FILL, ['t', 'rings', 'layer', 'color']]];
/** Biçim → {keys, codes, lit}: lit, anahtarların önekini oluşturan bilinen değişmez (yoksa 0) */
function compileShape(sh) {
  if (!Array.isArray(sh)) throw new Error('biçim');
  const keys = [], codes = [];
  for (const pair of sh) {
    const k = pair?.[0], c = KIND_CODE[pair?.[1]];
    if (typeof k !== 'string' || !c || k === '__proto__' || keys.includes(k)) throw new Error('biçim');
    keys.push(k); codes.push(c);
  }
  let lit = 0;
  for (const [id, lk] of LITS) if (lk.length <= keys.length && lk.every((k, j) => keys[j] === k)) { lit = id; break; }
  return { keys, codes, lit };
}

/** Tek parça (packGeometry çıktısı) ya da GeomAssembler → birleşik görünüm (geçersizse null) */
function asAssembled(g) {
  if (g instanceof GeomAssembler) return g.bad || !g.last ? null : g;
  const A = new GeomAssembler();
  A.add(g);
  return A.bad || !A.last ? null : A;
}

/**
 * Ana iş parçacığı: işçi geometrisini db nesnelerine bağlar (doc.load'dan hemen önce).
 * Yazı ölçümü doğrulaması: işçinin ölçtüğü her dize burada da ölçülür; tek bir fark bile varsa ölçüme bağlı
 * nesnelerin hiçbiri kabul edilmez (ana iş parçacığında yeniden hesaplanır).
 * @param g packGeometry().g ya da GeomAssembler
 * @returns {object|null} istatistik
 */
export function attachPrebuilt(db, g) {
  active = null;
  const ents = db?.entities;
  const A = g ? asAssembled(g) : null;
  if (!A || !Array.isArray(ents) || ents.length !== A.n) return null;
  const t0 = now();
  let measureOk = true;
  for (let i = 0; i < A.mstr.length && measureOk; i++) measureOk = Object.is(textMeasureRaw(A.mstr[i]), A.mw[i]);
  const shapes = A.shapes.map(compileShape);
  const map = new Map(); // güçlü başvuru: yalnız doc.load süresince (releasePrebuilt ile bırakılır)
  const partOf = new Int32Array(A.n).fill(-1);
  let count = 0;
  for (let pi = 0; pi < A.parts.length; pi++) {
    const P = A.parts[pi];
    for (let i = P.from; i < P.to; i++) {
      const fl = P.flags[i - P.from];
      if (!(fl & F_PRIMS)) continue;
      if ((fl & F_MEASURE) && !measureOk) continue;
      const e = ents[i];
      if (e && typeof e === 'object' && !map.has(e)) { map.set(e, i); partOf[i] = pi; count++; }
    }
  }
  active = { A, map, partOf, measureOk, used: new Uint8Array(A.n), misses: 0, shapes,
    vals: new Array(Math.max(0, ...shapes.map((s) => s.keys.length))), taken: 0, allIn: count === A.built };
  lastStats = { built: A.built, accepted: count, failed: A.failed, measuredEnts: A.measuredEnts, measureOk, strings: A.mstr.length,
    n: A.n, done: A.to, parts: A.parts.length, workerMs: A.ms, attachMs: now() - t0, extentsReused: false,
    bytes: A.parts.reduce((s, P) => s + P.f64.byteLength + P.offs.byteLength + P.flags.byteLength, 0) };
  return lastStats;
}

/** Bağlı işçi geometrisini bırakır (doc.load sonunda; tek kullanımlıktır) */
export function releasePrebuilt() {
  if (active && lastStats) lastStats.taken = active.taken;
  active = null;
}

/**
 * CadDocument._build: nesnenin işçide hazırlanmış {prims, bbox, cost, trunc}'u (tek kullanımlık) ya da null.
 * Yalnız attachPrebuilt ile releasePrebuilt arasında (doc.load) etkindir.
 */
export function takePrebuilt(e) {
  if (!active) return null;
  const i = active.map.get(e);
  if (i === undefined || active.used[i]) { active.misses++; return null; } // ana iş parçacığında kurulan nesne
  active.used[i] = 1;
  let r;
  try { r = decodeEntity(active, i); } catch (err) { // bozuk paket: kalan her şey ana iş parçacığında (tess)
    console.warn('İşçi geometrisi çözülemedi; ana iş parçacığı yoluna dönülüyor', err);
    if (lastStats) { lastStats.decodeError = String(err?.message || err); lastStats.taken = active.taken; }
    active = null;
    return null;
  }
  active.taken++;
  return r;
}

function decodeEntity(X, i) {
  const { A, shapes } = X;
  const P = A.parts[X.partOf[i]];
  const a = P.f64, strs = A.strs, extras = A.extras;
  let p = P.offs[i - P.from];
  const end = P.offs[i - P.from + 1];
  const np = a[p++];
  if (!(np >= 0 && np === Math.floor(np))) throw new Error('ilkel sayısı');
  const cost = a[p++];
  if (!(cost >= 0)) throw new Error('açılım harcaması');
  let bbox = null;
  const hb = a[p++];
  if (hb === 1) { bbox = [a[p], a[p + 1], a[p + 2], a[p + 3]]; p += 4; } else if (hb !== 0) throw new Error('kutu işareti');
  const prims = new Array(np);
  const V = X.vals;
  for (let k = 0; k < np; k++) {
    const sh = shapes[a[p++]];
    if (!sh) throw new Error('biçim numarası');
    const keys = sh.keys, codes = sh.codes, nk = keys.length;
    for (let j = 0; j < nk; j++) {
      switch (codes[j]) {
        case 1: V[j] = a[p++]; break;
        case 2: { const s = strs[a[p++]]; if (s === undefined) throw new Error('dize numarası'); V[j] = s; break; }
        case 3: V[j] = true; break;
        case 4: V[j] = false; break;
        case 5: V[j] = null; break;
        case 6: V[j] = undefined; break;
        case 7: { const L = a[p++]; if (!(L >= 0 && p + L <= end)) throw new Error('dizi boyu'); const v = new Array(L); for (let q = 0; q < L; q++) v[q] = a[p + q]; p += L; V[j] = v; break; }
        case 8: {
          const R = a[p++]; if (!(R >= 0 && p + R <= end)) throw new Error('halka sayısı');
          const rr = new Array(R);
          for (let s = 0; s < R; s++) { const L = a[p++]; if (!(L >= 0 && p + L <= end)) throw new Error('halka boyu'); const v = new Array(L); for (let q = 0; q < L; q++) v[q] = a[p + q]; p += L; rr[s] = v; }
          V[j] = rr; break;
        }
        default: { const x = a[p++]; if (!(x >= 0 && x < extras.length)) throw new Error('extras numarası'); V[j] = extras[x]; break; }
      }
    }
    // geometry.js'teki nesne değişmezleriyle aynı anahtar sırası: önek değişmezle, kalanı sırayla eklenir
    let o, j0;
    switch (sh.lit) {
      case LIT_PL: o = { t: V[0], pts: V[1], closed: V[2], curve: V[3], layer: V[4], color: V[5], lt: V[6], lw: V[7], lts: V[8] }; j0 = 9; break;
      case LIT_TEXT: o = { t: V[0], x: V[1], y: V[2], h: V[3], rot: V[4], str: V[5], ha: V[6], va: V[7], wf: V[8], layer: V[9], color: V[10] }; j0 = 11; break;
      case LIT_FILL: o = { t: V[0], rings: V[1], layer: V[2], color: V[3] }; j0 = 4; break;
      default: o = {}; j0 = 0;
    }
    for (let j = j0; j < nk; j++) o[keys[j]] = V[j];
    prims[k] = o;
  }
  if (p !== end) throw new Error('kayıt sınırı');
  return { prims, bbox, cost, trunc: (P.flags[i - P.from] & F_TRUNC) !== 0 };
}

/**
 * CadDocument.reindex: işçinin hesapladığı extents(false) yalnız belgenin kutu kümesi işçinin kutularıyla
 * AYNI ise döner; aksi halde null (çağıran kendisi hesaplar). Koşullar: tüm model işçide paketlendi, işçinin
 * ürettiği her nesne alındı, yükleme boyunca hiçbir _build ana iş parçacığında tesselasyon yapmadı
 * (takePrebuilt ıskalamadı — yükleme kancasının eklediği / yeniden kurduğu nesneler dahil) ve kutulu öğe
 * sayısı işçininkiyle aynı.
 */
export function takePrebuiltExtents(doc) {
  const X = active;
  if (!X || !X.allIn || X.misses || X.taken !== X.A.built || !X.A.ext) return null;
  let c = 0;
  for (const it of doc.items.values()) if (it.bbox) c++;
  if (c !== X.A.extBoxes) return null;
  if (lastStats) lastStats.extentsReused = true;
  return X.A.ext.slice();
}

// ---------------- İşçi ↔ ana iş parçacığı mesajlaşması (ana taraf) ----------------
// parser.worker önce {id, ok, db, geom: 'pending', geomMode} sonra {id, geom: parça|null} iletileri gönderir.
const WAIT_IDLE_MS = 10000; // GEOMWORKER=2: iki parça arası en uzun bekleme (aşılırsa yedek yol)
const WAIT_STOP_MS = 5000;  // GEOMWORKER=1: "dur" iletisinden sonra son parçayı bekleme üst sınırı
const streams = new Map();  // id -> {asm, done, resolve}
let adoptedMax = -Infinity; // en son bağlanan açılışın kimliği (ondan eski / ona ait geç parçalar atılır)
function streamOf(id) {
  let s = streams.get(id);
  if (!s) { s = { asm: new GeomAssembler(), done: false, resolve: null, tick: null }; streams.set(id, s); }
  return s;
}
let newestSeen = -Infinity; // geometri parçası gelen en yeni ayrıştırma kimliği
const DROPPED = Object.freeze({ bad: 'akış bırakıldı', last: false, add() {} });
/** Ana tarafta tutulan (henüz bağlanmamış) akış sayısı (sınamalar / tanılama) */
export function geomStreamCount() { return streams.size; }
/** main.js worker.onmessage: geometri iletisi ise işler ve true döner */
export function onGeometryMessage(data) {
  if (!data || data.db !== undefined || data.geom === undefined) return false;
  if (!(data.id > adoptedMax)) return true; // bağlanmış / bırakılmış açılışın geç gelen parçası: atılır
  // d2/perfworker-fix: işçi aynı anda tek akış yürütür (yeni ayrıştırma eskisini keser) → daha eski kimlikli
  // akışların parçaları artık kullanılmayacak; bellekte tutulmaz (bekleyen varsa geometrisiz sürer)
  if (data.id < newestSeen) return true; // daha yeni bir akış başlamış: eskinin geç parçası atılır
  if (data.id > newestSeen) {
    newestSeen = data.id;
    for (const [k, o] of streams) {
      if (k >= data.id) continue;
      if (o.resolve) { o.asm = DROPPED; o.done = true; o.resolve(); } else streams.delete(k);
    }
  }
  const s = streamOf(data.id);
  if (s.done) return true;
  s.asm.add(data.geom);
  if (s.asm.bad || s.asm.last) { s.done = true; s.resolve?.(); } else s.tick?.();
  return true;
}
/** İşçi çöktüğünde bekleyenleri geometrisiz sürdür */
export function failGeometry() {
  for (const s of streams.values()) { if (!s.asm.bad) s.asm.bad = 'işçi hatası'; s.done = true; s.resolve?.(); }
  streams.clear();
}
/**
 * main.js openBuffer: işçi geometrisini alıp db'ye bağlar (doc.load'dan hemen önce çağrılır).
 * GEOMWORKER=1: işçiye "dur" (send({geomStop: id})) gönderilir; işçi o ana kadar hazırladığını son parçayla
 * kapatır (en geç bir parça süresi). GEOMWORKER=2: tüm model beklenir (parçalar arası 10 sn'den uzun
 * sessizlikte yedek yol).
 * Geometri istenmemişse ya da gelmezse hiçbir şey yapmaz (ana iş parçacığı yolu = yedek).
 * Bekleme süresi dolarsa işçiye zorlamalı "dur" (send({geomStop: id, force: true})) gönderilir; GEOMWORKER=2
 * akışı da durur, bırakılan iş arka planda sürmez (d2/perfworker-fix).
 * opts.idleMs / opts.stopMs: bekleme sınırları (sınamalar için; varsayılan 10 sn / 5 sn)
 */
export async function adoptWorkerGeometry(res, send, opts = {}) {
  if (!res || res.geom !== 'pending') { lastStats = null; return null; }
  const id = res.id;
  for (const k of [...streams.keys()]) if (k !== id) streams.delete(k); // eski açılışların artığı
  const s = streamOf(id);
  const t0 = now();
  const waitAll = res.geomMode === 2;
  if (!s.done && !waitAll) { try { send?.({ geomStop: id }); } catch { /* işçi yok: süre dolunca yedek yol */ } }
  if (!s.done) {
    // hareketsizlik süresi: her parça sayacı yeniler (büyük çizimde ilerleyen işçi kesilmez, takılan işçi beklenmez)
    const limit = waitAll ? (opts.idleMs ?? WAIT_IDLE_MS) : (opts.stopMs ?? WAIT_STOP_MS);
    await new Promise((resolve) => {
      let timer = null;
      const expire = () => {
        s.resolve = s.tick = null;
        try { send?.({ geomStop: id, force: true }); } catch { /* işçi yok */ }
        resolve();
      };
      const arm = () => { if (timer !== null) clearTimeout(timer); timer = setTimeout(expire, limit); };
      s.tick = arm;
      s.resolve = () => { clearTimeout(timer); s.resolve = s.tick = null; resolve(); };
      arm();
    });
  }
  streams.delete(id);
  if (id > adoptedMax) adoptedMax = id;
  for (const k of [...streams.keys()]) if (k <= adoptedMax) streams.delete(k);
  const waitMs = now() - t0;
  let st = null;
  try { st = s.done && !s.asm.bad ? attachPrebuilt(res.db, s.asm) : null; } catch (err) { active = null; console.warn('İşçi geometrisi bağlanamadı', err); }
  if (st) st.waitMs = waitMs;
  else lastStats = null;
  // güvenlik ağı: doc.load (eşzamanlı) bittikten sonra bağ mutlaka çözülür
  setTimeout(releasePrebuilt, 0);
  return st;
}

function now() { return globalThis.performance?.now ? globalThis.performance.now() : Date.now(); }
