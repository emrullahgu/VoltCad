// Kablo adı okuyucusu: birkaç yüz gerçek Türkçe ve yabancı yazım. Anlaşılmayan ad "anlaşılmadı" (null) kalır, tahmin edilmez.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCableText, parsePairs, coreCount, applyCableText, cableConflicts, withSection, setSection, neutralS, stripParallel, materialOf } from '../src/cabletext.js';
import { cableArea, estimateCableOd } from '../src/tray3d.js';
import { parseCableType } from '../src/cables.js';
import { insulationOf } from '../src/ampacity.js';
import { sectionText } from '../src/mleader.js';

/** [paralel ×] damar x kesit [+ ek…]; tek damarlı takım: "3s240" (s: tek damar) */
const oku = (s) => { const p = parseCableText(s); return p ? `${p.n > 1 ? `${p.n}*` : ''}${p.cores}${p.single ? 's' : 'x'}${p.S}${p.extras.map((x) => `+${x}`).join('')}` : null; };

const KODLAR = ['NYY', 'NYY-J', 'NYY-O', 'NYM', 'NYM-J', 'NVV', 'YVV', 'YVV-R', 'YVMV', 'YVZ2V', 'YVZ3V-R', 'YXV', 'YXZ3V', 'YAVV', 'YAXV', 'N2XH', 'N2XH-J', 'N2XH FE180', 'N2XH-FE180/E90', '(N)HXH FE180/E90',
  'NHXMH', 'N2XY', 'N2X2Y', '2XY', 'NAYY', 'NAYY-J', 'NAY2Y', 'NA2XY', 'NA2X2Y', 'NFA2X', 'NYCY', 'NYCWY', 'NAYCWY', 'N2XCH', 'NYFGbY', 'NYRY', 'NAYBY', 'H05VV-F', 'H05V-K', 'H07V-K', 'H07V-U', 'H07V-R', 'H07Z1-K', 'H07Z-K', 'H07RN-F', 'H05RR-F',
  'TTR', 'NYA', 'NYAF', 'CYKY', 'CYKY-J', 'AYKY', '1-CXKH-R', 'YKY', 'YKYżo', 'YKXS', 'YAKY', 'YAKXS', 'YDYp', 'YMvK', 'VMvKas', 'XVB', 'EXVB', 'U-1000 R2V', 'U1000 AR2V', 'FG16OR16', 'FG7OR', 'FG16OM16', 'N07V-K', 'RV-K', 'RZ1-K (AS)', 'XZ1',
  'ВВГнг(А)-LS', 'АВВГ', 'ВБбШв', 'КГ', 'YJV', 'YJV22', 'ZR-YJV', 'VV22', 'BV', 'CU/XLPE/PVC', 'Cu/PVC/PVC', 'AL/XLPE/SWA/PVC', 'BS 5467', 'IRAM 2178', 'ÖLFLEX CLASSIC 110', '2YSLCY-J', 'NSSHÖU', 'LiYY', 'LiYCY', 'SIHF'];
const BICIM = [['4x16', '4x16'], ['4X16', '4x16'], ['4×16', '4x16'], ['4*16', '4x16'], ['4 x 16', '4x16'], ['4x16 mm²', '4x16'], ['4x16mm2', '4x16'], ['5G2,5', '5x2.5'], ['5 G 2.5', '5x2.5'], ['5x2,5 mm2', '5x2.5'], ['3x95+50', '3x95+50'], ['3x95 + 50 mm²', '3x95+50'],
  ['3x95+1x50', '3x95+50'], ['3x25+16+25', '3x25+16+25'], ['4x(1x240)', '4s240'], ['4x1x240', '4s240'], ['1x150', '1s150'], ['2x(4x120)', '2*4x120'], ['4x16 0,6/1 kV', '4x16'], ['0.6/1kV 4x16', '4x16'], ['3x(1x240)+1x120', '3s240+120'], ['3x240 SM/120', '3x240+120'], ['4х16', '4x16'], ['4C x 95', '4x95']];

