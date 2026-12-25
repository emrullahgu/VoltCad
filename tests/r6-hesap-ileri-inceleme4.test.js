// r6 hesap-ileri dördüncü inceleme: silinen alan 0 / varsayılan sayılmaz, atlanan kalem özetlerde bildirilir, eksik girdide "uygun" yok
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runBattery, runShortCircuit, defaultState } from '../src/dc/study.js';
import { stokesArc } from '../src/arcflash/dcarc.js';
import { acImpedance } from '../src/dc/sc61660.js';
import { panelDemand, loadSummary, summaryGaps, summaryCsv, transformerForDemand, BUILTIN_PROFILES } from '../src/demand.js';
import { newPanel, computeProject } from '../src/panel.js';
import { networkLosses, lossCsv } from '../src/losses.js';
import { exampleState, coordinate } from '../src/mvprot.js';
import { busbarForces } from '../src/busbar-calc.js';
import { busbarFindings } from '../src/rules/busbar.js';
import { DEFAULT_STATE, defaultBusCfg, runArcStudy, studyBuses } from '../src/arcflash/study.js';
import { rateCable } from '../src/mvcable/iec60287.js';
import { ieee80 } from '../src/earthgrid.js';

const near = (a, b, rel = 1e-6) => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${a} ≠ ${b}`);
const batt = (o) => runBattery({ batt: { chem: 'PbA-VRLA', Umax_V: 242, Umin_V: 187, Tt: 1, DM: 1, AF: 1, random: null, periods: [{ A: 20, M: 60 }], ...o }, vent: { on: false } });
const bad = (r) => r.issues.filter((i) => i.severity === 'error').map((i) => i.text).join('|');
const pano = (o = {}, c2 = {}) => { const p = newPanel(); Object.assign(p, { name: 'A', U: 400, U1: 230, ks: 1 }, o); p.feeder = { ...p.feeder, L: 10, S: 16 };
  p.circuits = [{ no: '1', desc: 'Priz', kind: 'priz', phase: 'L1', P: 2.3, cos: 1, L: 20, S: 2.5, cable: 'NYM 3x2,5', In: 16 }, { no: '2', desc: 'Priz', kind: 'priz', phase: 'L2', P: 2.3, cos: 1, L: 20, S: 2.5, cable: 'NYM 3x2,5', In: 16, ...c2 }]; return p; };

test('akü görev çevrimi: silinen akım 0 A, silinen rastgele yük süresi 1 dk sayılmaz', () => {
  assert.ok(batt({}).batt.ok);
  for (const v of [null, '']) {
    const r = batt({ periods: [{ A: 120, M: 1 }, { A: v, M: 480 }] });
    assert.equal(r.batt.ok, false); assert.match(bad(r), /2\. periyot/);
    assert.equal(batt({ random: { A: 50, M: v } }).batt.ok, false, 'süresiz rastgele yük');
    assert.equal(batt({ random: { A: v, M: 1 } }).batt.ok, true, 'boş rastgele yük: yük yok');
  }
  assert.equal(batt({ periods: [{ A: 20, M: 60 }, { A: 0, M: 5 }] }).batt.ok, true, 'yazılmış 0 A geçerli');
});

test('akü: boşalma tablosunun referans kapasitesi boşsa 100 Ah sayılmaz (C, Cref ile orantılıdır)', () => {
  const table = [[1, 620], [60, 125], [600, 20]];
  // el hesabı: Kt(60 dk) = 200/125 = 1,6 h → C = 20 A · 1,6 h = 32 Ah
  near(batt({ table, Cref_Ah: 200 }).batt.C, 32);
  const r = batt({ table, Cref_Ah: null });
  assert.equal(r.batt.ok, false); assert.match(bad(r), /anma kapasitesi/);
  assert.equal(batt({ table: null, Cref_Ah: null }).batt.ok, true, 'tablosuz: kurgusal eğri Cref\'ten bağımsız');
});

test('akü: sıcaklık ya da gerilim aralığı boşsa varsayım / eksik yazılır', () => {
  const r = batt({ Tt: null, T_C: null });
  assert.match(r.batt.TtSrc, /sıcaklık girilmedi/); assert.ok(r.issues.some((i) => /sıcaklık girilmedi/.test(i.text)));
  assert.doesNotMatch(batt({ Tt: null, T_C: 25 }).batt.TtSrc, /girilmedi/);
  for (const o of [{ Umin_V: null }, { Umax_V: '' }, { Umin_V: 260 }]) assert.ok(batt(o).issues.some((i) => i.severity === 'warning' && /Umin < Umax/.test(i.text)), JSON.stringify(o));
});

test('DC: yarım girilmiş trafo atlanmaz; sıfır muhafaza katsayısı "0 J/cm²" vermez', () => {
  assert.equal(acImpedance({ Ur_V: 230, SkQ_MVA: 10, Sr_kVA: 25, uk_pct: null }).ok, false);
  assert.equal(acImpedance({ Ur_V: 230, SkQ_MVA: 10, Sr_kVA: null, uk_pct: 4 }).ok, false);
  assert.equal(acImpedance({ Ur_V: 230, SkQ_MVA: 10 }).ok, true);
  const p = { Vsys_V: 220, Ibf_kA: 5, gap_mm: 25, T_s: 0.5, D_mm: 455, box: true };
  assert.ok(stokesArc(p).E_J > 0);
  for (const x of [{ k: 0 }, { k: -0.1 }, { a_mm: 0 }]) assert.equal(stokesArc({ ...p, ...x }).ok, false, JSON.stringify(x));
  const st = defaultState(); st.arc.method = 'stokes'; st.arc.box = true; st.arc.k = 0;
  assert.ok(runShortCircuit(st).issues.some((i) => i.code === 'DC.ARC.INPUT'));
});

test('TALEP: boş ks 0 değil 1; hesabı olmayan pano özeti çökertmez; gerilimsiz panoda akım 0 A değil', () => {
  for (const ks of ['', null, undefined, 0]) {
    const d = panelDemand({ ks }, [{ Pel: 5, cos: 1 }], { rules: {}, default: { method: 'constant', factor: 0.8 } }, { useKs: true });
    near(d.Pt, 4); assert.equal(d.ks, 1);
  }
  near(panelDemand({ ks: 0.5 }, [{ Pel: 5, cos: 1 }], BUILTIN_PROFILES[1], { useKs: true }).ks, 0.5);
  const p = pano({ ks: '' });
  const s = loadSummary([p], computeProject([p], null));
  assert.equal(s.panels[0].k, 1); near(s.building.Pd, 4.6); near(s.building.I, 4600 / (Math.sqrt(3) * 400)); assert.deepEqual(summaryGaps(s), []);
  const e = loadSummary([p], new Map()); // computeProject hata verdiğinde arayüz boş Map geçirir
  assert.equal(e.panels[0].I, null); assert.match(summaryGaps(e)[0], /A/); assert.equal(transformerForDemand(e), null);
  const n = pano({ U: '' }); const sn = loadSummary([n], computeProject([n], null));
  assert.equal(sn.panels[0].I, null); assert.equal(sn.building.I, null);
  assert.doesNotMatch(summaryCsv(sn), /NaN|undefined|null/);
});

test('TALEP: yükü eksik devre özet ve CSV\'de bildirilir (trafo önerisi alt sınır)', () => {
  const p = pano({}, { P: '' });
  const s = loadSummary([p], computeProject([p], null));
  assert.equal(summaryGaps(s).length, 1); assert.match(summaryGaps(s)[0], /A \/ 2/); assert.match(summaryCsv(s), /A \/ 2/);
});

test('KAYIPRAPOR: kaybı hesaplanamayan devre sessizce atlanmaz', () => {
  const run = (p) => networkLosses([p], computeProject([p], null), {}, {});
  const re = /kaybı hesaplanamayan/;
  const full = run(pano());
  assert.ok(!full.warnings.some((w) => re.test(w)), full.warnings.join());
  for (const c of [{ P: '' }, { cos: '' }, { L: '' }, { S: '' }]) {
    const r = run(pano({}, c));
    assert.ok(r.totalW < full.totalW); const w = r.warnings.find((x) => re.test(x));
    assert.ok(w && /A \/ 2/.test(w), JSON.stringify(c)); assert.match(lossCsv(r), /A \/ 2/);
  }
  const f = pano(); f.feeder.L = ''; assert.ok(run(f).warnings.some((w) => re.test(w)));
  assert.ok(!run(pano({}, { L: 0 })).warnings.some((w) => re.test(w)), 'yazılmış 0 m bilinen değerdir');
  assert.ok(!run(pano({}, { P: '', desc: 'Yedek' })).warnings.some((w) => re.test(w)), 'yüksüz yedek');
  const u = run(pano({ U: '', U1: '' })); assert.ok(Number.isFinite(u.totalW)); assert.ok(u.warnings.some((w) => re.test(w)));
});

test('OG koruma: gerilimi silinmiş cihaz NaN akımla "uygun" olmaz', () => {
  assert.ok(coordinate(exampleState()).pairs.every((p) => p.cases.every((c) => c.status === 'ok')));
  for (const i of [0, 2]) for (const v of ['', null, 0]) {
    const s = exampleState(); s.devices[i].U = v;
    const p = coordinate(s).pairs[0];
    assert.equal(p.ok, null); for (const c of p.cases) { assert.equal(c.status, 'na'); assert.match(c.reason, /gerilim/); }
  }
});

test('OG koruma: ayarı eksik etkin kademe — üst rölede "uygun" denmez, alt rölede kesin "uygun değil" denmez', () => {
  const up = exampleState(); up.devices[0].ph.I2.Is = '';
  const c = coordinate(up);
  assert.ok(c.pairs[0].cases.every((x) => x.status === 'na' && /I>>/.test(x.reason)));
  assert.equal(c.trafos[0].checks.find((x) => x.key === 'inrush').status, 'na');
  assert.equal(c.trafos[0].checks.find((x) => x.key === 'th3').status, 'ok', 'eksik kademe süreyi yalnız kısaltır');
  const dn = exampleState(); dn.devices[2].ph.I2.Is = '';
  assert.ok(!coordinate(dn).pairs[0].cases.some((x) => x.status === 'bad'));
  const e = exampleState(); e.devices[0].e.I1.Is = ''; // toprak kademesi faz arızasını etkilemez
  assert.equal(coordinate(e).pairs[0].cases[0].status, 'ok');
});

test('bara kuvveti: mesnet dayanımı ya da Ith girilmemişse kontrol edilemedi; aşım kesin uygunsuzluktur', () => {
  const p = { ip: 20, a: 0.2, l: 0.5, b: 60, d: 10, Fsupport: 20000, thermal: { on: true, Ith: 10, Tk: 1 } };
  const full = busbarForces(p); assert.equal(full.pass, true); assert.deepEqual(full.missing, []);
  const a = busbarForces({ ...p, Fsupport: '' }); assert.equal(a.pass, null); assert.match(a.missing.join(), /Mesnet/);
  const b = busbarForces({ ...p, thermal: { on: true, Ith: '', Tk: 1 } }); assert.equal(b.pass, null); assert.match(b.missing.join(), /Ith/);
  assert.equal(busbarForces({ ...p, thermal: { on: false } }).pass, true, 'istenmeyen ısıl denetim eksik sayılmaz');
  assert.equal(busbarForces({ ...p, Fsupport: '', ip: 400 }).pass, false);
  const F = busbarFindings({ list: [{ name: 'A' }], ext: { busbar: { panels: { A: { ...p, Fsupport: '', ipFrom: 'manual', barFrom: 'manual' } } } } });
  assert.ok(F.some((x) => x.code === 'BARA.VERI' && /Mesnet/.test(x.message)));
});

test('ark: Un ya da Ibf alanı silinen elle bara listeden kaybolmaz, 400 V sayılmaz', () => {
  for (const k of ['Un_V', 'Ibf_kA']) {
    const st = DEFAULT_STATE(); st.buses['M:1'] = { ...defaultBusCfg(400), name: 'B1', Un_V: 400, Ibf_kA: 20 };
    st.buses['M:1'].prot = { ...st.buses['M:1'].prot, src: 'manual', t_s: 0.2 };
    assert.equal(runArcStudy({ state: st }).rows.length, 1);
    st.buses['M:1'][k] = '';
    assert.equal(studyBuses(null, st).length, 1);
    const R = runArcStudy({ state: st });
    assert.equal(R.rows.length, 0); assert.ok(R.issues.some((i) => i.code === 'ARC.NOSC' && i.severity === 'unchecked' && /B1/.test(i.text)));
  }
});

test('OG kablo: dış kılıf ve dış çap boşsa T3 = 0 varsayımı yazılır', () => {
  const c = { cores: 1, S: 240, mat: 'Al', dc: 18.4, ti: 7, ins: 'XLPE', screen: { A: 25, mat: 'Cu', type: 'wire', t: 0.8 }, U0: 12, U: 20 };
  const has = (x) => rateCable({ ...c, ...x }, {}).warnings.some((w) => /T3 = 0/.test(w));
  assert.equal(has({}), true); assert.equal(has({ t3: 2.5 }), false); assert.equal(has({ De: 40 }), false);
});

test('topraklama: denklem aralığı dışında GPR > UTp hiçbir bileşimde "güvenli" değildir', () => {
  let n = 0;
  for (const D of [1, 2]) for (const IG of [5, 10, 20, 40, 80]) for (const UTp of [50, 100, 200, 400]) {
    const r = ieee80({ rho: 100, rhoS: 2500, hs: 0.1, Lx: 4, Ly: 4, mode: 'D', D, h: 0.5, d: 0.01, nR: 0, igMode: 'direct', IG, ts: 0.5, tf: 0.5, UTp });
    assert.ok(r.ok, r.errors.join()); assert.equal(r.rangeEm, false);
    if (r.GPR > UTp) { n++; assert.equal(r.safe, false); }
  }
  assert.ok(n > 5);
});

// ---------------------------------------------------------------- pencereler (sahte ana makine)
const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, style: {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
const all = (n, f, out = []) => { if (n && typeof n === 'object') { if (n.tag && f(n)) out.push(n); (n.kids || []).forEach((k) => all(k, f, out)); } return out; };
const text = (n) => (n == null ? '' : typeof n !== 'object' ? String(n) : (n.kids || []).map(text).join(' '));

test('pencereler: TALEP pano hesabı hata verince açılır; AKUBOYUT silinen akımı ve okunamayan tablo satırını yutmaz; elle ark barası silinebilir', async () => {
  const { registry, setHost } = await import('../src/ext-api.js');
  await import('../src/ext/demand.js'); await import('../src/ext/dcsys.js'); await import('../src/ext/arcflash.js');
  const project = { list: [pano(), pano()], source: null, ext: {} }; // aynı adlı iki pano: computeProject hata verir
  const toasts = []; let dlg = null;
  const doc = globalThis.document;
  globalThis.document = { importNode: (x) => x, adoptNode: (x) => x, getElementById: () => null, querySelector: () => null };
  try {
    setHost({ h: node, $: () => ({ classList: { add() {}, remove() {}, contains: () => true }, addEventListener() {} }), toast: (m) => toasts.push(m), fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)), project: () => project, saveProject() {}, app: {},
      editor: { sel: new Set(), app: {}, run() {} }, openDlg: (build) => { dlg = node('form'); build(dlg, () => {}, () => {}); return Promise.resolve(null); } });
    const el = node('div'); registry.tabs.find((x) => x.key === 'demand').render(el);
    assert.match(text(el), /Pano hesabı yapılamadı/); assert.match(text(el), /yalnız alt sınır/); assert.doesNotMatch(text(el), /NaN|undefined|null/);

    registry.actions.batterysize();
    const S = project.ext.dcsys.batt;
    all(dlg, (n) => n.attrs['data-k'] === 'A')[1].attrs.onchange({ target: { value: '' } });
    assert.equal(S.periods[1].A, null); assert.match(text(dlg), /2\. periyot: akım ve süre birlikte girilmeli/);
    assert.equal(all(dlg, (n) => n.attrs['data-k'] === 'A')[1].attrs.value, '');
    const tab = () => all(dlg, (n) => n.attrs['data-k'] === 'table')[0].attrs;
    tab().onchange({ target: { value: '1;620\n60;125\n600;20' } }); assert.equal(S.table.length, 3);
    tab().onchange({ target: { value: '1;620\n60;abc\n600;20' } });
    assert.equal(S.table.length, 3, 'önceki tablo durur'); assert.match(toasts.at(-1), /60;abc/);
    tab().onchange({ target: { value: '' } }); assert.equal(S.table, null);

    project.list = []; registry.actions.arcflash?.();
    const { openWindow, arcState } = await import('../src/ext/arcflash.js');
    openWindow();
    const btn = (f) => all(dlg, (n) => n.tag === 'button' && f(n))[0];
    btn((n) => /Elle bara ekle/.test(text(n))).attrs.onclick();
    all(dlg, (n) => n.attrs['data-k'] === 'Ibf_kA')[0].attrs.onchange({ target: { value: '' } });
    assert.equal(all(dlg, (n) => n.attrs['data-bus'] === 'M:1').length, 1, 'bara pencerede kalır');
    btn((n) => n.attrs['data-act'] === 'delbus').attrs.onclick();
    assert.equal(arcState().buses['M:1'], undefined);
  } finally { globalThis.document = doc; }
});
