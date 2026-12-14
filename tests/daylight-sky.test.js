// Gün ışığı gök modelleri ve gök bölütlemesi (src/daylight/{sky,skypatches}.js, Dalga 4 dl-sky)
// Kabul (plan §3.3): kapalı gökte zenit/ufuk 3:1; Eh = (7π/9)·Lz bölüt toplamıyla MF1'de %1, MF4'te %0,2 içinde;
// 15 tipin her biri 1'e normalize; açık gökte en büyük parıltı güneş çevresinde; Perez ε = 1 uç durumu kararlı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CIE_SKY_TYPES, CIE_SKY_TABLE, SKY_MODELS, skyModel, skyModelLabel, cieSkyTypeLabel, cieOvercastRel, cieGeneralSky, cieSkyParams,
  perezParams, perezCoefficients, perezSky, horizontalIlluminance, normalizeSky, skyVector, brightestPatch, angleBetween, EH_OVER_LZ,
  PEREZ_1993, PEREZ_DOMAIN, skyError,
} from '../src/daylight/sky.js';
import fs from 'node:fs';
import { reinhartPatches, tregenzaPatches, patchCount, patchIndex, rowHeight, MAX_MF } from '../src/daylight/skypatches.js';

const rel = (a, b, r, msg = '') => assert.ok(Math.abs(a - b) <= r * Math.max(Math.abs(b), 1e-12), `${msg} ${a} ≉ ${b} (±%${r * 100})`);
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≉ ${b} (±${tol})`);

// ------------------------------------------------------------------ bölütleme

test('Tregenza/Reinhart parça sayıları: MF1 145, MF2 577, MF4 2305 (+ zemin 2306)', () => {
  assert.equal(patchCount(1), 145);
  assert.equal(patchCount(2), 577);
  assert.equal(patchCount(4), 2305);
  assert.equal(tregenzaPatches().count, 145);
  assert.equal(reinhartPatches(4, { ground: true }).count, 2306);
  assert.equal(reinhartPatches(4, { ground: true }).groundIndex, 2305);
  near(rowHeight(1), 12, 1e-12);
  const p = tregenzaPatches();
  assert.deepEqual(p.rows.map((r) => r.n), [30, 30, 24, 24, 18, 12, 6, 1]);
  near(p.rows[7].altLo, 84, 1e-12);
});

test('Parça katı açıları yarıküreyi tam örter: ΣΩ = 2π, ΣΩ·cos = π', () => {
  for (const mf of [1, 2, 3, 4, 6]) {
    const p = reinhartPatches(mf);
    let o = 0, oc = 0;
    for (let i = 0; i < p.count; i++) { o += p.omega[i]; oc += p.omegaCos[i]; }
    rel(o, 2 * Math.PI, 1e-12, `MF${mf} Ω`);
    rel(oc, Math.PI, 1e-12, `MF${mf} Ω·cos`);
  }
});

test('Parça yön vektörleri birim ve sunVector kuralıyla aynı (x doğu, y kuzey, z yukarı)', () => {
  const p = reinhartPatches(2);
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.dir[3 * i], p.dir[3 * i + 1], p.dir[3 * i + 2]];
    near(Math.hypot(x, y, z), 1, 1e-12);
  }
  // ilk parça: ufukta kuzey
  near(p.dir[1], Math.cos(p.alt[0] * Math.PI / 180), 1e-12);
  near(p.dir[0], 0, 1e-12);
  // son parça zenit
  near(p.dir[3 * (p.count - 1) + 2], 1, 1e-12);
});

test('patchIndex her parça merkezini kendi sırasına eşler; zemin ve zenit', () => {
  for (const mf of [1, 2, 4]) {
    const p = reinhartPatches(mf, { ground: true });
    for (let i = 0; i < p.skyCount; i++) assert.equal(patchIndex(p.alt[i], p.az[i], p), i, `MF${mf} #${i}`);
    assert.equal(patchIndex(-10, 0, p), p.groundIndex);
    assert.equal(patchIndex(-10, 0, mf), -1);
    assert.equal(patchIndex(89.9, 123, mf), p.skyCount - 1);
    assert.equal(patchIndex(0.1, 359.9, mf), 0); // kuzey merkezli ilk parça 360°'ta sarar
  }
  assert.equal(patchIndex(NaN, 0, 1), -1);
});

