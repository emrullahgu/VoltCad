// Bara kanalı dalı (src/net/busway.js), ağ modeli dal tipi (src/net/model.js), yük akışı / kısa devre bağlantısı ve
// yangın dayanımı kuralı (src/rules/fire.js) — Dalga 3B "busbar". Örnek tipler ve proje KURGUSALDIR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { voltageDrop } from '../src/calc.js';
import {
  SAMPLE_TYPES, normalizeBuswayType, buswayFromRecord, normBuswayRef, buswayRefFromType, buswayZ, buswaySeqZ, buswayImpedance,
  buswayDrop, buswayCheck, kTemp, projectBusways,
} from '../src/net/busway.js';
import { buildNetModel, branchType, BRANCH_TYPES } from '../src/net/model.js';
import { runLoadFlow } from '../src/net/loadflow.js';
import { scAnalyze } from '../src/net/shortcircuit.js';
import { newPanel, computeProject } from '../src/panel.js';
import { parseFireClass, fireFindings, fireZoneDrop, safetyCategory, normalizeFireRule, registerFirePack } from '../src/rules/fire.js';
import { registerBusbarPack } from '../src/rules/busbar.js';
import { evaluate } from '../src/rules.js';
import { registry, setHost } from '../src/ext-api.js';

const near = (a, b, rel = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= rel * Math.max(1e-12, Math.abs(b)), `${msg} ${a} ≠ ${b}`);
const T630 = SAMPLE_TYPES[1];

test('ΔU kabloyla aynı bağıntıdan (calc.js voltageDrop) — eşdeğer iletken', () => {
  // 95 mm² Cu kablo: R′ = 1/(56·95) Ω/m, x = 0,08 Ω/km → aynı R′/X′ değerli bara kanalı
  const bw = { R20: 1000 / (56 * 95), X: 0.08, mat: 'Cu', In: 250 };
  for (const [I, cos, L] of [[150, 0.85, 100], [80, 0.95, 42], [230, 0.7, 7]]) {
    const cab = voltageDrop({ phase: 3, U: 400, I, cosphi: cos, L, S: 95, mat: 'Cu', x: 0.08 });
    const d = buswayDrop({ bw, L, I, cos, U: 400 });
    near(d.pct, cab.pct, 1e-9, 'pct'); near(d.dU, cab.dU, 1e-9, 'dU');
    // açık bağıntı: √3·I·L·(R′cosφ + X′sinφ)
    const sin = Math.sqrt(1 - cos * cos);
    near(d.dU, Math.sqrt(3) * I * L * ((bw.R20 / 1000) * cos + (bw.X / 1000) * sin), 1e-9, 'açık');
  }
  // tek fazlı aynı bağıntı (2·I·…)
  const c1 = voltageDrop({ phase: 1, U: 230, I: 20, cosphi: 0.9, L: 30, S: 95, mat: 'Cu', x: 0.08 });
  near(buswayDrop({ bw, L: 30, I: 20, cos: 0.9, U: 230, phase: 1 }).pct, c1.pct);
  // eşit dağılmış yük k = 0,5 ve çıkış listesi (bölüm bölüm)
  const end = buswayDrop({ bw: T630, L: 60, I: 400, cos: 0.9 });
  near(buswayDrop({ bw: T630, L: 60, I: 400, cos: 0.9, dist: 'uniform' }).pct, end.pct / 2);
  const taps = [{ pos: 20, I: 100 }, { pos: 40, I: 100 }, { pos: 60, I: 100 }];
  const t = buswayDrop({ bw: T630, L: 60, cos: 0.9, taps });
  const seg = (I, L) => buswayDrop({ bw: T630, L, I, cos: 0.9 }).dU;
  near(t.dU, seg(300, 20) + seg(200, 20) + seg(100, 20));
  assert.equal(t.segments.length, 3);
});

