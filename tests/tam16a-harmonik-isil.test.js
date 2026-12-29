// GPT tam denetim 16 (1, 6, 7, 8, 12, 13): beklenen değerler elle hesaplandı (hesap yorumlarda), programdan alınmadı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './_diyalog.js';
import '../src/ext/harmonics.js';
import { runDimension } from '../src/ext/dimension.js';
import { applyDimension, dimensionCsv, dimensionPack } from '../src/net/dimension.js';
import { DEFAULTS as HARM } from '../src/harmonics.js';
import { newPanel, computeProject } from '../src/panel.js';
import { panelLosses, fillDefaults } from '../src/thermal.js';
import { projectBusways } from '../src/net/busway.js';
import { runHarmonicStudy, filterSearch } from '../src/net/harmflow.js';
import { buildNetModel } from '../src/net/model.js';
import { runLoadFlow, lossAdapter } from '../src/net/loadflow.js';
import { networkLosses } from '../src/losses.js';

const yakin = (a, b, tol = 5e-4) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const pano = (name, circuits = [], o = {}) => ({ ...newPanel(), name, ks: 1, method: 'C', ambient: 30, group: 1, Ze: 0.05, Ik3: 6, Icn: 10, supply: 'trafo', feeder: { cable: '', L: 5, S: 50, mat: 'Cu' }, circuits, ...o });
// P = √3·400·30 = 20,7846 kW → Ib = 30 A; 6 mm² yöntem C: Iz = 41 A
const devre = (no, o = {}) => ({ no, desc: 'Yük', kind: 'diger', phase: '3F', P: 20.7846, cos: 1, L: 10, cable: 'NYY 5x6', S: 6, curve: 'C', In: 32, rcd: false, ...o });
const yuk = (name, pct, o = {}) => ({ name, n: 1, mode: 'I', I1: 30, P: '', cos: 1, spec: 'table', pct, ...o });
function kur(list, loads) { const H = setup(list); if (loads) H.project().ext = { harmonics: { ...structuredClone(HARM), loads } }; return H; }
const satir = (loads, c = devre('1'), over = {}) => { kur([pano('ADP', [c])], loads); return runDimension({ checkOnly: true, sizeLock: true, ...over }).rows.find((r) => r.no === String(c.no)); };

test('1: aşırı yük bütün spektrumun etkin akımıyla: %100 5. harmonik, 30 A → 30·√2 = 42,43 A > In 32 A', () => {
  for (const annexE of ['2009', '2024']) {
    const r = satir([yuk('ADP/1', { 5: 100 })], devre('1', { sizeLock: true }), { annexE });
    assert.equal(r.criteria.c1.status, 'bad'); yakin(r.Irms, 42.426); yakin(r.Ib, 30);
    assert.match(r.criteria.c1.lines[0], /^Irms = 42,4 A > In = 32 A/);
    assert.ok(r.notes.some((n) => /PANO yalnız temel bileşeni \(Ib = 30 A\)/.test(n)), 'PANO ile fark adıyla yazılır');
  }
  const r = satir([yuk('ADP/1', { 5: 10 })]); // 30·√1,01 = 30,15 A ≤ 32 A
  assert.equal(r.criteria.c1.status, 'ok'); yakin(r.Irms, 30.1496);
  assert.equal(satir(null).Irms, undefined); assert.equal(satir(null).criteria.c1.status, 'ok');
});

