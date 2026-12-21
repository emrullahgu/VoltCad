// Mobil bellek / başarım bütçesi ve büyük dosya koruması (Dalga 4C — mobil-bellek). Saf mantık: DOM yok, t() yok.
// Arayüz: src/ext/mobilperf.js · Belge: docs/features/mobil.md · Test: tests/mobile-budget.test.js
//
// Karar tablosu üç girdiden bir kademe ve bir "düşük bellek profili" üretir:
//   1. dosya boyutu ve türü (DWG / DXF) → nesne sayısı tahmini (ayrıştırmadan önce),
//   2. gerçek nesne sayısı (ayrıştırmadan sonra; varsa tahminin yerine geçer),
//   3. cihaz bilgisi: W3C Device Memory API (`navigator.deviceMemory`, GiB, ikinin kuvvetine yuvarlanmış; Chromium
//      tarayıcılarında kabaca yuvarlanır ve kırpılır; üst sınır sürüme ve platforma göre değişir: Android'de 8, masaüstünde
//      32'ye dek görüldü), platform (src/platform.js algılaması), çekirdek sayısı ve varsa
//      Chromium'a özgü `performance.memory.jsHeapSizeLimit` (standart dışı).
//
// Kademeler: ok → bilgi → uyari → kritik ("üç kademeli uyarı": bilgi, uyarı, kritik). Kritik kademede açılış onay ister.
//
// ÖNEMLİ: Aşağıdaki katsayılar bir standarttan gelmez; ampirik tahmindir. Masaüstü Node ölçümü (yöntem ve sonuç
// docs/features/mobil.md "Ölçümler") dışındaki değerler — özellikle iOS ve Android bütçeleri — "doğrulanmalı"dır.
// Gerçek cihaz ölçümleri geldikçe yalnız bu tablo güncellenir; arayüz ve testler katsayı adlarına bağlıdır.

export const TIERS = Object.freeze(['ok', 'bilgi', 'uyari', 'kritik']);

/** Ampirik katsayılar (ayrıntı ve kaynak: docs/features/mobil.md). `verified: false` olanlar doğrulanmalı. */
export const COEF = Object.freeze({
  // Dosya baytı / nesne. DXF: grup kodları dolgulu, CRLF, tutamaç ve alt sınıf işaretleriyle gerçek dosyalarda
  // nesne başına ≈ 150–400 bayt görülür; sıkışık sentetik DXF'te 56 bayt ölçüldü. Tahmin bilerek küçük (karamsar) tutulur:
  // küçük bölen → fazla nesne tahmini → erken uyarı. (doğrulanmalı)
  dxfBytesPerEntity: 120,
  // DWG sıkıştırılmış ikili; nesne başına ≈ 30–80 bayt (doğrulanmalı).
  dwgBytesPerEntity: 40,
  // Ayrıştırılmış çizim + CadDocument yükü, nesne başına JS yığını. Masaüstü Node 24 ölçümü ≈ 2,2 KiB (karışık LINE,
  // CIRCLE, TEXT, LWPOLYLINE); tuval önbelleği, seçim dizinleri ve geometri önbelleği payıyla 4 KiB alınır (doğrulanmalı).
  jsBytesPerEntity: 4096,
  // libredwg WASM yığını: modül + ayrıştırma sırasında dosyanın kopyası ve ara nesne modeli. WASM belleği büyür ama
  // küçülmez — bu yüzden işçi ayrıştırmadan sonra sonlandırılır. Sabit pay + dosya baytı çarpanı. Masaüstü Node 24
  // ölçümü (sentetik DXF, RSS − JS yığını): 0,05 MB → ≈ 54 MB, 1,1 MB → ≈ 102 MB, 5,5 MB → ≈ 208 MB, 11 MB → ≈ 294 MB; ≈ 55 MB +
  // dosyanın ≈ 22–43 katı. 56 MB + 30 kat alındı (karamsar). DWG ve tarayıcı WASM'ı için doğrulanmalı.
  wasmBaseBytes: 56 * 1048576,
  wasmFileFactor: 30,
  // Tuval: görüntü tamponu + önbellek tuvali (src/renderer.js `cache`), piksel başına 4 bayt × 2.
  canvasBuffers: 2,
});

