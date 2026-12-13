// EN 1838 acil aydınlatma çekirdeği (src/light/emergency.js): analitik Lambert armatürüyle elle türetilmiş değerler.
// Lambert dağılımı I(γ) = Φ/π · cos γ ⇒ yatay zeminde E(r) = Φ · h² / (π · d⁴), d² = h² + r². Veriler kurgusaldır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RULES, rulesTable, validateRules, parseRulesJson, normEmergency, emergencyFactor, emergencyTypes, sampleEmergencyType, ratedFlux,
  routeSamples, evalRoute, areaGrid, antiPanic, highRisk, emphasisCheck, glareLimit, glareCheck, maxIntensityInZone, signDistance, signCoverage,
  durationCheck, toFindings, autoSpacing, segmentsCross, toPts, summaryLine,
} from '../src/light/emergency.js';
import { prepareScene, prepareInstance, poseMatrix } from '../src/light/illum.js';
import { parseLdt } from '../src/photometry.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const near = (a, b, tol = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg} beklenen ${b}, bulunan ${a}`);
const lam = (F, h, r) => (F * h * h) / (Math.PI * (h * h + r * r) ** 2);
const T = sampleEmergencyType(200);
const sceneOf = (pts, h = 2.5, MF = 1, type = T) => prepareScene(pts.map(([x, y]) => ({ x, y, z: h, type })), [type], { MF });

test('sınır tablosu: varsayılan geçerli, sürüm/doğrulama alanları, kullanıcı tablosu birleşir, hatalı tablo reddedilir', () => {
  assert.deepEqual(validateRules(DEFAULT_RULES), []);
  assert.equal(DEFAULT_RULES.kullanici_dogruladi, false);
  assert.match(DEFAULT_RULES.surum, /2013/);
  assert.ok(DEFAULT_RULES.surum_notlari.some((n) => n.surum === '2024' && /doğrulanmadı/.test(n.durum)));
  assert.equal(DEFAULT_RULES.kacis_yolu.merkez_min_lx, 1);
  assert.equal(DEFAULT_RULES.kacis_yolu.oran_max, 40);
  assert.equal(DEFAULT_RULES.antipanik.kenar_bandi_m, 0.5);
  const r = parseRulesJson(JSON.stringify({ kacis_yolu: { merkez_min_lx: 2 } }));
  assert.ok(r.table);
  const m = rulesTable(r.table);
  assert.equal(m.kacis_yolu.merkez_min_lx, 2);
  assert.equal(m.kacis_yolu.oran_max, 40, 'eksik alan varsayılandan');
  assert.equal(DEFAULT_RULES.kacis_yolu.merkez_min_lx, 1, 'varsayılan değişmez');
  assert.ok(parseRulesJson('{bozuk').errors.length);
  assert.ok(parseRulesJson(JSON.stringify({ kacis_yolu: { oran_max: -1 } })).errors.some((e) => e.includes('oran_max')));
  assert.ok(parseRulesJson(JSON.stringify({ kamasma: { kademeler: [{ h_max: 3, kacis_cd: 1, yuksek_risk_cd: 1 }, { h_max: 2, kacis_cd: 1, yuksek_risk_cd: 1 }] } })).errors.length);
  assert.ok(parseRulesJson(JSON.stringify({ __proto__: { x: 1 }, yuksek_risk: { olcut: 'ort' } })).table);
});

test('acil armatür verisi: Φ_acil → BLF → tipin kendi verisi → 1 (veri yok); örnek tip Lambert akısı', () => {
  near(ratedFlux(T), 200, 1e-3, 'örnek tip akısı');
  assert.deepEqual(normEmergency({ emFlux: '150', blf: 2, durationMin: 180, mode: 'maintained', supply: 'x' }),
    { emFlux: 150, blf: null, durationMin: 180, mode: 'maintained', supply: 'self', responseS: null });
  const ph = parseLdt(ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? 100 * Math.cos((g * Math.PI) / 180) : 0))], flux: 1000 }), 't.ldt');
  const A = { id: 'A', ph, fluxScale: 1, lampSet: 0 };
  const rated = ratedFlux(A);
  assert.ok(rated > 0);
  near(emergencyFactor(A, { emFlux: rated / 4 }).k, 0.25, 1e-9);
  assert.equal(emergencyFactor(A, { emFlux: rated / 4 }).src, 'emFlux');
  near(emergencyFactor(A, { blf: 0.1 }).k, 0.1, 1e-12);
  assert.equal(emergencyFactor(A, { blf: 0.1, emFlux: rated / 2 }).src, 'emFlux', 'Φ_acil BLF önüne geçer');
  assert.equal(emergencyFactor({ ...A, emergency: { blf: 0.3 } }, null).src, 'tip');
  const none = emergencyFactor(A, null);
  assert.equal(none.k, 1); assert.equal(none.src, 'yok');
  const [E] = emergencyTypes([A], { A: { blf: 0.2, durationMin: 60 } });
  near(E.fluxScale, 0.2, 1e-12);
  assert.equal(A.fluxScale, 1, 'özgün tip değişmez');
  assert.equal(E.em.durationMin, 60);
  // ölçek aydınlık düzeyine doğrusal yansır
  const s1 = prepareScene([{ x: 0, y: 0, z: 3, type: A }], [A]), s2 = prepareScene([{ x: 0, y: 0, z: 3, type: E }], [E]);
  near(s2[0].k / s1[0].k, 0.2, 1e-12);
});

