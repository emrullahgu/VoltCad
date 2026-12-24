// Ü4.7 Tarama desen kütüphanesi (saf mantık, DOM yok): yaygın ANSI / ISO / genel desenlerin VoltCAD için özgün karşılıkları,
// desen kategorileri, palet küçük resmi için parça üretimi, canlı önizleme parçaları ve AutoCAD .PAT uyumluluk denetimi.
// Arayüz: src/ext/hatch3.js · temel desen mantığı: src/hatchpat.js · belge: docs/features/hatch3.md
//
// Telif notu: Autodesk acad.pat / acadiso.pat içeriği KULLANILMADI ve kopyalanmadı. Desenler aşağıdaki
// geometrik tanımlardan JavaScript'te üretilir (ad uyumluluğu için yaygın adlar kullanılır; sayılar VoltCAD'e özgüdür):
//  - ISO02W100 … ISO15W100: ISO 128-20 çizgi tiplerinin herkese açık öğe dizileri (çizgi, boşluk, nokta) — 1 mm kalem
//    için uzun çizgi 24, çizgi 12, boşluk 3, nokta 0,5 mm; desen satır aralığı 5 mm.
//  - HEX: kenarı a olan düzgün altıgen döşeme (0°/60°/120° kenar aileleri; çizgi a, boşluk 2a; satır kayması 1,5a, √3/2·a).
//  - TRIANG / NET3: üç eşit aralıklı çizgi ailesinin (0°, 60°, 120°) oluşturduğu eşkenar üçgen döşeme.
//  - BRICK: koşu bağı tuğla (yarım şaşırtmalı derzler). EARTH: sepet örgüsü (dama düzeninde yatay/düşey üçlü çizgi).
//  - ANSI33…ANSI38: ANSI Y14.2 malzeme taramalarının sözlü tarifleri (45° çizgi + kesik/nokta düzenleri); aralık ve
//    kesik uzunlukları VoltCAD için seçildi.
//  - AR-SAND / AR-CONC: sabit tohumlu sözde rastgele nokta/çentik aileleri (özgün üretim).
import { parsePat, formatPat, patternToDefLines, patternSegments, userDefLines, selectRingsByStyle, BUILTIN_PATTERNS } from './hatchpat.js';
import { t, N_ } from './i18n.js';

const S3 = Math.sqrt(3);
const r10 = (v) => { const r = +(+v).toPrecision(10); return Object.is(r, -0) ? 0 : r; };
const L = (angle, x, y, dx, dy, ...dashes) => ({ angle, x: r10(x), y: r10(y), dx: r10(dx), dy: r10(dy), dashes: dashes.map(r10) });

/** Sabit tohumlu sözde rastgele (mulberry32) — aynı desen her çalıştırmada aynı */
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}

