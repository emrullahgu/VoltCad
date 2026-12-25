// Rapor motoru (src/reports.js), .vform şablonları (forms/*.vform) ve gezinmeli PDF (src/pdf.js Outlines / Link, src/pdfdoc.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { inflateSync } from 'node:zlib';
import { CadDocument } from '../src/document.js';
import { emptyData, setSheet } from '../src/projstruct.js';
import { setTag, DT_TAG, LOC_TAG } from '../src/devtag.js';
import { examplePanel } from '../src/panel.js';
import { buildPdf } from '../src/pdf.js';
import { PdfDoc, outlineTree } from '../src/pdfdoc.js';
import {
  parseVform, normalizeForm, vformText, buildReport, composeBook, bookPdf, reportPdf, reportLayouts, pageEntities, drawPage, paginate,
  matchFilter, sortRows, formatCell, rawCell, fieldContext, fitText, reportTable, reportCsv, geometry, normalizeSort, revisionsFromTable,
  tableReport, isReportLayoutName, paperFor, layoutWindow, SOURCES, VFORM_SCHEMA, REPORT_LAYER,
} from '../src/reports.js';
import { textW } from '../src/pdfdoc.js';

const FORMS = {};
for (const f of fs.readdirSync(new URL('../forms/', import.meta.url)).filter((n) => n.endsWith('.vform'))) {
  FORMS[f] = fs.readFileSync(new URL(`../forms/${f}`, import.meta.url), 'utf8');
}
const form = (id) => parseVform(FORMS[`${id}.vform`], { sources: SOURCES }).form;
const latin = (b) => Buffer.from(b).toString('latin1');

// ---------------------------------------------------------------- yardımcılar
const BLK = (name) => ({ name, basePoint: { x: 0, y: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: -0.4, y: -0.5 }, endPoint: { x: 0.4, y: 0.5 } }] });
const INS = (name, x, y, extra = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, rotation: 0, ...extra });
function deviceDoc() {
  const doc = new CadDocument();
  for (const n of ['VC_MCB', 'VC_KONTAKTOR', 'BENIM_BLOK']) doc.blocks.set(n, BLK(n));
  const ents = [INS('VC_MCB', 10, 10, { catalogId: 'gen-test-mcb' }), INS('VC_MCB', 30, 10, { catalogId: 'gen-test-mcb' }), INS('VC_KONTAKTOR', 50, 10), INS('VC_MCB', 70, 10)];
  ents.forEach((e, i) => setTag(e, DT_TAG, ['-F2', '-F10', '-Q1', '-F1'][i]));
  setTag(ents[3], LOC_TAG, '+TP2');
  doc.addEntities('ekle', ents);
  return doc;
}
const CATALOG = { 'gen-test-mcb': { id: 'gen-test-mcb', kind: 'MCB', description: 'Kurgusal MCB 1P C16 (örnek)', commercial: { maker: 'Örnek', orderNo: 'X-16' }, source: { type: 'generic' } } };
const ctxOf = (extra = {}) => ({ doc: deviceDoc(), data: emptyData(), project: { list: [examplePanel()] }, catalog: (id) => CATALOG[id] || null, revisions: [], ...extra });

// ---------------------------------------------------------------- şablonlar

test('forms/*.vform: tüm yerleşik şablonlar geçerli, şema ve kaynaklar tanınır', () => {
  const ids = Object.keys(FORMS);
  assert.ok(ids.length >= 8, ids.join(','));
  for (const [f, text] of Object.entries(FORMS)) {
    const r = parseVform(text, { sources: SOURCES });
    assert.deepEqual(r.errors, [], f);
    assert.deepEqual(r.warnings, [], f);
    assert.equal(r.form.schema, VFORM_SCHEMA);
    assert.equal(`${r.form.id}.vform`, f, 'dosya adı = kimlik');
    assert.ok(SOURCES[r.form.source], `${f}: ${r.form.source}`);
    assert.match(r.form.description, /[Jj]enerik/, `${f}: jenerik şablon olarak işaretli`);
    // FIELD sözdizimi: üst/alt bilgi alanları %<…>% kodlarıdır
    assert.ok(Object.values(r.form.header).some((s) => /%<[^>]+>%/.test(s)), f);
  }
});

