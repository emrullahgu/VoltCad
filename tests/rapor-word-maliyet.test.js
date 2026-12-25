// Word (.docx) çıktıları, keşif belgeleri (formüllü XLSX / PDF / Word) ve bulguların belge dili. Üretilen dosyalar bağımsız
// okuyucularla açılır: ZIP (fflate), XML (@xmldom, hata = başarısız), PDF (tests/_pdfread.js), formüller (checkFormulas).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { DOMParser } from '@xmldom/xmldom';
import { setLang, setOutLang, addCatalog } from '../src/i18n.js';
import { pctOut, srcOut, toOut } from '../src/i18nout.js';
import { DocxDoc, png } from '../src/docx.js';
import { emf } from '../src/emf.js';
import { electricalReport } from '../src/elreport.js';
import { examplePanel } from '../src/panel.js';
import { costQuantities, computeCost, normalizeState, defaultState, costCsv, rowKey } from '../src/boqcost.js';
import { costDocument, costSheets, costXlsx } from '../src/costreport.js';
import { checkFormulas } from '../src/progress/xlsxf.js';
import { defaultProgress, computeAll, progressCsv } from '../src/progress/model.js';
import { manualItem } from '../src/progress/contract.js';
import { normalizePeriods } from '../src/progress/periods.js';
import { buildProgressPdf } from '../src/progress/report.js';
import { progressXlsx } from '../src/progress/workbook.js';
import { setPdfFontProvider } from '../src/pdftext.js';
import { parseTTF } from '../src/ttf.js';
import { readPdf, allText, LIBERATION } from './_pdfread.js';

for (const c of ['en', 'ar', 'ru', 'de', 'zh-CN']) for (const f of fs.readdirSync(new URL(`../src/locales/${c}/`, import.meta.url))) if (f.endsWith('.json') && !f.startsWith('_')) addCatalog(c, JSON.parse(fs.readFileSync(new URL(`../src/locales/${c}/${f}`, import.meta.url), 'utf8')));
const lib = parseTTF(new Uint8Array(fs.readFileSync(LIBERATION)));
setPdfFontProvider(async () => [lib]);
async function langs(ui, out, fn) { setLang(ui, { persist: false }); setOutLang(out); try { return await fn(); } finally { setLang('tr', { persist: false }); setOutLang(''); } }

/** .docx → {parts, doc, text, tables}; paket ve XML kurallarını da denetler */
function openDocx(bytes) {
  const z = unzipSync(bytes), parts = Object.keys(z);
  const parse = (n) => new DOMParser({ onError: (lvl, m) => { throw new Error(`${n}: ${lvl} ${m}`); } }).parseFromString(strFromU8(z[n]), 'text/xml');
  const xml = Object.fromEntries(parts.filter((n) => /\.(xml|rels)$/.test(n)).map((n) => [n, parse(n)]));
  const ct = strFromU8(z['[Content_Types].xml']);
  for (const n of parts) if (n !== '[Content_Types].xml') assert.ok(ct.includes(`PartName="/${n}"`) || ct.includes(`Extension="${n.split('.').pop()}"`), `içerik türü: ${n}`);
  const rels = [...strFromU8(z['word/_rels/document.xml.rels']).matchAll(/Id="(\w+)"[^>]*Target="([^"]+)"/g)];
  for (const [, , t] of rels) assert.ok(z[`word/${t}`], `ilişki hedefi: ${t}`);
  const raw = strFromU8(z['word/document.xml']);
  for (const [, id] of raw.matchAll(/r:(?:id|embed)="(\w+)"/g)) assert.ok(rels.some((r) => r[1] === id), `ilişki: ${id}`);
  const doc = xml['word/document.xml'], els = (n, t) => Array.from(n.getElementsByTagName(t));
  for (const c of els(doc, 'w:tc')) assert.equal(c.lastChild.nodeName, 'w:p', 'hücre paragrafla biter');
  for (const tb of els(doc, 'w:tbl')) { const g = els(tb, 'w:gridCol').length; for (const r of els(tb, 'w:tr')) assert.equal(els(r, 'w:tc').length, g, 'hücre sayısı'); }
  return { z, raw, doc, els, text: els(doc, 'w:t').map((x) => x.textContent).join('\n') };
}
const panels = () => {
  const a = examplePanel(); a.name = 'ADP'; a.Ze = 0.2; a.Ik3 = 8; a.Icn = 6; a.feeder = { cable: 'NYY 3x240+120', L: 20, S: 240, mat: 'Cu' };
  const b = examplePanel(); b.name = 'TP-1'; b.parent = 'ADP'; b.feeder = { cable: 'NYY 5x10', L: 30, S: 10, mat: 'Cu' }; b.circuits[1].In = 32;
  return [a, b];
};
const priceState = (rows) => {
  const st = normalizeState({ ...defaultState(), currency: 'TRY', vatOn: true, vatPct: 20, rates: { EUR: 35.123456 } });
  st.lists = [{ id: 'L1', name: 'Liste', date: '2026-01-01', currency: 'TRY', items: rows.map((r, i) => ({ poz: `P.${i}`, desc: `Poz tanımı ${i}`, unit: r.unit, price: 10.335 + i * 1.07, currency: i % 3 ? 'TRY' : 'EUR', waste: i % 2 ? 5 : null, labor: 25 })) }];
  st.map = Object.fromEntries(rows.map((r, i) => [r.key, { poz: `P.${i}` }]));
  return st;
};

