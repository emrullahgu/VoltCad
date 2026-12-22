// Ü8A reaktif enerji ceza hesaplayıcısı (src/reactivepenalty.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeReactive, periodResult, normalizeTable, parseTable, tableText, parseInvoiceText, parseLooseNum, reactiveCsv, buildReactivePdf,
  DEFAULT_TABLE, SIZING_DEFAULTS,
} from '../src/reactivepenalty.js';
import { requiredQc, cosForRatio } from '../src/compensation.js';
import { parsePdf } from '../src/pdfmerge.js';

const priced = (pi = 2, pc = 3) => normalizeTable({ ...DEFAULT_TABLE, groups: [{ key: 'ag', label: 'AG', priceInd: pi, priceCap: pc }] });

test('varsayılan tablo doğrulanmalı işaretli, fiyatlar boş, sınırlar %20 / %15', () => {
  const tb = normalizeTable(DEFAULT_TABLE);
  assert.equal(tb.verified, false);
  assert.deepEqual(tb.limits, { ind: 20, cap: 15 });
  assert.equal(tb.billing, 'all');
  assert.ok(tb.groups.length >= 2);
  for (const g of tb.groups) { assert.equal(g.priceInd, null); assert.equal(g.priceCap, null); }
});

test('tablo normalleştirme: geçersiz değerler varsayılana döner, JSON gidiş-dönüş', () => {
  const tb = normalizeTable({ limits: { ind: -5, cap: 250 }, billing: 'xyz', groups: [{ key: 'a b', priceInd: '1.5', priceCap: -1 }], dogrulandi: true });
  assert.deepEqual(tb.limits, { ind: 20, cap: 15 });
  assert.equal(tb.billing, 'all');
  assert.equal(tb.groups[0].key, 'a_b');
  assert.equal(tb.groups[0].priceInd, 1.5);
  assert.equal(tb.groups[0].priceCap, null);
  assert.equal(tb.verified, true);
  assert.deepEqual(parseTable(tableText(tb)), tb);
  assert.throws(() => parseTable('{bozuk'), /JSON/);
  assert.throws(() => parseTable('[1,2]'), /JSON/);
});

test('dönem: sınır aşılınca tüm endüktif enerji bedellenir (billing all)', () => {
  const r = periodResult({ Wa: 1000, Wri: 250, Wrc: 50 }, priced(2, 3), 'ag');
  assert.equal(r.valid, true);
  assert.equal(r.ri, 25); assert.equal(r.rc, 5);
  assert.equal(r.exInd, true); assert.equal(r.exCap, false);
  assert.equal(r.billInd, 250); assert.equal(r.billCap, 0);
  assert.equal(r.cost, 500);
});

test('dönem: yalnız aşan kısım kuralı (billing excess) ve satır fiyatı grup fiyatını ezer', () => {
  const tb = { ...priced(2, 3), billing: 'excess' };
  const r = periodResult({ Wa: 1000, Wri: 250, Wrc: 200, priceInd: 4 }, tb, 'ag');
  assert.equal(r.billInd, 50); // 250 − 0,20·1000
  assert.equal(r.billCap, 50); // 200 − 0,15·1000
  assert.equal(r.cost, 50 * 4 + 50 * 3);
});

test('dönem: sınır tam değerde aşım sayılmaz; aktif enerji yoksa geçersiz', () => {
  const r = periodResult({ Wa: 1000, Wri: 200, Wrc: 150 }, priced(), 'ag');
  assert.equal(r.exInd, false); assert.equal(r.exCap, false); assert.equal(r.cost, 0);
  const z = periodResult({ Wa: 0, Wri: 10 }, priced(), 'ag');
  assert.equal(z.valid, false);
});