/** Bütçe (MB): uygulamanın çizim için kullanmayı göze aldığı çalışma belleği. */
export const BUDGET = Object.freeze({
  desktopDefaultMB: 2048,     // masaüstü, Device Memory bilinmiyor (Electron / Firefox / Safari masaüstü)
  desktopFraction: 0.5,       // masaüstü: deviceMemory × 1024 × pay
  mobileFraction: 0.25,       // Android: deviceMemory × 1024 × pay (sistem ve diğer uygulamalar için pay; doğrulanmalı)
  androidDefaultMB: 512,      // Android, Device Memory yok (Firefox Android) — doğrulanmalı
  iosDefaultMB: 512,          // iOS/iPadOS: Device Memory API yok; WebKit içerik sürecinin sınırı sabit değil — doğrulanmalı
  // performance.memory.jsHeapSizeLimit biliniyorsa ana iş parçacığı payı (JS çizim yükü + tuval) bu sınırın bu payıyla
  // ayrıca karşılaştırılır. WASM belleği ayrıştırma işçisinin WebAssembly.Memory'sindedir, ana yalıtımın (isolate)
  // yığınında değildir: o pay yığın sınırına katılmaz.
  heapLimitFraction: 0.75,
  minMB: 192,
});

/** Kademe eşikleri: tahmini tepe / bütçe oranı. */
export const RATIO = Object.freeze({ bilgi: 0.5, uyari: 0.8, kritik: 1.2 });

/**
 * Telefon/tablette nesne sayısı eşikleri. 300k: Dalga 4 planı §4 "300k nesnelik çizim telefonda açılmayabilir".
 * Ara eşikler bunun yarısı ve çeyreğidir (doğrulanmalı).
 */
export const MOBILE_OBJECTS = Object.freeze({ bilgi: 75000, uyari: 150000, kritik: 300000 });

/** Kullanıcı tercihi (MOBILBELLEK sistem değişkeni) */
export const PREF = Object.freeze({ OFF: 0, AUTO: 1, ALWAYS: 2 });

const MB = 1048576;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const pos = (v) => { const n = num(v); return n != null && n > 0 ? n : null; };

/**
 * Cihaz bilgisini toplar (saf: navigator ve performance benzeri nesneler verilir).
 * @param {{nav?: object, perf?: object, platform?: string, desktop?: boolean, coarse?: boolean, screen?: {w:number,h:number,dpr:number}}} env
 */
export function readDevice(env = {}) {
  const nav = env.nav || {};
  const perf = env.perf || {};
  const platform = String(env.platform || 'other');
  const deviceMemoryGB = pos(nav.deviceMemory);
  const cores = pos(nav.hardwareConcurrency);
  const heapLimitMB = pos(perf.memory?.jsHeapSizeLimit) != null ? perf.memory.jsHeapSizeLimit / MB : null;
  const mobile = !env.desktop && (platform === 'ios' || platform === 'android' || (!!env.coarse && platform !== 'win' && platform !== 'mac' && platform !== 'linux'));
  const s = env.screen || null;
  const screen = s && pos(s.w) && pos(s.h) ? { w: s.w, h: s.h, dpr: pos(s.dpr) || 1 } : null;
  return { platform, desktop: !!env.desktop, mobile, deviceMemoryGB, cores, heapLimitMB, screen };
}

/**
 * Cihaz bütçesi (MB) ve kaynağı. İki ayrı bellek havuzu vardır:
 *   - budgetMB: cihazın toplam çalışma belleği payı (Device Memory ya da platform varsayılanı). Tahmini tepe
 *     (WASM işçisi + JS + tuval) bununla karşılaştırılır.
 *   - heapCapMB: ana iş parçacığının V8 yığın sınırı × heapLimitFraction (yalnız Chromium bildirir). Yalnız ana
 *     iş parçacığı payı (JS çizim yükü + tuval) bununla karşılaştırılır; işçideki WASM belleği bu yığında değildir.
 * @returns {{budgetMB: number, source: 'deviceMemory'|'default-ios'|'default-android'|'default-desktop', heapCapMB: number|null}}
 */
export function deviceBudget(dev) {
  const d = dev || {};
  let budgetMB, source;
  if (d.deviceMemoryGB) {
    budgetMB = d.deviceMemoryGB * 1024 * (d.mobile ? BUDGET.mobileFraction : BUDGET.desktopFraction);
    source = 'deviceMemory';
  } else if (d.platform === 'ios') { budgetMB = BUDGET.iosDefaultMB; source = 'default-ios'; }
  else if (d.mobile) { budgetMB = BUDGET.androidDefaultMB; source = 'default-android'; }
  else { budgetMB = BUDGET.desktopDefaultMB; source = 'default-desktop'; }
  const heapCapMB = d.heapLimitMB ? Math.max(BUDGET.minMB, Math.round(d.heapLimitMB * BUDGET.heapLimitFraction)) : null;
  return { budgetMB: Math.max(BUDGET.minMB, Math.round(budgetMB)), source, heapCapMB };
}

