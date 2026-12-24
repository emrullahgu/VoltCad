// Pano denetimleri (Dalga 3C "cabcheck"): 2,5B çakışma (kapı arkası derinliği, kapı cihazları), tel güzergâhından kanal
// doluluğu (P5), katalog Pv + cihaz yüksekliğiyle IEC TR 60890 ısıl entegrasyonu (P11/S28) ve "cabcheck" kural paketi.
// Katalog kayıtları KURGUSALDIR (test-…); beklenen değerler yorumlarda elle hesaplanmıştır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCabinet, manualEnclosure, buildLayout, ductGeometry, wireOd, FINDING_CODES, cabinetRulePack, normalizeCabinet } from '../src/cabinet.js';
import {
  CHECK_DEFAULTS, modelFromAnalysis, collisions25d, zSpan, routeDuctFill, wireIntervals, mergeIntervals, odFallback, deviceHeights,
  recordFixedLoss, extraLossRows, heatDensity,
} from '../src/cabinet/checks.js';
import { CABCHECK_CODES, routeFillFindings, cabcheckRulePack, CABCHECK_PACK_ID } from '../src/rules/cabinet.js';
import { panelLosses, thermalAnalysis, fillDefaults, airRiseAt, deviceAmbient, iec60890 } from '../src/thermal.js';
import { cabinetModel, routeAll } from '../src/cabinet/vwire.js';
import { examplePanel, computePanel } from '../src/panel.js';
import { validatePack } from '../src/rules.js';

const near = (a, b, tol = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);

// ---------------------------------------------------------------- 2,5B çakışma

test('kapı arkası derinliğini aşan cihaz: 2,5B KAPI sonucu, bulgu tek PANO.DERINLIK içinde (elle 600×800×250, 210 mm derin ek cihaz)', () => {
  const pn = examplePanel();
  const res = computePanel(pn);
  // z_kapı = 250 − 20 = 230 mm; ek cihaz önü = 7,5 (ray) + 210 = 217,5; boşluk 12,5 < 25 → kapı çakışması
  const cab = { mode: 'manual', enclosure: { W: 600, H: 800, D: 250 }, extra: [{ name: 'Derin cihaz', tag: '-K9', W: 70, H: 90, D: 210 }] };
  const A = analyzeCabinet({ pn, res, cab });
  const door = A.clashes25.filter((c) => c.code === 'PANO.CAKISMA' && c.kind === 'KAPI');
  assert.equal(door.length, 1);
  assert.equal(door[0].a, 'e:0:0');
  near(door[0].data.front, 217.5); near(door[0].data.door, 230); near(door[0].data.need, 25);
  assert.match(door[0].msg, /-K9/);
  // derinlik de yetersiz (20 + 217,5 + 25 = 262,5 > 250): aynı neden tek PANO.DERINLIK bulgusunda, KAPI yinelenmez
  assert.ok(!A.findings.some((f) => f.code === 'PANO.CAKISMA' && f.data?.kind === 'KAPI'));
  const dep = A.findings.filter((f) => f.code === 'PANO.DERINLIK');
  assert.equal(dep.length, 1); assert.equal(dep[0].severity, 'error');
  assert.deepEqual(dep[0].data.keys, ['e:0:0']); assert.match(dep[0].message, /-K9/);
  // diğer (70 mm) cihazlar: 77,5 + 25 ≤ 230 → bulgu yok; bulgu kuralı "cabinet" paketinde (kod yinelenmez)
  assert.ok(FINDING_CODES['PANO.CAKISMA']);
  assert.ok(A.clashes25.every((c) => c.a === 'e:0:0'));
  // aynı cihaz 150 mm: 157,5 + 25 = 182,5 ≤ 230 → yok
  const B = analyzeCabinet({ pn, res, cab: { ...cab, extra: [{ ...cab.extra[0], D: 150 }] } });
  assert.ok(!B.findings.some((f) => f.code === 'PANO.CAKISMA' || f.code === 'PANO.DERINLIK'));
  // kural paketi üzerinden de görünür
  const pack = cabinetRulePack(() => ({ cab }));
  const rule = pack.rules.find((r) => r.code === 'PANO.DERINLIK');
  const out = rule.check({ pn, res });
  assert.ok(Array.isArray(out) && out.some((x) => /kapı arkasına/.test(x.message)));
});

