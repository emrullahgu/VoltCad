// Ü8A reaktif enerji ceza hesaplayıcısı (src/reactivepenalty.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeReactive, periodResult, normalizeTable, parseTable, tableText, parseInvoiceText, parseLooseNum, reactiveCsv, buildReactivePdf,
  minTargetCos, DEFAULT_TABLE, SIZING_DEFAULTS,
} from '../src/reactivepenalty.js';
import { requiredQc, cosForRatio } from '../src/compensation.js';
import { parsePdf } from '../src/pdfmerge.js';
import { todayIso } from '../src/i18nout.js'; // yazıcı yerel günü kullanır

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
  assert.equal(tb.verified, false); // sınırları, bedellendirmesi ve fiyatı varsayılana döndü: kullanıcının onayı bu değerler için değildi
  assert.equal(normalizeTable({ limits: { ind: 33, cap: 20 }, dogrulandi: true }).verified, true);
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
  const rows = [{ period: 'Ocak', Wa: 72000, Wri: 21600, Wrc: 0, hours: 720 }, { period: 'Şubat', Wa: 72000, Wri: 7200, Wrc: 0, hours: 720 }];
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

test('sayı okuma: tek virgül ondalık, 0 grubu binlik değil, tek nokta sütuna göre', () => {
  const eq = (s, v, o) => assert.equal(parseLooseNum(s, o), v, s);
  eq('0,850', 0.85); eq('2,145', 2.145); eq('845,250', 845.25); eq('0.850', 0.85);
  eq('1.234', 1234); eq('1.234', 1.234, { loneDot: 'decimal' }); eq('1.234.567', 1234567, { loneDot: 'decimal' });
  eq('1,234,567', 1234567); eq('1,234,567.8', 1234567.8); eq('1.234.567,8', 1234567.8); eq('1.234,567', 1234.567);
  eq('0,850,000', null); eq('0.850.000', null); eq('1 234,5', 1234.5);
});

test('fatura metni: üç haneli ondalıklar (Türkçe Excel) yanlış aşım ve fiyat üretmez', () => {
  const p = parseInvoiceText('Ocak\t10000\t845,250\t0\t2,145\r\nŞubat\t10.000\t3.000\t0\t2.145\t0.850');
  assert.deepEqual([p.rows[0].Wa, p.rows[0].Wri, p.rows[0].Wrc, p.rows[0].priceInd], [10000, 845.25, 0, 2.145]);
  assert.deepEqual([p.rows[1].Wa, p.rows[1].Wri, p.rows[1].priceInd, p.rows[1].priceCap], [10000, 3000, 2.145, 0.85]);
  assert.equal(p.ambiguous, 3, 'enerji sütunlarındaki iki anlamlı değerler bildirilir');
  assert.equal(parseInvoiceText('Ocak;10000;2500;0;2,145').ambiguous, 0);
  const A = analyzeReactive({ rows: p.rows });
  assert.equal(A.periods[0].exInd, false);
  assert.ok(Math.abs(A.periods[0].ri - 8.4525) < 1e-9);
});

test('fatura metni: boş dönem hücresi sütunları kaydırmaz', () => {
  for (const s of ['\t10000\t3000\t50', ';10000;3000;50', ',10000,3000,50', '\t10000\t3000\t50\t\t\r\n\t\t\t\r\n']) {
    const p = parseInvoiceText(s);
    assert.equal(p.rows.length, 1); assert.equal(p.skipped, 0);
    assert.deepEqual([p.rows[0].period, p.rows[0].Wa, p.rows[0].Wri, p.rows[0].Wrc], ['#1', 10000, 3000, 50]);
  }
  assert.equal(parseInvoiceText('  Ocak;1000;200;5\t').rows[0].period, 'Ocak');
});