test('fiyat yoksa tutar hesaplanmaz, eksik fiyat bildirilir', () => {
  const A = analyzeReactive({ rows: [{ period: 'Ocak', Wa: 1000, Wri: 300 }, { period: 'Şubat', Wa: 1000, Wri: 100 }] });
  assert.equal(A.totals.exInd, 1);
  assert.equal(A.periods[0].cost, null);
  assert.equal(A.periods[0].missingPrice, true);
  assert.equal(A.periods[1].cost, 0);
  assert.equal(A.totals.penaltyComplete, false);
  assert.equal(A.totals.missingPricePeriods, 1);
  assert.ok(A.advice.includes('enterPrice'));
  assert.ok(A.advice.includes('verifyTable'));
});

test('analiz: toplamlar, yıllık karşılık ve kompanzasyon önerisi compensation.js ile tutarlı', () => {
  const rows = [{ period: 'Ocak', Wa: 72000, Wri: 21600, hours: 720 }, { period: 'Şubat', Wa: 72000, Wri: 7200, hours: 720 }];
  const A = analyzeReactive({ rows, table: priced(1, 1), sizing: { targetCos: 0.99, margin: 1, steps: 4, pattern: '1:1', round: 0, costPerKvar: 100 } });
  assert.equal(A.totals.n, 2);
  assert.equal(A.totals.penalty, 21600);
  assert.equal(A.totals.annual, 21600 * 6);
  assert.ok(A.ind);
  assert.equal(A.ind.period, 'Ocak');
  const exp = requiredQc(100, cosForRatio(30), 0.99); // P = 72000/720 = 100 kW, oran %30
  assert.ok(Math.abs(A.ind.Qc - exp) < 1e-9);
  assert.equal(A.ind.plan.steps.length, 4);
  assert.ok(Math.abs(A.ind.plan.total - exp) < 1e-9);
  assert.ok(Math.abs(A.ind.invest - exp * 100) < 1e-6);
  assert.ok(Math.abs(A.ind.paybackMonths - (exp * 100) / (21600 * 6) * 12) < 1e-9);
  assert.equal(A.ind.link.c2, 0.99);
  assert.equal(A.ind.link.n, 4);
  assert.ok(A.advice.includes('addComp'));
});

test('analiz: demant girilirse hesap gücü olarak kullanılır', () => {
  const A = analyzeReactive({ rows: [{ period: 'X', Wa: 72000, Wri: 21600, peakKw: 250 }], sizing: { targetCos: 0.99 } });
  assert.equal(A.ind.fromPeak, true);
  assert.equal(A.ind.P, 250);
  assert.ok(Math.abs(A.ind.Qc - requiredQc(250, cosForRatio(30), 0.99)) < 1e-9);
});

test('analiz: kapasitif aşım → reaktör / kademe azaltma önerisi, iki yönlü aşımda röle uyarısı', () => {
  const A = analyzeReactive({ rows: [{ period: 'Mart', Wa: 1000, Wri: 300, Wrc: 0 }, { period: 'Nisan', Wa: 7200, Wri: 0, Wrc: 2160, hours: 720 }] });
  assert.ok(A.cap);
  assert.deepEqual(A.cap.periods, ['Nisan']);
  assert.ok(Math.abs(A.cap.QLavg - (2160 - 0.15 * 7200) / 720) < 1e-9);
  assert.ok(A.advice.includes('reduceCap'));
  assert.ok(A.advice.includes('controller'));
});

test('analiz: veri yok ve sınır altında hedefe göre pay uyarısı', () => {
  assert.deepEqual(analyzeReactive({ rows: [] }).advice.filter((k) => k !== 'verifyTable'), ['noData']);
  const A = analyzeReactive({ rows: [{ period: 'A', Wa: 1000, Wri: 180 }], table: { ...DEFAULT_TABLE, verified: true } });
  assert.equal(A.totals.exInd, 0);
  assert.ok(A.advice.includes('marginComp'));
  assert.ok(!A.advice.includes('verifyTable'));
});

