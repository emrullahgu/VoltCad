// Bütün hesapların girdi alanlarına boş / okunamayan / olanaksız değer verilir; genel yargı bu yüzden "uygun" olamaz ya da iyileşemez.
// Kural: taban "uygun" iken bozuk değerle sonuç yine "uygun"sa ya sayısal sonuç aynıdır ya kullanılan kabul iletiyle bildirilir ya da alan
// aşağıdaki IZIN listesindedir (nedeni yazılı: kabul güvenli yöndedir). Taban "uygun değil" iken bozuk değer onu asla "uygun" yapamaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject, panelStatus } from '../src/panel.js';
import * as H from '../src/harmonics.js';
import * as BB from '../src/busbar-calc.js';
import * as TH from '../src/thermal.js';
import * as RK from '../src/lightning/risk.js';
import * as LP from '../src/lightning.js';
import * as PS from '../src/pv/strings.js';
import * as EG from '../src/earthgrid.js';
import * as DC from '../src/dc/study.js';
import * as MV from '../src/mvprot.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';
import { buildNetModel } from '../src/net/model.js';
import { runMotorStart } from '../src/net/motorstart.js';
import { runHarmonicStudy } from '../src/net/harmflow.js';

const proje = () => ({ source: { kind: 'trafo', Sr: 400, uk: 4, Pk: 4.6, SkQ: 500 }, list: [
  { ...newPanel(), name: 'AP', supply: 'trafo', Icn: 15, mainIn: 100, feeder: { cable: 'NYY', L: 20, S: 70, mat: 'Cu' }, circuits: [
    { no: '1', desc: 'Motor', kind: 'motor', phase: '3F', P: 4, cos: 0.85, eta: 0.9, kst: 6, L: 15, S: 6, cable: 'NYY', In: 20, curve: 'D' },
    { no: '2', desc: 'Priz', kind: 'priz', phase: 'L1', P: 2, cos: 0.95, L: 10, S: 4, cable: 'NYM', In: 16, curve: 'B', rcd: true, rcdIdn: 30, rcdType: 'A' }] }] });
const uc = (l) => (l.includes(false) ? false : l.length && l.every((x) => x === true) ? true : null);
const J = JSON.stringify;

