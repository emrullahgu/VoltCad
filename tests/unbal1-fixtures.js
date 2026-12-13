// Dengesiz yük akışı doğrulama fikstürleri (unbal1). Sayısal veriler IEEE PES Dağıtım Sistemi Analizi Alt Komitesi radyal test
// fiderlerinin (4 düğüm ve 13 düğüm) YAYIMLANMIŞ girdi ve sonuç değerlerinden kendi sayısal fikstürümüz olarak yazılmıştır
// (belge metni kopyalanmadı). Kaynaklar ve karşılaştırma notları: tools/validate/unbal/README.md, docs/features/unbal1.md.
// Birimler: ft, Ω/mil, µS/mil, in, kW/kVAr — testler src/net/linecalc.js dönüştürücüleriyle SI'ya çevirir.

// ---------------------------------------------------------------- IEEE 4 düğüm
// Kaynak: sonsuz bara 12,47 kV; hat 1–2: 2000 ft, hat 3–4: 2500 ft; trafo 6000 kVA 12,47/4,16 kV, Z = %1 + j%6.
// Direk düzeni (ft): fazlar (0, 28), (2,5, 28), (7, 28); nötr (4, 24). Faz iletkeni 336,400 26/7 ACSR, nötr 4/0 6/1 ACSR.
export const IEEE4 = {
  f: 60, rho: 100,
  kV1: 12.47, kV2: 4.16, L12: 2000, L34: 2500,
  xf: { Sn: 6000, R: 1, X: 6 },
  pos: { a: [0, 28], b: [2.5, 28], c: [7, 28], n: [4, 24] },
  phaseCond: { gmr: 0.0244, r: 0.306, d: 0.721 }, // ft, Ω/mil, in
  neutralCond: { gmr: 0.00814, r: 0.592, d: 0.563 },
  loads: {
    bal: [[1800, 0.9], [1800, 0.9], [1800, 0.9]], // kW, cos φ (geri) — faz a, b, c
    unbal: [[1275, 0.85], [1800, 0.9], [2375, 0.95]],
  },
  // yayımlanmış sonuçlar: [V, °] faz 1..3. YNyn: tüm düğümler faz-nötr. Dyn: düğüm 2 faz-faz (Vab, Vbc, Vca), 3–4 faz-nötr.
  expected: {
    'YNyn0-bal': { n2: [[7107, -0.3], [7140, -120.3], [7121, 119.6]], n3: [[2247, -3.7], [2269, -123.5], [2256, 116.4]], n4: [[1918, -9.1], [2061, -128.3], [1981, 110.9]] },
    'YNyn0-unbal': { n2: [[7164, -0.1], [7110, -120.2], [7082, 119.3]], n3: [[2305, -2.3], [2255, -123.6], [2203, 114.8]], n4: [[2175, -4.1], [1930, -126.8], [1833, 102.8]] },
    'Dyn1-bal': { n2: [[12340, 29.7], [12349, -90.4], [12318, 149.6]], n3: [[2249, -33.7], [2263, -153.4], [2259, 86.4]], n4: [[1920, -39.1], [2054, -158.3], [1986, 80.9]] },
    'Dyn1-unbal': { n2: [[12350, 29.6], [12314, -90.4], [12333, 149.8]], n3: [[2290, -32.4], [2261, -153.8], [2214, 85.2]], n4: [[2157, -34.2], [1936, -157.0], [1849, 73.4]] },
  },
};

