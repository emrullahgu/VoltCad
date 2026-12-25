// İnceleme düzeltmeleri (SARTNAME / FIYATAL): PDF grup başlıkları ve tek kalemli bölümler, KAK katalog bağlantısı,
// XLSX yüzde biçimli hücreler, FIYATAL sonrası MALIYET sekmesinin yenilenmesi
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { parsePriceList } from '../src/prices.js';
import { tableFromItems, isSectionHeading } from '../src/prices-pdf.js';
import { readXlsx } from '../src/catalog-import.js';
import { readWorkbook } from '../src/xlsx.js';
import { catalogLinks, buildSpec, parseSpecForm } from '../src/spec/sartname.js';
import { CatalogStore } from '../src/catalog.js';
import { examplePanel } from '../src/panel.js';
import { costQuantities } from '../src/boqcost.js';
import { registry, setHost } from '../src/ext-api.js';
import { readPriceSource, initialMapping, parseWithMapping, importParsedList } from '../src/ext/budget.js';
import { costState } from '../src/ext/boqcost.js';

const it = (page, x, y, s, w = s.length * 4.5, h = 8) => ({ page, x, y, w, h, s });
const HEAD = (y) => [it(1, 40, y, 'Poz No'), it(1, 120, y, 'Tanım'), it(1, 330, y, 'Birim'), it(1, 400, y, 'Birim Fiyat')];
const ROW = (y, poz, desc, unit, price) => [it(1, 40, y, poz), it(1, 120, y, desc), it(1, 330, y, unit), it(1, 400, y, price)];

/** Bölümlü birim fiyat cetveli: başlıklar xHead sütununda, satır adımı 11 pt */
function sectioned(xHead) {
  const items = [...HEAD(760)];
  let y = 760;
  const step = () => { y -= 11; return y; };
  items.push(it(1, xHead, step(), '1. KABLOLAR'));
  for (let i = 0; i < 3; i++) items.push(...ROW(step(), `K.${i}`, `Kablo ${i}`, 'm', `${10 + i},00`));
  items.push(it(1, xHead, step(), '2. PANOLAR'));
  items.push(...ROW(step(), 'P.1', 'Pano tek', 'adet', '1.000,00'));
  items.push(it(1, xHead, step(), '3. AYDINLATMA'));
  for (let i = 0; i < 3; i++) items.push(...ROW(step(), `A.${i}`, `Armatür ${i}`, 'adet', `${50 + i},00`));
  return items;
}

test('düzeltme: PDF tablosunda grup başlığından sonraki tek kalemli bölüm atılmaz', () => {
  const t = tableFromItems(sectioned(40));
  const r = parsePriceList(t.rows, { lineLabels: t.labels });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.list.items.map((x) => x.poz), ['K.0', 'K.1', 'K.2', 'P.1', 'A.0', 'A.1', 'A.2']);
  const p1 = r.list.items.find((x) => x.poz === 'P.1');
  assert.equal(p1.price, 1000);
  assert.equal(p1.desc, 'Pano tek');
  assert.equal(t.stats.headings, 3);
  assert.equal(t.stats.dropped, 0);
  // başlık satırı bozulmaz (ilk grup başlığı başlığa eklenmez)
  assert.deepEqual(t.rows[t.header], ['Poz No', 'Tanım', 'Birim', 'Birim Fiyat']);
});

test('düzeltme: uzaktaki tek satır (alt bilgi) yine atılır', () => {
  const items = [...HEAD(760)];
  for (let i = 0; i < 5; i++) items.push(...ROW(749 - i * 11, `K.${i}`, `Kablo ${i}`, 'm', `${10 + i},00`));
  items.push(it(1, 40, 60, 'Baskı 2026'), it(1, 400, 60, '3'));
  const t = tableFromItems(items);
  assert.equal(t.rows.length, 6);
  assert.equal(t.stats.dropped, 1);
});

