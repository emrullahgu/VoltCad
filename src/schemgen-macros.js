// SEMAURET yerleşik şema makroları (DOL, yıldız / üçgen, frekans dönüştürücü, besleme) — saf mantık, DOM yok.
// Üretici: src/schemgen.js · Arayüz: src/ext/schemgen.js · Belge: docs/features/schemgen.md · Biçim: docs/formats/vmac.md
//
// Makrolar VoltCAD'in kendi kurgusal çizimleridir (üretici makrosu, kütüphanesi, katalog verisi ya da standart grafiği
// içermez). Çizimler src/macros.js captureMacro ile "kaydedilir" (SEMAMAKROKAYDET ile aynı yol), böylece .vmac biçiminin
// tüm kuralları (DT yer tutucuları, bağlantı noktaları, başvuru ağı) geçerlidir; kullanıcı bunları .vmac olarak dışa
// aktarıp değiştirebilir, kural tablosunda kendi makrosunu adıyla gösterebilir.
//
// Sayfa sütunu düzeni (bütün yerleşik makrolar; taban noktası = sütunun sol kenarı, L1 barası yüksekliği):
//   Baralar taban noktasına göre: L1 0, L2 −5, L3 −10, N −15, PE −20 (mm, kâğıt birimi). Güç devresinin baraya inen
//   telleri (L1 x=10/11, L2 x=17, L3 x=24/23) ve kumanda devresinin L1 / N bağlantıları baraya T bağlantısıyla değer
//   (schemnet: tel ucu başka telin parçası üzerindeyse bağlantıdır; yalnız kesişme bağlantı değildir).
//   Sembol boyu 10 (uçlar ±5); frekans dönüştürücü 17,5 (girişleri baraya inen tellerle hizalı).
// Uç numaraları IEC 60947-1 Ek L alışkanlığıdır (ana kontak 1-2 / 3-4 / 5-6, bobin A1-A2, yardımcı kontakta ilk hane sıra
// no, ikinci hane işlev; gecikmeli kontaklarda 5-6 / 7-8 işlev haneleri IEC 60947-5-1 alışkanlığı) — baskıya göre
// doğrulanmalı, BN özniteliğiyle değiştirilebilir. Sınıf harfleri IEC 81346-2 (F koruma, Q güç anahtarlama, K kumanda
// rölesi, T dönüştürücü, M motor, S buton, H lamba, X klemens) proje kabulüdür.
import { CadDocument } from './document.js';
import { SCHEM_SYMBOLS, SCHEM_AUX_SYMBOLS, ensureSymbolBlock } from './symbols.js';
import { ensureData, setSheet } from './projstruct.js';
import { setAttr, ATTR_PLACE, BN_TAG } from './devices.js';
import { captureMacro } from './macros.js';
import { ensurePotBlock, potDefEntity } from './schemnet.js';
import { tOut, N_, getOutLang } from './i18n.js';

/** Bara yükseklikleri (taban noktasına göre, mm) */
export const BUS = Object.freeze({ L1: 0, L2: -5, L3: -10, N: -15, PE: -20 });
export const BUS_NAMES = Object.freeze(['L1', 'L2', 'L3', 'N', 'PE']);
/** Bara potansiyel türleri (schemnet POT_TYPES) */
export const BUS_TYPES = Object.freeze({ L1: 'L', L2: 'L', L3: 'L', N: 'N', PE: 'PE' });
export const SG_CATEGORY = 'SEMAURET';
// Ad, açıklama, kaynak ve parametre etiketleri sabit Türkçe kaynaktır (N_): makro adı kimliktir (.vcad
// md.vcSchemgen, kural / devre makro eşlemesi); gösterimde t() ile çevrilir. Çizime yazılan metin tOut() ile.
export const SG_SOURCE = N_('VoltCAD SEMAURET yerleşik makrosu (kurgusal; üretici / standart grafiği ya da verisi içermez)');
const CREATED = '2026-12-12T00:00:00.000Z';
const S = 10;
const LAYER = 'E-KUMANDA';

/** Makro parametreleri (SEMAURET devre listesinden doldurulur) */
const PARAMS = [
  { key: 'BASLIK', label: N_('Devre (pano / no / açıklama)'), default: '' },
  { key: 'P', label: N_('Güç'), default: '' },
  { key: 'IN', label: N_('Anma akımı'), default: '' },
];

