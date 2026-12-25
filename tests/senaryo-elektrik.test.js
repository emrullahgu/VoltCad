// Uçtan uca elektrik senaryoları: 6 daireli konut (AG aboneliği) ve küçük sanayi tesisi (kendi trafosu).
// Beklenen değerler program modülleri kullanılmadan, buradaki el bağıntılarıyla hesaplanır; sonra modüller birbiriyle karşılaştırılır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr, collectCircuits, syncPanel, parsePowerW, powerText, routeLengths, circuitOfRoute, labelKey, nestedCircuits, LINYE_LAYER } from '../src/electrical.js';
import { newPanel, computeProject, computePanel, rowIssues, panelCsv, panelEntities, riserEntities, balancePhases, sizeCircuits, cableName } from '../src/panel.js';
import { commitWithPanels, auditInstallation } from '../src/autocircuit.js';
import { parseCableText, stripParallel, withSection, setSection, cableConflicts, applyCableText, materialOf } from '../src/cabletext.js';
import { phaseDrops } from '../src/feedvd.js';
import { buildNetModel } from '../src/net/model.js';
import { scAnalyze } from '../src/net/shortcircuit.js';
import { runLoadFlow } from '../src/net/loadflow.js';
import { dimensionProject, applyDimension, cableLabel } from '../src/net/dimension.js';
import { networkLosses } from '../src/losses.js';
import { panelLosses, fillDefaults } from '../src/thermal.js';
import { projectBoq } from '../src/boq.js';
import { costQuantities } from '../src/boqcost.js';
import { electricalReport } from '../src/elreport.js';
import { setLang, getLang, setOutLang, addCatalog } from '../src/i18n.js';
import { evaluate } from '../src/rules.js';
import { createRectArray } from '../src/arrays.js';
import { panelLevelIssues, panelDataProblem } from '../src/rules/panel-level.js';
import { rowReportFinding } from '../src/rules/report.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { applyCable } from '../src/catalog.js';
import { catalogLinks } from '../src/spec/sartname.js';
import { resolveSource } from '../src/reports.js';
import { world } from './_sekme-world.js';

const near = (a, b, rel, msg = '') => assert.ok(Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * rel), `${msg} ${a} ≈ ${b}`);
const K = { Cu: 56, Al: 35 };
const X = 0.08; // Ω/km

// ---------------------------------------------------------------- el bağıntıları
const ib = (P, cos, three) => (P * 1000) / (three ? Math.sqrt(3) * 400 * cos : 230 * cos);
const ve = (I, cos, L, S, three, n = 1, mat = 'Cu') => {
  const R = L / (K[mat] * S * n), Xl = (X * L) / 1000 / n, s = Math.sqrt(1 - cos * cos);
  return (100 * (three ? Math.sqrt(3) : 2) * I * (R * cos + Xl * s)) / (three ? 400 : 230);
};
const loop = (L, S, Spe = S, n = 1, mat = 'Cu') => Math.hypot((1.2 * L) / (K[mat] * n) * (1 / S + 1 / Spe), (2 * X * L) / 1000 / n);

function konut() {
  const c = (no, desc, kind, phase, P, cos, L, cable, S, curve = 'B') => ({ no, desc, kind, phase, P, cos, L, cable, S, curve, In: 0, rcd: true, rcdIdn: 30, rcdType: 'A' });
  const adp = { ...newPanel(), name: 'ADP', ks: 1, supply: 'sayac', Ze: 0.15, Icn: 10, feeder: { cable: 'NYY 4x50+25', L: 15, S: 50, Spe: 25, mat: 'Cu' }, circuits: [
    c('1', 'Merdiven aydınlatma', 'aydinlatma', 'L1', 0.4, 0.95, 20, 'NYM 3x1,5', 1.5),
    { ...c('2', 'Asansör', 'motor', '3F', 5.5, 0.84, 22, 'NYY 4x6', 6, 'D'), eta: 0.89, kst: 6, rcd: false },
  ] };
  const daire = (k) => ({ ...newPanel(), name: `D${k}`, parent: 'ADP', ks: 0.6, supply: '', Ze: '', Icn: 6, feeder: { cable: 'NYY 5x10', L: 6 + 3 * k, S: 10, mat: 'Cu' }, circuits: [
    c('1', 'Aydınlatma', 'aydinlatma', 'L1', 0.6, 0.95, 14, 'NYM 3x1,5', 1.5), c('2', 'Salon priz', 'priz', 'L1', 1.8, 0.9, 12, 'NYM 3x2,5', 2.5),
    c('3', 'Mutfak priz', 'priz', 'L1', 2.2, 0.9, 9, 'NYM 3x2,5', 2.5), c('4', 'Fırın', 'diger', 'L1', 3, 1, 8, 'NYM 3x4', 4)] });
  return [adp, ...[1, 2, 3, 4, 5, 6].map(daire)];
}
function sanayi() {
  const mot = (no, P, eta, cos, kst, L, cable, S, curve = 'D') => ({ no, desc: 'Motor ' + no, kind: 'motor', phase: '3F', P, eta, cos, kst, L, cable, S, curve, In: 0, rcd: false });
  const agp = { ...newPanel(), name: 'AGP', ks: 0.8, Icn: 25, mainKind: 'MCCB', feeder: { cable: '2x(4x185)', L: 20, S: 185, Spe: 95, n: 2, mat: 'Cu', method: 'E' }, circuits: [mot('1', 30, 0.92, 0.86, 7, 45, 'NYY 4x35', 35)] };
  const mcc = { ...newPanel(), name: 'MCC', parent: 'AGP', ks: 0.75, Ze: '', Icn: 25, mainKind: 'MCCB', feeder: { cable: 'NYY 4x150+70', L: 60, S: 150, Spe: 70, mat: 'Cu', method: 'E' }, circuits: [mot('1', 45, 0.93, 0.87, 6.5, 30, 'NYY 4x70', 70), mot('2', 15, 0.9, 0.85, 7, 40, 'NYY 4x16', 16), mot('3', 7.5, 0.87, 0.83, 6, 55, 'NYY 4x10', 10)] };
  return { list: [agp, mcc], source: { SkQ: 500, Sr: 630, uk: 6, Pk: 6.5, Ur: 400, c: 1.1 } };
}

