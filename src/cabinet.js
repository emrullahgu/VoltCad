// Pano yerleşimi v1 (Dalga 2c-13): muhafaza, montaj plakası, TH35 DIN rayları, kablo kanalları, cihaz dizme (packRail),
// en küçük uygun muhafaza seçimi, kanal doluluğu, çakışma denetimi, 2B ön görünüş (blok + lejant + ölçüler) ve
// IEC 61439-1/-2 anma kontrolleri. Saf mantık — DOM yok. Arayüz: src/ext/cabinet.js (PANOYERLESIM),
// testler: tests/cabinet.test.js, belge: docs/features/cabinet.md.
// Kaynak plan: docs/arastirma/2026-11-30-simaris-eplan-entegrasyonu.md §3.2 (P1, P2, P3, P5, P9) ve §2 S24 / S28.
//
// Koordinatlar: milimetre. Ön görünüşte muhafaza sol alt köşesi (0, 0); plaka koordinatlarında plaka sol alt köşesi (0, 0),
// y yukarı. Standart metni gömülmez; yalnız bağıntılar, madde/tablo numaraları ve kendi sözlerimizle açıklamalar verilir.
// Dağıtılan jenerik ölçüler "tipik" diye işaretlidir ve hiçbir üreticinin verisi değildir — gerçek ölçüler kullanıcı
// tarafından katalog içe aktarmayla (src/catalog-import.js) girilir.
import { advice, airOnlyText, busFinding, thermalAnalysis, fillDefaults as thermalDefaults } from './thermal.js';
// d3c/cabcheck: 2,5B çakışma, ısıl entegrasyon girdileri ve bulgu kodları (bu iki modül cabinet.js'i içe aktarmaz)
import { modelFromAnalysis, collisions25d, deviceHeights, lossExtras, heatDensity, extraQty, EXTRA_MAX } from './cabinet/checks.js';
import { CABCHECK_CODES } from './rules/cabinet.js';
import { t, tOut, tcOut, numLocale, getOutLang, decimalSep, tn } from './i18n.js';
import { alanDenetimi } from './karar.js';
import { ikMinText, ik3UpperText } from './rules/panel-level.js';
import { csvRow, csvCell, csvCellQ } from './csvout.js';
import { isMccbRow } from './selectivity.js';
import { coreCount } from './cabletext.js';

// ---------------------------------------------------------------- sabitler ve başvurular

export const CABINET_SCHEMA = 'voltcad.cabinet/1';
export const XKEY = 'cabpano'; // DXF XDATA alanı: ön görünüş INSERT'inin ait olduğu pano
export const BLOCK_PREFIX = 'VC_PANO_';
export const LAYERS = {
  frame: 'E-PANO', rail: 'E-PANO-RAY', duct: 'E-PANO-KANAL', device: 'E-PANO-CIHAZ', dim: 'E-PANO-OLCU', legend: 'E-PANO-LEJANT',
};
export const LAYER_COLORS = { frame: '#ffffff', rail: '#808080', duct: '#7f7fff', device: '#ffff00', dim: '#00ff00', legend: '#00ffff' };

/** Standart ve madde başvuruları (metin değil, yalnız numara + kısa Türkçe açıklama) */
export const REFS = {
  module: t('DIN 43880 (modüler cihaz ölçüleri; modül genişliği 17,5 mm, yaygın 18 mm adım)'),
  rail: t('IEC 60715 (EN 60715) TH35 montaj rayı: 35 × 7,5 mm ve 35 × 15 mm'),
  rdf2: t('IEC 61439-2:2011 Tablo 101 (varsayılan yüklenme / anma eşzamanlılık katsayısı)'),
  rdf3: t('IEC 61439-3:2012 Tablo 101 (dağıtım panosu, DBO)'),
  rdfDef: t('IEC 61439-1:2011 md. 5.4 (anma eşzamanlılık katsayısı RDF)'),
  InA: t('IEC 61439-1:2011 md. 5.3.1 (montaj anma akımı InA) ve md. 5.3.2 (devre anma akımı Inc)'),
  Icw: t('IEC 61439-1:2011 md. 5.3.4 (anma kısa süreli dayanım akımı Icw)'),
  Ipk: t('IEC 61439-1:2011 md. 5.3.3 ve Tablo 7 (tepe değer katsayısı n)'),
  Icc: t('IEC 61439-1:2011 md. 5.3.5 (anma şartlı kısa devre akımı Icc)'),
  form: t('IEC 61439-2:2011 md. 8.101 ve Tablo 104 (iç ayırma biçimleri)'),
  ip: 'IEC 60529 (IP kodu); IEC 61439-1:2011 md. 8.2.2 (muhafaza koruma derecesi)',
  ipMin: t('IEC 61439-1:2011 md. 8.2.2 / 8.4.2.3 (kapalı montajda en az IP2X / IPXXB)'),
  ik: 'IEC 62262 (IK kodu); IEC 61439-1:2011 md. 10.2.6 (mekanik darbe)',
  temp: t('IEC 61439-1:2011 md. 10.10 (sıcaklık artışı doğrulaması); hesap: IEC TR 60890'),
  clash: t('Montaj açıklığı ve çakışma: üretici montaj talimatı (cihazın montaj açıklığı)'),
  fill: t('Kanal doluluğu = Σ π·d²/4 ÷ A_net (program kabulü; standart sınırı değildir)'),
};

/** İç ayırma biçimleri (IEC 61439-2 md. 8.101 / Tablo 104) — kendi sözlerimizle kısa açıklama */
export const FORMS = {
  '1': t('Biçim 1 — iç ayırma yok'),
  '2a': t('Biçim 2a — baralar fonksiyonel birimlerden ayrılmış; dış iletken uçları baralardan ayrılmamış'),
  '2b': t('Biçim 2b — baralar fonksiyonel birimlerden, dış iletken uçları da baralardan ayrılmış'),
  '3a': t('Biçim 3a — baralar ve fonksiyonel birimler birbirinden ayrılmış; dış iletken uçları baralardan ayrılmamış'),
  '3b': t('Biçim 3b — 3a + dış iletken uçları baralardan ayrılmış'),
  '4a': t('Biçim 4a — baralar ve birimler ayrılmış; uçlar ilgili birimle aynı bölmede'),
  '4b': t('Biçim 4b — baralar ve birimler ayrılmış; uçlar ilgili birimden de ayrı bölmede'),
};
export const FORM_KEYS = Object.keys(FORMS);

/**
 * Anma eşzamanlılık katsayısı (RDF) — dağıtım devresi sayısına göre varsayılan yüklenme.
 * [en az devre sayısı, RDF]; ilk eşleşen alt sınırdan büyük/eşit olan son satır alınır.
 * IEC 61439-2 Tablo 101: 2–3 → 0,9; 4–5 → 0,8; 6–9 → 0,7; ≥ 10 → 0,6 (tek devre: 1,0)
 * IEC 61439-3 Tablo 101 (DBO): 2–3 → 0,8; 4–5 → 0,7; 6–9 → 0,6; ≥ 10 → 0,5 (tek devre: 1,0)
 * Motor devreleri (IEC 61439-2 Tablo 101): ≤ 100 kW → 0,8; > 100 kW → 1,0. Değerleri standardın güncel baskısıyla doğrulayın.
 */
export const RDF_TABLES = {
  '61439-2': { label: t('IEC 61439-2 Tablo 101 (güç anahtarlama ve kumanda panosu, PSC)'), rows: [[1, 1], [2, 0.9], [4, 0.8], [6, 0.7], [10, 0.6]], ref: REFS.rdf2 },
  '61439-3': { label: t('IEC 61439-3 Tablo 101 (dağıtım panosu, DBO)'), rows: [[1, 1], [2, 0.8], [4, 0.7], [6, 0.6], [10, 0.5]], ref: REFS.rdf3 },
};
export const RDF_MOTOR = { small: 0.8, large: 1.0, limitKW: 100 };

/** IEC 61439-1 Tablo 7: kısa devre akımı efektif değerine (kA) göre güç katsayısı ve tepe katsayısı n */
export const IPK_TABLE = [[5, 0.7, 1.5], [10, 0.5, 1.7], [20, 0.3, 2.0], [50, 0.25, 2.1], [Infinity, 0.2, 2.2]];

/** Tek damar (H07V-K benzeri) iletken dış çapları [mm²] → [mm] — TİPİK değerler (kabul); üretici verisiyle değiştirin */
export const WIRE_OD = { 0.5: 2.2, 0.75: 2.4, 1: 2.6, 1.5: 3.0, 2.5: 3.6, 4: 4.4, 6: 5.0, 10: 6.4, 16: 7.6, 25: 9.6, 35: 10.9, 50: 12.8, 70: 14.8, 95: 17.2, 120: 18.8, 150: 21.0, 185: 23.4, 240: 26.6 };
/** Klemens genişliği [mm²] → [mm] — TİPİK (vidalı/yaylı sıra klemensi); üretici verisiyle değiştirin */
export const TERMINAL_W = [[2.5, 5.2], [4, 6.2], [6, 8.2], [10, 10.2], [16, 12.2], [35, 16.2], [70, 22], [150, 27]];
/** Pano içi kompakt şalter gövdesi (3 kutup) — çerçeve akımı → [G, Y, D] mm. TİPİK yaklaşık ölçüler (kabul) */
export const MCCB_TYPICAL = [[160, [90, 130, 70]], [250, [105, 165, 90]], [630, [140, 255, 110]], [1600, [210, 280, 140]]];
export const DIN_H = 90, DIN_D = 70; // modüler cihaz gövde yüksekliği / derinliği (tipik)

export const DEFAULTS = {
  moduleW: 17.5, gap: 0, groupGap: 0, reserve: 0.2,
  margin: 10, sideClear: 10, ductClear: 20, rows: 0,
  ductH: 'gen-kanal-40x60', ductV: 'gen-kanal-60x80', rail: 'gen-ray-th35-7.5',
  terminals: true, schem: true, plateOffset: 20, doorGap: 25,
  fillWarn: 0.4, fillMax: 0.5, mount: 'any', rdfTable: '61439-2', thermal: true,
};

const EPS = 1e-6;
const num = (v, d = NaN) => (v === '' || v == null || isNaN(+v) ? d : +v);
const pos = (v) => { const x = num(v); return isFinite(x) && x > 0 ? x : null; };
export const fmtN = (v, d = 1) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(), { maximumFractionDigits: d }));
/** Çizime / ürün listesine / lejanta yazılan sayı (belgenin çıktı dili) */
export const fmtNOut = (v, d = 1) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d }));
const r2 = (v) => Math.round(v * 100) / 100;

// ---------------------------------------------------------------- jenerik katalog paketi (data/catalog/generic/pano.json)

const GEN_DATE = '2026-11-30';
const GEN_LIC = 'GPL-3.0-or-later (VoltCAD jenerik veri)';
const gsrc = (ref) => ({ type: 'generic', ref, date: GEN_DATE, version: '1', license: GEN_LIC, typical: true });
const mechOf = (W, H, D, cabinet, extra = {}) => ({ W, H, D, weight_kg: null, module: null, mountOn: [], clearance: {}, drillPatterns: [], terminals: [], model3d: null, ...extra, cabinet });
const baseRec = (o) => ({
  manufacturer: null, partNo: null, classification: { etim: null, etimVersion: null, eclass: null, irdi: [] }, electrical: {}, trip: null, losses: null,
  functionTemplates: [], accessories: [], commercial: null, ...o,
});
const WALL = [[300, 300, 150], [300, 400, 200], [400, 500, 200], [400, 600, 200], [500, 500, 200], [500, 700, 250], [600, 600, 250], [600, 800, 250], [600, 1000, 300], [800, 1000, 300], [800, 1200, 300], [1000, 1200, 300]];
const FLOOR = [[600, 1800, 400], [600, 2000, 400], [800, 1800, 400], [800, 2000, 500], [1000, 2000, 500], [1200, 2000, 500]];
const DUCTS = [[25, 40], [25, 60], [40, 40], [40, 60], [40, 80], [60, 60], [60, 80], [80, 80], [100, 80]];
const PLATE_MARGIN = 35; // muhafaza iç kenarından montaj plakası kenarına (her yan) — tipik kabul

/** Jenerik pano/ray/kanal/klemens kayıtları (tipik ölçü ızgarası; üretici verisi değildir) */
export function genericCabinetPackage() {
  const items = [];
  for (const [mount, list] of [['wall', WALL], ['floor', FLOOR]]) for (const [W, H, D] of list) {
    const tr = mount === 'wall' ? 'duvar' : 'dikili';
    items.push(baseRec({
      id: `gen-pano-${tr}-${W}x${H}x${D}`, kind: 'ENCLOSURE', series: 'Pano',
      description: `Jenerik ${mount === 'wall' ? 'duvar tipi' : 'dikili tip'} pano ${W}×${H}×${D} mm (tipik ölçü ızgarası)`,
      tags: ['jenerik', 'pano', tr],
      mech: mechOf(W, H, D, { mount, plate: { W: W - 2 * PLATE_MARGIN, H: H - 2 * PLATE_MARGIN }, IP: null, IK: null }),
      source: gsrc('Tipik muhafaza ölçü ızgarası (G × Y × D); montaj plakası her yandan 35 mm içeride (kabul). IP/IK değeri üretici verisidir — kullanıcı girer'),
    }));
  }
  for (const [w, h] of DUCTS) items.push(baseRec({
    id: `gen-kanal-${w}x${h}`, kind: 'DUCT', series: 'Kablo kanalı',
    description: `Jenerik delikli kablo kanalı ${w}×${h} mm (genişlik × yükseklik, tipik)`, tags: ['jenerik', 'kanal'],
    mech: mechOf(w, h, null, { wall: 2 }),
    source: gsrc('Tipik delikli pano kablo kanalı kesiti; et kalınlığı 2 mm kabul (net kesit = (G − 4)·(Y − 4))'),
  }));
  for (const h of [7.5, 15]) items.push(baseRec({
    id: `gen-ray-th35-${h}`, kind: 'RAIL', series: 'TH35',
    description: `Jenerik TH35 montaj rayı 35 × ${String(h).replace('.', ',')} mm`, tags: ['jenerik', 'ray', 'TH35'],
    mech: mechOf(35, h, h, { profile: `TH35-${h}` }),
    source: gsrc(REFS.rail),
  }));
  for (const [S, w] of TERMINAL_W) items.push(baseRec({
    id: `gen-klemens-${S}`, kind: 'TERMINAL', series: 'Sıra klemensi',
    description: `Jenerik sıra klemensi ${String(S).replace('.', ',')} mm² (genişlik ${String(w).replace('.', ',')} mm, tipik)`, tags: ['jenerik', 'klemens'],
    electrical: { S_mm2: S },
    mech: mechOf(w, 50, 45, { section: S }, { mountOn: ['TH35'] }),
    source: gsrc('Tipik TH35 sıra klemensi genişlikleri; ' + REFS.rail),
  }));
  return {
    schema: 'voltcad.catalog/1', name: 'Jenerik pano, ray, kanal ve klemens ölçüleri',
    notice: 'Jenerik kayıtlar: tipik ölçü ızgarası. Gerçek muhafaza, kanal ve klemens verisi üreticiden alınıp kullanıcı kütüphanesine aktarılmalıdır.',
    license: GEN_LIC, items,
  };
}
let GENERIC_CACHE = null;
/** Bellekte jenerik kayıtlar (katalog deposu boşsa yedek) */
export function genericRecords() { return (GENERIC_CACHE ||= genericCabinetPackage().items); }
const genericById = (id) => genericRecords().find((r) => r.id === id) || null;

