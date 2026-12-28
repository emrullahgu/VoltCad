// Kısa devre dayanımının "yeterli" sonucu olabilecek BÜTÜN arıza akımlarında kanıtlı olmalı (IEC 60364-4-43 434.5.2); aşırı yükte ayarlı akım,
// küçültülen kablonun kendi yük akışı, ortak güvenlik beslemesi, elle yazılan hat boyu ve eski sembol adının taşınması
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeProject, newPanel, setPanelNet } from '../src/panel.js';
import { dimensionProject } from '../src/net/dimension.js';
import { newTccDevice, tripModel } from '../src/tcc/devices.js';
import { rowWithstand } from '../src/net/withstand.js';
import { setDeviceCatalog, rowDeviceText } from '../src/selectivity.js';
import { electricalReport } from '../src/elreport.js';
import { panelCsv } from '../src/panel.js';
import { fireFindings, safetyCategory, panelSafety } from '../src/rules/fire.js';
import { runStudy, DEFAULT_STUDY, newOverlay } from '../src/tcc/study.js';
import { evaluate } from '../src/rules.js';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import '../src/ext/loadflow.js';
import { runDimension } from '../src/ext/dimension.js';

/** Yük akışı ve kısa devre sağlayıcıları gerçek eklentilerle bağlı proje */
function konak(project) {
  const doc = new CadDocument(), h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids });
  setHost({ app: { message() {}, fileName: 'x.dxf' }, editor: { run() {} }, renderer: { request() {} }, doc, modelDoc: doc, h, $: () => ({ style: {} }), toast() {}, project: () => project, saveProject() {} });
  return project;
}
setPanelNet(null);
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} ≈ ${b}`);
const tek = (pn, row) => ({ list: [{ ...newPanel(), name: 'A', sys: 'TN-S', method: 'C', Icn: 6, feeder: { cable: 'NYY', L: 1, S: 16, mat: 'Cu' }, ...pn,
  circuits: [{ no: '1', desc: 'Yük', kind: 'diger', phase: 'L1', P: 1, cos: 1, L: 5, S: 1.5, mat: 'Cu', cable: 'NYM', curve: 'C', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A', ...row }] }], source: null });
const ikisi = (P, o = {}) => ({ r: computeProject(P.list, null).get('A').rows[0], d: dimensionProject(P, { checkOnly: true, net: null, ...o }).rows[0] });
const esit = (P, st, why, ad) => { const { r, d } = ikisi(P); assert.equal(r.wst.status, st, ad); if (why !== undefined) assert.equal(r.wst.why ?? null, why, ad); assert.equal(d.criteria.c2.status, st, `${ad} BOYUTLANDIR`); return { r, d }; };
const veri = (pts, o = {}) => { const d = newTccDevice('MCB-60898', { In: 16, curve: 'C', ...o }); d.letThrough.i2t = pts; return d; };

test('TT: toprak arızası döngüsü yetse de faz–nötr kısa devresi ayrıca kanıtlanır', () => {
  // Ze = 1,1 Ω; 4 m 1,5 mm²: Rfaz+PE = 1,2·4/56·(2/1,5) = 0,1143 Ω → toprak arızası cmin·U0/Zs = 0,9·230/1,2143 = 170,5 A ≥ 160 A (C16 üst sınırı).
  // Faz–nötr kaynağı: 2·1,28·1,1·230/360 = 1,799 Ω → 207/1,913 = 108,2 A < 160 A: 2,55·In zarfı 40,8²·60 = 99 878 A²s > (115·1,5)² = 29 756 A²s
  const { r } = esit(tek({ sys: 'TT', Ra: 1.1, Ze: 1.1, Ik3: 0.36 }, { L: 4 }), 'unchecked', 'FAR', 'TT');
  near(r.wst.at.Ik, 108.2, 0.2);
  esit(tek({ sys: 'TT', Ra: 1.1, Ze: 1.1, Ik3: 0.36 }, { L: 4, curve: 'B' }), 'ok', null, 'TT, B16: 80 A'); // 108,2 A > 80 A; 0,2·360² = 25 920 A²s
  esit(tek({ sys: 'TN-S', Ze: 1.1, Ik3: 0.36 }, { L: 4 }), 'ok', null, 'TN: faz–nötr kaynağı Ze\'den büyük değildir');
  // üst beslemede küçük nötr: (1 + 35/16)/2 = 1,594 · 1,1 = 1,753 Ω → 207/1,868 = 110,8 A
  esit(tek({ sys: 'TN-S', Ze: 1.1, Ik3: 0.36, feeder: { cable: 'NYY', L: 1, S: 35, SN: 16, Spe: 35, mat: 'Cu' } }, { L: 4 }), 'unchecked', 'FAR', 'TN, küçük nötr');
});

test('enerjinin aralık içindeki tepesi yakalanır; uçlar yeterli olsa da', () => {
  const uc = [[200, 9000], [280, 35000], [420, 18000]];
  const { r, d } = esit(tek({ Ze: 1, Ik3: 0.42 }, { tcc: veri(uc) }), 'unchecked', 'ARA', 'tepe');
  assert.ok(r.wst.at.i2t > (115 * 1.5) ** 2); assert.ok(r.wst.at.Ik > 250 && r.wst.at.Ik <= 280.1); assert.match(d.criteria.c2.lines.join('\n'), /akımlarının birinde/);
  esit(tek({ Ze: 1, Ik3: 0.42 }, { tcc: veri([[200, 9000], [280, 29000], [420, 18000]]) }), 'ok', null, 'tepe dayanımın altında');
  // tepe toprak arızasının hat boyunca kesin geçtiği akımda (207/0,7 = 296 A … hat sonu): uygunsuzluk kesindir
  esit(tek({ Ze: 0.7, Ik3: 0.42 }, { L: 20, tcc: veri(uc) }), 'bad', null, 'kesin aşım');
  // ürün eğrisi: iki uçta hızlı değil, ortada en yavaş nokta (t = 0,6 s'de 300 A): 54 000 A²s
  const eg = newTccDevice('POINTS', { In: 16, curves: { unit: 'A', min: [], max: [[20, 3600], [150, 1], [300, 0.6], [310, 0.02], [420, 0.01]] } });
  esit(tek({ Ze: 1.3, Ik3: 0.36 }, { tcc: eg }), 'unchecked', 'ARA', 'eğri');
});

test('I²t kabulü (Ik²·0,01 s) ne "uygun" ne "yetersiz" kanıtıdır', () => {
  const o = { settings: { i2tFallback: true } };
  // 0,42 kA: üst sınır 0,2·420² = 35 280 > 29 756; kabul 1 764 · 2,2 kA: kabul 48 400 > 29 756
  for (const Ik3 of [0.42, 2.2]) { const { r, d } = ikisi(tek({ Ze: 1, Ik3 }, {}), o); assert.equal(r.wst.status, 'unchecked'); assert.equal(d.criteria.c2.status, 'unchecked', `${Ik3}`); assert.match(d.criteria.c2.lines.join('\n'), /kabul/); }
  assert.equal(ikisi(tek({ Ze: 1, Ik3: 0.36 }, {}), o).d.criteria.c2.status, 'ok'); // 0,2·360² = 25 920: kendi başına yeterli sınır
  // seçenek açıkken kesit yine kabulle büyütülür, yargı "kontrol edilemedi" kalır
  const D = dimensionProject(tek({ Ze: 0.1, Ik3: 2.2 }, {}), { net: null, ...o }).rows[0]; assert.equal(D.to.S, 2.5); assert.equal(D.criteria.c2.status, 'unchecked');
});

test('K / Z: tipik eşikle dayanım kanıtlanmaz, ürün eğrisi ya da ölçülü I²t aralığı kanıttır', () => {
  const pn = { Ze: 1, Ik3: 0.36 }, k = { curve: 'K', In: 10, S: 2.5 };
  esit(tek(pn, k), 'unchecked', 'KZ', 'K10'); esit(tek(pn, { ...k, curve: 'Z' }), 'unchecked', 'KZ', 'Z10'); esit(tek(pn, { ...k, i2t: 5000 }), 'unchecked', 'KZ', 'K10, tek I²t');
  esit(tek(pn, { ...k, tcc: veri([[100, 3000], [1000, 9000]], { In: 10, curve: 'K' }) }), 'ok', null, 'K10, I²t aralığı kapsıyor');
  esit(tek(pn, { ...k, tcc: veri([[250, 3000], [1000, 9000]], { In: 10, curve: 'K' }) }), 'unchecked', undefined, 'K10, I²t hat sonunu kapsamıyor');
});

test('ayarlı şalterde Ib, gövde anma akımıyla değil aşırı yük ayarı Ir ile karşılaştırılır', () => {
  const tm = (Ir, In = 25) => newTccDevice('TM-60947', { In, settings: { Ir, Ii: 10 } }), P = (Ir, P0) => tek({ Ze: 0.3, Ik3: 0.7, mainIn: 40 }, { P: P0, S: 6, In: 25, tcc: tm(Ir) });
  // 2,99 kW / 230 V = 13 A; Ir = 0,48·25 = 12 A < 13 A; Ir = 0,56·25 = 14 A ≥ 13 A
  for (const [Ir, kotu] of [[0.48, true], [0.56, false], [1, false]]) {
    const p = P(Ir, 2.99), { r, d } = ikisi(p), F = evaluate({ project: p }, { packs: ['panel'] }).findings.filter((f) => f.code === 'PNL.IN');
    near(r.I, 13, 1e-9); assert.equal(r.warnIn, kotu, `Ir ${Ir}`); assert.equal(F.length, kotu ? 1 : 0); assert.equal(r.InUsed, 25);
    assert.equal(d.criteria.c1.status, kotu ? 'bad' : 'ok'); assert.equal(d.In, 25);
    if (kotu) { assert.match(F[0].message, /Ir 12/); assert.match(d.criteria.c1.lines[0], /> Ir = 12/); assert.match(d.notes.join(), /Ir/); }
  }
  // gövde 63 A, Ir = 31,5 A; 6 mm² C yöntemi Iz′ = 46 A: ayar kablonun altında, In ≤ Iz koşulu sağlanır (433.1)
  const q = ikisi(tek({ Ze: 0.3, Ik3: 0.7, mainIn: 80 }, { P: 5, S: 6, In: 63, tcc: tm(0.5, 63) })); assert.equal(q.r.okIz, true); assert.equal(q.d.criteria.c1.status, 'ok');
  // yük akışı: 13 A / 0,9 = 14,4 A < 1,05·14 = 14,7 A; 0,87: 14,94 A > 14,7 A (gövdeye göre 26,25 A sanılırdı)
  for (const [Uop, st] of [[90, 'ok'], [87, 'unchecked']]) {
    const p = konak({ ...P(0.56, 2.99), ext: { loadflow: { Uop } } }), r = computeProject(p.list, null).get('A').rows[0], d = runDimension().rows[0];
    assert.equal(r.ILf > 0, st !== 'ok', `Uop ${Uop} ${d.ibLf}`); assert.equal(d.criteria.c1.status, st, `Uop ${Uop} ${d.ibLf}`);
  }
});

test('küçültülen kablonun yargısı kendi yük akışıyla verilir', () => {
  // 2,25 kW / 230 V = 9,78 A; Uop %95 → 16 mm²'de 10,3 A < 10,5 A; 1,5 mm², 20 m'de düşüm ≈ %2 → 10,5 A üstü
  const mk = () => konak({ ...tek({ ks: 1, Ze: 0.6, Ik3: 0.4, mainIn: 25 }, { P: 2.25, curve: 'B', In: 10, S: 16, L: 20 }), ext: { loadflow: { Uop: 95 } } });
  mk(); const ilk = runDimension({ onlyIncrease: true }).rows[0]; assert.equal(ilk.to.S, 16); assert.ok(ilk.ibLf < 10.5 && ilk.criteria.c1.status === 'ok');
  const p = mk(), R = runDimension({ onlyIncrease: false }), d = R.rows[0]; assert.ok(R.converged); assert.ok(d.to.S < 16);
  p.list[0].circuits[0].S = d.to.S; const y = runDimension({ onlyIncrease: true }).rows[0], q = computeProject(p.list, null).get('A').rows[0];
  near(d.ibLf, y.ibLf, 1e-3); assert.equal(d.criteria.c1.status, y.criteria.c1.status); assert.equal(q.ILf > 0, d.criteria.c1.status === 'unchecked');
  assert.equal(d.criteria.c1.status, 'ok'); assert.equal(d.to.S, 2.5); // 1,5 mm² kendi akımıyla sınırı aşar: bir üst kesit seçilir
  p.list[0].circuits[0].S = 1.5; assert.ok(runDimension({ onlyIncrease: true }).rows[0].ibLf > 10.5);
});

// ---------------------------------------------------------------- rastgele cihazlar × kaba tarama
const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; };
const pick = (r, a) => a[Math.floor(r() * a.length)];
const SINIF3 = { B: 35000, C: 40000 }; // EN 60898-1 Ek ZA, In ≤ 16 A, Icn 6000
/** Kod kullanılmadan yazılmış en kötü enerji (A²s): kanıtı olmayan yerde ∞; 5 s'den uzun ya da hiç açmama: 0 (adyabatik koşul değil) */
function enKotu(D, I, Icn) {
  const { dev, tur, In } = D, t = D.m.tmax(I);
  if (t > 5) return 0;
  if (tur !== 'sigorta' && I > Icn) return Infinity;
  if (t >= 0.1) return tur === 'mcb' || tur === 'sinif3' || tur === 'veri' ? (I >= 2.55 * In ? (2.55 * In) ** 2 * (In > 32 ? 120 : 60) : Infinity) : tur === 'tm' || tur === 'K' ? Infinity : I * I * t;
  const p = [...dev.letThrough.i2t].sort((a, b) => a[0] - b[0]);
  if (p.length && I <= p.at(-1)[0]) { const j = p.findIndex((q) => I <= q[0]); if (I === p[0][0]) return p[0][1]; if (j === 0) { if (tur !== 'sigorta') return tur === 'K' ? Infinity : p[0][1]; } else { const [a, b] = [p[j - 1], p[j]]; return Math.exp(Math.log(a[1]) + (Math.log(b[1] / a[1]) * Math.log(I / a[0])) / Math.log(b[0] / a[0])); } }
  if (tur === 'K') return Infinity;
  const ust = 2 * I * I * (tur === 'tm' || tur === 'etu' ? 0.2 : 0.1);
  return tur === 'sinif3' && I <= 6000 ? Math.min(ust, SINIF3[dev.device.curve]) : ust;
}
function cihaz(r) {
  const tur = pick(r, ['mcb', 'sinif3', 'veri', 'tm', 'etu', 'egri', 'sigorta', 'K']), In = tur === 'tm' || tur === 'etu' ? pick(r, [25, 63, 160]) : tur === 'sinif3' ? pick(r, [6, 10, 16]) : pick(r, [6, 10, 16, 32, 40, 63]);
  const curve = tur === 'K' ? 'K' : tur === 'sinif3' ? pick(r, ['B', 'C']) : pick(r, ['B', 'C', 'D']);
  let dev;
  if (tur === 'tm') dev = newTccDevice('TM-60947', { In, settings: { Ir: 1, Ii: pick(r, [5, 8, 10]) } });
  else if (tur === 'etu') dev = newTccDevice('ETU-LSIG', { In, settings: { Ir: pick(r, [0.6, 1]), tr: pick(r, [3, 10]), Isd: pick(r, [3, 6]), tsd: pick(r, [0.1, 0.3]), i2tS: r() < 0.5, Ii: pick(r, [null, 10]) } });
  else if (tur === 'egri' || tur === 'sigorta') { // parçalı eğri; ara noktalar rastgele
    let I = 1.4 * In, s = 3600; const max = [[I, s]]; for (let k = 0; k < 5; k++) { I *= 1.3 + 1.6 * r(); s *= 10 ** (-0.05 - 2.2 * r()); max.push([I, Math.max(s, 0.004)]); }
    dev = newTccDevice(tur === 'egri' ? 'POINTS' : 'FUSE', { In, curves: { unit: 'A', min: [], max } });
  } else dev = newTccDevice('MCB-60898', { In, curve });
  if (tur === 'sinif3') dev.device.icn3 = 6000;
  if (tur === 'veri' || (tur === 'sigorta' && r() < 0.7) || (tur === 'egri' && r() < 0.4)) { let I = 60 + 300 * r(); for (let k = 0; k < 5; k++) { dev.letThrough.i2t.push([I, 10 ** (3 + 2 * r())]); I *= 1.2 + 2 * r(); } }
  const m = tripModel(dev);
  return { tur, In, dev: m.dev, m };
}
test('4000 rastgele devre: "ok" her zaman kaba taramada da sağlanır; tarama rahatça sağlanıyorsa sonuç "kontrol edilemedi" de olmaz', () => {
  const r = rng(806), say = {}; let ok = 0, gereksiz = 0, rahat = 0;
  for (let i = 0; i < 4000; i++) {
    const D = cihaz(r), S = pick(r, [1.5, 2.5, 4, 6, 10, 16, 25, 50]), Spe = r() < 0.2 && S > 16 ? 16 : S, SN = r() < 0.15 && S > 16 ? 16 : S, L = 2 + 80 * r(), n = r() < 0.1 ? 2 : 1, tt = r() < 0.3;
    const Ik = 10 ** (2.4 + 1.4 * r()), Ze = tt ? 1 + 30 * r() : (230 / Ik) * (1 + 2 * r()), Icn = pick(r, [1, 6, 10]);
    const w = rowWithstand({ pn: { sys: tt ? 'TT' : 'TN-S', Ze, U: 400, U1: 230, Icn, x: 0.08 }, row: { InUsed: D.In, S, Spe, SN, n, L, mat: 'Cu', cable: 'NYY', tcc: D.dev }, Ik });
    // hat sonu: R = 1,25·L/56·(1/S + 1/Sdönüş)/n en büyük döngü (denetim 1,2 alır: burada aynı 1,2), X = 2·0,08·L/1000/n
    const Z = (q) => Math.hypot((1.2 * L * (1 / S + 1 / q)) / 56 / n, (0.16 * L) / 1000 / n), pen = 0.9 * 230;
    const uzak = pen / ((tt ? (2 * 1.28 * 1.1 * 230) / Ik : Ze) + Z(Math.min(SN, S))), son = pen / (Ze + Z(Spe)), lim = (115 * Math.min(S, Spe, SN)) ** 2;
    const tara = (a, b) => { let e = 0; const N = 1500; for (let k = 0; k <= N; k++) e = Math.max(e, enKotu(D, a * (b / a) ** (k / N), Icn * 1000)); return e; };
    const e = Math.max(tara(tt ? uzak : Math.min(uzak, son), Ik), tt ? tara(son, Math.max(son, Math.min(Ik, (1.1 * 230) / Ze))) : 0);
    if (w.status === 'ok') { ok++; say[D.tur] = (say[D.tur] || 0) + 1; assert.ok(e <= lim * (1 + 1e-5), `#${i} ${D.tur}${D.In} ${S} mm² Ik ${Ik.toFixed(0)}: ${e} > ${lim}`); near(w.range[1], Ik, 1e-6); }
    else if (e > 0 && e <= lim * 0.97 && enKotu(D, uzak, Icn * 1000) > 0) { rahat++; if (w.status !== 'na') gereksiz++; }
  }
  assert.ok(ok > 400, `ok ${ok}`); for (const k of ['mcb', 'sinif3', 'veri', 'tm', 'etu', 'egri', 'sigorta']) assert.ok(say[k] > 5, `${k}: ${say[k]}`); assert.equal(say.K, undefined);
  assert.equal(gereksiz, 0, `${gereksiz}/${rahat}`);
});

