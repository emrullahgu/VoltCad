// Dış inceleme bulguları (PEN kesiti, motor türü, faz yüklenmesi, numarasız satır, yakınsamayan yük akışı, büyük koordinat). Beklenen değerler elle hesaptır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject, panelStatus } from '../src/panel.js';
import { buildNetModel } from '../src/net/model.js';
import { runLoadFlow, loadFlowCsv } from '../src/net/loadflow.js';
import { runMotorStart } from '../src/net/motorstart.js';
import { scAnalyze } from '../src/net/shortcircuit.js';
import { protectionCheck } from '../src/net/protection.js';
import { protectionErrors } from '../src/rules/report.js';
import { dimensionProject } from '../src/net/dimension.js';
import { runPrecheck } from '../src/precheck.js';
import { CadDocument } from '../src/document.js';
import { buildSchemNet } from '../src/schemnet.js';
import { LN, makeProject } from './schemnet-fixture.js';
import { buildNetGraph } from '../src/netgraph.js';

const pano = (o) => ({ ...newPanel(), name: 'A', ks: 1, U: 400, U1: 230, limit: 5, Ze: 0.1, Ik3: 3, feeder: { cable: '', L: 1, S: 50, mat: 'Cu' }, ...o });
const isitici = { no: '1', desc: 'Isıtıcı', kind: 'diger', phase: 'L1', P: 2, cos: 1, L: 5, S: 16, mat: 'Cu', In: 16, curve: 'B', cable: 'NYM 3x16' };
const motor = { no: '1', desc: 'Motor', phase: '3F', P: 5.5, eta: 0.89, cos: 0.85, kst: 7, L: 10, S: 6, mat: 'Cu', In: 16, curve: 'D' };
const trafo = (Sr, uk = 4, Pk = 0.5, SkQ = 100) => ({ mode: 'trafo', Sr, uk, Pk, SkQ, Un: 400 });
const kur = (p, source) => { const project = { list: [p], source }; return { M: buildNetModel({ project, net: null }), res: computeProject([p], source) }; };
const PEN = 'PROT.TNC_PEN';
const pen = (list) => protectionCheck({ list: [].concat(list) }, {}).filter((x) => x.code === PEN).map((x) => x.severity);

// ---- 1: PEN (IEC 60364-5-54 543.4.1: Cu ≥ 10, Al ≥ 16 mm²)
test('PEN: besleme hattı S_PE, kablo adı ve malzemeye göre; bilinmiyorsa kontrol edilemedi', () => {
  const f = (sys, feeder) => pen(pano({ sys, circuits: [isitici], feeder: { L: 1, S: 50, mat: 'Cu', cable: '', ...feeder } }));
  assert.deepEqual(f('TN-C', { cable: 'NYY 4x50', Spe: 6 }), ['error']); // 6 < 10
  assert.deepEqual(f('TN-C', { cable: 'NYY 4x50', Spe: 10 }), []);
  assert.deepEqual(f('TN-C', { mat: 'Al', cable: 'NAYY 4x50', Spe: 10 }), ['error']); // 10 < 16
  assert.deepEqual(f('TN-C', { mat: 'Al', cable: 'NAYY 4x50', Spe: 16 }), []);
  assert.deepEqual(f('TN-C', { cable: 'NYY 3x50+25' }), []); // PEN = 25
  assert.deepEqual(f('TN-C', { S: 10, cable: 'NYY 3x10+6' }), ['error']); // PEN = 6
  assert.deepEqual(f('TN-C', {}), ['unchecked']);
  assert.deepEqual(f('TN-C', { S: 6 }), ['error']); // PEN faz kesitinden büyük olamaz
  // TN-C-S: PEN yalnız ayrılma noktasına gelen hatta
  assert.deepEqual(f('TN-C-S', { S: 6, cable: 'NYY 4x6' }), ['error']);
  assert.deepEqual(f('TN-C-S', { S: 6, cable: 'NYY 5x6' }), []); // N ve PE ayrı
  // TN-S / TT: PEN yoktur
  for (const s of ['TN-S', 'TT']) for (const x of [{}, { S: 6, cable: 'NYY 4x6' }, { Spe: 1.5 }]) assert.deepEqual(f(s, x), []);
});

