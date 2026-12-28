// Çapraz kontrol, ikinci kör takım: 10 cetvel ve 8 tek hat düzeni, birinci takımdakilerden başka türden.
// Okuyucular birinci takıma göre onarıldıktan SONRA yazıldı, BİR KEZ çalıştırıldı; ilk sonuç docs/arastirma/2026-12-28-capraz-kontrol.md içindedir.
// Düzenler okuyucuya göre DEĞİŞTİRİLMEZ.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mk, say, tr, en, runSet, show } from './rc10-capraz-ortak.test.js';

const w = (p) => Math.round(p * 1000), RST = ['RST', 'R', 'S', 'T'];
const cu = (r) => (r.spare ? '' : `${r.cores}x${tr(r.S)}`);
const thousand = (v) => String(v).replace(/\B(?=(\d{3})+$)/g, '.');
const poles = (r) => (r.ph ? 1 : 3);

export const SCHEDULES = {
  // 1. Her sütun tek MTEXT: satırlar paragraf, çizgi yalnız dış çerçeve
  'sutun-basina-mtext': [(sh) => {
    const b = mk('DP-21', 9, 21), X = [0, 7, 30, 42, 54];
    sh.T('DP-21 PANOSU YÜKLEME CETVELİ', 0, 4, { h: 1.5 }); ['NO', 'AÇIKLAMA', 'GÜÇ (kW)', 'SİGORTA', 'KABLO'].forEach((s, i) => sh.T(s, X[i], 0));
    [b.rows.map((r) => r.no), b.rows.map((r) => r.desc), b.rows.map((r) => tr(r.P)), b.rows.map((r) => `${r.curve}${r.In}`), b.rows.map(cu)].forEach((c, i) => sh.T(c.join('\\P'), X[i], -1.5, { m: true }));
    sh.R(-1, 2, 68, -2 - 9 * 5 / 3);
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'])];
  }],
  // 2. Kısaltmalı başlık, yalnız yatay çizgi, güç her hücrede birimiyle ve binlik noktayla
  'kisaltma-binlik-nokta': [(sh) => {
    const b = mk('ZK-DP', 10, 22, { spare: 1 });
    sh.T('ZK-DP PANOSU YÜK DAĞILIM TABLOSU', 0, 2, { h: 1.4 });
    sh.grid(0, 0, [6, 24, 12, 10, 14, 9], [['S.NO', 'YÜKÜN CİNSİ', 'K.GÜÇ', 'SİG.', 'İLETKEN', 'FAZ'], ...b.rows.map((r) => [r.no, r.spare ? 'YEDEK' : r.desc.toUpperCase(), r.spare ? '-' : `${thousand(w(r.P))} W`, `${poles(r)}x${r.In} A`, r.spare ? '-' : `${cu(r)} NYM`, r.spare ? '' : RST[r.ph]]), ['', 'TOPLAM', `${thousand(w(b.sum))} W`, '', '', '']], { lines: 'rows' });
    return [say(b, ['P', 'In', 'S', 'cores', 'ph'], ['sum'])];
  }],
  // 3. İki paftaya bölünmüş cetvel: ikinci parçanın başlığı "DP-23 (DEVAMI)"
  'devami-parcasi': [(sh) => {
    const b = mk('DP-23', 14, 23), W = [6, 22, 10, 10, 12], H = ['Linye', 'Açıklama', 'Güç (W)', 'Otomat', 'Kesit'], R = (r) => [r.no, r.desc, w(r.P), `${r.curve}${r.In}`, cu(r)];
    sh.T('DP-23 YÜKLEME CETVELİ', 0, 2, { h: 1.4 }); sh.grid(0, 0, W, [H, ...b.rows.slice(0, 8).map(R)]);
    sh.T('DP-23 YÜKLEME CETVELİ (DEVAMI)', 90, 2, { h: 1.4 }); sh.grid(90, 0, W, [H, ...b.rows.slice(8).map(R), [{ s: 'TOPLAM', span: 2 }, w(b.sum), '', '']]);
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'], ['sum'])];
  }],
  // 4. İspanyolca "cuadro de cargas": W, kutup x akım, "2x2,5+TT"
  'ispanyolca-cuadro': [(sh) => {
    const b = mk('CS-1', 8, 24, { no: (i) => `C${i}` });
    sh.T('CUADRO DE CARGAS CS-1', 0, 2, { h: 1.5 });
    sh.grid(0, 0, [9, 24, 13, 14, 16, 12], [['Circuito', 'Descripción', 'Potencia (W)', 'Protección', 'Sección (mm²)', 'Longitud (m)'], ...b.rows.map((r) => [r.no, r.desc, w(r.P), `${r.ph ? 2 : 4}x${r.In} A`, `${r.cores - 1}x${tr(r.S)}+TT`, r.L])]);
    return [say(b, ['P', 'In', 'S', 'L'])];
  }],
  // 5. Uzun şalter ve kablo sözleri: "B tipi 1 kutuplu 16A 6kA", "N2XH 3x2,5 mm² (0,6/1 kV)"
  'uzun-sartname-yazisi': [(sh) => {
    const b = mk('AP-3', 8, 25);
    sh.T('AP-3 PANO CETVELİ', 0, 2, { h: 1.5 });
    sh.grid(0, 0, [8, 22, 14, 28, 26, 24], [['Devre No', 'Kullanım Yeri', 'Kurulu Güç', 'Koruma Elemanı', 'Kablo Tipi ve Kesiti', 'Kaçak Akım'], ...b.rows.map((r) => [r.no, r.desc, `${tr(r.P)} kW`, `${r.curve} tipi ${poles(r)} kutuplu ${r.In}A 6kA`, `N2XH ${cu(r)} mm² (0,6/1 kV)`, `${r.ph ? 2 : 4}x40A ${r.rcd}mA A tipi`])], { rh: 2.4 });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores', 'rcd'])];
  }],
  // 6. Pafta baş aşağı (180°), çizgisiz
  'bas-asagi': [(sh) => {
    const b = mk('DP-26', 7, 26), X = [0, 6, 28, 38, 48], t = (s, x, y, h = 1) => sh.T(s, -x, -y, { rot: 180, h });
    t('DP-26 YÜK CETVELİ', 0, 4, 1.5); ['No', 'Açıklama', 'Güç kW', 'Sigorta', 'Kablo'].forEach((s, i) => t(s, X[i], 0));
    b.rows.forEach((r, k) => [r.no, r.desc, tr(r.P), `${r.curve}${r.In}`, cu(r)].forEach((s, i) => t(s, X[i], -(k + 1) * 2)));
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'])];
  }],
  // 7. Kablo listesi: nereden, nereye, kablo; devre numarası panoyla birlikte "MCC-1/4"
  'kablo-listesi': [(sh) => {
    const b = mk('MCC-1', 8, 27);
    sh.T('MCC-1 KABLO LİSTESİ', 0, 2, { h: 1.5 });
    sh.grid(0, 0, [12, 12, 22, 12, 18, 10, 12], [['Kablo No', 'Nereden', 'Nereye', 'Devre No', 'Kablo Kesiti', 'Boy (m)', 'Şalter (A)'], ...b.rows.map((r, i) => [`K-${101 + i}`, 'MCC-1', r.desc, r.no, `${cu(r)} mm²`, r.L, r.In])]);
    return [say(b, ['In', 'S', 'cores', 'L'])];
  }],
  // 8. Açıklama iki satıra kırılmış, satır aralığı eşit değil, çizgisiz; değerler satırların ortasında
  'aciklama-iki-satir-cizgisiz': [(sh) => {
    const b = mk('DP-28', 8, 28), X = [0, 6, 30, 42, 54]; let y = -3;
    sh.T('DP-28 LİNYE LİSTESİ', 0, 4, { h: 1.5 }); ['No', 'Açıklama', 'Güç (kW)', 'Sigorta', 'Kablo'].forEach((s, i) => sh.T(s, X[i], 0));
    b.rows.forEach((r, k) => {
      const two = k % 3 === 1; if (two) { sh.T(r.desc, X[1], y + 0.8); sh.T('(asma tavan içi)', X[1], y - 0.8); } else sh.T(r.desc, X[1], y);
      [[0, r.no], [2, tr(r.P)], [3, `${r.curve}${r.In}`], [4, cu(r)]].forEach(([i, s]) => sh.T(s, X[i], y)); y -= two ? 4 : 2.6;
    });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'])];
  }],
  // 9. Güç yerine talep sütunu önce, VA ve kW yan yana; kesit "faz / nötr / toprak" ayrı üç sütunda
  'kesit-uc-sutun': [(sh) => {
    const b = mk('GDP', 8, 29);
    sh.T('GDP PANO YÜK TABLOSU', 0, 2, { h: 1.5 });
    sh.grid(0, 0, [6, 22, 10, 10, 9, 9, 9, 9], [['No', 'Yük', 'S (kVA)', 'P (kW)', 'In (A)', 'Faz mm²', 'Nötr mm²', 'PE mm²'], ...b.rows.map((r) => [r.no, r.desc, tr(+(r.P / 0.9).toFixed(2)), tr(r.P), r.In, tr(r.S), tr(r.S), tr(r.S)])]);
    return [say(b, ['P', 'In', 'S'])];
  }],
  // 10. Çift çizgili tablo, hücreler ayrı dikdörtgen, araları boşluklu; başlık koyu ve büyük
  'aralikli-kutular': [(sh) => {
    const b = mk('DP-30', 8, 30), W = [6, 22, 10, 10, 12];
    sh.T('DP-30 DAĞITIM PANOSU CETVELİ', 0, 3, { h: 1.6 });
    [['No', 'Açıklama', 'Güç kW', 'Sigorta', 'Kablo'], ...b.rows.map((r) => [r.no, r.desc, tr(r.P), `${r.curve}${r.In}A`, cu(r)])].forEach((row, i) => { let x = 0; row.forEach((s, k) => { sh.R(x, -i * 2.4, x + W[k] - 0.3, -i * 2.4 - 2.1); sh.T(s, x + 0.5, -i * 2.4 - 1.6, { h: i ? 1 : 1.2 }); x += W[k]; }); });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'])];
  }],
};