test('Geçersiz MF açık hata verir', () => {
  assert.throws(() => reinhartPatches(0), /MF/);
  assert.throws(() => reinhartPatches(1.5), /MF/);
  assert.throws(() => reinhartPatches(MAX_MF + 1), /MF/);
});

// ------------------------------------------------------------------ CIE kapalı gök

test('Kapalı gök: zenit/ufuk parıltı oranı 3:1', () => {
  const m = skyModel({ model: 'cie-overcast' });
  near(m.Lz, 1, 1e-15);
  near(m.L(90, 0) / m.L(0, 0), 3, 1e-12);
  near(cieOvercastRel(0), 1 / 3, 1e-15);
  assert.equal(m.L(-5, 0), 0);
});

test('Kapalı gök: Eh = (7π/9)·Lz bölüt toplamıyla MF1 %1, MF4 %0,2 içinde', () => {
  const exact = (7 * Math.PI) / 9;
  const tol = { 1: 0.01, 2: 0.005, 4: 0.002 };
  for (const mf of [1, 2, 4]) {
    const p = reinhartPatches(mf);
    let s = 0;
    for (let i = 0; i < p.count; i++) s += cieOvercastRel(p.alt[i]) * p.omegaCos[i];
    rel(s, exact, tol[mf], `MF${mf}`);
  }
  // sürekli sayısal tümleme de analitik değeri verir
  rel(horizontalIlluminance(cieOvercastRel), exact, 1e-4, 'tümleme');
  near(EH_OVER_LZ['cie-overcast'], exact, 1e-15);
});

test('Düzgün gök: Eh = π·Lz ve mutlak ölçekleme', () => {
  const m = skyModel({ model: 'uniform' });
  rel(horizontalIlluminance(m), Math.PI, 1e-4);
  const n = normalizeSky(m, { Eh: 10000 });
  rel(n.Lz, 10000 / Math.PI, 1e-12);
  const k = normalizeSky(skyModel({ model: 'cie-overcast' }), { Lz: 3000 });
  rel(k.Eh, (7 * Math.PI / 9) * 3000, 1e-12);
  near(k.L(90, 0), 3000, 1e-9);
});

// ------------------------------------------------------------------ CIE genel gök — 15 tip

test('CIE tablosu: 15 tip, doğrulanmalı bayrağı, grup katsayıları tutarlı', () => {
  assert.equal(CIE_SKY_TYPES.length, 15);
  assert.equal(CIE_SKY_TABLE.kullanici_dogruladi, false);
  for (const r of CIE_SKY_TYPES) {
    const [g, s] = r.grup.split('.');
    assert.equal(r.a, CIE_SKY_TABLE.dereceleme[g].a, `tip ${r.tip} a`);
    assert.equal(r.b, CIE_SKY_TABLE.dereceleme[g].b, `tip ${r.tip} b`);
    assert.equal(r.c, CIE_SKY_TABLE.sacilma[s].c, `tip ${r.tip} c`);
    assert.equal(r.d, CIE_SKY_TABLE.sacilma[s].d, `tip ${r.tip} d`);
    assert.equal(r.e, CIE_SKY_TABLE.sacilma[s].e, `tip ${r.tip} e`);
    assert.ok(r.b < 0);
    assert.notEqual(cieSkyTypeLabel(r.tip), String(r.tip));
  }
});