test('şablon doğrulama: eksik kaynak/sütun hatası, bilinmeyen işleç ve kâğıt uyarısı, gidiş-dönüş', () => {
  assert.match(parseVform('{bozuk').errors[0], /JSON/);
  const r = normalizeForm({ name: 'X', columns: [] });
  assert.equal(r.errors.length, 2);
  const w = normalizeForm({ name: 'Y', source: 'yok', page: { paper: 'B9' }, columns: [{ field: 'a' }], filter: [{ field: 'a', op: 'benzer', value: 1 }] }, { sources: SOURCES });
  assert.equal(w.errors.length, 0);
  assert.equal(w.warnings.length, 3);
  assert.equal(w.form.page.paper, 'A4');
  assert.equal(w.form.filter[0].op, 'eq');
  const back = parseVform(vformText(form('pano-cetveli')), { sources: SOURCES });
  assert.deepEqual(back.form, form('pano-cetveli'));
  assert.deepEqual(normalizeSort('a,-b'), [{ field: 'a', dir: 'asc' }, { field: 'b', dir: 'desc' }]);
});

// ---------------------------------------------------------------- süzgeç, sıralama, biçim

test('süzgeç işleçleri, doğal sıralama, hücre biçimleri', () => {
  const row = { a: 'Işık', n: 12.5, e: '' };
  assert.ok(matchFilter(row, { field: 'a', op: 'eq', value: 'ışık' }));
  assert.ok(matchFilter(row, { field: 'a', op: 'contains', value: 'şı' }));
  assert.ok(matchFilter(row, { field: 'n', op: 'gt', value: '12,4' }));
  assert.ok(!matchFilter(row, { field: 'n', op: 'lte', value: 12 }));
  assert.ok(matchFilter(row, { field: 'e', op: 'empty' }));
  assert.ok(matchFilter(row, { field: 'a', op: 'in', value: ['x', 'IŞIK'] }));
  assert.ok(matchFilter(row, { field: 'a', op: 'regex', value: '^I' }));
  const rows = [{ t: '-F10' }, { t: '-F2' }, { t: '' }, { t: '-F1' }];
  assert.deepEqual(sortRows(rows, [{ field: 't', dir: 'asc' }]).map((r) => r.t), ['-F1', '-F2', '-F10', '']);
  assert.deepEqual(sortRows(rows, [{ field: 't', dir: 'desc' }]).map((r) => r.t), ['-F10', '-F2', '-F1', '']);
  assert.equal(formatCell(1234.567, { fmt: 'num:1' }), '1.234,6');
  assert.equal(formatCell(3.6, { fmt: 'int', unit: 'A' }), '4 A');
  assert.equal(formatCell(['a', 'b'], {}), 'a, b');
  assert.equal(rawCell(3.66132, { fmt: 'num:1' }), 3.7);
  assert.equal(rawCell('2,5', { fmt: 'num:2' }), 2.5);
  assert.equal(rawCell(true, {}), 'evet');
  const s = fitText('Çok uzun bir açıklama metni burada', 8, 20);
  assert.ok(s.endsWith('…') && textW(s, 8) <= 20);
});

// ---------------------------------------------------------------- kaynaklar

test('cihaz listesi: DT + yapı + katalog açıklaması, konuma göre gruplama, toplam', () => {
  const rep = buildReport(form('cihaz-listesi'), ctxOf());
  assert.equal(rep.rows.length, 4);
  const groups = rep.items.filter((i) => i.type === 'group');
  assert.deepEqual(groups.map((g) => g.text), ['Konum +TP2 (1)', 'Konum — (3)']);
  const rows = rep.items.filter((i) => i.type === 'row').map((i) => i.row);
  assert.deepEqual(rows.map((r) => r.full), ['+TP2-F1', '-F2', '-F10', '-Q1'], 'grup içinde doğal sıra');
  const f2 = rows.find((r) => r.full === '-F2');
  assert.equal(f2.description, 'Kurgusal MCB 1P C16 (örnek)');
  assert.equal(f2.maker, 'Örnek');
  assert.equal(f2.cls, 'FC');
  const total = rep.items.at(-1);
  assert.equal(total.type, 'total');
  assert.ok(total.cells.includes('Toplam cihaz (4)'));
});

