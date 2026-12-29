// Dış inceleme bulgusu 6: sınır, payda (IL) ya da planlama değeri yoksa "kontrol edilemedi"; her standart ayrı yargılanır.
// El hesabı (6 darbeli ideal, Ih = I1/h, saf X): Vh = I1·X/U1 her mertebede aynı; 5, 7, 11 … 49 → 16 mertebe, THDv = 4·Vh.
//   11 kV, 200 MVA: X = 0,605 Ω, U1 = 6351 V, 20 A → Vh %0,1905, THDv %0,762 (IEEE 519 %5; OG planlama %6,5)
//   110 kV, 1000 MVA: X = 12,1 Ω, U1 = 63509 V, 20 A → Vh %0,381, THDv %1,524 (IEEE 519 profili 69 kV'ta biter; YG planlama %3)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solveHarmonicFlow, evaluateHarm, normalizeHfSettings } from '../src/net/harmflow.js';
import { harmflowCsv, harmflowReport, busOk } from '../src/net/harmreport.js';
import { harmflowFindings } from '../src/rules/harmflow.js';
import { idealSpectrum } from '../src/harmonics.js';

function hesap(Un, Sk, I1, ayar = {}, fund = true) {
  const X = (Un * Un) / (Sk * 1e6);
  const hn = {
    f1: 50, hmax: 50, opts: { law: 'arith', skin: 'none', srcR: 'const', triplen: 'pos' }, nodes: [{ id: 'B', name: 'BARA', Un, kind: 'bus', on: true }], series: [],
    shunts: [{ id: 'S:Q', node: 'B', name: 'Şebeke', kind: 'source', srcKind: 'grid', R: 0, X, R0: 0, X0: X }],
    injections: [{ id: 'L', node: 'B', name: 'Yük', I1, phi1: 0, pct: idealSpectrum(6), ang: {} }], fund: fund ? [{ node: 'B', I1, ang: 0 }] : [], I1br: null, I1src: null, pcc: 'S:Q', issues: [],
  };
  const st = normalizeHfSettings(ayar), R = solveHarmonicFlow(hn), E = evaluateHarm(hn, R, st);
  return { settings: st, mode: null, orders: R.orders, risks: [], ...E };
}
const metin = (S) => { const o = []; const D = { heading: (x) => o.push(x), para: (x) => o.push(x), kv: (r) => r.forEach((x) => o.push(x.join('|'))), table: (_, r) => r.forEach((x) => o.push(x.join('|'))) }; harmflowReport(D, S); return o; };
const csv = (S) => harmflowCsv(S).split('\r\n')[1].split(';').slice(-2);
const kod = (S) => harmflowFindings(S).filter((f) => f.code === 'HFLOW.SINIR');

test('tam veri: OG barada iki yargı da uygun, bulgu yok', () => {
  const S = hesap(11000, 200, 20), b = S.buses[0];
  assert.ok(Math.abs(b.THDv - 0.762) < 1e-3, String(b.THDv));
  assert.deepEqual([busOk(b), b.okPlan], [true, true]); assert.deepEqual(csv(S), ['uygun', 'uygun']);
  assert.equal(S.pcc.tddOk, false, 'TDD = √Σ(100/h)² ≈ %29 > %20'); assert.deepEqual(kod(S), []);
});
test('110 kV: IEEE 519 sınırı yok → kontrol edilemedi; planlama ayrı yargı ve uygun', () => {
  const S = hesap(110000, 1000, 20), b = S.buses[0];
  assert.ok(Math.abs(b.THDv - 1.524) < 2e-3, String(b.THDv));
  assert.deepEqual([busOk(b), b.okPlan], [null, true]); assert.deepEqual(csv(S), ['kontrol edilemedi', 'uygun']);
  assert.ok(S.pcc.rows.every((r) => r.ok === null));
  const m = metin(S); assert.ok(m.some((x) => /^BARA\|.*\|kontrol edilemedi\|uygun$/.test(x))); assert.ok(m.includes('Bireysel akım aşımı|kontrol edilemedi')); assert.ok(m.some((x) => /^TDD\|.*kontrol edilemedi$/.test(x)));
  const f = kod(S); assert.equal(f.length, 2, 'gerilim ve akım ayrı'); assert.equal(new Set(f.map((x) => x.id)).size, 2); assert.ok(f.every((x) => x.severity === 'unchecked'));
});
test('boş planlama şablonu: planlama kontrol edilemedi, IEEE 519 yargısı kalır; dolu mertebedeki aşım aşımdır', () => {
  const S = hesap(11000, 200, 20, { iecProfile: 'tr-epdk-sablon' }), b = S.buses[0];
  assert.deepEqual([busOk(b), b.okPlan], [true, null]); assert.deepEqual(csv(S), ['uygun', 'kontrol edilemedi']);
  assert.equal(kod(S).length, 1); assert.match(kod(S)[0].message, /planlama seviyesi eksik: BARA/);
  const benim = { format: 'voltcad-harmonic-limits', id: 'benim', kind: 'iec61000-3-6', name: 'İşletmeci', source: 'yazı', levels: { MV: { thd: null, values: { 5: 0.1 }, rules: [] } } };
  const T = hesap(11000, 200, 20, { iecProfile: 'benim', userLimits: [benim] });
  assert.equal(T.buses[0].okPlan, false, 'Vh5 %0,19 > %0,1'); assert.deepEqual(csv(T), ['uygun', 'AŞIM']);
});
test('IL yok: akım satırları ve TDD kontrol edilemedi; AG barada planlama aranmaz', () => {
  const S = hesap(400, 20, 10, {}, false);
  assert.ok(!(S.pcc.IL > 0)); assert.ok(S.pcc.rows.length && S.pcc.rows.every((r) => r.ok === null)); assert.equal(S.pcc.tddOk, null);
  assert.deepEqual(csv(S), ['uygun', '—']); assert.ok(metin(S).includes('Bireysel akım aşımı|kontrol edilemedi'));
  assert.equal(kod(S).length, 1); assert.match(kod(S)[0].message, /IL/);
});
