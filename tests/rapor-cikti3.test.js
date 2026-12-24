// Belge çıktıları 3: bağımsız incelemede bulunan hataların sınamaları — sayının satır sonunda bölünmesi, dil değişince eski dilde
// kalan şablon varsayılanları, Türkçe kalan birim / madde / etiketler, sessizce kısalan rapor listeleri, CSV yuvarlaması.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { addCatalog, setLang, setOutLang, t } from '../src/i18n.js';
import { wrapUnits, textUnits } from '../src/pdftext.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { normalizeForm, buildReport, drawPage } from '../src/reports.js';
import { toOut, clauseOut } from '../src/i18nout.js';
import { csvNum } from '../src/prices.js';
import { defaultState, normalizeState, computeCost, costCsv } from '../src/boqcost.js';
import { quantityDiff, diffTableRows } from '../src/progress/revdiff.js';
import { specText } from '../src/spec/sartname.js';
import { harmflowReport } from '../src/net/harmreport.js';
import { vfdCsv } from '../src/net/vfdload.js';
import { parseCsv } from '../src/xlsx.js';
import { fmtLux } from '../src/photometry.js';
import { tickA, tickT } from '../src/mvprot.js';
import { findingLine } from '../src/rules/report.js';
import { buildRevImpactPdf } from '../src/revimpactreport.js';
import { impactCsv } from '../src/revimpact.js';
import { readPdf, allText } from './_pdfread.js';

const root = path.resolve(import.meta.dirname, '..');
for (const f of fs.readdirSync(path.join(root, 'src/locales/en'))) if (f.endsWith('.json') && !f.startsWith('_')) addCatalog('en', JSON.parse(fs.readFileSync(path.join(root, 'src/locales/en', f), 'utf8')));
const inOut = async (lang, fn) => { setLang('tr', { persist: false }); setOutLang(lang); try { return await fn(); } finally { setOutLang('tr'); } };
/** Belge arayüzünün vekili: yazılan metinler */
const recorder = () => { const out = []; const D = { heading: (s) => out.push(s), para: (s) => out.push(s), kv: (p) => out.push(...p.flat()), table: (c, r) => out.push(...c.map((x) => x.t), ...r.flatMap((x) => x.cells || x)), space() {}, ensure() {}, bookmark() {} }; return { D, out }; };

test('satır kırma: bölünmez boşluklu sayı ("1 234 567,89", "12,5 %") satır sonunda bölünmez; sığmıyorsa boşluktan bölünür, metin kaybolmaz', () => {
  for (const sp of [' ', ' ']) {
    const num = `1${sp}234${sp}567,89${sp}€`, s = `Toplam tutar ${num} ve 12,5${sp}% indirim`;
    for (let w = 7500; w < 20000; w += 250) {
      const L = wrapUnits(s, w);
      assert.ok(L.some((x) => x.includes('1 234 567,89 €')), `${w}: ${JSON.stringify(L)}`);
      assert.ok(L.some((x) => x.includes('12,5 %')));
      assert.ok(L.every((x) => textUnits(x) <= w));
    }
    const narrow = wrapUnits(num, 3500);
    assert.deepEqual(narrow, ['1 234', '567,89', '€']);
  }
  assert.deepEqual(wrapUnits('a  b\tc', 1e6), ['a b c']);
});

test('şablon varsayılanları (sayfa no, TOPLAM, Kayıt yok): şablon başka dilde yüklenmiş olsa da rapor belge dilindedir', async () => {
  const raw = { id: 'x', name: 'x', source: 'q', columns: [{ field: 'n', header: 'n' }], totals: { fields: [] } };
  const texts = (form, rows) => drawPage(buildReport(form, {}, { sources: { q: { key: 'q', rows: () => rows } } }), 0, {}).prims.filter((p) => p.t === 'text').map((p) => p.s);
  const enForm = await inOut('en', () => normalizeForm(raw).form), trForm = normalizeForm(raw).form;
  assert.deepEqual(enForm, trForm); // saklanan şablon dile bağlı değildir
  const tr = [...texts(enForm, []), ...texts(enForm, [{ n: 1 }])], en = await inOut('en', () => [...texts(trForm, []), ...texts(trForm, [{ n: 1 }])]);
  for (const s of ['Kayıt yok', 'TOPLAM', 'Sayfa 1 / 1']) assert.ok(tr.includes(s), s);
  for (const s of ['No records', 'TOTAL', 'Page 1 / 1']) assert.ok(en.includes(s), s);
});

test('bulgular: bitişik parametreli ileti ve "; " içeren madde tümüyle belge diline çevrilir', () => inOut('en', () => {
  const clause = t('IEC 60364-5-52 525; İç Tesisler Yönetmeliği gerilim düşümü sınırları');
  const message = t('%e {v1} > sınır %{v2}{v3} (en az {v4} mm²)', { v1: '5,38', v2: '1,5', v3: ' (diğer güç / ısıtma)', v4: '2,5' });
  assert.equal(toOut(message), '%e 5.38 > limit 1.5% (other power / heating) (at least 2.5 mm²)');
  assert.equal(clauseOut(`X 1; ${clause}; Y 2`), 'X 1; IEC 60364-5-52 525; Internal Installations Regulation voltage drop limits; Y 2');
  assert.equal(clauseOut(''), '');
  assert.doesNotMatch(findingLine({ message, clause }), /[ğışİŞĞ]/);
}));