/**
 * Öznitelik yerleri: DT sağ üstte, uç no sağ altta, aradaki satır yan kutbun çapraz referansınındır (CREF, ATTR_PLACE); 6 mm aralıklı
 * kutuplarda da yazılar üst üste gelmez. KONTAKLAR görünmez.
 */
const PLACE = { ...ATTR_PLACE, DT: { local: [0.3, 0.3], halign: 0, valign: 2, height: 0.16 }, [BN_TAG]: { ...ATTR_PLACE[BN_TAG], local: [0.3, -0.3] } };

/** Yan yana dizilen kutup ve klemensler: DT sembole bitişik yazılır, yandaki tele değmez */
export const POLES = new Set(['VC_KESICI_KUTUP', 'VC_KONTAK_GUC', 'VC_KLEMENS']);
const POLE_DT = { ...PLACE.DT, local: [0.1, 0.3] };

/** Çizim kurucu: A3 sayfa P1, (ox, oy) kökünden göreli koordinatlar; baralar seçilmez (bağlantı noktası adları için) */
function sheet(ox, oy, width) {
  const doc = new CadDocument();
  for (const s of [...SCHEM_SYMBOLS, ...SCHEM_AUX_SYMBOLS]) ensureSymbolBlock(doc, s.name);
  ensurePotBlock(doc);
  doc.layouts.push({ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [], entities: [] });
  setSheet(ensureData(doc), 'P1', { pageNo: '1', grid: { cols: 8, rows: 6 } });
  const pd = doc.paperDoc(doc.layouts[0]);
  const bus = [];
  for (const n of BUS_NAMES) {
    const y = oy + BUS[n];
    bus.push(potDefEntity(ox - 6, y, n, BUS_TYPES[n], S, setAttr));
    bus.push({ type: 'LINE', layer: LAYER, colorIndex: 256, startPoint: { x: ox - 6, y, z: 0 }, endPoint: { x: ox + width + 6, y, z: 0 } });
  }
  pd.addEntities('bara', bus);
  return { doc, pd };
}
function drawer(pd, ox, oy) {
  const ids = [];
  const add = (e) => { const [id] = pd.addEntities('makro', [e]); ids.push(id); return id; };
  const P = (x, y) => ({ x: ox + x, y: oy + y, z: 0 });
  const api = {
    ids,
    sym(name, x, y, attrs = {}, extra = {}) {
      const sc = extra.scale || S;
      const e = { type: 'INSERT', layer: LAYER, colorIndex: 256, name, insertionPoint: P(x, y), xScale: sc, yScale: sc, rotation: extra.rotation || 0 };
      for (const [k, v] of Object.entries(attrs)) setAttr(e, k, v, extra.place?.[k] || (k === 'DT' && POLES.has(name) ? POLE_DT : PLACE[k]));
      return add(e);
    },
    wire(...pts) {
      if (pts.length === 2) return add({ type: 'LINE', layer: LAYER, colorIndex: 256, startPoint: P(...pts[0]), endPoint: P(...pts[1]) });
      return add({ type: 'LWPOLYLINE', layer: LAYER, colorIndex: 256, flag: 0, vertices: pts.map(([x, y]) => ({ ...P(x, y), bulge: 0 })) });
    },
    text(s, x, y, h = 2.5) { return add({ type: 'TEXT', layer: LAYER, colorIndex: 256, text: s, startPoint: P(x, y), endPoint: P(x, y), textHeight: h, rotation: 0 }); },
  };
  return api;
}