test('konut: devre akımı, %e, Zs ve besleme değerleri el hesabıyla aynı', () => {
  const list = konut(), m = computeProject(list);
  const d3 = m.get('D3');
  const I2 = ib(1.8, 0.9, false);
  near(d3.rows[1].I, I2, 1e-9); near(d3.rows[1].pct, ve(I2, 0.9, 12, 2.5, false), 1e-9);
  // besleme: Pt = 0,6·7,6 kW; ağırlıklı cosφ = ΣP/ΣS
  const Pt = 0.6 * 7.6, cos = 7.6 / (0.6 / 0.95 + 4 / 0.9 + 3);
  near(d3.Pt, Pt, 1e-9); near(d3.cos, cos, 1e-9);
  near(d3.feed.pct, ve(ib(Pt, cos, true), cos, 15, 10, true), 1e-9);
  near(d3.Ze, 0.15 + loop(15, 10), 1e-9); near(d3.rows[1].loop.Zs, 0.15 + loop(15, 10) + loop(12, 2.5), 1e-9);
  // üst pano satırı ile tali pano beslemesi aynı kablo: aynı %e, aynı Iz′
  const v = m.get('ADP').rows.find((r) => r.no === '→D3');
  near(v.pct, d3.feed.pct, 1e-3); assert.equal(v.IzC, d3.feedAmp.IzC);
  near(d3.cumFeed, m.get('ADP').feed.pct + d3.feed.pct, 1e-9);
});

test('konut: tek fazda toplanan daireler ana panoda o fazda toplanır (ana şalter ve kolon buna göre)', () => {
  const list = konut(), r = computeProject(list).get('ADP');
  const mot = 5.5 / 0.89;
  near(r.phases.L1, 6 * 0.6 * 7.6 + 0.4 + mot / 3, 1e-3); near(r.phases.L2, mot / 3, 1e-9);
  // fazın kendi kVA'sı: daireler kendi cosφ'siyle, aydınlatma 0,95, motor 0,84
  const cosD = 7.6 / (0.6 / 0.95 + 4 / 0.9 + 3), Imax = ((6 * 0.6 * 7.6) / cosD + 0.4 / 0.95 + mot / 3 / 0.84) * 1000 / 230;
  near(r.Imax, Imax, 1e-3);
  assert.ok(r.Imax > 2 * r.It, 'dengesiz yük üst panoda görünür');
  assert.ok(r.main >= r.Imax, `ana şalter ${r.main} ≥ ${r.Imax}`);
  // dengeli dağıtınca ana akım düşer, toplam güç değişmez
  const bal = konut(); bal.forEach((p, i) => { if (i) { balancePhases(p); const rot = { L1: 'L2', L2: 'L3', L3: 'L1' }; for (let k = 0; k < i % 3; k++) for (const c of p.circuits) if (rot[c.phase]) c.phase = rot[c.phase]; } });
  const b = computeProject(bal).get('ADP');
  near(b.Pt, r.Pt, 1e-3); assert.ok(b.Imax < 0.6 * r.Imax);
});

test('besleme düşümü: dengesiz yükte faz-nötr düşümü fazör hesabıyla aynı; Σ%e sınırı en yüklü fazda denetlenir', () => {
  // bağımsız fazör hesabı: ΔUa = Z·Ia + Z·(Ia+Ib+Ic), Ua yönünde izdüşüm
  const fazor = (I, cos, R, Xl) => [0, 1, 2].map((i) => {
    const ph = -Math.acos(cos), rot = [0, -2 * Math.PI / 3, 2 * Math.PI / 3];
    const J = [0, 1, 2].map((k) => [I[(i + k) % 3] * Math.cos(ph + rot[k]), I[(i + k) % 3] * Math.sin(ph + rot[k])]);
    const s = [2 * J[0][0] + J[1][0] + J[2][0], 2 * J[0][1] + J[1][1] + J[2][1]];
    return (100 * (R * s[0] - Xl * s[1])) / 230;
  });
  const a = phaseDrops({ I: [30, 12, 5], cos: 0.88, R: 0.05, X: 0.004, U0: 230 }), b = fazor([30, 12, 5], 0.88, 0.05, 0.004);
  a.forEach((v, i) => near(v, b[i], 1e-9));
  near(phaseDrops({ I: [20, 20, 20], cos: 0.9, R: 0.05, X: 0.004, U0: 400 / Math.sqrt(3) })[1], (100 * Math.sqrt(3) * 20 * (0.05 * 0.9 + 0.004 * Math.sqrt(0.19))) / 400, 1e-9);
  // tek fazda: 2·I (dengelinin 6 katı)
  const list = konut(); list[4].feeder.L = 60; list[4].limitTotal = '';
  const r = computeProject(list).get('D4');
  near(r.feed.ph.L1 / r.feed.pct, 6, 1e-9);
  const w = r.rows.find((x) => x.cum <= x.limT && x.cumMax > x.limT);
  assert.ok(w, 'dengeli hesapta geçen, gerçekte aşan devre');
  assert.ok(rowIssues(list[4], w).some((i) => i.kind === 'cumUnb' && !i.warn));
});