test('kablo adı: 90 tip kodu × 24 yazım aynı okunur', () => {
  assert.ok(KODLAR.length * BICIM.length > 2000);
  for (const k of KODLAR) for (const [b, w] of BICIM) assert.equal(oku(`${k} ${b}`), w, `${k} ${b}`);
  for (const k of KODLAR) assert.equal(oku(`4x16 ${k}`), '4x16', `4x16 ${k}`);
});

test('kablo adı: tek tek yazımlar', () => {
  const T = {
    // tek damarlı takım ve yanındaki küçük iletken
    '3x(1x240)+1x120': '3s240+120', '3x(1x240)+1x(1x120)': '3s240+120', '3x(1x240)+(1x120)': '3s240+120', '3x(1x240)+120': '3s240+120', '3x1x240+1x120': '3s240+120', '3x1x240+1x1x120': '3s240+120', '(3x1x240)+(1x1x120)': '3s240+120',
    '3x(1x240) mm² + 1x120 mm²': '3s240+120', '3x(1x240 mm²)+1x(1x120 mm²)': '3s240+120', '3(1x240)+1x120': '3s240+120', '3(1x240)+1(1x120)': null, '3x(NYY 1x240)+NYY 1x120': '3s240+120', '3x(NYY 1x240)+1x(NYY 1x120)': '3s240+120', 'NYY 3x(1x240) + H07V-K 1x120': '3s240+120', '3xNYY 1x240+1x120': '3s240+120',
    '4x(1x240)+1x120': '4s240+120', '3x(1x240)+1x240+1x120': '3s240+240+120', '3x(1x240)+1x120+1x120': '3s240+120+120', '3x(1x240)+2x(1x120)': '3s240+120+120', '3x(1x240) + PE 120': '3s240+120', '3x(1x240)+PE:120': '3s240+120',
    '2x(3x(1x240)+1x120)': '2*3s240+120', '2x[3x(1x240)+1x120]': '2*3s240+120', '3x(1x240)+1x120 (2 paralel)': '2*3s240+120', 'N2XH 2x(4x(1x240)+1x(1x120))': '2*4s240+120', '3x(1x95/16)': '3s95+16', '3x1x95/16 mm² 20,3/35 kV': '3s95+16',
    // koruma iletkeni iki kabloya ait: kablo başına payı bilinmez
    '2x(4x120)+1x120': null, '2x(3x(1x240))+1x120': null, '2x NYY 4x120 + H07V-K 1x120': null,
    // yanında ayrı koruma iletkeni
    'NYY 4x16 + H07V-K 1x16': '4x16+16', 'NYY 4x16+1x16': '4x16+16', 'NYY 3x95 + H07V 1x50': '3x95+50', 'NYY 4x95 + 1x50 NYAF': '4x95+50', 'NYY 4x95 mm² + H07Z1-K 1x50 mm²': '4x95+50', 'NYY 4x95+PE 1x50': '4x95+50', 'NYY 4x95 + PE 50': '4x95+50', '(4x16)+1x(1x16)': '4x16+16', 'NYY 4x95 & NYAF 1x50': '4x95+50', 'YVV 4x95 + 1x50 YVV': '4x95+50',
    'NYY 4x16 + NYM 3x2,5': null, 'NYY 4x16 + 2x NYY 4x10': null, 'NYY 4x16, NYM 3x2,5': null, 'NYM 3x2,5 / NYM 3x6': null, 'NYY 4x16 + ?x16': null, 'NYY 4x16 ve NYY 4x25': null,
    // birim ve iletken biçimi kesit ile ek arasında
    '3x95mm²+50mm²': '3x95+50', '3x240 mm2+1x120 mm2': '3x240+120', 'NYCWY 3x95 SM/50': '3x95+50', 'NYCWY 4x150SM/70': '4x150+70', 'NAYY-J 4x150 SE': '4x150', 'NYY-J 3x185SM+1x95SM': '3x185+95', 'NYY-J 1x240 RM 0,6/1 kV': '1s240', 'NAYCWY 3x150 SE/150 0,6/1kV': '3x150+150', 'NA2XS(F)2Y 3x1x150 RM/25 6/10 kV': '3s150+25', 'NYCY 7x1,5 RE/2,5': '7x1.5+2.5',
    // kademeli, ekli
    'NYY 3x50/25': '3x50+25', 'YXZ4V 3x150/70 0.6/1kV': '3x150+70', 'NFA2X 3x70+54,6+16': '3x70+54.6+16', 'NFA2X 4x25+2x16': '4x25+16', 'AER 3x35+16+50': '3x35+16+50', '3x95+2x50': '3x95+50+50', 'NYY 3x2,5+2x1,5': '3x2.5+1.5', '2XSLCY-J 3x95+3G16': '3x95+16', 'LiYCY 2x0,75+1x0,5': '2x0.75+0.5',
    // paralel
    '2x5x120': '2*5x120', 'NYY 2x5x120': '2*5x120', '2x3x150+70': '2*3x150+70', '2x(3x150+70)': '2*3x150+70', '2xNYY 4x120': '2*4x120', '2x NYY 3x150+70': '2*3x150+70', '2x(NYY 3x150+70)': '2*3x150+70', 'NYY 3x150+70 (2 paralel)': '2*3x150+70', '3(4x120)': '3*4x120', 'NYY (4x120)x2': '2*4x120', '(4x120) x 3': '3*4x120', '2x4x(1x240) N2XH': '2*4s240', '4x4x120': '4*4x120', 'NYY 4x120x2': null, '2x(2x16)': '2*2x16', '3xNYA 1x240': '3s240', '3x NYAF 1x16': '3s16', '2x[NYY 4x120]': '2*4x120',
    // bitişik ve çizgili
    'NYY4x16': '4x16', 'NYM3x2,5': '3x2.5', 'N2XH5G16': '5x16', 'NYY-4x16': '4x16', 'YJV22-3x95+1x50': '3x95+50', 'ZR-YJV22-0.6/1kV-3x95+1x50': '3x95+50', 'ВВГнг5х16': '5x16', 'ВВГнг(А)-LS 5х2,5': '5x2.5', 'ВВГнг 3Х95+1Х50': '3x95+50', 'YDYpżo3x2,5': '3x2.5', 'H07RN-F3G1,5': '3x1.5',
    // damar sayısı sözcükle
    '4Cx95': '4x95', '3C x 95 + 50': '3x95+50', '4 core x 95 mm²': '4x95', '3-core x 2,5': '3x2.5', '5 damarlı x 16': '5x16', '3 cores x 185 mm2 Cu/XLPE': '3x185',
    // uzunluk, gerilim, not
    'NYY 4x16/25m': '4x16', 'NYY 4x16 / 25 m': '4x16', 'NYY 4x16 L=25': '4x16', 'NYY 4x16 25m': '4x16', 'NYY 4x16-0,6/1kV': '4x16', 'NYY 4x16-1kV': '4x16', 'NYY 4x16 + PE': '4x16', 'NYY 4x16 (yeraltı)': '4x16', 'W12 (4x16)': '4x16', 'KABLO 5 (4x16)': '4x16', 'VDE 0276 (4x16)': '4x16', 'K-1 4x16': '4x16', 'N2XH FE180 (3x2,5)': '3x2.5', 'NYY 3x95 HD 603': '3x95',
    // kumanda
    'YSLY-JZ 12G1,5': '12x1.5', 'ÖLFLEX 25G2,5': '25x2.5', 'NYY 7x1,5': '7x1.5', 'NYY 30x2,5': '30x2.5', 'LiYCY 7x0,75': '7x0.75', 'LiYY 61x0,5': '61x0.5', 'NYY 19x4': '19x4', 'ÖLFLEX 7G16': '7x16',
    // kablo değil ya da anlaşılmaz
    '40x10': null, 'Cu bara 40x10': null, 'Bara 5x100': null, '30x5': null, '60x10': null, '4x60x10': null, '3x12 AWG': null, '3x10AWG': null, '4C 2/0 AWG': null, 'Cat6 4x2xAWG23': null, 'Cat6 U/UTP 4x2x23AWG': null, 'SM 4x9/125': null, 'OM3 12x50/125': null, 'MM 4x62,5/125': null, '3½x95': null, '3,5x95': null, '3.5C x 95': null, '3.5x95+50': null,
    'NYY': null, 'NYY 95': null, 'NYA 16 mm²': null, 'NYY 4x': null, 'NYY x16': null, 'NYY 0x16': null, '4x0': null, 'NYY 4xS': null, 'fiber': null, '': null, 'NYY 3x95-50': null, 'NYY 3x95+N50': '3x95+50', '3x95+50 XLPE': '3x95+50', '3x(1x240)+1x120 XLPE': '3s240+120', 'NYY 4x16 + 2xNYY 4x10': null, 'NYY 4x16 + 3': '4x16+3', 'RG6 75 ohm': null, 'LiYCY 4x2x0,8': null, 'J-Y(St)Y 2x2x0,8': null,
  };
  for (const [s, w] of Object.entries(T)) {
    assert.equal(oku(s), w, s);
    if (/^\d\*/.test(w || '')) assert.equal(oku(stripParallel(s)), w.slice(2), `paralelsiz: ${s} → ${stripParallel(s)}`);
  }
  for (const [s, n] of [['LiYCY 4x2x0,8', 8], ['J-Y(St)Y 2x2x0,8', 4], ['JE-H(St)H 10x2x0,8', 20]]) assert.equal(parsePairs(s).n, n);
  assert.equal(parsePairs('Cat6 U/UTP 4x2x23AWG'), null); // 23 mm² değil
});