export const DIAGRAMS = {
  // 1. Çıkışlar sağa, bütün değerler çizginin üstünde tek yazıda
  'tek-satir-ozet': [(sh) => {
    const b = mk('DP-31', 8, 31), p = 4;
    sh.T('DP-31 TEK HAT ŞEMASI', 0, 6, { h: 1.6 }); sh.L(10, 2, 10, -8 * p); sh.L(0, 1, 10, 1); sh.T(`3x${b.main}A TMŞ`, 0, 1.6);
    b.rows.forEach((r, i) => { const y = -i * p; sh.L(10, y, 72, y); sh.T(`${r.no}) ${r.curve}${r.In}A - ${cu(r)} NYM - ${tr(r.P)} kW - ${r.desc}`, 13, y + 0.5); });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'], ['main'])];
  }],
  // 2. Dar aralık: komşu çıkışların yazıları iki ayrı yükseklikte (şaşırtmalı)
  'sasirtmali-yazi': [(sh) => {
    const b = mk('DP-32', 10, 32), p = 5;
    sh.T('DP-32 TEK HAT ŞEMASI', 0, 14, { h: 1.6 }); sh.L(0, 0, 10 * p + 2, 0); sh.L(4, 0, 4, 10); sh.T(`3x${b.main}A`, 5, 6);
    b.rows.forEach((r, i) => { const x = 4 + i * p, k = i % 2 ? 9 : 0; sh.L(x, 0, x, -32); [`${r.curve}${r.In}A`, cu(r), `${tr(r.P)}kW`].forEach((s, q) => sh.T(s, x + 0.4, -5 - k - q * 2.4)); sh.T(r.no, x, -34, { ha: 1 }); });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'], ['main'])];
  }],
  // 3. İngilizce SLD: "16A SP MCB TYPE B", "3C x 2.5mm² XLPE/PVC"
  'ingilizce-sld': [(sh) => {
    const b = mk('DB-3', 8, 33), p = 9;
    sh.T('SINGLE LINE DIAGRAM - DB-3', 0, 14, { h: 1.6 }); sh.L(0, 0, 8 * p, 0); sh.L(4, 0, 4, 10); sh.T(`${b.main}A TP MCCB`, 5, 6);
    b.rows.forEach((r, i) => { const x = 4 + i * p; sh.L(x, 0, x, -34); sh.T(`${r.In}A ${r.ph ? 'SP' : 'TP'} MCB TYPE ${r.curve}`, x - 0.4, -17, { rot: 90 }); sh.T(`${r.cores}C x ${en(r.S)}mm² XLPE/PVC`, x - 0.4, -33, { rot: 90 }); sh.T(`${en(r.P)} kW`, x + 1.5, -33, { rot: 90 }); sh.T(r.no, x, -36, { ha: 1 }); });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'], ['main'])];
  }],
  // 4. Bara çift çizgi, altında N ve PE baraları; çıkışlar onların üstünden geçer
  'cift-bara-n-pe': [(sh) => {
    const b = mk('DP-34', 7, 34), p = 11;
    sh.T('DP-34 TEK HAT ŞEMASI', 0, 14, { h: 1.6 }); sh.L(0, 0, 7 * p, 0); sh.L(0, 0.5, 7 * p, 0.5); sh.L(0, -2, 7 * p, -2); sh.T('N', -2, -2.4); sh.L(0, -4, 7 * p, -4); sh.T('PE', -3, -4.4); sh.L(6, 0.5, 6, 10); sh.T(`3x${b.main}A`, 7, 6); sh.T('L1,L2,L3', -8, 0);
    b.rows.forEach((r, i) => { const x = 6 + i * p; sh.L(x, 0, x, -30); sh.T(`${r.curve}${r.In}A`, x + 0.6, -9); sh.T(cu(r), x + 0.6, -14); sh.T(`${w(r.P)} W`, x + 0.6, -18); sh.T(r.no, x, -33, { ha: 1 }); });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'], ['main'])];
  }],
  // 5. Motor çıkışları: sigorta, kontaktör, termik röle ayarı ("9-14 A") aynı kolda
  'motor-termik': [(sh) => {
    const b = mk('MCC-2', 6, 35), p = 13; b.rows.forEach((r, i) => Object.assign(r, { P: [4, 5.5, 7.5, 11, 3, 15][i], ph: 0, In: [16, 20, 25, 32, 16, 40][i], S: [2.5, 4, 6, 6, 2.5, 10][i], cores: 4, curve: 'C' })); b.sum = 46;
    sh.T('MCC-2 TEK HAT ŞEMASI', 0, 14, { h: 1.6 }); sh.L(0, 0, 6 * p, 0); sh.L(6, 0, 6, 10); sh.T('3x100A', 7, 6); b.main = 100;
    b.rows.forEach((r, i) => { const x = 6 + i * p; sh.L(x, 0, x, -34); sh.T(`3x${r.In}A`, x + 0.6, -5); sh.T(`K${i + 1}`, x + 0.6, -10); sh.T(`${Math.round(r.P * 1.6)}-${Math.round(r.P * 2.4)} A`, x + 0.6, -14); sh.T(`NYY ${cu(r)}`, x + 0.6, -20); sh.T(`M ${tr(r.P)} kW`, x + 0.6, -26); sh.O(x, -36, 2); sh.T(r.no, x, -36.5, { ha: 1 }); });
    return [say(b, ['P', 'In', 'S', 'cores'], ['main'])];
  }],
  // 6. Çıkış çizgileri şalter sembolünde kesik; sembol yanında KAK "40/0,03A", kutup ayrı yazı "1P"
  'kesik-kol-kutup-ayri': [(sh) => {
    const b = mk('DP-36', 7, 36), p = 12;
    sh.T('DP-36 TEK HAT ŞEMASI', 0, 14, { h: 1.6 }); sh.L(0, 0, 7 * p, 0); sh.L(6, 0, 6, 10); sh.T(`3x${b.main}A`, 7, 6);
    b.rows.forEach((r, i) => { const x = 6 + i * p; sh.L(x, 0, x, -4); sh.L(x, -4.5, x - 1, -6.5); sh.L(x, -7, x, -10); sh.R(x - 0.8, -13, x + 0.8, -10); sh.L(x, -13, x, -30); sh.T(`${r.curve}${r.In}`, x + 0.8, -5.5); sh.T(`${poles(r)}P`, x + 0.8, -7.2); sh.T(`${r.ph ? 2 : 4}x40/0,03A`, x + 1.2, -12); sh.T(cu(r), x + 0.8, -18); sh.T(`${w(r.P)}W`, x + 0.8, -21); sh.T(r.desc, x + 0.8, -29, { rot: 90, h: 0.8 }); sh.T(r.no, x, -33, { ha: 1 }); r.rcd = 30; });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores', 'rcd'], ['main'])];
  }],
  // 7. Bütün şema tek blok (dış başvuru gibi), 270° dönük pafta, santimetre
  'donuk-270-cm': [(sh) => {
    const b = mk('DP-37', 8, 37), p = 10;
    sh.T('DP-37 PANOSU TEK HAT ŞEMASI', 0, 14, { h: 1.6 }); sh.P([[0, 0], [8 * p, 0]]); sh.L(5, 0, 5, 10); sh.T(`ANA ŞALTER 3x${b.main}A`, 6, 6);
    b.rows.forEach((r, i) => { const x = 5 + i * p; sh.L(x, 0, x, -26); sh.T(`${poles(r)}x${r.In}A`, x - 0.4, -11, { rot: 90 }); sh.T(`${cu(r)} NYM`, x - 0.4, -25, { rot: 90 }); sh.T(`${tr(r.P)}kW`, x + 1.5, -25, { rot: 90 }); sh.T(`${b.name}/${r.no}`, x, -29, { ha: 1 }); });
    return [say(b, ['P', 'In', 'S', 'cores'], ['main'])];
  }, { u: 10, turn: 270, units: 5 }],
  // 8. Alt alta iki pano, açıklama tablosu çıkışların sağında çizgili; değerler tabloda
  'sagda-deger-tablosu': [(sh) => {
    const b = mk('DP-38', 8, 38), p = 3;
    sh.T('DP-38 TEK HAT ŞEMASI', 0, 8, { h: 1.6 }); sh.L(12, 1, 12, -7 * p - 1); sh.L(0, 0, 12, 0); sh.T(`3x${b.main}A`, 2, 0.5);
    b.rows.forEach((r, i) => { const y = -i * p; sh.L(12, y, 34, y); sh.T(`${r.curve}${r.In}A`, 18, y + 0.4); });
    sh.grid(34, p * 1.5, [6, 22, 10, 12], [['No', 'Açıklama', 'Güç (W)', 'Kesit'], ...b.rows.map((r) => [r.no, r.desc, w(r.P), cu(r)])], { rh: p });
    return [say(b, ['P', 'In', 'curve', 'S', 'cores'], ['main'])];
  }],
};

test('ikinci kör takım: yanlış okuma, yanlış çelişki ve yanlış "aynı" yok', () => {
  const r = runSet([['schedule', SCHEDULES], ['diagram', DIAGRAMS]]);
  if (process.env.CAPRAZ_DOKUM) console.log(show(r));
  assert.ok(Object.keys(SCHEDULES).length + Object.keys(DIAGRAMS).length >= 10);
  assert.deepEqual(r.rows.filter((x) => x.verdict === 'YANLIŞ').map((x) => `${x.name}: ${x.notes.join(' | ')}`), []);
});
