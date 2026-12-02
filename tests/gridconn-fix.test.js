// GES / BESS bağlantı ön değerlendirmesi — inceleme düzeltmeleri (src/net/dergen.js) için gerileme testleri.
// Örnek tesis KURGUSALDIR (tests/gridconn-fixtures.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessDg, invSC, instPickup, phaseU } from '../src/net/dergen.js';
import { buildNetModel } from '../src/net/model.js';
import { plantModel, plantProject, plantNet } from './gridconn-fixtures.js';

const SQ3 = Math.sqrt(3);
const near = (a, b, rel = 1e-6) => Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b), 1e-12);
const codes = (A) => A.issues.map((i) => i.code);

test('AG şebeke S"kQ girilmemiş: bağlantı noktası yükselmesi 0 / uygun DEĞİL, hesaplanamadı + GEN.INPUT', () => {
  const project = plantProject({ trafo: false });
  project.source = { Ur: 400, c: 1.1 };
  const M = buildNetModel({ project, net: plantNet({ pv: 100, bess: 0 }) });
  const A = assessDg({ M });
  assert.equal(A.pcc.level, 'AG');
  assert.equal(A.pcc.rise, null);
  const du = A.checks.find((c) => c.id === 'TR.DU.AG');
  assert.equal(du.ok, null);
  assert.match(du.note, /hesaplanamadı/);
  assert.ok(A.issues.some((i) => i.code === 'GEN.INPUT' && /S"kQ/.test(i.text)));
  // S"k oranları ideal şebekeyle hesaplanmaz
  assert.equal(A.checks.find((c) => c.kind === 'scRatio')?.ok ?? null, null);
  // bara seçilirse yükselme yalnız kablo payı: hesaplanır ama iyimser uyarısı verilir
  const B = assessDg({ M, settings: { pcc: 'GES-P' } });
  assert.ok(B.pcc.rise > 0);
  assert.ok(B.issues.some((i) => i.code === 'GEN.INPUT' && i.severity === 'warning' && /iyimser/.test(i.text)));
  // S"kQ verilmişse bulgu yok ve yükselme hesaplanır
  const C = assessDg({ M: plantModel({ trafo: false }, { bess: 0 }).M });
  assert.ok(C.pcc.rise > 0);
  assert.ok(!C.issues.some((i) => i.code === 'GEN.INPUT' && /S"kQ/.test(i.text)));
});

test('ihracat sınırı ayarı kural satırından bağımsız denetlenir', () => {
  const { M } = plantModel({ trafo: true });
  const off = assessDg({ M, settings: { exportLimit: 10, regs: { 'TR.IHRACAT': { enabled: false } } } });
  assert.equal(off.export.limit, 10);
  assert.equal(off.export.ok, false);
  assert.equal(off.issues.filter((i) => i.code === 'GEN.EXPORT').length, 1);
  const custom = assessDg({ M, settings: { exportLimit: 10, customRegs: { checks: [{ id: 'X', kind: 'busUmax', value: 110 }] } } });
  assert.equal(custom.issues.filter((i) => i.code === 'GEN.EXPORT').length, 1);
  // satır etkinse tek bulgu (çift sayım yok); sınır yeterliyse bulgu yok
  const on = assessDg({ M, settings: { exportLimit: 10 } });
  assert.equal(on.issues.filter((i) => i.code === 'GEN.EXPORT').length, 1);
  const ok = assessDg({ M, settings: { exportLimit: 1e4, regs: { 'TR.IHRACAT': { enabled: false } } } });
  assert.equal(ok.export.ok, true);
  assert.ok(!codes(ok).includes('GEN.EXPORT'));
});

test('kurulu güç eşikleri Sr ile: cos φ / P düşürmek büyük eviriciyi geçirmez', () => {
  const { M } = plantModel({ trafo: true }, { pv: 15, bess: 0 });
  const A = assessDg({ M, settings: { sources: { PV1: { conn: 'L1', pf: 0.6 } } } });
  const c = A.checks.find((x) => x.id === 'TR.1F.MAX');
  assert.equal(c.actual, 15);
  assert.equal(c.ok, false);
  const B = assessDg({ M, settings: { sources: { PV1: { conn: 'L1', P: 5 } } } });
  assert.equal(B.checks.find((x) => x.id === 'TR.1F.MAX').ok, false);
  const lv = assessDg({ M, settings: { pccLevel: 'AG', sources: { PV1: { pf: 0.5 } }, regs: { 'TR.AG.MAX': { value: 10 } } } });
  const l = lv.checks.find((x) => x.id === 'TR.AG.MAX');
  assert.equal(l.actual, 15);
  assert.equal(l.ok, false);
});

test('tek faz evirici kısa devre katkısı Ir = Sr/U0; ağ katkısı arızalı faz akımıyla', () => {
  const src = { params: { Sr: 8, Ur: 230, Ilimit: 1.2 } };
  const s1 = invSC(src, { conn: 'L1' });
  assert.ok(near(s1.Ir, 8000 / 230));
  assert.ok(near(s1.Ilim, 1.2 * 8000 / 230));
  assert.equal(s1.single, true);
  const s400 = invSC({ params: { Sr: 8, Ur: 400 } }, { conn: 'L2' });
  assert.ok(near(s400.Ir, 8000 / (400 / SQ3)));
  assert.equal(phaseU(230), 230);
  assert.ok(near(phaseU(400), 400 / SQ3));
  // 3 faz davranışı değişmez
  assert.ok(near(invSC(src, { conn: '3F' }).Ir, 8000 / (SQ3 * 230)));
  const net = plantNet({ pv: 0, bess: 0 });
  net.sources = [{ id: 'PV2', kind: 'pv', name: 'FV-2', bus: 'GES-P', params: { Sr: 8, Ur: 230, Ilimit: 1.2 } }];
  const M = buildNetModel({ project: plantProject(), net });
  const A = assessDg({ M, settings: { sources: { PV2: { conn: 'L1' } } } });
  assert.ok(near(A.dg[0].Ir, 8000 / 230));
  const g = A.sc.buses.find((b) => b.id === 'P:GES-P');
  assert.ok(g.Ik3conv > 1.2 * 8000 / (SQ3 * 230) + 1, `${g.Ik3conv}`);
  assert.ok(g.Ik3conv <= A.dg[0].Ilim + 1e-6);
});

test('sempatik açma: Σ Ik anma akımının biraz üstünde (termik bölge) uyarı vermez; ani açma eşiği', () => {
  const { M } = plantModel({ trafo: true });
  const A = assessDg({ M });
  const p = A.protection.find((x) => x.id === 'B:ADP/→GES-P');
  assert.ok(p.sumIlim > p.In, 'Σ Ik > In');
  assert.equal(p.Ipick, 5 * 125); // eğri girilmemiş → C, 5·In
  assert.equal(p.risk, false);
  assert.ok(!codes(A).includes('GEN.SYMP'));
  assert.deepEqual(instPickup({ Ii: 150 }, 125).I, 150);
  assert.equal(instPickup({ curve: 'D' }, 100).I, 1000);
  assert.equal(instPickup({}, null).I, null);
});
