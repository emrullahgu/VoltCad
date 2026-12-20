// LM-63-2019 yazıcı (src/light/ieswrite.js): EULUMDAT → IES → parseIes gidiş-dönüşü (bütün simetri türleri),
// IES → IES, TILT=INCLUDE, lamba seti, ölçek, sayı biçimi, satır uzunluğu, ASCII anahtar değerleri.
// Kabul (plan §3.7 render-photolights): şiddet 1e-6 (I_max'a göre bağıl), akı %0,5 içinde.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIes, parseLdt, luminousFlux, intensity } from '../src/photometry.js';
import { parseIesEx, parsePhotometryEx } from '../src/light/phfile.js';
import { writeIes, ldtToIes, fmtNum, wrapTokens, asciiValue, iesHorizontalAngles, iesFileName, REQUIRED_KEYWORDS, MAX_LINE } from '../src/light/ieswrite.js';
import { ldtText, iesText, G19, C24 } from './photometry-fixtures.js';

const D2R = Math.PI / 180;
/** Asimetrik ama düzgün bir dağılım: I(C, γ) [cd/klm] */
const asym = (C, g) => (g > 90 ? 20 * Math.cos((g - 90) * D2R) * (1 + 0.2 * Math.sin(C * D2R)) : 300 * Math.cos(g * D2R) ** 1.5 * (1 + 0.4 * Math.cos(C * D2R) + 0.15 * Math.sin(2 * C * D2R)) + 20);

/** Isym → ölçülen düzlem açıları (EULUMDAT kuralı) */
function ldtFor(Isym, f = asym, extra = {}) {
  const Mc = 24, Dc = 15;
  const all = C24;
  let idx;
  if (Isym === 0) idx = all.map((_, i) => i);
  else if (Isym === 1) idx = [0];
  else if (Isym === 2) idx = Array.from({ length: Mc / 2 + 1 }, (_, i) => i);
  else if (Isym === 3) idx = Array.from({ length: Mc / 2 + 1 }, (_, i) => ((3 * Mc) / 4 + i) % Mc);
  else idx = Array.from({ length: Mc / 4 + 1 }, (_, i) => i);
  // simetri gerçekten sağlansın diye değer simetrik açıdan üretilir
  const symC = (C) => (Isym === 1 ? 0 : Isym === 2 ? (C > 180 ? 360 - C : C) : Isym === 3 ? (C > 90 && C < 270 ? 180 - C : C) : Isym === 4 ? Math.min(C % 180, 180 - (C % 180)) : C);
  const planes = idx.map((i) => G19.map((g) => f(symC(all[i]), g)));
  return ldtText({ Isym, Mc: Isym === 1 ? 1 : Mc, Dc: Isym === 1 ? 0 : Dc, cAngles: Isym === 1 ? [0] : all, gAngles: G19, planes, flux: 2400, cfli: 1, ...extra });
}

function assertSameDistribution(a, b, { relTol = 1e-6, fluxTol = 0.005 } = {}) {
  const Imax = Math.max(a.Imax, 1e-12);
  let worst = 0;
  for (let C = 0; C < 360; C += 7.5) for (let g = 0; g <= 180; g += 2.5) worst = Math.max(worst, Math.abs(intensity(a, C, g) - intensity(b, C, g)) / Imax);
  assert.ok(worst <= relTol, `şiddet farkı ${worst} > ${relTol}`);
  const fa = luminousFlux(a), fb = luminousFlux(b);
  assert.ok(Math.abs(fa - fb) / fa <= fluxTol, `akı farkı ${fa} / ${fb}`);
  return { worst, fa, fb };
}

test('EULUMDAT → IES → parseIes: bütün simetri türlerinde şiddet 1e-6, akı %0,5', () => {
  for (const Isym of [0, 1, 2, 3, 4]) {
    const txt = ldtFor(Isym);
    const ph = parsePhotometryEx(txt, `t${Isym}.ldt`);
    const { text, warnings } = writeIes(ph, { date: '2026-12-20' });
    const back = parseIes(text, 'back.ies');
    assert.equal(back.sym, ph.sym, `Isym=${Isym} simetri`);
    assert.deepEqual(back.warnings, [], `Isym=${Isym} okuma uyarısı yok`);
    assert.ok(!warnings.some((w) => /boyutu yok/.test(w)), 'ışık yayan alan boyutu okundu');
    const r = assertSameDistribution(ph, back);
    assert.ok(r.worst < 1e-9, `Isym=${Isym}: gidiş-dönüş neredeyse kayıpsız (${r.worst})`);
    // lamba akısı ve göreli fotometri
    assert.equal(back.absolute, false);
    assert.equal(back.phiLamp, 2400);
  }
});

