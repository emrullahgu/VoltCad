// GES / BESS bağlantı ön değerlendirmesi (src/net/dergen.js, src/net/dgregs.js, data/regs/tr-lisanssiz.json)
// Doğrulama: kapalı biçim (tek hat, yüksüz) gerilim yükselmesi, doğrusal yaklaşım karşılaştırması, evirici Ik = k·Ir, ters güç.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  assessDg, normalizeDg, invSC, injection, studyMode, runCase, approxRise, dgSources, dgBus, dgCsv, activeRegs, DG_CODES, DG_DEFAULTS,
} from '../src/net/dergen.js';
import { DEFAULT_REGS, normalizeRegs, parseRegsJson, applyRegOverrides, normalizeRegOverrides, regClause, REG_KINDS } from '../src/net/dgregs.js';
import { buildNetModel } from '../src/net/model.js';
import { pickMode, normalizeLfSettings } from '../src/net/loadflow.js';
import { topology, switchState } from '../src/net/opmodes.js';
import { plantModel, plantProject, plantNet, panel } from './gridconn-fixtures.js';

const SQ3 = Math.sqrt(3);
const near = (a, b, rel = 1e-6, abs = 1e-9) => Math.abs(a - b) <= Math.max(abs, rel * Math.max(Math.abs(a), Math.abs(b)));
const codes = (A) => A.issues.map((i) => i.code);

test('kural kümesi: dağıtılan TR dosyası okunur, tüm değerler doğrulama bayraklı, metin kopyası yok', () => {
  const raw = JSON.parse(readFileSync(new URL('../data/regs/tr-lisanssiz.json', import.meta.url), 'utf8'));
  assert.equal(raw.format, 'voltcad-regs');
  assert.equal(raw.verify, true);
  assert.equal(raw.status, 'kullanici-dogrulamali');
  const { set, errors } = normalizeRegs(raw);
  assert.deepEqual(errors, []);
  assert.equal(set.checks.length, raw.checks.length);
  assert.equal(DEFAULT_REGS.checks.length, raw.checks.length);
  for (const c of raw.checks) {
    assert.ok(REG_KINDS[c.kind], c.id);
    assert.ok(c.durum && c.dayanak != null, `${c.id} durum / dayanak`);
    assert.ok(!/madde \d/.test(String(c.madde || '')) || /doğrulanmalı/.test(c.madde), `${c.id}: doğrulanmamış madde numarası verilmemeli`);
  }
  // yönetmelik maddesi olarak doğrulanmamış hiçbir değer "doğrulandı" sayılmaz
  assert.ok(raw.checks.every((c) => c.durum !== 'dogrulandi'));
  // eşiği bilinmeyen bağlantı seviyesi değeri koda gömülmez (null → kullanıcı girer)
  assert.equal(set.checks.find((c) => c.id === 'TR.AG.MAX').value, null);
  // bağlanabilirlik oranı ve RES kuralı varsayılan kapalı
  assert.equal(set.checks.find((c) => c.kind === 'scRatio').enabled, false);
  assert.equal(set.checks.find((c) => c.kind === 'skShare').enabled, false);
  assert.ok(raw.notes.some((n) => /kopyalanmamıştır/.test(n)));
  assert.match(regClause(set.checks[0]), /kullanıcı doğrulamalı/);
});

test('kural kümesi: kullanıcı JSON doğrulama, değişiklik uygulama', () => {
  assert.throws(() => parseRegsJson('{bozuk'), /JSON okunamadı/);
  assert.throws(() => parseRegsJson(JSON.stringify({ checks: [{ id: 'X', kind: 'yok' }] })), /geçerli denetim yok/);
  const { set, errors } = parseRegsJson(JSON.stringify({ format: 'voltcad-regs', id: 'edas', checks: [{ id: 'A', kind: 'voltageRise', level: 'OG', value: '1.5', severity: 'error' }, { id: 'A', kind: 'busUmax' }, { id: 'B', kind: 'zzz' }] }));
  assert.equal(set.checks.length, 1);
  assert.equal(errors.length, 2);
  assert.equal(set.checks[0].value, 1.5);
  assert.equal(set.checks[0].level, 'OG');
  const ov = normalizeRegOverrides({ 'TR.DU.AG': { value: '4', enabled: false }, junk: 5, 'TR.U.MAX': {} });
  assert.deepEqual(ov, { 'TR.DU.AG': { value: 4, enabled: false } });
  const R = applyRegOverrides(DEFAULT_REGS, ov);
  const c = R.checks.find((x) => x.id === 'TR.DU.AG');
  assert.equal(c.value, 4); assert.equal(c.fileValue, 3); assert.equal(c.enabled, false); assert.equal(c.overridden, true); assert.equal(c.durum, 'kullanici-tanimli');
  assert.equal(DEFAULT_REGS.checks.find((x) => x.id === 'TR.DU.AG').value, 3, 'dağıtılan küme değişmez');
  // kullanıcı kümesi ayarda saklanır
  const st = normalizeDg({ customRegs: { checks: [{ id: 'Z', kind: 'exportLimit', value: 10 }] } });
  assert.equal(activeRegs(st).checks.length, 1);
});