// ---------------------------------------------------------------- kayıt → ölçü

/** ENCLOSURE kaydı → {id, W, H, D, mount, plate:{W,H}, IP, IK, desc} (mm) ya da null */
export function enclosureOf(rec) {
  const m = rec?.mech;
  if (!m || !(m.W > 0 && m.H > 0 && m.D > 0)) return null;
  const c = m.cabinet || {};
  const pW = pos(c.plate?.W) ?? Math.max(10, m.W - 2 * PLATE_MARGIN), pH = pos(c.plate?.H) ?? Math.max(10, m.H - 2 * PLATE_MARGIN);
  const mount = c.mount === 'floor' || c.mount === 'wall' ? c.mount : (m.H >= 1600 ? 'floor' : 'wall');
  return { id: rec.id || null, W: m.W, H: m.H, D: m.D, mount, plate: { W: Math.min(pW, m.W), H: Math.min(pH, m.H) }, IP: c.IP || null, IK: c.IK || null, desc: rec.description || '' };
}
/** DUCT kaydı → {id, w, h, area} (w: plakadaki görünür genişlik, h: yükseklik; area: net iç kesit mm²) */
export function ductOf(rec) {
  const m = rec?.mech;
  if (!m || !(m.W > 0 && m.H > 0)) return null;
  const t = num(m.cabinet?.wall, 2);
  const area = pos(m.cabinet?.netArea) ?? Math.max(1, (m.W - 2 * t) * (m.H - 2 * t));
  return { id: rec.id || null, w: m.W, h: m.H, area, desc: rec.description || '' };
}
/** Manuel/kayıt muhafazası: {W,H,D,mount?,plate?} → enclosureOf biçimi */
export function manualEnclosure(o = {}) {
  const W = pos(o.W) ?? 600, H = pos(o.H) ?? 800, D = pos(o.D) ?? 250;
  return enclosureOf({ id: null, description: `Elle ${W}×${H}×${D} mm`, mech: { W, H, D, cabinet: { mount: o.mount, plate: o.plate, IP: o.IP, IK: o.IK } } });
}

// ---------------------------------------------------------------- yardımcılar

/** Kablo adından damar sayısı: "NYY 4x4" → 4, "NYM 3x2,5" → 3; bulunamazsa null */
export const coresOf = coreCount;
/** İletken dış çapı (mm) — tablo dışı kesitte ≈ 1,6·√S + 1,0 (kabul) */
export function wireOd(S, table = WIRE_OD) {
  const s = pos(S) ?? 1.5;
  const keys = Object.keys(table).map(Number).sort((a, b) => a - b);
  const k = keys.find((x) => x >= s - 1e-9);
  if (k != null && Math.abs(k - s) < 1e-9) return table[k];
  return k != null ? table[k] : 1.6 * Math.sqrt(s) + 1.0;
}
/** Klemens genişliği (mm) kesite göre */
export function terminalWidth(S) {
  const s = pos(S) ?? 2.5;
  for (const [lim, w] of TERMINAL_W) if (s <= lim + 1e-9) return w;
  return TERMINAL_W[TERMINAL_W.length - 1][1];
}
/** Kompakt şalter tipik gövdesi (G, Y, D) */
export function mccbTypical(In) {
  const i = pos(In) ?? 160;
  for (const [lim, d] of MCCB_TYPICAL) if (i <= lim + 1e-9) return d;
  return MCCB_TYPICAL[MCCB_TYPICAL.length - 1][1];
}

/** IP kodu ayrıştırma (IEC 60529): "IP54", "IP2X", "IPXXB", "IP65W" → {ok, solid, water, add, sup} (X → null) */
export function parseIP(code) {
  const s = String(code ?? '').trim().toUpperCase().replace(/\s+/g, '');
  const m = /^IP([0-6X])([0-9X])([ABCD])?([HMSW]*)$/.exec(s);
  if (!m) return { ok: false, code: s };
  const d = (c) => (c === 'X' ? null : +c);
  const water = d(m[2]);
  if (water != null && water > 9) return { ok: false, code: s };
  return { ok: true, code: s, solid: d(m[1]), water, add: m[3] || null, sup: m[4] || '' };
}
/** IK kodu ayrıştırma (IEC 62262): IK00…IK10 → {ok, level} */
export function parseIK(code) {
  const s = String(code ?? '').trim().toUpperCase().replace(/\s+/g, '');
  const m = /^IK(\d\d)$/.exec(s);
  if (!m || +m[1] > 10) return { ok: false, code: s };
  return { ok: true, code: s, level: +m[1] };
}
/** Temel koruma: IP2X ya da IPXXB/C/D sağlanıyor mu (IEC 61439-1 md. 8.2.2 / 8.4.2.3) */
export function ipBasicOk(ip) {
  if (!ip?.ok) return null;
  if (ip.solid != null) return ip.solid >= 2 || (ip.add != null && ip.add >= 'B');
  return ip.add != null && ip.add >= 'B';
}

/** RDF tablosundan dağıtım devresi sayısına göre değer */
export function rdfFor(n, table = '61439-2') {
  const T = RDF_TABLES[table] || RDF_TABLES['61439-2'];
  const k = Math.max(1, Math.round(num(n, 1)));
  let v = T.rows[0][1];
  for (const [min, f] of T.rows) if (k >= min) v = f;
  return v;
}
/** IEC 61439-1 Tablo 7 tepe katsayısı n (I efektif kA) */
export function ipkFactor(IkA) {
  const I = num(IkA, 0);
  for (const [lim, cos, n] of IPK_TABLE) if (I <= lim + 1e-9) return { n, cos };
  return { n: 2.2, cos: 0.2 };
}

// ---------------------------------------------------------------- durum (proje eklenti verisi) ve anma alanları

/** Pano başına yerleşim durumu (eksik alanlar varsayılanla tamamlanır; nesne yerinde güncellenir) */
export function normalizeCabinet(cab = {}) {
  const c = cab && typeof cab === 'object' ? cab : {};
  c.v = 1;
  if (!('enclosureId' in c)) c.enclosureId = null; // null: en küçük uygun muhafaza otomatik seçilir
  if (!c.enclosure || typeof c.enclosure !== 'object') c.enclosure = { W: 600, H: 800, D: 250, mount: 'wall' };
  if (!c.mode || !['auto', 'catalog', 'manual'].includes(c.mode)) c.mode = c.enclosureId ? 'catalog' : 'auto';
  if (!c.settings || typeof c.settings !== 'object') c.settings = {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in c.settings)) c.settings[k] = v;
  if (!c.pins || typeof c.pins !== 'object') c.pins = {};
  if (!Array.isArray(c.extra)) c.extra = [];
  if (!('report' in c)) c.report = false;
  if (!Array.isArray(c.door)) c.door = []; // d3c/cabcheck: kapı cihazları [{tag, name, x, y, W, H, D, catalogId?}] (ön görünüş koordinatı)
  return c;
}
/** Panonun IEC 61439 anma alanları (pn.iec61439 — tembel eklenir; eski projeler etkilenmez) */
export const RATING_DEFAULTS = { InA: '', Icw: '', tcw: 1, Ipk: '', Icc: '', form: '', IP: '', IK: '', location: 'ic', rdf: '', rdfTable: '61439-2', rdfSel: false, busIn: '' }; // rdfSel: tabloyu kullanıcı seçti (eski projelerde '61439-2' yalnız varsayılandı)
export function panelRating(pn) {
  if (!pn || typeof pn !== 'object') return { ...RATING_DEFAULTS };
  const r = pn.iec61439 && typeof pn.iec61439 === 'object' ? pn.iec61439 : (pn.iec61439 = {});
  for (const [k, v] of Object.entries(RATING_DEFAULTS)) if (!(k in r)) r[k] = v;
  return r;
}

// ---------------------------------------------------------------- cihaz listesi (panel.js projesi + katalog)

const modW = (count, mw) => r2(count * mw);
/** Katalog kaydının mekanik ölçüsü (yoksa null) */
function recMech(rec, mw) {
  const m = rec?.mech;
  if (!m) return null;
  const count = pos(m.module?.count);
  const W = count ? modW(count, mw) : pos(m.W); // modül adımı proje ayarından (17,5 / 18 mm)
  if (!W) return null;
  const rail = (m.mountOn || []).some((x) => /TH35|ray|din/i.test(x)) || !!count;
  return { W, H: pos(m.H) ?? DIN_H, D: pos(m.D) ?? DIN_D, modules: count || null, mount: rail ? 'rail' : 'plate', clearance: m.clearance || {} };
}

/**
 * Panodan yerleştirilecek cihazlar. res: computeProject/computePanel sonucu (satırlarda InUsed, virtual satırlar tali besleme).
 * lookup: kimlik → katalog kaydı | null. Dönen öğe:
 *   {key, tag, label, group, kind, mount:'rail'|'plate', role:''|'X', modules, w, h, d, In, poles, clearance, wires:[{S, n}], catalogId, src}
 */
