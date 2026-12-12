// DWG bit akışı (src/dwg/bits.js): bit kodları gidiş-dönüş, CRC-16, modüler sayılar, TV kaçışları.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BitWriter, BitReader, crc16, modularChar, modularCharU, modularShort, readModularChar, readModularShort, encodeTv } from '../src/dwg/bits.js';

test('CRC-16/ARC: bilinen sınama vektörü ve DWG tohumu', () => {
  assert.equal(crc16(new TextEncoder().encode('123456789'), 0), 0xBB3D);
  assert.equal(crc16(new Uint8Array([]), 0xC0C1), 0xC0C1);
});

test('bit kodları: yaz → oku gidiş-dönüş (B, BB, BS, BL, BD, RC, RS, RL, RD, DD, BT, BE, H, TV, CMC)', () => {
  const w = new BitWriter(4);
  const bs = [0, 1, 255, 256, 257, 65535, 1000];
  const bl = [0, 1, 255, 256, -1, 0x7FFFFFFF, -123456];
  const bd = [0, 1, -1, 0.5, 1e-10, 412148564080.0, Math.PI];
  w.B(1); w.B(0); w.BB(3);
  bs.forEach((v) => w.BS(v)); bl.forEach((v) => w.BL(v)); bd.forEach((v) => w.BD(v));
  w.RC(0xAB); w.RS(0xBEEF); w.RL(0xDEADBEEF); w.RD(-2.75);
  w.DD(5, 5); w.DD(7.25, 5); w.BT(0); w.BT(3.5); w.BE({ x: 0, y: 0, z: 1 }); w.BE({ x: 0, y: 0, z: -1 });
  w.H(5, 0); w.H(3, 0x1F); w.H(4, 0x12345); w.TV(''); w.TV('Katman-1 ğüşİ'); w.CMC(256);
  const r = new BitReader(w.toBytes());
  assert.equal(r.B(), 1); assert.equal(r.B(), 0); assert.equal(r.BB(), 3);
  for (const v of bs) assert.equal(r.BS(), v);
  for (const v of bl) assert.equal(r.BL(), v);
  for (const v of bd) assert.equal(r.BD(), v);
  assert.equal(r.RC(), 0xAB); assert.equal(r.RS(), 0xBEEF); assert.equal(r.RL(), 0xDEADBEEF); assert.equal(r.RD(), -2.75);
  assert.equal(r.DD(5), 5); assert.equal(r.DD(5), 7.25); assert.equal(r.BT(), 0); assert.equal(r.BT(), 3.5);
  assert.deepEqual(r.BE(), { x: 0, y: 0, z: 1 }); assert.deepEqual(r.BE(), { x: 0, y: 0, z: -1 });
  assert.deepEqual(r.H(), { code: 5, value: 0 }); assert.deepEqual(r.H(), { code: 3, value: 0x1F }); assert.deepEqual(r.H(), { code: 4, value: 0x12345 });
  assert.equal(r.TV(), ''); assert.equal(r.TV(), 'Katman-1 ğüşİ'); assert.equal(r.CMC(), 256);
});

test('bit kodu uzunlukları ODA kuralına uygun (BS 0 → 2 bit, BS 256 → 2 bit, BD 1.0 → 2 bit)', () => {
  const len = (fn) => { const w = new BitWriter(); fn(w); return w.bitLength; };
  assert.equal(len((w) => w.BS(0)), 2); assert.equal(len((w) => w.BS(256)), 2); assert.equal(len((w) => w.BS(7)), 10); assert.equal(len((w) => w.BS(300)), 18);
  assert.equal(len((w) => w.BL(0)), 2); assert.equal(len((w) => w.BL(9)), 10); assert.equal(len((w) => w.BL(70000)), 34);
  assert.equal(len((w) => w.BD(1)), 2); assert.equal(len((w) => w.BD(0)), 2); assert.equal(len((w) => w.BD(2)), 66);
  assert.equal(len((w) => w.H(5, 0)), 8); assert.equal(len((w) => w.H(5, 0x100)), 24);
});

test('modüler sayılar: MC (işaretli/işaretsiz) ve MS', () => {
  for (const v of [0, 1, 63, 64, 127, 128, 4100, -1, -64, -4100, 1234567]) {
    const b = modularChar(v); assert.equal(readModularChar(b, 0, true).value, v, `MC ${v}`);
  }
  for (const v of [0, 1, 127, 128, 16383, 16384, 2 ** 28]) { const b = modularCharU(v); assert.equal(readModularChar(b, 0, false).value, v, `UMC ${v}`); }
  for (const v of [0, 1, 32767, 32768, 100000]) { const b = modularShort(v); assert.equal(readModularShort(b, 0).value, v, `MS ${v}`); }
  assert.deepEqual(modularChar(4100), [0x84, 0x20]); // ODA örneği: 4100 → 10000100 00100000
  assert.deepEqual(modularShort(0x8000), [0x00, 0x80, 0x01, 0x00]);
});

test('TV: ASCII dışı karakterler \\U+XXXX kaçışıyla (R2000 kod sayfası bağımsız)', () => {
  assert.equal(String.fromCharCode(...encodeTv('Ş-1')), '\\U+015E-1');
  assert.equal(String.fromCharCode(...encodeTv('abc')), 'abc');
});
