// OG hesapları: yazılmış geçersiz ya da eksik girdi "uygun" sonuca dönüşmez
import test from 'node:test';
import assert from 'node:assert/strict';
import { ieee80 } from '../src/earthgrid.js';
import { resolveUTp } from '../src/earthing/method.js';
import { earthLpFindings } from '../src/rules/earthlp.js';
import { registry, setHost } from '../src/ext-api.js';
import { cableStudyFindings } from '../src/rules/mvcable.js';
import { rateCable, conductorTemperature } from '../src/mvcable/iec60287.js';
import { simulateCycle, maxProfileScale } from '../src/net/txaging.js';
import { sectionAnalysis, kcSimple, separationDistance } from '../src/lightning.js';
import { riskR1, riskOutcome } from '../src/lightning/risk.js';
import { lpsFindings } from '../src/rules/calcfind.js';
import { lpsFromProject } from '../src/pv/elecdesign.js';
import { trayFill, segmentFill, cableArea, applyLengths } from '../src/tray3d.js';
import { busbarForces, panelBusbarInput } from '../src/busbar-calc.js';
import { normalizeBuswayType, buswayRefFromType, normBuswayRef, buswayCheck } from '../src/net/busway.js';
import { selectTransformer, compareAlternatives } from '../src/net/sources.js';

const EG = { rho: 400, rhoS: 2500, hs: 0.102, Lx: 70, Ly: 70, mode: 'D', D: 7, h: 0.5, d: 0.01, nR: 150, Lr: 7.5, rodPlace: 'interior', igMode: 'direct', IG: 1908, tf: 0.5, ts: 0.5, weight: 50, UTp: '', rFactor: '' };

test('topraklama ağı: sığmayan çubuk sayısıyla sonuç verilmez; bulgu denetlenemedi olur', () => {
  // 70/7 + 1 = 11 düğüm; iç düğüm 9 × 9 = 81
  const r = ieee80(EG);
  assert.equal(r.ok, false);
  assert.match(r.errors.join(), /150.*81/);
  assert.equal(ieee80({ ...EG, nR: 81 }).ok, true);
  assert.equal(ieee80({ ...EG, nR: 2.5 }).ok, false);
  const f = earthLpFindings({ ext: { earthgrid: EG } });
  assert.deepEqual(f.map((x) => [x.code, x.severity]), [['TOPRAK.GIRDI', 'unchecked']]);
});

test('elle UTp 0 ya da eksi: eğriye düşmez, ağ hesabı sonuç vermez', () => {
  for (const v of [0, -1, '0', 'abc']) {
    assert.equal(resolveUTp({ method: 'en50522', tf: 0.5, manual: v }).UTp, null, String(v));
    assert.equal(ieee80({ ...EG, nR: 20, UTp: v }).ok, false, String(v));
  }
  assert.ok(resolveUTp({ method: 'en50522', tf: 0.5, manual: '' }).UTp > 0);
  assert.equal(ieee80({ ...EG, nR: 20, igMode: 'fault', If: 3180, Sf: 0.6, Df: -1, XR: 10 }).ok, false);
});

// ---- rapor bölümleri: ortak sahte belge
const rapor = (bolumler, ctx) => { const m = []; const D = { heading: (x) => m.push(x), para: (x) => m.push(x), kv: (r) => m.push(...r.flat()), table: (c, r) => m.push(...r.flatMap((x) => (Array.isArray(x) ? x : x.cells)).map(String)), svg() {}, image() {}, space() {} }; for (const b of bolumler) b(D, ctx); return m.join('\n'); };
const yukle = async (yol) => { const n = registry.reportSections.length; const m = await import(yol); return [m, registry.reportSections.slice(n)]; };
const ev = (P) => setHost({ app: {}, editor: { run() {} }, toast() {}, saveProject() {}, h: () => ({}), $: () => null, project: () => P, doc: { order: [], items: new Map(), layers: new Map() }, unitMm: () => 1000 });

const [therm, thermB] = await yukle('../src/ext/thermeq.js');
const C240 = therm.SAMPLE_CABLES.find((c) => c.S === 240);
const INST = { install: 'ground', formation: 'trefoil', bonding: 'both', L: 1, rhoSoil: 1, theta0: 20 };