// ============================================================ desen üreticileri
/** Kenarı a olan düzgün altıgen döşeme (düz kenarı yatay) */
export function hexLines(a = 3) {
  const dx = 1.5 * a, dy = (S3 / 2) * a;
  return [L(0, 0, 0, dx, dy, a, -2 * a), L(60, a, 0, dx, dy, a, -2 * a), L(120, 1.5 * a, dy, dx, dy, a, -2 * a)];
}
/** Kenarı s olan eşkenar üçgen döşeme: üç ailenin aralığı yükseklik h = s·√3/2 */
export function triangleLines(s = 6) {
  const h = s * S3 / 2;
  return [L(0, 0, 0, 0, h), L(60, 0, 0, 0, h), L(120, 0, 0, 0, h)];
}
/** Koşu bağı tuğla: tuğla boyu w, yüksekliği h (derzler yarım boy kaydırmalı) */
export function brickLines(w = 12.7, h = 6.35) {
  // düşey derz: 90° çizgi (yerel d = +y, n = −x); komşu aile w/2 solda ve h kaydırmalı → aynı sırada derzler w aralıklı
  return [L(0, 0, 0, 0, h), L(90, 0, 0, h, w / 2, h, -h)];
}
/** Sepet örgüsü: c × c hücreler, çift hücrede üç yatay, tek hücrede üç düşey çizgi */
export function basketLines(c = 6) {
  const q = [c / 6, c / 2, 5 * c / 6];
  return [...q.map((y) => L(0, 0, y, c, c, c, -c)), ...q.map((x) => L(90, x, c, c, c, c, -c))];
}
/** Kare kutucuklar: kenar s, adım p */
export function squareLines(s = 3, p = 6) {
  return [L(0, 0, 0, 0, p, s, s - p), L(0, 0, s, 0, p, s, s - p), L(90, 0, 0, 0, p, s, s - p), L(90, s, 0, 0, p, s, s - p)];
}
/** Artı işaretleri: kol boyu k, adım p (merkezler (k/2 + p·i, p·j)) */
export function crossLines(k = 3, p = 8) {
  return [L(0, 0, 0, 0, p, k, k - p), L(90, k / 2, -k / 2, 0, p, k, k - p)];
}
/** ISO 128 çizgi tipi deseni: 0°, satır aralığı sp, öğeler (+ çizgi, − boşluk) */
const isoLines = (sp, ...d) => [L(0, 0, 0, 0, sp, ...d)];
/** Sözde rastgele nokta (ve kısa çentik) aileleri */
function scatterLines(seed, { n = 6, period = 6, dash = 0, angles = [0] } = {}) {
  const R = rng(seed), out = [];
  for (let i = 0; i < n; i++) {
    const ang = angles[i % angles.length] + (angles.length > 1 ? Math.round(R() * 30) : 0);
    const len = dash > 0 && i % 2 ? dash * (0.6 + 0.8 * R()) : 0;
    const p = period * (0.85 + 0.5 * R());
    out.push(L(ang, R() * period, R() * period, p * (0.3 + 0.6 * R()), p, len, -(p * (1.1 + R())) ));
  }
  return out;
}

const perp45 = (d) => [-d / Math.SQRT2, d / Math.SQRT2];