test('3x(1x240)+1x120: koruma iletkeni 120 mm² hesaba girer, kesit değişince o da yenilenir', () => {
  for (const s of ['3x(1x240)+1x120', 'N2XH 3x(1x240)+1x120', 'NYY 3x(1x240) + H07V-K 1x120', '3x1x240+1x120']) {
    const c = { cable: s, S: 185, Spe: 95 }; applyCableText(c, 'NYY 3x185+95');
    assert.deepEqual([c.S, c.Spe, c.n], [240, 120, undefined], s); // eskiden Spe silinir, PE 240 mm² sayılırdı
    assert.deepEqual(cableConflicts({ cable: s, S: 240, Spe: 120, phase: '3F' }), [], s);
    assert.deepEqual(cableConflicts({ cable: s, S: 240, phase: '3F' }), [{ key: 'Spe', text: 120, calc: 240 }], s);
  }
  // Tablo 54.2: S = 300 → S/2 = 150
  assert.equal(withSection('N2XH 3x(1x240)+1x120 0,6/1 kV', { S: 300 }), 'N2XH 3x(1x300)+1x150 0,6/1 kV');
  assert.equal(withSection('3x(1x240)+1x240+1x120', { S: 300, SN: 300, Spe: 185 }), '3x(1x300)+1x300+1x185');
  assert.equal(withSection('3x(1x240)+1x120+1x120', { S: 300, SN: 150 }), '3x(1x300)+1x150+1x150');
  assert.equal(withSection('3x1x240+1x120', { S: 16 }), '3x1x16+1x16'); // S ≤ 16: PE = S
  assert.equal(withSection('NYY 4x16 + H07V-K 1x16', { S: 95, three: true }), 'NYY 4x95 + H07V-K 1x95');
  assert.equal(withSection('NYY 4x95 mm² + H07V-K 1x50 mm²', { S: 120, Spe: 70, three: true }), 'NYY 4x120 mm² + H07V-K 1x70 mm²');
  assert.equal(withSection('3x95mm²+50mm²', { S: 120 }), '3x120+70mm²');
  assert.equal(withSection('4x(1x240)', { S: 300 }), '4x(1x300)');
  const d = { cable: '3x(1x240)+1x120', S: 240, Spe: 120 }; setSection(d, 300); assert.equal(d.Spe, 150);
  // beş tek damar: nötr 120, koruma 120
  assert.equal(neutralS({ cable: '3x(1x240)+1x120+1x120', S: 240 }), 120); assert.equal(neutralS({ cable: '3x(1x240)+2x(1x120)', S: 240 }), 120); assert.equal(neutralS({ cable: '3x(1x240)+1x120', S: 240 }), 240);
  assert.equal(stripParallel('2x(3x(1x240)+1x120)'), '3x(1x240)+1x120'); assert.equal(stripParallel('2x[3x(1x240)+1x120]'), '3x(1x240)+1x120'); assert.equal(stripParallel('3x(1x240)+1x120'), '3x(1x240)+1x120');
  // her adda withSection sonucu yine okunur ve istenen kesiti verir
  for (const s of ['3x(1x240)+1x120', 'NYY 4x95 + H07V-K 1x50', '2x(3x(1x240)+1x120)', 'NYCWY 3x95 SM/50', '4C x 95', 'ВВГнг 3х95+1х50']) { const p = parseCableText(withSection(s, { S: 150 })), q = parseCableText(s); assert.deepEqual([p.S, p.cores, p.n, p.extras], [150, q.cores, q.n, [95]].map((x, i) => (s === '4C x 95' && i === 3 ? [] : x)), s); }
});

