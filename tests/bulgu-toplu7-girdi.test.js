// Bara kuvveti, OG kablo, trafo yaşlanma ve OG koruma: yazılmış olanaksız değer öntanımlıya dönmez, sonucu "uygun"a çevirmez (src/karar.js alanDenetimi)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { busbarForces } from '../src/busbar-calc.js';
import { rateCable, neherMcGrath, DEFAULT_INSTALL } from '../src/mvcable/iec60287.js';
import { simulateCycle, SAMPLE_PROFILE } from '../src/net/txaging.js';
import { exampleState, coordinate } from '../src/mvprot.js';
import { separationDistance } from '../src/lightning.js';
import { selectTransformer } from '../src/net/sources.js';
import { alanDenetimi } from '../src/karar.js';
import { toOut } from '../src/i18nout.js';
import { setLang, setOutLang, addCatalog, _resetI18n } from '../src/i18n.js';
import SAMPLES from '../data/mvcable/ornek-kablolar-kurgusal.json' with { type: 'json' };

test('bara: ip = 100 kA ile yetersiz bara, Rp0,2 = 1e12 ya da b = 1e12 yazılınca uygun olmaz', () => {
  const B = { b: 30, d: 5, a: 0.1, l: 1, ip: 100, Fsupport: 1e6, thermal: { on: true, Ith: 10, Tk: 1, thetaB: 65, thetaE: 200 } };
  const r = busbarForces(B); assert.equal(r.ok, true); assert.equal(r.pass, false);
  // elle: Z = 30·5²/6 = 125 mm³; Fm ≈ 0,1732·100²·1/0,1 = 17 321 N; σ = F·l/(8Z) = 17 321·1000/1000 = 17 321 N/mm² (β = 1, am = a)
  assert.ok(Math.abs(r.sigmaM / (r.beta * r.Vsigma * r.Vr) - 17321) < 17321 * 0.05, String(r.sigmaM));
  for (const [o, ad] of [[{ Rp02: 1e12 }, /Rp0,2/], [{ Rp02: -1 }, /Rp0,2/], [{ b: 1e12 }, /b \(mm\)/], [{ beta: -1 }, /β/], [{ Vsigma: 0 }, /Vσ/], [{ VF: -1 }, /VF/], [{ n: 0 }, /sayısı n/], [{ n: 1e12 }, /sayısı n/], [{ E: 110000 }, /E \(Pa\)/],
    [{ n: 2, ls: -1 }, /ls/], [{ mExtra: -5 }, /Ek kütle/], [{ Fsupport: 1e12 }, /Mesnet dayanımı/], [{ thermal: { ...B.thermal, thetaE: 1e12 } }, /θe/], [{ thermal: { ...B.thermal, Ith: -1 } }, /Ith/]]) {
    const q = busbarForces({ ...B, ...o }); assert.equal(q.ok, false, JSON.stringify(o)); assert.match(q.errors.join(), ad);
  }
  assert.equal(busbarForces({ ...B, f: '', thermal: { on: false, thetaE: -500 } }).ok, true); // kullanılmayan alan hesabı durdurmaz
  assert.equal(busbarForces({ ...B, Rp02: '', beta: '', ls: '' }).ok, true); // boş: belgelenmiş varsayılan
});

test('OG kablo: eksi ks / kp, sıfır R20 ya da θmax = 1e12 akım kapasitesini yükseltmez', () => {
  const c = SAMPLES.cables.find((x) => x.id === 'ornek-12-20-cu-240'), I = { ...DEFAULT_INSTALL };
  const r = rateCable(c, I); assert.equal(r.ok, true);
  for (const [o, ad] of [[{ ks: -1 }, /ks/], [{ kp: 1e12 }, /kp/], [{ R20: 0 }, /R20/], [{ R20: -1 }, /R20/], [{ S: 1e12 }, /Kesit/], [{ t3: '', De: '' }, /t3/], [{ De: -5 }, /De/], [{ armour: { t: -1 } }, /Zırh/], [{ screen: { ...c.screen, A: -1, Rs20: 1 } }, /Ekran kesiti/]]) {
    const q = rateCable({ ...c, ...o }, I); assert.equal(q.ok, false, JSON.stringify(o)); assert.match(q.errors.join(), ad);
  }
  for (const [o, ad] of [[{ thetaMax: 1e12 }, /θmax/], [{ rhoSoil: 1e12 }, /ρ/], [{ L: 1000 }, /Derinlik/], [{ f: '' }, /Frekans/], [{ s: -1 }, /Eksenler/]]) {
    const q = rateCable(c, { ...I, ...o }); assert.equal(q.ok, false, JSON.stringify(o)); assert.match(q.errors.join(), ad);
  }
  assert.equal(rateCable(c, { ...I, install: 'air', L: -1, rhoSoil: 1e12 }).ok, true); // havada toprak alanları kullanılmaz
  assert.ok(neherMcGrath(r, { LF: '', rho: 1, L: 1 }).I > 0); for (const LF of [0, -1, 1e12]) assert.equal(neherMcGrath(r, { LF, rho: 1, L: 1 }), null);
});

