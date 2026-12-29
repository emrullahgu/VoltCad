// PANO, MESAJLAR (kurallar) ve BOYUTLANDIR aynı devre için aynı şeyi söyler: kablonun kısa devre dayanımı (IEC 60364-4-43 434.5.2) ve diğer ölçütler
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeProject, newPanel, rowStatus, rowVerdictText, panelStatus, panelCsv, panelEntities, setPanelNet } from '../src/panel.js';
import { dimensionProject } from '../src/net/dimension.js';
import { scAnalyze } from '../src/net/shortcircuit.js';
import { buildNetModel } from '../src/net/model.js';
import { newTccDevice, tripModel } from '../src/tcc/devices.js';
import { i2tBound } from '../src/tcc/gg.js';
import { rowI2, rowWithstand } from '../src/net/withstand.js';
import { evaluate } from '../src/rules.js';
import { panelLevelIssues, withstandNote } from '../src/rules/panel-level.js';
import { safetyCategory } from '../src/rules/fire.js';
import { electricalReport } from '../src/elreport.js';
import { CadDocument } from '../src/document.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { DocxDoc } from '../src/docx.js';

setPanelNet(null);
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} ≈ ${b}`);
const dev = (m, In, o = {}) => newTccDevice(m, { In, ...o });
/** Tek devreli, dayanım dışında her denetimi geçen pano */
const tek = (pn, row) => ({ list: [{ ...newPanel(), name: 'A', sys: 'TN-S', method: 'C', Ze: 0.0231, Ik3: 10, Icn: 25, feeder: { cable: 'NYY', L: 10, S: 50, mat: 'Cu' }, ...pn,
  circuits: [{ no: '1', desc: 'Yük', kind: 'diger', phase: 'L1', P: 2, cos: 1, L: 20, S: 2.5, mat: 'Cu', cable: 'NYM', curve: 'B', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A', ...row }] }], source: null });
const veri = dev('MCB-60898', 16, { curve: 'B' }); veri.letThrough.i2t = [[500, 3000], [6000, 20000], [15000, 50000]];
const sinif3 = (curve) => { const d = dev('MCB-60898', 16, { curve }); d.device.icn3 = 6000; return d; };
const gG = dev('FUSE', 16, { curves: { unit: 'A', min: [[20.8, 7200], [80, 2], [320, 0.005]], max: [[25.6, 7200], [96, 3], [400, 0.01]] } });
const TP = { In: 160, phase: '3F', P: 60, S: 95, cable: 'NYY' };
// [ad, proje, dayanım, neden, satır sonucu]
const DURUM = [
  ['bilinen I²t', tek({}, { tcc: veri }), 'ok', null, 'ok'],
  ['MCB B, enerji sınıfı bilinmiyor', tek({}, {}), 'unchecked', 'I2T', 'ok'],
  ['MCB B, sınıf 3', tek({ Ik3: 5, Ze: 0.05 }, { tcc: sinif3('B') }), 'ok', null, 'ok'],
  ['MCB C, sınıf 3', tek({ Ik3: 5, Ze: 0.05 }, { curve: 'C', tcc: sinif3('C') }), 'ok', null, 'ok'],
  ['MCB D: standartta sınıf sınırı yok', tek({ Ik3: 5, Ze: 0.05 }, { curve: 'D', tcc: sinif3('D') }), 'unchecked', 'I2T', 'ok'],
  ['gG sigorta, eğri yok (kapı değerleri alt sınırdır)', tek({}, { tcc: dev('FUSE', 16) }), 'unchecked', 'DEV', 'ok'],
  ['gG sigorta, eğri var', tek({}, { tcc: gG }), 'unchecked', 'I2T', 'ok'],
  ['kompakt şalter, Ii girilmiş, 10 kA', tek({}, { ...TP, Ii: 1600 }), 'ok', null, 'ok'],
  ['kompakt şalter, Ii girilmemiş, 10 kA', tek({}, TP), 'unchecked', 'II', 'ok'],
  ['kompakt şalter, Ii girilmiş, 25 kA', tek({ Ik3: 25, Ze: 0.0092 }, { ...TP, Ii: 1600 }), 'unchecked', 'I2T', 'ok'],
  ['küçük Ik', tek({ Ik3: 0.6, Ze: 0.385 }, { P: 1, L: 60 }), 'ok', null, 'ok'],
  ['t ≥ 0,1 s, yeterli', tek({ Ik3: 0.19, Ze: 1.21 }, { curve: 'D', P: 1, L: 5, S: 4 }), 'ok', null, 'ok'],
  ['t ≥ 0,1 s, süre standartta verilmeyen ara değer', tek({ Ik3: 0.19, Ze: 1.21 }, { curve: 'D', P: 1, L: 5 }), 'unchecked', 'CURVE', 'ok'],
  ['t ≥ 0,1 s, yetersiz (PE 2,5 mm²)', tek({ Ik3: 1, Ze: 0.231 }, { In: 63, curve: 'D', phase: '3F', P: 20, S: 16, Spe: 2.5, cable: 'NYY', L: 5 }), 'bad', 'any', 'bad'],
  ['Ik bilinmiyor', tek({ Ik3: undefined, Ze: undefined }, {}), 'unchecked', 'IK', 'unchecked'],
];

test('cihaz × Ik durumları: PANO, MESAJLAR, BOYUTLANDIR, CSV ve cetvel dayanım için aynı şeyi söyler', () => {
  for (const [ad, P, st, why, satir] of DURUM) {
    const pn = P.list[0], res = computeProject(P.list, P.source).get('A'), r = res.rows[0], d = dimensionProject(P, { checkOnly: true, net: null }).rows[0];
    assert.equal(r.wst.status, st, ad); if (why && why !== 'any') assert.equal(r.wst.why, why, ad);
    assert.equal(d.criteria.c2.status, st, ad); assert.equal(rowStatus(pn, r), satir, ad);
    const F = evaluate({ project: P }, { packs: ['panel'] }).findings.map((f) => f.code);
    assert.equal(F.includes('PNL.WST'), st === 'bad', ad); assert.equal(F.filter((c) => c === 'PNL.WSTUNK').length, st === 'unchecked' ? 1 : 0, ad);
    const csv = panelCsv(pn, P.list, P.source), sheet = JSON.stringify(panelEntities(new CadDocument(), pn, [0, 0], 2.5, P.list, P.source).entities);
    for (const s of [csv, sheet]) { assert.equal(/kısa devre dayanımı \(I²t ≤ k²S²\) kontrol edilemedi, sonuca dahil değil/.test(s), st === 'unchecked', ad); assert.equal(/Denetim: UYGUN(?! DEĞİL)/.test(s), satir === 'ok', ad); }
    assert.equal(rowVerdictText('ok', r), st === 'unchecked' ? 'Uygun (kısa devre dayanımı kontrol edilemedi)' : 'Uygun', ad);
    assert.equal(panelStatus(pn, res).status, satir, ad); // dayanım verisi eksikliği satırı düşürmez; panoda tek not kalır
  }
});

test('elektrik hesap raporu (PDF ve Word) dayanımı pencerelerden fazla söylemez', async () => {
  for (const Base of [PdfDoc, DocxDoc]) for (const [ad, P, st, , satir] of DURUM) {
    const log = [];
    class Doc extends Base { para(s, ...a) { log.push(String(s)); return super.para(s, ...a); } heading(s, ...a) { log.push(String(s)); return super.heading(s, ...a); } }
    await electricalReport(P.list, { project: 'X' }, P.source, { Doc });
    const son = log.slice(log.findIndex((s) => /^4\. Sonuç/.test(s)) + 1).join('\n');
    assert.equal(/1 devrenin 1 tanesinde kontrol edilemedi ve bu sonuca dahil değildir: A \(1\)/.test(son), st === 'unchecked', ad);
    assert.equal(/bütün devrelerde sağlanmaktadır/.test(son), st === 'ok', ad);
    assert.equal(/kısa devre dayanımı sağlanmıyor/.test(son), st === 'bad', ad);
    if (satir === 'ok') assert.doesNotMatch(son, /^• .*(dayanım|I²t)/m, ad); // veri eksikliği uygunsuzluk sayılmaz
  }
});

test('elle hesap: üst sınır, enerji sınıfı 3, I2', () => {
  // ani açma ≤ 0,1 s (IEC 60898-1), κ = 1,8, f = 50 Hz: i = √2·Ik·(−cos ωt + e^(−t/τ)); κ = 1,02 + 0,98·e^(−3R/X) → R/X = 0,0762, τ = X/(ωR) = 41,8 ms
  const rx = -Math.log((1.8 - 1.02) / 0.98) / 3, tau = 1 / (2 * Math.PI * 50 * rx); near(tau, 0.0418, 2e-4);
  const enerji = (T) => { let s = 0; const n = 20000, h = T / n; for (let k = 0; k < n; k++) { const t = (k + 0.5) * h; s += 2 * (-Math.cos(100 * Math.PI * t) + Math.exp(-t / tau)) ** 2 * h; } return s; };
  near(enerji(0.1), 0.144, 0.006); near(enerji(0.2), 0.245, 0.006); // ×Ik²: 0,2 ve 0,4 bunların üstünde
  const B16 = tripModel(dev('MCB-60898', 16, { curve: 'B' })), TM = tripModel(dev('TM-60947', 160));
  assert.equal(i2tBound(B16, 1000).bound, 200000); assert.equal(i2tBound(TM, 10000).bound, 40e6);
  assert.ok(i2tBound(B16, 1000).bound > enerji(0.1) * 1e6 && i2tBound(TM, 10000).bound > enerji(0.2) * 1e8);
  // 2,5 mm² Cu PVC: k²S² = (115·2,5)² = 82 656 A²s → 0,2·Ik² ≤ 82 656 ⇔ Ik ≤ 642,9 A
  const w = (Ik) => rowWithstand({ pn: { Ze: null, U1: 230, U: 400 }, row: { InUsed: 16, S: 2.5, L: 10, curve: 'B', cable: 'NYM', mat: 'Cu' }, Ik }).status;
  assert.deepEqual([w(642), w(644)], ['ok', 'unchecked']);
  // sınıf 3, B16, Icn 6000: 35 000 A²s (EN 60898-1 Tablo ZA.1); Icn üstünde geçmez
  const C3 = tripModel(sinif3('B')); assert.equal(i2tBound(C3, 5000, 400).bound, 35000); assert.equal(i2tBound(C3, 6500, 400).boundBy, 'süre');
  // gG 63 A: If = 1,6·63 = 100,8 A; Iz′ = 65 A → 1,45·65 = 94,25 A: In ≤ Iz′ olduğu hâlde I2 koşulu sağlanmaz; 70 A'da 101,5 A sağlanır. MCB 63 A: 91,35 A sağlar
  const q = (tcc, IzC) => rowI2({ InUsed: 63, curve: 'B', IzC, ...(tcc ? { tcc } : {}) });
  const s = q(dev('FUSE', 63), 65); near(s.I2, 100.8, 1e-9); near(s.lim, 94.25, 1e-9); assert.equal(s.ok, false); assert.equal(q(dev('FUSE', 63), 70).ok, true); near(q(null, 65).I2, 91.35, 1e-9); assert.equal(q(null, 65).ok, true);
});

// Üst sınır yalnız cihaz gerçekten ani açıyorsa ve Ik kesme kapasitesini aşmıyorsa geçerlidir; kalanı "kontrol edilemedi" olur
const uc = (pn, row) => { const P = tek(pn, { phase: '3F', cable: 'NYY', ...row }), r = computeProject(P.list, null).get('A').rows[0], d = dimensionProject(P, { checkOnly: true, net: null }).rows[0]; return { r, d, P }; };
const etu = (s) => newTccDevice('ETU-LSIG', { In: 160, settings: { Ir: 1, tr: 10, Ii: null, ...s } });
test('kanıtlanamayan dayanım "yeterli" olmaz: Icn, Ii, paralel kablo, K / Z, nötr, PE, TT hat sonu, geçersiz eğri', () => {
  const M = { In: 160, S: 95, P: 60, Ii: 1600 }, k9 = { Ik3: 9, Ze: 0.026 };
  for (const [ad, pn, row, st, why] of [
    ['Ik > Icn', { ...k9, Icn: 6 }, { In: 63, S: 35, P: 20 }, 'unchecked', 'ICN'],
    ['Icn boş', { ...k9, Icn: '' }, { In: 63, S: 35, P: 20 }, 'unchecked', 'ICN'],
    ['Icn yeterli', { ...k9, Icn: 10 }, { In: 63, S: 35, P: 20 }, 'ok', null],
    ['kompakt şalter, Icn boş', { Icn: '' }, M, 'unchecked', 'ICN'],
    ['paralel 2×50', {}, { ...M, S: 50, n: 2 }, 'unchecked', 'PAR'],
    // K / Z eşiği standartta yoktur (yalnız tipik üretici değeri): eski beklenti (35 mm² "ok") kabule dayanıyordu; ürün eğrisi girilince kanıtlanır
    ['K eğrisi, 35 mm², ürün eğrisi yok', { Ik3: 5.5, Ze: 0.042 }, { In: 40, S: 35, P: 15, curve: 'K' }, 'unchecked', 'KZ'],
    ['K eğrisi, 35 mm², ürün eğrisi var', { Ik3: 5.5, Ze: 0.042 }, { In: 40, S: 35, P: 15, curve: 'K', tcc: dev('MCB-60898', 40, { curve: 'K', curves: { unit: 'xIn', min: [[1.05, 7200], [10, 0.5], [10, 0.01]], max: [[1.3, 3600], [8, 5], [14, 1], [14, 0.02]] } }) }, 'ok', null],
    ['ısıl bölge', { Ik3: 1.8, Ze: 0.13 }, M, 'unchecked', 'CURVE'],
    ['küçük nötr', {}, { ...M, SN: 16 }, 'unchecked', 'N'],
    ['TT, sınıf 3, hat sonu', { sys: 'TT', Ze: '', Ra: 10, Ik3: 3, Icn: 6 }, { phase: 'L1', curve: 'C', L: 200, tcc: sinif3('C') }, 'unchecked', 'FAR'],
    ['nötr PE kesitinden küçük, hat sonu', { Ik3: 2.5, Ze: 0.05 }, { ...M, SN: 35, Spe: 50, L: 80 }, 'unchecked', 'FAR'],
    ['geçersiz eğri', { Ik3: 0.6, Ze: 0.385 }, { phase: 'L1', curve: 'S', P: 1 }, 'unchecked', 'DEV'],
  ]) {
    const { r, d } = uc(pn, row);
    assert.equal(r.wst.status, st, ad); assert.equal(r.wst.why ?? null, why, ad); assert.equal(d.criteria.c2.status, st, `${ad} BOYUTLANDIR`);
  }
});
test('gecikmeli şalterde yalnız PE yetmiyorsa Ik3 ile hata verilmez; toprak arızası akımı da yetmiyorsa verilir', () => {
  // 10 kA, 0,335 s: 33,5·10⁶ A²s; faz (115·95)² = 119·10⁶; PE (115·50)² = 33·10⁶. Ze 0,05 Ω: Ik1 = 0,95·230/0,05 = 4,37 kA → en çok 0,44 s: 8,4·10⁶
  const row = { In: 160, S: 95, Spe: 50, P: 60, tcc: etu({ tr: 30, Isd: 6, tsd: 0.4 }) };
  for (const [Ze, st] of [[0.05, 'unchecked'], [0.0231, 'bad']]) { const { r, d } = uc({ Ze }, row); assert.equal(r.wst.status, st, `Ze ${Ze}`); assert.equal(d.criteria.c2.status, st, `BOYUTLANDIR Ze ${Ze}`); }
});
test('aM sigorta: motorda aşırı yükü termik röle keser (hata değil, kontrol edilemedi); başka yükte hatadır', () => {
  for (const [kind, st, kod] of [['motor', 'unchecked', 'PNL.I2AM'], ['diger', 'bad', 'PNL.I2']]) {
    const { r, d, P } = uc({}, { kind, S: 6, P: 4, tcc: newTccDevice('FUSE', { In: 16, fuseClass: 'aM' }) });
    assert.equal(rowStatus(P.list[0], r), st, kind); assert.equal(d.criteria.c1.status, st, kind);
    assert.deepEqual(evaluate({ project: P }, { packs: ['panel'] }).findings.map((f) => f.code).filter((c) => /^PNL\.I2/.test(c)), [kod]);
  }
});

// ---------------------------------------------------------------- üretilmiş panolar
const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; };
const pick = (r, a) => a[Math.floor(r() * a.length)];
const SEC = [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120];
function board(r) {
  const src = pick(r, [null, { Sr: 630, uk: 6, U: 400 }, { Sr: 100, uk: 4, U: 400 }, { Sr: 1000, uk: 6, U: 400, SkQ: 500, Pk: 9 }]);
  const mk = (name, o) => ({ ...newPanel(), name, supply: pick(r, ['sayac', 'trafo']), method: pick(r, ['C', 'B1', 'E', 'D1']), kgBuried: 0.9, group: pick(r, [1, 1, 3]), sys: pick(r, ['', 'TN-S', 'TN-S', 'TN-C-S', 'TT', 'IT']), Icn: pick(r, [6, 10, 25]), ...o });
  const row = (k) => {
    const p = pick(r, ['L1', 'L2', 'L3', '3F']), In = pick(r, [6, 10, 16, 20, 25, 32, 40, 63, 100, 160, 250]), S = pick(r, SEC.filter((s) => s >= In / 8)), mat = pick(r, ['Cu', 'Cu', 'Cu', 'Al']);
    const c = { no: String(k + 1), desc: `Yük ${k}`, kind: pick(r, ['aydinlatma', 'priz', 'motor', 'diger']), phase: p, P: +(In * (p === '3F' ? 0.6 : 0.2) * (0.3 + r() * 0.8)).toFixed(2), cos: pick(r, [0.8, 0.9, 1]), L: pick(r, [5, 20, 40, 80, 150]), S, mat: mat === 'Al' && S >= 16 ? 'Al' : 'Cu', cable: pick(r, ['NYY', 'N2XH', 'NYM']), curve: pick(r, ['B', 'C', 'D']), In, rcd: r() < 0.5, rcdIdn: 30, rcdType: 'A' };
    if (c.mat === 'Al') c.Iz = Math.round(S * 2.5);
    if (r() < 0.1) c.Spe = S > 16 ? 16 : S;
    if (r() < 0.1 && S >= 50) c.n = 2;
    const q = r();
    if (q < 0.12 && In <= 63) { c.tcc = dev('MCB-60898', In, { curve: c.curve }); c.tcc.device.icn3 = pick(r, [6000, 10000]); }
    else if (q < 0.22) { c.tcc = dev(In > 125 ? 'TM-60947' : 'MCB-60898', In, { curve: c.curve }); c.tcc.letThrough.i2t = [[500, 500 * In / 16], [6000, 9000 * In / 16], [25000, 60000 * In / 16]]; }
    else if (q < 0.3) c.tcc = dev('FUSE', In);
    else if (q < 0.38) c.tcc = dev('FUSE', In, { curves: { unit: 'A', min: [[1.3 * In, 7200], [5 * In, 2], [20 * In, 0.005]], max: [[1.6 * In, 7200], [6 * In, 3], [25 * In, 0.01]] } });
    if (r() < 0.04) delete c.L;
    if (r() < 0.03) delete c.P;
    return c;
  };
  const root = mk('A', { feeder: { cable: 'NYY', L: pick(r, [10, 50]), S: pick(r, [25, 95, 150]), mat: 'Cu' }, mainIn: pick(r, ['', '', 250]), ...(src ? {} : pick(r, [{ Ze: 0.05, Ik3: 10 }, { Ze: 0.3, Ik3: 3 }, { Ze: 0.8 }, { Ik3: 15 }, {}, { Ze: 2, Ik3: 1 }])) });
  root.circuits = Array.from({ length: 4 }, (_, k) => row(k));
  const kid = mk('B', { parent: 'A', sys: pick(r, ['', root.sys]), feeder: { cable: pick(r, ['NYY', 'N2XH']), L: pick(r, [10, 60, 200]), S: pick(r, [10, 25, 70]), mat: 'Cu' } });
  kid.circuits = Array.from({ length: 3 }, (_, k) => row(k));
  return { list: [root, kid], source: src };
}
const over = (v, lim) => v != null && lim > 0 && v > lim + 1e-9;
/** PANO satırının dört ölçütü */
const panoCrit = (q) => ({
  c1: q.warnIn || q.okIz === false || q.i2?.ok === false ? 'bad' : q.okIz == null || q.I == null ? 'unchecked' : 'ok',
  c2: q.wst?.status,
  c3: q.loopMiss || !q.loop ? 'unchecked' : q.loop.ok || q.loop.okAny || q.loop.viaRcd ? 'ok' : 'bad',
  c4: over(q.pctMax ?? q.pct, q.lim) || over(q.cumMax, q.limT) ? 'bad' : q.pct == null || q.cumMiss ? 'unchecked' : 'ok',
});
/**
 * Doğru olan ayrılıklar; başkası hatadır.
 * MOT: PANO motor katkısının üst sınırını kullanır, sonuç sınırda kalınca "ok" demez (BOYUTLANDIR'ın akımı daha küçüktür).
 * CMIN: PANO U0, BOYUTLANDIR cmin·U0 ile denetler; PANO bunu PNL.LOOPCMIN ile yazar.
 * EKSIK: PANO'da döngü verisi eksik (Ze, RA, ITKAK …): PANO "ok" demez.
 * ZE: girilen Ze besleme hattının kendi döngüsünden küçük, kaynak verisi yok: PANO karşılaştıramaz, BOYUTLANDIR farkı kendi notunda yazar (tests/d6-pano-sonuc.test.js "kaynak yoksa karşılaştırılmaz").
 */
function neden(k, p, b, { q, d, F, src }) {
  if (k === 'c2' && p === 'unchecked' && q.wst.why === 'MOT') return 'MOT';
  if (k === 'c3' && p === 'ok' && b === 'bad' && F.has(`${d.pano}/${d.no}/PNL.LOOPCMIN`)) return 'CMIN';
  if (k === 'c3' && p === 'unchecked' && b === 'bad' && (q.loopMiss || !q.loop)) return 'EKSIK';
  if (k === 'c3' && p === 'ok' && b !== 'ok' && !src && d.zeNote) return 'ZE';
  return null;
}
test('300 üretilmiş proje: PANO, MESAJLAR ve BOYUTLANDIR ölçüt ölçüt aynı; ayrılıkların her biri açıklanır', () => {
  const r = rng(20261228), say = {}, kotu = []; let n = 0;
  for (let i = 0; i < 300; i++) {
    const P = board(r), m = computeProject(P.list, P.source), L = evaluate({ project: P }, { packs: ['panel'] }).findings;
    const F = new Set(L.map((f) => `${f.refs?.panel}/${f.refs?.circuit}/${f.code}`));
    for (const pn of P.list) {
      const res = m.get(pn.name), nf = String, unk = res.rows.some((x) => x.wst?.status === 'unchecked');
      assert.equal(panelLevelIssues(pn, res, nf, (s) => s).some((x) => x.code === 'PNL.WSTUNK'), unk); assert.equal(!!withstandNote(res, (s) => s), unk);
      for (const x of res.rows) if (x.wst?.status === 'bad' || x.i2?.ok === false) assert.equal(rowStatus(pn, x), 'bad', `#${i} ${pn.name}/${x.no}`);
      for (const x of res.rows) assert.equal(F.has(`${pn.name}/${x.no}/PNL.WST`), x.wst?.status === 'bad', `#${i} ${pn.name}/${x.no} MESAJLAR`);
    }
    for (const sc of [false, true]) {
      const D = dimensionProject(P, { checkOnly: true, net: null, ...(sc ? { sc: () => scAnalyze(buildNetModel({ project: P, net: null })) } : {}) });
      for (const d of D.rows) {
        const q = m.get(d.pano).rows[d.index], p = panoCrit(q); n++;
        for (const k of ['c1', 'c2', 'c3', 'c4']) {
          const b = d.criteria[k].status; if (p[k] === b) continue;
          const w = neden(k, p[k], b, { q, d, F, src: P.source }); if (w) say[w] = (say[w] || 0) + 1; else kotu.push(`#${i}${sc ? ' sc' : ''} ${d.pano}/${d.no} ${k} PANO ${p[k]} BOYUTLANDIR ${b}: ${d.criteria[k].lines.at(-1)}`);
        }
      }
    }
  }
  assert.deepEqual(kotu.slice(0, 10), []); assert.equal(n, 300 * 2 * 8);
  for (const k of ['MOT', 'CMIN', 'EKSIK']) assert.ok(say[k] > 0, `${k} hiç denenmedi`);
});

