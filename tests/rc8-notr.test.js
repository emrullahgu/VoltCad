// Nötr kesiti (SN) ve elle girilen I²t: tali pano besleme satırı, kablo adı, "Yalnız büyüt" ve kopyalanan devre alanları
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeProject, newPanel, setPanelNet } from '../src/panel.js';
import { dimensionProject, applyDimension, cableLabel } from '../src/net/dimension.js';
import { applyCableText, neutralS, setSection } from '../src/cabletext.js';
import { applyCable } from '../src/catalog.js';
import { cableImpedance } from '../src/net/loadflow.js';
import { networkLosses } from '../src/losses.js';
import { buildWizardProject } from '../src/net/agwizard.js';
import { changeText } from '../src/ext/dimension.js';
setPanelNet(null);

const yuk = (x = {}) => ({ no: '1', desc: 'Yük', kind: 'diger', phase: '3F', P: 10, cos: 1, L: 20, S: 25, mat: 'Cu', cable: 'NYY 5x25', curve: 'C', In: 63, ...x });
/** ADP (Ik3 = 5 kA) → TP-1; besleme 20 m, C63 */
const iki = (feeder = {}) => ({ source: null, list: [
  { ...newPanel(), name: 'ADP', sys: 'TN-S', Ze: 0.1, Ik3: 5, Icn: 10, circuits: [], feeder: { cable: 'NYY 5x50', L: 1, S: 50, mat: 'Cu' } },
  { ...newPanel(), name: 'TP-1', parent: 'ADP', sys: 'TN-S', Icn: 10, mainIn: 63, circuits: [yuk({ P: 10, In: 25, S: 6, cable: 'NYY 5x6', curve: 'B' })], feeder: { cable: 'NYY 5x25', L: 20, S: 25, mat: 'Cu', curve: 'C', In: 63, ...feeder } }] });
const tek = (x = {}) => ({ source: null, list: [{ ...newPanel(), name: 'A', sys: 'TN-S', Ze: 0.1, Ik3: 5, Icn: 10, circuits: [yuk(x)], feeder: { cable: 'NYY 5x50', L: 1, S: 50, mat: 'Cu' } }] });
const bes = (P, o = {}) => ({ r: computeProject(P.list, null).get('ADP').rows.find((x) => x.virtual), d: dimensionProject(P, { net: null, checkOnly: true, ...o }).rows.find((x) => x.virtual) });

test('PANO: tali pano beslemesinin küçük nötrü üst panodaki satıra taşınır (BOYUTLANDIR ile aynı sonuç)', () => {
  // C63, 5 kA: üst sınır 0,2·5000² = 5 000 000 A²s; (115·25)² = 8 265 625, (115·16)² = 3 385 600
  const tam = bes(iki()); assert.equal(tam.r.wst.status, 'ok'); assert.equal(tam.d.criteria.c2.status, 'ok');
  for (const [f, ad] of [[{ SN: 16, Spe: 25 }, 'SN alanı'], [{ cable: 'NYY 3x25+16+25', Spe: 25 }, 'yalnız kablo adında']]) {
    const { r, d } = bes(iki(f));
    assert.equal(r.wst.status, 'unchecked', ad); assert.equal(r.wst.why, 'N', ad); assert.equal(d.criteria.c2.status, 'unchecked', `${ad} BOYUTLANDIR`); assert.equal(d.to.SN, 16, ad);
  }
});

test('PANO: besleme kaydındaki elle I²t değeri üst panodaki satıra taşınır', () => {
  for (const [i2t, st] of [[2e6, 'ok'], [9e6, 'bad']]) {
    const { r, d } = bes(iki({ i2t })); assert.equal(r.i2t, i2t); assert.equal(r.wst.status === 'bad', st === 'bad', `${i2t}`); assert.equal(d.criteria.c2.status, r.wst.status, `${i2t}`);
  }
});

