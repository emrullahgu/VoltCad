// Komut tablosundaki her komut hazır çizimde sürülür (tests/_geri-duzenek.js): geri al her şeyi önceki hâline getirir, yinele tekrarlar.
// Daha geniş tarama: VC_GERI_TOHUM=1,2,3,4 node --test tests/geri-butun-komutlar.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { commandTable, prepared, release, tryUndo } from './_geri-duzenek.js';

/** Bilerek geri alınmayanlar: komut → [farkın yolu, gerekçe]. İzlenmeyen veri ve değişkenlerin gerekçesi src/sidestate.js'tedir */
const OK = {
  la_doc: [/^docExt\.lightauto\.params\./, 'düzenek tarih ve sayı alanına "AD2" yazar; saklanan veri okunurken geçersiz değer boşalır'],
};
const SEEDS = (process.env.VC_GERI_TOHUM || '1').split(',').map(Number);

test('her komut: geri al ve yinele tam', { timeout: 1_500_000 }, async (T) => {
  const quiet = {};
  for (const k of ['log', 'warn', 'error']) { quiet[k] = console[k]; console[k] = () => {}; }
  const swallow = () => {}; // düzenekte olmayan tarayıcı parçasına dokunan gecikmeli iş
  process.on('unhandledRejection', swallow);
  const bad = [];
  let changed = 0, n = 0;
  try {
    await prepared();
    for (const [key, word] of commandTable()) for (const seed of SEEDS) {
      n++;
      let r;
      try { r = await tryUndo(word, seed); } catch (e) { r = { changed: [], undo: [String(e.stack).split('\n').slice(0, 2).join(' ')], redo: [], log: [] }; }
      const left = [...r.undo.map((x) => 'geri al ' + x), ...r.redo.map((x) => 'yinele ' + x)].filter((x) => !OK[key]?.[0].test(x.replace(/^(geri al|yinele) /, '')));
      if (r.changed.length) changed++;
      if (left.length) bad.push(`${word} (${key}, tohum ${seed}): ${left.slice(0, 3).join(' ; ')} | ${r.log.slice(0, 8).join(' > ')}`);
    }
  } finally { release(); Object.assign(console, quiet); process.off('unhandledRejection', swallow); }
  T.diagnostic(`${n} deneme, ${changed} tanesi çizimi ya da projeyi değiştirdi`);
  assert.deepEqual(bad, []);
  assert.ok(changed > n / 8, `düzenek komutları sürmüyor: ${changed} / ${n}`);
});
