// Rapor PDF'lerinde Unicode metin, satır kırma, uzun satır bölme (src/pdftext.js, src/pdfdoc.js) — çıktı pdf.js ile okunur
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PdfDoc, textW, wrap } from '../src/pdfdoc.js';
import { shapeArabic, visualOrder, setPdfFontProvider, setPdfTextRasterizer, setPdfMissingListener, wrapUnits, textUnits } from '../src/pdftext.js';
import { chooseFonts, orderFonts } from '../src/reportfonts.js';
import { parseTTF } from '../src/ttf.js';
import { makeTestFont } from './_ttf-fixture.js';
import { readPdf, allText, LIBERATION } from './_pdfread.js';

const lib = parseTTF(new Uint8Array(fs.readFileSync(LIBERATION)));
const withFonts = async (fonts, fn) => { setPdfFontProvider(async () => fonts); try { return await fn(); } finally { setPdfFontProvider(null); setPdfTextRasterizer(null); setPdfMissingListener(null); } };

test('Kiril, Lehçe ve Türkçe metin PDF\'ten doğru okunur; Latin metin Helvetica kalır', async () => {
  await withFonts([lib], async () => {
    const D = new PdfDoc({ header: 'Отчёт — Çalışma', footer: 'Główny', title: 'Проект' });
    D.heading('Расчёт кабелей', 1);
    D.para('Zażółć gęślą jaźń — ĞÜŞİÖÇ ğüşıöç 3×2,5 mm²');
    D.table([{ t: 'Наименование', w: 40 }, { t: 'Сумма', w: 20, align: 'right' }], [['Кабель ВВГнг 3×2,5', '1 234,50'], { cells: ['Итого', '99 999,99'], bold: true }]);
    const r = await readPdf(await D.build()), t = allText(r);
    for (const s of ['Отчёт', 'Główny', 'Расчёт кабелей', 'Zażółć gęślą jaźń', 'ĞÜŞİÖÇ ğüşıöç', 'Наименование', 'Кабель ВВГнг', '1 234,50', 'Итого']) assert.ok(t.includes(s), `${s} ← ${t}`);
    assert.ok(!t.includes('?'));
  });
});

test('sağa yaslı Unicode metin sağ kenarda biter; kestirimden geniş metin ayrılan yere sığar', async () => {
  await withFonts([lib], async () => {
    const D = new PdfDoc({ chrome: false });
    D.text(100, 200, 'Стоимость', 10, { align: 'right' });
    const s = 'ŒŐǾ ﬁ Њ'; D.text(20, 150, s, 10);
    const r = await readPdf(await D.build());
    const a = r.pages[0].items.find((x) => x.s.includes('Стоим'));
    assert.ok(Math.abs(a.x + a.w - 100 * 72 / 25.4) < 0.6, `${a.x + a.w}`);
    const b = r.pages[0].items.filter((x) => Math.abs(x.y - 150 * 72 / 25.4) < 1 && x.s.trim());
    const end = Math.max(...b.map((x) => x.x + x.w));
    assert.ok(end - 20 * 72 / 25.4 <= textW(s, 10) * 72 / 25.4 + 1);
  });
});

test('yazı tipi yoksa görüntü olarak basılır; o da yoksa "?" ve uyarı', async () => {
  setPdfFontProvider(null);
  let got = null;
  setPdfTextRasterizer((o) => { got = o; return { w: 64, h: 90, base: 22, rgba: new Uint8Array(64 * 90 * 4).fill(200) }; });
  let D = new PdfDoc({ chrome: false }); D.text(20, 200, '电缆', 10, { bold: true });
  let r = await readPdf(await D.build());
  assert.equal(r.pages[0].images, 1);
  assert.equal(got.text, '电缆'); assert.equal(got.bold, true);
  setPdfTextRasterizer(null);
  let miss = null; setPdfMissingListener((m) => { miss = m; });
  D = new PdfDoc({ chrome: false }); D.text(20, 200, 'A电', 10);
  r = await readPdf(await D.build());
  setPdfMissingListener(null);
  assert.deepEqual(miss, ['电']);
  assert.match(allText(r), /A\?/);
});

test('birden çok belge tek PDF\'te: aynı adlı alt kümeler karışmaz', async () => {
  const { buildPdf } = await import('../src/pdf.js');
  await withFonts([lib], async () => {
    const A = new PdfDoc({ chrome: false }); A.text(20, 200, 'Первый', 10);
    const B = new PdfDoc({ chrome: false }); B.text(20, 200, 'Żółw', 10);
    const pages = [...(await A.render()).pages, ...(await B.render(1)).pages];
    const r = await readPdf(buildPdf(pages, 'x'));
    assert.match(r.pages[0].text, /Первый/); assert.match(r.pages[1].text, /Żółw/);
  });
});

