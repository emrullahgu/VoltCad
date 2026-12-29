// İkinci inceleyicinin bulguları (yük akışı ks = 0, KAK tipi üst panoda, regülatör nötrü, sigorta oranı, kablo adı, araziye dizim). Projeler KURGUSALDIR;
// beklenen değerler elle hesaplanmıştır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as X from '../src/net/cmatrix.js';
import { solveLoadFlow, summarize } from '../src/net/loadflow.js';
import { solveLoadFlowY } from '../src/net/lfybus.js';
import { solveUnbalanced, summarizeUnbal } from '../src/net/unbal.js';
import { buildVcnet } from '../src/export/net/core.js';
import { newPanel, computeProject, panelStatus, setPanelNet } from '../src/panel.js';
import { protectionCheck } from '../src/net/protection.js';
import { newTccDevice, normalizeTccDevice } from '../src/tcc/devices.js';
import { evaluatePair, pairText } from '../src/tcc/coord.js';
import { parseCableText, parsePairs, cableConflicts, withSection } from '../src/cabletext.js';
import { parseCable, cableArea, estimateCableOd } from '../src/tray3d.js';
import { coresOf } from '../src/cabinet.js';
import { sectionText } from '../src/mleader.js';
import { parseCableType } from '../src/cables.js';
import { itemHint } from '../src/spec/sartname.js';
import { completeFromText } from '../src/catalog-import.js';
import { insulationOf } from '../src/ampacity.js';
import { layoutTerrain } from '../src/pv/terrainlayout.js';
import { makeTin } from '../src/pv/terrain.js';
import { runYield } from '../src/pv/yield.js';
import { sunPosition } from '../src/pv/sun.js';
import { totalIrradiance } from '../src/pv/transpose.js';