/** Kütüphane desen tanımları: [ad, açıklama, kategori, çizgiler] */
const DEFS = [
  // ---- ANSI malzeme taramaları (VoltCAD karşılıkları)
  ['ANSI33', N_('Bronz, pirinç, bakır (45° düz + kesikli)'), 'ANSI', [L(45, 0, 0, 0, 6.35), L(45, ...perp45(3.175), 3, 6.35, 3, -1.5)]],
  ['ANSI34', N_('Plastik, kauçuk (45° çift çizgi)'), 'ANSI', [L(45, 0, 0, 0, 9.5), L(45, ...perp45(1.6), 0, 9.5)]],
  ['ANSI35', N_('Ateş tuğlası, refrakter (45° düz + çizgi-nokta)'), 'ANSI', [L(45, 0, 0, 0, 6.35), L(45, ...perp45(3.175), 0, 6.35, 8, -1.5, 0, -1.5)]],
  ['ANSI36', N_('Mermer, cam (45° kaydırmalı çizgi-nokta)'), 'ANSI', [L(45, 0, 0, 5, 3.175, 8, -1.5, 0, -1.5)]],
  ['ANSI38', N_('Alüminyum (45° çizgi + 135° kısa çizgi)'), 'ANSI', [L(45, 0, 0, 0, 3.175), L(135, 0, 0, 6, 3.175, 8, -4.5)]],
  // ---- ISO 128 çizgi tipli taramalar (W100: 1 mm kalem)
  ['ISO02W100', N_('ISO kesikli çizgi'), 'ISO', isoLines(5, 12, -3)],
  ['ISO03W100', N_('ISO aralıklı kesikli çizgi'), 'ISO', isoLines(5, 12, -18)],
  ['ISO04W100', N_('ISO uzun çizgi-nokta'), 'ISO', isoLines(5, 24, -3, 0.5, -3)],
  ['ISO05W100', N_('ISO uzun çizgi-çift nokta'), 'ISO', isoLines(5, 24, -3, 0.5, -3, 0.5, -3)],
  ['ISO06W100', N_('ISO uzun çizgi-üç nokta'), 'ISO', isoLines(5, 24, -3, 0.5, -3, 0.5, -3, 0.5, -3)],
  ['ISO07W100', N_('ISO noktalı çizgi'), 'ISO', isoLines(5, 0.5, -3)],
  ['ISO08W100', N_('ISO uzun çizgi-kısa çizgi'), 'ISO', isoLines(5, 24, -3, 6, -3)],
  ['ISO09W100', N_('ISO uzun çizgi-çift kısa çizgi'), 'ISO', isoLines(5, 24, -3, 6, -3, 6, -3)],
  ['ISO10W100', N_('ISO çizgi-nokta'), 'ISO', isoLines(5, 12, -3, 0.5, -3)],
  ['ISO11W100', N_('ISO çift çizgi-nokta'), 'ISO', isoLines(5, 12, -3, 12, -3, 0.5, -3)],
  ['ISO12W100', N_('ISO çizgi-çift nokta'), 'ISO', isoLines(5, 12, -3, 0.5, -3, 0.5, -3)],
  ['ISO13W100', N_('ISO çift çizgi-çift nokta'), 'ISO', isoLines(5, 12, -3, 12, -3, 0.5, -3, 0.5, -3)],
  ['ISO14W100', N_('ISO çizgi-üç nokta'), 'ISO', isoLines(5, 12, -3, 0.5, -3, 0.5, -3, 0.5, -3)],
  ['ISO15W100', N_('ISO çift çizgi-üç nokta'), 'ISO', isoLines(5, 12, -3, 12, -3, 0.5, -3, 0.5, -3, 0.5, -3)],
  // ---- genel geometrik desenler
  ['BRICK', N_('Tuğla duvar (koşu bağı)'), 'GENEL', brickLines(12.7, 6.35)],
  ['CROSS', N_('Artı işaretleri'), 'GENEL', crossLines(3, 8)],
  ['DASH', N_('Kaydırmalı kısa çizgiler'), 'GENEL', [L(0, 0, 0, 3, 3, 3, -3)]],
  ['DOTS', N_('Nokta ızgarası'), 'GENEL', [L(0, 0, 0, 0, 2, 0, -2)]],
  ['EARTH', N_('Toprak (sepet örgüsü)'), 'GENEL', basketLines(6)],
  ['HEX', N_('Altıgen döşeme'), 'GENEL', hexLines(3)],
  ['INSUL', N_('Yalıtım (düz + kesikli şerit)'), 'GENEL', [L(0, 0, 0, 0, 9), L(0, 0, 3, 0, 9, 3, -3), L(0, 0, 6, 0, 9, 3, -3)]],
  ['NET3', N_('0°/60°/120° üçlü kafes'), 'GENEL', triangleLines(3.6)],
  ['SQUARE', N_('Kare kutucuklar'), 'GENEL', squareLines(3, 6)],
  ['TRIANG', N_('Eşkenar üçgen döşeme'), 'GENEL', triangleLines(6)],
  ['AR-SAND', N_('Kum (sözde rastgele nokta)'), 'GENEL', scatterLines(17, { n: 7, period: 4 })],
  ['AR-CONC', N_('Beton (nokta + çentik)'), 'GENEL', scatterLines(29, { n: 8, period: 7, dash: 1.4, angles: [0, 50, 110] })],
];

/**
 * 6'dan fazla kesik öğeli satırı, AutoCAD'in eski sürümlerinin de okuyabileceği biçimde aynı doğru üzerinde evre kaydırmalı
 * birden çok satıra böler (her biri en çok 6 öğe: 3 çizgi/nokta + boşluk; son boşluk döngünün kalanını tamamlar).
 * Öğeler (çizgi, boşluk) çiftleri hâlinde değilse satır olduğu gibi kalır. Görünüm değişmez.
 */
export function splitLongDashes(l, max = 6) {
  const d = l.dashes || [];
  if (d.length <= max) return [l];
  if (d.length % 2 || d.some((v, i) => (i % 2 ? v >= 0 : v < 0))) return [l];
  const period = d.reduce((a, v) => a + Math.abs(v), 0), per = Math.floor(max / 2), out = [];
  const ca = Math.cos(l.angle * Math.PI / 180), sa = Math.sin(l.angle * Math.PI / 180);
  let start = 0;
  for (let i = 0; i < d.length; i += 2 * per) {
    const items = d.slice(i, i + 2 * per), len = items.reduce((a, v) => a + Math.abs(v), 0);
    items[items.length - 1] -= period - len; // döngünün geri kalanı boşluk
    out.push(L(l.angle, l.x + start * ca, l.y + start * sa, l.dx, l.dy, ...items));
    start += len;
  }
  return out;
}