test('tip verisi, empedans ve sıfır bileşen', () => {
  assert.equal(normalizeBuswayType({ id: 'X', In: 100 }), null); // R20 zorunlu
  assert.equal(normalizeBuswayType({ In: 100, R20: 0.1 }), null); // id zorunlu
  const t = normalizeBuswayType({ id: 'K1', In: '630', R20: '0,11', X: 0.06, Icw: 25, kT: [[40, 0.9], [35, 1]], bogus: 1 });
  assert.deepEqual([t.In, t.R20, t.bogus, t.kT[0][0]], [630, 0.11, undefined, 35]);
  near(kTemp(t, 37.5).k, 0.95, 1e-12);
  // katalog BUSWAY kaydı (src/catalog.js biçimi)
  const rec = { id: 'user:bk1', kind: 'BUSWAY', description: 'BK 800', electrical: { In: [800], R20_ohm_km: 0.08, X_ohm_km: 0.04, Icw_kA: 30, Ipk_kA: 63, mat: 'Al' }, source: { type: 'user' } };
  const fr = buswayFromRecord(rec);
  assert.deepEqual([fr.id, fr.In, fr.R20, fr.X, fr.Icw, fr.Ipk, fr.mat], ['user:bk1', 800, 0.08, 0.04, 30, 63, 'Al']);
  assert.equal(buswayFromRecord({ kind: 'CABLE' }), null);
  // empedans: R(θ) = R′20·(1 + α(θ − 20))·L
  const z = buswayZ(T630, { L: 100, theta: 70 });
  near(z.R, (0.11 / 1000) * 100 * (1 + 0.00403 * 50));
  near(z.X, 0.006);
  const s = buswaySeqZ(T630, { L: 100 });
  near(s.Z0.R, s.Z1.R + 3 * (0.12 / 1000) * 100);
  near(s.Z0.X, 4 * s.Z1.X); // X0 verilmezse 4·X1 (kabloyla aynı kabul)
  const lf = buswayImpedance({ ...T630, L: 50 }, { theta: 55 });
  assert.equal(lf.ok, true); near(lf.Z.re, buswayZ(T630, { L: 50, theta: 55 }).R); near(lf.Z.im, (0.06 / 1000) * 50);
  assert.equal(buswayImpedance({ ...T630 }, {}).ok, false); // uzunluk yok
  // satır başvurusu: tip kopyası + L
  const ref = buswayRefFromType(T630, { dist: 'uniform' });
  const n = normBuswayRef(ref, 35);
  assert.deepEqual([n.type, n.L, n.dist, n.sample], [T630.id, 35, 'uniform', true]);
  assert.equal(normBuswayRef(null, 10), null);
});

test('bara kanalı denetimi: anma, Icw (I²t), Ipk, ΔU sınırı', () => {
  const bw = { ...normalizeBuswayType({ id: 'K', In: 400, R20: 0.2, X: 0.1, Icw: 10, tcw: 1, Ipk: 20, kT: [[35, 1], [45, 0.8]] }) };
  const ok = buswayCheck({ bw, L: 40, Ib: 300, cos: 0.9, U: 400, Ta: 35, IkStart: 8, ipStart: 16, duMax: 3 });
  assert.equal(ok.pass, true, JSON.stringify(ok.checks));
  const hot = buswayCheck({ bw, L: 40, Ib: 350, cos: 0.9, Ta: 45 }); // Iz = 400·0,8 = 320
  assert.equal(hot.checks.rating, false); near(hot.rating.Iz, 320);
  const sc = buswayCheck({ bw, L: 40, Ib: 100, IkStart: 9, tk: 1.5, ipStart: 21 }); // 81·1,5 = 121,5 > 100
  assert.equal(sc.checks.icw, false); assert.equal(sc.checks.ipk, false);
  const sc2 = buswayCheck({ bw, L: 40, Ib: 100, IkStart: 9, tk: 1.2 }); // 97,2 ≤ 100
  assert.equal(sc2.checks.icw, true);
  const du = buswayCheck({ bw, L: 400, Ib: 380, cos: 0.9, duMax: 1 });
  assert.equal(du.checks.drop, false);
  // kaynak empedansından kanal başı / uç kısa devre
  const zs = buswayCheck({ bw, L: 50, Ib: 100, Zs: { R: 0.002, X: 0.008 } });
  assert.ok(zs.sc.IkStart > zs.sc.IkEnd && zs.sc.IkEnd > 0);
  near(zs.sc.IkStart, (1.1 * 400) / (Math.sqrt(3) * Math.hypot(0.002, 0.008)) / 1000, 1e-9);
  // örnek tip uyarısı
  assert.ok(buswayCheck({ bw: { ...T630 }, L: 10, Ib: 10 }).warnings.some((w) => /KURGUSAL/.test(w)));
  assert.equal(buswayCheck({ bw: { id: 'x' }, L: 10 }).ok, false);
});

