// UGR inceleme düzeltmeleri (src/light/glare.js): bakış taraması yön sınırı, 0° üzerinden sarılan aralık,
// tablo yönteminde enine / boyuna ekseninin ışık yayan alanın uzun kenarından türetilmesi.
// Veriler sentetiktir (kurgusal izotrop / Lambert dağılım); üretici verisi kullanılmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ugrSweep, ugrTable, tableAxis, tableRotZ, ugrTableCsv, UGR_SWEEP_MAX } from '../src/light/glare.js';
import { prepareScene } from '../src/light/illum.js';
import { parsePhotometryEx, emitDims } from '../src/light/phfile.js';
import { ldtText, C24 } from './photometry-fixtures.js';

const D = Math.PI / 180;
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const isoAbs = (I) => ({ format: 'elle', sym: 'rot', planes: [{ a: 0, v: [I, I] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] });
const eye = { x: 0, y: 0, z: 1.2 };
// armatür gözlemcinin batısında (azimut 180°)
const westScene = () => prepareScene([{ x: -4, y: 0, z: 2.8, typeId: 'I' }], [{ id: 'I', ph: isoAbs(1000), emitL: 0.6, emitW: 0.6 }]);

test('bakış taraması: yön sayısı sınırı aşılırsa sessizce kesilmez, hata verilir', () => {
  const S = westScene();
  assert.equal(UGR_SWEEP_MAX, 720);
  assert.throws(() => ugrSweep(S, eye, { from: 0, to: 360, step: 0.1, Lb: 10 }), /3600 yön/);
  // tam sınırda (0,5° → 720 yön) tüm tur taranır ve 180°'deki armatür en büyük değere girer
  const sw = ugrSweep(S, eye, { from: 0, to: 360, step: 0.5, Lb: 10 });
  assert.equal(sw.rows.length, 720);
  near(sw.rows.at(-1).az, 359.5);
  assert.ok(Number.isFinite(sw.max.UGR) && Math.abs(sw.max.az - 180) <= 15, `en büyük yön ${sw.max.az}`);
  // kısmi aralıkta uç dahil sayım: 0…90 / 0,125 → 721 yön → hata
  assert.throws(() => ugrSweep(S, eye, { from: 0, to: 90, step: 0.125, Lb: 10 }), /721 yön/);
});

test('bakış taraması: bitiş ≤ başlangıç ise 0° üzerinden sarılır (270 → 90)', () => {
  const S = prepareScene([{ x: 0, y: 4, z: 2.8, typeId: 'I' }], [{ id: 'I', ph: isoAbs(1000), emitL: 0.6, emitW: 0.6 }]);
  const sw = ugrSweep(S, eye, { from: 270, to: 90, step: 15, Lb: 30 });
  assert.deepEqual(sw.rows.map((r) => r.az), [270, 285, 300, 315, 330, 345, 0, 15, 30, 45, 60, 75, 90]);
  assert.ok(Number.isFinite(sw.max.UGR));
  const same = ugrSweep(S, eye, { from: 270, to: 450, step: 15, Lb: 30 });
  assert.deepEqual(sw.rows, same.rows);
  // bitiş = başlangıç → tam tur
  assert.equal(ugrSweep(S, eye, { from: 30, to: 30, step: 15, Lb: 30 }).rows.length, 24);
  assert.throws(() => ugrSweep(S, eye, { from: NaN, to: 90, step: 15, Lb: 30 }), /sayı/);
});

/** Kurgusal doğrusal armatür: döner simetrik Lambert dağılım, EULUMDAT satır 16 = 1200 mm boy, satır 17 = 100 mm en */
const G37 = Array.from({ length: 37 }, (_, i) => i * 5);
function linearLdt() {
  const lines = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G37, planes: [G37.map((g) => (g < 90 ? (1000 / Math.PI) * Math.cos(g * D) : 0))], flux: 4000 }).split('\r\n');
  lines[15] = '1200'; lines[16] = '100';
  return lines.join('\r\n');
}

test('tablo ekseni: uzun kenar (EULUMDAT boyu C90 doğrultusunda) armatür ekseni sayılır; enine görünüşte eksen görüş çizgisine diktir', () => {
  const ph = parsePhotometryEx(linearLdt(), 'lin.ldt');
  const dims = emitDims(ph);
  near(dims.L, 0.1); near(dims.W, 1.2);
  const h = [0.05, 0.05, 0.05, 0.05];
  const lenX = { id: 'X', ph, emitL: dims.W, emitW: dims.L, emitH: h };
  assert.equal(tableAxis(lenX), 'C0');
  // görüş +Y; enine: yerel X (uzun eksen) dünya X'te kalır → dönüş 0; boyuna → π/2
  near(tableRotZ(lenX, 'cross'), 0); near(tableRotZ(lenX, 'end'), Math.PI / 2);
  const lenY = { ...lenX, id: 'Y', emitL: dims.L, emitW: dims.W };
  assert.equal(tableAxis(lenY), 'C90');
  near(tableRotZ(lenY, 'cross'), Math.PI / 2); near(tableRotZ(lenY, 'end'), 0);
  // kare alan: önceki kabul (eksen C90) korunur
  assert.equal(tableAxis({ ...lenX, emitL: 0.6, emitW: 0.6 }), 'C90');

  const a = ugrTable(lenX), b = ugrTable(lenY);
  assert.equal(a.axis, 'C0'); assert.equal(b.axis, 'C90');
  // dağılım döner simetrik: uzun kenarın C0 ya da C90'da kaydedilmesi tabloyu değiştirmemeli
  for (let i = 0; i < 19; i++) for (let k = 0; k < 5; k++) {
    near(a.cross[i][k], b.cross[i][k], 1e-9, `enine ${i}/${k}`);
    near(a.end[i][k], b.end[i][k], 1e-9, `boyuna ${i}/${k}`);
  }
  // boyuna görünüşte gözlemci dar uç yüzleri (0,1 m × h) görür → izdüşüm alan küçük, parıltı ve UGR enineden büyük
  assert.ok(a.rooms.every((_, i) => a.end[i][0] > a.cross[i][0]), 'boyuna > enine beklenir');
  assert.match(ugrTableCsv(a), /Armatür ekseni C0–C180/);
});