test('trafo yaşlanma: aşırı R, eksi üs ya da −200 °C ortam sınırı aşan trafoyu uygun göstermez', async () => {
  const g = (p = {}, o = {}) => simulateCycle({ profile: SAMPLE_PROFILE.map((k) => k * 1.4), ambient: 40, params: { cooling: 'ONAN', R: 6, dThetaOr: 60, H: 1.3, gr: 20, ...p }, ...o });
  const r = g(); assert.equal(r.ok, true); assert.equal(r.checks[1].ok, false);
  for (const [p, o] of [[{ R: 1e12 }], [{ x: -1 }], [{ tauO: 1e12 }], [{ k11: 1e12 }], [{ dThetaOr: 0.001 }], [{ dThetaHr: -1 }], [{ gr: 0.001 }], [{}, { ambient: -200 }]]) assert.equal(g(p, o).ok, false, JSON.stringify([p, o]));
  assert.equal(g({ x: '', dThetaHr: 26, gr: -1 }).ok, true); // Δθhr verilince H·gr kullanılmaz
  const { txInput } = await import('../src/ext/thermeq.js'), T = (o, i = {}) => simulateCycle(txInput({ Sr: 1000, peakKVA: 1500, ...o, input: { ambient: 40, profile: SAMPLE_PROFILE.slice(), params: { cooling: 'ONAN', R: 6, dThetaOr: 60, H: 1.3, gr: 20 }, ...i } }, {}));
  assert.equal(T({}).checks[0].ok, true); assert.equal(T({}).checks[1].ok, false); // K_tepe = 1500/1000 = 1,5
  for (const [o, ad] of [[{ Sr: 1e12 }, /Sr/], [{ Sr: -1 }, /Sr/], [{ peakKVA: -5 }, /Tepe yük/]]) assert.match(T(o).errors.join(), ad);
  const P = SAMPLE_PROFILE.slice(); P[3] = 1e12; assert.match(T({}, { profile: P }).errors.join(), /K \(03:00\)/); // ölçekleme öbür saatleri 0'a indirirdi
  assert.match(T({}, { profile: undefined }).errors.join(), /24 saatlik/); // profilsiz eski kayıt: neden yazılır
});

test('OG koruma ve ayırma mesafesi: eksi GT / GD 1 ve 20 sayılmaz; metre yerine milimetre yazılan uzaklık uygun çıkmaz', () => {
  const S = exampleState(); assert.deepEqual(coordinate(S).errors, []);
  for (const [k, v] of [['gt', -1], ['gt', 0], ['gd', -1], ['gd', 1e12]]) { const s = structuredClone(S); s.devices[0].ph.I1[k] = v; assert.match(coordinate(s).errors.join(), /GT\/Is|GD\/Is/, `${k} = ${v}`); }
  const d = (dist) => separationDistance({ ki: 0.08, kc: 1, km: 1, l: 10, dist }); assert.equal(d(0.8).pass, true); assert.equal(d(0.5).pass, false); assert.equal(d(5000).ok, false); // s = 0,08·10 = 0,8 m
});

test('TOC ölçütlü seçim: süre ya da faiz boşsa neden olarak P0, Pk, fiyat gösterilmez', () => {
  const p = { loadKVA: 380, reserve: 20, criterion: 'toc', alternatives: [{ name: 'A', Sr: 630, P0: 0.6, Pk: 6.5, price: 9000 }] };
  assert.equal(selectTransformer({ ...p, cap: { years: 20, rate: 5, price: 2 } }).criterion, 'toc');
  const w = selectTransformer({ ...p, cap: { years: '', rate: 5, price: 2 } }).warnings.join(); assert.match(w, /Değerlendirme süresi/); assert.doesNotMatch(w, /P0/);
  assert.match(selectTransformer({ ...p, alternatives: [{ name: 'A', Sr: 630 }], cap: { years: 20, rate: 5 } }).warnings.join(), /P0, Pk/);
});

test('alan adı kısa ya da birimliyse de ileti belge diline bütün çevrilir', () => {
  const dir = new URL('../src/locales/en/', import.meta.url); _resetI18n();
  for (const f of readdirSync(dir)) if (f.endsWith('.json') && !f.startsWith('_')) addCatalog('en', JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
  setLang('tr', { persist: false }); setOutLang('en');
  try { const [a, b] = alanDenetimi([['', 'Frekans', 0, 1], [9, 'Ekran kesiti A / kalınlık t [A]', 0, 1]]).map((x) => toOut(x)); assert.doesNotMatch(a, /Frekans|girilmedi/); assert.match(b, /^Screen cross-section A \/ thickness t \[A\]: /); } finally { _resetI18n(); }
});