test('malzeme listesi: katalog kimliğine göre miktar, katalogsuzlar sembole göre, pano başvuruları', () => {
  const ctx = ctxOf();
  ctx.project.list[0].circuits[0].catalogId = 'gen-test-mcb';
  ctx.project.list[0].circuits[0].cableCatalogId = 'kablo-x';
  const rep = buildReport(form('malzeme-listesi'), ctx);
  const rows = rep.rows;
  const mcb = rows.find((r) => r.catalogId === 'gen-test-mcb');
  assert.equal(mcb.qty, 2, '2 sembol, 1 pano devresi: panelMerge max (çift sayım yok)');
  assert.equal(mcb.tags, '-F2, -F10, TP-1/1');
  const cable = rows.find((r) => r.catalogId === 'kablo-x');
  assert.equal(cable.qty, 25);
  assert.equal(cable.unit, 'm');
  assert.equal(cable.origin, 'katalogda yok');
  assert.ok(rows.some((r) => /Kontaktör \(katalog kaydı yok\)/.test(r.description) && r.qty === 1));
  // panels:false → yalnız çizim
  const f2 = normalizeForm({ ...JSON.parse(FORMS['malzeme-listesi.vform']), options: { panels: false } }).form;
  assert.equal(buildReport(f2, ctx).rows.find((r) => r.catalogId === 'gen-test-mcb').qty, 2);
});

test('pano cetveli: her pano yeni sayfada, P ara toplamı; revizyon listesi ve sayfa revizyonları', () => {
  const pA = examplePanel(), pB = { ...examplePanel(), name: 'TP-2', parent: 'TP-1' };
  const rep = buildReport(form('pano-cetveli'), { project: { list: [pA, pB] } });
  assert.equal(rep.pageCount, 2, 'newPage: pano başına sayfa');
  assert.equal(rep.pages[1][0].type, 'group');
  const sub = rep.items.filter((i) => i.type === 'subtotal');
  assert.equal(sub.length, 2);
  const pIdx = rep.form.columns.findIndex((c) => c.field === 'Pel');
  assert.equal(sub[1].raw[pIdx], 11.48);
  assert.equal(sub[0].cells[1], 'Ara toplam', 'etiket en geniş metin sütununda');
  // tali pano TP-2, TP-1'e sanal satır olarak eklenir
  assert.ok(rep.rows.some((r) => r.panel === 'TP-1' && r.kind === 'tali pano'));

  const doc = new CadDocument();
  doc.layouts.push({ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [] });
  doc.layouts.push({ name: 'P2', tab: 2, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [] });
  const data = emptyData();
  setSheet(data, 'P2', { rev: 'B', desc: 'Kuvvet planı' });
  const rv = buildReport(form('revizyon-listesi'), { doc, data, revisions: [{ rev: 'A', date: '01.10.2026', desc: 'İlk' }, { rev: 'B', date: '01.11.2026', desc: 'Değişiklik' }] });
  assert.deepEqual(rv.rows.map((r) => [r.rev, r.pages]), [['B', '2'], ['A', '']], 'sıra -rev');
  const pg = buildReport(form('sayfa-listesi'), { doc, data });
  assert.deepEqual(pg.rows.map((r) => [r.pageNo, r.name, r.desc, r.rev]), [['1', 'P1', '', ''], ['2', 'P2', 'Kuvvet planı', 'B']]);
});

test('yer tutucu kaynaklar (klemens, kablo): boş rapor + not; kayıtlı kaynak gölgeler', () => {
  const rep = buildReport(form('klemens-plani'), {});
  assert.equal(rep.rows.length, 0);
  assert.equal(rep.pageCount, 1);
  assert.match(rep.notes.join(' '), /şema ağı modülü/);
  const sources = { terminals: { label: 'test', rows: () => [{ strip: '-X1', no: 2 }, { strip: '-X1', no: 1 }, { strip: '-X2', no: 1 }] } };
  const r2 = buildReport(form('klemens-plani'), {}, { sources });
  assert.equal(r2.rows.length, 3);
  assert.equal(r2.pageCount, 2, 'dizi başına yeni sayfa');
  assert.deepEqual(r2.pages[0].filter((i) => i.type === 'row').map((i) => i.cells[0]), ['1', '2']);
  // hatalı kaynak raporu bozmaz
  const r3 = buildReport(form('kablo-listesi'), {}, { sources: { cables: { rows: () => { throw new Error('bozuk'); } } } });
  assert.match(r3.notes.join(' '), /Kaynak hatası: bozuk/);
});