// ---------------------------------------------------------------- IEEE 13 düğüm
// Faz empedans matrisleri (Ω/mil) ve şönt suseptans (µS/mil), üst üçgen: [aa, ab, ac, bb, bc, cc]; olmayan faz sıfır.
const z = (re, im) => ({ re, im });
export const IEEE13_CONFIG = {
  601: { Z: [z(0.3465, 1.0179), z(0.1560, 0.5017), z(0.1580, 0.4236), z(0.3375, 1.0478), z(0.1535, 0.3849), z(0.3414, 1.0348)], B: [6.2998, -1.9958, -1.2595, 5.9597, -0.7417, 5.6386], ph: 'abc' },
  602: { Z: [z(0.7526, 1.1814), z(0.1580, 0.4236), z(0.1560, 0.5017), z(0.7475, 1.1983), z(0.1535, 0.3849), z(0.7436, 1.2112)], B: [5.6990, -1.0817, -1.6905, 5.1795, -0.6588, 5.4246], ph: 'abc' },
  603: { Z: [z(0, 0), z(0, 0), z(0, 0), z(1.3294, 1.3471), z(0.2066, 0.4591), z(1.3238, 1.3569)], B: [0, 0, 0, 4.7097, -0.8999, 4.6658], ph: 'bc' },
  604: { Z: [z(1.3238, 1.3569), z(0, 0), z(0.2066, 0.4591), z(0, 0), z(0, 0), z(1.3294, 1.3471)], B: [4.6658, 0, -0.8999, 0, 0, 4.7097], ph: 'ac' },
  605: { Z: [z(0, 0), z(0, 0), z(0, 0), z(0, 0), z(0, 0), z(1.3292, 1.3475)], B: [0, 0, 0, 0, 0, 4.5193], ph: 'c' },
  606: { Z: [z(0.7982, 0.4463), z(0.3192, 0.0328), z(0.2849, -0.0143), z(0.7891, 0.4041), z(0.3192, 0.0328), z(0.7982, 0.4463)], B: [96.8897, 0, 0, 96.8897, 0, 96.8897], ph: 'abc' },
  607: { Z: [z(1.3425, 0.5124), z(0, 0), z(0, 0), z(0, 0), z(0, 0), z(0, 0)], B: [88.9912, 0, 0, 0, 0, 0], ph: 'a' },
};
// Hat konfigürasyonlarının geometrisi (Carson + Kron doğrulaması için): direk düzenleri (ft), iletken verisi (GMR ft, r Ω/mil, çap in)
export const IEEE13_COND = {
  '556,500 26/7 ACSR': { gmr: 0.0313, r: 0.1859, d: 0.927 },
  '4/0 6/1 ACSR': { gmr: 0.00814, r: 0.592, d: 0.563 },
  '1/0 ACSR': { gmr: 0.00446, r: 1.12, d: 0.398 },
  '250,000 AA': { gmr: 0.0171, r: 0.41, d: 0.567 },
};
export const IEEE13_SPACING = {
  500: { pos: [[0, 28], [2.5, 28], [7, 28]], n: [4, 24] },
  505: { pos: [[0, 28], [7, 28]], n: [4, 24] },
  510: { pos: [[0.5, 29]], n: [0, 24] },
};
// konfigürasyon → (konum sırasıyla) fazlar, faz ve nötr iletkeni, düzen
export const IEEE13_GEOM = {
  601: { order: 'bac', phase: '556,500 26/7 ACSR', neutral: '4/0 6/1 ACSR', spacing: 500 },
  602: { order: 'cab', phase: '4/0 6/1 ACSR', neutral: '4/0 6/1 ACSR', spacing: 500 },
  603: { order: 'cb', phase: '1/0 ACSR', neutral: '1/0 ACSR', spacing: 505 },
  604: { order: 'ac', phase: '1/0 ACSR', neutral: '1/0 ACSR', spacing: 505 },
  605: { order: 'c', phase: '1/0 ACSR', neutral: '1/0 ACSR', spacing: 510 },
};
// 606: 250 kcmil AA, 13 × #14 Cu eş merkezli nötr, kablo dış çapı 1,29 in, yan yana 6 in aralık
export const IEEE13_CN606 = { spacingFt: 0.5, phase: { gmr: 0.0171, r: 0.41, d: 0.567 }, strand: { gmr: 0.00208, r: 14.8722, d: 0.0641, k: 13 }, dod: 1.29 };

