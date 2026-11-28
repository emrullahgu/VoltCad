import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLdt, parseIes, parsePhotometry, intensity, luminousFlux, pointIlluminance, luminairesFromInserts, foldC, cAngleOf } from '../src/photometry.js';
import { ldtText, iesText, G19, C24 } from './photometry-fixtures.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { rectParams, createRectArray } from '../src/arrays.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);

// ---------------- EULUMDAT ----------------

test('LDT Isym=1: 100 cd/klm × 10 000 lm = izotrop 1000 cd; dik altında h=2 m → E = 1000/2² = 250 lx', () => {
  const ph = parseLdt(ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map(() => 100)], flux: 10000 }), 'izo.ldt');
  assert.equal(ph.format, 'EULUMDAT');
  assert.equal(ph.sym, 'rot');
  assert.equal(ph.phiLamp, 10000);
  assert.equal(ph.info.LORL, 80);
  assert.equal(ph.info.lumName, 'TEST ARMATUR');
  near(intensity(ph, 0, 0), 1000);
  near(intensity(ph, 123, 37), 1000);
  const E = pointIlluminance(0, 0, [{ x: 0, y: 0, a0: 0, s: 1 }], ph, { h: 2 });
  near(E, 250);
  // MF = 0,8 → 200 lx
  near(pointIlluminance(0, 0, [{ x: 0, y: 0, a0: 0, s: 1 }], ph, { h: 2, MF: 0.8 }), 200);
});

test('ofsette E = I·cos³γ/h²: izotrop 1000 cd, h = 2 m, d = 2 m → γ = 45°, E = 1000·0,353553/4 = 88,388 lx', () => {
  const ph = parseLdt(ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map(() => 100)], flux: 10000 }));
  // çizim birimi mm: 2000 mm = 2 m
  const r = pointIlluminance(2000, 0, [{ x: 0, y: 0, a0: 0, s: 1 }], ph, { h: 2, toM: 0.001, detail: true });
  near(r.parts[0].gamma, 45, 1e-9);
  near(r.parts[0].d, 2, 1e-12);
  near(r.E, 88.38834764831846, 1e-9);
  // iki armatür: katkılar toplanır (dik altı 250 + 2 m ofset 88,388)
  near(pointIlluminance(0, 0, [{ x: 0, y: 0, a0: 0, s: 1 }, { x: 2000, y: 0, a0: 0, s: 1 }], ph, { h: 2, toM: 0.001 }), 250 + 88.38834764831846, 1e-9);
});

test('LDT çevirme katsayısı ve lamba akısı ölçeği', () => {
  const ph = parseLdt(ldtText({ Isym: 1, Mc: 1, Dc: 0, cAngles: [0], gAngles: G19, planes: [G19.map(() => 50)], flux: 2000, cfli: 2 }));
  near(intensity(ph, 0, 10), 50 * 2 * 2); // 50 cd/klm · 2 klm · 2
  // kullanıcı akısı 4000 lm → fluxScale = 2
  near(pointIlluminance(0, 0, [{ x: 0, y: 0, a0: 0, s: 1 }], ph, { h: 1, fluxScale: 2 }), 400);
});

test('LDT γ yönünde doğrusal enterpolasyon', () => {
  // I(γ) = 1000 − 10·γ  [cd/klm], Φ = 1000 lm → cd = 1000 − 10γ (γ ≤ 90), γ > 90: 0 girilmiş
  const v = G19.map((g) => (g <= 90 ? 1000 - 10 * g : 0));
  const ph = parseLdt(ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [v] }));
  near(intensity(ph, 0, 25), 750);
  near(intensity(ph, 0, 0), 1000);
  near(intensity(ph, 0, 95), 50); // 90°: 100, 100°: 0 → 50
  near(intensity(ph, 0, 150), 0);
});