test('OGKABLO raporu: yük akımı sınırla karşılaştırılır, aşımı sonuç listesine girer', () => {
  const P = { list: [], source: {} }; ev(P);
  const st = therm.thermState(); st.report = true;
  const s = st.studies[0]; s.cable = { ...structuredClone(C240), U: 20 }; s.inst = { ...INST }; s.sys = { len: 100, cosfi: 0.9, dUlim: 5, U: 20, cat: 'A', Ik: 10, tk: 1 }; // hat denetimleri tam: yalnız yük akımı yargılanır
  const run = (IL) => { s.Iload = IL; const ctx = { issues: [], findings: [] }; return [rapor(thermB, ctx), ctx]; };
  const [m, ctx] = run(5000);
  assert.match(m, /yük akımı 5\.000 A >/);
  assert.deepEqual(ctx.findings.map((x) => x.severity), ['error']);
  const [m2, c2] = run(10);
  assert.match(m2, /10 A ≤/); assert.equal(c2.findings.length, 0);
  assert.equal(run(-5)[1].findings[0].severity, 'unchecked');
  assert.match(run('')[0], /yük akımı girilmedi/);
  assert.equal(cableStudyFindings({ studies: [{ ...s, Iload: -5 }] })[0].severity, 'unchecked');
});

test('OG kablo: −300 °C ya da silinmiş ortam, geçersiz θmax ve kablodan küçük boru sonuç vermez', () => {
  const r = (o) => rateCable(C240, { ...INST, ...o });
  for (const o of [{ theta0: -300 }, { theta0: '' }, { theta0: null }, { thetaMax: 0 }, { thetaMax: -5 },
    { install: 'duct', ductDi: 20, ductDo: 25 }, { install: 'duct', ductDi: 100, ductDo: 90 }, { install: 'duct', ductDo: 25 }, { install: 'duct', ductDi: -1 }]) assert.equal(r(o).ok, false, JSON.stringify(o));
  assert.equal(r({ install: 'duct', ductDi: 0, ductDo: 0 }).ok, true);
  // eksi ortamda yük sıcaklığı: aranan θ sıfırın altındayken θmax 90 °C sayılmaz. Çok küçük yükte θc ≈ θ0
  const th = conductorTemperature(C240, { ...INST, theta0: -20 }, 20);
  assert.ok(th < -19 && th > -20, String(th));
});

test('TRAFOYASLANMA: boş saat ölçeklenince 0 yük olmaz', () => {
  const inp = simulateCycleInput();
  assert.equal(inp.profile[18], '');
  assert.equal(simulateCycle(inp).ok, false);
  assert.equal(maxProfileScale({ ...inp, params: { R: 5 } }), null);
});
function simulateCycleInput() {
  const P = { list: [], source: {} }; ev(P);
  const tx = therm.thermState().tx;
  tx.useSource = false; tx.Sr = 500; tx.peakKVA = 500; tx.input.params.R = 5;
  tx.input.profile = Array(24).fill(1); tx.input.profile[18] = '';
  return therm.txInput(tx);
}

const [, ykB] = await yukle('../src/ext/lightning.js');
const RISK = (o = {}) => ({ NG: 4, RT: 1e-5, structure: { L: 20, W: 20, H: 10, cd: 'isolated' }, nt: 4, lines: [{ type: 'power', LL: 1000, UW: 2.5 }],
  zones: [{ name: 'Z1', nz: 4, tz: 8760, rt: 'agri', pta: 'none', ptu: 'none', rp: 'none', rf: 'ord', hz: 'none', LT: 1e-2, LF: 'other' }], ...o });

test('YKKESIT: yalnız yakalama ucu seçilince korunma kararı verilmez', () => {
  assert.equal(sectionAnalysis([{ a: [0, 0], b: [0, 10], lps: true }], 45).ok, false);
  assert.equal(sectionAnalysis([{ a: [0, 0], b: [0, 10], lps: true }, { a: [0, 0], b: [5, 0] }], 45).ok, true);
});