test('düzeltme: Tanım sütunundaki grup başlığı önceki kalemin tanımına eklenmez', () => {
  const t = tableFromItems(sectioned(120));
  const r = parsePriceList(t.rows, { lineLabels: t.labels });
  assert.deepEqual(r.list.items.map((x) => x.poz), ['K.0', 'K.1', 'K.2', 'P.1', 'A.0', 'A.1', 'A.2']);
  assert.equal(r.list.items.find((x) => x.poz === 'K.2').desc, 'Kablo 2');
  assert.equal(r.list.items.find((x) => x.poz === 'P.1').desc, 'Pano tek');
  assert.equal(t.stats.merged, 0);
  assert.deepEqual(t.rows[t.header], ['Poz No', 'Tanım', 'Birim', 'Birim Fiyat']);
  // gerçek kaydırılmış hücre (satır adımından dar aralık, küçük harf) birleşmeye devam eder
  const items = [...HEAD(760)];
  for (let i = 0; i < 6; i++) items.push(...ROW(746 - i * 14, `K.${i}`, `Kablo ${i}`, 'm', `${10 + i},00`));
  items.push(it(1, 120, 746 - 2 * 14 - 9, 'devamı (kaydırılmış)'));
  const t2 = tableFromItems(items);
  assert.equal(t2.stats.merged, 1);
  assert.equal(parsePriceList(t2.rows).list.items.find((x) => x.poz === 'K.2').desc, 'Kablo 2 devamı (kaydırılmış)');
  // sezgi: büyük harfli ama dar aralıklı satır başlık sayılmaz
  const prev = { page: 1, y: 100 };
  assert.equal(isSectionHeading({ page: 1, y: 89, cells: [['KABLOLAR'], []] }, prev, 11), true);
  assert.equal(isSectionHeading({ page: 1, y: 93, cells: [['KABLOLAR'], []] }, prev, 11), false);
  assert.equal(isSectionHeading({ page: 1, y: 89, cells: [['devamı'], []] }, prev, 11), false);
  assert.equal(isSectionHeading({ page: 1, y: 89, cells: [['1.2 Kablolar'], []] }, prev, 11), true);
});

function genericStore() {
  const st = new CatalogStore();
  for (const f of fs.readdirSync(new URL('../data/catalog/generic/', import.meta.url))) st.load('generic', JSON.parse(fs.readFileSync(new URL(`../data/catalog/generic/${f}`, import.meta.url), 'utf8')));
  return st;
}

test('düzeltme: KAK kalemi devrenin MCB kaydına bağlanmaz; RCBO kaydına bağlanır', () => {
  const store = genericStore();
  const lookup = (id) => store.get(id);
  const list = [examplePanel()];
  const c = list[0].circuits.find((x) => x.rcd);
  assert.ok(c, 'varsayılan panoda KAK\'lı devre');
  c.catalogId = 'gen-mcb-1p-c-6ka';
  delete c.rcdCatalogId;
  const links = catalogLinks(list, [], null, lookup);
  const kak = [...links.keys()].filter((k) => k.includes('Kaçak akım rölesi'));
  for (const k of kak) assert.ok(!links.get(k).includes('gen-mcb-1p-c-6ka'), k);
  assert.ok([...links.values()].some((v) => v.includes('gen-mcb-1p-c-6ka')), 'MCB kalemi bağlı kalır');
  // şartname: KAK maddesi MCB kaydını "bağlı" göstermez
  const raw = fs.readFileSync(new URL('../forms/sartname/teknik-sartname.vform', import.meta.url), 'utf8');
  const tpl = parseSpecForm(raw);
  const res = buildSpec({ rows: costQuantities(list).rows, links, lookup, records: store.all(), spec: tpl.spec, meta: {} });
  const kakItems = res.items.filter((x) => /Kaçak akım rölesi/.test(x.item));
  assert.ok(kakItems.length >= 1);
  for (const x of kakItems) {
    assert.notEqual(x.catalog?.id, 'gen-mcb-1p-c-6ka', x.item);
    assert.notEqual(x.catalog?.from, 'bağlı', x.item);
  }
  // RCBO kaydı (rcdCatalogId yazılmamış eski proje) → KAK kalemine bağlanır
  store.put('user', { id: 'user-rcbo', kind: 'RCBO', description: 'Deneme RCBO', source: { type: 'user' }, electrical: { In: [16], poles: 2, IdN_mA: [30] }, trip: { kind: 'MCB', params: { curve: 'C' } } });
  c.catalogId = 'user-rcbo';
  const l2 = catalogLinks(list, [], null, lookup);
  assert.ok([...l2.entries()].some(([k, v]) => k.includes('Kaçak akım rölesi') && v.includes('user-rcbo')));
  // açık rcdCatalogId her zaman kullanılır
  c.catalogId = 'gen-mcb-1p-c-6ka'; c.rcdCatalogId = 'gen-rccb-2p-typea';
  const l3 = catalogLinks(list, [], null);
  assert.ok([...l3.entries()].some(([k, v]) => k.includes('Kaçak akım rölesi') && v.includes('gen-rccb-2p-typea')));
});