// ---------------------------------------------------------------- ağ modeli, yük akışı, kısa devre

function sampleProject({ busway = true } = {}) {
  const a = newPanel(); a.name = 'ADP'; a.feeder.L = 30;
  a.circuits = [
    { no: '1', desc: 'Acil aydınlatma', kind: 'aydinlatma', phase: 'L1', P: 0.5, cos: 0.95, L: 30, cable: 'NHXH 3x1,5', S: 1.5, curve: 'B', In: 10 },
    { no: '2', desc: 'Yangın pompası', kind: 'motor', phase: '3F', P: 15, cos: 0.85, L: 40, cable: 'NHXH 4x10', S: 10, curve: 'D', In: 40, fireClass: 'PH30' },
    { no: '3', desc: 'Priz', kind: 'priz', phase: 'L2', P: 2, cos: 0.9, L: 20, S: 2.5, curve: 'B', In: 16 },
  ];
  const k = newPanel(); k.name = 'KAT1'; k.parent = 'ADP';
  k.circuits = [{ no: '1', desc: 'Kat yükü', kind: 'diger', phase: '3F', P: 60, cos: 0.9, L: 10, S: 16, In: 125 }];
  k.feeder = { ...k.feeder, L: 50, S: 95, mat: 'Cu' };
  if (busway) k.feeder.busway = buswayRefFromType(T630);
  return { list: [a, k], source: { SkQ: 500, Sr: 1000, uk: 6, Pk: 10.5, Ur: 400, c: 1.1 }, ext: {} };
}

test('ağ modeli: busway dal tipi; yük akışı ve kısa devre empedansı bara kanalından', () => {
  assert.equal(BRANCH_TYPES.busway, 'Bara kanalı');
  const P = sampleProject();
  const M = buildNetModel({ project: P });
  const b = M.branches.get('B:ADP/→KAT1');
  assert.equal(b.kind, 'feeder'); // eski tüketiciler için tür değişmez
  assert.equal(branchType(b), 'busway'); assert.equal(b.busway.L, 50); assert.equal(b.busway.type, T630.id);
  // geri uyum: busway alanı yoksa dal kablo, `type` alanı eklenmez
  const M0 = buildNetModel({ project: sampleProject({ busway: false }) });
  const b0 = M0.branches.get('B:ADP/→KAT1');
  assert.equal(b0.type, undefined); assert.equal(branchType(b0), 'cable');
  // yük akışı dal empedansı = buswayImpedance (θ = ΔU sıcaklığı)
  const L = runLoadFlow({ M });
  const lb = L.net.branches.find((x) => x.id === 'B:ADP/→KAT1');
  const z = buswayImpedance(b.busway, { theta: L.settings.thetaVd });
  near(lb.Z.re, z.Z.re); near(lb.Z.im, z.Z.im);
  assert.match(lb.meta.cable, /bara kanalı/);
  // kısa devre: KAT1 baradaki Z1 = ADP Z1 + bara kanalı Z1 (en büyük akım, 20 °C)
  const R = scAnalyze(M);
  const adp = R.buses.find((x) => x.id === 'P:ADP').atMax, kat = R.buses.find((x) => x.id === 'P:KAT1').atMax;
  const zb = buswaySeqZ(b.busway, { theta: 20 }).Z1;
  near(kat.Z1.R, adp.Z1.R + zb.R, 0.02, 'R'); near(kat.Z1.X, adp.Z1.X + zb.X, 0.02, 'X');
  // kablo yerine bara kanalı: aynı uzunlukta 95 mm² kabloya göre farklı (daha büyük) akım
  const R0 = scAnalyze(M0);
  assert.ok(R.buses.find((x) => x.id === 'P:KAT1').Ik3max > R0.buses.find((x) => x.id === 'P:KAT1').Ik3max);
  // proje taraması
  const rows = projectBusways(P, computeProject(P.list, P.source));
  assert.equal(rows.length, 1); assert.equal(rows[0].where, 'feeder'); assert.equal(rows[0].check.ok, true);
  assert.ok(rows[0].check.sc.IkStart > rows[0].check.sc.IkEnd);
});

// ---------------------------------------------------------------- yangın dayanımı