test('sanayi: IEC 60909 zinciri, paralel kablo ve motor değerleri el hesabıyla aynı', () => {
  const P = sanayi(), m = computeProject(P.list, P.source), a = m.get('AGP'), c = m.get('MCC');
  // şebeke + trafo (KT) + 2×185 kablo (20 °C)
  const ZQ = (1.1 * 400 ** 2) / 500e6, XQ = 0.995 * ZQ, RQ = 0.1 * XQ;
  const ZT = (0.06 * 400 ** 2) / 630e3, RT = (6500 * 400 ** 2) / 630e3 ** 2, XT = Math.sqrt(ZT ** 2 - RT ** 2);
  const xT = (XT * 630e3) / 400 ** 2, KT = (0.95 * 1.1) / (1 + 0.6 * xT);
  const R = RQ + KT * RT + 20 / (56 * 370), Xk = XQ + KT * XT + (X * 20) / 1000 / 2;
  const Ik3 = (1.1 * 400) / Math.sqrt(3) / Math.hypot(R, Xk) / 1000;
  near(a.Ik3, Ik3, 1e-3);
  near(c.Ik3, (1.1 * 400) / Math.sqrt(3) / Math.hypot(R + 60 / (56 * 150), Xk + 0.0048) / 1000, 1e-3);
  near(a.sc.ip, (1.02 + 0.98 * Math.exp((-3 * R) / Xk)) * Math.SQRT2 * Ik3 * 1000, 2e-3);
  // Ze: faz-PE döngüsü (2·Z1 + Z0)/3, KT yok, sıcak kablo
  const Rl = (2 * (RQ + RT) + RT) / 3 + (1.2 * 20) / (56 * 2) * (1 / 185 + 1 / 95), Xl = (2 * (XQ + XT) + XT) / 3 + (2 * X * 20) / 1000 / 2;
  near(a.Ze, Math.hypot(Rl, Xl), 1e-9); near(c.Ze, Math.hypot(Rl, Xl) + loop(60, 150, 70), 1e-9);
  // paralel besleme %e
  near(a.feed.pct, ve(ib(a.Pt, a.cos, true), a.cos, 20, 185, true, 2), 1e-9);
  // motor: Pel = P/η, kalkış
  const I = ib(45 / 0.93, 0.87, true); near(c.rows[0].I, I, 1e-9); near(c.rows[0].motor.Ist, 6.5 * I, 1e-9);
  // üst satırın PE kesiti beslemeninki: hat sonu Zs = tali pano Ze
  near(a.rows.find((r) => r.virtual).loop.Zs, c.Ze, 1e-9);
});

for (const [ad, kur] of [['konut', () => ({ list: konut(), source: null })], ['sanayi', sanayi]]) {
  test(`${ad}: pano cetveli, boyutlandırma, kısa devre, yük akışı, kayıp, metraj ve maliyet aynı veriyi kullanır`, () => {
    const P = kur(), m = computeProject(P.list, P.source), M = buildNetModel({ project: P });
    const sc = P.source ? scAnalyze(M, { settings: { motors: 'off' } }) : null;
    if (sc) for (const b of sc.buses) near(b.Ik3max / 1000, m.get(b.id.slice(2)).Ik3, 2e-3, b.id); // motor katkısı kapalı: pano zinciriyle aynı
    const D = dimensionProject(P, { checkOnly: true, sc: () => null });
    for (const r of D.rows) {
      const row = m.get(r.pano).rows[r.index] ?? null, q = r.virtual ? m.get(r.pano).rows.find((x) => x.no === r.no) : row;
      near(r.criteria.c4.pct, q.pct, 1e-9, `${r.pano}/${r.no} %e`); near(r.criteria.c4.cum, q.cum, 1e-9);
      if (q.IzC != null) near(r.criteria.c1.Iz, q.IzC, 1e-9, 'Iz');
      if (q.loop) near(r.criteria.c3.Zs, q.loop.Zs, 1e-9, `${r.pano}/${r.no} Zs`);
      near(r.Ib, Math.max(q.I, q.Imax || 0), 1e-9);
    }
    const lf = runLoadFlow({ M, panelRes: m });
    assert.ok(lf.converged, 'yük akışı çözüldü');
    // en yüklü faz Σ%e: yük akışı sıcak iletkenle (~1,2 kat) çözer; aynı dengesizliği bağımsız yöntemle doğrular
    for (const p of P.list) {
      const h = Math.max(...Object.values(m.get(p.name).cumPh)), k = Math.max(...lf.S.nodes.get(`P:${p.name}`).dU) / h;
      assert.ok(k > 1.05 && k < 1.3, `${p.name} yük akışı / pano Σ%e oranı ${k}`);
    }
    const lo = networkLosses(P.list, m, {}, { source: P.source });
    const root = m.get(P.list[0].name); near(lo.Sload, root.Pt / root.cos, 1e-6);
    // metraj: kablo boyları n·L toplamı; her panonun ana şalteri; her tali panonun üst panodaki çıkış koruması
    const boq = projectBoq(P.list, null, P.source).rows, cost = costQuantities(P.list, null, P.source);
    const L = P.list.reduce((s, p) => s + p.feeder.L * (p.feeder.n || 1) + p.circuits.reduce((q, c) => q + c.L * (c.n || 1), 0), 0);
    near(boq.filter((r) => r.unit === 'm').reduce((s, r) => s + r.qty, 0), L, 1e-9);
    const dev = P.list.reduce((s, p) => s + p.circuits.length, 0) + P.list.length - 1;
    assert.equal(boq.filter((r) => /MCB\)|MCCB\)/.test(r.item)).reduce((s, r) => s + r.qty, 0), dev);
    for (const r of boq.filter((x) => x.unit === 'm' || /MCB|MCCB|şalter/.test(x.item))) near(cost.rows.find((x) => x.item === r.item)?.qty ?? NaN, r.qty, 1e-6, r.item);
  });
}

test('düzenleme, boyutlandırma, kaydet/aç ve dil değişimi sonucu bozmaz', async () => {
  const P = { list: konut(), source: null };
  P.list[3].circuits[1].L = 70; // Salon priz: %1,5 aşılır
  let row = computeProject(P.list).get('D3').rows[1];
  assert.ok(rowIssues(P.list[3], row).some((i) => i.kind === 'e'));
  applyDimension(P, dimensionProject(P, {}));
  row = computeProject(P.list).get('D3').rows[1];
  assert.ok(!rowIssues(P.list[3], row).some((i) => i.kind === 'e' || i.kind === 'cable'), 'kesit ve kablo adı birlikte değişti');
  const snap = (l) => [...computeProject(l)].map(([k, r]) => [k, r.Pt, r.Imax, r.main, r.cumFeedMax, r.Ze, r.rows.map((x) => [x.I, x.pct, x.IzC])]);
  const s0 = snap(P.list), csv = panelCsv(P.list[0], P.list);
  assert.deepEqual(snap(JSON.parse(JSON.stringify(P.list))), s0);
  const lang = getLang();
  try { await setLang('en'); assert.deepEqual(snap(P.list), s0); assert.equal(panelCsv(P.list[0], P.list), csv, 'çıktı dili belgeye bağlı'); } finally { await setLang(lang); }
  // pano kopyası: aynı sonuç, bağımsız veri
  const kopya = structuredClone(P.list[2]); kopya.name = 'D7'; P.list.push(kopya);
  const m = computeProject(P.list); assert.equal(m.get('D7').Pt, m.get('D2').Pt);
  kopya.circuits[0].P = 5; assert.notEqual(computeProject(P.list).get('D7').Pt, computeProject(P.list).get('D2').Pt);
});