/** Dosya türü (uzantıdan): 'dwg' | 'dxf' | null */
export function fileKind(name) {
  const m = /\.([a-z0-9]+)$/i.exec(String(name || ''));
  const e = m ? m[1].toLowerCase() : '';
  return e === 'dwg' || e === 'dxf' ? e : null;
}

/** Dosya boyutundan nesne sayısı tahmini (ayrıştırmadan önce) */
export function estimateEntities(bytes, kind) {
  const b = pos(bytes) || 0;
  const per = kind === 'dwg' ? COEF.dwgBytesPerEntity : COEF.dxfBytesPerEntity;
  return Math.ceil(b / per);
}

/** Tuval tamponlarının belleği (MB) — ekran ve piksel oranı biliniyorsa */
export function canvasMB(screen, maxDpr = Infinity) {
  if (!screen) return 0;
  const dpr = Math.min(screen.dpr || 1, maxDpr);
  return (screen.w * dpr) * (screen.h * dpr) * 4 * COEF.canvasBuffers / MB;
}

/**
 * Tahmini tepe bellek (MB): WASM ayrıştırma (işçide, ayrıştırma süresince) + JS çizim yükü + tuval.
 * Ayrıştırma bitince WASM payı işçi sonlandırılırsa geri verilir (`steadyMB`).
 */
export function estimatePeak({ bytes = 0, entities = 0, screen = null, maxDpr = Infinity } = {}) {
  const b = pos(bytes) || 0, n = pos(entities) || 0;
  const wasmMB = (COEF.wasmBaseBytes + b * COEF.wasmFileFactor) / MB;
  const jsMB = (n * COEF.jsBytesPerEntity) / MB;
  const cMB = canvasMB(screen, maxDpr);
  return { wasmMB, jsMB, canvasMB: cMB, peakMB: wasmMB + jsMB + cMB, steadyMB: jsMB + cMB };
}

const tierIndex = (t) => Math.max(0, TIERS.indexOf(t));
const maxTier = (a, b) => (tierIndex(a) >= tierIndex(b) ? a : b);

/**
 * Karar tablosu.
 * @param {{bytes?: number, name?: string, entities?: number|null, device: object, pref?: number}} input
 *   entities verilirse (ayrıştırma sonrası gerçek sayı) tahmin yerine o kullanılır.
 * @returns {{tier: string, level: number, kind: string|null, entities: number, estimated: boolean, budgetMB: number,
 *   budgetSource: string, heapCapMB: number|null, peakMB: number, steadyMB: number, ratio: number, heapRatio: number, reasons: string[], confirm: boolean,
 *   profile: {lowMemory: boolean, reclaimParser: boolean, maxDpr: number|null, suggestDesktop: boolean, avoid3d: boolean}}}
 */
export function decide(input = {}) {
  const dev = input.device || readDevice({});
  const pref = input.pref == null ? PREF.AUTO : Number(input.pref);
  const kind = fileKind(input.name) || (input.kind === 'dwg' || input.kind === 'dxf' ? input.kind : null);
  const known = pos(input.entities) != null || input.entities === 0;
  const entities = known ? Math.round(input.entities) : estimateEntities(input.bytes, kind);
  const { budgetMB, source, heapCapMB } = deviceBudget(dev);
  const est = estimatePeak({ bytes: input.bytes, entities, screen: dev.screen });
  const ratio = est.peakMB / budgetMB;
  // ana iş parçacığı payı yığın sınırına karşı (WASM hariç; ayrıntı deviceBudget)
  const heapRatio = heapCapMB ? (est.jsMB + est.canvasMB) / heapCapMB : 0;
  const reasons = [];
  const byRatio = (r) => (r >= RATIO.kritik ? 'kritik' : r >= RATIO.uyari ? 'uyari' : r >= RATIO.bilgi ? 'bilgi' : 'ok');
  let tier = byRatio(ratio);
  if (tier !== 'ok') reasons.push('ratio');
  const byHeap = byRatio(heapRatio);
  if (tierIndex(byHeap) > tierIndex(tier)) { reasons.push('heap'); tier = byHeap; }
  if (dev.mobile) {
    let byObj = 'ok';
    if (entities >= MOBILE_OBJECTS.kritik) byObj = 'kritik';
    else if (entities >= MOBILE_OBJECTS.uyari) byObj = 'uyari';
    else if (entities >= MOBILE_OBJECTS.bilgi) byObj = 'bilgi';
    if (tierIndex(byObj) > tierIndex(tier)) reasons.push('objects');
    tier = maxTier(tier, byObj);
  }
  if (pref === PREF.OFF) { tier = 'ok'; reasons.length = 0; reasons.push('pref-off'); }
  const level = tierIndex(tier);
  const lowMemory = pref === PREF.ALWAYS || (pref !== PREF.OFF && level >= 2);
  if (pref === PREF.ALWAYS) reasons.push('pref-always');
  const profile = {
    lowMemory,
    // WASM belleği küçülmez: telefonda her zaman, başka yerde düşük bellek profilinde işçi ayrıştırmadan sonra kapatılır
    reclaimParser: pref !== PREF.OFF && (dev.mobile || lowMemory),
    // Tuval piksel oranı sınırı: telefonda 3× ekran iki tamponla onlarca MB tutar
    maxDpr: lowMemory ? (level >= 3 ? 1.5 : 2) : null,
    suggestDesktop: dev.mobile && level >= 2,
    avoid3d: lowMemory,
  };
  return {
    tier, level, kind, entities, estimated: !known, budgetMB, budgetSource: source, heapCapMB,
    peakMB: est.peakMB, steadyMB: est.steadyMB, wasmMB: est.wasmMB, ratio, heapRatio, reasons, confirm: level >= 3, profile,
  };
}