/** Güç girişi: baradan inen üç tel + 3 kutuplu koruma şalteri (kutuplar + açtırma elemanı) */
function protectedFeed(d, cap, xs = [10, 17, 24], trip = 34, tripY = -40) {
  d.wire([xs[0], BUS.L1], [xs[0], -35]);
  d.wire([xs[1], BUS.L2], [xs[1], -35]);
  d.wire([xs[2], BUS.L3], [xs[2], -35]);
  ['1-2', '3-4', '5-6'].forEach((bn, i) => d.sym('VC_KESICI_KUTUP', xs[i], -40, { DT: '-F1', BN: bn }));
  d.sym('VC_KORUMA_TETIK', trip, tripY, { DT: '-F1', KONTAKLAR: cap });
}
/** Kumanda: L1 → koruma yardımcı kontağı → durdur → başlat ∥ mühürleme (x, x+10) — alt uç y = −70 */
function startStop(d, x, seal) {
  d.wire([x, BUS.L1], [x, -30]);
  d.sym('VC_KONTAK_NO', x, -35, { DT: '-F1', BN: '13-14' });
  d.wire([x, -40], [x, -45]);
  d.sym('VC_BUTON_NC', x, -50, { DT: '-S1', BN: '11-12' });
  d.wire([x, -55], [x, -60]);
  d.sym('VC_BUTON_NO', x, -65, { DT: '-S2', BN: '13-14' });
  d.sym('VC_KONTAK_NO', x + 10, -65, { DT: seal, BN: '13-14' });
  d.wire([x, -57.5], [x + 10, -57.5], [x + 10, -60]);
  d.wire([x + 10, -70], [x + 10, -72.5], [x, -72.5]);
}
/** Motor bağlantısı: üç tel (x 10 / 17 / 24) → motor uçları (15 / 17 / 19) */
function motorLeads(d, yTop, yJog, yMotor) {
  d.wire([10, yTop], [10, yJog], [15, yJog], [15, yMotor + 5]);
  d.wire([17, yTop], [17, yMotor + 5]);
  d.wire([24, yTop], [24, yJog], [19, yJog], [19, yMotor + 5]);
  d.sym('VC_MOTOR_SEMA', 17, yMotor, { DT: '-M1' });
}
function capture(doc, pd, d, ox, oy, o) {
  const { macro, warnings } = captureMacro(doc, pd, d.ids, {
    base: { x: ox, y: oy }, name: o.name, desc: o.desc, category: SG_CATEGORY, source: SG_SOURCE, now: CREATED,
    variant: { key: 'A', label: N_('Çok hatlı (güç + kumanda)') }, params: o.params || PARAMS,
  });
  if (warnings.length) throw new Error(`${o.name}: ${warnings.join('; ')}`);
  macro.sg = { start: o.start, cols: o.cols };
  return macro;
}

/** Doğrudan yol verme (DOL): koruma şalteri -F + kontaktör -Q + motor -M; kumanda başlat / durdur + mühürleme */
export function buildDol() {
  const ox = 60, oy = 270;
  const { doc, pd } = sheet(ox, oy, 80);
  const d = drawer(pd, ox, oy);
  protectedFeed(d, '3P+1NO');
  d.wire([10, -45], [10, -55]); d.wire([17, -45], [17, -55]); d.wire([24, -45], [24, -55]);
  ['1-2', '3-4', '5-6'].forEach((bn, i) => d.sym('VC_KONTAK_GUC', [10, 17, 24][i], -60, { DT: '-Q1', BN: bn }));
  motorLeads(d, -65, -77, -90);
  startStop(d, 56, '-Q1');
  d.wire([56, -70], [56, -75]);
  d.sym('VC_BOBIN', 56, -80, { DT: '-Q1', BN: 'A1-A2', KONTAKLAR: '3P+1NO' });
  d.wire([56, -85], [76, -85], [76, BUS.N]);
  d.text('{$BASLIK}', 1, -104, 3); // bobinin altındaki kontak görüntüsü (4 satır) y = −99,8'de biter
  d.text(tOut('Doğrudan yol verme · {$P} · {$IN}'), 1, -109);
  return capture(doc, pd, d, ox, oy, { name: N_('SEMAURET DOL yol verme'), start: 'dol', desc: N_('Motor koruma şalteri, kontaktör ve motor; başlat / durdur butonları ve mühürleme kontağı (VoltCAD jenerik örnek).') });
}