test('geçersiz girdi "Uygun" sayılmaz', () => {
  const pn = newPanel(); pn.circuits = [{ ...pn.circuits[0] }];
  const kinds = (ch, pch = {}) => { const p = { ...pn, ...pch, circuits: [{ ...pn.circuits[0], ...ch }] }; const r = computePanel(p).rows[0]; return rowIssues(p, r).filter((i) => !i.warn).map((i) => i.kind); };
  assert.deepEqual(kinds({}), []);
  for (const ch of [{ P: 900 }, { P: '1,2' }, { cos: 1.4 }, { cos: 0 }, { S: '' }, { L: -5 }, { phase: '' }]) assert.ok(kinds(ch).includes('data'), JSON.stringify(ch));
  assert.ok(kinds({}, { U1: 0 }).includes('data'));
  const p0 = { ...pn, circuits: [{ ...pn.circuits[0], L: 0 }] };
  assert.ok(rowIssues(p0, computePanel(p0).rows[0]).some((i) => i.kind === 'len' && i.warn));
  const p2 = { ...pn, circuits: [{ ...pn.circuits[0] }, { ...pn.circuits[0] }] };
  assert.ok(computePanel(p2).rows.every((r) => rowIssues(p2, r).some((i) => i.kind === 'dup')));
});

test('kablo adı: çözümleme, kesit yenileme, uyuşmazlık', () => {
  const q = (s) => { const p = parseCableText(s); return p && [p.cores, p.S, p.Spe, p.n, p.single]; };
  assert.deepEqual(q('NYM 3x1,5'), [3, 1.5, null, 1, false]);
  assert.deepEqual(q('NYY 3x95+50'), [3, 95, 50, 1, false]);
  assert.deepEqual(q('YVV 3x35/16'), [3, 35, 16, 1, false]);
  assert.deepEqual(q('N2X2Y 5x16'), [5, 16, null, 1, false]);
  assert.deepEqual(q('2x(4x185)'), [4, 185, null, 2, false]);
  assert.deepEqual(q('N2XY 4x(1x240)'), [4, 240, null, 1, true]);
  assert.deepEqual(q('NYY 4x95+50 (2 paralel)'), [4, 95, 50, 2, false]);
  assert.deepEqual(q('NYY-J 5G2,5 0,6/1 kV'), [5, 2.5, null, 1, false]);
  assert.equal(q('LiYCY 4x2x0,5'), null); assert.equal(q('Özel kablo'), null);
  assert.equal(withSection('NHXMH 3x2,5', { S: 4 }), 'NHXMH 3x4');
  assert.equal(withSection('NYY 3x95+50', { S: 120 }), 'NYY 3x120+70');
  assert.equal(withSection('NYM 3x2,5', { S: 2.5, three: true }), 'NYM 5x2,5');
  assert.equal(cableName({ cable: 'YVV 5x10', S: 16, phase: '3F' }), 'YVV 5x16');
  assert.equal(materialOf('NAYY 4x150'), 'Al'); assert.equal(materialOf('YAVV 4x95'), 'Al'); assert.equal(materialOf('NYY 4x95'), 'Cu'); assert.equal(materialOf('YVV 4x6'), 'Cu');
  assert.deepEqual(cableConflicts({ cable: 'NAYY 4x150', S: 95 }).map((c) => c.key), ['mat', 'S']);
  assert.deepEqual(cableConflicts({ cable: 'NYY 3x95+50', S: 95 }).map((c) => c.key), ['Spe']);
  const c = { cable: 'NAYY 3x150+70', S: 16, mat: 'Cu' }; applyCableText(c);
  assert.deepEqual([c.S, c.Spe, c.mat], [150, 70, 'Al']); assert.deepEqual(cableConflicts(c), []);
});

test('paralel hatta metraj adı tek kabloyu, miktar n·L’yi verir; uyuşmazlık notu', () => {
  const P = sanayi();
  const b = projectBoq(P.list, null, P.source);
  assert.equal(b.rows.find((r) => r.item === '4x185')?.qty, 40);
  P.list[0].circuits[0].S = 50;
  assert.ok(projectBoq(P.list, null, P.source).notes.some((n) => n.includes('AGP/1')));
});

test('PDF raporu ve tek hat / kolon çizimi oluşur', async () => {
  const P = sanayi(), doc = new CadDocument();
  assert.ok((await electricalReport(P.list, {}, P.source)).length > 5000);
  assert.ok(panelEntities(doc, P.list[0], [0, 0], 100, P.list, P.source).entities.length > 50);
  assert.ok(riserEntities(doc, P.list, [0, 0], 100, P.source).entities.length > 10);
});

// ---------------------------------------------------------------- çizim ↔ cetvel
const ins = (doc, name, x, no, W) => { ensureSymbolBlock(doc, name); ensureAttdefs(doc, name); const e = { type: 'INSERT', layer: 'E-PRIZ', name, insertionPoint: { x, y: 0, z: 0 }, xScale: 300, yScale: 300, zScale: 1, rotation: 0 }; setAttr(doc, e, 'PANO', 'D1'); setAttr(doc, e, 'DEVRE', no); setAttr(doc, e, 'GUC', W); return e; };

test('GUC metni: ondalık, binlik ayırıcı, birim', () => {
  for (const [s, w] of [['300', 300], ['1,5', 1.5], ['1.200', 1200], ['1,200', 1200], ['1.200,5', 1200.5], ['1,2 kW', 1200], ['1.200 kW', 1200], ['2000 W', 2000], ['0,250 kW', 250], ['0.250', 0.25]]) assert.equal(parsePowerW(s), w, s);
  for (const s of ['', 'yok', '-5', '3x100']) assert.equal(parsePowerW(s), null, s);
});

