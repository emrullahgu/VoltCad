// IFC4 dışa aktarma: belirlenimci GlobalId (SHA-1, UUIDv5, IFC base64 sıkıştırma) ve STEP değer yazımı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sha1, uuidV5, uuidV5Bytes, uuidBytes, compressGuid, expandGuid, validIfcGuid, ifcGuid, VOLTCAD_NS } from '../src/ifc/guid.js';
import { stepStr, stepReal, typed, StepWriter } from '../src/ifc/stepwrite.js';
import { decodeStepString, parseStep } from '../src/ifc/step.js';

const hex = (b) => Buffer.from(b).toString('hex');

test('SHA-1 Node crypto ile aynı (boş, kısa, blok sınırı, çok bloklu, UTF-8)', () => {
  for (const s of ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'x'.repeat(1000), 'Çağrı Şükrü İĞÜ ✓']) {
    assert.equal(hex(sha1(s)), createHash('sha1').update(Buffer.from(s, 'utf8')).digest('hex'), JSON.stringify(s.slice(0, 10)));
  }
});

test('UUID sürüm 5: RFC 9562 §5.5 yapısı (SHA-1(ad alanı ‖ ad), sürüm ve varyant bitleri)', () => {
  const name = 'www.example.com';
  const ns = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'; // RFC'deki DNS ad alanı
  const h = createHash('sha1').update(Buffer.concat([Buffer.from(uuidBytes(ns)), Buffer.from(name)])).digest().subarray(0, 16);
  h[6] = (h[6] & 0x0f) | 0x50; h[8] = (h[8] & 0x3f) | 0x80;
  assert.equal(hex(uuidV5Bytes(name, ns)), h.toString('hex'));
  const u = uuidV5('a', VOLTCAD_NS);
  assert.match(u, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('IFC GlobalId sıkıştırma: 22 karakter, ilk hane 0–3, gidiş-dönüş kayıpsız', () => {
  assert.equal(compressGuid(new Uint8Array(16)), '0000000000000000000000');
  assert.equal(compressGuid(new Uint8Array(16).fill(255)), '3$$$$$$$$$$$$$$$$$$$$$');
  // bilinen örnek: kanonik UUID ↔ IFC GlobalId (bit düzeni: ilk bayt 2 hane, sonra 3 bayt → 4 hane)
  const b = uuidBytes('00000000-0000-0000-0000-000000000001');
  assert.equal(compressGuid(b), '0000000000000000000001');
  const b2 = uuidBytes('40000000-0000-0000-0000-000000000000');
  assert.equal(compressGuid(b2), '1000000000000000000000');
  for (let i = 0; i < 200; i++) {
    const r = uuidV5Bytes(`örnek-${i}`);
    const g = compressGuid(r);
    assert.ok(validIfcGuid(g), g);
    assert.equal(hex(expandGuid(g)), hex(r));
  }
  assert.equal(expandGuid('4000000000000000000000'), null);
  assert.equal(validIfcGuid('0000000000000000000000'), true);
  assert.equal(validIfcGuid('000000000000000000000'), false);
});

test('ifcGuid belirlenimci: aynı (tohum, anahtar, rol) → aynı; herhangi biri değişirse farklı', () => {
  const a = ifcGuid('k1', '', 's');
  assert.equal(ifcGuid('k1', '', 's'), a);
  assert.notEqual(ifcGuid('k2', '', 's'), a);
  assert.notEqual(ifcGuid('k1', 'pset:X', 's'), a);
  assert.notEqual(ifcGuid('k1', '', 't'), a);
  const set = new Set();
  for (let i = 0; i < 5000; i++) set.add(ifcGuid(`u${i}`, '', 's'));
  assert.equal(set.size, 5000);
});

test('STEP değerleri: gerçek sayı biçimi, dizgi kaçışları, türlenmiş değerler; okuyucu aynı değeri geri verir', () => {
  assert.equal(stepReal(1), '1.');
  assert.equal(stepReal(-0), '0.');
  assert.equal(stepReal(0.1 + 0.2), '0.3');
  assert.equal(stepReal(1.5e-7), '1.5E-07');
  assert.equal(stepReal(2e21), '2.E21');
  assert.equal(stepReal(NaN), '0.');
  assert.equal(stepStr("O'Neil \\ Ç €"), "'O''Neil \\\\ \\X2\\00C7\\X0\\ \\X2\\20AC\\X0\\'");
  assert.equal(stepStr(null), '$');
  assert.equal(decodeStepString(stepStr('Şalter "ana" ✓ 𝄞').slice(1, -1)), 'Şalter "ana" ✓ 𝄞');
  assert.equal(typed('IFCBOOLEAN', true), 'IFCBOOLEAN(.T.)');
  assert.equal(typed('IFCLOGICAL', null), '$');
  assert.equal(typed('IFCINTEGER', 2.4), 'IFCINTEGER(2)');
  assert.equal(typed('IFCPOWERMEASURE', 36), 'IFCPOWERMEASURE(36.)');
  assert.equal(typed('IFCLABEL', 'Çift'), "IFCLABEL('\\X2\\00C7\\X0\\ift')");
  const W = new StepWriter();
  const p = W.once('a', 'IFCCARTESIANPOINT', ['(1.,2.,3.)']);
  assert.equal(W.once('a', 'IFCCARTESIANPOINT', ['(1.,2.,3.)']), p);
  W.add('IFCPROPERTYSINGLEVALUE', [stepStr('Ad'), '$', typed('IFCLABEL', 'Şube'), '$']);
  const M = parseStep(W.text({ name: 'x.ifc', time: 0 }));
  assert.equal(M.schema, 'IFC4');
  assert.deepEqual(M.get(p).args[0], [1, 2, 3]);
  assert.equal(M.get(2).args[2].value, 'Şube');
  assert.deepEqual(W.counts(), { IFCCARTESIANPOINT: 1, IFCPROPERTYSINGLEVALUE: 1 });
});
