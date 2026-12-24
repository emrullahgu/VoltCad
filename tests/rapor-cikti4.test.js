// Belge çıktıları 4 (ikinci bağımsız inceleme): sembol adları arayüz dilinden bağımsız olarak belge dilinde, kullanıcı blok adları
// çevrilmez; içindekiler sayfa sayısı ile kitap sayfaları tutarlı; gruplar bölünmez; hücre ve dosya aynı yuvarlanır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { addCatalog, setLang, setOutLang } from '../src/i18n.js';
import { itemOut } from '../src/i18nout.js';
import { projectBoq, boqEntities } from '../src/boq.js';
import { countBlocks, countCsv, tableData } from '../src/count.js';
import { parseVform, normalizeForm, buildReport, composeBook, bookPdf, formatCell, rawCell } from '../src/reports.js';
import { textUnits, breakWord } from '../src/pdftext.js';
import { safeName, buildProjectPackage } from '../src/projpack.js';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { readPdf } from './_pdfread.js';

for (const c of ['en', 'de']) for (const f of fs.readdirSync(new URL(`../src/locales/${c}/`, import.meta.url))) if (f.endsWith('.json') && !f.startsWith('_')) addCatalog(c, JSON.parse(fs.readFileSync(new URL(`../src/locales/${c}/${f}`, import.meta.url), 'utf8')));
const langs = async (ui, out, fn) => { setLang(ui, { persist: false }); setOutLang(out); try { return await fn(); } finally { setLang('tr', { persist: false }); setOutLang(''); } };
const ins = (name, x, o = {}) => ({ type: 'INSERT', name, layer: '0', insertionPoint: { x, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0, ...o });
const drawing = (ents) => ({ order: ents.map((_, i) => i + 1), items: new Map(ents.map((e, i) => [i + 1, { id: i + 1, e }])), blocks: new Map(), layers: new Map(), units: 4, addLayer(n) { this.layers.set(n, {}); } });

test('sembol adları: arayüz dili ne olursa olsun belge dilinde; kullanıcının bloğu ("Pano") çevrilmez', async () => {
  const doc = drawing([ins('VC_PRIZ_TOPRAKLI', 0), ins('VC_DIN_ANAHTAR', 10, { _state: 'Vavien' }), ins('Pano', 20)]);
  for (const ui of ['tr', 'en', 'de']) await langs(ui, 'en', () => {
    const items = projectBoq([], doc).rows.map((r) => r.item).sort();
    assert.deepEqual(items, ['Earthed socket-outlet', 'Pano', 'Switch — two-way'], ui);
    const res = countBlocks(doc, { nested: false, attrs: [], duplicates: false, exploded: false });
    assert.deepEqual(tableData(res).map((r) => r[1]).sort(), items, `çizimdeki sayım tablosu, ${ui}`);
    const csv = countCsv(res);
    assert.match(csv, /"VC_PRIZ_TOPRAKLI","Earthed socket-outlet"/);
    assert.match(csv, /"VC_DIN_ANAHTAR","[^"]*","two-way"/);
    assert.match(csv, /"Pano","Pano"/);
    assert.equal(itemOut({ cat: 'Semboller / bloklar', item: 'Pano' }), 'Pano');
    assert.equal(itemOut({ cat: 'Semboller / bloklar', item: 'Topraklı priz' }), 'Earthed socket-outlet');
  });
});

test('rapor kitabı: uzun sayfa tanımı içindekileri ek sayfaya taşırsa sayfa numaraları ve yer imleri kaymaz', async () => {
  const toc = parseVform(fs.readFileSync(new URL('../forms/icindekiler.vform', import.meta.url), 'utf8')).form;
  const ctx = { doc: null, data: {}, project: { list: [] }, revisions: [] };
  let grown = 0;
  for (let n = 10; n < 60; n += 3) {
    const drawings = Array.from({ length: n }, (_, k) => ({ sheet: `P${k}`, title: `Pafta ${k}`, pageNo: `=A1+KAT${k} ELEKTRIK/${k}` }));
    const plain = composeBook([], ctx, { tocForm: toc, drawings: drawings.map((d) => ({ ...d, pageNo: '' })) });
    const book = composeBook([], ctx, { tocForm: toc, drawings }), [T, ...P] = book.parts;
    if (T.count > plain.parts[0].count) grown++;
    assert.equal(T.count, T.rep.pageCount);
    assert.equal(book.pageCount, T.count + n);
    P.forEach((p, k) => { assert.equal(p.start, T.count + k); assert.equal(book.sheetPage.get(`P${k}`), p.start); assert.equal(T.rep.rows[k].page, p.start + 1); assert.equal(T.rep.rows[k]._bookPage, p.start); });
    if (n === 40) { const r = await readPdf(await bookPdf(book)); assert.equal(r.pages.length, book.pageCount); assert.match(r.pages[book.parts[1].start].text, /Pafta 0/); }
  }
  assert.ok(grown > 0, 'sınama taşma durumunu kapsamalı');
});

test('gruplama: doğal sıralamada eşit sayılan değerler ("01" / "1", "A" / "a") iç içe girip grubu bölmez', () => {
  const form = normalizeForm({ schema: 'voltcad.vform/1', id: 'x', name: 'x', title: 'x', source: 's', columns: [{ field: 'g', header: 'G' }, { field: 'v', header: 'V', fmt: 'num:0' }], groupBy: { field: 'g', label: '{value}', count: true, subtotal: ['v'] } }, { sources: { s: 1 } }).form;
  const rep = buildReport(form, {}, { sources: { s: { key: 's', rows: () => ['1', '01', '1', 'A', 'a', 'A'].map((g) => ({ g, v: 1 })) } } });
  assert.deepEqual(rep.items.filter((x) => x.type === 'group').map((x) => x.text), ['1 (2)', '01 (1)', 'A (2)', 'a (1)']);
  assert.deepEqual(rep.items.filter((x) => x.type === 'subtotal').map((x) => x.raw[1]), [2, 1, 2, 1]);
});

test('görünen hücre, dosyadaki hücre ve toplam aynı yuvarlanır (kayan noktada 14,125 → 14,124999999999998)', () => {
  const v = 14.124999999999998;
  assert.equal(rawCell(v, { fmt: 'num:2' }), 14.13);
  assert.equal(formatCell(v, { fmt: 'num:2' }), '14,13');
});

test('uzun sözcük: "-" sonrası kırılınca artan parça da genişliği aşmaz', () => {
  for (const w of ['-F2Muzunkelime', '=A1+K1-Q12MMMMMMMM', '(-F2WWWWW']) for (let u = 1100; u < 8000; u += 37) {
    const L = breakWord(w, u);
    assert.equal(L.join(''), w);
    assert.ok(L.every((x) => textUnits(x) <= u), `${w} ${u} ${JSON.stringify(L)}`);
  }
});

test('çizimdeki metraj tablosu: uzun kalem adı miktar sütununa taşmaz', () => {
  const doc = drawing([]), name = 'ÇOK_UZUN_BLOK_ADI_'.repeat(8);
  const E = boqEntities(doc, { rows: [{ grp: 'Semboller / bloklar', item: name, qty: 3, unit: 'adet' }, { grp: 'Pano', item: 'Dağıtım panosu', qty: 1, unit: 'adet' }], notes: [] }, [0, 0], 2.5).filter((e) => e.type === 'TEXT');
  const long = E.find((e) => e.text === name), short = E.find((e) => e.text === 'Dağıtım panosu');
  assert.ok(long.startPoint.x + (textUnits(name) / 1000) * (long.textHeight / 0.718) * long.xScale <= 38 * 2.5 + 1e-6);
  assert.equal(short.xScale, 1);
});

test('proje paketi: Kiril / Çince / Arapça dosya ve klasör adları "dosya" olmaz; ZIP adları UTF-8 işaretli', async () => {
  for (const [a, b] of [['Щит главный', 'Щит_главный'], ['配电箱', '配电箱'], ['Şalt Çizimi', 'Salt_Cizimi'], ['Łódź é', 'Łodz_e'], ['йод', 'йод'], ['///', 'dosya'], ['a:b*c', 'a_b_c']]) assert.equal(safeName(a), b);
  const r = await buildProjectPackage({ meta: { project: 'Щит' }, combined: false, files: ['Щит', 'Кабель'].map((name) => ({ name: `${name}.csv`, data: 'x', section: 'calc' })) });
  const names = Object.keys(unzipSync(r.zip));
  for (const n of ['Щит.csv', 'Кабель.csv']) assert.ok(names.some((x) => x.endsWith('/' + n)), names.join());
  // yerel başlık bayrağı bit 11: ad UTF-8 (APPNOTE 4.4.4)
  const z = r.zip, v = new DataView(z.buffer, z.byteOffset); let seen = 0;
  for (let p = 0; v.getUint32(p, true) === 0x04034b50;) {
    const n = v.getUint16(p + 26, true), nm = z.subarray(p + 30, p + 30 + n);
    if (nm.some((c) => c > 127)) { seen++; assert.ok(v.getUint16(p + 6, true) & 0x800); }
    p += 30 + n + v.getUint16(p + 28, true) + v.getUint32(p + 18, true);
  }
  assert.equal(seen, 2);
});