test('çizimden aktarım: yaylı güzergâh boyu, üç fazlı priz, okunamayan güç, silinen sembol, geri alma', () => {
  const doc = new CadDocument(), pn = { ...newPanel(), name: 'D1', circuits: [] }, proj = { list: [pn], source: null };
  const H = { project: () => proj, saveProject() {} };
  const a = ins(doc, 'VC_PRIZ_TOPRAKLI', 0, '1', '1,2 kW'), b = ins(doc, 'VC_PRIZ_TRIFAZE', 5000, '2', '4000');
  let n = 0; const add = (e) => ({ id: `x${++n}`, before: null, after: e });
  const ch = [add(a), add(b), add({ type: 'LWPOLYLINE', layer: LINYE_LAYER, flag: 0, _circuit: 'D1/1', vertices: [{ x: 0, y: 0, bulge: 1 }, { x: 2000, y: 0, bulge: 0 }] })];
  commitWithPanels(H, doc, 'DEVRE', ch, ['D1'], (p) => p.map((q) => syncPanel(q, doc, 0.001, { autoPhase: true })));
  near(routeLengths(doc).get('D1/1'), Math.PI * 1000, 1e-9); // yarım daire
  assert.deepEqual(pn.circuits.map((c) => [c.no, c.phase, c.P, c.L]), [['1', 'L1', 1.2, 3.1], ['2', '3F', 4, 0]]);
  assert.equal(pn.circuits[1].cable, 'NYM 5x2,5');
  doc.undo(); assert.equal(pn.circuits.length, 0, 'geri alma cetveli de geri alır');
  doc.redo(); assert.equal(pn.circuits.length, 2);
  // güç okunamaz: P korunur
  doc.commit('g', [{ id: 'x1', before: structuredClone(doc.items.get('x1').e), after: (() => { const e = structuredClone(doc.items.get('x1').e); setAttr(doc, e, 'GUC', 'bilinmiyor'); return e; })() }]);
  const r1 = syncPanel(pn, doc, 0.001); assert.equal(pn.circuits[0].P, 1.2); assert.ok(r1.changes.some((s) => s.includes('okunamadı')));
  // sembol silinir: satır durur, bildirilir
  doc.commit('sil', [{ id: 'x2', before: structuredClone(doc.items.get('x2').e), after: null }]);
  assert.deepEqual(syncPanel(pn, doc, 0.001).stale, ['2']);
  assert.equal(auditInstallation(doc, proj).staleRows.length, 1);
  assert.equal(collectCircuits(doc).circuits.size, 1);
});

test('üst panoda dengesizlik kayıplara ve boyutlandırmaya da yansır', () => {
  const P = { list: konut(), source: null }, m = computeProject(P.list);
  const lo = networkLosses(P.list, m, { thetaMode: 'fixed', theta: 20 }, {});
  const it = lo.items.find((i) => i.key === 'c:ADP:→D1:k'), r = m.get('D1');
  const I = 3 * r.It; // tüm yük L1'de: faz + nötr
  near(it.P, 2 * I * I * (9 / 10) * (1 / 58), 0.05); // ρ20 küçük farkı
  const D = dimensionProject(P, { checkOnly: true });
  near(D.rows.find((x) => x.no === '→D1').Ib, r.Imax, 1e-9);
  assert.equal(sizeCircuits(structuredClone(P.list[1])).length >= 0, true);
});

// ---------------------------------------------------------------- bağımsız inceleme
const dv = (no, phase, P, cos, ch = {}) => ({ no, desc: 'Yük', kind: 'diger', phase, P, cos, L: 10, cable: 'NYM 3x6', S: 6, curve: 'C', In: 0, rcd: true, ...ch });

test('en yüklü faz akımı fazın kendi cosφ değeriyle bulunur; ana şalter devre akımından küçük seçilmez', () => {
  const p = { ...newPanel(), name: 'P', ks: 1, Ze: 0.2, circuits: [dv('1', 'L1', 3, 0.6), dv('2', 'L2', 3, 1), dv('3', 'L3', 3, 1)] };
  const u = { ...newPanel(), name: 'U', ks: 1, Ze: 0.1, circuits: [] }; p.parent = 'U';
  const m = computeProject([u, p]), r = m.get('P');
  near(r.Imax, 3000 / (230 * 0.6), 1e-9); // ortalama cosφ ile 15,9 A → 16 A şalter çıkardı
  assert.equal(r.main, 25); near(m.get('U').Imax, r.Imax, 1e-3); assert.equal(m.get('U').main, 25);
  // faz başına cosφ ile düşüm, bağımsız fazör toplamı
  const cs = [0.6, 1, 1], I = cs.map((c) => 3000 / (230 * c)), R = 0.3, Xl = 0.05;
  const ph = cs.map((c, i) => -Math.acos(c) - (i * 2 * Math.PI) / 3), Ix = I.map((v, i) => v * Math.cos(ph[i])), Iy = I.map((v, i) => v * Math.sin(ph[i]));
  const nx = Ix.reduce((a, b) => a + b), ny = Iy.reduce((a, b) => a + b);
  phaseDrops({ I, cos: cs, R, X: Xl, U0: 230 }).forEach((v, i) => {
    const jx = Ix[i] + nx, jy = Iy[i] + ny, th = (-i * 2 * Math.PI) / 3; // Z·(I + In), faz gerilimi yönünde
    near(v, (100 * ((R * jx - Xl * jy) * Math.cos(th) + (R * jy + Xl * jx) * Math.sin(th))) / 230, 1e-9);
  });
});

test('aynı adlı iki pano: hesap, metraj ve rapor nedeniyle reddedilir; kural denetimi diğerlerini sürdürür', async () => {
  const a = { ...newPanel(), name: 'A' }, b = { ...newPanel(), name: 'A' }, c = { ...newPanel(), name: 'B' };
  assert.throws(() => computeProject([a, b, c]), /Aynı adlı.*A/);
  assert.throws(() => projectBoq([a, b]), /Aynı adlı/);
  await assert.rejects(electricalReport([a, b]), /Aynı adlı/);
  const f = evaluate({ doc: null, project: { list: [a, b, c] } }, { packs: ['panel'] }).findings;
  assert.ok(f.some((x) => x.code === 'PNL.CALC' && /Aynı adlı/.test(x.message)));
  assert.ok(f.every((x) => x.refs?.panel !== 'A'));
});

test('motor katkısı: üst sınır KISADEVRE sonucunu kapsar; kesme kapasitesi aşılabiliyorsa uyarı', () => {
  const P = sanayi(), m = computeProject(P.list, P.source);
  const sc = scAnalyze(buildNetModel({ project: P }), { settings: { motors: 'on' } });
  for (const b of sc.buses) { const r = m.get(b.id.slice(2)); assert.ok(b.Ik3max / 1000 > r.Ik3 && b.Ik3max / 1000 <= r.Ik3 + r.IkMotor, b.id); }
  const kod = () => panelLevelIssues(P.list[0], computeProject(P.list, P.source).get('AGP'), String, (s) => s, () => '').map((q) => q.code);
  assert.ok(!kod().includes('PNL.ICNMOT'));
  P.list[0].Icn = 16; assert.ok(kod().includes('PNL.ICNMOT'));
});

