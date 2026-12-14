// Test taşınabilirlik bekçisi (Dalga 4 p0-tests-portable): testler Windows / macOS / Ubuntu'da aynı çalışmalı.
// - sabit '/tmp' ya da 'C:\tmp' yolu yok (tmpDir / tmpFile kullanılır, bkz. tests/README.md)
// - poppler araçlarını (pdfinfo / pdftotext / pdftoppm) çağıran dosya önce varlığını denetler (has*() yardımcıları)
// CI bu dosyayı her işletim sisteminde `npm test` ile koşar; ayrı bir grep adımı gerekmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const SELF = path.basename(fileURLToPath(import.meta.url));
const files = fs.readdirSync(DIR).filter((f) => /\.(m?js|cjs|py)$/.test(f) && f !== SELF).sort();

// desen parçalardan kurulur ki bu dosyanın kendisi eşleşmesin
const T = 'tmp';
const FIXED_TMP = new RegExp(`(['"\`])(?:/${T}(?:/|\\1)|[A-Za-z]:(?:\\\\\\\\|/)${T}\\b)`);

test('testlerde sabit /tmp ya da C:\\tmp yolu yok', () => {
  assert.ok(files.length > 50, 'tests/ dosyaları bulunamadı');
  const bad = [];
  for (const f of files) {
    const lines = fs.readFileSync(path.join(DIR, f), 'utf8').split(/\r?\n/);
    lines.forEach((l, i) => { if (FIXED_TMP.test(l)) bad.push(`${f}:${i + 1}: ${l.trim().slice(0, 120)}`); });
  }
  assert.deepEqual(bad, [], 'tmpDir() / tmpFile() kullanın (tests/_env.js)');
});

test('desen: sabit geçici yollar yakalanır, os.tmpdir() yakalanmaz', () => {
  for (const s of [`'/${T}/a.pdf'`, `"/${T}"`, `\`/${T}/\${x}\``, `'C:\\\\${T}\\\\a'`, `'C:/${T}/a'`]) assert.ok(FIXED_TMP.test(s), s);
  for (const s of ['os.tmpdir()', "tmpDir('vc-')", `'/var/${T}x'`, `'/${T}x'`, `path.join(dir, '${T}')`]) assert.ok(!FIXED_TMP.test(s), s);
});

test('poppler araçlarını çağıran testler önce varlığını denetler', () => {
  const guards = { pdfinfo: /hasPdfinfo\(|hasPoppler\(/, pdftotext: /hasPdftotext\(|hasPoppler\(/, pdftoppm: /hasPoppler\(/ };
  const bad = [];
  for (const f of files) {
    if (f === '_env.js') continue;
    const src = fs.readFileSync(path.join(DIR, f), 'utf8');
    for (const [tool, guard] of Object.entries(guards)) {
      const call = new RegExp(`(?:execFileSync|spawnSync|execFile|spawn)\\(\\s*['"]${tool}['"]`);
      if (call.test(src) && !guard.test(src)) bad.push(`${f}: ${tool}`);
    }
  }
  assert.deepEqual(bad, []);
});
