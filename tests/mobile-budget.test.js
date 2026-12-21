// mobil-bellek (Dalga 4C): karar tablosu, işçi koruyucusu ve ayrıştırma sonrası işçi sonlandırma.
// Saf modüller: src/mobile/budget.js, src/mobile/parserguard.js · İşçi: src/parser.worker.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TIERS, COEF, BUDGET, RATIO, MOBILE_OBJECTS, PREF, readDevice, deviceBudget, fileKind, estimateEntities, canvasMB, estimatePeak,
  decide, escalated, countEntities, shouldPreload, fmtMB, measurementRow, MEASUREMENT_HEADER,
} from '../src/mobile/budget.js';
import { createParserWorkerProxy, isParseRequest, isMainOpen, bufferBytes } from '../src/mobile/parserguard.js';

const MB = 1048576;
const desktop = (extra = {}) => readDevice({ platform: 'win', desktop: true, ...extra });
const android = (gb, extra = {}) => readDevice({ platform: 'android', nav: gb ? { deviceMemory: gb, hardwareConcurrency: 8 } : {}, coarse: true, ...extra });
const iphone = (extra = {}) => readDevice({ platform: 'ios', coarse: true, screen: { w: 390, h: 844, dpr: 3 }, ...extra });

// ------------------------------------------------------------------ cihaz ve bütçe

test('readDevice: telefon algılama, Device Memory, yığın sınırı, ekran', () => {
  const a = android(4, { perf: { memory: { jsHeapSizeLimit: 1024 * MB } } });
  assert.equal(a.mobile, true);
  assert.equal(a.deviceMemoryGB, 4);
  assert.equal(a.cores, 8);
  assert.equal(a.heapLimitMB, 1024);
  assert.equal(iphone().mobile, true);
  assert.deepEqual(iphone().screen, { w: 390, h: 844, dpr: 3 });
  assert.equal(desktop().mobile, false);
  // dokunmatik Windows dizüstü telefon sayılmaz; Electron her zaman masaüstü
  assert.equal(readDevice({ platform: 'win', coarse: true }).mobile, false);
  assert.equal(readDevice({ platform: 'android', desktop: true }).mobile, false);
  // geçersiz değerler yok sayılır
  const bad = readDevice({ nav: { deviceMemory: 'x', hardwareConcurrency: -1 }, perf: { memory: { jsHeapSizeLimit: NaN } } });
  assert.equal(bad.deviceMemoryGB, null); assert.equal(bad.cores, null); assert.equal(bad.heapLimitMB, null);
});

test('deviceBudget: kaynak sırası (Device Memory → varsayılan) ve yığın sınırı kırpması', () => {
  assert.deepEqual(deviceBudget(android(4)), { budgetMB: 4 * 1024 * BUDGET.mobileFraction, source: 'deviceMemory' });
  assert.deepEqual(deviceBudget(readDevice({ platform: 'win', nav: { deviceMemory: 8 } })), { budgetMB: 8 * 1024 * BUDGET.desktopFraction, source: 'deviceMemory' });
  assert.deepEqual(deviceBudget(iphone()), { budgetMB: BUDGET.iosDefaultMB, source: 'default-ios' });
  assert.deepEqual(deviceBudget(android(null)), { budgetMB: BUDGET.androidDefaultMB, source: 'default-android' });
  assert.deepEqual(deviceBudget(desktop()), { budgetMB: BUDGET.desktopDefaultMB, source: 'default-desktop' });
  const capped = deviceBudget(desktop({ perf: { memory: { jsHeapSizeLimit: 1000 * MB } } }));
  assert.equal(capped.source, 'heapLimit');
  assert.equal(capped.budgetMB, 750);
  assert.equal(deviceBudget(android(0.25)).budgetMB, BUDGET.minMB); // alt sınır
});

