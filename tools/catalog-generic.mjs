// Jenerik katalog kütüphanesini (data/catalog/generic/*.json) ve JSON şemalarını (data/catalog/catalog-*.schema.json) üretir.
// Kullanım: node tools/catalog-generic.mjs
// İçerik YALNIZ standart noktaları ve açıkça "tipik" diye etiketlenmiş değerlerdir; hiçbir üreticinin verisi değildir.
import fs from 'node:fs';
import path from 'node:path';
import { RECORD_SCHEMA, PACKAGE_SCHEMA, CATALOG_SCHEMA, mcbCurvePoints, normalizeRecord, validateRecord } from '../src/catalog.js';

const DIR = 'data/catalog/generic';
const DATE = '2026-11-30';
const LIC = 'GPL-3.0-or-later (VoltCAD jenerik veri)';
const src = (ref, typical = false) => ({ type: 'generic', ref, date: DATE, version: '1', license: LIC, ...(typical ? { typical: true } : {}) });
const NOTICE = 'Jenerik kayıtlar: standart noktaları ve tipik değerler. Gerçek cihaz verisi üreticiden alınıp kullanıcı kütüphanesine aktarılmalıdır.';

// IEC 60898-1: kutup başına en büyük güç kaybı (In'e göre üst sınırlar) — src/thermal.js POLE_LOSS ile aynı
const LOSS_60898 = [[10, 3], [16, 3.5], [25, 4.5], [32, 6], [40, 7.5], [50, 9], [63, 13]];
const MCB_IN = [6, 10, 13, 16, 20, 25, 32, 40, 50, 63];
const pins = (poles) => Array.from({ length: poles * 2 }, (_, i) => String(i + 1));
const din = (modules) => ({ W: +(modules * 17.5).toFixed(1), H: 90, D: 70, module: { count: modules, width: 17.5 }, mountOn: ['TH35'], clearance: {}, drillPatterns: [], terminals: [], model3d: null });

function mcb() {
  const items = [];
  for (const Icn of [6, 10]) for (const poles of [1, 3]) for (const curve of ['B', 'C']) {
    items.push({
      id: `gen-mcb-${poles}p-${curve.toLowerCase()}-${Icn}ka`, kind: 'MCB', manufacturer: null, partNo: null, series: 'MCB',
      description: `Jenerik MCB ${poles}P ${curve} eğrisi ${Icn} kA (IEC 60898-1)`, tags: ['jenerik', `${poles}p`, `${curve}`],
      classification: { etim: 'EC000042', etimVersion: null, eclass: null, irdi: [] },
      electrical: { In: MCB_IN, poles, Ue: poles === 1 ? 230 : 400, f: 50, Icn_kA: Icn, Ics_kA: Icn <= 6 ? Icn : 0.75 * Icn, std: 'IEC 60898-1' },
      trip: { kind: 'MCB', params: { curve }, tol: {}, curve_points: mcbCurvePoints(curve), i2t: [], ipeak: [], tccRef: null, ref: 'IEC 60898-1 madde 8.6.1 zaman-akım noktaları (I/In); 2,55·In üst süresi In > 32 A için 120 s' },
      losses: { table: LOSS_60898, basis: 'IEC 60898-1 kutup başına en büyük kayıp (üst sınır, güvenli taraf)' },
      mech: din(poles),
      functionTemplates: [{ fnDef: `protect${poles}p`, pins: pins(poles), main: true }],
      accessories: [], commercial: null,
      source: src(`IEC 60898-1 (eğri ve kesme kapasitesi noktaları, Ics/Icn oranı); modül genişliği DIN 43880 17,5 mm, ray EN 60715 TH35; gövde yüksekliği/derinliği tipik`, true),
    });
  }
  return items;
}