const { C } = X, yakin = (a, b, e, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a}, beklenen ${b} ± ${e}`);

test('yük akışı: ks = 0 olan panonun beslemesi iki çözücüde de yük akımı taşımaz', () => {
  const net = { nodes: [{ id: 'S', Un: 400 }, { id: 'P', Un: 400, ks: 0 }, { id: 'c', Un: 400 }], sources: [{ id: 'S', E: 400 / Math.sqrt(3), Z: C(0.002, 0.008) }],
    branches: [{ id: 'f', a: 'S', b: 'P', Z: C(0.02, 0.01) }, { id: 'k', a: 'P', b: 'c', Z: C(0.1, 0.01) }],
    loads: [{ id: 'y', node: 'c', conn: '3F', P: 20, Q: 0, model: 'Z', Unom: 400 }] };
  // elle: Rd = 400²/20 000 = 8 Ω. ks = 0: besleme 0 A, pano gerilimi kaynağınki, devre 230,94/|8,1 + j0,01| = 28,511 A.
  // Eşzamanlılık kapalı: 230,94/|8,122 + j0,028| = 28,434 A hem devrede hem beslemede
  for (const coz of [solveLoadFlow, solveLoadFlowY]) {
    const S = summarize(coz(net, { diversity: true, tol: 1e-10, maxIt: 200 }));
    yakin(S.branches.get('f').mag[0], 0, 1e-6, `${coz.name} besleme`); yakin(S.branches.get('k').mag[0], 28.511, 1e-3, `${coz.name} devre`);
    yakin(summarize(coz(net, { diversity: false, tol: 1e-10, maxIt: 200 })).branches.get('f').mag[0], 28.434, 1e-3);
  }
  // dışa aktarım: ks = 0 da hedef araçta karşılığı olmayan katsayıdır, notu düşer; boş alan sayılmaz
  const not = (ks) => buildVcnet({ net: { ...net, nodes: net.nodes.map((n) => (n.id === 'P' ? { ...n, ks } : n)) } }).notes.some((n) => /eşzamanlılık/.test(n));
  assert.deepEqual([0, 0.5, 1, null, '', undefined].map(not), [true, true, false, false, false, false]);
});

test('regülatörlü 4 telli ağ: kaynak gücü = yük + kayıp (regülatör nötrü otodönüştürücü payını da taşır)', () => {
  const Z4 = X.zeros(4); for (let i = 0; i < 4; i++) Z4[i][i] = C(0.1, 0.05);
  const net = { nodes: ['S', 'A', 'B'].map((id) => ({ id, Un: 400 })), source: { node: 'S', E: 230 },
    branches: [{ id: 'L', from: 'S', to: 'A', Z4 }, { id: 'R', from: 'A', to: 'B', kind: 'reg', reg: { taps: [16, 16, 16], step: 0.00625 } }],
    loads: [{ id: 'y', node: 'B', conn: 'a', model: 'PQ', P: 10, Q: 0 }] };
  const S = summarizeUnbal(solveUnbalanced(net, { tol: 1e-10, maxIt: 200 })), R = S.branches.get('R'), I = R.mag[0];
  // elle: r = 1 + 16·0,00625 = 1,1. Giriş fazı 1,1·I, giriş nötrü −1,1·I (−I değil). Regülatörün girişinde toplam akım sıfır kalır; kendisi kayıpsızdır.
  // Eski hesap nötrde 0,1·I'yı atlıyordu: hata = Re(V_nötr)·0,1·I = (0,1 Ω·1,1·I)·0,1·I = 0,011·I² ≈ 18,6 W (I ≈ 41 A)
  assert.ok(I > 38 && I < 46, String(I));
  yakin(R.loss.P, 0, 1e-3, 'regülatör kaybı'); yakin(R.loss.Q, 0, 1e-3);
  yakin(S.branches.get('L').loss.P, 2 * 0.1 * (1.1 * I) ** 2, 0.01, 'faz + nötr iletkeni'); // 2·R·I²
  const kayip = [...S.branches.values()].reduce((s, b) => s + b.loss.P, 0);
  yakin(S.branches.get('L').S.re, 10000 + kayip, 0.05);
});

const pano = (name, o = {}, c = {}) => ({ ...newPanel(), name, supply: 'sayac', Ze: 0.2, Ik3: 3, Icn: 6, feeder: { cable: 'NYY 5x16', L: 10, S: 16, mat: 'Cu' },
  circuits: [{ no: '1', desc: 'Priz', kind: 'priz', phase: 'L1', P: 1, cos: 0.9, L: 10, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A', ...c }], ...o });
const ustTip = (list, name = 'AP') => protectionCheck({ list }).filter((x) => x.code === 'PROT.RCDUPTYPE' && x.refs.panel === name).map((x) => [x.severity, /alt devre (\S+) (\S+) tipi/.exec(x.message)?.slice(1).join(' ')]);

test('ana KAK tipi: tali (ve onun talisi) panodaki devrenin B tipi gereği üst panonun ana KAK\'ında da aranır', () => {
  const vfd = { desc: 'Pompa', loadType: 'vfd', phase: '3F', cable: 'NYM 5x2,5', rcdType: 'B' }, ana = { mainRcd: 300, mainRcdType: 'A' };
  assert.deepEqual(ustTip([pano('AP', ana), pano('TP1', { parent: 'AP' }, vfd)]), [['error', 'TP1/1 B']]);
  assert.deepEqual(ustTip([pano('AP', ana), pano('TP1', { parent: 'AP' }), pano('TP2', { parent: 'TP1' }, vfd)]), [['error', 'TP2/1 B']]);
  // tali panonun kendi B tipi ana KAK'ı üsttekini kurtarmaz: aynı DC bileşen ondan da geçer
  assert.deepEqual(ustTip([pano('AP', ana), pano('TP1', { parent: 'AP', mainRcd: 100, mainRcdType: 'B' }, vfd)]), [['error', 'TP1/1 B']]);
  assert.deepEqual(ustTip([pano('AP', { mainRcd: 300, mainRcdType: 'B' }), pano('TP1', { parent: 'AP' }, vfd)]), []);
  assert.deepEqual(ustTip([pano('AP'), pano('TP1', { parent: 'AP' }, vfd)]), []); // üstte KAK yok
  assert.deepEqual(ustTip([pano('AP', ana), pano('TP1', { parent: 'AP' })]), []); // sıradan devre
  assert.deepEqual(ustTip([pano('AP', ana), pano('TP1', { parent: 'AP' }, { desc: 'Şarj ünitesi', kind: 'diger' })]).map((x) => x[0]), ['unchecked']); // tür tahmin
  assert.deepEqual(ustTip([pano('AP', { ...ana, parent: 'TP1' }), pano('TP1', { parent: 'AP' }, vfd)]).map((x) => x[0]), ['error']); // döngüde takılmaz
  // ayırma trafosunun arkasındaki IT bölümü: DC bileşen birincile geçmez
  assert.deepEqual(ustTip([pano('AP', { ...ana, sys: 'TN-S' }), pano('TP1', { parent: 'AP', sys: 'IT', imd: true }, vfd)]), []);
});
test('ana KAK tipi: pano cetvelinin sonucu proje denetimiyle aynıdır', () => {
  const off = setPanelNet(() => null);
  try {
    const kur = (tip) => { const list = [pano('AP', { mainRcd: 300, mainRcdS: true, mainRcdType: tip }), pano('TP1', { parent: 'AP' }, { desc: 'Pompa', loadType: 'vfd', phase: '3F', cable: 'NYM 5x2,5', rcdType: 'B' })], r = computeProject(list, null); return panelStatus(list[0], r.get('AP')).level.filter((q) => q.code === 'PROT.RCDUPTYPE'); };
    assert.deepEqual(kur('A').map((q) => q.bad), [true]); assert.match(kur('A')[0].text, /TP1\/1 B/); assert.deepEqual(kur('B'), []);
  } finally { off?.(); }
});

test('sigorta – sigorta: gG sınırının altında kalan girilmiş eğri 1:1,6 oranıyla "tam" olmaz; oranla verilen sonuç eğriye bağlanmaz', () => {
  const F = (In, min, max) => { const d = newTccDevice('FUSE', { In, curves: { unit: 'A', min, max } }); d.device.fuseSys = 'NH'; return normalizeTccDevice(d); };
  const cv = (k, a, b, son) => [[a * k, 7200], [a * 2.86 * k, 20], [a * 10.7 * k, 0.08], son];
  // elle: 160 A NH gG'nin erime öncesi I²t'si en az 64 000 A²s. Son nokta 1300 A, 12 ms: 1300²·0,012 = 20 280 A²s → eğri gG sınırını sağlamıyor, standardın oran güvencesi kullanılamaz
  let r = evaluatePair(F(160, cv(60, 1.4, 0, [1300, 0.012]), cv(60, 1.6, 0, [1500, 0.012])), F(100, cv(30, 1.4, 0, [650, 0.012]), cv(30, 1.6, 0, [750, 0.012])), { Ikmax: 4000 });
  assert.equal(r.level, 'bilinmiyor', pairText(r));
  // 3500²·0,010 = 122 500 A²s ≥ 64 000: oran 4 kA'e kadar geçerlidir, dayanağı yazılır
  r = evaluatePair(F(160, cv(160, 1.4, 0, [3500, 0.01]), cv(160, 1.6, 0, [4200, 0.011])), F(100, cv(100, 1.4, 0, [2800, 0.004]), cv(100, 1.6, 0, [3500, 0.004])), { Ikmax: 4000 });
  assert.equal(r.level, 'tam'); assert.equal(r.basis, 'oran'); assert.doesNotMatch(pairText(r), /\(eğri\)/);
});

test('kablo adı: tek çözücü — bitişik ad, takım, paralel, birden çok ek damar, çift bükümlü', () => {
  const f = (s) => { const p = parseCableText(s); return p && [p.cores, p.S, p.extras, p.n, p.single]; };
  assert.deepEqual(f('NYY4x16'), [4, 16, [], 1, false]); assert.deepEqual(f('N2XH5G16'), [5, 16, [], 1, false]); assert.deepEqual(f('2xNAYY4x150'), [4, 150, [], 2, false]);
  assert.equal(f('2x16x4'), null); assert.deepEqual(f('NYY3x95/50'), [3, 95, [50], 1, false]); assert.deepEqual(f('H07RN-F3G1,5'), [3, 1.5, [], 1, false]);
  assert.deepEqual(f('N2X2Y 4x95+50'), [4, 95, [50], 1, false]); assert.equal(f('N2X2Y'), null); assert.equal(f('NA2X2Y'), null); assert.deepEqual(f('N2X2Y4x95'), [4, 95, [], 1, false]);
  assert.equal(withSection('NYY4x16', { S: 25 }), 'NYY4x25'); assert.deepEqual(cableConflicts({ cable: 'NYY4x16', S: 25 }).map((q) => q.key), ['S']);
  assert.deepEqual(parseCableText('NYY 3x2,5+2x1,5').parts, [{ n: 3, S: 2.5 }, { n: 2, S: 1.5 }]);
  const p = parsePairs('J-Y(St)Y 4x2x0,8'); assert.deepEqual([p.pairs, p.n, p.S], [4, 8, 0.8]); assert.equal(parsePairs('NYY 4x16'), null);
});

test('tava ve IFC: kablo adından damar, kesit ve paralel sayısı', () => {
  assert.deepEqual(parseCable('N2X2Y 4x95'), { cores: 4, S: 95, parallel: 1 }); // eskiden "2X2": 2 × 2 mm²
  assert.deepEqual(parseCable('NYY 5G16'), { cores: 5, S: 16, parallel: 1 });
  assert.deepEqual(parseCable('NYY 2x5x120'), { cores: 5, S: 120, parallel: 2 }); // eskiden 2 × 5 mm²
  assert.deepEqual(parseCable('NYY 3x2,5+2x1,5'), { cores: 3, S: 2.5, parallel: 1, extra: [1.5, 1.5] });
  assert.deepEqual(parseCable('LiYCY 2x2x0,5'), { cores: 4, S: 0.5, parallel: 1 });
  // elle, 4×95: dc = 1,08·√(4·95/π) + 2·(0,7 + 0,1·√95) = 11,878 + 3,349 = 15,227; D = 2,414·dc + 1,6 = 38,36; ts = 2,343 → 43,0 mm; A = 1455 mm²
  const a = cableArea({ cable: 'N2X2Y 4x95' }); yakin(a.od, 43, 0.1); yakin(a.area, Math.PI * 43 * 43 / 4, 5);
  // paralel sayısı hem adda hem alanda yazılıysa bir kez sayılır; tek damar takımı çarpılır
  assert.deepEqual([['2x(4x120)', 1], ['2x(4x120)', 2], ['NYY 4x120', 2], ['4x(1x240)', 1], ['4x(1x240)', 2]].map(([cable, n]) => cableArea({ cable, n }).count), [2, 2, 2, 4, 8]);
  // 3x2,5+2x1,5 = 5 damar: elle dc(2,5) = 1,927 + 1,716 = 3,643; dc(1,5) = 1,493 + 1,645 = 3,138; ort. 3,441; D = 2,701·3,441 + 1,6 = 10,89; + 2·1,8 = 14,5
  yakin(estimateCableOd(parseCable('NYY 3x2,5+2x1,5')).od, 14.5, 0.05);
});

test('kablo adını okuyan öteki yerler aynı çözücüyü kullanır (pano içi, kılavuz çizgisi, klemens, şartname, katalog)', () => {
  assert.deepEqual(['N2X2Y 4x95', 'NYY 5G16', 'NYY 3x95+50', '4x(1x240)', 'NYY 2x5x120', 'LiYCY 2x2x0,5', 'NYY'].map(coresOf), [4, 5, 4, 4, 5, 4, null]);
  assert.deepEqual(['N2X2Y 4x95', 'NYY 5G16', 'NYY 3x95+50', '4x(1x240)', 'LiYCY 2x2x0,5', 'NYM 3×1.5'].map((cable) => sectionText({ cable })), ['4x95', '5G16', '3x95+50', '4x(1x240)', '2x2x0,5', '3x1,5']);
  assert.deepEqual(['4x(1x240)', 'NYY 3x95+50', 'N2X2Y 4x95', 'NYY 2x5x120', 'NYY 3x95/50', 'YSLY 100x1,5'].map((s) => { const q = parseCableType(s); return [q.n, q.cs]; }), [[4, 240], [4, 95], [4, 95], [5, 120], [3, 95], [100, 1.5]]);
  assert.deepEqual(itemHint({ cat: 'Kablolar', item: 'N2XH 5G16' }), { type: 'cable', series: 'N2XH', cores: 5, S: 16 });
  assert.deepEqual(itemHint({ cat: 'Kablolar', item: 'N2X2Y 4x95' }), { type: 'cable', series: 'N2X2Y', cores: 4, S: 95 });
  const kat = (description) => { const e = completeFromText({ kind: 'CABLE', description }).electrical; return [e.cores?.[0], e.S_mm2]; };
  assert.deepEqual(['N2X2Y 4x95', 'NYY 5G16', 'NYY4x16', '0,6/1 kV NYY 4x25+16', 'NYAF 1x35'].map(kat), [[4, 95], [5, 16], [4, 16], [4, 25], [1, 35]]);
});

test('yalıtım sınıfı: tip kodu adın başında olmasa da okunur', () => {
  assert.deepEqual(['N2XH 4x16', '2x N2XH 4x95', '2x(NA2XY 4x150)', '3x240 N2XY', '2xH07RN-F 5x16', 'NYY 4x16', 'NHXMH 3x2,5', '2x NYY 4x16', '4x(1x240) XLPE', ''].map(insulationOf),
    ['XLPE', 'XLPE', 'XLPE', 'XLPE', 'R60', 'PVC', 'PVC', 'PVC', 'XLPE', 'PVC']);
});

test('arazide sıra arama: ön sıranın gölgesindeki veri boşluğu sıra kaybettirmez; sıra yerindeki boşluk gizlenmez', () => {
  const D2 = (bosluk) => { // z = 100, [a, b] şeridinde üçgen yok
    const [a, b] = bosluk, P = [], T = [];
    for (const [y0, y1] of [[-5, a], [b, 30]]) { const i = P.length; P.push([-5, y0], [15, y0], [15, y1], [-5, y1]); T.push(i, i + 1, i + 2, i, i + 2, i + 3); }
    return makeTin(P.map((p) => p[0]), P.map((p) => p[1]), P.map(() => 100), T, { org: [0, 0], flag: T.filter((_, i) => i % 3 === 0).map(() => 0) });
  };
  const koy = (bosluk) => layoutTerrain({ boundary: [[0, 0], [10, 0], [10, 20], [0, 20]], module: { length: 2, width: 1, Pmax_W: 400 }, orient: 'portrait', nCols: 10, nRows: 2, gapX: 0, gapY: 0, tableGap: 0, tilt: 25, azimuth: 180, northDeg: 90, lat: 39,
    from: 10, to: 14, setback: 0, minAisle: 0.6, pitchMode: 'shade', align: 'start', optimize: false, fillPartial: false }, D2(bosluk),
  { follow: 'row', tauMax: 30, guMax: 50, gvMax: 50, cMin: 0.5, footF: 0.6, footR: 2.6, legMin: 0.2, legMax: 6, cont: true, stepMax: 2, kinkMax: 20 }, { zErr: 0.02, state: true, supportSpacing: 2.5 });
  // elle: masa derinliği 4·cos 25° = 3,625 m; ilk aranan yer 3,625 + 0,6 = 4,225 m, gölgesiz adım ≈ 7,38 m → sıralar 0 / 7,38 / 14,76 (14,76 + 3,63 = 18,4 ≤ 20)
  const L = koy([4.4, 5.1]); assert.equal(L.tables?.length, 3, JSON.stringify([L.error, L.notes]));
  assert.deepEqual(L.terrain.holes.ground, 0); yakin(L.rows[1].v0, 7.38, 0.05); yakin(L.rows[2].v0, 14.76, 0.1);
  // boşluk ikinci sıranın yerinde: sıra boşluğun arkasına geçer (10,2 m) ama eksik veri yazılır
  const M = koy([8, 10.2]); assert.ok(M.terrain.holes.ground >= 1); assert.ok(M.terrain.state !== true);
  yakin(M.rows[1].v0, 10.2, 0.01); assert.equal(M.rows.length, 2); // 10,2 + 7,38 + 3,63 = 21,2 > 20
  // boşluk [5; 8,1]: sıra yeri 7,38 boşlukta; sonraki sıra hemen arkasında 8,1 m'de, üçüncüsü 8,1 + 7,38 = 15,48 m'de (15,48 + 3,63 = 19,1 ≤ 20).
  // İlk onarım boşluktan sonra bir adım daha atlayıp 14,76 m'ye geçiyordu: önceki sürümden bile az sıra
  const K = koy([5, 8.1]); assert.equal(K.rows.length, 3, JSON.stringify(K.rows.map((r) => r.v0))); yakin(K.rows[1].v0, 8.1, 0.01); yakin(K.rows[2].v0, 15.48, 0.1);
  assert.equal(K.terrain.holes.ground, 1, 'aynı boşluk bir kez sayılır'); assert.ok(K.terrain.state !== true);
});

test('düz GES verimi: sıra gölgesi yokken gölgeli ışınım gölgesize eşittir (Perez: çevre güneş payı gök toplamından büyük)', () => {
  // elle (355. gün, h = 5°, A = 105°, DNI 100, DHI 300): beam 18,796 + gök 802,089 + zemin 2,892 = 823,777 W/m²; gök kalanı 802,089 − 906,231 = −104,142 atılırsa 927,919 çıkardı
  const ghi = 300 + 100 * Math.sin((5 * Math.PI) / 180), x = totalIrradiance({ tilt: 25, surfAz: 180, zenith: 85, elevation: 5, azimuth: 105, ghi, dni: 100, dhi: 300, doy: 355, albedo: 0.2, model: 'perez', svf: 1 });
  yakin(x.poa_global, 823.777, 0.05); yakin(x.poa_direct + x.poa_sky_diffuse + x.poa_ground_diffuse, 823.777, 0.05); assert.ok(x.poa_circumsolar > x.poa_sky_diffuse);
  // iklim dizisi: güneşin alçak olduğu tek saat; konum aynı durumu kursun diye aranır
  const n = 8760, bos = () => new Float64Array(n), w = { source: 'csv', meta: { lat: 25, lon: 30, tz: 2, elev: 0, name: 'Kurgusal' }, n, stepMin: 60, stamp: 'start', t: bos(), ghi: bos(), dni: bos(), dhi: bos(), tAir: bos().fill(20), ws: bos().fill(2) };
  let k = 0;
  for (let i = 0; i < n; i++) {
    w.t[i] = Date.UTC(2023, 0, 1) - 2 * 3600000 + (i + 0.5) * 3600000;
    const s = sunPosition(w.t[i], 25, 30); if (!(s.zenith > 82 && s.zenith < 87)) continue;
    const g = 300 + 100 * Math.cos((s.zenith * Math.PI) / 180), y = totalIrradiance({ tilt: 25, surfAz: 180, zenith: s.zenith, elevation: s.elevation, azimuth: s.azimuth, ghi: g, dni: 100, dhi: 300, doy: 1 + Math.floor((w.t[i] - Date.UTC(2023, 0, 1)) / 864e5), albedo: 0.2, model: 'perez', svf: 1 });
    if (y.poa_circumsolar > y.poa_sky_diffuse + 20) { w.ghi[i] = g; w.dni[i] = 100; w.dhi[i] = 300; k++; }
  }
  assert.ok(k > 0, 'örnek bu durumu kurar');
  const r = runYield(w, { module: { Pmax_W: 400, Isc_A: 10.5, Voc_V: 49.5, Imp_A: 9.9, Vmp_V: 40.4, alphaIsc_pct: 0.05, betaVoc_pct: -0.28, cellsSeries: 72, gammaPmp_pct: -0.35 },
    inverter: { Pac_nom_W: 50000, Pac_max_W: 50000, Pdc_max_W: 60000, Vmppt_min_V: 500, Vmppt_max_V: 850, nMppt: 2, effCurve: [[2500, 94], [50000, 98]] }, config: { mppts: [{ ns: 16, np: 6 }], nInv: 1 } },
  { plane: { tilt: 25, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'none' }, losses: { shading: null } });
  const g = r.waterfall.find((q) => q.key === 'shadeIrr'); assert.ok(r.waterfall[0].kWh > 0);
  yakin(g.loss, 0, 1e-9);
});