test('kaçış yolu örnekleri: ≤ 2 m tek şerit, orta bant genişliğin %50si; > 2 m eşit şeritler; köşeler korunur', () => {
  const S = routeSamples([[0, 0], [10, 0]], 1.2, { step: 0.5 });
  assert.equal(S.n, 1); assert.equal(S.strips.length, 1);
  assert.equal(S.strips[0].centre.length, 21);
  near(S.strips[0].half, 0.3, 1e-12, 'orta bant yarı genişliği w/4');
  const ys = S.strips[0].band.map((p) => p.y);
  near(Math.min(...ys), -0.3, 1e-12); near(Math.max(...ys), 0.3, 1e-12);
  const W = routeSamples([[0, 0], [4, 0]], 5, { step: 1 });
  assert.equal(W.n, 3);
  near(W.strips[0].width, 5 / 3, 1e-12);
  near(W.strips[0].offset, -5 / 2 + 5 / 6, 1e-12);
  near(W.strips[2].offset, 5 / 2 - 5 / 6, 1e-12);
  const L = routeSamples([[0, 0], [3, 0], [3, 4]], 1, { step: 1 });
  assert.equal(L.length, 7);
  assert.ok(L.strips[0].centre.some((p) => Math.abs(p.x - 3) < 1e-12 && Math.abs(p.y) < 1e-12), 'köşe noktası');
  assert.equal(new Set(L.strips[0].centre.map((p) => `${p.x},${p.y}`)).size, L.strips[0].centre.length, 'yinelenen nokta yok');
  assert.throws(() => routeSamples([[0, 0]], 1), /iki noktalı/);
  assert.throws(() => routeSamples([[0, 0], [1, 0]], 0), /genişliği/);
  assert.deepEqual(toPts([0, 0, 0, 0, 1, 2]), [[0, 0], [1, 2]]);
});

test('kaçış yolu denetimi: analitik Lambert değerleri, merkez/bant/oran sınırları ve bulgular', () => {
  const h = 2.5;
  // 20 m koridor, armatür ortada: merkez hattı uçları r = 10 m
  const res = evalRoute(sceneOf([[10, 0]], h), { pts: [[0, 0], [20, 0]], width: 1, label: 'K1' }, { step: 0.5 });
  near(res.strips[0].centre.Emax, lam(200, h, 0), 1e-9, 'armatür altı');
  near(res.Emin, lam(200, h, 10), 1e-3, 'uçta');
  near(res.ratio, lam(200, h, 0) / lam(200, h, 10), 1e-3);
  // bant kenarı (ortada, y = ±0,25) ve uç köşesi (5, ±0,25)
  near(res.bandMin, lam(200, h, Math.hypot(10, 0.25)), 1e-3);
  assert.equal(res.checks.find((c) => c.key === 'merkez').ok, false);
  assert.equal(res.checks.find((c) => c.key === 'oran').ok, false, `oran ${res.ratio}`);
  const F = toFindings([{ ...res, uid: 'U1' }]);
  assert.ok(F.some((f) => f.code === 'EM.KACIS.MERKEZ' && f.severity === 'error' && f.refs.uids[0] === 'U1' && /K1/.test(f.message)));
  assert.ok(F.some((f) => f.code === 'EM.KACIS.ORAN'));
  // 2 m aralıklı armatürler: tüm koşullar sağlanır
  const ok = evalRoute(sceneOf([0, 2, 4, 6, 8, 10].map((x) => [x, 0]), h), { pts: [[0, 0], [10, 0]], width: 1.5 });
  assert.ok(ok.ok, summaryLine(ok));
  assert.equal(toFindings([ok]).length, 0);
  // MF doğrusal
  const m8 = evalRoute(sceneOf([[10, 0]], h, 0.8), { pts: [[0, 0], [20, 0]], width: 1 });
  near(m8.Emin, 0.8 * res.Emin, 1e-9);
  // geniş yol: şerit merkezleri
  const wide = evalRoute(sceneOf([[5, 0]], h), { pts: [[0, 0], [10, 0]], width: 4 });
  assert.equal(wide.nStrips, 2); assert.ok(wide.wide);
  near(wide.Emin, lam(200, h, Math.hypot(5, 1)), 1e-3, 'şerit merkezi y = ±1');
});

