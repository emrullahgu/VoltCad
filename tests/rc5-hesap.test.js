// rc5: bağımsız Rust karşılaştırmasında bulunan hesap hataları (döngü empedansı, 125 A üstü cihaz, ısıl dayanım, Ik, harmonik)
import test from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject } from '../src/panel.js';
import { dimensionProject } from '../src/net/dimension.js';
import { shortCircuitCalc } from '../src/agent/tools/elec-sc.js';

const pano = (o = {}, circuits = []) => ({ ...newPanel(), sys: 'TN-S', Ze: 0.05, supply: 'trafo', ...o, feeder: { cable: 'NYY 5x16', L: 0, S: 16, mat: 'Cu', ...(o.feeder || {}) }, circuits });
const devre = (o = {}) => ({ no: '1', desc: 'Isıtıcı', kind: 'diger', phase: '3F', P: 30, cos: 1, L: 117, S: 16, cable: 'NYY 5x16', curve: 'C', In: 63, rcd: false, ...o });
const yakin = (a, b, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${a} ≠ ${b}`);
const boyut = (list, settings = {}) => dimensionProject({ list, source: null }, { settings: { onlyIncrease: true, ...settings } });

test('döngü empedansı: XLPE 90 °C → c = 1,28; PVC 1,2 aynı kalır (satır, besleme, BOYUTLANDIR)', () => {
  const R = (c, L, S) => Math.hypot((2 * c * L) / (56 * S), (2 * 0.08 * L) / 1000);
  const satir = (cable) => computeProject([pano({}, [devre({ cable })])]).get('TP-1').rows[0].loop;
  const x = satir('N2XH 5x16'), p = satir('NYY 5x16');
  yakin(x.Zs, 0.05 + R(1.28, 117, 16)); yakin(p.Zs, 0.05 + R(1.2, 117, 16));
  assert.equal(p.ok, true); assert.equal(x.ok, false); // 63·10·Zs: PVC < 230 V, XLPE > 230 V
  // besleme kablosundan türetilen Ze ve üst panodaki çıkış satırı
  const zincir = (cable) => computeProject([pano({ Ze: 0.1 }), pano({ name: 'TP-2', parent: 'TP-1', Ze: '', feeder: { cable, L: 80, S: 25 } }, [devre({ L: 10 })])]);
  const zx = zincir('N2XH 5x25'), zp = zincir('NYY 5x25');
  yakin(zx.get('TP-2').Ze, 0.1 + R(1.28, 80, 25)); yakin(zp.get('TP-2').Ze, 0.1 + R(1.2, 80, 25));
  yakin(zx.get('TP-1').rows[0].loop.Zs, 0.1 + R(1.28, 80, 25));
  const d = (cable) => boyut([pano({}, [devre({ cable, sizeLock: true })])]).rows[0].criteria.c3.Zs;
  yakin(d('N2XH 5x16'), x.Zs); yakin(d('NYY 5x16'), p.Zs);
  // asistan: zincir kipinde yalıtım döngüye de girer
  const z = (insulation) => shortCircuitCalc(null, { mode: 'chain', source: { Sr_kVA: 400, uk_pct: 4 }, cables: [{ L_m: 100, S_mm2: 25, insulation }] }).nodes[1].Ze_ohm;
  assert.ok(z('XLPE') > z('PVC') * 1.05);
});