test('pano ısıl hesabı, kayıp ve pano girişi aynı en yüklü faz akımını kullanır', () => {
  const list = konut(); list[0].ks = 0.8;
  const m = computeProject(list), r = m.get('ADP');
  near(panelLosses(list[0], r, fillDefaults({ useKs: true, rdf: 1 })).Imax, r.Imax, 5e-3); // üç fazlı satır 400/√3 = 230,9 V, faz akımı 230 V ile
  near(networkLosses(list, m, {}, {}).items.find((i) => i.key === 'm:ADP').I, r.Imax, 1e-9);
});

test('en küçük kısa devre akımı: pano cetveli ile IEC 60909 bileşen hesabı uyuşur, cetvel güvenli tarafta', () => {
  const P = sanayi(), m = computeProject(P.list, P.source), sc = scAnalyze(buildNetModel({ project: P }), { settings: { motors: 'off' } });
  for (const b of sc.buses) { const k = m.get(b.id.slice(2)).Ik1min / b.Ik1min; assert.ok(k <= 1 && k > 0.85, `${b.id} ${k}`); }
  const c = m.get('MCC').rows[2]; near(c.loop.Ikmin, (0.95 * 230) / (m.get('MCC').Ze + loop(55, 10)), 1e-9);
});

test('kablo adı: tek damarlı, iç içe paralel, damar notu, ayrı PE; paralel sayısı addan silinince n de silinir', () => {
  assert.equal(parseCableText('2x(3x(1x150))').n, 2); assert.equal(parseCableText('2xNYY 4x120').n, 2);
  assert.equal(parseCableText('NYY 4x120 （2 根并联）').n, 2); assert.equal(parseCableText('NYY 3x70/35 (2 damar)').n, 1);
  assert.equal(withSection('NYY 1x240', { S: 150, three: true }), 'NYY 1x150');
  assert.deepEqual(cableConflicts({ cable: 'NYY 3x95 + H07V 1x50', S: 95, phase: '3F' }), []);
  const c = { cable: '2x(5x120)', S: 120, n: 2 }; c.cable = '5x120'; applyCableText(c, '2x(5x120)'); assert.equal(c.n, undefined);
  const e = { cable: '5x150', S: 120, n: 2 }; applyCableText(e, '5x120'); assert.equal(e.n, 2, 'elle girilmiş n korunur');
  const l = cableLabel('2x(4x120) YVV', true, { S: 150, n: 3 }); assert.deepEqual([parseCableText(l).n, parseCableText(l).S], [3, 150]);
});

test('GUC yazımı ve okuması: yazılan değer 1000 kat okunmaz', () => {
  for (const W of [12.125, 5.143, 1200, 300, 0.5, 1234.567]) near(parsePowerW(powerText(W)), W, 2e-3);
});

test('hesap raporu bulguları çıktı dilinde', () => {
  const p = { ...newPanel(), circuits: [dv('1', 'L1', 9, 0.9, { L: 90, S: 1.5, cable: 'H07RN 3x1,5' })] }, r = computePanel(p).rows[0];
  const L = new URL('../src/locales/', import.meta.url), oku = (u) => JSON.parse(readFileSync(new URL(u, L), 'utf8'));
  addCatalog('en', Object.assign({}, ...readdirSync(new URL('en/', L)).filter((x) => x.endsWith('.json')).map((x) => oku('en/' + x))));
  try {
    setOutLang('en');
    const x = rowReportFinding(p, r);
    assert.match(x.message, /circuit 1/); assert.doesNotMatch(`${x.message} ${x.clause}`, /[ığşİ]|sınır|elle|kesit|Yönetmeli/);
    assert.ok(rowIssues(p, r).some((i) => /sınır/.test(i.text)), 'arayüz dili değişmez');
    const l = konut().slice(0, 2); for (const q of l) q.circuits = [];
    for (const q of l) assert.doesNotMatch(panelCsv(q, l), /[ığşİ]|besleme|Demet|üst pano/);
  } finally { setOutLang(null); }
});

test('.vcad kaydet/aç ve sekme değişimi pano sonuçlarını korur', async () => {
  const snap = (P) => JSON.stringify([...computeProject(P.list, P.source)].map(([k, r]) => [k, r.Pt, r.Imax, r.Ik3, r.cumFeedMax, r.rows.map((x) => [x.I, x.pct, x.IzC])]));
  const P = { ...sanayi(), cur: 0 }, s0 = snap(P);
  for (const zip of [false, true]) {
    const d = decodeVcad(encodeVcad(new CadDocument().toNative({ panels: P }), { zip }).data).obj;
    const doc = new CadDocument(); doc.loadNative(d, 'a.vcad'); assert.equal(snap(d.panels), s0);
  }
  const w = world(); await w.open('a.dxf', 'C:/a.dxf'); w.setProject(P);
  const ilk = w.tabs.active;
  await w.open('b.dxf', 'C:/b.dxf'); assert.notEqual(w.project, P);
  w.setProject({ list: konut(), cur: 0 });
  await w.tabs.switchTo(ilk); assert.equal(snap(w.project), s0);
});

