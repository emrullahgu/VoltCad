// Bağımsız denetim (tam 18): toprak arızası akımı Ik maks'tan büyükse faz eğrileri, G'si olmayan alt cihaz, yinelenen kimlikte aynı sonuç.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newTccDevice } from '../src/tcc/devices.js';
import { evaluatePair } from '../src/tcc/coord.js';
import { cableOverlay, motorOverlay } from '../src/tcc/overlays.js';
import { DEFAULT_STUDY, normalizeStudy, runStudy, newOverlay } from '../src/tcc/study.js';

const study = (o) => normalizeStudy({ ...DEFAULT_STUDY(), ...o });
const mcb = (curve, In, o = {}) => newTccDevice('MCB-60898', { curve, In, ...o });
const etu = (In, settings) => newTccDevice('ETU-LSIG', { In, settings });

test('Toprak arızası akımı Ik maks\'tan büyükse faz eğrileri o akıma kadar karşılaştırılır', () => {
  // C125 en erken 5·125 = 625 A'de ani açar; Ik3 = 500 A'de ayrık, Ik1 = 900 A'de değil
  const run = (Ik) => runStudy(study({ devices: [mcb('C', 125), mcb('B', 10)], Ik })).pairs[0];
  assert.equal(run({ max: 500, min: '', earth: '' }).level, 'tam');
  assert.equal(run({ max: 500, min: '', earth: 450 }).level, 'tam', 'küçük toprak arızası akımı sonucu değiştirmez');
  const p = run({ max: 500, min: '', earth: 900 });
  assert.equal(p.level, 'kısmi'); assert.ok(Math.abs(p.Is - 625) < 2); assert.match(p.text, /900 A/); assert.match(p.text, /Ik1 maks/);
  assert.notEqual(run({ max: '', min: '', earth: 900 }).level, 'tam', 'Ik maks yine bilinmiyor');
});
test('Kablo kontrolü de büyük olan akımla yapılır; ters aralık yine değerlendirilmez', () => {
  // C125, 3 kA ve 9 kA: I²t sınırı 2·I²·0,1; 35 mm² Cu PVC k²S² = 16,2·10⁶ → 9 kA'de 16,2·10⁶ A²s'yi aşar
  const run = (Ik) => runStudy(study({ devices: [mcb('C', 125, { icn3: 10000 })], overlays: [newOverlay('cable', { S: 35 })], Ik })).checks[0].items;
  assert.ok(run({ max: 1000, min: '', earth: 9000 }).some((x) => x.key === 'Ik maks' && /9000 A/.test(x.text)));
  assert.ok(run({ max: 1000, min: 2000, earth: 9000 }).every((x) => x.key !== 'Ik maks'));
});
test('Üst cihazda G var, altta yok: toprak arızası alt cihazın faz eğrisiyle karşılaştırılır', () => {
  // üst G 0,2·2500 = 500 A, −%10 → 450 A'de en erken 0,09 s; gG yerine TM 250 A 450 A'de dakikalarca açmaz
  const up = etu(2500, { Ig: 0.2, tg: 0.1, Isd: 8, tsd: 0.3, Ii: null }), tm = newTccDevice('TM-60947', { In: 250 });
  const run = (dn, Ik, o = {}) => runStudy(study({ devices: [up, dn], Ik, ...o })).pairs[0];
  const a = run(tm, { max: 10000, min: '', earth: 8000 });
  assert.equal(a.res.level, 'tam'); assert.equal(a.res.ground.level, 'yok'); assert.ok(Math.abs(a.res.ground.Is - 450) < 1); assert.equal(a.level, 'yok');
  assert.match(a.text, /alt cihazda G açması yok/); assert.match(a.textOut, /alt cihazda G açması yok/);
  // arıza akımı alt cihazı çalıştırmıyor ama üst G'yi çalıştırıyor: kesin seçici değil (A / kA karışıklığında, 5 A, yine kontrol edilemedi)
  assert.equal(run(tm, { max: 10000, min: '', earth: 1000 }).res.ground.level, 'yok'); assert.equal(run(newTccDevice('TM-60947', { In: 630 }), { max: 20000, min: '', earth: 600 }).res.ground.level, 'yok');
  assert.equal(run(tm, { max: 10000, min: '', earth: 5 }).res.ground.level, 'bilinmiyor');
  // B10: 50 A'de ani açar, 450 A'ye gelmeden: gerçekten seçici olan çift bozulmaz
  assert.equal(run(mcb('B', 10), { max: 10000, min: '', earth: 8000 }).level, 'tam');
  const c = run(mcb('B', 10), { max: 10000, min: '', earth: '' }); assert.equal(c.level, 'bilinmiyor'); assert.match(c.text, /Ik1 maks\) girilmedi/);
  // üreticinin "T" değeri faz içindir
  assert.equal(run(tm, { max: 10000, min: '', earth: 8000 }, { table: [{ up: up.name, down: tm.name, total: true }] }).level, 'yok');
  // eğrisi girilmemiş gG: standart sınır (gG 100 A, 5 s'de en çok 580 A) → 450 A'de 5 s'den geç; gG 16 A 150 A'de 0,1 s içinde
  const g = (In) => newTccDevice('FUSE', { In }), q = evaluatePair(up, g(100), { Ikmax: 10000, Ikearth: 8000 }); assert.equal(q.ground.level, 'yok');
  // G'si olmayan üst cihaz: karşılaştırılacak G yok
  assert.equal(evaluatePair(etu(2500, { Ig: null }), tm, { Ikmax: 10000 }).ground, null);
});
test('Yinelenen kimlik: aynı dosya iki kez açılınca aynı sonuç çıkar, bağlar ilk cihazda kalır', () => {
  const a = mcb('C', 125), b = { ...structuredClone(mcb('B', 10)), id: a.id }, c = { ...structuredClone(mcb('B', 6)), id: a.id }, ov = newOverlay('cable', { dev: a.id });
  const raw = JSON.stringify({ ...DEFAULT_STUDY(), devices: [a, b, c], overlays: [ov] }), ac = (s) => JSON.stringify(normalizeStudy(JSON.parse(s)));
  const bir = ac(raw), q = JSON.parse(bir);
  assert.equal(ac(raw), bir); assert.equal(ac(bir), bir, 'kaydedilip yeniden açılınca değişmez');
  assert.equal(q.devices.length, 3); assert.equal(new Set(q.devices.map((d) => d.id)).size, 3); assert.equal(q.overlays[0].dev, q.devices[0].id); assert.equal(q.devices[0].name, 'C125');
});