test('ayarlar: varsayılanlar, sınırlar, kaynak ayarı', () => {
  const st = normalizeDg({ minLoad: -5, maxLoad: 'x', pccLevel: 'zz', exportLimit: -1, sources: { PV1: { pf: 3, q: 'cap', conn: 'L2', bess: 'x', cable: { L: 30, S: 16, mat: 'Al' } } } });
  assert.equal(st.minLoad, 0);
  assert.equal(st.maxLoad, DG_DEFAULTS.maxLoad);
  assert.equal(st.pccLevel, 'auto');
  assert.equal(st.exportLimit, null);
  assert.deepEqual(st.sources.PV1, { on: true, P: null, pf: 1, q: 'cap', k: null, bess: 'discharge', Pch: null, conn: 'L2', cable: { L: 30, S: 16, mat: 'Al', n: 1 } });
  assert.equal(normalizeDg(null).version, 1);
});

test('evirici kısa devre katkısı invSC: Ik = k·Ir; k önceliği ayar > kaynak verisi > 1,5', () => {
  const src = { srcKind: 'pv', params: { Sr: 100, Ur: 400, Ilimit: 1.2 } };
  const Ir = 100e3 / (SQ3 * 400);
  assert.ok(near(invSC(src).Ir, Ir));
  assert.ok(near(invSC(src).Ilim, 1.2 * Ir));
  assert.ok(near(invSC(src, { k: 1.1 }).Ilim, 1.1 * Ir));
  assert.ok(near(invSC({ srcKind: 'pv', params: { Sr: 100, Ur: 400 } }).Ilim, 1.5 * Ir));
  assert.match(invSC(src, { k: 1.1 }).note, /ayar/);
  assert.equal(invSC({ srcKind: 'pv', params: {} }), null);
});

test('enjeksiyon: FV / depolama durumları, cos φ ve Q yönü, Sr sınırı', () => {
  const pv = { srcKind: 'pv', params: { Sr: 100 } }, bs = { srcKind: 'storage', params: { Sr: 50 } };
  const cfg = normalizeDg({ sources: { a: {} } }).sources.a;
  assert.deepEqual(injection(pv, cfg, 'maxgen'), { P: 100, Q: -0 });
  assert.deepEqual(injection(pv, cfg, 'ref'), { P: 0, Q: 0 });
  assert.deepEqual(injection(pv, cfg, 'charge'), { P: 0, Q: 0 });
  const i9 = injection(pv, { ...cfg, pf: 0.9, q: 'ind' }, 'maxgen');
  assert.ok(near(i9.P, 90) && near(i9.Q, -90 * Math.tan(Math.acos(0.9))));
  assert.ok(injection(pv, { ...cfg, pf: 0.9, q: 'cap' }, 'maxgen').Q > 0);
  assert.equal(injection(pv, { ...cfg, P: 500 }, 'maxgen').P, 100, 'Sr ile sınırlı');
  assert.deepEqual(injection(pv, { ...cfg, on: false }, 'maxgen'), { P: 0, Q: 0 });
  assert.equal(injection(bs, cfg, 'maxgen').P, 50);
  assert.equal(injection(bs, { ...cfg, bess: 'charge', Pch: 30 }, 'maxgen').P, -30);
  assert.equal(injection(bs, { ...cfg, bess: 'idle' }, 'maxgen').P, 0);
  assert.equal(injection(bs, { ...cfg, Pch: 20 }, 'charge').P, -20);
});