test('1: Ek E yüzdesi baskısına göre; 3\'ün katı olmayan harmonikler bir kez sayılır', () => {
  const y = [yuk('ADP/1', { 3: 20, 5: 40 })]; // THDi = √0,2 = %44,72 → Irms = 30·√1,2 = 32,863 A
  const a = satir(y, devre('1', { In: 40 })).annex; // 2009: h3 = 6 / 32,863 = %18,26 → k = 0,86: 32,863 / 0,86 = 38,213 A
  assert.equal(a.k, 0.86); yakin(a.x, 18.257); yakin(a.Isize, 38.213);
  const b = satir(y, devre('1', { In: 40 }), { annexE: '2024' }).annex; // x = %20 → k = 0,93; √((30/0,93)² + 12²) = 34,418 A
  assert.equal(b.k, 0.93); yakin(b.Isize, 34.418);
  const c = satir([yuk('ADP/1', { 3: 40 })]).annex; // Irms = 32,311; h3 = %37,14 → nötr: 3·12 = 36 A / 0,86 = 41,860 A
  assert.equal(c.basis, 'neutral'); yakin(c.IN, 36); yakin(c.Isize, 41.860);
  const d = satir(null, devre('1', { thd3: 20 })).annex; // elle: tablonun kendi yüzdesi, faz akımı Ib: 30 / 0,86
  assert.equal(d.x, 20); yakin(d.Isize, 34.884);
});

test('1: tek fazlı devre, bağlanamayan satır, tablo dışı 3. harmonikte kanıtlanmış aşım', () => {
  const tek = devre('1', { phase: 'L1', P: 6.9, S: 6, cable: 'NYM 3x6' }); // 6900 / 230 = 30 A
  assert.equal(satir([yuk('ADP/1', { 5: 100 })], tek).criteria.c1.status, 'bad');
  assert.equal(satir([yuk('ADP/1', { 5: 100 }, { I1: '' })], tek).criteria.c1.status, 'unchecked', 'devrenin kendi satırı eksik');
  const s = satir([yuk('Sürücü', { 5: 100 })]);
  assert.equal(s.criteria.c1.status, 'unchecked'); assert.match(s.criteria.c1.lines.join('\n'), /THDi = %100/);
  assert.equal(satir([yuk('Sürücü', { 5: 10 })]).criteria.c1.status, 'ok', 'bu devreye ait olsa da sağlanır');
  assert.equal(satir([yuk('ADP/1', { 3: 80 })], devre('1'), { annexE: '2024' }).criteria.c1.status, 'bad'); // 30·√1,64 = 38,4 A > 32 A
});

test('1: "cihazı da boyutlandır" otomatik In\'i de etkin akıma göre yazar; CSV ve ön denetim aynı yargıyı verir', () => {
  const H = kur([pano('ADP', [devre('1', { In: '' })])], [yuk('ADP/1', { 5: 100 })]); // 42,4 A → 50 A; 10 mm² yöntem C 57 A
  const R = runDimension({ sizeDevice: true }), r = R.rows[0];
  assert.equal(r.In, 50); assert.equal(r.criteria.c1.status, 'ok'); assert.equal(r.to.S, 10); assert.equal(R.changes[0].In, 50);
  applyDimension(H.project(), R); assert.equal(H.project().list[0].circuits[0].In, 50);
  kur([pano('ADP', [devre('1', { In: '' })])], [yuk('ADP/1', { 5: 100 })]);
  const K = runDimension({ checkOnly: true, onlyIncrease: true });
  assert.match(dimensionCsv(K), /Irms = 42,4 A/);
  const thd = Object.assign(() => 0, { total: () => 100, unassigned: [] });
  const f = dimensionPack(() => ({ thd })).rules[0].check((s) => s, { project: { list: [pano('ADP', [devre('1')])], source: null } });
  assert.match(f.find((x) => x.code === 'DIM.C1').message, /Irms = 42,4 A > In = 32 A.*HARMONIK/);
});