test('ayrı koruma iletkeni: damar sayısı, tava doluluğu, klemens damarları, etiket', () => {
  assert.equal(coreCount('NYY 4x16 + H07V-K 1x16'), 5); assert.equal(coreCount('3x(1x240)+1x120'), 4); assert.equal(coreCount('NYY 4x16'), 4); assert.equal(coreCount('4x(1x240)+1x120'), 5);
  assert.deepEqual(parseCableType('NYY 4x16 + H07V-K 1x16').parts, [{ n: 4, cs: 16 }, { n: 1, cs: 16 }]); assert.equal(parseCableType('3x(1x240)+1x120').n, 4);
  // alan = 3 · π/4 · d240² + π/4 · d120²
  const A = (S) => { const { od } = estimateCableOd({ cores: 1, S }); return (Math.PI * od * od) / 4; }, a = cableArea({ cable: '3x(1x240)+1x120' });
  assert.ok(Math.abs(a.area - (3 * A(240) + A(120))) < 1e-6, String(a.area)); assert.equal(a.count, 4);
  const b = cableArea({ cable: '3x(1x240)+1x120', n: 2 }); assert.ok(Math.abs(b.area - 2 * a.area) < 1e-6); assert.equal(b.count, 8);
  assert.equal(sectionText({ cable: 'NYY 3x(1x240)+1x120' }), '3x(1x240)+1x120'); assert.equal(sectionText({ cable: 'NYY 4x16 + H07V-K 1x16' }), '4x16+1x16'); assert.equal(sectionText({ cable: 'ВВГнг 5х16' }), '5x16');
  // ikinci kablonun tip kodu ana kablonun yalıtımını ve malzemesini değiştirmez
  assert.equal(insulationOf('NYY 4x95 + N2XH 1x50'), 'PVC'); assert.equal(insulationOf('N2XH 4x95 + H07V-K 1x50'), 'XLPE'); assert.equal(insulationOf('2x(N2XH 4x95)'), 'XLPE');
  assert.equal(materialOf('NYY 4x95 + NAYY 1x50'), 'Cu'); assert.equal(materialOf('NAYY 4x95 + H07V-K 1x50'), 'Al');
});