test('çalışma modu: depolama (yedek, normalde açık) girişi kapatılır; üretimsiz modda açılır; paralele izin', () => {
  const { M } = plantModel();
  assert.deepEqual(dgSources(M).map((n) => n.id), ['SRC:PV1', 'SRC:B1']);
  assert.equal(dgBus(M, 'SRC:PV1'), 'P:GES-P');
  const base = pickMode(M, null);
  assert.equal(switchState(M, base, 'Q:B1'), 'open');
  const st = normalizeDg({});
  const g = studyMode(M, base, st);
  assert.equal(switchState(M, g, 'Q:B1'), 'closed');
  assert.equal(g.allowParallel, true);
  const T = topology(M, g);
  assert.ok(!T.issues.some((i) => i.code === 'parallelNotAllowed'));
  const n = studyMode(M, base, st, { gen: false });
  assert.equal(switchState(M, n, 'Q:PV1'), 'open');
  const off = studyMode(M, base, normalizeDg({ sources: { B1: { on: false } } }));
  assert.equal(switchState(M, off, 'Q:B1'), 'open');
});

test('kapalı biçim: tek hat, yüksüz — fazörsel yükselme, doğrusal yaklaşım ve kesin çözüm', () => {
  // AG şebeke S"kQ = 10 MVA (R/X = 0,1) → ADP (yüksüz) → 150 m NYY 35 → GES-P ← FV 60 kW
  const project = { list: [panel('ADP', null, [], { cable: 'x', L: 0, S: 95 }), panel('GES-P', 'ADP', [], { cable: 'NYY 4x35', L: 150, S: 35, mat: 'Cu' })], source: { SkQ: 10, Ur: 400 } };
  const M = buildNetModel({ project, net: plantNet({ pv: 60, bess: 0 }) });
  const A = assessDg({ M, settings: { minLoad: 0 } });
  const b = A.buses.find((x) => x.id === 'P:GES-P');
  assert.ok(b.rise > 0);
  // kesin çözüm: V = E + Z·I, I = conj(S/V) (tek faz eşdeğeri, sabit güç enjeksiyonu) — sabit nokta
  const R = b.R, Xr = b.X, E = 400 / SQ3, P = 60e3 / 3;
  let Vr = E, Vi = 0;
  for (let k = 0; k < 200; k++) { const m2 = Vr * Vr + Vi * Vi; const Ir = P * Vr / m2, Ii = P * Vi / m2; Vr = E + R * Ir - Xr * Ii; Vi = R * Ii + Xr * Ir; }
  const exact = 100 * (Math.hypot(Vr, Vi) - E) / E;
  assert.ok(near(b.rise, exact, 1e-4), `${b.rise} ~ ${exact}`);
  // doğrusal yaklaşım (R·P + X·Q)/U²
  const ap = approxRise({ R, X: Xr, P: 60, Q: 0, U: 400 });
  assert.ok(ap > b.rise && Math.abs(ap - b.rise) / b.rise < 0.05, `${ap} ~ ${b.rise}`); // doğrusal yaklaşım ikinci mertebe terimi ihmal eder
  assert.equal(A.pcc.level, 'AG');
  assert.equal(A.pcc.id, 'SRC');
  // AG bağlantı noktası: yalnız şebeke empedansı üzerinden
  const zq = 400 * 400 / 10e6, xq = zq / Math.sqrt(1.01), rq = 0.1 * xq;
  assert.ok(Math.abs(A.pcc.rise - approxRise({ R: rq, X: xq, P: 60, U: 400 })) < 0.01);
  assert.ok(near(A.pcc.approx, approxRise({ R: A.pcc.Z.R, X: A.pcc.Z.X, P: A.pcc.dP, Q: A.pcc.dQ, U: 400 })));
});

test('endüktif cos φ gerilim yükselmesini azaltır; tek faz bağlantı yükselmeyi artırır ve 1F kuralı', () => {
  const { M } = plantModel({ trafo: false }, { bess: 0 });
  const base = assessDg({ M, settings: { minLoad: 0 } });
  const ind = assessDg({ M, settings: { minLoad: 0, sources: { PV1: { pf: 0.9, q: 'ind', P: 100 } } } });
  const g0 = base.buses.find((b) => b.id === 'P:GES-P'), g1 = ind.buses.find((b) => b.id === 'P:GES-P');
  assert.ok(g1.rise < g0.rise, `${g1.rise} < ${g0.rise}`);
  const one = assessDg({ M, settings: { minLoad: 0, sources: { PV1: { conn: 'L1', P: 15 } } } });
  const three = assessDg({ M, settings: { minLoad: 0, sources: { PV1: { P: 15 } } } });
  assert.ok(one.buses.find((b) => b.id === 'P:GES-P').rise > three.buses.find((b) => b.id === 'P:GES-P').rise * 2);
  const c1 = one.checks.find((c) => c.id === 'TR.1F.MAX');
  assert.equal(c1.ok, false);
  assert.ok(one.issues.some((i) => i.code === 'GEN.REG' && i.rule === 'TR.1F.MAX'));
  assert.equal(three.checks.find((c) => c.id === 'TR.1F.MAX').ok, true);
});