const tel = (list, name, key) => panelLosses(list.find((p) => p.name === name), computeProject(list, null).get(name), fillDefaults({ Lw: 1, rdf: 1 })).rows.find((r) => r.key === key);
test('6: tali pano çıkışında ve girişte nötr kendi kesitiyle ısınır', () => {
  // 11,5 kW L1: 49,80 A (400/√3 V); R70(50 mm²) = 0,017241·1,1965/50 = 0,41258 mΩ/m → I²R = 1,0232 W
  const kurulum = (f) => [pano('ADP', [], {}), pano('TP', [devre('1', { phase: 'L1', P: 11.5, S: 16, cable: 'NYM 3x16', In: 63 })], { parent: 'ADP', feeder: { cable: '', L: 5, S: 50, mat: 'Cu', ...f } })];
  for (const [f, w] of [[{}, 2.0464], [{ SN: 25 }, 3.0696], [{ cable: 'NYY 3x50+25+25' }, 3.0696], [{ SN: 25, n: 2 }, 1.5348]]) { // eşit nötr 2 pay, yarı kesit 1 + 2 = 3 pay, iki paralel yarısı
    const list = kurulum(f); setup(list);
    yakin(tel(list, 'ADP', 'w:→TP').Pcalc, w, 2e-3);
  }
  const list = kurulum({ SN: 25 }); setup(list); // TP girişi: devre akımı 11500/230 = 50 A → 2500·0,41258e-3·3 = 3,0943 W
  yakin(tel(list, 'TP', 'feed').Pcalc, 3.0943, 1e-3);
  const den = [pano('ADP', [devre('1')])]; setup(den); // dengeli devre: 3·900·3,4382e-3 = 9,283 W, nötr yok
  yakin(tel(den, 'ADP', 'w:1').Pcalc, 9.283, 1e-3); assert.equal(tel(den, 'ADP', 'w:1').currents.length, 3);
});

test('6: HARMONIK biliniyorsa faz etkin akımı ve 3\'ün katı nötr akımı ısıya girer (devre, giriş, üst pano)', () => {
  // %20 3. harmonik: faz² = 900·1,04 = 936; IN = 3·6 = 18 A → 3·936 + 324 = 3132 A²
  const list = [pano('ADP'), pano('TP', [devre('1')], { parent: 'ADP' })];
  kur(list, [yuk('TP/1', { 3: 20 })]);
  yakin(tel(list, 'TP', 'w:1').Pcalc, 3132 * 3.4382e-3, 1e-3);
  yakin(tel(list, 'TP', 'feed').Pcalc, 3132 * 0.41258e-3, 1e-3);
  yakin(tel(list, 'ADP', 'w:→TP').Pcalc, 3132 * 0.41258e-3, 1e-3);
  yakin(tel(list, 'ADP', 'feed').Pcalc, 3132 * 0.41258e-3, 1e-3);
  const elle = [pano('ADP', [devre('1', { thd3: 20 })])]; setup(elle); // yalnız elle THDi3: 3·900 + 324 = 3024 A²
  yakin(tel(elle, 'ADP', 'w:1').Pcalc, 3024 * 3.4382e-3, 1e-3);
});

test('7: kT tablosu olmayan bara kanalı 35 °C üstünde kontrol edilemedi, altında uygun', () => {
  const bw = { type: 'K', name: 'K', In: 100, R20: 0.4, X: 0.1, mat: 'Al', Icw: 50, tcw: 1, Ipk: 100 }, source = { Sr: 100, uk: 4, Pk: 1, Ur: 400 };
  for (const [Ta, pass] of [[30, true], [35, true], [36, null], [60, null]]) {
    const list = [pano('ADP', [devre('1', { busway: bw, cable: '', S: '' })])];
    assert.equal(projectBusways({ list, source, ext: { busway: { settings: { Ta } } } }, computeProject(list, source))[0].check.pass, pass, `${Ta} °C`);
  }
});

