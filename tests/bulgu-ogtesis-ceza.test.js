// Aylık reaktif ceza: girilmemiş sayaç okuması 0 sayılıp "sınır aşılmadı" yazılmaz (kompanzasyon hesabındaki reactiveCheck ile aynı kural).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeReactive, parseInvoiceText, reactiveCsv, buildReactivePdf, normalizeInvoice, reactiveVerdict } from '../src/reactivepenalty.js';
import { parsePdf } from '../src/pdfmerge.js';

const an = (rows) => analyzeReactive({ rows });
test('okuma eksikse oran ve yargı boştur, toplam "aşılmadı" demez', () => {
  let A = an([{ period: 'Ocak', Wa: 1000 }]);
  assert.deepEqual([A.periods[0].ri, A.periods[0].rc, A.totals.ri, A.totals.rc, A.totals.missingReadings], [null, null, null, null, 1]);
  assert.equal(reactiveVerdict(A), 'unknown'); assert.ok(A.advice.includes('enterReading'));
  // yalnız kapasitif eksik: endüktif yargı geçerli
  A = an([{ period: 'Ocak', Wa: 1000, Wri: 100 }, { period: 'Şubat', Wa: 1000, Wri: 120, Wrc: 10 }]);
  assert.deepEqual([A.totals.ri, A.totals.rc, reactiveVerdict(A)], [11, null, 'unknown']);
  // girilmiş 0 geçerlidir; bilinen aşım eksik okumaya rağmen aşımdır
  assert.equal(reactiveVerdict(an([{ period: 'Ocak', Wa: 1000, Wri: 0, Wrc: 0 }])), 'ok');
  assert.equal(reactiveVerdict(an([{ period: 'Ocak', Wa: 1000, Wri: 300 }])), 'over');
  // aktif enerji yazılmamış dönem sessizce atılmaz
  A = an([{ period: 'Ocak', Wa: 1000, Wri: 0, Wrc: 0 }, { period: 'Şubat', Wri: 900, Wrc: 5 }]); assert.deepEqual([A.totals.missingReadings, reactiveVerdict(A)], [1, 'unknown']);
  assert.equal(an([{ period: 'Ocak', Wa: 1000, Wri: 0, Wrc: 0 }, normalizeInvoice({ period: 'yeni' })]).totals.missingReadings, 0, 'yeni eklenen boş satır');
});

test('yapıştırılan tablo, CSV ve PDF eksik okumayı boş bırakır', async () => {
  const p = parseInvoiceText('Ocak;1.000;100\nŞubat;1.000;100;0'); assert.deepEqual(p.rows.map((r) => r.Wrc), [null, 0]);
  const A = an(p.rows), satir = reactiveCsv(A).split('\r\n');
  assert.match(satir[1], /^Ocak;1000;100;;10;;/); assert.match(satir[2], /^Şubat;1000;100;0;10;0;/); assert.match(satir[3], /^Toplam;2000;200;;10;;/);
  assert.match(satir[1], /;\?$/, 'kapasitif bedel bilinmiyor'); assert.match(satir[2], /;0$/); assert.equal(A.totals.penaltyComplete, false);
  assert.ok(parsePdf(await buildReactivePdf(A, {})));
});
