import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

// Tarayıcıya özgü modüller (main.js vb.) birim testlerde içe aktarılmaz; en azından sözdizimleri denetlenir
test('tüm kaynak dosyaları sözdizimi denetiminden geçer', () => {
  const files = [...fs.readdirSync('src').filter((f) => f.endsWith('.js')).map((f) => 'src/' + f), ...(fs.existsSync('src/ext') ? fs.readdirSync('src/ext').filter((f) => f.endsWith('.js')).map((f) => 'src/ext/' + f) : []), ...fs.readdirSync('electron').filter((f) => /\.c?js$/.test(f)).map((f) => 'electron/' + f)];
  assert.ok(files.length > 20);
  for (const f of files) {
    try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); } catch (e) { assert.fail(`${f}: ${String(e.stderr).split('\n').slice(0, 5).join(' ')}`); }
  }
});