test('öneri: hedef cos φ sınırdan gevşekse sınırı sağlayan hedefle boyutlanır ve uyarılır', () => {
  for (const Wri of [2500, 6000]) {
    const A = analyzeReactive({ rows: [{ period: 'A', Wa: 10000, Wri }], sizing: { targetCos: 0.95, margin: 1, round: 0 } });
    assert.equal(A.totals.exInd, 1);
    assert.ok(A.ind, `Wri=${Wri}`);
    assert.ok(A.ind.ratioTarget <= 0.9 * A.limits.ind + 1e-9);
    // önerilen güçle kalan oran sınırın altında
    assert.ok((100 * (Wri - A.ind.plan.total * 720)) / 10000 < A.limits.ind);
    assert.equal(A.ind.link.c2, A.ind.c2);
    assert.ok(A.advice.includes('addComp')); assert.ok(A.advice.includes('targetTooLow'));
  }
  const ok = analyzeReactive({ rows: [{ period: 'A', Wa: 10000, Wri: 2500 }] });
  assert.equal(ok.ind.c2, 0.99); assert.ok(!ok.advice.includes('targetTooLow'));
  // gevşek sınırlı grup (%33) kendi sınırına göre
  const small = analyzeReactive({ rows: [{ period: 'A', Wa: 10000, Wri: 4000 }], group: 'ag50', sizing: { targetCos: 0.97 } });
  assert.equal(small.ind.c2, 0.97); assert.ok(!small.advice.includes('targetTooLow'));
  assert.ok(minTargetCos(0) === 1 && minTargetCos(20) > 0.98);
  // geçersiz pay / saat girişi aşım önerisini yok etmez
  const neg = analyzeReactive({ rows: [{ period: 'A', Wa: 10000, Wri: 2500 }], sizing: { margin: -1, hoursPerPeriod: -5 } });
  assert.ok(neg.ind && neg.advice.includes('addComp'));
});

test('REAKTIFCEZAPDF: pencere A projesinde açıldıktan sonra B projesinde A verisini yazmaz', async () => {
  const { setHost, registry } = await import('../src/ext-api.js');
  const { _openDialog, _exportPdf } = await import('../src/ext/reactivepenalty.js');
  const el = () => ({ append() {}, replaceChildren() {}, focus() {}, value: '' });
  const buttons = [];
  const h = (tag, a, ...kids) => { if (tag === 'button') buttons.push({ label: kids.join(''), click: a.onclick }); return el(); };
  const mk = (name, period) => ({ list: [], meta: { project: name }, ext: { reactive: { rows: [{ period, Wa: 1000, Wri: 300 }], group: 'ag' } } });
  let proj = mk('MUSTERI-A', 'DONEM-A');
  const app = { fileName: 'a.dxf', message() {} };
  const saved = [], msgs = [];
  app.message = (s) => msgs.push(s);
  setHost({ h, project: () => proj, app, saveBlob: async (name, data) => { saved.push([name, Buffer.from(data)]); return name; }, saveProject() {}, openDlg: (fn) => { fn(el(), () => {}, () => {}); } });
  const same = async (o) => { const { analyzeStored } = await import('../src/ext/reactivepenalty.js'); return buildReactivePdf(analyzeStored(o.ext.reactive), { project: o.meta.project, site: '', author: '', date: todayIso(), currency: 'TL' }); };
  const norm = (b) => Buffer.from(b).toString('latin1').replace(/D:\d+[^)]*/g, '');
  try {
    _openDialog();
    buttons.find((b) => /PDF/.test(b.label)).click(); // pencere düğmesi kendi analizini yazar
    for (let i = 0; i < 200 && !saved.length; i++) await new Promise((r) => setTimeout(r, 5));
    const A = proj;
    assert.equal(norm(saved[0][1]), norm(await same(A)));
    proj = mk('MUSTERI-B', 'DONEM-B'); app.fileName = 'b.dxf';
    await _exportPdf();
    assert.equal(saved[1][0], 'b_reaktif_ceza.pdf');
    assert.equal(norm(saved[1][1]), norm(await same(proj)));
    assert.notEqual(norm(saved[1][1]), norm(await same(A)));
    // kayıtlı verisi olmayan projede dosya yazılmaz
    proj = { list: [], meta: {} };
    await _exportPdf();
    assert.equal(saved.length, 2); assert.equal(msgs.length, 1);
  } finally { setHost(null); }
  assert.ok(registry);
});
