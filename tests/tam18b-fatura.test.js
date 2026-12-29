// GPT tam denetim 18, bulgu 15 ve 16: tırnaklı CSV sütunu kaymaz; geri ödeme yalnız eksiksiz bedelden hesaplanır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInvoiceText, analyzeReactive, normalizeTable, DEFAULT_TABLE } from '../src/reactivepenalty.js';

const al = (r) => [r.period, r.Wa, r.Wri, r.Wrc, r.priceInd, r.priceCap, r.hours, r.peakKw];
const tek = (s) => { const p = parseInvoiceText(s); assert.deepEqual(p.bad, [], s); assert.equal(p.rows.length, 1, s); return al(p.rows[0]); };

test('tırnaklı ondalık virgül: 300 kvarh × 1,50 = 450', () => {
  const p = parseInvoiceText('Jan,1000,300,0,"1,50",2');
  assert.deepEqual(al(p.rows[0]), ['Jan', 1000, 300, 0, 1.5, 2, null, null]);
  // %30 > %20 sınırı: endüktif enerjinin tümü bedellenir
  assert.equal(analyzeReactive({ rows: p.rows }).totals.penalty, 450);
});

test('ayraçlar, başlık, boş alan, sondaki ayraç, çift tırnak', () => {
  const b = ['Jan', 1000, 300, 0, 1.5, 2, 720, 40];
  assert.deepEqual(tek('"Jan","1000","300","0","1,50","2","720","40"'), b);
  assert.deepEqual(tek('Jan;1000;300;0;1,50;2;720;40'), b);
  assert.deepEqual(tek('Jan\t1000\t300\t0\t1,50\t2\t720\t40'), b);
  assert.deepEqual(tek('Jan;"1000";300;0;"1,50";2;720;40;;'), b);
  assert.deepEqual(tek('"Ocak; 1. dönem",1000,300,0,"1,50"'), ['Ocak; 1. dönem', 1000, 300, 0, 1.5, null, null, null]);
  assert.deepEqual(tek('Jan,1000,300,,,2'), ['Jan', 1000, 300, null, null, 2, null, null]);
  assert.deepEqual(tek('Jan;1000;300;0;-;2'), ['Jan', 1000, 300, 0, null, 2, null, null]);
  assert.equal(parseInvoiceText('\t1000\t300\t0').rows[0].Wa, 1000);
  const p = parseInvoiceText('sep=;\nDönem;Aktif kWh;"Endüktif; kvarh";Kapasitif;Fiyat\nJan;1000;300;0;1,50');
  assert.deepEqual(al(p.rows[0]).slice(0, 5), b.slice(0, 5)); assert.equal(p.skipped, 1); assert.deepEqual(p.bad, []);
});

test('kaymış ya da okunamayan sütun: satır alınmaz, numarası verilir', () => {
  // başlık 6 sütun, tırnaksız "1,50" satırı 7 sütuna böler
  assert.deepEqual(parseInvoiceText('Dönem,Aktif,End,Kap,Fiyat1,Fiyat2\nJan,1000,300,0,1,50,2\nFeb,1000,300,0,1.5,2'), { ...parseInvoiceText('Dönem,Aktif,End,Kap,Fiyat1,Fiyat2\n\nFeb,1000,300,0,1.5,2'), skipped: 2, bad: [2] });
  assert.deepEqual(parseInvoiceText('Jan,1000,300,0,1,50,2,0,720,40').bad, [1]);
  assert.deepEqual(parseInvoiceText('Jan;1000;300;0;abc;2').bad, [1]);
  assert.deepEqual(parseInvoiceText('Jan;1000;300;0;-1;2').bad, [1]);
});

test('geri ödeme: bir dönemin fiyatı yokken süre verilmez', () => {
  // 27,5 kvar × 100 = 2 750; Jan 300 × 2 = 600/ay → 2 750 / 600 = 4,58 ay
  const hes = (txt) => analyzeReactive({ rows: parseInvoiceText(txt).rows, table: normalizeTable({ ...DEFAULT_TABLE, groups: DEFAULT_TABLE.groups.map((g) => ({ ...g, priceInd: null, priceCap: null })) }), sizing: { costPerKvar: 100 } });
  const eksik = hes('Jan;1000;300;0;2\nFeb;1000;300;0'), tam = hes('Jan;1000;300;0;2\nFeb;1000;300;0;2');
  assert.equal(eksik.totals.penaltyComplete, false); assert.ok(eksik.ind.invest > 0); assert.equal(eksik.ind.paybackMonths, null);
  assert.ok(Math.abs(tam.ind.paybackMonths - tam.ind.invest / 600) < 1e-9);
});