test('ldtToIes kısa yolu ve parseIesEx ile de okunur', () => {
  const r = ldtToIes(ldtFor(2), 'armatür ş.ldt', { date: new Date(2026, 11, 20) });
  assert.match(r.text, /^IES:LM-63-2019\r\n/);
  assert.match(r.text, /\[ISSUEDATE\] 2026-12-20\r\n/);
  const ex = parseIesEx(r.text, 'x.ies');
  assertSameDistribution(r.ph, ex);
  assert.match(r.text, /\[_VOLTCAD_SOURCE\] EULUMDAT armatur s\.ldt/);
});

test('IES → IES: tip C her yatay açı düzeni (0, 0–90, 0–180, 90–270, 0–360) korunur', () => {
  const v = Array.from({ length: 37 }, (_, i) => i * 5);
  const layouts = [[0], [0, 22.5, 45, 67.5, 90], [0, 30, 60, 90, 120, 150, 180], [90, 120, 150, 180, 210, 240, 270], [0, 45, 90, 135, 180, 225, 270, 315, 360]];
  for (const hz of layouts) {
    const cd = hz.map((h) => v.map((g) => +(asym(h, g) * 1.7).toFixed(3)));
    const src = parseIes(iesText({ v, hz, cd, lm: 1500, nLamps: 2, header: 'IESNA:LM-63-2002' }), 'a.ies');
    const out = writeIes(src);
    const back = parseIes(out.text, 'b.ies');
    assert.equal(back.sym, src.sym, hz.join(','));
    assertSameDistribution(src, back);
    assert.deepEqual(out.hAngles, hz);
    assert.equal(back.info.nLamps, 2);
    assert.equal(back.phiLamp, 3000);
    assert.equal(back.info.year, 2019);
    assert.equal(back.info.BLPF, 1, '2019 dosyasında ikinci alan çarpan değildir');
  }
});

test('TILT=INCLUDE tablosu yazılır ve parseIesEx ile aynen okunur; tilt:false NONE yazar', () => {
  const v = [0, 30, 60, 90], hz = [0];
  const tiltBlock = 'INCLUDE';
  const base = iesText({ v, hz, cd: [[100, 80, 40, 0]], tilt: tiltBlock });
  // INCLUDE bloğunu TILT satırından sonra araya koy
  const withTilt = base.replace('TILT=INCLUDE\n', 'TILT=INCLUDE\n1\n3\n0 45 90\n1 0.9 0.7\n');
  const src = parseIesEx(withTilt, 't.ies');
  assert.deepEqual(src.tilt.mult, [1, 0.9, 0.7]);
  const out = writeIes(src);
  assert.match(out.text, /TILT=INCLUDE\r\n1\r\n3\r\n0 45 90\r\n1 0\.9 0\.7\r\n/);
  const back = parseIesEx(out.text, 'b.ies');
  assert.deepEqual(back.tilt.angles, [0, 45, 90]);
  assert.deepEqual(back.tilt.mult, [1, 0.9, 0.7]);
  assert.equal(back.tilt.geometry, 1);
  const none = writeIes(src, { tilt: false });
  assert.match(none.text, /TILT=NONE/);
  assert.ok(none.warnings.some((w) => /TILT/.test(w)));
});