test('maliyet ve metraj farkı: uyarıdaki ve tablodaki birim belge dilinde; CSV yarım değeri XLSX gibi yuvarlar', () => inOut('en', () => {
  const st = normalizeState({ ...defaultState(), currency: 'TRY', lists: [{ id: 'L', name: 'L', currency: 'TRY', items: [{ poz: 'p', desc: 'd', unit: 'm', price: 1.00005, currency: 'TRY' }] }], map: { k: { list: 'L', poz: 'p' } } });
  const cost = computeCost([{ key: 'k', cat: 'Şalt', item: 'I', unit: 'adet', qty: 2 }], st);
  assert.deepEqual(cost.lines[0].warnings, ['Birim uyumsuz: metraj adet, poz m (1:1 alındı)']);
  assert.doesNotMatch(cost.lines[0].warningsOut[0], /adet/);
  assert.doesNotMatch(costCsv(cost), /adet/);
  const d = quantityDiff([], [{ key: 'k', cat: 'Şalt', item: 'I', unit: 'adet', qty: 2 }]);
  assert.notEqual(diffTableRows(d)[1][3], 'adet');
  assert.deepEqual([csvNum(1.005), csvNum(-1.005), csvNum(1.00005, 4), csvNum(-0.001), csvNum(1234.5), csvNum(null)], ['1.01', '-1.01', '1.0001', '0', '1234.5', '']);
}));

test('şartname düz metni: başlıklar ve tarih belge dilinde', async () => {
  const res = { title: 'S', meta: { project: 'P', date: '2026-05-01' }, intro: [], general: [], sections: [], closing: [], warnings: [{ no: '1.1', text: 'w' }] };
  assert.match(specText(res), /Proje: P\nTarih: 01\.05\.2026\n[\s\S]*UYARILAR\n1\.1: w/);
  await inOut('en', () => assert.match(specText(res), /Project: P\nDate: May 1, 2026\n[\s\S]*WARNINGS\n1\.1: w/));
});

test('harmonik raporu: 60\'tan çok bara ve 25\'ten çok bulgu sessizce atılmaz; modül etiketleri belge dilinde', () => inOut('en', () => {
  const S = {
    settings: { law: 'arith', skin: 'none', triplen: 'zero' }, orders: [5, 7], branches: [], caps: [], pcc: null, resonances: [], loads: [],
    buses: Array.from({ length: 90 }, (_, i) => ({ id: `b${i}`, name: `BUS-${i}`, Un: 400, THDv: 1, badV: [] })),
    issues: Array.from({ length: 40 }, (_, i) => ({ severity: 'warning', text: `finding-${i}.` })),
  };
  const { D, out } = recorder();
  harmflowReport(D, S);
  assert.equal(out.filter((s) => /^BUS-\d+$/.test(s)).length, 90);
  assert.equal(out.filter((s) => /finding-\d+\.$/.test(s)).length, 40);
  assert.ok(!out.includes(t('Sabit R (sönüm yok sayılır)')) && !out.includes(t('Aritmetik (aynı faz açısı — en kötü durum)')));
}));

test('CSV sayısı gruplamasızdır; çizim yazısı ve eğri ekseni belge dilinin ondalık ayırıcısını kullanır', async () => {
  const rows = [{ key: 'M1', desc: 'x', P: 12345.5, phase: '3F' }];
  assert.equal(parseCsv(vfdCsv(rows))[1][2], '12345,5');
  assert.deepEqual([fmtLux(7.25), tickT(0.05), tickA(2.5), tickA(1250)], ['7,3', '0,05', '2,5', '1,25k']);
  await inOut('en', () => {
    assert.equal(parseCsv(vfdCsv(rows))[1][2], '12345.5');
    assert.deepEqual([fmtLux(7.25), tickT(0.05), tickA(2.5), tickA(1250)], ['7.3', '0.05', '2.5', '1.25k']);
  });
});

test('revizyon etki raporu: satır sınırı yalnız CSV içinde tam olan listelere uygulanır ve kalan sayısı yazılır; yetersiz kesitler hep tam', async () => {
  const u = Array.from({ length: 7 }, (_, i) => ({ panel: 'P', circuit: String(i + 1), desc: `Devre-${i + 1}`, cable: 'NYM 3x1,5', S: 1.5, Sneed: 4 }));
  const imp = { summary: 's', warnings: [], loads: {}, drawing: null, boq: { rows: [{ cat: 'Şalt', item: 'X', unit: 'adet', qOld: 1, qNew: 2, dQty: 1, status: 'changed' }], counts: { priced: 0, unpriced: 0 }, totals: null }, redo: [], panels: [], panelsSkipped: 0, cables: u.map((x) => ({ ...x, desc: `Kablo-${x.circuit}`, from: 'a', to: 'b', dir: 'up' })), undersized: u, findings: null };
  const text = allText(await readPdf(await buildRevImpactPdf(imp, { maxRows: 5 })));
  assert.match(text, /Devre-7/); // yetersiz kesit listesi kısaltılmaz
  assert.match(text, /Kablo-5/); assert.doesNotMatch(text, /Kablo-6/);
  assert.match(text, /… 2 satır daha/);
  const csv = impactCsv(imp);
  for (const x of imp.cables) assert.ok(csv.includes(x.desc), x.desc);
  await inOut('en', () => assert.doesNotMatch(impactCsv(imp), /adet|Şalt/));
});

test('PDF: ru / fr belgesinde bölünmez boşluklu tutar hücresi ve paragrafı okunur ve bütündür', async () => {
  await inOut('fr', async () => {
    const D = new PdfDoc({ title: 'x' }), s = (1234567.89).toLocaleString('fr-FR', { minimumFractionDigits: 2 });
    for (let i = 0; i < 40; i++) D.para(`${'mot '.repeat(i)}${s} EUR`, 9);
    const r = await readPdf(await D.build()), joined = r.pages.map((p) => p.text).join('\n').replace(/[  ]/g, ' ');
    assert.equal((joined.match(/1 234 567,89/g) || []).length, 40);
  });
});
