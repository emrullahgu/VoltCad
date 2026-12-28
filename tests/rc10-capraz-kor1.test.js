// Çapraz kontrol, birinci kör takım: 26 cetvel ve 14 tek hat düzeni. Okuyucuların kodu görülmeden, uygulama bilgisiyle yazıldı.
// İlk (onarımsız) sonuç docs/arastirma/2026-12-28-capraz-kontrol.md içindedir. Düzenler okuyucuya göre DEĞİŞTİRİLMEZ.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mk, say, tr, en, runSet, show } from './rc10-capraz-ortak.test.js';

const RST = ['RST', 'R', 'S', 'T'], L123 = ['3F', 'L1', 'L2', 'L3'];
const w = (p) => Math.round(p * 1000);
const cu = (r) => (r.spare ? '' : `${r.cores}x${tr(r.S)}`);
const amps = (r) => (r.P * 1000) / (r.ph ? 230 : 400 * 1.732);
const blank = (n) => Array(n).fill('');

export const SCHEDULES = {
  // 1. Belediye/EDAŞ biçimi yükleme cetveli: iki satırlı başlık, adet sütunları, güç R S T sütunlarında (W), altta toplam ve talep
  'edas-iki-satir-RST': [(sh) => {
    const b = mk('ADP', 10, 2);
    sh.T('ADP YÜKLEME CETVELİ', 20, 2, { h: 1.6 });
    const W = [6, 20, 8, 8, 8, 8, 8, 10, 12];
    const y = sh.grid(0, 0, W, [
      ['LİNYE', 'BESLEDİĞİ YER', { s: 'ADET', span: 2, ha: 1 }, { s: 'YÜK DAĞILIMI (W)', span: 3, ha: 1 }, 'SİGORTA', 'KABLO'], ['NO', '', 'ARM.', 'PRİZ', 'R', 'S', 'T', '(A)', 'KESİTİ mm²'],
      ...b.rows.map((r) => { const p = w(r.P), li = /aydınlatma/.test(r.desc), so = /priz/.test(r.desc); return [r.no, r.desc, li ? 6 : '', so ? 5 : '', ...[1, 2, 3].map((k) => (r.ph === k ? p : r.ph ? '' : Math.round(p / 3))), `${r.ph ? 1 : 3}x${r.In}`, cu(r)]; }),
      [{ s: 'KURULU GÜÇ', span: 4 }, { s: `${w(b.sum)} W`, span: 3, ha: 1 }, '', ''], [{ s: 'TALEP GÜCÜ (%60)', span: 4 }, { s: `${w(b.demand)} W`, span: 3, ha: 1 }, '', ''],
    ]);
    sh.T(`ANA ŞALTER: 3x${b.main} A`, 0, y - 3);
    return [say(b, ['P', 'In', 'S', 'cores', 'ph'], ['main', 'sum'])];
  }],
  // 2. Çizgisiz, hafif kaymış yazılar, sayı ve birim ayrı yazılar
  'cizgisiz-kayik-birim-ayri': [(sh) => {
    const b = mk('DP-1', 9, 3), X = [0, 6, 28, 38, 48, 62], j = (i, c) => [0, 0.25, -0.2, 0.15, -0.25][(i * 3 + c) % 5];
    sh.T('DP-1 PANOSU YÜK LİSTESİ', 0, 4, { h: 1.5 });
    ['No', 'Yük adı', 'Gücü', 'Şalter', 'Kablo', 'Mesafe'].forEach((s, c) => sh.T(s, X[c], 0));
    b.rows.forEach((r, i) => {
      const y = -(i + 1) * 2.2;
      sh.T(r.no, X[0], y); sh.T(r.desc, X[1], y + j(i, 1)); sh.T(tr(r.P), X[2] + 2.5, y + j(i, 2), { ha: 2 }); sh.T('kW', X[2] + 3.1, y + j(i, 2)); sh.T(`${r.curve}${r.In}`, X[3], y + j(i, 3)); sh.T(`${cu(r)}`, X[4], y + j(i, 4)); sh.T('mm²', X[4] + 5.5, y + j(i, 4)); sh.T(r.L, X[5], y + j(i, 0)); sh.T('m', X[5] + 2.2, y + j(i, 0));
    });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores', 'L'])];
  }, { u: 3 }],
  // 3. Bütün satır tek TEXT, sabit aralıklı boşluklarla
  'satir-tek-yazi': [(sh) => {
    const b = mk('DP-2', 8, 4), pad = (s, n) => String(s).padEnd(n);
    sh.T('DP-2 YÜKLEME CETVELİ', 0, 3, { h: 1.5 });
    sh.T(pad('NO', 5) + pad('AÇIKLAMA', 28) + pad('GÜÇ(W)', 9) + pad('SİGORTA', 10) + 'KABLO', 0, 0);
    b.rows.forEach((r, i) => sh.T(pad(r.no, 5) + pad(r.desc, 28) + pad(w(r.P), 9) + pad(`${r.curve}${r.In}A`, 10) + `${cu(r)} NYM`, 0, -(i + 1) * 2));
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'])];
  }],
  // 4. Bütün cetvel tek MTEXT, sekmelerle
  'tek-mtext-sekmeli': [(sh) => {
    const b = mk('DP-3', 8, 5);
    sh.T(['{\\fArial|b1;DP-3 PANO CETVELİ}', 'No^IAçıklama^IGüç (kW)^IKoruma^IKablo', ...b.rows.map((r) => `${r.no}^I${r.desc}^I${tr(r.P)}^I${r.curve}${r.In}^I${cu(r)}`)].join('\\P'), 0, 0, { m: true });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'])];
  }],
  // 5. MTEXT hücreler, biçim kodları, başlıkta satır sonu
  'mtext-bicim-kodlu': [(sh) => {
    const b = mk('AP-1', 9, 6), M = (s, ha = 0) => ({ s, m: true, ha });
    sh.T('{\\fArial|b1|i0|c162|p34;\\H1.4x;AP-1 AYDINLATMA PANOSU YÜKLEME CETVELİ}', 0, 5, { m: true });
    sh.grid(0, 0, [7, 24, 10, 11, 12, 14, 9], [
      [M('\\pxqc;{\\fArial|b1;DEVRE\\PNO}'), M('{\\fArial|b1;AÇIKLAMA}'), M('{\\fArial|b1;GÜÇ\\P(kW)}'), M('{\\fArial|b1;OTOMATİK\\PSİGORTA}'), M('{\\fArial|b1;KAÇAK AKIM\\PRÖLESİ}'), M('{\\fArial|b1;KABLO\\PKESİTİ}'), M('{\\fArial|b1;FAZ}')],
      ...b.rows.map((r) => [M(`\\A1;${r.no}`), M(`{\\C7;${r.desc}}`), M(`\\pqr;${tr(r.P)}`, 2), M(`{\\H0.9x;${r.ph ? 1 : 3}x${r.In}A} ${r.curve}`), M(`${r.rcd}mA`), M(`${cu(r)} mm{\\H0.7x;\\S2^;}`), M(L123[r.ph])]),
    ], { heights: [4, ...Array(9).fill(2.4)] });
    return [say(b, ['P', 'In', 'curve', 'rcd', 'S', 'cores', 'ph'])];
  }],
  // 6. Linyeler sütunlarda, çizgili (tek hattın altına konan şerit cetvel)
  'devrik-cizgili': [(sh) => {
    const b = mk('DP-1', 9, 7);
    sh.T('DP-1 YÜKLEME CETVELİ', 0, 2, { h: 1.5 });
    sh.grid(0, 0, [18, ...Array(9).fill(8)], [['LİNYE NO', ...b.rows.map((r) => r.no)], ['GÜÇ (W)', ...b.rows.map((r) => w(r.P))], ['FAZ', ...b.rows.map((r) => RST[r.ph])], ['SİGORTA (A)', ...b.rows.map((r) => `${r.curve}${r.In}`)], ['KABLO KESİTİ', ...b.rows.map(cu)], ['AÇIKLAMA', ...b.rows.map((r) => ({ s: r.desc, rot: 90 }))]], { heights: [2, 2, 2, 2, 2, 26] });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores', 'ph'])];
  }],
  // 7. Linyeler sütunlarda, çizgisiz, birimler satır başlığında
  'devrik-cizgisiz': [(sh) => {
    const b = mk('KP-1', 8, 8), H = [['Devre no', (r) => r.no], ['Kurulu güç kW', (r) => tr(r.P)], ['Otomat', (r) => `${r.curve}${r.In}A`], ['Kablo', cu], ['Uzunluk m', (r) => r.L], ['Yükün cinsi', (r) => r.desc.slice(0, 9)]];
    sh.T('KP-1 PANO YÜK TABLOSU', 0, 4, { h: 1.6 });
    H.forEach(([s, f], k) => { sh.T(s, 0, -k * 2.2); b.rows.forEach((r, i) => sh.T(f(r), 20 + i * 11, -k * 2.2, { ha: 1 })); });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores', 'L'])];
  }],
  // 8. Sanayi: TMŞ "3x40/25 A" (gövde / ayar), azaltılmış nötr kesitleri
  'sanayi-govde-ayar': [(sh) => {
    const b = mk('MCC-1', 7, 9, { main: 160 }), FR = (n) => (n <= 40 ? 40 : 63);
    b.rows.forEach((r, i) => Object.assign(r, { P: [11, 15, 5.5, 22, 7.5, 18.5, 4][i], ph: 0, In: [25, 32, 16, 50, 20, 40, 10][i], S: [6, 10, 2.5, 16, 4, 10, 2.5][i], cores: 4, desc: ['Kompresör 1', 'Vinç', 'Aspiratör', 'Enjeksiyon', 'Konveyör', 'Soğutma', 'Pompa'][i] }));
    b.sum = 83.5;
    sh.T('MCC-1 KUVVET PANOSU YÜKLEME CETVELİ', 0, 2, { h: 1.5 });
    sh.grid(0, 0, [6, 20, 10, 14, 18, 10], [['NO', 'MAKİNE ADI', 'GÜÇ kW', 'TMŞ', 'KABLO (NYY)', 'BOY (m)'], ...b.rows.map((r) => [r.no, r.desc, tr(r.P), `3x${FR(r.In)}/${r.In} A`, `4x${tr(r.S)}`, r.L])]);
    return [say(b, ['P', 'In', 'S', 'cores', 'L'])];
  }],
  // 9. Koruma ve KAK birleşik yazılışları: "C16A-6kA", "4x25A 30mA"
  'kesme-gucu-birlesik': [(sh) => {
    const b = mk('DP-4', 9, 10);
    sh.T('DP-4 YÜKLEME CETVELİ', 0, 2, { h: 1.5 });
    sh.grid(0, 0, [6, 24, 9, 12, 15, 16], [['No', 'Açıklama', 'Güç', 'MCB', 'RCCB', 'Kablo'], ...b.rows.map((r) => [`${r.no}`, r.desc, `${tr(r.P)} kW`, `${r.curve}${r.In}A-6kA`, r.ph ? `2x25A ${r.rcd}mA` : `4x40A ${r.rcd}mA`, `${cu(r)} mm² NYM`])]);
    return [say(b, ['P', 'In', 'curve', 'rcd', 'S', 'cores'])];
  }],
  // 10. kVA sütunu, Yedek satırlar, genel toplam, eşzamanlılık
  'kva-yedek-toplam': [(sh) => {
    const b = mk('DP-5', 7, 11, { spare: 3 });
    sh.T('DP-5 YÜK CETVELİ', 0, 2, { h: 1.5 });
    const y = sh.grid(0, 0, [6, 22, 9, 9, 12, 12], [['Sıra', 'Yük', 'kVA', 'kW', 'Sigorta', 'Kablo'], ...b.rows.map((r) => (r.spare ? [r.no, 'YEDEK', '-', '-', `${r.curve} ${r.In}A`, '-'] : [r.no, r.desc, tr(r.P / 0.8), tr(r.P), `${r.curve} ${r.In}A`, cu(r)])), ['', 'GENEL TOPLAM', tr(b.sum / 0.8), tr(b.sum), '', '']]);
    sh.T('Eşzamanlılık katsayısı: 0,6', 0, y - 2); sh.T(`Talep gücü: ${tr(b.demand)} kW`, 0, y - 4);
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'], ['sum', 'demand'])];
  }],
  // 11. Almanca Stromkreisliste
  'almanca-stromkreisliste': [(sh) => {
    const b = mk('UV-1', 9, 12, { no: (i) => `F${i}` }), D = { aydınlatma: 'Beleuchtung', priz: 'Steckdosen' };
    sh.T('Stromkreisverteiler UV-1', 0, 2, { h: 1.5 });
    sh.grid(0, 0, [9, 22, 11, 14, 15, 10, 10], [['Strom-kreis', 'Bezeichnung', 'Leistung [kW]', 'LS-Schalter', 'Leitung', 'Länge [m]', 'RCD'], ...b.rows.map((r) => [r.no, Object.entries(D).find(([k]) => r.desc.includes(k))?.[1] || 'Gerät', tr(r.P), `${r.curve} ${r.In} A`, `NYM-J ${r.cores}x${tr(r.S)}`, r.L, `${r.rcd / 1000}`.replace('.', ',') + ' A'])]);
    return [say(b, ['P', 'In', 'curve', 'S', 'cores', 'L', 'rcd'])];
  }],
  // 12. Fransızca tablo
  'fransizca-tableau': [(sh) => {
    const b = mk('TD-1', 8, 13);
    sh.T('TABLEAU DIVISIONNAIRE TD-1', 0, 2, { h: 1.5 });
    sh.grid(0, 0, [9, 24, 14, 14, 14, 12], [['Repère', 'Désignation', 'Puissance (W)', 'Disjoncteur', 'Section (mm²)', 'Longueur (m)'], ...b.rows.map((r) => [r.no, /aydınlatma/.test(r.desc) ? 'Éclairage' : 'Prises de courant', w(r.P), `${r.curve}${r.In}`, `${r.cores}G${tr(r.S)}`, r.L])]);
    return [say(b, ['P', 'In', 'curve', 'S', 'cores', 'L'])];
  }],
  // 13. ABD panelboard: iki yüz, tek/çift numaralar, "20/1", ortada faz harfi
  'abd-panelboard': [(sh) => {
    const b = mk('LP-1', 12, 14, { main: 100 });
    b.rows.forEach((r, i) => Object.assign(r, { ph: 1 + (Math.floor(i / 2) % 3), In: r.In > 20 ? 20 : r.In, desc: ['LIGHTING', 'RECEPTACLES', 'WATER HEATER', 'EXHAUST FAN'][i % 4] }));
    sh.T('PANELBOARD SCHEDULE', 20, 6, { h: 1.6 }); sh.T('PANEL: LP-1', 0, 4); sh.T('MAINS: 100A MCB', 30, 4); sh.T('208/120V, 3PH, 4W', 60, 4);
    sh.grid(0, 0, [5, 18, 8, 7, 4, 7, 8, 18, 5], [['CKT', 'DESCRIPTION', 'LOAD VA', 'BKR/P', 'PH', 'BKR/P', 'LOAD VA', 'DESCRIPTION', 'CKT'], ...Array.from({ length: 6 }, (_, i) => { const l = b.rows[2 * i], r = b.rows[2 * i + 1]; return [l.no, l.desc, w(l.P), `${l.In}/1`, 'ABC'[i % 3], `${r.In}/1`, w(r.P), r.desc, r.no]; })]);
    return [say(b, ['In'], ['main'])];
  }],
  // 14. İngiliz dağıtım panosu çizelgesi: yol başına L1/L2/L3 alt satırı, kablo "2.5/1.5" (faz/toprak)
  'ingiliz-yol-faz': [(sh) => {
    const b = mk('DB-1', 9, 15); b.rows.forEach((r, i) => { r.no = `${1 + Math.floor(i / 3)}L${1 + (i % 3)}`; r.ph = 1 + (i % 3); });
    sh.T('DISTRIBUTION BOARD REF: DB-1', 0, 4, { h: 1.4 }); sh.T('Incomer: 63A TPN', 40, 4);
    sh.grid(0, 0, [8, 7, 7, 12, 12, 10, 26], [['Circuit Ref', 'Type', 'In (A)', 'Live/CPC (mm²)', 'RCD IΔn (mA)', 'Load kW', 'Circuit Description'], ...b.rows.map((r) => [r.no, r.curve, r.In, `${en(r.S)}/1.5`, r.rcd, en(r.P), 'Ring final / lighting'])]);
    return [say(b, ['P', 'In', 'curve', 'S', 'rcd'], ['main'])];
  }],
  // 15. Bir paftada dört pano, ikisi yan yana ikisi altta, dar aralıklı
  'dort-pano-bir-pafta': [(sh) => {
    const bs = [mk('DP-1', 6, 1), mk('DP-2', 8, 2), mk('DP-3', 5, 3), mk('DP-4', 7, 4)];
    bs.forEach((b, i) => { const x = (i % 2) * 66, y = -Math.floor(i / 2) * 26; sh.grid(x, y, [5, 20, 9, 10, 10, 8], [[{ s: `${b.name} YÜKLEME CETVELİ`, span: 6, ha: 1 }], ['No', 'Açıklama', 'Güç (W)', 'Sigorta', 'Kablo', 'Faz'], ...b.rows.map((r) => [r.no, r.desc, w(r.P), `${r.In} A`, cu(r), RST[r.ph]])]); });
    return bs.map((b) => say(b, ['P', 'In', 'S', 'cores', 'ph']));
  }],
  // 16. 90° dönük, çizgili, mm (1/50 pafta: yazı 125 mm)
  'donuk-90-mm': [(sh) => {
    const b = mk('DP-6', 9, 5);
    sh.T('DP-6 YÜKLEME CETVELİ', 0, 2, { h: 1.5 });
    sh.grid(0, 0, [6, 24, 10, 10, 12, 10], [['No', 'Açıklama', 'Güç (kW)', 'Sigorta (A)', 'Kablo (mm²)', 'KAK (mA)'], ...b.rows.map((r) => [r.no, r.desc, tr(r.P), r.In, cu(r), r.rcd])]);
    return [say(b, ['P', 'In', 'S', 'cores', 'rcd'])];
  }, { u: 125, turn: 90 }],
  // 17. Metre ölçekli çizim, 270° dönük, LWPOLYLINE yerine çizgi, yazı 0,1 m
  'donuk-270-metre': [(sh) => {
    const b = mk('DP-7', 8, 6);
    sh.T('PANO ADI : DP-7', 0, 2, { h: 1.3 });
    sh.grid(0, 0, [8, 24, 10, 10, 12], [['Linye', 'Mahal', 'Güç W', 'Otomat', 'Kesit'], ...b.rows.map((r) => [`L${r.no}`, r.desc, w(r.P), `1x${r.In}A`, cu(r)])]);
    b.rows.forEach((r) => { r.no = `L${r.no}`; });
    return [say(b, ['P', 'In', 'S', 'cores'])];
  }, { u: 0.1, units: 6, turn: 270 }],
  // 18. Linye başına öznitelikli blok; başlık ayrı yazılar
  'oznitelikli-blok': [(sh) => {
    const b = mk('DP-8', 9, 7), X = [0.5, 6.5, 28.5, 38.5, 48.5];
    sh.T('DP-8 PANO YÜKLEME CETVELİ', 0, 3, { h: 1.5 });
    ['No', 'Açıklama', 'Güç', 'Sigorta', 'Kablo'].forEach((s, c) => sh.T(s, X[c], 0.5));
    b.rows.forEach((r, i) => sh.B('CETVEL_SATIR', 0, -(i + 1) * 2, [['NO', r.no, X[0], 0.5], ['ACIKLAMA', r.desc, X[1], 0.5], ['GUC', `${w(r.P)} W`, X[2], 0.5], ['SIGORTA', `${r.curve}${r.In}`, X[3], 0.5], ['KABLO', cu(r), X[4], 0.5]], [[0, 0, 60, 0], [0, 2, 60, 2], [0, 0, 0, 2], [60, 0, 60, 2]]));
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'])];
  }],
  // 19. Uzun cetvel iki sütuna bölünmüş, ikinci parçada başlık yok
  'iki-sutuna-bolunmus': [(sh) => {
    const b = mk('DP-9', 16, 8), W = [5, 22, 9, 10, 10], R = (r) => [r.no, r.desc, tr(r.P), `${r.curve}${r.In}`, cu(r)];
    sh.T('DP-9 YÜKLEME CETVELİ', 0, 2, { h: 1.5 });
    sh.grid(0, 0, W, [['No', 'Açıklama', 'Güç (kW)', 'Sigorta', 'Kablo'], ...b.rows.slice(0, 8).map(R)]);
    sh.grid(62, 0, W, b.rows.slice(8).map(R));
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'])];
  }],
  // 20. Yanında lejant tablosu ve antet, notlar altta
  'lejant-antet-yaninda': [(sh) => {
    const b = mk('DP-10', 9, 9);
    sh.T('DP-10 YÜKLEME CETVELİ', 0, 2, { h: 1.5 });
    const y = sh.grid(0, 0, [6, 22, 10, 10, 12], [['No', 'Açıklama', 'Güç (W)', 'Sigorta', 'Kablo'], ...b.rows.map((r) => [r.no, r.desc, w(r.P), `${r.curve}${r.In}`, cu(r)])]);
    sh.grid(63, 0, [8, 24, 8], [[{ s: 'LEJANT', span: 3, ha: 1 }], ['SEMBOL', 'AÇIKLAMA', 'ADET'], ['', 'Etanj priz 16A', 12], ['', 'Tavan armatürü 2x18W', 24], ['', 'KAK 30 mA', 2], ['', 'Kablo 3x2,5 NYM', 180]]);
    sh.grid(63, -16, [12, 28], [['PROJE', 'KONUT ELEKTRİK PROJESİ'], ['PAFTA NO', 'E-03'], ['ÖLÇEK', '1/50'], ['TARİH', '12.05.2026'], ['MÜHENDİS', 'A. YILMAZ']]);
    ['NOTLAR:', '1- Prizler 40 cm yüksekliğe konacaktır.', '2- Aydınlatma 3x1,5 mm² NYM kablo ile yapılacaktır.', '3- Bütün linyelerde 30 mA KAK bulunacaktır.'].forEach((s, i) => sh.T(s, 0, y - 3 - i * 2));
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'])];
  }],
  // 21. Başlık altta, satırlar yukarı doğru
  'baslik-altta': [(sh) => {
    const b = mk('DP-11', 7, 10);
    sh.grid(0, 0, [6, 22, 10, 10, 12], [...[...b.rows].reverse().map((r) => [r.no, r.desc, tr(r.P), `${r.curve}${r.In}`, cu(r)]), ['No', 'Açıklama', 'Güç (kW)', 'Sigorta', 'Kablo'], [{ s: 'DP-11 YÜKLEME CETVELİ', span: 5, ha: 1 }]]);
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'])];
  }],
  // 22. Bir linye iki yazı satırı: kablo tipi üstte kesit altta, açıklama iki satır
  'hucrede-iki-satir': [(sh) => {
    const b = mk('DP-12', 7, 11), W = [6, 18, 10, 11, 12];
    sh.T('DP-12 YÜKLEME CETVELİ', 0, 2, { h: 1.5 });
    sh.grid(0, 0, W, [['No', 'Açıklama', 'Güç (kW)', 'Sigorta', 'Kablo'], ...b.rows.map((r) => [r.no, '', tr(r.P), `${r.curve}${r.In}`, ''])], { heights: [2, ...Array(7).fill(4)] });
    b.rows.forEach((r, i) => { const y = -2 - i * 4; sh.T(r.desc.split(' ')[0], 6.5, y - 1.5); sh.T(r.desc.split(' ').slice(1).join(' ') || 'zemin kat', 6.5, y - 3.3); sh.T('NYM', 45.5, y - 1.5); sh.T(cu(r), 45.5, y - 3.3); });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'])];
  }],
  // 23. Tek damar yazılışı "3(1x2,5)", "H07Z1-K", "1P C16 6kA", iki sözcüklü resmî başlıklar
  'tek-damar-yazilisi': [(sh) => {
    const b = mk('DP-13', 9, 12);
    sh.T('DP-13 DAĞITIM PANOSU YÜKLEME ÇİZELGESİ', 0, 2, { h: 1.5 });
    sh.grid(0, 0, [8, 24, 12, 18, 22], [['DEVRE NO', 'TÜKETİCİ', 'KURULU GÜÇ (kW)', 'KORUMA ELEMANI', 'İLETKEN TİPİ VE KESİTİ'], ...b.rows.map((r) => [r.no, r.desc, tr(r.P), `${r.ph ? '1P' : '3P'} ${r.curve}${r.In} 6kA`, `H07Z1-K ${r.cores}(1x${tr(r.S)}) mm²`])]);
    return [say(b, ['P', 'In', 'curve', 'S'])];
  }],
  // 24. Gruplu: "AYDINLATMA LİNYELERİ" ara başlıkları ve ara toplamlar
  'gruplu-ara-toplam': [(sh) => {
    const b = mk('DP-14', 9, 13), G = [['AYDINLATMA LİNYELERİ', (r) => /aydınlatma/.test(r.desc)], ['PRİZ VE KUVVET LİNYELERİ', (r) => !/aydınlatma/.test(r.desc)]], rows = [];
    b.rows = G.flatMap(([, f]) => b.rows.filter(f)).map((r, i) => ({ ...r, no: String(i + 1) }));
    for (const [s, f] of G) { const l = b.rows.filter(f); rows.push([{ s, span: 5 }], ...l.map((r) => [r.no, r.desc, tr(r.P), `${r.curve}${r.In}`, cu(r)]), [{ s: 'ARA TOPLAM', span: 2, ha: 2 }, tr(l.reduce((a, r) => a + r.P, 0)), '', '']); }
    sh.T('DP-14 YÜKLEME CETVELİ', 0, 2, { h: 1.5 });
    sh.grid(0, 0, [6, 24, 10, 10, 12], [['No', 'Açıklama', 'Güç (kW)', 'Sigorta', 'Kablo'], ...rows, [{ s: 'GENEL TOPLAM', span: 2, ha: 2 }, tr(b.sum), '', '']]);
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'], ['sum'])];
  }],
  // 25. Hesap cetveli: kurulu ve talep gücü, cos φ, yük akımı ve şalter akımı yan yana, gerilim düşümü
  'hesap-cetveli-akimli': [(sh) => {
    const b = mk('DP-15', 9, 14);
    sh.T('DP-15 PANOSU HESAP CETVELİ', 0, 2, { h: 1.5 });
    sh.grid(0, 0, [6, 22, 9, 8, 9, 7, 8, 9, 12, 9, 7], [['No', 'Açıklama', 'Kurulu', 'Talep', 'Talep', 'Cosφ', 'Akım', 'Şalter', 'Kablo', 'Uzunluk', '%e'], ['', '', 'Güç (kW)', 'Faktörü', 'Gücü (kW)', '', '(A)', '(A)', '(mm²)', '(m)', ''], ...b.rows.map((r) => [r.no, r.desc, tr(r.P), '0,8', tr(+(r.P * 0.8).toFixed(2)), '0,9', tr(+(amps(r) * 0.8 / 0.9).toFixed(1)), r.In, cu(r), r.L, '0,85'])]);
    return [say(b, ['P', 'In', 'S', 'cores', 'L'])];
  }],
  // 26. IEC işaretli devreler "-1F1", faz akımı sütunları L1 L2 L3 (A), kablo no sütunu tuzağı
  'iec-faz-akimi': [(sh) => {
    const b = mk('MDB-2', 9, 15, { no: (i) => `1F${i}` });
    sh.T('MDB-2 PANEL LOAD LIST', 0, 2, { h: 1.5 });
    sh.grid(0, 0, [7, 22, 9, 7, 7, 7, 10, 12, 14], [['Item', 'Consumer', 'Pn [kW]', 'L1 [A]', 'L2 [A]', 'L3 [A]', 'Breaker', 'Cable No', 'Cross-section'], ...b.rows.map((r, i) => [`-${r.no}`, r.desc, en(r.P), ...[1, 2, 3].map((k) => (!r.ph || r.ph === k ? en(+amps(r).toFixed(1)) : '')), `${r.curve}${r.In}A`, `W${100 + i}`, `${r.cores}x${en(r.S)} mm²`])]);
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'])];
  }],
};