test('"Yalnız büyüt": kablodaki nötr küçültülmez; kapalıyken yalnız nötr değişse de kablo adı yenilenir', () => {
  const P = tek(), R = dimensionProject(P, { net: null, settings: { allowReducedN: true, onlyIncrease: true } }), r = R.rows[0];
  assert.equal(r.to.SN, 25); assert.equal(r.changed, false); assert.equal(R.changes.length, 0); assert.equal(r.cable, 'NYY 5x25'); assert.equal(r.criteria.c2.status, 'ok');
  // kesit büyürken de: 50 mm² tam nötr 70 mm²'de 35'e inmez
  const Q = dimensionProject(tek({ S: 50, cable: 'NYY 5x50', P: 120, In: 200, L: 10 }), { net: null, settings: { allowReducedN: true, onlyIncrease: true } }).rows[0];
  assert.ok(Q.to.S * Q.to.n > 50); assert.ok(Q.to.SN * Q.to.n >= 50, `N ${Q.to.SN}`);
  // yalnız denetim: "İndirilmiş N" açık diye olmayan küçük nötr yazılmaz
  assert.equal(dimensionProject(tek(), { net: null, checkOnly: true, settings: { allowReducedN: true } }).rows[0].to.SN, 25);

  // büyüt kapalı, kesit yine 25 mm² (gerilim düşümü): değişen yalnız nötrdür
  const K = tek({ P: 40, L: 130 }), S = dimensionProject(K, { net: null, settings: { allowReducedN: true, onlyIncrease: false } }), s = S.rows[0];
  assert.equal(s.to.S, 25); assert.equal(s.to.SN, 16); assert.equal(s.changed, true); assert.equal(s.cable, 'NYY 3x25+16+25'); assert.equal(S.changes[0].cable, 'NYY 3x25+16+25');
  const done = applyDimension(K, S); assert.equal(K.list[0].circuits[0].SN, 16); assert.equal(K.list[0].circuits[0].cable, 'NYY 3x25+16+25');
  assert.match(changeText(done[0]), /25→25 N 16/);
});

test('kablo adı: nötr öbür tip kodlarında da yazılır, addan okunur, kablo değişince eskisi kalmaz', () => {
  assert.equal(cableLabel('YVV 5x25', true, { S: 25, Spe: 25, SN: 16 }), 'YVV 3x25+16+25');
  assert.equal(cableLabel('YVV 3x25+16+25', true, { S: 35, Spe: 35, SN: 35 }), 'YVV 5x35');
  assert.equal(cableLabel('YVV 4x25', true, { S: 35 }), 'YVV 4x35');
  assert.equal(neutralS({ S: 25, cable: 'NYY 3x25+16+16' }), 16); assert.equal(neutralS({ S: 25, cable: 'NYY 4x25+16' }), 25); assert.equal(neutralS({ S: 35, cable: 'NYY 3x25+16+16' }), 35); assert.equal(neutralS({}), null);
  const c = { S: 25, cable: 'NYY 3x25+16+25' }; applyCableText(c, 'NYY 5x25'); assert.equal(c.SN, 16); assert.equal(c.Spe, 25);
  c.cable = 'NYY 5x25'; applyCableText(c, 'NYY 3x25+16+25'); assert.equal(c.SN, undefined);
  const d = { S: 25, SN: 16, Spe: 16, cable: 'NYY 3x25+16+16' }; setSection(d, 95); assert.equal(d.SN, 50); setSection(d, 16); assert.equal(d.SN, undefined);
  const e = { S: 25, SN: 16, cable: 'NYY 3x25+16+25', phase: '3F' }; applyCable(e, { id: 'K1', kind: 'CABLE', series: 'NYY', electrical: { S_mm2: 25, mat: 'Cu', cores: [5] } }); assert.equal(e.SN, undefined);
});

test('yük akışı ve kayıp hesabı nötrün kendi kesitini kullanır', () => {
  const z = cableImpedance({ L: 100, S: 25, cable: 'NYY 3x25+16+25' }); assert.equal(z.SN, 16); assert.ok(z.Zn.re > 1.4 * z.Z.re);
  const P = (SN) => { const p = iki({ SN, L: 50 }); p.list[1].circuits[0].phase = 'L1'; return networkLosses(p.list, computeProject(p.list, null)).panels.find((x) => x.name === 'ADP').cable; };
  // tek fazlı yük: faz ve nötr aynı akımı taşır → (1 + 25/16)/2 = 1,281 kat
  assert.ok(Math.abs(P(16) / P(undefined) - 1.28125) < 0.01, `${P(16) / P(undefined)}`);
});

test('AG tasarım sihirbazı nötr, I²t, yalıtım, yöntem ve Iz alanlarını düşürmez', () => {
  const ek = { SN: 16, i2t: 5000, ins: 'XLPE', method: 'E', Iz: 90 };
  const B = buildWizardProject({ main: { name: 'ADP', circuits: [yuk(ek)] }, feeders: [{ name: 'TP-1', feeder: { cable: 'N2XH 3x25+16+25', S: 25, L: 20, curve: 'D', ...ek }, circuits: [yuk()] }] });
  const c = B.project.list[0].circuits[0], f = B.project.list[1].feeder;
  for (const k of Object.keys(ek)) { assert.equal(c[k], ek[k], `devre ${k}`); assert.equal(f[k], ek[k], `besleme ${k}`); }
  assert.equal(f.curve, 'D');
});
