// R2000 alan tanımlarının (src/dwg/r2000spec.js, r2000header.js) gerçek bir R2000 dosyasına karşı bit bit doğrulanması
// (samples/example_2000.dwg) ve yazıcı çıktısının kendi tanımıyla çözülmesi (dosya başlığı/bölüm/nesne haritası CRC'leri).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BitReader, crc16, readModularChar } from '../src/dwg/bits.js';
import { readHeaderVars } from '../src/dwg/r2000header.js';
import { decodeObject } from '../src/dwg/r2000spec.js';
import { dxfToDwgR2000, SENTINELS } from '../src/dwg/r2000.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { fixtureDoc } from './dwgwrite-fixture.js';

const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
function locators(b) {
  const n = u32(b, 0x15); const out = {};
  for (let i = 0; i < n; i++) { const o = 0x19 + i * 9; out[b[o]] = { at: u32(b, o + 1), size: u32(b, o + 5) }; }
  return { n, out };
}
function objectMap(b, at) {
  const map = new Map(); let crcOk = true;
  for (;;) {
    const size = (b[at] << 8) | b[at + 1]; const end = at + size;
    if (((b[end] << 8) | b[end + 1]) !== crc16(b, 0xC0C1, at, end)) crcOk = false;
    if (size === 2) break;
    let p = at + 2, h = 0, loc = 0;
    while (p < end) { const a = readModularChar(b, p, false); p = a.next; const c = readModularChar(b, p, true); p = c.next; h += a.value; loc += c.value; map.set(h, loc); }
    at = end + 2;
  }
  return { map, crcOk };
}
function readHeaderSection(b, at) {
  const size = u32(b, at + 16);
  const r = new BitReader(b, (at + 20) * 8);
  const vars = readHeaderVars(r);
  return { vars, used: r.pos - (at + 20) * 8, size, crcOk: (b[at + 20 + size] | (b[at + 21 + size] << 8)) === crc16(b, 0xC0C1, at + 16, at + 20 + size) };
}
function readClasses(b, at) {
  const size = u32(b, at + 16); const r = new BitReader(b, (at + 20) * 8); const end = (at + 20 + size) * 8; const out = {};
  while (r.pos < end - 8) { const num = r.BS(); r.BS(); r.TV(); r.TV(); const dxf = r.TV(); r.B(); r.BS(); out[num] = dxf; }
  return { map: out, crcOk: (b[at + 20 + size] | (b[at + 21 + size] << 8)) === crc16(b, 0xC0C1, at + 16, at + 20 + size) };
}
const CLASS_SAMPLE = { 500: 'ACDBDICTIONARYWDFLT', 501: 'ACDBPLACEHOLDER', 502: 'LAYOUT', 503: 'DICTIONARYVAR' };

test('örnek R2000 dosyası: başlık değişkenleri tanımı bölüm boyutunu tam tüketir, CRC tutar', () => {
  const b = new Uint8Array(fs.readFileSync('samples/example_2000.dwg'));
  const { out } = locators(b);
  const h = readHeaderSection(b, out[0].at);
  assert.equal(h.used, h.size * 8, 'başlık alan sırası R2000 ile birebir');
  assert.ok(h.crcOk);
  assert.equal(h.vars.INSUNITS, 4); assert.equal(h.vars['h:BLOCK_CONTROL'].value, 1); assert.equal(h.vars['h:MODEL_SPACE'].value, 0x1F);
});

test('örnek R2000 dosyası: tüm tanımlı nesne/varlık türleri bit bit çözülür (veri biti = bit boyu, tutamaç akışı sonda)', () => {
  const b = new Uint8Array(fs.readFileSync('samples/example_2000.dwg'));
  const { map, crcOk } = objectMap(b, locators(b).out[2].at);
  assert.ok(crcOk, 'nesne haritası CRC');
  const seen = {}; const bad = [];
  for (const [h, loc] of map) {
    const d = decodeObject(b, loc, (t) => CLASS_SAMPLE[t] ?? t);
    if (!d.o) continue;
    seen[d.key] = (seen[d.key] || 0) + 1;
    if (d.dataBits !== d.bitsize || d.handleEnd > d.size * 8 || d.handleEnd <= d.size * 8 - 8) bad.push(`${d.key}@${h.toString(16)}`);
  }
  assert.deepEqual(bad, []);
  // örnek dosyada bulunan ve sınanan türler
  for (const k of [1, 2, 3, 4, 5, 6, 7, 11, 13, 14, 16, 17, 18, 19, 27, 28, 29, 31, 34, 35, 36, 40, 41, 42, 44, 48, 49, 50, 51, 52, 53, 56, 57, 65, 67, 68, 69, 77, 78, 79, 'LAYOUT', 'DICTIONARYVAR']) {
    assert.ok(seen[k] > 0, `tür ${k} örnekte çözüldü`);
  }
});

test('yazıcı çıktısı: dosya başlığı CRC/nöbetçi, başlık ve sınıf bölümleri, nesne haritası ve tüm nesneler kendi tanımıyla çözülür', () => {
  const { bytes: b, report } = dxfToDwgR2000(writeDxf2004(fixtureDoc()));
  assert.equal(String.fromCharCode(...b.slice(0, 6)), 'AC1015');
  const { n, out } = locators(b);
  assert.equal(n, 5);
  const crcAt = 0x19 + n * 9;
  assert.equal(crc16(b, 0, 0, crcAt) ^ 0x3CC4, b[crcAt] | (b[crcAt + 1] << 8), 'dosya başlığı CRC');
  assert.deepEqual([...b.slice(crcAt + 2, crcAt + 18)], SENTINELS.FILE_HEADER_END);
  assert.deepEqual([...b.slice(out[0].at, out[0].at + 16)], SENTINELS.HEADER_BEGIN);
  assert.deepEqual([...b.slice(out[1].at, out[1].at + 16)], SENTINELS.CLASSES_BEGIN);
  const h = readHeaderSection(b, out[0].at);
  assert.equal(h.used, h.size * 8); assert.ok(h.crcOk);
  assert.ok(h.vars.HANDSEED.value > 0x100);
  const cls = readClasses(b, out[1].at);
  assert.ok(cls.crcOk, 'sınıf bölümü CRC');
  assert.deepEqual(Object.values(cls.map).sort(), ['ACDBDICTIONARYWDFLT', 'ACDBPLACEHOLDER', 'DICTIONARYVAR', 'LAYOUT']);
  const { map, crcOk } = objectMap(b, out[2].at);
  assert.ok(crcOk);
  assert.equal(map.size, report.handles);
  const bad = [];
  for (const [hh, loc] of map) {
    const d = decodeObject(b, loc, (t) => cls.map[t] ?? t);
    assert.equal(d.handle, hh, 'nesne tutamacı = harita tutamacı');
    if (!d.o || d.dataBits !== d.bitsize || d.handleEnd > d.size * 8) bad.push(`${d.key}@${hh.toString(16)}`);
  }
  assert.deepEqual(bad, []);
});
