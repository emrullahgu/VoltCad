// tools/perf: uygulamayı Node'da açan araç, Vite'a özgü import.meta.glob / import.meta.env ifadelerini çevirir
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expandGlob } from '../tools/perf/uygulama.mjs';

test('ölçüm aracı: main.js\'te çözülmemiş import.meta.env / glob kalmaz', () => {
  const dir = fileURLToPath(new URL('../src/', import.meta.url)), s = fs.readFileSync(dir + 'main.js', 'utf8');
  assert.match(s, /import\.meta\.env/);
  const out = expandGlob(s, dir); assert.doesNotMatch(out, /import\.meta\.(env|glob\()/); assert.match(out, /import \* as __glob0 from '\.\/ext\//);
  const f = (kaynak) => new Function(`return ${expandGlob(kaynak, dir)}`)();
  assert.equal(f('import.meta.env.VOLTCAD_VIEWER ? 1 : 2'), 2); assert.equal(f('!import.meta.env?.DEV'), true);
});
