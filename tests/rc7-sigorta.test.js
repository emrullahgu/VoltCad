// gG sigortalı çiftler: IEC 60269 sınır değerleri zarf olarak, kısa devre bölgesi I²t ile. "Tam" yalnız kanıtlanınca; üretici tablosundan iyimser olamaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePair, pairText } from '../src/tcc/coord.js';
import { newTccDevice, normalizeTccDevice, toOpenJson, fromOpenJson, tccFromCatalog } from '../src/tcc/devices.js';
import { GG_GATES, NH_SMALL, NH_PRE, CLASS3, fuseLimits, fuseEnvelope } from '../src/tcc/gg.js';
import { DEFAULT_STUDY, normalizeStudy, runStudy } from '../src/tcc/study.js';
import { selectivity, levelText } from '../src/selectivity.js';
import { computeProject, newPanel } from '../src/panel.js';
import { coordinate } from '../src/mvprot.js';

const F = (In, dev = {}, o = {}) => { const d = newTccDevice('FUSE', { In, name: `F${In}`, curves: o.curves }); Object.assign(d.device, { fuseSys: 'NH' }, dev); Object.assign(d.letThrough, o.lt); return normalizeTccDevice(d); };
const M = (curve, In, icn3, lt) => { const d = newTccDevice('MCB-60898', { In, curve }); if (icn3) d.device.icn3 = icn3; Object.assign(d.letThrough, lt); return normalizeTccDevice(d); };
const E = (u, d, Ikmax, o) => evaluatePair(u, d, { Ikmax, Un: 400, ...o });
/** Programın kanıtladığı sınır (A): tam ise Ik */
const limit = (r) => (r.level === 'tam' ? r.Ikmax : r.Is && r.level !== 'yok' ? r.Is : 0);

test('sınır tabloları tutarlı: kapılar sıralı, I²t akımla azalır, iki kademe ara (1:1,6) deney değerlerinde seçici', () => {
  const L = Object.keys(GG_GATES).map(Number);
  // IEC 60269-2 Tablo 113: en çok kesme I²t'si (A²s) @ kA — yalnız denetim için
  const OP = { 16: [1210, 550], 20: [2500, 790], 25: [4000, 1000], 32: [5750, 1200], 40: [9000, 1500], 50: [13700, 1850], 63: [21200, 2300], 80: [36000, 3000], 100: [64000, 4000], 125: [104000, 5100], 160: [185000, 6800], 200: [302000, 8700], 250: [557000, 11800], 315: [900000, 15000], 400: [1600000, 20000], 500: [2700000, 26000], 630: [5470000, 37000], 800: [10000000, 50000] };
  L.forEach((In, i) => {
    const [a, b, c, d, w] = GG_GATES[In];
    assert.ok(In < a && a < b && a < c && c < d && 100 * b * b > 0 && w > 0, String(In));
    const e = fuseEnvelope(In, fuseLimits(In)); for (let I = In; I < d * 3; I *= 1.03) assert.ok(e.lo(I) <= e.hi(I) || e.lo(I) === Infinity, `${In} A, ${I} A`);
    if (i > 1) { const alt = L[i - 2]; assert.ok(GG_GATES[alt][3] <= c * 1.0001, `${In}/${alt} 0,1 s`); assert.deepEqual(OP[alt], [...NH_PRE[In][0]].reverse(), `${In}/${alt} Tablo 113`); }
  });
  for (const p of Object.values(NH_PRE)) if (p[1]) assert.ok(p[1][0] > p[0][0] && p[1][1] < p[0][1]);
  assert.equal(fuseLimits(10), null, '16 A altı yalnız NH'); assert.ok(fuseLimits(10, 'NH') && fuseLimits(35, 'NH') === null && NH_SMALL[6]);
  assert.deepEqual(CLASS3.C.map(([m, x]) => [m, x[6000]]), [[16, 40000], [32, 52000], [40, 63000], [63, 75000]]);
});