/** taban: uygun girdi · kotu: uygun olmayan girdi · kos → {ok, m: sayısal sonuç, t: iletiler} */
const HESAP = {
  pano: { taban: proje, kotu: (p) => { p.list[0].circuits[1].L = 400; }, kos: (p) => { const r = computeProject(p.list, p.source).get('AP'), s = panelStatus(p.list[0], r); return { ok: s.status === 'bad' ? false : s.status === 'ok' ? true : null, m: J([r.It, r.Ik3, r.Ze, r.rows.map((w) => [w.I, w.pct, w.IzC, w.InUsed, w.loop?.Zs])]), t: J(s) }; } },
  harmonik: { taban: () => ({ ...structuredClone(H.DEFAULTS), SkQ: 500, RX: 0.1, IL: 900, PECR: 0.1, PLLR: 1.1, Qc: 100, p: 7, loads: [{ name: 'S', n: 1, mode: 'I', I1: 100, cos: 0.95, spec: 'table', pct: { 3: 1, 5: 3, 7: 2 } }] }), kotu: (s) => { s.loads[0].pct[5] = 90; s.IL = 100; },
    kos: (s) => { const r = H.analyze(H.normalizeState(s)); return { ok: r.ok ? r.ieee.tddOk && r.ieee.thdvOk && r.ieee.indIok && r.ieee.indVok && r.tr.ok !== false : null, m: r.ok ? J([r.THDv, r.TDD, r.tr.Imax]) : '', t: J([r.errors, r.warnings]) }; } },
  bara: { taban: () => ({ ip: 20, kappa: 1.8, f: 50, Tk: 0.1, a: 0.2, l: 0.4, ls: 0.2, b: 60, d: 10, n: 2, gap: 10, mat: 'Cu', Rp02: 250, Rp02max: 300, mExtra: 0, method: 'dynamic', Fsupport: 20000, thermal: { on: true, Ith: 10, Tk: 1, thetaB: 65, thetaE: 200 } }), kotu: (p) => { p.ip = 200; },
    kos: (p) => { const r = BB.busbarForces(p); return { ok: r.ok ? r.pass : null, m: r.ok ? J([r.Fm, r.sigmaTot, r.limMain, r.FdA, r.thermal?.Sth]) : '', t: J([r.errors, r.warnings, r.missing]) }; } },
  isil: { taban: () => ({ P: 50, Ta: 35, Tlim: 60, W: 600, H: 800, D: 250, arrangement: 'wall' }), kotu: (p) => { p.P = 900; }, kos: (p) => { const r = TH.iec60890(p); return { ok: r.ok ? r.okDev : null, m: J([r.Tdev, r.Ae]), t: J([r.errors, r.warnings]) }; } },
  risk: { taban: () => { const s = RK.sampleInput(); s.structure.H = 3; s.NG = 0.1; return s; }, kotu: (s) => { s.NG = 40; }, kos: (p) => { const r = RK.riskR1(p); return { ok: r.ok ? r.tolerable : null, m: String(r.R1), t: J([r.errors, r.warnings]) }; } },
  ayirma: { taban: () => ({ cls: 'III', kc: 0.44, km: 0.5, l: 10, dist: 1 }), kotu: (p) => { p.dist = 0.1; }, kos: (p) => { const r = LP.separationDistance(p); return { ok: r.ok ? r.pass : null, m: J([r.s, r.dist]), t: J(r.errors) }; } },
  string: { taban: () => ({ module: { ...MOD }, inverter: { ...INV }, site: { ...SITE }, config: { ns: 18, np: 1, nInv: 1 }, opts: {} }), kotu: (p) => { p.config.ns = 30; }, kos: (p) => { const r = PS.checkDesign(p); return { ok: r.ok, m: J(r.checks.map((c) => [c.code, c.value, c.limit])), t: J([r.errors, r.notes, r.missing]) }; } },
  toprak: { taban: () => ({ rho: 50, rhoS: 3000, hs: 0.1, Lx: 50, Ly: 50, mode: 'D', D: 5, h: 0.6, d: 0.01, nR: 8, Lr: 3, rodPlace: 'perimeter', igMode: 'fault', If: 800, Sf: 0.6, XR: 10, Df: '', f: 50, tf: 0.5, ts: 0.5, weight: 50, UTp: 400, rFactor: 0.6 }), kotu: (p) => { p.If = 60000; },
    kos: (p) => { const r = EG.ieee80(p); return { ok: !r.ok ? null : r.safe ? true : r.undetermined ? null : false, m: J([r.Em, r.Es, r.Etouch, r.UTp]), t: J([r.errors, r.warnings, r.utp?.text]) }; } },
  aku: { taban: () => { const s = DC.defaultState(); s.batt.catalogId = 'A'; s.ups.on = true; s.ups.P_W = 3000; s.sc.Icu_kA = 50; return s; }, kotu: (s) => { s.batt.periods[1].A = 900; },
    kos: (s) => { const lookup = () => ({ id: 'A', kind: 'BATTERY', description: 'kurgusal', dc: { C_Ah: 400, chem: 'PbA-VRLA', Crt_h: 10, Vnom_V: 2 } }), b = DC.runBattery(s, { lookup }), c = DC.runShortCircuit(s), e = [...b.issues, ...c.issues]; return { ok: e.some((i) => i.severity === 'error' && !/INPUT/.test(i.code)) ? false : e.some((i) => /INPUT|TEMP/.test(i.code) || i.code === 'DC.SC.ICU') ? null : true, m: J([b.batt.C, b.ups?.autonomy?.t_min, c.sc.total?.Ik]), t: J(e.map((i) => i.text)) }; } },
  koruma: { taban: () => MV.exampleState(), kotu: (s) => { s.devices[0].ph.I2.Is = 30; }, kos: (s) => { const c = MV.coordinate(s), tr = c.trafos.flatMap((x) => (x.error ? [null] : x.checks.map((q) => (q.status === 'ok' ? true : q.status === 'bad' ? false : null)))); return { ok: uc([...c.pairs.map((p) => p.ok), ...tr]), m: J([c.pairs.map((p) => p.cases.map((x) => x.dt)), c.trafos.map((x) => x.checks.map((q) => q.tdev))]), t: J([c.errors, c.warns]) }; } },
  kalkis: { taban: proje, kotu: (p) => { p.list[0].circuits[0].P = 90; p.source.Sr = 100; }, kos: (p) => { const r = runMotorStart({ M: buildNetModel({ project: p, net: null }), panelRes: computeProject(p.list, p.source) }); return { ok: uc(r.cases.map((c) => c.ok)), m: J(r.cases.map((c) => c.worstBus?.dip)), t: J(r.issues.map((i) => i.text)) }; } },
  harmonikAkis: { taban: proje, kotu: (p) => { p.list[0].circuits[0].P = 90; Object.assign(p.source, { Sr: 100, uk: 10 }); }, kos: (p) => { const r = runHarmonicStudy({ M: buildNetModel({ project: p, net: null }), lf: false, scan: false, settings: { byKind: { motor: '6p' } } }); return { ok: uc(r.buses.map((b) => b.okThd)), m: J(r.buses.map((b) => b.THDv)), t: J(r.issues.map((i) => i.text)) }; } },
};
// Kabulü sessiz ama güvenli yönde olan ya da genel yargıya girmeyen alanlar
const IZIN = {
  pano: [[/\.ks$/, 'boş eşzamanlılık 1 alınır (akım büyür)'], [/\.eta$/, 'boş verim 0,85 alınır (akım büyür)'], [/\.In$/, 'boş In: otomatik seçim'], [/^source\.(Pk|SkQ)$/, 'Pk = 0 / sonsuz şebeke: Ik3 büyür; |ZT| uk ile aynı kalır'], [/\.x$/, 'boş x′: 0,08 Ω/km']],
  harmonik: [[/^SkQ$/, 'boş: pencerede ve raporda "sonsuz güçlü" yazar'], [/^RX$/, 'sönümsüz: rezonans büyür'], [/^PECR$/, 'isteğe bağlı trafo denetimi'], [/pct\.\d+$/, 'boş mertebe satırı 0 (tablonun tamamı boşsa hata)']],
  bara: [[/^(ls|n)$/, 'ls = l, n = 1: gerilme büyür']],
  string: [[/alphaIsc/, 'Isc,maks K_I ≥ 1,25 ile alınır'], [/ImaxOCPR/, 'tek string: ters akım yok'], [/nMppt/, 'tek MPPT denetlenir'], [/Isc_max_mppt/, 'yoksa daha küçük en büyük giriş akımıyla denetlenir'], [/Pdc_max/, 'isteğe bağlı evirici sınırı'], [/gammaPmp/, 'βVoc kullanılır (daha sıkı)']],
  toprak: [[/^hs$/, 'yüzey tabakası yok: izin verilen gerilim küçülür'], [/^nR$/, 'çubuksuz: Em büyür'], [/^rFactor$/, 'Sf kullanılır']],
  aku: [[/^sc\./, 'boş direnç / endüktans 0: Ik büyür'], [/^batt\.(DM|AF)$/, 'tipik değer formülde yazılır'], [/^ups\.(k|H_h|eta|strings)$/, 'tipik değer'], [/^vent\./, 'yalnız debi']],
  kalkis: [[/\.ks$/, 'boş eşzamanlılık 1'], [/^source\.(Pk|SkQ)$/, '|ZT| aynı; OG payı küçük'], [/\.no$/, 'numara yalnız ad'], [/\.(U1|Icn|limit\w*)$/, 'etüde girmez']],
  harmonikAkis: [[/\.ks$/, 'boş eşzamanlılık 1'], [/^source\.(Pk|SkQ)$/, '|ZT| aynı; OG payı küçük'], [/\.no$/, 'numara yalnız ad'], [/\.eta$/, 'boş verim 0,85: akım büyür'], [/\.(U1|Icn|limit\w*|kst)$/, 'etüde girmez']],
  koruma: [[/\.(tmsStep|tStep)$/, 'yalnız öneri adımı'], [/\.gt$/, 'GT = GS'], [/^(tStep|Ubase)$/, 'yalnız grafik / öneri']],
};
const BOZUK = ['', null, 'abc', '5 m', NaN, -1];
const yapraklar = (o, p = []) => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? yapraklar(v, [...p, k]) : typeof v === 'number' ? [[...p, k]] : []));
const ISI = /(ambient|Ta|Tmin|TambMax|T_C)$/; // −1 °C geçerli sıcaklıktır
const koy = (o, path, v) => { let x = o; for (const k of path.slice(0, -1)) x = x[k]; x[path.at(-1)] = v; return o; };