test('anti-panik: 0,5 m kenar bandı dışı ızgara, Emin/oran, küçük alan notu; yüksek risk gerekli değer ve U0', () => {
  const ring = [0, 0, 10, 0, 10, 8, 0, 8];
  near(autoSpacing(10), 0.2 * 5, 1e-12);
  const G = areaGrid(ring, { spacing: 1, border: 0.5 });
  assert.ok(G.pts.length > 0);
  assert.ok(G.pts.every((p) => p.x >= 0.5 - 1e-9 && p.x <= 9.5 + 1e-9 && p.y >= 0.5 - 1e-9 && p.y <= 7.5 + 1e-9));
  assert.equal(areaGrid(ring, { spacing: 1 }).pts.length, 80);
  const sc = sceneOf([[2.5, 2], [7.5, 2], [2.5, 6], [7.5, 6]], 3);
  const ap = antiPanic(sc, { ring, label: 'Salon' }, { spacing: 1 });
  assert.equal(ap.n, G.pts.length);
  assert.ok(ap.Emin > 0.5 && ap.ok, summaryLine(ap));
  assert.equal(ap.small, false);
  const tiny = antiPanic(sc, { ring: [0, 0, 0.8, 0, 0.8, 0.8, 0, 0.8] }, { spacing: 0.1 });
  assert.equal(tiny.unchecked, true);
  assert.ok(toFindings([tiny]).some((f) => f.code === 'EM.ANTIPANIK.CEKIRDEK' && f.severity === 'unchecked'));
  const small = antiPanic(sc, { ring: [0, 0, 6, 0, 6, 6, 0, 6] }, { spacing: 1 });
  assert.ok(small.small);
  assert.ok(toFindings([small]).some((f) => f.code === 'EM.ANTIPANIK.ALAN' && f.severity === 'info'));
  const dark = antiPanic(sceneOf([[50, 50]], 3), { ring }, { spacing: 1 });
  assert.equal(dark.ok, false);
  assert.ok(toFindings([dark]).some((f) => f.code === 'EM.ANTIPANIK.MIN'));
  // yüksek risk: max(0,1·300; 15) = 30; max(0,1·100; 15) = 15
  const hr = highRisk(sceneOf([[1, 1]], 1.5, 1, sampleEmergencyType(2000)), { ring: [0, 0, 2, 0, 2, 2, 0, 2], Etask: 300, wp: 0.85 }, { spacing: 0.5 });
  near(hr.Ereq, 30, 1e-12);
  assert.equal(highRisk(sc, { ring, Etask: 100 }, { spacing: 2 }).Ereq, 15);
  near(hr.U0, hr.Emin / hr.Eavg, 1e-12);
  near(hr.Emax, lam(2000, 0.65, Math.hypot(0.25, 0.25)), 1e-3, 'görev düzlemi wp = 0,85 m');
  assert.equal(hr.checks[0].value, hr.Emin, 'varsayılan ölçüt Emin');
  const avgR = rulesTable({ yuksek_risk: { olcut: 'ort' } });
  assert.equal(highRisk(sc, { ring, Etask: 100 }, { spacing: 2, rules: avgR }).crit, 'ort');
  assert.throws(() => highRisk(sc, { ring, Etask: 0 }), /E_görev/);
});

test('vurgu noktaları: 2 m yatay uzaklık ve ekipmanda düşey / yatay 5 lx', () => {
  const sc = sceneOf([[0, 0]], 2.5, 1, sampleEmergencyType(1000));
  const pts = [
    { x: 1.5, y: 0, kind: 'cikis', label: 'Ç1', uid: 'A' },
    { x: 3, y: 0, kind: 'cikis', label: 'Ç2' },
    { x: 1, y: 0, kind: 'yangin', az: 180, label: 'YD1' },
  ];
  const R = emphasisCheck(sc, pts, { measure: 'Ev' });
  assert.equal(R[0].ok, true); near(R[0].dist, 1.5, 1e-12);
  assert.equal(R[1].ok, false);
  // Ev: armatüre bakan yüz (az = 180°), 1,2 m'de: E = I(γ)·cos(açı)/d²
  const dz = 2.5 - 1.2, d = Math.hypot(1, dz), cg = dz / d;
  const I = (1000 / Math.PI) * cg;
  near(R[2].E, (I * (1 / d)) / (d * d), 1e-3, 'düşey Ev');
  assert.equal(R[2].measure, 'Ev');
  const Rh = emphasisCheck(sc, [pts[2]], { measure: 'Eh' });
  near(Rh[0].E, lam(1000, 2.5, 1), 1e-3, 'yatay Eh zeminde');
  const F = toFindings(R);
  assert.ok(F.some((f) => f.code === 'EM.VURGU.MESAFE' && /Ç2/.test(f.message)));
  assert.ok(!F.some((f) => /Ç1/.test(f.message)));
});

