// Teknik şartname (src/spec/sartname.js) + fiyat listesi XLSX/PDF içe aktarma (src/prices.js satır girişi ve sütun eşleme,
// src/prices-pdf.js tablo sezgisi) + eklenti (src/ext/budget.js: SARTNAME, FIYATAL, rapor kaynağı)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  parsePriceList, parseCsv, toCsv, csvNum, priceListRows, suggestMapping, findHeaderRow, guessColumnKind, normalizeMap, mappingMissing,
  mappingSignature, EXAMPLE_CSV,
} from '../src/prices.js';
import { tableFromItems, textItemsFromContent, groupLines, readPdfTable, priceListPdf } from '../src/prices-pdf.js';
import { writeXlsx, readWorkbook } from '../src/xlsx.js';
import {
  fillTemplate, normalizeSpec, parseSpecForm, itemHint, guessCatalog, catalogLinks, catalogAttributes, buildSpec, specText, specReportRows,
  specTableRows, specPdf, SPEC_SOURCE,
} from '../src/spec/sartname.js';
import { CatalogStore } from '../src/catalog.js';
import { examplePanel } from '../src/panel.js';
import { costQuantities, computeCost, autoMatch, defaultState } from '../src/boqcost.js';
import { buildReport, SOURCES } from '../src/reports.js';
import { registry, setHost } from '../src/ext-api.js';
import {
  setSpecForms, SPEC_FORMS, budgetState, makeSpec, addToReports, readPriceSource, initialMapping, parseWithMapping, priceImportFlow,
  importParsedList, sampleFiles, setPdfjs, specTemplate,
} from '../src/ext/budget.js';
import { costState } from '../src/ext/boqcost.js';
import { S as CAT } from '../src/ext/catalog.js';
import { state as reportsState } from '../src/ext/reports.js';

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
pdfjs.GlobalWorkerOptions.workerSrc = new URL('../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).href;
// pdf.js standart yazı tipi verisi istemeden metin konumlarını verir; uyarıları sustur
const warn0 = console.warn; console.warn = (...a) => { if (!/standardFontDataUrl/.test(String(a[0]))) warn0(...a); };
const log0 = console.log; console.log = (...a) => { if (!/standardFontDataUrl/.test(String(a[0]))) log0(...a); };

const SPEC_RAW = Object.fromEntries(fs.readdirSync(new URL('../forms/sartname/', import.meta.url)).filter((f) => f.endsWith('.vform'))
  .map((f) => [`../../forms/sartname/${f}`, fs.readFileSync(new URL(`../forms/sartname/${f}`, import.meta.url), 'utf8')]));
function genericStore() {
  const st = new CatalogStore();
  for (const f of fs.readdirSync(new URL('../data/catalog/generic/', import.meta.url))) st.load('generic', JSON.parse(fs.readFileSync(new URL(`../data/catalog/generic/${f}`, import.meta.url), 'utf8')));
  return st;
}

// ---------------------------------------------------------------- kendi örnek fiyat listemiz (KURGUSAL)

/** 42 kalemlik KURGUSAL liste: Türkçe karakterler, uzun (kaydırılan) tanımlar, binlik ayraçlı tutarlar, boş hücreler, iki para birimi */
function sampleList() {
  const items = [];
  const kinds = [
    ['Kablolar', 'm', (i) => `Deneme kablosu NYM 3x${[1.5, 2.5, 4][i % 3].toString().replace('.', ',')}`, 'Kablolar'],
    ['Şalt', 'adet', (i) => `Deneme otomatik sigorta 1P ${['B', 'C'][i % 2]}${[10, 16, 20, 25][i % 4]}`, 'Şalt'],
    ['Pano', 'adet', (i) => `Deneme dağıtım panosu ${i + 1}. tip — sıva üstü, IP40 sınıfı, İĞŞ harf denemesi`, 'Pano'],
    ['Kanal', 'm', (i) => `Deneme kablo kanalı ${[40, 60, 80][i % 3]}x60`, 'Kanal / boru'],
  ];
  for (let i = 0; i < 42; i++) {
    const [grp, unit, desc, cat] = kinds[i % 4];
    const long = i % 5 === 2 ? ' — uzun açıklama: çift yalıtımlı, halojensiz, güneş ışığına dayanıklı dış kılıf; ölçülü ışık geçirgenliği ve ağır işletme koşulları' : '';
    items.push({
      poz: `TST-${grp.slice(0, 1).toUpperCase()}.${String(i + 1).padStart(3, '0')}`,
      desc: desc(i) + long, unit,
      price: [12.4, 1250.75, 3.05, 18450, 999.9, 47.125][i % 6] * (1 + (i % 7) / 10),
      currency: i % 9 === 4 ? 'EUR' : 'TRY',
      waste: unit === 'm' ? [5, 3, 10][i % 3] : null,
      labor: i % 8 === 3 ? null : [20, 25, 30, 35][i % 4],
      cat, match: i % 3 === 0 ? `${grp}+${i}` : '', note: i % 4 === 1 ? 'Kurgusal' : '',
    });
  }
  for (const it of items) it.price = +it.price.toFixed(4);
  return { name: 'Deneme listesi', items };
}
const pick = (x) => [x.poz, x.desc, x.unit, x.price, x.currency, x.waste, x.labor, x.cat, x.match, x.note];
/** CSV yolu: şablon CSV metni (ondalık virgül) → parsePriceList */
function csvPath(list) {
  const rows = priceListRows(list).map((r, i) => (i ? r.map((v) => (typeof v === 'number' ? csvNum(v, 4) : v)) : r));
  return parsePriceList(toCsv(rows), { name: list.name, date: '2026-12-05', id: 'L1' });
}

// ---------------------------------------------------------------- parsePriceList satır girişi + sütun eşleme

test('parsePriceList: satır dizisi = CSV metni (aynı sonuç); XLSX sayısal hücreler olduğu gibi', () => {
  const a = parsePriceList(EXAMPLE_CSV, { name: 'x', id: 'L', date: 'd' });
  const b = parsePriceList(parseCsv(EXAMPLE_CSV), { name: 'x', id: 'L', date: 'd', decimalHint: ',' });
  assert.deepEqual(b.list, a.list);
  assert.deepEqual(b.errors, []);
  // sayı hücresi: 1234.567 binlik sanılmaz (metin olsaydı "1234.567" belirsiz olurdu)
  const r = parsePriceList([['Poz No', 'Tanım', 'Birim Fiyat', 'Fire %'], ['P1', 'a', 1234.567, 5], ['P2', 'b', '1.250,50', '%3']], { decimalHint: ',' });
  assert.equal(r.list.items[0].price, 1234.567);
  assert.equal(r.list.items[0].waste, 5);
  assert.equal(r.list.items[1].price, 1250.5);
  assert.equal(r.list.items[1].waste, 3);
});

test('parsePriceList: başlık üstündeki başlık/açıklama satırları atlanır, yinelenen başlık atlanır, satır etiketleri', () => {
  const rows = [['FİYAT LİSTESİ 2026'], ['Geçerlilik: kurgusal'], [], ['Poz No', 'Tanım', 'Birim', 'Birim Fiyat'], ['A.1', 'Kablo', 'm', '10,5'],
    ['Poz No', 'Tanım', 'Birim', 'Birim Fiyat'], ['A.2', 'Sigorta', 'adet', 'x12']];
  assert.equal(findHeaderRow(rows).index, 3);
  const r = parsePriceList(rows, { lineLabels: rows.map((_, i) => `s.1 sat.${i + 1}`) });
  assert.deepEqual(r.list.items.map((x) => x.poz), ['A.1', 'A.2']);
  assert.ok(r.warnings.some((w) => w.startsWith('Satır s.1 sat.7: birim fiyat okunamadı')), r.warnings.join('|'));
  // yinelenen başlık atlanmasın istenirse kalem olur (fiyatsız)
  const r2 = parsePriceList(rows, { skipRepeatedHeaders: false });
  assert.equal(r2.list.items.length, 3);
});

test('parsePriceList: açık eşleme (dizi / nesne), başlıksız, zorunlu alan denetimi', () => {
  const rows = [['K-1', 'Priz', '45,5', 'adet'], ['K-2', 'Anahtar', '30', 'adet']];
  const r = parsePriceList(rows, { headerRow: -1, map: ['poz', 'desc', 'price', 'unit'] });
  assert.deepEqual(r.list.items.map((x) => [x.poz, x.price, x.unit]), [['K-1', 45.5, 'adet'], ['K-2', 30, 'adet']]);
  const r2 = parsePriceList(rows, { headerRow: -1, map: { poz: 0, price: 2 } });
  assert.deepEqual(r2.list.items.map((x) => x.desc), ['K-1', 'K-2']);
  const bad = parsePriceList(rows, { headerRow: -1, map: ['poz', 'desc'] });
  assert.match(bad.errors[0], /Birim Fiyat/);
  assert.deepEqual(normalizeMap({ price: 2, poz: 0, bogus: 1 }, 4), ['poz', null, 'price', null]);
  assert.deepEqual(normalizeMap(['poz', 'poz', 'x', 'price']), ['poz', null, null, 'price'], 'aynı alan bir kez');
  assert.deepEqual(mappingMissing(['desc']), ['Birim Fiyat']);
  assert.deepEqual(mappingMissing(['price']), ['Poz No ya da Tanım']);
  // satırsız / boş
  assert.deepEqual(parsePriceList([[], ['', null]]).errors, ['Dosyada satır yok']);
});

test('suggestMapping / guessColumnKind: başlıktan + içerikten tahmin, imza', () => {
  const rows = [['Kod', 'Malzeme adı', 'Ö.B.', 'Fiyat (TL)', 'Döviz'], ['E-101', 'NYM 3x1,5 kablo', 'm', '12,40', 'TL'], ['E-102', 'NYM 3x2,5 kablo', 'm', '18,90', 'TL'], ['E-201', 'Otomatik sigorta B16', 'adet', '95', 'EUR']];
  const s = suggestMapping(rows);
  assert.equal(s.headerRow, 0);
  assert.deepEqual(s.map, ['poz', 'desc', 'unit', 'price', 'currency']);
  assert.ok(s.ok);
  // başlığı anlamsız sütunlar: içerikten
  const rows2 = [['S1', 'S2', 'S3', 'S4'], ...rows.slice(1).map((r) => r.slice(0, 4))];
  const s2 = suggestMapping(rows2, { headerRow: 0 });
  assert.deepEqual(s2.map, ['poz', 'desc', 'unit', 'price']);
  assert.deepEqual(s2.from, ['content', 'content', 'content', 'content']);
  assert.equal(guessColumnKind(['TL', 'EUR', 'USD']).key, 'currency');
  assert.equal(guessColumnKind(['%5', '%10', '3 %']).key, 'waste');
  assert.equal(guessColumnKind(['', null]).key, null);
  assert.equal(mappingSignature(rows, 0), 'kod|malzemeadi|ob|fiyattl|doviz');
});

// ---------------------------------------------------------------- kendi örneklerimiz: XLSX ve PDF = CSV

test('örnek XLSX fiyat listesi: %100 satır, CSV yoluyla aynı sonuç', () => {
  const list = sampleList();
  const ref = csvPath(list);
  assert.deepEqual(ref.errors, []);
  assert.equal(ref.list.items.length, 42);
  // başlık bloğu + boş satır + şablon başlığı + kalemler (sayılar sayı hücresi)
  const bytes = writeXlsx([{ name: 'Liste', rows: [['KURGUSAL DENEME LİSTESİ'], ['Tarih: 2026-12-05'], [], ...priceListRows(list)], header: 4 }]);
  const wb = readWorkbook(bytes);
  const r = parsePriceList(wb.sheets[0].rows, { name: list.name, date: '2026-12-05', id: 'L1' });
  assert.deepEqual(r.errors, []);
  assert.equal(r.list.items.length, list.items.length, '%100 satır');
  assert.deepEqual(r.list.items.map(pick), ref.list.items.map(pick));
  assert.deepEqual(r.list, ref.list);
  assert.deepEqual(ref.list.items.map(pick), list.items.map((x) => pick({ ...x, unit: x.unit, waste: x.waste, labor: x.labor })));
});

test('örnek PDF fiyat listesi (çok sayfa, kaydırılmış hücreler, yinelenen başlık): %100 satır, CSV ile aynı', async () => {
  const list = sampleList();
  const ref = csvPath(list);
  const bytes = await priceListPdf(list, { note: 'KURGUSAL DENEME — GERÇEK FİYAT DEĞİLDİR.' });
  const t = await readPdfTable(bytes, pdfjs);
  assert.ok(t.pageCount >= 2, `çok sayfa (${t.pageCount})`);
  assert.ok(t.stats.merged > 0, 'kaydırılmış satırlar birleşti');
  assert.equal(t.header, 0);
  assert.equal(t.columns.length, 10);
  const r = parsePriceList(t.rows, { name: list.name, date: '2026-12-05', id: 'L1', lineLabels: t.labels });
  assert.deepEqual(r.errors, []);
  assert.equal(r.list.items.length, 42, '%100 satır');
  assert.deepEqual(r.list.items.map(pick), ref.list.items.map(pick));
  assert.ok(r.list.items.some((x) => /İĞŞ/.test(x.desc)), 'Türkçe büyük harfler korunur');
  // sayfa aralığı
  const t1 = await readPdfTable(bytes, pdfjs, { pages: '1' });
  assert.ok(t1.rows.length > 1 && t1.rows.length < t.rows.length);
});

test('tableFromItems: sütun kümeleme, üst/alt bilgi ayıklama, seyrek sütun, döndürülmüş yazı', () => {
  const it = (page, x, y, s, w = s.length * 4.5, h = 8) => ({ page, x, y, w, h, s });
  const items = [
    it(1, 40, 800, 'BAŞLIK SATIRI ÇOK UZUN BİR YAZIDIR VE SÜTUNLARI AŞAR', 300, 12),
    it(1, 40, 760, 'Poz No'), it(1, 120, 760, 'Tanım'), it(1, 300, 760, 'Birim'), it(1, 360, 760, 'Birim Fiyat'), it(1, 450, 760, 'Not'),
  ];
  for (let i = 0; i < 20; i++) {
    const y = 740 - i * 14;
    items.push(it(1, 40, y, `P.${i + 1}`), it(1, 120, y, `Kalem ${i + 1}`), it(1, 300, y, 'adet'), it(1, 380, y, `${10 + i},50`));
    if (i === 5) items.push(it(1, 450, y, 'seyrek'));
    if (i === 7) items.push(it(1, 120, y - 9, 'devamı (kaydırılmış)'));
  }
  items.push(it(1, 40, 60, 'Alt bilgi metni sütunlara taşar', 330), it(1, 500, 60, 'Sayfa 1'));
  const t = tableFromItems(items);
  assert.equal(t.header, 0);
  assert.equal(t.rows.length, 21);
  assert.deepEqual(t.rows[0], ['Poz No', 'Tanım', 'Birim', 'Birim Fiyat', 'Not']);
  assert.deepEqual(t.rows[6], ['P.6', 'Kalem 6', 'adet', '15,50', 'seyrek']);
  assert.equal(t.rows[8][1], 'Kalem 8 devamı (kaydırılmış)');
  // döndürülmüş parça (filigran) alınmaz
  assert.deepEqual(textItemsFromContent([{ str: 'TASLAK', transform: [0, 10, -10, 0, 100, 100], width: 50 }, { str: 'ok', transform: [8, 0, 0, 8, 1, 2], width: 9 }, { str: '  ', transform: [8, 0, 0, 8, 1, 2] }], 3),
    [{ page: 3, x: 1, y: 2, w: 9, h: 8, s: 'ok' }]);
  // sözcük parçaları birleşir
  const L = groupLines([it(1, 0, 10, 'Ab', 8), it(1, 10, 10, 'cd', 8), it(1, 60, 10, 'X', 4)]);
  assert.deepEqual(L[0].segs.map((s) => s.s), ['Ab cd', 'X']);
  assert.deepEqual(tableFromItems([]).rows, []);
});

// ---------------------------------------------------------------- şartname

test('fillTemplate: yer tutucu, varsayılan, isteğe bağlı parça; eval yok', () => {
  assert.equal(fillTemplate('{a} ve {b|yok}', { a: 'X' }), 'X ve yok');
  assert.equal(fillTemplate('Kablo[[, {attr.S} kesitli]][[, {attr.mat}]].', { 'attr.S': '2,5 mm²' }), 'Kablo, 2,5 mm² kesitli.');
  assert.equal(fillTemplate('{x}', { x: ['a', '', 'b'] }), 'a, b');
  assert.equal(fillTemplate('{constructor} {__proto__} ${1+1}', {}), '${1+1}');
});

test('şablonlar: forms/sartname/*.vform geçerli .vform ve şartname tanımı; kaynak "sartname"', () => {
  assert.ok(Object.keys(SPEC_RAW).length >= 2);
  for (const [p, text] of Object.entries(SPEC_RAW)) {
    const r = parseSpecForm(text, { sources: { ...SOURCES, [SPEC_SOURCE]: { rows: () => [] } } });
    assert.deepEqual(r.errors, [], p);
    assert.deepEqual(r.warnings, [], p);
    assert.equal(r.form.source, SPEC_SOURCE);
    assert.ok(r.spec.sections.length >= 5, p);
    assert.ok(r.form.columns.some((c) => c.field === 'text'));
  }
  const bad = normalizeSpec({ sections: [{ title: 'x', match: '([' }] });
  assert.ok(bad.errors.some((e) => /düzenli ifade/.test(e)));
});

test('itemHint ve guessCatalog: keşif kalem adlarından jenerik katalog kaydı', () => {
  const store = genericStore();
  const recs = store.all();
  assert.deepEqual(itemHint({ cat: 'Kablolar', item: 'NYM 3x2,5' }), { type: 'cable', series: 'NYM', cores: 3, S: 2.5 });
  assert.deepEqual(itemHint({ cat: 'Şalt', item: 'Otomatik sigorta (MCB) C16 A 1P' }), { type: 'mcb', curve: 'C', In: 16, poles: 1 });
  assert.deepEqual(itemHint({ cat: 'Şalt', item: 'Kaçak akım rölesi (KAK) 30 mA A tipi 4P (pano girişi)' }), { type: 'rcd', IdN: 30, rcdType: 'A', poles: 4, main: true });
  assert.deepEqual(itemHint({ cat: 'Şalt', item: 'Pano ana şalteri 3x63 A' }), { type: 'main', poles: 3, In: 63 });
  assert.equal(itemHint({ cat: 'Semboller / bloklar', item: 'LED panel armatür' }).sub, 'luminaire');
  assert.equal(guessCatalog(itemHint({ cat: 'Kablolar', item: 'NYM 3x2,5' }), recs).id, 'gen-cable-nym-2p5');
  assert.equal(guessCatalog(itemHint({ cat: 'Şalt', item: 'Otomatik sigorta (MCB) C16 A 1P' }), recs).id, 'gen-mcb-1p-c-6ka');
  assert.equal(guessCatalog(itemHint({ cat: 'Şalt', item: 'Kaçak akım rölesi (KAK) 30 mA A tipi 2P' }), recs).id, 'gen-rccb-2p-typea');
  assert.equal(guessCatalog(itemHint({ cat: 'Şalt', item: 'Pano ana şalteri 3x160 A' }), recs).id, 'gen-mccb-160-3p-tm-36ka');
  assert.equal(guessCatalog(itemHint({ cat: 'Şalt', item: 'Otomatik sigorta (MCB) D16 A 3P' }), recs), null, 'D eğrisi jenerikte yok');
  assert.equal(guessCatalog(itemHint({ cat: 'Pano', item: 'Dağıtım panosu' }), recs), null);
  const at = catalogAttributes(store.get('gen-mcb-1p-c-6ka'), { In: 16 });
  assert.equal(at.find((a) => a.key === 'In').value, '16 A');
  assert.equal(at.find((a) => a.key === 'curve').value, 'C');
  assert.ok(at.every((a) => a.from === 'katalog'));
  assert.ok(catalogAttributes(null, { S: 4, cores: 5 }).every((a) => a.from === 'kalem'));
});

/** Test projesi: varsayılan pano (NYM/NYY kablolar, B/C/D sigortalar, KAK, ana şalter, pano) */
function specFixture() {
  const list = [examplePanel()];
  const q = costQuantities(list, null, null, {});
  const st = defaultState();
  st.lists = [parsePriceList(EXAMPLE_CSV, { name: 'Örnek', id: 'LX' }).list];
  st.map = autoMatch(q.rows, st.lists, {}).map;
  return { list, q, st };
}

test('buildSpec: eşlenen her kalemde poz no + katalog niteliği; eşlenmeyen kalem uyarı satırı', async () => {
  const store = genericStore();
  const { list, q, st } = specFixture();
  // D13 3P için açık katalog başvurusu (kullanıcı kaydı) — catalogLinks ile bağlanır
  store.put('user', { id: 'user-mcb-3p-d', kind: 'MCB', description: 'Deneme MCB 3P D eğrisi', source: { type: 'user' }, electrical: { In: [13, 16], poles: 3, Icn_kA: 10 }, trip: { kind: 'MCB', params: { curve: 'D' } } });
  list[0].circuits[3].catalogId = 'user-mcb-3p-d';
  // bir kalem hariç, bir kalem listede olmayan poza eşli
  const skipKey = q.rows.find((r) => r.cat === 'Pano').key;
  st.map[skipKey] = { skip: true };
  const missKey = q.rows.find((r) => r.item === 'NYY 4x4').key;
  st.map[missKey] = { poz: 'YOK-1' };
  const tpl = parseSpecForm(SPEC_RAW['../../forms/sartname/teknik-sartname.vform']);
  const links = catalogLinks(list, [], null);
  assert.deepEqual(links.get('Şalt|Otomatik sigorta (MCB) D13 A 3P'), ['user-mcb-3p-d']);
  const res = buildSpec({ rows: q.rows, state: st, spec: tpl.spec, links, lookup: (id) => store.get(id), records: store.all(), meta: { project: 'Deneme', date: '05.12.2026' } });
  const c = res.counts;
  assert.equal(c.items + c.skipped, q.rows.length);
  assert.equal(c.skipped, 1);
  assert.equal(c.missing, 1);
  assert.ok(c.mapped >= 4 && c.unmapped >= 3, JSON.stringify(c));
  assert.equal(c.linked, 1);
  // eşlenen (pozlu) her kalem: poz no ve katalog niteliği
  const mapped = res.items.filter((it) => it.poz);
  assert.equal(mapped.length, c.mapped);
  for (const it of mapped) {
    assert.ok(it.poz, it.item);
    assert.ok(it.catalog && it.attrs.length > 0 && it.attrs.every((a) => a.from === 'katalog'), `${it.item}: katalog niteliği`);
    assert.ok(it.text.includes(it.attrs.find((a) => a.key === 'S' || a.key === 'In' || a.key === 'IdN')?.value || ''), it.text);
  }
  // eşlenmemiş her kalem: uyarı satırı (sonuç, metin, rapor satırı)
  const unmapped = res.items.filter((it) => !it.poz);
  assert.equal(unmapped.length, c.unmapped + c.missing);
  for (const it of unmapped) {
    assert.ok(['nopoz', 'missing'].includes(it.status));
    assert.ok(res.warnings.some((w) => w.no === it.no && w.kind === it.status), it.item);
  }
  assert.ok(res.warnings.some((w) => w.kind === 'missing' && w.text.includes('YOK-1')));
  const rows = specReportRows(res, { width: 150, pt: 7 });
  const warnRows = rows.filter((r) => r.kind === 'warning');
  assert.equal(warnRows.length, res.warnings.length);
  assert.ok(warnRows.every((r) => r.status === '⚠' && /^UYARI/.test(r.text)));
  for (const it of res.items) assert.ok(rows.some((r) => r.kind === 'item' && r.no === it.no && r.poz === (it.poz || '—')), it.no);
  assert.ok(!res.items.some((it) => it.key === skipKey), 'hariç kalem şartnamede yok');
  // bölümler: genel (2) + kablolar, şalt + kapanış; numaralar ardışık
  assert.deepEqual(res.sections.map((s) => s.title), ['Kablolar', 'Şalt ve koruma düzenekleri']);
  assert.equal(res.sections[0].no, '3');
  assert.equal(res.closing[0].no, '5');
  // açık başvurulu kayıt kullanıldı
  const d13 = res.items.find((it) => it.item.includes('D13'));
  assert.equal(d13.catalog.id, 'user-mcb-3p-d');
  assert.equal(d13.catalog.from, 'bağlı');
  // çıktılar
  const txt = specText(res);
  assert.match(txt, /^TEKNİK ŞARTNAME/);
  assert.match(txt, /\[Poz ORN-K\.02\] NYM 3x2,5 kablo/);
  assert.match(txt, /UYARILAR/);
  const tbl = specTableRows(res);
  assert.equal(tbl.length, res.items.length + 1);
  assert.equal(tbl[0][1], 'Poz No');
  const pdf = await specPdf(res);
  assert.equal(Buffer.from(pdf.slice(0, 5)).toString('latin1'), '%PDF-');
  assert.ok(Buffer.from(pdf).toString('latin1').includes('/Outlines'), 'yer imli');
  // rapor satırları metin sütununa sığar (kaydırma)
  assert.ok(rows.filter((r) => r.kind === 'cont').length > 0);
});

test('buildSpec: poz katalog kaydından (commercial.poz_no); katalogsuz pozlu kalem "nocatalog" uyarısı', () => {
  const store = new CatalogStore();
  store.put('user', { id: 'u-kablo', kind: 'CABLE', series: 'NYM', description: 'NYM 3x1,5 (kullanıcı)', source: { type: 'user' }, electrical: { S_mm2: 1.5, cores: [3], mat: 'Cu' }, commercial: { poz_no: 'ORN-K.01' } });
  const lists = [parsePriceList(EXAMPLE_CSV, { name: 'Örnek', id: 'LX' }).list];
  const rows = [
    { key: 'Kablolar|NYM 3x1,5', cat: 'Kablolar', item: 'NYM 3x1,5', unit: 'm', qty: 10, byPanel: {} },
    { key: 'Pano|Dağıtım panosu', cat: 'Pano', item: 'Dağıtım panosu', unit: 'adet', qty: 1, byPanel: { 'TP-1': 1 } },
  ];
  const st = { ...defaultState(), lists, map: { 'Pano|Dağıtım panosu': { poz: 'ORN-P.01', list: 'LX' } } };
  const res = buildSpec({ rows, state: st, spec: normalizeSpec({ sections: [{ id: 'k', title: 'K', cats: ['Kablolar'] }] }).spec, records: store.all(), lookup: (id) => store.get(id) });
  const k = res.items.find((x) => x.cat === 'Kablolar');
  assert.equal(k.poz, 'ORN-K.01');
  assert.equal(k.pozFrom, 'katalog');
  assert.equal(k.pozDesc, 'Örnek kablo NYM 3x1,5');
  assert.equal(k.status, 'ok');
  const p = res.items.find((x) => x.cat === 'Pano');
  assert.equal(p.status, 'nocatalog');
  assert.equal(res.sections[1].title, 'Diğer kalemler');
  assert.ok(res.warnings.some((w) => w.kind === 'nocatalog' && w.item === 'Dağıtım panosu'));
  assert.equal(res.counts.complete, 1);
  assert.equal(res.counts.nocatalog, 1);
});

// ---------------------------------------------------------------- eklenti (SARTNAME, FIYATAL, rapor kaynağı)

function host() {
  const project = { list: [examplePanel()], cur: 0 };
  const toasts = [], saved = [];
  const H = {
    app: { fileName: 'deneme.vcad' }, editor: { run() {} }, modelDoc: null, h: () => ({}), toast: (m, bad) => toasts.push([m, !!bad]),
    saveBlob: (...a) => { saved.push(a); return a[0]; }, project: () => project, saveProject: () => {},
  };
  setHost(H);
  return { H, project, toasts, saved };
}

test('eklenti: komutlar, menü, rapor kaynağı; şablonlar yüklenir', () => {
  for (const [c, a] of [['SPECGEN', 'specgen'], ['TECHSPEC', 'specgen'], ['SARTNAME', 'specgen'], ['TEKNIKSARTNAME', 'specgen'], ['PRICEIMPORT', 'priceimport'], ['FIYATAL', 'priceimport'], ['FIYATICEAKTAR', 'priceimport'], ['FIYATORNEK', 'pricesample']]) {
    assert.equal(registry.commands[c], a, c);
    assert.ok(registry.actions[a], a);
  }
  assert.equal(registry.commands.MALIYET, 'boqcost', 'MALIYET değişmez');
  assert.ok(!registry.commands.KESIF, 'KESIF komutu eklenmez');
  assert.ok(registry.menu.some((m) => m.kbd === 'SARTNAME') && registry.menu.some((m) => m.kbd === 'FIYATAL'));
  assert.ok(registry.reportSources[SPEC_SOURCE]);
  setSpecForms(SPEC_RAW);
  assert.ok(SPEC_FORMS.has('teknik-sartname') && SPEC_FORMS.has('kisa-tarif'));
  assert.equal([...SPEC_FORMS.keys()][0], 'teknik-sartname');
});

test('eklenti: makeSpec + rapor kaynağı (RAPORLAR) + rapor yöneticisine ekleme; durum .vcad eklenti verisinde', () => {
  const { project } = host();
  setSpecForms(SPEC_RAW);
  CAT.store.clear('generic');
  CAT.store.load('generic', JSON.parse(fs.readFileSync(new URL('../data/catalog/generic/kablo.json', import.meta.url), 'utf8')));
  const st = costState();
  st.lists = [parsePriceList(EXAMPLE_CSV, { name: 'Örnek', id: 'LX' }).list];
  const res = makeSpec();
  assert.ok(res.items.length > 0);
  assert.equal(res.form.id, 'teknik-sartname');
  assert.ok(res.items.filter((x) => x.cat === 'Kablolar').every((x) => x.catalog), 'kablolar jenerik katalogdan');
  assert.equal(project.ext.budget, budgetState());
  budgetState().template = 'kisa-tarif';
  assert.equal(specTemplate().form.id, 'kisa-tarif');
  budgetState().template = 'teknik-sartname';
  // rapor motoru: şablon + kayıtlı kaynak
  const form = SPEC_FORMS.get('teknik-sartname').form;
  const rep = buildReport(form, {}, { sources: registry.reportSources });
  assert.ok(rep.rows.length > 10);
  assert.ok(rep.rows.some((r) => r.kind === 'warning'));
  assert.ok(rep.pageCount >= 1);
  const id = addToReports();
  assert.equal(id, 'teknik-sartname');
  assert.ok(reportsState().forms['teknik-sartname'].options.spec);
  assert.ok(reportsState().selected.includes('teknik-sartname'));
  CAT.store.clear('generic');
  setHost(null);
});

test('eklenti FIYATAL: XLSX, PDF ve CSV dosyası → aynı liste; sihirbaz eşlemesi hatırlanır; MALIYET listesine eklenir', async () => {
  const { project } = host();
  setPdfjs(pdfjs);
  const list = sampleList();
  const ref = csvPath(list);
  const xlsx = writeXlsx([{ name: 'Liste', rows: [['KURGUSAL'], [], ...priceListRows(list)] }]);
  const pdf = await priceListPdf(list);
  const csv = toCsv(priceListRows(list).map((r, i) => (i ? r.map((v) => (typeof v === 'number' ? csvNum(v, 4) : v)) : r)));
  for (const [name, data] of [['l.xlsx', xlsx], ['l.pdf', pdf], ['l.csv', new TextEncoder().encode(csv)]]) {
    const src = await readPriceSource(name, data);
    const s = src.sheets[0];
    const cfg = initialMapping(s);
    assert.ok(cfg.ok, name);
    const r = parseWithMapping(s, cfg, { name: list.name });
    assert.deepEqual(r.errors, [], name);
    assert.equal(r.list.items.length, 42, `${name}: %100 satır`);
    assert.deepEqual(r.list.items.map(pick), ref.list.items.map(pick), name);
  }
  // başsız akış (iletişim kutusu yok): doğrudan içe aktarır, eşleme hatırlanır
  const out = await priceImportFlow({ name: 'deneme.xlsx', data: xlsx });
  assert.equal(out.list.items.length, 42);
  assert.equal(costState().lists.at(-1).name, 'deneme');
  assert.ok(Object.keys(project.ext.budget.profiles).length === 1);
  // aynı adla yeniden: yerine konur
  const again = importParsedList({ ...out.list, items: out.list.items.slice(0, 3) });
  assert.ok(again.replaced);
  assert.equal(costState().lists.filter((l) => l.name === 'deneme').length, 1);
  // sihirbaz: hatırlanan eşleme (başlık "Birim Fiyat" yerine elle eşlenmiş sütun)
  const odd = [['Kod', 'Ad', 'Tutar'], ['Q1', 'x', '5,5']];
  const s0 = { name: 'odd', rows: odd };
  budgetState().profiles[mappingSignature(odd, 0)] = { map: ['poz', 'desc', 'price'], decimal: ',' };
  const cfg = initialMapping(s0);
  assert.ok(cfg.remembered);
  assert.equal(parseWithMapping(s0, cfg).list.items[0].price, 5.5);
  // örnek dosyalar
  const smp = await sampleFiles();
  assert.equal(readWorkbook(smp.xlsx).sheets[0].rows.length, smp.list.items.length + 2);
  const t = await readPdfTable(smp.pdf, pdfjs);
  assert.equal(parsePriceList(t.rows, { lineLabels: t.labels }).list.items.length, smp.list.items.length);
  await assert.rejects(readPriceSource('bos.pdf', await priceListPdf({ name: 'x', items: [] })), /tablo bulunamadı|PDF/);
  setPdfjs(null);
  setHost(null);
});
