// Birim fiyat listesi: CSV ayrıştırma, sayı/birim/para birimi, başlık eşleme, şablon ve kurgusal örnek
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseNumber, detectDecimal, detectDecimalInfo, decimalHint, parseCsv, detectDelimiter, decodeBytes, parsePriceList, priceListCsv, mapHeader, unitKey, unitFactor, currencyCode, toCsv, csvNum, TEMPLATE_CSV, EXAMPLE_CSV, COLUMNS } from '../src/prices.js';

test('parseNumber: Türkçe ve İngilizce biçimler, para simgesi, yüzde, parantezli eksi', () => {
  assert.equal(parseNumber('1.234,56'), 1234.56);
  assert.equal(parseNumber('1,234.56'), 1234.56);
  assert.equal(parseNumber('12,5'), 12.5);
  assert.equal(parseNumber('12.5'), 12.5);
  assert.equal(parseNumber('1.234.567'), 1234567);
  assert.equal(parseNumber('1.234', ','), 1234); // sütun ondalık virgüllü → nokta binlik
  assert.equal(parseNumber('1.234', '.'), 1.234);
  assert.equal(parseNumber('12.5', ','), 12.5); // sütuna uymayan hücre: hücreden kestirilir
  assert.equal(parseNumber('₺ 1 234,00'), 1234);
  assert.equal(parseNumber('1.250,00 TL'), 1250);
  assert.equal(parseNumber('€12,40'), 12.4);
  assert.equal(parseNumber('%18'), 18);
  assert.equal(parseNumber('(12,5)'), -12.5);
  assert.equal(parseNumber('-3'), -3);
  assert.equal(parseNumber(''), null);
  assert.equal(parseNumber('abc'), null);
  assert.equal(parseNumber('1,2,3,4'), null);
  assert.equal(parseNumber('1.23.4'), null);
  assert.equal(parseNumber(7), 7);
  assert.equal(parseNumber(NaN), null);
});

test('detectDecimal: sütun genelinde ondalık ayracı', () => {
  assert.equal(detectDecimal(['10', '12,5', '1.250,00']), ',');
  assert.equal(detectDecimal(['10', '12.5', '1,250.00']), '.');
  assert.equal(detectDecimal(['10', '20']), null);
});

test('parseCsv: tırnak, kaçış, satır içi satır sonu, yorum ve sep= satırı', () => {
  const t = 'sep=;\r\n# yorum\r\nA;B;C\r\n"x;y";"say ""merhaba""";"çok\nsatır"\r\n\r\n1;2;3';
  assert.deepEqual(parseCsv(t), [['A', 'B', 'C'], ['x;y', 'say "merhaba"', 'çok\nsatır'], ['1', '2', '3']]);
  assert.equal(detectDelimiter('a,b,c\n1,2,3'), ',');
  assert.equal(detectDelimiter('a\tb\tc\n1\t2,5\t3'), '\t');
  assert.equal(detectDelimiter('a;b;c\n"1,5";2;3'), ';');
  assert.deepEqual(parseCsv('a,"b,c",d'), [['a', 'b,c', 'd']]);
});

test('decodeBytes: UTF-8 (BOM), UTF-16LE BOM, Windows-1254 (Türkçe Excel)', () => {
  const s = 'Poz;Tanım;Ölçü şğıİ';
  assert.equal(decodeBytes(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(s)])), s);
  const u16 = new Uint8Array(2 + s.length * 2); u16[0] = 0xff; u16[1] = 0xfe;
  for (let i = 0; i < s.length; i++) { u16[2 + i * 2] = s.charCodeAt(i) & 255; u16[3 + i * 2] = s.charCodeAt(i) >> 8; }
  assert.equal(decodeBytes(u16), s);
  // Windows-1254: ı=0xFD, ş=0xFE, ğ=0xF0, İ=0xDD, Ö=0xD6
  assert.equal(decodeBytes(new Uint8Array([0x54, 0x61, 0x6e, 0xfd, 0x6d, 0x20, 0xd6, 0xfe, 0xf0, 0xdd])), 'Tanım Öşğİ');
});

