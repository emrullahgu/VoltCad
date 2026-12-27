// OG ve AG güç denetimleri: verisi eksik ikinci kaynakta kesme kapasitesi, BOYUTLANDIR ↔ PANO aşırı yük akımı, en elverişsiz modda trafo yükü,
// sigorta – kesici seçiciliği, TMS önerisi ve OG kablosunun uzunluğa bağlı denetimleri.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject, panelStatus, setPanelNet, setPanelSc, setPanelLoad } from '../src/panel.js';
import { normalizeNet } from '../src/net/model.js';
import { panelNetSc, scAnalyze } from '../src/net/shortcircuit.js';
import { buildNetModel } from '../src/net/model.js';
import { dimensionProject } from '../src/net/dimension.js';
import { panelNetLoad } from '../src/net/loadflow.js';
import { evaluatePair, pairText } from '../src/tcc/coord.js';
import { newTccDevice } from '../src/tcc/devices.js';
import { levelText } from '../src/selectivity.js';
import { coordinate, pointsText } from '../src/mvprot.js';
import { protFindings } from '../src/rules/calcfind.js';
import { icnStatus } from '../src/rules/panel-level.js';
import pack from '../src/rules/panel.js';

const SRC = { SkQ: 500, Sr: 400, uk: 4, Pk: 4.6, Ur: 400, c: 1.1 };
const devre = (no, P, x = {}) => ({ no, desc: `Güç ${no}`, kind: 'diger', phase: '3F', P, cos: 0.8, L: 10, S: 10, cable: 'NYY 4x10', curve: 'C', In: 32, ...x });
const pano = (name, P, x = {}) => ({ ...newPanel(), name, supply: 'trafo', ks: 1, Icn: 25, feeder: { cable: 'NYY 4x95', L: 50, S: 95, mat: 'Cu' }, circuits: [devre('1', P)], ...x });
/** Proje kaynağı + ek kaynaklarla pano hesabı (KISADEVRE zarfı ve YUKAKISI akımı bağlı) */
function hesap(list, raw, source = SRC) {
  const net = raw && normalizeNet(raw), off = [setPanelNet(() => net), setPanelSc((l, s) => (net ? panelNetSc(l, s, net) : null)), setPanelLoad((l, s, panelRes) => (net ? panelNetLoad(l, s, net, { panelRes }) : null))];
  try { const res = computeProject(list, source), r = res.get(list[0].name); return { net, res, r, q: panelStatus(list[0], r), icn: icnStatus(list[0], r) }; } finally { off.reverse().forEach((f) => f()); }
}
const kod = (q, c) => q.level.find((x) => x.code === c)?.text || '';