test('Lamba seti seçimi şiddeti Φ_set/Φ₁ ile ölçekler; scale çarpanı şiddete uygulanır', () => {
  const sets = [{ count: 1, flux: 1000, watt: 10, type: 'LED A' }, { count: 2, flux: 3000, watt: 25, type: 'LED B' }];
  const txt = ldtText({ Isym: 1, Mc: 1, Dc: 0, cAngles: [0], gAngles: G19, planes: [G19.map((g) => (g <= 90 ? 300 * Math.cos(g * D2R) : 0))], sets });
  const ph = parseLdt(txt, 's.ldt');
  const b1 = parseIes(writeIes(ph, { lampSet: 1 }).text);
  assert.equal(b1.info.nLamps, 2);
  assert.equal(b1.phiLamp, 3000);
  assert.equal(b1.info.watt, 25);
  assert.ok(Math.abs(intensity(b1, 0, 0) - 3 * intensity(ph, 0, 0)) < 1e-9);
  const bs = parseIes(writeIes(ph, { lampSet: 'sum' }).text);
  assert.ok(Math.abs(bs.phiLamp - 4000) < 4000 * 1e-9, 'toplam akı (3 lamba × 1333,33 lm)');
  assert.ok(Math.abs(intensity(bs, 0, 0) - 4 * intensity(ph, 0, 0)) < 1e-9);
  const half = parseIes(writeIes(ph, { scale: 0.5 }).text);
  assert.ok(Math.abs(intensity(half, 0, 30) - 0.5 * intensity(ph, 0, 30)) < 1e-9, '%50 ölçek şiddeti yarıya indirir');
  assert.equal(half.phiLamp, 1000, 'ölçek lamba akısını değiştirmez');
});

test('Mutlak fotometri (−1 lm) korunur', () => {
  const v = [0, 45, 90], hz = [0];
  const src = parseIes(iesText({ v, hz, cd: [[500, 300, 0]], lm: -1 }), 'abs.ies');
  assert.equal(src.absolute, true);
  const back = parseIes(writeIes(src).text);
  assert.equal(back.absolute, true);
  assert.equal(back.info.lmPerLamp, -1);
  assertSameDistribution(src, back);
});

test('Tip B dosya (C\'ye çevrilmiş) yeniden tip C olarak yazılır', () => {
  const v = [-90, -45, 0, 45, 90], h = [-90, -45, 0, 45, 90];
  const cd = h.map((hh) => v.map((vv) => +(1000 * Math.max(0, Math.cos(hh * D2R) * Math.cos(vv * D2R)) ** 4).toFixed(4)));
  const src = parseIesEx(iesText({ v, hz: h, cd, ptype: 2 }), 'b.ies');
  const out = writeIes(src);
  const back = parseIes(out.text);
  assertSameDistribution(src, back);
  assert.match(out.text, /\[_VOLTCAD_SOURCE\] IES type B/);
});

test('Işık yayan açıklık: dikdörtgen en/boy, yuvarlakta negatif çap; opening ile elle verilir', () => {
  const ph = parsePhotometryEx(ldtFor(1), 'r.ldt');
  const line = (txt) => txt.split('\r\n').find((l) => /^\S+ \S+ 1 19 1 1 2 /.test(l));
  assert.match(line(writeIes(ph).text), / 2 0\.58 0\.58 0$/);
  // en 0 → yuvarlak (EULUMDAT satır 17)
  const round = ldtFor(1).split('\r\n');
  round[16] = '0';
  const phR = parsePhotometryEx(round.join('\r\n'), 'yuvarlak.ldt');
  assert.match(line(writeIes(phR).text), / 2 -0\.58 -0\.58 0$/);
  assert.match(line(writeIes(ph, { opening: { width: 1.2, length: 0.1, height: 0.02 } }).text), / 2 1\.2 0\.1 0\.02$/);
  // satır 16–17 yoksa (parseLdt) uyarı ve 0
  const w = writeIes(parseLdt(ldtFor(1), 'p.ldt'));
  assert.ok(w.warnings.some((x) => /boyutu yok/.test(x)));
});

test('Zorunlu anahtar sözcükler, ASCII değerler ve [MORE] devamı', () => {
  const ph = parsePhotometryEx(ldtFor(1), 'k.ldt');
  const longName = 'Çok uzun armatür adı '.repeat(12).trim();
  const { text } = writeIes(ph, { keywords: { luminaire: longName, testlab: '', _note: 'Işık şiddeti ölçümü' } });
  const lines = text.split('\r\n');
  for (const k of REQUIRED_KEYWORDS) assert.ok(lines.some((l) => l.startsWith(`[${k}] `)), k);
  assert.ok(lines.includes('[TESTLAB] N/A'), 'boş zorunlu anahtar N/A olur');
  assert.ok(lines.some((l) => l.startsWith('[MORE] ')), 'uzun değer [MORE] ile sürer');
  assert.ok(lines.includes('[_NOTE] Isik siddeti olcumu'));
  for (const l of lines) {
    assert.ok(l.length <= MAX_LINE, `satır uzun: ${l.length}`);
    assert.ok(/^[\x20-\x7e]*$/.test(l), `ASCII dışı: ${l}`);
  }
  assert.equal(asciiValue('İğneada Şöförü\nçıkış'), 'Igneada Soforu cikis');
  assert.equal(asciiValue('Ångström µ'), 'Angstrom ?');
});

