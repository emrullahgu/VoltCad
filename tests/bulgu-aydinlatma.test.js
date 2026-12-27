// Aydınlatma ve GES: boş / olanaksız / bayat girdiyle "uygun" ya da sessiz varsayılan çıkmaz (pro-aydinlatma bulguları, saf mantık).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INV, MOD, SITE } from './pvstrings-fixtures.js';
import { commissioningModel, DEFAULT_RISO, isoLimit, reportSources } from '../src/pv/commissioning.js';
import { checkDesign } from '../src/pv/strings.js';
import { analyzePvElec } from '../src/pv/elecdesign.js';
import { analyzePvEarthing } from '../src/pv/earthing.js';
import { circuitInrush, electricalFindings, leni, zoneEnergy } from '../src/light/energy.js';

const kod = (r, c) => r.checks.filter((x) => x.code === c);
const tasarim = (ek = {}) => ({ id: 'd', module: { ...MOD }, inverter: { ...INV, ...ek.inverter }, site: { ...SITE }, stringFuse: !!ek.stringFuse, parallelGroup: ek.parallelGroup ?? null, config: { ns: 18, np: 2, nInv: 1, ...ek.config } });

test('devreye alma: yalıtım tablosunda boş hücre varken test başka satırın gerilimiyle onaylanmaz', () => {
  const kopya = () => JSON.parse(JSON.stringify(DEFAULT_RISO));
  const d = tasarim({ config: { np: 1, mpptsUsed: 1 } });
  const model = (riso, testV) => commissioningModel({ design: d, comm: { cond: { G: 1000, Tmod: 25 }, riso, rows: { 'E1.M1.S1': { risoP: 5, risoN: 5, testV } } } });
  assert.equal(model(kopya(), 1000).strings[0].status.riso, true);
  assert.equal(model(kopya(), 500).strings[0].status.riso, false, '987 V sistemde 500 V ile test yetmez');
  for (const [i, k] of [[2, 'testV'], [2, 'min'], [0, 'uMax'], [1, 'uMax'], [0, 'testV']]) {
    const r = kopya(); r.rows[i][k] = null;
    assert.equal(isoLimit(r, 987), null, `${i}.${k}`);
    for (const v of [500, 1000]) {
      const m = model(r, v);
      assert.equal(m.strings[0].status.riso, null, `${i}.${k} ${v} V`);
      assert.ok(m.notes.some((n) => /Yalıtım direnci sınır tablosunda boş/.test(n)));
      assert.equal(m.tests.find((x) => x.id === 'K1.RISO').result, '');
    }
  }
  const eksik = kopya(); eksik.rows[2].testV = null;
  const satir = reportSources(() => null).fv_kunye.rows({ pvcomm: { model: model(eksik, 500) } }).find((x) => /^Yalıtım: /.test(x.alan));
  assert.match(satir.deger, /— V \/ — MΩ/);
  // üst sınırsız satırı olmayan tablo, en büyük sınırın üstündeki gerilim için son satırı vermez
  assert.equal(isoLimit({ rows: [{ uMax: 500, testV: 500, min: 1 }] }, 987), null);
});

test('ortak bara string sayısı, aynı MPPT’deki paralel string sayısından küçük olamaz: sigorta gereksinimi düşmez', () => {
  // elle: ISC MAX = 1,25 × 10,25 = 12,8125 A; (10 − 1) × 12,8125 = 115,3 A > 20 A
  const inverter = { inputsPerMppt: 10, Imax_mppt_A: 200, Isc_max_mppt_A: 200 };
  for (const parallelGroup of [null, 1, 9]) {
    const d = tasarim({ parallelGroup, inverter, config: { np: 10, mpptsUsed: 1 } });
    const r = checkDesign(d), k = kod(r, 'PV.REV')[0];
    assert.equal(k.ok, false, String(parallelGroup));
    assert.ok(Math.abs(k.value - 9 * 1.25 * 10.25) < 1e-6, String(k.value));
    const e = analyzePvElec(d, { fuse: { mode: 'none' } }, { sit: { lps: false } });
    assert.equal(e.groups[0].npRev, 10);
    assert.equal(kod(e, 'PVE.FUSE.NEED')[0].ok, false);
  }
  assert.equal(checkDesign(tasarim({ parallelGroup: 6 })).rev[0].np, 6, 'büyük ortak bara korunur');
});