test('sigorta üstte, otomatik sigorta altta: 0,1 s kapısına kadar kanıt, üstü I²t verisine bağlı', () => {
  let r = E(F(63), M('B', 16), 400); assert.equal(r.level, 'tam'); assert.match(pairText(r), /tam seçici.*IEC 60269 gG sınır değerleri/); assert.deepEqual(r.confirm, []);
  r = E(F(63), M('B', 16), 3000); assert.equal(r.level, 'bilinmiyor'); assert.ok(Math.abs(r.Is - 450) < 1e-3); assert.match(pairText(r), /450 A değerine kadar seçici.*kontrol edilemedi.*I²t girilmedi/);
  // enerji sınıfı 3: B16 6 kA → 35 000 A²s; 160 A NH 6,52 kA'e kadar en az 42 500 A²s
  r = E(F(160), M('B', 16, 6000), 6000); assert.equal(r.level, 'tam'); assert.ok(r.notes.some((n) => /enerji sınıfı 3.*EN 60898-1/.test(n)));
  assert.equal(E(F(160), M('B', 16, 6000), 6001).level, 'bilinmiyor', 'sınıf yalnız Icn’e kadar');
  r = E(F(125), M('B', 16, 6000), 6000); assert.equal(r.level, 'bilinmiyor'); assert.ok(Math.abs(r.Is - 3000) < 1e-2); assert.match(pairText(r), /35.?000 A²s.*24.?000 A²s/);
  // gövde belirtilmemişse NH tabloları kullanılmaz: kanıt 0,01 s noktasında biter
  r = E(F(160, { fuseSys: '' }), M('B', 16, 6000), 6000); assert.ok(Math.abs(r.Is - Math.sqrt(86000 / 0.01)) < 1);
  // üreticinin I²t eğrisi: verilen son akıma kadar
  const lt = { i2t: [[500, 1500], [3000, 6000]], U: 400 };
  assert.equal(E(F(63), M('B', 16, 0, lt), 2500).level, 'tam'); r = E(F(63), M('B', 16, 0, lt), 6000); assert.equal(r.level, 'bilinmiyor'); assert.ok(Math.abs(r.Is - 2510) < 0.1); assert.match(pairText(r), /erime öncesi I²t bilinmiyor/);
  r = E(F(100), M('B', 16, 0, lt), 6000); assert.ok(Math.abs(r.Is - 3000) < 0.1); assert.match(pairText(r), /bu akım için girilmedi/);
  // gerilim: 230 V verisi 400 V'ta kanıt değildir; gerilim yazılmamışsa doğrulanacaklara girer
  r = E(F(63), M('B', 16, 0, { ...lt, U: 230 }), 2500); assert.equal(r.level, 'bilinmiyor'); assert.match(pairText(r), /230 V/);
  r = E(F(63), M('B', 16, 0, { i2t: lt.i2t }), 2500); assert.equal(r.level, 'tam'); assert.match(pairText(r), /doğrulayın: .*gerilimi girilmedi/);
  // kesin aykırılık: 25,6 A'de 16 A sigorta 1 saat içinde erir, B32 açmaz
  r = E(F(16), M('B', 32), 1000); assert.equal(r.level, 'yok'); assert.ok(Math.abs(r.Is - 25.6) < 0.1);
  // aşırı yük bölgesinde sınırlar ayrık değilse sınır akımı da yazılmaz
  r = E(F(40), M('C', 16), 1000); assert.equal(r.level, 'bilinmiyor'); assert.equal(r.Is, null); assert.match(pairText(r), /aşırı yük bölgesinde/);
});

test('kesici üstte, sigorta altta: ani açma eşiğine kadar; üstünde sigortanın geçirdiği tepe akımı gerekir', () => {
  const ust = M('C', 63), alt = (lt) => F(16, {}, { lt });
  assert.equal(E(ust, alt(), 300).level, 'tam');
  let r = E(ust, alt(), 3000); assert.equal(r.level, 'bilinmiyor'); assert.ok(Math.abs(r.Is - 315) < 1e-2); assert.match(pairText(r), /tepe akımı/);
  // eşik 315·√2 = 445 A tepe
  assert.equal(E(ust, alt({ ipeak: [[315, 440], [3000, 444]] }), 3000).level, 'tam');
  r = E(ust, alt({ ipeak: [[315, 440], [3000, 900]] }), 3000); assert.equal(r.level, 'bilinmiyor'); assert.ok(r.Is > 315 && r.Is < 340); assert.match(pairText(r), /445 A tepe/);
  // gecikmeli ETU, ani açma kapalı: 0,1 s'den uzun gecikmede tam; toleranslar doğrulanır
  const etu = (tsd) => newTccDevice('ETU-LSIG', { In: 630, settings: { Ir: 1, tr: 10, Isd: 6, tsd, Ii: null } });
  r = E(etu(0.3), F(100), 20000); assert.equal(r.level, 'tam'); assert.match(pairText(r), /doğrulayın: .*toleransları/); assert.equal(E(etu(0.1), F(100), 20000).level, 'bilinmiyor');
  // kompakt şalterin ısıl eğrisi kabulle kanıt sayılmaz; üreticinin 6·Ir bandı girilince değerlendirilir
  const tm = newTccDevice('TM-60947', { In: 400 }); assert.match(pairText(E(tm, F(63), 1000)), /ısıl eğrisi girilmedi/);
  tm.parametric.t6 = [5, 12]; assert.equal(E(tm, F(63), 1000).level, 'tam');
  assert.equal(E(M('B', 16), F(63), 1000).level, 'yok');
});

