// rc.5: masaüstü penceresinde web başlığı ve web indirme düğmesi yok
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('masaüstü: başlıkta "Online" yok, web indirme düğmesi hiç görünmez', () => {
  assert.match(src('index.html'), /id="downloadBtn"[^>]*\shidden>/); assert.match(src('src/style.css'), /\.download-btn\[hidden\] \{ display: none; \}/);
  assert.match(src('src/main.js'), /\$\('#downloadBtn'\)\.hidden = false/, 'web: görünür');
  const boot = src('src/boot.js'), d = boot.slice(boot.indexOf('if (globalThis.desktop) {'), boot.indexOf('await initI18n'));
  assert.match(d, /document\.title = 'VoltCad 2026'/); assert.match(d, /querySelector\('title'\)\?\.removeAttribute\('data-i18n'\)/);
});