// ---------------------------------------------------------------- sayfalama ve çizim

test('sayfalama: satır sayısı geometriden, grup başlığı sayfa sonunda yalnız kalmaz', () => {
  const f = form('sayfa-listesi');
  const g = geometry(f);
  assert.equal(g.W, 210); assert.equal(g.H, 297);
  assert.ok(g.rows > 30 && g.rows < 50, String(g.rows));
  const seq = (s) => [...s].map((c) => ({ type: c === 'g' ? 'group' : 'row', newPage: c === 'G' }));
  const show = (pages) => pages.map((p) => p.map((i) => i.type[0]).join(''));
  assert.deepEqual(show(paginate(seq('rrgrr'), 3)), ['rr', 'grr'], 'son satıra düşen grup başlığı sonraki sayfaya');
  assert.deepEqual(show(paginate(seq('rgrrrr'), 3)), ['rgr', 'rrr']);
  assert.deepEqual(show(paginate(seq('rrrrrrr'), 3)), ['rrr', 'rrr', 'r']);
  const np = paginate([{ type: 'group', newPage: true }, { type: 'row' }, { type: 'group', newPage: true }, { type: 'row' }], 10);
  assert.equal(np.length, 2, 'newPage grubu yeni sayfada');
  assert.equal(paginate([], 10).length, 1);
});

test('sayfa çizimi: alanlar (FIELD) kitap sayfa no/sayısıyla değerlendirilir; bağlantılar ve yer imleri', () => {
  const rep = buildReport(form('cihaz-listesi'), ctxOf());
  const pg = drawPage(rep, 0, { base: { project: { project: 'Örnek Proje', author: 'Ali' }, file: { name: 'deneme.vcad' } }, bookPage: 4, bookPages: 9 });
  const texts = pg.prims.filter((p) => p.t === 'text').map((p) => p.s);
  assert.ok(texts.includes('Örnek Proje'));
  assert.ok(texts.includes('4 / 9'), 'antet SAYFA alanı = kitap sayfası');
  assert.ok(texts.includes('Rapor sayfası 1 / 1'));
  assert.ok(texts.includes('CİHAZ LİSTESİ'));
  assert.ok(texts.includes('Ali'));
  assert.ok(texts.includes('deneme.vcad'));
  assert.deepEqual(pg.marks.map((m) => m.title), ['Konum +TP2 (1)', 'Konum — (3)']);
  const c = fieldContext({ custom: { X: 1 } }, { title: 'T', name: 'N', page: 2, pages: 3, records: 5, bookPage: 7, bookPages: 8 });
  assert.equal(c.custom.RAPORSAYFA, '2'); assert.equal(c.custom.X, 1); assert.equal(c.sheet.number, 7);
  // pafta varlıkları
  const ents = pageEntities(pg);
  assert.ok(ents.every((e) => e.layer === REPORT_LAYER));
  assert.ok(ents.some((e) => e.type === 'TEXT' && e.text === 'CİHAZ LİSTESİ' && e.textHeight > 2));
  assert.ok(ents.some((e) => e.type === 'LINE' && e.lineweight === 9), 'çerçeve 0,35 mm');
  const lays = reportLayouts(rep);
  assert.equal(lays.length, 1); assert.equal(lays[0].name, 'RAPOR CIHAZ-LISTESI');
  assert.equal(lays[0].W, 297); assert.equal(lays[0].H, 210);
  assert.ok(isReportLayoutName('RAPOR CIHAZ-LISTESI', rep));
  assert.ok(isReportLayoutName('RAPOR CIHAZ-LISTESI 3', rep));
  assert.ok(!isReportLayoutName('RAPOR CIHAZ-LISTESI X', rep));
});