test('birim ve para birimi anahtarları, birim çarpanı', () => {
  assert.equal(unitKey('Mt'), 'm'); assert.equal(unitKey('metre'), 'm'); assert.equal(unitKey('AD'), 'adet'); assert.equal(unitKey('Adet'), 'adet');
  assert.equal(unitKey('m²'), 'm2'); assert.equal(unitKey('100 m'), '100m'); assert.equal(unitKey('Takım'), 'takim');
  assert.deepEqual(unitFactor('m', 'km'), { factor: 0.001, ok: true });
  assert.deepEqual(unitFactor('m', '100 m'), { factor: 0.01, ok: true });
  assert.deepEqual(unitFactor('adet', 'Ad.'), { factor: 1, ok: true });
  assert.equal(unitFactor('m', 'adet').ok, false);
  assert.equal(unitFactor('m', '').ok, true);
  assert.equal(currencyCode('TL'), 'TRY'); assert.equal(currencyCode('₺'), 'TRY'); assert.equal(currencyCode('€'), 'EUR'); assert.equal(currencyCode('usd'), 'USD');
  assert.equal(currencyCode('xts'), 'XTS'); assert.equal(currencyCode('dolarlar', 'TRY'), 'TRY'); assert.equal(currencyCode('', 'EUR'), 'EUR');
});

test('mapHeader: Türkçe/İngilizce başlık eşanlamlıları, yinelenen sütun', () => {
  const { map, known } = mapHeader(['POZ NO', 'Açıklama', 'Ölçü Birimi', 'Birim Fiyatı (TL)', 'Döviz', 'Fire Payı %', 'İşçilik Oranı', 'Grup', 'x', 'Tanım']);
  assert.deepEqual(map, ['poz', 'desc', 'unit', 'price', 'currency', 'waste', 'labor', 'cat', null, null]);
  assert.equal(known, 8);
  assert.deepEqual(mapHeader(['Item code', 'Description', 'Unit', 'Unit price', 'Currency']).map, ['poz', 'desc', 'unit', 'price', 'currency']);
});

test('parsePriceList: Excel CSV (; ve ondalık virgül), uyarılar, yinelenen poz, para simgesi', () => {
  const csv = 'Poz No;Tanım;Birim;Birim Fiyat;Para Birimi;Fire %;İşçilik %\r\n'
    + 'P.1;NYM 3x2,5 kablo;mt;1.250,50;;5;30\r\n'
    + 'P.2;Sigorta B16;ad;€ 4,5;;;\r\n'
    + 'P.3;Fiyatsız kalem;adet;;;;\r\n'
    + 'P.1;Yinelenen;m;9;;;\r\n'
    + 'P.4;Bozuk fire;m;3;;150;\r\n'
    + ';Pozsuz kalem;m;2;USD;;\r\n';
  const r = parsePriceList(csv, { name: 'Test', currency: 'TL' });
  assert.deepEqual(r.errors, []);
  assert.equal(r.list.currency, 'TRY');
  const [a, b, c, d, e] = r.list.items;
  assert.deepEqual([a.poz, a.desc, a.unit, a.price, a.currency, a.waste, a.labor], ['P.1', 'NYM 3x2,5 kablo', 'm', 1250.5, 'TRY', 5, 30]);
  assert.deepEqual([b.unit, b.price, b.currency, b.waste], ['adet', 4.5, 'EUR', null]);
  assert.equal(c.price, null);
  assert.equal(d.poz, 'P.4'); assert.equal(d.waste, null);
  assert.equal(e.poz, '#7'); assert.equal(e.currency, 'USD');
  assert.equal(r.list.items.length, 5);
  const w = r.warnings.join('\n');
  assert.match(w, /yineleniyor/); assert.match(w, /0–100/); assert.match(w, /poz no yok/); assert.match(w, /1 kalemde birim fiyat boş/);
});

test('parsePriceList: başlıksız dosya şablon sırasıyla, eksik zorunlu sütun hatası, boş dosya', () => {
  const r = parsePriceList('K1,Kablo,m,12.5\nK2,Klemens,adet,3');
  assert.deepEqual(r.errors, []);
  assert.equal(r.list.items[0].price, 12.5); assert.equal(r.list.items[1].unit, 'adet');
  assert.match(r.warnings[0], /Başlık satırı tanınmadı/);
  assert.match(parsePriceList('Poz;Tanım;Birim\nA;B;m').errors[0], /Birim Fiyat/);
  assert.deepEqual(parsePriceList('').errors, ['Dosyada satır yok']);
  assert.deepEqual(parsePriceList(TEMPLATE_CSV).errors, ['Listede geçerli kalem yok']); // boş şablon
});