test('15 tipin her biri 1\'e normalize: L(zenit) = 1, parça ağırlıkları toplamı 1, normalize Eh = 1', () => {
  const p1 = reinhartPatches(1), p4 = reinhartPatches(4);
  for (let ty = 1; ty <= 15; ty++) {
    for (const [sa, sz] of [[10, 90], [40, 180], [75, 250]]) {
      const m = skyModel({ model: 'cie', type: ty, sunAlt: sa, sunAz: sz });
      near(m.Lz, 1, 1e-12, `tip ${ty} zenit`);
      for (const p of [p1, p4]) {
        const v = skyVector(m, p);
        near(v.weights.reduce((a, b) => a + b, 0), 1, 1e-12, `tip ${ty} ağırlık`);
        const d = skyVector(m, p, { normalize: 'discrete', Eh: 1 });
        let s = 0;
        for (let i = 0; i < p.count; i++) s += d.L[i] * p.omegaCos[i];
        near(s, 1, 1e-12, `tip ${ty} ayrık`);
        rel(v.EhPatches, 1, p === p1 ? 0.02 : 0.003, `tip ${ty} MF${p.mf} sürekli`);
      }
      const n = normalizeSky(m, { Eh: 1 });
      rel(horizontalIlluminance(n.L), 1, 1e-9, `tip ${ty} sürekli normalize`);
      // parıltılar sonlu ve pozitif
      for (let i = 0; i < p1.count; i++) assert.ok(Number.isFinite(m.L(p1.alt[i], p1.az[i])) && m.L(p1.alt[i], p1.az[i]) > 0);
    }
  }
});

test('CIE tip 5 (III.1) azimutta ve yükseklikte düzgündür', () => {
  const L = cieGeneralSky(5, 30, 180);
  near(L(10, 0), 1, 1e-12);
  near(L(60, 90), 1, 1e-12);
});

test('CIE tip 1 geleneksel kapalı göğe yakındır (ufuk/zenit ≈ 1/3)', () => {
  const L = cieGeneralSky(1, 30, 180);
  near(L(0, 0), 1 / (1 + 4 * Math.exp(-0.7)), 1e-12);
  near(L(0, 0), 1 / 3, 0.02);
});

test('Açık gökte en büyük parıltı güneş çevresinde (tip 11–15 ve cie-clear)', () => {
  const p = reinhartPatches(4);
  for (const [sa, sz] of [[20, 120], [35, 200], [55, 180], [70, 260]]) {
    for (const spec of [{ model: 'cie-clear' }, { model: 'cie-clear', polluted: true }, ...[11, 12, 13, 14, 15].map((type) => ({ model: 'cie', type }))]) {
      const m = skyModel({ ...spec, sunAlt: sa, sunAz: sz });
      const b = brightestPatch(m, p);
      const ang = angleBetween(p.alt[b], p.az[b], sa, sz) * 180 / Math.PI;
      // Tip 14–15 (b = −0,15, güçlü ufuk parlaması) güneş yüksekliği ≲ 35°'te en parlak nokta güneşin düşey
      // düzleminde, güneşle ufuk arasına (ufka) kayar — modelin kendi özelliği (belgede not edildi).
      const lowTurbid = sa < 40 && (spec.type === 14 || spec.type === 15);
      if (lowTurbid) {
        const dAz = Math.abs(((p.az[b] - sz + 540) % 360) - 180);
        assert.ok(dAz < 6 && p.alt[b] <= sa, `${JSON.stringify(spec)} güneş ${sa}/${sz}: ${ang.toFixed(2)}°, Δaz ${dAz.toFixed(2)}°`);
      } else {
        assert.ok(ang < 6, `${JSON.stringify(spec)} güneş ${sa}/${sz}: en parlak parça ${ang.toFixed(2)}° uzakta`);
      }
      // güneş yönü karşı gökten çok daha parlak
      assert.ok(m.L(sa, sz) > 3 * m.L(sa, sz + 180));
    }
  }
});

test('cie-clear tip 12, kirli atmosfer tip 13', () => {
  assert.equal(skyModel({ model: 'cie-clear', sunAlt: 30, sunAz: 180 }).params.type, 12);
  assert.equal(skyModel({ model: 'cie-clear', polluted: true, sunAlt: 30, sunAz: 180 }).params.type, 13);
});

test('Kullanıcı tablosu ve özel katsayılar; geçersiz giriş açık hata verir', () => {
  const table = { tipler: [{ tip: 1, a: 0, b: -1, c: 0, d: -1, e: 0 }] };
  const m = skyModel({ model: 'cie', type: 1, sunAlt: 30, sunAz: 0, table });
  near(m.L(5, 77), 1, 1e-12); // kullanıcı tablosu düzgün gök
  assert.deepEqual(cieSkyParams({ a: 1, b: -0.5, c: 0, d: -1, e: 0 }), { a: 1, b: -0.5, c: 0, d: -1, e: 0 });
  assert.throws(() => cieSkyParams(16), /1–15/);
  assert.throws(() => cieSkyParams({ a: 1, b: 0.5, c: 0, d: -1, e: 0 }), /b/);
  assert.throws(() => cieSkyParams({ a: 1, b: 'x', c: 0, d: -1, e: 0 }), /sayı/);
  assert.throws(() => skyModel({ model: 'cie', type: 3 }), /Güneş/);
  assert.throws(() => skyModel({ model: 'yok' }), /Bilinmeyen/);
});

