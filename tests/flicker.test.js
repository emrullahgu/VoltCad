// Flicker (src/net/flicker.js) — IEC 61000-3-3 analitik yöntem elle hesapları, Plt, IEC TR 61000-3-7 toplama, d parametreleri.
// Tüm veriler KURGUSALDIR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  flickerTime, pstFromEvents, pstFromRate, dmaxForPst, plt, pltFromRate, aggregate, emissionAllocation, dFromPower, dParams,
  normalizeFlkSettings, runFlicker, flickerCsv, FLK_LIMITS, PLAN_LEVELS,
} from '../src/net/flicker.js';

const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

test('tf = 2,3·(F·dmax)^3,2 ve Pst örneği: dmax %3, saatte 10 kalkış (elle hesap)', () => {
  // tf = 2,3·3^3,2 = 77,35 s; 10 dk'da 10/6 kalkış → Σtf = 128,9 s; Pst = (128,9/600)^(1/3,2) = 0,6185
  const tf = 2.3 * Math.pow(3, 3.2);
  assert.ok(near(flickerTime(3), tf));
  assert.ok(Math.abs(tf - 77.35) < 0.01);
  const hand = Math.pow(((10 / 6) * tf) / 600, 1 / 3.2);
  const r = pstFromRate({ d: 3, F: 1, perHour: 10 });
  assert.ok(near(r.pst, hand));
  assert.ok(Math.abs(r.pst - 0.6185) < 5e-4, String(r.pst));
  assert.ok(near(r.n, 10 / 6));
  // en kötü 10 dk aralığı: 2 kalkış → (2·77,35/600)^(1/3,2) = 0,6547
  const w = pstFromRate({ d: 3, perHour: 10, worst: true });
  assert.equal(w.n, 2);
  assert.ok(Math.abs(w.pst - 0.6547) < 5e-4, String(w.pst));
  // şekil faktörü: F·d çarpımı
  assert.ok(near(flickerTime(3, 0.5), flickerTime(1.5)));
  // olay listesi ile aynı
  assert.ok(near(pstFromEvents([{ d: 3 }, { d: 3 }]), w.pst));
  assert.equal(pstFromEvents([]), 0);
  assert.equal(flickerTime(0), 0);
});

test('Pst sınırı için izin verilen dmax (ters hesap) ve tutarlılık', () => {
  const d = dmaxForPst({ pst: 1, F: 1, perHour: 10 });
  assert.ok(near(pstFromRate({ d, perHour: 10 }).pst, 1, 1e-12));
  assert.ok(near(dmaxForPst({ pst: 1, F: 0.5, perHour: 10 }), 2 * d));
  assert.equal(dmaxForPst({ perHour: 0 }), Infinity);
  // saatte 1 değişim: değişimin olduğu 10 dk'da n = 1 (ortalama 1/6 değil) → d = (600/2,3)^(1/3,2) = %5,69
  const d1 = Math.pow(600 / 2.3, 1 / 3.2);
  assert.ok(near(pstFromRate({ d: d1, perHour: 0.05 }).pst, 1, 1e-12), 'günde bir kalkış da kendi aralığında Pst = 1 verir');
  assert.ok(near(pltFromRate({ d: d1, perHour: 0.05 }).plt, Math.cbrt(1 / 12)));
  assert.ok(near(dmaxForPst({ pst: 1, perHour: 1 }), d1));
});