test('LDT Isym=4 (çeyrek simetri): C0=100, C90=200 cd/klm → I(45)=150, I(135)=150, I(180)=100, I(270)=200', () => {
  const ph = parseLdt(ldtText({ Isym: 4, Mc: 4, Dc: 90, cAngles: [0, 90, 180, 270], gAngles: G19, planes: [G19.map(() => 100), G19.map(() => 200)] }));
  assert.equal(ph.sym, 'quad');
  assert.equal(ph.planes.length, 2);
  near(intensity(ph, 0, 30), 100); near(intensity(ph, 90, 30), 200);
  near(intensity(ph, 45, 30), 150); near(intensity(ph, 135, 30), 150);
  near(intensity(ph, 180, 30), 100); near(intensity(ph, 270, 30), 200); near(intensity(ph, 315, 30), 150);
});

test('LDT Isym=2 (C0–C180): C0=100, C90=200, C180=300 → I(270)=200, I(315)=150, I(225)=250', () => {
  const ph = parseLdt(ldtText({ Isym: 2, Mc: 4, Dc: 90, cAngles: [0, 90, 180, 270], gAngles: G19, planes: [100, 200, 300].map((k) => G19.map(() => k)) }));
  assert.equal(ph.sym, 'c0');
  near(intensity(ph, 270, 5), 200); near(intensity(ph, 315, 5), 150); near(intensity(ph, 225, 5), 250); near(intensity(ph, 135, 5), 250);
});

test('LDT Isym=3 (C90–C270): veri C270, C0, C90 sırasıyla (Mc1 = 3·Mc/4+1) — I(180)=I(0), I(225)=I(315)', () => {
  // Mc = 4: Mc1 = 4 (C270), Mc2 = 6 → C angles index 4,5,6 → 270, 0, 90
  const ph = parseLdt(ldtText({ Isym: 3, Mc: 4, Dc: 90, cAngles: [0, 90, 180, 270], gAngles: G19, planes: [300, 100, 200].map((k) => G19.map(() => k)) }));
  assert.equal(ph.sym, 'c90');
  near(intensity(ph, 270, 5), 300); near(intensity(ph, 0, 5), 100); near(intensity(ph, 90, 5), 200);
  near(intensity(ph, 180, 5), 100); // ayna: 180 ↔ 0
  near(intensity(ph, 135, 5), 150); // ayna: 135 ↔ 45 → (100+200)/2
  near(intensity(ph, 225, 5), 200); // ayna: 225 ↔ 315 → (300+100)/2
});

test('LDT Isym=0: C ve γ\'da çift doğrusal enterpolasyon (bilineer fonksiyonda kesin) ve 360° kapanışı', () => {
  // cd/klm = 100 + C + 2γ + 0,01·C·γ  (C ∈ {0,90,180,270}, γ ∈ 0…180)
  const C4 = [0, 90, 180, 270];
  const f = (C, g) => 100 + C + 2 * g + 0.01 * C * g;
  const ph = parseLdt(ldtText({ Isym: 0, Mc: 4, Dc: 90, cAngles: C4, gAngles: G19, planes: C4.map((C) => G19.map((g) => f(C, g))) }));
  assert.equal(ph.sym, 'none');
  near(intensity(ph, 45, 25), f(45, 25), 1e-9);
  near(intensity(ph, 200, 33), f(200, 33), 1e-9);
  // 270…360 arası: C270 ile C0 (=360) düzlemleri arasında; γ=0'da 370·(1−t) + 100·t, t = (315−270)/90 = 0,5 → 235
  near(intensity(ph, 315, 0), 235, 1e-9);
});

test('LDT hata denetimi: geçersiz Isym ve eksik veri', () => {
  const ok = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map(() => 100)] });
  assert.throws(() => parseLdt(ok.replace(/^(.*\r\n.*\r\n)1\r\n/, '$15\r\n')), /Isym 0–4/);
  const lines = ok.trim().split('\r\n');
  assert.throws(() => parseLdt(lines.slice(0, -5).join('\r\n')), /veri eksik/);
  // Isym=4 için Mc 4'e bölünmeli
  assert.throws(() => parseLdt(ldtText({ Isym: 4, Mc: 6, Dc: 60, cAngles: [0, 60, 120, 180, 240, 300], gAngles: G19, planes: [G19.map(() => 1)] })), /Mc=6 uygun değil/);
});