test('collisions25d: kapı kapanmaz, kanal kapıya değer, kapı cihazı ↔ plaka cihazı, ön montaj açıklığı', () => {
  const M = {
    enc: { W: 600, H: 800, D: 120 }, plate: { W: 530, H: 730, x0: 35, y0: 35 }, zDoor: 100, plateOffset: 20, railH: 7.5, doorGap: 25, doorDevGap: 10,
    devices: [
      { key: 'a', tag: '-A', x: 100, y: 300, w: 50, h: 90, d: 100, mount: 'rail', clearance: {} }, // önü 107,5 > 100 → kapanmaz
      { key: 'b', tag: '-B', x: 200, y: 300, w: 50, h: 90, d: 60, mount: 'rail', clearance: {} }, // 67,5 + 25 = 92,5 ≤ 100
      { key: 'c', tag: '-C', x: 300, y: 300, w: 50, h: 90, d: 60, mount: 'rail', clearance: { f: 40 } }, // 67,5 + 40 > 100
      { key: 'p', tag: '-P', x: 400, y: 300, w: 50, h: 90, d: 60, mount: 'plate', clearance: {} }, // plaka cihazı: önü 60
    ],
    ducts: [{ id: 'V1', orient: 'v', x: 10, y: 10, w: 60, h: 700, depth: 110 }, { id: 'H1', orient: 'h', x: 70, y: 400, w: 390, h: 40, depth: 60 }],
    door: [
      { key: 'k:0', tag: '-P1', x: 200, y: 300, w: 48, h: 48, d: 40, fx: 235, fy: 335 }, // arka 60 < B önü 67,5 → çakışma
      { key: 'k:1', tag: '-P2', x: 400, y: 300, w: 48, h: 48, d: 35, fx: 435, fy: 335 }, // arka 65; P önü 60 → boşluk 5 < 10 → açıklık
      { key: 'k:2', tag: '-P3', x: 560, y: 760, w: 48, h: 48, d: 20, fx: 595, fy: 795 }, // ön yüz dışı
    ],
  };
  const C = collisions25d(M);
  const by = (k, a) => C.filter((c) => c.kind === k && c.a === a);
  assert.equal(by('KAPI', 'a').length, 1); assert.match(by('KAPI', 'a')[0].msg, /kapanmaz/);
  assert.equal(by('KAPI', 'b').length, 0);
  assert.equal(by('KAPI', 'c').length, 1); near(by('KAPI', 'c')[0].data.need, 40);
  assert.equal(by('KAPI', 'p').length, 0);
  assert.equal(by('KAPIKANAL', 'V1').length, 1); assert.equal(by('KAPIKANAL', 'H1').length, 0);
  const k0 = by('KAPICIHAZ', 'k:0');
  assert.equal(k0.length, 1); assert.equal(k0[0].b, 'b'); assert.equal(k0[0].code, 'PANO.CAKISMA'); near(k0[0].data.gap, -7.5);
  const k1 = by('KAPICIHAZ', 'k:1');
  assert.equal(k1.length, 1); assert.equal(k1[0].code, 'PANO.ACIKLIK'); near(k1[0].data.gap, 5);
  assert.equal(by('KAPIDISI', 'k:2').length, 1);
  assert.deepEqual(zSpan({ mount: 'rail', d: 70 }), [7.5, 77.5]);
  assert.deepEqual(zSpan({ mount: 'plate', d: 70 }), [0, 70]);
  assert.equal(CHECK_DEFAULTS.doorGap, 25);
});