test('YILDIRIMRISK: işaretli ama boyutsuz bitişik yapı sonuç vermez, eski kayıt uyarı verir', () => {
  const adj = { L: '', W: '', H: '', cd: 'isolated' }, run = (a) => riskR1(RISK({ lines: [{ type: 'power', LL: 1000, UW: 2.5, adj: a }] }));
  assert.equal(run({ ...adj, on: true }).ok, false);
  assert.match(run(adj).warnings.join(), /bitişik yapı/);
  assert.equal(run({ L: 20, W: 20, H: 10, cd: 'isolated', on: true }).ok, true);
  assert.doesNotMatch(run(null).warnings.join(), /bitişik yapı/);
});

test('YK raporu: LPS I de yetmiyorsa "önerilen" yazmaz', () => {
  const input = RISK({ NG: 20, structure: { L: 200, W: 200, H: 60, cd: 'hill' }, zones: [{ ...RISK().zones[0], rf: 'high', hz: 'panic' }] });
  const ro = riskOutcome({ input });
  assert.equal(ro.achieved, false);
  const P = { list: [], source: {}, ext: { lightning: { report: true, cls: 'I', risk: { input }, last: {} } } }; ev(P);
  const m = rapor(ykB, { issues: [], findings: [] });
  assert.doesNotMatch(m, /önerilen YKS/); assert.match(m, /YKS I ile bile/);
});

test('ayırma mesafesi: kesirli iniş sayısı yuvarlanmaz, yazılmış uzaklık denetimsiz kalınca bulgu olur', () => {
  assert.equal(kcSimple(2.5), null); assert.equal(kcSimple(3), 0.44);
  const st = { cls: 'III', kmKey: 'solid', nDown: 2.5, l: 10, dist: 0.36 };
  const sep = separationDistance({ cls: 'III', kc: kcSimple(2.5), km: 0.5, l: 10, dist: 0.36 });
  assert.deepEqual(lpsFindings(st, sep).map((x) => [x.code, x.severity]), [['LPS.SEP', 'unchecked']]);
  assert.deepEqual(lpsFindings({ ...st, dist: '' }, sep), []);
  assert.equal(separationDistance({ cls: 'III', kc: 0.44, km: 0.5, l: 10, dist: -1 }).ok, false);
  // el hesabı: s = 0,04·(0,66/0,5)·10 = 0,528 m; formda görünmeyen eski km = 1 ile 0,264 m çıkardı
  const s = lpsFromProject({ ext: { lightning: { cls: 'III', kcMode: 'table', nDown: 2, kmKey: 'solid', km: 1, l: 10, dist: 0.4 } } }, { lps: 'yes' });
  assert.equal(s.sepOk, false);
});

test('tava: boyutu bilinmeyen kablo doluluğu "uygun" yapmaz; aşım yine aşımdır', () => {
  const net = { tol: 1e-6, edges: [{ segId: 1, tray: { w: 100, h: 50 } }] };
  const k = (key, cable) => ({ key, ok: true, route: { pieces: [{ edge: 0, len: 5 }] }, cable: cableArea(cable) });
  const st = (...r) => trayFill(net, r)[0].status;
  assert.equal(st(k('a', {})), 'unk');
  assert.equal(st(k('a', {}), k('b', { od: 20 })), 'unk');
  assert.equal(st(k('b', { od: 20 })), 'ok');
  assert.equal(st(k('a', {}), k('b', { od: 80 })), 'over');
  assert.equal(segmentFill(trayFill(net, [k('a', {})])).get(1).status, 'unk');
});

test('tava: yükü bağlanamayan devrenin kısmi boyu cetvele yazılmaz', () => {
  const P = { list: [{ name: 'A', circuits: [{ no: '1', L: 80 }, { no: '2', L: 5 }] }] };
  const r = (no, failed) => ({ ok: true, failed, Lm: 20, kind: 'circuit', panel: 'A', no });
  assert.deepEqual(applyLengths(P, [r('1', 1), r('2', 0)]).map((c) => c.no), ['2']);
  assert.deepEqual(P.list[0].circuits.map((c) => c.L), [80, 20]);
});