// ---------------------------------------------------------------- güvenlik servisleri
const yangin = (over = {}, feeder = {}, devreler = null, cats = {}) => ({ list: [{ name: 'A', circuits: [] }, { name: 'B', parent: 'A', ...over, feeder: { cable: 'N2XH 5x10', S: 10, L: 20, ...feeder }, circuits: devreler || [{ no: '1', desc: 'Yangın pompası', fireClass: 'FE180' }, { no: '2', desc: 'Yangın alarm santrali', fireClass: 'E30' }] }],
  ext: { fire: { cats: { 'yangin-pompasi': { minMinutes: 90 }, 'yangin-alarm': { minMinutes: 30, system: true }, ...cats } } } });
const kod = (P) => fireFindings(P).filter((f) => !f.refs.circuit).map((f) => `${f.code} ${f.data.category}`).sort();
test('ortak güvenlik beslemesi: her hizmetin süre ve sistem gereksinimi ayrı ayrı aranır', () => {
  assert.deepEqual(panelSafety(yangin().list[1], undefined, yangin().list).all, ['yangin-pompasi', 'yangin-alarm']);
  assert.deepEqual(kod(yangin({}, { fireClass: 'FE180' })), ['YANGIN.SISTEM yangin-alarm']); // 180 dk kablo ≥ 90; E sınıfı yok
  assert.deepEqual(kod(yangin({}, { fireClass: 'FE180/E30' })), []); assert.deepEqual(kod(yangin({}, { fireClass: 'E90' })), []);
  assert.deepEqual(kod(yangin({}, { fireClass: 'E30' })), ['YANGIN.SINIF yangin-pompasi']); assert.deepEqual(kod(yangin({}, {})), ['YANGIN.KABLO yangin-pompasi'], 'sınıf yoksa tek bulgu');
  // adı ya da işareti tek hizmeti gösteren pano da öbür devreyi besler
  assert.deepEqual(kod(yangin({ desc: 'Yangın pompası panosu' }, { fireClass: 'FE180' })), ['YANGIN.SISTEM yangin-alarm']); assert.deepEqual(kod(yangin({ safety: 'yangin-pompasi' }, { fireClass: 'FE180' })), ['YANGIN.SISTEM yangin-alarm']);
  assert.deepEqual(kod(yangin({ safety: 'yok' }, { fireClass: 'FE180' })), []);
  // iki kat yukarısı: B'nin iki hizmeti C'nin beslemesine de geçer; kimlikler ayrıdır
  const P = yangin({ parent: 'C' }, { fireClass: 'FE180/E30' }); P.list.push({ name: 'C', parent: 'A', circuits: [], feeder: { cable: 'N2XH', fireClass: 'FE180' } }); assert.deepEqual(kod(P), ['YANGIN.SISTEM yangin-alarm']);
  const kisa = fireFindings(yangin({}, { fireClass: 'PH30/E15' })).filter((f) => !f.refs.circuit); assert.equal(new Set(kisa.map((f) => f.key)).size, kisa.length); assert.deepEqual(kisa.map((f) => f.data.required).sort(), [30, 90]);
});
test('duman dedektörü duman tahliyesi değildir; alarm devresinin gereksinimi kaybolmaz', () => {
  const id = (desc) => safetyCategory({ desc })?.id ?? null;
  for (const s of ['Fire alarm - smoke detectors', 'Smoke detectors', 'Yangın alarm - duman dedektörleri', 'Duman dedektörü', 'Duman ve ısı dedektörleri', 'Smoke alarm loop 2', 'Duman algılama']) assert.equal(id(s), 'yangin-alarm', s);
  for (const s of ['Duman tahliye fanı', 'Smoke extraction fan', 'Duman tahliye fanı (yangın alarmından kumandalı)', 'Smoke control panel, fire alarm interlock', 'Duman', 'SMOKE1', 'Entrauchung Brandmeldung']) assert.equal(id(s), 'duman-kontrol', s);
  const f = (desc) => fireFindings({ list: [{ name: 'A', circuits: [{ no: '1', desc, fireClass: 'E30' }] }], ext: { fire: { cats: { 'yangin-alarm': { minMinutes: 60 }, 'duman-kontrol': { required: false } } } } }).map((x) => x.code);
  assert.deepEqual([f('Fire alarm'), f('Fire alarm - smoke detectors')], [['YANGIN.SINIF'], ['YANGIN.SINIF']]);
});
test('TCC penceresi: iki uç sağlansa da aradaki tepe söylenir', () => {
  const S = (pts) => { const d = veri(pts); return runStudy({ ...DEFAULT_STUDY(), devices: [d], overlays: [newOverlay('cable', { S: 1.5, Iz: 20, dev: d.id })], Ik: { max: 420, min: 200 } }, { suggest: false }).checks[0].items; };
  const x = S([[200, 9000], [280, 35000], [420, 18000]]).find((i) => i.key === 'Ik'); assert.equal(x?.status, 'unchecked'); assert.match(x.text, /akımlarının birinde/);
  assert.equal(S([[200, 9000], [280, 29000], [420, 18000]]).find((i) => i.key === 'Ik'), undefined);
});