test('modelFromAnalysis: kapı cihazı ön görünüş → plaka koordinatı; durum normalleştirme (door dizisi)', () => {
  const pn = examplePanel();
  const res = computePanel(pn);
  const cab = { mode: 'manual', enclosure: { W: 600, H: 800, D: 250 }, door: [{ tag: '-P1', name: 'Voltmetre', x: 300, y: 600, W: 72, H: 72, D: 60 }] };
  const A = analyzeCabinet({ pn, res, cab });
  const M = modelFromAnalysis(A);
  assert.equal(M.zDoor, 230);
  assert.deepEqual([M.door[0].x, M.door[0].y, M.door[0].w, M.door[0].d], [265, 565, 72, 60]);
  assert.equal(M.devices.length, A.pack.placed.length);
  assert.ok(M.ducts.length >= 3 && M.ducts.every((d) => d.depth > 0));
  assert.deepEqual(normalizeCabinet({}).door, []);
  const n = normalizeCabinet({ door: [{ tag: '-P1' }] });
  assert.equal(n.door.length, 1);
});

// ---------------------------------------------------------------- tel güzergâhından kanal doluluğu

test('kanal doluluğu: %60 dolu kanal (sınır %50) uyarı üretir; en dolu kesit esas alınır', () => {
  const L = buildLayout(manualEnclosure({ W: 600, H: 800, D: 250 }), {});
  const ducts = ductGeometry(L); // H1: x 70…460, eksen y = 530, A_iç = (40 − 4)·(60 − 4) = 2016 mm²
  const H1 = ducts.find((d) => d.id === 'H1');
  assert.equal(H1.area, 2016);
  // 10 mm² tel: d = 6,4 mm (tipik tablo) → π·6,4²/4 = 32,170 mm²; 38 tel → 1222,5 mm² → %60,6
  const mk = (i, x0, x1) => ({ key: `w${i}`, cs: 10, kind: 'kanal', ducts: ['H1'], path: [[x0, 560], [x0, 530], [x1, 530], [x1, 500]] });
  const wires = Array.from({ length: 38 }, (_, i) => mk(i, 100, 400));
  const rows = routeDuctFill(ducts, wires, { limit: 0.5, odOf: (S) => wireOd(S) });
  const r = rows.find((x) => x.id === 'H1');
  near(r.fill, 38 * Math.PI * 6.4 * 6.4 / 4 / 2016, 1e-3);
  near(r.fill, 0.606, 0.002);
  assert.equal(r.status, 'over'); assert.equal(r.n, 38); assert.equal(r.limit, 0.5);
  for (const x of rows.filter((x) => x.id !== 'H1')) { assert.equal(x.fill, 0); assert.equal(x.status, 'ok'); }
  const F = routeFillFindings('ANA', rows);
  assert.equal(F.length, 1);
  assert.equal(F[0].code, 'PANO.KANAL.TEL'); assert.equal(F[0].severity, 'warning');
  assert.match(F[0].message, /%60,6 > sınır %50 \(doğrulanmalı\)/);
  // sınır %70 → uyarı yok (%40 üstü bilgi)
  const ok = routeDuctFill(ducts, wires, { limit: 0.7, odOf: (S) => wireOd(S) }).find((x) => x.id === 'H1');
  assert.equal(ok.status, 'info');
  assert.equal(routeFillFindings('ANA', [ok]).length, 0);
  // yarısı sol yarıda, yarısı sağ yarıda: en dolu kesit 19 tel (toplam değil)
  const split = [...Array.from({ length: 19 }, (_, i) => mk(i, 100, 250)), ...Array.from({ length: 19 }, (_, i) => mk(100 + i, 260, 400))];
  const s = routeDuctFill(ducts, split, { limit: 0.5, odOf: (S) => wireOd(S) }).find((x) => x.id === 'H1');
  assert.equal(s.n, 19); near(s.fill, 0.303, 0.002); assert.equal(s.status, 'ok');
  // uç uca değen iki tel aynı kesitte sayılmaz
  const touch = routeDuctFill(ducts, [mk(1, 100, 250), mk(2, 250, 400)], { odOf: (S) => wireOd(S) }).find((x) => x.id === 'H1');
  assert.equal(touch.n, 1);
});