test('bara kuvveti: iki fazlıda boş ip2 yerine gizli ip3, pano kaynağında gizli elle akım kullanılmaz', () => {
  const s = { ipFrom: 'manual', barFrom: 'manual', phases: 2, ip: 10, ip2: '', a: 0.2, l: 0.5, b: 40, d: 10, n: 1 };
  assert.equal(busbarForces(panelBusbarInput(null, null, s).input).ok, false);
  assert.equal(busbarForces(panelBusbarInput(null, null, { ...s, ip2: 10 }).input).ok, true);
  assert.equal(busbarForces(panelBusbarInput({ name: 'A' }, null, { ...s, phases: 3, ipFrom: 'cabinet' }).input).ok, false);
});

test('bara kanalı: yazılmış geçersiz tcw 1 s sayılmaz; Icw denetlenemedi olur', () => {
  const run = (x) => { const T = normalizeBuswayType({ id: 'A', In: 630, R20: 0.11, X: 0.06, Icw: 25, Ipk: 52.5, ...x }); return buswayCheck({ bw: normBuswayRef(buswayRefFromType(normalizeBuswayType(JSON.parse(JSON.stringify(T))))), L: 10, Ib: 100, IkStart: 3.887, ipStart: 6, tk: 1 }); };
  for (const tcw of [-1, 0, 'abc']) { const r = run({ tcw }); assert.equal(r.checks.icw, null, String(tcw)); assert.equal(r.pass, null); assert.ok(r.missing.includes('tcw')); }
  assert.equal(run({ tcw: 1 }).pass, true);
  assert.equal(run({}).checks.icw, true); // boş: anma süresi 1 s
  assert.equal(run({ tcw: 0.01 }).checks.icw, false); // 3,887²·1 = 15,1 > 25²·0,01 = 6,25
});

const kayipB = [(await import('../src/ext/losses.js')).reportSection];
const kayip = (sel, alternatives = []) => { ev({ list: [], source: {}, ext: { losses: { report: true, price: 2, sel: { load: 'manual', loadKVA: 500, reserve: 20, ...sel }, alternatives } } }); const ctx = { list: [], res: new Map(), src: {}, issues: [], findings: [] }; return [rapor(kayipB, ctx), ctx]; };

test('trafo seçimi: tek trafoyla n−1 ya da kesirli sayı güç önermez, rapor nedenini yazar', () => {
  for (const x of [{ n: 1, redundant: true }, { n: 1.5 }, { n: -2 }]) assert.equal(selectTransformer({ loadKVA: 500, reserve: 20, ...x }).Sr, null);
  assert.equal(selectTransformer({ loadKVA: 500, reserve: 20, n: 2, redundant: true }).Sr, 630);
  const [m, ctx] = kayip({ n: 1, redundant: true });
  assert.doesNotMatch(m, /→ 630 kVA/); assert.match(m, /en az 2 trafo/);
  assert.deepEqual(ctx.findings.map((x) => x.severity), ['unchecked']);
  assert.match(kayip({ n: 1 })[0], /→ 630 kVA/);
});

test('TOC: P0, Pk ya da fiyatı olmayan seçenek sıralamaya girmez ve önerilmez', () => {
  const bos = { name: 'Boş', Sr: 630, P0: '', Pk: '', price: '' }, tam = { name: 'Tam', Sr: 630, P0: 0.6, Pk: 6.5, price: 9000 };
  const cap = { price: 2, years: 20, rate: 5, T: 8760, LLF: 0.3 };
  const r = compareAlternatives([bos, tam], { ...cap, Sload: 500 });
  assert.equal(r.best.name, 'Tam'); assert.equal(r.rows[0].ok, false); assert.match(r.rows[0].error, /P0, Pk, Fiyat/);
  assert.equal(compareAlternatives([{ ...tam, price: 0 }], { ...cap, Sload: 500 }).best.name, 'Tam'); // elde olan trafo: yazılmış 0 geçerli
  const s = selectTransformer({ loadKVA: 500, reserve: 20, criterion: 'toc', alternatives: [bos], cap });
  assert.equal(s.criterion, 'technical'); assert.equal(s.warnings.length, 1);
  assert.doesNotMatch(kayip({ criterion: 'toc' }, [bos])[0], /en düşük TOC: Boş/);
});
