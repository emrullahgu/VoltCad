// Kullanıcıya görünen metinler: çift yüzde ve iç işlev / dosya adı geçmez.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
const oku = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('%e satırında ikinci yüzde işareti yok', () => {
  const s = oku('src/ui/calc-panel.js'); assert.doesNotMatch(s, /fmt\(r\.pct, 2\)\} %/); assert.match(s, /'%e = ', h\('span'/);
});
test('arayüz metinlerinde computeProject ve panel.js adı geçmez (12 dil)', () => {
  assert.doesNotMatch(oku('src/ext/autocircuit.js'), /t\('[^']*computeProject/);
  for (const p of ['src/ext/loadflow.js', 'src/net/loadflow.js']) assert.doesNotMatch(oku(p), /'[^']*%e panel\.js'/);
  const root = new URL('../src/locales/', import.meta.url);
  for (const l of readdirSync(root, { withFileTypes: true })) if (l.isDirectory()) for (const f of readdirSync(new URL(l.name + '/', root))) if (f.endsWith('.json')) assert.ok(!oku(`src/locales/${l.name}/${f}`).includes('computeProject'), `${l.name}/${f}`);
});
