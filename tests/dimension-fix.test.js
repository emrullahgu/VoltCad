// Boyutlandırma motoru (2c-8) inceleme düzeltmeleri — regresyon testleri.
// src/net/protection.js (yük türü kestirimi), src/net/dimension.js (döngü reaktansı, arama başarımı, madde numaraları,
// standart dışı kesit), src/boq.js / src/boqcost.js / src/net/model.js (paralel kablo sayısı n)
import { test } from 'node:test';
import assert from 'node:assert';
import { newPanel, computeProject } from '../src/panel.js';
import { dimensionProject, applyDimension, kValues, loopImpedance } from '../src/net/dimension.js';
import { loadTypeOf, requiredRcdType, protectionCheck } from '../src/net/protection.js';
import { projectBoq } from '../src/boq.js';
import { costQuantities } from '../src/boqcost.js';
import { buildNetModel } from '../src/net/model.js';
import { budget } from './_env.js';

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≈ ${b}`);
function panel(c, o = {}) {
  const pn = newPanel();
  Object.assign(pn, { name: 'ADP', ks: 1, method: 'C', ambient: 30, group: 1, supply: 'trafo', Ze: 0.2, Ik3: '', feeder: { cable: 'NYY 5x16', L: 0, S: 16, mat: 'Cu' }, ...o });
  pn.circuits = [{ no: '1', desc: 'Yük', kind: 'diger', phase: '3F', P: 10, cos: 0.9, L: 10, cable: 'NYY 5x1,5', S: 1.5, curve: 'C', In: 0, rcd: false, ...c }];
  return pn;
}
const run = (list, settings = {}, extra = {}) => dimensionProject({ list, source: null }, { settings, ...extra });
const row0 = (R) => R.rows.find((r) => !r.virtual);

test('düzeltme: yük türü — Türkçe "ev" (konut) EV şarjı, "LED sürücü" frekans çevirici sayılmaz', () => {
  assert.equal(loadTypeOf({ desc: 'Ev aydınlatma', kind: 'aydinlatma' }), 'electronic');
  assert.equal(loadTypeOf({ desc: 'Ev priz', kind: 'priz' }), 'electronic');
  assert.equal(loadTypeOf({ desc: 'EV PRİZ', kind: 'priz' }), 'electronic'); // tümü büyük harf: konut anlamı olabilir
  assert.equal(loadTypeOf({ desc: 'LED sürücülü aydınlatma', kind: 'aydinlatma' }), 'electronic');
  assert.equal(loadTypeOf({ desc: 'Ev' }), 'general');
  // gerçek durumlar korunur
  assert.equal(loadTypeOf({ desc: 'Otopark EV-1' }), 'ev');
  assert.equal(loadTypeOf({ desc: 'EV şarj' }), 'ev');
  assert.equal(loadTypeOf({ desc: 'Wallbox' }), 'ev');
  assert.equal(loadTypeOf({ desc: 'Pompa motor sürücüsü' }), 'vfd');
  assert.equal(loadTypeOf({ desc: 'Fan frekans çevirici' }), 'vfd');
  assert.equal(requiredRcdType({ desc: 'LED sürücülü aydınlatma', kind: 'aydinlatma', phase: 'L1' }).type, 'A');
  // inceleme yeniden üretimi: A tipi KAK ile PROT.RCDTYPE hatası çıkmamalı
  const pn = newPanel();
  Object.assign(pn, { name: 'ADP', sys: 'TN-S', mainRcd: '' });
  pn.circuits = [
    { no: '1', desc: 'Ev priz', kind: 'priz', phase: 'L1', P: 2, rcd: true, rcdType: 'A' },
    { no: '2', desc: 'LED sürücülü aydınlatma', kind: 'aydinlatma', phase: 'L1', P: 1, rcd: true, rcdType: 'A' },
  ];
  const F = protectionCheck({ list: [pn], source: null });
  assert.ok(!F.some((f) => f.code === 'PROT.RCDTYPE'), JSON.stringify(F.filter((f) => f.code === 'PROT.RCDTYPE')));
});

test('düzeltme: Ik1 min kablo döngü reaktansını içerir (|Zb| + |Rk + jXk|)', () => {
  const z = loopImpedance({ L: 250, S: 120, Spe: 120, n: 2, loopC: 1.2, x: 0.08 });
  near(z.Rc, (1.2 * 250) / (56 * 120 * 2) * 2);
  near(z.Xc, (2 * 0.08 * 250) / 1000 / 2); // 0,02 Ω
  near(z.Zc, Math.hypot(z.Rc, z.Xc));
  // inceleme yeniden üretimi: 2×120 mm², TM 315 A, 250 m — R ile 3380 A ≥ Ia(5 s) ≈ 3274 A, X ile < Ia → YETERSİZ
  const lock = panel({ P: 200, L: 250, In: 315, method: 'E', cable: 'NYY 5x120 (2 paralel)', S: 120, n: 2, sizeLock: true }, { Ze: 0.02, x: 0.08, method: 'E' });
  const r = row0(run([lock]));
  near(r.criteria.c3.Ik1, (0.95 * 230) / (0.02 + z.Zc), 1e-9);
  assert.ok(r.criteria.c3.Ik1 < r.Ia, `${r.criteria.c3.Ik1} < ${r.Ia}`);
  assert.equal(r.criteria.c3.status, 'bad');
  assert.ok(r.criteria.c3.lines.some((l) => /X = 2·x·L\/n = 0,02 Ω/.test(l)));
  // motor 2×120'yi seçmez: otomatik kesmeyi sağlayan daha büyük kesit
  const free = panel({ P: 200, L: 250, In: 315, method: 'E', cable: 'NYY 5x16', S: 16 }, { Ze: 0.02, x: 0.08, method: 'E' });
  const rf = row0(run([free]));
  assert.ok(rf.to.S * rf.to.n > 240, JSON.stringify(rf.to));
  assert.equal(rf.criteria.c3.status, 'ok');
  // IT ikinci arıza döngüsü de reaktanslı
  const it = panel({ phase: '3F', P: 2, L: 20, S: 2.5, cable: 'NYY 5x2,5', curve: 'B', In: 16 }, { sys: 'IT', Ze: 0.5 });
  near(row0(run([it])).criteria.c3.Zs, 0.5 + loopImpedance({ L: 20, S: 2.5, x: 0.08 }).Zc, 1e-9);
});

test('düzeltme: madde numaraları — ayrı PE k Tablo A.54.1, TT aşırı akım cihazı 411.5.4', () => {
  assert.equal(kValues({ ins: 'XLPE', peSeparate: true }).peBasis, 'Tablo A.54.1 (ayrı PE)');
  assert.equal(kValues({ ins: 'XLPE', peSeparate: true }).kpe, 176);
  const tt = row0(run([panel({ phase: 'L1', P: 1, cos: 1, L: 10, S: 2.5, cable: 'NYM 3x2,5', curve: 'B', In: 16 }, { sys: 'TT', Ze: 0.3 })]));
  const ln = tt.criteria.c3.lines.find((l) => /Ik1 min [≥<] Ia/.test(l));
  assert.ok(ln && ln.includes('411.5.4') && !ln.includes('411.4.4'), ln);
  const tn = row0(run([panel({ phase: 'L1', P: 1, cos: 1, L: 10, S: 2.5, cable: 'NYM 3x2,5', curve: 'B', In: 16 })]));
  assert.ok(tn.criteria.c3.lines.some((l) => /Ik1 min [≥<] Ia/.test(l) && l.includes('411.4.4')));
});

test('düzeltme: standart dizide olmayan kesit (S = 1) boyutlandırılır', () => {
  const pn = panel({ S: 1, P: 10, phase: '3F', cable: 'NYY 5x1' });
  const R = run([pn]);
  const r = row0(R);
  assert.ok(r.to.S >= 1.5 && [1.5, 2.5, 4, 6].includes(r.to.S), JSON.stringify(r.to));
  assert.equal(r.criteria.c1.status, 'ok');
  const ch = R.changes.find((c) => c.no === '1');
  assert.ok(ch && ch.from.S === 1 && ch.to.S === r.to.S);
  applyDimension({ list: [pn], source: null }, R);
  assert.equal(pn.circuits[0].S, r.to.S);
  // kilitli satır yine yalnız denetlenir
  const lk = row0(run([panel({ S: 1, P: 10, sizeLock: true })]));
  assert.equal(lk.to.S, 1);
  assert.ok(lk.notes.some((n) => /standart dizide değil/.test(n)));
});

/** n panolu proje; bad: kök besleme hattı alt panolarda Σ%e sınırını baştan aşar */
function bigProject(bad, panels = 5, circuits = 16) {
  const list = [];
  for (let i = 0; i < panels; i++) {
    const pn = newPanel();
    Object.assign(pn, { name: i ? `TP${i}` : 'ADP', ks: 1, method: 'C', ambient: 30, group: 1, supply: 'trafo', Ze: i ? '' : 0.05, Ik3: '' });
    if (i) pn.parent = 'ADP';
    pn.feeder = i ? { cable: 'NYY 5x35', L: 20, S: 35, mat: 'Cu' } : { cable: 'NYY 5x16', L: bad ? 200 : 0, S: 16, mat: 'Cu' };
    pn.circuits = [];
    for (let k = 0; k < circuits; k++) pn.circuits.push({ no: String(k + 1), desc: 'Yük', kind: k % 3 ? 'priz' : 'aydinlatma', phase: k % 2 ? '3F' : 'L1', P: 2, cos: 0.9, L: 20 + k, cable: 'NYM 3x1,5', S: 1.5, curve: 'C', In: 0, rcd: false });
    list.push(pn);
  }
  return { list, source: null };
}

test('düzeltme: sağlanamayan ölçütte arama kısa kesilir; yalnız denetimde seçicilik hesaplanmaz', () => {
  const time = (P, o) => { const t = performance.now(); const R = dimensionProject(P, o); return { R, ms: performance.now() - t }; };
  time(bigProject(false, 2, 4), {}); // ısınma
  const good = time(bigProject(false), {});
  const bad = time(bigProject(true), {});
  // Σ%e baştan aşılmış: alt pano devreleri "kısmi" (gerilim düşümü sağlanamaz) — sonuç aynı mantıkla üretilir
  const sub = bad.R.rows.filter((r) => r.pano !== 'ADP' && !r.virtual);
  assert.ok(sub.length > 0 && sub.every((r) => r.criteria.c4.status === 'bad'));
  assert.ok(sub.every((r) => r.mode === 'partial' || r.mode === 'kept'));
  assert.ok(sub.every((r) => r.criteria.c1.status === 'ok'));
  // önceki sürümde ≈ 8 kat sürüyordu (tüm adaylar + ek geçişler); artık olağan çalışmayla aynı mertebede
  assert.ok(bad.ms < good.ms * 4 + budget(1500), `sağlanamayan ${Math.round(bad.ms)} ms, olağan ${Math.round(good.ms)} ms`);
  // yalnız denetim (kural paketi her işlemde çalıştırır): seçicilik özeti boş, normal çalışmada dolu
  assert.equal(dimensionProject(bigProject(false, 2, 4), { checkOnly: true }).selectivity.length, 0);
  assert.ok(dimensionProject(bigProject(false, 2, 4), {}).selectivity.length > 0);
});

test('düzeltme: paralel kablo sayısı n metraj, maliyet ve ağ modelinde', () => {
  const pn = panel({ P: 300, L: 20, cable: 'NYY 5x95', S: 95 }, { Ze: 0.01 });
  const P = { list: [pn], source: null };
  applyDimension(P, run([pn]));
  assert.equal(pn.circuits[0].n, 2);
  assert.equal(pn.circuits[0].cable, 'NYY 5x185 (2 paralel)');
  const boq = projectBoq(P.list, null);
  const row = boq.rows.find((r) => r.item === 'NYY 5x185 (2 paralel)');
  assert.equal(row.qty, 40);
  // besleme hattı
  const sub = panel({ P: 1, L: 5 }, { name: 'TP', parent: 'ADP', Ze: '' });
  sub.feeder = { cable: 'NYY 5x150 (3 paralel)', L: 12, S: 150, n: 3, mat: 'Cu' };
  const q = projectBoq([pn, sub], null);
  assert.equal(q.rows.find((r) => r.item === 'NYY 5x150 (3 paralel)').qty, 36);
  const c = costQuantities([pn, sub], null, null, { linear: false });
  assert.equal(c.rows.find((r) => r.item === 'NYY 5x185 (2 paralel)').qty, 40);
  assert.equal(c.rows.find((r) => r.item === 'NYY 5x150 (3 paralel)').qty, 36);
  // n yoksa önceki davranış (L)
  assert.equal(projectBoq([panel({ L: 17, cable: 'NYY 5x4' })], null).rows.find((r) => r.item === 'NYY 5x4').qty, 17);
  // ağ modeli: devre dalı n'i taşır
  const M = buildNetModel({ project: { list: [pn], source: null } });
  const br = [...M.branches.values()].find((b) => b.kind === 'circuit');
  assert.ok(br, 'devre dalı');
  assert.equal(br.cable.n, 2);
  assert.equal(computeProject([pn], null).get('ADP').rows[0].IzC > 0, true);
});