/** Yıldız / üçgen yol verme: -F, hat -Q1, yıldız -Q2, üçgen -Q3, zaman rölesi -K1, karşılıklı kilitleme */
export function buildStarDelta() {
  const ox = 60, oy = 270;
  const { doc, pd } = sheet(ox, oy, 125);
  const d = drawer(pd, ox, oy);
  protectedFeed(d, '3P+1NO');
  d.wire([10, -45], [10, -55]); d.wire([17, -45], [17, -55]); d.wire([24, -45], [24, -55]);
  ['1-2', '3-4', '5-6'].forEach((bn, i) => d.sym('VC_KONTAK_GUC', [10, 17, 24][i], -60, { DT: '-Q1', BN: bn }));
  motorLeads(d, -65, -87, -100);
  // üçgen kolu: hat kontaktörü çıkışından (U1 / V1 / W1) → -Q3 → W2 / U2 / V2
  d.wire([10, -70], [40, -70], [40, -75]);
  d.wire([17, -72], [47, -72], [47, -75]);
  d.wire([24, -74], [54, -74], [54, -75]);
  ['1-2', '3-4', '5-6'].forEach((bn, i) => d.sym('VC_KONTAK_GUC', [40, 47, 54][i], -80, { DT: '-Q3', BN: bn }));
  for (const x of [40, 47, 54]) d.wire([x, -85], [x, -95]);
  [['W2', 40], ['U2', 47], ['V2', 54]].forEach(([bn, x]) => d.sym('VC_KLEMENS', x, -100, { DT: '-M1', BN: bn }));
  for (const x of [40, 47, 54]) d.wire([x, -105], [x, -115]);
  // yıldız kolu: -Q2 alt uçları yıldız noktasında birleşir
  ['1-2', '3-4', '5-6'].forEach((bn, i) => d.sym('VC_KONTAK_GUC', [40, 47, 54][i], -120, { DT: '-Q2', BN: bn }));
  d.wire([40, -125], [40, -130], [54, -130], [54, -125]);
  d.wire([47, -125], [47, -130]);
  // kumanda
  startStop(d, 64, '-Q1');
  d.wire([64, -70], [64, -115]);
  d.sym('VC_BOBIN', 64, -120, { DT: '-Q1', BN: 'A1-A2', KONTAKLAR: '3P+1NO' });
  d.wire([64, -80], [112, -80]);
  d.wire([80, -80], [80, -115]);
  d.sym('VC_BOBIN', 80, -120, { DT: '-K1', BN: 'A1-A2', KONTAKLAR: '1NO+1NC' });
  // yıldız: K1 gecikmeli açan → Q3 kilitleme → Q2 bobini
  d.wire([96, -80], [96, -85]);
  d.sym('VC_KONTAK_NC_GEC', 96, -90, { DT: '-K1', BN: '15-16' });
  d.wire([96, -95], [96, -100]);
  d.sym('VC_KONTAK_NC', 96, -105, { DT: '-Q3', BN: '21-22' });
  d.wire([96, -110], [96, -115]);
  d.sym('VC_BOBIN', 96, -120, { DT: '-Q2', BN: 'A1-A2', KONTAKLAR: '3P+1NC' });
  // üçgen: K1 gecikmeli kapayan → Q2 kilitleme → Q3 bobini
  d.wire([112, -80], [112, -85]);
  d.sym('VC_KONTAK_NO_GEC', 112, -90, { DT: '-K1', BN: '17-18' });
  d.wire([112, -95], [112, -100]);
  d.sym('VC_KONTAK_NC', 112, -105, { DT: '-Q2', BN: '21-22' });
  d.wire([112, -110], [112, -115]);
  d.sym('VC_BOBIN', 112, -120, { DT: '-Q3', BN: 'A1-A2', KONTAKLAR: '3P+1NC' });
  d.wire([64, -125], [124, -125], [124, BUS.N]);
  d.text('{$BASLIK}', 1, -144, 3); // kontak görüntüleri y = −139,8'de biter
  d.text(tOut('Yıldız / üçgen yol verme · {$P} · {$IN}'), 1, -149);
  return capture(doc, pd, d, ox, oy, { name: N_('SEMAURET Y/D yol verme'), start: 'yd', desc: N_('Koruma şalteri, hat / yıldız / üçgen kontaktörleri, zaman rölesi ve karşılıklı kilitleme (VoltCAD jenerik örnek).') });
}