test('sigorta – sigorta: 1:1,6 kuralı, kullanıcı verisi önceliklidir; aM ve tabloda olmayan In kontrol edilemedi', () => {
  let r = E(F(100), F(63), 2000); assert.equal(r.level, 'tam'); assert.match(pairText(r), /7\.8/);
  assert.equal(E(F(100), F(80), 5000).level, 'bilinmiyor'); assert.equal(E(F(50), F(100), 5000).level, 'yok');
  r = E(F(100, { fuseSys: '' }), F(63, { fuseSys: '' }), 5000); assert.equal(r.level, 'bilinmiyor'); assert.equal(E(F(100), F(63, { fuseSys: 'D' }), 5000).level, 'bilinmiyor');
  // ürün eğrileri ve I²t: oran kuralı veriyi ezmez
  const cv = (k) => ({ unit: 'A', min: [[1.4 * k, 7200], [4 * k, 20], [15 * k, 0.08], [30 * k, 0.012]], max: [[1.6 * k, 7200], [4.6 * k, 20], [17 * k, 0.08], [34 * k, 0.012]] });
  const u = (lt) => F(160, {}, { curves: cv(160), lt }), d = (lt) => F(63, {}, { curves: cv(63), lt });
  assert.equal(E(u(), d(), 2000).level, 'tam'); assert.equal(E(u(), d(), 20000).level, 'bilinmiyor', 'oran yalnız deney akımına kadar kanıttır');
  r = E(u({ i2tPre: [[20000, 5e4]] }), d({ i2t: [[3000, 6e4]], U: 400 }), 20000); assert.equal(r.level, 'kısmi'); assert.equal(r.basis, 'I²t');
  r = E(F(63, { fuseClass: 'aM' }), M('B', 10), 1000); assert.equal(r.level, 'bilinmiyor'); assert.match(pairText(r), /aM/);
  r = E(F(35), M('B', 10), 1000); assert.equal(r.level, 'bilinmiyor'); assert.match(pairText(r), /35 A için doğrulanmış/);
});

test('ürün eğrisi girilmiş sigorta: 50 ms altında ve son noktanın ötesinde eğri kanıt sayılmaz', () => {
  const cv = { unit: 'A', min: [[80, 3600], [160, 100], [300, 5], [600, 0.3], [1500, 0.02]], max: [[90, 3600], [200, 100], [400, 5], [800, 0.3], [2000, 0.02]] };
  const u = (lt) => F(63, { fuseSys: '' }, { curves: cv, lt });
  let r = E(u(), M('B', 10), 6000); assert.equal(r.level, 'bilinmiyor'); assert.ok(r.Is > 800 && r.Is < 900, String(r.Is)); assert.match(pairText(r), /kadar seçici, üstü kontrol edilemedi: .*I²t girilmedi/);
  const b = M('B', 10, 0, { i2t: [[500, 1500], [6000, 20000]], U: 400 });
  r = E(u({ i2tPre: [[3000, 12000]] }), b, 6000); assert.equal(r.level, 'kısmi'); assert.equal(r.basis, 'I²t'); assert.ok(r.Is > 3000 && r.Is < 6000);
  assert.equal(E(u({ i2tPre: [[3000, 25000]] }), b, 6000).level, 'tam');
});