test('LDT birden çok lamba seti: 1. set kullanılır, uyarı verilir', () => {
  const ph = parseLdt(ldtText({ Isym: 1, Mc: 1, Dc: 0, cAngles: [0], gAngles: G19, planes: [G19.map(() => 100)], sets: [{ flux: 3000 }, { flux: 5000 }] }));
  assert.equal(ph.phiLamp, 3000);
  near(intensity(ph, 0, 0), 300);
  assert.ok(ph.warnings.some((w) => /2 lamba seti/.test(w)));
});

test('izotrop dağılımın akısı Φ = 4π·I = 12 566 lm (sayısal integral)', () => {
  const ph = parseLdt(ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map(() => 100)], flux: 10000 }));
  near(luminousFlux(ph), 4 * Math.PI * 1000, 4 * Math.PI * 1000 * 1e-6);
});

// ---------------- IES LM-63 ----------------

test('IES: TILT=NONE, tip C, çarpan, lamba akısı, dönel simetri (tek yatay açı)', () => {
  // değerler 500/400/0 × çarpan 2 → 1000/800/0 cd
  const ph = parseIes(iesText({ mult: 2, lm: 1200, v: [0, 45, 90], hz: [0], cd: [[500, 400, 0]] }), 'a.ies');
  assert.equal(ph.format, 'IES');
  assert.equal(ph.sym, 'rot');
  assert.equal(ph.phiLamp, 1200);
  assert.equal(ph.info.lumName, 'TEST IES ek satır');
  near(intensity(ph, 77, 0), 1000); near(intensity(ph, 0, 45), 800); near(intensity(ph, 0, 22.5), 900); near(intensity(ph, 0, 90), 0);
  near(intensity(ph, 0, 120), 0); // ölçülen aralık dışı
  // γ = 22,5°: d = h·tan 22,5° → E = 900·cos³(22,5°)/2² = 177,431 lx
  const d = 2 * Math.tan((22.5 * Math.PI) / 180);
  near(pointIlluminance(d, 0, [{ x: 0, y: 0, a0: 0, s: 1 }], ph, { h: 2 }), 177.43061418181594, 1e-9);
});

test('IES: balast faktörü çarpan olarak uygulanır; lamba başına −1 → mutlak fotometri', () => {
  const ph = parseIes(iesText({ lm: -1, bf: 0.9, v: [0, 90], hz: [0], cd: [[1000, 0]] }));
  assert.equal(ph.absolute, true);
  assert.equal(ph.phiLamp, null);
  near(intensity(ph, 0, 0), 900);
});

test('IES 2. alan sürüme göre: 1986/1991/1995 balast-lamba faktörü uygulanır; 2002 "gelecek kullanım" ve 2019 "dosya üretim türü" uygulanmaz', () => {
  const base = { v: [0, 90], hz: [0], cd: [[1000, 0]] };
  // LM-63-2019: 1.10000 bir koddur (çarpan değil) → I = 1000 cd (1100 değil)
  const y19 = parseIes(iesText({ ...base, header: 'IES:LM-63-2019', second: '1.10000' }));
  near(intensity(y19, 0, 0), 1000);
  assert.equal(y19.info.year, 2019);
  near(y19.info.fileGenType, 1.1);
  assert.equal(y19.warnings.length, 0);
  // LM-63-2002: alan 1 olmalı; farklıysa uygulanmaz, uyarı verilir
  const y02 = parseIes(iesText({ ...base, second: '0.9' }));
  near(intensity(y02, 0, 0), 1000);
  assert.ok(y02.warnings.some((w) => /gelecek kullanım/.test(w)));
  assert.equal(y02.info.fileGenType, null);
  // LM-63-1995 ve 1991: balast-lamba fotometrik faktörü × balast faktörü
  near(intensity(parseIes(iesText({ ...base, header: 'IESNA:LM-63-1995', second: '0.95', bf: 0.9 })), 0, 0), 1000 * 0.95 * 0.9);
  const y91 = parseIes(iesText({ ...base, header: 'IESNA91', second: '0.95' }));
  assert.equal(y91.info.year, 1991);
  near(intensity(y91, 0, 0), 950);
  // başlıksız (LM-63-1986)
  const y86 = parseIes(iesText({ ...base, second: '0.5' }).split('\n').slice(1).join('\n'), 'eski.ies');
  assert.equal(y86.info.year, 1986);
  near(intensity(y86, 0, 0), 500);
});