// dallar: [üst, alt, uzunluk ft, konfigürasyon | 'XF' | 'SW' | 'REG']
export const IEEE13_SEGMENTS = [
  ['650', 'RG60', 0, 'REG'],
  ['RG60', '632', 2000, 601],
  ['632', '633', 500, 602],
  ['633', '634', 0, 'XF'],
  ['632', '645', 500, 603],
  ['645', '646', 300, 603],
  ['632', '671', 2000, 601],
  ['671', '684', 300, 604],
  ['684', '611', 300, 605],
  ['671', '680', 1000, 601],
  ['671', '692', 0, 'SW'],
  ['684', '652', 800, 607],
  ['692', '675', 500, 606],
];
export const IEEE13_REG = { taps: [10, 8, 11], step: 0.00625 };
export const IEEE13_XF = { conn: 'YNyn0', Sn: 500, Uh: 4160, Ul: 480, R: 1.1, X: 2 };
// yükler: [düğüm, bağlantı (Y|D), model (PQ|I|Z), [Pa, Qa, Pb, Qb, Pc, Qc]] — D yüklerinde a = ab, b = bc, c = ca
export const IEEE13_LOADS = [
  ['634', 'Y', 'PQ', [160, 110, 120, 90, 120, 90]],
  ['645', 'Y', 'PQ', [0, 0, 170, 125, 0, 0]],
  ['646', 'D', 'Z', [0, 0, 230, 132, 0, 0]],
  ['652', 'Y', 'Z', [128, 86, 0, 0, 0, 0]],
  ['671', 'D', 'PQ', [385, 220, 385, 220, 385, 220]],
  ['675', 'Y', 'PQ', [485, 190, 68, 60, 290, 212]],
  ['692', 'D', 'I', [0, 0, 0, 0, 170, 151]],
  ['611', 'Y', 'I', [0, 0, 0, 0, 170, 80]],
];
// 632–671 boyunca düzgün yayılı yük (Y-PQ)
export const IEEE13_DIST = { from: '632', to: '671', S: [17, 10, 66, 38, 117, 68] };
// şönt kondansatörler (kVAr faz başına, anma 2,4 kV faz-nötr)
export const IEEE13_CAPS = [['675', [200, 200, 200]], ['611', [0, 0, 100]]];
// yayımlanmış düğüm gerilimleri [pu, °] faz a, b, c (null: faz yok). 675 b fazı: ham yayında 1,0553 (bazı ikincil
// karşılaştırma tablolarında 1,0420 olarak yanlış aktarılmış; komşu 692 düğümüyle tutarlı olan değer kullanıldı).
export const IEEE13_EXPECTED = {
  650: [[1.0, 0], [1.0, -120], [1.0, 120]],
  RG60: [[1.0625, 0], [1.05, -120], [1.0687, 120]],
  632: [[1.021, -2.49], [1.042, -121.72], [1.0174, 117.83]],
  633: [[1.018, -2.56], [1.0401, -121.77], [1.0148, 117.82]],
  634: [[0.994, -3.23], [1.0218, -122.22], [0.996, 117.34]],
  645: [null, [1.0329, -121.9], [1.0155, 117.86]],
  646: [null, [1.0311, -121.98], [1.0134, 117.9]],
  671: [[0.99, -5.3], [1.0529, -122.34], [0.9778, 116.02]],
  680: [[0.99, -5.3], [1.0529, -122.34], [0.9778, 116.02]],
  684: [[0.9881, -5.32], null, [0.9758, 115.92]],
  611: [null, null, [0.9738, 115.78]],
  652: [[0.9825, -5.25], null, null],
  692: [[0.99, -5.31], [1.0529, -122.34], [0.9777, 116.02]],
  675: [[0.9835, -5.56], [1.0553, -122.52], [0.9758, 116.03]],
};
