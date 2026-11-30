// Katalog içe/dışa aktarma (src/catalog-import.js): CSV sütun eşleme, XLSX, ETIM xChange, BMEcat, VoltCAD paketi.
// Tüm örnek veriler KURGUSALDIR (gerçek üretici/ürün değildir).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import {
  guessMapping, matchHeader, mapRows, catalogCsv, readXlsx, readEtimXChange, readBmecat, readCatalogFile, parseXml, xmlUnescape,
  guessKind, curveFromText, rcdFromText, applyFeatureMap, isEtimXChange, TARGET_FIELDS,
} from '../src/catalog-import.js';
import { CatalogStore, makePackage, validateRecord } from '../src/catalog.js';
import { parseCsv } from '../src/prices.js';

const CSV_TR = '﻿Üretici;Parça no;Açıklama;Eğri;In [A];Kutup;Icn [kA];Pv [W/kutup];Fiyat;Para birimi\r\n'
  + 'Kurgusal Elektrik;KE-C16;Kurgusal MCB 1P C16;C;16;1;6;2,6;"1.234,50";TRY\r\n'
  + 'Kurgusal Elektrik;KE-B10;Kurgusal otomatik sigorta B10 1P;;;1;6;;;\r\n'
  + 'Kurgusal Elektrik;KE-RC40;Kurgusal kaçak akım rölesi 40A 30mA tip A;;40;2;;;;\r\n'
  + 'Kurgusal Kablo;KK-NYY-5x10;NYY 5x10 kurgusal kablo;;;;;;;\r\n'
  + ';;;;;;;;;\r\n'
  + 'Kurgusal Elektrik;KE-BOZUK;Kurgusal MCB eğrisiz;;abc;1;6;;;\r\n';

test('başlık eşleme: Türkçe/İngilizce eşanlamlılar, birim ekleri, kW ölçeği, tekrar yok', () => {
  assert.deepEqual(guessMapping(['Üretici', 'Part number', 'Description', 'In [A]', 'IΔn [mA]', 'Pk (kW)', 'Pk', 'bilinmeyen']).map((m) => m && m.key),
    ['manufacturer', 'partNo', 'description', 'In', 'IdN_mA', 'Pk_W', null, null]);
  assert.equal(matchHeader('Pk (kW)').scale, 1000);
  assert.equal(matchHeader('Yük kaybı kW').scale, 1000);
  assert.equal(matchHeader('Kesit [mm²]').key, 'S_mm2');
  assert.equal(matchHeader(''), null);
  // her alanın başlığı geri okumada aynı alana eşlenir (CSV gidiş-dönüş)
  for (const f of TARGET_FIELDS) assert.equal(matchHeader(f.head)?.key, f.key, f.head);
});

test('tür/eğri/KAK kestirimi açıklamadan', () => {
  assert.equal(guessKind('Kurgusal otomatik sigorta C16'), 'MCB');
  assert.equal(guessKind('Kaçak akım rölesi 4P 40A'), 'RCD');
  assert.equal(guessKind('RCBO 1P+N B16'), 'RCBO');
  assert.equal(guessKind('Kompakt şalter 250A'), 'MCCB');
  assert.equal(guessKind('NH bıçak sigorta 100A'), 'FUSE');
  assert.equal(guessKind('N2XH 3x2,5 kablo'), 'CABLE');
  assert.equal(guessKind('Dağıtım trafosu 630 kVA'), 'TRAFO');
  assert.equal(guessKind('bilinmez'), null);
  assert.equal(guessKind('x', 'EC000042'), 'MCB');
  assert.deepEqual(curveFromText('Kurgusal MCB 1P C16'), { curve: 'C', In: 16 });
  assert.deepEqual(curveFromText('B 10A'), { curve: 'B', In: 10 });
  assert.equal(curveFromText('NYY 5x10'), null);
  assert.deepEqual(rcdFromText('40A 30 mA tip AC'), { IdN: 30, type: 'AC' });
});

