// GPT tam denetim 18, bulgu 5 ve 6: eksik iletken kaybı ya da sağlanmayan havalandırma koşulu "uygun" vermez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { iec60890, thermalAnalysis, panelLosses, fillDefaults, advice, deviceAmbient, missingLoss } from '../src/thermal.js';
import { newPanel, computePanel } from '../src/panel.js';

const near = (a, b, tol, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} ${a} ≠ ${b}`);

test('çıkış açıklığı girişin 1,1 katından küçük: havalandırmalı sonuç onaylanmaz', () => {
  // Ae = 0,32·1,4 + 1,28·0,9 + 1,28·0,5 + 2·0,64·0,9 = 3,392 m²
  const g = { W: 800, H: 1600, D: 400, arrangement: 'wall', P: 250, Ta: 35, Tlim: 55 };
  const iyi = iec60890({ ...g, vent: true, inlet: 200, outlet: 220 }), kotu = iec60890({ ...g, vent: true, inlet: 200, outlet: 20 }), yok = iec60890(g);
  near(iyi.Ae, 3.392, 1e-9);
  near(iyi.Tdev, 49.0, 0.05); assert.equal(iyi.okDev, true);
  near(yok.Tdev, 59.33, 0.05); assert.equal(yok.okDev, false);
  assert.equal(kotu.okDev, null); assert.match(advice(kotu)[0], /KONTROL EDİLEMEDİ.*1,1 katı/);
  assert.equal(deviceAmbient(kotu, [{ key: 'a', zTop: 800 }], { H: 1600 })[0].ok, null);
  assert.equal(iec60890({ ...g, P: 600, vent: true, inlet: 200, outlet: 20 }).okDev, false, 'bilinen aşım hata kalır');
});

test('yöntem aralığı dışı: bölme açıklığı doğrulanmadı, 4 bölme, 3150 A üstü, giriş < 50 cm², f > 10', () => {
  const g = { W: 800, H: 1600, D: 400, arrangement: 'wall', P: 50, Ta: 35, Tlim: 55 }, v = { ...g, vent: true, inlet: 200, outlet: 250 };
  assert.equal(iec60890({ ...v, partitions: 1 }).okDev, null);
  assert.equal(iec60890({ ...v, partitions: 1, partOpen: true }).okDev, true);
  assert.equal(iec60890({ ...g, partitions: 3 }).okDev, true);
  assert.equal(iec60890({ ...g, partitions: 4 }).okDev, null);
  assert.equal(iec60890({ ...g, Itot: 3200 }).okDev, null);
  assert.equal(iec60890({ ...v, inlet: 20 }).okDev, null);
  // havalandırmalı, f = 2^1,35 / (0,4·0,5) = 2,549 / 0,2 = 12,7 > 10: c eğrinin son değerinden büyüktür
  const f = { W: 400, H: 2000, D: 500, arrangement: 'free', P: 50, Ta: 35, Tlim: 55, vent: true, inlet: 200, outlet: 250 };
  near(iec60890(f).f, 12.746, 0.01); assert.equal(iec60890(f).okDev, null); assert.equal(iec60890({ ...f, cManual: 1.7 }).okDev, true);
});

const pano = (o = {}, r = {}) => ({ ...newPanel(), name: 'A', ks: 1, U: 400, U1: 230, main: 40, mainIn: 40, feeder: { cable: 'NYY 5x10', L: 10, S: 10, mat: 'Cu', ...o },
  circuits: [{ no: '1', desc: 'Priz', kind: 'priz', phase: 'L1', P: 3, cos: 1, L: 10, S: 2.5, mat: 'Cu', cable: 'NYM 3x2,5', In: 16, curve: 'B', rcd: '30', rcdType: 'A', ...r }] });
const isil = (p, st = {}) => thermalAnalysis(p, computePanel(p), fillDefaults({ Tlim: 38.7, ...st }));

test('besleme kesiti silinince kayıp düşer ama sonuç onaylanmaz', () => {
  assert.equal(isil(pano()).r.okDev, false);
  const a = isil(pano({ S: '', cable: '' }));
  assert.ok(a.r.Tdev < 38.7); assert.equal(a.r.okDev, null); assert.match(missingLoss(a.r), /Besleme iletkeni pano içi —/);
  const s = a.losses.rows.find((x) => x.key === 'feed'); assert.equal(s.eksik, true); assert.equal(s.P, 0);
  // elle kayıp yazılırsa ya da satır kapatılırsa eksik değildir
  assert.equal(isil(pano({ S: '', cable: '' }), { overrides: { feed: { P: 1 } }, Tlim: 55 }).r.okDev, true);
  assert.equal(isil(pano({ S: '', cable: '' }), { overrides: { feed: { off: true } }, Tlim: 55 }).r.okDev, true);
  assert.equal(isil(pano({ S: '', cable: '' }), { LwFeed: 0, Tlim: 55 }).r.okDev, true, 'pano içi boy 0: kayıp yok');
});

test('devre kesiti, paralel besleme sayısı ve bara ölçüsü eksik ya da kesirli', () => {
  const g = { Tlim: 55 };
  assert.equal(isil(pano(), g).r.okDev, true);
  assert.equal(isil(pano({}, { S: '', cable: '' }), g).r.okDev, null);
  assert.equal(isil(pano({ n: 1.5 }), g).r.okDev, null);
  assert.equal(isil(pano({ n: 2 }), g).r.okDev, true);
  const bus = (b) => isil(pano(), { ...g, bus: { on: true, size: '30x5', n: 1, ...b } });
  assert.equal(bus({}).r.okDev, true); assert.equal(bus({ size: '' }).r?.okDev ?? null, null); assert.equal(bus({ n: 1.5 }).ok, false);
  // akımı bilinmeyen devrenin yalnız cihaz kaybı elle yazıldı: iletken kaybı hâlâ bilinmiyor
  const p = pano({}, { P: '' });
  if (computePanel(p).rows[0].I == null) assert.equal(isil(p, { ...g, overrides: { 'c:1': { P: 2 } } }).r.okDev, null);
  else assert.fail('örnek: akım bilinmiyor olmalı');
  assert.ok(panelLosses(pano(), computePanel(pano()), fillDefaults({})).rows.every((r) => !r.eksik));
});