test('Alçak güneşte sürekli normalizasyon: MF1 parça toplamı %3,5, MF4 %0,3 içinde (en kötü: bulanık tipler)', () => {
  // Ölçülen en kötü durum MF1'de ≈ %2,9 (tip 15, güneş 6°), MF4'te ≈ %0,16. Kesin eşitlik için 'discrete'.
  const p1 = reinhartPatches(1), p4 = reinhartPatches(4);
  for (let ty = 1; ty <= 15; ty++) {
    for (const sa of [0, 2, 5, 6]) {
      for (const sz of [0, 135, 200]) {
        const m = skyModel({ model: 'cie', type: ty, sunAlt: sa, sunAz: sz });
        rel(skyVector(m, p1).EhPatches, 1, 0.035, `tip ${ty} h=${sa} az=${sz} MF1`);
        rel(skyVector(m, p1, { normalize: 'discrete' }).EhPatches, 1, 1e-12);
      }
      rel(skyVector(skyModel({ model: 'cie', type: ty, sunAlt: sa, sunAz: 180 }), p4).EhPatches, 1, 0.003, `tip ${ty} h=${sa} MF4`);
    }
  }
});

test('CIE / Perez doğrudan çağrıda güneş konumu denetlenir (NaN sessizce geçmez)', () => {
  assert.throws(() => cieGeneralSky(12, NaN, 180), /sunAlt/);
  assert.throws(() => cieGeneralSky(12, 30, undefined), /sunAz/);
  assert.throws(() => perezSky(3, 0.2, NaN, 180), /sunAlt/);
  assert.throws(() => perezSky(3, 0.2, 40, Infinity), /sunAz/);
});

test('Hatalar worker için kararlı kod ve çevrilmemiş anahtar taşır; anahtarlar İngilizce katalogda', () => {
  const en = JSON.parse(fs.readFileSync(new URL('../src/locales/en/w4a-dl-sky.json', import.meta.url), 'utf8'));
  const cases = [
    [() => cieSkyParams(16), 'sky/type-range'],
    [() => cieSkyParams({ a: 1, b: 0.5, c: 0, d: -1, e: 0 }), 'sky/cie-b-positive'],
    [() => cieGeneralSky(3, NaN, 0), 'sky/not-number'],
    [() => skyModel({ model: 'cie', type: 3 }), 'sky/sun-required'],
    [() => skyModel({ model: 'perez', sunAlt: 30, sunAz: 0 }), 'sky/perez-input'],
    [() => skyModel({ model: 'yok' }), 'sky/unknown-model'],
    [() => reinhartPatches(0), 'sky/mf-range'],
  ];
  for (const [fn, code] of cases) {
    let err = null;
    try { fn(); } catch (e) { err = e; }
    assert.ok(err, code);
    assert.equal(err.code, code);
    assert.equal(typeof err.i18nKey, 'string');
    assert.ok(en[err.i18nKey], `en katalogda yok: ${err.i18nKey}`);
    // ana iş parçacığı yeniden çevirebilir: anahtar + parametreler iletiyi verir (kaynak dil)
    assert.equal(skyError(err.code, err.i18nKey, err.i18nParams).message, err.message);
  }
});

test('Güneş ufuk altındaysa dağılım biçimi için 0°\'a kırpılır', () => {
  const m = skyModel({ model: 'cie', type: 12, sunAlt: -3, sunAz: 270 });
  assert.equal(m.sunAlt, 0);
  assert.equal(m.sunClipped, true);
  assert.ok(Number.isFinite(m.L(10, 270)));
});

// ------------------------------------------------------------------ Perez tüm-hava