test('priceListCsv → parsePriceList gidiş-dönüş', () => {
  const r = parsePriceList(EXAMPLE_CSV, { name: 'Örnek' });
  const back = parsePriceList(priceListCsv(r.list), { name: 'Örnek' });
  assert.deepEqual(back.errors, []);
  assert.deepEqual(back.list.items, r.list.items);
});

test('kurgusal örnek: gerçek fiyat değil uyarısı, XTS deneme para birimi; şablon sütunları; data/prices dosyaları eşit', () => {
  assert.match(EXAMPLE_CSV, /KURGUSAL ÖRNEK — GERÇEK FİYAT DEĞİLDİR/);
  const r = parsePriceList(EXAMPLE_CSV);
  assert.deepEqual(r.errors, []); assert.deepEqual(r.warnings, []);
  assert.ok(r.list.items.length >= 10);
  assert.ok(r.list.items.every((x) => x.currency === 'XTS' && x.poz.startsWith('ORN-') && x.note === 'Kurgusal'));
  assert.ok(TEMPLATE_CSV.includes(COLUMNS.map((c) => c.head).join(';')));
  const norm = (s) => s.replace(/\r\n/g, '\n');
  assert.equal(norm(fs.readFileSync(new URL('../data/prices/sablon.csv', import.meta.url), 'utf8')), norm(TEMPLATE_CSV));
  assert.equal(norm(fs.readFileSync(new URL('../data/prices/ornek-kurgusal.csv', import.meta.url), 'utf8')), norm(EXAMPLE_CSV));
});

test('toCsv / csvNum: BOM, ; ayraç, tırnaklama, ondalık virgül', () => {
  const s = toCsv([['a;b', 'c"d', '1,5', 'düz'], [csvNum(1234.5), csvNum(null), csvNum(2, 0)]]);
  assert.equal(s, '﻿"a;b";"c""d";"1,5";düz\r\n"1234,5";;2\r\n');
});

test('düzeltme: ";" ayraçlı Türkçe CSV\'de "12.500" binlik okunur; belirsizlik uyarı verir', () => {
  // inceleme bulgusu: iki binlik-noktalı değer bir ondalık-virgüllü değerle berabere kalıyor, fiyat 1/1000 okunuyordu
  const r = parsePriceList('Poz No;Tanım;Birim;Birim Fiyat\nA;Pano;adet;12.500\nB;Kablo;m;1.250\nC;Priz;adet;45,5\n');
  assert.deepEqual(r.list.items.map((i) => i.price), [12500, 1250, 45.5]);
  // yalnız tam sayı binlikli sütun (Excel #.##0): ayraç ipucu ',' → binlik; uyarı var
  const r2 = parsePriceList('Poz No;Tanım;Birim;Birim Fiyat\nA;Pano;adet;12.500\nB;Kablo;m;1.250\n');
  assert.deepEqual(r2.list.items.map((i) => i.price), [12500, 1250]);
  assert.ok(r2.warnings.some((w) => w.includes('belirsiz')));
  // ',' ayraçlı (İngilizce) dosyada "1,250" binlik
  const r3 = parsePriceList('Poz No,Tanım,Birim,Birim Fiyat\nA,Pano,adet,12.5\nB,Kablo,m,"1,250"\n');
  assert.deepEqual(r3.list.items.map((i) => i.price), [12.5, 1250]);
  // kesin kanıt ipucunu yener
  assert.deepEqual(detectDecimalInfo(['12.5', '3.75', '1.250'], ','), { dec: '.', basis: 'strong', ambiguous: 1 });
  assert.equal(detectDecimal(['12.500', '1.250', '45,5'], ','), ',');
  assert.equal(decimalHint(';'), ',');
  assert.equal(decimalHint('\t'), null);
  // ipucusuz (sekme) belirsiz sütun: eski davranış korunur ama uyarı verilir
  const r4 = parsePriceList('Poz No\tTanım\tBirim\tBirim Fiyat\nA\tPano\tadet\t12.500\n');
  assert.ok(r4.warnings.some((w) => w.includes('belirsiz')));
});
