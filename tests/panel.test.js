import { test } from 'node:test';
import assert from 'node:assert';
import { computePanel, balancePhases, examplePanel, panelEntities } from '../src/panel.js';
import { CadDocument } from '../src/document.js';

test('pano: devre akımları ve sigorta önerisi', () => {
  const pn = examplePanel();
  const r = computePanel(pn);
  const motor = r.rows.find((x) => x.phase === '3F');
  // motor: P mil gücü, Pel = P/η (η = 0,89)
  assert.ok(Math.abs(motor.I - 5500 / 0.89 / (Math.sqrt(3) * 400 * 0.85)) < 1e-9);
  assert.equal(motor.sug, 13);
  assert.ok(motor.motor.ok); // D13: 10·13 = 130 A ≥ 1,2·7·10,49 A
  const priz = r.rows[1];
  assert.ok(Math.abs(priz.I - 2000 / (230 * 0.9)) < 1e-9);
  assert.equal(priz.sug, 10);
  const Pk = 0.8 + 2 + 2.5 + 5.5 / 0.89;
  assert.ok(Math.abs(r.Pk - Pk) < 1e-9 && Math.abs(r.Pt - Pk * 0.7) < 1e-9);
});

test('pano: faz dengeleme', () => {
  const pn = examplePanel();
  pn.circuits = [3, 3, 2, 2, 1, 1].map((P, i) => ({ no: String(i + 1), desc: 'x', phase: 'L1', P, cos: 1, L: 10, S: 2.5, cable: '', curve: 'B' }));
  balancePhases(pn);
  const r = computePanel(pn);
  assert.deepStrictEqual(Object.values(r.phases).map((v) => Math.round(v)), [4, 4, 4]);
  assert.equal(Math.round(r.unbalance), 0);
});

test('pano: tek hat varlıkları üretilir', () => {
  const doc = new CadDocument();
  const { entities } = panelEntities(doc, examplePanel(), [0, 0], 2.5);
  assert.ok(entities.filter((e) => e.type === 'INSERT').length >= 5);
  assert.ok(entities.some((e) => e.type === 'TEXT' && /ANA ŞALTER/.test(e.text)));
  assert.ok(doc.blocks.has('VC_MCB') && doc.blocks.has('VC_KAK'));
});

test('çok panolu proje: tali pano talebi üst panoya yansır, Σ%e birikir', async () => {
  const { examplePanel, computeProject, computePanel } = await import('../src/panel.js');
  const ana = examplePanel(); ana.name = 'ADP'; ana.feeder = { cable: 'NYY 4x50+25', L: 40, S: 50, mat: 'Cu' };
  const tp = examplePanel(); tp.name = 'TP-1'; tp.parent = 'ADP'; tp.feeder = { cable: 'NYY 5x10', L: 30, S: 10, mat: 'Cu' };
  const m = computeProject([ana, tp]);
  const rt = m.get('TP-1'), ra = m.get('ADP');
  const v = ra.rows.find((r) => r.virtual);
  assert.ok(v && v.no === '→TP-1');
  assert.ok(Math.abs(v.P - rt.Pt) < 1e-3);
  // ADP kurulu gücü = kendi devreleri + TP-1 talebi
  const alone = computePanel(ana);
  assert.ok(Math.abs(ra.Pk - (alone.Pk + rt.Pt)) < 1e-3);
  assert.ok(Math.abs(rt.cumFeed - (ra.cumFeed + rt.feed.pct)) < 1e-12);
  const row = rt.rows[0];
  assert.ok(Math.abs(row.cum - (rt.cumFeed + row.pct)) < 1e-12);
  // döngü algılanır
  ana.parent = 'TP-1';
  assert.throws(() => computeProject([ana, tp]), /döngü/);
});

test('tali panoda Ze üst panodan türetilir', async () => {
  const { examplePanel, computeProject } = await import('../src/panel.js');
  const ana = examplePanel(); ana.name = 'ADP'; ana.Ze = 0.2;
  const tp = examplePanel(); tp.name = 'TP-1'; tp.parent = 'ADP'; tp.feeder = { cable: 'NYY 5x10', L: 30, S: 10, mat: 'Cu' };
  const r = computeProject([ana, tp]).get('TP-1');
  // 0,2 + |2·1,2·30/(56·10) + j·2·0,08·30/1000| = 0,2 + |0,128571 + j0,0048| (reaktans dahil)
  assert.ok(r.zeDerived && Math.abs(r.Ze - (0.2 + Math.hypot(2 * 1.2 * 30 / 560, 0.0048))) < 1e-9, String(r.Ze));
  assert.ok(r.rows[0].loop && Math.abs(r.rows[0].loop.Zs - (r.Ze + Math.hypot(2 * 1.2 * 25 / (56 * 1.5), 0.004))) < 1e-9);
  tp.feeder.Spe = 6;
  const r2 = computeProject([ana, tp]).get('TP-1');
  assert.ok(Math.abs(r2.Ze - (0.2 + Math.hypot(1.2 * 30 / 560 + 1.2 * 30 / 336, 0.0048))) < 1e-9);
});