test('Perez ε = 1 uç durumu kararlı: sonlu, negatif değil, sürekli ve normalize edilebilir', () => {
  const p = reinhartPatches(1);
  for (const delta of [0, 0.01, 0.05, 0.2, 0.4, 0.6, 2]) {
    for (const sa of [0, 2, 15, 45, 89.9, 90]) {
      const m = skyModel({ model: 'perez', epsilon: 1, delta, sunAlt: sa, sunAz: 180 });
      let any = 0;
      for (let i = 0; i < p.count; i++) {
        const v = m.L(p.alt[i], p.az[i]);
        assert.ok(Number.isFinite(v) && v >= 0, `Δ=${delta} h=${sa} #${i}: ${v}`);
        any += v;
      }
      assert.ok(any > 0);
      const n = normalizeSky(m, { Eh: 10000 });
      rel(n.Eh, 10000, 1e-12);
      assert.ok(Number.isFinite(n.scale) && n.scale > 0);
      // ε = 1'in hemen üstü ve altı aynı sonucu verir (kutu sınırı sürekliliği / alt kırpma)
      const up = skyModel({ model: 'perez', epsilon: 1 + 1e-12, delta, sunAlt: sa, sunAz: 180 });
      const lo = skyModel({ model: 'perez', epsilon: 0.999, delta, sunAlt: sa, sunAz: 180 });
      for (const [al, az] of [[5, 0], [30, 180], [80, 90]]) {
        rel(up.L(al, az), m.L(al, az), 1e-9);
        rel(lo.L(al, az), m.L(al, az), 1e-12);
      }
    }
  }
});

test('Perez ε kutusu 1 özel c/d bağıntısı; Δ ve ε kırpılır', () => {
  const k = perezCoefficients(1, 0.2, 0.5);
  assert.equal(k.bin, 0);
  const [c1, c2, c3, c4] = PEREZ_1993.c[0];
  near(k.c, Math.exp((0.2 * (c1 + c2 * 0.5)) ** c3) - c4, 1e-12);
  const [d1, d2, d3, d4] = PEREZ_1993.d[0];
  near(k.d, -Math.exp(0.2 * (d1 + d2 * 0.5)) + d3 + 0.2 * d4, 1e-12);
  assert.equal(perezCoefficients(1, 5, 0.5).delta, 0.6);
  assert.equal(perezCoefficients(1, 0, 0.5).delta, 0.01);
  assert.equal(perezCoefficients(40, 0.1, 0.5).epsilon, 12);
  assert.equal(perezCoefficients(40, 0.1, 0.5).bin, 7);
  assert.equal(perezCoefficients(1, 5, 0.5, { clamp: false }).delta, 5);
  for (const row of Object.values(PEREZ_1993)) assert.equal(row.length, 8);
});

test('Perez açık gök (ε yüksek): en parlak parça güneş çevresinde', () => {
  const p = reinhartPatches(4);
  for (const [sa, sz] of [[30, 150], [50, 200]]) {
    const m = skyModel({ model: 'perez', epsilon: 6.5, delta: 0.15, sunAlt: sa, sunAz: sz });
    const b = brightestPatch(m, p);
    assert.ok(angleBetween(p.alt[b], p.az[b], sa, sz) * 180 / Math.PI < 6);
  }
});

test('Perez ε/Δ ışınım verisinden: kapalı → kutu 1, açık → yüksek kutu; karanlık gök', () => {
  const ov = perezParams({ dhi: 120, dni: 0, sunAlt: 30, doy: 15 });
  near(ov.epsilon, 1, 1e-12);
  assert.equal(ov.bin, 0);
  assert.ok(ov.delta > 0 && ov.delta < 1);
  const cl = perezParams({ dhi: 90, dni: 850, sunAlt: 55, doy: 172 });
  assert.ok(cl.epsilon > 6.2 && cl.bin === 7, String(cl.epsilon));
  const dark = perezParams({ dhi: 0, dni: 0, sunAlt: 10 });
  assert.equal(dark.dark, true);
  const m = skyModel({ model: 'perez', dhi: 0, dni: 0, sunAlt: 10, sunAz: 90 });
  assert.equal(m.dark, true);
  assert.equal(m.L(45, 0), 0);
  const v = skyVector(m, reinhartPatches(1), { Eh: 0 });
  assert.ok(v.L.every((x) => x === 0));
  // ışınımdan üretilen model normalize edilebilir
  const mm = skyModel({ model: 'perez', dhi: 150, dni: 400, sunAlt: 40, sunAz: 180, doy: 100 });
  rel(normalizeSky(mm, { Eh: 18000 }).Eh, 18000, 1e-12);
  assert.throws(() => skyModel({ model: 'perez', sunAlt: 30, sunAz: 0 }), /Perez/);
});