/** Kütüphane desenleri .PAT metni olarak (PATSAVE, dışa aktarım) */
export const LIBRARY_PAT = `;; VoltCAD tarama desen kütüphanesi (Ü4.7) — VoltCAD için özgün tasarım (GPL-3.0-or-later).\r\n;; acad.pat / acadiso.pat içeriği kullanılmamıştır. Birim: mm.\r\n`
  + formatPat(DEFS.map(([name, desc, , lines]) => ({ name, desc, lines: lines.flatMap((l) => splitLongDashes(l)) })));

/** Kütüphane desenleri (ad → desen); parsePat'ten geçirilir (biçim doğrulaması) */
export const LIBRARY_PATTERNS = new Map(parsePat(LIBRARY_PAT).patterns.map((p) => [p.name, p]));
const CAT = new Map(DEFS.map(([n, , c]) => [n, c]));

/** Yerleşik (src/hatchpat.js VOLTCAD_PAT) desen açıklamaları: .PAT metninin içinde oldukları için çeviri anahtarları burada işaretlenir */
export const BUILTIN_DESCS = [
  N_('Dolu'),
  N_('45° çizgi (3,175 aralık)'),
  N_('Çift 45° çizgi (6,35 aralıklı çiftler)'),
  N_('45°/135° çapraz kafes'),
  N_('Kare kafes (3,175)'),
  N_('Yatay çizgi (3,175)'),
  N_('Yatay çizgi (2,5)'),
  N_('Düşey çizgi (2,5)'),
  N_('ISO 128 tarzı 45° ince çizgi (2,5)'),
  N_('ISO 128 tarzı 45°/135° çapraz (2,5)'),
  N_('Kesikli 45° (5 çizgi, 2 boşluk)'),
  N_('Çizgi-nokta 45° (eksen benzeri)'),
  N_('Kare karo 10 × 10'),
  N_('45° döşeme karosu 10 × 10'),
  N_('Seyrek nokta ızgarası (kaydırmalı)'),
  N_('Kum / sıva (düzensiz nokta)'),
  N_('Beton (kırma taş + nokta)'),
  N_('Tuğla duvar (25,4 × 6,35, yarım şaşırtmalı)'),
  N_('Zikzak (ısı/ses yalıtımı)'),
  N_('Toprak / dolgu (kesik yatay + çentik)'),
  N_('Kablo kanalı / tava (çift çizgi + kesik)'),
  N_('Topraklama alanı (çapraz kesik)'),
  N_('Pano / dolap kesiti (sık çapraz)'),
];

/** Desen açıklamasının arayüz dilindeki karşılığı. .PAT verisi Türkçe kalır; kullanıcının yüklediği desenler çevrilmez. */
export function patternDesc(p) {
  if (!p?.desc) return '';
  return LIBRARY_PATTERNS.get(p.name) === p || BUILTIN_PATTERNS.get(p.name) === p ? t(p.desc) : p.desc;
}

/** Kategori anahtarları ve görünen adları (palet sekmeleri) */
export const CATEGORY_LABELS = { ALL: t('Tümü'), ANSI: 'ANSI', ISO: 'ISO', GENEL: t('Genel'), VOLTCAD: 'VoltCAD', USER: t('Yüklenen'), SOLID: t('Dolu') };

/** Desenin kategorisi: SOLID / ANSI / ISO / GENEL / VOLTCAD / USER */
export function patternCategory(name, { user = null } = {}) {
  const k = String(name || '').toUpperCase();
  if (k === 'SOLID') return 'SOLID';
  if (user?.has?.(k)) return 'USER';
  if (CAT.has(k)) return CAT.get(k);
  if (BUILTIN_PATTERNS.has(k)) return /^ANSI/.test(k) ? 'ANSI' : /^VC_/.test(k) ? 'VOLTCAD' : 'GENEL';
  return /^ANSI/.test(k) ? 'ANSI' : /^ISO/.test(k) ? 'ISO' : 'USER';
}

/**
 * Palet listesi: yerleşik + kütüphane + kullanıcı desenleri (kullanıcı aynı adı ezer), süzgeç ve kategoriyle.
 * @returns {{name:string, desc:string, cat:string, pattern:object}[]}
 */
