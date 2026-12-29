// tam16 bağımsız denetimi: harmonikli besleme, pano içi nötr, aynı kaynağın iki kök panosu, gücü girilmemiş trafo, üst sınır akım ve Icn,
// açma verisi olmayan cihazların tek bulgusu, başka sekmedeki değişiklik. Beklenen değerler elle hesaplandı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './_diyalog.js';
import '../src/ext/harmonics.js';
import { registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { runDimension } from '../src/ext/dimension.js';
import { DEFAULTS as HARM } from '../src/harmonics.js';
import { newPanel, computeProject, panelStatus } from '../src/panel.js';
import { panelLosses, fillDefaults } from '../src/thermal.js';
import { buildNetModel } from '../src/net/model.js';
import { assessDg } from '../src/net/dergen.js';
import { scanFaults } from '../src/net/faultsim.js';
import { panelNetSc } from '../src/net/shortcircuit.js';
import { icnStatus } from '../src/rules/panel-level.js';
import { resultWatch } from '../src/resultwatch.js';
import '../src/ext/rules.js'; // registry.rulesProject proje kaydını bildirir

const yakin = (a, b, tol = 1e-3) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const pano = (name, circuits = [], o = {}) => ({ ...newPanel(), name, ks: 1, method: 'C', ambient: 30, group: 1, Ze: 0.05, Ik3: 6, Icn: 10, supply: 'trafo', feeder: { cable: '', L: 5, S: 50, mat: 'Cu' }, circuits, ...o });
// P = √3·400·30 = 20,7846 kW → Ib = 30 A
const devre = (no, o = {}) => ({ no, desc: `Yük ${no}`, kind: 'diger', phase: '3F', P: 20.7846, cos: 1, L: 10, cable: 'NYY 5x6', S: 6, curve: 'C', In: 32, rcd: false, ...o });
const yuk = (name, pct) => ({ name, n: 1, mode: 'I', I1: 30, P: '', cos: 1, spec: 'table', pct });
const kur = (list, loads) => { const H = setup(list); if (loads) H.project().ext = { harmonics: { ...structuredClone(HARM), loads } }; return H; };
const satir = (list, loads, no) => { kur(list, loads); return runDimension({ checkOnly: true, sizeLock: true }).rows.find((r) => r.no === no); };

test('1: tali pano beslemesi: alt devrenin bilinen harmoniği toplanınca aşılıyorsa "uygun" değildir; kendi satırı ya da yeterli şalter sonucu verir', () => {
  const list = (In) => [pano('ADP'), pano('TP', [devre('1')], { parent: 'ADP', feeder: { cable: 'NYY 4x16', L: 5, S: 16, mat: 'Cu', In } })];
  const a = satir(list(32), [yuk('TP/1', { 5: 100 })], '→TP').criteria.c1; // 30·√2 = 42,4 A > 32 A
  assert.equal(a.status, 'unchecked'); assert.match(a.lines.join('\n'), /Alt panodaki devrelerin harmoniği.*THDi = %100.*ADP\/→TP/);
  assert.equal(satir(list(63), [yuk('TP/1', { 5: 100 })], '→TP').criteria.c1.status, 'ok');
  assert.equal(satir(list(32), [yuk('TP/1', { 5: 100 }), yuk('ADP/→TP', { 5: 10 })], '→TP').criteria.c1.status, 'ok');
  assert.equal(satir(list(32), null, '→TP').criteria.c1.status, 'ok');
});

test('1: bağlanamayan satır tek fazlı devreyi de "uygun" bırakmaz; elle girilen THDi3 satırın THDi\'sinden büyükse o sayılır', () => {
  const tek = () => [pano('ADP', [devre('1', { phase: 'L1', P: 6.9, cable: 'NYM 3x6' })])]; // 6900 / 230 = 30 A
  assert.equal(satir(tek(), [yuk('Sürücü', { 5: 100 })], '1').criteria.c1.status, 'unchecked');
  assert.equal(satir(tek(), [yuk('Sürücü', { 5: 10 })], '1').criteria.c1.status, 'ok'); // 30,15 A ≤ 32 A
  const r = satir([pano('ADP', [devre('1', { thd3: 40 })])], [yuk('ADP/1', { 5: 10 })], '1');
  yakin(r.Irms, 32.311); assert.equal(r.criteria.c1.status, 'bad'); // 30·√1,16 = 32,31 A > 32 A
});

test('1: cos φ < 1 iken toplam güç katsayısının harmoniği iki kez saydığı kullanıcıya yazılır', () => {
  const not = (cos) => satir([pano('ADP', [devre('1', { cos })])], [yuk('ADP/1', { 5: 30 })], '1').notes.join('\n');
  assert.match(not(0.9), /iki kez sayılmıştır/); assert.doesNotMatch(not(1), /iki kez/);
});

test('2: tek fazlı yükün 5. harmoniği nötrden de döner', () => {
  const list = [pano('ADP', [devre('1', { phase: 'L1', P: 6.9 })])]; kur(list, [yuk('ADP/1', { 5: 100 })]);
  const q = panelLosses(list[0], computeProject(list, null).get('ADP'), fillDefaults({ Lw: 1, rdf: 1 })).rows.find((r) => r.key === 'feed');
  yakin(q.Pcalc, 2 * 1800 * 0.41258e-3); // faz² = nötr² = 900·2 = 1800 A²; R70(50 mm²) = 0,41258 mΩ/m
});

const F0 = { L: 0, S: 240, mat: 'Cu' }, P = (o) => Object.assign(newPanel(), { ks: 1, circuits: [] }, o);
const yuk90 = { no: '1', desc: 'Yük', kind: 'priz', phase: '3F', P: 90, cos: 1, L: 0, S: 16, cable: 'NYY 5x16', curve: 'C', In: 32 };
const kaynak = (id, kind, bus, params) => ({ id, kind, name: id, bus, params: { Ur: 400, ...params } });
const dg = (list, sources, settings, source = { SkQ: 500, Sr: 400, uk: 4, Pk: 4.6, Ur: 400 }) => assessDg({ M: buildNetModel({ project: { list, source }, net: { version: 1, system: 'TN-S', couplings: [], sources } }), settings: { minLoad: 100, exportLimit: 20, ...settings } });

test('4: aynı trafodan beslenen iki kök pano: bağlantı noktasında yalnız o panonun gücü sayılır', () => {
  const list = () => [P({ name: 'A', feeder: F0 }), P({ name: 'G', parent: 'A', feeder: F0 }), P({ name: 'B', feeder: F0, circuits: [yuk90] })], pv = [kaynak('PV', 'pv', 'G', { Sr: 60 })];
  const A = dg(list(), pv, { pcc: 'A' }); yakin(A.export.P, 60); assert.equal(A.export.ok, false); // trafonun toplamı −30 kW'tı: "uygun"
  const B = dg(list(), pv, { pcc: 'B' }); yakin(B.export.P, -90); assert.equal(B.export.ok, true);
  yakin(dg(list(), pv, { pcc: null }).export.P, -30); // kaynak seçiliyken trafonun kendisi
});

test('4: gücü girilmemiş trafodaki evirici: trafo payı "uygun" değildir, kanıtlanmış aşım kalır', () => {
  const list = () => [P({ name: 'A', feeder: F0 }), P({ name: 'B', feeder: F0 })], t2 = kaynak('T2', 'mvtrafo', 'B', { Sr: '', uk: 5, Pk: 10, SkQmax: 500 });
  const pay = (pv) => dg(list(), [t2, ...pv], { pcc: 'A' }).checks.find((c) => c.id === 'TR.TRAFO.PAY');
  const a = pay([kaynak('PV', 'pv', 'B', { Sr: 300 })]); assert.equal(a.ok, null); assert.match(a.note, /trafo gücü Sr girilmemiş: T2/);
  assert.equal(pay([kaynak('PV', 'pv', 'A', { Sr: 60 })]).ok, true); // 60 / 400 = %15
  assert.equal(pay([kaynak('PV', 'pv', 'B', { Sr: 300 }), kaynak('PV2', 'pv', 'A', { Sr: 390 })]).ok, false); // 390 / 400 = %97,5
});

test('5: boyu girilmemiş kabloyla bulunan Ik3 Icn\'i aşıyorsa PANO ve GESBAGLANTI "kontrol edilemedi" der; veri tamamsa uygunsuzluk kesindir', () => {
  const source = { SkQ: 500, Sr: 1000, uk: 6, Pk: 10, Ur: 400 }, list = (L) => [P({ name: 'A', Icn: 10, feeder: { cable: 'NYY 4x240', L, S: 240, mat: 'Cu' }, circuits: [yuk90] })];
  const bak = (L) => { const l = list(L), res = computeProject(l, source), A = dg(l, [kaynak('PV', 'pv', 'A', { Sr: 60 })], {}, source); return { q: panelStatus(l[0], res.get('A')), s: icnStatus(l[0], res.get('A')), b: A.sc.buses[0], i: A.issues.map((x) => `${x.code} ${x.text}`).join('\n') }; };
  const u = bak(''); assert.deepEqual([u.s.ok, u.s.why, u.b.okBefore, u.b.okAfter], [null, 'upper', null, null]);
  assert.ok(u.q.level.some((x) => x.code === 'PNL.ICN' && !x.bad && /Kesme kapasitesi kontrol edilemedi: Ik3 en çok/.test(x.text)));
  assert.match(u.i, /GEN\.INPUT A: Kesme kapasitesi kontrol edilemedi.*kablo uzunluğu/); assert.doesNotMatch(u.i, /GEN\.ICN/);
  const k = bak(5); assert.deepEqual([k.s.ok, k.b.okBefore, k.b.okAfter], [false, false, false]); assert.ok(k.q.level.some((x) => x.code === 'PNL.ICN' && x.bad)); assert.match(k.i, /GEN\.ICN/);
});

test('5: ağ hesabından gelen Ik3, belirleyici moddaki eksik kabloyu bildirir', () => {
  const list = [P({ name: 'A', feeder: { L: 5, S: 240, mat: 'Cu' } }), P({ name: 'B', parent: 'A', feeder: { L: '', S: 95, mat: 'Cu' } })], source = { SkQ: 500, Sr: 630, uk: 6, Pk: 6.5, Ur: 400 };
  const m = panelNetSc(list, source, { version: 1, system: 'TN-S', couplings: [], sources: [kaynak('PV', 'pv', 'A', { Sr: 60 })] });
  assert.deepEqual(m.get('A').missing, []); assert.equal(m.get('B').missing.length, 1);
});

test('5: ağ taramasında açma verisi olmayan cihazlar tek bulgudur; "arıza temizlenmiyor" bulgusunda adı geçen cihaz yinelenmez', () => {
  const c = (no, o = {}) => ({ no, desc: `D${no}`, kind: 'priz', phase: '3F', P: 5, cos: 0.9, L: 20, S: 10, Spe: 10, cable: 'NYY', curve: 'C', In: 32, ...o });
  const project = { list: [P({ name: 'A', feeder: { L: 5, S: 240, mat: 'Cu' }, circuits: [c('1')], mainKind: 'MCCB', mainIn: 630, mainIix: 10 }), P({ name: 'B', parent: 'A', feeder: { L: 40, S: 50, mat: 'Cu', In: 160 }, circuits: [c('1'), c('2')], mainKind: 'MCCB', mainIn: 125, mainIix: 10 })], source: { SkQ: 500, Sr: 630, uk: 6, Pk: 6.5, Ur: 400 } };
  const M = buildNetModel({ project, net: { version: 1, system: 'TN-S', couplings: [], sources: [kaynak('T2', 'mvtrafo', 'B', { Sr: 630, uk: 6, Pk: 6.5, SkQmax: 500, SkQmin: 400 })] } });
  const tara = (devices) => scanFaults(M, { project, settings: { devices } }).findings.filter((f) => /Açma verisi olmayan/.test(f.message));
  const f = tara({ 'M:A': { tccId: 'yok' }, 'M:B': { tccId: 'yok' } });
  assert.equal(f.length, 1); for (const ad of [/A ana şalteri/, /T2 giriş şalteri/]) assert.match(f[0].message, ad);
  assert.equal(new Set(f[0].data.devices).size, f[0].data.devices.length); assert.equal(f[0].code, 'ARIZA.VERI');
});

test('7: başka sekmedeki çizimin projesi, izlenen çizimin sonucunu eskitmez; geri dönünce kendi değişikliği eskitir', () => {
  const d = new CadDocument(), H = setup([pano('X')], d), w = resultWatch(), p = H.project();
  w.arm(d); assert.equal(w.stale(), false);
  H.modelDoc = new CadDocument(); H.setProject({ list: [pano('Y')], cur: 0, source: null }); registry.rulesProject(); assert.equal(w.stale(), false);
  H.modelDoc = d; H.setProject(p); registry.rulesProject(); assert.equal(w.stale(), false);
  p.list[0].Ze = 7; registry.rulesProject(); assert.equal(w.stale(), true);
});