test('yangın sınıfı ayrıştırma ve güvenlik kategorisi', () => {
  const c = parseFireClass('PH120/E90');
  assert.deepEqual([c.cableMin, c.systemMin, c.recognized], [120, 90, true]);
  assert.equal(parseFireClass('FE180').cableMin, 180);
  assert.equal(parseFireClass('NYM').recognized, false);
  assert.equal(parseFireClass('').recognized, false);
  const R = normalizeFireRule(null);
  assert.equal(safetyCategory({ desc: 'ACİL AYDINLATMA Kat 2' }, R).id, 'acil-aydinlatma');
  assert.equal(safetyCategory({ desc: 'Duman tahliye fanı' }, R).id, 'duman-kontrol');
  assert.equal(safetyCategory({ desc: 'Priz' }, R), null);
  assert.equal(safetyCategory({ desc: 'Acil aydınlatma', safety: 'yok' }, R), null);
  assert.equal(safetyCategory({ desc: 'Pompa', safety: 'yangin-pompasi' }, R).auto, false);
  assert.equal(safetyCategory({ desc: 'Acil aydınlatma' }, normalizeFireRule({ autoDetect: false })), null);
});

test('YANGIN.KABLO / SINIF / SISTEM / DU ve bara kanalı sınıfı', () => {
  const P = sampleProject();
  // kural yok: yalnız sınıf tanımlı olmalı → acil aydınlatma YANGIN.KABLO; pompa PH30 uygun
  let F = fireFindings(P, computeProject(P.list, P.source));
  assert.deepEqual(F.map((x) => `${x.code}@${x.refs.circuit}`), ['YANGIN.KABLO@1']);
  // proje kuralı: pompa ≥ 90 dk, duman sistem E zorunlu
  P.ext.fire = { cats: { 'yangin-pompasi': { minMinutes: 90 }, 'acil-aydinlatma': { system: true } } };
  P.list[0].circuits[0].fireClass = 'PH60';
  F = fireFindings(P, computeProject(P.list, P.source));
  assert.deepEqual(F.map((x) => x.code).sort(), ['YANGIN.SINIF', 'YANGIN.SISTEM']);
  P.list[0].circuits[0].fireClass = 'E30'; P.list[0].circuits[1].fireClass = 'PH120';
  assert.deepEqual(fireFindings(P, computeProject(P.list, P.source)), []);
  // pano adı güvenlik servisi + bara kanalı besleme: sınıf bara kanalından okunur
  P.list[1].name = 'YANGIN POMPA PANOSU'; P.list[1].circuits[0].desc = 'Pompa motoru';
  F = fireFindings(P, computeProject(P.list, P.source));
  assert.deepEqual(F.map((x) => `${x.code}@${x.refs.panel}`), ['YANGIN.KABLO@YANGIN POMPA PANOSU']);
  assert.equal(F[0].data.media, 'busway');
  P.list[1].feeder.busway.fireClass = 'E90';
  assert.deepEqual(fireFindings(P, computeProject(P.list, P.source)), []);
  // S13: yangın bölgesinde sıcak iletken
  const row = { L: 40, S: 10, mat: 'Cu', fe: { Lfire: 20, thetaFire: 750 } };
  const z = fireZoneDrop({ row, I: 30, U: 400, cos: 0.85, phase: 3 });
  near(z.factor, 1 + 0.5 * ((1 + 0.00393 * 730) - 1), 1e-12);
  assert.ok(z.pct > z.pctNormal * 2);
  P.ext.fire.duMax = 1;
  P.list[0].circuits[1].fe = { Lfire: 30, thetaFire: 750 };
  F = fireFindings(P, computeProject(P.list, P.source));
  assert.deepEqual(F.map((x) => x.code), ['YANGIN.DU']);
  // bara kanalında iki parçalı direnç
  const zb = fireZoneDrop({ row: { L: 60, busway: { ...T630 }, fe: { Lfire: 30, thetaFire: 500 } }, I: 300, U: 400, cos: 0.9 });
  assert.ok(zb.factor > 1.5);
});