export function paletteEntries({ user = null, category = 'ALL', query = '' } = {}) {
  const m = new Map();
  for (const p of BUILTIN_PATTERNS.values()) m.set(p.name, p);
  for (const p of LIBRARY_PATTERNS.values()) if (!m.has(p.name)) m.set(p.name, p);
  for (const p of user?.values?.() || []) m.set(p.name, p);
  const q0 = String(query || '').trim(), qs = [...new Set([q0.toUpperCase(), q0.toLocaleUpperCase('tr-TR')])];
  const out = [];
  for (const p of m.values()) {
    const cat = patternCategory(p.name, { user });
    if (category && category !== 'ALL' && cat !== category) continue;
    const desc = patternDesc(p);
    if (q0) { // özgün ve çevrilmiş açıklamada, hem Türkçe hem genel büyük harf kuralıyla aranır
      const text = `${p.desc || ''}\n${desc}`, hay = `${text.toLocaleUpperCase('tr-TR')}\n${text.toUpperCase()}`;
      if (!qs.some((q) => p.name.includes(q) || hay.includes(q))) continue;
    }
    out.push({ name: p.name, desc, cat, pattern: p });
  }
  const order = { SOLID: 0, ANSI: 1, ISO: 2, GENEL: 3, VOLTCAD: 4, USER: 5 };
  return out.sort((a, b) => (order[a.cat] - order[b.cat]) || a.name.localeCompare(b.name, 'en', { numeric: true }));
}

/**
 * Desenin karakteristik tekrar boyu (palet ölçeği için): en büyük satır aralığı ile en uzun kesik döngüsünün yarısının büyüğü.
 * @returns {{period:number, minStep:number}}
 */
export function patternMetrics(pat) {
  let period = 0, minStep = Infinity;
  for (const l of pat?.lines || []) {
    const dy = Math.abs(+l.dy || 0), cyc = (l.dashes || []).reduce((s, v) => s + Math.abs(v), 0);
    if (dy > 0) minStep = Math.min(minStep, dy);
    period = Math.max(period, dy, cyc / 2);
  }
  return { period: period || 1, minStep: Number.isFinite(minStep) ? minStep : 1 };
}

/**
 * Palet küçük resmi: w × h piksellik alanda desen parçaları (ekran koordinatı, y aşağı). SOLID için {solid:true}.
 * Ölçek, karakteristik boy yaklaşık "repeats" kez sığacak biçimde seçilir; en sık aile en az minPx piksel aralıklı olur.
 * @returns {{segs:number[][], scale:number, solid?:boolean}}
 */
export function thumbSegments(pat, w = 64, h = 48, { repeats = 5, minPx = 2.5, maxSegs = 4000 } = {}) {
  if (!pat || pat.name === 'SOLID' || !pat.lines?.length) return { segs: [], scale: 1, solid: !!pat && pat.name === 'SOLID' };
  const { period, minStep } = patternMetrics(pat);
  let scale = Math.min(w, h) / (repeats * period);
  if (minStep * scale < minPx) scale = minPx / minStep;
  // dünya karesinde üretilir, y ekrana çevrilir (desen çizimdekiyle aynı yönde görünür)
  const lines = patternToDefLines(pat, { scale, angle: 0 });
  const ring = [[0, 0, w, 0, w, h, 0, h]];
  const segs = patternSegments(ring, lines.map((l) => ({ ...l, dashes: l.dashLengths })), { maxLines: 2000, maxSegs })
    .map(([x0, y0, x1, y1]) => [x0, h - y0, x1, h - y1]);
  return { segs, scale };
}

/**
 * Canlı önizleme: tarama alanlarından (hatchFields/fieldsFor çıktısı) ve halkalardan ekranda çizilecek parçalar.
 * Sık aileler (adım × pxPerUnit < minPx) atlanır; parça bütçesi aşılırsa {dense:true}.
 * @param {number[][]} rings dünya halkaları
 * @param {object} f tarama alanları (definitionLines, solidFill, hatchStyle, gradientFlag)
 * @returns {{segs:number[][], fill?:'solid'|'gradient', dense?:boolean}}
 */