test('Perez tanım bölgesi: 1,065 ≤ ε < 2,8 kutularında Δ tabanı 0,2 (adjusted işaretli)', () => {
  const k = perezCoefficients(1.66, 0.053, 0.785);
  assert.equal(k.delta, PEREZ_DOMAIN.deltaFloor);
  assert.equal(k.adjusted, true);
  near(k.deltaInput, 0.053, 1e-15);
  const raw = perezCoefficients(1.66, 0.053, 0.785, { domain: false });
  near(raw.delta, 0.053, 1e-15);
  assert.equal(raw.adjusted, false);
  // düzeltme yokken bu gök tümüyle karanlıktır (gözden geçirmede bulunan durum)
  const p = reinhartPatches(1);
  const dark = perezSky(1.66, 0.053, 45, 180, { domain: false, guard: false });
  assert.ok(Array.from({ length: p.count }, (_, i) => dark(p.alt[i], p.az[i])).every((v) => v === 0));
  // kutu sınırları: ε < 1,065 ve ε ≥ 2,8 tabandan etkilenmez
  assert.equal(perezCoefficients(1.0, 0.05, 0.5).adjusted, false);
  assert.equal(perezCoefficients(2.8, 0.05, 0.5).adjusted, false);
  assert.equal(perezCoefficients(2.79, 0.05, 0.5).adjusted, true);
});

test('Perez: bildirilen karanlık gök durumları artık Eh verir', () => {
  const p = reinhartPatches(1);
  for (const [dhi, dni, sunAlt] of [[50, 50, 45], [30, 100, 25], [50, 200, 25]]) {
    const m = skyModel({ model: 'perez', dhi, dni, sunAlt, sunAz: 180, doy: 172 });
    assert.equal(m.dark, false);
    assert.equal(m.adjusted, true);
    assert.equal(m.fallback, null);
    const v = skyVector(m, p, { Eh: 10000 });
    assert.equal(v.degenerate, false);
    rel(v.EhPatches, 10000, 0.01, `DHI ${dhi} DNI ${dni} h ${sunAlt}`);
  }
});

test('Perez: 8 ε kutusunun hepsinde akla yatkın DHI/DNI ile gök hiç sıfır çıkmaz, EhPatches ≈ Eh > 0', () => {
  const p = reinhartPatches(1);
  const bins = new Set();
  for (const dhi of [30, 50, 80, 110, 150]) {
    for (const dni of [0, 25, 50, 100, 200, 400, 600, 800]) {
      for (const sunAlt of [5, 10, 20, 35, 50, 70, 85]) {
        const m = skyModel({ model: 'perez', dhi, dni, sunAlt, sunAz: 180, doy: 172 });
        const tag = `DHI ${dhi} DNI ${dni} h ${sunAlt} ε ${m.params.epsilon.toFixed(2)}`;
        bins.add(m.params.bin);
        assert.equal(m.fallback, null, tag);
        let s = 0;
        for (let i = 0; i < p.count; i++) s += m.L(p.alt[i], p.az[i]) * p.omegaCos[i];
        assert.ok(s > 0, `${tag}: bütün gök sıfır`);
        const d = skyVector(m, p, { Eh: 10000, normalize: 'discrete' });
        rel(d.EhPatches, 10000, 1e-12, tag);
        const c = skyVector(m, p, { Eh: 10000 });
        assert.equal(c.degenerate, false, tag);
        // sürekli normalizasyonda MF1 örnekleme hatası: ölçülen en kötü ≈ %5,9 (alçak güneş, Δ = 0,6)
        rel(c.EhPatches, 10000, 0.07, tag);
      }
    }
  }
  assert.deepEqual([...bins].sort(), [0, 1, 2, 3, 4, 5, 6, 7]);
});