test('IES yatay açı simetrileri: 0–90 çeyrek, 0–180 C0–C180, 90–270 C90–C270, 0–360 simetri yok', () => {
  const v = [0, 90];
  const quad = parseIes(iesText({ v, hz: [0, 90], cd: [[100, 0], [200, 0]] }));
  assert.equal(quad.sym, 'quad'); near(intensity(quad, 225, 0), 150); near(intensity(quad, 270, 0), 200);
  const bil = parseIes(iesText({ v, hz: [0, 90, 180], cd: [[100, 0], [200, 0], [300, 0]] }));
  assert.equal(bil.sym, 'c0'); near(intensity(bil, 270, 0), 200); near(intensity(bil, 315, 0), 150);
  const c90 = parseIes(iesText({ v, hz: [90, 180, 270], cd: [[200, 0], [100, 0], [300, 0]] }));
  assert.equal(c90.sym, 'c90'); near(intensity(c90, 0, 0), 100); near(intensity(c90, 45, 0), 150); near(intensity(c90, 315, 0), 200);
  const none = parseIes(iesText({ v, hz: [0, 90, 180, 270, 360], cd: [[100, 0], [200, 0], [300, 0], [400, 0], [100, 0]] }));
  assert.equal(none.sym, 'none'); near(intensity(none, 315, 0), 250); near(intensity(none, 359.999999, 0), 100, 1e-4);
});

test('IES hata denetimi: TILT=INCLUDE ve tip B reddedilir', () => {
  assert.throws(() => parseIes(iesText({ tilt: 'INCLUDE', v: [0, 90], hz: [0], cd: [[1, 0]] })), /TILT=NONE/);
  assert.throws(() => parseIes(iesText({ ptype: 2, v: [0, 90], hz: [0], cd: [[1, 0]] })), /tip C/);
  assert.throws(() => parseIes('IESNA:LM-63-2002\n[TEST] x\n'), /TILT/);
});

test('biçim algılama: parsePhotometry içerikten IES / LDT seçer', () => {
  assert.equal(parsePhotometry(iesText({ v: [0, 90], hz: [0], cd: [[1, 0]] }), 'x.txt').format, 'IES');
  assert.equal(parsePhotometry('﻿' + iesText({ v: [0, 90], hz: [0], cd: [[1, 0]] })).info.version, 'IESNA:LM-63-2002'); // UTF-8 BOM
  assert.equal(parsePhotometry(ldtText({ Isym: 1, Mc: 1, Dc: 0, cAngles: [0], gAngles: G19, planes: [G19.map(() => 1)] }), 'x.ldt').format, 'EULUMDAT');
});

// ---------------- Konum / C açısı ----------------

test('C katlama: c90 bölgesi [-90, 90], quad [0, 90]', () => {
  assert.equal(foldC('c90', 180), 0); assert.equal(foldC('c90', 270), -90); assert.equal(foldC('c90', 225), -45);
  assert.equal(foldC('quad', 300), 60); assert.equal(foldC('c0', 300), 60); assert.equal(foldC('none', -30), 330);
});

