// Dış inceleme bulgusu 13: trafo yaşlanması — adım bütün zaman sabitlerinden; çözülemeyen çevrim "kontrol edilemedi".
// Beklenen değerler saatlik basamakta diferansiyel denklemlerin tam (üstel) çözümünden, bu dosyada hesaplanır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulateCycle, maxProfileScale, SAMPLE_PROFILE } from '../src/net/txaging.js';
import { agingFindings, setTxInputResolver } from '../src/rules/mvcable.js';

const profile = SAMPLE_PROFILE.slice(); profile[23] = 0.63;
const giris = (p = {}, o = {}) => ({ profile, ambient: 20, params: { cooling: 'ONAN', R: 5, dThetaOr: 60, H: 1.1, gr: 20, ...p }, Dt: 1, ...o });
/** ONAN (Tablo 5): x 0,8 y 1,3 k11 0,5 k21 2 k22 2 τo 210 τw 10; saat içinde üstel yaklaşım, 200 gün tekrar, son gün dakikalık tepe */
function tam({ k11 = 0.5, k21 = 2, k22 = 2, tauO = 210, tauW = 10 } = {}) {
  let o = 60, a = 0, b = 0, max = -Infinity;
  for (let g = 0; g < 200; g++) for (const K of profile) {
    const uo = ((1 + 5 * K * K) / 6) ** 0.8 * 60, G = 22 * K ** 1.3, o0 = o, a0 = a, b0 = b;
    const son = (t) => [uo + (o0 - uo) * Math.exp(-t / (k11 * tauO)), k21 * G + (a0 - k21 * G) * Math.exp(-t / (k22 * tauW)), (k21 - 1) * G + (b0 - (k21 - 1) * G) * Math.exp((-t * k22) / tauO)];
    if (g === 199) for (let t = 1; t <= 60; t++) { const [x, y, z] = son(t); max = Math.max(max, 20 + x + y - z); }
    [o, a, b] = son(60);
  }
  return max;
}
test('sıcak nokta tam çözümle aynı: tablo değerleri ve kısa zaman sabitleri', () => {
  for (const p of [{}, { k22: 0.3 }, { k22: 0.05 }, { tauO: 1 }, { tauW: 0.5 }]) {
    const r = simulateCycle(giris(p)); assert.equal(r.ok, true, JSON.stringify(p));
    assert.ok(Math.abs(r.maxThetaH - tam(p)) < 0.6, `${JSON.stringify(p)}: ${r.maxThetaH} ~ ${tam(p)}`);
    assert.equal(Number.isInteger(1440 / r.Dt), true);
  }
  assert.equal(simulateCycle(giris()).Dt, 1, 'olağan trafoda adım değişmez');
});
test('çözülemeyen girdi: yargı yok, neden yazılır; süre sınırlı', () => {
  const t0 = Date.now();
  for (const p of [{ k22: 0.01 }, { k22: 1e-9 }, { tauO: 0.01 }, { tauW: 0.001 }, { k11: 1e-6 }]) {
    const r = simulateCycle(giris(p));
    assert.equal(r.ok, false, JSON.stringify(p)); assert.equal(r.unsolved, true); assert.equal(r.checks, undefined); assert.equal(r.ok2, undefined);
    assert.match(r.errors[0], /kontrol edilemedi: .+/); assert.equal(maxProfileScale(giris(p)), null);
  }
  const g = simulateCycle(giris({}, { maxDays: 1 })); assert.equal(g.ok, false); assert.match(g.errors[0], /1 günde periyodik kalıcı duruma ulaşmadı/);
  assert.ok(Date.now() - t0 < 5000);
});
test('kural denetimi: çözülemeyen etüt "kontrol edilemedi", yanlış ihlal yok', () => {
  const geri = setTxInputResolver((tx) => tx.input);
  try {
    const f = agingFindings({ tx: { enabled: true, input: giris({ k22: 0.01 }) } });
    assert.deepEqual(f.map((x) => x.severity), ['unchecked']); assert.match(f[0].message, /kontrol edilemedi/);
  } finally { geri(); }
});