test('kamaşma: tablo kademeleri, eğimli armatür dahil 60–90° bölgesinde en büyük şiddet', () => {
  assert.equal(glareLimit(2.4), 500); assert.equal(glareLimit(2.5), 900); assert.equal(glareLimit(2.4, 'yuksek_risk'), 1000);
  assert.equal(glareLimit(4.49), 3500); assert.equal(glareLimit(12), 5000); assert.equal(glareLimit(12, 'yuksek_risk'), 10000);
  const big = sampleEmergencyType(10000);
  const prep = prepareInstance({ x: 0, y: 0, z: 3, type: big }, big, { MF: 1 });
  const mx = maxIntensityInZone(prep);
  near(mx.I, (10000 / Math.PI) * 0.5, 1e-9, 'γ = 60°');
  near(mx.gamma, 60, 1e-12);
  // 30° eğik armatür: ışık ekseni yana kalkar → bölgede daha büyük şiddet (γ_yerel = 30°)
  const tilted = prepareInstance({ x: 0, y: 0, z: 3, tilt: Math.PI / 6, type: big }, big, { MF: 1 });
  assert.ok(Math.abs(poseMatrix(0, Math.PI / 6, 0)[8] - Math.cos(Math.PI / 6)) < 1e-12);
  near(maxIntensityInZone(tilted).I, (10000 / Math.PI) * Math.cos(Math.PI / 6), 1e-3);
  const G = glareCheck([{ x: 0, y: 0, z: 2.4, type: big, uid: 'L1' }, { x: 5, y: 0, z: 2.4, type: big, uid: 'L2' }]);
  assert.equal(G.length, 1, 'aynı tip/yükseklik bir kez');
  assert.equal(G[0].n, 2); assert.deepEqual(G[0].uids, ['L1', 'L2']);
  assert.equal(G[0].limit, 500); assert.equal(G[0].ok, false);
  assert.ok(toFindings(G).some((f) => f.code === 'EM.KAMASMA' && f.refs.uids.length === 2));
  assert.equal(glareCheck([{ x: 0, y: 0, z: 2.4, type: T }])[0].ok, true);
});

test('güvenlik işaretleri: d = Z·h, görüş açısı ve duvar engeli', () => {
  assert.equal(signDistance(0.2, 'ic'), 40);
  assert.equal(signDistance(0.2, 'dis'), 20);
  assert.equal(signDistance(0, 'ic'), 0);
  const sign = { x: 0, y: 0, dir: 0, h: 0.1, illum: 'dis' }; // d = 10 m, +x yönüne bakar
  const pts = [{ x: 5, y: 0 }, { x: 12, y: 0 }, { x: -3, y: 0 }, { x: 5, y: 4 }];
  const C = signCoverage([sign], pts);
  assert.deepEqual(C.points.map((p) => p.ok), [true, false, false, true]);
  const W = signCoverage([sign], [{ x: 5, y: 0 }], { segments: [[[2, -1], [2, 1]]] });
  assert.equal(W.ok, false, 'duvar görüşü keser');
  assert.ok(segmentsCross([0, 0], [5, 0], [2, -1], [2, 1]));
  assert.ok(!segmentsCross([0, 0], [1, 0], [2, -1], [2, 1]));
  const F = toFindings([{ kind: 'signs', label: 'K1', ok: false, covered: 1, total: 4, firstGap: { x: 12, y: 0 } }]);
  assert.equal(F[0].code, 'EM.ISARET.KAPSAM');
});

test('süre, Ra ve akı verisi bulguları; bulgu kimliği için anahtar', () => {
  assert.deepEqual(durationCheck({ durationMin: 60 }).ok, true);
  const d = durationCheck({ durationMin: 60 }, 180);
  assert.equal(d.ok, false); assert.equal(d.required, 180);
  assert.equal(durationCheck({}).missing, true);
  const F = toFindings([
    { kind: 'duration', typeId: 'A', ...d }, { kind: 'duration', typeId: 'B', ...durationCheck({}) },
    { kind: 'ra', typeId: 'A', value: 30, limit: 40 }, { kind: 'ra', typeId: 'C', value: 80, limit: 40 },
    { kind: 'flux', typeId: 'A', src: 'yok' }, { kind: 'flux', typeId: 'ACIL-ORNEK', src: 'tip', sample: true },
  ]);
  assert.deepEqual(F.map((f) => `${f.code}:${f.severity}`), ['EM.SURE:error', 'EM.SURE:unchecked', 'EM.RA:warning', 'EM.AKI:unchecked', 'EM.ORNEK:info']);
  assert.ok(F.every((f) => f.key), 'kimlik anahtarı');
});