test('fileKind / estimateEntities / canvasMB', () => {
  assert.equal(fileKind('A.DXF'), 'dxf'); assert.equal(fileKind('x.dwg'), 'dwg'); assert.equal(fileKind('x.vcad'), null); assert.equal(fileKind(''), null);
  assert.equal(estimateEntities(1200, 'dxf'), Math.ceil(1200 / COEF.dxfBytesPerEntity));
  assert.equal(estimateEntities(1200, 'dwg'), Math.ceil(1200 / COEF.dwgBytesPerEntity));
  assert.ok(estimateEntities(1000, 'dwg') > estimateEntities(1000, 'dxf'), 'DWG sıkıştırılmış: aynı baytta daha çok nesne');
  assert.equal(estimateEntities(-5, 'dxf'), 0);
  assert.equal(canvasMB(null), 0);
  const full = canvasMB({ w: 390, h: 844, dpr: 3 });
  assert.ok(Math.abs(full - (390 * 3 * 844 * 3 * 4 * 2) / MB) < 1e-9);
  assert.ok(canvasMB({ w: 390, h: 844, dpr: 3 }, 1.5) < full / 3); // DPR sınırı karesel kazanç
});

test('estimatePeak: tepe = WASM + JS + tuval, kalıcı = JS + tuval (işçi sonlandırılınca WASM geri verilir)', () => {
  const e = estimatePeak({ bytes: 10 * MB, entities: 100000 });
  assert.ok(Math.abs(e.wasmMB - (COEF.wasmBaseBytes + 10 * MB * COEF.wasmFileFactor) / MB) < 1e-9);
  assert.ok(Math.abs(e.jsMB - 100000 * COEF.jsBytesPerEntity / MB) < 1e-9);
  assert.equal(e.peakMB, e.wasmMB + e.jsMB + e.canvasMB);
  assert.equal(e.steadyMB, e.jsMB + e.canvasMB);
  assert.ok(e.steadyMB < e.peakMB);
});

// ------------------------------------------------------------------ karar tablosu

test('decide: kademeler sıralı, dört kademe ve üç uyarı düzeyi', () => {
  assert.deepEqual(TIERS, ['ok', 'bilgi', 'uyari', 'kritik']);
  assert.ok(RATIO.bilgi < RATIO.uyari && RATIO.uyari < RATIO.kritik);
  assert.ok(MOBILE_OBJECTS.bilgi < MOBILE_OBJECTS.uyari && MOBILE_OBJECTS.uyari < MOBILE_OBJECTS.kritik);
  assert.equal(MOBILE_OBJECTS.kritik, 300000); // plan §4: 300k nesne telefonda açılmayabilir
});

test('decide: masaüstünde küçük ve orta dosya sorunsuz', () => {
  const d = decide({ bytes: 2 * MB, name: 'kat.dxf', device: desktop() });
  assert.equal(d.tier, 'ok'); assert.equal(d.level, 0); assert.equal(d.confirm, false);
  assert.equal(d.estimated, true); assert.equal(d.kind, 'dxf');
  assert.equal(d.profile.lowMemory, false); assert.equal(d.profile.reclaimParser, false); assert.equal(d.profile.maxDpr, null);
  assert.equal(d.profile.suggestDesktop, false);
});

test('decide: boyut büyüdükçe kademe tekdüze artar (masaüstü ve telefon)', () => {
  for (const dev of [desktop(), android(4), iphone()]) {
    let prev = -1;
    for (const mbs of [0.1, 1, 5, 10, 25, 50, 100, 200, 400]) {
      const d = decide({ bytes: mbs * MB, name: 'a.dxf', device: dev });
      assert.ok(d.level >= prev, `${dev.platform} ${mbs} MB`);
      prev = d.level;
    }
    assert.equal(prev, 3, `${dev.platform}: 400 MB DXF kritik`);
  }
});

test('decide: telefonda nesne eşikleri (75k bilgi, 150k uyarı, 300k kritik) oran düşük olsa da uygulanır', () => {
  const big = android(8); // bütçe 2 GiB
  const at = (n) => decide({ bytes: 1 * MB, name: 'a.dwg', entities: n, device: big });
  assert.equal(at(1000).tier, 'ok');
  assert.equal(at(80000).tier, 'bilgi');
  assert.equal(at(160000).tier, 'uyari');
  const k = at(300000);
  assert.equal(k.tier, 'kritik');
  assert.ok(k.reasons.includes('objects'));
  assert.equal(k.confirm, true);
  assert.equal(k.estimated, false);
  // masaüstünde aynı 300k nesne nesne eşiğiyle değil yalnız bellek oranıyla değerlendirilir
  assert.ok(decide({ bytes: 1 * MB, name: 'a.dwg', entities: 300000, device: desktop() }).level < 3);
});