test('PANO cetveli ve BOYUTLANDIR da üst cihazın toprak açmasını (G) görür: denetlenemeyen çift "tam" sayılmaz', async () => {
  const { selectivity, levelText } = await import('../src/selectivity.js');
  const { newTccDevice } = await import('../src/tcc/devices.js');
  const etu = (x) => newTccDevice('ETU-LSIG', { In: 2500, settings: { Ir: 1, tr: 12, Isd: 8, tsd: 0.3, Ii: 12, ...x } }), b10 = { kind: 'MCB', curve: 'B', In: 10 };
  assert.equal(selectivity(etu({ Ig: null }), b10, 5000).level, 'tam');
  const s = selectivity(etu({ Ig: 0.2, tg: 0.4 }), b10, 5000);
  assert.notEqual(s.level, 'tam'); assert.match(levelText(s), /Toprak arızası \(G\): kontrol edilemedi.*Ik1 maks/);
  const v = selectivity(etu({ Ig: 0.2, tg: 0.1 }), { kind: 'MCCB', In: 250, Ii: 2500 }, 20000);
  assert.equal(v.level, 'yok'); assert.match(levelText(v), /Toprak arızası \(G\): seçici değil/);
});

test('Kaplama: kesirli paralel iletken yuvarlanmaz, yazılmış 0 / eksi motor akımı ve 1\'den büyük cos φ sessizce geçilmez', () => {
  assert.match(cableOverlay({ S: 95, n: 1.5 }).error, /tam sayı olmalı.*1\.5/); assert.ok(cableOverlay({ S: 95, n: 2 }).kS > 0); assert.ok(cableOverlay({ S: 95, n: '' }).kS > 0);
  for (const o of [{ In: 0 }, { In: -5 }, { In: '', cos: 8.5 }]) assert.ok(motorOverlay({ P: 30, ...o }).error, JSON.stringify(o));
  assert.ok(motorOverlay({ In: '', P: 30 }).In > 0); assert.equal(motorOverlay({ In: 20.5, P: 30 }).In, 20.5);
});

test('"Ik1 maks, toprak" alanına yapıştırılan "2,5" 2500 A\'dir; NaN saklanmaz', async () => {
  const { setup, openDialog, change } = await import('./_diyalog.js'), { openWindow } = await import('../src/ext/tccview.js'), { newPanel } = await import('../src/panel.js');
  const host = setup([Object.assign(newPanel(), { name: 'P', circuits: [] })]); host.project().ext = { tcc: { devices: [mcb('C', 125)], Ik: { max: 3000, min: '', from: 'elle', panel: '' } } };
  const box = await openDialog(host, openWindow), yaz = async (k, v) => { await change(box.querySelectorAll(`[data-ik="${k}"]`)[0], v); return host.project().ext.tcc.Ik[k]; };
  assert.equal(await yaz('earth', '2,5'), 2500); assert.equal(await yaz('max', '6,25'), 6250);
  assert.equal(await yaz('earth', '0'), 2500, 'kabul edilmeyen değer eskisini silmez'); assert.equal(await yaz('earth', ''), '');
});