/** Çıkış çizgisi boyunca dikey yazı */
const V = (sh, s, x, y, o) => sh.T(s, x, y, { rot: 90, ...o });
export const DIAGRAMS = {
  // 1. Çıkışlar aşağı, değerler çizginin altındaki şerit cetvelde (linye no, güç, kesit, açıklama)
  'altinda-serit': [(sh) => {
    const b = mk('DP-1', 8, 1), p = 10;
    sh.T('DP-1 TEK HAT ŞEMASI', 0, 14, { h: 1.6 }); sh.L(18, 0, 18 + 8 * p, 0); sh.L(23, 0, 23, 10); sh.T(`3x${b.main}A`, 24, 5);
    b.rows.forEach((r, i) => { const x = 23 + i * p; sh.L(x, 0, x, -20); sh.T(`${r.curve}${r.In}A`, x + 0.6, -8); });
    sh.grid(0, -20, [18, ...Array(8).fill(p)], [['LİNYE NO', ...b.rows.map((r) => ({ s: r.no, ha: 1 }))], ['GÜÇ (W)', ...b.rows.map((r) => ({ s: w(r.P), ha: 1 }))], ['KESİT', ...b.rows.map((r) => ({ s: cu(r), ha: 1 }))], ['FAZ', ...b.rows.map((r) => ({ s: RST[r.ph], ha: 1 }))]]);
    return [say(b, ['P', 'In', 'curve', 'S', 'cores', 'ph'], ['main'])];
  }],
  // 2. Çıkış başına tek MTEXT (üç satır)
  'cikis-basina-mtext': [(sh) => {
    const b = mk('DP-2', 7, 2), p = 16;
    sh.T('{\\fArial|b1;DP-2 PANOSU TEK HAT ŞEMASI}', 0, 16, { m: true, h: 1.5 }); sh.L(0, 0, 7 * p, 0); sh.L(8, 0, 8, 9); sh.T('ANA ŞALTER\\P3x63A', 9, 7, { m: true });
    b.rows.forEach((r, i) => { const x = 8 + i * p; sh.L(x, 0, x, -26); sh.T(`${r.no}`, x, -28.5, { ha: 1 }); sh.T(`{\\H1.0x;${r.curve}${r.In}A-6kA}\\P${cu(r)} mm² NYM\\P${w(r.P)} W\\P${r.desc}`, x + 1, -9, { m: true }); });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'], ['main'])];
  }],
  // 3. KAK grupları: ana bara → KAK → alt bara → çıkışlar
  'kak-gruplu': [(sh) => {
    const b = mk('DP-3', 9, 3), p = 9; b.rows.forEach((r) => { if (r.ph === 0) Object.assign(r, { ph: 1, In: 20, S: 4, cores: 3, P: 3 }); r.rcd = 30; });
    b.sum = +b.rows.reduce((a, r) => a + r.P, 0).toFixed(3);
    sh.T('DP-3 TEK HAT ŞEMASI', 0, 20, { h: 1.6 }); sh.L(0, 6, 9 * p, 6); sh.L(40, 6, 40, 15); sh.T('Ana şalter 3x63 A', 41, 10);
    for (let g = 0; g < 3; g++) { const x0 = g * 3 * p; sh.L(x0 + p * 1.5, 6, x0 + p * 1.5, -2); sh.T('4x40A 30mA', x0 + p * 1.5 + 0.6, 1.5); sh.L(x0 + 2, -2, x0 + 3 * p - 2, -2); }
    b.rows.forEach((r, i) => { const x = (i + 0.5) * p; sh.L(x, -2, x, -30); V(sh, `${r.curve}${r.In}`, x - 0.5, -10); V(sh, `${cu(r)} NYM`, x - 0.5, -24); V(sh, `${tr(r.P)} kW`, x + 1.6, -24); sh.T(r.no, x, -32, { ha: 1 }); });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores', 'rcd'], ['main'])];
  }],
  // 4. Çıkışlar sağa, yanında lejant ve antet
  'saga-lejant-antet': [(sh) => {
    const b = mk('DP-4', 8, 4), p = 4;
    sh.T('DP-4 TEK HAT ŞEMASI', 0, 8, { h: 1.6 }); sh.L(16, 2, 16, -8 * p); sh.L(0, -12, 16, -12); sh.T(`TMŞ 3x${b.main}A`, 2, -11.4);
    b.rows.forEach((r, i) => { const y = -i * p; sh.L(16, y, 70, y); sh.T(`${r.ph ? 1 : 3}x${r.In}A ${r.curve}`, 20, y + 0.5); sh.T(`${cu(r)} NYM`, 32, y + 0.5); sh.T(`${w(r.P)} W`, 46, y + 0.5); sh.T(`${r.L} m`, 58, y + 0.5); sh.T(`${r.no}`, 71.5, y - 0.5); sh.T(r.desc, 75, y - 0.5); });
    sh.grid(110, 4, [10, 26], [[{ s: 'LEJANT', span: 2 }], ['', 'Otomatik sigorta 1x16A'], ['', 'Kaçak akım rölesi 4x40A 30mA'], ['', 'Pako şalter 3x25A']]);
    sh.grid(110, -14, [12, 24], [['PROJE', 'İŞ YERİ PROJESİ'], ['PAFTA', 'E-05'], ['ÖLÇEK', 'ÖLÇEKSİZ']]);
    return [say(b, ['P', 'In', 'curve', 'S', 'cores', 'L'], ['main'])];
  }],
  // 5. Baranın iki yanına çıkış
  'iki-yana': [(sh) => {
    const b = mk('DP-5', 10, 5), p = 12;
    sh.T('DP-5 TEK HAT ŞEMASI', 0, 34, { h: 1.6 }); sh.L(0, 0, 6 * p, 0); sh.L(5.7 * p, 0, 5.7 * p, 26); sh.T('ANA ŞALTER 3x63A', 5.7 * p + 1, 12);
    b.rows.forEach((r, i) => { const up = i % 2, x = 6 + Math.floor(i / 2) * p, s = up ? 1 : -1; sh.L(x, 0, x, s * 22); [`${r.curve}${r.In}`, cu(r), `${tr(r.P)} kW`].forEach((q, k) => sh.T(q, x + 0.7, s * (6 + k * 4))); sh.T(r.no, x, s * 24 - (up ? 0 : 1), { ha: 1 }); });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'], ['main'])];
  }],
  // 6. Bütün pafta 90° dönük, mm ölçek
  'donuk-90': [(sh) => {
    const b = mk('DP-6', 8, 6), p = 11;
    sh.T('DP-6 TEK HAT ŞEMASI', 0, 14, { h: 1.6 }); sh.L(0, 0, 8 * p, 0); sh.L(6, 0, 6, 10); sh.T('3x63 A', 7, 5);
    b.rows.forEach((r, i) => { const x = 6 + i * p; sh.L(x, 0, x, -24); sh.T(`${r.curve}${r.In}A`, x + 0.6, -7); sh.T(cu(r), x + 0.6, -12); sh.T(`${w(r.P)}W`, x + 0.6, -17); sh.T(`${r.no}`, x, -27, { ha: 1 }); });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'], ['main'])];
  }, { u: 125, turn: 90 }],
  // 7. Almanca Verteilerplan, "-F1 B16"
  'almanca-verteilerplan': [(sh) => {
    const b = mk('UV-1', 8, 7, { no: (i) => `F${i}` }), p = 13;
    sh.T('Übersichtsschaltplan UV-1', 0, 14, { h: 1.6 }); sh.L(0, 0, 8 * p, 0); sh.L(6, 0, 6, 10); sh.T('Hauptschalter 63 A', 7, 5);
    b.rows.forEach((r, i) => { const x = 6 + i * p; sh.L(x, 0, x, -26); sh.T(`-${r.no}`, x + 0.6, -5); sh.T(`${r.curve} ${r.In} A`, x + 0.6, -7); sh.T(`NYM-J ${r.cores}x${tr(r.S)}`, x + 0.6, -14); sh.T(`${tr(r.P)} kW`, x + 0.6, -18); sh.T('Steckdosen', x + 0.6, -22); });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'], ['main'])];
  }],
  // 8. Metre ölçek, sürekli çizgi yerine polyline, şalterler öznitelikli blok
  'metre-salter-blok': [(sh) => {
    const b = mk('DP-8', 7, 8), p = 10;
    sh.T('PANO: DP-8', 0, 14, { h: 1.5 }); sh.P([[0, 0], [7 * p, 0]]); sh.P([[5, 0], [5, 10]]); sh.B('ANASALTER', 5, 4, [['AKIM', '3x63A', 1.2, 0]], [[-1, -1, 1, 1]]);
    b.rows.forEach((r, i) => { const x = 5 + i * p; sh.P([[x, 0], [x, -6]]); sh.B('SIGORTA', x, -7, [['AKIM', `${r.curve}${r.In}A`, 1.2, -0.5]], [[0, 1, 0.8, -0.6], [0, -1, 0, -2]]); sh.P([[x, -9], [x, -24]]); V(sh, `NYM ${cu(r)}`, x - 0.5, -22); V(sh, `${w(r.P)}W`, x + 1.6, -22); sh.T(`L${r.no}`, x, -26.5, { ha: 1 }); });
    b.rows.forEach((r) => { r.no = `L${r.no}`; });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'], ['main'])];
  }, { u: 0.1, units: 6 }],
  // 9. Çıkış başına tek öznitelikli blok
  'cikis-blok': [(sh) => {
    const b = mk('DP-9', 8, 9), p = 11;
    sh.T('DP-9 TEK HAT ŞEMASI', 0, 12, { h: 1.6 }); sh.L(0, 0, 8 * p, 0); sh.L(5, 0, 5, 8); sh.T(`3x${b.main}A`, 6, 4);
    b.rows.forEach((r, i) => sh.B('LINYE', 5 + i * p, 0, [['SIGORTA', `${r.curve}${r.In}`, 0.8, -8], ['KABLO', cu(r), 0.8, -13], ['GUC', `${tr(r.P)}kW`, 0.8, -17], ['NO', r.no, 0, -25, { ha: 1 }]], [[0, 0, 0, -22]]));
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'], ['main'])];
  }],
  // 10. Yan yana iki pano, ortak pafta çerçevesi, dar aralık
  'iki-pano-cerceve': [(sh) => {
    const bs = [mk('DP-1', 6, 10), mk('DP-2', 7, 11)], p = 10; sh.R(-10, -40, 160, 26);
    bs.forEach((b, k) => { const x0 = k * 72; sh.T(`${b.name} TEK HAT ŞEMASI`, x0, 14, { h: 1.6 }); sh.L(x0, 0, x0 + b.rows.length * p, 0); sh.L(x0 + 5, 0, x0 + 5, 9); sh.T(`3x${b.main}A`, x0 + 6, 5); b.rows.forEach((r, i) => { const x = x0 + 5 + i * p; sh.L(x, 0, x, -24); sh.T(`${r.curve}${r.In}`, x + 0.6, -7); sh.T(cu(r), x + 0.6, -12); sh.T(`${tr(r.P)}kW`, x + 0.6, -17); sh.T(r.no, x, -27, { ha: 1 }); }); });
    return bs.map((b) => say(b, ['P', 'In', 'curve', 'S', 'cores'], ['main']));
  }],
  // 11. Başlıksız: pano adı yalnız besleme ucundaki kutuda, "PANOSU" ayrı yazı
  'basliksiz-ad-kutuda': [(sh) => {
    const b = mk('DP-11', 7, 12), p = 11;
    sh.R(0, 10, 12, 15); sh.T('DP-11', 3, 12.8); sh.T('PANOSU', 3, 11); sh.L(0, 0, 7 * p, 0); sh.L(6, 0, 6, 10); sh.T('3x63A', 7, 5);
    b.rows.forEach((r, i) => { const x = 6 + i * p; sh.L(x, 0, x, -24); sh.T(`${r.curve}${r.In}A`, x + 0.6, -7); sh.T(cu(r), x + 0.6, -12); sh.T(`${w(r.P)} W`, x + 0.6, -17); sh.T(r.no, x, -27, { ha: 1 }); });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'], ['main'])];
  }],
  // 12. Numara daire içinde, açıklama iki dikey satır, "3x40/25 A" TMŞ
  'daire-no-govde-ayar': [(sh) => {
    const b = mk('KP-2', 6, 13), p = 12; b.rows.forEach((r, i) => Object.assign(r, { P: [11, 15, 5.5, 22, 7.5, 18.5][i], ph: 0, In: [25, 32, 16, 50, 20, 40][i], S: [6, 10, 2.5, 16, 4, 10][i], cores: 4 }));
    b.sum = 79.5;
    sh.T('KP-2 KUVVET PANOSU TEK HAT ŞEMASI', 0, 16, { h: 1.6 }); sh.L(0, 0, 6 * p, 0); sh.L(6, 0, 6, 10); sh.T('TMŞ 3x160/125 A', 7, 5);
    b.main = 125;
    b.rows.forEach((r, i) => { const x = 6 + i * p; sh.L(x, 0, x, -26); V(sh, `3x${r.In <= 40 ? 40 : 63}/${r.In} A`, x - 0.5, -12); V(sh, `NYY 4x${tr(r.S)} mm²`, x - 0.5, -25); V(sh, `${tr(r.P)} kW`, x + 1.6, -25); V(sh, r.desc.split(' ')[0], x + 3.2, -25); V(sh, 'zemin kat', x + 4.8, -25); sh.O(x, -28, 1.6); sh.T(r.no, x, -28.5, { ha: 1 }); });
    return [say(b, ['P', 'In', 'S', 'cores'])];
  }],
  // 13. Sayı ve birim ayrı yazı; hafif kaymış
  'birim-ayri': [(sh) => {
    const b = mk('DP-13', 7, 14), p = 14;
    sh.T('DP-13 TEK HAT ŞEMASI', 0, 14, { h: 1.6 }); sh.L(0, 0, 7 * p, 0); sh.L(6, 0, 6, 10); sh.T('3x63', 7, 5); sh.T('A', 10.6, 5);
    b.rows.forEach((r, i) => { const x = 6 + i * p; sh.L(x, 0, x, -24); sh.T(`${r.curve}${r.In}`, x + 0.6, -7); sh.T('A', x + 3.4, -7.1); sh.T(cu(r), x + 0.6, -12); sh.T('mm²', x + 5.4, -11.9); sh.T(tr(r.P), x + 0.6, -17); sh.T('kW', x + 3.8, -17); sh.T(r.no, x, -27, { ha: 1 }); });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'], ['main'])];
  }],
  // 14. İki kademe: ana pano ile UPS panosu aynı şemada, alt baradan ayrı çıkışlar; kesintili bara
  'ana-ve-ups-bara': [(sh) => {
    const a = mk('ADP', 5, 15), u = mk('UPS-1', 5, 16), p = 11;
    sh.T('ADP TEK HAT ŞEMASI', 0, 14, { h: 1.6 }); sh.L(0, 0, 6 * p, 0); sh.L(6, 0, 6, 10); sh.T(`3x${a.main}A`, 7, 5);
    const out = (b, x0, y0) => b.rows.forEach((r, i) => { const x = x0 + 6 + i * p; sh.L(x, y0, x, y0 - 24); sh.T(`${r.curve}${r.In}`, x + 0.6, y0 - 7); sh.T(cu(r), x + 0.6, y0 - 12); sh.T(`${tr(r.P)}kW`, x + 0.6, y0 - 17); sh.T(r.no, x, y0 - 27, { ha: 1 }); });
    out(a, 0, 0);
    sh.L(80, 0, 80 + 6 * p, 0); sh.L(86, 0, 86, 10); sh.T(`3x${u.main}A`, 87, 5); sh.T('UPS-1 TEK HAT ŞEMASI', 80, 14, { h: 1.6 }); out(u, 80, 0);
    return [say(a, ['P', 'In', 'curve', 'S', 'cores'], ['main']), say(u, ['P', 'In', 'curve', 'S', 'cores'], ['main'])];
  }],
};
void blank;

test('birinci kör takım: yanlış okuma, yanlış çelişki ve yanlış "aynı" yok', () => {
  const r = runSet([['schedule', SCHEDULES], ['diagram', DIAGRAMS]]);
  if (process.env.CAPRAZ_DOKUM) console.log(show(r));
  assert.ok(Object.keys(SCHEDULES).length >= 20 && Object.keys(DIAGRAMS).length >= 12);
  assert.deepEqual(r.rows.filter((x) => x.verdict === 'YANLIŞ').map((x) => `${x.name}: ${x.notes.join(' | ')}`), []);
});