test('decide: kritik kademe onay ister, uyarıdan itibaren düşük bellek profili ve telefonda masaüstü önerisi', () => {
  const dev = iphone();
  const u = decide({ bytes: 1 * MB, name: 'a.dxf', entities: 80000, device: dev }); // iOS varsayılan bütçesi 512 MB (doğrulanmalı)
  assert.equal(u.tier, 'uyari');
  assert.equal(u.confirm, false);
  assert.equal(u.profile.lowMemory, true);
  assert.equal(u.profile.maxDpr, 2);
  assert.equal(u.profile.suggestDesktop, true);
  assert.equal(u.profile.avoid3d, true);
  assert.equal(u.profile.reclaimParser, true);
  const k = decide({ bytes: 60 * MB, name: 'a.dxf', device: dev });
  assert.equal(k.tier, 'kritik');
  assert.equal(k.confirm, true);
  assert.equal(k.profile.maxDpr, 1.5);
  const b = decide({ bytes: 1 * MB, name: 'a.dxf', entities: 40000, device: dev });
  assert.equal(b.tier, 'bilgi');
  assert.equal(b.profile.lowMemory, false);
  assert.equal(b.profile.reclaimParser, true, 'telefonda işçi her zaman ayrıştırma sonrası sonlandırılır');
});

test('decide: MOBILBELLEK tercihi (0 kapalı, 2 her zaman)', () => {
  const dev = iphone();
  const off = decide({ bytes: 400 * MB, name: 'a.dxf', device: dev, pref: PREF.OFF });
  assert.equal(off.tier, 'ok'); assert.equal(off.confirm, false); assert.deepEqual(off.reasons, ['pref-off']);
  assert.equal(off.profile.lowMemory, false); assert.equal(off.profile.reclaimParser, false);
  const always = decide({ bytes: 0.1 * MB, name: 'a.dxf', device: desktop(), pref: PREF.ALWAYS });
  assert.equal(always.tier, 'ok');
  assert.equal(always.profile.lowMemory, true); assert.equal(always.profile.reclaimParser, true);
  assert.ok(always.reasons.includes('pref-always'));
});

test('decide: gerçek nesne sayısı tahminin yerine geçer; escalated yalnız yükselişte true', () => {
  const dev = android(4);
  const before = decide({ bytes: 2 * MB, name: 'a.dwg', device: dev });
  assert.equal(before.estimated, true);
  const after = decide({ bytes: 2 * MB, name: 'a.dwg', entities: 320000, device: dev });
  assert.equal(after.estimated, false);
  assert.equal(after.entities, 320000);
  assert.equal(escalated(before, after), true);
  assert.equal(escalated(after, before), false);
  assert.equal(escalated(null, after), false);
  assert.equal(decide({ bytes: 2 * MB, name: 'a.dwg', entities: 0, device: dev }).entities, 0);
});

test('countEntities: model + blok tanımları; tanınmayan girdi 0', () => {
  assert.equal(countEntities({ entities: [1, 2, 3], blocks: [{ entities: [1, 2] }, { name: 'B' }, null] }), 5);
  assert.equal(countEntities({ entities: [1, 2], blocks: [{ name: '*Model_Space', entities: [1, 2] }, { name: '*Paper_Space0', entities: [3] }, { name: 'PRIZ', entities: [4] }] }), 3, 'model/kâğıt alanı blok kayıtları db.entities ile yinelenir');
  assert.equal(countEntities(null), 0);
  assert.equal(countEntities({ entities: 'x' }), 0);
});

test('shouldPreload: telefonda ve "her zaman" tercihinde WASM önden yüklenmez', () => {
  assert.equal(shouldPreload(desktop()), true);
  assert.equal(shouldPreload(iphone()), false);
  assert.equal(shouldPreload(android(4)), false);
  assert.equal(shouldPreload(iphone(), PREF.OFF), true);
  assert.equal(shouldPreload(desktop(), PREF.ALWAYS), false);
});