test('CSV → kayıtlar: eşleme, ondalık virgül, açıklamadan tamamlama, hatalı satır raporu', () => {
  const rows = parseCsv(CSV_TR);
  const r = mapRows(rows, { sourceRef: 'kurgusal-liste.csv', delimiter: ';', sourceDate: '2026-11-30' });
  assert.equal(r.records.length, 4, JSON.stringify(r.errors));
  const [a, b, c, d] = r.records;
  assert.equal(a.id, 'user-kurgusal-elektrik-ke-c16');
  assert.deepEqual([a.kind, a.trip.params.curve, a.electrical.In, a.electrical.poles, a.electrical.Icn_kA, a.losses.Pv_W_per_pole_at_In], ['MCB', 'C', [16], 1, 6, 2.6]);
  assert.deepEqual([a.commercial.price, a.commercial.currency], [1234.5, 'TRY']);
  assert.deepEqual([a.source.type, a.source.ref, a.source.date], ['import', 'kurgusal-liste.csv', '2026-11-30']);
  assert.deepEqual([b.kind, b.trip.params.curve, b.electrical.In], ['MCB', 'B', [10]]); // açıklamadan
  assert.deepEqual([c.kind, c.electrical.IdN_mA, c.electrical.rcdType, c.electrical.In], ['RCD', [30], 'A', [40]]);
  assert.deepEqual([d.kind, d.series, d.electrical.S_mm2, d.electrical.cores], ['CABLE', 'NYY', 10, [5]]);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].row, 6); // boş satırlar sayılmaz (parseCsv atlar)
  assert.ok(r.warnings.some((w) => w.row === 6 && /In/.test(w.msg)));
  for (const x of r.records) assert.ok(validateRecord(x).ok);
});

test('CSV: başlıksız dosya + elle eşleme, varsayılan tür, yinelenen kimlik', () => {
  const rows = parseCsv('A1;Kurgusal trafo;630;4;6,5\nA1;Kurgusal trafo 2;1000;6;10,5\n');
  const r = mapRows(rows, { header: false, mapping: ['partNo', 'description', 'Sr_kVA', 'uk_pct', { key: 'Pk_W', scale: 1000 }], kind: 'TRAFO' });
  assert.equal(r.records.length, 2);
  assert.deepEqual(r.records.map((x) => x.id), ['user-a1', 'user-a1-2']);
  assert.deepEqual([r.records[0].kind, r.records[0].electrical.Sr_kVA, r.records[0].electrical.Pk_W], ['TRAFO', 630, 6500]);
  assert.ok(r.warnings.some((w) => /yinelenen/.test(w.msg)));
});

test('CSV gidiş-dönüş: catalogCsv → readCatalogFile → mapRows aynı alanları verir', () => {
  const st = new CatalogStore();
  for (const f of ['mcb.json', 'kablo.json', 'trafo.json', 'rcd.json']) st.load('generic', JSON.parse(fs.readFileSync(`data/catalog/generic/${f}`, 'utf8')));
  const recs = st.all().filter((_, i) => i % 7 === 0);
  const csv = catalogCsv(recs);
  assert.ok(csv.startsWith('﻿Kimlik;Tür;'));
  const t = readCatalogFile('liste.csv', new TextEncoder().encode(csv));
  assert.equal(t.type, 'table');
  assert.equal(t.delimiter, ';');
  const back = mapRows(t.rows, { delimiter: t.delimiter });
  assert.deepEqual(back.errors, []);
  assert.equal(back.records.length, recs.length);
  for (let i = 0; i < recs.length; i++) {
    const a = recs[i], b = back.records[i];
    assert.equal(b.id, a.id);
    assert.equal(b.kind, a.kind);
    assert.deepEqual(b.electrical, a.electrical, a.id);
    assert.deepEqual(b.trip?.params?.curve, a.trip?.params?.curve);
    assert.equal(b.source.ref, a.source.ref);
  }
});

