// Bağımsız denetim: en yüklü faz düşümü, PEN, numarasız satır, yıldız-üçgen varsayılanı. Beklenen değerler elle hesaptır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject, panelStatus, panelCsv, rowStatus } from '../src/panel.js';
import { protectionCheck } from '../src/net/protection.js';
import { dimensionProject } from '../src/net/dimension.js';
import { buildNetModel } from '../src/net/model.js';
import { runDynamicStart } from '../src/net/motordyn.js';

const devre = (no, phase, P, o = {}) => ({ no, desc: 'Isıtıcı', kind: 'diger', phase, P, cos: 1, L: 0, S: 16, mat: 'Cu', cable: 'NYY 4x16', In: 0, curve: 'C', ...o });
const pano = (name, circuits, o = {}) => ({ ...newPanel(), name, ks: 1, x: 0, limit: 3, limitTotal: 5, Ze: 0.05, Ik3: 6, feeder: { cable: 'NYY 4x16', L: 50, S: 16, mat: 'Cu' }, circuits, ...o });
const near = (a, b, e = 0.02) => assert.ok(Math.abs(a - b) < e, `${a} ~ ${b}`);

test('ayrı fazlara yüklü iki kademe: Σ%e aynı fazın düşümlerini toplar, farklı fazlarınkini değil', () => {
  // kök: L1 10 kW + tali; tali: L2 3 kW. Direnç R = 50/(56·16) = 0,0558 Ω, U0 = 230,94 V, cos φ = 1
  const list = [pano('A', [devre('1', 'L1', 10)]), pano('B', [devre('1', 'L2', 3)], { parent: 'A' })];
  const res = computeProject(list), a = res.get('A'), b = res.get('B'), r = a.rows.find((x) => x.virtual), R = 50 / (56 * 16), U0 = 400 / Math.sqrt(3), pct = (v) => (100 * v) / U0;
  const I1 = 10000 / U0, I2 = 3000 / U0;
  // kök beslemede L1: R·(I1 + Re(In)), In = I1∠0 + I2∠−120 → Re = I1 − I2/2; L2: R·(I2 + I2 − I1/2). Talide L2: 2·R·I2
  const kL1 = pct(R * (2 * I1 - I2 / 2)), kL2 = pct(R * (2 * I2 - I1 / 2)), tL2 = pct(2 * R * I2);
  near(a.cumPh.L1, kL1, 0.06); near(a.cumPh.L2, kL2, 0.06);
  const beklenen = Math.max(kL1, kL2 + tL2, pct((R * (I1 + I2)) / 3) + pct((R * I2) / 3));
  near(r.cumMax, beklenen, 0.06); near(r.cumMax, b.cumFeedMax, 1e-6);
  assert.ok(r.cumMax < a.cumFeedMax + r.pct - 0.1, 'L1 düşümüne talinin L2 yükü eklenmez');
  const d = dimensionProject({ list }, { checkOnly: true }).rows.find((x) => x.virtual);
  near(d.criteria.c4.pctMax ?? d.criteria.c4.pct, r.pctMax ?? r.pct, 1e-6);
});

test('yükü eksik devre fazları dengeleyebilir: tali beslemede dengesizlik "uygun değil" demez, dengeli alt sınır der', () => {
  const F = { feeder: { cable: 'NYY 4x120', L: 375, S: 120, mat: 'Cu' } }; // R yine 0,0558 Ω, akım taşıma yeterli
  const kur = (P, eksik) => { const list = [pano('A', []), pano('B', [devre('1', 'L1', P, { S: 240, cable: 'NYY 4x240' }), ...(eksik ? [devre('2', 'L2', '')] : [])], { parent: 'A', ...F })]; return [list, computeProject(list).get('A').rows.find((x) => x.virtual)]; };
  const [L0, tam] = kur(16, false); assert.ok(tam.pctMax > 3 && tam.pct < 3); assert.equal(rowStatus(L0[0], tam), 'bad');
  const [L1, eks] = kur(16, true); assert.equal(eks.pctMax, undefined); assert.equal(rowStatus(L1[0], eks), 'unchecked');
  const [L2, cok] = kur(100, true); assert.ok(cok.pct > 3); assert.equal(rowStatus(L2[0], cok), 'bad'); // bilinen yük tek başına aşıyor: kesin
  assert.equal(dimensionProject({ list: L1 }, { checkOnly: true }).rows.find((x) => x.virtual).criteria.c4.status, 'unchecked');
});

