// Harmonik sınır profilleri ve IEC TR 61000-3-6 aşama 2 emisyon tahsisi (src/net/harmlimits.js, data/regs/harmonic-limits/*.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_LIMITS, validateLimits, getLimits, voltageLimit, currentClass, currentLimit, currentApplies, alphaOf, levelOf, planningLevel,
  planningThd, globalContribution, emissionVoltage, emissionCurrent, emissionAllocation, dutyLimits,
} from '../src/net/harmlimits.js';
import { ieee519Class, ieee519CurrentLimit, ieee519Voltage, iecAlpha } from '../src/harmonics.js';

const near = (a, b, rel = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(a), Math.abs(b)), `${msg} beklenen ${b}, bulunan ${a}`);
const ieee = getLimits('ieee519-2022');
const iec = getLimits('iec61000-3-6-planlama');

test('dağıtılan profiller geçerli; kaynak, URL ve doğrulama bayrağı taşır; TR şablonu boştur', () => {
  for (const p of BUILTIN_LIMITS) {
    const v = validateLimits(p);
    assert.ok(v.ok, `${p.id}: ${v.errors.join('; ')}`);
    assert.ok(p.verify === true && p.source && p.url, p.id);
  }
  const tr = getLimits('tr-epdk-sablon');
  assert.equal(tr.status, 'sablon');
  assert.equal(planningLevel(tr, 'MV', 5), null);
  // tür ile arama şablonu atlar
  assert.equal(getLimits('yok', { kind: 'iec61000-3-6' }).id, 'iec61000-3-6-planlama');
  assert.equal(validateLimits({ format: 'x' }).ok, false);
  const user = { ...ieee, id: 'kullanici', name: 'K' };
  assert.equal(getLimits('kullanici', { user: [user] }).name, 'K');
});

test('IEEE 519 profili src/harmonics.js tablolarıyla aynı (gerilim, sınıflar, bantlar, çift harmonik kuralı)', () => {
  for (const U of [400, 1000, 1001, 34500, 69000]) {
    assert.equal(voltageLimit(ieee, U).thd, ieee519Voltage(U).thd);
    assert.equal(voltageLimit(ieee, U).ind, ieee519Voltage(U).ind);
  }
  assert.equal(voltageLimit(ieee, 154000), null);
  for (const r of [10, 19.99, 20, 49.9, 50, 99, 100, 1000, 1000.1, 5000]) {
    const a = currentClass(ieee, r), b = ieee519Class(r);
    assert.equal(a.index, b.index, `r=${r}`);
    for (let h = 2; h <= 50; h++) assert.equal(currentLimit(ieee, a, h), ieee519CurrentLimit(b, h), `r=${r} h=${h}`);
  }
  assert.ok(currentApplies(ieee, 400) && !currentApplies(ieee, 100) && !currentApplies(ieee, 154000));
});

test('IEC TR 61000-3-6 profili: α, seviye, planlama seviyeleri (değerler ve kural satırları)', () => {
  for (const h of [2, 4, 5, 7, 10, 11, 25]) assert.equal(alphaOf(h, iec), iecAlpha(h));
  assert.equal(levelOf(iec, 400), null);
  assert.equal(levelOf(iec, 34500), 'MV');
  assert.equal(levelOf(iec, 154000), 'HV');
  assert.equal(planningLevel(iec, 'MV', 5), 5);
  assert.equal(planningLevel(iec, 'MV', 3), 4);
  near(planningLevel(iec, 'MV', 17), 1.9 * 17 / 17 - 0.2); // 1,7
  near(planningLevel(iec, 'MV', 25), 1.9 * 17 / 25 - 0.2); // 1,092
  near(planningLevel(iec, 'MV', 27), 0.2);
  near(planningLevel(iec, 'MV', 10), 0.25 * 10 / 10 + 0.22); // 0,47
  near(planningLevel(iec, 'HV', 19), 1.2 * 17 / 19);
  assert.equal(planningLevel(iec, 'MV', 51), null);
  assert.equal(planningThd(iec, 'MV'), 6.5);
  assert.equal(planningThd(iec, 'HV'), 3);
});