test('verisi eksik ikinci kaynak: girilen ya da hesaplanan Ik3 onu kapsamaz, kesme kapasitesi "uygun" olmaz; aşım yine kesindir', () => {
  const kaynak = (kind, params) => ({ sources: [{ id: 'G', kind, name: 'TR2', bus: 'A', role: 'normal', params }] });
  for (const [kind, params, alan] of [['mvtrafo', { Sr: null }, /Sr \(kVA\)/], ['mvtrafo', { uk: null }, /uk/], ['gen', { Sr: null }, /Sr \(kVA\)/], ['ups', { Sr: null }, /Sr \(kVA\)/]]) for (const Ik3 of ['', 11]) {
    const p = pano('A', 5, { Ik3 }), h = hesap([p], kaynak(kind, params)), k = `${kind} ${JSON.stringify(params)} ${Ik3}`;
    assert.equal(h.icn.ok, null, k); assert.equal(h.q.status, 'unchecked', k); assert.match(kod(h.q, 'PNL.ICNUNK'), /\[TR2\]/, k); assert.match(kod(h.q, 'PNL.ICNUNK'), alan, k);
    if (Ik3) assert.match(kod(h.q, 'PNL.ICNUNK'), /girilen Ik3 \(11 kA\)/, k);
    assert.equal(pack.rules.find((x) => x.code === 'PNL.ICNUNK').check({ pn: p, res: h.r }).fixCmd, 'AGMODELI', k);
    // proje trafosu tek başına (10,4 kA) Icn'i aşıyorsa sonuç kesindir
    assert.equal(hesap([pano('A', 5, { Ik3, Icn: 6 })], kaynak(kind, params)).icn.ok, false, k);
  }
  // verisi tam kaynakta sonuç çıkar
  assert.equal(hesap([pano('A', 5, { Ik3: 11 })], kaynak('gen', { Sr: 100, xd2: 12 })).icn.ok, true);
  // BOYUTLANDIR ölçüt 2: devre başındaki en büyük akım da yalnız alt sınırdır
  const L = [pano('A', 5, { circuits: [devre('1', 5, { i2t: 20000 })] })], c2 = (raw) => { const net = normalizeNet(raw); return dimensionProject({ list: L, source: SRC }, { checkOnly: true, net, sc: (P) => scAnalyze(buildNetModel({ project: P, net }), { settings: { motors: 'off' } }) }).rows[0].criteria.c2; };
  assert.equal(c2(kaynak('gen', { Sr: 100, xd2: 12 })).status, 'ok'); const x = c2(kaynak('gen', { Sr: null })); assert.equal(x.status, 'unchecked'); assert.match(x.lines.join(), /TR2 \(Sr/);
});

// Elle: A 40 kW, B 30 kW, cos φ 0,8. Normalde T1 → A (50 kVA), T2 → B (37,5 kVA). T2 arızalı, kuplaj kapalı: T1 70 kW / 87,5 kVA taşır.
test('trafo yükü en elverişsiz işletme modunda da denetlenir; mod adıyla, bir kez yazılır', () => {
  const NET = (mod = {}, ek = []) => ({ sources: [{ id: 'T2', kind: 'mvtrafo', name: 'T2', bus: 'B', role: 'normal', params: { Ur: 400, SkQmax: 500, Sr: 100, uk: 4, Pk: 1 } }, ...ek], couplings: [{ id: 'K1', name: 'K1', a: 'A', b: 'B', normal: 'open' }],
    modes: [{ id: 'N', name: 'Normal', kind: 'normal', sw: {}, active: true }, { id: 'M2', name: 'T2 arızalı', kind: 'coupling', sw: { 'M:B': 'open', 'Q:K1': 'closed' }, active: true, ...mod }] });
  const k = (Sr, net = NET(), P = 40) => { const h = hesap([pano('A', P), pano('B', 30)], net, { ...SRC, Sr }), L = h.q.level.filter((x) => /TRAFO/.test(x.code)); return { h, L, m: h.r.trafoMode }; };
  let r = k(63); assert.deepEqual(r.L.map((x) => x.code), ['PNL.TRAFO']); assert.match(r.L[0].text, /"T2 arızalı" işletme modunda: .*\(A, B\).*87,5 kVA \(70 kW\) > Sr 63 kVA/); assert.equal(r.h.q.status, 'bad'); assert.deepEqual([r.h.r.trafo.S, r.h.r.trafo.Sr], [50, 63]);
  assert.ok(Math.abs(r.m.P - 70) < 0.05 && Math.abs(r.m.S - 87.5) < 0.1, `${r.m.P} ${r.m.S}`);
  r = k(80); assert.deepEqual(r.L.map((x) => x.code), ['PNL.TRAFOQ']); assert.match(r.L[0].text, /T2 arızalı/);
  assert.deepEqual(k(100).L, []);
  // iki bağlantıda da aşım: ağır olanı yazılır, mod adıyla
  r = k(35); assert.equal(r.L.length, 1); assert.match(r.L[0].text, /T2 arızalı/);
  // hesaba katılmayan mod sayılmaz; B panosuna bağlı değilken A kendi yüküyle denetlenir
  assert.deepEqual(k(63, NET({ active: false })).L, []);
  // o modda jeneratör de aynı baradaysa pay bilinmez: kesin aşım denmez
  r = k(63, NET({}, [{ id: 'G', kind: 'gen', name: 'G', bus: 'A', role: 'normal', params: { Sr: 100, xd2: 12 } }])); assert.ok(!r.L.some((x) => x.code === 'PNL.TRAFO')); assert.ok(r.L.some((x) => x.code === 'PNL.TRAFOQ'));
  // normal bağlantıyla aynı mod küçük hesap farkıyla öne geçmez
  r = k(35, NET({ active: false })); assert.equal(r.L.length, 1); assert.doesNotMatch(r.L[0].text, /işletme modunda/);
});

// Elle: 22 kW, cos φ 0,8 → 22000 / (√3·400·0,8) = 39,69 A ≤ 40 A. Uzun hatta aynı güç düşen gerilimde daha büyük akım çeker.
test('BOYUTLANDIR ve PANO aşırı yükü aynı akımla denetler: anma gerilimindeki talep; yük akışı farkı yazılır, açmama sınırını aşarsa "uygun" denmez', () => {
  const Ib = 22000 / (Math.sqrt(3) * 400 * 0.8);
  const kos = (Ilf, L = [pano('A', 22, { circuits: [devre('1', 22, { In: 40, S: 16, cable: 'NYY 4x16', L: 60 })] })]) => ({ c1: dimensionProject({ list: L, source: SRC }, { checkOnly: true, ib: Ilf && (() => Ilf) }).rows[0], pn: computeProject(L, SRC).get('A') });
  let r = kos(41.4); assert.ok(Math.abs(r.pn.rows[0].I - Ib) < 1e-6); assert.equal(r.pn.rows[0].warnIn, false);
  assert.ok(Math.abs(r.c1.Ib - Ib) < 1e-6); assert.equal(r.c1.criteria.c1.status, 'ok'); assert.equal(r.c1.ibFrom, 'pano cetveli'); assert.match(r.c1.criteria.c1.lines.join('\n'), /talep akımı \(PANO ile aynı\)[^]*41,4 A/);
  r = kos(42.5); assert.equal(r.c1.criteria.c1.status, 'unchecked'); assert.match(r.c1.criteria.c1.lines.join('\n'), /42,5 A > 1,05·In/);
  // yük akışı küçükse Ib küçülmez: talep 39,7 A iken 32 A'lik cihaz iki yerde de yetersizdir
  const K = [pano('A', 22, { circuits: [devre('1', 22, { In: 32 })] })]; r = kos(30, K); assert.equal(r.c1.criteria.c1.status, 'bad'); assert.equal(r.pn.rows[0].warnIn, true);
  // sürücünün giriş güç katsayısı motorunkinden düşükse iki yerde de akım onunla bulunur
  const V = (pfIn) => [pano('A', 22, { circuits: [devre('1', 22, { In: 40, start: 'VFD', pfIn })] })];
  for (const [pf, I] of [[0.7, 22000 / (Math.sqrt(3) * 400 * 0.7)], [0.95, Ib], ['', Ib]]) { r = kos(null, V(pf)); assert.ok(Math.abs(r.pn.rows[0].I - I) < 1e-6 && Math.abs(r.c1.Ib - I) < 1e-6, String(pf)); }
});

test('BOYUTLANDIR: tali pano beslemesi en elverişsiz işletme modunun akımıyla denetlenir ve mod yazılır', () => {
  const L = [pano('A', 5), pano('T1', 40, { parent: 'A' }), pano('T2', 30, { parent: 'A' })]; L[1].feeder.In = 100;
  const net = normalizeNet({ couplings: [{ id: 'K1', name: 'K1', a: 'T1', b: 'T2', normal: 'open' }], modes: [{ id: 'X', name: 'T2 beslemesi açık', kind: 'coupling', sw: { 'M:T2': 'open', 'Q:K1': 'closed' }, active: true }] });
  const off = setPanelLoad((l, s, panelRes) => panelNetLoad(l, s, net, { panelRes }));
  try {
    const row = computeProject(L, SRC).get('A').rows.find((x) => x.no === '→T1'), d = dimensionProject({ list: L, source: SRC }, { checkOnly: true, net }).rows.find((x) => x.no === '→T1');
    assert.equal(row.warnIn, true); assert.ok(d.Ib > 126 && Math.abs(d.Ib - row.Imax) < 1e-6, String(d.Ib)); assert.equal(d.criteria.c1.status, 'bad'); assert.match(d.ibFrom, /T2 beslemesi açık/); assert.match(d.criteria.c1.lines.join(), /"T2 beslemesi açık" işletme modu/);
  } finally { off(); }
});

test('sigorta – kesici çifti: eğri yoksa her yerde nedeniyle "değerlendirilemedi"; iki ucu girilince değerlendirilir', () => {
  const min = [[80, 3600], [160, 100], [300, 5], [600, 0.3], [1500, 0.02]], max = [[90, 3600], [200, 100], [400, 5], [800, 0.3], [2000, 0.02]];
  const sig = (c) => newTccDevice('FUSE', { In: 63, name: 'F1', curves: { min: [], max: [], unit: 'A', ...c } }), kes = newTccDevice('MCB-60898', { In: 10, curve: 'B' }), ust = newTccDevice('TM-60947', { In: 400, settings: { Ir: 1, Ii: 10 } });
  for (const [u, d] of [[sig(), kes], [ust, sig()]]) { const e = evaluatePair(u, d, { Ikmax: 1000 }); assert.equal(e.level, 'bilinmiyor'); assert.match(pairText(e), /değerlendirilemedi: .*Sigorta eğrisi yok/); }
  assert.equal(evaluatePair(sig({ min, max }), kes, { Ikmax: 1000 }).confirm.length, 0);
  let e = evaluatePair(sig({ max }), kes, { Ikmax: 1000 }); assert.equal(e.level, 'tam'); assert.match(pairText(e), /doğrulayın: .*F1.*en erken/);
  e = evaluatePair(sig({ min }), kes, { Ikmax: 1000 }); assert.match(pairText(e), /doğrulayın: .*F1.*en geç/);
  e = evaluatePair(sig({ max: [[500, 1]] }), kes, { Ikmax: 1000 }); assert.equal(e.level, 'bilinmiyor'); assert.match(pairText(e), /tek nokta/);
  // PANO: devre ve ana şalterin TCC kaydı sigortaysa
  const pn = pano('A', 5, { Ik3: 3, mainIn: 63, circuits: [devre('1', 5, { In: 16, tcc: { parametric: { model: 'FUSE' }, device: { In: 16 } } })] }), r = computeProject([pn], null).get('A');
  assert.notEqual(r.rows[0].sel.level, 'tam'); assert.match(levelText(r.rows[0].sel), /değerlendirilemedi: .*Sigorta eğrisi yok/);
  // KORUMA
  const F = (o = {}) => ({ id: 'f', kind: 'fuse', name: 'OG sigorta', U: 0.4, ptsMax: '', ptsMin: '', ...o }), K = { id: 'c', kind: 'lvcb', name: 'Kesici', U: 0.4, type: 'MCB', curve: 'B', In: 10 };
  const ko = (f) => coordinate({ devices: [f, K], pairs: { c: { Imax: 300 } }, cti: 0.1 });
  let c = ko(F()); assert.equal(c.pairs[0].ok, null); assert.match(c.pairs[0].cases[0].reason, /hazır sigorta eğrisi yoktur/); assert.ok(protFindings(c).some((x) => x.severity === 'unchecked' && /OG sigorta → Kesici.*hazır sigorta eğrisi yoktur/.test(x.message)));
  c = ko(F({ ptsMin: pointsText(min), ptsMax: pointsText(max) })); assert.equal(c.pairs[0].ok, true);
  c = ko(F({ ptsMax: pointsText(max) })); assert.equal(c.pairs[0].ok, null, 'en erken eğri yok');
});

test('TMS öner: alt cihaz bir arıza durumunda değerlendirilemiyorsa değer önerilmez, nedeni yazılır', () => {
  const R1 = { id: 'r', kind: 'relay', name: 'Üst', U: 10, setMode: 'prim', ph: { I1: { on: true, mode: 'idmt', curve: 'IEC-SI', Is: 100, tms: 0.1, mul: 'TMS' } }, e: {} }, F = (o) => ({ id: 'f', kind: 'fuse', name: 'Alt', U: 10, ...o });
  const pts = { ptsMin: '100; 50\n1000; 0.1', ptsMax: '120; 60\n1200; 0.15' }, ko = (f, pin) => coordinate({ devices: [R1, F(f)], pairs: { f: pin }, cti: 0.3 }).pairs[0].sugg;
  let s = ko(pts, { Imax: 1000, Imin: 500 }); assert.equal(s.items.length, 1); assert.equal(s.miss, undefined);
  s = ko(pts, { Imax: 5000, Imin: 500 }); assert.equal(s.items.length, 0, 'Ik maks eğri aralığının dışında: Ik min ile bulunan TMS önerilmez'); assert.match(s.miss, /Ik maks.*aralığı dışında/);
  s = ko({ ptsMin: pts.ptsMin }, { Imax: 900 }); assert.equal(s.items.length, 0); assert.match(s.miss, /toplam açma eğrisi girilmedi/);
  s = ko({}, { Imax: 900 }); assert.match(s.miss, /hazır sigorta eğrisi yoktur/);
});