test('armatür eklemesi: dönüş C0 yönüdür, aynalama C yönünü çevirir, dizili ekleme çoğaltılır', () => {
  const [a] = luminairesFromInserts([{ type: 'INSERT', insertionPoint: { x: 10, y: 20 }, rotation: Math.PI / 2, xScale: 1, yScale: 1 }]);
  near(cAngleOf(a, 0, 5), 0, 1e-9); // +Y yönü = C0
  near(cAngleOf(a, -5, 0), 90, 1e-9); // C saat yönü tersine artar
  const [m] = luminairesFromInserts([{ type: 'INSERT', insertionPoint: { x: 0, y: 0 }, rotation: 0, xScale: -1, yScale: 1 }]);
  near(cAngleOf(m, -1, 0), 0, 1e-9); // aynalı: yerel +X dünya −X
  near(cAngleOf(m, 0, 1), 90, 1e-9); // yerel +Y = dünya +Y → C90
  near(cAngleOf(m, -1, 1), 45, 1e-9); // dünya 135°: C, dünyada saat yönünde artar (180° → 90°)
  near(cAngleOf(m, 0, -1), 270, 1e-9);
  const [o] = luminairesFromInserts([{ type: 'INSERT', insertionPoint: { x: 0, y: 0 }, rotation: 0, xScale: 1, yScale: 1 }], 90);
  near(cAngleOf(o, 0, 1), 0, 1e-9); // C0 ofseti 90°
  const arr = luminairesFromInserts([{ type: 'INSERT', insertionPoint: { x: 0, y: 0 }, rotation: Math.PI / 2, xScale: 1, yScale: 1, columnCount: 3, rowCount: 2, columnSpacing: 100, rowSpacing: 50 }]);
  assert.equal(arr.length, 6);
  // 2. sütun (c=1), 2. satır (r=1): yerel (100, 50) → 90° döndürülmüş (−50, 100)
  assert.ok(arr.some((p) => Math.abs(p.x + 50) < 1e-9 && Math.abs(p.y - 100) < 1e-9));
});

test('asimetrik armatür: döndürülmüş eklemede noktaya C0 düzleminden bakılır', () => {
  const v = [0, 90];
  const ph = parseIes(iesText({ v, hz: [0, 90, 180, 270, 360], cd: [[1000, 0], [0, 0], [0, 0], [0, 0], [1000, 0]] }));
  const lums = luminairesFromInserts([{ type: 'INSERT', insertionPoint: { x: 0, y: 0 }, rotation: Math.PI / 2, xScale: 1, yScale: 1 }]);
  // nokta +Y yönünde 1 m: C = 0, γ = 45° → I = (1000 + (0−1000)·0,5) = 500 cd; E = 500·cos³45°/1 = 176,777 lx
  near(pointIlluminance(0, 1, lums, ph, { h: 1 }), 500 * Math.SQRT1_2 ** 3, 1e-9);
  // −Y yönünde (C = 180) ışık yok
  near(pointIlluminance(0, -1, lums, ph, { h: 1 }), 0, 1e-12);
});