test('yüzde işareti, sayı parametresi ve kalem adı belge dilinde', async () => {
  await langs('tr', 'tr', () => { assert.equal(pctOut('12,5'), '%12,5'); assert.equal(srcOut('Şalt'), 'Şalt'); });
  await langs('tr', 'en', () => {
    assert.equal(pctOut('12.5'), '12.5%');
    assert.equal(srcOut('Otomatik sigorta (MCB) C16 A 1P'), 'Miniature circuit breaker (MCB) C16 A 1P');
    const m = toOut('In 1.250 A < Ib 1.300,5 A (In ≥ Ib sağlanmıyor)');
    assert.match(m, /1,250 A.*1,300\.5 A/); assert.doesNotMatch(m, /sağlan/);
  });
  await langs('en', 'en', () => assert.equal(srcOut('Kablolar'), 'Cables')); // arayüz İngilizceyken de saklanan ad çevrilir
  await langs('en', 'tr', () => assert.equal(srcOut('Kablolar'), 'Kablolar'));
  await langs('tr', 'de', () => assert.equal(pctOut('12,5'), '12,5\u00a0%'));
});

test('hesap raporu: Türkçe arayüzde İngilizce belge — PDF ve Word\'de Türkçe sözcük ve virgüllü ondalık kalmaz', async () => {
  const meta = { project: 'Sample House', date: '2026-11-27' }, src = { SkQ: 500, Sr: 1000, uk: 6, Pk: 10, Ur: 400, c: 1.1 };
  await langs('tr', 'en', async () => {
    const pdf = allText(await readPdf(await electricalReport(panels(), meta, src))), W = openDocx(await electricalReport(panels(), meta, src, { Doc: DocxDoc }));
    for (const s of [pdf, W.text]) {
      assert.doesNotMatch(s, /[ğşıİĞŞ]/);
      assert.doesNotMatch(s.replace(/\d+x\d+,\d+/g, ''), /\d,\d(?!\d\d(\D|$))/); // kablo kesiti yazımı (3x1,5) dışında
      assert.match(s, /non-conformit|nonconformit|not compliant|breaking capacity/i);
    }
    assert.ok(W.els(W.doc, 'w:tblHeader').length > 0);
    assert.ok(W.raw.includes('w:val="Heading1"') && W.raw.includes('w:val="Heading2"'));
    assert.match(strFromU8(W.z['word/footer1.xml']), /PAGE[\s\S]*NUMPAGES/);
  });
});

test('hak ediş: dört haneli fiyat, kuruş ve 60. uyarıdan sonraki kayıtlar', async () => {
  const st = defaultProgress();
  st.template.vatPct = 20;
  const item = manualItem({ poz: 'P1', qty: 100, price: 1.2345, unit: 'm', desc: 'Cable' });
  st.contract.items.push(item);
  st.periods = normalizePeriods([{ no: 1, date: '2026-03-31', cum: { [item.id]: 100 } }]);
  const res = computeAll(st);
  // 100 × 1,2345 = 123,45. KDV 24,69. Ödenecek 148,14.
  assert.equal(res.icmal[0].now.pay, 148.14);
  res.icmal[0].warnings.push(...Array.from({ length: 75 }, (_, i) => `Issue-${i}`));
  for (const [out, price, pay, date] of [['en', '1.2345', '148.14', 'mm/dd/yyyy'], ['tr', '1,2345', '148,14', 'dd.mm.yyyy']]) {
    await langs(out === 'tr' ? 'en' : 'tr', out, async () => {
      const pdf = allText(await readPdf(await buildProgressPdf(st, res, 0)));
      const doc = openDocx(await buildProgressPdf(st, res, 0, { Doc: DocxDoc }));
      const csv = progressCsv(st, res, 0);
      for (const s of [pdf, doc.text, csv]) {
        assert.ok(s.includes(price) && s.includes(pay));
        assert.ok(s.includes('Issue-74'));
      }
      const z = unzipSync(progressXlsx(st, res));
      const xml = (key) => new DOMParser({ onError: (l, m) => { throw new Error(m); } }).parseFromString(strFromU8(z[key]), 'text/xml');
      const styles = xml('xl/styles.xml'), formats = Array.from(styles.getElementsByTagName('numFmt'));
      assert.ok(formats.some((f) => f.getAttribute('formatCode') === date));
      const cells = Array.from(xml('xl/worksheets/sheet1.xml').getElementsByTagName('c'));
      const p = cells.find((c) => c.textContent === '1.2345');
      const style = styles.getElementsByTagName('cellXfs')[0].getElementsByTagName('xf')[+p.getAttribute('s')];
      assert.equal(formats.find((f) => f.getAttribute('numFmtId') === style.getAttribute('numFmtId')).getAttribute('formatCode'), '#,##0.00##');
      assert.ok(cells.some((c) => c.getElementsByTagName('v')[0]?.textContent === '123.45'));
    });
  }
});