/** Üretici seçicilik tablolarından seyrek örnekler (yalnız sınama; kA, T: tam, '-': yok). Kaynak: her satırda */
const MAKER = [
  // Hager DE_16DE0001 s.1030, NH00 gG / MBN 6 kA
  { sys: 'NH', icn: 6000, c: 'B16', f: { 25: 0.4, 40: 1.1, 63: 1.8, 80: 3.2, 100: 5.5, 125: 'T' } }, { sys: 'NH', icn: 6000, c: 'B32', f: { 40: 0.8, 63: 1.4, 100: 4.3, 125: 'T' } },
  // Siemens 5S el kitabı 10/2015 s.43, 3NA gG / 5SY6
  { sys: 'NH', icn: 6000, c: 'B10', f: { 20: 0.4, 25: 0.6, 50: 2.2, 80: 5, 100: 'T' } }, { sys: 'NH', icn: 6000, c: 'B16', f: { 25: '-', 50: 2, 80: 4, 100: 'T' } }, { sys: 'NH', icn: 6000, c: 'C32', f: { 80: 2.2, 100: 4 } },
  // Eaton seçicilik kılavuzu 10/2015 s.167, NH00 gG / FAZ
  { sys: 'NH', icn: 10000, c: 'B16', f: { 20: '-', 32: 0.7, 50: 1.9, 100: 6.4, 125: 9.3, 160: 'T' } }, { sys: 'NH', icn: 10000, c: 'C16', f: { 32: '-', 40: 1.3, 63: 2.3, 100: 6, 160: 'T' } },
  // Doepke MCB el kitabı s.62, gG / DLS 6i 10 kA
  { sys: 'D', icn: 10000, c: 'C16', f: { 25: 0.65, 50: 2, 80: 3.9, 125: 10 } },
  // Schneider CA908036E v3.2 s.7, Diazed / iC60
  { sys: 'D', icn: 6000, c: 'B25', f: { 50: 1.5, 63: 2.4, 80: 3.1, 100: 5.7 } },
];
test('üretici tablolarından daha iyimser değildir (sigorta üstte)', () => {
  let n = 0;
  for (const m of MAKER) for (const [f, kA] of Object.entries(m.f)) {
    const Ik = m.icn, r = E(F(+f, { fuseSys: m.sys }), M(m.c[0], +m.c.slice(1), m.icn), Ik), max = kA === 'T' ? Ik : kA === '-' ? 0 : kA * 1000;
    assert.ok(limit(r) <= max + 1e-6, `${f} A / ${m.c}: program ${Math.round(limit(r))} A, üretici ${kA}`); if (limit(r) > 0) n++;
    if (r.level === 'yok') assert.equal(kA, '-', `${f} A / ${m.c}: üretici seçici diyor`);
  }
  assert.ok(n >= 15, String(n)); // boş kanıtla geçmesin
});
test('üretici tablolarından daha iyimser değildir (kesici üstte)', () => {
  // Eaton s.67: ACB, ani açma kapalı — 630 A: gG 250 A'e kadar tam, 315 A yok; 1000 A: 400 A'e kadar tam
  const acb = (In) => newTccDevice('ETU-LSIG', { In, settings: { Ir: 1, tr: 10, Isd: 6, tsd: 0.3, Ii: null } });
  for (const [In, son] of [[630, 250], [1000, 400], [1600, 630]]) for (const f of Object.keys(GG_GATES).map(Number)) { const r = E(acb(In), F(f), 50000); assert.ok(r.level !== 'tam' || f <= son, `${In}/${f}`); if (r.level === 'yok') assert.ok(f > son, `${In}/${f}`); }
  assert.equal(E(acb(1000), F(160), 50000).level, 'tam');
});