const harmonikAg = (o, gen = null) => {
  const list = [pano('A', [], { feeder: { cable: '', L: 10, S: 95, mat: 'Cu' } })];
  const M = buildNetModel({ project: { list, source: { Sr: 630, uk: 6, Pk: 6, Ur: 400, SkQ: 500 } }, net: gen });
  return runHarmonicStudy({ M, settings: { IL: 500, ...o, inj: [{ name: 'a', bus: 'A', spec: '6p', I1: 10 }, ...(o.inj || [])] } });
};
const hukum = (S) => [S.buses.find((b) => b.name === 'A').okThd, S.pcc.tddOk];
test('8: etkin ama eksik enjeksiyon ya da filtre "uygun" bırakmaz; kapalı olan ve kanıtlanmış aşım etkilenmez', () => {
  assert.deepEqual(hukum(harmonikAg({})), [true, true]);
  assert.deepEqual(hukum(harmonikAg({ inj: [{ name: 'x', bus: 'A', spec: '6p', on: false }] })), [true, true]);
  for (const x of [{ bus: 'A', spec: '6p' }, { bus: 'YOK', spec: '6p', I1: 5 }]) {
    const S = harmonikAg({ inj: [{ name: 'x', ...x }] });
    assert.deepEqual(hukum(S), [null, null]);
    assert.ok(S.issues.some((i) => i.severity === 'unchecked' && /harmonik enjeksiyonu girdisi eksik: x/.test(i.text)));
    assert.match(filterSearch(S.hnet, { node: 'P:A', hnList: [4.7], Qlist: [50] }).missing.join(), /enjeksiyonu girdisi eksik/);
  }
  for (const f of [{ bus: 'YOK', type: 'cap', Qeff: 50 }, { bus: 'A', type: 'cap', Qeff: '' }]) assert.deepEqual(hukum(harmonikAg({ filters: [{ name: 'K', on: true, ...f }] })), [null, null]);
  const kotu = harmonikAg({ inj: [{ name: 'b', bus: 'A', spec: '6p', I1: 900 }, { name: 'x', bus: 'A', spec: '6p' }] });
  assert.deepEqual(hukum(kotu), [false, false], 'aşım eksik veriyle örtülmez');
});

test('12: yük akışında trafo yükü 0 ise yük kaybı 0\'dır, "bilinmiyor" sayılıp devre toplamına dönülmez', () => {
  const list = [pano('ADP', [devre('1', { P: 30, S: 16, In: 63 })], { ks: 0.7 })], source = { Sr: 100, uk: 4, Pk: 1, P0: 0.2, Ur: 400 };
  const M = buildNetModel({ project: { list, source }, net: { sources: [{ id: 'G1', name: 'G1', kind: 'gen', bus: 'ADP', params: { Sr: 100, Ur: 400, xd2: 12 }, role: 'backup' }], modes: [{ id: 'J', name: 'JEN', kind: 'emergency', sw: { 'M:ADP': 'open', 'Q:G1': 'closed' } }] } });
  const A = lossAdapter(runLoadFlow({ M, mode: M.net.modes[0] }), M), res = computeProject(list, source);
  assert.equal(A.transformerKVA, 0);
  const n = networkLosses(list, res, {}, { source, ...A }).trafo; // yalnız boşta: 0,2 kW · 8760 h = 1752 kWh
  assert.equal(n.S, 0); assert.equal(n.Ek, 0); yakin(n.E, 1752); assert.equal(n.src, 'loadflow');
  for (const transformerKVA of [null, undefined, '', NaN]) { const b = networkLosses(list, res, {}, { source, transformerKVA }).trafo; yakin(b.S, 21); assert.equal(b.src, 'Ib'); }
});

test('13: kök besleme kablosunda nötr kendi kesiti, paralel sayısı ve malzemesiyle', () => {
  // 50 A L1 ve N, 100 m, 70 °C; Cu 0,017241·(1 + 0,00393·50) = 0,0206289: 2500·0,0206289·100·(1/25 + 1/16) = 528,61 W
  const kayip = (f) => { const list = [pano('ADP', [devre('1', { phase: 'L1', P: 11.5, S: 16, cable: '', L: 0, In: 63 })], { feeder: { cable: '', L: 100, S: 25, SN: 16, mat: 'Cu', ...f } })]; return networkLosses(list, computeProject(list, null), { thetaMode: 'fixed', theta: 70 }, {}).items.find((i) => i.kind === 'feeder').P; };
  yakin(kayip({}), 528.61); yakin(kayip({ SN: '', cable: 'NYY 3x25+16+16' }), 528.61); yakin(kayip({ n: 2 }), 264.31);
  yakin(kayip({ mat: 'Al' }), 870.2, 1e-3); // 0,028264·(1 + 0,00403·50) = 0,0339592
});