test('güvenlik servisi sözcükleri: Flexit / Smokehouse yangın devresi değildir, 12 dilde gerçekler tanınır', () => {
  const id = (desc) => safetyCategory({ desc })?.id ?? null;
  for (const s of ['Flexit havalandırma', 'FLEXIT Nordic S3', 'Smokehouse fırını', 'smoke house', 'Smoked fish cabinet', 'Smoker', 'Vape smokeless']) assert.equal(id(s), null, s);
  for (const s of ['EXIT', 'EXIT1', "Kat 2 EXIT'ler", 'Exit sign', 'Exitleuchte', 'EXIT灯', 'non-exit', 'exits']) assert.equal(id(s), 'acil-aydinlatma', s);
  for (const s of ['Smoke extraction fan', 'SMOKE1', 'smoke-control', 'Duman tahliye']) assert.equal(id(s), 'duman-kontrol', s);
  const dil = { tr: 'Acil aydınlatma', en: 'Emergency lighting', de: 'Notbeleuchtung', fr: 'Éclairage de secours', es: 'Alumbrado de emergencia', it: 'Illuminazione di emergenza', 'pt-BR': 'Iluminação de emergência', pl: 'Oświetlenie awaryjne', ru: 'Аварийное освещение', ar: 'إنارة الطوارئ', ja: '非常用照明', 'zh-CN': '应急照明', ko: '비상조명' };
  for (const [l, s] of Object.entries(dil)) assert.equal(id(s), 'acil-aydinlatma', `${l}: ${s}`);
});