test('ortak kullanım: TCC çalışması (kapı tablosu öncelikli), PANO, KORUMA, kayıt biçimi', () => {
  const st = normalizeStudy({ ...DEFAULT_STUDY(), devices: [F(63), M('B', 16)], Ik: { max: 600 } });
  assert.equal(runStudy(st).pairs[0].res.level, 'bilinmiyor');
  st.gates = [{ In: 63, Imin10: 200, Imax5: 300, Imin01: 700, Imax01: 800 }]; const p = runStudy(st).pairs[0].res; assert.equal(p.level, 'tam'); assert.ok(p.notes.some((n) => /sizin sınır noktası \(gate\) tablonuz/.test(n)));
  // PANO: ana şalter MCB C63, devrede 16 A sigorta kaydı (Ik 3 kA) → 315 A'e kadar kanıtlı
  const pn = { ...newPanel(), name: 'A', mainIn: 63, Ik3: 3, feeder: { cable: 'NYY 4x16', L: 10, S: 16, mat: 'Cu' }, circuits: [{ no: '1', desc: 'x', kind: 'guc', phase: '3F', P: 5, cos: 0.9, L: 10, cable: 'NYY 4x6', S: 6, mat: 'Cu', In: 16, tcc: F(16) }] };
  const s = computeProject([pn], null).get('A').rows[0].sel; assert.equal(s.level, 'kısmi?'); assert.match(levelText(s), /315 A değerine kadar seçici/);
  assert.equal(selectivity(F(63), { kind: 'MCB', curve: 'B', In: 16 }, 400).level, 'tam'); assert.match(levelText(selectivity(F(63), { kind: 'MCB', curve: 'B', In: 16 }, 400)), /tam seçici \(IEC 60269 gG sınır değerleri\)/);
  // KORUMA: AG gG sigortada sınır süreler; yeterse uygun, yetmezse kesin değil → kontrol edilemedi
  const f = (o) => ({ id: 'f', kind: 'fuse', name: 'S1', U: 0.4, In: 63, ptsMax: '', ptsMin: '', ...o }), k = { id: 'c', kind: 'lvcb', name: 'K', U: 0.4, type: 'MCB', curve: 'B', In: 10 };
  const ko = (fu, Imax, cti = 0.1) => coordinate({ devices: [fu, k], pairs: { c: { Imax } }, cti });
  let c = ko(f(), 300); assert.equal(c.pairs[0].ok, true); assert.deepEqual(c.errors, []);
  c = ko(f(), 300, 0.3); assert.equal(c.pairs[0].ok, null); assert.match(c.pairs[0].cases[0].reason, /sınır değeridir/);
  c = ko(f(), 1000); assert.equal(c.pairs[0].ok, null); assert.match(c.pairs[0].cases[0].reason, /0,1 s altında/);
  c = ko(f({ In: 16 }), 200, 0.3); assert.equal(c.pairs[0].ok, null); c = ko(f({ U: 11 }), 300); assert.match(c.pairs[0].cases[0].reason, /hazır sigorta eğrisi yoktur/);
  const R = { id: 'r', kind: 'relay', name: 'R', U: 0.4, setMode: 'prim', ph: { I1: { on: true, mode: 'dt', Is: 200, t: 0.05 } }, e: {} };
  assert.equal(coordinate({ devices: [R, f()], pairs: { f: { Imax: 400 } }, cti: 0.1 }).pairs[0].ok, false, 'en iyi durumda da yetmez: kesin');
  // kayıt: yeni alanlar yalnız girilince yazılır, gidiş-dönüşte korunur
  const old = normalizeTccDevice(newTccDevice('FUSE', { In: 63 })); assert.ok(!('fuseSys' in old.device) && !('icn3' in old.device) && !('U' in old.letThrough));
  const b = fromOpenJson(JSON.parse(JSON.stringify(toOpenJson(M('B', 16, 6000, { i2t: [[6000, 20000]], U: 400 }))))).devices[0]; assert.equal(b.device.icn3, 6000); assert.equal(b.letThrough.U, 400);
  assert.deepEqual(tccFromCatalog({ id: 'x', kind: 'FUSE', electrical: { In: [63] }, trip: { kind: 'FUSE', i2tPre: [[1000, 9000]] } }).letThrough.i2tPre, [[1000, 9000]]);
});

