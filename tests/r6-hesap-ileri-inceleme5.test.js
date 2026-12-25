// r6 hesap-ileri 5. inceleme: boş alan 0 sayılıp "sorun yok" denmez, silinen alan satırı yok etmez
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeReactive, parseInvoiceText, normalizeInvoice, reactiveCsv } from '../src/reactivepenalty.js';
import { normalizeFlkSettings, runFlicker } from '../src/net/flicker.js';
import { runMotorStart } from '../src/net/motorstart.js';
import { buildNetGraph } from '../src/netgraph.js';
import { buildNetModel } from '../src/net/model.js';

test('REAKTIFCEZA: girilmemiş reaktif okuma 0 sayılmaz, "sınır aşılmadı" denmez', () => {
  const n = normalizeInvoice({ period: 'Ocak' });
  assert.deepEqual([n.Wa, n.Wri, n.Wrc], [null, null, null], 'yeni dönem satırı 0 ile dolmaz');
  const A = analyzeReactive({ rows: [{ period: 'Ocak', Wa: 1000 }, { period: 'Şubat', Wa: 1000, Wri: 100, Wrc: 0 }] });
  assert.equal(A.totals.verdict, null);
  assert.deepEqual(A.totals.unchecked, ['Ocak']);
  assert.equal(A.periods[0].ri, null); assert.equal(A.periods[0].rc, null);
  assert.equal(A.totals.ri, 10, 'ortalama yalnız okuması olan dönemlerden: 100 / 1000');
  assert.match(reactiveCsv(A).split('\r\n')[1], /^Ocak;1000;;;;;0;0;\?$/);
  // aktif enerjisi olmayan dönem de atlanmış sayılır
  assert.equal(analyzeReactive({ rows: [{ period: 'A', Wa: 1000, Wri: 0, Wrc: 0 }, { period: 'B', Wri: 900 }] }).totals.verdict, null);
  assert.equal(analyzeReactive({ rows: [] }).totals.verdict, null);
  // yazılan 0 geçerli okumadır; aşım eksik dönem varken de kesindir
  assert.equal(analyzeReactive({ rows: [{ Wa: 1000, Wri: 0, Wrc: 0 }] }).totals.verdict, true);
  assert.equal(analyzeReactive({ rows: [{ Wa: 1000 }, { Wa: 1000, Wri: 300, Wrc: 0 }] }).totals.verdict, false);
  assert.equal(parseInvoiceText('Ocak;1000;100').rows[0].Wrc, null, 'kapasitif sütunu yoksa 0 değil');
});

test('REAKTIFCEZA: eksik okumalı toplam kompanzasyon hesabına oran olarak taşınmaz', () => {
  const A = analyzeReactive({ rows: [{ Wa: 1000, Wri: 300 }, { Wa: 1000, Wrc: 0 }] });
  assert.equal(A.ind.link.Wri, ''); assert.equal(A.ind.link.Wrc, '');
  assert.equal(analyzeReactive({ rows: [{ Wa: 1000, Wri: 300, Wrc: 0 }] }).ind.link.Wrc, 0);
});

test('FLICKER: d alanı silinen kaynak listeden kaybolmaz, sonuç "uygun" olmaz', () => {
  const st = normalizeFlkSettings({ sources: [{ name: 'Kırıcı', F: 0.8, perHour: 30 }, { name: 'Pompa', d: 0.5, perHour: 1 }] });
  assert.equal(st.sources.length, 2);
  assert.deepEqual([st.sources[0].name, st.sources[0].d, st.sources[0].F, st.sources[0].perHour], ['Kırıcı', null, 0.8, 30]);
  assert.deepEqual(normalizeFlkSettings(JSON.parse(JSON.stringify(st))).sources, st.sources, 'kaydet / aç');
  const R = runFlicker({ rows: st.sources, settings: st });
  assert.equal(R.rows.length, 1);
  assert.equal(R.ok, null);
  assert.deepEqual(R.missing, ['Kırıcı']);
});

test('MOTORKALKIS: hiçbir adımı hesaplanamayan sıralı kalkış "uygun" değildir', () => {
  const project = { list: [], source: { Sr: 400, uk: 4, Ur: 400 } };
  const M = buildNetModel({ project, graph: buildNetGraph(null, project), net: null });
  const R = runMotorStart({ M, settings: { sequence: { on: true, steps: [{ t: 0, motors: ['YOK/1'] }] } } });
  assert.equal(R.sequence.steps.length, 0);
  assert.equal(R.sequence.ok, null);
});
