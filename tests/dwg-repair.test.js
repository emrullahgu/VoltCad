// r6 bozuk-dosya: hasarlı DWG kayıtları LibreDWG'ye verilmeden ayıklanır (src/dwg/repair.js) ve sonuç bildirilir (src/parsecore.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { repairDwg } from '../src/dwg/repair.js';
import { parseDrawing, damageReport } from '../src/parsecore.js';
import { fuzzLibreDwg } from './fuzz/targets.mjs';
import { rng } from './fuzz/lib.mjs';
import { budget } from './_env.js';

const sample = (n) => new Uint8Array(fs.readFileSync(new URL('../samples/' + n, import.meta.url)));
const { lib, consts } = await fuzzLibreDwg();
const open = (u8, name = 'x.dwg') => { const { log, warn, error } = console; console.log = console.warn = console.error = () => {}; try { return parseDrawing(lib, consts, name, u8.slice().buffer); } finally { Object.assign(console, { log, warn, error }); } };

test('sağlam DWG: baytlar aynen, uyarı yok, yerinde kayıt kaynağı duruyor', () => {
  for (const n of ['example_2000.dwg', 'example_2018.dwg']) {
    const b = sample(n), r = repairDwg(b);
    assert.equal(r.status, 'clean'); assert.equal(r.bytes, b);
    const d = open(b);
    assert.equal(d.damage, undefined); assert.equal(d.entities.length, 65); assert.ok(d.dwgSource.bytes);
  }
});

test('yarım kopyalanmış DWG: okunabilen nesneler açılır, eksiklik bildirilir, yerinde kayıt kaynağı verilmez', () => {
  for (const [n, frac, min] of [['example_2018.dwg', 0.8, 60], ['example_2018.dwg', 0.3, 55], ['example_2000.dwg', 0.6, 65], ['example_2000.dwg', 0.2, 55]]) {
    const b = sample(n), d = open(b.slice(0, Math.floor(b.length * frac)));
    assert.ok(d.entities.length >= min, `${n} ${frac}: ${d.entities.length}`);
    assert.equal(d.damage.truncated, true);
    assert.equal(d.dwgSource.damaged, true); assert.equal(d.dwgSource.bytes, undefined);
  }
});

test('R2018: bozuk sayfa okumayı dakikalarca kilitlemez; kayıp sayılır', () => {
  // Sayfa ortasına çöp: önceden LibreDWG çöp kayıtları okuyup 11–18 sn sürüyor ya da hiç bitmiyordu
  const src = sample('example_2018.dwg');
  for (let k = 0; k < 12; k++) {
    const r = rng(7000 + k), b = src.slice(), at = 0x500 + r.int(b.length - 0x600);
    for (let i = 0; i < 24; i++) b[at + i] = r.int(256);
    const t0 = performance.now();
    let d = null; try { d = open(b); } catch (err) { assert.ok(err instanceof Error && err.message); }
    assert.ok(performance.now() - t0 < budget(4000), `durum ${k}: ${performance.now() - t0} ms`);
    if (d && d.entities.length < 65) assert.ok(d.damage, `durum ${k}: eksik okundu ama bildirilmedi (${d.entities.length})`);
  }
});

test('R2000: rastgele kayıt hasarında sağlam nesne kaybolmaz, atlanan kayıt sayısı bildirilir', () => {
  const src = sample('example_2000.dwg');
  for (let k = 0; k < 10; k++) {
    const r = rng(9100 + k), b = src.slice(), at = 30000 + r.int(b.length - 60000);
    for (let i = 0; i < 4; i++) b[at + i] ^= 1 + r.int(255);
    const rep = repairDwg(b);
    if (rep.status === 'clean' || rep.status === 'harmless') continue;
    const d = open(b);
    assert.ok(d.damage && d.damage.dropped >= 1);
    assert.ok(d.entities.length >= 65 - d.damage.dropped);
  }
});

test('çöp ve boş girdi: onarıcı hata atmaz', () => {
  for (const u of [new Uint8Array(0), new Uint8Array(6), new TextEncoder().encode('AC1032'), new TextEncoder().encode('AC1015' + 'x'.repeat(5000)), new TextEncoder().encode('<html>404</html>')]) assert.equal(typeof repairDwg(u).status, 'string');
});

test('R2000: araya giren / silinen baytlar ve bozuk dosya başı: bölümler nöbetçiden bulunur, nesneler kaybolmaz', () => {
  const src = sample('example_2000.dwg');
  const ins = (at, n) => { const b = new Uint8Array(src.length + n); b.set(src.subarray(0, at)); b.set(src.subarray(at), at + n); return b; };
  const cases = { 'başlıktan önce ekleme': ins(11293, 50), 'başlık içinde ekleme': ins(24800, 50), 'sınıflar içinde ekleme': ins(26000, 50), 'konumlayıcı sayısı': src.slice() };
  cases['konumlayıcı sayısı'][0x15] = 99;
  for (const [what, b] of Object.entries(cases)) {
    const d = open(b);
    const cls = what.startsWith('sınıflar'); // sınıf tanımları kayboldu: özel sınıflı nesneler okunamaz ve sayılır
    assert.ok(cls ? d.entities.length >= 61 && d.damage.classObjs > 0 : d.entities.length === 65, `${what}: ${d.entities.length}`); assert.ok(d.damage, what); assert.equal(d.dwgSource.bytes, undefined, what);
  }
  assert.equal(open(cases['başlık içinde ekleme']).damage.headerLost, true);
});

test('ortası sıfırla dolu DWG (yarım indirme): sağlam nesneler açılır, bildirilir', () => {
  for (const n of ['example_2000.dwg', 'example_2018.dwg']) {
    const b = sample(n); b.fill(0, Math.floor(b.length * 0.3), Math.floor(b.length * 0.9));
    const d = open(b);
    assert.ok(d.damage?.dropped > 0 || d.damage?.unknown, n); assert.ok(d.entities.length > 0, n);
  }
});

test('kabı çözülemeyen dosyadan okunabilen içerik "eksik olabilir" diye bildirilir', () => {
  assert.equal(damageReport({ status: 'failed' }, 0, false).critical, true);
  assert.equal(damageReport({ status: 'unreliable' }, 0, false).critical, true);
  assert.equal(damageReport({ status: 'harmless', part: true }, 0, false).critical, true);
  assert.equal(damageReport({ status: 'clean' }, 0, false), null);
});

test('parola korumalı DWG: açık ileti; bozuk bayrak sağlam dosyayı engellemez', () => {
  const b = new Uint8Array(4096); b.set(new TextEncoder().encode('AC1021')); b[0x18] = 1;
  assert.equal(repairDwg(b).status, 'encrypted'); assert.throws(() => open(b), /parola/i);
  const ok = sample('example_2018.dwg'); ok[0x18] = 1;
  assert.equal(open(ok).entities.length, 65);
});

test('R14: onarılmaz ama bozuk kayıt sayılıp bildirilir', () => {
  const b = sample('example_2000.dwg'); b.set(new TextEncoder().encode('AC1014')); // kap düzeni (konumlayıcı, harita, CRC) aynıdır
  assert.equal(repairDwg(b).status, 'clean');
  b[200000] ^= 0x55;
  const r = repairDwg(b);
  assert.equal(r.status, 'unrepaired'); assert.equal(r.dropped, 1); assert.equal(damageReport(r, 0, false).dropped, 1);
  assert.equal(repairDwg(b.subarray(0, 300000)).truncated, true);
});