for (const [ad, h] of Object.entries(HESAP)) test(`${ad}: boş, okunamayan ve eksi değer yargıyı iyileştirmez`, () => {
  const T = h.kos(h.taban()), kotu = () => { const x = h.taban(); h.kotu(x); return x; };
  assert.equal(T.ok, true, `taban uygun olmalı ${T.t}`); assert.equal(h.kos(kotu()).ok, false, 'kötü taban uygun olmamalı');
  const sorun = [];
  for (const path of yapraklar(h.taban())) for (const v of BOZUK) {
    const yer = path.join('.'), izin = (IZIN[ad] || []).some(([re]) => re.test(yer));
    if (v === -1 && ISI.test(yer)) continue;
    let r; try { r = h.kos(koy(h.taban(), path, v)); } catch { continue; } // hata: sonuç verilmez
    if (r.ok === true && r.m !== T.m && r.t === T.t && !izin) sorun.push(`${yer} = ${String(v)}: sessizce uygun`);
    try { r = h.kos(koy(kotu(), path, v)); } catch { continue; }
    // harmonik tablosunda tek boş satır "bu mertebe yok" demektir (tablonun tamamı boşsa hata); öteki alanlarda istisna yoktur
    if (r.ok === true && !(ad === 'harmonik' && /pct\.\d+$/.test(yer) && (v === '' || v === null))) sorun.push(`${yer} = ${String(v)}: uygun değil → uygun`);
  }
  assert.deepEqual(sorun, []);
});

test('bara aralığı metre yerine mm yazılırsa sonuç verilmez', () => {
  const p = HESAP.bara.taban(); assert.equal(BB.busbarForces(p).pass, true);
  const r = BB.busbarForces({ ...p, a: 200, ip: 200 }); assert.equal(r.ok, false); assert.match(r.errors.join(), /metre/);
});