test('Word: Arapça yön, CJK / Kiril metin, özel karakterler, satır sonu, boş belge', async () => {
  await langs('tr', 'ar', async () => {
    const D = new DocxDoc({ title: 'x', header: 'h' }); D.para('لوحة & <1>\nİkinci'); D.table([{ t: 'أ', w: 1 }, { t: 'ب', w: 1, align: 'right' }], [['1', '电缆'], ['\u0001Щит', '']]);
    const W = openDocx(await D.build());
    assert.ok(W.raw.includes('<w:bidiVisual/>') && W.raw.includes('<w:rtl/>') && W.raw.includes('<w:bidi/>'));
    assert.match(W.text, /لوحة & <1>/); assert.match(W.text, /电缆/); assert.match(W.text, /Щит/); assert.ok(!W.raw.includes('\u0001'));
    assert.equal(W.els(W.doc, 'w:br').length, 1);
    assert.match(strFromU8(W.z['word/styles.xml']), /w:val="ar-SA"/);
  });
  const E = openDocx(await new DocxDoc({}).build()); assert.equal(E.text, '');
});

test('Word: çizim işleçleri tek EMF, raster PNG; EMF kayıt zinciri tutarlı', async () => {
  const D = new DocxDoc({}); D.ensure(60); const y = D.y - 40;
  D.line(D.ml, y, D.ml + 50, y); D.rect(D.ml, y, 5, 20); D.path([[D.ml, y], [D.ml + 9, y + 9]], { dash: [1, 1] }); D.text(D.ml, y, 'Ω Щ'); D.y = y - 5;
  D.para('sonra'); D.image(20, 20, 30, 30, { w: 2, h: 1, rgb: Uint8Array.of(255, 0, 0, 0, 0, 255) });
  const W = openDocx(await D.build()), b = W.z['word/media/image1.emf'], v = new DataView(b.buffer, b.byteOffset, b.length);
  assert.equal(W.els(W.doc, 'w:drawing').length, 2); assert.ok(W.z['word/media/image2.png']);
  assert.equal(v.getUint32(40, true), 0x464d4520); assert.equal(v.getUint32(48, true), b.length);
  let o = 0, n = 0, last = 0; while (o < b.length) { last = v.getUint32(o, true); const s = v.getUint32(o + 4, true); assert.ok(s >= 8 && s % 4 === 0); o += s; n++; }
  assert.equal(o, b.length); assert.equal(last, 14); assert.equal(n, v.getUint32(52, true));
  assert.equal(png({ w: 2, h: 2, rgb: new Uint8Array(3) }), null); assert.ok(emf(10, 10, []).length > 100);
});

