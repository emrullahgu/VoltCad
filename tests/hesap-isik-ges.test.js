// Aydınlatma, acil aydınlatma, LENI ve GES: eksik / boş / olanaksız girdi "uygun" kararı veremez.
// Üç sonuç: uygun (true) · uygun değil (false) · kontrol edilemedi (null, eksik girdinin adıyla).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { birlesik, kararImi, kararMetni, pozitif, sayi, sinir } from '../src/karar.js';
import { prepareScene } from '../src/light/illum.js';
import { antiPanic, emergencyTypes, emphasisCheck, evalRoute, glareCheck, highRisk, sampleEmergencyType, summaryLine, toFindings } from '../src/light/emergency.js';
import { placeEmergency, placementSummary } from '../src/light/emerg-auto.js';

const yakin = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `beklenen ${b}, bulunan ${a}`);

test('karar: boş ve null 0 sayılmaz, denetlenmemiş alt denetim "uygun" vermez', () => {
  for (const v of ['', ' ', null, undefined, NaN, Infinity, 'abc', true, {}]) assert.equal(sayi(v), null, String(v));
  assert.equal(sayi('1,5'), 1.5); assert.equal(sayi(0), 0); assert.equal(pozitif(0), null);
  assert.equal(sinir(null, '≥', 0), null); assert.equal(sinir('', '≤', 5), null); assert.equal(sinir(3, '≤', null), null);
  assert.equal(sinir(3, '≤', 5), true); assert.equal(sinir(6, '≤', 5), false); assert.equal(sinir(Infinity, '≤', 40), false);
  assert.equal(birlesik([]), null); assert.equal(birlesik([{ ok: true }, { ok: null }]), null);
  assert.equal(birlesik([{ ok: null }, { ok: false }]), false); assert.equal(birlesik([{ ok: true }, true]), true);
  assert.equal(birlesik([{ ok: true }, {}]), null);
  assert.deepEqual([true, false, null].map((x) => kararImi(x)), ['✓', '✗', '?']);
  assert.equal(kararMetni(undefined), 'kontrol edilemedi');
});

// ------------------------------------------------------------------ acil aydınlatma

const normalTip = (F = 1200) => { const T = sampleEmergencyType(F, 'A1'); delete T.emergency; T.sample = false; return T; };
const YOL = { pts: [[0, 0], [12, 0]], width: 2, label: 'K1' };
const dizi = (T) => [2, 6, 10].map((x) => ({ x, y: 0, z: 2.8, typeId: 'A1', type: T }));

test('acil: Φ_acil / BLF girilmemişse kaçış yolu, anti-panik, yüksek risk ve vurgu "uygun" olmaz', () => {
  const [bos] = emergencyTypes([normalTip()], {});
  assert.equal(bos.em.src, 'yok');
  const sc = prepareScene(dizi(bos), [bos], { MF: 0.8 });
  const ring = [0, -2, 12, -2, 12, 2, 0, 2];
  const R = [evalRoute(sc, YOL), antiPanic(sc, { ring }), highRisk(sc, { ring, Etask: 100 }), emphasisCheck(sc, [{ x: 2, y: 0, kind: 'yangin' }])[0]];
  assert.ok(R[0].Emin > 5 && R[1].Emin > 5, 'tam akıyla bol bol yeter');
  for (const r of [R[0], R[1], R[3]]) assert.equal(r.ok, null, r.kind);
  assert.notEqual(R[2].ok, true);
  assert.equal(R[3].checks[0].ok, true, 'uzaklık akıya bağlı değildir');
  const f = toFindings(R);
  assert.ok(f.some((x) => x.code === 'EM.KACIS.MERKEZ' && x.severity === 'unchecked' && /A1.*Φ_acil.*BLF/.test(x.message)));
  assert.ok(!f.some((x) => x.code.startsWith('EM.KACIS') && x.severity === 'error'));
  assert.match(summaryLine(R[0]), /KONTROL EDİLEMEDİ.*BLF/);
  assert.ok(!summaryLine(R[0]).includes('✓'));

  // aynı tip BLF = 1 girilince karar verilir ve sayılar aynıdır
  const [tam] = emergencyTypes([normalTip()], { A1: { blf: 1 } });
  const t1 = evalRoute(prepareScene(dizi(tam), [tam], { MF: 0.8 }), YOL);
  assert.equal(t1.ok, true); yakin(t1.Emin, R[0].Emin, 1e-9);
  assert.match(summaryLine(t1), /✓/);
});

test('acil: tam akıyla bile yetmeyen yol "uygun değil"; akısı bilinen armatür tek başına yetiyorsa Emin uygundur', () => {
  const [az] = emergencyTypes([normalTip(20)], {});
  assert.equal(evalRoute(prepareScene(dizi(az), [az]), YOL).ok, false);
  const [bil] = emergencyTypes([{ ...normalTip(), id: 'B' }], { B: { blf: 0.5 } });
  const [yok] = emergencyTypes([normalTip()], {});
  const sc = prepareScene([...[2, 6, 10].map((x) => ({ x, y: 0, z: 2.8, typeId: 'B', type: bil })), { x: 4, y: 0, z: 2.8, typeId: 'A1', type: yok }], [], {});
  const r = evalRoute(sc, YOL);
  assert.deepEqual(r.checks.map((c) => c.ok), [true, true, null]);
  assert.equal(r.ok, null);
});

test('acil: hesap noktası kalmayan alan, kamaşma ve Ra eksikliği kontrol edilemedi olur', () => {
  const [bos] = emergencyTypes([normalTip(6000)], {});
  const sc = prepareScene(dizi(bos), [bos]);
  assert.equal(antiPanic(sc, { ring: [0, 0, 0.8, 0, 0.8, 0.8, 0, 0.8] }).ok, null);
  const g = glareCheck(dizi(bos));
  assert.ok(g[0].Imax > g[0].limit); assert.equal(g[0].ok, null);
  assert.equal(toFindings(g)[0].severity, 'unchecked');
  assert.equal(glareCheck(dizi(emergencyTypes([normalTip(100)], {})[0]))[0].ok, true, 'üst sınır sınırın altındaysa kesin uygundur');
  assert.equal(toFindings([{ kind: 'ra', typeId: 'A1', value: null, limit: 40 }])[0]?.severity, 'unchecked');
});

test('acil yerleşim: acil akı yokken aralık hesaplanmaz; mevcut armatürün akısı yoksa özet "bulgu yok" demez', () => {
  const [bos] = emergencyTypes([normalTip()], {});
  assert.throws(() => placeEmergency({ routes: [YOL], type: bos }), /BLF/);
  const ornek = emergencyTypes([sampleEmergencyType()], {})[0];
  const tam = placeEmergency({ routes: [YOL], type: ornek });
  assert.equal(tam.ok, true); assert.match(placementSummary(tam, [YOL]), /bulgusu yok/);
  const r = placeEmergency({ routes: [YOL], type: ornek, existing: [{ x: 6, y: 0, z: 2.8, typeId: 'A1', type: bos }] });
  assert.equal(r.ok, null); assert.match(placementSummary(r, [YOL]), /kontrol edilemedi/);
});