// ---------------------------------------------------------------- PDF gezinme

/** PDF'teki nesneler: numara → gövde metni (akışlar hariç) */
function pdfObjects(bytes) {
  const s = latin(bytes);
  const out = new Map();
  for (const m of s.matchAll(/(\d+) 0 obj\n([\s\S]*?)\nendobj/g)) out.set(+m[1], m[2]);
  return { s, objs: out };
}
function checkXref(bytes) {
  const s = latin(bytes);
  const start = +/startxref\n(\d+)/.exec(s)[1];
  assert.equal(s.slice(start, start + 4), 'xref');
  const size = +/\/Size (\d+)/.exec(s)[1];
  const lines = s.slice(start).split('\n').slice(3, 3 + size - 1);
  lines.forEach((ln, i) => { const off = +ln.slice(0, 10); assert.equal(s.slice(off, off + String(i + 1).length + 6), `${i + 1} 0 obj`, `xref ${i + 1}`); });
}

test('buildPdf: yer imi ağacı (/Outlines) ve bağlantı açıklamaları (/Link, /Dest, /URI); xref tutarlı', async () => {
  const stream = { data: new TextEncoder().encode('BT ET'), filter: '' };
  const pages = [{ W: 595, H: 842, stream, links: [{ rect: [10, 10, 100, 30], page: 2, y: 500 }, { rect: [10, 40, 100, 60], uri: 'https://ornek.test/a(b)' }, { rect: [0, 0, 1, 1], page: 99 }] }, { W: 595, H: 842, stream }, { W: 842, H: 595, stream }];
  const outline = [{ title: 'Bölüm Ş', page: 0, children: [{ title: 'Alt', page: 1, y: 300 }, { title: 'Alt 2', page: 2 }] }, { title: 'Son', page: 2, open: false, children: [{ title: 'x', page: 2 }] }, { title: 'geçersiz', page: 7 }];
  const bytes = buildPdf(pages, 'Deneme', { outline });
  checkXref(bytes);
  const { objs } = pdfObjects(bytes);
  assert.match(objs.get(1), /\/Outlines (\d+) 0 R \/PageMode \/UseOutlines/);
  const root = +/\/Outlines (\d+) 0 R/.exec(objs.get(1))[1];
  assert.match(objs.get(root), /\/Type \/Outlines \/First \d+ 0 R \/Last \d+ 0 R \/Count 4/, 'görünür: 2 kök + 2 açık alt');
  const items = [...objs.values()].filter((b) => /\/Title </.test(b) && /\/Parent /.test(b)); // bilgi sözlüğü (/Info) hariç
  assert.equal(items.length, 5, 'geçersiz sayfalı yer imi atlanır');
  // "Bölüm Ş" → UTF-16BE: B=0042 ö=00F6 l=006C ü=00FC m=006D boşluk=0020 Ş=015E ; hedef 1. sayfa (nesne 7)
  assert.ok(items.some((b) => b.startsWith('<< /Title <FEFF004200F6006C00FC006D0020015E>') && /\/Dest \[7 0 R \/XYZ null null null\]/.test(b)), 'UTF-16 başlık + 1. sayfa hedefi');
  assert.ok(items.some((b) => /\/Count -1/.test(b)), 'kapalı düğüm');
  assert.ok(items.some((b) => /\/Dest \[9 0 R \/XYZ null 300 null\]/.test(b)));
  const page1 = objs.get(7);
  assert.match(page1, /\/Annots \[(\d+) 0 R (\d+) 0 R\]/, 'geçersiz hedefli bağlantı atlanır');
  const links = [...objs.values()].filter((b) => /\/Subtype \/Link/.test(b));
  assert.equal(links.length, 2);
  assert.ok(links.some((b) => /\/Dest \[11 0 R \/XYZ null 500 null\]/.test(b)));
  assert.ok(links.some((b) => /\/URI \(https:\/\/ornek\.test\/a\\\(b\\\)\)/.test(b)));
  // gezinme verisi yoksa eski çıktı (katalogda /Outlines yok)
  const plain = buildPdf([{ W: 10, H: 10, stream }], 'x');
  assert.doesNotMatch(latin(plain), /Outlines|Annots/);
  checkXref(plain);
});