test('TT topraklama: 0, eksi ya da olanaksız RA / IΔn / UL "uygun" vermez', () => {
  const tt = (x) => kod(analyzePvEarthing(tasarim(), { ac: { sys: 'TT' } }, { tt: x }, { sit: { lps: false } }), 'FV.TOPRAK.TT')[0].ok;
  assert.equal(tt({ RA: 100, IdN: 0.03, UL: 50 }), true); // 3 V
  assert.equal(tt({ RA: 100, IdN: 0.3, UL: 25 }), false); // 30 V > 25 V
  assert.equal(tt({ RA: 2000, IdN: 0.03, UL: null }), false); // 60 V > 50 V
  for (const x of [{ RA: 0, IdN: 0.03 }, { RA: -10, IdN: 0.03 }, { RA: 100, IdN: 0 }, { RA: 100, IdN: -0.03 }, { RA: -10, IdN: -0.03 }, { RA: 100, IdN: 0.03, UL: 500 }, { RA: 100, IdN: 0.03, UL: 0 }, { RA: 100, IdN: 0.03, UL: -5 }]) assert.equal(tt(x), null, JSON.stringify(x));
  assert.equal(tt({ RA: 2000, IdN: 0.03, UL: 500 }), false, '60 V her durumda 50 V üstünde');
});

test('OG bağlantı: 0 ya da eksi IE / ZE / r toprak potansiyel yükselmesini 0 V yapıp onaylamaz', () => {
  const og = (mv) => kod(analyzePvEarthing(tasarim(), { ac: { connection: 'OG' } }, { mv: { tf: 1, UTp: 100, ...mv } }, { sit: { lps: false } }), 'FV.TOPRAK.UTP')[0].ok;
  assert.equal(og({ IE: 100, ZE: 0.5 }), true); // 50 V ≤ 100 V
  assert.equal(og({ IE: 100, ZE: 5 }), false);
  assert.equal(og({ IE: 100, ZE: 5, r: 0 }), false, 'r = 0 yok sayılır (r = 1)');
  for (const mv of [{ IE: 0, ZE: 5 }, { IE: 100, ZE: 0 }, { IE: -100, ZE: 5 }, { IE: 100, ZE: -5 }]) assert.equal(og(mv), null, JSON.stringify(mv));
});

test('LENI: 0–1 dışındaki FO / FOC / FA / FD / FD,S ve eksi parazitik güç enerjiyi küçültmez, sonuç verilmez', () => {
  const z = (ek) => zoneEnergy({ name: 'B', A: 100, Pn: 1000, tD: 2000, tN: 500, control: 'elle', daylight: 'yok', ...ek });
  // elle: FOC = 1, FA = 0,4 → FO = 1 + 0,2 − 0,4 = 0,8; W_L = 1000 · 0,8 · 2500 / 1000 = 2000 kWh
  assert.ok(Math.abs(z({ FA: 0.4 }).WL - 2000) < 1e-9);
  for (const ek of [{ FA: 40 }, { FA: -0.1 }, { FOC: 80 }, { FO: -1 }, { FO: 40 }, { FD: 1.5 }, { FD: -1 }, { daylight: 'otomatik_karartma', FDS: 60, AD: 50 }, { daylight: 'otomatik_karartma', FDS: 0.6, AD: 500 }, { parasitic: 'guc', Ppc: -50, Pem: 0 }]) {
    const r = z(ek), k = JSON.stringify(ek);
    assert.equal(r.LENI, null, k); assert.equal(r.complete, false, k); assert.ok(r.issues.length, k);
    assert.equal(leni([ek].map((e) => ({ A: 100, Pn: 1000, tD: 2000, tN: 500, ...e }))).LENI, null, k);
  }
  assert.ok(z({ FA: 40 }).issues.some((x) => /FA = 40/.test(x)));
  assert.equal(z({ daylight: 'yok', FDS: 60 }).complete, true, 'kullanılmayan alan engellemez');
});

test('ani akım: sürücüsü bilinmeyen armatür varken devre "uygun" olmaz; bilinen parça aşıyorsa AŞIM kalır', () => {
  const lib = new Map([['A', { id: 'A', Ipeak: 20, tw: 200, P: 36 }], ['N', { id: 'N', P: 36 }]]);
  const mcb = { curve: 'B', In: 16 }; // eşik √2 · 3 · 16 = 67,9 A
  const st = (c) => circuitInrush(c, lib, mcb).status;
  assert.equal(st({ drivers: { A: 1 } }), 'ok');
  assert.equal(st({ drivers: { A: 1 }, noDriver: 9 }), 'unchecked');
  assert.equal(st({ drivers: { A: 1, Z: 5 } }), 'unchecked');
  assert.equal(st({ drivers: { A: 1, N: 5 } }), 'unchecked');
  assert.equal(st({ drivers: { A: 4 }, noDriver: 9 }), 'fail');
  assert.match(circuitInrush({ drivers: { A: 1 }, noDriver: 9 }, lib, mcb).text, /9 armatür/);
  const f = electricalFindings([{ key: 'P1/1', pano: 'P1', devre: '1', n: 10, P: 0, drivers: { A: 1 }, noDriver: 9 }], { lib, mcbOf: () => mcb });
  assert.ok(f.some((x) => x.severity === 'unchecked'));
});