test('wireIntervals / mergeIntervals / yedek çap ve güvenli taraf (yolu bulunamayan tel tüm boyca)', () => {
  const H = { id: 'H', orient: 'h', x: 0, y: 0, w: 100, h: 40, area: 2000 };
  assert.deepEqual(wireIntervals([[10, 50], [10, 20], [-50, 20], [-50, 0]], H), [[0, 10]]); // kanal boyuna kırpılır
  assert.deepEqual(wireIntervals([[10, 30], [90, 30]], H), []); // eksen dışı
  assert.deepEqual(mergeIntervals([[5, 9], [0, 4], [3, 6], [20, 20]]), [[0, 9]]);
  near(odFallback(16), 1.6 * 4 + 1.4);
  const r = routeDuctFill([H], [{ key: 'x', cs: 1.5, ducts: ['H'], path: [[0, 0]] }], { odOf: () => 4 })[0];
  near(r.Awires, Math.round(Math.PI * 4 * 10) / 10, 0.05); assert.equal(r.n, 1);
  // kanal listesinde olmayan tel eksen üstünden geçse de sayılmaz; ray kenarı köprüsü sayılmaz
  assert.equal(routeDuctFill([H], [{ key: 'y', cs: 1.5, ducts: ['Z'], path: [[0, 20], [90, 20]] }, { key: 'j', kind: 'ray', cs: 1.5, path: [[0, 20], [90, 20]] }])[0].n, 0);
  // net kesit bilinmiyorsa denetlenmedi
  assert.equal(routeDuctFill([{ ...H, area: null }], [])[0].status, 'unchecked');
});

test('vwire routeAll telleri ile uçtan uca: güzergâh kanallarının doluluğu > 0, kullanılmayanlar 0', () => {
  const L = buildLayout(manualEnclosure({ W: 600, H: 800, D: 250 }), {});
  // ray 0 üstünde iki cihaz: üst uçlardan H0'a, alt uçlardan H1'e erişir
  const r0 = L.rails[0];
  const placed = [
    { key: '-Q1', tag: '-Q1', x: r0.x0 + 10, y: r0.y - 45, w: 52.5, h: 90, d: 70, mount: 'rail', rail: 0, poles: 3, wires: [] },
    { key: '-K1', tag: '-K1', x: r0.x0 + 300, y: r0.y - 45, w: 45, h: 90, d: 70, mount: 'rail', rail: 0, poles: 3, wires: [] },
  ];
  const M = cabinetModel({ layout: L, pack: { placed } });
  const conns = ['2', '4', '6'].map((p, i) => ({ key: `c${i}`, from: { tag: '-Q1', pin: p }, to: { tag: '-K1', pin: String(+p - 1) }, potType: 'L', cs: 2.5 }));
  const R = routeAll(M, conns, {});
  assert.equal(R.wires.length, 3);
  const rows = routeDuctFill(M.ducts, R.wires, { limit: 0.5, odOf: (S) => wireOd(S) });
  const used = new Set(R.wires.flatMap((w) => w.ducts));
  assert.ok(used.size >= 1);
  for (const d of rows) {
    if (used.has(d.id)) assert.ok(d.fill > 0 && d.n >= 1, d.id);
    else assert.equal(d.fill, 0, d.id);
  }
});

// ---------------------------------------------------------------- ısıl entegrasyon (katalog Pv + cihaz yüksekliği)