export function devicesFromPanel(pn, res, { lookup = () => null, settings = {}, extra = [], schem = null } = {}) {
  const mw = num(settings.moduleW, 17.5) === 18 ? 18 : 17.5;
  const out = [];
  const add = (o) => { out.push({ role: '', clearance: {}, wires: [], catalogId: null, ...o, w: r2(o.w), h: o.h ?? DIN_H, d: o.d ?? DIN_D }); };
  const dinDev = (count) => ({ w: modW(count, mw), h: DIN_H, d: DIN_D, modules: count, mount: 'rail', src: t('jenerik (DIN 43880 modül)') });
  const fromRec = (id) => { const r = id ? lookup(id) : null; const m = r ? recMech(r, mw) : null; return m ? { ...m, w: m.W, h: m.H, d: m.D, src: `katalog ${r.id}`, rec: r } : null; };
  // şemadaki DT'ler (src/cabinet/schemdev.js): devre cihazları şemadaki etiketi alır; cetvelden türetilen etiket başka bir şema
  // cihazınınkiyle çakışırsa harf eki alır (ana şalter: şemada -Q1 kontaktörse -Q0)
  const usedTags = new Set([...(schem?.tags || []), ...extra.map((x) => x.tag).filter(Boolean)]);
  const freeTag = (tag, alt = null) => { if (!schem || !usedTags.has(tag)) return tag; if (alt && !usedTags.has(alt)) return alt; for (const c of 'ABCDEFGHJKLMNPRSTUVWXYZ') if (!usedTags.has(tag + c)) return tag + c; return tag; };
  // ana şalter (+ ana KAK)
  const main = +res?.main || 0;
  if (main > 0) {
    const rec = fromRec(pn.mainCatalogId);
    const mccb = pn.mainKind === 'MCCB' || main > 125;
    let g;
    if (rec) g = rec;
    else if (mccb) { const [W, H, D] = mccbTypical(main); g = { w: W, h: H, d: D, modules: null, mount: 'plate', src: t('tipik MCCB gövdesi (kabul)') }; }
    else g = dinDev(3);
    const lb = tOut('Ana şalter {type}{In} A 3K', { type: mccb ? 'MCCB' : (pn.mainCurve || 'C'), In: main });
    add({ key: 'main', tag: freeTag('-Q1', '-Q0'), label: lb, bom: g.src?.startsWith('katalog') ? `${lb} — ${g.src}` : lb, group: 'Q', kind: mccb ? 'MCCB' : 'MCB', In: main, poles: 3, catalogId: pn.mainCatalogId || null, ...stripRec(g),
      wires: feederWires(pn) });
    if (+pn.mainRcd > 0) add({ key: 'mainrcd', tag: freeTag('-F0'), label: tOut('Ana KAK 4K {idn} mA', { idn: +pn.mainRcd }), bom: tOut('Ana KAK 4K {idn} mA', { idn: +pn.mainRcd }), group: 'Q', kind: 'RCD', In: main, poles: 4, ...dinDev(4) });
  }
  // devreler (tali pano besleme satırları dahil)
  const seen = new Map();
  for (const row of res?.rows || []) {
    const three = row.phase === '3F';
    const no = String(row.no ?? '').trim() || '?';
    const k = seen.get(no) || 0; seen.set(no, k + 1);
    const id = k ? `${no}#${k + 1}` : no;
    const In = +row.InUsed || +row.In || 0;
    const nm = row.virtual ? no.replace(/^→/, '') : no;
    const group = row.virtual ? `T:${nm}` : `C:${id}`;
    const S = +row.S || 1.5;
    const cores = coresOf(row.cable) || (three ? 5 : 3);
    const wires = row.busway ? [] : [{ S, n: cores }]; // bara kanalında atamadan önceki kablo pano kanalına girmez
    const rec = !row.virtual ? fromRec(row.catalogId) : null;
    const isRcbo = rec?.rec?.kind === 'RCBO';
    const poles = three ? 3 : 1;
    const mccb = !rec && isMccbRow(row), [mW, mH, mD] = mccb ? mccbTypical(In) : [];
    const g = rec || (mccb ? { w: mW, h: mH, d: mD, modules: null, mount: 'plate', src: t('tipik MCCB gövdesi (kabul)') } : dinDev(poles)); // ana şalterle aynı kural
    // KAK (RCCB) besleme tarafında: grupta MCB'den önce dizilir
    if (row.rcd && !isRcbo) {
      const rr = fromRec(row.rcdCatalogId) || dinDev(three ? 4 : 2);
      const rb = tOut('KAK {poles} {idn} mA tip {type}', { poles: three ? '4K' : '2K', idn: +row.rcdIdn || 30, type: row.rcdType || 'A' });
      add({ key: `r:${id}`, tag: schem?.rcd.get(id) || freeTag(`-F${id}.1`), label: tOut('{dev} (devre {no})', { dev: rb, no }), bom: rr.src?.startsWith('katalog') ? `${rb} — ${rr.src}` : rb, group, kind: 'RCD', In, poles: three ? 4 : 2,
        catalogId: row.rcdCatalogId || null, ...stripRec(rr) });
    }
    const mb = mccb ? `MCCB ${poles}K ${In} A` : `${isRcbo ? 'RCBO' : 'MCB'} ${poles}K ${row.curve || 'C'}${In || '?'} A`;
    add({ key: `c:${id}`, tag: (!row.virtual && schem?.protect.get(id)) || freeTag(row.virtual ? `-F${nm}` : `-F${id}`), label: `${row.virtual ? tOut('{name} besleme', { name: nm }) : tOut('Devre {no}', { no }) + (row.desc ? ' ' + row.desc : '')} ${mccb ? `MCCB ${In}` : `${row.curve || 'C'}${In || '?'}`} A ${poles}K${isRcbo ? ' (RCBO)' : ''}`,
      bom: rec ? `${mb} — ${rec.src}` : mb, group, kind: isRcbo ? 'RCBO' : mccb ? 'MCCB' : 'MCB', In, poles, catalogId: row.catalogId || null, ...stripRec(g), wires });
    if (settings.terminals !== false) {
      const tw = terminalWidth(S);
      const st = row.virtual ? null : schem?.terms.get(id); // şemada klemens varsa şemadaki dizi ve numaralar
      if (st?.length) st.forEach((x, i) => {
        const pe = x.kind === 'PE' || (!x.kind && i === st.length - 1 && st.length >= 3);
        add({ key: `x:${id}:${i + 1}`, tag: x.tag, label: tOut('Klemens {s} mm²{pe} (devre {no})', { s: fmtNOut(S, 2), pe: pe ? ' PE' : '', no }), termS: fmtNOut(S, 2), group: 'X', kind: 'TERMINAL', role: 'X', w: tw, h: 50, d: 45, modules: null, mount: 'rail', src: t('tipik klemens genişliği (kabul)'), In: 0, poles: 1, catalogId: x.catalogId });
      });
      else if (!row.busway) for (let i = 0; i < cores; i++) { // bara kanalı klemense bağlanmaz
        const pe = i === cores - 1 && cores >= 3;
        add({ key: `x:${id}:${i + 1}`, tag: `-X1:${id}.${i + 1}`, label: tOut('Klemens {s} mm²{pe} (devre {no})', { s: fmtNOut(S, 2), pe: pe ? ' PE' : '', no }), termS: fmtNOut(S, 2), group: 'X', kind: 'TERMINAL', role: 'X',
          w: tw, h: 50, d: 45, modules: null, mount: 'rail', src: t('tipik klemens genişliği (kabul)'), In: 0, poles: 1 });
      }
    }
  }
  // şemadaki öteki cihazlar (kontaktör, röle, sürücü) ve devresi olmayan klemensler; elle eklenmiş aynı etiketli cihaz önceliklidir
  const manual = new Set(extra.map((x) => x.tag).filter(Boolean));
  for (const x of schem?.devices || []) {
    if (manual.has(x.tag)) continue;
    const rec = fromRec(x.catalogId);
    const g = rec || (x.modules ? dinDev(x.modules) : { w: x.W, h: x.H, d: x.D, modules: null, mount: x.mount, src: t('tipik gövde ölçüsü (kabul)') });
    const lb = x.name + (rec ? '' : tOut(' (tipik ölçü)'));
    add({ key: x.key, uid: x.uid, tag: x.tag, label: x.no ? tOut('{dev} (devre {no})', { dev: x.name, no: x.no }) : x.name, bom: rec ? `${lb} — ${rec.src}` : lb, group: x.no ? `C:${x.no}` : `S:${x.tag}`, kind: x.kind, In: 0, poles: 0, catalogId: x.catalogId || null, ...stripRec(g) });
  }
  if (settings.terminals !== false) (schem?.terms.get('') || []).forEach((x, i, all) => add({ key: `xs:${x.tag}${all.slice(0, i).some((v) => v.tag === x.tag) ? `#${i + 1}` : ''}`, uid: x.uid, tag: x.tag, label: tOut('Klemens {s} mm²', { s: fmtNOut(2.5, 2) }), termS: fmtNOut(2.5, 2), group: 'X', kind: 'TERMINAL', role: 'X', w: terminalWidth(2.5), h: 50, d: 45, modules: null, mount: 'rail', src: t('tipik klemens genişliği (kabul)'), In: 0, poles: 1, catalogId: x.catalogId }));
  // elle eklenen ek cihazlar (güç kaynağı, kontaktör, ölçü aleti…)
  extra.forEach((x, i) => {
    const rec = fromRec(x.catalogId);
    const count = pos(x.modules);
    const g = rec || (count ? dinDev(count) : { w: pos(x.W) ?? 35, h: pos(x.H) ?? DIN_H, d: pos(x.D) ?? DIN_D, modules: null, mount: x.mount === 'plate' ? 'plate' : 'rail', src: 'elle' });
    const qty = extraQty(x).n;
    for (let q = 0; q < qty; q++) add({ key: `e:${i}:${q}`, tag: x.tag ? `${x.tag}${qty > 1 ? '.' + (q + 1) : ''}` : `${freeTag(`-K${i + 1}`)}${qty > 1 ? '.' + (q + 1) : ''}`, label: x.name || tOut('Ek cihaz'), group: `E:${i}`, kind: 'OTHER', In: 0, poles: 0, catalogId: x.catalogId || null, ...stripRec(g) });
  });
  return out;
}
function stripRec(g) { const { rec, W, H, D, ...rest } = g; return rest; }
function feederWires(pn) {
  const f = pn?.feeder || {};
  if (f.busway) return [];
  const n = Math.max(1, Math.round(num(f.n, 1)));
  const cores = coresOf(f.cable) || 5;
  return [{ S: +f.S || 16, n: cores * n, feed: true }];
}

// ---------------------------------------------------------------- yerleşim geometrisi

/**
 * Plaka üzerinde kanal ve ray düzeni. Düzen: iki yanda dikey kanal; üstte bir yatay kanal; her cihaz sırasının altında bir
 * yatay kanal. Sıra yüksekliği: o sıradaki en yüksek cihaz; kanal ile cihaz arasında ductClear boşluğu.
 * rowsSpec: [{kind:'plate'|'rail', h}] — yerleştirilecek sıralar (önce plaka bölgeleri). Sığmayan sıralar eklenmez;
 * kind:'rail' son öğesi ({repeat:true}) yer kaldıkça yinelenir.
 */
export function buildLayout(enc, { ductH, ductV, settings = {}, rowsSpec = [{ kind: 'rail', h: DIN_H, repeat: true }], railRec = null } = {}) {
  const s = { ...DEFAULTS, ...settings };
  const plate = { W: enc.plate.W, H: enc.plate.H, x0: (enc.W - enc.plate.W) / 2, y0: (enc.H - enc.plate.H) / 2 };
  const m = num(s.margin, 10), cl = num(s.ductClear, 20), sc = num(s.sideClear, 10);
  const dh = ductH || ductOf(genericById(DEFAULTS.ductH)), dv = ductV || ductOf(genericById(DEFAULTS.ductV));
  const railH = pos(railRec?.mech?.H) ?? 7.5;
  const ducts = [], rails = [];
  const errors = [];
  const vh = plate.H - 2 * m;
  if (plate.W - 2 * m - 2 * dv.w - 2 * sc < 20 || vh < dh.w * 2) errors.push(t('Montaj plakası kanallar için çok küçük'));
  ducts.push({ id: 'V1', orient: 'v', side: 'L', x: m, y: m, w: dv.w, h: vh, duct: dv });
  ducts.push({ id: 'V2', orient: 'v', side: 'R', x: plate.W - m - dv.w, y: m, w: dv.w, h: vh, duct: dv });
  const hx0 = m + dv.w, hx1 = plate.W - m - dv.w;
  let y = plate.H - m;
  ducts.push({ id: 'H0', orient: 'h', x: hx0, y: y - dh.w, w: hx1 - hx0, h: dh.w, duct: dh });
  y -= dh.w;
  const x0 = m + dv.w + sc, x1 = plate.W - m - dv.w - sc;
  const maxRows = Math.max(0, Math.round(num(s.rows, 0)));
  const spec = rowsSpec.length ? rowsSpec : [{ kind: 'rail', h: DIN_H, repeat: true }];
  let si = 0, guard = 0;
  while (si < spec.length && guard++ < 200) {
    const rs = spec[si];
    if (maxRows && rails.filter((r) => r.kind === 'rail').length >= maxRows && rs.kind === 'rail') break;
    const need = cl + rs.h + cl + dh.w;
    if (y - need < m - EPS) break;
    const yc = y - cl - rs.h / 2;
    rails.push({ id: rails.length, kind: rs.kind, role: rs.role || '', y: yc, x0, x1, h: rs.h, railH });
    const top = y - cl - rs.h - cl;
    ducts.push({ id: `H${rails.length}`, orient: 'h', x: hx0, y: top - dh.w, w: hx1 - hx0, h: dh.w, duct: dh, below: rails.length - 1 });
    y = top - dh.w;
    if (!rs.repeat) si++;
  }
  if (!rails.length) errors.push(t('Plakaya hiç ray/sıra sığmıyor'));
  return { enc, plate, ducts, rails, dh, dv, settings: s, free: Math.max(0, y - m), errors };
}

/**
 * Raya dizme (first-fit; devre grupları bir arada tutulur). items sırası korunur.
 * Önce grup bütün halde yedek payı (reserve) bırakılarak ilk uygun raya; olmazsa yedeksiz; o da olmazsa öğe öğe bölünür.
 * pins: {anahtar: {rail, x}} — sabitlenmiş öğeler önce, verilen konuma (x: ray başından mm) yerleşir.
 * @returns {{placed: [{...öğe, rail, x, y}], unplaced: [öğe], use: [{rail, used, len, ratio}], reserveShort: boolean}}
 */
export function packRail(items, rails, { gap = 0, groupGap = 0, reserve = 0, pins = {} } = {}) {
  const st = rails.map((r) => ({ r, cursor: r.x0, used: 0, n: 0, lastGroup: null }));
  const hasX = rails.some((r) => r.role === 'X' && r.kind === 'rail');
  const ok = (s, it) => (it.mount === 'plate' ? s.r.kind === 'plate'
    : s.r.kind === 'rail' && (hasX ? (it.role === 'X') === (s.r.role === 'X') : true));
  const placed = [], unplaced = [];
  const put = (s, it, x) => {
    placed.push({ ...it, rail: s.r.id, x, y: s.r.y - it.h / 2 });
    s.cursor = Math.max(s.cursor, x + it.w); s.used += it.w; s.n++; s.lastGroup = it.group;
  };
  const free = [];
  for (const it of items) {
    const p = pins?.[it.key] ?? (it.uid ? pins?.[`${it.role === 'X' ? 'xs' : 's'}:${it.uid}`] : null); // ikincisi: eski sürümün UID anahtarı
    const s = p && st[p.rail];
    if (s && ok(s, it) && isFinite(+p.x)) put(s, it, s.r.x0 + +p.x);
    else free.push(it);
  }
  const groups = [];
  for (const it of free) { const g = groups[groups.length - 1]; if (g && g.key === it.group) g.items.push(it); else groups.push({ key: it.group, items: [it] }); }
  const lead = (s, gkey) => (s.n ? (s.lastGroup !== gkey ? Math.max(gap, groupGap) : gap) : 0);
  const capOf = (s, res) => s.r.x0 + (s.r.x1 - s.r.x0) * (1 - res);
  const tryGroup = (g, res) => {
    const gw = g.items.reduce((a, it) => a + it.w, 0) + gap * (g.items.length - 1);
    for (const s of st) {
      if (!ok(s, g.items[0])) continue;
      const x = s.cursor + lead(s, g.key);
      if (x + gw <= capOf(s, res) + EPS) {
        let cx = x;
        for (const it of g.items) { put(s, it, cx); cx += it.w + gap; }
        return true;
      }
    }
    return false;
  };
  for (const g of groups) {
    if (g.items.some((it) => it.mount !== g.items[0].mount || it.role !== g.items[0].role)) {
      // karışık grup (ör. plaka + ray cihazı): öğe öğe
      for (const it of g.items) if (!tryGroup({ key: g.key, items: [it] }, reserve) && !tryGroup({ key: g.key, items: [it] }, 0)) unplaced.push(it);
      continue;
    }
    if (tryGroup(g, reserve) || tryGroup(g, 0)) continue;
    for (const it of g.items) if (!tryGroup({ key: g.key, items: [it] }, 0)) unplaced.push(it);
  }
  const use = st.map((s) => ({ rail: s.r.id, kind: s.r.kind, role: s.r.role, used: s.used, end: s.cursor - s.r.x0, len: s.r.x1 - s.r.x0, ratio: (s.cursor - s.r.x0) / Math.max(1e-9, s.r.x1 - s.r.x0) }));
  const railUse = use.filter((u) => u.kind === 'rail' && u.role !== 'X');
  const total = railUse.reduce((a, u) => a + u.len, 0), end = railUse.reduce((a, u) => a + u.end, 0);
  const spare = total > 0 ? 1 - end / total : 0;
  return { placed, unplaced, use, spare, reserveShort: total > 0 && spare < reserve - 1e-9 };
}

/** Sıra tanımları: plaka cihazları için bir plaka bölgesi (en yüksek gövde), sonra yinelenen DIN rayları; klemens rayı en altta */
export function rowsFor(devices) {
  const plate = devices.filter((d) => d.mount === 'plate');
  const rail = devices.filter((d) => d.mount !== 'plate' && d.role !== 'X');
  const term = devices.filter((d) => d.role === 'X');
  const spec = [];
  if (plate.length) spec.push({ kind: 'plate', h: Math.max(...plate.map((d) => d.h)) });
  const hr = rail.length ? Math.max(DIN_H, ...rail.map((d) => d.h)) : DIN_H;
  spec.push({ kind: 'rail', h: hr, repeat: true });
  return { spec, term: term.length ? Math.max(...term.map((d) => d.h)) : 0 };
}

/**
 * Tam yerleşim: geometri + dizme. Klemensler varsa son ray klemens rayıdır (en az 2 ray olduğunda); klemensler tek
 * raya sığmazsa alttan yukarı ek raylar klemens rayı olarak ayrılır (en az bir cihaz rayı kalır).
 * @returns {{layout, pack, devices}}
 */
export function layoutCabinet(enc, devices, { ductH, ductV, settings = {}, pins = {}, railRec = null } = {}) {
  const s = { ...DEFAULTS, ...settings };
  const { spec } = rowsFor(devices);
  const layout = buildLayout(enc, { ductH, ductV, settings: s, rowsSpec: spec, railRec });
  const railRows = layout.rails.filter((r) => r.kind === 'rail');
  const opts = { gap: num(s.gap, 0), groupGap: num(s.groupGap, 0), reserve: Math.max(0, Math.min(0.9, num(s.reserve, 0))), pins };
  if (!devices.some((d) => d.role === 'X') || railRows.length < 2) return { layout, pack: packRail(devices, layout.rails, opts), devices };
  const setX = (k) => railRows.forEach((r, i) => { r.role = i >= railRows.length - k ? 'X' : ''; });
  // k = 1, 2, … klemens rayı: klemensler yerleşene kadar artırılır; en az yerleşemeyen cihaz veren en küçük k seçilir
  let best = null;
  for (let k = 1; k < railRows.length; k++) {
    setX(k);
    const pack = packRail(devices, layout.rails, opts);
    if (!best || pack.unplaced.length < best.pack.unplaced.length) best = { k, pack };
    if (!pack.unplaced.some((d) => d.role === 'X')) break;
  }
  setX(best.k);
  return { layout, pack: best.pack, devices };
}

// ---------------------------------------------------------------- çakışma ve açıklık denetimi

const rectOf = (p) => ({ x: p.x, y: p.y, w: p.w, h: p.h });
const overlap = (a, b, e = 0.01) => a.x < b.x + b.w - e && b.x < a.x + a.w - e && a.y < b.y + b.h - e && b.y < a.y + a.h - e;
const grow = (r, c = {}) => {
  const l = num(c.l, 0), rr = num(c.r, 0), t = num(c.t, 0), b = num(c.b, 0);
  return { x: r.x - l, y: r.y - b, w: r.w + l + rr, h: r.h + t + b };
};
const hasClr = (c) => c && ['l', 'r', 't', 'b'].some((k) => num(c[k], 0) > 0);

/**
 * Çakışma denetimi (AABB, x'e göre süpürme): cihaz–cihaz, cihaz–kanal, ray dışı, plaka dışı ve montaj açıklığı.
 * @returns {[{code:'CAKISMA'|'KANAL'|'RAYDISI'|'PLAKADISI'|'ACIKLIK', a, b?, msg}]}
 */
export function detectClashes(layout, placed) {
  const out = [];
  const rails = new Map(layout.rails.map((r) => [r.id, r]));
  const P = layout.plate;
  for (const p of placed) {
    const r = rails.get(p.rail);
    if (r && (p.x < r.x0 - 0.01 || p.x + p.w > r.x1 + 0.01)) out.push({ code: 'RAYDISI', a: p.key, msg: (r.kind === 'plate' ? t('{tag} plaka bölgesi {n} sınırı dışında (x = {x} mm, genişlik {w} mm, ray boyu {len} mm)', { tag: p.tag, n: r.id + 1, x: fmtN(p.x - r.x0, 1), w: fmtN(p.w, 1), len: fmtN(r.x1 - r.x0, 1) }) : t('{tag} ray {n} sınırı dışında (x = {x} mm, genişlik {w} mm, ray boyu {len} mm)', { tag: p.tag, n: r.id + 1, x: fmtN(p.x - r.x0, 1), w: fmtN(p.w, 1), len: fmtN(r.x1 - r.x0, 1) })) });
    if (p.x < -0.01 || p.y < -0.01 || p.x + p.w > P.W + 0.01 || p.y + p.h > P.H + 0.01) out.push({ code: 'PLAKADISI', a: p.key, msg: t('{tag} montaj plakası dışına taşıyor', { tag: p.tag }) });
  }
  // süpürme: x başlangıcına göre sıralı; etkin listede x bitişi geçenler atılır
  const ev = placed.map((p) => ({ p, r: rectOf(p), g: hasClr(p.clearance) ? grow(rectOf(p), p.clearance) : null })).sort((a, b) => (a.g?.x ?? a.r.x) - (b.g?.x ?? b.r.x));
  const active = [];
  for (const e of ev) {
    const ex = e.g?.x ?? e.r.x;
    for (let i = active.length - 1; i >= 0; i--) { const a = active[i]; if ((a.g ? a.g.x + a.g.w : a.r.x + a.r.w) < ex - 0.01) active.splice(i, 1); }
    for (const a of active) {
      if (overlap(a.r, e.r)) out.push({ code: 'CAKISMA', a: a.p.key, b: e.p.key, msg: t('{a} ile {b} çakışıyor', { a: a.p.tag, b: e.p.tag }) });
      else if ((a.g && overlap(a.g, e.r)) || (e.g && overlap(e.g, a.r))) out.push({ code: 'ACIKLIK', a: a.p.key, b: e.p.key, msg: t('{a} / {b}: montaj açıklığı sağlanmıyor', { a: a.p.tag, b: e.p.tag }) });
    }
    active.push(e);
  }
  for (const e of ev) for (const d of layout.ducts) {
    if (overlap(e.r, d)) out.push({ code: 'KANAL', a: e.p.key, b: d.id, msg: (d.orient === 'v' ? t('{tag} dikey kanal {id} ile çakışıyor', { tag: e.p.tag, id: d.id }) : t('{tag} yatay kanal {id} ile çakışıyor', { tag: e.p.tag, id: d.id })) });
    else if (e.g && overlap(e.g, d)) out.push({ code: 'ACIKLIK', a: e.p.key, b: d.id, msg: t('{tag}: kanal {id} montaj açıklığına giriyor', { tag: e.p.tag, id: d.id }) });
  }
  return out;
}

// ---------------------------------------------------------------- kanal doluluğu

/**
 * Kanal doluluğu tahmini. Güzergâh kabulü: cihaz iletkenleri sırasının altındaki yatay kanala, oradan yakın yandaki
 * dikey kanala, dikey kanalda aşağı ve en alttaki yatay kanaldan klemenslere iner. Besleme iletkenleri sağ dikey kanalı
 * tüm boyunca kullanır. Ana şalter → devre bağlantıları tarak bara kabulüyle kanala sayılmaz.
 * Doluluk = Σ π·d²/4 ÷ A_net. d: WIRE_OD (tipik) ya da settings.wireOd.
 * @returns {[{id, orient, side?, n, Awires, Anet, fill, status:'ok'|'warn'|'over'}]}
 */
export function ductFill(layout, placed, { fillWarn = 0.4, fillMax = 0.5, wireOd: odTable = null } = {}) {
  const T = odTable && typeof odTable === 'object' ? { ...WIRE_OD, ...odTable } : WIRE_OD;
  const acc = new Map(layout.ducts.map((d) => [d.id, { A: 0, n: 0 }]));
  const addTo = (id, A, n) => { const a = acc.get(id); if (a) { a.A += A; a.n += n; } };
  const lastBelow = layout.ducts.filter((d) => d.orient === 'h' && d.below != null).reduce((m, d) => (d.below > (m?.below ?? -1) ? d : m), null);
  const cx = layout.plate.W / 2;
  const side = { L: 0, R: 0, nL: 0, nR: 0 };
  for (const p of placed) {
    if (!p.wires?.length) continue;
    let A = 0, n = 0;
    for (const w of p.wires) { const d = wireOd(w.S, T); A += w.n * Math.PI * d * d / 4; n += w.n; }
    if (p.wires.some((w) => w.feed)) { addTo('V2', A, n); continue; }
    const below = layout.ducts.find((d) => d.orient === 'h' && d.below === p.rail);
    const isLast = below && below === lastBelow;
    if (below && !isLast) addTo(below.id, A, n);
    const L = p.x + p.w / 2 < cx;
    if (!isLast) addTo(L ? 'V1' : 'V2', A, n);
    if (L) { side.L += A; side.nL += n; } else { side.R += A; side.nR += n; }
  }
  if (lastBelow) { const a = acc.get(lastBelow.id); const big = side.L >= side.R; a.A += big ? side.L : side.R; a.n += big ? side.nL : side.nR; }
  return layout.ducts.map((d) => {
    const a = acc.get(d.id);
    const fill = a.A / d.duct.area;
    return { id: d.id, orient: d.orient, side: d.side || null, n: a.n, Awires: a.A, Anet: d.duct.area, fill, status: fill > fillMax + 1e-9 ? 'over' : fill > fillWarn + 1e-9 ? 'warn' : 'ok', duct: d.duct.id };
  });
}

// ---------------------------------------------------------------- derinlik

/**
 * Gerekli muhafaza derinliği = plaka ofseti + max_cihaz[ray yüksekliği + cihaz derinliği + max(kapı boşluğu, ön montaj
 * açıklığı clearance.f)]. Ön açıklık burada da hesaba katılır; böylece otomatik muhafaza seçimi 2,5B kapı denetiminin
 * (src/cabinet/checks.js collisions25d) aynı ölçütünü kullanır. dmax: en derin cihaz + ray; gov: ölçütü belirleyen cihaz.
 */
export function depthCheck(enc, devices, { plateOffset = 20, doorGap = 25, railH = 7.5 } = {}) {
  const gap = num(doorGap, 25);
  let dmax = 0, front = 0, gov = null;
  for (const d of devices) {
    const z1 = (d.mount === 'plate' ? 0 : railH) + (+d.d || 0);
    dmax = Math.max(dmax, z1);
    const f = z1 + Math.max(gap, num(d.clearance?.f, 0));
    if (f > front) { front = f; gov = d.tag ?? d.key ?? null; }
  }
  if (!devices.length) front = gap;
  const need = num(plateOffset, 20) + front;
  return { need, have: enc.D, ok: enc.D >= need - EPS, dmax, gov };
}

// ---------------------------------------------------------------- en küçük uygun muhafaza

/**
 * En küçük uygun muhafaza: adaylar plaka alanı (G·Y), sonra derinliğe göre sıralanır; ilk "tüm cihazlar yerleşti,
 * derinlik yeterli ve (verildiyse) ek koşul sağlandı" olan seçilir. pins (Yerleşimi kilitle) verilirse sabitlenmiş
 * cihazları ray / plaka sınırları içinde tutamayan aday elenir.
 * @param {object[]} enclosures ENCLOSURE kayıtları
 * @param {Function} accept (enc, sonuç) => true | 'gerekçe' — ek koşul (ör. ısıl)
 */
export function selectEnclosure(devices, enclosures, { ductH, ductV, settings = {}, pins = {}, railRec = null, accept = null } = {}) {
  const s = { ...DEFAULTS, ...settings };
  const pinMap = pins && typeof pins === 'object' ? pins : {};
  const hasPins = Object.keys(pinMap).length > 0;
  const cands = enclosures.map((r) => enclosureOf(r)).filter(Boolean)
    .filter((e) => s.mount === 'any' || !s.mount || e.mount === s.mount)
    .sort((a, b) => a.W * a.H - b.W * b.H || a.D - b.D || a.W - b.W);
  const tried = [];
  for (const enc of cands) {
    const L = layoutCabinet(enc, devices, { ductH, ductV, settings: s, pins: pinMap, railRec });
    const dep = depthCheck(enc, devices, { plateOffset: s.plateOffset, doorGap: s.doorGap, railH: pos(railRec?.mech?.H) ?? 7.5 });
    const pinOut = hasPins ? new Set(detectClashes(L.layout, L.pack.placed.filter((p) => pinMap[p.key]))
      .filter((c) => c.code === 'RAYDISI' || c.code === 'PLAKADISI').map((c) => c.a)).size : 0;
    let reason = null;
    if (L.layout.errors.length) reason = L.layout.errors[0];
    else if (L.pack.unplaced.length) reason = tn('{n} cihaz sığmadı', L.pack.unplaced.length);
    else if (pinOut) reason = tn('{n} sabitlenmiş cihaz ray / plaka dışında kalıyor', pinOut);
    else if (L.pack.reserveShort) reason = t('yedek %{a} < %{b}', { a: fmtN(L.pack.spare * 100, 0), b: fmtN(s.reserve * 100, 0) });
    else if (!dep.ok) reason = t('derinlik {d} < {need} mm', { d: enc.D, need: fmtN(dep.need, 0) });
    else if (accept) { const a = accept(enc, L); if (a !== true) reason = typeof a === 'string' ? a : t('ek koşul sağlanmadı'); }
    tried.push({ id: enc.id, W: enc.W, H: enc.H, D: enc.D, ok: !reason, reason });
    if (!reason) return { enc, tried, result: L };
  }
  return { enc: null, tried, result: null };
}

// ---------------------------------------------------------------- IEC 61439 anma kontrolleri

/**
 * Anma akımı (InA, RDF), kısa devre dayanımı (Icw/Ipk/Icc), iç ayırma biçimi, IP/IK.
 * Σ yük (faz başına) = Σ Inc_i · RDF_i ≤ InA. Inc: çıkış devresi cihazının anma akımı (InUsed).
 * RDF_i: dağıtım devrelerinde Tablo 101 (devre sayısına göre); motor devrelerinde ≤ 100 kW 0,8 / > 100 kW 1,0;
 * elle girilmiş RDF tüm devrelere uygulanır.
 * Tablo hiç seçilmediyse iki tabloyla da hesaplanır: sonuç aynıysa yazılır, değişiyorsa null (kontrol edilemedi). alt: 61439-3 ile sonuç.
 */
export function ratingCheck(pn, res, rating = panelRating(pn)) {
  const rt = { ...RATING_DEFAULTS, ...(rating || {}) };
  const table = RDF_TABLES[rt.rdfTable] ? rt.rdfTable : '61439-2';
  const chosen = !!rt.rdfSel || table !== '61439-2';
  const rows = (res?.rows || []).filter((r) => (+r.InUsed || 0) > 0);
  const dist = rows.filter((r) => r.kind !== 'motor' || r.virtual);
  const rdfDist = pos(rt.rdf) != null && +rt.rdf <= 1 ? +rt.rdf : rdfFor(dist.length || 1, table);
  const manual = pos(rt.rdf) != null && +rt.rdf <= 1;
  const phases = { L1: 0, L2: 0, L3: 0 };
  const items = rows.map((r) => {
    const motor = r.kind === 'motor' && !r.virtual;
    const rdf = manual ? +rt.rdf : motor ? ((+r.P || 0) > RDF_MOTOR.limitKW ? RDF_MOTOR.large : RDF_MOTOR.small) : rdfDist;
    const Inc = +r.InUsed;
    const load = Inc * rdf;
    if (r.phase === '3F') { phases.L1 += load; phases.L2 += load; phases.L3 += load; } else if (phases[r.phase] != null) phases[r.phase] += load;
    const Ib = Math.max(+r.I || 0, +r.Imax || 0); // tali pano: en yüklü faz
    return { no: r.no, desc: r.desc || '', phase: r.phase, Inc, rdf, load, Ib, over: Ib > load + 1e-9, motor };
  });
  const sumMax = Math.max(phases.L1, phases.L2, phases.L3);
  const main = +res?.main || 0;
  const busIn = pos(rt.busIn);
  const InAuser = pos(rt.InA);
  const InA = InAuser ?? (busIn ? Math.min(busIn, main || busIn) : main || null);
  const InAsrc = InAuser ? t('elle') : busIn ? t('bara / ana şalter (küçük olan)') : main ? t('ana şalter In (kabul)') : null;
  let okInA = InA ? sumMax <= InA + 1e-9 : null;
  const other = chosen || manual ? null : ratingCheck(pn, res, { ...rt, rdfTable: '61439-3' });
  const alt = other && other.rdfDist !== rdfDist && items.some((x) => !x.motor) ? other : null;
  if (alt) {
    if (alt.okInA !== okInA) okInA = null;
    items.forEach((x, i) => { if (alt.items[i].over !== x.over) x.over = null; });
  }
  const okIncomer = InAuser && main ? InAuser <= main + 1e-9 : null;
  // kısa devre
  const IkA = +res?.Ik3 > 0 ? Math.max(+res.Ik3, +res.ik3Net || 0) : +res?.Ik > 0 ? +res.Ik / 1000 : +res?.IkMin > 0 ? res.IkMin / 1000 : null; // kA; elle girilen Ik3 kısa devre hesabından küçükse büyüğü
  const IkLow = !IkA && res?.IkLow > 0 ? res.IkLow / 1000 : null; // yalnız Ze: U0/Ze alt sınır — dayanımı aşıyorsa kesin uygunsuz, aşmıyorsa kanıt değil
  const Icw = pos(rt.Icw), Icc = pos(rt.Icc);
  const nIk = IkA ? ipkFactor(IkA) : null;
  const ip = IkA ? nIk.n * IkA : null;
  const Ipk = pos(rt.Ipk) ?? (Icw ? ipkFactor(Icw).n * Icw : null);
  const IpkSrc = pos(rt.Ipk) ? t('elle') : Icw ? t('n·Icw (Tablo 7)') : null;
  const lowBad = (lim) => (IkLow && lim && IkLow > lim + 1e-9 ? false : null);
  const ikMin = !!IkA && +res?.IkMin > 0 && !!res.srcMiss?.length, ikTop = !!res?.ik3Upper && IkA === +res.Ik3, low = (ok) => ((ikMin && ok) || (ikTop && ok === false) ? null : ok); // ikTop: Ik3 yalnız üst sınır, aşması kanıt değil (icnStatus ile aynı) · bilinen Ik3 yalnız alt sınır: dayanımı aşıyorsa kesin uygunsuz, aşmıyorsa kanıt değil
  const okIcw = IkA && Icw ? low(IkA <= Icw + 1e-9) : lowBad(Icw);
  const okIpk = ip && Ipk ? low(ip <= Ipk + 1e-9) : null;
  const okIcc = IkA && Icc ? low(IkA <= Icc + 1e-9) : lowBad(Icc);
  const ipc = rt.IP ? parseIP(rt.IP) : null, ikc = rt.IK ? parseIK(rt.IK) : null;
  const form = FORMS[String(rt.form || '').toLowerCase()] ? String(rt.form).toLowerCase() : null;
  return {
    table, tableLabel: alt ? t('tablo seçilmedi, IEC 61439-2 değeri') : RDF_TABLES[table].label, alt, rdfDist, rdfManual: manual, nDist: dist.length, items, phases, sumMax, main, busIn, InA, InAsrc, okInA, okIncomer,
    IkA, IkLow, ...(ikMin ? { ikMin: { IkMin: res.IkMin, srcMiss: res.srcMiss } } : {}), ...(ikTop && [[IkA, Icw], [ip, Ipk], [IkA, Icc]].some(([a, b]) => a && b && a > b + 1e-9) ? { ikTop: { ik3Upper: res.ik3Upper, ik3UpFrom: res.ik3UpFrom } } : {}), Icw, tcw: num(rt.tcw, 1), Icc, n: nIk?.n ?? null, ip, Ipk, IpkSrc, okIcw, okIpk, okIcc,
    form, formText: form ? FORMS[form] : null, formRaw: rt.form || '', IP: ipc, IK: ikc, location: rt.location === 'dis' ? 'dis' : 'ic',
  };
}

/**
 * Pano ısıl kontrolü: src/thermal.js (IEC TR 60890) — muhafaza ölçüleri yerleşimden, kayıplar pano cetvelinden.
 * opts (d3c/cabcheck): {lookup, extra, devices} → katalog Pv, ek cihaz sabit kayıpları ve cihaz yükseklikleri (thermalAnalysis)
 */
export function cabinetThermal(pn, res, enc, thermalSt = null, opts = {}) {
  const st = thermalDefaults(structuredClone(thermalSt && typeof thermalSt === 'object' ? thermalSt : {}));
  st.W = enc.W; st.H = enc.H; st.D = enc.D;
  if (!thermalSt || !('arrangement' in thermalSt)) st.arrangement = enc.mount === 'floor' ? 'free' : 'wall';
  if (!pn || !res) st.src = 'manual';
  try { return thermalAnalysis(pn, res, st, opts || {}); } catch (err) { return { ok: false, errors: [String(err?.message || err)], warnings: [] }; }
}

// ---------------------------------------------------------------- tam analiz

const SEV = { error: 'error', warning: 'warning', info: 'info', unchecked: 'unchecked', dimfail: 'dimfail' };
/** Bulgu kodları → kural tanımı (src/rules.js paketi bunlardan kurulur) */
export const FINDING_CODES = {
  'PANO.YERLESIM': { severity: 'error', clause: REFS.module, fix: t('Daha büyük muhafaza seçin, ray sayısını artırın ya da yedek payını azaltın') },
  'PANO.CAKISMA': { severity: 'error', clause: REFS.clash, fix: t('Cihaz konumlarını (sabitlemeleri) düzeltin') },
  'PANO.ACIKLIK': { severity: 'warning', clause: REFS.clash, fix: t('Cihazlar ve kanallar arasında üretici montaj açıklığını bırakın') },
  'PANO.KANAL': { severity: 'warning', clause: REFS.fill, fix: t('Daha büyük kanal seçin ya da iletkenleri iki yana dağıtın') },
  'PANO.DERINLIK': { severity: 'error', clause: t('Muhafaza derinliği ≥ plaka ofseti + ray + cihaz derinliği + max(kapı boşluğu, ön montaj açıklığı)'), fix: t('Daha derin muhafaza seçin') },
  'PANO.YEDEK': { severity: 'info', clause: t('Ray yedek payı (proje kabulü, varsayılan %20)'), fix: t('Daha büyük muhafaza seçin') },
  'PANO.INA': { severity: 'error', clause: `${REFS.InA}; ${REFS.rdf2}`, fix: t('Montaj anma akımını (bara / ana şalter) büyütün ya da yükleri azaltın') },
  'PANO.INC': { severity: 'warning', clause: REFS.rdfDef, fix: t('Devre yükü varsayılan yüklenmeyi (RDF·Inc) aşıyor: Inc büyütün ya da RDF\'yi doğrulayın') },
  'PANO.ICW': { severity: 'error', clause: `${REFS.Icw}; ${REFS.Ipk}; ${REFS.Icc}`, fix: t('Daha yüksek Icw/Ipk (ya da Icc) değerli montaj seçin') },
  'PANO.ISI': { severity: 'error', clause: REFS.temp, fix: t('Daha büyük muhafaza, havalandırma ya da soğutma (PANOISI önerileri)') },
  'PANO.FORM': { severity: 'unchecked', clause: REFS.form, fix: t('PANOYERLESIM penceresinde iç ayırma biçimini (1…4b) seçin') },
  'PANO.IP': { severity: 'warning', clause: `${REFS.ip}; ${REFS.ipMin}`, fix: t('PANOYERLESIM penceresinde IP kodunu girin ya da düzeltin (ör. IP54)') },
  'PANO.IK': { severity: 'unchecked', clause: REFS.ik, fix: t('PANOYERLESIM penceresinde IK darbe koruma kodunu girin (IK00…IK10)') },
  // d3c/cabcheck: cihaz yüksekliğine göre ısıl denetim (kod tanımı src/rules/cabinet.js)
  'PANO.ISI.CIHAZ': { severity: CABCHECK_CODES['PANO.ISI.CIHAZ'].severity, clause: CABCHECK_CODES['PANO.ISI.CIHAZ'].clause, fix: CABCHECK_CODES['PANO.ISI.CIHAZ'].fix },
};
const IK_FIX = t('PANO penceresinde panonun Ik3 değerini ya da kaynak / trafo verilerini tamamlayın');
const F = (code, message, o = {}) => ({ code, severity: o.severity || FINDING_CODES[code]?.severity || 'warning', clause: o.clause || FINDING_CODES[code]?.clause || '', fix: o.fix ?? FINDING_CODES[code]?.fix ?? null, message, ...o.extra ? { data: o.extra } : {} });

/** Yerleşim ve anma değeri alanlarının girdi hataları: [bulgu kodu, ileti] (varsayılanla sürdürülen denetim "sorun yok" denmesin) */
export function cabinetInputErrors(cab, rating = null) {
  const s = cab.settings, bos = { acik: true, bos: true };
  const list = [
    ['PANO.YEDEK', s.reserve, t('Ray yedek payı'), 0, 0.9], ['PANO.YERLESIM', s.groupGap, t('Gruplar arası boşluk [mm]'), 0, 1e4], ['PANO.YERLESIM', s.rows, t('En çok ray sayısı'), 0, 1000, { bos: true }],
    ['PANO.KANAL', s.fillWarn, t('Kanal doluluk uyarı / sınır'), 0, 1], ['PANO.KANAL', s.fillMax, t('Kanal doluluk sınırı'), 0, 1],
    ['PANO.DERINLIK', s.plateOffset, t('Plaka ofseti [mm]'), 0, 5000], ['PANO.DERINLIK', s.doorGap, t('Kapı boşluğu [mm]'), 0, 5000], ['PANO.DERINLIK', s.doorDevGap, t('Kapı cihazı boşluğu [mm]'), 0, 5000],
    ...(cab.extra || []).filter((x) => !extraQty(x).ok).map((x) => ['PANO.YERLESIM', x.qty, `${x.tag || x.name || '?'}, ${t('Adet')}`, 1, EXTRA_MAX, { tam: true }]),
    ...(cab.door || []).map((x) => ['PANO.DERINLIK', x.D, `${x.tag || x.name || '?'}, ${t('D (içeri)')}`, 0, 5000, { acik: true }]),
    ...(rating ? [['PANO.INA', rating.InA, 'InA [A]', 0, 1e5, bos], ['PANO.INA', rating.busIn, t('Ana bara anma akımı [A]'), 0, 1e5, bos], ['PANO.INA', rating.rdf, t('RDF elle'), 0, 1, bos],
      ['PANO.ICW', rating.Icw, 'Icw [kA]', 0, 1000, bos], ...(+rating.Icw > 0 ? [['PANO.ICW', rating.tcw, 'tcw [s]', 0, 60, { acik: true }]] : []), ['PANO.ICW', rating.Ipk, 'Ipk [kA]', 0, 1000, bos], ['PANO.ICW', rating.Icc, 'Icc [kA]', 0, 1000, bos]] : []),
  ];
  return list.flatMap(([code, ...a]) => alanDenetimi([a]).map((m) => [code, m]));
}

/**
 * Panonun tam yerleşim analizi.
 * @param {{pn, res, cab, lookup?, enclosures?, ducts?, thermalSt?}} input
 *   cab: normalizeCabinet durumu; lookup: katalog kimliği → kayıt; enclosures: ENCLOSURE kayıtları (otomatik seçim için)
 */
export function analyzeCabinet({ pn, res, cab: cab0 = {}, lookup = () => null, enclosures = null, thermalSt = null, schem = null } = {}) {
  const cab = normalizeCabinet(structuredClone(cab0));
  const s = cab.settings;
  const look = (id) => (id ? lookup(id) || genericById(id) : null);
  const ductH = ductOf(look(s.ductH)) || ductOf(genericById(DEFAULTS.ductH));
  const ductV = ductOf(look(s.ductV)) || ductOf(genericById(DEFAULTS.ductV));
  const railRec = look(s.rail) || genericById(DEFAULTS.rail);
  const devices = devicesFromPanel(pn || { feeder: {} }, res || { rows: [] }, { lookup: look, settings: s, extra: cab.extra, schem: s.schem === false ? null : schem });
  const encList = (enclosures && enclosures.length ? enclosures : genericRecords().filter((r) => r.kind === 'ENCLOSURE'));
  const rating = ratingCheck(pn, res, pn ? panelRating(pn) : RATING_DEFAULTS);
  // d3c/cabcheck: katalog Pv (lookup) ve ek cihazların sabit kayıpları ısıl hesaba otomatik girer
  const thOpts = { lookup: look, extra: lossExtras(cab, schem, look) };
  let enc = null, selection = null, encRec = null;
  if (cab.mode === 'catalog' && cab.enclosureId) { encRec = look(cab.enclosureId); enc = enclosureOf(encRec); }
  if (!enc && cab.mode === 'manual') enc = manualEnclosure(cab.enclosure);
  if (!enc) {
    const useTh = s.thermal !== false && pn && res;
    const accept = useTh ? (e) => { const th = cabinetThermal(pn, res, e, thermalSt, thOpts); return !th.ok || th.r?.okDev !== false ? true : t('ısıl: {a} °C > {b} °C', { a: fmtN(th.r.Tdev, 1), b: fmtN(th.r.Tlim, 1) }); } : null;
    selection = selectEnclosure(devices, encList, { ductH, ductV, settings: s, pins: cab.pins, railRec, accept });
    if (!selection.enc && accept) { const s2 = selectEnclosure(devices, encList, { ductH, ductV, settings: s, pins: cab.pins, railRec }); if (s2.enc) { s2.thermalFail = true; s2.tried = selection.tried; selection = s2; } }
    enc = selection.enc;
    if (enc) encRec = encList.find((r) => r.id === enc.id) || null;
    if (!enc) {
      // Gösterim için en büyük aday — istenen montaj türü süzgeci korunur (dikili kayıt duvar isteğine düşmez); o türde
      // kayıt yoksa elle ölçü istenen montaj türüyle kullanılır. PANO.YERLESIM "uygun muhafaza bulunamadı" bulgusu kalır.
      const want = s.mount === 'wall' || s.mount === 'floor' ? s.mount : null;
      const big = encList.map(enclosureOf).filter((e) => e && (!want || e.mount === want)).sort((a, b) => b.W * b.H - a.W * a.H)[0];
      enc = big || manualEnclosure(want ? { ...cab.enclosure, mount: want } : cab.enclosure);
    }
  }
  const { layout, pack } = layoutCabinet(enc, devices, { ductH, ductV, settings: s, pins: cab.pins, railRec });
  const clashes = detectClashes(layout, pack.placed);
  const fill = ductFill(layout, pack.placed, { fillWarn: num(s.fillWarn, 0.4), fillMax: num(s.fillMax, 0.5), wireOd: s.wireOd });
  const depth = depthCheck(enc, devices, { plateOffset: s.plateOffset, doorGap: s.doorGap, railH: pos(railRec?.mech?.H) ?? 7.5 });
  const thermal = s.thermal !== false ? cabinetThermal(pn, res, enc, thermalSt, { ...thOpts, devices: deviceHeights({ layout, pack }) }) : null;
  // d3c/cabcheck: 2,5B çakışma (kapı arkası derinliği, kapı cihazları) ve ısı yoğunluğu haritası
  const model25 = modelFromAnalysis({ enc, layout, pack, railRec, cab });
  const clashes25 = collisions25d(model25);
  const heat = thermal?.ok && thermal.losses ? heatDensity({ layout, pack }, thermal.losses.rows) : null;
  // ---- bulgular ----
  const findings = [];
  for (const e of layout.errors) findings.push(F('PANO.YERLESIM', e));
  if (pack.unplaced.length) findings.push(F('PANO.YERLESIM', tn('{n} cihaz yerleştirilemedi: {list}', pack.unplaced.length, { list: pack.unplaced.slice(0, 6).map((d) => d.tag).join(', ') + (pack.unplaced.length > 6 ? '…' : '') }) + (pack.unplaced.some((d) => d.mount === 'plate') && !layout.rails.some((r) => r.kind === 'plate') ? ' ' + t('(plaka bölgesi yok)') : ''), { extra: { keys: pack.unplaced.map((d) => d.key) } }));
  for (const c of clashes) {
    const code = c.code === 'ACIKLIK' ? 'PANO.ACIKLIK' : 'PANO.CAKISMA';
    findings.push(F(code, c.msg, { extra: { kind: c.code, a: c.a, b: c.b ?? null } }));
  }
  for (const d of fill) if (d.status !== 'ok') findings.push(F('PANO.KANAL', t('Kanal {id} ({orient}) doluluğu %{fill} > %{lim} ({n} iletken)', { id: d.id, orient: d.orient === 'v' ? t('dikey') : t('yatay'), fill: fmtN(d.fill * 100, 0), lim: fmtN((d.status === 'over' ? s.fillMax : s.fillWarn) * 100, 0), n: d.n }), { severity: d.status === 'over' ? 'error' : 'warning' }));
  // Muhafaza derinliği yetersizse cihaz önü ↔ kapı (KAPI) çakışmaları aynı nedenin yinelemesidir: tek PANO.DERINLIK
  // bulgusunda (aşan cihaz listesiyle) toplanır; kanal / kapı cihazı çakışmaları ayrı kalır.
  const doorHits = depth.ok ? [] : clashes25.filter((c) => c.kind === 'KAPI');
  for (const c of clashes25) if (!doorHits.includes(c)) findings.push(F(c.code, c.msg, { extra: { kind: c.kind, a: c.a, b: c.b ?? null, ...c.data } }));
  if (!depth.ok) {
    const tags = doorHits.map((c) => model25.devices.find((d) => d.key === c.a)?.tag ?? c.a);
    findings.push(F('PANO.DERINLIK', t('Muhafaza derinliği {d} mm < gerekli {need} mm (en derin cihaz + ray {dmax} mm{gov})', { d: fmtN(enc.D, 0), need: fmtN(depth.need, 0), dmax: fmtN(depth.dmax, 1), gov: depth.gov && tags.length ? '; ' + t('belirleyici {dev}', { dev: depth.gov }) : '' }) + (tags.length ? ' — ' + t('kapı arkasına sığmayan {n} cihaz: {list}', { n: tags.length, list: tags.slice(0, 6).join(', ') + (tags.length > 6 ? '…' : '') }) : ''), { extra: { keys: doorHits.map((c) => c.a) } }));
  }
  if (pack.reserveShort && !pack.unplaced.length) findings.push(F('PANO.YEDEK', t('Ray yedeği %{a} < hedef %{b}', { a: fmtN(pack.spare * 100, 0), b: fmtN(s.reserve * 100, 0) })));
  if (selection && !selection.enc) findings.push(F('PANO.YERLESIM', t('Katalogda uygun muhafaza bulunamadı ({n} aday denendi) — en büyüğü gösteriliyor', { n: selection.tried.length })));
  if (selection?.thermalFail) findings.push(F('PANO.ISI', t('Isıl koşulu sağlayan muhafaza bulunamadı — yalnız yerleşime göre en küçük muhafaza seçildi')));
  if (pn && res) {
    const R = rating;
    if (R.okInA === false) findings.push(F('PANO.INA', t('Σ Inc·RDF (en yüklü faz) {sum} A > InA {ina} A ({src}; RDF {rdf}, {table})', { sum: fmtN(R.sumMax, 1), ina: fmtN(R.InA, 0), src: R.InAsrc, rdf: fmtN(R.rdfDist, 2), table: R.tableLabel })));
    if (R.alt && R.InA && R.okInA == null) findings.push(F('PANO.INA', t('RDF tablosu seçilmedi, sonuç tabloya göre değişiyor: Σ Inc·RDF (en yüklü faz) IEC 61439-2 ile {a} A, IEC 61439-3 ile {b} A; InA {ina} A. PANOYERLESIM penceresinde "RDF tablosu" seçin', { a: fmtN(R.sumMax, 1), b: fmtN(R.alt.sumMax, 1), ina: fmtN(R.InA, 0) }), { severity: 'unchecked', fix: '' })); // öneri iletide: karar yokken büyütme önerilmez
    if (R.okIncomer === false) findings.push(F('PANO.INA', t('InA {ina} A > ana şalter In {main} A — montaj anma akımı giriş devresinin anma akımını aşamaz', { ina: fmtN(R.InA, 0), main: fmtN(R.main, 0) })));
    if (!R.InA) findings.push(F('PANO.INA', t('Montaj anma akımı InA belirlenemedi (ana şalter ya da elle değer yok)'), { severity: 'unchecked', fix: t('PANO penceresinde ana şalterin anma akımını seçin ya da PANOYERLESIM penceresinde InA değerini girin') }));
    const over = R.items.filter((x) => x.over);
    if (over.length) findings.push(F('PANO.INC', tn('{n} devrede Ib > RDF·Inc: {list}', over.length, { list: over.slice(0, 5).map((x) => `${x.no} (${fmtN(x.Ib, 1)} > ${fmtN(x.load, 1)} A)`).join(', ') + (over.length > 5 ? '…' : '') })));
    const open = R.items.filter((x) => x.over == null);
    if (open.length) findings.push(F('PANO.INC', tn('RDF tablosu seçilmedi, {n} devrede Ib ≤ RDF·Inc sonucu tabloya göre değişiyor: {list}. PANOYERLESIM penceresinde "RDF tablosu" seçin', open.length, { list: open.slice(0, 5).map((x) => x.no).join(', ') + (open.length > 5 ? '…' : '') }), { severity: 'unchecked', fix: '' }));
    const ikTxt = R.IkA ? `Ik3 ${fmtN(R.IkA, 2)} kA` : `Ik ≥ U0/Ze = ${fmtN(R.IkLow, 2)} kA`;
    if (R.okIcw === false) findings.push(F('PANO.ICW', `${ikTxt} > Icw ${fmtN(R.Icw, 1)} kA (${fmtN(R.tcw, 2)} s)`));
    if (R.okIpk === false) findings.push(F('PANO.ICW', `ip = n·Ik ${fmtN(R.ip, 1)} kA > Ipk ${fmtN(R.Ipk, 1)} kA (${R.IpkSrc}; n = ${fmtN(R.n, 1)})`));
    if (R.okIcc === false) findings.push(F('PANO.ICW', `${ikTxt} > Icc ${fmtN(R.Icc, 1)} kA`));
    if (R.IkA && !R.Icw && !R.Icc) findings.push(F('PANO.ICW', t('Kısa devre dayanımı girilmedi (Icw ya da Icc) — Ik3 {ik} kA kontrol edilemedi', { ik: fmtN(R.IkA, 2) }), { severity: 'unchecked', fix: t('PANOYERLESIM penceresinde montajın Icw (ya da Icc) değerini üretici belgesinden girin') }));
    if (R.ikMin && (R.Icw || R.Icc) && ![R.okIcw, R.okIpk, R.okIcc].includes(false)) findings.push(F('PANO.ICW', t('Kısa devre dayanımı kontrol edilemedi: {list}', { list: ikMinText(R.ikMin, t) }), { severity: 'unchecked', fix: IK_FIX }));
    if (R.ikTop) findings.push(F('PANO.ICW', t('Kısa devre dayanımı kontrol edilemedi: {list}', { list: `Ik3 ≤ ${fmtN(R.IkA, 2)} kA${ik3UpperText(R.ikTop, t)}` }), { severity: 'unchecked', fix: IK_FIX }));
    if (R.IkLow && R.okIcw !== false && R.okIcc !== false) findings.push(F('PANO.ICW', t('Kısa devre dayanımı kontrol edilemedi: Ik3 bilinmiyor (Ze değerinden yalnız Ik ≥ {ik} kA) — panoda Ik3 ya da kaynak / trafo verileri girilmeli', { ik: fmtN(R.IkLow, 2) }), { severity: 'unchecked', fix: IK_FIX }));
    if (!R.form) findings.push(F('PANO.FORM', R.formRaw ? t('Geçersiz iç ayırma biçimi "{form}" (1, 2a, 2b, 3a, 3b, 4a, 4b)', { form: R.formRaw }) : t('İç ayırma biçimi kaydedilmemiş'), { severity: R.formRaw ? 'warning' : 'unchecked' }));
    if (!R.IP) findings.push(F('PANO.IP', t('IP koruma derecesi kaydedilmemiş'), { severity: 'unchecked' }));
    else if (!R.IP.ok) findings.push(F('PANO.IP', t('Geçersiz IP kodu "{code}" (IEC 60529 biçimi: IP54, IP2X, IPXXB…)', { code: R.IP.code }), { severity: 'error' }));
    else {
      if (ipBasicOk(R.IP) === false) findings.push(F('PANO.IP', t('{code}: kapalı montajda temel koruma için en az IP2X / IPXXB gerekir', { code: R.IP.code })));
      if (R.location === 'dis' && !(R.IP.water >= 3)) findings.push(F('PANO.IP', t('{code}: dış ortam montajında suya karşı en az IPX3 gerekir (IEC 61439-1 md. 8.2.2)', { code: R.IP.code })));
    }
    if (!R.IK) findings.push(F('PANO.IK', t('IK darbe koruma derecesi kaydedilmemiş')));
    else if (!R.IK.ok) findings.push(F('PANO.IK', t('Geçersiz IK kodu "{code}" (IK00…IK10)', { code: R.IK.code }), { severity: 'error' }));
  }
  if (thermal?.ok && thermal.r?.okDev === false) findings.push(F('PANO.ISI', t('IEC TR 60890: cihaz seviyesinde iç hava {tdev} °C > {tlim} °C (P = {p} W, Ae = {ae} m²)', { tdev: fmtN(thermal.r.Tdev, 1), tlim: fmtN(thermal.r.Tlim, 1), p: fmtN(thermal.r.P, 0), ae: fmtN(thermal.r.Ae, 2) })));
  else if (thermal?.ok && thermal.r?.okDev == null && pack.placed.length) findings.push(F('PANO.ISI', advice(thermal.r)[0], { severity: 'unchecked' }));
  else if (thermal && !thermal.ok && pn && res) findings.push(F('PANO.ISI', t('Isıl hesap yapılamadı: {err}', { err: (thermal.errors || []).join('; ') }), { severity: 'unchecked' }));
  const barText = thermal?.ok ? busFinding(thermal.bus, thermal.r, pn?.name || '') : null; // PANOISI penceresindeki bara yargısı
  if (barText) findings.push(F('PANO.ISI', barText, { severity: thermal.bus.pass === false ? 'error' : 'unchecked' }));
  const hot = (thermal?.devices || []).filter((d) => d.ok === false);
  if (hot.length) findings.push(F('PANO.ISI.CIHAZ', tn('{n} cihazın üst kenarı yüksekliğinde iç hava sınırı aşıyor: {list} > {tlim} °C', hot.length, { list: hot.slice(0, 6).map((d) => `${d.tag} ${fmtN(d.T, 1)} °C (${fmtN(d.zTop, 0)} mm)`).join(', ') + (hot.length > 6 ? '…' : ''), tlim: fmtN(hot[0].Tlim, 1) }), { extra: { keys: hot.map((d) => d.key) } }));
  for (const [code, m] of cabinetInputErrors(cab, pn && res ? panelRating(pn) : null)) findings.push(F(code, m, { severity: 'unchecked' }));
  for (const f of findings) if (!SEV[f.severity]) f.severity = 'warning';
  return { cab, pn: pn || null, enc, encRec, selection, devices, layout, pack, clashes, fill, depth, rating, thermal, findings, ductH, ductV, railRec, clashes25, model25, heat };
}

// ---------------------------------------------------------------- malzeme listesi ve lejant

/** Kapı cihazları (cab.door; eksik alanlar src/cabinet/checks.js ile aynı); rayda ya da plakada da bulunan etiket ikinci kez sayılmaz */
function doorDevices(A) {
  const have = new Set(A.pack.placed.map((p) => p.tag));
  return (A.cab?.door || []).map((d, i) => ({ tag: String(d.tag || '').trim() || `-P${i + 1}`, name: d.name || tOut('Kapı cihazı'), catalogId: d.catalogId, x: num(d.x, 0), y: num(d.y, 0), w: pos(d.W) ?? 48, h: pos(d.H) ?? 48 })).filter((d) => !have.has(d.tag));
}
/** Lejant satırları: yerleşen cihazlar (konum sırası: yukarıdan aşağı, soldan sağa), kapı cihazları; klemensler dizi ve genişlik başına bir satır */
export function legendRows(A) {
  const placed = [...A.pack.placed].sort((a, b) => b.y + b.h / 2 - (a.y + a.h / 2) || a.x - b.x);
  const rows = [];
  const term = new Map();
  for (const p of placed) {
    if (p.role === 'X') { const strip = p.tag.split(':')[0], k = `${strip}:${p.w}`; const t = term.get(k) || { strip, w: p.w, n: 0, s: new Set() }; t.n++; t.s.add(p.termS); term.set(k, t); continue; }
    rows.push({ pos: rows.length + 1, key: p.key, tag: p.tag, label: p.label, modules: p.modules, w: p.w, rail: p.rail, qty: 1 });
  }
  doorDevices(A).forEach((d, i) => rows.push({ pos: rows.length + 1, key: `d:${i}`, tag: d.tag, label: tOut('{name} (kapı)', { name: d.name }), modules: null, w: d.w, rail: null, qty: 1 }));
  for (const [k, t] of term) rows.push({ pos: rows.length + 1, key: `X:${k}`, tag: t.strip, label: tOut('{label} (genişlik {w} mm)', { label: tOut('Klemens {s} mm²', { s: [...t.s].join(' / ') }), w: fmtNOut(t.w, 1) }), modules: null, w: t.w, rail: null, qty: t.n });
  return rows;
}
/** Malzeme listesi: muhafaza, plaka, ray, kanal (m), cihaz ve klemens adetleri */
export function bomRows(A) {
  const out = [];
  const { enc, layout } = A;
  out.push({ item: tOut('Muhafaza {w}×{h}×{d} mm', { w: enc.W, h: enc.H, d: enc.D }) + (enc.id ? ` (${enc.id})` : ''), qty: 1, unit: tcOut('birim', 'ad') });
  out.push({ item: tOut('Montaj plakası {w}×{h} mm', { w: fmtNOut(enc.plate.W, 0), h: fmtNOut(enc.plate.H, 0) }), qty: 1, unit: tcOut('birim', 'ad') });
  const railLen = layout.rails.filter((r) => r.kind === 'rail').reduce((a, r) => a + (r.x1 - r.x0), 0);
  if (railLen > 0) out.push({ item: tOut('TH35 ray {profile}', { profile: A.railRec?.mech?.cabinet?.profile || 'TH35-7.5' }), qty: r2(railLen / 1000), unit: 'm' });
  const dl = new Map();
  for (const d of layout.ducts) { const k = `${d.duct.w}×${d.duct.h}`; dl.set(k, (dl.get(k) || 0) + (d.orient === 'v' ? d.h : d.w)); }
  for (const [k, L] of dl) out.push({ item: tOut('Kablo kanalı {size} mm', { size: k }), qty: r2(L / 1000), unit: 'm' });
  const dev = new Map();
  for (const p of A.pack.placed) { const k = p.role === 'X' ? tOut('Klemens genişlik {w} mm', { w: fmtNOut(p.w, 1) }) : p.bom || p.label; dev.set(k, (dev.get(k) || 0) + 1); }
  for (const d of doorDevices(A)) { const k = d.name + (d.catalogId ? ` — katalog ${d.catalogId}` : ''); dev.set(k, (dev.get(k) || 0) + 1); }
  for (const [k, n] of dev) out.push({ item: k, qty: n, unit: tcOut('birim', 'ad') });
  return out;
}
export function bomCsv(A) {
  return [[tOut('Kalem'), tOut('Miktar'), tOut('Birim')], ...bomRows(A).map((r) => [r.item, r.qty, r.unit])].map((r) => csvRow(r, (v) => (typeof v === 'number' ? csvCell(v) : csvCellQ(v)))).join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- 2B ön görünüş (blok + lejant + ölçüler)

/**
 * Panoya ait benzersiz blok adı. blockName() farklı panoları aynı ada katlayabilir ('TP-1', 'TP 1', 'TP_1' → VC_PANO_TP_1);
 * ad başka bir panonun ön görünüşüne aitse _2, _3… soneki denenir. ownerOf(ad): undefined = blok yok, null = sahibi
 * bilinmiyor (yeniden kullanılır), 'pano' = sahibi olan pano.
 */
export function frontBlockName(panel, ownerOf = () => undefined) {
  const base = blockName(panel), me = String(panel ?? '');
  for (let i = 1; i < 1000; i++) {
    const n = i === 1 ? base : `${base}_${i}`;
    const o = ownerOf(n);
    if (o === undefined || o === null || o === me) return n;
  }
  return `${base}_${Date.now().toString(36).toUpperCase()}`;
}

/** Blok adı: VC_PANO_<pano> (yalnız A-Z 0-9 _) */
export function blockName(panel) {
  const tr = { Ç: 'C', Ğ: 'G', İ: 'I', Ö: 'O', Ş: 'S', Ü: 'U', ç: 'C', ğ: 'G', ı: 'I', ö: 'O', ş: 'S', ü: 'U' };
  return BLOCK_PREFIX + (String(panel || 'PANO').replace(/[ÇĞİÖŞÜçğıöşü]/g, (c) => tr[c]).toUpperCase().replace(/[^A-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'PANO');
}

/**
 * Ön görünüş varlıkları (blok yerel koordinatları; muhafaza sol alt köşesi = 0,0). k: mm → çizim birimi.
 * @returns {{entities, bbox:[x0,y0,x1,y1], legend}}
 */
export function frontViewEntities(A, { k = 1, th = 5, title = null } = {}) {
  const E = [];
  const P = (x, y) => ({ x: x * k, y: y * k, z: 0 });
  const line = (x1, y1, x2, y2, layer) => E.push({ type: 'LINE', layer, colorIndex: 256, startPoint: P(x1, y1), endPoint: P(x2, y2) });
  const rect = (x, y, w, h, layer, extra = {}) => E.push({ type: 'LWPOLYLINE', layer, colorIndex: 256, flag: 1, constantWidth: 0, vertices: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(([a, b]) => ({ x: a * k, y: b * k, bulge: 0 })), ...extra });
  const text = (s, x, y, h, layer, ha = 0, va = 0, rot = 0) => E.push({ type: 'TEXT', layer, colorIndex: 256, text: String(s), startPoint: P(x, y), endPoint: P(x, y), textHeight: h * k, rotation: rot, xScale: 1, halign: ha, valign: va });
  const { enc, layout } = A;
  const px = layout.plate.x0, py = layout.plate.y0;
  // gövde ve plaka
  rect(0, 0, enc.W, enc.H, LAYERS.frame);
  rect(px, py, layout.plate.W, layout.plate.H, LAYERS.frame);
  // kanallar (diş çizgileriyle)
  for (const d of layout.ducts) {
    rect(px + d.x, py + d.y, d.w, d.h, LAYERS.duct);
    const step = 25;
    if (d.orient === 'h') for (let x = d.x + step; x < d.x + d.w - 1; x += step) { line(px + x, py + d.y, px + x, py + d.y + d.h * 0.3, LAYERS.duct); line(px + x, py + d.y + d.h, px + x, py + d.y + d.h * 0.7, LAYERS.duct); }
    else for (let y = d.y + step; y < d.y + d.h - 1; y += step) { line(px + d.x, py + y, px + d.x + d.w * 0.3, py + y, LAYERS.duct); line(px + d.x + d.w, py + y, px + d.x + d.w * 0.7, py + y, LAYERS.duct); }
  }
  // raylar (35 mm bant)
  for (const r of layout.rails) {
    if (r.kind !== 'rail') { rect(px + r.x0, py + r.y - r.h / 2, r.x1 - r.x0, r.h, LAYERS.rail, { lineType: 'DASHED' }); continue; }
    rect(px + r.x0, py + r.y - 17.5, r.x1 - r.x0, 35, LAYERS.rail);
    line(px + r.x0, py + r.y, px + r.x1, py + r.y, LAYERS.rail);
  }
  // cihazlar
  const legend = legendRows(A);
  const posOf = new Map(legend.filter((l) => l.key && !l.key.startsWith('X:')).map((l) => [l.key, l.pos]));
  const dth = Math.min(th * 0.7, 3.5);
  for (const p of A.pack.placed) {
    const x = px + p.x, y = py + p.y;
    rect(x, y, p.w, p.h, LAYERS.device);
    const no = posOf.get(p.key);
    if (p.w >= Math.min(dth * 1.6, 3.6)) text(p.tag, x + p.w / 2, y + p.h / 2, Math.min(dth, p.w * 0.55), LAYERS.device, 1, 2, p.w < p.h ? Math.PI / 2 : 0);
    if (no != null) text(String(no), x + p.w / 2, y + p.h + 1.5, Math.min(dth, 3), LAYERS.device, 1, 1);
  }
  // kapı cihazları (kesik çizgi: plakanın önünde, kapıda); konum zaten muhafaza koordinatındadır
  doorDevices(A).forEach(({ tag, x, y, w, h }, i) => {
    rect(x, y, w, h, LAYERS.device, { lineType: 'DASHED' });
    text(tag, x + w / 2, y + h / 2, Math.min(dth, w * 0.4), LAYERS.device, 1, 2);
    text(String(posOf.get(`d:${i}`)), x + w / 2, y + h + 1.5, Math.min(dth, 3), LAYERS.device, 1, 1);
  });
  // ölçüler (ilkel: uzatma çizgileri, ölçü çizgisi, eğik ok uçları, metin)
  const tick = (x, y) => line(x - 1.5, y - 1.5, x + 1.5, y + 1.5, LAYERS.dim);
  const dimH = (x1, x2, y0, yd, label) => { line(x1, y0, x1, yd - 3, LAYERS.dim); line(x2, y0, x2, yd - 3, LAYERS.dim); line(x1 - 3, yd, x2 + 3, yd, LAYERS.dim); tick(x1, yd); tick(x2, yd); text(label, (x1 + x2) / 2, yd + 2, th * 0.8, LAYERS.dim, 1, 1); };
  const dimV = (y1, y2, x0, xd, label) => {
    const dir = xd >= x0 ? 1 : -1;
    line(x0, y1, xd + 3 * dir, y1, LAYERS.dim); line(x0, y2, xd + 3 * dir, y2, LAYERS.dim); line(xd, y1 - 3, xd, y2 + 3, LAYERS.dim);
    tick(xd, y1); tick(xd, y2); text(label, xd - 2, (y1 + y2) / 2, th * 0.8, LAYERS.dim, 1, 0, Math.PI / 2);
  };
  dimH(0, enc.W, 0, -12 - th, `${fmtNOut(enc.W, 0)}`);
  dimV(0, enc.H, 0, -12 - th, `${fmtNOut(enc.H, 0)}`);
  // ray aralıkları (sağda zincir ölçü)
  const ys = [0, ...layout.rails.map((r) => py + r.y).sort((a, b) => a - b), enc.H];
  for (let i = 0; i < ys.length - 1; i++) dimV(ys[i], ys[i + 1], enc.W, enc.W + 12 + th, fmtNOut(ys[i + 1] - ys[i], 0));
  text(`D = ${fmtNOut(enc.D, 0)} mm`, enc.W, -12 - th * 3, th * 0.8, LAYERS.dim, 2, 0);
  // başlık
  const R = A.rating;
  const t1 = title || tOut('{name} ÖN GÖRÜNÜŞ', { name: A.pn?.name || 'PANO' });
  text(t1, 0, enc.H + th * 3.2, th * 1.4, LAYERS.legend);
  const sub = [tOut('Muhafaza {w}×{h}×{d} mm', { w: enc.W, h: enc.H, d: enc.D }), R?.IP?.ok ? R.IP.code : null, R?.IK?.ok ? R.IK.code : null, R?.form ? `Form ${R.form}` : null, R?.InA ? `InA ${fmtNOut(R.InA, 0)} A` : null].filter(Boolean).join('  ·  ');
  text(sub, 0, enc.H + th * 1.4, th * 0.8, LAYERS.legend);
  // lejant tablosu
  const lx = enc.W + 40 + th * 4, rh = th * 1.6;
  const cols = [[0, tcOut('pano', 'Poz'), 12], [12, 'DT', 32], [44, tOut('Açıklama'), 110], [154, tcOut('pano', 'Modül'), 18], [172, tOut('Adet'), 16]];
  const tw = 188;
  let ly = enc.H;
  text(tOut('LEJANT'), lx, ly + th * 0.6, th, LAYERS.legend);
  const hdr = () => { rect(lx, ly - rh, tw, rh, LAYERS.legend); for (const [cx, t] of cols) text(t, lx + cx + 1.5, ly - rh / 2, th * 0.7, LAYERS.legend, 0, 2); ly -= rh; };
  hdr();
  for (const r of legend) {
    rect(lx, ly - rh, tw, rh, LAYERS.legend);
    const vals = [r.pos, r.tag, r.label.length > 48 ? r.label.slice(0, 47) + '…' : r.label, r.modules ?? '', r.qty];
    cols.forEach(([cx], i) => text(String(vals[i]), lx + cx + 1.5, ly - rh / 2, th * 0.6, LAYERS.legend, 0, 2));
    ly -= rh;
  }
  for (const [cx] of cols.slice(1)) line(lx + cx, enc.H - rh, lx + cx, ly, LAYERS.legend);
  // özet satırları
  ly -= th;
  const sum = summaryLines(A);
  for (const s of sum) { text(s, lx, ly, th * 0.65, LAYERS.legend); ly -= th * 1.1; }
  const bbox = [(-12 - th * 3) * k, Math.min(-12 - th * 4, ly) * k, (lx + tw) * k, (enc.H + th * 5) * k];
  return { entities: E, bbox, legend };
}

/** Özet metin satırları (çizim, rapor ve arayüz için ortak) */
export function summaryLines(A) {
  const out = [];
  const R = A.rating;
  const u = A.pack.use.filter((x) => x.kind === 'rail' && x.role !== 'X');
  out.push(tOut('Raylar: {n} × {len} mm; doluluk {fill}; yedek %{spare}', { n: u.length, len: fmtNOut(u[0]?.len ?? 0, 0), fill: u.map((x) => '%' + fmtNOut(x.ratio * 100, 0)).join(' / ') || '—', spare: fmtNOut(A.pack.spare * 100, 0) }));
  const worst = [...A.fill].sort((a, b) => b.fill - a.fill)[0];
  if (worst) out.push(tOut('En dolu kanal {id}: %{fill} ({n} iletken)', { id: worst.id, fill: fmtNOut(worst.fill * 100, 0), n: worst.n }));
  if (R?.InA) out.push(`Σ Inc·RDF = ${fmtNOut(R.sumMax, 1)} A ${R.okInA == null ? '?' : R.okInA ? '≤' : '>'} InA = ${fmtNOut(R.InA, 0)} A (RDF ${fmtNOut(R.rdfDist, 2)})`);
  if (R?.IkA) out.push(`Ik3 ${R.ikMin ? '≥' : R.ikTop ? '≤' : '='} ${fmtNOut(R.IkA, 2)} kA${R.Icw ? `, Icw = ${fmtNOut(R.Icw, 1)} kA` : ''}${R.ip ? `, ip ≈ ${fmtNOut(R.ip, 1)} kA` : ''}${R.Ipk ? `, Ipk = ${fmtNOut(R.Ipk, 1)} kA` : ''}`);
  else if (R?.IkLow) out.push(tOut('Kısa devre dayanımı: {v}', { v: R.okIcw === false || R.okIcc === false ? tOut('UYGUN DEĞİL') : tOut('KONTROL EDİLEMEDİ') }) + ` — Ik3 ?, Ik ≥ U0/Ze = ${fmtNOut(R.IkLow, 2)} kA${R.Icw ? `, Icw = ${fmtNOut(R.Icw, 1)} kA` : ''}${R.Icc ? `, Icc = ${fmtNOut(R.Icc, 1)} kA` : ''}`);
  if (A.thermal?.ok) out.push(tOut('IEC TR 60890: P = {p} W, T({level}h) = {tdev} °C (sınır {tlim} °C)', { p: fmtNOut(A.thermal.r.P, 0), level: A.thermal.r.level.replace('.', decimalSep(getOutLang())), tdev: fmtNOut(A.thermal.r.Tdev, 1), tlim: fmtNOut(A.thermal.r.Tlim, 0) }) + (A.thermal.r.okDev == null ? ` — ${tOut('KONTROL EDİLEMEDİ')}` : airOnlyText(A.thermal.r)));
  return out;
}

/** Ön görünüş SVG önizlemesi (arayüz; yalnız sayısal veri) */
export function frontViewSvg(A, { width = 360, theme = 'auto' } = {}) {
  const { enc, layout } = A;
  const pad = 10, s = (width - 2 * pad) / enc.W, H = enc.H * s + 2 * pad;
  const X = (x) => pad + x * s, Y = (y) => pad + (enc.H - y) * s;
  const stroke = theme === 'light' ? '#222' : 'currentColor';
  const px = layout.plate.x0, py = layout.plate.y0;
  const R = (x, y, w, h, st, fill = 'none') => `<rect x="${X(x).toFixed(1)}" y="${Y(y + h).toFixed(1)}" width="${(w * s).toFixed(1)}" height="${(h * s).toFixed(1)}" fill="${fill}" stroke="${st}" stroke-width="1"/>`;
  const bad = new Set(A.clashes.filter((c) => c.code !== 'ACIKLIK').flatMap((c) => [c.a, c.b]));
  let o = `<svg viewBox="0 0 ${width} ${H.toFixed(0)}" width="${width}" height="${H.toFixed(0)}" role="img" aria-label="${t('Pano ön görünüşü')}">`;
  o += R(0, 0, enc.W, enc.H, stroke) + R(px, py, layout.plate.W, layout.plate.H, stroke);
  for (const d of layout.ducts) { const f = A.fill.find((x) => x.id === d.id); const c = f?.status === 'over' ? '#c0392b' : f?.status === 'warn' ? '#c98a00' : '#7f7fff'; o += R(px + d.x, py + d.y, d.w, d.h, c, c + '22'); }
  for (const r of layout.rails) o += r.kind === 'rail' ? R(px + r.x0, py + r.y - 17.5, r.x1 - r.x0, 35, '#888', '#8882') : R(px + r.x0, py + r.y - r.h / 2, r.x1 - r.x0, r.h, '#888');
  for (const p of A.pack.placed) o += R(px + p.x, py + p.y, p.w, p.h, bad.has(p.key) ? '#c0392b' : p.role === 'X' ? '#2e9d57' : '#d4a017', bad.has(p.key) ? '#c0392b44' : '#d4a01722');
  for (const d of doorDevices(A)) o += R(d.x, d.y, d.w, d.h, '#b0562f');
  return o + '</svg>';
}

// ---------------------------------------------------------------- kural paketi (src/rules.js)

/**
 * Kural paketi: getter(pn) → {cab, lookup?, enclosures?, thermalSt?} | null. Durumu olmayan panolar denetlenmez.
 * Bir değerlendirmede aynı pano için analiz bir kez yapılır (res nesnesine bağlı önbellek).
 */
export function cabinetRulePack(getter) {
  const cache = new WeakMap();
  const run = (t, ctx) => {
    if (!t?.pn || !t.res) return null;
    if (cache.has(t.res)) return cache.get(t.res);
    let a = null;
    try { const g = getter(t.pn, ctx); a = g?.cab ? analyzeCabinet({ pn: t.pn, res: t.res, ...g }) : null; } catch { a = null; }
    cache.set(t.res, a);
    return a;
  };
  return {
    id: 'cabinet', name: t('Pano yerleşimi ve IEC 61439'), version: '1', source: 'cabinet',
    desc: t('Ray dizme, çakışma, kanal doluluğu, derinlik, InA/RDF, Icw/Ipk, ısıl (IEC TR 60890), iç ayırma biçimi, IP/IK'),
    rules: Object.entries(FINDING_CODES).map(([code, d]) => ({
      code, scope: 'panel', severity: d.severity, clause: d.clause, fix: d.fix, fixCmd: 'PANOYERLESIM',
      check: (t, ctx) => {
        const a = run(t, ctx);
        if (!a) return null;
        const list = a.findings.filter((f) => f.code === code);
        return list.length ? list.map((f, i) => ({ message: `${t.pn.name}: ${f.message}`, severity: f.severity, clause: f.clause, fix: f.fix, data: f.data, ...(i ? { key: `#${i + 1}` } : {}) })) : null;
      },
    })),
  };
}

// ---------------------------------------------------------------- d3b/vwire: uç konumu ve kanal geometrisi API'si
// Sanal kablolama (src/cabinet/vwire.js, SANALKABLO) için salt okuma yardımcıları. Mevcut yerleşim davranışını değiştirmez.
// Koordinatlar plaka koordinatlarıdır (mm; plaka sol alt köşesi 0,0; y yukarı); z montaj yüzeyinden (plaka) yüksekliktir.

/** Uç konumu kuralları: kenardan içeri pay (mm) ve uç yüksekliği oranı (z = ray yüksekliği + oran · cihaz derinliği) — TİPİK kabul */
export const PIN_RULE = { inset: 6, zRatio: 0.6 };
export const PIN_REFS = t('IEC 60947-1 Ek L (uç işaretleme: tek numaralı uç besleme, çift numaralı uç çıkış; bobin A1/A2) ve IEC 60445 (uç ve iletken tanıtımı)');

/**
 * Kanal geometrisi: yerleşimdeki her kanal için dikdörtgen + orta çizgi (güzergâh ekseni).
 * @returns {[{id, orient:'h'|'v', x, y, w, h, x0, y0, x1, y1, width, depth, area, ductId, below, side}]}
 *   (x0,y0)–(x1,y1): orta çizgi; width: plakadaki görünür genişlik; depth: kanal yüksekliği (plakadan, z yönünde)
 */
export function ductGeometry(layout) {
  return (layout?.ducts || []).map((d) => {
    const hz = d.orient === 'h';
    const c = hz ? d.y + d.h / 2 : d.x + d.w / 2;
    return {
      id: d.id, orient: hz ? 'h' : 'v', x: d.x, y: d.y, w: d.w, h: d.h,
      x0: hz ? d.x : c, y0: hz ? c : d.y, x1: hz ? d.x + d.w : c, y1: hz ? c : d.y + d.h,
      width: hz ? d.h : d.w, depth: pos(d.duct?.h) ?? 60, area: d.duct?.area ?? null, ductId: d.duct?.id ?? null,
      below: d.below ?? null, side: d.side || null,
    };
  });
}

/**
 * Uç adından cihaz yüzü: 't' (üst, besleme), 'b' (alt, çıkış) ya da null (bilinmiyor → en yakın kanal).
 * Kural (IEC 60947-1 Ek L): son hanesi tek olan sayısal uç üstte (1, 3, 5, 13, 21, 95), çift olan altta (2, 4, 6, 14, 22, 96);
 * A1 / X1 / L… üstte, A2 / X2 / T… / U V W altta; N üstte, N' altta.
 */
export function pinSide(name) {
  const s = String(name ?? '').trim().toUpperCase();
  if (!s) return null;
  if (/^\d+$/.test(s)) return (+s.slice(-1)) % 2 ? 't' : 'b';
  if (/^[AX]1$/.test(s) || /^L\d*$/.test(s) || s === 'N' || /^L[+-]$/.test(s)) return 't';
  if (/^[AX]2$/.test(s) || /^T\d+$/.test(s) || /^[UVW]\d?$/.test(s) || s === "N'" || s === 'N2') return 'b';
  return null;
}

/** Cihazın kutup sayısı (yerleşim öğesi): poles → modül sayısı → 1 */
export function poleCount(p) {
  const n = Math.round(num(p?.poles, 0));
  if (n > 0) return n;
  const m = Math.round(num(p?.modules, 0));
  return m > 0 ? m : 1;
}

/**
 * Yerleşen cihazın ucunun plaka koordinatı.
 * Öncelik: (1) öğe üzerinde açık uç tablosu p.pins[ad] = {x, y, z?, side?} (plaka koordinatı);
 *          (2) katalog kaydı rec.mech.terminals: [{name|n, x, y, z?, side?}] — x, y cihaz sol alt köşesinden (mm),
 *              z montaj yüzeyinden (ray cihazında ray üstünden);
 *          (3) kural: kutup sırası ve yüz (pinSide) — x = cihaz solu + (kutup − ½)·G/kutup, y = üst/alt kenardan PIN_RULE.inset içeride.
 * @returns {{name, x, y, z, side:'t'|'b'|null, src:'öğe'|'katalog'|'kural'}}
 */
export function terminalPosition(p, name, { rec = null, railH = 7.5, inset = PIN_RULE.inset, zRatio = PIN_RULE.zRatio } = {}) {
  const nm = String(name ?? '').trim();
  const rail = p?.mount !== 'plate';
  const base = rail ? num(railH, 7.5) : 0;
  const zDef = base + num(p?.d, DIN_D) * num(zRatio, PIN_RULE.zRatio);
  const own = p?.pins && typeof p.pins === 'object' ? p.pins[nm] : null;
  if (own && isFinite(+own.x) && isFinite(+own.y)) {
    return { name: nm, x: +own.x, y: +own.y, z: isFinite(+own.z) ? +own.z : zDef, side: own.side === 't' || own.side === 'b' ? own.side : pinSide(nm), src: 'öğe' };
  }
  const list = Array.isArray(rec?.mech?.terminals) ? rec.mech.terminals : [];
  const t = list.find((x) => String(x?.name ?? x?.n ?? '').trim().toUpperCase() === nm.toUpperCase());
  if (t && isFinite(+t.x) && isFinite(+t.y)) {
    return { name: nm, x: p.x + +t.x, y: p.y + +t.y, z: isFinite(+t.z) ? base + +t.z : zDef, side: t.side === 't' || t.side === 'b' ? t.side : pinSide(nm), src: 'katalog' };
  }
  const side = pinSide(nm);
  const P = poleCount(p);
  const w = num(p?.w, 17.5), h = num(p?.h, DIN_H);
  let k = null; // kutup sırası (1…P)
  const u = nm.toUpperCase();
  if (/^\d+$/.test(u)) { const n = +u; if (n >= 1 && n <= 2 * P) k = Math.ceil(n / 2); }
  else if (/^[LTUVW]\d$/.test(u)) { const n = +u.slice(1); if (n >= 1 && n <= P) k = n; }
  else if (u === 'N' || u === "N'" || u === 'N2') k = P;
  const x = k ? p.x + (k - 0.5) * w / P : p.x + w / 2;
  const ins = Math.min(num(inset, PIN_RULE.inset), h / 2);
  const y = side === 'b' ? p.y + ins : side === 't' ? p.y + h - ins : p.y + h / 2;
  return { name: nm, x, y, z: zDef, side, src: 'kural' };
}

/** Plaka → ön görünüş (muhafaza sol alt köşesi 0,0) ötelemesi */
export function plateOrigin(A) {
  const P = A?.layout?.plate || {};
  return { x: num(P.x0, 0), y: num(P.y0, 0) };
}
