// GES verim motoru inceleme düzeltmeleri (Dalga 3B, pvyield-fix): ondalık virgül, OND eşik birimi, çok yıllı yük, ömür projeksiyonu
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLoadCsv, alignLoad, detectSep } from '../src/pv/selfuse.js';
import { ondExtras, makeInverterModel } from '../src/pv/inverter.js';
import { runYield } from '../src/pv/yield.js';

const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m || ''} ${a} ≠ ${b} (±${tol})`);

test('Yük CSV: başlıksız tek sütun ondalık virgül ayraç sanılmaz', () => {
  const a = parseLoadCsv(Array.from({ length: 24 }, () => '0,55').join('\n'));
  near(a.values[0], 0.55, 1e-12, 'değer');
  near(a.annual_kWh, 0.55 * 24 * 365, 1e-6, 'yıllık');
  const b = parseLoadCsv(Array.from({ length: 8760 }, (_, i) => (i % 3 ? '1,25' : '2,5')).join('\n'));
  near(b.values[0], 2.5, 1e-12); near(b.values[1], 1.25, 1e-12);
  near(b.annual_kWh, 2920 * 2.5 + 5840 * 1.25, 1e-6);
  assert.equal(detectSep(['0,55', '1,2']), null);
  // ardışık sıra no + değer: iki sütun kalır
  assert.equal(detectSep(['1,5', '2,7', '3,4', '4,9']), ',');
  const c = parseLoadCsv(['1,5', '2,7', '3,4', ...Array.from({ length: 21 }, (_, i) => `${i + 4},6`)].join('\n'));
  near(c.values[0], 5, 1e-12, 'sıra no sütunu atlanır');
  // `;` ayraçlı ondalık virgül değişmez
  assert.equal(detectSep(['a;0,5', 'b;1,5']), ';');
  assert.equal(detectSep(['zaman,yük', '2023-01-01 00:00,0']), ',');
});

const OND = (ps) => ['PVObject_=pvGInverter', '  PVObject_Converter=pvConverter', '    PNomConv=250.000', `    PSeuil=${ps}`, '    Night_Loss=5.00', '  End of pvConverter', 'End of PVObject pvGInverter'].join('\n');

test('OND: PSeuil W cinsinden okunur; olağan dışı eşik yok sayılır', () => {
  const ex = ondExtras(OND('500.0'));
  near(ex.Pthresh_W, 500, 1e-9); near(ex.nightLoss_W, 5, 1e-12);
  const inv = makeInverterModel({ Pac_nom_W: 250000, eta_euro_pct: 98.5 }, { model: 'flat', Pthresh_W: ex.Pthresh_W });
  assert.equal(inv.Pth, 500);
  assert.ok(inv.step(200000).pac > 0);
  assert.equal(inv.step(400).pac, 0);
  const bad = makeInverterModel({ Pac_nom_W: 250000, eta_euro_pct: 98.5 }, { model: 'flat', Pthresh_W: 500000 });
  assert.equal(bad.Pth, 0, 'Pac_nom üstü eşik yok sayılır');
  assert.ok(bad.notes.some((n) => /eşik/.test(n)));
  near(bad.step(200000).pac, 200000 * 0.985, 1e-6);
  assert.equal(bad.step(200000).lossThresh, 0);
});

test('Yük CSV: çok yıllı seri toplanmaz, ortalanır', () => {
  const rows = ['zaman;yük kWh'];
  const t0 = Date.UTC(2023, 0, 1);
  for (let i = 0; i < 17520; i++) {
    const d = new Date(t0 + i * 3600000);
    rows.push(`${d.toISOString().slice(0, 16).replace('T', ' ')};1`);
  }
  const L = parseLoadCsv(rows.join('\n'), { tz: 0 });
  assert.equal(L.n, 17520);
  near(L.annual_kWh, 17520 / (17520 / 8760), 1e-6, 'yıllık ortalama');
  assert.ok(L.warnings.some((w) => /yıl kapsıyor/.test(w)));
  const prodT = Float64Array.from({ length: 8760 }, (_, i) => Date.UTC(2023, 0, 1) + i * 3600000 + 1800000);
  const al = alignLoad(L, { t: prodT, n: 8760, stepH: 1, tz: 0 });
  near(al.values.reduce((s, v) => s + v, 0), 8760, 1e-6, 'hizalanmış toplam ≈ 1 yıl');
  assert.equal(al.missing, 0);
  // tek yıllık seride uyarı yok
  const one = parseLoadCsv(rows.slice(0, 8761).join('\n'), { tz: 0 });
  assert.ok(!one.warnings.some((w) => /yıl kapsıyor/.test(w)));
  near(one.annual_kWh, 8760, 1e-9);
});

// kurgusal kısa iklim verisi (gündüz sabit ışınım)
function tinyWeather() {
  const n = 8760, t = new Float64Array(n), ghi = new Float64Array(n), dni = new Float64Array(n), dhi = new Float64Array(n), tAir = new Float64Array(n), ws = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    t[i] = Date.UTC(2023, 0, 1) - 3 * 3600000 + i * 3600000 + 1800000;
    const h = i % 24;
    const g = h >= 8 && h <= 16 ? 600 * Math.sin((Math.PI * (h - 7)) / 10) : 0;
    ghi[i] = g; dni[i] = g * 0.8; dhi[i] = g * 0.3; tAir[i] = 15; ws[i] = 2;
  }
  return { n, t, ghi, dni, dhi, tAir, ws, stepMin: 60, meta: { lat: 39, lon: 32, tz: 3, elev: 900, name: 'kurgusal' } };
}

test('Ömür projeksiyonu: sabit terimler (gece tüketimi, trafo P0) yaşlanmayla ölçeklenmez', () => {
  const W = tinyWeather();
  const sys = { simple: { Pdc_W: 100000, Pac_W: 90000, etaNom: 0.97 } };
  const base = { plane: { tilt: 30, surfAz: 180, model: 'isotropic' }, dc: { model: 'pvwatts' }, inv: { model: 'pvwatts', nightLoss_W: 50 } };
  const L0 = { soiling_pct: 0, quality_pct: 0, lid_pct: 0, mismatch_pct: 0, dcWiring_pct: 0, acWiring_pct: 0, availability_pct: 0, otherDc_pct: 0, transformer: { Sn_kVA: 100, P0_W: 180, Pk_W: 1250, energized: 'always' } };
  const r3 = runYield(W, sys, { ...base, losses: { ...L0, year: 3, degradation_pct_yr: 5 } });
  const r1 = runYield(W, sys, { ...base, losses: { ...L0, year: 1, degradation_pct_yr: 5 } });
  near(r3.lifetime[2].E, r3.annual.E_grid, 1e-6 * Math.abs(r3.annual.E_grid), 'benzetim yılı korunur');
  // 1. yıl projeksiyonu, 1. yıl benzetimine eski (tümünü ölçekleyen) yöntemden daha yakın olmalı
  const naive = r3.annual.E_grid / 0.95 ** 2;
  const errNew = Math.abs(r3.lifetime[0].E - r1.annual.E_grid), errOld = Math.abs(naive - r1.annual.E_grid);
  assert.ok(errNew < errOld, `yeni ${errNew} < eski ${errOld}`);
  // sabit kısım: yaşlanma %100 olsa bile kalan = sabit terimler (negatif)
  const last = r3.lifetime[r3.lifetime.length - 1].E;
  assert.ok(last < r3.lifetime[0].E);
});