// KURGUSAL katalog kayıtları (üretici verisi değildir)
const REC = {
  'test-mcb-a': { id: 'test-mcb-a', kind: 'MCB', losses: { Pv_W_per_pole_at_In: 1.8 }, mech: { module: { count: 1 } } },
  'test-mcb-b': { id: 'test-mcb-b', kind: 'MCB', losses: { table: [[10, 2.2], [16, 2.9], [32, 4.1]] }, mech: { module: { count: 1 } } },
  'test-rcd': { id: 'test-rcd', kind: 'RCD', losses: { Pv_W_per_pole_at_In: 0.9 }, mech: { module: { count: 2 } } },
  'test-main': { id: 'test-main', kind: 'MCB', losses: { Pv_W_per_pole_at_In: 3.3 }, mech: { module: { count: 3 } } },
  'test-psu': { id: 'test-psu', kind: 'OTHER', losses: { P_W: 6 }, mech: { W: 54, H: 90, D: 60, mountOn: ['TH35'] } },
};
const lookup = (id) => REC[id] || null;
function catalogPanel() {
  const pn = examplePanel();
  pn.mainCatalogId = 'test-main';
  pn.circuits[0].catalogId = 'test-mcb-a';
  pn.circuits[0].rcdCatalogId = 'test-rcd';
  pn.circuits[1].catalogId = 'test-mcb-b';
  pn.circuits[2].catalogId = 'test-mcb-a';
  pn.circuits[3].catalogId = 'test-mcb-b';
  return { pn, res: computePanel(pn) };
}

test('ısıl hesapta Pv toplamı katalogdan gelenle aynı (devre + KAK + ana şalter + ek cihaz P_W)', () => {
  const { pn, res } = catalogPanel();
  const st = fillDefaults({ Lw: 0, LwFeed: 0 });
  const extra = extraLossRows([{ name: 'Güç kaynağı', tag: '-G1', catalogId: 'test-psu', qty: 2 }], lookup);
  assert.deepEqual(extra.map((x) => [x.key, x.P]), [['e:0:0', 6], ['e:0:1', 6]]);
  const L = panelLosses(pn, res, st, 65, { lookup, extra });
  // beklenen: P = n·Pv·(Ib/In)² her cihaz için, Pv katalogdan
  let exp = 0;
  for (const c of res.rows) {
    const rec = REC[c.catalogId];
    const In = c.InUsed, I = c.I;
    const pv = rec.losses.table ? rec.losses.table.find(([i]) => In <= i)[1] : rec.losses.Pv_W_per_pole_at_In;
    const three = c.phase === '3F';
    const sep = c.rcd && c.rcdCatalogId;
    const poles = three ? 3 : c.rcd && !sep ? 2 : 1;
    exp += poles * pv * (I / In) ** 2;
    if (sep) exp += 2 * REC[c.rcdCatalogId].losses.Pv_W_per_pole_at_In * (I / In) ** 2;
  }
  exp += L.IL.reduce((a, I) => a + 3.3 * (I / res.main) ** 2, 0); // ana şalter 3K
  exp += 12; // 2 × güç kaynağı P_W
  const got = L.rows.filter((r) => r.kind === 'device' || r.kind === 'catalog').reduce((a, r) => a + r.P, 0);
  near(got, exp, 1e-9, 'Σ Pv');
  near(L.total, exp, 1e-9, 'iletken kaybı kapalıyken toplam');
  for (const r of L.rows.filter((x) => x.kind === 'device')) assert.match(r.PpoleSrc, /^katalog test-/, r.key);
  for (const r of L.rows.filter((x) => x.kind === 'device')) assert.equal(r.PpoleKind, 'catalog', r.key); // dilden bağımsız kod
  assert.ok(L.rows.some((r) => r.key === 'r:1' && r.poles === 2));
  near(L.fixed, 12, 1e-9); // ek cihaz sabit kaybı
  // elle değer katalogdan önce gelir; lookup yoksa eski davranış (IEC 60898-1 tablo)
  st.overrides = { 'c:2': { Ppole: 5 } };
  assert.equal(panelLosses(pn, res, st, 65, { lookup }).rows.find((r) => r.key === 'c:2').PpoleSrc, 'elle');
  assert.equal(panelLosses(pn, res, st, 65, { lookup }).rows.find((r) => r.key === 'c:2').PpoleKind, 'manual');
  st.overrides = {};
  const old = panelLosses(pn, res, st);
  assert.ok(old.rows.every((r) => r.kind !== 'device' || !/^katalog/.test(r.PpoleSrc)));
  assert.ok(old.rows.every((r) => r.kind !== 'device' || r.PpoleKind === 'table'));
  assert.ok(!old.rows.some((r) => r.key.startsWith('r:')));
  // pano yerleşim analizinde de aynı toplam (thermalAnalysis üzerinden; ek cihaz cab.extra'dan)
  const A = analyzeCabinet({ pn, res, cab: { mode: 'manual', enclosure: { W: 600, H: 800, D: 250 }, extra: [{ name: 'Güç kaynağı', tag: '-G1', catalogId: 'test-psu', qty: 2 }] }, lookup, thermalSt: { Lw: 0, LwFeed: 0 } });
  assert.ok(A.thermal.ok);
  near(A.thermal.losses.total, exp, 1e-9, 'analyzeCabinet');
  near(A.thermal.r.P, exp, 1e-9);
  // ısı yoğunluğu haritası: cihaz kayıpları sıralara dağıtılır; toplam korunur
  assert.ok(A.heat && A.heat.rows.length >= 1);
  near(A.heat.rows.reduce((a, r) => a + r.P, 0) + A.heat.unassigned, exp, 0.2);
  assert.ok(A.heat.rows.some((r) => r.density > 0));
});