test('pencereler: TCC kartında gövde, enerji sınıfı ve I²t girişi sonucu değiştirir; KORUMA sigortasında In', async () => {
  const { setup, openDialog, settle } = await import('./_diyalog.js');
  const host = setup(), tcc = await import('../src/ext/tccview.js'), kor = await import('../src/ext/mvprot.js');
  host.project().ext ||= {}; host.project().ext.tcc = { ...DEFAULT_STUDY(), devices: [F(160, { fuseSys: '' }), M('B', 16)], Ik: { max: 6000 } };
  const box = await openDialog(host, tcc.openWindow), st = () => host.project().ext.tcc, res = () => runStudy(st()).pairs[0].res;
  const set = async (sel, v) => { const x = box.querySelectorAll(sel)[0]; assert.ok(x, sel); x.value = v; x.fire('change', { target: x }); await settle(); };
  assert.equal(res().level, 'bilinmiyor'); assert.match(box.textContent, /Geçirilen I²t ve tepe akımı/);
  await set('[data-k="fuseSys"]', 'NH'); await set('[data-k="icn3"]', '6000');
  assert.equal(st().devices[0].device.fuseSys, 'NH'); assert.equal(st().devices[1].device.icn3, 6000); assert.equal(res().level, 'tam');
  const ta = box.querySelectorAll('[data-lt="i2t"]')[1]; ta.value = '6000; 50000'; ta.fire('change', { target: ta }); await settle();
  assert.deepEqual(st().devices[1].letThrough.i2t, [[6000, 50000]]); assert.equal(res().level, 'bilinmiyor', 'kullanıcı verisi sınıf sınırının yerine geçer');
  host.project().ext.mvprot = { devices: [{ id: 'f', kind: 'fuse', name: 'S1', U: 0.4, In: 63 }], pairs: {} };
  const b2 = await openDialog(host, kor.openEditor); assert.match(b2.textContent, /AG gG sigorta In/); assert.doesNotMatch(b2.textContent, /eğri girilmedi/);
});