// ---------------------------------------------------------------- ikinci inceleme
test('kablo adı: tip kodu başta değilse malzeme, tek damar takımı ve parantezsiz paralel yazım doğru okunur', () => {
  for (const s of ['2x NAYY 4x150', '2x(NAYY 4x150)', '3x240 NAYY', '3x(1x240) NA2XY', 'U1000 AR2V 4x95', 'YAKXS 4x120', 'AYKY 4x95']) assert.equal(materialOf(s), 'Al', s);
  for (const s of ['2xNYY 5x120', '4x120 N2XH', 'NAYLON kılıflı NYY 4x16']) assert.equal(materialOf(s), 'Cu', s);
  const q = (s) => { const p = parseCableText(s); return p && [p.cores, p.S, p.n, p.single]; };
  // üç / dört tek damar bir devredir: paralel sayılsaydı Iz′ 3-4 kat büyük çıkardı
  assert.deepEqual(q('3x NYA 1x240'), [3, 240, 1, true]); assert.deepEqual(q('4x(NYAF 1x95)'), [4, 95, 1, true]);
  assert.deepEqual(q('NYY 4x1x240'), [4, 240, 1, true]); assert.deepEqual(q('NYY 2x4x1x240'), [4, 240, 2, true]);
  assert.deepEqual(q('NYY 2x5x120'), [5, 120, 2, false]); assert.deepEqual(q('2x(NYY 5x120)'), [5, 120, 2, false]);
  assert.equal(q('LiYCY 4x2x0,5'), null); assert.equal(q('2x16x4'), null);
  for (const [a, b] of [['2x(5x120)', '5x120'], ['2x NYY 5x120', 'NYY 5x120'], ['YVV 2x5x120', 'YVV 5x120'], ['2x(NYY 5x120)', 'NYY 5x120'], ['NYY 5x120 (2 paralel)', 'NYY 5x120'], ['2x(3x(1x150))', '3x(1x150)'],
    ['N2XY 4x(1x240)', 'N2XY 4x(1x240)'], ['3x NYA 1x240', '3x NYA 1x240'], ['NYY 4x1x240', 'NYY 4x1x240'], ['NYY 2x4x1x240', 'NYY 4x1x240']]) assert.equal(stripParallel(a), b, a);
  assert.equal(parseCableText(cableLabel('YVV 2x5x120', true, { S: 150, n: 3 })).n, 3);
  const c = { cable: '2x(NAYY 4x150)', S: 16 }; applyCableText(c); assert.deepEqual([c.S, c.n, c.mat], [150, 2, 'Al']);
  const p = { ...newPanel(), name: 'P', circuits: [], feeder: { cable: 'NYY 2x5x120', S: 120, n: 2, L: 10 } };
  assert.equal(projectBoq([p]).rows.find((r) => r.unit === 'm').item, 'NYY 5x120');
});

test('kesit değişince azaltılmış PE Tablo 54.2’den yenilenir; eski kablonun büyük PE’si gizli kalmaz', () => {
  const c = { cable: 'NYY 3x95+50', S: 95, Spe: 50, phase: '3F' };
  setSection(c, 120); c.cable = cableName(c); assert.deepEqual([c.cable, c.Spe], ['NYY 3x120+70', 70]); // 120/2 = 60 → 70
  setSection(c, 95); c.cable = cableName(c); assert.deepEqual([c.cable, c.Spe], ['NYY 3x95+50', 50]);
  setSection(c, 16); c.cable = cableName(c); assert.deepEqual([c.cable, c.Spe], ['NYY 4x16', undefined]);
  assert.equal(withSection('NYCWY 4x95/50', { S: 120 }), 'NYCWY 4x120/70');
  assert.deepEqual(cableConflicts({ cable: 'NYY 5x16', S: 16, Spe: 50 }).map((q) => q.key), ['Spe']);
  const f = { cable: 'NYY 3x95+50', S: 95, Spe: 50 };
  applyCable(f, { id: 'k', kind: 'CABLE', series: 'NYY', electrical: { S_mm2: 16, cores: [5] } });
  assert.deepEqual([f.cable, f.S, f.Spe], ['NYY 5x16', 16, undefined]);
});

test('tek hat: tali pano çıkışları baraya bağlı; cetvel ve CSV korumanın seçildiği akımı ve paralel sayısını gösterir', () => {
  const list = konut(), doc = new CadDocument(), r = computeProject(list).get('ADP');
  list[1].feeder.n = 2;
  const E = panelEntities(doc, list[0], [0, 0], 1, list).entities;
  const bus = E.find((e) => e.type === 'LINE' && e.lineweight === 13), xs = E.filter((e) => e.type === 'INSERT').map((e) => e.insertionPoint.x);
  assert.equal(xs.filter((x) => x >= bus.startPoint.x && x <= bus.endPoint.x).length, xs.length, 'bara bütün çıkışları kapsar');
  assert.ok(E.some((e) => e.text === 'NYY 5x10 (2 paralel)'));
  const v = r.rows.find((x) => x.no === '→D2'), I = (0.6 * (600 / 0.95 + 4000 / 0.9 + 3000)) / 230; // tüm yük L1'de
  near(v.Imax, I, 1e-3);
  const hucre = panelCsv(list[0], list).split('\r\n').find((s) => s.includes('→D2')).split(';')[8];
  assert.equal(hucre, `"${I.toFixed(1).replace('.', ',')}"`);
});

test('DEVRE geri alınırken pano yeniden adlandırılmışsa doğru cetvel geri alınır', () => {
  const doc = new CadDocument(), pn = { ...newPanel(), name: 'D1', circuits: [] }, proj = { list: [pn] };
  commitWithPanels({ project: () => proj, saveProject() {} }, doc, 'DEVRE', [{ id: 'x1', before: null, after: ins(doc, 'VC_PRIZ_TOPRAKLI', 0, '1', '300') }], ['D1'], (p) => p.map((q) => syncPanel(q, doc, 0.001)));
  pn.name = 'Z'; const yeni = { ...newPanel(), name: 'D1' }; proj.list.push(yeni); const n = yeni.circuits.length;
  doc.undo(); assert.equal(pn.circuits.length, 0); assert.equal(yeni.circuits.length, n);
});

test('katalog metrajı paralel kabloyu n·L sayar', () => {
  const pn = { ...newPanel(), name: 'P', circuits: [{ ...newPanel().circuits[3], cableCatalogId: 'K', n: 3, L: 20 }], feeder: { cable: 'NYY 5x120', S: 120, n: 2, L: 15, cableCatalogId: 'F' } };
  const rows = resolveSource('bom').rows({ doc: new CadDocument(), project: { list: [pn] } }, { options: { panels: true } });
  assert.equal(rows.find((r) => r.catalogId === 'K')?.qty, 60); assert.equal(rows.find((r) => r.catalogId === 'F')?.qty, 30);
  assert.ok(catalogLinks([pn]).has('Kablolar|NYY 5x120'));
});