test('PdfDoc: bookmark/link → render (sayfa kaydırma), outlineTree düzeyleri, chrome:false', async () => {
  const D = new PdfDoc({ chrome: false });
  D.bookmark('A', 0); D.text(20, 280, 'birinci', 10);
  D.newPage(); D.bookmark('A1', 1, 150); D.link(10, 10, 50, 8, { page: 0, y: 280 }); D.link(10, 30, 50, 8, { uri: 'https://ornek.test' });
  D.bookmark('B', 0);
  const r = await D.render(3);
  assert.equal(r.pages.length, 2);
  assert.equal(r.pages[1].links.length, 2);
  assert.equal(r.pages[1].links[0].page, 3, 'hedef kaydırılır');
  assert.ok(Math.abs(r.pages[1].links[0].y - 280 * 72 / 25.4) < 1e-6);
  assert.deepEqual(r.outline.map((o) => [o.title, o.page, o.children.map((c) => c.title)]), [['A', 3, ['A1']], ['B', 4, []]]);
  const content = latin(inflateSync(Buffer.from(r.pages[0].stream.data)));
  assert.doesNotMatch(content, /Sayfa 1/, 'chrome:false → sayfa no yok');
  const tree = outlineTree([{ title: 'x', level: 2, page: 0 }, { title: 'y', level: 0, page: 1 }, { title: 'z', level: 1, page: 1 }]);
  assert.deepEqual(tree.map((t) => [t.title, t.children.length]), [['x', 0], ['y', 1]]);
  // eski kullanım: build() — yer imi yoksa /Outlines yok
  const E = new PdfDoc({ header: 'h' }); E.para('metin');
  assert.doesNotMatch(latin(await E.build()), /Outlines/);
});

test('rapor kitabı: içindekiler + raporlar + paftalar; içindekiler sayfa no ve bağlantıları, yer imleri', async () => {
  const ctx = ctxOf();
  const book = composeBook([form('cihaz-listesi'), form('pano-cetveli')], ctx, { tocForm: form('icindekiler'), drawings: [{ sheet: 'P1', title: 'Pafta 1', pageNo: '1' }] });
  assert.deepEqual(book.parts.map((p) => [p.kind, p.start, p.count]), [['toc', 0, 1], ['report', 1, 1], ['report', 2, 1], ['drawing', 3, 1]]);
  assert.equal(book.pageCount, 4);
  assert.equal(book.sheetPage.get('P1'), 3);
  const toc = book.parts[0].rep;
  assert.deepEqual(toc.rows.map((r) => [r.title, r.page, r._bookPage]), [['CİHAZ LİSTESİ', 2, 1], ['PANO CETVELLERİ', 3, 2], ['Pafta 1', 4, 3]]);
  const bytes = await bookPdf(book, { base: { project: { project: 'Kitap' } }, title: 'Kitap' });
  checkXref(bytes);
  const { objs } = pdfObjects(bytes);
  const pageObjs = [...objs.entries()].filter(([, b]) => /\/Type \/Page /.test(b));
  assert.equal(pageObjs.length, 4, 'çizdirilemeyen pafta için yer tutucu sayfa');
  const links = [...objs.values()].filter((b) => /\/Subtype \/Link/.test(b));
  assert.equal(links.length, 3, 'içindekiler satırı başına bir bağlantı');
  const pageNums = pageObjs.map(([k]) => k);
  for (const [i, l] of links.entries()) assert.match(l, new RegExp(`/Dest \\[${pageNums[i + 1]} 0 R `));
  const titles = [...objs.values()].filter((b) => /\/Title </.test(b) && /\/Parent /.test(b));
  assert.equal(titles.length, 1 + (1 + 2) + (1 + 1) + (1 + 1), 'İÇİNDEKİLER, CİHAZ (+2 grup), PANO (+1 grup), Paftalar (+1)');
  assert.match(objs.get(1), /\/Outlines/);
  // tek rapor
  const one = await reportPdf(buildReport(form('pano-cetveli'), ctx));
  assert.match(latin(one), /\/Outlines/);
  checkXref(one);
});

// ---------------------------------------------------------------- tablo dışa aktarma ve içe aktarma