test('gerilim yükselmesi sınırı: AG bağlantı noktası, kural değişikliği ve bulgu', () => {
  // zayıf AG şebeke: S"kQ 2 MVA, R/X = 1 (AG dağıtım şebekesi)
  const project = plantProject({ trafo: false });
  project.source.SkQ = 2;
  const M = buildNetModel({ project, net: plantNet({ bess: 0, extra: { grid: { earthing: 'TN-S', params: { RX: 1 } } } }) });
  const A = assessDg({ M, settings: { minLoad: 0 } });
  assert.equal(A.pcc.level, 'AG');
  assert.ok(A.pcc.rise > 3, `${A.pcc.rise}`);
  assert.ok(codes(A).includes('GEN.DU.PCC'));
  assert.equal(A.checks.find((c) => c.id === 'TR.DU.AG').ok, false);
  assert.match(A.checks.find((c) => c.id === 'TR.DU.OG').note, /uygulanmadı/);
  const B = assessDg({ M, settings: { minLoad: 0, regs: { 'TR.DU.AG': { value: 50 } } } });
  assert.ok(!codes(B).includes('GEN.DU.PCC'));
  assert.equal(B.checks.find((c) => c.id === 'TR.DU.AG').overridden, true);
  const C = assessDg({ M, settings: { minLoad: 0, regs: { 'TR.DU.AG': { enabled: false } } } });
  assert.equal(C.checks.find((c) => c.id === 'TR.DU.AG').note, 'kapalı');
});