// ---------------------------------------------------------------- üçüncü inceleme
test('pano alanındaki eksi / sayı olmayan değer küçük sonucu "Uygun" göstermez', () => {
  const kod = (ch, fch = {}) => {
    const p = { ...newPanel(), name: 'A', Ze: 0.2, ...ch }; p.feeder = { ...p.feeder, ...fch };
    return evaluate({ doc: null, project: { list: [p] } }, { packs: ['panel'] }).findings.filter((x) => x.code === 'PNL.PDATA').map((x) => x.message);
  };
  assert.deepEqual(kod({}), []); assert.deepEqual(kod({ ks: '', limitTotal: '', Ze: '', x: '' }), [], 'boş alan varsayılandır');
  for (const ch of [{ ks: -0.5 }, { ks: 0 }, { ks: '0,7' }, { Ze: -1 }, { mainIn: -10 }, { limitTotal: -1 }, { ambient: 'a' }]) assert.equal(kod(ch).length, 1, JSON.stringify(ch));
  for (const ch of [{ L: -30 }, { L: '30,5' }, { S: -16 }, { n: 2.6 }]) assert.equal(kod({}, ch).length, 1, JSON.stringify(ch));
  assert.match(kod({ ks: -0.5 })[0], /ks = -0,5/);
  assert.equal(panelDataProblem({ feeder: { L: -1 } }, false), '', 'tali panonun beslemesi üst pano satırında denetlenir');
  // satır: kesirli paralel sayısı (2,6 → 3 kablo sayılırdı) ve bilinmeyen eğri (K: 8–14·In, B gibi 5·In alınırdı)
  const p = newPanel();
  for (const ch of [{ n: 2.6 }, { curve: 'K' }]) { const q = { ...p, circuits: [{ ...p.circuits[0], ...ch }] }; assert.ok(rowIssues(q, computePanel(q).rows[0]).some((i) => i.kind === 'data'), JSON.stringify(ch)); }
});

test('GUC boş bırakılmış sembol 0 W sayılmaz: P korunur, bildirilir', () => {
  const doc = new CadDocument(), pn = { ...newPanel(), name: 'D1', circuits: [{ no: '1', desc: '', phase: 'L1', P: 1.5, L: 5, cos: 0.9, S: 2.5, cable: 'NYM 3x2,5' }] };
  const add = (id, no, W) => ({ id, before: null, after: ins(doc, 'VC_PRIZ_TOPRAKLI', 0, no, W) });
  doc.commit('x', [add('a', '1', '300'), add('b', '1', ''), add('c', '2', '600'), add('d', '2', ' ')]);
  const r = syncPanel(pn, doc, 0.001);
  assert.equal(pn.circuits[0].P, 1.5); assert.equal(pn.circuits[1].P, 0.6, 'yeni satır: okunabilenlerin toplamı');
  assert.equal(r.changes.filter((s) => /boş ya da okunamadı/.test(s)).length, 2);
  assert.deepEqual(auditInstallation(doc, { list: [pn] }).unsynced, [], 'aktarılamayan P güncel değil diye yazılmaz');
});

test('ilişkili dizi içindeki yükler: P sessizce küçülmez, denetimde yazılır, parçalanınca sayılır', () => {
  const doc = new CadDocument(), pn = { ...newPanel(), name: 'D1', circuits: [] };
  doc.commit('x', ['a', 'b', 'c'].map((id, i) => ({ id, before: null, after: ins(doc, 'VC_PRIZ_TOPRAKLI', i * 1000, '1', '300') })));
  syncPanel(pn, doc, 0.001); assert.equal(pn.circuits[0].P, 0.9);
  createRectArray(doc, ['a', 'b'], { rows: 2, cols: 3, rowSpacing: 1000, colSpacing: 3000, angle: 0 }, { assoc: true });
  const r = syncPanel(pn, doc, 0.001);
  assert.equal(pn.circuits[0].P, 0.9, 'çizimde 13 priz var; 0,3 kW yazılmaz'); assert.ok(r.changes.some((s) => /12 sembol blok ya da ilişkili dizi/.test(s)));
  assert.equal(auditInstallation(doc, { list: [pn] }).nested[0].n, 12);
  doc.undo(); assert.equal(nestedCircuits(doc).size, 0); syncPanel(pn, doc, 0.001); assert.equal(pn.circuits[0].P, 0.9);
  // dış referanstaki semboller başka çizimindir
  doc.blocks.set('ALT', { name: 'ALT', _xref: { path: 'alt.dxf' }, basePoint: { x: 0, y: 0 }, entities: [structuredClone(doc.items.get('a').e)] });
  doc.commit('y', [{ id: 'z', before: null, after: { type: 'INSERT', layer: '0', name: 'ALT', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 } }]);
  assert.equal(nestedCircuits(doc).size, 0);
});

test('güzergâh etiketi: pano adında boşluk; çok nesneli çizimde etiketler bir kez taranır', () => {
  assert.equal(labelKey('Zemin Kat/3  NYM 3x2,5'), 'Zemin Kat/3'); assert.equal(labelKey('TP-1/3 NYM 3x1,5'), 'TP-1/3'); assert.equal(labelKey('Zemin Kat/3'), 'Zemin Kat/3'); assert.equal(labelKey('açıklama'), null);
  const doc = new CadDocument(), ch = [], N = 400;
  for (let i = 0; i < N; i++) {
    ch.push({ id: `r${i}`, before: null, after: { type: 'LWPOLYLINE', layer: LINYE_LAYER, flag: 0, vertices: [{ x: 0, y: i * 500 }, { x: 3000 + i, y: i * 500 }] } });
    ch.push({ id: `t${i}`, before: null, after: { type: 'TEXT', layer: LINYE_LAYER, text: `Zemin Kat/${i}  NYM 3x2,5`, startPoint: { x: 900, y: i * 500 + 40 }, endPoint: { x: 900, y: i * 500 + 40 }, textHeight: 100, rotation: 0 } });
  }
  doc.commit('x', ch);
  let okuma = 0; const items = doc.items, get = items.get; items.get = function (k) { okuma++; return get.call(this, k); };
  const L = routeLengths(doc); items.get = get;
  assert.equal(L.size, N); near(L.get('Zemin Kat/7'), 3007, 1e-9); assert.equal(circuitOfRoute(doc, doc.items.get('r7').e), 'Zemin Kat/7');
  assert.ok(okuma <= 5 * ch.length, `her güzergâh bütün çizimi taramaz (${okuma})`);
});