test('bağımsız denetim: kanıtsız "tam seçici" verilmez', () => {
  const cv = (k) => ({ unit: 'A', min: [[1.4 * k, 7200], [4 * k, 20], [15 * k, 0.08], [30 * k, 0.012], [100 * k, 0.001]], max: [[1.6 * k, 7200], [4.6 * k, 20], [17 * k, 0.08], [34 * k, 0.012], [110 * k, 0.0011]] });
  // 1:1,6 oranı madde 8.7.4 deney akımına kadar kanıttır (63 A: 2,3 kA); D / D0 için doğrulanmış deney akımı yoktur
  assert.equal(E(F(100), F(63), 2300).level, 'tam'); let r = E(F(100), F(63), 50000); assert.equal(r.level, 'bilinmiyor'); assert.ok(Math.abs(r.Is - 2300) < 0.1); assert.match(pairText(r), /2,3 kA değerine kadar seçici.*1:1,6/);
  assert.equal(E(F(100, { fuseSys: 'D' }), F(63, { fuseSys: 'D' }), 2300).level, 'bilinmiyor');
  // oran, kullanıcının eğrisini / kapı tablosunu ezmez
  assert.notEqual(E(F(100), F(63, {}, { curves: cv(130) }), 2000).level, 'tam');
  assert.notEqual(E(F(100), F(63), 2000, { gates: [{ In: 63, Imin10: 300, Imax5: 900, Imin01: 1500, Imax01: 3000 }] }).level, 'tam');
  // üst kesicinin ürün eğrisi ani bölgede (10 ms) sigortanın 1 ms'siyle karşılaştırılamaz: tepe akımı gerekir
  const brk = (lt) => normalizeTccDevice(newTccDevice('TM-60947', { In: 400, curves: { unit: 'A', min: [[450, 7200], [2400, 10], [3200, 0.02], [3300, 0.01], [40000, 0.01]], max: [[520, 7200], [2400, 20], [4800, 0.03], [40000, 0.03]] }, letThrough: lt }));
  r = E(brk(), F(63, {}, { curves: cv(63) }), 20000); assert.equal(r.level, 'bilinmiyor'); assert.ok(r.Is > 2400 && r.Is < 3200); assert.match(pairText(r), /tepe akımı/);
  assert.equal(E(brk(), F(63, {}, { curves: cv(63), lt: { ipeak: [[2400, 3300], [20000, 3400]] } }), 20000).level, 'tam');
  // otomatik sigortanın 10 ms'lik ani açma süresi tipik kabuldür; standart yalnız 0,1 s altını verir
  r = E(F(63, {}, { curves: cv(63) }), M('B', 10), 1050); assert.equal(r.level, 'bilinmiyor'); assert.ok(r.Is > 800 && r.Is < 945, String(r.Is));
  // EN 60898-1 440 V'a kadardır
  assert.notEqual(E(F(160), M('B', 16, 6000), 6000, { Un: 690 }).level, 'tam');
  // çalışma gerilimi bilinmiyorsa ve tek değer yukarı uzatıldıysa sonuçta yazılır
  r = E(F(63), M('B', 16, 0, { i2t: [[500, 1500], [3000, 6000]], U: 230 }), 2500, { Un: null }); assert.match(pairText(r), /230 V içindir, çalışma gerilimi bilinmiyor/);
  r = E(F(160, {}, { curves: cv(160), lt: { i2tPre: [[1000, 9e5]] } }), F(63, {}, { curves: cv(63), lt: { i2t: [[1000, 2e4]] } }), 50000); assert.match(pairText(r), /1.?000 A için girilen tek I²t değeri/); assert.match(pairText(r), /gerilimi girilmedi/);
  // aşırı yükte örtüşen çiftte "ani açma bölgesi ayrık" kanıtsız yazılmaz
  const f40 = F(40, { fuseSys: '' }, { curves: { unit: 'A', min: [[52, 3600], [80, 20], [300, 1], [600, 0.06], [1200, 0.01]], max: [[64, 3600], [100, 20], [340, 1], [650, 0.06], [1300, 0.01]] } });
  r = E(f40, M('C', 32), 900); assert.ok(r.overloadOverlap); assert.equal(r.level, 'bilinmiyor'); assert.doesNotMatch(pairText(r), /bölgesi ayrık|ayrık \(/);
});

test('üstte ani açması kapalı elektronik kesici: kapatılamayan sabit ani açma kabulü sonuçta yazılır', () => {
  const etu = (Ii) => newTccDevice('ETU-LSIG', { In: 630, settings: { Ir: 1, tr: 10, Isd: 6, tsd: 0.3, Ii } });
  let r = E(etu(null), F(100), 20000); assert.equal(r.level, 'tam'); assert.match(pairText(r), /doğrulayın: .*sabit ani açması/);
  r = E(etu(12), F(100), 2000); assert.equal(r.level, 'tam'); assert.doesNotMatch(pairText(r), /sabit ani açması/);
});

test('otomatik sigortanın standart noktaları arasında eğri biçimi kanıt sayılmaz: ürün eğrili sigorta ve KORUMA', () => {
  // gG n A için uydurma ürün eğrisi
  const cv = (n) => ({ unit: 'A', min: [[1.35 * n, 7200], [1.8 * n, 300], [2.6 * n, 30], [4 * n, 4], [6.5 * n, 0.4], [10 * n, 0.06]], max: [[1.55 * n, 7200], [2.1 * n, 300], [3 * n, 30], [4.6 * n, 4], [7.5 * n, 0.4], [11.5 * n, 0.06]] });
  const P = (n) => F(n, { fuseSys: '' }, { curves: cv(n) });
  // standart C16'nın 40,8 A'e kadar 23,2²·3600/I² s'de açmasına izin verir (36 A: 1495 s); 20 A sigorta 36 A'de 300 s'de eriyebilir
  let r = E(P(20), M('C', 16), 150); assert.equal(r.level, 'bilinmiyor'); assert.equal(r.Is, null); assert.match(pairText(r), /aşırı yük bölgesinde/); assert.doesNotMatch(pairText(r), /kadar seçici/);
  r = E(M('C', 63), P(25), 3000); assert.equal(r.level, 'bilinmiyor'); assert.equal(r.Is, null);
  assert.equal(E(P(63), M('C', 16), 500).level, 'tam', 'zarfla kanıtlanan çift değişmez');
  // kompakt şalterin ısıl eğrisi girilmemişse ürün eğrili sigortada da kanıt yoktur
  const tm = newTccDevice('TM-60947', { In: 250 }); assert.match(pairText(E(tm, P(63), 1500)), /ısıl eğrisi girilmedi/);
  tm.parametric.t6 = [5, 12]; assert.equal(E(tm, P(63), 1500).level, 'tam');
  // KORUMA: 24 A'de 16 A gG en erken 18,6 s'de erir, B6 en geç 24,4 s'de açar
  const c = (I, In) => coordinate({ devices: [{ id: 'f', kind: 'fuse', name: 'S', U: 0.4, In, ptsMax: '', ptsMin: '' }, { id: 'c', kind: 'lvcb', name: 'K', U: 0.4, type: 'MCB', curve: 'B', In: 6 }], pairs: { c: { Imax: I } }, cti: 0.1 }).pairs[0];
  let p = c(24, 16); assert.equal(p.ok, null); assert.match(p.cases[0].reason, /sınır değeridir/); assert.equal(c(24, 63).ok, true); assert.equal(c(31, 63).ok, true);
});