test('keşif: formüllü XLSX önbellekleri computeCost ile kuruşu kuruşuna aynı; toplamlar, KDV, kategori ve pano', async () => {
  const q = costQuantities(panels(), null, null, { extra: [{ cat: 'Ek kalemler', item: '=1+1', unit: 'adet', qty: 3 }, { item: 'Fiyatsız kalem', unit: 'adet', qty: 1 }] });
  const st = priceState(q.rows); delete st.map[q.rows.find((r) => r.item === 'Fiyatsız kalem').key];
  const cost = computeCost(q.rows, st);
  for (const out of ['tr', 'en', 'ar']) await langs('tr', out, async () => {
    const sh = costSheets(cost, st), r = checkFormulas(sh);
    assert.deepEqual(r.mismatches, []); assert.deepEqual(r.errors, []); assert.ok(r.checked > 20);
    const z = unzipSync(costXlsx(cost, st)); const x = strFromU8(z['xl/worksheets/sheet1.xml']);
    assert.ok(x.includes(`<v>${cost.total}</v>`)); assert.ok(!/<f>1\+1<\/f>/.test(x), 'kullanıcı metni formül olmaz');
    const s = strFromU8(z['xl/sharedStrings.xml']); assert.equal(/Kablolar/.test(s), out === 'tr');
  });
  await langs('en', 'en', async () => { // arayüz de İngilizce: Türkçe saklanan adlar yine çevrilir
    const pdf = allText(await readPdf(await costDocument(cost, st, { project: 'P', date: '2026-11-27' }))), W = openDocx(await costDocument(cost, st, { project: 'P', Doc: DocxDoc }));
    const total = cost.total.toLocaleString('en-US', { minimumFractionDigits: 2 });
    for (const s of [pdf, W.text]) { assert.ok(s.includes(total), total); assert.match(s, /Miniature circuit breaker/); assert.doesNotMatch(s, /Otomatik|Kablolar/); assert.match(s, /Fiyatsız kalem/); /* kullanıcı metni çevrilmez */ assert.match(s, /Items not included in the total \(1\)/); }
    assert.match(costCsv(cost), /Miniature circuit breaker/); assert.match(costCsv(cost), /'=1\+1/);
  });
});

test('keşif: fire payı, işçilik ve KDV hesapları Excel dosyasında kuruşu kuruşuna', () => {
  const row = { key: 'K', cat: 'Ek kalemler', item: 'Kablo', unit: 'm', qty: 3, byPanel: { A: 3 } };
  const st = defaultState();
  st.lists = [{ id: 'L', currency: 'TRY', items: [{ poz: 'P1', price: 1.005, unit: 'm', waste: 10, labor: 25 }] }];
  st.map.K = { list: 'L', poz: 'P1' };
  const cost = computeCost([row], st);
  // 3 × 1,005 = 3,015 → 3,02. Fireli 3,3 × 1,005 = 3,3165 → 3,32.
  // Fire 0,30. İşçilik 0,83. Malzeme 2,49. KDV 0,66. Genel toplam 3,98.
  const z = unzipSync(costXlsx(cost, st));
  const cells = (i) => {
    const doc = new DOMParser({ onError: (l, m) => { throw new Error(m); } }).parseFromString(strFromU8(z[`xl/worksheets/sheet${i}.xml`]), 'text/xml');
    return Object.fromEntries(Array.from(doc.getElementsByTagName('c'), (c) => [c.getAttribute('r'), c]));
  };
  const sheet = cells(1), summary = cells(2);
  for (const [ref, value] of Object.entries({ M5: 3.32, O5: 0.83, P5: 2.49, R5: 0.30, R7: 0.30, M9: 0.66, M10: 3.98 })) {
    assert.equal(+sheet[ref].getElementsByTagName('v')[0].textContent, value, ref);
    assert.ok(sheet[ref].getElementsByTagName('f').length);
  }
  assert.match(summary.E3.getElementsByTagName('f')[0].textContent, /R5:R5/);
  assert.equal(+summary.E3.getElementsByTagName('v')[0].textContent, 0.30);
});

test('keşif: boş proje ve binlerce kalem (PDF sayfaları, Word, XLSX)', async () => {
  const st0 = normalizeState(defaultState()), c0 = computeCost([], st0);
  assert.deepEqual(checkFormulas(costSheets(c0, st0)).errors, []);
  assert.ok(openDocx(await costDocument(c0, st0, { Doc: DocxDoc })).text.length > 50); assert.ok((await readPdf(await costDocument(c0, st0))).pages.length >= 1);
  const rows = Array.from({ length: 4000 }, (_, i) => ({ key: rowKey('Ek kalemler', `K${i}`), cat: 'Ek kalemler', item: `Kalem ${i} ${'uzun '.repeat(i % 97 === 0 ? 60 : 1)}`, unit: 'm', qty: 1.005 * (i + 1), byPanel: { A: 1 } }));
  const st = priceState(rows), cost = computeCost(rows, st);
  assert.deepEqual(checkFormulas(costSheets(cost, st)).mismatches, []);
  const W = openDocx(await costDocument(cost, st, { Doc: DocxDoc })); assert.match(W.text, /Kalem 3999/);
  const P = allText(await readPdf(await costDocument(cost, st))); assert.match(P, /Kalem 3999/); assert.ok(P.includes(cost.total.toLocaleString('tr-TR', { minimumFractionDigits: 2 })));
});