test('rapor tablosu ve CSV: başlıkta birim, grup/toplam satırları, sayılar ham', () => {
  const rep = buildReport(form('pano-cetveli'), { project: { list: [examplePanel()] } });
  const t = reportTable(rep);
  assert.ok(t.rows[0].includes('Pel (kW)'));
  assert.equal(t.rows[1][0], 'Pano TP-1 (4)');
  assert.equal(t.styles[1], 2);
  assert.equal(typeof t.rows[2][4], 'number');
  const csv = reportCsv(rep);
  assert.ok(csv.startsWith('﻿No;Açıklama'));
  assert.match(csv, /\r\n1;Aydınlatma;Aydınlatma;L1;0,8;0,95;3,7;B6;/);
  assert.match(csv, /\r\n;Ara toplam;;;11,48;/);
  assert.match(csv, /Not;"Değerler pano cetveli[^"]*; hesap/, '; içeren hücre tırnaklanır');
});

test('biçimsiz sayı sütunu: dosyaya tam değer, görünen metne 3 ondalık; küçük değer 0 olmaz', () => {
  assert.equal(rawCell(0.0004, {}), 0.0004);
  assert.equal(rawCell(-1.23456789, {}), -1.23456789);
  assert.equal(rawCell(4006381333931, {}), 4006381333931);
  assert.equal(rawCell(0.1 + 0.2, {}), 0.3);
  assert.equal(rawCell(0.0004, { fmt: 'num:4' }), 0.0004);
  assert.equal(rawCell(0.0004, { fmt: 'num' }), 0);
  assert.equal(rawCell(NaN, {}), '');
  assert.equal(formatCell(1.23456, {}), '1,235');
  const { form: f } = tableReport([['Ad', 'Değer'], ['a', 0.1]], { title: 'X' });
  f.columns[1].fmt = ''; f.totals = { fields: ['c1'], count: false, label: 'Toplam' };
  const vals = [0.0004, 0.0003, 0.1, 0.2, -0.3];
  const rep = buildReport(f, { table: vals.map((v) => ({ c0: 'a', c1: v })) });
  assert.deepEqual(rep.items.filter((i) => i.type === 'row').map((i) => i.raw[1]), vals);
  assert.equal(rep.items.find((i) => i.type !== 'row').raw[1], 0.0007); // ikili artık yok, küçük değer kaybolmaz
  assert.match(reportCsv(rep), /a;0,0004\r\n/);
});

test('içe aktarılan tablo → rapor; revizyonlar tablodan (başlıklı / başlıksız)', () => {
  const { form: f, table } = tableReport([['Kalem', 'Miktar'], ['Kablo', 12.5], ['Buat', 3]], { title: 'LİSTE' });
  const rep = buildReport(f, { table });
  assert.equal(rep.rows.length, 2);
  assert.equal(f.columns[1].align, 'right');
  assert.equal(rep.items[0].cells[1], '12,5');
  const r1 = revisionsFromTable([['Tarih', 'Rev.', 'Açıklama'], ['01.01.2026', 'A', 'İlk'], ['', '', '']]);
  assert.deepEqual(r1.map((r) => [r.rev, r.date, r.desc]), [['A', '01.01.2026', 'İlk']]);
  const r2 = revisionsFromTable([['0', '02.02.2026', 'Teslim', 'AB']]);
  assert.deepEqual([r2[0].rev, r2[0].by], ['0', 'AB']);
});

test('pafta çizdirme yardımcıları: kâğıt seçimi ve pencere', () => {
  assert.deepEqual(paperFor(420, 297), { paper: 'A3', landscape: true });
  assert.deepEqual(paperFor(200, 290), { paper: 'A4', landscape: false });
  assert.deepEqual(paperFor(2000, 1000), { paper: 'A0', landscape: true });
  const L = { min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [{ viewportCenter: { x: 100, y: 100 }, width: 50, height: 50 }] };
  assert.deepEqual(layoutWindow(L, { extents: () => [10, 10, 30, 30] }), [0, 0, 420, 297]);
  assert.deepEqual(layoutWindow({ viewports: [] }, { extents: () => null }), [0, 0, 420, 297]);
});