function mccb() {
  const frames = [[100, [16, 20, 25, 32, 40, 50, 63, 80, 100]], [160, [125, 160]], [250, [200, 250]], [400, [315, 400]], [630, [500, 630]]];
  const LOSS = [[63, 13], [100, 15], [125, 20], [160, 22], [200, 25], [250, 30], [315, 35], [400, 42], [500, 52], [630, 62]];
  return frames.map(([frame, In]) => ({
    id: `gen-mccb-${frame}-3p-tm-36ka`, kind: 'MCCB', manufacturer: null, partNo: null, series: 'MCCB',
    description: `Jenerik kompakt şalter ${frame} A çerçeve 3P termik-manyetik (IEC 60947-2), tipik 36 kA`, tags: ['jenerik', '3p', 'tm'],
    classification: { etim: null, etimVersion: null, eclass: null, irdi: [] },
    electrical: { In, poles: 3, Ue: 400, f: 50, Icu_kA: 36, Ics_kA: 36, std: 'IEC 60947-2' },
    trip: { kind: 'TM', params: { Ir: [0.8, 1], Ii_x: 10 }, tol: { I: [-0.2, 0.2] }, curve_points: { unit: 'xIn', lo: [[1.05, 7200]], hi: [[1.3, 7200]] }, i2t: [], ipeak: [], tccRef: null, ref: 'IEC 60947-2: geleneksel açmama 1,05·In / açma 1,30·In (In ≤ 63 A: 1 sa, > 63 A: 2 sa); ani açma ±%20 tolerans' },
    losses: { table: LOSS, basis: 'tipik değer (kabul) — üretici verisiyle değiştirin' },
    mech: { W: null, H: null, D: null, module: null, mountOn: ['plaka'], clearance: {}, drillPatterns: [], terminals: [], model3d: null },
    functionTemplates: [{ fnDef: 'protect3p', pins: pins(3), main: true }],
    accessories: [], commercial: null,
    source: src('IEC 60947-2 tanımlı noktaları; Icu/Ics, ani açma katı (10·In) ve kayıplar tipik', true),
  }));
}

function rcd() {
  const items = [];
  const STD = { AC: 'IEC 61008-1', A: 'IEC 61008-1', F: 'IEC 62423', B: 'IEC 62423' };
  for (const poles of [2, 4]) for (const t of ['AC', 'A', 'F', 'B']) {
    items.push({
      id: `gen-rccb-${poles}p-type${t.toLowerCase()}`, kind: 'RCD', manufacturer: null, partNo: null, series: 'RCCB',
      description: `Jenerik kaçak akım rölesi (RCCB) ${poles}P tip ${t}`, tags: ['jenerik', `${poles}p`, `tip ${t}`],
      classification: { etim: null, etimVersion: null, eclass: null, irdi: [] },
      electrical: { In: [25, 40, 63], poles, Ue: poles === 2 ? 230 : 400, f: 50, IdN_mA: t === 'B' ? [30, 300] : [30, 100, 300], rcdType: t, std: STD[t] },
      trip: { kind: 'RCD', params: {}, tol: {}, i2t: [], ipeak: [], tccRef: null, ref: `${STD[t]} kaçak akım tipi ${t}` },
      losses: null, mech: din(poles),
      functionTemplates: [{ fnDef: `rcd${poles}p`, pins: pins(poles), main: true }],
      accessories: [], commercial: null,
      source: src(`${STD[t]} (tip ${t} tanımı); In ve IΔn yaygın anma değerleri; ölçüler DIN 43880 modülü, tipik`, true),
    });
  }
  for (const curve of ['B', 'C']) {
    items.push({
      id: `gen-rcbo-1pn-${curve.toLowerCase()}-typea-6ka`, kind: 'RCBO', manufacturer: null, partNo: null, series: 'RCBO',
      description: `Jenerik kaçak akım korumalı MCB (RCBO) 1P+N ${curve} eğrisi tip A 30 mA 6 kA`, tags: ['jenerik', '1p+n', curve, 'tip A'],
      classification: { etim: null, etimVersion: null, eclass: null, irdi: [] },
      electrical: { In: [6, 10, 13, 16, 20, 25, 32], poles: 2, Ue: 230, f: 50, Icn_kA: 6, Ics_kA: 6, IdN_mA: [30], rcdType: 'A', std: 'IEC 61009-1' },
      trip: { kind: 'MCB', params: { curve }, tol: {}, curve_points: mcbCurvePoints(curve), i2t: [], ipeak: [], tccRef: null, ref: 'IEC 61009-1 (aşırı akım bölümü IEC 60898-1 ile aynı noktalar)' },
      losses: { table: LOSS_60898.filter(([i]) => i <= 32), basis: 'IEC 60898-1 kutup başına en büyük kayıp (üst sınır)' },
      mech: din(2),
      functionTemplates: [{ fnDef: 'rcbo1pn', pins: pins(2), main: true }],
      accessories: [], commercial: null,
      source: src('IEC 61009-1 / IEC 60898-1 standart noktaları; ölçüler tipik', true),
    });
  }
  return items;
}

