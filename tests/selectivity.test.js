import { test } from 'node:test';
import assert from 'node:assert/strict';
import { band, selectivity, tccSvg } from '../src/selectivity.js';

test('IEC 60898-1 bant noktaları', () => {
  const b = band({ kind: 'MCB', curve: 'C', In: 16 });
  assert.deepEqual(b.lo[0], [1.13 * 16, 3600]);
  assert.deepEqual(b.hi[0], [1.45 * 16, 3600]);
  assert.deepEqual(b.hi[1], [2.55 * 16, 60]);
  assert.equal(b.magLo, 80); assert.equal(b.magHi, 160);
  assert.equal(band({ kind: 'MCB', curve: 'B', In: 40 }).hi[1][1], 120);
});

test('seçicilik: C63 üstte, B16 altta', () => {
  const s = selectivity({ kind: 'MCB', curve: 'C', In: 63 }, { kind: 'MCB', curve: 'B', In: 16 }, 250);
  assert.equal(s.overload, true); // 1,45·16 = 23,2 ≤ 1,13·63 = 71,2
  assert.equal(s.Is, 315);
  assert.equal(s.level, 'tam');
  assert.equal(selectivity({ kind: 'MCB', curve: 'C', In: 63 }, { kind: 'MCB', curve: 'B', In: 16 }, 3000).level, 'kısmi');
  // C25 üstte, C16 altta: 160 A ≥ 125 A → ani bölgede seçici değil
  assert.equal(selectivity({ kind: 'MCB', curve: 'C', In: 25 }, { kind: 'MCB', curve: 'C', In: 16 }, 500).level, 'yok');
  // MCCB Ii=1000: Is = 800
  assert.equal(selectivity({ kind: 'MCCB', In: 160, Ii: 1000 }, { kind: 'MCB', curve: 'C', In: 32 }, 600).level, 'tam');
  assert.ok(tccSvg([{ dev: { kind: 'MCB', curve: 'B', In: 16 }, label: 'B16', color: '#f00' }, { dev: { kind: 'MCCB', In: 160, Ii: 1000 }, label: 'MCCB', color: '#00f' }], { Ik: 600 }).startsWith('<svg'));
});
