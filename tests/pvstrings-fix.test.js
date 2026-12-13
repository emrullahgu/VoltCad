// Dalga 2e-6 inceleme düzeltmeleri: kayıt K_I önerisi, öneri tablosunda Np üst sınırı (50) kaldırıldı,
// öneri hesabının başarımı (sıralı tampon), PAN okuyucuda girintiye göre eksik "End of" toleransı.
// Örnek veriler kurgusaldır (tests/pvstrings-fixtures.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stringLimits, checkDesign, stringOptions, iscMax, normalizeDesign, DEFAULTS } from '../src/pv/strings.js';
import { readPan, readOnd, parsePvObjects } from '../src/pv/import-panond.js';
import { MOD, INV, SITE, PAN_TEXT, OND_TEXT } from './pvstrings-fixtures.js';
import { budget } from './_env.js';

const close = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);

test('K_I: modül kaydının kI önerisi kullanılır; elle girilen değer önceliklidir', () => {
  assert.equal(DEFAULTS.opts.kI, null);
  const L = stringLimits({ ...MOD, kI: 1.4 }, INV, SITE, {});
  assert.equal(L.kI, 1.4);
  close(L.iscMax, 14.35); // 1,4 · 10,25 A
  assert.deepEqual(L.npMax, [2, 2]); // floor(32 / 14,35) = 2
  const r = checkDesign({ module: { ...MOD, kI: 1.4 }, inverter: INV, site: SITE, config: { ns: 20, np: 2 } });
  assert.equal(r.limits.kI, 1.4);
  assert.equal(r.checks.filter((c) => c.code === 'PV.KI').length, 0); // kayıt değeri ≥ 1,25: uyarı yok
  // elle girilen değer kaydın önüne geçer
  assert.equal(stringLimits({ ...MOD, kI: 1.4 }, INV, SITE, { kI: 1.3 }).kI, 1.3);
  assert.equal(checkDesign({ module: { ...MOD, kI: 1.4 }, inverter: INV, site: SITE, opts: { kI: 1.5 }, config: { ns: 20, np: 1 } }).limits.kI, 1.5);
  // kayıt yoksa 1,25; kayıtta 1,25'ten küçük değer yükseltilir ve uyarılır
  assert.equal(iscMax(MOD, {}).kI, 1.25);
  assert.equal(normalizeDesign({}).opts.kI, null);
  const lo = checkDesign({ module: { ...MOD, kI: 1.1 }, inverter: INV, site: SITE, config: { ns: 20, np: 1 } });
  assert.equal(lo.limits.kI, 1.25);
  const w = lo.checks.find((c) => c.code === 'PV.KI');
  assert.ok(w && w.ok === false && /modül kaydında/.test(w.message));
  // öneri tablosu da kayıt K_I'sini kullanır
  assert.equal(stringOptions({ ...MOD, kI: 1.4 }, INV, SITE, {}).limits.kI, 1.4);
});

test('stringOptions: Np 50 ile sınırlı değil (merkezi evirici hedef DC/AC oranına ulaşır)', () => {
  const big = { Vdc_max_V: 1500, Vmppt_min_V: 850, Vmppt_max_V: 1300, nMppt: 1, Isc_max_mppt_A: 3000, Imax_mppt_A: 2000, Pac_nom_W: 1e6 };
  const o = stringOptions({ ...MOD, Pmax_W: 550 }, big, SITE, {});
  assert.deepEqual(o.limits.npMax, [234]); // floor(3000 / 12,8125)
  const b = o.options[0];
  assert.equal(b.status, 'ok');
  assert.ok(b.np > 50);
  assert.ok(Math.abs(b.ratio - 1.15) < 0.02, String(b.ratio));
  assert.equal(o.total, (o.limits.nMax - o.limits.nMin + 1) * 234);
});

test('stringOptions: uç girdilerde hızlı (64 MPPT, küçük Voc) ve sıralama kararlı', () => {
  const t0 = Date.now();
  const r = stringOptions({ ...MOD, Voc_V: 5, Vmp_V: 4, Imp_A: 9, Isc_A: 10 }, { ...INV, nMppt: 64, Isc_max_mppt_A: 100, inputsPerMppt: undefined }, SITE, {}, { max: 12 });
  assert.ok(Date.now() - t0 < budget(300), `${Date.now() - t0} ms`);
  assert.equal(r.options.length, 12);
  assert.ok(r.total > 50000);
  // sonuçlar: uyarısızlar önce, hedefe uzaklık artan
  for (let i = 1; i < r.options.length; i++) {
    const a = r.options[i - 1], b = r.options[i];
    if (a.status === b.status) assert.ok(Math.abs(a.ratio - 1.15) <= Math.abs(b.ratio - 1.15) + 1e-12);
    else assert.equal(a.status, 'ok');
  }
  // küçük örnekte önceki tam sıralama sonucu korunur
  const s = stringOptions(MOD, INV, SITE, {}, { max: 5 });
  assert.equal(s.total, 60);
  assert.deepEqual([s.options[0].ns, s.options[0].np, s.options[0].mpptsUsed], [14, 2, 2]);
  assert.ok(s.options.every((x) => !('ok' in x)));
});

test('PAN: kapanmamış pvCommercial bloğu girintiye göre kapanır, kök STC değerleri okunur', () => {
  const r = readPan(PAN_TEXT.replace('End of PVObject pvCommercial', ''));
  assert.deepEqual(r.errors, []);
  assert.deepEqual([r.record.pv.Pmax_W, r.record.pv.Voc_V, r.record.pv.Isc_A], [400, 49.5, 10.25]);
  assert.equal(r.record.manufacturer, 'Ornek Gunes');
  assert.ok(r.warnings.some((w) => /kapanmamış alt nesne/.test(w)));
  // girintisiz dosyada (sınır belirlenemez) önceki davranış korunur: anahtarlar alt nesnede kalır
  const flat = parsePvObjects('PVObject_=pvModule\nPNom=300\nPVObject_Commercial=pvCommercial\nModel=X\n');
  assert.equal(flat.root.children[0].props.model, 'X');
});

test('PAN/OND: "End of PVObject pv<ad>" satırı eşleşir (uyarı yok)', () => {
  const { root, warnings } = parsePvObjects(OND_TEXT);
  assert.deepEqual(warnings, []);
  const conv = root.children.find((c) => c.type === 'pvConverter');
  assert.equal(conv.children.length, 3);
  assert.ok(!('nbinputs' in conv.props)); // pvConverter doğru kapandı
  assert.equal(readOnd(OND_TEXT).warnings.some((w) => /eşleşmeyen/.test(w)), false);
  assert.deepEqual(parsePvObjects(PAN_TEXT).warnings, []);
});