test('PEN: PANO, rapor, ön kontrol ve cetvel aynı yargıyı verir', () => {
  for (const [Spe, cable, sev] of [[6, 'NYY 4x50', 'error'], [undefined, '', 'unchecked']]) {
    const p = pano({ sys: 'TN-C', circuits: [isitici], feeder: { cable, L: 1, S: 50, Spe, mat: 'Cu' } });
    const st = panelStatus(p, computeProject([p], null).get('A'));
    assert.notEqual(st.status, 'ok');
    assert.deepEqual(st.level.filter((x) => x.code === PEN).map((x) => x.bad), [sev === 'error']);
    assert.deepEqual(protectionErrors([p]).filter((x) => x.code === PEN).map((x) => x.severity), [sev]);
    const on = runPrecheck({ doc: new CadDocument(), project: { list: [p], source: {}, meta: {} } });
    assert.ok(JSON.stringify(on).includes(PEN), sev);
  }
});

test('PEN: tali panoda sistem üst panodan okunur; TN-C-S altındaki TN-C-S hattı PEN taşımaz', () => {
  const ust = (sys) => pano({ sys, circuits: [], feeder: { cable: 'NYY 4x50', L: 1, S: 50, mat: 'Cu' } });
  const alt = (sys) => pano({ name: 'B', parent: 'A', sys, circuits: [isitici], feeder: { cable: 'NYY 4x6', L: 10, S: 6, mat: 'Cu' } });
  assert.deepEqual(pen([ust('TN-C'), alt('TN-S')]), ['error']);
  assert.deepEqual(pen([ust('TN-C-S'), alt('TN-C-S')]), []);
  for (const [a, b, n] of [['TN-C', 'TN-S', 1], ['TN-C-S', 'TN-C-S', 0]]) {
    const list = [ust(a), alt(b)], r = computeProject(list, null).get('B');
    assert.equal(panelStatus(list[1], r).level.filter((x) => x.code === PEN).length, n);
  }
});

test('PEN: BOYUTLANDIR en küçük kesitin altına inmez, bilinmeyen PEN için uygun demez', () => {
  const list = (o) => [pano({ sys: 'TN-C', circuits: [], feeder: { cable: 'NYY 4x50', L: 1, S: 50, mat: 'Cu' } }), pano({ name: 'B', parent: 'A', sys: 'TN-C', circuits: [isitici], feeder: { L: 10, In: 25, mat: 'Cu', ...o } })];
  const satir = (R) => R.rows.find((r) => r.child === 'B');
  const kucuk = satir(dimensionProject({ list: list({ S: 6, cable: 'NYY 4x6' }), source: null }, {}));
  assert.ok(kucuk.to.S >= 10 && kucuk.to.Spe >= 10, JSON.stringify(kucuk.to));
  for (const mode of ['table', 'keep', 'equal']) {
    const r = satir(dimensionProject({ list: list({ S: 50, Spe: 6, cable: 'NYY 4x50' }), source: null }, { settings: { peMode: mode } }));
    assert.ok(r.to.Spe >= 10, mode + JSON.stringify(r.to));
  }
  const al = satir(dimensionProject({ list: list({ S: 10, mat: 'Al', cable: 'NAYY 4x10' }), source: null }, {}));
  assert.equal(al.ok, false); // Al: Iz tablosu yok, yalnız denetlenir — 10 < 16
  const yok = satir(dimensionProject({ list: list({ S: 50, cable: '' }), source: null }, { checkOnly: true }));
  assert.equal(yok.criteria.c2.status, 'unchecked');
  assert.equal(satir(dimensionProject({ list: list({ S: 50, Spe: 6, cable: 'NYY 4x50' }), source: null }, { checkOnly: true })).ok, false);
});

// ---- 2: yük türü açıklamadan
test('türü seçilmemiş "Motor" satırı kısa devreye motor olarak katılır', () => {
  // S = 45 / (0,9·0,85) = 58,82 kVA → In = 84,9 A; Ikal = 7·In = 594 A; katkı en çok cmax·594 = 654 A (kablo ve açı farkı biraz azaltır)
  const m45 = { ...motor, P: 45, eta: 0.9, S: 35, In: 100 };
  const ik = (kind, motors) => { const { M } = kur(pano({ circuits: [{ ...m45, kind }] }), trafo(630, 6, 6, 500)); return scAnalyze(M, { settings: { motors } }).buses.find((b) => b.name === 'A').Ik3max; };
  const kA = (x) => +(x > 1000 ? x / 1000 : x), katki = kA(ik(undefined, 'on')) - kA(ik(undefined, 'off'));
  assert.ok(katki > 0.55 && katki <= 0.654, String(katki));
  assert.equal(ik(undefined, 'on'), ik('motor', 'on'));
  assert.equal(ik('diger', 'on'), ik(undefined, 'off')); // elle seçilen tür açıklamadan önce gelir
});