test('fatura metni: başlık atlanır, ; / sekme / virgül ayraç, ondalık virgül ve binlik nokta', () => {
  assert.equal(parseLooseNum('1.234,5'), 1234.5);
  assert.equal(parseLooseNum('1,234.5'), 1234.5);
  assert.equal(parseLooseNum('12,5'), 12.5);
  assert.equal(parseLooseNum(''), null);
  const p = parseInvoiceText('Dönem;Aktif;End;Kap\nOcak;100.000;25.000;1.000;1,25\n\nŞubat\t90000\t15000\t16000\nbozuk;x;y');
  assert.equal(p.rows.length, 2);
  assert.equal(p.skipped, 2);
  assert.deepEqual([p.rows[0].Wa, p.rows[0].Wri, p.rows[0].Wrc, p.rows[0].priceInd], [100000, 25000, 1000, 1.25]);
  assert.equal(p.rows[1].period, 'Şubat');
});

test('CSV ve PDF yönetici raporu üretilir', async () => {
  const A = analyzeReactive({ rows: [{ period: 'Ocak', Wa: 1000, Wri: 300, Wrc: 10 }], table: priced(), sizing: SIZING_DEFAULTS });
  const csv = reactiveCsv(A);
  assert.ok(csv.startsWith('\ufeff'));
  assert.equal(csv.trim().split('\r\n').length, 3);
  const pdf = await buildReactivePdf(A, { project: 'Fabrika' });
  assert.ok(parsePdf(pdf).pages.length >= 1);
});

test('50 kVA altı grup kendi sınırını kullanır (%33 / %20); grup sınırı yoksa tablo sınırı', () => {
  const row = { period: 'A', Wa: 1000, Wri: 300, Wrc: 180 };
  const big = analyzeReactive({ rows: [row], group: 'ag' }), small = analyzeReactive({ rows: [row], group: 'ag50' });
  assert.deepEqual(big.limits, { ind: 20, cap: 15 });
  assert.equal(big.periods[0].exInd, true); assert.equal(big.periods[0].exCap, true);
  assert.deepEqual(small.limits, { ind: 33, cap: 20 });
  assert.equal(small.totals.exAny, 0);
  assert.equal(small.ind.link.ind, 33, 'kompanzasyon hesabına grubun sınırı gider');
  // yalnız aşan kısım kuralında da grup sınırı
  const tb = normalizeTable({ ...DEFAULT_TABLE, billing: 'excess' });
  assert.equal(periodResult({ Wa: 1000, Wri: 400 }, tb, 'ag50').billInd, 70);
  // geçersiz grup sınırı tablo sınırına döner; JSON gidiş-dönüşü korunur
  const n = normalizeTable({ limits: { ind: 25, cap: 10 }, groups: [{ key: 'x', limits: { ind: 'a', cap: 12 } }] });
  assert.deepEqual(n.groups[0].limits, { ind: 25, cap: 12 });
  assert.deepEqual(parseTable(tableText(n)), n);
});

test('farklı dönemlerdeki endüktif ve kapasitif aşım birlikte sayılır', () => {
  const A = analyzeReactive({ rows: [{ Wa: 1000, Wri: 300 }, { Wa: 1000, Wrc: 300 }, { Wa: 1000 }] });
  assert.deepEqual([A.totals.exInd, A.totals.exCap, A.totals.exAny], [1, 1, 2]);
});

test('REAKTIFCEZAPDF salt okunurdur: inceleme modunda proje verisine yazmaz', async () => {
  const { setHost } = await import('../src/ext-api.js');
  const { _exportPdf, storedReactive } = await import('../src/ext/reactivepenalty.js');
  const proj = { list: [], meta: { project: 'Fabrika' }, ext: { reactive: { rows: [{ period: 'Ocak', Wa: 1000, Wri: 300 }], group: 'ag' } } };
  const before = JSON.stringify(proj);
  const saved = [];
  setHost({ project: () => proj, app: { fileName: 'tesis.dxf' }, saveBlob: async (name, data) => { saved.push([name, data]); }, saveProject: () => { throw new Error('yazmamalı'); } });
  try {
    assert.ok(storedReactive());
    await _exportPdf();
    assert.equal(saved[0][0], 'tesis_reaktif_ceza.pdf');
    assert.ok(parsePdf(saved[0][1]).pages.length >= 1);
    assert.equal(JSON.stringify(proj), before);
  } finally { setHost(null); }
});
