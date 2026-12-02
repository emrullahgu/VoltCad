// FV elektrik (2e-7 + 2e-9) inceleme düzeltmeleri — regresyon testleri. Örnek modül / evirici kurgusaldır (tests/pvstrings-fixtures.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';
import { stringProtection } from '../src/pv/dcprotect.js';
import { analyzePvElec } from '../src/pv/elecdesign.js';
import { stringCableCurrent } from '../src/pv/dccable.js';

const design = (mppts, extra = {}) => ({ id: 'fv-1', name: 'Çatı', module: MOD, inverter: { ...INV, inputsPerMppt: 4 }, site: SITE, config: { mppts, nInv: 1 }, ...extra });

test('gPV sigorta sayısı: ortak bara grubu (parallelGroup) değil, MPPT\'nin kendi string sayısı × kutup', () => {
  const r = analyzePvElec(design([{ ns: 18, np: 3 }, { ns: 18, np: 3 }], { parallelGroup: 6 }), { combiner: 'none' }, { sit: { lps: false } });
  assert.equal(r.groups.length, 2);
  for (const g of r.groups) {
    assert.equal(g.npRev, 6); // ters akım ölçütü yine 6 paralel stringe göre
    assert.equal(g.fuse.provided, true);
    assert.equal(g.fuse.count, 6); // 3 string × 2 kutup
  }
  assert.equal(r.totals.fuses, 12); // 6 string × 2 kutup (önceden 24)
});

test('stringProtection: nFused verilmezse np kullanılır (geri uyum), verilirse sayımda o kullanılır', () => {
  const base = { mod: MOD, np: 6, iscMax: 12.81, mode: 'fuse', vocMax: 900 };
  assert.equal(stringProtection(base).count, 12);
  assert.equal(stringProtection({ ...base, nFused: 3 }).count, 6);
  assert.equal(stringProtection({ ...base, nFused: 3, earthing: 'neg' }).count, 3);
  // ters akım ölçütü nFused'dan etkilenmez
  assert.equal(stringProtection({ ...base, nFused: 3 }).rev.Irev, stringProtection(base).rev.Irev);
});

test('korumasız string kablosu: ters akım (Np − 1)·ISC MAX ile sınırlı (kaynak yalnız diğer stringler)', () => {
  // 8 string, 2 kutu: diğer stringlerin toplam ISC MAX'ı 7·ISC MAX'ı aşamaz; alt dizi sigortası akım kaynağı değildir
  const c = stringCableCurrent({ iscMax: 10, np: 8 });
  assert.equal(c.Ireq, 70);
});
