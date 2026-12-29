// Dış inceleme bulgusu 9: dengesiz akış, elektrikçe ayrı her adayı kendi kaynağıyla çözer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNetModel, normalizeNet } from '../src/net/model.js';
import { runUnbalanced } from '../src/net/unbalrun.js';
import { solveIslands, solveUnbalanced, summarizeUnbal } from '../src/net/unbal.js';
import { newPanel } from '../src/panel.js';

const mot = (P) => ({ no: '1', desc: 'Motor', kind: 'motor', phase: '3F', P, eta: 0.89, cos: 0.85, kst: 7, L: 10, S: 6, cable: 'NYY 4x6', curve: 'D', In: 16 });
const pan = (name, c, parent = '') => ({ ...newPanel(), name, parent, U: 400, U1: 230, ks: 1, circuits: c, feeder: { cable: 'NYY 4x50', L: 1, S: 50, mat: 'Cu' } });
const model = (list, bus) => buildNetModel({ project: { list, source: { SkQ: 500, Sr: 630, uk: 6, Pk: 6, Ur: 400 } }, net: normalizeNet({ sources: [{ id: 'G1', kind: 'gen', name: 'G1', bus, params: { Sr: 50, xd2: 12, cosr: 0.8 } }] }) });
const mode = (sw) => ({ id: 'j', name: 'Jeneratör', kind: 'backup', sw: { 'Q:G1': 'closed', ...sw } });
const near = (a, b, r = 1e-6) => assert.ok(Math.abs(a / b - 1) < r, `${a} ~ ${b}`);
const nosuz = (U) => U.issues.every((i) => i.code !== 'multiSource');

test('jeneratör modu: ayrılmış trafo ilk kaynak olsa da yükü besleyen jeneratör adası çözülür', () => {
  const U = runUnbalanced({ M: model([pan('A', [mot(5.5)])], 'A'), mode: mode({ 'M:A': 'open' }), compare: true });
  near(U.totals.Pload, 5.5 / 0.89, 1e-9); // 6,1798 kW
  assert.equal(U.S.loads.get('C:A/1').energized, true); assert.ok(nosuz(U)); assert.equal(U.converged, true); assert.equal(U.R.converged, true);
  assert.ok(U.compare.maxDiffPu < 1e-8, 'yük akışıyla aynı'); assert.equal(U.net.sources.length, 2);
});

test('iki yüklü ada: ikisi de çözülür, toplam = ada toplamı; uç gerilimi elle ikinci derece denklemden', () => {
  const M = model([pan('A', [mot(5.5)]), pan('B', [mot(8.9)], 'A')], 'B');
  const U = runUnbalanced({ M, mode: mode({ 'M:B': 'open' }), compare: true });
  assert.ok(nosuz(U)); near(U.totals.Pload, 5.5 / 0.89 + 10, 1e-9); near(U.totals.Psrc, U.totals.Pload + U.totals.Ploss, 1e-9);
  for (const k of ['P:A', 'P:B', 'C:A/1', 'C:B/1']) assert.equal(U.S.nodes.get(k).energized, true, k);
  // B: ideal jeneratör 400/√3 V, 10 kW, cos φ 0,85, kablo Z → U⁴ + (2(PR+QX) − E²)U² + |S|²|Z|² = 0 (faz başına)
  const Z = U.net.branches.find((b) => b.id === 'B:B/1').Z4[0][0], E = 400 / Math.sqrt(3), P = 1e4 / 3, Q = P * Math.tan(Math.acos(0.85));
  const b = 2 * (P * Z.re + Q * Z.im) - E * E, c = (P * P + Q * Q) * (Z.re ** 2 + Z.im ** 2);
  near(U.S.nodes.get('C:B/1').mag[0], Math.sqrt((-b + Math.sqrt(b * b - 4 * c)) / 2), 1e-7);
  assert.ok(U.compare.maxDiffPu < 1e-8);
});

test('aynı adada iki kaynak hâlâ hata verir; kaynaksız ada enerjisiz kalır', () => {
  const M = model([pan('A', [mot(5.5)]), pan('B', [mot(8.9)], 'A')], 'B');
  assert.equal(runUnbalanced({ M, mode: mode({}) }).issues.find((i) => i.code === 'multiSource').severity, 'error');
  const U = runUnbalanced({ M, mode: mode({ 'Q:G1': 'open', 'M:B': 'open' }) });
  assert.equal(U.S.loads.get('C:B/1').energized, false); near(U.totals.Pload, 5.5 / 0.89, 1e-9);
});

test('tek kaynakta ada çözümü doğrudan çözümle bit bit aynı', () => {
  const net = runUnbalanced({ M: model([pan('A', [mot(5.5), { no: '2', kind: 'aydinlatma', phase: 'L2', P: 1.2, cos: 0.95, L: 25, S: 2.5 }])], 'A') }).net;
  const tek = { ...net, sources: [{ node: net.source.node }] }, a = solveIslands(tek, [net.source]), b = summarizeUnbal(solveUnbalanced(tek));
  assert.deepEqual(a.S, b); assert.ok(b.totals.Pload > 7);
});
