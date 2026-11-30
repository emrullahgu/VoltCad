// 2c-14a — eski dalların (wf/harmonics, wf/mvprot, wf/lightning) birleştirilmesi: ext-api d2x/legacy kancaları,
// THDi dış arayüzü (harmonicProfile / projectHarmonicProfiles / getHarmonics) ve formül çapraz denetimleri.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, registerBoqSection, registerHarmonicSource, getHarmonics, getHarmonicThdi } from '../src/ext-api.js';
import {
  spectrumThdi, spectrumThdi3n, rmsFactor, conductorLossFactor, neutralRatio, harmonicProfile, projectHarmonicProfiles,
  analyze, normalizeState, DEFAULTS, idealSpectrum, ieee519CurrentLimit, ieee519Class, iecAlpha,
} from '../src/harmonics.js';
import { CURVES, idmtTime, effMult, DYN_FACTOR, seenByUp } from '../src/mvprot.js';
import { LPS, protectedRadius, sphereSag, separationDistance, downConductorCount, kcSimple } from '../src/lightning.js';
import { projectBoq } from '../src/boq.js';

const near = (a, b, tol = 1e-6, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} ≉ ${b}`);

test('ext-api d2x/legacy: registerBoqSection ve harmonik kaynak kayıtları dosya sonundaki blokta', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../src/ext-api.js', import.meta.url), 'utf8');
  const i = src.indexOf('// ---- d2x/legacy ----');
  assert.ok(i > 0, 'blok başlığı');
  for (const n of ['registerBoqSection', 'registerHarmonicSource', 'getHarmonics', 'getHarmonicThdi']) {
    const defs = [...src.matchAll(new RegExp(`export function ${n}\\(`, 'g'))];
    assert.equal(defs.length, 1, `${n} tek tanım`);
    assert.ok(defs[0].index > i, `${n} blok içinde`);
  }
  assert.ok(Array.isArray(registry.boqSections) && Array.isArray(registry.harmonicSources));
});

test('registerBoqSection: satırlar metraja eklenir, skipBlocks sembol sayımından düşer, hatalı kanca yok sayılır', () => {
  const doc = { order: [1, 2], items: new Map([[1, { e: { type: 'INSERT', name: 'ZZ_LEG_A' } }], [2, { e: { type: 'INSERT', name: 'ZZ_LEG_B' } }]]) };
  const n0 = registry.boqSections.length;
  registerBoqSection(() => ({ rows: [{ grp: 'Deneme', item: 'Kalem', qty: 3, unit: 'adet' }], notes: ['deneme notu'], skipBlocks: ['ZZ_LEG_A'] }));
  registerBoqSection(() => { throw new Error('bozuk kanca'); });
  try {
    const b = projectBoq([], doc);
    assert.ok(b.rows.some((r) => r.grp === 'Deneme' && r.qty === 3));
    assert.ok(!b.rows.some((r) => r.item === 'ZZ_LEG_A'));
    assert.ok(b.rows.some((r) => r.item === 'ZZ_LEG_B'));
    assert.ok(b.notes.includes('deneme notu'));
  } finally { registry.boqSections.length = n0; }
});

test('THDi yardımcıları: el hesabı', () => {
  // 5. %20, 7. %14 → √(0,04 + 0,0196) = 0,24413
  near(spectrumThdi({ 5: 20, 7: 14 }), 24.4131, 1e-3);
  near(spectrumThdi3n({ 3: 30, 5: 20, 9: 40 }), 50, 1e-9);
  assert.equal(spectrumThdi({}), 0);
  near(rmsFactor(30), Math.sqrt(1.09), 1e-12);
  near(conductorLossFactor(30), 1.09, 1e-12);
  near(neutralRatio(10), 0.3, 1e-12);
  // tek faz SMPS benzeri: 3. %20 → IN = 3·0,2·I1 = 60 A (I1 = 100 A); Ek E (AMD1:2024) satır %20 → k = 0,93
  const p = harmonicProfile({ 3: 20 }, 100);
  near(p.IN, 60, 1e-9); near(p.Irms, 100 * Math.sqrt(1.04), 1e-9);
  assert.equal(p.annexE.row, 20); assert.equal(p.annexE.kEq, 0.93);
  // K = FHL = Σ(Ih/I1)²h² / Σ(Ih/I1)² = (1 + 0,04·9)/(1,04)
  near(p.K, 1.36 / 1.04, 1e-12);
  // ideal 6 darbe (1/h): THDi = √Σ(1/h)², h = 6k ± 1 ≤ 50
  let s = 0; for (const h of Object.keys(idealSpectrum(6))) s += (1 / +h) ** 2;
  near(spectrumThdi(idealSpectrum(6)), Math.sqrt(s) * 100, 1e-9);
});

test('projectHarmonicProfiles: bara THDi analyze() ile aynı, yük profilleri ayrı; girdi nesnesi değiştirilmez', () => {
  const st = structuredClone(DEFAULTS);
  st.loads = [{ name: 'Sürücü', n: 2, mode: 'I', I1: 100, cos: 1, spec: '6p', pct: {} }, { name: 'UPS', n: 1, mode: 'I', I1: 50, cos: 1, spec: 'table', pct: { 3: 30, 5: 10 } }];
  const before = JSON.stringify(st);
  const pr = projectHarmonicProfiles(st);
  assert.equal(JSON.stringify(st), before);
  const r = analyze(normalizeState(structuredClone(st)));
  assert.equal(pr.length, 3);
  near(pr[0].THDi, r.THDi, 1e-9, 'bara THDi');
  near(pr[0].IN, r.neutral.IN, 1e-9, 'bara IN');
  near(pr[0].K, r.tr.FHL, 1e-9, 'bara K');
  assert.equal(pr[1].key, 'load:0'); near(pr[1].I1, 200, 1e-9);
  near(pr[2].THDi, Math.hypot(30, 10), 1e-9); near(pr[2].IN, 50 * 0.9, 1e-9);
  assert.deepEqual(projectHarmonicProfiles(null), []);
  assert.deepEqual(projectHarmonicProfiles({ ...structuredClone(DEFAULTS), loads: [], Un: '' }), []);
});

test('getHarmonics / getHarmonicThdi: kaynak kaydı, çıkış, hatalı kaynak; harmonik eklentisi proje verisinden besler', async () => {
  const off = registerHarmonicSource(() => [{ key: 'bus', label: 'x', THDi: 12.5 }, { key: 'nan', THDi: NaN }], 'deneme');
  const off2 = registerHarmonicSource(() => { throw new Error('bozuk'); }, 'bozuk');
  const warn = console.warn; console.warn = () => {};
  try {
    assert.equal(getHarmonicThdi('bus'), 12.5);
    assert.deepEqual(getHarmonics().map((p) => p.source), ['deneme']);
  } finally { console.warn = warn; off(); off2(); }
  assert.equal(getHarmonicThdi('bus'), null);
  await import('../src/ext/harmonics.js');
  const st = structuredClone(DEFAULTS);
  const proj = { ext: { harmonics: st } };
  setHost({ project: () => proj });
  try {
    const r = analyze(normalizeState(structuredClone(st)));
    near(getHarmonicThdi('bus'), r.THDi, 1e-9);
    near(getHarmonicThdi('load:0'), spectrumThdi(idealSpectrum(6)), 1e-9);
    assert.ok(getHarmonics().every((p) => p.source === 'harmonics'));
  } finally { setHost(null); }
});

test('IEEE 519-2022 / IEC 61000-3-6 tablo çapraz denetimi', () => {
  const c = ieee519Class(35); // 20 ≤ Isc/IL < 50
  assert.equal(c.tdd, 8);
  assert.equal(ieee519CurrentLimit(c, 5), 7);
  assert.equal(ieee519CurrentLimit(c, 4), 3.5); // h ≤ 6 çift: %50
  assert.equal(ieee519CurrentLimit(c, 8), 7); // h > 6 çift: tablo değeri (2022)
  assert.equal(ieee519CurrentLimit(c, 13), 3.5);
  assert.deepEqual([iecAlpha(3), iecAlpha(5), iecAlpha(10), iecAlpha(11)], [1, 1.4, 1.4, 2]);
});

test('IEC 60255-151 / IEEE C37.112 sabitleri: M = 10, TMS = 1 süreleri yeniden türetilir', () => {
  // t = k/(M^α − 1) + c
  near(idmtTime(CURVES['IEC-SI'], 10), 0.14 / (10 ** 0.02 - 1), 1e-12); // ≈ 2,971 s
  near(idmtTime(CURVES['IEC-SI'], 10), 2.9706, 1e-3);
  near(idmtTime(CURVES['IEC-VI'], 10), 1.5, 1e-12);
  near(idmtTime(CURVES['IEC-EI'], 10), 80 / 99, 1e-12);
  near(idmtTime(CURVES['IEC-LTI'], 10), 120 / 9, 1e-12);
  near(idmtTime(CURVES['IEEE-MI'], 10), 0.0515 / (10 ** 0.02 - 1) + 0.114, 1e-12); // ≈ 1,207 s
  near(idmtTime(CURVES['IEEE-VI'], 10), 19.61 / 99 + 0.491, 1e-12);
  near(idmtTime(CURVES['IEEE-EI'], 10), 28.2 / 99 + 0.1217, 1e-12);
  // denklem (2): GD üstünde süre sabit
  near(idmtTime(CURVES['IEC-SI'], 40, 1, { gd: 20 }), idmtTime(CURVES['IEC-SI'], 20), 1e-12);
  assert.equal(idmtTime(CURVES['IEC-SI'], 1.05, 1, { gt: 1.1 }), Infinity);
  near(effMult({ tms: 5, mul: 'TD' }), 1, 1e-12);
});

test('Dyn çarpanları: aynı tür AG arıza akımına uygulanır (simetrili bileşen türetmesi)', () => {
  // AG faz-faz akımı (√3/2)·Ik3 → OG'de en büyük hat akımı Ik3 (indirgenmiş) olmalı
  const Ik3 = 20000, r = 0.4 / 10;
  const s2 = seenByUp('2F', (Math.sqrt(3) / 2) * Ik3, 0.4, 10, 'Dyn');
  near(s2.Iph, Ik3 * r, 1e-6);
  near(DYN_FACTOR['1F'], 1 / Math.sqrt(3), 1e-12);
  assert.equal(seenByUp('1F', 1000, 0.4, 10, 'Dyn').Ie, 0); // üçgen sargı 3I0 geçirmez
});

test('IEC 62305-3:2010 değerleri ve küre geometrisi', () => {
  assert.deepEqual(['I', 'II', 'III', 'IV'].map((c) => LPS[c].R), [20, 30, 45, 60]);
  assert.deepEqual(['I', 'II', 'III', 'IV'].map((c) => LPS[c].w), [5, 10, 15, 20]);
  assert.deepEqual(['I', 'II', 'III', 'IV'].map((c) => LPS[c].d), [10, 10, 15, 20]);
  assert.deepEqual(['I', 'II', 'III', 'IV'].map((c) => LPS[c].ki), [0.08, 0.06, 0.04, 0.04]);
  // r² + (R − h)² = R² → r = √(2Rh − h²)
  const R = 45, h = 2, rr = protectedRadius(R, h);
  near(rr * rr + (R - h) ** 2, R * R, 1e-9);
  near(sphereSag(R, 2 * rr), h, 1e-9);
  assert.deepEqual([kcSimple(1), kcSimple(2), kcSimple(5)], [1, 0.66, 0.44]);
  near(separationDistance({ cls: 'III', kc: 0.44, km: 1, l: 10 }).s, 0.04 * 0.44 * 10, 1e-12);
  assert.equal(downConductorCount(30, 15).n, 2);
  assert.equal(downConductorCount(100, 15).n, 7);
});