// ---------------------------------------------------------------- bağımsız denetimin bulguları
test('yok sayılan eğri noktası (tek nokta) kabulü kanıta çevirmez', () => {
  // tripModel tek noktayı eğri saymaz, model K10'un tipik 14·In eşiğiyle çalışır: ürün eğrisi yokmuş gibi yargılanmalı
  const tekN = (m, o, x = {}) => { const d = newTccDevice(m, o); d.curves = { unit: 'xIn', min: [[1.05, 7200]], max: [] }; Object.assign(d.parametric, x); return d; };
  esit(tek({ Ze: 1, Ik3: 0.35 }, { curve: 'K', In: 10, S: 2.5, tcc: tekN('MCB-60898', { In: 10, curve: 'K' }) }), 'unchecked', 'KZ', 'K10');
  const M = { phase: '3F', In: 63, S: 50, P: 20 }, pn = { Ze: 0.05, Ik3: 6, Icn: 10 };
  esit(tek(pn, { ...M, tcc: tekN('TM-60947', { In: 63 }, { assumedIi: [4, 10] }) }), 'unchecked', 'II', 'Ii kabul');
  // Ii bilinmiyorken tek I²t değeri de ani açmayı kanıtlamaz (K / Z ile aynı); Ii girilince geçerlidir
  esit(tek(pn, { ...M, In: 160, S: 70, i2t: 1e6 }), 'unchecked', 'II', 'Ii boş, I²t yazılmış');
  esit(tek(pn, { ...M, In: 160, S: 70, i2t: 1e6, Ii: 800, tcc: undefined }), 'ok', null, 'Ii girilmiş, I²t yazılmış');
});
test('üst beslemedeki küçük nötr gerçek oranıyla, başka kaynak küçük akımıyla hesaba girer', () => {
  // 1 Ω; 95/6 mm²: R(faz+N)/R(faz+PE) = (1 + 95/6)/2 = 8,4 → faz–nötr akımı ≈ 24 A, C13'ün 130 A eşiğinin çok altında (1,5 katı 136 A verirdi)
  const f = (SN, S = 95) => ({ Ze: 1, Ik3: 0.36, feeder: { cable: 'NYY', L: 1, S, SN, Spe: S, mat: 'Cu' } }), row = { L: 1, In: 13 };
  esit(tek(f(95), row), 'ok', null, 'eşit nötr'); const { r } = esit(tek(f(6), row), 'unchecked', 'FAR', '95/6'); near(r.wst.at.Ik, 207 / (8.417 + 0.0286), 0.1);
  esit(tek({ ...f(50), Ze: 0.9 }, row), 'ok', null, '95/50: 1,45 · 0,9 = 1,305 Ω → 155 A ≥ 130 A');
  // ikinci kaynak (akımı hesaplanmamış) ne TN'de Ze ile ne de Ik ile sınırlanır; hesaplanmışsa TN'de Ze onu da kapsar, TT'de faz–nötr yolunu kapsamaz
  const d = newTccDevice('MCB-60898', { In: 16, curve: 'B' }), W = (pn) => { const w = rowWithstand({ pn: { U: 400, U1: 230, Icn: 6, Ze: 1, sys: 'TN-S', ...pn }, row: { InUsed: 16, S: 1.5, L: 4, mat: 'Cu', cable: 'NYM', curve: 'B', tcc: d }, Ik: 360 }); return [w.status, w.why]; };
  assert.deepEqual(W({}), ['ok', null]); assert.deepEqual(W({ altSrc: true, altAny: true }), ['unchecked', 'FAR']); assert.deepEqual(W({ altAny: true }), ['ok', null]);
  assert.deepEqual(W({ sys: 'TT', Ra: 1 }), ['ok', null]); assert.deepEqual(W({ sys: 'TT', Ra: 1, altAny: true }), ['unchecked', 'FAR']);
});
test('trafonun yanında iki faz kısa devresi faz–nötrden küçüktür: üç fazlı devrede ayrıca aranır', () => {
  // Ze = 0,62 Ω, 1,2 m 4 mm²: faz–nötr 207/0,633 = 327 A ≥ 315 A (B63). İki faz: 0,866·207/(0,62 + 0,0064) = 286 A < 315 A: 2,55·In zarfı 3,1·10⁶ A²s > 211 600 A²s
  const pn = { Ze: 0.62, Ik3: 0.424 }, row = { In: 63, curve: 'B', S: 4, L: 1.2, P: 1 };
  esit(tek(pn, row), 'ok', null, 'tek fazlı devrede iki faz kısa devresi yoktur');
  const { r } = esit(tek(pn, { ...row, phase: '3F' }), 'unchecked', 'FAR2', 'üç fazlı'); near(r.wst.at.Ik, 286.2, 0.5);
  esit(tek({ ...pn, Ze: 0.5, Ik3: 0.47 }, { ...row, phase: '3F' }), 'ok', null, '0,866·207/0,506 = 354 A ≥ 315 A');
});
test('ayarlı ana şalterde de aşırı yük sınırı Ir\'dir; pencere, rapor ve CSV aynı değeri yazar', async () => {
  const geri = setDeviceCatalog((id) => ({ M: { id: 'M', kind: 'MCCB', partNo: 'X', electrical: { In: [100] }, trip: { kind: 'TM', params: { Ir: 0.5, Ii: 10 } } } }[id] || null));
  try {
    const P = (S, kW, In) => tek({ ks: 1, Ze: 0.05, Ik3: 6, Icn: 10, mainIn: 100, mainKind: 'MCCB', mainCatalogId: 'M', feeder: { cable: 'NYY', L: 10, S, mat: 'Cu' } }, { phase: '3F', In, S: 35, P: kW });
    const bul = (p) => evaluate({ project: p }, { packs: ['panel'] }).findings.filter((f) => /^PNL\.(MAIN|MAINCB|FEEDIZ)$/.test(f.code)).map((f) => f.code + ' ' + f.message);
    // 50 kW / (√3·400) = 72,2 A > Ir = 50 A (In = 100 A yeterli görünürdü)
    const a = P(35, 50, 80), ra = computeProject(a.list, null).get('A'); near(ra.It, 72.17, 0.01); assert.equal(ra.warnMain, true); assert.equal(ra.mainIr, 50); assert.ok(bul(a).some((x) => /^PNL\.MAIN .*100 A, Ir = 50 A </.test(x)), bul(a).join());
    // 20 kW: 28,9 A ≤ 50 A ≤ Iz′ (16 mm², 100 A gövdeye yetmezdi): yanlış uyarı yok
    const b = P(16, 20, 40), rb = computeProject(b.list, null).get('A'); assert.ok(rb.feedAmp.IzC > 50 && rb.feedAmp.IzC < 100); assert.equal(rb.feedAmp.okIz, true); assert.deepEqual(bul(b), []);
    const c = P(6, 20, 40), rc = computeProject(c.list, null).get('A'); assert.equal(rc.feedAmp.okIz, false); assert.match(bul(c).join(), /FEEDIZ .*100 A, Ir = 50 A > Iz′/);
  } finally { geri(); }
  // devre satırı: 63 A gövde, Ir = 31,5 A
  const p = tek({ Ze: 0.3, Ik3: 0.7, mainIn: 80 }, { P: 5, S: 6, In: 63, tcc: newTccDevice('TM-60947', { In: 63, settings: { Ir: 0.5, Ii: 10 } }) }), r = computeProject(p.list, null).get('A').rows[0];
  assert.match(rowDeviceText(r), /63 \(Ir 31,5\)$/); assert.match(panelCsv(p.list[0], p.list), /Ir 31,5/);
  const yazi = []; class Doc { build() { return new Uint8Array(); } space() {} newPage() {} heading() {} para(x) { yazi.push(x); } kv(x) { yazi.push(JSON.stringify(x)); } table() {} }
  await electricalReport(p.list, {}, null, { Doc }); assert.match(yazi.join('\n'), /Iz′ = .* A ≥ Ir {2}\[/); assert.match(yazi.join('\n'), /In = 63 A .*, Ir = 31,5 A ≥ Ib/);
});
test('küçültülen kesit az adımda bulunur; kablonun çözemediği aşımda kesit tırmandırılmaz', () => {
  const kos = (pn, row, lf) => { const p = konak({ ...tek({ ks: 1, Icn: 10, ...pn }, row), ext: { loadflow: lf } }); return { R: runDimension({ onlyIncrease: false }), p }; };
  // 240 mm²'de de Uop %88 ile 173 A > 168 A: kesit bunu çözmez
  const a = kos({ Ze: 0.05, Ik3: 6, mainIn: 400 }, { phase: '3F', P: 105, In: 160, S: 240, L: 20 }, { Uop: 88 }).R; assert.ok(a.converged); assert.ok(a.rows[0].to.S <= 95, String(a.rows[0].to.S)); assert.equal(a.rows[0].criteria.c1.status, 'unchecked');
  const { R: b, p } = kos({ Ze: 0.05, Ik3: 6, mainIn: 400, limit: 8 }, { phase: '3F', P: 42, In: 63, S: 240, L: 95 }, { Uop: 93 }); assert.ok(b.converged && b.iterations <= 5, String(b.iterations)); assert.equal(b.rows[0].criteria.c1.status, 'ok');
  p.list[0].circuits[0].S = b.rows[0].to.S; assert.equal(computeProject(p.list, null).get('A').rows[0].ILf, undefined);
});
test('yangın alarmıyla kumandalı duman tahliyesinin öbür adları da duman kontrolüdür', () => {
  for (const s of ['Duman atış fanı, yangın alarm kumandalı', 'Duman egzost fanı (yangın ihbar)', 'Duman klapesi - yangın alarm', 'Duman emiş aspiratörü yangın algılama', 'Smoke and heat exhaust, fire alarm']) assert.equal(safetyCategory({ desc: s })?.id, 'duman-kontrol', s);
  for (const s of ['Yangın alarm - duman ve ısı dedektörleri', 'Smoke and heat detectors']) assert.equal(safetyCategory({ desc: s })?.id, 'yangin-alarm', s);
});