test('iç içe bloklar: kap blok (baz noktası, dönüş, ölçek) açılır; OCS Z = −1 eklemede konum ve C yönü çevrilir', () => {
  const blocks = new Map([['GRP', { name: 'GRP', basePoint: { x: 100, y: 50, z: 0 }, entities: [
    { type: 'INSERT', name: 'L', insertionPoint: { x: 100, y: 50 }, rotation: 0, xScale: 1, yScale: 1 },
    { type: 'INSERT', name: 'L', insertionPoint: { x: 300, y: 50 }, rotation: 0, xScale: 1, yScale: 1 },
    { type: 'INSERT', name: 'PRIZ', insertionPoint: { x: 0, y: 0 }, rotation: 0, xScale: 1, yScale: 1 },
  ] }]]);
  const classify = (e) => (e.name === 'GRP' ? 'container' : e.name === 'L' ? 'leaf' : null);
  const out = luminairesFromInserts([{ type: 'INSERT', name: 'GRP', insertionPoint: { x: 1000, y: 1000 }, rotation: Math.PI / 2, xScale: 2, yScale: 2 }], 0, { blocks, classify });
  assert.equal(out.length, 2, 'PRIZ armatür değil');
  near(out[0].x, 1000, 1e-9); near(out[0].y, 1000, 1e-9);
  near(out[1].x, 1000, 1e-9); near(out[1].y, 1400, 1e-9); // R90·2·(200, 0) = (0, 400)
  for (const l of out) { near(l.a0, Math.PI / 2, 1e-12); assert.equal(l.s, 1); assert.equal(l.name, 'L'); }
  // blok tanımı yoksa kap atlanır
  assert.equal(luminairesFromInserts([{ type: 'INSERT', name: 'YOK', insertionPoint: { x: 0, y: 0 } }], 0, { blocks, classify: () => 'container' }).length, 0);
  // OCS Z = −1: dünya x = −OCS x, C0 yönü π − dönüş, C dünyada saat yönünde artar
  const [f] = luminairesFromInserts([{ type: 'INSERT', name: 'L', insertionPoint: { x: 1000, y: 200 }, rotation: 0, xScale: 1, yScale: 1, extrusionDirection: { x: 0, y: 0, z: -1 } }]);
  near(f.x, -1000, 1e-12); near(f.y, 200, 1e-12);
  assert.equal(f.s, -1);
  near(cAngleOf(f, -1, 0), 0, 1e-9); // yerel +X dünya −X
  near(cAngleOf(f, 0, 1), 90, 1e-9); // yerel +Y dünya +Y
});

test('ilişkili dizi (VC_ARRAY_n) içindeki armatürler, ilişkisiz dizinin kopyalarıyla aynı konum ve C0 yönünü verir', () => {
  const D = Math.PI / 180;
  const mk = () => {
    const d = new CadDocument();
    ensureSymbolBlock(d, 'VC_ARMATUR_LINEER');
    const ids = d.addEntities('kaynak', [
      { type: 'INSERT', layer: 'E-AYDINLATMA', name: 'VC_ARMATUR_LINEER', insertionPoint: { x: 1000, y: 2000, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 20 * D, columnCount: 1, rowCount: 1, extrusionDirection: { x: 0, y: 0, z: 1 } },
      { type: 'INSERT', layer: 'E-AYDINLATMA', name: 'VC_ARMATUR_LINEER', insertionPoint: { x: 1700, y: 2600, z: 0 }, xScale: -600, yScale: 600, zScale: 600, rotation: 0, columnCount: 1, rowCount: 1, extrusionDirection: { x: 0, y: 0, z: 1 } },
    ]);
    return { d, ids };
  };
  const p = rectParams({ rows: 2, cols: 3, rowSpacing: 2500, colSpacing: 3000, angle: 30 * D });
  const a = mk();
  createRectArray(a.d, a.ids, p, { assoc: false });
  const ref = luminairesFromInserts([...a.d.items.values()].map((it) => it.e), 15);
  const b = mk();
  const r = createRectArray(b.d, b.ids, p, { assoc: true });
  assert.equal(b.d.items.size, 1);
  const classify = (e) => (/^VC_ARRAY_\d+$/.test(e.name) ? 'container' : e.name === 'VC_ARMATUR_LINEER' ? 'leaf' : null);
  // dizi eklemesi tek armatür sayılmamalı: içi açılınca 2 kaynak × 6 öğe
  const got = luminairesFromInserts([b.d.items.get(r.insertId).e], 15, { blocks: b.d.blocks, classify });
  assert.equal(got.length, 12); assert.equal(ref.length, 12);
  const key = (l) => `${l.x.toFixed(6)},${l.y.toFixed(6)},${(((l.a0 % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)).toFixed(9)},${l.s}`;
  assert.deepEqual(got.map(key).sort(), ref.map(key).sort());
  assert.equal(got.filter((l) => l.s === -1).length, 6, 'aynalı kaynağın kopyaları aynalı kalır');
});