export function previewSegments(rings, f, { pxPerUnit = 1, minPx = 3, maxSegs = 30000 } = {}) {
  if (!rings?.length || !f) return { segs: [] };
  if (f.gradientFlag) return { segs: [], fill: 'gradient' };
  if (f.solidFill === 1 || /^SOLID$/i.test(f.patternName || '')) return { segs: [], fill: 'solid' };
  const rr = selectRingsByStyle(rings, +f.hatchStyle || 0);
  const lines = (f.definitionLines || []).map((l) => ({ ...l, dashes: l.dashLengths || l.dashes || [] }));
  const minStep = minPx / (pxPerUnit > 0 ? pxPerUnit : 1);
  const usable = lines.filter((l) => {
    const a = l.angle || 0, ox = l.offset?.x || 0, oy = l.offset?.y || 0;
    return Math.abs(-Math.sin(a) * ox + Math.cos(a) * oy) >= minStep;
  });
  if (!usable.length) return { segs: [], dense: lines.length > 0 };
  const segs = patternSegments(rr, usable, { maxLines: 4000, maxSegs: maxSegs + 1 });
  if (segs.length > maxSegs) return { segs: segs.slice(0, maxSegs), dense: true };
  if (!segs.length) { // aile çizgi sınırını (4000) aştıysa çok sık: önizleme dolgu tonuyla; alan desenden küçükse boş
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const r of rr) for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
    const step = Math.min(...usable.map((l) => { const a = l.angle || 0; return Math.abs(-Math.sin(a) * (l.offset?.x || 0) + Math.cos(a) * (l.offset?.y || 0)); }));
    return { segs, dense: Math.hypot(x1 - x0, y1 - y0) / step > 4000 };
  }
  return { segs, dense: usable.length < lines.length };
}

/** Kullanıcı tanımlı (_USER) desen için tanım çizgileri — önizleme yardımcı */
export const userLines = (spacing, angleDeg = 0, double = false) => userDefLines({ spacing, angle: (+angleDeg || 0) * Math.PI / 180, double });

/**
 * AutoCAD .PAT uyumluluk denetimi (PATLOAD öncesi uyarılar; ayrıştırma hataları parsePat'te).
 *  - desen adı 31 karakteri aşıyor (AutoCAD sınırı) · başlık satırı 80 karakteri aşıyor
 *  - bir satırda 6'dan fazla kesik öğesi (eski AutoCAD sürümleri okumaz)
 *  - aynı ad birden çok kez (son tanım geçerli olur)
 *  - kesik döngüsü 0 uzunlukta (yalnız 0 öğeleri: sonsuz nokta)
 * @returns {{line:number, name:string, msg:string, level:'warn'}[]}
 */
export function lintPat(text) {
  const out = [], seen = new Map();
  let cur = null;
  String(text ?? '').replace(/^\uFEFF/, '').split(/\r\n|\r|\n/).forEach((raw, i) => {
    const ln = i + 1, s0 = raw.trim();
    if (!s0 || s0.startsWith(';')) return;
    const s = s0.split(';')[0].trim();
    if (s.startsWith('*')) {
      const name = s.slice(1).split(',')[0].trim().toUpperCase();
      cur = name;
      if (name.length > 31) out.push({ line: ln, name, level: 'warn', msg: t('Desen adı 31 karakterden uzun: {name}', { name }) });
      if (raw.length > 80) out.push({ line: ln, name, level: 'warn', msg: t('Başlık satırı 80 karakterden uzun: {name}', { name }) });
      if (seen.has(name)) out.push({ line: ln, name, level: 'warn', msg: t('{name} deseni birden çok kez tanımlı (satır {first}); son tanım geçerli', { name, first: seen.get(name) }) });
      else seen.set(name, ln);
      return;
    }
    if (!cur) return;
    const nums = s.split(/[,\s]+/).filter(Boolean).map(Number);
    if (nums.length < 5 || nums.some((v) => !Number.isFinite(v))) return;
    const d = nums.slice(5);
    if (d.length > 6) out.push({ line: ln, name: cur, level: 'warn', msg: t('{name}: satırda {n} kesik öğesi var (eski AutoCAD sürümleri en çok 6 okur)', { name: cur, n: d.length }) });
    if (d.length && d.every((v) => v === 0)) out.push({ line: ln, name: cur, level: 'warn', msg: t('{name}: kesik döngüsü sıfır uzunlukta', { name: cur }) });
  });
  return out;
}