/**
 * Ayrıştırılmış çizimdeki nesne sayısı (model + kâğıt alanı + blok tanımları). libredwg-web çıktısı (src/parsecore.js):
 * `db.entities[]`, `db.blocks[].entities[]`. *Model_Space / *Paper_Space blok kayıtları db.entities'teki nesneleri
 * yineler; sayılmaz. Tanınmayan biçimde 0.
 */
export function countEntities(db) {
  if (!db || typeof db !== 'object') return 0;
  let n = Array.isArray(db.entities) ? db.entities.length : 0;
  for (const b of Array.isArray(db.blocks) ? db.blocks : []) {
    if (b && Array.isArray(b.entities) && !/^\*(model|paper)_space/i.test(String(b.name || ''))) n += b.entities.length;
  }
  return n;
}

/**
 * Uygulama açılırken ayrıştırıcı (WASM, ≈ wasmBaseBytes) önden yüklensin mi? Telefonda ve düşük bellek profili
 * zorlandığında hayır: kullanıcı hiç dosya açmasa da bellek tutulurdu. Masaüstünde evet (ilk açılış hızlanır).
 */
export function shouldPreload(dev, pref = PREF.AUTO) {
  if (Number(pref) === PREF.OFF) return true;
  if (Number(pref) === PREF.ALWAYS) return false;
  return !(dev && dev.mobile);
}

/** Ayrıştırma sonrası yeniden değerlendirme: gerçek nesne sayısı tahminden üst kademeye çıkardı mı? */
export function escalated(before, after) {
  return !!before && !!after && after.level > before.level;
}

/** MB biçimi (yerel ondalık ayırıcı için `locale` verilir) */
export function fmtMB(mb, locale = 'tr') {
  const v = Number(mb) || 0;
  return v.toLocaleString(locale, { maximumFractionDigits: v < 10 ? 1 : 0 }) + ' MB';
}

/**
 * Ölçüm kaydı → docs/features/mobil.md "Ölçümler" tablosuna yapıştırılacak Markdown satırı (dil bağımsız sütunlar).
 * Sütunlar: tarih | cihaz | platform | deviceMemory | dosya | MB | nesne | ayrıştırma s | yükleme s | JS yığını MB | kademe
 */
export function measurementRow(m = {}) {
  const cell = (v) => (v == null || v === '' ? '—' : String(v).replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim());
  const f = (v, d = 1) => (num(v) == null ? null : Number(v).toFixed(d));
  return '| ' + [
    cell(m.date), cell(m.device), cell(m.platform), cell(m.deviceMemoryGB != null ? m.deviceMemoryGB + ' GiB' : null),
    cell(m.file), cell(f(m.bytes != null ? m.bytes / MB : null)), cell(m.entities), cell(f(m.parseSec, 2)), cell(f(m.loadSec, 2)),
    cell(f(m.heapMB, 0)), cell(m.tier),
  ].join(' | ') + ' |';
}

export const MEASUREMENT_HEADER = '| Tarih | Cihaz | Platform | deviceMemory | Dosya | MB | Nesne | Ayrıştırma (s) | Yükleme (s) | JS yığını (MB) | Kademe |\n|---|---|---|---|---|---|---|---|---|---|---|';
