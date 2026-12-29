// ARAZIBOY penceresindeki nesne adları programın geri kalanıyla aynıdır ("Çoklu çizgi" MLINE'ın adıdır)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TYPE_TR } from '../src/qprops.js';

test('ARAZIBOY: çizgi türlerinin adı özellikler penceresindeki adla aynı', () => {
  const s = readFileSync(new URL('../src/ext/pvterrain.js', import.meta.url), 'utf8').match(/const TYPE_NAME = \{([^}]*)\}/)[1];
  const ad = [...s.matchAll(/(\w+): N_\('([^']+)'\)/g)]; assert.equal(ad.length, 8);
  for (const [, tur, x] of ad) assert.equal(x, TYPE_TR[tur], tur);
});