/** Frekans dönüştürücü ile sürme: -F, -T sürücü, -M; kumanda rölesi -K1 (mühürleme, sürücünün çalıştırma girişi, çalışıyor lambası -P1) */
export function buildVfd() {
  const ox = 60, oy = 270;
  const { doc, pd } = sheet(ox, oy, 82);
  const d = drawer(pd, ox, oy);
  protectedFeed(d, '3P+1NO');
  const vs = 17.5, vy = -62;
  d.wire([10, -45], [10, vy + vs / 2]); d.wire([17, -45], [17, vy + vs / 2]); d.wire([24, -45], [24, vy + vs / 2]);
  d.sym('VC_FREKANS_DONUSTURUCU', 17, vy, { DT: '-T1' }, { scale: vs, place: { DT: { ...PLACE.DT, local: [0.54, 0.22], height: 0.16 * S / vs } } });
  motorLeads(d, vy - vs / 2, -78, -90);
  startStop(d, 56, '-K1');
  d.wire([56, -70], [56, -75]);
  d.sym('VC_BOBIN', 56, -80, { DT: '-K1', BN: 'A1-A2', KONTAKLAR: '3NO' });
  d.wire([56, -85], [82, -85], [82, BUS.N]);
  d.wire([74, BUS.L1], [74, -45]);
  d.sym('VC_KONTAK_NO', 74, -50, { DT: '-K1', BN: '23-24' });
  d.wire([74, -55], [74, -65]);
  d.sym('VC_LAMBA', 74, -70, { DT: '-P1', BN: 'X1-X2' });
  d.wire([74, -75], [74, -85]);
  // sürücünün çalıştırma girişi: -T1 kumanda gerilimi ucu (24V) → -K1 33-34 → -T1 çalıştırma / izin girişi (DI1)
  // (üstü -F1 kontak görüntüsünün, y = −57,8, altından başlar)
  d.sym('VC_KLEMENS', 42, -65, { DT: '-T1', BN: '24V' });
  d.wire([42, -70], [42, -75]);
  d.sym('VC_KONTAK_NO', 42, -80, { DT: '-K1', BN: '33-34' });
  d.wire([42, -85], [42, -90]);
  d.sym('VC_KLEMENS', 42, -95, { DT: '-T1', BN: 'DI1' });
  d.text('{$BASLIK}', 1, -110, 3);
  d.text(tOut('Frekans dönüştürücü · {$P} · {$IN}'), 1, -115);
  return capture(doc, pd, d, ox, oy, { name: N_('SEMAURET Frekans dönüştürücü'), start: 'vfd', desc: N_('Koruma şalteri, frekans dönüştürücü ve motor; çalıştırma rölesi (sürücünün çalıştırma girişini sürer) ve çalışıyor lambası (VoltCAD jenerik örnek).') });
}

/** Besleme devresinde açtırma elemanının kutba göre yeri: kutu ve kontak görüntüsü sayfa çerçevesi ile ilk kutup (x 12) arasına, kutbun başvuru yazısının üstüne ve altına sığar */
const TRIP = Object.freeze({ x: 3.3, y: 3.2 });
/** Besleme / genel devre: 3 kutuplu koruma şalteri + çıkış klemensleri (L1 L2 L3 N PE) */
export function buildFeeder() {
  const ox = 60, oy = 270;
  const { doc, pd } = sheet(ox, oy, 36);
  const d = drawer(pd, ox, oy);
  protectedFeed(d, '3P', [12, 18, 24], TRIP.x, -40 + TRIP.y);
  d.wire([30, BUS.N], [30, -55]);
  d.wire([36, BUS.PE], [36, -55]);
  for (const x of [12, 18, 24]) d.wire([x, -45], [x, -55]);
  [12, 18, 24, 30, 36].forEach((x, i) => d.sym('VC_KLEMENS', x, -60, { DT: '-X1', BN: String(i + 1) }));
  d.text('{$BASLIK}', 1, -75, 3);
  d.text(tOut('Besleme · {$P} · {$KABLO}'), 1, -80);
  return capture(doc, pd, d, ox, oy, {
    name: N_('SEMAURET Besleme'), start: 'feeder', desc: N_('Koruma şalteri ve çıkış klemensleri (L1 L2 L3 N PE) — aydınlatma, priz ve genel güç devreleri (VoltCAD jenerik örnek).'),
    params: [...PARAMS, { key: 'KABLO', label: N_('Kablo'), default: '' }],
  });
}

/**
 * Besleme devresinin faz ve kaçak akım düzeni: tek fazda 1 kutuplu koruma + L / N / PE klemensleri, KAK'lı devrede koruma
 * şalterinin önünde kaçak akım koruma şalteri (kutupları + IΔ açtırma elemanı; N kutbu dahil). Üç fazlı ve KAK'sız düzen buildFeeder'dır.
 * rcbo: tek cihaz (kaçak akım korumalı otomat) — N kutbu ve iki açtırma elemanı aynı DT'de.
 * @param {{phase?: 'L1'|'L2'|'L3'|'3F', rcd?: boolean, rcbo?: boolean}} o
 */
