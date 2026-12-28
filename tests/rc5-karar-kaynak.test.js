// rc5 denemesi (karar): kaynak verisi girilmemişken HARMONIKAG ✓ ve "Sk 1.600.000 MVA", KISADEVRE "∞" yazıyordu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, openTab } from './_diyalog.js';
import { newPanel, exampleCircuits } from '../src/panel.js';
import { computeHarmFlow } from '../src/ext/harmflow.js';
import { busOk, harmflowReport } from '../src/net/harmreport.js';
import { scDialog, computeSc } from '../src/ext/sc2.js';
import { scCsv } from '../src/net/shortcircuit.js';

const pn = () => ({ ...newPanel(), feeder: { ...newPanel().feeder, L: 0 }, circuits: exampleCircuits() });
const withSpec = (H) => { H.project().ext = { harmflow: { byKind: { motor: '6p', priz: '6p', aydinlatma: '6p', diger: '6p' }, useLf: false } }; };
const run = (source) => { const H = setup([pn()]); H.project().source = source; withSpec(H); return computeHarmFlow({ scan: false }).S; };

test('HARMONIKAG: kaynak verisi yoksa Sk / Isc yok, hiçbir yargı "uygun" değil', async () => {
  const S = run(null);
  assert.ok(S.pcc.ground); for (const k of ['Sk', 'Isc', 'ratio', 'cls', 'tddOk']) assert.equal(S.pcc[k], null, k);
  assert.ok(S.pcc.rows.length); for (const r of S.pcc.rows) assert.equal(r.ok, null);
  assert.ok(S.buses.length); for (const b of S.buses) assert.notEqual(busOk(b), true, b.name);
  assert.ok(S.issues.some((i) => i.severity === 'unchecked' && /kaynak verisi yok/.test(i.text)));
  const out = []; const D = new Proxy({}, { get: () => (...a) => { out.push(JSON.stringify(a)); } });
  harmflowReport(D, S); assert.match(out.join(' '), /kaynak verisi yok/); assert.doesNotMatch(out.join(' '), /"uygun"|"yok"/);
  const el = await openTab('harmflow'); assert.match(el.textContent, /kaynak verisi yok/); assert.doesNotMatch(el.textContent, /✓|1\.600\.000/);
});

test('HARMONIKAG: kaynak verisi varken yargı sürer', () => {
  const S = run({ SkQ: 250, Sr: 400, uk: 4, Pk: 4.6, Ur: 400 });
  assert.ok(S.pcc.Sk > 0 && S.pcc.Isc > 0); assert.ok(S.buses.some((b) => busOk(b) === true));
});

test('KISADEVRE: "∞" yerine "kaynak verisi yok", bulgu denetlenemedi', async () => {
  const H = setup([pn()]); const { M, R } = computeSc();
  assert.ok(R.buses.some((b) => b.infinite));
  assert.equal(R.issues.find((i) => i.code === 'infiniteSource').severity, 'unchecked'); assert.ok(R.counts.unchecked >= 1);
  const csv = scCsv(M, R); assert.match(csv, /kaynak verisi yok/); assert.doesNotMatch(csv, /∞/);
  const el = await openTab('sc2'); assert.match(el.textContent, /kaynak verisi yok/); assert.match(el.textContent, /kontrol edilemedi/); assert.doesNotMatch(el.textContent, /∞/);
  for (const v of ['buses', 'circuits']) { const f = await openDialog(H, () => scDialog(v)); assert.match(f.textContent, /kaynak verisi yok/, v); assert.doesNotMatch(f.textContent, /∞/, v); }
});