function xlsx({ shared, sheetXml, sheets = [['Liste', 'sheet1.xml']], extraSheets = {} }) {
  const wb = `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map(([n], i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`;
  const rels = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map(([, f], i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/${f}"/>`).join('')}</Relationships>`;
  const sst = `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}">${shared.map((s) => (Array.isArray(s) ? `<si>${s.map((r) => `<r><t xml:space="preserve">${r}</t></r>`).join('')}<rPh><t>yok say</t></rPh></si>` : `<si><t>${s}</t></si>`)).join('')}</sst>`;
  const files = { '[Content_Types].xml': strToU8('<Types/>'), 'xl/workbook.xml': strToU8(wb), 'xl/_rels/workbook.xml.rels': strToU8(rels), 'xl/sharedStrings.xml': strToU8(sst), 'xl/worksheets/sheet1.xml': strToU8(sheetXml) };
  for (const [k, v] of Object.entries(extraSheets)) files[`xl/worksheets/${k}`] = strToU8(v);
  return zipSync(files);
}

test('XLSX okuyucu: paylaşılan/zengin/satır içi dizgi, sayı, boş hücre, mantıksal, sayfa seçimi → eşleme', () => {
  const shared = ['Üretici', 'Açıklama', 'In [A]', 'Icn [kA]', 'Kurgusal &amp; Ortak', ['Kurgusal ', 'MCB C20']];
  const sheet = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>
    <row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2" t="s"><v>5</v></c><c r="D2"><v>6</v></c></row>
    <row r="4"><c r="A4" t="inlineStr"><is><t>Satır içi</t></is></c><c r="B4" t="str"><v>Kurgusal kompakt şalter 3P</v></c><c r="C4"><v>2.5E2</v></c><c r="D4"><v>36</v></c><c r="E4" t="b"><v>1</v></c></row>
  </sheetData></worksheet>`;
  const sheet2 = '<worksheet><sheetData><row r="1"><c r="B1"><v>42</v></c></row></sheetData></worksheet>';
  const bytes = xlsx({ shared, sheetXml: sheet, sheets: [['Liste', 'sheet1.xml'], ['İkinci', 'sheet2.xml']], extraSheets: { 'sheet2.xml': sheet2 } });
  const x = readXlsx(bytes);
  assert.deepEqual(x.sheets, ['Liste', 'İkinci']);
  assert.deepEqual(x.rows, [['Üretici', 'Açıklama', 'In [A]', 'Icn [kA]'], ['Kurgusal & Ortak', 'Kurgusal MCB C20', '', 6], ['Satır içi', 'Kurgusal kompakt şalter 3P', 250, 36, 'TRUE']]);
  assert.deepEqual(readXlsx(bytes, { sheet: 'İkinci' }).rows, [['', 42]]);
  assert.deepEqual(readXlsx(bytes, { sheet: 1 }).sheet, 'İkinci');
  const t = readCatalogFile('liste.xlsx', bytes);
  assert.equal(t.format, 'xlsx');
  const r = mapRows(t.rows);
  assert.equal(r.records.length, 2, JSON.stringify(r.errors));
  assert.deepEqual([r.records[0].kind, r.records[0].trip.params.curve, r.records[0].electrical.In, r.records[0].electrical.Icn_kA], ['MCB', 'C', [20], 6]);
  assert.deepEqual([r.records[1].kind, r.records[1].electrical.In, r.records[1].electrical.Icu_kA], ['MCCB', [250], undefined]);
  assert.throws(() => readXlsx(strToU8('zip değil')), /XLSX/);
});

test('XML yardımcıları: varlıklar, CDATA, ad alanı öneki, yorum', () => {
  assert.equal(xmlUnescape('a &amp; b &lt;c&gt; &#x130; &#304; &quot;'), 'a & b <c> İ İ "');
  const x = parseXml('<?xml version="1.0"?><!-- yorum --><b:Kok b:ad="1"><Ic><![CDATA[<ham>]]></Ic><Bos/></b:Kok>');
  const kok = x.children[0];
  assert.equal(kok.name, 'Kok');
  assert.equal(kok.attrs.ad, '1');
  assert.equal(kok.children[0].text, '<ham>');
  assert.equal(kok.children[1].name, 'Bos');
});

const XCHANGE = {
  CatalogueId: 'KURGUSAL-2026', CatalogueVersion: '1', Language: ['tr-TR'], CurrencyCode: 'EUR',
  Supplier: [{
    SupplierName: 'Kurgusal Tedarikçi',
    Product: [
      {
        ProductIdentification: { ManufacturerName: 'Kurgusal Üretici', ManufacturerProductNumber: 'KU-C16-1P', ProductGtin: ['0000000000000'] },
        ProductDetails: { ProductDescriptions: [{ DescriptionLanguage: 'en', MinimalProductDescription: 'Fictional MCB C16 1P' }, { DescriptionLanguage: 'tr', MinimalProductDescription: 'Kurgusal MCB C16 1P' }] },
        EtimClassification: [
          { EtimReleaseVersion: '8.0', EtimClassCode: 'EC000042', EtimFeatures: [] },
          { EtimReleaseVersion: '9.0', EtimClassCode: 'EC000042', EtimFeatures: [{ EtimFeatureCode: 'EF999001', EtimValueNumeric: 16 }, { EtimFeatureCode: 'EF999002', EtimValueCode: 'EV999003' }, { EtimFeatureCode: 'EF999004', EtimValueRangeLower: 230, EtimValueRangeUpper: 400 }, { EtimFeatureCode: 'EF999005', EtimValueLogical: true }] },
        ],
        TradeItem: [{ ItemIdentification: { SupplierItemNumber: 'TED-1' }, Pricings: [{ ItemPrices: [{ NetPrice: '12.40' }] }] }],
      },
      {
        productidentification: { manufacturername: 'Kurgusal Üretici', manufacturerproductnumber: 'KU-NYY-3x2,5' },
        productdetails: { productdescriptions: [{ descriptionlanguage: 'tr', minimalproductdescription: 'Kurgusal NYY 3x2,5 kablo' }] },
      },
      { ProductIdentification: { ManufacturerProductNumber: 'KU-BOS' }, ProductDetails: {}, EtimClassification: [{ EtimClassCode: 'EC000042' }] },
    ],
  }],
};

test('ETIM xChange: tanıma, ürün alanları, dil tercihi, en yeni ETIM sürümü, özellikler, fiyat; özellik eşleme tablosu', () => {
  assert.ok(isEtimXChange(XCHANGE));
  assert.ok(!isEtimXChange(makePackage([])));
  const r = readEtimXChange(XCHANGE);
  assert.equal(r.format, 'etim-xchange');
  assert.equal(r.meta.catalogueId, 'KURGUSAL-2026');
  assert.equal(r.records.length, 2);
  const [a, b] = r.records;
  assert.deepEqual([a.manufacturer, a.partNo, a.description, a.kind], ['Kurgusal Üretici', 'KU-C16-1P', 'Kurgusal MCB C16 1P', 'MCB']);
  assert.deepEqual([a.classification.etim, a.classification.etimVersion], ['EC000042', '9.0']);
  assert.deepEqual(a.classification.features.map((f) => [f.code, f.value]), [['EF999001', 16], ['EF999002', 'EV999003'], ['EF999004', [230, 400]], ['EF999005', true]]);
  assert.deepEqual([a.trip.params.curve, a.electrical.In], ['C', [16]]); // açıklamadan
  assert.deepEqual([a.commercial.orderNo, a.commercial.gtin, a.commercial.price, a.commercial.currency], ['TED-1', '0000000000000', 12.4, 'EUR']);
  assert.match(a.source.ref, /ETIM xChange KURGUSAL-2026/);
  assert.deepEqual([b.kind, b.electrical.S_mm2, b.series], ['CABLE', 2.5, 'NYY']); // küçük harfli anahtarlar da okunur
  assert.equal(r.errors.length, 1); // 3. ürün: açıklama/eğri yok → MCB doğrulaması başarısız
  // kullanıcı eşleme tablosu: EF kodu → alan
  const r2 = readEtimXChange(JSON.stringify(XCHANGE), { featureMap: { EF999001: { path: 'electrical.In', type: 'list' }, EF999004: { path: 'electrical.Ue', type: 'num' } } });
  assert.deepEqual([r2.records[0].electrical.In, r2.records[0].electrical.Ue], [[16], 230]);
  const rec = { classification: { features: [{ code: 'EF1', value: '2,5' }] } };
  assert.equal(applyFeatureMap(rec, { EF1: { path: 'electrical.S_mm2', type: 'num' } }), 1);
  assert.equal(rec.electrical.S_mm2, 2.5);
  assert.equal(readEtimXChange({ Supplier: [] }).errors.length, 1);
});

const BMECAT_2005 = `<?xml version="1.0" encoding="UTF-8"?>
<BMECAT version="2005" xmlns="http://www.bmecat.org/bmecat/2005">
 <HEADER><CATALOG><LANGUAGE>tur</LANGUAGE><CATALOG_ID>K1</CATALOG_ID><CATALOG_NAME>Kurgusal katalog</CATALOG_NAME><DATETIME type="generation_date"><DATE>2026-11-01</DATE></DATETIME><CURRENCY>EUR</CURRENCY></CATALOG>
  <SUPPLIER><SUPPLIER_NAME>Kurgusal Tedarik &amp; Ticaret</SUPPLIER_NAME></SUPPLIER></HEADER>
 <T_NEW_CATALOG>
  <PRODUCT mode="new"><SUPPLIER_PID>T-100</SUPPLIER_PID>
   <PRODUCT_DETAILS><DESCRIPTION_SHORT>Kurgusal kaçak akım rölesi 4P 40A 300mA tip B</DESCRIPTION_SHORT><INTERNATIONAL_PID type="gtin">1111111111111</INTERNATIONAL_PID><MANUFACTURER_PID>KU-RCCB-40</MANUFACTURER_PID><MANUFACTURER_NAME>Kurgusal Üretici</MANUFACTURER_NAME></PRODUCT_DETAILS>
   <PRODUCT_FEATURES><REFERENCE_FEATURE_SYSTEM_NAME>ETIM-9.0</REFERENCE_FEATURE_SYSTEM_NAME><REFERENCE_FEATURE_GROUP_ID>EC999999</REFERENCE_FEATURE_GROUP_ID>
    <FEATURE><FNAME>EF999010</FNAME><FVALUE>40</FVALUE><FUNIT>EU999</FUNIT></FEATURE><FEATURE><FNAME>EF999011</FNAME><FVALUE>4</FVALUE></FEATURE></PRODUCT_FEATURES>
   <PRODUCT_FEATURES><REFERENCE_FEATURE_SYSTEM_NAME>ECLASS-12.0</REFERENCE_FEATURE_SYSTEM_NAME><REFERENCE_FEATURE_GROUP_ID>27-14-22-02</REFERENCE_FEATURE_GROUP_ID></PRODUCT_FEATURES>
   <PRODUCT_PRICE_DETAILS><PRODUCT_PRICE price_type="net_list"><PRICE_AMOUNT>55.10</PRICE_AMOUNT><PRICE_CURRENCY>TRY</PRICE_CURRENCY></PRODUCT_PRICE></PRODUCT_PRICE_DETAILS>
  </PRODUCT>
 </T_NEW_CATALOG>
</BMECAT>`;
const BMECAT_12 = `<BMECAT version="1.2"><HEADER><SUPPLIER><SUPPLIER_NAME>Kurgusal Eski</SUPPLIER_NAME></SUPPLIER></HEADER><T_NEW_CATALOG>
 <ARTICLE><SUPPLIER_AID>E-1</SUPPLIER_AID><ARTICLE_DETAILS><DESCRIPTION_SHORT>Kurgusal N2XH 5x16 kablo</DESCRIPTION_SHORT><MANUFACTURER_AID>KE-N2XH-5x16</MANUFACTURER_AID></ARTICLE_DETAILS>
  <ARTICLE_PRICE_DETAILS><ARTICLE_PRICE><PRICE_AMOUNT>3,25</PRICE_AMOUNT></ARTICLE_PRICE></ARTICLE_PRICE_DETAILS></ARTICLE>
</T_NEW_CATALOG></BMECAT>`;

test('BMEcat 2005 (PRODUCT) ve 1.2 (ARTICLE): üretici, ETIM/ECLASS sınıfı, özellikler, fiyat, açıklamadan tamamlama', () => {
  const r = readBmecat(BMECAT_2005);
  assert.equal(r.records.length, 1, JSON.stringify(r.errors));
  const a = r.records[0];
  assert.deepEqual([a.kind, a.manufacturer, a.partNo, a.commercial.orderNo, a.commercial.gtin], ['RCD', 'Kurgusal Üretici', 'KU-RCCB-40', 'T-100', '1111111111111']);
  assert.deepEqual([a.classification.etim, a.classification.etimVersion, a.classification.eclass], ['EC999999', '9.0', '27-14-22-02']);
  assert.deepEqual(a.classification.features, [{ code: 'EF999010', value: '40', unit: 'EU999' }, { code: 'EF999011', value: '4', unit: null }]);
  assert.deepEqual([a.electrical.IdN_mA, a.electrical.rcdType], [[300], 'B']);
  assert.deepEqual([a.commercial.price, a.commercial.currency, a.source.date], [55.1, 'TRY', '2026-11-01']);
  const r2 = readBmecat(BMECAT_12, { featureMap: {} });
  const b = r2.records[0];
  assert.deepEqual([b.kind, b.manufacturer, b.partNo, b.electrical.S_mm2, b.electrical.cores, b.series, b.commercial.price], ['CABLE', 'Kurgusal Eski', 'KE-N2XH-5x16', 16, [5], 'N2XH', 3.25]);
  assert.equal(readBmecat('<KOK/>').errors.length, 1);
  // dosya yönlendirme: .xml → BMEcat
  assert.equal(readCatalogFile('k.xml', new TextEncoder().encode(BMECAT_2005)).format, 'bmecat');
});

test('readCatalogFile: VoltCAD paketi, ETIM xChange JSON, geçersiz JSON', () => {
  const pkg = makePackage([{ id: 'k-1', kind: 'CABLE', description: 'Kurgusal kablo', electrical: { S_mm2: 4, mat: 'Cu' }, source: { type: 'user', ref: 'deneme' } }, { id: 'k-2', kind: 'MCB', description: 'eğrisiz' }]);
  const r = readCatalogFile('paket.json', JSON.stringify(pkg));
  assert.equal(r.type, 'records');
  assert.equal(r.format, 'voltcad');
  assert.deepEqual(r.records.map((x) => [x.id, x.source.type]), [['k-1', 'user']]);
  assert.equal(r.errors.length, 1);
  assert.equal(readCatalogFile('x.json', new TextEncoder().encode(JSON.stringify(XCHANGE))).format, 'etim-xchange');
  assert.throws(() => readCatalogFile('x.json', '{bozuk'), /JSON/);
  const tsv = readCatalogFile('x.txt', 'Açıklama\tIn\nKurgusal MCB C10\t10\n');
  assert.equal(tsv.delimiter, '\t');
  assert.equal(mapRows(tsv.rows, { delimiter: tsv.delimiter }).records[0].trip.params.curve, 'C');
});