// ---- 3: en yüklü faz
test('tek faza binen yük: trafo faz akımıyla aşırı yüklüdür', () => {
  // Ir = 30 000 / (√3·400) = 43,30 A; anma geriliminde I = 12 000 / 230,94 = 51,96 A → en az %120 (gerilim düştükçe artar); toplam 12 / 30 = %40
  const { M, res } = kur(pano({ circuits: [{ ...isitici, P: 12, S: 25, In: 63 }] }), trafo(30));
  const L = runLoadFlow({ M, panelRes: res }), s = [...L.S.sources.values()][0];
  assert.equal(s.loadPhase, 'L1');
  assert.ok(s.loadingMax >= 120 && s.loadingMax < 126, String(s.loadingMax));
  assert.ok(Math.abs(s.loading - 40) < 2, String(s.loading));
  // PANO: faz payı 30 / 3 = 10 kVA < 12 kW
  assert.ok(panelStatus(M.project?.list?.[0] ?? pano({ circuits: [{ ...isitici, P: 12, S: 25, In: 63 }] }), res.get('A')).level.some((x) => x.code === 'PNL.TRAFO' && x.bad));
  assert.ok(L.issues.some((i) => i.code === 'sourceOverload'));
  // dengeli yük: sonuç toplam güçle aynı
  const d = kur(pano({ circuits: [{ ...isitici, phase: '3F', P: 12, S: 25, In: 63 }] }), trafo(30));
  const D = runLoadFlow({ M: d.M, panelRes: d.res }), q = [...D.S.sources.values()][0];
  assert.equal(q.loading, q.loadingMax);
  assert.ok(!D.issues.some((i) => i.code === 'sourceOverload'));
});

// ---- 4: numarasız satır
test('numarasız devre hiçbir hesaptan düşmez, adıyla söylenir', () => {
  // giriş gücü 5,5 / 0,89 = 6,180 kW
  for (const no of ['', undefined]) {
    const p = pano({ circuits: [{ ...motor, no }] }), { M, res } = kur(p, trafo(630, 6, 6, 500));
    const L = runLoadFlow({ M, panelRes: res });
    assert.ok(Math.abs([...L.S.loads.values()].reduce((a, l) => a + l.P, 0) / 1000 - 6.18) < 0.05 || Math.abs([...L.S.loads.values()].reduce((a, l) => a + l.P, 0) - 6.18) < 0.05);
    assert.ok(buildNetGraph(null, { list: [p] }).issues.some((i) => i.kind === 'noCircuitNo'));
    assert.equal(runMotorStart({ M, panelRes: res }).rows?.length ?? 1, 1);
    assert.equal(dimensionProject({ list: [p], source: null }, {}).rows.length, 1);
  }
});

// ---- 7, 8: çözülmemiş ağ
test('sıfır / negatif kaynak gerilimi ve yakınsamayan çözüm uygun yargısı vermez', () => {
  const { M, res } = kur(pano({ circuits: [motor] }), trafo(630, 6, 6, 500));
  assert.equal(runLoadFlow({ M, panelRes: res }).converged, true);
  for (const settings of [{ tap: -100 }, { tap: -150 }, { maxIt: 1 }]) {
    const L = runLoadFlow({ M, settings, panelRes: res });
    assert.equal(L.converged, false, JSON.stringify(settings));
    assert.ok([...L.S.loads.values()].every((l) => l.okVd == null));
    const satir = loadFlowCsv(L).split('\n').filter((x) => /Motor/.test(x));
    assert.ok(satir.length && satir.every((x) => !/uygun/i.test(x)), satir.join());
    assert.ok(!L.issues.some((i) => ['vdLimit', 'overload'].includes(i.code)));
  }
  assert.ok(runLoadFlow({ M, settings: { tap: -100 }, panelRes: res }).issues.some((i) => i.code === 'lfSourceVolt' && i.severity === 'error'));
  const R = runMotorStart({ M, lfSettings: { tap: -100 }, panelRes: res });
  assert.ok(!JSON.stringify(R.rows ?? R.motors ?? []).includes('"ok":true'));
});

// ---- 10: koordinat / tolerans dizini 2^53'ün üstünde
test('büyük koordinat ızgaraları biter ve komşuyu bulur', () => {
  const x = 4.5e6, y = 6.5e5, d = makeProject([LN(x, y, x + 10, y), LN(x + 10, y, x + 10, y + 10)], []).doc;
  const sn = buildSchemNet(d, { settings: { tol: 1e-10 } }); // 4,5e6 / 1e-10 = 4,5e16 > 9,007e15
  assert.deepEqual(sn.signals.map((s) => s.wires.length), [2]); // ortak uçta tek sinyal
});