test('Plt = (ΣPst³/12)^(1/3); düzenli değişimde Plt = Pst; 2 saate dağıtım', () => {
  assert.ok(near(plt(new Array(12).fill(0.7)), 0.7));
  assert.ok(near(plt([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), Math.cbrt(1 / 12)));
  assert.equal(plt([]), 0);
  // saatte 6 değişim → 10 dk'da tam 1: tüm aralıklar eşit → Plt = Pst
  const a = pltFromRate({ d: 2, perHour: 6 });
  assert.equal(a.psts.length, 12);
  assert.ok(near(a.plt, pstFromRate({ d: 2, perHour: 6 }).pst));
  // saatte 1 değişim → 2 saatte 2 değişim, 12 aralıktan 2'sinde
  const b = pltFromRate({ d: 2, perHour: 1 });
  const p1 = Math.pow(flickerTime(2) / 600, 1 / 3.2);
  assert.ok(near(b.plt, Math.cbrt((2 * p1 ** 3) / 12)));
});

test('IEC TR 61000-3-7 toplama yasası ve aşama 2 emisyon payı (elle hesap)', () => {
  assert.ok(near(aggregate([0.5, 0.5], 3), Math.cbrt(0.25)));
  assert.ok(near(aggregate([0.3, 0.4], 2), 0.5));
  assert.ok(near(aggregate([0.3, 0.4], 1), 0.7));
  assert.equal(aggregate([], 3), 0);
  // G = (0,9³ − 1·0,8³)^(1/3) = 0,217^(1/3) = 0,6009; E = G·(0,1)^(1/3) = 0,2789
  const r = emissionAllocation({ Lmv: 0.9, Lhv: 0.8, T: 1, alpha: 3, Si: 1, St: 10 });
  assert.ok(Math.abs(r.G - 0.6009) < 1e-4);
  assert.ok(Math.abs(r.E - 0.2789) < 1e-4);
  assert.equal(emissionAllocation({ Lmv: 0.5, Lhv: 0.8, T: 1 }).G, 0);
  assert.equal(PLAN_LEVELS.MV.pst, 0.9);
});

test('d parametreleri zaman serisinden; doğrusal ΔU', () => {
  // önce %100; t=0: %95, 0,2 s: %96, 0,4 s: %97, 0,6 s: %99, 1 s: %99,5 (son)
  const ser = { t: [0, 0.2, 0.4, 0.6, 1.0], U: [95, 96, 97, 99, 99.5] };
  const p = dParams(ser, { Uref: 100 });
  assert.ok(near(p.dmax, 5));
  assert.ok(near(p.dc, 0.5));
  // d > 3,3: ilk iki örnek (5, 4) → 0,4 s; üçüncü (3) değil
  assert.ok(near(p.tmax, 0.4));
  assert.ok(near(p.d0, 5));
  assert.equal(dParams({ t: [], U: [] }).dmax, null);
  // d ≈ (R·ΔP + X·ΔQ)/U²
  assert.ok(near(dFromPower({ dP: 10e3, dQ: 20e3, R: 0.01, X: 0.03, U: 400 }), (100 * (100 + 600)) / 160000));
});

test('etüt: sınır denetimi, toplam, bulgular, emisyon payı ve CSV', () => {
  const st = normalizeFlkSettings({ alpha: 3, limits: { pst: 0.6 }, plan: { on: true, level: 'MV', T: 1, Si: 1, St: 10 }, sources: [{ name: 'Kırıcı', d: 2.5, perHour: 30, dc: 4 }, { name: '', d: -1 }] });
  assert.equal(st.sources.length, 1);
  assert.equal(st.limits.pst, 0.6);
  assert.equal(st.limits.plt, FLK_LIMITS.plt);
  const R = runFlicker({ settings: st, rows: [{ name: 'Pompa (kalkış)', d: 3, perHour: 10, tmax: 0.8, dc: 0.4 }, ...st.sources] });
  assert.equal(R.rows.length, 2);
  const pm = R.rows[0];
  assert.ok(Math.abs(pm.pst - 0.6185) < 5e-4);
  assert.equal(pm.chk.pst, false, 'sınır 0,6');
  assert.equal(pm.chk.tmax, false, '0,8 s > 0,5 s');
  assert.equal(R.rows[1].chk.dc, false, 'dc %4 > %3,3');
  assert.ok(near(R.total.pst, aggregate(R.rows.map((r) => r.pst), 3)));
  assert.ok(R.issues.some((i) => i.code === 'flkPst'));
  assert.ok(R.issues.some((i) => i.code === 'flkTmax'));
  assert.ok(R.issues.some((i) => i.code === 'flkDc'));
  assert.ok(R.issues.some((i) => i.code === 'flkTotalPst'));
  assert.ok(R.plan && Math.abs(R.plan.Epst - 0.2789) < 1e-4);
  assert.ok(R.issues.some((i) => i.code === 'flkPlanPst'));
  assert.equal(R.ok, false);
  const csv = flickerCsv(R);
  assert.match(csv, /Pompa \(kalkış\)/);
  assert.match(csv, /Toplam/);
  // küçük değişim: uygun
  const ok = runFlicker({ rows: [{ name: 'x', d: 1, perHour: 2 }] });
  assert.equal(ok.ok, true);
  assert.equal(ok.issues.length, 0);
});