test('fmtMB ve ölçüm satırı (Markdown tablo satırı, | kaçışı, eksik değer —)', () => {
  assert.equal(fmtMB(5.25, 'en'), '5.3 MB');
  assert.equal(fmtMB(512, 'tr'), '512 MB');
  const r = measurementRow({ date: '2026-12-21', device: 'Tel | X', platform: 'ios', file: 'a.dxf', bytes: 5 * MB, entities: 1000, loadSec: 1.234, tier: 'bilgi' });
  assert.equal(r, '| 2026-12-21 | Tel \\| X | ios | — | a.dxf | 5.0 | 1000 | — | 1.23 | — | bilgi |');
  const cols = MEASUREMENT_HEADER.split('\n')[0].split('|').length;
  assert.equal(r.split(/(?<!\\)\|/).length, cols);
});

// ------------------------------------------------------------------ işçi koruyucusu (sahte işçilerle)

function fakeFactory() {
  const made = [];
  const spawn = () => {
    const w = {
      posted: [], terminated: false, onmessage: null, onerror: null,
      postMessage(m, tr) { this.posted.push({ m, tr }); },
      terminate() { this.terminated = true; },
      emit(data) { this.onmessage?.({ data }); },
    };
    made.push(w);
    return w;
  };
  return { made, spawn };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const buf = (n = 16) => new ArrayBuffer(n);

test('isParseRequest / isMainOpen / bufferBytes', () => {
  assert.equal(isParseRequest({ id: 0 }), false);
  assert.equal(isParseRequest({ geomStop: 3 }), false);
  assert.equal(isParseRequest({ id: 2, name: 'a.dxf', buffer: buf() }), true);
  assert.equal(isMainOpen({ id: 2, name: 'a.dxf', buffer: buf() }), false, 'yan işçi (karşılaştırma, standart)');
  assert.equal(isMainOpen({ id: 2, name: 'a.dxf', buffer: buf(), geom: 0 }), true, 'src/main.js parse()');
  assert.equal(bufferBytes(buf(10)), 10); assert.equal(bufferBytes(null), 0);
});

test('vekil: ayrıştırma sonrası işçi sonlandırılır, sonraki açılışta yenisi kurulur', async () => {
  const F = fakeFactory();
  const got = [];
  let reclaimed = 0;
  const p = createParserWorkerProxy({ spawn: F.spawn, beforeParse: () => ({ proceed: true, reclaim: true }), onReclaim: () => reclaimed++ });
  p.onmessage = (ev) => got.push(ev.data);
  const b = buf();
  p.postMessage({ id: 1, name: 'a.dxf', buffer: b, geom: 2 }, [b]);
  await tick();
  assert.equal(F.made.length, 1);
  assert.equal(F.made[0].posted[0].m.reclaim, true);
  assert.deepEqual(F.made[0].posted[0].tr, [b], 'aktarım listesi korunur');
  F.made[0].emit({ id: 1, ok: true, db: {} });
  F.made[0].emit({ id: 1, geom: { last: true } });
  p.postMessage({ geomStop: 1 }); // ana taraf hazır: canlı işçiye gider
  assert.equal(F.made[0].posted.length, 2);
  F.made[0].emit({ id: 1, idle: true });
  assert.equal(F.made[0].terminated, true);
  assert.equal(reclaimed, 1);
  assert.deepEqual(got.map((d) => d.id), [1, 1], 'idle iletisi çağırana iletilmez');
  assert.equal(p.stats.alive, false);
  p.postMessage({ geomStop: 1 }); // ölü işçiye durdurma: yeni işçi kurmaz
  assert.equal(F.made.length, 1);
  const b2 = buf();
  p.postMessage({ id: 2, name: 'b.dxf', buffer: b2, geom: 2 }, [b2]);
  await tick();
  assert.equal(F.made.length, 2);
  assert.equal(F.made[1].posted[0].m.id, 2);
  F.made[0].emit({ id: 1, ok: true }); // sonlandırılmış işçiden gecikmiş ileti yok sayılır
  assert.equal(got.length, 2);
});

test('vekil: idle iletisinden sonra yeni iş gönderildiyse işçi sonlandırılmaz (yarış yok)', async () => {
  const F = fakeFactory();
  const p = createParserWorkerProxy({ spawn: F.spawn, beforeParse: () => ({ proceed: true, reclaim: true }) });
  p.onmessage = () => {};
  p.postMessage({ id: 1, name: 'a.dxf', buffer: buf(), geom: 0 });
  await tick();
  p.postMessage({ id: 2, name: 'b.dxf', buffer: buf(), geom: 0 });
  await tick();
  F.made[0].emit({ id: 1, idle: true }); // eski işin idle'ı: id 2 zaten gönderildi
  assert.equal(F.made[0].terminated, false);
  F.made[0].emit({ id: 2, idle: true });
  assert.equal(F.made[0].terminated, true);
});

test('vekil: karar beklerken gelen idle işçiyi sonlandırmaz', async () => {
  const F = fakeFactory();
  let release;
  let n = 0;
  const p = createParserWorkerProxy({
    spawn: F.spawn,
    beforeParse: () => (++n === 1 ? { proceed: true, reclaim: true } : new Promise((r) => { release = () => r({ proceed: true, reclaim: true }); })),
  });
  p.onmessage = () => {};
  p.postMessage({ id: 1, name: 'a.dxf', buffer: buf(), geom: 0 });
  await tick();
  p.postMessage({ id: 2, name: 'b.dxf', buffer: buf(), geom: 0 }); // onay bekliyor
  F.made[0].emit({ id: 1, idle: true });
  assert.equal(F.made[0].terminated, false);
  release(); await tick();
  assert.equal(F.made[0].posted.at(-1).m.id, 2);
});

test('vekil: kullanıcı kritik açılışı reddedince işçiye ileti gitmez, çağırana hata yanıtı döner', async () => {
  const F = fakeFactory();
  const got = [];
  const p = createParserWorkerProxy({ spawn: F.spawn, beforeParse: async () => ({ proceed: false, error: 'İptal' }) });
  p.addEventListener('message', (ev) => got.push(ev.data));
  p.postMessage({ id: 7, name: 'dev.dxf', buffer: buf(), geom: 2 });
  await tick(); await tick();
  assert.equal(F.made.length, 0, 'WASM hiç yüklenmedi');
  assert.deepEqual(got, [{ id: 7, ok: false, error: 'İptal', params: undefined }]);
});

test('vekil: reclaim istenmezse işçi yaşar; önden yükleme shouldPreload ile süzülür; karar hatası açılışı engellemez', async () => {
  const F = fakeFactory();
  let pre = false;
  const errs = [];
  const p = createParserWorkerProxy({
    spawn: F.spawn, shouldPreload: () => pre,
    beforeParse: (m) => { if (m.name === 'x.dxf') throw new Error('boom'); return { proceed: true }; },
    onDecisionError: (e) => errs.push(e.message),
  });
  p.onmessage = () => {};
  p.postMessage({ id: 0 });
  assert.equal(F.made.length, 0, 'telefonda önden yükleme yok');
  pre = true;
  p.postMessage({ id: 0 });
  assert.equal(F.made.length, 1);
  p.postMessage({ id: 1, name: 'x.dxf', buffer: buf(), geom: 0 });
  await tick();
  assert.deepEqual(errs, ['boom']);
  assert.equal(F.made[0].posted.at(-1).m.id, 1);
  assert.equal(F.made[0].posted.at(-1).m.reclaim, undefined);
  F.made[0].emit({ id: 1, idle: true }); // bayraksız işçi idle göndermez; gönderse bile kimlik eşleşir → sonlandırılır
  // işçi hatası çağırana iletilir ve işçi bırakılır
  const errsSeen = [];
  const F2 = fakeFactory();
  const p2 = createParserWorkerProxy({ spawn: F2.spawn });
  p2.onerror = (ev) => errsSeen.push(ev.message);
  p2.postMessage({ id: 3, name: 'a.dxf', buffer: buf() });
  await tick();
  F2.made[0].onerror({ message: 'çöktü' });
  assert.deepEqual(errsSeen, ['çöktü']);
  assert.equal(p2.stats.alive, false);
  p2.terminate();
  p2.postMessage({ id: 4, name: 'a.dxf', buffer: buf() });
  await tick();
  assert.equal(F2.made.length, 1, 'terminate sonrası yeni işçi kurulmaz');
});

// ------------------------------------------------------------------ gerçek işçi kodu (src/parser.worker.js, Node'da self taklidiyle)

test('parser.worker: reclaim bayrağıyla ayrıştırma bitince idle bildirir, bayraksız bildirmez', async () => {
  const out = [];
  globalThis.self = { postMessage: (m) => out.push(m) };
  await import('../src/parser.worker.js');
  const dxf = '0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n30\n0\n11\n1\n21\n1\n31\n0\n0\nENDSEC\n0\nEOF\n';
  const ab = () => { const b = Buffer.from(dxf, 'latin1'); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
  await globalThis.self.onmessage({ data: { id: 11, name: 'a.dxf', buffer: ab(), geom: 0 } });
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 11);
  assert.equal(out[0].ok, true);
  await globalThis.self.onmessage({ data: { id: 12, name: 'a.dxf', buffer: ab(), geom: 0, reclaim: true } });
  assert.deepEqual(out.slice(1).map((m) => ({ id: m.id, ok: m.ok, idle: m.idle })), [{ id: 12, ok: true, idle: undefined }, { id: 12, ok: undefined, idle: true }]);
  // hata yolunda da idle gelir (işçi boşta)
  await globalThis.self.onmessage({ data: { id: 13, name: 'bozuk.dwg', buffer: new ArrayBuffer(8), geom: 0, reclaim: true } });
  assert.equal(out.at(-1).idle, true);
  assert.equal(out.at(-1).id, 13);
});

// ------------------------------------------------------------------ arayüz modülü (src/ext/mobilperf.js, DOM'suz sahte ana makineyle)

test('mobilperf: ayrıştırma sonrası kademe yükselince bildirim ve düşük bellek profili (tuval piksel oranı sınırı)', async () => {
  const { setHost, registry, setSysvar } = await import('../src/ext-api.js');
  const { __mobilperf } = await import('../src/ext/mobilperf.js');
  const toasts = [];
  const canvas = { width: 1170, height: 2532 };
  const renderer = { dpr: 3, canvas, draws: 0, resize() { this.dpr = 3; canvas.width = 1170; canvas.height = 2532; }, draw() { this.draws++; } };
  const modelDoc = {};
  setHost({ renderer, modelDoc, toast: (m, err) => toasts.push([m, !!err]) });
  setSysvar('MOBILBELLEK', 1);
  // açılış öncesi: 1 MB DXF → küçük tahmin, onay yok
  const dec = await __mobilperf.beforeParse({ id: 3, name: 'kat.dxf', buffer: new ArrayBuffer(1048576), geom: 2 });
  assert.equal(dec.proceed, true);
  assert.equal(__mobilperf.state.last.before.tier, 'ok');
  // yan belge (karşılaştırma) yüklemesi kancayı tetiklemez
  for (const fn of registry.loadHooks) fn({ entities: new Array(10) }, {});
  assert.equal(__mobilperf.state.last.after, null);
  // ana belge: gerçek nesne sayısı çok büyük → kritik → bildirim + piksel oranı 1,5
  const db = { entities: new Array(900000), blocks: [] }; // seyrek dizi: yalnız uzunluk sayılır
  for (const fn of registry.loadHooks) fn(db, modelDoc);
  const L = __mobilperf.state.last;
  assert.equal(L.after.entities, 900000);
  assert.equal(L.after.tier, 'kritik');
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0][1], true);
  assert.match(toasts[0][0], /kat\.dxf/);
  assert.equal(__mobilperf.state.maxDpr, 1.5);
  assert.equal(renderer.dpr, 1.5);
  assert.equal(canvas.width, 585);
  assert.equal(canvas.height, 1266);
  // tercih kapatılınca sınır kalkar
  setSysvar('MOBILBELLEK', 0);
  assert.equal(__mobilperf.state.maxDpr, null);
  assert.equal(renderer.dpr, 3);
  assert.equal(canvas.width, 1170);
  // kapalıyken yan işçiler de sonlandırılmaz; ana açılış her zaman sürer
  assert.deepEqual(await __mobilperf.beforeParse({ id: 4, name: 'x.dxf', buffer: new ArrayBuffer(8) }), { proceed: true, reclaim: false });
  setSysvar('MOBILBELLEK', 1);
});