// IEC 60228 Tablo 1/2: 20 °C'de en büyük iletken DC direnci [Ω/km] (yalın bakır; alüminyum sınıf 2)
const R_CU = { 1.5: 12.1, 2.5: 7.41, 4: 4.61, 6: 3.08, 10: 1.83, 16: 1.15, 25: 0.727, 35: 0.524, 50: 0.387, 70: 0.268, 95: 0.193, 120: 0.153, 150: 0.124, 185: 0.0991, 240: 0.0754, 300: 0.0601 };
const R_AL = { 16: 1.91, 25: 1.2, 35: 0.868, 50: 0.641, 70: 0.443, 95: 0.32, 120: 0.253, 150: 0.206, 185: 0.164, 240: 0.125, 300: 0.1 };
const X_TYP = 0.08; // Ω/km — çok damarlı AG kablo, 50 Hz tipik (src/panel.js varsayılan x' ile aynı)

function cables() {
  const types = [
    { type: 'NYY', mat: 'Cu', ins: 'PVC', U: '0,6/1 kV', T: 70, R: R_CU, sizes: Object.keys(R_CU), cores: [2, 3, 4, 5], desc: 'PVC yalıtımlı, PVC kılıflı bakır güç kablosu' },
    { type: 'NYM', mat: 'Cu', ins: 'PVC', U: '300/500 V', T: 70, R: R_CU, sizes: ['1.5', '2.5', '4', '6', '10', '16', '25', '35'], cores: [2, 3, 4, 5], desc: 'PVC yalıtımlı, PVC kılıflı bakır tesisat kablosu' },
    { type: 'N2XH', mat: 'Cu', ins: 'XLPE, halojensiz (LSZH)', U: '0,6/1 kV', T: 90, R: R_CU, sizes: Object.keys(R_CU), cores: [2, 3, 4, 5], desc: 'XLPE yalıtımlı, halojensiz kılıflı bakır güç kablosu' },
    { type: 'NAYY', mat: 'Al', ins: 'PVC', U: '0,6/1 kV', T: 70, R: R_AL, sizes: Object.keys(R_AL), cores: [4], desc: 'PVC yalıtımlı, PVC kılıflı alüminyum güç kablosu' },
  ];
  const items = [];
  for (const t of types) for (const s of t.sizes.map(Number).sort((a, b) => a - b)) {
    const sTxt = String(s).replace('.', ',');
    items.push({
      id: `gen-cable-${t.type.toLowerCase()}-${String(s).replace('.', 'p')}`, kind: 'CABLE', manufacturer: null, partNo: null, series: t.type,
      description: `${t.type} ${sTxt} mm² — ${t.desc} (jenerik)`, tags: ['jenerik', t.type, t.mat],
      classification: { etim: null, etimVersion: null, eclass: null, irdi: [] },
      electrical: { S_mm2: s, cores: t.cores, mat: t.mat, insulation: t.ins, U0U: t.U, conductorClass: s <= 10 && t.mat === 'Cu' ? 1 : 2, R20_ohm_km: t.R[s], X_ohm_km: X_TYP, Tmax_C: t.T, std: 'IEC 60228 (iletken)' },
      trip: null, losses: null, mech: null, functionTemplates: [], accessories: [], commercial: null,
      source: src(`R20: IEC 60228 en büyük DC direnç (${t.mat}${s <= 10 && t.mat === 'Cu' ? ', sınıf 1/2 aynı değer' : ', sınıf 2'}); X: tipik ${String(X_TYP).replace('.', ',')} Ω/km; θmax: IEC 60364-5-52 Tablo 52.1 (${t.ins.startsWith('XLPE') ? 'XLPE 90 °C' : 'PVC 70 °C'})`, true),
    });
  }
  return items;
}