test('recordFixedLoss: P_W > n·Pv > tablo üst değeri', () => {
  assert.deepEqual(recordFixedLoss({ losses: { P_W: 4 } }, 3), { P: 4, basis: 'P_W' });
  assert.equal(recordFixedLoss({ losses: { Pv_W_per_pole_at_In: 2 } }, 3).P, 6);
  assert.equal(recordFixedLoss({ losses: { table: [[10, 1], [20, 3]] } }, 2).P, 6);
  assert.equal(recordFixedLoss({ losses: null }), null);
  // elle Pv öğe alanından
  assert.deepEqual(extraLossRows([{ name: 'Fan', Pv: 15 }]).map((x) => [x.P, x.src]), [[15, 'elle']]);
  assert.deepEqual(extraLossRows([{ name: 'Kayıtsız' }]), []);
});

test('cihaz yüksekliği: Δt(h) profili (IEC TR 60890) ve cihaz çevre sıcaklığı; PANO.ISI.CIHAZ bulgusu', () => {
  // büyük pano (Ae > 1,25): 0,5H → Δt0,5, 1,0H → Δt1,0, arası doğrusal; alt yarı Δt0,5 (güvenli taraf)
  const big = { large: true, dt05: 10, dt10: 20 };
  assert.equal(airRiseAt(big, 0.2), 10); assert.equal(airRiseAt(big, 0.75), 15); assert.equal(airRiseAt(big, 1), 20);
  // küçük pano: 0,75H'de üst değere ulaşır
  const small = { large: false, dt05: 10, dt10: 13 };
  near(airRiseAt(small, 0.625), 11.5); assert.equal(airRiseAt(small, 0.9), 13);
  const r = iec60890({ W: 600, H: 800, D: 250, P: 150, arrangement: 'wall', Tlim: 55 });
  const D = deviceAmbient(r, [{ key: 'lo', zTop: 200 }, { key: 'hi', zTop: 780 }], { H: 800, Tlim: 55 });
  near(D[0].T, r.Ta + r.dt05); assert.ok(D[1].T > D[0].T);
  // levelFactor ile tutarlılık: zTop = H → Tdev (seviye 1,0)
  near(deviceAmbient(r, [{ key: 'x', zTop: 800 }], { H: 800 })[0].T, r.T10, 1e-9);
  // thermalAnalysis cihaz listesiyle: seviye 0,5 seçiliyken üst cihaz sınırı aşar → uyarı + cihaz satırı
  const st = fillDefaults({ src: 'manual', Pmanual: 0, W: 600, H: 800, D: 250, level: '0.5' });
  st.Pmanual = 1;
  // Pmanual'ı, 0,5H'de sınırın hemen altında, tepede üstünde kalacak şekilde seç
  const k = iec60890({ ...st, P: 100 });
  const target = (st.Tlim - st.Ta) / (k.dt05 / Math.pow(100, k.x)); // d·k·P^x = Tlim − Ta (0,5H'de tam sınır)
  st.Pmanual = Math.pow(target, 1 / k.x) * 0.97;
  const a = thermalAnalysis(null, null, st, { devices: [{ key: 'alt', tag: '-A', zTop: 300 }, { key: 'ust', tag: '-U', zTop: 790 }] });
  assert.equal(a.r.okDev, true);
  assert.deepEqual(a.devices.map((d) => [d.key, d.ok]), [['alt', true], ['ust', false]]);
  assert.ok(a.warnings.some((w) => /-U/.test(w)));
  // pano yerleşim analizinde: aynı durum PANO.ISI.CIHAZ (cabinet paketi kodu, tanım src/rules/cabinet.js)
  const pn = examplePanel();
  const res = computePanel(pn);
  const A = analyzeCabinet({ pn, res, cab: { mode: 'manual', enclosure: { W: 600, H: 800, D: 250 } }, thermalSt: { src: 'manual', Pmanual: st.Pmanual, level: '0.5' } });
  const hot = A.findings.filter((f) => f.code === 'PANO.ISI.CIHAZ');
  assert.equal(A.thermal.r.okDev, true);
  assert.equal(hot.length, 1);
  assert.equal(hot[0].clause, CABCHECK_CODES['PANO.ISI.CIHAZ'].clause);
  assert.ok(FINDING_CODES['PANO.ISI.CIHAZ']);
  const H = deviceHeights(A);
  assert.equal(H.length, A.pack.placed.length);
  assert.ok(H.every((x) => x.zTop > 0 && x.zTop <= 800));
});