test('fmtNum üstel gösterim kullanmaz ve 10 anlamlı hane tutar; wrapTokens sınırı aşmaz', () => {
  assert.equal(fmtNum(0), '0');
  assert.equal(fmtNum(-0), '0');
  assert.equal(fmtNum(1000), '1000');
  assert.equal(fmtNum(0.5), '0.5');
  assert.equal(fmtNum(1.00001), '1.00001');
  assert.equal(fmtNum(1e-7), '0.0000001');
  assert.equal(fmtNum(123456789012), '123456789012');
  for (const v of [Math.PI, 1 / 3, 79.57747154594767, 12345.678901234, 0.000123456789]) {
    const s = fmtNum(v);
    assert.ok(!/e/i.test(s), s);
    assert.ok(Math.abs(+s - v) / v < 1e-9, `${v} → ${s}`);
  }
  assert.throws(() => fmtNum(NaN));
  const toks = Array.from({ length: 200 }, (_, i) => String(i * 1.25));
  const L = wrapTokens(toks, 60);
  assert.ok(L.every((l) => l.length <= 60));
  assert.deepEqual(L.join(' ').split(' '), toks);
});

test('iesHorizontalAngles simetri bölgeleri ve iesFileName', () => {
  assert.deepEqual(iesHorizontalAngles({ sym: 'rot', planes: [{ a: 0 }] }), [0]);
  assert.deepEqual(iesHorizontalAngles({ sym: 'c90', planes: [{ a: -90 }, { a: 0 }, { a: 90 }] }), [90, 180, 270]);
  assert.deepEqual(iesHorizontalAngles({ sym: 'none', planes: [{ a: 0 }, { a: 120 }, { a: 240 }] }), [0, 120, 240, 360]);
  assert.throws(() => iesHorizontalAngles({ sym: 'xx', planes: [] }));
  assert.equal(iesFileName('C:\\yol\\Armatür Ş-1.ldt'), 'Armatur S-1.ies');
  assert.equal(iesFileName(''), 'armatur.ies');
});

test('Geçersiz girdi: veri yok ya da düşey açılar LM-63 tip C aralığında değil', () => {
  assert.throws(() => writeIes(null), /fotometri verisi/);
  const ph = parsePhotometryEx(ldtFor(1), 'g.ldt');
  const bad = { ...ph, gAngles: ph.gAngles.map((g) => g + 5) };
  assert.throws(() => writeIes(bad), /düşey açılar/);
  // yalnız alt yarı küre (0…90) geçerlidir
  const v = [0, 30, 60, 90];
  const lower = parseIes(iesText({ v, hz: [0], cd: [[100, 90, 50, 0]] }));
  assert.doesNotThrow(() => parseIes(writeIes(lower).text));
});

test('Dosya üretim türü: geçerli sayı kodu olduğu gibi yazılır; satır sonu / fazladan belirteç reddedilir ve uyarılır', () => {
  const ph = parseLdt(ldtFor(1), 'r.ldt');
  const genLine = (text) => text.split('\r\n').find((l) => /^1 \S+ \S+$/.test(l));
  const ok = writeIes(ph, { fileGenType: '1.10000' });
  assert.equal(genLine(ok.text).split(' ')[1], '1.10000');
  assert.ok(!ok.warnings.some((w) => /üretim türü/.test(w)));
  assert.equal(genLine(writeIes(ph, { fileGenType: 1.00010 }).text).split(' ')[1], '1.0001');
  for (const bad of ['1\r\n0 0', '1 2', 'abc', 'NaN']) {
    const r = writeIes(ph, { fileGenType: bad });
    assert.ok(r.warnings.some((w) => /üretim türü/.test(w)), `uyarı: ${JSON.stringify(bad)}`);
    assertSameDistribution(ph, parseIes(r.text, 'r.ies'));
    assert.equal(genLine(r.text).split(' ')[1], '1.00001');
  }
});