test('Arapça birleştirme ve çift yönlü sıralama', () => {
  assert.equal(shapeArabic('باب'), 'ﺑﺎﺏ');
  assert.equal(shapeArabic('سلام'), 'ﺳﻼﻡ'); // lam-elif bitişik
  assert.equal(shapeArabic('ABC 12'), 'ABC 12');
  assert.equal(visualOrder('אבג'), 'גבא');
  assert.equal(visualOrder('אב 12.5 גד', true), 'דג 12.5 בא');
  assert.equal(visualOrder('אב MCB 16 גד', true), 'דג MCB 16 בא');
  assert.equal(visualOrder('(אב)', true), '(בא)');
  assert.equal(visualOrder('L1 (3x2.5)'), 'L1 (3x2.5)');
});

test('Arapça belge: başlık ve tablo sağdan sola dizilir', async () => {
  const D = new PdfDoc({ chrome: false, lang: 'ar' });
  D.table([{ t: 'A1', w: 50 }, { t: 'B1', w: 50, align: 'right' }], [['A2', 'B2']]);
  const it = (await readPdf(await D.build())).pages[0].items;
  const x = (s) => it.find((i) => i.s === s).x;
  assert.ok(x('A1') > x('B1')); assert.ok(x('A2') > x('B2'));
  assert.ok(x('B2') < 25 * 72 / 25.4); // sayı sütunu aynalanınca sola yaslı
});

test('satır kırma: uzun sözcük bölünür, CJK karakterler arasından kırılır, hiçbir karakter kaybolmaz', () => {
  const long = 'XLPE'.repeat(60);
  const L = wrap(long, 8, 30);
  assert.ok(L.length > 3); assert.equal(L.join(''), long);
  for (const x of L) assert.ok(textW(x, 8) <= 30 + 1e-6);
  const cjk = '低压配电柜电缆敷设说明，截面积按电压降校核。'.repeat(4);
  const C = wrap(cjk, 8, 40);
  assert.equal(C.join(''), cjk);
  for (const x of C) { assert.ok(textW(x, 8) <= 40 + 1e-6); assert.ok(!/^[，。]/.test(x), x); }
  assert.deepEqual(wrapUnits('a b\nc', 1e6), ['a b', 'c']);
  assert.deepEqual(wrap('', 8, 40), ['']);
  assert.equal(textUnits('é'), textUnits('e'));
});

test('tablo: sayfadan uzun hücre sayfalara bölünür, başlık yinelenir, metin kesilmez', async () => {
  const D = new PdfDoc({});
  const words = Array.from({ length: 4000 }, (_, i) => `w${i}`);
  D.table([{ t: 'BAS1', w: 20 }, { t: 'BAS2', w: 40 }], [['ilk', 'x'], ['uzun', words.join(' ')], ['son', 'y']]);
  const r = await readPdf(await D.build()), t = allText(r);
  assert.ok(r.pages.length >= 3);
  for (const p of r.pages) { assert.match(p.text, /BAS1/); for (const i of p.items) assert.ok(i.y > 10 * 72 / 25.4 && i.y < p.h); }
  for (const k of [0, 777, 3999]) assert.ok(t.includes(`w${k}`));
  assert.match(t, /son y/);
});

test('binlerce satırlı tablo: her satır yazılır, sayfa altına taşmaz, hızlıdır', async () => {
  const D = new PdfDoc({});
  const t0 = Date.now();
  D.table([{ t: 'No', w: 10 }, { t: 'Ad', w: 40 }], Array.from({ length: 5000 }, (_, i) => [String(i + 1), `Kalem ${i + 1}`]), { pt: 7 });
  const b = await D.build();
  assert.ok(Date.now() - t0 < 15000);
  const r = await readPdf(b);
  const seen = new Set(r.pages.flatMap((p) => p.items.map((i) => i.s)));
  for (const i of [1, 2500, 5000]) assert.ok(seen.has(`Kalem ${i}`));
  assert.ok(r.pages.every((p) => p.items.every((i) => i.y > 5 * 72 / 25.4)));
});

test('yazı tipi seçimi: dile göre sıra, lisans, birden çok yazı tipiyle kapsama', async () => {
  const L = [{ id: 'f1', file: 'arialuni.ttf', rank: 0 }, { id: 'f2', file: 'msyh.ttc', rank: 13 }, { id: 'f3', file: 'YuGothR.ttc', rank: 17 }, { id: 'f4', file: 'arial.ttf', rank: 5 }];
  assert.equal(orderFonts(L, new Set(['電']), 'ja')[0].file, 'YuGothR.ttc');
  assert.equal(orderFonts(L, new Set(['电']), 'zh-CN')[0].file, 'msyh.ttc');
  assert.equal(orderFonts(L, new Set(['Ж']), 'ru')[0].file, 'arial.ttf');
  const files = { f1: makeTestFont({ fsType: 2 }), f2: makeTestFont(), f4: new Uint8Array(fs.readFileSync(LIBERATION)) };
  const r = await chooseFonts(L, new Set(['Ж', 'ы', '中', '電']), async (e) => files[e.id] || null, { lang: 'zh-CN' });
  assert.equal(r.fonts.length, 2);
  assert.deepEqual(r.missing, ['電']); // f1 gömme izni olmadığından alınmaz
});