export function buildFeederVariant({ phase = '3F', rcd: rcd0 = false, rcbo = false } = {}) {
  const rcd = rcd0 && !rcbo;
  const ox = 60, oy = 270;
  const one = phase !== '3F';
  const { doc, pd } = sheet(ox, oy, one ? 28 : 36);
  const d = drawer(pd, ox, oy);
  const lines = one ? [[phase, 14]] : [['L1', 12], ['L2', 18], ['L3', 24]];
  const xN = one ? 21 : 30, xPE = one ? 28 : 36;
  const yB = rcd ? -63 : -40; // koruma şalterinin merkezi
  if (rcd) {
    for (const [b, x] of lines) d.wire([x, BUS[b]], [x, -35]);
    d.wire([xN, BUS.N], [xN, -35]);
    [...lines.map(([, x]) => x), xN].forEach((x, i) => d.sym('VC_KESICI_KUTUP', x, -40, { DT: '-F2', BN: `${2 * i + 1}-${2 * i + 2}` }));
    d.sym('VC_KAK_TETIK', TRIP.x, -40 + TRIP.y, { DT: '-F2', KONTAKLAR: one ? '2P' : '4P' });
    for (const [, x] of lines) d.wire([x, -45], [x, yB + 5]);
    d.wire([xN, -45], [xN, yB - 15]);
  } else {
    for (const [b, x] of lines) d.wire([x, BUS[b]], [x, yB + 5]);
    d.wire([xN, BUS.N], [xN, rcbo ? yB + 5 : yB - 15]);
    if (rcbo) d.wire([xN, yB - 5], [xN, yB - 15]);
  }
  [...lines, ...(rcbo ? [['N', xN]] : [])].forEach(([, x], i) => d.sym('VC_KESICI_KUTUP', x, yB, { DT: '-F1', BN: `${2 * i + 1}-${2 * i + 2}` }));
  d.sym('VC_KORUMA_TETIK', TRIP.x, yB + TRIP.y, { DT: '-F1', KONTAKLAR: rcbo ? (one ? '2P' : '4P') : one ? '1P' : '3P' });
  if (rcbo) d.sym('VC_KAK_TETIK', TRIP.x, yB + TRIP.y + 7.4, { DT: '-F1' }); // üstte: altta kontak görüntüsü vardır
  for (const [, x] of lines) d.wire([x, yB - 5], [x, yB - 15]);
  d.wire([xPE, BUS.PE], [xPE, yB - 15]);
  [...lines.map(([, x]) => x), xN, xPE].forEach((x, i) => d.sym('VC_KLEMENS', x, yB - 20, { DT: '-X1', BN: String(i + 1) }));
  d.text('{$BASLIK}', 1, yB - 35, 3);
  d.text(tOut('Besleme · {$P} · {$KABLO}'), 1, yB - 40);
  return capture(doc, pd, d, ox, oy, {
    name: `SEMAURET Besleme ${phase}${rcbo ? ' RCBO' : rcd ? ' KAK' : ''}`, start: 'feeder', desc: N_('Koruma şalteri (gerekirse kaçak akım koruma şalteriyle) ve çıkış klemensleri — aydınlatma, priz ve genel güç devreleri (VoltCAD jenerik örnek).'),
    params: [...PARAMS, { key: 'KABLO', label: N_('Kablo'), default: '' }],
  });
}
const FEEDERS = new Map(); // çıktı dili | faz | KAK → makro
/** Devrenin fazına ve KAK'ına uyan besleme makrosu; üç faz + KAK'sız → null (yerleşik 'feeder') */
export function feederMacro(c) {
  const phase = ['L1', 'L2', 'L3'].includes(c?.phase) ? c.phase : '3F';
  if (phase === '3F' && !c?.rcd) return null;
  const k = `${getOutLang()}|${phase}|${c.rcbo ? 2 : c.rcd ? 1 : 0}`;
  if (!FEEDERS.has(k)) FEEDERS.set(k, buildFeederVariant({ phase, rcd: !!c.rcd, rcbo: !!c.rcbo }));
  return FEEDERS.get(k);
}

/** Yol verme türü → yerleşik makro kurucusu */
export const BUILTIN_BUILDERS = Object.freeze({ dol: buildDol, yd: buildStarDelta, vfd: buildVfd, feeder: buildFeeder });
// Çizilen metin belgenin çıktı diline bağlı: önbellek çıktı dili başına
const CACHE = new Map();
/** Yerleşik makrolar (bir kez üretilir; her çağrı kopya döndürmez — değiştirmeyin) */
export function builtinMacros() {
  const lang = getOutLang();
  if (!CACHE.has(lang)) CACHE.set(lang, Object.fromEntries(Object.entries(BUILTIN_BUILDERS).map(([k, f]) => [k, f()])));
  return CACHE.get(lang);
}