test('CSV %e sütunu, yargının dayandığı en yüklü faz değerini yazar', () => {
  const list = [pano('A', []), pano('B', [devre('1', 'L1', 12)], { parent: 'A' })], r = computeProject(list).get('A').rows[0];
  const yaz = (v) => new RegExp(`(^|[;"])${v.toFixed(2).replace('.', '[.,]')}([;"]|$)`);
  const satir = panelCsv(list[0], list).split(/\r?\n/).find((x) => x.includes('→B'));
  assert.match(satir, yaz(r.pctMax)); assert.doesNotMatch(satir, yaz(r.pct));
});

test('PEN: PANO kök beslemede KURALDENETIM ile aynı sonucu verir; tek fazlı 3 damarda PEN yok', () => {
  const bak = (sys, feeder) => {
    const p = pano('A', [devre('1', 'L1', 1)], { sys, feeder: { L: 5, S: 16, mat: 'Cu', cable: '', ...feeder } });
    const k = protectionCheck({ list: [p] }, {}).filter((x) => x.code === 'PROT.TNC_PEN' && !x.refs.circuit).map((x) => x.severity === 'error');
    assert.deepEqual(panelStatus(p, computeProject([p]).get('A')).level.filter((x) => x.code === 'PROT.TNC_PEN').map((x) => x.bad), k, `${sys} ${feeder.cable}`);
    return k;
  };
  const cs = (cable, S, o) => bak('TN-C-S', { cable, S, ...o });
  assert.deepEqual(cs('NYY 4x6', 6), [true]); assert.deepEqual(cs('NYY 2x6', 6), [true]); assert.deepEqual(cs('NYY 3x10+6', 10), [true]);
  assert.deepEqual(cs('', 16), [false]); // PEN kesiti bilinmiyor: kontrol edilemedi
  for (const [c, S] of [['NYY 4x16', 16], ['NYY 2x10', 10], ['NYY 3x25+16', 25], ['NYM 3x6', 6], ['NYY 5x6', 6]]) assert.deepEqual(cs(c, S), [], c);
  assert.deepEqual(bak('TN-C', { cable: 'NYM 3x6', S: 6 }), [true]); // TN-C panoda ayrılmış PE yok
  for (const s of ['TN-S', 'TT', 'IT']) assert.deepEqual(bak(s, { cable: 'NYY 4x6', S: 6 }), []);
});

test('numarasız iki satır: BOYUTLANDIR seçicilikte her satır kendi anma akımıyla', () => {
  const p = pano('A', [devre('', 'L1', 1, { In: 10, cable: 'NYY 3x16' }), devre('', 'L2', 5, { In: 32, cable: 'NYY 3x16' })]);
  const D = dimensionProject({ list: [p] }, {}), s = D.selectivity.filter((x) => x.pano === 'A').map((x) => x.down);
  assert.match(s[0], /10/); assert.match(s[1], /32/);
});

test('yıldız-üçgen: varsayılan verili sıradan motor olağan hat düşümünde kalkar; yıldızda erken duran motor kalkmaz', () => {
  const git = (P, S, L, load) => {
    const p = pano('A', [devre('1', '3F', P, { desc: 'Motor', kind: 'motor', eta: 0.92, cos: 0.85, kst: 7, start: 'YD', L, S, cable: `NYY 4x${S}` }), devre('2', '3F', 60, { cos: 0.9, L: 5, S: 50, cable: 'NYY 4x50' })], { x: 0.08, feeder: { cable: 'NYY 4x120', L: 40, S: 120, mat: 'Cu' } });
    const M = buildNetModel({ project: { list: [p], source: { mode: 'trafo', SkQ: 250, Sr: 400, uk: 4, Pk: 4.6, Ur: 400, Un: 400 } }, net: null });
    return runDynamicStart({ M, settings: load ? { load } : {} }).results[0].sim.status;
  };
  assert.equal(git(22, 10, 60), 'ok'); assert.equal(git(30, 16, 60), 'ok');
  assert.equal(git(22, 10, 60, { type: 'const', t0: 1, tn: 1 }), 'noStart');
});