test('aşama 2: G_h = (L^α − (T·Lus)^α)^(1/α), E_Uhi = G_h·(Si/St)^(1/α), E_Ihi = E_Uhi/Z_h', () => {
  // h = 5, OG L = %5, YG L = %2, T = 1, α = 1,4:
  //   5^1,4 = 9,5183; 2^1,4 = 2,6390; fark 6,8793; G = 6,8793^(1/1,4) = 3,9650
  const g = globalContribution({ L: 5, Lus: 2, T: 1, alpha: 1.4 });
  near(g.G, (5 ** 1.4 - 2 ** 1.4) ** (1 / 1.4));
  near(g.G, 3.965, 1e-3);
  assert.equal(g.exhausted, false);
  // L_hMV doğrudan kullanılsaydı (eski hata): 5 → tahsis %26 daha cömert olurdu
  assert.ok(g.G < 5);
  // Si = 5 MVA, St = 50 MVA: E_U = 3,9650·0,1^(1/1,4) = 3,9650·0,19307 = 0,7655 %
  const EU = emissionVoltage(g.G, 5, 50, 1.4);
  near(EU, g.G * 0.1 ** (1 / 1.4));
  near(EU, 0.7655, 1e-3);
  // Un = 34,5 kV, |Z5| = 10 Ω: E_I = 0,007655·34 500/√3 / 10 = 15,25 A
  near(emissionCurrent(EU, 34500, 10), (EU / 100) * (34500 / Math.sqrt(3)) / 10);
  // α = 1 (h = 3): doğrusal; T·Lus ≥ L → G = 0 (tükenmiş)
  near(globalContribution({ L: 4, Lus: 2, T: 0.5, alpha: 1 }).G, 3);
  const ex = globalContribution({ L: 1, Lus: 2, T: 1, alpha: 2 });
  assert.equal(ex.G, 0); assert.ok(ex.exhausted);
  assert.equal(emissionVoltage(1, 0, 10), null);
  assert.equal(emissionCurrent(1, 400, 0), null);
});

test('tahsis tablosu: profil, seviye ve hatalar', () => {
  const t = emissionAllocation({ orders: [5, 7, 11, 13], Un: 34500, Si: 5, St: 50, T: 1, Zh: (h) => h * 2 });
  assert.equal(t.level, 'MV'); assert.equal(t.usLevel, 'HV');
  assert.equal(t.rows.length, 4);
  const r5 = t.rows[0];
  near(r5.G, (5 ** 1.4 - 2 ** 1.4) ** (1 / 1.4));
  near(r5.EI, (r5.EU / 100) * (34500 / Math.sqrt(3)) / 10);
  // h = 11 (α = 2): G = √(3² − 1,5²)
  near(t.rows[2].G, Math.sqrt(9 - 2.25));
  near(t.rows[2].EU, Math.sqrt(9 - 2.25) * Math.sqrt(0.1));
  // üst şebeke payı yok sayılırsa (usLevel null): G = L
  const t2 = emissionAllocation({ orders: [5], Un: 34500, Si: 5, St: 50, usLevel: null });
  near(t2.rows[0].G, 5);
  const bad = emissionAllocation({ orders: [5], Un: 34500 });
  assert.equal(bad.errors.length, 2);
  assert.equal(bad.rows[0].EU, null);
});

test('kondansatör görev sınırları', () => {
  assert.deepEqual(dutyLimits(), { Vrms: 110, Vpeak: 120, Irms: 135, Q: 135 });
  assert.deepEqual(dutyLimits({ duty: { Vrms: 105, Vpeak: 115, Irms: 130, Q: 130 } }), { Vrms: 105, Vpeak: 115, Irms: 130, Q: 130 });
});
