// AutoCAD'den gelen kullanıcının yazdığı ad çıkmaz sokağa götürmez: AutoCAD / Türkçe komut adı çalışır, iş ya da nesne adı o işi yapan komutu söyler.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { resolveCommand, isKnownCommand } from '../src/editor.js';
import { lookupDefault } from '../src/cmdline/pgp.js';
import { acadCommands } from '../src/help/acad.js';
import { buildIndex, suggest } from '../src/cmdline/autocomplete.js';
import { currentEntries } from '../src/ext/touchpalette.js';

const known = (n) => isKnownCommand(resolveCommand(n));
/** main.js lispCommand'ın karşıladığı adlar (düzenekte arayüz yok) */
const MAIN = new Set(['PUBLISH', 'PDFIMPORT']);

test('EXPORTPDF (EPDF) ve ETRANSMIT doğrudan çalışır', () => {
  assert.equal(lookupDefault('EPDF'), 'EXPORTPDF');
  assert.deepEqual(['EPDF', 'EXPORTPDF', 'ETRANSMIT'].map((c) => resolveCommand(c)), ['plot', 'plot', 'projpack']);
  // yardım sayfasının "AutoCAD komutu → VoltCAD" satırlarındaki karşılıklar da var
  for (const [, cmds] of acadCommands()) for (const c of cmds) assert.ok(known(c) || MAIN.has(c), c);
});

test('iş ya da nesne adı yazılınca ileti ilgili komutu söyler; söylenen komut vardır', async () => {
  const { WORD_HINTS, wordHint } = await import('../src/cmdline/wordhints.js');
  for (const x of WORD_HINTS) for (const c of x.cmds) assert.ok(known(c) || MAIN.has(c), c);
  for (const x of WORD_HINTS) for (const w of x.words) assert.ok(!known(w), `${w} zaten komut`);
  assert.deepEqual(wordHint('priz'), wordHint('PRİZ')); assert.deepEqual(wordHint('line'), []);
  const R = cizim();
  for (const [ad, komut] of [['PRIZ', 'SEMBOLLER'], ['KABLOKESIT', 'GERILIMDUSUMU'], ['PANOCETVELI', 'PANO'], ['SHEETSET', 'PUBLISH'], ['LEJANT', 'METRAJ'], ['JENERATOR', 'AGMODELI']]) {
    R.go(ad); assert.ok(R.msg.startsWith(`Bilinmeyen komut: "${ad}"`) && R.msg.includes(komut), R.msg);
  }
});

test('kullanıcının aynı adlı LISP komutu önceliklidir', () => {
  const R = cizim(); let n = 0; R.app.lispCommand = (c) => (c.toUpperCase() === 'LEJANT' ? ++n > 0 : false);
  R.go('LEJANT'); assert.equal(n, 1); assert.equal(R.errs().length, 0);
});

test('öneri listesi iş adından komutu bulur', async () => {
  const { hintWords } = await import('../src/cmdline/wordhints.js'); const w = hintWords(resolveCommand);
  const idx = buildIndex({ commands: currentEntries().map((e) => ({ ...e, words: w.get(e.name) })) }), bul = (q) => suggest(idx, q).map((s) => s.name);
  assert.ok(bul('priz').includes('palet:symbols')); assert.ok(bul('kablokes').includes('voltagedrop')); assert.ok(bul('lejant').includes('boq'));
  assert.ok(suggest(idx, 'priz').every((s) => !/LUMINAIRE/.test(s.label)), 'arama sözcükleri gösterilmez');
});