function trafos() {
  // Sr [kVA] → [uk %, Pk W, P0 W] tipik (yağlı, ONAN, Dyn11, AG 400 V). Kayıplar yaklaşık; etiket değeriyle değiştirin.
  const T = { 100: [4, 1750, 145], 160: [4, 2350, 210], 250: [4, 3250, 300], 400: [4, 4600, 430], 630: [4, 6500, 600], 800: [6, 8400, 650], 1000: [6, 10500, 770], 1250: [6, 11000, 950], 1600: [6, 14000, 1200], 2000: [6, 18000, 1450], 2500: [6, 22000, 1750] };
  return Object.entries(T).map(([Sr, [uk, Pk, P0]]) => ({
    id: `gen-trafo-oil-${Sr}kva`, kind: 'TRAFO', manufacturer: null, partNo: null, series: 'Yağlı dağıtım trafosu',
    description: `Jenerik yağlı dağıtım trafosu ${Sr} kVA Dyn11, AG 400 V (tipik değerler)`, tags: ['jenerik', 'yağlı', 'Dyn11'],
    classification: { etim: null, etimVersion: null, eclass: null, irdi: [] },
    electrical: { Sr_kVA: +Sr, Ur_lv_V: 400, uk_pct: uk, Pk_W: Pk, P0_W: P0, vector: 'Dyn11', cooling: 'ONAN', f: 50, std: 'IEC 60076-1' },
    trip: null, losses: { Pk_W: Pk, P0_W: P0, basis: 'tipik (yaklaşık) — etiket / üretici değeriyle değiştirin' }, mech: null,
    functionTemplates: [], accessories: [], commercial: null,
    source: src('Tipik değerler: uk ≤ 630 kVA %4, > 630 kVA %6 (yaygın dağıtım uygulaması; IEC 60076-5 en küçük kısa devre empedansı ile uyumlu); Pk/P0 yaklaşık AB 548/2014 kayıp düzeyleri civarında, yuvarlatılmış', true),
  }));
}

const PKGS = {
  'mcb.json': ['Jenerik MCB (IEC 60898-1)', mcb()],
  'mccb.json': ['Jenerik MCCB (IEC 60947-2)', mccb()],
  'rcd.json': ['Jenerik kaçak akım cihazları (RCCB/RCBO)', rcd()],
  'kablo.json': ['Jenerik kablolar (IEC 60228 iletken dirençleri)', cables()],
  'trafo.json': ['Jenerik dağıtım trafoları (tipik değerler)', trafos()],
};

fs.mkdirSync(DIR, { recursive: true });
let n = 0;
for (const [file, [name, items]] of Object.entries(PKGS)) {
  for (const it of items) {
    const v = validateRecord(normalizeRecord(it, { sourceType: 'generic' }));
    if (!v.ok) throw new Error(`${it.id}: ${JSON.stringify(v.errors)}`);
  }
  const pkg = { schema: CATALOG_SCHEMA, name, notice: NOTICE, license: LIC, items };
  fs.writeFileSync(path.join(DIR, file), JSON.stringify(pkg, null, 1) + '\n');
  n += items.length;
}
fs.writeFileSync('data/catalog/catalog-record-1.schema.json', JSON.stringify(RECORD_SCHEMA, null, 2) + '\n');
fs.writeFileSync('data/catalog/catalog-package-1.schema.json', JSON.stringify(PACKAGE_SCHEMA, null, 2) + '\n');
console.log(`${n} jenerik kayıt yazıldı (${Object.keys(PKGS).length} dosya)`);