test('OG bağlantı noktası: S"kQ min ile yaklaşık yükselme; trafo ters güç, ihracat ve trafo payı', () => {
  const project = plantProject();
  const M = buildNetModel({ project, net: plantNet({ extra: {} }) });
  const A = assessDg({ M, settings: { exportLimit: 50, minLoad: 25 } });
  assert.equal(A.pcc.level, 'OG');
  assert.ok(A.pcc.mv && A.pcc.mv.Sk === 250 && !A.pcc.mv.skMin);
  // ZQ = U²/S"kQ (AG'ye indirgenmiş); ΔU ≈ (R·ΔP + X·ΔQ)/U²
  const z = 400 * 400 / 250e6, xq = z / Math.sqrt(1.01);
  assert.ok(near(A.pcc.mv.X, xq));
  assert.ok(near(A.pcc.rise, approxRise({ R: 0.1 * xq, X: xq, P: A.pcc.mv.dP, Q: A.pcc.mv.dQ, U: 400 })));
  assert.ok(A.pcc.rise > 0 && A.pcc.rise < 0.1);
  assert.ok(A.issues.some((i) => i.code === 'GEN.INPUT' && /S"kQ min/.test(i.text)));
  // ters güç: 150 kW üretim, 6,25 kW yük → trafo ters
  const tr = A.reverse.sources.find((s) => s.id === 'TR');
  assert.ok(tr.reverse && tr.P < -100 && tr.Pnormal > 0);
  assert.ok(codes(A).includes('GEN.REV.TRAFO'));
  assert.ok(A.reverse.branches.find((b) => b.id === 'B:ADP/→GES-P').reverse);
  // ihracat sınırı
  assert.ok(A.export.P > 100 && A.export.limit === 50 && A.export.from === 'ayar');
  assert.ok(codes(A).includes('GEN.EXPORT'));
  // trafo payı: 150 / 400 = %37,5 ≤ %50
  const tp = A.checks.find((c) => c.id === 'TR.TRAFO.PAY');
  assert.ok(near(tp.actual, 37.5) && tp.ok);
  // AG seviyesi eşiği girilmedi → denetlenmedi; OG bağlantıda uygulanmaz
  assert.ok(codes(A).includes('GEN.REG.UNSET'));
  const lv = assessDg({ M, settings: { pccLevel: 'AG', regs: { 'TR.AG.MAX': { value: 100 } } } });
  assert.equal(lv.checks.find((c) => c.id === 'TR.AG.MAX').ok, false);
  // ters güçte yüklenme sınırı
  const tl = assessDg({ M, settings: { regs: { 'TR.TERS.TRAFO': { value: 10 } } } });
  assert.ok(codes(tl).includes('GEN.REV.LOAD'));
});

test('depolama şarjı: en yüksek yükte gerilim düşümü ve şarj durumu; S"kQ min verilince OG yükselmesi artar', () => {
  const project = plantProject();
  const M = buildNetModel({ project, net: plantNet() });
  const A = assessDg({ M, settings: { sources: { B1: { Pch: 50 } } } });
  assert.ok(A.cases.charge);
  const adp = A.buses.find((b) => b.id === 'P:ADP');
  assert.ok(adp.Ucharge < adp.Unormal, `${adp.Ucharge} < ${adp.Unormal}`);
  const B = assessDg({ M, settings: { regs: { 'TR.U.MIN': { value: 99.9 } } } });
  assert.ok(codes(B).includes('GEN.U.MIN'));
  const noB = assessDg({ M: buildNetModel({ project, net: plantNet({ bess: 0 }) }) });
  assert.equal(noB.cases.charge, undefined);
  assert.match(noB.checks.find((c) => c.id === 'TR.U.MIN').note, /depolama yok/);
  const net2 = plantNet();
  const M2 = buildNetModel({ project, net: { ...net2, grid: { ...net2.grid, params: { SkQmin: 50 } } } });
  const C = assessDg({ M: M2 });
  assert.ok(C.pcc.mv.skMin && C.pcc.mv.Sk === 50);
  const A0 = assessDg({ M });
  assert.ok(C.pcc.rise > A0.pcc.rise * 3);
});

test('kısa devre: evirici katkısı = artış; Icn yalnız üretimle aşılırsa GEN.ICN, zaten aşılıyorsa GEN.ICN.PRE', () => {
  const { project, M } = plantModel();
  const A = assessDg({ M });
  const g = A.sc.buses.find((b) => b.id === 'P:GES-P');
  assert.ok(g.Ik3b > g.Ik3a);
  assert.ok(near(g.dIk, g.Ik3conv, 1e-6, 1e-6));
  // katkı Σ k·Ir'yi aşamaz
  const sumIlim = A.dg.reduce((s, d) => s + d.Ilim, 0);
  assert.ok(g.Ik3conv <= sumIlim + 1e-6);
  assert.deepEqual(g.contrib.map((c) => c.id).sort(), ['SRC:B1', 'SRC:PV1']);
  // k ayarı katkıyı ölçekler
  const k2 = assessDg({ M, settings: { sources: { PV1: { k: 2.4 }, B1: { k: 3 } } } }).sc.buses.find((b) => b.id === 'P:GES-P');
  assert.ok(k2.Ik3conv > g.Ik3conv * 1.5);
  // Icn sınırda: önce uygun, üretimle değil
  project.list[1].Icn = (g.Ik3a + g.Ik3b) / 2 / 1000;
  const B = assessDg({ M: buildNetModel({ project, net: plantNet() }) });
  const gb = B.sc.buses.find((b) => b.id === 'P:GES-P');
  assert.equal(gb.okBefore, true); assert.equal(gb.okAfter, false);
  assert.ok(B.issues.some((i) => i.code === 'GEN.ICN' && i.ids.includes('P:GES-P')));
  // ADP: Icn 6 kA (examplePanel varsayılanı) trafo tarafında zaten aşılıyor
  assert.ok(B.issues.some((i) => i.code === 'GEN.ICN.PRE' && i.ids.includes('P:ADP')));
  // en küçük akımda evirici katkısı alınmaz (shortcircuit.js kuralı)
  assert.ok(near(g.Ik3minA, B.sc.buses.find((b) => b.id === 'P:GES-P').Ik3minA));
});

test('koruma: aşağıdaki eviricilerin Σ Ik > besleme ani açma eşiği → sempatik açma uyarısı', () => {
  const project = plantProject();
  project.list[1].feeder.In = 25; project.list[1].feeder.curve = 'B'; // ani açma alt sınırı 3·25 = 75 A
  const M = buildNetModel({ project, net: plantNet() });
  const A = assessDg({ M });
  const p = A.protection.find((x) => x.id === 'B:ADP/→GES-P');
  assert.ok(p);
  assert.equal(p.In, 25);
  assert.equal(p.Ipick, 75);
  assert.ok(near(p.sumIlim, 1.2 * 100e3 / (SQ3 * 400)));
  assert.equal(p.risk, true);
  assert.ok(codes(A).includes('GEN.SYMP'));
  const B = assessDg({ M, settings: { sources: { PV1: { k: 0.4 } } } }); // 0,4·144 A = 58 A < 75 A
  assert.ok(!codes(B).includes('GEN.SYMP'));
});

test('ada: şebekeye bağlı olmayan barada FV → GEN.ISLAND; kaynak yoksa GEN.NONE', () => {
  const project = plantProject();
  const M = buildNetModel({ project, net: plantNet({ bess: 0, pvBus: 'ADA', extra: { buses: [{ name: 'ADA', extra: true }] } }) });
  const A = assessDg({ M });
  assert.ok(A.issues.some((i) => i.code === 'GEN.ISLAND' && i.ids.includes('SRC:PV1')));
  const none = assessDg({ M: buildNetModel({ project, net: plantNet({ pv: 0, bess: 0 }) }) });
  assert.deepEqual(codes(none), ['GEN.NONE']);
  // eksik Sr
  const bad = assessDg({ M: buildNetModel({ project, net: { version: 1, sources: [{ id: 'PV9', kind: 'pv', bus: 'ADP', params: { Sr: null } }] } }) });
  assert.ok(bad.issues.some((i) => i.code === 'GEN.INPUT' && /Sr/.test(i.text)));
});

test('evirici bağlantı kablosu yükselmeyi artırır; runCase yük ölçeği', () => {
  const { M } = plantModel({ trafo: false }, { bess: 0 });
  const a = assessDg({ M, settings: { minLoad: 0 } });
  const b = assessDg({ M, settings: { minLoad: 0, sources: { PV1: { cable: { L: 100, S: 25 } } } } });
  const rA = a.buses.find((x) => x.id === 'P:GES-P').rise, rB = b.buses.find((x) => x.id === 'P:GES-P').rise;
  assert.ok(rB < rA && rB > 0.9 * rA, 'bara yükselmesi kablo kaybı kadar azalır');
  const uInv = Math.max(...b.cases.maxgen.S.nodes.get('SRC:PV1').Uop), uBus = b.buses.find((x) => x.id === 'P:GES-P').Ugen;
  assert.ok(uInv > uBus + 1, `evirici uçları ${uInv} > bara ${uBus}`);
  const st = normalizeDg({ minLoad: 50 });
  const mode = studyMode(M, pickMode(M, null), st);
  const C = runCase(M, mode, 'ref', { st, lf: normalizeLfSettings({}) });
  const full = runCase(M, mode, 'normal', { st, lf: normalizeLfSettings({}) });
  assert.ok(near(C.S.totals.Pload * 2, full.S.totals.Pload, 0.02));
  assert.ok(!C.net.sources.some((s) => s.id === 'SRC:PV1'), 'evirici gerilim kaynağı değildir');
});

test('CSV: başlık, BOM, bulgular ve uyarı satırı', () => {
  const { M } = plantModel();
  const A = assessDg({ M, settings: { exportLimit: 10 } });
  const csv = dgCsv(A);
  assert.ok(csv.startsWith('﻿VoltCAD — Bağlantı Görüşü Ön Değerlendirmesi'));
  assert.match(csv, /Baralar;U ref %/);
  assert.match(csv, /Kısa devre \(I""k3 max\)/);
  assert.match(csv, /GEN\.EXPORT/);
  assert.match(csv, /resmî başvuru formu/);
  for (const k of Object.keys(DG_CODES)) assert.match(k, /^GEN\./);
});

test('evirici: ayarlanan P, Sr·cos φ sınırını aşınca sessizce kırpılmaz (P ≤ Sr olsa da)', () => {
  const { M } = plantModel({ trafo: false }, { bess: 0 });
  const Sr = M.nodes.get('SRC:PV1').params.Sr;
  const run = (o) => assessDg({ M, settings: { sources: { PV1: o } } });
  const hit = (A) => A.issues.filter((i) => i.code === 'GEN.INPUT' && /ayarlanan P/.test(i.text));
  const A = run({ P: 0.95 * Sr, pf: 0.9 });
  assert.equal(hit(A).length, 1); assert.ok(near(A.dg[0].Pmax, 0.9 * Sr));
  assert.equal(hit(run({ P: 0.9 * Sr, pf: 0.9 })).length, 0); assert.equal(hit(run({ P: 0.95 * Sr })).length, 0);
  assert.equal(hit(run({ P: 1.1 * Sr })).length, 1);
});