/** Yüzde biçimli (numFmtId 9) "Fire %" sütunlu en küçük XLSX */
function pctXlsx() {
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const RNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const is = (ref, s) => `<c r="${ref}" t="inlineStr"><is><t>${s}</t></is></c>`;
  const rows = [
    `<row r="1">${is('A1', 'Poz No')}${is('B1', 'Tanım')}${is('C1', 'Birim Fiyat')}${is('D1', 'Fire %')}</row>`,
    `<row r="2">${is('A2', 'X.1')}${is('B2', 'Kalem')}<c r="C2"><v>12.5</v></c><c r="D2" s="1"><v>0.05</v></c></row>`,
    `<row r="3">${is('A3', 'X.2')}${is('B3', 'Kalem 2')}<c r="C3"><v>7</v></c><c r="D3" s="2"><v>0.07</v></c></row>`,
  ];
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    'xl/workbook.xml': strToU8(`<?xml version="1.0"?><workbook xmlns="${NS}" xmlns:r="${RNS}"><sheets><sheet name="L" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/styles.xml': strToU8(`<?xml version="1.0"?><styleSheet xmlns="${NS}"><numFmts count="1"><numFmt numFmtId="170" formatCode="0.0&quot; adet&quot;%"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="9"/><xf numFmtId="170"/></cellXfs></styleSheet>`),
    'xl/worksheets/sheet1.xml': strToU8(`<?xml version="1.0"?><worksheet xmlns="${NS}"><sheetData>${rows.join('')}</sheetData></worksheet>`),
  });
}

test('düzeltme: XLSX yüzde biçimli Fire % hücresi gösterilen değerle okunur', async () => {
  const bytes = pctXlsx();
  // varsayılan okuyucu davranışı değişmez
  assert.equal(readXlsx(bytes).rows[1][3], 0.05);
  assert.equal(readWorkbook(bytes).sheets[0].rows[1][3], 0.05);
  assert.equal(readWorkbook(bytes, { percentScale: true }).sheets[0].rows[1][3], 5);
  const src = await readPriceSource('l.xlsx', bytes);
  const s = src.sheets[0];
  const r = parseWithMapping(s, initialMapping(s));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.list.items.map((x) => x.waste), [5, 7]);
  assert.ok(!r.warnings.some((w) => /yüzde/.test(w)), r.warnings.join('; '));
  // biçimi okunamayan sayısal kesirli yüzde: uyarı
  const r2 = parsePriceList([['Poz No', 'Tanım', 'Birim Fiyat', 'Fire %'], ['X.1', 'a', 10, 0.05]]);
  assert.equal(r2.list.items[0].waste, 0.05);
  assert.ok(r2.warnings.some((w) => /yüzde biçimi/.test(w)));
  // metin "5" ya da "%5" uyarı üretmez
  assert.ok(!parsePriceList([['Poz No', 'Tanım', 'Birim Fiyat', 'Fire %'], ['X.1', 'a', '10', '0,5']]).warnings.some((w) => /yüzde biçimi/.test(w)));
});

test('düzeltme: FIYATAL içe aktarma açık MALIYET sekmesini yeniler', async () => {
  const project = { list: [examplePanel()], cur: 0 };
  const mk = (tag, attrs, ...kids) => ({ tag, attrs, kids, value: '', classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, appendChild() {}, append() {}, replaceChildren() {}, addEventListener() {}, setAttribute() {}, style: {} });
  setHost({ app: { fileName: 'd.vcad' }, editor: { run() {} }, modelDoc: null, h: mk, toast() {}, project: () => project, saveProject() {} });
  const tab = registry.tabs.find((t) => t.key === 'boqcost' || t.label === 'Maliyet');
  assert.ok(tab);
  let renders = 0;
  const el = { isConnected: true, classList: { contains: () => false }, scrollTop: 0, replaceChildren() { renders++; } };
  tab.render(el);
  assert.equal(renders, 1);
  const n0 = costState().lists.length;
  importParsedList({ id: 'LZ', name: 'Yeni liste', currency: costState().currency, items: [{ poz: 'Z.1', desc: 'NYM 3x2,5 kablo', unit: 'm', price: 3 }] });
  assert.equal(costState().lists.length, n0 + 1);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(renders, 2, 'MALIYET sekmesi yeniden çizildi');
  el.isConnected = false; // sonraki testleri etkilemesin
  setHost(null);
});