test('Perez: ε/Δ ızgarasında (ε 1…12, Δ 0,01…0,6, 8 güneş yüksekliği) tümüyle karanlık gök kalmaz', () => {
  const p = reinhartPatches(1);
  for (let eps = 1; eps <= 12; eps += 0.5) {
    for (let dl = 0.01; dl <= 0.6; dl += 0.03) {
      for (const sa of [2, 5, 10, 20, 35, 50, 70, 88]) {
        const L = perezSky(eps, dl, sa, 180);
        let s = 0;
        for (let i = 0; i < p.count; i++) s += L(p.alt[i], p.az[i]) * p.omegaCos[i];
        assert.ok(s > 0, `ε ${eps} Δ ${dl} h ${sa}`);
        assert.equal(L.info.fallback, null);
      }
    }
  }
});

test('Perez güvencesi: ışık bulunamazsa CIE kapalı gök biçimine düşülür ve işaretlenir; guard:false ham', () => {
  const L = perezSky(1, 1.0, 10, 180, { clamp: false });
  assert.equal(L.info.fallback, 'cie-overcast');
  assert.equal(L.info.adjusted, true);
  for (const [al, az] of [[5, 0], [45, 90], [90, 0]]) near(L(al, az), cieOvercastRel(al), 1e-15);
  const m = skyModel({ model: 'perez', epsilon: 1, delta: 1.0, sunAlt: 10, sunAz: 180, clamp: false });
  assert.equal(m.fallback, 'cie-overcast');
  rel(skyVector(m, reinhartPatches(1), { Eh: 5000, normalize: 'discrete' }).EhPatches, 5000, 1e-12);
  const raw = perezSky(1, 1.0, 10, 180, { clamp: false, guard: false });
  assert.equal(raw.info.fallback, null);
  assert.equal(raw.info.adjusted, false);
});

test('skyVector / normalizeSky: karanlık olmayan sıfır gök sessiz geçmez (degenerate)', () => {
  const p = reinhartPatches(1);
  const zero = { L: () => 0, model: '' };
  assert.equal(skyVector(zero, p, { Eh: 100 }).degenerate, true);
  assert.equal(skyVector(zero, p, { Eh: 100, normalize: 'discrete' }).degenerate, true);
  assert.equal(normalizeSky(zero, { Eh: 100 }).degenerate, true);
  const dark = skyModel({ model: 'perez', dhi: 0, dni: 0, sunAlt: 10, sunAz: 90 });
  assert.equal(skyVector(dark, p, { Eh: 100 }).degenerate, false);
  assert.equal(skyVector(skyModel({ model: 'cie-overcast' }), p, { Eh: 100 }).degenerate, false);
});

test('perezSky doğrudan kullanım ile skyModel aynı', () => {
  const a = perezSky(3, 0.2, 40, 180);
  const b = skyModel({ model: 'perez', epsilon: 3, delta: 0.2, sunAlt: 40, sunAz: 180 });
  near(a(33, 77), b.L(33, 77), 1e-15);
});

// ------------------------------------------------------------------ gök vektörü

test('skyVector: zemin parçası ρ·Eh/π, Lz hedefi, sürekli/ayrık normalizasyon', () => {
  const p = reinhartPatches(1, { ground: true });
  const m = skyModel({ model: 'cie-overcast' });
  const v = skyVector(m, p, { Eh: 10000, groundReflectance: 0.2 });
  near(v.L[p.groundIndex], (0.2 * v.EhPatches) / Math.PI, 1e-9);
  rel(v.EhPatches, 10000, 0.01);
  const z = skyVector(m, p, { Lz: 1000 });
  near(z.L[p.skyCount - 1], 1000, 1e-9);
  const d = skyVector(m, p, { Eh: 10000, normalize: 'discrete' });
  rel(d.EhPatches, 10000, 1e-12);
});

test('Model adları ve etiketler', () => {
  assert.deepEqual([...SKY_MODELS], ['uniform', 'cie-overcast', 'cie', 'cie-clear', 'perez']);
  for (const k of SKY_MODELS) assert.notEqual(skyModelLabel(k), k);
  assert.equal(skyModelLabel('x'), 'x');
});