test('heatDensity: sıra başına W/dm², eşleşmeyen kayıplar ayrı', () => {
  const A = { layout: { rails: [{ id: 0, kind: 'rail', x0: 0, x1: 400, h: 100, y: 500 }, { id: 1, kind: 'rail', x0: 0, x1: 400, h: 100, y: 300 }] },
    pack: { placed: [{ key: 'c:1', rail: 0 }, { key: 'c:2', rail: 0 }, { key: 'main', rail: 1 }] } };
  const H = heatDensity(A, [{ key: 'c:1', P: 4 }, { key: 'c:2', P: 6 }, { key: 'main', P: 8 }, { key: 'w:1', P: 3 }, { key: 'c:9', P: 1, off: true }]);
  // sıra alanı 400 × 100 mm = 4 dm²
  assert.deepEqual(H.rows.map((r) => [r.P, r.area, r.density]), [[10, 4, 2.5], [8, 4, 2]]);
  assert.equal(H.unassigned, 3); assert.equal(H.total, 21);
});

// ---------------------------------------------------------------- kural paketi

test('cabcheck kural paketi: geçerli, PANO.KANAL.TEL bulgusu, bağlam önbelleği', () => {
  let calls = 0;
  const pack = cabcheckRulePack(() => { calls++; return [{ panel: 'ANA', fill: [{ id: 'H1', orient: 'h', fill: 0.6, limit: 0.5, n: 38, at: 120, status: 'over' }, { id: 'V1', orient: 'v', fill: 0.1, limit: 0.5, n: 2, status: 'ok' }] }]; });
  assert.equal(pack.id, CABCHECK_PACK_ID);
  assert.deepEqual(validatePack(pack), []);
  const ctx = {};
  const out = pack.rules[0].check(null, ctx);
  assert.equal(out.length, 1);
  assert.match(out[0].message, /^ANA: kanal H1 \(yatay\) doluluğu %60 > sınır %50/);
  assert.equal(out[0].key, 'ANA|H1');
  pack.rules[0].check(null, ctx);
  assert.equal(calls, 1);
  // hata yutulur; ticari marka içermez
  assert.equal(cabcheckRulePack(() => { throw new Error('x'); }).rules[0].check(null, {}), null);
  for (const c of Object.values(CABCHECK_CODES)) assert.ok(!/eplan|siemens|simaris|dialux|relux/i.test(c.clause + c.fix + c.title));
});