test('kural paketleri motorla çalışır (fire, busbar)', () => {
  registerFirePack(); registerBusbarPack();
  const P = sampleProject();
  const E = evaluate({ project: P }, { packs: ['fire', 'busbar'] });
  assert.deepEqual(E.errors, []);
  const codes = E.findings.map((f) => f.code).sort();
  assert.deepEqual(codes, ['BARA.KANAL.ORNEK', 'YANGIN.KABLO']);
  const k = E.findings.find((f) => f.code === 'YANGIN.KABLO');
  assert.equal(k.refs.panel, 'ADP'); assert.equal(k.refs.circuit, '1'); assert.equal(k.severity, 'error');
  assert.ok(k.clause.length > 0);
});

// ---------------------------------------------------------------- arayüz (sahte DOM)

function el(tag, attrs = {}, ...kids) {
  const e = { tag, attrs: attrs || {}, children: [], value: attrs?.value ?? '', checked: !!attrs?.checked,
    append(...k) { this.children.push(...k.flat().filter((x) => x != null && x !== false)); },
    replaceChildren(...k) { this.children = k.flat().filter((x) => x != null && x !== false); },
    set textContent(t) { this.children = [String(t)]; }, get textContent() { return this.children.map((c) => (typeof c === 'string' ? c : c?.textContent ?? '')).join(''); } };
  e.append(...kids);
  return e;
}
const walk = (n, fn) => { if (!n || typeof n !== 'object') return; fn(n); for (const c of n.children || []) walk(c, fn); };
const find = (root, pred) => { let r = null; walk(root, (n) => { if (!r && pred(n)) r = n; }); return r; };

test('arayüz: pencereler açılır, açmak projeyi değiştirmez; atama ve rapor bölümü', async () => {
  const proj = sampleProject({ busway: false });
  proj.cur = 0;
  let saved = 0;
  const H = { project: () => proj, saveProject() { saved++; }, h: el, fmt: (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : (+v).toFixed(d)), toast() {}, $: () => null, editor: { run() {} }, lastForm: null,
    openDlg(cb) { return new Promise((resolve) => { const f = el('form'); H.lastForm = f; cb(f, resolve, () => {}); }); } };
  setHost(H);
  const ext = await import('../src/ext/busbar.js');
  for (const c of ['BARAKUVVET', 'BARAKANALI', 'YANGINKURAL', 'BUSBARFORCE', 'BUSWAY', 'FIRERULE']) assert.ok(registry.commands[c], c);
  const before = JSON.stringify(proj);
  registry.actions.busbarforce();
  assert.ok(find(H.lastForm, (n) => n.attrs?.['data-bb'] === 'verdict' || /Hesap yapılamadı/.test(n.textContent || '')));
  const prevForm = H.lastForm;
  registry.actions.busway(); // pencere kapanınca çözülür: beklenmez
  for (let i = 0; i < 200 && H.lastForm === prevForm; i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(find(H.lastForm, (n) => n.attrs?.['data-bw'] === 'apply'));
  registry.actions.firerule();
  assert.ok(find(H.lastForm, (n) => n.attrs?.['data-fr'] === 'table'));
  assert.equal(JSON.stringify(proj), before, 'pencereleri açmak projeyi değiştirmemeli');
  // atama: KAT1 beslemesine örnek tip
  assert.equal(ext.assignBusway(proj.list[1], null, T630, { dist: 'uniform' }), true);
  assert.equal(proj.list[1].feeder.busway.type, T630.id); assert.equal(proj.list[1].feeder.busway.dist, 'uniform');
  assert.equal(ext.assignBusway(proj.list[1], null, null), true);
  assert.equal(proj.list[1].feeder.busway, undefined);
  // rapor bölümü (işaretli pano + bara kanalı)
  ext.assignBusway(proj.list[1], null, T630);
  proj.ext.busbar = { panels: { ADP: { ipFrom: 'manual', ip: 30, a: 0.2, l: 0.8, b: 60, d: 10, report: true } } };
  proj.ext.busway = { types: [], settings: {}, report: true };
  const calls = [];
  const D = { heading: (t) => calls.push(['h', t]), para: (t) => calls.push(['p', t]), table: (c, r) => calls.push(['t', r.length]), kv: () => {} };
  ext.reportSection(D, { issues: [] });
  assert.ok(calls.some(([k, t]) => k === 'h' && /IEC 60865-1/.test(t)));
  assert.ok(calls.some(([k, t]) => k === 'h' && /Bara kanalları/.test(t)));
  assert.ok(saved >= 0);
});
